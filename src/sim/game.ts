// Game creation: turns a GameConfig into the initial GameState.

import { MAX_PLAYERS, PLAYER_COLORS, SIDE_COLORS } from './constants';
import { FACTION_KEYS, HEROES } from './defs';
import { heroForSeat, placeHeroes } from './heroes';
import { isKeepfall, keepfallStart, MODES } from './keepfall';
import { autoMapSize, generateMap, MAP_TYPES } from './mapgen';
import { marketStart } from './market';
import {
  blockedAt, GameConfig, GameState, initRuntime, nearestFreeTile, Player, PlayerSetup, spawnBuilding, spawnUnit,
} from './state';
import { noBeast, placeBeast, placeCamps } from './wilds';

export const START_RES = [
  [200, 200, 0, 100],
  [300, 300, 100, 200],
  [1000, 1000, 600, 500],
];
export const START_VILLAGERS = 5;

/** What `dealColors()` may be told about the seats. */
export interface ColorDeal {
  /** The colour slot each seat has now; -1 or nothing for none. */
  have?: readonly number[];
  /** Seats whose colour somebody picked: they keep it, whatever side it is the colour of. */
  picked?: readonly boolean[];
  /** The team that takes the cool colours. Left out: the team of the first seat. */
  cool?: number;
}

/**
 * The colour slot of every seat of a match, from the seats' teams: what the menus and the server's rooms deal
 * where nobody has picked. With two teams each seat takes a colour of its side (`SIDE_COLORS`: the cool ones for
 * one team, the warm ones for the other), so that the sides are told apart at a glance and nobody's ally is red;
 * a side with more seats than colours takes what is left. With one team, or more than two, every colour is as
 * good as another and the seats take them in the order of the list.
 *
 * A seat keeps the colour it has when somebody picked it, and also when it already is one of its side's: dealing
 * again after a seat changed sides changes the colours of the seats that have to change and of no others. No
 * colour is dealt twice while there are as many colours as seats.
 */
export function dealColors(teams: readonly number[], deal: ColorDeal = {}): number[] {
  const n = teams.length;
  const total = PLAYER_COLORS.length;
  const cool = deal.cool !== undefined ? deal.cool : teams[0];
  // Two teams exactly, or there are no sides.
  let other = cool;
  let sided = false;
  let plain = false;
  let seen = false;
  for (let i = 0; i < n; i++) {
    const t = teams[i];
    if (t === cool) seen = true;
    else if (!sided) { other = t; sided = true; } else if (t !== other) plain = true;
  }
  sided = sided && seen && !plain;
  const used: boolean[] = [];
  for (let c = 0; c < total; c++) used.push(false);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(-1);
  const fits = (i: number, c: number) => !sided || SIDE_COLORS[teams[i] === cool ? 0 : 1].indexOf(c) >= 0;
  // First what was picked, then what already fits its side, in the order of the seats.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const c = deal.have ? deal.have[i] : -1;
      if (out[i] >= 0 || c === undefined || c < 0 || c >= total || c !== Math.floor(c) || used[c]) continue;
      if (pass === 0 ? !(deal.picked && deal.picked[i]) : !fits(i, c)) continue;
      out[i] = c;
      used[c] = true;
    }
  }
  // Then the rest: the first free colour of the seat's side, and when every seat has had that chance, the first
  // free colour of the list for whoever is still without.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      if (out[i] >= 0) continue;
      let c = -1;
      if (pass === 0) {
        if (!sided) continue;
        const side = SIDE_COLORS[teams[i] === cool ? 0 : 1];
        for (let k = 0; k < side.length && c < 0; k++) if (!used[side[k]]) c = side[k];
        if (c < 0) continue;
      } else {
        for (let k = 0; k < total && c < 0; k++) if (!used[k]) c = k;
        if (c < 0) c = i % total; // more seats than colours: nothing is left to keep apart
      }
      out[i] = c;
      used[c] = true;
    }
  }
  return out;
}

export function defaultConfig(): GameConfig {
  return {
    seed: 12345,
    mapType: 'steppe',
    mapSize: 0,
    players: [
      { name: 'Player', team: 0, color: 0, faction: 'valemark', ai: 0 },
      { name: 'Bot', team: 1, color: 1, faction: 'thornwood', ai: 2 },
    ],
    startRes: 1,
    popCap: 200,
    reveal: false,
    concord: 0,
    timeLimit: 0,
    mode: 'standard',
    wilds: false,
    camps: false,
    heroes: false,
  };
}

