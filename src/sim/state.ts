// Simulation state types and low-level helpers.
//
// GameState is plain JSON-serialisable data (plus a few typed arrays that
// serialize.ts encodes). Everything derived from it lives in `state.rt`
// (the Runtime), which is rebuilt from scratch after loading a snapshot and
// must therefore never hold information that cannot be recomputed from the
// plain state. See docs/ARCHITECTURE.md.

import {
  B_BUILDING, B_RES, B_TERRAIN, BEAST_GROWTH, BEAST_SEAT, BEAST_TEAM, CAMP_R, K_BUILDING, K_UNIT, LAIR_R, NEUTRAL, RT_NONE, T_ROCK, T_VOID,
  T_WATER,
} from './constants';
import { BUILDINGS, computePlayerStats, factionCounts, heroFold, KEEPFALL_BOWS, KEEPFALL_RAZE, PlayerStats, Stats, UNITS, VET_KILLS } from './defs';
import { Pathfinder } from './path';

export interface PlayerSetup {
  name: string;
  team: number;
  color: number;
  faction: string;
  /** 0 = human, 1 = easy bot, 2 = medium bot, 3 = hard bot, 4 = brutal bot. */
  ai: number;
  /**
   * In a match with heroes: the class of this player's hero, a key of HEROES in defs.ts. Left out (or not a
   * class), the player is given one by seat. It means nothing in a match without heroes.
   */
  hero?: string;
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
  /** Concord: minutes a team must hold most waystones to win (see victory.ts). 0 = off. */
  concord: number;
  /** Sundown: the match ends after this many minutes and the best score wins (see victory.ts). 0 = no limit. */
  timeLimit: number;
  /** Game mode: a key of MODES in keepfall.ts ('standard' or 'keepfall'). */
  mode: string;
  /**
   * The wilds: the great beast in its lair at the middle of the map (wilds.ts). Off unless asked for, so a
   * config written before there were wilds means what it meant; the menus and the lobby ask for it. Keepfall
   * has none whatever this says.
   */
  wilds: boolean;
  /**
   * The guarded camps: a den with its guards for every player, at the same place relative to each base
   * (wilds.ts). Off unless asked for, like the wilds, and for the same reason; the menus and the lobby ask for
   * them. Keepfall has none whatever this says.
   */
  camps: boolean;
  /**
   * Heroes: every player has one hero, of the class in their PlayerSetup (heroes.ts). Off unless asked for,
   * and unlike the wilds and the camps the menus and the lobby do not ask for it by themselves: the default
   * match has no heroes. Keepfall has none whatever this says.
   */
  heroes: boolean;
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
  /** Bot level (1 to 4) of a seat a bot plays, 0 for a person. A regent's level while one holds the seat. */
  ai: number;
  /**
   * True while a regent holds the seat: a bot that plays for a person whose
   * connection dropped, until they return (the `regent` command, which only
   * the server issues). `ai` is then the regent's level.
   */
  regent: boolean;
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
  /** The player's hero, in a match with heroes (heroes.ts); null in every other match. */
  hero: HeroState | null;
}

/**
 * A player's hero: plain data, hashed and saved with the rest. The hero itself is a unit like any other
 * while it lives (`id`); this is what outlasts its falls.
 */
export interface HeroState {
  /** Its class: a key of HEROES in defs.ts, which is also the type of its unit. */
  cls: string;
  /** The entity id of the hero while it lives; 0 while it has fallen and is not back yet. */
  id: number;
  /** From 1 up, without end. */
  level: number;
  /** Experience gained so far (heroXpAt() in defs.ts has the levels). */
  xp: number;
  /** While it is fallen: the tick from which it comes back at its player's Great Hall. Else 0. */
  due: number;
  /** How often it has fallen. */
  falls: number;
}

