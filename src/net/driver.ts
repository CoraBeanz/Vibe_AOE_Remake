// Drivers advance the simulation and carry the local player's commands to it.
// The client talks to a Driver and does not care whether the game is local
// (single-player, sim runs here at a fixed rate) or networked (ticks and
// commands come from the server; see netdriver.ts).

import { Command, GameConfig, GameState, PlayerCommand, TICK_RATE, createGame, step } from '../sim';

export interface Driver {
  state: GameState;
  /** Player id controlled on this machine, or -1 when spectating. */
  localPlayer: number;
  /** True when the game clock is controlled here (single-player): pause and speed are allowed. */
  readonly local: boolean;
  paused: boolean;
  /** Multiplayer only: the name of whoever paused the match, '' when unknown or not paused. */
  pausedBy?: string;
  speed: number;
  /** Queue a command from the local player. */
  send(c: Command): void;
  /**
   * Advance the simulation up to `nowMs`. Calls `onStep` after every tick so
   * the caller can consume state.events. Returns the interpolation factor
   * (0..1) between the previous tick and the current one, for rendering.
   */
  update(nowMs: number, onStep: (state: GameState) => void): number;
  /** Human-readable connection problem, or '' when fine. */
  status(): string;
  /** Multiplayer only: true when status() reports something that will not mend by waiting (the room is gone, the link is closed). */
  stuck?: boolean;
  dispose(): void;
  /** Multiplayer only: send a chat line to everyone in the game, or with `allies` to the sender's team only. */
  chat?(text: string, allies?: boolean): void;
  /**
   * Multiplayer only: the session sets this to show incoming chat lines.
   * `color` is a PLAYER_COLORS slot, or -1. `from` is '' for notices from the
   * game itself ("Dana lost connection.").
   */
  onChat?: (from: string, text: string, color: number) => void;
  /** Multiplayer only: point at a place on the map (in tiles) for the local player's team. */
  signal?(x: number, y: number): void;
  /** Multiplayer only: the session sets this to show a team mate's (or our own) signal. `player` indexes state.players. */
  onSignal?: (player: number, x: number, y: number) => void;
  /** Multiplayer only: round-trip latency to the server in ms, if known. */
  ping?(): number;
  /**
   * Multiplayer only: ask the server to pause or resume the match for
   * everyone. `paused` then mirrors what the server decided. (In a local
   * game, where `local` is true, set `paused` directly instead.)
   */
  requestPause?(on: boolean): void;
}

const TICK_MS = 1000 / TICK_RATE;

export class LocalDriver implements Driver {
  state: GameState;
  localPlayer: number;
  readonly local = true;
  paused = false;
  speed = 1;
  private pending: PlayerCommand[] = [];
  private acc = 0;
  private last = 0;

  constructor(config: GameConfig, localPlayer: number) {
    this.state = createGame(config);
    this.localPlayer = localPlayer;
  }

  send(c: Command): void {
    if (this.localPlayer < 0) return;
    this.pending.push({ p: this.localPlayer, c });
  }

  update(nowMs: number, onStep: (state: GameState) => void): number {
    if (this.last === 0) this.last = nowMs;
    let dt = nowMs - this.last;
    this.last = nowMs;
    if (dt > 250) dt = 250; // tab was in the background: do not fast-forward
    if (!this.paused) this.acc += dt * this.speed;
    let n = 0;
    while (this.acc >= TICK_MS && n < 8) {
      const cmds = this.pending;
      this.pending = [];
      step(this.state, cmds);
      onStep(this.state);
      this.acc -= TICK_MS;
      n++;
    }
    if (this.acc > TICK_MS * 4) this.acc = TICK_MS; // cannot keep up: drop time rather than spiral
    return this.paused ? 1 : Math.min(1, this.acc / TICK_MS);
  }

  status(): string {
    return '';
  }

  dispose(): void {}
}
