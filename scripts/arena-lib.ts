// Arena: controlled fights between two groups of units on a clear field.
// The workhorse for balancing counters (see docs/BALANCE.md). Used by the
// command-line tool scripts/arena.ts and by tests/balance.test.ts.
//
// A fight is a real simulation: two human-controlled players (no bots), a
// flat cleared field far from both Great Halls, units spawned in two blocks
// facing each other, both sides attack-moving at the other. A side can also
// be given simple "micro" (see Micro) through ordinary commands, the way a
// player would.

import {
  BEAST_TEAM, beastOf, BUILDINGS, Camp, CAMP_R, Command, createGame, defaultConfig, deserializeState, Entity, FOOD, GameState, GOLD, GUARD,
  HERO_MAX_LEVEL, HERO_XP, HEROES, K_BUILDING, K_UNIT, LAIR_R, maxHpOf, PlayerCommand, rebuildBlock, refreshStats, serializeState,
  spawnBuilding, spawnUnit, Stats, statsOf, step, T_GRASS, TECHS, TICK_RATE, UNITS,
} from '../src/sim';
import { kiteRanged } from '../src/sim/ai';
import { killEntity } from '../src/sim/combat';

/**
 * How a side is controlled.
 * - 'none': attack-move and let the units fight.
 * - 'kite': ranged units step away from the nearest enemy while reloading and turn to shoot when ready (hit-and-run).
 * - 'focus': ranged units all shoot the same target (the enemy nearest to their group).
 * - 'kite+focus': both.
 * - 'hold': do not advance: stand and shoot or fight whatever comes (the defender's choice against melee).
 * - 'bot': the hit-and-run the Brutal bot uses (kiteRanged in src/sim/ai.ts), every 4 ticks, by every shooter of
 *   the side however many there are. (In a match such a bot does it only while it has a handful of shooters,
 *   Level.handful; here the question is what the stepping back is worth.)
 */
export type Micro = 'none' | 'kite' | 'focus' | 'kite+focus' | 'hold' | 'bot';

export interface Side {
  unit: string;
  /** Number of units. When omitted the count is what `budget` buys. */
  count?: number;
  /** Age 0..3 (default 1). */
  age?: number;
  /** 'none', 'all' (every tech up to the side's age) or a list of tech keys. Default 'none'. */
  techs?: 'none' | 'all' | string[];
  /** Faction key, or 'none' (default) for no faction bonuses. */
  faction?: string;
  micro?: Micro;
  /** Veterancy rank 0..3 for every unit of the side. */
  rank?: number;
  /**
   * A hero that fights with the side: a class (a HEROES key), by the rules of a match with heroes. When
   * `unit` is itself a class, the side is that hero alone and `count` is ignored (a player has one hero).
   */
  hero?: string;
  /** The hero's level, 1 to HERO_MAX_LEVEL (default 1). It has just reached it: it is a level's worth of kills from the next. */
  level?: number;
}

export interface FightOptions {
  /** Resources each side may spend when `count` is not given (default 1200). */
  budget?: number;
  /** Weight of gold when valuing a unit (default 1). */
  goldWeight?: number;
  /** Starting distance between the two front lines in tiles (default 12). */
  gap?: number;
  /** Give up after this many seconds (default 150). */
  maxSeconds?: number;
  seed?: number;
  /** Print both sides' numbers every 5 seconds. */
  trace?: boolean;
}

export interface FightResult {
  /** 0 or 1: the side that won; -1: nobody was wiped out in time and both kept a similar share. */
  winner: number;
  count: [number, number];
  left: [number, number];
  /** Share of each side's starting value still alive, counting hit points (0..1). */
  valueLeft: [number, number];
  seconds: number;
  timedOut: boolean;
}

const ARENA_W = 56;
const ARENA_H = 36;
const MAP_SIZE = 160;

let baseSnapshot: string | null = null;
/** Centre of the cleared field (chosen as far from both Great Halls as the map allows). */
let fieldX = MAP_SIZE / 2;
let fieldY = MAP_SIZE / 2;

/** A prepared empty arena: built once, then restored from a snapshot for every fight. */
function freshArena(): GameState {
  if (!baseSnapshot) {
    const cfg = defaultConfig();
    cfg.seed = 4242;
    cfg.mapType = 'steppe';
    cfg.mapSize = MAP_SIZE;
    cfg.popCap = 300;
    cfg.players = [
      { name: 'A', team: 0, color: 0, faction: 'valemark', ai: 0 },
      { name: 'B', team: 1, color: 1, faction: 'valemark', ai: 0 },
    ];
    const s = createGame(cfg);
    // Remove waystones and the starting units; keep the halls (a player with no buildings is out).
    for (const e of s.ents) {
      if (e.type === 'waystone' || e.k === K_UNIT) killEntity(s, e, 0);
    }
    // Put the field wherever it is farthest from every Great Hall (they shoot), then flatten and clear it.
    const { w, h } = s.map;
    let bestD = -1;
    for (let gy = ARENA_H / 2 + 4; gy <= h - ARENA_H / 2 - 4; gy += 4) {
      for (let gx = ARENA_W / 2 + 4; gx <= w - ARENA_W / 2 - 4; gx += 4) {
        let d = 1e9;
        for (const e of s.ents) {
          if (e.k !== K_BUILDING || e.dead) continue;
          const dd = Math.sqrt((e.x - gx) * (e.x - gx) + (e.y - gy) * (e.y - gy));
          if (dd < d) d = dd;
        }
        if (d > bestD) { bestD = d; fieldX = gx; fieldY = gy; }
      }
    }
    if (bestD < ARENA_W / 2 + 12) throw new Error('arena: no room for the field away from the Great Halls');
    const x0 = Math.floor(fieldX - ARENA_W / 2);
    const y0 = Math.floor(fieldY - ARENA_H / 2);
    for (let y = y0; y < y0 + ARENA_H; y++) {
      for (let x = x0; x < x0 + ARENA_W; x++) {
        const i = y * w + x;
        s.map.terrain[i] = T_GRASS;
        s.map.resT[i] = 0;
        s.map.resA[i] = 0;
      }
    }
    rebuildBlock(s);
    step(s, []); // compacts the dead entities away
    baseSnapshot = serializeState(s);
  }
  return deserializeState(baseSnapshot);
}

