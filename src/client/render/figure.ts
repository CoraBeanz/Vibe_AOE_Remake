// Figures: the units of the game as the world draws them.
//
// A `Figure` is everything the renderer needs to show one kind of unit: a
// mesh in its bind pose, the skeleton it hangs on and the table of poses of
// its clips (rig.ts). Where a figure comes from is nobody's business here:
// the built-in ones are assembled in code (figures.ts), and a loaded model
// only has to be turned into the same thing.
//
// The clips a figure must have are `idle`, `walk`, `attack` and `die`.
// It may also have `carry` (walking with a load), the work clips `chop`,
// `mine`, `farm`, `forage` and `build`, and `sleep` and `rise` for a unit the
// simulation says is asleep (the great beast, see `isAsleep()` in the
// simulation's wilds.ts); the renderer falls back to what there is.
// A clip may name a tool: a small mesh the figure brings, shown only while that clip plays.

import * as THREE from 'three';
import { FogOfWar, rigDepthMaterial } from './fow';
import type { Baked, BakedClip, Rig } from './rig';

export interface Figure {
  /**
   * The mesh in its bind pose, with `position`, `normal`, `color`, `tint`, `wind` and `hmSkin` for every vertex.
   * Indexed or not, as it comes.
   */
  geo: THREE.BufferGeometry;
  /**
   * The same without its fine detail: what is drawn from far off, and always on the lowest quality setting.
   * May be `geo` itself.
   */
  lite: THREE.BufferGeometry;
  rig: Rig;
  baked: Baked;
  /** Vertices blend two bones (loaded models) instead of following one (built-in figures). */
  two: boolean;
  /**
   * Lit by face: every face takes its light from its own slope and the mesh's normals are not used for it.
   * The built-in figures say true, which lets their faces share corners. A loaded model that brings normals
   * of its own says false.
   */
  flat: boolean;
  /** Height of the health bar above the ground, in model units. */
  height: number;
  /**
   * How it carries itself: a walker flinches and leans, a rider less (and so does a creature on four legs that
   * is no bigger than a horse: a camp's guard), an engine hardly at all, a great beast not at all.
   */
  kind: 'foot' | 'rider' | 'engine' | 'beast';
  /** Ground the figure covers in one pass of its walk clip, in model units, so that feet and wheels do not slide. */
  stride: number;
  /** Where a carried load sits: a bone, and the load's place in model space in the bind pose. Null if it never carries. */
  carry: { bone: number; x: number; y: number; z: number } | null;
  /**
   * What it has in hand only while some clips play (a villager's axe, pick, hoe and hammer), by the name a clip
   * asks for it with (`BakedClip.tool`). Each is a small mesh of its own that rides on a bone, drawn only for the
   * units using it, so that the figure itself does not carry every tool all of the time.
   */
  tools: Record<string, FigureTool>;
}

/** A tool of a figure: a rigid mesh in the figure's bind pose (`position`, `normal`, `color`), and the bone it rides on. */
export interface FigureTool {
  geo: THREE.BufferGeometry;
  bone: number;
}

/** The clips the renderer asks for, in the order it falls back through them. */
export const CLIP_FALLBACK: Record<string, string[]> = {
  idle: ['idle'],
  walk: ['walk', 'idle'],
  carry: ['carry', 'walk', 'idle'],
  attack: ['attack', 'idle'],
  die: ['die', 'idle'],
  chop: ['chop', 'attack', 'idle'],
  mine: ['mine', 'chop', 'attack', 'idle'],
  farm: ['farm', 'chop', 'attack', 'idle'],
  forage: ['forage', 'farm', 'chop', 'attack', 'idle'],
  build: ['build', 'chop', 'attack', 'idle'],
  sleep: ['sleep', 'idle'],
  rise: ['rise', 'idle'],
};

/** A figure's clip for a purpose, or the nearest thing it has. */
export function clipOf(fig: Figure, purpose: string): BakedClip {
  const names = CLIP_FALLBACK[purpose] ?? [purpose, 'idle'];
  for (const n of names) {
    const c = fig.baked.clips[n];
    if (c) return c;
  }
  throw new Error(`figure: no clip for ${purpose}, and no idle clip either`);
}

