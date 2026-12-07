// Procedural map generation. Deterministic for a given config (seed, map
// type, player count), so the server and every client can build the same
// map independently.

import { RT_BERRY, RT_GOLD, RT_NONE, RT_STONE, RT_TREE, T_DIRT, T_GRASS, T_SAND, T_WATER } from './constants';
import { dcos, dsin, fbm2, noise2, rand, randInt, randRange, TWO_PI } from './dmath';
import type { GameConfig, GameMap } from './state';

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
}

export function generateMap(config: GameConfig): GeneratedMap {
  const n = config.players.length;
  const size = config.mapSize > 0 ? config.mapSize : autoMapSize(n);
  const w = size;
  const h = size;
  const type = MAP_TYPES[config.mapType] ? config.mapType : 'steppe';
  const rng = { seed: (config.seed ^ 0x5bd1e995) | 0 };
  const nseed = randInt(rng, 1 << 30);
  const terrain = new Uint8Array(w * h);
  const resT = new Uint8Array(w * h);
  const resA = new Uint16Array(w * h);
  /** Tiles that must stay free of forest/water (bases, trails, resource spots). */
  const keep = new Uint8Array(w * h);
  const cx = w / 2;
  const cy = h / 2;

  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const disc = (px: number, py: number, r: number, fn: (i: number) => void) => {
    const x0 = Math.max(0, Math.floor(px - r));
    const x1 = Math.min(w - 1, Math.ceil(px + r));
    const y0 = Math.max(0, Math.floor(py - r));
    const y1 = Math.min(h - 1, Math.ceil(py + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - px;
        const dy = y + 0.5 - py;
        if (dx * dx + dy * dy <= r * r) fn(y * w + x);
      }
    }
  };

  // --- Start positions: evenly around a ring, teammates next to each other.
  const order = config.players.map((p, i) => ({ i, team: p.team }));
  order.sort((a, b) => a.team - b.team || a.i - b.i);
  const starts: { x: number; y: number }[] = new Array(n);
  const angle0 = rand(rng) * TWO_PI;
  const ringR = size * (n <= 2 ? 0.34 : 0.37);
  const angles: number[] = new Array(n);
  for (let k = 0; k < n; k++) {
    const a = angle0 + (TWO_PI * k) / n;
    const sx = Math.round(cx + dcos(a) * ringR);
    const sy = Math.round(cy + dsin(a) * ringR);
    starts[order[k].i] = { x: sx, y: sy };
    angles[order[k].i] = a;
  }

  const baseClear = type === 'gloamwood' ? 13 : 10;
  for (const s of starts) disc(s.x, s.y, baseClear, (i) => { keep[i] = 1; });

  // --- Trails (forest maps): winding corridors start->centre and around the ring.
  const carve = (ax: number, ay: number, bx: number, by: number, width: number, wobble: number, seed: number) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    const steps = Math.ceil(len * 2);
    const nx = -dy / len;
    const ny = dx / len;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const env = 4 * t * (1 - t);
      const off = (noise2(t * 5, seed * 0.37, nseed + seed) - 0.5) * 2 * wobble * env;
      disc(ax + dx * t + nx * off, ay + dy * t + ny * off, width, (i) => { keep[i] = 1; });
    }
  };
  if (type === 'gloamwood') {
    disc(cx, cy, 8, (i) => { keep[i] = 1; });
    for (let k = 0; k < n; k++) {
      const a = starts[order[k].i];
      const b = starts[order[(k + 1) % n].i];
      carve(a.x, a.y, cx, cy, 1.9, 7, k * 2 + 1);
      if (n > 2) carve(a.x, a.y, b.x, b.y, 1.7, 9, k * 2 + 2);
    }
    if (n === 2) {
      // Two flank trails so there is more than one way in.
      const a = starts[0];
      const b = starts[1];
      const px = -(b.y - a.y) * 0.45;
      const py = (b.x - a.x) * 0.45;
      const m1 = { x: cx + px, y: cy + py };
      const m2 = { x: cx - px, y: cy - py };
      carve(a.x, a.y, m1.x, m1.y, 1.7, 5, 11);
      carve(m1.x, m1.y, b.x, b.y, 1.7, 5, 12);
      carve(a.x, a.y, m2.x, m2.y, 1.7, 5, 13);
      carve(m2.x, m2.y, b.x, b.y, 1.7, 5, 14);
      disc(m1.x, m1.y, 5, (i) => { keep[i] = 1; });
      disc(m2.x, m2.y, 5, (i) => { keep[i] = 1; });
    }
    // A few hidden glades.
    const glades = 3 + n * 2;
    for (let g = 0; g < glades; g++) {
      disc(randRange(rng, 8, w - 8), randRange(rng, 8, h - 8), randRange(rng, 3, 5.5), (i) => { keep[i] = 1; });
    }
  }

  // --- Terrain tint, water and forest.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const d = fbm2(x * 0.11, y * 0.11, nseed + 5);
      terrain[i] = d > 0.63 ? T_DIRT : T_GRASS;
      if (type === 'steppe') {
        const lake = fbm2(x * 0.045, y * 0.045, nseed + 99);
        if (lake > 0.73 && !keep[i]) terrain[i] = T_WATER;
        else if (lake > 0.7 && !keep[i]) terrain[i] = T_SAND;
      }
    }
  }
  if (type === 'steppe') {
    // Keep water well away from bases.
    for (const s of starts) disc(s.x, s.y, 20, (i) => { if (terrain[i] === T_WATER || terrain[i] === T_SAND) terrain[i] = T_GRASS; });
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (keep[i] || terrain[i] === T_WATER) continue;
      if (type === 'gloamwood') {
        resT[i] = RT_TREE;
      } else {
        const f = fbm2(x * 0.085, y * 0.085, nseed + 23);
        const edge = Math.min(x, y, w - 1 - x, h - 1 - y);
        // Denser woods toward the map edge frame the battlefield.
        const thr = 0.615 - (edge < 6 ? (6 - edge) * 0.03 : 0);
        if (f > thr) resT[i] = RT_TREE;
        else if (f > thr - 0.05 && noise2(x * 1.7, y * 1.7, nseed + 3) > 0.82) resT[i] = RT_TREE; // stragglers
      }
    }
  }

  // --- Resource clusters.
  const free = (x: number, y: number) => inb(x, y) && resT[y * w + x] === RT_NONE && terrain[y * w + x] !== T_WATER;
  /** Grow a blob of `count` resource tiles around (px,py). Clears trees first. */
  const cluster = (px: number, py: number, kind: number, count: number): boolean => {
    px = Math.round(px);
    py = Math.round(py);
    if (!inb(px - 3, py - 3) || !inb(px + 3, py + 3)) return false;
    // Reject spots overlapping other non-tree resources or water.
    for (let y = py - 3; y <= py + 3; y++) {
      for (let x = px - 3; x <= px + 3; x++) {
        const i = y * w + x;
        if (terrain[i] === T_WATER) return false;
        if (resT[i] !== RT_NONE && resT[i] !== RT_TREE) return false;
      }
    }
    disc(px + 0.5, py + 0.5, 3.2, (i) => { if (resT[i] === RT_TREE) resT[i] = RT_NONE; keep[i] = 1; });
    const placed: number[] = [py * w + px];
    resT[placed[0]] = kind;
    let guard = 0;
    while (placed.length < count && guard++ < 200) {
      const from = placed[randInt(rng, placed.length)];
      const fx = from % w;
      const fy = Math.floor(from / w);
      const d = randInt(rng, 4);
      const nx = fx + (d === 0 ? 1 : d === 1 ? -1 : 0);
      const ny = fy + (d === 2 ? 1 : d === 3 ? -1 : 0);
      if (Math.abs(nx - px) > 2 || Math.abs(ny - py) > 2) continue;
      if (!free(nx, ny)) continue;
      resT[ny * w + nx] = kind;
      placed.push(ny * w + nx);
    }
    return true;
  };
  /** Small grove of trees (guaranteed starting wood). */
  const grove = (px: number, py: number, r: number) => {
    disc(px, py, r, (i) => {
      if (resT[i] === RT_NONE && terrain[i] !== T_WATER && !keep[i]) resT[i] = RT_TREE;
    });
  };

  for (let pi = 0; pi < n; pi++) {
    const s = starts[pi];
    // Spread this player's resources over evenly spaced directions with jitter.
    const slots = 8;
    const base = rand(rng) * TWO_PI;
    const used: boolean[] = new Array(slots).fill(false);
    const place = (kind: number, count: number, dMin: number, dMax: number): void => {
      for (let attempt = 0; attempt < 40; attempt++) {
        let slot = randInt(rng, slots);
        if (used[slot] && attempt < 24) continue;
        const a = base + (TWO_PI * slot) / slots + randRange(rng, -0.25, 0.25);
        const d = randRange(rng, dMin, dMax) + (attempt > 24 ? 2 : 0);
        if (cluster(s.x + dcos(a) * d, s.y + dsin(a) * d, kind, count)) {
          used[slot] = true;
          return;
        }
      }
    };
    place(RT_BERRY, 6, 6.5, 8);
    place(RT_GOLD, 6, 10, 12);
    place(RT_STONE, 4, 10.5, 12.5);
    place(RT_GOLD, 4, 18, 22);
    place(RT_STONE, 4, 19, 23);
    place(RT_BERRY, 5, 16, 20);
    if (type === 'steppe') {
      // Three groves so nobody starts without wood.
      for (let g = 0; g < 3; g++) {
        const a = base + (TWO_PI * (g * 3 + 1)) / 9 + randRange(rng, -0.3, 0.3);
        const d = randRange(rng, 12.5, 15);
        grove(s.x + dcos(a) * d, s.y + dsin(a) * d, randRange(rng, 2.6, 3.6));
      }
    }
  }
  // Neutral resources away from every base.
  const extra = Math.round(n * 2.2) + 2;
  for (let k = 0; k < extra * 3; k++) {
    const kind = k % 3 === 0 ? RT_GOLD : k % 3 === 1 ? RT_STONE : RT_BERRY;
    for (let attempt = 0; attempt < 30; attempt++) {
      const px = randRange(rng, 6, w - 6);
      const py = randRange(rng, 6, h - 6);
      let ok = true;
      for (const s of starts) if ((px - s.x) * (px - s.x) + (py - s.y) * (py - s.y) < 26 * 26) ok = false;
      if (type === 'gloamwood' && !keep[Math.floor(py) * w + Math.floor(px)]) ok = false;
      if (ok && cluster(px, py, kind, kind === RT_GOLD ? 5 : 4)) break;
    }
  }

  // --- Waystones: centre plus one between each pair of neighbours.
  const waystones: { tx: number; ty: number }[] = [];
  const stone = (px: number, py: number) => {
    const tx = Math.round(px) - 1;
    const ty = Math.round(py) - 1;
    if (!inb(tx - 2, ty - 2) || !inb(tx + 3, ty + 3)) return;
    disc(tx + 1, ty + 1, 3.5, (i) => {
      if (resT[i] !== RT_NONE) resT[i] = RT_NONE;
      if (terrain[i] === T_WATER || terrain[i] === T_SAND) terrain[i] = T_GRASS;
      keep[i] = 1;
    });
    waystones.push({ tx, ty });
  };
  stone(cx, cy);
  if (n === 2) {
    const a = starts[0];
    const b = starts[1];
    const px = -(b.y - a.y) * 0.45;
    const py = (b.x - a.x) * 0.45;
    stone(cx + px, cy + py);
    stone(cx - px, cy - py);
  } else {
    for (let k = 0; k < n; k++) {
      const a = angle0 + (TWO_PI * (k + 0.5)) / n;
      stone(cx + dcos(a) * size * 0.24, cy + dsin(a) * size * 0.24);
    }
  }

  for (let i = 0; i < w * h; i++) resA[i] = RES_AMOUNT[resT[i]];
  // The ground right under each Great Hall is packed dirt.
  for (const s of starts) disc(s.x, s.y, 4.5, (i) => { terrain[i] = T_DIRT; });

  return {
    map: { w, h, type, biome: MAP_TYPES[type].biome, terrain, resT, resA, starts },
    waystones,
  };
}
