// Procedural low-poly models. No external art assets: every building and
// prop is assembled here from boxes, cylinders and cones with vertex colours
// (geo.ts), and so are the units (figures.ts). Parts painted TEAM (pure
// white) are tinted with the owner's colour at render time.
//
// `getModels()` is the art seam of the game: the world renderer and the
// icons take everything they draw from what it returns, by key, and know
// nothing of how it was made. `useFigure()` puts another figure, a loaded
// model for example, in the place of a built-in one.
//
// Models face +Z (which is +y in simulation space). 1 unit = 1 tile.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Figure } from './figure';
import { makeFigures } from './figures';
import { C, GeoBuilder, shade, TEAM } from './geo';

export { GeoBuilder, TEAM } from './geo';

export interface BuildingModel {
  base: THREE.BufferGeometry;
  team: THREE.BufferGeometry;
  /** Base and team parts as one geometry (what the world draws), tinted by its `tint` attribute. */
  geo: THREE.BufferGeometry;
  /** Where smoke leaves the chimney, if the building has one (model space). */
  chimney?: [number, number, number];
  /** Visual height, for picking and health bars. */
  height: number;
  /** It stands turned a different way, and a little taller or shorter, on every tile: a ring of them is not a row of copies. */
  turns?: boolean;
}

function flag(team: GeoBuilder, body: GeoBuilder, x: number, y: number, z: number, h = 0.9): void {
  body.cyl(0.025, 0.025, h, x, y + h / 2, z, C.woodDark, 5);
  team.banner(0.36, 0.22, x + 0.02, y + h - 0.13, z, TEAM);
}

