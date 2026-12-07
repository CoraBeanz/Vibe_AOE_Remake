// The pieces every built-in model is assembled from: a palette, and a builder
// that merges coloured boxes, cylinders and cones into one flat-shaded mesh.
//
// Every geometry built here carries two extra vertex attributes the world
// shader reads: `tint` (1 where the instance colour applies: team-coloured
// parts, tree leaves) and `wind` (how far a vertex sways or flutters). That
// lets a building or a unit be one mesh instead of one per colour. A figure
// (a unit: see figure.ts) also carries `hmSkin`, the bone each vertex hangs on.
//
// Models face +Z (which is +y in simulation space). 1 unit = 1 tile.

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Paint a part with this and it takes its owner's colour when it is drawn. */
export const TEAM = 0xffffff;

/** The colours built-in models are painted with. */
export const C = {
  woodDark: 0x5c3d24,
  wood: 0x8a623c,
  woodLight: 0xb08a5a,
  stone: 0xa3a39b,
  stoneDark: 0x77776f,
  stoneLight: 0xc4c3b8,
  thatch: 0xcaa552,
  plaster: 0xe2d6bd,
  skin: 0xe2b48c,
  cloth: 0xcfc3aa,
  leather: 0x7a5533,
  metal: 0xbfc5cf,
  metalDark: 0x5b6170,
  horse: 0x7b5232,
  horseDark: 0x4d321f,
  soil: 0x6e4f33,
  crop: 0x9fb443,
  gold: 0xf0bf2c,
  goldDark: 0xb98a16,
  rock: 0x8f9296,
  rockDark: 0x6c6f73,
  berryLeaf: 0x3f7d3a,
  berry: 0xc4284b,
  trunk: 0x5a3b22,
  leafA: 0x2e6b33,
  leafB: 0x3f8338,
  leafC: 0x4f9440,
  crystal: 0xfff6d8,
};

/** A colour scaled toward black (k < 1); on team-coloured parts it darkens the owner's tint. */
export function shade(color: number, k: number): number {
  const r = Math.round(((color >> 16) & 255) * k);
  const g = Math.round(((color >> 8) & 255) * k);
  const b = Math.round((color & 255) * k);
  return (r << 16) | (g << 8) | b;
}

