// Deterministic math helpers.
//
// The simulation must produce bit-identical results on every browser engine
// and on the Node server. IEEE-754 guarantees that for + - * / and Math.sqrt,
// but NOT for Math.sin/cos/atan2/pow/exp/log/hypot, whose last bits differ
// between engines. Inside src/sim use only the helpers here for trigonometry,
// and never Math.random or Date.

export const PI = 3.141592653589793;
export const TWO_PI = PI * 2;

/** Deterministic sine (polynomial; accurate to ~1e-8, identical everywhere). */
export function dsin(x: number): number {
  x = x - Math.floor((x + PI) / TWO_PI) * TWO_PI; // -> [-PI, PI)
  if (x > PI / 2) x = PI - x;
  else if (x < -PI / 2) x = -PI - x;
  const x2 = x * x;
  return (
    x *
    (1 +
      x2 *
        (-1 / 6 +
          x2 * (1 / 120 + x2 * (-1 / 5040 + x2 * (1 / 362880 + x2 * (-1 / 39916800 + x2 * (1 / 6227020800)))))))
  );
}

export function dcos(x: number): number {
  return dsin(x + PI / 2);
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return Math.sqrt(dx * dx + dy * dy);
}

export function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Distance from a point to an axis-aligned rectangle (0 if inside). */
export function distToRect(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = px < x0 ? x0 - px : px > x1 ? px - x1 : 0;
  const dy = py < y0 ? y0 - py : py > y1 ? py - y1 : 0;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Seeded PRNG (mulberry32). The seed lives in game state so it is saved,
 * hashed and resynced with everything else. Returns a float in [0, 1).
 */
export function rand(s: { seed: number }): number {
  let t = (s.seed = (s.seed + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Integer in [0, n). */
export function randInt(s: { seed: number }, n: number): number {
  return Math.floor(rand(s) * n);
}

/** Float in [a, b). */
export function randRange(s: { seed: number }, a: number, b: number): number {
  return a + rand(s) * (b - a);
}

/** Stateless 2D integer hash -> [0,1). Used for value noise in map generation. */
export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in [0,1), deterministic. */
export function noise2(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Fractal noise, 3 octaves. */
export function fbm2(x: number, y: number, seed: number): number {
  return (
    noise2(x, y, seed) * 0.57 + noise2(x * 2.03, y * 2.03, seed + 17) * 0.29 + noise2(x * 4.1, y * 4.1, seed + 41) * 0.14
  );
}
