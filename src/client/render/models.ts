// Procedural low-poly models. No external art assets: every unit, building
// and prop is assembled here from boxes, cylinders and cones with vertex
// colours. Parts painted TEAM (pure white) are tinted with the owner's colour
// at render time.
//
// Models face +Z (which is +y in simulation space). 1 unit = 1 tile.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const TEAM = 0xffffff;

const C = {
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
function shade(color: number, k: number): number {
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
    this.parts.push(g);
    return this;
  }

  /** Box centred at (x, y, z). */
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: number, ry = 0, rx = 0, rz = 0): this {
    return this.push(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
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
      return g;
    }
    const merged = mergeGeometries(this.parts, false)!;
    merged.computeVertexNormals();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    return merged;
  }
}

/** Animated rigid piece of a unit. */
export type PartKind = 'body' | 'legL' | 'legR' | 'arm';

export interface UnitPart {
  geo: THREE.BufferGeometry;
  tint: boolean;
  kind: PartKind;
  /** Pivot for the part's swing (local space). */
  pivot: [number, number, number];
}

export interface UnitModel {
  parts: UnitPart[];
  /** Height of the health bar above the ground. */
  height: number;
  /** How the right arm moves when attacking: swing (melee), aim (bows), throw (javelin), ram, lob. */
  attack: 'swing' | 'aim' | 'throw' | 'ram' | 'lob';
  mounted: boolean;
}

interface Humanoid {
  body: GeoBuilder;
  team: GeoBuilder;
  legL: GeoBuilder;
  legR: GeoBuilder;
  arm: GeoBuilder;
}

/** A foot soldier: legs, tunic (team colour), head, left arm; right arm is a separate animated part. */
function humanoid(opts: { tunic?: number; legs?: number; scale?: number } = {}): Humanoid {
  const body = new GeoBuilder();
  const team = new GeoBuilder();
  const legL = new GeoBuilder();
  const legR = new GeoBuilder();
  const arm = new GeoBuilder();
  const legs = opts.legs ?? C.leather;
  legL.box(0.09, 0.26, 0.1, -0.065, 0.13, 0, legs);
  legR.box(0.09, 0.26, 0.1, 0.065, 0.13, 0, legs);
  team.box(0.26, 0.28, 0.17, 0, 0.4, 0, opts.tunic ?? TEAM);
  body.box(0.27, 0.05, 0.18, 0, 0.27, 0, C.leather); // belt
  body.ball(0.105, 0, 0.64, 0, C.skin, 1);
  body.box(0.07, 0.24, 0.08, -0.17, 0.4, 0, C.skin); // left arm
  arm.box(0.07, 0.24, 0.08, 0.17, 0.4, 0, C.skin); // right arm (pivot at shoulder y=0.52)
  return { body, team, legL, legR, arm };
}

function finishHumanoid(h: Humanoid, attack: UnitModel['attack'], height = 0.95): UnitModel {
  return {
    parts: [
      { geo: h.body.build(), tint: false, kind: 'body', pivot: [0, 0, 0] },
      { geo: h.team.build(), tint: true, kind: 'body', pivot: [0, 0, 0] },
      { geo: h.legL.build(), tint: false, kind: 'legL', pivot: [0, 0.27, 0] },
      { geo: h.legR.build(), tint: false, kind: 'legR', pivot: [0, 0.27, 0] },
      { geo: h.arm.build(), tint: false, kind: 'arm', pivot: [0.17, 0.52, 0] },
    ],
    height,
    attack,
    mounted: false,
  };
}

