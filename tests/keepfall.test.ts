// Keepfall, the mode without an economy (src/sim/keepfall.ts): keeps that
// muster soldiers by themselves, ages from kills, in the steps of the first
// player there or by the clock, spoils for a razed keep and a keep raised
// with them. These are the core rules; a match
// of idle human players is enough to see all of them.

import { describe, expect, it } from 'vitest';
import {
  applyCommand, BUILDINGS, canPlace, Command, createGame, defaultConfig, deserializeState, Entity, FACTION_KEYS, factionCounts, GameState, hashState, isKeepfall,
  K_BUILDING, K_UNIT, KEEPFALL_AGE_KILLS, KEEPFALL_AGE_MINUTES, KEEPFALL_FACTIONS, KEEPFALL_FIRST, KEEPFALL_FOLLOW, KEEPFALL_SPOILS,
  KEEPFALL_WAYSTONE_PCT, KEEPFALL_WORKS, keepfallAgeDue, keepfallProgress, MODE_KEYS, MODES, musterChoices, musterOf, musterPace, musterTime, normalizeConfig, refreshStats,
  researchedInKeepfall, serializeState, SimEvent,
  spawnUnit, step, STONE, TECHS, TICK_RATE, UNITS,
} from '../src/sim';
import type { AIState } from '../src/sim/ai';
import { parseClientMsg, validateCommand } from '../src/net/protocol';

const MINUTE = 60 * TICK_RATE;

/** A match of idle human players, one per entry of `teams`. */
function game(teams: number[] = [0, 1], mode = 'keepfall'): GameState {
  const cfg = defaultConfig();
  cfg.seed = 77;
  cfg.mapType = 'steppe';
  cfg.mode = mode;
  cfg.players = teams.map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: 0 }));
  return createGame(cfg);
}

const keeps = (s: GameState, pid: number): Entity[] => s.ents.filter((e) => e.k === K_BUILDING && e.type === 'keep' && e.owner === pid && !e.dead);
const units = (s: GameState, pid: number, type?: string): Entity[] => s.ents.filter((e) => e.k === K_UNIT && e.owner === pid && !e.dead && (!type || e.type === type));

/** Step `ticks` ticks, giving `cmds` to player `pid` on the first; returns every event of those ticks. */
function run(s: GameState, ticks: number, pid = 0, cmds: Command[] = []): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    step(s, i === 0 ? cmds.map((c) => ({ p: pid, c })) : []);
    for (const ev of s.events) events.push(ev);
  }
  return events;
}

/** Ticks one keep of player `pid` needs for one `unit` at the plain pace. */
const ticksFor = (s: GameState, pid: number, unit: string): number => Math.ceil(musterTime(s, pid, unit) * TICK_RATE);

/** A tile beside the first keep of `pid` where another keep can stand, `from` tiles away or more. */
function siteNear(s: GameState, pid: number, from = 6): { tx: number; ty: number } {
  const k = keeps(s, pid)[0];
  for (let d = from; d < from + 30; d++) {
    for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d]]) {
      if (canPlace(s, 'keep', k.tx + dx, k.ty + dy)) return { tx: k.tx + dx, ty: k.ty + dy };
    }
  }
  throw new Error('no place for a keep');
}

describe('keepfall: the mode setting', () => {
  it('standard is the default and an unknown mode becomes standard', () => {
    expect(MODE_KEYS[0]).toBe('standard');
    expect(MODES.keepfall.name).toBe('Keepfall');
    expect(defaultConfig().mode).toBe('standard');
    expect(normalizeConfig({ ...defaultConfig(), mode: 'nonsense' }).mode).toBe('standard');
    expect(normalizeConfig({ ...defaultConfig(), mode: 'keepfall' }).mode).toBe('keepfall');
    expect(normalizeConfig({ ...defaultConfig(), mode: 7 } as never).mode).toBe('standard');
  });

  it('a snapshot from before modes existed loads as a standard match', () => {
    const s = game([0, 1], 'standard');
    run(s, 20);
    const raw = JSON.parse(serializeState(s));
    delete raw.config.mode;
    const t = deserializeState(JSON.stringify(raw));
    expect(t.config.mode).toBe('standard');
    expect(isKeepfall(t)).toBe(false);
  });

  it('the wire accepts the room setting and the two commands, and refuses junk', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'cfg', k: 'mode', v: 'keepfall' }))).toEqual({ t: 'cfg', k: 'mode', v: 'keepfall' });
    expect(parseClientMsg(JSON.stringify({ t: 'cfg', k: 'mode', v: 'nonsense' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'cfg', k: 'mode', v: 3 }))).toBeNull();
    expect(validateCommand({ t: 'muster', ids: [5, 9], unit: 'archer' })).toEqual({ t: 'muster', ids: [5, 9], unit: 'archer' });
    expect(validateCommand({ t: 'muster', ids: [5], unit: 'dragon' })).toBeNull();
    expect(validateCommand({ t: 'muster', ids: 'all', unit: 'archer' })).toBeNull();
    expect(validateCommand({ t: 'muster', ids: [5], unit: 'toString' })).toBeNull();
    expect(validateCommand({ t: 'raise', tx: 10, ty: 12 })).toEqual({ t: 'raise', tx: 10, ty: 12 });
    expect(validateCommand({ t: 'raise', tx: 1.5, ty: 12 })).toBeNull();
    expect(validateCommand({ t: 'raise', tx: -1, ty: 12 })).toBeNull();
    expect(validateCommand({ t: 'raise', tx: 10 })).toBeNull();
  });
});

