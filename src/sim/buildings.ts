// Building behaviour: production queues, research, defensive fire, waystones.

import { DT, GOLD, K_UNIT, RT_NONE, RT_TO_RES, TICK_RATE } from './constants';
import { canAttack, findTarget, fireProjectile, targetDist } from './combat';
import { BUILDINGS, SHELTER_ARROW_GAP, TechDef, TECHS, techTime, UNITS, VOLLEY_GAP } from './defs';
import { dist } from './dmath';
import { isKeepfall, musterCount, musterFor, musterRoom } from './keepfall';
import {
  CELL, Entity, GameState, maxHpOf, Player, popRoom, refreshStats, spawnUnit, STANCE_AGGRESSIVE, statsOf, teamOf,
} from './state';
import { findResourceNear, isMilitary, seekWork, setOrder } from './units';

export function updateBuilding(state: GameState, b: Entity): void {
  b.nbp = b.nb;
  b.nb = 0;
  if (!b.built) return;
  const def = BUILDINGS[b.type];
  if (b.q.length > 0) updateProduction(state, b);
  if (def.atk) updateDefense(state, b);
  if (b.type === 'waystone') updateWaystone(state, b);
}

function updateProduction(state: GameState, b: Entity): void {
  const item = b.q[0];
  const p = state.players[b.owner];
  const ps = state.rt.stats[b.owner];
  if (item.u) {
    // Keepfall: a keep musters for nothing, one soldier every so many seconds by its player's faction, and
    // never stops; it waits while the player has the faction's cap of that kind.
    const muster = BUILDINGS[b.type].muster === true && isKeepfall(state);
    const time = muster ? musterFor(state, b.owner).every : ps.types[item.u].time;
    if (item.p < time) item.p += DT;
    if (item.p >= time) {
      if (p.pop + UNITS[item.u].pop > popRoom(state, p) || (muster && !musterRoom(state, b.owner))) {
        b.stall = true;
        return;
      }
      b.stall = false;
      b.q.shift();
      if (muster) {
        b.q.push({ u: item.u, p: 0 });
        musterCount(state, b.owner);
      }
      const u = spawnAtBuilding(state, b, item.u);
      p.score.trained++;
      state.events.push({ t: 'trained', id: u.id, owner: b.owner, type: item.u });
    }
  } else if (item.tech) {
    const t = TECHS[item.tech];
    item.p += DT;
    if (item.p >= techTime(t, ps.mods)) {
      b.q.shift();
      completeTech(state, p, t);
    }
  }
}

/**
 * A villager steps out at a rally point whose tree, bush or ore is used up. It was sent for the kind, not
 * to the spot. With more of the kind within ten tiles the flag moves on to the nearest of it and the
 * villager goes with it; with none there a person's villager looks as one whose work has run out does
 * (seekWork() in units.ts). False when it has found nothing: it walks to the point then, as it always did.
 */
function nextOfKind(state: GameState, b: Entity, u: Entity): boolean {
  const nt = findResourceNear(state, b.rTile, b.rRes, 10, u);
  if (nt < 0) return seekWork(state, u, b.rRes, -1, false);
  const w = state.map.w;
  b.rTile = nt;
  b.rx = (nt % w) + 0.5;
  b.ry = Math.floor(nt / w) + 0.5;
  setOrder(state, u, { t: 'gather', tile: nt, res: b.rRes });
  return true;
}

/**
 * Spawn a trained unit next to its building and send it to the rally point. With `rally` false the
 * building's rally point is left out of it: the unit appears in front of the building and stays there (a
 * hero that comes back).
 */
