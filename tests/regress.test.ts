// Regression tests for the problems found by the independent review of the
// simulation. Each test is small and sets up exactly the situation the review
// described. Nearly all of them failed on the code as it was before the fix;
// the few that passed there are marked "guard" and pin down behaviour next to
// a fix that must not change.
//
// Most scenarios run in an "arena": a patch of open ground cleared in a real
// game, so they do not depend on what the map generator happens to produce.

import { describe, expect, it } from 'vitest';
import * as sim from '../src/sim';
import {
  BUILDINGS, canPlace, createGame, defaultConfig, deserializeState, Entity, FACTIONS, FOOD, GameConfig, GameState,
  GOLD, hashState, K_BUILDING, K_UNIT, MAP_TYPES, normalizeConfig, PlayerCommand, rebuildBlock, refreshStats, RT_BERRY,
  RT_TREE, serializeState, spawnBuilding, spawnUnit, step, UNITS, WOOD,
} from '../src/sim';
import { fireProjectile } from '../src/sim/combat';
import { Pathfinder } from '../src/sim/path';

const FAC = ['valemark', 'thornwood', 'solari', 'stormriders'];

function humans(n = 2, teams?: number[]): GameConfig {
  const cfg = defaultConfig();
  cfg.players = [];
  for (let i = 0; i < n; i++) cfg.players.push({ name: `P${i}`, team: teams ? teams[i] : i, color: i, faction: FAC[i % 4], ai: 0 });
  return cfg;
}

function bots(levels: number[], teams?: number[], mapType = 'steppe', seed = 7): GameConfig {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = mapType;
  cfg.players = levels.map((ai, i) => ({ name: `Bot ${i}`, team: teams ? teams[i] : i, color: i, faction: FAC[i % 4], ai }));
  return cfg;
}

/** Any object as a command of player `p` (the tests send things no honest client would). */
const cmd = (p: unknown, c: unknown): PlayerCommand => ({ p, c }) as unknown as PlayerCommand;

function run(s: GameState, ticks: number, cmds: PlayerCommand[] = []): void {
  step(s, cmds);
  for (let i = 1; i < ticks; i++) step(s, []);
}

const ARENA = 17;

/**
 * A game with a 34x34 patch of open ground, far from every player's base.
 * (ax, ay) is the tile in its middle.
 */
function arena(n = 2, teams?: number[]): { s: GameState; ax: number; ay: number } {
  const cfg = humans(n, teams);
  cfg.startRes = 2;
  cfg.mapSize = 144;
  const s = createGame(cfg);
  const { w, h } = s.map;
  const reach = ARENA + 4;
  let best = -1;
  let bestN = 1e9;
  for (let cy = reach; cy < h - reach; cy += 2) {
    for (let cx = reach; cx < w - reach; cx += 2) {
      let cnt = 0;
      for (const e of s.ents) if (Math.abs(e.x - cx) < reach && Math.abs(e.y - cy) < reach) cnt += e.owner >= 0 ? 1000 : 1;
      if (cnt < bestN) { bestN = cnt; best = cy * w + cx; }
    }
  }
  if (bestN >= 1000) throw new Error('no room for an arena on this map');
  const ax = best % w;
  const ay = Math.floor(best / w);
  // Neutral things standing in the patch (a waystone, say) are taken off the map.
  s.ents = s.ents.filter((e) => {
    const out = Math.abs(e.x - ax) >= reach || Math.abs(e.y - ay) >= reach;
    if (!out) s.rt.byId.delete(e.id);
    return out;
  });
  for (let y = ay - ARENA; y < ay + ARENA; y++) {
    for (let x = ax - ARENA; x < ax + ARENA; x++) {
      const i = y * w + x;
      s.map.resT[i] = 0;
      s.map.resA[i] = 0;
      s.map.terrain[i] = 0;
    }
  }
  rebuildBlock(s);
  return { s, ax, ay };
}

function plant(s: GameState, x: number, y: number, kind = RT_TREE, amount = 100): number {
  const i = y * s.map.w + x;
  s.map.resT[i] = kind;
  s.map.resA[i] = amount;
  return i;
}

const idsOf = (s: GameState, owner: number, type: string): number[] =>
  s.ents.filter((e) => e.owner === owner && e.type === type).map((e) => e.id);
const hallOf = (s: GameState, owner: number): Entity => s.ents.find((e) => e.owner === owner && e.type === 'hall')!;
const allDone = (s: GameState, ids: number[]): boolean => ids.every((id) => !s.rt.byId.get(id)!.order);
const d2 = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/** Plain copy of everything a snapshot must carry (typed arrays as plain arrays). */
function plain(s: GameState): unknown {
  const { rt, events, map, ...rest } = s;
  void rt;
  void events;
  return JSON.parse(JSON.stringify({
    ...rest,
    map: { ...map, terrain: Array.from(map.terrain), resT: Array.from(map.resT), resA: Array.from(map.resA) },
  }));
}