describe('keepfall: the start and the muster', () => {
  it('everyone starts with one finished keep, an outrider, and nothing else but the works behind the keep', () => {
    const s = game([0, 0, 1, 1]);
    expect(isKeepfall(s)).toBe(true);
    for (const p of s.players) {
      const k = keeps(s, p.id);
      expect(k.length).toBe(1);
      expect(k[0].built).toBe(true);
      expect(musterOf(k[0])).toBe(KEEPFALL_FIRST);
      expect(units(s, p.id).map((u) => u.type)).toEqual(['scout']);
      expect(p.res).toEqual([0, 0, 0, 0]);
      expect(p.popCap).toBe(BUILDINGS.keep.pop);
      // (The Forge and the Guildhall, where a Keepfall player researches: tests/keepfall_upgrades.test.ts.)
      expect(s.ents.filter((e) => e.owner === p.id && e.k === K_BUILDING && e.type !== 'keep').map((e) => e.type).sort()).toEqual([...KEEPFALL_WORKS].sort());
    }
  });

  it('a keep musters a soldier every price / pace seconds, for nothing', () => {
    const s = game();
    const per = ticksFor(s, 0, KEEPFALL_FIRST);
    expect(per).toBeGreaterThan(20);
    run(s, per - 2);
    expect(units(s, 0, KEEPFALL_FIRST).length).toBe(0);
    run(s, 4);
    expect(units(s, 0, KEEPFALL_FIRST).length).toBe(1);
    run(s, 2 * per + 4);
    expect(units(s, 0, KEEPFALL_FIRST).length).toBe(3);
    expect(s.players[0].res).toEqual([0, 0, 0, 0]);
    expect(s.rt.errors).toBe(0);
  });

  it('the muster stops at the population the keeps house, and goes on when there is room again', () => {
    const s = game();
    run(s, 4 * MINUTE + 30 * TICK_RATE);
    const p = s.players[0];
    expect(p.popCap).toBe(BUILDINGS.keep.pop);
    expect(p.pop).toBe(p.popCap);
    const n = units(s, 0).length;
    run(s, 20 * TICK_RATE);
    expect(units(s, 0).length).toBe(n);
    // One soldier fewer: the next one was ready and waiting, and steps out at once.
    const gone = units(s, 0, KEEPFALL_FIRST)[0];
    const newest = Math.max(...units(s, 0).map((u) => u.id));
    run(s, 2, 0, [{ t: 'delete', ids: [gone.id] }]);
    expect(gone.dead).toBe(true);
    expect(units(s, 0).length).toBe(n);
    expect(Math.max(...units(s, 0).map((u) => u.id))).toBeGreaterThan(newest);
    expect(s.rt.errors).toBe(0);
  });

  it('the owner chooses what a keep musters; a soldier of a later age is refused; switching loses the work done', () => {
    const s = game();
    const k = keeps(s, 0)[0];
    expect(musterChoices(s, 0)).toContain(KEEPFALL_FIRST);
    expect(musterChoices(s, 0)).not.toContain('villager');
    expect(musterChoices(s, 0)).not.toContain('knight');
    run(s, 1, 0, [{ t: 'muster', ids: [k.id], unit: 'knight' }]);
    expect(musterOf(k)).toBe(KEEPFALL_FIRST);
    // Somebody else's keep is not ours to set.
    run(s, 1, 0, [{ t: 'muster', ids: [keeps(s, 1)[0].id], unit: KEEPFALL_FIRST }]);
    expect(musterOf(keeps(s, 1)[0])).toBe(KEEPFALL_FIRST);
    // The Banner Age brings archers.
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[0];
    run(s, 40);
    expect(s.players[0].age).toBe(1);
    expect(musterChoices(s, 0)).toContain('archer');
    expect(k.q[0].p).toBeGreaterThan(1);
    run(s, 1, 0, [{ t: 'muster', ids: [k.id], unit: 'archer' }]);
    expect(musterOf(k)).toBe('archer');
    expect(k.q[0].p).toBeLessThan(0.2);
    const before = units(s, 0, 'archer').length;
    run(s, ticksFor(s, 0, 'archer') + 2);
    expect(units(s, 0, 'archer').length).toBe(before + 1);
    // Choosing what it already musters changes nothing.
    const p = k.q[0].p;
    run(s, 1, 0, [{ t: 'muster', ids: [k.id], unit: 'archer' }]);
    expect(k.q[0].p).toBeGreaterThan(p);
  });

  it('a keep cannot be told to stop: cancel leaves its muster alone', () => {
    const s = game();
    const k = keeps(s, 0)[0];
    run(s, 30);
    run(s, 1, 0, [{ t: 'cancel', id: k.id, idx: 0 }]);
    expect(musterOf(k)).toBe(KEEPFALL_FIRST);
    expect(k.q[0].p).toBeGreaterThan(1);
  });

  it('every waystone a player holds speeds their keeps up', () => {
    const s = game();
    run(s, 1);
    expect(musterPace(s, 0)).toBe(1);
    const stones = s.ents.filter((e) => e.type === 'waystone');
    expect(stones.length).toBeGreaterThan(1);
    for (const w of stones.slice(0, 2)) { w.owner = 0; w.cap = 100; w.capBy = 0; }
    run(s, 1);
    expect(musterPace(s, 0)).toBeCloseTo(1 + (2 * KEEPFALL_WAYSTONE_PCT) / 100, 9);
    expect(musterPace(s, 1)).toBe(1);
    // Faster keeps: more soldiers in the same time than a player without waystones.
    run(s, 3 * MINUTE);
    expect(units(s, 0).length).toBeGreaterThan(units(s, 1).length);
  });

  it('a keep takes a rally point, and its soldiers walk there as they step out', () => {
    const s = game();
    const k = keeps(s, 0)[0];
    const x = k.x + 9;
    const y = k.y + 2;
    expect(validateCommand({ t: 'rally', ids: [k.id], x, y })).toEqual({ t: 'rally', ids: [k.id], x, y });
    run(s, 1, 0, [{ t: 'rally', ids: [k.id], x, y }]);
    expect([k.rx, k.ry]).toEqual([x, y]);
    // Another player's rally order does nothing to it.
    run(s, 1, 1, [{ t: 'rally', ids: [k.id], x: 3, y: 3 }]);
    expect([k.rx, k.ry]).toEqual([x, y]);
    run(s, 3 * ticksFor(s, 0, KEEPFALL_FIRST) + 10 * TICK_RATE);
    const soldiers = units(s, 0, KEEPFALL_FIRST);
    expect(soldiers.length).toBeGreaterThanOrEqual(3);
    // The first ones out have arrived by now, and none of them stands at the door.
    const near = soldiers.filter((u) => Math.abs(u.x - x) < 3 && Math.abs(u.y - y) < 3);
    expect(near.length).toBeGreaterThanOrEqual(2);
    expect(s.rt.errors).toBe(0);
  });
});

