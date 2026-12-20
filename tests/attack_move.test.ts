// The attack-move as a player gives it (src/client/amove.ts): Ctrl+right
// click in one go, or the plain right click for players who turn the setting
// on. It used to need the Attack-move button and then a left click, and the
// right click, which gives every other order, called it off.

import { describe, expect, it } from 'vitest';
import { fights, walkOrder } from '../src/client/amove';
import { settings } from '../src/client/settings';
import { validateCommand } from '../src/net/protocol';
import {
  createGame, defaultConfig, Entity, GameState, PlayerCommand, rebuildBlock, spawnUnit, statsOf, step,
} from '../src/sim';

describe('attack-move: what a right click means', () => {
  it('is the plain walk unless Ctrl is held, as it always was', () => {
    expect(settings.attackMove).toBe(false);
    expect(fights(false, false)).toBe(false);
    expect(fights(false, true)).toBe(true);
  });

  it('is turned round by the setting: Ctrl is then the plain walk', () => {
    expect(fights(true, false)).toBe(true);
    expect(fights(true, true)).toBe(false);
  });

  it('sends the plain move in the shape it always had, and the attack-move with `am`', () => {
    const walk = walkOrder([3, 4], 10.5, 20.25, false, false);
    expect(walk).toEqual({ t: 'move', ids: [3, 4], x: 10.5, y: 20.25, q: false });
    expect('am' in walk).toBe(false);
    expect(walkOrder([3, 4], 10.5, 20.25, true, true)).toEqual({ t: 'move', ids: [3, 4], x: 10.5, y: 20.25, am: true, q: true });
  });

  it('sends nothing that the server would drop', () => {
    // The server passes on only what validateCommand() knows, and in the shape it gives back.
    expect(validateCommand(walkOrder([3, 4], 10.5, 20.25, true, false))).toEqual({ t: 'move', ids: [3, 4], x: 10.5, y: 20.25, am: true });
    expect(validateCommand(walkOrder([3, 4], 10.5, 20.25, true, true))).toEqual({ t: 'move', ids: [3, 4], x: 10.5, y: 20.25, am: true, q: true });
    expect(validateCommand(walkOrder([3, 4], 10.5, 20.25, false, false))).toEqual({ t: 'move', ids: [3, 4], x: 10.5, y: 20.25 });
  });
});

const ARENA = 17;

/** A two-player game with a patch of open ground far from both bases; (ax, ay) is the tile in its middle. */
function arena(): { s: GameState; ax: number; ay: number } {
  const cfg = defaultConfig();
  cfg.players = [];
  for (let i = 0; i < 2; i++) cfg.players.push({ name: `P${i}`, team: i, color: i, faction: 'valemark', ai: 0 });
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
  return { s, ax, ay };
}

const d2 = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/**
 * Three swordsmen and a villager of player 0 are sent across the patch by a right click, past an enemy villager that
 * stands beside their way. Returns the enemy and the walkers as the march ends.
 */
function march(fight: boolean): { s: GameState; foe: Entity; men: Entity[]; vil: Entity; tx: number; ty: number } {
  const { s, ax, ay } = arena();
  const men = [0, 1, 2].map((i) => spawnUnit(s, 'militia', 0, ax - 12, ay - 1 + i));
  const vil = spawnUnit(s, 'villager', 0, ax - 13, ay);
  const foe = spawnUnit(s, 'villager', 1, ax, ay + 3);
  const tx = ax + 12;
  const ty = ay;
  // Out of sight of where they start and of where they are going: only the way there leads past it.
  const los = statsOf(s, men[0]).los;
  expect(d2(ax - 12, ay, foe.x, foe.y)).toBeGreaterThan(los + 2);
  expect(d2(tx, ty, foe.x, foe.y)).toBeGreaterThan(los + 2);
  const c: PlayerCommand = { p: 0, c: walkOrder([...men.map((m) => m.id), vil.id], tx, ty, fight, false) };
  step(s, [c]);
  for (let i = 0; i < 1600; i++) step(s, []);
  expect(s.rt.errors).toBe(0);
  return { s, foe, men, vil, tx, ty };
}

describe('attack-move: what the soldiers do with it', () => {
  it('walks past an enemy on a plain right click', () => {
    const { s, foe, men, vil, tx, ty } = march(false);
    expect(foe.dead).toBe(false);
    expect(foe.hp).toBe(statsOf(s, foe).hp);
    for (const m of [...men, vil]) {
      expect(d2(m.x, m.y, tx, ty)).toBeLessThan(3);
      expect(m.order).toBeNull();
    }
  });

  it('fights the enemy on the way and then goes on to the place, on a right click that is an attack-move', () => {
    const { foe, men, vil, tx, ty } = march(true);
    expect(foe.dead).toBe(true);
    for (const m of men) {
      expect(m.dead).toBe(false);
      expect(d2(m.x, m.y, tx, ty)).toBeLessThan(3);
      expect(m.order).toBeNull();
    }
    // The villager in the selection only walks: an attack-move means nothing to it.
    expect(vil.kills).toBe(0);
    expect(d2(vil.x, vil.y, tx, ty)).toBeLessThan(3);
  });
});
