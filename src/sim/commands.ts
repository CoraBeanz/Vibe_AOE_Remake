// Player commands. Commands are the ONLY way anything outside the
// simulation (a human's mouse, the network, a bot) changes game state.
// They are small JSON objects, validated here before being applied.

import { LEVELS } from './ai';
import { heroRelease } from './ai_heroes';
import { K_BUILDING, K_UNIT, MAX_QUEUE, RES_NAMES, RT_NONE, RT_TO_RES } from './constants';
import { followRally } from './buildings';
import { killEntity, checkDefeat, defeatPlayer, canAttack, canWalkTo } from './combat';
import { BUILDINGS, canShelter, MARKET_MAX_LOTS, techCost, TECHS, TRIBUTE_MAX, TRIBUTE_STEP, UNITS } from './defs';
import { techPrice } from './spies';
import { dist } from './dmath';
import { raiseKeep, setMuster } from './keepfall';
import { builtMarket, isTradable, trade, tribute } from './market';
import {
  blockFor, canAfford, canPlace, countBuildings, ensureRegions, Entity, GameState, nearestFreeTile, Order, pay, refund,
  spawnBuilding, STANCE_AGGRESSIVE, STANCE_DEFENSIVE, STANCE_HOLD, viewTeam, worksProof,
} from './state';
import { leaveShelter, shelterRoom } from './shelter';
import { backToWork, findResourceNear, isMilitary, isWalkBack, setOrder } from './units';

export type Command =
  /** Move (am = attack-move). q = append to the unit's order queue (shift-click). */
  | { t: 'move'; ids: number[]; x: number; y: number; am?: boolean; q?: boolean }
  | { t: 'attack'; ids: number[]; id: number; q?: boolean }
  | { t: 'gather'; ids: number[]; tile: number; q?: boolean }
  | { t: 'farm'; ids: number[]; id: number; q?: boolean }
  /** Place a new foundation and send the builders to it. */
  | { t: 'build'; ids: number[]; type: string; tx: number; ty: number; q?: boolean }
  /**
   * Lay a line of palisade or stone wall from tile (x0,y0) to tile (x1,y1):
   * one foundation on every tile of the line that can take one (trees, water
   * and buildings in the way are left as part of the barrier), WALL_MAX tiles
   * at most, paid for one by one while the player can afford them. The units
   * build them along the line.
   */
  | { t: 'wall'; ids: number[]; type: string; x0: number; y0: number; x1: number; y1: number; q?: boolean }
  /** Help construct or repair an existing building. */
  | { t: 'assist'; ids: number[]; id: number; q?: boolean }
  | { t: 'stop'; ids: number[] }
  /**
   * Shelter: the units (villagers and soldiers on foot: canShelter()) walk to the player's own building `id`
   * and go inside, while it has room (shelter.ts). A villager that leaves its work for it remembers the work
   * and goes back to it when it comes out.
   */
  | { t: 'garrison'; ids: number[]; id: number; q?: boolean }
  /**
   * Whoever shelters in the listed buildings comes out; with `unit`, only the unit of that id. A villager
   * goes back to the work it left, or, with none, where the building's rally point sends it.
   */
  | { t: 'eject'; ids: number[]; unit?: number }
  /**
   * Patrol: each unit attack-moves to and fro between where it stands when
   * the order begins and (x,y), until it is given another order.
   */
  | { t: 'patrol'; ids: number[]; x: number; y: number; q?: boolean }
  /** Set the stance of military units: s is STANCE_AGGRESSIVE (0), STANCE_DEFENSIVE (1) or STANCE_HOLD (2). */
  | { t: 'stance'; ids: number[]; s: number }
  /** Train a unit at whichever of the listed buildings has the shortest queue. */
  | { t: 'train'; ids: number[]; unit: string }
  | { t: 'research'; id: number; tech: string }
  /** Cancel queue item idx of a building (refunds it). */
  | { t: 'cancel'; id: number; idx: number }
  | { t: 'rally'; ids: number[]; x: number; y: number; tile?: number; target?: number }
  /**
   * Market: sell (or, with `buy`, buy) `n` lots of food, wood or stone at the
   * player's built market `id`, one lot at a time at the price of the moment
   * (n: 1 to MARKET_MAX_LOTS, 1 when left out). Stops at the first lot the
   * player cannot cover.
   */
  | { t: 'trade'; id: number; res: number; buy: boolean; n?: number }
  /**
   * Send `amount` (TRIBUTE_STEP to TRIBUTE_MAX, in whole steps) of resource
   * `res` to the living ally `to`. Needs a built market; the ally receives it
   * less the fee.
   */
  | { t: 'tribute'; to: number; res: number; amount: number }
  /** Keepfall: the listed keeps muster `unit` from now on (a soldier the player's age allows). */
  | { t: 'muster'; ids: number[]; unit: string }
  /** Keepfall: found a keep on tile (tx,ty), paid from the spoils of razed keeps. It builds itself. */
  | { t: 'raise'; tx: number; ty: number }
  /** Delete own units/buildings (an untouched foundation is refunded in full, a started one for its unbuilt share). */
  | { t: 'delete'; ids: number[] }
  | { t: 'resign' }
  /**
   * A regent takes over this seat as a bot of `level` (1 to 4), or hands it
   * back to its player (`level` 0). Only the server issues it, when a
   * player's connection drops and when they return; validateCommand() in
   * src/net/protocol.ts refuses it from a client.
   */
  | { t: 'regent'; level: number };

