// The Hearthmarch game server: one Node process that serves the built client
// over HTTP and runs every multiplayer room over a WebSocket at /ws.
//
//   GET /healthz   -> 200 "ok"            (host health checks)
//   GET /api/info  -> JSON status          (rooms, players, uptime)
//   GET /ws        -> WebSocket upgrade    (src/net/protocol.ts)
//   anything else  -> static files from `staticDir` (dist/client)
//
// It faces the public internet, so every client frame is size-limited,
// rate-limited and validated (parseClientMsg) before any game code sees it,
// and no handler is allowed to throw.

import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { parseClientMsg, PROTOCOL_VERSION } from '../src/net/protocol';
import type { ClientMsg, ErrorCode, ServerMsg } from '../src/net/protocol';
import { DEFAULT_TUNING, Room } from './room';
import type { Conn, Hub, Member, Tuning } from './room';
import { createStaticHandler } from './static';
import { Bucket, makeLogger, randomCode } from './util';

export interface ServerOptions {
  /** TCP port; 0 picks a free one (tests). Default 8787. */
  port?: number;
  /** Interface to listen on. Default: all of them. */
  host?: string;
  /** Directory with the built client (index.html, assets/). Omit to serve no files. */
  staticDir?: string;
  /** No log output (tests). */
  quiet?: boolean;
  /** Use X-Forwarded-For as the client address (true behind a hosting proxy). Default true. */
  trustProxy?: boolean;
  /** Reported by /api/info. */
  version?: string;
  tuning?: Partial<Tuning>;
}

export interface GameServer {
  /** The port actually bound. */
  readonly port: number;
  readonly tuning: Tuning;
  /** Live rooms by code (read-only use: tests and diagnostics). */
  readonly rooms: Map<string, Room>;
  connections(): number;
  /** Stop accepting, close every socket, free the port. */
  close(): Promise<void>;
}

/** Frames queued on one socket beyond this many bytes mean the client is not reading: drop it. */
const MAX_BUFFERED = 16 * 1024 * 1024;
/** Malformed frames tolerated per connection before it is closed. */
const MAX_BAD_FRAMES = 30;

const noop = () => {};

class Connection implements Conn {
  member: Member | null = null;
  room: Room | null = null;
  alive = true;
  bad = 0;
  readonly opened = Date.now();
  /** Every frame: a flood closes the socket. */
  readonly all = new Bucket(240, 120);
  readonly cmds = new Bucket(60, 30);
  readonly chats = new Bucket(5, 0.7);
  readonly signals = new Bucket(4, 0.5);
  readonly lobby = new Bucket(40, 10);
  readonly views = new Bucket(3, 0.5);
  readonly joins = new Bucket(6, 0.2);

  constructor(
    readonly id: number,
    readonly ws: WebSocket,
    readonly ip: string,
  ) {}

  send(msg: ServerMsg): void {
    this.sendRaw(JSON.stringify(msg));
  }

  sendRaw(data: string): void {
    const ws = this.ws;
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > MAX_BUFFERED) {
      ws.terminate();
      return;
    }
    ws.send(data, noop);
  }

  close(code: number, reason: string): void {
    const ws = this.ws;
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      try {
        ws.close(code, reason);
      } catch {
        ws.terminate();
      }
    }
  }
}

