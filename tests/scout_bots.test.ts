// The bots and their outriders (src/sim/ai_scout.ts), and where an outrider starts (createGame()). Two
// bots' outriders used to be sent to the same waystone, where the one that got there first cut the other
// down, and its owner held every waystone for the rest of the match: which of the two that was, was a
// matter of where on the map a player sat (docs/BALANCE.md, "The outriders"). Now every player has a
// waystone of its own, an outrider claims only that and what lies on its team's side, it walks off from
// soldiers that outmatch it, and everybody's outrider starts as far from the middle as everybody else's.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { middleStone, onSideOf, ownStone, waystones } from '../src/sim/ai_scout';
import { killEntity } from '../src/sim/combat';
import {
  createGame, defaultConfig, Entity, GameState, K_UNIT, MAP_TYPES, spawnBuilding, spawnUnit, step, TICK_RATE,
} from '../src/sim';

const SECOND = TICK_RATE;
const MINUTE = 60 * TICK_RATE;

/** A match: `levels[i]` is the bot level of seat i (0 = a person, who does nothing unless the test does), `teams[i]` its team. */
function match(levels: number[], teams: number[], mapType = 'steppe', seed = 7, mode = 'standard'): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = mapType;
  cfg.mode = mode;
  cfg.wilds = true;
  cfg.camps = true;
  cfg.players = levels.map((ai, i) => ({ name: `P${i + 1}`, team: teams[i], color: i, faction: 'valemark', ai }));
  return createGame(cfg);
}

/** The outrider a player starts with (the only rider there is before anybody has trained one). */
const outrider = (s: GameState, pid: number): Entity => s.ents.find((e) => e.k === K_UNIT && e.owner === pid && e.type === 'scout')!;
const dist = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
const run = (s: GameState, ticks: number): void => { for (let i = 0; i < ticks; i++) step(s, []); };
/** Waystones held by each team, and by nobody (the last entry). */
function held(s: GameState, teams: number): number[] {
  const n: number[] = [];
  for (let t = 0; t <= teams; t++) n.push(0);
  for (const e of waystones(s)) n[e.owner < 0 ? teams : s.players[e.owner].team]++;
  return n;
}

const LAYOUTS: { name: string; teams: number[] }[] = [
  { name: 'a duel', teams: [0, 1] },
  { name: 'a 2v2', teams: [0, 0, 1, 1] },
  { name: 'a 3v3', teams: [0, 0, 0, 1, 1, 1] },
  { name: 'a 4v4', teams: [0, 0, 0, 0, 1, 1, 1, 1] },
  { name: 'three players, each for themselves', teams: [0, 1, 2] },
  { name: 'two against one', teams: [0, 0, 1] },
];

describe('outriders: a waystone of its own', () => {
  it('every player has one, no two players the same one, and never the one in the middle', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (const lay of LAYOUTS) {
        for (let seed = 1; seed <= 4; seed++) {
          const s = match(lay.teams.map(() => 0), lay.teams, mapType, seed);
          const stones = waystones(s);
          const mid = middleStone(s, stones)!;
          // One in the middle and one in every gap between two seats.
          expect(stones.length, `${lay.name} on ${mapType}, seed ${seed}`).toBe(lay.teams.length + 1);
          expect(dist(mid.x, mid.y, s.map.w / 2, s.map.h / 2)).toBeLessThan(1.5);
          const own = s.players.map((p) => ownStone(s, p.id));
          for (const e of own) {
            expect(e, `${lay.name} on ${mapType}, seed ${seed}`).not.toBeNull();
            expect(e!.id).not.toBe(mid.id);
          }
          expect(new Set(own.map((e) => e!.id)).size, `${lay.name} on ${mapType}, seed ${seed}`).toBe(s.players.length);
        }
      }
    }
  });

  it('is as far from its player as the next player\'s is from them: nobody\'s is nearer', () => {
    // (In a duel the two are each other's image, turned round. With teams, a gap between teammates is narrower
    // than one between enemies: every team has as many of each kind as the other.)
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (let seed = 1; seed <= 6; seed++) {
        const s = match([0, 0], [0, 1], mapType, seed);
        const d = s.players.map((p) => {
          const e = ownStone(s, p.id)!;
          return dist(e.x, e.y, s.map.starts[p.id].x, s.map.starts[p.id].y);
        });
        expect(Math.abs(d[0] - d[1]), `${mapType}, seed ${seed}`).toBeLessThan(1.5);
        const t = match([0, 0, 0, 0], [0, 0, 1, 1], mapType, seed);
        const sum = [0, 0];
        for (const p of t.players) {
          const e = ownStone(t, p.id)!;
          sum[p.team] += dist(e.x, e.y, t.map.starts[p.id].x, t.map.starts[p.id].y);
        }
        expect(Math.abs(sum[0] - sum[1]), `2v2 on ${mapType}, seed ${seed}`).toBeLessThan(3);
      }
    }
  });

  it('a team\'s side of the map has the waystones between its own players, and no other', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (let seed = 1; seed <= 4; seed++) {
        // A duel: the middle and the two between the players, which are half way. Nobody's side.
        const d = match([0, 0], [0, 1], mapType, seed);
        for (const e of waystones(d)) for (const team of [0, 1]) expect(onSideOf(d, team, e)).toBe(false);
        // A 4v4: three gaps between teammates on either side, two between the teams, and the middle.
        const s = match([0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 1, 1, 1, 1], mapType, seed);
        const n = [0, 0];
        for (const e of waystones(s)) {
          const a = onSideOf(s, 0, e);
          const b = onSideOf(s, 1, e);
          expect(a && b).toBe(false);
          if (a) n[0]++;
          if (b) n[1]++;
        }
        expect(n, `4v4 on ${mapType}, seed ${seed}`).toEqual([3, 3]);
        expect(onSideOf(s, 0, middleStone(s, waystones(s))!)).toBe(false);
      }
    }
  });
});

