// Ways to win other than conquest (src/sim/victory.ts): Concord, a countdown
// for the team that holds most waystones, and Sundown, a time limit decided
// on score. Both are off by default.

import { describe, expect, it } from 'vitest';
import {
  concordLeft, createGame, defaultConfig, deserializeState, Entity, GameConfig, GameState, hashState,
  normalizeConfig, playerScore, serializeState, SimEvent, step, teamScores, TICK_RATE, timeLeft, WON_BY_CONCORD,
  WON_BY_CONQUEST, WON_BY_TIME,
} from '../src/sim';

const MINUTE = 60 * TICK_RATE;

/** A match of idle human players (nobody moves, so waystones stay where the test puts them). */
function game(opts: Partial<GameConfig> = {}, teams: number[] = [0, 1]): GameState {
  const cfg = defaultConfig();
  cfg.seed = 11;
  cfg.mapType = 'steppe';
  cfg.players = teams.map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: 0 }));
  Object.assign(cfg, opts);
  return createGame(cfg);
}

const stones = (s: GameState): Entity[] => s.ents.filter((e) => e.type === 'waystone');
/** The smallest number of waystones that is "most": strictly more than half. */
const most = (s: GameState): number => Math.floor(stones(s).length / 2) + 1;

/** Make player `pid` the holder of exactly `n` waystones, as finished captures would; the rest go neutral. */
function hold(s: GameState, pid: number, n: number, keepOthers = false): void {
  let k = 0;
  for (const w of stones(s)) {
    if (k < n && (w.owner === pid || w.owner < 0 || !keepOthers)) {
      w.owner = pid;
      w.cap = 100;
      w.capBy = pid;
      k++;
    } else if (!keepOthers || w.owner === pid) {
      w.owner = -1;
      w.cap = 0;
      w.capBy = -1;
    }
  }
  expect(k).toBe(n);
}

type Marked = SimEvent & { tick: number };
function collect(s: GameState, log: Marked[]): void {
  for (const ev of s.events) if (ev.t === 'concord' || ev.t === 'sundown' || ev.t === 'win') log.push({ ...ev, tick: s.tick });
}
/** Step `ticks` times (or until somebody wins) and collect the victory events with the tick they came in. */
function run(s: GameState, ticks: number, log: Marked[] = []): Marked[] {
  for (let i = 0; i < ticks && s.winner === -1; i++) {
    step(s, []);
    collect(s, log);
  }
  return log;
}
/** A resignation the way a client sends it: as a command of the next tick. */
function resign(s: GameState, pid: number, log: Marked[] = []): Marked[] {
  step(s, [{ p: pid, c: { t: 'resign' } }]);
  collect(s, log);
  return log;
}
const kinds = (log: Marked[]): string[] => log.map((ev) => (ev.t === 'concord' ? `${ev.what}:${ev.team}` : ev.t === 'sundown' ? `sundown:${ev.what}` : `win:${ev.t === 'win' ? ev.team : ''}`));

describe('match options', () => {
  it('are off by default, and a config without them normalises to off', () => {
    const d = defaultConfig();
    expect([d.concord, d.timeLimit]).toEqual([0, 0]);
    const old = { ...d } as Partial<GameConfig>;
    delete old.concord;
    delete old.timeLimit;
    const n = normalizeConfig(old as GameConfig);
    expect([n.concord, n.timeLimit]).toEqual([0, 0]);
    const s = game();
    expect(s.config.concord).toBe(0);
    expect(s.config.timeLimit).toBe(0);
    expect(s.concord).toEqual({ team: -1, since: 0 });
    expect(s.wonBy).toBe(WON_BY_CONQUEST);
    expect(concordLeft(s)).toBe(-1);
    expect(timeLeft(s)).toBe(-1);
  });
  it('junk values are clamped: off for anything that is not a positive number, else inside the allowed range', () => {
    const base = defaultConfig();
    const norm = (patch: Record<string, unknown>) => {
      const n = normalizeConfig({ ...base, ...patch } as unknown as GameConfig);
      return [n.concord, n.timeLimit];
    };
    for (const junk of [-5, 0, NaN, 'x', null, undefined, true, {}, [], -Infinity]) {
      expect(norm({ concord: junk, timeLimit: junk })).toEqual([0, 0]);
    }
    expect(norm({ concord: 1, timeLimit: 5 })).toEqual([3, 10]);
    expect(norm({ concord: 0.5, timeLimit: 0.5 })).toEqual([3, 10]);
    expect(norm({ concord: 10.9, timeLimit: 45.7 })).toEqual([10, 45]);
    expect(norm({ concord: 99, timeLimit: 1e9 })).toEqual([30, 180]);
    expect(norm({ concord: Infinity, timeLimit: Infinity })).toEqual([30, 180]);
    // createGame() goes through the same door.
    const s = game({ concord: 500, timeLimit: -3 });
    expect([s.config.concord, s.config.timeLimit]).toEqual([30, 0]);
  });
});

