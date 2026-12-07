// Unit movement: requesting paths (within a per-tick A* budget) and walking
// along them.
//
// Path requests are rationed: every tick has PATH_BUDGET search nodes for all
// units together. A unit that finds the budget spent waits (e.pw) and is
// served first-come-first-served on later ticks (see step()). To make a group
// order cheap, a search made this tick is remembered (rt.shared) and units
// starting nearby and heading to almost the same place follow that path
// instead of searching again.
//
// Gates: a unit walks on the grid of its own team (blockFor() in state.ts),
// on which that team's gates are open. `tv` below is the team whose grid a
// unit uses, or -1 for the common grid; a remembered search is only followed
// by units that walk on the same grid.

import { DT } from './constants';
import { lineClear, smoothPath } from './path';
import { blockedAt, blockFor, ensureRegions, Entity, GameState, nearestFreeTile, SharedPath, viewTeam } from './state';

/** A* node expansions allowed per tick across all units (keeps ticks cheap and deterministic). */
export const PATH_BUDGET = 30000;
const MAX_NODES = 12000;

export const PATH_OK = 1;
export const PATH_WAIT = 0;
export const PATH_FAIL = -1;

/** Budget charged when a unit takes its path from another unit's search. */
const SHARE_COST = 120;
/** Searches remembered per tick. */
const SHARE_KEEP = 16;
/** Shorter searches are cheap enough to repeat. */
const SHARE_MIN_TILES = 8;
/** A follower must start, and be going, within this many tiles (per axis) of the search it reuses. */
const SHARE_START_R = 14;
const SHARE_GOAL_R = 24;
/** Node limit for a follower's short searches: onto the remembered path, and from it to its own goal. */
const SIDE_NODES = 400;
/** Short searches a follower may waste before it searches for itself. */
const SIDE_TRIES = 2;
/** Indices along the remembered path where a follower tries to join it, farthest first. */
const JOIN_AT = [20, 14, 9, 5, 2, 0];

/** A unit that was held up last tick may treat an intermediate waypoint this close as passed. */
const WAYPOINT_SLACK = 0.45;

/** Append the centres of tiles[from..to] to the waypoint list `pts`. */
function pushTiles(w: number, pts: number[], tiles: number[], from: number, to: number): void {
  for (let i = from; i <= to; i++) {
    const t = tiles[i];
    const tx = t % w;
    pts.push(tx + 0.5, (t - tx) / w + 0.5);
  }
}

function tilesToWaypoints(w: number, tiles: number[]): number[] {
  const pts: number[] = [];
  pushTiles(w, pts, tiles, 0, tiles.length - 1);
  return pts;
}

function queueForBudget(state: GameState, e: Entity): number {
  if (!e.pw) {
    e.pw = true;
    e.pwT = state.tick;
  }
  return PATH_WAIT;
}

/**
 * Index of the farthest early waypoint of `tiles` (up to `last`) that the
 * unit can walk to in a straight line, or -1.
 */
function joinIndex(state: GameState, e: Entity, tiles: number[], last: number, block: Uint8Array): number {
  const { w, h } = state.map;
  let prev = -1;
  for (let c = 0; c < JOIN_AT.length; c++) {
    const j = JOIN_AT[c] < last ? JOIN_AT[c] : last;
    if (j === prev) continue;
    prev = j;
    const t = tiles[j];
    const tx = t % w;
    if (lineClear(block, w, h, e.x, e.y, tx + 0.5, (t - tx) / w + 0.5)) return j;
  }
  return -1;
}

/**
 * For a unit with no straight line to the remembered path: a short search
 * from its own tile to the nearest early waypoint. Appends the waypoints of
 * that walk to `pts` and returns the index in `tiles` to carry on from, or -1.
 */
function joinBySearch(state: GameState, e: Entity, tiles: number[], last: number, pts: number[], block: Uint8Array): number {
  const rt = state.rt;
  const w = state.map.w;
  const end = JOIN_AT[0] < last ? JOIN_AT[0] : last;
  let jn = 0;
  let jd = 1e18;
  for (let i = 0; i <= end; i++) {
    const t = tiles[i];
    const tx = t % w;
    const dx = tx + 0.5 - e.x;
    const dy = (t - tx) / w + 0.5 - e.y;
    const d = dx * dx + dy * dy;
    if (d <= jd) { jd = d; jn = i; }
  }
  const jt = tiles[jn];
  const jx = jt % w;
  const jy = (jt - jx) / w;
  const head = rt.pf.find(block, Math.floor(e.x), Math.floor(e.y), jx, jy, jx, jy, false, SIDE_NODES);
  rt.pathBudget -= rt.pf.nodes;
  if (!head || (head.length > 0 && head[head.length - 1] !== jt)) return -1;
  pushTiles(w, pts, head, 0, head.length - 1);
  return jn + 1;
}

