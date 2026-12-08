// Map lab: draws generated maps to a PNG and measures how fair they are.
//
//   npx tsx scripts/mapview.ts [mapType] [players] [seed] [teams] [out.png] [key=value ...]
//
// Positional arguments (all optional):
//   mapType   map generator key (default steppe; "all" draws every map type)
//   players   number of players (default 8; with teams other than ffa the team sizes decide)
//   seed      map seed (default 7)
//   teams     team sizes joined by "v": 4v4, 2v2v2, 3v2 ... or ffa (default ffa)
//   out.png   where to write the picture (default map.png in the current directory)
//
// Options, anywhere on the line:
//   seeds=1,2,3   draw several seeds side by side (overrides seed)
//   size=N        explicit map size in tiles (default: automatic for the player count)
//   scale=4       pixels per tile
//   cols=3        maps per row on a sheet of several maps
//   stats=0       do not print the fairness table
//   wilds=0       no great beast's lair (the tool draws one unless told otherwise, as the menus ask for one)
//   camps=0       no guarded camps (drawn unless told otherwise, as the menus ask for them)
//
// The table gives, per player: free tiles to build on round the hall, walking distance from the hall's
// walls to the nearest tree, trees within 20 and 32 tiles' walk, the walk to the two nearest clusters of
// berries, gold and stone, to the nearest enemy hall and waystone, and "seal": how many tiles of wall
// would close the base off ("open" on open ground, a handful where the map has real chokepoints).
// With guarded camps there are two more columns: "camp", the walk from the hall to the player's own camp,
// and "raid", the walk to that camp from the nearest enemy hall.
//
// Examples:
//   npx tsx scripts/mapview.ts marchwood 8 11 4v4 /tmp/marchwood.png
//   npx tsx scripts/mapview.ts all 6 5 3v3 /tmp/sheet.png seeds=5,6
//
// The picture shows grass, dirt, sand and water, trees (dark green), berries (red), gold (yellow),
// stone (grey), each Great Hall as a square in its team's colour with the player number beside it,
// and waystones as white squares with a violet rim. The great beast's lair is the bare ring round the
// centre waystone: its standing stones are black, and the beast's place is a red square. A guarded camp
// is a bare disc with black stones round an orange den, and its guards' posts are red dots.
//
// The analysis functions are exported: tests/mapgen.test.ts uses them, so the tool and the tests
// always measure a map the same way. Nothing here is part of the simulation, so ordinary Math is fine.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  CAMP_R, defaultConfig, FACTION_KEYS, generateMap, MAP_TYPES, RT_BERRY, RT_GOLD, RT_NONE, RT_STONE, RT_TREE,
  T_DIRT, T_SAND, T_WATER,
} from '../src/sim';
import type { GameConfig, GeneratedMap } from '../src/sim';

// ---------------------------------------------------------------------------
// Configs
// ---------------------------------------------------------------------------

/** Team id per player for a spec such as "4v4", "2v2v2" or "ffa". */
export function teamsFromSpec(spec: string, players: number): number[] {
  if (!spec || spec === 'ffa') return Array.from({ length: players }, (_, i) => i);
  const sizes = spec.split('v').map(Number).filter((n) => n > 0);
  const out: number[] = [];
  sizes.forEach((n, t) => { for (let i = 0; i < n; i++) out.push(t); });
  return out;
}

