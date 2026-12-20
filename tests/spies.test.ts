// Spies: the technology that ends a match that is won (src/sim/spies.ts). A team with spies out sees whatever
// its enemies see; the price is a floor and so much for every villager those enemies have; a cancel gives back
// what was paid; and nothing of it reaches a match in which nobody buys it.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUILDINGS, createGame, defaultConfig, deserializeState, Entity, foeVillagers, GameState, GOLD, hashState, K_BUILDING, K_UNIT,
  PlayerCommand, refreshStats, serializeState, SimEvent, SPIES, spawnBuilding, spawnUnit, step, teamSpies, techCost, techPrice,
  TECHS, TICK_RATE, UNITS, Vision, WILD,
} from '../src/sim';
import { validateCommand } from '../src/net/protocol';

const SECOND = TICK_RATE;
const T = TECHS[SPIES];
const FLOOR = T.cost[GOLD];
const EACH = T.perVillager![GOLD];

const cmd = (p: number, c: unknown): PlayerCommand => ({ p, c }) as unknown as PlayerCommand;

/** A 2v2 of people: players 0 and 1 against 2 and 3, everybody in the Banner Age with gold to spare. */
function game(factions = ['valemark', 'valemark', 'valemark', 'valemark'], more: Record<string, unknown> = {}): GameState {
  const cfg = { ...defaultConfig(), ...more };
  cfg.players = [0, 1, 2, 3].map((i) => ({ name: `P${i}`, team: i < 2 ? 0 : 1, color: i, faction: factions[i], ai: 0 }));
  const s = createGame(cfg);
  for (const p of s.players) {
    p.age = 1;
    p.res[GOLD] = 5000;
  }
  return s;
}

const hallOf = (s: GameState, pid: number): Entity => s.ents.find((e) => e.k === K_BUILDING && e.type === 'hall' && e.owner === pid)!;
const villagersOf = (s: GameState, pids: number[]): Entity[] =>
  s.ents.filter((e) => e.k === K_UNIT && !e.dead && pids.indexOf(e.owner) >= 0 && UNITS[e.type].canGather);

function run(s: GameState, ticks: number, first: PlayerCommand[] = []): SimEvent[] {
  const events: SimEvent[] = [];
  for (let t = 0; t < ticks; t++) {
    step(s, t === 0 ? first : []);
    for (const e of s.events) events.push(e);
  }
  return events;
}

function sight(s: GameState, team: number): Vision {
  const v = new Vision(s.map.w, s.map.h);
  v.update(s, team);
  return v;
}

