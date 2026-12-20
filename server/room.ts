// One room: its lobby (seats, teams, bots, settings) and, while a match is
// running, the authoritative simulation and its clock.
//
// The server is the only source of truth for who sits where and for which
// commands run on which tick. See src/net/protocol.ts for the messages.

import {
  AI_NAMES, createGame, dealColors, FACTION_KEYS, hashState, heroForSeat, MAP_TYPES, serializeState, step,
} from '../src/sim';
import type { GameConfig, GameState, PlayerCommand, PlayerSetup } from '../src/sim';
import {
  BOT_NAMES, defaultRoomConfig, HASH_EVERY, MAX_SEATS, MAX_SPECTATORS, RANDOM,
} from '../src/net/protocol';
import type { ClientMsg, ErrorCode, RoomConfig, RoomState, SeatKind, ServerMsg } from '../src/net/protocol';
import { Bucket, randomSeed, randomToken, shuffleInPlace } from './util';
import type { Logger } from './util';

/** Timings and limits. Tests shrink these; production uses DEFAULT_TUNING. */
export interface Tuning {
  /** Milliseconds per simulation tick (1000 / TICK_RATE in production). */
  tickMs: number;
  /** Pause between sending the opening snapshot and the first tick, so slow machines can build the scene. */
  startDelayMs: number;
  /** Ticks the match keeps running after it has a winner, before the room returns to its lobby. */
  overGraceTicks: number;
  /** Lobby: how long a disconnected member keeps their seat. */
  lobbyGraceMs: number;
  /** In a match: unpaused time a disconnected player has before they forfeit. */
  dropForfeitMs: number;
  /**
   * In a match: unpaused time a disconnected player's seat stands idle before
   * a regent (a bot) takes it over until they return. A seat held by a regent
   * does not forfeit. 0 switches regents off, and dropForfeitMs alone decides.
   */
  regentAfterMs: number;
  /** Bot level of a regent (1 Easy to 4 Brutal, as AI_NAMES). */
  regentLevel: number;
  /** A room with a match but no connected sockets is closed after this long. */
  emptyRoomMs: number;
  pauseCooldownMs: number;
  /** Minimum time between two snapshots sent to repair the same client's desync. */
  resyncMinMs: number;
  /** How many recent hash checkpoints the server remembers. */
  hashKeep: number;
  maxRooms: number;
  maxConns: number;
  maxConnsPerIp: number;
  /** Largest client frame in bytes. */
  maxPayload: number;
  /** A socket that has not entered a room after this long is closed. */
  joinTimeoutMs: number;
  /** WebSocket ping interval; a socket that misses one is dropped. */
  pingMs: number;
}

export const DEFAULT_TUNING: Tuning = {
  tickMs: 50,
  startDelayMs: 3000,
  overGraceTicks: 100,
  lobbyGraceMs: 20000,
  dropForfeitMs: 5 * 60 * 1000,
  regentAfterMs: 10000,
  regentLevel: 2,
  emptyRoomMs: 10 * 60 * 1000,
  pauseCooldownMs: 1500,
  resyncMinMs: 2000,
  hashKeep: 90,
  maxRooms: 60,
  maxConns: 300,
  maxConnsPerIp: 24,
  maxPayload: 16 * 1024,
  joinTimeoutMs: 20000,
  pingMs: 25000,
};

/** Commands waiting for the next tick are capped so one tick's work stays bounded. */
const MAX_PENDING = 600;

/** One WebSocket connection, as the room sees it (implemented in server.ts). */
export interface Conn {
  readonly id: number;
  readonly ip: string;
  member: Member | null;
  room: Room | null;
  /** Rate limiters. */
  readonly cmds: Bucket;
  readonly chats: Bucket;
  readonly signals: Bucket;
  readonly lobby: Bucket;
  readonly views: Bucket;
  send(msg: ServerMsg): void;
  /** Send an already-encoded frame (used to fan one tick out to a whole room). */
  sendRaw(data: string): void;
  close(code: number, reason: string): void;
}

export interface Member {
  readonly id: number;
  readonly token: string;
  name: string;
  /** null while the player's connection is down. */
  conn: Conn | null;
  /** Seat index, or -1 for a spectator. */
  seat: number;
  /** True while this member is being sent the match (ticks). */
  inGame: boolean;
  /** Date.now() of the disconnect, 0 while connected. */
  dropAt: number;
  /** Unpaused milliseconds left before a disconnected player forfeits. */
  dropLeft: number;
  /** Unpaused milliseconds left before a regent takes over a disconnected player's seat. */
  regentLeft: number;
  /**
   * True once the server has queued a regent for this member's seat, until
   * it queues the hand-back. The match state (Player.regent) follows a tick later.
   */
  regent: boolean;
  lastPause: number;
  /** When and at which tick the last snapshot was sent. */
  lastSnap: number;
  snapTick: number;
  desyncs: number;
}

