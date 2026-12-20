// A person's villager finds its work again (src/sim/units.ts: Entity.job, backToWork(), seekWork(),
// findsWork()). When what it was called away for is done it goes back to what it did before; when its work
// runs out it looks for more of the kind beside its player's drop sites, and a farmer for another field; and
// a villager that steps out at a rally point whose tree is felled goes on to the next one. It never changes
// what it gathers, and it never goes for a resource that lies far from every drop site: it stops, and is
// seen. A bot's villager does none of it, because a bot hands out work itself, and a match between bots is
// the match it was.
//
// The scenes are laid out on a patch of open ground cleared in a real game, far from every base.

import { describe, expect, it } from 'vitest';
import {
  BUILDINGS, createGame, defaultConfig, deserializeState, Entity, FOOD, GameState, hashState, K_BUILDING, K_UNIT,
  PlayerCommand, rebuildBlock, removeResource, RT_BERRY, RT_GOLD, RT_TREE, serializeState, spawnBuilding, spawnUnit, step,
  TICK_RATE, WOOD,
} from '../src/sim';

/** The player the scenes belong to: the one whose town lies far from the patch (patch() checks that). */
const ME = 1;
const SECOND = TICK_RATE;
const MINUTE = 60 * SECOND;
const PATCH = 17;

const cmd = (p: number, c: unknown): PlayerCommand => ({ p, c }) as unknown as PlayerCommand;
const far = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/** A game of two people with a 34x34 patch of open ground far from both bases; (ax, ay) is the tile in its middle. */
function patch(): { s: GameState; ax: number; ay: number } {
  const cfg = defaultConfig();
  cfg.players = [0, 1].map((i) => ({ name: `P${i}`, team: i, color: i, faction: 'solari', ai: 0 }));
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
  // Nothing of the player's own town is within a villager's walk of the patch: what a villager finds there
  // is what the scene has put there.
  const hall = s.ents.find((e) => e.owner === ME && e.type === 'hall')!;
  if (far(hall.x, hall.y, ax, ay) < 40 + 2 * PATCH) throw new Error('the patch is too near the hall for these scenes');
  s.players[ME].res = [5000, 5000, 5000, 5000];
  return { s, ax, ay };
}

/** Puts `kind` (an RT_* constant) with `amount` in it on the tiles given as [x, y] pairs. */
function lay(s: GameState, kind: number, amount: number, tiles: number[][]): number[] {
  const out: number[] = [];
  for (const [x, y] of tiles) {
    const i = y * s.map.w + x;
    s.map.resT[i] = kind;
    s.map.resA[i] = amount;
    out.push(i);
  }
  rebuildBlock(s);
  return out;
}

const run = (s: GameState, ticks: number, until?: () => boolean): boolean => {
  for (let t = 0; t < ticks; t++) {
    step(s, []);
    if (until && until()) return true;
  }
  return !until;
};
const siteOf = (s: GameState, type: string): Entity | undefined =>
  s.ents.find((e) => e.k === K_BUILDING && e.owner === ME && e.type === type && !e.dead && !e.built);
const gathering = (v: Entity, tiles: number[]): boolean => !!v.order && v.order.t === 'gather' && tiles.indexOf(v.order.tile) >= 0;

/** Trees with a lumberyard beside them, and a villager at work on them. */
function woodcutter(s: GameState, ax: number, ay: number): { v: Entity; trees: number[] } {
  const trees = lay(s, RT_TREE, 100, [[ax - 8, ay], [ax - 8, ay + 1], [ax - 9, ay], [ax - 9, ay + 1]]);
  spawnBuilding(s, 'lumberyard', ME, ax - 6, ay + 3, true);
  const v = spawnUnit(s, 'villager', ME, ax - 6.5, ay + 0.5);
  step(s, [cmd(ME, { t: 'gather', ids: [v.id], tile: trees[0] })]);
  run(s, 5 * SECOND);
  expect(gathering(v, trees)).toBe(true);
  return { v, trees };
}

