// The answer the world gives to an order on a thing: the box round a tree that villagers are sent to cut, and
// what a right click may be about (src/client/render/orderbox.ts, src/client/orders.ts).
//
// It began with a click that nobody saw answered. The ring that answers an order lay on the ground under the
// tree, where the crown hid it; and a villager who stood behind the crown took the click that was meant for the
// tree, so that "cut this tree" became "walk here". Nothing here needs a browser: where a resource stands and how
// a box moves is arithmetic, and what an order sees is a question to the game state.

import { describe, expect, it } from 'vitest';
import { isFoe, orderSees } from '../src/client/orders';
import { getModels } from '../src/client/render/models';
import { BOX_LIFE, boxLook, propKey, propPlace, reachOf } from '../src/client/render/orderbox';
import {
  BEAST_AWAKE, beastPhase, createGame, defaultConfig, Entity, FACTIONS, GameState, isAsleep, K_BUILDING, K_UNIT, RT_BERRY,
  RT_GOLD, RT_NONE, RT_STONE, RT_TREE, spawnUnit, step, WILD,
} from '../src/sim';

const FAC = Object.keys(FACTIONS);
const KINDS = [RT_TREE, RT_BERRY, RT_GOLD, RT_STONE];

describe('order box: where a resource stands', () => {
  const props = getModels().props;

  it('every kind of resource has a model, and a tile with nothing on it has none', () => {
    for (const rt of KINDS) {
      for (let i = 0; i < 200; i++) {
        const key = propKey(rt, i * 7, i * 13);
        expect(props[key], `kind ${rt} is drawn as ${key}`).toBeDefined();
      }
    }
    expect(propKey(RT_NONE, 3, 4)).toBe('');
  });

  it('both kinds of tree grow, each in stands of its own', () => {
    const seen = new Set<string>();
    for (let ty = 0; ty < 60; ty++) for (let tx = 0; tx < 60; tx++) seen.add(propKey(RT_TREE, tx, ty));
    expect([...seen].sort()).toEqual(['treeA', 'treeB']);
  });

  it('a resource stands on its own tile, the same way every time it is asked', () => {
    const a = { x: 0, z: 0, turn: 0, sx: 0, sy: 0 };
    const b = { x: 0, z: 0, turn: 0, sx: 0, sy: 0 };
    for (const tree of [true, false]) {
      for (let i = 0; i < 400; i++) {
        const tx = (i * 37) % 200;
        const ty = (i * 91) % 200;
        propPlace(tx, ty, tree, a);
        propPlace(tx, ty, tree, b);
        expect(b).toEqual(a);
        expect(Math.abs(a.x - (tx + 0.5))).toBeLessThanOrEqual(0.18);
        expect(Math.abs(a.z - (ty + 0.5))).toBeLessThanOrEqual(0.18);
        expect(a.sx).toBeGreaterThan(0.8);
        expect(a.sy).toBeGreaterThan(0.7);
      }
    }
  });

  it('the box of a resource holds all of it, however it is turned and sized', () => {
    // What the renderer does to a model (turn it about the upright, size it, set it down) done to every corner
    // of every model on a spread of tiles: none comes out of the round box that `reachOf` and `propPlace` give.
    const at = { x: 0, z: 0, turn: 0, sx: 0, sy: 0 };
    for (const rt of KINDS) {
      for (let i = 0; i < 60; i++) {
        const tx = (i * 37) % 200;
        const ty = (i * 91) % 200;
        const key = propKey(rt, tx, ty);
        const geo = props[key];
        const reach = reachOf(geo);
        expect(reach.r, key).toBeGreaterThan(0.2);
        expect(reach.h, key).toBeGreaterThan(0.3);
        propPlace(tx, ty, rt === RT_TREE, at);
        const c = Math.cos(at.turn);
        const s = Math.sin(at.turn);
        const pos = geo.getAttribute('position');
        for (let v = 0; v < pos.count; v++) {
          const mx = pos.getX(v) * at.sx;
          const mz = pos.getZ(v) * at.sx;
          const wx = at.x + mx * c + mz * s;
          const wz = at.z - mx * s + mz * c;
          const wy = pos.getY(v) * at.sy;
          expect(Math.hypot(wx - at.x, wz - at.z), `${key} at ${tx},${ty}`).toBeLessThanOrEqual(reach.r * at.sx + 1e-6);
          expect(wy, `${key} at ${tx},${ty}`).toBeLessThanOrEqual(reach.h * at.sy + 1e-6);
          // A rock or a bush sits a little into the ground; nothing hangs under it.
          expect(wy).toBeGreaterThanOrEqual(-0.15);
        }
      }
    }
  });

  it('a tree is taller than it is wide, and nothing else is as tall as a tree', () => {
    const tree = Math.min(reachOf(props.treeA).h, reachOf(props.treeB).h);
    expect(tree).toBeGreaterThan(1.4);
    for (const key of ['berry', 'gold', 'stone']) expect(reachOf(props[key]).h, key).toBeLessThan(tree / 2);
  });
});