/** A horse with rider. Front and back leg pairs swing as legL / legR. */
function rider(opts: { horse?: number; armored?: boolean }): Humanoid {
  const body = new GeoBuilder();
  const team = new GeoBuilder();
  const legL = new GeoBuilder();
  const legR = new GeoBuilder();
  const arm = new GeoBuilder();
  const hc = opts.horse ?? C.horse;
  // Horse
  body.box(0.26, 0.26, 0.66, 0, 0.5, 0, hc);
  body.box(0.14, 0.34, 0.16, 0, 0.72, 0.36, hc, 0, -0.5); // neck
  body.box(0.13, 0.14, 0.28, 0, 0.88, 0.5, hc, 0, 0.25); // head
  body.box(0.05, 0.22, 0.05, 0, 0.5, -0.38, C.horseDark, 0, 0.5); // tail
  legL.box(0.07, 0.38, 0.08, -0.09, 0.19, 0.24, C.horseDark);
  legL.box(0.07, 0.38, 0.08, 0.09, 0.19, 0.24, C.horseDark);
  legR.box(0.07, 0.38, 0.08, -0.09, 0.19, -0.24, C.horseDark);
  legR.box(0.07, 0.38, 0.08, 0.09, 0.19, -0.24, C.horseDark);
  // Saddle cloth in team colour
  team.box(0.29, 0.2, 0.3, 0, 0.56, -0.02, TEAM);
  if (opts.armored) {
    team.box(0.28, 0.16, 0.2, 0, 0.6, 0.26, TEAM); // chest barding
    body.box(0.15, 0.06, 0.2, 0, 0.97, 0.5, C.metal, 0, 0.25); // chamfron
  }
  // Rider
  team.box(0.24, 0.26, 0.16, 0, 0.83, -0.02, TEAM);
  body.ball(0.1, 0, 1.06, -0.02, C.skin, 1);
  body.box(0.07, 0.22, 0.08, -0.16, 0.82, 0, C.skin);
  arm.box(0.07, 0.22, 0.08, 0.16, 0.82, 0, C.skin);
  body.box(0.08, 0.2, 0.09, -0.15, 0.56, 0.02, C.leather); // rider legs
  body.box(0.08, 0.2, 0.09, 0.15, 0.56, 0.02, C.leather);
  return { body, team, legL, legR, arm };
}

function finishRider(h: Humanoid, attack: UnitModel['attack']): UnitModel {
  return {
    parts: [
      { geo: h.body.build(), tint: false, kind: 'body', pivot: [0, 0, 0] },
      { geo: h.team.build(), tint: true, kind: 'body', pivot: [0, 0, 0] },
      { geo: h.legL.build(), tint: false, kind: 'legL', pivot: [0, 0.38, 0.24] },
      { geo: h.legR.build(), tint: false, kind: 'legR', pivot: [0, 0.38, -0.24] },
      { geo: h.arm.build(), tint: false, kind: 'arm', pivot: [0.16, 0.93, 0] },
    ],
    height: 1.35,
    attack,
    mounted: true,
  };
}

