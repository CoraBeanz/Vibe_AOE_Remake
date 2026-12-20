// Procedural map generation. Deterministic for a given config (seed, map
// type, map size, players and their teams), so the server and every client
// build the same map independently.
//
// How a map is made, in order:
//   1. Seats. Players sit on a ring round the map centre. Teammates sit side
//      by side on one arc, so a team of three or four has "pocket" seats in
//      the middle and "flank" seats at the ends, next to the enemy.
//   2. Waystones. One in the centre and one in every gap between two seats:
//      forward of the bases between two teammates, on the border between
//      two enemies. In a match with wilds the centre one stands in the great
//      beast's lair: a ring of standing stones with bare ground inside.
//   3. Trails (forest maps only): what stays open when the forest goes in.
//      Every way out of a base narrows to a chokepoint just outside it,
//      except the trails that join teammates.
//   4. The starting kit. Every player gets the same resources at the same
//      distance and in the same direction relative to their own base, so no
//      seat is luckier than another. The seed decides the layout, not who
//      gets the good one. Neutral resources follow the same rule. On forest
//      maps a base's outlying resources sit in pockets that open only into
//      that base, so they never make a way round a chokepoint. In a match
//      with guarded camps every seat gets one by the same rule, first of
//      all: off to one side of its base, the same side for everybody, with
//      a way kept open to it from the hall. In the trees it is one more
//      pocket of that base. The resources then find their places round the
//      camps, so a map with camps is not the same map without them. A map
//      that has no room for a camp for everybody has none.
//   5. Scenery by map type: forest, groves, ponds, and still water in the far
//      corners of every map, beyond the woods behind the bases.
//   6. A flood fill from the first start. Anything a player must be able to
//      walk to (every start, waystone and resource cluster) that is still
//      cut off gets a corridor cut to it. This is a safety net: on the
//      automatic map sizes it is not known to trigger.
//
// scripts/mapview.ts draws a map to a PNG and prints how fair it is;
// tests/mapgen.test.ts checks the guarantees over many seeds.

import { CAMP_R, LAIR_R, RT_BERRY, RT_GOLD, RT_NONE, RT_STONE, RT_TREE, T_DIRT, T_GRASS, T_SAND, T_WATER } from './constants';
import { dcos, dsin, fbm2, noise2, PI, rand, randInt, randRange, TWO_PI } from './dmath';
import { FORT_R, fortPlan } from './fort';
import type { GameConfig, GameMap } from './state';
import { CAMP_GUARDS, CAMP_POST, CAMP_STONES, CampSite, hasCamps, hasWilds, Lair } from './wilds';

export interface MapTypeDef {
  key: string;
  name: string;
  desc: string;
  biome: string;
}

/** Map archetypes. Names are original to Hearthmarch. */
export const MAP_TYPES: Record<string, MapTypeDef> = {
  steppe: {
    key: 'steppe',
    name: 'Highgrass Steppe',
    desc: 'Wide open grassland with scattered woods. Nowhere to hide: scout early, raid often.',
    biome: 'temperate',
  },
  gloamwood: {
    key: 'gloamwood',
    name: 'Gloamwood',
    desc: 'An ancient forest cut by narrow trails. Hold the chokepoints, or chop a new way through.',
    biome: 'temperate',
  },
  marchwood: {
    key: 'marchwood',
    name: 'Marchwood',
    desc: 'Homes hidden in deep forest around an open heartland rich in gold and waystones. Grow behind the trees, win in the open.',
    biome: 'temperate',
  },
};

export const RES_AMOUNT = [0, 100, 125, 800, 400]; // by RT_* kind

export function autoMapSize(players: number): number {
  if (players <= 2) return 96;
  if (players <= 4) return 120;
  if (players <= 6) return 144;
  return 168;
}

export interface GeneratedMap {
  map: GameMap;
  waystones: { tx: number; ty: number }[];
  /** The great beast's lair, in a match with wilds on a map that has room for it; else null. */
  lair: Lair | null;
  /** The guarded camps, one for every seat, in a match with camps on a map that has room for them; else none. */
  camps: CampSite[];
}

/** The gap between two teams on the ring is this much wider than the gap between two teammates. */
const TEAM_GAP = 1.25;
/** Radius round a start that scenery stays out of on open maps. */
const CLEAR_OPEN = 13;
/** Radius of the home clearing on forest maps. */
const CLEAR_WOOD = 14;
/**
 * Keepfall: radius round a start that scenery stays out of on every map, so that a fort (fort.ts) stands on
 * open ground with room to walk round it and to come at it: the corners of its wall are 18.4 tiles out.
 */
const FORT_CLEAR = 21.5;
/** Keepfall: the wall of a fort keeps at least this far from the edge of the map. */
const FORT_EDGE = 6;
/** Ground a resource cluster keeps clear round its centre. */
const CLUSTER_R = 3.3;
/** On forest maps, how far a resource pocket in the trees stays from other open ground. */
const POCKET = 5.7;
/** Half-width of a trail where it narrows to a chokepoint. */
const PINCH = 1.5;
/** How far from the middle of its ring the great beast lies. */
const LAIR_HOME = 4.5;
/** Standing stones on the ring. */
const LAIR_STONES = 8;
/** What a Spot's `kind` is for a guarded camp (the other kinds are the RT_* of resources). */
const CAMP_SPOT = 99;
/** Half the width of the way that is kept open from a camp in the trees to its own base. */
const CAMP_PATH = 2.2;
/** How much forest stays between a camp in the trees, or the way to it, and any other open ground. */
const CAMP_WALL = 2.4;
/** How far (dx, dy pairs) a kit item may slide off its ideal spot to dodge an obstacle. */
const WIGGLE = [0, 0, 1, 0, -1, 0, 0, 1, 0, -1, 1, 1, -1, 1, 1, -1, -1, -1, 2, 0, -2, 0, 0, 2, 0, -2];
/** How far a kit item's distance from the hall may change when its ideal spot has no room, mildest first. */
const SLIDE = [0, 1, -1, 2, -2, 3.5, -3.5, 5, -5, 7, -7];

interface Seat {
  /** Position on the ring, counting round from the first seat. */
  k: number;
  /** Player index. */
  p: number;
  team: number;
  /** Direction from the map centre. */
  a: number;
  x: number;
  y: number;
}

/** The space between seat k and the next seat round the ring, and the waystone in it. */
interface Gap {
  a: number;
  /** The two seats belong to different teams. */
  enemy: boolean;
  sx: number;
  sy: number;
}

/** Something planned at a tile: a resource cluster, a grove or a single tree. */
interface Spot {
  x: number;
  y: number;
  /** Radius it claims. */
  r: number;
  /** RT_* for a resource cluster, a grove or a tree; CAMP_SPOT for a guarded camp. */
  kind: number;
  count: number;
  /** Seat it belongs to, or -1 for neutral. */
  seat: number;
  /** Tile offsets (dx, dy pairs) for groves; clusters grow their own shape. */
  shape: number[] | null;
}

