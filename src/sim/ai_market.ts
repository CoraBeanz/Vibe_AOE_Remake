// What a bot does with the Market: when it builds one, what it sells and
// buys, and when it sends an ally part of its pile. Called from think() in
// ai.ts for the levels that spend what they gather (Level.thrift). It acts
// only through applyCommand(), as a player would, and decides from the
// stockpiles and the price list alone, so it needs no random numbers.
//
// Why bots trade at all: late in a long game the gold on the map is mined
// out while food and wood keep coming in, and a bot that cannot turn the
// pile into gold stops building the units that end games.

import { applyCommand } from './commands';
import { FOOD, GOLD, TICK_RATE, WOOD } from './constants';
import { TRIBUTE_MAX, TRIBUTE_STEP } from './defs';
import type { Entity, GameState, Player } from './state';

/** The Market's share of a bot's memory: plain data kept in Player.aiState with the rest of it (hashed, in snapshots). */
export interface MarketMemory {
  /** Tick of this bot's last tribute (absent or 0: none yet). */
  trib?: number;
}

/** A bot puts up its one Market from this age on (the Citadel Age) ... */
const BUILD_AGE = 2;
/** ... once this much food and wood together is lying about beyond what it has plans for. */
const BUILD_SPARE = 600;
/** It sells while its gold is under this ... */
const SELL_GOLD_BELOW = 100;
/** ... a lot at a time, of food or wood it has this much of beyond its plans ... */
const SELL_SPARE = 800;
/** ... and never for less than this price: below it the market has been flooded and the pile is worth more kept. */
const SELL_MIN_PRICE = 35;
/** It buys food or wood only with fewer than this many in the yard ... */
const BUY_BELOW = 100;
/** ... this much gold beyond its plans ... */
const BUY_GOLD_SPARE = 600;
/** ... and a price no higher than this. */
const BUY_MAX_PRICE = 160;
/** It sends an ally a share of a resource it has more than this of beyond its plans ... */
const TRIBUTE_PILE = 2500;
/** ... when that ally has fewer than this many ... */
const TRIBUTE_NEED = 200;
/** ... this much at a time ... */
const TRIBUTE_SEND = 500;
/** ... and no more often than this (ticks). */
const TRIBUTE_EVERY = 30 * TICK_RATE;

/**
 * Is it time for this bot's Market? `markets` is how many it has (foundations
 * included), `over` the food and wood it holds beyond what it has set aside.
 */
export function marketDue(age: number, markets: number, over: number): boolean {
  return markets === 0 && age >= BUILD_AGE && over >= BUILD_SPARE;
}

/**
 * One decision at the Market: at most one lot sold or bought and at most one
 * tribute. `markets` are the bot's own (built or not), `hold` what it is
 * keeping aside by resource (the next age, villager, building).
 */
export function botMarket(state: GameState, p: Player, markets: Entity[] | undefined, hold: number[]): void {
  let market: Entity | null = null;
  if (markets) {
    for (const b of markets) {
      if (b.built && !b.dead) { market = b; break; }
    }
  }
  if (!market) return;
  const pid = p.id;
  const prices = state.market;
  const spare = (r: number): number => p.res[r] - hold[r];

  if (p.res[GOLD] < SELL_GOLD_BELOW) {
    // Short of gold with a pile that has nowhere to go: sell whichever of food and wood pays more.
    let best = -1;
    for (let r = FOOD; r <= WOOD; r++) {
      if (spare(r) <= SELL_SPARE || prices[r] < SELL_MIN_PRICE) continue;
      if (best < 0 || prices[r] > prices[best] || (prices[r] === prices[best] && spare(r) > spare(best))) best = r;
    }
    if (best >= 0) applyCommand(state, pid, { t: 'trade', id: market.id, res: best, buy: false });
  } else if (spare(GOLD) > BUY_GOLD_SPARE) {
    // Rich in gold and out of food or wood: buy the one it has less of.
    let best = -1;
    for (let r = FOOD; r <= WOOD; r++) {
      if (p.res[r] >= BUY_BELOW || prices[r] > BUY_MAX_PRICE) continue;
      if (best < 0 || p.res[r] < p.res[best]) best = r;
    }
    if (best >= 0) applyCommand(state, pid, { t: 'trade', id: market.id, res: best, buy: true });
  }

  // Tribute: the ally worst off for something this bot has a pile of.
  const mem = p.aiState as MarketMemory;
  const last = mem.trib ?? 0;
  if (last > 0 && state.tick - last < TRIBUTE_EVERY) return;
  const teams = state.rt.teams;
  let to = -1;
  let res = -1;
  let least = TRIBUTE_NEED;
  for (let r = 0; r < p.res.length; r++) {
    if (spare(r) <= TRIBUTE_PILE) continue;
    for (const q of state.players) {
      if (q.id === pid || q.defeated || teams[q.id] !== teams[pid]) continue;
      // Strictly less: ties go to the first resource and the lowest player id.
      if (q.res[r] < least) { least = q.res[r]; to = q.id; res = r; }
    }
  }
  if (to < 0) return;
  applyCommand(state, pid, { t: 'tribute', to, res, amount: Math.min(TRIBUTE_MAX, Math.floor(TRIBUTE_SEND / TRIBUTE_STEP) * TRIBUTE_STEP) });
  mem.trib = state.tick;
}
