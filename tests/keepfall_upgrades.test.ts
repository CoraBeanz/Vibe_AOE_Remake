// Keepfall's upgrades (src/sim/keepfall_works.ts, src/sim/ai_works.ts): the
// Forge and the Guildhall that every player starts with, the technologies a
// player researches there for nothing but time, what an age opens and what it
// still hands out, what the technologies of that mode do, that the works
// cannot be hurt and keep nobody in the game, and what the bots research.
// The rest of the mode is tested in keepfall.test.ts and keepfall_bots.test.ts.

import { describe, expect, it } from 'vitest';
import { isFoe } from '../src/client/orders';
import { LEVELS } from '../src/sim/ai';
import type { AIState } from '../src/sim/ai';
import { techWorth, worksDuty } from '../src/sim/ai_works';
import { applyDamage } from '../src/sim/combat';
import {
  applyCommand, BUILDINGS, canAttack, Command, computePlayerStats, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, isWork, K_BUILDING,
  K_UNIT, KEEPFALL_AGE_KILLS, KEEPFALL_WORKS, MAP_TYPES, maxHpOf, openResearch, refreshStats, researchedInKeepfall, serializeState, SimEvent, spawnBuilding,
  spawnUnit, statsOf, step, techCost, techPrice, TECHS, TICK_RATE, UNITS, worksOf, worksProof,
} from '../src/sim';

const MINUTE = 60 * TICK_RATE;

/** A match: one entry of `levels` per player (0 = an idle human), on the teams given. */
function game(levels: number[] = [0, 0], teams: number[] = [0, 1], seed = 77, mapType = 'steppe', mode = 'keepfall'): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = mapType;
  cfg.mode = mode;
  cfg.players = levels.map((ai, i) => ({ name: `P${i + 1}`, team: teams[i], color: i, faction: 'valemark', ai }));
  return createGame(cfg);
}

const own = (s: GameState, pid: number, type: string): Entity[] => s.ents.filter((e) => e.owner === pid && e.type === type && !e.dead);
const work = (s: GameState, pid: number, type: string): Entity => own(s, pid, type)[0];

/** Step `ticks` ticks, giving `cmds` to player `pid` on the first; returns every event of those ticks. */
function run(s: GameState, ticks: number, pid = 0, cmds: Command[] = []): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    step(s, i === 0 ? cmds.map((c) => ({ p: pid, c })) : []);
    for (const ev of s.events) events.push(ev);
  }
  return events;
}

/** Take player `pid` to `age` by its kills. */
function toAge(s: GameState, pid: number, age: number): void {
  s.players[pid].score.kills = KEEPFALL_AGE_KILLS[age - 1];
  run(s, 2);
  expect(s.players[pid].age).toBe(age);
}

/** Ticks a technology takes. */
const ticksOf = (key: string): number => Math.ceil(TECHS[key].time * TICK_RATE);

/** The technologies the works research, by the work that has them. */
const listOf = (type: string): string[] => BUILDINGS[type].techs ?? [];

