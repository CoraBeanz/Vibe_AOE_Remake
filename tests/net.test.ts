// Multiplayer end to end: the real server on an ephemeral port, real
// WebSockets, and real NetClient/NetDriver instances playing real matches.
//
// The server's clock is sped up (5 ms per tick instead of 50) and every
// client is pumped with simulated frame times, so a few hundred ticks take a
// couple of seconds. Nothing here asserts on wall-clock time.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket as RawSocket } from 'ws';
import type { GameServer } from '../server/server';
import { startServer } from '../server/server';
import { NetClient, NetDriver, rememberedRoom } from '../src/net/netdriver';
import { parseClientMsg, PROTOCOL_VERSION, validateCommand } from '../src/net/protocol';
import type { ChatMsg, RoomState } from '../src/net/protocol';
import { canPlace, hashState, HERO_KEYS, heroForSeat, heroOf, RT_TREE, serializeState, UNITS } from '../src/sim';
import type { GameState } from '../src/sim';
import { DEFAULT_TUNING, Room } from '../server/room';
import type { Conn, Game, Member, Tuning } from '../server/room';
import { Bucket } from '../server/util';
import { deserializeState, step } from '../src/sim';
import type { GameMsg, ServerMsg, TickMsg } from '../src/net/protocol';

const FAST = {
  tickMs: 5,
  startDelayMs: 30,
  overGraceTicks: 10,
  pauseCooldownMs: 0,
  resyncMinMs: 0,
};

async function until(cond: () => boolean, what: string, ms = 30000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 4));
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One player: a NetClient plus whatever match it is currently shown. */
class Peer {
  readonly client: NetClient;
  driver: NetDriver | null = null;
  games = 0;
  readonly notices: string[] = [];
  readonly chats: ChatMsg[] = [];
  readonly gameChat: string[] = [];
  /** True while the page is "in a background tab": the browser stops calling update(). */
  frozen = false;
  private t = 1000;

  constructor(url: string, remember = false) {
    this.client = new NetClient({ url, remember });
    this.client.onGame = (d) => {
      this.driver = d;
      this.games++;
      d.onChat = (from, text) => this.gameChat.push(`${from}|${text}`);
    };
    this.client.onNotice = (_code, msg) => this.notices.push(msg);
    this.client.onChat = (m) => this.chats.push(m);
  }

  get room(): RoomState {
    if (!this.client.room) throw new Error('not in a room');
    return this.client.room;
  }

  get d(): NetDriver {
    if (!this.driver) throw new Error('no match');
    return this.driver;
  }

  /** One simulated 50 ms frame. */
  pump(): void {
    const d = this.driver;
    if (!d || d.disposed || this.frozen) return;
    this.t += 50;
    d.update(this.t, () => {});
  }
}

const peers = new Set<Peer>();
let pumpTimer: ReturnType<typeof setInterval>;

function peer(server: GameServer, remember = false): Peer {
  const p = new Peer(`ws://127.0.0.1:${server.port}/ws`, remember);
  peers.add(p);
  return p;
}

/** The whole plain state, in a form two peers can be compared by. */
function plain(state: GameState): unknown {
  return JSON.parse(serializeState(state));
}

/**
 * Pause the match, wait until every peer has played everything the server
 * sent, and require every peer's complete state to equal the server's.
 */
async function expectInSync(server: GameServer, code: string, pauser: Peer, all: Peer[]): Promise<number> {
  const g = server.rooms.get(code)?.game;
  if (!g) throw new Error('no match on the server');
  pauser.d.requestPause(true);
  await until(() => g.paused, 'the server to pause');
  const n = g.state.tick;
  await until(
    () => all.every((p) => p.d.state.tick === n && p.d.backlog() === 0 && p.d.paused),
    `every peer to reach tick ${n} and see the pause`,
  );
  const want = hashState(g.state);
  const full = plain(g.state);
  for (const p of all) {
    expect(hashState(p.d.state)).toBe(want);
    expect(plain(p.d.state)).toEqual(full);
    expect(p.d.paused).toBe(true);
  }
  return n;
}

async function resume(server: GameServer, code: string, by: Peer): Promise<void> {
  const g = server.rooms.get(code)?.game;
  if (!g) throw new Error('no match on the server');
  by.d.requestPause(false);
  await until(() => !g.paused, 'the server to resume');
}