export type Order =
  | { t: 'move'; x: number; y: number; am?: boolean }
  | { t: 'attack'; id: number; auto?: boolean }
  | { t: 'gather'; tile: number; res: number }
  | { t: 'farm'; id: number }
  | { t: 'build'; id: number }
  /**
   * Walk to the building `id`, one of the unit's own player's, and shelter inside it (shelter.ts). While the
   * unit is inside this is still its order, and what it left to come here waits in its queue.
   */
  | { t: 'garrison'; id: number }
  /**
   * Patrol: attack-move along a route and back, until another order replaces
   * this one. (x,y) is the point the unit is walking to and (bx,by) the one it
   * came from; bx < 0 until the order has begun. `pts` is the route as x,y
   * pairs. Once the order has begun it is all of the route, beginning where
   * the unit stood, with `i` the place of (x,y) in it and `d` the way the unit
   * goes through it: 1 out, -1 back, 0 round and round (from the last point
   * on to the first). Before that, `pts` holds only the points after (x,y),
   * and is not there at all for a patrol to one point.
   */
  | { t: 'patrol'; x: number; y: number; bx: number; by: number; pts?: number[]; i?: number; d?: number };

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
  /**
   * What was paid for it, on a technology whose price follows the match (`TechDef.perVillager`: Spies). A
   * cancel gives back exactly this, whatever the price has become since. Absent on everything else.
   */
  paid?: number[];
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
  /**
   * STANCE_*. Villagers have none (it stays 0 and is never read). On a
   * building that makes soldiers it is the stance they step out with (the
   * `stance` command on the building, spawnAtBuilding()); on any other
   * building it stays 0.
   */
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
  /**
   * A villager's last work: the gather or farm order it had when that order ended or was taken from it.
   * It goes back to it when what it was called away for is done (backToWork() in units.ts). Kept only for
   * a villager whose player is a person, and null otherwise: a bot hands out work itself.
   */
  job: Extract<Order, { t: 'gather' | 'farm' }> | null;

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
  /**
   * The stockpile resource of the rally tile when the rally point was set there, -1 for none. The tile
   * forgets what it held once it is used up; with this a villager that steps out still knows what it was
   * sent for, and takes the next tile of the kind (spawnAtBuilding()).
   */
  rRes: number;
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
  /**
   * The units sheltering inside (a building with `shelter` in its BuildingDef; shelter.ts), in the order they
   * went in. A unit in here is off the map: it is in neither `state.ents` nor `rt.byId`, its `dead` is true so
   * that whatever still holds it in the tick it went in leaves it alone, and it keeps its id, its health and
   * its player's population room for when it comes out. Empty on everything else.
   */
  gar: Entity[];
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
  /** `by`: the owner of what killed it (-1: nobody's doing); `byType`: that unit's or building's type ('' for none). */
  | { t: 'death'; id: number; k: number; type: string; owner: number; x: number; y: number; by: number; byType: string }
  | { t: 'built'; id: number; owner: number; type: string }
  | { t: 'trained'; id: number; owner: number; type: string }
  | { t: 'tech'; owner: number; key: string }
  | { t: 'age'; owner: number; age: number }
  | { t: 'attacked'; id: number; owner: number; x: number; y: number; k: number }
  | { t: 'res'; tile: number }
  | { t: 'fire'; x: number; y: number; type: string }
  | { t: 'impact'; x: number; y: number; splash: number; type: string }
  | { t: 'strike'; x: number; y: number; type: string }
  | { t: 'defeat'; player: number }
  | { t: 'win'; team: number }
  | { t: 'waystone'; id: number; owner: number; prev: number }
  /** Concord countdown of `team`: it began, it was broken, or five minutes or one minute are left. */
  | { t: 'concord'; team: number; what: 'start' | 'reset' | 'five' | 'one' }
  /** The time limit is five minutes or one minute away. */
  | { t: 'sundown'; what: 'five' | 'one' }
  /**
   * Keepfall: `player` razed an enemy building of `type`, which is their `razes`-th; their faction needs
   * `need` for the first villagers, and `villagers` came for this one (0 while they are short of `need`).
   */
  | { t: 'raze'; player: number; type: string; razes: number; need: number; villagers: number }
  /** Tribute: `sent` of resource `res` left player `from`, `got` (less the fee) reached ally `to`. */
  | { t: 'tribute'; from: number; to: number; res: number; sent: number; got: number }
  | { t: 'rank'; id: number; owner: number; rank: number }
  /** A regent took over `player`'s seat (`on`), or handed it back to them. */
  | { t: 'regent'; player: number; on: boolean }
  /**
   * The great beast: it woke; `team` drew first blood on it while it was whole; left alone, it is whole again
   * and what each team did to it is forgotten; it was slain and `team` has the reward; it is back in its lair
   * and the boon of `team` (-1: nobody had it) is over. And two that are news for one team only, from its
   * bots (ai_beast.ts): the bots of `team` have called a hunt and are on their way to the lair ('hunt'), and
   * they have called it off ('off').
   */
  | { t: 'beast'; what: 'wake' | 'roused' | 'whole' | 'slain' | 'back' | 'hunt' | 'off'; team: number }
  /**
   * A guarded camp (`camp` is its index in state.camps): its last guard fell and `player` has its hoard (-1:
   * nobody has); or its guards are back and it can be cleared again.
   */
  | { t: 'camp'; what: 'cleared' | 'back'; camp: number; player: number }
  /**
   * The hero of `player`: it reached `level`; it fell (to a unit or building of player `by`, -1 for anything
   * else) and is gone for a while; or it is back at its player's Great Hall. `level` is its level then.
   */
  | { t: 'hero'; what: 'level' | 'fell' | 'back'; player: number; level: number; by: number }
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
  /**
   * Gates. `block` is the grid as someone with no gates of their own sees
   * it: every gate is shut. A team that owns a solid gate has its own copy
   * here (index = team id), kept equal to `block` except that the team's
   * gates are open; null while the team has never had one. Ask blockFor().
   */
  tblock: (Uint8Array | null)[];
  /** Connected regions of each team's own grid (see ensureRegions), made on demand. */
  tregions: (Int32Array | null)[];
  tregDirty: boolean[];
  /** Solid gates per team. A team keeps a grid of its own only while it has one, so the views depend on nothing but the plain state. */
  tgates: number[];
  /** Solid wall, palisade and gate segments on the map. While it is 0 nothing below changes how units pick targets. */
  walls: number;
  /**
   * Keepfall: how many soldiers of the kind their keeps muster each player has. Counted afresh at the start of
   * every tick, and one more for every soldier that steps out of a keep during it (keepfall.ts).
   */
  kfHave: number[];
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
  /** This match has heroes: some player has one. While it is false nothing of heroes.ts runs. */
  heroic: boolean;
  /**
   * The auras of the heroes that are alive, as they stand this tick: made afresh at the start of every tick
   * (updateHeroes() in heroes.ts) before anything reads them, so they depend on nothing but the plain state.
   */
  auras: Aura[];
  /**
   * Diagnostics only (never read by game logic): exceptions swallowed while
   * applying a command or running a bot, and the last one's message.
   */
  errors: number;
  lastError: string;
}

