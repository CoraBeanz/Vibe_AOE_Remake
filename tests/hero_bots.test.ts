// The bots of the standard game and their heroes (src/sim/ai_heroes.ts): a bot walks a hurt hero out of a
// fight, lets it mend where nothing can get at it and brings it back; a hurt hero fights what is no match
// for it even so, and only steps behind its own soldiers where they hold the enemy; a hero does not stay
// where the enemy has the numbers, and does not walk back into them; on the march it waits for the wave it
// has got ahead of; in a fight it lets its soldiers strike the first blows, and one that shoots keeps
// behind them; a hero whose town the enemy holds goes to another Great Hall of its team and stays there
// until its town is free; an Easy bot does none of it; and a match without heroes is left exactly as it
// was. The rules of the heroes themselves are tested in heroes.test.ts, and what a bot does about an
// enemy's hero in fell_bots.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { CARE_AWAY, CARE_HURT, CARE_NONE, CARE_REAR, CARE_WAIT, caresForHero, noCare, noRefuge } from '../src/sim/ai_heroes';
import { killEntity } from '../src/sim/combat';
import {
  applyCommand, blockedAt, campGuards, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, HERO_XP, heroOf,
  inCamp, K_BUILDING, K_UNIT, maxHpOf, rebuildBlock, refreshStats, RT_NONE, serializeState, spawnUnit, STANCE_AGGRESSIVE, STANCE_DEFENSIVE,
  STANCE_HOLD, step, T_GRASS, TICK_RATE,
} from '../src/sim';

const SECOND = TICK_RATE;

/** The tests fight on the straight way between the two towns: it is cleared this far to either side, from OPEN tiles before each hall. */
const WIDE = 8;
const OPEN = 4;

/**
 * A match on the steppe with heroes and without the beast: `levels[i]` is the bot level of seat i (0 = a
 * person, who does nothing unless the test does) and `heroes[i]` the class of its hero. Two seats, one a
 * side, unless `teams` says otherwise (the team of every seat: then seat 1 may be an ally of seat 0).
 * Nobody has a faction's bonuses, the scouts are taken off the map, and the way between the towns of seat 0
 * and seat 1 is open ground: no trees, no ore, no water (the buildings stay where they are).
 */
function game(levels: number[], heroes: string[] | null, camps = false, teams: number[] = [0, 1]): GameState {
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
    refreshStats(s, p.id);
  }
  const { w, h } = s.map;
  const a = s.map.starts[0];
  const [ux, uy] = towards(s);
  const far = gap(a, s.map.starts[1]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const along = (x + 0.5 - a.x) * ux + (y + 0.5 - a.y) * uy;
      const across = (y + 0.5 - a.y) * ux - (x + 0.5 - a.x) * uy;
      if (along < OPEN || along > far - OPEN || Math.abs(across) > WIDE) continue;
      const i = y * w + x;
      s.map.terrain[i] = T_GRASS;
      s.map.resT[i] = RT_NONE;
      s.map.resA[i] = 0;
    }
  }
  rebuildBlock(s);
  return s;
}

const care = (s: GameState, pid = 0) => (s.players[pid].aiState as AIState | null)?.care;
const state = (s: GameState, pid = 0): number => care(s, pid)?.out ?? CARE_NONE;
const ai = (s: GameState, pid = 0): AIState => s.players[pid].aiState as AIState;
const share = (s: GameState, e: Entity): number => e.hp / maxHpOf(s, e);
const gap = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/** The unit vector from seat `from`'s start towards seat `to`'s. */
function towards(s: GameState, from = 0, to = 1): [number, number] {
  const a = s.map.starts[from];
  const b = s.map.starts[to];
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  return [(b.x - a.x) / d, (b.y - a.y) / d];
}

/** The point `along` tiles from seat 0's start on the way to seat 1's, and `across` tiles to the side of it: open ground on this map. */
function spot(s: GameState, along: number, across = 0): [number, number] {
  const [ux, uy] = towards(s);
  const st = s.map.starts[0];
  const x = st.x + ux * along - uy * across;
  const y = st.y + uy * along + ux * across;
  expect(blockedAt(s, x, y), `open ground at ${along}, ${across}`).toBe(false);
  return [x, y];
}

