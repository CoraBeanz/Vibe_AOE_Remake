// Keepfall: the game mode without an economy.
//
// It is the owner's request for the castle battle of the genre's community maps: a fort for every player,
// soldiers that arrive by themselves, and a match that is one long fight. The rules are that mode's rules;
// the names, the soldiers, the factions and the map are this game's own.
//
// - The fort. Every player starts inside a square of Stone Wall with a Watchtower on each corner, a
//   gateway that faces the middle of the map and a postern at the back (fort.ts has the plan). Inside stand
//   four Keeps. Nobody raises another keep: what a player starts with is all there will be.
// - The muster. A keep turns out soldiers by itself, for nothing, for as long as it stands: one kind, which
//   the player's faction decides (KEEPFALL_MUSTER), one every so many seconds, until the player has the
//   faction's cap of that kind. Then it waits, with the next soldier ready, until one falls. Nobody chooses
//   what a keep musters. A player chooses where the soldiers gather (the keep's rally point), the stance
//   they step out with, and what to do with them.
// - Kills bring the ages. Everybody starts in the Banner Age. A player's own kills, and nothing else, take
//   them to the Citadel Age and to the Crown Age, and with an age come its soldiers and upgrades. A kill fed
//   to the enemy is a step toward better soldiers for them.
// - Razes bring villagers. A player who brings down enemy buildings (a gate, a tower, a keep, anything but
//   a plain stretch of wall) is sent villagers once they have razed their faction's number of them, and
//   more with every raze after. Villagers lay walls, gates and towers, and the buildings that train the
//   soldiers a keep does not muster, the Siege Yard and its rams among them.
// - Nothing has a price. Whatever a villager lays and whatever a building trains is free: the limits are
//   the population cap, the time it takes, and the age.
// - Keeps are proof against soldiers and fall to rams. A player with no keep left is out, with everything
//   they still have, and the last team with a keep wins.
//
// Everything here is switched by GameConfig.mode: a standard match never reaches this file except through
// the guards at its top.

import { K_BUILDING, K_UNIT } from './constants';
import {
  BUILDINGS, KEEPFALL_AGE, KEEPFALL_BARRED, KEEPFALL_BUILDS, KEEPFALL_MUSTER, KEEPFALL_PLAIN, KEEPFALL_TOWERS,
  KEEPFALL_VILLAGERS, KeepfallMuster, TECHS,
} from './defs';
import { fortPlan } from './fort';
import {
  areEnemies, countBuildings, Entity, GameState, maxHpOf, nearestFreeTile, refreshStats, spawnBuilding, spawnUnit,
} from './state';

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
    desc: 'No economy. You start in a fort of four keeps that muster your faction\'s soldier by themselves. Kills advance your age, razed buildings bring villagers who build more. Lose your last keep and you are out.',
  },
};
export const MODE_KEYS = Object.keys(MODES);

export function isKeepfall(state: GameState): boolean {
  return state.config.mode === 'keepfall';
}

/** What the keeps of a faction do in Keepfall (KEEPFALL_MUSTER), by the faction's key. */
export function musterOfFaction(faction: string): KeepfallMuster {
  return Object.hasOwn(KEEPFALL_MUSTER, faction) ? KEEPFALL_MUSTER[faction] : KEEPFALL_PLAIN;
}

/** What the keeps of player `pid` do: the soldier, the seconds for one, the cap, and what an age and villagers take. */
export function musterFor(state: GameState, pid: number): KeepfallMuster {
  const p = state.players[pid];
  return musterOfFaction(p ? p.faction : '');
}

/** The unit keep `b` is mustering: the head of its queue ('' while it has none). */
export function musterOf(b: Entity): string {
  const item = b.q.length > 0 ? b.q[0] : null;
  return item && item.u ? item.u : '';
}

/** How many soldiers of the kind their keeps muster player `pid` has now (counted afresh at the start of every tick). */
export function musterHave(state: GameState, pid: number): number {
  return state.rt.kfHave[pid] ?? 0;
}