describe('a villager goes back to its work when a building is finished', () => {
  it('a woodcutter that builds a house goes back to its trees', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = woodcutter(s, ax, ay);
    const before = s.players[ME].score.gathered[WOOD];
    step(s, [cmd(ME, { t: 'build', ids: [v.id], type: 'house', tx: ax + 2, ty: ay - 2 })]);
    expect(v.order && v.order.t).toBe('build');
    const house = siteOf(s, 'house')!;
    expect(run(s, 3 * MINUTE, () => house.built)).toBe(true);
    // A tick or two for the last of the work, and the villager has its old order again: nobody had to look.
    run(s, SECOND);
    expect(gathering(v, trees)).toBe(true);
    run(s, MINUTE);
    expect(gathering(v, trees)).toBe(true);
    expect(s.players[ME].score.gathered[WOOD]).toBeGreaterThan(before + 10);
    expect(s.rt.errors).toBe(0);
  });

  it('a villager that never had work stays where it has built, and so does one that was told to stop', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = woodcutter(s, ax, ay);
    const idler = spawnUnit(s, 'villager', ME, ax + 1.5, ay + 4.5);
    step(s, [cmd(ME, { t: 'stop', ids: [v.id] })]);
    expect(v.job).toBeNull();
    step(s, [cmd(ME, { t: 'build', ids: [v.id, idler.id], type: 'house', tx: ax + 2, ty: ay - 2 })]);
    const house = siteOf(s, 'house')!;
    expect(run(s, 3 * MINUTE, () => house.built)).toBe(true);
    run(s, 10 * SECOND);
    expect(v.order).toBeNull();
    expect(idler.order).toBeNull();
    expect(gathering(v, trees)).toBe(false);
  });

  it('what the player has queued comes first, and a walk the player ordered is not followed by anything', () => {
    const { s, ax, ay } = patch();
    const { v } = woodcutter(s, ax, ay);
    step(s, [
      cmd(ME, { t: 'build', ids: [v.id], type: 'house', tx: ax + 2, ty: ay - 2 }),
      cmd(ME, { t: 'move', ids: [v.id], x: ax + 10.5, y: ay + 10.5, q: true }),
    ]);
    const house = siteOf(s, 'house')!;
    expect(run(s, 3 * MINUTE, () => house.built)).toBe(true);
    run(s, 2);
    expect(v.order && v.order.t).toBe('move');
    run(s, MINUTE);
    expect(v.order).toBeNull();
    expect(far(v.x, v.y, ax + 10.5, ay + 10.5)).toBeLessThan(1.5);
  });

  it('another building that is going up close by comes before the old work, and the old work after it', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = woodcutter(s, ax, ay);
    const other = spawnUnit(s, 'villager', ME, ax + 8.5, ay + 0.5);
    step(s, [
      cmd(ME, { t: 'build', ids: [v.id], type: 'house', tx: ax + 2, ty: ay - 2 }),
      cmd(ME, { t: 'build', ids: [other.id], type: 'barracks', tx: ax + 6, ty: ay + 2 }),
    ]);
    const house = siteOf(s, 'house')!;
    const barracks = siteOf(s, 'barracks')!;
    expect(run(s, 3 * MINUTE, () => house.built)).toBe(true);
    run(s, SECOND);
    expect(barracks.built).toBe(false);
    expect(v.order).toEqual({ t: 'build', id: barracks.id });
    expect(run(s, 5 * MINUTE, () => barracks.built)).toBe(true);
    run(s, SECOND);
    expect(gathering(v, trees)).toBe(true);
    // The other one never had work: it stays.
    expect(other.order).toBeNull();
  });

  it('a site that is taken back sends its builder back to work too, and so does the last segment of a wall', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = woodcutter(s, ax, ay);
    step(s, [cmd(ME, { t: 'build', ids: [v.id], type: 'house', tx: ax + 2, ty: ay - 2 })]);
    const house = siteOf(s, 'house')!;
    run(s, 2 * SECOND);
    step(s, [cmd(ME, { t: 'delete', ids: [house.id] })]);
    run(s, 3);
    expect(gathering(v, trees)).toBe(true);

    step(s, [cmd(ME, { t: 'wall', ids: [v.id], type: 'palisade', x0: ax + 2, y0: ay + 6, x1: ax + 4, y1: ay + 6 })]);
    expect(v.order && v.order.t).toBe('build');
    const segs = s.ents.filter((e) => e.k === K_BUILDING && e.owner === ME && e.type === 'palisade');
    expect(segs.length).toBe(3);
    expect(run(s, 4 * MINUTE, () => segs.every((b) => b.built))).toBe(true);
    run(s, 2);
    expect(gathering(v, trees)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a villager that was sent to fight goes back to its work when the fight is over', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = woodcutter(s, ax, ay);
    const foe = spawnUnit(s, 'villager', 1 - ME, ax + 0.5, ay + 0.5);
    foe.hp = 6;
    step(s, [cmd(ME, { t: 'attack', ids: [v.id], id: foe.id })]);
    expect(v.order).toEqual({ t: 'attack', id: foe.id });
    expect(run(s, MINUTE, () => foe.dead)).toBe(true);
    run(s, 2);
    expect(gathering(v, trees)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a farmer goes back to its field, and to the one beside it when somebody has taken that', () => {
    const { s, ax, ay } = patch();
    const farm = spawnBuilding(s, 'farm', ME, ax - 6, ay - 6, true);
    const spare = spawnBuilding(s, 'farm', ME, ax - 2, ay - 6, true);
    const v = spawnUnit(s, 'villager', ME, farm.x, farm.y);
    step(s, [cmd(ME, { t: 'farm', ids: [v.id], id: farm.id })]);
    run(s, 2 * SECOND);
    step(s, [cmd(ME, { t: 'build', ids: [v.id], type: 'house', tx: ax + 2, ty: ay + 2 })]);
    const house = siteOf(s, 'house')!;
    expect(run(s, 3 * MINUTE, () => house.built)).toBe(true);
    run(s, SECOND);
    expect(v.order).toEqual({ t: 'farm', id: farm.id });

    // Again, and this time somebody else is on the field when the house is done.
    step(s, [cmd(ME, { t: 'build', ids: [v.id], type: 'house', tx: ax + 6, ty: ay + 2 })]);
    const second = siteOf(s, 'house')!;
    const taker = spawnUnit(s, 'villager', ME, farm.x, farm.y);
    step(s, [cmd(ME, { t: 'farm', ids: [taker.id], id: farm.id })]);
    expect(run(s, 3 * MINUTE, () => second.built)).toBe(true);
    run(s, SECOND);
    expect(taker.order).toEqual({ t: 'farm', id: farm.id });
    expect(v.order).toEqual({ t: 'farm', id: spare.id });
    run(s, MINUTE);
    expect(v.order).toEqual({ t: 'farm', id: spare.id });
    expect(far(v.x, v.y, spare.x, spare.y)).toBeLessThanOrEqual(1);
  });

  it('of two that build one field, one works it and the other goes back to what it did', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = woodcutter(s, ax, ay);
    const w2 = spawnUnit(s, 'villager', ME, ax - 6.5, ay + 1.5);
    step(s, [cmd(ME, { t: 'gather', ids: [w2.id], tile: trees[1] })]);
    run(s, 3 * SECOND);
    step(s, [cmd(ME, { t: 'build', ids: [v.id, w2.id], type: 'farm', tx: ax + 2, ty: ay - 2 })]);
    const farm = siteOf(s, 'farm')!;
    expect(run(s, 3 * MINUTE, () => farm.built)).toBe(true);
    run(s, 5 * SECOND);
    const farmers = [v, w2].filter((u) => u.order && u.order.t === 'farm');
    const cutters = [v, w2].filter((u) => gathering(u, trees));
    expect(farmers.length).toBe(1);
    expect(cutters.length).toBe(1);
    expect(farm.wk).toBe(farmers[0].id);
  });
});

