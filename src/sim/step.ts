// The simulation tick. step() is the single entry point that advances the
// game; it must stay deterministic (see docs/ARCHITECTURE.md).

import { K_BUILDING, K_UNIT, WILD } from './constants';
import { updateAI } from './ai';
import { updateBuilding } from './buildings';
import { decideWinner, updateProjectiles } from './combat';
import { applyCommand, Command } from './commands';
import { UNITS } from './defs';
import { updateHeroes } from './heroes';
import { updateKeepfall } from './keepfall';
import { updateMarket } from './market';
import { PATH_BUDGET } from './move';
import { blockedAt, CELL, Entity, GameState, viewTeam } from './state';
import { updateUnit } from './units';
import { updateVictory } from './victory';
import { keepWilds, updateWilds } from './wilds';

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
  rt.defeats = 0;
  if (rt.shared.length > 0) rt.shared.length = 0;

  buildSpatial(state);
  updateMarket(state);
  // Keepfall matches only: how many of their keeps' soldiers everybody has, and the ages that kills have earned.
  updateKeepfall(state);
  // Matches with wilds only: the great beast's clock, its mending, the boon of the team that slew it.
  updateWilds(state);
  // Matches with heroes only: the return of the fallen, their mending, and this tick's auras.
  updateHeroes(state);

  // A command can come from a hostile client: whatever it contains, it must
  // never stop the tick. applyCommand validates; the try/catch is the backstop.
  if (Array.isArray(commands)) {
    for (let i = 0; i < commands.length; i++) {
      const pc = commands[i];
      if (pc === null || typeof pc !== 'object') continue;
      try {
        applyCommand(state, pc.p, pc.c);
      } catch (err) {
        rt.errors++;
        rt.lastError = `command: ${String(err)}`;
      }
    }
  }
  if (state.winner === -1) updateAI(state);

  const ents = state.ents;
  const n = ents.length; // entities spawned this tick start acting next tick
  // Remember where every unit was and how far it really moved last tick
  // (own step plus separation), before anything acts.
  for (let i = 0; i < n; i++) {
    const e = ents[i];
    if (e.k !== K_UNIT) continue;
    e.vx = e.x - e.px;
    e.vy = e.y - e.py;
    e.px = e.x;
    e.py = e.y;
  }
  for (let i = 0; i < n; i++) {
    const e = ents[i];
    if (e.dead) continue;
    if (e.k === K_BUILDING) updateBuilding(state, e);
  }
  // Units queueing for a path go first, longest wait first, so the per-tick
  // search budget is shared fairly instead of always going to the lowest ids.
  let served: Set<number> | null = null;
  let waiting: Entity[] | null = null;
  for (let i = 0; i < n; i++) {
    const e = ents[i];
    if (e.k === K_UNIT && e.pw && !e.dead) (waiting ??= []).push(e);
  }
  if (waiting) {
    waiting.sort((a, b) => a.pwT - b.pwT || a.id - b.id);
    for (let i = 0; i < waiting.length && rt.pathBudget > 0; i++) {
      const e = waiting[i];
      if (e.dead) continue;
      (served ??= new Set()).add(e.id);
      updateUnit(state, e);
    }
  }
  for (let i = 0; i < n; i++) {
    const e = ents[i];
    if (e.dead || e.k !== K_UNIT) continue;
    if (served !== null && served.has(e.id)) continue;
    updateUnit(state, e);
  }
  separate(state);
  // Matches with wilds only: no creature of the wilds is left standing outside its ring.
  keepWilds(state);
  updateProjectiles(state);

  // Everyone who fell this tick is out before the result is decided, so two
  // sides losing their last building in the same tick draw.
  if (rt.defeats > 0) decideWinner(state);
  // The other ways to win (Concord, Sundown), in matches that have them.
  if (state.winner === -1) updateVictory(state);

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

/** Sideways share of the push between two units walking into each other head-on. */
const SIDESTEP = 0.12;

function phased(e: Entity): boolean {
  const o = e.order;
  return !!o && (o.t === 'gather' || o.t === 'farm' || o.t === 'build');
}

/**
 * Soft unit-unit collision: overlapping units push each other apart.
 * Working villagers pass through each other so woodlines never jam, and
 * through idle units of their own player.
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
          if (a.owner === b.owner) {
            // Workers pass through each other, and through their own side's
            // units standing idle (an army parked in front of a drop site
            // must not shut the economy down).
            const bPh = phased(b);
            if (aPh ? bPh || b.order === null : bPh && a.order === null) continue;
          }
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
          // (A creature of the wilds gives way to nobody: it cannot be shoved off its place or hemmed in.)
          const aWild = a.owner === WILD;
          const wa = aWild !== (b.owner === WILD) ? (aWild ? 0 : 1) : aFix && !bFix ? 0 : bFix && !aFix ? 1 : 0.5;
          sx[i] -= nx * push * wa * 2 * 0.6;
          sy[i] -= ny * push * wa * 2 * 0.6;
          sx[bi] += nx * push * (1 - wa) * 2 * 0.6;
          sy[bi] += ny * push * (1 - wa) * 2 * 0.6;
          // Two walkers meeting head-on would push straight back at each other
          // and stall (for good in a narrow passage): each also steps to its
          // own right, so they slide past.
          if (a.path !== null && b.path !== null && !aFix && !bFix && a.dx * b.dx + a.dy * b.dy < -0.5) {
            const side = push * SIDESTEP;
            sx[i] -= a.dy * side;
            sy[i] += a.dx * side;
            sx[bi] -= b.dy * side;
            sy[bi] += b.dx * side;
          }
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
    const tv = viewTeam(state, e.owner); // a unit may be shoved onto its own team's gate, never onto anyone else's
    if (blockedAt(state, e.x, e.y, tv)) continue; // escaping a blocked tile: let pathing handle it
    if (!blockedAt(state, nx, ny, tv)) { e.x = nx; e.y = ny; }
    else if (!blockedAt(state, nx, e.y, tv)) e.x = nx;
    else if (!blockedAt(state, e.x, ny, tv)) e.y = ny;
  }
}
