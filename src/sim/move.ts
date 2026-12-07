// Unit movement: requesting paths (within a per-tick A* budget) and walking
// along them.

import { DT } from './constants';
import { lineClear, smoothPath } from './path';
import { blockedAt, ensureRegions, Entity, GameState, nearestFreeTile } from './state';

/** A* node expansions allowed per tick across all units (keeps ticks cheap and deterministic). */
export const PATH_BUDGET = 30000;
const MAX_NODES = 12000;

export const PATH_OK = 1;
export const PATH_WAIT = 0;
export const PATH_FAIL = -1;

function tilesToWaypoints(w: number, tiles: number[]): number[] {
  const pts: number[] = new Array(tiles.length * 2);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const tx = t % w;
    pts[i * 2] = tx + 0.5;
    pts[i * 2 + 1] = (t - tx) / w + 0.5;
  }
  return pts;
}

/**
 * Give unit `e` a path to the point (x,y). If the point is blocked or
 * unreachable the path leads to the nearest reachable free tile instead.
 */
export function pathToPoint(state: GameState, e: Entity, x: number, y: number): number {
  const { map, rt } = state;
  const { w, h } = map;
  const block = rt.block;
  x = x < 0.3 ? 0.3 : x > w - 0.3 ? w - 0.3 : x;
  y = y < 0.3 ? 0.3 : y > h - 0.3 ? h - 0.3 : y;
  const sx = Math.floor(e.x);
  const sy = Math.floor(e.y);
  let gx = Math.floor(x);
  let gy = Math.floor(y);
  const si = sy * w + sx;
  const startFree = block[si] === 0;
  const regions = ensureRegions(state);
  const sreg = startFree ? regions[si] : 0;
  let gi = gy * w + gx;
  if (block[gi] !== 0 || (sreg > 0 && regions[gi] !== sreg)) {
    const alt = nearestFreeTile(state, gx, gy, 40, sreg);
    if (alt < 0) return PATH_FAIL;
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
  if (rt.pathBudget <= 0) {
    e.pw = true;
    return PATH_WAIT;
  }
  const tiles = rt.pf.find(block, sx, sy, gx, gy, gx, gy, false, MAX_NODES);
  rt.pathBudget -= rt.pf.nodes + 50;
  e.pw = false;
  if (!tiles) return PATH_FAIL;
  const pts = tilesToWaypoints(w, tiles);
  if (tiles.length > 0 && tiles[tiles.length - 1] === gi) {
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
  const { w, h } = map;
  const block = rt.block;
  const sx = Math.floor(e.x);
  const sy = Math.floor(e.y);
  const si = sy * w + sx;
  const startFree = block[si] === 0;
  const regions = ensureRegions(state);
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
  if (best < 0) return PATH_FAIL;
  const bx = (best % w) + 0.5;
  const by = Math.floor(best / w) + 0.5;
  e.goalT = best;
  if (startFree && lineClear(block, w, h, e.x, e.y, bx, by)) {
    e.path = [bx, by];
    e.pi = 0;
    e.pw = false;
    return PATH_OK;
  }
  if (rt.pathBudget <= 0) {
    e.pw = true;
    return PATH_WAIT;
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
  const wasBlocked = blockedAt(state, e.x, e.y);
  while (remaining > 1e-9 && e.pi < path.length) {
    const wx = path[e.pi];
    const wy = path[e.pi + 1];
    const dx = wx - e.x;
    const dy = wy - e.y;
    const d = Math.sqrt(dx * dx + dy * dy);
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
    if (!wasBlocked && blockedAt(state, nx, ny)) {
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