describe('a villager whose work runs out looks for more of the kind', () => {
  /** Two trees with little wood in them beside a lumberyard, and a villager at work on them. */
  function lastTrees(s: GameState, ax: number, ay: number): { v: Entity; trees: number[] } {
    const trees = lay(s, RT_TREE, 6, [[ax - 12, ay - 12], [ax - 12, ay - 11]]);
    spawnBuilding(s, 'lumberyard', ME, ax - 10, ay - 10, true);
    const v = spawnUnit(s, 'villager', ME, ax - 10.5, ay - 11.5);
    step(s, [cmd(ME, { t: 'gather', ids: [v.id], tile: trees[0] })]);
    return { v, trees };
  }

  it('to the trees beside another of its lumberyards, which are too far to be the same wood', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = lastTrees(s, ax, ay);
    const more = lay(s, RT_TREE, 100, [[ax + 12, ay + 10], [ax + 12, ay + 11], [ax + 13, ay + 10]]);
    spawnBuilding(s, 'lumberyard', ME, ax + 9, ay + 9, true);
    const before = s.players[ME].score.gathered[WOOD];
    expect(run(s, 4 * MINUTE, () => trees.every((t) => s.map.resT[t] === 0) && gathering(v, more))).toBe(true);
    // The last load went home first.
    expect(s.players[ME].score.gathered[WOOD] - before).toBe(12);
    run(s, 2 * MINUTE);
    expect(gathering(v, more)).toBe(true);
    expect(s.players[ME].score.gathered[WOOD] - before).toBeGreaterThan(30);
    expect(s.rt.errors).toBe(0);
  });

  it('and not to trees that no drop site stands by: it stops, and it does not turn to another resource', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = lastTrees(s, ax, ay);
    // Trees a long walk from the lumberyard, and gold right beside it.
    lay(s, RT_TREE, 100, [[ax + 12, ay + 10], [ax + 12, ay + 11]]);
    lay(s, RT_GOLD, 800, [[ax - 9, ay - 13]]);
    spawnBuilding(s, 'minecamp', ME, ax - 8, ay - 8, true);
    expect(run(s, 4 * MINUTE, () => trees.every((t) => s.map.resT[t] === 0) && !v.order)).toBe(true);
    run(s, MINUTE);
    expect(v.order).toBeNull();
    expect(v.carry).toBe(0);
    expect(far(v.x, v.y, ax - 9, ay - 9)).toBeLessThan(4);
  });

  it('a berry picker goes to the bushes by another granary, then to a free field, and one field takes one villager', () => {
    const { s, ax, ay } = patch();
    const bushes = lay(s, RT_BERRY, 5, [[ax - 12, ay - 12]]);
    spawnBuilding(s, 'granary', ME, ax - 10, ay - 10, true);
    const a = spawnUnit(s, 'villager', ME, ax - 10.5, ay - 11.5);
    const b = spawnUnit(s, 'villager', ME, ax - 11.5, ay - 10.5);
    step(s, [cmd(ME, { t: 'gather', ids: [a.id, b.id], tile: bushes[0] })]);
    const more = lay(s, RT_BERRY, 8, [[ax + 12, ay + 10]]);
    spawnBuilding(s, 'granary', ME, ax + 9, ay + 9, true);
    const farm = spawnBuilding(s, 'farm', ME, ax - 4, ay + 6, true);
    expect(run(s, 3 * MINUTE, () => gathering(a, more) && gathering(b, more))).toBe(true);
    // Those are eaten too: now the field, for one of them, and the other has nothing left of its kind.
    expect(run(s, 4 * MINUTE, () => s.map.resT[more[0]] === 0 && [a, b].every((u) => !u.order || u.order.t === 'farm'))).toBe(true);
    run(s, MINUTE);
    const farmers = [a, b].filter((u) => u.order && u.order.t === 'farm');
    expect(farmers.length).toBe(1);
    expect(farmers[0].order).toEqual({ t: 'farm', id: farm.id });
    expect(far(farmers[0].x, farmers[0].y, farm.x, farm.y)).toBeLessThanOrEqual(1);
    expect([a, b].filter((u) => !u.order).length).toBe(1);
    expect(s.rt.errors).toBe(0);
  });

  it('a farmer whose field is razed takes another, then the bushes by a granary, and stops when there is neither', () => {
    const { s, ax, ay } = patch();
    const farm = spawnBuilding(s, 'farm', ME, ax - 6, ay - 6, true);
    const spare = spawnBuilding(s, 'farm', ME, ax + 4, ay - 6, true);
    const v = spawnUnit(s, 'villager', ME, farm.x, farm.y);
    step(s, [cmd(ME, { t: 'farm', ids: [v.id], id: farm.id })]);
    run(s, 5 * SECOND);
    step(s, [cmd(ME, { t: 'delete', ids: [farm.id] })]);
    run(s, 3);
    expect(v.order).toEqual({ t: 'farm', id: spare.id });
    expect(spare.wk).toBe(v.id);

    const bushes = lay(s, RT_BERRY, 125, [[ax + 12, ay + 10]]);
    spawnBuilding(s, 'granary', ME, ax + 9, ay + 9, true);
    step(s, [cmd(ME, { t: 'delete', ids: [spare.id] })]);
    run(s, 3);
    expect(gathering(v, bushes)).toBe(true);

    // A third field, and nothing else to go to when that is gone too.
    const third = spawnBuilding(s, 'farm', ME, ax - 6, ay + 6, true);
    step(s, [cmd(ME, { t: 'farm', ids: [v.id], id: third.id })]);
    run(s, 5 * SECOND);
    removeResource(s, bushes[0]);
    step(s, [cmd(ME, { t: 'delete', ids: [third.id] })]);
    run(s, 5 * SECOND);
    expect(v.order).toBeNull();
    expect(s.rt.errors).toBe(0);
  });
});

