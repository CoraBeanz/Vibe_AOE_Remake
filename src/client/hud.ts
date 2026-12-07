// The in-game HUD: top bar (resources, population, age, clock), production
// strip, selection panel, command card with tooltips, alerts, chat, the game
// menu and the game-over screen. Plain DOM, refreshed about ten times a
// second; every write is diffed so an idle HUD costs nothing.

import {
  ACT_ATTACK, ACT_BUILD, ACT_GATHER, ACT_MOVE, AGE_NAMES, AI_NAMES, BUILDINGS, Entity, FACTIONS, K_BUILDING, K_UNIT, PLAYER_COLORS, Player,
  RES_NAMES, RT_BERRY, RT_GOLD, RT_STONE, RT_TREE, STANCE_AGGRESSIVE, statsOf, TECHS, techTime, UNITS, maxHpOf,
} from '../sim';
import type { CmdButton, GameResult } from './cmd';
import { SLOT_KEYS, STANCE_NAMES } from './cmd';
import { clock, cssColor, el, esc, GLYPH, setClass, setText } from './dom';
import { getIcon, iconColor, iconCss, initIcons } from './icons';
import { howToContent, settingsForm } from './menu';
import type { GameSession } from './session';

const RES_KEYS = ['food', 'wood', 'gold', 'stone'];
const ROMAN = ['I', 'II', 'III', 'IV'];
/** Above this many selected entities the panel groups them by type. */
const GROUP_ABOVE = 28;
const RES_TILE_NAMES: Record<number, string> = { [RT_TREE]: 'Tree', [RT_BERRY]: 'Berry Bush', [RT_GOLD]: 'Gold Ore', [RT_STONE]: 'Stone Outcrop' };
const RES_TILE_ICON: Record<number, string> = { [RT_TREE]: 'wood', [RT_BERRY]: 'food', [RT_GOLD]: 'gold', [RT_STONE]: 'stone' };

interface Toast {
  node: HTMLElement;
  msg: string;
  at: number;
}

export class Hud {
  readonly minimapCanvas: HTMLCanvasElement;
  /** True while the chat box has the keyboard. */
  typing = false;
  menuOpen = false;

  private s: GameSession;
  private root: HTMLElement;
  private style: HTMLStyleElement;
  /** Extra icon stylesheets, one per other player colour that has been looked at. */
  private colorStyles = new Map<number, HTMLStyleElement>();
  private resN: HTMLElement[] = [];
  private resV: HTMLElement[] = [];
  private popChip!: HTMLElement;
  private popN!: HTMLElement;
  private ageName!: HTMLElement;
  private ageNum!: HTMLElement;
  private ageBar!: HTMLElement;
  private ageFill!: HTMLElement;
  private clockEl!: HTMLElement;
  private perfEl!: HTMLElement;
  private idleBtn!: HTMLButtonElement;
  private idleN!: HTMLElement;
  private specRow!: HTMLElement;
  private prodStrip!: HTMLElement;
  private alerts!: HTMLElement;
  private banner!: HTMLElement;
  private selPanel!: HTMLElement;
  private cmdPanel!: HTMLElement;
  private cmdBtns: HTMLButtonElement[] = [];
  private cmdSig: string[] = [];
  private card: CmdButton[] = [];
  private tooltip!: HTMLElement;
  private hoverSlot = -1;
  private chatBox!: HTMLElement;
  private chatLog!: HTMLElement;
  private chatInput!: HTMLInputElement;
  private chatAllies = false;
  private overlay!: HTMLElement;
  private endOverlay: HTMLElement | null = null;
  private toasts: Toast[] = [];
  private selSig = '';
  private prodSig = '';
  private specSig = '';
  private tipSig = '';
  private bannerSig = '';
  private pausedByMenu = false;
  private perfSig = '';
  private timers: number[] = [];
  private disposed = false;

  constructor(parent: HTMLElement, session: GameSession) {
    this.s = session;
    // Icons are drawn in the local player's colours (a spectator starts on the first player's).
    const me = session.player ?? session.state.players[0];
    initIcons(me ? me.color : 0);
    this.style = document.createElement('style');
    this.style.textContent = iconCss();
    document.head.appendChild(this.style);

    this.root = el('div', 'hud');
    parent.appendChild(this.root);
    this.minimapCanvas = el('canvas', 'minimap');
    this.buildTop();
    this.buildMiddle();
    this.buildBottom();
    this.buildChat();
    this.buildMenu();
    // Clicks on the HUD must never fall through to the world, and must not start text selection.
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    this.update();
  }

  // -------------------------------------------------------------------------
  // Construction
  // -------------------------------------------------------------------------

