// The 3D view of a game: terrain, resources, units, buildings, projectiles,
// effects and the 2D overlay (health bars). It only READS the simulation
// state; it never changes it. To the rest of the client it is a `WorldView`
// (view.ts), made by `createWorldView()` (index.ts).
//
// Everything that repeats is instanced through a `Pool`, static scenery is
// merged into one mesh per map block, and effects are a fixed-size particle
// table: nothing here allocates per frame. What the quality profile switches
// (`QUALITY` in ../settings.ts) is listed at `setQuality`.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ACT_BUILD, ACT_GATHER, ACT_MOVE, BUILDINGS, Entity, GameState, isAsleep, K_BUILDING, K_UNIT, maxHpOf, PLAYER_COLORS,
  RT_NONE, RT_TREE, SimEvent, statsOf, T_DIRT, T_GRASS, T_ROCK, T_SAND, T_VOID, T_WATER,
  TICK_RATE, UNITS, Vision, FOOD, WOOD, GOLD,
} from '../../sim';
import { hash2, noise2 } from '../../sim/dmath';
import type { QualityProfile } from '../settings';
import { boneMatrix, clipOf, Figure, figureLook, FigureLook, FigurePool } from './figure';
import { SEER_LIGHT } from './figures';
import { FogOfWar } from './fow';
import { DetailTemplate, getModels, Models } from './models';
import { BOX_LIFE, boxLook, BoxLook, propKey, propPlace, PropPlace, Reach, reachOf } from './orderbox';
import { Pool } from './pool';
import { BakedClip, frameOf } from './rig';
import { buildingVisible, FrameInput, Ghost, PickResult, ViewCamera, WallPreview, WorldView } from './view';

/** Units are drawn a little larger than their collision size so they read well from above. */
const UNIT_SCALE = 1.25;
/** Seconds a unit takes to ease from one clip into the next (not on the lowest effects setting). */
const CLIP_FADE = 0.14;
/** A unit on the move that has not got anywhere for this long stands instead of walking on the spot. */
const WALK_GRACE = 0.12;
/** How a unit of each kind takes a blow: how far it leans back (radians) and how far it is knocked back (tiles). */
const FLINCH: Record<Figure['kind'], readonly [lean: number, back: number]> = {
  foot: [0.3, 0.09], rider: [0.16, 0.09], engine: [0.06, 0.09], beast: [0.02, 0.02],
};
/**
 * Beyond this camera distance units are drawn without their fine parts: hands, straps and ropes are under two
 * pixels there. The camera looks down on everything from about the same distance, so one switch does for all.
 */
const FINE_FAR = 44;
/** How far past FINE_FAR the camera has to go, either way, before the figures change mesh again. */
const FINE_SLACK = 2;
/** Upper bounds on queued effects, so a burst of events can never swamp a frame. */
const MAX_DYING = 300;
const MAX_PARTICLES = 1400;
/** Boxes round what orders were given on that can stand at one time (orderbox.ts). */
const MAX_BOXES = 24;
/** Ambient effects (chimney and damage smoke, work chips) stop spawning above this, leaving the rest for battles. */
const AMBIENT_PARTICLES = 380;
/** Resources are instanced per block of this many tiles. */
const CHUNK = 16;
/** Ground detail (tufts, flowers, pebbles, stumps) is merged into one static mesh per block of this many tiles. */
const DCHUNK = 32;
/** Most vertices one block of ground detail may hold. */
const DETAIL_VERTS = 36000;
/** How strongly fully worn ground takes the colour of packed earth. */
const WEAR_K = 0.82 / 255;

// Particle kinds: what moves them and which pool draws them.
const P_DEBRIS = 0; // falls and bounces (rubble, chips)
const P_SMOKE = 1; // rises, drifts down-wind, swells and thins
const P_DUST = 2; // rolls outward along the ground and settles
const P_SPARK = 3; // bright, fast, falls
const P_FIRE = 4; // bright, rises, shrinks
/** Floats per particle: x y z, vx vy vz, age, lifetime, size, colour (linear r g b). */
const PS = 12;
/** Beyond this camera distance ground detail is too small to see and is not drawn. */
const DETAIL_FAR = 58;
/** A ground corner lies in open water when the depths of the four tiles around it add up to this much. */
const OPEN_WATER = 11;

/** The most selected units whose patrol route or guard post is drawn on the ground. */
const ROUTE_UNITS = 32;
/** Width of a line on the ground, in tiles, and the sizes of the mark on a point of a route and on its first. */
const ROUTE_WIDTH = 0.085;
const ROUTE_DOT = 0.24;
const ROUTE_HEAD = 0.4;
/** A defensive unit this near its post has not left it: no mark. */
const POST_NEAR = 0.7;
/** A patrol route is the blue of the mark a patrol order leaves; a guard post the green of the unit's own ring. */
const ROUTE_TINT = new THREE.Color(0x6fb7ff);
const POST_TINT = new THREE.Color(0x7dff8a);
const WHITE = new THREE.Color(0xffffff);
const ASH = new THREE.Color(0x5a564f);
const PACKED_EARTH = new THREE.Color(0x8b7450);
/** Grass shades (tufts) and blossom colours; a tile picks one by its position. */
const TUFT_TINTS = [0x6fa848, 0x4f8f3e, 0x86ad4e, 0x9fae58].map((c) => new THREE.Color(c));
const DRY_TINT = new THREE.Color(0xa59a5a);
const REED_TINT = new THREE.Color(0x7d9648);
const FLOWER_TINTS = [0xf4f0e2, 0xf2d24a, 0xe58fb0, 0x9d8be2, 0xe2603c].map((c) => new THREE.Color(c));

interface UnitRS {
  angle: number;
  lx: number;
  lz: number;
  stamp: number;
  /** Health at the last frame, to notice a hit; and the flinch it started (1 fading to 0). */
  hp: number;
  hit: number;
  /** Seconds since it last covered ground. */
  still: number;
  /** The clip it is showing and the moment of it (0 to 1). */
  clip: BakedClip;
  u: number;
  /** The row of the figure's table it was drawn with last; the row it is easing out of, and how much of that is left. */
  frame: number;
  from: number;
  fade: number;
}

interface Dying {
  k: number;
  type: string;
  color: number;
  x: number;
  z: number;
  angle: number;
  t: number;
  /** Units: the row of the figure's table it was showing when it died (-1 if it was never drawn). */
  from: number;
}

/** One kind of unit as the world draws it: its figure, the pool of its instances and the clips it is asked for. */
interface FigureDraw extends FigureLook {
  fig: Figure;
  pool: FigurePool;
  /** A pool for each tool of the figure (they are also in `propPools`, which begins, ends and frees them). */
  tools: Record<string, Pool>;
  idle: BakedClip;
  walk: BakedClip;
  carry: BakedClip;
  attack: BakedClip;
  die: BakedClip;
  chop: BakedClip;
  mine: BakedClip;
  farm: BakedClip;
  forage: BakedClip;
  build: BakedClip;
  /** Lying asleep, and getting up from it: the standing clip for a figure that has neither. */
  sleep: BakedClip;
  rise: BakedClip;
}

interface Marker {
  x: number; z: number; t: number; color: number; life: number;
}

/** A box round a thing an order was given on (orderbox.ts): a resource by its tile, or a unit or a building by its id. */
interface OrderBox {
  tile: number; id: number; t: number; life: number; color: string;
}

interface Bar {
  x: number; y: number; z: number; frac: number; w: number; kind: number; rank: number;
  /** A hero's level, written at the head of its bar (0 for everything else). */
  level: number;
  /** For a hero: its owner's colour, which fills the disc its level stands in ('' for everything else). */
  tint: string;
  /** The local player's own hero: its plate is the one with the pointer over it. */
  own: boolean;
  /** How many units shelter in a building, written at the tail of its bar (0 for everything else). */
  inside: number;
}

/** A hero's beacon: how high the shaft of light stands over it, and how wide it and the pool of light at its feet are (world units). */
const BEACON_HIGH = 5;
const BEACON_WIDE = 1.3;
const BEACON_POOL = 1.9;

interface Scratch {
  pos: Float32Array; col: Uint8ClampedArray; wind: Float32Array; n: number;
}

export class CameraRig implements ViewCamera {
  /** The three.js camera this rig moves. */
  readonly lens: THREE.PerspectiveCamera;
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
    this.lens = new THREE.PerspectiveCamera(32, 1, 1, 500);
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
    this.lens.position.set(
      this.cx + Math.sin(this.cyaw) * cp * this.cdist,
      sp * this.cdist,
      this.cz + Math.cos(this.cyaw) * cp * this.cdist,
    );
    this.lens.lookAt(this.cx, 0, this.cz);
    this.lens.updateMatrixWorld();
  }

  get targetX(): number { return this.cx; }
  get targetZ(): number { return this.cz; }
  get distance(): number { return this.cdist; }
}

// The land is kept a little muted so that team colours, gold and berries are the strongest colours on screen.
const TERRAIN_COLORS: Record<number, number> = {
  [T_GRASS]: 0x5b9440,
  [T_DIRT]: 0x8d7748,
  [T_SAND]: 0xd3c184,
  [T_WATER]: 0x4d7d6e,
  [T_ROCK]: 0x777772,
  [T_VOID]: 0x05060a,
};