/** The table of poses as a texture: one row a frame, three texels a bone. */
export function poseTexture(baked: Baked): THREE.DataTexture {
  const tex = new THREE.DataTexture(baked.data, baked.bones * 3, baked.frames, THREE.RGBAFormat, THREE.FloatType);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** What a figure is drawn with: its table of poses as a texture, the material that poses it, and its shadow's. */
export interface FigureLook {
  tex: THREE.DataTexture;
  mat: THREE.MeshLambertMaterial;
  depth: THREE.MeshDepthMaterial;
}

/**
 * The materials of one figure, lit and fogged like the rest of the world. Every figure has its own: the table
 * of poses is a texture the material holds. The caller disposes all three.
 */
export function figureLook(fow: FogOfWar, fig: Figure): FigureLook {
  const tex = poseTexture(fig.baked);
  const rig = { tex, two: fig.two };
  const mat = fow.apply(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: fig.flat }), { wind: true, tint: true, rig });
  return { tex, mat, depth: rigDepthMaterial(rig) };
}

/**
 * A bone's matrix at a frame, as a three.js matrix: for things that ride on a figure, such as a carried load or
 * a tool. With `from` and `fade` it is eased out of another frame exactly as the shader eases the figure
 * (`fade` is how much of `from` is left, 1 to 0).
 */
export function boneMatrix(baked: Baked, frame: number, bone: number, out: THREE.Matrix4, from = frame, fade = 0): THREE.Matrix4 {
  const d = baked.data;
  const o = (frame * baked.bones + bone) * 12;
  if (fade <= 0 || from === frame) {
    return out.set(
      d[o], d[o + 1], d[o + 2], d[o + 3],
      d[o + 4], d[o + 5], d[o + 6], d[o + 7],
      d[o + 8], d[o + 9], d[o + 10], d[o + 11],
      0, 0, 0, 1,
    );
  }
  const f = (from * baked.bones + bone) * 12;
  const k = 1 - fade;
  return out.set(
    d[o] * k + d[f] * fade, d[o + 1] * k + d[f + 1] * fade, d[o + 2] * k + d[f + 2] * fade, d[o + 3] * k + d[f + 3] * fade,
    d[o + 4] * k + d[f + 4] * fade, d[o + 5] * k + d[f + 5] * fade, d[o + 6] * k + d[f + 6] * fade, d[o + 7] * k + d[f + 7] * fade,
    d[o + 8] * k + d[f + 8] * fade, d[o + 9] * k + d[f + 9] * fade, d[o + 10] * k + d[f + 10] * fade, d[o + 11] * k + d[f + 11] * fade,
    0, 0, 0, 1,
  );
}

/**
 * The mesh of a figure frozen at one frame, split into what takes the owner's colour and what does not: plain
 * geometries of separate triangles that any material can draw, lit by face. The icons are rendered from these.
 */
export function posedParts(fig: Figure, frame: number): { geo: THREE.BufferGeometry; tint: boolean }[] {
  const src = fig.geo;
  const pos = src.getAttribute('position');
  const col = src.getAttribute('color');
  const tint = src.getAttribute('tint');
  const skin = src.getAttribute('hmSkin');
  const d = fig.baked.data;
  const base = frame * fig.baked.bones * 12;
  const index = src.index;
  const n = index ? index.count : pos.count;
  const lists: { p: number[]; c: number[] }[] = [{ p: [], c: [] }, { p: [], c: [] }];
  // Triangle by triangle, three corners each, all on one side of the tint.
  for (let k = 0; k < n; k++) {
    const i = index ? index.getX(k) : k;
    const first = index ? index.getX(k - (k % 3)) : k - (k % 3);
    const out = lists[tint.getX(first) > 0.5 ? 1 : 0];
    const w = skin.getZ(i);
    const a = base + Math.round(skin.getX(i)) * 12;
    const b = base + Math.round(skin.getY(i)) * 12;
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    for (let row = 0; row < 3; row++) {
      const m0 = d[a + row * 4] * w + d[b + row * 4] * (1 - w);
      const m1 = d[a + row * 4 + 1] * w + d[b + row * 4 + 1] * (1 - w);
      const m2 = d[a + row * 4 + 2] * w + d[b + row * 4 + 2] * (1 - w);
      const m3 = d[a + row * 4 + 3] * w + d[b + row * 4 + 3] * (1 - w);
      out.p.push(m0 * x + m1 * y + m2 * z + m3);
    }
    out.c.push(col.getX(i), col.getY(i), col.getZ(i));
  }
  return lists.map((l, i) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(l.p.length ? l.p : new Array(9).fill(0)), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(l.c.length ? l.c : new Array(9).fill(0)), 3));
    // Separate triangles, so each face gets the slope it has in this pose.
    g.computeVertexNormals();
    return { geo: g, tint: i === 1 };
  });
}

