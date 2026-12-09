// The guard of a bot's town (src/sim/ai.ts: Level.guard, the picket and the stances in the army control of
// think()). A bot's soldiers at home used to be aggressive, and whatever came within 18 tiles of a hall was
// answered by every soldier the bot had there, at every decision: one outrider riding round a town kept its
// whole army on the move for as long as it rode, and while anything was that near a hall the bot neither
// set out nor led its wave (docs/BALANCE.md, "The guard of a bot's town"). From Medium up the soldiers at
// home stand on the defensive stance now, a threat that is no real attack is met by a picket worth twice
// what has come, the army waits and sets out when its time comes, and a real attack is everybody's, as it
// always was. An Easy bot does none of it, and a regent pickets and leaves the stances of the person whose
// seat it holds alone.

import { describe, expect, it } from 'vitest';
import { AIState, GUARD_HOME, GUARD_LEAST, GUARD_RATIO, GUARD_REACH, LEVELS, RAID_WORTH, THREAT_NEAR } from '../src/sim/ai';
import { soldierWorth } from '../src/sim/ai_worth';
import {
  applyCommand, blockedAt, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, serializeState, spawnUnit,
  STANCE_AGGRESSIVE, STANCE_DEFENSIVE, STANCE_HOLD, step, TICK_RATE, UNITS,
} from '../src/sim';

const SECOND = TICK_RATE;
/** Does a bot of that level guard its town? */
const guards = (level: number): boolean => LEVELS[level]!.guard;

/** A duel on the steppe without the beast and the camps: `levels[i]` is the bot level of seat i (0 = a seat that does nothing unless the test does). */
function duel(levels: number[], seed = 7): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = 'steppe';
  cfg.wilds = false;
  cfg.camps = false;
  cfg.players = levels.map((ai, i) => ({ name: `P${i + 1}`, team: i, color: i, faction: 'solari', ai }));
  return createGame(cfg);
}

function run(s: GameState, ticks: number, each?: (i: number) => void): void {
  for (let i = 0; i < ticks; i++) {
    if (each) each(i);
    step(s, []);
  }
}

const gap = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(ax - bx, ay - by);

/** The middle of the free block of five tiles by five that is nearest to (x, y). */
function open(s: GameState, x: number, y: number): { x: number; y: number } {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let best: { x: number; y: number } | null = null;
  let bestD = 1e9;
  for (let ty = cy - 8; ty <= cy + 8; ty++) {
    for (let tx = cx - 8; tx <= cx + 8; tx++) {
      if (tx < 3 || ty < 3 || tx >= s.map.w - 3 || ty >= s.map.h - 3) continue;
      let free = true;
      for (let j = -2; j <= 2 && free; j++) for (let i = -2; i <= 2 && free; i++) if (blockedAt(s, tx + i + 0.5, ty + j + 0.5)) free = false;
      const d = gap(tx + 0.5, ty + 0.5, x, y);
      if (free && d < bestD) { bestD = d; best = { x: tx + 0.5, y: ty + 0.5 }; }
    }
  }
  if (!best) throw new Error(`no open ground near ${x}, ${y}`);
  return best;
}

/** `n` soldiers of a kind in rows of four round (x, y). */
function ranks(s: GameState, type: string, owner: number, n: number, x: number, y: number): Entity[] {
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) out.push(spawnUnit(s, type, owner, x + ((i % 4) - 1.5) * 0.8, y + (Math.floor(i / 4) - 1) * 0.8));
  return out;
}

interface Town {
  s: GameState;
  /** The seat of the bot, and of the seat that nobody plays. */
  pid: number;
  foe: number;
  hall: Entity;
  ai: AIState;
  /** The swords the test gave the bot, standing at its rally point. */
  home: Entity[];
  /** Where they stand. */
  post: { x: number; y: number };
  /** The way from the hall to the middle of the map. */
  ux: number;
  uy: number;
}

/**
 * A bot of that level in a duel against a seat that nobody plays, two seconds in, with `n` swords at its
 * rally point (level 0: a seat that nobody plays either, with its swords where a bot's would be). With
 * `late`, the match is first played up to the second at which a bot of that level may set out.
 */
