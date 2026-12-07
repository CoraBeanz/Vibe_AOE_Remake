// The bots of Keepfall (src/sim/ai_keepfall.ts): they choose what their keeps
// muster, take waystones, bring rams to an enemy keep from the Citadel Age,
// raise a keep with the spoils, finish a match, give up one that is lost,
// and can take over a seat in the middle of one. The rules themselves are
// tested in keepfall.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import {
  canPlace, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, K_BUILDING, K_UNIT, KEEPFALL_AGE_KILLS,
  KEEPFALL_FIRST, musterOf, serializeState, spawnBuilding, spawnUnit, step, TICK_RATE, UNITS, WON_BY_CONQUEST,
} from '../src/sim';

const MINUTE = 60 * TICK_RATE;

/** A Keepfall match: one entry of `levels` per player (0 = an idle human), on the teams given. */
function game(levels: number[], teams: number[], seed = 5, mapType = 'steppe', mode = 'keepfall'): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = mapType;
  cfg.mode = mode;
  cfg.players = levels.map((ai, i) => ({ name: `P${i + 1}`, team: teams[i], color: i, faction: 'valemark', ai }));
  return createGame(cfg);
}

const keeps = (s: GameState, pid: number): Entity[] => s.ents.filter((e) => e.k === K_BUILDING && e.type === 'keep' && e.owner === pid && !e.dead);

/** Run until `done` or `ticks` have passed; true if `done` came first. */
function runUntil(s: GameState, ticks: number, done: () => boolean = () => false): boolean {
  for (let i = 0; i < ticks && s.winner === -1; i++) {
    step(s, []);
    if (done()) return true;
  }
  return done();
}