/** Longest id list a command may carry; anything beyond it is ignored. */
export const MAX_IDS = 512;

/** Most tiles one `wall` command covers; a longer line is cut off there. */
export const WALL_MAX = 64;

/**
 * The tiles of a wall line from (x0,y0) to (x1,y1), WALL_MAX at most, as a
 * flat [x, y, ...] list. Each tile shares an edge with the one before it (a
 * diagonal becomes a staircase), because units cannot cross between two
 * blocked tiles that only touch at a corner but can be shoved through there.
 * The interface previews a line with the same function.
 */
export function wallLine(x0: number, y0: number, x1: number, y1: number): number[] {
  const out = [x0, y0];
  const dx = x1 > x0 ? x1 - x0 : x0 - x1;
  const dy = y1 > y0 ? y1 - y0 : y0 - y1;
  const sx = x1 > x0 ? 1 : -1;
  const sy = y1 > y0 ? 1 : -1;
  let x = x0;
  let y = y0;
  let ix = 0;
  let iy = 0;
  while ((ix < dx || iy < dy) && out.length < WALL_MAX * 2) {
    // Step along whichever axis keeps the staircase closest to the straight line.
    if ((1 + 2 * ix) * dy < (1 + 2 * iy) * dx) { x += sx; ix++; } else { y += sy; iy++; }
    out.push(x, y);
  }
  return out;
}

