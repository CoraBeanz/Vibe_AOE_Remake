// What a bot of the standard game does about a Concord countdown: it sends
// soldiers to break an enemy countdown, guards the waystones of its own
// team, and takes the waystones on its side of the map. Called from think()
// in ai.ts at the start of its army control; the soldiers it puts on a job
// are left out of the rest of that section (waves, reserve, defence, the walk
// back to the rally point) until the job is over.
//
// The rule of the house holds here too: a bot acts only through the commands
// a player has (an attack-move to a waystone), and decides from what every
// player can see. The countdown and who holds each waystone are public, and
// the bots already weigh the armies they can see the same way in think().
// It needs no random numbers.
//
// Keepfall has its own waystone play in ai_keepfall.ts, and think() is not
// called there; should Concord ever be switched on in a Keepfall match, this
// file does nothing (see concordDuty()).

import { FOOD, GOLD, K_UNIT, TICK_RATE, WOOD } from './constants';
import type { Command } from './commands';
import { UNITS } from './defs';
import { dist } from './dmath';
import { isKeepfall } from './keepfall';
import { CELL, Entity, GameState, Player } from './state';
import { concordLeft } from './victory';
import type { AIState, Level } from './ai';

/** A bot's Concord memory: plain data in Player.aiState (hashed, in snapshots), created on its first decision in a Concord match. */
export interface ConcordMemory {
  /** The job its soldiers are on: one of the JOB_ values (0 = none). */
  job: number;
  /** The waystone of the job (0 = none). */
  ws: number;
  /** The soldiers on the job. Dead ones are dropped at the next decision. */
  ids: number[];
  /** Tick the job began. */
  since: number;
  /** No new claim before this tick (after a claim that came to nothing). */
  rest: number;
}

/** Break an enemy countdown: take one of the waystones the counting team holds. */
export const JOB_BREAK = 1;
/** Drive enemies away from a waystone of the bot's own team. */
export const JOB_GUARD = 2;
/** Take a waystone on the bot's side of the map (or the one its team lacks for most). */
export const JOB_CLAIM = 3;
/** Brutal only: stay at a waystone it took while its team's countdown runs. */
export const JOB_HOLD = 4;

const MINUTE = 60 * TICK_RATE;

/** How each level plays for Concord, by Player.ai (1 Easy .. 4 Brutal). */
interface ConcordPlay {
  /** Breaks an enemy countdown only once it has this few ticks left (0 = no such wait) ... */
  last: number;
  /** ... or once this share of it has run ... */
  share: number;
  /** ... and never before it has run this many ticks (a waystone that flips for a moment is not worth a march). */
  settle: number;
  /** Soldiers it sends to a waystone (0 = as many as the enemy standing there calls for, judged with Level.judge). */
  few: number;
  /** With this few ticks left on an enemy countdown it sends everything, an attack wave included (0 = never). */
  allIn: number;
  /** Guards its team's waystones: 0 never, 1 while its team's countdown runs, 2 whenever enemies come to one. */
  guard: number;
  /** Claims waystones: 0 never, 1 those on its side of the map, 2 also the one its team lacks for most, when it is the stronger there. */
  claim: number;
  /** Keeps soldiers at a waystone it took while its team's countdown runs. */
  hold: boolean;
}

const PLAY: (ConcordPlay | null)[] = [
  null,
  // Easy: late, with a few soldiers, and nothing else. A person can win by Concord against it.
  { last: 2 * MINUTE, share: 0, settle: 0, few: 4, allIn: 0, guard: 0, claim: 0, hold: false },
  // Medium: once half the countdown has run; guards only a countdown of its own; claims its side.
  { last: 0, share: 0.5, settle: 0, few: 8, allIn: 0, guard: 1, claim: 1, hold: false },
  // Hard: after 30 seconds, sized to the enemy there; everything in the last three minutes.
  { last: 0, share: 0, settle: 30 * TICK_RATE, few: 0, allIn: 3 * MINUTE, guard: 2, claim: 2, hold: false },
  // Brutal: as Hard, and it keeps the waystones it took.
  { last: 0, share: 0, settle: 30 * TICK_RATE, few: 0, allIn: 3 * MINUTE, guard: 2, claim: 2, hold: true },
];