function makeUnits(): Record<string, UnitModel> {
  const out: Record<string, UnitModel> = {};

  // Villager: straw hat, pickaxe/axe-like tool.
  {
    const h = humanoid({});
    h.body.cyl(0.02, 0.19, 0.07, 0, 0.74, 0, C.thatch, 8); // hat
    h.arm.box(0.035, 0.36, 0.035, 0.17, 0.3, 0.12, C.wood, 0, 1.2); // handle
    h.arm.box(0.05, 0.11, 0.13, 0.17, 0.33, 0.3, C.metalDark, 0, 1.2); // head
    out.villager = finishHumanoid(h, 'swing');
  }
  // Militia: leather cap, short sword, small shield.
  {
    const h = humanoid({});
    h.body.ball(0.115, 0, 0.67, 0, C.leather, 1, 0.75);
    h.body.cyl(0.14, 0.14, 0.03, -0.22, 0.42, 0.06, C.wood, 8, 0, Math.PI / 2);
    h.team.cyl(0.07, 0.07, 0.035, -0.225, 0.42, 0.06, TEAM, 8, 0, Math.PI / 2);
    h.arm.box(0.04, 0.36, 0.03, 0.17, 0.26, 0.18, C.metal, 0, 1.25);
    h.arm.box(0.12, 0.03, 0.04, 0.17, 0.29, 0.04, C.metalDark, 0, 1.25);
    out.militia = finishHumanoid(h, 'swing');
  }
  // Spearman: kettle helm, long spear.
  {
    const h = humanoid({});
    h.body.cyl(0.07, 0.15, 0.08, 0, 0.72, 0, C.metalDark, 8);
    h.arm.cyl(0.018, 0.018, 1.1, 0.17, 0.42, 0.25, C.wood, 5, 1.35);
    h.arm.cone(0.04, 0.14, 0.17, 0.545, 0.8, C.metal, 5);
    out.spearman = finishHumanoid(h, 'swing', 1.0);
  }
  // Archer: hood, bow.
  {
    const h = humanoid({});
    h.team.cone(0.13, 0.2, 0, 0.74, -0.01, TEAM, 6); // hood
    h.arm.box(0.025, 0.5, 0.03, 0.17, 0.3, 0.22, C.woodDark); // bow stave (vertical)
    h.arm.box(0.008, 0.46, 0.008, 0.17, 0.3, 0.17, C.cloth); // string
    h.body.box(0.08, 0.26, 0.06, 0.06, 0.44, -0.12, C.leather, 0, 0, 0.3); // quiver
    out.archer = finishHumanoid(h, 'aim');
  }
  // Skirmisher: bare head with band, javelin and wicker shield.
  {
    const h = humanoid({});
    h.team.cyl(0.11, 0.11, 0.035, 0, 0.69, 0, TEAM, 8);
    h.body.cyl(0.17, 0.17, 0.03, -0.22, 0.42, 0.06, C.thatch, 8, 0, Math.PI / 2);
    h.arm.cyl(0.015, 0.015, 0.7, 0.17, 0.36, 0.14, C.woodLight, 5, 1.4);
    h.arm.cone(0.03, 0.1, 0.17, 0.42, 0.52, C.metal, 5);
    out.skirmisher = finishHumanoid(h, 'throw');
  }
  // Outrider: light horse, short spear.
  {
    const h = rider({ horse: 0x8c6239 });
    h.team.cone(0.12, 0.16, 0, 1.17, -0.02, TEAM, 6);
    h.arm.box(0.04, 0.34, 0.03, 0.16, 0.7, 0.18, C.metal, 0, 1.25);
    out.scout = finishRider(h, 'swing');
  }
  // Lancer: armoured horse, great helm, lance and shield.
  {
    const h = rider({ horse: 0x4a3a34, armored: true });
    h.body.cyl(0.105, 0.105, 0.17, 0, 1.07, -0.02, C.metal, 8);
    h.team.cone(0.03, 0.14, 0, 1.22, -0.02, TEAM, 5); // plume
    h.team.box(0.03, 0.26, 0.2, -0.22, 0.84, 0.04, TEAM); // shield
    h.arm.cyl(0.022, 0.03, 1.2, 0.16, 0.76, 0.42, C.woodLight, 5, 1.45);
    h.arm.cone(0.04, 0.14, 0.16, 0.835, 1.02, C.metal, 5);
    out.knight = finishRider(h, 'swing');
  }
  // Battering ram: roofed frame on wheels; the log is the swinging "arm".
  {
    const body = new GeoBuilder();
    const team = new GeoBuilder();
    const arm = new GeoBuilder();
    body.box(0.7, 0.08, 1.1, 0, 0.22, 0, C.woodDark);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        body.cyl(0.16, 0.16, 0.08, sx * 0.4, 0.16, sz * 0.36, C.wood, 8, 0, Math.PI / 2);
        body.box(0.06, 0.5, 0.06, sx * 0.3, 0.5, sz * 0.46, C.wood);
      }
    }
    team.roof(0.86, 0.34, 1.2, 0, 0.74, 0, TEAM);
    arm.cyl(0.09, 0.09, 1.25, 0, 0.5, 0.12, C.woodLight, 7, Math.PI / 2);
    arm.cyl(0.11, 0.11, 0.16, 0, 0.5, 0.78, C.metalDark, 7, Math.PI / 2);
    out.ram = {
      parts: [
        { geo: body.build(), tint: false, kind: 'body', pivot: [0, 0, 0] },
        { geo: team.build(), tint: true, kind: 'body', pivot: [0, 0, 0] },
        { geo: arm.build(), tint: false, kind: 'arm', pivot: [0, 0.5, 0] },
      ],
      height: 1.25,
      attack: 'ram',
      mounted: false,
    };
  }
  // Catapult: frame, team-coloured banner, throwing arm.
  {
    const body = new GeoBuilder();
    const team = new GeoBuilder();
    const arm = new GeoBuilder();
    body.box(0.66, 0.1, 1.0, 0, 0.2, 0, C.woodDark);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) body.cyl(0.15, 0.15, 0.08, sx * 0.38, 0.15, sz * 0.34, C.wood, 8, 0, Math.PI / 2);
      body.box(0.07, 0.56, 0.07, sx * 0.26, 0.5, 0.2, C.wood);
    }
    body.box(0.6, 0.07, 0.07, 0, 0.76, 0.2, C.wood);
    team.box(0.36, 0.2, 0.02, 0, 0.6, 0.25, TEAM);
    arm.box(0.06, 0.06, 0.95, 0, 0.3, -0.25, C.woodLight);
    arm.box(0.2, 0.08, 0.2, 0, 0.32, -0.72, C.leather);
    arm.ball(0.09, 0, 0.4, -0.72, C.rock, 0);
    out.catapult = {
      parts: [
        { geo: body.build(), tint: false, kind: 'body', pivot: [0, 0, 0] },
        { geo: team.build(), tint: true, kind: 'body', pivot: [0, 0, 0] },
        { geo: arm.build(), tint: false, kind: 'arm', pivot: [0, 0.3, 0.2] },
      ],
      height: 1.2,
      attack: 'lob',
      mounted: false,
    };
  }
  return out;
}