  private buildTop(): void {
    const top = el('div', 'hud-top hud-panel');
    const group = el('div', 'res-group');
    for (let i = 0; i < 4; i++) {
      const n = el('span', 'res-n', '0');
      const v = el('b', null, '0');
      const chip = el('div', 'res-chip', [
        this.glyph(RES_KEYS[i]),
        n,
        el('span', 'res-v', [this.glyph('villager'), v], { title: `Villagers gathering ${RES_NAMES[i].toLowerCase()}` }),
      ], { title: RES_NAMES[i] });
      this.resN.push(n);
      this.resV.push(v);
      group.appendChild(chip);
    }
    this.popN = el('span', 'res-n', '0/0');
    this.popChip = el('div', 'res-chip pop-chip', [this.glyph('pop'), this.popN], { title: 'Population / housing' });
    group.appendChild(this.popChip);
    top.appendChild(group);

    this.ageNum = el('span', 'age-num', 'I');
    this.ageName = el('span', 'age-name', AGE_NAMES[0]);
    this.ageFill = el('i');
    this.ageBar = el('div', 'age-bar', [this.ageFill]);
    top.appendChild(el('div', 'age-box', [el('div', 'age-line', [this.ageNum, this.ageName]), this.ageBar]));

    this.idleN = el('b', null, '0');
    this.idleBtn = el('button', 'idle-btn', [this.glyph('villager'), this.idleN], { title: 'Idle villagers: click or press "." for the next one, Shift for all', type: 'button' });
    this.idleBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.s.selectNextIdleVillager(e.shiftKey);
    });
    this.clockEl = el('div', 'clock', '0:00', { title: 'Game time' });
    this.perfEl = el('div', 'perf muted', '');
    const menuBtn = el('button', 'menu-btn', null, { title: 'Menu (F10)', type: 'button' });
    menuBtn.innerHTML = GLYPH.menu;
    menuBtn.addEventListener('click', () => this.toggleMenu());
    top.appendChild(el('div', 'top-right', [this.idleBtn, this.clockEl, this.perfEl, menuBtn]));
    this.root.appendChild(top);

    this.specRow = el('div', 'spec-row');
    this.specRow.addEventListener('pointerdown', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-p]');
      if (!chip || e.button !== 0) return;
      this.s.watchPlayer(Number(chip.dataset.p));
      this.update();
    });
  }

  private buildMiddle(): void {
    this.prodStrip = el('div', 'prod-strip');
    this.prodStrip.addEventListener('pointerdown', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
      if (!chip || e.button !== 0) return;
      const b = this.s.state.rt.byId.get(Number(chip.dataset.id));
      if (!b || b.dead) return;
      this.s.select([b], e.shiftKey);
      this.s.centerOn([b]);
      this.s.audio.play('select', 0.25);
    });
    this.root.appendChild(el('div', 'top-stack', [this.specRow, this.prodStrip]));
    this.alerts = el('div', 'alerts');
    this.root.appendChild(this.alerts);
    this.banner = el('div', 'banner');
    this.banner.hidden = true;
    this.root.appendChild(this.banner);
    this.playersEl = el('div', 'players hud-panel');
    this.playersEl.hidden = true;
    this.root.appendChild(this.playersEl);
  }

  // ---- who is who (hold Tab) ------------------------------------------------

  private playersEl!: HTMLDivElement;
  private playersSig = '';

  /** Show or hide the list of players: teams, colours, factions, ages. */
  showPlayers(on: boolean): void {
    if (this.disposed || on === !this.playersEl.hidden) return;
    this.playersEl.hidden = !on;
    if (on) this.renderPlayers();
  }

  private renderPlayers(): void {
    const s = this.s;
    const state = s.state;
    const myTeam = s.team;
    const teams = [...new Set(state.players.map((p) => p.team))].sort((a, b) => (a === myTeam ? -1 : b === myTeam ? 1 : a - b));
    let html = '<div class="players-title">Players</div>';
    for (const t of teams) {
      html += `<div class="players-team">${t === myTeam ? 'Your team' : `Team ${t + 1}`}</div>`;
      for (const p of state.players) {
        if (p.team !== t) continue;
        // Skirmish bots already carry their level in the name.
        const tag = p.id === s.localPlayer ? 'you' : p.ai > 0 ? (p.name.includes(`(${AI_NAMES[p.ai]})`) ? 'bot' : `${AI_NAMES[p.ai]} bot`) : '';
        html += `<div class="players-row${p.defeated ? ' out' : ''}${p.id === s.localPlayer ? ' me' : ''}">`
          + `<i class="swatch" style="background:${cssColor(PLAYER_COLORS[p.color])}"></i>`
          + `<span class="players-name">${esc(p.name)}${tag ? ` <span class="muted">${tag}</span>` : ''}</span>`
          + `<span class="muted">${esc(FACTIONS[p.faction]?.name ?? '')}</span>`
          + `<span class="players-age" title="${AGE_NAMES[p.age]}">${p.defeated ? 'out' : ROMAN[p.age]}</span></div>`;
      }
    }
    if (html !== this.playersSig) {
      this.playersSig = html;
      this.playersEl.innerHTML = html;
    }
  }

  private buildBottom(): void {
    const bottom = el('div', 'hud-bottom');
    bottom.appendChild(el('div', 'minimap-wrap hud-panel', [this.minimapCanvas]));

    this.selPanel = el('div', 'sel-panel hud-panel empty');
    this.selPanel.addEventListener('pointerdown', (e) => this.onSelPanel(e));
    bottom.appendChild(this.selPanel);

    this.cmdPanel = el('div', 'cmd-panel hud-panel');
    for (let i = 0; i < 15; i++) {
      const b = el('button', 'cmd empty', [el('span', 'ic'), el('span', 'cmd-key', SLOT_KEYS[i]), el('span', 'cmd-badge'), el('span', 'cmd-tag')], { type: 'button' });
      b.dataset.slot = String(i);
      b.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        this.s.pressSlot(i, e.shiftKey);
      });
      b.addEventListener('pointerenter', () => { this.hoverSlot = i; this.updateTooltip(); });
      b.addEventListener('pointerleave', () => { if (this.hoverSlot === i) { this.hoverSlot = -1; this.updateTooltip(); } });
      this.cmdBtns.push(b);
      this.cmdSig.push('');
      this.cmdPanel.appendChild(b);
    }
    bottom.appendChild(this.cmdPanel);
    this.root.appendChild(bottom);
    this.tooltip = el('div', 'tooltip hud-panel');
    this.tooltip.hidden = true;
    this.root.appendChild(this.tooltip);
  }

  private buildChat(): void {
    this.chatLog = el('div', 'chat-log');
    this.chatInput = el('input', 'chat-input');
    this.chatInput.type = 'text';
    this.chatInput.maxLength = 200;
    this.chatInput.hidden = true;
    this.chatInput.autocomplete = 'off';
    this.chatInput.spellcheck = false;
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typed keys must never reach the game hotkeys
      if (e.key === 'Enter') {
        const text = this.chatInput.value.trim();
        if (text && this.s.driver.chat) this.s.driver.chat(text, this.chatAllies);
        this.closeChat();
      } else if (e.key === 'Escape') {
        this.closeChat();
      }
    });
    this.chatInput.addEventListener('keyup', (e) => e.stopPropagation());
    this.chatInput.addEventListener('blur', () => this.closeChat());
    this.chatBox = el('div', 'chat', [this.chatLog, this.chatInput]);
    this.root.appendChild(this.chatBox);
  }

  private buildMenu(): void {
    this.overlay = el('div', 'overlay');
    this.overlay.hidden = true;
    this.overlay.addEventListener('pointerdown', (e) => {
      if (e.target === this.overlay) this.toggleMenu(false);
    });
    this.root.appendChild(this.overlay);
  }

  /** Class that shows an icon in its owner's colours ('' when that is the local colour). */
  private pc(owner: number): string {
    const p = this.s.state.players[owner];
    if (!p || p.color === iconColor()) return '';
    if (!this.colorStyles.has(p.color)) {
      const style = document.createElement('style');
      style.textContent = iconCss(p.color);
      document.head.appendChild(style);
      this.colorStyles.set(p.color, style);
    }
    return ` pc${p.color}`;
  }

  private glyph(name: string): HTMLElement {
    const g = el('span', `glyph g-${name}`);
    g.innerHTML = GLYPH[name] ?? '';
    return g;
  }

  // -------------------------------------------------------------------------
  // Periodic refresh
  // -------------------------------------------------------------------------

  update(): void {
    if (this.disposed) return;
    if (!this.playersEl.hidden) this.renderPlayers();
    this.updateTop();
    this.updateSelection();
    this.updateCommands();
    this.updateTooltip();
    this.updateBanner();
    this.expireToasts();
  }

  private updateTop(): void {
    const s = this.s;
    const state = s.state;
    const p = s.viewPlayer();
    setText(this.clockEl, clock(s.gameSeconds()));
    const ping = s.driver.ping ? s.driver.ping() : -1;
    // Frame rate (hidden on narrow windows) and, in a network game, the round trip to the server.
    const perfSig = `${s.fps}|${ping >= 0 ? Math.round(ping) : ''}`;
    if (perfSig !== this.perfSig) {
      this.perfSig = perfSig;
      this.perfEl.innerHTML = `<span class="perf-fps">${s.fps} fps</span>`
        + (ping >= 0 ? `<span class="perf-fps"> · </span><span class="perf-ping${ping > 180 ? ' slow' : ''}" title="Round trip to the game server">${Math.round(ping)} ms</span>` : '');
    }

    // Spectator: one chip per player.
    if (s.localPlayer < 0) {
      let html = '<span class="spec-tag">Spectating</span>';
      for (const q of state.players) {
        const cls = `spec-chip${p && q.id === p.id ? ' on' : ''}${q.defeated ? ' out' : ''}`;
        html += `<button type="button" class="${cls}" data-p="${q.id}"><i class="swatch" style="background:${cssColor(PLAYER_COLORS[q.color])}"></i>${esc(q.name)} <span class="muted">T${q.team + 1} · ${ROMAN[q.age]} · ${q.pop}</span></button>`;
      }
      if (html !== this.specSig) {
        this.specSig = html;
        this.specRow.innerHTML = html;
      }
    }
    if (!p) return;

    const counts = s.gathererCounts(p.id);
    for (let i = 0; i < 4; i++) {
      setText(this.resN[i], String(Math.floor(p.res[i])));
      setText(this.resV[i], String(counts[i]));
    }
    const cap = Math.min(p.popCap, state.config.popCap);
    setText(this.popN, `${p.pop}/${cap}`);
    const housed = p.pop >= cap && cap < state.config.popCap && !p.defeated;
    setClass(this.popChip, 'housed', housed);
    setClass(this.popChip, 'maxed', p.pop >= cap && cap >= state.config.popCap);
    this.popChip.title = housed ? 'Population limit reached: build more houses' : 'Population / housing';

    // One pass over this player's buildings: age-up progress and the production strip.
    let ageFrac = -1;
    let html = '';
    let shown = 0;
    const stats = state.rt.stats[p.id];
    for (const e of state.ents) {
      if (e.owner !== p.id || e.k !== K_BUILDING || e.dead || e.q.length === 0) continue;
      const it = e.q[0];
      let key = '';
      let label = '';
      let total = 1;
      if (it.u) {
        key = it.u;
        label = stats.types[it.u].name;
        total = stats.types[it.u].time;
      } else if (it.tech) {
        const t = TECHS[it.tech];
        key = it.tech;
        label = t.name;
        total = techTime(t, stats.mods);
        if (t.toAge !== undefined) ageFrac = Math.min(1, it.p / total);
      }
      if (shown >= 16) continue;
      shown++;
      const pct = Math.round(Math.min(1, it.p / total) * 100);
      const more = e.q.length > 1 ? `<b>${e.q.length}</b>` : '';
      const title = `${stats.types[e.type].name}: ${label}${e.q.length > 1 ? ` (+${e.q.length - 1} queued)` : ''}${e.stall ? ' · waiting for housing' : ''}`;
      html += `<button type="button" class="prod-chip${e.stall ? ' stall' : ''}" data-id="${e.id}" title="${esc(title)}"><span class="ic ic-${key}${this.pc(p.id)}"></span><i class="prod-bar"><i style="width:${pct}%"></i></i>${more}</button>`;
    }
    if (html !== this.prodSig) {
      this.prodSig = html;
      this.prodStrip.innerHTML = html;
    }

    setText(this.ageNum, ROMAN[p.age] ?? '');
    if (ageFrac >= 0) {
      setText(this.ageName, `Advancing to the ${AGE_NAMES[p.age + 1] ?? ''}`);
      setClass(this.ageBar, 'on', true);
      this.ageFill.style.width = `${Math.round(ageFrac * 100)}%`;
    } else {
      setText(this.ageName, AGE_NAMES[p.age] ?? '');
      setClass(this.ageBar, 'on', false);
    }

    if (s.localPlayer >= 0) {
      const idle = s.idleVillagers().length;
      setText(this.idleN, String(idle));
      setClass(this.idleBtn, 'on', idle > 0);
    } else if (!this.idleBtn.hidden) {
      this.idleBtn.hidden = true;
    }
  }

  // ---- selection panel ----------------------------------------------------

  private hpBar(hp: number, max: number): string {
    const f = Math.max(0, Math.min(1, hp / max));
    const cls = f > 0.5 ? 'hp-good' : f > 0.25 ? 'hp-mid' : 'hp-low';
    return `<div class="hpbar"><i class="${cls}" style="width:${Math.round(f * 100)}%"></i><span>${Math.max(0, Math.ceil(hp))} / ${Math.round(max)}</span></div>`;
  }

  private ownerTag(e: Entity): string {
    if (e.owner < 0) return '<span class="sel-owner muted">Neutral</span>';
    const p = this.s.state.players[e.owner];
    return `<span class="sel-owner"><i class="swatch" style="background:${cssColor(PLAYER_COLORS[p.color])}"></i>${esc(p.name)}</span>`;
  }

  private stat(glyph: string, value: string, title: string): string {
    return `<span class="stat" title="${title}"><span class="glyph">${GLYPH[glyph]}</span>${value}</span>`;
  }

  private taskOf(e: Entity): string {
    const o = e.order;
    const state = this.s.state;
    let t = 'Idle';
    if (o) {
      if (o.t === 'gather') t = `Gathering ${RES_NAMES[o.res].toLowerCase()}`;
      else if (o.t === 'farm') t = 'Farming';
      else if (o.t === 'build') {
        const b = state.rt.byId.get(o.id);
        t = b && b.built ? 'Repairing' : 'Building';
      } else if (o.t === 'attack') t = 'Attacking';
      else if (o.t === 'move') {
        // (A defensive unit on the way back to the point it guards: see endAttack() in src/sim/units.ts.)
        const back = e.gx >= 0 && o.am === true && o.x === e.gx && o.y === e.gy;
        t = back ? 'Returning to its post' : o.am ? 'Attack-moving' : 'Moving';
      } else if (o.t === 'patrol') t = 'Patrolling';
    } else if (e.act === ACT_ATTACK) t = 'Fighting';
    else if (e.act === ACT_MOVE) t = 'Moving';
    else if (e.act === ACT_GATHER) t = 'Gathering';
    else if (e.act === ACT_BUILD) t = 'Building';
    if (e.carry > 0 && UNITS[e.type].canGather) t += ` · carrying ${Math.floor(e.carry)} ${RES_NAMES[e.carryT].toLowerCase()}`;
    if (e.queue.length > 0) t += ` · ${e.queue.length} queued`;
    // A unit that will not chase says why.
    if (e.stance !== STANCE_AGGRESSIVE) t += ` · ${STANCE_NAMES[e.stance] ?? ''}`;
    return t;
  }

  private singleUnit(e: Entity): string {
    const state = this.s.state;
    const st = statsOf(state, e);
    const def = UNITS[e.type];
    const max = maxHpOf(state, e);
    const mine = e.owner === this.s.localPlayer;
    let stats = '';
    if (def.atk > 0) stats += this.stat(st.range > 0 ? 'bow' : 'sword', `${Math.round(st.atk + e.rank)}`, `Attack (${def.atkType})`);
    stats += this.stat('shield', `${Math.round(st.armorM)}/${Math.round(st.armorP)}`, 'Armour: melee / pierce');
    if (st.range > 0) stats += this.stat('range', `${Math.round(st.range * 10) / 10}`, 'Range');
    stats += this.stat('boot', `${Math.round(st.speed * 100) / 100}`, 'Speed');
    let rank = '';
    for (let i = 0; i < e.rank; i++) rank += `<span class="glyph rank">${GLYPH.star}</span>`;
    const bonus = Object.keys(st.bonus).filter((k) => st.bonus[k] > 0).map((k) => `+${Math.round(st.bonus[k])} vs ${k}`).join(', ');
    return `<div class="sel-single"><div class="sel-portrait"><span class="ic ic-${e.type}${this.pc(e.owner)}"></span></div><div class="sel-info">`
      + `<div class="sel-name">${esc(st.name)}${rank}${this.ownerTag(e)}</div>${this.hpBar(e.hp, max)}`
      + `<div class="sel-stats">${stats}</div>`
      + `<div class="sel-task">${mine ? esc(this.taskOf(e)) : ''}${e.kills > 0 ? `${mine ? ' · ' : ''}${e.kills} kills` : ''}</div>`
      + (bonus ? `<div class="sel-task muted">${esc(bonus)}</div>` : '')
      + '</div></div>';
  }

  private queueHtml(b: Entity): string {
    if (b.q.length === 0) return '';
    const state = this.s.state;
    const stats = state.rt.stats[b.owner];
    let items = '';
    b.q.forEach((it, i) => {
      const key = it.u ?? it.tech ?? '';
      const name = it.u ? stats.types[it.u].name : it.tech ? TECHS[it.tech].name : '';
      items += `<button type="button" class="q-item" data-qb="${b.id}" data-qi="${i}" title="${esc(name)} (click to cancel)"><span class="ic ic-${key}"></span></button>`;
    });
    const it = b.q[0];
    const total = it.u ? stats.types[it.u].time : it.tech ? techTime(TECHS[it.tech], stats.mods) : 1;
    const pct = Math.round(Math.min(1, it.p / total) * 100);
    const name = it.u ? stats.types[it.u].name : it.tech ? TECHS[it.tech].name : '';
    return `<div class="queue"><div class="q-head"><span>${esc(name)}</span><span class="muted">${b.stall ? 'Needs housing' : `${pct}%`}</span></div>`
      + `<div class="q-prog${b.stall ? ' stall' : ''}"><i style="width:${pct}%"></i></div><div class="q-items">${items}</div></div>`;
  }

  private singleBuilding(e: Entity): string {
    const state = this.s.state;
    const st = statsOf(state, e);
    const def = BUILDINGS[e.type];
    const mine = e.owner === this.s.localPlayer;
    let body = '';
    if (e.type === 'waystone') {
      let line = 'Unclaimed. Hold units beside it to claim it.';
      if (e.owner >= 0) line = `Held by ${state.players[e.owner].name}: trickles gold and reveals the land around it.`;
      if (e.capBy >= 0 && e.cap > 0 && e.cap < 100 && e.capBy !== e.owner) line = `Being claimed by ${state.players[e.capBy].name}: ${Math.round(e.cap)}%`;
      body = `<div class="sel-task">${esc(line)}</div>`;
    } else if (!this.s.inView(e)) {
      // A building remembered under the fog: its present condition is not known.
      body = '<div class="sel-task muted">Last seen here. Scout it again to learn its condition.</div>';
    } else {
      body = this.hpBar(e.hp, st.hp);
      if (!e.built) {
        const pct = Math.round(Math.min(1, e.bp / st.time) * 100);
        body += `<div class="queue"><div class="q-head"><span>Under construction</span><span class="muted">${pct}%</span></div><div class="q-prog build"><i style="width:${pct}%"></i></div></div>`;
      } else {
        let stats = '';
        if (st.atk > 0) {
          stats += this.stat('bow', `${Math.round(st.atk)}`, 'Attack (pierce)');
          stats += this.stat('range', `${Math.round(st.range * 10) / 10}`, 'Range');
        }
        stats += this.stat('shield', `${Math.round(st.armorM)}/${Math.round(st.armorP)}`, 'Armour: melee / pierce');
        if (def.pop > 0) stats += this.stat('pop', `+${def.pop}`, 'Housing provided');
        body += `<div class="sel-stats">${stats}</div>`;
        if (mine) {
          body += this.queueHtml(e);
          if (e.q.length === 0 && e.type === 'farm') {
            const w = e.wk ? state.rt.byId.get(e.wk) : undefined;
            body += `<div class="sel-task">${w && !w.dead ? 'Being worked' : 'No farmer: right-click it with a villager'}</div>`;
          } else if (e.q.length === 0 && def.trains && e.rx >= 0) {
            body += '<div class="sel-task muted">Rally point set (right-click to move it)</div>';
          }
        }
      }
    }
    return `<div class="sel-single"><div class="sel-portrait"><span class="ic ic-${e.type}${this.pc(e.owner)}"></span></div><div class="sel-info">`
      + `<div class="sel-name">${esc(st.name)}${this.ownerTag(e)}</div>${body}</div></div>`;
  }

  private multi(ents: Entity[]): string {
    const state = this.s.state;
    const stance = this.s.selectionStance();
    const note = stance > STANCE_AGGRESSIVE ? ` · ${STANCE_NAMES[stance]}` : '';
    let html = `<div class="sel-multi"><div class="sel-count">${ents.length} selected${note}</div><div class="sel-grid">`;
    if (ents.length <= GROUP_ABOVE) {
      for (const e of ents) {
        const max = e.k === K_UNIT ? maxHpOf(state, e) : statsOf(state, e).hp;
        const f = Math.max(0, Math.min(1, e.hp / max));
        const cls = f > 0.5 ? 'hp-good' : f > 0.25 ? 'hp-mid' : 'hp-low';
        const badge = e.k === K_BUILDING && e.q.length > 0 ? `<b>${e.q.length}</b>` : '';
        html += `<button type="button" class="sel-tile" data-id="${e.id}" title="${esc(statsOf(state, e).name)}"><span class="ic ic-${e.type}"></span><i class="pip"><i class="${cls}" style="width:${Math.round(f * 10) * 10}%"></i></i>${badge}</button>`;
      }
    } else {
      const groups = new Map<string, { n: number; hp: number; max: number }>();
      for (const e of ents) {
        let g = groups.get(e.type);
        if (!g) { g = { n: 0, hp: 0, max: 0 }; groups.set(e.type, g); }
        g.n++;
        g.hp += Math.max(0, e.hp);
        g.max += e.k === K_UNIT ? maxHpOf(state, e) : statsOf(state, e).hp;
      }
      for (const [type, g] of groups) {
        const f = g.max > 0 ? g.hp / g.max : 0;
        const cls = f > 0.5 ? 'hp-good' : f > 0.25 ? 'hp-mid' : 'hp-low';
        const name = state.rt.stats[ents[0].owner]?.types[type]?.name ?? type;
        html += `<button type="button" class="sel-tile group" data-type="${type}" title="${esc(name)}"><span class="ic ic-${type}"></span><i class="pip"><i class="${cls}" style="width:${Math.round(f * 20) * 5}%"></i></i><b>${g.n}</b></button>`;
      }
    }
    return html + '</div></div>';
  }

  private updateSelection(): void {
    const s = this.s;
    const ents = s.selected();
    let html = '';
    if (ents.length === 1) {
      html = ents[0].k === K_UNIT ? this.singleUnit(ents[0]) : this.singleBuilding(ents[0]);
    } else if (ents.length > 1) {
      html = this.multi(ents);
    } else if (s.inspectTile >= 0) {
      const map = s.state.map;
      const kind = map.resT[s.inspectTile];
      if (RES_TILE_NAMES[kind]) {
        const left = map.resA[s.inspectTile];
        html = `<div class="sel-single"><div class="sel-portrait res"><span class="glyph">${GLYPH[RES_TILE_ICON[kind]]}</span></div><div class="sel-info">`
          + `<div class="sel-name">${RES_TILE_NAMES[kind]}</div><div class="sel-task">${left} ${RES_TILE_ICON[kind]} left</div>`
          + '<div class="sel-task muted">Right-click it with villagers selected to gather.</div></div></div>';
      } else {
        s.inspectTile = -1;
      }
    }
    if (html === this.selSig) return;
    this.selSig = html;
    this.selPanel.innerHTML = html;
    setClass(this.selPanel, 'empty', html === '');
  }

  private onSelPanel(e: PointerEvent): void {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    const s = this.s;
    const q = t.closest<HTMLElement>('[data-qb]');
    if (q) {
      s.cancelQueue(Number(q.dataset.qb), Number(q.dataset.qi));
      s.audio.play('click', 0.3);
      return;
    }
    const tile = t.closest<HTMLElement>('[data-id]');
    if (tile) {
      const ent = s.state.rt.byId.get(Number(tile.dataset.id));
      if (!ent) return;
      if (e.shiftKey) s.toggle(ent);
      else s.select([ent]);
      s.audio.play('select', 0.25);
      return;
    }
    const group = t.closest<HTMLElement>('[data-type]');
    if (group) {
      const type = group.dataset.type;
      const ents = s.selected();
      s.select(e.shiftKey ? ents.filter((x) => x.type !== type) : ents.filter((x) => x.type === type));
      s.audio.play('select', 0.25);
    }
  }

  // ---- command card -------------------------------------------------------

  private updateCommands(): void {
    const card = this.s.commandCard();
    this.card = card;
    const bySlot: (CmdButton | undefined)[] = new Array(15);
    for (const b of card) if (b.slot >= 0 && b.slot < 15) bySlot[b.slot] = b;
    for (let i = 0; i < 15; i++) {
      const b = bySlot[i];
      const icon = b ? getIcon(b.icon) : null;
      const sig = b ? `${b.icon}|${b.enabled ? 1 : 0}|${b.badge ?? ''}|${b.active ? 1 : 0}|${icon!.badge}` : '';
      if (sig === this.cmdSig[i]) continue;
      this.cmdSig[i] = sig;
      const btn = this.cmdBtns[i];
      const kids = btn.children;
      if (!b) {
        btn.className = 'cmd empty';
        (kids[0] as HTMLElement).className = 'ic';
        kids[2].textContent = '';
        kids[3].textContent = '';
        continue;
      }
      btn.className = `cmd${b.enabled ? '' : ' off'}${b.active ? ' active' : ''}`;
      (kids[0] as HTMLElement).className = `ic ic-${b.icon}`;
      kids[2].textContent = b.badge ? String(b.badge) : '';
      kids[3].textContent = icon!.badge === 'up' ? '▲' : icon!.badge;
    }
    setClass(this.cmdPanel, 'empty', card.length === 0);
  }

  private updateTooltip(): void {
    const b = this.hoverSlot >= 0 ? this.card.find((x) => x.slot === this.hoverSlot) : undefined;
    if (!b) {
      if (!this.tooltip.hidden) { this.tooltip.hidden = true; this.tipSig = ''; }
      return;
    }
    const p = this.s.player;
    let cost = '';
    if (b.cost) {
      for (let i = 0; i < 4; i++) {
        if (b.cost[i] <= 0) continue;
        const short = p ? p.res[i] < b.cost[i] : false;
        cost += `<span class="tip-cost${short ? ' bad' : ''}"><span class="glyph">${GLYPH[RES_KEYS[i]]}</span>${b.cost[i]}</span>`;
      }
      if (b.time) cost += `<span class="tip-cost muted"><span class="glyph">${GLYPH.clock}</span>${Math.round(b.time)}s</span>`;
    }
    const html = `<div class="tip-title">${esc(b.title)}<kbd>${SLOT_KEYS[b.slot]}</kbd></div>`
      + (cost ? `<div class="tip-costs">${cost}</div>` : '')
      + (b.desc ? `<div class="tip-desc">${esc(b.desc)}</div>` : '')
      + (b.why ? `<div class="tip-why bad">${esc(b.why)}</div>` : '');
    if (html !== this.tipSig) {
      this.tipSig = html;
      this.tooltip.innerHTML = html;
    }
    if (this.tooltip.hidden) this.tooltip.hidden = false;
  }

  // ---- banners, alerts, chat ----------------------------------------------

  private updateBanner(): void {
    const d = this.s.driver;
    const status = d.status();
    let text = '';
    let cls = '';
    if (status) { text = status; cls = 'net'; } else if (d.paused && !this.menuOpen && !this.endOverlay) {
      if (d.local) text = 'Paused. Press P to resume.';
      else {
        const by = d.pausedBy ? ` by ${d.pausedBy}` : '';
        text = this.s.localPlayer >= 0 ? `Paused${by}. Anyone can press P to resume.` : `Paused${by}.`;
      }
      cls = 'paused';
    }
    // Nothing will mend by waiting (room gone, link closed): offer the way out on the banner itself.
    const stuck = status !== '' && !!d.stuck && !this.endOverlay;
    if (stuck) cls += ' stuck';
    const sig = `${cls}|${text}`;
    if (sig === this.bannerSig) return;
    this.bannerSig = sig;
    this.banner.hidden = text === '';
    this.banner.className = `banner ${cls}`;
    this.banner.textContent = text;
    if (stuck) {
      const out = el('button', 'btn primary banner-exit', 'Back to the lobby', { type: 'button' });
      out.addEventListener('click', () => this.s.exit());
      this.banner.appendChild(out);
    }
  }

  /** Show a short message in the middle of the screen. */
  alert(msg: string, kind: 'good' | 'bad' | 'info' = 'info'): void {
    if (this.disposed) return;
    const now = performance.now();
    // The same message again within a moment only refreshes the existing toast.
    const dup = this.toasts.find((t) => t.msg === msg && now - t.at < 2500);
    if (dup) {
      dup.at = now;
      return;
    }
    const node = el('div', `toast ${kind}`, msg);
    this.alerts.appendChild(node);
    this.toasts.push({ node, msg, at: now });
    while (this.toasts.length > 4) this.toasts.shift()!.node.remove();
  }

  private expireToasts(): void {
    if (this.toasts.length === 0) return;
    const now = performance.now();
    while (this.toasts.length > 0 && now - this.toasts[0].at > 4500) this.toasts.shift()!.node.remove();
    for (const t of this.toasts) setClass(t.node, 'fading', now - t.at > 3800);
  }

  /** Add a chat line. `color` is a PLAYER_COLORS slot, or -1 for system text. */
  chatLine(from: string, text: string, color: number): void {
    if (this.disposed) return;
    const line = el('div', 'chat-line');
    if (from) {
      const who = el('b', null, `${from}: `);
      if (color >= 0 && color < PLAYER_COLORS.length) who.style.color = cssColor(PLAYER_COLORS[color]);
      line.appendChild(who);
    }
    line.appendChild(document.createTextNode(text));
    this.chatLog.appendChild(line);
    while (this.chatLog.children.length > 40) this.chatLog.firstElementChild!.remove();
    this.chatLog.scrollTop = this.chatLog.scrollHeight;
    this.timers.push(window.setTimeout(() => line.classList.add('old'), 12000));
    this.s.audio.play('pop', 0.2);
  }

  /** Open the chat box (multiplayer only). */
  openChat(allies: boolean): void {
    if (!this.s.driver.chat || this.menuOpen) return;
    this.chatAllies = allies;
    this.chatInput.placeholder = allies ? 'Message to allies…' : 'Message to everyone…';
    this.chatInput.hidden = false;
    this.chatInput.value = '';
    this.chatBox.classList.add('open');
    this.typing = true;
    this.chatInput.focus();
  }

  private closeChat(): void {
    if (!this.typing) return;
    this.typing = false;
    this.chatInput.hidden = true;
    this.chatBox.classList.remove('open');
    this.chatInput.blur();
  }

  // -------------------------------------------------------------------------
  // Game menu
  // -------------------------------------------------------------------------

  toggleMenu(open = !this.menuOpen): void {
    if (open === this.menuOpen || this.disposed) return;
    const d = this.s.driver;
    this.menuOpen = open;
    this.overlay.hidden = !open;
    if (open) {
      this.closeChat();
      if (d.local && !d.paused && !this.s.result) {
        d.paused = true;
        this.pausedByMenu = true;
      }
      this.renderMenu('main');
    } else {
      if (this.pausedByMenu) d.paused = false;
      this.pausedByMenu = false;
      this.overlay.innerHTML = '';
    }
    this.updateBanner();
  }

  private renderMenu(view: 'main' | 'settings' | 'help' | 'resign' | 'exit'): void {
    const s = this.s;
    const d = s.driver;
    const panel = el('div', 'panel game-menu');
    const btn = (label: string, cls: string, fn: () => void) => {
      const b = el('button', `btn ${cls}`, label, { type: 'button' });
      b.addEventListener('click', () => { s.audio.play('click', 0.3); fn(); });
      return b;
    };
    if (view === 'main') {
      panel.appendChild(el('h2', 'title', d.local ? 'Game paused' : 'Menu'));
      const list = el('div', 'col');
      list.appendChild(btn('Resume', 'primary', () => this.toggleMenu(false)));
      if (d.local) {
        const row = el('div', 'row speed-row', [el('span', 'muted', 'Speed')]);
        for (const sp of [1, 1.5, 2]) {
          row.appendChild(btn(`${sp}×`, `small${Math.abs(d.speed - sp) < 0.01 ? ' primary' : ''}`, () => { d.speed = sp; this.renderMenu('main'); }));
        }
        list.appendChild(row);
      } else if (d.requestPause && s.localPlayer >= 0) {
        list.appendChild(btn(d.paused ? 'Resume the game for everyone' : 'Pause the game for everyone', '', () => { d.requestPause!(!d.paused); this.toggleMenu(false); }));
      }
      list.appendChild(btn('Settings', '', () => this.renderMenu('settings')));
      list.appendChild(btn('How to play', '', () => this.renderMenu('help')));
      if (s.localPlayer >= 0 && !s.result && s.player && !s.player.defeated) list.appendChild(btn('Resign', 'danger', () => this.renderMenu('resign')));
      list.appendChild(btn(d.local ? 'Quit to main menu' : 'Leave the game', '', () => (s.result || s.localPlayer < 0 ? s.exit() : this.renderMenu('exit'))));
      panel.appendChild(list);
      panel.appendChild(el('div', 'muted menu-seed', `Map seed ${s.state.config.seed}`));
    } else if (view === 'settings') {
      panel.append(el('h2', 'title', 'Settings'), settingsForm(), el('div', 'row panel-foot', [btn('Back', '', () => this.renderMenu('main'))]));
    } else if (view === 'help') {
      panel.classList.add('wide');
      panel.append(el('h2', 'title', 'How to play'), howToContent(), el('div', 'row panel-foot', [btn('Back', '', () => this.renderMenu('main'))]));
    } else if (view === 'resign') {
      panel.append(
        el('h2', 'title', 'Resign?'),
        el('p', 'muted', 'Your settlement falls and you are out of the match. You can keep watching.'),
        el('div', 'row panel-foot', [btn('Keep fighting', '', () => this.renderMenu('main')), btn('Resign', 'danger', () => { this.toggleMenu(false); s.resign(); })]),
      );
    } else {
      panel.append(
        el('h2', 'title', d.local ? 'Quit this game?' : 'Leave this game?'),
        el('p', 'muted', d.local ? 'The game in progress will be lost.' : 'Your settlement stays in the match without you.'),
        el('div', 'row panel-foot', [btn('Stay', '', () => this.renderMenu('main')), btn(d.local ? 'Quit' : 'Leave', 'danger', () => s.exit())]),
      );
    }
    this.overlay.innerHTML = '';
    this.overlay.appendChild(panel);
  }

  // -------------------------------------------------------------------------
  // Game over
  // -------------------------------------------------------------------------

  showGameOver(result: GameResult | boolean): void {
    if (this.disposed) return;
    // A later, final result replaces the "you are out" screen.
    if (this.endOverlay) {
      this.endOverlay.remove();
      this.endOverlay = null;
    }
    const res: GameResult = typeof result === 'boolean' ? (result ? 'win' : 'lose') : result;
    const s = this.s;
    const state = s.state;
    this.toggleMenu(false);
    const title = res === 'win' ? 'Victory' : res === 'lose' ? 'Defeat' : res === 'draw' ? 'Draw' : 'Game over';
    let sub = '';
    if (state.winner >= 0) {
      const names = state.players.filter((p) => p.team === state.winner).map((p) => p.name);
      sub = `${names.join(', ')} ${names.length > 1 ? 'win' : 'wins'} the match.`;
    } else if (state.winner === -2) sub = 'Nobody is left standing.';
    else if (res === 'lose') sub = s.resigned ? 'You resigned. Your team fights on without you.' : 'Your last building has fallen.';
    const rows = state.players.map((p) => {
      const won = state.winner >= 0 && p.team === state.winner;
      const gathered = Math.round(p.score.gathered.reduce((a, b) => a + b, 0));
      return `<tr class="${won ? 'won' : ''}${p.id === s.localPlayer ? ' me' : ''}"><td><i class="swatch" style="background:${cssColor(PLAYER_COLORS[p.color])}"></i>${esc(p.name)}</td>`
        + `<td>${p.team + 1}</td><td>${ROMAN[p.age]}</td><td>${p.score.kills}</td><td>${p.score.lost}</td><td>${p.score.razed}</td><td>${gathered}</td></tr>`;
    }).join('');
    const panel = el('div', `panel end-panel ${res}`);
    panel.innerHTML = `<h1 class="title end-title">${title}</h1><p class="muted end-sub">${esc(sub)} Game time ${clock(s.gameSeconds())}.</p>`
      + `<table class="score"><thead><tr><th>Player</th><th>Team</th><th>Age</th><th>Kills</th><th>Losses</th><th>Razed</th><th>Gathered</th></tr></thead><tbody>${rows}</tbody></table>`;
    const foot = el('div', 'row panel-foot');
    const watch = el('button', 'btn', state.winner === -1 ? 'Keep watching' : 'Look around', { type: 'button' });
    watch.addEventListener('click', () => { this.endOverlay?.remove(); this.endOverlay = null; this.updateBanner(); });
    const exit = el('button', 'btn primary', s.driver.local ? 'Main menu' : 'Back to the lobby', { type: 'button' });
    exit.addEventListener('click', () => s.exit());
    foot.append(watch, exit);
    panel.appendChild(foot);
    this.endOverlay = el('div', 'overlay end', [panel]);
    this.root.appendChild(this.endOverlay);
    exit.focus();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const t of this.timers) clearTimeout(t);
    this.style.remove();
    for (const style of this.colorStyles.values()) style.remove();
    this.colorStyles.clear();
    this.root.remove();
  }
}
