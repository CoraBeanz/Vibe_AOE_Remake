// What a player's order can be about. Plain questions to the game state, kept
// apart from session.ts so that they can be asked without a screen
// (tests/orderbox.test.ts).

import {
  areEnemies, BEAST_AWAKE, beastPhase, BUILDINGS, campOf, Entity, GameState, isAsleep, K_BUILDING, K_UNIT, WILD, worksProof,
} from '../sim';

/**
 * Something the soldiers of player `me` can be sent at: what an enemy owns (but not what cannot be harmed: a
 * waystone, and in Keepfall an enemy's Forge and Guildhall), the
 * great beast once it is awake, and the guards of a camp (always: anybody may fight anybody's camp).
 */
export function isFoe(state: GameState, me: number, e: Entity): boolean {
  if (e.dead) return false;
  if (e.owner === WILD) {
    if (e.id === state.beast.id) return beastPhase(state) >= BEAST_AWAKE;
    return campOf(state, e.id) >= 0;
  }
  return areEnemies(state, me, e.owner) && !(e.k === K_BUILDING && (BUILDINGS[e.type].invulnerable || worksProof(state, e)));
}

/**
 * Can a right click of player `me` be about this entity? Every building can (to work on, to farm, to attack, to
 * rally at). Of the units only those there is something to say to: one to attack, and the sleeping beast, of which
 * the player is told that it sleeps. The player's own people and their allies are looked past: no order is given
 * on them, and a villager who stands behind the crown of a tree would otherwise take the click that was meant
 * for the tree, and turn "cut this tree" into "walk here".
 */
export function orderSees(state: GameState, me: number, e: Entity): boolean {
  if (e.k !== K_UNIT) return true;
  return isFoe(state, me, e) || isAsleep(state, e);
}
