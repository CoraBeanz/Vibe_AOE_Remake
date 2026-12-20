// Whose side everybody is on, as the screen shows it (src/client/sides.ts).
//
// In a default 4v4 the colours used to be dealt in the order of the list, so
// the player in blue had allies in red, green and yellow, and nothing on the
// map said that a red town was a friend's. Two things answer that: a new match
// deals the cool colours to one side and the warm ones to the other, and the
// map can be painted by side, you and your allies and the enemy.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dealColors, PLAYER_COLORS, SIDE_COLORS } from '../src/sim';
import { DEFAULT_TUNING, Room } from '../server/room';
import type { Conn, Member } from '../server/room';
import { Bucket } from '../server/util';
import {
  hasSides, paintPlayers, relationOf, SIDE_ALLY, SIDE_ENEMY, SIDE_WORDS, SIDE_YOU, Sided, untouchedColors,
} from '../src/client/sides';
import { presetSeats } from '../src/client/menu';

/** Players from their teams, each in the colour of its place in the list unless `colors` says otherwise. */
function players(teams: number[], colors?: number[]): Sided[] {
  return teams.map((team, id) => ({ id, team, color: colors ? colors[id] : id }));
}

const RED = 1;

describe('sides: the colour every player is drawn in', () => {
  const four = players([0, 0, 0, 0, 1, 1, 1, 1], [5, 1, 2, 3, 4, 0, 6, 7]);

  it("is every player's own colour unless the map is painted by side", () => {
    expect(paintPlayers([], four, 0, false)).toEqual([5, 1, 2, 3, 4, 0, 6, 7]);
    // A spectator sees the same.
    expect(paintPlayers([], four, -1, false)).toEqual([5, 1, 2, 3, 4, 0, 6, 7]);
  });

  it('by side is one colour for you, one for your allies and one for every enemy, whatever they picked', () => {
    expect(paintPlayers([], four, 0, true)).toEqual([SIDE_YOU, SIDE_ALLY, SIDE_ALLY, SIDE_ALLY, SIDE_ENEMY, SIDE_ENEMY, SIDE_ENEMY, SIDE_ENEMY]);
    // The same match from a seat of the other team: the sides are the viewer's.
    expect(paintPlayers([], four, 6, true)).toEqual([SIDE_ENEMY, SIDE_ENEMY, SIDE_ENEMY, SIDE_ENEMY, SIDE_ALLY, SIDE_ALLY, SIDE_YOU, SIDE_ALLY]);
    // Three teams: both of the others are the enemy.
    expect(paintPlayers([], players([0, 0, 1, 1, 2, 2]), 2, true)).toEqual([SIDE_ENEMY, SIDE_ENEMY, SIDE_YOU, SIDE_ALLY, SIDE_ENEMY, SIDE_ENEMY]);
  });

  it('by side the three colours are three, and the enemy is red', () => {
    expect(new Set([SIDE_YOU, SIDE_ALLY, SIDE_ENEMY]).size).toBe(3);
    expect(SIDE_ENEMY).toBe(RED);
    expect(SIDE_WORDS).toEqual(['blue', 'teal', 'red']);
    // They are the first colours a new match deals to each side, so both ways of painting say the same thing.
    expect(SIDE_COLORS[0]).toContain(SIDE_YOU);
    expect(SIDE_COLORS[0]).toContain(SIDE_ALLY);
    expect(SIDE_COLORS[1]).toContain(SIDE_ENEMY);
  });

  it('gives a spectator, who has no side, one colour for each team', () => {
    expect(paintPlayers([], four, -1, true)).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    // Teams that are not numbered from 0 or in the order of the seats still take the first colours, lowest team first.
    expect(paintPlayers([], players([3, 1, 3, 1, 5]), -1, true)).toEqual([1, 0, 1, 0, 2]);
  });

  it('writes into the list it is given and never leaves a colour that is not one', () => {
    const out = [9, 9, 9, 9, 9, 9, 9, 9, 9, 9];
    expect(paintPlayers(out, four, 0, true)).toBe(out);
    expect(out.length).toBe(8);
    for (const by of [false, true]) {
      for (const viewer of [-1, 0, 7]) {
        for (const c of paintPlayers([], players([0, 0, 1, 1], [0, 99, -1, 3]), viewer, by)) expect(PLAYER_COLORS[c]).toBeDefined();
      }
    }
  });

  it('knows what a player is to whoever looks', () => {
    expect(relationOf(four, 0, 0)).toBe('you');
    expect(relationOf(four, 0, 3)).toBe('ally');
    expect(relationOf(four, 0, 4)).toBe('enemy');
    expect(relationOf(four, 5, 4)).toBe('ally');
    // A spectator is on nobody's side, and a player that is not there is nothing.
    expect(relationOf(four, -1, 0)).toBe('');
    expect(relationOf(four, 0, 8)).toBe('');
  });

  it('finds no sides where nobody has an ally', () => {
    expect(hasSides(four)).toBe(true);
    expect(hasSides(players([0, 1, 1]))).toBe(true);
    expect(hasSides(players([0, 1]))).toBe(false);
    expect(hasSides(players([0, 1, 2, 3, 4, 5, 6, 7]))).toBe(false);
  });
});

