// The wilds: what lives on the map and belongs to nobody: the great beast, and the guarded camps (further
// down, where their rules are).
//
// The Cairnback lives in a lair at the middle of the map: a ring of standing stones, LAIR_R round the central
// Waystone. A standard match has it when GameConfig.wilds is on. Everything about it is fixed and can be read
// off the screen by every player, so that going for it is a plan and not a gamble:
//
//   - It sleeps until BEAST_WAKE. Asleep, it cannot be attacked.
//   - Awake and whole, it does nothing, and nothing attacks it by itself: that takes an order.
//   - It can be fought only from inside the ring. Whoever is sent at it walks in before striking or shooting.
//   - Wounded, it fights whoever stands inside the ring, the nearest first. It finishes a blow it has begun,
//     it outruns a horse, and it never leaves the ring.
//   - While nobody stands inside the ring it goes back to its place and mends fast. Once it is whole, what
//     each team did to it is forgotten: it cannot be worn down over a whole match, nor from the ring's edge.
//   - When it falls, the team that did most of the damage since it was last whole has the reward, whoever
//     struck the last blow: food and gold for each of its players (beastBounty()), and the boon (Cairnblood),
//     which lasts until the beast is back in its lair BEAST_RETURN later: the team's units mend when out
//     of a fight.
//   - It comes back awake, BEAST_GROWTH tougher every time, and worth BOUNTY_GROWTH more.
//   - It is as big as the teams of the match: its health follows the largest team (Beast.size, beastHealth()
//     in state.ts), so that a duel has a beast for one army and a 4v4 a beast for four.
//
// The beast is a unit owned by WILD. Nobody is its enemy as areEnemies() means it, so no unit, tower or stray
// shot goes for it by itself; canAttack() in combat.ts is where attacking it and being attacked by it are
// allowed (wildFight() below). It moves and strikes with ordinary orders, which units.ts gives it from
// wildWants(). Its state is GameState.beast, plain data that is hashed and saved with the rest.
//
// The guards of a camp are units owned by WILD too, and everything above about orders holds for them. What
// the rest of the simulation asks about a creature of the wilds, it asks here without knowing which kind it
// is: wildFight() (who may fight whom), wildWants() and wildPlace() (what it does), onWildGround() (where it
// can be fought from), wildHit() and wildSlain() (what happens when it is hurt and when it falls).

import { BEAST_TEAM, CAMP_R, FOOD, GOLD, K_UNIT, LAIR_R, MAX_PLAYERS, NEUTRAL, TICK_RATE, WILD } from './constants';
import { UNITS } from './defs';
import { heroBeast } from './heroes';
import { Beast, blockedAt, Camp, CELL, Entity, GameConfig, GameState, maxHpOf, spawnBuilding, spawnUnit } from './state';

/** The beast's key in UNITS. */
export const BEAST = 'cairnback';
/** Seconds into the match at which the beast wakes. */
export const BEAST_WAKE = 12 * 60;
/** Seconds from its fall until it is back in its lair. */
export const BEAST_RETURN = 10 * 60;
/** The share of its health a wounded beast mends every second while nobody stands inside its ring. */
export const BEAST_HEAL = 0.05;
/** Food, and as much gold, for every player of the team that slays it the first time. */
export const BEAST_BOUNTY = 300;
/** Every time it has been slain, the reward for the next time is this share of the first reward bigger. */
export const BOUNTY_GROWTH = 0.5;
/**
 * The boon. A unit of the team that holds it mends MEND_SHARE of its health a second (at least 1) once
 * its last cry of "under attack" is MEND_AFTER seconds old. Such a cry is raised at most every five seconds
 * while the blows keep coming, so that is ten to fifteen seconds after the last blow.
 */
export const MEND_AFTER = 15;
export const MEND_SHARE = 0.02;
/** What the screens call the boon. */
export const BOON_NAME = 'Cairnblood';
/** Ticks between two looks of a roused creature of the wilds at who is nearest. */
const WILD_SCAN = 10;

/** The key in UNITS of a camp's guards. */
export const GUARD = 'cairnling';
/** How many guards a full camp has. */
export const CAMP_GUARDS = 3;
/** How far from the middle of the den its guards stand. */
export const CAMP_POST = 2.4;
/** Stones on the ring round a den. */
export const CAMP_STONES = 6;
/** Seconds from the fall of a camp's last guard until its guards are back. */
export const CAMP_RETURN = 8 * 60;
/** The health a wounded guard mends every second while nobody stands on its camp's ground. */
export const CAMP_HEAL = 20;
/** Food, and as much gold, for the player who clears a camp: its hoard. */
export const CAMP_PRIZE = 150;