export function mapConfig(mapType: string, teams: number[], seed: number, mapSize = 0, wilds = false, camps = false): GameConfig {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = mapType;
  cfg.mapSize = mapSize;
  cfg.wilds = wilds;
  cfg.camps = camps;
  cfg.players = teams.map((team, i) => ({
    name: `P${i + 1}`, team, color: i, faction: FACTION_KEYS[i % FACTION_KEYS.length], ai: 0,
  }));
  return cfg;
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

export interface PlayerReport {
  id: number;
  team: number;
  /** Direction of the start as seen from the map centre, in degrees (0..360). */
  angle: number;
  /** Free tiles within 12 tiles of the hall centre: room to build. */
  room: number;
  /** Walking distance from the hall's walls to the nearest tree. */
  wood: number;
  /** Trees within walking distance 20 and 32 of the hall. */
  trees20: number;
  trees32: number;
  /** Walking distances to the nearest clusters of each kind, nearest first (two entries where they exist). */
  berry: number[];
  gold: number[];
  stone: number[];
  /** Tiles in those clusters. */
  berryN: number[];
  goldN: number[];
  stoneN: number[];
  /** Walking distance to the nearest enemy hall (Infinity when there is none). */
  enemy: number;
  /** Walking distance to the nearest waystone. */
  waystone: number;
  /** Tiles of wall it would take to close the base off (see sealCost); SEAL_CAP means wide open. */
  seal: number;
  /** Walking distance from the hall to the nearest guard of the player's own camp (Infinity without camps). */
  camp: number;
  /** Walking distance to that camp from the nearest enemy hall (Infinity when there is none). */
  raid: number;
}

export interface MapReport {
  size: number;
  /** Structural faults: anything unreachable, blocked or out of place. Empty when the map is sound. */
  problems: string[];
  players: PlayerReport[];
  waystones: number;
  /** Walkable share of the map, 0..1. */
  open: number;
  /** Guarded camps on the map. */
  camps: number;
}

/** Shortest walking distances (8 directions, no cutting corners) from a set of tiles; blocked tiles stay Infinity. */
export function walkField(w: number, h: number, blocked: Uint8Array, from: number[]): Float64Array {
  const dist = new Float64Array(w * h).fill(Infinity);
  // Binary heap of [distance, tile] pairs.
  const hd: number[] = [];
  const ht: number[] = [];
  const push = (d: number, t: number) => {
    let i = hd.length;
    hd.push(d);
    ht.push(t);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hd[p] <= d) break;
      hd[i] = hd[p]; ht[i] = ht[p];
      i = p;
    }
    hd[i] = d; ht[i] = t;
  };
  const pop = (): [number, number] => {
    const d0 = hd[0];
    const t0 = ht[0];
    const d = hd.pop()!;
    const t = ht.pop()!;
    const n = hd.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && hd[c + 1] < hd[c]) c++;
        if (hd[c] >= d) break;
        hd[i] = hd[c]; ht[i] = ht[c];
        i = c;
      }
      hd[i] = d; ht[i] = t;
    }
    return [d0, t0];
  };
  for (const t of from) if (!blocked[t]) { dist[t] = 0; push(0, t); }
  const SQ = Math.SQRT2;
  while (hd.length > 0) {
    const [d, t] = pop();
    if (d > dist[t]) continue;
    const x = t % w;
    const y = (t - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const nt = ny * w + nx;
        if (blocked[nt]) continue;
        if (dx !== 0 && dy !== 0 && (blocked[y * w + nx] || blocked[ny * w + x])) continue;
        const nd = d + (dx !== 0 && dy !== 0 ? SQ : 1);
        if (nd < dist[nt]) { dist[nt] = nd; push(nd, nt); }
      }
    }
  }
  return dist;
}

/** Smallest walking distance to stand next to a tile (8 neighbours). */
function reach(dist: Float64Array, w: number, h: number, tile: number): number {
  const x = tile % w;
  const y = (tile - x) / w;
  let best = Infinity;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const d = dist[ny * w + nx];
      if (d < best) best = d;
    }
  }
  return best;
}

/** Most wall tiles sealCost() counts: anything that needs more is simply open ground. */
export const SEAL_CAP = 40;

/**
 * How many tiles of wall it would take to close a base off: the smallest number of walkable tiles that, once
 * blocked, leave no way on foot from the ground within `inner` tiles of the hall centre to anything further
 * than `outer` tiles from it. A handful on a forest map with real chokepoints, SEAL_CAP on an open map.
 * It is found as the largest number of routes that share no tile, which is the same number.
 * Tiles marked in `dead` are never "far enough away": the ground of a guarded camp, which on a forest map
 * is a dead end behind its base. (A camp that did lead on somewhere would still be counted, by what lies
 * beyond it.)
 */
