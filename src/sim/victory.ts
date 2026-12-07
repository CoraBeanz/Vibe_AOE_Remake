// Ways to win a match other than conquest. Both are off by default and are
// set per match in GameConfig:
//
//   Concord (config.concord, minutes): a team that holds most of the map's
//   waystones starts a public countdown. It is reset the moment the hold
//   breaks, and when it runs out that team wins.
//
//   Sundown (config.timeLimit, minutes): when the time is up, the team with
//   the highest score wins; equal best scores are a draw.
//
// updateVictory() runs once per tick from step(), after conquest has been
// decided for that tick. With both rules off it does nothing at all.

import { K_BUILDING, MAX_PLAYERS, TICK_RATE } from './constants';
import { GameState, Player } from './state';

/** GameState.wonBy: every other team was wiped out. Also the value while the match is running. */
export const WON_BY_CONQUEST = 0;
/** A Concord countdown ran out. */
export const WON_BY_CONCORD = 1;
/** The time limit was reached and the score decided. */
export const WON_BY_TIME = 2;

/** The Concord countdowns a lobby or a skirmish setup offers, in minutes (0 = off). The simulation takes any 3 to 30. */
export const CONCORD_CHOICES = [0, 6, 10, 15];
/** The time limits on offer, in minutes (0 = none). The simulation takes any 10 to 180. */
export const TIME_LIMIT_CHOICES = [0, 30, 45, 60, 90, 120];

/** Ticks between two looks at who holds the waystones (they change hands on a beat of this length too). */
const CONCORD_EVERY = 10;
const MINUTE = 60 * TICK_RATE;

// What a score is made of. Deeds first, then what the player has to show for them.
const SCORE_KILL = 10;
const SCORE_RAZED = 40;
const SCORE_TRAINED = 2;
const SCORE_BUILT = 5;
/** Resources gathered that are worth one point. */
const SCORE_GATHER_PER = 20;
const SCORE_POP = 10;
const SCORE_BUILDING = 15;
const SCORE_WAYSTONE = 100;
const SCORE_AGE = 400;
const SCORE_TECH = 40;

/** What every player has standing on the map right now, counted in one pass over the entities. */
export interface Holdings {
  /** Finished buildings by player id (waystones are counted apart). */
  buildings: number[];
  /** Waystones held, by player id. */
  waystones: number[];
  /** Waystones on the map. */
  totalWaystones: number;
}

export function countHoldings(state: GameState): Holdings {
  const buildings: number[] = [];
  const waystones: number[] = [];
  for (let i = 0; i < state.players.length; i++) {
    buildings.push(0);
    waystones.push(0);
  }
  let totalWaystones = 0;
  for (const e of state.ents) {
    if (e.k !== K_BUILDING || e.dead) continue;
    if (e.type === 'waystone') {
      totalWaystones++;
      if (e.owner >= 0) waystones[e.owner]++;
    } else if (e.owner >= 0 && e.built) buildings[e.owner]++;
  }
  return { buildings, waystones, totalWaystones };
}

/**
 * A player's score, a whole number: what they did (kills, buildings razed,
 * soldiers trained, buildings put up, resources gathered) plus what they
 * have (population, buildings standing, waystones held, age, technologies).
 * Sundown decides a match on it, and the HUD shows it. Pass `holdings` when
 * scoring several players, so the entities are counted once.
 */
export function playerScore(state: GameState, p: Player, holdings?: Holdings): number {
  const h = holdings ?? countHoldings(state);
  const sc = p.score;
  let techs = 0;
  for (const k in p.techs) if (p.techs[k]) techs++;
  const gathered = sc.gathered[0] + sc.gathered[1] + sc.gathered[2] + sc.gathered[3];
  return sc.kills * SCORE_KILL
    + sc.razed * SCORE_RAZED
    + sc.trained * SCORE_TRAINED
    + sc.built * SCORE_BUILT
    + Math.floor(gathered / SCORE_GATHER_PER)
    + p.pop * SCORE_POP
    + h.buildings[p.id] * SCORE_BUILDING
    + h.waystones[p.id] * SCORE_WAYSTONE
    + p.age * SCORE_AGE
    + techs * SCORE_TECH;
}