/** Whether a keep of player `pid` may let its next soldier out: the player has fewer of the kind than the faction's cap. */
export function musterRoom(state: GameState, pid: number): boolean {
  return musterHave(state, pid) < musterFor(state, pid).cap;
}

/** A soldier stepped out of a keep of player `pid` (so that four keeps do not all fill the last place in one tick). */
export function musterCount(state: GameState, pid: number): void {
  state.rt.kfHave[pid] = musterHave(state, pid) + 1;
}

/** Whether a villager of a Keepfall match may lay out a building of `type`. */
export function keepfallBuilds(state: GameState, pid: number, type: string): boolean {
  if (KEEPFALL_BUILDS.indexOf(type) < 0) return false;
  return type !== 'tower' || countBuildings(state, pid, 'tower') < KEEPFALL_TOWERS;
}

/** Whether a building of a Keepfall match may train `unit`. */
export function keepfallTrains(unit: string): boolean {
  return KEEPFALL_BARRED.indexOf(unit) < 0;
}

/**
 * Whether bringing building `b` down is a raze, the thing that pays villagers: a finished building of a
 * player, and not a plain stretch of wall, of which a fort has ninety.
 */
export function isRaze(b: Entity): boolean {
  if (b.k !== K_BUILDING || !b.built || b.owner < 0) return false;
  const def = BUILDINGS[b.type];
  return !def.invulnerable && !(def.wall && !def.gate);
}

/**
 * Whether player `pid` may pull building `b` down themselves. Not a keep, a gate or a Watchtower: they are
 * what the enemy razes, and a player who could take them off the map would take the villagers with them.
 */
export function keepfallDeletes(b: Entity): boolean {
  const def = BUILDINGS[b.type];
  return !(def.muster || def.gate || b.type === 'tower');
}

/** The finished keeps of player `pid`, oldest first. */
export function keepsOf(state: GameState, pid: number): Entity[] {
  const out: Entity[] = [];
  for (const e of state.ents) {
    if (e.k === K_BUILDING && e.owner === pid && !e.dead && e.built && BUILDINGS[e.type].muster) out.push(e);
  }
  return out;
}

/** Where a player stands on the way to the next age and to villagers. */
export interface KeepfallProgress {
  /** Enemy soldiers this player has killed. */
  kills: number;
  /** Kills that bring the next age (0 in the Crown Age). */
  need: number;
  /** Enemy buildings this player has razed (plain walls aside). */
  razes: number;
  /** Razes that bring the first villagers. From there on every raze brings more. */
  razesNeed: number;
  /** Soldiers of the kind the keeps muster that the player has, and the cap at which the keeps wait. */
  have: number;
  cap: number;
}

export function keepfallProgress(state: GameState, pid: number): KeepfallProgress {
  const p = state.players[pid];
  const m = musterFor(state, pid);
  const step = p.age - KEEPFALL_AGE;
  return {
    kills: p.score.kills,
    need: step >= 0 && step < m.kills.length ? m.kills[step] : 0,
    razes: state.kfRazes[pid] ?? 0,
    razesNeed: m.razes,
    have: musterHave(state, pid),
    cap: m.cap,
  };
}

/**
 * Take player `pid` to the next age and hand them every technology of it,
 * in one go: one recount of their stats, one `age` event (none for the age
 * everybody starts in).
 */
