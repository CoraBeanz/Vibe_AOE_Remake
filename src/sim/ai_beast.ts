// What a bot of the standard game does about the great beast (wilds.ts): it goes for it with its team when
// the arithmetic says the beast falls at a fair price, breaks off a fight that is lost, and (Hard, Brutal)
// marches on the lair when an enemy team goes for it. Called from think() in ai.ts in its army control; the
// soldiers it puts on the hunt are left out of the rest of that section until the hunt is over.
//
// A hunt is a thing of the whole team, so one bot decides for it: the leader, the first seat of the team
// whose level hunts. Its memory holds what the team is doing at the lair (HuntMemory.mode); its allies read
// it at their own decisions and send what they have in hand. A bot whose town is under attack stays out.
//
//   - The call. The leader looks at the lair every LOOK ticks. It counts the soldiers its team's bots have
//     in hand (not the ones of an attack wave, no siege engines) and works out the fight with huntOdds().
//     If the beast falls, the fallen cost no more than its level allows, and (Hard, Brutal) what is left
//     of the party would still be a match for the enemy's whole army, it calls the hunt.
//   - The muster. Everyone walks to one point outside the ring, on the team's side of it, and waits there.
//   - The strike. Once the party stands together, and the beast is whole or the team would still end up
//     with most of the damage, the leader gives the word and everyone goes in. Soldiers of a person of
//     the team count for the party only once that person has sent them at the beast; then there is no
//     muster, and the bots come straight in.
//   - A lost fight. The leader works the odds out again at every decision. Once what is left of the party
//     can no longer kill what is left of the beast, the hunt is off: everyone walks home, and the team
//     leaves the beast alone for a while.
//   - Rivals. An enemy army at the lair is fought if the party is the stronger (by HuntPlay.rival) and
//     left to it otherwise. A level that contests marches on the lair for that alone, when the enemy has
//     wounded the beast.
//
// The rule of the house holds here too: a bot acts only through the commands a player has, and decides
// from what every player can see. The beast's health, who has done what to it, and the soldiers at the
// lair are all public. It needs no random numbers.
//
// Keepfall has no beast, and think() is not called there. In a match without wilds this file does nothing,
// not even make room for its memory (see beastDuty()).

import { FOOD, GOLD, K_UNIT, LAIR_R, TICK_RATE, WOOD } from './constants';
import type { Command } from './commands';
import { UNITS, UnitDef } from './defs';
import { dist } from './dmath';
import { blockedAt, Entity, GameState, Player, statsOf } from './state';
import { beastBounty } from './wilds';
import type { AIState, Level } from './ai';
import { worthOf } from './ai_worth';

/** A bot's memory of the hunt: plain data in Player.aiState (hashed, in snapshots), created at its first decision with the beast awake. */
export interface HuntMemory {
  /** Its soldiers on the hunt. */
  ids: number[];
  /** Out of its team's hunt for now: its own town, or an ally's, is under attack. The team's leader reads it. */
  out: boolean;
  // ---- The rest is the leader's (the first seat of the team that hunts). Its allies read `mode`, `mx`, `my`, `tx`, `ty`.
  /** What the team is doing at the lair: 0 nothing, else one of the HUNT_ values. */
  mode: number;
  /** Tick of the call, and tick the present mode began. */
  call: number;
  since: number;
  /** Where the team gathers: outside the ring, on its own side of it. */
  mx: number;
  my: number;
  /** HUNT_CLEAR: where the enemy stands. */
  tx: number;
  ty: number;
  /** No new call before this tick (after a hunt that came to nothing). */
  rest: number;
}

/** The team gathers outside the ring. */
export const HUNT_MUSTER = 1;
/** The team fights the beast. */
export const HUNT_STRIKE = 2;
/** The team fights an enemy army at the lair. */
export const HUNT_CLEAR = 3;

const MINUTE = 60 * TICK_RATE;