describe('keepfall upgrades: the works of a start', () => {
  it('every player has a finished Forge and a finished Guildhall, on every kind of map and at every size', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (const n of [2, 4, 8]) {
        for (const seed of [3, 41]) {
          const levels = new Array(n).fill(0);
          const teams = levels.map((_, i) => (i < n / 2 ? 0 : 1));
          const s = game(levels, teams, seed, mapType);
          const tag = `${mapType} ${n} players seed ${seed}`;
          for (const p of s.players) {
            const st = s.map.starts[p.id];
            for (const type of KEEPFALL_WORKS) {
              const all = own(s, p.id, type);
              expect(all.length, `${tag}: ${type} of player ${p.id}`).toBe(1);
              const b = all[0];
              expect(b.built).toBe(true);
              expect(b.hp).toBe(maxHpOf(s, b));
              // Near the keep, and not against it: soldiers and rams get round a keep on every side.
              const d = Math.sqrt((b.x - st.x) * (b.x - st.x) + (b.y - st.y) * (b.y - st.y));
              expect(d, `${tag}: ${type} of player ${p.id} is ${d.toFixed(1)} tiles from its start`).toBeLessThan(14);
              const keep = own(s, p.id, 'keep')[0];
              const gap = Math.max(Math.abs(b.x - keep.x), Math.abs(b.y - keep.y)) - (BUILDINGS[type].size + BUILDINGS.keep.size) / 2;
              expect(gap, `${tag}: ${type} of player ${p.id} stands ${gap} tiles from its keep`).toBeGreaterThanOrEqual(3);
            }
            expect(worksOf(s, p.id).map((b) => b.type)).toEqual(KEEPFALL_WORKS);
          }
          expect(s.rt.errors).toBe(0);
        }
      }
    }
  });

  it('they stand behind the keep, seen from the middle of the map, and the same way round for everybody', () => {
    for (const n of [2, 8]) {
      const levels = new Array(n).fill(0);
      const s = game(levels, levels.map((_, i) => (i < n / 2 ? 0 : 1)), 12);
      const { w, h } = s.map;
      for (const p of s.players) {
        const st = s.map.starts[p.id];
        const out = { x: st.x - w / 2, y: st.y - h / 2 };
        const hands: number[] = [];
        for (const type of KEEPFALL_WORKS) {
          const b = work(s, p.id, type);
          // Further from the middle than the start is.
          expect((b.x - st.x) * out.x + (b.y - st.y) * out.y, `${type} of player ${p.id}`).toBeGreaterThan(0);
          // Which hand of the line from the middle through the start it is on.
          hands.push(Math.sign(out.x * (b.y - st.y) - out.y * (b.x - st.x)));
        }
        expect(hands, `player ${p.id}`).toEqual([1, -1]);
      }
    }
  });

  it('a duel has them at the same place for both, turned by half a circle', () => {
    // (Where the ground has room at both ends, as on this map: a tree in the way moves a work, and the trees
    // of the two ends are not each other's picture. Seed 5 has a start due south of the middle, where two
    // places are equally near the one that is wanted and the choice between them has to turn with the player.)
    for (const seed of [77, 2, 5]) {
      const s = game([0, 0], [0, 1], seed);
      const { w, h } = s.map;
      const a = s.map.starts[0];
      const b = s.map.starts[1];
      expect([a.x + b.x, a.y + b.y]).toEqual([w, h]);
      for (const type of KEEPFALL_WORKS) {
        const wa = work(s, 0, type);
        const wb = work(s, 1, type);
        expect([wa.x + wb.x, wa.y + wb.y], `${type}, seed ${seed}`).toEqual([w, h]);
      }
    }
  });

  it('a standard match has no Guildhall, and nobody can build one', () => {
    const s = game([0, 0], [0, 1], 77, 'steppe', 'standard');
    expect(s.ents.some((e) => e.type === 'guildhall')).toBe(false);
    expect(BUILDINGS.guildhall.menu).toBe(-1);
    const hall = s.ents.find((e) => e.type === 'hall' && e.owner === 0)!;
    const vil = s.ents.find((e) => e.type === 'villager' && e.owner === 0)!;
    s.players[0].res = [5000, 5000, 5000, 5000];
    run(s, 5, 0, [{ t: 'build', ids: [vil.id], type: 'guildhall', tx: hall.tx + 8, ty: hall.ty } as Command]);
    expect(s.ents.some((e) => e.type === 'guildhall')).toBe(false);
    expect(s.rt.errors).toBe(0);
  });
});