/** Accumulates coloured primitives and merges them into one flat-shaded geometry. */
export class GeoBuilder {
  private parts: THREE.BufferGeometry[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  /** 1 while the parts being added take the instance colour (team colour, leaf tint), 0 while they keep their own. */
  private tintV: number;
  /** Wind weights of the parts added next, from a vertex position: [slow sway, cloth flutter]. Null = rigid. */
  windFn: ((x: number, y: number, z: number) => [number, number]) | null = null;
  /** The bone the parts added next hang on (figures only), or -1 for a mesh without a skeleton. */
  private boneV = -1;
  /** 1 while the parts being added are fine detail, which a figure's lighter mesh goes without. */
  private fineV = 0;

  constructor(tint = 0) {
    this.tintV = tint;
  }

  /** Whether the parts added from now on take the instance colour (1) or keep their own (0). */
  tinted(v: number): this {
    this.tintV = v;
    return this;
  }

  /**
   * The bone the parts added from now on hang on (a figure: see rig.ts). Call it before the first part, because
   * every part of one mesh must carry the same attributes.
   */
  bone(i: number): this {
    this.boneV = i;
    return this;
  }

  /**
   * Whether the parts added from now on are fine detail (eyes, buckles, spokes): a figure also comes as a
   * lighter mesh without them, for the lowest quality setting (`liteGeometry`). Figures only.
   */
  fine(v: boolean): this {
    this.fineV = v ? 1 : 0;
    return this;
  }

  private push(geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): this {
    let g = geo.index ? geo.toNonIndexed() : geo;
    this.e.set(rx, ry, rz, 'YXZ');
    this.q.setFromEuler(this.e);
    this.m.compose(new THREE.Vector3(x, y, z), this.q, new THREE.Vector3(1, 1, 1));
    g.applyMatrix4(this.m);
    g.deleteAttribute('uv');
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const wind = new Float32Array(n * 2);
    if (this.windFn) {
      const pos = g.getAttribute('position');
      for (let i = 0; i < n; i++) {
        const wv = this.windFn(pos.getX(i), pos.getY(i), pos.getZ(i));
        wind[i * 2] = wv[0];
        wind[i * 2 + 1] = wv[1];
      }
    }
    g.setAttribute('wind', new THREE.BufferAttribute(wind, 2));
    g.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(n).fill(this.tintV), 1));
    if (this.boneV >= 0) {
      // Bone, second bone, weight of the first: a built-in figure hangs each vertex on one bone.
      const skin = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        skin[i * 3] = this.boneV;
        skin[i * 3 + 1] = this.boneV;
        skin[i * 3 + 2] = 1;
      }
      g.setAttribute('hmSkin', new THREE.BufferAttribute(skin, 3));
      g.setAttribute('hmFine', new THREE.BufferAttribute(new Float32Array(n).fill(this.fineV), 1));
    }
    this.parts.push(g);
    return this;
  }

  /**
   * A box that narrows or widens upward: `wb` x `db` at the bottom, `wt` x `dt` at the top, `h` high, centred
   * at (x, y, z). The shape most of a figure is made of.
   */
  taper(wb: number, db: number, wt: number, dt: number, h: number, x: number, y: number, z: number, color: number, ry = 0, rx = 0, rz = 0): this {
    const geo = new THREE.BoxGeometry(1, h, 1);
    const pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const top = pos.getY(i) > 0;
      pos.setX(i, pos.getX(i) * (top ? wt : wb));
      pos.setZ(i, pos.getZ(i) * (top ? dt : db));
    }
    return this.push(geo, color, x, y, z, rx, ry, rz);
  }

  /** A cloth banner flying from (x, y, z) toward +X: thin segments whose flutter grows toward the free end. */
  banner(len: number, hgt: number, x: number, y: number, z: number, color: number, segs = 4): this {
    const prev = this.windFn;
    this.windFn = (vx) => [0, Math.min(1, Math.max(0, (vx - x) / len))];
    const w = len / segs;
    for (let i = 0; i < segs; i++) {
      this.box(w, hgt * (1 - 0.14 * (i / segs)), 0.02, x + w * (i + 0.5), y, z, i % 2 ? shade(color, 0.88) : color);
    }
    this.windFn = prev;
    return this;
  }

  /** Box centred at (x, y, z). */
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: number, ry = 0, rx = 0, rz = 0): this {
    return this.push(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
  }

  /** A flat rectangle centred at (x, y, z) that faces +Z and is seen from that side only: two triangles. */
  plate(w: number, h: number, x: number, y: number, z: number, color: number, ry = 0, rx = 0, rz = 0): this {
    return this.push(new THREE.PlaneGeometry(w, h), color, x, y, z, rx, ry, rz);
  }

  /**
   * A flat disc of `seg` sides centred at (x, y, z) that faces up, or down, and is seen from that side only:
   * the face of something too thin to need an edge. `rx` and `rz` turn it as they turn a `cyl`, and its corners
   * are where those of a `cyl` of as many sides are, so it can also close an open one.
   */
  disc(r: number, x: number, y: number, z: number, color: number, seg = 8, down = false, rx = 0, rz = 0): this {
    const turn = down ? Math.PI / 2 : -Math.PI / 2;
    return this.push(new THREE.CircleGeometry(r, seg, turn).rotateX(turn), color, x, y, z, rx, 0, rz);
  }

  /** Vertical cylinder centred at (x, y, z). `open` leaves off the end caps (for things only seen from above). */
  cyl(rTop: number, rBot: number, h: number, x: number, y: number, z: number, color: number, seg = 7, rx = 0, rz = 0, open = false): this {
    return this.push(new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open), color, x, y, z, rx, 0, rz);
  }

  cone(r: number, h: number, x: number, y: number, z: number, color: number, seg = 7, ry = 0, open = false): this {
    return this.push(new THREE.ConeGeometry(r, h, seg, 1, open), color, x, y, z, 0, ry, 0);
  }

  ball(r: number, x: number, y: number, z: number, color: number, detail = 0, sy = 1): this {
    const g = new THREE.IcosahedronGeometry(r, detail);
    if (sy !== 1) g.scale(1, sy, 1);
    return this.push(g, color, x, y, z);
  }

  /** Faceted gem (octahedron), stretched vertically by sy. */
  gem(r: number, x: number, y: number, z: number, color: number, sy = 1): this {
    const g = new THREE.OctahedronGeometry(r, 0);
    g.scale(1, sy, 1);
    return this.push(g, color, x, y, z);
  }

  /**
   * Gable roof with its ridge along Z (or X when ry = PI/2). Base centred at (x, y, z).
   * Each slope is laid in rows that alternate slightly in shade, with darker gable ends and
   * a ridge cap, so a team-coloured roof still reads as a roof rather than a flat slab.
   */
  roof(w: number, h: number, d: number, x: number, y: number, z: number, color: number, ry = 0): this {
    const hw = w / 2;
    const hd = d / 2;
    const rows = Math.max(3, Math.round(Math.hypot(hw, h) / 0.2));
    const light: number[] = [];
    const dark: number[] = [];
    for (let i = 0; i < rows; i++) {
      const x0 = hw * (1 - i / rows);
      const y0 = (h * i) / rows;
      const x1 = hw * (1 - (i + 1) / rows);
      const y1 = (h * (i + 1)) / rows;
      const v = i % 2 === 0 ? dark : light;
      // left slope, then right slope
      v.push(-x0, y0, -hd, -x0, y0, hd, -x1, y1, hd, -x0, y0, -hd, -x1, y1, hd, -x1, y1, -hd);
      v.push(x0, y0, hd, x0, y0, -hd, x1, y1, -hd, x0, y0, hd, x1, y1, -hd, x1, y1, hd);
    }
    const gables = [
      -hw, 0, hd, hw, 0, hd, 0, h, hd, // front
      hw, 0, -hd, -hw, 0, -hd, 0, h, -hd, // back
    ];
    const tris = (v: number[]): THREE.BufferGeometry => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(v.length), 3));
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((v.length / 3) * 2), 2));
      return g;
    };
    this.push(tris(light), color, x, y, z, 0, ry, 0);
    this.push(tris(dark), shade(color, 0.9), x, y, z, 0, ry, 0);
    this.push(tris(gables), shade(color, 0.74), x, y, z, 0, ry, 0);
    return this.push(new THREE.BoxGeometry(0.09, 0.07, d + 0.05), shade(color, 0.6), x, y + h, z, 0, ry, 0);
  }

  /** Four-sided pyramid roof. */
  pyramid(w: number, h: number, x: number, y: number, z: number, color: number): this {
    return this.push(new THREE.ConeGeometry(w * 0.7071, h, 4), color, x, y + h / 2, z, 0, Math.PI / 4, 0);
  }

  empty(): boolean {
    return this.parts.length === 0;
  }

  build(): THREE.BufferGeometry {
    if (this.parts.length === 0) {
      // A degenerate triangle so empty parts are still valid geometries.
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9), 3));
      g.setAttribute('wind', new THREE.BufferAttribute(new Float32Array(6), 2));
      g.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(3), 1));
      return g;
    }
    const merged = mergeGeometries(this.parts, false)!;
    merged.computeVertexNormals();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return merged;
  }
}