/** Soldiers on a job walk to a point this far from the waystone's centre, on the side of their home (capture reaches 4 tiles). */
const STAND = 2;
/** Enemy soldiers this close to a waystone are what a detachment is sized against. */
const NEAR = 8;
/** Enemy units this close to a waystone of the team's are trespassers a guard drives off. */
const GUARD_NEAR = 6;
/** A soldier on a job that has ended up idle further than this from the waystone (it chased someone) walks back. */
const STRAY = 7;
/** A detachment sized by the enemy (Hard, Brutal) has at least this many soldiers ... */
const MIN_GROUP = 4;
/** ... at least this much army value even against nobody ... */
const MIN_WORTH = 250;
/** ... and this many times the value of the enemy standing there, times Level.judge. */
const MARGIN = 1.3;
/** Soldiers that go to claim a waystone on the bot's own side. */
const CLAIM_GROUP = 5;
/** Soldiers a Brutal bot leaves at a waystone it took. */
const HOLD_GROUP = 3;
/** A job not done after this many ticks is given up (by job; the hold has no limit). */
const JOB_TICKS = [0, 5 * MINUTE, 2 * MINUTE, 3 * MINUTE, 0];
/** After a claim that came to nothing, no claim for this long. */
const CLAIM_REST = 2 * MINUTE;

const NONE: number[] = [];

/** One waystone as a decision sees it. */
interface Stone {
  e: Entity;
  /** Team that holds it (-1 = nobody). */
  team: number;
  /** Army value of the bot's enemies within NEAR. */
  foe: number;
  /** Enemy units of any kind within GUARD_NEAR. */
  trespass: number;
}

const worthOf = (state: GameState, u: Entity): number => {
  const c = state.rt.stats[u.owner].types[u.type].cost;
  return c[FOOD] + c[WOOD] + c[GOLD];
};

/**
 * The Concord part of a bot's army control. With Concord off (or in
 * Keepfall) it returns at once and touches nothing, not even the bot's
 * memory. Otherwise it keeps or picks a job at a waystone, orders the
 * soldiers it needs out of `army` (siege engines never go), and returns the
 * ids of the soldiers on the job: the caller leaves them alone. Soldiers it
 * takes from an attack wave leave `ai.waveIds`.
 */
