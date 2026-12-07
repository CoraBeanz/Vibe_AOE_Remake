// The wilds: the great beast in its lair (src/sim/wilds.ts).
//
// Every rule that makes going for the beast a plan and not a gamble is pinned here: when it wakes, that
// nothing fights it by accident, that it can be fought only from inside its ring, that it cannot be cheated
// from the ring's edge or led a dance, who gets the reward, that it is as big as the teams of the match and
// tougher and worth more every time it returns, and that a match without wilds has none of it.
// The lair itself is checked on every map type and team layout, and the last group fights the beast with
// real armies, so that a change to its numbers that makes it a pushover or a wall shows up here.

import { describe, expect, it } from 'vitest';
import {
  applyCommand, BEAST, BEAST_ASLEEP, BEAST_AWAKE, BEAST_BOUNTY, BEAST_GONE, BEAST_GROWTH, BEAST_HEAL, BEAST_RETURN,
  BEAST_ROUSED, BEAST_TEAM, BEAST_WAKE, beastBounty, beastHealth, beastLeader, beastOf, beastPhase, BOUNTY_GROWTH, BUILDINGS,
  canAttack, canPlace, createGame,
  defaultConfig, deserializeState, Entity, FACTIONS, FOOD, GameState, generateMap, GOLD, hashState, hasWilds, inLair, isAsleep,
  K_BUILDING, K_UNIT, LAIR_R, MAP_TYPES, maxHpOf, MEND_AFTER, MEND_SHARE, normalizeConfig, PlayerCommand, refreshStats,
  RT_NONE, serializeState, SimEvent, spawnBuilding, spawnUnit, Stats, statsOf, step, T_DIRT, T_WATER, TECHS, TICK_RATE,
  UNITS, WILD,
} from '../src/sim';
import type { GeneratedMap } from '../src/sim';
import { applyDamage } from '../src/sim/combat';
import { parseClientMsg } from '../src/net/protocol';
import { beastFight } from '../scripts/arena-lib';
import { mapConfig, teamsFromSpec, walkField } from '../scripts/mapview';

const FAC = Object.keys(FACTIONS);

/** A match between people (nobody acts unless the test does), with wilds unless told otherwise. */
function match(wilds = true, teams = [0, 1], type = 'steppe', seed = 7): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = type;
  cfg.wilds = wilds;
  cfg.startRes = 2;
  cfg.players = teams.map((team, i) => ({ name: `P${i}`, team, color: i, faction: FAC[i % FAC.length], ai: 0 }));
  return createGame(cfg);
}

/** Wake the beast now instead of twelve minutes in. */
function wake(s: GameState): Entity {
  s.beast.due = s.tick + 1;
  step(s, []);
  expect(beastPhase(s)).toBe(BEAST_AWAKE);
  step(s, []); // (the tick after: the news of its waking is off the event list)
  return beastOf(s)!;
}

/** The point `r` tiles from the middle of the ring, `turn` radians round from the side the beast lies on. */
function at(s: GameState, r: number, turn = 0): [number, number] {
  const b = s.beast;
  const a = Math.atan2(b.hy - b.y, b.hx - b.x) + turn;
  return [b.x + Math.cos(a) * r, b.y + Math.sin(a) * r];
}

function put(s: GameState, type: string, owner: number, r: number, turn = 0): Entity {
  const [x, y] = at(s, r, turn);
  return spawnUnit(s, type, owner, x, y);
}

/** Exactly `amount` of damage to the beast from `by`, as a blow of `by` would do it. */
function hurt(s: GameState, by: Entity, amount: number): void {
  const stats = { ...statsOf(s, by), atk: amount, bonus: {} } as Stats;
  applyDamage(s, by.id, by.owner, stats, 'siege', 0, beastOf(s)!);
}

const order = (p: number, ids: number[], id: number): PlayerCommand => ({ p, c: { t: 'attack', ids, id } });
const fromCentre = (s: GameState, e: Entity): number => Math.sqrt((e.x - s.beast.x) * (e.x - s.beast.x) + (e.y - s.beast.y) * (e.y - s.beast.y));
const beastEvents = (s: GameState): Extract<SimEvent, { t: 'beast' }>[] => s.events.filter((e): e is Extract<SimEvent, { t: 'beast' }> => e.t === 'beast');

/** Step until `done` says so (returns the ticks it took) or `max` ticks have passed (returns -1). */
function until(s: GameState, max: number, done: () => boolean, cmds: PlayerCommand[] = []): number {
  for (let i = 0; i < max; i++) {
    step(s, i === 0 ? cmds : []);
    if (done()) return i + 1;
  }
  return -1;
}

