// State hash for desync detection. Cheap enough to run every second.

import type { GameState } from './state';

/** 32-bit FNV-1a style fold over the gameplay-relevant state. */
export function hashState(state: GameState): number {
  let h = 0x811c9dc5 | 0;
  const mix = (v: number) => {
    h ^= v | 0;
    h = Math.imul(h, 16777619);
  };
  mix(state.tick);
  mix(state.seed);
  mix(state.nextId);
  mix(state.ents.length);
  for (const p of state.players) {
    mix(Math.round(p.res[0] * 16));
    mix(Math.round(p.res[1] * 16));
    mix(Math.round(p.res[2] * 16));
    mix(Math.round(p.res[3] * 16));
    mix(p.pop);
    mix(p.popCap);
    mix(p.age);
    mix(p.defeated ? 1 : 0);
  }
  for (const e of state.ents) {
    mix(e.id);
    mix(e.owner);
    mix(Math.round(e.x * 4096));
    mix(Math.round(e.y * 4096));
    mix(Math.round(e.hp * 64));
    mix(e.carry);
    mix(e.cd);
    mix(e.q.length);
  }
  mix(state.projs.length);
  return h >>> 0;
}