function town(level: number, n = 10, seat = 0, late = false): Town {
  const levels = [0, 0];
  levels[seat] = level;
  const s = duel(levels);
  run(s, late ? LEVELS[level]!.firstAttack * SECOND + 1 : 2 * SECOND);
  const ai = s.players[seat].aiState as AIState;
  const hall = s.ents.find((e) => e.owner === seat && e.type === 'hall')!;
  const mx = s.map.w / 2 - hall.x;
  const my = s.map.h / 2 - hall.y;
  const m = Math.hypot(mx, my);
  // A bot's rally point is eight tiles from its hall on the way to the middle of the map; a seat without a bot gets its soldiers there too.
  const rx = hall.x + (mx / m) * 8;
  const ry = hall.y + (my / m) * 8;
  if (ai) expect(gap(ai.rallyX, ai.rallyY, rx, ry), 'the rally point').toBeLessThan(0.01);
  const post = open(s, rx, ry);
  expect(gap(post.x, post.y, rx, ry), 'open ground at the rally point').toBeLessThan(4);
  const home = ranks(s, 'militia', seat, n, post.x, post.y);
  return { s, pid: seat, foe: 1 - seat, hall, ai, home, post, ux: mx / m, uy: my / m };
}

/** The point `along` tiles from the hall toward the middle of the map and `across` tiles to the side of that way. */
function at(t: Town, along: number, across: number): { x: number; y: number } {
  return { x: t.hall.x + t.ux * along - t.uy * across, y: t.hall.y + t.uy * along + t.ux * across };
}

/** `n` soldiers of the other seat on open ground near that point, standing where they are put (hold position). */
function foes(t: Town, type: string, n: number, along: number, across: number): Entity[] {
  const want = at(t, along, across);
  const p = open(t.s, want.x, want.y);
  expect(gap(p.x, p.y, want.x, want.y), 'open ground for the enemy').toBeLessThan(3);
  const out = ranks(t.s, type, t.foe, n, p.x, p.y);
  applyCommand(t.s, t.foe, { t: 'stance', ids: out.map((u) => u.id), s: STANCE_HOLD });
  return out;
}

const fromHall = (t: Town, u: Entity): number => gap(u.x, u.y, t.hall.x, t.hall.y);
const picket = (t: Town): number[] => t.ai.picket ?? [];
const alive = (l: Entity[]): Entity[] => l.filter((u) => !u.dead);
const SWORD = soldierWorth('militia');

/** Ride a unit round the hall at the distance it is at, a step every half second. */
function ride(t: Town, rider: Entity, radius: number): void {
  if (rider.dead) return;
  const dx = rider.x - t.hall.x;
  const dy = rider.y - t.hall.y;
  const d = Math.hypot(dx, dy) || 1;
  // A quarter of a tile-radius turn ahead, on the circle.
  const c = Math.cos(0.5);
  const sn = Math.sin(0.5);
  const x = t.hall.x + ((dx * c - dy * sn) / d) * radius;
  const y = t.hall.y + ((dx * sn + dy * c) / d) * radius;
  applyCommand(t.s, t.foe, { t: 'move', ids: [rider.id], x, y });
}

describe('bots that guard their town: the stances', () => {
  it('the soldiers a bot has at home stand on the defensive stance, from Medium up', () => {
    for (const level of [1, 2, 3, 4]) {
      const t = town(level);
      run(t.s, 3 * SECOND);
      for (const u of t.home) expect(u.stance, `level ${level}`).toBe(guards(level) ? STANCE_DEFENSIVE : STANCE_AGGRESSIVE);
      expect(picket(t), `level ${level}`).toEqual([]);
      expect(t.s.rt.errors, `level ${level}`).toBe(0);
    }
  });

  it('a soldier away from home is aggressive, and defensive again when it is back', () => {
    const t = town(3);
    run(t.s, 2 * SECOND);
    const [far] = t.home;
    // Out of the bot's hands for the walk: a player's order would be the bot's to undo, so the soldier is put there.
    const out = open(t.s, at(t, GUARD_HOME + 6, 0).x, at(t, GUARD_HOME + 6, 0).y);
    far.x = out.x;
    far.y = out.y;
    far.px = out.x;
    far.py = out.y;
    run(t.s, 1 * SECOND);
    expect(fromHall(t, far)).toBeGreaterThan(GUARD_HOME);
    expect(far.stance).toBe(STANCE_AGGRESSIVE);
    for (const u of t.home.slice(1)) expect(u.stance).toBe(STANCE_DEFENSIVE);
    // The bot walks a soldier that stands about far from its rally point back to it.
    run(t.s, 40 * SECOND);
    expect(gap(far.x, far.y, t.post.x, t.post.y)).toBeLessThan(8);
    expect(far.stance).toBe(STANCE_DEFENSIVE);
    expect(t.s.rt.errors).toBe(0);
  });
});

