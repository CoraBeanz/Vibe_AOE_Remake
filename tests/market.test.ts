// The market and tribute: prices that every trade moves, the market's cut,
// the fee on tribute, what a hostile client cannot do with either, and bots
// that turn a pile of food and wood into gold when the mines are spent.
// Expected sums are worked out from the constants in src/sim/defs.ts, so a
// change of numbers there does not break a test that is about the rules.

import { describe, expect, it } from 'vitest';
import {
  buyCost, canPlace, createGame, defaultConfig, deserializeState, Entity, FOOD, GameState, GOLD, hashState, K_BUILDING,
  MARKET_DRIFT_SECS, MARKET_LOT, MARKET_MAX, MARKET_MAX_LOTS, MARKET_MIN, MARKET_START, MARKET_STEP, PlayerCommand,
  rebuildBlock, refreshStats, RT_GOLD, sellGain, serializeState, SimEvent, spawnBuilding, step, STONE, TICK_RATE,
  TRIBUTE_MAX, TRIBUTE_STEP, tributeReceived, WOOD,
} from '../src/sim';

const FAC = ['valemark', 'thornwood', 'solari', 'stormriders'];

/** A 2v2 of people: players 0 and 1 against 2 and 3. Everybody starts with the same round stockpile. */
function game(ai: number[] = [0, 0, 0, 0]): GameState {
  const cfg = defaultConfig();
  cfg.seed = 21;
  cfg.mapType = 'steppe';
  cfg.players = [];
  for (let i = 0; i < 4; i++) cfg.players.push({ name: `P${i}`, team: i < 2 ? 0 : 1, color: i, faction: FAC[i], ai: ai[i] });
  const s = createGame(cfg);
  for (const p of s.players) p.res = [1000, 1000, 1000, 1000];
  return s;
}

/** A market for player `pid` on the nearest free ground by its Great Hall. */
function market(s: GameState, pid: number, built = true): Entity {
  const hall = s.ents.find((e) => e.owner === pid && e.type === 'hall')!;
  for (let r = 4; r < 20; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = hall.tx + dx;
        const ty = hall.ty + dy;
        if (canPlace(s, 'market', tx, ty)) {
          const m = spawnBuilding(s, 'market', pid, tx, ty, built);
          rebuildBlock(s);
          return m;
        }
      }
    }
  }
  throw new Error('no room for a market');
}

/** Any object as a command of player `p` (the tests send things no honest client would). */
const cmd = (p: unknown, c: unknown): PlayerCommand => ({ p, c }) as unknown as PlayerCommand;
/** One tick with these commands; returns the events of that tick. */
function send(s: GameState, ...cmds: PlayerCommand[]): SimEvent[] {
  step(s, cmds);
  return s.events.slice();
}
const stock = (s: GameState, pid: number): number[] => s.players[pid].res.slice();