export interface BuildingModel {
  base: THREE.BufferGeometry;
  team: THREE.BufferGeometry;
  /** Visual height, for picking and health bars. */
  height: number;
}

function flag(team: GeoBuilder, body: GeoBuilder, x: number, y: number, z: number, h = 0.9): void {
  body.cyl(0.025, 0.025, h, x, y + h / 2, z, C.woodDark, 5);
  team.box(0.34, 0.22, 0.02, x + 0.19, y + h - 0.13, z, TEAM);
}

function makeBuildings(): Record<string, BuildingModel> {
  const out: Record<string, BuildingModel> = {};
  const done = (key: string, b: GeoBuilder, t: GeoBuilder, height: number) => {
    out[key] = { base: b.build(), team: t.build(), height };
  };

  // Great Hall (4x4): stone ground floor, timber hall, corner tower.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(3.5, 0.9, 3.5, 0, 0.45, 0, C.stone);
    b.box(3.6, 0.12, 3.6, 0, 0.06, 0, C.stoneDark);
    b.box(3.0, 0.8, 2.6, 0, 1.3, 0, C.plaster);
    for (const sx of [-1, 1]) b.box(0.12, 0.8, 2.64, sx * 1.5, 1.3, 0, C.woodDark);
    b.box(3.04, 0.12, 0.12, 0, 1.3, 1.3, C.woodDark);
    t.roof(3.3, 1.1, 2.9, 0, 1.7, 0, TEAM, Math.PI / 2);
    b.box(0.8, 0.75, 0.1, 0, 0.42, 1.76, C.woodDark); // door
    b.box(1.1, 2.4, 1.1, -1.25, 1.2, -1.25, C.stoneLight); // tower
    b.box(1.3, 0.25, 1.3, -1.25, 2.5, -1.25, C.stone);
    t.pyramid(1.35, 0.8, -1.25, 2.62, -1.25, TEAM);
    flag(t, b, -1.25, 3.3, -1.25, 0.8);
    b.box(0.5, 0.5, 0.5, 1.35, 1.15, 1.35, C.stoneLight);
    done('hall', b, t, 3.6);
  }
  // House (2x2)
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(1.5, 0.7, 1.3, 0, 0.35, 0, C.plaster);
    b.box(1.54, 0.1, 1.34, 0, 0.05, 0, C.stoneDark);
    for (const sx of [-1, 1]) b.box(0.08, 0.7, 1.34, sx * 0.75, 0.35, 0, C.woodDark);
    t.roof(1.75, 0.65, 1.55, 0, 0.7, 0, TEAM, Math.PI / 2);
    b.box(0.32, 0.45, 0.06, -0.3, 0.25, 0.66, C.woodDark);
    b.box(0.22, 0.4, 0.22, 0.45, 1.15, -0.2, C.stoneDark); // chimney
    done('house', b, t, 1.5);
  }
  // Lumberyard (2x2): open shed with log piles and a saw table.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.1, 0.9, 0.1, sx * 0.75, 0.45, sz * 0.55, C.woodDark);
    t.roof(1.8, 0.45, 1.4, 0, 0.9, 0, TEAM, Math.PI / 2);
    for (let i = 0; i < 4; i++) b.cyl(0.11, 0.11, 1.1, -0.35 + i * 0.22, 0.12 + (i % 2) * 0.02, -0.15, C.wood, 6, Math.PI / 2);
    for (let i = 0; i < 3; i++) b.cyl(0.11, 0.11, 1.1, -0.24 + i * 0.22, 0.32, -0.15, C.woodLight, 6, Math.PI / 2);
    b.box(0.5, 0.3, 0.3, 0.45, 0.15, 0.55, C.woodLight);
    done('lumberyard', b, t, 1.4);
  }
  // Miner's Camp (2x2): tent, ore cart.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(1.5, 0.1, 1.5, 0, 0.05, 0, C.stoneDark);
    t.roof(1.2, 0.9, 1.4, -0.2, 0.1, -0.1, TEAM);
    b.box(0.5, 0.3, 0.4, 0.55, 0.3, 0.45, C.wood);
    b.ball(0.16, 0.5, 0.5, 0.45, C.gold, 0);
    b.ball(0.14, 0.66, 0.5, 0.5, C.rock, 0);
    for (const sx of [-1, 1]) b.cyl(0.11, 0.11, 0.06, 0.55 + sx * 0.2, 0.12, 0.66, C.woodDark, 8, Math.PI / 2);
    b.box(0.06, 0.9, 0.06, 0.6, 0.45, -0.55, C.woodDark);
    done('minecamp', b, t, 1.2);
  }
  // Granary (2x2): round store with conical roof and sacks.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.cyl(0.72, 0.78, 0.85, 0, 0.42, 0, C.plaster, 10);
    b.cyl(0.8, 0.8, 0.1, 0, 0.05, 0, C.stoneDark, 10);
    t.cone(0.95, 0.75, 0, 1.22, 0, TEAM, 10);
    b.box(0.3, 0.45, 0.08, 0, 0.28, 0.76, C.woodDark);
    b.ball(0.16, 0.7, 0.14, 0.6, C.cloth, 0, 0.8);
    b.ball(0.15, 0.8, 0.13, 0.35, C.cloth, 0, 0.8);
    done('granary', b, t, 1.6);
  }
  // Farm (3x3): tilled field with crop rows and a fence. Flat and walkable.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(2.8, 0.06, 2.8, 0, 0.03, 0, C.soil);
    for (let i = 0; i < 7; i++) b.box(2.5, 0.12, 0.14, 0, 0.1, -1.14 + i * 0.38, C.crop);
    for (const s of [-1, 1]) {
      b.box(2.9, 0.05, 0.05, 0, 0.22, s * 1.42, C.wood);
      b.box(0.05, 0.05, 2.9, s * 1.42, 0.22, 0, C.wood);
      for (const s2 of [-1, 1]) b.box(0.07, 0.3, 0.07, s * 1.42, 0.15, s2 * 1.42, C.woodDark);
    }
    t.box(0.14, 0.14, 0.02, 1.42, 0.42, 1.42, TEAM);
    b.cyl(0.02, 0.02, 0.5, 1.42, 0.25, 1.42, C.woodDark, 5);
    done('farm', b, t, 0.4);
  }
  // Barracks (3x3): long timber hall with training yard and weapon rack.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(2.6, 0.12, 2.6, 0, 0.06, 0, C.stoneDark);
    b.box(2.5, 0.95, 1.5, 0, 0.55, -0.5, C.wood);
    for (const sx of [-1, 0, 1]) b.box(0.1, 0.95, 1.54, sx * 1.2, 0.55, -0.5, C.woodDark);
    t.roof(1.8, 0.75, 2.7, 0, 1.02, -0.5, TEAM, Math.PI / 2);
    b.box(0.5, 0.65, 0.08, 0, 0.42, 0.27, C.woodDark);
    b.box(0.08, 0.6, 0.08, -0.9, 0.36, 0.9, C.woodDark); // training dummy
    b.box(0.5, 0.08, 0.08, -0.9, 0.5, 0.9, C.woodDark);
    b.ball(0.12, -0.9, 0.74, 0.9, C.thatch, 0);
    b.box(0.7, 0.4, 0.06, 0.8, 0.3, 0.95, C.woodDark); // rack
    for (let i = 0; i < 3; i++) b.box(0.03, 0.5, 0.03, 0.58 + i * 0.22, 0.42, 1.0, C.metal, 0, 0.2);
    flag(t, b, 1.15, 1.0, 0.2, 0.9);
    done('barracks', b, t, 2.0);
  }
  // Archery Yard (3x3): low hut, straw targets.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(2.6, 0.1, 2.6, 0, 0.05, 0, C.stoneDark);
    b.box(1.5, 0.8, 1.2, -0.5, 0.45, -0.6, C.plaster);
    t.roof(1.45, 0.6, 1.75, -0.5, 0.85, -0.6, TEAM, Math.PI / 2);
    for (const x of [0.75, 0.1]) {
      b.cyl(0.3, 0.3, 0.1, x, 0.5, 0.95, C.thatch, 10, Math.PI / 2);
      t.cyl(0.14, 0.14, 0.11, x, 0.5, 0.96, TEAM, 10, Math.PI / 2);
      b.box(0.06, 0.5, 0.06, x, 0.25, 0.9, C.woodDark);
    }
    b.box(0.9, 0.5, 0.08, 0.75, 0.35, -0.9, C.wood); // fence
    flag(t, b, 1.1, 0.1, -0.2, 1.3);
    done('range', b, t, 1.7);
  }
  // Stable (3x3): wide barn with stalls and a hay bale.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(2.6, 0.1, 2.6, 0, 0.05, 0, C.stoneDark);
    b.box(2.5, 0.9, 1.6, 0, 0.5, -0.45, C.woodLight);
    for (const sx of [-0.8, 0, 0.8]) b.box(0.6, 0.6, 0.06, sx, 0.38, 0.37, C.woodDark);
    t.roof(1.9, 0.7, 2.7, 0, 0.95, -0.45, TEAM, Math.PI / 2);
    b.cyl(0.26, 0.26, 0.5, 0.85, 0.3, 0.95, C.thatch, 8, 0, Math.PI / 2);
    b.box(1.3, 0.06, 0.06, -0.5, 0.42, 1.1, C.wood);
    for (const x of [-1.1, -0.5, 0.1]) b.box(0.07, 0.5, 0.07, x, 0.25, 1.1, C.woodDark);
    done('stable', b, t, 1.8);
  }
  // Forge (3x3): stone smithy with a big chimney and glowing hearth.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(2.6, 0.1, 2.6, 0, 0.05, 0, C.stoneDark);
    b.box(2.0, 1.0, 1.7, -0.15, 0.55, -0.3, C.stone);
    t.roof(2.0, 0.6, 2.2, -0.15, 1.05, -0.3, TEAM, Math.PI / 2);
    b.box(0.6, 2.0, 0.6, 0.85, 1.0, -0.8, C.stoneDark);
    b.box(0.7, 0.14, 0.7, 0.85, 2.05, -0.8, C.stone);
    b.box(0.5, 0.4, 0.1, -0.2, 0.3, 0.57, 0xff7a1a); // hearth glow
    b.box(0.4, 0.25, 0.25, 0.75, 0.22, 0.85, C.metalDark); // anvil
    b.box(0.25, 0.2, 0.2, 0.75, 0.1, 0.85, C.woodDark);
    done('forge', b, t, 2.2);
  }
  // Watchtower (1x1)
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(0.78, 1.9, 0.78, 0, 0.95, 0, C.stoneLight);
    b.box(0.86, 0.14, 0.86, 0, 0.07, 0, C.stoneDark);
    b.box(1.0, 0.24, 1.0, 0, 2.0, 0, C.stone);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.22, 0.2, 0.22, sx * 0.39, 2.22, sz * 0.39, C.stone);
    t.pyramid(0.9, 0.6, 0, 2.3, 0, TEAM);
    done('tower', b, t, 3.0);
  }
  // Siege Yard (3x3): open workshop with a crane and a half-built frame.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.box(2.7, 0.1, 2.7, 0, 0.05, 0, C.stoneDark);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.14, 1.3, 0.14, sx * 1.1, 0.65, sz * 0.2 - 0.6, C.woodDark);
    t.roof(1.4, 0.5, 2.5, 0, 1.3, -0.6, TEAM, Math.PI / 2);
    b.box(0.12, 1.8, 0.12, 0.9, 0.9, 0.9, C.wood); // crane
    b.box(0.1, 0.1, 1.2, 0.9, 1.75, 0.4, C.wood, 0, 0.25);
    b.box(0.8, 0.1, 1.0, -0.5, 0.25, 0.75, C.woodLight);
    for (const sx of [-1, 1]) b.cyl(0.18, 0.18, 0.08, -0.5 + sx * 0.45, 0.18, 0.75, C.wood, 8, 0, Math.PI / 2);
    done('siegeyard', b, t, 2.0);
  }
  // Waystone (2x2): ring of standing stones around a floating crystal.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder();
    b.cyl(0.95, 1.0, 0.14, 0, 0.07, 0, C.stoneDark, 10);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const hgt = 1.0 + (i % 2) * 0.35;
      b.box(0.26, hgt, 0.2, Math.cos(a) * 0.72, hgt / 2 + 0.1, Math.sin(a) * 0.72, i % 2 ? C.stone : C.stoneLight, -a);
    }
    t.gem(0.34, 0, 1.25, 0, TEAM, 1.7);
    done('waystone', b, t, 2.2);
  }
  return out;
}

