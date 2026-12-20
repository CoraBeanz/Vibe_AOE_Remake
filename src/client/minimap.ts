// The minimap: terrain and resources (cached), fog, units and buildings in
// the colour the screen draws their owner in (the owner's own, or the colour
// of a side: GameSession.tintCss), the camera's view box and alert pings. Left click or
// drag moves the camera; right click orders the selection there.

import {
  K_BUILDING, K_UNIT, PLAYER_COLORS, RT_BERRY, RT_GOLD, RT_NONE, RT_STONE, RT_TREE, SimEvent, T_DIRT, T_GRASS, T_ROCK,
  T_SAND, T_VOID, T_WATER,
} from '../sim';
import { BEAST_AWAKE, BEAST_NONE, BEAST_ROUSED, beastOf, beastPhase, CAMP_R, campGuards, LAIR_R, WILD } from '../sim';
import { buildingVisible } from './render';
import type { GameSession } from './session';

const TERRAIN_RGB: Record<number, [number, number, number]> = {
  [T_GRASS]: [86, 138, 58],
  [T_DIRT]: [136, 116, 72],
  [T_SAND]: [200, 184, 126],
  [T_WATER]: [58, 110, 150],
  [T_ROCK]: [104, 104, 100],
  [T_VOID]: [6, 8, 12],
};
const RES_RGB: Record<number, [number, number, number]> = {
  [RT_TREE]: [38, 84, 42],
  [RT_BERRY]: [214, 70, 110],
  [RT_GOLD]: [246, 200, 50],
  [RT_STONE]: [176, 180, 186],
};

/** The guarded camps on the minimap: rings and dots, the local player's own a little brighter. */
const CAMP_RING = 'rgba(232,226,208,0.32)';
const CAMP_RING_OWN = 'rgba(240,220,160,0.7)';
const CAMP_DOT = 'rgba(214,196,150,0.8)';
const CAMP_DOT_OWN = 'rgba(250,228,160,1)';

interface Ping {
  x: number;
  y: number;
  t: number;
  /** Set for a team signal (the sender's colour); undefined for an alert. */
  color?: string;
}

export class Minimap {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private s: GameSession;
  private terrain: HTMLCanvasElement;
  private tctx: CanvasRenderingContext2D;
  private timg: ImageData;
  private fog: HTMLCanvasElement;
  private fctx: CanvasRenderingContext2D;
  private fimg: ImageData;
  private dirty = true;
  private lastTerrain = -1e9;
  private pings: Ping[] = [];
  /** The left button is held on the minimap and the view follows the pointer. */
  dragging = false;
  private colors: string[];

