// Combat: target search, damage, death, projectiles.

import { DT, K_BUILDING, K_UNIT, TICK_RATE, WILD } from './constants';
import { BUILDINGS, Stats, UnitDef, UNITS } from './defs';
import { dist, distToRect } from './dmath';
import { auraDamage, heroDeath, heroShotType } from './heroes';
import { isKeepfall, keepfallRazed, keepsOf } from './keepfall';
import { lineClear } from './path';
import { leaveShelter } from './shelter';
import { wildFight, wildHit, wildSlain } from './wilds';
import {
  areEnemies, blockFor, CELL, classesOfEntity, countBuildings, creditKill, ensureRegions, Entity, GameState,
  setBuildingTiles, STANCE_DEFENSIVE, STANCE_HOLD, statsOf, viewTeam,
} from './state';

/** How close (edge distance) a unit must be to work on a tile or building. */
export const REACH = 0.8;

/** Edge distance from attacker position to a target (0 when touching a building). */
export function targetDist(e: Entity, t: Entity): number {
  if (t.k === K_BUILDING) return distToRect(e.x, e.y, t.tx, t.ty, t.tx + t.size, t.ty + t.size);
  return Math.max(0, dist(e.x, e.y, t.x, t.y) - UNITS[t.type].radius);
}

/**
 * How far a unit's weapon reaches towards target `t`, as targetDist() measures.
 * Walking up to a building ends on a tile next to it, possibly at a corner
 * (0.71 from the footprint), so melee reach against buildings is at least REACH.
 */
export function reachOf(def: UnitDef, stats: Stats, t: Entity): number {
  return def.range > 0 ? stats.range : t.k === K_BUILDING ? Math.max(def.radius + 0.3, REACH) : def.radius + 0.3;
}

/**
 * Walls: can unit `e` get at `t`? Yes when it can hit it from where it
 * stands, when the target (for a building: a tile beside it) lies in the
 * part of the map the unit can walk to on its own team's grid, or, for a
 * shooter, when a straight walk brings it within range. Asked only while
 * walls stand (rt.walls > 0), so that without them units pick their targets
 * exactly as they always did.
 */
export function canReach(state: GameState, e: Entity, def: UnitDef, stats: Stats, t: Entity): boolean {
  const reach = reachOf(def, stats, t);
  const d = targetDist(e, t);
  if (d <= reach) return true;
  const { w, h } = state.map;
  const tv = viewTeam(state, e.owner);
  const block = blockFor(state, tv);
  const si = Math.floor(e.y) * w + Math.floor(e.x);
  if (block[si] !== 0) return true; // standing inside something: it steps out first, then asks again
  const reg = ensureRegions(state, tv);
  const sreg = reg[si];
  if (t.k === K_UNIT) {
    const tx = Math.floor(t.x);
    const ty = Math.floor(t.y);
    if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
    const ti = ty * w + tx;
    if (reg[ti] === sreg) return true;
    // On a tile the unit cannot enter (its own team's gate): still within reach from the tile next to it.
    if (block[ti] !== 0 && ((tx > 0 && reg[ti - 1] === sreg) || (tx < w - 1 && reg[ti + 1] === sreg)
      || (ty > 0 && reg[ti - w] === sreg) || (ty < h - 1 && reg[ti + w] === sreg))) return true;
  } else if (besideInRegion(reg, sreg, w, h, t)) {
    return true;
  }
  if (def.range > 0) {
    // A shooter does not have to get there, only within range: over the wall, if the walk up to it is free.
    const len = dist(e.x, e.y, t.x, t.y);
    const go = d - reach + 0.3;
    if (len > go) return lineClear(block, w, h, e.x, e.y, e.x + ((t.x - e.x) * go) / len, e.y + ((t.y - e.y) * go) / len);
  }
  return false;
}

