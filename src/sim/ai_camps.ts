// What a bot of the standard game does about the guarded camps (wilds.ts): it clears the camp beside its own
// base, with the soldiers it has at home, when the arithmetic says the guards fall at a fair price, and it
// walks away from a fight that is lost. Called from think() in ai.ts in its army control, after the great
// beast; the soldiers it puts on the camp are left out of the rest of that section until they are done.
//
// A camp's hoard is one player's, so every bot decides for itself, and only about the camp that was laid
// out for it:
//
//   - The call. The bot looks at its camp every LOOK ticks. It counts the soldiers it has in hand near home
//     (not the ones of an attack wave or of a hunt, no siege engines) and works the fight out with
//     campOdds(). If the guards fall and the fallen cost no more of the hoard than its level allows, it
//     sends them in: one order, at the guard that faces home.
//   - A lost fight. It works the odds out again at every decision. Once what is left of the party can no
//     longer clear what is left of the camp, everyone walks home (the guards mend the moment the ring is
//     empty), and the bot leaves the camp alone for a while.
//   - Home first. A bot whose town, or an ally's, is under a real attack calls its soldiers off the camp.
//   - Rivals. It does not go while an enemy's soldiers stand at the camp, nor while another player has
//     done so much to the guards that the hoard would be theirs.
//
// The rule of the house holds here too: a bot acts only through the commands a player has, and decides
// from what every player can see. The guards a camp has left, their health and who has done what to them
// are all public. It needs no random numbers.
//
// Keepfall has no camps, and think() is not called there. In a match without camps this file does nothing,
// not even make room for its memory (see campDuty()).

import { CAMP_R, FOOD, GOLD, K_UNIT, TICK_RATE, WOOD } from './constants';
import type { Command } from './commands';
import { UNITS, UnitDef } from './defs';
import { dist } from './dmath';
import { Camp, Entity, GameState, Player } from './state';
import { CAMP_PRIZE, GUARD } from './wilds';
import type { AIState, Level } from './ai';
import type { Odds } from './ai_beast';

/** A bot's memory of its camp: plain data in Player.aiState (hashed, in snapshots), created at its first call. */
export interface CampMemory {
  /** Its soldiers at the camp. */
  ids: number[];
  /** Tick the party was sent (0: no party is out). */
  since: number;
  /** No new call before this tick (after a fight that was broken off). */
  rest: number;
}

const MINUTE = 60 * TICK_RATE;

/** How each level plays for its camp, by Player.ai (1 Easy .. 4 Brutal). */
interface CampPlay {
  /** It goes only if the arithmetic says the fallen cost no more than this share of the hoard (food and gold together). */
  pay: number;
}

const PLAY: (CampPlay | null)[] = [
  null,
  // Easy never goes for its camp: against Easy bots the camps are the people's to take.
  null,
  // Medium goes when the hoard just about pays for the fallen.
  { pay: 0.9 },
  // Hard and Brutal go when the hoard is a clear gain: they wait for the army that loses next to nobody.
  { pay: 0.5 },
  { pay: 0.5 },
];

/** Does a bot of this level (Player.ai) go for its camp at all? */
export function clearsCamps(level: number): boolean {
  return !!PLAY[level];
}

/** The bot looks at its camp this often (ticks) while it has no party out. */
const LOOK = 100;
/** Soldiers further than this from the camp are not part of the party: they are away on something else. */
const REACH = 45;
/** "At the camp": this close to the middle of the ring. */
const NEAR = CAMP_R + 7;
/** Enemy soldiers at the camp worth less than this (a scout, a straggler) do not keep the bot away. */
const FOE_MIN = 150;
/** A party that has not cleared the camp after this long walks home. */
const PARTY_MAX = 3 * MINUTE;
/** No new call for this long after a fight that was broken off ... */
const REST_LOST = 3 * MINUTE;
/** ... and after anything else that ended a party's outing before the camp was cleared. */
const REST_SHORT = MINUTE;

/**
 * The arithmetic of a fight with a camp. Soldiers with blades can only get at a guard this many at a time:
 * the rest of the press stands behind them and waits. (Set against real fights: see the estimate's tests.)
 */
const FRONT = 12;
/** The arithmetic goes through the fight in steps of this many seconds, and gives up after CAP of them. */
const STEP = 0.5;
const CAP = 480;

const NONE: number[] = [];

const worthOf = (state: GameState, u: Entity): number => {
  const c = state.rt.stats[u.owner].types[u.type].cost;
  return c[FOOD] + c[WOOD] + c[GOLD];
};

