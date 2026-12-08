// The wilds: the guarded camps (src/sim/wilds.ts).
//
// A camp is something a player plans for, so every rule that makes it predictable is pinned here: that its
// guards go for nobody who has not gone for them, that nothing fights them by accident or from outside their
// ring, that a roused camp fights whoever stands inside the ring and nobody else, that the guards never
// leave it and mend when it is empty, that the fallen stay fallen, who has the hoard, that the camp is back
// the same as before after a fixed time, what it takes to clear one, and that a match without camps has
// none of it.
// Where the camps lie on the maps is checked in tests/mapgen.test.ts ("guarded camps").

import { describe, expect, it } from 'vitest';
import {
  applyCommand, blockedAt, BUILDINGS, Camp, CAMP_GUARDS, CAMP_HEAL, CAMP_POST, CAMP_PRIZE, CAMP_R, CAMP_RETURN, CAMP_STONES, campGuards,
  campLeader, campOf, canAttack, canPlace, createGame, defaultConfig, deserializeState, Entity, FACTIONS, FOOD, GameState, GOLD,
  GUARD, hasCamps, hashState, inCamp, K_UNIT, LAIR_R, maxHpOf, NEUTRAL, normalizeConfig, PlayerCommand, serializeState, SimEvent,
  refreshStats, spawnBuilding, spawnUnit, Stats, statsOf, step, TECHS, TICK_RATE, UNITS, WILD,
} from '../src/sim';
import { applyDamage } from '../src/sim/combat';
import { BeastArmy, campFight } from '../scripts/arena-lib';
import { defaultRoomConfig, parseClientMsg } from '../src/net/protocol';

const FAC = Object.keys(FACTIONS);

/** A match between people (nobody acts unless the test does), with camps unless told otherwise. */
function match(camps = true, teams = [0, 1], type = 'steppe', seed = 7, wilds = false): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = type;
  cfg.wilds = wilds;
  cfg.camps = camps;
  cfg.startRes = 2;
  cfg.players = teams.map((team, i) => ({ name: `P${i}`, team, color: i, faction: FAC[i % FAC.length], ai: 0 }));
  return createGame(cfg);
}

/** The camp that was laid out for a player. */
function campFor(s: GameState, player = 0): Camp {
  const camp = s.camps.find((c) => c.home === player);
  expect(camp, `player ${player} has a camp`).toBeDefined();
  return camp!;
}

/** The guards a camp has left, by post. */
function guardsOf(s: GameState, camp: Camp): Entity[] {
  return camp.ids.filter((id) => id !== 0).map((id) => s.rt.byId.get(id)!);
}

/** The point `r` tiles from the middle of the camp, `turn` radians round from the side of its first guard (which faces home). */
function at(camp: Camp, r: number, turn = 0): [number, number] {
  const a = Math.atan2(camp.posts[1] - camp.y, camp.posts[0] - camp.x) + turn;
  return [camp.x + Math.cos(a) * r, camp.y + Math.sin(a) * r];
}

function put(s: GameState, camp: Camp, type: string, owner: number, r: number, turn = 0): Entity {
  const [x, y] = at(camp, r, turn);
  return spawnUnit(s, type, owner, x, y);
}

/** Exactly `amount` of damage to `target` from `by`, as a blow of `by` would do it. */
function hurt(s: GameState, by: Entity, target: Entity, amount: number): void {
  const stats = { ...statsOf(s, by), atk: amount, bonus: {} } as Stats;
  applyDamage(s, by.id, by.owner, stats, 'siege', 0, target);
}

const order = (p: number, ids: number[], id: number): PlayerCommand => ({ p, c: { t: 'attack', ids, id } });
const fromMiddle = (camp: Camp, e: Entity): number => Math.sqrt((e.x - camp.x) * (e.x - camp.x) + (e.y - camp.y) * (e.y - camp.y));
const fromPost = (camp: Camp, j: number, e: Entity): number => Math.sqrt((e.x - camp.posts[2 * j]) * (e.x - camp.posts[2 * j]) + (e.y - camp.posts[2 * j + 1]) * (e.y - camp.posts[2 * j + 1]));
const campEvents = (s: GameState): Extract<SimEvent, { t: 'camp' }>[] => s.events.filter((e): e is Extract<SimEvent, { t: 'camp' }> => e.t === 'camp');

/** Step until `done` says so (returns the ticks it took) or `max` ticks have passed (returns -1). */
function until(s: GameState, max: number, done: () => boolean, cmds: PlayerCommand[] = []): number {
  for (let i = 0; i < max; i++) {
    step(s, i === 0 ? cmds : []);
    if (done()) return i + 1;
  }
  return -1;
}

/** Take a unit out of the ring, to a place well away from the camp. */
function leave(camp: Camp, e: Entity): void {
  const [x, y] = at(camp, CAMP_R + 6);
  e.x = x;
  e.y = y;
  e.order = null;
  e.queue = [];
  e.path = null;
}

