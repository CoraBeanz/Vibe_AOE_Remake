// Who is on whose side, as the screen shows it.
//
// Every player has a colour of their own, which says who somebody is. In a
// team game of eight that does not say whose side they are on, so the map can
// be painted a second way, by side: you, your allies, the enemy. This file is
// the arithmetic of both, with no DOM and no renderer in it: the colour every
// player is drawn in and what a player is to whoever looks. The colours the
// seats of a new match start with are dealt by `dealColors()` in the
// simulation's match setup, which the server's rooms use as well.

import { dealColors, PLAYER_COLOR_NAMES, PLAYER_COLORS } from '../sim';

/**
 * The colours of a map painted by side, as slots of `PLAYER_COLORS`: you blue, your allies teal, every enemy red.
 * They are the first colours a new match deals to each side (`SIDE_COLORS`), so the two ways of painting the map
 * say the same thing: the cool colours are yours, the warm ones the enemy's.
 */
export const SIDE_YOU = 0;
export const SIDE_ALLY = 4;
export const SIDE_ENEMY = 1;

/** What those three colours are called, in that order, wherever a screen says so. */
export const SIDE_WORDS = [SIDE_YOU, SIDE_ALLY, SIDE_ENEMY].map((c) => PLAYER_COLOR_NAMES[c].toLowerCase());

/** What a player is to whoever looks at the screen; '' to a spectator, who is on nobody's side. */
export type Relation = 'you' | 'ally' | 'enemy' | '';

/** A player as far as a side is concerned. */
export interface Sided {
  id: number;
  team: number;
  color: number;
}

/** What player `pid` is to `viewer` (a player id, or -1 for a spectator). */
export function relationOf(players: readonly Sided[], viewer: number, pid: number): Relation {
  const me = players[viewer];
  const p = players[pid];
  if (!me || !p) return '';
  return pid === viewer ? 'you' : p.team === me.team ? 'ally' : 'enemy';
}

/** Has anybody in this match an ally? Without one there are no sides to paint: everybody else is the enemy. */
export function hasSides(players: readonly Sided[]): boolean {
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) if (players[i].team === players[j].team) return true;
  }
  return false;
}

/**
 * The colour slot every player is drawn in, by player id, written into `out` (reused, so that a frame allocates
 * nothing). Not by side: each player's own. By side: one colour for the viewer, one for the allies and one for every
 * enemy. A spectator has no side, so there the teams take the colours of the list in turn: the first blue, the second red.
 */
export function paintPlayers(out: number[], players: readonly Sided[], viewer: number, bySide: boolean): number[] {
  out.length = players.length;
  const me = players[viewer];
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (!bySide) out[i] = p.color >= 0 && p.color < PLAYER_COLORS.length ? p.color : 0;
    else if (me) out[i] = i === viewer ? SIDE_YOU : p.team === me.team ? SIDE_ALLY : SIDE_ENEMY;
    else {
      // The place of this player's team among the teams of the match, lowest team first.
      let k = 0;
      for (let t = 0; t < p.team; t++) {
        for (let j = 0; j < players.length; j++) {
          if (players[j].team === t) { k++; break; }
        }
      }
      out[i] = k % PLAYER_COLORS.length;
    }
  }
  return out;
}

/**
 * Has nobody picked a colour at these seats? True when the colours are what a new match deals (`dealColors()`), or
 * what one dealt before the sides had colours of their own (every seat the colour of its place in the list).
 */
export function untouchedColors(teams: readonly number[], colors: readonly number[]): boolean {
  const d = dealColors(teams);
  return colors.every((c, i) => c === d[i]) || colors.every((c, i) => c === i);
}