function unitValue(cost: number[], goldWeight: number): number {
  return cost[0] + cost[1] + cost[2] * goldWeight + cost[3];
}

function setUpPlayer(s: GameState, pid: number, side: Side): void {
  const p = s.players[pid];
  p.faction = side.faction && side.faction !== 'none' ? side.faction : 'none';
  p.age = side.age ?? 1;
  p.techs = {};
  const techs = side.techs ?? 'none';
  if (techs === 'all') {
    for (const k in TECHS) if (TECHS[k].toAge === undefined && TECHS[k].age <= p.age) p.techs[k] = true;
  } else if (techs !== 'none') {
    for (const k of techs) {
      if (!TECHS[k]) throw new Error(`arena: unknown tech ${k}`);
      p.techs[k] = true;
    }
  }
  p.res = [100000, 100000, 100000, 100000];
  const cls = UNITS[side.unit] && UNITS[side.unit].hero ? side.unit : side.hero;
  if (cls) {
    if (!HEROES[cls]) throw new Error(`arena: unknown hero ${cls}`);
    const level = Math.max(1, Math.min(HERO_MAX_LEVEL, Math.floor(side.level ?? 1)));
    p.hero = { cls, id: 0, level, xp: HERO_XP[level - 1], due: 0, falls: 0 };
    s.rt.heroic = true;
  } else p.hero = null;
  refreshStats(s, pid);
}

/** A unit that has just been put on the field is its player's hero, if it is of the hero's class and the player has none yet. */
function adopt(s: GameState, e: Entity): Entity {
  const h = e.owner >= 0 ? s.players[e.owner].hero : null;
  if (h && h.id === 0 && h.cls === e.type) h.id = e.id;
  else if (UNITS[e.type].hero) throw new Error(`arena: one hero for each side, and ${e.type} is not that of this side`);
  return e;
}

/** The hero among the units of an army (a class with a count of one), if it has one. */
function heroIn(units: Record<string, number>): string | undefined {
  let cls: string | undefined;
  for (const type in units) {
    if (!UNITS[type] || !UNITS[type].hero) continue;
    if (cls || units[type] !== 1) throw new Error('arena: an army has one hero at most');
    cls = type;
  }
  return cls;
}

function spawnBlock(s: GameState, pid: number, type: string, n: number, frontX: number, cy: number, dir: number, rank: number): Entity[] {
  const def = UNITS[type];
  const spacing = Math.max(0.75, def.radius * 2.7);
  const perRow = Math.max(1, Math.min(n, Math.floor(20 / spacing)));
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / perRow);
    const col = i % perRow;
    const inRow = Math.min(perRow, n - row * perRow);
    const x = frontX - dir * row * spacing;
    const y = cy + (col - (inRow - 1) / 2) * spacing;
    const e = adopt(s, spawnUnit(s, type, pid, x, y));
    if (rank > 0 && !def.hero) {
      e.rank = rank;
      e.hp = maxHpOf(s, e);
    }
    out.push(e);
  }
  return out;
}

function nearest(e: Entity, list: Entity[]): Entity | null {
  let best: Entity | null = null;
  let bestD = 1e18;
  for (const t of list) {
    if (t.dead) continue;
    const d = (t.x - e.x) * (t.x - e.x) + (t.y - e.y) * (t.y - e.y);
    if (d < bestD) { bestD = d; best = t; }
  }
  return best;
}

/** Commands a player using `micro` would give this tick. */
function microCommands(s: GameState, pid: number, micro: Micro, mine: Entity[], theirs: Entity[], bounds: number[]): PlayerCommand[] {
  const out: PlayerCommand[] = [];
  if (micro === 'none' || micro === 'hold' || micro === 'bot') return out;
  if (s.tick % 2 !== 0) return out;
  const kite = micro === 'kite' || micro === 'kite+focus';
  const focus = micro === 'focus' || micro === 'kite+focus';
  let focusTarget: Entity | null = null;
  if (focus) {
    let cx = 0, cy = 0, n = 0;
    for (const u of mine) if (!u.dead) { cx += u.x; cy += u.y; n++; }
    if (n > 0) {
      const c = { x: cx / n, y: cy / n } as Entity;
      focusTarget = nearest(c, theirs);
    }
  }
  const attackers: Record<number, number[]> = {};
  for (const u of mine) {
    if (u.dead) continue;
    const def = UNITS[u.type];
    if (def.range <= 0) continue;
    const stats = statsOf(s, u);
    const near = nearest(u, theirs);
    if (!near) continue;
    const d = Math.sqrt((near.x - u.x) * (near.x - u.x) + (near.y - u.y) * (near.y - u.y));
    const target = focusTarget && !focusTarget.dead ? focusTarget : near;
    if (kite && u.wind === 0 && u.cd > 3 && d < stats.range - 0.2) {
      // Reloading with an enemy closing in: step directly away from it.
      const o = u.order;
      if (!o || o.t !== 'move' || s.tick % 6 === 0) {
        const k = 3 / (d || 1);
        const x = Math.max(bounds[0], Math.min(bounds[2], u.x + (u.x - near.x) * k));
        const y = Math.max(bounds[1], Math.min(bounds[3], u.y + (u.y - near.y) * k));
        out.push({ p: pid, c: { t: 'move', ids: [u.id], x, y } });
      }
    } else if (u.cd <= 3 || !kite) {
      const o = u.order;
      if (!o || o.t !== 'attack' || o.id !== target.id) {
        if (u.wind > 0) continue; // never cancel a shot that is being drawn
        (attackers[target.id] ??= []).push(u.id);
      }
    }
  }
  for (const id in attackers) out.push({ p: pid, c: { t: 'attack', ids: attackers[id], id: Number(id) } });
  return out;
}

