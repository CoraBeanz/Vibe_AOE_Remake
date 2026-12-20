// The bots of Keepfall (src/sim/ai_keepfall.ts): they choose what their keeps
// muster, take waystones, bring rams to an enemy keep from the Citadel Age,
// raise a keep with the spoils, finish a match, give up one that is lost,
// and can take over a seat in the middle of one. The rules themselves are
// tested in keepfall.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { KF_FAVOURITE, KF_MIX } from '../src/sim/ai_keepfall';
import { ownStone } from '../src/sim/ai_scout';
import {
  canPlace, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, K_BUILDING, K_UNIT, KEEPFALL_AGE_KILLS,
  KEEPFALL_FIRST, MAP_TYPES, musterChoices, musterOf, refreshStats, serializeState, spawnBuilding, spawnUnit, step, TICK_RATE, UNITS, WON_BY_CONQUEST,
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
    // One Hard bot against two players who do nothing: their keeps muster and defend by themselves. That
    // is eighty swords that never leave home, and since a keep shoots a volley (keep_fire.test.ts) the bot
    // has to beat them under two keeps' arrows before its rams get through: the first keep fell in minute
    // 23 with the keep's one arrow and falls in minute 31 now, so the scene has 40 minutes.
    const s = game([3, 0, 0], [0, 1, 1], 9);
    let firstRam = -1;
    let citadel = -1;
    let razedAt = -1;
    const done = runUntil(s, 40 * MINUTE, () => {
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

describe('keepfall bots: the same from either side of the map', () => {
  // Between two equal bots the one in the south of the map used to win two Keepfall duels in three, for three
  // reasons that are each a thing done the same way round for everybody instead of the same way toward the
  // middle (docs/BALANCE.md, "The outriders"). These hold the three.
  const d2 = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

  it('a bot sends what its keeps muster to its rally point, so a soldier steps out on the side of the keep that faces the middle', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (const seed of [3, 30007]) {
        const s = game([3, 3], [0, 1], seed, mapType);
        const first: (Entity | null)[] = [null, null];
        const at: { x: number; y: number }[] = [];
        runUntil(s, MINUTE, () => {
          for (const e of s.ents) {
            if (e.k !== K_UNIT || e.type === 'scout' || e.owner < 0 || first[e.owner]) continue;
            first[e.owner] = e;
            at[e.owner] = { x: e.x, y: e.y };
          }
          return first[0] !== null && first[1] !== null;
        });
        const tag = `${mapType}, seed ${seed}`;
        for (const p of s.players) {
          const keep = keeps(s, p.id)[0];
          const ai = p.aiState as AIState;
          // The keep's rally point is the bot's ...
          expect(keep.rx, tag).toBeGreaterThanOrEqual(0);
          expect(d2(keep.rx, keep.ry, ai.rallyX, ai.rallyY), tag).toBeLessThan(0.5);
          // ... which lies toward the middle of the map, and that is the side the first soldier stepped out on.
          expect(first[p.id], tag).not.toBeNull();
          const mx = s.map.w / 2 - keep.x;
          const my = s.map.h / 2 - keep.y;
          expect((at[p.id].x - keep.x) * mx + (at[p.id].y - keep.y) * my, `${tag}, player ${p.id}`).toBeGreaterThan(0);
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
    const [mine, theirs] = [keeps(s, 0)[0], keeps(s, 1)[0]];
    // The first player has sent their keep's soldiers somewhere; the second has not.
    step(s, [{ p: 0, c: { t: 'rally', ids: [mine.id], x: mine.x - 6, y: mine.y + 1 } }]);
    const before = [mine.rx, mine.ry, theirs.rx, theirs.ry];
    expect(mine.rx).toBeGreaterThanOrEqual(0);
    expect(theirs.rx).toBe(-1);
    step(s, [{ p: 0, c: { t: 'regent', level: 3 } }, { p: 1, c: { t: 'regent', level: 3 } }]);
    runUntil(s, MINUTE);
    expect(s.players[0].regent && s.players[1].regent).toBe(true);
    expect((s.players[0].aiState as AIState | null)?.kf).toBeDefined();
    expect([mine.rx, mine.ry, theirs.rx, theirs.ry]).toEqual(before);
    expect(s.rt.errors).toBe(0);
  });

  it('an army that goes for a waystone gathers beside it on the side of its own home', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      const s = game([3, 3], [0, 1], 30011, mapType);
      const seen = [0, 0];
      runUntil(s, 5 * MINUTE, () => {
        if (s.tick % 20 !== 0) return false;
        for (const p of s.players) {
          const kf = (p.aiState as AIState | null)?.kf;
          if (!kf || kf.ws === 0 || kf.px < 0) continue;
          const stone = s.rt.byId.get(kf.ws)!;
          const home = keeps(s, p.id)[0];
          seen[p.id]++;
          // Within the reach a waystone is taken from, and nearer home than the stone is by all of that.
          const out = d2(kf.px, kf.py, stone.x, stone.y);
          expect(out, `${mapType}, player ${p.id}`).toBeGreaterThan(1.5);
          expect(out, `${mapType}, player ${p.id}`).toBeLessThan(3);
          expect(d2(kf.px, kf.py, home.x, home.y), `${mapType}, player ${p.id}`).toBeCloseTo(d2(stone.x, stone.y, home.x, home.y) - out, 6);
        }
        return false;
      });
      expect(seen[0], mapType).toBeGreaterThan(0);
      expect(seen[1], mapType).toBeGreaterThan(0);
      expect(s.rt.errors, mapType).toBe(0);
    }
  });

  it('in a duel each bot\'s outrider takes the waystone that is its own, and neither goes for the other', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      const s = game([3, 3], [0, 1], 30013, mapType);
      const riders = s.players.map((p) => s.ents.find((e) => e.k === K_UNIT && e.owner === p.id && e.type === 'scout')!);
      const own = s.players.map((p) => ownStone(s, p.id)!);
      expect(own[0].id).not.toBe(own[1].id);
      let fought = false;
      let both = -1;
      runUntil(s, 2 * MINUTE, () => {
        for (const r of riders) if (!r.dead && r.order && r.order.t === 'attack') fought = true;
        if (both < 0 && own[0].owner === 0 && own[1].owner === 1) both = s.tick;
        return false;
      });
      expect(both, mapType).toBeGreaterThan(0);
      expect(fought, mapType).toBe(false);
      expect(s.rt.errors, mapType).toBe(0);
    }
  });
});

