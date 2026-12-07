// Simulation state types and low-level helpers.
//
// GameState is plain JSON-serialisable data (plus a few typed arrays that
// serialize.ts encodes). Everything derived from it lives in `state.rt`
// (the Runtime), which is rebuilt from scratch after loading a snapshot and
// must therefore never hold information that cannot be recomputed from the
// plain state. See docs/ARCHITECTURE.md.

import {
  B_BUILDING, B_RES, B_TERRAIN, K_BUILDING, K_UNIT, NEUTRAL, RT_NONE, T_ROCK, T_VOID, T_WATER,
} from './constants';
import { BUILDINGS, computePlayerStats, PlayerStats, Stats, UNITS, VET_KILLS } from './defs';
import { Pathfinder } from './path';

export interface PlayerSetup {
  name: string;
  team: number;
  color: number;
  faction: string;
  /** 0 = human, 1 = easy bot, 2 = medium bot, 3 = hard bot, 4 = brutal bot. */
  ai: number;
}

export interface GameConfig {
  seed: number;
  /** Map generator key, see mapgen.ts MAP_TYPES. */
  mapType: string;
  /** Tiles per side; 0 = pick automatically from player count. */
  mapSize: number;
  players: PlayerSetup[];
  /** 0 low, 1 standard, 2 high. */
  startRes: number;
  popCap: number;
  /** Reveal the whole map (no fog) for everyone. */
  reveal: boolean;
}

export interface GameMap {
  w: number;
  h: number;
  type: string;
  biome: string;
  terrain: Uint8Array;
  /** Resource node kind per tile (RT_*). */
  resT: Uint8Array;
  /** Remaining amount per tile. */
  resA: Uint16Array;
  /** Start positions (tile coords), index = player id. */
  starts: { x: number; y: number }[];
}

export interface PlayerScore {
  kills: number;
  lost: number;
  razed: number;
  built: number;
  trained: number;
  gathered: number[];
}

export interface Player {
  id: number;
  name: string;
  team: number;
  color: number;
  faction: string;
  ai: number;
  res: number[];
  pop: number;
  popCap: number;
  age: number;
  techs: Record<string, boolean>;
  /** Techs currently in a research queue (so they cannot be queued twice). */
  researching: Record<string, boolean>;
  defeated: boolean;
  /** Bot memory (plain data), see ai.ts. */
  aiState: any;
  score: PlayerScore;
}

export type Order =
  | { t: 'move'; x: number; y: number; am?: boolean }
  | { t: 'attack'; id: number; auto?: boolean }
  | { t: 'gather'; tile: number; res: number }
  | { t: 'farm'; id: number }
  | { t: 'build'; id: number }
  /**
   * Attack-move to (x,y), then back to (bx,by), and so on until another order
   * replaces this one. (bx,by) is where the unit stood when the order began;
   * bx < 0 until then.
   */
  | { t: 'patrol'; x: number; y: number; bx: number; by: number };

/**
 * Stances: how far a military unit goes after enemies it picks itself (idle,
 * on an attack-move, on patrol). An order from the player always wins.
 * Aggressive is the default: chase whatever comes into sight.
 */
export const STANCE_AGGRESSIVE = 0;
/** Fight what can be fought without going far from the guarded point, then walk back to it. */
export const STANCE_DEFENSIVE = 1;
/** Hold position: hit what comes within reach or range, never take a step after anything. */
export const STANCE_HOLD = 2;

export interface ProdItem {
  /** Unit key being trained, or */
  u?: string;
  /** tech key being researched. */
  tech?: string;
  /** Progress in seconds. */
  p: number;
}

/**
 * One entity: a unit or a building. Both kinds share one shape (unused
 * fields stay at their defaults) so the JIT sees a single hidden class.
 */
