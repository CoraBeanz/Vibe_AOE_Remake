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

const cache = new Map<string, Icon>();
let builtFor = -1;

const SIZE = 80;

function renderModels(colorSlot: number): void {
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
    cache.set(key, { url: renderer.domElement.toDataURL('image/png'), badge: '' });
  };
  for (const key in models.units) {
    shoot(key, models.units[key].parts.map((p) => ({ geo: p.geo, tint: p.tint })), -0.7);
  }
  for (const key in models.buildings) {
    const b = models.buildings[key];
    shoot(key, [{ geo: b.base, tint: false }, { geo: b.team, tint: true }], -0.6);
  }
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
  try {
    renderModels(colorSlot);
  } catch (err) {
    console.warn('icon rendering failed, using text icons', err);
  }
  cache.set('buildEco', glyph('ECO', '#3d6b3a'));
  cache.set('buildMil', glyph('WAR', '#7a3232'));
  cache.set('attackMove', glyph('ATK', '#8a3a2a'));
  cache.set('stop', glyph('STOP', '#4a4f5c'));
  cache.set('back', glyph('BACK', '#3b4050'));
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