describe('the lair of a new match', () => {
  it('holds a sleeping beast in a ring of standing stones round the centre waystone', () => {
    const s = match();
    const b = s.beast;
    expect(b.on).toBe(true);
    expect(beastPhase(s)).toBe(BEAST_ASLEEP);
    expect(b.due).toBe(BEAST_WAKE * TICK_RATE);
    expect(b.boon).toBe(-1);
    const beast = beastOf(s)!;
    expect(beast.type).toBe(BEAST);
    expect(beast.owner).toBe(WILD);
    // A duel: the beast of teams of one.
    expect(b.size).toBe(1);
    expect(beast.hp).toBe(beastHealth(UNITS[BEAST].hp, 1, 0));
    expect(beast.hp).toBe(maxHpOf(s, beast));
    expect(Math.abs(beast.x - b.hx) + Math.abs(beast.y - b.hy)).toBe(0);
    expect(inLair(s, beast.x, beast.y)).toBe(true);
    // The ring is centred on the middle waystone...
    const centre = s.ents.filter((e) => e.type === 'waystone').sort((p, q) => fromCentre(s, p) - fromCentre(s, q))[0];
    expect(fromCentre(s, centre)).toBeLessThan(0.01);
    // ...and its stones stand on it, nobody's and unbreakable.
    const stones = s.ents.filter((e) => e.type === 'cairn');
    expect(stones.length).toBe(8);
    for (const st of stones) {
      expect(st.owner).toBe(-1);
      expect(BUILDINGS[st.type].invulnerable).toBe(true);
      expect(Math.abs(fromCentre(s, st) - LAIR_R)).toBeLessThan(0.8);
    }
    // No player has a beast in their numbers.
    for (const p of s.players) expect(p.pop).toBe(6);
    expect(s.rt.errors).toBe(0);
  });

  it('holds a beast as big as the largest team of the match', () => {
    const base = UNITS[BEAST].hp;
    // The health in UNITS is that of a 4v4's beast; every seat fewer in the largest team takes the same share off.
    expect(beastHealth(base, BEAST_TEAM, 0)).toBe(base);
    const step1 = beastHealth(base, 4, 0) - beastHealth(base, 3, 0);
    expect(step1).toBeGreaterThan(0);
    expect(beastHealth(base, 3, 0) - beastHealth(base, 2, 0)).toBe(step1);
    expect(beastHealth(base, 2, 0) - beastHealth(base, 1, 0)).toBe(step1);
    // One army must find the beast of a duel within its reach, and still no pushover: between a quarter
    // and a half of the beast that four armies come for.
    expect(beastHealth(base, 1, 0)).toBeGreaterThan(base / 4);
    expect(beastHealth(base, 1, 0)).toBeLessThan(base / 2);
    // [the teams of the seats, the largest team]
    const cases: [number[], number][] = [
      [[0, 1], 1],
      [[0, 1, 2, 3], 1], // everybody for themselves
      [[0, 0, 1, 1], 2],
      [[0, 0, 0, 1, 1, 1], 3],
      [[0, 0, 0, 1], 3], // uneven teams: the larger one counts
      [[0, 0, 0, 0, 1, 1, 1, 1], 4],
    ];
    for (const [teams, size] of cases) {
      const s = match(true, teams);
      expect(s.beast.on, teams.join()).toBe(true);
      expect(s.beast.size, teams.join()).toBe(size);
      const beast = beastOf(s)!;
      expect(maxHpOf(s, beast), teams.join()).toBe(beastHealth(base, size, 0));
      expect(beast.hp, teams.join()).toBe(maxHpOf(s, beast));
    }
    // It is counted when the match begins and stays: a team that loses a player does not shrink the beast.
    const s = match(true, [0, 0, 1, 1]);
    step(s, [{ p: 1, c: { t: 'resign' } }, { p: 3, c: { t: 'resign' } }]);
    expect(s.players[1].defeated).toBe(true);
    expect(s.beast.size).toBe(2);
    expect(maxHpOf(s, beastOf(s)!)).toBe(beastHealth(base, 2, 0));
  });

  it('is not there in a match without wilds, in Keepfall, or on a map too small for it', () => {
    const plain = match(false);
    expect(plain.beast.on).toBe(false);
    expect(beastOf(plain)).toBeUndefined();
    expect(plain.ents.some((e) => e.type === 'cairn' || e.owner === WILD)).toBe(false);
    // A config that says nothing about wilds, as every config written before there were any: none.
    const old = defaultConfig() as unknown as Record<string, unknown>;
    delete old.wilds;
    expect(normalizeConfig(old as never).wilds).toBe(false);
    expect(normalizeConfig({ ...defaultConfig(), wilds: 1 } as never).wilds).toBe(false);
    const kf = defaultConfig();
    kf.mode = 'keepfall';
    kf.wilds = true;
    expect(hasWilds(kf)).toBe(false);
    const k = createGame(kf);
    expect(k.beast.on).toBe(false);
    expect(k.ents.some((e) => e.type === 'cairn' || e.owner === WILD)).toBe(false);
    const small = defaultConfig();
    small.wilds = true;
    small.mapSize = 64;
    const t = createGame(small);
    expect(t.beast.on).toBe(false);
    expect(t.ents.some((e) => e.type === 'cairn' || e.owner === WILD)).toBe(false);
  });

  it('gives everybody the same first units as a match without wilds', () => {
    const a = match(true);
    const b = match(false);
    const mine = (s: GameState) => s.ents.filter((e) => e.owner >= 0).map((e) => `${e.id}:${e.type}:${e.owner}`).join(' ');
    expect(mine(a)).toBe(mine(b));
  });
});

