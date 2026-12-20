// The in-game HUD: top bar (resources, population, age, clock), production
// strip, selection panel, command card with tooltips, alerts, chat, the game
// menu and the game-over screen. Plain DOM, refreshed about ten times a
// second; every write is diffed so an idle HUD costs nothing.

import {
  ACT_ATTACK, ACT_BUILD, ACT_GATHER, ACT_MOVE, AGE_NAMES, AI_NAMES, BUILDINGS, Entity, FACTIONS, K_BUILDING, K_UNIT, PLAYER_COLORS, Player,
  RES_NAMES, RT_BERRY, RT_GOLD, RT_STONE, RT_TREE, STANCE_AGGRESSIVE, statsOf, TECHS, techTime, UNITS, maxHpOf,
} from '../sim';
import { buyCost, FOOD, MARKET_LOT, sellGain, STONE, TRIBUTE_FEE_PCT, TRIBUTE_STEP, WOOD } from '../sim';
import { concordLeft, countHoldings, playerScore, TICK_RATE, timeLeft, WON_BY_CONCORD, WON_BY_TIME } from '../sim';
import { teamSpies } from '../sim';
import { isKeepfall, KEEPFALL_FOLLOW, KEEPFALL_WAYSTONE_PCT, keepfallProgress, makesSoldiers, musterOf, musterPace, musterTime } from '../sim';
import { BEAST, BEAST_ASLEEP, BEAST_AWAKE, beastBounty, BEAST_GONE, beastHealth, BEAST_NONE, BEAST_ROUSED, beastLeader, beastOf, beastPhase, BOON_NAME, WILD } from '../sim';
import { Camp, CAMP_GUARDS, CAMP_PRIZE, CAMP_RETURN, campGuards, campLeader, campOf, GUARD, hasCamps } from '../sim';
import { hasHeroes, HERO_XP_GUARD, heroBeastXp, HEROES, heroNext, heroOf, heroXpAt } from '../sim';
import { shelterRoom } from '../sim';
import type { CmdButton, GameResult } from './cmd';
import { SLOT_KEYS, STANCE_NAMES, WORKS_KEY } from './cmd';
import { clock, cssColor, el, esc, GLYPH, setClass, setText } from './dom';
import { canFullscreen, isFullscreen, onFullscreenChange, toggleFullscreen } from './fullscreen';
import { getIcon, iconColor, iconCss, initIcons } from './icons';
import { howToContent, settingsForm } from './menu';
import { settings } from './settings';
import { SIDE_ALLY, SIDE_ENEMY, SIDE_WORDS, SIDE_YOU } from './sides';
import type { GameSession } from './session';

const RES_KEYS = ['food', 'wood', 'gold', 'stone'];
const ROMAN = ['I', 'II', 'III', 'IV'];
/** Above this many selected entities the panel groups them by type. */
const GROUP_ABOVE = 28;
/** Steps of tribute a Shift-click sends. */
const TRIBUTE_SHIFT = 5;
const RES_TILE_NAMES: Record<number, string> = { [RT_TREE]: 'Tree', [RT_BERRY]: 'Berry Bush', [RT_GOLD]: 'Gold Ore', [RT_STONE]: 'Stone Outcrop' };
const RES_TILE_ICON: Record<number, string> = { [RT_TREE]: 'wood', [RT_BERRY]: 'food', [RT_GOLD]: 'gold', [RT_STONE]: 'stone' };