/** What the beast is doing, for the screens (beastPhase()). */
export const BEAST_NONE = 0;
export const BEAST_ASLEEP = 1;
/** Awake and whole: it waits to be attacked. */
export const BEAST_AWAKE = 2;
/** Wounded: it fights whoever is inside its ring, and mends while nobody is. */
export const BEAST_ROUSED = 3;
/** Slain: gone until `due`. */
export const BEAST_GONE = 4;

/** The lair as the map generator lays it out (mapgen.ts). */
export interface Lair {
  /** Centre of the ring: the middle of the central Waystone. */
  x: number;
  y: number;
  /** Where the beast lies. */
  hx: number;
  hy: number;
  /** The standing stones of the ring: one tile each. */
  stones: { tx: number; ty: number }[];
}

/**
 * What every player of the team is paid, in food and as much again in gold, for slaying a beast that has
 * fallen `slain` times before. The screens show it before the fight, like the beast's health.
 */
export function beastBounty(slain: number): number {
  return Math.round(BEAST_BOUNTY * (1 + BOUNTY_GROWTH * slain));
}

/** Does a match with this config have wilds? Keepfall never has, whatever the config says. */
export function hasWilds(config: GameConfig): boolean {
  return config.wilds === true && config.mode !== 'keepfall';
}

/** The beast of a match that has none. */
export function noBeast(): Beast {
  return { on: false, x: 0, y: 0, hx: 0, hy: 0, id: 0, due: 0, hurt: 0, dmg: [], boon: -1, slain: 0, size: BEAST_TEAM };
}

/** Put the lair and the sleeping beast on the map of a new match. */
export function placeBeast(state: GameState, lair: Lair): void {
  for (const st of lair.stones) spawnBuilding(state, 'cairn', NEUTRAL, st.tx, st.ty, true);
  const e = spawnUnit(state, BEAST, WILD, lair.hx, lair.hy);
  // It lies with its back to the Waystone.
  const dx = lair.hx - lair.x;
  const dy = lair.hy - lair.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > 0.01) { e.dx = dx / d; e.dy = dy / d; }
  const dmg: number[] = [];
  for (let i = 0; i < MAX_PLAYERS; i++) dmg.push(0);
  // The beast is as big as the largest team that can come for it, counted now and for the whole match.
  const seats: number[] = [];
  let size = 1;
  for (const p of state.players) {
    seats[p.team] = (seats[p.team] || 0) + 1;
    if (seats[p.team] > size) size = seats[p.team];
  }
  state.beast = {
    on: true, x: lair.x, y: lair.y, hx: lair.hx, hy: lair.hy, id: e.id, due: BEAST_WAKE * TICK_RATE, hurt: 0, dmg, boon: -1, slain: 0, size,
  };
  e.hp = maxHpOf(state, e);
}

/** Is the point inside the ring of stones? */
export function inLair(state: GameState, x: number, y: number): boolean {
  const b = state.beast;
  const dx = x - b.x;
  const dy = y - b.y;
  return dx * dx + dy * dy <= LAIR_R * LAIR_R;
}

/** What the beast is doing: BEAST_NONE in a match without one, else BEAST_ASLEEP ... BEAST_GONE. */
export function beastPhase(state: GameState): number {
  const b = state.beast;
  if (!b || !b.on) return BEAST_NONE;
  if (b.id === 0) return BEAST_GONE;
  if (b.due > 0) return BEAST_ASLEEP;
  return b.hurt === 0 ? BEAST_AWAKE : BEAST_ROUSED;
}

/** The living beast (asleep or awake), if the match has one just now. */
export function beastOf(state: GameState): Entity | undefined {
  const b = state.beast;
  return b && b.id !== 0 ? state.rt.byId.get(b.id) : undefined;
}

/** Is this unit asleep? Only the beast ever is, before it first wakes. The screens show a sleeper lying down. */
export function isAsleep(state: GameState, e: Entity): boolean {
  const b = state.beast;
  return b.on && e.id === b.id && b.due > 0;
}