export function concordDuty(
  state: GameState, p: Player, ai: AIState, lv: Level, army: Entity[], cmd: (c: Command) => void,
): number[] {
  // Keepfall's bots play for waystones in ai_keepfall.ts; think() does not even run there.
  if (!(state.config.concord > 0) || isKeepfall(state)) return NONE;
  const play = PLAY[p.ai];
  if (!play) return NONE;
  const rt = state.rt;
  const pid = p.id;
  const myTeam = rt.teams[pid];
  const cc: ConcordMemory = ai.cc ?? (ai.cc = { job: 0, ws: 0, ids: [], since: 0, rest: 0 });
  const starts = state.map.starts;
  const homeX = starts[pid].x;
  const homeY = starts[pid].y;

  // ---- The waystones, who holds them and who stands near them.
  const stones: Stone[] = [];
  const held: number[] = [];
  for (let t = 0; t < state.players.length; t++) held.push(0);
  for (const e of state.ents) {
    if (e.type !== 'waystone' || e.dead) continue;
    const team = e.owner >= 0 && !state.players[e.owner].defeated ? rt.teams[e.owner] : -1;
    if (team >= 0) held[team]++;
    stones.push({ e, team, foe: 0, trespass: 0 });
  }
  if (stones.length === 0) return dropJob(cc);
  for (const s of stones) {
    const b = s.e;
    const cx0 = Math.max(0, Math.floor((b.x - NEAR) / CELL));
    const cy0 = Math.max(0, Math.floor((b.y - NEAR) / CELL));
    const cx1 = Math.min(rt.cw - 1, Math.floor((b.x + NEAR) / CELL));
    const cy1 = Math.min(rt.ch - 1, Math.floor((b.y + NEAR) / CELL));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const cell = rt.cells[cy * rt.cw + cx];
        for (let i = 0; i < cell.length; i++) {
          const u = cell[i];
          if (u.k !== K_UNIT || u.dead || u.owner < 0 || rt.teams[u.owner] === myTeam) continue;
          const d = dist(u.x, u.y, b.x, b.y);
          if (d > NEAR) continue;
          if (d <= GUARD_NEAR) s.trespass++;
          if (!UNITS[u.type].canGather) s.foe += worthOf(state, u);
        }
      }
    }
  }
  const total = stones.length;
  const half = Math.floor(total / 2);
  const left = concordLeft(state);
  const counting = left > 0 ? state.concord.team : -1;
  const ran = left > 0 ? state.config.concord * MINUTE - left : 0;

  // ---- The soldiers it has: alive, its own, no siege engines. The ones on the job come first.
  const byId = rt.byId;
  const mine: Entity[] = [];
  for (const id of cc.ids) {
    const u = byId.get(id);
    if (u && !u.dead && u.owner === pid) mine.push(u);
  }
  const usable = (u: Entity): boolean => !UNITS[u.type].onlyBuildings;

  // ---- Is the current job still on?
  const stoneOf = (id: number): Stone | null => {
    for (const s of stones) if (s.e.id === id) return s;
    return null;
  };
  let cur = cc.job > 0 ? stoneOf(cc.ws) : null;
  if (cur && mine.length === 0) {
    // Everyone on the job fell. A claim is not tried again for a while: the enemy evidently wants that waystone.
    if (cc.job === JOB_CLAIM) cc.rest = state.tick + CLAIM_REST;
    cur = null;
  }
  if (cur && JOB_TICKS[cc.job] > 0 && state.tick - cc.since > JOB_TICKS[cc.job]) {
    if (cc.job === JOB_CLAIM) cc.rest = state.tick + CLAIM_REST;
    cur = null;
  }
  // The team has most of the waystones (its countdown runs, or starts at the next look).
  const most = held[myTeam] * 2 > total;
  if (cur && cc.job === JOB_HOLD && (!most || cur.team !== myTeam)) cur = null;
  if (cur && cc.job !== JOB_HOLD && cur.team === myTeam && cur.trespass === 0) {
    // Done: the waystone is the team's and nobody else stands at it. Brutal keeps a few soldiers there
    // while its team's countdown runs; everyone else is free, and think() walks them back to the rally point.
    if (play.hold && most) {
      mine.sort((a, b) => a.id - b.id);
      mine.length = Math.min(mine.length, HOLD_GROUP);
      cc.job = JOB_HOLD;
      cc.since = state.tick;
    } else cur = null;
  }
  if (!cur) {
    cc.job = 0;
    cc.ws = 0;
    mine.length = 0;
  }

  // ---- A new job, if one comes before the current one.
  /** Is this bot the one of its team (seats from `minAi` up) whose start is nearest to `s`? Then it answers for it. */
  const answers = (s: Stone, minAi: number): boolean => {
    let best = -1;
    let bestD = 1e18;
    for (const q of state.players) {
      if (q.defeated || rt.teams[q.id] !== myTeam || q.ai < minAi) continue;
      const d = dist(starts[q.id].x, starts[q.id].y, s.e.x, s.e.y);
      if (d < bestD) { bestD = d; best = q.id; }
    }
    return best === pid;
  };
  /** Is `s` on this bot's side of the map: nearer its start than any enemy's? */
  const ownSide = (s: Stone): boolean => {
    const d = dist(homeX, homeY, s.e.x, s.e.y);
    for (const q of state.players) {
      if (q.defeated || rt.teams[q.id] === myTeam) continue;
      if (dist(starts[q.id].x, starts[q.id].y, s.e.x, s.e.y) <= d) return false;
    }
    return true;
  };
  const nearest = (list: Stone[]): Stone | null => {
    let best: Stone | null = null;
    let bestD = 1e18;
    for (const s of list) {
      const d = dist(homeX, homeY, s.e.x, s.e.y);
      if (d < bestD || (d === bestD && best && s.e.id < best.e.id)) { bestD = d; best = s; }
    }
    return best;
  };
  // What it could send without touching an attack wave (the soldiers of the job in hand included: a job
  // that comes first takes them over).
  let freeWorth = 0;
  let freeN = 0;
  const waveSet = ai.attacking ? ai.waveIds : NONE;
  for (const u of army) {
    if (!usable(u) || waveSet.indexOf(u.id) >= 0) continue;
    freeWorth += worthOf(state, u);
    freeN++;
  }

  let job = cur ? cc.job : 0;
  let goal: Stone | null = cur;
  // 1. Break an enemy countdown.
  if (counting >= 0 && counting !== myTeam && (job === 0 || job > JOB_BREAK)
    && ran >= play.settle && (play.last === 0 || left <= play.last) && ran >= play.share * state.config.concord * MINUTE) {
    const theirs: Stone[] = [];
    for (const s of stones) if (s.team === counting) theirs.push(s);
    // Taking one waystone undoes a bare majority; every one held beyond it is one more that must fall. The
    // team's bots each go for their own nearest, and a bot whose allies are already on too few different
    // waystones goes for one nobody has taken on yet.
    const need = held[counting] - half;
    const taken: number[] = [];
    for (const q of state.players) {
      if (q.id === pid || q.defeated || rt.teams[q.id] !== myTeam || q.ai <= 0) continue;
      const m = (q.aiState as AIState | null)?.cc;
      if (m && m.job === JOB_BREAK && taken.indexOf(m.ws) < 0) taken.push(m.ws);
    }
    // The levels that size a detachment by the enemy (Hard, Brutal) skip a waystone held by more than
    // everything they have could beat, until the countdown is nearly out and they send all they have anyway.
    let pool = theirs;
    if (play.few === 0 && !(left <= play.allIn)) {
      const can = freeWorth + waveWorth(state, army, ai, usable);
      pool = theirs.filter((s) => can >= Math.max(lv.judge, 1) * MARGIN * s.foe);
    }
    if (taken.length < need) {
      const fresh = pool.filter((s) => taken.indexOf(s.e.id) < 0);
      if (fresh.length > 0) pool = fresh;
    }
    const s = nearest(pool);
    if (s && freeN + countWave(army, ai, usable) > 0) { job = JOB_BREAK; goal = s; }
  }
  // 2. Guard a waystone of the team's that enemies have come to (one bot answers: the nearest).
  if (job === 0 || job > JOB_GUARD) {
    const minAi = counting === myTeam ? 2 : 3;
    if (play.guard === 2 || (play.guard === 1 && counting === myTeam)) {
      const list: Stone[] = [];
      for (const s of stones) {
        if (s.team !== myTeam || s.trespass === 0 || !answers(s, minAi)) continue;
        // The levels that judge a fight do not throw soldiers at an army they cannot beat.
        if (lv.judge > 0 && freeWorth < s.foe) continue;
        list.push(s);
      }
      const s = nearest(list);
      if (s && freeN > 0) { job = JOB_GUARD; goal = s; }
    }
  }
  // 3. Claim a waystone that its team does not hold: on its side of the map, or (Hard, Brutal) the one
  // its team lacks for most, when it is the stronger there.
  if ((job === 0 || job > JOB_CLAIM) && play.claim > 0 && !ai.attacking && state.tick >= cc.rest && freeN >= CLAIM_GROUP) {
    const list: Stone[] = [];
    // The one waystone the team lacks for most (a team that already has most keeps it with guards, not by more claims).
    const short = held[myTeam] * 2 <= total && (held[myTeam] + 1) * 2 > total;
    for (const s of stones) {
      if (s.team === myTeam || !answers(s, 2)) continue;
      if (ownSide(s)) {
        if (s.foe <= freeWorth) list.push(s);
      } else if (play.claim === 2 && short && freeWorth >= Math.max(lv.judge, 1) * MARGIN * s.foe) list.push(s);
    }
    const s = nearest(list);
    if (s) { job = JOB_CLAIM; goal = s; }
  }

  if (!goal || job === 0) return dropJob(cc);
  if (job !== cc.job || goal.e.id !== cc.ws) {
    // A new job (it may come before the one in hand). At the same waystone the soldiers stay on it;
    // elsewhere the ones of the old job are free and can be picked again like any other.
    if (goal.e.id !== cc.ws) mine.length = 0;
    cc.job = job;
    cc.ws = goal.e.id;
    cc.since = state.tick;
  }

  // ---- How many soldiers the job wants.
  const allIn = job === JOB_BREAK && play.allIn > 0 && left > 0 && left <= play.allIn;
  let wantN = 0;
  let wantWorth = 0;
  if (job === JOB_HOLD) wantN = 0;
  else if (allIn) wantN = 1e9;
  else if (job === JOB_CLAIM && ownSide(goal)) wantN = CLAIM_GROUP;
  else if (play.few > 0) wantN = play.few;
  else {
    wantN = MIN_GROUP;
    wantWorth = Math.max(MIN_WORTH, Math.max(lv.judge, 1) * MARGIN * goal.foe);
  }
  let haveWorth = 0;
  for (const u of mine) haveWorth += worthOf(state, u);

  // ---- Top the group up: soldiers at home first, nearest the waystone first. A break may also take
  // soldiers from an attack wave when home has too few; with the countdown nearly out it takes them all.
  const ws = goal.e;
  const add: Entity[] = [];
  if (mine.length < wantN || haveWorth < wantWorth) {
    const cands: { u: Entity; k: number }[] = [];
    for (const u of army) {
      if (!usable(u) || mine.indexOf(u) >= 0) continue;
      const inWave = waveSet.indexOf(u.id) >= 0;
      if (inWave && job !== JOB_BREAK) continue;
      cands.push({ u, k: dist(u.x, u.y, ws.x, ws.y) + (inWave ? 1e6 : 0) });
    }
    cands.sort((a, b) => a.k - b.k || a.u.id - b.u.id);
    for (const c of cands) {
      if (mine.length >= wantN && haveWorth >= wantWorth) break;
      mine.push(c.u);
      add.push(c.u);
      haveWorth += worthOf(state, c.u);
    }
  }
  // Soldiers taken from the wave are no longer part of it; with everything gone to the waystone there is no wave.
  if (ai.attacking && add.length > 0) {
    ai.waveIds = ai.waveIds.filter((id) => add.every((u) => u.id !== id));
    if (allIn) {
      ai.attacking = false;
      ai.waveIds = [];
    }
  }
  if (mine.length === 0) return dropJob(cc);

  // ---- Orders: the new ones march, and only those that strayed idle from the waystone are sent back.
  const dx = homeX - ws.x;
  const dy = homeY - ws.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  const px = ws.x + (dx / d) * STAND;
  const py = ws.y + (dy / d) * STAND;
  const go: number[] = [];
  for (const u of add) go.push(u.id);
  for (const u of mine) {
    if (add.indexOf(u) >= 0) continue;
    if (!u.order && u.queue.length === 0 && dist(u.x, u.y, ws.x, ws.y) > STRAY) go.push(u.id);
  }
  if (go.length > 0) cmd({ t: 'move', ids: go, x: px, y: py, am: true });
  cc.ids = mine.map((u) => u.id);
  return cc.ids;
}

function waveWorth(state: GameState, army: Entity[], ai: AIState, usable: (u: Entity) => boolean): number {
  if (!ai.attacking) return 0;
  let v = 0;
  for (const u of army) if (usable(u) && ai.waveIds.indexOf(u.id) >= 0) v += worthOf(state, u);
  return v;
}

function countWave(army: Entity[], ai: AIState, usable: (u: Entity) => boolean): number {
  if (!ai.attacking) return 0;
  let n = 0;
  for (const u of army) if (usable(u) && ai.waveIds.indexOf(u.id) >= 0) n++;
  return n;
}

function dropJob(cc: ConcordMemory): number[] {
  cc.job = 0;
  cc.ws = 0;
  if (cc.ids.length > 0) cc.ids = [];
  return NONE;
}
