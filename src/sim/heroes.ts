// Heroes: one hero for every player, in a match whose GameConfig.heroes is on.
//
// It is an optional rule and it is off unless the match asks for it: the default match has no heroes, and
// then nothing in this file runs (Runtime.heroic). Keepfall never has heroes. With heroes on, every player
// starts with one behind their Great Hall, of the class they picked before the match (PlayerSetup.hero; the
// classes and their skills are HEROES in defs.ts, and each class is a unit in UNITS). Like the great beast
// and the camps, a hero is made so that it can be planned with and planned against: nothing about it is
// hidden, nothing is random and nothing has to be pressed at the right moment.
//
//   - A hero is a unit like any other: it takes the orders every soldier takes, it has a stance, it counts
//     for nothing in the population, and anybody can see it and fight it.
//   - It gains experience when a unit or building of its team kills an enemy unit, or a guard of a camp,
//     within HERO_XP_RANGE tiles of it: a share of what that unit costs (HERO_XP_PER), a larger share for a
//     soldier than for a villager, and fixed amounts for a guard and for an enemy hero (heroXp()). Heroes of
//     one team that are in range share it equally. Buildings give none.
//   - The great beast is a team's prize, and its experience goes the way of its reward: to the team that did
//     most of the damage, not to the one that struck last (heroBeast(), called by beastSlain() in wilds.ts).
//     Every hero of that team within HERO_XP_RANGE of where it fell gains the same fixed amount, more for a
//     beast that has fallen before (heroBeastXp()). It is not shared, so a team gains most by bringing all
//     its heroes, and nobody gains anything by keeping the others away.
//   - Experience makes levels (HERO_XP), up to HERO_MAX_LEVEL. Every level adds a fixed share of its first
//     health and attack (heroFold() in defs.ts), and at three fixed levels it learns the next skill of its
//     class. A skill is steady: a change to its own numbers, a rule that holds for every blow, or an aura
//     for the units of its team around it. Auras of one kind do not add up.
//   - Out of a fight it mends by itself (HERO_MEND, once its last cry of "under attack" is HERO_REST old).
//   - When it falls it is gone for heroWait(level) seconds, longer with every level, and then comes back
//     behind its player's oldest Great Hall with the level and the experience it had. While the player has
//     no finished Great Hall it waits. Whoever felled it gains experience for it. It cannot be deleted.
//   - Its place is behind the hall: on the side away from the middle of the map (heroPlace()). That is
//     where it starts and where it comes back, and it is the same place for every player seen from the
//     middle. (It started at the west end of the row below the hall and came back below the hall once, for
//     everybody: a place that faces the enemy for a player in the north and is out of the way for one in
//     the south. See "The outriders" in docs/BALANCE.md for what such a thing can do.)
//   - The hero of a defeated player is gone for good.
//
// The state is Player.hero (HeroState in state.ts): plain data, hashed and saved with the rest. The auras
// are derived from it afresh at the start of every tick (Runtime.auras).

import { FOOD, GOLD, K_BUILDING, K_UNIT, TICK_RATE, WILD, WOOD } from './constants';
import { applyDamage, canAttack } from './combat';
import {
  AtkType, AuraKind, CLEAVE_R, CLEAVE_SHARE, HERO_KEYS, HERO_MAX_LEVEL, HERO_XP, heroAuras, heroHas, HEROES, heroSplash,
  Stats, UNBOWED_SHARE, UNITS,
} from './defs';
import {
  AURA_MEND, AURA_MIGHT, AURA_WARD, blockedAt, CELL, ensureRegions, Entity, GameConfig, GameState, HeroState, maxHpOf,
  nearestFreeTile, Player, refreshStats, spawnUnit,
} from './state';
import { BOUNTY_GROWTH, GUARD, onWildGround } from './wilds';

/** A hero gains experience from what dies within this many tiles of it. */
export const HERO_XP_RANGE = 10;
/**
 * An enemy unit is worth one point of experience for every so much food, wood and gold of its price: a soldier
 * (whatever is trained to fight, a siege engine too) for every `soldier` of it, and a unit that gathers or
 * builds, a villager, for every `worker` of it. So an army teaches a hero more than the people in the fields
 * do: a swordsman is worth seven points and a villager two, where both were worth a tenth of their price once
 * (seven and five) and a raid on the fields taught nearly what a battle did. The owner asked for that after
 * playing with heroes ("Heroes that learn faster" in docs/BALANCE.md) ...
 */