/**
 * canAttack() where one of the two belongs to the wilds. A creature of the wilds goes for people, never for
 * what they built. A player's unit may go for the beast once it is awake, and for a camp's guard at any time;
 * a ram may not (it only breaks buildings), and a tower cannot be told to.
 */
export function wildFight(state: GameState, e: Entity, t: Entity): boolean {
  if (e.owner === WILD) return t.k === K_UNIT && t.owner >= 0;
  if (e.k !== K_UNIT || e.owner < 0 || UNITS[e.type].onlyBuildings) return false;
  const b = state.beast;
  if (b.on && t.id === b.id) return b.due === 0;
  return campOf(state, t.id) >= 0;
}

/**
 * The unit of any player nearest to (x, y) among those that stand within `r` of (gx, gy), the ground of a
 * creature of the wilds: its id, or 0 when nobody stands there. (Of two that are equally near, the one that
 * has been on the map longer, so that every peer picks the same.)
 */
function nearestOnGround(state: GameState, gx: number, gy: number, r: number, x: number, y: number): number {
  const rt = state.rt;
  const cx0 = Math.max(0, Math.floor((gx - r) / CELL));
  const cy0 = Math.max(0, Math.floor((gy - r) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((gx + r) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((gy + r) / CELL));
  let best = 0;
  let bestD = 1e18;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const t = cell[i];
        if (t.k !== K_UNIT || t.dead || t.owner < 0) continue;
        const gdx = t.x - gx;
        const gdy = t.y - gy;
        if (gdx * gdx + gdy * gdy > r * r) continue;
        const dx = t.x - x;
        const dy = t.y - y;
        const d = Math.sqrt(dx * dx + dy * dy) - UNITS[t.type].radius;
        if (d < bestD || (d === bestD && t.id < best)) { bestD = d; best = t.id; }
      }
    }
  }
  return best;
}

/** The unit of any player that stands inside the beast's ring nearest to (x, y): its id, or 0 when the ring is empty. */
export function nearestInLair(state: GameState, x: number, y: number): number {
  return nearestOnGround(state, state.beast.x, state.beast.y, LAIR_R, x, y);
}

/**
 * What the beast wants to do this tick: -1 nothing at all (it sleeps), 0 go back to its place, or the id of
 * the unit it goes for. Wounded, that is the nearest unit of any player inside the ring; it looks again every
 * WILD_SCAN ticks and in between stays with the one it has while that one is alive and inside.
 */
export function beastWants(state: GameState, e: Entity): number {
  const b = state.beast;
  if (!b.on || b.id !== e.id) return 0;
  if (b.due > 0) return -1;
  if (b.hurt === 0) return 0;
  const o = e.order;
  if (o && o.t === 'attack' && (state.tick + e.id) % WILD_SCAN !== 0) {
    const t = state.rt.byId.get(o.id);
    if (t && !t.dead && t.owner >= 0 && inLair(state, t.x, t.y)) return t.id;
  }
  return nearestInLair(state, e.x, e.y);
}

/**
 * What a creature of the wilds wants to do this tick, whichever kind it is: -1 nothing at all (it sleeps), 0
 * go back to its place (wildPlace()), or the id of the unit it goes for.
 */
export function wildWants(state: GameState, e: Entity): number {
  if (e.id === state.beast.id) return beastWants(state, e);
  const c = campOf(state, e.id);
  return c >= 0 ? guardWants(state, state.camps[c], e) : 0;
}

/**
 * Where a creature of the wilds belongs: `x`, `y` is its place, where it goes back to when it has nobody to
 * fight, and `gx`, `gy` the middle of its ground. Null for one that has neither (there is none such).
 */
export function wildPlace(state: GameState, e: Entity): { x: number; y: number; gx: number; gy: number } | null {
  const b = state.beast;
  if (e.id === b.id) return { x: b.hx, y: b.hy, gx: b.x, gy: b.y };
  const c = campOf(state, e.id);
  if (c < 0) return null;
  const camp = state.camps[c];
  const j = camp.ids.indexOf(e.id);
  return { x: camp.posts[2 * j], y: camp.posts[2 * j + 1], gx: camp.x, gy: camp.y };
}

/**
 * Is the point on the ground of the creature of the wilds `t`: inside the ring of the lair for the beast,
 * inside the ring of its camp for a guard? That is where it can be fought from, and it never leaves it.
 */