export function spawnAtBuilding(state: GameState, b: Entity, type: string, rally = true): Entity {
  const { w, h } = state.map;
  const block = state.rt.block;
  const hasRally = rally && b.rx >= 0;
  const aimX = hasRally ? b.rx : b.x;
  const aimY = hasRally ? b.ry : b.y + b.size;
  let best = -1;
  let bestD = 1e18;
  for (let ring = 1; ring <= 3 && best < 0; ring++) {
    for (let ty = b.ty - ring; ty < b.ty + b.size + ring; ty++) {
      for (let tx = b.tx - ring; tx < b.tx + b.size + ring; tx++) {
        const onRing = tx === b.tx - ring || ty === b.ty - ring || tx === b.tx + b.size + ring - 1 || ty === b.ty + b.size + ring - 1;
        if (!onRing || tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        const i = ty * w + tx;
        if (block[i] !== 0) continue;
        const d = (tx + 0.5 - aimX) * (tx + 0.5 - aimX) + (ty + 0.5 - aimY) * (ty + 0.5 - aimY);
        if (d < bestD) { bestD = d; best = i; }
      }
    }
  }
  const sx = best >= 0 ? (best % w) + 0.5 : b.x;
  const sy = best >= 0 ? Math.floor(best / w) + 0.5 : b.y + b.size / 2 + 0.5;
  const u = spawnUnit(state, type, b.owner, sx, sy);
  const def = UNITS[type];
  // A soldier steps out with the stance its building holds for it (the `stance` command on the building).
  if (b.stance !== STANCE_AGGRESSIVE && isMilitary(def)) u.stance = b.stance;
  if (hasRally) followRally(state, b, u);
  return u;
}

/**
 * Unit `u`, which has just stepped out of building `b`, goes where the building's rally point sends it: a
 * villager to the resource, the farm or the foundation the point is on, anybody else (and a villager whose
 * point is on bare ground) to the point. The caller has checked that there is a rally point.
 */
export function followRally(state: GameState, b: Entity, u: Entity): void {
  const def = UNITS[u.type];
  if (def.canGather && b.rTile >= 0 && state.map.resT[b.rTile] !== RT_NONE) {
    setOrder(state, u, { t: 'gather', tile: b.rTile, res: RT_TO_RES[state.map.resT[b.rTile]] });
  } else if (def.canGather && b.rTile >= 0 && b.rRes >= 0 && nextOfKind(state, b, u)) {
    // (The tree the flag stood on is felled, and the villager has gone for the next one.)
  } else if (def.canGather && b.rId) {
    const t = state.rt.byId.get(b.rId);
    if (t && !t.dead && t.owner === b.owner && t.type === 'farm') setOrder(state, u, { t: 'farm', id: t.id });
    else if (t && !t.dead && t.owner === b.owner && !t.built) setOrder(state, u, { t: 'build', id: t.id });
    else setOrder(state, u, { t: 'move', x: b.rx, y: b.ry });
  } else {
    setOrder(state, u, { t: 'move', x: b.rx, y: b.ry, am: false });
  }
}

export function completeTech(state: GameState, p: Player, t: TechDef): void {
  // Remember max HP before the upgrade so living things gain the difference.
  const before = new Map<number, number>();
  for (const e of state.ents) if (e.owner === p.id && !e.dead) before.set(e.id, maxHpOf(state, e));
  p.techs[t.key] = true;
  delete p.researching[t.key];
  if (t.toAge !== undefined && t.toAge > p.age) p.age = t.toAge;
  refreshStats(state, p.id);
  for (const e of state.ents) {
    if (e.owner !== p.id || e.dead) continue;
    const diff = maxHpOf(state, e) - (before.get(e.id) ?? 0);
    if (diff > 0 && (e.k === K_UNIT || e.built)) e.hp += diff;
  }
  if (t.toAge !== undefined) state.events.push({ t: 'age', owner: p.id, age: p.age });
  else state.events.push({ t: 'tech', owner: p.id, key: t.key });
}

function updateDefense(state: GameState, b: Entity): void {
  if (b.cd > 0) b.cd--;
  const stats = statsOf(state, b);
  const reach = stats.range + b.size / 2;
  let t = b.tgt ? state.rt.byId.get(b.tgt) : undefined;
  if (t && (t.dead || targetDist(b, t) > reach)) t = undefined;
  if (!t && (state.tick + b.id) % 5 === 0) {
    t = findTarget(state, b, reach, true) ?? undefined;
  }
  b.tgt = t ? t.id : 0;
  const def = BUILDINGS[b.type];
  const n = def.volley ?? 1;
  if (t && b.cd <= 0) {
    // (A building with a volley picks for every arrow of it, the first one too: volleyTarget().)
    const first = n > 1 ? volleyTarget(state, b, 0, reach, stats.atk) ?? t : t;
    fireProjectile(state, b, b.x, b.y, first, def.projSpeed ?? 10, 0, 0, reach);
    b.cd = Math.round(stats.reload * TICK_RATE);
  } else if (b.cd > 0 && (n > 1 || b.gar.length > 0)) {
    restOfVolley(state, b, t, n);
  }
}

/**
 * The arrows that follow a building's first one, leaving one after another: the rest of its own volley
 * (BuildingDef.volley; VOLLEY_GAP ticks apart), each at another enemy in reach (volleyTarget()), and then one
 * from each of the units sheltering in it (SHELTER_ARROW_GAP ticks apart), which go for what the building is
 * shooting at, and for the next enemy in range when that one is down. All of them leave closer together if
 * the building reloads too fast for the gap, and each is the building's own arrow in everything. Nothing is
 * kept for it: which arrow is due this tick is read off the building's reload.
 */
function restOfVolley(state: GameState, b: Entity, t: Entity | undefined, n: number): void {
  const stats = statsOf(state, b);
  const reload = Math.round(stats.reload * TICK_RATE);
  const more = n - 1 + b.gar.length; // the arrows after the first: the volley's own, then the shelterers'
  const gap = Math.max(1, Math.min(n > 1 ? VOLLEY_GAP : SHELTER_ARROW_GAP, Math.floor((reload - 1) / more)));
  const since = reload - b.cd; // ticks since the first arrow left
  if (since <= 0 || since % gap !== 0) return;
  const k = since / gap; // the arrow that is due: 1 is the second of them all
  if (k > more) return;
  const reach = stats.range + b.size / 2;
  let tk: Entity | undefined;
  if (k < n) {
    tk = volleyTarget(state, b, k, reach, stats.atk) ?? undefined;
  } else {
    tk = t ?? findTarget(state, b, reach, true) ?? undefined;
    if (tk && !t) b.tgt = tk.id;
  }
  if (!tk) return;
  // (They do not all leave from one point: an arrow slit for each, round the middle of the building.)
  const ox = ((k * 7) % 5 - 2) * 0.22 * (b.size / 4);
  const oy = ((k * 3) % 5 - 2) * 0.22 * (b.size / 4);
  fireProjectile(state, b, b.x + ox, b.y + oy, tk, BUILDINGS[b.type].projSpeed ?? 10, 0, 0, reach);
}

/**
 * What arrow `k` of a volley of building `b` goes for (0 is the first): the enemies within `reach`, the
 * nearest first, an arrow for each while there are that many and round again while there are fewer, so
 * that a volley thins a whole front and wastes little on one soldier. What an arrow cannot hurt (a ram:
 * its hide is above the arrow, and it takes the least damage there is) is shot at only when nothing
 * else is in reach. Null when nothing is.
 */
function volleyTarget(state: GameState, b: Entity, k: number, reach: number, atk: number): Entity | null {
  const rt = state.rt;
  const r = reach + 3;
  const cx0 = Math.max(0, Math.floor((b.x - r) / CELL));
  const cy0 = Math.max(0, Math.floor((b.y - r) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((b.x + r) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((b.y + r) / CELL));
  const soft: { e: Entity; d: number }[] = [];
  const hard: { e: Entity; d: number }[] = [];
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const t = cell[i];
        if (t.k !== K_UNIT || !canAttack(state, b, t)) continue;
        const d = targetDist(b, t);
        if (d > reach) continue;
        (statsOf(state, t).armorP + 1 < atk ? soft : hard).push({ e: t, d });
      }
    }
  }
  const list = soft.length > 0 ? soft : hard;
  if (list.length === 0) return null;
  list.sort((x, y) => x.d - y.d || x.e.id - y.e.id);
  return list[k % list.length].e;
}