function sealCost(w: number, h: number, blocked: Uint8Array, sx: number, sy: number, dead: Uint8Array | null = null, inner = 9, outer = 30): number {
  const n = w * h;
  /** 1: the base (where routes start), 2: far enough away (where they end). */
  const role = new Uint8Array(n);
  const sources: number[] = [];
  for (let i = 0; i < n; i++) {
    if (blocked[i]) continue;
    const dx = (i % w) + 0.5 - sx;
    const dy = Math.floor(i / w) + 0.5 - sy;
    const dd = dx * dx + dy * dy;
    if (dd <= inner * inner) { role[i] = 1; sources.push(i); } else if (dd > outer * outer && !(dead && dead[i])) role[i] = 2;
  }
  // Every tile is two nodes, "in" (2 * tile) and "out" (2 * tile + 1), so that a tile carries one route at most.
  const through = new Uint8Array(n); // a route passes through the tile
  const flow = new Int8Array(n * 4); // a route leaves the tile in direction d
  const parent = new Int32Array(n * 2);
  const queue = new Int32Array(n * 2);
  const DX = [-1, 1, 0, 0];
  const DY = [0, 0, -1, 1];
  const dirOf = (a: number, b: number) => (b - a === -1 ? 0 : b - a === 1 ? 1 : b - a === -w ? 2 : 3);
  let routes = 0;
  while (routes < SEAL_CAP) {
    parent.fill(-1);
    let qh = 0;
    let qt = 0;
    for (const s of sources) { parent[s * 2 + 1] = -2; queue[qt++] = s * 2 + 1; }
    let end = -1;
    while (qh < qt && end < 0) {
      const node = queue[qh++];
      const v = node >> 1;
      const x = v % w;
      const y = (v - x) / w;
      if (node & 1) {
        // Leaving v: on to any neighbour, or back through v when a route already uses it.
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const u = ny * w + nx;
          if (blocked[u] || role[u] === 1 || parent[u * 2] !== -1) continue;
          parent[u * 2] = node;
          if (role[u] === 2) { end = u * 2; break; }
          queue[qt++] = u * 2;
        }
        if (end < 0 && role[v] !== 1 && through[v] && parent[v * 2] === -1) { parent[v * 2] = node; queue[qt++] = v * 2; }
      } else {
        // Arriving at v: through it when it is unused, or back along the route that comes into it.
        if (!through[v] && parent[v * 2 + 1] === -1) { parent[v * 2 + 1] = node; queue[qt++] = v * 2 + 1; }
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d];
          const ny = y + DY[d];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const u = ny * w + nx;
          if (flow[u * 4 + (d ^ 1)] > 0 && role[u] !== 1 && parent[u * 2 + 1] === -1) { parent[u * 2 + 1] = node; queue[qt++] = u * 2 + 1; }
        }
      }
    }
    if (end < 0) break;
    for (let node = end; parent[node] !== -2; node = parent[node]) {
      const p = parent[node];
      const v = node >> 1;
      const u = p >> 1;
      if (u === v) through[v] = node & 1;
      else if (p & 1) flow[u * 4 + dirOf(u, v)] += 1;
      else flow[v * 4 + dirOf(v, u)] -= 1;
    }
    routes++;
  }
  return routes;
}

interface Cluster { kind: number; tiles: number[] }

/** Groups of touching resource tiles of one kind (trees excluded). */
function findClusters(map: GeneratedMap['map']): Cluster[] {
  const { w, h, resT } = map;
  const seen = new Uint8Array(w * h);
  const out: Cluster[] = [];
  for (let i = 0; i < w * h; i++) {
    const kind = resT[i];
    if (kind === RT_NONE || kind === RT_TREE || seen[i]) continue;
    const tiles: number[] = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const t = stack.pop()!;
      tiles.push(t);
      const x = t % w;
      const y = (t - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const nt = ny * w + nx;
          if (!seen[nt] && resT[nt] === kind) { seen[nt] = 1; stack.push(nt); }
        }
      }
    }
    out.push({ kind, tiles });
  }
  return out;
}

