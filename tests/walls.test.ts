// Walls and gates: laying a line, who may walk where, how an army gets in,
// and that all of it survives a snapshot. Every scenario runs on a cleared
// patch of a real map. Costs, build times and hit points are read from the
// definitions, so a balance change does not break a test about behaviour.

import { describe, expect, it } from 'vitest';
import {
  blockFor, BUILDINGS, canPlace, countBuildings, createGame, defaultConfig, deserializeState, ensureRegions, Entity,
  GameState, hashState, K_BUILDING, maxHpOf, PlayerCommand, rebuildBlock, serializeState, solidify, spawnBuilding,
  spawnUnit, STANCE_HOLD, step, viewTeam, WALL_MAX, wallLine, WOOD,
} from '../src/sim';
import { killEntity } from '../src/sim/combat';
import { PATH_BUDGET, PATH_OK, pathToPoint } from '../src/sim/move';

const FAC = ['valemark', 'thornwood', 'solari'];
const ARENA = 17;

/**
 * A three-player game: players 0 and 1 are allies (team 0), player 2 is their
 * enemy (team 1). Nobody is a bot. (ax, ay) is the middle tile of a 34x34
 * patch of open ground far from every base.
 */
function arena(): { s: GameState; ax: number; ay: number } {
  const cfg = defaultConfig();
  cfg.players = [];
  for (let i = 0; i < 3; i++) cfg.players.push({ name: `P${i}`, team: i < 2 ? 0 : 1, color: i, faction: FAC[i], ai: 0 });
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
  for (const p of s.players) p.res = [5000, 5000, 5000, 5000];
  // The Banner Age, so that stone walls and gates may be built.
  for (const p of s.players) p.age = 1;
  return { s, ax, ay };
}

/** Any object as a command of player `p` (the tests send things no honest client would). */
const cmd = (p: unknown, c: unknown): PlayerCommand => ({ p, c }) as unknown as PlayerCommand;

function run(s: GameState, ticks: number, cmds: PlayerCommand[] = []): void {
  step(s, cmds);
  for (let i = 1; i < ticks; i++) step(s, []);
}

const costOf = (s: GameState, pid: number, type: string): number[] => s.rt.stats[pid].types[type].cost;
const buildingsOf = (s: GameState, pid: number, type: string): Entity[] =>
  s.ents.filter((e) => e.k === K_BUILDING && e.owner === pid && e.type === type && !e.dead);
const at = (s: GameState, tx: number, ty: number): Entity | undefined => s.rt.byId.get(s.rt.bgrid[ty * s.map.w + tx]);

interface Box { x0: number; y0: number; x1: number; y1: number; segs: Entity[] }

/**
 * A finished ring of `type` along the edge of the tile rectangle (x0,y0) to
 * (x1,y1). `open` lists tiles (as "x,y") to leave out; `gates` lists tiles
 * that get a finished gate instead.
 */
function ring(
  s: GameState, owner: number, type: string, x0: number, y0: number, x1: number, y1: number, open: string[] = [], gates: string[] = [],
): Box {
  const segs: Entity[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (x !== x0 && x !== x1 && y !== y0 && y !== y1) continue;
      const key = `${x},${y}`;
      if (open.indexOf(key) >= 0) continue;
      segs.push(spawnBuilding(s, gates.indexOf(key) >= 0 ? 'gate' : type, owner, x, y, true));
    }
  }
  return { x0, y0, x1, y1, segs };
}

/** Strictly inside the ring (not on a wall tile)? */
const inside = (b: Box, e: Entity): boolean => e.x >= b.x0 + 1 && e.x < b.x1 && e.y >= b.y0 + 1 && e.y < b.y1;
/** Is the point outside the ring and off its tiles? */
const offRing = (b: Box, x: number, y: number): boolean => x < b.x0 || x >= b.x1 + 1 || y < b.y0 || y >= b.y1 + 1;
const outside = (b: Box, e: Entity): boolean => offRing(b, e.x, e.y);

/** Where a fresh path of unit `e` to (x,y) ends. */
function pathEnd(s: GameState, e: Entity, x: number, y: number): { x: number; y: number } {
  e.path = null;
  e.pw = false;
  s.rt.pathBudget = PATH_BUDGET;
  expect(pathToPoint(s, e, x, y)).toBe(PATH_OK);
  const p = e.path as unknown as number[];
  const end = { x: p[p.length - 2], y: p[p.length - 1] };
  e.path = null;
  return end;
}