export function generateMap(config: GameConfig): GeneratedMap {
  const n = config.players.length;
  const size = config.mapSize > 0 ? config.mapSize : autoMapSize(n);
  const w = size;
  const h = size;
  const type = Object.hasOwn(MAP_TYPES, config.mapType) ? config.mapType : 'steppe';
  /** Forest maps are trees wherever nothing was kept open. */
  const forest = type !== 'steppe';
  /**
   * Keepfall (keepfall.ts): a fort on every start, on ground kept clear for it, and nothing to gather: no
   * berries, no ore, no Waystones. The map is otherwise the map of its type, so the woods and the trails of a
   * forest map still decide where armies can go. Everything this changes is asked of `kf`: a standard match
   * has the map it always had.
   */
  const kf = config.mode === 'keepfall';
  const rng = { seed: (config.seed ^ 0x5bd1e995) | 0 };
  const nseed = randInt(rng, 1 << 30);
  const terrain = new Uint8Array(w * h);
  const resT = new Uint8Array(w * h);
  const resA = new Uint16Array(w * h);
  /** Tiles the forest must leave open. */
  const keep = new Uint8Array(w * h);
  /** Tiles no scenery of any kind may take (bases, trails, glades, resource spots). */
  const hold = new Uint8Array(w * h);
  /** Tiles no resource may be put on: building footprints, the row the first units stand in. */
  const resv = new Uint8Array(w * h);
  /** Trail tiles (forest maps). */
  const lane = new Uint8Array(w * h);
  /** Forest maps: the private resource pockets round each base and the ways into them (seat number + 1). */
  const pocket = new Uint8Array(w * h);
  /** Forest maps: ground round a chokepoint. 1: no glade may be centred here; 2: nothing may be opened here. */
  const choke = new Uint8Array(w * h);
  /** Exact footprints of the halls and waystones. */
  const foot = new Uint8Array(w * h);
  const cx = w / 2;
  const cy = h / 2;

  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const disc = (px: number, py: number, r: number, fn: (i: number, x: number, y: number) => void) => {
    const x0 = Math.max(0, Math.floor(px - r));
    const x1 = Math.min(w - 1, Math.ceil(px + r));
    const y0 = Math.max(0, Math.floor(py - r));
    const y1 = Math.min(h - 1, Math.ceil(py + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - px;
        const dy = y + 0.5 - py;
        if (dx * dx + dy * dy <= r * r) fn(y * w + x, x, y);
      }
    }
  };
  /** A disc with a ragged edge: radius r, give or take amp. */
  const blob = (px: number, py: number, r: number, amp: number, salt: number, fn: (i: number) => void) => {
    disc(px, py, r + amp, (i, x, y) => {
      const dx = x + 0.5 - px;
      const dy = y + 0.5 - py;
      const rr = r + (noise2(x * 0.29, y * 0.29, nseed + salt) - 0.5) * 2 * amp;
      if (dx * dx + dy * dy <= rr * rr) fn(i);
    });
  };
  const open = (i: number) => { keep[i] = 1; hold[i] = 1; };
  const d2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);

  // -------------------------------------------------------------------------
  // 1. Seats
  // -------------------------------------------------------------------------
  const blocks: { team: number; ps: number[] }[] = [];
  config.players.forEach((p, i) => {
    let b = blocks.find((q) => q.team === p.team);
    if (!b) {
      b = { team: p.team, ps: [] };
      blocks.push(b);
    }
    b.ps.push(i);
  });
  const shuffle = <T>(a: T[]): void => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = randInt(rng, i + 1);
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
  };
  // The seed decides which team sits where and who gets pocket or flank.
  shuffle(blocks);
  for (const b of blocks) shuffle(b.ps);
  const ringOrder: { p: number; team: number }[] = [];
  for (const b of blocks) for (const p of b.ps) ringOrder.push({ p, team: b.team });
  /** Is the gap after seat k one between teammates? */
  const allied = (k: number) => n > 1 && ringOrder[k].team === ringOrder[(k + 1) % n].team;
  let same = 0;
  for (let k = 0; k < n; k++) if (allied(k)) same++;
  const unit = TWO_PI / Math.max(1e-9, same + (n - same) * TEAM_GAP);
  let ringR = size * (n <= 2 ? 0.34 : 0.37);
  // (A fort is wider than a first hall and its yard: the ring comes in until every wall is well inside the map.)
  if (kf) ringR = Math.min(ringR, size / 2 - FORT_R - FORT_EDGE);
  const seats: Seat[] = [];
  const stepOf: number[] = [];
  const starts: { x: number; y: number }[] = new Array(n);
  let ang = rand(rng) * TWO_PI;
  for (let k = 0; k < n; k++) {
    const x = Math.round(cx + dcos(ang) * ringR);
    const y = Math.round(cy + dsin(ang) * ringR);
    seats.push({ k, p: ringOrder[k].p, team: ringOrder[k].team, a: ang, x, y });
    starts[ringOrder[k].p] = { x, y };
    const st = (allied(k) ? 1 : TEAM_GAP) * unit;
    stepOf.push(st);
    ang += st;
  }
  const clearR = kf ? FORT_CLEAR : forest ? CLEAR_WOOD : CLEAR_OPEN;
  /** The home clearing of a forest map, which the trails and their chokepoints are measured from. */
  const woodR = kf ? FORT_CLEAR : CLEAR_WOOD;
  /** Is the point at least r from every hall centre? */
  const clearOfSeats = (px: number, py: number, r: number): boolean => {
    for (const s of seats) if (d2(px, py, s.x, s.y) < r * r) return false;
    return true;
  };
  for (const s of seats) {
    if (kf) {
      // The fort: its square with a walk of two tiles all round it, and the footprints of its keeps. (Its walls
      // and gates are no part of what must be reachable: a fort is closed to everybody but its own team.)
      for (let y = s.y - FORT_R - 2; y <= s.y + FORT_R + 1; y++) {
        for (let x = s.x - FORT_R - 2; x <= s.x + FORT_R + 1; x++) {
          if (!inb(x, y)) continue;
          resv[y * w + x] = 1;
          open(y * w + x);
        }
      }
      for (const k of fortPlan(s.x, s.y, w, h).keeps) {
        for (let y = k.ty; y < k.ty + 4; y++) for (let x = k.tx; x < k.tx + 4; x++) if (inb(x, y)) foot[y * w + x] = 1;
      }
      if (forest) blob(s.x, s.y, clearR, 1.5, 300 + s.k, open);
      else disc(s.x, s.y, clearR, open);
      continue;
    }
    // The hall (4x4) with a tile to walk on all round it, and the row its first units stand in.
    for (let y = s.y - 3; y <= s.y + 3; y++) {
      for (let x = s.x - 3; x <= s.x + 5; x++) if (inb(x, y) && (x <= s.x + 2 || y === s.y + 3)) resv[y * w + x] = 1;
    }
    for (let y = s.y - 2; y <= s.y + 1; y++) {
      for (let x = s.x - 2; x <= s.x + 1; x++) if (inb(x, y)) foot[y * w + x] = 1;
    }
    if (forest) blob(s.x, s.y, clearR, 1.5, 300 + s.k, open);
    else disc(s.x, s.y, clearR, open);
  }

  // -------------------------------------------------------------------------
  // 2. Waystones
  // -------------------------------------------------------------------------
  /** Marchwood: radius of the open heart. */
  const heartR = Math.max(size * 0.13, Math.min(size * 0.26, ringR - woodR - 9));
  const stones: { x: number; y: number }[] = [{ x: Math.round(cx), y: Math.round(cy) }];
  const gaps: Gap[] = [];
  for (let k = 0; k < n; k++) {
    const mid = seats[k].a + stepOf[k] / 2;
    const enemy = !allied(k);
    let r: number;
    if (type === 'gloamwood') r = size * (enemy ? 0.3 : 0.24);
    else if (type === 'marchwood') r = enemy ? (heartR + ringR) / 2 + 1 : heartR - 4;
    else r = size * (enemy ? 0.27 : 0.215);
    const sx = Math.round(cx + dcos(mid) * r);
    const sy = Math.round(cy + dsin(mid) * r);
    gaps.push({ a: mid, enemy, sx, sy });
    stones.push({ x: sx, y: sy });
  }
  for (const st of stones) {
    // A waystone covers the 2x2 tiles up and left of its centre point.
    for (let y = st.y - 2; y <= st.y + 1; y++) {
      for (let x = st.x - 2; x <= st.x + 1; x++) if (inb(x, y)) resv[y * w + x] = 1;
    }
    // (Keepfall has no Waystones: the glades where they would stand are left, as open ground on the way.)
    for (let y = st.y - 1; y <= st.y; y++) {
      for (let x = st.x - 1; x <= st.x; x++) if (inb(x, y) && !kf) foot[y * w + x] = 1;
    }
    disc(st.x, st.y, forest ? 5.2 : 3.6, open);
  }
  // The great beast's lair: LAIR_R round the centre waystone, the one spot that is as far from every seat as
  // from any other. Its stones and the beast's place are laid out from the line between the teams, so that
  // two teams of the same size see mirror images of it. Nothing grows inside the ring and no ore lies there.
  // (A map too small to keep the ring well away from every base has no lair, and its match no beast.)
  let lair: Lair | null = null;
  if (hasWilds(config) && n > 0 && ringR - clearR >= LAIR_R + 8) {
    const lx = stones[0].x;
    const ly = stones[0].y;
    const ref = (gaps.find((g) => g.enemy) ?? gaps[0]).a;
    const ring: { tx: number; ty: number }[] = [];
    for (let j = 0; j < LAIR_STONES; j++) {
      const a = ref + ((j + 0.5) * TWO_PI) / LAIR_STONES;
      const tx = Math.floor(lx + dcos(a) * LAIR_R);
      const ty = Math.floor(ly + dsin(a) * LAIR_R);
      ring.push({ tx, ty });
      foot[ty * w + tx] = 1;
    }
    disc(lx, ly, LAIR_R + 1, (i) => { resv[i] = 1; });
    // Open ground all round the ring as well, the same for every side that comes to it.
    disc(lx, ly, LAIR_R + (forest ? 5 : 4), open);
    lair = { x: lx, y: ly, hx: lx + dcos(ref) * LAIR_HOME, hy: ly + dsin(ref) * LAIR_HOME, stones: ring };
  }

  // -------------------------------------------------------------------------
  // 3. Trails
  // -------------------------------------------------------------------------
  /** Points (x, y pairs) on open ground that a spur can join. */
  const anchors: number[] = [];
  /**
   * A winding corridor from A to B. pinchA / pinchB narrow it to a
   * chokepoint that far from A / B (negative: no chokepoint).
   */
  const trail = (
    ax: number, ay: number, bx: number, by: number, rad: number, wobble: number, salt: number, pinchA: number, pinchB: number,
  ) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 0.5) return;
    if (len < pinchA + 6) pinchA = -1;
    if (len < pinchB + 6) pinchB = -1;
    const steps = Math.ceil(len * 2);
    const nx = -dy / len;
    const ny = dx / len;
    const wob = wobble * Math.min(1, len / 40);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const off = (noise2(t * 5, salt * 0.37, nseed + salt) - 0.5) * 2 * wob * 4 * t * (1 - t);
      const px = ax + dx * t + nx * off;
      const py = ay + dy * t + ny * off;
      const along = t * len;
      let r = rad;
      if (pinchA >= 0 && Math.abs(along - pinchA) <= 2.2) r = Math.min(r, PINCH);
      if (pinchB >= 0 && Math.abs(len - along - pinchB) <= 2.2) r = Math.min(r, PINCH);
      disc(px, py, r, (i) => { keep[i] = 1; hold[i] = 1; lane[i] = 1; });
      if (r < rad) {
        disc(px, py, 6.5, (i) => { if (!choke[i]) choke[i] = 1; });
        disc(px, py, 4.2, (i) => { choke[i] = 2; });
      }
      if (s % 4 === 0) anchors.push(px, py);
    }
  };
  /** A straight, narrow way kept open from a resource spot to open ground. */
  const spur = (ax: number, ay: number, bx: number, by: number, rad: number, mark: (i: number) => void) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    const steps = Math.max(1, Math.ceil(len * 2));
    for (let s = 0; s <= steps; s++) disc(ax + (dx * s) / steps, ay + (dy * s) / steps, rad, mark);
  };
  /** The heart stops short of every base, so that each gate keeps a neck of forest to narrow in. */
  const gateR = Math.min(woodR + 8.5, ringR - heartR * 0.7);
  const inHeart = (x: number, y: number): boolean => {
    const r = heartR * (0.84 + 0.32 * fbm2(x * 0.06, y * 0.06, nseed + 77));
    return d2(x + 0.5, y + 0.5, cx, cy) <= r * r && clearOfSeats(x + 0.5, y + 0.5, gateR);
  };

  if (type === 'gloamwood') {
    // Every base has three ways out: a spoke to the centre and a trail to the
    // waystone glade on either side. Each way narrows just outside the base,
    // except the trails that join teammates.
    disc(cx, cy, 9.5, open);
    for (const s of seats) trail(s.x, s.y, cx, cy, 2.6, 6, s.k * 5 + 1, woodR + 4, -1);
    gaps.forEach((g, k) => {
      const A = seats[k];
      const B = seats[(k + 1) % n];
      const rad = g.enemy ? 2.3 : 2.8;
      const pin = g.enemy ? woodR + 4 : -1;
      trail(A.x, A.y, g.sx, g.sy, rad, 5, k * 5 + 2, pin, -1);
      trail(g.sx, g.sy, B.x, B.y, rad, 5, k * 5 + 3, -1, pin);
    });
  } else if (type === 'marchwood') {
    // An open heart in the middle, forest all round it. Every base has a gate
    // onto the heart. Teammates are joined by a road through the trees;
    // enemy neighbours only by a narrow border trail past a waystone glade.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inHeart(x, y)) keep[y * w + x] = 1;
    const toHeart = (x: number, y: number): [number, number] => {
      const d = Math.sqrt(d2(x, y, cx, cy));
      const f = d > 0 ? Math.max(0, (d - heartR + 5) / d) : 0;
      return [x + (cx - x) * f, y + (cy - y) * f];
    };
    for (const s of seats) {
      const [ex, ey] = toHeart(s.x, s.y);
      trail(s.x, s.y, ex, ey, 2.7, 4, s.k * 5 + 1, woodR + 3.5, -1);
    }
    gaps.forEach((g, k) => {
      const A = seats[k];
      const B = seats[(k + 1) % n];
      if (g.enemy) {
        trail(A.x, A.y, g.sx, g.sy, 2.2, 4, k * 5 + 2, woodR + 4, -1);
        trail(g.sx, g.sy, B.x, B.y, 2.2, 4, k * 5 + 3, -1, woodR + 4);
        const [ex, ey] = toHeart(g.sx, g.sy);
        trail(g.sx, g.sy, ex, ey, 2.2, 3, k * 5 + 4, -1, -1);
      } else if (A !== B) {
        trail(A.x, A.y, B.x, B.y, 2.6, 5, k * 5 + 2, -1, -1);
      }
    });
    for (let j = 0; j < 48; j++) {
      const a = (TWO_PI * j) / 48;
      const ax = cx + dcos(a) * (heartR - 4);
      const ay = cy + dsin(a) * (heartR - 4);
      if (inHeart(Math.floor(ax), Math.floor(ay))) anchors.push(ax, ay);
    }
  }
  for (const st of stones) anchors.push(st.x, st.y);
  // A spur may join open ground anywhere except beside a base or at a chokepoint.
  let anchorN = 0;
  for (let i = 0; i < anchors.length; i += 2) {
    const ax = Math.floor(anchors[i]);
    const ay = Math.floor(anchors[i + 1]);
    if (!inb(ax, ay) || choke[ay * w + ax] === 2 || !clearOfSeats(anchors[i], anchors[i + 1], clearR + 6)) continue;
    anchors[anchorN++] = anchors[i];
    anchors[anchorN++] = anchors[i + 1];
  }
  anchors.length = anchorN;

  // -------------------------------------------------------------------------
  // 4. Resources: decide where everything goes
  // -------------------------------------------------------------------------
  const placed: Spot[] = [];
  /**
   * Forest maps: the point on open ground that a neutral glade at tile (px,py) would be joined to, as an index
   * into anchors, or -1 if the way there would open up a base, one of its pockets or a chokepoint.
   */
  const joinTo = (px: number, py: number): number => {
    let best = -1;
    let bestD = 1e18;
    for (let i = 0; i < anchors.length; i += 2) {
      const dd = d2(px + 0.5, py + 0.5, anchors[i], anchors[i + 1]);
      if (dd < bestD) { bestD = dd; best = i; }
    }
    if (best < 0) return -1;
    const dx = anchors[best] - (px + 0.5);
    const dy = anchors[best + 1] - (py + 0.5);
    const steps = Math.max(1, Math.ceil(Math.sqrt(bestD)));
    let bad = false;
    for (let s = 0; s <= steps && !bad; s++) {
      const qx = px + 0.5 + (dx * s) / steps;
      const qy = py + 0.5 + (dy * s) / steps;
      if (choke[Math.floor(qy) * w + Math.floor(qx)] === 2 || !clearOfSeats(qx, qy, clearR + 4)) return -1;
      disc(qx, qy, 3.4, (i) => { if (pocket[i]) bad = true; });
    }
    return bad ? -1 : best;
  };
  /** Record a spot and, for a resource cluster, keep its ground and a way to it open from now on. */
  const put = (c: Spot): void => {
    placed.push(c);
    if (c.kind === RT_TREE) return;
    if (c.kind === CAMP_SPOT) {
      // A camp's ground is a disc round the corner where the four tiles of its den meet. In the trees it is a
      // pocket of its owner's base, as that player's own gold is, and the way to it from the hall is wide
      // enough for the soldiers who come for it.
      const s = seats[c.seat];
      const mark = forest ? (i: number) => { if (!keep[i]) pocket[i] = c.seat + 1; keep[i] = 1; hold[i] = 1; } : open;
      disc(c.x + 1, c.y + 1, CAMP_R + 1, mark);
      // (On the open map the way only keeps woods and ponds from growing across it. On every map no resource
      // is put down in the middle of it.)
      spur(c.x + 1, c.y + 1, s.x, s.y, CAMP_PATH, mark);
      spur(c.x + 1, c.y + 1, s.x, s.y, 1.7, (i) => { resv[i] = 1; });
      return;
    }
    const wild = forest && !keep[c.y * w + c.x];
    if (c.seat >= 0) {
      const s = seats[c.seat];
      // On forest maps, whatever ground a kit item opens up becomes part of its owner's base.
      const mark = forest ? (i: number) => { if (!keep[i]) pocket[i] = c.seat + 1; keep[i] = 1; hold[i] = 1; } : open;
      disc(c.x + 0.5, c.y + 0.5, c.r + (forest ? 0.4 : 0), mark);
      spur(c.x + 0.5, c.y + 0.5, s.x, s.y, forest ? 1.6 : 1.2, mark);
      return;
    }
    disc(c.x + 0.5, c.y + 0.5, c.r + (forest ? 0.4 : 0), open);
    if (wild) {
      // Join the nearest open ground.
      const j = joinTo(c.x, c.y);
      if (j >= 0) spur(c.x + 0.5, c.y + 0.5, anchors[j], anchors[j + 1], 1.6, open);
    }
  };
  /** Other players' bases are off limits out to here. */
  const otherBase = clearR + 3.5;
  /**
   * May something of radius r sit at tile (px,py)? `self` is the seat it
   * belongs to (-1: nobody's). minOwn / minStone are the closest it may come
   * to its own hall centre and to a waystone.
   */
  const okSpot = (px: number, py: number, self: number, r: number, minOwn: number, minStone: number): boolean => {
    if (px < r + 2 || py < r + 2 || px > w - 3 - r || py > h - 3 - r) return false;
    // Neutral resources on forest maps stay a tree wall away from every home clearing.
    const away = forest && self < 0 && r > 1 ? clearR + 7 : otherBase;
    for (const s of seats) {
      const dd = d2(px + 0.5, py + 0.5, s.x, s.y);
      if (s.k === self ? dd < minOwn * minOwn : dd < away * away) return false;
    }
    for (const c of placed) {
      const m = c.r + r;
      if (d2(px, py, c.x, c.y) < m * m) return false;
    }
    for (const st of stones) if (d2(px + 0.5, py + 0.5, st.x, st.y) < minStone * minStone) return false;
    if (resv[py * w + px]) return false;
    let bad = false;
    disc(px + 0.5, py + 0.5, Math.min(r, 2.9), (i) => { if (lane[i]) bad = true; });
    if (bad) return false;
    if (forest && r > 1 && self >= 0) {
      // A player's resource out in the trees sits in a pocket of its own. It
      // must not open a second way into the base past a chokepoint, so
      // nothing open may lie near it, or near the way from it to the hall,
      // except the base it belongs to and that base's other pockets.
      const own = seats[self];
      const far = (clearR + 2.5) * (clearR + 2.5);
      const foreign = (i: number, x: number, y: number) => {
        if (keep[i] && (pocket[i] ? pocket[i] !== self + 1 : d2(x + 0.5, y + 0.5, own.x, own.y) > far)) bad = true;
      };
      disc(px + 0.5, py + 0.5, POCKET, foreign);
      const dx = own.x - (px + 0.5);
      const dy = own.y - (py + 0.5);
      const len = Math.sqrt(dx * dx + dy * dy);
      for (let t = POCKET - 3.2; t < len - clearR && !bad; t += 1) {
        disc(px + 0.5 + (dx * t) / len, py + 0.5 + (dy * t) / len, 3.2, foreign);
      }
      if (bad) return false;
    }
    if (forest && r > 1 && self < 0) {
      // ...and nothing neutral may break into such a pocket or widen a chokepoint.
      if (choke[py * w + px]) return false;
      disc(px + 0.5, py + 0.5, r + 2.6, (i) => { if (pocket[i]) bad = true; });
      if (bad) return false;
      if (!keep[py * w + px] && joinTo(px, py) < 0) return false;
    }
    if (r > 1) {
      // Enough of the 5x5 block it grows in must be free of reserved ground.
      let room = 0;
      for (let y = py - 2; y <= py + 2; y++) for (let x = px - 2; x <= px + 2; x++) if (!resv[y * w + x]) room++;
      if (room < 17) return false;
    }
    return true;
  };
  /** Where an item at distance d and bearing phi (0 = towards the map centre) lands for a seat. */
  const at = (s: Seat, d: number, phi: number): [number, number] => {
    const a = s.a + PI + phi;
    return [Math.floor(s.x + dcos(a) * d), Math.floor(s.y + dsin(a) * d)];
  };
  /**
   * Give every seat the same thing at the same place relative to its own
   * base. Returns the bearing used, or null if no placement suits all seats.
   */
  const orbit = (
    kind: number, count: number, r: number, self: boolean, minOwn: number, shape: number[] | null,
    sample: () => [number, number], tries: number,
  ): number | null => {
    for (let t = 0; t < tries; t++) {
      const [d, phi] = sample();
      const pts: Spot[] = [];
      let ok = true;
      for (const s of seats) {
        const [bx, by] = at(s, d, phi);
        // The exact spot, or failing that a tile or two beside it: close enough to stay fair.
        let found = false;
        for (let j = 0; j < WIGGLE.length && !found; j += 2) {
          const px = bx + WIGGLE[j];
          const py = by + WIGGLE[j + 1];
          if (!okSpot(px, py, self ? s.k : -1, r, minOwn, 6.5)) continue;
          let clash = false;
          const sepR = forest && r > 1 ? r + POCKET : 2 * r;
          for (const q of pts) if (d2(px, py, q.x, q.y) < sepR * sepR) { clash = true; break; }
          if (clash) continue;
          pts.push({ x: px, y: py, r, kind, count, seat: self ? s.k : -1, shape });
          found = true;
        }
        if (!found) { ok = false; break; }
      }
      if (ok) {
        for (const q of pts) put(q);
        return phi;
      }
    }
    return null;
  };
  /**
   * For one seat: the free spot nearest to the wanted one. It keeps the distance if at all possible and turns
   * the bearing instead, so that the walk stays the same length; `reach` is how far the distance may change.
   */
  const settle = (
    s: Seat, kind: number, count: number, r: number, minOwn: number, shape: number[] | null,
    d: number, phi: number, reach: number, pts: Spot[],
  ): Spot | null => {
    const sepR = forest && r > 1 ? r + POCKET : 2 * r;
    for (let j = 0; j < SLIDE.length && Math.abs(SLIDE[j]) <= reach; j++) {
      for (let turn = 0; turn < 64; turn++) {
        const dphi = ((turn + 1) >> 1) * 0.1 * (turn & 1 ? -1 : 1);
        const [px, py] = at(s, d + SLIDE[j], phi + dphi);
        if (!okSpot(px, py, s.k, r, minOwn, 6.5)) continue;
        let clash = false;
        for (const q of pts) if (d2(px, py, q.x, q.y) < sepR * sepR) { clash = true; break; }
        if (!clash) return { x: px, y: py, r, kind, count, seat: s.k, shape };
      }
    }
    return null;
  };
  /** Smallest angle between two bearings. */
  const apart = (a: number, b: number): number => {
    let d = Math.abs(a - b);
    d -= Math.floor(d / TWO_PI) * TWO_PI;
    return d > PI ? TWO_PI - d : d;
  };
  /** A sampler for distance lo..hi and a bearing within +-zone that keeps clear of bearings already used. */
  const pick = (lo: number, hi: number, zone: number, used: number[], sep: number) => (): [number, number] => {
    let phi = 0;
    for (let i = 0; i < 12; i++) {
      phi = randRange(rng, -zone, zone);
      let clear = true;
      for (const u of used) if (apart(u, phi) < sep) clear = false;
      if (clear) break;
    }
    return [randRange(rng, lo, hi), phi];
  };
  /**
   * A kit item every player must get, lo..hi tiles from the hall. If the map is too small to fit it there for
   * everybody, it goes lo2..hi2 tiles away instead, again for everybody.
   */
  const need = (
    kind: number, count: number, r: number, minOwn: number, shape: number[] | null,
    lo: number, hi: number, zone: number, used: number[], sep: number, lo2 = lo, hi2 = hi,
  ): void => {
    let phi = orbit(kind, count, r, true, minOwn, shape, pick(lo, hi, zone, used, sep), 160);
    if (phi === null) {
      // No one bearing suits every seat: let each seat turn the item round its own base, at the same distance.
      phi = randRange(rng, -zone, zone);
      const mid = (lo + hi) / 2;
      const pts: Spot[] = [];
      for (const s of seats) {
        const q = settle(s, kind, count, r, minOwn, shape, mid, phi, 2, pts);
        if (!q) break;
        pts.push(q);
      }
      if (pts.length === seats.length) {
        for (const q of pts) put(q);
      } else {
        // Still no room: bring it closer for everybody...
        const closer = lo2 < lo ? orbit(kind, count, r, true, minOwn, shape, pick(lo2, hi2, PI, [], 0), 160) : null;
        if (closer !== null) {
          phi = closer;
        } else {
          // ...or, at the very least, put it wherever each seat has room.
          for (const s of seats) {
            const q = settle(s, kind, count, r, minOwn, shape, mid, phi, 99, []);
            if (q) put(q);
          }
        }
      }
    }
    used.push(phi);
  };
  /** A compact random shape of `count` tiles within maxR of its centre, as dx,dy pairs. */
  const growShape = (count: number, maxR: number): number[] => {
    const out = [0, 0];
    let guard = 0;
    while (out.length < count * 2 && guard++ < count * 40) {
      const from = randInt(rng, out.length >> 1) * 2;
      const d = randInt(rng, 4);
      const x = out[from] + (d === 0 ? 1 : d === 1 ? -1 : 0);
      const y = out[from + 1] + (d === 2 ? 1 : d === 3 ? -1 : 0);
      if (x * x + y * y > maxR * maxR) continue;
      let dup = false;
      for (let i = 0; i < out.length; i += 2) if (out[i] === x && out[i + 1] === y) { dup = true; break; }
      if (!dup) out.push(x, y);
    }
    return out;
  };

  const camps: CampSite[] = [];
  if (n > 0) {
    // The guarded camps. They are laid out before anybody's resources, which then find their places round
    // them (and they draw their random numbers from a source of their own). Every seat gets one, by the rule
    // of everything else a seat gets: the same thing at the same place relative to its own base. The place is
    // off to one side of the base, the same side for everybody, so that there is one camp in every gap
    // between two bases: at the same distance from home for all, and at the same bearing if one bearing suits
    // them all; nearer to home than to any enemy; clear of every base, trail, chokepoint, Waystone and of the
    // lair. Between two teammates that is a camp behind their line; at the end of a team's line it is the
    // camp on the border with the next team, and every team has one such. On a forest map a camp is a pocket
    // of its owner's base, as that player's own gold is: a way is kept open from the hall straight to it and
    // it touches no other open ground, so that the walk to it is the same for everybody and it is no second
    // way into the base. A camp is the den (2x2), the ring of stones CAMP_R round it, and the places where
    // its guards stand; all of it is laid out from the line towards the camp's own base, so that every player
    // sees the same camp from home.
    if (hasCamps(config) && n > 0) {
      const crng = { seed: (config.seed ^ 0x1f83d9ab) | 0 };
      /** What a camp claims round its tile: its ground, and the half tile its middle is off that tile's. */
      const r = CAMP_R + 1.2;
      /** How far the middle of a camp stays from every hall: its ring never touches a base. */
      const away = clearR + CAMP_R + (forest ? 5.5 : 4.5);
      /**
       * A camp is at least this much nearer to its own base than to any base of another team: by more on the
       * open map, where anybody can walk to it, than in the trees, where the only way to it is through its
       * owner's base.
       */
      const nearer = forest ? 4 : 8;
      const lairGap = LAIR_R + CAMP_R + 6;
      const stoneGap = CAMP_R + 6.5;
      /** The side of the base the camps are on: 1 towards the seat before on the ring, -1 towards the seat after. */
      const first = rand(crng) < 0.5 ? 1 : -1;
      /** Two camps keep this far apart, middle to middle: in the trees, a wall of forest between their grounds. */
      const apart = 2 * (CAMP_R + 1) + (forest ? 4 : 2);
      const campOk = (own: Seat, px: number, py: number, pts: Spot[]): boolean => {
        // (The camp's middle is the corner at the far end of tile (px, py): see below.)
        const mx = px + 1;
        const my = py + 1;
        if (px < r + 2 || py < r + 2 || px > w - 3 - r || py > h - 3 - r) return false;
        if (!clearOfSeats(mx, my, away)) return false;
        const dx = own.x - mx;
        const dy = own.y - my;
        const len = Math.sqrt(dx * dx + dy * dy);
        for (const q of seats) if (q.team !== own.team && d2(mx, my, q.x, q.y) < (len + nearer) * (len + nearer)) return false;
        if (lair && d2(mx, my, lair.x, lair.y) < lairGap * lairGap) return false;
        for (const q of pts) if (d2(px, py, q.x, q.y) < apart * apart) return false;
        for (const st of stones) if (d2(mx, my, st.x, st.y) < stoneGap * stoneGap) return false;
        let bad = false;
        disc(mx, my, CAMP_R + 1.5, (i) => { if (lane[i] || resv[i] || foot[i] || choke[i]) bad = true; });
        if (bad) return false;
        if (forest) {
          // Nothing open may lie near the camp or near the way to it from the hall, except the base it
          // belongs to. (The rule of a player's own resource out in the trees: see okSpot.)
          const far = (clearR + 2.5) * (clearR + 2.5);
          const foreign = (i: number, x: number, y: number) => {
            if (keep[i] && (pocket[i] ? pocket[i] !== own.k + 1 : d2(x + 0.5, y + 0.5, own.x, own.y) > far)) bad = true;
          };
          disc(mx, my, CAMP_R + 1 + CAMP_WALL, foreign);
          for (let t = CAMP_R; t < len - clearR && !bad; t += 1) {
            disc(mx + (dx * t) / len, my + (dy * t) / len, CAMP_PATH + CAMP_WALL, foreign);
          }
          if (bad) return false;
        }
        return true;
      };
      const spot = (px: number, py: number, own: Seat): Spot => ({ x: px, y: py, r, kind: CAMP_SPOT, count: 0, seat: own.k, shape: null });
      // (As near to home as a camp may be, and a few tiles more.)
      const lo = away;
      const hi = lo + 6;
      let found: Spot[] = [];
      // One distance and one bearing for everybody, if the map has such a place: then every player sees the
      // camp at the same spot from home. If one side of the bases has no room for that, the other is tried.
      for (let pass = 0; pass < 2 && found.length === 0; pass++) {
        const side = pass === 0 ? first : -first;
        for (let t = 0; t < 120 && found.length === 0; t++) {
          const d = randRange(crng, lo, hi);
          // (Off to the side, so that the ground in front of the base stays free for what else goes there.)
          const phi = randRange(crng, 0.9, 2.1) * side;
          const pts: Spot[] = [];
          for (const s of seats) {
            const [bx, by] = at(s, d, phi);
            let q: Spot | null = null;
            for (let j = 0; j < WIGGLE.length && !q; j += 2) {
              if (campOk(s, bx + WIGGLE[j], by + WIGGLE[j + 1], pts)) q = spot(bx + WIGGLE[j], by + WIGGLE[j + 1], s);
            }
            if (!q) break;
            pts.push(q);
          }
          if (pts.length === seats.length) found = pts;
        }
      }
      // A crowded map may have no such place. Then every seat gets its camp at the same distance, as near as
      // the map allows, and at whatever bearing on that side has room: the walk is what must be fair. Every
      // place beside each base that could hold a camp is listed; the distance is the one at which the seat
      // worst off is least far from it, the nearer to home the better; and each seat takes the place nearest
      // to that distance, the seat with the fewest places first. If neither side has room for everybody,
      // each seat takes whichever side has: then some gap between two bases has two camps and another none.
      for (let pass = 0; pass < 3 && found.length === 0; pass++) {
        const sides = pass === 0 ? [first] : pass === 1 ? [-first] : [first, -first];
        const far = hi + 10;
        const cands: { px: number; py: number; d: number }[][] = [];
        for (const s of seats) {
          const list: { px: number; py: number; d: number }[] = [];
          for (const side of sides) {
            for (let d = lo; d <= far; d += 1) {
              const dphi = 1.5 / d;
              for (let j = side === first ? 0 : 1; j * dphi <= 2.4; j++) {
                const [px, py] = at(s, d, j * dphi * side);
                if (campOk(s, px, py, [])) list.push({ px, py, d: Math.sqrt(d2(px + 1, py + 1, s.x, s.y)) });
              }
            }
          }
          if (list.length === 0) break;
          cands.push(list);
        }
        if (cands.length < seats.length) continue;
        let d0 = lo;
        let d0Cost = 1e18;
        for (let d = lo; d <= far; d += 0.5) {
          let worst = 0;
          for (const list of cands) {
            let near = 1e18;
            for (const c of list) near = Math.min(near, Math.abs(c.d - d));
            worst = Math.max(worst, near);
          }
          // (Fifteen tiles further from home are worth one tile of unfairness, no more.)
          const cost = worst + (d - lo) / 15;
          if (cost < d0Cost) { d0Cost = cost; d0 = d; }
        }
        const order: number[] = [];
        for (let k = 0; k < cands.length; k++) order.push(k);
        order.sort((i, j) => cands[i].length - cands[j].length || i - j);
        const pts: (Spot | null)[] = cands.map(() => null);
        let ok = true;
        for (const k of order) {
          const list = cands[k];
          let best = -1;
          let bestCost = 1e18;
          for (let i = 0; i < list.length; i++) {
            const c = list[i];
            const cost = Math.abs(c.d - d0);
            if (cost >= bestCost) continue;
            let clash = false;
            for (const q of pts) if (q && d2(c.px, c.py, q.x, q.y) < apart * apart) { clash = true; break; }
            if (clash) continue;
            best = i;
            bestCost = cost;
          }
          if (best < 0) { ok = false; break; }
          pts[k] = spot(list[best].px, list[best].py, seats[k]);
        }
        if (ok) found = pts as Spot[];
      }
      // (A map with no room for a camp for everybody has none at all, and its match is one without them.)
      for (let k = 0; k < found.length; k++) {
        // (A camp is nobody's: `found[k]` was laid out for seat k, and that is all the seat has of it.)
        const q = found[k];
        put(q);
        const s = seats[k];
        const mx = q.x + 1;
        const my = q.y + 1;
        // The den covers the four tiles round its middle.
        for (let y = q.y; y <= q.y + 1; y++) for (let x = q.x; x <= q.x + 1; x++) foot[y * w + x] = 1;
        disc(mx, my, CAMP_R + 1, (i) => { resv[i] = 1; });
        const dx = s.x - mx;
        const dy = s.y - my;
        const dl = Math.sqrt(dx * dx + dy * dy);
        // Unit vector from the den towards the camp's own base, and the one across it.
        const ux = dl > 0 ? dx / dl : 1;
        const uy = dl > 0 ? dy / dl : 0;
        const turn = (a: number, len: number): [number, number] => {
          const c = dcos(a);
          const sn = dsin(a);
          return [mx + (ux * c - uy * sn) * len, my + (uy * c + ux * sn) * len];
        };
        const posts: number[] = [];
        for (let j = 0; j < CAMP_GUARDS; j++) {
          const [gx, gy] = turn((j * TWO_PI) / CAMP_GUARDS, CAMP_POST);
          posts.push(gx, gy);
        }
        const ring: { tx: number; ty: number }[] = [];
        for (let j = 0; j < CAMP_STONES; j++) {
          const [gx, gy] = turn(((j + 0.5) * TWO_PI) / CAMP_STONES, CAMP_R);
          const tx = Math.floor(gx);
          const ty = Math.floor(gy);
          if (!inb(tx, ty) || foot[ty * w + tx]) continue;
          ring.push({ tx, ty });
          foot[ty * w + tx] = 1;
        }
        camps.push({ x: mx, y: my, home: s.p, posts, stones: ring });
      }
    }

    // (Keepfall: nobody gathers, and a keep musters for nothing. Its map has no berries and no ore.)
    if (!kf) {
    const nearUsed: number[] = [];
    const farUsed: number[] = [];
    // Inside the base: food at the door, gold and stone a short walk away.
    need(RT_BERRY, 6, CLUSTER_R, 5.8, null, 6.6, 8, PI, nearUsed, 0.9);
    need(RT_GOLD, 6, CLUSTER_R, 5.8, null, 10, 12, PI, nearUsed, 0.9);
    need(RT_STONE, 4, CLUSTER_R, 5.8, null, 10.5, 12.5, PI, nearUsed, 0.9);
    // Outside it, on the side that faces the map: the second helpings.
    need(RT_GOLD, 4, CLUSTER_R, 5.8, null, 18, 22, 1.75, farUsed, 0.55, 12.5, 15.5);
    need(RT_STONE, 4, CLUSTER_R, 5.8, null, 19, 23, 1.75, farUsed, 0.55, 12.5, 15.5);
    need(RT_BERRY, 5, CLUSTER_R, 5.8, null, 16, 20, 1.75, farUsed, 0.55, 11.5, 14.5);
    if (!forest) {
      // Three groves so nobody on the open map starts without wood.
      const woodUsed: number[] = [];
      for (let g = 0; g < 3; g++) {
        const count = 26 + randInt(rng, 8);
        need(RT_TREE, count, 4.1, 5.8, growShape(count, 3.5), 13.2, 15.6, PI, woodUsed, 1.1);
      }
    }
    // A few lone trees by the hall for the first minutes.
    const loneUsed: number[] = [];
    for (let g = 0; g < 5; g++) need(RT_TREE, 1, 0.6, 4.4, null, 5, 6.8, PI, loneUsed, 0.5);

    // Neutral resources, laid out by the same rule so that every seat has the
    // same ones at the same distance: ahead of each base, towards the middle.
    const ahead = (kind: number, count: number, lo: number, hi: number): void => {
      orbit(kind, count, CLUSTER_R, false, 0, null, () => [ringR * randRange(rng, lo, hi), randRange(rng, -0.8, 0.8)], 60);
    };
    if (type === 'marchwood') {
      // The heart is where the wealth is.
      ahead(RT_GOLD, 7, 0.5, 0.66);
      ahead(RT_GOLD, 5, 0.5, 0.66);
      ahead(RT_STONE, 5, 0.5, 0.66);
      ahead(RT_BERRY, 5, 0.5, 0.66);
    } else {
      ahead(RT_GOLD, 5, 0.46, 0.64);
      ahead(RT_STONE, 4, 0.46, 0.64);
      ahead(RT_BERRY, 4, 0.46, 0.64);
    }
    // Gold beside every gap waystone: on the side facing the centre if it fits, else behind it.
    for (let side = 0; side < 2; side++) {
      const sign = side === 0 ? -1 : 1;
      const pts: Spot[] = [];
      let ok = true;
      for (const g of gaps) {
        const px = Math.floor(g.sx + dcos(g.a) * 5.7 * sign);
        const py = Math.floor(g.sy + dsin(g.a) * 5.7 * sign);
        if (!okSpot(px, py, -1, CLUSTER_R, 0, 4.4)) { ok = false; break; }
        for (const q of pts) if (d2(px, py, q.x, q.y) < 4 * CLUSTER_R * CLUSTER_R) { ok = false; break; }
        if (!ok) break;
        pts.push({ x: px, y: py, r: CLUSTER_R, kind: RT_GOLD, count: 5, seat: -1, shape: null });
      }
      if (ok) {
        for (const q of pts) put(q);
        break;
      }
    }
    // Round the centre waystone: gold on the line between the teams, stone across it. (Round the lair, where
    // there is one: just outside the ring, a little further out if the first spot has no room.)
    const ref = (gaps.find((g) => g.enemy) ?? gaps[0]).a;
    const centreD = lair ? [LAIR_R + 4, LAIR_R + 5.5, LAIR_R + 7] : [7.7];
    for (let pair = 0; pair < 2; pair++) {
      for (const cd of centreD) {
        const pts: Spot[] = [];
        for (let j = 0; j < 2; j++) {
          const a = ref + pair * (PI / 2) + j * PI;
          const px = Math.floor(cx + dcos(a) * cd);
          const py = Math.floor(cy + dsin(a) * cd);
          if (okSpot(px, py, -1, CLUSTER_R, 0, 4.4)) {
            pts.push({ x: px, y: py, r: CLUSTER_R, kind: pair === 0 ? RT_GOLD : RT_STONE, count: pair === 0 ? 6 : 5, seat: -1, shape: null });
          }
        }
        if (pts.length === 2) {
          for (const q of pts) put(q);
          break;
        }
      }
    }
    }
  }

  // -------------------------------------------------------------------------
  // 5. Scenery
  // -------------------------------------------------------------------------
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      terrain[i] = fbm2(x * 0.11, y * 0.11, nseed + 5) > 0.63 ? T_DIRT : T_GRASS;
      if (forest && !keep[i]) resT[i] = RT_TREE;
    }
  }
  // The far corners of the map, beyond the woods behind the bases, are still water. Nobody can walk there
  // anyway, and water is far cheaper to draw than deep forest. Ground that must stay open, and the woods
  // within a few tiles of it, are left alone.
  const nearOpen = new Uint8Array(w * h);
  for (const c of placed) disc(c.x + 0.5, c.y + 0.5, c.r + 1, (i) => { nearOpen[i] = 1; });
  let frontier: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (keep[i] || hold[i]) nearOpen[i] = 1;
    if (nearOpen[i]) frontier.push(i);
  }
  for (let ring = 0; ring < 8 && frontier.length > 0; ring++) {
    const next: number[] = [];
    for (const c of frontier) {
      const x = c % w;
      if (x > 0 && !nearOpen[c - 1]) { nearOpen[c - 1] = 1; next.push(c - 1); }
      if (x < w - 1 && !nearOpen[c + 1]) { nearOpen[c + 1] = 1; next.push(c + 1); }
      if (c >= w && !nearOpen[c - w]) { nearOpen[c - w] = 1; next.push(c - w); }
      if (c < w * (h - 1) && !nearOpen[c + w]) { nearOpen[c + w] = 1; next.push(c + w); }
    }
    frontier = next;
  }
  const mereR = Math.max(size * 0.527, size * 0.468 + 8);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (nearOpen[i]) continue;
      const shoreR = mereR + (fbm2(x * 0.07, y * 0.07, nseed + 41) - 0.5) * 6;
      if (d2(x + 0.5, y + 0.5, cx, cy) > shoreR * shoreR) {
        terrain[i] = T_WATER;
        resT[i] = RT_NONE;
      }
    }
  }
  /** One scenery item per cell of a jittered grid: never closer than `gap` tiles to the next cell's item. */
  const scatter = (cell: number, chance: number, rMin: number, rMax: number, gap: number, fn: (px: number, py: number, r: number, id: number) => void) => {
    const ox = randInt(rng, cell);
    const oy = randInt(rng, cell);
    let id = 0;
    for (let gy = -cell; gy < h; gy += cell) {
      for (let gx = -cell; gx < w; gx += cell) {
        id++;
        const roll = rand(rng);
        const r = randRange(rng, rMin, rMax);
        const jx = rand(rng);
        const jy = rand(rng);
        if (roll >= chance) continue;
        const room = Math.max(0, cell - 2 * r - gap);
        fn(gx + ox + r + gap / 2 + jx * room, gy + oy + r + gap / 2 + jy * room, r, id);
      }
    }
  };
  /** How far the larger woods and the ponds of the open map keep from every start. */
  const seatClear = kf ? FORT_CLEAR + 4 : 21;
  if (type === 'steppe') {
    // Ponds out on the plain, well away from the bases and the waystones.
    scatter(30, 0.7, 3, 5.6, 4, (px, py, r, id) => {
      for (const s of seats) if (d2(px, py, s.x, s.y) < (seatClear + 3 + r) * (seatClear + 3 + r)) return;
      for (const st of stones) if (d2(px, py, st.x, st.y) < (9 + r) * (9 + r)) return;
      if (d2(px, py, cx, cy) > (size * 0.4) * (size * 0.4)) return;
      if (lair && d2(px, py, lair.x, lair.y) < (LAIR_R + 6 + r) * (LAIR_R + 6 + r)) return;
      blob(px, py, r * 0.8, r * 0.2, 500 + id, (i) => { if (!hold[i]) terrain[i] = T_WATER; });
    });
  }
  // Sand along every shore.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (terrain[i] === T_WATER) continue;
      let shore = false;
      for (let dy = -1; dy <= 1 && !shore; dy++) {
        for (let dx = -1; dx <= 1; dx++) if (inb(x + dx, y + dy) && terrain[(y + dy) * w + x + dx] === T_WATER) { shore = true; break; }
      }
      if (shore) terrain[i] = T_SAND;
    }
  }
  if (type === 'steppe') {
    const tree = (i: number) => { if (!hold[i] && terrain[i] !== T_WATER) resT[i] = RT_TREE; };
    // The plain is ringed by woods, the same distance behind every base...
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const rim = size * (0.468 + 0.05 * (fbm2(x * 0.09, y * 0.09, nseed + 31) - 0.5));
        if (d2(x + 0.5, y + 0.5, cx, cy) > rim * rim) tree(y * w + x);
      }
    }
    // ...with a deeper wood behind every gap between two bases...
    gaps.forEach((g, k) => {
      blob(cx + dcos(g.a) * size * 0.44, cy + dsin(g.a) * size * 0.44, 6.5, 1.6, 700 + k, tree);
    });
    // ...a few larger woods out on the plain, away from the bases...
    scatter(27, 0.55, 4, 6.2, 5, (px, py, r, id) => {
      for (const s of seats) if (d2(px, py, s.x, s.y) < (seatClear + r) * (seatClear + r)) return;
      blob(px, py, r * 0.8, r * 0.2, 800 + id, tree);
    });
    // ...and small groves scattered over it, never close enough to wall anything off.
    scatter(11, 0.5, 1.4, 3.7, 3, (px, py, r, id) => {
      blob(px, py, r * 0.8, r * 0.2, 900 + id, tree);
    });
  } else if (type === 'marchwood') {
    // A few copses in the heart, so it is open but not bare.
    scatter(13, 0.34, 1.4, 2.8, 4, (px, py, r, id) => {
      blob(px, py, r * 0.8, r * 0.2, 900 + id, (i) => { if (!hold[i] && keep[i]) resT[i] = RT_TREE; });
    });
  }

  // -------------------------------------------------------------------------
  // Put the resources down
  // -------------------------------------------------------------------------
  const free = (x: number, y: number) => {
    if (!inb(x, y)) return false;
    const i = y * w + x;
    return resT[i] === RT_NONE && terrain[i] !== T_WATER && !resv[i] && !lane[i];
  };
  /** Tiles a player must be able to walk to: one beside every cluster. */
  const access: number[] = [];
  for (const c of placed) {
    if (c.kind === CAMP_SPOT) {
      // Nothing grows on a camp's ground and no water stands there.
      disc(c.x + 1, c.y + 1, CAMP_R + 1, (i) => {
        if (resT[i] === RT_TREE) resT[i] = RT_NONE;
        if (terrain[i] === T_WATER || terrain[i] === T_SAND) terrain[i] = T_GRASS;
      });
      continue;
    }
    if (c.kind === RT_TREE) {
      if (c.shape) {
        for (let i = 0; i < c.shape.length; i += 2) if (free(c.x + c.shape[i], c.y + c.shape[i + 1])) resT[(c.y + c.shape[i + 1]) * w + c.x + c.shape[i]] = RT_TREE;
      } else if (free(c.x, c.y)) resT[c.y * w + c.x] = RT_TREE;
      continue;
    }
    disc(c.x + 0.5, c.y + 0.5, CLUSTER_R, (i) => {
      if (resT[i] === RT_TREE) resT[i] = RT_NONE;
      if (terrain[i] === T_WATER || terrain[i] === T_SAND) terrain[i] = T_GRASS;
    });
    const tiles: number[] = [c.y * w + c.x];
    resT[tiles[0]] = c.kind;
    let guard = 0;
    while (tiles.length < c.count && guard++ < 400) {
      const from = tiles[randInt(rng, tiles.length)];
      const fx = from % w;
      const fy = (from - fx) / w;
      const d = randInt(rng, 4);
      const nx = fx + (d === 0 ? 1 : d === 1 ? -1 : 0);
      const ny = fy + (d === 2 ? 1 : d === 3 ? -1 : 0);
      if (Math.abs(nx - c.x) > 2 || Math.abs(ny - c.y) > 2) continue;
      if (!free(nx, ny)) continue;
      resT[ny * w + nx] = c.kind;
      tiles.push(ny * w + nx);
    }
    // A free tile right beside the cluster.
    let door = -1;
    for (let y = c.y - 3; y <= c.y + 3 && door < 0; y++) {
      for (let x = c.x - 3; x <= c.x + 3; x++) {
        if (!inb(x, y)) continue;
        const i = y * w + x;
        if (resT[i] !== RT_NONE || terrain[i] === T_WATER || foot[i]) continue;
        if ((x > 0 && resT[i - 1] === c.kind) || (x < w - 1 && resT[i + 1] === c.kind) || (y > 0 && resT[i - w] === c.kind) || (y < h - 1 && resT[i + w] === c.kind)) {
          door = i;
          break;
        }
      }
    }
    if (door >= 0) access.push(door);
  }

  // -------------------------------------------------------------------------
  // 6. Everything that matters must be reachable on foot
  // -------------------------------------------------------------------------
  const waystones: { tx: number; ty: number }[] = stones.map((st) => ({ tx: st.x - 1, ty: st.y - 1 }));
  if (n > 0) {
    const solid = (i: number) => terrain[i] === T_WATER || resT[i] !== RT_NONE || foot[i] !== 0;
    /** May a corridor be cut through this tile? Never through ore, berries or a building. */
    const hard = (i: number) => (resT[i] !== RT_NONE && resT[i] !== RT_TREE) || foot[i] !== 0;
    const targets: number[] = [];
    for (const s of seats) targets.push((s.y + 3) * w + s.x);
    for (const st of stones) if (inb(st.x + 1, st.y)) targets.push(st.y * w + st.x + 1);
    if (lair) targets.push(Math.floor(lair.hy) * w + Math.floor(lair.hx));
    // (The place of a camp's first guard, the one on the side of the camp's own base.)
    for (const c of camps) targets.push(Math.floor(c.posts[1]) * w + Math.floor(c.posts[0]));
    for (const t of access) targets.push(t);
    const main = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const flood = () => {
      main.fill(0);
      const from = targets[0];
      let sp = 0;
      stack[sp++] = from;
      main[from] = 1;
      while (sp > 0) {
        const c = stack[--sp];
        const x = c % w;
        if (x > 0 && !main[c - 1] && !solid(c - 1)) { main[c - 1] = 1; stack[sp++] = c - 1; }
        if (x < w - 1 && !main[c + 1] && !solid(c + 1)) { main[c + 1] = 1; stack[sp++] = c + 1; }
        if (c >= w && !main[c - w] && !solid(c - w)) { main[c - w] = 1; stack[sp++] = c - w; }
        if (c < w * (h - 1) && !main[c + w] && !solid(c + w)) { main[c + w] = 1; stack[sp++] = c + w; }
      }
    };
    const clear = (i: number) => {
      if (hard(i)) return;
      if (resT[i] === RT_TREE) resT[i] = RT_NONE;
      if (terrain[i] === T_WATER) terrain[i] = T_SAND;
    };
    const from = new Int32Array(w * h);
    flood();
    for (const t of targets) {
      if (main[t]) continue;
      // Shortest way from the cut-off tile to the main region, through trees and water if need be.
      from.fill(-1);
      let qh = 0;
      let qt = 0;
      stack[qt++] = t;
      from[t] = t;
      let hit = -1;
      while (qh < qt && hit < 0) {
        const c = stack[qh++];
        const x = c % w;
        for (let d = 0; d < 4; d++) {
          const nb = d === 0 ? c - 1 : d === 1 ? c + 1 : d === 2 ? c - w : c + w;
          if ((d === 0 && x === 0) || (d === 1 && x === w - 1) || nb < 0 || nb >= w * h) continue;
          if (from[nb] >= 0 || hard(nb)) continue;
          from[nb] = c;
          if (main[nb]) { hit = nb; break; }
          stack[qt++] = nb;
        }
      }
      if (hit < 0) continue;
      for (let c = hit; ; c = from[c]) {
        clear(c);
        const x = c % w;
        if (x > 0) clear(c - 1);
        if (x < w - 1) clear(c + 1);
        if (c >= w) clear(c - w);
        if (c < w * (h - 1)) clear(c + w);
        if (c === t) break;
      }
      flood();
    }
  }

  // Trails are trodden earth; so is the ground under each Great Hall.
  if (forest) for (let i = 0; i < w * h; i++) if (lane[i]) terrain[i] = T_DIRT;
  for (const s of seats) {
    if (!kf) { disc(s.x, s.y, 4.5, (i) => { terrain[i] = T_DIRT; }); continue; }
    // (Keepfall: the yard of a fort, wall to wall, and the ground before its gateway.)
    for (let y = s.y - FORT_R; y < s.y + FORT_R; y++) {
      for (let x = s.x - FORT_R; x < s.x + FORT_R; x++) if (inb(x, y) && terrain[y * w + x] !== T_WATER) terrain[y * w + x] = T_DIRT;
    }
  }
  // ...and so are the floor of the great beast's lair and the ground of every camp.
  if (lair) disc(lair.x, lair.y, LAIR_R - 0.3, (i) => { terrain[i] = T_DIRT; });
  for (const c of camps) {
    disc(c.x, c.y, CAMP_R - 0.3, (i) => { terrain[i] = T_DIRT; });
    // (In the trees, the way to a camp from its base is a trail like any other.)
    if (forest) spur(c.x, c.y, starts[c.home].x, starts[c.home].y, 1.2, (i) => { terrain[i] = T_DIRT; });
  }
  for (let i = 0; i < w * h; i++) resA[i] = RES_AMOUNT[resT[i]];

  return {
    map: { w, h, type, biome: MAP_TYPES[type].biome, terrain, resT, resA, starts },
    waystones: kf ? [] : waystones,
    lair,
    camps,
  };
}
