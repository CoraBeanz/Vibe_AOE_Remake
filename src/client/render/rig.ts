// Skeletons and baked animation for figures (the units of the game).
//
// A figure is a mesh whose vertices each follow a bone, and a table of poses:
// for every frame of every clip (walk, attack, die, ...) and every bone, the
// matrix that takes a vertex from the bind pose to that pose. The table is
// worked out once, when the figure is made, and handed to the graphics card
// as a texture; drawing a unit then costs one instance with a frame number,
// however many joints it has (see `FigurePool` and the shader in `fow.ts`).
//
// This file is plain arithmetic: no WebGL, no three.js, no DOM. The same
// table could feed another renderer, and the tests read it in Node.
//
// Conventions. A model faces +Z with +Y up, so its right hand is at -X. The
// bind pose has no rotation anywhere: a bone is only a pivot point. A pose
// turns a bone about its pivot by a pitch (about X: positive bows an upright
// part forward and swings a hanging limb back), a yaw (about Y: positive
// turns to the model's left) and a roll (about Z: positive lifts the left
// side), applied roll first, then pitch, then yaw.

/** A bone: its name, its parent's name (null for a root) and its pivot in model space. Parents come first. */
export type BoneDef = readonly [name: string, parent: string | null, x: number, y: number, z: number];

export class Rig {
  readonly names: string[] = [];
  /** Index of each bone's parent, -1 for a root. */
  readonly parent: number[] = [];
  /** Pivot of each bone in model space: x, y, z. */
  readonly pivot: number[] = [];
  private readonly byName = new Map<string, number>();

  constructor(defs: readonly BoneDef[]) {
    for (const [name, parent, x, y, z] of defs) {
      if (this.byName.has(name)) throw new Error(`rig: two bones named ${name}`);
      let p = -1;
      if (parent !== null) {
        const found = this.byName.get(parent);
        if (found === undefined) throw new Error(`rig: ${name} comes before its parent ${parent}`);
        p = found;
      }
      this.byName.set(name, this.names.length);
      this.names.push(name);
      this.parent.push(p);
      this.pivot.push(x, y, z);
    }
  }

  get count(): number {
    return this.names.length;
  }

  has(name: string): boolean {
    return this.byName.has(name);
  }

  /** Index of a bone. An unknown name is a mistake in a figure, so it throws. */
  bone(name: string): number {
    const i = this.byName.get(name);
    if (i === undefined) throw new Error(`rig: no bone named ${name}`);
    return i;
  }
}

/** One pose of a rig: for each bone a turn about its pivot, a shift and a size. */
export class Pose {
  /** Pitch, yaw, roll of each bone, in radians. */
  readonly rot: Float32Array;
  /** Shift of each bone from its bind place, in its parent's frame. */
  readonly pos: Float32Array;
  /** Size of each bone about its pivot (0 folds everything on it into a point, which hides it). */
  readonly scl: Float32Array;

  constructor(readonly rig: Rig) {
    this.rot = new Float32Array(rig.count * 3);
    this.pos = new Float32Array(rig.count * 3);
    this.scl = new Float32Array(rig.count).fill(1);
  }

  /** Back to the bind pose. */
  reset(): this {
    this.rot.fill(0);
    this.pos.fill(0);
    this.scl.fill(1);
    return this;
  }

  /** Turn a bone further: pitch, yaw, roll (radians). A bone the rig does not have is skipped, so clips can be shared. */
  turn(bone: string, pitch: number, yaw = 0, roll = 0): this {
    if (!this.rig.has(bone)) return this;
    const i = this.rig.bone(bone) * 3;
    this.rot[i] += pitch;
    this.rot[i + 1] += yaw;
    this.rot[i + 2] += roll;
    return this;
  }

  /** Shift a bone further, in its parent's frame. */
  shift(bone: string, x: number, y: number, z: number): this {
    if (!this.rig.has(bone)) return this;
    const i = this.rig.bone(bone) * 3;
    this.pos[i] += x;
    this.pos[i + 1] += y;
    this.pos[i + 2] += z;
    return this;
  }

  /** Set the size of a bone about its pivot (0 hides what hangs on it). */
  size(bone: string, s: number): this {
    if (this.rig.has(bone)) this.scl[this.rig.bone(bone)] = s;
    return this;
  }
}