const tmpColor = new THREE.Color();

/**
 * All the units of one kind on screen: one instanced mesh, refilled every frame. Each instance is a place, a
 * colour and a frame of the figure's table of poses (with the frame it is easing out of, and how much is left).
 */
export class FigurePool {
  mesh: THREE.InstancedMesh;
  private anim: THREE.InstancedBufferAttribute;
  private cap: number;
  private n = 0;

  constructor(
    private readonly parent: THREE.Object3D,
    private src: THREE.BufferGeometry,
    private readonly mat: THREE.Material,
    /** The material its shadow is drawn with (rigDepthMaterial), or null where shadows are blobs. */
    private readonly depthMat: THREE.Material | null,
    cap: number,
  ) {
    this.cap = cap;
    const made = this.make(cap);
    this.mesh = made.mesh;
    this.anim = made.anim;
  }

  /** Draw another mesh of the same figure from now on (its lighter one, or the full one again). */
  setSource(src: THREE.BufferGeometry): void {
    if (src === this.src) return;
    this.src = src;
    const old = this.mesh.geometry;
    this.mesh.geometry = this.over(src, this.anim);
    // Frees what the old one held on the graphics chip. Buffers it shared with others are simply sent again.
    old.dispose();
  }

  /** A geometry of its own over a figure's vertex data, so that the per-instance frames belong to this pool. */
  private over(src: THREE.BufferGeometry, anim: THREE.InstancedBufferAttribute): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    for (const name in src.attributes) geo.setAttribute(name, src.attributes[name]);
    if (src.index) geo.setIndex(src.index);
    geo.setAttribute('hmAnim', anim);
    return geo;
  }

  private make(cap: number): { mesh: THREE.InstancedMesh; anim: THREE.InstancedBufferAttribute } {
    const anim = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    anim.setUsage(THREE.DynamicDrawUsage);
    const geo = this.over(this.src, anim);
    const m = new THREE.InstancedMesh(geo, this.mat, cap);
    m.count = 0;
    m.frustumCulled = false;
    m.castShadow = true;
    m.receiveShadow = true;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    if (this.depthMat) m.customDepthMaterial = this.depthMat;
    this.parent.add(m);
    return { mesh: m, anim };
  }

  begin(): void {
    this.n = 0;
  }

  add(matrix: THREE.Matrix4, color: number | THREE.Color, frame: number, from: number, fade: number): void {
    if (this.n >= this.cap) this.grow();
    const i = this.n;
    matrix.toArray(this.mesh.instanceMatrix.array, i * 16);
    const c = typeof color === 'number' ? tmpColor.setHex(color) : color;
    const col = this.mesh.instanceColor!.array as Float32Array;
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    const a = this.anim.array as Float32Array;
    a[i * 3] = frame;
    a[i * 3 + 1] = from;
    a[i * 3 + 2] = fade;
    this.n++;
  }

  end(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
    this.anim.needsUpdate = true;
  }

  private grow(): void {
    const old = this.mesh;
    const oldAnim = this.anim;
    const made = this.make(this.cap * 2);
    made.mesh.renderOrder = old.renderOrder;
    made.mesh.count = old.count;
    (made.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
    (made.mesh.instanceColor!.array as Float32Array).set(old.instanceColor!.array as Float32Array);
    (made.anim.array as Float32Array).set(oldAnim.array as Float32Array);
    this.parent.remove(old);
    // Frees the old instance buffers. The vertex buffers it shared with the new geometry are simply sent again.
    old.geometry.dispose();
    old.dispose();
    this.mesh = made.mesh;
    this.anim = made.anim;
    this.cap *= 2;
  }

  dispose(): void {
    this.parent.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
