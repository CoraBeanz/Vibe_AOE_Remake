// Wire protocol between the browser and the game server (server/).
//
// Transport: one WebSocket at /ws carrying JSON text frames. Every frame is
// an object with a string `t` (the message type). This file is the single
// source of truth for both sides: the message types, the room/lobby state
// shape, the limits, and the validators the server runs on everything a
// client sends.
//
// Model in one paragraph (see docs/ARCHITECTURE.md for the long version):
// the server runs the real simulation at TICK_RATE. Clients send commands
// (`cmd`); the server validates them, tags them with the sender's player id
// and applies them at its next tick, then broadcasts that tick's commands
// (`tick`). Every client steps an identical simulation from those bundles.
// Every HASH_EVERY ticks a client reports its state hash (`hash`); if it
// differs from the server's, the server sends that client a full snapshot
// (`game`) to put it back in step. The same `game` message starts a match,
// lets a spectator in mid-game and restores a reconnecting player.
//
// ADDING A SIMULATION COMMAND: the server drops any command that
// validateCommand() below does not know. When you add a variant to
// `Command` in src/sim/commands.ts, add its case here too.

import { BUILDINGS, CONCORD_CHOICES, FACTION_KEYS, HERO_KEYS, MAP_TYPES, MAX_QUEUE, MODES, TECHS, TIME_LIMIT_CHOICES, UNITS } from '../sim';
import type { Command } from '../sim';
import { isTradable, MARKET_MAX_LOTS, TRIBUTE_MAX, TRIBUTE_STEP } from '../sim';

/** Bump when a message changes shape. Clients with another version are told to refresh. */
export const PROTOCOL_VERSION = 10;

export const MAX_SEATS = 8;
export const MAX_SPECTATORS = 8;
/** Clients report a state hash whenever state.tick is a multiple of this. */
export const HASH_EVERY = 20;
/** Longest id list accepted in one command. */
export const MAX_IDS = 400;
export const MAX_NAME = 20;
export const MAX_CHAT = 200;
export const ROOM_CODE_LEN = 5;
/** Room codes use consonants only: nothing that reads as a word, no look-alike letters. */
export const CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ';
export const MAX_TEAMS = 8;
export const POP_CAPS = [100, 150, 200, 250];
/** Selectable map sizes in tiles per side; 0 = automatic from the player count. */
export const MAP_SIZES = [0, 96, 120, 144, 168, 200];
export const START_RES_NAMES = ['Low', 'Standard', 'High'];
/** Names given to bot seats, by seat index. */
export const BOT_NAMES = ['Aldric', 'Brenna', 'Corwin', 'Delphine', 'Edric', 'Fenna', 'Garrick', 'Hesper'];
/** Faction value meaning "pick one for me when the match starts". */
export const RANDOM = 'random';

// ---------------------------------------------------------------------------
// Room (lobby) state, as broadcast to everyone in the room
// ---------------------------------------------------------------------------

export type SeatKind = 'open' | 'closed' | 'human' | 'bot';

export interface SeatState {
  kind: SeatKind;
  /** Member id of the human sitting here, else 0. */
  id: number;
  /** Display name of the human or bot, '' for an empty seat. */
  name: string;
  /** 1..MAX_TEAMS. */
  team: number;
  /** PLAYER_COLORS slot, unique among the eight seats. */
  color: number;
  /** A FACTIONS key, or RANDOM. */
  faction: string;
  /** The class of the seat's hero, a HEROES key: what it plays in a match with heroes (the room's `heroes` setting). */
  hero: string;
  /** Bot level 1..4 (AI_NAMES index); kept while the seat is not a bot so it can be restored. */
  level: number;
  ready: boolean;
  /** Human seats: false while the player's connection is down. */
  conn: boolean;
}

export interface RoomConfig {
  /** A MAP_TYPES key, or RANDOM. */
  map: string;
  /** One of MAP_SIZES. */
  mapSize: number;
  /** 0 low, 1 standard, 2 high. */
  startRes: number;
  /** One of POP_CAPS. */
  popCap: number;
  reveal: boolean;
  /** 0 = a new random seed every match. */
  seed: number;
  /** Concord victory: minutes a team must hold most waystones, one of CONCORD_CHOICES (0 = off). */
  concord: number;
  /** Time limit in minutes, one of TIME_LIMIT_CHOICES (0 = none). */
  timeLimit: number;
  /** Game mode: a key of MODES ('standard' or 'keepfall'). */
  mode: string;
  /** The wilds: the great beast in its lair at the middle of the map. Keepfall has none whatever this says. */
  wilds: boolean;
  /** The guarded camps: a den with its guards for every player. Keepfall has none whatever this says. */
  camps: boolean;
  /** Heroes: one for every player, of the class its seat says. Off unless the host asks; Keepfall has none whatever this says. */
  heroes: boolean;
}