describe('a rally point on a resource that is used up', () => {
  function town(s: GameState, ax: number, ay: number): Entity {
    const hall = spawnBuilding(s, 'hall', ME, ax - 2, ay - 2, true);
    s.players[ME].popCap += 20;
    return hall;
  }
  const trained = (s: GameState, after: number): Entity | undefined =>
    s.ents.find((e) => e.k === K_UNIT && e.owner === ME && e.type === 'villager' && e.id > after && !e.dead);

  it('a new villager takes the next tree, and the flag moves on with it', () => {
    const { s, ax, ay } = patch();
    const hall = town(s, ax, ay);
    const trees = lay(s, RT_TREE, 100, [[ax + 5, ay], [ax + 6, ay], [ax + 6, ay + 1]]);
    const w = s.map.w;
    step(s, [cmd(ME, { t: 'rally', ids: [hall.id], x: ax + 5.5, y: ay + 0.5, tile: trees[0] })]);
    expect(hall.rRes).toBe(WOOD);
    removeResource(s, trees[0]);
    const mark = s.nextId;
    step(s, [cmd(ME, { t: 'train', ids: [hall.id], unit: 'villager' })]);
    expect(run(s, 2 * MINUTE, () => !!trained(s, mark - 1))).toBe(true);
    const v = trained(s, mark - 1)!;
    expect(gathering(v, trees.slice(1))).toBe(true);
    expect(trees.slice(1).indexOf(hall.rTile)).toBeGreaterThanOrEqual(0);
    expect(hall.rx).toBe((hall.rTile % w) + 0.5);
    expect(hall.ry).toBe(Math.floor(hall.rTile / w) + 0.5);
    run(s, MINUTE);
    expect(gathering(v, trees.slice(1))).toBe(true);
    expect(s.players[ME].score.gathered[WOOD]).toBeGreaterThan(0);
    expect(s.rt.errors).toBe(0);
  });

  it('with none close by the villager looks beside the drop sites, and with nothing there it walks to the flag as it always did', () => {
    for (const yard of [true, false]) {
      const { s, ax, ay } = patch();
      const hall = town(s, ax, ay);
      // (The one tree is more than ten tiles from the others, and from the edge of the patch.)
      const trees = lay(s, RT_TREE, 100, [[ax + 5, ay]]);
      const more = lay(s, RT_TREE, 100, [[ax - 14, ay + 12], [ax - 14, ay + 13]]);
      if (yard) spawnBuilding(s, 'lumberyard', ME, ax - 12, ay + 10, true);
      step(s, [cmd(ME, { t: 'rally', ids: [hall.id], x: ax + 5.5, y: ay + 0.5, tile: trees[0] })]);
      removeResource(s, trees[0]);
      const mark = s.nextId;
      step(s, [cmd(ME, { t: 'train', ids: [hall.id], unit: 'villager' })]);
      expect(run(s, 2 * MINUTE, () => !!trained(s, mark - 1))).toBe(true);
      const v = trained(s, mark - 1)!;
      run(s, 2);
      if (yard) expect(gathering(v, more)).toBe(true);
      else {
        expect(v.order && v.order.t).toBe('move');
        run(s, 20 * SECOND);
        expect(v.order).toBeNull();
        expect(far(v.x, v.y, ax + 5.5, ay + 0.5)).toBeLessThan(1);
        // The flag stands where the player put it.
        expect(hall.rTile).toBe(trees[0]);
        expect(hall.rx).toBe(ax + 5.5);
      }
      expect(s.rt.errors).toBe(0);
    }
  });
});

