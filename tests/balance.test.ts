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
import {
  computePlayerStats, createGame, defaultConfig, FARM_RATE, FOOD, GATHER_RATE, GOLD, K_UNIT, spawnUnit, step, STONE, TECHS, UNITS,
} from '../src/sim';
import { LEVELS } from '../src/sim/ai';
import { Army, armyFight, fight, score, Side, siege } from '../scripts/arena-lib';

const PRINT = process.env.BALANCE_PRINT === '1';
const note = (what: string, value: unknown): void => {
  if (PRINT) console.log(`${what}: ${typeof value === 'number' ? value : JSON.stringify(value)}`);
};

const dist = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(ax - bx, ay - by);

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
  it('lancers ride down archers, and swords that have no upgrades yet', () => {
    expect(duel(full('knight', CITADEL), full('archer', CITADEL))).toBeGreaterThan(20);
    expect(duel(plain('knight', CITADEL), plain('militia', CITADEL))).toBeGreaterThan(30);
  });
  it('swords with every upgrade stand up to lancers, and are not run over by them', () => {
    // They were run over (+29 for the lancers), which left spears as the one thing a lancer lost to
    // (docs/BALANCE.md, "The lancer, after test play").
    const v = duel(full('knight', CITADEL), full('militia', CITADEL));
    expect(v).toBeLessThan(10);
    expect(v).toBeGreaterThan(-60);
  });
  it('archers still beat spearmen, skirmishers still beat archers', () => {
    expect(duel(full('archer', CITADEL), full('spearman', CITADEL))).toBeGreaterThan(20);
    expect(duel(full('skirmisher', CITADEL), full('archer', CITADEL))).toBeGreaterThan(30);
  });
  it('catapults punish a clump of infantry and die to cavalry that reaches them', () => {
    // A fight in which a few stones decide everything swings widely with how the two sides happen to line
    // up: one army value and one distance say little (the same fight gave +50 and, with the soldiers lined
    // up from the other end, +7). So this one is the mean of eight: two army values, a battery of five or
    // six catapults against a crowd, at four distances. A smaller battery is run down before it has thrown
    // enough, which is as it should be: catapults are bought in numbers.
    let sum = 0;
    let fights = 0;
    for (const budget of [1500, 1800]) {
      for (const gap of [10, 12, 14, 16]) {
        const a = full('catapult', CITADEL);
        const b = full('militia', CITADEL);
        sum += (score(fight(a, b, { budget, gap })) - score(fight(b, a, { budget, gap }))) / 2;
        fights++;
      }
    }
    const mean = Math.round((sum / fights) * 100);
    note('catapult vs militia age 2 "all", mean of eight', mean);
    expect(mean).toBeGreaterThan(10);
    expect(duel(full('knight', CITADEL), full('catapult', CITADEL))).toBeGreaterThan(15);
  });
});

