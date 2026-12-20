// The attack-move as a player gives it: soldiers walk to a place and fight
// what they meet on the way. Plain arithmetic, kept apart from session.ts so
// that it can be tested without a browser (tests/attack_move.test.ts).
//
// It used to have one way in: the Attack-move button (A), then a left click.
// That is two steps with the hand that selects, for the order a player gives
// most often once there is an army, and the button that gives every other
// order, the right one, called it off. So there are three ways now:
//
//   A, then left click   the button, as before;
//   Ctrl + right click   the same order in one go, with nothing to arm;
//   the right click      for players who turn the setting on
//                        (settings.attackMove): every march of their soldiers
//                        is an attack-move then, and Ctrl + right click is
//                        the plain walk that takes soldiers out of a fight.
//
// Nothing here is the simulation's: all three send the `move` command with
// `am`, which it has always had.

import type { Command } from '../sim';

/**
 * Whether a right click sends soldiers on an attack-move. `setting` is what
 * the player chose for the plain right click, and Ctrl (or Cmd) held with the
 * click turns that round, so that both orders are always one click away.
 */
export function fights(setting: boolean, ctrl: boolean): boolean {
  return setting !== ctrl;
}

/**
 * The order that walks `ids` to a point: an attack-move when `fight`, and
 * otherwise the plain move, in the shape it always had.
 */
export function walkOrder(ids: number[], x: number, y: number, fight: boolean, q: boolean): Command {
  return fight ? { t: 'move', ids, x, y, am: true, q } : { t: 'move', ids, x, y, q };
}
