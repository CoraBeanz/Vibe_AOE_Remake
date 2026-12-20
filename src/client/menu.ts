// Out-of-game screens: main menu, skirmish setup, how to play, settings.
// Everything is listed from the simulation's own tables (maps, factions,
// bot levels), so new content shows up here without touching this file.

import {
  AGE_NAMES, AI_NAMES, CONCORD_CHOICES, FACTIONS, FACTION_KEYS, GameConfig, MAP_TYPES, MAX_PLAYERS, PLAYER_COLORS,
  PLAYER_COLOR_NAMES, PlayerSetup, RES_NAMES, START_RES, TIME_LIMIT_CHOICES,
} from '../sim';
import { BUILDINGS, factionCounts, KEEPFALL_BUILDS, KEEPFALL_TOWERS, KEEPFALL_VILLAGERS, musterOfFaction, MARKET_LOT, MARKET_MAX_LOTS, MODE_KEYS, MODES, TRIBUTE_FEE_PCT, UNITS } from '../sim';
import { BEAST, beastBounty, beastHealth, BEAST_RETURN, BEAST_WAKE, MEND_SHARE } from '../sim';
import { CAMP_GUARDS, CAMP_PRIZE, CAMP_RETURN, GUARD } from '../sim';
import { ALARM_RANGE, dealColors } from '../sim';
import { HERO_KEYS, HERO_WAIT_LEVEL, HERO_XP_FIRST, HERO_XP_STEP, HEROES, heroForSeat, heroWait } from '../sim';
import { HERO_ATK_GROWTH, HERO_HP_GROWTH, HERO_MEND, HERO_REST, HERO_XP_GUARD, HERO_XP_HERO, HERO_XP_HERO_LEVEL, HERO_XP_PER, HERO_XP_RANGE, heroBeastXp } from '../sim';
import { GOLD, TECHS } from '../sim';
import { cssColor, el } from './dom';
import { canFullscreen, fullscreenLabel, onFullscreenChange, toggleFullscreen } from './fullscreen';
import { loadJson, onSettings, Quality, QUALITY_NAMES, saveJson, settings, updateSettings } from './settings';
import { SIDE_WORDS, untouchedColors } from './sides';
import { getAudio } from './audio';

// ---------------------------------------------------------------------------
// Skirmish setup model
// ---------------------------------------------------------------------------

export interface SeatSetup {
  /** 0 = you, 1..4 = bot level (see AI_NAMES). */
  ai: number;
  team: number;
  /** Faction key, or 'random'. */
  faction: string;
  /** Colour slot (unique per seat). */
  color: number;
  /** The class of the seat's hero (a HEROES key): what it plays in a match with heroes. */
  hero: string;
}

export interface SkirmishSetup {
  name: string;
  seats: SeatSetup[];
  /** Map key, or 'random'. */
  map: string;
  /** Tiles per side; 0 = automatic from the player count. */
  mapSize: number;
  startRes: number;
  popCap: number;
  reveal: boolean;
  /** Empty = a new random seed every game. */
  seed: string;
  /** Concord victory: minutes a team must hold most waystones to win; 0 = off. */
  concord: number;
  /** Time limit in minutes; 0 = none. */
  timeLimit: number;
  /** Game mode: a key of MODES. */
  mode: string;
  /** The wilds: the great beast in its lair at the middle of the map (not in Keepfall). */
  wilds: boolean;
  /** The guarded camps: a den with its guards for every player (not in Keepfall). */
  camps: boolean;
  /** Heroes: one for every player, of the class its seat says (not in Keepfall). Off unless asked for. */
  heroes: boolean;
}

/** What the setup screens say about the wilds. */
/** The great beast's health in a match whose largest team has `size` players, once it has fallen `slain` times. */
const beastHp = (size: number, slain: number) => beastHealth(UNITS[BEAST].hp, size, slain);

export const WILDS_HINT = `The ${UNITS[BEAST].name} wakes in its lair at the middle of the map, ${BEAST_WAKE / 60} minutes in. The team that slays it is paid in food and gold, and its soldiers mend out of battle until the beast is back. (A map set too small for the lair has no beast.)`;
/** What the setup screens say about the guarded camps. */
export const CAMPS_HINT = `Every player has a den beside their base, guarded by ${CAMP_GUARDS} ${UNITS[GUARD].name}s that go for nobody who has not gone for them. The player whose soldiers hurt them most has their hoard of ${CAMP_PRIZE} food and ${CAMP_PRIZE} gold, and ${CAMP_RETURN / 60} minutes later the guards and the hoard are back. (A map set smaller than the automatic size may have no room for them.)`;
/** What the setup screens say in place of a faction's bonuses, in a mode where they do not count (`factionCounts()`). */
export const NO_BONUS_HINT = `In ${MODES.keepfall.name} a faction decides which soldier your keeps muster. Its bonuses are for the standard game and do not count there.`;
/** The same for one faction: the soldier its keeps muster in Keepfall, how often and how many. */
export function musterHint(faction: string): string {
  const m = musterOfFaction(faction);
  return `In ${MODES.keepfall.name} your keeps muster the ${UNITS[m.unit].name}: each of your four keeps sends one every ${m.every} seconds while you have fewer than ${m.cap}. You reach the next ages at ${m.kills[0]} and ${m.kills[1]} kills, and villagers come from your ${m.razes === 1 ? 'first raze' : `raze number ${m.razes}`} on. The faction's bonuses are for the standard game and do not count here.`;
}

/** The levels at which a hero learns a skill, as the screens say them: "2, 4 and 6". */
const SKILL_LEVELS = [...new Set(HERO_KEYS.flatMap((k) => HEROES[k].skills.map((sk) => sk.level)))].sort((a, b) => a - b)
  .join(', ').replace(/, (\d+)$/, ' and $1');
/** What the setup screens say about heroes. */
export const HEROES_HINT = `Every player leads one hero of the class chosen in their row: a single strong unit that earns experience from the enemy units and camp guards its team kills near it and from the great beast its team slays, gains levels without end, each with more health and attack, and learns a skill at levels ${SKILL_LEVELS}. A hero that falls is back at its Great Hall after ${heroWait(1) / 60} minutes, and ${HERO_WAIT_LEVEL} seconds later for every level it has. Without heroes the match is the plain game.`;

/** A hero class as the setup screens describe it: its name and role, what it is, and its skills in the order it learns them. */
export function heroCard(key: string): { name: string; role: string; desc: string; skills: string[] } | null {
  const h = HEROES[key];
  if (!h) return null;
  return { name: UNITS[key].name, role: h.role, desc: h.desc, skills: h.skills.map((k) => `Level ${k.level}, ${k.name}: ${k.desc}`) };
}

/** The class a seat's hero has until somebody chooses: the same classes on both sides of a team game. */
function seatHero(i: number, perTeam: number): string {
  return HERO_KEYS[(perTeam > 1 ? i % perTeam : i) % HERO_KEYS.length];
}

export type Preset = '1v1' | '2v2' | '3v3' | '4v4' | 'ffa';
export const PRESETS: Preset[] = ['1v1', '2v2', '3v3', '4v4', 'ffa'];
const PRESET_NAMES: Record<Preset, string> = { '1v1': '1 v 1', '2v2': '2 v 2', '3v3': '3 v 3', '4v4': '4 v 4', ffa: 'Free-for-all' };

const SETUP_KEY = 'hm.skirmish';
const NAME_KEY = 'hm.name';
const POP_CAPS = [100, 150, 200, 250];
const START_RES_NAMES = ['Low', 'Standard', 'High'];
const MAP_SIZES: [number, string][] = [[0, 'Automatic'], [96, 'Small (96)'], [120, 'Medium (120)'], [144, 'Large (144)'], [168, 'Huge (168)']];