describe('keepfall upgrades: an age opens them, the player researches them', () => {
  it('every technology a work researches is on one list only, and its earlier steps are on the same list and no later than it', () => {
    const seen: Record<string, string> = {};
    for (const type of KEEPFALL_WORKS) {
      for (const key of listOf(type)) {
        expect(TECHS[key], key).toBeDefined();
        expect(seen[key], `${key} is on two lists`).toBeUndefined();
        seen[key] = type;
        expect(researchedInKeepfall(key)).toBe(true);
        for (const r of TECHS[key].requires ?? []) {
          expect(listOf(type).indexOf(r), `${key} needs ${r}`).toBeGreaterThanOrEqual(0);
          expect(TECHS[r].age).toBeLessThanOrEqual(TECHS[key].age);
        }
      }
    }
    // The Guildhall is a building of this mode alone, so everything on its list is.
    for (const key of listOf('guildhall')) expect(TECHS[key].keepfall, key).toBe(true);
    // And a drill is not researched: it comes with its age.
    for (const key of ['swordsman', 'longsword', 'pikeman', 'crossbow', 'lightcav', 'cavalier']) expect(researchedInKeepfall(key), key).toBe(false);
    expect(isWork('forge')).toBe(true);
    expect(isWork('guildhall')).toBe(true);
    expect(isWork('keep')).toBe(false);
  });

  it('an age hands out the drills and nothing that a work researches, all the way to the last age', () => {
    const s = game();
    for (let age = 1; age <= 3; age++) {
      toAge(s, 0, age);
      const p = s.players[0];
      for (const key in TECHS) if (researchedInKeepfall(key)) expect(p.techs[key], `${key} in age ${age}`).toBeFalsy();
    }
    for (const key of ['swordsman', 'longsword', 'champion', 'pikeman', 'crossbow', 'arbalest', 'lightcav', 'cavalier']) {
      expect(s.players[0].techs[key], key).toBe(true);
    }
    expect(s.rt.errors).toBe(0);
  });

  it('what is open at a work follows the age and the steps before', () => {
    const s = game();
    const forge = work(s, 0, 'forge');
    const hall = work(s, 0, 'guildhall');
    // The Hearth Age: nothing at the Forge yet, the first step of stone at the Guildhall.
    expect(openResearch(s, forge)).toEqual([]);
    expect(openResearch(s, hall)).toEqual(['stonework']);
    toAge(s, 0, 1);
    expect(openResearch(s, forge)).toEqual(['forging', 'scalemail', 'barding', 'fletching', 'paddedarmor']);
    toAge(s, 0, 2);
    // A second step waits for the first, whatever the age.
    expect(openResearch(s, forge)).toEqual(['forging', 'scalemail', 'barding', 'fletching', 'paddedarmor', 'leadingshots']);
    expect(openResearch(s, hall)).toEqual(['stonework']);
    s.players[0].techs.stonework = true;
    s.players[0].techs.forging = true;
    expect(openResearch(s, hall)).toEqual(['buttresses']);
    expect(openResearch(s, forge)).toContain('ironcasting');
    expect(openResearch(s, forge)).not.toContain('forging');
    toAge(s, 0, 3);
    expect(openResearch(s, hall)).toEqual(['buttresses', 'siegecraft']);
    // Everything of both lists can be had by the last age, each after its earlier steps.
    const p = s.players[0];
    for (let round = 0; round < 6; round++) {
      for (const b of [forge, hall]) for (const key of openResearch(s, b)) p.techs[key] = true;
    }
    for (const type of KEEPFALL_WORKS) for (const key of listOf(type)) expect(p.techs[key], key).toBe(true);
    expect(openResearch(s, forge)).toEqual([]);
    expect(openResearch(s, hall)).toEqual([]);
  });

  it('research costs nothing, takes its time and then counts', () => {
    const s = game();
    toAge(s, 0, 1);
    const p = s.players[0];
    p.res = [0, 0, 0, 0];
    expect(s.rt.stats[0].mods.techCost).toBe(0);
    expect(techPrice(s, 0, TECHS.forging)).toEqual([0, 0, 0, 0]);
    const forge = work(s, 0, 'forge');
    const man = spawnUnit(s, 'militia', 0, forge.x, forge.y + 4);
    const before = statsOf(s, man).atk;
    let events = run(s, 1, 0, [{ t: 'research', id: forge.id, tech: 'forging' }]);
    expect(events.some((e) => e.t === 'note')).toBe(false);
    expect(forge.q.length).toBe(1);
    expect(p.researching.forging).toBe(true);
    expect(p.res).toEqual([0, 0, 0, 0]);
    events = run(s, ticksOf('forging') - 3);
    expect(p.techs.forging).toBeFalsy();
    expect(statsOf(s, man).atk).toBe(before);
    events = run(s, 6);
    expect(p.techs.forging).toBe(true);
    expect(events.some((e) => e.t === 'tech' && e.owner === 0 && e.key === 'forging')).toBe(true);
    expect(statsOf(s, man).atk).toBe(before + 1);
    expect(forge.q.length).toBe(0);
    expect(p.res).toEqual([0, 0, 0, 0]);
    // The other player has none of it.
    expect(s.players[1].techs.forging).toBeFalsy();
    expect(s.rt.errors).toBe(0);
  });

  it('a technology before its age, before its earlier step, twice, or at the wrong building is refused', () => {
    const s = game();
    const forge = work(s, 0, 'forge');
    const hall = work(s, 0, 'guildhall');
    const keep = own(s, 0, 'keep')[0];
    const tried = (b: Entity, tech: string): number => { run(s, 1, 0, [{ t: 'research', id: b.id, tech }]); return forge.q.length + hall.q.length + keep.q.length; };
    const base = keep.q.length;
    expect(tried(forge, 'forging')).toBe(base); // the Banner Age's
    expect(tried(hall, 'buttresses')).toBe(base); // the Citadel Age's, and after Stonework
    expect(tried(forge, 'stonework')).toBe(base); // the Guildhall's
    expect(tried(hall, 'forging')).toBe(base);
    expect(tried(keep, 'stonework')).toBe(base);
    expect(tried(hall, 'age2')).toBe(base); // no age is researched in this mode
    toAge(s, 0, 2);
    expect(tried(hall, 'buttresses')).toBe(base); // still after Stonework
    expect(tried(forge, 'ironcasting')).toBe(base); // after Forging
    expect(tried(hall, 'stonework')).toBe(base + 1);
    expect(tried(hall, 'stonework')).toBe(base + 1); // not twice
    // Somebody else's work takes no order.
    expect(openResearch(s, work(s, 1, 'guildhall'))).toContain('stonework'); // open to them, at their own
    run(s, 1, 1, [{ t: 'research', id: hall.id, tech: 'stonework' }]);
    expect(hall.q.length).toBe(1);
    expect(s.players[1].researching.stonework).toBeFalsy();
    expect(s.rt.errors).toBe(0);
  });

  it('a work researches one technology after the other, and the two works at the same time', () => {
    const s = game();
    toAge(s, 0, 1);
    const forge = work(s, 0, 'forge');
    const hall = work(s, 0, 'guildhall');
    run(s, 1, 0, [
      { t: 'research', id: forge.id, tech: 'fletching' },
      { t: 'research', id: forge.id, tech: 'forging' },
      { t: 'research', id: hall.id, tech: 'stonework' },
    ]);
    expect(forge.q.map((it) => it.tech)).toEqual(['fletching', 'forging']);
    const p = s.players[0];
    // Fletching takes 30 seconds, Stonework 40, Forging 35 after Fletching.
    run(s, ticksOf('fletching') + 2);
    expect(p.techs.fletching).toBe(true);
    expect(p.techs.stonework).toBeFalsy();
    expect(p.techs.forging).toBeFalsy();
    run(s, ticksOf('stonework') - ticksOf('fletching') + 2);
    expect(p.techs.stonework).toBe(true);
    expect(p.techs.forging).toBeFalsy();
    run(s, ticksOf('fletching') + ticksOf('forging') - ticksOf('stonework') + 2);
    expect(p.techs.forging).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a cancelled technology gives nothing back, because nothing was paid, and can be ordered again', () => {
    const s = game();
    const hall = work(s, 0, 'guildhall');
    const p = s.players[0];
    const res = p.res.slice();
    run(s, 40, 0, [{ t: 'research', id: hall.id, tech: 'stonework' }]);
    run(s, 1, 0, [{ t: 'cancel', id: hall.id, idx: 0 }]);
    expect(hall.q.length).toBe(0);
    expect(p.researching.stonework).toBeFalsy();
    expect(p.res).toEqual(res);
    expect(openResearch(s, hall)).toContain('stonework');
    run(s, ticksOf('stonework') + 3, 0, [{ t: 'research', id: hall.id, tech: 'stonework' }]);
    expect(p.techs.stonework).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a snapshot taken while both works research continues bit for bit', () => {
    const s = game();
    toAge(s, 0, 1);
    run(s, 200, 0, [
      { t: 'research', id: work(s, 0, 'forge').id, tech: 'scalemail' },
      { t: 'research', id: work(s, 0, 'guildhall').id, tech: 'stonework' },
    ]);
    const t = deserializeState(serializeState(s));
    expect(hashState(t)).toBe(hashState(s));
    run(s, 900);
    run(t, 900);
    expect(s.players[0].techs.scalemail).toBe(true);
    expect(t.players[0].techs.stonework).toBe(true);
    expect(hashState(t)).toBe(hashState(s));
    expect(s.rt.errors).toBe(0);
    expect(t.rt.errors).toBe(0);
  });
});