/** How each level plays for the beast, by Player.ai (1 Easy .. 4 Brutal). */
interface HuntPlay {
  /** It goes for the beast only if the arithmetic says the party loses no more than this share of its army value ... */
  loss: number;
  /** ... and no more than this share of what the kill pays its team (the food and gold of every player). */
  pay: number;
  /** It fights an enemy army it finds at the lair when the party is worth this many times as much, and leaves otherwise. */
  rival: number;
  /** It marches on the lair when an enemy team has wounded the beast, to fight that team there. */
  contest: boolean;
  /**
   * It goes only if, by the arithmetic, what is left of the party after the kill is still worth this many times
   * the whole army of the strongest enemy team: a party that an enemy can fall on while the beast has it
   * loses the kill and the soldiers both (0 = it does not look).
   */
  safe: number;
}

const PLAY: (HuntPlay | null)[] = [
  null,
  // Easy never goes for the beast: against Easy bots it is the people's to take.
  null,
  // Medium: goes at a heavy price (the reward just pays for the fallen) without a look at what the enemy
  // could do about it, and fights at the lair only as an equal.
  { loss: 0.6, pay: 1, rival: 1, contest: false, safe: 0 },
  // Hard: goes when the kill is a clear gain and the enemy cannot take it away, and contests an enemy's hunt.
  { loss: 0.4, pay: 0.6, rival: 1.3, contest: true, safe: 0.9 },
  // Brutal plays the beast as Hard does: what it has over Hard is its economy and the way it handles an army.
  { loss: 0.4, pay: 0.6, rival: 1.3, contest: true, safe: 0.9 },
];

/** Does a bot of this level (Player.ai) go for the beast at all? */
export function huntsBeast(level: number): boolean {
  return !!PLAY[level];
}

/** The leader looks at the lair this often (ticks) while there is no call. */
const LOOK = 100;
/** "At the lair": this close to the middle of the ring. */
const NEAR = LAIR_R + 10;
/** The muster point lies this far outside the ring. */
const MUSTER_OUT = 4.5;
/** An idle hunter further than this from where it should be is sent there again. */
const STRAY = 6;
/** The party stands together once this share of its army value is at the lair. */
const GATHERED = 0.85;
/** If the party is not together after this long, the ones at the lair go if they are enough by themselves ... */
const MUSTER_WAIT = 45 * TICK_RATE;
/** ... and after this long the muster is given up. */
const MUSTER_MAX = 2 * MINUTE;
/** A call that has not led to a fight with the beast after this long is over, whatever the team is doing at the lair. */
const CALL_MAX = 6 * MINUTE;
/** During the muster the price may come out this much above what the call allowed before the hunt is called off. */
const SLACK = 1.25;
/** Enemy soldiers at the lair worth less than this (a scout, a straggler) are not a rival army. */
const FOE_MIN = 150;
/** A contest is called against an army worth at least this much. */
const CONTEST_MIN = 350;
/** A party that is at the beast turns on an enemy army only if that is worth this share of the party's own value ... */
const TURN = 0.2;
/** ... and not at all while the beast is this close (seconds, by the arithmetic) to falling: the blow comes first. */
const FINISH = 12;
/** No new call for this long after a fight that was broken off ... */
const REST_LOST = 4 * MINUTE;
/** ... after leaving the lair to a stronger rival ... */
const REST_RIVAL = 2 * MINUTE;
/** ... and after a muster that came to nothing. */
const REST_SHORT = MINUTE;

/**
 * The arithmetic of a fight with the beast. Soldiers with blades can only get at it this many at a time:
 * the rest of the press stands behind them and waits. (Set against real fights: see the estimate's tests.)
 */
const FRONT = 30;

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
 * Soldiers that go on a hunt: no rams (they cannot fight it), and no engines that throw stones into a press.
 * A bot's hero goes whatever it fights with: its bolts burst, but it is no engine, and it learns from the
 * beast only if it is there.
 */
