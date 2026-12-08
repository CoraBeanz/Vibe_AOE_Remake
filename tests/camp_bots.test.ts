// The bots of the standard game and the guarded camps (src/sim/ai_camps.ts): a bot clears the camp beside
// its own base when the arithmetic says the guards fall at a price its level accepts, with one order; it
// walks away from a fight that is lost; its town comes first; it stays away while an enemy stands at the
// camp or while the hoard would be somebody else's; and a match without camps is left exactly as it was.
// The rules of the camps themselves are tested in camps.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { campOdds, clearsCamps } from '../src/sim/ai_camps';
import { applyDamage, killEntity } from '../src/sim/combat';
import {
  Camp, CAMP_GUARDS, CAMP_PRIZE, CAMP_R, campGuards, createGame, defaultConfig, deserializeState, Entity, FOOD, GameState, GOLD, GUARD,
  hashState, inCamp, K_UNIT, MAP_TYPES, maxHpOf, PlayerCommand, refreshStats, serializeState, SimEvent, spawnUnit, Stats, statsOf, step,
  TECHS, TICK_RATE, UNITS,
} from '../src/sim';
import { BeastArmy, campFight } from '../scripts/arena-lib';

const SECOND = TICK_RATE;
const MINUTE = 60 * TICK_RATE;

/**
 * A match on the steppe with guarded camps and no beast: `levels[i]` is the bot level of seat i (0 = a
 * person, who does nothing unless the test does), `teams[i]` its team. Everyone is in `age` with every
 * upgrade of it and without a faction's bonuses (so that a soldier here is the soldier of the arena's
 * fights), and the scouts are taken off the map.
 */
function game(levels: number[], teams: number[] = [0, 1], age = 0, camps = true): GameState {
  const cfg = defaultConfig();
  cfg.seed = 77;
  cfg.mapType = 'steppe';
  cfg.wilds = false;
  cfg.camps = camps;
  cfg.players = teams.map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: levels[i] }));
  const s = createGame(cfg);
  for (const e of s.ents) if (e.k === K_UNIT && e.type === 'scout') killEntity(s, e, -1);
  for (const p of s.players) {
    p.faction = 'none';
    p.age = age;
    for (const k in TECHS) if (TECHS[k].toAge === undefined && TECHS[k].age <= age && age > 0) p.techs[k] = true;
    refreshStats(s, p.id);
  }
  return s;
}

function campFor(s: GameState, pid = 0): Camp {
  const camp = s.camps.find((c) => c.home === pid);
  expect(camp, `player ${pid} has a camp`).toBeDefined();
  return camp!;
}

const guardsOf = (s: GameState, camp: Camp): Entity[] => camp.ids.filter((id) => id !== 0).map((id) => s.rt.byId.get(id)!);

/** `n` soldiers of `type` for player `pid`, beside its hall on the side of its camp. */
function soldiers(s: GameState, pid: number, type: string, n: number): Entity[] {
  const st = s.map.starts[pid];
  const camp = campFor(s, pid);
  const dx = camp.x - st.x;
  const dy = camp.y - st.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) {
    const along = 6 + Math.floor(i / 5) * 0.8;
    const across = ((i % 5) - 2) * 0.8;
    out.push(spawnUnit(s, type, pid, st.x + (dx / d) * along - (dy / d) * across, st.y + (dy / d) * along + (dx / d) * across));
  }
  return out;
}

/** The point `r` tiles from the middle of the camp, on the far side from its player's hall. */
function behind(s: GameState, camp: Camp, r: number): [number, number] {
  const st = s.map.starts[camp.home];
  const d = Math.sqrt((camp.x - st.x) * (camp.x - st.x) + (camp.y - st.y) * (camp.y - st.y));
  return [camp.x + ((camp.x - st.x) / d) * r, camp.y + ((camp.y - st.y) / d) * r];
}

/** Exactly `amount` of damage to `target` from `by`, as a blow of `by` would do it. */
function hurt(s: GameState, by: Entity, target: Entity, amount: number): void {
  const stats = { ...statsOf(s, by), atk: amount, bonus: {} } as Stats;
  applyDamage(s, by.id, by.owner, stats, 'siege', 0, target);
}