export interface SpectatorState {
  id: number;
  name: string;
  conn: boolean;
}

export interface RoomState {
  code: string;
  phase: 'lobby' | 'playing';
  /** Member id of the host. */
  host: number;
  seats: SeatState[];
  specs: SpectatorState[];
  cfg: RoomConfig;
  /** Counts matches played in this room; identifies the current one. */
  match: number;
}

export function defaultRoomConfig(): RoomConfig {
  return {
    map: 'steppe', mapSize: 0, startRes: 1, popCap: 200, reveal: false, seed: 0, concord: 0, timeLimit: 0, mode: 'standard', wilds: true, camps: true,
    heroes: false,
  };
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export type CfgKey = keyof RoomConfig;
export type SeatProp = 'team' | 'faction' | 'color' | 'level' | 'hero';

/** Client -> server. */
export type ClientMsg =
  /** First message on a socket: open a new room and become its host. `build` is the client bundle's file name. */
  | { t: 'create'; v: number; name: string; build?: string }
  /**
   * First message on a socket: enter a room. With `token` the server restores
   * that member's seat; `soft` marks a token that came from another tab's
   * storage and must not displace a live connection. `view` = "put me straight
   * into the running match if there is one".
   */
  | { t: 'join'; v: number; name: string; room: string; token?: string; soft?: boolean; view?: boolean; build?: string }
  | { t: 'leave' }
  /** Host: make an empty or bot seat open, closed or a bot. */
  | { t: 'seat'; seat: number; kind: 'open' | 'closed' | 'bot'; level?: number }
  /** Move myself to an open seat, or to the spectators with seat -1. */
  | { t: 'sit'; seat: number }
  /** Change a seat's team, faction, colour, bot level or hero class. Own seat, or any seat for the host. */
  | { t: 'set'; seat: number; k: SeatProp; v: number | string }
  | { t: 'ready'; on: boolean }
  /** Host: change a room setting. */
  | { t: 'cfg'; k: CfgKey; v: number | string | boolean }
  /** Host: turn every open seat into a bot of this level, or with level 0 remove every bot. */
  | { t: 'fill'; level: number }
  /** Host: deal the occupied seats into two even teams at random. */
  | { t: 'shuffle' }
  /** Host: remove a member from the room (lobby only). */
  | { t: 'kick'; id: number }
  | { t: 'start' }
  | { t: 'chat'; text: string; allies?: boolean }
  /** A simulation command from this client's player. */
  | { t: 'cmd'; c: Command }
  /** State hash after tick n. */
  | { t: 'hash'; n: number; h: number }
  | { t: 'pause'; on: boolean }
  /** Point at a place on the map (in tiles) for the sender's team. Like allied chat, it never touches the simulation. */
  | { t: 'signal'; x: number; y: number }
  /** on: send me the running match (a `game` snapshot, then ticks). off: stop sending ticks. */
  | { t: 'view'; on: boolean }
  /** Latency probe; answered with `pong` carrying the same id. */
  | { t: 'ping'; id: number };

export type ErrorCode =
  | 'version' // client and server builds differ: refresh
  | 'notfound' // no such room
  | 'full' // room has no free seat or spectator place
  | 'busy' // server is at capacity
  | 'kicked'
  | 'replaced' // this seat was taken over by another connection of the same player
  | 'denied' // the action is not allowed (not host, wrong phase, ...)
  | 'rate' // too many messages
  | 'failed'; // the server could not do it (for example the match could not be created)

/** Server -> client. */
export type ServerMsg =
  | { t: 'welcome'; id: number; token: string; room: RoomState }
  | { t: 'room'; room: RoomState }
  /** `fatal` errors are followed by the server closing the socket; do not reconnect. */
  | { t: 'error'; code: ErrorCode; msg: string; fatal?: boolean }
  /** `from` is '' for notices from the server itself. `color` is a PLAYER_COLORS slot or -1. */
  | { t: 'chat'; from: string; text: string; color: number; allies?: boolean }
  /**
   * Enter or re-enter match `match` from this snapshot (serializeState). Sent
   * at match start, to late spectators, after a reconnect and to repair a
   * desync. `you` is the receiver's player index or -1 for a spectator.
   * `startIn` = milliseconds until the first tick when the match has not begun.
   */
  | { t: 'game'; match: number; you: number; snap: string; paused: boolean; by: string; startIn: number }
  /** Tick n was executed with these commands, as [player, command] pairs in order. */
  | { t: 'tick'; n: number; c?: [number, Command][] }
  | { t: 'pause'; on: boolean; by: string }
  /** Player `p` (an index into state.players, always on the receiver's team) points at this place on the map. */
  | { t: 'signal'; p: number; x: number; y: number }
  /** The match has a result (state.winner). The room returns to its lobby shortly after. */
  | { t: 'over'; winner: number }
  | { t: 'pong'; id: number };

export type GameMsg = Extract<ServerMsg, { t: 'game' }>;
export type TickMsg = Extract<ServerMsg, { t: 'tick' }>;
export type ChatMsg = Extract<ServerMsg, { t: 'chat' }>;
export type SignalMsg = Extract<ServerMsg, { t: 'signal' }>;

// ---------------------------------------------------------------------------
// Validation (runs on the server for every client frame)
// ---------------------------------------------------------------------------

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isInt(v: unknown, lo: number, hi: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
}

/** A finite coordinate. The simulation clamps to the map; this only keeps junk out. */
function isCoord(v: unknown): v is number {
  return typeof v === 'number' && v === v && v >= -100000 && v <= 100000;
}

const MAX_ID = 0x7fffffff;
const MAX_TILE = 1 << 26;

function idList(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_IDS) return null;
  const out: number[] = new Array(v.length);
  for (let i = 0; i < v.length; i++) {
    const id = v[i];
    if (!isInt(id, 1, MAX_ID)) return null;
    out[i] = id;
  }
  return out;
}