describe('outriders: where they start', () => {
  it('on the side of the hall that faces the middle of the map, on the walk round it', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (const lay of LAYOUTS) {
        const s = match(lay.teams.map(() => 0), lay.teams, mapType, 3);
        for (const p of s.players) {
          const st = s.map.starts[p.id];
          const o = outrider(s, p.id);
          const dx = o.x - st.x;
          const dy = o.y - st.y;
          // Half a tile outside the hall's wall, which is two tiles from its middle ...
          expect(Math.max(Math.abs(dx), Math.abs(dy)), `${lay.name} on ${mapType}`).toBeCloseTo(2.5, 6);
          // ... and on the line from the hall to the middle of the map.
          const mx = s.map.w / 2 - st.x;
          const my = s.map.h / 2 - st.y;
          expect(Math.abs(dx * my - dy * mx)).toBeLessThan(1e-6);
          expect(dx * mx + dy * my).toBeGreaterThan(0);
        }
      }
    }
  });

  it('in a duel the two are each other\'s image turned round, and in a team game no outrider gains much more than a tile on another', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (let seed = 1; seed <= 8; seed++) {
        // (The standard game: nobody has an outrider at the start of a Keepfall match.)
        for (const mode of ['standard']) {
          const s = match([0, 0], [0, 1], mapType, seed, mode);
          const st = s.map.starts;
          const a = outrider(s, 0);
          const b = outrider(s, 1);
          expect((a.x - st[0].x) + (b.x - st[1].x), `${mode} on ${mapType}, seed ${seed}`).toBeCloseTo(0, 9);
          expect((a.y - st[0].y) + (b.y - st[1].y), `${mode} on ${mapType}, seed ${seed}`).toBeCloseTo(0, 9);
        }
        // What an outrider's start is nearer the middle than its hall: two and a half tiles for a hall that
        // lies level with the middle or straight above it, and up to the diagonal of that square for one in
        // a corner (the walk round a hall is a square). The halls themselves are the map generator's affair.
        const t = match([0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 1, 1, 1, 1], mapType, seed);
        const mx = t.map.w / 2;
        const my = t.map.h / 2;
        for (const p of t.players) {
          const st = t.map.starts[p.id];
          const o = outrider(t, p.id);
          const gain = dist(st.x, st.y, mx, my) - dist(o.x, o.y, mx, my);
          expect(gain, `4v4 on ${mapType}, seed ${seed}, seat ${p.id}`).toBeGreaterThan(2.5 - 1e-6);
          expect(gain, `4v4 on ${mapType}, seed ${seed}, seat ${p.id}`).toBeLessThan(2.5 * Math.sqrt(2) + 1e-6);
        }
      }
    }
  });
});