function near(w: number, a: number, b: number, r: number): boolean {
  const ax = a % w;
  const bx = b % w;
  const dx = ax - bx;
  const dy = (a - ax) / w - (b - bx) / w;
  return dx <= r && dx >= -r && dy <= r && dy >= -r;
}

/**
 * Waypoints to the point (x,y) in tile `gi`, built on a search another unit
 * made this tick, or null. The follower gets onto that path at an early
 * waypoint (in a straight line if it can, else with a short search), follows
 * it to where it passes closest to the follower's own goal, and covers the
 * rest with a short search of its own.
 */
function followToPoint(state: GameState, e: Entity, si: number, gi: number, x: number, y: number, tv: number): number[] | null {
  const rt = state.rt;
  const w = state.map.w;
  const block = blockFor(state, tv);
  const gx = gi % w;
  const gy = (gi - gx) / w;
  let searches = 0;
  // First pass: paths the unit can simply walk onto. Second: paths it needs a short search to reach.
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < rt.shared.length; k++) {
      const sp: SharedPath = rt.shared[k];
      if (sp.tv !== tv || sp.gi < 0 || !near(w, sp.gi, gi, SHARE_GOAL_R) || !near(w, sp.si, si, SHARE_START_R)) continue;
      const tiles = sp.tiles;
      const n = tiles.length;
      const pts: number[] = [];
      let j: number;
      if (pass === 0) {
        j = joinIndex(state, e, tiles, n - 1, block);
      } else {
        if (searches >= SIDE_TRIES) return null;
        searches++;
        j = joinBySearch(state, e, tiles, n - 1, pts, block);
      }
      if (j < 0) continue;
      if (sp.gi === gi) {
        pushTiles(w, pts, tiles, j, n - 1);
      } else {
        // Leave the remembered path at the waypoint nearest our own goal.
        let m = j < n ? j : n - 1;
        let md = 1e18;
        for (let i = m; i < n; i++) {
          const t = tiles[i];
          const tx = t % w;
          const dx = tx - gx;
          const dy = (t - tx) / w - gy;
          const d = dx * dx + dy * dy;
          if (d <= md) { md = d; m = i; }
        }
        const mt = tiles[m];
        const mx = mt % w;
        if (searches >= SIDE_TRIES + 1) return null;
        const tail = rt.pf.find(block, mx, (mt - mx) / w, gx, gy, gx, gy, false, SIDE_NODES);
        rt.pathBudget -= rt.pf.nodes;
        if (!tail || (tail.length > 0 && tail[tail.length - 1] !== gi)) { // our goal is not just around the corner
          searches++;
          continue;
        }
        pushTiles(w, pts, tiles, j, m);
        pushTiles(w, pts, tail, 0, tail.length - 1);
      }
      // The walk ends on the exact point asked for, not the tile centre.
      if (pts.length === 0) {
        pts.push(x, y);
      } else {
        pts[pts.length - 2] = x;
        pts[pts.length - 1] = y;
      }
      return pts;
    }
  }
  return null;
}

/** Waypoints to a tile next to the rectangle, taken from a search another unit made this tick, or null. */
function followToRect(
  state: GameState, e: Entity, si: number, x0: number, y0: number, x1: number, y1: number, tv: number,
): number[] | null {
  const rt = state.rt;
  const w = state.map.w;
  const block = blockFor(state, tv);
  let searches = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < rt.shared.length; k++) {
      const sp: SharedPath = rt.shared[k];
      if (sp.tv !== tv || sp.rx0 !== x0 || sp.ry0 !== y0 || sp.rx1 !== x1 || sp.ry1 !== y1) continue;
      if (!near(w, sp.si, si, SHARE_START_R)) continue;
      const tiles = sp.tiles;
      const pts: number[] = [];
      let j: number;
      if (pass === 0) {
        j = joinIndex(state, e, tiles, tiles.length - 1, block);
      } else {
        if (searches >= SIDE_TRIES) return null;
        searches++;
        j = joinBySearch(state, e, tiles, tiles.length - 1, pts, block);
      }
      if (j < 0) continue;
      pushTiles(w, pts, tiles, j, tiles.length - 1);
      if (pts.length === 0) pts.push(Math.floor(e.x) + 0.5, Math.floor(e.y) + 0.5); // already standing on its last tile
      return pts;
    }
  }
  return null;
}