function sideValue(s: GameState, list: Entity[], goldWeight: number): number {
  let v = 0;
  for (const u of list) {
    if (u.dead) continue;
    v += unitValue(statsOf(s, u).cost, goldWeight) * Math.max(0, u.hp) / maxHpOf(s, u);
  }
  return v;
}

/** How many of `unit` the budget buys for this side (never fewer than one). */
export function countFor(side: Side, budget: number, goldWeight = 1): number {
  if (side.count) return side.count;
  const s = freshArena();
  setUpPlayer(s, 0, side);
  const cost = s.rt.stats[0].types[side.unit].cost;
  return Math.max(1, Math.round(budget / unitValue(cost, goldWeight)));
}

/** Fight side `a` against side `b` and report who is left. */
export function fight(a: Side, b: Side, opts: FightOptions = {}): FightResult {
  const budget = opts.budget ?? 1200;
  const gw = opts.goldWeight ?? 1;
  const gap = opts.gap ?? 12;
  const maxTicks = Math.round((opts.maxSeconds ?? 150) * TICK_RATE);
  if (!UNITS[a.unit] || !UNITS[b.unit]) throw new Error(`arena: unknown unit ${a.unit} or ${b.unit}`);
  const s = freshArena();
  if (opts.seed !== undefined) s.seed = opts.seed | 0;
  setUpPlayer(s, 0, a);
  setUpPlayer(s, 1, b);
  const cx = fieldX;
  const cy = fieldY;
  const na = UNITS[a.unit].hero ? 1 : a.count ?? Math.max(1, Math.round(budget / unitValue(s.rt.stats[0].types[a.unit].cost, gw)));
  const nb = UNITS[b.unit].hero ? 1 : b.count ?? Math.max(1, Math.round(budget / unitValue(s.rt.stats[1].types[b.unit].cost, gw)));
  const ua = spawnBlock(s, 0, a.unit, na, cx - gap / 2, cy, 1, a.rank ?? 0);
  const ub = spawnBlock(s, 1, b.unit, nb, cx + gap / 2, cy, -1, b.rank ?? 0);
  // A hero that fights with its side stands behind the middle of it. (It is one of the side: it is counted in
  // what is left of it, at what the bots count a hero as.)
  if (a.hero && !UNITS[a.unit].hero) ua.push(...spawnBlock(s, 0, a.hero, 1, cx - gap / 2 - 1.2 * Math.ceil(na / 20) - 1, cy, 1, 0));
  if (b.hero && !UNITS[b.unit].hero) ub.push(...spawnBlock(s, 1, b.hero, 1, cx + gap / 2 + 1.2 * Math.ceil(nb / 20) + 1, cy, -1, 0));
  const va0 = sideValue(s, ua, gw);
  const vb0 = sideValue(s, ub, gw);
  const bounds = [cx - ARENA_W / 2 + 2, cy - ARENA_H / 2 + 2, cx + ARENA_W / 2 - 2, cy + ARENA_H / 2 - 2];
  const ma = a.micro ?? 'none';
  const mb = b.micro ?? 'none';
  const ids = (l: Entity[]) => l.filter((u) => !u.dead).map((u) => u.id);
  const advance = (pid: number, l: Entity[], x: number): PlayerCommand => ({ p: pid, c: { t: 'move', ids: ids(l), x, y: cy, am: true } as Command });
  let cmds: PlayerCommand[] = [];
  if (ma !== 'hold') cmds.push(advance(0, ua, cx + gap / 2));
  if (mb !== 'hold') cmds.push(advance(1, ub, cx - gap / 2));
  let tick = 0;
  let aliveA = na;
  let aliveB = nb;
  const botKite: number[][] = [[], []];
  for (; tick < maxTicks; tick++) {
    step(s, cmds);
    cmds = [];
    if (ma === 'bot' && s.tick % 4 === 0) botKite[0] = kiteRanged(s, 0, botKite[0]);
    if (mb === 'bot' && s.tick % 4 === 0) botKite[1] = kiteRanged(s, 1, botKite[1]);
    aliveA = 0;
    aliveB = 0;
    for (const u of ua) if (!u.dead) aliveA++;
    for (const u of ub) if (!u.dead) aliveB++;
    if (opts.trace && tick % 100 === 99) {
      const hp = (l: Entity[]) => l.reduce((t, u) => t + (u.dead ? 0 : u.hp), 0);
      console.log(`  ${((tick + 1) / TICK_RATE).toFixed(0).padStart(3)}s  A ${aliveA} (${Math.round(hp(ua))} hp)  B ${aliveB} (${Math.round(hp(ub))} hp)  projectiles ${s.projs.length}`);
    }
    if (aliveA === 0 || aliveB === 0) break;
    for (const c of microCommands(s, 0, ma, ua, ub, bounds)) cmds.push(c);
    for (const c of microCommands(s, 1, mb, ub, ua, bounds)) cmds.push(c);
    // Units that lost their order (target died, chase given up) go back to the fight.
    if (tick % 40 === 39) {
      const idle = (l: Entity[]) => l.filter((u) => !u.dead && !u.order && u.queue.length === 0).map((u) => u.id);
      const ia = ma === 'hold' ? [] : idle(ua);
      const ib = mb === 'hold' ? [] : idle(ub);
      const ta = nearest({ x: cx, y: cy } as Entity, ub);
      const tb = nearest({ x: cx, y: cy } as Entity, ua);
      if (ia.length && ta) cmds.push({ p: 0, c: { t: 'move', ids: ia, x: ta.x, y: ta.y, am: true } });
      if (ib.length && tb) cmds.push({ p: 1, c: { t: 'move', ids: ib, x: tb.x, y: tb.y, am: true } });
    }
  }
  const va = sideValue(s, ua, gw) / va0;
  const vb = sideValue(s, ub, gw) / vb0;
  const timedOut = aliveA > 0 && aliveB > 0;
  let winner = -1;
  if (!timedOut) winner = aliveA > 0 ? 0 : aliveB > 0 ? 1 : -1;
  else if (va > vb + 0.15) winner = 0;
  else if (vb > va + 0.15) winner = 1;
  return { winner, count: [na, nb], left: [aliveA, aliveB], valueLeft: [va, vb], seconds: (tick + 1) / TICK_RATE, timedOut };
}

