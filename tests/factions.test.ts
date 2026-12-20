// The factions (FACTIONS in src/sim/defs.ts): what each one's bonuses do to the numbers its player plays
// with.
//
// A faction is three lines that its players read (`perks`) and a list of effects that the game plays by,
// and nothing in the game ties the one to the other. This file does. Each line stands here beside the
// numbers it speaks of, and for every faction, at every age, the numbers that differ from those of a player
// without a faction have to be exactly those, changed to what the line says. So a bonus that is added,
// taken out or changed without its line fails here, and so does a line without its bonus.
//
// The Stormriders' second and third line are what bot matches asked for: with faster cavalry, a cheaper
// outrider and stables that go up sooner, and nothing else, they won 24 duels in a hundred against the other
// three factions, since none of that helps an economy as a whole or makes an army cheaper or better in a
// fight (docs/BALANCE.md, "The Stormriders"). Their lancers came to cost a tenth less then, and 13% less when
// four of them still won 42 of the default match in a hundred ("The two ends: Thornwood and the
// Stormriders"). The last group holds that their cheaper lancers leave the counters where they are.
//
// Valemark's second line is a number that bot matches asked for too. It was the last of the four by a little,
// and its farms cost a third less now, 40 wood, where they cost 30% less, 42: a step that is over level at
// no size of match, where the step after it, 39 wood, put four of Valemark first in the default match
// (docs/BALANCE.md, "Valemark").

import { describe, expect, it } from 'vitest';
import {
  BUILDINGS, computePlayerStats, createGame, defaultConfig, FACTION_KEYS, FACTIONS, musterTime, UNITS,
} from '../src/sim';
import { fight, score, Side } from '../scripts/arena-lib';

type Numbers = Record<string, unknown>;

const AGES = [0, 1, 2, 3];
const CITADEL = 2;

/** To a ten-thousandth: 18 * 0.6 is not quite 10.8 in floating point, and that is not what is asked here. */
const round = (v: unknown): unknown =>
  typeof v === 'number' ? Math.round(v * 10000) / 10000 : Array.isArray(v) ? v.map(round) : v;

/** The numbers of a player without a faction, at `age` and with `techs`. */
const plain = (age: number, techs: Record<string, boolean> = {}) => computePlayerStats('', age, techs);

/**
 * Every number of a player of faction `f` that is not what a player without a faction has: `unit.stat` for
 * a unit or a building, `mods.name` for what belongs to the player as a whole, with the faction's value.
 */
function changed(f: string, age: number, techs: Record<string, boolean> = {}): Numbers {
  const base = plain(age, techs);
  const own = computePlayerStats(f, age, techs);
  const out: Numbers = {};
  for (const key in base.types) {
    const a = base.types[key] as unknown as Numbers;
    const b = own.types[key] as unknown as Numbers;
    for (const stat in a) if (JSON.stringify(a[stat]) !== JSON.stringify(b[stat])) out[`${key}.${stat}`] = round(b[stat]);
  }
  const am = base.mods as unknown as Numbers;
  const bm = own.mods as unknown as Numbers;
  for (const m in am) if (JSON.stringify(am[m]) !== JSON.stringify(bm[m])) out[`mods.${m}`] = round(bm[m]);
  return out;
}

/** The units of a class, and the units a building trains. */
const ofClass = (cls: string): string[] => Object.keys(UNITS).filter((k) => UNITS[k].classes.indexOf(cls) >= 0);
const trainedAt = (building: string): string[] => BUILDINGS[building].trains ?? [];

/** `stat` of each of `keys`, as a player without a faction has it at `age`, put through `f`. */
function each(keys: string[], stat: 'hp' | 'speed' | 'time' | 'range', age: number, f: (v: number) => number): Numbers {
  const base = plain(age).types;
  const out: Numbers = {};
  for (const k of keys) out[`${k}.${stat}`] = round(f(base[k][stat]));
  return out;
}
/** The price of `key` at `share` of what it is, every resource rounded, as the game rounds it. */
const price = (key: string, age: number, share: number): Numbers =>
  ({ [`${key}.cost`]: plain(age).types[key].cost.map((c) => Math.round(c * share)) });

/**
 * Every faction's lines, in the order its players read them, each with the numbers it stands for at an age.
 * "Builds 40% faster" and "trains 20% faster" are the game's way of saying three fifths and four fifths of
 * the time.
 */
