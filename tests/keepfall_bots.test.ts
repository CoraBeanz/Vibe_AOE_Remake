// The bots of Keepfall (src/sim/ai_keepfall.ts): they send what their keeps muster at an enemy fort, raze what
// they can get at, build yards inside their own fort with the villagers that brings, train the soldiers their
// keeps do not muster and the rams that bring a keep down, finish a match, give up one that is lost, and can
// take over a seat in the middle of one. The rules themselves are tested in keepfall.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { KF_FAVOURITE, KF_MIX, yardFor } from '../src/sim/ai_keepfall';
import { killEntity } from '../src/sim/combat';
import { FORT_R, fortPlan } from '../src/sim/fort';
import {
  applyCommand, BUILDINGS, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, K_BUILDING, K_UNIT, KEEPFALL_AGE, keepfallTrains,
  keepsOf, MAP_TYPES, musterFor, serializeState, spawnUnit, STANCE_HOLD, step, TICK_RATE, UNITS, WON_BY_CONQUEST,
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

const plan = (s: GameState, pid: number) => fortPlan(Math.floor(s.map.starts[pid].x), Math.floor(s.map.starts[pid].y), s.map.w, s.map.h);

/** Run until `done` or `ticks` have passed; true if `done` came first. */
function runUntil(s: GameState, ticks: number, done: () => boolean = () => false): boolean {
  for (let i = 0; i < ticks && s.winner === -1; i++) {
    step(s, []);
    if (done()) return true;
  }
  return done();
}

describe('keepfall bots', () => {
  it('a small match between bots ends by conquest, with no error', () => {
    const s = game([3, 2], [0, 1], 3, 'gloamwood');
    runUntil(s, 40 * MINUTE);
    expect(s.winner).toBeGreaterThanOrEqual(0);
    expect(s.wonBy).toBe(WON_BY_CONQUEST);
    expect(s.rt.errors).toBe(0);
  });

  it('raze what they can get at, build yards inside their fort with the villagers, and train other soldiers and rams there', () => {
    const s = game([3, 3], [0, 1], 5);
    const trained: Set<string>[] = [new Set(), new Set()];
    const razed = [0, 0];
    runUntil(s, 12 * MINUTE, () => {
      for (const ev of s.events) {
        if (ev.t === 'trained') trained[ev.owner].add(ev.type);
        else if (ev.t === 'raze') razed[ev.player]++;
      }
      return false;
    });
    // Both got at something of the other's before anybody had a ram ...
    expect(razed[0]).toBeGreaterThan(0);
    expect(razed[1]).toBeGreaterThan(0);
    // ... and whoever is ahead has villagers, yards and what comes out of them.
    const lead = s.kfRazes[0] >= s.kfRazes[1] ? 0 : 1;
    const own = musterFor(s, lead).unit;
    const yards = s.ents.filter((e) => e.k === K_BUILDING && e.owner === lead && !e.dead && BUILDINGS[e.type].trains && e.type !== 'keep');
    expect(yards.length).toBeGreaterThanOrEqual(3);
    expect(yards.some((b) => b.type === 'siegeyard')).toBe(true);
    const st = s.map.starts[lead];
    for (const b of yards) expect(Math.max(Math.abs(b.x - st.x), Math.abs(b.y - st.y)), b.type).toBeLessThan(FORT_R);
    expect(trained[lead].has('ram')).toBe(true);
    expect([...trained[lead]].filter((u) => u !== own && u !== 'ram').length).toBeGreaterThanOrEqual(2);
    // Nobody trains what the mode bars.
    for (const t of trained) for (const u of t) expect(keepfallTrains(u), u).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a Medium bot does not feed: its wave turns back from a host it cannot beat, with its soldiers alive', () => {
    // (It used to fight on to the last soldier, as it does in the standard game, and in this mode every one of
    // them is a kill toward the enemy's next age: a Medium bot lost every other duel to an Easy one that way.)
    const s = game([2, 0], [0, 1], 9);
    const f = plan(s, 1);
    // A host of lancers holds the ground before the other fort's gateway, and that seat's own soldiers hold too,
    // so that nobody comes out after the wave: what is left of it is what it kept by turning back.
    const hold: number[] = keepsOf(s, 1).map((b) => b.id);
    for (let i = 0; i < 40; i++) hold.push(spawnUnit(s, 'knight', 1, f.rallyX + (i % 8) - 3.5, f.rallyY + Math.floor(i / 8) - 2).id);
    applyCommand(s, 1, { t: 'stance', ids: hold, s: STANCE_HOLD });
    const ai = () => s.players[0].aiState as AIState | null;
    expect(runUntil(s, 4 * MINUTE, () => ai()?.attacking === true)).toBe(true);
    const wave = (ai() as AIState).waveIds.slice();
    expect(wave.length).toBeGreaterThan(20);
    expect(runUntil(s, 3 * MINUTE, () => ai()?.attacking === false)).toBe(true);
    const alive = wave.filter((id) => s.rt.byId.has(id)).length;
    expect(alive).toBeGreaterThanOrEqual(wave.length * 0.8);
    expect(s.players[1].score.kills).toBeLessThan(wave.length * 0.2);
    expect(s.rt.errors).toBe(0);
  });

  it('a bot switched on in the middle of a match takes the seat as it finds it', () => {
    const s = game([0, 0], [0, 1], 4);
    runUntil(s, 2 * MINUTE);
    const p = s.players[0];
    expect(p.aiState).toBeNull();
    p.ai = 3;
    p.aiState = null;
    runUntil(s, MINUTE);
    const ai = p.aiState as AIState | null;
    expect(ai?.kf).toBeDefined();
    // It has set the soldiers it found to work.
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
    expect(keepsOf(s, 0)).toHaveLength(0);
    expect(s.rt.errors).toBe(0);
  });
});

/** Player `pid` loses keeps (to nobody: no raze) until `n` are left. */
function leaveKeeps(s: GameState, pid: number, n: number): void {
  const ks = keepsOf(s, pid);
  for (const k of ks.slice(n)) killEntity(s, k, 0);
  expect(keepsOf(s, pid).length).toBe(n);
}

describe('keepfall bots: giving up', () => {
  // The bots give up when the enemy team has three times their team's keeps, and has had for a minute and a half.
  const LOST = 90 * TICK_RATE;

  it('a team with a third of the enemy\'s keeps resigns after a minute and a half, not sooner', () => {
    const s = game([3, 2, 3, 3], [0, 0, 1, 1], 8);
    leaveKeeps(s, 0, 1);
    leaveKeeps(s, 1, 1); // two keeps against eight
    runUntil(s, LOST - 20);
    expect(s.players.map((p) => p.defeated)).toEqual([false, false, false, false]);
    expect((s.players[0].aiState as AIState).lost).toBeGreaterThan(0);
    runUntil(s, 60);
    expect(s.players.map((p) => p.defeated)).toEqual([true, true, false, false]);
    expect(s.winner).toBe(1);
    expect(s.wonBy).toBe(WON_BY_CONQUEST);
    expect(s.rt.errors).toBe(0);
  });

  it('two keeps against five is not lost yet', () => {
    const s = game([3, 3, 3, 3], [0, 0, 1, 1], 8);
    leaveKeeps(s, 0, 1);
    leaveKeeps(s, 1, 1);
    leaveKeeps(s, 2, 1); // two against five
    runUntil(s, LOST + 60);
    expect(s.players.some((p) => p.defeated)).toBe(false);
    expect((s.players[0].aiState as AIState).lost).toBe(0);
    expect(s.winner).toBe(-1);
    expect(s.rt.errors).toBe(0);
  });

  it('Easy plays on, and so does a bot beside a person or beside a seat a regent holds for one', () => {
    const lost = (levels: number[]): GameState => {
      const s = game(levels, [0, 0, 1, 1], 8);
      leaveKeeps(s, 0, 1);
      leaveKeeps(s, 1, 1);
      return s;
    };
    const easy = lost([1, 1, 3, 3]);
    runUntil(easy, LOST + 200);
    expect(easy.players.some((p) => p.defeated)).toBe(false);

    const person = lost([0, 3, 3, 3]);
    runUntil(person, LOST + 200);
    expect(person.players.some((p) => p.defeated)).toBe(false);

    const regent = lost([0, 3, 3, 3]);
    step(regent, [{ p: 0, c: { t: 'regent', level: 3 } }]);
    expect(regent.players[0].regent).toBe(true);
    runUntil(regent, LOST + 200);
    expect(regent.players.some((p) => p.defeated)).toBe(false);
    expect(easy.rt.errors + person.rt.errors + regent.rt.errors).toBe(0);
  });
});

describe('keepfall bots: the same from either side of the map', () => {
  // Between two equal bots the one in the south of the map used to win two Keepfall duels in three, for three
  // reasons that are each a thing done the same way round for everybody instead of the same way toward the
  // middle (docs/BALANCE.md, "The outriders"). A fort is laid out toward the middle, and so is where its
  // soldiers gather.
  const d2 = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

  it('every keep sends its soldiers to the field before its gateway, where the bot gathers them, and the first soldiers of a duel stand turned by half a circle', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (const seed of [3, 30007]) {
        const s = game([3, 3], [0, 1], seed, mapType);
        const first: (Entity | null)[] = [null, null];
        const at: { x: number; y: number }[] = [];
        runUntil(s, MINUTE, () => {
          for (const e of s.ents) {
            if (e.k !== K_UNIT || e.owner < 0 || first[e.owner]) continue;
            first[e.owner] = e;
            at[e.owner] = { x: e.x, y: e.y };
          }
          return first[0] !== null && first[1] !== null;
        });
        const tag = `${mapType}, seed ${seed}`;
        for (const p of s.players) {
          const f = plan(s, p.id);
          const ai = p.aiState as AIState;
          expect(d2(ai.rallyX, ai.rallyY, f.rallyX, f.rallyY), tag).toBeLessThan(0.5);
          // The field before the gateway lies toward the middle of the map ...
          const st = s.map.starts[p.id];
          expect((f.rallyX - st.x) * (s.map.w / 2 - st.x) + (f.rallyY - st.y) * (s.map.h / 2 - st.y), tag).toBeGreaterThan(0);
          // ... and every keep sends its soldiers there.
          for (const keep of keepsOf(s, p.id)) expect(d2(keep.rx, keep.ry, f.rallyX, f.rallyY), tag).toBeLessThan(0.5);
          expect(first[p.id], tag).not.toBeNull();
        }
        // The two first soldiers stand where the other does, turned by half a circle round the middle of the map.
        const st = s.map.starts;
        expect(Math.abs((at[0].x - st[0].x) + (at[1].x - st[1].x)), tag).toBeLessThan(1.01);
        expect(Math.abs((at[0].y - st[0].y) + (at[1].y - st[1].y)), tag).toBeLessThan(1.01);
        expect(s.rt.errors, tag).toBe(0);
      }
    }
  });

  it('a regent leaves the rally points of the person whose seat it holds as they are', () => {
    const s = game([0, 0], [0, 1], 4);
    const [mine, theirs] = [keepsOf(s, 0)[0], keepsOf(s, 1)[0]];
    // The first player has sent one keep's soldiers somewhere else; the second has not.
    step(s, [{ p: 0, c: { t: 'rally', ids: [mine.id], x: mine.x - 6, y: mine.y + 1 } }]);
    const before = [mine.rx, mine.ry, theirs.rx, theirs.ry];
    expect(d2(mine.rx, mine.ry, mine.x - 6, mine.y + 1)).toBeLessThan(0.01);
    step(s, [{ p: 0, c: { t: 'regent', level: 3 } }, { p: 1, c: { t: 'regent', level: 3 } }]);
    runUntil(s, MINUTE);
    expect([mine.rx, mine.ry, theirs.rx, theirs.ry]).toEqual(before);
    expect(s.rt.errors).toBe(0);
  });
});