function makeBuildings(): Record<string, BuildingModel> {
  const out: Record<string, BuildingModel> = {};
  const done = (key: string, b: GeoBuilder, t: GeoBuilder, height: number, chimney?: [number, number, number]) => {
    const base = b.build();
    const team = t.build();
    out[key] = { base, team, geo: mergeGeometries([base, team], false)!, height, chimney };
  };

  // Great Hall (4x4): stone ground floor, timber hall, corner tower.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
    b.box(1.5, 0.7, 1.3, 0, 0.35, 0, C.plaster);
    b.box(1.54, 0.1, 1.34, 0, 0.05, 0, C.stoneDark);
    for (const sx of [-1, 1]) b.box(0.08, 0.7, 1.34, sx * 0.75, 0.35, 0, C.woodDark);
    t.roof(1.75, 0.65, 1.55, 0, 0.7, 0, TEAM, Math.PI / 2);
    b.box(0.32, 0.45, 0.06, -0.3, 0.25, 0.66, C.woodDark);
    b.box(0.22, 0.4, 0.22, 0.45, 1.15, -0.2, C.stoneDark); // chimney
    done('house', b, t, 1.5, [0.45, 1.4, -0.2]);
  }
  // Lumberyard (2x2): open shed with log piles and a saw table.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
    b.box(2.6, 0.1, 2.6, 0, 0.05, 0, C.stoneDark);
    b.box(2.0, 1.0, 1.7, -0.15, 0.55, -0.3, C.stone);
    t.roof(2.0, 0.6, 2.2, -0.15, 1.05, -0.3, TEAM, Math.PI / 2);
    b.box(0.6, 2.0, 0.6, 0.85, 1.0, -0.8, C.stoneDark);
    b.box(0.7, 0.14, 0.7, 0.85, 2.05, -0.8, C.stone);
    b.box(0.5, 0.4, 0.1, -0.2, 0.3, 0.57, 0xff7a1a); // hearth glow
    b.box(0.4, 0.25, 0.25, 0.75, 0.22, 0.85, C.metalDark); // anvil
    b.box(0.25, 0.2, 0.2, 0.75, 0.1, 0.85, C.woodDark);
    done('forge', b, t, 2.2, [0.85, 2.16, -0.8]);
  }
  // Guildhall (3x3), of the Keepfall mode: a tall hall of two floors, stone below and timber above, under a
  // steep roof with a bell turret on its ridge, and a masons' yard in front with dressed blocks, a hoist and
  // a table with a plan on it. The owner's colour is on the roof, the turret's cap and the banner.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    b.box(2.7, 0.1, 2.7, 0, 0.05, 0, C.stoneDark);
    b.box(2.2, 0.95, 1.6, 0, 0.57, -0.4, C.stone);
    b.box(2.34, 0.75, 1.74, 0, 1.42, -0.4, C.plaster);
    for (const sx of [-1, 0, 1]) b.box(0.1, 0.75, 0.06, sx * 1.12, 1.42, 0.49, C.woodDark);
    for (const sx of [-1, 1]) {
      b.box(0.06, 0.75, 1.78, sx * 1.17, 1.42, -0.4, C.woodDark);
      b.box(0.56, 0.06, 0.06, sx * 0.56, 1.42, 0.49, C.woodDark, 0, 0, sx * 0.9);
    }
    b.box(2.4, 0.1, 1.8, 0, 1.06, -0.4, C.woodDark);
    t.roof(2.0, 1.0, 2.6, 0, 1.79, -0.4, TEAM, Math.PI / 2);
    b.box(0.42, 0.5, 0.42, 0, 2.8, -0.4, C.woodDark); // bell turret
    b.box(0.2, 0.2, 0.2, 0, 2.82, -0.4, C.gold);
    t.pyramid(0.6, 0.5, 0, 3.05, -0.4, TEAM);
    b.box(0.62, 0.72, 0.1, 0, 0.46, 0.42, C.woodDark); // door, under a stone lintel, up two steps
    b.box(0.8, 0.12, 0.14, 0, 0.88, 0.43, C.stoneLight);
    b.box(1.0, 0.08, 0.34, 0, 0.14, 0.62, C.stoneLight);
    for (const sx of [-1, 1]) b.box(0.26, 0.3, 0.05, sx * 0.72, 0.62, 0.41, C.metalDark); // windows
    // The yard: dressed blocks, a hoist over one of them, and the table with the plan.
    b.box(0.42, 0.3, 0.32, -0.85, 0.25, 0.98, C.stoneLight);
    b.box(0.32, 0.26, 0.3, -0.42, 0.23, 1.06, C.stone);
    b.box(0.3, 0.22, 0.26, -0.82, 0.51, 0.96, C.stone);
    for (const sx of [-1, 1]) b.box(0.07, 1.15, 0.07, -0.42 + sx * 0.3, 0.62, 1.06, C.wood, 0, 0, sx * -0.24);
    b.box(0.07, 0.07, 0.3, -0.42, 1.17, 1.06, C.woodDark);
    b.box(0.02, 0.5, 0.02, -0.42, 0.9, 1.06, C.leather);
    b.box(0.66, 0.06, 0.42, 0.8, 0.5, 0.98, C.woodLight);
    for (const sx of [-1, 1]) b.box(0.06, 0.4, 0.36, 0.8 + sx * 0.26, 0.3, 0.98, C.wood);
    b.box(0.44, 0.02, 0.28, 0.8, 0.54, 0.98, C.cloth);
    flag(t, b, 1.12, 0.1, 0.5, 1.5);
    done('guildhall', b, t, 3.4);
  }
  // Market (3x3): an open trading hall on a paved yard, with two stalls under striped awnings out front.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    b.box(2.7, 0.1, 2.7, 0, 0.05, 0, C.stoneDark);
    b.box(2.3, 0.04, 2.3, 0, 0.11, 0, C.stone);
    // The hall: a roof on posts, open on every side.
    for (const sx of [-1, 1]) for (const z of [-1.05, 0.05]) b.box(0.13, 1.25, 0.13, sx * 1.05, 0.72, z, C.woodDark);
    for (const z of [-1.05, 0.05]) b.box(2.25, 0.1, 0.1, 0, 1.33, z, C.woodDark);
    for (const sx of [-1, 1]) b.box(0.1, 0.1, 1.2, sx * 1.05, 1.33, -0.5, C.woodDark);
    t.roof(1.55, 0.6, 2.55, 0, 1.38, -0.5, TEAM, Math.PI / 2);
    flag(t, b, 0, 1.95, -0.5, 0.6);
    // Goods under the roof: a trading table, barrels, crates and sacks.
    b.box(1.0, 0.07, 0.5, 0, 0.52, -0.45, C.woodLight);
    for (const sx of [-1, 1]) b.box(0.07, 0.4, 0.4, sx * 0.4, 0.32, -0.45, C.wood);
    b.box(0.16, 0.1, 0.16, 0.2, 0.6, -0.45, C.gold);
    for (const z of [-0.85, -0.5]) b.cyl(0.16, 0.16, 0.38, -0.8, 0.31, z, C.wood, 8);
    b.box(0.42, 0.32, 0.42, 0.75, 0.28, -0.8, C.woodLight);
    b.box(0.3, 0.26, 0.3, 0.72, 0.57, -0.82, C.wood);
    b.ball(0.17, 0.72, 0.24, -0.35, C.cloth, 0, 0.8);
    // Two stalls: a counter with wares, and an awning that slopes to the front in team colour and plain cloth.
    for (const sx of [-1, 1]) {
      const x = sx * 0.72;
      b.box(0.95, 0.38, 0.38, x, 0.31, 0.82, C.wood);
      for (const px of [-0.5, 0.5]) {
        b.box(0.06, 1.0, 0.06, x + px, 0.62, 0.52, C.woodDark);
        b.box(0.06, 0.72, 0.06, x + px, 0.48, 1.18, C.woodDark);
      }
      for (let i = 0; i < 4; i++) {
        (i % 2 ? b : t).box(0.27, 0.035, 0.74, x - 0.405 + i * 0.27, 0.98, 0.85, i % 2 ? C.cloth : TEAM, 0, 0.4);
      }
    }
    for (const [dx, color] of [[-0.25, C.berry], [0, 0xe0a030], [0.25, C.crop]] as const) b.ball(0.085, -0.72 + dx, 0.56, 0.82, color);
    b.box(0.26, 0.1, 0.24, 0.55, 0.55, 0.82, C.cloth);
    b.box(0.22, 0.14, 0.22, 0.9, 0.57, 0.82, C.leather);
    done('market', b, t, 2.0);
  }
  // Watchtower (1x1)
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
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
    const t = new GeoBuilder(1);
    b.box(2.7, 0.1, 2.7, 0, 0.05, 0, C.stoneDark);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.14, 1.3, 0.14, sx * 1.1, 0.65, sz * 0.2 - 0.6, C.woodDark);
    t.roof(1.4, 0.5, 2.5, 0, 1.3, -0.6, TEAM, Math.PI / 2);
    b.box(0.12, 1.8, 0.12, 0.9, 0.9, 0.9, C.wood); // crane
    b.box(0.1, 0.1, 1.2, 0.9, 1.75, 0.4, C.wood, 0, 0.25);
    b.box(0.8, 0.1, 1.0, -0.5, 0.25, 0.75, C.woodLight);
    for (const sx of [-1, 1]) b.cyl(0.18, 0.18, 0.08, -0.5 + sx * 0.45, 0.18, 0.75, C.wood, 8, 0, Math.PI / 2);
    done('siegeyard', b, t, 2.0);
  }
  // Keep (4x4), the stronghold of the Keepfall mode: a square curtain wall with a tower on each corner, a
  // gateway in front and a tall donjon in the middle. It is the tallest building in the game, and the
  // owner's colour is on the four tower roofs, a course round the donjon, the cloth over the gate and the banner.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    b.box(3.76, 0.14, 3.76, 0, 0.07, 0, C.stoneDark);
    // Curtain: back, two sides, and a front in two halves with a lintel over the gateway.
    b.box(2.6, 1.1, 0.4, 0, 0.55, -1.5, C.stone);
    for (const sx of [-1, 1]) {
      b.box(0.4, 1.1, 2.6, sx * 1.5, 0.55, 0, C.stone);
      b.box(0.85, 1.1, 0.4, sx * 0.875, 0.55, 1.5, C.stone);
    }
    b.box(0.9, 0.3, 0.4, 0, 0.95, 1.5, C.stone);
    b.box(0.9, 0.8, 0.1, 0, 0.4, 1.56, C.woodDark); // doors
    for (const y of [0.25, 0.58]) b.box(0.92, 0.06, 0.03, 0, y, 1.62, C.metalDark);
    t.box(0.5, 0.42, 0.03, 0, 0.99, 1.72, TEAM);
    for (const i of [-1, 0, 1]) {
      for (const s of [-1, 1]) {
        b.box(0.3, 0.2, 0.42, i * 0.62, 1.2, s * 1.5, C.stoneLight);
        b.box(0.42, 0.2, 0.3, s * 1.5, 1.2, i * 0.62, C.stoneLight);
      }
    }
    // Corner towers.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        b.box(0.9, 1.9, 0.9, sx * 1.42, 0.95, sz * 1.42, C.stoneLight);
        b.box(1.04, 0.2, 1.04, sx * 1.42, 1.95, sz * 1.42, C.stone);
        t.pyramid(1.0, 0.75, sx * 1.42, 2.05, sz * 1.42, TEAM);
      }
    }
    // Donjon.
    b.box(1.7, 3.1, 1.7, 0, 1.55, -0.1, C.stoneLight);
    b.box(1.9, 0.26, 1.9, 0, 3.17, -0.1, C.stone);
    for (const sx of [-1, 0, 1]) {
      for (const sz of [-1, 0, 1]) {
        if (sx !== 0 || sz !== 0) b.box(0.34, 0.26, 0.34, sx * 0.78, 3.43, -0.1 + sz * 0.78, C.stone);
      }
    }
    t.box(1.74, 0.16, 1.74, 0, 2.55, -0.1, TEAM);
    for (const sx of [-1, 1]) {
      b.box(0.14, 0.44, 0.04, sx * 0.4, 1.95, 0.76, C.metalDark); // arrow slits, front and sides
      b.box(0.04, 0.44, 0.14, sx * 0.86, 1.95, -0.1, C.metalDark);
    }
    flag(t, b, 0, 3.3, -0.1, 1.25);
    done('keep', b, t, 4.6);
  }
  // Walls fill their tile from edge to edge, so that a line of them is one barrier whichever way it runs.
  // Palisade (1x1): three rows of sharpened stakes, bound with a band in the owner's colour.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    const tones = [C.wood, C.woodLight, C.woodDark];
    for (let i = 0; i < 9; i++) {
      const x = ((i % 3) - 1) * 0.33;
      const z = (Math.floor(i / 3) - 1) * 0.33;
      const hgt = 0.8 + ((i * 5) % 4) * 0.06;
      const col = tones[(i * 2 + Math.floor(i / 3)) % 3];
      b.cyl(0.165, 0.165, hgt, x, hgt / 2, z, col, 5, 0, 0, true);
      b.cone(0.165, 0.26, x, hgt + 0.13, z, shade(col, 1.1), 5, 0, true);
    }
    t.box(1.0, 0.07, 1.0, 0, 0.56, 0, TEAM);
    done('palisade', b, t, 1.3);
  }
  // Stone wall (1x1): a block with a merlon on each corner; a course in the owner's colour runs under them.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    b.box(1.0, 0.95, 1.0, 0, 0.475, 0, C.stoneLight);
    b.box(1.0, 0.16, 1.0, 0, 0.08, 0, C.stoneDark);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.3, 0.24, 0.3, sx * 0.35, 1.07, sz * 0.35, C.stone);
    t.box(1.02, 0.08, 1.02, 0, 0.8, 0, TEAM);
    done('wall', b, t, 1.5);
  }
  // Gate (1x1): four piers under a heavy lintel, doors between them on every side, the owner's cloth above each.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.3, 1.55, 0.3, sx * 0.35, 0.775, sz * 0.35, C.stoneLight);
    b.box(1.0, 0.34, 1.0, 0, 1.72, 0, C.stone);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.26, 0.2, 0.26, sx * 0.37, 1.99, sz * 0.37, C.stoneDark);
    b.box(0.82, 1.4, 0.82, 0, 0.7, 0, C.woodDark);
    b.box(0.84, 0.07, 0.84, 0, 0.45, 0, C.metalDark);
    b.box(0.84, 0.07, 0.84, 0, 1.05, 0, C.metalDark);
    for (const sg of [-1, 1]) {
      t.box(0.34, 0.3, 0.03, 0, 1.72, sg * 0.51, TEAM);
      t.box(0.03, 0.3, 0.34, sg * 0.51, 1.72, 0, TEAM);
    }
    flag(t, b, 0, 1.89, 0, 0.75);
    done('gate', b, t, 2.7);
  }
  // Waystone (2x2): ring of standing stones around a floating crystal.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    b.cyl(0.95, 1.0, 0.14, 0, 0.07, 0, C.stoneDark, 10);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const hgt = 1.0 + (i % 2) * 0.35;
      b.box(0.26, hgt, 0.2, Math.cos(a) * 0.72, hgt / 2 + 0.1, Math.sin(a) * 0.72, i % 2 ? C.stone : C.stoneLight, -a);
    }
    t.gem(0.34, 0, 1.25, 0, TEAM, 1.7);
    done('waystone', b, t, 2.2);
  }
  // Standing Stone (1x1): one of the ring round the great beast's lair. A tall slab that leans a little, a
  // smaller stone against its foot, moss on the mound they stand in.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    b.cyl(0.5, 0.58, 0.07, 0, 0.035, 0, 0x64803d, 7);
    b.taper(0.6, 0.4, 0.38, 0.24, 2.0, -0.04, 1.0, -0.02, C.stone, 0, 0.05, -0.07);
    b.taper(0.2, 0.3, 0.16, 0.2, 0.34, -0.1, 2.06, -0.01, C.stoneLight, 0, 0.05, -0.07);
    b.taper(0.34, 0.3, 0.2, 0.18, 0.62, 0.28, 0.31, 0.2, C.stoneDark, -0.5, 0, 0.14);
    b.box(0.3, 0.035, 0.2, -0.08, 0.3, 0.2, 0x64803d, 0, 0.3, 0);
    done('cairn', b, t, 2.4);
    out.cairn.turns = true;
  }
  // Den (2x2): the burrow of a guarded camp. A low mound of earth and piled stones with a small standing stone
  // on top, a dark mouth framed by two uprights and a lintel, and the hoard its guards keep beside it: a heap
  // of gold with a jewel on it, crates and a sack.
  {
    const moss = 0x64803d;
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    // Earth and the mound, set back so that the mouth stands in front of it.
    b.taper(1.5, 1.5, 1.22, 1.22, 0.12, 0, 0.06, 0, C.soil);
    b.taper(1.36, 1.36, 1.1, 1.1, 0.12, 0, 0.06, 0, shade(C.soil, 0.94), Math.PI / 4);
    b.taper(1.45, 1.25, 0.9, 0.75, 0.6, 0, 0.42, -0.2, shade(C.soil, 0.82));
    b.taper(1.1, 1.1, 0.7, 0.7, 0.5, 0, 0.37, -0.35, shade(C.soil, 0.76), Math.PI / 4);
    // Boulders heaped against it, and on top.
    b.box(0.5, 0.45, 0.42, -0.62, 0.3, -0.3, C.stoneDark, 0.4, 0, 0.12);
    b.box(0.46, 0.4, 0.4, 0.6, 0.28, -0.42, C.stone, -0.5, 0.1, -0.1);
    b.box(0.38, 0.3, 0.34, 0.24, 0.84, -0.3, C.stone, 0.6, 0.08, 0.1);
    b.box(0.32, 0.26, 0.3, -0.26, 0.82, -0.42, C.stoneDark, -0.3, 0, 0.15);
    b.taper(0.26, 0.22, 0.16, 0.13, 0.42, -0.02, 1.0, -0.36, C.stoneLight, 0, -0.06, 0.08);
    b.box(0.6, 0.04, 0.4, 0.02, 0.73, -0.12, moss, 0.2);
    // The mouth: two uprights, a lintel with moss on it, and the dark beyond.
    b.box(0.2, 0.55, 0.24, -0.33, 0.395, 0.52, C.stoneDark, 0.12);
    b.box(0.2, 0.52, 0.24, 0.33, 0.38, 0.52, C.stone, -0.12);
    b.box(0.92, 0.16, 0.3, 0, 0.74, 0.5, C.stoneLight, 0, 0, 0.04);
    b.box(0.46, 0.03, 0.2, -0.12, 0.83, 0.48, moss);
    b.plate(0.48, 0.52, 0, 0.38, 0.5, 0x17120e);
    // The hoard: a heap of gold with a red jewel, coins spilt about it, two crates, a sack.
    b.cone(0.27, 0.22, 0.64, 0.23, 0.6, C.gold, 6);
    b.gem(0.06, 0.66, 0.34, 0.6, C.berry, 1.3);
    b.gem(0.07, 0.44, 0.15, 0.8, C.gold, 0.5);
    b.box(0.26, 0.24, 0.26, 0.76, 0.24, 0.1, C.wood, 0.3);
    b.box(0.2, 0.18, 0.2, 0.36, 0.2, 0.84, C.woodLight, -0.4, 0, 0.12);
    b.taper(0.22, 0.22, 0.13, 0.13, 0.26, -0.64, 0.25, 0.58, C.cloth, 0.3);
    b.box(0.08, 0.06, 0.08, -0.64, 0.41, 0.58, C.leather, 0.3);
    done('den', b, t, 1.25);
  }
  // Den Stone (1x1): one of the ring round a den. A squat, rough boulder with a smaller one against it, low on a
  // pad of moss; lower and rougher than the lair's tall standing stones, and turned at random like them.
  {
    const b = new GeoBuilder();
    const t = new GeoBuilder(1);
    b.taper(0.72, 0.6, 0.56, 0.48, 0.06, 0, 0.03, 0, 0x64803d, 0.3);
    b.taper(0.5, 0.42, 0.36, 0.3, 0.7, -0.06, 0.37, -0.03, C.rock, 0.2, 0.05, -0.07);
    b.taper(0.34, 0.28, 0.2, 0.17, 0.2, -0.1, 0.8, -0.01, C.rockDark, 0.6, 0.05, -0.1);
    b.box(0.3, 0.32, 0.28, 0.24, 0.16, 0.17, C.stone, -0.6, 0.12, 0.2);
    b.box(0.18, 0.03, 0.15, -0.11, 0.9, 0, 0x64803d, 0.6, 0.05, -0.1);
    done('denstone', b, t, 0.95);
    out.denstone.turns = true;
  }
  return out;
}