describe('keepfall: ages', () => {
  it('kills bring the next age, with the technologies that come with it and no age-up of the future', () => {
    const s = game();
    run(s, 5);
    expect(keepfallProgress(s, 0)).toEqual({ kills: 0, need: KEEPFALL_AGE_KILLS[0], atTick: KEEPFALL_AGE_MINUTES[0] * MINUTE, first: 0 });
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[0] - 1;
    run(s, 2);
    expect(s.players[0].age).toBe(0);
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[0];
    const events = run(s, 2);
    expect(s.players[0].age).toBe(1);
    expect(s.players[1].age).toBe(0);
    expect(events.filter((e) => e.t === 'age')).toEqual([{ t: 'age', owner: 0, age: 1 }]);
    for (const key in TECHS) {
      const t = TECHS[key];
      // (What the Forge and the Guildhall research is the player's to order: the age only opens it. And
      // Spies are bought for what the enemy has left, and no age brings them: tests/spies.test.ts.)
      const due = researchedInKeepfall(key) || t.perVillager ? false : t.toAge !== undefined ? t.toAge <= 1 : (t.age ?? 0) <= 1;
      expect(!!s.players[0].techs[key], key).toBe(due);
    }
    expect(s.players[1].techs.age2).toBeFalsy();
    // Enough kills for two ages at once: both arrive.
    s.players[1].score.kills = KEEPFALL_AGE_KILLS[1];
    run(s, 2);
    expect(s.players[1].age).toBe(2);
    expect(s.rt.errors).toBe(0);
  });

  it('the clock brings an age to whoever is still behind', () => {
    const s = game();
    run(s, KEEPFALL_AGE_MINUTES[0] * MINUTE - 1);
    expect(s.players.map((p) => p.age)).toEqual([0, 0]);
    run(s, 2);
    expect(s.players.map((p) => p.age)).toEqual([1, 1]);
    expect(keepfallProgress(s, 0).need).toBe(KEEPFALL_AGE_KILLS[1]);
    expect(keepfallProgress(s, 0).atTick).toBe(KEEPFALL_AGE_MINUTES[1] * MINUTE);
    // It came to both at once, so nobody was ahead: the record of who was first holds the tick all the same.
    expect(s.kfAges).toEqual([KEEPFALL_AGE_MINUTES[0] * MINUTE, 0, 0]);
  });

  it('everyone follows the first player into an age a fixed time later', () => {
    const s = game([0, 1, 1]);
    run(s, 5);
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[0];
    run(s, 1);
    const at = s.tick;
    expect(s.players.map((p) => p.age)).toEqual([1, 0, 0]);
    expect(s.kfAges).toEqual([at, 0, 0]);
    // The others can read when it comes to them, and who is behind is told that somebody is there.
    const due = at + KEEPFALL_FOLLOW * TICK_RATE;
    expect(due).toBeLessThan(KEEPFALL_AGE_MINUTES[0] * MINUTE);
    expect(keepfallAgeDue(s, 0)).toBe(due);
    expect(keepfallProgress(s, 1)).toEqual({ kills: 0, need: KEEPFALL_AGE_KILLS[0], atTick: due, first: at });
    // The first player's own next age has no leader yet: kills or the clock.
    expect(keepfallProgress(s, 0)).toEqual({ kills: KEEPFALL_AGE_KILLS[0], need: KEEPFALL_AGE_KILLS[1], atTick: KEEPFALL_AGE_MINUTES[1] * MINUTE, first: 0 });
    run(s, due - s.tick - 1);
    expect(s.players.map((p) => p.age)).toEqual([1, 0, 0]);
    const events = run(s, 1);
    expect(s.tick).toBe(due);
    expect(s.players.map((p) => p.age)).toEqual([1, 1, 1]);
    expect(events.filter((e) => e.t === 'age')).toEqual([{ t: 'age', owner: 1, age: 1 }, { t: 'age', owner: 2, age: 1 }]);
    // Following is not being first: the record stands.
    expect(s.kfAges).toEqual([at, 0, 0]);
    expect(s.players[1].techs.age2).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a follower is never more than that time behind, even two ages back, and the clock still comes first when it is nearer', () => {
    const s = game([0, 1]);
    run(s, 5);
    // Player 0 runs through two ages within a minute.
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[0];
    run(s, 1);
    const banner = s.tick;
    run(s, 40 * TICK_RATE);
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[1];
    run(s, 1);
    const citadel = s.tick;
    expect(s.players.map((p) => p.age)).toEqual([2, 0]);
    expect(s.kfAges).toEqual([banner, citadel, 0]);
    run(s, banner + KEEPFALL_FOLLOW * TICK_RATE - s.tick);
    expect(s.players[1].age).toBe(1);
    run(s, citadel + KEEPFALL_FOLLOW * TICK_RATE - s.tick - 1);
    expect(s.players[1].age).toBe(1);
    run(s, 1);
    expect(s.players[1].age).toBe(2);
    // The Crown Age: the first player gets there shortly before the clock would bring it to everyone.
    const clock = KEEPFALL_AGE_MINUTES[2] * MINUTE;
    run(s, clock - 10 * TICK_RATE - s.tick);
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[2];
    run(s, 1);
    expect(s.players.map((p) => p.age)).toEqual([3, 2]);
    expect(keepfallAgeDue(s, 2)).toBe(clock);
    expect(keepfallProgress(s, 1).atTick).toBe(clock);
    run(s, clock - s.tick);
    expect(s.players.map((p) => p.age)).toEqual([3, 3]);
    // In the last age there is nothing left to wait for.
    expect(keepfallProgress(s, 1)).toEqual({ kills: 0, need: 0, atTick: 0, first: 0 });
    expect(s.rt.errors).toBe(0);
  });

  it('who was first is part of the state: it is hashed, a snapshot carries it, and an old snapshot has nobody on record', () => {
    const s = game([0, 1]);
    run(s, 5);
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[0];
    run(s, 30 * TICK_RATE);
    const t = deserializeState(serializeState(s));
    expect(t.kfAges).toEqual(s.kfAges);
    expect(hashState(t)).toBe(hashState(s));
    // Both go on to the same tick at which player 1 follows.
    run(s, KEEPFALL_FOLLOW * TICK_RATE);
    run(t, KEEPFALL_FOLLOW * TICK_RATE);
    expect(t.players[1].age).toBe(1);
    expect(hashState(t)).toBe(hashState(s));
    // A difference in the record is a difference in the hash ...
    const h = hashState(s);
    s.kfAges[1] = 77;
    expect(hashState(s)).not.toBe(h);
    s.kfAges[1] = 0;
    expect(hashState(s)).toBe(h);
    // ... and a snapshot from before the record existed loads with nobody on it: ages come by kills and the clock.
    const raw = JSON.parse(serializeState(s));
    delete raw.kfAges;
    const old = deserializeState(JSON.stringify(raw));
    expect(old.kfAges).toEqual([0, 0, 0]);
    expect(keepfallProgress(old, 1).atTick).toBe(KEEPFALL_AGE_MINUTES[1] * MINUTE);
  });

  it('a standard match keeps no such record', () => {
    const s = game([0, 1], 'standard');
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[2];
    run(s, 40);
    expect(s.players[0].age).toBe(0);
    expect(s.kfAges).toEqual([0, 0, 0]);
  });
});