function own(table: object, key: unknown): key is string {
  return typeof key === 'string' && Object.hasOwn(table, key);
}

/**
 * Return a clean copy of a simulation command, or null when it is not a
 * well-formed one. Only known fields survive, so nothing a client invents is
 * relayed to the other players. This checks shape, not legality: ownership,
 * costs and so on are the simulation's job (applyCommand).
 */
export function validateCommand(v: unknown): Command | null {
  if (!isObj(v) || typeof v.t !== 'string') return null;
  switch (v.t) {
    case 'move': {
      const ids = idList(v.ids);
      if (!ids || !isCoord(v.x) || !isCoord(v.y)) return null;
      const c: Command = { t: 'move', ids, x: v.x, y: v.y };
      if (v.am === true) c.am = true;
      if (v.q === true) c.q = true;
      return c;
    }
    case 'attack':
    case 'farm':
    case 'assist': {
      const ids = idList(v.ids);
      if (!ids || !isInt(v.id, 1, MAX_ID)) return null;
      const c: Extract<Command, { t: 'attack' | 'farm' | 'assist' }> = { t: v.t, ids, id: v.id };
      if (v.q === true) c.q = true;
      return c;
    }
    case 'gather': {
      const ids = idList(v.ids);
      if (!ids || !isInt(v.tile, 0, MAX_TILE)) return null;
      const c: Command = { t: 'gather', ids, tile: v.tile };
      if (v.q === true) c.q = true;
      return c;
    }
    case 'build': {
      const ids = idList(v.ids);
      if (!ids || !own(BUILDINGS, v.type) || !isInt(v.tx, 0, 4096) || !isInt(v.ty, 0, 4096)) return null;
      const c: Command = { t: 'build', ids, type: v.type, tx: v.tx, ty: v.ty };
      if (v.q === true) c.q = true;
      return c;
    }
    case 'wall': {
      const ids = idList(v.ids);
      // Only the segments that are laid as a line (the simulation checks the age and the rest).
      if (!ids || !own(BUILDINGS, v.type) || !BUILDINGS[v.type].wall || BUILDINGS[v.type].gate) return null;
      if (!isInt(v.x0, 0, 4096) || !isInt(v.y0, 0, 4096) || !isInt(v.x1, 0, 4096) || !isInt(v.y1, 0, 4096)) return null;
      const c: Command = { t: 'wall', ids, type: v.type, x0: v.x0, y0: v.y0, x1: v.x1, y1: v.y1 };
      if (v.q === true) c.q = true;
      return c;
    }
    case 'stop':
    case 'delete': {
      const ids = idList(v.ids);
      return ids ? { t: v.t, ids } : null;
    }
    case 'garrison': {
      // Units into one of the sender's buildings (the simulation checks whose they are and whether there is room).
      const ids = idList(v.ids);
      if (!ids || !isInt(v.id, 1, MAX_ID)) return null;
      const c: Command = { t: 'garrison', ids, id: v.id };
      if (v.q === true) c.q = true;
      return c;
    }
    case 'eject': {
      // Everybody out of the listed buildings, or the one unit named.
      const ids = idList(v.ids);
      if (!ids) return null;
      const c: Command = { t: 'eject', ids };
      if (v.unit !== undefined) {
        if (!isInt(v.unit, 1, MAX_ID)) return null;
        c.unit = v.unit;
      }
      return c;
    }
    case 'muster': {
      // Keepfall: what the sender's keeps muster (the simulation checks the mode, the keeps and the age).
      const ids = idList(v.ids);
      return ids && own(UNITS, v.unit) ? { t: 'muster', ids, unit: v.unit } : null;
    }
    case 'raise':
      // Keepfall: found a keep on a whole tile.
      return isInt(v.tx, 0, 4096) && isInt(v.ty, 0, 4096) ? { t: 'raise', tx: v.tx, ty: v.ty } : null;
    case 'patrol': {
      const ids = idList(v.ids);
      if (!ids || !isCoord(v.x) || !isCoord(v.y)) return null;
      const c: Command = { t: 'patrol', ids, x: v.x, y: v.y };
      if (v.q === true) c.q = true;
      return c;
    }
    case 'stance': {
      const ids = idList(v.ids);
      // 0 aggressive, 1 defensive, 2 hold position (STANCE_* in src/sim/state.ts).
      if (!ids || !isInt(v.s, 0, 2)) return null;
      return { t: 'stance', ids, s: v.s };
    }
    case 'train': {
      const ids = idList(v.ids);
      if (!ids || !own(UNITS, v.unit)) return null;
      return { t: 'train', ids, unit: v.unit };
    }
    case 'research':
      if (!isInt(v.id, 1, MAX_ID) || !own(TECHS, v.tech)) return null;
      return { t: 'research', id: v.id, tech: v.tech };
    case 'cancel':
      if (!isInt(v.id, 1, MAX_ID) || !isInt(v.idx, 0, MAX_QUEUE)) return null;
      return { t: 'cancel', id: v.id, idx: v.idx };
    case 'rally': {
      const ids = idList(v.ids);
      if (!ids || !isCoord(v.x) || !isCoord(v.y)) return null;
      const c: Command = { t: 'rally', ids, x: v.x, y: v.y };
      if (v.tile !== undefined) {
        if (!isInt(v.tile, 0, MAX_TILE)) return null;
        c.tile = v.tile;
      }
      if (v.target !== undefined) {
        if (!isInt(v.target, 0, MAX_ID)) return null;
        c.target = v.target;
      }
      return c;
    }
    case 'trade': {
      // Food, wood or stone at one of the sender's markets; the simulation checks the market itself.
      if (!isInt(v.id, 1, MAX_ID) || !isTradable(v.res) || typeof v.buy !== 'boolean') return null;
      const c: Command = { t: 'trade', id: v.id, res: v.res, buy: v.buy };
      if (v.n !== undefined) {
        if (!isInt(v.n, 1, MARKET_MAX_LOTS)) return null;
        c.n = v.n;
      }
      return c;
    }
    case 'tribute':
      if (!isInt(v.to, 0, MAX_SEATS - 1) || !isInt(v.res, 0, 3)) return null;
      if (!isInt(v.amount, TRIBUTE_STEP, TRIBUTE_MAX) || v.amount % TRIBUTE_STEP !== 0) return null;
      return { t: 'tribute', to: v.to, res: v.res, amount: v.amount };
    case 'resign':
      return { t: 'resign' };
    case 'regent':
      // Refused on purpose, the one command that is: a bot taking over a seat
      // (or leaving it) is the server's decision when a connection drops or
      // comes back, and the server queues it itself. A client that could send
      // it would play its seat with a bot's help, or switch an ally's off.
      // Clients still run it when it comes in a tick from the server: the
      // commands of a tick are not checked here on their way in.
      return null;
    default:
      return null;
  }
}