// The three armies of Keepfall's bots (KF_MIX). The archers' army and the infantry army used to have no
// outriders in the Banner Age and few lancers after it, and lost two team games in three to the riders' army:
// the first keep to fall decides a match, a keep falls to rams, and it is lancers that catch rams
// (docs/BALANCE.md, "Keepfall's factions and armies").
describe('keepfall bots: the armies', () => {
  const STYLES = ['archers', 'riders', 'infantry'];

  /** A duel between two Hard bots that both favour the army `style`. */
  function pinned(style: number, seed: number): GameState {
    const s = game([3, 3], [0, 1], seed);
    step(s, []);
    for (const p of s.players) (p.aiState as AIState).style = style;
    return s;
  }

  it('every army has shares for every age, of soldiers a keep musters by then, and opens as swords', () => {
    expect(KF_MIX.length).toBe(STYLES.length);
    expect(KF_FAVOURITE.length).toBe(STYLES.length);
    const s = game([3, 3], [0, 1]);
    for (let style = 0; style < STYLES.length; style++) {
      expect(KF_MIX[style].length).toBe(4);
      expect(KF_FAVOURITE[style].length).toBe(4);
      for (let age = 0; age < 4; age++) {
        s.players[0].age = age;
        const can = musterChoices(s, 0);
        const shares = KF_MIX[style][age];
        expect(Object.keys(shares).length, `${STYLES[style]}, age ${age}`).toBeGreaterThan(0);
        for (const u in shares) {
          // A kind the age does not allow would be skipped without a word, and its share with it.
          expect(can, `${STYLES[style]}, age ${age}: a keep does not muster ${u} yet`).toContain(u);
          expect(shares[u], `${STYLES[style]}, age ${age}: ${u}`).toBeGreaterThan(0);
          // Rams are counted apart, by KF_RAMS_TEAM and KF_RAMS_SOLO.
          expect(UNITS[u].onlyBuildings, `${STYLES[style]}, age ${age}: ${u}`).toBeFalsy();
        }
        expect(can, `${STYLES[style]}, age ${age}: Easy's favourite`).toContain(KF_FAVOURITE[style][age]);
      }
      expect(KF_MIX[style][0]).toEqual({ [KEEPFALL_FIRST]: 1 });
    }
  });

  it('every army has riders in it: outriders in the Banner Age, and lancers from the Citadel Age', () => {
    for (let style = 0; style < STYLES.length; style++) {
      expect(KF_MIX[style][1].scout, STYLES[style]).toBeGreaterThan(0);
      for (const age of [2, 3]) {
        const shares = KF_MIX[style][age];
        let sum = 0;
        for (const u in shares) sum += shares[u];
        // Two fifths of the army's value or more: with a sixth, the infantry army lost its rams to the riders' lancers.
        expect(shares.knight / sum, `${STYLES[style]}, age ${age}`).toBeGreaterThanOrEqual(0.4);
      }
    }
  });

  it('a bot of each army musters the riders its shares name', () => {
    const trainedBy = (g: GameState, pid: number, into: Set<string>): void => {
      for (const ev of g.events) if (ev.t === 'trained' && ev.owner === pid) into.add(ev.type);
    };
    for (let style = 0; style < STYLES.length; style++) {
      // The Banner Age comes with the clock at minute five at the latest, and outriders with it.
      const s = pinned(style, 21 + style);
      const early = new Set<string>();
      runUntil(s, 8 * MINUTE, () => {
        trainedBy(s, 0, early);
        return early.has('scout');
      });
      expect(early.has('scout'), `${STYLES[style]}: outriders in the Banner Age`).toBe(true);
      expect(s.rt.errors, STYLES[style]).toBe(0);

      // A match taken up in the Citadel Age: the keep musters its rams, then the army, and lancers are in it.
      const c = pinned(style, 31 + style);
      for (const p of c.players) {
        p.age = 2;
        refreshStats(c, p.id);
      }
      const late = new Set<string>();
      runUntil(c, 6 * MINUTE, () => {
        trainedBy(c, 0, late);
        return late.has('knight');
      });
      expect(late.has('knight'), `${STYLES[style]}: lancers in the Citadel Age`).toBe(true);
      expect(late.has('ram'), `${STYLES[style]}: rams before them`).toBe(true);
      expect(c.rt.errors, STYLES[style]).toBe(0);
    }
  });
});