describe('spies: the price', () => {
  it('is a floor and so much for every villager the enemies have, and nobody else\'s', () => {
    const s = game();
    const foes = villagersOf(s, [2, 3]).length;
    expect(foes).toBeGreaterThan(0);
    expect(foeVillagers(s, 0)).toBe(foes);
    expect(techPrice(s, 0, T)).toEqual([0, 0, FLOOR + EACH * foes, 0]);
    // An ally's villager more is nothing to the price, an enemy's is.
    const h1 = hallOf(s, 1);
    spawnUnit(s, 'villager', 1, h1.x, h1.y + 4);
    expect(techPrice(s, 0, T)).toEqual([0, 0, FLOOR + EACH * foes, 0]);
    const h2 = hallOf(s, 2);
    spawnUnit(s, 'villager', 2, h2.x, h2.y + 4);
    expect(techPrice(s, 0, T)).toEqual([0, 0, FLOOR + EACH * (foes + 1), 0]);
    // A soldier is no villager.
    spawnUnit(s, 'militia', 2, h2.x, h2.y + 5);
    expect(techPrice(s, 0, T)).toEqual([0, 0, FLOOR + EACH * (foes + 1), 0]);
    // The other side pays by this side's villagers.
    expect(techPrice(s, 2, T)).toEqual([0, 0, FLOOR + EACH * villagersOf(s, [0, 1]).length, 0]);
  });

  it('comes down to the floor against a side with no villager left', () => {
    const s = game();
    for (const v of villagersOf(s, [2, 3])) v.dead = true;
    expect(techPrice(s, 0, T)).toEqual([0, 0, FLOOR, 0]);
  });

  it('is a fortune against a side that is whole', () => {
    // The brake on it: sixty villagers a player, which a Hard bot has by the Citadel Age, and a team of four.
    const s = game();
    const h = hallOf(s, 2);
    const have = villagersOf(s, [2, 3]).length;
    for (let i = have; i < 240; i++) spawnUnit(s, 'villager', 2, h.x + 3 + (i % 12), h.y + 4 + Math.floor(i / 12) % 8);
    const price = techPrice(s, 0, T)[GOLD];
    expect(price).toBe(FLOOR + EACH * 240);
    // More gold than the Crown Age and every technology of the Forge together.
    let forge = TECHS.age4.cost[GOLD];
    for (const k of BUILDINGS.forge.techs ?? []) forge += TECHS[k].cost[GOLD];
    expect(price).toBeGreaterThan(4 * forge);
  });

  it('takes the discount of a faction whose technologies cost less, like any technology', () => {
    const s = game(['solari', 'valemark', 'valemark', 'valemark']);
    const mul = s.rt.stats[0].mods.techCost;
    expect(mul).toBeLessThan(1);
    const foes = villagersOf(s, [2, 3]).length;
    expect(techPrice(s, 0, T)).toEqual([0, 0, Math.round((FLOOR + EACH * foes) * mul), 0]);
    expect(techPrice(s, 1, T)).toEqual([0, 0, FLOOR + EACH * foes, 0]);
  });

  it('is the price in the definitions for every other technology', () => {
    const s = game(['solari', 'valemark', 'valemark', 'valemark']);
    for (const key in TECHS) {
      if (key === SPIES) continue;
      expect(TECHS[key].perVillager, key).toBeUndefined();
      for (const pid of [0, 1]) expect(techPrice(s, pid, TECHS[key]), key).toEqual(techCost(TECHS[key], s.rt.stats[pid].mods));
    }
  });

  it('is what the line on the button says', () => {
    expect(T.desc).toContain(`${FLOOR} gold`);
    expect(T.desc).toContain(`${EACH} more for every villager`);
    expect(T.cost).toEqual([0, 0, FLOOR, 0]);
    expect(T.perVillager).toEqual([0, 0, EACH, 0]);
  });
});

