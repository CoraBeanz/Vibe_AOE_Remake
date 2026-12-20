// Keepfall: the works of a start, and research.
//
// Beside every player's first keep stand a Forge and a Guildhall from the
// first tick (KEEPFALL_WORKS in defs.ts). They are where a Keepfall player
// upgrades: what is in their `techs` lists is researched there by the player,
// with the `research` command of the standard game, one after the other in
// each building's queue. Nothing has a price in this mode, so a technology
// costs its time and nothing else (computePlayerStats() sets the price to
// nothing), and what holds it back is the age it needs, which comes from
// kills. An age does not hand these technologies out any more
// (researchedInKeepfall(), asked by advance() in keepfall.ts): it only opens
// them. The drills of the soldiers themselves still come with the age.
//
// The Forge has the technologies it has in the standard game and five more,
// the last step of each of its lines; the Guildhall is a building of this
// mode alone, for stone, arrows from the walls and siege. Both sets carry
// `keepfall: true` on their TechDef and count in no other mode.
//
// Nobody builds in Keepfall, so the works cannot be hurt and their owner
// cannot pull them down (worksProof() in state.ts): they go when their
// player is out. They do not keep a player in the game either: only a keep
// does (countBuildings() in state.ts).

import { K_BUILDING } from './constants';
import { BUILDINGS, KEEPFALL_WORKS, TECHS } from './defs';
import { canPlace, Entity, GameState, spawnBuilding } from './state';

/** How far behind the middle of the first keep the works stand (tiles), and how far to either side of that line. */
const WORKS_BEHIND = 7;
const WORKS_ASIDE = 3.5;
/** A work that has no room where it belongs is set down this far from there at most (tiles). */
const WORKS_SEARCH = 9;
/**
 * The clear ground between a work and every other building (tiles). A keep is besieged from every side, and
 * a ram is a tile wide: with one tile between a Forge and the keep, six rams could not all get at the wall
 * behind it, and the keep stood where it used to fall.
 */
const WORKS_LANE = 3;

/** The technologies a Keepfall player researches: everything on the list of a Forge or a Guildhall. */
const BY_WORKS: Record<string, boolean> = {};
for (const w of KEEPFALL_WORKS) for (const k of BUILDINGS[w].techs ?? []) BY_WORKS[k] = true;

/** Is `type` one of the works of a Keepfall start? */
export function isWork(type: string): boolean {
  return KEEPFALL_WORKS.indexOf(type) >= 0;
}

/** In Keepfall, is technology `key` one the player researches (true), or one that comes with its age (false)? */
export function researchedInKeepfall(key: string): boolean {
  return BY_WORKS[key] === true;
}

/**
 * The free place for a building of `type` nearest (cx,cy), its middle, with WORKS_LANE tiles of clear
 * ground to every other building, no further than WORKS_SEARCH. Null if there is none. Of two places
 * equally near, the one nearer the player's start (sx,sy), and then the one further from the middle of the
 * map: a start that lies due west of the middle has such pairs, and a choice by the order of the tiles
 * would set the works of the player in the west a tile further out than those of the player in the east.
 */