export const HERO_XP_PER = { soldier: 10, worker: 25 };
/** ... a guard of a camp this much ... */
export const HERO_XP_GUARD = 40;
/** ... and an enemy hero this much, and HERO_XP_HERO_LEVEL more for every level it has. */
export const HERO_XP_HERO = 50;
export const HERO_XP_HERO_LEVEL = 25;
/**
 * The great beast is worth this much to every hero of the team that is paid for it, if the hero stands within
 * HERO_XP_RANGE of where it fell: not shared, and more each time the beast has fallen before (heroBeastXp()).
 */
export const HERO_XP_BEAST = 100;
/** Seconds a fallen hero of the first level is gone, and the seconds every level after the first adds. */
export const HERO_WAIT = 180;
export const HERO_WAIT_LEVEL = 20;
/**
 * A hero that is out of a fight mends HERO_MEND of its health a second (at least 1). Out of a fight means
 * what it means for the boon of the great beast: its last cry of "under attack" is HERO_REST seconds old,
 * and such a cry is raised at most every five seconds while the blows keep coming. The same holds for the
 * units a mending aura mends.
 */
export const HERO_REST = 10;
export const HERO_MEND = 0.02;

const AURA_KIND: Record<AuraKind, number> = { might: AURA_MIGHT, ward: AURA_WARD, mend: AURA_MEND };

/** Does a match with this config have heroes? Keepfall never has, whatever the config says. */
export function hasHeroes(config: GameConfig): boolean {
  return config.heroes === true && config.mode !== 'keepfall';
}

/** The class a player is given who picked none: by seat, so that it is the same on every machine. */
export function heroForSeat(seat: number): string {
  return HERO_KEYS[seat % HERO_KEYS.length];
}

/** Seconds a hero that falls at `level` is gone. */
export function heroWait(level: number): number {
  return HERO_WAIT + HERO_WAIT_LEVEL * (Math.max(1, level) - 1);
}

/** The experience a hero has to have for the level after `level` (0 at the last level). */
export function heroNext(level: number): number {
  return level >= 1 && level < HERO_MAX_LEVEL ? HERO_XP[level] : 0;
}

/** The living hero of player `pid`, if they have one. */
export function heroOf(state: GameState, pid: number): Entity | undefined {
  const p = state.players[pid];
  const h = p ? p.hero : null;
  if (!h || h.id === 0) return undefined;
  const e = state.rt.byId.get(h.id);
  return e && !e.dead ? e : undefined;
}

/**
 * What the fall of unit `t` is worth in experience to the heroes of the team that felled it. Fixed and the
 * same for everybody: it does not depend on who the unit belonged to or on what they paid for it. The great
 * beast is worth nothing here: its experience goes with its reward (heroBeast()).
 */
export function heroXp(state: GameState, t: Entity): number {
  if (t.k !== K_UNIT) return 0;
  const def = UNITS[t.type];
  if (!def) return 0;
  if (def.hero) {
    const h = t.owner >= 0 ? state.players[t.owner].hero : null;
    return HERO_XP_HERO + HERO_XP_HERO_LEVEL * (h ? h.level : 1);
  }
  if (t.type === GUARD) return HERO_XP_GUARD;
  if (def.wild) return 0;
  const per = def.canGather === true || def.canBuild === true ? HERO_XP_PER.worker : HERO_XP_PER.soldier;
  return Math.max(1, Math.round((def.cost[FOOD] + def.cost[WOOD] + def.cost[GOLD]) / per));
}

/**
 * What a great beast that has fallen `slain` times before is worth to each hero of the team that is paid for
 * it. It grows as the reward does (beastBounty() in wilds.ts), and the screens say it before the fight.
 */
export function heroBeastXp(slain: number): number {
  return Math.round(HERO_XP_BEAST * (1 + BOUNTY_GROWTH * slain));
}

/**
 * A hero's place is this far from the middle of its Great Hall, behind it: on the walk round the hall, half
 * a tile from its walls, as the outrider's is in front (OUTRIDER_OUT in game.ts). The map generator keeps
 * that walk free: the villagers of a new match stand a tile further out, the first trees and the berries
 * further still.
 */
export const HERO_BEHIND = 2.5;

/**
 * The place of a hero whose Great Hall has its middle at (cx, cy): behind the hall, which is the side away
 * from the middle of the map, as the outrider's is the side toward it (placeOutrider() in game.ts). So two
 * players who face each other across the map have their heroes where the other's is, turned by half a
 * circle. The point itself when a unit can stand there and walk to the hall from it; otherwise the nearest
 * tile for which both hold (a hall may stand against a wood, a wall or the edge of the map).
 */
