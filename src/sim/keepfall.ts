// Keepfall: the game mode without an economy.
//
// Nobody gathers and nobody trains. Every player starts with one Keep, and a
// keep musters soldiers by itself for nothing: its owner only chooses which
// kind. A soldier takes its whole price divided by KEEPFALL_PACE to arrive,
// so equal value arrives at equal speed and the counters of the standard game
// hold here too. Each waystone a player holds speeds their keeps up.
//
// Ages come from fighting: a player advances at the kill counts of
// KEEPFALL_AGE_KILLS, and with the age come every unit of it and the drills
// of the soldiers. The other upgrades the player researches, for nothing but
// time, at the Forge and the Guildhall that stand behind the first keep
// (keepfall_works.ts): an age only opens them.
// Nobody is left behind for long: KEEPFALL_FOLLOW seconds after the first
// player of the match reaches an age everybody has it, and at the minutes of
// KEEPFALL_AGE_MINUTES it comes whatever the kills. So being first is worth
// a known stretch of better soldiers, and no more than that.
//
// Keeps are proof against soldiers and fall to rams. The player who razes a
// finished keep is paid KEEPFALL_SPOILS stone, the price of raising one of
// their own, which then builds itself. A player with no keep left is out.
//
// Everything here is switched by GameConfig.mode: a standard match never
// reaches this file except through the guards at its top.

import { DT, K_BUILDING, STONE, TICK_RATE } from './constants';
import {
  BUILDINGS, KEEPFALL_AGE_KILLS, KEEPFALL_AGE_MINUTES, KEEPFALL_FIRST, KEEPFALL_FOLLOW, KEEPFALL_PACE,
  KEEPFALL_SPOILS, KEEPFALL_WAYSTONE_PCT, TECHS, UNITS,
} from './defs';
import {
  areEnemies, canAfford, canPlace, Entity, GameState, maxHpOf, pay, refreshStats, SOLID_AT, solidify, spawnBuilding,
  statsOf,
} from './state';
import { placeWorks, researchedInKeepfall } from './keepfall_works';
import { completeBuilding } from './units';

export interface ModeDef {
  key: string;
  name: string;
  desc: string;
}

/** The game modes a match can be set to (GameConfig.mode). The first is the default. */
export const MODES: Record<string, ModeDef> = {
  standard: {
    key: 'standard',
    name: 'Standard',
    desc: 'Villagers, four resources and four ages: grow a town, raise an army and destroy every enemy building.',
  },
  keepfall: {
    key: 'keepfall',
    name: 'Keepfall',
    desc: 'No economy. Your keeps muster soldiers by themselves, kills advance your age, upgrades cost nothing but the time to research them, and razing a keep pays for one of your own. Lose your last keep and you are out.',
  },
};
export const MODE_KEYS = Object.keys(MODES);

export function isKeepfall(state: GameState): boolean {
  return state.config.mode === 'keepfall';
}

/** The soldiers a keep of player `pid` may muster now, in roster order. Never villagers. */
export function musterChoices(state: GameState, pid: number): string[] {
  const p = state.players[pid];
  const out: string[] = [];
  if (!p) return out;
  for (const k in UNITS) {
    const u = UNITS[k];
    if (!u.canGather && !u.canBuild && !u.wild && !u.hero && u.age <= p.age) out.push(k);
  }
  return out;
}

/**
 * Seconds a keep of player `pid` needs for one `unit` at the plain pace: its
 * whole price, as that player pays it, divided by KEEPFALL_PACE. Waystones
 * shorten the wait through state.rt.kfPace, which scales the progress made
 * each tick (see musterPace()), not this figure.
 */
export function musterTime(state: GameState, pid: number, unit: string): number {
  const cost = state.rt.stats[pid].types[unit].cost;
  let total = 0;
  for (let r = 0; r < cost.length; r++) total += cost[r];
  return Math.max(1, total / KEEPFALL_PACE);
}

/** How fast the keeps of player `pid` muster this tick: 1, plus KEEPFALL_WAYSTONE_PCT percent per waystone held. */
export function musterPace(state: GameState, pid: number): number {
  const v = state.rt.kfPace[pid];
  return v === undefined ? 1 : v;
}

/** The unit keep `b` is mustering: the head of its queue ('' while it has none). */
export function musterOf(b: Entity): string {
  const item = b.q.length > 0 ? b.q[0] : null;
  return item && item.u ? item.u : '';
}