export interface Entity {
  id: number;
  k: number; // K_UNIT | K_BUILDING
  type: string;
  owner: number;
  x: number;
  y: number;
  /** Position at the previous tick, for render interpolation. */
  px: number;
  py: number;
  /**
   * Units: net displacement during the previous tick (own step plus the
   * separation shove). Used for stuck detection and for leading shots.
   */
  vx: number;
  vy: number;
  hp: number;
  dead: boolean;
  /** Tick of the last "under attack" event for this entity (throttle). */
  hitT: number;

  // ---- unit ----
  /** Facing (unit vector). */
  dx: number;
  dy: number;
  order: Order | null;
  queue: Order[];
  /** Waypoints as flat [x0,y0,x1,y1,...], or null. */
  path: number[] | null;
  /** Index of the next waypoint in path. */
  pi: number;
  /** Waiting for pathfinding budget. */
  pw: boolean;
  /** Tick at which the unit started waiting (the queue is served oldest first). */
  pwT: number;
  /** Tile index the current chase path was aimed at. */
  goalT: number;
  /** Ticks until the unit/building may attack again. */
  cd: number;
  /** Windup ticks remaining (>0 while mid-swing / drawing the bow). */
  wind: number;
  carry: number;
  carryT: number;
  /** Fractional gather accumulator. */
  gacc: number;
  /** Order phase (meaning depends on the order). */
  ph: number;
  /** Drop site id chosen for the current return trip. */
  drop: number;
  /** Activity, for animation (ACT_*). */
  act: number;
  kills: number;
  rank: number;
  /** Consecutive ticks without progress. */
  stuck: number;
  /** Failed path attempts for the current order. */
  fail: number;
  /** Next tick at which an idle unit scans for enemies. */
  scan: number;
  /** Where an auto-acquired chase started (leash). */
  ox: number;
  oy: number;
  /** STANCE_*. Villagers have none (it stays 0 and is never read). */
  stance: number;
  /**
   * Defensive stance: the point the unit's leash is measured from and that it
   * walks back to after a fight of its own choosing: where it came to rest
   * after the player's last order, or where it left its route (an attack-move
   * or a patrol) for an enemy. gx < 0 = none. While it is set, what the unit
   * is doing (a chase, the walk back) is its own doing, not an order.
   */
  gx: number;
  gy: number;

  // ---- building ----
  tx: number;
  ty: number;
  size: number;
  built: boolean;
  /**
   * The footprint blocks movement. Stored (not derived) so the blocking grid
   * can always be rebuilt from the plain state alone.
   */
  solid: boolean;
  /** Construction progress in seconds of work. */
  bp: number;
  q: ProdItem[];
  /** Rally point; rx < 0 = none. */
  rx: number;
  ry: number;
  /** Rally resource tile (-1 none) and rally target entity (0 none). */
  rTile: number;
  rId: number;
  /** Builders working this tick / previous tick. */
  nb: number;
  nbp: number;
  /** Farm: id of the villager working it. */
  wk: number;
  /** Production is blocked by the population cap. */
  stall: boolean;
  /** Current target id (towers; units use order). */
  tgt: number;
  /** Waystone capture level 0..100 and the player capturing. */
  cap: number;
  capBy: number;
}

export interface Projectile {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  /** Elapsed / total ticks. */
  t: number;
  dur: number;
  owner: number;
  srcId: number;
  srcType: string;
  /** Extra attack from veterancy at the time of firing. */
  extra: number;
  targetId: number;
  splash: number;
}

export type SimEvent =
  | { t: 'death'; id: number; k: number; type: string; owner: number; x: number; y: number; by: number }
  | { t: 'built'; id: number; owner: number; type: string }
  | { t: 'trained'; id: number; owner: number; type: string }
  | { t: 'tech'; owner: number; key: string }
  | { t: 'age'; owner: number; age: number }
  | { t: 'attacked'; id: number; owner: number; x: number; y: number; k: number }
  | { t: 'res'; tile: number }
  | { t: 'fire'; x: number; y: number; type: string }
  | { t: 'impact'; x: number; y: number; splash: number }
  | { t: 'strike'; x: number; y: number; type: string }
  | { t: 'defeat'; player: number }
  | { t: 'win'; team: number }
  | { t: 'waystone'; id: number; owner: number; prev: number }
  | { t: 'rank'; id: number; owner: number; rank: number }
  | { t: 'note'; player: number; msg: string };