export function heroPlace(state: GameState, cx: number, cy: number): [number, number] {
  const { w, h } = state.map;
  const dx = cx - w / 2;
  const dy = cy - h / 2;
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  // (A hall in the very middle of the map has no far side: below it then, as the villagers stand.)
  let x = m > 0 ? cx + (dx / m) * HERO_BEHIND : cx;
  let y = m > 0 ? cy + (dy / m) * HERO_BEHIND : cy + HERO_BEHIND;
  x = Math.max(0.5, Math.min(w - 0.5, x));
  y = Math.max(0.5, Math.min(h - 0.5, y));
  // The ground a unit of the hall walks on: that of the free tile nearest the hall's middle, which is one
  // beside its walls. (The grid with every gate shut, as for everything that is put down: a hero does not
  // appear on the far side of its own wall.)
  const reg = ensureRegions(state);
  const door = nearestFreeTile(state, Math.floor(cx), Math.floor(cy), 6);
  const ground = door >= 0 ? reg[door] : 0;
  if (blockedAt(state, x, y) || (ground > 0 && reg[Math.floor(y) * w + Math.floor(x)] !== ground)) {
    let t = ground > 0 ? nearestFreeTile(state, Math.floor(x), Math.floor(y), 8, ground) : -1;
    if (t < 0) t = door;
    if (t < 0) t = nearestFreeTile(state, Math.floor(x), Math.floor(y), w + h);
    if (t >= 0) {
      x = (t % w) + 0.5;
      y = Math.floor(t / w) + 0.5;
    }
  }
  return [x, y];
}

/**
 * Give every player of a new match their hero, at its place behind their Great Hall (heroPlace()). Called
 * last of all, so that everything else on the map has the ids it has in a match without heroes.
 */
export function placeHeroes(state: GameState): void {
  for (const p of state.players) {
    const setup = state.config.players[p.id];
    const cls = setup && typeof setup.hero === 'string' && Object.hasOwn(HEROES, setup.hero) ? setup.hero : heroForSeat(p.id);
    const s = state.map.starts[p.id];
    const [x, y] = heroPlace(state, s.x, s.y);
    p.hero = { cls, id: 0, level: 1, xp: 0, due: 0, falls: 0 };
    refreshStats(state, p.id);
    const e = spawnUnit(state, cls, p.id, x, y);
    p.hero.id = e.id;
  }
  state.rt.heroic = true;
}

/** Add `n` experience to the hero of `p`, and take it up as many levels as that makes. */
function gain(state: GameState, p: Player, h: HeroState, n: number): void {
  if (h.level >= HERO_MAX_LEVEL) return;
  h.xp += n;
  while (h.level < HERO_MAX_LEVEL && h.xp >= HERO_XP[h.level]) {
    const e = h.id !== 0 ? state.rt.byId.get(h.id) : undefined;
    const before = e && !e.dead ? maxHpOf(state, e) : 0;
    h.level++;
    refreshStats(state, p.id);
    // It keeps its wounds: the health a level adds is added to what it has.
    if (e && !e.dead) e.hp += maxHpOf(state, e) - before;
    state.events.push({ t: 'hero', what: 'level', player: p.id, level: h.level, by: -1 });
  }
  // (Nothing is kept past the last level: the bar on the screens is full and stays full.)
  if (h.level >= HERO_MAX_LEVEL) h.xp = HERO_XP[HERO_MAX_LEVEL - 1];
}

/**
 * A unit has died (killEntity() in combat.ts, for every unit of a match with heroes): a hero that falls is
 * gone for a while, and the heroes of the team that felled the unit gain experience if they are near.
 * `killer` is the unit or building that struck the blow, if there was one and it still is on the map.
 */