describe('outriders: two equal bots do not send theirs at each other', () => {
  it('in a duel both are alive after three minutes, each player holds its own waystone and nobody the one in the middle', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (const seed of [9700, 9713]) {
        const s = match([3, 3], [0, 1], mapType, seed);
        const riders = [outrider(s, 0), outrider(s, 1)];
        const own = [ownStone(s, 0)!, ownStone(s, 1)!];
        const mid = middleStone(s, waystones(s))!;
        let fought = false;
        for (let i = 0; i < 3 * MINUTE; i++) {
          step(s, []);
          for (const r of riders) if (r.order && r.order.t === 'attack') fought = true;
        }
        const tag = `${mapType}, seed ${seed}`;
        expect(s.rt.errors, tag).toBe(0);
        expect(riders[0].dead || riders[1].dead, tag).toBe(false);
        expect(fought, tag).toBe(false);
        expect(own[0].owner, tag).toBe(0);
        expect(own[1].owner, tag).toBe(1);
        expect(mid.owner, tag).toBe(-1);
        // And that is where they stand: each beside its own stone, on the side of its hall.
        for (const p of s.players) {
          const r = riders[p.id];
          const st = s.map.starts[p.id];
          expect(dist(r.x, r.y, own[p.id].x, own[p.id].y), tag).toBeLessThan(3.5);
          expect(dist(r.x, r.y, st.x, st.y), tag).toBeLessThan(dist(own[p.id].x, own[p.id].y, st.x, st.y) + 0.5);
        }
      }
    }
  });

  it('in a 2v2 and in a 4v4 every outrider lives through the first three minutes and both teams hold as many waystones', () => {
    for (const lay of [LAYOUTS[1], LAYOUTS[3]]) {
      const s = match(lay.teams.map(() => 3), lay.teams, 'gloamwood', 9100);
      const riders = s.players.map((p) => outrider(s, p.id));
      run(s, 3 * MINUTE);
      expect(s.rt.errors).toBe(0);
      expect(riders.filter((r) => r.dead).length, lay.name).toBe(0);
      const n = lay.teams.length / 2;
      // Everybody's own: one a player. The one in the middle is nobody's.
      expect(held(s, 2), lay.name).toEqual([n, n, 1]);
      for (const p of s.players) expect(ownStone(s, p.id)!.owner, lay.name).toBe(p.id);
    }
  });

  it('bots of every level claim their own waystone, and an Easy one claims no other', () => {
    for (const level of [1, 2, 3, 4]) {
      const s = match([level, level], [0, 1], 'steppe', 11);
      run(s, 2 * MINUTE);
      expect(s.rt.errors).toBe(0);
      expect(held(s, 2), `level ${level}`).toEqual([1, 1, 1]);
    }
  });
});