export interface Runtime {
  byId: Map<number, Entity>;
  /** Blocking bits per tile (B_*). Derived from terrain + resources + buildings. */
  block: Uint8Array;
  /** Building id occupying each tile (0 = none). Includes walkable buildings. */
  bgrid: Int32Array;
  /** Connected-region id of each free tile (0 for blocked). */
  regions: Int32Array;
  regionsDirty: boolean;
  pf: Pathfinder;
  /** Spatial hash of entities, cell = CELL x CELL tiles. Rebuilt every tick. */
  cells: Entity[][];
  cw: number;
  ch: number;
  stats: PlayerStats[];
  neutralStats: PlayerStats;
  /** A* node budget left this tick. */
  pathBudget: number;
  /** Team of each player id. */
  teams: number[];
  anyDead: boolean;
  sepX: Float64Array;
  sepY: Float64Array;
  /** Players defeated during the current tick (the winner is decided once, at the end of step). */
  defeats: number;
  /** Searches made this tick that other units heading the same way may reuse (see move.ts). */
  shared: SharedPath[];
  /**
   * Diagnostics only (never read by game logic): exceptions swallowed while
   * applying a command or running a bot, and the last one's message.
   */
  errors: number;
  lastError: string;
}

/** A path found this tick, kept so nearby units with the same destination can follow it. */
export interface SharedPath {
  /** Start tile of the search. */
  si: number;
  /** Goal tile (point searches), or -1. */
  gi: number;
  /** Goal rectangle (rect searches), or rx0 = -1. */
  rx0: number;
  ry0: number;
  rx1: number;
  ry1: number;
  /** Tile indices from the first step to the goal. */
  tiles: number[];
}

export interface GameState {
  tick: number;
  seed: number;
  nextId: number;
  config: GameConfig;
  map: GameMap;
  players: Player[];
  ents: Entity[];
  projs: Projectile[];
  /** Events produced by the last step (cleared at the start of each step). */
  events: SimEvent[];
  /** Winning team, or -1 while the game is running. */
  winner: number;
  rt: Runtime;
}

export const CELL = 2;

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

export function initRuntime(state: GameState): void {
  const { w, h } = state.map;
  const cw = Math.ceil(w / CELL);
  const ch = Math.ceil(h / CELL);
  const cells: Entity[][] = new Array(cw * ch);
  for (let i = 0; i < cells.length; i++) cells[i] = [];
  const rt: Runtime = {
    byId: new Map(),
    block: new Uint8Array(w * h),
    bgrid: new Int32Array(w * h),
    regions: new Int32Array(w * h),
    regionsDirty: true,
    pf: new Pathfinder(w, h),
    cells,
    cw,
    ch,
    stats: [],
    neutralStats: computePlayerStats('', 0, {}),
    pathBudget: 0,
    teams: state.players.map((p) => p.team),
    anyDead: false,
    sepX: new Float64Array(0),
    sepY: new Float64Array(0),
    defeats: 0,
    shared: [],
    errors: 0,
    lastError: '',
  };
  state.rt = rt;
  for (const p of state.players) rt.stats[p.id] = computePlayerStats(p.faction, p.age, p.techs);
  for (const e of state.ents) rt.byId.set(e.id, e);
  rebuildBlock(state);
}

export function refreshStats(state: GameState, pid: number): void {
  const p = state.players[pid];
  state.rt.stats[pid] = computePlayerStats(p.faction, p.age, p.techs);
}

export function terrainBlocks(t: number): boolean {
  return t === T_WATER || t === T_ROCK || t === T_VOID;
}