describe('spies: the order', () => {
  it('is given at the Great Hall from the Banner Age, charges the price of the moment and tells everybody when it is done', () => {
    const s = game();
    const hall = hallOf(s, 0);
    expect(BUILDINGS.hall.techs).toContain(SPIES);
    const price = techPrice(s, 0, T)[GOLD];
    // Not in the first age.
    s.players[0].age = 0;
    run(s, 1, [cmd(0, { t: 'research', id: hall.id, tech: SPIES })]);
    expect(hall.q.length).toBe(0);
    expect(s.players[0].res[GOLD]).toBe(5000);
    s.players[0].age = 1;
    // Not without the gold.
    s.players[0].res[GOLD] = price - 1;
    run(s, 1, [cmd(0, { t: 'research', id: hall.id, tech: SPIES })]);
    expect(hall.q.length).toBe(0);
    s.players[0].res[GOLD] = 5000;
    run(s, 1, [cmd(0, { t: 'research', id: hall.id, tech: SPIES })]);
    expect(hall.q.map((it) => it.tech)).toEqual([SPIES]);
    expect(hall.q[0].paid).toEqual([0, 0, price, 0]);
    expect(s.players[0].res[GOLD]).toBe(5000 - price);
    expect(teamSpies(s, 0)).toBe(false);
    const events = run(s, (T.time + 2) * SECOND);
    expect(events.filter((e) => e.t === 'tech')).toEqual([{ t: 'tech', owner: 0, key: SPIES }]);
    expect(s.players[0].techs[SPIES]).toBe(true);
    expect(teamSpies(s, 0)).toBe(true);
    expect(teamSpies(s, 1)).toBe(false);
    // Once is enough.
    run(s, 1, [cmd(0, { t: 'research', id: hall.id, tech: SPIES })]);
    expect(hall.q.length).toBe(0);
    expect(s.players[0].res[GOLD]).toBe(5000 - price);
    expect(s.rt.errors).toBe(0);
  });

  it('gives back what was paid when it is cancelled, whatever the price has become', () => {
    const s = game();
    const hall = hallOf(s, 0);
    const price = techPrice(s, 0, T)[GOLD];
    run(s, 1, [cmd(0, { t: 'research', id: hall.id, tech: SPIES })]);
    expect(s.players[0].res[GOLD]).toBe(5000 - price);
    // The enemy loses villagers and gains some: the price moves both ways, and the order does not.
    const foes = villagersOf(s, [2, 3]);
    foes[0].dead = true;
    foes[1].dead = true;
    run(s, 5);
    expect(techPrice(s, 0, T)[GOLD]).toBe(price - 2 * EACH);
    run(s, 1, [cmd(0, { t: 'cancel', id: hall.id, idx: 0 })]);
    expect(hall.q.length).toBe(0);
    expect(s.players[0].res[GOLD]).toBe(5000);
    expect(s.players[0].researching[SPIES]).toBeFalsy();
    // And the other way round: ordered cheap, cancelled dear.
    const cheap = techPrice(s, 0, T)[GOLD];
    run(s, 1, [cmd(0, { t: 'research', id: hall.id, tech: SPIES })]);
    const h2 = hallOf(s, 2);
    for (let i = 0; i < 6; i++) spawnUnit(s, 'villager', 2, h2.x + 3 + i, h2.y + 4);
    expect(techPrice(s, 0, T)[GOLD]).toBe(cheap + 6 * EACH);
    run(s, 1, [cmd(0, { t: 'cancel', id: hall.id, idx: 0 })]);
    expect(s.players[0].res[GOLD]).toBe(5000);
    expect(s.rt.errors).toBe(0);
  });

  it('gives back what was paid when the hall it waits in is pulled down by its owner', () => {
    const s = game();
    const hall = hallOf(s, 0);
    const price = techPrice(s, 0, T)[GOLD];
    // (A house, so that the player is not out with the hall.)
    run(s, 1, [cmd(0, { t: 'research', id: hall.id, tech: SPIES })]);
    villagersOf(s, [2, 3])[0].dead = true;
    run(s, 2);
    expect(s.players[0].res[GOLD]).toBe(5000 - price);
    run(s, 2, [cmd(0, { t: 'delete', ids: [hall.id] })]);
    expect(s.players[0].res[GOLD]).toBe(5000);
    expect(s.rt.errors).toBe(0);
  });

  it('passes the server\'s check of commands, as every research does', () => {
    expect(validateCommand({ t: 'research', id: 5, tech: SPIES })).toEqual({ t: 'research', id: 5, tech: SPIES });
  });

  it('survives a snapshot with the order in the queue: the same game, and the same gold back', () => {
    const s = game();
    const hall = hallOf(s, 0);
    const price = techPrice(s, 0, T)[GOLD];
    run(s, 3, [cmd(0, { t: 'research', id: hall.id, tech: SPIES })]);
    const copy = deserializeState(serializeState(s));
    expect(hashState(copy)).toBe(hashState(s));
    villagersOf(copy, [2, 3])[0].dead = true;
    villagersOf(s, [2, 3])[0].dead = true;
    for (const g of [s, copy]) run(g, 4, [cmd(0, { t: 'cancel', id: hallOf(g, 0).id, idx: 0 })]);
    expect(copy.players[0].res[GOLD]).toBe(5000);
    expect(hashState(copy)).toBe(hashState(s));
    // And through to the end of the research on both.
    for (const g of [s, copy]) run(g, (T.time + 2) * SECOND, [cmd(1, { t: 'research', id: hallOf(g, 1).id, tech: SPIES })]);
    expect(teamSpies(copy, 0)).toBe(true);
    expect(copy.players[1].res[GOLD]).toBe(5000 - (price - EACH));
    expect(hashState(copy)).toBe(hashState(s));
  });

  it('an order with a price of the moment hashes apart from one without', () => {
    // What was paid is part of the state: two games that differ only there must not look alike.
    const a = game();
    const b = game();
    for (const g of [a, b]) run(g, 2, [cmd(0, { t: 'research', id: hallOf(g, 0).id, tech: SPIES })]);
    expect(hashState(a)).toBe(hashState(b));
    hallOf(b, 0).q[0].paid![GOLD] += 1;
    expect(hashState(a)).not.toBe(hashState(b));
  });
});

