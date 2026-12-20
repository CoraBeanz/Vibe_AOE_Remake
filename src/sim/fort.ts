// The fort every player starts a Keepfall match in (keepfall.ts has the rules of the mode).
//
// Plain arithmetic on tiles, with nothing of the game's state in it, so that the map generator can keep the
// ground of a fort clear (mapgen.ts) and the start of a match can raise it (keepfallStart()) from one plan.
//
// A fort is a square of Stone Wall round a player's start, with a Watchtower on each corner. Inside stand the
// player's keeps, two by two round the start, with a cross of open ground between them and a walk all round.
// The side that faces the middle of the map is the front: its gateway is FORT_GATE tiles wide and lies at the
// end of the cross. The side opposite has a postern of two tiles. So every fort is laid out by where its
// player sits and by nothing else, and two players across the map from each other have each other's fort,
// turned by half a circle.

/** Half the side of a fort: the wall runs this many tiles from the start, in every direction. */
export const FORT_R = 13;
/** Tiles of gate in the front wall. */
export const FORT_GATE = 4;
/** Tiles of gate in the back wall. */
export const FORT_POSTERN = 2;
/** How far outside the front gateway the soldiers of a new fort gather, in tiles from the wall. */
export const FORT_RALLY = 4;
/** The side of a keep (BUILDINGS.keep.size), which the plan has to know to set four of them down. */
const KEEP = 4;
/** Tiles between the start and the nearest side of each keep: half the width of the cross between them. */
const LANE = 2;

export interface Tile {
  tx: number;
  ty: number;
}

export interface FortPlan {
  /** The start the fort is laid out round: the corner where its four middle tiles meet. */
  x: number;
  y: number;
  /** The way the fort faces: one step along an axis, toward the middle of the map. */
  fx: number;
  fy: number;
  /** Top-left tiles of the keeps, the two at the front first. */
  keeps: Tile[];
  /** One tile each. */
  towers: Tile[];
  /** The gate tiles, the front gateway first. */
  gates: Tile[];
  walls: Tile[];
  /** Where the fort's soldiers gather until their player says otherwise: outside the front gateway. */
  rallyX: number;
  rallyY: number;
}

/**
 * The fort round the start (sx, sy) of a map of w by h tiles. A start in the very middle of the map faces
 * nowhere: its fort then fronts on the south, as good a side as any.
 */
export function fortPlan(sx: number, sy: number, w: number, h: number): FortPlan {
  const dx = w / 2 - sx;
  const dy = h / 2 - sy;
  let fx = 0;
  let fy = 0;
  // (A start on a diagonal fronts along x, and so does the start across the map from it.)
  if (Math.abs(dx) >= Math.abs(dy) && dx !== 0) fx = dx > 0 ? 1 : -1;
  else fy = dy >= 0 ? 1 : -1;
  const lo = -FORT_R;
  const hi = FORT_R - 1;
  // Along the front (u) and across it (v): a tile of the fort is at start + u * front + v * side.
  // (The four ways a fort can face are one fort turned, not mirrored: the keeps come in the same order
  // for the player across the map, and so does everything that goes by that order.)
  const at = (u: number, v: number): Tile => (fx !== 0
    ? { tx: sx + (fx > 0 ? u : -1 - u), ty: sy + (fx > 0 ? v : -1 - v) }
    : { tx: sx + (fy > 0 ? -1 - v : v), ty: sy + (fy > 0 ? u : -1 - u) });
  const keeps: Tile[] = [];
  for (const u of [LANE, -LANE - KEEP]) {
    for (const v of [-LANE - KEEP, LANE]) {
      // (The top-left tile of a square that reaches from u to u + KEEP - 1 along the front and from v to
      // v + KEEP - 1 across it, whichever way those are.)
      const a = at(u, v);
      const b = at(u + KEEP - 1, v + KEEP - 1);
      keeps.push({ tx: Math.min(a.tx, b.tx), ty: Math.min(a.ty, b.ty) });
    }
  }
  const towers: Tile[] = [at(hi, lo), at(hi, hi), at(lo, lo), at(lo, hi)];
  const gates: Tile[] = [];
  for (let v = -FORT_GATE / 2; v < FORT_GATE / 2; v++) gates.push(at(hi, v));
  for (let v = -FORT_POSTERN / 2; v < FORT_POSTERN / 2; v++) gates.push(at(lo, v));
  const walls: Tile[] = [];
  for (let v = lo + 1; v < hi; v++) {
    if (v < -FORT_GATE / 2 || v >= FORT_GATE / 2) walls.push(at(hi, v));
    if (v < -FORT_POSTERN / 2 || v >= FORT_POSTERN / 2) walls.push(at(lo, v));
  }
  for (let u = lo + 1; u < hi; u++) walls.push(at(u, lo), at(u, hi));
  return {
    x: sx, y: sy, fx, fy, keeps, towers, gates, walls,
    rallyX: sx + fx * (FORT_R + FORT_RALLY),
    rallyY: sy + fy * (FORT_R + FORT_RALLY),
  };
}