  constructor(canvas: HTMLCanvasElement, session: GameSession) {
    this.canvas = canvas;
    this.s = session;
    this.ctx = canvas.getContext('2d')!;
    const { w, h } = session.state.map;
    this.terrain = document.createElement('canvas');
    this.terrain.width = w;
    this.terrain.height = h;
    this.tctx = this.terrain.getContext('2d')!;
    this.timg = this.tctx.createImageData(w, h);
    this.fog = document.createElement('canvas');
    this.fog.width = w;
    this.fog.height = h;
    this.fctx = this.fog.getContext('2d')!;
    this.fimg = this.fctx.createImageData(w, h);
    this.colors = PLAYER_COLORS.map((c) => `#${c.toString(16).padStart(6, '0')}`);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onUp);
    canvas.addEventListener('contextmenu', this.prevent);
  }

  dispose(): void {
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('pointercancel', this.onUp);
    c.removeEventListener('contextmenu', this.prevent);
  }

  private prevent = (e: Event) => e.preventDefault();

  /** Map position (tiles) under a pointer event on the minimap. */
  private at(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    const { w, h } = this.s.state.map;
    return {
      x: Math.min(w, Math.max(0, ((e.clientX - r.left) / r.width) * w)),
      y: Math.min(h, Math.max(0, ((e.clientY - r.top) / r.height) * h)),
    };
  }

  private onDown = (e: PointerEvent) => {
    e.preventDefault();
    const s = this.s;
    const p = this.at(e);
    if (e.button === 2) {
      if (s.placing || s.targeting) {
        s.cancelModes();
        s.hud.update();
      } else if (s.localPlayer >= 0) s.contextCommand({ kind: 'ground', x: p.x, y: p.y }, e.shiftKey, e.ctrlKey || e.metaKey);
      return;
    }
    if (e.button !== 0) return;
    if (e.altKey && !s.targeting) {
      s.sendSignal(p.x, p.y); // Alt+click: point at this place for the team
      return;
    }
    if (s.targeting) {
      s.confirmTarget({ kind: 'ground', x: p.x, y: p.y }, e.shiftKey);
      s.hud.update();
      return;
    }
    this.dragging = true;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    s.renderer.camera.jump(p.x, p.y);
  };

  private onMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const p = this.at(e);
    this.s.renderer.camera.jump(p.x, p.y);
  };

  private onUp = (e: PointerEvent) => {
    this.dragging = false;
    try {
      if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  /** Flash a ring at a map position: an alert, or with a PLAYER_COLORS slot a team signal in that colour. */
  ping(x: number, y: number, colorSlot = -1): void {
    this.pings.push({ x, y, t: performance.now(), color: colorSlot >= 0 ? this.colors[colorSlot] : undefined });
    if (this.pings.length > 8) this.pings.shift();
  }

  /** Resources changed: the cached terrain layer needs a refresh. */
  onEvents(events: SimEvent[]): void {
    for (const ev of events) {
      if (ev.t === 'res') {
        this.dirty = true;
        return;
      }
    }
  }

  private rebuildTerrain(): void {
    const { w, h, terrain, resT } = this.s.state.map;
    const d = this.timg.data;
    const n = w * h;
    for (let i = 0; i < n; i++) {
      const r = resT[i];
      const c = r !== RT_NONE ? RES_RGB[r] ?? TERRAIN_RGB[T_GRASS] : TERRAIN_RGB[terrain[i]] ?? TERRAIN_RGB[T_GRASS];
      const o = i * 4;
      // A little per-tile variation so large fields do not look flat.
      const k = r === RT_NONE ? 0.94 + (((i * 2654435761) >>> 24) & 15) / 128 : 1;
      d[o] = c[0] * k;
      d[o + 1] = c[1] * k;
      d[o + 2] = c[2] * k;
      d[o + 3] = 255;
    }
    this.tctx.putImageData(this.timg, 0, 0);
  }

  draw(): void {
    const s = this.s;
    const state = s.state;
    const canvas = this.canvas;
    const css = canvas.clientWidth;
    if (css === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const px = Math.round(css * dpr);
    if (canvas.width !== px || canvas.height !== px) {
      canvas.width = px;
      canvas.height = px;
    }
    const now = performance.now();
    if (this.dirty && now - this.lastTerrain > 600) {
      this.dirty = false;
      this.lastTerrain = now;
      this.rebuildTerrain();
    }
    const ctx = this.ctx;
    const { w, h } = state.map;
    const sc = px / w;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.terrain, 0, 0, px, px);

    // Fog layer: black where never seen, dimmed where seen before.
    const vision = s.vision;
    const vis = vision.visible;
    const exp = vision.explored;
    const fd = this.fimg.data;
    const n = w * h;
    for (let i = 0; i < n; i++) {
      const o = i * 4 + 3;
      fd[o - 3] = 14;
      fd[o - 2] = 17;
      fd[o - 1] = 24;
      fd[o] = vis[i] ? 0 : exp[i] ? 120 : 255;
    }
    this.fctx.putImageData(this.fimg, 0, 0);
    ctx.drawImage(this.fog, 0, 0, px, px);

    // The great beast's lair: its ring is drawn whatever the fog hides, because where it is and what the beast
    // is doing is known to everyone (the top bar says it too). Grey while it sleeps or is gone, gold while it is
    // awake, red and beating while someone fights it.
    const phase = beastPhase(state);
    if (phase !== BEAST_NONE) {
      const b = state.beast;
      ctx.beginPath();
      ctx.arc(b.x * sc, b.y * sc, LAIR_R * sc, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1, dpr) * (phase === BEAST_ROUSED ? 1.5 : 1);
      ctx.strokeStyle = phase === BEAST_ROUSED ? `rgba(255,110,90,${(0.7 + 0.3 * Math.sin(now / 160)).toFixed(2)})`
        : phase === BEAST_AWAKE ? 'rgba(240,200,90,0.95)' : 'rgba(232,226,208,0.5)';
      ctx.stroke();
    }

    // The guarded camps: public like the lair, so their rings are drawn whatever the fog hides. Lighter than the
    // lair's; the local player's own a little brighter than the others.
    const camps = state.camps;
    const me = s.localPlayer;
    ctx.lineWidth = Math.max(1, dpr) * 0.75;
    for (let c = 0; c < camps.length; c++) {
      const camp = camps[c];
      ctx.beginPath();
      ctx.arc(camp.x * sc, camp.y * sc, CAMP_R * sc, 0, Math.PI * 2);
      ctx.strokeStyle = camp.home === me ? CAMP_RING_OWN : CAMP_RING;
      ctx.stroke();
    }

    // Buildings, then units on top.
    const team = s.team;
    const teams = state.rt.teams;
    const players = state.players;
    // What the map is painted in: every player's own colour, or the colour of their side.
    const tint = s.tintCss;
    const neutral = '#e8e2d0';
    const minB = Math.round(3 * dpr);
    for (const e of state.ents) {
      if (e.k !== K_BUILDING || e.dead) continue;
      const mine = e.owner >= 0 && teams[e.owner] === team;
      if (!mine && !buildingVisible(vision, e.tx, e.ty, e.size)) continue;
      ctx.fillStyle = e.owner >= 0 ? tint[e.owner] : neutral;
      if (e.type === 'waystone') {
        // Waystones are objectives: a diamond with a dark rim, in the holder's colour.
        const r = Math.max(4 * dpr, 1.9 * sc);
        const x = e.x * sc;
        const y = e.y * sc;
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r, y);
        ctx.lineTo(x, y + r);
        ctx.lineTo(x - r, y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.75)';
        ctx.lineWidth = dpr;
        ctx.stroke();
        continue;
      }
      const size = Math.max(minB, e.size * sc);
      ctx.fillRect(e.x * sc - size / 2, e.y * sc - size / 2, size, size);
    }
    for (const g of s.ghosts.values()) {
      if (buildingVisible(vision, g.tx, g.ty, g.size)) continue; // drawn live above
      ctx.fillStyle = g.owner >= 0 ? tint[g.owner] : neutral;
      ctx.globalAlpha = 0.7;
      const size = Math.max(minB, g.size * sc);
      ctx.fillRect(g.x * sc - size / 2, g.y * sc - size / 2, size, size);
      ctx.globalAlpha = 1;
    }
    // Units: our side first, then everyone else on top, so an enemy in a crowd is never hidden.
    const dot = Math.max(Math.round(2.4 * dpr), Math.round(1.4 * sc));
    for (let pass = 0; pass < 2; pass++) {
      for (const e of state.ents) {
        if (e.k !== K_UNIT || e.dead || e.owner === WILD) continue;
        const mine = e.owner >= 0 && teams[e.owner] === team;
        if (mine !== (pass === 0)) continue;
        if (!mine && !vision.isVisible(e.x, e.y)) continue;
        ctx.fillStyle = e.owner >= 0 ? tint[e.owner] : neutral;
        ctx.fillRect(Math.round(e.x * sc - dot / 2), Math.round(e.y * sc - dot / 2), dot, dot);
      }
    }

    // Heroes, where they can be seen: a star of four points in the owner's colour with a pale rim, the shape
    // of the mark a hero stands on in the world and far bigger than a soldier's dot, found at a glance. The
    // player's own has a ring round it that swells and fades, so that nobody has to look for theirs.
    for (const p of players) {
      const h = p.hero;
      if (!h || h.id === 0) continue;
      const e = state.rt.byId.get(h.id);
      if (!e || e.dead) continue;
      if (teams[p.id] !== team && !vision.isVisible(e.x, e.y)) continue;
      const x = e.x * sc;
      const y = e.y * sc;
      const r = Math.max(5.5 * dpr, 2.3 * sc);
      const q = r * 0.36;
      if (p.id === me) {
        const beat = (now % 1400) / 1400;
        ctx.beginPath();
        ctx.arc(x, y, r * (1 + 0.9 * beat), 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1.5, 1.5 * dpr);
        ctx.strokeStyle = `rgba(255,255,255,${(0.85 * (1 - beat)).toFixed(2)})`;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + q, y - q);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x + q, y + q);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - q, y + q);
      ctx.lineTo(x - r, y);
      ctx.lineTo(x - q, y - q);
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(3, 3 * dpr);
      ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      ctx.stroke();
      ctx.fillStyle = tint[p.id];
      ctx.fill();
      ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeStyle = '#fff3c4';
      ctx.stroke();
    }

    // The beast itself, where it can be seen: bigger than anyone's soldier.
    const beast = phase !== BEAST_NONE ? beastOf(state) : undefined;
    if (beast && !beast.dead && vision.isVisible(beast.x, beast.y)) {
      ctx.beginPath();
      ctx.arc(beast.x * sc, beast.y * sc, Math.max(3 * dpr, 1.25 * sc), 0, Math.PI * 2);
      ctx.fillStyle = '#4a3b30';
      ctx.fill();
      ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeStyle = phase === BEAST_ROUSED ? '#ff8b7d' : '#e8e2d0';
      ctx.stroke();
    }

    // The middle of every camp: a dot, filled while it has guards and hollow while it is empty.
    if (camps.length > 0) {
      const r = Math.max(1.6 * dpr, 0.8 * sc);
      ctx.lineWidth = Math.max(1, dpr);
      for (let c = 0; c < camps.length; c++) {
        const camp = camps[c];
        const own = camp.home === me;
        ctx.beginPath();
        ctx.arc(camp.x * sc, camp.y * sc, r, 0, Math.PI * 2);
        if (campGuards(camp) > 0) {
          ctx.fillStyle = own ? CAMP_DOT_OWN : CAMP_DOT;
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        } else ctx.strokeStyle = own ? CAMP_RING_OWN : CAMP_RING;
        ctx.stroke();
      }
    }

    // The camera's view of the ground.
    const corners = s.renderer.viewCorners();
    if (corners.every((c) => c)) {
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = Math.max(1, dpr);
      ctx.beginPath();
      corners.forEach((c, i) => {
        if (i === 0) ctx.moveTo(c!.x * sc, c!.y * sc);
        else ctx.lineTo(c!.x * sc, c!.y * sc);
      });
      ctx.closePath();
      ctx.stroke();
    }

    // Alert pings: two expanding rings.
    if (this.pings.length > 0) {
      let keep = 0;
      for (const p of this.pings) {
        const age = (now - p.t) / 1000;
        if (age > (p.color ? 6 : 3.2)) continue;
        this.pings[keep++] = p;
        const phase = (age * 1.4) % 1;
        const x = p.x * sc;
        const y = p.y * sc;
        if (p.color) {
          // A team signal: a steady dot in the sender's colour under a white ring, so it cannot be taken for an alert.
          ctx.fillStyle = p.color;
          ctx.strokeStyle = 'rgba(0,0,0,0.8)';
          ctx.lineWidth = dpr;
          ctx.beginPath();
          ctx.arc(x, y, 3.5 * dpr, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.strokeStyle = `rgba(255,255,255,${(1 - phase).toFixed(2)})`;
        } else ctx.strokeStyle = `rgba(255,90,70,${(1 - phase).toFixed(2)})`;
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.arc(x, y, (3 + phase * 14) * dpr, 0, Math.PI * 2);
        ctx.stroke();
      }
      this.pings.length = keep;
    }
  }

  /** True while alert rings are animating (the session redraws faster then). */
  get animating(): boolean {
    return this.pings.length > 0;
  }
}
