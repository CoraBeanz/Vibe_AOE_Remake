// Unit behaviour: the order state machine (move, attack, gather, farm,
// build) plus idle behaviour. One call per unit per tick.

import {
  ACT_ATTACK, ACT_BUILD, ACT_GATHER, ACT_IDLE, ACT_MOVE, DT, FOOD, K_BUILDING, K_UNIT, RT_BERRY, RT_GOLD, RT_NONE,
  RT_STONE, RT_TO_RES, RT_TREE, TICK_RATE,
} from './constants';
import { applyDamage, canAttack, findTarget, fireProjectile, targetDist } from './combat';
import { BASE_CARRY, BUILDINGS, FARM_RATE, GATHER_RATE, Stats, UnitDef, UNITS } from './defs';
import { dist, distToRect } from './dmath';
import { face, PATH_FAIL, PATH_OK, PATH_WAIT, pathToPoint, pathToRect, stepAlongPath } from './move';
import {
  blockedAt, ensureRegions, Entity, GameState, maxHpOf, nearestFreeTile, Order, removeResource, SOLID_AT, solidify,
  statsOf,
} from './state';

/** How close (edge distance) a unit must be to work on a tile or building. */
const REACH = 0.8;
/** How many times a move order re-plans (a partial path, or no progress) before the unit gives up. */
const MOVE_RETRIES = 6;

export function setOrder(state: GameState, e: Entity, o: Order | null): void {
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
  }
}

function isMilitary(def: UnitDef): boolean {
  return def.atk > 0 && !def.canGather;
}

