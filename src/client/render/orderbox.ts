// The box that stands for a moment round a thing an order was given on: a
// tree sent to be cut, a mine, a farm, a building to work on, an enemy to
// strike. An order on bare ground has its ring on the ground (`addMarker`);
// an order on a thing would have that ring under the thing, where a tree or
// a hall hides it, so the thing itself is boxed, on the 2D overlay, over
// whatever stands in front of it.
//
// This file is the arithmetic of that and nothing else, so that it can be
// tested without a browser (tests/orderbox.test.ts): which model a resource
// has and where it stands on its tile (the one place that says so, for the
// mesh in world.ts and for the box round it), how far a model reaches, and
// how a box looks at each moment of its life. world.ts draws.

import type { BufferGeometry } from 'three';
import { RT_BERRY, RT_GOLD, RT_STONE, RT_TREE } from '../../sim';
import { hash2, noise2 } from '../../sim/dmath';

/** Seconds a box stands unless the caller says otherwise. */
export const BOX_LIFE = 1.1;
/** The part of its life in which a box closes in on its thing, and the part at the end in which it fades. */
const CLOSE = 0.16;
const FADE = 0.3;
/** How much larger than its thing a box begins (1 is twice the size). */
const WIDE = 0.55;

/** The model of the resource of kind `rt` on a tile: a key of `Models.props`, or '' where nothing grows. */
export function propKey(rt: number, tx: number, ty: number): string {
  // Conifers and broadleaves grow in stands of their own kind, with a few strays.
  if (rt === RT_TREE) return noise2(tx * 0.09, ty * 0.09, 3) * 0.65 + hash2(tx, ty, 3) * 0.35 > 0.46 ? 'treeA' : 'treeB';
  if (rt === RT_BERRY) return 'berry';
  if (rt === RT_GOLD) return 'gold';
  if (rt === RT_STONE) return 'stone';
  return '';
}

/** Where a resource stands: its foot on the ground, how it is turned (radians about the upright) and its size across and upward. */
export interface PropPlace {
  x: number;
  z: number;
  turn: number;
  sx: number;
  sy: number;
}

/** Where the resource of a tile stands. No two stand quite alike, and each stands the same way every time it is asked. */
export function propPlace(tx: number, ty: number, tree: boolean, out: PropPlace): PropPlace {
  const jit = tree ? 0.18 : 0.08;
  out.x = tx + 0.5 + (hash2(tx, ty, 1) - 0.5) * 2 * jit;
  out.z = ty + 0.5 + (hash2(tx, ty, 2) - 0.5) * 2 * jit;
  out.turn = hash2(tx, ty, 4) * Math.PI * 2;
  const sc = tree ? 0.85 + hash2(tx, ty, 6) * 0.45 : 0.9 + hash2(tx, ty, 6) * 0.3;
  out.sx = sc;
  out.sy = tree ? sc * (0.9 + hash2(tx, ty, 7) * 0.3) : sc;
  return out;
}

/** How far a model reaches from the upright line through its origin, whichever way it is turned, and how high. */
export interface Reach {
  r: number;
  h: number;
}

export function reachOf(geo: BufferGeometry): Reach {
  const pos = geo.getAttribute('position');
  let r2 = 0;
  let h = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    r2 = Math.max(r2, x * x + z * z);
    h = Math.max(h, pos.getY(i));
  }
  return { r: Math.sqrt(r2), h };
}

/** A box at one moment: how much larger than its thing it is drawn (0 is a close fit) and how solid (0 to 1). */
export interface BoxLook {
  wide: number;
  alpha: number;
}

/**
 * How a box looks `t` seconds into a life of `life`: it begins wide and closes in on its thing, which is what
 * catches the eye, stands there, and fades at the end. Alpha 0 means it is over.
 */
export function boxLook(t: number, life: number, out: BoxLook): BoxLook {
  const k = life > 0 ? t / life : 1;
  if (!(k >= 0 && k < 1)) {
    out.wide = 0;
    out.alpha = 0;
    return out;
  }
  const c = k < CLOSE ? 1 - k / CLOSE : 0;
  out.wide = c * c * WIDE;
  out.alpha = k > 1 - FADE ? (1 - k) / FADE : 1;
  return out;
}