/** Is a tile on the ring around building `b` part of region `sreg`? */
function besideInRegion(reg: Int32Array, sreg: number, w: number, h: number, b: Entity): boolean {
  const x1 = b.tx + b.size;
  const y1 = b.ty + b.size;
  for (let y = b.ty - 1; y <= y1; y++) {
    if (y < 0 || y >= h) continue;
    for (let x = b.tx - 1; x <= x1; x++) {
      if (x < 0 || x >= w) continue;
      if (x >= b.tx && x < x1 && y >= b.ty && y < y1) continue;
      if (reg[y * w + x] === sreg) return true;
    }
  }
  return false;
}

/**
 * Walls: can unit `e` walk to the point (x,y), or, when a building stands
 * there, up to that building? True where nothing can be said (the point is
 * in water or in a wood).
 */
export function canWalkTo(state: GameState, e: Entity, x: number, y: number): boolean {
  const { w, h } = state.map;
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (tx < 0 || ty < 0 || tx >= w || ty >= h) return true;
  const tv = viewTeam(state, e.owner);
  const block = blockFor(state, tv);
  const si = Math.floor(e.y) * w + Math.floor(e.x);
  if (block[si] !== 0) return true;
  const reg = ensureRegions(state, tv);
  const gi = ty * w + tx;
  if (block[gi] === 0) return reg[gi] === reg[si];
  const id = state.rt.bgrid[gi];
  const b = id ? state.rt.byId.get(id) : undefined;
  return !b || b.dead || besideInRegion(reg, reg[si], w, h, b);
}

export function canAttack(state: GameState, e: Entity, t: Entity): boolean {
  // The wilds are nobody's enemy and have none: who may fight a wild creature, and whom it fights, is its own rule.
  if (e.owner === WILD || t.owner === WILD) return !t.dead && wildFight(state, e, t);
  if (t.dead || !areEnemies(state, e.owner, t.owner)) return false;
  if (t.k === K_BUILDING) return !BUILDINGS[t.type].invulnerable;
  if (e.k === K_UNIT && UNITS[e.type].onlyBuildings) return UNITS[t.type].classes.indexOf('siege') >= 0;
  return true;
}

/**
 * Nearest attackable enemy within `radius` of entity `e`. Units are
 * preferred over buildings; `unitsOnly` skips buildings entirely. Targets
 * closer than `minD` (a weapon's minimum range) are ignored, and so are
 * those `ok` turns down (stances that limit how far a unit goes).
 */
export function findTarget(
  state: GameState, e: Entity, radius: number, unitsOnly = false, minD = 0, ok?: (t: Entity) => boolean,
): Entity | null {
  const rt = state.rt;
  const r = radius + 3; // buildings are indexed by centre; widen the cell scan
  const cx0 = Math.max(0, Math.floor((e.x - r) / CELL));
  const cy0 = Math.max(0, Math.floor((e.y - r) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((e.x + r) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((e.y + r) / CELL));
  let bestU: Entity | null = null;
  let bestUD = 1e18;
  let bestB: Entity | null = null;
  let bestBD = 1e18;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const t = cell[i];
        if (t.dead || !areEnemies(state, e.owner, t.owner)) continue;
        if (!canAttack(state, e, t)) continue;
        const d = targetDist(e, t);
        if (d > radius || d < minD) continue;
        if (ok && !ok(t)) continue;
        if (t.k === K_UNIT) {
          if (d < bestUD) { bestUD = d; bestU = t; }
        } else if (!unitsOnly) {
          if (d < bestBD) { bestBD = d; bestB = t; }
        }
      }
    }
  }
  return bestU ?? bestB;
}

