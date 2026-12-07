// The wilds: what lives on the map and belongs to nobody. For now that is one creature, the great beast.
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
// beastWants(). Its state is GameState.beast, plain data that is hashed and saved with the rest.

import { BEAST_TEAM, FOOD, GOLD, K_UNIT, LAIR_R, MAX_PLAYERS, NEUTRAL, TICK_RATE, WILD } from './constants';
import { UNITS } from './defs';
import { Beast, CELL, Entity, GameConfig, GameState, maxHpOf, spawnBuilding, spawnUnit } from './state';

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
/** Ticks between two looks of the roused beast at who is nearest. */
const BEAST_SCAN = 10;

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
 * canAttack() where one of the two belongs to the wilds. The beast goes for people, never for what they
 * built. A player's unit may go for the beast once it is awake; a ram may not (it only breaks buildings),
 * and a tower cannot be told to.
 */
export function wildFight(state: GameState, e: Entity, t: Entity): boolean {
  if (e.owner === WILD) return t.k === K_UNIT && t.owner >= 0;
  const b = state.beast;
  return e.k === K_UNIT && e.owner >= 0 && !UNITS[e.type].onlyBuildings && b.on && t.id === b.id && b.due === 0;
}

/**
 * The unit of any player that stands inside the ring nearest to (x, y): its id, or 0 when the ring is empty.
 * (Of two that are equally near, the one that has been on the map longer, so that every peer picks the same.)
 */
export function nearestInLair(state: GameState, x: number, y: number): number {
  const b = state.beast;
  const rt = state.rt;
  const cx0 = Math.max(0, Math.floor((b.x - LAIR_R) / CELL));
  const cy0 = Math.max(0, Math.floor((b.y - LAIR_R) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((b.x + LAIR_R) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((b.y + LAIR_R) / CELL));
  let best = 0;
  let bestD = 1e18;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const t = cell[i];
        if (t.k !== K_UNIT || t.dead || t.owner < 0 || !inLair(state, t.x, t.y)) continue;
        const dx = t.x - x;
        const dy = t.y - y;
        const d = Math.sqrt(dx * dx + dy * dy) - UNITS[t.type].radius;
        if (d < bestD || (d === bestD && t.id < best)) { bestD = d; best = t.id; }
      }
    }
  }
  return best;
}

/**
 * What the beast wants to do this tick: -1 nothing at all (it sleeps), 0 go back to its place, or the id of
 * the unit it goes for. Wounded, that is the nearest unit of any player inside the ring; it looks again every
 * BEAST_SCAN ticks and in between stays with the one it has while that one is alive and inside.
 */
export function beastWants(state: GameState, e: Entity): number {
  const b = state.beast;
  if (!b.on || b.id !== e.id) return 0;
  if (b.due > 0) return -1;
  if (b.hurt === 0) return 0;
  const o = e.order;
  if (o && o.t === 'attack' && (state.tick + e.id) % BEAST_SCAN !== 0) {
    const t = state.rt.byId.get(o.id);
    if (t && !t.dead && t.owner >= 0 && inLair(state, t.x, t.y)) return t.id;
  }
  return nearestInLair(state, e.x, e.y);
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
  }
  b.id = 0;
  b.due = state.tick + BEAST_RETURN * TICK_RATE;
  b.hurt = 0;
  for (let i = 0; i < b.dmg.length; i++) b.dmg[i] = 0;
  b.boon = team;
  b.slain++;
  state.events.push({ t: 'beast', what: 'slain', team });
}

/** Once a tick, from step(), after the spatial grid is built: the beast's clock, its mending, and the boon. Does nothing in a match without wilds. */
export function updateWilds(state: GameState): void {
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
