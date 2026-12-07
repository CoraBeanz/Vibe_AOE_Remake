// Icons for the HUD. Unit and building icons are small renders of the real
// 3D models (so new content gets an icon for free); techs reuse the icon of
// the thing they improve; a few command icons are drawn with canvas 2D.

import * as THREE from 'three';
import { BUILDINGS, PLAYER_COLORS, TECHS, UNITS } from '../sim';
import { getModels } from './render/models';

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
  const shoot = (key: string, geos: { geo: THREE.BufferGeometry; tint: boolean }[], yaw: number) => {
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
    const r = Math.max(s.x, s.y, s.z) * 0.62;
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
    shoot(key, models.units[key].parts.map((p) => ({ geo: p.geo, tint: p.tint })), -0.7);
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
  // Back: a return arrow.
  cache.set('back', symbol('#3b4050', (c) => {
    c.strokeStyle = '#e6e9ef'; c.lineWidth = 7;
    c.beginPath(); c.moveTo(58, 54); c.lineTo(58, 36); c.lineTo(26, 36); c.stroke();
    c.beginPath(); c.moveTo(38, 24); c.lineTo(24, 36); c.lineTo(38, 48); c.stroke();
  }));
}

/** What a tech's icon should show: the unit/building it improves. */
function techBase(key: string): string {
  const t = TECHS[key];
  if (t.toAge !== undefined) return 'hall';
  for (const e of t.effects) {
    if (e.unit && e.unit.length) return e.unit[0];
    if (e.cls && e.cls.length) {
      const c = e.cls[0];
      return c === 'infantry' ? 'militia' : c === 'cavalry' ? 'knight' : c === 'archer' ? 'archer' : c === 'tower' ? 'tower' : 'militia';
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
