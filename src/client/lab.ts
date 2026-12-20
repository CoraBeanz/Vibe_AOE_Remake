// The figure lab: a page for looking at the units' figures and their clips
// without starting a match. Open /?lab=figures on the dev server.
//
//   unit=militia        one unit, or several with commas between them (default: all of them, one row each)
//   clip=attack,die     some clips (default: every clip the figure has, one column each)
//   sheet=8             a contact sheet: every clip a row of that many moments, frozen
//   parade=5            a line-up: every unit a player trains once, that many to a row, each with the room its
//                       kind needs, in the first clip of `clip` that it has (default: idle)
//   wild=1              the creatures of the wilds join the line-up (the great beast)
//   heroes=1            the line-up is the four heroes, who stand in no other
//   u=0.4               freeze every clip at this moment (0 to 1) instead of playing it
//   yaw=0.6             turn the figures (radians; 0 faces the camera)
//   tilt=0.9            camera angle above the ground (radians; the game looks down at about 0.95)
//   color=2             player colour slot
//   shadows=0           switch the shadow map off
//   quality=low         compile the shaders as the Low setting does (no easing between clips)
//   lite=1              the lighter meshes, as drawn from far off and on the Low setting
//   px=300              height of a cell in pixels
//   lift=0.9            the height above the ground that the middle of the picture is at (default 0.45, which
//                       suits a soldier; a hero is half as tall again)
//   gap=1.8             more room between the figures (the engines are wider than a cell)
//
// `window.__lab` holds { figures, set(params) } for scripts.

import * as THREE from 'three';
import { PLAYER_COLORS, UNITS } from '../sim';
import { boneMatrix, clipOf, Figure, figureLook, FigurePool } from './render/figure';
import { FogOfWar } from './render/fow';
import { getModels } from './render/models';
import { Pool } from './render/pool';
import { frameOf } from './render/rig';

interface Cell {
  unit: string;
  clip: string;
  /** A frozen moment, or -1 to play. */
  u: number;
  x: number;
  z: number;
}