/** One hero's aura this tick: what the units of `team` within the circle get (HeroAura in defs.ts has the kinds). */
export interface Aura {
  /** AURA_MIGHT, AURA_WARD or AURA_MEND. */
  kind: number;
  team: number;
  x: number;
  y: number;
  /** The square of its reach. */
  r2: number;
  n: number;
}
/** An aura that adds damage to every hit of the units in it ... */
export const AURA_MIGHT = 0;
/** ... one that takes damage off every hit on them ... */
export const AURA_WARD = 1;
/** ... and one that mends them while they are out of a fight. */
export const AURA_MEND = 2;

/** A path found this tick, kept so nearby units with the same destination can follow it. */
export interface SharedPath {
  /** Team whose own grid the search used (it walks through that team's gates), or -1 for the common grid. */
  tv: number;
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

/**
 * The great beast and its lair (wilds.ts has the rules). Plain data, in every match: `on` says whether this
 * match has one, and everything else stays as noBeast() left it when it has not.
 */
export interface Beast {
  on: boolean;
  /** Centre of the lair: the ring of standing stones, LAIR_R round it. */
  x: number;
  y: number;
  /** Where the beast lies, and where it goes back to when it is left alone. */
  hx: number;
  hy: number;
  /** Entity id of the beast while there is one (asleep or awake); 0 while it is gone. */
  id: number;
  /** The tick at which it wakes (while `id` is set) or comes back (while it is gone); 0 once it is awake. */
  due: number;
  /** Tick of its last wound; 0 while it is whole. */
  hurt: number;
  /** Damage each team has done to it since it was last whole (index = team). */
  dmg: number[];
  /** The team that holds the boon of the last kill, until the beast is back (-1: nobody). */
  boon: number;
  /** How often it has been slain. */
  slain: number;
  /** The number of players in the largest team when the match began: the beast is as big as the teams are. */
  size: number;
}

/**
 * A guarded camp: a den, the ring of stones CAMP_R round it, and the guards that hold it (wilds.ts has the
 * rules). Plain data. A match has one for every player, or none.
 */
export interface Camp {
  /** The middle of the den, and of the camp's ground. */
  x: number;
  y: number;
  /** The player whose base the map generator laid it out for: everyone has one at the same place relative to home. */
  home: number;
  /** Where its guards stand, as x, y pairs: one pair for every guard of a full camp. */
  posts: number[];
  /** The entity ids of its guards, by post; 0 for one that has fallen, and all 0 while the camp is empty. */
  ids: number[];
  /** Tick of the last wound to one of its guards; 0 while every guard it has left is whole. */
  hurt: number;
  /** Damage each player has done to its guards since the camp was last at rest (index = player). */
  dmg: number[];
  /** The tick at which its guards are back, while it is empty; else 0. */
  due: number;
  /** How often it has been cleared, and the player who had its hoard the last time (-1: nobody yet, or nobody at all). */
  cleared: number;
  by: number;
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
  /**
   * Market prices: the gold one lot of each resource is worth, by resource
   * index (the gold entry is unused). One set for the whole match; see market.ts.
   */
  market: number[];
  /** Events produced by the last step (cleared at the start of each step). */
  events: SimEvent[];
  /** Winning team, or -1 while the game is running. */
  winner: number;
  /** How the match was won: WON_BY_* in victory.ts (0, conquest, while it runs). */
  wonBy: number;
  /** Concord countdown: the team that holds most waystones (-1 = nobody) and the tick since which it has. */
  concord: { team: number; since: number };
  /**
   * Keepfall: the enemy buildings each player has razed, plain stretches of wall aside (keepfall.ts): they
   * are what brings a player villagers. Empty in a standard match.
   */
  kfRazes: number[];
  /** The great beast (wilds.ts). */
  beast: Beast;
  /** The guarded camps (wilds.ts): empty in a match without them. */
  camps: Camp[];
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
    tblock: [],
    tregions: [],
    tregDirty: [],
    tgates: [],
    walls: 0,
    kfHave: [],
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
    heroic: false,
    auras: [],
    errors: 0,
    lastError: '',
  };
  state.rt = rt;
  for (const p of state.players) {
    rt.stats[p.id] = playerStats(state, p);
    if (p.hero) rt.heroic = true;
  }
  for (const e of state.ents) rt.byId.set(e.id, e);
  rebuildBlock(state);
}

