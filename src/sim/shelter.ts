// Shelter: units inside a building.
//
// A building whose BuildingDef has `shelter` (the Great Hall) takes that many of its owner's villagers and
// soldiers on foot inside (canShelter() in defs.ts). A unit that is inside is off the map: it leaves
// `state.ents` and `rt.byId` and is kept, whole, in the building's `gar` list, so nothing that walks the
// entities, looks one up by its id or searches the ground can find it, and nothing can harm it. It keeps its id
// and its room in its player's population. Each unit inside adds an arrow to every volley of a building that
// shoots (updateDefense() in buildings.ts).
//
// In: the `garrison` command gives a unit the order, the unit walks up and enterShelter() takes it off the
// map. Out: the `eject` command, or the fall of the building (killEntity() in combat.ts), through
// leaveShelter(). A building that goes down with its player (defeatPlayer()) takes them with it.

import { ACT_IDLE, K_BUILDING } from './constants';
import { BUILDINGS, UNITS } from './defs';
import { Entity, GameState, nearestFreeTile } from './state';

/** How many units can shelter in building `b` (0: it is not that kind of building, or it is not finished). */
export function shelterRoom(b: Entity): number {
  if (b.k !== K_BUILDING || !b.built) return 0;
  return BUILDINGS[b.type].shelter ?? 0;
}

/**
 * Unit `u`, which stands at building `b`, goes inside. What it carries is home if the building takes it (a
 * Great Hall takes everything). The caller has checked that there is room.
 */
export function enterShelter(state: GameState, u: Entity, b: Entity): void {
  if (u.carry > 0) {
    const drop = BUILDINGS[b.type].dropoff;
    if (drop && drop.indexOf(u.carryT) >= 0 && u.owner >= 0) {
      const p = state.players[u.owner];
      p.res[u.carryT] += u.carry;
      p.score.gathered[u.carryT] += u.carry;
      u.carry = 0;
    }
  }
  // Off the map from this moment: `dead` keeps the rest of this tick away from it, and the sweep at the end
  // of the tick takes it out of the entity list. It is not a death: nothing is counted and nothing is told.
  u.dead = true;
  state.rt.anyDead = true;
  u.path = null;
  u.pw = false;
  u.wind = 0;
  u.ph = 0;
  u.drop = 0;
  u.stuck = 0;
  u.fail = 0;
  u.goalT = -1;
  u.gx = -1;
  u.act = ACT_IDLE;
  u.px = u.x;
  u.py = u.y;
  u.vx = 0;
  u.vy = 0;
  b.gar.push(u);
}

/**
 * The units inside `b` come out (`only`: just the one with that id) and are returned. Each steps out on a free
 * tile beside the building: the one nearest to where it went in, or, with `toRally`, a villager with nothing
 * to go back to steps out toward the building's rally point. No two share a tile while there are tiles to go
 * round. They come out with no order; what one left to come here is still in its queue, and it takes that up
 * on its next tick. Where there is nowhere to stand (a building hemmed in on every side) nobody comes out.
 */
export function leaveShelter(state: GameState, b: Entity, only = 0, toRally = false): Entity[] {
  if (b.gar.length === 0) return [];
  const out: Entity[] = [];
  for (const u of b.gar) if (only === 0 || u.id === only) out.push(u);
  if (out.length === 0) return out;
  const rt = state.rt;
  const { w, h } = state.map;
  const block = rt.block;
  // Free tiles in the rings round the footprint, as many rings (three at most) as it takes to give everybody
  // a tile; failing that, the footprint itself (free once the building is down); failing that, the nearest
  // free tile there is.
  const tiles: number[] = [];
  for (let ring = 1; ring <= 3 && tiles.length < out.length; ring++) {
    for (let ty = b.ty - ring; ty < b.ty + b.size + ring; ty++) {
      if (ty < 0 || ty >= h) continue;
      for (let tx = b.tx - ring; tx < b.tx + b.size + ring; tx++) {
        const onRing = tx === b.tx - ring || ty === b.ty - ring || tx === b.tx + b.size + ring - 1 || ty === b.ty + b.size + ring - 1;
        if (!onRing || tx < 0 || tx >= w) continue;
        if (block[ty * w + tx] === 0) tiles.push(ty * w + tx);
      }
    }
  }
  if (tiles.length === 0) {
    for (let ty = b.ty; ty < b.ty + b.size; ty++) {
      for (let tx = b.tx; tx < b.tx + b.size; tx++) {
        if (tx >= 0 && ty >= 0 && tx < w && ty < h && block[ty * w + tx] === 0) tiles.push(ty * w + tx);
      }
    }
  }
  if (tiles.length === 0) {
    const t = nearestFreeTile(state, Math.floor(b.x), Math.floor(b.y), 12);
    if (t < 0) return [];
    tiles.push(t);
  }
  const used: number[] = new Array(tiles.length).fill(0);
  const rally = toRally && b.rx >= 0;
  for (const u of out) {
    // (Only a villager goes where the rally point sends it: the `eject` command in commands.ts.)
    const toward = rally && u.queue.length === 0 && UNITS[u.type].canGather === true;
    const ax = toward ? b.rx : u.x;
    const ay = toward ? b.ry : u.y;
    let best = 0;
    let bestD = 1e18;
    for (let i = 0; i < tiles.length; i++) {
      if (used[i] > used[best]) continue;
      const tx = tiles[i] % w;
      const ty = (tiles[i] - tx) / w;
      const d = (tx + 0.5 - ax) * (tx + 0.5 - ax) + (ty + 0.5 - ay) * (ty + 0.5 - ay);
      if (used[i] < used[best] || d < bestD) { bestD = d; best = i; }
    }
    used[best]++;
    const tx = tiles[best] % w;
    u.x = tx + 0.5;
    u.y = (tiles[best] - tx) / w + 0.5;
    // Stepping out is not movement: it must not read as speed next tick.
    u.px = u.x;
    u.py = u.y;
    u.vx = 0;
    u.vy = 0;
    u.order = null;
    u.path = null;
    u.pw = false;
    u.scan = state.tick;
    u.dead = false;
    // (One that went in earlier this very tick is still in the entity list, waiting for the sweep.)
    if (rt.byId.get(u.id) !== u) {
      state.ents.push(u);
      rt.byId.set(u.id, u);
    }
  }
  b.gar = only === 0 ? [] : b.gar.filter((u) => u.id !== only);
  return out;
}

/** The ids of the units of player `pid` that are inside a building right now. */
export function shelteredIds(state: GameState, pid: number): number[] {
  const ids: number[] = [];
  for (const b of state.ents) {
    if (b.k !== K_BUILDING || b.owner !== pid || b.dead || b.gar.length === 0) continue;
    for (const u of b.gar) ids.push(u.id);
  }
  return ids;
}
