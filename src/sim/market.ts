// The market: one set of prices for the whole match, trading against it, and
// tribute between allies. The numbers are in defs.ts (MARKET_*, TRIBUTE_*).
//
// state.market holds the gold one lot (MARKET_LOT units) of each resource is
// worth, by resource index; the gold entry is unused and stays 0. Prices are
// whole numbers and so is every amount of gold that changes hands, so there
// is nothing here for two machines to round differently.

import { K_BUILDING, GOLD, TICK_RATE } from './constants';
import {
  MARKET_BUY_PCT, MARKET_DRIFT_SECS, MARKET_LOT, MARKET_MAX, MARKET_MAX_LOTS, MARKET_MIN, MARKET_SELL_PCT, MARKET_START,
  MARKET_STEP, TRIBUTE_FEE_PCT, TRIBUTE_MAX, TRIBUTE_STEP,
} from './defs';
import type { Entity, GameState } from './state';

/** Prices at the start of a match. */
export function marketStart(): number[] {
  return MARKET_START.slice();
}

/** Can `res` be bought and sold? (Food, wood and stone can; gold is what they are traded for.) */
export function isTradable(res: unknown): res is number {
  return typeof res === 'number' && Math.floor(res) === res && res >= 0 && res < MARKET_START.length && MARKET_START[res] > 0;
}

/** Gold paid for one lot sold at `price`. */
export function sellGain(price: number): number {
  return Math.floor((price * MARKET_SELL_PCT) / 100);
}

/** Gold one lot costs when bought at `price`. */
export function buyCost(price: number): number {
  return Math.ceil((price * MARKET_BUY_PCT) / 100);
}

/** What tribute of `amount` is worth to the ally who receives it, after the fee. */
export function tributeReceived(amount: number): number {
  return Math.floor((amount * (100 - TRIBUTE_FEE_PCT)) / 100);
}

/** A finished market of player `pid`, or null. Trading and tribute both need one. */
export function builtMarket(state: GameState, pid: number): Entity | null {
  for (const e of state.ents) {
    if (e.k === K_BUILDING && e.type === 'market' && e.owner === pid && e.built && !e.dead) return e;
  }
  return null;
}

/**
 * Sell (`buy` false) or buy up to `lots` lots of `res` for player `pid`, one
 * lot at a time at the price of the moment, stopping at the first lot the
 * player cannot cover. Returns how many lots changed hands. The caller has
 * checked that the player owns a built market.
 */
export function trade(state: GameState, pid: number, res: number, buy: boolean, lots: number): number {
  const p = state.players[pid];
  const m = state.market;
  if (!p || !m || !isTradable(res)) return 0;
  const n = Math.min(MARKET_MAX_LOTS, Math.floor(lots));
  let done = 0;
  for (let i = 0; i < n; i++) {
    const price = m[res];
    if (buy) {
      const cost = buyCost(price);
      if (p.res[GOLD] < cost) break;
      p.res[GOLD] -= cost;
      p.res[res] += MARKET_LOT;
      m[res] = Math.min(MARKET_MAX, price + MARKET_STEP);
    } else {
      if (p.res[res] < MARKET_LOT) break;
      p.res[res] -= MARKET_LOT;
      p.res[GOLD] += sellGain(price);
      m[res] = Math.max(MARKET_MIN, price - MARKET_STEP);
    }
    done++;
  }
  return done;
}

/**
 * Send `amount` of `res` from player `pid` to ally `to`. The amount is cut
 * down to whole steps the sender can cover; the ally receives it less the
 * fee. Returns what was taken from the sender (0 = nothing happened). The
 * caller has checked the market, the ally and the amount's range.
 */
export function tribute(state: GameState, pid: number, to: number, res: number, amount: number): number {
  const p = state.players[pid];
  const q = state.players[to];
  if (!p || !q) return 0;
  const want = Math.min(TRIBUTE_MAX, Math.floor(amount / TRIBUTE_STEP) * TRIBUTE_STEP);
  const can = Math.floor(p.res[res] / TRIBUTE_STEP) * TRIBUTE_STEP;
  const sent = Math.min(want, can);
  if (sent <= 0) return 0;
  const got = tributeReceived(sent);
  p.res[res] -= sent;
  q.res[res] += got;
  state.events.push({ t: 'tribute', from: pid, to, res, sent, got });
  return sent;
}

/** Once a tick: every MARKET_DRIFT_SECS each price moves one point back towards where it started. */
export function updateMarket(state: GameState): void {
  if (state.tick % (MARKET_DRIFT_SECS * TICK_RATE) !== 0) return;
  const m = state.market;
  if (!m) return;
  for (let r = 0; r < m.length && r < MARKET_START.length; r++) {
    const start = MARKET_START[r];
    if (m[r] < start) m[r]++;
    else if (m[r] > start) m[r]--;
  }
}
