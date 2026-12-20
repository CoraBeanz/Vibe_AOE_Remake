// Spies: the technology that ends a match that is won.
//
// A player is out when their last building falls, and the last buildings of a beaten player are a lumberyard
// at the far end of a wood, a mining camp behind a hill and four houses, somewhere under the fog. A bot finds
// them, because a bot sees the whole map. A person does not, and a match that was decided ten minutes ago goes
// on while they look. Spies (TECHS.spies, at the Great Hall from the Banner Age) are for that: once a player
// has them, that player's team sees whatever its enemies see, every unit and every building, for the rest of
// the match (`teamSpies()`, which the fog of war asks: vision.ts).
//
// The price is the brake. It is a floor and so much more for every villager the player's enemies have at the
// moment of the order (`techPrice()`, `TechDef.perVillager`): little against a player who is beaten, and
// more gold than a match yields against a side that is whole, so nobody buys a match without fog. A price
// that follows the match cannot be read off the definitions when an order is cancelled, so the queue
// remembers what was paid (`ProdItem.paid`) and a cancel gives back exactly that.
//
// Nothing here changes what happens in a match, only what a team is shown: the fog of war is derived on each
// client and is not part of the hashed state. Bots do not research Spies (no list in ai.ts names it), and a
// match in which nobody does is, hash for hash, the match it was.

import { TechDef, techCost, UNITS } from './defs';
import type { GameState } from './state';

/** The key of the technology in TECHS, and the flag it sets on the player who has it. */
export const SPIES = 'spies';

/** Living villagers of every player who is an enemy of `pid`: what the price of Spies goes by. */
export function foeVillagers(state: GameState, pid: number): number {
  const teams = state.rt.teams;
  const team = teams[pid];
  let n = 0;
  for (const e of state.ents) {
    if (e.dead || e.owner < 0 || teams[e.owner] === team) continue;
    if (UNITS[e.type]?.canGather) n++;
    // (Villagers that shelter in a building are off the map and villagers all the same: shelter.ts.)
    for (const u of e.gar) if (UNITS[u.type]?.canGather) n++;
  }
  return n;
}

/**
 * What `t` costs player `pid` right now. For nearly every technology that is `techCost()`; one that is
 * priced by the match (`perVillager`) costs that much more for each villager the player's enemies have.
 * Everything that shows or charges a technology's price asks here. Pass `foes` when the count is at hand.
 */
export function techPrice(state: GameState, pid: number, t: TechDef, foes = -1): number[] {
  const mods = state.rt.stats[pid].mods;
  const per = t.perVillager;
  if (!per) return techCost(t, mods);
  const n = foes >= 0 ? foes : foeVillagers(state, pid);
  const out: number[] = [];
  for (let i = 0; i < t.cost.length; i++) out.push(Math.round((t.cost[i] + per[i] * n) * mods.techCost));
  return out;
}

/**
 * Does `team` see what its enemies see? True once any of its players has researched Spies, and for the rest
 * of the match: a player who falls leaves the team what was bought.
 */
export function teamSpies(state: GameState, team: number): boolean {
  const rt = state.rt;
  for (const p of state.players) {
    if (rt.teams[p.id] === team && rt.stats[p.id].mods.flags[SPIES]) return true;
  }
  return false;
}