export function onWildGround(state: GameState, t: Entity, x: number, y: number): boolean {
  if (t.id === state.beast.id) return inLair(state, x, y);
  const c = campOf(state, t.id);
  return c >= 0 && inCamp(state.camps[c], x, y);
}

/** Put the creature of the wilds `e` back on the ring of radius `r` round (gx, gy), if it stands outside it. */
function keepIn(state: GameState, e: Entity, gx: number, gy: number, r: number): void {
  const dx = e.x - gx;
  const dy = e.y - gy;
  const d2 = dx * dx + dy * dy;
  if (d2 <= r * r) return;
  const k = r / Math.sqrt(d2);
  // (A hair inside the line, so that rounding never leaves it a hair outside.)
  const nx = gx + dx * k * 0.999;
  const ny = gy + dy * k * 0.999;
  if (blockedAt(state, nx, ny, -1)) return;
  e.x = nx;
  e.y = ny;
}

/**
 * No creature of the wilds leaves its ring: not the beast, not a camp's guard. It does not walk out of it
 * (see wildMind() in units.ts); and where the press of a fight at the very edge has put one over the line
 * all the same, this puts it back. Called by step() once everything has moved.
 */
export function keepWilds(state: GameState): void {
  const byId = state.rt.byId;
  const b = state.beast;
  if (b.on && b.id !== 0) {
    const e = byId.get(b.id);
    if (e && !e.dead) keepIn(state, e, b.x, b.y, LAIR_R);
  }
  const camps = state.camps;
  for (let c = 0; c < camps.length; c++) {
    const camp = camps[c];
    for (let j = 0; j < camp.ids.length; j++) {
      const e = camp.ids[j] !== 0 ? byId.get(camp.ids[j]) : undefined;
      if (e && !e.dead) keepIn(state, e, camp.x, camp.y, CAMP_R);
    }
  }
}

/** A creature of the wilds is about to lose `dmg` health to something of player `srcOwner`. Called by applyDamage() before the health comes off. */
export function wildHit(state: GameState, t: Entity, srcOwner: number, dmg: number): void {
  if (t.id === state.beast.id) beastHit(state, t, srcOwner, dmg);
  else guardHit(state, t, srcOwner, dmg);
}

/** A creature of the wilds has fallen to something of player `byOwner` (-1: to nobody). Called by killEntity(). */
export function wildSlain(state: GameState, t: Entity, byOwner: number): void {
  if (t.id === state.beast.id) beastSlain(state, t, byOwner);
  else guardSlain(state, t, byOwner);
}

/**
 * The beast is about to lose `dmg` health to something of player `srcOwner`: the damage goes on that team's
 * account, and a beast that was whole is wounded now. Called by applyDamage() before the health comes off.
 */
export function beastHit(state: GameState, t: Entity, srcOwner: number, dmg: number): void {
  const b = state.beast;
  if (!b.on || b.id !== t.id) return;
  const team = srcOwner >= 0 ? state.rt.teams[srcOwner] : -1;
  if (team >= 0) b.dmg[team] = (b.dmg[team] || 0) + Math.min(dmg, t.hp);
  if (b.hurt === 0) state.events.push({ t: 'beast', what: 'roused', team });
  b.hurt = state.tick;
}

/**
 * The team that has done most to the beast since it was last whole (-1: nobody has touched it). Of teams that
 * have done as much as each other, `first` if it is one of them (the team of the last blow), else the lowest.
 */
export function beastLeader(state: GameState, first = -1): number {
  const dmg = state.beast.dmg;
  let top = 0;
  for (let i = 0; i < dmg.length; i++) if (dmg[i] > top) top = dmg[i];
  if (top <= 0) return -1;
  if (first >= 0 && dmg[first] === top) return first;
  for (let i = 0; i < dmg.length; i++) if (dmg[i] === top) return i;
  return -1;
}

/** The beast `t` has fallen to something of player `byOwner` (-1: to nobody): the reward is paid and its return is set. */
export function beastSlain(state: GameState, t: Entity, byOwner: number): void {
  const b = state.beast;
  if (!b.on || b.id !== t.id) return;
  const team = beastLeader(state, byOwner >= 0 ? state.rt.teams[byOwner] : -1);
  if (team >= 0) {
    const pay = beastBounty(b.slain);
    for (const p of state.players) {
      if (p.team !== team || p.defeated) continue;
      p.res[FOOD] += pay;
      p.res[GOLD] += pay;
      p.score.gathered[FOOD] += pay;
      p.score.gathered[GOLD] += pay;
    }
    // In a match with heroes, the heroes of that team that are at the lair learn from it too.
    if (state.rt.heroic) heroBeast(state, t, team, b.slain);
  }
  b.id = 0;
  b.due = state.tick + BEAST_RETURN * TICK_RATE;
  b.hurt = 0;
  for (let i = 0; i < b.dmg.length; i++) b.dmg[i] = 0;
  b.boon = team;
  b.slain++;
  state.events.push({ t: 'beast', what: 'slain', team });
}

