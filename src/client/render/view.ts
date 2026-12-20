// The seam between the game screen and whatever draws the world.
//
// `GameSession`, the input handling and the minimap know the view of the
// world only as a `WorldView` with a `ViewCamera`. The view that exists is
// the three.js one in world.ts, and `createWorldView()` in index.ts is the
// one place that names it. Another renderer (a different library, flat
// sprites, a native engine behind a canvas) implements these two interfaces
// and is returned from there; nothing else in the client changes.
//
// A view only READS the simulation. It never changes it, and the simulation
// knows nothing of it. Positions are simulation tiles on the ground plane
// unless a comment says pixels; pixels are CSS pixels inside the view.

import type { Entity, GameState, SimEvent, Vision } from '../../sim';
import type { QualityProfile } from '../settings';

/** A building remembered under the fog: what was last seen of it. */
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

/** A wall line being placed: `n` tiles as x,y pairs, and for each whether a segment would go up there. */
export interface WallPreview {
  type: string;
  n: number;
  tiles: Int32Array;
  ok: Uint8Array;
}

/** Everything a view needs to draw one frame. The game screen reuses one object, so nothing is allocated. */
export interface FrameInput {
  state: GameState;
  /** How far the frame is between the last tick and the next, 0 to 1: movement is drawn in between. */
  alpha: number;
  /** Seconds since the last frame, and seconds since the view was made. */
  dt: number;
  time: number;
  localPlayer: number;
  team: number;
  vision: Vision;
  selection: Set<number>;
  ghosts: Map<number, Ghost>;
  placing: { type: string; tx: number; ty: number; ok: boolean } | null;
  /** A line of wall being placed, drawn a segment per tile, or null. */
  wall: WallPreview | null;
  /** Local player's colour slot, for the placement ghost. */
  color: number;
  /**
   * The colour every player is drawn in this frame (0xRRGGBB), by player id. The screen decides it: each player's
   * own colour, or one colour for each side. A view draws nothing of a player's in any other colour.
   */
  tints: number[];
  /** Centre of a resource tile being inspected (drawn with a ring), or null. */
  mark: { x: number; z: number } | null;
}

/** What is under a point of the screen. */
export interface PickResult {
  kind: 'unit' | 'building' | 'res' | 'ground';
  entity?: Entity;
  tile?: number;
  x: number;
  y: number;
}

/** The camera over the map, as the game screen steers it. */
export interface ViewCamera {
  /** Where it is heading: the ground point it looks at and how far off it stands. Set them; the view eases there. */
  tx: number;
  tz: number;
  dist: number;
  /** The furthest it pulls back. */
  readonly maxDist: number;
  /** Where it is this frame, on its way to `tx`, `tz` and `dist`. */
  readonly targetX: number;
  readonly targetZ: number;
  readonly distance: number;
  /** Look at a ground point at once, with no easing. */
  jump(x: number, z: number): void;
  /** Keep the target inside the map, after setting `tx` or `tz` directly. */
  clamp(): void;
  /** Move the view at once, with no easing (dragging the ground). */
  shift(dx: number, dz: number): void;
  /** Pan in the directions of the screen (right, forward), in tiles. */
  pan(right: number, forward: number): void;
  /** Come nearer (a factor below 1) or pull back (above 1), within the camera's limits. */
  zoom(factor: number): void;
}

/** A view of one game. */
export interface WorldView {
  /** The element the world is drawn on: pointer events are read from it. */
  readonly canvas: HTMLCanvasElement;
  readonly camera: ViewCamera;

  /** Draw one frame. */
  frame(f: FrameInput): void;
  /**
   * What the simulation reported since the last call (hits, deaths, resources used up). `fx` false keeps the
   * world in step but starts no effects: used while the game is run ahead with nothing drawn in between.
   */
  onEvents(events: SimEvent[], state: GameState, vision: Vision, fx?: boolean): void;
  /** Show the fog of war as `vision` has it, at once instead of fading there (a new game, a snapshot). */
  syncFog(vision: Vision): void;
  /** The element changed size. */
  resize(): void;
  setQuality(q: QualityProfile): void;
  /** Free everything the view holds. It is not used again. */
  dispose(): void;

  /**
   * What is under a point of the screen (pixels): the nearest unit first, then buildings and resources, then
   * bare ground. `canSee` leaves out what the fog hides, and can leave out more: a right click passes one that
   * looks past the player's own people (`orderSees()` in ../orders.ts). A resource on ground that was never
   * seen is not found: the view draws that ground black.
   */
  pick(sx: number, sy: number, state: GameState, canSee: (e: Entity) => boolean): PickResult | null;
  /** Where a point of the screen (pixels) meets the ground, or null if it looks at the sky. */
  groundAt(sx: number, sy: number): { x: number; y: number } | null;
  /** Where a point of the world (tiles, with `y` its height above the ground) is on the screen, or null if behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null;
  /** The units of `owner` inside a rectangle of the screen (pixels). */
  unitsInRect(x0: number, y0: number, x1: number, y1: number, state: GameState, owner: number): Entity[];
  /** The four ground points at the corners of the screen, for the minimap's view box. */
  viewCorners(): ({ x: number; y: number } | null)[];
  /** A ring on the ground that fades: where an order went, where an ally signalled. */
  addMarker(x: number, z: number, color: number, life?: number): void;
  /**
   * A box round a thing an order was given on, which closes in on it, stands for a moment (`life` seconds) and
   * goes: the resource of a tile that villagers were sent to. A ring on the ground would lie under the thing.
   */
  boxTile(tile: number, color: number, life?: number): void;
  /** The same round a unit or a building, by its id. It goes where a unit goes, and ends when its thing does. */
  boxEntity(id: number, color: number, life?: number): void;

  /** Draw calls and triangles of the last frame: the figures to compare before and after a change to a view. */
  stats(): { calls: number; triangles: number };
}

/** Is any part of a building's footprint in plain view? */
export function buildingVisible(vision: Vision, tx: number, ty: number, size: number): boolean {
  const { w, h, visible } = vision;
  for (let y = ty; y < ty + size; y++) {
    for (let x = tx; x < tx + size; x++) {
      if (x >= 0 && y >= 0 && x < w && y < h && visible[y * w + x]) return true;
    }
  }
  return false;
}