/** Apply one hit. `extra` is flat bonus attack (veterancy). */
export function applyDamage(
  state: GameState, srcId: number, srcOwner: number, srcStats: Stats, atkType: string, extra: number, t: Entity,
): void {
  if (t.dead) return;
  if (t.k === K_BUILDING && BUILDINGS[t.type].invulnerable) return;
  const ts = statsOf(state, t);
  const classes = classesOfEntity(t);
  let dmg = srcStats.atk + extra;
  for (const c in srcStats.bonus) if (classes.indexOf(c) >= 0) dmg += srcStats.bonus[c];
  const armor = atkType === 'melee' ? ts.armorM : atkType === 'pierce' ? ts.armorP : 0;
  dmg = Math.max(1, dmg - armor);
  // (Heroes: a hit dealt out of an aura of might is harder, one taken inside a ward is lighter.)
  if (state.rt.auras.length > 0) dmg = auraDamage(state, srcId, srcOwner, t, dmg);
  // (The wilds keep count of who hurt them: the great beast, and the guards of a camp.)
  if (t.owner === WILD) wildHit(state, t, srcOwner, dmg);
  t.hp -= dmg;
  if (state.tick - t.hitT > 100) {
    t.hitT = state.tick;
    state.events.push({ t: 'attacked', id: t.id, owner: t.owner, x: t.x, y: t.y, k: t.k });
  }
  if (t.hp <= 0) {
    killEntity(state, t, srcId);
    return;
  }
  // Retaliate: idle military units fight back.
  if (t.k === K_UNIT && !t.order && t.queue.length === 0) {
    const td = UNITS[t.type];
    // (A creature of the wilds picks its own fights: wildWants().)
    if (td.atk > 0 && !td.canGather && !td.wild) {
      const src = state.rt.byId.get(srcId);
      // (An attacker inside our minimum range cannot be shot back at.)
      // A unit holding position answers only what it can hit from where it stands.
      if (
        src && !src.dead && canAttack(state, t, src) && !(td.range > 0 && targetDist(t, src) < td.minRange)
        && !(t.stance === STANCE_HOLD && targetDist(t, src) > reachOf(td, ts, src))
        // (Walls: an attacker it cannot get at is not answered; the unit's own scan finds what it can reach.)
        && !(state.rt.walls > 0 && !canReach(state, t, td, ts, src))
      ) {
        t.order = { t: 'attack', id: srcId, auto: true };
        t.path = null;
        t.pw = false;
        if (t.stance === STANCE_DEFENSIVE) {
          // The leash of a defensive unit is measured from the point it guards, wherever the attacker stands.
          if (t.gx < 0) { t.gx = t.x; t.gy = t.y; }
          t.ox = t.gx;
          t.oy = t.gy;
        } else {
          t.ox = t.x;
          t.oy = t.y;
        }
      }
    }
  }
}

/** Kill or destroy an entity. `byId` is the killer's entity id (0 = none). */
export function killEntity(state: GameState, t: Entity, byId: number): void {
  if (t.dead) return;
  t.dead = true;
  t.hp = 0;
  const rt = state.rt;
  rt.anyDead = true;
  const killer = byId ? rt.byId.get(byId) : undefined;
  const byOwner = killer ? killer.owner : -1;
  state.events.push({ t: 'death', id: t.id, k: t.k, type: t.type, owner: t.owner, x: t.x, y: t.y, by: byOwner, byType: killer ? killer.type : '' });
  if (killer && !killer.dead && killer.owner !== t.owner) {
    if (t.k === K_UNIT) creditKill(state, killer);
    if (byOwner >= 0) {
      const sc = state.players[byOwner].score;
      if (t.k === K_UNIT) sc.kills++;
      else sc.razed++;
    }
  }
  if (t.owner >= 0) {
    const p = state.players[t.owner];
    if (t.k === K_UNIT) {
      p.pop -= UNITS[t.type].pop;
      p.score.lost++;
    } else {
      const def = BUILDINGS[t.type];
      if (t.built) p.popCap -= def.pop;
      // Techs in this building's queue are no longer being researched.
      for (const item of t.q) if (item.tech) delete p.researching[item.tech];
    }
  }
  // (Heroes: one that falls is gone for a while, and the heroes near a kill of their team gain experience.
  // Before the wilds settle their accounts, so that it does not matter what those reset.)
  if (rt.heroic && t.k === K_UNIT) heroDeath(state, t, killer);
  if (t.owner === WILD) wildSlain(state, t, byOwner);
  if (t.k === K_BUILDING) {
    setBuildingTiles(state, t, false);
    // Whoever sheltered in it is out in the open again, alive, round where it stood. (Before the player's
    // defeat is looked at: with its last building gone, they go with everything else it had.)
    if (t.gar.length > 0) leaveShelter(state, t);
    // Keepfall: a raze counts for whoever did it, and brings them villagers.
    if (t.owner >= 0 && byOwner >= 0) keepfallRazed(state, t, byOwner);
    if (t.owner >= 0) checkDefeat(state, t.owner);
  }
}