describe('Concord', () => {
  it('a countdown starts only when a team holds more than half of the waystones', () => {
    const s = game({ concord: 6 });
    const total = stones(s).length;
    expect(total).toBeGreaterThanOrEqual(3);
    hold(s, 0, most(s) - 1); // half, or just under it
    let log = run(s, 60);
    expect(log).toEqual([]);
    expect(s.concord.team).toBe(-1);
    expect(concordLeft(s)).toBe(-1);
    hold(s, 0, most(s));
    log = run(s, 20);
    expect(kinds(log)).toEqual(['start:0']);
    expect(s.concord.team).toBe(0);
    expect(s.concord.since).toBe(log[0].tick);
    expect(concordLeft(s)).toBe(6 * MINUTE - (s.tick - s.concord.since));
    expect(s.winner).toBe(-1);
    expect(s.rt.errors).toBe(0);
  });
  it('resets the moment the hold breaks, and starts from the top when it is regained', () => {
    const s = game({ concord: 6 });
    hold(s, 0, most(s));
    const log = run(s, 2 * MINUTE);
    const first = s.concord.since;
    hold(s, 0, most(s) - 1);
    run(s, 10, log);
    expect(kinds(log)).toEqual(['start:0', 'five:0', 'reset:0']);
    expect(s.concord).toEqual({ team: -1, since: 0 });
    expect(concordLeft(s)).toBe(-1);
    run(s, MINUTE, log);
    hold(s, 0, most(s));
    run(s, 10, log);
    expect(kinds(log)).toEqual(['start:0', 'five:0', 'reset:0', 'start:0']);
    expect(s.concord.since).toBeGreaterThan(first + 3 * MINUTE);
    // The whole time again, not what was left of the first countdown.
    expect(concordLeft(s)).toBeGreaterThan(6 * MINUTE - 10);
    expect(s.winner).toBe(-1);
  });
  it('passes to the other team when that team takes most of the waystones', () => {
    const s = game({ concord: 6 });
    hold(s, 0, most(s));
    const log = run(s, MINUTE);
    hold(s, 1, most(s));
    run(s, 10, log);
    expect(kinds(log)).toEqual(['start:0', 'reset:0', 'start:1']);
    expect(log[1].tick).toBe(log[2].tick);
    expect(s.concord.team).toBe(1);
    expect(s.concord.since).toBe(log[2].tick);
  });
  it('wins exactly when the time runs out, with the five-minute and one-minute marks on the way', () => {
    const s = game({ concord: 6 });
    hold(s, 1, most(s));
    const log = run(s, 7 * MINUTE);
    const since = s.concord.since;
    expect(kinds(log)).toEqual(['start:1', 'five:1', 'one:1', 'win:1']);
    expect(log[1].tick).toBe(since + MINUTE);
    expect(log[2].tick).toBe(since + 5 * MINUTE);
    expect(log[3].tick).toBe(since + 6 * MINUTE);
    expect(s.winner).toBe(1);
    expect(s.wonBy).toBe(WON_BY_CONCORD);
    expect(s.tick).toBe(since + 6 * MINUTE);
    expect(concordLeft(s)).toBe(0);
    expect(s.rt.errors).toBe(0);
  });
  it('a short countdown has no five-minute mark', () => {
    const s = game({ concord: 3 });
    hold(s, 0, most(s));
    const log = run(s, 4 * MINUTE);
    expect(kinds(log)).toEqual(['start:0', 'one:0', 'win:0']);
    expect(s.wonBy).toBe(WON_BY_CONCORD);
  });
  it('does nothing when it is off, whoever holds the waystones', () => {
    const s = game();
    hold(s, 0, stones(s).length);
    const log = run(s, 4 * MINUTE);
    expect(log).toEqual([]);
    expect(s.winner).toBe(-1);
    expect(s.concord).toEqual({ team: -1, since: 0 });
    expect(s.wonBy).toBe(WON_BY_CONQUEST);
  });
  it('counts a team together, and stops counting a player who is out', () => {
    const s = game({ concord: 6 }, [0, 0, 1, 1]);
    const need = most(s);
    expect(need).toBeGreaterThanOrEqual(3);
    // Neither ally holds most alone; together they do.
    hold(s, 0, need - 1);
    hold(s, 1, 1, true);
    const log = run(s, 20);
    expect(kinds(log)).toEqual(['start:0']);
    // Player 1 resigns: the waystone goes neutral and the team is below most again.
    resign(s, 1, log);
    run(s, 20, log);
    expect(s.players[1].defeated).toBe(true);
    expect(kinds(log)).toEqual(['start:0', 'reset:0']);
    expect(s.concord.team).toBe(-1);
    expect(s.winner).toBe(-1);
  });
  it('a countdown survives a snapshot: the restored game ends on the same tick with the same hash', () => {
    const s = game({ concord: 3 });
    hold(s, 0, most(s));
    run(s, MINUTE + 7);
    expect(s.concord.team).toBe(0);
    const copy = deserializeState(serializeState(s));
    expect(copy.concord).toEqual(s.concord);
    expect(copy.config.concord).toBe(3);
    expect(hashState(copy)).toBe(hashState(s));
    for (let i = 0; i < 3 * MINUTE && s.winner === -1; i++) {
      step(s, []);
      step(copy, []);
      if (i % 200 === 0) expect(hashState(copy)).toBe(hashState(s));
    }
    expect(s.winner).toBe(0);
    expect(copy.winner).toBe(0);
    expect(copy.wonBy).toBe(WON_BY_CONCORD);
    expect(copy.tick).toBe(s.tick);
    expect(hashState(copy)).toBe(hashState(s));
  });
  it('the hash tells a countdown and a result apart', () => {
    const a = game({ concord: 6 });
    const b = game({ concord: 6 });
    expect(hashState(a)).toBe(hashState(b));
    b.concord.team = 0;
    expect(hashState(a)).not.toBe(hashState(b));
    b.concord.team = -1;
    b.concord.since = 10;
    expect(hashState(a)).not.toBe(hashState(b));
    b.concord.since = 0;
    b.wonBy = WON_BY_TIME;
    expect(hashState(a)).not.toBe(hashState(b));
  });
  it('a snapshot from before these rules existed loads with both off', () => {
    const s = game();
    const raw = JSON.parse(serializeState(s));
    delete raw.concord;
    delete raw.wonBy;
    delete raw.config.concord;
    delete raw.config.timeLimit;
    const old = deserializeState(JSON.stringify(raw));
    expect(old.concord).toEqual({ team: -1, since: 0 });
    expect(old.wonBy).toBe(WON_BY_CONQUEST);
    expect([old.config.concord, old.config.timeLimit]).toEqual([0, 0]);
    run(old, 40);
    expect(old.rt.errors).toBe(0);
    expect(hashState(old)).toBe((run(s, 40), hashState(s)));
  });
  it('bots play the same game twice with a countdown in the rules', () => {
    const play = (): GameState => {
      const cfg = defaultConfig();
      cfg.seed = 5;
      cfg.mapType = 'steppe';
      cfg.concord = 6;
      cfg.timeLimit = 30;
      cfg.players = [0, 1].map((team, i) => ({ name: `Bot ${i + 1}`, team, color: i, faction: 'valemark', ai: 2 }));
      const s = createGame(cfg);
      for (let i = 0; i < 4 * MINUTE; i++) step(s, []);
      return s;
    };
    const a = play();
    const b = play();
    expect(a.rt.errors).toBe(0);
    expect(hashState(a)).toBe(hashState(b));
    expect(a.concord).toEqual(b.concord);
  });
});

