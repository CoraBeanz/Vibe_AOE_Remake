// Icons for the HUD. Unit and building icons are small renders of the real
// 3D models (so new content gets an icon for free); techs reuse the icon of
// the thing they improve; a few command icons are drawn with canvas 2D.

import * as THREE from 'three';
import { BUILDINGS, PLAYER_COLORS, TECHS, UNITS } from '../sim';
import { clipOf, posedParts } from './render/figure';
import { getModels } from './render/models';
import { frameOf } from './render/rig';

export interface Icon {
  url: string;
  /** Corner badge: 'up' for upgrades, roman numeral for ages, '' for none. */
  badge: string;
}

/** The icon set in the local player's colours (plus symbols and techs). */
const cache = new Map<string, Icon>();
/** Model renders per player colour slot (key -> image URL), made on first use and kept for the page's life. */
const sets = new Map<number, Map<string, string>>();
let builtFor = -1;

const SIZE = 80;

/** Unit and building renders in one player colour. Empty if this browser cannot render them. */
function modelUrls(colorSlot: number): Map<string, string> {
  let urls = sets.get(colorSlot);
  if (!urls) {
    urls = new Map();
    try {
      renderModels(colorSlot, urls);
    } catch (err) {
      console.warn('icon rendering failed, using text icons', err);
    }
    sets.set(colorSlot, urls);
  }
  return urls;
}

function renderModels(colorSlot: number, out: Map<string, string>): void {
  const models = getModels();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(SIZE, SIZE, false);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a5c, 1.6));
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
  sun.position.set(3, 6, 4);
  scene.add(sun);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const teamMat = new THREE.MeshLambertMaterial({ vertexColors: true, color: PLAYER_COLORS[colorSlot] });
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const group = new THREE.Group();
  scene.add(group);
  // `bust` is the height of a figure whose icon is its head and shoulders, not the whole of it (0 for the rest).
  const shoot = (key: string, geos: { geo: THREE.BufferGeometry; tint: boolean }[], yaw: number, bust = 0) => {
    group.clear();
    const box = new THREE.Box3();
    for (const g of geos) {
      const m = new THREE.Mesh(g.geo, g.tint ? teamMat : mat);
      group.add(m);
      g.geo.computeBoundingBox();
      if (g.geo.boundingBox && isFinite(g.geo.boundingBox.min.x)) box.union(g.geo.boundingBox);
    }
    group.rotation.y = yaw;
    const c = box.getCenter(new THREE.Vector3());
    const s = box.getSize(new THREE.Vector3());
    let r = Math.max(s.x, s.y, s.z) * 0.62;
    if (bust > 0) {
      c.set(0, bust * 0.64, 0);
      r = bust * 0.29;
    }
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.updateProjectionMatrix();
    const dir = new THREE.Vector3(0.0, 0.62, 1).normalize();
    cam.position.copy(c).addScaledVector(dir, 30);
    cam.lookAt(c);
    renderer.render(scene, cam);
    out.set(key, renderer.domElement.toDataURL('image/png'));
  };
  for (const key in models.units) {
    // A unit's portrait is its figure standing ready: the first moment of its idle clip.
    const fig = models.units[key];
    const parts = posedParts(fig, frameOf(clipOf(fig, 'idle'), 0));
    // A hero's icon is its head and shoulders: with its long sword or staff its whole figure is a thin stroke
    // at this size, and the four classes are told apart by their heads.
    shoot(key, parts, -0.7, UNITS[key]?.hero ? fig.height : 0);
    for (const p of parts) p.geo.dispose();
  }
  for (const key in models.buildings) {
    const b = models.buildings[key];
    shoot(key, [{ geo: b.base, tint: false }, { geo: b.team, tint: true }], -0.6);
  }
  mat.dispose();
  teamMat.dispose();
  renderer.dispose();
  renderer.forceContextLoss();
}