/**
 * Measure a generated map: is everything reachable on foot without chopping,
 * and what does each player have within reach. Halls and waystones count as
 * obstacles, exactly as they will in the game.
 */
export function analyzeMap(config: GameConfig, gen: GeneratedMap): MapReport {
  const { map, waystones } = gen;
  const { w, h, terrain, resT, starts } = map;
  const problems: string[] = [];
  const blocked = new Uint8Array(w * h);
  let open = 0;
  for (let i = 0; i < w * h; i++) {
    if (terrain[i] === T_WATER || terrain[i] > T_WATER || resT[i] !== RT_NONE) blocked[i] = 1;
    else open++;
  }
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  // Building footprints.
  const stamp = (tx: number, ty: number, size: number, what: string) => {
    for (let y = ty; y < ty + size; y++) {
      for (let x = tx; x < tx + size; x++) {
        if (!inb(x, y)) { problems.push(`${what} leaves the map at ${x},${y}`); continue; }
        const i = y * w + x;
        if (terrain[i] === T_WATER || resT[i] !== RT_NONE) problems.push(`${what} sits on ${terrain[i] === T_WATER ? 'water' : 'a resource'} at ${x},${y}`);
        blocked[i] = 1;
      }
    }
  };
  if (starts.length !== config.players.length) problems.push(`expected ${config.players.length} starts, got ${starts.length}`);
  starts.forEach((s, p) => {
    stamp(s.x - 2, s.y - 2, 4, `P${p} hall`);
    if (s.x < 9 || s.y < 9 || s.x > w - 9 || s.y > h - 9) problems.push(`P${p} starts too close to the map edge (${s.x},${s.y})`);
  });
  waystones.forEach((ws, i) => stamp(ws.tx, ws.ty, 2, `waystone ${i}`));
  if (gen.lair) {
    gen.lair.stones.forEach((st, i) => stamp(st.tx, st.ty, 1, `standing stone ${i}`));
    const lt = Math.floor(gen.lair.hy) * w + Math.floor(gen.lair.hx);
    if (blocked[lt]) problems.push('the great beast\'s place is blocked');
  }
  // Guarded camps: the den and the stones round it stand in the way; the guards' posts must be free ground.
  const postTiles = (c: GeneratedMap['camps'][number]): number[] => {
    const out: number[] = [];
    for (let j = 0; j + 1 < c.posts.length; j += 2) out.push(Math.floor(c.posts[j + 1]) * w + Math.floor(c.posts[j]));
    return out;
  };
  gen.camps.forEach((c, i) => {
    stamp(c.x - 1, c.y - 1, 2, `camp ${i} den`);
    c.stones.forEach((st, j) => stamp(st.tx, st.ty, 1, `camp ${i} stone ${j}`));
  });
  gen.camps.forEach((c, i) => {
    for (const t of postTiles(c)) if (blocked[t]) problems.push(`camp ${i}: a guard's post at ${t % w},${Math.floor(t / w)} is blocked`);
  });
  /** The ground of the camps (for sealCost). */
  const campGround = new Uint8Array(w * h);
  for (const c of gen.camps) {
    for (let y = Math.floor(c.y - CAMP_R - 2); y <= c.y + CAMP_R + 2; y++) {
      for (let x = Math.floor(c.x - CAMP_R - 2); x <= c.x + CAMP_R + 2; x++) {
        if (inb(x, y) && (x + 0.5 - c.x) * (x + 0.5 - c.x) + (y + 0.5 - c.y) * (y + 0.5 - c.y) <= (CAMP_R + 1.5) * (CAMP_R + 1.5)) campGround[y * w + x] = 1;
      }
    }
  }
  // Where the starting units appear (see createGame): a row under the hall.
  const spawn = (p: number): number[] => {
    const s = starts[p];
    const out: number[] = [];
    for (let i = 0; i < 5; i++) out.push((s.y + 3) * w + s.x - 2 + i);
    out.push((s.y + 3) * w + s.x + 4);
    return out;
  };
  starts.forEach((_, p) => {
    for (const t of spawn(p)) if (t < 0 || t >= w * h || blocked[t]) problems.push(`P${p} starting unit tile ${t % w},${Math.floor(t / w)} is blocked`);
  });

  // Distances are measured from the hall's walls, because that is where a
  // villager's trips to a resource begin and end (the hall is the first drop-off).
  const doorstep = (p: number): number[] => {
    const s = starts[p];
    const out: number[] = [];
    for (let y = s.y - 3; y <= s.y + 2; y++) {
      for (let x = s.x - 3; x <= s.x + 2; x++) {
        const edge = x === s.x - 3 || x === s.x + 2 || y === s.y - 3 || y === s.y + 2;
        if (edge && inb(x, y) && !blocked[y * w + x]) out.push(y * w + x);
      }
    }
    return out;
  };
  const fields = starts.map((_, p) => walkField(w, h, blocked, doorstep(p)));
  const clusters = findClusters(map);
  const cxm = w / 2;
  const cym = h / 2;

  // Reachability, measured from the first player's start.
  if (fields.length > 0) {
    const f0 = fields[0];
    starts.forEach((_, p) => {
      if (p > 0 && !spawn(p).some((t) => f0[t] < Infinity)) problems.push(`P${p} start is cut off from P0`);
    });
    waystones.forEach((ws, i) => {
      let ok = false;
      for (let y = ws.ty - 1; y <= ws.ty + 2 && !ok; y++) {
        for (let x = ws.tx - 1; x <= ws.tx + 2; x++) if (inb(x, y) && f0[y * w + x] < Infinity) { ok = true; break; }
      }
      if (!ok) problems.push(`waystone ${i} at ${ws.tx},${ws.ty} cannot be reached`);
    });
    for (const c of clusters) {
      if (!c.tiles.some((t) => reach(f0, w, h, t) < Infinity)) {
        const t = c.tiles[0];
        problems.push(`${kindName(c.kind)} cluster at ${t % w},${Math.floor(t / w)} cannot be reached`);
      }
    }
    gen.camps.forEach((c, i) => {
      if (!postTiles(c).every((t) => f0[t] < Infinity)) problems.push(`camp ${i} at ${c.x},${c.y} cannot be reached`);
    });
  }

  const players: PlayerReport[] = starts.map((s, p) => {
    const f = fields[p];
    const team = config.players[p]?.team ?? p;
    let room = 0;
    for (let y = s.y - 12; y < s.y + 12; y++) {
      for (let x = s.x - 12; x < s.x + 12; x++) {
        if (!inb(x, y)) continue;
        const dx = x + 0.5 - s.x;
        const dy = y + 0.5 - s.y;
        if (dx * dx + dy * dy <= 144 && !blocked[y * w + x]) room++;
      }
    }
    let wood = Infinity;
    let trees20 = 0;
    let trees32 = 0;
    for (let i = 0; i < w * h; i++) {
      if (resT[i] !== RT_TREE) continue;
      const d = reach(f, w, h, i);
      if (d < wood) wood = d;
      if (d <= 20) trees20++;
      if (d <= 32) trees32++;
    }
    const near = (kind: number) => clusters
      .filter((c) => c.kind === kind)
      .map((c) => ({ d: Math.min(...c.tiles.map((t) => reach(f, w, h, t))), n: c.tiles.length }))
      .filter((c) => c.d < Infinity)
      .sort((a, b) => a.d - b.d)
      .slice(0, 2);
    const berry = near(RT_BERRY);
    const gold = near(RT_GOLD);
    const stone = near(RT_STONE);
    let enemy = Infinity;
    starts.forEach((o, q) => {
      if ((config.players[q]?.team ?? q) === team) return;
      // Stand next to the enemy hall.
      for (let y = o.y - 3; y <= o.y + 2; y++) {
        for (let x = o.x - 3; x <= o.x + 2; x++) if (inb(x, y) && f[y * w + x] < enemy) enemy = f[y * w + x];
      }
    });
    let waystone = Infinity;
    for (const ws of waystones) {
      for (let y = ws.ty - 1; y <= ws.ty + 2; y++) {
        for (let x = ws.tx - 1; x <= ws.tx + 2; x++) if (inb(x, y) && f[y * w + x] < waystone) waystone = f[y * w + x];
      }
    }
    let angle = (Math.atan2(s.y - cym, s.x - cxm) * 180) / Math.PI;
    if (angle < 0) angle += 360;
    // The player's own camp: how far the walk is from home, and from the nearest enemy's home.
    let camp = Infinity;
    let raid = Infinity;
    for (const c of gen.camps) {
      if (c.home !== p) continue;
      for (const t of postTiles(c)) {
        if (f[t] < camp) camp = f[t];
        starts.forEach((_, q) => {
          if ((config.players[q]?.team ?? q) !== team && fields[q][t] < raid) raid = fields[q][t];
        });
      }
    }
    return {
      id: p, team, angle, room, wood, trees20, trees32,
      berry: berry.map((c) => c.d), gold: gold.map((c) => c.d), stone: stone.map((c) => c.d),
      berryN: berry.map((c) => c.n), goldN: gold.map((c) => c.n), stoneN: stone.map((c) => c.n),
      enemy, waystone, seal: sealCost(w, h, blocked, s.x, s.y, campGround), camp, raid,
    };
  });
  return { size: w, problems, players, waystones: waystones.length, open: open / (w * h), camps: gen.camps.length };
}

