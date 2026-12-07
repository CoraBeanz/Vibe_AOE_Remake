// What a bot does in a Keepfall match (keepfall.ts): there is no economy to
// run, so think() in ai.ts is not used. Called from updateAI() on the bot's
// usual beat, inside its try/catch.
//
// Like every bot code it acts only through commands (applyCommand), keeps its
// memory in the plain AIState, and takes random numbers only from dmath.

import type { AIState, Level } from './ai';
import type { GameState, Player } from './state';

export function thinkKeepfall(state: GameState, p: Player, ai: AIState, lv: Level): void {
  // Not written yet: a bot's keeps muster their first soldier and its army only defends itself.
  void state;
  void p;
  void ai;
  void lv;
}
