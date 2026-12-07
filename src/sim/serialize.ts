// Snapshot save/load. A snapshot is the complete plain game state as a JSON
// string; it is used to bring a late-joining or desynced client back in
// step, and can double as a save game. The runtime (state.rt) is never
// serialised: it is rebuilt by initRuntime().

import { GameState, initRuntime } from './state';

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

export function serializeState(state: GameState): string {
  const { rt, map, ...rest } = state;
  void rt;
  return JSON.stringify({
    ...rest,
    map: {
      ...map,
      terrain: b64encode(map.terrain),
      resT: b64encode(map.resT),
      resA: b64encode(new Uint8Array(map.resA.buffer, map.resA.byteOffset, map.resA.byteLength)),
    },
  });
}

export function deserializeState(json: string): GameState {
  const raw = JSON.parse(json);
  const resA8 = b64decode(raw.map.resA);
  const state: GameState = {
    ...raw,
    map: {
      ...raw.map,
      terrain: b64decode(raw.map.terrain),
      resT: b64decode(raw.map.resT),
      resA: new Uint16Array(resA8.buffer, resA8.byteOffset, resA8.byteLength / 2),
    },
    rt: null as any,
  };
  state.events = [];
  initRuntime(state);
  return state;
}