function kindName(kind: number): string {
  return kind === RT_BERRY ? 'berry' : kind === RT_GOLD ? 'gold' : kind === RT_STONE ? 'stone' : kind === RT_TREE ? 'tree' : `kind ${kind}`;
}

/** Largest minus smallest of a per-player figure. */
export function spread(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.max(...values) - Math.min(...values);
}

/**
 * Seating check for team games. Returns a description of what is wrong, or
 * '' when every team sits on one unbroken arc of the ring.
 */
export function seatingFault(report: MapReport): string {
  const seats = report.players.slice().sort((a, b) => a.angle - b.angle);
  const n = seats.length;
  if (n < 3) return '';
  // Walking round the ring, the team must change exactly once per team (or never, with a single team).
  let changes = 0;
  for (let k = 0; k < n; k++) if (seats[k].team !== seats[(k + 1) % n].team) changes++;
  const teams = new Set(seats.map((s) => s.team)).size;
  const want = teams === 1 ? 0 : teams;
  return changes === want ? '' : `teams are split around the ring: ${seats.map((s) => s.team).join(' ')}`;
}

export function formatReport(report: MapReport): string {
  const f = (v: number) => (v === Infinity ? '  inf' : v.toFixed(1).padStart(5));
  const two = (a: number[]) => `${f(a[0] ?? Infinity)} ${f(a[1] ?? Infinity)}`;
  const camps = report.camps > 0;
  const lines = [
    `size ${report.size}, ${report.waystones} waystones, ${camps ? `${report.camps} guarded camps, ` : ''}${(report.open * 100).toFixed(0)}% walkable`,
    ` P team angle room  wood t<=20 t<=32   berries       gold         stone      enemy waystone seal${camps ? '   camp  raid' : ''}`,
  ];
  for (const p of report.players) {
    lines.push(
      `${String(p.id).padStart(2)} ${String(p.team).padStart(4)} ${p.angle.toFixed(0).padStart(5)} ${String(p.room).padStart(4)} ${f(p.wood)} ${String(p.trees20).padStart(5)} ${String(p.trees32).padStart(5)}  ${two(p.berry)}  ${two(p.gold)}  ${two(p.stone)}  ${f(p.enemy)}    ${f(p.waystone)} ${(p.seal >= SEAL_CAP ? 'open' : String(p.seal)).padStart(4)}` +
      (camps ? `  ${f(p.camp)} ${f(p.raid)}` : ''),
    );
  }
  const col = (get: (p: PlayerReport) => number) => spread(report.players.map(get)).toFixed(1);
  lines.push(
    `spread: room ${col((p) => p.room)}, wood ${col((p) => p.wood)}, berries ${col((p) => p.berry[0] ?? 0)}/${col((p) => p.berry[1] ?? 0)}, ` +
    `gold ${col((p) => p.gold[0] ?? 0)}/${col((p) => p.gold[1] ?? 0)}, stone ${col((p) => p.stone[0] ?? 0)}/${col((p) => p.stone[1] ?? 0)}` +
    (camps ? `, camp ${col((p) => p.camp)}` : ''),
  );
  if (report.problems.length) lines.push(`PROBLEMS (${report.problems.length}):`, ...report.problems.slice(0, 12).map((p) => `  ${p}`));
  else lines.push('no structural problems');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

export interface Picture { width: number; height: number; rgb: Uint8Array }

const TEAM_RGB = [
  [52, 120, 246], [226, 60, 60], [240, 200, 40], [150, 80, 220], [40, 190, 190], [240, 140, 40], [240, 110, 190], [230, 230, 230],
];

// 3x5 digits, one string of 15 cells per digit, row by row.
const DIGITS = [
  '111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001',
  '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111',
];

export function drawMap(config: GameConfig, gen: GeneratedMap, scale = 4): Picture {
  const { map, waystones } = gen;
  const { w, h, terrain, resT, starts } = map;
  const width = w * scale;
  const height = h * scale;
  const rgb = new Uint8Array(width * height * 3);
  const px = (x: number, y: number, c: number[]) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const o = (y * width + x) * 3;
    rgb[o] = c[0]; rgb[o + 1] = c[1]; rgb[o + 2] = c[2];
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, c: number[]) => {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px(x, y, c);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const t = terrain[i];
      const shade = ((x * 7 + y * 13) % 5) - 2;
      let c = t === T_WATER ? [58, 110, 190] : t === T_SAND ? [214, 200, 150] : t === T_DIRT ? [150, 126, 84] : [112 + shade, 168 + shade, 78];
      const r = resT[i];
      if (r === RT_TREE) c = [28 + shade * 2, 84 + shade * 3, 40];
      else if (r === RT_BERRY) c = [214, 52, 96];
      else if (r === RT_GOLD) c = [250, 208, 44];
      else if (r === RT_STONE) c = [150, 152, 160];
      rect(x * scale, y * scale, (x + 1) * scale, (y + 1) * scale, c);
    }
  }
  for (const ws of waystones) {
    rect((ws.tx - 0.5) * scale, (ws.ty - 0.5) * scale, (ws.tx + 2.5) * scale, (ws.ty + 2.5) * scale, [150, 60, 210]);
    rect(ws.tx * scale, ws.ty * scale, (ws.tx + 2) * scale, (ws.ty + 2) * scale, [250, 250, 250]);
  }
  if (gen.lair) {
    for (const st of gen.lair.stones) rect(st.tx * scale, st.ty * scale, (st.tx + 1) * scale, (st.ty + 1) * scale, [20, 20, 20]);
    rect((gen.lair.hx - 1) * scale, (gen.lair.hy - 1) * scale, (gen.lair.hx + 1) * scale, (gen.lair.hy + 1) * scale, [200, 40, 40]);
  }
  for (const c of gen.camps) {
    for (const st of c.stones) rect(st.tx * scale, st.ty * scale, (st.tx + 1) * scale, (st.ty + 1) * scale, [20, 20, 20]);
    rect((c.x - 1) * scale, (c.y - 1) * scale, (c.x + 1) * scale, (c.y + 1) * scale, [236, 128, 36]);
    for (let j = 0; j + 1 < c.posts.length; j += 2) {
      rect((c.posts[j] - 0.35) * scale, (c.posts[j + 1] - 0.35) * scale, (c.posts[j] + 0.35) * scale, (c.posts[j + 1] + 0.35) * scale, [200, 40, 40]);
    }
  }
  starts.forEach((s, p) => {
    const team = config.players[p]?.team ?? p;
    const c = TEAM_RGB[team % TEAM_RGB.length];
    rect((s.x - 2.6) * scale, (s.y - 2.6) * scale, (s.x + 2.6) * scale, (s.y + 2.6) * scale, [20, 20, 20]);
    rect((s.x - 2) * scale, (s.y - 2) * scale, (s.x + 2) * scale, (s.y + 2) * scale, c);
    // Player number, to the right of the hall.
    const k = Math.max(1, Math.round(scale / 2));
    const label = String(p + 1);
    for (let ch = 0; ch < label.length; ch++) {
      const glyph = DIGITS[label.charCodeAt(ch) - 48];
      const ox = Math.round((s.x + 3.2) * scale) + ch * 4 * k;
      const oy = Math.round((s.y - 1.5) * scale);
      rect(ox - k, oy - k, ox + 4 * k, oy + 6 * k, [20, 20, 20]);
      for (let gy = 0; gy < 5; gy++) {
        for (let gx = 0; gx < 3; gx++) {
          if (glyph[gy * 3 + gx] === '1') rect(ox + gx * k, oy + gy * k, ox + (gx + 1) * k, oy + (gy + 1) * k, [255, 255, 255]);
        }
      }
    }
  });
  return { width, height, rgb };
}