/** Bot display names (original; index wraps). */
const BOT_NAMES = ['Aldrun', 'Brenna', 'Corwyn', 'Dagna', 'Eskil', 'Fenna', 'Garrick', 'Hesper', 'Ivo', 'Jorunn', 'Ketil', 'Liesel'];

export function isPreset(v: string | null): v is Preset {
  return v !== null && (PRESETS as string[]).indexOf(v) >= 0;
}

/** Seats for a preset. Seat 0 is the human; `count` only matters for free-for-all. */
export function presetSeats(preset: Preset, level = 2, count = 4, old?: SeatSetup[]): SeatSetup[] {
  const perTeam = preset === 'ffa' ? 1 : Number(preset[0]);
  const n = preset === 'ffa' ? Math.max(2, Math.min(MAX_PLAYERS, count)) : perTeam * 2;
  const seats: SeatSetup[] = [];
  for (let i = 0; i < n; i++) {
    const prev = old && old[i];
    seats.push({
      ai: i === 0 ? 0 : prev && prev.ai > 0 ? prev.ai : level,
      team: preset === 'ffa' ? i : i < perTeam ? 0 : 1,
      faction: prev ? prev.faction : i === 0 ? FACTION_KEYS[0] : 'random',
      color: i,
      // Your own choice stays; the bots take the classes that keep both sides alike.
      hero: i === 0 && prev && HEROES[prev.hero] ? prev.hero : seatHero(i, perTeam),
    });
  }
  // The colours of a new match say whose side a seat is on: the cool ones for your team, the warm ones for the other.
  // Colours that people already picked stay where they are still unique; colours that nobody picked are dealt anew.
  const picked = old !== undefined && !untouchedColors(old.map((s) => s.team), old.map((s) => s.color));
  const colors = dealColors(seats.map((s) => s.team), picked ? { have: seats.map((_, i) => old[i]?.color ?? -1), picked: seats.map(() => true) } : {});
  seats.forEach((s, i) => { s.color = colors[i]; });
  return seats;
}

export function defaultSetup(): SkirmishSetup {
  return {
    name: loadName(),
    seats: presetSeats('4v4'),
    map: Object.keys(MAP_TYPES)[0],
    mapSize: 0,
    startRes: 1,
    popCap: 200,
    reveal: false,
    seed: '',
    concord: 0,
    timeLimit: 0,
    mode: MODE_KEYS[0],
    wilds: true,
    camps: true,
    heroes: false,
  };
}

export function loadName(): string {
  const n = loadJson<string>(NAME_KEY);
  return typeof n === 'string' && n.trim() ? n.trim().slice(0, 20) : 'Player';
}

/** The last setup used, repaired against the current game data. */
export function loadSetup(): SkirmishSetup {
  const d = defaultSetup();
  const j = loadJson<Partial<SkirmishSetup>>(SETUP_KEY);
  if (!j || typeof j !== 'object') return d;
  const out = d;
  if (Array.isArray(j.seats) && j.seats.length >= 2 && j.seats.length <= MAX_PLAYERS) {
    const used = new Set<number>();
    const seats: SeatSetup[] = [];
    j.seats.forEach((s, i) => {
      if (!s || typeof s !== 'object') return;
      let color = Number.isInteger(s.color) && s.color >= 0 && s.color < PLAYER_COLORS.length && !used.has(s.color) ? s.color : -1;
      if (color < 0) { color = 0; while (used.has(color)) color++; }
      used.add(color);
      seats.push({
        ai: i === 0 ? 0 : Math.max(1, Math.min(AI_NAMES.length - 1, Number(s.ai) | 0)),
        team: Math.max(0, Math.min(MAX_PLAYERS - 1, Number(s.team) | 0)),
        faction: typeof s.faction === 'string' && FACTIONS[s.faction] ? s.faction : 'random',
        color,
        hero: typeof s.hero === 'string' && HEROES[s.hero] ? s.hero : heroForSeat(i),
      });
    });
    if (seats.length >= 2) {
      // A setup saved before the sides had colours of their own, with colours nobody picked: deal them as a new match does.
      const teams = seats.map((x) => x.team);
      if (untouchedColors(teams, seats.map((x) => x.color))) dealColors(teams).forEach((c, i) => { seats[i].color = c; });
      out.seats = seats;
    }
  }
  if (typeof j.map === 'string' && (j.map === 'random' || MAP_TYPES[j.map])) out.map = j.map;
  if (typeof j.mapSize === 'number' && MAP_SIZES.some((m) => m[0] === j.mapSize)) out.mapSize = j.mapSize;
  if (typeof j.startRes === 'number' && START_RES[j.startRes]) out.startRes = j.startRes;
  if (typeof j.popCap === 'number' && j.popCap >= 25 && j.popCap <= 300) out.popCap = j.popCap;
  if (typeof j.reveal === 'boolean') out.reveal = j.reveal;
  if (typeof j.seed === 'string' && /^\d{0,10}$/.test(j.seed)) out.seed = j.seed;
  if (typeof j.concord === 'number' && CONCORD_CHOICES.indexOf(j.concord) >= 0) out.concord = j.concord;
  if (typeof j.timeLimit === 'number' && TIME_LIMIT_CHOICES.indexOf(j.timeLimit) >= 0) out.timeLimit = j.timeLimit;
  if (typeof j.mode === 'string' && MODE_KEYS.indexOf(j.mode) >= 0) out.mode = j.mode;
  if (typeof j.wilds === 'boolean') out.wilds = j.wilds;
  if (typeof j.camps === 'boolean') out.camps = j.camps;
  if (typeof j.heroes === 'boolean') out.heroes = j.heroes;
  return out;
}

/**
 * Whether a match in `mode` ignores the starting resources. A Keepfall match
 * empties every stockpile at the start, so the setup screens hide the choice.
 * The population cap, the Concord and the time limit all still apply there.
 */
export function modeIgnoresStartRes(mode: string): boolean {
  return mode === 'keepfall';
}

export function saveSetup(s: SkirmishSetup): void {
  saveJson(SETUP_KEY, s);
  saveJson(NAME_KEY, s.name);
}

export function randomSeed(): number {
  return 1 + Math.floor(Math.random() * 2147483000);
}

function pick<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * Turn a setup into a game config. With `spectate`, seat 0 is a bot too and
 * nobody is controlled from this machine.
 */
export function buildSkirmish(setup: SkirmishSetup, spectate = false, spectateLevel = 2): { config: GameConfig; localPlayer: number; seed: number } {
  const mapKeys = Object.keys(MAP_TYPES);
  const seed = setup.seed !== '' && Number(setup.seed) > 0 ? Number(setup.seed) | 0 : randomSeed();
  let bot = Math.floor(Math.random() * BOT_NAMES.length);
  const players: PlayerSetup[] = setup.seats.slice(0, MAX_PLAYERS).map((s, i) => {
    const ai = i === 0 && !spectate ? 0 : s.ai > 0 ? s.ai : spectateLevel;
    return {
      name: ai === 0 ? setup.name || 'Player' : `${BOT_NAMES[bot++ % BOT_NAMES.length]} (${AI_NAMES[ai]})`,
      team: s.team,
      color: s.color,
      faction: FACTIONS[s.faction] ? s.faction : pick(FACTION_KEYS),
      ai,
      hero: HEROES[s.hero] ? s.hero : heroForSeat(i),
    };
  });
  const config: GameConfig = {
    seed,
    mapType: MAP_TYPES[setup.map] ? setup.map : pick(mapKeys),
    mapSize: setup.mapSize,
    players,
    startRes: setup.startRes,
    popCap: setup.popCap,
    reveal: setup.reveal,
    concord: setup.concord,
    timeLimit: setup.timeLimit,
    mode: setup.mode,
    wilds: setup.wilds,
    camps: setup.camps,
    heroes: setup.heroes,
  };
  return { config, localPlayer: spectate ? -1 : 0, seed };
}

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