describe('the work a villager goes back to is part of the game state', () => {
  it('a snapshot taken while it builds goes on as the game does, and the hash tells two memories apart', () => {
    const { s, ax, ay } = patch();
    const { v, trees } = woodcutter(s, ax, ay);
    step(s, [cmd(ME, { t: 'build', ids: [v.id], type: 'house', tx: ax + 2, ty: ay - 2 })]);
    run(s, 2 * SECOND);
    expect(v.job && v.job.t === 'gather' && v.job.res === WOOD && trees.indexOf(v.job.tile) >= 0).toBe(true);
    const copy = deserializeState(serializeState(s));
    expect(hashState(copy)).toBe(hashState(s));
    for (let t = 0; t < 3 * MINUTE; t++) {
      step(s, []);
      step(copy, []);
    }
    expect(hashState(copy)).toBe(hashState(s));
    const twin = copy.rt.byId.get(v.id)!;
    expect(gathering(v, trees)).toBe(true);
    expect(gathering(twin, trees)).toBe(true);
    // What it would go back to decides what it does next, so it is in the hash.
    const h = hashState(copy);
    twin.job = { t: 'gather', tile: trees[3], res: FOOD };
    expect(hashState(copy)).not.toBe(h);
    twin.job = null;
    expect(hashState(copy)).not.toBe(h);
  });
});