describe('the lancer, after test play: heavy cavalry was far too strong, and spears and archers did too little to it', () => {
  // What stood behind the report, measured (docs/BALANCE.md, "The lancer, after test play"): ten lancers
  // rode down fifteen spearmen and thirty archers without losing the fight, spears with archers behind them
  // lost to lancers of the same price until the Citadel Age's upgrades were all bought, and an arrow took 3
  // of a lancer's 115 health. Each case here failed with the lancer as it was.
  const BANNER_TECHS = Object.keys(TECHS).filter((k) => TECHS[k].toAge === undefined && TECHS[k].age <= BANNER);
  /** Heads left on each side of a fight by numbers, the mean of both ways round: [side a, side b]. */
  const heads = (a: Side, b: Side): [number, number] => {
    const r1 = fight(a, b);
    const r2 = fight(b, a);
    return [(r1.left[0] + r2.left[1]) / 2, (r1.left[1] + r2.left[0]) / 2];
  };
  const states: [string, number, Side['techs']][] = [
    ['Citadel Age, no upgrades', CITADEL, 'none'],
    ['Citadel Age, the Banner Age\'s upgrades', CITADEL, BANNER_TECHS],
    ['Citadel Age, every upgrade', CITADEL, 'all'],
    ['Crown Age, every upgrade', CROWN, 'all'],
  ];

  it('fifteen spearmen beat ten lancers, which cost half as much again, at every stage', () => {
    for (const [name, age, techs] of states) {
      const [lancers, spears] = heads({ unit: 'knight', age, techs, count: 10 }, { unit: 'spearman', age, techs, count: 15 });
      note(`10 lancers vs 15 spearmen, ${name}`, [lancers, spears]);
      expect(lancers, name).toBe(0);
      expect(spears, name).toBeGreaterThanOrEqual(5);
    }
  });

  it('spears with archers behind them beat lancers of the same price at every stage, upgrades or none', () => {
    for (const [name, age, techs] of states) {
      const lancers: Army = { units: { knight: 20 }, age, techs };
      const answer: Army = { units: { spearman: 25, archer: 19 }, age, techs };
      const r1 = armyFight(lancers, answer);
      const r2 = armyFight(answer, lancers);
      expect(Math.abs(r1.value[0] - r1.value[1]), name).toBeLessThan(0.01 * r1.value[0]);
      note(`20 lancers vs 25 spearmen and 19 archers, ${name}`, [r1.valueLeft, r2.valueLeft]);
      expect(r1.winner, name).toBe(1);
      expect(r2.winner, name).toBe(0);
      expect((r1.valueLeft[1] + r2.valueLeft[0]) / 2, name).toBeGreaterThan(0.4);
    }
  });

  it('a pikeman with the Citadel Age\'s upgrades beats a lancer with them, one against one', () => {
    const [lancer, pike] = heads({ unit: 'knight', age: CITADEL, techs: 'all', count: 1 }, { unit: 'spearman', age: CITADEL, techs: 'all', count: 1 });
    expect([lancer, pike]).toEqual([0, 1]);
  });

  it('arrows bite: an arrow takes a twenty-fifth of a lancer or more, and thirty archers bring down ten lancers', () => {
    for (const [name, age, techs] of states) {
      const on: Record<string, boolean> = {};
      for (const k of techs === 'all' ? Object.keys(TECHS).filter((t) => TECHS[t].toAge === undefined && TECHS[t].age <= age) : techs === 'none' ? [] : techs as string[]) on[k] = true;
      const st = computePlayerStats('', age, on).types;
      const arrow = st.archer.atk - st.knight.armorP;
      note(`arrows to bring down a lancer, ${name}`, Math.ceil(st.knight.hp / arrow));
      expect(Math.ceil(st.knight.hp / arrow), name).toBeLessThanOrEqual(25);
    }
    const [lancers, archers] = heads({ unit: 'knight', age: CITADEL, techs: 'all', count: 10 }, { unit: 'archer', age: CITADEL, techs: 'all', count: 30 });
    note('10 lancers vs 30 archers, Citadel Age, every upgrade', [lancers, archers]);
    expect(lancers).toBe(0);
    // ...and cavalry is still the answer to archers: at the same price the lancers ride them down.
    expect(duel(plain('knight', CITADEL), plain('archer', CITADEL))).toBeGreaterThan(40);
  });

  it('a lancer is still the strongest soldier there is, one against one', () => {
    for (const foe of ['militia', 'spearman', 'archer', 'skirmisher', 'scout']) {
      const [lancer, other] = heads({ unit: 'knight', age: CITADEL, techs: 'none', count: 1 }, { unit: foe, age: CITADEL, techs: 'none', count: 1 });
      expect([lancer, other], foe).toEqual([1, 0]);
    }
  });
});

