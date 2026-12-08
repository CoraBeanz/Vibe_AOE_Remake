// The bots of the standard game and the guarded camps (src/sim/ai_camps.ts): a bot clears the camp beside
// its own base when the arithmetic says the guards fall at a price its level accepts; its party gathers
// outside the ring and goes in together, with one order; it walks away from a fight that is lost; its
// town comes first; it stays away while an enemy stands at the camp or while the hoard would be somebody
// else's; and a match without camps is left exactly as it was. The rules of the camps themselves are
// tested in camps.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { campOdds, clearsCamps, SPARE } from '../src/sim/ai_camps';
import { applyDamage, killEntity } from '../src/sim/combat';
import {
  Camp, CAMP_GUARDS, CAMP_PRIZE, CAMP_R, campGuards, createGame, defaultConfig, deserializeState, Entity, FOOD, GameState, GOLD, GUARD,
  hashState, HERO_KEYS, HERO_MAX_LEVEL, HERO_XP_GUARD, heroOf, inCamp, K_UNIT, MAP_TYPES, maxHpOf, PlayerCommand, refreshStats, serializeState,
  SimEvent, spawnUnit, Stats, statsOf, step, TECHS, TICK_RATE, UNITS,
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
function game(levels: number[], teams: number[] = [0, 1], age = 0, camps = true, heroes: string[] | null = null): GameState {
  const cfg = defaultConfig();
  cfg.seed = 77;
  cfg.mapType = 'steppe';
  cfg.wilds = false;
  cfg.camps = camps;
  cfg.heroes = !!heroes;
  cfg.players = teams.map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: levels[i], ...(heroes ? { hero: heroes[i] } : {}) }));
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
/** The bot has a party out for its camp (on its way to the muster, gathering there, or in the fight). */
const out = (s: GameState, pid = 0): boolean => (memory(s, pid)?.since ?? 0) > 0;
/** The bot's party has been sent in at the guards. */
const sent = (s: GameState, pid = 0): boolean => out(s, pid) && memory(s, pid)!.go;
/** How many of `list` are within `r` tiles of the bot's muster point. */
const mustered = (s: GameState, list: Entity[], r = 7, pid = 0): number => {
  const m = memory(s, pid)!;
  return list.filter((u) => !u.dead && Math.hypot(u.x - m.mx, u.y - m.my) <= r).length;
};
/** How many of `list` stand there: at the muster point with nothing to do, waiting for the others. */
const standing = (s: GameState, list: Entity[], pid = 0): number => {
  const m = memory(s, pid)!;
  return list.filter((u) => !u.dead && !u.order && Math.hypot(u.x - m.mx, u.y - m.my) <= 7).length;
};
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
  it('a bot with a warband of its first soldiers gathers it outside the ring, sends it in with one order, clears its camp and has the hoard', () => {
    const s = game([2, 0]);
    const camp = campFor(s);
    const guards = guardsOf(s, camp);
    const band = soldiers(s, 0, 'militia', 9);
    const food = s.players[0].score.gathered[FOOD];
    const gold = s.players[0].score.gathered[GOLD];
    const log: CampEvent[] = [];
    // The call comes at its first look at the camp: everyone it has in hand walks to a point outside the
    // ring, on the side of its hall.
    expect(run(s, 10 * SECOND, () => out(s), log)).toBe(true);
    const m = memory(s)!;
    expect(m.go).toBe(false);
    expect(m.ids.slice().sort((a, b) => a - b)).toEqual(band.map((u) => u.id));
    for (const u of band) expect(u.order).toMatchObject({ t: 'move' });
    const st = s.map.starts[0];
    const off = Math.hypot(m.mx - camp.x, m.my - camp.y);
    expect(off).toBeGreaterThan(CAMP_R + 2);
    expect(off).toBeLessThan(CAMP_R + 4);
    expect(Math.hypot(m.mx - st.x, m.my - st.y)).toBeLessThan(Math.hypot(camp.x - st.x, camp.y - st.y) - CAMP_R);
    // Until the party stands together nobody sets foot in the ring, and the guards are left alone.
    let early = 0;
    let stood = 0;
    expect(run(s, MINUTE, () => {
      if (!sent(s)) {
        for (const u of band) if (inCamp(camp, u.x, u.y)) early++;
        stood = standing(s, band);
      }
      return sent(s);
    }, log)).toBe(true);
    expect(early).toBe(0);
    expect(camp.hurt).toBe(0);
    for (const g of guards) expect(g.hp).toBe(maxHpOf(s, g));
    // Then they go in together, from where they stood: one order, at one guard.
    expect(stood).toBeGreaterThanOrEqual(8);
    expect(mustered(s, band)).toBeGreaterThanOrEqual(8);
    for (const u of band) expect(u.order).toMatchObject({ t: 'attack', id: guards[0].id });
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

  it('in a match with heroes its hero is one of the party, whatever it fights with, and learns from the guards', () => {
    // A Wayseer's bolts burst, as a catapult's stones do, and catapults stay at home: the hero does not.
    for (const cls of ['wayseer', 'oathblade']) {
      const s = game([2, 0], [0, 1], 0, true, [cls, 'bulwark']);
      const camp = campFor(s);
      const hero = heroOf(s, 0)!;
      const band = soldiers(s, 0, 'militia', 9);
      expect(run(s, 10 * SECOND, () => out(s)), cls).toBe(true);
      expect(memory(s)!.ids.slice().sort((a, b) => a - b), cls).toEqual([hero.id, ...band.map((u) => u.id)].sort((a, b) => a - b));
      expect(run(s, 4 * MINUTE, () => camp.due > 0), cls).toBe(true);
      expect(camp.by, cls).toBe(0);
      // It stood within reach of every guard that fell: three guards are a level and something over.
      expect(hero.dead, cls).toBe(false);
      expect(s.players[0].hero, cls).toMatchObject({ xp: CAMP_GUARDS * HERO_XP_GUARD, level: 2 });
      // The person's hero, who stayed at home, learned nothing from it.
      expect(s.players[1].hero, cls).toMatchObject({ xp: 0, level: 1 });
      expect(s.rt.errors, cls).toBe(0);
    }
  });

  it('waits for the ones who come from further off: a party that is strung out along the way does not fight in pieces', () => {
    const s = game([2, 0]);
    const camp = campFor(s);
    const st = s.map.starts[0];
    // Five soldiers on the camp's side of the hall, and four as far away on the other side of it.
    const band = soldiers(s, 0, 'militia', 5);
    const ux = (camp.x - st.x) / Math.hypot(camp.x - st.x, camp.y - st.y);
    const uy = (camp.y - st.y) / Math.hypot(camp.x - st.x, camp.y - st.y);
    for (let i = 0; i < 4; i++) band.push(spawnUnit(s, 'militia', 0, st.x - ux * 9 - uy * (i - 1.5) * 0.8, st.y - uy * 9 + ux * (i - 1.5) * 0.8));
    expect(run(s, 10 * SECOND, () => out(s))).toBe(true);
    expect(memory(s)!.ids.length).toBe(9);
    // The first five are at the muster point long before the others, and stand there.
    let early = 0;
    let waited = 0;
    let stood = 0;
    expect(run(s, 90 * SECOND, () => {
      if (!sent(s)) {
        for (const u of band) if (inCamp(camp, u.x, u.y)) early++;
        if (standing(s, band.slice(0, 5)) === 5) waited++;
        stood = standing(s, band);
      }
      return sent(s);
    })).toBe(true);
    expect(early).toBe(0);
    expect(waited).toBeGreaterThan(5 * SECOND);
    expect(camp.hurt).toBe(0);
    // They go when the party stands together (all but one of nine, here): the ones who came later have
    // stopped beside the others, they are not still on their way past them. And all nine go.
    expect(stood).toBeGreaterThanOrEqual(8);
    expect(mustered(s, band)).toBeGreaterThanOrEqual(8);
    expect(memory(s)!.ids.length).toBe(9);
    for (const u of band) expect(onGuard(s, camp, u), `soldier ${u.id}`).toBe(true);
    // So the fight costs what a fight of nine costs: two or three of them, not the five who came first.
    expect(run(s, 2 * MINUTE, () => camp.due > 0)).toBe(true);
    expect(camp.by).toBe(0);
    expect(alive(band).length).toBeGreaterThanOrEqual(6);
    expect(s.rt.errors).toBe(0);
  });

  it('does not wait for ever: after a while the ones who are there go if they are enough by themselves, and go home if they are not', () => {
    // Soldiers that never arrive (held where they stand, as if something were in their way).
    const hold = (s: GameState, list: Entity[]) => {
      const at = list.map((u) => [u.x, u.y]);
      return () => list.forEach((u, i) => { u.x = at[i][0]; u.y = at[i][1]; });
    };
    // Fourteen are called and three never come: eleven are enough, and they go without them.
    const a = game([3, 0]);
    const campA = campFor(a);
    const bandA = soldiers(a, 0, 'militia', 14);
    const pinA = hold(a, bandA.slice(11));
    expect(run(a, 10 * SECOND, () => { pinA(); return out(a); })).toBe(true);
    expect(memory(a)!.ids.length).toBe(14);
    const since = a.tick;
    expect(run(a, 2 * MINUTE, () => { pinA(); return sent(a); })).toBe(true);
    expect(a.tick - since).toBeGreaterThan(50 * SECOND);
    expect(memory(a)!.ids.slice().sort((x, y) => x - y)).toEqual(bandA.slice(0, 11).map((u) => u.id));
    for (const u of bandA.slice(11)) expect(onGuard(a, campA, u)).toBe(false);
    expect(run(a, 2 * MINUTE, () => { pinA(); return campA.due > 0; })).toBe(true);
    expect(campA.by).toBe(0);
    expect(a.rt.errors).toBe(0);
    // Nine are called and four never come: five are not enough, so nobody goes in and the call is off.
    const b = game([2, 0]);
    const campB = campFor(b);
    const bandB = soldiers(b, 0, 'militia', 9);
    const pinB = hold(b, bandB.slice(5));
    expect(run(b, 10 * SECOND, () => { pinB(); return out(b); })).toBe(true);
    let inside = 0;
    expect(run(b, 2 * MINUTE, () => {
      pinB();
      for (const u of bandB) if (inCamp(campB, u.x, u.y)) inside++;
      return !out(b);
    })).toBe(true);
    expect(inside).toBe(0);
    expect(campB.hurt).toBe(0);
    for (const g of guardsOf(b, campB)) expect(g.hp).toBe(maxHpOf(b, g));
    expect(memory(b)!.rest).toBeGreaterThan(b.tick);
    for (const u of bandB) expect(onGuard(b, campB, u)).toBe(false);
    expect(b.rt.errors).toBe(0);
  });

  it('goes at the price its level accepts: Easy never, Medium when the hoard pays for the fallen, Hard when it is a clear gain', () => {
    expect([1, 2, 3, 4].map(clearsCamps)).toEqual([false, true, true, true]);
    const goes = (level: number, n: number): boolean => {
      const s = game([level, 0]);
      soldiers(s, 0, 'militia', n);
      // (No call within twenty seconds is no call at all: the bot looks at its camp every five.)
      const called = run(s, 20 * SECOND, () => out(s));
      const went = called && run(s, MINUTE, () => sent(s));
      expect(went, `level ${level} with ${n}: a call is followed by the strike`).toBe(called);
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
    // The party gathers, goes in, the fight begins...
    expect(run(s, 90 * SECOND, () => camp.hurt > 0)).toBe(true);
    expect(sent(s)).toBe(true);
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
    // An attack on the town while the party is in the fight: it breaks off and leaves the ring.
    const f = game([3, 0]);
    const campF = campFor(f);
    const bandF = soldiers(f, 0, 'militia', 12);
    expect(run(f, 90 * SECOND, () => campF.hurt > 0)).toBe(true);
    expect(sent(f)).toBe(true);
    const homeF = f.map.starts[0];
    for (let i = 0; i < 6; i++) spawnUnit(f, 'knight', 1, homeF.x - 9 + i * 0.9, homeF.y + 9);
    expect(run(f, 3 * SECOND, () => !out(f))).toBe(true);
    for (const u of alive(bandF)) expect(onGuard(f, campF, u), `soldier ${u.id}`).toBe(false);
    expect(run(f, 20 * SECOND, () => alive(bandF).every((u) => !inCamp(campF, u.x, u.y)))).toBe(true);
    expect(f.rt.errors).toBe(0);
  });

  it('gives its town a minute of quiet before it goes back to its camp', () => {
    const s = game([3, 0]);
    soldiers(s, 0, 'militia', 14);
    expect(run(s, 10 * SECOND, () => out(s))).toBe(true);
    // Raiders in the town: the party turns round. The raid goes on for forty seconds (nobody dies in it:
    // the test mends everyone, so that what the bot has in hand stays what it was).
    const home = s.map.starts[0];
    const raiders: Entity[] = [];
    for (let i = 0; i < 6; i++) raiders.push(spawnUnit(s, 'knight', 1, home.x - 9 + i * 0.9, home.y + 9));
    const mend = () => { for (const e of s.ents) if (!e.dead && e.owner >= 0) e.hp = maxHpOf(s, e); };
    expect(run(s, 3 * SECOND, () => { mend(); return !out(s); })).toBe(true);
    expect(run(s, 40 * SECOND, () => { mend(); return out(s); })).toBe(false);
    for (const k of raiders) killEntity(s, k, -1);
    mend();
    // The raid is over, and still the bot keeps its soldiers at home for the best part of a minute...
    const over = s.tick;
    expect(run(s, 50 * SECOND, () => out(s))).toBe(false);
    // ...and then it goes for its camp again.
    expect(run(s, 40 * SECOND, () => out(s))).toBe(true);
    expect(s.tick - over).toBeGreaterThanOrEqual(55 * SECOND);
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
    // Once they are gone it calls its party out...
    for (const k of watch) killEntity(s, k, -1);
    expect(run(s, 10 * SECOND, () => out(s))).toBe(true);
    expect(sent(s)).toBe(false);
    // ...and calls it off again if an enemy turns up at the camp while it gathers.
    for (let i = 0; i < 3; i++) spawnUnit(s, 'knight', 1, x + i * 0.9, y).stance = 2;
    expect(run(s, 3 * SECOND, () => !out(s))).toBe(true);
    expect(camp.hurt).toBe(0);
    for (const g of guardsOf(s, camp)) expect(g.hp).toBe(maxHpOf(s, g));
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
    expect(run(s, 90 * SECOND, () => camp.due > 0)).toBe(true);
    expect(camp.by).toBe(0);
    expect(s.players[0].score.gathered[GOLD] - gold).toBeGreaterThanOrEqual(CAMP_PRIZE);
    expect(s.rt.errors).toBe(0);
  });

  it('a snapshot taken while a party gathers, and one taken in the fight, continue bit for bit', () => {
    const a = game([3, 2], [0, 1]);
    soldiers(a, 0, 'militia', 12);
    soldiers(a, 1, 'militia', 9);
    // Both bots have called their party out and neither has sent it in: the muster is in the snapshot.
    expect(run(a, 15 * SECOND, () => out(a, 0) && out(a, 1))).toBe(true);
    expect(sent(a, 0) || sent(a, 1)).toBe(false);
    const b = deserializeState(serializeState(a));
    expect(hashState(b)).toBe(hashState(a));
    expect(memory(b, 0)).toEqual(memory(a, 0));
    let c: GameState | null = null;
    for (let i = 0; i < 4 * MINUTE; i++) {
      step(a, []);
      step(b, []);
      if (c) step(c, []);
      // And a second one once the fight is on.
      else if (campFor(a, 0).hurt > 0) {
        expect(sent(a, 0)).toBe(true);
        c = deserializeState(serializeState(a));
      }
      if (i % 100 === 0) {
        expect(hashState(b), `tick ${a.tick}`).toBe(hashState(a));
        if (c) expect(hashState(c), `tick ${a.tick}`).toBe(hashState(a));
      }
    }
    expect(c).not.toBeNull();
    expect(hashState(b)).toBe(hashState(a));
    expect(hashState(c!)).toBe(hashState(a));
    expect(campFor(a, 0).cleared).toBe(1);
    expect(campFor(a, 1).cleared).toBe(1);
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
    // Parties smaller than the camp: every guard is on them all the same. (The arithmetic once gave each
    // guard a soldier of its own and left the others out: it made a lancer and a militiaman enough, and
    // bots sent pairs to their death.)
    ['1 lancer', { units: { knight: 1 }, age: 2 }],
    ['2 lancers', { units: { knight: 2 }, age: 2 }],
    ['2 outriders', { units: { scout: 2 }, age: 1 }],
    ['1 lancer and 1 militia', { units: { knight: 1, militia: 1 }, age: 2 }],
    ['1 lancer and 1 outrider', { units: { knight: 1, scout: 1 }, age: 2 }],
    ['1 lancer and 1 archer', { units: { knight: 1, archer: 1 }, age: 2 }],
    ['1 militia and 1 archer with upgrades', { units: { militia: 1, archer: 1 }, age: 3, techs: 'all' }],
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
      // It never says that a camp falls which then stands: that call costs a bot its whole party.
      if (o.falls) expect(real.cleared, name).toBe(true);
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
    expect(both).toBeGreaterThanOrEqual(11);
    expect(off / both).toBeLessThan(80);
  });

  it('holds with a hero in the party: it may be too careful, and it never says that a camp falls which stands', () => {
    // A hero alone and with a few of the first soldiers, at the levels that change what it is: with its first
    // skill, with its second, at its last level.
    let fights = 0;
    let careful = 0;
    let cleared = 0;
    for (const cls of HERO_KEYS) {
      for (const level of [1, 2, 4, HERO_MAX_LEVEL]) {
        for (const militia of [0, 2, 4, 6]) {
          const name = `${cls} of level ${level} with ${militia} militia`;
          const units: Record<string, number> = { [cls]: 1 };
          if (militia > 0) units.militia = militia;
          let odds: ReturnType<typeof campOdds> | null = null;
          const real = campFight({ units, age: 0, level }, { onStart: (s, party, camp) => { odds = campOdds(s, party, camp); } });
          const o = odds!;
          fights++;
          expect(o.worth, name).toBe(real.value);
          if (o.falls) expect(real.cleared, name).toBe(true);
          else if (real.cleared) careful++;
          if (real.cleared) cleared++;
        }
      }
    }
    // The cases are not all one way, and it is too careful in a small part of them only.
    expect(cleared).toBeGreaterThan(fights / 3);
    expect(cleared).toBeLessThan(fights);
    expect(careful).toBeLessThanOrEqual(fights / 6);
  });

  it('leaves room to spare: a bot does not send a handful whose fight hangs by a thread', () => {
    // A few archers with one or two soldiers with blades: by the plain arithmetic the camp falls at a fair
    // price. On the field it depends on who gets there first, and when it is the archers (the arena puts
    // the first kind named in the front row) the guards cut everybody down.
    const thin: [string, BeastArmy][] = [
      ['4 archers and 1 lancer', { units: { archer: 4, knight: 1 }, age: 2 }],
      ['3 archers, 1 outrider and 1 lancer', { units: { archer: 3, scout: 1, knight: 1 }, age: 2 }],
      ['1 militia, 3 archers and 1 lancer', { units: { militia: 1, archer: 3, knight: 1 }, age: 2 }],
    ];
    for (const [name, army] of thin) {
      let plain: ReturnType<typeof campOdds> | null = null;
      let spare: ReturnType<typeof campOdds> | null = null;
      const real = campFight(army, { onStart: (s, party, camp) => { plain = campOdds(s, party, camp); spare = campOdds(s, party, camp, SPARE); } });
      expect(real.cleared, name).toBe(false);
      expect(plain!.falls, name).toBe(true);
      expect(plain!.lost, name).toBeLessThanOrEqual(0.7 * 2 * CAMP_PRIZE);
      expect(spare!.falls, name).toBe(false);
    }
    // So the bot stays at home with them (soldiers without upgrades, as in those fights)...
    const s = game([2, 0]);
    const camp = campFor(s);
    const party = [...soldiers(s, 0, 'knight', 1), ...soldiers(s, 0, 'archer', 4)];
    expect(campOdds(s, party, camp).falls).toBe(true);
    expect(run(s, 20 * SECOND, () => out(s))).toBe(false);
    for (const g of guardsOf(s, camp)) expect(g.hp).toBe(maxHpOf(s, g));
    // ...and goes once it has the soldiers to be sure of it.
    soldiers(s, 0, 'knight', 2);
    expect(run(s, 20 * SECOND, () => out(s))).toBe(true);
    expect(run(s, 2 * MINUTE, () => camp.due > 0)).toBe(true);
    expect(camp.by).toBe(0);
    expect(s.rt.errors).toBe(0);
    // The room to spare does not keep an ordinary warband at home: nine of the first soldiers are enough with it.
    let nine: ReturnType<typeof campOdds> | null = null;
    campFight({ units: { militia: 9 }, age: 0 }, { maxSeconds: 1, onStart: (st, band, c) => { nine = campOdds(st, band, c, SPARE); } });
    expect(nine!.falls).toBe(true);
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