/** Smallest explicit map size accepted for a player count (smaller maps cannot fit the bases). */
export function minMapSize(players: number): number {
  return Math.max(64, autoMapSize(players) - 40);
}

function intIn(v: unknown, lo: number, hi: number, dflt: number): number {
  if (typeof v !== 'number' || v !== v) return dflt;
  const n = v < lo ? lo : v > hi ? hi : v;
  return Math.floor(n);
}

/** Minutes of an optional rule: 0 (off) for anything that is not a positive number, else a whole number in lo..hi. */
function minutesIn(v: unknown, lo: number, hi: number): number {
  if (typeof v !== 'number' || v !== v || v <= 0) return 0;
  const n = Math.floor(v);
  return n < lo ? lo : n > hi ? hi : n;
}

/**
 * Clamp and sanitise a config coming from the lobby / network. Never
 * throws, whatever it is given: missing or malformed parts fall back to
 * defaults, so the result is always safe to hand to createGame().
 */
export function normalizeConfig(c: GameConfig): GameConfig {
  const src: any = c !== null && typeof c === 'object' ? c : {};
  const list: unknown[] = Array.isArray(src.players) ? src.players.slice(0, MAX_PLAYERS) : [];
  // (Only `true` switches heroes on, like the wilds and the camps below.)
  const heroes = src.heroes === true;
  const players: PlayerSetup[] = [];
  for (let i = 0; i < list.length; i++) {
    const raw: any = list[i];
    if (raw === null || typeof raw !== 'object') continue; // not a player at all: drop the seat
    const setup: PlayerSetup = {
      name: (typeof raw.name === 'string' && raw.name.length > 0 ? raw.name : `Player ${i + 1}`).slice(0, 24),
      team: intIn(raw.team, 0, MAX_PLAYERS - 1, 0),
      color: intIn(raw.color, 0, MAX_PLAYERS - 1, 0),
      faction: typeof raw.faction === 'string' && FACTION_KEYS.indexOf(raw.faction) >= 0
        ? raw.faction
        : FACTION_KEYS[i % FACTION_KEYS.length],
      ai: intIn(raw.ai, 0, 4, 0),
    };
    // A class for everybody in a match with heroes: the one asked for, or one by seat. No word of it otherwise.
    if (heroes) setup.hero = typeof raw.hero === 'string' && Object.hasOwn(HEROES, raw.hero) ? raw.hero : heroForSeat(players.length);
    players.push(setup);
  }
  // A game needs somebody in it.
  if (players.length === 0) for (const p of defaultConfig().players) players.push(p);
  const mapSize = intIn(src.mapSize, 0, 256, 0);
  return {
    seed: typeof src.seed === 'number' && src.seed === src.seed ? src.seed | 0 : 0,
    mapType: typeof src.mapType === 'string' && Object.hasOwn(MAP_TYPES, src.mapType) ? src.mapType : 'steppe',
    // 0 = pick automatically; an explicit size must be big enough for the bases. (A fort of Keepfall is as
    // wide as a town: there the automatic size is the smallest.)
    mapSize: mapSize === 0 ? 0 : Math.max(src.mode === 'keepfall' ? autoMapSize(players.length) : minMapSize(players.length), mapSize),
    players,
    startRes: intIn(src.startRes, 0, START_RES.length - 1, 1),
    popCap: intIn(src.popCap, 25, 300, 200),
    reveal: src.reveal === true,
    concord: minutesIn(src.concord, 3, 30),
    timeLimit: minutesIn(src.timeLimit, 10, 180),
    mode: typeof src.mode === 'string' && Object.hasOwn(MODES, src.mode) ? src.mode : 'standard',
    // (Only `true` switches the wilds on: a config from before there were any means what it meant then.)
    wilds: src.wilds === true,
    // (The same goes for the guarded camps.)
    camps: src.camps === true,
    heroes,
  };
}