/** An army of several kinds of unit, for armyFight(). */
export interface Army {
  /** Unit key -> how many. */
  units: Record<string, number>;
  age?: number;
  techs?: 'none' | 'all' | string[];
  faction?: string;
  /** 'bot': its shooters hit and run as a Brutal bot's handful does (kiteRanged in src/sim/ai.ts), all of them however many there are. */
  micro?: 'none' | 'bot';
}

export interface ArmyFightResult {
  /** 0 or 1 for the side that won, -1 for neither. */
  winner: number;
  sent: [Record<string, number>, Record<string, number>];
  left: [Record<string, number>, Record<string, number>];
  /** What each army cost (food, wood and gold, gold weighted). */
  value: [number, number];
  /** Share of that still alive at the end, by health. */
  valueLeft: [number, number];
  /** What each side's kinds brought down, in what the dead cost: who did the work of the fight. */
  killed: [Record<string, number>, Record<string, number>];
  seconds: number;
  timedOut: boolean;
}

/**
 * Fight an army of several kinds against another: the fight of fight(), with each side drawn up as an
 * army walks, its blades in front, its shooters behind them and its engines last. Both attack-move at
 * the other. This is how to set what a bot of one style fields against what a bot of another fields
 * (scripts/arena.ts armies), at the size of a team game's fights, where a matrix of single kinds at a
 * small budget says too little: shooters gain with every rank that can shoot over the one in front.
 */
export function armyFight(a: Army, b: Army, opts: { gap?: number; maxSeconds?: number; goldWeight?: number; trace?: boolean } = {}): ArmyFightResult {
  const gw = opts.goldWeight ?? 1;
  const gap = opts.gap ?? 12;
  const maxTicks = Math.round((opts.maxSeconds ?? 240) * TICK_RATE);
  const s = freshArena();
  const sides = [a, b];
  const lists: Entity[][] = [[], []];
  const cx = fieldX;
  const cy = fieldY;
  for (let pid = 0; pid < 2; pid++) {
    const army = sides[pid];
    const keys = Object.keys(army.units).filter((k) => army.units[k] > 0);
    for (const k of keys) if (!UNITS[k] || UNITS[k].hero || UNITS[k].wild) throw new Error(`arena: ${k} is not a soldier`);
    if (keys.length === 0) throw new Error('arena: an army needs soldiers');
    setUpPlayer(s, pid, { unit: keys[0], age: army.age, techs: army.techs, faction: army.faction });
    // Blades first, then by how far a kind reaches; engines last whatever they reach.
    const order = (k: string) => (UNITS[k].classes.indexOf('siege') >= 0 ? 100 : 0) + UNITS[k].range;
    keys.sort((x, y) => order(x) - order(y) || (x < y ? -1 : 1));
    const dir = pid === 0 ? 1 : -1;
    let front = cx - dir * gap / 2;
    for (const k of keys) {
      const n = army.units[k];
      const spacing = Math.max(0.75, UNITS[k].radius * 2.7);
      const perRow = Math.max(1, Math.min(n, Math.floor(20 / spacing)));
      for (const e of spawnBlock(s, pid, k, n, front, cy, dir, 0)) lists[pid].push(e);
      front -= dir * (Math.ceil(n / perRow) * spacing + 0.3);
    }
  }
  const [ua, ub] = lists;
  const v0 = [sideValue(s, ua, gw), sideValue(s, ub, gw)];
  const ids = (l: Entity[]) => l.filter((u) => !u.dead).map((u) => u.id);
  let cmds: PlayerCommand[] = [
    { p: 0, c: { t: 'move', ids: ids(ua), x: cx + gap / 2, y: cy, am: true } },
    { p: 1, c: { t: 'move', ids: ids(ub), x: cx - gap / 2, y: cy, am: true } },
  ];
  const kite: number[][] = [[], []];
  const killed: [Record<string, number>, Record<string, number>] = [{}, {}];
  let tick = 0;
  let aliveA = ua.length;
  let aliveB = ub.length;
  for (; tick < maxTicks; tick++) {
    step(s, cmds);
    cmds = [];
    for (const ev of s.events) {
      if (ev.t !== 'death' || ev.k !== K_UNIT || (ev.owner !== 0 && ev.owner !== 1)) continue;
      const by = killed[1 - ev.owner];
      const who = ev.byType || 'nobody';
      by[who] = (by[who] ?? 0) + unitValue(s.rt.stats[ev.owner].types[ev.type].cost, gw);
    }
    if (a.micro === 'bot' && s.tick % 4 === 0) kite[0] = kiteRanged(s, 0, kite[0]);
    if (b.micro === 'bot' && s.tick % 4 === 0) kite[1] = kiteRanged(s, 1, kite[1]);
    aliveA = 0;
    aliveB = 0;
    for (const u of ua) if (!u.dead) aliveA++;
    for (const u of ub) if (!u.dead) aliveB++;
    if (opts.trace && tick % 100 === 99) {
      const hp = (l: Entity[]) => l.reduce((t, u) => t + (u.dead ? 0 : u.hp), 0);
      console.log(`  ${((tick + 1) / TICK_RATE).toFixed(0).padStart(3)}s  A ${aliveA} (${Math.round(hp(ua))} hp)  B ${aliveB} (${Math.round(hp(ub))} hp)`);
    }
    if (aliveA === 0 || aliveB === 0) break;
    // Units that lost their order (target died, chase given up) go back to the fight.
    if (tick % 40 === 39) {
      const idle = (l: Entity[]) => l.filter((u) => !u.dead && !u.order && u.queue.length === 0).map((u) => u.id);
      const ia = idle(ua);
      const ib = idle(ub);
      const ta = nearest({ x: cx, y: cy } as Entity, ub);
      const tb = nearest({ x: cx, y: cy } as Entity, ua);
      if (ia.length && ta) cmds.push({ p: 0, c: { t: 'move', ids: ia, x: ta.x, y: ta.y, am: true } });
      if (ib.length && tb) cmds.push({ p: 1, c: { t: 'move', ids: ib, x: tb.x, y: tb.y, am: true } });
    }
  }
  const count = (l: Entity[], all: boolean) => {
    const o: Record<string, number> = {};
    for (const u of l) if (all || !u.dead) o[u.type] = (o[u.type] ?? 0) + 1;
    return o;
  };
  const va = sideValue(s, ua, gw) / v0[0];
  const vb = sideValue(s, ub, gw) / v0[1];
  const timedOut = aliveA > 0 && aliveB > 0;
  let winner = -1;
  if (!timedOut) winner = aliveA > 0 ? 0 : aliveB > 0 ? 1 : -1;
  else if (va > vb + 0.15) winner = 0;
  else if (vb > va + 0.15) winner = 1;
  return {
    winner, sent: [count(ua, true), count(ub, true)], left: [count(ua, false), count(ub, false)],
    value: [Math.round(v0[0]), Math.round(v0[1])], valueLeft: [va, vb], killed, seconds: (tick + 1) / TICK_RATE, timedOut,
  };
}

