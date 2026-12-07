// One running game on this machine: owns the driver (simulation), the 3D
// renderer, input, HUD and minimap, and turns player input into Commands.

import {
  AGE_NAMES, BUILDINGS, canPlace, Command, Entity, FOOD, GameState, K_BUILDING, K_UNIT, PLAYER_COLORS, Player,
  RT_NONE, SimEvent, statsOf, techCost, TECHS, TICK_RATE, UNITS, Vision, areEnemies, canAfford,
} from '../sim';
import type { Driver } from '../net/driver';
import { Audio } from './audio';
import { Hud } from './hud';
import { Input } from './input';
import { Minimap } from './minimap';
import { buildingVisible, Ghost, PickResult, WorldRenderer } from './render/world';

export interface CmdButton {
  slot: number;
  /** Icon key: unit/building/tech key or a symbol name. */
  icon: string;
  title: string;
  desc: string;
  cost?: number[];
  time?: number;
  enabled: boolean;
  /** Why the button is disabled. */
  why?: string;
  /** Small number badge (queued count). */
  badge?: number;
  action: (shift: boolean) => void;
}

export const SLOT_KEYS = 'QWERTASDFGZXCVB';

export interface SessionOptions {
  onExit: () => void;
}

export class GameSession {
  readonly driver: Driver;
  readonly root: HTMLElement;
  readonly renderer: WorldRenderer;
  readonly hud: Hud;
  readonly input: Input;
  readonly minimap: Minimap;
  readonly vision: Vision;
  readonly audio: Audio;
  readonly selection = new Set<number>();
  readonly ghosts = new Map<number, Ghost>();
  private groups: number[][] = [];
  /** Building type being placed, or null. */
  placing: string | null = null;
  placeTile: { tx: number; ty: number; ok: boolean } | null = null;
  /** Waiting for a target click for this command, or null. */
  targeting: 'attackMove' | null = null;
  /** Open build submenu: '' | 'eco' | 'mil'. */
  menu = '';
  private raf = 0;
  private lastFrame = 0;
  private time = 0;
  private lastVisionTick = -100;
  private lastHud = 0;
  private lastMini = 0;
  private opts: SessionOptions;
  private over = false;
  private lastAlert: { x: number; y: number } | null = null;
  private lastAttackAlert = -1000;
  private idleCycle = 0;
  private fpsAcc = 0;
  private fpsN = 0;
  fps = 0;

  constructor(root: HTMLElement, driver: Driver, opts: SessionOptions) {
    this.root = root;
    this.driver = driver;
    this.opts = opts;
    root.innerHTML = '';
    const view = document.createElement('div');
    view.className = 'game-view';
    root.appendChild(view);
    const state = driver.state;
    this.renderer = new WorldRenderer(view, state);
    this.vision = new Vision(state.map.w, state.map.h);
    this.audio = new Audio();
    this.hud = new Hud(root, this);
    this.minimap = new Minimap(this.hud.minimapCanvas, this);
    this.input = new Input(view, this);
    const start = this.localPlayer >= 0 ? state.map.starts[this.localPlayer] : { x: state.map.w / 2, y: state.map.h / 2 };
    this.renderer.rig.jump(start.x, start.y + 2);
    window.addEventListener('resize', this.onResize);
    this.updateVision(true);
    this.renderer.fow.update(this.vision, 1);
  }

  get state(): GameState {
    return this.driver.state;
  }

  get localPlayer(): number {
    return this.driver.localPlayer;
  }

  get player(): Player | null {
    return this.localPlayer >= 0 ? this.state.players[this.localPlayer] : null;
  }

  get team(): number {
    const p = this.player;
    return p ? p.team : -1;
  }

  private onResize = () => {
    this.renderer.resize();
  };

  start(): void {
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.hud.dispose();
    this.renderer.dispose();
    this.driver.dispose();
  }

  exit(): void {
    this.stop();
    this.opts.onExit();
  }