interface Seat {
  kind: SeatKind;
  member: Member | null;
  team: number;
  color: number;
  /** Somebody chose this seat's colour, so it stays when the colours are dealt again (`Room.dealColors()`). Told to nobody. */
  picked: boolean;
  faction: string;
  /** The class of the seat's hero (a HEROES key): what it plays if the room's settings ask for heroes. */
  hero: string;
  level: number;
  ready: boolean;
}

export interface Game {
  state: GameState;
  pending: PlayerCommand[];
  /** tick -> state hash, for the last few checkpoints. */
  hashes: Map<number, number>;
  paused: boolean;
  pausedBy: string;
  /** member id -> player index. */
  playerOf: Map<number, number>;
  /** Tick at which a winner was first seen, 0 while undecided. */
  overAt: number;
  /** Date.now() at which the first tick runs. */
  startAt: number;
  /** Clock stopped because nobody is connected. */
  sleeping: boolean;
  snap: { tick: number; json: string } | null;
  /** Wall-clock cost of the most recent step, for /api/info and tuning. */
  lastStepMs: number;
  maxStepMs: number;
  /** Totals since the match began: time spent stepping and bytes of tick frames sent to one client. */
  stepMsSum: number;
  tickBytes: number;
}

export interface Hub {
  readonly tuning: Tuning;
  readonly log: Logger;
  removeRoom(room: Room): void;
}

export class Room {
  readonly code: string;
  phase: 'lobby' | 'playing' = 'lobby';
  host = 0;
  readonly seats: Seat[] = [];
  readonly members = new Map<number, Member>();
  cfg: RoomConfig = defaultRoomConfig();
  match = 0;
  game: Game | null = null;
  /** Date.now() since which no socket has been connected, 0 otherwise. */
  emptySince = 0;
  private nextMemberId = 1;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextAt = 0;
  private lastSweep = Date.now();
  private closed = false;

  constructor(
    private readonly hub: Hub,
    code: string,
  ) {
    this.code = code;
    // Default layout: two teams of four, the shape of a ranked team game.
    for (let i = 0; i < MAX_SEATS; i++) {
      this.seats.push({
        kind: 'open', member: null, team: i < MAX_SEATS / 2 ? 1 : 2, color: -1, picked: false, faction: RANDOM, hero: heroForSeat(i), level: 2, ready: false,
      });
    }
    this.dealColors();
  }

  /**
   * Give every seat whose colour nobody picked a colour of its side: the cool ones for the team with the lowest
   * number, the warm ones for the other, so that the sides are told apart on the map before anybody has picked a
   * colour, and still are after the teams were shuffled. A seat that already has a colour of its side keeps it.
   * Called when the room is made and whenever a seat changes sides.
   */
  private dealColors(): void {
    const teams = this.seats.map((s) => s.team);
    const colors = dealColors(teams, { have: this.seats.map((s) => s.color), picked: this.seats.map((s) => s.picked), cool: Math.min(...teams) });
    this.seats.forEach((s, i) => {
      s.color = colors[i];
    });
  }

  // -------------------------------------------------------------------------
  // Views and sending
  // -------------------------------------------------------------------------

  view(): RoomState {
    return {
      code: this.code,
      phase: this.phase,
      host: this.host,
      seats: this.seats.map((s, i) => ({
        kind: s.kind,
        id: s.member ? s.member.id : 0,
        name: s.kind === 'human' && s.member ? s.member.name : s.kind === 'bot' ? BOT_NAMES[i] : '',
        team: s.team,
        color: s.color,
        faction: s.faction,
        hero: s.hero,
        level: s.level,
        ready: s.kind === 'bot' || (s.kind === 'human' && (s.ready || (s.member !== null && s.member.id === this.host))),
        conn: s.kind === 'human' && s.member !== null && s.member.conn !== null,
      })),
      specs: [...this.members.values()]
        .filter((m) => m.seat < 0)
        .map((m) => ({ id: m.id, name: m.name, conn: m.conn !== null })),
      cfg: { ...this.cfg },
      match: this.match,
    };
  }

  private broadcast(msg: ServerMsg, only?: (m: Member) => boolean): void {
    const data = JSON.stringify(msg);
    for (const m of this.members.values()) {
      if (m.conn && (!only || only(m))) m.conn.sendRaw(data);
    }
  }

  broadcastRoom(): void {
    this.broadcast({ t: 'room', room: this.view() });
  }