/** What clearing a guarded camp pays, as the panels say it. */
const CAMP_PRIZE_LINE = `To the player whose soldiers hurt them most: ${CAMP_PRIZE} food and ${CAMP_PRIZE} gold.`;
const CAMP_HERO_LINE = `Every guard is worth ${HERO_XP_GUARD} experience to the heroes near it of the team that fells it.`;
/** The rule of a camp's ring, as the panels of its den and stones say it (two lines: the panel does not wrap). */
const CAMP_RING_LINE = '<div class="sel-task muted">The guards are fought from inside the ring of stones, and never leave it.</div>'
  + '<div class="sel-task muted">Nothing can be built inside it.</div>';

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
  /** Keepfall's top bar (built only in that mode): keeps, kills toward the next age, the Waystone pace. */
  private kf: {
    keepsN: HTMLElement; killsChip: HTMLElement; killsN: HTMLElement; ageAt: HTMLElement; paceChip: HTMLElement; paceN: HTMLElement;
  } | null = null;
  private idleN!: HTMLElement;
  /** Keepfall: the button for the Forge and the Guildhall, and the number of upgrades that wait there for an order. */
  private worksBtn!: HTMLButtonElement;
  private worksN!: HTMLElement;
  private specRow!: HTMLElement;
  private prodStrip!: HTMLElement;
  private alerts!: HTMLElement;
  private banner!: HTMLElement;
  private concordEl!: HTMLElement;
  private concordSig = '';
  /** The great beast: its chip in the top bar and the bar of a fight with it (built for every match, shown in one that has it). */
  private beastChip!: HTMLButtonElement;
  private beastN!: HTMLElement;
  private beastEl!: HTMLElement;
  private beastSig = '';
  /** The local player's guarded camp: its chip in the top bar (shown only in a match that has camps, to a player who has one). */
  private campChip!: HTMLButtonElement;
  private campN!: HTMLElement;
  private campSig = '';
  private heroChip!: HTMLButtonElement;
  private heroIc!: HTMLElement;
  private heroN!: HTMLElement;
  private heroHp!: HTMLElement;
  private heroSig = '';
  private limitEl!: HTMLElement;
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
  /** Stops the full screen button from following the screen. */
  private fsOff: () => void = () => {};
  /** The button on the minimap that paints the map by side. */
  private sideBtn!: HTMLButtonElement;
  private sideSig = '';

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
    this.buildTribute();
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
    const keepfall = isKeepfall(this.s.state);
    if (keepfall) {
      // Keepfall has no economy: instead of four stockpiles and their gatherers, what decides the match.
      const keepsN = el('span', 'res-n', '0');
      group.appendChild(el('div', 'res-chip kf-chip', [el('span', 'ic ic-keep kf-ic'), keepsN], {
        title: 'Your keeps. They muster soldiers by themselves; lose the last one and you are out.',
      }));
      const killsN = el('span', 'res-n', '0');
      const ageAt = el('span', 'res-v', '');
      const killsChip = el('div', 'res-chip kf-chip kf-kills', [this.glyph('sword'), killsN, ageAt]);
      group.appendChild(killsChip);
      this.kf = { keepsN, killsChip, killsN, ageAt, paceChip: el('div'), paceN: el('span', 'res-n', '') };
    }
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
      // In Keepfall only stone means anything (it raises keeps), and nobody gathers it.
      if (keepfall) {
        if (i !== STONE) continue;
        chip.lastElementChild!.remove();
        chip.title = 'Stone: razing an enemy keep pays for raising one of your own';
        // Once it does, the chip lights up and a click takes a keep in hand: spoils must not go unnoticed.
        chip.addEventListener('pointerdown', (e) => {
          if (e.button === 0 && this.s.canRaise()) this.s.startRaise();
        });
      }
      group.appendChild(chip);
    }
    this.popN = el('span', 'res-n', '0/0');
    this.popChip = el('div', 'res-chip pop-chip', [this.glyph('pop'), this.popN], { title: 'Population / housing' });
    group.appendChild(this.popChip);
    if (this.kf) {
      this.kf.paceChip = el('div', 'res-chip kf-chip kf-pace', [el('span', 'ic ic-waystone kf-ic'), this.kf.paceN]);
      group.appendChild(this.kf.paceChip);
    }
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
    // Keepfall: upgrades are researched by hand at two buildings behind the keep, and a player in a fight does
    // not look there. The button counts what an idle Forge or Guildhall could be working on, lights up while
    // that is more than nothing, and a click (or the key) selects the building wherever the view is.
    this.worksN = el('b', null, '0');
    this.worksBtn = el('button', 'idle-btn works-btn', [el('span', 'ic ic-forge kf-ic'), this.worksN], { type: 'button' });
    this.worksBtn.hidden = !keepfall || this.s.localPlayer < 0;
    this.worksBtn.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.s.selectNextWork();
    });
    this.clockEl = el('div', 'clock', '0:00', { title: 'Game time' });
    const limit = this.s.state.config.timeLimit;
    if (limit > 0) this.clockEl.title = `Game time. This match ends after ${limit} minutes: the team with the best score wins.`;
    this.limitEl = el('div', 'time-left', '', { title: 'Time left. When it runs out, the team with the best score wins.' });
    this.limitEl.hidden = true;
    this.perfEl = el('div', 'perf muted', '');
    // The great beast: when it wakes, how it is, when it is back. A click looks at its lair.
    this.beastN = el('span', 'beast-n', '');
    this.beastChip = el('button', 'beast-chip', [el('span', `ic ic-${BEAST}`), this.beastN], { type: 'button' });
    this.beastChip.hidden = true;
    this.beastChip.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.s.lookAtLair();
    });
    // The local player's own camp: the guards it has left, or when they are back. A click looks at it.
    this.campN = el('span', 'beast-n', '');
    this.campChip = el('button', 'beast-chip camp-chip', [el('span', `ic ic-${GUARD}`), this.campN], { type: 'button' });
    this.campChip.hidden = true;
    this.campChip.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.s.lookAtCamp();
    });
    // The local player's hero, in a match with heroes: its level and its health, or the time until it is back.
    // A click selects it, and a click on a selected hero looks at it.
    this.heroIc = el('span', 'ic');
    this.heroN = el('span', 'beast-n', '');
    this.heroHp = el('i');
    this.heroChip = el('button', 'beast-chip hero-chip', [this.heroIc, this.heroN, el('i', 'hero-hp', [this.heroHp])], { type: 'button' });
    this.heroChip.hidden = true;
    this.heroChip.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.s.selectHero();
    });
    const menuBtn = el('button', 'menu-btn', null, { title: 'Menu (F10)', type: 'button' });
    menuBtn.innerHTML = GLYPH.menu;
    menuBtn.addEventListener('click', () => this.toggleMenu());
    // Full screen and back: there the pointer stops at the edge of the screen, where pushing it scrolls the view.
    const fsBtn = el('button', 'menu-btn fs-btn', null, { type: 'button' });
    fsBtn.hidden = !canFullscreen();
    const fsShow = () => {
      const on = isFullscreen();
      fsBtn.innerHTML = on ? GLYPH.unfull : GLYPH.full;
      fsBtn.title = on ? 'Leave full screen (Alt+Enter)' : 'Full screen (Alt+Enter): the mouse stops at the edge of the screen';
    };
    fsShow();
    fsBtn.addEventListener('click', () => toggleFullscreen());
    this.fsOff = onFullscreenChange(fsShow);
    // Nobody is a villager in Keepfall.
    this.idleBtn.hidden = keepfall;
    top.appendChild(el('div', 'top-right', [this.heroChip, this.beastChip, this.campChip, this.worksBtn, this.idleBtn, this.clockEl, this.limitEl, this.perfEl, fsBtn, menuBtn]));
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
    this.concordEl = el('div', 'concord-bar');
    this.concordEl.hidden = true;
    this.beastEl = el('div', 'beast-bar');
    this.beastEl.hidden = true;
    this.root.appendChild(el('div', 'top-stack', [this.specRow, this.concordEl, this.beastEl, this.prodStrip]));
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

  /**
   * Show or hide the list of players: teams, colours, factions, ages. While it is shown the map is painted the
   * other way (`GameSession.peek`): by side for whoever plays in the players' own colours, and the other way round.
   */
  showPlayers(on: boolean): void {
    if (this.disposed || on === !this.playersEl.hidden) return;
    this.playersEl.hidden = !on;
    this.s.peek = on;
    if (on) this.renderPlayers();
  }

  private renderPlayers(): void {
    const s = this.s;
    const state = s.state;
    const myTeam = s.team;
    const teams = [...new Set(state.players.map((p) => p.team))].sort((a, b) => (a === myTeam ? -1 : b === myTeam ? 1 : a - b));
    const playing = s.localPlayer >= 0;
    let html = '<div class="players-title">Players</div>';
    for (const t of teams) {
      // To a player every other team is the enemy, and with two teams that is all there is to say.
      const label = !playing ? `Team ${t + 1}` : t === myTeam ? 'Your team' : teams.length === 2 ? 'Enemies' : `Team ${t + 1}, enemies`;
      // A team whose spies are out says so here, for everybody: nobody has to remember the warning.
      const spies = teamSpies(state, t)
        ? `<span class="players-spies" title="${t === myTeam ? 'Your team sees whatever its enemies see.' : 'This team sees whatever its enemies see.'}">spies out</span>` : '';
      html += `<div class="players-team${playing ? (t === myTeam ? ' ally' : ' enemy') : ''}">${label}${spies}</div>`;
      for (const p of state.players) {
        if (p.team !== t) continue;
        // Skirmish bots already carry their level in the name.
        // A seat a regent holds is a person's: say that they are away, not that the seat is a bot's.
        const tag = p.id === s.localPlayer ? 'you' : p.regent ? 'away, a bot plays' : p.ai > 0 ? (p.name.includes(`(${AI_NAMES[p.ai]})`) ? 'bot' : `${AI_NAMES[p.ai]} bot`) : '';
        html += `<div class="players-row${p.defeated ? ' out' : ''}${p.id === s.localPlayer ? ' me' : ''}${p.hero ? ' with-hero' : ''}">`
          + `<i class="swatch" style="background:${cssColor(PLAYER_COLORS[p.color])}"></i>`
          + `<span class="players-name">${esc(p.name)}${tag ? ` <span class="muted">${tag}</span>` : ''}</span>`
          + `<span class="muted">${esc(FACTIONS[p.faction]?.name ?? '')}</span>`
          + (p.hero ? this.playerHero(p) : '')
          + `<span class="players-age" title="${AGE_NAMES[p.age]}">${p.defeated ? 'out' : ROMAN[p.age]}</span></div>`;
      }
    }
    // What the map is painted in while the list is held open, and the key that keeps it so.
    const sw = (c: number, word: string) => `<span><i class="swatch" style="background:${cssColor(c)}"></i>${word}</span>`;
    if (s.teamed) {
      html += '<div class="players-key"><span>The map now:</span>';
      if (!s.bySide) html += "<span>every player's own colour</span>";
      else if (playing) html += sw(PLAYER_COLORS[SIDE_YOU], 'you') + sw(PLAYER_COLORS[SIDE_ALLY], 'your allies') + sw(PLAYER_COLORS[SIDE_ENEMY], 'enemies');
      else html += '<span>one colour for each team</span>';
      html += `<span class="players-key-o"><b>O</b> ${s.peek ? 'keeps it so' : 'changes it'}</span></div>`;
    }
    if (html !== this.playersSig) {
      this.playersSig = html;
      this.playersEl.innerHTML = html;
    }
  }

  /** A player's hero in the list of players: its class and level, or how long it is gone. Everybody sees everybody's. */
  private playerHero(p: Player): string {
    const h = p.hero;
    if (!h) return '';
    const state = this.s.state;
    const name = UNITS[h.cls].name;
    const icon = `<span class="ic ic-${h.cls}${this.pc(p.id)}"></span>`;
    const who = `${icon}<span class="muted">${esc(name)}</span>`;
    if (p.defeated) return `<span class="players-hero down" title="${esc(name)}">${who}</span>`;
    if (heroOf(state, p.id)) return `<span class="players-hero" title="${esc(`${name}, level ${h.level}`)}">${who}<b>${h.level}</b></span>`;
    const left = Math.ceil((h.due - state.tick) / TICK_RATE);
    const back = left > 0 ? clock(left) : '…';
    return `<span class="players-hero down" title="${esc(`${name}, level ${h.level}: fallen, ${left > 0 ? `back in ${back}` : 'back once there is a Great Hall'}`)}">${who}<b>${back}</b></span>`;
  }

  private buildBottom(): void {
    const bottom = el('div', 'hud-bottom');
    // On the corner of the minimap: paint the map by side, or every player in their own colour again.
    const dot = (c: number) => {
      const i = el('i');
      i.style.background = cssColor(c);
      return i;
    };
    const you = this.s.localPlayer >= 0;
    this.sideBtn = el('button', 'side-btn', (you ? [SIDE_YOU, SIDE_ALLY, SIDE_ENEMY] : [0, 1]).map((c) => dot(PLAYER_COLORS[c])), { type: 'button' });
    this.sideBtn.addEventListener('click', () => this.s.toggleSideColors());
    this.sideBtn.hidden = !this.s.teamed;
    bottom.appendChild(el('div', 'minimap-wrap hud-panel', [this.minimapCanvas, this.sideBtn]));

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

  /**
   * Class that shows an icon in the colours its owner has on the map: the owner's own, or those of its side while
   * the map is painted by side ('' when that is the colour the icons were made in, the local player's own).
   */
  private pc(owner: number): string {
    const c = this.s.slots[owner];
    if (c === undefined || c === iconColor()) return '';
    if (!this.colorStyles.has(c)) {
      const style = document.createElement('style');
      style.textContent = iconCss(c);
      document.head.appendChild(style);
      this.colorStyles.set(c, style);
    }
    return ` pc${c}`;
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
    this.updateVictory();
    this.updateBeast();
    this.updateCamp();
    this.updateHero();
    this.updateSelection();
    this.updateCommands();
    this.updateTribute();
    this.updateTooltip();
    this.updateBanner();
    this.expireToasts();
  }

  private updateTop(): void {
    const s = this.s;
    const state = s.state;
    const p = s.viewPlayer();
    setText(this.clockEl, clock(s.gameSeconds()));
    const sideSig = `${settings.sideColors}`;
    if (sideSig !== this.sideSig) {
      this.sideSig = sideSig;
      const on = settings.sideColors;
      this.sideBtn.classList.toggle('on', on);
      const what = s.localPlayer >= 0 ? `you ${SIDE_WORDS[0]}, your allies ${SIDE_WORDS[1]}, your enemies ${SIDE_WORDS[2]}` : 'one colour for each team';
      this.sideBtn.title = on ? `The map is painted by side: ${what}. Click or press O for every player's own colour. Hold Tab to look at them for a moment.`
        : `Paint the map by side (O): ${what}. Hold Tab to look at it for a moment.`;
    }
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

    const kf = this.kf;
    if (kf) {
      setText(this.resN[STONE], String(Math.floor(p.res[STONE])));
      const chip = this.resN[STONE].parentElement!;
      const can = s.canRaise();
      setClass(chip, 'kf-raise', can);
      const tip = can ? 'You can raise a keep: click here, then click where it should stand' : 'Stone: razing an enemy keep pays for raising one of your own';
      if (chip.title !== tip) chip.title = tip;
    }
    else {
      const counts = s.gathererCounts(p.id);
      for (let i = 0; i < 4; i++) {
        setText(this.resN[i], String(Math.floor(p.res[i])));
        setText(this.resV[i], String(counts[i]));
      }
    }
    const cap = Math.min(p.popCap, state.config.popCap);
    setText(this.popN, `${p.pop}/${cap}`);
    const housed = p.pop >= cap && cap < state.config.popCap && !p.defeated;
    setClass(this.popChip, 'housed', housed);
    setClass(this.popChip, 'maxed', p.pop >= cap && cap >= state.config.popCap);
    const fullTip = kf ? 'Your keeps are full: they muster again when soldiers fall, or raise another keep' : 'Population limit reached: build more houses';
    const popTip = housed ? fullTip : kf ? 'Soldiers / room in your keeps' : 'Population / housing';
    if (this.popChip.title !== popTip) this.popChip.title = popTip;
    let killFrac = -1;
    if (kf) killFrac = this.updateKeepfallTop(p, kf);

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
      const muster = kf !== null && BUILDINGS[e.type].muster === true;
      if (it.u) {
        key = it.u;
        label = muster ? `mustering ${stats.types[it.u].name}` : stats.types[it.u].name;
        total = muster ? musterTime(state, p.id, it.u) : stats.types[it.u].time;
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
      const title = `${stats.types[e.type].name}: ${label}${e.q.length > 1 ? ` (+${e.q.length - 1} queued)` : ''}${e.stall ? (muster ? ' · your keeps are full' : ' · waiting for housing') : ''}`;
      html += `<button type="button" class="prod-chip${e.stall ? ' stall' : ''}" data-id="${e.id}" title="${esc(title)}"><span class="ic ic-${key}${this.pc(p.id)}"></span><i class="prod-bar"><i style="width:${pct}%"></i></i>${more}</button>`;
    }
    if (html !== this.prodSig) {
      this.prodSig = html;
      this.prodStrip.innerHTML = html;
    }

    setText(this.ageNum, ROMAN[p.age] ?? '');
    if (killFrac >= 0) {
      // Keepfall: the bar under the age fills with kills toward the next one.
      setText(this.ageName, AGE_NAMES[p.age] ?? '');
      setClass(this.ageBar, 'on', true);
      this.ageFill.style.width = `${Math.round(killFrac * 100)}%`;
    } else if (ageFrac >= 0) {
      setText(this.ageName, `Advancing to the ${AGE_NAMES[p.age + 1] ?? ''}`);
      setClass(this.ageBar, 'on', true);
      this.ageFill.style.width = `${Math.round(ageFrac * 100)}%`;
    } else {
      setText(this.ageName, AGE_NAMES[p.age] ?? '');
      setClass(this.ageBar, 'on', false);
    }

    if (kf) {
      // (No villagers: the idle button stays hidden. The works have a button of their own.)
      if (s.localPlayer >= 0) {
        const waiting = s.waitingResearch();
        setText(this.worksN, String(waiting));
        setClass(this.worksBtn, 'on', waiting > 0);
        const tip = waiting > 0
          ? `${waiting} ${waiting === 1 ? 'upgrade waits' : 'upgrades wait'} at your ${BUILDINGS.forge.name} or ${BUILDINGS.guildhall.name}: click or press ${WORKS_KEY} to select the building, then choose. Upgrades cost nothing but time.`
          : `Your ${BUILDINGS.forge.name} and ${BUILDINGS.guildhall.name} are at work or have nothing new to research: the next age opens more. Click or press ${WORKS_KEY} to select them.`;
        if (this.worksBtn.title !== tip) this.worksBtn.title = tip;
      } else if (!this.worksBtn.hidden) {
        this.worksBtn.hidden = true;
      }
    } else if (s.localPlayer >= 0) {
      const idle = s.idleVillagers().length;
      setText(this.idleN, String(idle));
      setClass(this.idleBtn, 'on', idle > 0);
    } else if (!this.idleBtn.hidden) {
      this.idleBtn.hidden = true;
    }
  }

  /**
   * Keepfall's chips: keeps, kills toward the next age (and the time the clock
   * brings it anyway), the Waystone pace. Returns how far the kills are toward
   * the next age (0..1), or -1 in the last age.
   */
  private updateKeepfallTop(p: Player, kf: NonNullable<Hud['kf']>): number {
    const state = this.s.state;
    let keeps = 0;
    let stones = 0;
    for (const e of state.ents) {
      if (e.owner !== p.id || e.k !== K_BUILDING || e.dead) continue;
      if (BUILDINGS[e.type].muster) keeps++;
      else if (e.type === 'waystone') stones++;
    }
    setText(kf.keepsN, String(keeps));
    const pr = keepfallProgress(state, p.id);
    const top = pr.need <= 0;
    setText(kf.killsN, top ? String(pr.kills) : `${pr.kills}/${pr.need}`);
    // The clock brings the next age to whoever is still behind; once that time has passed it no longer matters.
    const atSecs = top || pr.atTick <= state.tick ? -1 : Math.ceil(pr.atTick / TICK_RATE);
    setText(kf.ageAt, atSecs >= 0 ? `by ${clock(atSecs)}` : '');
    const next = AGE_NAMES[p.age + 1] ?? '';
    // Nobody is behind for long: an age follows the first player there by a fixed time, and the clock brings it at the latest.
    const tip = top ? `Kills: ${pr.kills}. The ${AGE_NAMES[p.age]} is the last age.`
      : `Kills toward the ${next}: ${pr.kills} of ${pr.need}.${atSecs < 0 ? ''
        : pr.first > 0 ? ` Another player is there already: it comes to you at ${clock(atSecs)}.`
          : ` It comes to everyone ${KEEPFALL_FOLLOW} seconds after the first player gets there, and at ${clock(atSecs)} at the latest.`}`;
    if (kf.killsChip.title !== tip) kf.killsChip.title = tip;
    const pace = musterPace(state, p.id);
    setText(kf.paceN, `+${Math.round((pace - 1) * 100)}%`);
    setClass(kf.paceChip, 'on', stones > 0);
    const paceTip = `Waystones held: ${stones}. Each makes your keeps muster ${KEEPFALL_WAYSTONE_PCT}% faster.`;
    if (kf.paceChip.title !== paceTip) kf.paceChip.title = paceTip;
    return top ? -1 : Math.min(1, pr.kills / pr.need);
  }

  // ---- selection panel ----------------------------------------------------

  private hpBar(hp: number, max: number): string {
    const f = Math.max(0, Math.min(1, hp / max));
    const cls = f > 0.5 ? 'hp-good' : f > 0.25 ? 'hp-mid' : 'hp-low';
    return `<div class="hpbar"><i class="${cls}" style="width:${Math.round(f * 100)}%"></i><span>${Math.max(0, Math.ceil(hp))} / ${Math.round(max)}</span></div>`;
  }

  private ownerTag(e: Entity): string {
    if (e.owner < 0) return `<span class="sel-owner muted">${e.owner === WILD ? 'The wilds' : 'Neutral'}</span>`;
    const p = this.s.state.players[e.owner];
    // Whose side it is on, in a word: the colour alone says who, not friend or foe.
    const rel = this.s.relation(e.owner);
    const word = rel === 'ally' || rel === 'enemy' ? `<b class="rel ${rel}">${rel}</b>` : '';
    // The swatch is the colour the thing has on the map, which by side is not its owner's own.
    return `<span class="sel-owner"><i class="swatch" style="background:${this.s.tintCss[e.owner]}"></i>${esc(p.name)}${word}</span>`;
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
      + (def.hero ? this.heroNotes(e) : '')
      + (def.wild ? (e.type === BEAST ? this.beastNotes() : this.campNotes(campOf(state, e.id)))
        : `<div class="sel-task">${mine ? esc(this.taskOf(e)) : ''}${e.kills > 0 ? `${mine ? ' · ' : ''}${e.kills} kills` : ''}</div>`)
      + (bonus ? `<div class="sel-task muted">${esc(bonus)}</div>` : '')
      + '</div></div>';
  }

  /** A hero's panel: its level, the experience to the next, and what it has learned and has yet to learn. Whoever selects it sees it all. */
  private heroNotes(e: Entity): string {
    const h = this.s.state.players[e.owner]?.hero;
    if (!h || !HEROES[h.cls]) return '';
    // (There is always a next level: a hero's levels have no end.)
    const next = heroNext(h.level);
    const from = heroXpAt(h.level);
    const pct = Math.max(0, Math.min(100, Math.round(((h.xp - from) / (next - from)) * 100)));
    let html = `<div class="hero-level" title="${esc(`Level ${h.level}: ${h.xp} of the ${next} experience that level ${h.level + 1} takes`)}">`
      + `<b>Level ${h.level}</b><i class="hero-xp"><i style="width:${pct}%"></i></i><span class="muted">${h.xp} / ${next} experience</span></div><div class="hero-skills">`;
    for (const sk of HEROES[h.cls].skills) {
      const on = h.level >= sk.level;
      html += `<span class="hero-skill${on ? ' on' : ''}" title="${esc(`${sk.name}${on ? '' : `, learned at level ${sk.level}`}: ${sk.desc}`)}">${esc(sk.name)}${on ? '' : ` <span class="muted">${sk.level}</span>`}</span>`;
    }
    return `${html}</div>`;
  }

  /** The great beast's panel: what it is doing, who has done what to it, and what slaying it pays. */
  private beastNotes(): string {
    const s = this.s;
    const state = s.state;
    const phase = beastPhase(state);
    // One line each: the whole of it is on the chip in the top bar and in How to play.
    let line = 'Awake. Fight it from inside its ring of stones.';
    if (phase === BEAST_ASLEEP) line = `Asleep until ${clock(Math.ceil(state.beast.due / TICK_RATE))}. Nothing can harm it yet.`;
    else if (phase === BEAST_ROUSED) line = 'Wounded: it fights whoever is inside its ring.';
    let html = `<div class="sel-task">${esc(line)}</div>`;
    const shares = this.beastShares();
    if (shares) html += `<div class="sel-task">${shares}</div>`;
    return html + `<div class="sel-task muted">To the team that hurts it most: ${beastBounty(state.beast.slain)} food and gold a player, and ${BOON_NAME}.`
      + `${hasHeroes(state.config) ? ` Each of its heroes at the lair gains ${heroBeastXp(state.beast.slain)} experience.` : ''}</div>`;
  }

  /** A camp guard's panel: how its camp stands, who has done what to it, and what clearing it pays. */
  private campNotes(c: number): string {
    const camp = this.s.state.camps[c];
    if (!camp) return '';
    const line = camp.hurt > 0 ? 'Roused: the guards fight whoever stands inside the ring of stones.'
      : 'Guards its den. It goes for nobody who has not gone for it.';
    let html = `<div class="sel-task">${esc(line)}</div><div class="sel-task">Guards left: ${campGuards(camp)} of ${CAMP_GUARDS}.</div>`;
    const shares = this.campShares(camp);
    if (shares) html += `<div class="sel-task">${shares}</div>`;
    return html + `<div class="sel-task muted">${esc(this.campPrize())}</div>`;
  }

  /** What a camp pays, in one line: the hoard, and in a match with heroes what its guards are worth to them. */
  private campPrize(): string {
    return hasHeroes(this.s.state.config) ? `${CAMP_PRIZE_LINE} ${CAMP_HERO_LINE}` : CAMP_PRIZE_LINE;
  }

  /** What each player has done to a camp's guards since it was last at rest, the most first: "You 62% · Ada 38%". */
  private campShares(camp: Camp): string {
    const s = this.s;
    const dmg = camp.dmg;
    let total = 0;
    for (const d of dmg) total += d;
    if (total <= 0) return '';
    const lead = campLeader(camp);
    const me = s.localPlayer;
    const teams = s.state.rt.teams;
    const who: number[] = [];
    for (let p = 0; p < dmg.length; p++) if (dmg[p] > 0 && s.state.players[p]) who.push(p);
    who.sort((a, b) => dmg[b] - dmg[a] || a - b);
    return who.map((p) => {
      const side = me < 0 ? '' : p === me ? ' ours' : teams[p] !== s.team ? ' theirs' : '';
      const name = p === me ? 'You' : s.state.players[p].name;
      return `<span class="beast-share${p === lead ? ' lead' : ''}${side}">${esc(name)} ${Math.round((dmg[p] / total) * 100)}%</span>`;
    }).join('<span class="muted"> · </span>');
  }

  /** What each team has done to the beast since it was last whole, the most first: "Your team 62% · Team 2 38%". */
  private beastShares(): string {
    const s = this.s;
    const dmg = s.state.beast.dmg;
    let total = 0;
    for (const d of dmg) total += d;
    if (total <= 0) return '';
    const lead = beastLeader(s.state);
    const teams: number[] = [];
    for (let t = 0; t < dmg.length; t++) if (dmg[t] > 0) teams.push(t);
    teams.sort((a, b) => dmg[b] - dmg[a] || a - b);
    return teams.map((t) => {
      const cls = `beast-share${t === lead ? ' lead' : ''}${s.localPlayer >= 0 ? (t === s.team ? ' ours' : ' theirs') : ''}`;
      return `<span class="${cls}">${esc(s.teamLabel(t))} ${Math.round((dmg[t] / total) * 100)}%</span>`;
    }).join('<span class="muted"> · </span>');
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

  /**
   * Who shelters in a building. Anybody who sees the building sees how many are inside, as the arrows tell
   * them anyway; its owner also sees who, and sends one out with a click.
   */
  private shelterHtml(b: Entity, mine: boolean): string {
    const room = shelterRoom(b);
    if (room <= 0) return '';
    const n = b.gar.length;
    if (n === 0) {
      return mine ? `<div class="sel-task muted">Shelter for ${room}: right-click it with villagers or foot soldiers, or sound the alarm</div>` : '';
    }
    let html = `<div class="sel-task">Sheltering ${n} of ${room}: ${n} more arrow${n === 1 ? '' : 's'} in every volley</div>`;
    if (mine) {
      const stats = this.s.state.rt.stats[b.owner];
      let items = '';
      for (const u of b.gar) {
        items += `<button type="button" class="q-item in" data-gb="${b.id}" data-gu="${u.id}" title="${esc(stats.types[u.type].name)} (click to send out)"><span class="ic ic-${u.type}"></span></button>`;
      }
      html += `<div class="q-items shelter">${items}</div>`;
    }
    return html;
  }

  /** Keepfall: what a keep of the local player musters, how far the next one is, and why it waits if it does. */
  private musterHtml(b: Entity): string {
    const u = musterOf(b);
    if (!u) return '<div class="sel-task muted">Choose a soldier to muster.</div>';
    const state = this.s.state;
    const total = musterTime(state, b.owner, u);
    const pace = musterPace(state, b.owner);
    const done = b.q[0].p;
    const pct = Math.round(Math.min(1, done / total) * 100);
    const name = state.rt.stats[b.owner].types[u].name;
    const left = b.stall ? 'Waiting for room' : `${Math.max(0, Math.ceil((total - done) / pace))}s`;
    let note = `One every ${Math.round(total / pace)}s`;
    if (pace > 1) note += ` · Waystones +${Math.round((pace - 1) * 100)}%`;
    if (b.stall) note = 'Your keeps are full: it waits until soldiers fall';
    else {
      // Full already: say so before the soldier is done, not only once it waits.
      const p = state.players[b.owner];
      if (p.pop + UNITS[u].pop > Math.min(p.popCap, state.config.popCap)) note = 'Your keeps are full: the next one will wait for room';
    }
    return `<div class="queue"><div class="q-head"><span>Mustering ${esc(name)}</span><span class="muted">${left}</span></div>`
      + `<div class="q-prog${b.stall ? ' stall' : ''}"><i style="width:${pct}%"></i></div></div>`
      + `<div class="sel-task${b.stall ? ' bad' : ' muted'}">${esc(note)}</div>`;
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
    } else if (e.type === 'cairn') {
      body = `<div class="sel-task">One of the ring round the lair of the ${esc(UNITS[BEAST].name)}.</div>`
        + '<div class="sel-task muted">The beast is fought from inside the ring, and never leaves it.</div>';
    } else if (e.type === 'den') {
      // A camp is public, like the beast: how it stands is said whatever the fog hides.
      const camp = state.camps.find((c) => Math.abs(c.x - e.x) < 0.6 && Math.abs(c.y - e.y) < 0.6);
      if (camp) {
        const n = campGuards(camp);
        if (n > 0) {
          body = `<div class="sel-task">Guarded by ${n} of ${CAMP_GUARDS} ${esc(UNITS[GUARD].name)}s.</div>`;
          const shares = this.campShares(camp);
          if (shares) body += `<div class="sel-task">${shares}</div>`;
          body += `<div class="sel-task muted">${esc(this.campPrize())}</div>`;
        } else {
          const by = camp.by >= 0 ? state.players[camp.by] : undefined;
          const name = by ? (camp.by === this.s.localPlayer ? 'you' : by.name) : '';
          body = `<div class="sel-task">${by ? `Cleared by ${esc(name)}.` : 'Cleared.'}</div>`
            + `<div class="sel-task">Its guards and its hoard are back at ${clock(Math.ceil(camp.due / TICK_RATE))}.</div>`;
        }
      }
      body += CAMP_RING_LINE;
    } else if (e.type === 'denstone') {
      body = `<div class="sel-task">One of the ring round a ${esc(UNITS[GUARD].name)} den.</div>${CAMP_RING_LINE}`;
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
          // (A building with a volley, the keep of Keepfall, shows how many arrows are in it.)
          const arrows = def.volley ?? 1;
          if (arrows > 1) stats += this.stat('bow', `${Math.round(st.atk)} ×${arrows}`, `Attack (pierce): a volley of ${arrows} arrows, each at another enemy`);
          else stats += this.stat('bow', `${Math.round(st.atk)}`, 'Attack (pierce)');
          stats += this.stat('range', `${Math.round(st.range * 10) / 10}`, 'Range');
        }
        stats += this.stat('shield', `${Math.round(st.armorM)}/${Math.round(st.armorP)}`, 'Armour: melee / pierce');
        if (def.pop > 0) stats += this.stat('pop', `+${def.pop}`, 'Housing provided');
        body += `<div class="sel-stats">${stats}</div>`;
        if (e.type === 'market') body += this.marketHtml();
        if (mine && def.muster && this.kf) body += this.musterHtml(e);
        else if (mine) {
          body += this.queueHtml(e);
          if (e.q.length === 0 && e.type === 'farm') {
            const w = e.wk ? state.rt.byId.get(e.wk) : undefined;
            body += `<div class="sel-task">${w && !w.dead ? 'Being worked: its food goes straight to your stockpile' : 'No farmer: right-click it with a villager'}</div>`;
          } else if (e.q.length === 0 && def.trains && e.rx >= 0) {
            body += '<div class="sel-task muted">Rally point set (right-click to move it)</div>';
          }
        }
        // The stance its soldiers step out with, when it is not the one soldiers have anyway.
        if (mine && e.stance !== STANCE_AGGRESSIVE && makesSoldiers(e.type)) {
          body += `<div class="sel-task">New soldiers: ${STANCE_NAMES[e.stance] ?? ''}</div>`;
        }
        body += this.shelterHtml(e, mine);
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
        // (A keep's queue always holds its one muster: no count to show.)
        const badge = e.k === K_BUILDING && e.q.length > 0 && !(this.kf && BUILDINGS[e.type].muster) ? `<b>${e.q.length}</b>` : '';
        html += `<button type="button" class="sel-tile${e.k === K_UNIT && UNITS[e.type].hero ? ' hero' : ''}" data-id="${e.id}" title="${esc(statsOf(state, e).name)}"><span class="ic ic-${e.type}"></span><i class="pip"><i class="${cls}" style="width:${Math.round(f * 10) * 10}%"></i></i>${badge}</button>`;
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
        html += `<button type="button" class="sel-tile group${UNITS[type]?.hero ? ' hero' : ''}" data-type="${type}" title="${esc(name)}"><span class="ic ic-${type}"></span><i class="pip"><i class="${cls}" style="width:${Math.round(f * 20) * 5}%"></i></i><b>${g.n}</b></button>`;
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
    const inside = t.closest<HTMLElement>('[data-gb]');
    if (inside) {
      s.sendOut([Number(inside.dataset.gb)], Number(inside.dataset.gu));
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

  // ---- market: prices and tribute ------------------------------------------

  /** What a lot of each traded resource sells and buys for now. One market serves the whole match, so anyone may read it. */
  private marketHtml(): string {
    const prices = this.s.state.market;
    let html = '';
    for (const r of [FOOD, WOOD, STONE]) {
      const sell = sellGain(prices[r]);
      const buy = buyCost(prices[r]);
      html += `<span class="stat" title="${MARKET_LOT} ${RES_NAMES[r].toLowerCase()}: sells for ${sell} gold, costs ${buy} gold">`
        + `<span class="glyph">${GLYPH[RES_KEYS[r]]}</span>${sell}<span class="muted">/</span>${buy}</span>`;
    }
    return `<div class="sel-stats market-prices"><span class="muted">Gold for ${MARKET_LOT}, sell / buy</span>${html}</div>`;
  }

  private tributeEl!: HTMLElement;
  private tributeSig = '';
  private tributeCells: { btn: HTMLElement; has: HTMLElement; pid: number; res: number }[] = [];

  /** The tribute panel: one row of send buttons per ally, opened from the Market's command card (session.menu 'tribute'). */
  private buildTribute(): void {
    this.tributeEl = el('div', 'tribute hud-panel');
    this.tributeEl.hidden = true;
    this.tributeEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const t = e.target as HTMLElement;
      const s = this.s;
      if (t.closest('.tribute-close')) {
        s.menu = '';
        this.update();
        return;
      }
      const btn = t.closest<HTMLElement>('[data-to]');
      const me = s.player;
      if (!btn || !me) return;
      const res = Number(btn.dataset.res);
      if (me.res[res] < TRIBUTE_STEP) {
        this.alert(`Not enough ${RES_NAMES[res].toLowerCase()}`, 'bad');
        s.audio.play('deny', 0.4);
        return;
      }
      s.send({ t: 'tribute', to: Number(btn.dataset.to), res, amount: TRIBUTE_STEP * (e.shiftKey ? TRIBUTE_SHIFT : 1) });
      s.audio.play('click', 0.3);
    });
    this.root.appendChild(this.tributeEl);
  }

  private updateTribute(): void {
    const s = this.s;
    const me = s.player;
    const open = s.menu === 'tribute' && !!me && this.card.some((b) => b.icon === 'tribute' && b.enabled);
    if (!open || !me) {
      // The Market is no longer selected, or the last ally has fallen.
      if (s.menu === 'tribute') s.menu = '';
      if (!this.tributeEl.hidden) {
        this.tributeEl.hidden = true;
        this.tooltip.style.bottom = '';
      }
      return;
    }
    const state = s.state;
    const teams = state.rt.teams;
    const allies = state.players.filter((p) => p.id !== me.id && teams[p.id] === teams[me.id] && !p.defeated);
    const sig = allies.map((p) => `${p.id}:${p.color}:${p.name}`).join('|');
    if (sig !== this.tributeSig) {
      this.tributeSig = sig;
      this.tributeCells = [];
      const kids: HTMLElement[] = [
        el('div', 'tribute-head', [el('span', null, 'Tribute'), el('button', 'tribute-close', '×', { type: 'button', title: 'Close (Esc)' })]),
        el('div', 'tribute-note', `Click sends ${TRIBUTE_STEP}, Shift-click ${TRIBUTE_STEP * TRIBUTE_SHIFT}. ${TRIBUTE_FEE_PCT}% is lost on the road. The small figure is what the ally holds.`),
      ];
      for (const p of allies) {
        const row = el('div', 'tribute-row');
        for (let r = 0; r < RES_KEYS.length; r++) {
          const has = el('small');
          const btn = el('button', 'tribute-btn', [this.glyph(RES_KEYS[r]), el('b', null, `+${TRIBUTE_STEP}`), has], {
            type: 'button', title: `Send ${RES_NAMES[r].toLowerCase()} to ${p.name}`,
          });
          btn.dataset.to = String(p.id);
          btn.dataset.res = String(r);
          this.tributeCells.push({ btn, has, pid: p.id, res: r });
          row.appendChild(btn);
        }
        const swatch = el('i', 'swatch');
        swatch.style.background = cssColor(PLAYER_COLORS[p.color]);
        kids.push(el('div', 'tribute-ally', [el('div', 'tribute-name', [swatch, p.name]), row]));
      }
      this.tributeEl.replaceChildren(...kids);
    }
    for (const c of this.tributeCells) {
      setText(c.has, String(Math.floor(state.players[c.pid].res[c.res])));
      setClass(c.btn, 'off', me.res[c.res] < TRIBUTE_STEP);
    }
    if (this.tributeEl.hidden) {
      this.tributeEl.hidden = false;
      // The command card's tooltip moves above this panel while it is open.
      this.tooltip.style.bottom = `${this.tributeEl.offsetHeight + 214}px`;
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
    // The button under the pointer, or else the one whose order is armed and waits for a click on the map.
    const b = (this.hoverSlot >= 0 ? this.card.find((x) => x.slot === this.hoverSlot) : undefined) ?? this.card.find((x) => x.armed);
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

  // ---- Concord countdown, time limit ---------------------------------------

  /** The Concord bar under the top bar and, late in a timed match, the time left beside the clock. */
  private updateVictory(): void {
    const s = this.s;
    const state = s.state;
    const running = state.winner === -1;
    // Time limit: the last ten minutes count down beside the clock.
    const left = running ? timeLeft(state) : -1;
    const showLeft = left >= 0 && left <= 10 * 60 * TICK_RATE;
    if (this.limitEl.hidden === showLeft) this.limitEl.hidden = !showLeft;
    if (showLeft) {
      setText(this.limitEl, `${clock(Math.ceil(left / TICK_RATE))} left`);
      setClass(this.limitEl, 'urgent', left <= 60 * TICK_RATE);
    }
    // Concord: which team holds most Waystones, and how long until that wins the match.
    const team = running && state.config.concord > 0 ? state.concord.team : -1;
    let html = '';
    let cls = 'concord-bar';
    if (team >= 0) {
      const teams = state.rt.teams;
      let held = 0;
      let total = 0;
      for (const e of state.ents) {
        if (e.type !== 'waystone') continue;
        total++;
        if (e.owner >= 0 && teams[e.owner] === team) held++;
      }
      const secs = Math.ceil(concordLeft(state) / TICK_RATE);
      if (s.localPlayer >= 0) cls += team === s.team ? ' ours' : ' theirs';
      if (secs <= 60) cls += ' urgent';
      for (const p of state.players) {
        if (p.team === team && !p.defeated) html += `<i class="swatch" style="background:${cssColor(PLAYER_COLORS[p.color])}"></i>`;
      }
      html += `<span class="concord-who">${esc(s.teamLabel(team))}</span><span>holds ${held} of ${total} Waystones</span>`
        + `<span class="muted">·</span><span>Concord in</span><b>${clock(secs)}</b>`;
    }
    const sig = `${cls}|${html}`;
    if (sig === this.concordSig) return;
    this.concordSig = sig;
    this.concordEl.hidden = team < 0;
    this.concordEl.className = cls;
    this.concordEl.innerHTML = html;
    setClass(this.root, 'concord-on', team >= 0);
  }

  // ---- the great beast -----------------------------------------------------

  /**
   * The beast's chip in the top bar (when it wakes, how it is, when it is back) and, under the top bar, the bar
   * of a fight with it (its health and what each team has done) or of the boon it left. Every player sees the same.
   */
  private updateBeast(): void {
    const s = this.s;
    const state = s.state;
    const phase = beastPhase(state);
    if (phase === BEAST_NONE) return;
    const b = state.beast;
    const name = UNITS[BEAST].name;
    const left = clock(Math.max(0, Math.ceil((b.due - state.tick) / TICK_RATE)));
    const at = clock(Math.ceil(b.due / TICK_RATE));
    const side = (team: number) => (s.localPlayer < 0 || team < 0 ? '' : team === s.team ? ' ours' : ' theirs');
    // What the beast that is there, or the one that comes next, has and pays: both are fixed, and both are said.
    const full = beastHealth(UNITS[BEAST].hp, b.size, b.slain);
    const pay = beastBounty(b.slain);
    const worth = `${pay} food and ${pay} gold a player${hasHeroes(state.config) ? `, and ${heroBeastXp(b.slain)} experience for each of its heroes at the lair` : ''}`;
    let chip = '';
    let tip = '';
    let cls = 'beast-chip';
    let bar = '';
    let barCls = 'beast-bar';
    if (phase === BEAST_ASLEEP) {
      chip = left;
      cls += ' asleep';
      tip = `The ${name} sleeps in its lair at the middle of the map and wakes at ${at}. Nothing can harm it before then. It has ${full} health, and the team that slays it is paid ${worth}.`;
    } else if (phase === BEAST_AWAKE) {
      chip = 'Awake';
      cls += ' awake';
      tip = `The ${name} is awake, with ${full} health. Send soldiers into its ring of stones to fight it. The team that hurts it most is paid ${worth}, and its soldiers mend out of battle until the beast returns.`;
    } else if (phase === BEAST_ROUSED) {
      const e = beastOf(state);
      const max = e ? maxHpOf(state, e) : 1;
      const hp = e ? Math.max(0, e.hp) : 0;
      const pct = Math.max(0, Math.min(100, Math.round((hp / max) * 100)));
      chip = `${pct}%`;
      cls += ' roused';
      tip = `The ${name} is wounded and fights whoever stands inside its ring. Left alone it mends, and the fight so far is forgotten.`;
      barCls += side(beastLeader(state));
      bar = `<span class="ic ic-${BEAST}"></span><span class="beast-name">${esc(name)}</span><span class="beast-hp"><i style="width:${pct}%"></i></span><b>${Math.ceil(hp)}</b>`
        + `<span class="muted">·</span>${this.beastShares()}`;
    } else if (phase === BEAST_GONE) {
      chip = left;
      cls += ` gone${side(b.boon)}`;
      tip = `The ${name} was slain. It is back in its lair at ${at} with ${full} health, and worth ${worth}`
        + (b.boon >= 0 ? `. Until then ${BOON_NAME} mends the soldiers of the team that slew it when they are out of battle.` : '.');
      if (b.boon >= 0) {
        barCls += side(b.boon);
        bar = `<span class="ic ic-${BEAST}"></span><span class="beast-name">${BOON_NAME}</span>`;
        for (const p of state.players) {
          if (p.team === b.boon && !p.defeated) bar += `<i class="swatch" style="background:${cssColor(PLAYER_COLORS[p.color])}"></i>`;
        }
        bar += `<span class="concord-who">${esc(s.teamLabel(b.boon))}</span><span>mends out of battle</span>`
          + `<span class="muted">·</span><span>the beast returns in</span><b>${left}</b>`;
      }
    }
    const sig = `${cls}|${chip}|${barCls}|${bar}`;
    if (sig === this.beastSig) return;
    this.beastSig = sig;
    this.beastChip.hidden = false;
    this.beastChip.className = cls;
    if (this.beastChip.title !== tip) this.beastChip.title = tip;
    setText(this.beastN, chip);
    this.beastEl.hidden = bar === '';
    this.beastEl.className = barCls;
    this.beastEl.innerHTML = bar;
    setClass(this.root, 'beast-on', bar !== '');
  }

  // ---- the guarded camp ----------------------------------------------------

  /**
   * The chip of the local player's own camp, the one beside their base: the guards it has left, or how long
   * until they are back. Not shown to someone watching, nor in a match without camps.
   */
  private updateCamp(): void {
    const s = this.s;
    const state = s.state;
    const me = s.localPlayer;
    const camp = me >= 0 && hasCamps(state.config) ? state.camps.find((c) => c.home === me) : undefined;
    if (!camp) {
      if (this.campSig !== '') {
        this.campSig = '';
        this.campChip.hidden = true;
      }
      return;
    }
    const name = UNITS[GUARD].name;
    const about = `${CAMP_GUARDS} ${name}s guard a hoard of ${CAMP_PRIZE} food and ${CAMP_PRIZE} gold in the den beside your base: they go for nobody who has not gone for them, and are fought only from inside their ring of stones. `
      + `The player whose soldiers hurt them most has the hoard, and the guards are back ${CAMP_RETURN / 60} minutes after the last one falls.`
      + (hasHeroes(state.config) ? ` ${CAMP_HERO_LINE}` : '');
    const n = campGuards(camp);
    let chip = '';
    let cls = 'beast-chip camp-chip';
    let tip = '';
    if (n > 0) {
      chip = String(n);
      if (camp.hurt > 0) {
        cls += ' roused';
        tip = `${about} Roused: the guards fight whoever stands inside the ring. This shows the guards left; click to look at the den.`;
      } else tip = `${about} This shows the guards left; click to look at the den.`;
    } else {
      chip = clock(Math.max(0, Math.ceil((camp.due - state.tick) / TICK_RATE)));
      cls += ' empty';
      tip = `${about} Cleared: this shows the time until the guards are back; click to look at the den.`;
    }
    const sig = `${cls}|${chip}`;
    if (sig === this.campSig) return;
    this.campSig = sig;
    this.campChip.hidden = false;
    this.campChip.className = cls;
    if (this.campChip.title !== tip) this.campChip.title = tip;
    setText(this.campN, chip);
  }

  /** The local player's hero in the top bar: level and health while it lives, the time until it is back once it has fallen. */
  private updateHero(): void {
    const s = this.s;
    const state = s.state;
    const me = s.localPlayer;
    const h = me >= 0 && !state.players[me].defeated ? state.players[me].hero : null;
    if (!h) {
      if (this.heroSig !== '') {
        this.heroSig = '';
        this.heroChip.hidden = true;
      }
      return;
    }
    const name = UNITS[h.cls].name;
    const e = heroOf(state, me);
    let cls = 'beast-chip hero-chip';
    let chip = '';
    let tip = '';
    let pct = 0;
    if (e) {
      pct = Math.max(0, Math.min(100, Math.round((e.hp / maxHpOf(state, e)) * 20) * 5));
      chip = `Lv ${h.level}`;
      // (Its last cry of "under attack" is a few seconds old at most while the blows keep coming.)
      if (e.hitT > 0 && state.tick - e.hitT < 6 * TICK_RATE) cls += ' roused';
      if (pct <= 35) cls += ' low';
      tip = `Your hero, the ${name}: level ${h.level}, ${h.xp} of ${heroNext(h.level)} experience to the next. `
        + 'Click here or press ` (the key left of 1) to select it, and again to look at it.';
    } else {
      const left = Math.ceil((h.due - state.tick) / TICK_RATE);
      chip = left > 0 ? clock(left) : '…';
      cls += ' empty';
      tip = `Your ${name} has fallen. ${left > 0 ? `It is back beside your Great Hall in ${clock(left)}` : 'It comes back as soon as you have a Great Hall'}, with the level it had.`;
    }
    const sig = `${cls}|${chip}|${pct}|${h.cls}`;
    if (sig === this.heroSig) return;
    this.heroSig = sig;
    this.heroChip.hidden = false;
    this.heroChip.className = cls;
    this.heroIc.className = `ic ic-${h.cls}`;
    this.heroHp.style.width = `${pct}%`;
    if (this.heroChip.title !== tip) this.heroChip.title = tip;
    setText(this.heroN, chip);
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
        el('p', 'muted', `${this.kf ? 'Your keeps fall' : 'Your settlement falls'} and you are out of the match. You can keep watching.`),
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
      // How it was won: by Concord, on score when the time ran out, or by conquest.
      const how = state.wonBy === WON_BY_CONCORD ? `by Concord, holding most Waystones for ${state.config.concord} minutes`
        : state.wonBy === WON_BY_TIME ? 'on score as the time runs out' : 'the match';
      sub = `${names.join(', ')} ${names.length > 1 ? 'win' : 'wins'} ${how}.`;
    } else if (state.winner === -2) sub = state.wonBy === WON_BY_TIME ? 'The time ran out with the best teams level on score.' : 'Nobody is left standing.';
    else if (res === 'lose') sub = s.resigned ? 'You resigned. Your team fights on without you.' : this.kf ? 'Your last keep has fallen.' : 'Your last building has fallen.';
    const holdings = countHoldings(state);
    const rows = state.players.map((p) => {
      const won = state.winner >= 0 && p.team === state.winner;
      // Keepfall gathers nothing: the column counts the soldiers each player's keeps mustered instead.
      const gathered = this.kf ? p.score.trained : Math.round(p.score.gathered.reduce((a, b) => a + b, 0));
      return `<tr class="${won ? 'won' : ''}${p.id === s.localPlayer ? ' me' : ''}"><td><i class="swatch" style="background:${cssColor(PLAYER_COLORS[p.color])}"></i>${esc(p.name)}</td>`
        + `<td>${p.team + 1}</td><td>${ROMAN[p.age]}</td><td>${p.score.kills}</td><td>${p.score.lost}</td><td>${p.score.razed}</td><td>${gathered}</td><td>${playerScore(state, p, holdings)}</td></tr>`;
    }).join('');
    const panel = el('div', `panel end-panel ${res}`);
    panel.innerHTML = `<h1 class="title end-title">${title}</h1><p class="muted end-sub">${esc(sub)} Game time ${clock(s.gameSeconds())}.</p>`
      + `<table class="score"><thead><tr><th>Player</th><th>Team</th><th>Age</th><th>Kills</th><th>Losses</th><th>Razed</th><th>${this.kf ? 'Mustered' : 'Gathered'}</th><th>Score</th></tr></thead><tbody>${rows}</tbody></table>`;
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
    this.fsOff();
    for (const t of this.timers) clearTimeout(t);
    this.style.remove();
    for (const style of this.colorStyles.values()) style.remove();
    this.colorStyles.clear();
    this.root.remove();
  }
}