export class WorldRenderer implements WorldView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: CameraRig;
  readonly fow: FogOfWar;
  readonly canvas: HTMLCanvasElement;
  private overlay: HTMLCanvasElement;
  private octx: CanvasRenderingContext2D;
  private models: Models;
  /** Units, buildings, props and resources: fogged, wind-swayed, tinted where the geometry says so. */
  private mat: THREE.MeshLambertMaterial;
  private groundMat: THREE.MeshLambertMaterial;
  private detailMat: THREE.MeshLambertMaterial;
  private sun: THREE.DirectionalLight;
  /** Distance haze: a light tint on the far ground that gives the view depth. */
  private haze: THREE.Fog;
  /** The units, by type: one instanced, animated mesh each (figure.ts). */
  private figs: Record<string, FigureDraw> = {};
  /** Whether the figures are being drawn with their fine parts (`chooseFigureMeshes`). */
  private fine = false;
  private bPools: Record<string, Pool> = {};
  private propPools: Record<string, Pool> = {};
  private rallyPool: Pool;
  private stumpPool: Pool;
  private trailPool: Pool;
  private trailMat: THREE.MeshBasicMaterial;
  private ringPool: Pool;
  /** Thinner ring for buildings (a scaled-up unit ring would be a fat band). */
  private bRingPool: Pool;
  private markerPool: Pool;
  /**
   * Lines on the ground for the selected units of the local player: the route of a patrol and the way back to a
   * guard post (drawRoutes()). One flat quad that every line stretches along itself; empty, and not drawn,
   * while nothing selected has either.
   */
  private routePool: Pool;
  private routeMat: THREE.MeshBasicMaterial;
  /** The route being drawn: its first point, the last one so far, and how many there are. */
  private r0x = 0;
  private r0z = 0;
  private rx = 0;
  private rz = 0;
  private rn = 0;
  /** The mark every hero stands on (empty, and not drawn, in a match without heroes). */
  private heroPool: Pool;
  /** The light every hero stands in: a pool of it at its feet and a shaft that rises over the heads of a crowd. One draw call for all of them. */
  private beaconPool: Pool;
  private beaconMat: THREE.MeshBasicMaterial;
  /** Particles: lit and solid (rubble), lit and translucent (smoke, dust), unlit (fire, sparks). */
  private particlePool: Pool;
  private smokePool: Pool;
  private glowPool: Pool;
  /** Cheap soft ground shadows (round for units, square for buildings), used when real shadow maps are off. */
  private blobPool: Pool;
  private blobSqPool: Pool;
  private blobSqMat: THREE.MeshBasicMaterial;
  private quality: QualityProfile;
  private ground!: THREE.Mesh;
  private apron!: THREE.Mesh;
  private ringMat: THREE.MeshBasicMaterial;
  private partMat: THREE.MeshLambertMaterial;
  private smokeMat: THREE.MeshLambertMaterial;
  private glowMat: THREE.MeshBasicMaterial;
  private blobMat: THREE.MeshBasicMaterial;
  private ndc = new THREE.Vector2();
  private va = new THREE.Vector3();
  private vb = new THREE.Vector3();
  private col2 = new THREE.Color();
  private colHit = new THREE.Color();
  private rs = new Map<number, UnitRS>();
  private stamp = 0;
  private dying: Dying[] = [];
  private markers: Marker[] = [];
  private boxes: OrderBox[] = [];
  /** How far each model of a resource reaches, found when a box first asks. */
  private reach: Record<string, Reach> = {};
  private place: PropPlace = { x: 0, z: 0, turn: 0, sx: 1, sy: 1 };
  private look: BoxLook = { wide: 0, alpha: 0 };
  /** The four sides of a box on the screen: left, top, right, bottom. */
  private rect = new Float64Array(4);
  /** This frame's place between two ticks, its team and its fog, for what is drawn after the world (the boxes). */
  private fAlpha = 0;
  private fTeam = -1;
  private fVision: Vision | null = null;
  private bars: Bar[] = [];
  /** Particle table (no objects, nothing to collect): `pn` live rows of PS floats, plus a kind each. */
  private pn = 0;
  private pp = new Float32Array(MAX_PARTICLES * PS);
  private pk = new Uint8Array(MAX_PARTICLES);
  /** This frame's clock for the emitters, and whether ambient effects may spawn. */
  private fxTime = 0;
  private fxDt = 0;
  private ambient = false;
  private lastTick = -1;
  private chunkMeshes = new Map<number, THREE.InstancedMesh[]>();
  private dirtyChunks = new Set<number>();
  private resGroup = new THREE.Group();
  private detailMeshes = new Map<number, THREE.Mesh>();
  private dirtyDetail = new Set<number>();
  private detailGroup = new THREE.Group();
  private scratch: Scratch | null = null;
  /** One block of upward normals shared by every ground-detail mesh (they are all lit like the ground). */
  private upNormals: THREE.BufferAttribute | null = null;
  /** Colour of every tile before wear (linear rgb), and the vertex colours of the ground built from it. */
  private tileBase!: Float32Array;
  private terrainCol!: THREE.BufferAttribute;
  /** How worn each tile is: 0 untouched, 255 bare earth under a building the player has seen. */
  private wear: Uint8Array;
  /** Tiles that held a tree when the view was created: a felled one leaves a stump. */
  private hadTree: Uint8Array;
  private ghost: THREE.Mesh;
  private ghostMat: THREE.MeshBasicMaterial;
  /** The segments of a wall line being placed: one instance per tile, green or red. */
  private wallGhostPool: Pool;
  private wallGhostMat: THREE.MeshBasicMaterial;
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
  /** The colour every player is drawn in, by player id: the last frame's `FrameInput.tints`. */
  private tints: number[] = [];
  /** The same colours as the 2D overlay wants them, made again only when a player's colour changes (`tintCss()`). */
  private cssOf: number[] = [];
  private cssText: string[] = [];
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

    this.camera = new CameraRig(w, h);
    this.fow = new FogOfWar(w, h);
    this.fow.setFx(quality.fx);
    this.models = getModels();
    this.mat = this.fow.apply(new THREE.MeshLambertMaterial({ vertexColors: true }), { wind: true, tint: true });
    this.groundMat = this.fow.apply(new THREE.MeshLambertMaterial({ vertexColors: true }), { grain: true });
    this.detailMat = this.fow.apply(
      new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { wind: true, upNormal: true },
    );
    this.haze = new THREE.Fog(0xa8bccb, 30, 120);
    this.scene.fog = quality.fx > 0 ? this.haze : null;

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

    this.wear = new Uint8Array(w * h);
    this.hadTree = new Uint8Array(w * h);
    const resT = state.map.resT;
    for (let i = 0; i < w * h; i++) if (resT[i] === RT_TREE) this.hadTree[i] = 1;
    this.buildTerrain();
    this.scene.add(this.resGroup);
    this.scene.add(this.detailGroup);
    for (let cy = 0; cy < Math.ceil(h / CHUNK); cy++) {
      for (let cx = 0; cx < Math.ceil(w / CHUNK); cx++) this.dirtyChunks.add(cy * 1024 + cx);
    }
    this.allDetailDirty();

    for (const key in this.models.units) {
      const fig = this.models.units[key];
      const look = figureLook(this.fow, fig);
      const tools: Record<string, Pool> = {};
      for (const name in fig.tools) {
        tools[name] = new Pool(this.scene, fig.tools[name].geo, this.mat, 32, false, false);
        this.propPools[`${key}.${name}`] = tools[name];
      }
      this.figs[key] = {
        fig, ...look, tools,
        pool: new FigurePool(this.scene, fig.lite, look.mat, look.depth, 64),
        idle: clipOf(fig, 'idle'),
        walk: clipOf(fig, 'walk'),
        carry: clipOf(fig, 'carry'),
        attack: clipOf(fig, 'attack'),
        die: clipOf(fig, 'die'),
        chop: clipOf(fig, 'chop'),
        mine: clipOf(fig, 'mine'),
        farm: clipOf(fig, 'farm'),
        forage: clipOf(fig, 'forage'),
        build: clipOf(fig, 'build'),
        sleep: clipOf(fig, 'sleep'),
        rise: clipOf(fig, 'rise'),
      };
    }
    for (const key in this.models.buildings) {
      this.bPools[key] = new Pool(this.scene, this.models.buildings[key].geo, this.mat, 16, true);
    }
    for (const key of ['arrow', 'boulder', 'carryWood', 'carryFood', 'carryGold', 'carryStone', 'site', 'scaffold']) {
      this.propPools[key] = new Pool(this.scene, this.models.props[key], this.mat, 64, false, false);
    }
    this.rallyPool = new Pool(this.scene, this.models.props.rally, this.mat, 8, true, false);
    this.stumpPool = new Pool(this.scene, this.models.props.stump, this.detailMat, 64, false, false);
    this.trailMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false });
    this.trailPool = new Pool(this.scene, this.models.props.trail, this.trailMat, 64, false, false);
    this.trailPool.mesh.renderOrder = 4;

    const ringGeo = new THREE.RingGeometry(0.82, 1.0, 28);
    ringGeo.rotateX(-Math.PI / 2);
    // Rings lie just above the ground and are hidden by whatever stands in front of them. They are flat, so
    // one pass draws all there is to see of them: without `forceSinglePass` a see-through material with two
    // sides is drawn twice, once for each side, and every pool of rings in view would cost two draw calls.
    const ringMat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      side: THREE.DoubleSide, forceSinglePass: true,
    });
    this.ringMat = ringMat;
    this.ringPool = new Pool(this.scene, ringGeo, ringMat, 128, true, false);
    this.ringPool.mesh.renderOrder = 5;
    const bRingGeo = new THREE.RingGeometry(0.94, 1.0, 40);
    bRingGeo.rotateX(-Math.PI / 2);
    this.bRingPool = new Pool(this.scene, bRingGeo, ringMat, 16, true, false);
    this.bRingPool.mesh.renderOrder = 5;
    this.markerPool = new Pool(this.scene, markerGeometry(), ringMat, 16, true, false);
    this.markerPool.mesh.renderOrder = 6;
    // Lines on the ground lie as the rings do, and let more of the ground through.
    const lineGeo = new THREE.PlaneGeometry(1, 1);
    lineGeo.rotateX(-Math.PI / 2);
    this.routeMat = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      side: THREE.DoubleSide, forceSinglePass: true,
    });
    this.routePool = new Pool(this.scene, lineGeo, this.routeMat, 64, true, false);
    this.routePool.mesh.renderOrder = 5;
    this.heroPool = new Pool(this.scene, heroMarkGeometry(), ringMat, 8, true, false);
    this.heroPool.mesh.renderOrder = 5;
    // A hero's light is drawn over the units, and what stands nearer than the hero still hides the foot of it.
    this.beaconMat = new THREE.MeshBasicMaterial({
      map: beaconTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false,
    });
    this.beaconPool = new Pool(this.scene, beaconGeometry(), this.beaconMat, 8, true, false);
    this.beaconPool.mesh.renderOrder = 9;
    const partGeo = new THREE.BoxGeometry(1, 1, 1);
    this.partMat = this.fow.apply(new THREE.MeshLambertMaterial());
    this.particlePool = new Pool(this.scene, partGeo, this.partMat, 256, true, false);
    this.smokeMat = this.fow.apply(new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.5, depthWrite: false }));
    // Smoke and dust are faceted puffs, flames and sparks are small diamonds: 20 and 8 triangles each.
    this.smokePool = new Pool(this.scene, new THREE.IcosahedronGeometry(0.62, 0), this.smokeMat, 256, true, false);
    this.smokePool.mesh.renderOrder = 7;
    // Unlit and not additive: added light turns white over a bright roof, and fire has to stay orange.
    this.glowMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.92, depthWrite: false, fog: false });
    this.glowPool = new Pool(this.scene, new THREE.OctahedronGeometry(0.62, 0), this.glowMat, 128, true, false);
    this.glowPool.mesh.renderOrder = 8;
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
    this.ghost = new THREE.Mesh(this.models.buildings.house.geo, this.ghostMat);
    this.ghost.visible = false;
    this.scene.add(this.ghost);
    this.wallGhostMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false });
    this.wallGhostPool = new Pool(this.scene, this.models.buildings.palisade.geo, this.wallGhostMat, 64, true, false);

    this.resize();
  }

  /**
   * Apply a graphics quality level (antialiasing only takes effect for a new renderer).
   * `shadows` swaps blob shadows for shadow maps, `fx` compiles the moving shader effects and the
   * haze in or out and allows ambient smoke, `detail` sets how much ground detail is built and whether
   * units are ever drawn with their fine parts (`chooseFigureMeshes`).
   */
  setQuality(q: QualityProfile): void {
    const shadowsChanged = q.shadows !== this.quality.shadows;
    const fxChanged = q.fx !== this.quality.fx;
    const detailChanged = q.detail !== this.quality.detail;
    this.quality = q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    if (shadowsChanged) {
      this.renderer.shadowMap.enabled = q.shadows;
      this.sun.castShadow = q.shadows;
    }
    if (fxChanged) {
      this.fow.setFx(q.fx);
      this.scene.fog = q.fx > 0 ? this.haze : null;
    } else if (shadowsChanged) {
      // Shadow support is compiled into the shaders: rebuild them.
      this.fow.refresh();
    }
    if (detailChanged) this.allDetailDirty();
    this.resize();
  }

  /**
   * Which mesh the figures are drawn with: all of it from near by, the one without fine parts from far off and
   * always on the lowest detail setting. Checked every frame; it changes when the camera crosses FINE_FAR.
   */
  private chooseFigureMeshes(): void {
    const far = this.fine ? FINE_FAR + FINE_SLACK : FINE_FAR - FINE_SLACK;
    const want = this.quality.detail > 0 && this.camera.distance < far;
    if (want === this.fine) return;
    this.fine = want;
    for (const key in this.figs) {
      const fd = this.figs[key];
      fd.pool.setSource(want ? fd.fig.geo : fd.fig.lite);
    }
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
    this.camera.lens.aspect = w / h;
    this.camera.lens.updateProjectionMatrix();
  }

  // -------------------------------------------------------------------------
  // Static world
  // -------------------------------------------------------------------------

  private buildTerrain(): void {
    const { w, h, terrain, resT } = this.state.map;
    const vw = w + 1;
    const vh = h + 1;
    const pos = new Float32Array(vw * vh * 3);
    const c = new THREE.Color();
    const c2 = new THREE.Color();
    const depth = this.waterDepth();
    const corner = this.cornerDepth(depth);
    const base = new Float32Array(w * h * 3);
    this.tileBase = base;
    let anyWater = false;
    const tree = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && resT[y * w + x] === RT_TREE;
    for (let ty = 0; ty < h; ty++) {
      for (let tx = 0; tx < w; tx++) {
        const ti = ty * w + tx;
        const t = terrain[ti];
        const n = noise2(tx * 0.35, ty * 0.35, 11) * 0.5 + hash2(tx, ty, 5) * 0.5;
        if (t === T_WATER) {
          anyWater = true;
          // The bed: wet sand in the shallows, dark silt further out.
          c.setHex(0xa39368).lerp(c2.setHex(0x2f4f4a), Math.min(1, (depth[ti] - 1) / 2.5)).multiplyScalar(0.9 + n * 0.15);
        } else {
          c.setHex(TERRAIN_COLORS[t] ?? TERRAIN_COLORS[T_GRASS]);
          if (t === T_GRASS) {
            // Large soft patches: sunlit and yellower, damp and deeper green, dry and straw-coloured.
            const big = noise2(tx * 0.06, ty * 0.06, 77);
            c.multiplyScalar(0.8 + n * 0.28 + (big - 0.5) * 0.3);
            if (big > 0.6) c.lerp(c2.setHex(0x86a744), (big - 0.6) * 1.4);
            const lush = noise2(tx * 0.045 + 40, ty * 0.045, 59);
            if (lush > 0.58) c.lerp(c2.setHex(0x3f7d45), Math.min(0.5, (lush - 0.58) * 1.6));
            const dry = noise2(tx * 0.03, ty * 0.03 + 70, 131);
            if (dry > 0.66) c.lerp(c2.setHex(0x9c9a52), Math.min(0.4, (dry - 0.66) * 1.5));
          } else {
            c.multiplyScalar(0.88 + n * 0.2);
          }
          // Forest floor: darker, mossy ground under the trees (reads as shade even without shadow maps),
          // fading out over the tile beside them.
          if (resT[ti] === RT_TREE) c.multiplyScalar(0.62);
          else if (tree(tx - 1, ty) || tree(tx + 1, ty) || tree(tx, ty - 1) || tree(tx, ty + 1)) c.multiplyScalar(0.86);
        }
        base[ti * 3] = c.r;
        base[ti * 3 + 1] = c.g;
        base[ti * 3 + 2] = c.b;
      }
    }
    for (let vy = 0; vy < vh; vy++) {
      for (let vx = 0; vx < vw; vx++) {
        let water = 0;
        for (let oy = -1; oy <= 0; oy++) {
          for (let ox = -1; ox <= 0; ox++) {
            const cx = Math.min(w - 1, Math.max(0, vx + ox));
            const cy = Math.min(h - 1, Math.max(0, vy + oy));
            if (terrain[cy * w + cx] === T_WATER) water++;
          }
        }
        const i = vy * vw + vx;
        pos[i * 3] = vx;
        pos[i * 3 + 1] = corner[i] >= OPEN_WATER ? -0.75 : water === 4 ? -0.55 : water > 0 ? -0.18 : 0;
        pos[i * 3 + 2] = vy;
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
    this.terrainCol = new THREE.BufferAttribute(new Float32Array(vw * vh * 3), 3);
    geo.setAttribute('color', this.terrainCol);
    this.paintTerrain(0, 0, w - 1, h - 1);
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(geo, this.groundMat);
    ground.receiveShadow = true;
    this.ground = ground;
    this.scene.add(ground);

    if (anyWater) this.buildWater(depth, corner);
    // Dark apron so the camera never looks into nothing at the map edge.
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(w + 400, h + 400), new THREE.MeshBasicMaterial({ color: 0x06080c, fog: false }));
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(w / 2, -0.9, h / 2);
    this.apron = apron;
    this.scene.add(apron);
  }

  /** How far each water tile is from land: 1 at the shore, growing inward, 5 for open water; 0 on land. */
  private waterDepth(): Uint8Array {
    const { w, h, terrain } = this.state.map;
    const d = new Uint8Array(w * h);
    for (let pass = 1; pass <= 4; pass++) {
      for (let ty = 0; ty < h; ty++) {
        for (let tx = 0; tx < w; tx++) {
          const i = ty * w + tx;
          if (terrain[i] !== T_WATER || d[i] !== 0) continue;
          let edge = false;
          for (let oy = -1; oy <= 1 && !edge; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              const x = tx + ox;
              const y = ty + oy;
              if (x < 0 || y < 0 || x >= w || y >= h) continue;
              const j = y * w + x;
              if (pass === 1 ? terrain[j] !== T_WATER : d[j] === pass - 1) { edge = true; break; }
            }
          }
          if (edge) d[i] = pass;
        }
      }
    }
    for (let i = 0; i < d.length; i++) if (terrain[i] === T_WATER && d[i] === 0) d[i] = 5;
    return d;
  }

  /** For every ground corner, the summed depth of the four tiles around it (see `waterDepth`): 0 to 20. */
  private cornerDepth(depth: Uint8Array): Uint8Array {
    const { w, h } = this.state.map;
    const vw = w + 1;
    const out = new Uint8Array(vw * (h + 1));
    for (let vy = 0; vy <= h; vy++) {
      for (let vx = 0; vx <= w; vx++) {
        let s = 0;
        for (let oy = -1; oy <= 0; oy++) {
          for (let ox = -1; ox <= 0; ox++) s += depth[Math.min(h - 1, Math.max(0, vy + oy)) * w + Math.min(w - 1, Math.max(0, vx + ox))];
        }
        out[vy * vw + vx] = s;
      }
    }
    return out;
  }

  /**
   * The water surface: quads over the shallows and the shore tiles. Vertex colour runs from clear
   * turquoise shallows to deep blue, vertex alpha from thin at the waterline to solid, which is also
   * what the shader reads to place the foam.
   *
   * Open water, where every corner of a tile is as deep and as solid as it gets, has no quads of its own:
   * one big sheet lying under the surface shows there instead, because the sea bed is dug below it in
   * exactly those places (`buildTerrain`). On a map ringed by sea that saves most of the water's triangles.
   */
  private buildWater(depth: Uint8Array, corner: Uint8Array): void {
    const { w, h, terrain } = this.state.map;
    const vw = w + 1;
    const pos: number[] = [];
    const col: number[] = [];
    const shallow = new THREE.Color(0x7fd0cf);
    const deep = new THREE.Color(0x2c6f9e);
    const c = new THREE.Color();
    // The sheet comes first in the buffer, so it is drawn before the surface that blends over its rim.
    pos.push(0, -0.65, 0, 0, -0.65, h, w, -0.65, 0, w, -0.65, 0, 0, -0.65, h, w, -0.65, h);
    for (let i = 0; i < 6; i++) col.push(deep.r, deep.g, deep.b, 1);
    const open = (vx: number, vy: number): boolean => corner[vy * vw + vx] >= OPEN_WATER;
    const put = (vx: number, vy: number): void => {
      // Depth at a corner: the mean of the four tiles around it (land counts as 0).
      let s = 0;
      let wet = 0;
      for (let oy = -1; oy <= 0; oy++) {
        for (let ox = -1; ox <= 0; ox++) {
          const cx = Math.min(w - 1, Math.max(0, vx + ox));
          const cy = Math.min(h - 1, Math.max(0, vy + oy));
          s += depth[cy * w + cx];
          if (depth[cy * w + cx] > 0) wet++;
        }
      }
      const d = Math.min(1, s / 4 / 2.6);
      c.copy(shallow).lerp(deep, d * d * (3 - 2 * d));
      pos.push(vx, -0.1, vy);
      // Alpha follows the depth of water over the bed (the ground corners sit at 0, -0.18 and -0.55), so it
      // crosses zero exactly along the waterline: the water thins out onto the sand instead of ending in an edge.
      col.push(c.r, c.g, c.b, wet === 0 ? -0.42 : wet < 4 ? 0.34 : Math.min(1, 0.5 + d * 0.9));
    };
    for (let ty = 0; ty < h; ty++) {
      for (let tx = 0; tx < w; tx++) {
        // The waterline falls inside the shore tiles, so they get water too.
        let wet = false;
        for (let oy = -1; oy <= 1 && !wet; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const x = tx + ox;
            const y = ty + oy;
            if (x >= 0 && y >= 0 && x < w && y < h && terrain[y * w + x] === T_WATER) { wet = true; break; }
          }
        }
        if (!wet) continue;
        if (open(tx, ty) && open(tx + 1, ty) && open(tx, ty + 1) && open(tx + 1, ty + 1)) continue;
        put(tx, ty); put(tx, ty + 1); put(tx + 1, ty);
        put(tx + 1, ty); put(tx, ty + 1); put(tx + 1, ty + 1);
      }
    }
    const nor = new Float32Array(pos.length);
    for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    const wmat = this.fow.apply(new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.92 }), { water: true });
    this.water = new THREE.Mesh(geo, wmat);
    this.water.receiveShadow = true;
    this.scene.add(this.water);
  }

  /** Colour the ground vertices of a tile rectangle (inclusive) from the tile colours and the wear map. */
  private paintTerrain(x0: number, y0: number, x1: number, y1: number): void {
    const { w, h } = this.state.map;
    const vw = w + 1;
    const arr = this.terrainCol.array as Float32Array;
    const base = this.tileBase;
    const wear = this.wear;
    const vx1 = Math.min(w, x1 + 1);
    const vy1 = Math.min(h, y1 + 1);
    for (let vy = Math.max(0, y0); vy <= vy1; vy++) {
      for (let vx = Math.max(0, x0); vx <= vx1; vx++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let oy = -1; oy <= 0; oy++) {
          for (let ox = -1; ox <= 0; ox++) {
            const cx = Math.min(w - 1, Math.max(0, vx + ox));
            const cy = Math.min(h - 1, Math.max(0, vy + oy));
            const ti = cy * w + cx;
            const k = wear[ti] * WEAR_K;
            if (k > 0) {
              const d = 0.86 + hash2(cx, cy, 5) * 0.26;
              r += base[ti * 3] + (PACKED_EARTH.r * d - base[ti * 3]) * k;
              g += base[ti * 3 + 1] + (PACKED_EARTH.g * d - base[ti * 3 + 1]) * k;
              b += base[ti * 3 + 2] + (PACKED_EARTH.b * d - base[ti * 3 + 2]) * k;
            } else {
              r += base[ti * 3];
              g += base[ti * 3 + 1];
              b += base[ti * 3 + 2];
            }
          }
        }
        const i = (vy * vw + vx) * 3;
        arr[i] = r / 4;
        arr[i + 1] = g / 4;
        arr[i + 2] = b / 4;
      }
    }
    this.terrainCol.needsUpdate = true;
  }

  /**
   * Pack the earth under and around a building the first time the player sees it: bare ground beneath,
   * a trodden edge around, no grass growing through the floor. (Only what has been seen, so the ground
   * under fog gives nothing away.)
   */
  private wearUnder(tx: number, ty: number, size: number): void {
    const { w, h, terrain } = this.state.map;
    for (let y = ty - 1; y <= ty + size; y++) {
      for (let x = tx - 1; x <= tx + size; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        const inside = x >= tx && y >= ty && x < tx + size && y < ty + size;
        if (terrain[i] === T_WATER && !inside) continue;
        const v = inside ? 255 : 110;
        if (this.wear[i] < v) this.wear[i] = v;
      }
    }
    this.paintTerrain(tx - 1, ty - 1, tx + size, ty + size);
    const cx1 = Math.floor(Math.min(w - 1, tx + size) / DCHUNK);
    const cy1 = Math.floor(Math.min(h - 1, ty + size) / DCHUNK);
    for (let cy = Math.floor(Math.max(0, ty - 1) / DCHUNK); cy <= cy1; cy++) {
      for (let cx = Math.floor(Math.max(0, tx - 1) / DCHUNK); cx <= cx1; cx++) this.dirtyDetail.add(cy * 1024 + cx);
    }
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
        lists[propKey(t, tx, ty)]?.push(ty * w + tx);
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
        // Where it stands is orderbox.ts's to say: the box round a resource that is sent for stands there too.
        const at = propPlace(tx, ty, tree, this.place);
        p.set(at.x, 0, at.z);
        q.setFromAxisAngle(up, at.turn);
        s.set(at.sx, at.sy, at.sx);
        m.compose(p, q, s);
        mesh.setMatrixAt(j, m);
        if (tree) {
          // No two crowns quite the same green: lighter or darker, warmer or cooler (leaves only; see `tint`).
          const k = 0.8 + hash2(tx, ty, 8) * 0.38;
          const warm = hash2(tx, ty, 9);
          mesh.setColorAt(j, this.col.setRGB(k * (0.9 + warm * 0.3), k, k * (0.8 + (1 - warm) * 0.25)));
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.resGroup.add(mesh);
      meshes.push(mesh);
    }
    this.chunkMeshes.set(key, meshes);
  }

  private allDetailDirty(): void {
    const { w, h } = this.state.map;
    for (let cy = 0; cy < Math.ceil(h / DCHUNK); cy++) {
      for (let cx = 0; cx < Math.ceil(w / DCHUNK); cx++) this.dirtyDetail.add(cy * 1024 + cx);
    }
  }

  /** Copy one detail template into the scratch block: turned, scaled and coloured for its tile. */
  private emit(t: DetailTemplate, x: number, y: number, z: number, yaw: number, sc: number, sy: number, tint: THREE.Color, shade: number): void {
    const out = this.scratch!;
    if (out.n + t.n > DETAIL_VERTS) return;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    let o = out.n * 3;
    let ow = out.n;
    for (let v = 0; v < t.n; v++) {
      const px = t.pos[v * 3] * sc;
      const pz = t.pos[v * 3 + 2] * sc;
      out.pos[o] = x + px * c + pz * s;
      out.pos[o + 1] = y + t.pos[v * 3 + 1] * sy;
      out.pos[o + 2] = z - px * s + pz * c;
      const k = t.tint[v];
      out.col[o] = t.col[v * 3] * (1 + (tint.r * shade - 1) * k) * 255;
      out.col[o + 1] = t.col[v * 3 + 1] * (1 + (tint.g * shade - 1) * k) * 255;
      out.col[o + 2] = t.col[v * 3 + 2] * (1 + (tint.b * shade - 1) * k) * 255;
      out.wind[ow] = t.wind[v] * sy;
      o += 3;
      ow += 1;
    }
    out.n += t.n;
  }

  /**
   * Build the ground detail of one block as a single static mesh: grass tufts, flowers in meadow patches,
   * pebbles on dirt and rock, reeds at the water's edge. Everything is placed from the tile position alone,
   * so every player sees the same meadow. Nothing grows where trees stand or stood, or on worn ground.
   */
  private rebuildDetail(key: number): void {
    const old = this.detailMeshes.get(key);
    if (old) {
      this.detailGroup.remove(old);
      old.geometry.dispose();
      this.detailMeshes.delete(key);
    }
    const level = this.quality.detail;
    if (level <= 0) return;
    if (!this.scratch || !this.upNormals) {
      const nor = new Float32Array(DETAIL_VERTS * 3);
      for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
      this.upNormals = new THREE.BufferAttribute(nor, 3);
      this.scratch = { pos: new Float32Array(DETAIL_VERTS * 3), col: new Uint8ClampedArray(DETAIL_VERTS * 3), wind: new Float32Array(DETAIL_VERTS), n: 0 };
    }
    const out = this.scratch;
    out.n = 0;
    const { w, h, terrain, resT } = this.state.map;
    const T = this.models.detail;
    const dens = level > 1 ? 1.6 : 1;
    const x0 = (key % 1024) * DCHUNK;
    const y0 = Math.floor(key / 1024) * DCHUNK;
    const x1 = Math.min(w, x0 + DCHUNK);
    const y1 = Math.min(h, y0 + DCHUNK);
    const water = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && terrain[y * w + x] === T_WATER;
    for (let ty = y0; ty < y1; ty++) {
      for (let tx = x0; tx < x1; tx++) {
        const ti = ty * w + tx;
        if (resT[ti] !== RT_NONE || this.wear[ti] !== 0 || this.hadTree[ti] !== 0) continue;
        const yaw = hash2(tx, ty, 26) * 6.283;
        const t = terrain[ti];
        const r = hash2(tx, ty, 21);
        const px = tx + 0.2 + hash2(tx, ty, 24) * 0.6;
        const pz = ty + 0.2 + hash2(tx, ty, 25) * 0.6;
        const shade = 0.85 + hash2(tx, ty, 27) * 0.3;
        if (t === T_GRASS) {
          const meadow = noise2(tx * 0.13, ty * 0.13, 301);
          if (meadow > 0.6 && r < 0.4 * dens) {
            // One colour per patch of meadow, with the odd stray.
            const patch = Math.floor(noise2(tx * 0.045, ty * 0.045, 302) * 9.99 + hash2(tx, ty, 28) * 1.2) % FLOWER_TINTS.length;
            this.emit(T.flower, px, 0, pz, yaw, 0.8 + hash2(tx, ty, 29) * 0.5, 1, FLOWER_TINTS[patch], 1);
            if (r < 0.12 * dens) this.emit(T.tuft, pz - ty + tx, 0, px - tx + ty, yaw + 1, 0.9, 0.9, TUFT_TINTS[0], shade);
          } else if (r < 0.17 * dens) {
            const tint = TUFT_TINTS[Math.floor(noise2(tx * 0.07, ty * 0.07, 303) * 3.99)];
            const sc = 0.8 + hash2(tx, ty, 29) * 0.6;
            this.emit(T.tuft, px, 0, pz, yaw, sc, sc * (0.8 + hash2(tx, ty, 30) * 0.5), tint, shade);
            if (r < 0.05 * dens) this.emit(T.tuft, pz - ty + tx, 0, px - tx + ty, yaw + 2, sc * 0.8, sc * 0.7, tint, shade * 0.92);
          } else if (r > 0.985) {
            this.emit(T.pebble, px, 0, pz, yaw, 0.8 + hash2(tx, ty, 29) * 0.6, 1, WHITE, 1);
          }
        } else if (t === T_DIRT) {
          if (r < 0.1 * dens) this.emit(T.pebble, px, 0, pz, yaw, 0.7 + hash2(tx, ty, 29) * 0.7, 1, WHITE, 1);
          else if (r < 0.19 * dens) this.emit(T.tuft, px, 0, pz, yaw, 0.8, 0.7, DRY_TINT, shade);
        } else if (t === T_SAND) {
          const shore = water(tx - 1, ty) || water(tx + 1, ty) || water(tx, ty - 1) || water(tx, ty + 1);
          if (shore && r < 0.42 * dens) this.emit(T.reed, px, -0.1, pz, yaw, 0.9 + hash2(tx, ty, 29) * 0.4, 0.8 + hash2(tx, ty, 30) * 0.5, REED_TINT, shade);
          else if (!shore && r > 0.93) this.emit(T.pebble, px, 0, pz, yaw, 0.7 + hash2(tx, ty, 29) * 0.5, 1, WHITE, 1);
        } else if (t === T_ROCK) {
          if (r < 0.26 * dens) this.emit(T.pebble, px, 0, pz, yaw, 0.9 + hash2(tx, ty, 29) * 0.9, 1.2, WHITE, 1);
        }
      }
    }
    if (out.n === 0) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(out.pos.slice(0, out.n * 3), 3));
    geo.setAttribute('normal', this.upNormals);
    geo.setAttribute('color', new THREE.BufferAttribute(out.col.slice(0, out.n * 3), 3, true));
    geo.setAttribute('wind', new THREE.BufferAttribute(out.wind.slice(0, out.n), 1));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, this.detailMat);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    this.detailGroup.add(mesh);
    this.detailMeshes.set(key, mesh);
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
          const color = this.tintOf(ev.owner);
          const r = this.rs.get(ev.id);
          this.dying.push({ k: ev.k, type: ev.type, color, x: ev.x, z: ev.y, angle: r ? r.angle : 0, t: 0, from: r ? r.frame : -1 });
          if (ev.k === K_BUILDING) {
            // A building comes down: rubble thrown up, a ring of dust rolling out.
            const size = BUILDINGS[ev.type].size;
            this.burst(ev.x, 0.5, ev.y, 10 + size * 8, 0x8a7a66, size * 0.5, 2.2, 0.16);
            this.dust(ev.x, ev.y, 6 + size * 4, size * 0.9, 0xb7a98f);
          }
          break;
        }
        case 'strike':
          if (vision.isVisible(ev.x, ev.y)) this.sparks(ev.x, ev.y);
          break;
        case 'impact':
          if (!vision.isVisible(ev.x, ev.y)) break;
          if (UNITS[ev.type]?.hero) {
            // A hero's bolt bursts into light, as wide as it reaches.
            this.flare(ev.x, 0.45, ev.y, 12, SEER_LIGHT, 1.4 + ev.splash * 1.6);
          } else {
            this.burst(ev.x, 0.2, ev.y, 12, 0x7a6a50, ev.splash * 0.5, 2.6, 0.13);
            this.dust(ev.x, ev.y, 10, 0.8 + ev.splash * 0.9, 0xb3a184);
          }
          break;
        case 'hero': {
          // A level gained, or a hero back from its fall: light rises where it stands, for whoever can see it.
          if (ev.what === 'fell') break;
          const h = state.players[ev.player]?.hero;
          const e = h && h.id !== 0 ? state.rt.byId.get(h.id) : undefined;
          if (!e || e.dead || !vision.isVisible(e.x, e.y)) break;
          const gold = ev.what === 'level' ? 0xffc640 : 0xfff0c8;
          this.flare(e.x, 0.3, e.y, ev.what === 'level' ? 20 : 12, gold, 1.5);
          // A ring of lights that rises round it, for a second and a little more.
          for (let i = 0; i < 14; i++) {
            const a = (i / 14) * Math.PI * 2;
            this.spawn(P_FIRE, e.x + Math.cos(a) * 0.5, 0.1 + (i % 2) * 0.25, e.y + Math.sin(a) * 0.5, 0, 1.3 + Math.random() * 0.8, 0, 1.0 + Math.random() * 0.4, 0.17, gold);
          }
          break;
        }
      }
    }
  }

  /** Add one particle (dropped silently when the table is full). */
  private spawn(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, color: number): void {
    if (this.pn >= MAX_PARTICLES) return;
    const i = this.pn++;
    const p = this.pp;
    const o = i * PS;
    p[o] = x;
    p[o + 1] = y;
    p[o + 2] = z;
    p[o + 3] = vx;
    p[o + 4] = vy;
    p[o + 5] = vz;
    p[o + 6] = 0;
    p[o + 7] = life;
    p[o + 8] = size;
    const c = this.col.setHex(color);
    p[o + 9] = c.r;
    p[o + 10] = c.g;
    p[o + 11] = c.b;
    this.pk[i] = kind;
  }

  private burst(x: number, y: number, z: number, n: number, color: number, spread: number, speed: number, size: number): void {
    // Short-lived, so one that starts out of view is never seen.
    if (this.outOfView(x, z, 2)) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * spread;
      const sp = speed * (0.4 + Math.random() * 0.6);
      this.spawn(
        P_DEBRIS, x + Math.cos(a) * r, y + Math.random() * 0.3, z + Math.sin(a) * r,
        Math.cos(a) * sp * 0.5, sp, Math.sin(a) * sp * 0.5, 0.5 + Math.random() * 0.5, size * (0.6 + Math.random() * 0.8), color,
      );
    }
  }

  /** A low ring of dust rolling outward (a collapse, a boulder landing, a body hitting the ground). */
  private dust(x: number, z: number, n: number, reach: number, color: number): void {
    if (this.outOfView(x, z, 3)) return;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.6;
      const sp = reach * (0.7 + Math.random() * 0.7);
      this.spawn(
        P_DUST, x + Math.cos(a) * reach * 0.25, 0.1 + Math.random() * 0.12, z + Math.sin(a) * reach * 0.25,
        Math.cos(a) * sp, 0.2 + Math.random() * 0.3, Math.sin(a) * sp, 0.7 + Math.random() * 0.5, 0.18 + Math.random() * 0.14 + reach * 0.04, color,
      );
    }
  }

  /** A weapon lands: a few bright sparks. */
  private sparks(x: number, z: number): void {
    if (this.outOfView(x, z, 2)) return;
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.8 + Math.random() * 1.6;
      this.spawn(P_SPARK, x, 0.55 + Math.random() * 0.2, z, Math.cos(a) * sp, 1 + Math.random() * 1.5, Math.sin(a) * sp, 0.18 + Math.random() * 0.16, 0.05 + Math.random() * 0.035, 0xffe9a8);
    }
  }

  /** Light thrown outward from a point: `n` sparks at about `speed` tiles a second. */
  private flare(x: number, y: number, z: number, n: number, color: number, speed: number): void {
    if (this.outOfView(x, z, 3)) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.45 + Math.random() * 0.75);
      this.spawn(P_SPARK, x, y + Math.random() * 0.25, z, Math.cos(a) * sp, 0.9 + Math.random() * 1.6, Math.sin(a) * sp, 0.3 + Math.random() * 0.25, 0.06 + Math.random() * 0.04, color);
    }
  }

  /** True once every 1/rate seconds, at a phase set by `seed`: a steady stream with no state kept per emitter. */
  private due(rate: number, seed: number): boolean {
    const ph = this.fxTime * rate + seed * 0.618;
    return Math.floor(ph) !== Math.floor(ph - this.fxDt * rate);
  }

  /** Smoke from the chimney of a sound building; smoke, then fire, from a damaged one. */
  private buildingFx(e: Entity, frac: number): void {
    const model = this.models.buildings[e.type];
    if (!model) return;
    const more = this.quality.fx > 1 ? 1.5 : 1;
    const c = model.chimney;
    if (c && frac > 0.45 && this.due(1.5 * more, e.id)) {
      this.spawn(
        P_SMOKE, e.x + c[0], c[1], e.y + c[2], (Math.random() - 0.5) * 0.12, 0.5 + Math.random() * 0.25, (Math.random() - 0.5) * 0.12,
        1.5 + Math.random() * 0.7, 0.15 + Math.random() * 0.07, 0xd9d5cc,
      );
    }
    if (frac >= 0.66 || BUILDINGS[e.type].walkable) return;
    const k = (0.66 - frac) / 0.66; // 0 lightly damaged .. 1 about to fall
    const reach = e.size * 0.32;
    const big = (0.5 + e.size * 0.25) * more;
    if (this.due((2.5 + 7 * k) * big, e.id + 7)) {
      this.spawn(
        P_SMOKE, e.x + (Math.random() - 0.5) * 2 * reach, model.height * (0.45 + Math.random() * 0.4), e.y + (Math.random() - 0.5) * 2 * reach,
        (Math.random() - 0.5) * 0.2, 0.7 + Math.random() * 0.5, (Math.random() - 0.5) * 0.2,
        1.3 + Math.random() * 0.9, 0.2 + Math.random() * 0.16, k > 0.5 ? 0x3d3a37 : 0x6b6762,
      );
    }
    if (frac < 0.4 && this.due((5 + 12 * (0.4 - frac) / 0.4) * big, e.id + 13)) {
      const hot = Math.random();
      this.spawn(
        P_FIRE, e.x + (Math.random() - 0.5) * 2 * reach, model.height * (0.3 + Math.random() * 0.45), e.y + (Math.random() - 0.5) * 2 * reach,
        (Math.random() - 0.5) * 0.3, 0.8 + Math.random() * 0.8, (Math.random() - 0.5) * 0.3,
        0.35 + Math.random() * 0.3, 0.16 + Math.random() * 0.14, hot < 0.4 ? 0xffc23a : hot < 0.8 ? 0xff7a1e : 0xe8431a,
      );
    }
  }

  /** Chips fly where a tool comes down (wood, ore, leaves, sawdust on a building site). */
  private chips(x: number, z: number, angle: number, color: number): void {
    const fx = x + Math.sin(angle) * 0.42;
    const fz = z + Math.cos(angle) * 0.42;
    for (let i = 0; i < 2; i++) {
      this.spawn(
        P_DEBRIS, fx, 0.35 + Math.random() * 0.2, fz, (Math.random() - 0.5) * 1.2, 1.2 + Math.random() * 0.8, (Math.random() - 0.5) * 1.2,
        0.35 + Math.random() * 0.2, 0.045 + Math.random() * 0.03, color,
      );
    }
  }

  /** Show the fog of war as `vision` has it at once, without the usual easing: for the first frame of a match. */
  syncFog(vision: Vision): void {
    this.fow.update(vision, 1);
  }

  /** Flash a marker on the ground where a command was issued. With a `life` of seconds it keeps pulsing: a team signal. */
  addMarker(x: number, z: number, color: number, life = 0.45): void {
    this.markers.push({ x, z, t: 0, color, life });
  }

  /** Box the resource of a tile for a moment: villagers were sent to it. A new box on the same thing takes the old one's place. */
  boxTile(tile: number, color: number, life = BOX_LIFE): void {
    this.addBox(tile, 0, color, life);
  }

  /** Box a unit or a building for a moment: an order was given on it. The box goes where a unit goes. */
  boxEntity(id: number, color: number, life = BOX_LIFE): void {
    this.addBox(-1, id, color, life);
  }

  private addBox(tile: number, id: number, color: number, life: number): void {
    const css = `#${color.toString(16).padStart(6, '0')}`;
    for (const b of this.boxes) {
      if (b.tile !== tile || b.id !== id) continue;
      b.t = 0;
      b.life = life;
      b.color = css;
      return;
    }
    // A bound, so that no burst of orders makes the list long: the oldest box goes first.
    if (this.boxes.length >= MAX_BOXES) this.boxes.shift();
    this.boxes.push({ tile, id, t: 0, life, color: css });
  }

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------

  frame(f: FrameInput): void {
    const { state, alpha, dt, time, vision, team, selection } = f;
    this.state = state;
    this.tints = f.tints;
    this.fAlpha = alpha;
    this.fTeam = team;
    this.fVision = vision;
    this.stamp++;
    this.camera.update(dt);
    this.chooseFigureMeshes();
    this.updateCull();
    const minX = this.cullMinX;
    const maxX = this.cullMaxX;
    const minZ = this.cullMinZ;
    const maxZ = this.cullMaxZ;

    // Sun follows the view so shadows stay sharp around the camera.
    const tx = this.camera.targetX;
    const tz = this.camera.targetZ;
    const span = Math.min(70, Math.max(22, this.camera.distance * 0.85));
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
    // Haze begins just behind the point the camera looks at, whatever the zoom.
    this.haze.near = this.camera.distance * 0.95;
    this.haze.far = this.camera.distance * 3.6;
    this.fow.setTime(time);

    if (this.dirtyChunks.size > 0) {
      let budget = 12;
      for (const key of this.dirtyChunks) {
        this.rebuildChunk(key);
        this.dirtyChunks.delete(key);
        if (--budget <= 0) break;
      }
    }
    if (this.dirtyDetail.size > 0) {
      // Only blocks in view are worth building now; the rest wait until the camera gets there.
      let budget = 3;
      for (const key of this.dirtyDetail) {
        const x0 = (key % 1024) * DCHUNK;
        const z0 = Math.floor(key / 1024) * DCHUNK;
        if (x0 > maxX || x0 + DCHUNK < minX || z0 > maxZ || z0 + DCHUNK < minZ) continue;
        this.rebuildDetail(key);
        this.dirtyDetail.delete(key);
        if (--budget <= 0) break;
      }
    }

    this.fow.update(vision, Math.min(1, dt * 7));

    for (const key in this.figs) this.figs[key].pool.begin();
    for (const key in this.bPools) this.bPools[key].begin();
    for (const key in this.propPools) this.propPools[key].begin();
    this.rallyPool.begin();
    this.stumpPool.begin();
    this.trailPool.begin();
    this.ringPool.begin();
    this.bRingPool.begin();
    this.markerPool.begin();
    this.routePool.begin();
    this.heroPool.begin();
    this.beaconPool.begin();
    this.particlePool.begin();
    this.smokePool.begin();
    this.glowPool.begin();
    this.blobPool.begin();
    this.blobSqPool.begin();
    this.bars.length = 0;
    const blobs = !this.quality.shadows;
    // Ambient effects only where they can be made out, and never so many that a battle runs short of particles.
    this.fxTime = time;
    this.fxDt = dt;
    this.ambient = this.quality.fx > 0 && this.camera.distance < 60 && this.pn < AMBIENT_PARTICLES;
    const ambient = this.ambient;
    const newTick = state.tick !== this.lastTick;
    this.lastTick = state.tick;
    const mapW = state.map.w;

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
        const color = this.tintOf(e.owner);
        this.drawUnit(e, x, z, color, alpha, dt);
        const model = this.models.units[e.type];
        if (!model) continue;
        if (blobs) this.blob(x + 0.05, z - 0.04, UNITS[e.type].radius * 1.4 + 0.1);
        const maxHp = maxHpOf(state, e);
        // What belongs to nobody is nobody's enemy: its ring and its bar are the yellow of neutral things.
        // The bar of a wild creature grows with it: a little wider than a soldier's, up to the great beast's.
        const wild = e.owner < 0;
        if (selected) this.ring(x, z, UNITS[e.type].radius * 1.7 + 0.12, e.owner === f.localPlayer ? 0x7dff8a : mine || wild ? 0xffe066 : 0xff5a4d);
        // A hero is never one of the crowd, at any distance and in any press of soldiers: it stands on a mark in
        // its owner's colour and in a light of that colour, whose shaft rises over the heads round it, and its
        // bar, with its level at the head, shows whether it is hurt or not. Anybody who sees it sees all three.
        const hero = !wild && UNITS[e.type].hero === true;
        if (hero) {
          const r = UNITS[e.type].radius * 1.7 + 0.5;
          this.m1.makeRotationY(time * 0.5);
          this.m1.scale(this.v1.set(r, 1, r));
          this.m1.setPosition(x, 0.045, z);
          this.heroPool.add(this.m1, color);
          // The light: turned to the camera about the vertical, and breathing a little so that the eye finds it.
          const lens = this.camera.lens.position;
          const dx = lens.x - x;
          const dz = lens.z - z;
          const d = Math.sqrt(dx * dx + dz * dz) || 1;
          const c = this.col2.setHex(color).lerp(WHITE, 0.12);
          const breath = 1 + 0.06 * Math.sin(time * 2.2 + e.id);
          this.beaconPool.addYS(x, 0.05, z, 1, breath, 1, dz / d, dx / d, c.r, c.g, c.b);
        }
        if (selected || e.hp < maxHp || hero) {
          this.bars.push({
            x, y: model.height * UNIT_SCALE + (hero ? 0.3 : 0.15), z, frac: e.hp / maxHp,
            w: hero ? 46 : wild ? Math.round(Math.max(32, Math.min(64, UNITS[e.type].radius * 56))) : 26,
            kind: wild ? 2 : mine ? 0 : 1, rank: e.rank, level: hero ? players[e.owner].hero?.level ?? 0 : 0,
            tint: hero ? this.tintCss(e.owner) : '', own: hero && e.owner === f.localPlayer, inside: 0,
          });
        }
      } else {
        if (e.x + e.size < minX || e.x - e.size > maxX || e.y + e.size < minZ || e.y - e.size > maxZ) continue;
        let visible = mine;
        if (!visible) visible = buildingVisible(vision, e.tx, e.ty, e.size);
        if (!visible) continue; // drawn from the ghost list instead, if remembered
        if (this.wear[e.ty * mapW + e.tx] !== 255) this.wearUnder(e.tx, e.ty, e.size);
        const st = statsOf(state, e);
        const frac = e.built ? 1 : Math.min(1, e.bp / st.time);
        this.drawBuilding(e.type, e.x, e.y, this.buildingColor(e), e.built, frac, e.size);
        if (blobs && !BUILDINGS[e.type].walkable) this.blobSq(e.x + 0.1 * e.size, e.y - 0.08 * e.size, e.size * 0.78);
        const maxHp = st.hp;
        const inv = BUILDINGS[e.type].invulnerable;
        if (ambient && e.built && !inv) this.buildingFx(e, e.hp / maxHp);
        if (selected) {
          this.m1.makeScale(e.size * 0.74, 1, e.size * 0.74);
          this.m1.setPosition(e.x, 0.05, e.y);
          this.bRingPool.add(this.m1, e.owner === f.localPlayer ? 0x7dff8a : mine || e.owner < 0 ? 0xffe066 : 0xff5a4d);
          // Rally point of a selected production building: a flag in the owner's colour over a pulsing mark.
          if (e.owner === f.localPlayer && e.rx >= 0) {
            const pulse = 0.34 + Math.sin(time * 5) * 0.05;
            this.m1.makeScale(pulse, 1, pulse);
            this.m1.setPosition(e.rx, 0.07, e.ry);
            this.markerPool.add(this.m1, 0x66c8ff);
            this.m1.makeTranslation(e.rx, 0, e.ry);
            this.rallyPool.add(this.m1, this.tintOf(e.owner));
          }
        }
        // A building with units sheltering in it always shows its bar, with their number at its tail: anybody
        // who sees the building sees how many arrows a volley of it has.
        const inside = e.gar.length;
        if (!inv && (selected || e.hp < maxHp || inside > 0)) {
          this.bars.push({
            x: e.x, y: this.models.buildings[e.type].height + 0.3, z: e.y, frac: e.hp / maxHp,
            w: 20 + e.size * 12, kind: !e.built ? 2 : mine ? 0 : 1, rank: 0, level: 0, tint: '', own: false, inside,
          });
        }
      }
    }
    // Remembered enemy buildings that are currently under fog.
    for (const g of f.ghosts.values()) {
      if (g.x + g.size < minX || g.x - g.size > maxX || g.y + g.size < minZ || g.y - g.size > maxZ) continue;
      const live = state.rt.byId.get(g.id);
      if (live && !live.dead && buildingVisible(vision, g.tx, g.ty, g.size)) continue;
      const color = this.tintOf(g.owner);
      if (this.wear[g.ty * mapW + g.tx] !== 255) this.wearUnder(g.tx, g.ty, g.size);
      this.drawBuilding(g.type, g.x, g.y, color, g.built, g.frac, g.size);
      if (blobs && !BUILDINGS[g.type]?.walkable) this.blobSq(g.x + 0.1 * g.size, g.y - 0.08 * g.size, g.size * 0.78);
    }

    this.detailGroup.visible = this.camera.distance < DETAIL_FAR;
    if (this.quality.detail > 0 && this.detailGroup.visible) this.drawStumps();
    this.drawDying(dt);
    this.drawProjectiles(state, alpha, vision, newTick);
    this.drawParticles(dt);
    this.drawMarkers(dt);
    this.drawRoutes(f);
    if (f.mark) {
      this.m1.makeScale(0.62, 1, 0.62);
      this.m1.setPosition(f.mark.x, 0.05, f.mark.z);
      this.bRingPool.add(this.m1, 0xffe066);
    }

    // Placement ghost.
    if (f.placing) {
      const size = BUILDINGS[f.placing.type].size;
      this.ghost.geometry = this.models.buildings[f.placing.type].geo;
      this.ghostMat.color.setHex(f.placing.ok ? 0x66ff88 : 0xff5544);
      this.ghost.position.set(f.placing.tx + size / 2, 0.02, f.placing.ty + size / 2);
      this.ghost.visible = true;
    } else {
      this.ghost.visible = false;
    }
    this.wallGhostPool.begin();
    const wl = f.wall;
    if (wl) {
      const geo = this.models.buildings[wl.type].geo;
      if (this.wallGhostPool.mesh.geometry !== geo) this.wallGhostPool.mesh.geometry = geo;
      for (let i = 0; i < wl.n; i++) {
        this.m1.makeTranslation(wl.tiles[i * 2] + 0.5, 0.02, wl.tiles[i * 2 + 1] + 0.5);
        this.wallGhostPool.add(this.m1, wl.ok[i] ? 0x66ff88 : 0xff5544);
      }
    }
    this.wallGhostPool.end();

    for (const key in this.figs) this.figs[key].pool.end();
    for (const key in this.bPools) this.bPools[key].end();
    for (const key in this.propPools) this.propPools[key].end();
    this.rallyPool.end();
    this.stumpPool.end();
    this.trailPool.end();
    this.ringPool.end();
    this.bRingPool.end();
    this.markerPool.end();
    this.routePool.end();
    this.heroPool.end();
    this.beaconPool.end();
    this.particlePool.end();
    this.smokePool.end();
    this.glowPool.end();
    this.blobPool.end();
    this.blobSqPool.end();

    if (this.water) this.water.position.y = Math.sin(time * 0.8) * 0.02;

    this.renderer.render(this.scene, this.camera.lens);
    this.drawOverlay();

    // Forget render state of units that no longer exist.
    if (this.stamp % 120 === 0) {
      for (const [id, r] of this.rs) if (r.stamp < this.stamp - 60) this.rs.delete(id);
    }
  }

  private buildingColor(e: Entity): number {
    const players = this.state.players;
    if (e.type === 'waystone') {
      if (e.owner >= 0) return this.tintOf(e.owner);
      if (e.capBy >= 0 && e.cap > 0 && players[e.capBy]) {
        // Being claimed: the crystal fills with the claimant's colour.
        const neutral = this.col.setHex(0xe8e2d0);
        const c = this.col2.setHex(this.tintOf(e.capBy));
        return neutral.lerp(c, Math.min(1, e.cap / 100)).getHex();
      }
      return 0xe8e2d0;
    }
    return this.tintOf(e.owner);
  }

  /**
   * The colour a player's things are drawn in: what the screen said for this frame (`FrameInput.tints`), which is
   * the player's own colour or the colour of a side. What belongs to nobody is a pale grey.
   */
  private tintOf(owner: number): number {
    if (owner < 0) return 0xdddddd;
    const t = this.tints[owner];
    if (t !== undefined) return t;
    const p = this.state.players[owner];
    return p ? PLAYER_COLORS[p.color] : 0xdddddd;
  }

  /** `tintOf()` as a CSS colour, for what the 2D overlay draws of a player (the disc of a hero's level). */
  private tintCss(owner: number): string {
    const t = this.tintOf(owner);
    if (this.cssOf[owner] !== t) {
      this.cssOf[owner] = t;
      this.cssText[owner] = `#${t.toString(16).padStart(6, '0')}`;
    }
    return this.cssText[owner];
  }

  private ring(x: number, z: number, r: number, color: number): void {
    this.m1.makeScale(r, 1, r);
    this.m1.setPosition(x, 0.05, z);
    // A great body takes the thin ring of the buildings: the units' ring grown to its size would be a fat band.
    (r > 1.4 ? this.bRingPool : this.ringPool).add(this.m1, color);
  }

  private blob(x: number, z: number, r: number): void {
    this.blobPool.addYS(x, 0.03, z, r, 1, r, 1, 0, 0, 0, 0);
  }

  private blobSq(x: number, z: number, r: number): void {
    this.blobSqPool.addYS(x, 0.03, z, r, 1, r, 1, 0, 0, 0, 0);
  }

  /** A stump wherever a tree has been felled, for the part of the map in view (where the tree stood, at its size). */
  private drawStumps(): void {
    const { w, h, resT } = this.state.map;
    const hadTree = this.hadTree;
    const x0 = Math.max(0, Math.floor(this.cullMinX));
    const x1 = Math.min(w - 1, Math.floor(this.cullMaxX));
    const y0 = Math.max(0, Math.floor(this.cullMinZ));
    const y1 = Math.min(h - 1, Math.floor(this.cullMaxZ));
    for (let ty = y0; ty <= y1; ty++) {
      let i = ty * w + x0;
      for (let tx = x0; tx <= x1; tx++, i++) {
        if (hadTree[i] === 0 || resT[i] !== RT_NONE || this.wear[i] === 255) continue;
        const sc = 0.85 + hash2(tx, ty, 6) * 0.45;
        this.stumpPool.addYS(tx + 0.5 + (hash2(tx, ty, 1) - 0.5) * 0.36, 0, ty + 0.5 + (hash2(tx, ty, 2) - 0.5) * 0.36, sc, sc, sc, 1, 0, 1, 1, 1);
      }
    }
  }

  private drawBuilding(type: string, x: number, z: number, color: number, built: boolean, frac: number, size: number): void {
    const pool = this.bPools[type];
    if (!pool) return;
    if (!built) {
      // A building site: a staked-out plot, and scaffolding inside which the building rises as work goes on.
      this.m1.makeScale(size, 1, size);
      this.m1.setPosition(x, 0, z);
      this.propPools.site.add(this.m1);
      if (!BUILDINGS[type].walkable) {
        this.m1.makeScale(size * 0.93, this.models.buildings[type].height * 0.78 + 0.25, size * 0.93);
        this.m1.setPosition(x, 0, z);
        this.propPools.scaffold.add(this.m1);
      }
    }
    const sy = built ? 1 : 0.06 + 0.94 * frac;
    if (this.models.buildings[type].turns) {
      // Where it stands decides which way it is turned and how tall it is.
      this.m1.makeRotationY(hash2(Math.floor(x), Math.floor(z), 7) * Math.PI * 2);
      this.m1.scale(this.v1.set(1, sy * (0.82 + 0.36 * hash2(Math.floor(z), Math.floor(x), 19)), 1));
    } else {
      this.m1.makeScale(1, sy, 1);
    }
    this.m1.setPosition(x, 0, z);
    pool.add(this.m1, color);
  }

  /** True when a ground point lies outside what the camera shows (plus `pad` tiles). */
  private outOfView(x: number, z: number, pad: number): boolean {
    return x < this.cullMinX - pad || x > this.cullMaxX + pad || z < this.cullMinZ - pad || z > this.cullMaxZ + pad;
  }

  /** Work out which part of the ground the camera sees (allocation-free), for culling. */
  private updateCull(): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < 4; i++) {
      this.raycaster.setFromCamera(this.ndc.set(i === 0 || i === 3 ? -1 : 1, i < 2 ? 1 : -1), this.camera.lens);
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

  /**
   * One unit: which clip of its figure it is in, where in the clip, and an instance in its pool. The simulation
   * says what the unit is doing (`act`, the windup and cooldown timers, its order); how that looks is the figure's.
   */
  private drawUnit(e: Entity, x: number, z: number, color: number, alpha: number, dt: number): void {
    const fd = this.figs[e.type];
    if (!fd) return;
    const fig = fd.fig;
    let r = this.rs.get(e.id);
    const target = Math.atan2(e.dx, e.dy);
    if (!r) {
      // Units of a kind do not breathe in step: each starts its idle clip somewhere else.
      const u = (e.id * 0.137) % 1;
      const first = isAsleep(this.state, e) ? fd.sleep : fd.idle;
      const f = frameOf(first, u);
      r = { angle: target, lx: x, lz: z, stamp: this.stamp, hp: e.hp, hit: 0, still: 1, clip: first, u, frame: f, from: f, fade: 0 };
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
    if (e.act === ACT_MOVE && moved > 1e-4) r.still = 0;
    else r.still += dt;
    // Flinch when hurt: a short recoil, a lean back and a flash of the team colour.
    if (e.hp < r.hp - 0.01) r.hit = 1;
    r.hp = e.hp;
    if (r.hit > 0) r.hit = Math.max(0, r.hit - dt * 5.5);

    const def = UNITS[e.type];
    const atk = fd.attack;
    // The blow is driven by the unit's own timers: the windup runs the clip up to its strike, the time since the
    // strike runs it out. What is left of the reload after that is spent standing ready.
    const windupTicks = Math.max(1, Math.round(def.windup * TICK_RATE));
    const reloadTicks = Math.round(statsOf(this.state, e).reload * TICK_RATE);
    const sinceHit = reloadTicks - e.cd + alpha; // ticks since the last strike
    const recover = Math.max(2, Math.min((1 - atk.strike) * atk.secs * TICK_RATE, reloadTicks - windupTicks - 2));
    const was = r.clip;
    let clip: BakedClip;
    let u: number;
    let work = false;
    if (isAsleep(this.state, e)) {
      // A sleeper lies still whatever its timers say.
      clip = fd.sleep;
      u = (was === clip ? r.u : (e.id * 0.137) % 1) + dt / clip.secs;
    } else if (e.wind > 0) {
      clip = atk;
      u = atk.strike * Math.min(1, Math.max(0, 1 - (e.wind - alpha) / windupTicks));
    } else if (e.cd > 0 && sinceHit < recover) {
      clip = atk;
      u = atk.strike + (1 - atk.strike) * Math.max(0, sinceHit / recover);
    } else if (e.act === ACT_MOVE && r.still < WALK_GRACE) {
      // Feet and wheels go by the ground covered, so they do not slide whatever the unit's speed.
      clip = e.carry > 0 && def.canGather ? fd.carry : fd.walk;
      u = (was === fd.walk || was === fd.carry ? r.u : (e.id * 0.37) % 1) + moved / (fig.stride * UNIT_SCALE);
    } else if (e.act === ACT_GATHER || e.act === ACT_BUILD) {
      work = true;
      const o = e.order;
      if (e.act === ACT_BUILD) clip = fd.build;
      else if (o && o.t === 'gather') clip = o.res === WOOD ? fd.chop : o.res === FOOD ? fd.forage : fd.mine;
      else clip = fd.farm;
      u = (was === clip ? r.u : (e.id * 0.61) % 1) + dt / clip.secs;
      // Chips fly when the tool bites.
      if (this.ambient && was === clip && ((r.u < clip.strike && u >= clip.strike) || u >= 1 + clip.strike)) {
        const chip = e.act === ACT_BUILD ? 0xd2bb8e : !o || o.t !== 'gather' ? 0x86b24a
          : o.res === WOOD ? 0xc9a06a : o.res === GOLD ? 0xf2c63a : o.res === FOOD ? 0x86b24a : 0xb9bcc0;
        this.chips(x, z, r.angle, chip);
      }
    } else if (fd.rise !== fd.idle && fd.sleep !== fd.idle && (was === fd.sleep || (was === fd.rise && r.u < 1))) {
      // Woken, it gets up before it stands (unless it has to fight or move at once).
      clip = fd.rise;
      u = was === clip ? r.u + dt / clip.secs : 0;
    } else {
      clip = fd.idle;
      u = (was === clip ? r.u : (e.id * 0.137) % 1) + dt / clip.secs;
    }
    if (clip !== was) {
      r.from = r.frame;
      r.fade = 1;
      r.clip = clip;
    } else if (r.fade > 0) {
      r.fade = Math.max(0, r.fade - dt / CLIP_FADE);
    }
    if (clip.loop) u -= Math.floor(u);
    r.u = u;
    const frame = frameOf(clip, u);
    r.frame = frame;

    const hit = r.hit;
    const base = this.m1;
    base.makeRotationY(r.angle);
    const flinch = FLINCH[fig.kind];
    if (hit > 0) base.multiply(this.m2.makeRotationX(-hit * flinch[0]));
    base.scale(this.v1.set(UNIT_SCALE, UNIT_SCALE, UNIT_SCALE));
    const back = hit * flinch[1];
    base.setPosition(x - Math.sin(r.angle) * back, 0, z - Math.cos(r.angle) * back);
    const tint = hit > 0 ? this.colHit.setHex(color).lerp(WHITE, hit * 0.6) : color;
    fd.pool.add(base, tint, frame, r.from, r.fade);
    // What rides on a bone is eased from clip to clip as the shader eases the figure (it does so only with effects on).
    const fade = this.quality.fx > 0 ? r.fade : 0;
    // The tool the clip has in hand.
    const tool = fd.tools[clip.tool];
    if (tool) tool.add(this.m3.multiplyMatrices(base, boneMatrix(fig.baked, frame, fig.tools[clip.tool].bone, this.m2, r.from, fade)));
    // What a villager is carrying, wherever the clip has taken the bone it hangs on.
    if (e.carry > 0 && fig.carry && !work && clip !== atk) {
      const key = e.carryT === WOOD ? 'carryWood' : e.carryT === FOOD ? 'carryFood' : e.carryT === GOLD ? 'carryGold' : 'carryStone';
      this.m3.multiplyMatrices(base, boneMatrix(fig.baked, frame, fig.carry.bone, this.m2, r.from, fade));
      this.m3.multiply(this.m2.makeTranslation(fig.carry.x, fig.carry.y, fig.carry.z));
      this.propPools[key].add(this.m3);
    }
  }

  private drawDying(dt: number): void {
    let keep = 0;
    for (const d of this.dying) {
      d.t += dt;
      if (d.k === K_UNIT) {
        const fd = this.figs[d.type];
        if (!fd) continue;
        // The figure plays its death, lies a moment while its colours fade, then sinks into the ground. A great
        // beast lies longer and has further to sink.
        const die = fd.die;
        const great = fd.fig.kind === 'beast';
        const lie = die.secs + (great ? 3 : 0.6);
        if (d.t > lie + (great ? 2.4 : 1.2)) continue;
        this.dying[keep++] = d;
        if (this.outOfView(d.x, d.z, great ? 3 : 1)) continue;
        const lands = die.secs * 0.6;
        if (d.t >= lands && d.t - dt < lands) this.dust(d.x, d.z, great ? 14 : 3, great ? 1.3 : 0.3, 0xb9ab8e);
        const sink = Math.max(0, d.t - lie) * fd.fig.height * (great ? 0.5 : 0.6);
        this.m1.makeRotationY(d.angle);
        this.m1.scale(this.v1.set(UNIT_SCALE, UNIT_SCALE, UNIT_SCALE));
        this.m1.setPosition(d.x, -sink, d.z);
        const tint = this.colHit.setHex(d.color).lerp(ASH, Math.min(0.7, d.t * 0.5));
        const frame = frameOf(die, d.t / die.secs);
        fd.pool.add(this.m1, tint, frame, d.from >= 0 ? d.from : frame, d.from >= 0 ? Math.max(0, 1 - d.t / CLIP_FADE) : 0);
      } else {
        if (d.t > 0.7) continue;
        const pool = this.bPools[d.type];
        if (!pool) continue;
        this.dying[keep++] = d;
        if (this.outOfView(d.x, d.z, 3)) continue;
        const sy = Math.max(0.02, 1 - d.t / 0.7);
        this.m1.makeScale(1, sy, 1);
        this.m1.setPosition(d.x, 0, d.z);
        pool.add(this.m1, d.color);
      }
    }
    this.dying.length = keep;
  }

  private drawProjectiles(state: GameState, alpha: number, vision: Vision, newTick: boolean): void {
    const up = this.v2.set(0, 1, 0);
    const a = this.va;
    const b = this.vb;
    const fx = this.quality.fx > 0 && newTick;
    for (const p of state.projs) {
      const f0 = Math.min(1, (p.t + alpha) / p.dur);
      const f1 = Math.min(1, f0 + 0.04);
      const len = Math.hypot(p.tx - p.sx, p.ty - p.sy);
      if (p.splash > 0 && UNITS[p.srcType]?.hero) {
        // A hero's bolt is no stone: a shard of light from the head of the staff, nearly level, that draws two
        // smaller ones after it and drops sparks.
        const x = p.sx + (p.tx - p.sx) * f0;
        const z = p.sy + (p.ty - p.sy) * f0;
        if (x < this.cullMinX || x > this.cullMaxX || z < this.cullMinZ || z > this.cullMaxZ || !vision.isVisible(x, z)) continue;
        const c = this.col.setHex(SEER_LIGHT);
        const cs = Math.cos(this.fxTime * 9);
        const sn = Math.sin(this.fxTime * 9);
        for (let k = 0; k < 3; k++) {
          const fk = Math.max(0, f0 - k * 0.09);
          const size = 0.2 - k * 0.055;
          this.glowPool.addYS(
            p.sx + (p.tx - p.sx) * fk, 1.25 * (1 - fk) + 0.5 * fk + len * 0.05 * 4 * fk * (1 - fk), p.sy + (p.ty - p.sy) * fk,
            size, size * 1.8, size, cs, sn, c.r, c.g, c.b,
          );
        }
        if (fx) this.spawn(P_SPARK, x, 1.25 * (1 - f0) + 0.5 * f0, z, (Math.random() - 0.5) * 0.5, 0.3, (Math.random() - 0.5) * 0.5, 0.28, 0.07, SEER_LIGHT);
        continue;
      }
      const arc = Math.min(3.2, len * (p.splash > 0 ? 0.32 : 0.16));
      a.set(p.sx + (p.tx - p.sx) * f0, 0.75 * (1 - f0) + 0.3 * f0 + arc * 4 * f0 * (1 - f0), p.sy + (p.ty - p.sy) * f0);
      if (a.x < this.cullMinX || a.x > this.cullMaxX || a.z < this.cullMinZ || a.z > this.cullMaxZ) continue;
      if (!vision.isVisible(a.x, a.z)) continue;
      b.set(p.sx + (p.tx - p.sx) * f1, 0.75 * (1 - f1) + 0.3 * f1 + arc * 4 * f1 * (1 - f1), p.sy + (p.ty - p.sy) * f1);
      this.m1.lookAt(b, a, up);
      this.m1.setPosition(a);
      if (p.splash > 0) {
        this.propPools.boulder.add(this.m1);
        // A boulder trails dust along its arc.
        if (fx) this.spawn(P_SMOKE, a.x, a.y, a.z, 0, 0.1, 0, 0.5, 0.11, 0xb8b2a6);
      } else {
        this.propPools.arrow.add(this.m1);
        this.trailPool.add(this.m1);
        // An arrow about to land kicks up a puff where it strikes.
        if (fx && p.dur - p.t <= 1) this.spawn(P_DUST, p.tx, 0.12, p.ty, 0, 0.5, 0, 0.35, 0.09, 0xcbb893);
      }
    }
  }

  private drawParticles(dt: number): void {
    const p = this.pp;
    const pk = this.pk;
    const drag = Math.max(0, 1 - dt * 2.2);
    let i = 0;
    while (i < this.pn) {
      const o = i * PS;
      const age = p[o + 6] + dt;
      if (age >= p[o + 7]) {
        // Spent: the last live particle takes this row, and is looked at next.
        const last = --this.pn;
        if (last !== i) {
          const lo = last * PS;
          for (let k = 0; k < PS; k++) p[o + k] = p[lo + k];
          pk[i] = pk[last];
        }
        continue;
      }
      p[o + 6] = age;
      const f = age / p[o + 7];
      const kind = pk[i];
      let s = p[o + 8];
      if (kind === P_DEBRIS || kind === P_SPARK) {
        p[o + 4] -= (kind === P_SPARK ? 4.5 : 6) * dt;
        p[o] += p[o + 3] * dt;
        p[o + 1] += p[o + 4] * dt;
        p[o + 2] += p[o + 5] * dt;
        if (p[o + 1] < 0.03) { p[o + 1] = 0.03; p[o + 4] = 0; p[o + 3] *= 0.8; p[o + 5] *= 0.8; }
        s *= 1 - f;
        (kind === P_SPARK ? this.glowPool : this.particlePool).addYS(p[o], p[o + 1], p[o + 2], s, s, s, 1, 0, p[o + 9], p[o + 10], p[o + 11]);
      } else if (kind === P_FIRE) {
        p[o] += p[o + 3] * dt;
        p[o + 1] += p[o + 4] * dt;
        p[o + 2] += p[o + 5] * dt;
        s *= 1 - f * f;
        const a = age * 3 + p[o + 8] * 40;
        this.glowPool.addYS(p[o], p[o + 1], p[o + 2], s, s * 1.5, s, Math.cos(a), Math.sin(a), p[o + 9], p[o + 10], p[o + 11]);
      } else {
        // Smoke climbs and leans down-wind; dust rolls out and slows. Both swell, then thin away.
        if (kind === P_SMOKE) p[o] += 0.28 * f * dt;
        p[o] += p[o + 3] * dt;
        p[o + 1] += p[o + 4] * dt;
        p[o + 2] += p[o + 5] * dt;
        if (kind === P_DUST) { p[o + 3] *= drag; p[o + 4] *= drag; p[o + 5] *= drag; }
        s *= (0.5 + f * 1.3) * (f > 0.55 ? (1 - f) / 0.45 : 1);
        const a = age * 1.1 + p[o + 8] * 50;
        this.smokePool.addYS(p[o], p[o + 1], p[o + 2], s, s, s, Math.cos(a), Math.sin(a), p[o + 9], p[o + 10], p[o + 11]);
      }
      i++;
    }
  }

  private drawMarkers(dt: number): void {
    let keep = 0;
    for (const m of this.markers) {
      m.t += dt;
      if (m.t > m.life) continue;
      if (m.life > 1) {
        // A team signal: a steady mark in the sender's colour and a white one pulsing outwards, easy to find from far out.
        this.m1.makeScale(1.2, 1, 1.2);
        this.m1.setPosition(m.x, 0.08, m.z);
        this.markerPool.add(this.m1, m.color);
        const s = 1.2 + ((m.t * 1.3) % 1) * 2.6;
        this.m1.makeScale(s, 1, s);
        this.m1.setPosition(m.x, 0.07, m.z);
        this.ringPool.add(this.m1, 0xffffff); // a plain ring: the arrowheads would grow into wedges
      } else {
        // An order: four arrowheads close on the spot inside a ring that tightens around it.
        const k = 1 - m.t / m.life;
        const s = 0.22 + k * k * 0.8;
        this.m1.makeRotationY(k * 0.9);
        this.m1.scale(this.v1.set(s, 1, s));
        this.m1.setPosition(m.x, 0.06, m.z);
        this.markerPool.add(this.m1, m.color);
      }
      this.markers[keep++] = m;
    }
    this.markers.length = keep;
  }

  /**
   * What the selected units of the local player are set to do, on the ground: the route of a patrol, point by
   * point, with a larger mark where it began (a Shift+click there makes a round of it, and a round is drawn
   * closed); and for a defensive unit that has left its post, the post and the way back to it. For the first
   * ROUTE_UNITS units that have either, wherever on the map they are.
   */
  private drawRoutes(f: FrameInput): void {
    const state = f.state;
    let left = ROUTE_UNITS;
    for (const id of f.selection) {
      if (left <= 0) break;
      const e = state.rt.byId.get(id);
      if (!e || e.dead || e.k !== K_UNIT || e.owner !== f.localPlayer) continue;
      const x = e.px + (e.x - e.px) * f.alpha;
      const z = e.py + (e.y - e.py) * f.alpha;
      let drawn = false;
      // The post of a defensive unit that is away from it (gx is set while it guards one: see Entity.gx).
      if (e.gx >= 0 && (e.gx - x) * (e.gx - x) + (e.gy - z) * (e.gy - z) > POST_NEAR * POST_NEAR) {
        this.groundLine(x, z, e.gx, e.gy, POST_TINT);
        this.ring(e.gx, e.gy, 0.36, 0x7dff8a);
        drawn = true;
      }
      // Its patrol: the order it is at, or the one that waits while it fights or walks to where the route begins.
      let o = e.order;
      let at = -1;
      if (!o || o.t !== 'patrol') {
        o = null;
        for (let i = 0; i < e.queue.length; i++) {
          if (e.queue[i].t === 'patrol') { o = e.queue[i]; at = i; break; }
        }
      }
      if (o && o.t === 'patrol') {
        this.rn = 0;
        const pts = o.pts;
        if (o.bx >= 0) {
          // Begun: `pts` is all of the route.
          if (pts) for (let k = 0; k + 1 < pts.length; k += 2) this.routeTo(pts[k], pts[k + 1]);
          else { this.routeTo(o.bx, o.by); this.routeTo(o.x, o.y); }
        } else {
          // Still to begin: from where the unit stands, or from the end of the move it waits behind, if that is
          // what it waits behind; then the first point, then the points after it.
          const before = at > 0 ? e.queue[at - 1] : at === 0 ? e.order : null;
          if (at < 0) this.routeTo(x, z);
          else if (before && before.t === 'move') this.routeTo(before.x, before.y);
          this.routeTo(o.x, o.y);
          if (pts) for (let k = 0; k + 1 < pts.length; k += 2) this.routeTo(pts[k], pts[k + 1]);
        }
        if (o.d === 0 && this.rn > 2) this.groundLine(this.rx, this.rz, this.r0x, this.r0z, ROUTE_TINT);
        drawn = true;
      }
      if (drawn) left--;
    }
  }

  /** The next point of the route being drawn: a mark on it (a larger one on the first) and the line to it from the one before. */
  private routeTo(x: number, z: number): void {
    if (this.rn > 0) this.groundLine(this.rx, this.rz, x, z, ROUTE_TINT);
    else { this.r0x = x; this.r0z = z; }
    // A diamond: the quad turned by an eighth of a circle.
    const size = this.rn === 0 ? ROUTE_HEAD : ROUTE_DOT;
    this.routePool.addYS(x, 0.062, z, size, 1, size, Math.SQRT1_2, Math.SQRT1_2, ROUTE_TINT.r, ROUTE_TINT.g, ROUTE_TINT.b);
    this.rx = x;
    this.rz = z;
    this.rn++;
  }

  /** A thin line on the ground from one point to another. */
  private groundLine(x0: number, z0: number, x1: number, z1: number, tint: THREE.Color): void {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.sqrt(dx * dx + dz * dz);
    if (len < 0.05) return;
    this.routePool.addYS((x0 + x1) / 2, 0.06, (z0 + z1) / 2, len, 1, ROUTE_WIDTH, dx / len, -dz / len, tint.r, tint.g, tint.b);
  }

  private drawOverlay(): void {
    const ctx = this.octx;
    ctx.clearRect(0, 0, this.width, this.height);
    const cam = this.camera.lens;
    const v = this.v1;
    const bars = this.bars;
    const n = Math.min(bars.length, 700);
    // The heroes' plates are drawn last, over every other bar: a hero in a press of soldiers is still found.
    for (let pass = 0; pass < 2; pass++) {
      for (let i = pass === 0 ? 0 : bars.length - 1; pass === 0 ? i < n : i >= 0; i += pass === 0 ? 1 : -1) {
        const b = bars[i];
        if ((b.level > 0) !== (pass === 1)) continue;
        v.set(b.x, b.y, b.z).project(cam);
        if (v.z > 1 || v.x < -1.05 || v.x > 1.05 || v.y < -1.05 || v.y > 1.05) continue;
        const sx = (v.x * 0.5 + 0.5) * this.width;
        const sy = (-v.y * 0.5 + 0.5) * this.height;
        if (b.level > 0) {
          this.drawHeroPlate(ctx, b, sx, sy);
          continue;
        }
        const scale = Math.min(1.5, Math.max(0.55, 34 / this.camera.distance));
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
        if (b.inside > 0) {
          // The units sheltering in a building: their number in a dark disc with a pale rim, at the tail of its bar.
          const r = 8 * scale;
          const cx = sx + w / 2 + r + 1;
          const cy = sy + h / 2;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(12,14,20,0.94)';
          ctx.fill();
          ctx.lineWidth = Math.max(1, 1.3 * scale);
          ctx.strokeStyle = '#9fd8ff';
          ctx.stroke();
          ctx.fillStyle = '#e6f4ff';
          ctx.font = `700 ${Math.round(10.5 * scale)}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(b.inside), cx, cy + 0.5);
        }
      }
    }
    // (Over the bars and the plates: a box is on the screen for a second, and it is what the player has just asked for.)
    if (this.boxes.length > 0) this.drawBoxes(ctx);
  }

  /**
   * A hero's plate, over its head: a bar wider and thicker than a soldier's in a frame of gold, and at its
   * head a crowned disc in the owner's colour with the hero's level in it. It does not shrink as far as the
   * other bars when the view is far off, so a hero is found from any distance; and the local player's own
   * has a pointer over it.
   */
  private drawHeroPlate(ctx: CanvasRenderingContext2D, b: Bar, sx: number, sy: number): void {
    const scale = Math.min(1.5, Math.max(0.82, 34 / this.camera.distance));
    const w = b.w * scale;
    const h = 6 * scale;
    const r = 10.5 * scale;
    // The bar starts where the disc ends, and the two together sit over the middle of the hero.
    const x0 = sx - (w + r) / 2 + r;
    const cx = x0 - r * 0.72;
    const cy = sy + h / 2;
    const fr = Math.max(0, Math.min(1, b.frac));
    ctx.fillStyle = '#e2b659';
    ctx.fillRect(x0 - 2, sy - 2, w + 4, h + 4);
    ctx.fillStyle = 'rgba(8,10,14,0.92)';
    ctx.fillRect(x0 - 1, sy - 1, w + 2, h + 2);
    ctx.fillStyle = b.kind === 1 ? '#e2503f' : fr > 0.5 ? '#4fd15a' : fr > 0.25 ? '#e3c23c' : '#e2503f';
    ctx.fillRect(x0, sy, w * fr, h);
    // The crown: three points over the disc.
    const cw = r * 0.95;
    const base = cy - r * 0.78;
    const tip = cy - r * 1.75;
    ctx.beginPath();
    ctx.moveTo(cx - cw, base);
    ctx.lineTo(cx - cw, tip + r * 0.12);
    ctx.lineTo(cx - cw * 0.5, base - r * 0.42);
    ctx.lineTo(cx, tip);
    ctx.lineTo(cx + cw * 0.5, base - r * 0.42);
    ctx.lineTo(cx + cw, tip + r * 0.12);
    ctx.lineTo(cx + cw, base);
    ctx.closePath();
    ctx.fillStyle = '#ffd35a';
    ctx.fill();
    ctx.lineWidth = Math.max(1, 1.2 * scale);
    ctx.strokeStyle = 'rgba(40,26,4,0.9)';
    ctx.stroke();
    // The disc: the owner's colour, rimmed in gold, with the level in it.
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = b.tint;
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 2 * scale);
    ctx.strokeStyle = '#ffd35a';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r + ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(20,14,4,0.85)';
    ctx.stroke();
    const text = String(b.level);
    ctx.font = `800 ${Math.round((text.length > 1 ? 11 : 13) * scale)}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(2, 2.6 * scale);
    ctx.strokeStyle = 'rgba(8,10,14,0.9)';
    ctx.strokeText(text, cx, cy + 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, cx, cy + 0.5);
    if (b.own) {
      // The pointer over the player's own hero: it rises and falls a little, so that the eye goes to it first.
      const py = tip - 5 * scale - 2.5 * scale * (1 + Math.sin(this.fxTime * 4));
      const pw = 6 * scale;
      ctx.beginPath();
      ctx.moveTo(cx, py);
      ctx.lineTo(cx - pw, py - pw * 1.25);
      ctx.lineTo(cx + pw, py - pw * 1.25);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(8,10,14,0.9)';
      ctx.stroke();
    }
  }

  /**
   * The boxes round what orders were given on (orderbox.ts): each begins wide, closes in on its thing, stands
   * and fades. They are drawn on the overlay, so a box is in plain view whatever stands in front of its thing,
   * and they cost the world no draw call.
   */
  private drawBoxes(ctx: CanvasRenderingContext2D): void {
    const rect = this.rect;
    let keep = 0;
    for (const b of this.boxes) {
      b.t += this.fxDt;
      const look = boxLook(b.t, b.life, this.look);
      if (look.alpha <= 0) continue;
      const found = b.tile >= 0 ? this.tileRect(b.tile) : this.entityRect(b.id);
      if (found < 0) continue; // its thing is gone: the tree is felled, the enemy dead
      this.boxes[keep++] = b;
      if (found === 0) continue; // out of sight for now
      // A box is never smaller than can be made out, and stands a little clear of its thing.
      const pad = 4;
      let w = Math.max(18, rect[2] - rect[0] + pad * 2);
      let h = Math.max(18, rect[3] - rect[1] + pad * 2);
      const cx = (rect[0] + rect[2]) / 2;
      const cy = (rect[1] + rect[3]) / 2;
      w *= 1 + look.wide;
      h *= 1 + look.wide;
      const x0 = Math.round(cx - w / 2) + 0.5;
      const y0 = Math.round(cy - h / 2) + 0.5;
      const x1 = Math.round(cx + w / 2) + 0.5;
      const y1 = Math.round(cy + h / 2) + 0.5;
      // The whole box, thin, and its corners, strong: each first in black, so that it shows on leaves and on snow alike.
      const arm = Math.max(5, Math.min(26, Math.min(w, h) * 0.26));
      ctx.globalAlpha = look.alpha;
      ctx.lineJoin = 'miter';
      ctx.lineCap = 'butt';
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = pass === 0 ? 'rgba(0,0,0,0.6)' : b.color;
        ctx.lineWidth = pass === 0 ? 3 : 1;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.lineWidth = pass === 0 ? 5 : 3;
        ctx.beginPath();
        ctx.moveTo(x0, y0 + arm); ctx.lineTo(x0, y0); ctx.lineTo(x0 + arm, y0);
        ctx.moveTo(x1 - arm, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + arm);
        ctx.moveTo(x1, y1 - arm); ctx.lineTo(x1, y1); ctx.lineTo(x1 - arm, y1);
        ctx.moveTo(x0 + arm, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - arm);
        ctx.stroke();
      }
    }
    this.boxes.length = keep;
    ctx.globalAlpha = 1;
  }

  /** Where the resource of a tile is on the screen, into `rect`: 1 if it is there, 0 if not in sight, -1 if nothing is left of it. */
  private tileRect(tile: number): number {
    const { w, resT } = this.state.map;
    const tx = tile % w;
    const ty = Math.floor(tile / w);
    const key = propKey(resT[tile], tx, ty);
    const geo = this.models.props[key];
    if (!geo) return -1;
    const reach = this.reach[key] ?? (this.reach[key] = reachOf(geo));
    const at = propPlace(tx, ty, resT[tile] === RT_TREE, this.place);
    return this.roundRect(at.x, at.z, reach.r * at.sx, reach.h * at.sy);
  }

  /** The same for a unit or a building. A unit that the fog hides has no box while it is hidden. */
  private entityRect(id: number): number {
    const e = this.state.rt.byId.get(id);
    if (!e || e.dead) return -1;
    if (e.k === K_UNIT) {
      const model = this.models.units[e.type];
      if (!model) return -1;
      const x = e.px + (e.x - e.px) * this.fAlpha;
      const z = e.py + (e.y - e.py) * this.fAlpha;
      const mine = e.owner >= 0 && this.state.rt.teams[e.owner] === this.fTeam;
      if (!mine && this.fVision && !this.fVision.isVisible(x, z)) return 0;
      return this.roundRect(x, z, UNITS[e.type].radius * UNIT_SCALE + 0.12, model.height * UNIT_SCALE);
    }
    // A building is a block on its plot, as tall as it stands now; a field or a site just begun is nearly flat.
    const model = this.models.buildings[e.type];
    if (!model) return -1;
    const top = Math.max(0.25, model.height * (e.built ? 1 : 0.78) + (e.built ? 0 : 0.25));
    // A little inside its plot: no building fills it to the corners, and the box stands clear of it anyway.
    const half = e.size * 0.46;
    const rect = this.rect;
    rect[0] = rect[1] = Infinity;
    rect[2] = rect[3] = -Infinity;
    for (let i = 0; i < 8; i++) {
      if (!this.widen(e.x + (i & 1 ? half : -half), i & 4 ? top : 0, e.y + (i & 2 ? half : -half))) return 0;
    }
    return this.onScreen();
  }

  /**
   * The screen rectangle of something round that stands upright (a tree, a rock, a soldier): as wide as it is
   * across the view, from its top down to the near edge of the ground it stands on.
   */
  private roundRect(x: number, z: number, r: number, h: number): number {
    // The view's right and the way toward the camera, on the ground.
    const e = this.camera.lens.matrixWorld.elements;
    const rl = Math.hypot(e[0], e[2]) || 1;
    const rx = (e[0] / rl) * r;
    const rz = (e[2] / rl) * r;
    const rect = this.rect;
    rect[0] = rect[1] = Infinity;
    rect[2] = rect[3] = -Infinity;
    if (!this.widen(x - rx, 0, z - rz) || !this.widen(x + rx, 0, z + rz)) return 0;
    if (!this.widen(x - rx, h, z - rz) || !this.widen(x + rx, h, z + rz)) return 0;
    // The near edge of the ground it stands on, at half its width: a crown is wider than the foot under it.
    if (!this.widen(x - rz * 0.5, 0, z + rx * 0.5)) return 0;
    return this.onScreen();
  }

  /** Take a point of the world into `rect`. False if it is behind the camera. */
  private widen(x: number, y: number, z: number): boolean {
    const v = this.v1.set(x, y, z).project(this.camera.lens);
    if (v.z > 1) return false;
    const sx = (v.x * 0.5 + 0.5) * this.width;
    const sy = (-v.y * 0.5 + 0.5) * this.height;
    const rect = this.rect;
    if (sx < rect[0]) rect[0] = sx;
    if (sx > rect[2]) rect[2] = sx;
    if (sy < rect[1]) rect[1] = sy;
    if (sy > rect[3]) rect[3] = sy;
    return true;
  }

  /** 1 if any of `rect` is on the screen, 0 if none of it is. */
  private onScreen(): number {
    const rect = this.rect;
    return rect[2] < 0 || rect[0] > this.width || rect[3] < 0 || rect[1] > this.height ? 0 : 1;
  }

  // -------------------------------------------------------------------------
  // Picking
  // -------------------------------------------------------------------------

  /** Screen position (CSS px) of a world point, or null if behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    const v = this.v1.set(x, y, z).project(this.camera.lens);
    if (v.z > 1) return null;
    return { x: (v.x * 0.5 + 0.5) * this.width, y: (-v.y * 0.5 + 0.5) * this.height };
  }

  private setRay(sx: number, sy: number): THREE.Ray {
    this.raycaster.setFromCamera(this.ndc.set((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1), this.camera.lens);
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
    const pxPerTile = this.height / (2 * Math.tan((this.camera.lens.fov * Math.PI) / 360) * this.camera.distance);
    for (const e of state.ents) {
      if (e.k !== K_UNIT || e.dead) continue;
      if (Math.abs(e.x - ground.x) > 4 || Math.abs(e.y - ground.y) > 5) continue;
      if (!canSee(e)) continue;
      const model = this.models.units[e.type];
      if (!model) continue; // a unit without a figure is not drawn, so it cannot be clicked either
      const p = this.project(e.x, model.height * UNIT_SCALE * 0.45, e.y);
      if (!p) continue;
      const d = Math.hypot(p.x - sx, (p.y - sy) * 0.75);
      const body = UNITS[e.type].radius * UNIT_SCALE * pxPerTile;
      const lim = Math.max(12, body + 0.22 * pxPerTile);
      // The nearest by what is left to its edge, not to its middle: something big is not lost behind the small
      // things that stand round it, and a click on one of those still finds it.
      if (d < lim && d - body < bestD) { bestD = d - body; best = e; }
    }
    if (best) return { kind: 'unit', entity: best, x: ground.x, y: ground.y };
    // March the ray from above the tallest object down to the ground.
    const ray = this.raycaster.ray;
    const { w, h, resT } = state.map;
    const bgrid = state.rt.bgrid;
    // Ground that was never seen is drawn black, and what grows there is not to be found by clicking into the dark.
    const explored = this.fVision ? this.fVision.explored : null;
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
      if (rt !== RT_NONE && py <= (rt === RT_TREE ? 1.7 : 0.7) && (!explored || explored[ti] === 1)) return { kind: 'res', tile: ti, x: ground.x, y: ground.y };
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
    for (const key in this.figs) {
      const fd = this.figs[key];
      fd.pool.dispose();
      fd.mat.dispose();
      fd.depth.dispose();
      fd.tex.dispose();
    }
    for (const key in this.bPools) this.bPools[key].dispose();
    for (const key in this.propPools) this.propPools[key].dispose();
    this.rallyPool.dispose();
    this.stumpPool.dispose();
    this.trailPool.dispose();
    this.ringPool.mesh.geometry.dispose();
    this.bRingPool.mesh.geometry.dispose();
    this.markerPool.mesh.geometry.dispose();
    this.routePool.mesh.geometry.dispose();
    this.heroPool.mesh.geometry.dispose();
    this.beaconPool.mesh.geometry.dispose();
    this.beaconMat.map?.dispose();
    this.particlePool.mesh.geometry.dispose();
    this.smokePool.mesh.geometry.dispose();
    this.glowPool.mesh.geometry.dispose();
    this.blobPool.mesh.geometry.dispose(); // shared by the square blob pool
    this.ringPool.dispose();
    this.bRingPool.dispose();
    this.markerPool.dispose();
    this.routePool.dispose();
    this.heroPool.dispose();
    this.beaconPool.dispose();
    this.particlePool.dispose();
    this.smokePool.dispose();
    this.glowPool.dispose();
    this.blobPool.dispose();
    this.blobSqPool.dispose();
    this.blobMat.map?.dispose();
    this.blobSqMat.map?.dispose();
    for (const meshes of this.chunkMeshes.values()) for (const m of meshes) m.dispose();
    this.chunkMeshes.clear();
    for (const m of this.detailMeshes.values()) m.geometry.dispose();
    this.detailMeshes.clear();
    this.scratch = null;
    this.upNormals = null;
    this.ground.geometry.dispose();
    this.apron.geometry.dispose();
    (this.apron.material as THREE.Material).dispose();
    if (this.water) {
      this.water.geometry.dispose();
      (this.water.material as THREE.Material).dispose();
    }
    for (const m of [
      this.mat, this.groundMat, this.detailMat, this.partMat, this.smokeMat, this.glowMat, this.trailMat,
      this.ringMat, this.routeMat, this.blobMat, this.blobSqMat, this.ghostMat, this.wallGhostMat, this.beaconMat,
    ]) m.dispose();
    this.fow.dispose();
    this.scene.clear();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.overlay.remove();
  }
}

/** Order marker: a ring with four arrowheads inside it pointing at the centre (flat on the ground). */
function markerGeometry(): THREE.BufferGeometry {
  return ringWithHeads(0.8, 24, Math.PI / 4, 0.16, 0.56, 0.15);
}

/** The mark under a hero: a broad ring with four points outward, so that it is never taken for the ring of a selected unit. */
function heroMarkGeometry(): THREE.BufferGeometry {
  return ringWithHeads(0.8, 32, 0, 1.36, 0.97, 0.2);
}

/**
 * A hero's light, one piece for the two parts of it: a square that lies on the ground under the hero (the pool
 * of light) and one that stands on it (the shaft), which the renderer turns to the camera. The left half of
 * the texture is the pool's and the right half the shaft's (beaconTexture()).
 */
function beaconGeometry(): THREE.BufferGeometry {
  const p = BEACON_POOL;
  const w = BEACON_WIDE / 2;
  const hgt = BEACON_HIGH;
  const pos = new Float32Array([
    -p, 0, -p, p, 0, -p, p, 0, p, -p, 0, -p, p, 0, p, -p, 0, p,
    -w, 0, 0, w, 0, 0, w, hgt, 0, -w, 0, 0, w, hgt, 0, -w, hgt, 0,
  ]);
  const uv = new Float32Array([
    0, 0, 0.5, 0, 0.5, 1, 0, 0, 0.5, 1, 0, 1,
    0.5, 0, 1, 0, 1, 1, 0.5, 0, 1, 1, 0.5, 1,
  ]);
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/** The texture of a hero's light: on the left a round glow that fades outward, on the right a shaft that is brightest at its foot and its middle and fades upward and to its sides. White: the pool tints it. */
function beaconTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,0.62)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.3)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  // The shaft, a pixel at a time: the canvas has no gradient that fades two ways at once. (Row 0 is the top.)
  const img = ctx.createImageData(64, 64);
  for (let y = 0; y < 64; y++) {
    const up = 1 - y / 63;
    for (let x = 0; x < 64; x++) {
      const side = Math.abs(x - 31.5) / 31.5;
      const a = (1 - side) * Math.sqrt(1 - side) * (1 - up) * Math.sqrt(1 - up) * 0.9;
      const o = (y * 64 + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = 255;
      img.data[o + 2] = 255;
      img.data[o + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 64, 0);
  return new THREE.CanvasTexture(c);
}

/** A flat ring of outer radius 1 with four arrowheads, each from `tip` to a base of half width `half` at `back`, the first at angle `turn`. */
function ringWithHeads(inner: number, segments: number, turn: number, tip: number, back: number, half: number): THREE.BufferGeometry {
  const ring = new THREE.RingGeometry(inner, 1.0, segments).toNonIndexed();
  const v: number[] = [];
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + turn;
    const c = Math.cos(a);
    const s = Math.sin(a);
    v.push(c * tip, s * tip, 0, c * back - s * half, s * back + c * half, 0, c * back + s * half, s * back - c * half, 0);
  }
  const nor = new Float32Array(v.length);
  for (let i = 2; i < nor.length; i += 3) nor[i] = 1;
  const heads = new THREE.BufferGeometry();
  heads.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v), 3));
  heads.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  heads.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((v.length / 3) * 2), 2));
  const geo = mergeGeometries([ring, heads], false)!;
  ring.dispose();
  heads.dispose();
  geo.rotateX(-Math.PI / 2);
  return geo;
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