/** Put a unit somewhere else, with nothing to do. */
function put(e: Entity, x: number, y: number): void {
  e.x = x;
  e.y = y;
  e.px = x;
  e.py = y;
  e.order = null;
  e.queue.length = 0;
  e.path = null;
  e.gx = -1;
}

/** Seat `pid`'s hero at `level`, whole. */
function raise(s: GameState, pid: number, level: number): Entity {
  const h = s.players[pid].hero!;
  h.level = level;
  h.xp = HERO_XP[level - 1];
  refreshStats(s, pid);
  const e = heroOf(s, pid)!;
  e.hp = maxHpOf(s, e);
  return e;
}

/** `n` soldiers of `type` for `pid` in rows round (x, y). */
function band(s: GameState, pid: number, type: string, n: number, x: number, y: number): Entity[] {
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) out.push(spawnUnit(s, type, pid, x + ((i % 4) - 1.5) * 0.8, y + (Math.floor(i / 4) - 0.5) * 0.8));
  return out;
}

/** Soldiers of a person that stand where they are and strike only what comes within their reach. */
function still(s: GameState, pid: number, list: Entity[]): void {
  applyCommand(s, pid, { t: 'stance', ids: list.map((u) => u.id), s: STANCE_HOLD });
}

const nearestFoe = (e: Entity, foes: Entity[]): number => Math.min(...foes.filter((u) => !u.dead).map((u) => gap(e, u)));
const walksOff = (e: Entity): boolean => !!e.order && e.order.t === 'move' && !e.order.am;

/** Step until `done` says so (true) or `max` ticks have passed (false). `each` is called after every tick. */
function run(s: GameState, max: number, done: () => boolean = () => false, each: () => void = () => {}): boolean {
  for (let i = 0; i < max; i++) {
    step(s, []);
    each();
    if (done()) return true;
  }
  return false;
}

/** The middle of the living among `list`. */
function middle(list: Entity[]): { x: number; y: number } {
  const alive = list.filter((u) => !u.dead);
  return { x: alive.reduce((a, u) => a + u.x, 0) / alive.length, y: alive.reduce((a, u) => a + u.y, 0) / alive.length };
}

/** How far `e` stands in front of the middle of `list`, on the way from seat 0's town to seat 1's. */
function front(s: GameState, e: Entity, list: Entity[]): number {
  const [ux, uy] = towards(s);
  const m = middle(list);
  return (e.x - m.x) * ux + (e.y - m.y) * uy;
}

/**
 * The bot of seat 0 is on an attack with `wave` and its hero: its own army control marches them on the
 * enemy's town from its next decision on.
 */
function onAttack(s: GameState, wave: Entity[], hero: Entity): AIState {
  if (!s.players[0].aiState) step(s, []);
  const mem = ai(s);
  mem.attacking = true;
  mem.waveIds = [...wave.map((u) => u.id), hero.id];
  mem.waveSize = wave.length + 1;
  mem.atkTick = s.tick;
  return mem;
}

/**
 * A match of two a side for the refuge: seat 0 is a bot of `level`, seat 1 its ally, seats 2 and 3 the
 * enemy, and all but seat 0 are people. The open way leads from the bot's hall to the ally's.
 */
function refugeGame(level: number): GameState {
  return game([level, 0, 0, 0], ['oathblade', 'oathblade', 'oathblade', 'oathblade'], false, [0, 0, 1, 1]);
}

/** Seat `pid`'s Great Hall. */
function hallOf(s: GameState, pid: number): Entity {
  return s.ents.find((e) => e.k === K_BUILDING && e.type === 'hall' && e.owner === pid && !e.dead)!;
}

