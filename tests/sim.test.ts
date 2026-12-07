import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createGame, defaultConfig, deserializeState, GameConfig, hashState, K_BUILDING, K_UNIT, serializeState, step,
  RT_TREE, FOOD, WOOD,
} from '../src/sim';

function botConfig(n: number, mapType = 'steppe', seed = 99): GameConfig {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = mapType;
  cfg.players = [];
  const factions = ['valemark', 'thornwood', 'solari', 'stormriders'];
  for (let i = 0; i < n; i++) cfg.players.push({ name: `Bot ${i}`, team: i, color: i, faction: factions[i % 4], ai: 3 });
  return cfg;
}

describe('determinism', () => {
  it('two runs of the same game produce identical hashes', () => {
    const a = createGame(botConfig(3));
    const b = createGame(botConfig(3));
    for (let i = 0; i < 6000; i++) {
      step(a, []);
      step(b, []);
      if (i % 500 === 0) expect(hashState(a)).toBe(hashState(b));
    }
    expect(hashState(a)).toBe(hashState(b));
  });

  it('a snapshot restores to a state that stays in step with the original', () => {
    const a = createGame(botConfig(2, 'gloamwood', 5));
    for (let i = 0; i < 5000; i++) step(a, []);
    const b = deserializeState(serializeState(a));
    expect(hashState(b)).toBe(hashState(a));
    for (let i = 0; i < 4000; i++) {
      step(a, []);
      step(b, []);
      if (i % 400 === 0) expect(hashState(b)).toBe(hashState(a));
    }
    expect(hashState(b)).toBe(hashState(a));
    expect(b.ents.length).toBe(a.ents.length);
  });

  it('simulation code avoids non-deterministic builtins', () => {
    const dir = join(__dirname, '..', 'src', 'sim');
    const banned = /Math\.(sin|cos|tan|atan2?|asin|acos|pow|exp|log|log2|log10|hypot|random|cbrt|sinh|cosh|tanh)\b|Date\.now|performance\.now|new Date/;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.ts')) continue;
      const lines = readFileSync(join(dir, f), 'utf8').split('\n');
      lines.forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '');
        expect(banned.test(code), `${f}:${i + 1}: ${line.trim()}`).toBe(false);
      });
    }
  });
});

describe('gameplay', () => {
  function humanGame() {
    const cfg = defaultConfig();
    cfg.players = [
      { name: 'A', team: 0, color: 0, faction: 'valemark', ai: 0 },
      { name: 'B', team: 1, color: 1, faction: 'solari', ai: 0 },
    ];
    return createGame(cfg);
  }

  it('starts each player with a hall, villagers and an outrider', () => {
    const s = humanGame();
    for (const p of s.players) {
      const mine = s.ents.filter((e) => e.owner === p.id);
      expect(mine.filter((e) => e.type === 'hall').length).toBe(1);
      expect(mine.filter((e) => e.type === 'villager').length).toBe(5);
      expect(mine.filter((e) => e.type === 'scout').length).toBe(1);
      expect(p.popCap).toBe(10);
      expect(p.pop).toBe(6);
    }
  });

  it('villagers gather wood and bring it home', () => {
    const s = humanGame();
    const vils = s.ents.filter((e) => e.owner === 0 && e.type === 'villager');
    const hall = s.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
    let tree = -1;
    let best = 1e9;
    for (let i = 0; i < s.map.resT.length; i++) {
      if (s.map.resT[i] !== RT_TREE) continue;
      const d = Math.abs((i % s.map.w) - hall.x) + Math.abs(Math.floor(i / s.map.w) - hall.y);
      if (d < best) { best = d; tree = i; }
    }
    const before = s.players[0].res[WOOD];
    step(s, [{ p: 0, c: { t: 'gather', ids: vils.map((v) => v.id), tile: tree } }]);
    for (let i = 0; i < 20 * 90; i++) step(s, []);
    expect(s.players[0].res[WOOD]).toBeGreaterThan(before + 40);
  });

  it('builds a house, trains villagers and respects the population cap', () => {
    const s = humanGame();
    const vils = s.ents.filter((e) => e.owner === 0 && e.type === 'villager');
    const hall = s.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
    const count = (): number => s.ents.filter((e) => e.owner === 0 && e.type === 'villager' && !e.dead).length;
    const food = s.players[0].res[FOOD];
    // Pop is 6/10 at the start: four more villagers fit, the fifth waits for a house.
    for (let i = 0; i < 5; i++) step(s, [{ p: 0, c: { t: 'train', ids: [hall.id], unit: 'villager' } }]);
    for (let i = 0; i < 20 * 100; i++) step(s, []);
    expect(s.players[0].pop).toBe(10);
    expect(count()).toBe(9);
    expect(hall.stall).toBe(true);
    step(s, [{ p: 0, c: { t: 'build', ids: [vils[0].id, vils[1].id], type: 'house', tx: hall.tx - 4, ty: hall.ty } }]);
    for (let i = 0; i < 20 * 40; i++) step(s, []);
    const house = s.ents.find((e) => e.owner === 0 && e.type === 'house');
    expect(house?.built).toBe(true);
    expect(s.players[0].popCap).toBe(15);
    expect(count()).toBe(10);
    expect(s.players[0].res[FOOD]).toBe(food - 250);
  });

  it('rejects commands for entities the player does not own', () => {
    const s = humanGame();
    const enemyVil = s.ents.find((e) => e.owner === 1 && e.type === 'villager')!;
    const x = enemyVil.x;
    step(s, [{ p: 0, c: { t: 'move', ids: [enemyVil.id], x: 5, y: 5 } }]);
    for (let i = 0; i < 40; i++) step(s, []);
    expect(enemyVil.x).toBe(x);
  });

  it('bots develop an economy and an army', () => {
    const s = createGame(botConfig(2));
    for (let i = 0; i < 20 * 60 * 9; i++) step(s, []);
    for (const p of s.players) {
      const units = s.ents.filter((e) => e.owner === p.id && e.k === K_UNIT);
      const buildings = s.ents.filter((e) => e.owner === p.id && e.k === K_BUILDING);
      expect(units.filter((u) => u.type === 'villager').length).toBeGreaterThan(18);
      expect(buildings.length).toBeGreaterThan(8);
      expect(p.age).toBeGreaterThanOrEqual(1);
    }
  });
});
