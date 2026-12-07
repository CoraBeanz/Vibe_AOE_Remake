// The regent: a bot that holds the seat of a player whose connection
// dropped, until they return. The server decides when (server/room.ts, and
// the network tests in tests/net.test.ts); here is the simulation's side:
// the `regent` command, what it refuses, the hash and the snapshot, and how
// the bots of src/sim/ai.ts cope with taking over in the middle of a match.

import { describe, expect, it } from 'vitest';
import {
  applyCommand, createGame, defaultConfig, deserializeState, GameState, hashState, PlayerCommand, serializeState,
  SimEvent, spawnBuilding, spawnUnit, step, TICK_RATE, canPlace,
} from '../src/sim';
import type { Command } from '../src/sim';

const MINUTE = 60 * TICK_RATE;

/** A match of idle human players, `teams[i]` being player i's team. */
function game(teams: number[] = [0, 1], ai: number[] = [], seed = 11): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = 'steppe';
  cfg.players = teams.map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: ai[i] ?? 0 }));
  return createGame(cfg);
}

/** Run one tick with these commands and return the events it raised. */
function tick(s: GameState, cmds: PlayerCommand[] = []): SimEvent[] {
  step(s, cmds);
  return s.events.slice();
}

/** A free spot for a `type` near entity `e`. */
function canPlaceNear(s: GameState, type: string, e: { x: number; y: number }): [number, number] {
  for (let r = 4; r < 20; r++) {
    for (let dx = -r; dx <= r; dx++) {
      const tx = Math.floor(e.x) + dx;
      const ty = Math.floor(e.y) + r;
      if (canPlace(s, type, tx, ty)) return [tx, ty];
    }
  }
  throw new Error(`no room for a ${type}`);
}

const regent = (p: number, level: number): PlayerCommand => ({ p, c: { t: 'regent', level } });
const regentEvents = (ev: SimEvent[]) => ev.filter((e) => e.t === 'regent');

describe('the regent command', () => {
  it("switches a person's seat to a bot of the given level and back, with an event each way", () => {
    const s = game();
    expect(s.players.map((p) => p.regent)).toEqual([false, false]);
    for (let i = 0; i < 100; i++) tick(s);
    let ev = tick(s, [regent(0, 2)]);
    expect(regentEvents(ev)).toEqual([{ t: 'regent', player: 0, on: true }]);
    expect(s.players[0]).toMatchObject({ ai: 2, regent: true });
    // It plays from that very tick: the bot's memory was made by updateAI().
    expect(s.players[0].aiState).not.toBeNull();
    for (let i = 0; i < 40; i++) tick(s);
    ev = tick(s, [regent(0, 0)]);
    expect(regentEvents(ev)).toEqual([{ t: 'regent', player: 0, on: false }]);
    expect(s.players[0]).toMatchObject({ ai: 0, regent: false, aiState: null });
    // The other seat was never touched.
    expect(s.players[1]).toMatchObject({ ai: 0, regent: false, aiState: null });
    expect(s.rt.errors).toBe(0);
  });

  it('starts a regent with an empty memory, so it decides afresh what the seat needs', () => {
    const s = game();
    for (let i = 0; i < 100; i++) tick(s); // past the first decision a bot of seat 0 would make
    tick(s, [regent(0, 3)]);
    const first = s.players[0].aiState;
    expect(first).toMatchObject({ n: 1, lost: 0, attacking: false });
    // Its patience with a weaker army runs from the takeover, not from the first tick of the match.
    expect(first.atkTick).toBe(s.tick);
    tick(s, [regent(0, 0)]);
    for (let i = 0; i < 100; i++) tick(s);
    tick(s, [regent(0, 3)]);
    expect(s.players[0].aiState).not.toBe(first);
    expect(s.players[0].aiState.n).toBe(1);
    expect(s.players[0].aiState.atkTick).toBe(s.tick);
  });

  it('refuses everything else silently', () => {
    const s = game([0, 1, 1], [0, 2, 0]);
    const before = () => s.players.map((p) => [p.ai, p.regent]);
    const start = before();
    const refused: PlayerCommand[] = [
      regent(1, 3), // a real bot's seat is never taken over ...
      regent(1, 0), // ... nor switched off
      regent(0, 0), // nothing to hand back
      regent(0, 5), // out of range
      regent(0, -1),
      regent(0, 2.5), // not a whole number
      regent(0, NaN),
      regent(0, Infinity),
      { p: 0, c: { t: 'regent', level: '2' } as unknown as Command },
      { p: 0, c: { t: 'regent' } as unknown as Command },
      { p: 0, c: { t: 'regent', level: null } as unknown as Command },
      { p: 9, c: { t: 'regent', level: 2 } }, // no such player
      { p: -1, c: { t: 'regent', level: 2 } },
      { p: 0.5, c: { t: 'regent', level: 2 } },
    ];
    const ev = tick(s, refused);
    expect(regentEvents(ev)).toEqual([]);
    expect(before()).toEqual(start);
    expect(s.players[0].aiState).toBeNull();

    // A seat a regent already holds is not taken over twice (the level stays).
    tick(s, [regent(0, 1)]);
    expect(regentEvents(tick(s, [regent(0, 4)]))).toEqual([]);
    expect(s.players[0]).toMatchObject({ ai: 1, regent: true });

    // A defeated player is never touched, either way.
    tick(s, [{ p: 2, c: { t: 'resign' } }]);
    expect(s.players[2].defeated).toBe(true);
    expect(regentEvents(tick(s, [regent(2, 2)]))).toEqual([]);
    expect(s.players[2]).toMatchObject({ ai: 0, regent: false });
    expect(s.rt.errors).toBe(0);
  });

  it('hands a seat back after the match is decided, but takes none over then', () => {
    const s = game([0, 1, 1]);
    tick(s, [regent(1, 2)]);
    tick(s, [{ p: 0, c: { t: 'resign' } }]);
    expect(s.winner).toBe(1);
    expect(regentEvents(tick(s, [regent(2, 2)]))).toEqual([]);
    expect(s.players[2].regent).toBe(false);
    expect(regentEvents(tick(s, [regent(1, 0)]))).toEqual([{ t: 'regent', player: 1, on: false }]);
    expect(s.players[1]).toMatchObject({ ai: 0, regent: false });
  });

  it('never throws on hostile input', () => {
    const s = game();
    const junk: unknown[] = [
      { t: 'regent', level: { valueOf: () => 2 } },
      { t: 'regent', level: [2] },
      { t: 'regent', level: -0 },
      { t: 'regent', level: 1e308 },
      { t: 'regent', level: 2, extra: 'x' },
      { t: 'regent', get level() { return 2; } },
    ];
    for (const c of junk) {
      expect(() => applyCommand(s, 0, c as Command)).not.toThrow();
      expect(() => applyCommand(s, 99, c as Command)).not.toThrow();
      expect(() => applyCommand(s, NaN, c as Command)).not.toThrow();
    }
    expect(() => step(s, junk.map((c) => ({ p: 1, c })) as PlayerCommand[])).not.toThrow();
    expect(s.rt.errors).toBe(0);
  });
});