describe('bots and their heroes', () => {
  it('a hurt hero walks out of the fight, stops where nothing can get at it, mends and is a soldier again', () => {
    const s = game([2, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    put(hero, ...spot(s, 40));
    const foes = band(s, 1, 'militia', 6, ...spot(s, 44));
    still(s, 1, foes);
    hero.hp = Math.round(maxHpOf(s, hero) * 0.3);

    // The bot's next look finds it hurt: out of the army it goes, with a plain walk and no blow struck back.
    expect(run(s, 3 * SECOND, () => state(s) === CARE_HURT)).toBe(true);
    expect(walksOff(hero)).toBe(true);
    expect(hero.stance).toBe(STANCE_DEFENSIVE);
    const home = s.map.starts[0];
    expect(gap(hero.order as { x: number; y: number }, home)).toBeLessThan(12);

    // It does not walk all the way home: it stops as soon as the enemy is far enough behind it.
    expect(run(s, 30 * SECOND, () => !hero.order)).toBe(true);
    expect(state(s)).toBe(CARE_HURT);
    expect(nearestFoe(hero, foes)).toBeGreaterThan(11);
    expect(gap(hero, home)).toBeGreaterThan(12);
    const rested = { x: hero.x, y: hero.y };

    // There it mends, and with most of its health back it is one of the army again: think() walks it to the rally point.
    expect(run(s, 60 * SECOND, () => state(s) === CARE_NONE, () => {
      if (state(s) === CARE_HURT) expect(gap(hero, rested)).toBeLessThan(0.5);
    })).toBe(true);
    expect(share(s, hero)).toBeGreaterThanOrEqual(0.75);
    expect(run(s, 5 * SECOND, () => hero.stance === STANCE_AGGRESSIVE && !!hero.order && hero.order.t === 'move' && hero.order.am === true)).toBe(true);
    expect(hero.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('walks on when the enemy comes after it', () => {
    const s = game([2, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    put(hero, ...spot(s, 40));
    const foes = band(s, 1, 'militia', 6, ...spot(s, 44));
    still(s, 1, foes);
    hero.hp = Math.round(maxHpOf(s, hero) * 0.3);
    expect(run(s, 30 * SECOND, () => state(s) === CARE_HURT && !hero.order)).toBe(true);
    const first = { x: hero.x, y: hero.y };
    // The six come after it: not to strike, only to stand six tiles from it.
    const [nx, ny] = spot(s, gap(first, s.map.starts[0]) + 6);
    applyCommand(s, 1, { t: 'move', ids: foes.map((u) => u.id), x: nx, y: ny });
    expect(run(s, 30 * SECOND, () => walksOff(hero))).toBe(true);
    expect(run(s, 40 * SECOND, () => state(s) === CARE_HURT && !hero.order && gap(hero, first) > 3)).toBe(true);
    expect(nearestFoe(hero, foes)).toBeGreaterThan(11);
    expect(gap(hero, s.map.starts[0])).toBeLessThan(gap(first, s.map.starts[0]));
    expect(s.rt.errors).toBe(0);
  });

  it('fights what is no match for it even hurt, where it stands', () => {
    // A lone militiaman at a hero of the fifth level with a third of its health: walking would only show it its back.
    const s = game([2, 0], ['oathblade', 'oathblade']);
    const hero = raise(s, 0, 5);
    put(hero, ...spot(s, 40));
    const foe = band(s, 1, 'militia', 1, ...spot(s, 43))[0];
    hero.hp = Math.round(maxHpOf(s, hero) * 0.3);
    let walked = false;
    let hurt = false;
    expect(run(s, 40 * SECOND, () => foe.dead, () => {
      if (walksOff(hero)) walked = true;
      if (state(s) === CARE_HURT) hurt = true;
    })).toBe(true);
    expect(hurt).toBe(true);
    expect(walked).toBe(false);
    expect(hero.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('where its own soldiers hold the enemy, a hurt hero only steps behind them', () => {
    const s = game([2, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    const mine = band(s, 0, 'militia', 8, ...spot(s, 10));
    put(hero, ...spot(s, 10, 3));
    const foes = band(s, 1, 'militia', 6, ...spot(s, 26));
    onAttack(s, mine, hero);
    // The fight is on, and the hero in it has taken more than it should.
    expect(run(s, 40 * SECOND, () => foes.some((u) => u.hp < 40) && nearestFoe(hero, foes) < 6)).toBe(true);
    hero.hp = Math.round(maxHpOf(s, hero) * 0.3);
    expect(run(s, 2 * SECOND, () => state(s) === CARE_HURT && walksOff(hero))).toBe(true);
    // It is sent to the far side of its soldiers, not home.
    const to = hero.order as { x: number; y: number };
    const [ux, uy] = towards(s);
    const m = middle(mine);
    expect((to.x - m.x) * ux + (to.y - m.y) * uy).toBeLessThan(-3);
    expect(gap(to, m)).toBeLessThan(10);
    expect(gap(to, s.map.starts[0])).toBeGreaterThan(8);
    // There it stands while they finish the fight, and no blow reaches it.
    const low = hero.hp;
    expect(run(s, 60 * SECOND, () => foes.every((u) => u.dead), () => { expect(hero.hp).toBeGreaterThanOrEqual(low); })).toBe(true);
    expect(hero.dead).toBe(false);
    expect(front(s, hero, mine)).toBeLessThan(0);
    expect(s.rt.errors).toBe(0);
  });

  it('a Hard bot turns its hero round from an army it would meet alone, and a Medium one only from twice its worth', () => {
    // Six militia are worth more than a hero of the first level and a quarter; nine are worth more than two.
    for (const [level, n, turns] of [[3, 6, true], [2, 6, false], [2, 9, true]] as [number, number, boolean][]) {
      const s = game([level, 0], ['oathblade', 'oathblade']);
      const hero = heroOf(s, 0)!;
      put(hero, ...spot(s, 40));
      const foes = band(s, 1, 'militia', n, ...spot(s, 49));
      still(s, 1, foes);
      const whole = hero.hp;
      run(s, 4 * SECOND);
      expect(state(s) === CARE_AWAY, `level ${level}, ${n} militia`).toBe(turns);
      if (!turns) continue;
      expect(walksOff(hero)).toBe(true);
      // It walks until they are out of its sight, and there it stands and watches: it does not turn round
      // to walk into them again, and nobody has laid a hand on it.
      expect(run(s, 30 * SECOND, () => !hero.order)).toBe(true);
      const stood = { x: hero.x, y: hero.y };
      expect(nearestFoe(hero, foes)).toBeGreaterThan(14.5);
      expect(nearestFoe(hero, foes)).toBeLessThan(19);
      run(s, 20 * SECOND, () => false, () => {
        expect(state(s)).toBe(CARE_AWAY);
        expect(gap(hero, stood)).toBeLessThan(0.5);
      });
      expect(hero.stance).toBe(STANCE_DEFENSIVE);
      expect(hero.hp).toBe(whole);
      if (level === 3) {
        // They go away, and it is a soldier of the army again.
        applyCommand(s, 1, { t: 'move', ids: foes.map((u) => u.id), x: s.map.starts[1].x, y: s.map.starts[1].y - 8 });
        expect(run(s, 30 * SECOND, () => state(s) === CARE_NONE)).toBe(true);
        expect(nearestFoe(hero, foes)).toBeGreaterThan(19);
      } else {
        // Its own side comes up, and with them the odds are fair.
        band(s, 0, 'militia', 8, hero.x, hero.y + 2);
        expect(run(s, 3 * SECOND, () => state(s) === CARE_NONE)).toBe(true);
      }
      expect(hero.stance).toBe(STANCE_AGGRESSIVE);
      expect(s.rt.errors).toBe(0);
    }
  });

  it('stands off from a town that shoots until its soldiers are with it', () => {
    const s = game([3, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    const far = gap(s.map.starts[0], s.map.starts[1]);
    // Four militia stand by the enemy's hall, and the hall shoots. The hero comes within its reach.
    const foes = band(s, 1, 'militia', 4, ...spot(s, far - 5, 5));
    still(s, 1, foes);
    put(hero, ...spot(s, far - 9));
    expect(run(s, 3 * SECOND, () => state(s) === CARE_AWAY && walksOff(hero))).toBe(true);
    expect(run(s, 30 * SECOND, () => !hero.order)).toBe(true);
    const stood = { x: hero.x, y: hero.y };
    expect(gap(hero, s.map.starts[1])).toBeGreaterThan(14.5);
    run(s, 15 * SECOND, () => false, () => {
      expect(state(s)).toBe(CARE_AWAY);
      expect(gap(hero, stood)).toBeLessThan(0.5);
    });
    expect(hero.hp).toBe(maxHpOf(s, hero));
    expect(s.rt.errors).toBe(0);
  });

  it('with the enemy in its town the hero goes to the far side of the hall', () => {
    const s = game([3, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    const home = s.map.starts[0];
    put(hero, ...spot(s, 5));
    const foes = band(s, 1, 'militia', 12, ...spot(s, 11));
    still(s, 1, foes);
    expect(run(s, 4 * SECOND, () => state(s) === CARE_AWAY)).toBe(true);
    expect(run(s, 30 * SECOND, () => !hero.order && state(s) === CARE_AWAY)).toBe(true);
    // Behind the hall, as the enemy sees it, and out of their sight.
    const [ux, uy] = towards(s);
    expect((hero.x - home.x) * ux + (hero.y - home.y) * uy).toBeLessThan(-2);
    expect(nearestFoe(hero, foes)).toBeGreaterThan(14.5);
    expect(hero.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('a hero whose town the enemy holds goes to an ally\'s Great Hall, stays there, and comes home when the town is free', () => {
    // Two a side: seat 1 is the bot's ally, and the open way leads from the bot's hall to the ally's.
    const s = refugeGame(3);
    const hero = heroOf(s, 0)!;
    const home = s.map.starts[0];
    const ally = hallOf(s, 1);
    put(hero, ...spot(s, 5, 3));
    // Twelve militia of the enemy stand in the bot's town, and nothing of the bot's but its hall.
    const foes = band(s, 2, 'militia', 12, ...spot(s, 6, -6));
    still(s, 2, foes);
    expect(run(s, 4 * SECOND, () => state(s) === CARE_AWAY && care(s)!.ref === ally.id)).toBe(true);
    expect(walksOff(hero)).toBe(true);
    expect(gap(hero.order as { x: number; y: number }, ally)).toBeLessThan(8);
    // It walks all the way, and stands beside the ally's hall.
    expect(run(s, 90 * SECOND, () => !hero.order && gap(hero, ally) < 8)).toBe(true);
    expect(gap(hero, home)).toBeGreaterThan(40);
    const stood = { x: hero.x, y: hero.y };
    // There it stays, out of the army, for as long as the enemy holds its town: nobody walks it back.
    run(s, 30 * SECOND, () => false, () => {
      expect(state(s)).toBe(CARE_AWAY);
      expect(care(s)!.ref).toBe(ally.id);
      expect(gap(hero, stood)).toBeLessThan(0.5);
    });
    expect(hero.stance).toBe(STANCE_DEFENSIVE);
    expect(hero.hp).toBe(maxHpOf(s, hero));
    // The enemy leaves the town, and the hero is a soldier again: think() walks it home with the idle.
    applyCommand(s, 2, { t: 'move', ids: foes.map((u) => u.id), x: s.map.starts[2].x, y: s.map.starts[2].y + 10 });
    expect(run(s, 60 * SECOND, () => state(s) === CARE_NONE)).toBe(true);
    expect(care(s)!.ref).toBe(0);
    expect(hero.stance).toBe(STANCE_AGGRESSIVE);
    expect(run(s, 90 * SECOND, () => gap(hero, home) < 14)).toBe(true);
    expect(hero.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('a hero that comes back from its fall into a town the enemy holds leaves it for the refuge', () => {
    const s = refugeGame(3);
    const ally = hallOf(s, 1);
    const foes = band(s, 2, 'militia', 12, ...spot(s, 6, -6));
    still(s, 2, foes);
    killEntity(s, heroOf(s, 0)!, -1);
    s.players[0].hero!.due = s.tick + 1;
    expect(run(s, 2 * SECOND, () => !!heroOf(s, 0))).toBe(true);
    const hero = heroOf(s, 0)!;
    expect(gap(hero, s.map.starts[0])).toBeLessThan(6);
    expect(run(s, 4 * SECOND, () => state(s) === CARE_AWAY && care(s)!.ref === ally.id)).toBe(true);
    expect(run(s, 90 * SECOND, () => !hero.order && gap(hero, ally) < 8)).toBe(true);
    expect(hero.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('a Great Hall whose own town the enemy holds is no refuge, and a town that is only raided is not left', () => {
    // The enemy stands in the ally's town as well: there is nowhere to go, and the hero does what it did
    // before there was the rule. It goes to the far side of its own hall.
    {
      const s = refugeGame(3);
      const hero = heroOf(s, 0)!;
      const home = s.map.starts[0];
      const ally = hallOf(s, 1);
      put(hero, ...spot(s, 5, 3));
      still(s, 2, band(s, 2, 'militia', 12, ...spot(s, 6, -6)));
      still(s, 3, band(s, 3, 'militia', 12, ally.x - 9, ally.y - 3));
      expect(run(s, 4 * SECOND, () => state(s) === CARE_AWAY)).toBe(true);
      expect(run(s, 30 * SECOND, () => !hero.order && state(s) === CARE_AWAY)).toBe(true);
      expect(care(s)!.ref).toBe(0);
      expect(gap(hero, home)).toBeLessThan(16);
      expect(s.rt.errors).toBe(0);
    }
    // Four scouts in the town hold nothing: a hurt hero that they come at stays in its town.
    {
      const s = refugeGame(3);
      const hero = heroOf(s, 0)!;
      const home = s.map.starts[0];
      put(hero, ...spot(s, 5, 3));
      hero.hp = Math.round(maxHpOf(s, hero) * 0.3);
      const raid = band(s, 2, 'scout', 4, ...spot(s, 6, -3));
      still(s, 2, raid);
      expect(run(s, 4 * SECOND, () => state(s) === CARE_HURT)).toBe(true);
      run(s, 20 * SECOND, () => false, () => {
        expect(care(s)!.ref).toBe(0);
        expect(gap(hero, home)).toBeLessThan(20);
      });
      expect(s.rt.errors).toBe(0);
    }
  });

  it('a bot with the second switch of the experiments thrown knows no refuge', () => {
    const s = refugeGame(3);
    const hero = heroOf(s, 0)!;
    const home = s.map.starts[0];
    step(s, []);
    ai(s).care = noRefuge();
    put(hero, ...spot(s, 5, 3));
    still(s, 2, band(s, 2, 'militia', 12, ...spot(s, 6, -6)));
    expect(run(s, 4 * SECOND, () => state(s) === CARE_AWAY)).toBe(true);
    expect(run(s, 30 * SECOND, () => !hero.order && state(s) === CARE_AWAY)).toBe(true);
    expect(care(s)!.ref).toBe(0);
    expect(care(s)!.stay).toBe(true);
    expect(gap(hero, home)).toBeLessThan(16);
    expect(s.rt.errors).toBe(0);
  });

  it('on the march the hero waits for the wave it has got ahead of', () => {
    const s = game([2, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    const wave = band(s, 0, 'militia', 8, ...spot(s, 14));
    put(hero, ...spot(s, 28));
    const mem = onAttack(s, wave, hero);
    const goal = s.map.starts[1];
    const ahead = () => gap(middle(wave), goal) - gap(hero, goal);
    expect(ahead()).toBeGreaterThan(10);

    // Sent off with the others, it stops at once: it is no part of the wave while it waits.
    expect(run(s, 6 * SECOND, () => state(s) === CARE_WAIT)).toBe(true);
    expect(run(s, 2 * SECOND, () => !hero.order)).toBe(true);
    expect(mem.waveIds.indexOf(hero.id)).toBe(-1);
    const stood = { x: hero.x, y: hero.y };
    // The wave comes up, and from then on they march together: it is never far ahead again.
    expect(run(s, 30 * SECOND, () => state(s) === CARE_NONE && mem.waveIds.indexOf(hero.id) >= 0, () => {
      if (state(s) === CARE_WAIT) expect(gap(hero, stood)).toBeLessThan(0.5);
    })).toBe(true);
    expect(ahead()).toBeLessThan(3);
    let most = 0;
    run(s, 25 * SECOND, () => false, () => { most = Math.max(most, ahead()); });
    expect(most).toBeLessThan(7);
    expect(gap(hero, stood)).toBeGreaterThan(8);
    expect(s.rt.errors).toBe(0);
  });

  it('in a fight a hero that shoots keeps behind its soldiers and shoots from there', () => {
    const s = game([2, 0], ['farshot', 'oathblade']);
    const hero = heroOf(s, 0)!;
    const mine = band(s, 0, 'militia', 8, ...spot(s, 10));
    // The hero is the faster walker, and sets out in front of them.
    put(hero, ...spot(s, 12));
    const foes = band(s, 1, 'militia', 6, ...spot(s, 27));
    onAttack(s, mine, hero);
    expect(run(s, 15 * SECOND, () => state(s) === CARE_REAR)).toBe(true);
    expect(front(s, hero, mine)).toBeGreaterThan(1);
    expect(hero.stance).toBe(STANCE_HOLD);
    // By the time the first blow falls it is behind them, and it is not the hero that the blow falls on.
    const party = new Set([hero.id, ...mine.map((u) => u.id)]);
    let firstHit = 0;
    let shots = 0;
    let most = -99;
    expect(run(s, 60 * SECOND, () => foes.every((u) => u.dead), () => {
      for (const ev of s.events) {
        if (ev.t === 'attacked' && party.has(ev.id) && firstHit === 0) firstHit = ev.id;
        if (ev.t === 'fire' && ev.type === 'farshot') shots++;
      }
      if (firstHit !== 0 && state(s) === CARE_REAR) most = Math.max(most, front(s, hero, mine));
    })).toBe(true);
    expect(firstHit).not.toBe(0);
    expect(firstHit).not.toBe(hero.id);
    expect(most).toBeLessThan(1.5);
    // It was in the fight all the same: it shot from where it stood, and nothing got at it.
    expect(shots).toBeGreaterThan(3);
    expect(hero.hp).toBe(maxHpOf(s, hero));
    // With the fight over it is a soldier of the army again, with the stance it had.
    expect(run(s, 5 * SECOND, () => state(s) === CARE_NONE && hero.stance === STANCE_AGGRESSIVE)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a hero with a blade lets its soldiers strike the first blows, and then goes in', () => {
    const s = game([2, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    const mine = band(s, 0, 'militia', 8, ...spot(s, 10));
    put(hero, ...spot(s, 12));
    const foes = band(s, 1, 'militia', 6, ...spot(s, 27));
    onAttack(s, mine, hero);
    expect(run(s, 15 * SECOND, () => state(s) === CARE_REAR)).toBe(true);
    expect(hero.stance).toBe(STANCE_DEFENSIVE);
    const party = new Set([hero.id, ...mine.map((u) => u.id)]);
    let firstHit = 0;
    let wentIn = 0;
    let struck = false;
    expect(run(s, 60 * SECOND, () => foes.every((u) => u.dead), () => {
      for (const ev of s.events) {
        if (ev.t === 'attacked' && party.has(ev.id) && firstHit === 0) firstHit = ev.id;
        if (ev.t === 'strike' && ev.type === 'oathblade') struck = true;
      }
      if (wentIn === 0 && firstHit !== 0 && state(s) === CARE_NONE) wentIn = s.tick;
    })).toBe(true);
    expect(firstHit).not.toBe(0);
    expect(firstHit).not.toBe(hero.id);
    expect(wentIn).not.toBe(0);
    expect(struck).toBe(true);
    expect(hero.dead).toBe(false);
    expect(run(s, 5 * SECOND, () => state(s) === CARE_NONE && hero.stance === STANCE_AGGRESSIVE)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a hero that is hurt at its camp leaves the party and the ring', () => {
    const s = game([2, 0], ['oathblade', 'oathblade'], true);
    const camp = s.camps.find((c) => c.home === 0)!;
    const hero = heroOf(s, 0)!;
    const st = s.map.starts[0];
    const d = gap(camp, st);
    band(s, 0, 'militia', 10, st.x + ((camp.x - st.x) / d) * 6, st.y + ((camp.y - st.y) / d) * 6);
    const party = () => ai(s).camp;
    // The bot calls its party out with the hero in it, and sends it in.
    expect(run(s, 90 * SECOND, () => !!party() && party()!.go && inCamp(camp, hero.x, hero.y))).toBe(true);
    expect(party()!.ids.indexOf(hero.id)).toBeGreaterThanOrEqual(0);
    hero.hp = Math.round(maxHpOf(s, hero) * 0.25);
    expect(run(s, 3 * SECOND, () => state(s) === CARE_HURT)).toBe(true);
    expect(party()!.ids.indexOf(hero.id)).toBe(-1);
    // Out of the ring the guards let it be, and it stands there until it has mended.
    expect(run(s, 20 * SECOND, () => !inCamp(camp, hero.x, hero.y) && !hero.order)).toBe(true);
    const low = hero.hp;
    expect(run(s, 90 * SECOND, () => state(s) === CARE_NONE)).toBe(true);
    expect(hero.hp).toBeGreaterThan(low);
    expect(hero.dead).toBe(false);
    // The others finished what the party came for.
    expect(campGuards(camp)).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('forgets a hero that falls while it is out, and has the next one as a soldier', () => {
    const s = game([2, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    put(hero, ...spot(s, 40));
    still(s, 1, band(s, 1, 'militia', 6, ...spot(s, 44)));
    hero.hp = Math.round(maxHpOf(s, hero) * 0.3);
    expect(run(s, 3 * SECOND, () => state(s) === CARE_HURT)).toBe(true);
    killEntity(s, hero, -1);
    expect(run(s, 2 * SECOND, () => state(s) === CARE_NONE)).toBe(true);
    s.players[0].hero!.due = s.tick + 1;
    expect(run(s, 2 * SECOND, () => !!heroOf(s, 0))).toBe(true);
    run(s, 2 * SECOND);
    expect(state(s)).toBe(CARE_NONE);
    expect(heroOf(s, 0)!.stance).toBe(STANCE_AGGRESSIVE);
    expect(s.rt.errors).toBe(0);
  });

  it('an Easy bot leads its hero as one more soldier, and so does a bot with the switch of the experiments thrown', () => {
    expect(caresForHero(1)).toBe(false);
    expect([2, 3, 4].every(caresForHero)).toBe(true);
    for (const level of [1, 3]) {
      const s = game([level, 0], ['oathblade', 'oathblade']);
      const hero = heroOf(s, 0)!;
      step(s, []);
      if (level === 3) ai(s).care = noCare();
      put(hero, ...spot(s, 40));
      still(s, 1, band(s, 1, 'militia', 12, ...spot(s, 44)));
      hero.hp = Math.round(maxHpOf(s, hero) * 0.3);
      let walked = false;
      run(s, 8 * SECOND, () => false, () => { if (walksOff(hero)) walked = true; });
      expect(walked, `level ${level}`).toBe(false);
      expect(hero.stance, `level ${level}`).toBe(STANCE_AGGRESSIVE);
      if (level === 1) expect(care(s)).toBeUndefined();
      else expect(care(s)).toEqual(noCare());
      expect(s.rt.errors).toBe(0);
    }
  });

  it('a regent that gives the seat back gives the hero its stance back', () => {
    const s = game([0, 0], ['oathblade', 'oathblade']);
    const hero = heroOf(s, 0)!;
    put(hero, ...spot(s, 40));
    still(s, 1, band(s, 1, 'militia', 6, ...spot(s, 44)));
    applyCommand(s, 0, { t: 'regent', level: 3 });
    hero.hp = Math.round(maxHpOf(s, hero) * 0.3);
    expect(run(s, 4 * SECOND, () => state(s) === CARE_HURT)).toBe(true);
    expect(hero.stance).toBe(STANCE_DEFENSIVE);
    applyCommand(s, 0, { t: 'regent', level: 0 });
    expect(s.players[0].aiState).toBeNull();
    expect(hero.stance).toBe(STANCE_AGGRESSIVE);
    expect(s.rt.errors).toBe(0);
  });

  it('a match goes on from a snapshot taken while a hero is out as if nothing had happened', () => {
    const a = game([3, 3], ['wayseer', 'oathblade']);
    const hero = heroOf(a, 0)!;
    put(hero, ...spot(a, 40));
    band(a, 0, 'militia', 6, ...spot(a, 38));
    band(a, 1, 'militia', 10, ...spot(a, 46));
    let b: GameState | null = null;
    const seen = new Set<number>();
    for (let i = 0; i < 60 * SECOND; i++) {
      step(a, []);
      if (b) step(b, []);
      else if (state(a) !== CARE_NONE && i > 2 * SECOND) b = deserializeState(serializeState(a));
      if (b) seen.add(state(a));
      if (b && i % 100 === 0) expect(hashState(b), `tick ${a.tick}`).toBe(hashState(a));
    }
    expect(b).not.toBeNull();
    expect(seen.size).toBeGreaterThan(1);
    expect(hashState(b!)).toBe(hashState(a));
    expect(a.rt.errors).toBe(0);
  });

  it('makes no room for a memory in a match without heroes', () => {
    const s = game([3, 3], null);
    band(s, 0, 'militia', 12, ...spot(s, 8));
    run(s, 30 * SECOND);
    expect(care(s, 0)).toBeUndefined();
    expect(care(s, 1)).toBeUndefined();
    expect(s.players[0].hero).toBeNull();
    expect(s.ents.some((e) => e.k === K_BUILDING && e.owner === 0)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });
});