describe('the beast asleep and awake', () => {
  it('sleeps until BEAST_WAKE, cannot be attacked before, and wakes on the tick', () => {
    const s = match();
    const beast = beastOf(s)!;
    const m = put(s, 'militia', 0, 6.5);
    expect(inLair(s, m.x, m.y)).toBe(true);
    expect(canAttack(s, m, beast)).toBe(false);
    // (The screens show a sleeper lying down. Nobody else ever sleeps.)
    expect(isAsleep(s, beast)).toBe(true);
    expect(isAsleep(s, m)).toBe(false);
    applyCommand(s, 0, { t: 'attack', ids: [m.id], id: beast.id });
    expect(m.order).toBe(null);
    const wakeTick = BEAST_WAKE * TICK_RATE;
    let woke = -1;
    while (s.tick < wakeTick + 3) {
      step(s, []);
      if (beastEvents(s).some((e) => e.what === 'wake')) woke = s.tick;
    }
    expect(woke).toBe(wakeTick);
    expect(beastPhase(s)).toBe(BEAST_AWAKE);
    expect(isAsleep(s, beast)).toBe(false);
    // It slept through it all where it lay.
    expect(beast.hp).toBe(maxHpOf(s, beast));
    expect(Math.abs(beast.x - s.beast.hx) + Math.abs(beast.y - s.beast.hy)).toBe(0);
    expect(canAttack(s, m, beast)).toBe(true);
    applyCommand(s, 0, { t: 'attack', ids: [m.id], id: beast.id });
    expect(m.order).toMatchObject({ t: 'attack', id: beast.id });
    expect(s.rt.errors).toBe(0);
  });

  it('is left alone by everything that picks its own fights, and leaves everything alone', () => {
    const s = match();
    const beast = wake(s);
    // Soldiers of one player all round it, a watchtower that covers it, and villagers at work nearby.
    const mine = [put(s, 'militia', 0, 6.2), put(s, 'archer', 0, 7.5, 0.3), put(s, 'knight', 0, 3, -0.6), put(s, 'villager', 0, 5, 1)];
    const [tx, ty] = at(s, LAIR_R + 2);
    const tower = spawnBuilding(s, 'tower', 0, Math.floor(tx), Math.floor(ty), true);
    expect(BUILDINGS.tower.range! + 1).toBeGreaterThan(Math.sqrt((tower.x - beast.x) * (tower.x - beast.x) + (tower.y - beast.y) * (tower.y - beast.y)));
    // An attack-move right through the ring does not stop for it either.
    const walker = put(s, 'militia', 0, LAIR_R + 3, 3.1);
    const [gx, gy] = at(s, LAIR_R + 3);
    step(s, [{ p: 0, c: { t: 'move', ids: [walker.id], x: gx, y: gy, am: true } }]);
    for (let i = 0; i < 600; i++) step(s, []);
    expect(beast.hp).toBe(maxHpOf(s, beast));
    expect(s.beast.hurt).toBe(0);
    expect(beastPhase(s)).toBe(BEAST_AWAKE);
    for (const u of mine) expect(u.hp).toBe(maxHpOf(s, u));
    expect(Math.sqrt((walker.x - gx) * (walker.x - gx) + (walker.y - gy) * (walker.y - gy))).toBeLessThan(1.5);
    // Rams break buildings, not beasts; and a tower cannot be told to shoot it.
    const ram = put(s, 'ram', 0, 6);
    expect(canAttack(s, ram, beast)).toBe(false);
    expect(canAttack(s, tower, beast)).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('is not hurt by a stone lobbed at somebody who stands beside it', () => {
    const s = match();
    const beast = wake(s);
    const victim = put(s, 'militia', 1, 6.3);
    const cat = put(s, 'catapult', 0, LAIR_R + 4);
    expect(UNITS.catapult.splash).toBeGreaterThan(0);
    const took = until(s, 400, () => victim.dead || victim.hp < maxHpOf(s, victim), [order(0, [cat.id], victim.id)]);
    expect(took).toBeGreaterThan(0);
    expect(beast.hp).toBe(maxHpOf(s, beast));
    expect(s.beast.hurt).toBe(0);
  });
});

describe('fighting the beast', () => {
  it('can be fought only from inside the ring: whoever is sent at it walks in first', () => {
    const s = match();
    const beast = wake(s);
    // An archer outside the ring with the beast well inside its range.
    const archer = put(s, 'archer', 0, LAIR_R + 0.6);
    const range = statsOf(s, archer).range;
    const gap = Math.sqrt((archer.x - beast.x) * (archer.x - beast.x) + (archer.y - beast.y) * (archer.y - beast.y)) - UNITS[BEAST].radius;
    expect(gap).toBeLessThan(range);
    expect(inLair(s, archer.x, archer.y)).toBe(false);
    let shotFrom = -1;
    const took = until(s, 200, () => {
      if (shotFrom < 0 && s.events.some((e) => e.t === 'fire')) shotFrom = fromCentre(s, archer);
      return s.beast.hurt > 0;
    }, [order(0, [archer.id], beast.id)]);
    expect(took).toBeGreaterThan(0);
    expect(shotFrom).toBeGreaterThan(0);
    expect(shotFrom).toBeLessThanOrEqual(LAIR_R);
    expect(beastPhase(s)).toBe(BEAST_ROUSED);
    expect(s.rt.errors).toBe(0);
  });

  it('tells everybody when it is first wounded, and by which team', () => {
    const s = match();
    wake(s);
    const m = put(s, 'militia', 1, 6.2);
    hurt(s, m, 10);
    expect(beastEvents(s)).toEqual([{ t: 'beast', what: 'roused', team: 1 }]);
    hurt(s, m, 10);
    expect(beastEvents(s).length).toBe(1);
    expect(s.beast.dmg[1]).toBe(20);
    expect(s.beast.dmg[0]).toBe(0);
  });

  it('wounded, goes for the nearest unit inside the ring, whoever it belongs to, and for nobody outside', () => {
    const s = match();
    const beast = wake(s);
    const far = put(s, 'militia', 0, 3, 3.1); // the far side of the ring, inside
    const near = put(s, 'villager', 1, 6.4, 0.2); // a villager of the other team, close by
    const outside = put(s, 'militia', 0, LAIR_R + 1.2); // closest of all, but outside
    hurt(s, far, 50);
    step(s, []);
    step(s, []);
    expect(beast.order).toMatchObject({ t: 'attack', id: near.id });
    expect(until(s, 300, () => near.dead)).toBeGreaterThan(0);
    // Then the one on the far side; the one outside is never touched.
    expect(until(s, 600, () => far.dead)).toBeGreaterThan(0);
    expect(outside.hp).toBe(maxHpOf(s, outside));
    expect(outside.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('never leaves its ring, and goes back to its place when nobody is left in it', () => {
    const s = match();
    const beast = wake(s);
    const m = put(s, 'scout', 0, 6.3);
    hurt(s, m, 100);
    // The rider runs for it, straight out of the ring and on.
    const [gx, gy] = at(s, LAIR_R + 12);
    let furthest = 0;
    step(s, [{ p: 0, c: { t: 'move', ids: [m.id], x: gx, y: gy } }]);
    for (let i = 0; i < 400; i++) {
      step(s, []);
      furthest = Math.max(furthest, fromCentre(s, beast));
    }
    expect(furthest).toBeLessThanOrEqual(LAIR_R + 0.01);
    expect(m.dead).toBe(false);
    expect(fromCentre(s, m)).toBeGreaterThan(LAIR_R + 8);
    expect(Math.sqrt((beast.x - s.beast.hx) * (beast.x - s.beast.hx) + (beast.y - s.beast.hy) * (beast.y - s.beast.hy))).toBeLessThan(0.7);
    expect(beast.order).toBe(null);
  });

  it('mends while nobody stands in the ring and forgets the fight once it is whole', () => {
    const s = match();
    const beast = wake(s);
    const max = maxHpOf(s, beast);
    const m = put(s, 'militia', 0, LAIR_R + 2);
    hurt(s, m, max / 2);
    expect(beast.hp).toBe(max / 2);
    expect(s.beast.dmg[0]).toBe(max / 2);
    // One second of an empty ring: BEAST_HEAL of its health.
    for (let i = 0; i < TICK_RATE; i++) step(s, []);
    expect(beast.hp).toBe(max / 2 + Math.round((max * BEAST_HEAL) / TICK_RATE) * TICK_RATE);
    expect(beastPhase(s)).toBe(BEAST_ROUSED);
    // Somebody inside: no mending (the villager does not live long, but while it does).
    const v = put(s, 'villager', 1, 1.5, 3.1);
    const before = beast.hp;
    step(s, []);
    step(s, []);
    expect(v.dead).toBe(false);
    expect(beast.hp).toBe(before);
    expect(until(s, 400, () => v.dead)).toBeGreaterThan(0);
    // Whole again: awake and calm, and what team 0 did to it is forgotten. Everybody is told, once.
    let told = 0;
    expect(until(s, 600, () => {
      told += beastEvents(s).filter((e) => e.what === 'whole').length;
      return beastPhase(s) === BEAST_AWAKE;
    })).toBeGreaterThan(0);
    expect(told).toBe(1);
    expect(beastEvents(s).map((e) => e.what)).toEqual(['whole']);
    expect(beast.hp).toBe(max);
    expect(s.beast.hurt).toBe(0);
    expect(s.beast.dmg.every((d) => d === 0)).toBe(true);
    expect(beastLeader(s)).toBe(-1);
    // ...and it leaves the next passer-by alone again.
    const w = put(s, 'militia', 0, 6.3);
    for (let i = 0; i < 100; i++) step(s, []);
    expect(w.hp).toBe(maxHpOf(s, w));
  });

  it('cannot be worn down from the edge of the ring: stepping out gives back more than a volley took', () => {
    const r = beastFight({ units: { archer: 30 }, age: 2, techs: 'all' }, { micro: 'edge', maxSeconds: 120 });
    expect(r.slain).toBe(false);
    expect(r.beastLeft).toBeGreaterThan(0.9);
  });

  it('cannot be led a dance: it is faster than anything a player can have, and strikes on the run', () => {
    const beastSpeed = UNITS[BEAST].speed;
    const s = match();
    for (let f = 0; f < FAC.length; f++) {
      const p = s.players[0];
      p.faction = FAC[f];
      p.age = 3;
      p.techs = {};
      for (const k in TECHS) if (TECHS[k].toAge === undefined) p.techs[k] = true;
      refreshStats(s, 0);
      for (const k in UNITS) if (!UNITS[k].wild) expect(s.rt.stats[0].types[k].speed, `${FAC[f]} ${k}`).toBeLessThan(beastSpeed);
    }
    // An outrider that wounds it and then runs round and round inside the ring is run down.
    const t = match();
    const beast = wake(t);
    const rider = put(t, 'scout', 0, 6.5);
    hurt(t, rider, 100);
    let angle = 0;
    let died = -1;
    for (let i = 0; i < 600 && died < 0; i++) {
      const cmds: PlayerCommand[] = [];
      if (i % 4 === 0) {
        angle = Math.atan2(rider.y - t.beast.y, rider.x - t.beast.x) + 0.9;
        cmds.push({ p: 0, c: { t: 'move', ids: [rider.id], x: t.beast.x + Math.cos(angle) * (LAIR_R - 1.2), y: t.beast.y + Math.sin(angle) * (LAIR_R - 1.2) } });
      }
      step(t, cmds);
      if (rider.dead) died = i;
    }
    expect(died).toBeGreaterThan(0);
    expect(died).toBeLessThan(15 * TICK_RATE);
    expect(beast.dead).toBe(false);
    expect(t.rt.errors).toBe(0);
  });

  it('gives way to nobody: a crowd cannot shove it off its place', () => {
    const s = match();
    const beast = wake(s);
    const ids: number[] = [];
    for (let i = 0; i < 24; i++) ids.push(put(s, 'militia', 0, 7.2 + (i % 3) * 0.6, (Math.floor(i / 3) - 3.5) * 0.12).id);
    // They are told to walk to the very spot it lies on.
    step(s, [{ p: 0, c: { t: 'move', ids, x: s.beast.hx, y: s.beast.hy } }]);
    for (let i = 0; i < 300; i++) step(s, []);
    expect(Math.abs(beast.x - s.beast.hx) + Math.abs(beast.y - s.beast.hy)).toBeLessThan(1e-9);
    expect(beast.hp).toBe(maxHpOf(s, beast));
  });
});

describe('the reward', () => {
  it('goes to the team that did most of the damage, whoever strikes the last blow', () => {
    const s = match(true, [0, 0, 1, 1]);
    const beast = wake(s);
    const max = maxHpOf(s, beast);
    const a = put(s, 'militia', 0, 6.3);
    const b = put(s, 'militia', 2, 6.3, 0.3);
    const res = s.players.map((p) => p.res.slice());
    hurt(s, a, max * 0.6);
    expect(beastLeader(s)).toBe(0);
    hurt(s, b, max * 0.4 - 1);
    expect(beast.dead).toBe(false);
    hurt(s, b, 500); // the last blow, by team 1
    expect(beast.dead).toBe(true);
    expect(s.events.filter((e) => e.t === 'beast')).toEqual([
      { t: 'beast', what: 'roused', team: 0 },
      { t: 'beast', what: 'slain', team: 0 },
    ]);
    for (const p of s.players) {
      const paid = p.team === 0 ? BEAST_BOUNTY : 0;
      expect(p.res[FOOD] - res[p.id][FOOD]).toBe(paid);
      expect(p.res[GOLD] - res[p.id][GOLD]).toBe(paid);
      expect(p.score.gathered[FOOD]).toBe(paid);
    }
    expect(s.beast.boon).toBe(0);
    expect(s.beast.slain).toBe(1);
    expect(s.beast.id).toBe(0);
    expect(s.beast.due).toBe(s.tick + BEAST_RETURN * TICK_RATE);
    expect(beastPhase(s)).toBe(BEAST_GONE);
    // The blow counts as a kill for whoever struck it, and for nothing else.
    expect(s.players[2].score.kills).toBe(1);
    step(s, []);
    expect(beastOf(s)).toBeUndefined();
    expect(s.rt.errors).toBe(0);
  });

  it('counts only what a blow really took, and gives a tie to the team of the last blow', () => {
    const s = match();
    const beast = wake(s);
    const max = maxHpOf(s, beast);
    const a = put(s, 'militia', 0, 6.3);
    const b = put(s, 'militia', 1, 6.3, 0.3);
    hurt(s, a, max / 2);
    hurt(s, b, max * 5); // far more than is left: it counts for the half that was
    expect(beast.dead).toBe(true);
    expect(s.beast.boon).toBe(1);
    expect(beastEvents(s).some((e) => e.what === 'slain' && e.team === 1)).toBe(true);
  });

  it('pays nobody who is out of the match', () => {
    const s = match(true, [0, 0, 1, 1]);
    const beast = wake(s);
    const a = put(s, 'militia', 0, 6.3);
    step(s, [{ p: 1, c: { t: 'resign' } }]);
    expect(s.players[1].defeated).toBe(true);
    const before = s.players[1].res.slice();
    hurt(s, a, maxHpOf(s, beast));
    expect(s.beast.boon).toBe(0);
    expect(s.players[1].res).toEqual(before);
    expect(s.players[0].res[FOOD]).toBeGreaterThan(before[FOOD] - 1);
  });

  it('the boon mends the units of the team that holds it once they are out of a fight, and nobody else\'s', () => {
    const s = match();
    const beast = wake(s);
    const a = put(s, 'knight', 0, LAIR_R + 6);
    const b = put(s, 'knight', 1, LAIR_R + 6, 3.1);
    const maxA = maxHpOf(s, a);
    hurt(s, a, maxHpOf(s, beast));
    expect(s.beast.boon).toBe(0);
    a.hp = 40;
    b.hp = 40;
    a.hitT = s.tick; // both have just been in a fight
    b.hitT = s.tick;
    for (let i = 0; i < MEND_AFTER * TICK_RATE; i++) step(s, []);
    expect(a.hp).toBe(40);
    for (let i = 0; i < 10 * TICK_RATE; i++) step(s, []);
    const per = Math.max(1, Math.round(maxA * MEND_SHARE));
    expect(a.hp).toBe(40 + 10 * per);
    expect(b.hp).toBe(40);
    // It stops at whole.
    for (let i = 0; i < 80 * TICK_RATE; i++) step(s, []);
    expect(a.hp).toBe(maxA);
  });

  it('comes back BEAST_RETURN later, awake and tougher, and the boon ends', () => {
    const s = match();
    const beast = wake(s);
    const first = maxHpOf(s, beast);
    const a = put(s, 'knight', 0, LAIR_R + 6);
    hurt(s, a, first);
    const back = s.beast.due;
    let seen = -1;
    while (s.tick < back + 2) {
      step(s, []);
      const ev = beastEvents(s);
      if (ev.length > 0) {
        expect(ev).toEqual([{ t: 'beast', what: 'back', team: 0 }]);
        seen = s.tick;
      }
    }
    expect(seen).toBe(back);
    const again = beastOf(s)!;
    expect(again).toBeDefined();
    expect(again.id).not.toBe(beast.id);
    expect(beastPhase(s)).toBe(BEAST_AWAKE);
    expect(s.beast.boon).toBe(-1);
    expect(maxHpOf(s, again)).toBe(Math.round(first * (1 + BEAST_GROWTH)));
    expect(again.hp).toBe(maxHpOf(s, again));
    expect(Math.abs(again.x - s.beast.hx) + Math.abs(again.y - s.beast.hy)).toBe(0);
    // The boon is over: a hurt unit of the team stays hurt.
    a.hp = 40;
    for (let i = 0; i < (MEND_AFTER + 5) * TICK_RATE; i++) step(s, []);
    expect(a.hp).toBe(40);
    expect(s.rt.errors).toBe(0);
  });

  it('is tougher and worth more every time it has fallen, by amounts that are known beforehand', () => {
    const s = match(true, [0, 0, 1, 1]);
    const base = UNITS[BEAST].hp;
    const a = put(s, 'knight', 0, LAIR_R + 6);
    const b = put(s, 'knight', 2, LAIR_R + 6, 3.1);
    let beast = wake(s);
    // Three falls: to team 0, to team 1, to team 0 again.
    for (let fall = 0; fall < 3; fall++) {
      const full = maxHpOf(s, beast);
      expect(full, `fall ${fall}`).toBe(beastHealth(base, 2, fall));
      expect(full, `fall ${fall}`).toBe(Math.round(beastHealth(base, 2, 0) * (1 + BEAST_GROWTH * fall)));
      expect(beast.hp).toBe(full);
      const pay = beastBounty(fall);
      expect(pay, `fall ${fall}`).toBe(Math.round(BEAST_BOUNTY * (1 + BOUNTY_GROWTH * fall)));
      const team = fall % 2;
      const res = s.players.map((p) => p.res.slice());
      hurt(s, team === 0 ? a : b, full);
      expect(beast.dead).toBe(true);
      expect(s.beast.slain).toBe(fall + 1);
      for (const p of s.players) {
        expect(p.res[FOOD] - res[p.id][FOOD], `fall ${fall}, player ${p.id}`).toBe(p.team === team ? pay : 0);
        expect(p.res[GOLD] - res[p.id][GOLD], `fall ${fall}, player ${p.id}`).toBe(p.team === team ? pay : 0);
      }
      const back = s.beast.due;
      while (s.tick < back) step(s, []);
      beast = beastOf(s)!;
      expect(beast).toBeDefined();
    }
    // The growth is a real one: the beast that returns is more than twice the first, and its reward grows
    // more slowly than it does (the boon is the same every time).
    expect(beastHealth(base, 4, 1)).toBeGreaterThan(2 * base);
    expect(beastBounty(1)).toBeGreaterThan(beastBounty(0));
    expect(beastBounty(1) / beastBounty(0)).toBeLessThan(beastHealth(base, 4, 1) / base);
    expect(s.rt.errors).toBe(0);
  });
});

describe('the ring', () => {
  it('cannot be built in', () => {
    const s = match();
    const b = s.beast;
    let inside = 0;
    let ringside = 0;
    for (let ty = Math.floor(b.y - LAIR_R - 4); ty <= b.y + LAIR_R + 4; ty++) {
      for (let tx = Math.floor(b.x - LAIR_R - 4); tx <= b.x + LAIR_R + 4; tx++) {
        const d = Math.sqrt((tx + 0.5 - b.x) * (tx + 0.5 - b.x) + (ty + 0.5 - b.y) * (ty + 0.5 - b.y));
        if (d <= LAIR_R) {
          inside++;
          expect(canPlace(s, 'palisade', tx, ty), `${tx},${ty}`).toBe(false);
          expect(canPlace(s, 'farm', tx, ty), `${tx},${ty}`).toBe(false);
        } else if (d > LAIR_R + 1.5 && canPlace(s, 'palisade', tx, ty)) ringside++;
      }
    }
    expect(inside).toBeGreaterThan(200);
    expect(ringside).toBeGreaterThan(100);
    // A villager told to build there is told no.
    const v = put(s, 'villager', 0, 5);
    const [x, y] = at(s, 3, 1.5);
    const n = s.ents.length;
    applyCommand(s, 0, { t: 'build', ids: [v.id], type: 'tower', tx: Math.floor(x), ty: Math.floor(y) });
    expect(s.ents.length).toBe(n);
    // In a match without wilds the same ground is free.
    const plain = match(false);
    expect(canPlace(plain, 'palisade', Math.floor(x), Math.floor(y))).toBe(true);
  });
});

describe('snapshots, hashes and old states', () => {
  /** A fight that is under way: the beast wounded by two teams and busy with soldiers of both. */
  function fight(): GameState {
    const s = match(true, [0, 0, 1, 1]);
    const beast = wake(s);
    const mine: number[] = [];
    for (let i = 0; i < 8; i++) mine.push(put(s, i % 2 ? 'archer' : 'militia', 0, LAIR_R + 1, (i - 4) * 0.1).id);
    const theirs: number[] = [];
    for (let i = 0; i < 6; i++) theirs.push(put(s, 'knight', 2, LAIR_R + 1, 1.2 + i * 0.12).id);
    step(s, [order(0, mine, beast.id), order(2, theirs, beast.id)]);
    for (let i = 0; i < 260; i++) step(s, []);
    return s;
  }

  it('a snapshot taken in the middle of a fight continues bit for bit', () => {
    const a = fight();
    expect(a.beast.hurt).toBeGreaterThan(0);
    expect(a.beast.dmg[0]).toBeGreaterThan(0);
    expect(a.beast.dmg[1]).toBeGreaterThan(0);
    const b = deserializeState(serializeState(a));
    expect(b.beast).toEqual(a.beast);
    expect(hashState(b)).toBe(hashState(a));
    for (let i = 0; i < 400; i++) {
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

  it('the hash sees what the beast remembers', () => {
    const a = fight();
    const h = hashState(a);
    a.beast.dmg[1] += 1;
    expect(hashState(a)).not.toBe(h);
    a.beast.dmg[1] -= 1;
    a.beast.boon = 1;
    expect(hashState(a)).not.toBe(h);
    a.beast.boon = -1;
    expect(hashState(a)).toBe(h);
    a.beast.size += 1;
    expect(hashState(a)).not.toBe(h);
    a.beast.size -= 1;
    a.beast.slain += 1;
    expect(hashState(a)).not.toBe(h);
    a.beast.slain -= 1;
    expect(hashState(a)).toBe(h);
  });

  it('a state saved before the beast was as big as the teams loads with the beast of a 4v4', () => {
    const s = fight();
    const raw = JSON.parse(serializeState(s));
    delete raw.beast.size;
    const t = deserializeState(JSON.stringify(raw));
    expect(t.beast.size).toBe(BEAST_TEAM);
    expect(maxHpOf(t, beastOf(t)!)).toBe(UNITS[BEAST].hp);
    for (let i = 0; i < 40; i++) step(t, []);
    expect(t.rt.errors).toBe(0);
  });

  it('a state saved before there were wilds loads as a match without them', () => {
    const s = match(false);
    for (let i = 0; i < 40; i++) step(s, []);
    const raw = JSON.parse(serializeState(s));
    delete raw.beast;
    delete raw.config.wilds;
    const t = deserializeState(JSON.stringify(raw));
    expect(t.beast.on).toBe(false);
    expect(t.config.wilds).toBe(false);
    expect(hashState(t)).toBe(hashState(s));
    for (let i = 0; i < 40; i++) { step(s, []); step(t, []); }
    expect(hashState(t)).toBe(hashState(s));
    expect(t.rt.errors).toBe(0);
  });

  it('the lobby setting is a boolean on the wire', () => {
    expect(parseClientMsg('{"t":"cfg","k":"wilds","v":false}')).toEqual({ t: 'cfg', k: 'wilds', v: false });
    expect(parseClientMsg('{"t":"cfg","k":"wilds","v":true}')).toEqual({ t: 'cfg', k: 'wilds', v: true });
    expect(parseClientMsg('{"t":"cfg","k":"wilds","v":1}')).toBe(null);
    expect(parseClientMsg('{"t":"cfg","k":"wilds","v":"true"}')).toBe(null);
  });
});

describe('the lair on every map', () => {
  const LAYOUTS = ['1v1', '2v2', '3v3', '4v4', '2v2v2', 'ffa3', 'ffa8'];
  const teamsOf = (layout: string): number[] => (layout.startsWith('ffa') ? teamsFromSpec('ffa', Number(layout.slice(3))) : teamsFromSpec(layout, 0));

  /** Walking distances from the tile (tx, ty), measured as the map lab measures them (scripts/mapview.ts). */
  function walk(gen: GeneratedMap, tx: number, ty: number): Float64Array {
    const { w, h, terrain, resT, starts } = gen.map;
    const solid = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (terrain[i] >= T_WATER || resT[i] !== RT_NONE) solid[i] = 1;
    const stamp = (x0: number, y0: number, n: number) => { for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) solid[y * w + x] = 1; };
    for (const s of starts) stamp(s.x - 2, s.y - 2, 4);
    for (const ws of gen.waystones) stamp(ws.tx, ws.ty, 2);
    for (const st of gen.lair!.stones) stamp(st.tx, st.ty, 1);
    return walkField(w, h, solid, [ty * w + tx]);
  }

  it('is a bare ring with nothing in it but the waystone, and can be walked into from every base', () => {
    for (const type of Object.keys(MAP_TYPES)) {
      for (const layout of LAYOUTS) {
        for (let seed = 1; seed <= 3; seed++) {
          const label = `${type} ${layout} seed ${seed}`;
          const cfg = mapConfig(type, teamsOf(layout), seed * 37 + 5, 0, true);
          const gen = generateMap(cfg);
          const lair = gen.lair!;
          expect(lair, label).not.toBeNull();
          const { w, terrain, resT, starts } = gen.map;
          expect(lair.stones.length, label).toBe(8);
          for (const st of lair.stones) {
            const i = st.ty * w + st.tx;
            expect(terrain[i] < T_WATER && resT[i] === RT_NONE, `${label}: stone on bad ground at ${st.tx},${st.ty}`).toBe(true);
          }
          let tiles = 0;
          for (let ty = Math.floor(lair.y - LAIR_R); ty <= lair.y + LAIR_R; ty++) {
            for (let tx = Math.floor(lair.x - LAIR_R); tx <= lair.x + LAIR_R; tx++) {
              const d = Math.sqrt((tx + 0.5 - lair.x) * (tx + 0.5 - lair.x) + (ty + 0.5 - lair.y) * (ty + 0.5 - lair.y));
              if (d > LAIR_R + 0.5) continue;
              const i = ty * w + tx;
              tiles++;
              expect(resT[i], `${label}: resource in the ring at ${tx},${ty}`).toBe(RT_NONE);
              expect(terrain[i] < T_WATER, `${label}: water in the ring at ${tx},${ty}`).toBe(true);
              if (d < LAIR_R - 1) expect(terrain[i], `${label}: floor at ${tx},${ty}`).toBe(T_DIRT);
            }
          }
          expect(tiles, label).toBeGreaterThan(200);
          // The beast's place is inside the ring, clear of the waystone, and every hall can walk to it.
          const hd = Math.sqrt((lair.hx - lair.x) * (lair.hx - lair.x) + (lair.hy - lair.y) * (lair.hy - lair.y));
          expect(hd, label).toBeGreaterThan(3);
          expect(hd, label).toBeLessThan(LAIR_R - 2);
          const dist = walk(gen, Math.floor(lair.hx), Math.floor(lair.hy));
          starts.forEach((s, p) => expect(Number.isFinite(dist[(s.y + 3) * w + s.x]), `${label}: P${p} cannot walk to the lair`).toBe(true));
        }
      }
    }
  });

  it('is as far from every hall as from any other, and as far to walk for one team as for the other', () => {
    for (const type of Object.keys(MAP_TYPES)) {
      for (const layout of LAYOUTS) {
        for (let seed = 1; seed <= 5; seed++) {
          const label = `${type} ${layout} seed ${seed}`;
          const cfg = mapConfig(type, teamsOf(layout), seed * 91 + 3, 0, true);
          const gen = generateMap(cfg);
          const lair = gen.lair!;
          const { w, starts } = gen.map;
          // In a straight line the ring is the same distance from every hall: it is the middle of the map.
          const line = starts.map((s) => Math.sqrt((s.x - lair.x) * (s.x - lair.x) + (s.y - lair.y) * (s.y - lair.y)));
          expect(Math.max(...line) - Math.min(...line), label).toBeLessThan(1.5);
          if (new Set(cfg.players.map((p) => p.team)).size !== 2 || layout.startsWith('ffa')) continue;
          // On foot: two teams of the same size sit as mirror images of each other, so their walks to the
          // middle of the ring, shortest to longest, must be much the same. Not the same to the tile: the
          // woods and ponds on the way are not mirrored, and the measure counts a diagonal step as 1.41,
          // which by itself makes a walk up to 8% longer in one direction than in another.
          const dist = walk(gen, lair.x + 1, lair.y);
          const by: number[][] = [[], []];
          starts.forEach((s, p) => by[cfg.players[p].team].push(dist[(s.y + 3) * w + s.x]));
          by[0].sort((a, b) => a - b);
          by[1].sort((a, b) => a - b);
          for (let i = 0; i < by[0].length; i++) {
            const gap = Math.abs(by[0][i] - by[1][i]) / Math.max(by[0][i], by[1][i]);
            expect(gap, `${label}: ${by[0].map((d) => d.toFixed(0)).join(',')} against ${by[1].map((d) => d.toFixed(0)).join(',')}`).toBeLessThan(0.25);
          }
        }
      }
    }
  });

  it('leaves the map of a match without wilds exactly as it was', () => {
    for (const type of Object.keys(MAP_TYPES)) {
      const a = generateMap(mapConfig(type, teamsOf('4v4'), 4242));
      const cfg = mapConfig(type, teamsOf('4v4'), 4242);
      (cfg as unknown as Record<string, unknown>).wilds = undefined;
      const b = generateMap(cfg);
      expect(a.lair).toBeNull();
      expect(b.lair).toBeNull();
      expect(Buffer.from(a.map.terrain).equals(Buffer.from(b.map.terrain))).toBe(true);
      expect(Buffer.from(a.map.resT).equals(Buffer.from(b.map.resT))).toBe(true);
      // With wilds it is another map round the middle, and the same one everywhere else near the bases.
      const c = generateMap(mapConfig(type, teamsOf('4v4'), 4242, 0, true));
      expect(c.lair).not.toBeNull();
      expect(c.map.starts).toEqual(a.map.starts);
      expect(c.waystones).toEqual(a.waystones);
    }
  });
});

describe('what it takes to slay it', () => {
  // Real fights (scripts/arena-lib.ts): an army walks into the ring from outside and is given the one order.
  // These pin the beast's place in the match, not exact figures: the first one is fought by the armies of
  // minute twelve to twenty, and it must take a real force and cost a real part of it.
  it('falls to a committed army of the Banner Age, at a price', () => {
    const r = beastFight({ units: { militia: 30 }, age: 1, techs: 'all' });
    expect(r.slain).toBe(true);
    expect(r.seconds).toBeGreaterThan(40);
    expect(r.seconds).toBeLessThan(120);
    expect(r.valueLost / r.value).toBeGreaterThan(0.15);
    expect(r.valueLost / r.value).toBeLessThan(0.6);
  });

  it('falls to lancers of the Citadel Age, at a price', () => {
    const r = beastFight({ units: { knight: 14 }, age: 2, techs: 'all' });
    expect(r.slain).toBe(true);
    expect(r.seconds).toBeGreaterThan(40);
    expect(r.seconds).toBeLessThan(120);
    expect(r.valueLost / r.value).toBeGreaterThan(0.15);
  });

  it('is too much for a raiding party', () => {
    const r = beastFight({ units: { militia: 12 }, age: 1 });
    expect(r.slain).toBe(false);
    expect(r.lost.militia).toBe(12);
    const s = beastFight({ units: { scout: 10 }, age: 1, techs: 'all' });
    expect(s.slain).toBe(false);
  });

  it('is not for shooters alone before the Citadel Age', () => {
    const r = beastFight({ units: { archer: 30 }, age: 1, techs: 'all' });
    expect(r.slain).toBe(false);
    expect(r.beastLeft).toBeGreaterThan(0.4);
  });

  it('is worth more to the team than it costs it', () => {
    // The price of the first fight against what four players are paid for it (the boon comes on top).
    const r = beastFight({ units: { militia: 24, archer: 10 }, age: 2, techs: 'all' });
    expect(r.slain).toBe(true);
    expect(r.valueLost).toBeLessThan(4 * 2 * BEAST_BOUNTY);
  });
});

describe('a whole match with wilds', () => {
  it('runs with bots on every map type without an error, the beast untouched by accident', () => {
    for (const type of Object.keys(MAP_TYPES)) {
      const cfg = defaultConfig();
      cfg.seed = 31;
      cfg.mapType = type;
      cfg.wilds = true;
      cfg.players = [0, 0, 1, 1].map((team, i) => ({ name: `B${i}`, team, color: i, faction: FAC[i % FAC.length], ai: 3 }));
      const s = createGame(cfg);
      const until14 = 14 * 60 * TICK_RATE;
      // Nothing of a bot's goes for the beast by itself: if it is wounded in these two minutes awake, it is
      // by a team whose bots have called a hunt for it (tests/beast_bots.test.ts has the hunt itself).
      const hunting: number[] = [];
      let roused = 0;
      while (s.tick < until14 && s.winner === -1) {
        step(s, []);
        for (const ev of beastEvents(s)) {
          if (ev.what === 'hunt') hunting.push(ev.team);
          if (ev.what === 'roused') {
            roused++;
            expect(hunting.includes(ev.team), `${type}: wounded by team ${ev.team} at tick ${s.tick} without a hunt`).toBe(true);
          }
        }
      }
      expect(s.rt.errors, `${type}: ${s.rt.lastError}`).toBe(0);
      const beast = beastOf(s);
      if (roused === 0) {
        // Twelve minutes asleep, two awake, and whole.
        expect(beast, type).toBeDefined();
        expect(beastPhase(s), type).toBe(BEAST_AWAKE);
        expect(beast!.hp, type).toBe(maxHpOf(s, beast!));
        expect(s.ents.some((e) => e.k === K_UNIT && e.owner === WILD), type).toBe(true);
      }
      // Nobody has built in the ring (the waystone in its middle can be anybody's by now).
      expect(s.ents.filter((e) => e.k === K_BUILDING && e.type !== 'waystone' && e.owner >= 0 && inLair(s, e.x, e.y)).length, type).toBe(0);
    }
  });
});