/**
 * A player's stats: faction, age and technologies, and in a match with heroes the level of their hero. In a
 * mode where the factions' bonuses do not count (factionCounts(): Keepfall), everybody has the stats of no
 * faction.
 */
function playerStats(state: GameState, p: Player): PlayerStats {
  const ps = computePlayerStats(factionCounts(state.config.mode) ? p.faction : '', p.age, p.techs);
  if (p.hero) heroFold(ps, p.hero.cls, p.hero.level);
  // Keepfall: nothing a villager lays and nothing a building trains has a price (keepfall.ts).
  // And every soldier is of some use against a building (KEEPFALL_RAZE).
  if (state.config.mode === 'keepfall') {
    for (const k in ps.types) {
      const t = ps.types[k];
      t.cost = NO_PRICE;
      const u = UNITS[k];
      if (u && u.atk > 0 && !u.wild && !u.onlyBuildings && u.classes.indexOf('villager') < 0 && u.classes.indexOf('siege') < 0) {
        // (Not against a keep, which stays proof against soldiers and falls to rams: classesOfEntity().)
        t.bonus.building = (t.bonus.building ?? 0) + KEEPFALL_RAZE;
        t.bonus.keep = (t.bonus.keep ?? 0) - KEEPFALL_RAZE;
      }
      // And an archer has less of an edge on infantry (KEEPFALL_BOWS).
      if (k === 'archer' && t.bonus.infantry) t.bonus.infantry = Math.max(0, t.bonus.infantry - KEEPFALL_BOWS);
    }
  }
  return ps;
}