/** A player with no buildings left is out; the last team standing wins. In Keepfall it is the keeps that count. */
export function checkDefeat(state: GameState, pid: number): void {
  const p = state.players[pid];
  if (p.defeated || state.winner !== -1) return;
  if (isKeepfall(state) ? keepsOf(state, pid).length > 0 : countBuildings(state, pid) > 0) return;
  defeatPlayer(state, pid);
}

/**
 * Take a player out of the game. The winner is NOT decided here: step()
 * calls decideWinner() once at the end of the tick, after every defeat of
 * that tick has been recorded, so the result never depends on the order in
 * which commands and hits happen to be processed.
 */
export function defeatPlayer(state: GameState, pid: number): void {
  const p = state.players[pid];
  if (p.defeated) return;
  p.defeated = true;
  state.rt.defeats++;
  state.events.push({ t: 'defeat', player: pid });
  // Everything the player still owns is removed.
  for (const e of state.ents) {
    if (e.dead) continue;
    if (e.type === 'waystone') {
      // Waystones outlive their holder: back to neutral, and a capture this player had under way is void.
      if (e.owner === pid) {
        e.owner = -1;
        e.cap = 0;
        e.capBy = -1;
        state.events.push({ t: 'waystone', id: e.id, owner: -1, prev: pid });
      } else if (e.capBy === pid) {
        e.cap = 0;
        e.capBy = -1;
      }
      continue;
    }
    if (e.owner !== pid) continue;
    e.dead = true;
    e.hp = 0;
    state.rt.anyDead = true;
    state.events.push({ t: 'death', id: e.id, k: e.k, type: e.type, owner: e.owner, x: e.x, y: e.y, by: -1, byType: '' });
    if (e.k === K_BUILDING) setBuildingTiles(state, e, false);
  }
  p.pop = 0;
  p.popCap = 0;
  p.researching = {};
  // (Their hero is gone with everything else, and does not come back.)
  if (p.hero) {
    p.hero.id = 0;
    p.hero.due = 0;
  }
}

/**
 * Decide the result once every defeat of the tick is known: one team left
 * wins, nobody left is a draw (winner = -2). Called by step().
 */
export function decideWinner(state: GameState): void {
  if (state.winner !== -1) return;
  const alive: number[] = [];
  for (const q of state.players) if (!q.defeated && alive.indexOf(q.team) < 0) alive.push(q.team);
  if (alive.length > 1) return;
  state.winner = alive.length === 1 ? alive[0] : -2;
  state.events.push({ t: 'win', team: state.winner });
}

/** Fire a projectile from (sx,sy) at target `t`. */
export function fireProjectile(
  state: GameState, src: Entity, sx: number, sy: number, t: Entity, speed: number, splash: number, extra: number,
  maxRange: number,
): void {
  let tx = t.x;
  let ty = t.y;
  const lead = src.owner >= 0 && state.rt.stats[src.owner].mods.flags.leadingShots;
  if (lead && t.k === K_UNIT) {
    // Aim where the target will be if it keeps its current velocity. vx/vy
    // is what the target really covered last tick (separation included), so
    // a unit walking in place against a crowd is not led at all, and the
    // lead does not depend on whether the target has acted yet this tick.
    const vx = t.vx * TICK_RATE;
    const vy = t.vy * TICK_RATE;
    const t0 = dist(sx, sy, tx, ty) / speed;
    let ax = t.x + vx * t0;
    let ay = t.y + vy * t0;
    const t1 = dist(sx, sy, ax, ay) / speed;
    ax = t.x + vx * t1;
    ay = t.y + vy * t1;
    // Do not overshoot the weapon's reach by much.
    const d = dist(sx, sy, ax, ay);
    const lim = maxRange + 1.5;
    if (d > lim) {
      ax = sx + ((ax - sx) / d) * lim;
      ay = sy + ((ay - sy) / d) * lim;
    }
    tx = ax;
    ty = ay;
  }
  const d = dist(sx, sy, tx, ty);
  const dur = Math.max(2, Math.round((d / speed) * TICK_RATE));
  state.projs.push({
    sx, sy, tx, ty, t: 0, dur, owner: src.owner, srcId: src.id, srcType: src.type, extra, targetId: t.id, splash,
  });
  state.events.push({ t: 'fire', x: sx, y: sy, type: src.type });
}