describe('keepfall bots', () => {
  it('change what their keeps muster as the ages come, and take waystones', () => {
    const s = game([3, 3], [0, 1]);
    const kinds = new Set<string>();
    let stones = 0;
    runUntil(s, 7 * MINUTE, () => {
      if (s.tick % 100 === 0) {
        for (const b of keeps(s, 0).concat(keeps(s, 1))) kinds.add(musterOf(b));
        stones = s.ents.filter((e) => e.type === 'waystone' && e.owner >= 0).length;
      }
      return false;
    });
    // Militia while nothing else is allowed, then a mix of the Banner Age's soldiers.
    expect(kinds.has(KEEPFALL_FIRST)).toBe(true);
    expect(kinds.size).toBeGreaterThanOrEqual(3);
    expect(stones).toBeGreaterThanOrEqual(2);
    expect(s.rt.errors).toBe(0);
  });

  it('bring rams from the Citadel Age to an enemy keep, raze it and raise a keep with the spoils', () => {
    // One Hard bot against two players who do nothing: their keeps muster and defend by themselves.
    const s = game([3, 0, 0], [0, 1, 1], 9);
    let firstRam = -1;
    let citadel = -1;
    let razedAt = -1;
    const done = runUntil(s, 30 * MINUTE, () => {
      for (const ev of s.events) {
        if (ev.t === 'age' && ev.owner === 0 && ev.age === 2) citadel = s.tick;
        if (ev.t === 'trained' && ev.owner === 0 && ev.type === 'ram' && firstRam < 0) firstRam = s.tick;
        if (ev.t === 'spoils' && ev.player === 0 && razedAt < 0) razedAt = s.tick;
      }
      return razedAt >= 0 && keeps(s, 0).length >= 2;
    });
    expect(citadel).toBeGreaterThan(0);
    expect(firstRam).toBeGreaterThanOrEqual(citadel);
    expect(razedAt).toBeGreaterThan(0);
    // The spoils went into a keep at once, beside the first one (in reach of its cover), not across the map.
    expect(done).toBe(true);
    const [a, b] = keeps(s, 0);
    expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBeLessThan(30);
    expect(s.tick - razedAt).toBeLessThan(TICK_RATE * 2);
    expect(s.rt.errors).toBe(0);
  });

  it('a small match between bots ends by conquest, with no error', () => {
    const s = game([3, 2], [0, 1], 3, 'gloamwood');
    runUntil(s, 40 * MINUTE);
    expect(s.winner).toBeGreaterThanOrEqual(0);
    expect(s.wonBy).toBe(WON_BY_CONQUEST);
    expect(s.rt.errors).toBe(0);
  });

  it('a full army that nobody fights makes room for its rams instead of waiting for ever', () => {
    // A Hard bot in the Citadel Age with a house full of militia, and an enemy who never comes.
    const s = game([3, 0], [0, 1], 4);
    const p = s.players[0];
    p.score.kills = KEEPFALL_AGE_KILLS[1];
    runUntil(s, 5);
    expect(p.age).toBe(2);
    const k = keeps(s, 0)[0];
    for (let i = 0; p.pop < p.popCap; i++) spawnUnit(s, 'militia', 0, k.x - 6 + (i % 12), k.y + 5 + Math.floor(i / 12));
    expect(p.pop).toBe(p.popCap);
    const rams = () => s.ents.filter((e) => e.k === K_UNIT && e.owner === 0 && e.type === 'ram' && !e.dead).length;
    const disbanded: string[] = [];
    const got = runUntil(s, MINUTE, () => {
      for (const ev of s.events) if (ev.t === 'death' && ev.owner === 0 && ev.k === K_UNIT && ev.by < 0) disbanded.push(ev.type);
      return rams() >= 1;
    });
    // The keep's first ram is out within the minute, though nobody fell in a fight: two militia made room for it.
    expect(got).toBe(true);
    expect(s.players[1].score.kills).toBe(0);
    expect(disbanded).toEqual(new Array(UNITS.ram.pop).fill('militia'));
    expect(p.pop).toBe(p.popCap);
    expect(s.rt.errors).toBe(0);
  });

  it('from Medium up a bot goes to an ally whose keep is under a real attack; Easy stays at home', () => {
    /** A bot of `level` with a dozen soldiers, an ally who does nothing, and a dozen enemies at the ally's keep. */
    const helpers = (level: number): number => {
      const s = game([level, 0, 0], [0, 0, 1], 4);
      const mine = keeps(s, 0)[0];
      const ally = keeps(s, 1)[0];
      for (let i = 0; i < 12; i++) spawnUnit(s, 'militia', 0, mine.x - 3 + (i % 6), mine.y + 4 + Math.floor(i / 6));
      for (let i = 0; i < 12; i++) spawnUnit(s, 'militia', 2, ally.x - 3 + (i % 6), ally.y + 5 + Math.floor(i / 6));
      let most = 0;
      runUntil(s, 20 * TICK_RATE, () => {
        // Soldiers of the bot on their way to the fight at the ally's keep, or already in it.
        const going = s.ents.filter((u) => {
          if (u.k !== K_UNIT || u.owner !== 0 || u.dead || u.type !== 'militia') return false;
          const o = u.order;
          const near = (x: number, y: number) => Math.abs(x - ally.x) + Math.abs(y - ally.y) < 24;
          return near(u.x, u.y) || (!!o && o.t === 'move' && near(o.x, o.y));
        }).length;
        most = Math.max(most, going);
        return false;
      });
      expect(s.rt.errors).toBe(0);
      return most;
    };
    expect(helpers(2)).toBeGreaterThanOrEqual(10);
    expect(helpers(3)).toBeGreaterThanOrEqual(10);
    expect(helpers(1)).toBe(0);
  });

  it('a bot switched on in the middle of a match takes the seat as it finds it', () => {
    const s = game([0, 0], [0, 1], 4);
    runUntil(s, 6 * MINUTE);
    const p = s.players[0];
    const before = keeps(s, 0).map(musterOf).join();
    expect(before).toBe(KEEPFALL_FIRST); // nobody chose anything yet
    p.ai = 3;
    p.aiState = null;
    runUntil(s, MINUTE);
    const ai = p.aiState as AIState | null;
    expect(ai?.kf).toBeDefined();
    // It chose what its keep musters for the Banner Age, and set its soldiers to work.
    expect(keeps(s, 0).map(musterOf).join()).not.toBe(before);
    const busy = s.ents.filter((e) => e.k === K_UNIT && e.owner === 0 && e.order);
    expect(busy.length + s.players[0].score.kills).toBeGreaterThan(0);
    expect(s.rt.errors).toBe(0);
  });

  it('the same match plays out the same twice, and from a snapshot taken in the middle', () => {
    const play = (): GameState => {
      const s = game([3, 2, 4, 1], [0, 0, 1, 1], 6, 'marchwood');
      runUntil(s, 6 * MINUTE);
      return s;
    };
    const a = play();
    const b = play();
    expect(hashState(a)).toBe(hashState(b));
    const c = deserializeState(serializeState(a));
    runUntil(a, 2 * MINUTE);
    runUntil(c, 2 * MINUTE);
    expect(hashState(c)).toBe(hashState(a));
    expect(a.rt.errors).toBe(0);
  });

  it('a standard match never runs the Keepfall brain', () => {
    const s = game([3, 3], [0, 1], 5, 'steppe', 'standard');
    runUntil(s, 2 * MINUTE);
    for (const p of s.players) expect((p.aiState as AIState | null)?.kf).toBeUndefined();
    expect(keeps(s, 0)).toHaveLength(0);
    expect(s.rt.errors).toBe(0);
  });
});