describe('market: prices', () => {
  it('a match starts at the listed prices, and gold has none', () => {
    const s = game();
    expect(s.market).toEqual(MARKET_START);
    expect(s.market[GOLD]).toBe(0);
    for (const r of [FOOD, WOOD, STONE]) {
      expect(s.market[r]).toBeGreaterThanOrEqual(MARKET_MIN);
      expect(s.market[r]).toBeLessThanOrEqual(MARKET_MAX);
    }
  });

  it('a seller gets less than the price and a buyer pays more: the market takes its cut both ways', () => {
    for (let price = MARKET_MIN; price <= MARKET_MAX; price++) {
      expect(Number.isInteger(sellGain(price))).toBe(true);
      expect(Number.isInteger(buyCost(price))).toBe(true);
      expect(sellGain(price)).toBeLessThan(price);
      expect(buyCost(price)).toBeGreaterThan(price);
    }
    // Buying a lot and selling it straight back always loses gold.
    expect(buyCost(MARKET_START[FOOD])).toBeGreaterThan(sellGain(MARKET_START[FOOD] + MARKET_STEP));
  });

  it('selling a lot pays the cut price and lowers the price; buying one costs more and raises it', () => {
    const s = game();
    const m = market(s, 0);
    const p0 = MARKET_START[FOOD];
    send(s, cmd(0, { t: 'trade', id: m.id, res: FOOD, buy: false }));
    expect(stock(s, 0)).toEqual([1000 - MARKET_LOT, 1000, 1000 + sellGain(p0), 1000]);
    expect(s.market[FOOD]).toBe(p0 - MARKET_STEP);
    // The other prices do not move.
    expect(s.market[WOOD]).toBe(MARKET_START[WOOD]);
    expect(s.market[STONE]).toBe(MARKET_START[STONE]);

    send(s, cmd(0, { t: 'trade', id: m.id, res: FOOD, buy: true }));
    expect(stock(s, 0)).toEqual([1000, 1000, 1000 + sellGain(p0) - buyCost(p0 - MARKET_STEP), 1000]);
    expect(s.market[FOOD]).toBe(p0);
    expect(s.rt.errors).toBe(0);
  });

  it('several lots in one command are traded one at a time, each at the price the last one left', () => {
    const s = game();
    const m = market(s, 0);
    let price = MARKET_START[WOOD];
    let gold = 0;
    for (let i = 0; i < MARKET_MAX_LOTS; i++) { gold += sellGain(price); price -= MARKET_STEP; }
    send(s, cmd(0, { t: 'trade', id: m.id, res: WOOD, buy: false, n: MARKET_MAX_LOTS }));
    expect(stock(s, 0)).toEqual([1000, 1000 - MARKET_MAX_LOTS * MARKET_LOT, 1000 + gold, 1000]);
    expect(s.market[WOOD]).toBe(price);
  });

  it('a trade stops at the first lot the player cannot cover, and never takes a stockpile below zero', () => {
    const s = game();
    const m = market(s, 0);
    s.players[0].res = [250, 0, 0, 0];
    send(s, cmd(0, { t: 'trade', id: m.id, res: FOOD, buy: false, n: 5 }));
    expect(s.players[0].res[FOOD]).toBe(50);
    expect(s.market[FOOD]).toBe(MARKET_START[FOOD] - 2 * MARKET_STEP);
    // Gold for one lot of stone and a bit: one lot is bought.
    const one = buyCost(MARKET_START[STONE]);
    s.players[0].res = [0, 0, one + 5, 0];
    send(s, cmd(0, { t: 'trade', id: m.id, res: STONE, buy: true, n: 5 }));
    expect(s.players[0].res).toEqual([0, 0, 5, MARKET_LOT]);
    // Nothing at all to sell: nothing happens but a note to the player.
    s.players[0].res = [0, 0, 0, 0];
    const before = s.market.slice();
    const ev = send(s, cmd(0, { t: 'trade', id: m.id, res: WOOD, buy: false }));
    expect(s.players[0].res).toEqual([0, 0, 0, 0]);
    expect(s.market).toEqual(before);
    expect(ev.some((e) => e.t === 'note' && e.player === 0)).toBe(true);
    for (const r of s.players[0].res) expect(r).toBeGreaterThanOrEqual(0);
  });

  it('prices stay within their bounds however much is dumped or bought up', () => {
    const s = game();
    const m = market(s, 0);
    s.players[0].res = [100000, 0, 0, 0];
    for (let i = 0; i < 40; i++) send(s, cmd(0, { t: 'trade', id: m.id, res: FOOD, buy: false, n: 5 }));
    expect(s.market[FOOD]).toBe(MARKET_MIN);
    const gold = s.players[0].res[GOLD];
    send(s, cmd(0, { t: 'trade', id: m.id, res: FOOD, buy: false }));
    expect(s.players[0].res[GOLD]).toBe(gold + sellGain(MARKET_MIN));
    expect(s.market[FOOD]).toBe(MARKET_MIN);

    s.players[0].res = [0, 0, 1000000, 0];
    for (let i = 0; i < 40; i++) send(s, cmd(0, { t: 'trade', id: m.id, res: WOOD, buy: true, n: 5 }));
    expect(s.market[WOOD]).toBe(MARKET_MAX);
    send(s, cmd(0, { t: 'trade', id: m.id, res: WOOD, buy: true }));
    expect(s.market[WOOD]).toBe(MARKET_MAX);
  });

  it('every trade moves the price for everybody', () => {
    const s = game();
    const mine = market(s, 0);
    const theirs = market(s, 2);
    send(s, cmd(0, { t: 'trade', id: mine.id, res: FOOD, buy: false, n: 3 }));
    const low = MARKET_START[FOOD] - 3 * MARKET_STEP;
    expect(s.market[FOOD]).toBe(low);
    // The enemy buys at the price the sale left behind.
    send(s, cmd(2, { t: 'trade', id: theirs.id, res: FOOD, buy: true }));
    expect(s.players[2].res[GOLD]).toBe(1000 - buyCost(low));
  });

  it('prices drift back towards their start, one point at a time', () => {
    const s = game();
    const m = market(s, 0);
    send(s, cmd(0, { t: 'trade', id: m.id, res: FOOD, buy: false, n: 2 }), cmd(0, { t: 'trade', id: m.id, res: STONE, buy: true }));
    const food = MARKET_START[FOOD] - 2 * MARKET_STEP;
    const stone = MARKET_START[STONE] + MARKET_STEP;
    expect([s.market[FOOD], s.market[STONE]]).toEqual([food, stone]);
    const beat = MARKET_DRIFT_SECS * TICK_RATE;
    while (s.tick % beat !== 0) step(s, []);
    expect([s.market[FOOD], s.market[STONE]]).toEqual([food + 1, stone - 1]);
    for (let i = 0; i < beat; i++) step(s, []);
    expect([s.market[FOOD], s.market[STONE]]).toEqual([food + 2, stone - 2]);
    // ... and stop when they are back.
    for (let i = 0; i < beat * 8; i++) step(s, []);
    expect(s.market).toEqual(MARKET_START);
    expect(s.rt.errors).toBe(0);
  });
});

