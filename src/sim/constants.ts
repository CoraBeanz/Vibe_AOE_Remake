// Core simulation constants. Everything in src/sim is deterministic:
// see docs/ARCHITECTURE.md ("Determinism rules") before changing anything here.

/** Simulation ticks per second. All clients and the server step at this rate. */
export const TICK_RATE = 20;
/** Seconds per tick. */
export const DT = 1 / TICK_RATE;

/** Resource indices used everywhere (costs, stockpiles, tiles). */
export const FOOD = 0;
export const WOOD = 1;
export const GOLD = 2;
export const STONE = 3;
export const RES_NAMES = ['Food', 'Wood', 'Gold', 'Stone'] as const;

/** Tile resource node kinds stored in map.resT. */
export const RT_NONE = 0;
export const RT_TREE = 1;
export const RT_BERRY = 2;
export const RT_GOLD = 3;
export const RT_STONE = 4;
/** Which stockpile resource each tile node kind yields. */
export const RT_TO_RES = [-1, WOOD, FOOD, GOLD, STONE];

/** Terrain kinds stored in map.terrain. */
export const T_GRASS = 0;
export const T_DIRT = 1;
export const T_SAND = 2;
export const T_WATER = 3; // impassable
export const T_ROCK = 4; // impassable cliff / void edge
export const T_VOID = 5; // impassable empty space (space biome)

/** Bits in the derived blocking grid (rt.block). */
export const B_TERRAIN = 1;
export const B_RES = 2;
export const B_BUILDING = 4;

/** Entity kinds. */
export const K_UNIT = 0;
export const K_BUILDING = 1;

/** Unit activity, used by the renderer to pick an animation. */
export const ACT_IDLE = 0;
export const ACT_MOVE = 1;
export const ACT_ATTACK = 2;
export const ACT_GATHER = 3;
export const ACT_BUILD = 4;

/** Owner id of neutral entities. */
export const NEUTRAL = -1;
/**
 * Owner id of the wilds: creatures that belong to nobody and that anybody may go for (wilds.ts). Like NEUTRAL
 * it is no player, so `owner >= 0` still asks "is this somebody's?", and nobody is its enemy as areEnemies()
 * means it: nothing picks a fight with the wilds by itself.
 */
export const WILD = -2;
/** Radius of the great beast's lair, the ring of standing stones round the middle of the map, in tiles. */
export const LAIR_R = 8.5;
/**
 * The great beast's health follows the match (beastHealth() in state.ts). The health in UNITS is that of the
 * first beast of a match whose largest team has BEAST_TEAM players. For every player more or fewer in that
 * team the beast has BEAST_SEAT of that health more or less: a duel's beast has less than half of it.
 */
export const BEAST_TEAM = 4;
export const BEAST_SEAT = 0.1875;
/** Every time the great beast comes back after being slain, it has this share of its first health more. */
export const BEAST_GROWTH = 1.5;
/**
 * Radius of a guarded camp's ground, the ring of stones round its den, in tiles. Its guards are fought from
 * inside it and never leave it, and nothing can be built there (wilds.ts).
 */
export const CAMP_R = 5.5;

export const MAX_PLAYERS = 8;
export const MAX_QUEUE = 15;

/** Age names (index = age number). Original to this game. */
export const AGE_NAMES = ['Hearth Age', 'Banner Age', 'Citadel Age', 'Crown Age'] as const;

/** Player colours (hex), index = colour slot. */
export const PLAYER_COLORS = [
  0x2f7de1, // blue
  0xd63b3b, // red
  0x35b24a, // green
  0xe8c230, // yellow
  0x25b7b0, // teal
  0x9a4fd6, // purple
  0xe8832a, // orange
  0x8a8f98, // grey
] as const;
export const PLAYER_COLOR_NAMES = ['Blue', 'Red', 'Green', 'Yellow', 'Teal', 'Purple', 'Orange', 'Grey'] as const;
/**
 * The colour slots the seats of a side take before anybody picks one: the first side the cool colours, the second
 * the warm ones. Two teams are then told apart at a glance, and nobody's ally is red. The menus and the server's
 * rooms deal them out (`dealColors()` in game.ts); the simulation never reads a colour.
 */
export const SIDE_COLORS: readonly (readonly number[])[] = [[0, 4, 2, 5], [1, 6, 3, 7]];
