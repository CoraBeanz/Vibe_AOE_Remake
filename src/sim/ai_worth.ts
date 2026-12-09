// What a bot takes a soldier for.
//
// A bot weighs armies by what their soldiers cost: its own against an enemy's before it attacks, the enemy at
// its door, at a waystone, at a camp or at the beast's lair, the side its hero or its outrider would have to
// stand against, and the shares of an enemy's army that it answers. The price it counts is the unit's own,
// the one every faction starts from (`UNITS`), whoever leads the soldier. It is not what the owner paid.
//
// The two differ where a faction buys a soldier for less, as the Stormriders buy their riders. Such a
// soldier fights as anybody's does, and its owner has more of them for the same money: an army is as strong
// as its soldiers, not as its bill. Bots used to count the owner's price, in every one of these places, and
// so every bot took an army of Stormriders for a tenth to a quarter less than it was, the Stormriders' own
// bot too. Between Hard bots that was worth nine duels in a hundred to the Stormriders (docs/BALANCE.md,
// "The Stormriders"): their enemies marched on armies they could not beat, and answered riders they had
// counted too few.
//
// One thing is still counted at the owner's price, and should be: what a bot would lose. The estimates of a
// fight with a camp's guards or with the beast (campOdds(), huntOdds()) set the soldiers a party would lose
// against what the job pays, and a soldier that was cheaper to buy is cheaper to lose. Those two keep a
// function of their own for it (`paid()`), and use this one for everything that is a strength.
//
// A hero is the one soldier that is read from its player's numbers: nobody buys it, and the price there
// stands for what it is worth at its level (heroFold() in defs.ts raises it with every level).
import { FOOD, GOLD, WOOD } from './constants';
import { UNITS } from './defs';
import type { Entity, GameState } from './state';

/** What a soldier of this kind counts for in a bot's reckoning of strength: its price before any faction's discount (food, wood and gold). */
export function soldierWorth(type: string): number {
  const c = UNITS[type].cost;
  return c[FOOD] + c[WOOD] + c[GOLD];
}

/** The same for a soldier on the map, whoever leads it; and for a hero, what its level makes it worth. */
export function worthOf(state: GameState, u: Entity): number {
  if (!UNITS[u.type].hero) return soldierWorth(u.type);
  const c = state.rt.stats[u.owner].types[u.type].cost;
  return c[FOOD] + c[WOOD] + c[GOLD];
}