function glyph(text: string, bg: string, fg = '#fff'): Icon {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = fg;
  ctx.font = `700 ${text.length > 2 ? 22 : 34}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, SIZE / 2, SIZE / 2 + 2);
  return { url: c.toDataURL('image/png'), badge: '' };
}

/** A command symbol drawn with canvas paths on an 80 x 80 tile. */
function symbol(bg: string, draw: (ctx: CanvasRenderingContext2D) => void): Icon {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, SIZE);
  g.addColorStop(0, bg);
  g.addColorStop(1, '#151a24');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  draw(ctx);
  return { url: c.toDataURL('image/png'), badge: '' };
}

/** A gold coin, for the market symbols. */
function coin(c: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  c.fillStyle = '#9a7412';
  c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#e9b62f';
  c.beginPath(); c.arc(x, y, r - 2.5, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#ffd95e';
  c.beginPath(); c.arc(x, y, r - 6.5, 0, Math.PI * 2); c.fill();
}

/** The traded resources as drawn on the market symbols, by their RES_NAMES name; each is about 30 across, centred on x, y. */
const EMBLEMS: Record<string, (c: CanvasRenderingContext2D, x: number, y: number) => void> = {
  // A red fruit with a leaf.
  Food: (c, x, y) => {
    c.fillStyle = '#e0564a';
    c.beginPath(); c.arc(x, y + 3, 14, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#6b4a2a'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(x, y - 9); c.lineTo(x + 3, y - 16); c.stroke();
    c.fillStyle = '#6fbf4f';
    c.beginPath(); c.ellipse(x + 10, y - 13, 7, 3.5, -0.5, 0, Math.PI * 2); c.fill();
  },
  // A log, cut end towards the viewer.
  Wood: (c, x, y) => {
    c.fillStyle = '#9b6a3c';
    c.beginPath(); c.ellipse(x - 13, y, 6, 9, 0, 0, Math.PI * 2); c.fill();
    c.fillRect(x - 13, y - 9, 24, 18);
    c.fillStyle = '#d9aa6e';
    c.beginPath(); c.ellipse(x + 11, y, 6, 9, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#9b6a3c';
    c.beginPath(); c.ellipse(x + 11, y, 2.5, 4, 0, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#6e4826'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(x - 10, y - 3); c.lineTo(x + 2, y - 3); c.moveTo(x - 8, y + 4); c.lineTo(x, y + 4); c.stroke();
  },
  // A cut block of stone.
  Stone: (c, x, y) => {
    c.fillStyle = '#aab0ba';
    c.beginPath(); c.moveTo(x - 16, y + 12); c.lineTo(x - 12, y - 7); c.lineTo(x - 1, y - 14); c.lineTo(x + 13, y - 6); c.lineTo(x + 16, y + 12); c.closePath(); c.fill();
    c.fillStyle = '#7f8792';
    c.beginPath(); c.moveTo(x - 1, y - 14); c.lineTo(x + 13, y - 6); c.lineTo(x + 16, y + 12); c.lineTo(x + 3, y + 12); c.closePath(); c.fill();
  },
};

function drawSymbols(): void {
  // Build (economy): a cottage.
  cache.set('buildEco', symbol('#3d6b3a', (c) => {
    c.fillStyle = '#e8dcc0';
    c.fillRect(22, 40, 36, 24);
    c.fillStyle = '#c96f3a';
    c.beginPath(); c.moveTo(14, 42); c.lineTo(40, 18); c.lineTo(66, 42); c.closePath(); c.fill();
    c.fillStyle = '#5c3d24';
    c.fillRect(35, 48, 10, 16);
  }));
  // Build (military): a crenellated tower.
  cache.set('buildMil', symbol('#7a3232', (c) => {
    c.fillStyle = '#c9c7bd';
    c.fillRect(27, 30, 26, 36);
    c.fillRect(22, 18, 9, 14); c.fillRect(35.5, 18, 9, 14); c.fillRect(49, 18, 9, 14);
    c.fillRect(22, 28, 36, 6);
    c.fillStyle = '#3a2a1c';
    c.fillRect(36, 50, 8, 16);
  }));
  // Attack-move: a sword over a chevron.
  cache.set('attackMove', symbol('#8a3a2a', (c) => {
    c.strokeStyle = '#e9edf3'; c.lineWidth = 7;
    c.beginPath(); c.moveTo(22, 58); c.lineTo(56, 24); c.stroke();
    c.strokeStyle = '#d7a64a'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(20, 44); c.lineTo(36, 60); c.stroke();
    c.fillStyle = '#e9edf3';
    c.beginPath(); c.moveTo(62, 18); c.lineTo(60, 32); c.lineTo(48, 20); c.closePath(); c.fill();
  }));
  // Stop: an octagon with a bar.
  cache.set('stop', symbol('#4a4f5c', (c) => {
    c.fillStyle = '#d8544a';
    c.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i + 0.5) * (Math.PI / 4);
      c.lineTo(40 + Math.cos(a) * 25, 40 + Math.sin(a) * 25);
    }
    c.closePath(); c.fill();
    c.fillStyle = '#fff';
    c.fillRect(27, 35, 26, 10);
  }));
  // Patrol: two posts and the way there and back.
  cache.set('patrol', symbol('#2f5d7a', (c) => {
    c.strokeStyle = '#e9edf3'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(22, 30); c.lineTo(54, 30); c.stroke();
    c.beginPath(); c.moveTo(46, 21); c.lineTo(56, 30); c.lineTo(46, 39); c.stroke();
    c.strokeStyle = '#d7a64a';
    c.beginPath(); c.moveTo(58, 52); c.lineTo(26, 52); c.stroke();
    c.beginPath(); c.moveTo(34, 43); c.lineTo(24, 52); c.lineTo(34, 61); c.stroke();
    c.fillStyle = '#e9edf3';
    c.beginPath(); c.arc(14, 30, 5, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#d7a64a';
    c.beginPath(); c.arc(66, 52, 5, 0, Math.PI * 2); c.fill();
  }));
  // Take shelter: a hall's doorway with an arrow going in.
  cache.set('shelter', symbol('#35587a', (c) => {
    c.fillStyle = '#c9c7bd';
    c.beginPath(); c.moveTo(16, 66); c.lineTo(16, 34); c.lineTo(40, 14); c.lineTo(64, 34); c.lineTo(64, 66); c.closePath(); c.fill();
    c.fillStyle = '#1d2430';
    c.beginPath(); c.moveTo(30, 66); c.lineTo(30, 46); c.quadraticCurveTo(40, 34, 50, 46); c.lineTo(50, 66); c.closePath(); c.fill();
    c.strokeStyle = '#ffd95a'; c.lineWidth = 5;
    c.beginPath(); c.moveTo(40, 70); c.lineTo(40, 52); c.stroke();
    c.beginPath(); c.moveTo(33, 58); c.lineTo(40, 50); c.lineTo(47, 58); c.stroke();
  }));
  // Sound the alarm: a horn and the sound of it.
  cache.set('alarm', symbol('#8a4a22', (c) => {
    c.fillStyle = '#e8dcc0';
    c.beginPath(); c.moveTo(14, 34); c.lineTo(22, 34); c.lineTo(50, 20); c.lineTo(50, 60); c.lineTo(22, 46); c.lineTo(14, 46); c.closePath(); c.fill();
    c.fillStyle = '#d7a64a';
    c.fillRect(22, 33, 5, 14);
    c.strokeStyle = '#ffe9a8'; c.lineWidth = 4;
    c.beginPath(); c.arc(50, 40, 10, -0.9, 0.9); c.stroke();
    c.beginPath(); c.arc(50, 40, 18, -0.9, 0.9); c.stroke();
  }));
  // All clear: the doorway with an arrow coming out.
  cache.set('allClear', symbol('#3d6b3a', (c) => {
    c.fillStyle = '#c9c7bd';
    c.beginPath(); c.moveTo(16, 66); c.lineTo(16, 34); c.lineTo(40, 14); c.lineTo(64, 34); c.lineTo(64, 66); c.closePath(); c.fill();
    c.fillStyle = '#1d2430';
    c.beginPath(); c.moveTo(30, 66); c.lineTo(30, 46); c.quadraticCurveTo(40, 34, 50, 46); c.lineTo(50, 66); c.closePath(); c.fill();
    c.strokeStyle = '#8dff9a'; c.lineWidth = 5;
    c.beginPath(); c.moveTo(40, 48); c.lineTo(40, 68); c.stroke();
    c.beginPath(); c.moveTo(33, 61); c.lineTo(40, 70); c.lineTo(47, 61); c.stroke();
  }));
  // Aggressive stance: two crossed blades.
  cache.set('stanceAggressive', symbol('#8a2f2a', (c) => {
    c.strokeStyle = '#e9edf3'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(20, 60); c.lineTo(58, 22); c.stroke();
    c.beginPath(); c.moveTo(60, 60); c.lineTo(22, 22); c.stroke();
    c.strokeStyle = '#d7a64a'; c.lineWidth = 5;
    c.beginPath(); c.moveTo(18, 46); c.lineTo(34, 62); c.stroke();
    c.beginPath(); c.moveTo(62, 46); c.lineTo(46, 62); c.stroke();
  }));
  // Defensive stance: a shield.
  cache.set('stanceDefensive', symbol('#2f6a5a', (c) => {
    c.fillStyle = '#c9ced8';
    c.beginPath();
    c.moveTo(20, 18); c.lineTo(60, 18); c.lineTo(60, 40);
    c.quadraticCurveTo(58, 58, 40, 68);
    c.quadraticCurveTo(22, 58, 20, 40);
    c.closePath(); c.fill();
    c.strokeStyle = '#d7a64a'; c.lineWidth = 5;
    c.beginPath(); c.moveTo(40, 22); c.lineTo(40, 62); c.stroke();
    c.beginPath(); c.moveTo(24, 36); c.lineTo(56, 36); c.stroke();
  }));
  // Hold position: a spot marked off at its four corners.
  cache.set('stanceHold', symbol('#4d4a7a', (c) => {
    c.strokeStyle = '#e9edf3'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(16, 30); c.lineTo(16, 16); c.lineTo(30, 16); c.stroke();
    c.beginPath(); c.moveTo(50, 16); c.lineTo(64, 16); c.lineTo(64, 30); c.stroke();
    c.beginPath(); c.moveTo(64, 50); c.lineTo(64, 64); c.lineTo(50, 64); c.stroke();
    c.beginPath(); c.moveTo(30, 64); c.lineTo(16, 64); c.lineTo(16, 50); c.stroke();
    c.fillStyle = '#d7a64a';
    c.beginPath(); c.arc(40, 40, 10, 0, Math.PI * 2); c.fill();
  }));
  // Market: the resource above, gold below, and an arrow for which way the trade goes.
  for (const res in EMBLEMS) {
    for (const buy of [false, true]) {
      cache.set(`${buy ? 'buy' : 'sell'}${res}`, symbol(buy ? '#2f5d7a' : '#6b5a26', (c) => {
        EMBLEMS[res](c, 50, 27);
        coin(c, 22, 58, 12);
        // The arrowhead sits between the two and points at what you receive.
        const d = buy ? -1 : 1;
        c.fillStyle = '#f1f4f8';
        c.beginPath();
        c.moveTo(36 - 9 * d, 44 + 9 * d); c.lineTo(36 + 9 * d, 44 + 1 * d); c.lineTo(36 - 1 * d, 44 - 9 * d);
        c.closePath(); c.fill();
      }));
    }
  }
  // Tribute: a chest and an arrow away from it.
  cache.set('tribute', symbol('#5a3f7a', (c) => {
    c.fillStyle = '#8a5a30';
    c.fillRect(14, 40, 38, 24);
    c.fillStyle = '#a8703c';
    c.beginPath(); c.moveTo(14, 40); c.quadraticCurveTo(33, 22, 52, 40); c.closePath(); c.fill();
    c.fillStyle = '#e9b62f';
    c.fillRect(14, 38, 38, 5); c.fillRect(29, 38, 8, 14);
    c.strokeStyle = '#f1f4f8'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(50, 30); c.lineTo(66, 14); c.stroke();
    c.beginPath(); c.moveTo(54, 13); c.lineTo(67, 13); c.lineTo(67, 26); c.stroke();
  }));
  // Back: a return arrow.
  cache.set('back', symbol('#3b4050', (c) => {
    c.strokeStyle = '#e6e9ef'; c.lineWidth = 7;
    c.beginPath(); c.moveTo(58, 54); c.lineTo(58, 36); c.lineTo(26, 36); c.stroke();
    c.beginPath(); c.moveTo(38, 24); c.lineTo(24, 36); c.lineTo(38, 48); c.stroke();
  }));
  // Spies (a technology with a symbol of its own, see OWN_SYMBOL): a hooded head, two eyes in its shadow.
  cache.set('spies', symbol('#3b3554', (c) => {
    c.fillStyle = '#59627a';
    c.beginPath(); c.moveTo(12, 70); c.quadraticCurveTo(14, 26, 40, 10); c.quadraticCurveTo(66, 26, 68, 70); c.closePath(); c.fill();
    c.fillStyle = '#2b3140';
    c.beginPath(); c.moveTo(18, 70); c.quadraticCurveTo(19, 30, 40, 17); c.quadraticCurveTo(61, 30, 62, 70); c.closePath(); c.fill();
    c.fillStyle = '#0d1017';
    c.beginPath(); c.ellipse(40, 46, 15, 18, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#f0d27a';
    c.beginPath(); c.ellipse(33.5, 43, 4.2, 2.4, 0.2, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(46.5, 43, 4.2, 2.4, -0.2, 0, Math.PI * 2); c.fill();
  }));
}

/**
 * Technologies that improve nothing one could show and have a symbol of their own instead, drawn under their
 * key in drawSymbols(). Like every symbol it looks the same in every player's colours.
 */
const OWN_SYMBOL = new Set(['spies']);

/** What a tech's icon should show: the unit/building it improves. */
function techBase(key: string): string {
  if (OWN_SYMBOL.has(key)) return key;
  const t = TECHS[key];
  if (t.toAge !== undefined) return 'hall';
  for (const e of t.effects) {
    if (e.unit && e.unit.length) return e.unit[0];
    if (e.cls && e.cls.length) {
      const c = e.cls[0];
      return c === 'infantry' ? 'militia' : c === 'cavalry' ? 'knight' : c === 'archer' ? 'archer' : c === 'tower' ? 'tower' : c === 'building' ? 'keep' : c === 'siege' ? 'ram' : 'militia';
    }
    if (e.p) {
      if (e.p === 'gather1') return 'lumberyard';
      if (e.p === 'gather2' || e.p === 'gather3') return 'minecamp';
      if (e.p === 'farm') return 'farm';
      return 'villager';
    }
    if (e.flag) return 'archer';
  }
  return 'forge';
}

const ROMAN = ['I', 'II', 'III', 'IV'];

/** Build (or rebuild, if the player colour changed) the icon set. */
export function initIcons(colorSlot: number): void {
  if (builtFor === colorSlot) return;
  cache.clear();
  builtFor = colorSlot;
  for (const [key, url] of modelUrls(colorSlot)) cache.set(key, { url, badge: '' });
  drawSymbols();
  // Make sure every tech has its (derived) icon cached too.
  for (const key in TECHS) getIcon(key);
}

/**
 * Stylesheet text that gives every icon key a class: `.ic-<key>` shows it in
 * the local player's colours, and with `colorSlot` given, `.pc<slot>.ic-<key>`
 * shows the same icon in that player's colours (for looking at someone
 * else's units). Keys that share a picture share one rule.
 */
export function iconCss(colorSlot = builtFor): string {
  const own = colorSlot === builtFor;
  const urls = own ? null : modelUrls(colorSlot);
  const prefix = own ? '' : `.pc${colorSlot}`;
  const groups = new Map<string, string[]>();
  for (const [key, icon] of cache) {
    let url = icon.url;
    if (urls) {
      const u = urls.get(TECHS[key] ? techBase(key) : key);
      if (!u) continue; // command symbols look the same in every colour
      url = u;
    }
    const list = groups.get(url);
    if (list) list.push(key);
    else groups.set(url, [key]);
  }
  let css = '';
  for (const [url, keys] of groups) css += `${keys.map((k) => `${prefix}.ic-${k}`).join(',')}{background-image:url(${url})}\n`;
  return css;
}

/** The colour slot the default icon set was built for. */
export function iconColor(): number {
  return builtFor;
}

export function getIcon(key: string): Icon {
  const hit = cache.get(key);
  if (hit) return hit;
  let icon: Icon;
  if (TECHS[key]) {
    const base = cache.get(techBase(key));
    const t = TECHS[key];
    icon = { url: base ? base.url : glyph(t.name.slice(0, 2), '#555').url, badge: t.toAge !== undefined ? ROMAN[t.toAge] : 'up' };
  } else {
    const name = UNITS[key]?.name ?? BUILDINGS[key]?.name ?? key;
    icon = glyph(name.slice(0, 2).toUpperCase(), '#55606e');
  }
  cache.set(key, icon);
  return icon;
}