/** What `type` costs a player of that age, faction and upgrades (food, wood and gold, gold weighted). */
export function costFor(type: string, army: Omit<Army, 'units'>, goldWeight = 1): number {
  const s = freshArena();
  setUpPlayer(s, 0, { unit: type, age: army.age, techs: army.techs, faction: army.faction });
  return unitValue(s.rt.stats[0].types[type].cost, goldWeight);
}

/** Signed score of a fight from side a's point of view: +share of a's value left if a won, minus b's share if b won. */
export function score(r: FightResult): number {
  if (r.winner === 0) return r.valueLeft[0];
  if (r.winner === 1) return -r.valueLeft[1];
  return r.valueLeft[0] - r.valueLeft[1];
}

export interface SiegeResult {
  destroyed: boolean;
  seconds: number;
  attackersLeft: number;
  attackersLost: number;
  buildingHp: number;
}

/**
 * `side` attacks one finished building of the other player (which has its
 * own age and techs through `owner`). Optional `defenders` stand next to it.
 */
export function siege(
  side: Side, building: string, owner: Partial<Side> = {}, opts: { maxSeconds?: number; defenders?: Side } = {},
): SiegeResult {
  if (!BUILDINGS[building]) throw new Error(`arena: unknown building ${building}`);
  const s = freshArena();
  setUpPlayer(s, 0, side);
  setUpPlayer(s, 1, { unit: 'villager', ...owner });
  const cx = Math.floor(fieldX);
  const cy = Math.floor(fieldY);
  const size = BUILDINGS[building].size;
  const b = spawnBuilding(s, building, 1, cx + 6, cy - Math.floor(size / 2), true);
  rebuildBlock(s);
  const n = side.count ?? 10;
  const ua = spawnBlock(s, 0, side.unit, n, cx - 6, cy, 1, side.rank ?? 0);
  let ud: Entity[] = [];
  if (opts.defenders) ud = spawnBlock(s, 1, opts.defenders.unit, opts.defenders.count ?? 5, cx + 4, cy + size + 1, -1, 0);
  const maxTicks = Math.round((opts.maxSeconds ?? 240) * TICK_RATE);
  let cmds: PlayerCommand[] = [{ p: 0, c: { t: 'attack', ids: ua.map((u) => u.id), id: b.id } }];
  let tick = 0;
  for (; tick < maxTicks && !b.dead; tick++) {
    step(s, cmds);
    cmds = [];
    let alive = 0;
    for (const u of ua) if (!u.dead) alive++;
    if (alive === 0) break;
    if (tick % 40 === 39) {
      const idle = ua.filter((u) => !u.dead && !u.order && u.queue.length === 0).map((u) => u.id);
      if (idle.length) cmds.push({ p: 0, c: { t: 'attack', ids: idle, id: b.id } });
    }
  }
  let left = 0;
  for (const u of ua) if (!u.dead) left++;
  void ud;
  return { destroyed: b.dead, seconds: (tick + 1) / TICK_RATE, attackersLeft: left, attackersLost: n - left, buildingHp: Math.max(0, b.hp) };
}

// ---------------------------------------------------------------------------
// The great beast
// ---------------------------------------------------------------------------

/** An army sent at the great beast: how many of which unit, and how far along its owner is. */
export interface BeastArmy {
  /** How many of which unit. One of them may be a hero: a class (a HEROES key) with a count of one. */
  units: Record<string, number>;
  /** Age 0..3 (default 1). */
  age?: number;
  techs?: 'none' | 'all' | string[];
  faction?: string;
  /** The level of the army's hero, if it has one (default 1). */
  level?: number;
}