function advance(state: GameState, pid: number, quiet = false): void {
  const p = state.players[pid];
  const to = p.age + 1;
  // Living things gain the hit points their upgrades add, as after any research.
  const before = new Map<number, number>();
  for (const e of state.ents) if (e.owner === pid && !e.dead) before.set(e.id, maxHpOf(state, e));
  p.age = to;
  for (const k in TECHS) {
    const t = TECHS[k];
    // Every technology the new age allows; of the age-ups themselves, only the ones now behind the player.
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
  if (!quiet) state.events.push({ t: 'age', owner: pid, age: to });
}

/**
 * Once a tick, from step(), before commands and buildings: how many of their keeps' soldiers everybody has,
 * the ages that kills have earned, and a muster for every keep that has none.
 */
export function updateKeepfall(state: GameState): void {
  if (!isKeepfall(state)) return;
  const rt = state.rt;
  const players = state.players;
  const have = rt.kfHave;
  const kinds: string[] = [];
  for (let i = 0; i < players.length; i++) {
    have[i] = 0;
    kinds.push(musterFor(state, i).unit);
  }
  const ents = state.ents;
  for (let i = 0; i < ents.length; i++) {
    const e = ents[i];
    if (e.dead || e.owner < 0) continue;
    if (e.k === K_UNIT) {
      if (e.type === kinds[e.owner]) have[e.owner]++;
    } else if (e.built && e.q.length === 0 && BUILDINGS[e.type].muster) {
      // A keep without a muster (it cannot lose it in a match, but a state made by hand can lack one).
      e.q.push({ u: kinds[e.owner], p: 0 });
    }
  }
  if (state.winner !== -1) return;
  // Ages: by a player's own kills, and by nothing else.
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.defeated) continue;
    const kills = musterFor(state, i).kills;
    while (p.age >= KEEPFALL_AGE && p.age - KEEPFALL_AGE < kills.length && p.score.kills >= kills[p.age - KEEPFALL_AGE]) advance(state, i);
  }
}

/**
 * A building fell (called by killEntity()). If that is a raze by an enemy, it counts for them, and from
 * their faction's number of razes on it brings them villagers, who step out in the yard of their fort.
 */
export function keepfallRazed(state: GameState, b: Entity, byOwner: number): void {
  if (!isKeepfall(state) || !isRaze(b)) return;
  if (byOwner < 0 || !areEnemies(state, byOwner, b.owner)) return;
  const p = state.players[byOwner];
  if (!p || p.defeated) return;
  const razes = (state.kfRazes[byOwner] ?? 0) + 1;
  state.kfRazes[byOwner] = razes;
  const need = musterFor(state, byOwner).razes;
  let sent = 0;
  if (razes >= need) {
    // In the yard, on the cross between the keeps: the same place for everybody, seen from their own fort.
    const { w, h } = state.map;
    const s = state.map.starts[byOwner];
    for (let i = 0; i < KEEPFALL_VILLAGERS; i++) {
      const t = nearestFreeTile(state, Math.min(w - 1, Math.max(0, s.x - 1 + (i % 2))), Math.min(h - 1, Math.max(0, s.y - 1)), 12);
      if (t < 0) break;
      spawnUnit(state, 'villager', byOwner, (t % w) + 0.5, Math.floor(t / w) + 0.5);
      sent++;
    }
  }
  state.events.push({ t: 'raze', player: byOwner, type: b.type, razes, need, villagers: sent });
}

/**
 * The start of a Keepfall match (createGame() calls this instead of laying out a hall and villagers): empty
 * stockpiles, the Banner Age, and a fort on every start, its keeps already at work.
 */
export function keepfallStart(state: GameState): void {
  const { w, h } = state.map;
  for (const p of state.players) {
    for (let r = 0; r < p.res.length; r++) p.res[r] = 0;
    state.kfRazes[p.id] = 0;
    while (p.age < KEEPFALL_AGE) advance(state, p.id, true);
    const m = musterFor(state, p.id);
    const s = state.map.starts[p.id];
    const plan = fortPlan(s.x, s.y, w, h);
    for (let i = 0; i < plan.keeps.length; i++) {
      const keep = spawnBuilding(state, 'keep', p.id, plan.keeps[i].tx, plan.keeps[i].ty, true);
      // The keeps of a fort are a quarter of the wait apart, so that a soldier steps out at an even beat.
      keep.q.push({ u: m.unit, p: (m.every * i) / plan.keeps.length });
      keep.rx = plan.rallyX;
      keep.ry = plan.rallyY;
    }
    for (const t of plan.towers) spawnBuilding(state, 'tower', p.id, t.tx, t.ty, true);
    for (const t of plan.gates) spawnBuilding(state, 'gate', p.id, t.tx, t.ty, true);
    for (const t of plan.walls) spawnBuilding(state, 'wall', p.id, t.tx, t.ty, true);
  }
}
