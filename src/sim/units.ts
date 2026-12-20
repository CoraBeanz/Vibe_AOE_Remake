// Unit behaviour: the order state machine (move, attack, gather, farm,
// build, patrol) plus idle behaviour. One call per unit per tick.

import {
  ACT_ATTACK, ACT_BUILD, ACT_GATHER, ACT_IDLE, ACT_MOVE, DT, FOOD, K_BUILDING, K_UNIT, RT_BERRY, RT_GOLD, RT_NONE,
  RT_STONE, RT_TO_RES, RT_TREE, TICK_RATE, WILD,
} from './constants';
import { applyDamage, canAttack, canReach, canWalkTo, findTarget, fireProjectile, REACH, reachOf, targetDist } from './combat';
import { BASE_CARRY, BUILDINGS, FARM_RATE, GATHER_RATE, Stats, UnitDef, UNITS } from './defs';
import { dist, distToRect } from './dmath';
import { heroCleave, heroShotSplash } from './heroes';
import { face, PATH_FAIL, PATH_OK, PATH_WAIT, pathToPoint, pathToRect, stepAlongPath } from './move';
import { enterShelter, shelterRoom } from './shelter';
import {
  blockedAt, blockFor, ensureRegions, Entity, GameState, maxHpOf, nearestFreeTile, Order, removeResource, SOLID_AT, solidify,
  STANCE_AGGRESSIVE, STANCE_DEFENSIVE, STANCE_HOLD, statsOf, viewTeam,
} from './state';
import { onWildGround, wildPlace, wildWants } from './wilds';

/** How many times a move order re-plans (a partial path, or no progress) before the unit gives up. */
const MOVE_RETRIES = 6;
/**
 * Defensive stance: how far a unit goes after an enemy it picked itself,
 * measured from the point it guards (or, on an attack-move or a patrol, from
 * where it left its route).
 */
export const DEFENSIVE_LEASH = 4;
/** A defensive unit this close to its guard point after a fight does not bother walking back. */
const GUARD_SLACK = 0.3;
/** A patrol needs somewhere to go: a target this close to the unit is not one. */
const PATROL_MIN = 1;
/** A patrol leg that ends further than this from its end did not get there, and the patrol is over. */
const PATROL_ARRIVE = 2.5;

/** Ticks between the looks of a unit that is breaking a wall at whether the wall is still in its way. */
const WALL_RECHECK = 10;

/** What travel() reports: still on the way, there (or as near as it gets), or no way there. */
const TRAVEL_GOING = 0;
const TRAVEL_DONE = 1;
const TRAVEL_FAIL = 2;

/**
 * Does this villager look for its next work by itself? A person's does: when a building is finished it
 * goes back to what it did before, and when its work runs out it looks for more of the kind (backToWork(),
 * seekWork()). A bot's does not. A bot hands out work at every decision, by what its stockpile is short of
 * (ai.ts, "Idle villagers -> work"), and a villager that had gone back to its old place by itself would be
 * busy there when the bot counts who is free. So a match between bots is the match it was, tick for tick.
 */
function findsWork(state: GameState, e: Entity): boolean {
  return e.owner >= 0 && state.players[e.owner].ai === 0;
}

export function setOrder(state: GameState, e: Entity, o: Order | null): void {
  // The work a villager is called away from, or that ends under it, is the work it goes back to.
  const was = e.order;
  if (was && (was.t === 'gather' || was.t === 'farm')) {
    e.job = !findsWork(state, e) ? null : was.t === 'gather' ? { t: 'gather', tile: was.tile, res: was.res } : { t: 'farm', id: was.id };
  }
  e.order = o;
  e.path = null;
  e.pw = false;
  e.ph = 0;
  e.wind = 0;
  e.fail = 0;
  e.stuck = 0;
  e.goalT = -1;
  // A drop site remembered for an earlier trip may not accept what the new job yields.
  e.drop = 0;
  if (!o) e.scan = state.tick;
}

function finishOrder(state: GameState, e: Entity): void {
  setOrder(state, e, null);
}

export function updateUnit(state: GameState, e: Entity): void {
  const def = UNITS[e.type];
  const stats = statsOf(state, e);
  if (e.cd > 0) e.cd--;
  e.act = ACT_IDLE;
  if (def.wild && !wildMind(state, e)) return;
  if (!e.order && e.queue.length > 0) setOrder(state, e, e.queue.shift()!);
  const o = e.order;
  if (!o) {
    idle(state, e, def, stats);
    return;
  }
  switch (o.t) {
    case 'move': orderMove(state, e, o, def, stats); break;
    case 'attack': orderAttack(state, e, o, def, stats); break;
    case 'gather': orderGather(state, e, o, stats); break;
    case 'farm': orderFarm(state, e, o, stats); break;
    case 'build': orderBuild(state, e, o, stats); break;
    case 'patrol': orderPatrol(state, e, o, def, stats); break;
    case 'garrison': orderGarrison(state, e, o, stats); break;
  }
}

/**
 * A creature of the wilds takes no orders but its own (wilds.ts decides what it wants; here it is turned into
 * the orders every unit has). False while it sleeps: it does nothing at all then.
 */
function wildMind(state: GameState, e: Entity): boolean {
  const o = e.order;
  // A blow it has begun is finished, whoever has come nearer or stepped away meanwhile.
  if (e.wind > 0 && o && o.t === 'attack') return true;
  const want = wildWants(state, e);
  if (want < 0) return false;
  const place = wildPlace(state, e);
  if (!place) return true;
  if (want > 0) {
    if (!o || o.t !== 'attack' || o.id !== want) {
      setOrder(state, e, { t: 'attack', id: want, auto: true });
      // (The leash of a target it picked itself is measured from here: the middle of its ring.)
      e.ox = place.gx;
      e.oy = place.gy;
    }
    return true;
  }
  // Nobody to fight: back to its place.
  if (o && o.t === 'attack') setOrder(state, e, null);
  if (!e.order && dist(e.x, e.y, place.x, place.y) > 0.6) setOrder(state, e, { t: 'move', x: place.x, y: place.y });
  return true;
}