/** Finished keeps for player `pid`, placed around their first one, until they have `n`. */
function giveKeeps(s: GameState, pid: number, n: number): void {
  const k = keeps(s, pid)[0];
  for (let d = 7; d < 60 && keeps(s, pid).length < n; d++) {
    for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
      if (keeps(s, pid).length < n && canPlace(s, 'keep', k.tx + dx, k.ty + dy)) spawnBuilding(s, 'keep', pid, k.tx + dx, k.ty + dy, true);
    }
  }
  expect(keeps(s, pid).length).toBe(n);
}

describe('keepfall bots: giving up', () => {
  // The bots give up when the enemy team has three times their team's keeps, and has had for a minute and a half.
  const LOST = 90 * TICK_RATE;

  it('a team with a third of the enemy\'s keeps resigns after a minute and a half, not sooner', () => {
    const s = game([3, 2, 3, 3], [0, 0, 1, 1], 8);
    giveKeeps(s, 2, 5); // six keeps against two
    runUntil(s, LOST - 20);
    expect(s.players.map((p) => p.defeated)).toEqual([false, false, false, false]);
    expect((s.players[0].aiState as AIState).lost).toBeGreaterThan(0);
    runUntil(s, 60);
    expect(s.players.map((p) => p.defeated)).toEqual([true, true, false, false]);
    expect(s.winner).toBe(1);
    expect(s.wonBy).toBe(WON_BY_CONQUEST);
    expect(s.rt.errors).toBe(0);
  });

  it('five keeps against two is not lost yet, and the count starts again when the keeps come back', () => {
    const s = game([3, 3, 3, 3], [0, 0, 1, 1], 8);
    giveKeeps(s, 2, 4); // five against two
    runUntil(s, LOST + 60);
    expect(s.players.some((p) => p.defeated)).toBe(false);
    expect((s.players[0].aiState as AIState).lost).toBe(0);
    giveKeeps(s, 2, 5); // six against two: lost ...
    runUntil(s, LOST / 2);
    expect((s.players[0].aiState as AIState).lost).toBeGreaterThan(0);
    giveKeeps(s, 0, 2); // ... until six against three
    runUntil(s, LOST);
    expect((s.players[0].aiState as AIState).lost).toBe(0);
    expect(s.players.some((p) => p.defeated)).toBe(false);
    expect(s.winner).toBe(-1);
    expect(s.rt.errors).toBe(0);
  });

  it('Easy plays on, and so does a bot beside a person or beside a seat a regent holds for one', () => {
    const easy = game([1, 1, 3, 3], [0, 0, 1, 1], 8);
    giveKeeps(easy, 2, 5);
    runUntil(easy, LOST + 200);
    expect(easy.players.some((p) => p.defeated)).toBe(false);

    const person = game([0, 3, 3, 3], [0, 0, 1, 1], 8);
    giveKeeps(person, 2, 5);
    runUntil(person, LOST + 200);
    expect(person.players.some((p) => p.defeated)).toBe(false);

    const regent = game([0, 3, 3, 3], [0, 0, 1, 1], 8);
    giveKeeps(regent, 2, 5);
    step(regent, [{ p: 0, c: { t: 'regent', level: 3 } }]);
    expect(regent.players[0].regent).toBe(true);
    runUntil(regent, LOST + 200);
    expect(regent.players.some((p) => p.defeated)).toBe(false);
    expect(easy.rt.errors + person.rt.errors + regent.rt.errors).toBe(0);
  });
});