export function heroDeath(state: GameState, t: Entity, killer: Entity | undefined): void {
  const rt = state.rt;
  const by = killer ? killer.owner : -1;
  if (t.owner >= 0 && UNITS[t.type].hero) {
    const p = state.players[t.owner];
    const h = p.hero;
    if (h && h.id === t.id) {
      h.id = 0;
      h.falls++;
      h.due = state.tick + heroWait(h.level) * TICK_RATE;
      state.events.push({ t: 'hero', what: 'fell', player: p.id, level: h.level, by: by >= 0 ? by : -1 });
    }
  }
  if (by < 0 || by === t.owner) return;
  const team = rt.teams[by];
  if (t.owner >= 0 && rt.teams[t.owner] === team) return;
  const xp = heroXp(state, t);
  if (xp <= 0) return;
  // The heroes of that team within reach of where it fell, in the order of the players.
  const near: Player[] = [];
  for (const p of state.players) {
    const h = p.hero;
    if (!h || h.id === 0 || p.defeated || rt.teams[p.id] !== team) continue;
    const e = rt.byId.get(h.id);
    if (!e || e.dead) continue;
    const dx = e.x - t.x;
    const dy = e.y - t.y;
    if (dx * dx + dy * dy <= HERO_XP_RANGE * HERO_XP_RANGE) near.push(p);
  }
  if (near.length === 0) return;
  const share = Math.max(1, Math.floor(xp / near.length));
  for (const p of near) gain(state, p, p.hero!, share);
}

/**
 * The great beast `t` has fallen for the `slain`th time after the first, and `team` is the one that is paid
 * for it (beastSlain() in wilds.ts, in a match with heroes): every living hero of that team within
 * HERO_XP_RANGE of where it fell gains heroBeastXp(slain), whoever struck the last blow.
 */
export function heroBeast(state: GameState, t: Entity, team: number, slain: number): void {
  const rt = state.rt;
  const xp = heroBeastXp(slain);
  for (const p of state.players) {
    const h = p.hero;
    if (!h || h.id === 0 || p.defeated || rt.teams[p.id] !== team) continue;
    const e = rt.byId.get(h.id);
    if (!e || e.dead) continue;
    const dx = e.x - t.x;
    const dy = e.y - t.y;
    if (dx * dx + dy * dy <= HERO_XP_RANGE * HERO_XP_RANGE) gain(state, p, h, xp);
  }
}

/** The player's oldest finished Great Hall: where their hero comes back. */
function hallOf(state: GameState, pid: number): Entity | undefined {
  for (const e of state.ents) {
    if (e.owner === pid && e.k === K_BUILDING && e.type === 'hall' && e.built && !e.dead) return e;
  }
  return undefined;
}

/**
 * Once a tick, from step(), after the spatial grid is built and before anybody acts: the return of the
 * fallen, the mending of the heroes, this tick's auras, and what the mending auras mend. Does nothing in a
 * match without heroes.
 */
export function updateHeroes(state: GameState): void {
  const rt = state.rt;
  if (!rt.heroic) return;
  const tick = state.tick;
  const auras = rt.auras;
  auras.length = 0;
  const second = tick % TICK_RATE === 0;
  const rest = HERO_REST * TICK_RATE;
  let mends = false;
  for (const p of state.players) {
    const h = p.hero;
    if (!h || p.defeated) continue;
    if (h.id === 0) {
      // Fallen: back at its place behind the Great Hall once its time is up, and as soon as there is a hall
      // after that. It stands where it appears: the hall's rally point is for villagers.
      if (h.due > 0 && tick >= h.due) {
        const hall = hallOf(state, p.id);
        if (hall) {
          const [x, y] = heroPlace(state, hall.x, hall.y);
          const e = spawnUnit(state, h.cls, p.id, x, y);
          h.id = e.id;
          h.due = 0;
          state.events.push({ t: 'hero', what: 'back', player: p.id, level: h.level, by: -1 });
        }
      }
      continue;
    }
    const e = rt.byId.get(h.id);
    if (!e || e.dead) continue;
    if (second) {
      const max = maxHpOf(state, e);
      if (e.hp < max) {
        const share = tick - e.hitT > rest ? HERO_MEND : heroHas(h.cls, h.level, 'unbowed') ? UNBOWED_SHARE : 0;
        if (share > 0) e.hp = Math.min(max, e.hp + Math.max(1, Math.round(max * share)));
      }
    }
    for (const a of heroAuras(h.cls, h.level)) {
      const kind = AURA_KIND[a.kind];
      if (kind === AURA_MEND) mends = true;
      auras.push({ kind, team: rt.teams[p.id], x: e.x, y: e.y, r2: a.r * a.r, n: a.n });
    }
  }
  if (!mends || !second) return;
  // The mending auras, once a second: every unit of the hero's team in one of them that is out of a fight.
  for (const u of state.ents) {
    if (u.k !== K_UNIT || u.dead || u.owner < 0 || tick - u.hitT <= rest) continue;
    const team = rt.teams[u.owner];
    let n = 0;
    for (let i = 0; i < auras.length; i++) {
      const a = auras[i];
      if (a.kind !== AURA_MEND || a.team !== team || a.n <= n) continue;
      const dx = u.x - a.x;
      const dy = u.y - a.y;
      if (dx * dx + dy * dy <= a.r2) n = a.n;
    }
    if (n <= 0) continue;
    const max = maxHpOf(state, u);
    if (u.hp < max) u.hp = Math.min(max, u.hp + n);
  }
}