describe('keepfall upgrades: the technologies of this mode count nowhere else', () => {
  it('a standard match refuses them at its Forge and charges its technologies what it always did', () => {
    const s = game([0, 0], [0, 1], 77, 'steppe', 'standard');
    const p = s.players[0];
    const hall = s.ents.find((e) => e.type === 'hall' && e.owner === 0)!;
    const forge = spawnBuilding(s, 'forge', 0, hall.tx + 8, hall.ty, true);
    p.age = 3;
    p.res = [9000, 9000, 9000, 9000];
    for (const key of ['forging', 'ironcasting', 'scalemail', 'chainmail', 'barding', 'platebarding', 'fletching', 'bodkin', 'paddedarmor']) p.techs[key] = true;
    refreshStats(s, 0);
    expect(openResearch(s, forge)).toEqual(['blastfurnace', 'leadingshots']);
    for (const key of listOf('forge')) {
      if (!TECHS[key].keepfall) continue;
      run(s, 1, 0, [{ t: 'research', id: forge.id, tech: key }]);
      expect(forge.q.length, key).toBe(0);
      expect(p.researching[key], key).toBeFalsy();
    }
    expect(p.res).toEqual([9000, 9000, 9000, 9000]);
    expect(s.rt.stats[0].mods.techCost).toBe(1);
    expect(techCost(TECHS.blastfurnace, s.rt.stats[0].mods)).toEqual(TECHS.blastfurnace.cost);
    run(s, 1, 0, [{ t: 'research', id: forge.id, tech: 'blastfurnace' }]);
    expect(forge.q.length).toBe(1);
    expect(p.res).toEqual([9000 - TECHS.blastfurnace.cost[0], 9000, 9000 - TECHS.blastfurnace.cost[2], 9000]);
    expect(s.rt.errors).toBe(0);
  });

  it('whoever is handed every technology in a standard match has the numbers they had', () => {
    const plain: Record<string, boolean> = {};
    const every: Record<string, boolean> = {};
    for (const key in TECHS) {
      every[key] = true;
      if (!TECHS[key].keepfall) plain[key] = true;
    }
    expect(computePlayerStats('valemark', 3, every)).toEqual(computePlayerStats('valemark', 3, plain));
    // And in Keepfall they do count.
    expect(computePlayerStats('', 3, every, true)).not.toEqual(computePlayerStats('', 3, plain, true));
  });
});