describe('keepfall: spoils, raising a keep, and losing the last one', () => {
  it('raise is refused without the stone and where a keep cannot stand', () => {
    const s = game();
    const k = keeps(s, 0)[0];
    const site = siteNear(s, 0);
    let events = run(s, 1, 0, [{ t: 'raise', ...site }]);
    expect(keeps(s, 0).length).toBe(1);
    expect(events.some((e) => e.t === 'note' && e.player === 0)).toBe(true);
    s.players[0].res[STONE] = BUILDINGS.keep.cost[STONE];
    events = run(s, 1, 0, [{ t: 'raise', tx: k.tx, ty: k.ty }]);
    expect(keeps(s, 0).length).toBe(1);
    expect(s.players[0].res[STONE]).toBe(BUILDINGS.keep.cost[STONE]);
  });

  it('a raised keep is paid in stone, builds itself, takes the muster of the first keep and houses more soldiers', () => {
    const s = game();
    s.players[0].score.kills = KEEPFALL_AGE_KILLS[0];
    const first = keeps(s, 0)[0];
    run(s, 2, 0, [{ t: 'muster', ids: [first.id], unit: 'spearman' }]);
    run(s, 1, 0, [{ t: 'muster', ids: [first.id], unit: 'archer' }]);
    expect(musterOf(first)).toBe('archer');
    s.players[0].res[STONE] = BUILDINGS.keep.cost[STONE] + 50;
    run(s, 1, 0, [{ t: 'raise', ...siteNear(s, 0) }]);
    expect(keeps(s, 0).length).toBe(2);
    const second = keeps(s, 0)[1];
    expect(second.built).toBe(false);
    expect(s.players[0].res[STONE]).toBe(50);
    expect(s.players[0].popCap).toBe(BUILDINGS.keep.pop);
    expect(units(s, 0, 'villager').length).toBe(0);
    run(s, BUILDINGS.keep.time * TICK_RATE + 5);
    expect(second.built).toBe(true);
    expect(second.hp).toBeGreaterThan(BUILDINGS.keep.hp * 0.99);
    expect(s.players[0].popCap).toBe(2 * BUILDINGS.keep.pop);
    expect(musterOf(second)).toBe('archer');
    // Both keeps answer one muster command.
    run(s, 1, 0, [{ t: 'muster', ids: [first.id, second.id], unit: 'spearman' }]);
    expect(keeps(s, 0).map(musterOf)).toEqual(['spearman', 'spearman']);
    expect(s.rt.errors).toBe(0);
  });

  it('razing a finished keep pays its stone to the razer; an unfinished one pays nothing', () => {
    const s = game([0, 1, 1]);
    // Player 3 founds a second keep far from the arrows of the first, and rams of player 1 knock it down unfinished
    // (a foundation gains hit points as it rises, so it takes rams even at the start).
    s.players[2].res[STONE] = BUILDINGS.keep.cost[STONE];
    run(s, 1, 2, [{ t: 'raise', ...siteNear(s, 2, 14) }]);
    const site = keeps(s, 2)[1];
    expect(site.built).toBe(false);
    const rams = [0, 1, 2, 3].map((i) => spawnUnit(s, 'ram', 0, site.x - 3.4, site.y - 1.5 + i));
    let events = run(s, 1, 0, [{ t: 'attack', ids: rams.map((r) => r.id), id: site.id }]);
    for (let i = 0; i < 1200 && !site.dead; i++) events = events.concat(run(s, 1));
    expect(site.dead).toBe(true);
    expect(s.players[0].res[STONE]).toBe(0);
    expect(events.some((e) => e.t === 'spoils')).toBe(false);
    expect(s.players[2].defeated).toBe(false);
    // Player 2's only keep, finished: the stone of a keep goes to the razer, and player 2 is out.
    const keep = keeps(s, 1)[0];
    keep.hp = 1;
    // (A ram strikes the last blow: a soldier at the wall would not live through the keep's volley to strike it.)
    const b = spawnUnit(s, 'ram', 0, keep.x - 3.2, keep.y);
    events = run(s, 1, 0, [{ t: 'attack', ids: [b.id], id: keep.id }]);
    for (let i = 0; i < 400 && !keep.dead; i++) events = events.concat(run(s, 1));
    expect(keep.dead).toBe(true);
    expect(events.filter((e) => e.t === 'spoils')).toEqual([{ t: 'spoils', player: 0, stone: KEEPFALL_SPOILS }]);
    expect(s.players[0].res[STONE]).toBe(KEEPFALL_SPOILS);
    expect(KEEPFALL_SPOILS).toBeGreaterThanOrEqual(BUILDINGS.keep.cost[STONE]);
    expect(s.players[1].defeated).toBe(true);
    expect(s.winner).toBe(-1); // player 3 of the same team still has a keep
    expect(s.rt.errors).toBe(0);
  });

  it('a keep is all but proof against soldiers, whatever their upgrades, and falls to rams', () => {
    /** `n` units of player 1, who is in age `age`, beside the keep of player 2 with orders to attack it. */
    const assault = (unit: string, n: number, age: number): { s: GameState; keep: Entity } => {
      const s = game();
      s.players[0].score.kills = KEEPFALL_AGE_KILLS[age - 1];
      run(s, 2);
      expect(s.players[0].age).toBe(age);
      // Whatever their upgrades: everything the Forge and the Guildhall have to give by that age as well.
      for (const k in TECHS) if (researchedInKeepfall(k) && TECHS[k].age <= age) s.players[0].techs[k] = true;
      refreshStats(s, 0);
      const keep = keeps(s, 1)[0];
      const ids: number[] = [];
      for (let i = 0; i < n; i++) ids.push(spawnUnit(s, unit, 0, keep.x - 3.2 - Math.floor(i / 20) * 0.9, keep.y - 3 + ((i % 20) / 20) * 6).id);
      run(s, 1, 0, [{ t: 'attack', ids, id: keep.id }]);
      return { s, keep };
    };
    // Forty swordsmen and forty lancers of the Crown Age: two minutes on, the keep has most of its hit points.
    for (const unit of ['militia', 'knight']) {
      const { s, keep } = assault(unit, 40, 3);
      run(s, 2 * MINUTE);
      expect(keep.dead, unit).toBe(false);
      expect(keep.hp, unit).toBeGreaterThan(BUILDINGS.keep.hp * 0.55);
      expect(s.rt.errors).toBe(0);
    }
    // Six rams of the Citadel Age: down inside seventy seconds, garrison or not.
    const { s, keep } = assault('ram', 6, 2);
    for (let i = 0; i < 70 * TICK_RATE && !keep.dead; i++) run(s, 1);
    expect(keep.dead).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a team with no keep left has lost, however many soldiers it has', () => {
    const s = game();
    run(s, MINUTE);
    expect(units(s, 1).length).toBeGreaterThan(5);
    const keep = keeps(s, 1)[0];
    keep.hp = 1;
    const a = spawnUnit(s, 'ram', 0, keep.x - 3.2, keep.y);
    run(s, 1, 0, [{ t: 'attack', ids: [a.id], id: keep.id }]);
    for (let i = 0; i < 400 && !keep.dead; i++) run(s, 1);
    expect(keep.dead).toBe(true);
    run(s, 2);
    expect(s.players[1].defeated).toBe(true);
    expect(s.winner).toBe(0);
    expect(s.rt.errors).toBe(0);
  });
});