/**
 * The `muster` command: the listed keeps of player `pid` muster `unit` from
 * now on. Work already done on another kind of soldier is lost, so switching
 * to answer the enemy costs a little time.
 */
export function setMuster(state: GameState, pid: number, ids: number[], unit: string): void {
  if (!isKeepfall(state) || musterChoices(state, pid).indexOf(unit) < 0) return;
  for (const id of ids) {
    const b = state.rt.byId.get(id);
    if (!b || b.dead || b.owner !== pid || b.k !== K_BUILDING || !b.built || !BUILDINGS[b.type].muster) continue;
    if (musterOf(b) === unit) continue;
    b.q = [{ u: unit, p: 0 }];
    b.stall = false;
  }
}

/**
 * The `raise` command: player `pid` founds a keep on tile (tx,ty), paid from
 * the spoils of razed keeps. Nobody builds it: it rises by itself
 * (updateKeepfall), and until it stands it is as frail as any foundation.
 */
export function raiseKeep(state: GameState, pid: number, tx: number, ty: number): void {
  if (!isKeepfall(state)) return;
  const p = state.players[pid];
  if (!canPlace(state, 'keep', tx, ty)) return;
  const cost = state.rt.stats[pid].types.keep.cost;
  if (!canAfford(p, cost)) {
    state.events.push({ t: 'note', player: pid, msg: 'Not enough stone: raze a keep to raise one' });
    return;
  }
  pay(p, cost);
  spawnBuilding(state, 'keep', pid, tx, ty, false);
}

/** Where a player stands on the way to the next age. */
export interface KeepfallProgress {
  /** Enemy soldiers this player has killed. */
  kills: number;
  /** Kills that bring the next age (0 in the Crown Age). */
  need: number;
  /**
   * Tick at which the next age comes whatever the kills (0 in the Crown Age):
   * KEEPFALL_FOLLOW seconds after the first player got there, and the clock's
   * minute at the latest.
   */
  atTick: number;
  /** Tick at which the first player of the match reached that age (0: nobody has yet, or the Crown Age). */
  first: number;
}

/**
 * The tick at which everyone still in age `age` (0 to 2) is taken to the
 * next whatever their kills: the clock's minute, or KEEPFALL_FOLLOW seconds
 * after the first player of the match got there, whichever comes sooner.
 */
export function keepfallAgeDue(state: GameState, age: number): number {
  const clock = KEEPFALL_AGE_MINUTES[age] * 60 * TICK_RATE;
  const first = state.kfAges[age];
  return first > 0 ? Math.min(clock, first + KEEPFALL_FOLLOW * TICK_RATE) : clock;
}

export function keepfallProgress(state: GameState, pid: number): KeepfallProgress {
  const p = state.players[pid];
  const top = p.age >= KEEPFALL_AGE_KILLS.length;
  return {
    kills: p.score.kills,
    need: top ? 0 : KEEPFALL_AGE_KILLS[p.age],
    atTick: top ? 0 : keepfallAgeDue(state, p.age),
    first: top ? 0 : state.kfAges[p.age],
  };
}

/**
 * Take player `pid` to the next age and hand them the technologies that come
 * with it (the drills of the soldiers; not what the Forge and the Guildhall
 * research), in one go: one recount of their stats, one `age` event.
 */
function advance(state: GameState, pid: number): void {
  const p = state.players[pid];
  const to = p.age + 1;
  // Living things gain the hit points their upgrades add, as after any research.
  const before = new Map<number, number>();
  for (const e of state.ents) if (e.owner === pid && !e.dead) before.set(e.id, maxHpOf(state, e));
  p.age = to;
  for (const k in TECHS) {
    const t = TECHS[k];
    // What the player researches at the Forge and the Guildhall is only opened by the age (keepfall_works.ts).
    if (researchedInKeepfall(k)) continue;
    // Every other technology the new age allows; of the age-ups themselves, only the ones now behind the player.
    // Not one that is priced by the match (Spies, spies.ts): that is bought for what the enemy has left, and
    // an age that brought it would take the fog out of every Keepfall match at its Banner Age.
    if (t.perVillager) continue;
    if (t.toAge !== undefined ? t.toAge <= to : t.age <= to) p.techs[k] = true;
  }
  refreshStats(state, pid);
  for (const e of state.ents) {
    if (e.owner !== pid || e.dead) continue;
    const diff = maxHpOf(state, e) - (before.get(e.id) ?? 0);
    if (diff > 0 && (e.k !== K_BUILDING || e.built)) e.hp += diff;
  }
  state.events.push({ t: 'age', owner: pid, age: to });
}