/** How far inside its reach a creature of the wilds keeps a target that is trying to get away. */
const WILD_PRESS = 0.25;

/** One step of `go` tiles straight at `t`, for a creature of the wilds that is already in reach of it. */
function wildPress(state: GameState, e: Entity, t: Entity, go: number): void {
  const len = dist(e.x, e.y, t.x, t.y);
  if (len < 1e-6 || go <= 0) return;
  const nx = e.x + ((t.x - e.x) / len) * go;
  const ny = e.y + ((t.y - e.y) / len) * go;
  if (blockedAt(state, nx, ny, -1) || !onWildGround(state, e, nx, ny)) return;
  e.x = nx;
  e.y = ny;
}

/** Units that fight on their own and have a stance: everything armed except villagers. */
export function isMilitary(def: UnitDef): boolean {
  return def.atk > 0 && !def.canGather;
}

/** targetDist() measured from a point instead of from the unit. */
function distFrom(x: number, y: number, t: Entity): number {
  if (t.k === K_BUILDING) return distToRect(x, y, t.tx, t.ty, t.tx + t.size, t.ty + t.size);
  return Math.max(0, dist(x, y, t.x, t.y) - UNITS[t.type].radius);
}

/**
 * The enemy a unit goes for on its own, by stance. Aggressive: the nearest
 * in sight. Defensive: the nearest in sight that it can fight without going
 * further than DEFENSIVE_LEASH from (ax, ay). Hold position: the nearest it
 * can hit from where it stands. An enemy that stays out of bounds is never
 * picked, so the unit does not set out after it again and again.
 */
function acquire(state: GameState, e: Entity, def: UnitDef, stats: Stats, ax: number, ay: number, gx = -1, gy = -1): Entity | null {
  if (state.rt.walls > 0) return acquireWalled(state, e, def, stats, ax, ay, gx, gy);
  // Enemies inside the weapon's minimum range cannot be shot: look past them.
  if (e.stance === STANCE_AGGRESSIVE) return findTarget(state, e, stats.los, false, def.minRange);
  if (e.stance === STANCE_HOLD) {
    return findTarget(state, e, stats.los, false, def.minRange, (t) => targetDist(e, t) <= reachOf(def, stats, t));
  }
  return findTarget(
    state, e, stats.los, false, def.minRange, (t) => distFrom(ax, ay, t) <= DEFENSIVE_LEASH + reachOf(def, stats, t),
  );
}

/**
 * acquire() once walls stand on the map. A unit goes only for what it can
 * get at, and it leaves walls, palisades and gates alone unless they are in
 * its way: an enemy it would go for is out of its reach behind them, or it is
 * attack-moving to (gx, gy) and cannot get there. Then it takes on the
 * nearest segment it can get at, which is how an army breaks in. A unit
 * holding position never does.
 */
function acquireWalled(
  state: GameState, e: Entity, def: UnitDef, stats: Stats, ax: number, ay: number, gx: number, gy: number,
): Entity | null {
  const stance = e.stance;
  const within = (t: Entity): boolean => stance === STANCE_AGGRESSIVE
    || (stance === STANCE_HOLD ? targetDist(e, t) <= reachOf(def, stats, t) : distFrom(ax, ay, t) <= DEFENSIVE_LEASH + reachOf(def, stats, t));
  let barred = false;
  const t = findTarget(state, e, stats.los, false, def.minRange, (c) => {
    if ((c.k === K_BUILDING && BUILDINGS[c.type].wall) || !within(c)) return false;
    if (canReach(state, e, def, stats, c)) return true;
    barred = true;
    return false;
  });
  if (t || stance === STANCE_HOLD) return t;
  if (!barred && (gx < 0 || canWalkTo(state, e, gx, gy))) return null;
  return findTarget(
    state, e, stats.los, false, def.minRange,
    (c) => c.k === K_BUILDING && BUILDINGS[c.type].wall === true && within(c) && canReach(state, e, def, stats, c),
  );
}

/** Is `o` the walk of a defensive unit back to its guard point (see endAttack)? */
export function isWalkBack(e: Entity, o: Order): boolean {
  return e.gx >= 0 && o.t === 'move' && o.am === true && o.x === e.gx && o.y === e.gy;
}

/**
 * End an attack order. A defensive unit that left its guard point (the spot
 * it stood on, or where it left its route) for an enemy of its own choosing
 * walks back to it before anything else, attack-moving, so that it still
 * answers what comes near the point on the way.
 */
function endAttack(state: GameState, e: Entity, o: Extract<Order, { t: 'attack' }>): void {
  if (o.auto && e.gx >= 0) {
    const next = e.queue.length > 0 ? e.queue[0] : null;
    // (A walk back that this fight interrupted is at the head of the queue and is simply picked up again.)
    if (!next || !isWalkBack(e, next)) {
      if (dist(e.x, e.y, e.gx, e.gy) > GUARD_SLACK) {
        setOrder(state, e, { t: 'move', x: e.gx, y: e.gy, am: true });
        return;
      }
      // Still at the point: straight on with the route, which is the unit's business again from here.
      if (next) e.gx = -1;
    }
  }
  finishOrder(state, e);
  // A villager that was sent to fight goes back to its work, as one that was sent to build does.
  backToWork(state, e);
}