function nearestTree(state: GameState, x: number, y: number): number {
  const { w, h, resT } = state.map;
  let best = -1;
  let bd = Infinity;
  for (let i = 0; i < w * h; i++) {
    if (resT[i] !== RT_TREE) continue;
    const dx = (i % w) + 0.5 - x;
    const dy = Math.floor(i / w) + 0.5 - y;
    const d = dx * dx + dy * dy;
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

beforeAll(() => {
  pumpTimer = setInterval(() => {
    for (const p of peers) p.pump();
  }, 1);
});

afterAll(() => {
  clearInterval(pumpTimer);
});

/** Close every peer and the server at the end of a describe block. */
async function shutdown(server: GameServer): Promise<void> {
  for (const p of peers) p.client.close();
  peers.clear();
  await server.close();
}

describe('protocol validation', () => {
  it('accepts well-formed commands and returns clean copies', () => {
    expect(validateCommand({ t: 'move', ids: [1, 2], x: 3.5, y: 4, am: true, junk: 1 })).toEqual({
      t: 'move', ids: [1, 2], x: 3.5, y: 4, am: true,
    });
    expect(validateCommand({ t: 'train', ids: [7], unit: 'villager' })).toEqual({ t: 'train', ids: [7], unit: 'villager' });
    expect(validateCommand({ t: 'build', ids: [7], type: 'house', tx: 10, ty: 12, q: true })).toEqual({
      t: 'build', ids: [7], type: 'house', tx: 10, ty: 12, q: true,
    });
    expect(validateCommand({ t: 'resign', extra: true })).toEqual({ t: 'resign' });
    expect(validateCommand({ t: 'patrol', ids: [1, 2], x: 3.5, y: 4, q: true, am: true, bx: 9 })).toEqual({
      t: 'patrol', ids: [1, 2], x: 3.5, y: 4, q: true,
    });
    expect(validateCommand({ t: 'patrol', ids: [7], x: 0, y: 0, q: 1 })).toEqual({ t: 'patrol', ids: [7], x: 0, y: 0 });
    for (const s of [0, 1, 2]) {
      expect(validateCommand({ t: 'stance', ids: [7, 8], s, junk: 1 })).toEqual({ t: 'stance', ids: [7, 8], s });
    }
    // Shelter: units into a building, and out of it again (everybody, or the one named).
    expect(validateCommand({ t: 'garrison', ids: [7, 8], id: 4, q: true, junk: 1 })).toEqual({ t: 'garrison', ids: [7, 8], id: 4, q: true });
    expect(validateCommand({ t: 'garrison', ids: [7], id: 4, q: 1 })).toEqual({ t: 'garrison', ids: [7], id: 4 });
    expect(validateCommand({ t: 'eject', ids: [4], junk: 1 })).toEqual({ t: 'eject', ids: [4] });
    expect(validateCommand({ t: 'eject', ids: [4, 5], unit: 9 })).toEqual({ t: 'eject', ids: [4, 5], unit: 9 });
  });

  it('rejects malformed and hostile commands', () => {
    const bad: unknown[] = [
      null, undefined, 1, 'move', [], {},
      { t: 'move' },
      { t: 'move', ids: [], x: 1, y: 1 },
      { t: 'move', ids: [1], x: NaN, y: 1 },
      { t: 'move', ids: [1], x: Infinity, y: 1 },
      { t: 'move', ids: [1.5], x: 1, y: 1 },
      { t: 'move', ids: ['1'], x: 1, y: 1 },
      { t: 'move', ids: { length: 1, 0: 1 }, x: 1, y: 1 },
      { t: 'move', ids: new Array(401).fill(1), x: 1, y: 1 },
      { t: 'build', ids: [1], type: '__proto__', tx: 1, ty: 1 },
      { t: 'build', ids: [1], type: 'constructor', tx: 1, ty: 1 },
      { t: 'build', ids: [1], type: ['house'], tx: 1, ty: 1 },
      { t: 'build', ids: [1], type: 'house', tx: -1, ty: 1 },
      { t: 'train', ids: [1], unit: 'toString' },
      { t: 'train', ids: [1], unit: 'hasOwnProperty' },
      { t: 'research', id: 1, tech: 'valueOf' },
      { t: 'cancel', id: 1, idx: -1 },
      { t: 'cancel', id: 1, idx: 1e9 },
      { t: 'rally', ids: [1], x: 1, y: 1, tile: -5 },
      { t: 'attack', ids: [1], id: 0 },
      { t: 'patrol' },
      { t: 'patrol', ids: [1] },
      { t: 'patrol', ids: [1], x: 1 },
      { t: 'patrol', ids: [], x: 1, y: 1 },
      { t: 'patrol', ids: [1], x: NaN, y: 1 },
      { t: 'patrol', ids: [1], x: 1, y: -Infinity },
      { t: 'patrol', ids: [1], x: '1', y: 1 },
      { t: 'patrol', ids: [0], x: 1, y: 1 },
      { t: 'patrol', ids: new Array(401).fill(1), x: 1, y: 1 },
      { t: 'stance' },
      { t: 'stance', ids: [1] },
      { t: 'stance', s: 1 },
      { t: 'stance', ids: [], s: 1 },
      { t: 'stance', ids: [1], s: 3 },
      { t: 'stance', ids: [1], s: -1 },
      { t: 'stance', ids: [1], s: 1.5 },
      { t: 'stance', ids: [1], s: '1' },
      { t: 'stance', ids: [1], s: NaN },
      { t: 'stance', ids: [1], s: null },
      { t: 'stance', ids: [1], s: [1] },
      { t: 'stance', ids: ['1'], s: 1 },
      { t: 'garrison' },
      { t: 'garrison', ids: [1] },
      { t: 'garrison', id: 4 },
      { t: 'garrison', ids: [], id: 4 },
      { t: 'garrison', ids: [1], id: 0 },
      { t: 'garrison', ids: [1], id: 1.5 },
      { t: 'garrison', ids: [1], id: '4' },
      { t: 'garrison', ids: [1], id: NaN },
      { t: 'garrison', ids: ['1'], id: 4 },
      { t: 'garrison', ids: new Array(401).fill(1), id: 4 },
      { t: 'eject' },
      { t: 'eject', ids: [] },
      { t: 'eject', ids: 4 },
      { t: 'eject', ids: [4], unit: 0 },
      { t: 'eject', ids: [4], unit: -1 },
      { t: 'eject', ids: [4], unit: 1.5 },
      { t: 'eject', ids: [4], unit: '9' },
      { t: 'eject', ids: [4], unit: null },
      { t: '__proto__' },
      { t: 'constructor' },
      { t: 'toString' },
    ];
    for (const c of bad) expect(validateCommand(c)).toBeNull();
  });

  it('rejects malformed frames without throwing', () => {
    const bad = [
      '', 'x', 'null', '[]', '1', '"hi"', '{}', '{"t":1}', '{"t":"nope"}', '{"t":"__proto__"}',
      '{"t":"create"}',
      '{"t":"create","v":1,"name":""}',
      '{"t":"create","v":1,"name":"\\u200b\\u200b"}',
      '{"t":"join","v":1,"name":"A","room":"AAAAA"}',
      '{"t":"join","v":1,"name":"A","room":"BCDFG","token":"<script>"}',
      '{"t":"set","seat":0,"k":"__proto__","v":1}',
      '{"t":"set","seat":8,"k":"team","v":1}',
      '{"t":"set","seat":0,"k":"team","v":99}',
      '{"t":"set","seat":0,"k":"faction","v":"constructor"}',
      '{"t":"cfg","k":"constructor","v":1}',
      '{"t":"cfg","k":"map","v":"__proto__"}',
      '{"t":"cfg","k":"popCap","v":100000}',
      '{"t":"sit","seat":99}',
      '{"t":"kick","id":"x"}',
      '{"t":"cmd","c":null}',
      '{"t":"cmd"}',
      '{"t":"hash","n":-1,"h":1}',
      '{"t":"chat","text":"   "}',
      '{"t":"chat","text":5}',
      '{"t":"pause","on":"yes"}',
    ];
    for (const raw of bad) expect(parseClientMsg(raw)).toBeNull();
    expect(parseClientMsg('{"t":"chat","text":"  hi\\u0000 there  "}')).toEqual({ t: 'chat', text: 'hi there' });
    expect(parseClientMsg(`{"t":"create","v":${PROTOCOL_VERSION},"name":"  Dana\\n\\u202e  "}`)).toMatchObject({ name: 'Dana' });
    expect(parseClientMsg('{"t":"join","v":1,"name":"A","room":" bc-dfg "}')).toMatchObject({ room: 'BCDFG' });
  });

  it('accepts a map signal only with two finite coordinates', () => {
    expect(parseClientMsg('{"t":"signal","x":12.5,"y":40,"extra":"dropped"}')).toEqual({ t: 'signal', x: 12.5, y: 40 });
    const bad = [
      '{"t":"signal"}',
      '{"t":"signal","x":12}',
      '{"t":"signal","x":"12","y":40}',
      '{"t":"signal","x":null,"y":40}',
      '{"t":"signal","x":1e9,"y":40}',
      '{"t":"signal","x":[1],"y":{}}',
    ];
    for (const raw of bad) expect(parseClientMsg(raw)).toBeNull();
  });

  it('takes a Concord countdown and a time limit only from the lists a lobby offers', () => {
    for (const v of [0, 6, 10, 15]) expect(parseClientMsg(`{"t":"cfg","k":"concord","v":${v}}`)).toEqual({ t: 'cfg', k: 'concord', v });
    for (const v of [0, 30, 45, 60, 90, 120]) expect(parseClientMsg(`{"t":"cfg","k":"timeLimit","v":${v}}`)).toEqual({ t: 'cfg', k: 'timeLimit', v });
    expect(parseClientMsg('{"t":"cfg","k":"concord","v":10,"extra":"dropped"}')).toEqual({ t: 'cfg', k: 'concord', v: 10 });
    const bad = [
      '{"t":"cfg","k":"concord"}',
      '{"t":"cfg","k":"concord","v":7}',
      '{"t":"cfg","k":"concord","v":-6}',
      '{"t":"cfg","k":"concord","v":6.5}',
      '{"t":"cfg","k":"concord","v":"6"}',
      '{"t":"cfg","k":"concord","v":true}',
      '{"t":"cfg","k":"concord","v":null}',
      '{"t":"cfg","k":"concord","v":[6]}',
      '{"t":"cfg","k":"concord","v":1e9}',
      '{"t":"cfg","k":"timeLimit"}',
      '{"t":"cfg","k":"timeLimit","v":6}',
      '{"t":"cfg","k":"timeLimit","v":31}',
      '{"t":"cfg","k":"timeLimit","v":-30}',
      '{"t":"cfg","k":"timeLimit","v":"30"}',
      '{"t":"cfg","k":"timeLimit","v":false}',
      '{"t":"cfg","k":"timeLimit","v":{"valueOf":30}}',
      '{"t":"cfg","k":"timelimit","v":30}',
      '{"t":"cfg","k":"wonBy","v":1}',
    ];
    for (const raw of bad) expect(parseClientMsg(raw)).toBeNull();
  });

  it('takes the heroes setting only as on or off, and the class of a seat only from the four there are', () => {
    expect(parseClientMsg('{"t":"cfg","k":"heroes","v":true}')).toEqual({ t: 'cfg', k: 'heroes', v: true });
    expect(parseClientMsg('{"t":"cfg","k":"heroes","v":false,"extra":"dropped"}')).toEqual({ t: 'cfg', k: 'heroes', v: false });
    expect(HERO_KEYS.length).toBe(4);
    for (const k of HERO_KEYS) expect(parseClientMsg(`{"t":"set","seat":2,"k":"hero","v":"${k}"}`)).toEqual({ t: 'set', seat: 2, k: 'hero', v: k });
    const bad = [
      '{"t":"cfg","k":"heroes"}',
      '{"t":"cfg","k":"heroes","v":1}',
      '{"t":"cfg","k":"heroes","v":"true"}',
      '{"t":"cfg","k":"heroes","v":null}',
      '{"t":"cfg","k":"heroes","v":[true]}',
      '{"t":"cfg","k":"hero","v":true}',
      '{"t":"set","seat":2,"k":"hero"}',
      '{"t":"set","seat":2,"k":"hero","v":"militia"}',
      '{"t":"set","seat":2,"k":"hero","v":"random"}',
      '{"t":"set","seat":2,"k":"hero","v":"toString"}',
      '{"t":"set","seat":2,"k":"hero","v":"Oathblade"}',
      '{"t":"set","seat":2,"k":"hero","v":0}',
      '{"t":"set","seat":2,"k":"hero","v":["oathblade"]}',
      '{"t":"set","seat":-1,"k":"hero","v":"oathblade"}',
      '{"t":"set","seat":8,"k":"hero","v":"oathblade"}',
      '{"t":"set","seat":2,"k":"heroes","v":"oathblade"}',
    ];
    for (const raw of bad) expect(parseClientMsg(raw), raw).toBeNull();
  });

  it('takes market trades and tribute only in the shapes the game offers', () => {
    expect(validateCommand({ t: 'trade', id: 7, res: 0, buy: false, junk: 1 })).toEqual({ t: 'trade', id: 7, res: 0, buy: false });
    expect(validateCommand({ t: 'trade', id: 7, res: 1, buy: true, n: 5 })).toEqual({ t: 'trade', id: 7, res: 1, buy: true, n: 5 });
    expect(validateCommand({ t: 'trade', id: 7, res: 3, buy: true, n: 1 })).toEqual({ t: 'trade', id: 7, res: 3, buy: true, n: 1 });
    expect(validateCommand({ t: 'tribute', to: 3, res: 2, amount: 500, junk: 1 })).toEqual({ t: 'tribute', to: 3, res: 2, amount: 500 });
    expect(validateCommand({ t: 'tribute', to: 0, res: 0, amount: 100 })).toEqual({ t: 'tribute', to: 0, res: 0, amount: 100 });
    expect(validateCommand({ t: 'tribute', to: 7, res: 3, amount: 1000 })).toEqual({ t: 'tribute', to: 7, res: 3, amount: 1000 });
    const bad: unknown[] = [
      { t: 'trade' },
      { t: 'trade', id: 7, res: 0 },
      { t: 'trade', id: 7, res: 0, buy: 1 },
      { t: 'trade', id: 7, res: 0, buy: 'true' },
      { t: 'trade', id: 0, res: 0, buy: true },
      { t: 'trade', id: -1, res: 0, buy: true },
      { t: 'trade', id: 1.5, res: 0, buy: true },
      { t: 'trade', id: '7', res: 0, buy: true },
      { t: 'trade', id: 7, res: 2, buy: true }, // gold is the money, not a ware
      { t: 'trade', id: 7, res: 4, buy: true },
      { t: 'trade', id: 7, res: -1, buy: true },
      { t: 'trade', id: 7, res: 0.5, buy: true },
      { t: 'trade', id: 7, res: '0', buy: true },
      { t: 'trade', id: 7, res: NaN, buy: true },
      { t: 'trade', id: 7, res: 'constructor', buy: true },
      { t: 'trade', id: 7, res: 0, buy: true, n: 0 },
      { t: 'trade', id: 7, res: 0, buy: true, n: 6 },
      { t: 'trade', id: 7, res: 0, buy: true, n: 1.5 },
      { t: 'trade', id: 7, res: 0, buy: true, n: '2' },
      { t: 'trade', id: 7, res: 0, buy: true, n: null },
      { t: 'trade', id: 7, res: 0, buy: true, n: 1e9 },
      { t: 'tribute' },
      { t: 'tribute', to: 1, res: 0 },
      { t: 'tribute', to: 1, res: 0, amount: 0 },
      { t: 'tribute', to: 1, res: 0, amount: 50 },
      { t: 'tribute', to: 1, res: 0, amount: 150 },
      { t: 'tribute', to: 1, res: 0, amount: 1100 },
      { t: 'tribute', to: 1, res: 0, amount: -100 },
      { t: 'tribute', to: 1, res: 0, amount: 1e9 },
      { t: 'tribute', to: 1, res: 0, amount: '100' },
      { t: 'tribute', to: 1, res: 0, amount: Infinity },
      { t: 'tribute', to: -1, res: 0, amount: 100 },
      { t: 'tribute', to: 8, res: 0, amount: 100 },
      { t: 'tribute', to: 1.5, res: 0, amount: 100 },
      { t: 'tribute', to: '1', res: 0, amount: 100 },
      { t: 'tribute', to: 1, res: 4, amount: 100 },
      { t: 'tribute', to: 1, res: -1, amount: 100 },
      { t: 'tribute', to: 1, res: 'gold', amount: 100 },
    ];
    for (const c of bad) expect(validateCommand(c)).toBeNull();
  });

  it('takes a wall line only as a palisade or a stone wall between two whole tiles', () => {
    const ok = { t: 'wall', ids: [1, 2], type: 'palisade', x0: 10, y0: 12, x1: 30, y1: 12 };
    expect(validateCommand({ ...ok, junk: 1 })).toEqual(ok);
    expect(validateCommand({ ...ok, type: 'wall', q: true })).toEqual({ ...ok, type: 'wall', q: true });
    expect(validateCommand({ ...ok, q: 'yes' })).toEqual(ok);
    expect(validateCommand({ ...ok, x0: 0, y0: 0, x1: 4096, y1: 4096 })).toEqual({ ...ok, x0: 0, y0: 0, x1: 4096, y1: 4096 });
    // A gate goes down one at a time, as any building does.
    expect(validateCommand({ t: 'build', ids: [1], type: 'gate', tx: 10, ty: 12 })).toEqual({ t: 'build', ids: [1], type: 'gate', tx: 10, ty: 12 });
    const bad: unknown[] = [
      { t: 'wall' },
      { ...ok, ids: undefined },
      { ...ok, ids: 'all' },
      { ...ok, ids: [1, 'x'] },
      { ...ok, ids: [1.5] },
      { ...ok, type: 'gate' },
      { ...ok, type: 'hall' },
      { ...ok, type: 'house' },
      { ...ok, type: 'villager' },
      { ...ok, type: 'constructor' },
      { ...ok, type: '__proto__' },
      { ...ok, type: 3 },
      { ...ok, type: null },
      { ...ok, type: undefined },
      { ...ok, x0: -1 },
      { ...ok, y0: 4097 },
      { ...ok, x1: 10.5 },
      { ...ok, y1: '12' },
      { ...ok, x0: NaN },
      { ...ok, y0: Infinity },
      { ...ok, x1: null },
      { ...ok, y1: undefined },
      { ...ok, x1: 1e12 },
    ];
    for (const c of bad) expect(validateCommand(c)).toBeNull();
    // Through the frame parser too: a good line passes as a command, a bad one drops the whole frame.
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', c: ok }))).toEqual({ t: 'cmd', c: ok });
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', c: { ...ok, type: 'gate' } }))).toBeNull();
  });
});

describe('rooms and matches', () => {
  let server: GameServer;
  let a: Peer;
  let b: Peer;
  let code = '';

  beforeAll(async () => {
    server = await startServer({ port: 0, quiet: true, tuning: FAST });
  });

  afterAll(async () => {
    await shutdown(server);
  });

  it('creates a room, joins it by code and sets up seats, bots and settings', async () => {
    a = peer(server);
    a.client.create('Avery');
    await until(() => a.client.state === 'open', 'A to be welcomed');
    code = a.room.code;
    expect(code).toMatch(/^[BCDFGHJKLMNPQRSTVWXZ]{5}$/);
    expect(a.client.isHost()).toBe(true);
    expect(a.room.phase).toBe('lobby');
    expect(a.room.seats).toHaveLength(8);
    // Default layout is two teams of four.
    expect(a.room.seats.map((s) => s.team)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
    expect(a.room.seats[0]).toMatchObject({ kind: 'human', name: 'Avery' });

    b = peer(server);
    b.client.join(code.toLowerCase().toUpperCase(), 'Blake');
    await until(() => b.client.state === 'open', 'B to be welcomed');
    // Newcomers are seated on the smaller team: the second player faces the first.
    await until(() => a.room.seats[4].kind === 'human', 'A to see B');
    expect(b.client.isHost()).toBe(false);
    expect(b.client.seat()).toMatchObject({ name: 'Blake', team: 2 });

    // A third player evens the teams out again; the same name gets a distinct one.
    const c = peer(server);
    c.client.join(code, 'Blake');
    await until(() => c.client.state === 'open', 'C to be welcomed');
    expect(c.client.seat()).toMatchObject({ name: 'Blake 2', team: 1 });
    await until(() => a.room.seats[1].id === c.client.me, 'A to see C');
    c.client.leave();
    await until(() => a.room.seats[1].kind === 'open', 'C to be gone');

    // B moves to another seat and back, then picks a faction and colour.
    b.client.send({ t: 'sit', seat: 6 });
    await until(() => a.room.seats[6].id === b.client.me, 'B to move');
    expect(a.room.seats[4].kind).toBe('open');
    b.client.send({ t: 'sit', seat: 4 });
    await until(() => a.room.seats[4].id === b.client.me, 'B to move back');
    b.client.send({ t: 'set', seat: 4, k: 'faction', v: 'thornwood' });
    b.client.send({ t: 'set', seat: 4, k: 'color', v: 6 });
    await until(() => a.room.seats[4].faction === 'thornwood' && a.room.seats[4].color === 6, "B's choices");
    // Colours stay unique: the seat that had colour 6 took B's old one.
    expect(new Set(a.room.seats.map((s) => s.color)).size).toBe(8);

    // Only the host changes settings and bots.
    b.client.send({ t: 'cfg', k: 'popCap', v: 100 });
    b.client.send({ t: 'seat', seat: 2, kind: 'bot', level: 4 });
    b.client.send({ t: 'start' });
    await until(() => b.notices.length >= 3, 'B to be refused');
    const truth = server.rooms.get(code)!;
    expect(truth.cfg.popCap).toBe(200);
    expect(truth.seats[2].kind).toBe('open');
    expect(truth.phase).toBe('lobby');
    // B cannot sit on A.
    b.client.send({ t: 'sit', seat: 0 });
    await until(() => b.notices.length >= 4, 'B to be refused a taken seat');
    expect(truth.view().seats[0].id).toBe(a.client.me);
    expect(truth.view().seats[4].id).toBe(b.client.me);

    a.client.send({ t: 'fill', level: 2 });
    await until(() => a.room.seats.every((s) => s.kind !== 'open'), 'bots everywhere');
    expect(a.room.seats.filter((s) => s.kind === 'bot')).toHaveLength(6);
    a.client.send({ t: 'fill', level: 0 });
    await until(() => a.room.seats.filter((s) => s.kind === 'bot').length === 0, 'bots removed');
    a.client.send({ t: 'seat', seat: 5, kind: 'bot', level: 3 });
    a.client.send({ t: 'seat', seat: 7, kind: 'closed' });
    a.client.send({ t: 'cfg', k: 'map', v: 'gloamwood' });
    a.client.send({ t: 'cfg', k: 'popCap', v: 150 });
    a.client.send({ t: 'cfg', k: 'seed', v: 4242 });
    await until(() => b.room.cfg.seed === 4242, 'settings to reach B');
    expect(b.room.cfg).toMatchObject({ map: 'gloamwood', popCap: 150 });
    expect(b.room.seats[5]).toMatchObject({ kind: 'bot', level: 3, team: 2 });
    expect(b.room.seats[7].kind).toBe('closed');

    // Lobby chat reaches everyone.
    b.client.send({ t: 'chat', text: 'ready when you are' });
    await until(() => a.chats.some((m) => m.text === 'ready when you are' && m.from === 'Blake'), 'chat');
  });

  it('starts only when every human is ready, and both peers get the match', async () => {
    a.notices.length = 0;
    a.client.send({ t: 'start' });
    await until(() => a.notices.length > 0, 'start to be refused');
    expect(a.notices[0]).toContain('Blake');
    expect(a.room.phase).toBe('lobby');

    b.client.send({ t: 'ready', on: true });
    await until(() => a.room.seats[4].ready, 'B ready');
    a.client.send({ t: 'start' });
    await until(() => a.driver !== null && b.driver !== null, 'both peers to get the match');
    expect(a.room.phase).toBe('playing');
    expect(a.d.localPlayer).toBe(0);
    expect(b.d.localPlayer).toBe(1);
    expect(a.d.local).toBe(false);
    const g = server.rooms.get(code)!.game!;
    expect(g.state.players.map((p) => p.name)).toEqual(['Avery', 'Blake', 'Fenna']);
    expect(g.state.players.map((p) => p.team)).toEqual([0, 1, 1]);
    expect(g.state.players.map((p) => p.ai)).toEqual([0, 0, 3]);
    expect(g.state.players[1].faction).toBe('thornwood');
    expect(g.state.config.seed).toBe(4242);
    expect(g.state.map.type).toBe('gloamwood');
  });

  it('keeps every peer identical to the server while real commands are played', async () => {
    const g = server.rooms.get(code)!.game!;
    for (const p of [a, b]) {
      const s = p.d.state;
      const me = p.d.localPlayer;
      const vils = s.ents.filter((e) => e.owner === me && e.type === 'villager').map((e) => e.id);
      const hall = s.ents.find((e) => e.owner === me && e.type === 'hall')!;
      const scout = s.ents.find((e) => e.owner === me && e.type === 'scout')!;
      expect(vils.length).toBeGreaterThanOrEqual(3);
      p.d.send({ t: 'gather', ids: vils.slice(0, 3), tile: nearestTree(s, hall.x, hall.y) });
      p.d.send({ t: 'train', ids: [hall.id], unit: 'villager' });
      p.d.send({ t: 'train', ids: [hall.id], unit: 'villager' });
      p.d.send({ t: 'move', ids: [scout.id], x: hall.x + 9, y: hall.y + 6 });
      p.d.send({ t: 'rally', ids: [hall.id], x: hall.x + 4, y: hall.y + 5 });
      // The unit-control verbs travel like every other command: the scout goes on patrol, in defensive stance.
      p.d.send({ t: 'stance', ids: [scout.id], s: 1 });
      p.d.send({ t: 'patrol', ids: [scout.id], x: hall.x + 9, y: hall.y - 6, q: true });
      // A house on the first free spot near the hall.
      let placed = false;
      for (let r = 5; r < 14 && !placed; r++) {
        for (let dx = -r; dx <= r && !placed; dx++) {
          const tx = Math.floor(hall.x) + dx;
          const ty = Math.floor(hall.y) + r;
          if (canPlace(s, 'house', tx, ty)) {
            p.d.send({ t: 'build', ids: vils.slice(3), type: 'house', tx, ty });
            placed = true;
          }
        }
      }
      expect(placed).toBe(true);
    }
    // Commands from someone else's units are relayed as that player and ignored by the simulation.
    const theirs = b.d.state.ents.filter((e) => e.owner === 1 && e.type === 'villager').map((e) => e.id);
    a.d.send({ t: 'delete', ids: theirs });

    const s = g.state;
    const played = (pid: number): boolean =>
      s.players[pid].score.gathered[1] > 0 && // wood came in
      s.ents.filter((e) => e.owner === pid && e.type === 'villager').length > 5 && // a villager was trained
      s.ents.some((e) => e.owner === pid && e.type === 'house'); // the foundation was placed
    await until(() => s.tick >= 400 && played(0) && played(1), 'both players to gather, train and build', 60000);
    await expectInSync(server, code, a, [a, b]);
    expect(s.ents.filter((e) => e.owner === 1 && e.type === 'villager').length).toBeGreaterThanOrEqual(theirs.length);
    for (const st of [s, a.d.state, b.d.state]) {
      for (const pid of [0, 1]) {
        const scout = st.ents.find((e) => e.owner === pid && e.type === 'scout')!;
        expect(scout.stance).toBe(1);
        expect(scout.order && scout.order.t).toBe('patrol');
      }
    }
    for (const m of server.rooms.get(code)!.members.values()) expect(m.desyncs).toBe(0);
    expect(a.d.resyncs).toBe(0);
    expect(b.d.resyncs).toBe(0);
    await resume(server, code, a);
  });

  it('pauses and resumes for everyone', async () => {
    const g = server.rooms.get(code)!.game!;
    b.d.requestPause(true);
    await until(() => g.paused && a.d.paused && b.d.paused, 'pause to reach everyone');
    const n = g.state.tick;
    await sleep(80);
    expect(g.state.tick).toBe(n);
    expect(a.gameChat.some((l) => l.includes('Blake paused'))).toBe(true);
    // Commands sent during a pause are dropped, not queued.
    const hall = g.state.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
    const queued = hall.q.length;
    a.d.send({ t: 'train', ids: [hall.id], unit: 'villager' });
    a.d.requestPause(false); // same socket, so the server sees the command first, while still paused
    await until(() => !g.paused && !a.d.paused && !b.d.paused, 'resume to reach everyone');
    await until(() => g.state.tick > n + 20, 'the clock to run again');
    expect(hall.q.length).toBeLessThanOrEqual(queued);
  });

  it('repairs a forced desync with a snapshot', async () => {
    const before = a.d.resyncs;
    a.d.state.players[0].res[0] += 123; // this peer now disagrees with the server
    await until(() => a.d.resyncs > before, 'A to be resynced');
    expect(server.rooms.get(code)!.members.get(a.client.me)!.desyncs).toBeGreaterThan(0);
    expect(a.d.repaired).toBe(1);
    expect(a.d.status()).toBe(''); // a single repair is silent
    await expectInSync(server, code, b, [a, b]);
    expect(b.d.resyncs).toBe(0);
    await resume(server, code, b);
  });

  it('tells a player whose game will not stay in sync', async () => {
    for (let i = 1; i <= 3; i++) {
      const before = b.d.resyncs;
      b.d.state.players[1].res[1] += 7;
      await until(() => b.d.resyncs > before, `repair ${i} of B`);
      expect(b.d.repaired).toBe(i);
      expect(b.d.status() !== '').toBe(i === 3);
    }
    expect(b.d.status()).toContain('out of step');
    expect(a.d.status()).toBe('');
    await expectInSync(server, code, a, [a, b]);
    await resume(server, code, a);
  });

  it('gives a reconnecting player their seat back', async () => {
    const room = server.rooms.get(code)!;
    const member = room.members.get(b.client.me)!;
    const before = b.d.resyncs;
    const repaired = b.d.repaired;
    const id = b.client.me;
    // Cut the socket from the server side, as a network failure would.
    (member.conn as unknown as { ws: RawSocket }).ws.terminate();
    await until(() => b.client.state === 'reconnecting', 'B to notice');
    expect(b.d.status()).toContain('Reconnecting');
    await until(() => a.gameChat.some((l) => l.includes('Blake lost connection')), 'A to be told');
    await until(() => b.client.state === 'open' && b.d.resyncs > before, 'B to be back in the match');
    expect(b.client.me).toBe(id);
    expect(b.d.localPlayer).toBe(1);
    expect(b.d.repaired).toBe(repaired); // a reconnect is not a desync
    expect(room.members.get(id)!.conn).not.toBeNull();
    await until(() => a.room.seats[4].conn, 'A to see B back');
    expect(a.room.seats[4]).toMatchObject({ kind: 'human', name: 'Blake', conn: true });
    // And B can still play.
    const hall = b.d.state.ents.find((e) => e.owner === 1 && e.type === 'hall')!;
    b.d.send({ t: 'rally', ids: [hall.id], x: hall.x - 5, y: hall.y + 6 });
    const g = room.game!;
    await until(() => g.state.ents.find((e) => e.id === hall.id)!.rx === hall.x - 5, "B's command to be played");
    await expectInSync(server, code, a, [a, b]);
    await resume(server, code, a);
  });

  it('catches up with a snapshot after a spell in a background tab', async () => {
    const room = server.rooms.get(code)!;
    const member = room.members.get(a.client.me)!;
    const before = a.d.resyncs;
    const repaired = a.d.repaired;
    a.frozen = true;
    await until(() => a.d.status() === 'Catching up…', 'A to stop hoarding ticks');
    await until(() => !member.inGame, 'the server to stop sending A ticks');
    expect(a.d.backlog()).toBe(0);
    const then = a.d.state.tick;
    await sleep(100);
    a.frozen = false; // the tab is in front again
    await until(() => a.d.resyncs > before && a.d.status() === '', 'A to be handed the current state');
    expect(a.d.repaired).toBe(repaired); // not a desync
    expect(a.d.state.tick).toBeGreaterThan(then + 300);
    expect(a.d.localPlayer).toBe(0);
    await expectInSync(server, code, b, [a, b]);
    await resume(server, code, b);
  });

  it('lets a late arrival watch, in sync, without a seat', async () => {
    const c = peer(server);
    c.client.join(code, 'Casey');
    await until(() => c.driver !== null, 'C to get the match');
    expect(c.d.localPlayer).toBe(-1);
    expect(c.client.seat()).toBeNull();
    await until(() => a.room.specs.some((s) => s.name === 'Casey'), 'A to see the spectator');
    const g = server.rooms.get(code)!.game!;
    const n = g.state.tick;
    c.d.send({ t: 'resign' }); // spectators have no player: nothing is sent
    c.client.send({ t: 'cmd', c: { t: 'resign' } }); // and the server ignores it anyway
    c.client.send({ t: 'pause', on: true }); // spectators cannot pause
    await until(() => g.state.tick > n + 40, 'the match to go on');
    expect(g.paused).toBe(false);
    expect(g.state.winner).toBe(-1);
    await expectInSync(server, code, a, [a, b, c]);
    await resume(server, code, a);

    // Allied chat stays inside the team; normal chat reaches everyone.
    a.gameChat.length = 0;
    b.gameChat.length = 0;
    c.gameChat.length = 0;
    a.d.chat('for my team', true);
    a.d.chat('for everyone');
    await until(() => c.gameChat.some((l) => l.includes('for everyone')), 'chat to reach C');
    await until(() => b.gameChat.some((l) => l.includes('for everyone')), 'chat to reach B');
    await until(() => a.gameChat.some((l) => l.includes('for my team') && l.includes('(allies)')), 'the allied line to come back to A');
    // On each socket the allied line would have arrived before the public one.
    expect(b.gameChat.some((l) => l.includes('for my team'))).toBe(false);
    expect(c.gameChat.some((l) => l.includes('for my team'))).toBe(false);
    c.client.leave();
    await until(() => a.room.specs.length === 0, 'C to leave');
  });

  it('returns the room to its lobby after the match, ready for a rematch', async () => {
    const room = server.rooms.get(code)!;
    const g = room.game!;
    // B and the bot share a team: take the bot out by resigning B is not enough,
    // so A resigns instead and the other team wins.
    a.d.send({ t: 'resign' });
    await until(() => g.state.winner !== -1, 'a winner');
    expect(g.state.winner).toBe(1);
    await until(() => a.room.phase === 'lobby' && b.room.phase === 'lobby', 'the room to return to the lobby');
    expect(room.game).toBeNull();
    await until(() => a.d.state.winner === 1 && b.d.state.winner === 1, 'both peers to see the result');
    expect(a.d.status()).toBe('');
    // Seats and settings are kept; nobody is ready yet.
    expect(a.room.seats[0]).toMatchObject({ kind: 'human', name: 'Avery' });
    expect(a.room.seats[4]).toMatchObject({ kind: 'human', name: 'Blake', ready: false });
    expect(a.room.seats[5]).toMatchObject({ kind: 'bot', level: 3 });
    expect(a.room.cfg).toMatchObject({ map: 'gloamwood', popCap: 150, seed: 4242 });

    // Leaving the end screen and starting again gives fresh drivers for match 2.
    a.d.dispose();
    b.d.dispose();
    b.client.send({ t: 'ready', on: true });
    await until(() => a.room.seats[4].ready, 'B ready again');
    a.client.send({ t: 'start' });
    await until(() => a.games === 2 && b.games === 2, 'the rematch');
    expect(a.d.match).toBe(2);
    await until(() => room.game !== null && room.game.state.tick > 60, 'the rematch to run');
    await expectInSync(server, code, b, [a, b]);
    await resume(server, code, b);
  });

  it('a player who exits the match keeps their seat and can walk back in', async () => {
    const room = server.rooms.get(code)!;
    b.d.dispose(); // what the game screen does on Exit
    await until(() => room.members.get(b.client.me)!.inGame === false, 'B to stop receiving ticks');
    expect(b.room.phase).toBe('playing');
    expect(b.client.seat()?.name).toBe('Blake');
    b.client.enterGame();
    await until(() => b.games === 3, 'B to be let back in');
    expect(b.d.localPlayer).toBe(1);
    await expectInSync(server, code, a, [a, b]);
    await resume(server, code, a);
  });

  it('forfeits a player who leaves, and survives everyone leaving', async () => {
    const room = server.rooms.get(code)!;
    const g = room.game!;
    b.client.leave();
    await until(() => g.state.players[1].defeated, 'B to be resigned by the server');
    await until(() => a.room.seats[4].kind === 'open', 'the seat to open');
    a.client.leave();
    await until(() => !server.rooms.has(code), 'the empty room to be removed');
    const info = await (await fetch(`http://127.0.0.1:${server.port}/api/info`)).json();
    expect(info).toMatchObject({ name: 'hearthmarch', rooms: 0, protocol: PROTOCOL_VERSION });
  });
});

describe('hostile and broken clients', () => {
  let server: GameServer;
  let a: Peer;
  let code = '';

  const raw = (): Promise<RawSocket> =>
    new Promise((resolve, reject) => {
      const ws = new RawSocket(`ws://127.0.0.1:${server.port}/ws`);
      ws.once('open', () => resolve(ws));
      ws.once('error', reject);
    });

  const closed = (ws: RawSocket): Promise<number> =>
    new Promise((resolve) => {
      if (ws.readyState === RawSocket.CLOSED) resolve(-1);
      else ws.once('close', (c) => resolve(c));
    });

  beforeAll(async () => {
    server = await startServer({ port: 0, quiet: true, tuning: { ...FAST, maxConnsPerIp: 6 } });
    a = peer(server);
    a.client.create('Avery');
    await until(() => a.client.state === 'open', 'A to be welcomed');
    code = a.room.code;
    a.client.send({ t: 'seat', seat: 4, kind: 'bot', level: 1 });
    await until(() => a.room.seats[4].kind === 'bot', 'a bot');
    a.client.send({ t: 'start' });
    await until(() => a.driver !== null, 'the match');
  });

  afterAll(async () => {
    await shutdown(server);
  });

  const alive = async (): Promise<void> => {
    const res = await fetch(`http://127.0.0.1:${server.port}/healthz`, { headers: { Host: 'evil.example' } });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
    const g = server.rooms.get(code)!.game!;
    const n = g.state.tick;
    await until(() => g.state.tick > n + 10, 'the match to keep running');
  };

  it('ignores garbage before and after joining', async () => {
    const ws = await raw();
    const junk = [
      'not json', 'null', '[]', '{}', '{"t":"__proto__"}', '{"t":"constructor"}', '{"t":"cmd","c":{"t":"resign"}}',
      '{"t":"start"}', '{"t":"hash","n":20,"h":1}', '{"t":"view","on":true}', '{"t":"chat","text":"hi"}',
      `{"t":"join","v":${PROTOCOL_VERSION},"name":"Mallory","room":"${code}","token":"not-a-real-token-123456"}`,
    ];
    for (const j of junk) ws.send(j);
    const seen: string[] = [];
    ws.on('message', (d) => seen.push(d.toString()));
    await until(() => seen.some((s) => s.includes('"welcome"')), 'the bogus token to fall back to a fresh join');
    // Now inside the room as a spectator: valid frames with hostile content.
    const hostile = [
      '{"t":"cmd","c":{"t":"build","ids":[1],"type":"__proto__","tx":1,"ty":1}}',
      '{"t":"cmd","c":{"t":"build","ids":[1],"type":"constructor","tx":1,"ty":1}}',
      '{"t":"cmd","c":{"t":"train","ids":[1],"unit":"toString"}}',
      '{"t":"cmd","c":{"t":"move","ids":[1,2,3],"x":1e308,"y":-1e308}}',
      '{"t":"cmd","c":{"t":"delete","ids":[1,2,3,4,5,6,7,8,9,10]}}',
      '{"t":"cmd","c":{"t":"resign"}}',
      '{"t":"cfg","k":"map","v":"__proto__"}',
      '{"t":"cfg","k":"popCap","v":100}',
      '{"t":"set","seat":0,"k":"team","v":3}',
      '{"t":"kick","id":1}',
      '{"t":"seat","seat":0,"kind":"closed"}',
      '{"t":"fill","level":4}',
      '{"t":"start"}',
      '{"t":"pause","on":true}',
      '{"t":"hash","n":20,"h":123}',
    ];
    for (const h of hostile) ws.send(h);
    ws.send(Buffer.from([1, 2, 3, 4])); // binary frame
    // Frames are handled in order: once this ping is answered, everything above has been dealt with.
    ws.send('{"t":"ping","id":777}');
    await until(() => seen.some((s) => s === '{"t":"pong","id":777}'), 'the server to work through the hostile frames');
    const room = server.rooms.get(code)!;
    const at = room.game!.state.tick;
    await until(() => room.game!.state.tick > at + 3, 'a few more ticks');
    expect(room.game!.state.winner).toBe(-1);
    expect(room.game!.paused).toBe(false);
    expect(room.cfg).toMatchObject({ map: 'steppe', popCap: 200 });
    expect(room.seats[0]).toMatchObject({ kind: 'human', team: 1 });
    expect(room.host).toBe(a.client.me);
    await alive();
    ws.close();
  });

  it('drops a connection that sends an oversized frame or floods', async () => {
    const big = await raw();
    big.send(JSON.stringify({ t: 'chat', text: 'x'.repeat(200000) }));
    expect(await closed(big)).toBe(1009);

    const flood = await raw();
    flood.on('error', () => {});
    const frame = JSON.stringify({ t: 'cmd', c: { t: 'stop', ids: [1] } });
    for (let i = 0; i < 3000; i++) flood.send(frame);
    expect(await closed(flood)).toBe(4000);
    await alive();
  });

  it('rate-limits commands from a seated player instead of trusting them', async () => {
    const g = server.rooms.get(code)!.game!;
    const hall = a.d.state.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
    // A spectator's tick stream shows exactly which commands the server let through.
    const watcher = await raw();
    let watching = false;
    let relayed = 0;
    let lastTick = 0;
    watcher.on('message', (d) => {
      const m = JSON.parse(d.toString()) as { t: string; n?: number; c?: unknown[] };
      if (m.t === 'game') watching = true;
      else if (m.t === 'tick') {
        lastTick = m.n ?? 0;
        if (m.c) relayed += m.c.length;
      }
    });
    watcher.send(JSON.stringify({ t: 'join', v: PROTOCOL_VERSION, name: 'Counter', room: code }));
    await until(() => watching, 'the watcher to be in the match');
    const t0 = Date.now();
    for (let i = 0; i < 200; i++) a.d.send({ t: 'rally', ids: [hall.id], x: hall.x + 3, y: hall.y + 3 });
    // A's frames are handled in order: when this line comes back, all 200 have been accepted or dropped.
    a.client.send({ t: 'chat', text: 'that was 200' });
    await until(() => a.chats.some((m) => m.text === 'that was 200'), "A's later message");
    const n = g.state.tick;
    await until(() => lastTick > n, 'the watcher to see the tick that carried them');
    // The allowance is a burst of 60 plus 30 a second.
    expect(relayed).toBeGreaterThanOrEqual(30);
    expect(relayed).toBeLessThanOrEqual(60 + 30 * ((Date.now() - t0) / 1000) + 1);
    expect(a.client.state).toBe('open');
    await until(() => g.state.ents.find((e) => e.id === hall.id)!.rx === hall.x + 3, 'the accepted commands to be played');
    watcher.close();
    await alive();
  });

  it('caps connections per address', async () => {
    await until(() => server.connections() === 1, 'earlier sockets to close');
    const socks: RawSocket[] = [];
    for (let i = 0; i < 5; i++) socks.push(await raw()); // A already holds one
    await expect(raw()).rejects.toThrow();
    for (const s of socks) s.close();
    await until(() => server.connections() === 1, 'the extra sockets to close');
    await alive();
  });

  it('refuses unknown rooms, full rooms and clients of another version', async () => {
    const p = peer(server);
    p.client.join('BCDFG', 'Nobody');
    await until(() => p.client.state === 'closed', 'the join to fail');
    expect(p.client.errorCode).toBe('notfound');

    const ws = await raw();
    const seen: string[] = [];
    ws.on('message', (d) => seen.push(d.toString()));
    ws.send(JSON.stringify({ t: 'create', v: PROTOCOL_VERSION + 1, name: 'Old' }));
    expect(await closed(ws)).toBe(4000);
    expect(seen.join('')).toContain('"version"');
  });
});

describe('seats, grace periods and storage', () => {
  let server: GameServer;

  beforeAll(async () => {
    server = await startServer({
      port: 0,
      quiet: true,
      tuning: { ...FAST, lobbyGraceMs: 600, dropForfeitMs: 150 },
    });
  });

  afterAll(async () => {
    await shutdown(server);
  });

  it('hands the room to another player when the host goes away', async () => {
    const a = peer(server);
    a.client.create('Avery');
    await until(() => a.client.state === 'open', 'A');
    const b = peer(server);
    b.client.join(a.room.code, 'Blake');
    await until(() => b.client.state === 'open', 'B');
    a.client.close(); // the tab is gone, no goodbye
    await until(() => b.room.seats[0].kind === 'human' && !b.room.seats[0].conn, 'B to see A drop');
    expect(b.client.isHost()).toBe(false); // the seat is held for a moment
    await until(() => b.client.isHost(), 'B to become host', 10000);
    expect(b.room.seats[0].kind).toBe('open');
    b.client.leave();
  });

  it('forfeits a disconnected player who does not come back', async () => {
    const a = peer(server);
    a.client.create('Avery');
    await until(() => a.client.state === 'open', 'A');
    const b = peer(server);
    b.client.join(a.room.code, 'Blake');
    await until(() => b.client.state === 'open', 'B');
    b.client.send({ t: 'ready', on: true });
    await until(() => a.room.seats[4].ready, 'B ready');
    a.client.send({ t: 'start' });
    await until(() => a.driver !== null && b.driver !== null, 'the match');
    const g = server.rooms.get(a.room.code)!.game!;
    b.client.close();
    await until(() => g.state.players[1].defeated, 'B to forfeit', 10000);
    await until(() => g.state.winner === 0 && a.d.state.winner === 0, 'A to win');
    await until(() => a.room.phase === 'lobby', 'the lobby');
    a.client.leave();
  });

  it('quietly drops a spectator who was already gone when the match began', async () => {
    const a = peer(server);
    a.client.create('Avery');
    await until(() => a.client.state === 'open', 'A');
    const c = peer(server);
    c.client.join(a.room.code, 'Casey');
    await until(() => c.client.state === 'open', 'C');
    c.client.send({ t: 'sit', seat: -1 });
    await until(() => a.room.specs.length === 1, 'C to watch');
    a.client.send({ t: 'seat', seat: 4, kind: 'bot', level: 1 });
    await until(() => a.room.seats[4].kind === 'bot', 'a bot');
    c.client.close();
    await until(() => a.room.specs.length === 1 && !a.room.specs[0].conn, 'A to see C drop');
    a.client.send({ t: 'start' });
    await until(() => a.driver !== null, 'the match');
    await until(() => a.room.specs.length === 0, 'C to be removed', 10000);
    expect(a.room.phase).toBe('playing');
    expect(a.chats.some((m) => /forfeit/.test(m.text))).toBe(false);
    a.client.leave();
  });

  it('gets the seat back after a page refresh through stored tokens', async () => {
    class FakeStorage {
      private m = new Map<string, string>();
      getItem(k: string): string | null {
        return this.m.has(k) ? this.m.get(k)! : null;
      }
      setItem(k: string, v: string): void {
        this.m.set(k, String(v));
      }
      removeItem(k: string): void {
        this.m.delete(k);
      }
    }
    const g = globalThis as unknown as { sessionStorage?: unknown; localStorage?: unknown };
    const tab = new FakeStorage();
    const shared = new FakeStorage();
    g.sessionStorage = tab;
    g.localStorage = shared;
    // Its own server with the normal lobby grace: the short one of this block would race the last step.
    const server = await startServer({ port: 0, quiet: true, tuning: FAST });
    try {
      const host = peer(server);
      host.client.create('Avery');
      await until(() => host.client.state === 'open', 'host');
      const code = host.room.code;
      const first = peer(server, true);
      first.client.join(code, 'Blake');
      await until(() => first.client.state === 'open', 'B');
      const id = first.client.me;
      expect(rememberedRoom()).toBe(code); // what the lobby offers as "your last room"
      first.client.send({ t: 'sit', seat: 6 });
      await until(() => host.room.seats[6].id === id, 'B to move');

      // Refresh: same tab storage, new page. The old socket is still open when the new one arrives.
      const again = peer(server, true);
      again.client.join(code, 'Blake');
      await until(() => again.client.state === 'open', 'B again');
      expect(again.client.me).toBe(id);
      expect(again.client.seat()?.name).toBe('Blake');
      expect(host.room.seats[6].id).toBe(id);
      await until(() => first.client.state === 'closed', 'the old page to be told');
      expect(first.client.errorCode).toBe('replaced');

      // Another tab of the same browser (shared localStorage, empty sessionStorage)
      // must not steal a seat that is in use: it joins as a new player.
      g.sessionStorage = new FakeStorage();
      const other = peer(server, true);
      other.client.join(code, 'Blake');
      await until(() => other.client.state === 'open', 'the other tab');
      expect(other.client.me).not.toBe(id);
      expect(again.client.state).toBe('open');
      expect(other.client.seat()?.name).toBe('Blake 2');
      // It leaves again, which must not wipe the first tab's memory of its own seat.
      g.sessionStorage = tab;
      shared.setItem('hm.net.last', tab.getItem('hm.net.seat')!); // as if B's tab had reconnected since
      other.client.leave();
      expect(rememberedRoom()).toBe(code);
      expect(shared.getItem('hm.net.last')).toBe(tab.getItem('hm.net.seat'));

      // A reopened tab (the first one is gone) may use the browser-wide token.
      g.localStorage = shared;
      g.sessionStorage = tab;
      again.client.close();
      await until(() => !host.room.seats[6].conn, 'the seat to show as disconnected');
      g.sessionStorage = new FakeStorage();
      expect(rememberedRoom()).toBe(code); // a new tab has no memory of its own, but the browser has
      const reopened = peer(server, true);
      reopened.client.join(code, 'Blake');
      await until(() => reopened.client.state === 'open', 'the reopened tab');
      expect(reopened.client.me).toBe(id);
      reopened.client.leave();
      expect(rememberedRoom()).toBe(''); // leaving on purpose forgets the seat
      host.client.leave();
    } finally {
      delete g.sessionStorage;
      delete g.localStorage;
      await server.close();
    }
  });
});

describe('http', () => {
  let server: GameServer;
  let dir = '';
  const url = (p: string) => `http://127.0.0.1:${server.port}${p}`;

  /** A plain HTTP GET without fetch's automatic decompression, to look at the real headers. */
  const get = async (p: string, headers: Record<string, string> = {}) => {
    const http = await import('node:http');
    return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: server.port, path: p, headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        })
        .on('error', reject);
    });
  };

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'hm-static-'));
    mkdirSync(path.join(dir, 'assets'));
    writeFileSync(
      path.join(dir, 'index.html'),
      '<!doctype html><title>t</title><script type="module" src="/assets/index-abc123.js"></script>' + ' '.repeat(600),
    );
    writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log("hi");' + '/* pad */'.repeat(200));
    writeFileSync(path.join(dir, '.secret'), 'no');
    server = await startServer({ port: 0, quiet: true, staticDir: dir, version: '9.9.9', tuning: FAST });
  });

  afterAll(async () => {
    await shutdown(server);
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves the client with sensible caching and compression', async () => {
    const index = await fetch(url('/'));
    expect(index.status).toBe(200);
    expect(index.headers.get('content-type')).toContain('text/html');
    expect(index.headers.get('cache-control')).toBe('no-cache');
    expect(await index.text()).toContain('index-abc123.js');

    const zlib = await import('node:zlib');
    const js = await get('/assets/index-abc123.js', { 'Accept-Encoding': 'gzip' });
    expect(js.status).toBe(200);
    expect(String(js.headers['content-type'])).toContain('javascript');
    expect(String(js.headers['cache-control'])).toContain('immutable');
    expect(js.headers['content-encoding']).toBe('gzip');
    expect(zlib.gunzipSync(js.body).toString()).toContain('console.log');
    const br = await get('/assets/index-abc123.js', { 'Accept-Encoding': 'gzip, br' });
    expect(br.headers['content-encoding']).toBe('br');
    expect(zlib.brotliDecompressSync(br.body).toString()).toContain('console.log');
    const bare = await get('/assets/index-abc123.js');
    expect(bare.headers['content-encoding']).toBeUndefined();
    expect(bare.body.toString()).toContain('console.log');
    // A browser revalidating the page gets a 304.
    const etag = String((await get('/')).headers.etag);
    expect((await get('/', { 'If-None-Match': etag })).status).toBe(304);

    // Unknown page paths get the app shell; unknown files get a 404.
    expect((await fetch(url('/some/page'))).status).toBe(200);
    expect((await fetch(url('/assets/missing.js'))).status).toBe(404);
    expect((await fetch(url('/'), { method: 'POST' })).status).toBe(405);
    expect((await fetch(url('/ws'))).status).toBe(426);
  });

  it('never serves anything outside the client folder', async () => {
    for (const p of ['/.secret', '/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc/passwd', '/assets/..%5c..%5c.secret', '/%00', '/%zz']) {
      const res = await fetch(url(p));
      const body = await res.text();
      expect(body).not.toContain('root:');
      expect(body).not.toBe('no');
      expect([200, 400, 404]).toContain(res.status);
    }
    // A raw request line that the fetch API would normalise away.
    const net = await import('node:net');
    const reply = await new Promise<string>((resolve) => {
      const s = net.connect(server.port, '127.0.0.1', () => {
        s.write('GET /../../../../etc/passwd HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n');
      });
      let out = '';
      s.on('data', (d) => (out += d.toString()));
      s.on('close', () => resolve(out));
    });
    expect(reply).not.toContain('root:');
  });

  it('reports status and refuses clients built from another version', async () => {
    const info = await (await fetch(url('/api/info'))).json();
    expect(info).toMatchObject({ name: 'hearthmarch', version: '9.9.9', rooms: 0, players: 0 });
    expect((await fetch(url('/healthz'))).status).toBe(200);

    const stale = new RawSocket(`ws://127.0.0.1:${server.port}/ws`);
    const seen: string[] = [];
    stale.on('message', (d) => seen.push(d.toString()));
    await new Promise((r) => stale.once('open', r));
    stale.send(JSON.stringify({ t: 'create', v: PROTOCOL_VERSION, name: 'Old tab', build: 'index-old999.js' }));
    await new Promise((r) => stale.once('close', r));
    expect(seen.join('')).toContain('"version"');

    const fresh = new RawSocket(`ws://127.0.0.1:${server.port}/ws`);
    const got: string[] = [];
    fresh.on('message', (d) => got.push(d.toString()));
    await new Promise((r) => fresh.once('open', r));
    fresh.send(JSON.stringify({ t: 'create', v: PROTOCOL_VERSION, name: 'New tab', build: 'index-abc123.js' }));
    await until(() => got.some((s) => s.includes('"welcome"')), 'the current build to be welcomed');
    fresh.close();
  });
});

