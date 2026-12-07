// Player commands. Commands are the ONLY way anything outside the
// simulation (a human's mouse, the network, a bot) changes game state.
// They are small JSON objects, validated here before being applied.

import { K_BUILDING, K_UNIT, MAX_QUEUE, RT_NONE, RT_TO_RES } from './constants';
import { killEntity, checkDefeat, defeatPlayer, canAttack } from './combat';
import { BUILDINGS, techCost, TECHS, UNITS } from './defs';
import {
  canAfford, canPlace, countBuildings, ensureRegions, Entity, GameState, Order, pay, refund, spawnBuilding,
} from './state';
import { findResourceNear, setOrder } from './units';

export type Command =
  /** Move (am = attack-move). q = append to the unit's order queue (shift-click). */
  | { t: 'move'; ids: number[]; x: number; y: number; am?: boolean; q?: boolean }
  | { t: 'attack'; ids: number[]; id: number; q?: boolean }
  | { t: 'gather'; ids: number[]; tile: number; q?: boolean }
  | { t: 'farm'; ids: number[]; id: number; q?: boolean }
  /** Place a new foundation and send the builders to it. */
  | { t: 'build'; ids: number[]; type: string; tx: number; ty: number; q?: boolean }
  /** Help construct or repair an existing building. */
  | { t: 'assist'; ids: number[]; id: number; q?: boolean }
  | { t: 'stop'; ids: number[] }
  /** Train a unit at whichever of the listed buildings has the shortest queue. */
  | { t: 'train'; ids: number[]; unit: string }
  | { t: 'research'; id: number; tech: string }
  /** Cancel queue item idx of a building (refunds it). */
  | { t: 'cancel'; id: number; idx: number }
  | { t: 'rally'; ids: number[]; x: number; y: number; tile?: number; target?: number }
  /** Delete own units/buildings (unfinished buildings are refunded). */
  | { t: 'delete'; ids: number[] }
  | { t: 'resign' };

function ownUnits(state: GameState, pid: number, ids: number[]): Entity[] {
  const out: Entity[] = [];
  if (!Array.isArray(ids)) return out;
  const seen = new Set<number>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const e = state.rt.byId.get(id);
    if (e && !e.dead && e.owner === pid && e.k === K_UNIT) out.push(e);
  }
  return out;
}

function ownBuilding(state: GameState, pid: number, id: number): Entity | null {
  const e = state.rt.byId.get(id);
  return e && !e.dead && e.owner === pid && e.k === K_BUILDING ? e : null;
}

function give(state: GameState, e: Entity, o: Order, queue: boolean | undefined): void {
  if (queue && (e.order || e.queue.length > 0)) {
    if (e.queue.length < 16) e.queue.push(o);
  } else {
    e.queue.length = 0;
    setOrder(state, e, o);
  }
}

function num(v: unknown): v is number {
  return typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity;
}