/** Recompute the blocking grid and building grid from the plain state. */
export function rebuildBlock(state: GameState): void {
  const { map, rt } = state;
  const n = map.w * map.h;
  for (let i = 0; i < n; i++) {
    let b = 0;
    if (terrainBlocks(map.terrain[i])) b |= B_TERRAIN;
    if (map.resT[i] !== RT_NONE) b |= B_RES;
    rt.block[i] = b;
    rt.bgrid[i] = 0;
  }
  for (const e of state.ents) if (e.k === K_BUILDING && !e.dead) setBuildingTiles(state, e, true);
  rt.regionsDirty = true;
}

export function setBuildingTiles(state: GameState, b: Entity, on: boolean): void {
  const { map, rt } = state;
  const walkable = !b.solid;
  for (let y = b.ty; y < b.ty + b.size; y++) {
    for (let x = b.tx; x < b.tx + b.size; x++) {
      const i = y * map.w + x;
      rt.bgrid[i] = on ? b.id : 0;
      if (!walkable) {
        if (on) rt.block[i] |= B_BUILDING;
        else rt.block[i] &= ~B_BUILDING;
      }
    }
  }
  if (!walkable) {
    rt.regionsDirty = true;
    // Paths remembered this tick were found on the old grid.
    if (rt.shared.length > 0) rt.shared.length = 0;
  }
}

/** Flood-fill connected regions of free tiles (4-connectivity). */
export function ensureRegions(state: GameState): Int32Array {
  const rt = state.rt;
  if (!rt.regionsDirty) return rt.regions;
  const { w, h } = state.map;
  const reg = rt.regions;
  const block = rt.block;
  reg.fill(0);
  const stack = new Int32Array(w * h);
  let next = 1;
  for (let i = 0; i < w * h; i++) {
    if (block[i] !== 0 || reg[i] !== 0) continue;
    const id = next++;
    let sp = 0;
    stack[sp++] = i;
    reg[i] = id;
    while (sp > 0) {
      const c = stack[--sp];
      const cx = c % w;
      if (cx > 0 && block[c - 1] === 0 && reg[c - 1] === 0) { reg[c - 1] = id; stack[sp++] = c - 1; }
      if (cx < w - 1 && block[c + 1] === 0 && reg[c + 1] === 0) { reg[c + 1] = id; stack[sp++] = c + 1; }
      if (c >= w && block[c - w] === 0 && reg[c - w] === 0) { reg[c - w] = id; stack[sp++] = c - w; }
      if (c < w * (h - 1) && block[c + w] === 0 && reg[c + w] === 0) { reg[c + w] = id; stack[sp++] = c + w; }
    }
  }
  rt.regionsDirty = false;
  return reg;
}

export function inMap(state: GameState, tx: number, ty: number): boolean {
  return tx >= 0 && ty >= 0 && tx < state.map.w && ty < state.map.h;
}

export function blockedAt(state: GameState, x: number, y: number): boolean {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= state.map.w || ty >= state.map.h) return true;
  return state.rt.block[ty * state.map.w + tx] !== 0;
}

/**
 * Nearest free tile to (tx,ty), searching outward in square rings.
 * If `region` > 0 the tile must belong to that region. Returns tile index or -1.
 */