function spotNear(state: GameState, type: string, cx: number, cy: number, sx: number, sy: number): { tx: number; ty: number } | null {
  const size = BUILDINGS[type].size;
  const { w, h } = state.map;
  const bgrid = state.rt.bgrid;
  const ox = Math.floor(cx - size / 2 + 0.5);
  const oy = Math.floor(cy - size / 2 + 0.5);
  const EPS = 1e-6;
  let best: { tx: number; ty: number } | null = null;
  let bestD = 1e18;
  let bestS = 0;
  let bestM = 0;
  for (let ty = oy - WORKS_SEARCH; ty <= oy + WORKS_SEARCH; ty++) {
    for (let tx = ox - WORKS_SEARCH; tx <= ox + WORKS_SEARCH; tx++) {
      const mx = tx + size / 2;
      const my = ty + size / 2;
      const dx = mx - cx;
      const dy = my - cy;
      const d = dx * dx + dy * dy;
      if (d > bestD + EPS || d > WORKS_SEARCH * WORKS_SEARCH) continue;
      const ds = (mx - sx) * (mx - sx) + (my - sy) * (my - sy);
      const dm = (mx - w / 2) * (mx - w / 2) + (my - h / 2) * (my - h / 2);
      if (d >= bestD - EPS) {
        // As near as the best so far: better only if nearer the start, or as near and further from the middle.
        if (ds > bestS + EPS || (ds >= bestS - EPS && dm <= bestM + EPS)) continue;
      }
      if (!canPlace(state, type, tx, ty)) continue;
      // Clear ground all round, so that soldiers and rams get between the works and the keep.
      let lane = true;
      for (let y = ty - WORKS_LANE; y < ty + size + WORKS_LANE && lane; y++) {
        for (let x = tx - WORKS_LANE; x < tx + size + WORKS_LANE; x++) {
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          if (bgrid[y * w + x] !== 0) { lane = false; break; }
        }
      }
      if (!lane) continue;
      bestD = d;
      bestS = ds;
      bestM = dm;
      best = { tx, ty };
    }
  }
  return best;
}

/**
 * The works of player `pid` at the start of a Keepfall match: a finished Forge and a finished Guildhall
 * behind the player's start, on the side away from the middle of the map, one to either hand. Seen from the
 * middle they stand the same way for everybody (the Forge to the left of the line from the middle through
 * the start), so that no side of the map has them better placed. Where the ground has no room, the nearest
 * place that has; a work for which there is none is left out, and its player does without.
 */
export function placeWorks(state: GameState, pid: number): void {
  const { w, h } = state.map;
  const s = state.map.starts[pid];
  let dx = s.x - w / 2;
  let dy = s.y - h / 2;
  const d = Math.sqrt(dx * dx + dy * dy);
  if (d > 0.001) { dx /= d; dy /= d; } else { dx = 0; dy = 1; }
  for (let i = 0; i < KEEPFALL_WORKS.length; i++) {
    // To either hand of the line, the first to one side and the second to the other.
    const side = (i % 2 === 0 ? 1 : -1) * WORKS_ASIDE * (1 + Math.floor(i / 2));
    const cx = s.x + dx * WORKS_BEHIND - dy * side;
    const cy = s.y + dy * WORKS_BEHIND + dx * side;
    const spot = spotNear(state, KEEPFALL_WORKS[i], cx, cy, s.x, s.y);
    if (spot) spawnBuilding(state, KEEPFALL_WORKS[i], pid, spot.tx, spot.ty, true);
  }
}

/** The finished works of player `pid` that stand, in the order of KEEPFALL_WORKS and then of their ids. */
export function worksOf(state: GameState, pid: number): Entity[] {
  const out: Entity[] = [];
  for (const type of KEEPFALL_WORKS) {
    for (const e of state.ents) {
      if (e.k === K_BUILDING && e.owner === pid && !e.dead && e.built && e.type === type) out.push(e);
    }
  }
  return out;
}

/**
 * What building `b` could be told to research now by its owner, in the order of its list: every technology
 * of its list that the owner has not got, that is in nobody's queue, whose age has come and whose earlier
 * steps are done. (The `research` command of commands.ts asks the same things; this is for the screens and
 * the bots.)
 */
export function openResearch(state: GameState, b: Entity): string[] {
  const out: string[] = [];
  const p = state.players[b.owner];
  if (!p || b.dead || !b.built) return out;
  const keepfall = state.config.mode === 'keepfall';
  for (const key of BUILDINGS[b.type].techs ?? []) {
    const t = TECHS[key];
    if (!t || t.toAge !== undefined || p.techs[key] || p.researching[key] || t.age > p.age) continue;
    if (t.keepfall && !keepfall) continue;
    let ready = true;
    if (t.requires) for (const r of t.requires) if (!p.techs[r]) ready = false;
    if (ready) out.push(key);
  }
  return out;
}