export interface BeastFightOptions {
  /** Give up after this many seconds (default 300). */
  maxSeconds?: number;
  /**
   * How the army is handled.
   * - 'none': one order to attack, and that is all.
   * - 'edge': shooters stand at the edge of the ring, step in to shoot and out again when the beast comes
   *   for them (the trick the ring's rules are there to make pointless).
   * - 'bait': an outrider that takes no part in the fight runs round inside the ring to draw the beast off.
   */
  micro?: 'none' | 'edge' | 'bait';
  /** Print the state of the fight every 5 seconds. */
  trace?: boolean;
  /**
   * Which beast: that of a match whose largest team has `size` players (default BEAST_TEAM, the beast of a
   * 4v4), after it has fallen `falls` times (default 0, the first one). The arena itself is a duel's map.
   */
  size?: number;
  falls?: number;
  /** Called once with the match, the army and the beast, just before the order to attack is given. */
  onStart?: (state: GameState, army: Entity[], beast: Entity) => void;
}

export interface BeastFightResult {
  slain: boolean;
  /** Seconds from the order to the end: the beast's fall, the army's, or the time running out. */
  seconds: number;
  /** Soldiers at the start and soldiers lost, by unit. */
  sent: Record<string, number>;
  lost: Record<string, number>;
  /** What the army cost and what the fallen cost (food + wood + gold + stone). */
  value: number;
  valueLost: number;
  /** The beast's health at the end, as a share of the whole. */
  beastLeft: number;
}

let beastSnapshot: string | null = null;

/** A match with a great beast that is awake, and nothing else on the map but the two Great Halls. */
function beastArena(): GameState {
  if (!beastSnapshot) {
    const cfg = defaultConfig();
    cfg.seed = 4242;
    cfg.mapType = 'steppe';
    cfg.popCap = 300;
    cfg.wilds = true;
    cfg.players = [
      { name: 'A', team: 0, color: 0, faction: 'valemark', ai: 0 },
      { name: 'B', team: 1, color: 1, faction: 'valemark', ai: 0 },
    ];
    const s = createGame(cfg);
    if (!s.beast.on) throw new Error('arena: the map has no lair');
    for (const e of s.ents) if (e.k === K_UNIT && e.owner >= 0) killEntity(s, e, 0);
    s.beast.due = s.tick + 1;
    step(s, []);
    beastSnapshot = serializeState(s);
  }
  return deserializeState(beastSnapshot);
}

/** Send an army at the great beast and report how it went. A real simulation, like every fight here. */
export function beastFight(army: BeastArmy, opts: BeastFightOptions = {}): BeastFightResult {
  const s = beastArena();
  const maxTicks = Math.round((opts.maxSeconds ?? 300) * TICK_RATE);
  const micro = opts.micro ?? 'none';
  setUpPlayer(s, 0, { unit: 'militia', age: army.age, techs: army.techs, faction: army.faction, hero: heroIn(army.units), level: army.level });
  const b = s.beast;
  const beast = beastOf(s);
  if (!beast) throw new Error('arena: no beast');
  b.size = opts.size ?? BEAST_TEAM;
  b.slain = opts.falls ?? 0;
  beast.hp = maxHpOf(s, beast);
  // The army stands outside the ring on the beast's side of it, in rows, the way it would arrive.
  const ux = (b.hx - b.x) / Math.sqrt((b.hx - b.x) * (b.hx - b.x) + (b.hy - b.y) * (b.hy - b.y));
  const uy = (b.hy - b.y) / Math.sqrt((b.hx - b.x) * (b.hx - b.x) + (b.hy - b.y) * (b.hy - b.y));
  const all: Entity[] = [];
  const sent: Record<string, number> = {};
  let row = 0;
  let value = 0;
  for (const type in army.units) {
    if (!UNITS[type] || UNITS[type].wild) throw new Error(`arena: unknown unit ${type}`);
    const n = army.units[type];
    sent[type] = n;
    const spacing = Math.max(0.75, UNITS[type].radius * 2.7);
    const perRow = Math.max(1, Math.floor(16 / spacing));
    for (let i = 0; i < n; i++) {
      const r = row + Math.floor(i / perRow);
      const col = (i % perRow) - (Math.min(perRow, n) - 1) / 2;
      const d = LAIR_R + 1.5 + r * spacing;
      const e = adopt(s, spawnUnit(s, type, 0, b.x + ux * d - uy * col * spacing, b.y + uy * d + ux * col * spacing));
      all.push(e);
      value += unitValue(statsOf(s, e).cost, 1);
    }
    row += Math.ceil(n / perRow);
  }
  let bait: Entity | null = null;
  if (micro === 'bait') {
    // The outrider that draws the beast off is one of the army: it is counted in what was sent and what it cost.
    bait = spawnUnit(s, 'scout', 0, b.hx + ux * 2.2, b.hy + uy * 2.2);
    sent.scout = (sent.scout ?? 0) + 1;
    value += unitValue(statsOf(s, bait).cost, 1);
  }
  const alive = (): number[] => all.filter((u) => !u.dead).map((u) => u.id);
  if (opts.onStart) opts.onStart(s, all, beast);
  let cmds: PlayerCommand[] = [{ p: 0, c: { t: 'attack', ids: alive(), id: beast.id } }];
  let tick = 0;
  for (; tick < maxTicks; tick++) {
    step(s, cmds);
    cmds = [];
    if (b.id === 0 || alive().length === 0) break;
    if (opts.trace && tick % 100 === 99) {
      console.log(`  ${((tick + 1) / TICK_RATE).toFixed(0).padStart(3)}s  army ${alive().length}/${all.length}  beast ${Math.round(beast.hp)} hp`);
    }
    if (micro === 'edge' && tick % 2 === 0) {
      // Step out of the ring when the beast is close, back in to shoot when it is not.
      for (const u of all) {
        if (u.dead || UNITS[u.type].range <= 0) continue;
        const dBeast = Math.sqrt((u.x - beast.x) * (u.x - beast.x) + (u.y - beast.y) * (u.y - beast.y));
        const dc = Math.sqrt((u.x - b.x) * (u.x - b.x) + (u.y - b.y) * (u.y - b.y));
        const o = u.order;
        if (dBeast < 3.4 && u.wind === 0) {
          if (!o || o.t !== 'move') {
            const k = (LAIR_R + 1.2) / (dc || 1);
            cmds.push({ p: 0, c: { t: 'move', ids: [u.id], x: b.x + (u.x - b.x) * k, y: b.y + (u.y - b.y) * k } });
          }
        } else if ((!o || o.t !== 'attack') && dBeast >= 3.4) {
          cmds.push({ p: 0, c: { t: 'attack', ids: [u.id], id: beast.id } });
        }
      }
    }
    if (bait && !bait.dead && tick % 4 === 0) {
      // Round and round just inside the ring, a quarter of a turn ahead of where the bait stands.
      const a = Math.atan2(bait.y - b.y, bait.x - b.x) + 0.9;
      cmds.push({ p: 0, c: { t: 'move', ids: [bait.id], x: b.x + Math.cos(a) * (LAIR_R - 1.2), y: b.y + Math.sin(a) * (LAIR_R - 1.2) } });
    }
  }
  const lost: Record<string, number> = {};
  let valueLost = 0;
  for (const u of all) {
    if (!u.dead) continue;
    lost[u.type] = (lost[u.type] ?? 0) + 1;
    valueLost += unitValue(s.rt.stats[0].types[u.type].cost, 1);
  }
  if (bait && bait.dead) { lost.scout = (lost.scout ?? 0) + 1; valueLost += unitValue(s.rt.stats[0].types.scout.cost, 1); }
  return {
    slain: b.id === 0,
    seconds: (tick + 1) / TICK_RATE,
    sent,
    lost,
    value,
    valueLost,
    beastLeft: b.id === 0 ? 0 : beast.hp / maxHpOf(s, beast),
  };
}