describe('the camps of a new match', () => {
  it('give every player a den in a ring of stones, with its guards standing round it', () => {
    const s = match(true, [0, 0, 1, 1]);
    expect(s.config.camps).toBe(true);
    expect(s.camps.length).toBe(4);
    expect(s.camps.map((c) => c.home).sort()).toEqual([0, 1, 2, 3]);
    const dens = s.ents.filter((e) => e.type === 'den');
    expect(dens.length).toBe(4);
    expect(s.ents.filter((e) => e.type === GUARD).length).toBe(4 * CAMP_GUARDS);
    s.camps.forEach((camp, c) => {
      // The den stands on the middle of the camp, nobody's and unbreakable.
      const den = dens.find((d) => Math.abs(d.x - camp.x) + Math.abs(d.y - camp.y) < 0.01)!;
      expect(den, `camp ${c}`).toBeDefined();
      expect(den.owner).toBe(NEUTRAL);
      expect(BUILDINGS.den.invulnerable).toBe(true);
      expect(BUILDINGS.denstone.invulnerable).toBe(true);
      // Its stones stand on the ring...
      const stones = s.ents.filter((e) => e.type === 'denstone' && Math.abs(fromMiddle(camp, e) - CAMP_R) < 0.8);
      expect(stones.length, `camp ${c}`).toBe(CAMP_STONES);
      for (const st of stones) expect(st.owner).toBe(NEUTRAL);
      // ...and its guards on their posts inside it: whole, of the wilds, looking away from the den.
      expect(camp.ids.length).toBe(CAMP_GUARDS);
      expect(campGuards(camp)).toBe(CAMP_GUARDS);
      camp.ids.forEach((id, j) => {
        const g = s.rt.byId.get(id)!;
        expect(g.type).toBe(GUARD);
        expect(g.owner).toBe(WILD);
        expect(g.hp).toBe(UNITS[GUARD].hp);
        expect(g.hp).toBe(maxHpOf(s, g));
        expect(fromPost(camp, j, g)).toBe(0);
        expect(Math.abs(fromMiddle(camp, g) - CAMP_POST)).toBeLessThan(0.01);
        expect(inCamp(camp, g.x, g.y)).toBe(true);
        expect(g.dx * (g.x - camp.x) + g.dy * (g.y - camp.y)).toBeGreaterThan(0);
        expect(campOf(s, g.id)).toBe(c);
      });
      // The first guard stands on the side of the base the camp was laid out for.
      const home = s.map.starts[camp.home];
      const first = s.rt.byId.get(camp.ids[0])!;
      expect(Math.hypot(first.x - home.x, first.y - home.y)).toBeLessThan(Math.hypot(camp.x - home.x, camp.y - home.y) - CAMP_POST + 0.1);
      // At rest: nothing on the books, nobody has had its hoard.
      expect(camp.hurt).toBe(0);
      expect(camp.due).toBe(0);
      expect(camp.cleared).toBe(0);
      expect(camp.by).toBe(-1);
      expect(camp.dmg.every((d) => d === 0)).toBe(true);
    });
    // No player has a guard in their numbers, and nobody's unit is counted as a guard.
    for (const p of s.players) expect(p.pop).toBe(6);
    expect(campOf(s, s.ents.find((e) => e.k === K_UNIT && e.owner === 0)!.id)).toBe(-1);
    for (let i = 0; i < 200; i++) step(s, []);
    expect(s.rt.errors).toBe(0);
  });

  it('are in a match only when it asks for them, and never in Keepfall', () => {
    const plain = match(false);
    expect(plain.config.camps).toBe(false);
    expect(plain.camps).toEqual([]);
    expect(plain.ents.some((e) => e.type === 'den' || e.type === 'denstone' || e.type === GUARD)).toBe(false);
    for (let i = 0; i < 100; i++) step(plain, []);
    expect(plain.rt.errors).toBe(0);

    const cfg = defaultConfig();
    expect(cfg.camps).toBe(false);
    expect(hasCamps(cfg)).toBe(false);
    cfg.camps = true;
    expect(hasCamps(cfg)).toBe(true);
    cfg.mode = 'keepfall';
    expect(hasCamps(cfg)).toBe(false);
    cfg.players = [0, 1].map((team, i) => ({ name: `P${i}`, team, color: i, faction: FAC[i], ai: 0 }));
    const keepfall = createGame(cfg);
    expect(keepfall.camps).toEqual([]);
    expect(keepfall.ents.some((e) => e.type === 'den' || e.type === GUARD)).toBe(false);

    // Only `true` switches them on; the menus and the lobby ask for them unless the host unticks the box.
    expect(normalizeConfig({ ...defaultConfig(), camps: true }).camps).toBe(true);
    expect(normalizeConfig({ ...defaultConfig(), camps: 1 as unknown as boolean }).camps).toBe(false);
    expect(normalizeConfig({ ...defaultConfig(), camps: undefined as unknown as boolean }).camps).toBe(false);
    expect(defaultRoomConfig().camps).toBe(true);
  });

  it('stand beside the great beast in a match that has both', () => {
    const s = match(true, [0, 0, 1, 1], 'gloamwood', 11, true);
    expect(s.beast.on).toBe(true);
    expect(s.camps.length).toBe(4);
    for (const camp of s.camps) {
      expect(Math.hypot(camp.x - s.beast.x, camp.y - s.beast.y)).toBeGreaterThan(LAIR_R + CAMP_R + 4);
    }
    // The beast is the same creature with the same number, with camps on the map or without.
    const without = match(false, [0, 0, 1, 1], 'gloamwood', 11, true);
    expect(s.beast.id).toBe(without.beast.id);
    for (let i = 0; i < 300; i++) step(s, []);
    expect(s.rt.errors).toBe(0);
  });
});