describe('order box: how a box looks through its life', () => {
  const look = { wide: 0, alpha: 0 };

  it('stands for about a second', () => {
    expect(BOX_LIFE).toBeGreaterThanOrEqual(0.9);
    expect(BOX_LIFE).toBeLessThanOrEqual(1.5);
  });

  it('begins wide and closes in, and never opens again', () => {
    boxLook(0, BOX_LIFE, look);
    expect(look.wide).toBeGreaterThan(0.3);
    expect(look.alpha).toBe(1);
    let last = look.wide;
    for (let t = 0; t < BOX_LIFE; t += 0.01) {
      boxLook(t, BOX_LIFE, look);
      expect(look.wide).toBeLessThanOrEqual(last);
      last = look.wide;
    }
    expect(last).toBe(0);
  });

  it('fits its thing, in full, for most of its life', () => {
    let fitted = 0;
    let n = 0;
    for (let t = 0; t < BOX_LIFE; t += 0.01) {
      boxLook(t, BOX_LIFE, look);
      if (look.wide === 0 && look.alpha === 1) fitted++;
      n++;
    }
    expect(fitted / n).toBeGreaterThan(0.5);
  });

  it('fades at the end and is over when its life is', () => {
    boxLook(BOX_LIFE * 0.95, BOX_LIFE, look);
    expect(look.alpha).toBeGreaterThan(0);
    expect(look.alpha).toBeLessThan(0.5);
    for (const t of [BOX_LIFE, BOX_LIFE + 1, -0.1, NaN]) {
      boxLook(t, BOX_LIFE, look);
      expect(look.alpha, `at ${t}`).toBe(0);
    }
    boxLook(0, 0, look);
    expect(look.alpha).toBe(0);
  });
});

describe('order box: what a right click is about', () => {
  /** Two against two, nobody a bot, with the great beast and the camps. */
  function match(): GameState {
    const cfg = defaultConfig();
    cfg.seed = 7;
    cfg.wilds = true;
    cfg.camps = true;
    cfg.players = [0, 0, 1, 1].map((team, i) => ({ name: `P${i}`, team, color: i, faction: FAC[i % FAC.length], ai: 0 }));
    return createGame(cfg);
  }
  const one = (s: GameState, owner: number, k: number, type?: string): Entity => {
    const e = s.ents.find((x) => x.owner === owner && x.k === k && !x.dead && (!type || x.type === type));
    expect(e, `player ${owner} has a ${type ?? (k === K_UNIT ? 'unit' : 'building')}`).toBeDefined();
    return e!;
  };

  it("looks past the player's own people and their allies'", () => {
    const s = match();
    expect(orderSees(s, 0, one(s, 0, K_UNIT, 'villager'))).toBe(false);
    expect(orderSees(s, 0, one(s, 0, K_UNIT, 'scout'))).toBe(false);
    expect(orderSees(s, 0, one(s, 1, K_UNIT, 'villager'))).toBe(false);
  });

  it('sees an enemy, soldier or villager, and every building', () => {
    const s = match();
    expect(orderSees(s, 0, one(s, 2, K_UNIT, 'villager'))).toBe(true);
    expect(isFoe(s, 0, one(s, 2, K_UNIT, 'villager'))).toBe(true);
    const sword = spawnUnit(s, 'militia', 3, 20, 20);
    expect(orderSees(s, 0, sword)).toBe(true);
    for (const owner of [0, 1, 2]) expect(orderSees(s, 0, one(s, owner, K_BUILDING, 'hall')), `hall of ${owner}`).toBe(true);
    expect(isFoe(s, 0, one(s, 1, K_BUILDING, 'hall'))).toBe(false);
    expect(isFoe(s, 0, one(s, 2, K_BUILDING, 'hall'))).toBe(true);
  });

  it('sees the great beast asleep, to say that it sleeps, and awake, to fight it; and the guards of a camp', () => {
    const s = match();
    const beast = s.rt.byId.get(s.beast.id)!;
    expect(beast.owner).toBe(WILD);
    expect(isAsleep(s, beast)).toBe(true);
    expect(isFoe(s, 0, beast)).toBe(false);
    expect(orderSees(s, 0, beast)).toBe(true);
    expect(s.camps.length).toBeGreaterThan(0);
    const guard = s.rt.byId.get(s.camps[0].ids.find((id) => id !== 0)!)!;
    expect(isFoe(s, 0, guard)).toBe(true);
    expect(orderSees(s, 0, guard)).toBe(true);
    while (beastPhase(s) < BEAST_AWAKE) step(s, []);
    expect(s.rt.errors).toBe(0);
    expect(isFoe(s, 0, s.rt.byId.get(s.beast.id)!)).toBe(true);
    expect(orderSees(s, 0, s.rt.byId.get(s.beast.id)!)).toBe(true);
  });

  it('a dead enemy is nothing to attack', () => {
    const s = match();
    const v = one(s, 2, K_UNIT, 'villager');
    v.dead = true;
    expect(isFoe(s, 0, v)).toBe(false);
    expect(orderSees(s, 0, v)).toBe(false);
  });
});
