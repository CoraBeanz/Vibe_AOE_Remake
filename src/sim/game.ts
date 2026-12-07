// Game creation: turns a GameConfig into the initial GameState.

import { MAX_PLAYERS } from './constants';
import { FACTION_KEYS } from './defs';
import { generateMap } from './mapgen';
import { GameConfig, GameState, initRuntime, nearestFreeTile, Player, spawnBuilding, spawnUnit } from './state';

export const START_RES = [
  [200, 200, 0, 100],
  [300, 300, 100, 200],
  [1000, 1000, 600, 500],
];
export const START_VILLAGERS = 5;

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
  };
}

/** Clamp and sanitise a config coming from the lobby / network. */
export function normalizeConfig(c: GameConfig): GameConfig {
  const players = c.players.slice(0, MAX_PLAYERS).map((p, i) => ({
    name: String(p.name ?? `Player ${i + 1}`).slice(0, 24),
    team: Math.max(0, Math.min(7, p.team | 0)),
    color: Math.max(0, Math.min(7, p.color | 0)),
    faction: FACTION_KEYS.indexOf(p.faction) >= 0 ? p.faction : FACTION_KEYS[i % FACTION_KEYS.length],
    ai: Math.max(0, Math.min(4, p.ai | 0)),
  }));
  return {
    seed: c.seed | 0,
    mapType: String(c.mapType),
    mapSize: Math.max(0, Math.min(256, c.mapSize | 0)),
    players,
    startRes: Math.max(0, Math.min(2, c.startRes | 0)),
    popCap: Math.max(25, Math.min(300, c.popCap | 0)),
    reveal: !!c.reveal,
  };
}

export function createGame(cfg: GameConfig): GameState {
  const config = normalizeConfig(cfg);
  const { map, waystones } = generateMap(config);
  const players: Player[] = config.players.map((s, id) => ({
    id,
    name: s.name,
    team: s.team,
    color: s.color,
    faction: s.faction,
    ai: s.ai,
    res: START_RES[config.startRes].slice(),
    pop: 0,
    popCap: 0,
    age: 0,
    techs: {},
    researching: {},
    defeated: false,
    aiState: null,
    score: { kills: 0, lost: 0, razed: 0, built: 0, trained: 0, gathered: [0, 0, 0, 0] },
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
    events: [],
    winner: -1,
    rt: null as any,
  };
  initRuntime(state);
  for (const ws of waystones) spawnBuilding(state, 'waystone', -1, ws.tx, ws.ty, true);
  for (const p of players) {
    const s = map.starts[p.id];
    const hall = spawnBuilding(state, 'hall', p.id, s.x - 2, s.y - 2, true);
    const w = map.w;
    // Villagers in a row below the hall, the outrider beside them.
    for (let i = 0; i < START_VILLAGERS; i++) {
      const t = nearestFreeTile(state, s.x - 2 + i, s.y + 3, 6);
      spawnUnit(state, 'villager', p.id, (t % w) + 0.5, Math.floor(t / w) + 0.5);
    }
    const t = nearestFreeTile(state, s.x + 4, s.y + 3, 6);
    spawnUnit(state, 'scout', p.id, (t % w) + 0.5, Math.floor(t / w) + 0.5);
    hall.rx = -1;
  }
  return state;
}
