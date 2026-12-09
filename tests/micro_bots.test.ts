// The hit and run of a Brutal bot (src/sim/ai.ts: kiteRanged(), Level.micro, Level.handful). An archer or
// a skirmisher that has just shot steps away from a blade that is closing in and turns back when its next
// shot is due. A shooter is as fast as a soldier on foot, so one that does this is never caught: archers
// beat swords of the same cost with every archer left, and skirmishers beat the swords and spears they
// otherwise lose to. A Brutal bot did it with every shooter it had, forty at a time, and between such
// bots an army was worth the shooters in it: the infantry army won one game in four against the archers'
// (docs/BALANCE.md, "The armies between Brutal bots"). Now a bot steps back only while it has a handful
// of shooters, as a player does with a group of archers, and a longer line stands and shoots.

import { describe, expect, it } from 'vitest';
import { AIState, kiteRanged, LEVELS, shooters } from '../src/sim/ai';
import { killEntity } from '../src/sim/combat';
import {
  blockedAt, createGame, defaultConfig, Entity, GameState, hashState, spawnUnit, step, TICK_RATE, UNITS,
} from '../src/sim';

const SECOND = TICK_RATE;
const HANDFUL = LEVELS[4]!.handful;
const EVERY = LEVELS[4]!.micro;

/** A duel on open ground: `levels[i]` is the bot level of seat i (0 = a seat that does nothing unless the test does). */
function match(levels: number[], heroes = false): GameState {
  const cfg = defaultConfig();
  cfg.seed = 7;
  cfg.mapType = 'steppe';
  cfg.heroes = heroes;
  cfg.players = levels.map((ai, i) => ({ name: `P${i + 1}`, team: i, color: i, faction: 'solari', ai }));
  return createGame(cfg);
}

const FIELD_W = 26;
const FIELD_H = 12;

/**
 * A stretch of open ground, 26 tiles by 12, away from both starts: a field for a fight. The point returned is
 * where the shooters stand, with the blades six tiles east of them and the length of the field behind them
 * to step back into.
 */
function field(s: GameState): { x: number; y: number } {
  const { w, h, starts } = s.map;
  for (let y = 2; y + FIELD_H < h - 2; y++) {
    for (let x = 2; x + FIELD_W < w - 2; x++) {
      const cx = x + FIELD_W / 2;
      const cy = y + FIELD_H / 2;
      if (starts.some((st) => Math.sqrt((st.x - cx) * (st.x - cx) + (st.y - cy) * (st.y - cy)) < 22)) continue;
      let free = true;
      for (let j = 0; j < FIELD_H && free; j++) for (let i = 0; i < FIELD_W && free; i++) if (blockedAt(s, x + i + 0.5, y + j + 0.5)) free = false;
      if (free) return { x: x + FIELD_W - 10, y: cy };
    }
  }
  throw new Error('no open ground on this map');
}

/** `n` soldiers of a kind in ranks of six around (x, y). */
function ranks(s: GameState, type: string, owner: number, n: number, x: number, y: number): Entity[] {
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) out.push(spawnUnit(s, type, owner, x + Math.floor(i / 6) * 0.8, y + ((i % 6) - 2.5) * 0.8));
  return out;
}

const alive = (l: Entity[]): number => l.filter((u) => !u.dead).length;
/** Is the unit on a step away: a plain walk, the order kiteRanged() gives (a march is an attack-move)? */
const stepping = (u: Entity): boolean => !u.dead && u.order !== null && u.order.t === 'move' && !u.order.am;

/**
 * A fight on open ground between two seats that nobody plays: seat 0's shooters, with the hit and run of a
 * bot that steps back with at most `handful` of them (0 = however many; STAND = they stand and shoot, as
 * anybody's do who is not led by hand), against seat 1's blades, which are sent at them. Played until one
 * side is gone or `seconds` are over.
 */
const STAND = -1;
function fight(shooter: string, n: number, blade: string, m: number, handful: number, seconds = 120): {
  shooters: Entity[]; blades: Entity[]; stepped: number; most: number;
} {
  const s = match([0, 0]);
  const f = field(s);
  const mine = ranks(s, shooter, 0, n, f.x, f.y);
  const theirs = ranks(s, blade, 1, m, f.x + 6, f.y);
  let kite: number[] = [];
  let stepped = 0;
  let most = 0;
  for (let t = 0; t < seconds * SECOND && alive(mine) > 0 && alive(theirs) > 0; t++) {
    const cmds = t === 0 ? [{ p: 1, c: { t: 'move' as const, ids: theirs.map((u) => u.id), x: f.x, y: f.y, am: true } }] : [];
    step(s, cmds);
    if (handful !== STAND && s.tick % EVERY === 0) {
      kite = kiteRanged(s, 0, kite, handful);
      stepped += kite.length;
      most = Math.max(most, kite.length);
    }
  }
  expect(s.rt.errors).toBe(0);
  return { shooters: mine, blades: theirs, stepped, most };
}