/** Apply one command for player `pid`. Invalid commands are ignored. */
export function applyCommand(state: GameState, pid: number, c: Command): void {
  const p = state.players[pid];
  if (!p || p.defeated || state.winner !== -1) return;
  const rt = state.rt;
  const { w, h } = state.map;
  switch (c.t) {
    case 'move': {
      if (!num(c.x) || !num(c.y)) return;
      const units = ownUnits(state, pid, c.ids);
      const n = units.length;
      if (n === 0) return;
      const x = Math.min(w - 0.3, Math.max(0.3, c.x));
      const y = Math.min(h - 0.3, Math.max(0.3, c.y));
      if (n === 1) {
        give(state, units[0], { t: 'move', x, y, am: !!c.am }, c.q);
        return;
      }
      // Box formation around the target. Units keep their relative
      // arrangement (sorted into rows by y, then by x) to avoid crossing paths.
      let rad = 0;
      for (const u of units) rad = Math.max(rad, UNITS[u.type].radius);
      const spacing = rad * 2 + 0.22;
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      units.sort((a, b) => a.y - b.y || a.x - b.x || a.id - b.id);
      const regions = ensureRegions(state);
      const baseReg = regions[Math.floor(y) * w + Math.floor(x)];
      for (let r = 0; r < rows; r++) {
        const row = units.slice(r * cols, Math.min(n, (r + 1) * cols));
        row.sort((a, b) => a.x - b.x || a.id - b.id);
        for (let i = 0; i < row.length; i++) {
          let ux = x + (i - (row.length - 1) / 2) * spacing;
          let uy = y + (r - (rows - 1) / 2) * spacing;
          const ti = Math.floor(uy) * w + Math.floor(ux);
          if (ux < 0.3 || uy < 0.3 || ux > w - 0.3 || uy > h - 0.3 || rt.block[ti] !== 0 || regions[ti] !== baseReg) {
            ux = x;
            uy = y;
          }
          give(state, row[i], { t: 'move', x: ux, y: uy, am: !!c.am }, c.q);
        }
      }
      return;
    }
    case 'attack': {
      const t = rt.byId.get(c.id);
      if (!t || t.dead) return;
      for (const u of ownUnits(state, pid, c.ids)) {
        if (UNITS[u.type].atk <= 0 || !canAttack(state, u, t)) continue;
        give(state, u, { t: 'attack', id: t.id }, c.q);
      }
      return;
    }
    case 'gather': {
      if (!num(c.tile) || c.tile < 0 || c.tile >= w * h) return;
      const tile = Math.floor(c.tile);
      const kind = state.map.resT[tile];
      if (kind === RT_NONE) return;
      const res = RT_TO_RES[kind];
      const units = ownUnits(state, pid, c.ids).filter((u) => UNITS[u.type].canGather);
      // Spread a group over the nearby tiles of the same resource so they do not all stack on one.
      const taken = new Map<number, number>();
      for (const u of units) {
        let target = findResourceNear(state, tile, res, 6, u);
        if (target < 0) continue;
        if (units.length > 1) {
          const cnt = taken.get(target) ?? 0;
          if (cnt >= 2) {
            // Look for a less crowded neighbour tile.
            const tx = target % w;
            const ty = Math.floor(target / w);
            let alt = -1;
            for (let r = 1; r <= 3 && alt < 0; r++) {
              for (let dy = -r; dy <= r && alt < 0; dy++) {
                for (let dx = -r; dx <= r; dx++) {
                  const nx = tx + dx;
                  const ny = ty + dy;
                  if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                  const ni = ny * w + nx;
                  if (state.map.resT[ni] !== kind || (taken.get(ni) ?? 0) >= 2) continue;
                  const cand = findResourceNear(state, ni, res, 0, u);
                  if (cand >= 0) { alt = cand; break; }
                }
              }
            }
            if (alt >= 0) target = alt;
          }
          taken.set(target, (taken.get(target) ?? 0) + 1);
        }
        give(state, u, { t: 'gather', tile: target, res }, c.q);
      }
      return;
    }
    case 'farm': {
      const f = ownBuilding(state, pid, c.id);
      if (!f || f.type !== 'farm') return;
      const units = ownUnits(state, pid, c.ids).filter((u) => UNITS[u.type].canGather);
      for (const u of units) give(state, u, { t: 'farm', id: f.id }, c.q);
      return;
    }
    case 'build': {
      const def = BUILDINGS[c.type];
      if (!def || def.menu < 0 || def.age > p.age) return;
      if (!num(c.tx) || !num(c.ty)) return;
      const tx = Math.floor(c.tx);
      const ty = Math.floor(c.ty);
      const builders = ownUnits(state, pid, c.ids).filter((u) => UNITS[u.type].canBuild);
      if (builders.length === 0) return;
      if (!canPlace(state, c.type, tx, ty)) return;
      if (def.limit && countBuildings(state, pid, c.type) >= def.limit) return;
      const cost = rt.stats[pid].types[c.type].cost;
      if (!canAfford(p, cost)) {
        state.events.push({ t: 'note', player: pid, msg: 'Not enough resources' });
        return;
      }
      pay(p, cost);
      const b = spawnBuilding(state, c.type, pid, tx, ty, false);
      for (const u of builders) give(state, u, { t: 'build', id: b.id }, c.q);
      return;
    }
    case 'assist': {
      const b = ownBuilding(state, pid, c.id);
      if (!b) return;
      for (const u of ownUnits(state, pid, c.ids)) {
        if (!UNITS[u.type].canBuild) continue;
        give(state, u, { t: 'build', id: b.id }, c.q);
      }
      return;
    }
    case 'stop': {
      for (const u of ownUnits(state, pid, c.ids)) {
        u.queue.length = 0;
        setOrder(state, u, null);
      }
      return;
    }
    case 'train': {
      const udef = UNITS[c.unit];
      if (!udef || udef.age > p.age || !Array.isArray(c.ids)) return;
      let best: Entity | null = null;
      for (const id of c.ids) {
        const b = ownBuilding(state, pid, id);
        if (!b || !b.built) continue;
        const trains = BUILDINGS[b.type].trains;
        if (!trains || trains.indexOf(c.unit) < 0) continue;
        if (b.q.length >= MAX_QUEUE) continue;
        if (!best || b.q.length < best.q.length) best = b;
      }
      if (!best) return;
      const cost = rt.stats[pid].types[c.unit].cost;
      if (!canAfford(p, cost)) {
        state.events.push({ t: 'note', player: pid, msg: 'Not enough resources' });
        return;
      }
      pay(p, cost);
      best.q.push({ u: c.unit, p: 0 });
      return;
    }
    case 'research': {
      const b = ownBuilding(state, pid, c.id);
      const t = TECHS[c.tech];
      if (!b || !b.built || !t) return;
      const list = BUILDINGS[b.type].techs;
      if (!list || list.indexOf(c.tech) < 0) return;
      if (p.techs[c.tech] || p.researching[c.tech] || t.age > p.age) return;
      if (t.requires) for (const r of t.requires) if (!p.techs[r]) return;
      if (b.q.length >= MAX_QUEUE) return;
      const cost = techCost(t, rt.stats[pid].mods);
      if (!canAfford(p, cost)) {
        state.events.push({ t: 'note', player: pid, msg: 'Not enough resources' });
        return;
      }
      pay(p, cost);
      p.researching[c.tech] = true;
      b.q.push({ tech: c.tech, p: 0 });
      return;
    }
    case 'cancel': {
      const b = ownBuilding(state, pid, c.id);
      if (!b || !num(c.idx)) return;
      const idx = Math.floor(c.idx);
      const item = b.q[idx];
      if (!item) return;
      b.q.splice(idx, 1);
      if (idx === 0) b.stall = false;
      if (item.u) refund(p, rt.stats[pid].types[item.u].cost);
      else if (item.tech) {
        refund(p, techCost(TECHS[item.tech], rt.stats[pid].mods));
        delete p.researching[item.tech];
      }
      return;
    }
    case 'rally': {
      if (!num(c.x) || !num(c.y) || !Array.isArray(c.ids)) return;
      for (const id of c.ids) {
        const b = ownBuilding(state, pid, id);
        if (!b || !BUILDINGS[b.type].trains) continue;
        b.rx = Math.min(w - 0.3, Math.max(0.3, c.x));
        b.ry = Math.min(h - 0.3, Math.max(0.3, c.y));
        b.rTile = num(c.tile) && c.tile >= 0 && c.tile < w * h ? Math.floor(c.tile) : -1;
        b.rId = num(c.target) ? c.target : 0;
      }
      return;
    }
    case 'delete': {
      if (!Array.isArray(c.ids)) return;
      for (const id of c.ids) {
        const e = rt.byId.get(id);
        if (!e || e.dead || e.owner !== pid || e.type === 'waystone') continue;
        if (e.k === K_BUILDING) {
          if (!e.built) refund(p, rt.stats[pid].types[e.type].cost);
          for (const item of e.q) {
            if (item.u) refund(p, rt.stats[pid].types[item.u].cost);
            else if (item.tech) refund(p, techCost(TECHS[item.tech], rt.stats[pid].mods));
          }
        }
        killEntity(state, e, 0);
      }
      checkDefeat(state, pid);
      return;
    }
    case 'resign': {
      defeatPlayer(state, pid);
      return;
    }
  }
}