/** Soldiers that go for a camp: no rams (they cannot fight a guard), and no engines that throw stones into a press. */
const usable = (def: UnitDef): boolean => !def.onlyBuildings && !(def.splash > 0) && def.atk > 0 && !def.canGather;

/** The guards a camp has left, as entities, by post. */
function guardsOf(state: GameState, camp: Camp): Entity[] {
  const out: Entity[] = [];
  for (let j = 0; j < camp.ids.length; j++) {
    const g = camp.ids[j] !== 0 ? state.rt.byId.get(camp.ids[j]) : undefined;
    if (g && !g.dead) out.push(g);
  }
  return out;
}

/**
 * What a fight of `party` with the guards a camp has left comes to, by plain arithmetic on what every
 * player can see. The party goes for one guard; when that one falls it spreads over the ones that are
 * left, as the order does (whoever was sent at a guard goes on to the nearest when it falls). Every guard
 * goes for a soldier of its own, the ones with blades first and the shooters after them; each soldier
 * stands as many blows as its health and armour give it; and all the while everyone alive deals what its
 * weapon does to a guard's hide (at most FRONT blades at one guard). The camp falls if its last guard is
 * down before the last soldier is.
 */
export function campOdds(state: GameState, party: Entity[], camp: Camp): Odds {
  const rt = state.rt;
  const gs = rt.neutralStats.types[GUARD];
  const gd = UNITS[GUARD];
  const blow = gs.reload + gd.windup; // seconds from one blow of a guard to the next
  const ghp: number[] = [];
  for (const g of guardsOf(state, camp)) ghp.push(g.hp);
  const line = party.slice().sort((a, b) => (UNITS[a.type].range > 0 ? 1 : 0) - (UNITS[b.type].range > 0 ? 1 : 0) || a.id - b.id);
  const n = line.length;
  const dps: number[] = [];
  const hp: number[] = [];
  const bite: number[] = []; // what one guard takes off this soldier a second
  const worth: number[] = [];
  let blades = 0;
  let total = 0;
  for (const u of line) {
    const def = UNITS[u.type];
    const st = rt.stats[u.owner].types[u.type];
    let hit = st.atk + u.rank;
    for (const c in st.bonus) if (gd.classes.indexOf(c) >= 0) hit += st.bonus[c];
    hit = Math.max(1, hit - (def.atkType === 'melee' ? gs.armorM : def.atkType === 'pierce' ? gs.armorP : 0));
    dps.push(hit / (st.reload + def.windup));
    hp.push(u.hp);
    bite.push(Math.max(1, gs.atk - (gd.atkType === 'melee' ? st.armorM : gd.atkType === 'pierce' ? st.armorP : 0)) / blow);
    const w = worthOf(state, u);
    worth.push(w);
    total += w;
    if (def.range <= 0) blades++;
  }
  let lost = 0;
  const alive: number[] = []; // the soldiers still standing, in the order of the line
  for (let i = 0; i < n; i++) alive.push(i);
  let spread = false; // a guard has fallen in this fight: the party is spread over the ones that are left
  let guards = ghp.length;
  for (let k = 0; k < CAP; k++) {
    if (guards === 0) return { falls: true, lost, worth: total, secs: k * STEP };
    if (alive.length === 0) break;
    // What the party deals in this step: the blades that can get at a guard, and every shooter.
    const targets = spread ? guards : 1;
    let rate = 0;
    let room = FRONT * targets;
    for (const i of alive) {
      if (i < blades) {
        if (room <= 0) continue;
        room--;
      }
      rate += dps[i];
    }
    // Every guard that stands has a soldier of its own for this step, the first of the line first. (In a
    // real fight a guard's blows are spread over more soldiers than that, so a big party loses fewer than
    // this says: the arithmetic errs on the side of staying at home.)
    for (let g = 0; g < guards && g < alive.length; g++) hp[alive[g]] -= bite[alive[g]] * STEP;
    // The party's blows land on the one guard it is at, or in equal parts on all that are left.
    const share = (rate * STEP) / targets;
    let hit = 0;
    for (let j = 0; j < ghp.length && hit < targets; j++) {
      if (ghp[j] <= 0) continue;
      hit++;
      ghp[j] -= share;
      if (ghp[j] <= 0) { guards--; spread = true; }
    }
    for (let q = alive.length - 1; q >= 0; q--) {
      if (hp[alive[q]] > 0) continue;
      lost += worth[alive[q]];
      alive.splice(q, 1);
    }
  }
  return { falls: guards === 0, lost: guards === 0 ? lost : total, worth: total, secs: CAP * STEP };
}