const LINES: Record<string, { line: string; does: (age: number) => Numbers }[]> = {
  valemark: [
    { line: 'Infantry +15% HP', does: (age) => each(ofClass('infantry'), 'hp', age, (v) => Math.round(v * 1.15)) },
    { line: 'Farms cost a third less', does: (age) => price('farm', age, 2 / 3) },
    { line: 'Houses and Watchtowers build 40% faster', does: (age) => each(['house', 'tower'], 'time', age, (v) => v * 0.6) },
  ],
  thornwood: [
    { line: 'Wood gathering +15%', does: () => ({ 'mods.gather': [1, 1.15, 1, 1] }) },
    { line: 'Archery Yard units train 20% faster', does: (age) => each(trainedAt('range'), 'time', age, (v) => v * 0.8) },
    { line: 'Archers +1 range from the Citadel Age', does: (age) => (age >= CITADEL ? each(ofClass('archer'), 'range', age, (v) => v + 1) : {}) },
  ],
  solari: [
    { line: 'Gold mining +10%', does: () => ({ 'mods.gather': [1, 1, 1.1, 1] }) },
    { line: 'Technologies cost 15% less', does: () => ({ 'mods.techCost': 0.85 }) },
    { line: 'Advancing an age is 15% faster', does: () => ({ 'mods.ageTime': 0.85 }) },
  ],
  stormriders: [
    {
      line: 'Cavalry +5% speed, Stables build 40% faster',
      does: (age) => ({ ...each(ofClass('cavalry'), 'speed', age, (v) => v * 1.05), ...each(['stable'], 'time', age, (v) => v * 0.6) }),
    },
    { line: 'Outriders cost 25% less, Lancers 13% less', does: (age) => ({ ...price('scout', age, 0.75), ...price('knight', age, 0.87) }) },
    { line: 'Villagers walk 10% faster', does: (age) => each(['villager'], 'speed', age, (v) => v * 1.1) },
  ],
};

describe('the factions: the lines a player reads and the numbers the game plays by', () => {
  it('every faction is held here, with the lines its players read', () => {
    expect(Object.keys(LINES).sort()).toEqual(FACTION_KEYS.slice().sort());
    for (const f of FACTION_KEYS) {
      expect(FACTIONS[f].key).toBe(f);
      expect(FACTIONS[f].perks).toEqual(LINES[f].map((l) => l.line));
      expect(FACTIONS[f].perks.length).toBe(3);
    }
  });

  it('at every age a faction changes the numbers its lines name, to what they say, and no others', () => {
    for (const f of FACTION_KEYS) {
      for (const age of AGES) {
        const said: Numbers = {};
        for (const l of LINES[f]) Object.assign(said, l.does(age));
        expect(changed(f, age), `${f} at age ${age}`).toEqual(said);
      }
    }
  });

  it('every line stands for something at some age, and no two lines of a faction for the same number', () => {
    for (const f of FACTION_KEYS) {
      const seen: Record<string, string> = {};
      for (const l of LINES[f]) {
        const keys = Object.keys(l.does(3));
        expect(keys.length, `${f}: "${l.line}"`).toBeGreaterThan(0);
        for (const k of keys) {
          expect(seen[k], `${f}: ${k} in "${l.line}" and "${seen[k]}"`).toBeUndefined();
          seen[k] = l.line;
        }
      }
    }
  });

  it('a faction\'s bonus stands on top of the technologies, not in place of them', () => {
    // The Stormriders' villagers are a tenth faster than anybody's before the handcart and after the wagon,
    // and their cheaper riders stay cheaper when every upgrade is in.
    const all: Record<string, boolean> = { handcarts: true, wagons: true, lightcav: true, barding: true, platebarding: true };
    const base = plain(3, all).types;
    const own = computePlayerStats('stormriders', 3, all).types;
    expect(base.villager.speed).toBeGreaterThan(plain(3).types.villager.speed * 1.2);
    expect(own.villager.speed).toBeCloseTo(base.villager.speed * 1.1, 9);
    expect(own.knight.cost).toEqual(base.knight.cost.map((c) => Math.round(c * 0.87)));
    expect(own.scout.cost).toEqual(base.scout.cost.map((c) => Math.round(c * 0.75)));
    expect(own.knight.hp).toBe(base.knight.hp);
    expect(own.knight.atk).toBe(base.knight.atk);
  });
});

