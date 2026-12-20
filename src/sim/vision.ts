// Fog of war. Vision is derived on demand from the game state and is NOT
// part of the hashed simulation: clients compute it for their own team to
// decide what to draw; the sim itself never reads it.
//
// A team sees what its own units and buildings see, and, once one of its
// players has researched Spies (spies.ts), what its enemies' do as well.

import { K_BUILDING } from './constants';
import { teamSpies } from './spies';
import type { GameState } from './state';
import { statsOf } from './state';

export class Vision {
  readonly w: number;
  readonly h: number;
  /** 1 where the team currently sees the tile. */
  visible: Uint8Array;
  /** 1 where the team has ever seen the tile. */
  explored: Uint8Array;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.visible = new Uint8Array(w * h);
    this.explored = new Uint8Array(w * h);
  }

  revealAll(): void {
    this.visible.fill(1);
    this.explored.fill(1);
  }

  /** Recompute what `team` sees right now. */
  update(state: GameState, team: number): void {
    const { w, h } = this;
    const vis = this.visible;
    const exp = this.explored;
    vis.fill(0);
    const teams = state.rt.teams;
    // With spies out, every player's units and buildings are eyes for this team. (Nobody's are not: the
    // wilds, the waystones nobody holds.)
    const spies = teamSpies(state, team);
    for (const e of state.ents) {
      if (e.owner < 0 || e.dead) continue;
      if (teams[e.owner] !== team && !spies) continue;
      let r = statsOf(state, e).los;
      if (e.k === K_BUILDING) {
        if (!e.built) r = 2;
        r += e.size / 2;
      }
      const cx = e.x;
      const cy = e.y;
      const y0 = Math.max(0, Math.floor(cy - r));
      const y1 = Math.min(h - 1, Math.floor(cy + r));
      const r2 = r * r;
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        const span = Math.sqrt(Math.max(0, r2 - dy * dy));
        const x0 = Math.max(0, Math.floor(cx - span));
        const x1 = Math.min(w - 1, Math.floor(cx + span));
        const row = y * w;
        for (let x = x0; x <= x1; x++) {
          vis[row + x] = 1;
          exp[row + x] = 1;
        }
      }
    }
  }

  isVisible(x: number, y: number): boolean {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) return false;
    return this.visible[ty * this.w + tx] === 1;
  }

  isExplored(x: number, y: number): boolean {
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    if (tx < 0 || ty < 0 || tx >= this.w || ty >= this.h) return false;
    return this.explored[ty * this.w + tx] === 1;
  }
}
