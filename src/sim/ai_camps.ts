// What a bot of the standard game does about the guarded camps (wilds.ts): it clears the camp beside its own
// base, with the soldiers it has at home, when the arithmetic says the guards fall at a fair price, and it
// walks away from a fight that is lost. Called from think() in ai.ts in its army control, before the great
// beast; the soldiers it puts on the camp are left out of the rest of that section until they are done.
//
// A camp's hoard is one player's, so every bot decides for itself, and only about the camp that was laid
// out for it:
//
//   - The call. The bot looks at its camp every LOOK ticks. It counts the soldiers it has in hand near home
//     (not the ones of an attack wave or of a hunt, no siege engines) and works the fight out with
//     campOdds(). If the guards fall, with room to spare (SPARE), and the fallen cost no more of the hoard
//     than its level allows, it calls them out.
//   - The muster. They walk to a point outside the ring, on the side of the bot's hall, and wait there: a
//     party that arrives one by one is beaten one by one.
//   - The strike. Once the party stands together, and the price still holds, they go in: one order, at the
//     guard that faces home.
//   - A lost fight. The bot works the odds out again at every decision. Once what is left of the party can
//     no longer clear what is left of the camp, everyone walks home (the guards mend the moment the ring is
//     empty), and the bot leaves the camp alone for a while.
//   - Home first. A bot whose town, or an ally's, is under a real attack calls its soldiers off the camp,
//     and one that has been to its camp before does not call them out again until a minute after.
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
import { blockedAt, Camp, Entity, GameState, Player } from './state';
import { CAMP_PRIZE, GUARD } from './wilds';
import type { AIState, Level } from './ai';
import { worthOf } from './ai_worth';
import type { Odds } from './ai_beast';

/** A bot's memory of its camp: plain data in Player.aiState (hashed, in snapshots), created at its first call. */
export interface CampMemory {
  /** Its soldiers at the camp. */
  ids: number[];
  /** Tick the party was called out (0: no party is out). */
  since: number;
  /** The party has been sent in (until then it gathers outside the ring). */
  go: boolean;
  /** Where the party gathers: outside the ring, on the side of the bot's hall. */
  mx: number;
  my: number;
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
  // Medium goes when the hoard pays for the fallen with something to spare.
  { pay: 0.7 },
  // Hard and Brutal go when the hoard is a clear gain: they wait for the army that loses next to nobody.
  { pay: 0.5 },
  { pay: 0.5 },
];

/** Does a bot of this level (Player.ai) go for its camp at all? */
export function clearsCamps(level: number): boolean {
  return !!PLAY[level];
}

/**
 * A bot goes only if the arithmetic says that the camp would fall to its party even with guards this much
 * tougher than they are. The fight of a handful of soldiers hangs by a thread (who gets to the guards
 * first, and which of them the guards go for, decides it), and the arithmetic cannot know that. Set
 * against real fights of every party of one to five soldiers, 2,351 of them: the plain arithmetic would
 * have sent 1,014 of those parties and 15 of them to their death; with the room to spare it sends 848,
 * and every one of them clears the camp.
 */
export const SPARE = 1.35;

/** The bot looks at its camp this often (ticks) while it has no party out. */
const LOOK = 100;
/** Soldiers further than this from the camp are not part of the party: they are away on something else. */
const REACH = 45;
/** "At the camp": this close to the middle of the ring. */
const NEAR = CAMP_R + 7;
/** Enemy soldiers at the camp worth less than this (a scout, a straggler) do not keep the bot away. */
const FOE_MIN = 150;
/** The muster point lies this far outside the ring. */
const MUSTER_OUT = 3;
/** A soldier that stands this close to the muster point has arrived, and one that stands further off is sent there again. */
const GATHER = 7;
/** The party stands together once this share of its army value is at the muster point. */
const GATHERED = 0.85;
/** If the party is not together this long after the call, the ones at the muster point go if they are enough by themselves; else the call is off. */
const MUSTER_WAIT = 60 * TICK_RATE;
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