export function figureLab(root: HTMLElement, q: URLSearchParams): void {
  const figures = getModels().units;
  const num = (k: string, d: number) => (q.has(k) && q.get(k) !== '' && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
  const named = (q.get('unit') ?? '').split(',').filter((u) => figures[u]);
  const units = named.length > 0 ? named : Object.keys(figures);
  const yaw = num('yaw', 0.55);
  const tilt = num('tilt', 0.8);
  const lift = Math.max(0, Math.min(3, num('lift', 0.45)));
  const frozen = num('u', -1);
  const sheet = Math.max(0, Math.min(24, Math.round(num('sheet', 0))));
  const color = PLAYER_COLORS[Math.max(0, Math.min(PLAYER_COLORS.length - 1, Math.round(num('color', 0))))];
  const shadows = q.get('shadows') !== '0';
  const lite = q.get('lite') === '1';
  const cellPx = Math.max(80, Math.min(900, num('px', 260)));
  const gap = Math.max(0.5, Math.min(4, num('gap', 1)));
  const perRow = Math.max(0, Math.min(12, Math.round(num('parade', 0))));
  const SPACING_X = 1.5 * gap;
  const SPACING_Z = 1.9 * gap;
  /** Tiles side by side that a figure of each kind needs in a line-up. */
  const ROOM = { foot: 1.5, rider: 2.0, engine: 2.4, beast: 4.2 };

  const cells: Cell[] = [];
  let cols = 0;
  let rows = 0;
  /** Width of the ground the cells stand on, in tiles, and where it begins. */
  let span = 0;
  let left = -SPACING_X / 2;
  const wanted = (q.get('clip') ?? '').split(',').filter((c) => c !== '');
  if (perRow > 0) {
    // A line-up: every unit once, each row centred. The creatures of the wilds stand in it only when asked for,
    // and the heroes have a line-up of their own.
    const line = named.length > 0 ? units
      : q.get('heroes') === '1' ? units.filter((u) => UNITS[u]?.hero)
      : units.filter((u) => !UNITS[u]?.hero && (q.get('wild') === '1' || !UNITS[u]?.wild));
    for (let i = 0; i < line.length; i += perRow) {
      const row = line.slice(i, i + perRow);
      const room = row.map((unit) => ROOM[figures[unit].kind] * gap);
      const total = room.reduce((a, b) => a + b, 0);
      let x = -total / 2;
      row.forEach((unit, k) => {
        const clip = wanted.find((c) => figures[unit].baked.clips[c]) ?? 'idle';
        cells.push({ unit, clip, u: frozen, x: x + room[k] / 2, z: rows * SPACING_Z });
        x += room[k];
      });
      span = Math.max(span, total);
      rows++;
    }
    left = -span / 2;
  } else {
    for (const unit of units) {
      const fig = figures[unit];
      const has = wanted.filter((c) => fig.baked.clips[c]);
      const names = has.length > 0 ? has : Object.keys(fig.baked.clips);
      if (sheet > 0) {
        // A contact sheet: every clip a row of frozen moments.
        for (const clip of names) {
          const loop = fig.baked.clips[clip].loop;
          for (let i = 0; i < sheet; i++) cells.push({ unit, clip, u: loop ? i / sheet : i / Math.max(1, sheet - 1), x: i * SPACING_X, z: rows * SPACING_Z });
          rows++;
        }
        cols = Math.max(cols, sheet);
      } else {
        names.forEach((clip, col) => cells.push({ unit, clip, u: frozen, x: col * SPACING_X, z: rows * SPACING_Z }));
        cols = Math.max(cols, names.length);
        rows++;
      }
    }
    span = cols * SPACING_X;
  }

  root.innerHTML = '';
  root.style.cssText = 'position:fixed;inset:0;overflow:auto;background:#20242c;';
  // A cell of the grids is SPACING_X tiles wide and four fifths as wide as it is high.
  const width = Math.round((span / SPACING_X) * cellPx * 0.8);
  const height = Math.round(rows * cellPx);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio || 1);
  renderer.setSize(width, height, false);
  renderer.domElement.style.cssText = `width:${width}px;height:${height}px;display:block;`;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x20242c);
  root.appendChild(renderer.domElement);

  // The same light as the game's world.
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdbeaff, 0x7c6a4c, 0.95));
  const sun = new THREE.DirectionalLight(0xfff1d6, 3.1);
  const cx = left + span / 2;
  const cz = ((rows - 1) * SPACING_Z) / 2;
  sun.position.set(cx - 14, 26, cz + 16);
  sun.target.position.set(cx, 0, cz);
  sun.castShadow = shadows;
  sun.shadow.mapSize.set(4096, 4096);
  const reach = Math.max(span, rows * SPACING_Z) * 0.75 + 3;
  const sc = sun.shadow.camera;
  sc.left = -reach;
  sc.right = reach;
  sc.top = reach;
  sc.bottom = -reach;
  sc.near = 1;
  sc.far = 90;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const fow = new FogOfWar(1, 1);
  (fow.tex.image.data as Uint8Array)[0] = 255; // everything in the lab is in plain view
  fow.tex.needsUpdate = true;
  fow.setFx(q.get('quality') === 'low' ? 0 : 1);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(span + 8, rows * SPACING_Z + 8).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0x6f9a52 }),
  );
  ground.position.set(cx, 0, cz);
  ground.receiveShadow = true;
  scene.add(ground);

  const pools = new Map<string, { fig: Figure; pool: FigurePool; tools: Record<string, Pool> }>();
  // Tools are rigid things like any other in the world, drawn with the world's plain material.
  const plain = fow.apply(new THREE.MeshLambertMaterial({ vertexColors: true }), {});
  for (const unit of units) {
    const fig = figures[unit];
    const look = figureLook(fow, fig);
    const tools: Record<string, Pool> = {};
    for (const name in fig.tools) tools[name] = new Pool(scene, fig.tools[name].geo, plain, 16, false, shadows);
    pools.set(unit, { fig, tools, pool: new FigurePool(scene, lite ? fig.lite : fig.geo, look.mat, shadows ? look.depth : null, 16) });
  }

  // An orthographic view from the front and above, as the game looks at its units.
  const halfW = span / 2 + 0.2;
  const halfH = halfW * (height / width);
  const cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 200);
  const look = new THREE.Vector3(cx, lift, cz);
  cam.position.set(cx, lift + Math.sin(tilt) * 60, cz + Math.cos(tilt) * 60);
  cam.lookAt(look);

  const m = new THREE.Matrix4();
  const m2 = new THREE.Matrix4();
  const m3 = new THREE.Matrix4();
  const s = new THREE.Vector3(1.25, 1.25, 1.25);
  const start = performance.now();
  const draw = () => {
    const time = (performance.now() - start) / 1000;
    fow.setTime(time);
    for (const { pool, tools } of pools.values()) {
      pool.begin();
      for (const name in tools) tools[name].begin();
    }
    for (const c of cells) {
      const { fig, pool, tools } = pools.get(c.unit)!;
      const clip = fig.baked.clips[c.clip];
      const u = c.u >= 0 ? c.u : clip.loop ? time / clip.secs : Math.min(1, (time % (clip.secs + 0.8)) / clip.secs);
      m.makeRotationY(yaw).scale(s).setPosition(c.x, 0, c.z);
      const f = frameOf(clip, u);
      pool.add(m, color, f, f, 0);
      // The tool the clip has in hand rides on its bone.
      const tool = tools[clip.tool];
      if (tool) tool.add(m3.multiplyMatrices(m, boneMatrix(fig.baked, f, fig.tools[clip.tool].bone, m2)));
    }
    for (const { pool, tools } of pools.values()) {
      pool.end();
      for (const name in tools) tools[name].end();
    }
    renderer.render(scene, cam);
    requestAnimationFrame(draw);
  };
  draw();

  (window as unknown as { __lab: unknown }).__lab = { figures, cells, renderer, clipOf };
}