const usable = (def: UnitDef): boolean => !def.onlyBuildings && (def.hero === true || !(def.splash > 0)) && def.atk > 0 && !def.canGather;

/** What huntOdds() makes of a fight. */
export interface Odds {
  /** Does the beast fall? */
  falls: boolean;
  /** Army value of the soldiers that fall before it does (all of them, if it does not). */
  lost: number;
  /** Army value of the party. */
  worth: number;
  /** Seconds the fight lasts. */
  secs: number;
}

/**
 * What a fight of `party` with the beast comes to, by plain arithmetic on what every player can see. The
 * beast goes for the nearest, so the soldiers with blades fall first, one after the other, and the shooters
 * after them; each stands as many blows as its health and armour give it; and all the while everyone alive
 * deals what its weapon does to the beast's hide (at most FRONT blades at a time). The beast falls if that
 * adds up to its health before the last soldier is down.
 */
export function huntOdds(state: GameState, party: Entity[], beast: Entity): Odds {
  const rt = state.rt;
  const bs = statsOf(state, beast);
  const bd = UNITS[beast.type];
  const blow = bs.reload + bd.windup; // seconds from one blow of the beast to the next
  const line = party.slice().sort((a, b) => (UNITS[a.type].range > 0 ? 1 : 0) - (UNITS[b.type].range > 0 ? 1 : 0) || a.id - b.id);
  const n = line.length;
  const dps: number[] = [];
  const stands: number[] = [];
  const worth: number[] = [];
  let blades = 0;
  let total = 0;
  for (const u of line) {
    const def = UNITS[u.type];
    const st = rt.stats[u.owner].types[u.type];
    let hit = st.atk + u.rank;
    for (const c in st.bonus) if (bd.classes.indexOf(c) >= 0) hit += st.bonus[c];
    hit = Math.max(1, hit - (def.atkType === 'melee' ? bs.armorM : def.atkType === 'pierce' ? bs.armorP : 0));
    dps.push(hit / (st.reload + def.windup));
    const bite = Math.max(1, bs.atk - (bd.atkType === 'melee' ? st.armorM : bd.atkType === 'pierce' ? st.armorP : 0));
    stands.push(Math.ceil(u.hp / bite) * blow);
    const w = paid(state, u);
    worth.push(w);
    total += w;
    if (def.range <= 0) blades++;
  }
  let shots = 0; // what the shooters alive deal a second
  for (let i = blades; i < n; i++) shots += dps[i];
  let front = 0; // and the blades that can get at it
  for (let i = 0; i < blades && i < FRONT; i++) front += dps[i];
  let hp = beast.hp;
  let lost = 0;
  let secs = 0;
  for (let i = 0; i < n; i++) {
    // The beast is at soldier i: everyone from i on is alive.
    const rate = i < blades ? front + shots : shots;
    const t = stands[i];
    if (rate * t >= hp) return { falls: true, lost, worth: total, secs: secs + hp / rate };
    hp -= rate * t;
    secs += t;
    lost += worth[i];
    if (i < blades) {
      front -= dps[i];
      if (i + FRONT < blades) front += dps[i + FRONT];
    } else shots -= dps[i];
  }
  return { falls: false, lost: total, worth: total, secs };
}

/**
 * The beast part of a bot's army control. In a match without wilds, or for a level that does not hunt, it
 * returns at once and touches nothing; while the beast is asleep or gone it only lets go of what it held.
 * Otherwise the team's leader decides what the team does at the lair, and every bot of the team orders the
 * soldiers it has in hand accordingly. `free` are the bot's soldiers that are not part of an attack wave
 * (siege engines never go); `pressed` says that its town, or an ally's, is under a real attack. Returns the
 * ids of the soldiers on the hunt: the caller leaves them alone.
 */