describe('hit and run: the levels', () => {
  it('only Brutal steps back, and only with a handful', () => {
    for (let lv = 1; lv <= 3; lv++) expect(LEVELS[lv]!.micro, `level ${lv}`).toBe(0);
    expect(EVERY).toBeGreaterThan(0);
    // A handful is a group a player would lead by hand, not a line.
    expect(HANDFUL).toBeGreaterThanOrEqual(6);
    expect(HANDFUL).toBeLessThanOrEqual(20);
  });

  it('counts archers and skirmishers, and no engine, villager or hero', () => {
    const s = match([0, 0], true);
    const f = field(s);
    expect(shooters(s, 0)).toBe(0);
    for (const type of ['archer', 'archer', 'skirmisher']) spawnUnit(s, type, 0, f.x, f.y);
    for (const type of ['catapult', 'militia', 'knight', 'villager', 'farshot']) spawnUnit(s, type, 0, f.x + 2, f.y);
    const theirs = spawnUnit(s, 'archer', 1, f.x + 4, f.y);
    // (The hero named is one that shoots, and so is the engine.)
    expect(UNITS.farshot.range).toBeGreaterThan(0);
    expect(UNITS.catapult.range).toBeGreaterThan(0);
    expect(shooters(s, 0)).toBe(3);
    expect(shooters(s, 1)).toBe(1);
    // One that has fallen is no longer one of the line.
    killEntity(s, theirs, 0);
    expect(shooters(s, 1)).toBe(0);
  });
});

describe('hit and run: a handful steps back', () => {
  it('and a soldier on foot never catches it: archers beat as many swords with every archer left', () => {
    const r = fight('archer', 8, 'militia', 8, HANDFUL);
    expect(r.stepped).toBeGreaterThan(0);
    expect(alive(r.blades)).toBe(0);
    expect(alive(r.shooters)).toBe(8);
  });

  it('skirmishers beat the spearmen they lose to standing', () => {
    // (Ten skirmishers and twelve spearmen cost about the same.)
    const standing = fight('skirmisher', 10, 'spearman', 12, STAND);
    expect(alive(standing.shooters)).toBe(0);
    expect(alive(standing.blades)).toBeGreaterThan(0);
    const stepping = fight('skirmisher', 10, 'spearman', 12, HANDFUL);
    expect(stepping.stepped).toBeGreaterThan(0);
    expect(alive(stepping.blades)).toBe(0);
    expect(alive(stepping.shooters)).toBeGreaterThan(5);
  });

  it('a rider catches it all the same', () => {
    const r = fight('archer', 8, 'knight', 4, HANDFUL);
    expect(r.stepped).toBeGreaterThan(0);
    expect(alive(r.shooters)).toBe(0);
    expect(alive(r.blades)).toBeGreaterThan(0);
  });
});