describe('bots that guard their town: the picket', () => {
  it('a rider that shows itself near the town draws a picket, and the army stays where it is', () => {
    const most: Record<number, number> = {};
    for (const level of [1, 3]) {
      const t = town(level);
      run(t.s, 2 * SECOND);
      const [rider] = foes(t, 'scout', 1, 0, 14);
      let away = 0;
      let out = 0;
      run(t.s, 30 * SECOND, (i) => {
        if (i % 10 === 0) ride(t, rider, 14);
        away = Math.max(away, t.home.filter((u) => !u.dead && gap(u.x, u.y, t.post.x, t.post.y) > 6).length);
        out = Math.max(out, picket(t).length);
      });
      most[level] = away;
      if (guards(level)) {
        // An outrider is worth less than two swords: the picket is the least there is.
        expect(out, `level ${level}`).toBe(GUARD_LEAST);
        expect(away, `level ${level}`).toBeLessThanOrEqual(GUARD_LEAST);
      }
      expect(t.s.rt.errors, `level ${level}`).toBe(0);
    }
    // An Easy bot sends everybody, as every bot used to.
    expect(most[1]).toBeGreaterThanOrEqual(8);
    expect(most[3]).toBeGreaterThanOrEqual(1);
  });

  it('the picket is worth twice what has come, the nearest go, and the rest stand', () => {
    for (const n of [1, 3, 4]) {
      const t = town(3, 12);
      run(t.s, 2 * SECOND);
      // Four of the twelve stand five tiles nearer to where the enemy will show itself (and near enough to
      // the rally point for the bot to leave them there). They are neither the first four nor the last.
      const near = t.home.slice(4, 8);
      near.forEach((u, i) => {
        u.x = t.post.x - t.uy * 5 + (i - 1.5) * 0.8;
        u.y = t.post.y + t.ux * 5;
        u.px = u.x;
        u.py = u.y;
        expect(blockedAt(t.s, u.x, u.y)).toBe(false);
      });
      run(t.s, 1 * SECOND);
      for (const u of near) expect(u.order, `${n} swords`).toBeNull();
      const raid = foes(t, 'militia', n, 0, 14);
      run(t.s, 1 * SECOND);
      const want = Math.max(GUARD_LEAST, Math.ceil((n * SWORD * GUARD_RATIO) / SWORD));
      const ids = picket(t);
      expect(ids.length, `${n} swords`).toBe(want);
      const inIt = t.home.filter((u) => ids.indexOf(u.id) >= 0);
      const notIn = t.home.filter((u) => ids.indexOf(u.id) < 0);
      expect(inIt.length, `${n} swords`).toBe(want);
      // The picket is on its way to the enemy, aggressive; the others have not been told anything, and stand defensive.
      for (const u of inIt) {
        expect(u.stance, `${n} swords`).toBe(STANCE_AGGRESSIVE);
        expect(u.order && u.order.t === 'move' && u.order.am === true, `${n} swords`).toBe(true);
      }
      for (const u of notIn) {
        expect(u.stance, `${n} swords`).toBe(STANCE_DEFENSIVE);
        expect(u.order, `${n} swords`).toBeNull();
      }
      // The nearest went: the four that stood nearer are of the picket before anybody else is.
      expect(near.filter((u) => ids.indexOf(u.id) >= 0).length, `${n} swords`).toBe(Math.min(want, near.length));
      // And it does the job: the enemy is gone within the minute, and then there is no picket.
      run(t.s, 60 * SECOND);
      expect(alive(raid).length, `${n} swords`).toBe(0);
      expect(picket(t), `${n} swords`).toEqual([]);
      expect(t.s.rt.errors, `${n} swords`).toBe(0);
    }
  });

  it('a real attack is everybody\'s, and they are aggressive for it', () => {
    const t = town(3, 12);
    run(t.s, 2 * SECOND);
    const n = Math.ceil(RAID_WORTH / SWORD);
    const raid = foes(t, 'militia', n, 0, 14);
    run(t.s, 1 * SECOND);
    expect(picket(t)).toEqual([]);
    for (const u of t.home) {
      expect(u.stance).toBe(STANCE_AGGRESSIVE);
      expect(u.order && u.order.t === 'move' && u.order.am === true).toBe(true);
    }
    // When the fight is over the soldiers that are left are defensive again.
    run(t.s, 90 * SECOND);
    expect(alive(raid).length).toBe(0);
    for (const u of alive(t.home)) expect(u.stance).toBe(STANCE_DEFENSIVE);
    expect(t.s.rt.errors).toBe(0);
  });

  it('a soldier of the picket that has got further than its reach is called back', () => {
    const t = town(3, 12);
    run(t.s, 2 * SECOND);
    // An outrider that stays near the town keeps the picket out.
    const [stay] = foes(t, 'scout', 1, 0, 14);
    run(t.s, 1 * SECOND);
    const ids = picket(t);
    expect(ids.length).toBe(GUARD_LEAST);
    // One of the picket has chased something out of the town (it is put there: a chase of its own is the stance's business).
    const gone = t.home.find((u) => u.id === ids[0])!;
    const out = open(t.s, at(t, GUARD_REACH + 5, 0).x, at(t, GUARD_REACH + 5, 0).y);
    gone.x = out.x;
    gone.y = out.y;
    gone.px = out.x;
    gone.py = out.y;
    expect(fromHall(t, gone)).toBeGreaterThan(GUARD_REACH);
    run(t.s, 1 * SECOND);
    // It is still one of the picket, and it has been told to walk back: a plain walk, which nothing on the way turns into a fight.
    expect(picket(t).indexOf(gone.id)).toBeGreaterThanOrEqual(0);
    expect(gone.order && gone.order.t === 'move' && !gone.order.am).toBe(true);
    let back = -1;
    run(t.s, 20 * SECOND, (i) => { if (back < 0 && fromHall(t, gone) <= GUARD_REACH) back = i; });
    expect(back).toBeGreaterThanOrEqual(0);
    expect(stay.dead || fromHall(t, stay) < 18).toBe(true);
    expect(t.s.rt.errors).toBe(0);
  });

  it('the reach of a picket covers every threat, and nothing it can see from there has gone uncounted', () => {
    // A threat is something within THREAT_NEAR of a hall, and a picket that could not go that far would be
    // sent out and called back for as long as the threat stood there.
    expect(GUARD_REACH).toBeGreaterThan(THREAT_NEAR);
    // And an alarm counts what is within GUARD_HOME of a hall: a soldier at the end of its reach must not
    // see further than that, or a force that is no alarm yet could show itself to the picket and wait.
    for (const key of Object.keys(UNITS)) {
      if (UNITS[key].wild) continue;
      expect(GUARD_REACH + UNITS[key].los, key).toBeLessThanOrEqual(GUARD_HOME);
    }
    // What a picket is sent at is less than a real attack, and a picket is worth more than it.
    expect(GUARD_RATIO).toBeGreaterThan(1);
    expect(GUARD_LEAST).toBeGreaterThanOrEqual(1);
  });

  it('a scout near the town does not keep the army at home', () => {
    const waits: Record<number, boolean> = {};
    for (const level of [1, 3]) {
      const t = town(level, 16, 0, true);
      const [scout] = foes(t, 'scout', 1, 0, 14);
      run(t.s, 10 * SECOND);
      expect(scout.dead, `level ${level}`).toBe(false);
      waits[level] = !t.ai.attacking;
      if (guards(level)) {
        // The picket has gone for the scout, and the wave has set out without it, aggressive.
        expect(picket(t).length, `level ${level}`).toBe(GUARD_LEAST);
        expect(t.ai.attacking, `level ${level}`).toBe(true);
        const wave = t.home.filter((u) => t.ai.waveIds.indexOf(u.id) >= 0);
        expect(wave.length, `level ${level}`).toBe(16 - GUARD_LEAST);
        for (const u of wave) expect(u.stance, `level ${level}`).toBe(STANCE_AGGRESSIVE);
        for (const id of picket(t)) expect(t.ai.waveIds.indexOf(id), `level ${level}`).toBe(-1);
      }
      expect(t.s.rt.errors, `level ${level}`).toBe(0);
    }
    // An Easy bot waits for as long as anything is near its hall, as every bot used to.
    expect(waits[1]).toBe(true);
  });

  it('the soldiers that come to a town whose army is away are its reserve, and defensive', () => {
    const t = town(3, 16, 0, true);
    run(t.s, 5 * SECOND);
    expect(t.ai.attacking).toBe(true);
    const fresh = ranks(t.s, 'militia', t.pid, 3, t.post.x, t.post.y);
    run(t.s, 2 * SECOND);
    for (const u of fresh) expect(u.stance).toBe(STANCE_DEFENSIVE);
    for (const u of t.home) expect(u.stance).toBe(STANCE_AGGRESSIVE);
    expect(t.s.rt.errors).toBe(0);
  });
});