describe('outriders: soldiers that outmatch one', () => {
  /** A bot against a person who does nothing, with the bot's outrider at its waystone and the stone taken. */
  function atPost(level: number): { s: GameState; rider: Entity; stone: Entity } {
    const s = match([level, 0], [0, 1], 'steppe', 21);
    const rider = outrider(s, 0);
    const stone = ownStone(s, 0)!;
    run(s, 70 * SECOND);
    expect(stone.owner).toBe(0);
    expect(dist(rider.x, rider.y, stone.x, stone.y)).toBeLessThan(3.5);
    return { s, rider, stone };
  }
  /** Soldiers of the person's, on the far side of the stone from the bot's hall. */
  function foes(s: GameState, stone: Entity, n: number, off = 5): Entity[] {
    const st = s.map.starts[0];
    const d = dist(stone.x, stone.y, st.x, st.y);
    const ux = (stone.x - st.x) / d;
    const uy = (stone.y - st.y) / d;
    const out: Entity[] = [];
    for (let i = 0; i < n; i++) out.push(spawnUnit(s, 'militia', 1, stone.x + ux * off - uy * (i - (n - 1) / 2) * 0.8, stone.y + uy * off + ux * (i - (n - 1) / 2) * 0.8));
    return out;
  }

  it('a Hard bot\'s walks to the rally point, waits there, and comes back when they have gone', () => {
    const { s, rider, stone } = atPost(3);
    const ai = s.players[0].aiState as AIState;
    const three = foes(s, stone, 3);
    run(s, 20 * SECOND);
    expect(rider.dead).toBe(false);
    expect(dist(rider.x, rider.y, ai.rallyX, ai.rallyY)).toBeLessThan(3);
    // It stays away for as long as they stand at the stone ...
    run(s, 30 * SECOND);
    expect(rider.dead).toBe(false);
    expect(dist(rider.x, rider.y, ai.rallyX, ai.rallyY)).toBeLessThan(3);
    // ... and goes back to it when they are gone.
    for (const u of three) killEntity(s, u, -1);
    run(s, 40 * SECOND);
    expect(dist(rider.x, rider.y, stone.x, stone.y)).toBeLessThan(3.5);
    expect(stone.owner).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('one soldier is not too many: it stays, and fights him when he comes', () => {
    const { s, rider, stone } = atPost(3);
    const ai = s.players[0].aiState as AIState;
    const [one] = foes(s, stone, 1, 4);
    let fought = false;
    for (let i = 0; i < 25 * SECOND; i++) {
      step(s, []);
      if (rider.order && rider.order.t === 'attack' && rider.order.id === one.id) fought = true;
    }
    expect(fought).toBe(true);
    expect(dist(rider.x, rider.y, ai.rallyX, ai.rallyY)).toBeGreaterThan(10);
    expect(s.rt.errors).toBe(0);
  });

  it('an Easy bot\'s stands where it was sent', () => {
    const { s, rider, stone } = atPost(1);
    const ai = s.players[0].aiState as AIState;
    foes(s, stone, 3);
    let left = false;
    for (let i = 0; i < 20 * SECOND; i++) {
      step(s, []);
      const o = rider.order;
      if (!rider.dead && o && o.t === 'move' && dist(o.x, o.y, ai.rallyX, ai.rallyY) < 3) left = true;
    }
    expect(left).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('keeps away from a waystone that an enemy\'s tower stands over', () => {
    const s = match([3, 0], [0, 1], 'steppe', 21);
    const rider = outrider(s, 0);
    const stone = ownStone(s, 0)!;
    const ai = () => s.players[0].aiState as AIState;
    // The person's tower, finished, three tiles from the stone on the far side from the bot's hall.
    const st = s.map.starts[0];
    const d = dist(stone.x, stone.y, st.x, st.y);
    const tx = Math.round(stone.x + ((stone.x - st.x) / d) * 3) - 1;
    const ty = Math.round(stone.y + ((stone.y - st.y) / d) * 3) - 1;
    const tower = spawnBuilding(s, 'tower', 1, tx, ty, true);
    let nearest = 1e9;
    for (let i = 0; i < 90 * SECOND; i++) {
      step(s, []);
      nearest = Math.min(nearest, dist(rider.x, rider.y, tower.x, tower.y));
    }
    expect(rider.dead).toBe(false);
    expect(stone.owner).toBe(-1);
    expect(nearest).toBeGreaterThan(8);
    expect(dist(rider.x, rider.y, ai().rallyX, ai().rallyY)).toBeLessThan(3);
    expect(s.rt.errors).toBe(0);
  });
});

describe('outriders: a waystone on its team\'s side', () => {
  it('is taken by one teammate when the player it lies next to has no outrider, and one between the teams by nobody', () => {
    // A 3v3 of Hard bots in which one player of the first team loses its outrider before it has moved: the
    // stone that was that player's own lies between two teammates or between the teams.
    let allied = 0;
    let between = 0;
    for (let seed = 1; seed <= 6 && (allied === 0 || between === 0); seed++) {
      for (let lost = 0; lost < 3; lost++) {
        const s = match([3, 3, 3, 3, 3, 3], [0, 0, 0, 1, 1, 1], 'steppe', seed);
        const stone = ownStone(s, lost)!;
        const side = onSideOf(s, 0, stone);
        if ((side && allied > 0) || (!side && between > 0)) continue;
        const riders = s.players.map((p) => outrider(s, p.id));
        killEntity(s, riders[lost], -1);
        const been = new Set<number>(); // the outriders that have stood at that stone
        for (let i = 0; i < 3 * MINUTE; i++) {
          step(s, []);
          for (const r of riders) if (!r.dead && !r.order && dist(r.x, r.y, stone.x, stone.y) < 3.5) been.add(r.owner);
        }
        const tag = `seed ${seed}, player ${lost}`;
        expect(s.rt.errors, tag).toBe(0);
        if (side) {
          allied++;
          expect(stone.owner >= 0 && s.players[stone.owner].team === 0, tag).toBe(true);
          expect(been.size, tag).toBe(1);
          // ... and that outrider is back at its own stone afterwards.
          const helper = riders[[...been][0]];
          const own = ownStone(s, helper.owner)!;
          expect(dist(helper.x, helper.y, own.x, own.y), tag).toBeLessThan(3.5);
        } else {
          between++;
          expect(stone.owner, tag).toBe(-1);
          expect(been.size, tag).toBe(0);
        }
      }
    }
    expect(allied).toBeGreaterThan(0);
    expect(between).toBeGreaterThan(0);
  });
});