describe('Sundown', () => {
  it('when the time is up the team with the higher score wins, after marks at five minutes and one minute', () => {
    const s = game({ timeLimit: 10 });
    s.players[1].score.kills += 3;
    expect(teamScores(s)[1]).toBeGreaterThan(teamScores(s)[0]);
    expect(timeLeft(s)).toBe(10 * MINUTE);
    const log = run(s, 11 * MINUTE);
    expect(kinds(log)).toEqual(['sundown:five', 'sundown:one', 'win:1']);
    expect(log.map((ev) => ev.tick)).toEqual([5 * MINUTE, 9 * MINUTE, 10 * MINUTE]);
    expect(s.winner).toBe(1);
    expect(s.wonBy).toBe(WON_BY_TIME);
    expect(s.tick).toBe(10 * MINUTE);
    expect(timeLeft(s)).toBe(0);
    expect(s.rt.errors).toBe(0);
  });
  it('equal best scores are a draw', () => {
    const s = game({ timeLimit: 10 });
    expect(teamScores(s)[0]).toBe(teamScores(s)[1]);
    run(s, 11 * MINUTE);
    expect(teamScores(s)[0]).toBe(teamScores(s)[1]);
    expect(s.winner).toBe(-2);
    expect(s.wonBy).toBe(WON_BY_TIME);
  });
  it('a team that is out cannot win on score, but what a fallen ally did still counts', () => {
    // Teams: 0 (players 0 and 1), 1 (player 2), 2 (player 3).
    const s = game({ timeLimit: 10 }, [0, 0, 1, 2]);
    s.players[3].score.kills += 500; // the best score by far ...
    s.players[1].score.kills += 40; // ... then team 0, thanks to player 1
    s.players[2].score.kills += 20;
    run(s, 100);
    resign(s, 3); // ... but team 2 is out before the end
    resign(s, 1); // and so is player 1, whose deeds stay with team 0
    run(s, 11 * MINUTE);
    expect(s.players[3].defeated && s.players[1].defeated).toBe(true);
    const scores = teamScores(s);
    expect(scores[2]).toBeGreaterThan(scores[0]);
    expect(scores[0]).toBeGreaterThan(scores[1]);
    expect(s.winner).toBe(0);
    expect(s.wonBy).toBe(WON_BY_TIME);
  });
  it('does nothing when it is off', () => {
    const s = game();
    s.players[1].score.kills += 3;
    const log = run(s, 11 * MINUTE);
    expect(log).toEqual([]);
    expect(s.winner).toBe(-1);
  });
  it('conquest before the limit is still conquest', () => {
    const s = game({ timeLimit: 10, concord: 6 });
    run(s, 50);
    const log = resign(s, 1);
    run(s, 5, log);
    expect(kinds(log)).toEqual(['win:0']);
    expect(s.winner).toBe(0);
    expect(s.wonBy).toBe(WON_BY_CONQUEST);
  });
  it('Concord and the clock running out together: Concord is decided first', () => {
    const s = game({ timeLimit: 10, concord: 6 });
    s.players[1].score.kills += 50; // team 1 would win on score
    run(s, 4 * MINUTE - 10);
    hold(s, 0, most(s));
    const log = run(s, 7 * MINUTE);
    expect(s.concord.since).toBe(4 * MINUTE);
    expect(s.tick).toBe(10 * MINUTE);
    expect(s.winner).toBe(0);
    expect(s.wonBy).toBe(WON_BY_CONCORD);
    expect(kinds(log).filter((k) => k.startsWith('win'))).toEqual(['win:0']);
  });
});