describe('keepfall: hostile input, snapshots, and the standard game', () => {
  it('junk in muster and raise never throws and changes nothing', () => {
    const s = game();
    run(s, 10);
    const before = hashState(s);
    const junk: unknown[] = [
      { t: 'muster' },
      { t: 'muster', ids: 'x', unit: 5 },
      { t: 'muster', ids: [1e9, -5, 3.5, NaN], unit: 'nope' },
      { t: 'muster', ids: [keeps(s, 0)[0].id], unit: '__proto__' },
      { t: 'muster', ids: [keeps(s, 0)[0].id], unit: 'villager' },
      { t: 'raise' },
      { t: 'raise', tx: NaN, ty: 1e9 },
      { t: 'raise', tx: -1, ty: -1 },
      { t: 'raise', tx: '3', ty: {} },
    ];
    for (const c of junk) expect(() => applyCommand(s, 0, c as Command)).not.toThrow();
    for (const c of junk) expect(() => applyCommand(s, 99, c as Command)).not.toThrow();
    expect(hashState(s)).toBe(before);
    run(s, 5);
    expect(s.rt.errors).toBe(0);
  });

  it('a snapshot taken in the middle of a match continues bit for bit', () => {
    const s = game([0, 0, 1, 1]);
    s.players[0].res[STONE] = BUILDINGS.keep.cost[STONE];
    run(s, 2 * MINUTE, 0, [{ t: 'raise', ...siteNear(s, 0) }]);
    expect(keeps(s, 0).length).toBe(2);
    expect(keeps(s, 0)[1].built).toBe(true);
    const t = deserializeState(serializeState(s));
    expect(hashState(t)).toBe(hashState(s));
    for (let i = 0; i < 40; i++) {
      run(s, 100);
      run(t, 100);
      expect(hashState(t), `tick ${s.tick}`).toBe(hashState(s));
    }
    expect(s.players[0].age).toBe(1);
    expect(s.rt.errors + t.rt.errors).toBe(0);
  });

  it('a standard match has no keep, and the Keepfall commands do nothing in it', () => {
    const a = game([0, 1], 'standard');
    const b = game([0, 1], 'standard');
    expect(isKeepfall(a)).toBe(false);
    expect(a.ents.some((e) => e.type === 'keep')).toBe(false);
    const hall = a.ents.find((e) => e.type === 'hall' && e.owner === 0)!;
    a.players[0].res[STONE] = 5000;
    b.players[0].res[STONE] = 5000;
    run(a, 200, 0, [{ t: 'muster', ids: [hall.id], unit: 'militia' }, { t: 'raise', tx: hall.tx + 8, ty: hall.ty }]);
    run(b, 200);
    expect(hashState(a)).toBe(hashState(b));
    expect(a.ents.some((e) => e.type === 'keep')).toBe(false);
    expect(a.rt.errors).toBe(0);
  });
});