// ---------------------------------------------------------------------------
// Guarded camps
// ---------------------------------------------------------------------------

export interface CampFightOptions {
  /** Give up after this many seconds (default 240). */
  maxSeconds?: number;
  /**
   * How the army is handled.
   * - 'none': one order to attack the guard that faces home, and that is all.
   * - 'edge': shooters stand at the edge of the ring, step in to shoot and out again when a guard comes for
   *   them (the trick the ring's rules are there to make pointless).
   * - 'bait': an outrider that takes no part in the fight rides round inside the ring to draw the guards off.
   */
  micro?: 'none' | 'edge' | 'bait';
  /** Print the state of the fight every 5 seconds. */
  trace?: boolean;
  /** Other numbers for the guards than those in UNITS, to try them out (health, attack, armour, speed, reload). */
  guard?: Partial<Pick<Stats, 'hp' | 'atk' | 'armorM' | 'armorP' | 'speed' | 'reload'>>;
  /** Called once with the match, the army and the camp, just before the order to attack is given. */
  onStart?: (state: GameState, army: Entity[], camp: Camp) => void;
}

export interface CampFightResult {
  cleared: boolean;
  /** Seconds from the order to the end: the camp's fall, the army's, or the time running out. */
  seconds: number;
  /** Soldiers at the start and soldiers lost, by unit. */
  sent: Record<string, number>;
  lost: Record<string, number>;
  /** What the army cost and what the fallen cost (food + wood + gold + stone). */
  value: number;
  valueLost: number;
  /** The guards still standing at the end, and their health as a share of a full camp's. */
  guardsLeft: number;
  healthLeft: number;
  /** The food and gold the army's owner had from the hoard. */
  paid: number;
}

let campSnapshot: string | null = null;

/** A match with guarded camps and nothing else on the map but the two Great Halls; the ground round the first player's camp is cleared. */
function campArena(): GameState {
  if (!campSnapshot) {
    const cfg = defaultConfig();
    cfg.seed = 4242;
    cfg.mapType = 'steppe';
    cfg.popCap = 300;
    cfg.camps = true;
    cfg.players = [
      { name: 'A', team: 0, color: 0, faction: 'valemark', ai: 0 },
      { name: 'B', team: 1, color: 1, faction: 'valemark', ai: 0 },
    ];
    const s = createGame(cfg);
    const camp = s.camps.find((c) => c.home === 0);
    if (!camp) throw new Error('arena: the map has no camps');
    for (const e of s.ents) if (e.k === K_UNIT && e.owner >= 0) killEntity(s, e, 0);
    // An army of any size has to be able to stand before the camp: nothing grows within 20 tiles of it.
    const { w, h } = s.map;
    const r = CAMP_R + 20;
    for (let y = Math.max(0, Math.floor(camp.y - r)); y <= Math.min(h - 1, Math.ceil(camp.y + r)); y++) {
      for (let x = Math.max(0, Math.floor(camp.x - r)); x <= Math.min(w - 1, Math.ceil(camp.x + r)); x++) {
        if ((x + 0.5 - camp.x) * (x + 0.5 - camp.x) + (y + 0.5 - camp.y) * (y + 0.5 - camp.y) > r * r) continue;
        const i = y * w + x;
        s.map.terrain[i] = T_GRASS;
        s.map.resT[i] = 0;
        s.map.resA[i] = 0;
      }
    }
    rebuildBlock(s);
    step(s, []);
    campSnapshot = serializeState(s);
  }
  return deserializeState(campSnapshot);
}