describe('keepfall bots: the armies', () => {
  const STYLES = ['archers', 'riders', 'infantry'];

  it('every army has shares for every age, of soldiers that a yard of the mode trains by then', () => {
    expect(KF_MIX.length).toBe(STYLES.length);
    expect(KF_FAVOURITE.length).toBe(STYLES.length);
    for (let style = 0; style < STYLES.length; style++) {
      expect(KF_MIX[style].length).toBe(4);
      expect(KF_FAVOURITE[style].length).toBe(4);
      // (Nobody is in the first age in Keepfall: the shares that count begin with the Banner Age.)
      for (let age = KEEPFALL_AGE; age < 4; age++) {
        const shares = KF_MIX[style][age];
        const tag = `${STYLES[style]}, age ${age}`;
        expect(Object.keys(shares).length, tag).toBeGreaterThan(0);
        for (const u of Object.keys(shares).concat(KF_FAVOURITE[style][age])) {
          // A kind that no yard trains by that age would be skipped without a word, and its share with it.
          const yard = yardFor(u);
          expect(yard, `${tag}: no yard trains ${u}`).not.toBe('');
          expect(BUILDINGS[yard].age, `${tag}: ${yard}`).toBeLessThanOrEqual(age);
          expect(UNITS[u].age, `${tag}: ${u}`).toBeLessThanOrEqual(age);
          expect(keepfallTrains(u), `${tag}: ${u}`).toBe(true);
          // Rams are counted apart, by KF_RAMS_TEAM and KF_RAMS_SOLO.
          expect(UNITS[u].onlyBuildings, `${tag}: ${u}`).toBeFalsy();
        }
        for (const u in shares) expect(shares[u], `${tag}: ${u}`).toBeGreaterThan(0);
      }
    }
  });

  it('every army has riders in it: outriders in the Banner Age, and lancers from the Citadel Age', () => {
    for (let style = 0; style < STYLES.length; style++) {
      expect(KF_MIX[style][1].scout, STYLES[style]).toBeGreaterThan(0);
      for (const age of [2, 3]) {
        const shares = KF_MIX[style][age];
        let sum = 0;
        for (const u in shares) sum += shares[u];
        // Two fifths of the army's value or more: lancers are what catches rams.
        expect(shares.knight / sum, `${STYLES[style]}, age ${age}`).toBeGreaterThanOrEqual(0.4);
      }
    }
  });
});