describe('keepfall upgrades: what they do', () => {
  /** The numbers of a Keepfall player in the last age with `techs`. */
  const stats = (...techs: string[]) => {
    const have: Record<string, boolean> = {};
    for (const k of techs) have[k] = true;
    return computePlayerStats('', 3, have, true).types;
  };
  const none = stats();

  it('every one of them changes a number of something that is in the mode', () => {
    for (const key in TECHS) {
      if (!TECHS[key].keepfall) continue;
      const got = stats(key);
      let changed = 0;
      for (const type in got) if (JSON.stringify(got[type]) !== JSON.stringify(none[type])) changed++;
      expect(changed, key).toBeGreaterThan(0);
      expect(TECHS[key].cost, key).toEqual([0, 0, 0, 0]);
      expect(TECHS[key].time, key).toBeGreaterThan(0);
    }
  });

  it('the Guildhall: stone for the buildings, and siege', () => {
    // Stonework and Buttresses: a tenth more hit points and +1/+1 armour each, for every building.
    const stone = stats('stonework');
    const butt = stats('stonework', 'buttresses');
    for (const type of ['keep', 'forge', 'guildhall']) {
      expect(stone[type].hp, type).toBe(Math.round(none[type].hp * 1.1));
      expect(stone[type].armorM - none[type].armorM, type).toBe(1);
      expect(stone[type].armorP - none[type].armorP, type).toBe(1);
      expect(butt[type].hp, type).toBeGreaterThan(stone[type].hp);
      expect(butt[type].armorM - none[type].armorM, type).toBe(2);
    }
    expect(stone.militia).toEqual(none.militia);
    // Siegecraft: a fifth more against buildings for rams and catapults, and a tile of range for the catapult.
    const siege = stats('siegecraft');
    expect(none.ram.bonus.building).toBeGreaterThan(0);
    expect(siege.ram.bonus.building).toBeCloseTo(none.ram.bonus.building * 1.2, 6);
    expect(siege.catapult.bonus.building).toBeCloseTo(none.catapult.bonus.building * 1.2, 6);
    expect(siege.catapult.range - none.catapult.range).toBe(1);
    expect(siege.ram.range).toBe(none.ram.range);
  });

  it('no technology of this mode alone makes a keep shoot harder, further or faster', () => {
    // A keep's strength is the number of arrows in its volley, so that armour still counts under one
    // (tests/keep_fire.test.ts). Its arrow is the standard game's: 10, and the two steps of the Forge's line.
    const all = stats(...Object.keys(TECHS).filter((k) => TECHS[k].keepfall));
    for (const stat of ['atk', 'range', 'reload'] as const) expect(all.keep[stat], stat).toBe(none.keep[stat]);
    for (const key in TECHS) {
      if (!TECHS[key].keepfall) continue;
      const got = stats(key).keep;
      expect([got.atk, got.range, got.reload], key).toEqual([none.keep.atk, none.keep.range, none.keep.reload]);
    }
    expect(stats('fletching', 'bodkin').keep.atk - none.keep.atk).toBe(2);
  });

  it('the Forge: one step more for every line', () => {
    const a = stats('plateharness');
    expect([a.militia.armorM - none.militia.armorM, a.militia.armorP - none.militia.armorP]).toEqual([1, 2]);
    expect([a.spearman.armorM - none.spearman.armorM, a.spearman.armorP - none.spearman.armorP]).toEqual([1, 2]);
    expect(a.knight).toEqual(none.knight);
    const c = stats('crownbarding');
    expect([c.knight.armorM - none.knight.armorM, c.knight.armorP - none.knight.armorP]).toEqual([1, 1]);
    expect([c.scout.armorM - none.scout.armorM, c.scout.armorP - none.scout.armorP]).toEqual([1, 1]);
    expect(c.militia).toEqual(none.militia);
    const w = stats('warbows');
    expect([w.archer.atk - none.archer.atk, w.archer.range - none.archer.range]).toEqual([1, 1]);
    expect(w.keep).toEqual(none.keep);
    const g = stats('gambesons');
    expect([g.archer.armorM - none.archer.armorM, g.archer.armorP - none.archer.armorP]).toEqual([1, 1]);
    const b = stats('gambesons', 'brigandines');
    expect([b.archer.armorM - none.archer.armorM, b.archer.armorP - none.archer.armorP]).toEqual([2, 3]);
    expect(b.militia).toEqual(none.militia);
  });

  it('a keep that stands gains the hit points of its stone when the research is done', () => {
    const s = game();
    const keep = own(s, 0, 'keep')[0];
    const hall = work(s, 0, 'guildhall');
    const was = maxHpOf(s, keep);
    expect(keep.hp).toBe(was);
    run(s, ticksOf('stonework') + 3, 0, [{ t: 'research', id: hall.id, tech: 'stonework' }]);
    expect(maxHpOf(s, keep)).toBe(Math.round(was * 1.1));
    expect(keep.hp).toBe(maxHpOf(s, keep));
    expect(hall.hp).toBe(maxHpOf(s, hall));
    // The other player's keep is what it was.
    expect(maxHpOf(s, own(s, 1, 'keep')[0])).toBe(was);
    expect(s.rt.errors).toBe(0);
  });

  it('a keep with all the stone of the Guildhall still falls to rams', () => {
    const s = game();
    toAge(s, 0, 2);
    toAge(s, 1, 2);
    for (const key of listOf('guildhall')) if (TECHS[key].age <= 2) s.players[1].techs[key] = true;
    refreshStats(s, 1);
    const keep = own(s, 1, 'keep')[0];
    keep.hp = maxHpOf(s, keep);
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) ids.push(spawnUnit(s, 'ram', 0, keep.x - 3.2, keep.y - 3 + (i / 8) * 6).id);
    run(s, 1, 0, [{ t: 'attack', ids, id: keep.id }]);
    for (let i = 0; i < 2 * MINUTE && !keep.dead; i++) run(s, 1);
    expect(keep.dead).toBe(true);
    expect(s.rt.errors).toBe(0);
  });
});

