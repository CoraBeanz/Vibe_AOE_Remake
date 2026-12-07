// The simulation tick. step() is the single entry point that advances the
// game; it must stay deterministic (see docs/ARCHITECTURE.md).

import { K_BUILDING, K_UNIT } from './constants';
import { updateAI } from './ai';
import { updateBuilding } from './buildings';
import { updateProjectiles } from './combat';
import { applyCommand, Command } from './commands';
import { UNITS } from './defs';
import { PATH_BUDGET } from './move';
import { blockedAt, CELL, Entity, GameState } from './state';
import { updateUnit } from './units';

export interface PlayerCommand {
  /** Player id issuing the command. */
  p: number;
  c: Command;
}

/** Advance the game by one tick, applying this tick's player commands first. */
export function step(state: GameState, commands: PlayerCommand[]): void {
  const rt = state.rt;
  state.events.length = 0;
  state.tick++;
  rt.pathBudget = PATH_BUDGET;

  buildSpatial(state);

  for (let i = 0; i < commands.length; i++) applyCommand(state, commands[i].p, commands[i].c);
  if (state.winner === -1) updateAI(state);

  const ents = state.ents;
  const n = ents.length; // entities spawned this tick start acting next tick
  for (let i = 0; i < n; i++) {
    const e = ents[i];
    if (e.dead) continue;
    if (e.k === K_BUILDING) updateBuilding(state, e);
  }
  for (let i = 0; i < n; i++) {
    const e = ents[i];
    if (e.dead) continue;
    if (e.k === K_UNIT) {
      e.px = e.x;
      e.py = e.y;
      updateUnit(state, e);
    }
  }
  separate(state);
  updateProjectiles(state);

  if (rt.anyDead) {
    rt.anyDead = false;
    let keep = 0;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (e.dead) rt.byId.delete(e.id);
      else ents[keep++] = e;
    }
    ents.length = keep;
  }
}

/** Rebuild the spatial hash from scratch (in entity order, so it is deterministic). */
function buildSpatial(state: GameState): void {
  const rt = state.rt;
  const cells = rt.cells;
  for (let i = 0; i < cells.length; i++) if (cells[i].length > 0) cells[i].length = 0;
  const cw = rt.cw;
  const ch = rt.ch;
  for (const e of state.ents) {
    if (e.dead) continue;
    let cx = Math.floor(e.x / CELL);
    let cy = Math.floor(e.y / CELL);
    if (cx < 0) cx = 0; else if (cx >= cw) cx = cw - 1;
    if (cy < 0) cy = 0; else if (cy >= ch) cy = ch - 1;
    cells[cy * cw + cx].push(e);
  }
}

function phased(e: Entity): boolean {
  const o = e.order;
  return !!o && (o.t === 'gather' || o.t === 'farm' || o.t === 'build');
}

/**
 * Soft unit-unit collision: overlapping units push each other apart.
 * Working villagers pass through each other so woodlines never jam.
 */
function separate(state: GameState): void {
  const rt = state.rt;
  const ents = state.ents;
  const n = ents.length;
  if (rt.sepX.length < n) {
    rt.sepX = new Float64Array(n + 256);
    rt.sepY = new Float64Array(n + 256);
  }
  const sx = rt.sepX;
  const sy = rt.sepY;
  // Index of each unit in the entity array, stored temporarily on the cell lists via a Map.
  const index = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    sx[i] = 0;
    sy[i] = 0;
    if (ents[i].k === K_UNIT && !ents[i].dead) index.set(ents[i].id, i);
  }
  const cw = rt.cw;
  const ch = rt.ch;
  for (let i = 0; i < n; i++) {
    const a = ents[i];
    if (a.k !== K_UNIT || a.dead) continue;
    const ra = UNITS[a.type].radius;
    const aPh = phased(a);
    const cx = Math.min(cw - 1, Math.max(0, Math.floor(a.x / CELL)));
    const cy = Math.min(ch - 1, Math.max(0, Math.floor(a.y / CELL)));
    for (let oy = -1; oy <= 1; oy++) {
      const yy = cy + oy;
      if (yy < 0 || yy >= ch) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const xx = cx + ox;
        if (xx < 0 || xx >= cw) continue;
        const cell = rt.cells[yy * cw + xx];
        for (let j = 0; j < cell.length; j++) {
          const b = cell[j];
          if (b.id <= a.id || b.k !== K_UNIT || b.dead) continue;
          if (aPh && phased(b) && a.owner === b.owner) continue;
          const rb = UNITS[b.type].radius;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const min = ra + rb;
          const d2 = dx * dx + dy * dy;
          if (d2 >= min * min) continue;
          const bi = index.get(b.id);
          if (bi === undefined) continue;
          let d = Math.sqrt(d2);
          let nx: number;
          let ny: number;
          if (d < 1e-4) {
            // Exactly stacked: split along a direction derived from the ids.
            nx = (a.id + b.id) % 2 === 0 ? 1 : 0;
            ny = 1 - nx;
            d = 0;
          } else {
            nx = dx / d;
            ny = dy / d;
          }
          const push = (min - d) * 0.5;
          // Units mid-attack hold their ground; the other one gives way.
          const aFix = a.wind > 0;
          const bFix = b.wind > 0;
          const wa = aFix && !bFix ? 0 : bFix && !aFix ? 1 : 0.5;
          sx[i] -= nx * push * wa * 2 * 0.6;
          sy[i] -= ny * push * wa * 2 * 0.6;
          sx[bi] += nx * push * (1 - wa) * 2 * 0.6;
          sy[bi] += ny * push * (1 - wa) * 2 * 0.6;
        }
      }
    }
  }
  const w = state.map.w;
  const h = state.map.h;
  for (let i = 0; i < n; i++) {
    const px = sx[i];
    const py = sy[i];
    if (px === 0 && py === 0) continue;
    const e = ents[i];
    // Cap the shove so crowds do not explode.
    const m = Math.sqrt(px * px + py * py);
    const k = m > 0.12 ? 0.12 / m : 1;
    let nx = e.x + px * k;
    let ny = e.y + py * k;
    nx = nx < 0.3 ? 0.3 : nx > w - 0.3 ? w - 0.3 : nx;
    ny = ny < 0.3 ? 0.3 : ny > h - 0.3 ? h - 0.3 : ny;
    if (blockedAt(state, e.x, e.y)) continue; // escaping a blocked tile: let pathing handle it
    if (!blockedAt(state, nx, ny)) { e.x = nx; e.y = ny; }
    else if (!blockedAt(state, nx, e.y)) e.x = nx;
    else if (!blockedAt(state, e.x, ny)) e.y = ny;
  }
}