describe('a regent in the hash and in a snapshot', () => {
  it('changes the hash when only the regent flag or only the level differs', () => {
    const s = game();
    const h0 = hashState(s);
    s.players[0].regent = true;
    const h1 = hashState(s);
    expect(h1).not.toBe(h0);
    s.players[0].regent = false;
    s.players[0].ai = 2;
    const h2 = hashState(s);
    expect(h2).not.toBe(h0);
    expect(h2).not.toBe(h1);
    s.players[0].ai = 0;
    expect(hashState(s)).toBe(h0);
  });

  it('continues bit for bit from a snapshot taken while a regent plays', () => {
    const s = game([0, 1], [0, 2]);
    for (let i = 0; i < 200; i++) tick(s);
    tick(s, [regent(0, 2)]);
    for (let i = 0; i < 300; i++) tick(s);
    const copy = deserializeState(serializeState(s));
    expect(copy.players[0]).toMatchObject({ ai: 2, regent: true });
    expect(hashState(copy)).toBe(hashState(s));
    for (let i = 0; i < 900; i++) {
      // The hand-back in the middle must land identically too.
      const cmds = i === 500 ? [regent(0, 0)] : [];
      tick(s, cmds);
      tick(copy, cmds);
      if (i % 100 === 99) expect(hashState(copy)).toBe(hashState(s));
    }
    expect(serializeState(copy)).toBe(serializeState(s));
    expect(s.players[0].regent).toBe(false);
    expect(s.rt.errors).toBe(0);
    expect(copy.rt.errors).toBe(0);
  });

  it('restores a snapshot from before regents existed with nobody under one', () => {
    const s = game();
    const raw = JSON.parse(serializeState(s));
    for (const p of raw.players) delete p.regent;
    const back = deserializeState(JSON.stringify(raw));
    expect(back.players.map((p) => p.regent)).toEqual([false, false]);
    expect(hashState(back)).toBe(hashState(s));
  });
});