/** A clip as it is written: a length and a function that fills the pose at any moment of it. */
export interface ClipDef {
  /** Seconds one pass takes at its natural speed. */
  secs: number;
  /** Whether the end runs on into the start (walk, idle, work) or the clip plays once (attack, die). */
  loop: boolean;
  /** Where in the clip, 0 to 1, the blow lands, the arrow leaves or the tool bites. Default 0.5. */
  strike?: number;
  /** The tool in hand while the clip plays (a key of the figure's `tools`). Default none. */
  tool?: string;
  /** Fill `p` (already reset to the bind pose) for the moment `t`, 0 to 1. */
  pose: (t: number, p: Pose) => void;
}

/** A clip as it is stored: a run of rows in the table. */
export interface BakedClip {
  /** First row of the clip in the table. */
  start: number;
  /** Number of rows. */
  count: number;
  secs: number;
  loop: boolean;
  strike: number;
  /** The tool in hand while it plays, or '' for none. */
  tool: string;
}

/** The table of poses of one figure. */
export interface Baked {
  bones: number;
  /** Rows in the table: the frames of all clips, one after the other. */
  frames: number;
  /**
   * `frames` x `bones` x 12 numbers: for each frame and bone the top three rows of the 4 x 4 matrix that takes a
   * point from the bind pose to the pose (row by row: m00 m01 m02 m03, m10 ..., m20 ...). The bottom row is 0 0 0 1.
   */
  data: Float32Array;
  clips: Record<string, BakedClip>;
}

/** Frames a second at which clips are baked. Poses are not blended between frames, so this is what the eye gets. */
export const RIG_FPS = 30;

/**
 * Fill `world` (12 numbers a bone: the top three rows of a 4 x 4 matrix) with where a pose puts every bone:
 * a bone's matrix takes a point given from its pivot, in the bone's own frame, to model space.
 */
export function worldMatrices(rig: Rig, pose: Pose, world: Float32Array): void {
  const n = rig.count;
  for (let b = 0; b < n; b++) {
    const r = b * 3;
    const px = rig.pivot[r];
    const py = rig.pivot[r + 1];
    const pz = rig.pivot[r + 2];
    const sx = Math.sin(pose.rot[r]);
    const cx = Math.cos(pose.rot[r]);
    const sy = Math.sin(pose.rot[r + 1]);
    const cy = Math.cos(pose.rot[r + 1]);
    const sz = Math.sin(pose.rot[r + 2]);
    const cz = Math.cos(pose.rot[r + 2]);
    const s = pose.scl[b];
    // Yaw x pitch x roll, scaled.
    const l00 = (cy * cz + sy * sx * sz) * s;
    const l01 = (-cy * sz + sy * sx * cz) * s;
    const l02 = sy * cx * s;
    const l10 = cx * sz * s;
    const l11 = cx * cz * s;
    const l12 = -sx * s;
    const l20 = (-sy * cz + cy * sx * sz) * s;
    const l21 = (sy * sz + cy * sx * cz) * s;
    const l22 = cy * cx * s;
    const w = b * 12;
    const p = rig.parent[b];
    if (p < 0) {
      world[w] = l00; world[w + 1] = l01; world[w + 2] = l02; world[w + 3] = px + pose.pos[r];
      world[w + 4] = l10; world[w + 5] = l11; world[w + 6] = l12; world[w + 7] = py + pose.pos[r + 1];
      world[w + 8] = l20; world[w + 9] = l21; world[w + 10] = l22; world[w + 11] = pz + pose.pos[r + 2];
    } else {
      // The bone's place in its parent's frame: the bind offset between the two pivots, plus the pose's shift.
      const q = p * 3;
      const tx = px - rig.pivot[q] + pose.pos[r];
      const ty = py - rig.pivot[q + 1] + pose.pos[r + 1];
      const tz = pz - rig.pivot[q + 2] + pose.pos[r + 2];
      const o = p * 12;
      for (let row = 0; row < 3; row++) {
        const a = world[o + row * 4];
        const bb = world[o + row * 4 + 1];
        const c = world[o + row * 4 + 2];
        world[w + row * 4] = a * l00 + bb * l10 + c * l20;
        world[w + row * 4 + 1] = a * l01 + bb * l11 + c * l21;
        world[w + row * 4 + 2] = a * l02 + bb * l12 + c * l22;
        world[w + row * 4 + 3] = a * tx + bb * ty + c * tz + world[o + row * 4 + 3];
      }
    }
  }
}

/**
 * Fill `out` (12 numbers a bone, from `at`) with every bone's matrix for a pose: what takes a bind-pose point to
 * where the pose puts it, in model space. `world` is scratch of the same size.
 */