function idle(state: GameState, e: Entity, def: UnitDef, stats: Stats): void {
  // Standing inside something solid (a building was placed on us): step out.
  if (blockedAt(state, e.x, e.y)) {
    const t = nearestFreeTile(state, Math.floor(e.x), Math.floor(e.y), 12);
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
  if (isMilitary(def) && state.tick >= e.scan) {
    e.scan = state.tick + 5;
    // Enemies inside the weapon's minimum range cannot be shot: look past them.
    const t = findTarget(state, e, stats.los, false, def.minRange);
    if (t) {
      setOrder(state, e, { t: 'attack', id: t.id, auto: true });
      e.ox = e.x;
      e.oy = e.y;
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

function orderMove(state: GameState, e: Entity, o: Extract<Order, { t: 'move' }>, def: UnitDef, stats: Stats): void {
  if (o.am && isMilitary(def) && state.tick >= e.scan) {
    e.scan = state.tick + 4;
    const t = findTarget(state, e, stats.los, false, def.minRange);
    if (t) {
      e.queue.unshift(o);
      setOrder(state, e, { t: 'attack', id: t.id, auto: true });
      e.ox = e.x;
      e.oy = e.y;
      return;
    }
  }
  if (!e.path) {
    if (dist(e.x, e.y, o.x, o.y) < 0.05) { finishOrder(state, e); return; }
    const r = pathToPoint(state, e, o.x, o.y);
    if (r === PATH_FAIL) { finishOrder(state, e); return; }
    if (r === PATH_WAIT) return;
  }
  e.act = ACT_MOVE;
  if (stepAlongPath(state, e, stats.speed)) {
    // A search that ran out of nodes returns a path that stops short of the goal: plan the next leg from here.
    if (e.goalT >= 0 && e.fail < MOVE_RETRIES) {
      const w = state.map.w;
      if (dist(e.x, e.y, (e.goalT % w) + 0.5, Math.floor(e.goalT / w) + 0.5) > 1.5) {
        e.fail++;
        e.path = null;
        return;
      }
    }
    finishOrder(state, e);
    return;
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
        finishOrder(state, e);
      }
    } else if (e.stuck > 60) {
      // Going nowhere: look for another way, and give up after a few tries.
      e.path = null;
      e.stuck = 0;
      if (++e.fail > MOVE_RETRIES) finishOrder(state, e);
    }
  }
}

function orderAttack(state: GameState, e: Entity, o: Extract<Order, { t: 'attack' }>, def: UnitDef, stats: Stats): void {
  const t = state.rt.byId.get(o.id);
  if (!t || t.dead || !canAttack(state, e, t) || def.atk <= 0) { finishOrder(state, e); return; }
  const d = targetDist(e, t);
  const ranged = def.range > 0;
  // Walking up to a building ends on a tile next to it, possibly at a corner
  // (0.71 from the footprint), so melee reach against buildings is at least REACH.
  const reach = ranged ? stats.range : t.k === K_BUILDING ? Math.max(def.radius + 0.3, REACH) : def.radius + 0.3;
  const inRange = d <= reach || (e.wind > 0 && d <= reach + 1);
  if (inRange) {
    e.path = null;
    e.pw = false;
    e.stuck = 0;
    face(e, t.x, t.y);
    e.act = ACT_ATTACK;
    if (ranged && d < def.minRange) {
      // Too close to shoot.
      e.wind = 0;
      if (o.auto) finishOrder(state, e);
      return;
    }
    if (e.wind > 0) {
      e.wind--;
      if (e.wind === 0) {
        if (ranged) {
          fireProjectile(state, e, e.x, e.y, t, def.projSpeed, def.splash, e.rank, stats.range);
        } else {
          applyDamage(state, e.id, e.owner, stats, def.atkType, e.rank, t);
          state.events.push({ t: 'strike', x: t.k === K_BUILDING ? e.x : t.x, y: t.k === K_BUILDING ? e.y : t.y, type: e.type });
        }
        e.cd = Math.round(stats.reload * TICK_RATE);
      }
    } else if (e.cd <= 0) {
      e.wind = Math.max(1, Math.round(def.windup * TICK_RATE));
    }
    return;
  }
  e.wind = 0;
  // Auto-acquired targets are dropped when they run too far from where the chase began.
  if (o.auto && dist(e.x, e.y, e.ox, e.oy) > stats.los + 6) { finishOrder(state, e); return; }
  const w = state.map.w;
  const ttile = Math.floor(t.y) * w + Math.floor(t.x);
  if (!e.path || (t.k === K_UNIT && e.goalT !== ttile && (state.tick + e.id) % 6 === 0)) {
    const r = t.k === K_BUILDING
      ? pathToRect(state, e, t.tx, t.ty, t.tx + t.size - 1, t.ty + t.size - 1)
      : pathToPoint(state, e, t.x, t.y);
    if (r === PATH_FAIL) { finishOrder(state, e); return; }
    if (r === PATH_WAIT) return;
    if (t.k === K_UNIT) e.goalT = ttile;
  }
  e.act = ACT_MOVE;
  if (stepAlongPath(state, e, stats.speed)) {
    e.path = null;
    // Reached the end of the path but still out of range (e.g. target behind a wall).
    if (++e.fail > 8 && targetDist(e, t) > reach + 0.5) finishOrder(state, e);
  } else {
    trackStuck(e, stats.speed);
    if (e.stuck > 80) finishOrder(state, e);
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
  const regions = ensureRegions(state);
  let sreg = 0;
  if (e) {
    const si = Math.floor(e.y) * w + Math.floor(e.x);
    if (rt.block[si] === 0) sreg = regions[si];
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
            if (rt.block[ni] === 0 && (sreg === 0 || regions[ni] === sreg)) { ok = true; break; }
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
      // Nothing left here: bring home what we carry, then stop.
      if (e.carry > 0) {
        if (doReturn(state, e, stats)) finishOrder(state, e);
      } else finishOrder(state, e);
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

function orderFarm(state: GameState, e: Entity, o: Extract<Order, { t: 'farm' }>, stats: Stats): void {
  const rt = state.rt;
  const f = rt.byId.get(o.id);
  if (!f || f.dead || f.type !== 'farm' || f.owner !== e.owner || e.fail > 12) {
    if (e.carry > 0 && e.carryT === FOOD && e.fail <= 12) {
      if (doReturn(state, e, stats)) finishOrder(state, e);
    } else finishOrder(state, e);
    return;
  }
  if (!f.built) { setOrder(state, e, { t: 'build', id: f.id }); return; }
  if (e.ph === 2) {
    if (doReturn(state, e, stats)) { e.ph = 0; e.path = null; }
    return;
  }
  if (f.wk !== e.id) {
    const wkr = f.wk ? rt.byId.get(f.wk) : undefined;
    if (wkr && !wkr.dead && wkr.order && wkr.order.t === 'farm' && wkr.order.id === f.id) {
      // Farm is taken: look for a free one nearby.
      const alt = findFreeFarm(state, e, f.x, f.y, 12);
      if (alt) { o.id = alt.id; alt.wk = e.id; e.path = null; } else finishOrder(state, e);
      return;
    }
    f.wk = e.id;
  }
  if (e.carry > 0 && e.carryT !== FOOD) e.carry = 0;
  const cap = carryCap(state, e);
  if (e.carry >= cap) { e.ph = 2; e.path = null; e.drop = 0; return; }
  const d = dist(e.x, e.y, f.x, f.y);
  if (d <= 1.0) {
    e.path = null;
    e.pw = false;
    e.act = ACT_GATHER;
    e.gacc += FARM_RATE * rt.stats[e.owner].mods.farm * DT;
    while (e.gacc >= 1 && e.carry < cap) {
      e.gacc -= 1;
      e.carry++;
      e.carryT = FOOD;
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

export function findFreeFarm(state: GameState, e: Entity, x: number, y: number, maxD: number): Entity | null {
  const rt = state.rt;
  let best: Entity | null = null;
  let bestD = maxD;
  for (const f of state.ents) {
    if (f.type !== 'farm' || f.owner !== e.owner || f.dead || !f.built) continue;
    if (f.wk && f.wk !== e.id) {
      const wkr = rt.byId.get(f.wk);
      if (wkr && !wkr.dead && wkr.order && wkr.order.t === 'farm' && wkr.order.id === f.id) continue;
    }
    const d = dist(x, y, f.x, f.y);
    if (d < bestD) { bestD = d; best = f; }
  }
  return best;
}

function orderBuild(state: GameState, e: Entity, o: Extract<Order, { t: 'build' }>, stats: Stats): void {
  const rt = state.rt;
  const b = rt.byId.get(o.id);
  if (!b || b.dead || b.k !== K_BUILDING || b.owner !== e.owner || e.fail > 12) { finishOrder(state, e); return; }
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

/** What a villager does by itself after finishing a building. */
function autoTaskAfterBuild(state: GameState, e: Entity, b: Entity): void {
  if (e.queue.length > 0) return;
  const w = state.map.w;
  const origin = Math.floor(b.y) * w + Math.floor(b.x);
  if (b.type === 'farm') {
    setOrder(state, e, { t: 'farm', id: b.id });
    return;
  }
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
  // Otherwise help with another unfinished building close by.
  let other: Entity | null = null;
  let od = 12;
  for (const c of state.ents) {
    if (c.k !== K_BUILDING || c.owner !== e.owner || c.dead || c.built) continue;
    const d = dist(e.x, e.y, c.x, c.y);
    if (d < od) { od = d; other = c; }
  }
  if (other) setOrder(state, e, { t: 'build', id: other.id });
}

export { RT_BERRY, RT_GOLD, RT_STONE, RT_TREE, PATH_OK, K_UNIT };