describe('the Stormriders\' riders', () => {
  /** An equal-cost fight from side a's view, in percent of army value left, averaged with its mirror image. */
  const duel = (a: Side, b: Side): number => Math.round(((score(fight(a, b)) - score(fight(b, a))) / 2) * 100);
  const riders = (unit: string, age: number, techs: Side['techs']): Side => ({ unit, age, techs, faction: 'stormriders' });

  it('are cheaper, not better: one of theirs is one of anybody\'s in a fight', () => {
    const base = plain(CITADEL).types;
    const own = computePlayerStats('stormriders', CITADEL, {}).types;
    for (const k of ofClass('cavalry')) {
      for (const stat of ['hp', 'atk', 'armorM', 'armorP', 'range', 'reload'] as const) expect(own[k][stat], `${k}.${stat}`).toBe(base[k][stat]);
    }
  });

  it('still fall to spears at equal cost, in the Banner Age and in the Citadel Age with every upgrade', () => {
    expect(duel({ unit: 'spearman', age: 1, techs: 'none' }, riders('scout', 1, 'none'))).toBeGreaterThan(40);
    expect(duel({ unit: 'spearman', age: CITADEL, techs: 'all' }, riders('knight', CITADEL, 'all'))).toBeGreaterThan(40);
    // The same with a purse large enough for the price to show in the count: 21 lancers where anybody has 18.
    const purse = { budget: 2400 };
    const spears: Side = { unit: 'spearman', age: CITADEL, techs: 'all' };
    const theirs = riders('knight', CITADEL, 'all');
    expect(fight(theirs, spears, purse).count[0]).toBe(21);
    expect(fight({ unit: 'knight', age: CITADEL, techs: 'all' }, spears, purse).count[0]).toBe(18);
    expect(Math.round(((score(fight(spears, theirs, purse)) - score(fight(theirs, spears, purse))) / 2) * 100)).toBeGreaterThan(40);
  });

  it('still ride down archers, and swords that have no upgrades, by a little more than anybody\'s lancers for the same money', () => {
    for (const [foe, techs] of [['archer', 'all'], ['archer', 'none'], ['militia', 'none']] as const) {
      const theirs = duel(riders('knight', CITADEL, techs), { unit: foe, age: CITADEL, techs });
      const anybodys = duel({ unit: 'knight', age: CITADEL, techs }, { unit: foe, age: CITADEL, techs });
      expect(theirs, foe).toBeGreaterThan(10);
      expect(theirs, foe).toBeGreaterThanOrEqual(anybodys);
      // A lower price is more lancers for the same money (ten here, where anybody has nine), not another kind
      // of fight.
      expect(theirs - anybodys, foe).toBeLessThan(25);
    }
  });

  it('against swords with every upgrade, a fight that is near even for anybody\'s lancers, have the one lancer more that turns it', () => {
    // Since the lancer was brought down after test play (docs/BALANCE.md, "The lancer, after test play"),
    // swords with every upgrade stand up to lancers of the same price: nine of anybody's lose to seventeen by
    // a little. Ten for the same money win by a little, and no more than that.
    const swords: Side = { unit: 'militia', age: CITADEL, techs: 'all' };
    const theirs = duel(riders('knight', CITADEL, 'all'), swords);
    const anybodys = duel({ unit: 'knight', age: CITADEL, techs: 'all' }, swords);
    expect(theirs).toBeGreaterThanOrEqual(anybodys);
    expect(theirs).toBeLessThan(40);
    expect(anybodys).toBeGreaterThan(-60);
  });

  it('in Keepfall, where no faction\'s bonuses count, come at everybody\'s pace', () => {
    // A keep musters a soldier in the time its price says, so a cheaper lancer used to come a tenth sooner there
    // and a cheaper outrider a quarter. No faction has anything in Keepfall now (tests/keepfall.test.ts,
    // "keepfall: factions"); in the standard game the prices are what the lines above say.
    const duel = (mode: string) => {
      const cfg = defaultConfig();
      cfg.mode = mode;
      cfg.players = [
        { name: 'Riders', team: 0, color: 0, faction: 'stormriders', ai: 0 },
        { name: 'Others', team: 1, color: 1, faction: 'valemark', ai: 0 },
      ];
      return createGame(cfg);
    };
    const state = duel('keepfall');
    for (const u of ['knight', 'scout', 'spearman']) expect(musterTime(state, 0, u), u).toBe(musterTime(state, 1, u));
    expect(musterTime(state, 0, 'knight')).toBeCloseTo(135 / 14, 9);
    const standard = duel('standard');
    const cost = (pid: number, u: string) => standard.rt.stats[pid].types[u].cost.reduce((a, b) => a + b, 0);
    expect(cost(0, 'knight') / cost(1, 'knight')).toBeCloseTo(117 / 135, 9);
    expect(cost(0, 'scout') / cost(1, 'scout')).toBeCloseTo(0.75, 9);
  });
});