describe('map signals', () => {
  let server: GameServer;

  beforeAll(async () => {
    server = await startServer({ port: 0, quiet: true, tuning: FAST });
  });

  afterAll(async () => {
    await shutdown(server);
  });

  it("carries a signal to the sender's team only, clamped to the map and rate-limited", async () => {
    const a = peer(server);
    a.client.create('Avery');
    await until(() => a.client.state === 'open', 'A to be welcomed');
    const code = a.room.code;
    const b = peer(server);
    b.client.join(code, 'Blake');
    await until(() => b.client.state === 'open', 'B to be welcomed');
    const c = peer(server);
    c.client.join(code, 'Casey');
    await until(() => c.client.state === 'open', 'C to be welcomed');

    // Avery and Casey against Blake; every other seat is closed.
    const seatOf = (name: string) => a.room.seats.findIndex((x) => x.name === name);
    await until(() => seatOf('Casey') >= 0 && seatOf('Blake') >= 0, 'everyone to be seated');
    const teamOf = (name: string) => a.room.seats[seatOf(name)].team;
    if (teamOf('Blake') === teamOf('Avery')) b.client.send({ t: 'set', seat: seatOf('Blake'), k: 'team', v: teamOf('Avery') === 1 ? 2 : 1 });
    await until(() => teamOf('Blake') !== teamOf('Avery'), 'B to face A');
    if (teamOf('Casey') !== teamOf('Avery')) c.client.send({ t: 'set', seat: seatOf('Casey'), k: 'team', v: teamOf('Avery') });
    await until(() => teamOf('Casey') === teamOf('Avery'), 'C to join A');
    a.room.seats.forEach((x, i) => {
      if (x.kind === 'open') a.client.send({ t: 'seat', seat: i, kind: 'closed' });
    });
    await until(() => a.room.seats.every((x) => x.kind !== 'open'), 'the empty seats to close');
    b.client.send({ t: 'ready', on: true });
    c.client.send({ t: 'ready', on: true });
    await until(() => a.room.seats[seatOf('Blake')].ready && a.room.seats[seatOf('Casey')].ready, 'B and C ready');
    a.client.send({ t: 'start' });
    await until(() => a.driver !== null && b.driver !== null && c.driver !== null, 'everyone to get the match');
    const g = server.rooms.get(code)!.game!;
    const me = a.d.localPlayer;
    expect(g.state.players[me].team).toBe(g.state.players[c.d.localPlayer].team);
    expect(g.state.players[me].team).not.toBe(g.state.players[b.d.localPlayer].team);

    const got = new Map<Peer, [number, number, number][]>();
    const listen = (p: Peer) => {
      const list: [number, number, number][] = [];
      got.set(p, list);
      p.d.onSignal = (pid, x, y) => list.push([pid, x, y]);
      return list;
    };
    const ga = listen(a);
    const gb = listen(b);
    const gc = listen(c);
    // A public chat line sent after a signal arrives after anything the signal caused, on every socket.
    const flush = async (from: Peer, text: string) => {
      from.client.send({ t: 'chat', text });
      await until(() => [a, b, c].every((p) => p.gameChat.some((l) => l.includes(text))), `"${text}" to reach everyone`);
    };

    a.d.signal(30.5, 41.25);
    await flush(a, 'one signal sent');
    expect(ga).toEqual([[me, 30.5, 41.25]]); // the sender sees it too: that is its confirmation
    expect(gc).toEqual([[me, 30.5, 41.25]]);
    expect(gb).toEqual([]); // the enemy is told nothing

    // Coordinates off the map are clamped to it.
    const { w, h } = g.state.map;
    c.d.signal(-50, 99999);
    await flush(c, 'clamped signal sent');
    expect(ga[1]).toEqual([c.d.localPlayer, 0, h]);
    expect(gc[1]).toEqual([c.d.localPlayer, 0, h]);
    expect(w).toBeGreaterThan(0);
    expect(gb).toEqual([]);

    // A flood is cut down to the bucket's size.
    ga.length = 0;
    gc.length = 0;
    for (let i = 0; i < 30; i++) a.d.signal(10 + i, 12);
    await flush(a, 'flood sent');
    expect(gc.length).toBeGreaterThan(0);
    expect(gc.length).toBeLessThanOrEqual(5);
    expect(ga.length).toBe(gc.length);
    expect(gb).toEqual([]);

    // A spectator has no team to point for.
    const d = peer(server);
    d.client.join(code, 'Devon');
    await until(() => d.driver !== null, 'D to get the match');
    expect(d.d.localPlayer).toBe(-1);
    const gd = listen(d);
    const before = gc.length;
    d.d.signal(5, 5); // the driver sends nothing for a spectator
    d.client.send({ t: 'signal', x: 5, y: 5 }); // and the server ignores it anyway
    d.client.send({ t: 'chat', text: 'spectator done' });
    await until(() => a.gameChat.some((l) => l.includes('spectator done')) && c.gameChat.some((l) => l.includes('spectator done')), "the spectator's line");
    expect(gc.length).toBe(before);
    expect(gd).toEqual([]);
    expect(gb).toEqual([]);
    // Signals never touch the simulation.
    expect(g.state.rt.errors).toBe(0);
    await expectInSync(server, code, a, [a, b, c, d]);
  });
});