// A faction's bonuses are for the standard game. In Keepfall none of them counts (factionCounts(),
// KEEPFALL_FACTIONS in defs.ts): every keep musters the same soldiers at the same pace, and a bot draws its
// army without a look at its faction. As they were, one faction's sturdier infantry won it two Keepfall duels
// in three between equal bots (docs/BALANCE.md, "Keepfall's factions").
describe('keepfall: factions', () => {
  /** A match with a seat of every faction, on two teams: idle people, or bots of level `ai`. */
  function four(mode: string, ai = 0, seed = 77): GameState {
    const cfg = defaultConfig();
    cfg.seed = seed;
    cfg.mapType = 'steppe';
    cfg.mode = mode;
    cfg.players = FACTION_KEYS.map((faction, i) => ({ name: `P${i + 1}`, team: i % 2, color: i, faction, ai }));
    return createGame(cfg);
  }
  /** A duel between two Hard bots of the factions named. */
  function duel(fa: string, fb: string, seed: number): GameState {
    const cfg = defaultConfig();
    cfg.seed = seed;
    cfg.mapType = 'steppe';
    cfg.mode = 'keepfall';
    cfg.players = [fa, fb].map((faction, i) => ({ name: `P${i + 1}`, team: i, color: i, faction, ai: 3 }));
    return createGame(cfg);
  }

  it('the bonuses count in the standard game and not in Keepfall', () => {
    expect(KEEPFALL_FACTIONS).toBe(false);
    expect(factionCounts('keepfall')).toBe(false);
    expect(factionCounts('standard')).toBe(true);
  });

  it('every faction has the same soldiers at the same pace, in every age', () => {
    expect(FACTION_KEYS.length).toBeGreaterThan(1);
    const s = four('keepfall');
    const same = (when: string) => {
      const first = JSON.stringify(s.rt.stats[0]);
      for (const p of s.players) {
        expect(JSON.stringify(s.rt.stats[p.id]), `${p.faction}, ${when}`).toBe(first);
        for (const u of musterChoices(s, 0)) expect(musterTime(s, p.id, u), `${u} of ${p.faction}, ${when}`).toBe(musterTime(s, 0, u));
      }
    };
    same('at the start');
    // They are the numbers of no faction: the sword of the faction with the sturdier infantry is anybody's sword.
    for (const p of s.players) {
      expect(s.rt.stats[p.id].types.militia.hp, p.faction).toBe(UNITS.militia.hp);
      expect(s.rt.stats[p.id].types.knight.cost, p.faction).toEqual(UNITS.knight.cost);
    }
    // A bonus that waits for an age does not come with that age either. (The age is simply given here.)
    for (let age = 1; age <= 3; age++) {
      for (const p of s.players) {
        p.age = age;
        refreshStats(s, p.id);
      }
      same(`in age ${age}`);
      for (const p of s.players) expect(s.rt.stats[p.id].types.archer.range, `${p.faction}, age ${age}`).toBe(UNITS.archer.range);
    }
  });

  it('in the standard game the factions are what they were', () => {
    const s = four('standard');
    const vale = s.players.find((p) => p.faction === 'valemark')!;
    const storm = s.players.find((p) => p.faction === 'stormriders')!;
    expect(s.rt.stats[vale.id].types.militia.hp).toBeGreaterThan(UNITS.militia.hp);
    expect(s.rt.stats[storm.id].types.knight.cost[0]).toBeLessThan(UNITS.knight.cost[0]);
    const seen = new Set(s.players.map((p) => JSON.stringify(s.rt.stats[p.id])));
    expect(seen.size).toBe(FACTION_KEYS.length);
  });

  it('a duel between bots is the same duel whatever factions the two lead', () => {
    // Nothing in a Keepfall match knows a faction: not the soldiers, not the pace of a keep and not the army a
    // bot draws. (The hash leaves a player's faction out, so two matches that differ in nothing else agree.)
    for (const seed of [5, 6]) {
      const a = duel('valemark', 'solari', seed);
      const b = duel('stormriders', 'thornwood', seed);
      for (let m = 1; m <= 8 && a.winner === -1; m++) {
        run(a, MINUTE);
        run(b, MINUTE);
        expect(hashState(b), `seed ${seed}, minute ${m}`).toBe(hashState(a));
      }
      expect(a.tick).toBeGreaterThan(MINUTE);
      expect(a.rt.errors + b.rt.errors).toBe(0);
    }
  });

  it('a bot draws its army without a look at its faction', () => {
    // In the standard game three bots in four of a faction field the army its bonuses favour. Here the bots
    // of one faction are spread over the three armies as the dice fall.
    const drawn = [0, 0, 0];
    for (let seed = 1; seed <= 30; seed++) {
      const s = four('keepfall', 3, seed);
      run(s, 1);
      for (const p of s.players) if (p.faction === 'valemark' || p.faction === 'stormriders') drawn[(p.aiState as AIState).style]++;
    }
    expect(drawn[0] + drawn[1] + drawn[2]).toBe(60);
    for (const n of drawn) {
      expect(n).toBeGreaterThanOrEqual(10);
      expect(n).toBeLessThanOrEqual(30);
    }
  });
});
