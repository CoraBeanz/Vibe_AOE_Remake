// Client side of multiplayer: NetClient (one WebSocket to the game server,
// the room state, reconnecting) and NetDriver (a Driver that steps the local
// simulation from the server's tick bundles).
//
// Both use only `globalThis.WebSocket`, so they run unchanged in a browser
// and under Node 22 (tests/net.test.ts drives real matches that way).
//
// How a networked match runs on this side:
//   - the server sends `game` with a snapshot; a NetDriver is created from it
//     and handed to the page, which builds a GameSession around it;
//   - every `tick` message is queued; update() plays the queue out at one
//     tick per 50 ms, a little faster when it is behind (a jitter buffer);
//   - local commands go to the server and come back inside a later tick;
//     nothing is applied locally before that, so every peer stays identical;
//   - every HASH_EVERY ticks the state hash is reported; if the server
//     disagrees it sends a fresh snapshot, which is swapped in in place.

import { deserializeState, hashState, step, TICK_RATE } from '../sim';
import type { Command, GameState, PlayerCommand, SimEvent } from '../sim';
import type { Driver } from './driver';
import { cleanCode, HASH_EVERY, PROTOCOL_VERSION } from './protocol';
import type { ChatMsg, ClientMsg, ErrorCode, GameMsg, RoomState, SeatState, ServerMsg, SignalMsg, TickMsg } from './protocol';

const TICK_MS = 1000 / TICK_RATE;
/** Queue depth above which ticks are executed as fast as the frame budget allows. */
const BURST_DEPTH = 8;
/** Milliseconds of stepping allowed per frame while catching up. */
const BURST_BUDGET_MS = 12;
/** Ticks executed per frame at most when not catching up (covers very low frame rates). */
const MAX_STEPS = 6;
/**
 * A frame this long (below about 11 frames a second) cannot look smooth
 * whatever we do, so the jitter buffer is skipped: everything that has
 * arrived is played at once, which keeps orders responsive on slow machines.
 */
const SLOW_FRAME_MS = 90;
/** Queued ticks beyond which the queue is dropped and a snapshot requested instead (a hidden tab). */
const MAX_BACKLOG = 400;
/** This many desync repairs within REPAIR_WINDOW_MS and the player is told about it. */
const REPAIR_ALERT = 3;
const REPAIR_WINDOW_MS = 30000;
const NO_COMMANDS: PlayerCommand[] = [];

const PING_MS = 2000;
/** The ping shown is the quickest of this many recent round trips. */
const RTT_SAMPLES = 6;
/** Unanswered pings after which the socket is treated as dead. */
const MAX_MISSED_PINGS = 4;
const CONNECT_TIMEOUT_MS = 8000;
const RETRY_MS = [300, 700, 1500, 3000, 5000];
/** Keep trying to get a seat back for this long (the server holds it for five minutes). */
const GIVE_UP_MS = 6 * 60 * 1000;

const SESSION_KEY = 'hm.net.seat';
const LAST_KEY = 'hm.net.last';
const LAST_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const perfNow = (): number => performance.now();

/** idle: not started. connecting: first attempt. open: in a room. reconnecting: lost the socket, trying again. closed: finished, see `error`. */
export type LinkState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface NetClientOptions {
  /** WebSocket address. Default: /ws on the page's own origin (wss on https). */
  url?: string;
  /** Keep the seat token in web storage so a refresh or a reopened tab gets the seat back. Default true. */
  remember?: boolean;
}

interface StoredSeat {
  room: string;
  token: string;
  at: number;
}

function storage(kind: 'session' | 'local'): Storage | null {
  try {
    const s = kind === 'session' ? globalThis.sessionStorage : globalThis.localStorage;
    return s ?? null;
  } catch {
    return null; // blocked (private mode, embedded frame) or not a browser
  }
}