describe('the regent as a bot that starts in the middle of a match', () => {
  /** Ten minutes of a match in which player 0 never touched anything. */
  function idleTenMinutes(): GameState {
    const s = game([0, 1], [0, 2], 7);
    for (let i = 0; i < 10 * MINUTE; i++) step(s, []);
    expect(s.players[0].defeated).toBe(false);
    return s;
  }

  it('puts an idle town to work within seconds', () => {
    const s = idleTenMinutes();
    const vils = () => s.ents.filter((e) => !e.dead && e.owner === 0 && e.type === 'villager');
    const idle = () => vils().filter((v) => !v.order && v.queue.length === 0).length;
    const n0 = vils().length;
    expect(idle()).toBe(n0); // nobody has worked for ten minutes
    tick(s, [regent(0, 2)]);
    for (let i = 0; i < 5 * TICK_RATE; i++) tick(s);
    expect(idle()).toBeLessThanOrEqual(1);
    const hall = s.ents.find((e) => !e.dead && e.owner === 0 && e.type === 'hall')!;
    const busy = hall.q.length > 0 || vils().length > n0;
    expect(busy).toBe(true);
    // Half a minute on, the first loads have come in.
    for (let i = 0; i < 25 * TICK_RATE; i++) tick(s);
    expect(s.players[0].score.gathered.some((g) => g > 0)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('copes with a town that has lost its hall', () => {
    const s = idleTenMinutes();
    const hall = s.ents.find((e) => !e.dead && e.owner === 0 && e.type === 'hall')!;
    s.players[0].res[1] = Math.max(s.players[0].res[1], 400);
    // A house keeps the player in the game once the hall is gone.
    const house = canPlaceNear(s, 'house', hall);
    spawnBuilding(s, 'house', 0, house[0], house[1], true);
    const vils = s.ents.filter((e) => !e.dead && e.owner === 0 && e.type === 'villager').map((e) => e.id);
    tick(s, [{ p: 0, c: { t: 'delete', ids: [hall.id] } }]);
    expect(s.players[0].defeated).toBe(false);
    expect(vils.length).toBeGreaterThan(0);
    tick(s, [regent(0, 2)]);
    for (let i = 0; i < 20 * TICK_RATE; i++) tick(s);
    const halls = s.ents.filter((e) => !e.dead && e.owner === 0 && e.type === 'hall');
    expect(halls.length).toBe(1); // a foundation at least, with someone building it
    expect(s.rt.errors).toBe(0);
  });
});

describe('a regent and giving up', () => {
  // The same lost position as the concession test in tests/balance.test.ts:
  // late in the match, a side with a fraction of the other's army and
  // population for eight minutes. An ordinary bot of that level resigns.
  const late = (25 + 8) * MINUTE;

  function lostPosition(players: { ai: number; team: number }[]): GameState {
    const cfg = defaultConfig();
    cfg.seed = 9;
    cfg.mapType = 'steppe';
    cfg.players = players.map((q, i) => ({ name: `P${i + 1}`, team: q.team, color: i, faction: 'valemark', ai: q.ai }));
    const s = createGame(cfg);
    const foe = players.length - 1;
    const hall = s.ents.find((e) => e.owner === foe && e.type === 'hall')!;
    for (let i = 0; i < 30; i++) spawnUnit(s, 'militia', foe, hall.x + 4 + (i % 10) * 0.7, hall.y + 4 + Math.floor(i / 10) * 0.7);
    s.tick = late;
    return s;
  }

  /** Let the bots of `pids` take stock, then pretend it has looked this bad for eight minutes, and play on. */
  function playOut(s: GameState, pids: number[]): void {
    for (let i = 0; i < 130; i++) step(s, []);
    for (const pid of pids) {
      const ai = s.players[pid].aiState as { lost: number } | null;
      if (ai) ai.lost = late - 8 * MINUTE;
    }
    for (let i = 0; i < 300 && s.winner === -1; i++) step(s, []);
    expect(s.rt.errors).toBe(0);
  }

  it('never resigns the seat, where an ordinary bot of its level would', () => {
    const bot = lostPosition([{ ai: 3, team: 0 }, { ai: 0, team: 1 }]);
    playOut(bot, [0]);
    expect(bot.players[0].defeated).toBe(true); // the control: an ordinary Hard bot gives up here

    const held = lostPosition([{ ai: 0, team: 0 }, { ai: 0, team: 1 }]);
    step(held, [regent(0, 3)]);
    playOut(held, [0]);
    expect(held.players[0]).toMatchObject({ defeated: false, ai: 3, regent: true });
    expect(held.winner).toBe(-1);
  });

  it("keeps a bot from giving up while its ally's seat is held by a regent", () => {
    const s = lostPosition([{ ai: 3, team: 0 }, { ai: 0, team: 0 }, { ai: 0, team: 1 }]);
    step(s, [regent(1, 2)]);
    playOut(s, [0, 1]);
    expect((s.players[0].aiState as { lost: number }).lost).toBe(0);
    expect(s.players[0].defeated).toBe(false);
    expect(s.players[1].defeated).toBe(false);
    expect(s.winner).toBe(-1);
  });
});