/** The usable entries of a client-supplied id list: numbers only, no repeats, at most MAX_IDS. */
function cleanIds(ids: unknown): number[] {
  const out: number[] = [];
  if (!Array.isArray(ids)) return out;
  const n = Math.min(ids.length, MAX_IDS);
  const seen = new Set<number>();
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    if (typeof id !== 'number' || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function ownUnits(state: GameState, pid: number, ids: unknown): Entity[] {
  const out: Entity[] = [];
  for (const id of cleanIds(ids)) {
    const e = state.rt.byId.get(id);
    if (e && !e.dead && e.owner === pid && e.k === K_UNIT) out.push(e);
  }
  return out;
}

function ownBuilding(state: GameState, pid: number, id: number): Entity | null {
  const e = state.rt.byId.get(id);
  return e && !e.dead && e.owner === pid && e.k === K_BUILDING ? e : null;
}

/** The finished wall or palisade segment (not a gate) of player `pid` on tile (tx,ty), or null. */
function wallSegmentAt(state: GameState, pid: number, tx: number, ty: number): Entity | null {
  const { w, h } = state.map;
  if (Math.floor(tx) !== tx || Math.floor(ty) !== ty || tx < 0 || ty < 0 || tx >= w || ty >= h) return null;
  const id = state.rt.bgrid[ty * w + tx];
  const e = id ? state.rt.byId.get(id) : undefined;
  if (!e || e.dead || e.owner !== pid || !e.built) return null;
  const def = BUILDINGS[e.type];
  return def.wall && !def.gate ? e : null;
}

/**
 * Whether a building of this type makes soldiers (it trains them, or musters them in Keepfall), and so can
 * hold the stance they step out with.
 */
export function makesSoldiers(type: string): boolean {
  const def = BUILDINGS[type];
  if (!def) return false;
  if (def.muster) return true;
  for (const u of def.trains ?? []) if (isMilitary(UNITS[u])) return true;
  return false;
}

/** The most points a patrol route has, counting the one it begins at. */
export const PATROL_POINTS = 12;
/** A queued patrol point this close to where the route of one of the units began ends the route as a round. */
export const PATROL_ROUND = 3;

type PatrolOrder = Extract<Order, { t: 'patrol' }>;

/** The order that a queued one would come after: the last of the unit's queue, or the one it is at. */
function lastOrder(e: Entity): Order | null {
  return e.queue.length > 0 ? e.queue[e.queue.length - 1] : e.order;
}

/** Put `o` in the place of the unit's last order (see lastOrder()): what the unit is doing this tick goes on as it was. */
function setLastOrder(e: Entity, o: Order): void {
  if (e.queue.length > 0) e.queue[e.queue.length - 1] = o;
  else e.order = o;
}

/** The points of a patrol route so far, counting where it begins (or will begin). */
function patrolPoints(o: PatrolOrder): number {
  const have = o.pts ? o.pts.length >> 1 : 0;
  return o.bx >= 0 ? Math.max(2, have) : 2 + have;
}

/**
 * Where the route of the unit's last order, a patrol, begins or will begin: its first point once it has begun;
 * before that, where the unit stands if the patrol is what it is about to do, or where the move ends that it
 * waits behind. Null where that cannot be said yet (it waits behind an order of another kind).
 */
function patrolStart(e: Entity, o: PatrolOrder): { x: number; y: number } | null {
  if (o.bx >= 0) return o.pts ? { x: o.pts[0], y: o.pts[1] } : { x: o.bx, y: o.by };
  if (e.order === o) return { x: e.x, y: e.y };
  const before = e.queue.length > 1 ? e.queue[e.queue.length - 2] : e.order;
  return before && before.t === 'move' ? { x: before.x, y: before.y } : null;
}

/** One more point at the end of a patrol route. A round that gets one is a route with two ends again. */
function addPatrolPoint(e: Entity, o: PatrolOrder, x: number, y: number): void {
  if (patrolPoints(o) >= PATROL_POINTS) return;
  const began = o.bx >= 0;
  const pts = o.pts ? o.pts.slice() : began ? [o.bx, o.by, o.x, o.y] : [];
  pts.push(x, y);
  if (!began) { setLastOrder(e, { t: 'patrol', x: o.x, y: o.y, bx: -1, by: -1, pts }); return; }
  // (A unit on a round is on its way to the point after the one it left, which is the way out along the route.)
  setLastOrder(e, { t: 'patrol', x: o.x, y: o.y, bx: o.bx, by: o.by, pts, i: o.pts ? o.i ?? 1 : 1, d: o.d === 0 ? 1 : o.d ?? 1 });
}

/**
 * A queued patrol point where the route began: the units go round and round from here on, each from the last
 * point of its route on to its own first. Only for a group that is all on patrol along three points or more,
 * and only if the point is near where one of them began.
 */
function closePatrolRound(units: Entity[], x: number, y: number): boolean {
  let near = false;
  for (const u of units) {
    const o = lastOrder(u);
    if (!o || o.t !== 'patrol' || patrolPoints(o) < 3) return false;
    const at = patrolStart(u, o);
    if (!at) return false;
    if (dist(at.x, at.y, x, y) < PATROL_ROUND) near = true;
  }
  if (!near) return false;
  for (const u of units) setLastOrder(u, { ...(lastOrder(u) as PatrolOrder), d: 0 });
  return true;
}

function give(state: GameState, e: Entity, o: Order, queue: boolean | undefined): void {
  if (queue && (e.order || e.queue.length > 0)) {
    // A patrol never ends, so a point queued behind one would never come: it is one more point of that route.
    const last = lastOrder(e);
    if (o.t === 'patrol' && last && last.t === 'patrol') { addPatrolPoint(e, last, o.x, o.y); return; }
    if (e.queue.length < 16) e.queue.push(o);
  } else {
    e.queue.length = 0;
    setOrder(state, e, o);
    // The unit is under the player's orders now: a defensive one takes a new guard point where they end.
    e.gx = -1;
  }
}

function num(v: unknown): v is number {
  return typeof v === 'number' && v === v && v !== Infinity && v !== -Infinity;
}

/** How many rings of spare slots are tried around a formation for units whose slot is unusable. */
const SPARE_RINGS = 8;

/**
 * Send a group to (x,y) in a box formation. Units keep their relative
 * arrangement (rows by y, then by x) so they do not cross paths. A target on
 * a tree, a building or an unreachable pocket is moved to the nearest free
 * tile the group can reach, and slots that fall on blocked ground are
 * replaced by free slots around the box, so the group never collapses onto
 * one point. With `patrol`, each unit patrols between where it stands and
 * its slot instead of just going there.
 */
function formationMove(
  state: GameState, units: Entity[], x: number, y: number, am: boolean, queue: boolean | undefined, patrol = false,
): void {
  const order = (ux: number, uy: number): Order =>
    patrol ? { t: 'patrol', x: ux, y: uy, bx: -1, by: -1 } : { t: 'move', x: ux, y: uy, am };
  const rt = state.rt;
  const { w, h } = state.map;
  const n = units.length;
  // On the grid of the units' own team: its gates are open to them.
  const tv = viewTeam(state, units[0].owner);
  const block = blockFor(state, tv);
  const regions = ensureRegions(state, tv);

  // The region most of the group stands in decides which side of an obstacle the formation forms on.
  const counts = new Map<number, number>();
  for (const u of units) {
    const r = regions[Math.floor(u.y) * w + Math.floor(u.x)];
    if (r > 0) counts.set(r, (counts.get(r) ?? 0) + 1);
  }
  let groupReg = 0;
  let groupN = 0;
  for (const [r, cnt] of counts) {
    if (cnt > groupN || (cnt === groupN && r < groupReg)) { groupReg = r; groupN = cnt; }
  }

  // An attack-move or a patrol to a place that walls shut the group out of keeps the place itself as its
  // goal: units that cannot get there take on the wall in their way and go on when it is down (acquire()
  // in units.ts). A formation outside the wall would have nowhere further to go.
  if ((am || patrol) && rt.walls > 0 && groupReg > 0) {
    let lead: Entity | null = null;
    for (const u of units) {
      if (regions[Math.floor(u.y) * w + Math.floor(u.x)] === groupReg && (lead === null || u.id < lead.id)) lead = u;
    }
    if (lead && !canWalkTo(state, lead, x, y)) {
      for (const u of units) give(state, u, order(x, y), queue);
      return;
    }
  }

  // The tile the formation is centred on: the target, or the nearest free tile the group can reach.
  let anchor = Math.floor(y) * w + Math.floor(x);
  if (block[anchor] !== 0 || (groupReg > 0 && regions[anchor] !== groupReg)) {
    let alt = nearestFreeTile(state, Math.floor(x), Math.floor(y), 40, groupReg, tv);
    if (alt < 0 && groupReg > 0 && block[anchor] !== 0) alt = nearestFreeTile(state, Math.floor(x), Math.floor(y), 40, 0, tv);
    if (alt >= 0) {
      anchor = alt;
      x = (alt % w) + 0.5;
      y = Math.floor(alt / w) + 0.5;
    }
  }
  const baseReg = block[anchor] === 0 ? regions[anchor] : -1;
  const usable = (ux: number, uy: number): boolean => {
    if (ux < 0.3 || uy < 0.3 || ux > w - 0.3 || uy > h - 0.3) return false;
    const ti = Math.floor(uy) * w + Math.floor(ux);
    return block[ti] === 0 && regions[ti] === baseReg;
  };

  let rad = 0;
  for (const u of units) rad = Math.max(rad, UNITS[u.type].radius);
  const spacing = rad * 2 + 0.22;
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  // The box is laid out from its front: the row nearest the place the group is going to is filled first,
  // with the units that are nearest to it already, and the row that may be short is the one at the back.
  // So a group that comes from the south lines up as one that comes from the north does, turned by half a
  // circle. (The box used to be filled from the top, for everybody: of two equal groups sent at each other
  // the northern one then had its short row in front and the southern one behind. Of two groups of five,
  // the size a Keepfall bot sends out, the northern one won two fights in three. See "The outriders" in
  // docs/BALANCE.md.)
  let gx = 0;
  let gy = 0;
  for (const u of units) { gx += u.x; gy += u.y; }
  // `turn` is 1 for a group that is going up the map (or, level with its goal, to the left) and -1 for one
  // going down (or to the right): the two halves of the compass, each the other turned round. (Level: to
  // within what the sum of the units' places rounds off, so that two groups on one line are told apart by
  // the way they go and not by the last bit of a sum.)
  const fy = y * n - gy;
  const turn = (Math.abs(fy) < 1e-6 * n ? x * n - gx > 0 : fy > 0) ? -1 : 1;
  units.sort((a, b) => turn * (a.y - b.y) || turn * (a.x - b.x) || a.id - b.id);
  const spill: Entity[] = [];
  for (let r = 0; r < rows; r++) {
    const row = units.slice(r * cols, Math.min(n, (r + 1) * cols));
    row.sort((a, b) => turn * (a.x - b.x) || a.id - b.id);
    for (let i = 0; i < row.length; i++) {
      const ux = x + turn * (i - (row.length - 1) / 2) * spacing;
      const uy = y + turn * (r - (rows - 1) / 2) * spacing;
      if (usable(ux, uy)) give(state, row[i], order(ux, uy), queue);
      else spill.push(row[i]);
    }
  }
  if (spill.length === 0) return;

  // Spare slots: rings around the box, nearest to the target first (and, of two as near, the one further
  // to the front of the box, so that this too is the same for a group from either side).
  for (let k = 1; k <= SPARE_RINGS && spill.length > 0; k++) {
    const ring: { x: number; y: number; d: number }[] = [];
    for (let gr = -k; gr <= rows - 1 + k; gr++) {
      const edgeRow = gr === -k || gr === rows - 1 + k;
      for (let gi = -k; gi <= cols - 1 + k; gi += edgeRow ? 1 : cols - 1 + 2 * k) {
        // (How far a slot is from the target is reckoned from its place in the box, not from the two places on
        // the map: two slots that are as far are then exactly as far, wherever on the map the box lies.)
        const ox = (gi - (cols - 1) / 2) * spacing;
        const oy = (gr - (rows - 1) / 2) * spacing;
        const ux = x + turn * ox;
        const uy = y + turn * oy;
        if (usable(ux, uy)) ring.push({ x: ux, y: uy, d: ox * ox + oy * oy });
      }
    }
    ring.sort((a, b) => a.d - b.d || turn * (a.y - b.y) || turn * (a.x - b.x));
    for (const slot of ring) {
      if (spill.length === 0) break;
      // The waiting unit closest to this slot takes it.
      let bi = 0;
      let bd = 1e18;
      for (let i = 0; i < spill.length; i++) {
        const u = spill[i];
        const d = (u.x - slot.x) * (u.x - slot.x) + (u.y - slot.y) * (u.y - slot.y);
        if (d < bd || (d === bd && u.id < spill[bi].id)) { bd = d; bi = i; }
      }
      give(state, spill[bi], order(slot.x, slot.y), queue);
      spill.splice(bi, 1);
    }
  }
  // Nowhere to stand nearby: head for the target itself and stop as close as possible.
  for (const u of spill) give(state, u, order(x, y), queue);
}

/**
 * The `regent` command: a bot of `level` takes over a seat a person plays,
 * or (`level` 0) gives a seat it holds back. A regent starts with an empty
 * memory, like a bot at the start of a match, and is cleared again on the way
 * out so no bot memory lingers on a person's seat. A real bot's seat and a
 * defeated player are never touched. The hand-back is allowed after the
 * match is decided as well, so that a player who returns in its last seconds
 * is shown as playing their own seat; a takeover then is pointless and refused.
 */
function setRegent(state: GameState, pid: number, level: unknown): void {
  const p = state.players[pid];
  if (!p || p.defeated) return;
  if (typeof level !== 'number' || Math.floor(level) !== level) return;
  if (level === 0) {
    if (!p.regent) return;
    // (In a match with heroes: a hero that the regent has taken out of a fight stands its ground on the
    // regent's word. Its player finds it with the stance it had before: ai_heroes.ts.)
    heroRelease(p, (c) => applyCommand(state, pid, c));
    p.ai = 0;
    p.regent = false;
  } else {
    if (p.ai !== 0 || p.regent || state.winner !== -1) return;
    if (level < 1 || level >= LEVELS.length || !LEVELS[level]) return;
    p.ai = level;
    p.regent = true;
  }
  p.aiState = null;
  state.events.push({ t: 'regent', player: pid, on: p.regent });
}

/** Apply one command for player `pid`. Invalid commands are ignored. */
export function applyCommand(state: GameState, pid: number, c: Command): void {
  if (c === null || typeof c !== 'object') return;
  if (typeof pid !== 'number' || Math.floor(pid) !== pid || pid < 0 || pid >= state.players.length) return;
  const p = state.players[pid];
  if (c.t === 'regent') {
    setRegent(state, pid, c.level);
    return;
  }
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
      if (n === 1) give(state, units[0], { t: 'move', x, y, am: !!c.am }, c.q);
      else formationMove(state, units, x, y, !!c.am, c.q);
      return;
    }
    case 'attack': {
      const t = num(c.id) ? rt.byId.get(c.id) : undefined;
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
      const f = num(c.id) ? ownBuilding(state, pid, c.id) : null;
      if (!f || f.type !== 'farm') return;
      const units = ownUnits(state, pid, c.ids).filter((u) => UNITS[u.type].canGather);
      for (const u of units) give(state, u, { t: 'farm', id: f.id }, c.q);
      return;
    }
    case 'build': {
      // Own-property lookup only: 'constructor', '__proto__' and friends are not buildings.
      if (typeof c.type !== 'string' || !Object.hasOwn(BUILDINGS, c.type)) return;
      const def = BUILDINGS[c.type];
      if (!def || def.menu < 0 || def.age > p.age) return;
      if (!num(c.tx) || !num(c.ty)) return;
      const tx = Math.floor(c.tx);
      const ty = Math.floor(c.ty);
      const builders = ownUnits(state, pid, c.ids).filter((u) => UNITS[u.type].canBuild);
      if (builders.length === 0) return;
      // A gate may go where a finished wall or palisade segment of the player's own stands: it takes its place.
      const old = def.gate ? wallSegmentAt(state, pid, tx, ty) : null;
      if (!old && !canPlace(state, c.type, tx, ty)) return;
      if (def.limit && countBuildings(state, pid, c.type) >= def.limit) return;
      const cost = rt.stats[pid].types[c.type].cost;
      if (!canAfford(p, cost)) {
        state.events.push({ t: 'note', player: pid, msg: 'Not enough resources' });
        return;
      }
      pay(p, cost);
      if (old) killEntity(state, old, 0);
      const b = spawnBuilding(state, c.type, pid, tx, ty, false);
      for (const u of builders) give(state, u, { t: 'build', id: b.id }, c.q);
      return;
    }
    case 'wall': {
      if (typeof c.type !== 'string' || !Object.hasOwn(BUILDINGS, c.type)) return;
      const def = BUILDINGS[c.type];
      // Only segments that are laid as a line: a gate is placed one at a time with `build`.
      if (!def || !def.wall || def.gate || def.menu < 0 || def.age > p.age) return;
      if (!num(c.x0) || !num(c.y0) || !num(c.x1) || !num(c.y1)) return;
      const x0 = Math.floor(c.x0);
      const y0 = Math.floor(c.y0);
      const x1 = Math.floor(c.x1);
      const y1 = Math.floor(c.y1);
      if (x0 < 0 || y0 < 0 || x1 < 0 || y1 < 0 || x0 >= w || y0 >= h || x1 >= w || y1 >= h) return;
      const builders = ownUnits(state, pid, c.ids).filter((u) => UNITS[u.type].canBuild);
      if (builders.length === 0) return;
      const cost = rt.stats[pid].types[c.type].cost;
      const line = wallLine(x0, y0, x1, y1);
      const laid: number[] = [];
      for (let i = 0; i < line.length; i += 2) {
        if (!canPlace(state, c.type, line[i], line[i + 1])) continue;
        if (!canAfford(p, cost)) {
          state.events.push({ t: 'note', player: pid, msg: 'Not enough resources' });
          break;
        }
        pay(p, cost);
        laid.push(spawnBuilding(state, c.type, pid, line[i], line[i + 1], false).id);
      }
      const n = laid.length;
      if (n === 0) return;
      // Each builder starts at its own stretch of the line and works along it. What does not fit in
      // an order queue is picked up afterwards, segment by segment (autoTaskAfterBuild in units.ts).
      builders.sort((a, b) => a.id - b.id);
      for (let j = 0; j < builders.length; j++) {
        const from = Math.floor((j * n) / builders.length);
        for (let m = 0; m < n; m++) give(state, builders[j], { t: 'build', id: laid[(from + m) % n] }, m === 0 ? c.q : true);
      }
      return;
    }
    case 'assist': {
      const b = num(c.id) ? ownBuilding(state, pid, c.id) : null;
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
        u.gx = -1;
        // A villager told to stop has no work to go back to (backToWork() in units.ts).
        u.job = null;
      }
      return;
    }
    case 'garrison': {
      const b = num(c.id) ? ownBuilding(state, pid, c.id) : null;
      if (!b) return;
      const room = shelterRoom(b);
      if (room <= 0) return;
      const units = ownUnits(state, pid, c.ids).filter((u) => canShelter(UNITS[u.type]));
      if (units.length === 0) return;
      if (b.gar.length >= room && !c.q) {
        state.events.push({ t: 'note', player: pid, msg: `The ${rt.stats[pid].types[b.type].name} is full` });
        return;
      }
      for (const u of units) {
        // A villager called away from its work goes back to it when it comes out, or at once if there turns
        // out to be no room: the work waits in its queue, behind the order to go in. (One that is already on
        // its way to shelter keeps what it has waiting.)
        const o = u.order;
        const work = c.q || !UNITS[u.type].canGather || !o ? null
          : o.t === 'garrison' ? u.queue.slice()
            : o.t === 'gather' || o.t === 'farm' || o.t === 'build' ? [o, ...u.queue].slice(0, 16) : null;
        give(state, u, { t: 'garrison', id: b.id }, c.q);
        if (work) for (const w of work) u.queue.push(w);
      }
      return;
    }
    case 'eject': {
      const only = c.unit === undefined ? 0 : c.unit;
      if (!num(only) || only < 0) return;
      for (const id of cleanIds(c.ids)) {
        const b = ownBuilding(state, pid, id);
        if (!b || b.gar.length === 0) continue;
        const out = leaveShelter(state, b, only, true);
        if (out.length === 0 && (only === 0 || b.gar.some((u) => u.id === only))) {
          state.events.push({ t: 'note', player: pid, msg: 'No room to come out: everything around is built up' });
        }
        // A villager with nothing waiting for it goes back to the work it did last, if it is a person's and has
        // any (backToWork() in units.ts); one with none does what a new villager does: the rally point decides.
        for (const u of out) {
          if (u.queue.length > 0 || !UNITS[u.type].canGather || backToWork(state, u)) continue;
          if (b.rx >= 0) followRally(state, b, u);
        }
      }
      return;
    }
    case 'patrol': {
      if (!num(c.x) || !num(c.y)) return;
      // A patrol never ends by itself, and villagers have work to go back to.
      const units = ownUnits(state, pid, c.ids).filter((u) => !UNITS[u.type].canGather);
      if (units.length === 0) return;
      const x = Math.min(w - 0.3, Math.max(0.3, c.x));
      const y = Math.min(h - 0.3, Math.max(0.3, c.y));
      // A queued point where the route began makes a round of it; anywhere else it is one more point (give()).
      if (c.q && closePatrolRound(units, x, y)) return;
      // Always through the formation code, also for one unit: it moves a target on blocked ground to somewhere reachable.
      formationMove(state, units, x, y, true, c.q, true);
      return;
    }
    case 'stance': {
      if (c.s !== STANCE_AGGRESSIVE && c.s !== STANCE_DEFENSIVE && c.s !== STANCE_HOLD) return;
      for (const u of ownUnits(state, pid, c.ids)) {
        if (!isMilitary(UNITS[u.type]) || u.stance === c.s) continue;
        // What the unit was doing on its own under the old stance ends here: a walk back to its guard
        // point is called off at once, and a chase is cut short by the new stance on the unit's next
        // tick. The orders of the player go on as they were.
        if (u.gx >= 0) {
          if (u.queue.length > 0 && isWalkBack(u, u.queue[0])) u.queue.shift();
          if (u.order && isWalkBack(u, u.order)) setOrder(state, u, null);
        }
        u.stance = c.s;
        u.gx = -1;
      }
      // A building that makes soldiers keeps the stance for them: they step out with it (spawnAtBuilding()).
      for (const id of cleanIds(c.ids)) {
        const b = ownBuilding(state, pid, id);
        if (b && makesSoldiers(b.type)) b.stance = c.s;
      }
      return;
    }
    case 'train': {
      if (typeof c.unit !== 'string' || !Object.hasOwn(UNITS, c.unit)) return;
      const udef = UNITS[c.unit];
      if (!udef || udef.age > p.age) return;
      let best: Entity | null = null;
      for (const id of cleanIds(c.ids)) {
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
      if (typeof c.tech !== 'string' || !Object.hasOwn(TECHS, c.tech) || !num(c.id)) return;
      const b = ownBuilding(state, pid, c.id);
      const t = TECHS[c.tech];
      if (!b || !b.built || !t) return;
      const list = BUILDINGS[b.type].techs;
      if (!list || list.indexOf(c.tech) < 0) return;
      if (p.techs[c.tech] || p.researching[c.tech] || t.age > p.age) return;
      // (A technology of Keepfall is on the Forge's list too, and is nobody's to research in the standard game.)
      if (t.keepfall && state.config.mode !== 'keepfall') return;
      if (t.requires) for (const r of t.requires) if (!p.techs[r]) return;
      if (b.q.length >= MAX_QUEUE) return;
      // (The price of a technology can follow the match: Spies, spies.ts.)
      const cost = techPrice(state, pid, t);
      if (!canAfford(p, cost)) {
        state.events.push({ t: 'note', player: pid, msg: 'Not enough resources' });
        return;
      }
      pay(p, cost);
      p.researching[c.tech] = true;
      // Such a price is remembered with the order, so that a cancel gives back what was paid.
      if (t.perVillager) b.q.push({ tech: c.tech, p: 0, paid: cost });
      else b.q.push({ tech: c.tech, p: 0 });
      return;
    }
    case 'cancel': {
      if (!num(c.id) || !num(c.idx)) return;
      const b = ownBuilding(state, pid, c.id);
      if (!b) return;
      // What a keep musters cost nothing and is not a queue to cancel from (the `muster` command changes it).
      if (BUILDINGS[b.type].muster) return;
      const idx = Math.floor(c.idx);
      const item = b.q[idx];
      if (!item) return;
      b.q.splice(idx, 1);
      if (idx === 0) b.stall = false;
      if (item.u) refund(p, rt.stats[pid].types[item.u].cost);
      else if (item.tech) {
        refund(p, item.paid ?? techCost(TECHS[item.tech], rt.stats[pid].mods));
        delete p.researching[item.tech];
      }
      return;
    }
    case 'rally': {
      if (!num(c.x) || !num(c.y)) return;
      // A rally target must be one of the player's own living entities (a farm to work, a foundation to build).
      let target = 0;
      if (num(c.target)) {
        const te = rt.byId.get(c.target);
        if (te && !te.dead && te.owner === pid) target = te.id;
      }
      for (const id of cleanIds(c.ids)) {
        const b = ownBuilding(state, pid, id);
        // Anything that turns out units takes one: a building that trains, and a keep that musters (Keepfall).
        if (!b || !(BUILDINGS[b.type].trains || BUILDINGS[b.type].muster)) continue;
        b.rx = Math.min(w - 0.3, Math.max(0.3, c.x));
        b.ry = Math.min(h - 0.3, Math.max(0.3, c.y));
        b.rTile = num(c.tile) && c.tile >= 0 && c.tile < w * h ? Math.floor(c.tile) : -1;
        b.rId = target;
        // What the tile holds now is what villagers are sent for, also when it has been used up (spawnAtBuilding()).
        const held = b.rTile >= 0 ? state.map.resT[b.rTile] : RT_NONE;
        b.rRes = held !== RT_NONE ? RT_TO_RES[held] : -1;
      }
      return;
    }
    case 'trade': {
      if (!num(c.id) || !isTradable(c.res)) return;
      const b = ownBuilding(state, pid, c.id);
      if (!b || !b.built || b.type !== 'market') return;
      const n = c.n === undefined ? 1 : c.n;
      if (!num(n) || Math.floor(n) !== n || n < 1 || n > MARKET_MAX_LOTS) return;
      const buy = c.buy === true;
      if (trade(state, pid, c.res, buy, n) === 0) {
        state.events.push({ t: 'note', player: pid, msg: buy ? 'Not enough gold' : `Not enough ${RES_NAMES[c.res].toLowerCase()}` });
      }
      return;
    }
    case 'tribute': {
      if (!num(c.to) || Math.floor(c.to) !== c.to || c.to < 0 || c.to >= state.players.length || c.to === pid) return;
      if (!num(c.res) || Math.floor(c.res) !== c.res || c.res < 0 || c.res >= p.res.length) return;
      if (!num(c.amount) || c.amount < TRIBUTE_STEP || c.amount > TRIBUTE_MAX || c.amount % TRIBUTE_STEP !== 0) return;
      // Only to an ally who is still in the game.
      if (state.players[c.to].defeated || rt.teams[c.to] !== rt.teams[pid]) return;
      if (!builtMarket(state, pid)) {
        state.events.push({ t: 'note', player: pid, msg: 'Tribute needs a Market' });
        return;
      }
      if (tribute(state, pid, c.to, c.res, c.amount) === 0) {
        state.events.push({ t: 'note', player: pid, msg: `Not enough ${RES_NAMES[c.res].toLowerCase()}` });
      }
      return;
    }
    case 'muster': {
      if (typeof c.unit !== 'string' || !Object.hasOwn(UNITS, c.unit)) return;
      setMuster(state, pid, cleanIds(c.ids), c.unit);
      return;
    }
    case 'raise': {
      if (!num(c.tx) || !num(c.ty)) return;
      raiseKeep(state, pid, Math.floor(c.tx), Math.floor(c.ty));
      return;
    }
    case 'delete': {
      for (const id of cleanIds(c.ids)) {
        const e = rt.byId.get(id);
        if (!e || e.dead || e.owner !== pid || e.type === 'waystone') continue;
        // (Keepfall: nobody builds there, so a Forge or a Guildhall pulled down by a slip of the hand would be gone for good.)
        if (worksProof(state, e)) continue;
        // (A hero cannot be done away with: whoever has it at their mercy is owed the experience.)
        if (e.k === K_UNIT && UNITS[e.type].hero) continue;
        if (e.k === K_BUILDING) {
          if (!e.built) {
            // An untouched foundation is refunded in full; once work has gone
            // into it, only the share that is still unbuilt comes back.
            const st = rt.stats[pid].types[e.type];
            const left = e.bp <= 0 ? 1 : st.time > 0 ? Math.max(0, 1 - e.bp / st.time) : 0;
            const cost = st.cost;
            for (let r = 0; r < cost.length; r++) p.res[r] += Math.floor(cost[r] * left);
          }
          // (A keep's muster was never paid for.)
          for (const item of BUILDINGS[e.type].muster ? [] : e.q) {
            if (item.u) refund(p, rt.stats[pid].types[item.u].cost);
            else if (item.tech) refund(p, item.paid ?? techCost(TECHS[item.tech], rt.stats[pid].mods));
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