describe('keepfall upgrades: the works cannot be hurt, and keep nobody in the game', () => {
  it('no soldier, ram or catapult takes a hit point off a work, and none goes for one by itself', () => {
    const s = game();
    toAge(s, 0, 3);
    for (const type of KEEPFALL_WORKS) {
      const b = work(s, 1, type);
      expect(worksProof(s, b)).toBe(true);
      const full = b.hp;
      const ids: number[] = [];
      for (const unit of ['militia', 'knight', 'archer', 'ram', 'catapult']) {
        const u = spawnUnit(s, unit, 0, b.x - 3 - (unit === 'catapult' ? 4 : 0), b.y - 2 + ids.length);
        expect(canAttack(s, u, b), `${unit} at the ${type}`).toBe(false);
        ids.push(u.id);
      }
      run(s, 15 * TICK_RATE, 0, [{ t: 'attack', ids, id: b.id }]);
      expect(b.hp, type).toBe(full);
      expect(b.dead).toBe(false);
      // Nor does a blow that was meant for something else: the stone of a catapult that lands beside it.
      const cat = s.rt.byId.get(ids[4])!;
      applyDamage(s, cat.id, 0, statsOf(s, cat), cat.type, 0, b);
      expect(b.hp, type).toBe(full);
      const keep = own(s, 1, 'keep')[0];
      const was = keep.hp;
      applyDamage(s, cat.id, 0, statsOf(s, cat), cat.type, 0, keep);
      expect(keep.hp).toBeLessThan(was);
      for (const id of ids) {
        const u = s.rt.byId.get(id);
        const o = u && !u.dead ? u.order : null;
        expect(!!o && o.t === 'attack' && o.id === b.id, `a soldier still at the ${type}`).toBe(false);
      }
    }
    expect(s.rt.errors).toBe(0);
  });

  it('their owner cannot pull them down, though a keep can be', () => {
    const s = game();
    for (const type of KEEPFALL_WORKS) {
      const b = work(s, 0, type);
      run(s, 2, 0, [{ t: 'delete', ids: [b.id] } as Command]);
      expect(b.dead, type).toBe(false);
      expect(own(s, 0, type).length).toBe(1);
    }
    expect(s.players[0].defeated).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('a right click on an enemy work is no attack, and one on an enemy keep is', () => {
    const s = game();
    expect(isFoe(s, 0, work(s, 1, 'forge'))).toBe(false);
    expect(isFoe(s, 0, work(s, 1, 'guildhall'))).toBe(false);
    expect(isFoe(s, 0, own(s, 1, 'keep')[0])).toBe(true);
  });

  it('in the standard game a Forge is a building like any other', () => {
    const s = game([0, 0], [0, 1], 77, 'steppe', 'standard');
    const hall = s.ents.find((e) => e.type === 'hall' && e.owner === 1)!;
    const forge = spawnBuilding(s, 'forge', 1, hall.tx + 8, hall.ty, true);
    expect(worksProof(s, forge)).toBe(false);
    expect(isFoe(s, 0, forge)).toBe(true);
    const ram = spawnUnit(s, 'ram', 0, forge.x - 3, forge.y);
    expect(canAttack(s, ram, forge)).toBe(true);
    const full = forge.hp;
    run(s, 15 * TICK_RATE, 0, [{ t: 'attack', ids: [ram.id], id: forge.id }]);
    expect(forge.hp).toBeLessThan(full);
    const mine = spawnBuilding(s, 'forge', 0, s.ents.find((e) => e.type === 'hall' && e.owner === 0)!.tx + 8, s.ents.find((e) => e.type === 'hall' && e.owner === 0)!.ty, true);
    run(s, 2, 0, [{ t: 'delete', ids: [mine.id] } as Command]);
    expect(mine.dead).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a player whose last keep falls is out though the works stand, and they go with the player', () => {
    const s = game([0, 0, 0], [0, 1, 1]);
    const keep = own(s, 1, 'keep')[0];
    const works = worksOf(s, 1);
    expect(works.length).toBe(2);
    run(s, 1, 1, [{ t: 'research', id: works[1].id, tech: 'stonework' }]);
    keep.hp = 1;
    // A ram for the last blow: a lone sword at a keep's door dies under its volley.
    const a = spawnUnit(s, 'ram', 0, keep.x - 3.2, keep.y);
    run(s, 1, 0, [{ t: 'attack', ids: [a.id], id: keep.id }]);
    for (let i = 0; i < 400 && !keep.dead; i++) run(s, 1);
    run(s, 2);
    expect(keep.dead).toBe(true);
    expect(s.players[1].defeated).toBe(true);
    expect(worksOf(s, 1)).toEqual([]);
    expect(s.ents.some((e) => e.owner === 1 && !e.dead && e.type !== 'waystone')).toBe(false);
    // The ally plays on with its own.
    expect(s.winner).toBe(-1);
    expect(worksOf(s, 2).length).toBe(2);
    expect(s.rt.errors).toBe(0);
  });
});

describe('keepfall upgrades: bots', () => {
  /** The technologies of a work that player `pid` has or is at. */
  const had = (s: GameState, pid: number, type: string): string[] => listOf(type).filter((k) => s.players[pid].techs[k] || s.players[pid].researching[k]);

  it('what a technology is worth is the value of the soldiers it makes better', () => {
    const army = { archer: 300, militia: 120, knight: 80, ram: 500 };
    expect(techWorth('fletching', army)).toBe(300);
    expect(techWorth('forging', army)).toBe(200); // infantry and cavalry
    expect(techWorth('scalemail', army)).toBe(120);
    expect(techWorth('crownbarding', army)).toBe(80);
    expect(techWorth('leadingshots', army)).toBe(300); // a flag, counted for the archers
    expect(techWorth('siegecraft', army)).toBe(500);
    expect(techWorth('stonework', army)).toBe(0); // no soldier is better for it
    expect(techWorth('forging', {})).toBe(0);
  });

  it('a Hard bot starts at the Guildhall in the first seconds and takes the Forge with its army in mind', () => {
    const s = game([3, 0]);
    run(s, 10 * TICK_RATE);
    expect(had(s, 0, 'guildhall')).toEqual(['stonework']);
    expect(had(s, 0, 'forge')).toEqual([]); // nothing of the Forge is open before the Banner Age
    // The Banner Age, and an army of archers: the arrows come before the blades.
    const keep = own(s, 0, 'keep')[0];
    for (let i = 0; i < 12; i++) spawnUnit(s, 'archer', 0, keep.x - 2 + (i % 6), keep.y + 4 + Math.floor(i / 6));
    toAge(s, 0, 1);
    const forge = work(s, 0, 'forge');
    const p = s.players[0];
    for (let i = 0; i < 20 * TICK_RATE && forge.q.length === 0; i++) run(s, 1);
    expect(forge.q.map((it) => it.tech)).toEqual(['fletching']);
    // One at a time: nothing is queued behind what a work is at.
    for (let i = 0; i < 3 * MINUTE; i++) {
      run(s, 1);
      for (const b of worksOf(s, 0)) expect(b.q.length).toBeLessThanOrEqual(1);
    }
    expect(p.techs.fletching).toBe(true);
    expect(p.techs.stonework).toBe(true);
    expect(had(s, 0, 'forge').length).toBeGreaterThanOrEqual(3);
    expect(s.rt.errors).toBe(0);
  });

  it('the choice is the army\'s: riders have their barding first, and between equals the list decides', () => {
    const s = game([3, 0]);
    run(s, 5);
    toAge(s, 0, 1);
    const p = s.players[0];
    const ai = p.aiState as AIState;
    const forge = work(s, 0, 'forge');
    const hall = work(s, 0, 'guildhall');
    const clear = (): void => {
      for (const b of [forge, hall]) { for (const it of b.q) if (it.tech) delete p.researching[it.tech]; b.q.length = 0; }
    };
    for (const e of s.ents) if (e.owner === 0 && e.k === K_UNIT) { e.dead = true; e.hp = 0; }
    s.rt.anyDead = true;
    run(s, 1);
    clear();
    const keep = own(s, 0, 'keep')[0];
    // Nobody to make better: the first on each list.
    for (const e of s.ents) if (e.owner === 0 && e.k === K_UNIT && !e.dead) { e.dead = true; e.hp = 0; }
    worksDuty(s, p, ai, LEVELS[3]!);
    expect(forge.q.map((it) => it.tech)).toEqual(['forging']);
    expect(hall.q.map((it) => it.tech)).toEqual(['stonework']);
    clear();
    // Outriders alone: Forging makes them better and so does Barding, and Forging is the earlier on the list.
    const riders: Entity[] = [];
    for (let i = 0; i < 6; i++) riders.push(spawnUnit(s, 'scout', 0, keep.x - 2 + i, keep.y + 4));
    worksDuty(s, p, ai, LEVELS[3]!);
    expect(forge.q.map((it) => it.tech)).toEqual(['forging']);
    clear();
    p.techs.forging = true;
    worksDuty(s, p, ai, LEVELS[3]!);
    expect(forge.q.map((it) => it.tech)).toEqual(['barding']);
    clear();
    // More archers than riders, by what they cost: the archers' technology.
    for (let i = 0; i < 20; i++) spawnUnit(s, 'archer', 0, keep.x - 4 + (i % 10), keep.y + 5 + Math.floor(i / 10));
    worksDuty(s, p, ai, LEVELS[3]!);
    expect(forge.q.map((it) => it.tech)).toEqual(['fletching']);
    // A work that is at something is left alone.
    worksDuty(s, p, ai, LEVELS[3]!);
    expect(forge.q.length).toBe(1);
    expect(s.rt.errors).toBe(0);
  });

  it('an Easy bot leaves the Guildhall alone and is slow at the Forge; a Medium bot uses both', () => {
    const easy = game([1, 0]);
    const medium = game([2, 0]);
    for (const s of [easy, medium]) {
      run(s, 5);
      toAge(s, 0, 1);
      run(s, 4 * MINUTE);
      expect(s.rt.errors).toBe(0);
    }
    expect(had(easy, 0, 'guildhall')).toEqual([]);
    expect(had(easy, 0, 'forge').length).toBeGreaterThanOrEqual(1);
    expect(had(medium, 0, 'guildhall')).toEqual(['stonework']); // the second step of stone waits for the Citadel Age
    expect(had(medium, 0, 'forge').length).toBeGreaterThan(had(easy, 0, 'forge').length);
  });

  it('two bots play a duel to its end with their research, and it is the same duel twice', () => {
    const play = (): GameState => {
      const s = game([3, 3], [0, 1], 21);
      for (let i = 0; i < 30 * MINUTE && s.winner === -1; i++) step(s, []);
      return s;
    };
    const a = play();
    const b = play();
    expect(a.winner).toBeGreaterThanOrEqual(0);
    expect(hashState(a)).toBe(hashState(b));
    expect(a.tick).toBe(b.tick);
    // Both researched at both works on the way.
    for (const pid of [0, 1]) {
      expect(had(a, pid, 'guildhall').length, `player ${pid}`).toBeGreaterThanOrEqual(2);
      expect(had(a, pid, 'forge').length, `player ${pid}`).toBeGreaterThanOrEqual(3);
    }
    expect(a.rt.errors).toBe(0);
  });

  it('a standard match never asks a bot for it', () => {
    const s = game([3, 3], [0, 1], 21, 'steppe', 'standard');
    run(s, 3 * MINUTE);
    for (const p of s.players) for (const key in TECHS) if (TECHS[key].keepfall) expect(p.techs[key] || p.researching[key], key).toBeFalsy();
    expect(s.ents.some((e) => e.type === 'guildhall')).toBe(false);
    expect(UNITS.militia).toBeDefined();
    expect(s.rt.errors).toBe(0);
  });
});