function idle(state: GameState, e: Entity, def: UnitDef, stats: Stats): void {
  // Standing inside something solid (a building was placed on us): step out.
  const tv = viewTeam(state, e.owner);
  if (blockedAt(state, e.x, e.y, tv)) {
    const t = nearestFreeTile(state, Math.floor(e.x), Math.floor(e.y), 12, 0, tv);
    if (t >= 0) {
      const w = state.map.w;
      const tx = (t % w) + 0.5;
      const ty = Math.floor(t / w) + 0.5;
      const d = dist(e.x, e.y, tx, ty);
      const s = stats.speed * DT;
      if (d <= s) { e.x = tx; e.y = ty; } else { e.x += ((tx - e.x) / d) * s; e.y += ((ty - e.y) / d) * s; }
      face(e, tx, ty);
      e.act = ACT_MOVE;
    }
    return;
  }
  if (!isMilitary(def)) return;
  // A defensive unit guards the spot where it came to rest.
  const guard = e.stance === STANCE_DEFENSIVE;
  if (guard && e.gx < 0) { e.gx = e.x; e.gy = e.y; }
  if (state.tick >= e.scan) {
    e.scan = state.tick + 5;
    const ax = guard ? e.gx : e.x;
    const ay = guard ? e.gy : e.y;
    const t = acquire(state, e, def, stats, ax, ay);
    if (t) {
      setOrder(state, e, { t: 'attack', id: t.id, auto: true });
      e.ox = ax;
      e.oy = ay;
    }
  }
}

/**
 * Count consecutive ticks without real progress. The measure is what the
 * unit covered over the previous tick, shoves from other units included
 * (e.vx/e.vy, set by step()): a unit marching in place against a crowd
 * takes its own step every tick and is pushed straight back.
 */
function trackStuck(e: Entity, speed: number): void {
  const lim = speed * DT * 0.3;
  if (e.vx * e.vx + e.vy * e.vy < lim * lim) e.stuck++;
  else e.stuck = 0;
}

/**
 * The enemy scan of a unit on an attack-move or a patrol. When it finds one,
 * the order `o` goes back to the head of the queue, to be picked up after the
 * fight, and the unit attacks. Returns true when that happened.
 */
function engageOnTheWay(state: GameState, e: Entity, o: Order, def: UnitDef, stats: Stats): boolean {
  if (!isMilitary(def) || state.tick < e.scan) return false;
  e.scan = state.tick + 4;
  // A defensive unit walking back to its guard point still measures from that point.
  const kept = e.gx >= 0;
  const ax = kept ? e.gx : e.x;
  const ay = kept ? e.gy : e.y;
  // Where the unit is going matters once walls stand: one that bars the way there is a target.
  const to = o.t === 'move' || o.t === 'patrol' ? o : null;
  const t = acquire(state, e, def, stats, ax, ay, to ? to.x : -1, to ? to.y : -1);
  if (!t) return false;
  e.queue.unshift(o);
  setOrder(state, e, { t: 'attack', id: t.id, auto: true });
  e.ox = ax;
  e.oy = ay;
  // A defensive unit comes back to where it leaves its route before it goes on (see endAttack).
  if (e.stance === STANCE_DEFENSIVE && !kept) { e.gx = ax; e.gy = ay; }
  return true;
}

function orderMove(state: GameState, e: Entity, o: Extract<Order, { t: 'move' }>, def: UnitDef, stats: Stats): void {
  if (o.am && engageOnTheWay(state, e, o, def, stats)) return;
  if (travel(state, e, o.x, o.y, stats) !== TRAVEL_GOING) {
    // Back where it left its route (or as near as it gets): the route is next in the queue, and the point has served.
    if (e.gx >= 0 && e.queue.length > 0 && isWalkBack(e, o)) e.gx = -1;
    finishOrder(state, e);
  }
}

/**
 * Patrol: attack-move along the route to its last point, turn round,
 * attack-move back to where it began, for as long as the order stands; a
 * round goes on from the last point to the first instead. A patrol that
 * cannot reach a point of its route is over.
 */
function orderPatrol(state: GameState, e: Entity, o: Extract<Order, { t: 'patrol' }>, def: UnitDef, stats: Stats): void {
  if (o.bx < 0) {
    // The order starts here: this is the end the unit comes back to, and the first point of its route.
    const more = o.pts ?? [];
    if (more.length === 0 && dist(e.x, e.y, o.x, o.y) < PATROL_MIN) { finishOrder(state, e); return; }
    o = { t: 'patrol', x: o.x, y: o.y, bx: e.x, by: e.y, pts: [e.x, e.y, o.x, o.y, ...more], i: 1, d: o.d === 0 ? 0 : 1 };
    e.order = o;
  }
  if (engageOnTheWay(state, e, o, def, stats)) return;
  const r = travel(state, e, o.x, o.y, stats);
  if (r === TRAVEL_GOING) return;
  if (r === TRAVEL_FAIL || dist(e.x, e.y, o.x, o.y) > PATROL_ARRIVE) { finishOrder(state, e); return; }
  setOrder(state, e, patrolNext(o));
}

/** The patrol order for the point of the route that comes after the one just reached. */
function patrolNext(o: Extract<Order, { t: 'patrol' }>): Order {
  const pts = o.pts ?? [o.bx, o.by, o.x, o.y];
  const n = pts.length >> 1;
  const i = o.pts ? o.i ?? 1 : 1;
  let d = o.d ?? 1;
  let j: number;
  if (d === 0) {
    j = i + 1 >= n ? 0 : i + 1;
  } else {
    if (i + d < 0 || i + d >= n) d = -d;
    j = i + d;
  }
  return { t: 'patrol', x: pts[2 * j], y: pts[2 * j + 1], bx: pts[2 * i], by: pts[2 * i + 1], pts, i: j, d };
}