/** The price of everything in Keepfall. */
const NO_PRICE = [0, 0, 0, 0];

/**
 * How many people player `p` has room for now. In the standard game that is what their houses and halls
 * hold, up to the match's cap; in Keepfall, where nobody builds a house, it is the match's cap.
 */
export function popRoom(state: GameState, p: Player): number {
  return state.config.mode === 'keepfall' ? state.config.popCap : Math.min(p.popCap, state.config.popCap);
}

export function refreshStats(state: GameState, pid: number): void {
  state.rt.stats[pid] = playerStats(state, state.players[pid]);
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
  // The teams' own grids are made again as their gates are met, in entity order.
  rt.tblock.length = 0;
  rt.tregions.length = 0;
  rt.tregDirty.length = 0;
  rt.tgates.length = 0;
  rt.walls = 0;
  for (const e of state.ents) if (e.k === K_BUILDING && !e.dead) setBuildingTiles(state, e, true);
  regionsChanged(rt);
}

/** The blocking grid changed: every set of regions is stale. */
function regionsChanged(rt: Runtime): void {
  rt.regionsDirty = true;
  for (let t = 0; t < rt.tregDirty.length; t++) rt.tregDirty[t] = true;
}

/**
 * The blocking grid as team `team` sees it: its own gates are open, everyone
 * else's are shut. -1 (nobody's team) and teams without gates get the common grid.
 */
export function blockFor(state: GameState, team: number): Uint8Array {
  const v = team >= 0 ? state.rt.tblock[team] : null;
  return v ? v : state.rt.block;
}

/** The team to ask blockFor() and ensureRegions() about for entity `e`: its own if that has a grid of its own, else -1. */
export function viewTeam(state: GameState, owner: number): number {
  if (owner < 0) return -1;
  const team = state.rt.teams[owner];
  return state.rt.tblock[team] ? team : -1;
}