/**
 * A figure's mesh as the builder left it, turned into the two meshes a figure is drawn with: all of it, and a
 * lighter one without the parts marked `fine`. Neither keeps the mark, and both come back with their corners
 * shared: a box is thirty-six points as the builder makes it and eight once every face uses the same corners,
 * so the graphics chip poses less than a quarter as many for every unit on screen. A shared corner cannot
 * carry the slope of each face it belongs to, so these meshes are lit by face (`Figure.flat`); the normals
 * they keep are an average, good enough for the shadow offset.
 */
export function liteGeometry(built: THREE.BufferGeometry): { geo: THREE.BufferGeometry; lite: THREE.BufferGeometry } {
  const fine = built.getAttribute('hmFine');
  const keep: number[] = [];
  for (let i = 0; i < fine.count; i += 3) if (fine.getX(i) < 0.5) keep.push(i, i + 1, i + 2);
  const lite = new THREE.BufferGeometry();
  for (const name in built.attributes) {
    if (name === 'hmFine') continue;
    const src = built.attributes[name] as THREE.BufferAttribute;
    const size = src.itemSize;
    const from = src.array as Float32Array;
    const to = new Float32Array(keep.length * size);
    for (let i = 0; i < keep.length; i++) for (let k = 0; k < size; k++) to[i * size + k] = from[keep[i] * size + k];
    lite.setAttribute(name, new THREE.BufferAttribute(to, size));
  }
  built.deleteAttribute('hmFine');
  return { geo: shareCorners(built), lite: shareCorners(lite) };
}

/** A mesh of separate triangles as one whose faces share their corners. The mesh given is used up. */
function shareCorners(g: THREE.BufferGeometry): THREE.BufferGeometry {
  // Points are one when everything but the slope of their face agrees: place, colour, bone, wind.
  g.deleteAttribute('normal');
  const out = mergeVertices(g);
  out.computeVertexNormals();
  g.dispose();
  return out;
}

/** How many triangles a mesh has, indexed or not. */
export function triangleCount(geo: THREE.BufferGeometry): number {
  return (geo.index ? geo.index.count : geo.getAttribute('position').count) / 3;
}