function makeProps(): Record<string, THREE.BufferGeometry> {
  const out: Record<string, THREE.BufferGeometry> = {};
  /** A tree bends from the root: nothing at the ground, most at the crown. */
  const sway = (_x: number, y: number): [number, number] => [Math.max(0, y - 0.25) * Math.max(0, y - 0.25) * 0.55, 0];
  // Trees are by far the most numerous models on a map and are only ever seen from above,
  // so they carry no faces that cannot be seen (no undersides, no trunk caps).
  // Conifer
  {
    const b = new GeoBuilder();
    b.windFn = sway;
    b.cyl(0.07, 0.1, 0.5, 0, 0.25, 0, C.trunk, 4, 0, 0, true);
    b.tinted(1);
    b.cone(0.48, 0.75, 0, 0.78, 0, C.leafA, 6, 0, true);
    b.cone(0.38, 0.65, 0, 1.2, 0, C.leafB, 6, 0, true);
    b.cone(0.25, 0.55, 0, 1.6, 0, C.leafC, 6, 0, true);
    out.treeA = b.build();
  }
  // Broadleaf
  {
    const b = new GeoBuilder();
    b.windFn = sway;
    b.cyl(0.08, 0.12, 0.7, 0, 0.35, 0, C.trunk, 4, 0, 0, true);
    b.tinted(1);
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
  // Scaffolding around a building going up: a unit frame, scaled to the footprint and the finished height.
  {
    const b = new GeoBuilder();
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(0.035, 1, 0.035, sx * 0.5, 0.5, sz * 0.5, C.woodLight);
    for (const y of [0.34, 0.67, 0.99]) {
      for (const s of [-1, 1]) {
        b.box(1.03, 0.022, 0.03, 0, y, s * 0.5, C.wood);
        b.box(0.03, 0.022, 1.03, s * 0.5, y, 0, C.wood);
      }
    }
    b.box(1.0, 0.014, 0.13, 0, 0.675, 0.43, C.woodLight); // walkways
    b.box(0.13, 0.014, 1.0, -0.43, 0.345, 0, C.woodLight);
    out.scaffold = b.build();
  }
  // Rally flag: a pole with a pennant in the owner's colour.
  {
    const b = new GeoBuilder();
    b.cyl(0.022, 0.03, 1.0, 0, 0.5, 0, C.woodDark, 5);
    b.tinted(1).banner(0.44, 0.24, 0.02, 0.86, 0, TEAM);
    out.rally = b.build();
  }
  // Streak behind an arrow in flight (drawn translucent).
  {
    const b = new GeoBuilder();
    b.box(0.022, 0.022, 0.8, 0, 0, -0.66, 0xffffff);
    out.trail = b.build();
  }
  return out;
}

/** A small piece of ground detail as raw triangles; many are copied into one static mesh per map block. */
export interface DetailTemplate {
  pos: Float32Array;
  col: Float32Array;
  /** Sway weight per vertex. */
  wind: Float32Array;
  /** 1 where the placement colour applies (so one template serves every shade of grass or flower). */
  tint: Float32Array;
  /** Vertex count. */
  n: number;
}

class Raw {
  private pos: number[] = [];
  private col: number[] = [];
  private wind: number[] = [];
  private tint: number[] = [];
  private c = new THREE.Color();

  v(x: number, y: number, z: number, color: number, sway: number, tint: number): this {
    this.c.setHex(color);
    this.pos.push(x, y, z);
    this.col.push(this.c.r, this.c.g, this.c.b);
    this.wind.push(sway);
    this.tint.push(tint);
    return this;
  }

  done(): DetailTemplate {
    return {
      pos: new Float32Array(this.pos), col: new Float32Array(this.col), wind: new Float32Array(this.wind),
      tint: new Float32Array(this.tint), n: this.tint.length,
    };
  }
}

/** Ground detail. Drawn two-sided and lit like the ground, so a blade is a single triangle. */
function makeDetail(): Record<string, DetailTemplate> {
  const out: Record<string, DetailTemplate> = {};
  const blades = (r: Raw, n: number, hgt: number, spread: number, wid: number, sway: number): void => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + i * 0.7;
      const d = spread * (0.4 + 0.6 * (((i * 7) % n) / n));
      const h = hgt * (0.68 + 0.32 * (((i * 3) % n) / n));
      const bx = Math.cos(a) * d * 0.35;
      const bz = Math.sin(a) * d * 0.35;
      const px = -Math.sin(a) * wid;
      const pz = Math.cos(a) * wid;
      r.v(bx - px, 0, bz - pz, 0xa8a8a8, 0, 1).v(bx + px, 0, bz + pz, 0xa8a8a8, 0, 1).v(Math.cos(a) * d, h, Math.sin(a) * d, 0xffffff, sway, 1);
    }
  };
  {
    const r = new Raw();
    blades(r, 5, 0.24, 0.15, 0.03, 0.7);
    out.tuft = r.done();
  }
  {
    const r = new Raw();
    blades(r, 4, 0.66, 0.11, 0.024, 1.5);
    out.reed = r.done();
  }
  // Flowers: a handful of blossoms, each a small flat diamond held above the grass.
  {
    const r = new Raw();
    const s = 0.038;
    for (const [x, z, y] of [[0, 0, 0.12], [0.17, 0.07, 0.09], [-0.1, 0.16, 0.13], [-0.14, -0.12, 0.08], [0.09, -0.17, 0.1]]) {
      r.v(x - s, y, z, 0xffffff, 0.3, 1).v(x, y, z + s, 0xffffff, 0.3, 1).v(x + s, y, z, 0xffffff, 0.3, 1);
      r.v(x - s, y, z, 0xffffff, 0.3, 1).v(x + s, y, z, 0xffffff, 0.3, 1).v(x, y, z - s, 0xffffff, 0.3, 1);
    }
    out.flower = r.done();
  }
  // Pebbles: two low four-sided stones, lighter on two faces.
  {
    const r = new Raw();
    const rock = (x: number, z: number, s: number, h: number): void => {
      const c = [[-s, -s * 0.8], [s * 0.9, -s], [s, s * 0.85], [-s * 0.8, s]];
      for (let i = 0; i < 4; i++) {
        const a = c[i];
        const b = c[(i + 1) % 4];
        const col = i === 0 || i === 3 ? 0xa5a299 : 0x7c7a73;
        r.v(x + a[0], 0, z + a[1], col, 0, 0).v(x + b[0], 0, z + b[1], col, 0, 0).v(x + s * 0.1, h, z, 0xb3b0a6, 0, 0);
      }
    };
    rock(0, 0, 0.08, 0.075);
    rock(0.18, 0.08, 0.05, 0.05);
    out.pebble = r.done();
  }
  // Tree stump: what a felled tree leaves behind.
  {
    const r = new Raw();
    const R = 0.12;
    const H = 0.14;
    for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * Math.PI * 2;
      const a1 = ((i + 1) / 6) * Math.PI * 2;
      const x0 = Math.cos(a0) * R;
      const z0 = Math.sin(a0) * R;
      const x1 = Math.cos(a1) * R;
      const z1 = Math.sin(a1) * R;
      const side = i % 2 ? 0x5a3b22 : 0x4a2f1b;
      r.v(x0 * 1.18, 0, z0 * 1.18, side, 0, 0).v(x1 * 1.18, 0, z1 * 1.18, side, 0, 0).v(x1, H, z1, side, 0, 0);
      r.v(x0 * 1.18, 0, z0 * 1.18, side, 0, 0).v(x1, H, z1, side, 0, 0).v(x0, H, z0, side, 0, 0);
      r.v(x0, H, z0, 0xb98d57, 0, 0).v(x1, H, z1, 0xb98d57, 0, 0).v(0, H, 0, 0xdcb984, 0, 0);
    }
    out.stump = r.done();
  }
  return out;
}

export interface Models {
  /** The figure of every unit, by its key in UNITS. */
  units: Record<string, Figure>;
  buildings: Record<string, BuildingModel>;
  props: Record<string, THREE.BufferGeometry>;
  detail: Record<string, DetailTemplate>;
}

let cache: Models | null = null;

/** A detail template as a geometry of its own, for what is instanced rather than merged (stumps). */
function templateGeometry(t: DetailTemplate): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const nor = new Float32Array(t.n * 3);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('position', new THREE.BufferAttribute(t.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(t.col, 3));
  g.setAttribute('wind', new THREE.BufferAttribute(t.wind, 1));
  return g;
}

export function getModels(): Models {
  if (!cache) {
    const detail = makeDetail();
    const props = makeProps();
    props.stump = templateGeometry(detail.stump);
    cache = { units: makeFigures(), buildings: makeBuildings(), props, detail };
  }
  return cache;
}

/**
 * Put another figure in the place of a unit's built-in one: a loaded model, say. Call it before the game view
 * is made; the world and the icons then draw the new figure wherever that unit appears.
 */
export function useFigure(unit: string, fig: Figure): void {
  getModels().units[unit] = fig;
}