function makeProps(): Record<string, THREE.BufferGeometry> {
  const out: Record<string, THREE.BufferGeometry> = {};
  // Trees are by far the most numerous models on a map and are only ever seen from above,
  // so they carry no faces that cannot be seen (no undersides, no trunk caps).
  // Conifer
  {
    const b = new GeoBuilder();
    b.cyl(0.07, 0.1, 0.5, 0, 0.25, 0, C.trunk, 4, 0, 0, true);
    b.cone(0.48, 0.75, 0, 0.78, 0, C.leafA, 6, 0, true);
    b.cone(0.38, 0.65, 0, 1.2, 0, C.leafB, 6, 0, true);
    b.cone(0.25, 0.55, 0, 1.6, 0, C.leafC, 6, 0, true);
    out.treeA = b.build();
  }
  // Broadleaf
  {
    const b = new GeoBuilder();
    b.cyl(0.08, 0.12, 0.7, 0, 0.35, 0, C.trunk, 4, 0, 0, true);
    b.ball(0.5, 0, 1.05, 0, C.leafB, 0, 0.85);
    b.ball(0.36, 0.25, 1.35, 0.1, C.leafC, 0, 0.85);
    b.ball(0.33, -0.22, 1.3, -0.12, C.leafA, 0, 0.85);
    out.treeB = b.build();
  }
  // Berry bush
  {
    const b = new GeoBuilder();
    b.ball(0.36, 0, 0.26, 0, C.berryLeaf, 0, 0.8);
    b.ball(0.26, 0.22, 0.24, 0.16, 0x4a8c42, 0, 0.8);
    for (const [x, y, z] of [[0.2, 0.45, 0.1], [-0.18, 0.4, 0.2], [0.05, 0.52, -0.15], [-0.25, 0.3, -0.15], [0.33, 0.3, 0.3], [0, 0.35, 0.34]]) {
      b.gem(0.085, x, y, z, C.berry);
    }
    out.berry = b.build();
  }
  // Gold ore
  {
    const b = new GeoBuilder();
    b.ball(0.36, 0, 0.2, 0, C.rockDark, 0, 0.8);
    b.ball(0.26, 0.2, 0.3, 0.12, C.gold, 0);
    b.ball(0.2, -0.22, 0.28, -0.08, C.gold, 0);
    b.ball(0.16, 0.02, 0.42, -0.18, C.goldDark, 0);
    b.ball(0.13, -0.05, 0.2, 0.3, C.gold, 0);
    out.gold = b.build();
  }
  // Stone
  {
    const b = new GeoBuilder();
    b.ball(0.38, 0, 0.24, 0, C.rock, 0, 0.85);
    b.ball(0.26, 0.26, 0.2, 0.14, C.rockDark, 0, 0.9);
    b.ball(0.22, -0.2, 0.3, -0.16, 0xa9acb0, 0);
    out.stone = b.build();
  }
  // Arrow (points +Z), javelin-ish
  {
    const b = new GeoBuilder();
    b.box(0.025, 0.025, 0.5, 0, 0, 0, C.woodLight);
    b.box(0.05, 0.05, 0.08, 0, 0, 0.27, C.metal);
    b.box(0.07, 0.01, 0.1, 0, 0, -0.24, C.cloth);
    out.arrow = b.build();
  }
  // Catapult stone
  {
    const b = new GeoBuilder();
    b.ball(0.16, 0, 0, 0, C.rock, 0);
    out.boulder = b.build();
  }
  // Carried resource bundles (shown on a villager's back)
  {
    const b = new GeoBuilder();
    b.cyl(0.05, 0.05, 0.3, 0, 0, 0, C.wood, 5, 0, Math.PI / 2);
    b.cyl(0.05, 0.05, 0.3, 0, 0.08, 0.03, C.woodLight, 5, 0, Math.PI / 2);
    out.carryWood = b.build();
  }
  {
    const b = new GeoBuilder();
    b.ball(0.1, 0, 0, 0, C.cloth, 0, 0.9);
    out.carryFood = b.build();
  }
  {
    const b = new GeoBuilder();
    b.ball(0.09, 0, 0, 0, C.gold, 0);
    out.carryGold = b.build();
  }
  {
    const b = new GeoBuilder();
    b.ball(0.09, 0, 0, 0, C.rock, 0);
    out.carryStone = b.build();
  }
  // Building site (1x1, scaled to the footprint): a staked-out plot of packed earth.
  {
    const b = new GeoBuilder();
    b.box(0.95, 0.04, 0.95, 0, 0.02, 0, 0x7d6242);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) b.box(0.035, 0.36, 0.035, sx * 0.46, 0.18, sz * 0.46, C.woodDark);
      b.box(0.012, 0.02, 0.92, sx * 0.46, 0.27, 0, C.woodLight);
      b.box(0.92, 0.02, 0.012, 0, 0.27, sx * 0.46, C.woodLight);
    }
    b.box(0.22, 0.03, 0.07, 0.2, 0.055, 0.3, C.woodLight, 0.3);
    b.box(0.22, 0.03, 0.07, 0.24, 0.085, 0.31, C.wood, 0.15);
    out.site = b.build();
  }
  return out;
}

export interface Models {
  units: Record<string, UnitModel>;
  buildings: Record<string, BuildingModel>;
  props: Record<string, THREE.BufferGeometry>;
}

let cache: Models | null = null;

export function getModels(): Models {
  if (!cache) cache = { units: makeUnits(), buildings: makeBuildings(), props: makeProps() };
  return cache;
}