/** One tick of walking to the point (x,y), for move and patrol orders. Returns a TRAVEL_* code. */
function travel(state: GameState, e: Entity, x: number, y: number, stats: Stats): number {
  if (!e.path) {
    if (dist(e.x, e.y, x, y) < 0.05) return TRAVEL_DONE;
    const r = pathToPoint(state, e, x, y);
    if (r === PATH_FAIL) return TRAVEL_FAIL;
    if (r === PATH_WAIT) return TRAVEL_GOING;
  }
  e.act = ACT_MOVE;
  if (stepAlongPath(state, e, stats.speed)) {
    // A search that ran out of nodes returns a path that stops short of the goal: plan the next leg from here.
    if (e.goalT >= 0 && e.fail < MOVE_RETRIES) {
      const w = state.map.w;
      if (dist(e.x, e.y, (e.goalT % w) + 0.5, Math.floor(e.goalT / w) + 0.5) > 1.5) {
        e.fail++;
        e.path = null;
        return TRAVEL_GOING;
      }
    }
    return TRAVEL_DONE;
  }
  trackStuck(e, stats.speed);
  if (e.stuck > 12 && e.path) {
    const n = e.path.length;
    const ex = e.path[n - 2];
    const ey = e.path[n - 1];
    if (dist(e.x, e.y, ex, ey) < 1.6) {
      const w = state.map.w;
      if (e.goalT >= 0 && e.fail < MOVE_RETRIES && dist(ex, ey, (e.goalT % w) + 0.5, Math.floor(e.goalT / w) + 0.5) > 1.5) {
        // Held up at the end of a path that stops short of the goal: plan the next leg.
        e.fail++;
        e.path = null;
        e.stuck = 0;
      } else {
        // Crowded destination: close enough counts as arrived.
        return TRAVEL_DONE;
      }
    } else if (e.stuck > 60) {
      // Going nowhere: look for another way, and give up after a few tries.
      e.path = null;
      e.stuck = 0;
      if (++e.fail > MOVE_RETRIES) return TRAVEL_FAIL;
    }
  }
  return TRAVEL_GOING;
}

function orderAttack(state: GameState, e: Entity, o: Extract<Order, { t: 'attack' }>, def: UnitDef, stats: Stats): void {
  const t = state.rt.byId.get(o.id);
  if (!t || t.dead || !canAttack(state, e, t) || def.atk <= 0) { endAttack(state, e, o); return; }
  if (o.auto && t.k === K_BUILDING && BUILDINGS[t.type].wall && (state.tick + e.id) % WALL_RECHECK === 0) {
    // A wall the unit took on by itself is worth the effort only while it is in the way. It looks again
    // now and then: with a hole made next to it, it turns to what it can get at, or goes on with its route.
    const next = e.queue.length > 0 ? e.queue[0] : null;
    const to = next && (next.t === 'move' || next.t === 'patrol') ? next : null;
    const now = acquire(state, e, def, stats, e.ox, e.oy, to ? to.x : -1, to ? to.y : -1);
    if (!now) { endAttack(state, e, o); return; }
    if (now.k !== K_BUILDING || !BUILDINGS[now.type].wall) {
      setOrder(state, e, { t: 'attack', id: now.id, auto: true });
      return;
    }
  }
  const d = targetDist(e, t);
  const ranged = def.range > 0;
  const reach = reachOf(def, stats, t);
  // (A creature of the wilds can be fought only from inside its ring: whoever is sent at it walks in first.)
  const inRange = (d <= reach || (e.wind > 0 && d <= reach + 1)) && (t.owner !== WILD || onWildGround(state, t, e.x, e.y));
  if (inRange) {
    e.path = null;
    e.pw = false;
    e.stuck = 0;
    face(e, t.x, t.y);
    e.act = ACT_ATTACK;
    // A creature of the wilds stays on its prey while it rears for the blow, so that nothing dodges it by
    // running; but it does not follow anything out of its ring.
    if (def.wild && d > reach - WILD_PRESS) wildPress(state, e, t, Math.min(stats.speed * DT, d - (reach - WILD_PRESS)));
    if (ranged && d < def.minRange) {
      // Too close to shoot.
      e.wind = 0;
      if (o.auto) endAttack(state, e, o);
      return;
    }
    if (e.wind > 0) {
      e.wind--;
      if (e.wind === 0) {
        if (ranged) {
          // (A hero's shot bursts as wide as its skills make it.)
          fireProjectile(state, e, e.x, e.y, t, def.projSpeed, def.hero ? heroShotSplash(state, e) : def.splash, e.rank, stats.range);
        } else {
          applyDamage(state, e.id, e.owner, stats, def.atkType, e.rank, t);
          state.events.push({ t: 'strike', x: t.k === K_BUILDING ? e.x : t.x, y: t.k === K_BUILDING ? e.y : t.y, type: e.type });
          // (A hero that has learned to cleave strikes the enemies beside its target with the same blow.)
          if (def.hero && t.k === K_UNIT) heroCleave(state, e, t, stats);
        }
        e.cd = Math.round(stats.reload * TICK_RATE);
      }
    } else if (e.cd <= 0) {
      e.wind = Math.max(1, Math.round(def.windup * TICK_RATE));
    }
    return;
  }
  e.wind = 0;
  if (o.auto) {
    // A unit holding position does not take a step after anything.
    if (e.stance === STANCE_HOLD) { endAttack(state, e, o); return; }
    // Auto-acquired targets are dropped when they run too far from where the
    // chase began (for a defensive unit: not far at all from the point it guards).
    const leash = e.stance === STANCE_DEFENSIVE ? DEFENSIVE_LEASH : stats.los + 6;
    if (dist(e.x, e.y, e.ox, e.oy) > leash) { endAttack(state, e, o); return; }
  }
  const w = state.map.w;
  const ttile = Math.floor(t.y) * w + Math.floor(t.x);
  if (!e.path || (t.k === K_UNIT && e.goalT !== ttile && (state.tick + e.id) % 6 === 0)) {
    const r = t.k === K_BUILDING
      ? pathToRect(state, e, t.tx, t.ty, t.tx + t.size - 1, t.ty + t.size - 1)
      : pathToPoint(state, e, t.x, t.y);
    if (r === PATH_FAIL) { endAttack(state, e, o); return; }
    if (r === PATH_WAIT) return;
    if (t.k === K_UNIT) e.goalT = ttile;
  }
  e.act = ACT_MOVE;
  if (stepAlongPath(state, e, stats.speed)) {
    e.path = null;
    // Reached the end of the path but still out of range (e.g. target behind a wall).
    if (++e.fail > 8 && targetDist(e, t) > reach + 0.5) endAttack(state, e, o);
  } else {
    trackStuck(e, stats.speed);
    // (A press round a creature of the wilds is no reason to give up: nothing would send the unit at it again.)
    if (e.stuck > 80 && t.owner !== WILD) endAttack(state, e, o);
  }
}