// Control characters, zero-width characters, bidirectional overrides and
// other invisible formatting that could be used to spoof names or chat.
const INVISIBLE = new RegExp(
  '[' +
    [
      [0x0000, 0x001f], // C0 controls
      [0x007f, 0x009f], // DEL and C1 controls
      [0x00ad, 0x00ad], // soft hyphen
      [0x061c, 0x061c], // Arabic letter mark
      [0x115f, 0x1160], // Hangul fillers
      [0x17b4, 0x17b5], // Khmer invisible vowels
      [0x180b, 0x180e], // Mongolian variation selectors
      [0x200b, 0x200f], // zero-width characters and direction marks
      [0x2028, 0x202f], // line/paragraph separators, bidirectional overrides
      [0x2060, 0x206f], // word joiner, invisible operators, bidirectional isolates
      [0x3164, 0x3164], // Hangul filler
      [0xfe00, 0xfe0f], // variation selectors
      [0xfeff, 0xfeff], // byte order mark
      [0xffa0, 0xffa0], // halfwidth Hangul filler
      [0xfff0, 0xffff], // specials
    ]
      .map(([a, b]) => `\\u${a.toString(16).padStart(4, '0')}-\\u${b.toString(16).padStart(4, '0')}`)
      .join('') +
    ']',
  'g',
);