function screen(root: HTMLElement, cls: string): HTMLDivElement {
  root.innerHTML = '';
  const s = el('div', `screen ${cls}`);
  root.appendChild(s);
  return s;
}

function button(label: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', `btn ${cls}`, label);
  b.type = 'button';
  b.addEventListener('click', () => {
    getAudio().play('click', 0.3);
    onClick();
  });
  return b;
}

export interface MainMenuActions {
  skirmish(): void;
  multiplayer(): void;
  howTo(): void;
  settings(): void;
}

export function showMainMenu(root: HTMLElement, a: MainMenuActions): void {
  const s = screen(root, 'menu-screen');
  const hero = el('div', 'menu-hero', [
    el('div', 'menu-crest', null),
    el('h1', 'title', 'Hearthmarch'),
    el('p', 'menu-tagline', 'Raise a hearth. Rally a banner. March.'),
  ]);
  const buttons = el('div', 'col menu-buttons', [
    button('Skirmish', 'big primary', a.skirmish),
    button('Multiplayer', 'big', a.multiplayer),
    button('How to play', 'big', a.howTo),
    button('Settings', 'big', a.settings),
  ]);
  const foot = el('div', 'menu-foot muted', 'An original real-time strategy game. Villagers, ages, armies and friends.');
  s.append(hero, buttons, foot);
  (buttons.firstElementChild as HTMLElement).focus();
}

function option(value: string, label: string, selected: boolean): HTMLOptionElement {
  const o = el('option', null, label);
  o.value = value;
  o.selected = selected;
  return o;
}