describe('hit and run: a line stands and shoots', () => {
  it('nobody steps back while there are more shooters than a handful, and the blades get their blows in', () => {
    const n = HANDFUL + 6;
    const line = fight('archer', n, 'militia', n, HANDFUL);
    expect(line.stepped).toBe(0);
    expect(alive(line.blades)).toBe(0);
    expect(alive(line.shooters)).toBeLessThan(n);
    // (The same line with no limit, as every Brutal bot's was: all of it steps back, and nobody is caught.)
    const all = fight('archer', n, 'militia', n, 0);
    expect(all.most).toBeGreaterThan(HANDFUL);
    expect(alive(all.shooters)).toBe(n);
  });

  it('a line that is worn down to a handful steps back with what is left', () => {
    const s = match([0, 0]);
    const f = field(s);
    const mine = ranks(s, 'archer', 0, HANDFUL + 1, f.x, f.y);
    const theirs = ranks(s, 'militia', 1, 30, f.x + 6, f.y);
    let kite: number[] = [];
    let before = 0;
    let after = 0;
    for (let t = 0; t < 60 * SECOND && alive(mine) > 0 && alive(theirs) > 0; t++) {
      step(s, t === 0 ? [{ p: 1, c: { t: 'move', ids: theirs.map((u) => u.id), x: f.x, y: f.y, am: true } }] : []);
      if (s.tick % EVERY !== 0) continue;
      const many = alive(mine) > HANDFUL;
      kite = kiteRanged(s, 0, kite, HANDFUL);
      if (many) before += kite.length;
      else after += kite.length;
    }
    expect(s.rt.errors).toBe(0);
    expect(before).toBe(0);
    expect(after).toBeGreaterThan(0);
  });

  it('a shooter that is on its step when the line grows past a handful is still turned back to shoot', () => {
    const s = match([0, 0]);
    const f = field(s);
    const mine = ranks(s, 'archer', 0, 6, f.x, f.y);
    const theirs = ranks(s, 'militia', 1, 12, f.x + 6, f.y);
    let kite: number[] = [];
    let grown = -1;
    for (let t = 0; t < 40 * SECOND; t++) {
      step(s, t === 0 ? [{ p: 1, c: { t: 'move', ids: theirs.map((u) => u.id), x: f.x, y: f.y, am: true } }] : []);
      if (s.tick % EVERY === 0) kite = kiteRanged(s, 0, kite, HANDFUL);
      if (grown < 0 && kite.length >= 2) {
        // Reinforcements come up behind the six: now the seat has more shooters than a handful, and will
        // have for as long as this test looks.
        ranks(s, 'archer', 0, HANDFUL + 6, f.x - 8, f.y);
        grown = s.tick;
        expect(shooters(s, 0)).toBeGreaterThan(HANDFUL);
      }
      if (grown >= 0 && s.tick > grown) {
        // Nobody sets out on a new step ...
        expect(kite.length).toBeLessThanOrEqual(6);
        // ... and three seconds on (a reload and a half) nobody is left walking away: each was turned back
        // when its shot was due, or had arrived and stood.
        if (s.tick >= grown + 3 * SECOND) {
          expect(kite.length).toBe(0);
          for (const u of mine) expect(stepping(u), `archer ${u.id} at tick ${s.tick}`).toBe(false);
        }
      }
      if (grown >= 0 && s.tick >= grown + 6 * SECOND) break;
    }
    expect(grown).toBeGreaterThan(0);
    expect(s.rt.errors).toBe(0);
  });

  it('a hero that shoots still steps back behind a line that stands: it is one unit, however long the line', () => {
    const s = match([0, 0], true);
    const f = field(s);
    const n = HANDFUL + 6;
    const mine = ranks(s, 'archer', 0, n, f.x, f.y);
    const hero = spawnUnit(s, 'farshot', 0, f.x - 1.5, f.y);
    const theirs = ranks(s, 'militia', 1, n, f.x + 6, f.y);
    let kite: number[] = [];
    let heroSteps = 0;
    let others = 0;
    for (let t = 0; t < 60 * SECOND && alive(theirs) > 0 && !hero.dead; t++) {
      step(s, t === 0 ? [{ p: 1, c: { t: 'move', ids: theirs.map((u) => u.id), x: f.x, y: f.y, am: true } }] : []);
      if (s.tick % EVERY !== 0) continue;
      const many = alive(mine) > HANDFUL;
      kite = kiteRanged(s, 0, kite, HANDFUL);
      if (!many) break; // worn down to a handful: from here the archers step back too
      for (const id of kite) {
        if (id === hero.id) heroSteps++;
        else others++;
      }
    }
    expect(s.rt.errors).toBe(0);
    expect(heroSteps).toBeGreaterThan(0);
    expect(others).toBe(0);
  });
});

describe('hit and run: in a match', () => {
  /** A bot of that level at home with `n` archers beside its hall, and as many swords of the other seat sent at them. */
  const raid = (level: number, n: number): { most: number } => {
    const s = match([level, 0]);
    const home = s.map.starts[0];
    const there = s.map.starts[1];
    // Toward the other seat's start, clear of the town.
    const dx = there.x - home.x;
    const dy = there.y - home.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    const at = (k: number) => ({ x: home.x + (dx / d) * k, y: home.y + (dy / d) * k });
    const a = at(9);
    const b = at(19);
    const mine = ranks(s, 'archer', 0, n, a.x, a.y);
    const theirs = ranks(s, 'militia', 1, n, b.x, b.y);
    let most = 0;
    for (let t = 0; t < 45 * SECOND && alive(theirs) > 0 && alive(mine) > 0; t++) {
      step(s, t === 0 ? [{ p: 1, c: { t: 'move', ids: theirs.map((u) => u.id), x: a.x, y: a.y, am: true } }] : []);
      const ai = s.players[0].aiState as AIState | null;
      if (ai) most = Math.max(most, ai.kite.length);
    }
    expect(s.rt.errors).toBe(0);
    return { most };
  };

  it('a Brutal bot steps back with a handful of archers', () => {
    const r = raid(4, 6);
    expect(r.most).toBeGreaterThan(0);
  });

  it('and lets a line of them stand', () => {
    const r = raid(4, HANDFUL + 8);
    expect(r.most).toBe(0);
  });

  it('a Hard bot never does', () => {
    const r = raid(3, 6);
    expect(r.most).toBe(0);
  });

  it('a match without a Brutal bot is the match it was', () => {
    // (Nothing below Brutal reads the handful: the same game twice, with the number changed in between.)
    const play = (): number[] => {
      const s = match([3, 2]);
      const out: number[] = [];
      for (let t = 0; t < 8 * 60 * SECOND; t++) {
        step(s, []);
        if (s.tick % (60 * SECOND) === 0) out.push(hashState(s));
      }
      expect(s.rt.errors).toBe(0);
      return out;
    };
    const was = play();
    const keep = LEVELS[4]!.handful;
    LEVELS[4]!.handful = 0;
    try {
      expect(play()).toEqual(was);
    } finally {
      LEVELS[4]!.handful = keep;
    }
  });
});