  /** A line from the server itself, shown in everybody's chat. */
  private notice(text: string): void {
    this.broadcast({ t: 'chat', from: '', text, color: -1 });
  }

  private deny(m: Member, msg: string, code: ErrorCode = 'denied'): void {
    m.conn?.send({ t: 'error', code, msg });
  }

  private anyConnected(): boolean {
    for (const m of this.members.values()) if (m.conn) return true;
    return false;
  }

  private spectatorCount(): number {
    let n = 0;
    for (const m of this.members.values()) if (m.seat < 0) n++;
    return n;
  }

  private uniqueName(name: string, self?: Member): string {
    const taken = new Set<string>();
    for (const m of this.members.values()) if (m !== self) taken.add(m.name.toLowerCase());
    for (const b of BOT_NAMES) taken.add(b.toLowerCase());
    if (!taken.has(name.toLowerCase())) return name;
    for (let i = 2; i < 100; i++) {
      const suffix = ` ${i}`;
      const cand = Array.from(name).slice(0, 20 - suffix.length).join('') + suffix;
      if (!taken.has(cand.toLowerCase())) return cand;
    }
    return name;
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  /** Add a new member on this connection. Returns the member, or why not. */
  join(conn: Conn, name: string): Member | ErrorCode {
    if (this.closed) return 'notfound';
    const seat = this.phase === 'lobby' ? this.pickSeat() : -1;
    if (seat < 0 && this.spectatorCount() >= MAX_SPECTATORS) return 'full';
    const m: Member = {
      id: this.nextMemberId++,
      token: randomToken(),
      name: this.uniqueName(name),
      conn: null,
      seat: -1,
      inGame: false,
      dropAt: 0,
      dropLeft: this.hub.tuning.dropForfeitMs,
      regentLeft: this.hub.tuning.regentAfterMs,
      regent: false,
      lastPause: 0,
      lastSnap: 0,
      snapTick: -1,
      desyncs: 0,
    };
    this.members.set(m.id, m);
    if (seat >= 0) this.occupy(m, seat);
    if (this.host === 0) this.host = m.id;
    this.attach(conn, m);
    return m;
  }

  /**
   * The seat a newcomer gets: the first open seat of the team with the
   * fewest players, so that friends arriving one by one end up as 1v1, 2v2,
   * 3v3, 4v4 without anyone having to move.
   */
  private pickSeat(): number {
    const count = new Map<number, number>();
    for (const s of this.seats) {
      if (s.kind === 'human' || s.kind === 'bot') count.set(s.team, (count.get(s.team) ?? 0) + 1);
    }
    let best = -1;
    let bestCount = Infinity;
    this.seats.forEach((s, i) => {
      if (s.kind !== 'open') return;
      const n = count.get(s.team) ?? 0;
      if (n < bestCount) {
        best = i;
        bestCount = n;
      }
    });
    return best;
  }

  /**
   * Give the member that owns `token` this connection. A hard resume (the
   * same tab reconnecting) displaces a connection the server still believes
   * in; a soft one (a token found in another tab's storage) does not.
   */
  resume(conn: Conn, token: string, soft: boolean, name: string): Member | null {
    if (this.closed) return null;
    let m: Member | null = null;
    for (const x of this.members.values()) {
      if (x.token === token) {
        m = x;
        break;
      }
    }
    if (!m) return null;
    if (m.conn) {
      if (soft) return null;
      const old = m.conn;
      old.member = null;
      old.room = null;
      old.send({ t: 'error', code: 'replaced', msg: 'This seat was opened in another window.', fatal: true });
      old.close(4002, 'replaced');
      m.conn = null;
      m.inGame = false;
    }
    if (name && name !== m.name && this.phase === 'lobby') m.name = this.uniqueName(name, m);
    this.attach(conn, m);
    return m;
  }

  private attach(conn: Conn, m: Member): void {
    m.conn = conn;
    m.dropAt = 0;
    m.dropLeft = this.hub.tuning.dropForfeitMs;
    m.regentLeft = this.hub.tuning.regentAfterMs;
    conn.member = m;
    conn.room = this;
    this.emptySince = 0;
    const g = this.game;
    if (g && g.sleeping) {
      g.sleeping = false;
      if (!g.paused) this.resumeClock();
    }
  }

  /** Called after `welcome` went out: tell the others, and put the newcomer into a running match. */
  entered(m: Member, wantView: boolean, resumed: boolean): void {
    this.broadcastRoom();
    if (this.phase === 'playing') {
      // The hand-back is queued before the snapshot below is sent, so it runs in
      // the first tick the returning player receives after that snapshot.
      if (resumed) this.notice(this.endRegent(m) ? `${m.name} reconnected and takes their seat back.` : `${m.name} reconnected.`);
      else this.notice(`${m.name} is watching.`);
      if (wantView) this.sendGame(m);
    } else if (!resumed) {
      this.notice(`${m.name} joined.`);
    }
  }

  /** The member's socket closed without a `leave`. Their place is kept for a while. */
  detach(m: Member): void {
    if (!m.conn) return;
    m.conn.member = null;
    m.conn.room = null;
    m.conn = null;
    m.inGame = false;
    m.dropAt = Date.now();
    if (m.seat >= 0) this.seats[m.seat].ready = false;
    if (!this.anyConnected()) this.emptySince = Date.now();
    if (this.phase === 'playing') {
      const seated = this.game !== null && this.game.playerOf.has(m.id);
      // Spectators have no stake in the match: free their place at once.
      if (!seated) {
        this.remove(m, '');
        return;
      }
      this.notice(`${m.name} lost connection.`);
    }
    this.broadcastRoom();
  }

  /** Take a member out of the room for good (leave, kick, timeout, forfeit). */
  remove(m: Member, notice: string): void {
    if (!this.members.has(m.id)) return;
    const g = this.game;
    if (g && !g.overAt) {
      const p = g.playerOf.get(m.id);
      if (p !== undefined && !g.state.players[p].defeated) g.pending.push({ p, c: { t: 'resign' } });
    }
    if (g) g.playerOf.delete(m.id);
    if (m.seat >= 0) this.vacate(m);
    this.members.delete(m.id);
    if (m.conn) {
      m.conn.member = null;
      m.conn.room = null;
      m.conn = null;
    }
    m.inGame = false;
    if (this.members.size === 0) {
      this.hub.removeRoom(this);
      return;
    }
    if (this.host === m.id) this.pickHost();
    if (!this.anyConnected() && this.emptySince === 0) this.emptySince = Date.now();
    if (notice) this.notice(notice);
    this.broadcastRoom();
  }

  /**
   * Queue a regent for a disconnected player's seat: a bot of
   * Tuning.regentLevel plays it from the next tick, on the server and on
   * every client alike, because it travels as a command in that tick.
   */
  private startRegent(m: Member): void {
    const g = this.game;
    if (!g || g.overAt || m.regent) return;
    const p = g.playerOf.get(m.id);
    if (p === undefined) return;
    const pl = g.state.players[p];
    if (pl.defeated || pl.ai !== 0) return;
    const level = this.hub.tuning.regentLevel;
    // A level the simulation would refuse must not stop the forfeit clock for a seat nobody plays.
    if (!Number.isInteger(level) || level < 1 || level >= AI_NAMES.length) return;
    m.regent = true;
    g.pending.push({ p, c: { t: 'regent', level } });
    this.hub.log.info(`room ${this.code}: match ${this.match}, a regent (${AI_NAMES[level] ?? level}) holds the seat of ${m.name} (player ${p}) from tick ${g.state.tick + 1}`);
    this.notice(`${m.name} is still away: a bot holds their seat until they return.`);
  }

  /** Queue the hand-back of a seat a regent holds. Returns true when one was queued. */
  private endRegent(m: Member): boolean {
    const g = this.game;
    if (!m.regent) return false;
    m.regent = false;
    if (!g) return false;
    const p = g.playerOf.get(m.id);
    if (p === undefined) return false;
    g.pending.push({ p, c: { t: 'regent', level: 0 } });
    this.hub.log.info(`room ${this.code}: match ${this.match}, ${m.name} (player ${p}) takes their seat back from the regent at tick ${g.state.tick + 1}`);
    return true;
  }

  private pickHost(): void {
    let best: Member | null = null;
    const rank = (m: Member) => (m.conn ? 0 : 2) + (m.seat >= 0 ? 0 : 1);
    for (const m of this.members.values()) {
      if (!best || rank(m) < rank(best) || (rank(m) === rank(best) && m.id < best.id)) best = m;
    }
    this.host = best ? best.id : 0;
    if (best && best.conn) this.notice(`${best.name} is now the host.`);
  }

  private occupy(m: Member, seat: number): void {
    const s = this.seats[seat];
    s.kind = 'human';
    s.member = m;
    s.ready = false;
    m.seat = seat;
  }

  private vacate(m: Member): void {
    const s = this.seats[m.seat];
    if (s && s.member === m) {
      s.kind = 'open';
      s.member = null;
      s.ready = false;
      if (s.picked) {
        // The colour was its player's choice, and the player has gone: the seat takes a colour of its side again.
        s.picked = false;
        if (this.phase === 'lobby') this.dealColors();
      }
    }
    m.seat = -1;
  }

  // -------------------------------------------------------------------------
  // Messages from members
  // -------------------------------------------------------------------------

  handle(m: Member, msg: ClientMsg): void {
    const conn = m.conn;
    if (!conn) return;
    const isHost = m.id === this.host;
    const lobby = this.phase === 'lobby';
    switch (msg.t) {
      case 'leave':
        this.remove(m, `${m.name} left.`);
        return;

      case 'chat': {
        if (!conn.chats.take()) {
          this.deny(m, 'You are sending messages too quickly.', 'rate');
          return;
        }
        const g = this.game;
        const p = g ? g.playerOf.get(m.id) : undefined;
        const color = m.seat >= 0 ? this.seats[m.seat].color : -1;
        const spectating = this.phase === 'playing' && p === undefined;
        const from = spectating ? `${m.name} (watching)` : m.name;
        if (g && msg.allies && p !== undefined) {
          const team = g.state.players[p].team;
          this.broadcast({ t: 'chat', from, text: msg.text, color, allies: true }, (x) => {
            const xp = g.playerOf.get(x.id);
            return xp !== undefined && g.state.players[xp].team === team;
          });
        } else {
          this.broadcast({ t: 'chat', from, text: msg.text, color });
        }
        return;
      }

      case 'signal': {
        // A map signal travels like allied chat: to the sender's team only, and never into the simulation.
        const g = this.game;
        const p = g ? g.playerOf.get(m.id) : undefined;
        if (!g || p === undefined) return; // no match, or a spectator: nobody to point for
        if (!conn.signals.take()) return; // too many: dropped, the sender simply sees no ring
        const team = g.state.players[p].team;
        const x = Math.min(g.state.map.w, Math.max(0, msg.x));
        const y = Math.min(g.state.map.h, Math.max(0, msg.y));
        this.broadcast({ t: 'signal', p, x, y }, (o) => {
          const op = g.playerOf.get(o.id);
          return op !== undefined && g.state.players[op].team === team;
        });
        return;
      }

      case 'cmd': {
        const g = this.game;
        if (!g || g.overAt || g.paused || !m.inGame) return;
        const p = g.playerOf.get(m.id);
        if (p === undefined) return;
        if (!conn.cmds.take()) return; // over the rate limit: dropped
        if (g.pending.length >= MAX_PENDING) return;
        g.pending.push({ p, c: msg.c });
        return;
      }

      case 'hash': {
        const g = this.game;
        if (!g || !m.inGame || msg.n <= m.snapTick) return;
        const want = g.hashes.get(msg.n);
        if (want === undefined || want === msg.h) return;
        m.desyncs++;
        const now = Date.now();
        this.hub.log.warn(
          `room ${this.code}: ${m.name} out of sync at tick ${msg.n} (client ${msg.h}, server ${want}), ${m.desyncs} so far`,
        );
        if (now - m.lastSnap >= this.hub.tuning.resyncMinMs) this.sendGame(m);
        return;
      }

      case 'pause': {
        const g = this.game;
        if (!g || g.overAt) return;
        const p = g.playerOf.get(m.id);
        if (p === undefined || g.state.players[p].defeated) return;
        const now = Date.now();
        if (now - m.lastPause < this.hub.tuning.pauseCooldownMs) return;
        if (g.paused === msg.on) return;
        m.lastPause = now;
        this.setPaused(msg.on, m.name);
        return;
      }

      case 'view': {
        if (!this.game) return;
        if (!msg.on) {
          m.inGame = false;
          return;
        }
        if (!conn.views.take()) return;
        this.sendGame(m);
        return;
      }

      default:
        break;
    }

    // Everything below changes the lobby.
    if (!conn.lobby.take()) {
      this.deny(m, 'Slow down a little.', 'rate');
      return;
    }
    if (!lobby) {
      this.deny(m, 'That has to wait until the match is over.');
      return;
    }
    switch (msg.t) {
      case 'sit': {
        if (msg.seat < 0) {
          if (m.seat < 0) return;
          if (this.spectatorCount() >= MAX_SPECTATORS) {
            this.deny(m, 'There is no room left to watch.');
            return;
          }
          this.vacate(m);
        } else {
          const s = this.seats[msg.seat];
          if (s.kind !== 'open') {
            this.deny(m, 'That seat is taken.');
            return;
          }
          if (m.seat >= 0) {
            // Carry the faction and the hero's class over to the new seat, and a colour that was picked.
            const prev = this.seats[m.seat];
            s.faction = prev.faction;
            s.hero = prev.hero;
            if (prev.picked) {
              const c = s.color;
              s.color = prev.color;
              prev.color = c;
              s.picked = true;
            }
            this.vacate(m);
          }
          this.occupy(m, msg.seat);
          this.dealColors();
        }
        break;
      }

      case 'ready':
        if (m.seat < 0) return;
        this.seats[m.seat].ready = msg.on;
        break;

      case 'set': {
        const s = this.seats[msg.seat];
        const mine = m.seat === msg.seat;
        if (!isHost && !mine) {
          this.deny(m, 'Only the host can change other seats.');
          return;
        }
        if (msg.k === 'team') {
          s.team = msg.v as number;
          this.dealColors();
        } else if (msg.k === 'faction') {
          s.faction = msg.v as string;
        } else if (msg.k === 'hero') {
          s.hero = msg.v as string;
        } else if (msg.k === 'level') {
          if (!isHost) {
            this.deny(m, 'Only the host can change bots.');
            return;
          }
          s.level = msg.v as number;
        } else {
          const c = msg.v as number;
          if (s.color === c) {
            s.picked = true; // asked for the colour the seat was dealt: it is a pick all the same
            return;
          }
          const other = this.seats.find((x) => x.color === c);
          if (other) {
            if (other.kind === 'human' && other.member !== m && !isHost) {
              this.deny(m, 'Another player has that colour.');
              return;
            }
            other.color = s.color;
            other.picked = false;
          }
          s.color = c;
          s.picked = true;
        }
        if (mine && !isHost) s.ready = false;
        break;
      }

      case 'seat': {
        if (!isHost) {
          this.deny(m, 'Only the host can change seats.');
          return;
        }
        const s = this.seats[msg.seat];
        if (s.kind === 'human') {
          this.deny(m, 'A player is sitting there.');
          return;
        }
        s.kind = msg.kind;
        s.member = null;
        s.ready = false;
        if (msg.kind === 'bot' && msg.level) s.level = msg.level;
        break;
      }

      case 'fill': {
        if (!isHost) {
          this.deny(m, 'Only the host can add bots.');
          return;
        }
        for (const s of this.seats) {
          if (msg.level > 0 && s.kind === 'open') {
            s.kind = 'bot';
            s.level = msg.level;
          } else if (msg.level === 0 && s.kind === 'bot') {
            s.kind = 'open';
          }
        }
        break;
      }

      case 'shuffle': {
        if (!isHost) {
          this.deny(m, 'Only the host can shuffle teams.');
          return;
        }
        const occ = shuffleInPlace(this.seats.filter((s) => s.kind === 'human' || s.kind === 'bot'));
        const half = Math.ceil(occ.length / 2);
        occ.forEach((s, i) => {
          s.team = i < half ? 1 : 2;
        });
        this.dealColors();
        this.unreadyAll();
        break;
      }

      case 'cfg': {
        if (!isHost) {
          this.deny(m, 'Only the host can change the settings.');
          return;
        }
        (this.cfg as unknown as Record<string, unknown>)[msg.k] = msg.v;
        this.unreadyAll();
        break;
      }

      case 'kick': {
        if (!isHost) {
          this.deny(m, 'Only the host can remove players.');
          return;
        }
        const target = this.members.get(msg.id);
        if (!target || target === m) return;
        const tc = target.conn;
        this.remove(target, `${target.name} was removed by the host.`);
        if (tc) {
          tc.send({ t: 'error', code: 'kicked', msg: 'The host removed you from the room.', fatal: true });
          tc.close(4001, 'kicked');
        }
        return; // remove() already broadcast
      }

      case 'start':
        if (!isHost) {
          this.deny(m, 'Only the host can start the match.');
          return;
        }
        this.startGame(m);
        return;

      default:
        return;
    }
    this.broadcastRoom();
  }

  private unreadyAll(): void {
    for (const s of this.seats) s.ready = false;
  }

  // -------------------------------------------------------------------------
  // Match
  // -------------------------------------------------------------------------

  /** Why the match cannot start yet, or '' when it can. */
  startBlocker(): string {
    const occ = this.seats.filter((s) => s.kind === 'human' || s.kind === 'bot');
    if (occ.length < 2) return 'Add at least one more player or bot.';
    if (new Set(occ.map((s) => s.team)).size < 2) return 'Put the players on at least two teams.';
    for (const s of occ) {
      if (s.kind !== 'human' || !s.member || s.member.id === this.host) continue;
      if (!s.member.conn) return `${s.member.name} is disconnected.`;
      if (!s.ready) return `${s.member.name} is not ready.`;
    }
    return '';
  }

  private startGame(by: Member): void {
    const why = this.startBlocker();
    if (why) {
      this.deny(by, why);
      return;
    }
    const players: PlayerSetup[] = [];
    const playerOf = new Map<number, number>();
    this.seats.forEach((s, i) => {
      if (s.kind !== 'human' && s.kind !== 'bot') return;
      if (s.kind === 'human' && s.member) playerOf.set(s.member.id, players.length);
      players.push({
        name: s.kind === 'human' && s.member ? s.member.name : BOT_NAMES[i],
        team: s.team - 1,
        color: s.color,
        faction: s.faction === RANDOM ? FACTION_KEYS[Math.floor(Math.random() * FACTION_KEYS.length)] : s.faction,
        ai: s.kind === 'bot' ? s.level : 0,
        hero: s.hero,
      });
    });
    const maps = Object.keys(MAP_TYPES);
    const config: GameConfig = {
      seed: this.cfg.seed || randomSeed(),
      mapType: this.cfg.map === RANDOM ? maps[Math.floor(Math.random() * maps.length)] : this.cfg.map,
      mapSize: this.cfg.mapSize,
      players,
      startRes: this.cfg.startRes,
      popCap: this.cfg.popCap,
      reveal: this.cfg.reveal,
      concord: this.cfg.concord,
      timeLimit: this.cfg.timeLimit,
      mode: this.cfg.mode,
      wilds: this.cfg.wilds,
      camps: this.cfg.camps,
      heroes: this.cfg.heroes,
    };
    let state: GameState;
    try {
      state = createGame(config);
    } catch (err) {
      this.hub.log.warn(`room ${this.code}: createGame failed: ${err instanceof Error ? err.stack : String(err)}`);
      this.deny(by, 'The match could not be created. Try another map or seed.', 'failed');
      return;
    }
    const tuning = this.hub.tuning;
    this.match++;
    this.phase = 'playing';
    this.game = {
      state,
      pending: [],
      hashes: new Map(),
      paused: false,
      pausedBy: '',
      playerOf,
      overAt: 0,
      startAt: Date.now() + tuning.startDelayMs,
      sleeping: false,
      snap: null,
      lastStepMs: 0,
      maxStepMs: 0,
      stepMsSum: 0,
      tickBytes: 0,
    };
    const bots = players.filter((p) => p.ai > 0).length;
    this.hub.log.info(
      `room ${this.code}: match ${this.match} started, ${players.length - bots} human(s), ${bots} bot(s) ` +
        `(${players.filter((p) => p.ai > 0).map((p) => AI_NAMES[p.ai]).join(', ') || 'none'}), map ${config.mapType}, seed ${config.seed}`,
    );
    this.broadcastRoom();
    for (const m of this.members.values()) {
      m.snapTick = -1;
      m.desyncs = 0;
      m.regent = false;
      m.regentLeft = tuning.regentAfterMs;
      if (m.conn) this.sendGame(m);
    }
    this.nextAt = performance.now() + tuning.startDelayMs;
    this.schedule();
  }

  private snapshot(g: Game): string {
    if (!g.snap || g.snap.tick !== g.state.tick) g.snap = { tick: g.state.tick, json: serializeState(g.state) };
    return g.snap.json;
  }

  /** Send the running match to one member: the opening state, a late join, a reconnect or a desync repair. */
  private sendGame(m: Member): void {
    const g = this.game;
    if (!g || !m.conn) return;
    m.inGame = true;
    m.snapTick = g.state.tick;
    m.lastSnap = Date.now();
    m.conn.send({
      t: 'game',
      match: this.match,
      you: g.playerOf.get(m.id) ?? -1,
      snap: this.snapshot(g),
      paused: g.paused,
      by: g.pausedBy,
      startIn: Math.max(0, g.startAt - Date.now()),
    });
    if (g.overAt) m.conn.send({ t: 'over', winner: g.state.winner });
  }

  private setPaused(on: boolean, by: string): void {
    const g = this.game;
    if (!g || g.paused === on) return;
    g.paused = on;
    g.pausedBy = on ? by : '';
    this.broadcast({ t: 'pause', on, by });
    if (on) this.stopClock();
    else this.resumeClock();
  }

  private stopClock(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private resumeClock(): void {
    const g = this.game;
    if (!g) return;
    const wait = Math.max(this.hub.tuning.tickMs, g.startAt - Date.now());
    this.nextAt = performance.now() + wait;
    this.schedule();
  }

  private schedule(): void {
    this.stopClock();
    const now = performance.now();
    let delay = this.nextAt - now;
    // Far behind (a stall): do not replay the lost time in a burst.
    if (delay < -500) {
      this.nextAt = now;
      delay = 0;
    }
    this.timer = setTimeout(this.onTimer, Math.max(0, delay));
  }

  private onTimer = (): void => {
    this.timer = null;
    const g = this.game;
    if (!g || g.paused || this.closed) return;
    if (!this.anyConnected()) {
      g.sleeping = true; // nobody is here: stop the clock until someone returns
      return;
    }
    try {
      this.tick(g);
    } catch (err) {
      this.hub.log.warn(`room ${this.code}: tick failed: ${err instanceof Error ? err.stack : String(err)}`);
      this.abortGame('The match hit a server error and had to stop. Sorry about that.');
      return;
    }
    if (this.game !== g) return; // the match ended during this tick
    this.nextAt += this.hub.tuning.tickMs;
    this.schedule();
  };

  private tick(g: Game): void {
    const cmds = g.pending;
    g.pending = [];
    const t0 = performance.now();
    step(g.state, cmds);
    g.lastStepMs = performance.now() - t0;
    if (g.lastStepMs > g.maxStepMs) g.maxStepMs = g.lastStepMs;
    g.stepMsSum += g.lastStepMs;
    const n = g.state.tick;
    const data = JSON.stringify(
      cmds.length > 0 ? { t: 'tick', n, c: cmds.map((pc) => [pc.p, pc.c]) } : { t: 'tick', n },
    );
    g.tickBytes += data.length;
    for (const m of this.members.values()) if (m.inGame && m.conn) m.conn.sendRaw(data);
    if (n % HASH_EVERY === 0) {
      g.hashes.set(n, hashState(g.state));
      const oldest = n - this.hub.tuning.hashKeep * HASH_EVERY;
      if (g.hashes.size > this.hub.tuning.hashKeep) g.hashes.delete(oldest);
    }
    if (g.overAt === 0 && g.state.winner !== -1) {
      g.overAt = n;
      this.hub.log.info(`room ${this.code}: match ${this.match} decided at tick ${n}, winner ${g.state.winner}`);
      this.broadcast({ t: 'over', winner: g.state.winner });
    }
    if (g.overAt !== 0 && n - g.overAt >= this.hub.tuning.overGraceTicks) this.endGame();
  }

  /** The match is finished: back to the lobby, settings and seats kept, for a rematch. */
  private endGame(): void {
    this.stopClock();
    this.game = null;
    this.phase = 'lobby';
    for (const s of this.seats) s.ready = false;
    for (const m of [...this.members.values()]) {
      m.inGame = false;
      if (!m.conn) this.remove(m, '');
    }
    if (this.closed) return;
    this.broadcastRoom();
  }

  private abortGame(reason: string): void {
    this.broadcast({ t: 'error', code: 'failed', msg: reason });
    this.endGame();
  }

  // -------------------------------------------------------------------------
  // Housekeeping
  // -------------------------------------------------------------------------

  /** Called about once a second. */
  sweep(now: number): void {
    if (this.closed) return;
    const dt = Math.max(0, now - this.lastSweep);
    this.lastSweep = now;
    const tuning = this.hub.tuning;
    const g = this.game;
    for (const m of [...this.members.values()]) {
      if (m.conn) {
        // Back, but not through entered() (which hands the seat back): never leave a regent behind.
        if (m.regent) this.endRegent(m);
        continue;
      }
      if (this.phase === 'lobby') {
        if (now - m.dropAt >= tuning.lobbyGraceMs) this.remove(m, `${m.name} left.`);
      } else if (g && !g.playerOf.has(m.id)) {
        // Was already disconnected when the match began and is not playing in it.
        this.remove(m, '');
      } else if (g && !g.paused && !g.sleeping && !m.regent) {
        // A seat a regent holds waits for its player as long as the match lasts.
        m.dropLeft -= dt;
        m.regentLeft -= dt;
        if (m.dropLeft <= 0) this.remove(m, `${m.name} did not return and forfeits.`);
        else if (tuning.regentAfterMs > 0 && m.regentLeft <= 0) this.startRegent(m);
      }
      if (this.closed) return;
    }
    if (this.emptySince !== 0 && this.phase === 'playing' && now - this.emptySince >= tuning.emptyRoomMs) {
      this.hub.log.info(`room ${this.code}: closed, nobody came back`);
      this.hub.removeRoom(this);
    }
  }

  /** Stop everything; the hub has dropped this room. */
  dispose(): void {
    this.closed = true;
    this.stopClock();
    this.game = null;
    for (const m of this.members.values()) {
      if (m.conn) {
        m.conn.member = null;
        m.conn.room = null;
      }
      m.conn = null;
    }
    this.members.clear();
  }
}
