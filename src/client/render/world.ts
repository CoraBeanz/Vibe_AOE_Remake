// The 3D view of a game: terrain, resources, units, buildings, projectiles,
// effects and the 2D overlay (health bars). It only READS the simulation
// state; it never changes it.

import * as THREE from 'three';
import {
  ACT_BUILD, ACT_GATHER, ACT_MOVE, BUILDINGS, Entity, GameState, K_BUILDING, K_UNIT, maxHpOf, PLAYER_COLORS,
  RT_BERRY, RT_GOLD, RT_NONE, RT_STONE, RT_TREE, SimEvent, statsOf, T_DIRT, T_GRASS, T_ROCK, T_SAND, T_VOID, T_WATER,
  TICK_RATE, UNITS, Vision, FOOD, WOOD, GOLD,
} from '../../sim';
import { hash2, noise2 } from '../../sim/dmath';
import type { QualityProfile } from '../settings';
import { FogOfWar } from './fow';
import { getModels, Models } from './models';
import { Pool } from './pool';

/** Units are drawn a little larger than their collision size so they read well from above. */
const UNIT_SCALE = 1.25;
/** Upper bounds on queued effects, so a burst of events can never swamp a frame. */
const MAX_DYING = 300;
const MAX_PARTICLES = 1200;
const CHUNK = 16;

export interface Ghost {
  id: number;
  type: string;
  owner: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  size: number;
  built: boolean;
  frac: number;
}

export interface FrameInput {
  state: GameState;
  alpha: number;
  dt: number;
  time: number;
  localPlayer: number;
  team: number;
  vision: Vision;
  selection: Set<number>;
  ghosts: Map<number, Ghost>;
  placing: { type: string; tx: number; ty: number; ok: boolean } | null;
  /** Local player's colour slot, for the placement ghost. */
  color: number;
  /** Centre of a resource tile being inspected (drawn with a ring), or null. */
  mark: { x: number; z: number } | null;
}

export interface PickResult {
  kind: 'unit' | 'building' | 'res' | 'ground';
  entity?: Entity;
  tile?: number;
  x: number;
  y: number;
}

interface UnitRS {
  angle: number;
  walk: number;
  lx: number;
  lz: number;
  stamp: number;
}

interface Dying {
  k: number;
  type: string;
  color: number;
  x: number;
  z: number;
  angle: number;
  t: number;
}

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; max: number; size: number; color: number;
}

interface Marker {
  x: number; z: number; t: number; color: number; life: number;
}

interface Bar {
  x: number; y: number; z: number; frac: number; w: number; kind: number; rank: number;
}

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  /** Desired values (eased toward each frame). */
  tx = 0;
  tz = 0;
  dist = 34;
  yaw = 0;
  private cx = 0;
  private cz = 0;
  private cdist = 34;
  private cyaw = 0;
  readonly pitch = 0.92;
  minDist = 12;
  maxDist = 75;
  private mapW: number;
  private mapH: number;

  constructor(mapW: number, mapH: number) {
    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 500);
    this.mapW = mapW;
    this.mapH = mapH;
  }

  jump(x: number, z: number): void {
    this.tx = this.cx = x;
    this.tz = this.cz = z;
    this.clampTarget();
  }

  private clampTarget(): void {
    this.tx = Math.min(this.mapW, Math.max(0, this.tx));
    this.tz = Math.min(this.mapH, Math.max(0, this.tz));
  }

  /** Keep the target inside the map (after setting tx / tz directly). */
  clamp(): void {
    this.clampTarget();
  }

  /** Move the view immediately, with no easing (dragging the ground). */
  shift(dx: number, dz: number): void {
    const x = Math.min(this.mapW, Math.max(0, this.tx + dx));
    const z = Math.min(this.mapH, Math.max(0, this.tz + dz));
    this.cx += x - this.tx;
    this.cz += z - this.tz;
    this.tx = x;
    this.tz = z;
  }

  /** Pan in screen-relative directions (right, forward), in tiles. */
  pan(right: number, forward: number): void {
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    this.tx += right * c - forward * s;
    this.tz += -right * s - forward * c;
    this.clampTarget();
  }

  zoom(factor: number): void {
    this.dist = Math.min(this.maxDist, Math.max(this.minDist, this.dist * factor));
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 14);
    this.cx += (this.tx - this.cx) * k;
    this.cz += (this.tz - this.cz) * k;
    this.cdist += (this.dist - this.cdist) * k;
    this.cyaw += (this.yaw - this.cyaw) * k;
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    this.camera.position.set(
      this.cx + Math.sin(this.cyaw) * cp * this.cdist,
      sp * this.cdist,
      this.cz + Math.cos(this.cyaw) * cp * this.cdist,
    );
    this.camera.lookAt(this.cx, 0, this.cz);
    this.camera.updateMatrixWorld();
  }

  get targetX(): number { return this.cx; }
  get targetZ(): number { return this.cz; }
  get distance(): number { return this.cdist; }
}

const TERRAIN_COLORS: Record<number, number> = {
  [T_GRASS]: 0x5f9c3e,
  [T_DIRT]: 0x8d7748,
  [T_SAND]: 0xd3c184,
  [T_WATER]: 0x4d7d6e,
  [T_ROCK]: 0x777772,
  [T_VOID]: 0x05060a,
};