describe('market: who may trade', () => {
  it('needs a finished market of the player\'s own', () => {
    const s = game();
    const mine = market(s, 0);
    const site = market(s, 0, false);
    const allys = market(s, 1);
    const foes = market(s, 2);
    const hall = s.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
    const before = [stock(s, 0), s.market.slice()];
    for (const id of [site.id, allys.id, foes.id, hall.id, 999999, 0, -1]) {
      send(s, cmd(0, { t: 'trade', id, res: FOOD, buy: false }));
      send(s, cmd(0, { t: 'trade', id, res: WOOD, buy: true }));
    }
    expect([stock(s, 0), s.market.slice()]).toEqual(before);
    // The same commands at the real market work.
    send(s, cmd(0, { t: 'trade', id: mine.id, res: FOOD, buy: false }));
    expect(s.players[0].res[FOOD]).toBe(1000 - MARKET_LOT);
    // A player who is out of the game trades no more.
    s.players[0].defeated = true;
    send(s, cmd(0, { t: 'trade', id: mine.id, res: FOOD, buy: false }));
    expect(s.players[0].res[FOOD]).toBe(1000 - MARKET_LOT);
    expect(s.rt.errors).toBe(0);
  });

  it('gold itself cannot be traded, and junk is ignored without an error', () => {
    const s = game();
    const m = market(s, 0);
    const before = [stock(s, 0), s.market.slice()];
    const junk: unknown[] = [
      { t: 'trade', id: m.id, res: GOLD, buy: false },
      { t: 'trade', id: m.id, res: GOLD, buy: true },
      { t: 'trade', id: m.id, res: -1, buy: false },
      { t: 'trade', id: m.id, res: 4, buy: false },
      { t: 'trade', id: m.id, res: 0.5, buy: false },
      { t: 'trade', id: m.id, res: 'food', buy: false },
      { t: 'trade', id: m.id, res: NaN, buy: false },
      { t: 'trade', id: m.id, res: FOOD, buy: false, n: 0 },
      { t: 'trade', id: m.id, res: FOOD, buy: false, n: -3 },
      { t: 'trade', id: m.id, res: FOOD, buy: false, n: MARKET_MAX_LOTS + 1 },
      { t: 'trade', id: m.id, res: FOOD, buy: false, n: 1.5 },
      { t: 'trade', id: m.id, res: FOOD, buy: false, n: Infinity },
      { t: 'trade', id: m.id, res: FOOD, buy: false, n: 'all' },
      { t: 'trade', id: NaN, res: FOOD, buy: false },
      { t: 'trade', id: {}, res: FOOD, buy: false },
      { t: 'trade' },
      { t: 'tribute' },
      { t: 'tribute', to: 1, res: FOOD, amount: NaN },
      { t: 'tribute', to: 1, res: FOOD, amount: Infinity },
      { t: 'tribute', to: 1, res: FOOD, amount: -100 },
      { t: 'tribute', to: 1, res: FOOD, amount: 0 },
      { t: 'tribute', to: 1, res: FOOD, amount: TRIBUTE_STEP + 50 },
      { t: 'tribute', to: 1, res: FOOD, amount: TRIBUTE_MAX + TRIBUTE_STEP },
      { t: 'tribute', to: 1, res: 4, amount: TRIBUTE_STEP },
      { t: 'tribute', to: 1, res: -1, amount: TRIBUTE_STEP },
      { t: 'tribute', to: 1, res: 1.5, amount: TRIBUTE_STEP },
      { t: 'tribute', to: 1, res: 'wood', amount: TRIBUTE_STEP },
      { t: 'tribute', to: 1.5, res: FOOD, amount: TRIBUTE_STEP },
      { t: 'tribute', to: -1, res: FOOD, amount: TRIBUTE_STEP },
      { t: 'tribute', to: 99, res: FOOD, amount: TRIBUTE_STEP },
      { t: 'tribute', to: '1', res: FOOD, amount: TRIBUTE_STEP },
      { t: 'tribute', to: null, res: FOOD, amount: TRIBUTE_STEP },
    ];
    for (const c of junk) send(s, cmd(0, c));
    expect([stock(s, 0), s.market.slice()]).toEqual(before);
    expect(stock(s, 1)).toEqual([1000, 1000, 1000, 1000]);
    expect(s.rt.errors).toBe(0);
  });
});

