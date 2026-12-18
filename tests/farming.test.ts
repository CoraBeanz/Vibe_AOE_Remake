// Farming: a farmer carries nothing. What its field grows is in the stockpile as it is grown, wherever the
// farm lies and whether or not a drop site stands, and the rate has the price of that in it
// (FARM_RATE in src/sim/defs.ts; docs/BALANCE.md, "Farmers that carry nothing").
//
// The scenarios run on a patch of open ground cleared in a real game, far from every base.

import { describe, expect, it } from 'vitest';
import {
  BUILDINGS, createGame, defaultConfig, deserializeState, Entity, FARM_RATE, FOOD, GameState, GATHER_RATE, hashState,
  K_BUILDING, PlayerCommand, rebuildBlock, refreshStats, serializeState, spawnBuilding, spawnUnit, step, TICK_RATE, WOOD,
} from '../src/sim';

const SECOND = TICK_RATE;
const MINUTE = 60 * SECOND;
const PATCH = 17;

const cmd = (p: number, c: unknown): PlayerCommand => ({ p, c }) as unknown as PlayerCommand;
const far = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/** A game of two people with a 34x34 patch of open ground far from both bases; (ax, ay) is the tile in its middle. */
function patch(faction = 'solari'): { s: GameState; ax: number; ay: number } {
  const cfg = defaultConfig();
  cfg.players = [0, 1].map((i) => ({ name: `P${i}`, team: i, color: i, faction, ai: 0 }));
  cfg.mapSize = 144;
  const s = createGame(cfg);
  const { w, h } = s.map;
  const reach = PATCH + 4;
  let best = -1;
  let bestN = 1e9;
  for (let cy = reach; cy < h - reach; cy += 2) {
    for (let cx = reach; cx < w - reach; cx += 2) {
      let cnt = 0;
      for (const e of s.ents) if (Math.abs(e.x - cx) < reach && Math.abs(e.y - cy) < reach) cnt += e.owner >= 0 ? 1000 : 1;
      if (cnt < bestN) { bestN = cnt; best = cy * w + cx; }
    }
  }
  if (bestN >= 1000) throw new Error('no room for a patch on this map');
  const ax = best % w;
  const ay = Math.floor(best / w);
  s.ents = s.ents.filter((e) => {
    const out = Math.abs(e.x - ax) >= reach || Math.abs(e.y - ay) >= reach;
    if (!out) s.rt.byId.delete(e.id);
    return out;
  });
  for (let y = ay - PATCH; y < ay + PATCH; y++) {
    for (let x = ax - PATCH; x < ax + PATCH; x++) {
      const i = y * w + x;
      s.map.resT[i] = 0;
      s.map.resA[i] = 0;
      s.map.terrain[i] = 0;
    }
  }
  rebuildBlock(s);
  return { s, ax, ay };
}

/** A finished farm of player `pid` with its top-left tile at (tx, ty), and a villager standing on it with the order to work it. */
function farmer(s: GameState, pid: number, tx: number, ty: number): { farm: Entity; v: Entity } {
  const farm = spawnBuilding(s, 'farm', pid, tx, ty, true);
  const v = spawnUnit(s, 'villager', pid, farm.x, farm.y);
  step(s, [cmd(pid, { t: 'farm', ids: [v.id], id: farm.id })]);
  return { farm, v };
}

/**
 * Takes every drop site for food that player `pid` has off the map. (The player needs another building by
 * then, a farm say, or it is out of the game with its last hall.)
 */
function razeDropSites(s: GameState, pid: number): void {
  const ids = s.ents.filter((e) => e.k === K_BUILDING && e.owner === pid && (BUILDINGS[e.type].dropoff ?? []).indexOf(FOOD) >= 0).map((e) => e.id);
  step(s, [cmd(pid, { t: 'delete', ids })]);
  step(s, []);
  expect(s.ents.some((e) => e.k === K_BUILDING && e.owner === pid && !e.dead && (BUILDINGS[e.type].dropoff ?? []).indexOf(FOOD) >= 0)).toBe(false);
}