/** The standard scene: a stone ring of player 0 around (ax, ay) with a gate in the middle of its east side. */
function fort(): { s: GameState; ax: number; ay: number; box: Box; gate: Entity } {
  const { s, ax, ay } = arena();
  const box = ring(s, 0, 'wall', ax - 3, ay - 3, ax + 3, ay + 3, [], [`${ax + 3},${ay}`]);
  const gate = at(s, ax + 3, ay) as Entity;
  expect(gate.type).toBe('gate');
  return { s, ax, ay, box, gate };
}

// ---------------------------------------------------------------------------
describe('laying a line', () => {
  it('a line is rasterised tile by tile with no diagonal gaps', () => {
    expect(wallLine(4, 7, 4, 7)).toEqual([4, 7]);
    expect(wallLine(2, 5, 6, 5)).toEqual([2, 5, 3, 5, 4, 5, 5, 5, 6, 5]);
    expect(wallLine(6, 5, 2, 5)).toEqual([6, 5, 5, 5, 4, 5, 3, 5, 2, 5]);
    for (const [x0, y0, x1, y1] of [[0, 0, 9, 9], [3, 12, 10, 1], [20, 4, 2, 9], [5, 5, 6, 30], [9, 9, 0, 0]]) {
      const l = wallLine(x0, y0, x1, y1);
      // Every tile shares an edge with the one before it, so nothing can slip through a corner.
      for (let i = 2; i < l.length; i += 2) {
        expect(Math.abs(l[i] - l[i - 2]) + Math.abs(l[i + 1] - l[i - 1])).toBe(1);
      }
      expect(l.length / 2).toBe(Math.abs(x1 - x0) + Math.abs(y1 - y0) + 1);
      expect(l.slice(0, 2)).toEqual([x0, y0]);
      expect(l.slice(-2)).toEqual([x1, y1]);
    }
    // Never more than the cap, however long the drag.
    expect(wallLine(0, 0, 4000, 3000).length).toBe(WALL_MAX * 2);
  });

  it('places one foundation on every free tile of the line, charges each, and leaves out what is in the way', () => {
    const { s, ax, ay } = arena();
    const v = spawnUnit(s, 'villager', 0, ax - 7.5, ay + 1.5);
    // In the way: somebody else's finished segment, a foundation, and a tree.
    spawnBuilding(s, 'palisade', 1, ax - 2, ay, true);
    spawnBuilding(s, 'house', 0, ax + 1, ay - 1, false);
    s.map.resT[ay * s.map.w + ax + 4] = 1;
    s.map.resA[ay * s.map.w + ax + 4] = 100;
    rebuildBlock(s);
    const cost = costOf(s, 0, 'palisade');
    const before = s.players[0].res.slice();
    step(s, [cmd(0, { t: 'wall', ids: [v.id], type: 'palisade', x0: ax - 5, y0: ay, x1: ax + 5, y1: ay })]);
    const laid = buildingsOf(s, 0, 'palisade');
    // Eleven tiles, less the segment, the two house tiles... the house is two wide: one of its tiles is on the line.
    const free: number[] = [];
    for (let x = ax - 5; x <= ax + 5; x++) if (x !== ax - 2 && x !== ax + 4 && !(x >= ax + 1 && x <= ax + 2)) free.push(x);
    expect(BUILDINGS.house.size).toBe(2);
    expect(laid.map((e) => e.tx)).toEqual(free);
    for (const e of laid) {
      expect(e.ty).toBe(ay);
      expect(e.built).toBe(false);
      expect(e.solid).toBe(false);
    }
    for (let r = 0; r < 4; r++) expect(s.players[0].res[r]).toBe(before[r] - cost[r] * free.length);
    expect(cost[WOOD]).toBeGreaterThan(0);
    // The builder has the whole line as its work, in order.
    expect(v.order).toEqual({ t: 'build', id: laid[0].id });
    expect(v.queue.map((o) => (o.t === 'build' ? o.id : -1))).toEqual(laid.slice(1).map((e) => e.id));
    expect(s.rt.errors).toBe(0);
  });

  it('stops at the cap of segments for one line', () => {
    const { s, ax, ay } = arena();
    const v = spawnUnit(s, 'villager', 0, ax + 0.5, ay - 4.5);
    // A diagonal across the patch is 65 tiles as a staircase.
    step(s, [cmd(0, { t: 'wall', ids: [v.id], type: 'palisade', x0: ax - 16, y0: ay - 16, x1: ax + 16, y1: ay + 16 })]);
    const laid = buildingsOf(s, 0, 'palisade');
    expect(laid.length).toBe(WALL_MAX);
    // The far end was not reached.
    expect(at(s, ax + 16, ay + 16)).toBeUndefined();
    expect(s.players[0].res[WOOD]).toBe(5000 - WALL_MAX * costOf(s, 0, 'palisade')[WOOD]);
    expect(s.rt.errors).toBe(0);
  });

  it('a line the player cannot pay for in full stops part-way, with one note', () => {
    const { s, ax, ay } = arena();
    const v = spawnUnit(s, 'villager', 0, ax - 7.5, ay + 1.5);
    const c = costOf(s, 0, 'palisade')[WOOD];
    s.players[0].res[WOOD] = c * 3 + c - 1;
    step(s, [cmd(0, { t: 'wall', ids: [v.id], type: 'palisade', x0: ax - 5, y0: ay, x1: ax + 4, y1: ay })]);
    const laid = buildingsOf(s, 0, 'palisade');
    expect(laid.map((e) => e.tx)).toEqual([ax - 5, ax - 4, ax - 3]);
    expect(s.players[0].res[WOOD]).toBe(c - 1);
    expect(s.events.filter((e) => e.t === 'note' && e.player === 0).length).toBe(1);
    // With nothing at all, nothing is laid and the builder keeps what it was doing.
    const before = s.ents.length;
    step(s, [cmd(0, { t: 'wall', ids: [v.id], type: 'palisade', x0: ax - 5, y0: ay + 5, x1: ax + 4, y1: ay + 5 })]);
    expect(s.ents.length).toBe(before);
    expect(v.order).toEqual({ t: 'build', id: laid[0].id });
    expect(s.rt.errors).toBe(0);
  });

  it('builders finish a line longer than an order queue, each starting on its own stretch', () => {
    const { s, ax, ay } = arena();
    const a = spawnUnit(s, 'villager', 0, ax - 12.5, ay + 1.5);
    const b = spawnUnit(s, 'villager', 0, ax + 12.5, ay + 1.5);
    step(s, [cmd(0, { t: 'wall', ids: [a.id, b.id], type: 'palisade', x0: ax - 14, y0: ay, x1: ax + 15, y1: ay })]);
    const laid = buildingsOf(s, 0, 'palisade');
    expect(laid.length).toBe(30);
    expect(a.order).toEqual({ t: 'build', id: laid[0].id });
    expect(b.order).toEqual({ t: 'build', id: laid[15].id });
    const each = s.rt.stats[0].types.palisade.time * 20;
    // Two builders, thirty segments, and the walk along the line.
    let ticks = 0;
    while (laid.some((e) => !e.built) && ticks < each * 30) { step(s, []); ticks++; }
    expect(laid.every((e) => e.built && e.solid && !e.dead)).toBe(true);
    expect(ticks).toBeLessThan(each * 15 + 1500);
    expect(s.rt.walls).toBe(30);
    // They do not wander off to other work when the line is done.
    run(s, 40);
    expect(a.order).toBeNull();
    expect(b.order).toBeNull();
    expect(s.rt.errors).toBe(0);
  });

  it('junk wall commands are ignored and never throw', () => {
    const { s, ax, ay } = arena();
    const v = spawnUnit(s, 'villager', 0, ax - 7.5, ay + 1.5);
    const m = spawnUnit(s, 'militia', 0, ax - 7.5, ay + 2.5);
    const foe = spawnUnit(s, 'villager', 2, ax + 7.5, ay + 1.5);
    const ok = { t: 'wall', ids: [v.id], type: 'palisade', x0: ax - 5, y0: ay, x1: ax + 4, y1: ay };
    const junk: unknown[] = [
      { ...ok, type: 'gate' }, // a gate is not laid as a line
      { ...ok, type: 'hall' },
      { ...ok, type: 'constructor' },
      { ...ok, type: '__proto__' },
      { ...ok, type: 7 },
      { ...ok, type: undefined },
      { ...ok, x0: NaN },
      { ...ok, y1: Infinity },
      { ...ok, x1: '12' },
      { ...ok, x0: -1 },
      { ...ok, y0: s.map.h },
      { ...ok, x1: 1e9 },
      { ...ok, y1: undefined },
      { ...ok, ids: [] },
      { ...ok, ids: 'all' },
      { ...ok, ids: null },
      { ...ok, ids: [m.id] }, // soldiers do not build
      { ...ok, ids: [foe.id] }, // somebody else's villager
      { ...ok, ids: [999999, -4, 1.5, NaN] },
      { t: 'wall' },
    ];
    const res = s.players[0].res.slice();
    const n = s.ents.length;
    for (const j of junk) step(s, [cmd(0, j)]);
    // A stone wall before the Banner Age.
    s.players[0].age = 0;
    step(s, [cmd(0, { ...ok, type: 'wall' })]);
    // A defeated player and a player that does not exist.
    step(s, [cmd(7, ok), cmd(-1, ok), cmd('0', ok)]);
    expect(s.ents.length).toBe(n);
    expect(s.players[0].res).toEqual(res);
    expect(v.order).toBeNull();
    expect(s.rt.errors).toBe(0);
    // The honest command still works afterwards.
    step(s, [cmd(0, ok)]);
    expect(buildingsOf(s, 0, 'palisade').length).toBe(10);
  });
});