  // ---------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;
    this.fpsAcc += dt;
    this.fpsN++;
    if (this.fpsAcc >= 0.5) {
      this.fps = Math.round(this.fpsN / this.fpsAcc);
      this.fpsAcc = 0;
      this.fpsN = 0;
    }
    this.input.update(dt);
    const alpha = this.driver.update(now, this.afterStep);
    const state = this.state;
    if (state.tick - this.lastVisionTick >= 3) this.updateVision(false);
    this.updatePlacement();
    this.renderer.frame({
      state,
      alpha,
      dt,
      time: this.time,
      localPlayer: this.localPlayer,
      team: this.team,
      vision: this.vision,
      selection: this.selection,
      ghosts: this.ghosts,
      placing: this.placing && this.placeTile ? { type: this.placing, ...this.placeTile } : null,
      color: this.player ? this.player.color : 0,
    });
    if (now - this.lastHud > 100) {
      this.lastHud = now;
      this.hud.update();
    }
    if (now - this.lastMini > 120) {
      this.lastMini = now;
      this.minimap.draw();
    }
  };

  /** Called after every simulation tick. */
  private afterStep = (state: GameState) => {
    const events = state.events;
    if (events.length === 0) return;
    this.renderer.onEvents(events, state, this.vision);
    for (const ev of events) this.handleEvent(ev, state);
  };

  private handleEvent(ev: SimEvent, state: GameState): void {
    const me = this.localPlayer;
    switch (ev.t) {
      case 'death':
        this.selection.delete(ev.id);
        if (this.vision.isVisible(ev.x, ev.y)) this.audio.play(ev.k === K_BUILDING ? 'crash' : 'death', this.volumeAt(ev.x, ev.y));
        break;
      case 'attacked':
        if (ev.owner === me && state.tick - this.lastAttackAlert > 20 * 8) {
          this.lastAttackAlert = state.tick;
          this.lastAlert = { x: ev.x, y: ev.y };
          this.hud.alert(ev.k === K_BUILDING ? 'Your settlement is under attack!' : 'Your units are under attack!', 'bad');
          this.minimap.ping(ev.x, ev.y);
          this.audio.play('alarm', 0.5);
        }
        break;
      case 'age':
        if (ev.owner === me) {
          this.hud.alert(`You have reached the ${AGE_NAMES[ev.age]}!`, 'good');
          this.audio.play('fanfare', 0.6);
        } else {
          this.hud.alert(`${state.players[ev.owner].name} reached the ${AGE_NAMES[ev.age]}.`, 'info');
        }
        break;
      case 'tech':
        if (ev.owner === me) {
          this.hud.alert(`Research complete: ${TECHS[ev.key].name}`, 'good');
          this.audio.play('done', 0.4);
        }
        break;
      case 'built':
        if (ev.owner === me) this.audio.play('done', 0.3);
        break;
      case 'trained':
        if (ev.owner === me) this.audio.play('pop', 0.25);
        break;
      case 'fire':
        if (this.vision.isVisible(ev.x, ev.y)) this.audio.play(ev.type === 'catapult' ? 'thud' : 'bow', this.volumeAt(ev.x, ev.y) * 0.5);
        break;
      case 'strike':
        if (this.vision.isVisible(ev.x, ev.y)) this.audio.play(ev.type === 'villager' ? 'chop' : 'clang', this.volumeAt(ev.x, ev.y) * 0.45);
        break;
      case 'impact':
        if (this.vision.isVisible(ev.x, ev.y)) this.audio.play('crash', this.volumeAt(ev.x, ev.y) * 0.6);
        break;
      case 'note':
        if (ev.player === me) {
          this.hud.alert(ev.msg, 'bad');
          this.audio.play('deny', 0.4);
        }
        break;
      case 'waystone':
        if (ev.owner >= 0) {
          const p = state.players[ev.owner];
          this.hud.alert(ev.owner === me ? 'You claimed a Waystone.' : `${p.name} claimed a Waystone.`, ev.owner === me ? 'good' : 'info');
        } else if (ev.prev === me) {
          this.hud.alert('You lost a Waystone!', 'bad');
        }
        break;
      case 'rank':
        break;
      case 'defeat':
        this.hud.alert(ev.player === me ? 'You have been defeated.' : `${state.players[ev.player].name} has been defeated.`, ev.player === me ? 'bad' : 'info');
        if (ev.player === me) this.showEnd(false);
        break;
      case 'win':
        if (!this.over) this.showEnd(ev.team === this.team);
        break;
    }
  }

  private showEnd(won: boolean): void {
    if (this.over) return;
    this.over = true;
    this.selection.clear();
    this.cancelModes();
    this.hud.showGameOver(won);
    this.audio.play(won ? 'fanfare' : 'alarm', 0.6);
  }

  /** Loudness of a world sound by distance from the camera target. */
  private volumeAt(x: number, y: number): number {
    const d = Math.hypot(x - this.renderer.rig.targetX, y - this.renderer.rig.targetZ);
    const reach = this.renderer.rig.distance * 0.9;
    return Math.max(0, 1 - d / reach);
  }

  private updateVision(first: boolean): void {
    const state = this.state;
    this.lastVisionTick = state.tick;
    const p = this.player;
    if (state.config.reveal || this.over || !p || p.defeated) {
      this.vision.revealAll();
    } else {
      this.vision.update(state, this.team);
    }
    // Remember enemy buildings we have seen, so they stay drawn under fog.
    const teams = state.rt.teams;
    for (const e of state.ents) {
      if (e.k !== K_BUILDING || e.dead) continue;
      if (e.owner >= 0 && teams[e.owner] === this.team) continue;
      if (!buildingVisible(this.vision, e.tx, e.ty, e.size)) continue;
      const st = statsOf(state, e);
      this.ghosts.set(e.id, {
        id: e.id, type: e.type, owner: e.owner, x: e.x, y: e.y, tx: e.tx, ty: e.ty, size: e.size, built: e.built,
        frac: e.built ? 1 : Math.min(1, e.bp / st.time),
      });
    }
    for (const [id, g] of this.ghosts) {
      const live = state.rt.byId.get(id);
      if ((!live || live.dead) && buildingVisible(this.vision, g.tx, g.ty, g.size)) this.ghosts.delete(id);
    }
    void first;
  }

  /** Can the local player currently see (or remember) this entity? */
  canSee = (e: Entity): boolean => {
    if (e.owner >= 0 && this.state.rt.teams[e.owner] === this.team) return true;
    if (e.k === K_UNIT) return this.vision.isVisible(e.x, e.y);
    return buildingVisible(this.vision, e.tx, e.ty, e.size) || this.ghosts.has(e.id);
  };

  // ---------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------

  selected(): Entity[] {
    const out: Entity[] = [];
    const byId = this.state.rt.byId;
    for (const id of this.selection) {
      const e = byId.get(id);
      if (e && !e.dead) out.push(e);
      else this.selection.delete(id);
    }
    return out;
  }

  /** Own units in the selection (the ones that can take orders). */
  ownUnits(): Entity[] {
    return this.selected().filter((e) => e.k === K_UNIT && e.owner === this.localPlayer);
  }

  ownBuildings(): Entity[] {
    return this.selected().filter((e) => e.k === K_BUILDING && e.owner === this.localPlayer);
  }

  select(ents: Entity[], add = false): void {
    if (!add) this.selection.clear();
    for (const e of ents) this.selection.add(e.id);
    this.menu = '';
    this.cancelModes();
    this.hud.update();
  }

  toggle(e: Entity): void {
    if (this.selection.has(e.id)) this.selection.delete(e.id);
    else this.selection.add(e.id);
    this.menu = '';
    this.hud.update();
  }

  /** Box selection: prefers military over villagers only when both... no: takes all own units. */
  selectBox(x0: number, y0: number, x1: number, y1: number, add: boolean): void {
    const units = this.renderer.unitsInRect(x0, y0, x1, y1, this.state, this.localPlayer);
    if (units.length === 0) {
      if (!add) this.select([]);
      return;
    }
    // A mixed box of soldiers and villagers selects only the soldiers.
    const mil = units.filter((u) => !UNITS[u.type].canGather);
    this.select(mil.length > 0 && mil.length < units.length ? mil : units, add);
    this.audio.play('select', 0.25);
  }

  selectSameTypeOnScreen(e: Entity): void {
    if (e.owner !== this.localPlayer) return;
    if (e.k === K_UNIT) {
      const r = this.renderer;
      const size = r.canvas.getBoundingClientRect();
      const units = r.unitsInRect(0, 0, size.width, size.height, this.state, this.localPlayer).filter((u) => u.type === e.type);
      this.select(units);
    } else {
      const all = this.state.ents.filter((b) => b.k === K_BUILDING && b.owner === this.localPlayer && b.type === e.type && !b.dead);
      const onScreen = all.filter((b) => {
        const p = this.renderer.project(b.x, 0, b.y);
        const size = this.renderer.canvas.getBoundingClientRect();
        return p && p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height;
      });
      this.select(onScreen);
    }
  }

  setGroup(n: number): void {
    this.groups[n] = [...this.selection];
  }

  recallGroup(n: number, center: boolean): void {
    const ids = this.groups[n];
    if (!ids) return;
    const byId = this.state.rt.byId;
    const ents = ids.map((id) => byId.get(id)).filter((e): e is Entity => !!e && !e.dead);
    this.groups[n] = ents.map((e) => e.id);
    if (ents.length === 0) return;
    this.select(ents);
    if (center) this.centerOn(ents);
  }

  centerOn(ents: Entity[]): void {
    if (ents.length === 0) return;
    let x = 0;
    let y = 0;
    for (const e of ents) { x += e.x; y += e.y; }
    this.renderer.rig.tx = x / ents.length;
    this.renderer.rig.tz = y / ents.length;
  }

  jumpToAlert(): void {
    if (this.lastAlert) {
      this.renderer.rig.tx = this.lastAlert.x;
      this.renderer.rig.tz = this.lastAlert.y;
    } else {
      this.centerOn(this.selected());
    }
  }

  idleVillagers(): Entity[] {
    return this.state.ents.filter(
      (e) => e.owner === this.localPlayer && e.type === 'villager' && !e.dead && !e.order && e.queue.length === 0,
    );
  }

  selectNextIdleVillager(all: boolean): void {
    const idle = this.idleVillagers();
    if (idle.length === 0) return;
    if (all) {
      this.select(idle);
      this.centerOn([idle[0]]);
      return;
    }
    const e = idle[this.idleCycle++ % idle.length];
    this.select([e]);
    this.centerOn([e]);
  }

  selectArmy(): void {
    const army = this.state.ents.filter(
      (e) => e.owner === this.localPlayer && e.k === K_UNIT && !e.dead && !UNITS[e.type].canGather,
    );
    if (army.length) this.select(army);
  }

  selectHall(): void {
    const halls = this.state.ents.filter((e) => e.owner === this.localPlayer && e.type === 'hall' && !e.dead);
    if (halls.length === 0) return;
    const already = halls.findIndex((h) => this.selection.has(h.id));
    const h = halls[(already + 1) % halls.length];
    this.select([h]);
    this.centerOn([h]);
  }

  // ---------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------

  send(c: Command): void {
    if (this.over) return;
    this.driver.send(c);
  }

  cancelModes(): void {
    this.placing = null;
    this.placeTile = null;
    this.targeting = null;
  }

  private updatePlacement(): void {
    if (!this.placing) return;
    const g = this.renderer.groundAt(this.input.mouseX, this.input.mouseY);
    if (!g) { this.placeTile = null; return; }
    const size = BUILDINGS[this.placing].size;
    const tx = Math.round(g.x - size / 2);
    const ty = Math.round(g.y - size / 2);
    let ok = canPlace(this.state, this.placing, tx, ty);
    // Must have seen the ground we are building on.
    if (ok) {
      for (let y = ty; y < ty + size && ok; y++) {
        for (let x = tx; x < tx + size; x++) if (!this.vision.isExplored(x + 0.5, y + 0.5)) { ok = false; break; }
      }
    }
    const p = this.player;
    if (ok && p && !canAfford(p, this.state.rt.stats[p.id].types[this.placing].cost)) ok = false;
    this.placeTile = { tx, ty, ok };
  }

  /** Left click while placing a building. */
  confirmPlacement(shift: boolean): void {
    if (!this.placing || !this.placeTile) return;
    if (!this.placeTile.ok) {
      this.audio.play('deny', 0.4);
      return;
    }
    const ids = this.ownUnits().filter((u) => UNITS[u.type].canBuild).map((u) => u.id);
    if (ids.length === 0) { this.cancelModes(); return; }
    this.send({ t: 'build', ids, type: this.placing, tx: this.placeTile.tx, ty: this.placeTile.ty, q: shift });
    this.audio.play('place', 0.4);
    if (!shift) {
      this.cancelModes();
      this.menu = '';
    }
  }

  /** Left click while a target is being chosen (attack-move). */
  confirmTarget(pick: PickResult, shift: boolean): void {
    const ids = this.ownUnits().map((u) => u.id);
    if (ids.length && this.targeting === 'attackMove') {
      const e = pick.entity;
      if (e && areEnemies(this.state, this.localPlayer, e.owner) && !BUILDINGS[e.type]?.invulnerable) {
        this.send({ t: 'attack', ids, id: e.id, q: shift });
      } else {
        this.send({ t: 'move', ids, x: pick.x, y: pick.y, am: true, q: shift });
      }
      this.renderer.addMarker(pick.x, pick.y, 0xff5a4d);
      this.audio.play('order', 0.3);
    }
    if (!shift) this.targeting = null;
  }

  /** Right click: the context-sensitive "do the obvious thing" command. */
  contextCommand(pick: PickResult, shift: boolean): void {
    const state = this.state;
    const me = this.localPlayer;
    const units = this.ownUnits();
    if (units.length > 0) {
      const ids = units.map((u) => u.id);
      const vilIds = units.filter((u) => UNITS[u.type].canGather).map((u) => u.id);
      const e = pick.entity;
      if (e && areEnemies(state, me, e.owner) && !(e.k === K_BUILDING && BUILDINGS[e.type].invulnerable)) {
        this.send({ t: 'attack', ids, id: e.id, q: shift });
        this.renderer.addMarker(e.x, e.y, 0xff5a4d);
        this.audio.play('order', 0.3);
        return;
      }
      if (e && e.owner === me && e.k === K_BUILDING && vilIds.length > 0) {
        const st = statsOf(state, e);
        if (!e.built || e.hp < st.hp) {
          this.send({ t: 'assist', ids: vilIds, id: e.id, q: shift });
          this.renderer.addMarker(e.x, e.y, 0xffe066);
          this.audio.play('order', 0.3);
          this.moveRest(ids, vilIds, pick, shift);
          return;
        }
        if (e.type === 'farm') {
          this.send({ t: 'farm', ids: vilIds, id: e.id, q: shift });
          this.renderer.addMarker(e.x, e.y, 0xffe066);
          this.audio.play('order', 0.3);
          this.moveRest(ids, vilIds, pick, shift);
          return;
        }
      }
      if (pick.kind === 'res' && pick.tile !== undefined && vilIds.length > 0) {
        this.send({ t: 'gather', ids: vilIds, tile: pick.tile, q: shift });
        const w = state.map.w;
        this.renderer.addMarker((pick.tile % w) + 0.5, Math.floor(pick.tile / w) + 0.5, 0xffe066);
        this.audio.play('order', 0.3);
        this.moveRest(ids, vilIds, pick, shift);
        return;
      }
      this.send({ t: 'move', ids, x: pick.x, y: pick.y, q: shift });
      this.renderer.addMarker(pick.x, pick.y, 0x7dff8a);
      this.audio.play('order', 0.3);
      return;
    }
    const buildings = this.ownBuildings().filter((b) => BUILDINGS[b.type].trains);
    if (buildings.length > 0) {
      const c: Command = { t: 'rally', ids: buildings.map((b) => b.id), x: pick.x, y: pick.y };
      if (pick.kind === 'res' && pick.tile !== undefined && state.map.resT[pick.tile] !== RT_NONE) c.tile = pick.tile;
      if (pick.entity && pick.entity.owner === me) c.target = pick.entity.id;
      this.send(c);
      this.renderer.addMarker(pick.x, pick.y, 0x66c8ff);
      this.audio.play('order', 0.3);
    }
  }

  /** Non-villagers in a mixed selection just walk to the clicked spot. */
  private moveRest(all: number[], vil: number[], pick: PickResult, shift: boolean): void {
    if (vil.length === all.length) return;
    const set = new Set(vil);
    const rest = all.filter((id) => !set.has(id));
    if (rest.length) this.send({ t: 'move', ids: rest, x: pick.x, y: pick.y, q: shift });
  }

  stopSelected(): void {
    const ids = this.ownUnits().map((u) => u.id);
    if (ids.length) this.send({ t: 'stop', ids });
  }

  deleteSelected(): void {
    const ids = this.selected().filter((e) => e.owner === this.localPlayer).map((e) => e.id);
    // Deleting is destructive: one entity per key press.
    if (ids.length) this.send({ t: 'delete', ids: [ids[0]] });
  }

  // ---------------------------------------------------------------------
  // Command card
  // ---------------------------------------------------------------------

  commandCard(): CmdButton[] {
    const p = this.player;
    if (!p || this.over) return [];
    const state = this.state;
    const stats = state.rt.stats[p.id];
    const out: CmdButton[] = [];
    const units = this.ownUnits();
    const buildings = this.ownBuildings();
    const need = (age: number) => (age > p.age ? `Requires the ${AGE_NAMES[age]}` : undefined);
    const afford = (cost: number[]) => (canAfford(p, cost) ? undefined : 'Not enough resources');

    if (units.length > 0) {
      const hasVil = units.some((u) => UNITS[u.type].canBuild);
      const hasMil = units.some((u) => !UNITS[u.type].canGather && UNITS[u.type].atk > 0);
      if (this.menu === 'eco' || this.menu === 'mil') {
        const tab = this.menu === 'eco' ? 0 : 1;
        let slot = 0;
        for (const key in BUILDINGS) {
          const def = BUILDINGS[key];
          if (def.menu !== tab) continue;
          const cost = stats.types[key].cost;
          const why = need(def.age) ?? afford(cost);
          out.push({
            slot: slot++, icon: key, title: `Build ${def.name}`, desc: def.desc, cost, time: stats.types[key].time,
            enabled: !why, why,
            action: () => { this.placing = key; this.targeting = null; },
          });
        }
        out.push({ slot: 14, icon: 'back', title: 'Back', desc: '', enabled: true, action: () => { this.menu = ''; this.cancelModes(); } });
        return out;
      }
      if (hasVil) {
        out.push({ slot: 0, icon: 'buildEco', title: 'Build: Economy', desc: 'Houses, farms, drop-off buildings, Great Halls.', enabled: true, action: () => { this.menu = 'eco'; } });
        out.push({ slot: 1, icon: 'buildMil', title: 'Build: Military', desc: 'Barracks, archery yards, stables, towers and more.', enabled: true, action: () => { this.menu = 'mil'; } });
      }
      if (hasMil) {
        out.push({
          slot: 5, icon: 'attackMove', title: 'Attack-move', desc: 'Move to a point, fighting any enemy met on the way.', enabled: true,
          action: () => { this.targeting = 'attackMove'; this.placing = null; },
        });
      }
      out.push({ slot: 6, icon: 'stop', title: 'Stop', desc: 'Drop everything and stand still.', enabled: true, action: () => this.stopSelected() });
      return out;
    }

    if (buildings.length > 0) {
      const type = buildings[0].type;
      const same = buildings.filter((b) => b.type === type);
      const def = BUILDINGS[type];
      const b0 = same[0];
      if (!same.some((b) => b.built)) return out;
      const ids = same.filter((b) => b.built).map((b) => b.id);
      let slot = 0;
      for (const u of def.trains ?? []) {
        const ud = UNITS[u];
        const st = stats.types[u];
        const why = need(ud.age) ?? afford(st.cost);
        let queued = 0;
        for (const b of same) for (const it of b.q) if (it.u === u) queued++;
        out.push({
          slot: slot++, icon: u, title: `Train ${st.name}`, desc: ud.desc, cost: st.cost, time: st.time, enabled: !why, why,
          badge: queued || undefined,
          action: (shift) => {
            const n = shift ? 5 : 1;
            for (let i = 0; i < n; i++) this.send({ t: 'train', ids, unit: u });
            this.audio.play('click', 0.3);
          },
        });
      }
      if (slot > 0 && slot < 5 && (def.techs?.length ?? 0) > 0 && type !== 'hall') slot = 5;
      // Only the next age-up is offered; researched techs disappear.
      const nextAge = ['age2', 'age3', 'age4'][p.age];
      for (const key of def.techs ?? []) {
        const t = TECHS[key];
        if (p.techs[key]) continue;
        if (t.toAge !== undefined && key !== nextAge) continue;
        if (t.requires && t.requires.some((r) => !p.techs[r])) continue;
        if (slot > 14) break;
        const cost = techCost(t, stats.mods);
        const busy = p.researching[key];
        const why = busy ? 'Already being researched' : need(t.age) ?? afford(cost);
        out.push({
          slot: slot++, icon: key, title: t.name, desc: t.desc, cost, time: t.time, enabled: !why, why,
          action: () => {
            // Research at the selected building of this type with the shortest queue.
            const best = same.filter((b) => b.built).sort((a, b) => a.q.length - b.q.length)[0] ?? b0;
            this.send({ t: 'research', id: best.id, tech: key });
            this.audio.play('click', 0.3);
          },
        });
      }
    }
    return out;
  }

  pressSlot(slot: number, shift: boolean): boolean {
    const btn = this.commandCard().find((b) => b.slot === slot);
    if (!btn) return false;
    if (!btn.enabled) {
      if (btn.why) this.hud.alert(btn.why, 'bad');
      this.audio.play('deny', 0.4);
      return true;
    }
    btn.action(shift);
    this.hud.update();
    return true;
  }

  cancelQueue(buildingId: number, idx: number): void {
    this.send({ t: 'cancel', id: buildingId, idx });
  }

  /** Seconds of game time elapsed. */
  gameSeconds(): number {
    return this.state.tick / TICK_RATE;
  }

  /** Number of own villagers gathering each resource. */
  gathererCounts(): number[] {
    const out = [0, 0, 0, 0];
    for (const e of this.state.ents) {
      if (e.owner !== this.localPlayer || e.type !== 'villager' || !e.order) continue;
      if (e.order.t === 'gather') out[e.order.res]++;
      else if (e.order.t === 'farm') out[FOOD]++;
    }
    return out;
  }

  playerColorCss(pid: number): string {
    const c = PLAYER_COLORS[this.state.players[pid].color];
    return `#${c.toString(16).padStart(6, '0')}`;
  }
}