/**
 * Once a tick, from step(), before commands and buildings: the pace of every
 * player's keeps, ages that are due, keeps that are building themselves, and
 * finished keeps that have nothing to muster.
 */
export function updateKeepfall(state: GameState): void {
  if (!isKeepfall(state)) return;
  const rt = state.rt;
  const players = state.players;
  const pace = rt.kfPace;
  for (let i = 0; i < players.length; i++) pace[i] = 100;
  // What a player's first keep musters is what a new keep of theirs starts on.
  const first: string[] = [];
  const ents = state.ents;
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (e.dead || e.k !== K_BUILDING || e.owner < 0) continue;
    if (e.type === 'waystone') pace[e.owner] += KEEPFALL_WAYSTONE_PCT;
    else if (BUILDINGS[e.type].muster && e.built && first[e.owner] === undefined && e.q.length > 0) first[e.owner] = musterOf(e);
  }
  for (let i = 0; i < players.length; i++) pace[i] /= 100;

  if (state.winner !== -1) return;
  // Ages: by kills, or with everybody else once the first player has been there KEEPFALL_FOLLOW seconds, or by
  // the clock (keepfallAgeDue()).
  const firstAt = state.kfAges;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.defeated) continue;
    while (p.age < KEEPFALL_AGE_KILLS.length && (p.score.kills >= KEEPFALL_AGE_KILLS[p.age] || state.tick >= keepfallAgeDue(state, p.age))) {
      if (firstAt[p.age] === 0) firstAt[p.age] = state.tick;
      advance(state, i);
    }
  }
  for (let i = 0; i < ents.length; i++) {
    const b = ents[i];
    if (b.dead || b.k !== K_BUILDING || b.owner < 0 || !BUILDINGS[b.type].muster) continue;
    if (!b.built) {
      // A raised keep builds itself, at the speed of one builder.
      const total = statsOf(state, b).time;
      const maxHp = maxHpOf(state, b);
      b.bp += DT;
      b.hp = Math.min(maxHp, b.hp + (maxHp * DT) / total);
      if (b.bp >= total) completeBuilding(state, b);
      else if (!b.solid && b.bp >= total * SOLID_AT) solidify(state, b);
    } else if (b.q.length === 0) {
      const u = first[b.owner];
      b.q.push({ u: u && musterChoices(state, b.owner).indexOf(u) >= 0 ? u : KEEPFALL_FIRST, p: 0 });
    }
  }
}

/** A keep fell (called by killEntity()): its stone goes to the enemy who razed it. */
export function keepRazed(state: GameState, keep: Entity, byOwner: number): void {
  if (!isKeepfall(state) || !keep.built || !BUILDINGS[keep.type].muster) return;
  if (byOwner < 0 || !areEnemies(state, byOwner, keep.owner) || state.players[byOwner].defeated) return;
  state.players[byOwner].res[STONE] += KEEPFALL_SPOILS;
  state.events.push({ t: 'spoils', player: byOwner, stone: KEEPFALL_SPOILS });
}

/**
 * The start of a Keepfall match (createGame() calls this instead of laying
 * out a hall and villagers): empty stockpiles, one finished keep on every
 * start, an outrider to look for waystones, and the works behind the keep.
 */
export function keepfallStart(state: GameState, placeOutrider: (pid: number) => void): void {
  for (const p of state.players) {
    for (let r = 0; r < p.res.length; r++) p.res[r] = 0;
    const s = state.map.starts[p.id];
    const keep = spawnBuilding(state, 'keep', p.id, s.x - 2, s.y - 2, true);
    keep.q.push({ u: KEEPFALL_FIRST, p: 0 });
    // (Where it stands is createGame()'s business, in game.ts: the same place as in the standard game.)
    placeOutrider(p.id);
  }
  // The Forge and the Guildhall behind every keep: where a Keepfall player researches (keepfall_works.ts).
  for (const p of state.players) placeWorks(state, p.id);
}