/** Several pictures in a grid, with a dark gutter. */
export function sheet(pics: Picture[], cols: number): Picture {
  const gap = 6;
  const cw = Math.max(...pics.map((p) => p.width));
  const chh = Math.max(...pics.map((p) => p.height));
  const rows = Math.ceil(pics.length / cols);
  const width = cols * cw + (cols + 1) * gap;
  const height = rows * chh + (rows + 1) * gap;
  const rgb = new Uint8Array(width * height * 3).fill(24);
  pics.forEach((p, i) => {
    const ox = gap + (i % cols) * (cw + gap);
    const oy = gap + Math.floor(i / cols) * (chh + gap);
    for (let y = 0; y < p.height; y++) {
      rgb.set(p.rgb.subarray(y * p.width * 3, (y + 1) * p.width * 3), ((oy + y) * width + ox) * 3);
    }
  });
  return { width, height, rgb };
}

let crcTable: Uint32Array | null = null;
function crc32(buf: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Encode an RGB picture as a PNG file (8-bit truecolour, no filtering). */
export function encodePng(pic: Picture): Buffer {
  const { width, height, rgb } = pic;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // bit depth
  head[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

function main(): void {
  const positional: string[] = [];
  const opts: Record<string, string> = {};
  for (const a of process.argv.slice(2)) {
    const eq = a.indexOf('=');
    if (eq > 0) opts[a.slice(0, eq)] = a.slice(eq + 1);
    else positional.push(a);
  }
  const typeArg = positional[0] ?? 'steppe';
  const teamSpec = positional[3] ?? 'ffa';
  const players = teamSpec === 'ffa' ? Number(positional[1] ?? 8) : teamsFromSpec(teamSpec, 0).length;
  const seeds = opts.seeds ? opts.seeds.split(',').map(Number) : [Number(positional[2] ?? 7)];
  const out = positional[4] ?? 'map.png';
  const scale = Number(opts.scale ?? 4);
  const types = typeArg === 'all' ? Object.keys(MAP_TYPES) : [typeArg];
  const pics: Picture[] = [];
  for (const type of types) {
    if (!Object.hasOwn(MAP_TYPES, type)) {
      console.error(`unknown map type "${type}". Known: ${Object.keys(MAP_TYPES).join(', ')}, all`);
      process.exit(1);
    }
    for (const seed of seeds) {
      const cfg = mapConfig(type, teamsFromSpec(teamSpec, players), seed, Number(opts.size ?? 0), opts.wilds !== '0', opts.camps !== '0');
      const t0 = performance.now();
      const gen = generateMap(cfg);
      const ms = performance.now() - t0;
      pics.push(drawMap(cfg, gen, scale));
      console.log(`${MAP_TYPES[type].name} (${type}), ${players} players (${teamSpec}), seed ${seed}: generated in ${ms.toFixed(1)} ms`);
      if (opts.stats !== '0') console.log(formatReport(analyzeMap(cfg, gen)));
    }
  }
  const pic = pics.length === 1 ? pics[0] : sheet(pics, Number(opts.cols ?? Math.min(3, pics.length)));
  writeFileSync(out, encodePng(pic));
  console.log(`wrote ${out} (${pic.width}x${pic.height})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