/** Strip invisible characters, collapse whitespace, trim, and cut to `max` code points. */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  let s = v.length > max * 8 ? v.slice(0, max * 8) : v;
  const wf = (s as unknown as { toWellFormed?: () => string }).toWellFormed;
  if (typeof wf === 'function') s = wf.call(s);
  s = s.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
  const cps = Array.from(s);
  if (cps.length > max) s = cps.slice(0, max).join('').trim();
  return s;
}

/** A display name, or '' when nothing printable is left. */
export function cleanName(v: unknown): string {
  return cleanText(v, MAX_NAME);
}

/** Normalise what a person typed as a room code; '' when it cannot be one. */
export function cleanCode(v: unknown): string {
  if (typeof v !== 'string' || v.length > 64) return '';
  const s = v.toUpperCase().replace(/[^A-Z]/g, '');
  if (s.length !== ROOM_CODE_LEN) return '';
  for (let i = 0; i < s.length; i++) if (CODE_ALPHABET.indexOf(s[i]) < 0) return '';
  return s;
}

function isToken(v: unknown): v is string {
  return typeof v === 'string' && v.length >= 16 && v.length <= 64 && /^[A-Za-z0-9_-]+$/.test(v);
}

function cleanBuild(v: unknown): string {
  return typeof v === 'string' && v.length <= 80 && /^[\w.-]*$/.test(v) ? v : '';
}

function seatIndex(v: unknown): v is number {
  return isInt(v, 0, MAX_SEATS - 1);
}

/**
 * Parse and validate one client frame. Returns a clean message containing
 * only known fields, or null when the frame is not acceptable. Never throws.
 */