/**
 * What a soldier cost its owner: the price of losing it, which is what the estimate of a fight counts a
 * party's losses in. (Strength is another matter, and is counted at the price of the kind: worthOf().)
 */
const paid = (state: GameState, u: Entity): number => {
  const c = state.rt.stats[u.owner].types[u.type].cost;
  return c[FOOD] + c[WOOD] + c[GOLD];
};

/**
 * Soldiers that go for a camp: no rams (they cannot fight a guard), and no engines that throw stones into a
 * press. A bot's hero goes whatever it fights with: its bolts burst, but it is no engine, and the guards are
 * where it earns its first levels.
 */
const usable = (def: UnitDef): boolean => !def.onlyBuildings && (def.hero === true || !(def.splash > 0)) && def.atk > 0 && !def.canGather;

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
 * down before the last soldier is. `tough` makes the guards that much tougher than they are (see SPARE).
 */
export function campOdds(state: GameState, party: Entity[], camp: Camp, tough = 1): Odds {
  const rt = state.rt;
  const gs = rt.neutralStats.types[GUARD];
  const gd = UNITS[GUARD];
  const blow = gs.reload + gd.windup; // seconds from one blow of a guard to the next
  const ghp: number[] = [];
  for (const g of guardsOf(state, camp)) ghp.push(g.hp * tough);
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
    const w = paid(state, u);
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
    // Every guard that stands has a soldier of its own for this step, the first of the line first: the
    // blades, who stand nearest, and the shooters only once no blade is left. Where there are fewer of
    // them than guards, the guards share them. (In a real fight a guard's blows are spread over more
    // soldiers than that, so a big party loses fewer than this says: the arithmetic errs on the side of
    // staying at home.)
    let front = 0;
    while (front < alive.length && alive[front] < blades) front++;
    if (front === 0) front = alive.length;
    for (let g = 0; g < guards; g++) hp[alive[g % front]] -= bite[alive[g % front]] * STEP;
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
 * and calls out, sends in, keeps on or calls off its party there. `free` are its soldiers that are not
 * part of an attack wave; `pressed` says that its town, or an ally's, is under a real attack. Returns the
 * ids of the soldiers at the camp: the caller leaves them alone.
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
  if (!out) {
    if (pressed) {
      // Home first, and for a minute after: an attack that comes and goes must not have the army walk to
      // the camp and back every time it looks away.
      if (mem && mem.rest < tick + REST_SHORT) mem.rest = tick + REST_SHORT;
      return NONE;
    }
    if (camp.due > 0 || (mem && tick < mem.rest) || (tick + pid * 7) % LOOK >= lv.think) return NONE;
  }
  const rt = state.rt;
  const guards = guardsOf(state, camp);
  /** Is the camp worth the fight for these soldiers: it falls, with room to spare, at a price the level accepts? */
  const fair = (party: Entity[]): boolean => {
    const o = campOdds(state, party, camp);
    return o.falls && o.lost <= play.pay * 2 * CAMP_PRIZE && campOdds(state, party, camp, SPARE).falls;
  };
  /** May the bot go for the camp as things stand there: no enemy soldiers at it, and the hoard would be its own? */
  const open = (): boolean => {
    // Not while an enemy's soldiers stand at the camp: the party would fight them and the guards at once.
    let foe = 0;
    const myTeam = rt.teams[pid];
    for (const e of state.ents) {
      if (e.k !== K_UNIT || e.dead || e.owner < 0 || rt.teams[e.owner] === myTeam || UNITS[e.type].canGather) continue;
      if ((e.x - camp.x) * (e.x - camp.x) + (e.y - camp.y) * (e.y - camp.y) <= NEAR * NEAR) foe += worthOf(state, e);
    }
    if (foe >= FOE_MIN) return false;
    // Not if the hoard would be somebody else's: another player has done more to the guards than is left to do.
    let left = 0;
    for (const g of guards) left += g.hp;
    let other = 0;
    for (let i = 0; i < camp.dmg.length; i++) if (i !== pid && camp.dmg[i] > other) other = camp.dmg[i];
    return (camp.dmg[pid] || 0) + left > other;
  };

  if (out && mem) {
    // ---- A party is out: gather it, send it in, keep it on the camp, or call it off.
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
      mem.go = false;
      mem.rest = tick + rest;
      return NONE;
    };
    // Cleared (by the party, or by somebody else meanwhile): the soldiers are free, and think() walks the idle home.
    if (camp.due > 0 || guards.length === 0) return end(0, false);
    if (party.length === 0) return end(REST_LOST, false);
    if (pressed) return end(REST_SHORT, true);
    if (tick - mem.since > PARTY_MAX) return end(REST_SHORT, true);
    const idle = (u: Entity): boolean => !u.order && u.queue.length === 0;
    if (!mem.go) {
      // Gathering outside the ring. Things can change while it does: an enemy turns up, soldiers are lost.
      if (!open()) return end(REST_SHORT, true);
      const here: Entity[] = [];
      let hereWorth = 0;
      let worth = 0;
      const stray: number[] = [];
      for (const u of party) {
        const w = worthOf(state, u);
        worth += w;
        // Arrived is standing at its place near the muster point, not walking past it on the way there:
        // whoever is ahead of the others when the order comes fights the guards alone until they catch up.
        if (!idle(u)) continue;
        if (dist(u.x, u.y, mem.mx, mem.my) <= GATHER) { here.push(u); hereWorth += w; } else stray.push(u.id);
      }
      const together = hereWorth >= GATHERED * worth;
      if (together || tick - mem.since > MUSTER_WAIT) {
        // Together: in they go, all of them (whoever is a few steps behind comes after the rest), if the
        // price still holds. A party that has waited too long goes without the ones who never came, if
        // the ones who are there are enough by themselves; they are its army again.
        const going = together ? party : here;
        if (!fair(going)) return end(REST_SHORT, true);
        mem.ids = going.map((u) => u.id);
        cmd({ t: 'attack', ids: mem.ids, id: guards[0].id });
        mem.go = true;
        return mem.ids;
      }
      if (stray.length > 0) cmd({ t: 'move', ids: stray, x: mem.mx, y: mem.my });
      mem.ids = party.map((u) => u.id);
      return mem.ids;
    }
    if (!campOdds(state, party, camp).falls) return end(REST_LOST, true);
    // Whoever has nothing to do (its guard fell to somebody else's blow, or it was pushed off its order) goes on.
    const on: number[] = [];
    for (const u of party) if (idle(u)) on.push(u.id);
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
  if (party.length === 0 || !open() || !fair(party)) return NONE;
  const at = musterPoint(state, camp, state.map.starts[pid].x, state.map.starts[pid].y);
  const ids = party.map((u) => u.id);
  cmd({ t: 'move', ids, x: at[0], y: at[1] });
  if (mem) {
    mem.ids = ids;
    mem.since = tick;
    mem.go = false;
    mem.mx = at[0];
    mem.my = at[1];
  } else ai.camp = { ids, since: tick, go: false, mx: at[0], my: at[1], rest: 0 };
  return ids;
}

// (cos, sin) of the turns tried for the muster point: straight towards the hall, then 35 and 70 degrees off it.
const TURNS = [[1, 0], [0.8192, 0.5736], [0.8192, -0.5736], [0.342, 0.9397], [0.342, -0.9397]];

/**
 * Where a party gathers for a camp: MUSTER_OUT outside its ring, towards the hall at (`hx`, `hy`), turned
 * aside if something stands there.
 */
function musterPoint(state: GameState, camp: Camp, hx: number, hy: number): [number, number] {
  const dx = hx - camp.x;
  const dy = hy - camp.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const r = CAMP_R + MUSTER_OUT;
  for (const t of TURNS) {
    const x = camp.x + (ux * t[0] - uy * t[1]) * r;
    const y = camp.y + (ux * t[1] + uy * t[0]) * r;
    if (!blockedAt(state, x, y) && !blockedAt(state, x - 1, y) && !blockedAt(state, x + 1, y) && !blockedAt(state, x, y - 1) && !blockedAt(state, x, y + 1)) return [x, y];
  }
  return [camp.x + ux * r, camp.y + uy * r];
}