// ---------------------------------------------------------------------------
describe('who may pass', () => {
  it('a closed ring is out of reach for an enemy and open to the owner and to allies through the gate', () => {
    const { s, ax, ay, box } = fort();
    const own = spawnUnit(s, 'villager', 0, ax + 8.5, ay + 1.5);
    const ally = spawnUnit(s, 'villager', 1, ax + 8.5, ay - 1.5);
    const foe = spawnUnit(s, 'villager', 2, ax + 8.5, ay + 0.5);
    const cx = ax + 0.5;
    const cy = ay + 0.5;
    // Path results: the team's paths end at the point asked for, the enemy's as near as it gets, outside.
    expect(pathEnd(s, own, cx, cy)).toEqual({ x: cx, y: cy });
    expect(pathEnd(s, ally, cx, cy)).toEqual({ x: cx, y: cy });
    const end = pathEnd(s, foe, cx, cy);
    expect(offRing(box, end.x, end.y)).toBe(true);
    // The team has a grid of its own, the enemy uses the common one, on which the gate is shut.
    expect(viewTeam(s, 0)).toBe(0);
    expect(viewTeam(s, 1)).toBe(0);
    expect(viewTeam(s, 2)).toBe(-1);
    const gi = ay * s.map.w + ax + 3;
    expect(blockFor(s, 0)[gi]).toBe(0);
    expect(blockFor(s, -1)[gi]).not.toBe(0);
    const mine = ensureRegions(s, 0);
    const theirs = ensureRegions(s, -1);
    const ci = ay * s.map.w + ax;
    const oi = ay * s.map.w + ax + 8;
    expect(mine[ci]).toBe(mine[oi]);
    expect(theirs[ci]).not.toBe(theirs[oi]);
    // And by walking it.
    step(s, [
      cmd(0, { t: 'move', ids: [own.id], x: cx, y: cy }),
      cmd(1, { t: 'move', ids: [ally.id], x: cx, y: cy + 1 }),
      cmd(2, { t: 'move', ids: [foe.id], x: cx, y: cy - 1 }),
    ]);
    for (let i = 0; i < 400; i++) {
      step(s, []);
      expect(outside(box, foe)).toBe(true);
    }
    expect(inside(box, own)).toBe(true);
    expect(inside(box, ally)).toBe(true);
    // The enemy went as near as it could and stopped.
    expect(foe.order).toBeNull();
    expect(Math.abs(foe.x - cx) + Math.abs(foe.y - cy)).toBeLessThan(8);
    expect(s.rt.errors).toBe(0);
  });

  it('a group ordered in walks through the gate, and back out again', () => {
    const { s, ax, ay, box } = fort();
    const men: Entity[] = [];
    for (let i = 0; i < 6; i++) men.push(spawnUnit(s, 'militia', 0, ax + 8.5 + (i % 2), ay - 1.5 + Math.floor(i / 2)));
    const ids = men.map((e) => e.id);
    run(s, 500, [cmd(0, { t: 'move', ids, x: ax + 0.5, y: ay + 0.5 })]);
    expect(men.every((e) => inside(box, e))).toBe(true);
    run(s, 500, [cmd(0, { t: 'move', ids, x: ax + 10.5, y: ay + 0.5 })]);
    expect(men.every((e) => outside(box, e))).toBe(true);
    expect(men.every((e) => e.x > ax + 7)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a destroyed gate opens the way for everyone', () => {
    const { s, ax, ay, box, gate } = fort();
    const foe = spawnUnit(s, 'villager', 2, ax + 8.5, ay + 0.5);
    const cx = ax + 0.5;
    const cy = ay + 0.5;
    killEntity(s, gate, 0);
    // The team's own grid went with its last gate: everybody is back on the common one.
    expect(viewTeam(s, 0)).toBe(-1);
    expect(blockFor(s, 0)).toBe(s.rt.block);
    expect(s.rt.block[ay * s.map.w + ax + 3]).toBe(0);
    expect(pathEnd(s, foe, cx, cy)).toEqual({ x: cx, y: cy });
    run(s, 400, [cmd(2, { t: 'move', ids: [foe.id], x: cx, y: cy })]);
    expect(inside(box, foe)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('an enemy standing in a gateway is put outside when the gate closes; the team stays where it is', () => {
    const { s, ax, ay } = arena();
    for (let y = ay - 4; y <= ay + 4; y++) if (y !== ay) spawnBuilding(s, 'wall', 0, ax, y, true);
    const gate = spawnBuilding(s, 'gate', 0, ax, ay, false);
    const foe = spawnUnit(s, 'villager', 2, ax + 0.5, ay + 0.5);
    const own = spawnUnit(s, 'villager', 0, ax + 0.3, ay + 0.6);
    const ally = spawnUnit(s, 'villager', 1, ax + 0.7, ay + 0.4);
    // An unfinished gate blocks nobody.
    run(s, 5);
    expect(viewTeam(s, 0)).toBe(-1);
    expect(Math.floor(foe.x) === ax && Math.floor(foe.y) === ay).toBe(true);
    const stood = [own.x, own.y, ally.x, ally.y];
    solidify(s, gate);
    expect(Math.floor(foe.x) === ax && Math.floor(foe.y) === ay).toBe(false);
    expect(s.rt.block[Math.floor(foe.y) * s.map.w + Math.floor(foe.x)]).toBe(0);
    expect([own.x, own.y, ally.x, ally.y]).toEqual(stood);
    run(s, 60);
    // Nothing pushes the team's units out of their own gateway, and the enemy does not get back in.
    expect(Math.floor(own.x) === ax && Math.floor(own.y) === ay).toBe(true);
    expect(Math.floor(foe.x) === ax && Math.floor(foe.y) === ay).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('regions and paths follow segments as they are built and as they fall', () => {
    const { s, ax, ay } = arena();
    // A stone ring with a three-tile opening in its east side.
    const gap = [`${ax + 3},${ay - 1}`, `${ax + 3},${ay}`, `${ax + 3},${ay + 1}`];
    const box = ring(s, 0, 'wall', ax - 3, ay - 3, ax + 3, ay + 3, gap);
    const cx = ax + 0.5;
    const cy = ay + 0.5;
    const builders = [-1, 0, 1].map((d) => spawnUnit(s, 'villager', 0, ax + 4.5, ay + d + 0.5));
    const foe = spawnUnit(s, 'villager', 2, ax + 15.5, ay + 0.5);
    expect(pathEnd(s, foe, cx, cy)).toEqual({ x: cx, y: cy });
    step(s, [
      cmd(0, { t: 'wall', ids: builders.map((e) => e.id), type: 'palisade', x0: ax + 3, y0: ay - 1, x1: ax + 3, y1: ay + 1 }),
      cmd(2, { t: 'move', ids: [foe.id], x: cx, y: cy }),
    ]);
    const segs = buildingsOf(s, 0, 'palisade');
    expect(segs.length).toBe(3);
    // Foundations do not block: the way in is still there.
    expect(pathEnd(s, foe, cx, cy)).toEqual({ x: cx, y: cy });
    let ticks = 0;
    while (!segs.every((e) => e.solid) && ticks < 400) { step(s, []); ticks++; }
    // A good part of the work in, they block, long before they are finished.
    expect(segs.every((e) => e.solid)).toBe(true);
    expect(segs.every((e) => !e.built)).toBe(true);
    expect(s.rt.walls).toBe(box.segs.length + 3);
    const reg = ensureRegions(s, -1);
    expect(reg[ay * s.map.w + ax]).not.toBe(reg[Math.floor(foe.y) * s.map.w + Math.floor(foe.x)]);
    const shut = pathEnd(s, foe, cx, cy);
    expect(offRing(box, shut.x, shut.y)).toBe(true);
    // The enemy was on its way in when the gap closed: it ends up outside.
    for (let i = 0; i < 500; i++) {
      step(s, []);
      expect(outside(box, foe)).toBe(true);
    }
    expect(segs.every((e) => e.built)).toBe(true);
    expect(foe.order).toBeNull();
    // One segment falls: the way is open again.
    killEntity(s, segs[1], 0);
    expect(s.rt.walls).toBe(box.segs.length + 2);
    const reg2 = ensureRegions(s, -1);
    expect(reg2[ay * s.map.w + ax]).toBe(reg2[Math.floor(foe.y) * s.map.w + Math.floor(foe.x)]);
    expect(pathEnd(s, foe, cx, cy)).toEqual({ x: cx, y: cy });
    run(s, 400, [cmd(2, { t: 'move', ids: [foe.id], x: cx, y: cy })]);
    expect(inside(box, foe)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('gates', () => {
  it('a gate built on a finished segment of the player takes its place; the gap is open until the gate stands', () => {
    const { s, ax, ay } = arena();
    for (let y = ay - 4; y <= ay + 4; y++) spawnBuilding(s, 'palisade', 0, ax, y, true);
    const v = spawnUnit(s, 'villager', 0, ax + 1.5, ay + 0.5);
    const old = at(s, ax, ay) as Entity;
    const cost = costOf(s, 0, 'gate');
    const before = s.players[0].res.slice();
    const walls = s.rt.walls;
    step(s, [cmd(0, { t: 'build', ids: [v.id], type: 'gate', tx: ax, ty: ay })]);
    expect(old.dead).toBe(true);
    const gate = buildingsOf(s, 0, 'gate')[0];
    expect(gate.tx === ax && gate.ty === ay && !gate.built && !gate.solid).toBe(true);
    for (let r = 0; r < 4; r++) expect(s.players[0].res[r]).toBe(before[r] - cost[r]);
    expect(s.rt.walls).toBe(walls - 1);
    expect(s.rt.block[ay * s.map.w + ax]).toBe(0);
    // Built: shut for the enemy, open for the team.
    let ticks = 0;
    while (!gate.built && ticks < 2000) { step(s, []); ticks++; }
    expect(gate.built).toBe(true);
    expect(s.rt.walls).toBe(walls);
    expect(s.rt.block[ay * s.map.w + ax]).not.toBe(0);
    expect(blockFor(s, 0)[ay * s.map.w + ax]).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('a gate cannot replace an enemy segment, an unfinished one, another gate or any other building', () => {
    const { s, ax, ay } = arena();
    const v = spawnUnit(s, 'villager', 0, ax + 1.5, ay + 0.5);
    spawnBuilding(s, 'wall', 2, ax, ay - 2, true);
    spawnBuilding(s, 'wall', 1, ax, ay - 1, true); // an ally's is not the player's own either
    spawnBuilding(s, 'wall', 0, ax, ay, false);
    spawnBuilding(s, 'gate', 0, ax, ay + 1, true);
    spawnBuilding(s, 'house', 0, ax, ay + 2, true);
    const n = s.ents.length;
    const res = s.players[0].res.slice();
    for (let y = ay - 2; y <= ay + 2; y++) step(s, [cmd(0, { t: 'build', ids: [v.id], type: 'gate', tx: ax, ty: y })]);
    expect(s.ents.length).toBe(n);
    expect(s.ents.every((e) => !e.dead)).toBe(true);
    expect(s.players[0].res).toEqual(res);
    // A palisade or a wall is never laid over anything.
    step(s, [cmd(0, { t: 'wall', ids: [v.id], type: 'wall', x0: ax, y0: ay - 2, x1: ax, y1: ay + 2 })]);
    step(s, [cmd(0, { t: 'build', ids: [v.id], type: 'wall', tx: ax, ty: ay - 2 })]);
    expect(s.ents.length).toBe(n);
    expect(s.rt.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('walls in a fight', () => {
  it('walls and gates alone do not keep a player in the game', () => {
    const { s, ax, ay } = arena();
    ring(s, 2, 'wall', ax - 2, ay - 2, ax + 2, ay + 2, [], [`${ax + 2},${ay}`]);
    const walls = s.rt.walls;
    expect(walls).toBe(16);
    expect(countBuildings(s, 2, 'wall')).toBe(15);
    const real = s.ents.filter((e) => e.k === K_BUILDING && e.owner === 2 && !BUILDINGS[e.type].wall);
    expect(real.length).toBeGreaterThan(0);
    expect(countBuildings(s, 2)).toBe(real.length);
    // Its last real buildings go (by its own hand, which is the one way a command can do it).
    step(s, [cmd(2, { t: 'delete', ids: real.map((e) => e.id) })]);
    expect(s.players[2].defeated).toBe(true);
    expect(s.winner).toBe(0);
    // Its walls went with it, and so did its gate's grid.
    expect(s.rt.walls).toBe(0);
    expect(viewTeam(s, 2)).toBe(-1);
    expect(s.rt.errors).toBe(0);
  });

  it('an army attack-moving at a hall shut in by a palisade breaks in and attacks the hall', () => {
    const { s, ax, ay } = arena();
    const hall = spawnBuilding(s, 'hall', 2, ax - 2, ay - 2, true);
    // Far enough out that the hall cannot be seen, or shot from, at the fence.
    const box = ring(s, 2, 'palisade', ax - 11, ay - 11, ax + 10, ay + 10);
    const men: Entity[] = [];
    for (let i = 0; i < 10; i++) men.push(spawnUnit(s, 'militia', 0, ax + 14.5 + (i % 2), ay - 2.5 + Math.floor(i / 2)));
    expect(pathEnd(s, men[0], hall.x, hall.y).x).toBeGreaterThan(ax + 11);
    step(s, [cmd(0, { t: 'move', ids: men.map((e) => e.id), x: hall.x, y: hall.y, am: true })]);
    let broke = -1;
    let hit = -1;
    for (let i = 1; i <= 4000 && hit < 0; i++) {
      step(s, []);
      if (broke < 0 && box.segs.some((e) => e.dead)) broke = i;
      if (hall.hp < maxHpOf(s, hall)) hit = i;
    }
    expect(broke).toBeGreaterThan(0);
    // A palisade holds soldiers up for moments, not minutes.
    expect(broke).toBeLessThan(60 * 20);
    expect(hit).toBeGreaterThan(broke);
    // They made a hole where they stood and went through it: they did not pull the fence down.
    expect(box.segs.filter((e) => e.dead).length).toBeLessThanOrEqual(men.length / 2);
    expect(box.segs.every((e) => e.dead || e.hp === maxHpOf(s, e))).toBe(true);
    expect(men.some((e) => !e.dead && inside(box, e))).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('soldiers leave a wall alone until it is in their way', () => {
    const { s, ax, ay } = arena();
    const box = ring(s, 2, 'palisade', ax - 3, ay - 3, ax + 3, ay + 3);
    const m = spawnUnit(s, 'militia', 0, ax + 5.5, ay + 0.5);
    run(s, 200);
    // Nothing to get at: it stands by the fence and does nothing to it.
    expect(m.order).toBeNull();
    expect(box.segs.every((e) => e.hp === maxHpOf(s, e))).toBe(true);
    // An enemy appears inside, in plain sight and out of reach: now the fence is in the way.
    const v = spawnUnit(s, 'villager', 2, ax + 0.5, ay + 0.5);
    run(s, 200);
    expect(box.segs.some((e) => e.hp < maxHpOf(s, e))).toBe(true);
    expect(v.hp).toBe(maxHpOf(s, v));
    // A hole appears round the corner: the soldier drops the fence and goes for the enemy through the hole.
    killEntity(s, at(s, ax + 1, ay - 3) as Entity, 0);
    run(s, 12);
    const left = box.segs.map((e) => e.hp);
    expect(m.order).toEqual({ t: 'attack', id: v.id, auto: true });
    run(s, 600);
    expect(v.dead).toBe(true);
    expect(box.segs.map((e) => e.hp)).toEqual(left);
    expect(box.segs.filter((e) => e.dead).length).toBe(1);
    // A soldier holding position does not start on a wall at all.
    const { s: s2, ax: bx, ay: by } = arena();
    const box2 = ring(s2, 2, 'palisade', bx - 3, by - 3, bx + 3, by + 3);
    const h = spawnUnit(s2, 'militia', 0, bx + 4.5, by + 0.5);
    step(s2, [cmd(0, { t: 'stance', ids: [h.id], s: STANCE_HOLD })]);
    spawnUnit(s2, 'villager', 2, bx + 0.5, by + 0.5);
    run(s2, 200);
    expect(box2.segs.every((e) => e.hp === maxHpOf(s2, e))).toBe(true);
    expect(s.rt.errors + s2.rt.errors).toBe(0);
  });

  it('archers shoot over a wall at what is in range, and are not drawn to what they cannot get near', () => {
    const { s, ax, ay } = arena();
    const box = ring(s, 2, 'wall', ax - 3, ay - 3, ax + 3, ay + 3);
    const near = spawnUnit(s, 'villager', 2, ax + 2.5, ay + 0.5);
    const a = spawnUnit(s, 'archer', 0, ax + 6.5, ay + 0.5);
    run(s, 300);
    expect(near.dead || near.hp < maxHpOf(s, near)).toBe(true);
    expect(outside(box, a)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('snapshots', () => {
  /** Walls going up, a gate in use, an attack on the ring: everything at once. */
  function busy(): { s: GameState; script: (tick: number) => PlayerCommand[]; gate: Entity } {
    const { s, ax, ay, gate } = fort();
    const own: Entity[] = [];
    for (let i = 0; i < 4; i++) own.push(spawnUnit(s, i < 2 ? 'militia' : 'archer', 0, ax + 7.5, ay - 1.5 + i));
    const ally = spawnUnit(s, 'villager', 1, ax + 9.5, ay + 0.5);
    const builders = [0, 1].map((d) => spawnUnit(s, 'villager', 0, ax - 8.5, ay + d + 0.5));
    const foes: Entity[] = [];
    for (let i = 0; i < 5; i++) foes.push(spawnUnit(s, i < 4 ? 'militia' : 'ram', 2, ax - 1.5 + i, ay + 12.5));
    const inner = spawnUnit(s, 'villager', 0, ax + 0.5, ay + 1.5);
    const script = (tick: number): PlayerCommand[] => {
      const out: PlayerCommand[] = [];
      if (tick === 2) {
        out.push(cmd(0, { t: 'wall', ids: builders.map((e) => e.id), type: 'palisade', x0: ax - 12, y0: ay - 6, x1: ax - 6, y1: ay + 7 }));
        out.push(cmd(0, { t: 'move', ids: own.map((e) => e.id), x: ax + 0.5, y: ay + 0.5 }));
        out.push(cmd(1, { t: 'move', ids: [ally.id], x: ax - 0.5, y: ay - 0.5 }));
        out.push(cmd(2, { t: 'move', ids: foes.map((e) => e.id), x: inner.x, y: inner.y, am: true }));
      }
      if (tick === 260) out.push(cmd(0, { t: 'move', ids: own.map((e) => e.id), x: ax + 9.5, y: ay + 3.5 }));
      if (tick === 300) out.push(cmd(0, { t: 'build', ids: [builders[0].id], type: 'gate', tx: ax - 9, ty: ay }));
      return out;
    };
    return { s, script, gate };
  }

  const grids = (s: GameState): unknown => ({
    walls: s.rt.walls,
    views: s.players.map((_, pid) => viewTeam(s, pid)),
    common: Array.from(s.rt.block),
    t0: Array.from(blockFor(s, 0)),
    t1: Array.from(blockFor(s, 1)),
    r0: Array.from(ensureRegions(s, viewTeam(s, 0))),
    r2: Array.from(ensureRegions(s, viewTeam(s, 2))),
  });

  it('a game with walls and gates restored from a snapshot continues bit for bit', () => {
    const { s, script, gate } = busy();
    for (let t = 0; t < 220; t++) step(s, script(s.tick));
    expect(s.rt.walls).toBeGreaterThan(24);
    const copy = deserializeState(serializeState(s));
    expect(hashState(copy)).toBe(hashState(s));
    // What is derived from the plain state comes back the same: both grids, the regions, the counters.
    expect(grids(copy)).toEqual(grids(s));
    let killed = false;
    for (let t = 0; t < 500; t++) {
      const cmds = script(s.tick);
      step(s, cmds);
      step(copy, script(copy.tick));
      if (hashState(copy) !== hashState(s)) throw new Error(`diverged at tick ${s.tick}`);
      if (!killed && s.tick >= 520) {
        // The team's only gate falls on both sides alike (a second one is still a foundation).
        killed = true;
        killEntity(s, gate, 0);
        killEntity(copy, copy.rt.byId.get(gate.id) as Entity, 0);
      }
    }
    expect(killed).toBe(true);
    expect(grids(copy)).toEqual(grids(s));
    // And once more from the later state, with the team's first gate gone.
    const late = deserializeState(serializeState(s));
    expect(grids(late)).toEqual(grids(s));
    for (let t = 0; t < 300; t++) {
      step(s, []);
      step(late, []);
      step(copy, []);
      if (hashState(late) !== hashState(s) || hashState(copy) !== hashState(s)) throw new Error(`diverged at tick ${s.tick}`);
    }
    expect(s.rt.errors + copy.rt.errors + late.rt.errors).toBe(0);
  });

  it('the wall counters match a recount at every stage of a fight', () => {
    const { s, script } = busy();
    for (let t = 0; t < 900; t++) {
      step(s, script(s.tick));
      if (t % 60 !== 0) continue;
      let solid = 0;
      for (const e of s.ents) if (e.k === K_BUILDING && !e.dead && e.solid && BUILDINGS[e.type].wall) solid++;
      expect(s.rt.walls).toBe(solid);
      const before = grids(s);
      rebuildBlock(s);
      expect(grids(s)).toEqual(before);
    }
    expect(s.rt.errors).toBe(0);
  });
});

// A foundation may be laid wherever the common grid is free: the per-team grids never make canPlace() say more.
describe('placement', () => {
  it('nothing is placed on a gate, whichever team asks', () => {
    const { s, ax, ay } = fort();
    expect(canPlace(s, 'palisade', ax + 3, ay)).toBe(false);
    expect(canPlace(s, 'house', ax + 3, ay)).toBe(false);
    expect(canPlace(s, 'palisade', ax + 5, ay)).toBe(true);
  });
});