export function parseClientMsg(raw: string): ClientMsg | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || typeof v.t !== 'string') return null;
  switch (v.t) {
    case 'create': {
      const name = cleanName(v.name);
      if (!isInt(v.v, 0, 1e6) || !name) return null;
      return { t: 'create', v: v.v, name, build: cleanBuild(v.build) };
    }
    case 'join': {
      const name = cleanName(v.name);
      const room = cleanCode(v.room);
      if (!isInt(v.v, 0, 1e6) || !name || !room) return null;
      const m: ClientMsg = { t: 'join', v: v.v, name, room, build: cleanBuild(v.build), view: v.view !== false };
      if (v.token !== undefined) {
        if (!isToken(v.token)) return null;
        m.token = v.token;
        if (v.soft === true) m.soft = true;
      }
      return m;
    }
    case 'leave':
      return { t: 'leave' };
    case 'seat': {
      if (!seatIndex(v.seat)) return null;
      if (v.kind === 'bot') {
        if (v.level !== undefined && !isInt(v.level, 1, 4)) return null;
        return { t: 'seat', seat: v.seat, kind: 'bot', level: v.level as number | undefined };
      }
      if (v.kind === 'open' || v.kind === 'closed') return { t: 'seat', seat: v.seat, kind: v.kind };
      return null;
    }
    case 'sit':
      return isInt(v.seat, -1, MAX_SEATS - 1) ? { t: 'sit', seat: v.seat } : null;
    case 'set': {
      if (!seatIndex(v.seat)) return null;
      switch (v.k) {
        case 'team':
          return isInt(v.v, 1, MAX_TEAMS) ? { t: 'set', seat: v.seat, k: 'team', v: v.v } : null;
        case 'color':
          return isInt(v.v, 0, MAX_SEATS - 1) ? { t: 'set', seat: v.seat, k: 'color', v: v.v } : null;
        case 'level':
          return isInt(v.v, 1, 4) ? { t: 'set', seat: v.seat, k: 'level', v: v.v } : null;
        case 'faction':
          return v.v === RANDOM || (typeof v.v === 'string' && FACTION_KEYS.indexOf(v.v) >= 0)
            ? { t: 'set', seat: v.seat, k: 'faction', v: v.v }
            : null;
        case 'hero':
          return typeof v.v === 'string' && HERO_KEYS.indexOf(v.v) >= 0 ? { t: 'set', seat: v.seat, k: 'hero', v: v.v } : null;
        default:
          return null;
      }
    }
    case 'ready':
      return typeof v.on === 'boolean' ? { t: 'ready', on: v.on } : null;
    case 'cfg': {
      switch (v.k) {
        case 'map':
          return v.v === RANDOM || own(MAP_TYPES, v.v) ? { t: 'cfg', k: 'map', v: v.v } : null;
        case 'mapSize':
          return typeof v.v === 'number' && MAP_SIZES.indexOf(v.v) >= 0 ? { t: 'cfg', k: 'mapSize', v: v.v } : null;
        case 'startRes':
          return isInt(v.v, 0, 2) ? { t: 'cfg', k: 'startRes', v: v.v } : null;
        case 'popCap':
          return typeof v.v === 'number' && POP_CAPS.indexOf(v.v) >= 0 ? { t: 'cfg', k: 'popCap', v: v.v } : null;
        case 'reveal':
          return typeof v.v === 'boolean' ? { t: 'cfg', k: 'reveal', v: v.v } : null;
        case 'seed':
          return isInt(v.v, 0, 0x7fffffff) ? { t: 'cfg', k: 'seed', v: v.v } : null;
        case 'concord':
          return typeof v.v === 'number' && CONCORD_CHOICES.indexOf(v.v) >= 0 ? { t: 'cfg', k: 'concord', v: v.v } : null;
        case 'timeLimit':
          return typeof v.v === 'number' && TIME_LIMIT_CHOICES.indexOf(v.v) >= 0 ? { t: 'cfg', k: 'timeLimit', v: v.v } : null;
        case 'mode':
          return own(MODES, v.v) ? { t: 'cfg', k: 'mode', v: v.v } : null;
        case 'wilds':
          return typeof v.v === 'boolean' ? { t: 'cfg', k: 'wilds', v: v.v } : null;
        case 'camps':
          return typeof v.v === 'boolean' ? { t: 'cfg', k: 'camps', v: v.v } : null;
        case 'heroes':
          return typeof v.v === 'boolean' ? { t: 'cfg', k: 'heroes', v: v.v } : null;
        default:
          return null;
      }
    }
    case 'fill':
      return isInt(v.level, 0, 4) ? { t: 'fill', level: v.level } : null;
    case 'shuffle':
      return { t: 'shuffle' };
    case 'kick':
      return isInt(v.id, 1, MAX_ID) ? { t: 'kick', id: v.id } : null;
    case 'start':
      return { t: 'start' };
    case 'chat': {
      const text = cleanText(v.text, MAX_CHAT);
      if (!text) return null;
      return v.allies === true ? { t: 'chat', text, allies: true } : { t: 'chat', text };
    }
    case 'cmd': {
      const c = validateCommand(v.c);
      return c ? { t: 'cmd', c } : null;
    }
    case 'hash':
      return isInt(v.n, 0, MAX_ID) && isInt(v.h, 0, 0xffffffff) ? { t: 'hash', n: v.n, h: v.h } : null;
    case 'pause':
      return typeof v.on === 'boolean' ? { t: 'pause', on: v.on } : null;
    case 'signal':
      return isCoord(v.x) && isCoord(v.y) ? { t: 'signal', x: v.x, y: v.y } : null;
    case 'view':
      return typeof v.on === 'boolean' ? { t: 'view', on: v.on } : null;
    case 'ping':
      return isInt(v.id, 0, MAX_ID) ? { t: 'ping', id: v.id } : null;
    default:
      return null;
  }
}