describe('tribute', () => {
  it('reaches a living ally less the fee, and tells both', () => {
    const s = game();
    market(s, 0);
    const ev = send(s, cmd(0, { t: 'tribute', to: 1, res: WOOD, amount: 400 }));
    expect(stock(s, 0)).toEqual([1000, 600, 1000, 1000]);
    expect(stock(s, 1)).toEqual([1000, 1000 + tributeReceived(400), 1000, 1000]);
    expect(tributeReceived(400)).toBeLessThan(400);
    expect(tributeReceived(400)).toBeGreaterThan(0);
    expect(ev).toContainEqual({ t: 'tribute', from: 0, to: 1, res: WOOD, sent: 400, got: tributeReceived(400) });
    // Gold can be sent too, and prices are not touched by tribute.
    send(s, cmd(0, { t: 'tribute', to: 1, res: GOLD, amount: TRIBUTE_MAX }));
    expect(s.players[0].res[GOLD]).toBe(1000 - TRIBUTE_MAX);
    expect(s.players[1].res[GOLD]).toBe(1000 + tributeReceived(TRIBUTE_MAX));
    expect(s.market).toEqual(MARKET_START);
    expect(s.rt.errors).toBe(0);
  });

  it('needs a market, and goes only to an ally who is still in the game', () => {
    const s = game();
    // No market yet: nothing moves, and the player is told why.
    let ev = send(s, cmd(0, { t: 'tribute', to: 1, res: FOOD, amount: 200 }));
    expect(stock(s, 0)).toEqual([1000, 1000, 1000, 1000]);
    expect(ev.some((e) => e.t === 'note' && e.player === 0)).toBe(true);
    // A foundation is not a market.
    market(s, 0, false);
    send(s, cmd(0, { t: 'tribute', to: 1, res: FOOD, amount: 200 }));
    expect(stock(s, 0)).toEqual([1000, 1000, 1000, 1000]);
    // The receiver needs none.
    market(s, 0);
    send(s, cmd(0, { t: 'tribute', to: 1, res: FOOD, amount: 200 }));
    expect(stock(s, 0)).toEqual([800, 1000, 1000, 1000]);
    expect(stock(s, 1)).toEqual([1000 + tributeReceived(200), 1000, 1000, 1000]);
    // Not to an enemy, not to oneself.
    for (const to of [2, 3, 0]) {
      ev = send(s, cmd(0, { t: 'tribute', to, res: FOOD, amount: 200 }));
      expect(ev.some((e) => e.t === 'tribute')).toBe(false);
    }
    expect(stock(s, 0)).toEqual([800, 1000, 1000, 1000]);
    expect(stock(s, 2)).toEqual([1000, 1000, 1000, 1000]);
    // Not to an ally who has been defeated (the resources would be lost).
    s.players[1].defeated = true;
    send(s, cmd(0, { t: 'tribute', to: 1, res: FOOD, amount: 200 }));
    expect(stock(s, 0)).toEqual([800, 1000, 1000, 1000]);
    expect(s.rt.errors).toBe(0);
  });

  it('sends what the sender has, in whole steps, when asked for more', () => {
    const s = game();
    market(s, 0);
    s.players[0].res = [250, 0, 0, 0];
    send(s, cmd(0, { t: 'tribute', to: 1, res: FOOD, amount: 400 }));
    expect(s.players[0].res[FOOD]).toBe(50);
    expect(s.players[1].res[FOOD]).toBe(1000 + tributeReceived(200));
    // Under one step left: nothing is sent.
    const ev = send(s, cmd(0, { t: 'tribute', to: 1, res: FOOD, amount: 400 }));
    expect(s.players[0].res[FOOD]).toBe(50);
    expect(ev.some((e) => e.t === 'tribute')).toBe(false);
  });
});