/** A free tile close to (tx,ty) for a starting unit; widens the search rather than ever returning nothing. */
function freeTileNear(state: GameState, tx: number, ty: number): number {
  const { w, h } = state.map;
  const cx = tx < 0 ? 0 : tx >= w ? w - 1 : tx;
  const cy = ty < 0 ? 0 : ty >= h ? h - 1 : ty;
  let t = nearestFreeTile(state, cx, cy, 6);
  if (t < 0) t = nearestFreeTile(state, cx, cy, w + h);
  return t < 0 ? cy * w + cx : t;
}

/** A first building (a Great Hall, a keep) is four tiles square: its walls are two from its middle, and the walk round it is half a tile on. */
const OUTRIDER_OUT = 2.5;

/**
 * A player's outrider at the start of a match: on the walk round the player's first building, on the side
 * that faces the middle of the map. So every outrider is as far from the middle, and from the waystones on
 * the way round, as everybody else's, and two players across the map from each other have theirs in each
 * other's mirror image. (It used to stand at the east end of the row below the building, for everybody:
 * the players in the north and the west then had theirs some ten tiles nearer the middle than the players
 * opposite, which is five seconds of a rider's way and decided who reached a waystone first.)
 */
function placeOutrider(state: GameState, pid: number): void {
  const { w, h } = state.map;
  const s = state.map.starts[pid];
  const dx = w / 2 - s.x;
  const dy = h / 2 - s.y;
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  // (A start in the very middle of the map faces nowhere: below the building then, as the villagers stand.)
  let x = m > 0 ? s.x + (dx / m) * OUTRIDER_OUT : s.x;
  let y = m > 0 ? s.y + (dy / m) * OUTRIDER_OUT : s.y + OUTRIDER_OUT;
  if (blockedAt(state, x, y)) {
    const t = freeTileNear(state, Math.floor(x), Math.floor(y));
    x = (t % w) + 0.5;
    y = Math.floor(t / w) + 0.5;
  }
  spawnUnit(state, 'scout', pid, x, y);
}

export function createGame(cfg: GameConfig): GameState {
  const config = normalizeConfig(cfg);
  const { map, waystones, lair, camps } = generateMap(config);
  const players: Player[] = config.players.map((s, id) => ({
    id,
    name: s.name,
    team: s.team,
    color: s.color,
    faction: s.faction,
    ai: s.ai,
    regent: false,
    res: START_RES[config.startRes].slice(),
    pop: 0,
    popCap: 0,
    age: 0,
    techs: {},
    researching: {},
    defeated: false,
    aiState: null,
    score: { kills: 0, lost: 0, razed: 0, built: 0, trained: 0, gathered: [0, 0, 0, 0] },
    hero: null,
  }));
  const state: GameState = {
    tick: 0,
    seed: (config.seed * 2654435761) | 0,
    nextId: 1,
    config,
    map,
    players,
    ents: [],
    projs: [],
    market: marketStart(),
    events: [],
    winner: -1,
    wonBy: 0,
    concord: { team: -1, since: 0 },
    kfRazes: [],
    beast: noBeast(),
    camps: [],
    rt: null as any,
  };
  initRuntime(state);
  for (const ws of waystones) spawnBuilding(state, 'waystone', -1, ws.tx, ws.ty, true);
  if (isKeepfall(state)) {
    // No hall and no villagers: a fort on every start, its keeps already at work (keepfall.ts).
    keepfallStart(state);
    return state;
  }
  for (const p of players) {
    const s = map.starts[p.id];
    const hall = spawnBuilding(state, 'hall', p.id, s.x - 2, s.y - 2, true);
    const w = map.w;
    // Villagers in a row below the hall, and the outrider on the side of the hall that faces the middle of the map.
    for (let i = 0; i < START_VILLAGERS; i++) {
      const t = freeTileNear(state, s.x - 2 + i, s.y + 3);
      spawnUnit(state, 'villager', p.id, (t % w) + 0.5, Math.floor(t / w) + 0.5);
    }
    placeOutrider(state, p.id);
    hall.rx = -1;
  }
  // The wilds come last, so that everybody's first units have the ids they have in a match without them:
  // the beast first, then the camps, so that the beast too is the same with camps and without.
  if (lair) placeBeast(state, lair);
  if (camps.length > 0) placeCamps(state, camps);
  // And the heroes after the wilds, for the same reason: a match with them has the same map, the same beast
  // and the same camps as the match without.
  if (config.heroes) placeHeroes(state);
  return state;
}