/**
 * Once a tick, from step(), after the spatial grid is built: the beast's clock, its mending and the boon, and
 * the camps' clocks and the mending of their guards. Does nothing in a match that has neither.
 */
export function updateWilds(state: GameState): void {
  if (state.camps.length > 0) updateCamps(state);
  const b = state.beast;
  if (!b.on) return;
  const tick = state.tick;
  if (b.due > 0 && tick >= b.due) {
    b.due = 0;
    if (b.id !== 0) {
      state.events.push({ t: 'beast', what: 'wake', team: -1 });
    } else {
      // Back in its lair, awake; the boon of its last fall is over.
      const e = spawnUnit(state, BEAST, WILD, b.hx, b.hy);
      b.id = e.id;
      e.hp = maxHpOf(state, e); // tougher than the last time: BEAST_GROWTH (beastHealth())
      state.events.push({ t: 'beast', what: 'back', team: b.boon });
      b.boon = -1;
    }
  }
  // While nobody stands inside its ring, a wounded beast mends; whole again, the fight so far is forgotten.
  if (b.id !== 0 && b.hurt > 0) {
    const e = state.rt.byId.get(b.id);
    if (e && !e.dead && nearestInLair(state, e.x, e.y) === 0) {
      const max = maxHpOf(state, e);
      e.hp = Math.min(max, e.hp + Math.max(1, Math.round((max * BEAST_HEAL) / TICK_RATE)));
      if (e.hp >= max) {
        b.hurt = 0;
        for (let i = 0; i < b.dmg.length; i++) b.dmg[i] = 0;
        state.events.push({ t: 'beast', what: 'whole', team: -1 });
      }
    }
  }
  // The boon: once a second, the units of the team that holds it mend when out of a fight.
  if (b.boon >= 0 && tick % TICK_RATE === 0) {
    const teams = state.rt.teams;
    const after = MEND_AFTER * TICK_RATE;
    for (const e of state.ents) {
      if (e.k !== K_UNIT || e.dead || e.owner < 0 || teams[e.owner] !== b.boon || tick - e.hitT <= after) continue;
      const max = maxHpOf(state, e);
      if (e.hp < max) e.hp = Math.min(max, e.hp + Math.max(1, Math.round(max * MEND_SHARE)));
    }
  }
}

// ---------------------------------------------------------------------------
// Guarded camps
// ---------------------------------------------------------------------------
//
// A match whose GameConfig.camps is on has one camp for every player: a den, a ring of stones CAMP_R round
// it, and CAMP_GUARDS guards (Cairnlings). The map generator gives every seat its camp at the same distance
// and bearing from its own base, as it does with the neutral resources (mapgen.ts). Like the beast, a camp
// is fixed and can be read off the screen by everybody:
//
//   - The guards stand by their den from the first minute. They go for nobody who has not gone for them, and
//     nothing attacks them by itself: that takes an order.
//   - A guard can be fought only from inside the camp's ring. Whoever is sent at one walks in first.
//   - Once one of them is wounded the camp is roused: all its guards fight whoever stands inside the ring,
//     the nearest first. They never leave the ring.
//   - While nobody stands inside the ring they go back to their places and mend fast: CAMP_HEAL health a
//     second each. Once they are whole the camp is at rest again, and what anybody did to it is forgotten. A
//     guard that has fallen stays fallen all the same, until the camp has been cleared and is full again.
//   - Whoever is sent at a guard goes on to the next one when it falls: the order is against the camp.
//   - When the last guard falls the camp is cleared, and the player whose units did most of the damage to
//     its guards since it was last at rest has its hoard, whoever struck the last blow: CAMP_PRIZE food and
//     as much gold. It is one player's prize, not a team's, and it is the same every time.
//   - CAMP_RETURN later the guards are back, the same as before, and the hoard with them.
//
// The state is GameState.camps (Camp in state.ts): plain data, hashed and saved with the rest.