describe('sides: the colours a new match deals', () => {
  it('gives one side the cool colours and the other the warm ones', () => {
    expect(dealColors([0, 0, 0, 0, 1, 1, 1, 1])).toEqual([0, 4, 2, 5, 1, 6, 3, 7]);
    expect(dealColors([0, 0, 0, 1, 1, 1])).toEqual([0, 4, 2, 1, 6, 3]);
    expect(dealColors([0, 0, 1, 1])).toEqual([0, 4, 1, 6]);
    expect(dealColors([0, 1])).toEqual([0, 1]);
    // The lobby counts teams from 1, and seats need not be in the order of their teams.
    expect(dealColors([1, 1, 1, 1, 2, 2, 2, 2])).toEqual([0, 4, 2, 5, 1, 6, 3, 7]);
    expect(dealColors([0, 1, 0, 1])).toEqual([0, 1, 4, 6]);
    expect(dealColors([0, 1, 1, 1])).toEqual([0, 1, 6, 3]);
  });

  it('deals the colours of the list in turn where there are not two sides', () => {
    expect(dealColors([0, 1, 2, 3])).toEqual([0, 1, 2, 3]);
    expect(dealColors([0, 0, 1, 1, 2, 2])).toEqual([0, 1, 2, 3, 4, 5]);
    expect(dealColors([0, 0, 0, 0])).toEqual([0, 1, 2, 3]);
  });

  it('gives a side with more seats than colours what the other side leaves', () => {
    // Five against one: the fifth takes a colour only after the one enemy has had red.
    expect(dealColors([0, 0, 0, 0, 0, 1])).toEqual([0, 4, 2, 5, 3, 1]);
    expect(dealColors([0, 0, 0, 0, 0, 1, 1, 1])).toEqual([0, 4, 2, 5, 7, 1, 6, 3]);
  });

  it('keeps a colour that was picked, and one that already is its side\'s', () => {
    const teams = [1, 1, 1, 1, 2, 2, 2, 2];
    // A player of the first team picked red: it stays. The other side is a warm colour short, and the seat that
    // goes without takes the one colour left, the blue that the pick gave up.
    const have = [1, 4, 2, 5, 0, 6, 3, 7];
    const picked = [true, false, false, false, false, false, false, false];
    expect(dealColors(teams, { have, picked })).toEqual([1, 4, 2, 5, 0, 6, 3, 7]);
    // The same colours with nobody's pick among them: red goes back to the side it is the colour of.
    expect(dealColors(teams, { have })).toEqual([0, 4, 2, 5, 1, 6, 3, 7]);
    // Dealing again changes nothing where every seat has a colour of its side.
    const dealt = dealColors(teams);
    expect(dealColors(teams, { have: dealt })).toEqual(dealt);
    // One seat changes sides: its colour changes, and nobody else's.
    const moved = [1, 1, 1, 2, 2, 2, 2, 1];
    const again = dealColors(moved, { have: dealt, cool: 1 });
    expect(again.filter((c, i) => c !== dealt[i]).length).toBe(2);
    expect(SIDE_COLORS[1]).toContain(again[3]);
    expect(SIDE_COLORS[0]).toContain(again[7]);
    expect(new Set(again).size).toBe(8);
  });

  it('gives the cool colours to the team it is told, or to the team of the first seat', () => {
    expect(dealColors([2, 2, 1, 1])).toEqual([0, 4, 1, 6]);
    expect(dealColors([2, 2, 1, 1], { cool: 1 })).toEqual([1, 6, 0, 4]);
  });

  it('never deals a colour twice, whatever it is handed', () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    for (let round = 0; round < 400; round++) {
      const n = 2 + rnd(7);
      const teams = Array.from({ length: n }, () => 1 + rnd(1 + rnd(3)));
      const have = Array.from({ length: n }, () => rnd(11) - 2);
      const picked = Array.from({ length: n }, () => rnd(3) === 0);
      const out = dealColors(teams, { have, picked, cool: rnd(2) ? Math.min(...teams) : undefined });
      expect(new Set(out).size).toBe(n);
      for (const c of out) expect(PLAYER_COLORS[c]).toBeDefined();
      // A pick stays unless it was no colour, or two seats had picked the same one (the earlier seat keeps it).
      const firstWith = (c: number) => have.findIndex((h, j) => h === c && picked[j]);
      have.forEach((c, i) => {
        if (picked[i] && c >= 0 && c < PLAYER_COLORS.length && firstWith(c) === i) expect(out[i]).toBe(c);
      });
    }
  });

  it('never deals a colour twice, and the two sides share none', () => {
    const all = [...SIDE_COLORS[0], ...SIDE_COLORS[1]];
    expect([...all].sort((a, b) => a - b)).toEqual(PLAYER_COLORS.map((_, i) => i));
    for (const teams of [[0, 1], [0, 0, 1, 1], [0, 0, 0, 1, 1, 1], [0, 0, 0, 0, 1, 1, 1, 1], [0, 1, 2], [0, 1, 1, 1, 1]]) {
      const c = dealColors(teams);
      expect(new Set(c).size).toBe(teams.length);
    }
  });

  it("in every team preset nobody's ally is red, and the first enemy is", () => {
    for (const preset of ['1v1', '2v2', '3v3', '4v4'] as const) {
      const seats = presetSeats(preset);
      const mine = seats.filter((s) => s.team === seats[0].team);
      const theirs = seats.filter((s) => s.team !== seats[0].team);
      expect(seats[0].color).toBe(0);
      for (const s of mine) expect(SIDE_COLORS[0]).toContain(s.color);
      for (const s of theirs) expect(SIDE_COLORS[1]).toContain(s.color);
      expect(theirs[0].color).toBe(RED);
    }
    // A free-for-all has no sides: the colours of the list in turn, as ever.
    expect(presetSeats('ffa', 2, 6).map((s) => s.color)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('keeps a colour somebody picked and deals anew the ones nobody did', () => {
    // Nobody picked: going from one preset to another deals the new one's colours.
    expect(presetSeats('2v2', 2, 4, presetSeats('4v4')).map((s) => s.color)).toEqual([0, 4, 1, 6]);
    expect(presetSeats('4v4', 2, 4, presetSeats('ffa', 2, 4)).map((s) => s.color)).toEqual([0, 4, 2, 5, 1, 6, 3, 7]);
    // A setup saved before the sides had colours of their own counts as nobody's pick.
    const old = presetSeats('4v4');
    old.forEach((s, i) => { s.color = i; });
    expect(untouchedColors(old.map((s) => s.team), old.map((s) => s.color))).toBe(true);
    expect(presetSeats('4v4', 2, 4, old).map((s) => s.color)).toEqual([0, 4, 2, 5, 1, 6, 3, 7]);
    // The player took purple: it stays, every colour is still dealt once, and the seats that had theirs keep them.
    const picked = presetSeats('4v4');
    const purple = picked.findIndex((s) => s.color === 5);
    picked[purple].color = picked[0].color;
    picked[0].color = 5;
    expect(untouchedColors(picked.map((s) => s.team), picked.map((s) => s.color))).toBe(false);
    const next = presetSeats('3v3', 2, 4, picked);
    expect(next[0].color).toBe(5);
    expect(new Set(next.map((s) => s.color)).size).toBe(6);
    expect(next.map((s) => s.color)).toEqual(picked.slice(0, 6).map((s) => s.color));
  });

});

describe('sides: the colours of a room on the server', () => {
  /** A connection that takes what the server sends and keeps none of it. */
  class Quiet implements Conn {
    static next = 1;
    readonly id = Quiet.next++;
    readonly ip = '127.0.0.1';
    member: Member | null = null;
    room: Room | null = null;
    readonly cmds = new Bucket(60, 30);
    readonly chats = new Bucket(5, 0.7);
    readonly signals = new Bucket(4, 0.5);
    readonly lobby = new Bucket(400, 100);
    readonly views = new Bucket(3, 0.5);
    send(): void {}
    sendRaw(): void {}
    close(): void {}
  }

  function lobby() {
    const room = new Room({ tuning: DEFAULT_TUNING, log: { info: () => {}, warn: () => {} }, removeRoom: () => {} }, 'SIDES');
    const enter = (name: string) => {
      const m = room.join(new Quiet(), name) as Member;
      room.entered(m, true, false);
      return m;
    };
    const colors = () => room.view().seats.map((s) => s.color);
    const teams = () => room.view().seats.map((s) => s.team);
    /** Does every seat that nobody picked a colour for wear a colour of its side? */
    const sided = (except: number[] = []) => room.view().seats.every((s, i) => except.indexOf(i) >= 0 || SIDE_COLORS[s.team === 1 ? 0 : 1].indexOf(s.color) >= 0);
    return { room, enter, colors, teams, sided };
  }

  it('a new room deals its two teams the cool colours and the warm ones', () => {
    const { colors, teams, sided } = lobby();
    expect(colors()).toEqual(dealColors(teams()));
    expect(colors()).toEqual([0, 4, 2, 5, 1, 6, 3, 7]);
    expect(sided()).toBe(true);
  });

  it('a shuffle of the teams leaves each side in its colours, and a picked colour with whoever picked it', () => {
    for (let round = 0; round < 12; round++) {
      const { room, enter, colors, teams, sided } = lobby();
      const host = enter('Avery'); // seat 0
      const blake = enter('Blake'); // seat 4
      room.handle(host, { t: 'fill', level: 2 });
      // Blake takes purple, a colour of the other side.
      room.handle(blake, { t: 'set', seat: blake.seat, k: 'color', v: 5 });
      expect(colors()[blake.seat]).toBe(5);
      expect(new Set(colors()).size).toBe(8);
      for (let k = 0; k < 4; k++) {
        room.handle(host, { t: 'shuffle' });
        expect(teams().filter((t) => t === 1).length).toBe(4);
        expect(colors()[blake.seat]).toBe(5);
        expect(new Set(colors()).size).toBe(8);
        // Everybody else wears a colour of their side. Purple is one of the first team's: while Blake is on the
        // second, one seat of the first has to take what is left.
        const out = room.view().seats.filter((s, i) => i !== blake.seat && SIDE_COLORS[s.team === 1 ? 0 : 1].indexOf(s.color) < 0);
        expect(out.length).toBe(teams()[blake.seat] === 1 ? 0 : 1);
        expect(sided([blake.seat]) || teams()[blake.seat] === 2).toBe(true);
      }
    }
  });

  it('a seat that changes sides changes its colour, and nobody else does', () => {
    const { room, enter, colors, teams } = lobby();
    const host = enter('Avery');
    const before = colors();
    room.handle(host, { t: 'set', seat: 3, k: 'team', v: 2 });
    expect(teams()[3]).toBe(2);
    const after = colors();
    // Five seats on the second team and four warm colours: the seat that came over takes the one colour left.
    expect(after.filter((c, i) => c !== before[i]).length).toBe(0);
    room.handle(host, { t: 'set', seat: 7, k: 'team', v: 1 });
    const even = colors();
    expect(new Set(even).size).toBe(8);
    expect(SIDE_COLORS[1]).toContain(even[3]);
    expect(SIDE_COLORS[0]).toContain(even[7]);
    expect(even.filter((c, i) => c !== before[i]).length).toBe(2);
  });

  it('a picked colour goes with its player to another seat, and a colour nobody picked stays with the seat', () => {
    const { room, enter, colors } = lobby();
    const host = enter('Avery'); // seat 0
    const blake = enter('Blake'); // seat 4
    expect(blake.seat).toBe(4);
    // Nothing picked: Blake moves over to the first team and takes a colour of that side.
    room.handle(blake, { t: 'sit', seat: 1 });
    expect(colors()).toEqual([0, 4, 2, 5, 1, 6, 3, 7]);
    // Orange picked, then back to the second team and over again: orange comes along both times.
    room.handle(blake, { t: 'set', seat: 1, k: 'color', v: 6 });
    expect(colors()[1]).toBe(6);
    room.handle(blake, { t: 'sit', seat: 5 });
    expect(colors()[5]).toBe(6);
    room.handle(blake, { t: 'sit', seat: 2 });
    expect(colors()[2]).toBe(6);
    expect(new Set(colors()).size).toBe(8);
    // The seats Blake left are nobody's pick again. The one on the first team wears a colour of that side; the
    // one on the second is a warm colour short while Blake has orange there, and takes the one colour left.
    expect(SIDE_COLORS[0]).toContain(colors()[1]);
    expect(colors()[5]).toBe(2);
    // Blake goes to watch: orange is nobody's any more, and goes back to the side it is the colour of.
    room.handle(blake, { t: 'sit', seat: -1 });
    expect(colors()).toEqual([0, 4, 2, 5, 1, 6, 3, 7]);
    expect(host.seat).toBe(0);
    expect(colors()[0]).toBe(0);
  });
});

describe('sides: one place decides the colours of the map', () => {
  // What is drawn of a player on the map and on the minimap comes from the colours the screen worked out for the
  // frame (GameSession.tints). A place that reads a player's own colour instead would stay as it was when the map
  // is painted by side: an enemy's building in its owner's teal among red ones.
  // Any table of colours indexed by a player's own colour, however the player is reached: `PLAYER_COLORS[p.color]`,
  // `PLAYER_CSS[players[e.owner].color]`, `colors[p.color]`.
  const own = /\b(?:PLAYER_[A-Z]+|colors)\[[^\n;]*?\.color\]/g;

  it('the renderer reads a player\'s own colour in one place, its fallback', () => {
    const src = readFileSync('src/client/render/world.ts', 'utf8');
    expect(src.match(own)?.length ?? 0).toBe(1);
    expect(src).toMatch(/private tintOf\(owner: number\): number \{[^}]*this\.tints\[owner\]/);
    expect(src).toMatch(/this\.tints = f\.tints;/);
  });

  it('the minimap reads none', () => {
    const src = readFileSync('src/client/minimap.ts', 'utf8');
    expect(src.match(own)).toBeNull();
    expect(src).not.toMatch(/colors\[players\[/);
    expect(src).toMatch(/tint\[e\.owner\]/);
  });
});
