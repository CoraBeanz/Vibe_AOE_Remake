// Balance invariants: the counter relations, siege rules and bot ladder
// direction that the numbers in src/sim/defs.ts and the bots in src/sim/ai.ts
// are tuned for (method and findings: docs/BALANCE.md).
//
// Every check is a small deterministic fight on a cleared field (see
// scripts/arena-lib.ts) or a short bot game, and the margins are wide: a
// failure means a relation flipped, not that a number moved a little. When a
// deliberate balance change trips one, re-measure with scripts/arena.ts and
// move the threshold in the same commit.
//
// BALANCE_PRINT=1 npx vitest run tests/balance.test.ts   prints every measured value.

import { describe, expect, it } from 'vitest';
import { createGame, defaultConfig, FARM_RATE, FOOD, GATHER_RATE, K_UNIT, step, UNITS } from '../src/sim';
import { LEVELS } from '../src/sim/ai';
import { fight, score, Side, siege } from '../scripts/arena-lib';

const PRINT = process.env.BALANCE_PRINT === '1';
const note = (what: string, value: unknown): void => {
  if (PRINT) console.log(`${what}: ${typeof value === 'number' ? value : JSON.stringify(value)}`);
};

const BANNER = 1;
const CITADEL = 2;
const CROWN = 3;

/**
 * Result of an equal-cost fight from side a's view, in percent of army value
 * left: +60 = a won with 60% alive, -40 = b won with 40% alive. Without micro
 * a fight is averaged with its mirror image (the side spawned first acts
 * first, which is worth a few points).
 */
function duel(a: Side, b: Side): number {
  const micro = (a.micro && a.micro !== 'none') || (b.micro && b.micro !== 'none');
  const v = micro ? score(fight(a, b)) : (score(fight(a, b)) - score(fight(b, a))) / 2;
  const r = Math.round(v * 100);
  note(`${a.unit}${a.micro ? `(${a.micro})` : ''} vs ${b.unit} age ${a.age} ${JSON.stringify(a.techs ?? 'none')}`, r);
  return r;
}
const plain = (unit: string, age: number): Side => ({ unit, age, techs: 'none' });
const full = (unit: string, age: number): Side => ({ unit, age, techs: 'all' });

describe('counters at equal cost, Banner Age without upgrades', () => {
  it('spearmen beat cavalry', () => {
    expect(duel(plain('spearman', BANNER), plain('scout', BANNER))).toBeGreaterThan(50);
  });
  it('archers and swords beat spearmen', () => {
    expect(duel(plain('archer', BANNER), plain('spearman', BANNER))).toBeGreaterThan(25);
    expect(duel(plain('militia', BANNER), plain('spearman', BANNER))).toBeGreaterThan(15);
  });
  it('skirmishers and cavalry beat archers', () => {
    expect(duel(plain('skirmisher', BANNER), plain('archer', BANNER))).toBeGreaterThan(40);
    expect(duel(plain('scout', BANNER), plain('archer', BANNER))).toBeGreaterThan(30);
  });
  it('skirmishers are a specialist: swords run them over', () => {
    expect(duel(plain('militia', BANNER), plain('skirmisher', BANNER))).toBeGreaterThan(30);
  });
});

describe('counters at equal cost, Citadel Age with every upgrade', () => {
  it('spearmen still beat cavalry, lancers included', () => {
    expect(duel(full('spearman', CITADEL), full('knight', CITADEL))).toBeGreaterThan(40);
    expect(duel(full('spearman', CITADEL), full('scout', CITADEL))).toBeGreaterThan(40);
  });
  it('lancers ride down archers and swords', () => {
    expect(duel(full('knight', CITADEL), full('archer', CITADEL))).toBeGreaterThan(20);
    expect(duel(full('knight', CITADEL), full('militia', CITADEL))).toBeGreaterThan(10);
  });
  it('archers still beat spearmen, skirmishers still beat archers', () => {
    expect(duel(full('archer', CITADEL), full('spearman', CITADEL))).toBeGreaterThan(20);
    expect(duel(full('skirmisher', CITADEL), full('archer', CITADEL))).toBeGreaterThan(30);
  });
  it('catapults punish a clump of infantry and die to cavalry that reaches them', () => {
    expect(duel(full('catapult', CITADEL), full('militia', CITADEL))).toBeGreaterThan(15);
    expect(duel(full('knight', CITADEL), full('catapult', CITADEL))).toBeGreaterThan(15);
  });
});

describe('no unit is good against everything and none is useless', () => {
  for (const [name, age, techs] of [['Banner Age, no upgrades', BANNER, 'none'], ['Crown Age, every upgrade', CROWN, 'all']] as const) {
    it(name, () => {
      const units = Object.keys(UNITS).filter((k) => UNITS[k].age <= age && !UNITS[k].onlyBuildings && !UNITS[k].canGather);
      const wins: Record<string, number> = {};
      for (const u of units) wins[u] = 0;
      for (let i = 0; i < units.length; i++) {
        for (let j = i + 1; j < units.length; j++) {
          const a: Side = { unit: units[i], age, techs };
          const b: Side = { unit: units[j], age, techs };
          const v = score(fight(a, b)) - score(fight(b, a));
          if (v > 0) wins[units[i]]++;
          else if (v < 0) wins[units[j]]++;
        }
      }
      note(`wins of ${units.length - 1}, ${name}`, wins);
      for (const u of units) {
        expect(wins[u], `${u} beats every other unit at equal cost`).toBeLessThan(units.length - 1);
        expect(wins[u], `${u} beats nothing at equal cost`).toBeGreaterThan(0);
      }
    });
  }
});