/**
 * Score of every team, by team id: the sum over its players, defeated ones
 * included (what they did before they fell still counts for their team).
 */
export function teamScores(state: GameState): number[] {
  const out: number[] = [];
  for (let t = 0; t < MAX_PLAYERS; t++) out.push(0);
  const h = countHoldings(state);
  for (const p of state.players) out[p.team] += playerScore(state, p, h);
  return out;
}

/** Ticks left on the Concord countdown, or -1 when none is running. */
export function concordLeft(state: GameState): number {
  const c = state.concord;
  if (!(state.config.concord > 0) || !c || c.team < 0) return -1;
  const left = c.since + state.config.concord * MINUTE - state.tick;
  return left > 0 ? left : 0;
}

/** Ticks left until the time limit, or -1 when the match has none. */
export function timeLeft(state: GameState): number {
  if (!(state.config.timeLimit > 0)) return -1;
  const left = state.config.timeLimit * MINUTE - state.tick;
  return left > 0 ? left : 0;
}

function win(state: GameState, team: number, by: number): void {
  state.winner = team;
  state.wonBy = by;
  state.events.push({ t: 'win', team });
}

/** Did a countdown that is looked at every `every` ticks pass `mark` ticks left just now? */
function passed(left: number, mark: number, every: number): boolean {
  return left <= mark && left + every > mark;
}

function updateConcord(state: GameState): void {
  const c = state.concord;
  // Waystones held by each team. A defeated player's waystones went neutral when they fell.
  const held: number[] = [];
  for (let t = 0; t < MAX_PLAYERS; t++) held.push(0);
  let total = 0;
  for (const e of state.ents) {
    if (e.type !== 'waystone' || e.dead) continue;
    total++;
    if (e.owner >= 0 && !state.players[e.owner].defeated) held[state.players[e.owner].team]++;
  }
  // "Most" is strictly more than half, so at most one team can have it.
  let holder = -1;
  for (let t = 0; t < MAX_PLAYERS; t++) if (held[t] * 2 > total) holder = t;
  if (holder !== c.team) {
    if (c.team >= 0) state.events.push({ t: 'concord', team: c.team, what: 'reset' });
    c.team = holder;
    c.since = holder >= 0 ? state.tick : 0;
    if (holder >= 0) state.events.push({ t: 'concord', team: holder, what: 'start' });
    return;
  }
  if (holder < 0) return;
  const left = c.since + state.config.concord * MINUTE - state.tick;
  if (left <= 0) win(state, holder, WON_BY_CONCORD);
  else if (passed(left, 5 * MINUTE, CONCORD_EVERY)) state.events.push({ t: 'concord', team: holder, what: 'five' });
  else if (passed(left, MINUTE, CONCORD_EVERY)) state.events.push({ t: 'concord', team: holder, what: 'one' });
}

function updateSundown(state: GameState): void {
  const left = state.config.timeLimit * MINUTE - state.tick;
  if (left > 0) {
    if (left === 5 * MINUTE) state.events.push({ t: 'sundown', what: 'five' });
    else if (left === MINUTE) state.events.push({ t: 'sundown', what: 'one' });
    return;
  }
  // Time is up: the best score among the teams still standing wins, and equal best scores draw.
  const scores = teamScores(state);
  const alive: boolean[] = [];
  for (let t = 0; t < MAX_PLAYERS; t++) alive.push(false);
  for (const p of state.players) if (!p.defeated) alive[p.team] = true;
  let best = -2;
  let bestScore = -1;
  for (let t = 0; t < MAX_PLAYERS; t++) {
    if (!alive[t]) continue;
    if (scores[t] > bestScore) {
      best = t;
      bestScore = scores[t];
    } else if (scores[t] === bestScore) best = -2;
  }
  win(state, best, WON_BY_TIME);
}

/**
 * Concord and Sundown, for matches that have them. Called by step() once per
 * tick while nobody has won, after the tick's defeats have been decided, so
 * conquest in the same tick comes first, then Concord, then the clock.
 */
export function updateVictory(state: GameState): void {
  const cfg = state.config;
  if (cfg.concord > 0 && state.tick % CONCORD_EVERY === 0) updateConcord(state);
  if (cfg.timeLimit > 0 && state.winner === -1) updateSundown(state);
}