export function beastDuty(
  state: GameState, p: Player, ai: AIState, lv: Level, free: Entity[], pressed: boolean, cmd: (c: Command) => void,
): number[] {
  const b = state.beast;
  if (!b || !b.on) return NONE;
  const play = PLAY[p.ai];
  if (!play) return NONE;
  const rt = state.rt;
  const beast = b.id !== 0 && b.due === 0 ? rt.byId.get(b.id) : undefined;
  if (!beast || beast.dead) {
    // Asleep, or gone until it is back in its lair. Whoever was on a hunt is free: think() walks the idle home.
    const m = ai.hunt;
    if (m) {
      m.mode = 0;
      if (m.ids.length > 0) m.ids = [];
    }
    return NONE;
  }
  const hunt: HuntMemory = ai.hunt ?? (ai.hunt = { ids: [], out: false, mode: 0, call: 0, since: 0, mx: 0, my: 0, tx: 0, ty: 0, rest: 0 });
  hunt.out = pressed;
  const pid = p.id;
  const myTeam = rt.teams[pid];
  // The leader: the first seat of the team whose level hunts.
  let leader = pid;
  for (const q of state.players) {
    if (q.defeated || rt.teams[q.id] !== myTeam || q.ai <= 0 || !PLAY[q.ai]) continue;
    leader = q.id;
    break;
  }
  let lead: HuntMemory | undefined = hunt;
  if (leader === pid) leadHunt(state, p, lv, hunt, play, beast);
  else {
    hunt.mode = 0; // (a seat that led once and no longer does keeps nothing of it)
    lead = (state.players[leader].aiState as AIState | null)?.hunt;
  }
  const mode = lead ? lead.mode : 0;
  if (!lead || mode === 0 || pressed) {
    // No hunt, or not for this bot. Soldiers it had out there walk home: straight, without stopping to fight.
    if (hunt.ids.length > 0) {
      cmd({ t: 'move', ids: hunt.ids, x: ai.rallyX, y: ai.rallyY });
      hunt.ids = [];
    }
    return NONE;
  }

  // ---- Its soldiers on the hunt: all it has in hand. The ones that are new to it are told first.
  const old = hunt.ids;
  const mine: Entity[] = [];
  const fresh: Entity[] = [];
  for (const u of free) {
    if (!usable(UNITS[u.type])) continue;
    mine.push(u);
    if (old.indexOf(u.id) < 0) fresh.push(u);
  }
  if (mine.length === 0) {
    if (old.length > 0) hunt.ids = [];
    return NONE;
  }
  const idle = (u: Entity): boolean => !u.order && u.queue.length === 0;
  const onBeast = (u: Entity): boolean => {
    const o = u.order;
    return !!o && o.t === 'attack' && o.id === beast.id;
  };
  const near2 = NEAR * NEAR;
  const atLair = (u: Entity): boolean => (u.x - b.x) * (u.x - b.x) + (u.y - b.y) * (u.y - b.y) <= near2;
  /** Walk to the muster point, fighting what stands in the way. */
  const march: number[] = [];
  for (const u of fresh) if (mode !== HUNT_CLEAR) march.push(u.id);
  if (mode === HUNT_MUSTER) {
    // Wait outside the ring. Whoever is still at the beast, or stands idle inside its ring, comes out
    // (straight: a soldier that stops to fight in there keeps a wounded beast from mending).
    const out: number[] = [];
    for (const u of mine) {
      if (fresh.indexOf(u) >= 0) continue;
      if (onBeast(u)) out.push(u.id);
      else if (idle(u)) {
        if ((u.x - b.x) * (u.x - b.x) + (u.y - b.y) * (u.y - b.y) <= LAIR_R * LAIR_R) out.push(u.id);
        else if (dist(u.x, u.y, lead.mx, lead.my) > STRAY) march.push(u.id);
      }
    }
    if (out.length > 0) cmd({ t: 'move', ids: out, x: lead.mx, y: lead.my });
  } else if (mode === HUNT_STRIKE) {
    // At the beast, everyone who is at the lair; the ones still on their way come to the muster point first.
    const at: number[] = [];
    for (const u of mine) {
      if (atLair(u)) {
        if (!onBeast(u)) at.push(u.id);
      } else if (fresh.indexOf(u) < 0 && idle(u)) march.push(u.id);
    }
    if (at.length > 0) cmd({ t: 'attack', ids: at, id: beast.id });
    // (A soldier that was told to march just now and is at the lair already has its order to attack: the later order stands.)
    for (let i = march.length - 1; i >= 0; i--) if (at.indexOf(march[i]) >= 0) march.splice(i, 1);
  } else {
    // At the enemy: whoever is new, idle away from where the enemy stands, or still at the beast.
    const go: number[] = [];
    for (const u of mine) {
      if (fresh.indexOf(u) >= 0 || onBeast(u) || (idle(u) && dist(u.x, u.y, lead.tx, lead.ty) > 2)) go.push(u.id);
    }
    if (go.length > 0) cmd({ t: 'move', ids: go, x: lead.tx, y: lead.ty, am: true });
  }
  if (march.length > 0) cmd({ t: 'move', ids: march, x: lead.mx, y: lead.my, am: true });
  hunt.ids = mine.map((u) => u.id);
  return hunt.ids;
}