export function setBuildingTiles(state: GameState, b: Entity, on: boolean): void {
  const { map, rt } = state;
  const walkable = !b.solid;
  const def = BUILDINGS[b.type];
  // A solid gate stays open in the grid of its owner's team, which gets a grid of its own with its first gate.
  const gateTeam = !walkable && def.gate && b.owner >= 0 ? rt.teams[b.owner] : -1;
  if (gateTeam >= 0 && on && !rt.tblock[gateTeam]) {
    while (rt.tblock.length <= gateTeam) { rt.tblock.push(null); rt.tregions.push(null); rt.tregDirty.push(true); rt.tgates.push(0); }
    rt.tblock[gateTeam] = rt.block.slice();
  }
  let lastGate = false;
  if (!walkable && def.wall) {
    // Counted once per segment: this runs again for a segment that is already in the grid.
    const had = (rt.block[b.ty * map.w + b.tx] & B_BUILDING) !== 0 && rt.bgrid[b.ty * map.w + b.tx] === b.id;
    if (on && !had) {
      rt.walls++;
      if (gateTeam >= 0) rt.tgates[gateTeam]++;
    } else if (!on && had) {
      rt.walls--;
      if (gateTeam >= 0 && rt.tgates[gateTeam] > 0) lastGate = --rt.tgates[gateTeam] === 0;
    }
  }
  for (let y = b.ty; y < b.ty + b.size; y++) {
    for (let x = b.tx; x < b.tx + b.size; x++) {
      const i = y * map.w + x;
      rt.bgrid[i] = on ? b.id : 0;
      if (!walkable) {
        if (on) rt.block[i] |= B_BUILDING;
        else rt.block[i] &= ~B_BUILDING;
        for (let t = 0; t < rt.tblock.length; t++) {
          const v = rt.tblock[t];
          if (!v) continue;
          if (on && t !== gateTeam) v[i] |= B_BUILDING;
          else v[i] &= ~B_BUILDING;
        }
      }
    }
  }
  if (lastGate) {
    // The team's last gate is gone: its grid would be the common one from here on, so it goes back to
    // that (a peer that joins from a snapshot now never makes one, and both must share paths alike).
    rt.tblock[gateTeam] = null;
    rt.tregions[gateTeam] = null;
  }
  if (!walkable) {
    regionsChanged(rt);
    // Paths remembered this tick were found on the old grid.
    if (rt.shared.length > 0) rt.shared.length = 0;
  }
}

/**
 * Flood-fill connected regions of free tiles (4-connectivity). With `team`,
 * the regions of that team's own grid (through its gates) when it has one.
 * Region ids of two different grids must never be compared with each other.
 */
export function ensureRegions(state: GameState, team = -1): Int32Array {
  const rt = state.rt;
  const view = team >= 0 ? rt.tblock[team] : null;
  if (view) {
    let own = rt.tregions[team];
    if (!own) {
      own = new Int32Array(view.length);
      rt.tregions[team] = own;
      rt.tregDirty[team] = true;
    }
    if (rt.tregDirty[team]) {
      fillRegions(view, own, state.map.w, state.map.h);
      rt.tregDirty[team] = false;
    }
    return own;
  }
  if (!rt.regionsDirty) return rt.regions;
  fillRegions(rt.block, rt.regions, state.map.w, state.map.h);
  rt.regionsDirty = false;
  return rt.regions;
}

function fillRegions(block: Uint8Array, reg: Int32Array, w: number, h: number): void {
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
}

export function inMap(state: GameState, tx: number, ty: number): boolean {
  return tx >= 0 && ty >= 0 && tx < state.map.w && ty < state.map.h;
}

/** Is the tile under (x,y) blocked? With `team`, as that team sees it (its own gates are open). */
export function blockedAt(state: GameState, x: number, y: number, team = -1): boolean {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= state.map.w || ty >= state.map.h) return true;
  const v = team >= 0 ? state.rt.tblock[team] : null;
  return (v ? v : state.rt.block)[ty * state.map.w + tx] !== 0;
}

/**
 * Nearest free tile to (tx,ty), searching outward in square rings.
 * If `region` > 0 the tile must belong to that region. With `team`, free and
 * regions are as that team sees them (and `region` must come from
 * ensureRegions(state, team)). Returns tile index or -1.
 */
export function nearestFreeTile(state: GameState, tx: number, ty: number, maxR: number, region = 0, team = -1): number {
  const { w, h } = state.map;
  const block = blockFor(state, team);
  const reg = region > 0 ? ensureRegions(state, team) : null;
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
    job: null,
    rRes: -1,
    tx: 0, ty: 0, size: 0, built: false, solid: false, bp: 0, q: [], rx: -1, ry: -1, rTile: -1, rId: 0, nb: 0, nbp: 0,
    wk: 0,
    stall: false, tgt: 0, cap: 0, capBy: -1, gar: [],
  };
}

