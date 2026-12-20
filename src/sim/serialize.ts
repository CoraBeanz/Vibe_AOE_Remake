// Snapshot save/load. A snapshot is the complete plain game state as a JSON
// string; it is used to bring a late-joining or desynced client back in
// step, and can double as a save game. The runtime (state.rt) is never
// serialised: it is rebuilt by initRuntime().

import { BEAST_TEAM } from './constants';
import { marketStart } from './market';
import { GameState, initRuntime } from './state';
import { noBeast } from './wilds';

function b64encode(bytes: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH) as any);
  return btoa(s);
}

function b64decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 16-bit values as bytes, low byte first, whatever the byte order of the machine. */
function u16ToBytes(a: Uint16Array): Uint8Array {
  const out = new Uint8Array(a.length * 2);
  for (let i = 0; i < a.length; i++) {
    out[i * 2] = a[i] & 255;
    out[i * 2 + 1] = a[i] >> 8;
  }
  return out;
}

function bytesToU16(b: Uint8Array): Uint16Array {
  const out = new Uint16Array(b.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = b[i * 2] | (b[i * 2 + 1] << 8);
  return out;
}

export function serializeState(state: GameState): string {
  const { rt, map, ...rest } = state;
  void rt;
  return JSON.stringify({
    ...rest,
    map: {
      ...map,
      terrain: b64encode(map.terrain),
      resT: b64encode(map.resT),
      resA: b64encode(u16ToBytes(map.resA)),
    },
  });
}

export function deserializeState(json: string): GameState {
  const raw = JSON.parse(json);
  const state: GameState = {
    ...raw,
    map: {
      ...raw.map,
      terrain: b64decode(raw.map.terrain),
      resT: b64decode(raw.map.resT),
      resA: bytesToU16(b64decode(raw.map.resA)),
    },
    rt: null as any,
  };
  state.events = [];
  // A snapshot from before Concord and Sundown existed: both rules off, nothing counted down.
  if (typeof state.wonBy !== 'number') state.wonBy = 0;
  if (state.concord === null || typeof state.concord !== 'object') state.concord = { team: -1, since: 0 };
  if (typeof state.config.concord !== 'number') state.config.concord = 0;
  if (typeof state.config.timeLimit !== 'number') state.config.timeLimit = 0;
  // A snapshot from before there were modes is a standard match.
  if (typeof state.config.mode !== 'string') state.config.mode = 'standard';
  // A snapshot from before the market existed: prices start where a new match starts them.
  if (!Array.isArray(state.market) || state.market.length !== marketStart().length) state.market = marketStart();
  // A snapshot from before Keepfall's ages followed the first player there: nobody is on record as first.
  if (!Array.isArray(state.kfAges) || state.kfAges.length !== 3) state.kfAges = [0, 0, 0];
  // A snapshot from before there were wilds: no beast on the map.
  if (typeof state.config.wilds !== 'boolean') state.config.wilds = false;
  if (state.beast === null || typeof state.beast !== 'object' || !Array.isArray(state.beast.dmg)) state.beast = noBeast();
  // A snapshot from before the beast was as big as the teams: the beast of a match of teams of four.
  if (typeof state.beast.size !== 'number') state.beast.size = BEAST_TEAM;
  // A snapshot from before there were guarded camps: none on the map.
  if (typeof state.config.camps !== 'boolean') state.config.camps = false;
  if (!Array.isArray(state.camps)) state.camps = [];
  // A snapshot from before regents existed: nobody's seat is held by one.
  for (const p of state.players) if (typeof p.regent !== 'boolean') p.regent = false;
  // A snapshot from before there were heroes: nobody has one.
  if (typeof state.config.heroes !== 'boolean') state.config.heroes = false;
  for (const p of state.players) if (p.hero === undefined) p.hero = null;
  // A snapshot from before units could shelter in a building: nobody is inside anything.
  for (const e of state.ents) if (!Array.isArray(e.gar)) e.gar = [];
  initRuntime(state);
  return state;
}