export function poseMatrices(rig: Rig, pose: Pose, out: Float32Array, world: Float32Array, at = 0): void {
  worldMatrices(rig, pose, world);
  const n = rig.count;
  for (let b = 0; b < n; b++) {
    // World matrix times "pivot back to the origin".
    const px = rig.pivot[b * 3];
    const py = rig.pivot[b * 3 + 1];
    const pz = rig.pivot[b * 3 + 2];
    const w = b * 12;
    const m = at + b * 12;
    for (let row = 0; row < 3; row++) {
      const a = world[w + row * 4];
      const bb = world[w + row * 4 + 1];
      const c = world[w + row * 4 + 2];
      out[m + row * 4] = a;
      out[m + row * 4 + 1] = bb;
      out[m + row * 4 + 2] = c;
      out[m + row * 4 + 3] = world[w + row * 4 + 3] - (a * px + bb * py + c * pz);
    }
  }
}

/** Work out the table of poses of a rig from its clips. */
export function bake(rig: Rig, clips: Record<string, ClipDef>): Baked {
  const names = Object.keys(clips);
  const out: Record<string, BakedClip> = {};
  let frames = 0;
  for (const name of names) {
    const c = clips[name];
    // A loop of n frames shows the moments 0/n to (n-1)/n; a clip that plays once shows 0 to 1, both ends included.
    const count = Math.max(2, Math.round(c.secs * RIG_FPS) + (c.loop ? 0 : 1));
    out[name] = { start: frames, count, secs: c.secs, loop: c.loop, strike: c.strike ?? 0.5, tool: c.tool ?? '' };
    frames += count;
  }
  const bones = rig.count;
  const data = new Float32Array(frames * bones * 12);
  const pose = new Pose(rig);
  const world = new Float32Array(bones * 12);
  for (const name of names) {
    const c = clips[name];
    const b = out[name];
    for (let i = 0; i < b.count; i++) {
      const t = c.loop ? i / b.count : i / (b.count - 1);
      c.pose(t, pose.reset());
      poseMatrices(rig, pose, data, world, (b.start + i) * bones * 12);
    }
  }
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) throw new Error('rig: a clip produced a pose that is not a number');
  return { bones, frames, data, clips: out };
}

/** The row of the table that shows clip `c` at the moment `u` (0 to 1; a loop wraps, a one-shot clamps). */
export function frameOf(c: BakedClip, u: number): number {
  if (c.loop) {
    let i = Math.floor((u - Math.floor(u)) * c.count);
    if (i >= c.count) i = c.count - 1;
    return c.start + i;
  }
  const i = Math.round((u < 0 ? 0 : u > 1 ? 1 : u) * (c.count - 1));
  return c.start + i;
}

// ---- Helpers for writing clips.

export const TAU = Math.PI * 2;

/** 0 below `a`, 1 above `b`, and a smooth ease between. */
export function ease(a: number, b: number, t: number): number {
  if (t <= a) return 0;
  if (t >= b) return 1;
  const k = (t - a) / (b - a);
  return k * k * (3 - 2 * k);
}

/**
 * A value that passes through keys, easing between them: `key(t, 0, 1, 0.5, 3, 1, 1)` is 1 at t = 0, 3 at 0.5 and
 * 1 at 1. Times must rise; before the first key and after the last the value holds.
 */
export function key(t: number, ...tv: number[]): number {
  const n = tv.length;
  if (t <= tv[0]) return tv[1];
  for (let i = 2; i < n; i += 2) {
    if (t <= tv[i]) {
      const k = (t - tv[i - 2]) / (tv[i] - tv[i - 2]);
      return tv[i - 1] + (tv[i + 1] - tv[i - 1]) * (k * k * (3 - 2 * k));
    }
  }
  return tv[n - 1];
}

// ---- Reaching and aiming: poses written as "the hand goes here", not as joint angles.

export type V3 = readonly [number, number, number];

const scratch = new Map<Rig, Float32Array>();
function worldOf(p: Pose): Float32Array {
  let w = scratch.get(p.rig);
  if (!w) {
    w = new Float32Array(p.rig.count * 12);
    scratch.set(p.rig, w);
  }
  worldMatrices(p.rig, p, w);
  return w;
}

/** Where a point of the bind pose is under the pose so far, given the bone it hangs on (model space). */
export function placeOf(p: Pose, bone: string, bind: V3): [number, number, number] {
  const b = p.rig.bone(bone);
  const w = worldOf(p);
  const o = b * 12;
  const x = bind[0] - p.rig.pivot[b * 3];
  const y = bind[1] - p.rig.pivot[b * 3 + 1];
  const z = bind[2] - p.rig.pivot[b * 3 + 2];
  return [
    w[o] * x + w[o + 1] * y + w[o + 2] * z + w[o + 3],
    w[o + 4] * x + w[o + 5] * y + w[o + 6] * z + w[o + 7],
    w[o + 8] * x + w[o + 9] * y + w[o + 10] * z + w[o + 11],
  ];
}