/**
 * Per-tick walk towards a tile rectangle. Returns true once within REACH.
 * e.fail counts failures in a row (no path, a path that ends short, being
 * held up for seconds on end); the callers end the order when it gets high.
 */
function approachRect(state: GameState, e: Entity, x0: number, y0: number, x1: number, y1: number, speed: number): boolean {
  const d = distToRect(e.x, e.y, x0, y0, x1 + 1, y1 + 1);
  if (d <= REACH) {
    e.path = null;
    e.pw = false;
    e.stuck = 0;
    e.fail = 0;
    return true;
  }
  if (!e.path) {
    const r = pathToRect(state, e, x0, y0, x1, y1);
    if (r === PATH_FAIL) { e.fail += 4; return false; }
    if (r === PATH_WAIT) return false;
  }
  e.act = ACT_MOVE;
  if (stepAlongPath(state, e, speed)) {
    e.path = null;
    if (distToRect(e.x, e.y, x0, y0, x1 + 1, y1 + 1) > REACH) e.fail++;
    return false;
  }
  // Something is standing in the way and stays there: look for another way in.
  trackStuck(e, speed);
  if (e.stuck > 80) {
    e.stuck = 0;
    e.path = null;
    e.fail++;
  }
  return false;
}

/**
 * Find a resource tile of stockpile resource `res` near `origin` that the
 * unit can actually reach (has a free neighbouring tile in the unit's region).
 * Returns the tile index or -1.
 */