describe('farming: a farmer carries nothing', () => {
  it('what a field grows is in the stockpile as it is grown, and the farmer never leaves the field', () => {
    const { s, ax, ay } = patch();
    const p = s.players[0];
    const { farm, v } = farmer(s, 0, ax, ay);
    const food = p.res[FOOD];
    const gathered = p.score.gathered[FOOD];
    let strayed = 0;
    let carried = 0;
    let last = food;
    let largest = 0;
    for (let t = 0; t < 5 * MINUTE; t++) {
      step(s, []);
      strayed = Math.max(strayed, far(v.x, v.y, farm.x, farm.y));
      carried = Math.max(carried, v.carry);
      largest = Math.max(largest, p.res[FOOD] - last);
      last = p.res[FOOD];
    }
    const got = p.res[FOOD] - food;
    // Five minutes of the field, to the last whole food: nothing of it went on a walk.
    expect(got).toBeGreaterThanOrEqual(Math.floor(FARM_RATE * 300) - 1);
    expect(got).toBeLessThanOrEqual(Math.ceil(FARM_RATE * 300));
    expect(p.score.gathered[FOOD] - gathered).toBe(got);
    // It comes a food at a time, not a load at a time, and the farmer has nothing in its hands.
    expect(largest).toBe(1);
    expect(carried).toBe(0);
    expect(strayed).toBeLessThanOrEqual(1);
    expect(v.order && v.order.t).toBe('farm');
    expect(s.rt.errors).toBe(0);
  });

  it('where a farm lies makes no difference: beside a granary, far from everything, or with no drop site standing', () => {
    const yields: number[] = [];
    for (const lay of ['beside a granary', 'far from everything', 'no drop site']) {
      const { s, ax, ay } = patch();
      if (lay === 'beside a granary') spawnBuilding(s, 'granary', 0, ax + 3, ay, true);
      const { v } = farmer(s, 0, ax, ay);
      if (lay === 'no drop site') razeDropSites(s, 0);
      const food = s.players[0].res[FOOD];
      for (let t = 0; t < 3 * MINUTE; t++) step(s, []);
      expect(s.players[0].defeated, lay).toBe(false);
      expect(v.order && v.order.t, lay).toBe('farm');
      expect(s.rt.errors, lay).toBe(0);
      yields.push(s.players[0].res[FOOD] - food);
    }
    expect(yields[0]).toBeGreaterThanOrEqual(Math.floor(FARM_RATE * 180) - 1);
    expect(yields[1]).toBe(yields[0]);
    expect(yields[2]).toBe(yields[0]);
  });

  it('the farming upgrades count as they did, and the handcarts no longer make a farm yield more', () => {
    const yieldWith = (techs: string[]): number => {
      const { s, ax, ay } = patch();
      for (const k of techs) s.players[0].techs[k] = true;
      refreshStats(s, 0);
      farmer(s, 0, ax, ay);
      const food = s.players[0].res[FOOD];
      for (let t = 0; t < 5 * MINUTE; t++) step(s, []);
      expect(s.rt.errors).toBe(0);
      return s.players[0].res[FOOD] - food;
    };
    const plain = yieldWith([]);
    const plows = yieldWith(['plows1']);
    const carts = yieldWith(['handcarts', 'wagons']);
    expect(plows / plain).toBeGreaterThan(1.13);
    expect(plows / plain).toBeLessThan(1.17);
    expect(carts).toBe(plain);
  });

  it('a field gives less a second than the bushes do: that is the price of the walk it saves', () => {
    // Farmers used to carry loads of ten to a granary or a hall and a field gave 0.48 a second. The walk took
    // a tenth of a farmer's time in bot matches, and the field gives a tenth less now.
    expect(FARM_RATE).toBeLessThan(GATHER_RATE[FOOD]);
    expect(FARM_RATE).toBeLessThan(0.48);
    expect(FARM_RATE).toBeGreaterThanOrEqual(0.48 * 0.85);
  });

  it('a snapshot taken while a farmer works goes on as the game does', () => {
    const { s, ax, ay } = patch();
    farmer(s, 0, ax, ay);
    for (let t = 0; t < 333; t++) step(s, []);
    const copy = deserializeState(serializeState(s));
    for (let t = 0; t < 400; t++) {
      step(s, []);
      step(copy, []);
    }
    expect(hashState(copy)).toBe(hashState(s));
    expect(copy.players[0].res[FOOD]).toBe(s.players[0].res[FOOD]);
  });
});

