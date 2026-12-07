// The bots of the standard game in a Concord match (src/sim/ai_concord.ts):
// they break an enemy countdown (each level at its own moment), guard the
// waystones of their team, claim the ones on their side of the map, and leave
// a match without Concord exactly as it was. The rules of Concord itself are
// tested in victory.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { JOB_BREAK, JOB_CLAIM, JOB_GUARD } from '../src/sim/ai_concord';
import { killEntity } from '../src/sim/combat';
import {
  concordLeft, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, K_UNIT, serializeState,
  SimEvent, spawnUnit, step, TICK_RATE,
} from '../src/sim';

const MINUTE = 60 * TICK_RATE;

/**
 * A 1v1 on the small steppe: player 0 is a bot of `level`, player 1 an idle
 * human. The bot's scout is taken off the map, so whatever happens at a
 * waystone is the doing of its soldiers.
 */
function game(level: number, concord = 6, seed = 930): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = 'steppe';
  cfg.concord = concord;
  cfg.players = [0, 1].map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: i === 0 ? level : 0 }));
  const s = createGame(cfg);
  for (const e of s.ents) if (e.k === K_UNIT && e.owner === 0 && e.type === 'scout') killEntity(s, e, -1);
  return s;
}

const stones = (s: GameState): Entity[] => s.ents.filter((e) => e.type === 'waystone');
const d2 = (e: Entity, x: number, y: number): number => (e.x - x) * (e.x - x) + (e.y - y) * (e.y - y);
/** The waystones by distance from player `pid`'s start, nearest first. */
function byDistance(s: GameState, pid: number): Entity[] {
  const st = s.map.starts[pid];
  return stones(s).sort((a, b) => d2(a, st.x, st.y) - d2(b, st.x, st.y) || a.id - b.id);
}
function give(stone: Entity, pid: number): void {
  stone.owner = pid;
  stone.capBy = pid;
  stone.cap = pid >= 0 ? 100 : 0;
}
/** `n` soldiers of `type` for player `pid`, a few tiles from its start toward the middle of the map. */
function soldiers(s: GameState, pid: number, type: string, n: number): Entity[] {
  const st = s.map.starts[pid];
  const dx = s.map.w / 2 - st.x;
  const dy = s.map.h / 2 - st.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) out.push(spawnUnit(s, type, pid, st.x + (dx / d) * 8 + (i % 3), st.y + (dy / d) * 8 + Math.floor(i / 3)));
  return out;
}
const memory = (s: GameState, pid = 0) => (s.players[pid].aiState as AIState | null)?.cc;

type Marked = Extract<SimEvent, { t: 'concord' }> & { tick: number };
/** Step `ticks` times (or until `done` or a win) and collect the Concord events. */
function run(s: GameState, ticks: number, log: Marked[] = [], done: () => boolean = () => false): Marked[] {
  for (let i = 0; i < ticks && s.winner === -1; i++) {
    step(s, []);
    for (const ev of s.events) if (ev.t === 'concord') log.push({ ...ev, tick: s.tick });
    if (done()) break;
  }
  return log;
}
const resets = (log: Marked[], team: number): Marked[] => log.filter((ev) => ev.what === 'reset' && ev.team === team);