describe('the guards of a camp at rest', () => {
  it('go for nobody, and nothing that picks its own fights goes for them', () => {
    const s = match(true, [0, 0, 1, 1]);
    const camp = campFor(s);
    const guards = guardsOf(s, camp);
    // Soldiers of two teammates inside the ring, right beside the guards, a villager at the den, and a
    // watchtower that covers the camp from just outside it.
    const units = [
      put(s, camp, 'militia', 0, 3.4), put(s, camp, 'archer', 0, 4.5, 0.5), put(s, camp, 'knight', 0, 3.2, 2.1),
      put(s, camp, 'villager', 0, 3, -2), put(s, camp, 'militia', 1, 3.4, 4.2), put(s, camp, 'scout', 1, 4, 3.1),
    ];
    const [tx, ty] = at(camp, CAMP_R + 2.5, 1);
    const tower = spawnBuilding(s, 'tower', 0, Math.floor(tx), Math.floor(ty), true);
    expect(guards.filter((g) => Math.hypot(tower.x - g.x, tower.y - g.y) < BUILDINGS.tower.range!).length).toBeGreaterThanOrEqual(2);
    // An attack-move right through the ring, past the first guard, does not stop for them either.
    const walker = put(s, camp, 'militia', 0, CAMP_R + 2, 1.1);
    const [gx, gy] = at(camp, CAMP_R + 2, -1.1);
    expect(blockedAt(s, walker.x, walker.y, -1) || blockedAt(s, gx, gy, -1)).toBe(false);
    step(s, [{ p: 0, c: { t: 'move', ids: [walker.id], x: gx, y: gy, am: true } }]);
    for (let i = 0; i < 600; i++) {
      step(s, []);
      for (const g of guards) expect(g.hp, `tick ${s.tick}`).toBe(maxHpOf(s, g));
    }
    expect(camp.hurt).toBe(0);
    expect(camp.dmg.every((d) => d === 0)).toBe(true);
    // The guards did nothing to anybody.
    for (const u of units) expect(u.hp).toBe(maxHpOf(s, u));
    for (const g of guards) expect(g.order === null || g.order.t === 'move').toBe(true);
    guards.forEach((g, j) => expect(fromPost(camp, j, g)).toBeLessThan(0.7));
    expect(Math.hypot(walker.x - gx, walker.y - gy)).toBeLessThan(1.5);
    // Rams break buildings, not guards; a tower cannot be told to shoot one; a soldier can be sent.
    const ram = put(s, camp, 'ram', 0, 4, 1);
    expect(canAttack(s, ram, guards[0])).toBe(false);
    expect(canAttack(s, tower, guards[0])).toBe(false);
    expect(canAttack(s, units[0], guards[0])).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('are not hurt by a stone lobbed at somebody who stands beside them', () => {
    const s = match();
    const camp = campFor(s);
    const [g0] = guardsOf(s, camp);
    const victim = put(s, camp, 'militia', 1, CAMP_POST + 0.9);
    const cat = put(s, camp, 'catapult', 0, CAMP_R + 5);
    expect(UNITS.catapult.splash).toBeGreaterThan(0);
    expect(Math.hypot(victim.x - g0.x, victim.y - g0.y)).toBeLessThan(UNITS.catapult.splash!);
    const took = until(s, 400, () => victim.dead || victim.hp < maxHpOf(s, victim), [order(0, [cat.id], victim.id)]);
    expect(took).toBeGreaterThan(0);
    for (const g of guardsOf(s, camp)) expect(g.hp).toBe(maxHpOf(s, g));
    expect(camp.hurt).toBe(0);
  });
});

describe('fighting a camp', () => {
  it('can be done only from inside the ring: whoever is sent at a guard walks in first', () => {
    const s = match();
    const camp = campFor(s);
    const [g0] = guardsOf(s, camp);
    // An archer outside the ring with the first guard well inside its range.
    const archer = put(s, camp, 'archer', 0, CAMP_R + 0.6);
    const range = statsOf(s, archer).range;
    expect(Math.hypot(archer.x - g0.x, archer.y - g0.y) - UNITS[GUARD].radius).toBeLessThan(range);
    expect(inCamp(camp, archer.x, archer.y)).toBe(false);
    let shotFrom = -1;
    const took = until(s, 200, () => {
      if (shotFrom < 0 && s.events.some((e) => e.t === 'fire')) shotFrom = fromMiddle(camp, archer);
      return g0.hp < maxHpOf(s, g0);
    }, [order(0, [archer.id], g0.id)]);
    expect(took).toBeGreaterThan(0);
    expect(shotFrom).toBeGreaterThan(0);
    expect(shotFrom).toBeLessThanOrEqual(CAMP_R);
    expect(camp.hurt).toBeGreaterThan(0);
    expect(camp.dmg[0]).toBeGreaterThan(0);
    expect(s.rt.errors).toBe(0);
  });

  it('rouses all its guards at the first wound, against whoever stands inside the ring and nobody else', () => {
    const s = match(true, [0, 0, 1, 1]);
    const camp = campFor(s);
    const [g0, g1, g2] = guardsOf(s, camp);
    // One soldier wounds the first guard. A teammate's villager stands by the second guard, an enemy's
    // scout by the third, and a soldier just outside the ring looks on.
    const striker = put(s, camp, 'militia', 0, CAMP_POST + 0.8);
    const turn = (2 * Math.PI) / CAMP_GUARDS;
    const villager = put(s, camp, 'villager', 1, CAMP_POST + 0.8, turn);
    const scout = put(s, camp, 'scout', 2, CAMP_POST + 0.9, 2 * turn);
    const watcher = put(s, camp, 'militia', 0, CAMP_R + 0.8, turn / 2);
    for (const u of [striker, villager, scout, watcher]) u.stance = 2; // hold position: nobody walks off
    step(s, []);
    hurt(s, striker, g0, 10);
    expect(camp.hurt).toBeGreaterThan(0);
    for (let i = 0; i < 12; i++) step(s, []);
    // Each guard has gone for the unit nearest to it inside the ring, whoever it belongs to.
    expect(g0.order).toMatchObject({ t: 'attack', id: striker.id });
    expect(g1.order).toMatchObject({ t: 'attack', id: villager.id });
    expect(g2.order).toMatchObject({ t: 'attack', id: scout.id });
    for (let i = 0; i < 200; i++) step(s, []);
    expect(villager.dead || villager.hp < maxHpOf(s, villager)).toBe(true);
    expect(scout.dead || scout.hp < maxHpOf(s, scout)).toBe(true);
    // The one outside the ring was never touched, and no guard ever had it for a target.
    expect(watcher.hp).toBe(maxHpOf(s, watcher));
    expect(s.rt.errors).toBe(0);
  });

  it('never leaves the ring: a guard gives up whoever steps out, and the camp mends when it is empty', () => {
    const s = match();
    const camp = campFor(s);
    const guards = guardsOf(s, camp);
    // A lancer rides in, wounds a guard badly and rides out again with the camp at its heels.
    const knight = put(s, camp, 'knight', 0, CAMP_R - 0.5);
    const took = until(s, 300, () => guards[0].hp < maxHpOf(s, guards[0]), [order(0, [knight.id], guards[0].id)]);
    expect(took).toBeGreaterThan(0);
    hurt(s, knight, guards[0], 70);
    const [ox, oy] = at(camp, CAMP_R + 9);
    let chased = false;
    let furthest = 0;
    let wounded = -1;
    let leftAt = 0;
    let restAt = 0;
    const out = until(s, 400, () => {
      for (const g of guards) {
        furthest = Math.max(furthest, fromMiddle(camp, g));
        if (g.order && g.order.t === 'attack' && g.order.id === knight.id) chased = true;
      }
      // (What the guard has left at the moment the lancer is out of the ring.)
      if (wounded < 0 && !inCamp(camp, knight.x, knight.y)) { wounded = guards[0].hp; leftAt = s.tick; }
      if (restAt === 0 && wounded >= 0 && camp.hurt === 0) restAt = s.tick;
      return Math.hypot(knight.x - ox, knight.y - oy) < 0.8;
    }, [{ p: 0, c: { t: 'move', ids: [knight.id], x: ox, y: oy } }]);
    expect(out).toBeGreaterThan(0);
    expect(chased).toBe(true);
    // Not one of them set a foot outside the stones, and none of them has the lancer for a target now.
    expect(furthest).toBeLessThanOrEqual(CAMP_R + 0.05);
    expect(knight.dead).toBe(false);
    for (const g of guards) expect(g.order === null || g.order.t === 'move').toBe(true);
    // With nobody inside they walk back to their places and mend, CAMP_HEAL health a second from the moment
    // the ring is empty: stepping out gives back more than a volley took.
    const whole = maxHpOf(s, guards[0]);
    expect(wounded).toBeGreaterThan(0);
    expect(wounded).toBeLessThan(whole - 60);
    if (restAt === 0) {
      expect(guards[0].hp).toBeGreaterThan(wounded);
      expect(until(s, 60 * TICK_RATE, () => camp.hurt === 0)).toBeGreaterThan(0);
      restAt = s.tick;
    }
    const need = ((whole - wounded) / CAMP_HEAL) * TICK_RATE;
    expect(restAt - leftAt).toBeGreaterThanOrEqual(Math.floor(need));
    expect(restAt - leftAt).toBeLessThanOrEqual(Math.ceil(need) + 2);
    for (const g of guards) expect(g.hp).toBe(maxHpOf(s, g));
    for (let i = 0; i < 100; i++) step(s, []);
    guards.forEach((g, j) => expect(fromPost(camp, j, g)).toBeLessThan(0.7));
    // What the lancer did is forgotten: the camp is as it was.
    expect(camp.dmg.every((d) => d === 0)).toBe(true);
    expect(campGuards(camp)).toBe(CAMP_GUARDS);
    expect(s.rt.errors).toBe(0);
  });

  it('does not mend while anybody stands inside the ring', () => {
    const s = match();
    const camp = campFor(s);
    const [g0] = guardsOf(s, camp);
    const striker = put(s, camp, 'knight', 0, CAMP_POST + 1);
    step(s, []);
    hurt(s, striker, g0, 60);
    const after = g0.hp;
    // The lancer stays and fights on; whatever else happens, no guard gains health.
    step(s, [order(0, [striker.id], g0.id)]);
    for (let i = 0; i < 100 && !striker.dead; i++) {
      step(s, []);
      expect(g0.hp, `tick ${s.tick}`).toBeLessThanOrEqual(after);
    }
    expect(camp.hurt).toBeGreaterThan(0);
  });

  it('keeps its fallen guards fallen, and forgets who did what once the ones that are left are whole again', () => {
    const s = match();
    const camp = campFor(s);
    const [g0, g1, g2] = guardsOf(s, camp);
    const striker = put(s, camp, 'knight', 0, CAMP_POST + 1);
    step(s, []);
    hurt(s, striker, g0, 500);
    expect(g0.dead).toBe(true);
    hurt(s, striker, g1, 40);
    // The books have what the guards lost, not what the blows were worth.
    expect(camp.dmg[0]).toBe(UNITS[GUARD].hp + 40);
    expect(campGuards(camp)).toBe(CAMP_GUARDS - 1);
    expect(camp.ids[0]).toBe(0);
    expect(camp.due).toBe(0);
    expect(campEvents(s)).toEqual([]);
    leave(camp, striker);
    const mended = until(s, 60 * TICK_RATE, () => camp.hurt === 0);
    expect(mended).toBeGreaterThan(0);
    expect(mended).toBeLessThanOrEqual((40 / CAMP_HEAL) * TICK_RATE + 2);
    expect(g1.hp).toBe(maxHpOf(s, g1));
    expect(g2.hp).toBe(maxHpOf(s, g2));
    // The camp is at rest: the one who walked away has no claim on its hoard any more...
    expect(camp.dmg.every((d) => d === 0)).toBe(true);
    expect(campLeader(camp)).toBe(-1);
    // ...and three minutes on the fallen guard has not come back.
    for (let i = 0; i < 180 * TICK_RATE; i++) step(s, []);
    expect(campGuards(camp)).toBe(CAMP_GUARDS - 1);
    expect(s.ents.filter((e) => e.type === GUARD && campOf(s, e.id) === s.camps.indexOf(camp)).length).toBe(CAMP_GUARDS - 1);
    expect(camp.cleared).toBe(0);
    // Whoever deals with the two that are left has the whole hoard, the first player or anybody else.
    const other = put(s, camp, 'knight', 1, CAMP_POST + 1, 2);
    const gold = s.players[1].res[GOLD];
    hurt(s, other, g1, 500);
    hurt(s, other, g2, 500);
    expect(campEvents(s)).toEqual([{ t: 'camp', what: 'cleared', camp: s.camps.indexOf(camp), player: 1 }]);
    expect(s.players[1].res[GOLD]).toBe(gold + CAMP_PRIZE);
    expect(s.rt.errors).toBe(0);
  });

  it('is one order: whoever was sent at a guard goes on to the next when it falls, until the camp is cleared', () => {
    const s = match();
    const camp = campFor(s);
    const guards = guardsOf(s, camp);
    const band: Entity[] = [];
    for (let i = 0; i < 14; i++) band.push(put(s, camp, 'militia', 0, CAMP_R + 1 + (i % 2), (i - 7) * 0.12));
    const food = s.players[0].res[FOOD];
    const gold = s.players[0].res[GOLD];
    let cleared: Extract<SimEvent, { t: 'camp' }> | undefined;
    // One command, at one guard, and nothing after it.
    const took = until(s, 120 * TICK_RATE, () => {
      cleared = cleared ?? campEvents(s).find((e) => e.what === 'cleared');
      return cleared !== undefined;
    }, [order(0, band.map((u) => u.id), guards[0].id)]);
    expect(took).toBeGreaterThan(0);
    for (const g of guards) expect(g.dead).toBe(true);
    expect(cleared).toEqual({ t: 'camp', what: 'cleared', camp: s.camps.indexOf(camp), player: 0 });
    expect(s.players[0].res[FOOD]).toBe(food + CAMP_PRIZE);
    expect(s.players[0].res[GOLD]).toBe(gold + CAMP_PRIZE);
    // The band paid for it, and the ones who are left have nothing more to do there.
    const left = band.filter((u) => !u.dead);
    expect(left.length).toBeGreaterThan(0);
    for (let i = 0; i < 40; i++) step(s, []);
    for (const u of left) expect(u.order).toBe(null);
    expect(s.rt.errors).toBe(0);
  });
});

describe('what it takes to clear a camp', () => {
  // Real fights (scripts/arena-lib.ts): an army walks into the ring from outside and is given the one order.
  // These pin the camp's place in the match, not exact figures: it is for a warband of a player's first
  // soldiers, it costs that warband some of its number, and a bigger or better army has it for nothing.
  it('falls to a warband of the first soldiers a player has, at a price below its hoard', () => {
    const r = campFight({ units: { militia: 8 }, age: 0 });
    expect(r.cleared).toBe(true);
    expect(r.paid).toBe(2 * CAMP_PRIZE);
    expect(r.lost.militia ?? 0).toBeGreaterThanOrEqual(1);
    expect(r.valueLost).toBeLessThan(2 * CAMP_PRIZE);
    expect(r.seconds).toBeLessThan(60);
  });

  it('is too much for a handful of them, and no work for villagers', () => {
    const few = campFight({ units: { militia: 6 }, age: 0 });
    expect(few.cleared).toBe(false);
    expect(few.lost.militia).toBe(6);
    expect(few.paid).toBe(0);
    expect(campFight({ units: { villager: 8 }, age: 0 }).cleared).toBe(false);
    // (A dozen villagers can do it: that is most of the villagers a player has at minute four, away from
    // their work for a minute and a half, and some of them dead.)
    expect(campFight({ units: { villager: 12 }, age: 0 }).valueLost).toBeGreaterThanOrEqual(100);
  });

  it('costs a bigger or a better army nothing', () => {
    const armies: BeastArmy[] = [{ units: { militia: 16 }, age: 0 }, { units: { knight: 4 }, age: 2 }, { units: { militia: 10, archer: 10 }, age: 2, techs: 'all' }];
    for (const army of armies) {
      const r = campFight(army);
      expect(r.cleared, JSON.stringify(army.units)).toBe(true);
      expect(r.valueLost, JSON.stringify(army.units)).toBe(0);
    }
  });

  it('is no work for shooters alone: the guards are on them at once', () => {
    const r = campFight({ units: { archer: 8 }, age: 1 });
    expect(r.cleared).toBe(false);
    expect(r.lost.archer).toBe(8);
    // With soldiers in front of them it is.
    const mixed = campFight({ units: { militia: 6, archer: 6 }, age: 1 });
    expect(mixed.cleared).toBe(true);
    expect(mixed.lost.archer ?? 0).toBe(0);
  });

  it('cannot be worn down from the edge of the ring: stepping out gives back more than a volley took', () => {
    const r = campFight({ units: { archer: 12 }, age: 1 }, { micro: 'edge', maxSeconds: 120 });
    expect(r.cleared).toBe(false);
    expect(r.guardsLeft).toBe(CAMP_GUARDS);
    expect(r.healthLeft).toBeGreaterThan(0.9);
  });

  it('cannot be led a dance: its guards are faster than anything a player can have', () => {
    const guard = UNITS[GUARD].speed;
    const s = match();
    for (let f = 0; f < FAC.length; f++) {
      const p = s.players[0];
      p.faction = FAC[f];
      p.age = 3;
      for (const k in TECHS) if (TECHS[k].toAge === undefined) p.techs[k] = true;
      refreshStats(s, 0);
      for (const k in UNITS) if (!UNITS[k].wild) expect(s.rt.stats[0].types[k].speed, `${FAC[f]} ${k}`).toBeLessThan(guard);
    }
    // So an outrider that rides round inside the ring of a roused camp is caught: it draws the guards for
    // as long as it stands their blows, like any other soldier, and no longer.
    const camp = campFor(s);
    const [g0] = guardsOf(s, camp);
    const rider = put(s, camp, 'scout', 0, CAMP_R - 1, Math.PI);
    step(s, []);
    hurt(s, rider, g0, 5);
    const died = until(s, 60 * TICK_RATE, () => {
      if (!rider.dead && s.tick % 4 === 0) {
        const a = Math.atan2(rider.y - camp.y, rider.x - camp.x) + 0.9;
        applyCommand(s, 0, { t: 'move', ids: [rider.id], x: camp.x + Math.cos(a) * (CAMP_R - 1), y: camp.y + Math.sin(a) * (CAMP_R - 1) });
      }
      return rider.dead;
    });
    expect(died).toBeGreaterThan(0);
    expect(died).toBeLessThan(45 * TICK_RATE);
    expect(s.rt.errors).toBe(0);
  });
});

describe('the hoard of a camp', () => {
  /** Player 0 does nearly all the work, and a unit of `other` strikes every last blow. */
  function clearBy(s: GameState, camp: Camp, other: number): { mine: Entity; theirs: Entity } {
    const mine = put(s, camp, 'knight', 0, CAMP_R - 1);
    const theirs = put(s, camp, 'knight', other, CAMP_R - 1, 3);
    mine.stance = 2;
    theirs.stance = 2;
    for (const g of guardsOf(s, camp)) {
      hurt(s, mine, g, UNITS[GUARD].hp - 1);
      hurt(s, theirs, g, 5);
    }
    return { mine, theirs };
  }

  it('goes to the player whose units did most of the damage, whoever struck the last blow', () => {
    const s = match(true, [0, 0, 1, 1]);
    const camp = campFor(s, 2); // (a camp laid out for somebody else: whose base it is beside does not matter)
    const before = s.players.map((p) => [p.res[FOOD], p.res[GOLD], p.score.gathered[FOOD], p.score.gathered[GOLD]]);
    step(s, []);
    const tick = s.tick;
    clearBy(s, camp, 2);
    expect(campGuards(camp)).toBe(0);
    expect(campEvents(s)).toEqual([{ t: 'camp', what: 'cleared', camp: s.camps.indexOf(camp), player: 0 }]);
    expect(camp.by).toBe(0);
    expect(camp.cleared).toBe(1);
    expect(camp.due).toBe(tick + CAMP_RETURN * TICK_RATE);
    expect(camp.hurt).toBe(0);
    expect(camp.dmg.every((d) => d === 0)).toBe(true);
    // It is one player's prize: not the last blow's, and not the team's.
    s.players.forEach((p, i) => {
      const won = i === 0 ? CAMP_PRIZE : 0;
      expect([p.res[FOOD], p.res[GOLD], p.score.gathered[FOOD], p.score.gathered[GOLD]], `player ${i}`)
        .toEqual([before[i][0] + won, before[i][1] + won, before[i][2] + won, before[i][3] + won]);
    });
    expect(s.rt.errors).toBe(0);
  });

  it('goes to the player of the last blow among those who did as much as each other, else to the lowest number', () => {
    const camp = { dmg: [0, 5, 5, 2, 0, 0, 0, 0] } as Camp;
    expect(campLeader(camp)).toBe(1);
    expect(campLeader(camp, 2)).toBe(2);
    expect(campLeader(camp, 1)).toBe(1);
    expect(campLeader(camp, 3)).toBe(1);
    camp.dmg[3] = 6;
    expect(campLeader(camp, 2)).toBe(3);
    expect(campLeader({ dmg: [0, 0, 0, 0, 0, 0, 0, 0] } as Camp, 1)).toBe(-1);
  });

  it('is nobody\'s when the player who earned it is out of the match', () => {
    const s = match(true, [0, 0, 1, 1]);
    const camp = campFor(s, 1);
    step(s, []);
    s.players[0].defeated = true;
    const before = s.players.map((p) => p.res[FOOD] + p.res[GOLD]);
    clearBy(s, camp, 2);
    expect(campEvents(s)).toEqual([{ t: 'camp', what: 'cleared', camp: s.camps.indexOf(camp), player: -1 }]);
    expect(camp.by).toBe(-1);
    expect(camp.cleared).toBe(1);
    s.players.forEach((p, i) => expect(p.res[FOOD] + p.res[GOLD], `player ${i}`).toBe(before[i]));
  });

  it('is back with its guards after a fixed time, the same as before, and can be had again', () => {
    const s = match();
    const camp = campFor(s);
    const c = s.camps.indexOf(camp);
    step(s, []);
    const { mine, theirs } = clearBy(s, camp, 1);
    const due = camp.due;
    expect(due).toBe(s.tick + CAMP_RETURN * TICK_RATE);
    leave(camp, mine);
    leave(camp, theirs);
    theirs.x += 3; // (apart, so that the two do not fight)
    // An empty camp is empty: nothing to fight, nothing mends, nothing happens before its time.
    for (let i = 0; i < 300; i++) step(s, []);
    expect(s.ents.some((e) => e.type === GUARD && campOf(s, e.id) === c)).toBe(false);
    expect(campGuards(camp)).toBe(0);
    expect(camp.due).toBe(due);
    // (The eight minutes, without playing them.)
    camp.due = s.tick + 2;
    step(s, []);
    expect(campGuards(camp)).toBe(0);
    expect(campEvents(s)).toEqual([]);
    step(s, []);
    expect(campEvents(s)).toEqual([{ t: 'camp', what: 'back', camp: c, player: -1 }]);
    expect(camp.due).toBe(0);
    expect(camp.cleared).toBe(1);
    expect(camp.by).toBe(0);
    const guards = guardsOf(s, camp);
    expect(guards.length).toBe(CAMP_GUARDS);
    guards.forEach((g, j) => {
      expect(g.type).toBe(GUARD);
      expect(g.owner).toBe(WILD);
      expect(g.hp).toBe(UNITS[GUARD].hp);
      expect(fromPost(camp, j, g)).toBe(0);
    });
    // They are passive again until somebody goes for them...
    for (let i = 0; i < 100; i++) step(s, []);
    expect(camp.hurt).toBe(0);
    // ...and whoever clears them has the same hoard as the first time.
    const food = s.players[0].res[FOOD];
    const back = put(s, camp, 'knight', 0, CAMP_R - 1);
    for (const g of guards) hurt(s, back, g, UNITS[GUARD].hp);
    expect(s.players[0].res[FOOD]).toBe(food + CAMP_PRIZE);
    expect(camp.cleared).toBe(2);
    expect(camp.due).toBe(s.tick + CAMP_RETURN * TICK_RATE);
    expect(s.rt.errors).toBe(0);
  });
});

describe('the ground of a camp', () => {
  it('cannot be built on: nothing goes up inside the ring', () => {
    const s = match();
    const camp = campFor(s);
    let outside = 0;
    for (let ty = Math.floor(camp.y - CAMP_R - 4); ty <= camp.y + CAMP_R + 4; ty++) {
      for (let tx = Math.floor(camp.x - CAMP_R - 4); tx <= camp.x + CAMP_R + 4; tx++) {
        const d = Math.hypot(tx + 0.5 - camp.x, ty + 0.5 - camp.y);
        if (d <= CAMP_R) {
          expect(canPlace(s, 'palisade', tx, ty), `${tx},${ty}`).toBe(false);
          expect(canPlace(s, 'tower', tx, ty), `${tx},${ty}`).toBe(false);
        } else if (d > CAMP_R + 2 && canPlace(s, 'palisade', tx, ty)) outside++;
      }
    }
    // Right outside it the ground is anybody's to build on.
    expect(outside).toBeGreaterThan(40);
    // A villager told to build there is turned down by the command itself.
    const v = s.ents.find((e) => e.k === K_UNIT && e.owner === 0 && e.type === 'villager')!;
    const n = s.ents.length;
    applyCommand(s, 0, { t: 'build', ids: [v.id], type: 'house', tx: Math.floor(camp.x) + 2, ty: Math.floor(camp.y) + 2 });
    expect(s.ents.length).toBe(n);
  });
});

describe('camps in the rest of the game', () => {
  /** A camp in the middle of a fight: one guard down, one wounded, both players on the books. */
  function fight(): GameState {
    const s = match(true, [0, 1], 'steppe', 7, true);
    const camp = campFor(s);
    const guards = guardsOf(s, camp);
    const mine: number[] = [];
    for (let i = 0; i < 6; i++) mine.push(put(s, camp, 'militia', 0, CAMP_R + 1, (i - 3) * 0.14).id);
    const theirs: number[] = [];
    for (let i = 0; i < 3; i++) theirs.push(put(s, camp, 'knight', 1, CAMP_R + 1, 3 + i * 0.2).id);
    step(s, [order(0, mine, guards[0].id), order(1, theirs, guards[1].id)]);
    for (let i = 0; i < 260; i++) step(s, []);
    return s;
  }

  it('a snapshot taken in the middle of a fight continues bit for bit', () => {
    const a = fight();
    const camp = campFor(a);
    expect(camp.hurt).toBeGreaterThan(0);
    expect(camp.dmg[0]).toBeGreaterThan(0);
    expect(camp.dmg[1]).toBeGreaterThan(0);
    const b = deserializeState(serializeState(a));
    expect(b.camps).toEqual(a.camps);
    expect(hashState(b)).toBe(hashState(a));
    for (let i = 0; i < 600; i++) {
      step(a, []);
      step(b, []);
      if (i % 50 === 0) expect(hashState(b), `tick ${a.tick}`).toBe(hashState(a));
    }
    expect(hashState(b)).toBe(hashState(a));
    expect(a.rt.errors).toBe(0);
  });

  it('the same fight ends on the same hash every time', () => {
    const a = fight();
    const b = fight();
    for (let i = 0; i < 300; i++) { step(a, []); step(b, []); }
    expect(hashState(a)).toBe(hashState(b));
  });

  it('the hash sees what a camp remembers', () => {
    const a = fight();
    const camp = campFor(a);
    const h = hashState(a);
    camp.dmg[1] += 1;
    expect(hashState(a)).not.toBe(h);
    camp.dmg[1] -= 1;
    camp.hurt += 1;
    expect(hashState(a)).not.toBe(h);
    camp.hurt -= 1;
    camp.due = 5;
    expect(hashState(a)).not.toBe(h);
    camp.due = 0;
    camp.cleared += 1;
    expect(hashState(a)).not.toBe(h);
    camp.cleared -= 1;
    camp.by = 1;
    expect(hashState(a)).not.toBe(h);
    camp.by = -1;
    const id = camp.ids[2];
    camp.ids[2] = 0;
    expect(hashState(a)).not.toBe(h);
    camp.ids[2] = id;
    expect(hashState(a)).toBe(h);
  });

  it('a state saved before there were camps loads as a match without them', () => {
    const s = match(false);
    for (let i = 0; i < 40; i++) step(s, []);
    const raw = JSON.parse(serializeState(s));
    delete raw.camps;
    delete raw.config.camps;
    const t = deserializeState(JSON.stringify(raw));
    expect(t.camps).toEqual([]);
    expect(t.config.camps).toBe(false);
    expect(hashState(t)).toBe(hashState(s));
    for (let i = 0; i < 40; i++) { step(s, []); step(t, []); }
    expect(hashState(t)).toBe(hashState(s));
    expect(t.rt.errors).toBe(0);
  });

  it('the lobby setting is a boolean on the wire', () => {
    expect(parseClientMsg('{"t":"cfg","k":"camps","v":false}')).toEqual({ t: 'cfg', k: 'camps', v: false });
    expect(parseClientMsg('{"t":"cfg","k":"camps","v":true}')).toEqual({ t: 'cfg', k: 'camps', v: true });
    expect(parseClientMsg('{"t":"cfg","k":"camps","v":1}')).toBe(null);
    expect(parseClientMsg('{"t":"cfg","k":"camps","v":"true"}')).toBe(null);
  });
});