function select(cls: string, options: [string, string][], value: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = el('select', `input ${cls}`);
  for (const [v, label] of options) s.appendChild(option(v, label, v === value));
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

function field(label: string, control: HTMLElement): HTMLLabelElement {
  return el('label', 'field', [el('span', null, label), control]);
}

export interface SkirmishActions {
  onStart(setup: SkirmishSetup): void;
  onBack(): void;
}

export function showSkirmishSetup(root: HTMLElement, actions: SkirmishActions): void {
  const setup = loadSetup();
  const s = screen(root, 'setup-screen');
  const panel = el('div', 'panel setup-panel');
  s.appendChild(panel);

  const render = () => {
    panel.innerHTML = '';
    panel.appendChild(el('h2', 'title', 'Skirmish'));

    // ---- presets ----
    const presetRow = el('div', 'row setup-presets');
    presetRow.appendChild(el('span', 'muted', 'Quick setup'));
    for (const p of PRESETS) {
      presetRow.appendChild(button(PRESET_NAMES[p], 'small', () => {
        const level = setup.seats.find((x) => x.ai > 0)?.ai ?? 2;
        setup.seats = presetSeats(p, level, Math.max(setup.seats.length, 4), setup.seats);
        render();
      }));
    }
    // The game mode, on the same row, and what it means on one line under it, so the screen stays about as tall as it was.
    presetRow.appendChild(el('span', 'grow'));
    presetRow.appendChild(el('span', 'muted', 'Mode'));
    for (const k of MODE_KEYS) {
      const b = button(MODES[k].name, `small setup-mode${setup.mode === k ? ' primary' : ''}`, () => {
        setup.mode = k;
        getAudio().play('click', 0.3);
        render();
      });
      b.dataset.mode = k;
      b.title = MODES[k].desc;
      presetRow.appendChild(b);
    }
    presetRow.appendChild(el('div', 'setup-mode-desc muted', MODES[setup.mode]?.desc ?? ''));
    panel.appendChild(presetRow);

    // In a match with heroes every row also chooses its hero's class, and the rows get more of the width.
    const withHeroes = setup.heroes && setup.mode !== 'keepfall';
    const cols = el('div', `setup-cols${withHeroes ? ' with-heroes' : ''}`);
    panel.appendChild(cols);

    // ---- seats ----
    const left = el('div', 'col setup-left');
    cols.appendChild(left);
    const table = el('div', `seat-table${withHeroes ? ' with-heroes' : ''}`);
    left.appendChild(table);
    table.appendChild(el('div', 'seat-row seat-head muted', [
      el('span', null, ''), el('span', null, 'Player'), el('span', null, 'Faction'), ...(withHeroes ? [el('span', null, 'Hero')] : []),
      el('span', null, 'Team'), el('span', null, ''),
    ]));
    const heroOptions: [string, string][] = HERO_KEYS.map((k) => [k, `${UNITS[k].name} (${HEROES[k].role.toLowerCase()})`]);
    setup.seats.forEach((seat, i) => {
      const row = el('div', 'seat-row');
      // Colour: a swatch button that cycles through the free colours.
      const sw = el('button', 'seat-color');
      sw.type = 'button';
      sw.title = `${PLAYER_COLOR_NAMES[seat.color]} (click to change)`;
      sw.style.background = cssColor(PLAYER_COLORS[seat.color]);
      sw.addEventListener('click', () => {
        const used = new Set(setup.seats.map((x) => x.color));
        let c = seat.color;
        for (let k = 0; k < PLAYER_COLORS.length; k++) {
          c = (c + 1) % PLAYER_COLORS.length;
          if (!used.has(c)) break;
        }
        if (!used.has(c)) seat.color = c;
        else {
          // Every colour is taken: swap with the next seat's colour.
          const other = setup.seats[(i + 1) % setup.seats.length];
          const t = other.color;
          other.color = seat.color;
          seat.color = t;
        }
        render();
      });
      row.appendChild(sw);

      if (i === 0) {
        const name = el('input', 'input seat-name');
        name.type = 'text';
        name.maxLength = 20;
        name.value = setup.name;
        name.spellcheck = false;
        name.setAttribute('aria-label', 'Your name');
        name.addEventListener('input', () => { setup.name = name.value.trim().slice(0, 20) || 'Player'; });
        row.appendChild(name);
      } else {
        const levels: [string, string][] = [];
        for (let l = 1; l < AI_NAMES.length; l++) levels.push([String(l), `${AI_NAMES[l]} bot`]);
        row.appendChild(select('seat-ai', levels, String(seat.ai), (v) => { seat.ai = Number(v); }));
      }
      const factions: [string, string][] = [['random', 'Random']];
      for (const k of FACTION_KEYS) factions.push([k, FACTIONS[k].name]);
      const fsel = select('seat-faction', factions, seat.faction, (v) => { seat.faction = v; renderFaction(); });
      row.appendChild(fsel);
      if (withHeroes) row.appendChild(select('seat-hero', heroOptions, seat.hero, (v) => { seat.hero = v; renderHero(); }));
      const teams: [string, string][] = [];
      for (let t = 0; t < MAX_PLAYERS; t++) teams.push([String(t), `Team ${t + 1}`]);
      row.appendChild(select('seat-team', teams, String(seat.team), (v) => { seat.team = Number(v); renderWarn(); }));
      if (i > 0 && setup.seats.length > 2) {
        const rm = el('button', 'btn small seat-remove', '✕');
        rm.type = 'button';
        rm.title = 'Remove this player';
        rm.addEventListener('click', () => { setup.seats.splice(i, 1); render(); });
        row.appendChild(rm);
      } else row.appendChild(el('span'));
      table.appendChild(row);
    });
    if (setup.seats.length < MAX_PLAYERS) {
      left.appendChild(button('+ Add a bot', 'small seat-add', () => {
        const used = new Set(setup.seats.map((x) => x.color));
        let c = 0;
        while (used.has(c)) c++;
        const last = setup.seats[setup.seats.length - 1];
        const counts = new Map<number, number>();
        for (const x of setup.seats) counts.set(x.team, (counts.get(x.team) ?? 0) + 1);
        // Join the smaller team in a two-team game, otherwise a new team.
        let team = last.team;
        if (counts.size === 2) {
          const [a, b] = [...counts.entries()];
          team = a[1] <= b[1] ? a[0] : b[0];
        } else {
          team = 0;
          while (counts.has(team)) team++;
        }
        setup.seats.push({ ai: last.ai > 0 ? last.ai : 2, team: Math.min(MAX_PLAYERS - 1, team), faction: 'random', color: c, hero: heroForSeat(setup.seats.length) });
        render();
      }));
    }
    const factionBox = el('div', 'faction-box');
    left.appendChild(factionBox);
    const renderFaction = () => {
      factionBox.innerHTML = '';
      const f = FACTIONS[setup.seats[0].faction];
      if (!f) {
        factionBox.append(el('div', 'faction-name', 'Random faction'), el('div', 'muted', 'You will be given one of the factions when the game starts.'));
        return;
      }
      factionBox.append(
        el('div', 'faction-name', [f.name, el('span', 'muted faction-motto', ` “${f.motto}”`)]),
        el('div', 'muted', f.desc),
        // A faction's bonuses are for the standard game: where they do not count, the box says so instead of listing them.
        factionCounts(setup.mode) ? el('ul', 'faction-perks', f.perks.map((p) => el('li', null, p))) : el('div', 'faction-none', musterHint(f.key)),
      );
    };
    renderFaction();
    // What your own hero is and learns, under what your faction is good at.
    const heroBox = el('div', 'faction-box hero-box');
    if (withHeroes) left.appendChild(heroBox);
    const renderHero = () => {
      heroBox.innerHTML = '';
      const c = heroCard(setup.seats[0].hero);
      if (!c) return;
      heroBox.append(
        el('div', 'faction-name', [`Your hero: ${c.name}`, el('span', 'muted faction-motto', ` ${c.role}`)]),
        el('div', 'muted', c.desc),
        el('ul', 'faction-perks', c.skills.map((k) => el('li', null, k))),
      );
    };
    renderHero();

    // ---- map and rules ----
    const right = el('div', 'col setup-right');
    cols.appendChild(right);
    const maps = el('div', 'map-list');
    const mapKeys = Object.keys(MAP_TYPES);
    const mapCard = (key: string, name: string, desc: string) => {
      const c = el('button', `map-card${setup.map === key ? ' on' : ''}`, [el('div', 'map-name', name), el('div', 'map-desc muted', desc)]);
      c.type = 'button';
      c.addEventListener('click', () => { setup.map = key; getAudio().play('click', 0.3); render(); });
      return c;
    };
    for (const k of mapKeys) maps.appendChild(mapCard(k, MAP_TYPES[k].name, MAP_TYPES[k].desc));
    maps.appendChild(mapCard('random', 'Random map', 'Let fate pick the battlefield.'));
    right.appendChild(maps);

    const rules = el('div', 'setup-rules');
    const resHint = el('span', 'res-hint');
    const showRes = () => {
      const r = START_RES[setup.startRes] ?? START_RES[0];
      resHint.textContent = r.map((n, i) => `${n} ${RES_NAMES[i].toLowerCase()}`).join(', ');
    };
    showRes();
    const resField = field('Starting resources', select('', START_RES.map((_, i) => [String(i), START_RES_NAMES[i] ?? `Level ${i + 1}`] as [string, string]), String(setup.startRes), (v) => { setup.startRes = Number(v); showRes(); }));
    resField.appendChild(resHint);
    // Keepfall has no stockpiles: every player starts with nothing (keepfallStart()), so the choice would mean nothing.
    if (!modeIgnoresStartRes(setup.mode)) rules.appendChild(resField);
    const caps = POP_CAPS.indexOf(setup.popCap) >= 0 ? POP_CAPS : [...POP_CAPS, setup.popCap].sort((a, b) => a - b);
    rules.appendChild(field('Population cap', select('', caps.map((c) => [String(c), String(c)] as [string, string]), String(setup.popCap), (v) => { setup.popCap = Number(v); })));
    rules.appendChild(field('Map size', select('', MAP_SIZES.map(([v, l]) => [String(v), l] as [string, string]), String(setup.mapSize), (v) => { setup.mapSize = Number(v); })));
    const seed = el('input', 'input');
    seed.type = 'text';
    seed.inputMode = 'numeric';
    seed.maxLength = 10;
    seed.placeholder = 'Random';
    seed.value = setup.seed;
    seed.title = 'The same seed, map and players always give the same map. Leave empty for a new one every game.';
    seed.addEventListener('input', () => {
      seed.value = seed.value.replace(/\D/g, '').slice(0, 10);
      setup.seed = seed.value;
    });
    rules.appendChild(field('Map seed', seed));
    // Two optional ways for a match to end besides conquest (src/sim/victory.ts). Both are off unless chosen.
    const concord = field('Concord victory', select('', CONCORD_CHOICES.map((m) => [String(m), m === 0 ? 'Off' : `${m} minutes`] as [string, string]), String(setup.concord), (v) => { setup.concord = Number(v); }));
    concord.appendChild(el('span', 'res-hint', 'A team that holds most Waystones for this long wins.'));
    rules.appendChild(concord);
    const limit = field('Time limit', select('', TIME_LIMIT_CHOICES.map((m) => [String(m), m === 0 ? 'None' : `${m} minutes`] as [string, string]), String(setup.timeLimit), (v) => { setup.timeLimit = Number(v); }));
    limit.appendChild(el('span', 'res-hint', 'When the time is up, the team with the best score wins.'));
    rules.appendChild(limit);
    const rev = el('input');
    rev.type = 'checkbox';
    rev.checked = setup.reveal;
    rev.addEventListener('change', () => { setup.reveal = rev.checked; });
    rules.appendChild(el('label', 'check', [rev, el('span', null, 'Reveal the whole map')]));
    // The wilds (src/sim/wilds.ts). Keepfall has none, so the choice is not offered there.
    if (setup.mode !== 'keepfall') {
      const wilds = el('input');
      wilds.type = 'checkbox';
      wilds.checked = setup.wilds;
      wilds.addEventListener('change', () => { setup.wilds = wilds.checked; });
      const label = el('label', 'check', [wilds, el('span', null, 'The great beast')]);
      label.title = WILDS_HINT;
      rules.appendChild(label);
      const camps = el('input');
      camps.type = 'checkbox';
      camps.checked = setup.camps;
      camps.addEventListener('change', () => { setup.camps = camps.checked; });
      const campsLabel = el('label', 'check', [camps, el('span', null, 'Guarded camps')]);
      campsLabel.title = CAMPS_HINT;
      rules.appendChild(campsLabel);
      // Heroes (src/sim/heroes.ts): off unless asked for, and with them every row chooses a class.
      const heroes = el('input');
      heroes.type = 'checkbox';
      heroes.checked = setup.heroes;
      heroes.addEventListener('change', () => { setup.heroes = heroes.checked; render(); });
      const heroesLabel = el('label', 'check', [heroes, el('span', null, 'Heroes')]);
      heroesLabel.title = HEROES_HINT;
      rules.appendChild(heroesLabel);
    }
    right.appendChild(rules);
    const last = loadJson<number>('hm.lastSeed');
    if (typeof last === 'number' && last > 0) {
      const again = el('button', 'btn small', `Use last game's seed (${last})`);
      again.type = 'button';
      again.addEventListener('click', () => { setup.seed = String(last); render(); });
      right.appendChild(again);
    }

    // ---- footer ----
    const warn = el('div', 'setup-warn bad');
    const renderWarn = () => {
      const teams = new Set(setup.seats.map((x) => x.team));
      warn.textContent = teams.size < 2 ? 'Everyone is on the same team: put at least one player on another team.' : '';
      start.disabled = teams.size < 2;
    };
    const start = button('Start game', 'primary big', () => {
      saveSetup(setup);
      actions.onStart(setup);
    });
    const foot = el('div', 'row setup-foot', [
      button('Back', '', () => { saveSetup(setup); actions.onBack(); }),
      el('div', 'grow', [warn]),
      start,
    ]);
    panel.appendChild(foot);
    renderWarn();
  };
  render();
}

// ---------------------------------------------------------------------------
// Settings (also embedded in the in-game menu)
// ---------------------------------------------------------------------------

export function settingsForm(): HTMLElement {
  const box = el('div', 'col settings-form');

  const vol = el('input');
  vol.type = 'range';
  vol.min = '0';
  vol.max = '100';
  vol.value = String(Math.round(settings.volume * 100));
  const volVal = el('span', 'muted range-val', `${vol.value}%`);
  vol.addEventListener('input', () => {
    updateSettings({ volume: Number(vol.value) / 100 });
    volVal.textContent = `${vol.value}%`;
  });
  vol.addEventListener('change', () => getAudio().play('done', 0.5));
  box.appendChild(el('label', 'field', [el('span', null, 'Sound volume'), el('div', 'row', [vol, volVal])]));

  const q = select('', (Object.keys(QUALITY_NAMES) as Quality[]).map((k) => [k, QUALITY_NAMES[k]] as [string, string]), settings.quality, (v) => updateSettings({ quality: v as Quality }));
  box.appendChild(field('Graphics quality', q));
  box.appendChild(el('div', 'muted hint', 'Low is best for older laptops. High adds real shadows and sharper edges. Changes to smoothing apply to the next game.'));

  const sides = el('input');
  sides.type = 'checkbox';
  sides.checked = settings.sideColors;
  sides.addEventListener('change', () => updateSettings({ sideColors: sides.checked }));
  box.appendChild(el('label', 'check', [sides, el('span', null, `Paint the map by side: you ${SIDE_WORDS[0]}, your allies ${SIDE_WORDS[1]}, your enemies ${SIDE_WORDS[2]}`)]));
  box.appendChild(el('div', 'muted hint', "Otherwise every player is in their own colour. In a match, O or the button on the minimap's corner switches between the two, and holding Tab shows the other one for a moment."));

  const am = el('input');
  am.type = 'checkbox';
  am.checked = settings.attackMove;
  am.addEventListener('change', () => updateSettings({ attackMove: am.checked }));
  box.appendChild(el('label', 'check', [am, el('span', null, 'Soldiers sent with a right click fight on the way (attack-move)')]));
  box.appendChild(el('div', 'muted hint', 'Off, a right click only walks your soldiers there, and Ctrl+right click sends them on an attack-move: they fight every enemy they meet. On, it is the other way round: Ctrl+right click is the plain walk, for pulling soldiers out of a fight. The pointer is a crosshair when a right click will be an attack-move.'));

  const edge = el('input');
  edge.type = 'checkbox';
  edge.checked = settings.edgeScroll;
  edge.addEventListener('change', () => updateSettings({ edgeScroll: edge.checked }));
  box.appendChild(el('label', 'check', [edge, el('span', null, 'Scroll the camera with the mouse at the screen edges')]));
  box.appendChild(el('div', 'muted hint', 'Push the mouse to a side and the view moves that way. In a browser window it keeps moving while the pointer is past the edge; on a full screen the pointer stops there.'));

  const sp = el('input');
  sp.type = 'range';
  sp.min = '50';
  sp.max = '200';
  sp.step = '10';
  sp.value = String(Math.round(settings.scrollSpeed * 100));
  const spVal = el('span', 'muted range-val', `${sp.value}%`);
  sp.addEventListener('input', () => {
    updateSettings({ scrollSpeed: Number(sp.value) / 100 });
    spVal.textContent = `${sp.value}%`;
  });
  box.appendChild(el('label', 'field', [el('span', null, 'Camera scroll speed'), el('div', 'row', [sp, spVal])]));

  if (canFullscreen()) {
    const fs = button(fullscreenLabel(), '', toggleFullscreen);
    // The form has no end of its own to hear of: the listener goes with the first change after the button has left the page.
    const off = onFullscreenChange(() => {
      if (fs.isConnected) fs.textContent = fullscreenLabel();
      else off();
    });
    box.appendChild(el('div', 'field', [el('span', null, 'Full screen (Alt+Enter)'), el('div', 'row', [fs])]));
    box.appendChild(el('div', 'muted hint', "On a full screen the mouse stops at the edge of the screen instead of leaving the game. In Chrome and Edge, Esc stays the game's key there and holding it leaves the full screen; in other browsers Esc leaves it."));
  }
  return box;
}

export function showSettings(root: HTMLElement, onBack: () => void): void {
  const s = screen(root, 'settings-screen');
  const panel = el('div', 'panel narrow-panel', [el('h2', 'title', 'Settings'), settingsForm(), el('div', 'row panel-foot', [button('Back', '', onBack)])]);
  s.appendChild(panel);
}

// ---------------------------------------------------------------------------
// How to play (also embedded in the in-game menu)
// ---------------------------------------------------------------------------

const HOTKEYS: [string, string][] = [
  ['Left click / drag', 'Select a unit or building / box-select units'],
  ['Double-click or Ctrl+click', 'Select everything of that type on screen'],
  ['Shift+click', 'Add to or remove from the selection'],
  ['Right click', 'Move, attack, gather, build, repair or set a rally point'],
  ['Shift+right click', 'Queue the order after the current one'],
  ['Q W E R T / A S D F G / Z X C V B', 'The command card buttons, laid out like the keyboard'],
  ['Ctrl+right click', 'Attack-move in one go: the soldiers go there and fight everything on the way. Settings can make every right click of your soldiers do this; Ctrl+right click is then the plain walk'],
  ['A, then left click', 'Attack-move from the command card (Shift+click adds further points)'],
  ['S', 'Stop'],
  ['D, then left click', 'Patrol: to and fro between here and there, fighting what comes near, until the next order'],
  ['D, then Shift+clicks', 'A patrol route of more points, walked out and back; a Shift+click where the route began makes it a round. The routes of the selected soldiers are drawn on the ground'],
  ['Z / X / C', 'Stance of the selected soldiers: aggressive (chase what they see) / defensive (a short way, then back to their post) / hold position (never leave the spot)'],
  ['Z / X / C, at a building that makes soldiers', 'The stance its new soldiers step out with (in Keepfall, at a keep)'],
  ['Right click on your Great Hall, or G', 'Take shelter: the selected villagers and soldiers on foot go inside, where nothing can harm them and each adds an arrow to the hall\'s volley (G: into the nearest hall with room)'],
  ['Z / X, at a Great Hall', 'Sound the alarm: the villagers nearby run inside / All clear: everybody comes out, and villagers go back to their work'],
  ['Palisade or Stone Wall chosen, then drag', 'Lay a line of segments from where you press to where you let go; the pointer shows how many and what they cost (Shift keeps the piece in hand, right click cancels)'],
  ['Gate chosen, then click', 'Place a gate in a gap, or on a finished wall segment of yours to replace it'],
  ['Q W E / A S D / Z, at a Market', 'Sell food, wood or stone for gold / buy them with gold (Shift: five lots) / open the tribute panel'],
  ['Ctrl+1…9', 'Save the selection as a group (Shift+1…9 adds to it)'],
  ['1…9', 'Recall a group (press twice to jump to it)'],
  ['.', 'Next idle villager (Shift+. selects all idle villagers)'],
  [',', 'Select all military units'],
  ['H or Home', 'Jump to your Great Hall (in Keepfall: select your keeps, press again for the next)'],
  ['Space', 'Jump to the last alert'],
  ["Click the beast's chip in the top bar", "Look at the great beast's lair (right click the beast to attack it, once it is awake)"],
  ["Click your camp's chip in the top bar", 'Look at the guarded camp beside your base (right click a guard to send your soldiers at it)'],
  ["` (the key left of 1), or a click on your hero's chip", 'In a match with heroes: select your hero (again to look at it)'],
  ['O, or the dots on the corner of the minimap', `Paint the map and the minimap by side: you ${SIDE_WORDS[0]}, your allies ${SIDE_WORDS[1]}, your enemies ${SIDE_WORDS[2]} (again for every player's own colour)`],
  ['Tab (hold)', 'Show the players: your team and your enemies, colours, factions and ages. While it is held the map is painted the other way: by side, or in the players\' own colours'],
  ['Alt + click, or N', 'Signal the spot under the pointer (on the map or the minimap) to your allies'],
  ['Arrow keys, the mouse at a screen edge, middle-drag', 'Move the camera'],
  ['Alt+Enter, or the button beside the menu button', 'Full screen and back: there the mouse stops at the edge of the screen'],
  ['Mouse wheel', 'Zoom'],
  ['Delete', 'Destroy the selected unit or building'],
  ['Esc', 'Cancel, then deselect, then open the menu'],
  ['P or Pause', 'Pause'],
  ['F10', 'Menu'],
  ['Enter / Shift+Enter', 'Chat with everyone / with allies (multiplayer)'],
];

export function howToContent(): HTMLElement {
  const box = el('div', 'howto');
  // Three short pages instead of one long scroll: the basics, the controls, the factions.
  const tabs = el('div', 'row howto-tabs');
  const pages: HTMLElement[] = [];
  const tabBtns: HTMLButtonElement[] = [];
  const show = (i: number) => {
    pages.forEach((p, j) => { p.hidden = j !== i; });
    tabBtns.forEach((b, j) => b.classList.toggle('primary', j === i));
    box.scrollTop = 0;
  };
  const page = (name: string): HTMLElement => {
    const p = el('div', 'howto-page');
    const i = pages.length;
    pages.push(p);
    const b = button(name, 'small', () => show(i));
    tabBtns.push(b);
    tabs.appendChild(b);
    box.appendChild(p);
    return p;
  };
  const section = (into: HTMLElement, title: string, ...children: (Node | string)[]) => {
    const sec = el('section', 'howto-sec', [el('h3', null, title)]);
    for (const c of children) sec.append(typeof c === 'string' ? el('p', null, c) : c);
    into.appendChild(sec);
  };
  box.appendChild(tabs); // pages follow it, in the order they are made

  const basics = page('The basics');
  section(
    basics,
    'The goal',
    'Grow a settlement, advance through the ages and destroy every enemy building. A player with no buildings left is out; the last team standing wins.',
    `The last buildings of a beaten enemy can be anywhere under the fog. From the ${AGE_NAMES[TECHS.spies.age]} your Great Hall can send out ${TECHS.spies.name}: your team then sees whatever your enemies see, every unit and every building, for the rest of the match. It costs ${TECHS.spies.cost[GOLD]} gold and ${TECHS.spies.perVillager![GOLD]} more for every villager your enemies have at that moment, so it is cheap against an enemy who is beaten and far too dear against one who thrives. Everybody is told when spies go out, and the list of players (hold Tab) shows whose are.`,
  );
  section(
    basics,
    'Economy first',
    'Villagers gather food, wood, gold and stone and carry them to a drop-off building: the Great Hall takes everything, the Lumberyard wood, the Miner\'s Camp gold and stone, the Granary the food of berry bushes. Build drop-offs next to the resource and walking time disappears.',
    'Keep the Great Hall training villagers the whole game and never sit on idle ones: the idle-villager button in the top bar (or the "." key) finds them. A villager you call away to build, to repair or to fight goes back to the work it was doing when that is done. One whose trees, bushes or ore run out moves on to more of the same beside one of your drop-offs, a farmer that loses its field takes a free one, and a rally point set on a tree moves on to the next tree when that one is felled. A villager never changes what it gathers by itself: with nothing of its kind left near a drop-off it stops, and the idle button counts it. Stop (S) makes a villager forget its work. Houses raise your population limit. Farms are an endless food source for one villager each, and a farmer carries nothing: what its field grows goes straight to your stockpile, wherever the farm lies.',
    'Send villagers to work with a right click on a tree, a mine, a berry bush, a farm or a building site. A yellow box closes round what you clicked, so you can see the order was taken; a green ring on the ground means they are only walking there.',
  );
  section(
    basics,
    'Ages',
    `You start in the ${AGE_NAMES[0]}. Advancing at the Great Hall (${AGE_NAMES.slice(1).join(', ')}) unlocks new buildings, units and upgrades. Getting there first with a working economy wins most games.`,
  );
  section(
    basics,
    'Combat and counters',
    'Every unit has a wind-up before its hit lands and a reload after it, so moving archers between volleys (kiting) and pulling hurt units back are real skills. Arrows and catapult stones fly as projectiles and can be dodged.',
    el('ul', null, [
      el('li', null, 'Spearmen beat cavalry. Archers and swords beat spearmen.'),
      el('li', null, 'Archers shred slow infantry. Skirmishers and cavalry beat archers.'),
      el('li', null, 'Lancers ride down archers and siege, and fear spears: a line of spearmen with archers behind it stops them.'),
      el('li', null, 'Rams flatten buildings and shrug off arrows. Catapults hit an area: spread out.'),
      el('li', null, 'Units that score kills earn ranks: each rank adds attack and health.'),
    ]),
    'Soldiers run after every enemy they see, which is how armies get lured under towers. A stance stops that: Defensive lets them follow an enemy a short way and then walk back to their post, Hold position keeps them on the spot, hitting only what comes within reach. Patrol sends them to and fro between two points; hold Shift and click on, and they walk a route of as many as twelve points out and back, or round and round if the last Shift+click is where the route began. The same three stance buttons on a Barracks, an Archery Yard, a Stable or a Siege Yard set the stance its new soldiers step out with, so that reinforcements wait at the rally point instead of running after the first enemy they see. An order from you always comes first.',
  );
  section(
    basics,
    'Shelter in the Great Hall',
    `A ${BUILDINGS.hall.name} takes ${BUILDINGS.hall.shelter} of your villagers and soldiers on foot inside. Right-click it with them selected, or press G (Take shelter) to send them to the nearest hall with room. Nothing can harm a unit that is inside, and each one inside adds an arrow to every volley of the hall, so a full hall shoots ${(BUILDINGS.hall.shelter ?? 0) + 1} arrows where an empty one shoots one. Riders and siege engines stay outside, and so does a hero.`,
    `When raiders come, select the hall and press Z (Sound the alarm): the villagers within ${ALARM_RANGE} tiles drop their work and run in, the nearest first. Press X (All clear) and everybody comes out, and each villager goes back to the work it left. A click on one of the units in the hall's panel sends out only that one. The price is the work they are not doing, and a hall is no fortress: a full one sees off a raid, but rams or a real army still bring it down, and when it falls whoever was inside is out in the open. The number at the end of a hall's bar says how many are inside, yours or an enemy's.`,
    'A villager sent at a damaged hall with a right-click mends it instead, as always: G and the alarm send it inside whatever state the hall is in. Bots do not shelter their people.',
  );
  section(
    basics,
    'Walls and gates',
    `Villagers can close ground off. On the military tab of the build menu, choose the ${BUILDINGS.palisade.name} (${AGE_NAMES[BUILDINGS.palisade.age]}) or the ${BUILDINGS.wall.name} (${AGE_NAMES[BUILDINGS.wall.age]}) and drag: a segment goes on every free tile from where you press to where you let go, and the pointer shows how many and what they cost. Trees, water and buildings on the line become part of the barrier. A ${BUILDINGS.palisade.name.toLowerCase()} is cheap and falls quickly; a ${BUILDINGS.wall.name.toLowerCase()} shrugs off blades and arrows and wants rams or catapults.`,
    `A ${BUILDINGS.gate.name} lets your team through and nobody else. Place it in a gap, or on a finished segment of yours to replace it. Soldiers leave walls alone until one is in their way: order an attack-move into a walled town and they break in by themselves. Walls and gates do not keep you in the game once your other buildings are gone.`,
  );
  section(
    basics,
    'Waystones',
    'Ancient standing stones dot the map. Keep units beside one, with no enemy near, and it becomes yours: it trickles gold and reveals the land around it. Enemies can take it back the same way.',
  );
  section(
    basics,
    'The great beast',
    `In a match with the great beast, the ${UNITS[BEAST].name} sleeps inside a ring of standing stones round the Waystone at the middle of the map, and wakes ${BEAST_WAKE / 60} minutes in. The chip in the top bar tells everyone when it wakes and how it is; a click on it looks at the lair.`,
    'Awake, it harms nobody until someone orders an attack on it, and it can be fought only from inside the ring: archers have to step in too. Wounded, it goes for whoever is nearest inside the ring, it outruns a horse, and it never leaves the ring. Once nobody is left inside it walks back to its place and mends fast, and when it is whole again the fight so far counts for nothing. So come with an army, not a raiding party, and stay until it is done.',
    `When it falls, the team that did most of the damage (not the one that struck last) is paid ${beastBounty(0)} food and ${beastBounty(0)} gold for each of its players. Until the beast returns, ${BEAST_RETURN / 60} minutes later, that team's soldiers also mend ${Math.round(MEND_SHARE * 100)}% of their health a second once they have been out of battle for a while. A fight with it is shown to everyone, so expect company.`,
    `The beast is as big as the teams of the match, and it comes back awake, tougher and worth more every time. In a 4v4 it has ${beastHp(4, 0)} health the first time, ${beastHp(4, 1)} the second and ${beastHp(4, 2)} the third, and pays ${beastBounty(1)} and then ${beastBounty(2)} of each a player. A 2v2 begins with a beast of ${beastHp(2, 0)} and a duel with one of ${beastHp(1, 0)}. The chip in the top bar always says what the beast has and what it pays.`,
    'Bots weigh it up as a team of people would. Easy bots never go for it. From Medium up they go when their armies together are enough, gather beside the ring first, and walk away from a fight that is lost. Hard and Brutal bots go only when the enemy could not take the kill from them, and they march on the lair when an enemy team fights the beast with too few soldiers to hold them off as well. Allied bots tell you when they gather for it. Send your own soldiers at the beast first and they come straight in, if your armies together are enough.',
  );
  section(
    basics,
    'Guarded camps',
    `In a match with guarded camps, every player has a den beside their base, inside a ring of stones, where ${CAMP_GUARDS} ${UNITS[GUARD].name}s guard a hoard. On the maps set in the trees a path leads to it from your hall. Your chip in the top bar and the minimap show how your camp stands; a click on the chip looks at it.`,
    'The guards go for nobody who has not gone for them, and they can be fought only from inside the ring: archers have to step in too. Once one is wounded they all fight whoever stands inside the ring, the nearest first. They never leave the ring, and they are faster than anything you can train, so nothing leads them a dance. When nobody is left inside they go back to their places and mend within seconds; a guard that has fallen stays fallen.',
    `When the last guard falls, the one player whose soldiers did most of the damage in that fight (not a team, and not the one who struck last) has the hoard: ${CAMP_PRIZE} food and ${CAMP_PRIZE} gold. Whoever walks away before the end has no claim: once the guards have mended, what was done to them is forgotten. ${CAMP_RETURN / 60} minutes later the guards are back, and the hoard with them, the same every time. Anybody may clear anybody's camp, so keep an eye on yours.`,
    'Eight of your first soldiers can clear a camp and will lose some of their number; ten or more, or better soldiers, lose next to nobody. A handful is not enough, and neither are archers without soldiers in front of them. Send them in together: soldiers who arrive one by one are beaten one by one. Easy bots leave their camps alone. From Medium up a bot clears the camp beside its own base once the soldiers it has at home are enough: it gathers them outside the ring first, and it calls them home if its town or an ally\'s comes under attack.',
  );
  section(
    basics,
    'Heroes',
    `A match can be set up with heroes; it has none unless the host ticks the box, and Keepfall never has them. Then every player starts with one hero beside their Great Hall, on the side away from the middle of the map, of the class chosen in their row before the match. A hero is a single strong unit: it takes the orders every soldier takes, it needs no housing, and anybody can see it and fight it. Nobody takes it for one of the crowd: it is half as tall again as a soldier, it stands on a mark and in a light of its owner's colour, and over its head it carries a crowned disc with its level beside its health, with a white pointer over your own. On the minimap a hero is a star of four points, and yours has a ring that beats round it.`,
    `It gains experience when its team kills something within ${HERO_XP_RANGE} tiles of it: one point for every ${HERO_XP_PER.soldier} food, wood and gold an enemy soldier cost and one for every ${HERO_XP_PER.worker} a villager cost (so an army teaches a hero far more than a raid on the fields does), ${HERO_XP_GUARD} for a camp guard, and ${HERO_XP_HERO} for an enemy hero with ${HERO_XP_HERO_LEVEL} more for every level it has. Buildings give none, and heroes of one team that are both near share it. The great beast is a team's prize, and its experience goes the way of its reward: every hero at the lair of the team that did most of the damage gains ${heroBeastXp(0)}, whoever struck last, and ${heroBeastXp(1)} and ${heroBeastXp(2)} from the beasts that return. Experience makes levels, and the levels have no end: the second takes ${HERO_XP_FIRST} experience, and every level after it ${HERO_XP_STEP} more than the one before. Every level adds ${Math.round(HERO_HP_GROWTH * 100)}% of the hero's first health and ${Math.round(HERO_ATK_GROWTH * 100)}% of its first attack, and at levels ${SKILL_LEVELS} it learns the next skill of its class. A skill is steady: it holds all the time and nothing has to be pressed, so a hero is led like any other unit. Select a hero, yours or anybody's, to see its level and what it has learned.`,
    el('ul', null, HERO_KEYS.map((k) => el('li', null, `${UNITS[k].name} (${HEROES[k].role.toLowerCase()}). ${HEROES[k].desc} ${HEROES[k].skills.map((sk) => `${sk.name}, level ${sk.level}: ${sk.desc}`).join(' ')}`))),
    `Out of a fight for ${HERO_REST} seconds, a hero mends ${Math.round(HERO_MEND * 100)}% of its health a second by itself. When it falls it is gone for ${heroWait(1) / 60} minutes, and ${HERO_WAIT_LEVEL} seconds longer for every level it has; then it is back where it started, beside your Great Hall, with the level and the experience it had. Whoever felled it gains experience for it. That is a long time without it, so bring your hero where your soldiers are, to your camp and to the beast, and pull it back when it is hurt. A hero of the first level that goes to a camp alone does not come back.`,
    'Bots have heroes too, of the class of their seat unless the host gives them another. A bot keeps its hero with its soldiers: it comes along to the camp, to the beast and on every attack. From Medium up a bot also looks after it: the hero waits for the soldiers it has got ahead of, keeps behind them in a fight if it shoots, and walks out of a fight when it is hurt or outmatched, to mend and come back. So a bot\'s hero has to be cut off or brought down fast. An Easy bot\'s hero stays to the end of every fight.',
    'From Medium up a bot also goes for your hero. When the soldiers it has near your hero could bring it down within a few seconds, they turn on it: archers that have it in range, blades that are a few steps away, and riders from further off. A Medium bot only finishes a hero that is nearly down; Hard and Brutal bots also go for one that a few volleys would bring down. So a hurt hero near an enemy army is in danger, and a whole one that walks into an army alone is too: take it out of their reach in time, and they let it go. An Easy bot never picks a hero out.',
    'The chip in the top bar shows your hero\'s level and health, or the time until it is back: click it, or press the key left of 1, to select your hero, and once more to look at it. Hold Tab to see everybody\'s heroes: their classes, their levels, and when the fallen ones return.',
  );
  section(
    basics,
    'Other ways to win',
    'A match can be set up with two more endings; both are off unless chosen in the match settings. Concord victory: a team that holds more than half of the Waystones starts a countdown that everyone sees, and wins when it runs out. Break that hold even for a moment and the countdown is off; it starts from the top if they get it back. The answer is to take a Waystone from them.',
    'Time limit: when the time is up, the team with the best score wins, and equal scores are a draw. Score counts what you destroyed, built, trained, gathered and researched, your age, your people and buildings, and the Waystones you hold. The last ten minutes are counted down beside the game clock.',
  );
  section(
    basics,
    'Market and tribute',
    `From the ${AGE_NAMES[BUILDINGS.market.age]} villagers can build a Market. Select it to sell food, wood or stone for gold (Q, W, E) or to buy them with gold (A, S, D), ${MARKET_LOT} at a time; hold Shift to trade ${MARKET_MAX_LOTS} lots. The whole match shares one set of prices: every sale lowers a price, every purchase raises it, and the market keeps a cut both ways, so it is a way out of a shortage, not an income.`,
    `With a Market you can also send resources to an ally: press Z at the Market and click the amount under their name. ${TRIBUTE_FEE_PCT}% is lost on the road.`,
  );

  // Keepfall gets a page of its own: it changes the goal and leaves out the whole economy.
  const kf = page(MODES.keepfall.name);
  kf.appendChild(el('p', 'muted', MODES.keepfall.desc));
  const kfBuilds = KEEPFALL_BUILDS.map((k) => BUILDINGS[k].name).join(', ');
  section(
    kf,
    'Your fort',
    `Nobody gathers anything. You start inside a fort: four ${BUILDINGS.keep.name}s behind a ring of ${BUILDINGS.wall.name.toLowerCase()}, a ${BUILDINGS.tower.name} on every corner, a gateway toward the middle of the map and a small gate at the back. Your own soldiers and your allies' walk through your gates; to an enemy they are wall.`,
    'Nobody can take their own keeps, gates or towers down, and no new keep can be built: the four you start with are all you get.',
  );
  section(
    kf,
    'Keeps muster by themselves',
    `Each keep sends out a soldier every few seconds, for nothing and without being asked, for as long as it stands. Which soldier is your faction's: ${FACTION_KEYS.map((k) => `${FACTIONS[k].name} the ${UNITS[musterOfFaction(k).unit].name}`).join(', ')}. The setup screen says how often one comes and how many your keeps keep up.`,
    'When you have that many, the keeps wait until some fall, so sitting at home does not make you stronger. Select a keep to set a rally point or the stance its soldiers step out with.',
  );
  section(
    kf,
    'Kills bring the ages',
    `Every enemy soldier you kill counts toward your next age; the top bar shows how many you have and how many you need. Everyone starts in the ${AGE_NAMES[1]}. An age is yours alone, earned by your own kills, and with it your soldiers get the upgrades of that age. So do not feed the enemy: soldiers sent in one at a time are kills handed over.`,
    'Your soldiers gather just outside your gateway unless you say otherwise. When an enemy host stands there, select your keeps and right-click inside the yard: the soldiers then gather behind the walls, under the keeps\' arrows, until there are enough of them to go out together.',
  );
  section(
    kf,
    'Razes bring villagers',
    `Bring down an enemy gate, tower, yard or keep and it counts as a raze (a plain piece of wall does not). In Keepfall every soldier is of some use against a building, so a fight that is won at a gate opens it. After your first raze or two (it depends on your faction) every raze brings ${KEEPFALL_VILLAGERS} villagers to your fort.`,
    `Villagers build ${kfBuilds}: the yards train the soldiers your keeps do not muster, and from the ${AGE_NAMES[UNITS.ram.age]} the ${BUILDINGS.siegeyard.name} makes the ${UNITS.ram.name.toLowerCase()}s that bring a keep down. Nothing has a price. A fort has at most ${KEEPFALL_TOWERS} ${BUILDINGS.tower.name}s.`,
  );
  section(
    kf,
    'How it ends',
    `Each keep shoots a volley of ${BUILDINGS.keep.volley ?? 1} arrows at the enemies in its reach, each at another one, so soldiers do not last in the yard between your four keeps. A keep shrugs off swords and arrows: ${UNITS.ram.name.toLowerCase()}s bring one down in good time, and arrows cannot hurt a ram. A player with no keep left is out, and everything they had goes with them. The last team with a keep wins.`,
  );
  if (!factionCounts('keepfall')) {
    section(
      kf,
      'Factions',
      'A faction decides which soldier your keeps muster, how many kills your ages take and how many razes bring your first villagers. Its bonuses are for the standard game, and none of them counts here.',
    );
  }

  const controls = page('Controls');
  const table = el('table', 'hotkeys');
  for (const [k, d] of HOTKEYS) table.appendChild(el('tr', null, [el('td', 'hk-key', k), el('td', null, d)]));
  controls.appendChild(table);

  const factions = page('Factions');
  factions.appendChild(el('p', null, `Every faction shares the same units and buildings, with its own bonuses.${factionCounts('keepfall') ? '' : ` The bonuses are for the standard game. In ${MODES.keepfall.name} none of them counts: there a faction decides which soldier your keeps muster.`}`));
  const facs = el('div', 'howto-factions');
  for (const k of FACTION_KEYS) {
    const f = FACTIONS[k];
    facs.appendChild(el('div', 'howto-faction', [
      el('div', 'faction-name', [f.name, el('span', 'muted faction-motto', ` “${f.motto}”`)]),
      el('div', 'muted', f.desc),
      el('ul', 'faction-perks', f.perks.map((p) => el('li', null, p))),
    ]));
  }
  factions.appendChild(facs);
  show(0);
  return box;
}

export function showHowTo(root: HTMLElement, onBack: () => void): void {
  const s = screen(root, 'howto-screen');
  const panel = el('div', 'panel wide-panel', [el('h2', 'title', 'How to play'), howToContent(), el('div', 'row panel-foot', [button('Back', '', onBack)])]);
  s.appendChild(panel);
}

/** A simple message screen with one button (used when a screen fails to load). */
export function showMessage(root: HTMLElement, title: string, text: string, onBack: () => void): void {
  const s = screen(root, 'message-screen');
  s.appendChild(el('div', 'panel narrow-panel', [el('h2', 'title', title), el('p', 'muted', text), el('div', 'row panel-foot', [button('Back', '', onBack)])]));
}

// Re-exported so main.ts can keep the settings listener alive without importing settings itself.
export { onSettings };
