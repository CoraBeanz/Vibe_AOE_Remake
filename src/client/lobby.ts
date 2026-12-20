// Multiplayer menu and lobby (create / join a room, pick settings, start).
// CONTRACT with main.ts: showMultiplayer() renders into `root` (replacing
// its content) and calls hooks.onGame(driver) when a match starts, or
// hooks.onBack() when the player returns to the main menu.
//
// The connection (NetClient) lives in this module, not in a screen: it stays
// open while a match is on screen, so calling showMultiplayer() again after
// the match puts the player straight back into their room. While a room is
// open the page address carries ?room=CODE, so a refresh or a shared link
// leads to the same room.

import './lobby.css';
import {
  AI_NAMES, CONCORD_CHOICES, FACTIONS, FACTION_KEYS, MAP_TYPES, MODE_KEYS, MODES, PLAYER_COLOR_NAMES, PLAYER_COLORS,
  TIME_LIMIT_CHOICES,
} from '../sim';
import { factionCounts, HERO_KEYS, HEROES, UNITS } from '../sim';
import { CAMPS_HINT, heroCard, HEROES_HINT, modeIgnoresStartRes, musterHint, NO_BONUS_HINT, WILDS_HINT } from './menu';
import type { Driver } from '../net/driver';
import { NetClient, rememberedRoom } from '../net/netdriver';
import {
  cleanCode, cleanName, MAP_SIZES, MAX_CHAT, MAX_NAME, MAX_SEATS, MAX_TEAMS, POP_CAPS, RANDOM, ROOM_CODE_LEN,
  START_RES_NAMES,
} from '../net/protocol';
import type { ChatMsg, ClientMsg, RoomState, SeatState } from '../net/protocol';

export interface LobbyHooks {
  /** A match is starting: the caller creates a GameSession around this driver. */
  onGame(driver: Driver): void;
  /** The player backed out to the main menu. */
  onBack(): void;
}

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

interface View {
  dispose(): void;
}

/** The live connection, kept across screens (null when not in a room). */
let client: NetClient | null = null;
/** Whatever the lobby currently shows; null while a match or another screen owns the page. */
let view: View | null = null;
let room: RoomView | null = null;
let hooks: LobbyHooks | null = null;
let rootEl: HTMLElement | null = null;
/** Chat lines of the current room, so they are still there after a match. */
let chatLog: ChatMsg[] = [];

const NAME_KEY = 'hm.name';

function loadName(): string {
  try {
    return cleanName(localStorage.getItem(NAME_KEY) ?? '');
  } catch {
    return '';
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // storage blocked: the name is simply asked again next time
  }
}

function urlRoom(): string {
  try {
    return cleanCode(new URLSearchParams(location.search).get('room') ?? '');
  } catch {
    return '';
  }
}

/** Keep ?room=CODE in the address bar in step with the room we are in. */
function setUrlRoom(code: string): void {
  try {
    const u = new URL(location.href);
    if (code) u.searchParams.set('room', code);
    else u.searchParams.delete('room');
    if (u.href !== location.href) history.replaceState(null, '', u);
  } catch {
    // some embedded contexts forbid it; the link field still works
  }
}

function inviteLink(code: string): string {
  return `${location.origin}${location.pathname}?room=${code}`;
}

// ---------------------------------------------------------------------------
// Small DOM helpers (textContent everywhere: names and chat are untrusted)
// ---------------------------------------------------------------------------

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', `btn ${cls}`.trim(), label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function option(value: string, label: string): HTMLOptionElement {
  const o = h('option', undefined, label);
  o.value = value;
  return o;
}

function select(options: [string, string][], onChange: (value: string) => void): HTMLSelectElement {
  const s = h('select', 'input');
  for (const [v, l] of options) s.append(option(v, l));
  s.addEventListener('change', () => {
    onChange(s.value);
    s.blur(); // so the server's answer is allowed to update it
  });
  return s;
}

/** Show `value` unless the player is using the control right now. */
function setValue(e: HTMLSelectElement | HTMLInputElement, value: string): void {
  if (e.value !== value && document.activeElement !== e) e.value = value;
}

function setText(e: HTMLElement, text: string): void {
  if (e.textContent !== text) e.textContent = text;
}

function show(e: HTMLElement, on: boolean): void {
  const want = on ? '' : 'none';
  if (e.style.display !== want) e.style.display = want;
}

/** One line on how this match can end besides conquest, for the settings panel. */
function endingsText(concord: number, limit: number, mode: string): string {
  const parts: string[] = [];
  // Keepfall changes what conquest means; the line says so in place of the general hint (the full rules are the mode's tooltip and How to play).
  if (mode === 'keepfall') {
    parts.push('Keepfall: no economy. Everyone starts in a fort of four keeps that muster their faction\'s soldier by themselves, and the last team with a keep wins.');
    if (concord > 0) parts.push(`Or hold most Waystones for ${concord} minutes in a row.`);
    if (limit > 0) parts.push(`After ${limit} minutes the best score wins.`);
    return parts.join(' ');
  }
  if (concord > 0) parts.push(`A team that holds most Waystones for ${concord} minutes in a row wins.`);
  if (limit > 0) parts.push(`After ${limit} minutes the team with the best score wins.`);
  if (parts.length > 0) return parts.join(' ');
  return 'Won by conquest only. Concord lets a team win by holding most Waystones; a time limit ends the match on score.';
}