describe('hit and run', () => {
  const kiting: Side = { unit: 'archer', age: BANNER, techs: 'none', micro: 'bot' };
  it('archers that step back between shots shred slow infantry', () => {
    expect(duel(kiting, plain('militia', BANNER))).toBeGreaterThan(50);
    expect(duel(kiting, plain('spearman', BANNER))).toBeGreaterThan(50);
  });
  it('but cavalry and skirmishers still answer them', () => {
    expect(duel(kiting, plain('scout', BANNER))).toBeLessThan(-20);
    expect(duel(kiting, plain('skirmisher', BANNER))).toBeLessThan(-30);
  });
});

describe('buildings under attack', () => {
  it('a watchtower stops a handful of swords, not a real push', () => {
    const few = siege({ unit: 'militia', count: 5, age: BANNER, techs: 'none' }, 'tower', { age: BANNER });
    const many = siege({ unit: 'militia', count: 12, age: BANNER, techs: 'none' }, 'tower', { age: BANNER });
    note('5 militia vs tower', few);
    note('12 militia vs tower', many);
    expect(few.destroyed).toBe(false);
    expect(many.destroyed).toBe(true);
  });
  it('arrows do not take a tower, rams flatten it and shrug off its fire', () => {
    const arrows = siege({ unit: 'archer', count: 12, age: BANNER, techs: 'none' }, 'tower', { age: BANNER });
    const rams = siege({ unit: 'ram', count: 2, age: CITADEL, techs: 'none' }, 'tower', { age: CITADEL });
    note('12 archers vs tower', arrows);
    note('2 rams vs tower', rams);
    expect(arrows.destroyed).toBe(false);
    expect(rams.destroyed).toBe(true);
    expect(rams.attackersLost).toBe(0);
    expect(rams.seconds).toBeLessThan(60);
  });
  it('the great hall holds off an early rush by itself but not an army', () => {
    const rush = siege({ unit: 'militia', count: 10, age: 0, techs: 'none' }, 'hall', { age: 0 });
    const army = siege({ unit: 'militia', count: 24, age: BANNER, techs: 'none' }, 'hall', { age: BANNER });
    note('10 militia vs hall, Hearth Age', rush);
    note('24 militia vs hall, Banner Age', army);
    expect(rush.destroyed).toBe(false);
    expect(army.destroyed).toBe(true);
  });
});

describe('veterancy', () => {
  it('ranks help without snowballing', () => {
    const vets: Side = { unit: 'militia', age: BANNER, techs: 'none', count: 12, rank: 3 };
    const same = Math.round(100 * score(fight(vets, { unit: 'militia', age: BANNER, techs: 'none', count: 12 })));
    const swarm = Math.round(100 * score(fight(vets, { unit: 'militia', age: BANNER, techs: 'none', count: 22 })));
    note('12 rank-3 militia vs 12 fresh', same);
    note('12 rank-3 militia vs 22 fresh', swarm);
    expect(same).toBeGreaterThan(20);
    expect(swarm).toBeLessThan(0);
  });
});

describe('economy and start', () => {
  it('starts with room for four more villagers before the first house', () => {
    const s = createGame(defaultConfig());
    for (const p of s.players) {
      expect(p.pop).toBe(6);
      expect(p.popCap).toBe(10);
    }
  });
  it('farms never run out but are slower than gathering food from the land', () => {
    expect(FARM_RATE).toBeLessThan(GATHER_RATE[FOOD]);
    expect(FARM_RATE).toBeGreaterThan(GATHER_RATE[FOOD] * 0.8);
  });
});

describe('bots', () => {
  it('every level is a step up from the one below, and none gets free resources', () => {
    for (let i = 2; i <= 4; i++) {
      const lo = LEVELS[i - 1]!;
      const hi = LEVELS[i]!;
      expect(hi.think).toBeLessThanOrEqual(lo.think);
      expect(hi.vils).toBeGreaterThan(lo.vils);
      expect(hi.armyMax).toBeGreaterThan(lo.armyMax);
      expect(hi.prod).toBeGreaterThanOrEqual(lo.prod);
      expect(hi.firstAttack).toBeLessThanOrEqual(lo.firstAttack);
    }
    for (let i = 1; i <= 4; i++) expect(Object.keys(LEVELS[i]!)).not.toContain('bonus');
  });
  it('a Hard bot out-develops an Easy one within ten minutes', () => {
    const cfg = defaultConfig();
    cfg.seed = 3;
    cfg.mapType = 'steppe';
    cfg.players = [
      { name: 'Hard', team: 0, color: 0, faction: 'valemark', ai: 3 },
      { name: 'Easy', team: 1, color: 1, faction: 'valemark', ai: 1 },
    ];
    const s = createGame(cfg);
    for (let i = 0; i < 20 * 600 && s.winner === -1; i++) step(s, []);
    const vils = [0, 0];
    for (const e of s.ents) if (e.k === K_UNIT && !e.dead && e.type === 'villager' && e.owner >= 0) vils[e.owner]++;
    note('villagers at 10 min, Hard and Easy', vils);
    note('ages at 10 min', s.players.map((p) => p.age));
    expect(s.rt.errors).toBe(0);
    expect(vils[0]).toBeGreaterThan(vils[1] * 1.3);
    expect(s.players[0].age).toBeGreaterThanOrEqual(s.players[1].age);
    // The same villagers working the same land: gathering is not boosted for either.
    const got = s.players.map((p) => p.score.gathered.reduce((a, b) => a + b, 0));
    note('gathered at 10 min', got);
    expect(got[0] / vils[0]).toBeLessThan((got[1] / vils[1]) * 1.6);
  });
});