describe('concord bots', () => {
  it('a Hard bot breaks an enemy countdown soon after it starts', () => {
    const s = game(3);
    const [, b, c] = byDistance(s, 0);
    // The enemy holds the two waystones that are not the nearest to the bot: most of three.
    give(b, 1);
    give(c, 1);
    soldiers(s, 0, 'militia', 8);
    const log: Marked[] = [];
    run(s, 4 * MINUTE, log, () => resets(log, 1).length > 0);
    const start = log.find((ev) => ev.what === 'start' && ev.team === 1);
    const reset = resets(log, 1)[0];
    expect(start).toBeTruthy();
    expect(reset).toBeTruthy();
    // It waited out the first thirty seconds, then marched: well before six minutes run out.
    expect(reset.tick - start!.tick).toBeGreaterThan(30 * TICK_RATE);
    expect(reset.tick - start!.tick).toBeLessThan(3 * MINUTE);
    expect(memory(s)?.job === JOB_BREAK || b.owner !== 1 || c.owner !== 1).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('an Easy bot leaves an enemy countdown alone until its last two minutes', () => {
    const s = game(1);
    const [, b, c] = byDistance(s, 0);
    give(b, 1);
    give(c, 1);
    soldiers(s, 0, 'militia', 6);
    const log: Marked[] = [];
    let firstJob = -1;
    run(s, 6 * MINUTE, log, () => {
      if (firstJob < 0 && memory(s)?.job === JOB_BREAK) firstJob = s.tick;
      return resets(log, 1).length > 0;
    });
    const start = log.find((ev) => ev.what === 'start' && ev.team === 1)!;
    expect(firstJob).toBeGreaterThan(0);
    // Not one soldier went before the countdown was down to two minutes ...
    expect(firstJob - start.tick).toBeGreaterThanOrEqual(4 * MINUTE);
    // ... and then it was in time, or close: the countdown broke or the match ended on it.
    expect(resets(log, 1).length > 0 || s.winner === 1).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a Hard bot whose countdown runs drives an enemy scout off its waystone', () => {
    const s = game(3);
    const [a, b] = byDistance(s, 0);
    give(a, 0);
    give(b, 0);
    soldiers(s, 0, 'militia', 8);
    run(s, 40 * TICK_RATE);
    expect(s.concord.team).toBe(0);
    // An enemy scout rides to the waystone nearest the bot and stands there.
    const [scout] = soldiers(s, 1, 'scout', 1);
    let guarded = false;
    const log: Marked[] = [];
    for (let i = 0; i < 2 * MINUTE && !scout.dead; i++) {
      step(s, i === 0 ? [{ p: 1, c: { t: 'move', ids: [scout.id], x: a.x + 1, y: a.y + 1 } }] : []);
      for (const ev of s.events) if (ev.t === 'concord') log.push({ ...ev, tick: s.tick });
      if (memory(s)?.job === JOB_GUARD && memory(s)!.ws === a.id) guarded = true;
    }
    expect(guarded).toBe(true);
    expect(scout.dead).toBe(true);
    // The waystone is the bot's again (or never stopped being it), with its countdown running.
    run(s, 30 * TICK_RATE, log);
    expect(a.owner).toBe(0);
    expect(s.concord.team).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('a Medium bot with idle soldiers takes the waystones on its side of the map', () => {
    const s = game(2);
    const st = s.map.starts;
    const mineSide = stones(s).filter((w) => d2(w, st[0].x, st[0].y) < d2(w, st[1].x, st[1].y));
    expect(mineSide.length).toBeGreaterThan(0);
    soldiers(s, 0, 'militia', 6);
    let claimed = false;
    run(s, 3 * MINUTE, [], () => {
      if (memory(s)?.job === JOB_CLAIM) claimed = true;
      return mineSide.every((w) => w.owner === 0);
    });
    expect(claimed).toBe(true);
    for (const w of mineSide) expect(w.owner).toBe(0);
    // The waystones on the enemy's side are not its business.
    for (const w of stones(s)) if (mineSide.indexOf(w) < 0) expect(w.owner).not.toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('leave a match without Concord alone, and play the same from a snapshot taken during a job', () => {
    // Concord off: the bots never even make room for the memory.
    const off = game(3, 0);
    const [, ob, oc] = byDistance(off, 0);
    give(ob, 1);
    give(oc, 1);
    soldiers(off, 0, 'militia', 8);
    run(off, 2 * MINUTE);
    expect(off.players[0].aiState).toBeTruthy();
    expect(memory(off)).toBeUndefined();
    expect(off.rt.errors).toBe(0);

    const make = () => {
      const s = game(3);
      const [, b, c] = byDistance(s, 0);
      give(b, 1);
      give(c, 1);
      soldiers(s, 0, 'militia', 8);
      return s;
    };
    const one = make();
    const two = make();
    // Run until soldiers are on their way to break the countdown, then take a snapshot.
    run(one, 2 * MINUTE, [], () => memory(one)?.job === JOB_BREAK && one.tick % 7 === 3);
    run(two, one.tick - two.tick);
    expect(memory(one)?.job).toBe(JOB_BREAK);
    expect(hashState(two)).toBe(hashState(one));
    const copy = deserializeState(serializeState(one));
    expect(hashState(copy)).toBe(hashState(one));
    run(one, MINUTE);
    run(copy, MINUTE);
    run(two, MINUTE);
    expect(hashState(copy)).toBe(hashState(one));
    expect(hashState(two)).toBe(hashState(one));
    expect(concordLeft(one)).toBe(concordLeft(copy));
    expect(one.rt.errors + copy.rt.errors).toBe(0);
  });

  it('give soldiers on a job no other orders: no flip-flopping between the waystone and the rally point', () => {
    const s = game(3);
    const [, b, c] = byDistance(s, 0);
    give(b, 1);
    give(c, 1);
    soldiers(s, 0, 'militia', 8);
    run(s, 2 * MINUTE, [], () => memory(s)?.job === JOB_BREAK);
    const cc = memory(s)!;
    expect(cc.job).toBe(JOB_BREAK);
    const ws = s.rt.byId.get(cc.ws)!;
    // Over the next minute, count the new move orders each soldier on the job is given, and where they lead.
    const last = new Map<number, unknown>();
    const moves = new Map<number, number>();
    let elsewhere = 0;
    for (let i = 0; i < MINUTE; i++) {
      step(s, []);
      const now = memory(s)!;
      if (now.job !== JOB_BREAK || now.ws !== ws.id) break;
      for (const id of now.ids) {
        const u = s.rt.byId.get(id);
        if (!u) continue;
        const o = u.order;
        if (o && o !== last.get(id) && o.t === 'move') {
          moves.set(id, (moves.get(id) ?? 0) + 1);
          if ((o.x - ws.x) * (o.x - ws.x) + (o.y - ws.y) * (o.y - ws.y) > 8 * 8) elsewhere++;
        }
        last.set(id, o);
      }
    }
    expect(moves.size).toBeGreaterThan(0);
    for (const n of moves.values()) expect(n).toBeLessThanOrEqual(3);
    expect(elsewhere).toBe(0);
    expect(s.rt.errors).toBe(0);
  });
});