describe('no unit is good against everything and none is useless', () => {
  for (const [name, age, techs] of [['Banner Age, no upgrades', BANNER, 'none'], ['Crown Age, every upgrade', CROWN, 'all']] as const) {
    it(name, () => {
      const units = Object.keys(UNITS).filter((k) => UNITS[k].age <= age && !UNITS[k].onlyBuildings && !UNITS[k].canGather && !UNITS[k].wild && !UNITS[k].hero);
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
  it('a town can be taken without gold: the ram costs none and four of them flatten a hall', () => {
    // The ore runs out. When rams cost gold, even team games between bots never ended
    // (docs/BALANCE.md, "Wars that could not end"): keep a way to break buildings that needs none.
    expect(UNITS.ram.cost[GOLD]).toBe(0);
    const rams = siege({ unit: 'ram', count: 4, age: CROWN, techs: 'none' }, 'hall', { age: CROWN, techs: 'all' });
    note('4 rams vs a Crown Age hall', rams);
    expect(rams.destroyed).toBe(true);
    expect(rams.seconds).toBeLessThan(90);
  });
  it('a palisade falls to a few swords at once, a stone wall holds them and falls to rams', () => {
    const stakes = siege({ unit: 'militia', count: 5, age: BANNER, techs: 'none' }, 'palisade', { age: BANNER });
    const stone = siege({ unit: 'militia', count: 10, age: BANNER, techs: 'none' }, 'wall', { age: BANNER }, { maxSeconds: 90 });
    const rams = siege({ unit: 'ram', count: 3, age: CITADEL, techs: 'none' }, 'wall', { age: CITADEL });
    note('5 militia vs palisade', stakes);
    note('10 militia vs stone wall, 90 s', stone);
    note('3 rams vs stone wall', rams);
    expect(stakes.destroyed).toBe(true);
    expect(stakes.seconds).toBeLessThan(60);
    expect(stone.destroyed).toBe(false);
    expect(rams.destroyed).toBe(true);
    expect(rams.seconds).toBeLessThan(60);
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
    // Easy plays the plain game, to the end. From Medium up the bots spend what
    // they gather, play as a team and give up a lost game; Hard and Brutal also
    // weigh up a fight (and the towers behind it) before they take it.
    const [, easy, medium, hard, brutal] = LEVELS;
    expect(easy!.thrift || easy!.team || easy!.concede || easy!.upgrades || easy!.judge > 0).toBe(false);
    expect(medium!.team && hard!.team && brutal!.team).toBe(true);
    expect(medium!.concede && hard!.concede && brutal!.concede).toBe(true);
    expect(medium!.thrift && hard!.thrift && brutal!.thrift).toBe(true);
    expect(hard!.judge).toBeGreaterThan(0);
    expect(brutal!.judge).toBeGreaterThanOrEqual(hard!.judge);
    expect(hard!.fort).toBeGreaterThan(0);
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
  it('a Hard bot takes its villagers off gold and stone it has no use for', () => {
    // The first balance pass found bots banking about 1,400 by minute 15, most
    // of it gold they could not spend in the Banner Age and stone that only
    // towers and halls use. A thrifty level stops mining both when the pile is
    // big enough, and puts those villagers on food and wood.
    const cfg = defaultConfig();
    cfg.seed = 3;
    cfg.mapType = 'steppe';
    cfg.players = [
      { name: 'Hard', team: 0, color: 0, faction: 'valemark', ai: 3 },
      { name: 'Easy', team: 1, color: 1, faction: 'valemark', ai: 1 },
    ];
    const s = createGame(cfg);
    const p = s.players[0];
    let checked = 0;
    let rich = 0; // looks in a row (one every half minute) at which it had 700 gold banked in the Banner Age
    let heavy = 0; // looks in a row at which it had 330 stone banked
    let heavyChecked = 0;
    let worstGold = 0;
    let worstStone = 0;
    for (let i = 1; i <= 20 * 60 * 20 && s.winner === -1; i++) {
      step(s, []);
      if (i % 600 !== 0 || i < 20 * 60 * 6) continue;
      const on = [0, 0, 0, 0];
      for (const e of s.ents) {
        if (e.k === K_UNIT && !e.dead && e.owner === 0 && e.type === 'villager' && e.order && e.order.t === 'gather') on[e.order.res]++;
      }
      // In the Banner Age nothing it saves for costs more than 300 gold: with 700 banked, mining more is waste.
      // It takes its miners off one at a time as the pile grows, and a villager with ore in hand ends its trip
      // first, so the pile is given a minute and a half to show. (A bot holds one waystone, its own, and mines
      // the rest of its gold: when a bot that had won the outriders' fight held every waystone on the map, its
      // pile came from them and it hardly sent a miner out. See "The outriders" in docs/BALANCE.md.)
      rich = p.age === 1 && p.res[GOLD] >= 700 ? rich + 1 : 0;
      if (rich >= 4) { checked++; expect(on[GOLD]).toBeLessThanOrEqual(2); }
      // The stone pile is given one look to show, for the same reason: the last miners are taken off one a
      // decision, and never with ore in hand. A pile that passes 330 while two of them carry their load to the
      // camp is a pile the bot has done all it can about, and half a minute later they have to be gone. (As this
      // check first stood it asked at once, and it held by where the looks fell: when Valemark's farm cost 42
      // wood the pile of this game passed 330 with two miners on stone who were gone ten seconds later, between
      // two looks, and on two seeds in twelve a look fell on such a moment. At 40 wood one falls on it here.)
      heavy = p.res[STONE] >= 330 ? heavy + 1 : 0;
      if (heavy >= 2) { heavyChecked++; expect(on[STONE]).toBeLessThanOrEqual(1); }
      if (p.age === 1 && p.res[GOLD] > worstGold) worstGold = p.res[GOLD];
      if (p.res[STONE] > worstStone) worstStone = p.res[STONE];
    }
    note('Banner Age samples with 700 gold banked for a minute and a half', checked);
    note('largest gold pile of the Banner Age', worstGold);
    note('largest stone pile in 20 minutes', worstStone);
    note('looks with 330 stone banked for half a minute', heavyChecked);
    expect(s.rt.errors).toBe(0);
    expect(checked).toBeGreaterThan(0);
    expect(heavyChecked).toBeGreaterThan(0);
    expect(worstGold).toBeLessThan(1100);
    // A bot that keeps four percent of its villagers on stone whatever it holds is past 450 by minute 14.
    expect(worstStone).toBeLessThan(420);
  });
  it('allied bots agree on one enemy and come to an ally whose town is attacked', () => {
    const cfg = defaultConfig();
    cfg.seed = 5;
    cfg.mapType = 'steppe';
    cfg.players = [
      { name: 'Hard 1', team: 0, color: 0, faction: 'valemark', ai: 3 },
      { name: 'Hard 2', team: 0, color: 1, faction: 'valemark', ai: 3 },
      { name: 'Idle 1', team: 1, color: 2, faction: 'valemark', ai: 0 },
      { name: 'Idle 2', team: 1, color: 3, faction: 'valemark', ai: 0 },
    ];
    const s = createGame(cfg);
    for (let i = 0; i < 20 * 120; i++) step(s, []);
    // The first bot in seat order picks for the team; its ally reads the pick.
    const focus = (s.players[0].aiState as { focus: number }).focus;
    note('common target after two minutes', focus);
    expect(focus === 2 || focus === 3).toBe(true);
    // Player 0 has soldiers at home; eight enemy swordsmen walk into player 1's town.
    const home = s.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
    const ally = s.ents.find((e) => e.owner === 1 && e.type === 'hall')!;
    note('tiles between the allied halls', Math.round(dist(home.x, home.y, ally.x, ally.y)));
    const mine: number[] = [];
    for (let i = 0; i < 8; i++) mine.push(spawnUnit(s, 'militia', 0, home.x + 5 + (i % 4) * 0.7, home.y + 5 + Math.floor(i / 4) * 0.7).id);
    for (let i = 0; i < 8; i++) spawnUnit(s, 'militia', 2, ally.x + 5 + (i % 4) * 0.7, ally.y + 5 + Math.floor(i / 4) * 0.7);
    for (let i = 0; i < 60; i++) step(s, []);
    let marching = 0;
    for (const id of mine) {
      const u = s.rt.byId.get(id);
      const o = u && u.order;
      if (o && o.t === 'move' && o.am && dist(o.x, o.y, ally.x, ally.y) < 20) marching++;
    }
    note('soldiers of player 0 marching to the ally', marching);
    expect(marching).toBeGreaterThanOrEqual(5);
    expect(s.rt.errors).toBe(0);
  });
  it('a beaten bot resigns, but never while a human ally is still playing', () => {
    // Late in a game, a bot whose side has had under two fifths of the other
    // side's army and under three fifths of its population for eight minutes
    // gives up, so a contained bot does not have to be hunted down hall by hall.
    const late = (25 + 8) * 60 * 20;
    const play = (withAlly: boolean) => {
      const cfg = defaultConfig();
      cfg.seed = 9;
      cfg.mapType = 'steppe';
      cfg.players = [{ name: 'Hard', team: 0, color: 0, faction: 'valemark', ai: 3 }];
      if (withAlly) cfg.players.push({ name: 'Ally', team: 0, color: 1, faction: 'valemark', ai: 0 });
      cfg.players.push({ name: 'Foe', team: 1, color: 2, faction: 'valemark', ai: 0 });
      const s = createGame(cfg);
      const foe = cfg.players.length - 1;
      const hall = s.ents.find((e) => e.owner === foe && e.type === 'hall')!;
      for (let i = 0; i < 30; i++) spawnUnit(s, 'militia', foe, hall.x + 4 + (i % 10) * 0.7, hall.y + 4 + Math.floor(i / 10) * 0.7);
      s.tick = late; // the rule does not apply in the first 25 minutes
      for (let i = 0; i < 130; i++) step(s, []); // it takes stock on every tenth decision
      const ai = s.players[0].aiState as { lost: number };
      const noticed = ai.lost;
      ai.lost = late - 8 * 60 * 20; // as if it had looked this bad for eight minutes already
      for (let i = 0; i < 300 && s.winner === -1; i++) step(s, []);
      expect(s.rt.errors).toBe(0);
      return { s, noticed, lost: ai.lost };
    };
    const alone = play(false);
    note('bot alone against 30 swordsmen: noticed at tick, defeated, winner', [alone.noticed, alone.s.players[0].defeated, alone.s.winner]);
    expect(alone.noticed).toBeGreaterThanOrEqual(late);
    expect(alone.s.players[0].defeated).toBe(true);
    expect(alone.s.winner).toBe(1);
    const allied = play(true);
    note('bot with a human ally: noticed, lost since, defeated, winner', [allied.noticed, allied.lost, allied.s.players[0].defeated, allied.s.winner]);
    expect(allied.noticed).toBe(0);
    expect(allied.lost).toBe(0);
    expect(allied.s.players[0].defeated).toBe(false);
    expect(allied.s.winner).toBe(-1);
  });
});