/**
 * What the auras make of a hit of `dmg` on `t` by the unit `srcId` of player `srcOwner` (applyDamage() in
 * combat.ts, only while there are auras): more if the unit that deals it stands in an aura of might of its
 * team, less (never under 1) if the unit that takes it stands in a ward of its own. Units only: buildings
 * neither give nor get.
 */
export function auraDamage(state: GameState, srcId: number, srcOwner: number, t: Entity, dmg: number): number {
  const rt = state.rt;
  const auras = rt.auras;
  const src = srcOwner >= 0 ? rt.byId.get(srcId) : undefined;
  const st = src && !src.dead && src.k === K_UNIT ? rt.teams[srcOwner] : -1;
  const tt = t.k === K_UNIT && t.owner >= 0 ? rt.teams[t.owner] : -1;
  let might = 0;
  let ward = 0;
  for (let i = 0; i < auras.length; i++) {
    const a = auras[i];
    if (a.kind === AURA_MIGHT) {
      if (a.team !== st || a.n <= might) continue;
      const dx = src!.x - a.x;
      const dy = src!.y - a.y;
      if (dx * dx + dy * dy <= a.r2) might = a.n;
    } else if (a.kind === AURA_WARD) {
      if (a.team !== tt || a.n <= ward) continue;
      const dx = t.x - a.x;
      const dy = t.y - a.y;
      if (dx * dx + dy * dy <= a.r2) ward = a.n;
    }
  }
  return Math.max(1, dmg + might - ward);
}

/**
 * Cleave: the blow of hero `e` has just landed on unit `t`, and it also strikes every other enemy unit
 * within CLEAVE_R of `t` for CLEAVE_SHARE of its attack (orderAttack() in units.ts, for a hero's blow on a
 * unit). Nothing happens for a hero that has not learned it.
 */
export function heroCleave(state: GameState, e: Entity, t: Entity, stats: Stats): void {
  const h = e.owner >= 0 ? state.players[e.owner].hero : null;
  if (!h || h.id !== e.id || !heroHas(h.cls, h.level, 'cleave')) return;
  const rt = state.rt;
  const r = CLEAVE_R + 2; // units are indexed by their middle: wide enough for the largest of them
  const cx0 = Math.max(0, Math.floor((t.x - r) / CELL));
  const cy0 = Math.max(0, Math.floor((t.y - r) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((t.x + r) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((t.y + r) / CELL));
  const hit: Entity[] = [];
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const u = cell[i];
        if (u === t || u.dead || u.k !== K_UNIT || !canAttack(state, e, u)) continue;
        // (A creature of the wilds is struck only from inside its ring, as by any other blow.)
        if (u.owner === WILD && !onWildGround(state, u, e.x, e.y)) continue;
        const dx = u.x - t.x;
        const dy = u.y - t.y;
        const reach = CLEAVE_R + UNITS[u.type].radius;
        if (dx * dx + dy * dy <= reach * reach) hit.push(u);
      }
    }
  }
  if (hit.length === 0) return;
  const less = -Math.floor(stats.atk * (1 - CLEAVE_SHARE));
  const atkType = UNITS[e.type].atkType;
  for (const u of hit) applyDamage(state, e.id, e.owner, stats, atkType, less, u);
}

/** How wide the shot that hero `e` looses now bursts (orderAttack() in units.ts, for a hero's shot). */
export function heroShotSplash(state: GameState, e: Entity): number {
  const h = e.owner >= 0 ? state.players[e.owner].hero : null;
  return h && h.cls === e.type ? heroSplash(h.cls, h.level) : UNITS[e.type].splash;
}

/**
 * What kind of damage a shot does that a unit of type `type` of player `owner` loosed (updateProjectiles()
 * in combat.ts, at the moment it lands): a hero whose shots no armour turns deals damage that ignores
 * armour, like a catapult's stone.
 */
export function heroShotType(state: GameState, owner: number, type: string, atkType: AtkType): AtkType {
  if (owner < 0 || !UNITS[type] || !UNITS[type].hero) return atkType;
  const h = state.players[owner].hero;
  return h && h.cls === type && heroHas(h.cls, h.level, 'pierce') ? 'siege' : atkType;
}