export class WorldRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly rig: CameraRig;
  readonly fow: FogOfWar;
  readonly canvas: HTMLCanvasElement;
  private overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private models: Models;
  private mat: THREE.MeshLambertMaterial;
  private sun: THREE.DirectionalLight;
  private unitPools: Record<string, Pool[]> = {};
  private bPools: Record<string, { base: Pool; team: Pool }> = {};
  private propPools: Record<string, Pool> = {};
  private ringPool: Pool;
  /** Thinner ring for buildings (a scaled-up unit ring would be a fat band). */
  private bRingPool: Pool;
  private markerPool: Pool;
  private particlePool: Pool;
  /** Cheap soft ground shadows (round for units, square for buildings), used when real shadow maps are off. */
  private blobPool: Pool;
  private blobSqPool: Pool;
  private blobSqMat: THREE.MeshBasicMaterial;
  private quality: QualityProfile;
  private ground!: THREE.Mesh;
  private apron!: THREE.Mesh;
  private ringMat: THREE.MeshBasicMaterial;
  private partMat: THREE.MeshLambertMaterial;
  private blobMat: THREE.MeshBasicMaterial;
  private ndc = new THREE.Vector2();
  private va = new THREE.Vector3();
  private vb = new THREE.Vector3();
  private col2 = new THREE.Color();
  private rs = new Map<number, UnitRS>();
  private stamp = 0;
  private dying: Dying[] = [];
  private particles: Particle[] = [];
  private markers: Marker[] = [];
  private bars: Bar[] = [];
  private chunkMeshes = new Map<number, THREE.InstancedMesh[]>();
  private dirtyChunks = new Set<number>();
  private resGroup = new THREE.Group();
  private ghostBase: THREE.Mesh;
  private ghostTeam: THREE.Mesh;
  private ghostMat: THREE.MeshBasicMaterial;
  private water: THREE.Mesh | null = null;
  private width = 1;
  private height = 1;
  private m1 = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private m3 = new THREE.Matrix4();
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private col = new THREE.Color();
  private raycaster = new THREE.Raycaster();
  private state: GameState;
  /** Ground rectangle the camera can see this frame (with a margin); nothing outside it is drawn. */
  private cullMinX = -Infinity;
  private cullMaxX = Infinity;
  private cullMinZ = -Infinity;
  private cullMaxZ = Infinity;

  constructor(container: HTMLElement, state: GameState, quality: QualityProfile) {
    this.state = state;
    this.quality = quality;
    const { w, h } = state.map;
    this.renderer = new THREE.WebGLRenderer({ antialias: quality.antialias, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality.pixelRatio));
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x06080c);
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'world-canvas';
    container.appendChild(this.canvas);
    this.overlay = document.createElement('canvas');
    this.overlay.className = 'world-overlay';
    container.appendChild(this.overlay);
    this.octx = this.overlay.getContext('2d')!;

    this.rig = new CameraRig(w, h);
    this.fow = new FogOfWar(w, h);
    this.models = getModels();
    this.mat = this.fow.apply(new THREE.MeshLambertMaterial({ vertexColors: true }));

    // Lights: a warm sun from the front-left (so the faces turned to the camera are lit and
    // roof slopes and side walls fall into shade) plus a soft sky fill.
    this.scene.add(new THREE.HemisphereLight(0xdbeaff, 0x7c6a4c, 0.95));
    this.sun = new THREE.DirectionalLight(0xfff1d6, 3.1);
    this.sun.castShadow = quality.shadows;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.buildTerrain();
    this.scene.add(this.resGroup);
    for (let cy = 0; cy < Math.ceil(h / CHUNK); cy++) {
      for (let cx = 0; cx < Math.ceil(w / CHUNK); cx++) this.dirtyChunks.add(cy * 1024 + cx);
    }

    for (const key in this.models.units) {
      const model = this.models.units[key];
      this.unitPools[key] = model.parts.map((p) => new Pool(this.scene, p.geo, this.mat, 64, p.tint));
    }
    for (const key in this.models.buildings) {
      const model = this.models.buildings[key];
      this.bPools[key] = {
        base: new Pool(this.scene, model.base, this.mat, 16, false),
        team: new Pool(this.scene, model.team, this.mat, 16, true),
      };
    }
    for (const key of ['arrow', 'boulder', 'carryWood', 'carryFood', 'carryGold', 'carryStone', 'site']) {
      this.propPools[key] = new Pool(this.scene, this.models.props[key], this.mat, 64, false, false);
    }

    const ringGeo = new THREE.RingGeometry(0.82, 1.0, 28);
    ringGeo.rotateX(-Math.PI / 2);
    // Rings lie just above the ground and are hidden by whatever stands in front of them.
    const ringMat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.ringMat = ringMat;
    this.ringPool = new Pool(this.scene, ringGeo, ringMat, 128, true, false);
    this.ringPool.mesh.renderOrder = 5;
    const bRingGeo = new THREE.RingGeometry(0.94, 1.0, 40);
    bRingGeo.rotateX(-Math.PI / 2);
    this.bRingPool = new Pool(this.scene, bRingGeo, ringMat, 16, true, false);
    this.bRingPool.mesh.renderOrder = 5;
    const markGeo = new THREE.RingGeometry(0.7, 1.0, 20);
    markGeo.rotateX(-Math.PI / 2);
    this.markerPool = new Pool(this.scene, markGeo, ringMat, 16, true, false);
    this.markerPool.mesh.renderOrder = 6;
    const partGeo = new THREE.BoxGeometry(1, 1, 1);
    const partMat = this.fow.apply(new THREE.MeshLambertMaterial());
    this.partMat = partMat;
    this.particlePool = new Pool(this.scene, partGeo, partMat, 256, true, false);
    const blobGeo = new THREE.PlaneGeometry(2, 2);
    blobGeo.rotateX(-Math.PI / 2);
    const blobMat = (square: boolean) => new THREE.MeshBasicMaterial({
      map: blobTexture(square), color: 0x000000, transparent: true, opacity: square ? 0.42 : 0.45, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    this.blobMat = blobMat(false);
    this.blobSqMat = blobMat(true);
    this.blobPool = new Pool(this.scene, blobGeo, this.blobMat, 256, false, false);
    this.blobPool.mesh.renderOrder = 2;
    this.blobSqPool = new Pool(this.scene, blobGeo, this.blobSqMat, 64, false, false);
    this.blobSqPool.mesh.renderOrder = 2;

    this.ghostMat = new THREE.MeshBasicMaterial({ color: 0x55ff77, transparent: true, opacity: 0.55, depthWrite: false });
    this.ghostBase = new THREE.Mesh(this.models.buildings.house.base, this.ghostMat);
    this.ghostTeam = new THREE.Mesh(this.models.buildings.house.team, this.ghostMat);
    this.ghostBase.visible = false;
    this.ghostTeam.visible = false;
    this.scene.add(this.ghostBase, this.ghostTeam);

    this.resize();
  }

  /** Apply a graphics quality level (antialiasing only takes effect for a new renderer). */
  setQuality(q: QualityProfile): void {
    const shadowsChanged = q.shadows !== this.quality.shadows;
    this.quality = q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    if (shadowsChanged) {
      this.renderer.shadowMap.enabled = q.shadows;
      this.sun.castShadow = q.shadows;
      // Shadow support is compiled into the shaders: rebuild them.
      this.mat.needsUpdate = true;
      this.partMat.needsUpdate = true;
      if (this.water) (this.water.material as THREE.Material).needsUpdate = true;
    }
    this.resize();
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.overlay.width = Math.round(w * dpr);
    this.overlay.height = Math.round(h * dpr);
    this.overlay.style.width = `${w}px`;
    this.overlay.style.height = `${h}px`;
    this.octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.rig.camera.aspect = w / h;
    this.rig.camera.updateProjectionMatrix();
  }

  // -------------------------------------------------------------------------
  // Static world
  // -------------------------------------------------------------------------

  private buildTerrain(): void {
    const { w, h, terrain } = this.state.map;
    const vw = w + 1;
    const vh = h + 1;
    const pos = new Float32Array(vw * vh * 3);
    const col = new Float32Array(vw * vh * 3);
    const c = new THREE.Color();
    const acc = new THREE.Color();
    let anyWater = false;
    const resT = this.state.map.resT;
    const tileColor = (tx: number, ty: number, out: THREE.Color): boolean => {
      const cx = Math.min(w - 1, Math.max(0, tx));
      const cy = Math.min(h - 1, Math.max(0, ty));
      const t = terrain[cy * w + cx];
      out.setHex(TERRAIN_COLORS[t] ?? 0x5f9c3e);
      const n = noise2(cx * 0.35, cy * 0.35, 11) * 0.5 + hash2(cx, cy, 5) * 0.5;
      const big = noise2(cx * 0.06, cy * 0.06, 77);
      const k = t === T_GRASS ? 0.78 + n * 0.3 + (big - 0.5) * 0.3 : 0.88 + n * 0.2;
      out.multiplyScalar(k);
      if (t === T_GRASS && big > 0.6) out.lerp(c.setHex(0x7da83f), (big - 0.6) * 1.4);
      // Forest floor: darker, mossy ground under the trees (reads as shade even without shadow maps).
      if (resT[cy * w + cx] === RT_TREE) out.multiplyScalar(0.62);
      return t === T_WATER;
    };
    for (let vy = 0; vy < vh; vy++) {
      for (let vx = 0; vx < vw; vx++) {
        const i = vy * vw + vx;
        let water = 0;
        let r = 0;
        let g = 0;
        let b = 0;
        for (let oy = -1; oy <= 0; oy++) {
          for (let ox = -1; ox <= 0; ox++) {
            if (tileColor(vx + ox, vy + oy, acc)) water++;
            r += acc.r;
            g += acc.g;
            b += acc.b;
          }
        }
        if (water > 0) anyWater = true;
        pos[i * 3] = vx;
        pos[i * 3 + 1] = water === 4 ? -0.55 : water > 0 ? -0.18 : 0;
        pos[i * 3 + 2] = vy;
        col[i * 3] = r / 4;
        col[i * 3 + 1] = g / 4;
        col[i * 3 + 2] = b / 4;
      }
    }
    const idx = new Uint32Array(w * h * 6);
    let k = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const a = y * vw + x;
        idx[k++] = a;
        idx[k++] = a + vw;
        idx[k++] = a + 1;
        idx[k++] = a + 1;
        idx[k++] = a + vw;
        idx[k++] = a + vw + 1;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(geo, this.mat);
    ground.receiveShadow = true;
    this.ground = ground;
    this.scene.add(ground);

    if (anyWater) {
      const wgeo = new THREE.PlaneGeometry(w, h);
      wgeo.rotateX(-Math.PI / 2);
      wgeo.translate(w / 2, -0.1, h / 2);
      const wmat = this.fow.apply(new THREE.MeshLambertMaterial({ color: 0x3f8fc4, transparent: true, opacity: 0.78 }));
      this.water = new THREE.Mesh(wgeo, wmat);
      this.water.receiveShadow = true;
      this.scene.add(this.water);
    }
    // Dark apron so the camera never looks into nothing at the map edge.
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(w + 400, h + 400), new THREE.MeshBasicMaterial({ color: 0x06080c }));
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(w / 2, -0.7, h / 2);
    this.apron = apron;
    this.scene.add(apron);
  }

  /** Mark the chunk containing a tile for rebuild (a resource changed). */
  resourceChanged(tile: number): void {
    const w = this.state.map.w;
    const tx = tile % w;
    const ty = Math.floor(tile / w);
    this.dirtyChunks.add(Math.floor(ty / CHUNK) * 1024 + Math.floor(tx / CHUNK));
  }

  private rebuildChunk(key: number): void {
    const old = this.chunkMeshes.get(key);
    if (old) {
      for (const m of old) {
        this.resGroup.remove(m);
        m.dispose();
      }
    }
    const { w, h, resT } = this.state.map;
    const cx = key % 1024;
    const cy = Math.floor(key / 1024);
    const lists: Record<string, number[]> = { treeA: [], treeB: [], berry: [], gold: [], stone: [] };
    for (let ty = cy * CHUNK; ty < Math.min(h, (cy + 1) * CHUNK); ty++) {
      for (let tx = cx * CHUNK; tx < Math.min(w, (cx + 1) * CHUNK); tx++) {
        const t = resT[ty * w + tx];
        if (t === RT_NONE) continue;
        const i = ty * w + tx;
        if (t === RT_TREE) lists[hash2(tx, ty, 3) > 0.42 ? 'treeA' : 'treeB'].push(i);
        else if (t === RT_BERRY) lists.berry.push(i);
        else if (t === RT_GOLD) lists.gold.push(i);
        else if (t === RT_STONE) lists.stone.push(i);
      }
    }
    const meshes: THREE.InstancedMesh[] = [];
    const m = this.m1;
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (const name in lists) {
      const list = lists[name];
      if (list.length === 0) continue;
      const mesh = new THREE.InstancedMesh(this.models.props[name], this.mat, list.length);
      const tree = name.startsWith('tree');
      for (let j = 0; j < list.length; j++) {
        const i = list[j];
        const tx = i % w;
        const ty = Math.floor(i / w);
        const jit = tree ? 0.18 : 0.08;
        p.set(tx + 0.5 + (hash2(tx, ty, 1) - 0.5) * 2 * jit, 0, ty + 0.5 + (hash2(tx, ty, 2) - 0.5) * 2 * jit);
        q.setFromAxisAngle(up, hash2(tx, ty, 4) * Math.PI * 2);
        const sc = tree ? 0.85 + hash2(tx, ty, 6) * 0.45 : 0.9 + hash2(tx, ty, 6) * 0.3;
        s.set(sc, tree ? sc * (0.9 + hash2(tx, ty, 7) * 0.3) : sc, sc);
        m.compose(p, q, s);
        mesh.setMatrixAt(j, m);
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.resGroup.add(mesh);
      meshes.push(mesh);
    }
    this.chunkMeshes.set(key, meshes);
  }

  // -------------------------------------------------------------------------
  // Events -> effects
  // -------------------------------------------------------------------------

  /**
   * `fx` false keeps the world in step (resources) but queues no effects: used
   * while the game is run ahead with nothing drawn in between.
   */
  onEvents(events: SimEvent[], state: GameState, vision: Vision, fx = true): void {
    for (const ev of events) {
      if (ev.t === 'res') {
        this.resourceChanged(ev.tile);
        continue;
      }
      if (!fx) continue;
      switch (ev.t) {
        case 'death': {
          if (this.dying.length >= MAX_DYING || !vision.isVisible(ev.x, ev.y)) break;
          const color = ev.owner >= 0 ? PLAYER_COLORS[state.players[ev.owner].color] : 0xdddddd;
          const r = this.rs.get(ev.id);
          this.dying.push({ k: ev.k, type: ev.type, color, x: ev.x, z: ev.y, angle: r ? r.angle : 0, t: 0 });
          if (ev.k === K_BUILDING) {
            const size = BUILDINGS[ev.type].size;
            this.burst(ev.x, 0.5, ev.y, 10 + size * 8, 0x8a7a66, size * 0.5, 2.2, 0.16);
          }
          break;
        }
        case 'strike':
          if (vision.isVisible(ev.x, ev.y)) this.burst(ev.x, 0.6, ev.y, 2, 0xfff0c0, 0.1, 1.6, 0.05);
          break;
        case 'impact':
          if (vision.isVisible(ev.x, ev.y)) this.burst(ev.x, 0.2, ev.y, 14, 0x7a6a50, ev.splash * 0.5, 2.6, 0.13);
          break;
      }
    }
  }

  private burst(x: number, y: number, z: number, n: number, color: number, spread: number, speed: number, size: number): void {
    // Short-lived, so one that starts out of view is never seen.
    if (this.particles.length >= MAX_PARTICLES || this.outOfView(x, z, 2)) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * spread;
      const sp = speed * (0.4 + Math.random() * 0.6);
      this.particles.push({
        x: x + Math.cos(a) * r, y: y + Math.random() * 0.3, z: z + Math.sin(a) * r,
        vx: Math.cos(a) * sp * 0.5, vy: sp, vz: Math.sin(a) * sp * 0.5,
        life: 0, max: 0.5 + Math.random() * 0.5, size: size * (0.6 + Math.random() * 0.8), color,
      });
    }
  }

  /** Flash a ring on the ground where a command was issued. With a `life` of seconds it keeps pulsing: a team signal. */
  addMarker(x: number, z: number, color: number, life = 0.45): void {
    this.markers.push({ x, z, t: 0, color, life });
  }

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------

  frame(f: FrameInput): void {
    const { state, alpha, dt, time, vision, team, selection } = f;
    this.state = state;
    this.stamp++;
    this.rig.update(dt);
    this.updateCull();
    const minX = this.cullMinX;
    const maxX = this.cullMaxX;
    const minZ = this.cullMinZ;
    const maxZ = this.cullMaxZ;

    // Sun follows the view so shadows stay sharp around the camera.
    const tx = this.rig.targetX;
    const tz = this.rig.targetZ;
    const span = Math.min(70, Math.max(22, this.rig.distance * 0.85));
    this.sun.position.set(tx - 19, 37, tz + 28);
    this.sun.target.position.set(tx, 0, tz);
    const sc = this.sun.shadow.camera as THREE.OrthographicCamera;
    if (sc.right !== span) {
      sc.left = -span;
      sc.right = span;
      sc.top = span;
      sc.bottom = -span;
      sc.near = 1;
      sc.far = 140;
      sc.updateProjectionMatrix();
    }

    if (this.dirtyChunks.size > 0) {
      let budget = 12;
      for (const key of this.dirtyChunks) {
        this.rebuildChunk(key);
        this.dirtyChunks.delete(key);
        if (--budget <= 0) break;
      }
    }

    this.fow.update(vision, Math.min(1, dt * 7));

    for (const key in this.unitPools) for (const p of this.unitPools[key]) p.begin();
    for (const key in this.bPools) {
      this.bPools[key].base.begin();
      this.bPools[key].team.begin();
    }
    for (const key in this.propPools) this.propPools[key].begin();
    this.ringPool.begin();
    this.bRingPool.begin();
    this.markerPool.begin();
    this.particlePool.begin();
    this.blobPool.begin();
    this.blobSqPool.begin();
    this.bars.length = 0;
    const blobs = !this.quality.shadows;

    const teams = state.rt.teams;
    const players = state.players;
    for (const e of state.ents) {
      if (e.dead) continue;
      const mine = e.owner >= 0 && teams[e.owner] === team;
      const selected = selection.has(e.id);
      if (e.k === K_UNIT) {
        const x = e.px + (e.x - e.px) * alpha;
        const z = e.py + (e.y - e.py) * alpha;
        if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
        if (!mine && !vision.isVisible(x, z)) continue;
        const color = e.owner >= 0 ? PLAYER_COLORS[players[e.owner].color] : 0xdddddd;
        this.drawUnit(e, x, z, color, alpha, dt, time);
        const model = this.models.units[e.type];
        if (!model) continue;
        if (blobs) this.blob(x + 0.05, z - 0.04, UNITS[e.type].radius * 1.4 + 0.1);
        const maxHp = maxHpOf(state, e);
        if (selected) this.ring(x, z, UNITS[e.type].radius * 1.7 + 0.12, e.owner === f.localPlayer ? 0x7dff8a : mine ? 0xffe066 : 0xff5a4d);
        if (selected || e.hp < maxHp) {
          this.bars.push({ x, y: model.height * UNIT_SCALE + 0.15, z, frac: e.hp / maxHp, w: 26, kind: mine ? 0 : 1, rank: e.rank });
        }
      } else {
        if (e.x + e.size < minX || e.x - e.size > maxX || e.y + e.size < minZ || e.y - e.size > maxZ) continue;
        let visible = mine;
        if (!visible) visible = buildingVisible(vision, e.tx, e.ty, e.size);
        if (!visible) continue; // drawn from the ghost list instead, if remembered
        const st = statsOf(state, e);
        const frac = e.built ? 1 : Math.min(1, e.bp / st.time);
        this.drawBuilding(e.type, e.x, e.y, this.buildingColor(e), e.built, frac, e.size);
        if (blobs && !BUILDINGS[e.type].walkable) this.blobSq(e.x + 0.1 * e.size, e.y - 0.08 * e.size, e.size * 0.78);
        const maxHp = st.hp;
        if (selected) {
          this.m1.makeScale(e.size * 0.74, 1, e.size * 0.74);
          this.m1.setPosition(e.x, 0.05, e.y);
          this.bRingPool.add(this.m1, e.owner === f.localPlayer ? 0x7dff8a : mine || e.owner < 0 ? 0xffe066 : 0xff5a4d);
          // Rally point of a selected production building.
          if (e.owner === f.localPlayer && e.rx >= 0) {
            const pulse = 0.34 + Math.sin(time * 5) * 0.05;
            this.m1.makeScale(pulse, 1, pulse);
            this.m1.setPosition(e.rx, 0.07, e.ry);
            this.markerPool.add(this.m1, 0x66c8ff);
          }
        }
        const inv = BUILDINGS[e.type].invulnerable;
        if (!inv && (selected || e.hp < maxHp)) {
          this.bars.push({
            x: e.x, y: this.models.buildings[e.type].height + 0.3, z: e.y, frac: e.hp / maxHp,
            w: 20 + e.size * 12, kind: !e.built ? 2 : mine ? 0 : 1, rank: 0,
          });
        }
      }
    }
    // Remembered enemy buildings that are currently under fog.
    for (const g of f.ghosts.values()) {
      if (g.x + g.size < minX || g.x - g.size > maxX || g.y + g.size < minZ || g.y - g.size > maxZ) continue;
      const live = state.rt.byId.get(g.id);
      if (live && !live.dead && buildingVisible(vision, g.tx, g.ty, g.size)) continue;
      const color = g.owner >= 0 ? PLAYER_COLORS[players[g.owner].color] : 0xdddddd;
      this.drawBuilding(g.type, g.x, g.y, color, g.built, g.frac, g.size);
      if (blobs && !BUILDINGS[g.type]?.walkable) this.blobSq(g.x + 0.1 * g.size, g.y - 0.08 * g.size, g.size * 0.78);
    }

    this.drawDying(dt);
    this.drawProjectiles(state, alpha, vision);
    this.drawParticles(dt);
    this.drawMarkers(dt);
    if (f.mark) {
      this.m1.makeScale(0.62, 1, 0.62);
      this.m1.setPosition(f.mark.x, 0.05, f.mark.z);
      this.bRingPool.add(this.m1, 0xffe066);
    }

    // Placement ghost.
    if (f.placing) {
      const model = this.models.buildings[f.placing.type];
      const size = BUILDINGS[f.placing.type].size;
      this.ghostBase.geometry = model.base;
      this.ghostTeam.geometry = model.team;
      this.ghostMat.color.setHex(f.placing.ok ? 0x66ff88 : 0xff5544);
      const gx = f.placing.tx + size / 2;
      const gz = f.placing.ty + size / 2;
      this.ghostBase.position.set(gx, 0.02, gz);
      this.ghostTeam.position.set(gx, 0.02, gz);
      this.ghostBase.visible = true;
      this.ghostTeam.visible = true;
    } else {
      this.ghostBase.visible = false;
      this.ghostTeam.visible = false;
    }

    for (const key in this.unitPools) for (const p of this.unitPools[key]) p.end();
    for (const key in this.bPools) {
      this.bPools[key].base.end();
      this.bPools[key].team.end();
    }
    for (const key in this.propPools) this.propPools[key].end();
    this.ringPool.end();
    this.bRingPool.end();
    this.markerPool.end();
    this.particlePool.end();
    this.blobPool.end();
    this.blobSqPool.end();

    if (this.water) this.water.position.y = Math.sin(time * 0.8) * 0.02;

    this.renderer.render(this.scene, this.rig.camera);
    this.drawOverlay();

    // Forget render state of units that no longer exist.
    if (this.stamp % 120 === 0) {
      for (const [id, r] of this.rs) if (r.stamp < this.stamp - 60) this.rs.delete(id);
    }
  }

  private buildingColor(e: Entity): number {
    const players = this.state.players;
    if (e.type === 'waystone') {
      if (e.owner >= 0) return PLAYER_COLORS[players[e.owner].color];
      if (e.capBy >= 0 && e.cap > 0 && players[e.capBy]) {
        // Being claimed: the crystal fills with the claimant's colour.
        const neutral = this.col.setHex(0xe8e2d0);
        const c = this.col2.setHex(PLAYER_COLORS[players[e.capBy].color]);
        return neutral.lerp(c, Math.min(1, e.cap / 100)).getHex();
      }
      return 0xe8e2d0;
    }
    return e.owner >= 0 ? PLAYER_COLORS[players[e.owner].color] : 0xdddddd;
  }

  private ring(x: number, z: number, r: number, color: number): void {
    this.m1.makeScale(r, 1, r);
    this.m1.setPosition(x, 0.05, z);
    this.ringPool.add(this.m1, color);
  }

  private blob(x: number, z: number, r: number): void {
    this.m1.makeScale(r, 1, r);
    this.m1.setPosition(x, 0.03, z);
    this.blobPool.add(this.m1);
  }

  private blobSq(x: number, z: number, r: number): void {
    this.m1.makeScale(r, 1, r);
    this.m1.setPosition(x, 0.03, z);
    this.blobSqPool.add(this.m1);
  }

  private drawBuilding(type: string, x: number, z: number, color: number, built: boolean, frac: number, size: number): void {
    const pools = this.bPools[type];
    if (!pools) return;
    if (!built) {
      // A building site: a staked-out plot from which the building rises as work goes on.
      this.m1.makeScale(size, 1, size);
      this.m1.setPosition(x, 0, z);
      this.propPools.site.add(this.m1);
    }
    const sy = built ? 1 : 0.06 + 0.94 * frac;
    this.m1.makeScale(1, sy, 1);
    this.m1.setPosition(x, 0, z);
    pools.base.add(this.m1);
    pools.team.add(this.m1, color);
  }

  /** Work out which part of the ground the camera sees (allocation-free), for culling. */
  /** True when a ground point lies outside what the camera shows (plus `pad` tiles). */
  private outOfView(x: number, z: number, pad: number): boolean {
    return x < this.cullMinX - pad || x > this.cullMaxX + pad || z < this.cullMinZ - pad || z > this.cullMaxZ + pad;
  }

  private updateCull(): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < 4; i++) {
      this.raycaster.setFromCamera(this.ndc.set(i === 0 || i === 3 ? -1 : 1, i < 2 ? 1 : -1), this.rig.camera);
      const ray = this.raycaster.ray;
      if (ray.direction.y >= -1e-4) {
        // Looking at the horizon: no usable rectangle, draw everything.
        this.cullMinX = this.cullMinZ = -Infinity;
        this.cullMaxX = this.cullMaxZ = Infinity;
        return;
      }
      const t = -ray.origin.y / ray.direction.y;
      const x = ray.origin.x + ray.direction.x * t;
      const z = ray.origin.z + ray.direction.z * t;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    // Tall things just below the bottom edge still reach into view, hence the larger margin there.
    this.cullMinX = minX - 3;
    this.cullMaxX = maxX + 3;
    this.cullMinZ = minZ - 3;
    this.cullMaxZ = maxZ + 6;
  }

  private drawUnit(e: Entity, x: number, z: number, color: number, alpha: number, dt: number, time: number): void {
    const model = this.models.units[e.type];
    const pools = this.unitPools[e.type];
    if (!model || !pools) return;
    let r = this.rs.get(e.id);
    const target = Math.atan2(e.dx, e.dy);
    if (!r) {
      r = { angle: target, walk: (e.id * 1.7) % 6.28, lx: x, lz: z, stamp: this.stamp };
      this.rs.set(e.id, r);
    }
    r.stamp = this.stamp;
    // Turn smoothly toward the facing direction.
    let da = target - r.angle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    r.angle += da * Math.min(1, dt * 16);
    const moved = Math.hypot(x - r.lx, z - r.lz);
    r.lx = x;
    r.lz = z;
    const moving = e.act === ACT_MOVE && moved > 1e-4;
    if (moving) r.walk += moved * (model.mounted ? 6.5 : 10.5);

    const def = UNITS[e.type];
    let leg = 0;
    let bob = 0;
    let arm = 0;
    let armZ = 0;
    if (moving) {
      leg = Math.sin(r.walk) * (model.mounted ? 0.55 : 0.7);
      bob = Math.abs(Math.sin(r.walk)) * (model.mounted ? 0.05 : 0.03);
      arm = model.attack === 'ram' || model.attack === 'lob' ? 0 : -leg * 0.6;
    }
    // Attack animation, driven by the unit's windup and cooldown timers.
    const windupTicks = Math.max(1, Math.round(def.windup * TICK_RATE));
    const reloadTicks = Math.round(statsOf(this.state, e).reload * TICK_RATE);
    const sinceHit = reloadTicks - e.cd + alpha; // ticks since the last strike
    if (e.wind > 0) {
      const p = Math.min(1, 1 - (e.wind - alpha) / windupTicks);
      if (model.attack === 'swing' || model.attack === 'throw') arm = -0.4 - p * 2.0;
      else if (model.attack === 'aim') arm = -1.45;
      else if (model.attack === 'ram') armZ = -0.35 * p;
      else arm = 0.25 * p;
    } else if (e.cd > 0 && sinceHit < 6) {
      const p = sinceHit / 6;
      if (model.attack === 'swing' || model.attack === 'throw') arm = -2.4 + Math.min(1, p * 2.2) * 3.0 - Math.max(0, p - 0.45) * 1.1;
      else if (model.attack === 'aim') arm = -1.45 * (1 - p);
      else if (model.attack === 'ram') armZ = -0.35 + Math.min(1, p * 3) * 0.75 - Math.max(0, p - 0.33) * 0.6;
      else arm = 0.25 - Math.min(1, p * 2.5) * 1.75 + Math.max(0, p - 0.4) * 2.5;
    } else if (e.act === ACT_GATHER) {
      arm = -1.25 + Math.sin(time * 8 + e.id) * 0.95;
    } else if (e.act === ACT_BUILD) {
      arm = -1.0 + Math.sin(time * 12 + e.id) * 0.7;
    }

    const base = this.m1;
    base.makeRotationY(r.angle);
    base.scale(this.v1.set(UNIT_SCALE, UNIT_SCALE, UNIT_SCALE));
    base.setPosition(x, bob, z);
    for (let i = 0; i < model.parts.length; i++) {
      const part = model.parts[i];
      let a = 0;
      let dz = 0;
      if (part.kind === 'legL') a = leg;
      else if (part.kind === 'legR') a = -leg;
      else if (part.kind === 'arm') { a = arm; dz = armZ; }
      if (a === 0 && dz === 0) {
        pools[i].add(base, color);
        continue;
      }
      const local = this.m2;
      if (a !== 0) {
        const py = part.pivot[1];
        const pz = part.pivot[2];
        const c = Math.cos(a);
        const s = Math.sin(a);
        local.makeRotationX(a);
        local.setPosition(0, py - (py * c - pz * s), pz - (py * s + pz * c) + dz);
      } else {
        local.makeTranslation(0, 0, dz);
      }
      this.m3.multiplyMatrices(base, local);
      pools[i].add(this.m3, color);
    }
    // What a villager is carrying, on their back.
    if (e.carry > 0 && def.canGather) {
      const key = e.carryT === WOOD ? 'carryWood' : e.carryT === FOOD ? 'carryFood' : e.carryT === GOLD ? 'carryGold' : 'carryStone';
      this.m2.makeTranslation(0, 0.5, -0.14);
      this.m3.multiplyMatrices(base, this.m2);
      this.propPools[key].add(this.m3);
    }
  }

  private drawDying(dt: number): void {
    let keep = 0;
    for (const d of this.dying) {
      d.t += dt;
      if (d.k === K_UNIT) {
        if (d.t > 2.2) continue;
        const model = this.models.units[d.type];
        const pools = this.unitPools[d.type];
        if (!model) continue;
        this.dying[keep++] = d;
        if (this.outOfView(d.x, d.z, 1)) continue;
        const fall = Math.min(1, d.t / 0.35) * (Math.PI / 2);
        const sink = Math.max(0, d.t - 1.2) * 0.35;
        this.m1.makeRotationY(d.angle);
        this.m2.makeRotationX(-fall);
        this.m1.multiply(this.m2);
        this.m1.scale(this.v1.set(UNIT_SCALE, UNIT_SCALE, UNIT_SCALE));
        this.m1.setPosition(d.x, 0.08 - sink, d.z);
        for (let i = 0; i < model.parts.length; i++) pools[i].add(this.m1, d.color);
      } else {
        if (d.t > 0.7) continue;
        const pools = this.bPools[d.type];
        if (!pools) continue;
        this.dying[keep++] = d;
        if (this.outOfView(d.x, d.z, 3)) continue;
        const sy = Math.max(0.02, 1 - d.t / 0.7);
        this.m1.makeScale(1, sy, 1);
        this.m1.setPosition(d.x, 0, d.z);
        pools.base.add(this.m1);
        pools.team.add(this.m1, d.color);
      }
    }
    this.dying.length = keep;
  }

  private drawProjectiles(state: GameState, alpha: number, vision: Vision): void {
    const up = this.v2.set(0, 1, 0);
    const a = this.va;
    const b = this.vb;
    for (const p of state.projs) {
      const f0 = Math.min(1, (p.t + alpha) / p.dur);
      const f1 = Math.min(1, f0 + 0.04);
      const len = Math.hypot(p.tx - p.sx, p.ty - p.sy);
      const arc = Math.min(3.2, len * (p.splash > 0 ? 0.32 : 0.16));
      const at = (f: number, out: THREE.Vector3) =>
        out.set(p.sx + (p.tx - p.sx) * f, 0.75 * (1 - f) + 0.3 * f + arc * 4 * f * (1 - f), p.sy + (p.ty - p.sy) * f);
      at(f0, a);
      if (a.x < this.cullMinX || a.x > this.cullMaxX || a.z < this.cullMinZ || a.z > this.cullMaxZ) continue;
      if (!vision.isVisible(a.x, a.z)) continue;
      at(f1, b);
      this.m1.lookAt(b, a, up);
      this.m1.setPosition(a);
      this.propPools[p.splash > 0 ? 'boulder' : 'arrow'].add(this.m1);
    }
  }

  private drawParticles(dt: number): void {
    let keep = 0;
    for (const p of this.particles) {
      p.life += dt;
      if (p.life >= p.max) continue;
      p.vy -= 6 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.03) { p.y = 0.03; p.vy = 0; p.vx *= 0.8; p.vz *= 0.8; }
      const s = p.size * (1 - p.life / p.max);
      this.m1.makeScale(s, s, s);
      this.m1.setPosition(p.x, p.y, p.z);
      this.particlePool.add(this.m1, p.color);
      this.particles[keep++] = p;
    }
    this.particles.length = keep;
  }

  private drawMarkers(dt: number): void {
    let keep = 0;
    for (const m of this.markers) {
      m.t += dt;
      if (m.t > m.life) continue;
      if (m.life > 1) {
        // A team signal: a steady ring in the sender's colour and a white one pulsing outwards, easy to find from far out.
        this.m1.makeScale(1.2, 1, 1.2);
        this.m1.setPosition(m.x, 0.08, m.z);
        this.markerPool.add(this.m1, m.color);
        const s = 1.2 + ((m.t * 1.3) % 1) * 2.6;
        this.m1.makeScale(s, 1, s);
        this.m1.setPosition(m.x, 0.07, m.z);
        this.markerPool.add(this.m1, 0xffffff);
      } else {
        const s = 0.2 + (1 - m.t / m.life) * 0.7;
        this.m1.makeScale(s, 1, s);
        this.m1.setPosition(m.x, 0.06, m.z);
        this.markerPool.add(this.m1, m.color);
      }
      this.markers[keep++] = m;
    }
    this.markers.length = keep;
  }

  private drawOverlay(): void {
    const ctx = this.octx;
    ctx.clearRect(0, 0, this.width, this.height);
    const cam = this.rig.camera;
    const v = this.v1;
    const bars = this.bars;
    const n = Math.min(bars.length, 700);
    for (let i = 0; i < n; i++) {
      const b = bars[i];
      v.set(b.x, b.y, b.z).project(cam);
      if (v.z > 1 || v.x < -1.05 || v.x > 1.05 || v.y < -1.05 || v.y > 1.05) continue;
      const sx = (v.x * 0.5 + 0.5) * this.width;
      const sy = (-v.y * 0.5 + 0.5) * this.height;
      const scale = Math.min(1.5, Math.max(0.55, 34 / this.rig.distance));
      const w = b.w * scale;
      const h = 4 * scale;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(sx - w / 2 - 1, sy - 1, w + 2, h + 2);
      const fr = Math.max(0, Math.min(1, b.frac));
      ctx.fillStyle = b.kind === 2 ? '#e8c84a' : b.kind === 1 ? '#e2503f' : fr > 0.5 ? '#4fd15a' : fr > 0.25 ? '#e3c23c' : '#e2503f';
      ctx.fillRect(sx - w / 2, sy, w * fr, h);
      if (b.rank > 0) {
        ctx.fillStyle = '#ffd95a';
        for (let r = 0; r < b.rank; r++) {
          ctx.beginPath();
          ctx.arc(sx - w / 2 + 3 + r * 7 * scale, sy - 5 * scale, 2.4 * scale, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Picking
  // -------------------------------------------------------------------------

  /** Screen position (CSS px) of a world point, or null if behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    const v = this.v1.set(x, y, z).project(this.rig.camera);
    if (v.z > 1) return null;
    return { x: (v.x * 0.5 + 0.5) * this.width, y: (-v.y * 0.5 + 0.5) * this.height };
  }

  private setRay(sx: number, sy: number): THREE.Ray {
    this.raycaster.setFromCamera(this.ndc.set((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1), this.rig.camera);
    return this.raycaster.ray;
  }

  /** Where a screen point hits the ground plane (sim coords), or null. */
  groundAt(sx: number, sy: number): { x: number; y: number } | null {
    const ray = this.setRay(sx, sy);
    if (ray.direction.y >= -1e-4) return null;
    const t = -ray.origin.y / ray.direction.y;
    return { x: ray.origin.x + ray.direction.x * t, y: ray.origin.z + ray.direction.z * t };
  }

  /**
   * What is under a screen point: nearest unit first, then buildings and
   * resources (found by marching the view ray down through tile columns),
   * then bare ground. `canSee` filters entities hidden by fog.
   */
  pick(sx: number, sy: number, state: GameState, canSee: (e: Entity) => boolean): PickResult | null {
    const ground = this.groundAt(sx, sy);
    if (!ground) return null;
    let best: Entity | null = null;
    let bestD = 1e18;
    const pxPerTile = this.height / (2 * Math.tan((this.rig.camera.fov * Math.PI) / 360) * this.rig.distance);
    for (const e of state.ents) {
      if (e.k !== K_UNIT || e.dead) continue;
      if (Math.abs(e.x - ground.x) > 4 || Math.abs(e.y - ground.y) > 5) continue;
      if (!canSee(e)) continue;
      const model = this.models.units[e.type];
      const p = this.project(e.x, model.height * UNIT_SCALE * 0.45, e.y);
      if (!p) continue;
      const d = Math.hypot(p.x - sx, (p.y - sy) * 0.75);
      const lim = Math.max(12, (UNITS[e.type].radius * UNIT_SCALE + 0.22) * pxPerTile);
      if (d < lim && d < bestD) { bestD = d; best = e; }
    }
    if (best) return { kind: 'unit', entity: best, x: ground.x, y: ground.y };
    // March the ray from above the tallest object down to the ground.
    const ray = this.raycaster.ray;
    const { w, h, resT } = state.map;
    const bgrid = state.rt.bgrid;
    const top = 3.8;
    const t0 = (top - ray.origin.y) / ray.direction.y;
    const t1 = -ray.origin.y / ray.direction.y;
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const t = t0 + ((t1 - t0) * i) / steps;
      const px = ray.origin.x + ray.direction.x * t;
      const py = ray.origin.y + ray.direction.y * t;
      const pz = ray.origin.z + ray.direction.z * t;
      const tx = Math.floor(px);
      const ty = Math.floor(pz);
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      const ti = ty * w + tx;
      const bid = bgrid[ti];
      if (bid) {
        const b = state.rt.byId.get(bid);
        if (b && !b.dead && canSee(b)) {
          const hgt = this.models.buildings[b.type].height * (b.built ? 1 : 0.35);
          if (py <= Math.max(0.3, hgt)) return { kind: 'building', entity: b, x: ground.x, y: ground.y };
        }
      }
      const rt = resT[ti];
      if (rt !== RT_NONE && py <= (rt === RT_TREE ? 1.7 : 0.7)) return { kind: 'res', tile: ti, x: ground.x, y: ground.y };
    }
    return { kind: 'ground', x: ground.x, y: ground.y };
  }

  /** Own units whose screen position falls inside a rectangle (CSS px). */
  unitsInRect(x0: number, y0: number, x1: number, y1: number, state: GameState, owner: number): Entity[] {
    const out: Entity[] = [];
    const minX = Math.min(x0, x1);
    const maxX = Math.max(x0, x1);
    const minY = Math.min(y0, y1);
    const maxY = Math.max(y0, y1);
    for (const e of state.ents) {
      if (e.k !== K_UNIT || e.dead || e.owner !== owner) continue;
      const p = this.project(e.x, 0.4, e.y);
      if (!p) continue;
      if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) out.push(e);
    }
    return out;
  }

  /** The four ground points at the screen corners (for the minimap view box). */
  viewCorners(): ({ x: number; y: number } | null)[] {
    return [this.groundAt(0, 0), this.groundAt(this.width, 0), this.groundAt(this.width, this.height), this.groundAt(0, this.height)];
  }

  /** Draw calls and triangles of the last frame (for the performance read-out and tests). */
  stats(): { calls: number; triangles: number } {
    const r = this.renderer.info.render;
    return { calls: r.calls, triangles: r.triangles };
  }

  /** Free every GPU resource this view created. Models are shared between games and stay. */
  dispose(): void {
    for (const key in this.unitPools) for (const p of this.unitPools[key]) p.dispose();
    for (const key in this.bPools) {
      this.bPools[key].base.dispose();
      this.bPools[key].team.dispose();
    }
    for (const key in this.propPools) this.propPools[key].dispose();
    this.ringPool.mesh.geometry.dispose();
    this.bRingPool.mesh.geometry.dispose();
    this.bRingPool.dispose();
    this.markerPool.mesh.geometry.dispose();
    this.particlePool.mesh.geometry.dispose();
    this.blobPool.mesh.geometry.dispose();
    this.blobSqPool.dispose();
    this.blobMat.map?.dispose();
    this.blobSqMat.map?.dispose();
    this.blobSqMat.dispose();
    this.ringPool.dispose();
    this.markerPool.dispose();
    this.particlePool.dispose();
    this.blobPool.dispose();
    for (const meshes of this.chunkMeshes.values()) for (const m of meshes) m.dispose();
    this.chunkMeshes.clear();
    this.ground.geometry.dispose();
    this.apron.geometry.dispose();
    (this.apron.material as THREE.Material).dispose();
    if (this.water) {
      this.water.geometry.dispose();
      (this.water.material as THREE.Material).dispose();
    }
    this.mat.dispose();
    this.partMat.dispose();
    this.ringMat.dispose();
    this.blobMat.dispose();
    this.ghostMat.dispose();
    this.fow.tex.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.overlay.remove();
  }
}

/** Soft shadow sprite: a radial falloff (units) or a blurred square (buildings). */
function blobTexture(square: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  if (square) {
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 10;
    ctx.fillStyle = '#000';
    ctx.fillRect(14, 14, 36, 36);
  } else {
    const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 31);
    g.addColorStop(0, 'rgba(0,0,0,0.95)');
    g.addColorStop(0.45, 'rgba(0,0,0,0.55)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
}

/** Is any part of a building's footprint currently visible? */
export function buildingVisible(vision: Vision, tx: number, ty: number, size: number): boolean {
  const { w, h, visible } = vision;
  for (let y = ty; y < ty + size; y++) {
    for (let x = tx; x < tx + size; x++) {
      if (x >= 0 && y >= 0 && x < w && y < h && visible[y * w + x]) return true;
    }
  }
  return false;
}

export { RT_BERRY, RT_GOLD, RT_STONE };