/** Set a bone's turn from the rotation it should have in model space (columns x, y, z), given its parent's. */
function setWorldRotation(p: Pose, b: number, w: Float32Array, xc: V3, yc: V3, zc: V3): void {
  // The bone's own turn is zero while this is worked out, so its world rotation is its parent's.
  const o = b * 12;
  const m = (i: number, c: V3) => w[o + i] * c[0] + w[o + 4 + i] * c[1] + w[o + 8 + i] * c[2]; // parent transposed times a column
  const m02 = m(0, zc);
  const m10 = m(1, xc);
  const m11 = m(1, yc);
  const m12 = m(1, zc);
  const m22 = m(2, zc);
  const r = b * 3;
  p.rot[r] = Math.asin(Math.max(-1, Math.min(1, -m12)));
  if (Math.abs(m12) < 0.99999) {
    p.rot[r + 1] = Math.atan2(m02, m22);
    p.rot[r + 2] = Math.atan2(m10, m11);
  } else {
    p.rot[r + 1] = Math.atan2(-m(2, xc), m(0, xc));
    p.rot[r + 2] = 0;
  }
}

/** A direction made one long. */
export const norm3 = (v: V3): [number, number, number] => {
  const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
export const cross3 = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = norm3;
const cross = cross3;
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A direction of the bind pose as the pose so far turns it, given the bone it belongs to (model space). */
export function turnOf(p: Pose, bone: string, dir: V3): [number, number, number] {
  const o = p.rig.bone(bone) * 12;
  const w = worldOf(p);
  return [
    w[o] * dir[0] + w[o + 1] * dir[1] + w[o + 2] * dir[2],
    w[o + 4] * dir[0] + w[o + 5] * dir[1] + w[o + 6] * dir[2],
    w[o + 8] * dir[0] + w[o + 9] * dir[1] + w[o + 10] * dir[2],
  ];
}

/**
 * Bend a limb of two bones so that its end comes to `target` (model space). The limb must hang straight down in
 * the bind pose: `upper` over `lower` over the end, which is `endY` high (a wrist, a sole). The joint between
 * them bulges toward `pole` (a direction: elbows back and out, knees forward). `bend` is the sign of the lower
 * bone's pitch when the joint folds: -1 for an elbow, +1 for a knee. A target out of reach is reached for.
 * Replaces the turns of both bones; whatever their parents do is taken into account, so set the body first.
 */
export function reach(p: Pose, upper: string, lower: string, endY: number, target: V3, pole: V3, bend: 1 | -1): void {
  const rig = p.rig;
  const iu = rig.bone(upper);
  const il = rig.bone(lower);
  const l1 = rig.pivot[iu * 3 + 1] - rig.pivot[il * 3 + 1];
  const l2 = rig.pivot[il * 3 + 1] - endY;
  p.rot.fill(0, iu * 3, iu * 3 + 3);
  p.rot.fill(0, il * 3, il * 3 + 3);
  const w = worldOf(p);
  const o = iu * 12;
  const sx = w[o + 3];
  const sy = w[o + 7];
  const sz = w[o + 11];
  let n: [number, number, number] = [target[0] - sx, target[1] - sy, target[2] - sz];
  let d = Math.sqrt(dot(n, n));
  if (d < 1e-6) n = [0, -1, 0];
  n = norm(n);
  d = Math.max(Math.abs(l1 - l2) + 1e-4, Math.min(l1 + l2 - 1e-4, d));
  // The joint: on the side of the pole, where the two lengths meet.
  const k = dot(pole, n);
  let b: [number, number, number] = [pole[0] - k * n[0], pole[1] - k * n[1], pole[2] - k * n[2]];
  if (dot(b, b) < 1e-10) b = Math.abs(n[1]) < 0.9 ? cross(n, [0, 1, 0]) : cross(n, [0, 0, 1]);
  b = norm(b);
  const cosA = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  const u: [number, number, number] = [cosA * n[0] + sinA * b[0], cosA * n[1] + sinA * b[1], cosA * n[2] + sinA * b[2]];
  // From the joint on to the (reachable) target.
  const wd = norm([d * n[0] - l1 * u[0], d * n[1] - l1 * u[1], d * n[2] - l1 * u[2]]);
  const cosF = Math.max(-1, Math.min(1, dot(u, wd)));
  let q: [number, number, number] = [wd[0] - cosF * u[0], wd[1] - cosF * u[1], wd[2] - cosF * u[2]];
  q = dot(q, q) < 1e-10 ? [-b[0], -b[1], -b[2]] : norm(q);
  const zc: V3 = [-bend * q[0], -bend * q[1], -bend * q[2]];
  const yc: V3 = [-u[0], -u[1], -u[2]];
  setWorldRotation(p, iu, w, cross(yc, zc), yc, zc);
  p.rot[il * 3] = bend * Math.acos(cosF);
}

/**
 * Turn a bone so that what points forward (+Z) in the bind pose points along `fwd` (model space), with what
 * points up (+Y) as near to `up` as that allows. With `exact` 'up' it is the other way round: +Y goes along
 * `up` exactly and +Z as near to `fwd` as it can. Replaces the bone's turn.
 */
export function aim(p: Pose, bone: string, fwd: V3, up: V3, exact: 'fwd' | 'up' = 'fwd'): void {
  const b = p.rig.bone(bone);
  p.rot.fill(0, b * 3, b * 3 + 3);
  const w = worldOf(p);
  let zc: [number, number, number];
  let yc: [number, number, number];
  let xc: [number, number, number];
  if (exact === 'fwd') {
    zc = norm(fwd);
    xc = cross(up, zc);
    if (dot(xc, xc) < 1e-10) xc = cross([0, 0, 1], zc);
    if (dot(xc, xc) < 1e-10) xc = [1, 0, 0];
    xc = norm(xc);
    yc = cross(zc, xc);
  } else {
    yc = norm(up);
    xc = cross(yc, fwd);
    if (dot(xc, xc) < 1e-10) xc = cross(yc, [0, 0, 1]);
    if (dot(xc, xc) < 1e-10) xc = [1, 0, 0];
    xc = norm(xc);
    zc = cross(xc, yc);
  }
  setWorldRotation(p, b, w, xc, yc, zc);
}

/** Shift a bone so that its pivot comes to `to` (model space), whatever its parents are doing. Replaces the bone's shift. */
export function moveTo(p: Pose, bone: string, to: V3): void {
  const b = p.rig.bone(bone);
  const r = b * 3;
  p.pos.fill(0, r, r + 3);
  const w = worldOf(p);
  const o = b * 12;
  const d: V3 = [to[0] - w[o + 3], to[1] - w[o + 7], to[2] - w[o + 11]];
  const par = p.rig.parent[b];
  if (par < 0) {
    p.pos[r] = d[0];
    p.pos[r + 1] = d[1];
    p.pos[r + 2] = d[2];
    return;
  }
  // Into the parent's frame: its rotation turned back (and its size, if it has one, divided out).
  const q = par * 12;
  for (let i = 0; i < 3; i++) {
    const ax = w[q + i];
    const ay = w[q + 4 + i];
    const az = w[q + 8 + i];
    p.pos[r + i] = (ax * d[0] + ay * d[1] + az * d[2]) / (ax * ax + ay * ay + az * az || 1);
  }
}

/**
 * Turn a bone so that what points to the model's left (+X) in the bind pose points along `side` (model space),
 * with what points up (+Y) as near to `up` as that allows: for a shield, whose face looks sideways from a
 * hanging arm. Replaces the bone's turn.
 */
export function face(p: Pose, bone: string, side: V3, up: V3): void {
  const x = norm(side);
  let z = cross(x, up);
  if (dot(z, z) < 1e-10) z = cross(x, [0, 0, 1]);
  if (dot(z, z) < 1e-10) z = [0, 0, 1];
  z = norm(z);
  aim(p, bone, z, cross(z, x));
}

/**
 * A point that passes through keys, easing between them: `track(t, [[0, a], [0.4, b], [1, a]])`. Times must
 * rise; before the first key and after the last the point holds. Also good for directions (aim() makes them
 * one long).
 */
export function track(t: number, keys: readonly (readonly [number, V3])[]): [number, number, number] {
  const n = keys.length;
  if (t <= keys[0][0]) return [keys[0][1][0], keys[0][1][1], keys[0][1][2]];
  for (let i = 1; i < n; i++) {
    if (t <= keys[i][0]) {
      const k = (t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]);
      return mix3(keys[i - 1][1], keys[i][1], k * k * (3 - 2 * k));
    }
  }
  const l = keys[n - 1][1];
  return [l[0], l[1], l[2]];
}

/** Blend between two points. */
export function mix3(a: V3, b: V3, k: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}