/** The leader's part: look at the lair, and call, carry on or call off the team's hunt (HuntMemory.mode). */
function leadHunt(state: GameState, p: Player, lv: Level, hunt: HuntMemory, play: HuntPlay, beast: Entity): void {
  const tick = state.tick;
  if (hunt.mode === 0 && (tick < hunt.rest || (tick + p.id * 7) % LOOK >= lv.think)) return;
  const rt = state.rt;
  const b = state.beast;
  const myTeam = rt.teams[p.id];

  // ---- Who is in: the team's bots that hunt and are not kept at home, and what each of them has in hand.
  const hunts: boolean[] = [];
  for (let i = 0; i < state.players.length; i++) hunts.push(false);
  const busy = new Set<number>(); // soldiers of theirs with other business: an attack wave, a waystone, a camp, scouting
  let seats = 0; // players of the team, for the reward
  for (const q of state.players) {
    if (q.defeated || rt.teams[q.id] !== myTeam) continue;
    seats++;
    if (q.ai <= 0 || !PLAY[q.ai]) continue;
    const m = q.aiState as AIState | null;
    if (!m || m.hunt?.out) continue;
    hunts[q.id] = true;
    if (m.attacking) for (const id of m.waveIds) busy.add(id);
    if (m.cc) for (const id of m.cc.ids) busy.add(id);
    if (m.camp) for (const id of m.camp.ids) busy.add(id);
    if (m.scoutId) busy.add(m.scoutId);
  }

  // ---- The lair: the party (the hunters wherever they are, and soldiers of the team's people that are
  // already at the beast), how much of it is there, and the enemy soldiers that are.
  const near2 = NEAR * NEAR;
  const party: Entity[] = [];
  const here: Entity[] = [];
  let partyWorth = 0;
  let hereWorth = 0;
  let engaged = false; // somebody of the team is at the beast already
  let foe = 0;
  const foeBy: number[] = []; // every enemy team's soldiers, wherever they are
  for (let i = 0; i < state.players.length; i++) foeBy.push(0);
  let fx = 0;
  let fy = 0;
  let fd = 1e18;
  let fid = 0;
  for (const e of state.ents) {
    if (e.k !== K_UNIT || e.dead || e.owner < 0) continue;
    const def = UNITS[e.type];
    if (def.canGather) continue;
    const at = (e.x - b.x) * (e.x - b.x) + (e.y - b.y) * (e.y - b.y) <= near2;
    if (rt.teams[e.owner] !== myTeam) {
      if (usable(def)) foeBy[rt.teams[e.owner]] += worthOf(state, e);
      if (!at) continue;
      foe += worthOf(state, e);
      // (Where the enemy stands: the one of them nearest to the beast's place; of two as near, the older.)
      const d = dist(e.x, e.y, b.hx, b.hy);
      if (d < fd || (d === fd && e.id < fid)) { fd = d; fx = e.x; fy = e.y; fid = e.id; }
      continue;
    }
    const o = e.order;
    const onIt = !!o && o.t === 'attack' && o.id === beast.id;
    if (onIt) engaged = true;
    if (hunts[e.owner]) {
      if (!usable(def) || busy.has(e.id)) continue;
    } else if (!(onIt && state.players[e.owner].ai === 0)) continue;
    const w = worthOf(state, e);
    party.push(e);
    partyWorth += w;
    if (at) { here.push(e); hereWorth += w; }
  }
  // Who has done what to the beast since it was last whole: the kill is the team's only if it ends up with the most.
  let other = 0;
  for (let t = 0; t < b.dmg.length; t++) if (t !== myTeam && b.dmg[t] > other) other = b.dmg[t];
  const winnable = (b.dmg[myTeam] || 0) + beast.hp > other;
  const reward = 2 * beastBounty(b.slain) * seats;
  const fair = (o: Odds, slack: number): boolean => o.falls && o.lost <= play.loss * o.worth * slack && o.lost <= play.pay * reward * slack;
  const rival = foe >= FOE_MIN;
  /**
   * Could an enemy take the kill away? Not if what is left of the party afterwards is a match for the strongest enemy team.
   * (The party and the enemy are strengths; what the hunt would lose is in what the soldiers cost their owner, as the
   * estimate gives it. For a faction that buys soldiers for less that is a little under their weight, so its party is
   * taken for a touch more than is left of it: by its discount on what it loses, which is the least of what this weighs.)
   */
  const safe = (o: Odds): boolean => {
    if (!(play.safe > 0)) return true;
    let most = 0;
    for (let t = 0; t < foeBy.length; t++) if (foeBy[t] > most) most = foeBy[t];
    return partyWorth - o.lost >= play.safe * most;
  };
  const end = (rest: number): void => {
    hunt.mode = 0;
    hunt.call = 0;
    hunt.rest = tick + rest;
    // (News for the people of the team: the screens tell them what their allies are up to.)
    state.events.push({ t: 'beast', what: 'off', team: myTeam });
  };
  const turn = (mode: number): void => {
    hunt.mode = mode;
    hunt.since = tick;
  };

  if (hunt.mode === 0) {
    // ---- A call?
    if (party.length === 0) return;
    // An enemy army at the lair that the party could not beat: stay away.
    if (rival && partyWorth < play.rival * foe) return;
    // The levels that contest march on an enemy army that has wounded the beast, for that alone.
    const contest = rival && play.contest && other > 0 && foe >= CONTEST_MIN;
    if (!contest) {
      // The beast itself: whole (or the team is at it already), the kill would be the team's, and the
      // arithmetic says it falls at a fair price.
      if ((b.hurt !== 0 && !engaged && !rival) || !winnable) return;
      const odds = huntOdds(state, party, beast);
      if (!fair(odds, 1)) return;
      // And nobody could take it away. (Not asked when a person of the team has begun: then the team is in it already.)
      if (!engaged && !safe(odds)) return;
    }
    const at = musterPoint(state, myTeam, state.map.starts[p.id].x, state.map.starts[p.id].y);
    hunt.mx = at[0];
    hunt.my = at[1];
    hunt.call = tick;
    // (With somebody of the team at the beast already there is no time to gather: everyone goes in.)
    turn(engaged && !rival ? HUNT_STRIKE : HUNT_MUSTER);
    state.events.push({ t: 'beast', what: 'hunt', team: myTeam });
    return;
  }

  // ---- A hunt is on: carry on, or call it off.
  if (party.length === 0 || (tick - hunt.call > CALL_MAX && hunt.mode !== HUNT_STRIKE)) { end(REST_SHORT); return; }
  const gathered = hereWorth >= GATHERED * partyWorth;
  const odds = huntOdds(state, party, beast);
  const striking = hunt.mode === HUNT_STRIKE;
  // An enemy army at the lair. A party that is at the beast turns round only for a force that matters, and
  // not when the beast is about to fall; a party that has turned on the enemy stays on it until it is gone.
  const turned = striking ? foe >= Math.max(FOE_MIN, TURN * partyWorth) && !(odds.falls && odds.secs <= FINISH) : rival;
  if (turned) {
    // A stronger rival has the lair: leave it. One the party can beat is fought, once the party is together.
    if (partyWorth < play.rival * foe) { end(REST_RIVAL); return; }
    if (hunt.mode === HUNT_MUSTER) {
      if (tick - hunt.since > MUSTER_MAX) { end(REST_SHORT); return; }
      if (!gathered) return;
    }
    if (hunt.mode !== HUNT_CLEAR) turn(HUNT_CLEAR);
    hunt.tx = fx;
    hunt.ty = fy;
    return;
  }
  if (striking) {
    // What is left of the party can no longer kill what is left of the beast: the fight is lost.
    if (!odds.falls) end(REST_LOST);
    return;
  }
  // Gathering, or the enemy has just been seen off. The price is worked out again: soldiers fall on the
  // way and in a fight with a rival, and allies are called home.
  const cleared = hunt.mode === HUNT_CLEAR;
  if (cleared) turn(HUNT_MUSTER);
  if (!fair(odds, SLACK) || tick - hunt.since > MUSTER_MAX) { end(REST_SHORT); return; }
  // A beast another team has wounded so far that the kill would be theirs is left to mend first. And the
  // party waits while an enemy could take the kill away: armies grow and move while it gathers.
  if (!winnable || (!engaged && !safe(odds))) return;
  // Go: when the party is together; or with the ones at the lair, if they are enough by themselves and the
  // party has waited long enough, has just seen an enemy off, or has wounded the beast already.
  const begun = cleared || (b.dmg[myTeam] || 0) > 0 || tick - hunt.since > MUSTER_WAIT;
  if (gathered || (begun && fair(huntOdds(state, here, beast), 1))) turn(HUNT_STRIKE);
}