describe('match options', () => {
  let server: GameServer;

  beforeAll(async () => {
    server = await startServer({ port: 0, quiet: true, tuning: FAST });
  });

  afterAll(async () => {
    await shutdown(server);
  });

  it('carries the Concord countdown and the time limit from the lobby into the match', async () => {
    const a = peer(server);
    a.client.create('Avery');
    await until(() => a.client.state === 'open', 'A to be welcomed');
    const code = a.room.code;
    expect(a.room.cfg).toMatchObject({ concord: 0, timeLimit: 0 });
    const b = peer(server);
    b.client.join(code, 'Blake');
    await until(() => b.client.state === 'open', 'B to be welcomed');

    a.client.send({ t: 'cfg', k: 'concord', v: 10 });
    a.client.send({ t: 'cfg', k: 'timeLimit', v: 60 });
    await until(() => b.room.cfg.timeLimit === 60, 'the options to reach B');
    expect(b.room.cfg.concord).toBe(10);
    // Only the host sets them, and only to something on offer.
    b.client.send({ t: 'cfg', k: 'concord', v: 6 });
    a.client.send({ t: 'cfg', k: 'concord', v: 7 });
    a.client.send({ t: 'cfg', k: 'timeLimit', v: 5 });
    a.client.send({ t: 'cfg', k: 'seed', v: 77 });
    await until(() => b.room.cfg.seed === 77, 'a later setting to reach B');
    expect(b.room.cfg).toMatchObject({ concord: 10, timeLimit: 60 });

    a.room.seats.forEach((x, i) => {
      if (x.kind === 'open') a.client.send({ t: 'seat', seat: i, kind: 'closed' });
    });
    await until(() => a.room.seats.every((x) => x.kind !== 'open'), 'the empty seats to close');
    const seatB = a.room.seats.findIndex((x) => x.name === 'Blake');
    b.client.send({ t: 'ready', on: true });
    await until(() => a.room.seats[seatB].ready, 'B ready');
    a.client.send({ t: 'start' });
    await until(() => a.driver !== null && b.driver !== null, 'both peers to get the match');
    const g = server.rooms.get(code)!.game!;
    for (const state of [g.state, a.d.state, b.d.state]) {
      expect(state.config).toMatchObject({ concord: 10, timeLimit: 60 });
      expect(state.concord).toEqual({ team: -1, since: 0 });
      expect(state.wonBy).toBe(0);
    }
  });
});