describe('bots that guard their town: what is left alone', () => {
  it('a regent meets a rider with a picket too, and leaves the stances of the person whose seat it holds as they are', () => {
    const t = town(0, 10);
    const { s } = t;
    // The person has put half of their soldiers on hold position.
    const held = t.home.slice(0, 5);
    step(s, [{ p: 0, c: { t: 'stance', ids: held.map((u) => u.id), s: STANCE_HOLD } }]);
    step(s, [{ p: 0, c: { t: 'regent', level: 3 } }]);
    run(s, 3 * SECOND);
    expect(s.players[0].regent).toBe(true);
    const ai = s.players[0].aiState as AIState;
    const [rider] = foes(t, 'scout', 1, 0, 14);
    let most = 0;
    let sent = 0;
    run(s, 10 * SECOND, (i) => {
      if (i % 10 === 0) ride(t, rider, 14);
      most = Math.max(most, (ai.picket ?? []).length);
      sent = Math.max(sent, t.home.filter((u) => u.order !== null).length);
    });
    expect(most).toBe(GUARD_LEAST);
    expect(sent).toBeLessThanOrEqual(GUARD_LEAST);
    for (const u of held) expect(u.stance).toBe(STANCE_HOLD);
    for (const u of t.home.slice(5)) expect(u.stance).toBe(STANCE_AGGRESSIVE);
    // And when the person is back, nothing of it is left behind.
    step(s, [{ p: 0, c: { t: 'regent', level: 0 } }]);
    expect(s.players[0].aiState).toBeNull();
    for (const u of held) expect(u.stance).toBe(STANCE_HOLD);
    for (const u of t.home.slice(5)) expect(u.stance).toBe(STANCE_AGGRESSIVE);
    expect(s.rt.errors).toBe(0);
  });

  it('a town with a picket out comes through a snapshot', () => {
    const t = town(3, 12);
    run(t.s, 2 * SECOND);
    foes(t, 'militia', 3, 0, 14);
    run(t.s, 4 * SECOND);
    expect(picket(t).length).toBeGreaterThan(0);
    const twin = deserializeState(serializeState(t.s));
    expect(hashState(twin)).toBe(hashState(t.s));
    for (let i = 0; i < 20 * SECOND; i++) {
      step(t.s, []);
      step(twin, []);
    }
    expect(hashState(twin)).toBe(hashState(t.s));
    expect((twin.players[0].aiState as AIState).picket).toEqual(t.ai.picket);
    expect(twin.rt.errors + t.s.rt.errors).toBe(0);
  });
});

describe('bots that guard their town: the same from either side of the map', () => {
  it('the picket that meets three swords is the same picket turned by half a circle', () => {
    const seen: { out: number; left: number; spread: number[] }[] = [];
    for (const seat of [0, 1]) {
      const t = town(3, 12, seat);
      run(t.s, 2 * SECOND);
      const raid = foes(t, 'militia', 3, 0, -14);
      let out = 0;
      run(t.s, 12 * SECOND, () => { out = Math.max(out, picket(t).length); });
      seen.push({
        out,
        left: alive(raid).length,
        spread: t.home.map((u) => (u.dead ? -1 : fromHall(t, u))).sort((a, b) => a - b),
      });
      expect(t.s.rt.errors, `seat ${seat}`).toBe(0);
    }
    expect(seen[1].out).toBe(seen[0].out);
    expect(seen[1].left).toBe(seen[0].left);
    for (let i = 0; i < seen[0].spread.length; i++) expect(Math.abs(seen[1].spread[i] - seen[0].spread[i]), `soldier ${i}`).toBeLessThan(1.5);
  });
});
