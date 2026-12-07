// Grid pathfinding: A* over the tile grid (8 directions, no corner cutting),
// line-of-sight tests and path smoothing. Integer costs keep it deterministic.

const STRAIGHT = 10;
const DIAG = 14;
/** Heap key = f * KEY_F + h (h is always far below KEY_F; the product stays an exact double). */
const KEY_F = 65536;

export class Pathfinder {
  readonly w: number;
  readonly h: number;
  private g: Int32Array;
  private par: Int32Array;
  /** Generation stamps: stamp[i] === gen means g/par are valid; closed likewise. */
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private gen = 0;
  /**
   * Open list: a binary heap of node indices, with the key each entry was
   * pushed with kept beside it. A node whose cost is lowered is pushed again
   * with its new key; the old entry keeps its old key (so the heap stays a
   * heap) and is skipped when it surfaces.
   */
  private heap: Int32Array;
  private heapK: Float64Array;
  private heapN = 0;
  /** Nodes expanded by the last find() call. */
  nodes = 0;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    const n = w * h;
    this.g = new Int32Array(n);
    this.par = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new Int32Array(n * 2 + 16);
    this.heapK = new Float64Array(n * 2 + 16);
  }

  private push(node: number, key: number): void {
    const heap = this.heap;
    const keys = this.heapK;
    if (this.heapN >= heap.length) return; // cannot happen in practice
    let i = this.heapN++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      heap[i] = heap[p];
      keys[i] = keys[p];
      i = p;
    }
    heap[i] = node;
    keys[i] = key;
  }

  private pop(): number {
    const heap = this.heap;
    const keys = this.heapK;
    const top = heap[0];
    const n = --this.heapN;
    const last = heap[n];
    const kl = keys[n];
    let i = 0;
    for (;;) {
      let c = i * 2 + 1;
      if (c >= n) break;
      if (c + 1 < n && keys[c + 1] < keys[c]) c++;
      if (keys[c] >= kl) break;
      heap[i] = heap[c];
      keys[i] = keys[c];
      i = c;
    }
    heap[i] = last;
    keys[i] = kl;
    return top;
  }

  /**
   * Find a path from tile (sx,sy) to the goal rectangle [gx0..gx1]x[gy0..gy1]
   * (inclusive tile coords). With `adjacent` the goal is any free tile touching
   * the rectangle (used to walk up to a building or resource); otherwise any
   * free tile inside it. Returns tile indices from the first step to the goal,
   * an empty array if already there, or null when nothing useful was found.
   * If the goal is not reached within maxNodes expansions, returns the path
   * to the closest tile found (a partial path).
   */
  find(
    block: Uint8Array, sx: number, sy: number, gx0: number, gy0: number, gx1: number, gy1: number,
    adjacent: boolean, maxNodes: number,
  ): number[] | null {
    const w = this.w;
    const h = this.h;
    const g = this.g;
    const par = this.par;
    const stamp = this.stamp;
    const closed = this.closed;
    const gen = ++this.gen;
    this.heapN = 0;
    this.nodes = 0;
    const pad = adjacent ? 1 : 0;

    const hOf = (x: number, y: number): number => {
      let dx = x < gx0 ? gx0 - x : x > gx1 ? x - gx1 : 0;
      let dy = y < gy0 ? gy0 - y : y > gy1 ? y - gy1 : 0;
      dx = dx > pad ? dx - pad : 0;
      dy = dy > pad ? dy - pad : 0;
      return dx > dy ? DIAG * dy + STRAIGHT * (dx - dy) : DIAG * dx + STRAIGHT * (dy - dx);
    };
    const isGoal = (x: number, y: number): boolean => {
      const dx = x < gx0 ? gx0 - x : x > gx1 ? x - gx1 : 0;
      const dy = y < gy0 ? gy0 - y : y > gy1 ? y - gy1 : 0;
      if (adjacent) return dx <= 1 && dy <= 1 && (dx > 0 || dy > 0);
      return dx === 0 && dy === 0;
    };

    const start = sy * w + sx;
    g[start] = 0;
    const h0 = hOf(sx, sy);
    par[start] = -1;
    stamp[start] = gen;
    this.push(start, h0 * KEY_F + h0);
    let best = start;
    let bestH = h0;
    let found = -1;

    while (this.heapN > 0) {
      const cur = this.pop();
      if (closed[cur] === gen) continue;
      closed[cur] = gen;
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (isGoal(cx, cy) && (cur === start ? block[cur] === 0 : true)) {
        found = cur;
        break;
      }
      if (++this.nodes > maxNodes) break;
      const gc = g[cur];
      for (let d = 0; d < 8; d++) {
        const ddx = DX[d];
        const ddy = DY[d];
        const nx = cx + ddx;
        const ny = cy + ddy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (block[ni] !== 0 || closed[ni] === gen) continue;
        if (ddx !== 0 && ddy !== 0) {
          // No corner cutting: both orthogonal neighbours must be free.
          if (block[cy * w + nx] !== 0 || block[ny * w + cx] !== 0) continue;
        }
        const ng = gc + (ddx !== 0 && ddy !== 0 ? DIAG : STRAIGHT);
        if (stamp[ni] === gen && g[ni] <= ng) continue;
        const hn = hOf(nx, ny);
        g[ni] = ng;
        par[ni] = cur;
        stamp[ni] = gen;
        if (hn < bestH) { bestH = hn; best = ni; }
        // Among equal totals prefer the node nearer the goal: on open ground
        // this walks almost straight there instead of flooding every tie.
        this.push(ni, (ng + hn) * KEY_F + hn);
      }
    }

    let end = found >= 0 ? found : best;
    if (end === start) return found >= 0 ? [] : null;
    const out: number[] = [];
    while (end !== start && end >= 0) {
      out.push(end);
      end = par[end];
    }
    out.reverse();
    return out;
  }
}

const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

function blockedPt(block: Uint8Array, w: number, h: number, x: number, y: number): boolean {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= w || ty >= h) return true;
  return block[ty * w + tx] !== 0;
}

/**
 * Is the straight segment free of blocked tiles? Tests a "fat" line (three
 * parallel rays) so units do not clip building or forest corners.
 */
export function lineClear(block: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-6) return !blockedPt(block, w, h, x0, y0);
  const n = Math.ceil(len / 0.2);
  const ox = (-dy / len) * 0.24;
  const oy = (dx / len) * 0.24;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = x0 + dx * t;
    const y = y0 + dy * t;
    if (blockedPt(block, w, h, x, y) || blockedPt(block, w, h, x + ox, y + oy) || blockedPt(block, w, h, x - ox, y - oy)) {
      return false;
    }
  }
  return true;
}

/**
 * Greedy string-pulling: drop waypoints that can be skipped in a straight
 * line. `pts` is a flat [x,y,...] list; returns a new flat list.
 */
export function smoothPath(block: Uint8Array, w: number, h: number, sx: number, sy: number, pts: number[]): number[] {
  const n = pts.length / 2;
  if (n <= 1) return pts;
  const out: number[] = [];
  let ax = sx;
  let ay = sy;
  let i = 0;
  while (i < n) {
    // Farthest waypoint visible from the anchor, looking ahead a bounded window.
    let j = Math.min(n - 1, i + 18);
    while (j > i && !lineClear(block, w, h, ax, ay, pts[j * 2], pts[j * 2 + 1])) j--;
    ax = pts[j * 2];
    ay = pts[j * 2 + 1];
    out.push(ax, ay);
    i = j + 1;
  }
  return out;
}