describe('heroes in a room', () => {
  let server: GameServer;

  beforeAll(async () => {
    server = await startServer({ port: 0, quiet: true, tuning: FAST });
  });

  afterAll(async () => {
    await shutdown(server);
  });

  it('is off until the host switches it on, and every player then leads the class of their seat', async () => {
    const a = peer(server);
    a.client.create('Avery');
    await until(() => a.client.state === 'open', 'A to be welcomed');
    const code = a.room.code;
    // Off by default, and every seat has a class all the same: the one of its place, so that a full room has every class.
    expect(a.room.cfg.heroes).toBe(false);
    expect(a.room.seats.map((x) => x.hero)).toEqual(a.room.seats.map((_, i) => heroForSeat(i)));
    const b = peer(server);
    b.client.join(code, 'Blake');
    await until(() => b.client.state === 'open', 'B to be welcomed');
    // (B has its welcome; the host hears of B in a message of its own, which may come a moment later.)
    await until(() => a.room.seats.some((x) => x.name === 'Blake'), 'A to see B');
    const seatA = a.room.seats.findIndex((x) => x.name === 'Avery');
    let seatB = a.room.seats.findIndex((x) => x.name === 'Blake');

    // Only the host switches heroes on.
    b.client.send({ t: 'cfg', k: 'heroes', v: true });
    a.client.send({ t: 'cfg', k: 'seed', v: 31 });
    await until(() => b.room.cfg.seed === 31, 'a setting of the host to reach B');
    expect(b.room.cfg.heroes).toBe(false);
    a.client.send({ t: 'cfg', k: 'heroes', v: true });
    await until(() => b.room.cfg.heroes === true, 'heroes to be switched on');

    // A player picks their own class; the host picks a bot's; nobody but the host picks another player's.
    b.client.send({ t: 'set', seat: seatB, k: 'hero', v: 'wayseer' });
    await until(() => a.room.seats[seatB].hero === 'wayseer', 'B to pick the Wayseer');
    b.client.send({ t: 'set', seat: seatA, k: 'hero', v: 'wayseer' });
    const botSeat = a.room.seats.findIndex((x) => x.kind === 'open');
    a.client.send({ t: 'seat', seat: botSeat, kind: 'bot' });
    a.client.send({ t: 'set', seat: botSeat, k: 'hero', v: 'farshot' });
    await until(() => b.room.seats[botSeat].kind === 'bot' && b.room.seats[botSeat].hero === 'farshot', 'the bot to be given the Farshot');
    expect(b.room.seats[seatA].hero).toBe(heroForSeat(seatA));
    // A player who moves to another seat takes their class along (a seat of the other team: a match needs two).
    const free = a.room.seats.findIndex((x) => x.kind === 'open' && x.team !== a.room.seats[seatA].team);
    b.client.send({ t: 'sit', seat: free });
    await until(() => a.room.seats[free].name === 'Blake', 'B to move');
    seatB = free;
    expect(a.room.seats[seatB].hero).toBe('wayseer');

    a.room.seats.forEach((x, i) => {
      if (x.kind === 'open') a.client.send({ t: 'seat', seat: i, kind: 'closed' });
    });
    await until(() => a.room.seats.every((x) => x.kind !== 'open'), 'the empty seats to close');
    b.client.send({ t: 'ready', on: true });
    await until(() => a.room.seats[seatB].ready, 'B ready');
    a.client.send({ t: 'start' });
    await until(() => a.driver !== null && b.driver !== null, 'both peers to get the match');
    const g = server.rooms.get(code)!.game!;
    // The players of the match are the occupied seats in their order.
    const want = a.room.seats.filter((x) => x.kind === 'human' || x.kind === 'bot').map((x) => x.hero);
    expect(want.slice().sort()).toEqual([heroForSeat(seatA), 'farshot', 'wayseer'].sort());
    for (const state of [g.state, a.d.state, b.d.state]) {
      expect(state.config.heroes).toBe(true);
      expect(state.players.map((p) => p.hero?.cls)).toEqual(want);
      for (const p of state.players) {
        const e = heroOf(state, p.id);
        expect(e?.type).toBe(p.hero?.cls);
        expect(UNITS[e!.type].hero).toBe(true);
      }
    }
    await until(() => a.d.state.tick >= 40 && b.d.state.tick >= 40, 'both peers to play a couple of seconds');
    expect(a.d.state.rt.errors).toBe(0);
    expect(b.d.state.rt.errors).toBe(0);
  });

  it('a room without the setting starts a match without a hero in it', async () => {
    const a = peer(server);
    a.client.create('Casey');
    await until(() => a.client.state === 'open', 'the host to be welcomed');
    const code = a.room.code;
    const team = a.room.seats.find((x) => x.name === 'Casey')!.team;
    const botSeat = a.room.seats.findIndex((x) => x.kind === 'open' && x.team !== team);
    a.client.send({ t: 'seat', seat: botSeat, kind: 'bot' });
    await until(() => a.room.seats[botSeat].kind === 'bot', 'a bot to sit down');
    a.room.seats.forEach((x, i) => {
      if (x.kind === 'open') a.client.send({ t: 'seat', seat: i, kind: 'closed' });
    });
    await until(() => a.room.seats.every((x) => x.kind !== 'open'), 'the empty seats to close');
    a.client.send({ t: 'start' });
    await until(() => a.driver !== null, 'the match');
    const state = server.rooms.get(code)!.game!.state;
    expect(state.config.heroes).toBe(false);
    expect(state.players.every((p) => p.hero === null)).toBe(true);
    expect(state.ents.some((e) => UNITS[e.type]?.hero)).toBe(false);
  });
});