/** A camp as the map generator lays it out (mapgen.ts). */
export interface CampSite {
  /** The middle of the den: the corner where its four tiles meet. */
  x: number;
  y: number;
  /** The player whose base it was laid out for. */
  home: number;
  /** Where its guards stand, as x, y pairs. */
  posts: number[];
  /** The stones of its ring: one tile each. */
  stones: { tx: number; ty: number }[];
}

/** Does a match with this config have guarded camps? Keepfall never has, whatever the config says. */
export function hasCamps(config: GameConfig): boolean {
  return config.camps === true && config.mode !== 'keepfall';
}

/** Put the dens, their rings and their guards on the map of a new match. */
export function placeCamps(state: GameState, sites: CampSite[]): void {
  for (const site of sites) {
    spawnBuilding(state, 'den', NEUTRAL, site.x - 1, site.y - 1, true);
    for (const st of site.stones) spawnBuilding(state, 'denstone', NEUTRAL, st.tx, st.ty, true);
  }
  // The guards after everything that stands still, camp by camp.
  for (const site of sites) {
    const dmg: number[] = [];
    for (let i = 0; i < MAX_PLAYERS; i++) dmg.push(0);
    const ids: number[] = [];
    for (let j = 0; 2 * j < site.posts.length; j++) ids.push(0);
    const camp: Camp = { x: site.x, y: site.y, home: site.home, posts: site.posts.slice(), ids, hurt: 0, dmg, due: 0, cleared: 0, by: -1 };
    state.camps.push(camp);
    fillCamp(state, camp);
  }
}

/** Stand a guard on every post of the camp, facing away from the den. */
function fillCamp(state: GameState, camp: Camp): void {
  for (let j = 0; j < camp.ids.length; j++) {
    const px = camp.posts[2 * j];
    const py = camp.posts[2 * j + 1];
    const e = spawnUnit(state, GUARD, WILD, px, py);
    const dx = px - camp.x;
    const dy = py - camp.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > 0.01) { e.dx = dx / d; e.dy = dy / d; }
    camp.ids[j] = e.id;
  }
}

/** The camp that the unit with this id guards: its index in state.camps, or -1. */
export function campOf(state: GameState, id: number): number {
  const camps = state.camps;
  for (let c = 0; c < camps.length; c++) {
    const ids = camps[c].ids;
    for (let j = 0; j < ids.length; j++) if (ids[j] === id) return c;
  }
  return -1;
}

/** Is the point inside the camp's ring of stones? */
export function inCamp(camp: Camp, x: number, y: number): boolean {
  const dx = x - camp.x;
  const dy = y - camp.y;
  return dx * dx + dy * dy <= CAMP_R * CAMP_R;
}

/** The guards the camp has left. */
export function campGuards(camp: Camp): number {
  let n = 0;
  for (let j = 0; j < camp.ids.length; j++) if (camp.ids[j] !== 0) n++;
  return n;
}

/**
 * What a guard wants to do this tick: 0 go back to its place, or the id of the unit it goes for. While its
 * camp is roused that is the nearest unit of any player inside the ring; like the beast it looks again every
 * WILD_SCAN ticks and in between stays with the one it has while that one is alive and inside.
 */
function guardWants(state: GameState, camp: Camp, e: Entity): number {
  if (camp.hurt === 0) return 0;
  const o = e.order;
  if (o && o.t === 'attack' && (state.tick + e.id) % WILD_SCAN !== 0) {
    const t = state.rt.byId.get(o.id);
    if (t && !t.dead && t.owner >= 0 && inCamp(camp, t.x, t.y)) return t.id;
  }
  return nearestOnGround(state, camp.x, camp.y, CAMP_R, e.x, e.y);
}

/** A guard is about to lose `dmg` health to something of player `srcOwner`: it goes on that player's account, and the camp is roused. */
function guardHit(state: GameState, t: Entity, srcOwner: number, dmg: number): void {
  const c = campOf(state, t.id);
  if (c < 0) return;
  const camp = state.camps[c];
  if (srcOwner >= 0) camp.dmg[srcOwner] = (camp.dmg[srcOwner] || 0) + Math.min(dmg, t.hp);
  camp.hurt = Math.max(1, state.tick);
}