function readSeat(kind: 'session' | 'local', room: string): string {
  try {
    const raw = storage(kind)?.getItem(kind === 'session' ? SESSION_KEY : LAST_KEY);
    if (!raw) return '';
    const j = JSON.parse(raw) as Partial<StoredSeat>;
    if (j.room !== room || typeof j.token !== 'string') return '';
    if (kind === 'local' && !(typeof j.at === 'number' && Date.now() - j.at < LAST_MAX_AGE_MS)) return '';
    return j.token;
  } catch {
    return '';
  }
}

function writeSeat(room: string, token: string): void {
  const v = JSON.stringify({ room, token, at: Date.now() } satisfies StoredSeat);
  try {
    storage('session')?.setItem(SESSION_KEY, v);
  } catch {
    // not fatal: a refresh will just join as a new player
  }
  try {
    storage('local')?.setItem(LAST_KEY, v);
  } catch {
    // same
  }
}

/**
 * Forget the seat remembered for `room`. With `token`, only that seat: another
 * tab of this browser may hold a different one in the same room.
 */
function forgetSeat(room: string, token = ''): void {
  for (const kind of ['session', 'local'] as const) {
    try {
      const key = kind === 'session' ? SESSION_KEY : LAST_KEY;
      const raw = storage(kind)?.getItem(key);
      if (!raw) continue;
      const j = JSON.parse(raw) as Partial<StoredSeat>;
      if (j.room === room && (!token || j.token === token)) storage(kind)?.removeItem(key);
    } catch {
      // ignore
    }
  }
}

/**
 * The room this browser still remembers a seat in, or '': this tab's own
 * room first, else the one the browser was in most recently. The lobby uses
 * it to offer the way back to someone who closed the tab by accident and
 * came back through the front page instead of the invite link.
 */
export function rememberedRoom(): string {
  for (const kind of ['session', 'local'] as const) {
    try {
      const raw = storage(kind)?.getItem(kind === 'session' ? SESSION_KEY : LAST_KEY);
      if (!raw) continue;
      const j = JSON.parse(raw) as Partial<StoredSeat>;
      if (typeof j.room !== 'string' || cleanCode(j.room) !== j.room || typeof j.token !== 'string') continue;
      if (kind === 'local' && !(typeof j.at === 'number' && Date.now() - j.at < LAST_MAX_AGE_MS)) continue;
      return j.room;
    } catch {
      // unreadable entry: try the next place
    }
  }
  return '';
}

function defaultUrl(): string {
  const l = (globalThis as { location?: Location }).location;
  if (!l) throw new Error('NetClient needs an explicit url outside a browser');
  return `${l.protocol === 'https:' ? 'wss:' : 'ws:'}//${l.host}/ws`;
}

