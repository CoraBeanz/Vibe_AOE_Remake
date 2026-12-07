// The bots of Keepfall (src/sim/ai_keepfall.ts): they choose what their keeps
// muster, take waystones, bring rams to an enemy keep from the Citadel Age,
// raise a keep with the spoils, finish a match, and can take over a seat in
// the middle of one. The rules themselves are tested in keepfall.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import {
  createGame, defaultConfig, deserializeState, Entity, GameState, hashState, K_BUILDING, K_UNIT, KEEPFALL_FIRST,
  musterOf, serializeState, step, TICK_RATE, WON_BY_CONQUEST,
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