/**
 * Give unit `e` a path to the point (x,y). If the point is blocked or
 * unreachable the path leads to the nearest reachable free tile instead.
 */
export function pathToPoint(state: GameState, e: Entity, x: number, y: number): number {
  const { map, rt } = state;
  // Still queueing and still no budget: nothing can change this tick.
  if (e.pw && rt.pathBudget <= 0) return PATH_WAIT;
  const { w, h } = map;
  const tv = viewTeam(state, e.owner);
  const block = blockFor(state, tv);
  x = x < 0.3 ? 0.3 : x > w - 0.3 ? w - 0.3 : x;
  y = y < 0.3 ? 0.3 : y > h - 0.3 ? h - 0.3 : y;
  const sx = Math.floor(e.x);
  const sy = Math.floor(e.y);
  let gx = Math.floor(x);
  let gy = Math.floor(y);
  const si = sy * w + sx;
  const startFree = block[si] === 0;
  const regions = ensureRegions(state, tv);
  const sreg = startFree ? regions[si] : 0;
  let gi = gy * w + gx;
  if (block[gi] !== 0 || (sreg > 0 && regions[gi] !== sreg)) {
    const alt = nearestFreeTile(state, gx, gy, 40, sreg, tv);
    if (alt < 0) {
      e.pw = false;
      return PATH_FAIL;
    }
    gi = alt;
    gx = alt % w;
    gy = (alt - gx) / w;
    x = gx + 0.5;
    y = gy + 0.5;
  }
  e.goalT = gi;
  if (startFree && lineClear(block, w, h, e.x, e.y, x, y)) {
    e.path = [x, y];
    e.pi = 0;
    e.pw = false;
    return PATH_OK;
  }
  if (rt.pathBudget <= 0) return queueForBudget(state, e);
  if (startFree && rt.shared.length > 0) {
    const pts = followToPoint(state, e, si, gi, x, y, tv);
    if (pts) {
      rt.pathBudget -= SHARE_COST;
      e.path = smoothPath(block, w, h, e.x, e.y, pts);
      e.pi = 0;
      e.pw = false;
      return PATH_OK;
    }
  }
  const tiles = rt.pf.find(block, sx, sy, gx, gy, gx, gy, false, MAX_NODES);
  rt.pathBudget -= rt.pf.nodes + 50;
  e.pw = false;
  if (!tiles) return PATH_FAIL;
  const reached = tiles.length > 0 && tiles[tiles.length - 1] === gi;
  if (reached && startFree && tiles.length >= SHARE_MIN_TILES && rt.shared.length < SHARE_KEEP) {
    rt.shared.push({ tv, si, gi, rx0: -1, ry0: -1, rx1: -1, ry1: -1, tiles });
  }
  const pts = tilesToWaypoints(w, tiles);
  if (reached) {
    pts[pts.length - 2] = x;
    pts[pts.length - 1] = y;
  } else if (tiles.length === 0) {
    pts.push(x, y);
  }
  e.path = startFree ? smoothPath(block, w, h, e.x, e.y, pts) : pts;
  e.pi = 0;
  return PATH_OK;
}

/**
 * Give unit `e` a path to any free tile touching the tile rectangle
 * [x0..x1]x[y0..y1] (inclusive). Used to walk up to buildings and resources.
 */