export function nearestFreeTile(state: GameState, tx: number, ty: number, maxR: number, region = 0): number {
  const { w, h } = state.map;
  const block = state.rt.block;
  const reg = region > 0 ? ensureRegions(state) : null;
  let best = -1;
  let bestD = 1e18;
  for (let r = 0; r <= maxR; r++) {
    for (let dy = -r; dy <= r; dy++) {
      const y = ty + dy;
      if (y < 0 || y >= h) continue;
      const edge = dy === -r || dy === r;
      const step = edge ? 1 : 2 * r;
      for (let dx = -r; dx <= r; dx += step === 0 ? 1 : step) {
        const x = tx + dx;
        if (x < 0 || x >= w) continue;
        const i = y * w + x;
        if (block[i] !== 0) continue;
        if (reg && reg[i] !== region) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    // A hit in ring r can only be beaten by a hit in rings up to r*1.42.
    if (best >= 0 && r * r >= bestD) return best;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

function blankEntity(id: number, k: number, type: string, owner: number, x: number, y: number): Entity {
  return {
    id, k, type, owner, x, y, px: x, py: y, vx: 0, vy: 0, hp: 1, dead: false, hitT: -1000,
    dx: 0, dy: 1, order: null, queue: [], path: null, pi: 0, pw: false, pwT: 0, goalT: -1, cd: 0, wind: 0,
    carry: 0, carryT: 0, gacc: 0, ph: 0, drop: 0, act: 0, kills: 0, rank: 0, stuck: 0, fail: 0, scan: 0, ox: 0, oy: 0,
    stance: 0, gx: -1, gy: -1,
    tx: 0, ty: 0, size: 0, built: false, solid: false, bp: 0, q: [], rx: -1, ry: -1, rTile: -1, rId: 0, nb: 0, nbp: 0,
    wk: 0,
    stall: false, tgt: 0, cap: 0, capBy: -1,
  };
}

export function statsOf(state: GameState, e: Entity): Stats {
  const ps = e.owner >= 0 ? state.rt.stats[e.owner] : state.rt.neutralStats;
  return ps.types[e.type];
}

export function maxHpOf(state: GameState, e: Entity): number {
  const s = statsOf(state, e);
  return e.k === K_UNIT && e.rank > 0 ? Math.round(s.hp * (1 + 0.08 * e.rank)) : s.hp;
}

export function spawnUnit(state: GameState, type: string, owner: number, x: number, y: number): Entity {
  const e = blankEntity(state.nextId++, K_UNIT, type, owner, x, y);
  e.hp = statsOf(state, e).hp;
  e.scan = state.tick + (e.id % 5);
  state.ents.push(e);
  state.rt.byId.set(e.id, e);
  if (owner >= 0) state.players[owner].pop += UNITS[type].pop;
  return e;
}

export function spawnBuilding(state: GameState, type: string, owner: number, tx: number, ty: number, built: boolean): Entity {
  const def = BUILDINGS[type];
  const e = blankEntity(state.nextId++, K_BUILDING, type, owner, tx + def.size / 2, ty + def.size / 2);
  e.tx = tx;
  e.ty = ty;
  e.size = def.size;
  e.built = built;
  // A foundation does not block until a good part of the work is done (see solidify()).
  e.solid = built && !def.walkable;
  e.hp = built ? statsOf(state, e).hp : 1;
  if (built) e.bp = def.time;
  state.ents.push(e);
  state.rt.byId.set(e.id, e);
  setBuildingTiles(state, e, true);
  if (built && owner >= 0) state.players[owner].popCap += def.pop;
  return e;
}

/**
 * Share of the construction work after which a foundation starts to block
 * movement. Until then units walk across it, so laying foundations (which is
 * instant and can be undone for a full refund) cannot be used as a wall.
 */
export const SOLID_AT = 0.3;

/**
 * Make a building's footprint block movement. Units standing in it step out
 * to the nearest free tile beside the building (in entity order, so every
 * peer moves them alike).
 */
export function solidify(state: GameState, b: Entity): void {
  if (b.solid || b.dead || BUILDINGS[b.type].walkable) return;
  b.solid = true;
  setBuildingTiles(state, b, true);
  const { w, h } = state.map;
  const block = state.rt.block;
  const x1 = b.tx + b.size;
  const y1 = b.ty + b.size;
  for (const u of state.ents) {
    if (u.k !== K_UNIT || u.dead) continue;
    if (u.x < b.tx || u.x >= x1 || u.y < b.ty || u.y >= y1) continue;
    // Nearest free tile on the ring around the footprint: getting there crosses nothing but the building itself.
    let best = -1;
    let bestD = 1e18;
    for (let ty = b.ty - 1; ty <= y1; ty++) {
      if (ty < 0 || ty >= h) continue;
      for (let tx = b.tx - 1; tx <= x1; tx++) {
        if (tx < 0 || tx >= w) continue;
        if (tx >= b.tx && tx < x1 && ty >= b.ty && ty < y1) continue;
        const i = ty * w + tx;
        if (block[i] !== 0) continue;
        const dx = tx + 0.5 - u.x;
        const dy = ty + 0.5 - u.y;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    if (best < 0) best = nearestFreeTile(state, Math.floor(u.x), Math.floor(u.y), 12); // walled in on every side
    if (best < 0) continue;
    const bx = best % w;
    u.x = bx + 0.5;
    u.y = (best - bx) / w + 0.5;
    // Being put aside is not movement: it must not read as speed next tick.
    u.px = u.x;
    u.py = u.y;
    u.path = null;
  }
}

export function teamOf(state: GameState, owner: number): number {
  return owner >= 0 ? state.rt.teams[owner] : -1;
}

export function areEnemies(state: GameState, a: number, b: number): boolean {
  if (a < 0 || b < 0 || a === b) return false;
  return state.rt.teams[a] !== state.rt.teams[b];
}

export function classesOfEntity(e: Entity): string[] {
  if (e.k === K_UNIT) return UNITS[e.type].classes;
  return BUILDING_CLASSES;
}
const BUILDING_CLASSES = ['building'];

/** Remove a resource node from a tile (depleted). */
export function removeResource(state: GameState, tile: number): void {
  state.map.resT[tile] = RT_NONE;
  state.map.resA[tile] = 0;
  state.rt.block[tile] &= ~B_RES;
  state.rt.regionsDirty = true;
  state.events.push({ t: 'res', tile });
}

export function canAfford(p: Player, cost: number[]): boolean {
  return p.res[0] >= cost[0] && p.res[1] >= cost[1] && p.res[2] >= cost[2] && p.res[3] >= cost[3];
}

export function pay(p: Player, cost: number[]): void {
  for (let i = 0; i < 4; i++) p.res[i] -= cost[i];
}

export function refund(p: Player, cost: number[]): void {
  for (let i = 0; i < 4; i++) p.res[i] += cost[i];
}

/** Veterancy: promote a unit when its kill count crosses a threshold. */
export function creditKill(state: GameState, killer: Entity): void {
  killer.kills++;
  if (killer.k !== K_UNIT) return;
  if (killer.rank < VET_KILLS.length && killer.kills >= VET_KILLS[killer.rank]) {
    const before = maxHpOf(state, killer);
    killer.rank++;
    const after = maxHpOf(state, killer);
    killer.hp = Math.min(after, killer.hp + (after - before) + Math.round(after * 0.2));
    state.events.push({ t: 'rank', id: killer.id, owner: killer.owner, rank: killer.rank });
  }
}

/** Can a building of `type` be placed with its top-left tile at (tx,ty)? */
export function canPlace(state: GameState, type: string, tx: number, ty: number): boolean {
  if (typeof type !== 'string' || !Object.hasOwn(BUILDINGS, type)) return false;
  const def = BUILDINGS[type];
  if (!def || !(def.size > 0)) return false;
  // Whole tiles only (this also rejects NaN and infinities).
  if (Math.floor(tx) !== tx || Math.floor(ty) !== ty) return false;
  const { w, h } = state.map;
  if (tx < 0 || ty < 0 || tx + def.size > w || ty + def.size > h) return false;
  const { block, bgrid } = state.rt;
  for (let y = ty; y < ty + def.size; y++) {
    for (let x = tx; x < tx + def.size; x++) {
      const i = y * w + x;
      if (block[i] !== 0 || bgrid[i] !== 0) return false;
    }
  }
  return true;
}

export function countBuildings(state: GameState, owner: number, type?: string): number {
  let n = 0;
  for (const e of state.ents) {
    if (e.k === K_BUILDING && e.owner === owner && !e.dead && (type ? e.type === type : e.type !== 'waystone')) n++;
  }
  return n;
}

export { K_UNIT, K_BUILDING, NEUTRAL };