function plain(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function refuse(socket: Duplex, status: number, text: string): void {
  if (socket.writable) {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }
  socket.destroy();
}

export function startServer(opts: ServerOptions = {}): Promise<GameServer> {
  const tuning: Tuning = { ...DEFAULT_TUNING, ...(opts.tuning ?? {}) };
  const log = makeLogger(!!opts.quiet);
  const trustProxy = opts.trustProxy !== false;
  const statics = createStaticHandler(opts.staticDir);
  const builds = new Set(statics.builds());
  const startedAt = Date.now();
  const rooms = new Map<string, Room>();
  const conns = new Set<Connection>();
  const perIp = new Map<string, number>();
  let nextConnId = 1;
  let closing = false;

  const hub: Hub = {
    tuning,
    log,
    removeRoom(room: Room): void {
      if (rooms.get(room.code) === room) rooms.delete(room.code);
      room.dispose();
    },
  };

  const playerCount = (): number => {
    let n = 0;
    for (const r of rooms.values()) n += r.members.size;
    return n;
  };

  // -------------------------------------------------------------------------
  // HTTP
  // -------------------------------------------------------------------------

  const onRequest = (req: IncomingMessage, res: ServerResponse): void => {
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      plain(res, 400, 'Bad request');
      return;
    }
    if (pathname === '/healthz') {
      plain(res, 200, 'ok');
      return;
    }
    if (pathname === '/api/info') {
      let playing = 0;
      let slowest = 0;
      let stepMs = 0;
      let ticks = 0;
      let tickBytes = 0;
      for (const r of rooms.values()) {
        if (r.game) {
          playing++;
          if (r.game.maxStepMs > slowest) slowest = r.game.maxStepMs;
          stepMs += r.game.stepMsSum;
          ticks += r.game.state.tick;
          tickBytes += r.game.tickBytes;
        }
      }
      plain(
        res,
        200,
        JSON.stringify({
          name: 'hearthmarch',
          version: opts.version ?? '0.0.0',
          protocol: PROTOCOL_VERSION,
          rooms: rooms.size,
          matches: playing,
          players: playerCount(),
          connections: conns.size,
          uptime: Math.round((Date.now() - startedAt) / 1000),
          slowestTickMs: Math.round(slowest * 100) / 100,
          // Running matches only: mean simulation cost per tick, and tick traffic sent to each client so far.
          avgTickMs: ticks > 0 ? Math.round((stepMs / ticks) * 1000) / 1000 : 0,
          ticks,
          tickBytes,
        }),
        'application/json; charset=utf-8',
      );
      return;
    }
    if (pathname === '/ws') {
      plain(res, 426, 'This address speaks WebSocket only.');
      return;
    }
    statics.handle(req, res, pathname).catch(() => {
      if (!res.headersSent) plain(res, 500, 'Server error');
      else res.destroy();
    });
  };

  const server: Server = createServer(onRequest);
  // Hosting proxies keep idle connections open for about a minute; outlast them.
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
  server.on('clientError', (_err, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    else socket.destroy();
  });

  // -------------------------------------------------------------------------
  // WebSocket
  // -------------------------------------------------------------------------

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: tuning.maxPayload,
    // Snapshots are large and compress well; ticks are tiny and are sent as they are.
    perMessageDeflate: {
      threshold: 1024,
      serverNoContextTakeover: true,
      clientNoContextTakeover: true,
      zlibDeflateOptions: { level: 6, memLevel: 8 },
      concurrencyLimit: 8,
    },
  });

  const clientIp = (req: IncomingMessage): string => {
    if (trustProxy) {
      const xff = req.headers['x-forwarded-for'];
      const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim();
      if (first && first.length <= 64) return first;
    }
    return req.socket.remoteAddress ?? 'unknown';
  };

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', noop);
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      refuse(socket, 400, 'Bad Request');
      return;
    }
    if (pathname !== '/ws') {
      refuse(socket, 404, 'Not Found');
      return;
    }
    const ip = clientIp(req);
    if (closing || conns.size >= tuning.maxConns || (perIp.get(ip) ?? 0) >= tuning.maxConnsPerIp) {
      refuse(socket, 503, 'Service Unavailable');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onSocket(ws, ip));
  });

  const fail = (conn: Connection, code: ErrorCode, msg: string, fatal = false): void => {
    conn.send({ t: 'error', code, msg, fatal: fatal || undefined });
    if (fatal) conn.close(4000, code);
  };

  const versionOk = (conn: Connection, v: number, build: string | undefined): boolean => {
    if (v !== PROTOCOL_VERSION || (build && builds.size > 0 && !builds.has(build))) {
      fail(conn, 'version', 'This page is out of date. Refresh it to load the current version of the game.', true);
      return false;
    }
    return true;
  };

  const enter = (conn: Connection, msg: ClientMsg): void => {
    if (msg.t === 'create') {
      if (!conn.joins.take()) {
        fail(conn, 'rate', 'Too many attempts. Wait a moment and try again.');
        return;
      }
      if (!versionOk(conn, msg.v, msg.build)) return;
      if (rooms.size >= tuning.maxRooms) {
        fail(conn, 'busy', 'The server is full right now. Try again in a little while.');
        return;
      }
      let code = randomCode();
      for (let i = 0; i < 50 && rooms.has(code); i++) code = randomCode();
      if (rooms.has(code)) {
        fail(conn, 'busy', 'The server is full right now. Try again in a little while.');
        return;
      }
      const room = new Room(hub, code);
      rooms.set(code, room);
      const m = room.join(conn, msg.name);
      if (typeof m === 'string') {
        hub.removeRoom(room);
        fail(conn, m, 'The room could not be opened.');
        return;
      }
      log.info(`room ${code}: opened by ${m.name} (${rooms.size} room(s), ${conns.size} connection(s))`);
      conn.send({ t: 'welcome', id: m.id, token: m.token, room: room.view() });
      room.entered(m, true, false);
      return;
    }
    if (msg.t === 'join') {
      if (!conn.joins.take()) {
        fail(conn, 'rate', 'Too many attempts. Wait a moment and try again.');
        return;
      }
      if (!versionOk(conn, msg.v, msg.build)) return;
      const room = rooms.get(msg.room);
      if (!room) {
        fail(conn, 'notfound', `There is no room ${msg.room}. Check the code, or ask for a new link.`);
        return;
      }
      let m: Member | null = null;
      let resumed = false;
      if (msg.token) {
        m = room.resume(conn, msg.token, !!msg.soft, msg.name);
        resumed = m !== null;
      }
      if (!m) {
        const j = room.join(conn, msg.name);
        if (typeof j === 'string') {
          fail(conn, j, j === 'full' ? `Room ${msg.room} is full.` : `There is no room ${msg.room}.`);
          return;
        }
        m = j;
      }
      conn.send({ t: 'welcome', id: m.id, token: m.token, room: room.view() });
      room.entered(m, msg.view !== false, resumed);
      return;
    }
    // Anything else before entering a room is ignored.
  };

  const onFrame = (conn: Connection, raw: string): void => {
    conn.alive = true;
    if (!conn.all.take()) {
      // A flood: say why once, then hang up.
      fail(conn, 'rate', 'Too many messages.', true);
      return;
    }
    const msg = parseClientMsg(raw);
    if (!msg) {
      if (++conn.bad > MAX_BAD_FRAMES) conn.close(1008, 'malformed');
      return;
    }
    if (msg.t === 'ping') {
      conn.send({ t: 'pong', id: msg.id });
      return;
    }
    const member = conn.member;
    const room = conn.room;
    if (member && room) {
      if (msg.t === 'create' || msg.t === 'join') return;
      room.handle(member, msg);
    } else {
      enter(conn, msg);
    }
  };

  const onSocket = (ws: WebSocket, ip: string): void => {
    const conn = new Connection(nextConnId++, ws, ip);
    conns.add(conn);
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        if (++conn.bad > MAX_BAD_FRAMES) conn.close(1003, 'text frames only');
        return;
      }
      try {
        onFrame(conn, data.toString());
      } catch (err) {
        // A bug in a handler must never take the server down or reach the client.
        log.warn(`handler error: ${err instanceof Error ? err.stack : String(err)}`);
      }
    });
    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('error', noop); // for example an oversized frame; 'close' follows
    ws.on('close', () => {
      conns.delete(conn);
      const n = (perIp.get(ip) ?? 1) - 1;
      if (n <= 0) perIp.delete(ip);
      else perIp.set(ip, n);
      try {
        if (conn.member && conn.room) conn.room.detach(conn.member);
      } catch (err) {
        log.warn(`detach error: ${err instanceof Error ? err.stack : String(err)}`);
      }
    });
  };

  // -------------------------------------------------------------------------
  // Timers
  // -------------------------------------------------------------------------

  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      try {
        room.sweep(now);
      } catch (err) {
        log.warn(`sweep error: ${err instanceof Error ? err.stack : String(err)}`);
      }
    }
    for (const conn of conns) {
      if (!conn.member && now - conn.opened > tuning.joinTimeoutMs) conn.close(4003, 'idle');
    }
  }, 1000);

  const pingTimer = setInterval(() => {
    for (const conn of conns) {
      if (!conn.alive) {
        conn.ws.terminate();
        continue;
      }
      conn.alive = false;
      if (conn.ws.readyState === WebSocket.OPEN) conn.ws.ping(noop);
    }
  }, tuning.pingMs);

  const close = (): Promise<void> => {
    if (closing) return Promise.resolve();
    closing = true;
    clearInterval(sweepTimer);
    clearInterval(pingTimer);
    for (const room of [...rooms.values()]) hub.removeRoom(room);
    for (const conn of conns) conn.close(1001, 'server shutting down');
    return new Promise<void>((resolve) => {
      const finish = () => {
        for (const conn of conns) conn.ws.terminate();
        wss.close();
        server.closeAllConnections();
        resolve();
      };
      server.close(noop);
      // Give close frames a moment to leave, then cut whatever is still open.
      setTimeout(finish, conns.size > 0 ? 120 : 0);
    });
  };

  return new Promise<GameServer>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 8787, opts.host, () => {
      server.off('error', reject);
      server.on('error', (err) => log.warn(`http server error: ${err.message}`));
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : (opts.port ?? 8787);
      log.info(
        `Hearthmarch server listening on port ${port}` +
          (statics.root ? `, serving ${statics.root}` : ', no client build to serve (API and WebSocket only)'),
      );
      void statics.warm();
      resolve({ port, tuning, rooms, connections: () => conns.size, close });
    });
  });
}