function cssColor(slot: number): string {
  return `#${PLAYER_COLORS[slot].toString(16).padStart(6, '0')}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    // Only exists on https and localhost; LAN play over plain http falls through.
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the old way
  }
  try {
    const ta = h('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Entry screen: name, create, join
// ---------------------------------------------------------------------------

function showEntry(code: string, error: string): void {
  const root = rootEl;
  if (!root) return;
  view?.dispose();
  room = null;
  root.innerHTML = '';
  const screen = h('div', 'screen lobby-entry');
  const panel = h('div', 'panel lobby-entry-panel');
  panel.append(h('h2', 'title', 'Multiplayer'));
  // Came back through the front page after closing the tab: offer the room this browser still has a seat in.
  const last = code ? '' : rememberedRoom();
  const lead = code
    ? `You have been invited to room ${code}. Pick a name and join.`
    : last
      ? `Your last room was ${last}. Join it again to return to your seat.`
      : 'One of you opens a room; everyone else joins with its code or its link. Up to eight players, with bots filling any gaps.';
  panel.append(h('p', 'muted lobby-lead', lead));
  const known = code || last;

  const nameField = h('label', 'field');
  nameField.append('Your name');
  const name = h('input');
  name.type = 'text';
  name.maxLength = MAX_NAME;
  name.autocomplete = 'off';
  name.spellcheck = false;
  name.placeholder = 'Name shown to other players';
  name.value = loadName();
  nameField.append(name);
  panel.append(nameField);

  const cards = h('div', 'lobby-cards');
  const host = h('div', 'lobby-card');
  host.append(h('h3', 'lobby-card-title', 'Host a game'));
  host.append(h('p', 'muted', 'Open a room, then send your friends the link.'));
  const create = button('Create room', known ? '' : 'primary', () => go(false));
  host.append(create);

  const join = h('div', 'lobby-card');
  join.append(h('h3', 'lobby-card-title', 'Join a game'));
  const codeField = h('label', 'field');
  codeField.append('Room code');
  const codeInput = h('input', 'lobby-code-input');
  codeInput.type = 'text';
  codeInput.maxLength = ROOM_CODE_LEN + 2;
  codeInput.autocomplete = 'off';
  codeInput.spellcheck = false;
  codeInput.placeholder = 'Five letters';
  codeInput.value = known;
  codeInput.addEventListener('input', () => {
    const v = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, ROOM_CODE_LEN);
    if (v !== codeInput.value) codeInput.value = v;
  });
  codeField.append(codeInput);
  join.append(codeField);
  const joinBtn = button('Join room', known ? 'primary' : '', () => go(true));
  join.append(joinBtn);
  cards.append(host, join);
  panel.append(cards);

  const status = h('div', 'lobby-status');
  if (error) {
    status.textContent = error;
    status.classList.add('bad');
  }
  panel.append(status);

  const foot = h('div', 'row lobby-entry-foot');
  const server = h('span', 'muted lobby-server', 'Checking the game server…');
  foot.append(button('Back', '', () => back()), h('span', 'grow'), server);
  panel.append(foot);
  screen.append(panel);
  root.append(screen);

  const fail = (msg: string, focus: HTMLElement): void => {
    status.textContent = msg;
    status.classList.add('bad');
    focus.focus();
  };

  function go(joining: boolean): void {
    const n = cleanName(name.value);
    if (!n) {
      fail('Enter a name first.', name);
      return;
    }
    let c = '';
    if (joining) {
      c = cleanCode(codeInput.value);
      if (!c) {
        fail('A room code is five letters, like the one in the link you were sent.', codeInput);
        return;
      }
    }
    saveName(n);
    connect(joining ? c : '', n);
  }

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    // Enter joins when there is a code to join; it never creates a room by accident.
    if (cleanCode(codeInput.value)) go(true);
    else codeInput.focus();
  };
  name.addEventListener('keydown', onKey);
  codeInput.addEventListener('keydown', onKey);
  (name.value ? (known ? joinBtn : codeInput) : name).focus();

  // Tell the player early when the server is not there (a static-only host, or the dev server is not running).
  let alive = true;
  fetch('/api/info', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((info: { rooms?: number; players?: number }) => {
      if (!alive) return;
      const rooms = typeof info.rooms === 'number' ? info.rooms : 0;
      server.textContent = rooms > 0 ? `Game server online, ${rooms} room${rooms === 1 ? '' : 's'} open` : 'Game server online';
      server.classList.add('good');
    })
    .catch(() => {
      if (!alive) return;
      server.textContent = 'The game server is not answering';
      server.classList.remove('muted');
      server.classList.add('bad');
    });

  view = {
    dispose(): void {
      alive = false;
    },
  };
}

function showConnecting(text: string): void {
  const root = rootEl;
  if (!root) return;
  view?.dispose();
  room = null;
  root.innerHTML = '';
  const screen = h('div', 'screen');
  const panel = h('div', 'panel lobby-connecting');
  const label = h('p', 'lobby-connecting-text', text);
  panel.append(h('h2', 'title', 'Multiplayer'), label);
  panel.append(
    button('Cancel', '', () => {
      dropClient();
      setUrlRoom('');
      showEntry('', '');
    }),
  );
  screen.append(panel);
  root.append(screen);
  view = { dispose(): void {} };
}

// ---------------------------------------------------------------------------
// Connection wiring
// ---------------------------------------------------------------------------

function dropClient(): void {
  const c = client;
  client = null;
  if (c) {
    c.onRoom = c.onChat = c.onNotice = c.onState = c.onGame = undefined;
    c.close();
  }
}

function back(): void {
  view?.dispose();
  view = null;
  room = null;
  const hk = hooks;
  hooks = null;
  rootEl = null;
  hk?.onBack();
}

/** Open a connection and create a room (code '') or join one. */
function connect(code: string, name: string): void {
  dropClient();
  chatLog = [];
  let c: NetClient;
  try {
    c = new NetClient();
  } catch {
    showEntry(code, 'This browser cannot open a connection to the game server.');
    return;
  }
  client = c;
  c.onRoom = (r) => {
    if (client !== c) return;
    setUrlRoom(r.code);
    if (!rootEl) return; // a match is on screen
    if (room) room.render();
    else showRoom();
  };
  c.onChat = (m) => {
    if (client !== c) return;
    chatLog.push(m);
    if (chatLog.length > 200) chatLog.splice(0, chatLog.length - 200);
    room?.addChat(m);
  };
  c.onNotice = (_code, msg) => {
    if (client === c) room?.toast(msg);
  };
  c.onState = (s) => {
    if (client !== c) return;
    if (s === 'closed') {
      // Refused, removed, or the connection is gone for good.
      // While a match is on screen its status line reports this; the dead
      // client is kept so the next showMultiplayer() can say what happened.
      if (!rootEl) return;
      const msg = c.error;
      const keepCode = c.errorCode === 'full' || c.errorCode === 'failed' ? code || (c.room ? c.room.code : '') : '';
      client = null;
      setUrlRoom('');
      showEntry(keepCode, msg || 'The connection to the room was closed.');
      return;
    }
    room?.render();
  };
  c.onGame = (driver) => {
    if (client !== c) return;
    const hk = hooks;
    if (!hk || !rootEl) {
      // Nobody is looking at the lobby (the page is elsewhere): do not start a screen behind their back.
      driver.dispose();
      return;
    }
    view?.dispose();
    view = null;
    room = null;
    rootEl = null; // the match owns the page until showMultiplayer() is called again
    hk.onGame(driver);
  };
  if (code) c.join(code, name);
  else c.create(name);
  showConnecting(code ? `Joining room ${code}…` : 'Opening a room…');
}

// ---------------------------------------------------------------------------
// Room screen
// ---------------------------------------------------------------------------

interface SeatRow {
  row: HTMLElement;
  swatch: HTMLButtonElement;
  name: HTMLElement;
  tags: HTMLElement;
  team: HTMLSelectElement;
  /** The cell that holds the faction and, in a match with heroes, the class of the seat's hero. */
  pick: HTMLElement;
  faction: HTMLSelectElement;
  hero: HTMLSelectElement;
  level: HTMLSelectElement;
  state: HTMLElement;
  actions: HTMLElement;
  /** What the action buttons were built for, to avoid rebuilding them every update. */
  actionKey: string;
}

/** Why the match cannot start yet ('' when it can). Mirrors the server's own check. */
function startBlocker(r: RoomState): string {
  const occ = r.seats.filter((s) => s.kind === 'human' || s.kind === 'bot');
  if (occ.length < 2) return 'Add at least one more player or bot.';
  if (new Set(occ.map((s) => s.team)).size < 2) return 'Put the players on at least two teams.';
  for (const s of occ) {
    if (s.kind !== 'human' || s.id === r.host) continue;
    if (!s.conn) return `${s.name} is disconnected.`;
    if (!s.ready) return `Waiting for ${s.name} to be ready.`;
  }
  return '';
}

class RoomView implements View {
  private readonly c: NetClient;
  private readonly el: HTMLElement;
  private readonly rows: SeatRow[] = [];
  private readonly banner: HTMLElement;
  private readonly bannerText: HTMLElement;
  private readonly bannerBtn: HTMLButtonElement;
  private readonly link: HTMLElement;
  private readonly hostTools: HTMLElement;
  private readonly matchup: HTMLElement;
  private readonly seatsEl: HTMLElement;
  private readonly heroHead: HTMLElement;
  private readonly factionCard: HTMLElement;
  private factionShown = '';
  private readonly heroCard: HTMLElement;
  private heroShown = '';
  private readonly fillLevel: HTMLSelectElement;
  private readonly map: HTMLSelectElement;
  private readonly mapDesc: HTMLElement;
  private readonly mapSize: HTMLSelectElement;
  private readonly mode: HTMLSelectElement;
  private readonly modeField: HTMLElement;
  private readonly revealField: HTMLElement;
  private readonly startRes: HTMLSelectElement;
  private readonly startResField: HTMLElement;
  private readonly popCap: HTMLSelectElement;
  private readonly concord: HTMLSelectElement;
  private readonly timeLimit: HTMLSelectElement;
  private readonly endings: HTMLElement;
  private readonly reveal: HTMLInputElement;
  private readonly wilds: HTMLInputElement;
  private readonly wildsField: HTMLElement;
  private readonly camps: HTMLInputElement;
  private readonly campsField: HTMLElement;
  private readonly heroes: HTMLInputElement;
  private readonly heroesField: HTMLElement;
  private readonly seed: HTMLInputElement;
  private readonly settingsNote: HTMLElement;
  private readonly specs: HTMLElement;
  private readonly watchBtn: HTMLButtonElement;
  private readonly chatList: HTMLElement;
  private readonly chatInput: HTMLInputElement;
  private readonly hint: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly readyBtn: HTMLButtonElement;
  private readonly startBtn: HTMLButtonElement;
  private palette: HTMLElement | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private starting = 0;
  private readonly onDocDown = (ev: MouseEvent): void => {
    if (this.palette && !this.palette.contains(ev.target as Node)) this.closePalette();
  };

  constructor(root: HTMLElement, c: NetClient) {
    this.c = c;
    const send = (m: ClientMsg): void => {
      c.send(m);
    };
    root.innerHTML = '';
    const screen = h('div', 'screen lobby-room');
    this.el = screen;

    // Header: room code, invite link, leave.
    const head = h('div', 'lobby-head');
    const title = h('div', 'lobby-room-title');
    title.append(h('span', 'muted', 'Room'), h('span', 'lobby-code', c.room ? c.room.code : ''));
    const invite = h('div', 'lobby-invite');
    const linkBox = h('input', 'input lobby-link');
    linkBox.type = 'text';
    linkBox.readOnly = true;
    linkBox.value = c.room ? inviteLink(c.room.code) : '';
    linkBox.addEventListener('focus', () => linkBox.select());
    const copy = button('Copy invite link', 'small', () => {
      void copyText(linkBox.value).then((ok) => {
        copy.textContent = ok ? 'Copied' : 'Select the link and copy it';
        if (!ok) linkBox.focus();
        setTimeout(() => {
          copy.textContent = 'Copy invite link';
        }, 2200);
      });
    });
    invite.append(linkBox, copy);
    this.link = h('span', 'lobby-linkstate');
    head.append(
      title,
      invite,
      h('span', 'grow'),
      this.link,
      button('Leave room', 'small', () => {
        dropClientAndLeave();
        setUrlRoom('');
        showEntry('', '');
      }),
    );
    screen.append(head);

    // Banner shown while a match is running in this room.
    this.banner = h('div', 'lobby-banner');
    this.bannerText = h('span', 'grow');
    this.bannerBtn = button('', 'primary small', () => {
      this.bannerBtn.disabled = true;
      c.enterGame();
      setTimeout(() => {
        this.bannerBtn.disabled = false;
      }, 3000);
    });
    this.banner.append(this.bannerText, this.bannerBtn);
    screen.append(this.banner);

    const body = h('div', 'lobby-body');

    // Seats.
    const left = h('div', 'panel lobby-seats');
    this.seatsEl = left;
    const seatHead = h('div', 'lobby-seat lobby-seat-head');
    // The faction's cell also holds the class of the seat's hero, in a match with heroes.
    this.heroHead = h('span', 'muted', 'Hero');
    const pickHead = h('div', 'lobby-pick');
    pickHead.append(h('span', 'muted', 'Faction'), this.heroHead);
    seatHead.append(h('span', 'muted', ''), h('span', 'muted', 'Player'), h('span', 'muted', 'Team'), pickHead, h('span', 'muted', ''));
    this.matchup = h('span', 'lobby-matchup');
    seatHead.append(this.matchup);
    left.append(seatHead);
    const teamOptions: [string, string][] = [];
    for (let t = 1; t <= MAX_TEAMS; t++) teamOptions.push([String(t), `Team ${t}`]);
    const factionOptions: [string, string][] = [[RANDOM, 'Random faction']];
    for (const k of FACTION_KEYS) factionOptions.push([k, FACTIONS[k].name]);
    const levelOptions: [string, string][] = [];
    for (let l = 1; l < AI_NAMES.length; l++) levelOptions.push([String(l), `${AI_NAMES[l]} bot`]);
    const heroOptions: [string, string][] = HERO_KEYS.map((k) => [k, `${UNITS[k].name} (${HEROES[k].role.toLowerCase()})`]);
    for (let i = 0; i < MAX_SEATS; i++) {
      const row = h('div', 'lobby-seat');
      const swatch = h('button', 'lobby-swatch');
      swatch.type = 'button';
      swatch.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.openPalette(i, swatch);
      });
      const who = h('div', 'lobby-who');
      const name = h('span', 'lobby-name');
      const tags = h('span', 'lobby-tags');
      who.append(name, tags);
      const team = select(teamOptions, (v) => send({ t: 'set', seat: i, k: 'team', v: Number(v) }));
      const faction = select(factionOptions, (v) => send({ t: 'set', seat: i, k: 'faction', v }));
      const hero = select(heroOptions, (v) => send({ t: 'set', seat: i, k: 'hero', v }));
      hero.classList.add('lobby-hero-pick');
      const pick = h('div', 'lobby-pick');
      pick.append(faction, hero);
      const cell = h('div', 'lobby-cell');
      const level = select(levelOptions, (v) => send({ t: 'set', seat: i, k: 'level', v: Number(v) }));
      const state = h('span', 'lobby-ready');
      cell.append(level, state);
      const actions = h('div', 'lobby-actions');
      row.append(swatch, who, team, pick, cell, actions);
      left.append(row);
      this.rows.push({ row, swatch, name, tags, team, pick, faction, hero, level, state, actions, actionKey: '' });
    }
    this.hostTools = h('div', 'lobby-tools');
    this.fillLevel = h('select', 'input');
    for (const [v, l] of levelOptions) this.fillLevel.append(option(v, l.replace(' bot', '')));
    this.fillLevel.value = '2';
    this.hostTools.append(
      h('span', 'muted', 'Empty seats:'),
      this.fillLevel,
      button('Fill with bots', 'small', () => send({ t: 'fill', level: Number(this.fillLevel.value) })),
      button('Remove bots', 'small', () => send({ t: 'fill', level: 0 })),
      h('span', 'grow'),
      button('Shuffle teams', 'small', () => send({ t: 'shuffle' })),
    );
    left.append(this.hostTools);
    // What my faction is good at and, in a match with heroes, what my hero is: side by side under the seats.
    this.factionCard = h('div', 'lobby-faction');
    this.heroCard = h('div', 'lobby-faction lobby-hero');
    show(this.heroCard, false);
    const cards = h('div', 'lobby-mine-cards');
    cards.append(this.factionCard, this.heroCard);
    left.append(h('span', 'grow'), cards);
    body.append(left);

    // Right column: settings, spectators, chat.
    const right = h('div', 'lobby-side');
    const settings = h('div', 'panel lobby-settings');
    // The mode sits in the heading, apart from the grid, so a standard room keeps its layout.
    const settingsHead = h('div', 'lobby-settings-head');
    settingsHead.append(h('h3', 'lobby-h', 'Match settings'), h('span', 'grow'));
    settings.append(settingsHead);
    const grid = h('div', 'lobby-grid');
    const field = (label: string, control: HTMLElement): HTMLElement => {
      const f = h('label', 'field');
      f.append(label, control);
      return f;
    };
    const mapOptions: [string, string][] = [];
    for (const k of Object.keys(MAP_TYPES)) mapOptions.push([k, MAP_TYPES[k].name]);
    mapOptions.push([RANDOM, 'Random map']);
    this.map = select(mapOptions, (v) => send({ t: 'cfg', k: 'map', v }));
    this.mapSize = select(
      MAP_SIZES.map((n) => [String(n), n === 0 ? 'Automatic' : `${n} x ${n}`] as [string, string]),
      (v) => send({ t: 'cfg', k: 'mapSize', v: Number(v) }),
    );
    this.mode = select(MODE_KEYS.map((k) => [k, MODES[k].name] as [string, string]), (v) => send({ t: 'cfg', k: 'mode', v }));
    this.mode.classList.add('lobby-mode');
    this.modeField = h('label', 'lobby-mode-field');
    this.modeField.append('Mode', this.mode);
    // Heroes change what a match is as a mode does, so the choice sits beside the mode (and is off unless asked for).
    this.heroes = h('input');
    this.heroes.type = 'checkbox';
    this.heroes.addEventListener('change', () => send({ t: 'cfg', k: 'heroes', v: this.heroes.checked }));
    this.heroesField = h('label', 'lobby-check lobby-heroes');
    this.heroesField.append(this.heroes, 'Heroes');
    this.heroesField.title = HEROES_HINT;
    settingsHead.append(this.heroesField, this.modeField);
    this.startRes = select(
      START_RES_NAMES.map((n, i) => [String(i), n] as [string, string]),
      (v) => send({ t: 'cfg', k: 'startRes', v: Number(v) }),
    );
    this.popCap = select(
      POP_CAPS.map((n) => [String(n), String(n)] as [string, string]),
      (v) => send({ t: 'cfg', k: 'popCap', v: Number(v) }),
    );
    this.concord = select(
      CONCORD_CHOICES.map((n) => [String(n), n === 0 ? 'Off' : `${n} minutes`] as [string, string]),
      (v) => send({ t: 'cfg', k: 'concord', v: Number(v) }),
    );
    this.timeLimit = select(
      TIME_LIMIT_CHOICES.map((n) => [String(n), n === 0 ? 'None' : `${n} minutes`] as [string, string]),
      (v) => send({ t: 'cfg', k: 'timeLimit', v: Number(v) }),
    );
    this.seed = h('input');
    this.seed.type = 'text';
    this.seed.inputMode = 'numeric';
    this.seed.maxLength = 10;
    this.seed.placeholder = 'Random';
    const sendSeed = (): void => {
      const digits = this.seed.value.replace(/\D/g, '');
      const n = digits ? Math.min(0x7fffffff, Number(digits)) : 0;
      this.seed.value = n ? String(n) : '';
      if (c.room && c.room.cfg.seed !== n) send({ t: 'cfg', k: 'seed', v: n });
    };
    this.seed.addEventListener('change', sendSeed);
    this.seed.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') this.seed.blur();
    });
    this.reveal = h('input');
    this.reveal.type = 'checkbox';
    this.reveal.addEventListener('change', () => send({ t: 'cfg', k: 'reveal', v: this.reveal.checked }));
    const revealLabel = h('label', 'lobby-check');
    revealLabel.append(this.reveal, 'Reveal the whole map');
    // The wilds (the great beast and the guarded camps) share the cell of the other check box: the panel has no
    // row to spare for them.
    this.wilds = h('input');
    this.wilds.type = 'checkbox';
    this.wilds.addEventListener('change', () => send({ t: 'cfg', k: 'wilds', v: this.wilds.checked }));
    this.wildsField = h('label', 'lobby-check');
    this.wildsField.append(this.wilds, 'The great beast');
    this.wildsField.title = WILDS_HINT;
    this.camps = h('input');
    this.camps.type = 'checkbox';
    this.camps.addEventListener('change', () => send({ t: 'cfg', k: 'camps', v: this.camps.checked }));
    this.campsField = h('label', 'lobby-check');
    this.campsField.append(this.camps, 'Guarded camps');
    this.campsField.title = CAMPS_HINT;
    const revealField = h('div', 'lobby-checks');
    revealField.append(revealLabel, this.wildsField, this.campsField);
    this.revealField = revealField;
    this.startResField = field('Starting resources', this.startRes);
    grid.append(
      field('Map', this.map),
      field('Map size', this.mapSize),
      this.startResField,
      field('Population limit', this.popCap),
      field('Map seed', this.seed),
      revealField,
      field('Concord victory', this.concord),
      field('Time limit', this.timeLimit),
    );
    this.mapDesc = h('p', 'muted lobby-mapdesc');
    this.endings = h('p', 'muted lobby-endings');
    this.settingsNote = h('p', 'muted lobby-note', 'Only the host can change these.');
    settings.append(grid, this.mapDesc, this.endings, this.settingsNote);
    right.append(settings);

    const chat = h('div', 'panel lobby-chat');
    const chatHead = h('div', 'row');
    this.specs = h('span', 'muted grow lobby-specs');
    this.watchBtn = button('', 'small', () => {
      const mine = c.seat();
      if (mine) send({ t: 'sit', seat: -1 });
    });
    chatHead.append(h('h3', 'lobby-h', 'Chat'), this.specs, this.watchBtn);
    this.chatList = h('div', 'lobby-chatlist');
    this.chatInput = h('input', 'input');
    this.chatInput.type = 'text';
    this.chatInput.maxLength = MAX_CHAT;
    this.chatInput.placeholder = 'Say something, then press Enter';
    this.chatInput.autocomplete = 'off';
    this.chatInput.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key !== 'Enter') return;
      const text = this.chatInput.value.trim();
      if (!text) return;
      if (c.send({ t: 'chat', text })) this.chatInput.value = '';
    });
    chat.append(chatHead, this.chatList, this.chatInput);
    right.append(chat);
    body.append(right);
    screen.append(body);

    // Footer: what is holding things up, and the ready / start button.
    const foot = h('div', 'lobby-foot');
    this.toastEl = h('span', 'lobby-toast');
    this.hint = h('span', 'muted lobby-hint');
    this.readyBtn = button('Ready', 'primary big', () => {
      const mine = c.seat();
      if (mine) send({ t: 'ready', on: !mine.ready });
    });
    this.startBtn = button('Start match', 'primary big', () => {
      send({ t: 'start' });
      this.starting = Date.now();
      this.render();
      setTimeout(() => this.render(), 2600);
    });
    foot.append(this.toastEl, this.hint, h('span', 'grow'), this.readyBtn, this.startBtn);
    screen.append(foot);
    root.append(screen);

    document.addEventListener('mousedown', this.onDocDown);
    for (const m of chatLog) this.addChat(m);
    this.render();
  }

  dispose(): void {
    document.removeEventListener('mousedown', this.onDocDown);
    this.closePalette();
    if (this.toastTimer) clearTimeout(this.toastTimer);
  }

  /** Bring every control in line with the room state. Cheap enough to call on every update. */
  render(): void {
    const c = this.c;
    const r = c.room;
    if (!r) return;
    const me = c.me;
    const host = r.host === me;
    const lobby = r.phase === 'lobby';
    const mine = c.seat();
    const online = c.state === 'open';

    setText(this.link, online ? '' : 'Connection lost. Reconnecting…');
    show(this.link, !online);

    show(this.banner, !lobby);
    if (!lobby) {
      setText(this.bannerText, mine ? 'A match is being played in this room, and your seat in it is waiting.' : 'A match is being played in this room.');
      setText(this.bannerBtn, mine ? 'Return to the match' : 'Watch the match');
    }

    // Heroes: every occupied seat shows the class of its hero, and mine is described under the seats.
    const withHeroes = r.cfg.heroes && r.cfg.mode !== 'keepfall';
    this.seatsEl.classList.toggle('with-heroes', withHeroes);
    this.seatsEl.parentElement?.classList.toggle('with-heroes', withHeroes);
    show(this.heroHead, withHeroes);
    r.seats.forEach((s, i) => this.renderSeat(this.rows[i], s, i, { me, host, lobby, isSpectator: !mine, withHeroes }));

    show(this.hostTools, host && lobby);

    // "4 v 4": how the occupied seats split into teams.
    const sizes = new Map<number, number>();
    for (const s of r.seats) if (s.kind === 'human' || s.kind === 'bot') sizes.set(s.team, (sizes.get(s.team) ?? 0) + 1);
    setText(this.matchup, [...sizes.keys()].sort((x, y) => x - y).map((t) => sizes.get(t)).join(' v '));
    this.renderFaction(mine ? mine.faction : '', factionCounts(r.cfg.mode));
    this.renderHero(mine && withHeroes ? mine.hero : '');

    const cfg = r.cfg;
    setValue(this.mode, cfg.mode);
    // Keepfall starts everyone with nothing, so the starting resources mean nothing there.
    // What the mode means is in its tooltip: the panel has no height to spare for it.
    const modeTip = MODES[cfg.mode] ? MODES[cfg.mode].desc : '';
    if (this.modeField.title !== modeTip) this.modeField.title = modeTip;
    const noRes = modeIgnoresStartRes(cfg.mode);
    show(this.startResField, !noRes);
    // Without the starting resources the check box moves to the end, so the two columns stay paired as before.
    const order = noRes ? '1' : '';
    if (this.revealField.style.order !== order) this.revealField.style.order = order;
    setValue(this.map, cfg.map);
    setValue(this.mapSize, String(cfg.mapSize));
    setValue(this.startRes, String(cfg.startRes));
    setValue(this.popCap, String(cfg.popCap));
    setValue(this.concord, String(cfg.concord));
    setValue(this.timeLimit, String(cfg.timeLimit));
    setText(this.endings, endingsText(cfg.concord, cfg.timeLimit, cfg.mode));
    setValue(this.seed, cfg.seed ? String(cfg.seed) : '');
    if (this.reveal.checked !== cfg.reveal) this.reveal.checked = cfg.reveal;
    if (this.wilds.checked !== cfg.wilds) this.wilds.checked = cfg.wilds;
    if (this.camps.checked !== cfg.camps) this.camps.checked = cfg.camps;
    if (this.heroes.checked !== cfg.heroes) this.heroes.checked = cfg.heroes;
    // Keepfall has no wilds and no heroes, so the choices are not shown there.
    show(this.wildsField, cfg.mode !== 'keepfall');
    show(this.campsField, cfg.mode !== 'keepfall');
    show(this.heroesField, cfg.mode !== 'keepfall');
    const canEdit = host && lobby && online;
    for (const e of [this.mode, this.map, this.mapSize, this.startRes, this.popCap, this.seed, this.reveal, this.wilds, this.camps, this.heroes, this.concord, this.timeLimit]) {
      e.disabled = !canEdit;
    }
    setText(
      this.mapDesc,
      cfg.map === RANDOM
        ? 'A map is drawn at random when the match starts.'
        : MAP_TYPES[cfg.map] ? MAP_TYPES[cfg.map].desc : '',
    );
    show(this.settingsNote, !host);

    setText(
      this.specs,
      r.specs.length > 0 ? `Watching: ${r.specs.map((s) => s.name).join(', ')}` : '',
    );
    show(this.watchBtn, lobby && mine !== null);
    setText(this.watchBtn, 'Just watch');

    // Footer.
    const blocker = startBlocker(r);
    const startingNow = Date.now() - this.starting < 2500;
    show(this.readyBtn, lobby && !host && mine !== null);
    show(this.startBtn, lobby && host);
    if (mine) {
      setText(this.readyBtn, mine.ready ? 'Not ready' : 'Ready');
      this.readyBtn.classList.toggle('primary', !mine.ready);
    }
    this.readyBtn.disabled = !online;
    this.startBtn.disabled = !online || blocker !== '' || startingNow;
    setText(this.startBtn, startingNow ? 'Starting…' : 'Start match');
    let hint = '';
    if (!lobby) hint = '';
    else if (host) hint = blocker || 'Everyone is ready.';
    else if (!mine) hint = 'You are watching. Take an open seat to play.';
    else if (!mine.ready) hint = withHeroes ? 'Choose your team, faction and hero, then press Ready.' : 'Choose your team and faction, then press Ready.';
    else hint = blocker ? (blocker.startsWith('Waiting') ? blocker : 'Waiting for the host to start.') : 'Waiting for the host to start.';
    setText(this.hint, hint);
  }

  private renderSeat(
    row: SeatRow,
    s: SeatState,
    i: number,
    ctx: { me: number; host: boolean; lobby: boolean; isSpectator: boolean; withHeroes: boolean },
  ): void {
    const { me, host, lobby } = ctx;
    const occupied = s.kind === 'human' || s.kind === 'bot';
    const mine = s.kind === 'human' && s.id === me;
    const canEdit = lobby && (mine || host);
    const r = this.c.room as RoomState;

    row.row.className = `lobby-seat lobby-${s.kind}${mine ? ' lobby-mine' : ''}`;
    row.row.style.setProperty('--seat-color', cssColor(s.color));
    row.swatch.disabled = !(canEdit && occupied);
    row.swatch.title = canEdit && occupied ? `${PLAYER_COLOR_NAMES[s.color]} (click to change)` : PLAYER_COLOR_NAMES[s.color];

    let name = s.name;
    if (s.kind === 'open') name = 'Open seat';
    else if (s.kind === 'closed') name = 'Closed';
    setText(row.name, name);
    const tags: string[] = [];
    if (mine) tags.push('you');
    if (s.kind === 'human' && s.id === r.host) tags.push('host');
    if (s.kind === 'human' && !s.conn) tags.push('disconnected');
    setText(row.tags, tags.join(' · '));

    setValue(row.team, String(s.team));
    row.team.disabled = !(canEdit || (host && lobby));
    show(row.team, s.kind !== 'closed');
    setValue(row.faction, s.faction);
    row.faction.disabled = !canEdit;
    show(row.pick, occupied);
    setValue(row.hero, s.hero);
    row.hero.disabled = !canEdit;
    show(row.hero, ctx.withHeroes);
    if (ctx.withHeroes) {
      const c = heroCard(s.hero);
      const tip = c ? `${c.name}, ${c.role.toLowerCase()}. ${c.desc} ${c.skills.join(' ')}` : '';
      if (row.hero.title !== tip) row.hero.title = tip;
    }

    show(row.level, s.kind === 'bot');
    if (s.kind === 'bot') {
      setValue(row.level, String(s.level));
      row.level.disabled = !(host && lobby);
    }
    show(row.state, s.kind === 'human');
    if (s.kind === 'human') {
      const isHost = s.id === r.host;
      // During a match "ready" means nothing: say where the player is instead.
      const label = !lobby ? (s.conn ? 'In the match' : 'Away') : isHost ? 'Host' : s.ready ? 'Ready' : 'Not ready';
      setText(row.state, label);
      row.state.className = `lobby-ready ${(lobby ? isHost || s.ready : s.conn) ? 'on' : 'off'}`;
    }

    // Action buttons depend only on these facts; rebuild them when one changes.
    const key = `${s.kind}|${mine}|${host}|${lobby}|${ctx.isSpectator}|${s.id}`;
    if (key === row.actionKey) return;
    row.actionKey = key;
    row.actions.textContent = '';
    if (!lobby) return;
    const send = (m: ClientMsg): void => {
      this.c.send(m);
    };
    if (s.kind === 'open') {
      if (!mine) row.actions.append(button(ctx.isSpectator ? 'Sit here' : 'Move here', 'small', () => send({ t: 'sit', seat: i })));
      if (host) {
        row.actions.append(
          button('Add bot', 'small', () => send({ t: 'seat', seat: i, kind: 'bot' })),
          button('Close', 'small', () => send({ t: 'seat', seat: i, kind: 'closed' })),
        );
      }
    } else if (s.kind === 'closed') {
      if (host) row.actions.append(button('Open', 'small', () => send({ t: 'seat', seat: i, kind: 'open' })));
    } else if (s.kind === 'bot') {
      if (host) row.actions.append(button('Remove', 'small', () => send({ t: 'seat', seat: i, kind: 'open' })));
    } else if (host && !mine) {
      const id = s.id;
      row.actions.append(button('Remove', 'small danger', () => send({ t: 'kick', id })));
    }
  }

  /** What my chosen faction is good at, under the seat list; in a mode where the bonuses do not count, that instead of them. */
  private renderFaction(key: string, counts: boolean): void {
    const shown = key && !counts ? `${key} without` : key;
    if (shown === this.factionShown) return;
    this.factionShown = shown;
    const card = this.factionCard;
    card.textContent = '';
    show(card, key !== '');
    if (!key) return;
    const f = FACTIONS[key];
    if (!f) {
      card.append(h('div', 'lobby-faction-name', 'Random faction'));
      card.append(h('p', 'muted', counts
        ? 'One of the factions is drawn for you when the match starts. Pick one in your row to see what it is good at.'
        : 'One of the factions is drawn for you when the match starts.'));
      if (!counts) card.append(h('p', 'lobby-faction-none', NO_BONUS_HINT));
      return;
    }
    const head = h('div', 'lobby-faction-head');
    head.append(h('span', 'lobby-faction-name', f.name), h('span', 'muted lobby-faction-motto', f.motto));
    card.append(head, h('p', 'muted', f.desc));
    if (!counts) {
      card.append(h('p', 'lobby-faction-none', musterHint(f.key)));
      return;
    }
    const list = h('ul', 'lobby-perks');
    for (const perk of f.perks) list.append(h('li', undefined, perk));
    card.append(list);
  }

  /** What my hero is and what it learns, beside the faction's card (nothing in a match without heroes). */
  private renderHero(key: string): void {
    if (key === this.heroShown) return;
    this.heroShown = key;
    const card = this.heroCard;
    card.textContent = '';
    const c = key ? heroCard(key) : null;
    show(card, c !== null);
    if (!c) return;
    const head = h('div', 'lobby-faction-head');
    head.append(h('span', 'lobby-faction-name', `Your hero: ${c.name}`), h('span', 'muted lobby-faction-motto', c.role));
    card.append(head, h('p', 'muted', c.desc));
    const list = h('ul', 'lobby-perks');
    for (const skill of c.skills) list.append(h('li', undefined, skill));
    card.append(list);
  }

  private openPalette(seat: number, anchor: HTMLElement): void {
    this.closePalette();
    const r = this.c.room;
    if (!r) return;
    const pal = h('div', 'lobby-palette');
    const current = r.seats[seat].color;
    const host = r.host === this.c.me;
    for (let cIdx = 0; cIdx < PLAYER_COLORS.length; cIdx++) {
      const b = h('button', `lobby-swatch${cIdx === current ? ' current' : ''}`);
      b.type = 'button';
      b.style.setProperty('--seat-color', cssColor(cIdx));
      b.title = PLAYER_COLOR_NAMES[cIdx];
      // Another player's colour can only be taken by the host.
      const holder = r.seats.find((x) => x.color === cIdx);
      if (holder && holder.kind === 'human' && holder !== r.seats[seat] && !host) {
        b.disabled = true;
        b.classList.add('taken');
        b.title = `${PLAYER_COLOR_NAMES[cIdx]} (${holder.name})`;
      }
      b.addEventListener('click', () => {
        this.c.send({ t: 'set', seat, k: 'color', v: cIdx });
        this.closePalette();
      });
      pal.append(b);
    }
    const box = anchor.getBoundingClientRect();
    pal.style.left = `${Math.round(box.left)}px`;
    pal.style.top = `${Math.round(box.bottom + 6)}px`;
    this.el.append(pal);
    this.palette = pal;
  }

  private closePalette(): void {
    this.palette?.remove();
    this.palette = null;
  }

  addChat(m: ChatMsg): void {
    const line = h('div', m.from ? 'lobby-line' : 'lobby-line lobby-sys');
    if (m.from) {
      const who = h('span', 'lobby-from', `${m.from}:`);
      if (m.color >= 0 && m.color < PLAYER_COLORS.length) who.style.color = cssColor(m.color);
      line.append(who, ' ');
    }
    line.append(m.text);
    const list = this.chatList;
    const pinned = list.scrollTop + list.clientHeight >= list.scrollHeight - 30;
    list.append(line);
    while (list.childElementCount > 200 && list.firstChild) list.firstChild.remove();
    if (pinned) list.scrollTop = list.scrollHeight;
  }

  /** A short message from the server ("only the host can ..."), shown for a few seconds. */
  toast(msg: string): void {
    this.starting = 0;
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('on');
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove('on'), 4500);
    this.render();
  }
}

function dropClientAndLeave(): void {
  const c = client;
  client = null;
  chatLog = [];
  if (c) {
    c.onRoom = c.onChat = c.onNotice = c.onState = c.onGame = undefined;
    c.leave();
  }
}

function showRoom(): void {
  const root = rootEl;
  const c = client;
  if (!root || !c) return;
  view?.dispose();
  room = new RoomView(root, c);
  view = room;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export function showMultiplayer(root: HTMLElement, hk: LobbyHooks): void {
  view?.dispose();
  view = null;
  room = null;
  rootEl = root;
  hooks = hk;
  const code = urlRoom();

  // Still connected from before (we are coming back from a match): show the room.
  const c = client;
  if (c && c.state !== 'closed' && c.room && (!code || code === c.room.code)) {
    setUrlRoom(c.room.code);
    showRoom();
    return;
  }
  let error = '';
  if (c) {
    if (c.state === 'closed') error = c.error;
    dropClient();
  }
  const name = loadName();
  if (code && name && !error) {
    connect(code, name); // a shared link or a refresh: straight into the room
    return;
  }
  if (error) setUrlRoom('');
  showEntry(error ? '' : code, error);
}