describe('farming: a load the villager came with', () => {
  it('food from the land goes to a drop site first, and is not banked at the farm', () => {
    const { s, ax, ay } = patch();
    const p = s.players[0];
    const granary = spawnBuilding(s, 'granary', 0, ax + 10, ay, true);
    const farm = spawnBuilding(s, 'farm', 0, ax - 6, ay, true);
    const v = spawnUnit(s, 'villager', 0, ax + 2.5, ay + 0.5);
    v.carry = 7;
    v.carryT = FOOD;
    const food = p.res[FOOD];
    step(s, [cmd(0, { t: 'farm', ids: [v.id], id: farm.id })]);
    let t = 0;
    while (v.carry > 0 && t++ < MINUTE) {
      step(s, []);
      // Nothing is banked while the load is in its hands: a farm is no drop site.
      if (v.carry > 0) expect(p.res[FOOD]).toBe(food);
    }
    expect(v.carry).toBe(0);
    expect(p.res[FOOD]).toBe(food + 7);
    // It put the load down at the granary, which lies the other way from the farm ...
    expect(far(v.x, v.y, granary.x, granary.y)).toBeLessThan(3);
    expect(far(v.x, v.y, farm.x, farm.y)).toBeGreaterThan(10);
    // ... and then it works the field, and stays.
    t = 0;
    while (far(v.x, v.y, farm.x, farm.y) > 1 && t++ < MINUTE) step(s, []);
    expect(far(v.x, v.y, farm.x, farm.y)).toBeLessThanOrEqual(1);
    const before = p.res[FOOD];
    for (let i = 0; i < MINUTE; i++) step(s, []);
    expect(p.res[FOOD] - before).toBeGreaterThanOrEqual(Math.floor(FARM_RATE * 60) - 1);
    expect(far(v.x, v.y, farm.x, farm.y)).toBeLessThanOrEqual(1);
    expect(v.carry).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('with no drop site standing the villager keeps the load and farms, and takes it in when a site is built', () => {
    const { s, ax, ay } = patch();
    const p = s.players[0];
    const farm = spawnBuilding(s, 'farm', 0, ax, ay, true);
    razeDropSites(s, 0);
    const v = spawnUnit(s, 'villager', 0, farm.x, farm.y);
    v.carry = 6;
    v.carryT = FOOD;
    step(s, [cmd(0, { t: 'farm', ids: [v.id], id: farm.id })]);
    const food = p.res[FOOD];
    for (let t = 0; t < MINUTE; t++) step(s, []);
    expect(v.order && v.order.t).toBe('farm');
    expect(v.carry).toBe(6);
    expect(p.res[FOOD] - food).toBeGreaterThanOrEqual(Math.floor(FARM_RATE * 60) - 1);
    expect(far(v.x, v.y, farm.x, farm.y)).toBeLessThanOrEqual(1);
    // A granary goes up eight tiles away: within a few seconds the farmer sets off with what it has held all along.
    const granary = spawnBuilding(s, 'granary', 0, ax + 8, ay, true);
    const grown = p.res[FOOD];
    let t = 0;
    while (v.carry > 0 && t++ < MINUTE) step(s, []);
    expect(v.carry).toBe(0);
    expect(far(v.x, v.y, granary.x, granary.y)).toBeLessThan(3);
    expect(p.res[FOOD]).toBeGreaterThanOrEqual(grown + 6);
    t = 0;
    while (far(v.x, v.y, farm.x, farm.y) > 1 && t++ < MINUTE) step(s, []);
    expect(v.order && v.order.t).toBe('farm');
    expect(far(v.x, v.y, farm.x, farm.y)).toBeLessThanOrEqual(1);
    expect(s.rt.errors).toBe(0);
  });

  it('wood in hand is put down, as a change of work always did', () => {
    const { s, ax, ay } = patch();
    const p = s.players[0];
    const farm = spawnBuilding(s, 'farm', 0, ax, ay, true);
    const v = spawnUnit(s, 'villager', 0, farm.x, farm.y);
    v.carry = 9;
    v.carryT = WOOD;
    const wood = p.res[WOOD];
    step(s, [cmd(0, { t: 'farm', ids: [v.id], id: farm.id })]);
    for (let t = 0; t < 10 * SECOND; t++) step(s, []);
    expect(v.carry).toBe(0);
    expect(p.res[WOOD]).toBe(wood);
    expect(far(v.x, v.y, farm.x, farm.y)).toBeLessThanOrEqual(1);
    expect(v.order && v.order.t).toBe('farm');
  });

  it('a farmer whose field is razed takes home a load it still holds, and one with empty hands just stops', () => {
    const { s, ax, ay } = patch();
    const p = s.players[0];
    // No drop site at first, so that the load stays in the farmer's hands while it farms.
    const farm = spawnBuilding(s, 'farm', 0, ax, ay, true);
    const other = spawnBuilding(s, 'farm', 0, ax, ay + 6, true);
    razeDropSites(s, 0);
    const v = spawnUnit(s, 'villager', 0, farm.x, farm.y);
    const u = spawnUnit(s, 'villager', 0, other.x, other.y);
    v.carry = 5;
    v.carryT = FOOD;
    step(s, [cmd(0, { t: 'farm', ids: [v.id], id: farm.id }), cmd(0, { t: 'farm', ids: [u.id], id: other.id })]);
    for (let t = 0; t < 2 * SECOND; t++) step(s, []);
    const granary = spawnBuilding(s, 'granary', 0, ax + 8, ay, true);
    const food = p.res[FOOD];
    step(s, [cmd(0, { t: 'delete', ids: [farm.id, other.id] })]);
    let t = 0;
    while ((v.order || u.order) && t++ < MINUTE) step(s, []);
    expect(v.order).toBe(null);
    expect(u.order).toBe(null);
    expect(v.carry).toBe(0);
    expect(far(v.x, v.y, granary.x, granary.y)).toBeLessThan(3);
    expect(p.res[FOOD]).toBeGreaterThanOrEqual(food + 5);
    expect(s.rt.errors).toBe(0);
  });
});