export function findResourceNear(state: GameState, origin: number, res: number, maxR: number, e: Entity | null): number {
  const { map, rt } = state;
  const { w, h } = map;
  // As the unit's team sees the map: a villager reaches what lies beyond its own gates.
  const tv = e ? viewTeam(state, e.owner) : -1;
  const block = blockFor(state, tv);
  const regions = ensureRegions(state, tv);
  let sreg = 0;
  if (e) {
    const si = Math.floor(e.y) * w + Math.floor(e.x);
    if (block[si] === 0) sreg = regions[si];
  }
  const ox = origin % w;
  const oy = Math.floor(origin / w);
  const ux = e ? e.x : ox + 0.5;
  const uy = e ? e.y : oy + 0.5;
  for (let r = 0; r <= maxR; r++) {
    let best = -1;
    let bestD = 1e18;
    for (let dy = -r; dy <= r; dy++) {
      const y = oy + dy;
      if (y < 0 || y >= h) continue;
      const edge = dy === -r || dy === r;
      for (let dx = -r; dx <= r; dx += edge || r === 0 ? 1 : 2 * r) {
        const x = ox + dx;
        if (x < 0 || x >= w) continue;
        const i = y * w + x;
        const rt_ = map.resT[i];
        if (rt_ === RT_NONE || RT_TO_RES[rt_] !== res) continue;
        // Needs a reachable free neighbour.
        let ok = false;
        for (let ny = y - 1; ny <= y + 1 && !ok; ny++) {
          for (let nx = x - 1; nx <= x + 1; nx++) {
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
            const ni = ny * w + nx;
            if (block[ni] === 0 && (sreg === 0 || regions[ni] === sreg)) { ok = true; break; }
          }
        }
        if (!ok) continue;
        const d = (x + 0.5 - ux) * (x + 0.5 - ux) + (y + 0.5 - uy) * (y + 0.5 - uy);
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** Nearest finished drop site of this player accepting `res`. */
export function findDropSite(state: GameState, e: Entity, res: number): Entity | null {
  let best: Entity | null = null;
  let bestD = 1e18;
  for (const b of state.ents) {
    if (b.k !== K_BUILDING || b.owner !== e.owner || b.dead || !b.built) continue;
    const drop = BUILDINGS[b.type].dropoff;
    if (!drop || drop.indexOf(res) < 0) continue;
    const d = distToRect(e.x, e.y, b.tx, b.ty, b.tx + b.size, b.ty + b.size);
    if (d < bestD) { bestD = d; best = b; }
  }
  return best;
}

function carryCap(state: GameState, e: Entity): number {
  return BASE_CARRY + state.rt.stats[e.owner].mods.carry;
}

/** Walk to a drop site and deposit. Returns true when the unit has deposited (or has nothing to do). */
function doReturn(state: GameState, e: Entity, stats: Stats): boolean {
  if (e.carry <= 0) return true;
  let b = e.drop ? state.rt.byId.get(e.drop) : undefined;
  if (b) {
    // The remembered site must still stand, be ours and take what we carry.
    const drop = b.k === K_BUILDING ? BUILDINGS[b.type].dropoff : undefined;
    if (b.dead || !b.built || b.owner !== e.owner || !drop || drop.indexOf(e.carryT) < 0) b = undefined;
  }
  if (!b) {
    b = findDropSite(state, e, e.carryT) ?? undefined;
    if (!b) { e.drop = 0; e.fail = 99; return false; }
    e.drop = b.id;
    e.path = null;
  }
  if (approachRect(state, e, b.tx, b.ty, b.tx + b.size - 1, b.ty + b.size - 1, stats.speed)) {
    const p = state.players[e.owner];
    p.res[e.carryT] += e.carry;
    p.score.gathered[e.carryT] += e.carry;
    e.carry = 0;
    e.drop = 0;
    return true;
  }
  return false;
}

function orderGather(state: GameState, e: Entity, o: Extract<Order, { t: 'gather' }>, stats: Stats): void {
  const map = state.map;
  if (e.fail > 12) { finishOrder(state, e); return; }
  if (e.ph === 2) {
    if (doReturn(state, e, stats)) { e.ph = 0; e.path = null; }
    return;
  }
  if (e.carry > 0 && e.carryT !== o.res) e.carry = 0;
  const kind = map.resT[o.tile];
  if (kind === RT_NONE || RT_TO_RES[kind] !== o.res) {
    const nt = findResourceNear(state, o.tile, o.res, 10, e);
    if (nt < 0) {
      // Nothing left here: bring home what we carry, then stop. (A person's villager looks further first.)
      if (e.carry > 0 && !doReturn(state, e, stats)) return;
      finishOrder(state, e);
      seekWork(state, e, o.res, -1, false);
      return;
    }
    o.tile = nt;
    e.path = null;
  }
  const cap = carryCap(state, e);
  if (e.carry >= cap) { e.ph = 2; e.path = null; e.drop = 0; return; }
  const w = map.w;
  const tx = o.tile % w;
  const ty = Math.floor(o.tile / w);
  if (approachRect(state, e, tx, ty, tx, ty, stats.speed)) {
    e.act = ACT_GATHER;
    face(e, tx + 0.5, ty + 0.5);
    e.gacc += GATHER_RATE[o.res] * state.rt.stats[e.owner].mods.gather[o.res] * DT;
    while (e.gacc >= 1 && e.carry < cap) {
      e.gacc -= 1;
      e.carry++;
      e.carryT = o.res;
      if (--map.resA[o.tile] <= 0) {
        removeResource(state, o.tile);
        break;
      }
    }
  } else if (e.fail > 3 && !e.path) {
    // Could not reach this tile: try a different one nearby.
    const nt = findResourceNear(state, o.tile, o.res, 10, e);
    if (nt >= 0 && nt !== o.tile) { o.tile = nt; e.fail = 1; } else e.fail = 99;
  }
}

/** Ticks between two looks for a drop site by a farmer that came to its field with food from the land and found none. */
const FARM_LOAD_LOOK = 64;

function orderFarm(state: GameState, e: Entity, o: Extract<Order, { t: 'farm' }>, stats: Stats): void {
  const rt = state.rt;
  const f = rt.byId.get(o.id);
  if (!f || f.dead || f.type !== 'farm' || f.owner !== e.owner || e.fail > 12) {
    // (Out of reach is another matter than gone: a villager that cannot get to its field stops, and is seen.)
    const gone = e.fail <= 12;
    if (gone && e.carry > 0 && e.carryT === FOOD && !doReturn(state, e, stats)) return;
    finishOrder(state, e);
    // The field is gone. A person's villager takes another one, or goes to the bushes.
    if (gone) seekWork(state, e, FOOD, -1, true);
    return;
  }
  if (!f.built) { setOrder(state, e, { t: 'build', id: f.id }); return; }
  if (e.ph === 2) {
    if (doReturn(state, e, stats)) { e.ph = 0; e.path = null; }
    return;
  }
  if (f.wk !== e.id) {
    if (farmTaken(state, f, e)) {
      // Farm is taken: look for a free one nearby.
      const alt = findFreeFarm(state, e, f.x, f.y, 12);
      if (alt) { o.id = alt.id; alt.wk = e.id; e.path = null; } else finishOrder(state, e);
      return;
    }
    f.wk = e.id;
  }
  if (e.carry > 0) {
    // What a field grows is never in the farmer's hands (below), so a load here is one the villager came
    // with. Anything but food is put down, as a change of work always did. Food from the land goes home
    // first, by the walk every such load takes: a farm is no drop site, or one beside the berries would be
    // a granary for the price of a field. With no drop site standing the villager keeps the load, farms,
    // and looks again every few seconds (e.ph 1: it has looked once).
    if (e.carryT !== FOOD) e.carry = 0;
    else if (e.ph === 0 || (state.tick + e.id) % FARM_LOAD_LOOK === 0) {
      if (findDropSite(state, e, FOOD)) { e.ph = 2; e.path = null; e.drop = 0; return; }
      e.ph = 1;
    }
  }
  const d = dist(e.x, e.y, f.x, f.y);
  if (d <= 1.0) {
    e.path = null;
    e.pw = false;
    e.act = ACT_GATHER;
    // A farmer carries nothing: what the field grows is in the stockpile as it is grown. FARM_RATE has the
    // price of that in it (defs.ts).
    e.gacc += FARM_RATE * rt.stats[e.owner].mods.farm * DT;
    if (e.gacc >= 1) {
      const p = state.players[e.owner];
      while (e.gacc >= 1) {
        e.gacc -= 1;
        p.res[FOOD]++;
        p.score.gathered[FOOD]++;
      }
    }
  } else {
    if (!e.path) {
      const r = pathToPoint(state, e, f.x, f.y);
      if (r === PATH_FAIL) { e.fail += 4; return; }
      if (r === PATH_WAIT) return;
    }
    e.act = ACT_MOVE;
    if (stepAlongPath(state, e, stats.speed)) {
      e.path = null;
      // The path ended away from the farm (it is walled in): a few such arrivals end the order.
      if (dist(e.x, e.y, f.x, f.y) > 1.0) e.fail += 4;
    }
  }
}

/** Is somebody other than `e` at work on farm `f`? */
function farmTaken(state: GameState, f: Entity, e: Entity): boolean {
  if (!f.wk || f.wk === e.id) return false;
  const wkr = state.rt.byId.get(f.wk);
  return !!wkr && !wkr.dead && !!wkr.order && wkr.order.t === 'farm' && wkr.order.id === f.id;
}

export function findFreeFarm(state: GameState, e: Entity, x: number, y: number, maxD: number): Entity | null {
  let best: Entity | null = null;
  let bestD = maxD;
  for (const f of state.ents) {
    if (f.type !== 'farm' || f.owner !== e.owner || f.dead || !f.built) continue;
    if (farmTaken(state, f, e)) continue;
    const d = dist(x, y, f.x, f.y);
    if (d < bestD) { bestD = d; best = f; }
  }
  return best;
}

function orderBuild(state: GameState, e: Entity, o: Extract<Order, { t: 'build' }>, stats: Stats): void {
  const rt = state.rt;
  const b = rt.byId.get(o.id);
  if (!b || b.dead || b.k !== K_BUILDING || b.owner !== e.owner || e.fail > 12) {
    const gone = e.fail <= 12;
    finishOrder(state, e);
    // The site is gone (taken back, or razed), which is not the same as out of reach: a person's villager
    // goes on with what else there is to do.
    if (gone && findsWork(state, e) && e.queue.length === 0) siteOrWork(state, e);
    return;
  }
  const maxHp = maxHpOf(state, b);
  if (b.built && b.hp >= maxHp) {
    finishOrder(state, e);
    autoTaskAfterBuild(state, e, b);
    return;
  }
  if (approachRect(state, e, b.tx, b.ty, b.tx + b.size - 1, b.ty + b.size - 1, stats.speed)) {
    e.act = ACT_BUILD;
    face(e, b.x, b.y);
    b.nb++;
    const n = Math.max(1, b.nbp);
    const rate = rt.stats[e.owner].mods.build / (1 + 0.35 * (n - 1));
    const total = statsOf(state, b).time;
    if (!b.built) {
      b.bp += DT * rate;
      b.hp = Math.min(maxHp, b.hp + (maxHp * DT * rate) / total);
      if (b.bp >= total) completeBuilding(state, b);
      else if (!b.solid && b.bp >= total * SOLID_AT) solidify(state, b);
    } else {
      // Repair: free for now, at a third of construction speed.
      b.hp = Math.min(maxHp, b.hp + (maxHp * DT * rate) / (total * 3));
    }
  }
}

/**
 * Shelter: walk up to the building and go inside (shelter.ts). A building that is gone, is somebody else's or
 * has no room left when the unit gets there ends the order, and the unit takes up what it left to come here,
 * which waits in its queue.
 */
function orderGarrison(state: GameState, e: Entity, o: Extract<Order, { t: 'garrison' }>, stats: Stats): void {
  const b = state.rt.byId.get(o.id);
  if (!b || b.dead || b.owner !== e.owner || shelterRoom(b) <= 0 || e.fail > 12) { finishOrder(state, e); return; }
  if (!approachRect(state, e, b.tx, b.ty, b.tx + b.size - 1, b.ty + b.size - 1, stats.speed)) return;
  if (b.gar.length >= shelterRoom(b)) { finishOrder(state, e); return; }
  enterShelter(state, e, b);
}

export function completeBuilding(state: GameState, b: Entity): void {
  if (b.built) return;
  const def = BUILDINGS[b.type];
  solidify(state, b);
  b.built = true;
  b.bp = statsOf(state, b).time;
  if (b.owner >= 0) {
    const p = state.players[b.owner];
    p.popCap += def.pop;
    p.score.built++;
  }
  state.events.push({ t: 'built', id: b.id, owner: b.owner, type: b.type });
}

/** How far (tiles, per axis) a builder looks for the next unfinished wall segment after finishing one. */
const WALL_NEXT = 6;

/** The unfinished wall, palisade or gate foundation of `owner` nearest to segment `b`, within WALL_NEXT tiles, or null. */
function nextWallSite(state: GameState, owner: number, b: Entity): Entity | null {
  const { w, h } = state.map;
  const { bgrid, byId } = state.rt;
  let best: Entity | null = null;
  let bestD = 1e18;
  for (let ty = b.ty - WALL_NEXT; ty <= b.ty + WALL_NEXT; ty++) {
    if (ty < 0 || ty >= h) continue;
    for (let tx = b.tx - WALL_NEXT; tx <= b.tx + WALL_NEXT; tx++) {
      if (tx < 0 || tx >= w) continue;
      const id = bgrid[ty * w + tx];
      if (id === 0 || id === b.id) continue;
      const t = byId.get(id);
      if (!t || t.dead || t.built || t.owner !== owner || !BUILDINGS[t.type].wall) continue;
      const d = (tx - b.tx) * (tx - b.tx) + (ty - b.ty) * (ty - b.ty);
      if (d < bestD || (d === bestD && best !== null && t.id < best.id)) { bestD = d; best = t; }
    }
  }
  return best;
}

/**
 * What a villager does by itself after finishing a building: the next segment of a wall, the field it has
 * laid out, the trees or the ore beside its new drop site, another building that is going up close by. A
 * person's villager that finds none of those goes back to the work it was called away from.
 */
function autoTaskAfterBuild(state: GameState, e: Entity, b: Entity): void {
  if (e.queue.length > 0) return;
  const mine = findsWork(state, e);
  if (BUILDINGS[b.type].wall) {
    // A wall is built a segment at a time: on to the nearest one of the player's that is still unfinished.
    const next = nextWallSite(state, e.owner, b);
    if (next) { setOrder(state, e, { t: 'build', id: next.id }); return; }
    if (!mine) return;
  } else if (b.type === 'farm') {
    // Of two that built one field, one works it. (Between bots both set out for it, as they always did, and
    // the bot finds the other one something to do.)
    if (!mine || !farmTaken(state, b, e)) {
      if (mine) b.wk = e.id;
      setOrder(state, e, { t: 'farm', id: b.id });
      return;
    }
  } else {
    const w = state.map.w;
    const origin = Math.floor(b.y) * w + Math.floor(b.x);
    const drop = BUILDINGS[b.type].dropoff;
    if (drop && b.type !== 'hall') {
      let best = -1;
      let bestD = 1e18;
      let bestRes = 0;
      for (const res of drop) {
        const tile = findResourceNear(state, origin, res, 7, e);
        if (tile < 0) continue;
        const d = dist(b.x, b.y, (tile % w) + 0.5, Math.floor(tile / w) + 0.5);
        if (d < bestD) { bestD = d; best = tile; bestRes = res; }
      }
      if (best >= 0) {
        setOrder(state, e, { t: 'gather', tile: best, res: bestRes });
        return;
      }
    }
  }
  siteOrWork(state, e);
}

/** How far (tiles) a villager that has finished a building looks for another one to help with. */
const SITE_NEAR = 12;

/** Help with another unfinished building close by; a person's villager with none in sight goes back to its work. */
function siteOrWork(state: GameState, e: Entity): void {
  let other: Entity | null = null;
  let od = SITE_NEAR;
  for (const c of state.ents) {
    if (c.k !== K_BUILDING || c.owner !== e.owner || c.dead || c.built) continue;
    const d = dist(e.x, e.y, c.x, c.y);
    if (d < od) { od = d; other = c; }
  }
  if (other) setOrder(state, e, { t: 'build', id: other.id });
  else backToWork(state, e);
}

/** A villager that looks for work by itself takes a resource only this near (tiles) one of its player's drop sites for it. */
const WORK_BY_DROP = 8;
/** How far (tiles) such a villager goes for it: to a drop site with work beside it, or to a free field. */
const WORK_WALK = 40;
/** A resource of the kind this near (tiles, per axis) the place it worked at is still the same place. */
const SAME_PLACE = 10;

/**
 * Back to the work the villager did last (Entity.job): the same resource where it gathered it, or its field.
 * Only for a person's villager with nothing queued; a bot tasks its own (findsWork()). True when it has an
 * order now. This is what a villager does when the thing it was called away for is done, so call it from
 * wherever such a thing ends.
 */
export function backToWork(state: GameState, e: Entity): boolean {
  const j = e.job;
  if (!j || !findsWork(state, e) || e.queue.length > 0) return false;
  if (j.t === 'gather') return seekWork(state, e, j.res, j.tile, false);
  const f = state.rt.byId.get(j.id);
  if (f && !f.dead && f.type === 'farm' && f.owner === e.owner && f.built) {
    // Its own field, or one beside it if somebody has taken that meanwhile.
    const free = farmTaken(state, f, e) ? findFreeFarm(state, e, f.x, f.y, SITE_NEAR) : f;
    if (free) {
      free.wk = e.id;
      setOrder(state, e, { t: 'farm', id: free.id });
      return true;
    }
  }
  return seekWork(state, e, FOOD, -1, true);
}

/**
 * More work of the kind for a villager whose work has ended by itself: the resource `res` round the tile
 * `near` where it worked (-1: that has been looked at), then beside one of its player's drop sites, the
 * nearest first; and for food a free field as well, which a farmer takes before the bushes and anybody
 * else after them. Nothing else: a villager does not change what it gathers, and it does not go for a
 * resource that lies far from every drop site, where it would look busy and bring in next to nothing.
 * It stops instead, and the idle villager button counts it. Only for a person's villager (findsWork()).
 * True when it has an order now.
 */
export function seekWork(state: GameState, e: Entity, res: number, near: number, farmer: boolean): boolean {
  if (!findsWork(state, e) || e.queue.length > 0) return false;
  if (farmer && takeFarm(state, e)) return true;
  let tile = near >= 0 ? findResourceNear(state, near, res, SAME_PLACE, e) : -1;
  if (tile < 0) tile = workByDropSite(state, e, res);
  if (tile >= 0) {
    setOrder(state, e, { t: 'gather', tile, res });
    return true;
  }
  return res === FOOD && !farmer && takeFarm(state, e);
}

/** The free field of the villager's player nearest to it, taken at once (of two that look in one tick, the second finds it taken). */
function takeFarm(state: GameState, e: Entity): boolean {
  const f = findFreeFarm(state, e, e.x, e.y, WORK_WALK);
  if (!f) return false;
  f.wk = e.id;
  setOrder(state, e, { t: 'farm', id: f.id });
  return true;
}

/** A tile of `res` beside a drop site of the villager's player that takes it, the nearest site first; -1 for none. */
function workByDropSite(state: GameState, e: Entity, res: number): number {
  const sites: { b: Entity; d: number }[] = [];
  for (const b of state.ents) {
    if (b.k !== K_BUILDING || b.owner !== e.owner || b.dead || !b.built) continue;
    const drop = BUILDINGS[b.type].dropoff;
    if (!drop || drop.indexOf(res) < 0) continue;
    const d = distToRect(e.x, e.y, b.tx, b.ty, b.tx + b.size, b.ty + b.size);
    if (d <= WORK_WALK) sites.push({ b, d });
  }
  sites.sort((p, q) => p.d - q.d || p.b.id - q.b.id);
  const w = state.map.w;
  for (const { b } of sites) {
    const tile = findResourceNear(state, Math.floor(b.y) * w + Math.floor(b.x), res, WORK_BY_DROP, e);
    if (tile >= 0) return tile;
  }
  return -1;
}

export { RT_BERRY, RT_GOLD, RT_STONE, RT_TREE, PATH_OK, K_UNIT };