describe('spies: what a team sees', () => {
  it('nothing of the enemy before, and whatever the enemy sees after: buildings, units, and the ground round them', () => {
    const s = game();
    const mine = hallOf(s, 0);
    const theirs = hallOf(s, 2);
    const other = hallOf(s, 3);
    // An enemy soldier out in the open, far from everybody's town.
    const mid = spawnUnit(s, 'scout', 3, s.map.w / 2, s.map.h / 2);
    let v = sight(s, 0);
    expect(v.isVisible(mine.x, mine.y)).toBe(true);
    expect(v.isVisible(theirs.x, theirs.y)).toBe(false);
    expect(v.isVisible(other.x, other.y)).toBe(false);
    expect(v.isVisible(mid.x, mid.y)).toBe(false);
    expect(v.isExplored(theirs.x, theirs.y)).toBe(false);

    run(s, (T.time + 2) * SECOND, [cmd(1, { t: 'research', id: hallOf(s, 1).id, tech: SPIES })]);
    expect(teamSpies(s, 0)).toBe(true);
    // The ally who did not buy them sees with the one who did: sight is the team's.
    v = sight(s, 0);
    expect(v.isVisible(theirs.x, theirs.y)).toBe(true);
    expect(v.isVisible(other.x, other.y)).toBe(true);
    expect(v.isVisible(mid.x, mid.y)).toBe(true);
    expect(v.isExplored(theirs.x, theirs.y)).toBe(true);
    for (const e of s.ents) {
      if (e.dead || e.owner < 0) continue;
      expect(v.isVisible(e.x, e.y), `${e.type} of player ${e.owner}`).toBe(true);
    }
    // As far as the enemy sees and no further: a tile beyond the rider's sight stays dark.
    const los = s.rt.stats[3].types.scout.los;
    expect(v.isVisible(mid.x + los - 1, mid.y)).toBe(true);
    expect(v.isVisible(mid.x + los + 2, mid.y)).toBe(false);

    // The side that is seen sees no more than it did.
    const w = sight(s, 1);
    expect(w.isVisible(theirs.x, theirs.y)).toBe(true);
    expect(w.isVisible(mine.x, mine.y)).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('finds the last house of a beaten player, wherever it stands', () => {
    const s = game();
    // Player 2 has lost its town and its people: what is left is one house, as far from team 0 as the map
    // has room. (Its ally still stands.)
    for (const e of s.ents) if (e.owner === 2 && (e.k === K_UNIT || e.type !== 'waystone')) e.dead = true;
    s.rt.anyDead = true;
    let tx = -1;
    let ty = -1;
    // The free tile furthest from every unit and building of team 0.
    let best = -1;
    for (let y = 3; y < s.map.h - 5; y += 2) {
      for (let x = 3; x < s.map.w - 5; x += 2) {
        let free = true;
        for (let dy = 0; dy < 2 && free; dy++) for (let dx = 0; dx < 2 && free; dx++) if (s.rt.block[(y + dy) * s.map.w + x + dx]) free = false;
        if (!free) continue;
        let near = 1e9;
        for (const e of s.ents) {
          if (e.owner < 0 || e.dead || s.rt.teams[e.owner] !== 0) continue;
          near = Math.min(near, (e.x - x) * (e.x - x) + (e.y - y) * (e.y - y));
        }
        if (near > best) { best = near; tx = x; ty = y; }
      }
    }
    expect(tx).toBeGreaterThanOrEqual(0);
    const made = spawnBuilding(s, 'house', 2, tx, ty, true);
    run(s, 1);
    expect(s.players[2].defeated).toBe(false);
    expect(sight(s, 0).isVisible(made.x, made.y)).toBe(false);
    // The price is down by every villager the town had.
    expect(techPrice(s, 0, T)[GOLD]).toBe(FLOOR + EACH * villagersOf(s, [3]).length);
    run(s, (T.time + 2) * SECOND, [cmd(0, { t: 'research', id: hallOf(s, 0).id, tech: SPIES })]);
    expect(sight(s, 0).isVisible(made.x, made.y)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('the wilds are nobody\'s eyes: spies do not see what the great beast sees', () => {
    const s = game(undefined, { wilds: true });
    const beast = s.ents.find((e) => e.owner === WILD && e.k === K_UNIT);
    expect(beast).toBeTruthy();
    s.players[0].techs[SPIES] = true;
    refreshStats(s, 0);
    expect(teamSpies(s, 0)).toBe(true);
    expect(sight(s, 0).isVisible(beast!.x, beast!.y)).toBe(false);
  });

  it('stays with the team when the player who bought them has fallen', () => {
    const s = game();
    run(s, (T.time + 2) * SECOND, [cmd(0, { t: 'research', id: hallOf(s, 0).id, tech: SPIES })]);
    run(s, 2, [cmd(0, { t: 'resign' })]);
    expect(s.players[0].defeated).toBe(true);
    expect(teamSpies(s, 0)).toBe(true);
    const theirs = hallOf(s, 2);
    expect(sight(s, 0).isVisible(theirs.x, theirs.y)).toBe(true);
  });
});

describe('spies: what they leave alone', () => {
  it('no bot researches them: no list of the bots names the technology', () => {
    // A bot sees the whole map as it is, so spies would buy it nothing, and a match between bots stays the
    // match it was. The bots research only what their lists name (ECO_TECHS, MIL_TECHS, LINE_TECHS in ai.ts).
    for (const file of ['ai.ts', 'ai_keepfall.ts', 'ai_market.ts']) {
      const src = readFileSync(new URL(`../src/sim/${file}`, import.meta.url), 'utf8');
      expect(src.includes(`'${SPIES}'`), file).toBe(false);
    }
  });

  it('a match between bots has nobody with spies, to its end', () => {
    const cfg = defaultConfig();
    cfg.seed = 5;
    cfg.players = [0, 1].map((i) => ({ name: `B${i}`, team: i, color: i, faction: i === 0 ? 'solari' : 'thornwood', ai: 4 }));
    const s = createGame(cfg);
    let asked = 0;
    for (let t = 0; t < 22 * 60 * SECOND && s.winner === -1; t++) {
      step(s, []);
      for (const e of s.ents) if (e.k === K_BUILDING) for (const it of e.q) if (it.tech === SPIES || it.paid) asked++;
    }
    expect(asked).toBe(0);
    for (const p of s.players) expect(p.techs[SPIES]).toBeFalsy();
    expect(teamSpies(s, 0) || teamSpies(s, 1)).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('no age of a Keepfall match brings them, and no building of one offers them', () => {
    const cfg = { ...defaultConfig(), mode: 'keepfall' };
    cfg.players = [0, 1].map((i) => ({ name: `P${i}`, team: i, color: i, faction: 'valemark', ai: 3 }));
    const s = createGame(cfg);
    for (let t = 0; t < 12 * 60 * SECOND && s.winner === -1; t++) step(s, []);
    // Far enough for the Banner Age, which is where a standard match offers them.
    expect(Math.max(s.players[0].age, s.players[1].age)).toBeGreaterThanOrEqual(1);
    for (const p of s.players) expect(p.techs[SPIES]).toBeFalsy();
    expect(teamSpies(s, 0) || teamSpies(s, 1)).toBe(false);
    expect(BUILDINGS.keep.techs ?? []).not.toContain(SPIES);
    expect(s.ents.some((e) => e.k === K_BUILDING && e.type === 'hall')).toBe(false);
  });
});