export function pathToRect(state: GameState, e: Entity, x0: number, y0: number, x1: number, y1: number): number {
  const { map, rt } = state;
  if (e.pw && rt.pathBudget <= 0) return PATH_WAIT;
  const { w, h } = map;
  const tv = viewTeam(state, e.owner);
  const block = blockFor(state, tv);
  const sx = Math.floor(e.x);
  const sy = Math.floor(e.y);
  const si = sy * w + sx;
  const startFree = block[si] === 0;
  const regions = ensureRegions(state, tv);
  const sreg = startFree ? regions[si] : 0;

  // Nearest free perimeter tile in our region.
  let best = -1;
  let bestD = 1e18;
  for (let ty = y0 - 1; ty <= y1 + 1; ty++) {
    if (ty < 0 || ty >= h) continue;
    for (let tx = x0 - 1; tx <= x1 + 1; tx++) {
      if (tx < 0 || tx >= w) continue;
      if (tx >= x0 && tx <= x1 && ty >= y0 && ty <= y1) continue;
      const i = ty * w + tx;
      if (block[i] !== 0) continue;
      if (sreg > 0 && regions[i] !== sreg) continue;
      const dx = tx + 0.5 - e.x;
      const dy = ty + 0.5 - e.y;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
  }
  if (best < 0) {
    e.pw = false;
    return PATH_FAIL;
  }
  const bx = (best % w) + 0.5;
  const by = Math.floor(best / w) + 0.5;
  e.goalT = best;
  if (startFree && lineClear(block, w, h, e.x, e.y, bx, by)) {
    e.path = [bx, by];
    e.pi = 0;
    e.pw = false;
    return PATH_OK;
  }
  if (rt.pathBudget <= 0) return queueForBudget(state, e);
  if (startFree && rt.shared.length > 0) {
    const pts = followToRect(state, e, si, x0, y0, x1, y1, tv);
    if (pts) {
      rt.pathBudget -= SHARE_COST;
      e.path = smoothPath(block, w, h, e.x, e.y, pts);
      e.pi = 0;
      e.pw = false;
      return PATH_OK;
    }
  }
  const tiles = rt.pf.find(block, sx, sy, x0, y0, x1, y1, true, MAX_NODES);
  rt.pathBudget -= rt.pf.nodes + 50;
  e.pw = false;
  if (!tiles) return PATH_FAIL;
  if (tiles.length === 0) {
    e.path = [sx + 0.5, sy + 0.5];
    e.pi = 0;
    return PATH_OK;
  }
  if (startFree && tiles.length >= SHARE_MIN_TILES && rt.shared.length < SHARE_KEEP) {
    // Only a search that got there is worth following.
    const last = tiles[tiles.length - 1];
    const lx = last % w;
    const ly = (last - lx) / w;
    if (lx >= x0 - 1 && lx <= x1 + 1 && ly >= y0 - 1 && ly <= y1 + 1) {
      rt.shared.push({ tv, si, gi: -1, rx0: x0, ry0: y0, rx1: x1, ry1: y1, tiles });
    }
  }
  const pts = tilesToWaypoints(w, tiles);
  e.path = startFree ? smoothPath(block, w, h, e.x, e.y, pts) : pts;
  e.pi = 0;
  return PATH_OK;
}

/**
 * Advance along the current path. Returns true when the end is reached.
 * If the way ahead became blocked the path is dropped (e.path = null) so
 * the caller re-plans next tick.
 */
export function stepAlongPath(state: GameState, e: Entity, speed: number): boolean {
  const path = e.path;
  if (!path) return false;
  let remaining = speed * DT;
  const tv = viewTeam(state, e.owner);
  const wasBlocked = blockedAt(state, e.x, e.y, tv);
  // Units sharing a waypoint (a tile centre next to a corner) push each other
  // away from it and would circle it forever. A unit that barely moved last
  // tick therefore counts an intermediate waypoint as passed once it is
  // close; unobstructed units still walk their path exactly.
  const lim = remaining * 0.3;
  const held = e.vx * e.vx + e.vy * e.vy < lim * lim;
  while (remaining > 1e-9 && e.pi < path.length) {
    const wx = path[e.pi];
    const wy = path[e.pi + 1];
    const dx = wx - e.x;
    const dy = wy - e.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (held && d > remaining && d < WAYPOINT_SLACK && e.pi + 2 < path.length) {
      e.pi += 2;
      continue;
    }
    let nx: number;
    let ny: number;
    let reached = false;
    if (d <= remaining) {
      nx = wx;
      ny = wy;
      reached = true;
    } else {
      nx = e.x + (dx / d) * remaining;
      ny = e.y + (dy / d) * remaining;
    }
    if (!wasBlocked && blockedAt(state, nx, ny, tv)) {
      e.path = null;
      return false;
    }
    if (d > 1e-6) {
      e.dx = dx / d;
      e.dy = dy / d;
    }
    e.x = nx;
    e.y = ny;
    if (reached) {
      remaining -= d;
      e.pi += 2;
    } else {
      remaining = 0;
    }
  }
  return e.pi >= path.length;
}

/** Turn the unit to face a point. */
export function face(e: Entity, x: number, y: number): void {
  const dx = x - e.x;
  const dy = y - e.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > 1e-6) {
    e.dx = dx / d;
    e.dy = dy / d;
  }
}