/**
 * The player who has done most to the camp's guards since it was last at rest (-1: nobody has touched them). Of
 * players who have done as much as each other, `first` if it is one of them (the player of the last blow),
 * else the one with the lowest number.
 */
export function campLeader(camp: Camp, first = -1): number {
  const dmg = camp.dmg;
  let top = 0;
  for (let i = 0; i < dmg.length; i++) if (dmg[i] > top) top = dmg[i];
  if (top <= 0) return -1;
  if (first >= 0 && dmg[first] === top) return first;
  for (let i = 0; i < dmg.length; i++) if (dmg[i] === top) return i;
  return -1;
}

/**
 * The guard `t` has fallen to something of player `byOwner` (-1: to nobody). While the camp has guards left,
 * everyone who was sent at this one goes on to the nearest of them. With the last guard the camp is cleared:
 * its hoard is paid and the return of its guards is set.
 */
function guardSlain(state: GameState, t: Entity, byOwner: number): void {
  const c = campOf(state, t.id);
  if (c < 0) return;
  const camp = state.camps[c];
  const byId = state.rt.byId;
  camp.ids[camp.ids.indexOf(t.id)] = 0;
  if (campGuards(camp) > 0) {
    for (const e of state.ents) {
      const o = e.order;
      if (e.k !== K_UNIT || e.dead || !o || o.t !== 'attack' || o.id !== t.id) continue;
      let next = 0;
      let nextD = 1e18;
      for (let j = 0; j < camp.ids.length; j++) {
        const g = camp.ids[j] !== 0 ? byId.get(camp.ids[j]) : undefined;
        if (!g || g.dead) continue;
        const dx = g.x - e.x;
        const dy = g.y - e.y;
        const d = dx * dx + dy * dy;
        if (d < nextD) { nextD = d; next = g.id; }
      }
      if (next === 0) continue;
      o.id = next;
      e.path = null;
      e.pw = false;
      e.goalT = -1;
      e.fail = 0;
      e.stuck = 0;
    }
    return;
  }
  const player = campLeader(camp, byOwner);
  const p = player >= 0 ? state.players[player] : undefined;
  if (p && !p.defeated) {
    p.res[FOOD] += CAMP_PRIZE;
    p.res[GOLD] += CAMP_PRIZE;
    p.score.gathered[FOOD] += CAMP_PRIZE;
    p.score.gathered[GOLD] += CAMP_PRIZE;
  }
  camp.due = state.tick + CAMP_RETURN * TICK_RATE;
  camp.hurt = 0;
  for (let i = 0; i < camp.dmg.length; i++) camp.dmg[i] = 0;
  camp.cleared++;
  camp.by = p && !p.defeated ? player : -1;
  state.events.push({ t: 'camp', what: 'cleared', camp: c, player: camp.by });
}

/** The camps' part of updateWilds(): the return of the guards, and their mending while nobody is inside the ring. */
function updateCamps(state: GameState): void {
  const tick = state.tick;
  const camps = state.camps;
  const byId = state.rt.byId;
  for (let c = 0; c < camps.length; c++) {
    const camp = camps[c];
    if (camp.due > 0) {
      if (tick < camp.due) continue;
      camp.due = 0;
      fillCamp(state, camp);
      state.events.push({ t: 'camp', what: 'back', camp: c, player: -1 });
      continue;
    }
    // While nobody stands inside the ring of a roused camp, the guards it has left mend, and fast: stepping
    // out of the ring gives back more than a volley took. Once they are whole the camp is at rest again and
    // what each player did to them is forgotten, as with the beast: the hoard is for whoever does most in
    // the fight that ends it, and a player who walked away has no claim. (The fallen stay fallen all the same.)
    if (camp.hurt === 0) continue;
    if (nearestOnGround(state, camp.x, camp.y, CAMP_R, camp.x, camp.y) !== 0) continue;
    let whole = true;
    for (let j = 0; j < camp.ids.length; j++) {
      const e = camp.ids[j] !== 0 ? byId.get(camp.ids[j]) : undefined;
      if (!e || e.dead) continue;
      const max = maxHpOf(state, e);
      if (e.hp < max) e.hp = Math.min(max, e.hp + CAMP_HEAL / TICK_RATE);
      if (e.hp < max) whole = false;
    }
    if (!whole) continue;
    camp.hurt = 0;
    for (let i = 0; i < camp.dmg.length; i++) camp.dmg[i] = 0;
  }
}