export function statsOf(state: GameState, e: Entity): Stats {
  const ps = e.owner >= 0 ? state.rt.stats[e.owner] : state.rt.neutralStats;
  return ps.types[e.type];
}

/**
 * The great beast's health when it is whole. `base` is its health in UNITS, which is that of the first beast
 * of a match of teams of BEAST_TEAM; `size` is the largest team of this match, and `slain` is how often the
 * beast has fallen. Both parts are fixed and known to everyone: a beast is as big as the teams that can come
 * for it, and every time it returns it is BEAST_GROWTH of its first health tougher.
 */
export function beastHealth(base: number, size: number, slain: number): number {
  return Math.round(base * (1 + BEAST_SEAT * (size - BEAST_TEAM)) * (1 + BEAST_GROWTH * slain));
}

export function maxHpOf(state: GameState, e: Entity): number {
  const s = statsOf(state, e);
  // The great beast: as big as the match's teams, and tougher every time it has been slain (wilds.ts).
  if (e.id === state.beast.id) return beastHealth(s.hp, state.beast.size, state.beast.slain);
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
  const openTo = BUILDINGS[b.type].gate && b.owner >= 0 ? state.rt.teams[b.owner] : -1;
  for (const u of state.ents) {
    if (u.k !== K_UNIT || u.dead) continue;
    if (u.x < b.tx || u.x >= x1 || u.y < b.ty || u.y >= y1) continue;
    // A gate is open to its owner's team: they may stay where they stand.
    if (openTo >= 0 && u.owner >= 0 && state.rt.teams[u.owner] === openTo) continue;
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
  return BUILDINGS[e.type].muster ? KEEP_CLASSES : BUILDING_CLASSES;
}
const BUILDING_CLASSES = ['building'];
/** A keep (Keepfall) is a building of a class of its own, so that what soldiers gain against buildings there can leave it out. */
const KEEP_CLASSES = ['building', 'keep'];

/** Remove a resource node from a tile (depleted). */
export function removeResource(state: GameState, tile: number): void {
  state.map.resT[tile] = RT_NONE;
  state.map.resA[tile] = 0;
  state.rt.block[tile] &= ~B_RES;
  for (const v of state.rt.tblock) if (v) v[tile] &= ~B_RES;
  regionsChanged(state.rt);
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
  // (A creature of the wilds does not grow with its kills: what it is stays what its panel says. Neither
  // does a hero: it has its levels.)
  if (killer.k !== K_UNIT || killer.owner < 0 || UNITS[killer.type].hero) return;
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
  // Nothing is built inside the great beast's ring of stones, nor inside the ring of a guarded camp.
  const lair = state.beast.on;
  const lr = LAIR_R + 0.5;
  const camps = state.camps;
  const cr = CAMP_R + 0.5;
  for (let y = ty; y < ty + def.size; y++) {
    for (let x = tx; x < tx + def.size; x++) {
      const i = y * w + x;
      if (block[i] !== 0 || bgrid[i] !== 0) return false;
      if (lair) {
        const dx = x + 0.5 - state.beast.x;
        const dy = y + 0.5 - state.beast.y;
        if (dx * dx + dy * dy <= lr * lr) return false;
      }
      for (let c = 0; c < camps.length; c++) {
        const dx = x + 0.5 - camps[c].x;
        const dy = y + 0.5 - camps[c].y;
        if (dx * dx + dy * dy <= cr * cr) return false;
      }
    }
  }
  return true;
}

/**
 * Buildings of `owner`: of one type, or (no type) everything that keeps a
 * player in the game. Waystones do not, and neither do walls and gates.
 */
export function countBuildings(state: GameState, owner: number, type?: string): number {
  let n = 0;
  for (const e of state.ents) {
    if (e.k !== K_BUILDING || e.owner !== owner || e.dead) continue;
    if (type ? e.type === type : e.type !== 'waystone' && !BUILDINGS[e.type].wall) n++;
  }
  return n;
}

export { K_UNIT, K_BUILDING, NEUTRAL };