const memory = (s: GameState, pid = 0) => (s.players[pid].aiState as AIState | null)?.camp;
const out = (s: GameState, pid = 0): boolean => (memory(s, pid)?.since ?? 0) > 0;
const alive = (list: Entity[]): Entity[] => list.filter((u) => !u.dead);
const onGuard = (s: GameState, camp: Camp, u: Entity): boolean => !!u.order && u.order.t === 'attack' && camp.ids.indexOf(u.order.id) >= 0;

type CampEvent = Extract<SimEvent, { t: 'camp' }> & { tick: number };
/** Step until `done` says so (true) or `max` ticks have passed (false). What happens to the camps goes into `log`. */
function run(s: GameState, max: number, done: () => boolean = () => false, log: CampEvent[] = [], cmds: PlayerCommand[] = []): boolean {
  for (let i = 0; i < max; i++) {
    step(s, i === 0 ? cmds : []);
    for (const ev of s.events) if (ev.t === 'camp') log.push({ ...ev, tick: s.tick });
    if (done()) return true;
  }
  return false;
}

describe('bots and their camps', () => {
  it('a bot with a warband of its first soldiers clears the camp beside its base, with one order, and has the hoard', () => {
    const s = game([2, 0]);
    const camp = campFor(s);
    const guards = guardsOf(s, camp);
    const band = soldiers(s, 0, 'militia', 9);
    const food = s.players[0].score.gathered[FOOD];
    const gold = s.players[0].score.gathered[GOLD];
    const log: CampEvent[] = [];
    // The call comes at its first look at the camp: everyone it has in hand is sent at the guard that faces home.
    expect(run(s, 10 * SECOND, () => out(s), log)).toBe(true);
    expect(memory(s)!.ids.slice().sort((a, b) => a - b)).toEqual(band.map((u) => u.id));
    for (const u of band) expect(u.order).toMatchObject({ t: 'attack', id: guards[0].id });
    for (const g of guards) expect(g.hp).toBe(maxHpOf(s, g));
    // The camp falls, and the hoard is the bot's own.
    expect(run(s, 2 * MINUTE, () => camp.due > 0, log)).toBe(true);
    expect(log.map((ev) => `${ev.what} ${ev.player}`)).toEqual(['cleared 0']);
    expect(s.players[0].score.gathered[FOOD] - food).toBeGreaterThanOrEqual(CAMP_PRIZE);
    expect(s.players[0].score.gathered[GOLD] - gold).toBeGreaterThanOrEqual(CAMP_PRIZE);
    // It paid about what the arithmetic said, and no more than its level accepts.
    expect(alive(band).length).toBeGreaterThanOrEqual(6);
    // The party is its army again: nobody stays at the empty camp.
    run(s, 2 * SECOND);
    expect(out(s)).toBe(false);
    expect(memory(s)!.ids.length).toBe(0);
    run(s, 40 * SECOND);
    for (const u of alive(band)) expect(inCamp(camp, u.x, u.y), `soldier ${u.id}`).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('goes at the price its level accepts: Easy never, Medium when the hoard pays for the fallen, Hard when it is a clear gain', () => {
    expect([1, 2, 3, 4].map(clearsCamps)).toEqual([false, true, true, true]);
    const goes = (level: number, n: number): boolean => {
      const s = game([level, 0]);
      soldiers(s, 0, 'militia', n);
      const went = run(s, 20 * SECOND, () => out(s));
      expect(s.rt.errors).toBe(0);
      if (!went) for (const g of guardsOf(s, campFor(s))) expect(g.hp).toBe(maxHpOf(s, g));
      return went;
    };
    // Easy leaves its camp alone whatever it has. (It makes no room for a memory of it either.)
    expect(goes(1, 30)).toBe(false);
    // Nobody goes with a handful: the arithmetic says the camp stands.
    expect(goes(2, 5)).toBe(false);
    expect(goes(4, 5)).toBe(false);
    // Eight of the first soldiers lose three of their number: enough for Medium, too dear for Hard and Brutal.
    expect(goes(2, 8)).toBe(true);
    expect(goes(3, 8)).toBe(false);
    expect(goes(4, 8)).toBe(false);
    // With a dozen it costs next to nothing, and they all go.
    expect(goes(3, 12)).toBe(true);
    expect(goes(4, 12)).toBe(true);
  });

  it('walks away from a fight that is lost, and leaves the camp alone for a while', () => {
    const s = game([2, 0]);
    const camp = campFor(s);
    const guards = guardsOf(s, camp);
    const band = soldiers(s, 0, 'militia', 9);
    expect(run(s, 10 * SECOND, () => out(s))).toBe(true);
    // The fight begins...
    expect(run(s, MINUTE, () => camp.hurt > 0)).toBe(true);
    // ...and goes wrong: most of the party is dead at a stroke.
    for (const u of band.slice(0, 6)) killEntity(s, u, -1);
    const left = alive(band);
    expect(left.length).toBe(3);
    expect(campOdds(s, left, camp).falls).toBe(false);
    // At its next decision the bot calls the rest home, straight out of the ring.
    expect(run(s, 3 * SECOND, () => !out(s))).toBe(true);
    for (const u of alive(left)) expect(u.order === null || u.order.t === 'move').toBe(true);
    expect(run(s, 20 * SECOND, () => alive(left).every((u) => !inCamp(camp, u.x, u.y)))).toBe(true);
    // The guards that are left mend, and the bot has had enough for some minutes, whatever it has by then.
    expect(run(s, 30 * SECOND, () => camp.hurt === 0)).toBe(true);
    for (const g of guards) if (!g.dead) expect(g.hp).toBe(maxHpOf(s, g));
    const rest = memory(s)!.rest;
    expect(rest).toBeGreaterThan(s.tick + MINUTE);
    soldiers(s, 0, 'militia', 14);
    expect(run(s, 30 * SECOND, () => out(s))).toBe(false);
    // (The minutes, without playing them.) Then it goes again, and this time it is enough.
    memory(s)!.rest = s.tick + 1;
    expect(run(s, 10 * SECOND, () => out(s))).toBe(true);
    expect(run(s, 2 * MINUTE, () => camp.due > 0)).toBe(true);
    expect(camp.by).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('puts its town first: under a real attack it sends nobody, and calls a party off the camp', () => {
    // An attack on the town before the party is sent: nobody goes.
    const a = game([3, 0]);
    soldiers(a, 0, 'militia', 12);
    const st = a.map.starts[0];
    for (let i = 0; i < 6; i++) spawnUnit(a, 'knight', 1, st.x - 9 + i * 0.9, st.y + 9);
    expect(run(a, 15 * SECOND, () => out(a))).toBe(false);
    expect(a.rt.errors).toBe(0);
    // An attack on the town while the party is on its way: it turns round.
    const s = game([3, 0]);
    const camp = campFor(s);
    const band = soldiers(s, 0, 'militia', 12);
    expect(run(s, 10 * SECOND, () => out(s))).toBe(true);
    const home = s.map.starts[0];
    const raiders: Entity[] = [];
    for (let i = 0; i < 6; i++) raiders.push(spawnUnit(s, 'knight', 1, home.x - 9 + i * 0.9, home.y + 9));
    expect(run(s, 3 * SECOND, () => !out(s))).toBe(true);
    expect(memory(s)!.ids.length).toBe(0);
    for (const u of alive(band)) expect(onGuard(s, camp, u), `soldier ${u.id}`).toBe(false);
    // The soldiers are its army again: they go for the raiders, not for the guards.
    run(s, 20 * SECOND);
    expect(out(s)).toBe(false);
    expect(alive(band).some((u) => Math.hypot(u.x - home.x, u.y - home.y) < 16)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('stays away while an enemy\'s soldiers stand at its camp', () => {
    const s = game([2, 0]);
    const camp = campFor(s);
    soldiers(s, 0, 'militia', 12);
    const [x, y] = behind(s, camp, CAMP_R + 3);
    const watch: Entity[] = [];
    for (let i = 0; i < 3; i++) {
      const k = spawnUnit(s, 'knight', 1, x + i * 0.9, y);
      k.stance = 2; // hold position: they stand where they are
      watch.push(k);
    }
    expect(run(s, 15 * SECOND, () => out(s))).toBe(false);
    for (const g of guardsOf(s, camp)) expect(g.hp).toBe(maxHpOf(s, g));
    // Once they are gone it goes.
    for (const k of watch) killEntity(s, k, -1);
    expect(run(s, 10 * SECOND, () => out(s))).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('does not work for somebody else\'s hoard: it waits until the camp is at rest and the books are clean', () => {
    const s = game([2, 0]);
    const camp = campFor(s);
    const [g0, g1, g2] = guardsOf(s, camp);
    soldiers(s, 0, 'militia', 12);
    // A villager of the other player is in the ring, and two guards are down on that player's account: with
    // one guard left, the hoard would go to that player whoever strikes the last blow.
    const [x, y] = behind(s, camp, CAMP_R - 1.5);
    const squatter = spawnUnit(s, 'villager', 1, x, y);
    squatter.hp = 100000;
    hurt(s, squatter, g0, 500);
    hurt(s, squatter, g1, 500);
    expect(campGuards(camp)).toBe(CAMP_GUARDS - 2);
    expect(camp.dmg[1]).toBe(2 * UNITS[GUARD].hp);
    expect(run(s, 15 * SECOND, () => out(s))).toBe(false);
    expect(g2.dead).toBe(false);
    expect(camp.dmg[0]).toBe(0);
    // The squatter is gone, the last guard is whole and what was done is forgotten: now the hoard can be the bot's.
    killEntity(s, squatter, -1);
    expect(run(s, 30 * SECOND, () => camp.hurt === 0 && camp.dmg[1] === 0)).toBe(true);
    const gold = s.players[0].score.gathered[GOLD];
    expect(run(s, 10 * SECOND, () => out(s))).toBe(true);
    expect(run(s, MINUTE, () => camp.due > 0)).toBe(true);
    expect(camp.by).toBe(0);
    expect(s.players[0].score.gathered[GOLD] - gold).toBeGreaterThanOrEqual(CAMP_PRIZE);
    expect(s.rt.errors).toBe(0);
  });

  it('a snapshot taken while a party is at the camp continues bit for bit', () => {
    const a = game([3, 2], [0, 1]);
    soldiers(a, 0, 'militia', 12);
    soldiers(a, 1, 'militia', 9);
    expect(run(a, 15 * SECOND, () => out(a, 0) && out(a, 1))).toBe(true);
    expect(run(a, MINUTE, () => campFor(a, 0).hurt > 0)).toBe(true);
    const b = deserializeState(serializeState(a));
    expect(hashState(b)).toBe(hashState(a));
    for (let i = 0; i < 2 * MINUTE; i++) {
      step(a, []);
      step(b, []);
      if (i % 100 === 0) expect(hashState(b), `tick ${a.tick}`).toBe(hashState(a));
    }
    expect(hashState(b)).toBe(hashState(a));
    expect(campFor(a, 0).cleared).toBe(1);
    expect(a.rt.errors).toBe(0);
  });

  it('makes no room for a memory where there is nothing to remember', () => {
    // A match without camps, and an Easy bot in a match with them.
    const off = game([3, 3], [0, 1], 0, false);
    for (let i = 0; i < 12; i++) spawnUnit(off, 'militia', 0, off.map.starts[0].x + 6 + (i % 4) * 0.8, off.map.starts[0].y + 6 + Math.floor(i / 4) * 0.8);
    const easy = game([1, 0]);
    soldiers(easy, 0, 'militia', 20);
    // And a bot that has not sent anybody yet.
    const small = game([3, 0]);
    for (const s of [off, easy, small]) {
      run(s, 30 * SECOND);
      expect(memory(s)).toBeUndefined();
      expect(s.rt.errors).toBe(0);
    }
    expect(off.camps.length).toBe(0);
  });
});

describe('the bots\' arithmetic for a camp', () => {
  // The estimate decides whether a bot goes, so it has to be near the truth: real fights (scripts/arena-lib.ts)
  // against what campOdds() makes of the same army before the first blow.
  const armies: [string, BeastArmy][] = [
    ['4 militia', { units: { militia: 4 }, age: 0 }],
    ['6 militia', { units: { militia: 6 }, age: 0 }],
    ['8 militia', { units: { militia: 8 }, age: 0 }],
    ['9 militia', { units: { militia: 9 }, age: 0 }],
    ['12 militia', { units: { militia: 12 }, age: 0 }],
    ['16 militia', { units: { militia: 16 }, age: 0 }],
    ['30 militia', { units: { militia: 30 }, age: 0 }],
    ['8 militia with upgrades', { units: { militia: 8 }, age: 1, techs: 'all' }],
    ['8 spearmen', { units: { spearman: 8 }, age: 1 }],
    ['20 spearmen', { units: { spearman: 20 }, age: 1 }],
    ['6 archers', { units: { archer: 6 }, age: 1 }],
    ['16 archers', { units: { archer: 16 }, age: 1 }],
    ['12 skirmishers', { units: { skirmisher: 12 }, age: 1 }],
    ['4 outriders', { units: { scout: 4 }, age: 1 }],
    ['10 outriders', { units: { scout: 10 }, age: 1 }],
    ['3 lancers', { units: { knight: 3 }, age: 2 }],
    ['6 militia and 6 archers', { units: { militia: 6, archer: 6 }, age: 1 }],
    ['4 militia and 8 archers', { units: { militia: 4, archer: 8 }, age: 1 }],
    ['8 spearmen and 8 archers', { units: { spearman: 8, archer: 8 }, age: 1 }],
    ['3 lancers and 6 archers', { units: { knight: 3, archer: 6 }, age: 2 }],
  ];

  it('says whether the camp falls, and what it costs, about as real fights do', () => {
    let wrong = 0;
    let off = 0;
    let both = 0;
    for (const [name, army] of armies) {
      let odds: ReturnType<typeof campOdds> | null = null;
      const real = campFight(army, { onStart: (s, party, camp) => { odds = campOdds(s, party, camp); } });
      const o = odds!;
      expect(o.worth, name).toBe(real.value);
      if (o.falls !== real.cleared) { wrong++; continue; }
      if (!real.cleared) {
        // A fight that is lost costs the whole party, in the arithmetic as on the field.
        expect(o.lost, name).toBe(o.worth);
        continue;
      }
      both++;
      off += Math.abs(o.lost - real.valueLost);
      // Never far out, and where it is out it says the camp is dearer than it is: a bot stays at home too
      // often sooner than it walks into a fight that it loses.
      expect(o.lost - real.valueLost, name).toBeGreaterThanOrEqual(-80);
      expect(o.lost - real.valueLost, name).toBeLessThanOrEqual(200);
    }
    expect(wrong).toBeLessThanOrEqual(1);
    expect(both).toBeGreaterThanOrEqual(10);
    expect(off / both).toBeLessThan(80);
  });

  it('counts what is left of a camp, not what it had', () => {
    const s = game([0, 0]);
    const camp = campFor(s);
    const [g0, g1] = guardsOf(s, camp);
    const band = soldiers(s, 0, 'militia', 5);
    expect(campOdds(s, band, camp).falls).toBe(false);
    // With one guard down and another half dead, five are enough.
    hurt(s, band[0], g0, 500);
    hurt(s, band[0], g1, 60);
    const o = campOdds(s, band, camp);
    expect(o.falls).toBe(true);
    expect(o.lost).toBeLessThan(o.worth);
    // Nobody at all clears nothing; and an empty camp falls to anybody, at no price.
    expect(campOdds(s, [], camp).falls).toBe(false);
    for (const g of guardsOf(s, camp)) hurt(s, band[0], g, 500);
    expect(campOdds(s, band, camp)).toMatchObject({ falls: true, lost: 0 });
  });
});

describe('a whole match with camps', () => {
  it('runs with bots on every map type without an error: camps are cleared, and no guard leaves its ring', () => {
    for (const type of Object.keys(MAP_TYPES)) {
      const cfg = defaultConfig();
      cfg.seed = 31;
      cfg.mapType = type;
      cfg.wilds = true;
      cfg.camps = true;
      cfg.players = [0, 0, 1, 1].map((team, i) => ({ name: `B${i}`, team, color: i, faction: ['valemark', 'thornwood', 'solari', 'stormriders'][i], ai: i % 2 === 0 ? 3 : 2 }));
      const s = createGame(cfg);
      expect(s.camps.length, type).toBe(4);
      const cleared: number[] = [];
      let strayed = 0;
      for (let i = 0; i < 16 * MINUTE && s.winner === -1; i++) {
        step(s, []);
        for (const ev of s.events) if (ev.t === 'camp' && ev.what === 'cleared') cleared.push(ev.player);
        if (i % 20 !== 0) continue;
        for (const camp of s.camps) for (const g of guardsOf(s, camp)) if (!inCamp(camp, g.x, g.y)) strayed++;
      }
      expect(s.rt.errors, `${type}: ${s.rt.lastError}`).toBe(0);
      expect(strayed, type).toBe(0);
      expect(cleared.length, type).toBeGreaterThanOrEqual(1);
    }
  }, 120000);
});