describe('a bot tasks its own villagers', () => {
  it('none of a bot\'s villagers keeps a memory of its work, in a match or under a regent', () => {
    const cfg = defaultConfig();
    cfg.players = [
      { name: 'P0', team: 0, color: 0, faction: 'solari', ai: 0 },
      { name: 'Bot', team: 1, color: 1, faction: 'valemark', ai: 2 },
    ];
    const s = createGame(cfg);
    const mine = s.ents.filter((e) => e.owner === 0 && e.type === 'villager');
    const tree = s.map.resT.findIndex((k, i) => k === RT_TREE && far(i % s.map.w, Math.floor(i / s.map.w), mine[0].x, mine[0].y) < 14);
    expect(tree).toBeGreaterThanOrEqual(0);
    step(s, [cmd(0, { t: 'gather', ids: mine.map((e) => e.id), tile: tree })]);
    run(s, 4 * MINUTE);
    const bots = s.ents.filter((e) => e.owner === 1 && e.k === K_UNIT && e.type === 'villager');
    expect(bots.length).toBeGreaterThan(5);
    // The bot's have been sent to build and back to work many times by now.
    expect(s.players[1].score.built).toBeGreaterThan(0);
    for (const e of bots) expect(e.job).toBeNull();
    for (const e of s.ents) if (e.k === K_BUILDING && e.owner === 1) expect(e.rRes).toBe(-1);

    // A person's villager under a regent: what it does is the regent's business, and its memory is let go
    // when the regent gives it other work.
    const v = mine[0];
    step(s, [cmd(0, { t: 'move', ids: [v.id], x: v.x + 1, y: v.y })]);
    expect(v.job && v.job.t).toBe('gather');
    step(s, [cmd(0, { t: 'regent', level: 2 })]);
    expect(s.players[0].regent).toBe(true);
    run(s, MINUTE);
    step(s, [cmd(0, { t: 'regent', level: 0 })]);
    const working = s.ents.filter((e) => e.owner === 0 && e.type === 'villager' && e.order && (e.order.t === 'gather' || e.order.t === 'farm'));
    expect(working.length).toBeGreaterThan(0);
    expect(s.rt.errors).toBe(0);
  });

  it('a building is no drop site for these scenes unless it says so', () => {
    // (The scenes above lean on which buildings take what.)
    expect(BUILDINGS.lumberyard.dropoff).toEqual([WOOD]);
    expect(BUILDINGS.granary.dropoff).toEqual([FOOD]);
    expect(BUILDINGS.farm.dropoff ?? []).toEqual([]);
  });
});