describe('score', () => {
  it('is a whole number that grows with deeds and with what a player has', () => {
    const s = game();
    const p = s.players[0];
    const base = playerScore(s, p);
    expect(Number.isInteger(base)).toBe(true);
    expect(base).toBeGreaterThan(0);
    const bump = (change: () => void): number => {
      const before = playerScore(s, p);
      change();
      const after = playerScore(s, p);
      expect(Number.isInteger(after)).toBe(true);
      return after - before;
    };
    expect(bump(() => { p.score.kills += 1; })).toBeGreaterThan(0);
    expect(bump(() => { p.score.razed += 1; })).toBeGreaterThan(0);
    expect(bump(() => { p.score.trained += 1; })).toBeGreaterThan(0);
    expect(bump(() => { p.score.built += 1; })).toBeGreaterThan(0);
    expect(bump(() => { p.score.gathered[0] += 1000.5; })).toBeGreaterThan(0);
    expect(bump(() => { p.pop += 1; })).toBeGreaterThan(0);
    expect(bump(() => { p.age += 1; })).toBeGreaterThan(0);
    expect(bump(() => { p.techs.anything = true; })).toBeGreaterThan(0);
    expect(bump(() => { hold(s, 0, 1); })).toBeGreaterThan(0);
    // Losing units is not a deed.
    expect(bump(() => { p.score.lost += 5; })).toBe(0);
    // A team's score is the sum of its players'.
    const t = game({}, [0, 0, 1]);
    expect(teamScores(t)[0]).toBe(playerScore(t, t.players[0]) + playerScore(t, t.players[1]));
    expect(teamScores(t)[1]).toBe(playerScore(t, t.players[2]));
  });
});