// (cos, sin) of the turns tried for the muster point: straight towards the team's side, then 35 and 70 degrees off it.
const TURNS = [[1, 0], [0.8192, 0.5736], [0.8192, -0.5736], [0.342, 0.9397], [0.342, -0.9397]];

/**
 * Where a team gathers for the hunt: MUSTER_OUT outside the ring, towards the middle of the team's starts
 * (`hx`, `hy` if that is the middle of the ring itself), turned aside if a rock pile or a building is there.
 */
function musterPoint(state: GameState, team: number, hx: number, hy: number): [number, number] {
  const b = state.beast;
  const rt = state.rt;
  const starts = state.map.starts;
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (const q of state.players) {
    if (q.defeated || rt.teams[q.id] !== team) continue;
    sx += starts[q.id].x;
    sy += starts[q.id].y;
    n++;
  }
  let dx = n > 0 ? sx / n - b.x : 0;
  let dy = n > 0 ? sy / n - b.y : 0;
  if (dx * dx + dy * dy < 4) { dx = hx - b.x; dy = hy - b.y; }
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const r = LAIR_R + MUSTER_OUT;
  for (const t of TURNS) {
    const x = b.x + (ux * t[0] - uy * t[1]) * r;
    const y = b.y + (ux * t[1] + uy * t[0]) * r;
    if (!blockedAt(state, x, y) && !blockedAt(state, x - 1, y) && !blockedAt(state, x + 1, y) && !blockedAt(state, x, y - 1) && !blockedAt(state, x, y + 1)) return [x, y];
  }
  return [b.x + ux * r, b.y + uy * r];
}