/** Send an army at the camp beside its owner's base and report how it went. A real simulation, like every fight here. */
export function campFight(army: BeastArmy, opts: CampFightOptions = {}): CampFightResult {
  const s = campArena();
  const maxTicks = Math.round((opts.maxSeconds ?? 240) * TICK_RATE);
  const micro = opts.micro ?? 'none';
  setUpPlayer(s, 0, { unit: 'militia', age: army.age, techs: army.techs, faction: army.faction, hero: heroIn(army.units), level: army.level });
  const camp = s.camps.find((c) => c.home === 0)!;
  const guards = camp.ids.map((id) => s.rt.byId.get(id)!);
  if (opts.guard) {
    Object.assign(s.rt.neutralStats.types[GUARD], opts.guard);
    for (const g of guards) g.hp = maxHpOf(s, g);
  }
  const full = guards.reduce((sum, g) => sum + maxHpOf(s, g), 0);
  const hall = s.ents.find((e) => e.k === K_BUILDING && e.owner === 0 && e.type === 'hall')!;
  // The army stands outside the ring on the side of its own hall, in rows, the way it would arrive.
  const hl = Math.sqrt((hall.x - camp.x) * (hall.x - camp.x) + (hall.y - camp.y) * (hall.y - camp.y));
  const ux = (hall.x - camp.x) / hl;
  const uy = (hall.y - camp.y) / hl;
  const all: Entity[] = [];
  const sent: Record<string, number> = {};
  let row = 0;
  let value = 0;
  for (const type in army.units) {
    if (!UNITS[type] || UNITS[type].wild) throw new Error(`arena: unknown unit ${type}`);
    const n = army.units[type];
    sent[type] = n;
    const spacing = Math.max(0.75, UNITS[type].radius * 2.7);
    const perRow = Math.max(1, Math.floor(10 / spacing));
    for (let i = 0; i < n; i++) {
      const r = row + Math.floor(i / perRow);
      const col = (i % perRow) - (Math.min(perRow, n) - 1) / 2;
      const d = CAMP_R + 1.5 + r * spacing;
      const e = adopt(s, spawnUnit(s, type, 0, camp.x + ux * d - uy * col * spacing, camp.y + uy * d + ux * col * spacing));
      all.push(e);
      value += unitValue(statsOf(s, e).cost, 1);
    }
    row += Math.ceil(n / perRow);
  }
  let bait: Entity | null = null;
  if (micro === 'bait') {
    // The outrider that draws the guards off is one of the army: it is counted in what was sent and what it cost.
    bait = spawnUnit(s, 'scout', 0, camp.x - ux * (CAMP_R - 1), camp.y - uy * (CAMP_R - 1));
    sent.scout = (sent.scout ?? 0) + 1;
    value += unitValue(statsOf(s, bait).cost, 1);
  }
  const alive = (): number[] => all.filter((u) => !u.dead).map((u) => u.id);
  const standing = (): Entity[] => guards.filter((g) => !g.dead);
  const nearestGuard = (u: Entity): Entity | null => nearest(u, standing());
  const p = s.players[0];
  const purse = p.res[FOOD] + p.res[GOLD];
  if (opts.onStart) opts.onStart(s, all, camp);
  let cmds: PlayerCommand[] = [{ p: 0, c: { t: 'attack', ids: alive(), id: guards[0].id } }];
  let tick = 0;
  for (; tick < maxTicks; tick++) {
    step(s, cmds);
    cmds = [];
    if (camp.due > 0 || alive().length === 0) break;
    if (opts.trace && tick % 100 === 99) {
      console.log(`  ${((tick + 1) / TICK_RATE).toFixed(0).padStart(3)}s  army ${alive().length}/${all.length}  guards ${standing().map((g) => Math.round(g.hp)).join(' ')}`);
    }
    if (micro === 'edge' && tick % 2 === 0) {
      // Step out of the ring when a guard is close, back in to shoot when none is.
      for (const u of all) {
        if (u.dead || UNITS[u.type].range <= 0) continue;
        const g = nearestGuard(u);
        if (!g) continue;
        const dGuard = Math.sqrt((u.x - g.x) * (u.x - g.x) + (u.y - g.y) * (u.y - g.y));
        const dc = Math.sqrt((u.x - camp.x) * (u.x - camp.x) + (u.y - camp.y) * (u.y - camp.y));
        const o = u.order;
        if (dGuard < 2.6 && u.wind === 0) {
          if (!o || o.t !== 'move') {
            const k = (CAMP_R + 1.2) / (dc || 1);
            cmds.push({ p: 0, c: { t: 'move', ids: [u.id], x: camp.x + (u.x - camp.x) * k, y: camp.y + (u.y - camp.y) * k } });
          }
        } else if ((!o || o.t !== 'attack') && dGuard >= 2.6) {
          cmds.push({ p: 0, c: { t: 'attack', ids: [u.id], id: g.id } });
        }
      }
    }
    if (bait && !bait.dead && tick % 4 === 0) {
      // Round and round just inside the ring, a quarter of a turn ahead of where the bait stands.
      const a = Math.atan2(bait.y - camp.y, bait.x - camp.x) + 0.9;
      cmds.push({ p: 0, c: { t: 'move', ids: [bait.id], x: camp.x + Math.cos(a) * (CAMP_R - 1), y: camp.y + Math.sin(a) * (CAMP_R - 1) } });
    }
  }
  const lost: Record<string, number> = {};
  let valueLost = 0;
  for (const u of all) {
    if (!u.dead) continue;
    lost[u.type] = (lost[u.type] ?? 0) + 1;
    valueLost += unitValue(s.rt.stats[0].types[u.type].cost, 1);
  }
  if (bait && bait.dead) { lost.scout = (lost.scout ?? 0) + 1; valueLost += unitValue(s.rt.stats[0].types.scout.cost, 1); }
  return {
    cleared: camp.due > 0,
    seconds: (tick + 1) / TICK_RATE,
    sent,
    lost,
    value,
    valueLost,
    guardsLeft: standing().length,
    healthLeft: standing().reduce((sum, g) => sum + g.hp, 0) / full,
    paid: p.res[FOOD] + p.res[GOLD] - purse,
  };
}