/** A waystone is taken, and kept from being taken, by the units that stand within this many tiles of its middle. */
export const WAYSTONE_RADIUS = 4;

function updateWaystone(state: GameState, b: Entity): void {
  if (b.owner >= 0 && state.tick % 100 === 0) {
    const p = state.players[b.owner];
    p.res[GOLD] += 2;
    p.score.gathered[GOLD] += 2;
  }
  if ((state.tick + b.id) % 10 !== 0) return;
  const rt = state.rt;
  const r = WAYSTONE_RADIUS;
  const cx0 = Math.max(0, Math.floor((b.x - r) / CELL));
  const cy0 = Math.max(0, Math.floor((b.y - r) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((b.x + r) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((b.y + r) / CELL));
  let team = -1;
  let rep = -1; // lowest player id of the single team present
  let contested = false;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const u = cell[i];
        if (u.k !== K_UNIT || u.dead || u.owner < 0) continue;
        if (dist(u.x, u.y, b.x, b.y) > r) continue;
        const tm = teamOf(state, u.owner);
        if (team < 0) { team = tm; rep = u.owner; } else if (tm !== team) contested = true;
        else if (u.owner < rep) rep = u.owner;
      }
    }
  }
  if (team < 0 || contested) return;
  const holderTeam = b.capBy >= 0 ? teamOf(state, b.capBy) : -1;
  if (holderTeam === team) {
    if (b.cap < 100) {
      b.cap = Math.min(100, b.cap + 5);
      if (b.cap >= 100 && b.owner !== b.capBy) {
        const prev = b.owner;
        b.owner = b.capBy;
        state.events.push({ t: 'waystone', id: b.id, owner: b.owner, prev });
      }
    }
  } else {
    b.cap -= 10;
    if (b.cap <= 0) {
      b.cap = 0;
      b.capBy = rep;
      if (b.owner >= 0) {
        const prev = b.owner;
        b.owner = -1;
        state.events.push({ t: 'waystone', id: b.id, owner: -1, prev });
      }
    }
  }
}