describe('market: hash and snapshots', () => {
  it('a price is part of the state hash', () => {
    const a = game();
    const b = game();
    expect(hashState(a)).toBe(hashState(b));
    b.market[STONE]++;
    expect(hashState(a)).not.toBe(hashState(b));
  });

  it('a snapshot carries the prices and the game goes on identically from it', () => {
    const s = game();
    const m = market(s, 0);
    send(s, cmd(0, { t: 'trade', id: m.id, res: FOOD, buy: false, n: 4 }), cmd(0, { t: 'trade', id: m.id, res: STONE, buy: true, n: 2 }));
    const copy = deserializeState(serializeState(s));
    expect(copy.market).toEqual(s.market);
    expect(hashState(copy)).toBe(hashState(s));
    const beat = MARKET_DRIFT_SECS * TICK_RATE;
    for (let i = 0; i < beat + 5; i++) {
      const c = i === 7 ? [cmd(0, { t: 'trade', id: m.id, res: WOOD, buy: true }), cmd(0, { t: 'tribute', to: 1, res: GOLD, amount: 100 })] : [];
      step(s, c);
      step(copy, c);
    }
    expect(copy.market).toEqual(s.market);
    expect(hashState(copy)).toBe(hashState(s));
  });

  it('a snapshot from before the market existed gets the starting prices', () => {
    const s = game();
    const raw = JSON.parse(serializeState(s));
    delete raw.market;
    const old = deserializeState(JSON.stringify(raw));
    expect(old.market).toEqual(MARKET_START);
    for (let i = 0; i < 40; i++) step(old, []);
    expect(old.rt.errors).toBe(0);
  });
});

describe('market: bots', () => {
  it('a bot with spent mines and a pile of food and wood builds a market and comes away with gold', () => {
    // Player 0 is a Hard bot in the Citadel Age whose map has no gold left on
    // it; the others stand still. With 6,000 food and wood and no gold it
    // cannot buy siege engines or lancers: it sells some of the pile instead.
    const s = game([3, 0, 0, 0]);
    for (let i = 0; i < 20 * 60 * 3; i++) step(s, []); // let it set up its town
    const { resT, resA } = s.map;
    for (let i = 0; i < resT.length; i++) if (resT[i] === RT_GOLD) { resT[i] = 0; resA[i] = 0; }
    rebuildBlock(s);
    const p = s.players[0];
    p.age = 2;
    refreshStats(s, 0);
    let sold = 0;
    let earned = 0;
    let built = false;
    for (let i = 0; i < 20 * 60 * 6 && s.winner === -1; i++) {
      if (i % 200 === 0) { p.res[FOOD] = 6000; p.res[WOOD] = 6000; p.res[GOLD] = 0; }
      const gold = p.res[GOLD];
      const food = p.res[FOOD] + p.res[WOOD];
      step(s, []);
      // A lot sold shows as 100 less food or wood and more gold in the same tick.
      if (p.res[GOLD] > gold && p.res[FOOD] + p.res[WOOD] <= food - MARKET_LOT + 5) { sold++; earned += p.res[GOLD] - gold; }
      if (!built && s.ents.some((e) => e.k === K_BUILDING && e.owner === 0 && e.type === 'market' && e.built)) built = true;
    }
    expect(s.rt.errors).toBe(0);
    expect(built).toBe(true);
    expect(sold).toBeGreaterThanOrEqual(3);
    expect(earned).toBeGreaterThan(100);
    // It never sells the price into the ground.
    expect(Math.min(s.market[FOOD], s.market[WOOD])).toBeGreaterThanOrEqual(MARKET_MIN + 5);
  });

  it('a rich bot sends an ally in need some of its pile, and not all the time', () => {
    // Players 0 and 1 are allies: a Hard bot with a market and far more wood
    // than it can use, and a person with none.
    const s = game([3, 0, 0, 0]);
    market(s, 0);
    const p = s.players[0];
    const ally = s.players[1];
    let gifts = 0;
    let first = -1;
    let second = -1;
    for (let i = 0; i < 20 * 100; i++) {
      p.res[WOOD] = 5000;
      ally.res[WOOD] = 0;
      step(s, []);
      for (const e of s.events) {
        if (e.t !== 'tribute') continue;
        expect(e.from).toBe(0);
        expect(e.to).toBe(1);
        expect(e.res).toBe(WOOD);
        gifts++;
        if (first < 0) first = s.tick;
        else if (second < 0) second = s.tick;
      }
    }
    expect(s.rt.errors).toBe(0);
    expect(gifts).toBeGreaterThanOrEqual(2);
    // At most once every half minute.
    expect(second - first).toBeGreaterThanOrEqual(30 * TICK_RATE);
    expect(gifts).toBeLessThanOrEqual(4);
  });
});