/** File name of the page's entry script in a production build ('' in dev), so the server can spot stale tabs. */
function clientBuild(): string {
  try {
    const s = document.querySelector('script[type="module"][src*="/assets/"]') as HTMLScriptElement | null;
    const m = s ? /assets\/([\w.-]+\.js)/.exec(s.src) : null;
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

/**
 * One connection to the game server and the room it is in. Create one, set
 * the callbacks, then call create() or join(). It reconnects by itself and
 * keeps the seat; when it gives up, `state` is 'closed' and `error` says why.
 */
export class NetClient {
  state: LinkState = 'idle';
  room: RoomState | null = null;
  /** My member id in the room (0 before the server has welcomed us). */
  me = 0;
  /** Why the link closed for good ('' while it has not). */
  error = '';
  errorCode: ErrorCode | '' = '';
  /** Smoothed round-trip time in ms, -1 until measured. */
  rtt = -1;
  /** The match currently on screen, if any. */
  driver: NetDriver | null = null;

  /** The room's lobby state changed (also fires on the first welcome). */
  onRoom?: (room: RoomState) => void;
  onChat?: (msg: ChatMsg) => void;
  /** The server refused something ("only the host can...") or reports a problem; the link stays up. */
  onNotice?: (code: ErrorCode, msg: string) => void;
  onState?: (state: LinkState) => void;
  /** A match needs showing: build a game screen around this driver. */
  onGame?: (driver: NetDriver) => void;

  private readonly url: string;
  private readonly remember: boolean;
  private ws: WebSocket | null = null;
  private name = '';
  private code = '';
  private token = '';
  private softToken = false;
  private creating = false;
  private welcomed = false;
  private done = false;
  private attempt = 0;
  private downSince = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private rttSamples: number[] = [];
  private pingId = 0;
  private pingAt = 0;
  private missed = 0;
  /** The next snapshot of the match on screen was asked for (reconnect, re-entry), so it is not a desync repair. */
  private snapAsked = false;

  constructor(opts: NetClientOptions = {}) {
    this.url = opts.url ?? defaultUrl();
    this.remember = opts.remember !== false;
  }

  /** Open a new room and become its host. */
  create(name: string): void {
    this.name = name;
    this.creating = true;
    this.begin();
  }

  /** Enter room `code`. A seat token remembered for that room is used to get the old seat back. */
  join(code: string, name: string): void {
    this.name = name;
    this.code = code;
    this.creating = false;
    if (this.remember) {
      this.token = readSeat('session', code);
      this.softToken = false;
      if (!this.token) {
        this.token = readSeat('local', code);
        this.softToken = this.token !== '';
      }
    }
    this.begin();
  }

  /** Leave the room for good and close the connection. */
  leave(): void {
    this.send({ t: 'leave' });
    if (this.code) forgetSeat(this.code, this.token);
    this.finish('', '');
  }

  /** Close the connection but keep the seat on the server for a while (page teardown, tests). */
  close(): void {
    this.finish('', '');
  }

  /** Ask to be put into the room's running match (after exiting it, or to watch). */
  enterGame(): void {
    if (this.send({ t: 'view', on: true })) this.snapAsked = true;
  }

  /** Send a message; false when the socket is not open (the message is dropped). */
  send(msg: ClientMsg): boolean {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1 || !this.welcomed) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  /** My seat in the room, or null while spectating or not in a room. */
  seat(): SeatState | null {
    const r = this.room;
    if (!r || !this.me) return null;
    for (const s of r.seats) if (s.kind === 'human' && s.id === this.me) return s;
    return null;
  }

  isHost(): boolean {
    return this.room !== null && this.me !== 0 && this.room.host === this.me;
  }

  // -------------------------------------------------------------------------

  private begin(): void {
    if (this.state !== 'idle') throw new Error('NetClient: create() or join() may be called once');
    this.setState('connecting');
    this.open();
  }

  private setState(s: LinkState): void {
    if (this.state === s) return;
    this.state = s;
    this.onState?.(s);
  }

  private open(): void {
    if (this.done) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch {
      this.retry();
      return;
    }
    this.ws = ws;
    this.connectTimer = setTimeout(() => {
      if (this.ws === ws && ws.readyState !== 1) this.drop(ws);
    }, CONNECT_TIMEOUT_MS);
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.clearConnectTimer();
      const build = clientBuild();
      const hello: ClientMsg =
        this.creating && !this.welcomed
          ? { t: 'create', v: PROTOCOL_VERSION, name: this.name, build }
          : {
              t: 'join',
              v: PROTOCOL_VERSION,
              name: this.name,
              room: this.code,
              token: this.token || undefined,
              soft: (this.token && this.softToken) || undefined,
              // After a reconnect, only walk back into the match if it is still on screen.
              view: this.welcomed ? this.driver !== null && !this.driver.disposed : true,
              build,
            };
      try {
        ws.send(JSON.stringify(hello));
      } catch {
        this.drop(ws);
      }
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      this.onFrame(ev.data);
    };
    ws.onerror = () => {
      // 'close' follows and does the work
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.lost();
    };
  }

  /** Abandon a socket without waiting for its close handshake. */
  private drop(ws: WebSocket): void {
    if (this.ws !== ws) return;
    this.ws = null;
    try {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
      ws.close();
    } catch {
      // already gone
    }
    this.lost();
  }

  /** The socket is gone and we did not ask for it. */
  private lost(): void {
    this.clearConnectTimer();
    this.stopPing();
    if (this.done) return;
    this.retry();
  }

  private retry(): void {
    if (this.done) return;
    const now = Date.now();
    if (this.downSince === 0) this.downSince = now;
    const limit = this.welcomed ? GIVE_UP_MS : 12000;
    if (now - this.downSince > limit) {
      this.finish(
        'failed',
        this.welcomed ? 'The connection to the game server was lost.' : 'The game server cannot be reached.',
      );
      return;
    }
    this.setState(this.welcomed ? 'reconnecting' : 'connecting');
    const delay = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)];
    this.attempt++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, delay);
  }

  /** End of this client: close the socket and stop all timers. */
  private finish(code: ErrorCode | '', msg: string): void {
    if (this.done) return;
    this.done = true;
    this.errorCode = code;
    this.error = msg;
    this.clearConnectTimer();
    this.stopPing();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null;
        ws.close(1000);
      } catch {
        // already gone
      }
    }
    this.setState('closed');
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }

  private startPing(): void {
    this.stopPing();
    this.missed = 0;
    this.pingTimer = setInterval(() => {
      const ws = this.ws;
      if (!ws) return;
      if (this.missed >= MAX_MISSED_PINGS) {
        this.drop(ws); // the socket looks open but nothing comes back
        return;
      }
      this.missed++;
      this.pingId = (this.pingId + 1) & 0xffff;
      this.pingAt = perfNow();
      this.send({ t: 'ping', id: this.pingId });
    }, PING_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private onFrame(raw: string): void {
    let m: ServerMsg;
    try {
      m = JSON.parse(raw) as ServerMsg;
    } catch {
      return;
    }
    if (m === null || typeof m !== 'object') return;
    this.missed = 0; // anything from the server proves the socket is alive
    switch (m.t) {
      case 'tick':
        this.driver?.pushTick(m);
        return;
      case 'pong':
        if (m.id === this.pingId) {
          // The reply waits for the page's current frame to finish before it is
          // seen here, which on a slow machine adds far more than the network
          // does. The quickest of the last few samples is the honest figure.
          const r = this.rttSamples;
          r.push(perfNow() - this.pingAt);
          if (r.length > RTT_SAMPLES) r.shift();
          this.rtt = Math.min(...r);
        }
        return;
      case 'welcome':
        this.me = m.id;
        this.token = m.token;
        this.softToken = false;
        this.room = m.room;
        this.code = m.room.code;
        this.welcomed = true;
        this.snapAsked = true; // joining or rejoining brings the match with it
        this.attempt = 0;
        this.downSince = 0;
        if (this.remember) writeSeat(this.code, this.token);
        this.setState('open');
        this.startPing();
        this.onRoom?.(m.room);
        return;
      case 'room':
        this.room = m.room;
        this.onRoom?.(m.room);
        return;
      case 'chat':
        this.driver?.showChat(m);
        this.onChat?.(m);
        return;
      case 'signal':
        this.driver?.showSignal(m);
        return;
      case 'game':
        this.onGameMsg(m);
        return;
      case 'pause':
        this.driver?.setPaused(m.on, m.by);
        return;
      case 'over':
        this.driver?.setOver();
        return;
      case 'error':
        this.onError(m.code, m.msg, !!m.fatal);
        return;
      default:
        return;
    }
  }

  private onError(code: ErrorCode, msg: string, fatal: boolean): void {
    if (fatal) {
      // Removed by the host: the seat is gone, so stop offering the way back to it.
      if (code === 'kicked' && this.code) forgetSeat(this.code, this.token);
      this.finish(code, msg);
      return;
    }
    if (!this.welcomed || this.state !== 'open') {
      // The server refused to let us in. Only "slow down" is worth another try.
      if (code === 'rate') {
        if (this.ws) this.drop(this.ws);
        return;
      }
      const text =
        code === 'notfound' && this.welcomed
          ? 'The room no longer exists. The server may have restarted, which ends its matches.'
          : msg;
      if (code === 'notfound' && this.code) forgetSeat(this.code);
      this.finish(code, text);
      return;
    }
    if (code === 'failed') this.driver?.fail(msg);
    this.onNotice?.(code, msg);
  }

  private onGameMsg(m: GameMsg): void {
    const asked = this.snapAsked;
    this.snapAsked = false;
    const d = this.driver;
    if (d && !d.disposed) {
      if (d.match === m.match) {
        d.applySnapshot(m, !asked); // reconnect, or a desync repair of the match on screen
        return;
      }
      // A new match began while an old one is still on screen. Do not pull
      // the screen away: flag it, and stop the server sending ticks we cannot use.
      d.supersede();
      this.send({ t: 'view', on: false });
      return;
    }
    if (!this.onGame) {
      this.send({ t: 'view', on: false });
      return;
    }
    let nd: NetDriver;
    try {
      nd = new NetDriver(this, m);
    } catch {
      this.send({ t: 'view', on: false });
      this.onNotice?.('failed', 'The match could not be loaded on this computer.');
      return;
    }
    this.driver = nd;
    this.onGame(nd);
  }
}

/**
 * Driver for a networked match. Created by NetClient when the server sends a
 * match; the page wraps a GameSession around it exactly as it does around a
 * LocalDriver.
 */
export class NetDriver implements Driver {
  state: GameState;
  localPlayer: number;
  readonly local = false;
  /** Mirrors the server: true while someone has paused the match. */
  paused: boolean;
  /** Name of whoever paused the match, while it is paused. */
  pausedBy = '';
  /** Unused in network games (the server owns the clock). */
  speed = 1;
  onChat?: (from: string, text: string, color: number) => void;
  onSignal?: (player: number, x: number, y: number) => void;

  /** Which of the room's matches this is. */
  readonly match: number;
  /** Snapshots applied after the first one (reconnects and desync repairs). */
  resyncs = 0;
  /** How many of those the server sent to repair a desync on this machine. */
  repaired = 0;
  disposed = false;

  private readonly client: NetClient;
  private q: TickMsg[] = [];
  private qi = 0;
  private acc = 0;
  private last = 0;
  /** Events to hand to the session before the next step (after a snapshot swap). */
  private flush: SimEvent[] = [];
  /** The queue was dropped (hidden tab, missed tick): waiting for a snapshot. */
  private stale = false;
  private staleAsked = 0;
  private failed = '';
  private superseded = false;
  private over = false;
  private lastTickRx: number;
  private startAt: number;
  /** When the last few desync repairs happened (performance.now()). */
  private repairs: number[] = [];

  constructor(client: NetClient, m: GameMsg) {
    this.client = client;
    this.match = m.match;
    this.state = deserializeState(m.snap);
    this.localPlayer = m.you;
    this.paused = m.paused;
    this.pausedBy = m.paused ? m.by : '';
    this.lastTickRx = perfNow();
    this.startAt = this.lastTickRx + m.startIn;
  }

  // --- Driver --------------------------------------------------------------

  send(c: Command): void {
    if (this.localPlayer < 0 || this.disposed || this.stale || this.failed || this.superseded) return;
    this.client.send({ t: 'cmd', c });
  }

  update(nowMs: number, onStep: (state: GameState) => void): number {
    if (this.last === 0) this.last = nowMs;
    let dt = nowMs - this.last;
    this.last = nowMs;
    if (dt < 0) dt = 0;
    else if (dt > 250) dt = 250; // the tab was in the background
    if (this.flush.length > 0) {
      this.state.events = this.flush;
      this.flush = [];
      onStep(this.state);
    }
    if (this.failed || this.disposed) return 1;
    if (this.stale) {
      this.askSnapshot();
      return 1;
    }
    let depth = this.q.length - this.qi;
    // A jitter buffer: play at normal speed with up to two ticks waiting, and
    // gently faster the further behind we are.
    this.acc += dt * (depth <= 2 ? 1 : 1 + Math.min(1, 0.1 * (depth - 2)));
    if (depth > 0) {
      const t0 = perfNow();
      let steps = 0;
      const drain = dt >= SLOW_FRAME_MS;
      // A slow frame may spend up to a third of itself on the simulation.
      const budget = drain ? Math.max(BURST_BUDGET_MS, dt * 0.33) : BURST_BUDGET_MS;
      for (;;) {
        depth = this.q.length - this.qi;
        if (depth === 0) break;
        const burst = drain || depth > BURST_DEPTH;
        if (!burst) {
          if (this.acc < TICK_MS) break;
          this.acc -= TICK_MS;
        }
        this.stepOne(onStep);
        if (this.failed || this.stale) break;
        steps++;
        if (burst ? perfNow() - t0 > budget : steps >= MAX_STEPS) break;
      }
      if (this.qi > 64 || this.qi === this.q.length) {
        this.q = this.qi === this.q.length ? [] : this.q.slice(this.qi);
        this.qi = 0;
      }
    }
    // Nothing left to play: rest on the last tick instead of banking time.
    const limit = this.q.length - this.qi === 0 ? TICK_MS : TICK_MS * 3;
    if (this.acc > limit) this.acc = limit;
    return Math.min(1, this.acc / TICK_MS);
  }

  /** True when status() reports something that waiting will not mend: the screen should offer the way out. */
  get stuck(): boolean {
    return this.failed !== '' || this.superseded || this.client.state === 'closed';
  }

  status(): string {
    if (this.failed) return this.failed;
    if (this.superseded) return 'A new match has started in this room. Exit to join it.';
    const link = this.client.state;
    if (link === 'closed') return this.client.error || 'Disconnected from the game server.';
    if (link !== 'open') return 'Connection lost. Reconnecting…';
    if (this.stale) return 'Catching up…';
    const now = perfNow();
    const r = this.repairs;
    if (r.length >= REPAIR_ALERT && now - r[r.length - REPAIR_ALERT] < REPAIR_WINDOW_MS) {
      return 'This game keeps drifting out of step with the server and is being corrected. If it goes on, refresh the page.';
    }
    if (this.over || this.paused) return '';
    if (this.state.tick === 0 && this.q.length === 0) return now < this.startAt + 1500 ? 'The match is about to begin…' : 'Waiting for the server…';
    if (now - this.lastTickRx > 2000) return 'Waiting for the server…';
    return '';
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.q = [];
    this.qi = 0;
    if (this.client.driver === this) {
      this.client.driver = null;
      if (!this.superseded) this.client.send({ t: 'view', on: false });
    }
  }

  chat(text: string, allies?: boolean): void {
    this.client.send(allies ? { t: 'chat', text, allies: true } : { t: 'chat', text });
  }

  ping(): number {
    return this.client.rtt < 0 ? 0 : Math.round(this.client.rtt);
  }

  requestPause(on: boolean): void {
    this.client.send({ t: 'pause', on });
  }

  /** Point at a place on the map for the team. It comes back through onSignal, to the sender too. */
  signal(x: number, y: number): void {
    if (this.localPlayer < 0 || !(x === x) || !(y === y)) return;
    this.client.send({ t: 'signal', x, y });
  }

  // --- Called by NetClient ---------------------------------------------------

  pushTick(m: TickMsg): void {
    if (this.disposed || this.stale || this.failed || this.superseded) return;
    const expect = (this.q.length > this.qi ? this.q[this.q.length - 1].n : this.state.tick) + 1;
    if (m.n < expect) return; // already have it
    if (m.n > expect) {
      this.goStale(); // a tick went missing: only a snapshot can fix that
      return;
    }
    this.q.push(m);
    this.lastTickRx = perfNow();
    // Nobody is calling update() (a hidden tab): do not hoard ticks forever.
    if (this.q.length - this.qi > MAX_BACKLOG) this.goStale();
  }

  /**
   * Swap in a server snapshot: used on reconnect and to repair a desync.
   * `unasked` marks one the server sent on its own, which only happens when
   * this machine's state hash disagreed with the server's.
   */
  applySnapshot(m: GameMsg, unasked = false): void {
    let next: GameState;
    try {
      next = deserializeState(m.snap);
    } catch {
      this.fail('The match state could not be loaded.');
      return;
    }
    const old = this.state;
    if (old.map.w === next.map.w && old.map.h === next.map.h) {
      // Tell the renderer and minimap which resource tiles differ, the same
      // way the simulation does when a tile runs out.
      const a = old.map.resT;
      const b = next.map.resT;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) this.flush.push({ t: 'res', tile: i });
    }
    if (unasked && !this.stale) {
      this.repaired++;
      this.repairs.push(perfNow());
      if (this.repairs.length > REPAIR_ALERT) this.repairs.shift();
    }
    this.state = next;
    this.localPlayer = m.you;
    this.paused = m.paused;
    this.pausedBy = m.paused ? m.by : '';
    this.q = [];
    this.qi = 0;
    this.acc = 0;
    this.stale = false;
    this.resyncs++;
    this.lastTickRx = perfNow();
    this.startAt = this.lastTickRx + m.startIn;
  }

  setPaused(on: boolean, by: string): void {
    this.pausedBy = on ? by : '';
    if (this.paused === on) return;
    this.paused = on;
    this.lastTickRx = perfNow();
    this.onChat?.('', on ? `${by} paused the match.` : `${by} resumed the match.`, -1);
  }

  setOver(): void {
    this.over = true;
  }

  showChat(m: ChatMsg): void {
    if (this.disposed) return;
    this.onChat?.(m.allies ? `${m.from} (allies)` : m.from, m.text, m.color);
  }

  showSignal(m: SignalMsg): void {
    if (this.disposed) return;
    const { p, x, y } = m;
    if (!Number.isInteger(p) || !this.state.players[p] || typeof x !== 'number' || typeof y !== 'number' || !(x === x) || !(y === y)) return;
    this.onSignal?.(p, x, y);
  }

  /** The match cannot continue on this machine; status() reports why. */
  fail(msg: string): void {
    if (!this.failed) this.failed = msg;
  }

  supersede(): void {
    this.superseded = true;
    this.q = [];
    this.qi = 0;
  }

  /** Ticks received but not yet executed (diagnostics and tests). */
  backlog(): number {
    return this.q.length - this.qi;
  }

  // -------------------------------------------------------------------------

  private stepOne(onStep: (state: GameState) => void): void {
    const m = this.q[this.qi++];
    let cmds = NO_COMMANDS;
    if (m.c && m.c.length > 0) {
      cmds = [];
      for (const pair of m.c) cmds.push({ p: pair[0], c: pair[1] });
    }
    try {
      step(this.state, cmds);
    } catch (err) {
      console.error('simulation step failed', err);
      this.fail('The match hit an error on this computer and stopped.');
      return;
    }
    onStep(this.state);
    const n = this.state.tick;
    if (n % HASH_EVERY === 0) this.client.send({ t: 'hash', n, h: hashState(this.state) });
  }

  private goStale(): void {
    this.q = [];
    this.qi = 0;
    this.stale = true;
    this.staleAsked = 0;
    this.client.send({ t: 'view', on: false });
  }

  private askSnapshot(): void {
    const now = perfNow();
    if (this.staleAsked !== 0 && now - this.staleAsked < 2500) return;
    if (this.client.send({ t: 'view', on: true })) this.staleAsked = now;
  }
}