describe('the regent: a bot holds a dropped player\'s seat', () => {
  // The server's side of it in two parts. First the room on its own, with
  // stand-in connections and a clock the test turns by hand (sweeps and ticks
  // happen exactly when the test says), so the order of events is certain.
  // Then the same story over real sockets, with real clients, a spectator
  // and hash checks.

  /** A connection that records what the server sends it. */
  class FakeConn implements Conn {
    static next = 1;
    readonly id = FakeConn.next++;
    readonly ip = '127.0.0.1';
    member: Member | null = null;
    room: Room | null = null;
    readonly cmds = new Bucket(60, 30);
    readonly chats = new Bucket(5, 0.7);
    readonly signals = new Bucket(4, 0.5);
    readonly lobby = new Bucket(40, 10);
    readonly views = new Bucket(3, 0.5);
    readonly out: ServerMsg[] = [];
    send(msg: ServerMsg): void {
      this.out.push(JSON.parse(JSON.stringify(msg)));
    }
    sendRaw(data: string): void {
      this.out.push(JSON.parse(data));
    }
    close(): void {}
    notices(): string[] {
      return this.out.flatMap((m) => (m.t === 'chat' && m.from === '' ? [m.text] : []));
    }
    /**
     * What a client would have on screen: the last snapshot it was sent, with
     * every tick that came after it played on top, as NetDriver does.
     */
    replay(): GameState {
      let at = -1;
      this.out.forEach((m, i) => {
        if (m.t === 'game') at = i;
      });
      if (at < 0) throw new Error('never sent the match');
      const s = deserializeState((this.out[at] as GameMsg).snap);
      for (const m of this.out.slice(at + 1)) {
        if (m.t !== 'tick') continue;
        const t = m as TickMsg;
        expect(t.n).toBe(s.tick + 1);
        step(s, (t.c ?? []).map(([p, c]) => ({ p, c })));
      }
      return s;
    }
  }

  /** A room with a hand-turned clock: two players and, if asked, a spectator. */
  function bench(t: Partial<Tuning> = {}, spectator = false) {
    const logs: string[] = [];
    // The room's own timer never fires during a test: every tick is called by hand.
    const tuning: Tuning = {
      ...DEFAULT_TUNING, tickMs: 1e6, startDelayMs: 1e6, overGraceTicks: 3, regentAfterMs: 2000, dropForfeitMs: 60000, ...t,
    };
    const room = new Room({ tuning, log: { info: (s) => logs.push(s), warn: (s) => logs.push(`WARN ${s}`) }, removeRoom: () => {} }, 'TESTS');
    let now = Date.now();
    const enter = (name: string) => {
      const conn = new FakeConn();
      const m = room.join(conn, name) as Member;
      room.entered(m, true, false);
      return { conn, m };
    };
    const a = enter('Avery'); // seat 0, team 1, the host
    const b = enter('Blake'); // seat 4, team 2
    const c = spectator ? enter('Casey') : null;
    if (c) room.handle(c.m, { t: 'sit', seat: -1 });
    room.handle(b.m, { t: 'ready', on: true });
    room.handle(a.m, { t: 'start' });
    const g = room.game as Game;
    expect(g).not.toBeNull();
    const tick = (n = 1) => {
      for (let i = 0; i < n; i++) (room as unknown as { tick(g: Game): void }).tick(g);
    };
    /** Let `ms` pass, in sweeps of a second as the server makes them. */
    const wait = (ms: number) => {
      for (let left = ms; left > 0; left -= 1000) {
        now += Math.min(1000, left);
        room.sweep(now);
      }
    };
    const drop = (who: { m: Member }) => room.detach(who.m);
    const back = (who: { m: Member; conn: FakeConn }) => {
      const conn = new FakeConn();
      const m = room.resume(conn, who.m.token, false, who.m.name);
      expect(m).toBe(who.m);
      room.entered(who.m, true, true);
      who.conn = conn;
      return conn;
    };
    const regentCmds = () => g.pending.filter((pc) => pc.c.t === 'regent').map((pc) => [pc.p, (pc.c as { level: number }).level]);
    return { room, g, a, b, c, tick, wait, drop, back, logs, tuning, regentCmds, dispose: () => room.dispose() };
  }

  it('leaves a seat alone when its player is back before the regent is due', () => {
    const r = bench();
    r.tick(10);
    r.drop(r.b);
    r.wait(1000);
    r.tick(5);
    expect(r.regentCmds()).toEqual([]);
    r.back(r.b);
    r.wait(3000);
    r.tick(5);
    expect(r.g.state.players[1]).toMatchObject({ ai: 0, regent: false });
    expect(r.a.conn.notices()).toContain('Blake reconnected.');
    r.dispose();
  });

  it('puts a regent on the seat once the time is up, holds it past the forfeit, and hands it back on return', () => {
    const r = bench({}, true);
    r.tick(10);
    r.drop(r.b);
    r.wait(2000);
    expect(r.b.m.regent).toBe(true);
    expect(r.regentCmds()).toEqual([[1, 2]]);
    r.tick();
    expect(r.g.state.players[1]).toMatchObject({ ai: 2, regent: true });
    expect(r.a.conn.notices().some((n) => /Blake is still away: a bot holds their seat/.test(n))).toBe(true);
    expect(r.logs.some((l) => /a regent \(Medium\) holds the seat of Blake \(player 1\)/.test(l))).toBe(true);
    // Far past the forfeit: the seat is held, not resigned.
    r.wait(r.tuning.dropForfeitMs + 5000);
    r.tick(100);
    expect(r.room.members.has(r.b.m.id)).toBe(true);
    expect(r.g.state.players[1].defeated).toBe(false);
    expect(r.regentCmds()).toEqual([]);

    // The player returns: the hand-back is queued before their snapshot goes out ...
    const conn = r.back(r.b);
    expect(r.regentCmds()).toEqual([[1, 0]]);
    const snap = deserializeState((conn.out.find((m) => m.t === 'game') as GameMsg).snap);
    expect(snap.players[1].regent).toBe(true);
    expect(r.a.conn.notices()).toContain('Blake reconnected and takes their seat back.');
    expect(r.logs.some((l) => /Blake \(player 1\) takes their seat back from the regent/.test(l))).toBe(true);
    // ... and runs in the first tick they receive after it.
    r.tick();
    expect(r.g.state.players[1]).toMatchObject({ ai: 0, regent: false, aiState: null });
    r.tick(30);
    for (const who of [r.a.conn, r.b.conn, r.c!.conn]) {
      const s = who.replay();
      expect(s.tick).toBe(r.g.state.tick);
      expect(hashState(s)).toBe(hashState(r.g.state));
      expect(s.players[1].regent).toBe(false);
    }
    // The seat answers to its player again: the regent does nothing any more and B's commands count.
    const hall = r.g.state.ents.find((e) => e.owner === 1 && e.type === 'hall')!;
    r.room.handle(r.b.m, { t: 'cmd', c: { t: 'rally', ids: [hall.id], x: hall.x + 3, y: hall.y + 3 } });
    r.tick();
    expect(hall.rx).toBe(hall.x + 3);
    expect(r.g.state.rt.errors).toBe(0);
    r.dispose();
  });

  it('hands the seat back cleanly when the player returns before the takeover has run, or in the tick after', () => {
    for (const ticksBetween of [0, 1]) {
      const r = bench();
      r.tick(10);
      r.drop(r.b);
      r.wait(2000);
      r.tick(ticksBetween);
      r.back(r.b);
      expect(r.regentCmds()).toEqual(ticksBetween === 0 ? [[1, 2], [1, 0]] : [[1, 0]]);
      r.tick();
      const ev = r.g.state.events.filter((e) => e.t === 'regent');
      expect(ev[ev.length - 1]).toEqual({ t: 'regent', player: 1, on: false });
      expect(r.g.state.players[1]).toMatchObject({ ai: 0, regent: false });
      r.tick(20);
      const s = r.b.conn.replay();
      expect(hashState(s)).toBe(hashState(r.g.state));
      expect(r.b.m.regent).toBe(false);
      r.dispose();
    }
  });

  it('starts the count afresh when the player drops again, and holds two seats at once', () => {
    const r = bench();
    r.tick(5);
    r.drop(r.b);
    r.wait(2000);
    r.tick();
    r.back(r.b);
    r.tick();
    r.drop(r.b);
    r.wait(1000);
    expect(r.b.m.regent).toBe(false); // a full regentAfterMs again, not what was left of the first
    // The host drops too.
    r.drop(r.a);
    r.wait(1000);
    expect(r.b.m.regent).toBe(true);
    expect(r.a.m.regent).toBe(false);
    r.wait(1000);
    expect(r.a.m.regent).toBe(true);
    r.tick();
    expect(r.g.state.players.map((p) => [p.ai, p.regent])).toEqual([[2, true], [2, true]]);
    // Nobody is connected: the room is empty but nobody forfeits, and the host stays the host.
    expect(r.room.host).toBe(r.a.m.id);
    r.wait(r.tuning.dropForfeitMs * 2);
    expect(r.room.members.size).toBe(2);
    r.back(r.a);
    r.tick();
    expect(r.g.state.players.map((p) => [p.ai, p.regent])).toEqual([[0, false], [2, true]]);
    r.dispose();
  });

  it('does not count while the match is paused', () => {
    const r = bench({ pauseCooldownMs: 0 });
    r.tick(5);
    r.drop(r.b);
    r.room.handle(r.a.m, { t: 'pause', on: true });
    expect(r.g.paused).toBe(true);
    r.wait(5000);
    expect(r.b.m.regent).toBe(false);
    r.room.handle(r.a.m, { t: 'pause', on: false });
    expect(r.g.paused).toBe(false);
    r.wait(1000);
    expect(r.b.m.regent).toBe(false);
    r.wait(1000);
    expect(r.b.m.regent).toBe(true);
    r.dispose();
  });

  it('treats a seat under a regent like any other disconnected seat when the match ends', () => {
    const r = bench();
    r.tick(5);
    r.drop(r.a); // the host
    r.wait(2000);
    r.tick();
    expect(r.g.state.players[0].regent).toBe(true);
    // B gives up; A's side wins while A is away. After the grace the room returns to its lobby without A.
    r.room.handle(r.b.m, { t: 'cmd', c: { t: 'resign' } });
    r.tick(1 + r.tuning.overGraceTicks);
    expect(r.room.phase).toBe('lobby');
    expect(r.room.members.has(r.a.m.id)).toBe(false);
    expect(r.room.host).toBe(r.b.m.id);
    r.dispose();
  });

  it('keeps the forfeit exactly as it was with regentAfterMs 0, and a player who leaves still resigns', () => {
    const r = bench({ regentAfterMs: 0, dropForfeitMs: 4000 });
    r.tick(5);
    r.drop(r.b);
    r.wait(3000);
    expect(r.b.m.regent).toBe(false);
    expect(r.regentCmds()).toEqual([]);
    r.wait(1000);
    expect(r.room.members.has(r.b.m.id)).toBe(false);
    expect(r.g.pending).toEqual([{ p: 1, c: { t: 'resign' } }]);
    r.dispose();

    const l = bench();
    l.tick(5);
    l.room.handle(l.b.m, { t: 'leave' });
    expect(l.g.pending).toEqual([{ p: 1, c: { t: 'resign' } }]);
    l.wait(5000);
    expect(l.regentCmds()).toEqual([]);
    l.dispose();
  });

  it('refuses the regent command from a client', () => {
    expect(validateCommand({ t: 'regent', level: 2 })).toBeNull();
    expect(validateCommand({ t: 'regent', level: 0 })).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'cmd', c: { t: 'regent', level: 2 } }))).toBeNull();
  });

  describe('over real sockets', () => {
    let server: GameServer;

    beforeAll(async () => {
      server = await startServer({ port: 0, quiet: true, tuning: { ...FAST, regentAfterMs: 300, regentLevel: 2 } });
    });

    afterAll(async () => {
      await shutdown(server);
    });

    it('every client and the server switch the seat at the same tick, and the player gets it back', async () => {
      const a = peer(server);
      a.client.create('Avery');
      await until(() => a.client.state === 'open', 'A');
      const code = a.room.code;
      const b = peer(server);
      b.client.join(code, 'Blake');
      await until(() => b.client.state === 'open', 'B');
      const c = peer(server);
      c.client.join(code, 'Casey');
      await until(() => c.client.state === 'open', 'C');
      c.client.send({ t: 'sit', seat: -1 });
      await until(() => a.room.specs.length === 1, 'C to watch');
      a.room.seats.forEach((x, i) => {
        if (x.kind === 'open') a.client.send({ t: 'seat', seat: i, kind: 'closed' });
      });
      await until(() => a.room.seats.every((x) => x.kind !== 'open'), 'the empty seats to close');
      b.client.send({ t: 'ready', on: true });
      await until(() => a.room.seats[4].ready, 'B ready');
      a.client.send({ t: 'start' });
      await until(() => a.driver !== null && b.driver !== null && c.driver !== null, 'everyone to get the match');
      const room = server.rooms.get(code)!;
      const g = room.game!;
      await until(() => g.state.tick > 40, 'the match to run');

      // A client cannot switch a seat over: the frame is refused and nothing changes.
      const raw = new RawSocket(`ws://127.0.0.1:${server.port}/ws`);
      await new Promise((r) => raw.once('open', r));
      raw.send(JSON.stringify({ t: 'cmd', c: { t: 'regent', level: 2 } }));
      a.client.send({ t: 'cmd', c: { t: 'regent', level: 3 } } as never);
      raw.close();

      // B's network goes away and stays away for a while: reconnects fail.
      const url = (b.client as unknown as { url: string }).url;
      (b.client as unknown as { url: string }).url = 'ws://127.0.0.1:1/ws';
      (room.members.get(b.client.me)!.conn as unknown as { ws: RawSocket }).ws.terminate();
      await until(() => g.state.players[1].regent, 'a regent on B\'s seat', 10000);
      expect(g.state.players[0]).toMatchObject({ ai: 0, regent: false });
      expect(g.state.players[1].ai).toBe(2);
      await until(() => a.d.state.players[1].regent && c.d.state.players[1].regent, 'A and C to see it');
      expect(a.gameChat.some((l) => l.includes('Blake is still away'))).toBe(true);
      // The regent plays: give it time to queue something, then compare everyone.
      const trained = g.state.players[1].score.trained;
      await until(() => g.state.players[1].score.trained > trained || g.state.ents.some((e) => e.owner === 1 && e.type === 'hall' && e.q.length > 0), 'the regent to act');
      await expectInSync(server, code, a, [a, c]);
      await resume(server, code, a);

      // B's network comes back.
      (b.client as unknown as { url: string }).url = url;
      await until(() => b.client.state === 'open' && !g.state.players[1].regent, 'B to be back and hold the seat', 15000);
      await until(() => !b.d.state.players[1].regent && b.d.backlog() === 0, "B's own game to show it");
      expect(b.d.localPlayer).toBe(1);
      const hall = b.d.state.ents.find((e) => e.owner === 1 && e.type === 'hall')!;
      b.d.send({ t: 'rally', ids: [hall.id], x: hall.x - 4, y: hall.y + 4 });
      await until(() => g.state.ents.find((e) => e.id === hall.id)!.rx === hall.x - 4, "B's command to be played");
      await expectInSync(server, code, a, [a, b, c]);
      for (const m of room.members.values()) expect(m.desyncs).toBe(0);
      for (const p of [a, b, c]) expect(p.d.repaired).toBe(0);
      expect(g.state.rt.errors).toBe(0);
      await resume(server, code, a);
    });
  });
});
