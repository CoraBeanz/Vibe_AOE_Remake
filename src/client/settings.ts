// Player preferences that outlive a game: sound volume, graphics quality,
// camera scrolling, what a right click tells soldiers and whether the map is painted by side. Stored in localStorage;
// every screen reads the same object.

export type Quality = 'low' | 'medium' | 'high';

export interface Settings {
  /** Master volume, 0..1. */
  volume: number;
  quality: Quality;
  /** Move the camera when the pointer touches a window edge. */
  edgeScroll: boolean;
  /** Camera pan speed multiplier, 0.5..2. */
  scrollSpeed: number;
  /**
   * A plain right click sends soldiers on an attack-move, and Ctrl+right click is the plain walk. Off, it is the
   * other way round (src/client/amove.ts).
   */
  attackMove: boolean;
  /** Paint the map and the minimap by side (you, your allies, the enemy) instead of every player in their own colour. */
  sideColors: boolean;
}

/** What each quality level means for the renderer. */
export interface QualityProfile {
  /** Upper bound on devicePixelRatio. */
  pixelRatio: number;
  antialias: boolean;
  /** Real shadow maps (heavier); otherwise cheap blob shadows are drawn. */
  shadows: boolean;
  /**
   * Ground detail (grass tufts, flowers, pebbles, tree stumps): 0 none, 1 normal, 2 denser. At 0 units are
   * also drawn without their fine parts (hands, straps, ropes).
   */
  detail: 0 | 1 | 2;
  /**
   * Moving extras: cloud shadows, wind in trees and banners, water ripples, ground grain, distance haze,
   * softer fog edges, chimney and damage smoke. 0 compiles them out, 1 turns them on, 2 allows more smoke.
   */
  fx: 0 | 1 | 2;
}

export const QUALITY: Record<Quality, QualityProfile> = {
  low: { pixelRatio: 1, antialias: false, shadows: false, detail: 0, fx: 0 },
  medium: { pixelRatio: 1.5, antialias: true, shadows: false, detail: 1, fx: 1 },
  high: { pixelRatio: 2, antialias: true, shadows: true, detail: 2, fx: 2 },
};

export const QUALITY_NAMES: Record<Quality, string> = { low: 'Low', medium: 'Medium', high: 'High' };

const KEY = 'hm.settings';

const DEFAULTS: Settings = { volume: 0.6, quality: 'medium', edgeScroll: true, scrollSpeed: 1, attackMove: false, sideColors: false };

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null; // storage can be blocked (private mode, embedded frames)
  }
}

function load(): Settings {
  const out: Settings = { ...DEFAULTS };
  try {
    const raw = store()?.getItem(KEY);
    if (raw) {
      const j = JSON.parse(raw) as Partial<Settings>;
      if (typeof j.volume === 'number' && j.volume >= 0 && j.volume <= 1) out.volume = j.volume;
      if (j.quality === 'low' || j.quality === 'medium' || j.quality === 'high') out.quality = j.quality;
      if (typeof j.edgeScroll === 'boolean') out.edgeScroll = j.edgeScroll;
      if (typeof j.scrollSpeed === 'number' && j.scrollSpeed >= 0.5 && j.scrollSpeed <= 2) out.scrollSpeed = j.scrollSpeed;
      if (typeof j.attackMove === 'boolean') out.attackMove = j.attackMove;
      if (typeof j.sideColors === 'boolean') out.sideColors = j.sideColors;
    }
  } catch {
    // corrupt value: fall back to defaults
  }
  return out;
}

/** The live settings object. Change it through updateSettings(). */
export const settings: Settings = load();

type Listener = (s: Settings) => void;
const listeners = new Set<Listener>();

export function updateSettings(patch: Partial<Settings>): void {
  Object.assign(settings, patch);
  try {
    store()?.setItem(KEY, JSON.stringify(settings));
  } catch {
    // ignore: preferences just will not persist
  }
  for (const l of [...listeners]) l(settings);
}

/** Subscribe to changes; returns the unsubscribe function. */
export function onSettings(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Small JSON helpers for other remembered things (last skirmish setup etc.). */
export function loadJson<T>(key: string): T | null {
  try {
    const raw = store()?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function saveJson(key: string, value: unknown): void {
  try {
    store()?.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}