/** Advance projectiles and resolve impacts. */
export function updateProjectiles(state: GameState): void {
  const projs = state.projs;
  if (projs.length === 0) return;
  const rt = state.rt;
  let keep = 0;
  for (let i = 0; i < projs.length; i++) {
    const p = projs[i];
    p.t++;
    if (p.t < p.dur) {
      projs[keep++] = p;
      continue;
    }
    // Impact.
    const ps = p.owner >= 0 ? rt.stats[p.owner] : rt.neutralStats;
    const stats = ps.types[p.srcType];
    let atkType = UNITS[p.srcType] ? UNITS[p.srcType].atkType : 'pierce';
    if (rt.heroic) atkType = heroShotType(state, p.owner, p.srcType, atkType);
    if (p.splash > 0) {
      state.events.push({ t: 'impact', x: p.tx, y: p.ty, splash: p.splash, type: p.srcType });
      const r = p.splash + 3;
      const cx0 = Math.max(0, Math.floor((p.tx - r) / CELL));
      const cy0 = Math.max(0, Math.floor((p.ty - r) / CELL));
      const cx1 = Math.min(rt.cw - 1, Math.floor((p.tx + r) / CELL));
      const cy1 = Math.min(rt.ch - 1, Math.floor((p.ty + r) / CELL));
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const cell = rt.cells[cy * rt.cw + cx];
          for (let j = 0; j < cell.length; j++) {
            const t = cell[j];
            // (A stone lobbed at a creature of the wilds hurts it too; one lobbed at somebody beside it does not.)
            if (t.dead || !(areEnemies(state, p.owner, t.owner) || (t.owner === WILD && t.id === p.targetId))) continue;
            const d = t.k === K_BUILDING
              ? distToRect(p.tx, p.ty, t.tx, t.ty, t.tx + t.size, t.ty + t.size)
              : dist(p.tx, p.ty, t.x, t.y);
            if (d <= p.splash) applyDamage(state, p.srcId, p.owner, stats, atkType, p.extra, t);
          }
        }
      }
      continue;
    }
    const t = rt.byId.get(p.targetId);
    if (t && !t.dead) {
      if (t.k === K_BUILDING) {
        applyDamage(state, p.srcId, p.owner, stats, atkType, p.extra, t);
        continue;
      }
      if (dist(p.tx, p.ty, t.x, t.y) <= UNITS[t.type].radius + 0.3) {
        applyDamage(state, p.srcId, p.owner, stats, atkType, p.extra, t);
        continue;
      }
    }
    // Missed the intended target: the shot may still hit another enemy unit where it lands.
    const cx = Math.min(rt.cw - 1, Math.max(0, Math.floor(p.tx / CELL)));
    const cy = Math.min(rt.ch - 1, Math.max(0, Math.floor(p.ty / CELL)));
    let hit: Entity | null = null;
    for (let oy = -1; oy <= 1 && !hit; oy++) {
      for (let ox = -1; ox <= 1 && !hit; ox++) {
        const ccx = cx + ox;
        const ccy = cy + oy;
        if (ccx < 0 || ccy < 0 || ccx >= rt.cw || ccy >= rt.ch) continue;
        const cell = rt.cells[ccy * rt.cw + ccx];
        for (let j = 0; j < cell.length; j++) {
          const u = cell[j];
          if (u.dead || u.k !== K_UNIT || !areEnemies(state, p.owner, u.owner)) continue;
          if (dist(p.tx, p.ty, u.x, u.y) <= UNITS[u.type].radius + 0.12) {
            hit = u;
            break;
          }
        }
      }
    }
    if (hit) applyDamage(state, p.srcId, p.owner, stats, atkType, p.extra, hit);
  }
  projs.length = keep;
}

export { DT };