// ---------------------------------------------------------------------------
describe('finding 1: malformed commands and configs never stop the game', () => {
  it('ignores junk commands without changing anything', () => {
    const a = createGame(humans());
    const b = createGame(humans());
    const vils = idsOf(a, 0, 'villager');
    const hall = hallOf(a, 0);
    const foe = hallOf(a, 1);
    const stone = a.ents.find((e) => e.type === 'waystone');
    const junk: unknown[] = [
      null, undefined, 5, 'resign', [], {}, { t: 'nope' }, { t: '__proto__' }, { t: null },
      { t: 'build', ids: vils, type: ['house'], tx: hall.tx - 5, ty: hall.ty },
      { t: 'build', ids: vils, type: ['constructor'], tx: 10, ty: 10 },
      { t: 'train', ids: [hall.id], unit: ['villager'] },
      { t: 'research', id: hall.id, tech: ['age2'] },
      { t: 'build', ids: vils, type: 'house', tx: NaN, ty: 3 },
      { t: 'build', ids: vils, type: 'house', tx: 1e308, ty: 3 },
      { t: 'build', ids: vils, type: 'house', tx: -1, ty: 3 },
      { t: 'build', ids: vils, type: 'house', tx: '3', ty: 3 },
      { t: 'build', ids: vils, type: 'waystone', tx: hall.tx - 5, ty: hall.ty },
      { t: 'move', ids: 'abc', x: 5, y: 5 },
      { t: 'move', ids: { length: 3 }, x: 5, y: 5 },
      { t: 'move', x: 5, y: 5 },
      { t: 'move', ids: vils, x: NaN, y: 3 },
      { t: 'move', ids: vils, x: Infinity, y: 3 },
      { t: 'move', ids: [null, 'x', {}, [], 1.5, -1, NaN], x: 5, y: 5 },
      { t: 'move', ids: idsOf(a, 1, 'villager'), x: 20, y: 20 },
      { t: 'attack', ids: vils, id: NaN },
      { t: 'attack', ids: vils, id: 'x' },
      { t: 'attack', ids: vils, id: vils[0] },
      { t: 'attack', id: foe.id },
      { t: 'gather', ids: vils, tile: -1 },
      { t: 'gather', ids: vils, tile: NaN },
      { t: 'gather', ids: vils, tile: 1e9 },
      { t: 'gather', ids: vils, tile: '12' },
      { t: 'farm', ids: vils, id: hall.id },
      { t: 'farm', ids: vils, id: {} },
      { t: 'assist', ids: vils, id: foe.id },
      { t: 'assist', ids: vils, id: null },
      { t: 'stop' },
      { t: 'train', unit: 'villager' },
      { t: 'train', ids: [foe.id], unit: 'villager' },
      { t: 'train', ids: [hall.id], unit: 'knight' },
      { t: 'research', id: foe.id, tech: 'age2' },
      { t: 'research', id: 'x', tech: 'age2' },
      { t: 'cancel', id: hall.id, idx: -1 },
      { t: 'cancel', id: hall.id, idx: NaN },
      { t: 'cancel', id: hall.id, idx: '0' },
      { t: 'cancel', id: foe.id, idx: 0 },
      { t: 'rally', ids: [hall.id], x: NaN, y: 1 },
      { t: 'rally', ids: [foe.id], x: 5, y: 5 },
      { t: 'delete', ids: [foe.id, ...idsOf(a, 1, 'villager')] },
      { t: 'delete', ids: 'everything' },
    ];
    if (stone) junk.push({ t: 'delete', ids: [stone.id] }, { t: 'attack', ids: vils, id: stone.id });
    // Names that exist on every object but are not buildings, units or techs.
    for (const key of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', '__defineGetter__']) {
      junk.push({ t: 'build', ids: vils, type: key, tx: 10, ty: 10 });
      junk.push({ t: 'train', ids: [hall.id], unit: key });
      junk.push({ t: 'research', id: hall.id, tech: key });
    }
    const cmds: PlayerCommand[] = junk.map((c) => cmd(0, c));
    // Senders that are not players, and entries that are not commands at all.
    for (const p of ['0', -1, 2, 0.5, NaN, null, undefined, {}]) cmds.push(cmd(p, { t: 'resign' }));
    cmds.push(null as unknown as PlayerCommand, 7 as unknown as PlayerCommand, 'x' as unknown as PlayerCommand);

    step(a, cmds);
    step(b, []);
    expect(a.players.map((p) => p.defeated)).toEqual([false, false]);
    expect(plain(a)).toEqual(plain(b));
    for (let i = 0; i < 40; i++) {
      step(a, []);
      step(b, []);
    }
    expect(hashState(a)).toBe(hashState(b));

    // A command list that is not a list is no commands.
    for (const list of [null, undefined, 'x', 5, {}]) step(a, list as unknown as PlayerCommand[]);
    expect(a.tick).toBe(b.tick + 5);
    expect(a.rt.errors).toBe(0);
  });

  it('survives a command that throws while being read, and still applies the rest of the tick', () => {
    const s = createGame(humans());
    const vil = s.ents.find((e) => e.owner === 0 && e.type === 'villager')!;
    const evil = { get t(): string { throw new Error('boom'); } };
    step(s, [cmd(0, evil), cmd(0, { t: 'move', ids: [vil.id], x: vil.x + 3, y: vil.y })]);
    expect(s.rt.errors).toBe(1);
    expect(s.rt.lastError).toContain('boom');
    expect(vil.order?.t).toBe('move');
  });

  it('reads at most MAX_IDS entries of an id list', () => {
    const s = createGame(humans());
    const [v1, v2] = s.ents.filter((e) => e.owner === 0 && e.type === 'villager');
    const filler = (n: number) => Array.from({ length: n }, (_, i) => 1000000 + i);
    step(s, [
      cmd(0, { t: 'move', ids: [...filler(512), v1.id], x: v1.x + 3, y: v1.y }),
      cmd(0, { t: 'move', ids: [...filler(511), v2.id], x: v2.x + 3, y: v2.y }),
    ]);
    expect(v1.order).toBe(null);
    expect(v2.order?.t).toBe('move');
    expect(sim.MAX_IDS).toBe(512);
  });

  it('accepts a rally target only if it is one of the player\'s own entities', () => {
    const s = createGame(humans());
    const hall = hallOf(s, 0);
    const mine = s.ents.find((e) => e.owner === 0 && e.type === 'villager')!;
    const theirs = s.ents.find((e) => e.owner === 1 && e.type === 'villager')!;
    step(s, [cmd(0, { t: 'rally', ids: [hall.id], x: hall.x + 4, y: hall.y + 4, target: theirs.id })]);
    expect(hall.rx).toBe(hall.x + 4);
    expect(hall.rId).toBe(0);
    step(s, [cmd(0, { t: 'rally', ids: [hall.id], x: hall.x + 4, y: hall.y + 4, target: 123456 })]);
    expect(hall.rId).toBe(0);
    step(s, [cmd(0, { t: 'rally', ids: [hall.id], x: hall.x + 4, y: hall.y + 4, target: 1.5 })]);
    expect(hall.rId).toBe(0);
    step(s, [cmd(0, { t: 'rally', ids: [hall.id], x: hall.x + 4, y: hall.y + 4, target: mine.id })]);
    expect(hall.rId).toBe(mine.id);
  });

  it('turns any config into a playable one', () => {
    const base = defaultConfig();
    const hostile: unknown[] = [
      null, undefined, 5, 'x', [], {},
      { ...base, players: null }, { ...base, players: 'abc' }, { ...base, players: { length: 2 } },
      { ...base, players: [null, 7, 'x'] }, { ...base, players: [] },
      {
        ...base,
        players: [
          { name: 7, team: 'a', color: {}, faction: 'constructor', ai: 99 },
          { name: '', team: -3, color: 1e9, faction: '__proto__', ai: NaN },
          { name: 'x'.repeat(500), team: 2.5, color: -1, faction: 7, ai: -2 },
        ],
      },
      { ...base, players: Array.from({ length: 40 }, () => ({ name: 'P', team: 0, color: 0, faction: 'solari', ai: 0 })) },
      { ...base, mapType: 'constructor' }, { ...base, mapType: '__proto__' }, { ...base, mapType: 7 },
      { ...base, mapSize: 12 }, { ...base, mapSize: 40 }, { ...base, mapSize: NaN }, { ...base, mapSize: -5 },
      { ...base, mapSize: 1e9 }, { ...base, mapSize: '200' },
      { ...base, seed: 'abc' }, { ...base, seed: NaN }, { ...base, seed: 1e300 },
      { ...base, popCap: -1 }, { ...base, popCap: 1e9 }, { ...base, popCap: NaN },
      { ...base, startRes: 99 }, { ...base, startRes: -1 }, { ...base, startRes: 'x' }, { ...base, reveal: 'yes' },
    ];
    for (const c of hostile) {
      const n = normalizeConfig(c as GameConfig);
      expect(Object.hasOwn(MAP_TYPES, n.mapType)).toBe(true);
      expect(n.players.length).toBeGreaterThanOrEqual(1);
      expect(n.players.length).toBeLessThanOrEqual(8);
      for (const p of n.players) {
        expect(typeof p.name === 'string' && p.name.length > 0 && p.name.length <= 24).toBe(true);
        expect(Object.hasOwn(FACTIONS, p.faction)).toBe(true);
        expect(Number.isInteger(p.team) && p.team >= 0).toBe(true);
        expect(Number.isInteger(p.color) && p.color >= 0 && p.color < 8).toBe(true);
        expect(Number.isInteger(p.ai) && p.ai >= 0 && p.ai <= 4).toBe(true);
      }
      expect(Number.isInteger(n.seed)).toBe(true);
      expect(n.mapSize === 0 || (Number.isInteger(n.mapSize) && n.mapSize >= 64 && n.mapSize <= 256)).toBe(true);
      expect(n.popCap >= 25 && n.popCap <= 300).toBe(true);
      expect([0, 1, 2]).toContain(n.startRes);
      expect(typeof n.reveal).toBe('boolean');
    }
    // The ones that used to crash or put the bases off the map, played for a while.
    for (const c of [hostile[0], hostile[6], hostile[9], hostile[10], hostile[13], hostile[16], hostile[17]]) {
      const s = createGame(c as GameConfig);
      const { w, h } = s.map;
      expect(w).toBeGreaterThanOrEqual(64);
      for (const e of s.ents) {
        expect(e.x >= 0 && e.y >= 0 && e.x < w && e.y < h).toBe(true);
        if (e.k === K_BUILDING) expect(e.tx >= 0 && e.ty >= 0 && e.tx + e.size <= w && e.ty + e.size <= h).toBe(true);
        else expect(s.rt.block[Math.floor(e.y) * w + Math.floor(e.x)]).toBe(0);
      }
      run(s, 100);
      expect(s.rt.errors).toBe(0);
    }
  });

  it('refuses to place things that are not buildings, or not on whole tiles', () => {
    const { s, ax, ay } = arena();
    expect(canPlace(s, 'house', ax, ay)).toBe(true);
    for (const key of ['constructor', '__proto__', 'toString', 'nope', '']) expect(canPlace(s, key, ax, ay)).toBe(false);
    expect(canPlace(s, ['house'] as unknown as string, ax, ay)).toBe(false);
    expect(canPlace(s, 'house', NaN, ay)).toBe(false);
    expect(canPlace(s, 'house', ax + 0.5, ay)).toBe(false);
    expect(canPlace(s, 'house', ax, Infinity)).toBe(false);
    expect(canPlace(s, 'house', -1, ay)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
describe('finding 2: groups get where they are sent, and orders always end', () => {
  it('a group walking round an obstacle does not jam at the corner', () => {
    const { s, ax, ay } = arena();
    for (let y = ay; y < ay + 4; y++) for (let x = ax; x < ax + 4; x++) plant(s, x, y);
    rebuildBlock(s);
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) ids.push(spawnUnit(s, 'militia', 0, ax - 3.5 + (i % 2) * 0.6, ay + 1.5 + Math.floor(i / 2) * 0.6).id);
    const gx = ax + 4 + 3.5;
    const gy = ay + 2;
    step(s, [cmd(0, { t: 'move', ids, x: gx, y: gy })]);
    let t = 0;
    while (!allDone(s, ids) && t++ < 20 * 40) step(s, []);
    expect(allDone(s, ids)).toBe(true);
    for (const id of ids) {
      const u = s.rt.byId.get(id)!;
      expect(d2(u.x, u.y, gx, gy)).toBeLessThan(3.5);
    }
  });

  it('a group sent onto a blocked tile spreads out next to it instead of piling onto one spot', () => {
    const { s, ax, ay } = arena();
    plant(s, ax + 8, ay);
    rebuildBlock(s);
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push(spawnUnit(s, 'militia', 0, ax - 8 + (i % 5) * 0.7, ay - 1 + Math.floor(i / 5) * 0.7).id);
    step(s, [cmd(0, { t: 'move', ids, x: ax + 8.5, y: ay + 0.5 })]);
    const dests = new Set(ids.map((id) => {
      const o = s.rt.byId.get(id)!.order;
      return o && o.t === 'move' ? `${o.x},${o.y}` : 'none';
    }));
    expect(dests.size).toBe(10);
    let t = 0;
    while (!allDone(s, ids) && t++ < 20 * 30) step(s, []);
    expect(allDone(s, ids)).toBe(true);
    for (const id of ids) {
      const u = s.rt.byId.get(id)!;
      expect(d2(u.x, u.y, ax + 8.5, ay + 0.5)).toBeLessThan(4);
    }
  });

  it('two units meeting head-on in a one-tile passage get past each other', () => {
    const { s, ax, ay } = arena();
    for (let y = ay - 16; y < ay + 16; y++) {
      for (let x = ax - 6; x <= ax + 6; x++) if (y !== ay) plant(s, x, y);
    }
    rebuildBlock(s);
    const a = spawnUnit(s, 'militia', 0, ax - 9.5, ay + 0.5);
    const b = spawnUnit(s, 'militia', 0, ax + 9.5, ay + 0.5);
    step(s, [
      cmd(0, { t: 'move', ids: [a.id], x: ax + 10.5, y: ay + 0.5 }),
      cmd(0, { t: 'move', ids: [b.id], x: ax - 10.5, y: ay + 0.5 }),
    ]);
    let t = 0;
    while ((a.order || b.order) && t++ < 20 * 40) step(s, []);
    expect(a.order).toBe(null);
    expect(b.order).toBe(null);
    expect(a.x).toBeGreaterThan(ax + 9);
    expect(b.x).toBeLessThan(ax - 9);
  });

  it('idle soldiers standing in the only way to a drop site do not shut a villager out', () => {
    const { s, ax, ay } = arena();
    const p = s.players[0];
    const granary = spawnBuilding(s, 'granary', 0, ax, ay, true);
    // Trees all round the granary except one tile on its east side, reached by a passage one tile wide.
    for (let y = ay - 1; y <= ay + 2; y++) {
      for (let x = ax - 1; x <= ax + 7; x++) {
        const inside = x >= ax && x <= ax + 1 && y >= ay && y <= ay + 1;
        const passage = y === ay && x >= ax + 2;
        if (!inside && !passage) plant(s, x, y);
      }
    }
    const bush = plant(s, ax + 11, ay, RT_BERRY, 200);
    rebuildBlock(s);
    for (let i = 0; i < 5; i++) spawnUnit(s, 'spearman', 0, ax + 2.3 + i * 0.5, ay + 0.5);
    const v = spawnUnit(s, 'villager', 0, ax + 9.5, ay + 0.5);
    const food = p.res[FOOD];
    step(s, [cmd(0, { t: 'gather', ids: [v.id], tile: bush })]);
    let t = 0;
    while (p.res[FOOD] === food && t++ < 20 * 90) step(s, []);
    expect(p.res[FOOD]).toBeGreaterThan(food);
    expect(d2(v.x, v.y, granary.x, granary.y)).toBeLessThan(3);
    expect(v.order?.t).toBe('gather');
  });

  it('a villager whose way to work stays blocked gives the order up instead of walking in place', () => {
    const { s, ax, ay } = arena(3, [0, 0, 1]);
    // The same passage, plugged by an ally's idle soldiers: those do not let anyone through.
    for (let y = ay - 1; y <= ay + 1; y++) {
      for (let x = ax - 6; x <= ax + 6; x++) if (y !== ay) plant(s, x, y);
    }
    for (let y = ay - 16; y < ay + 16; y++) if (y < ay - 1 || y > ay + 1) plant(s, ax, y);
    const tree = plant(s, ax - 10, ay);
    rebuildBlock(s);
    for (let i = 0; i < 9; i++) spawnUnit(s, 'ram', 1, ax - 2 + i * 0.5, ay + 0.5);
    const v = spawnUnit(s, 'villager', 0, ax + 9.5, ay + 0.5);
    step(s, [cmd(0, { t: 'gather', ids: [v.id], tile: tree })]);
    let t = 0;
    while (v.order && t++ < 20 * 120) step(s, []);
    expect(v.order).toBe(null);
    expect(v.x).toBeGreaterThan(ax - 6);
  });

  it('a move order to a place that cannot be reached ends (guard)', () => {
    const { s, ax, ay } = arena();
    // A sealed pocket: the target tile is free but walled in by trees.
    for (let y = ay - 2; y <= ay + 2; y++) {
      for (let x = ax - 2; x <= ax + 2; x++) if (x === ax - 2 || x === ax + 2 || y === ay - 2 || y === ay + 2) plant(s, x, y);
    }
    rebuildBlock(s);
    const u = spawnUnit(s, 'militia', 0, ax - 8.5, ay + 0.5);
    step(s, [cmd(0, { t: 'move', ids: [u.id], x: ax + 0.5, y: ay + 0.5 })]);
    let t = 0;
    while (u.order && t++ < 20 * 30) step(s, []);
    expect(u.order).toBe(null);
    // It went to the nearest tile it could reach, just outside the pocket.
    expect(d2(u.x, u.y, ax + 0.5, ay + 0.5)).toBeLessThan(4.5);
  });
});

// ---------------------------------------------------------------------------
describe('finding 3: melee units can hit a building from any side', () => {
  it('a unit that walks up to a corner of a building still damages it', () => {
    const { s, ax, ay } = arena();
    const cases: { b: Entity; u: Entity; hp: number }[] = [];
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const b = spawnBuilding(s, 'house', 1, ax + sx * 8, ay + sy * 8, true);
      // The attacker starts exactly on the building's diagonal, so the nearest tile to walk to is the corner one.
      const u = spawnUnit(s, 'militia', 0, b.x + sx * 5, b.y + sy * 5);
      cases.push({ b, u, hp: b.hp });
    }
    step(s, cases.map((c) => cmd(0, { t: 'attack', ids: [c.u.id], id: c.b.id })));
    for (let i = 0; i < 20 * 25; i++) step(s, []);
    for (const c of cases) expect(c.b.dead || c.b.hp < c.hp).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('finding 4: bots', () => {
  it('Easy bots advance beyond the Banner Age and a game between two of them ends', () => {
    const s = createGame(bots([1, 1], undefined, 'steppe', 21));
    let maxAge = 0;
    const limit = 20 * 60 * 70;
    while (s.winner === -1 && s.tick < limit) {
      step(s, []);
      if (s.tick % 200 === 0) for (const p of s.players) if (p.age > maxAge) maxAge = p.age;
    }
    expect(maxAge).toBeGreaterThanOrEqual(2);
    expect(s.winner).toBeGreaterThanOrEqual(0);
    expect(s.rt.errors).toBe(0);
  });

  it('a bot goes back to a foundation whose builders died', () => {
    const s = createGame(bots([3, 3]));
    let house: Entity | undefined;
    for (let i = 0; i < 20 * 60 * 8 && !house; i++) {
      const cmds: PlayerCommand[] = [];
      if (s.tick > 20 * 60 * 3) {
        const h = s.ents.find((e) => e.owner === 0 && e.type === 'house' && !e.built);
        if (h) {
          const builders = s.ents.filter((e) => e.owner === 0 && e.k === K_UNIT && e.order && e.order.t === 'build' && e.order.id === h.id);
          if (builders.length > 0) {
            cmds.push(cmd(0, { t: 'delete', ids: builders.map((b) => b.id) }));
            house = h;
          }
        }
      }
      step(s, cmds);
    }
    expect(house).toBeDefined();
    const h = house!;
    for (let i = 0; i < 20 * 60 * 4 && !h.built && !h.dead; i++) step(s, []);
    // Finished (or, had nobody been able to get there, cleared away): never left standing unbuilt.
    expect(h.built || h.dead).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('allied bots develop side by side and leave each other alone (guard)', () => {
    const s = createGame(bots([3, 3, 3, 3], [0, 0, 1, 1]));
    for (let i = 0; i < 20 * 60 * 9; i++) step(s, []);
    for (const p of s.players) {
      expect(p.defeated).toBe(false);
      expect(p.age).toBeGreaterThanOrEqual(1);
      expect(s.ents.filter((e) => e.owner === p.id && e.type === 'villager').length).toBeGreaterThan(18);
    }
    // Nobody is ordered to attack a teammate.
    for (const e of s.ents) {
      if (e.k !== K_UNIT || !e.order || e.order.t !== 'attack') continue;
      const t = s.rt.byId.get(e.order.id);
      if (t && t.owner >= 0) expect(s.players[t.owner].team).not.toBe(s.players[e.owner].team);
    }
    expect(s.rt.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('finding 6: Leading Shots uses how the target really moved', () => {
  function shot(vx: number, stalePrev: boolean): { tx: number; ty: number; target: Entity } {
    const { s, ax, ay } = arena();
    s.players[0].techs.leadingshots = true;
    refreshStats(s, 0);
    const archer = spawnUnit(s, 'archer', 0, ax, ay + 4);
    const target = spawnUnit(s, 'villager', 1, ax, ay);
    target.vx = vx;
    target.vy = 0;
    // What a unit pushed back by a crowd looks like: it stepped forward this tick but got nowhere last tick.
    if (stalePrev) target.px = target.x - 0.065;
    fireProjectile(s, archer, archer.x, archer.y, target, UNITS.archer.projSpeed, 0, 0, 4.5);
    const p = s.projs[s.projs.length - 1];
    return { tx: p.tx, ty: p.ty, target };
  }

  it('aims at a unit that is walking in place, not ahead of it', () => {
    const r = shot(0, true);
    expect(r.tx).toBe(r.target.x);
    expect(r.ty).toBe(r.target.y);
  });

  it('leads a unit that is really moving', () => {
    const r = shot(0.065, false); // 1.3 tiles per second
    expect(r.tx).toBeGreaterThan(r.target.x + 0.3);
    expect(r.tx).toBeLessThan(r.target.x + 1.5);
  });

  it('measures movement the same way for every unit, whatever its place in the update order', () => {
    const { s, ax, ay } = arena();
    const first = spawnUnit(s, 'villager', 0, ax - 5, ay - 2);
    const second = spawnUnit(s, 'villager', 0, ax - 5, ay + 2);
    step(s, [
      cmd(0, { t: 'move', ids: [first.id], x: ax + 8, y: ay - 2 }),
      cmd(0, { t: 'move', ids: [second.id], x: ax + 8, y: ay + 2 }),
    ]);
    for (let i = 0; i < 20; i++) step(s, []);
    const speed = UNITS.villager.speed / 20;
    for (const u of [first, second]) {
      expect(u.vx).toBeCloseTo(speed, 6);
      expect(u.vy).toBeCloseTo(0, 6);
    }
  });
});

// ---------------------------------------------------------------------------
describe('finding 7: an enemy inside minimum range does not freeze a ranged unit', () => {
  // Every unit that has a minimum range (the skirmisher lost its own in the balance pass).
  const withMinRange = Object.keys(UNITS).filter((k) => UNITS[k].minRange > 0);
  it('covers the catapult', () => {
    expect(withMinRange).toContain('catapult');
  });
  for (const type of withMinRange) {
    it(`an idle ${type} shoots the enemy it can reach`, () => {
      const { s, ax, ay } = arena();
      const c = spawnUnit(s, type, 0, ax, ay);
      spawnUnit(s, 'villager', 1, ax + 0.9, ay); // inside minimum range
      const far = spawnUnit(s, 'villager', 1, ax + 4, ay);
      const hp = far.hp;
      let flips = 0;
      let last = '';
      for (let i = 0; i < 20 * 20; i++) {
        step(s, []);
        const k = c.order ? c.order.t : 'idle';
        if (k !== last) flips++;
        last = k;
      }
      expect(far.dead || far.hp < hp).toBe(true);
      expect(flips).toBeLessThan(12);
    });
  }
});

// ---------------------------------------------------------------------------
describe('finding 8: a farm that cannot be reached', () => {
  it('the villager gives the order up', () => {
    const { s, ax, ay } = arena();
    const farm = spawnBuilding(s, 'farm', 0, ax, ay, true);
    for (let y = ay - 2; y <= ay + 4; y++) {
      for (let x = ax - 2; x <= ax + 4; x++) if (x === ax - 2 || x === ax + 4 || y === ay - 2 || y === ay + 4) plant(s, x, y);
    }
    rebuildBlock(s);
    const v = spawnUnit(s, 'villager', 0, ax - 8.5, ay + 0.5);
    step(s, [cmd(0, { t: 'farm', ids: [v.id], id: farm.id })]);
    let t = 0;
    while (v.order && t++ < 20 * 60) step(s, []);
    expect(v.order).toBe(null);
  });
});

// ---------------------------------------------------------------------------
describe('finding 9: the result is decided once per tick, by teams', () => {
  const wins = (s: GameState) => s.events.filter((e) => e.t === 'win');

  it('both sides losing their last building in the same tick is a draw', () => {
    for (const order of [[0, 1], [1, 0]]) {
      const s = createGame(humans());
      step(s, order.map((p) => cmd(p, { t: 'delete', ids: [hallOf(s, p).id] })));
      expect(s.players.map((p) => p.defeated)).toEqual([true, true]);
      expect(s.winner).toBe(-2);
      expect(wins(s)).toEqual([{ t: 'win', team: -2 }]);
    }
  });

  it('both sides resigning in the same tick is a draw', () => {
    const s = createGame(humans());
    step(s, [cmd(0, { t: 'resign' }), cmd(1, { t: 'resign' })]);
    expect(s.winner).toBe(-2);
    expect(wins(s).length).toBe(1);
    // The game is over: nothing more happens to it.
    const h = hashState(s);
    step(s, [cmd(0, { t: 'resign' })]);
    expect(s.winner).toBe(-2);
    expect(wins(s).length).toBe(0);
    expect(hashState(s)).not.toBe(h); // the tick still advances
  });

  it('one side resigning hands the game to the other team (guard)', () => {
    const s = createGame(humans());
    step(s, [cmd(1, { t: 'resign' })]);
    expect(s.winner).toBe(0);
    expect(wins(s)).toEqual([{ t: 'win', team: 0 }]);
  });

  it('a team is out only when all of its players are (guard)', () => {
    const s = createGame(humans(3, [0, 0, 1]));
    step(s, [cmd(0, { t: 'resign' })]);
    expect(s.winner).toBe(-1);
    expect(wins(s).length).toBe(0);
    step(s, [cmd(1, { t: 'resign' })]);
    expect(s.winner).toBe(1);
    expect(wins(s)).toEqual([{ t: 'win', team: 1 }]);
  });
});

// ---------------------------------------------------------------------------
describe('finding 10: a defeated player holds no waystone', () => {
  it('a capture in progress is dropped on defeat and a teammate starts their own', () => {
    const { s, ax, ay } = arena(3, [0, 0, 1]);
    const ws = spawnBuilding(s, 'waystone', -1, ax, ay, true);
    spawnUnit(s, 'militia', 0, ax + 3, ay + 1);
    run(s, 60);
    expect(ws.capBy).toBe(0);
    expect(ws.cap).toBeGreaterThan(0);
    spawnUnit(s, 'militia', 1, ax - 1.5, ay + 1);
    step(s, [cmd(0, { t: 'resign' })]);
    expect(ws.capBy).not.toBe(0);
    const gold = s.players[0].res[GOLD];
    run(s, 20 * 15);
    expect(ws.owner).toBe(1);
    run(s, 20 * 15);
    expect(s.players[0].res[GOLD]).toBe(gold);
    expect(s.players[1].res[GOLD]).toBeGreaterThan(0);
  });

  it('waystones a player owned go neutral when the player is defeated (guard)', () => {
    const { s, ax, ay } = arena(3, [0, 0, 1]);
    const ws = spawnBuilding(s, 'waystone', 0, ax, ay, true);
    ws.cap = 100;
    ws.capBy = 0;
    step(s, [cmd(0, { t: 'resign' })]);
    expect(ws.dead).toBe(false);
    expect(ws.owner).toBe(-1);
    expect(ws.capBy).toBe(-1);
  });
});

// ---------------------------------------------------------------------------
describe('finding 11: resources go to a drop site that takes them', () => {
  it('food is not handed in at a lumberyard remembered from the previous job', () => {
    const { s, ax, ay } = arena();
    const p = s.players[0];
    expect(BUILDINGS.lumberyard.dropoff).toEqual([WOOD]);
    const yard = spawnBuilding(s, 'lumberyard', 0, ax + 4, ay, true);
    const granary = spawnBuilding(s, 'granary', 0, ax - 10, ay + 6, true);
    const tree = plant(s, ax + 5, ay + 5);
    const bush = plant(s, ax - 3, ay + 1, RT_BERRY, 3); // only 3 food on it
    rebuildBlock(s);
    const v = spawnUnit(s, 'villager', 0, ax + 4.5, ay + 4.5);
    step(s, [cmd(0, { t: 'gather', ids: [v.id], tile: tree })]);
    let guard = 0;
    while (!(v.carry > 0 && v.drop === yard.id) && guard++ < 2000) step(s, []);
    expect(v.drop).toBe(yard.id); // on its way back to the lumberyard with wood
    const food = p.res[FOOD];
    step(s, [cmd(0, { t: 'gather', ids: [v.id], tile: bush })]);
    let at: { x: number; y: number } | null = null;
    for (let i = 0; i < 20 * 60 && !at; i++) {
      step(s, []);
      if (p.res[FOOD] !== food) at = { x: v.x, y: v.y };
    }
    expect(at).not.toBe(null);
    expect(p.res[FOOD]).toBe(food + 3);
    expect(d2(at!.x, at!.y, granary.x, granary.y)).toBeLessThan(3);
    expect(d2(at!.x, at!.y, yard.x, yard.y)).toBeGreaterThan(6);
  });
});

// ---------------------------------------------------------------------------
describe('finding 12: validation gaps', () => {
  it('a defeated player is left with no population, no housing and no research', () => {
    const s = createGame(humans());
    const hall = hallOf(s, 0);
    step(s, [cmd(0, { t: 'research', id: hall.id, tech: 'age2' })]);
    step(s, [cmd(0, { t: 'resign' }), cmd(0, { t: 'resign' }), cmd(0, { t: 'move', ids: idsOf(s, 0, 'villager'), x: 5, y: 5 })]);
    const p = s.players[0];
    expect(p.defeated).toBe(true);
    expect(p.pop).toBe(0);
    expect(p.popCap).toBe(0);
    expect(Object.keys(p.researching)).toEqual([]);
    expect(s.ents.filter((e) => e.owner === 0).length).toBe(0);
  });

  it('a foundation is no wall: it blocks only once about a third of the work is done', () => {
    const { s, ax, ay } = arena();
    const w = s.map.w;
    const builder = spawnUnit(s, 'villager', 0, ax - 3.5, ay - 1.5);
    const walker = spawnUnit(s, 'militia', 0, ax - 2.5, ay + 1);
    const squatter = spawnUnit(s, 'militia', 0, ax + 1, ay + 1.4); // stands inside the footprint
    step(s, [
      cmd(0, { t: 'build', ids: [builder.id], type: 'house', tx: ax, ty: ay }),
      cmd(0, { t: 'move', ids: [walker.id], x: ax + 8.5, y: ay + 1 }),
    ]);
    const b = s.ents.find((e) => e.owner === 0 && e.type === 'house' && !e.built)!;
    const tiles = [ay * w + ax, ay * w + ax + 1, (ay + 1) * w + ax, (ay + 1) * w + ax + 1];
    for (const t of tiles) expect(s.rt.block[t]).toBe(0);
    expect(b.solid).toBe(false);
    // The site is taken all the same: nothing else can be built on it.
    expect(canPlace(s, 'house', ax + 1, ay + 1)).toBe(false);

    // The walker goes straight across it.
    run(s, 80);
    expect(walker.x).toBeGreaterThan(ax + 2);
    expect(Math.abs(walker.y - (ay + 1))).toBeLessThan(0.5);

    const total = s.rt.stats[0].types.house.time;
    let t = 0;
    while (!b.solid && t++ < 20 * 30) step(s, []);
    expect(b.solid).toBe(true);
    expect(b.built).toBe(false);
    expect(b.bp / total).toBeGreaterThanOrEqual(0.3);
    expect(b.bp / total).toBeLessThan(0.35);
    for (const i of tiles) expect(s.rt.block[i]).not.toBe(0);
    // Whoever stood on it has been put on the nearest free tile, without that counting as movement.
    const inside = squatter.x >= ax && squatter.x < ax + 2 && squatter.y >= ay && squatter.y < ay + 2;
    expect(inside).toBe(false);
    expect(s.rt.block[Math.floor(squatter.y) * w + Math.floor(squatter.x)]).toBe(0);
    step(s, []);
    expect(Math.abs(squatter.vx) + Math.abs(squatter.vy)).toBeLessThan(0.2);

    t = 0;
    while (!b.built && t++ < 20 * 40) step(s, []);
    expect(b.built).toBe(true);
    expect(b.solid).toBe(true);
    // A snapshot keeps the difference between a blocking and a non-blocking footprint.
    const twin = deserializeState(serializeState(s));
    for (const i of tiles) expect(twin.rt.block[i]).toBe(s.rt.block[i]);
  });

  it('deleting a foundation refunds it in full only while nobody has worked on it', () => {
    const { s, ax, ay } = arena();
    const p = s.players[0];
    const builder = spawnUnit(s, 'villager', 0, ax - 2.5, ay + 0.5);
    const cost = s.rt.stats[0].types.house.cost[WOOD];
    const total = s.rt.stats[0].types.house.time;
    const wood = p.res[WOOD];
    const place = () => {
      step(s, [cmd(0, { t: 'build', ids: [builder.id], type: 'house', tx: ax, ty: ay })]);
      return s.ents.find((e) => e.owner === 0 && e.type === 'house' && !e.built && !e.dead)!;
    };
    // Laid and taken back before anyone touched it: nothing lost.
    let b = place();
    expect(p.res[WOOD]).toBe(wood - cost);
    expect(b.bp).toBe(0);
    step(s, [cmd(0, { t: 'delete', ids: [b.id] })]);
    expect(p.res[WOOD]).toBe(wood);

    // Worked on for a while: only the unbuilt share comes back.
    b = place();
    let t = 0;
    while (b.bp < total * 0.4 && t++ < 20 * 30) step(s, []);
    expect(b.bp).toBeGreaterThanOrEqual(total * 0.4);
    const share = 1 - b.bp / total;
    step(s, [cmd(0, { t: 'delete', ids: [b.id] })]);
    expect(p.res[WOOD]).toBe(wood - cost + Math.floor(cost * share));
    expect(p.res[WOOD]).toBeLessThan(wood - cost * 0.3);
  });
});

// ---------------------------------------------------------------------------
describe('finding 13: a very large group order', () => {
  const TYPES = ['militia', 'spearman', 'archer', 'skirmisher', 'scout', 'knight', 'catapult', 'ram', 'archer', 'militia'];

  /** Eight allied players; `n` units next to player `pid`'s base (rows starting `dy` tiles below it). */
  function muster(s: GameState, pid: number, n: number, dy: number): Entity[] {
    const w = s.map.w;
    const st = s.map.starts[pid];
    const out: Entity[] = [];
    for (let i = 0; i < n; i++) {
      const t = sim.nearestFreeTile(s, st.x + ((i * 7) % 15) - 7, st.y + dy + Math.floor(i / 15), 14);
      out.push(spawnUnit(s, TYPES[i % TYPES.length], pid, (t % w) + 0.5, Math.floor(t / w) + 0.5));
    }
    return out;
  }

  /** Every player sends 150 units to the base on the far side of the map: 1,200 units ordered in one tick. */
  function crossing(s: GameState): { big: Entity[]; cmds: PlayerCommand[] } {
    const big: Entity[] = [];
    const cmds: PlayerCommand[] = [];
    for (const p of s.players) {
      const mine = muster(s, p.id, 150, 4);
      big.push(...mine);
      const o = s.map.starts[(p.id + 4) % 8];
      cmds.push(cmd(p.id, { t: 'move', ids: mine.map((u) => u.id), x: o.x, y: o.y + 6 }));
    }
    return { big, cmds };
  }

  const waiting = (list: Entity[]): number => list.filter((u) => u.pw).length;

  it('1,200 units ordered across the map all have a path within half a second', () => {
    const s = createGame(humans(8, [0, 0, 0, 0, 0, 0, 0, 0]));
    const { w, h } = s.map;
    const { big, cmds } = crossing(s);
    step(s, cmds);
    expect(waiting(big)).toBeGreaterThan(400); // far more searching than one tick allows

    // A snapshot taken while hundreds of units are queueing continues identically.
    const twin = deserializeState(serializeState(s));
    expect(plain(twin)).toEqual(plain(s));

    let last = 0;
    for (let i = 0; i < 30; i++) {
      step(s, []);
      step(twin, []);
      if (waiting(big) > 0) last = i + 1;
    }
    expect(last).toBeLessThanOrEqual(10);
    expect(hashState(twin)).toBe(hashState(s));

    // Every path, whether searched or borrowed from a neighbour, stays on free ground
    // (checked between waypoints: the first leg starts wherever the crowd has pushed the unit).
    const { block } = s.rt;
    let legs = 0;
    for (const u of big) {
      if (!u.path) continue;
      for (let i = u.pi + 2; i < u.path.length; i += 2) {
        const x0 = u.path[i - 2];
        const y0 = u.path[i - 1];
        const x1 = u.path[i];
        const y1 = u.path[i + 1];
        const n = Math.ceil(d2(x0, y0, x1, y1) / 0.1);
        let clear = x1 >= 0 && y1 >= 0 && x1 < w && y1 < h;
        for (let k = 0; k <= n && clear; k++) {
          const x = x0 + ((x1 - x0) * k) / n;
          const y = y0 + ((y1 - y0) * k) / n;
          if (block[Math.floor(y) * w + Math.floor(x)] !== 0) clear = false;
        }
        expect(clear, `unit ${u.id} leg ${i / 2}`).toBe(true);
        legs++;
      }
    }
    expect(legs).toBeGreaterThan(2000);
    expect(s.rt.errors).toBe(0);
  });

  it('units waiting for a path are served first come first served, not lowest id first', () => {
    const s = createGame(humans(8, [0, 0, 0, 0, 0, 0, 0, 0]));
    // A small group created first (so it comes first in the update order) but ordered one tick later.
    const late = muster(s, 0, 40, -8);
    const { big, cmds } = crossing(s);
    step(s, cmds);
    const far = s.map.starts[3];
    step(s, [cmd(0, { t: 'move', ids: late.map((u) => u.id), x: far.x, y: far.y + 6 })]);
    // The big group asked first: while any of it still waits, no latecomer has been given a search
    // (a path of one straight leg needs none).
    expect(waiting(big)).toBeGreaterThan(0);
    expect(late.filter((u) => u.path !== null && u.path.length > 2).length).toBe(0);
    expect(waiting(late)).toBeGreaterThan(0);
    for (let i = 0; i < 12; i++) step(s, []);
    expect(waiting(big) + waiting(late)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('finding 14: pathfinder, state hash and snapshots', () => {
  it('A* returns a shortest path on random grids', () => {
    const W = 24;
    const pf = new Pathfinder(W, W);
    const DX = [1, -1, 0, 0, 1, 1, -1, -1];
    const DY = [0, 0, 1, -1, 1, -1, 1, -1];
    const shortest = (block: Uint8Array, sx: number, sy: number, gx: number, gy: number): number => {
      const dist = new Int32Array(W * W).fill(1e9);
      const done = new Uint8Array(W * W);
      dist[sy * W + sx] = 0;
      for (;;) {
        let best = -1;
        let bd = 1e9;
        for (let i = 0; i < W * W; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; best = i; }
        if (best < 0) return -1;
        if (best === gy * W + gx) return bd;
        done[best] = 1;
        const cx = best % W;
        const cy = (best - cx) / W;
        for (let d = 0; d < 8; d++) {
          const nx = cx + DX[d];
          const ny = cy + DY[d];
          if (nx < 0 || ny < 0 || nx >= W || ny >= W) continue;
          const ni = ny * W + nx;
          if (block[ni]) continue;
          const diag = DX[d] !== 0 && DY[d] !== 0;
          if (diag && (block[cy * W + nx] || block[ny * W + cx])) continue;
          const nd = bd + (diag ? 14 : 10);
          if (nd < dist[ni]) dist[ni] = nd;
        }
      }
    };
    let checked = 0;
    for (let seed = 1; seed <= 160; seed++) {
      let r = Math.imul(seed, 7919) | 0;
      const rnd = () => {
        r = (Math.imul(r, 1103515245) + 12345) | 0;
        return ((r >>> 8) & 0xffff) / 65536;
      };
      const block = new Uint8Array(W * W);
      const dens = 0.15 + rnd() * 0.25;
      for (let i = 0; i < W * W; i++) if (rnd() < dens) block[i] = 1;
      const sx = Math.floor(rnd() * W);
      const sy = Math.floor(rnd() * W);
      const gx = Math.floor(rnd() * W);
      const gy = Math.floor(rnd() * W);
      block[sy * W + sx] = 0;
      block[gy * W + gx] = 0;
      const ref = shortest(block, sx, sy, gx, gy);
      if (ref <= 0) continue;
      checked++;
      const tiles = pf.find(block, sx, sy, gx, gy, gx, gy, false, 100000)!;
      expect(tiles[tiles.length - 1]).toBe(gy * W + gx);
      let cost = 0;
      let px = sx;
      let py = sy;
      for (const t of tiles) {
        const x = t % W;
        const y = (t - x) / W;
        cost += x !== px && y !== py ? 14 : 10;
        px = x;
        py = y;
      }
      expect(cost, `grid ${seed}`).toBe(ref);
    }
    expect(checked).toBeGreaterThan(100);
  });

  it('the state hash sees every part of the state a divergence could hide in', () => {
    const s = createGame(humans());
    const hall = hallOf(s, 0);
    const vils = idsOf(s, 0, 'villager');
    // The tree nearest the hall: one the villager can walk to (the first tree on the map may be deep in a wood).
    let tree = -1;
    let treeDist = Infinity;
    for (let i = 0; i < s.map.resT.length; i++) {
      if (s.map.resT[i] !== RT_TREE) continue;
      const d = Math.abs((i % s.map.w) - hall.x) + Math.abs(Math.floor(i / s.map.w) - hall.y);
      if (d < treeDist) { treeDist = d; tree = i; }
    }
    step(s, [
      cmd(0, { t: 'build', ids: [vils[0]], type: 'house', tx: hall.tx - 4, ty: hall.ty }),
      cmd(0, { t: 'train', ids: [hall.id], unit: 'villager' }),
      cmd(0, { t: 'gather', ids: [vils[1]], tile: tree }),
      cmd(0, { t: 'move', ids: [vils[2]], x: hall.x + 6, y: hall.y + 6 }),
    ]);
    run(s, 5);
    const base = hashState(s);
    const changed = (mutate: (c: GameState) => void): boolean => {
      const c = deserializeState(serializeState(s));
      expect(hashState(c)).toBe(base);
      mutate(c);
      return hashState(c) !== base;
    };
    const ent = (c: GameState, id: number) => c.rt.byId.get(id)!;
    const house = s.ents.find((e) => e.owner === 0 && e.type === 'house')!;
    expect(house.built).toBe(false);
    expect(changed((c) => { c.winner = 0; })).toBe(true);
    expect(changed((c) => { c.players[0].age = 1; })).toBe(true);
    expect(changed((c) => { c.players[1].techs.fletching = true; })).toBe(true);
    expect(changed((c) => { c.players[1].researching.age2 = true; })).toBe(true);
    expect(changed((c) => { c.players[0].res[WOOD] += 0.25; })).toBe(true);
    expect(changed((c) => { c.players[0].popCap += 5; })).toBe(true);
    expect(changed((c) => { ent(c, house.id).bp += 0.05; })).toBe(true);
    expect(changed((c) => { ent(c, hall.id).q[0].p += 0.05; })).toBe(true);
    expect(changed((c) => { ent(c, hall.id).q[0].u = 'scout'; })).toBe(true);
    expect(changed((c) => { ent(c, hall.id).rx = 3; })).toBe(true);
    expect(changed((c) => { ent(c, vils[1]).order = null; })).toBe(true);
    expect(changed((c) => { (ent(c, vils[1]).order as { tile: number }).tile += 1; })).toBe(true);
    expect(changed((c) => { (ent(c, vils[2]).order as { x: number }).x += 0.5; })).toBe(true);
    expect(changed((c) => { ent(c, vils[2]).queue.push({ t: 'move', x: 1, y: 1 }); })).toBe(true);
    expect(changed((c) => { ent(c, vils[3]).carry += 1; })).toBe(true);
    expect(changed((c) => { ent(c, vils[3]).x += 1e-9; })).toBe(true);
    expect(changed((c) => { ent(c, vils[3]).px += 0.25; })).toBe(true);
    expect(changed((c) => { ent(c, vils[3]).ox += 0.5; })).toBe(true); // where an auto-attack chase is leashed to
    expect(changed((c) => { ent(c, house.id).nbp += 1; })).toBe(true); // builders counted last tick set the build rate
    expect(changed((c) => { c.players[0].score.built += 1; })).toBe(true);
    expect(changed((c) => { c.map.resA[tree] -= 1; })).toBe(true);
    // A shot in flight: what it will do on impact counts, not just where it is.
    const shot = { sx: 1, sy: 1, tx: 2, ty: 2, t: 0, dur: 9, owner: 0, srcId: vils[0], srcType: 'archer', extra: 0, targetId: vils[4], splash: 0 };
    expect(changed((c) => { c.projs.push({ ...shot }); })).toBe(true);
    const withShot = (over: object): number => {
      const c = deserializeState(serializeState(s));
      c.projs.push({ ...shot, ...over });
      return hashState(c);
    };
    expect(withShot({ extra: 2 })).not.toBe(withShot({}));
    expect(withShot({ srcType: 'catapult' })).not.toBe(withShot({}));
    expect(withShot({ splash: 1.5 })).not.toBe(withShot({}));
    // -0 and +0 are the same number to the simulation and to a snapshot.
    expect(changed((c) => { ent(c, vils[3]).vx = -0; ent(c, vils[3]).dx = -0; })).toBe(false);
  });

  it('the state hash covers what the bots remember, however that memory is laid out', () => {
    const s = createGame(bots([3, 2]));
    run(s, 300);
    const base = hashState(s);
    const twin = (): GameState => {
      const c = deserializeState(serializeState(s));
      expect(hashState(c)).toBe(base);
      return c;
    };
    expect(s.players[0].aiState.n).toBeGreaterThan(0);
    let c = twin();
    c.players[0].aiState.wave += 1;
    expect(hashState(c)).not.toBe(base);
    c = twin();
    c.players[1].aiState.waveIds.push(7);
    expect(hashState(c)).not.toBe(base);
    c = twin();
    c.players[1].aiState.noRes[2] += 20;
    expect(hashState(c)).not.toBe(base);
    c = twin();
    c.players[0].aiState.orph['12'] = 1;
    expect(hashState(c)).not.toBe(base);
    // The same memory written down differently is the same memory: member
    // order and members that are undefined (a snapshot drops those) do not count.
    c = twin();
    const mem = c.players[0].aiState;
    const again: Record<string, unknown> = { gone: undefined };
    for (const k of Object.keys(mem).reverse()) again[k] = mem[k];
    c.players[0].aiState = again;
    expect(hashState(c)).toBe(base);
  });

  it('snapshots store resource amounts low byte first (guard: the old code did too on a little-endian machine)', () => {
    const s = createGame(humans());
    let tile = -1;
    for (let i = 0; i < s.map.resT.length && tile < 0; i++) if (s.map.resT[i] === RT_TREE) tile = i;
    s.map.resA[tile] = 0x1234;
    const raw = JSON.parse(serializeState(s));
    const bytes = Uint8Array.from(atob(raw.map.resA), (ch) => ch.charCodeAt(0));
    expect(bytes.length).toBe(s.map.resA.length * 2);
    expect(bytes[tile * 2]).toBe(0x34);
    expect(bytes[tile * 2 + 1]).toBe(0x12);
    expect(deserializeState(serializeState(s)).map.resA[tile]).toBe(0x1234);
  });

  it('a snapshot of a busy game restores every field and stays in step (guard)', () => {
    const a = createGame(bots([3, 2], undefined, 'steppe', 5));
    for (let i = 0; i < 20 * 60 * 6; i++) step(a, []);
    const b = deserializeState(serializeState(a));
    expect(plain(b)).toEqual(plain(a));
    for (let i = 0; i < 1200; i++) {
      step(a, []);
      step(b, []);
      if (i % 100 === 0) expect(hashState(b)).toBe(hashState(a));
    }
    expect(plain(b)).toEqual(plain(a));
  });
});

// ---------------------------------------------------------------------------
describe('finding 15: a group lines up the same way whichever side it comes from', () => {
  // Two equal groups sent at each other did not line up alike: the box was filled from the top of the map for
  // both, so the one that came from the north had its short row in front and the one from the south had it
  // behind, and of two groups of five the northern one won two fights in three (docs/BALANCE.md, "The outriders").
  // Seven soldiers, strewn about; every offset is a sum of halves, so that the group turned round is exact.
  const OFFS = [[0, 0], [0.75, 0.125], [-0.625, 0.25], [0.25, 0.75], [-0.25, -0.75], [1.125, -0.375], [-1.25, 0]];

  /**
   * Group A stands round (px + fromX, py + fromY) and is sent to (px + toX, py + toY); group B is A turned
   * by half a circle about (px, py), and so is the place it is sent to. Returns where every soldier was told
   * to go, as an offset from (px, py), A's and B's in the same order.
   */
  function sendBoth(
    s: GameState, px: number, py: number, fromX: number, fromY: number, toX: number, toY: number,
  ): { a: { x: number; y: number }[]; b: { x: number; y: number }[] } {
    const a: number[] = [];
    const b: number[] = [];
    for (const [ox, oy] of OFFS) {
      a.push(spawnUnit(s, 'militia', 0, px + fromX + ox, py + fromY + oy).id);
      b.push(spawnUnit(s, 'militia', 1, px - fromX - ox, py - fromY - oy).id);
    }
    step(s, [cmd(0, { t: 'move', ids: a, x: px + toX, y: py + toY }), cmd(1, { t: 'move', ids: b, x: px - toX, y: py - toY })]);
    const told = (ids: number[]) => ids.map((id) => {
      const o = s.rt.byId.get(id)!.order;
      if (!o || o.t !== 'move') throw new Error('a soldier of the group has no move order');
      return { x: o.x - px, y: o.y - py };
    });
    return { a: told(a), b: told(b) };
  }

  // (No place of a box, and no spare place round it, lies on the line between two tiles for these goals: a
  // place on such a line is in one tile for a group and in the tile next to it for the group turned round.)
  const WAYS: { name: string; from: [number, number]; to: [number, number] }[] = [
    { name: 'down the map', from: [0.5, -9], to: [1.23, -2.37] },
    { name: 'up the map', from: [-0.5, 9], to: [0.73, 3.27] },
    { name: 'to the right, level with its goal', from: [-9, 0], to: [-2.37, 0] },
    { name: 'to the left, level with its goal', from: [9, 0], to: [3.27, 0] },
    { name: 'down and to the left', from: [7, -6], to: [2.23, -1.73] },
    { name: 'up and to the right, more across than up', from: [-9, 3], to: [-2.23, 0.73] },
  ];

  it('two groups, each the other turned by half a circle, are told to go to places that are each other\'s turned round', () => {
    for (const way of WAYS) {
      const { s, ax, ay } = arena();
      const { a, b } = sendBoth(s, ax + 0.5, ay + 0.5, way.from[0], way.from[1], way.to[0], way.to[1]);
      for (let i = 0; i < a.length; i++) {
        expect(a[i].x + b[i].x, `${way.name}, soldier ${i}`).toBeCloseTo(0, 6);
        expect(a[i].y + b[i].y, `${way.name}, soldier ${i}`).toBeCloseTo(0, 6);
      }
      // And no two soldiers of a group are sent to one place.
      expect(new Set(a.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`)).size, way.name).toBe(a.length);
    }
  });

  it('the row in front is the full one and the short row is at the back, for a group going either way', () => {
    for (const way of WAYS.slice(0, 2)) {
      const { s, ax, ay } = arena();
      const { a, b } = sendBoth(s, ax + 0.5, ay + 0.5, way.from[0], way.from[1], way.to[0], way.to[1]);
      for (const [told, fromY] of [[a, way.from[1]], [b, -way.from[1]]] as const) {
        // Rows by how far along its way a soldier is sent: three rows, of three, three and one.
        const ahead = fromY < 0 ? 1 : -1; // down the map is ahead for a group that comes from the north
        const rows = [...new Set(told.map((p) => Math.round(p.y * ahead * 1000)))].sort((p, q) => q - p);
        expect(rows.length, way.name).toBe(3);
        const count = rows.map((r) => told.filter((p) => Math.round(p.y * ahead * 1000) === r).length);
        expect(count, `${way.name}: front, middle, back`).toEqual([3, 3, 1]);
      }
    }
  });

  it('a soldier whose place in the box is taken by a tree gets a spare place that is the other group\'s turned round', () => {
    for (const way of WAYS) {
      const { s, ax, ay } = arena();
      // A tree on the place in the front corner of A's box, and its image on B's. (A tile turned by half a
      // circle about the middle of tile (ax, ay) is a tile.)
      const spacing = UNITS.militia.radius * 2 + 0.22;
      const ahead = Math.abs(way.to[1] - way.from[1]) > 1e-9 ? (way.to[1] > way.from[1] ? 1 : -1) : (way.to[0] > way.from[0] ? 1 : -1);
      const tx = Math.floor(ax + 0.5 + way.to[0] + ahead * spacing);
      const ty = Math.floor(ay + 0.5 + way.to[1] + ahead * spacing);
      plant(s, tx, ty);
      plant(s, 2 * ax - tx, 2 * ay - ty);
      rebuildBlock(s);
      const { a, b } = sendBoth(s, ax + 0.5, ay + 0.5, way.from[0], way.from[1], way.to[0], way.to[1]);
      for (let i = 0; i < a.length; i++) {
        expect(a[i].x + b[i].x, `${way.name}, soldier ${i}`).toBeCloseTo(0, 6);
        expect(a[i].y + b[i].y, `${way.name}, soldier ${i}`).toBeCloseTo(0, 6);
        // Nobody is sent onto the tree.
        expect(Math.floor(ax + 0.5 + a[i].x) === tx && Math.floor(ay + 0.5 + a[i].y) === ty, way.name).toBe(false);
      }
      expect(new Set(a.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`)).size, way.name).toBe(a.length);
    }
  });
});