/**
 * The camp part of a bot's army control. In a match without camps, or for a level that leaves them alone,
 * it returns at once and touches nothing. Otherwise the bot looks at the camp that was laid out for it,
 * and sends, keeps on or calls off its party there. `free` are its soldiers that are not part of an attack
 * wave or of a hunt; `pressed` says that its town, or an ally's, is under a real attack. Returns the ids of
 * the soldiers at the camp: the caller leaves them alone.
 */
export function campDuty(
  state: GameState, p: Player, ai: AIState, lv: Level, free: Entity[], pressed: boolean, cmd: (c: Command) => void,
): number[] {
  const camps = state.camps;
  if (!camps || camps.length === 0) return NONE;
  const play = PLAY[p.ai];
  if (!play) return NONE;
  const pid = p.id;
  let camp: Camp | null = null;
  for (let c = 0; c < camps.length; c++) if (camps[c].home === pid) { camp = camps[c]; break; }
  if (!camp) return NONE;
  const tick = state.tick;
  const mem = ai.camp;
  const out = !!mem && mem.since > 0;
  if (!out && (pressed || camp.due > 0 || (mem && tick < mem.rest) || (tick + pid * 7) % LOOK >= lv.think)) return NONE;
  const rt = state.rt;
  const guards = guardsOf(state, camp);

  if (out && mem) {
    // ---- A party is out: keep it on the camp, or call it off.
    const party: Entity[] = [];
    for (const id of mem.ids) {
      const u = rt.byId.get(id);
      if (u && !u.dead && u.owner === pid) party.push(u);
    }
    const end = (rest: number, home: boolean): number[] => {
      // Home goes straight, without stopping to fight: the guards give up whoever leaves their ring.
      if (home && party.length > 0) cmd({ t: 'move', ids: party.map((u) => u.id), x: ai.rallyX, y: ai.rallyY });
      mem.ids = [];
      mem.since = 0;
      mem.rest = tick + rest;
      return NONE;
    };
    // Cleared (by the party, or by somebody else meanwhile): the soldiers are free, and think() walks the idle home.
    if (camp.due > 0 || guards.length === 0) return end(0, false);
    if (party.length === 0) return end(REST_LOST, false);
    if (pressed) return end(REST_SHORT, true);
    if (tick - mem.since > PARTY_MAX) return end(REST_SHORT, true);
    if (!campOdds(state, party, camp).falls) return end(REST_LOST, true);
    // Whoever has nothing to do (its guard fell to somebody else's blow, or it was pushed off its order) goes on.
    const on: number[] = [];
    for (const u of party) if (!u.order && u.queue.length === 0) on.push(u.id);
    if (on.length > 0) cmd({ t: 'attack', ids: on, id: guards[0].id });
    mem.ids = party.map((u) => u.id);
    return mem.ids;
  }

  // ---- A call? The party is what the bot has in hand near home, less the soldiers of its team's hunt.
  if (guards.length === 0) return NONE;
  const hunters = ai.hunt ? ai.hunt.ids : NONE;
  const party: Entity[] = [];
  for (const u of free) {
    if (!usable(UNITS[u.type]) || dist(u.x, u.y, camp.x, camp.y) > REACH || hunters.indexOf(u.id) >= 0) continue;
    party.push(u);
  }
  if (party.length === 0) return NONE;
  // Not while an enemy's soldiers stand at the camp: the party would fight them and the guards at once.
  let foe = 0;
  const myTeam = rt.teams[pid];
  for (const e of state.ents) {
    if (e.k !== K_UNIT || e.dead || e.owner < 0 || rt.teams[e.owner] === myTeam || UNITS[e.type].canGather) continue;
    if ((e.x - camp.x) * (e.x - camp.x) + (e.y - camp.y) * (e.y - camp.y) <= NEAR * NEAR) foe += worthOf(state, e);
  }
  if (foe >= FOE_MIN) return NONE;
  // Not if the hoard would be somebody else's: another player has done more to the guards than is left to do.
  let left = 0;
  for (const g of guards) left += g.hp;
  let other = 0;
  for (let i = 0; i < camp.dmg.length; i++) if (i !== pid && camp.dmg[i] > other) other = camp.dmg[i];
  if ((camp.dmg[pid] || 0) + left <= other) return NONE;
  const odds = campOdds(state, party, camp);
  if (!odds.falls || odds.lost > play.pay * 2 * CAMP_PRIZE) return NONE;
  const ids = party.map((u) => u.id);
  cmd({ t: 'attack', ids, id: guards[0].id });
  if (mem) {
    mem.ids = ids;
    mem.since = tick;
  } else ai.camp = { ids, since: tick, rest: 0 };
  return ids;
}
