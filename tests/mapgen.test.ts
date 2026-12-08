// What every generated map must guarantee, checked over many seeds, team layouts and map types.
//
// The measuring is done by scripts/mapview.ts, the same code the map lab uses for its fairness table,
// so a failing case can be looked at directly. The label of a failed expectation names the case:
//   npx tsx scripts/mapview.ts gloamwood 8 4242 4v4 /tmp/map.png
import { beforeAll, describe, expect, it } from 'vitest';
import {
  autoMapSize, CAMP_GUARDS, CAMP_R, createGame, FACTION_KEYS, generateMap, K_BUILDING, K_UNIT, MAP_TYPES, RES_AMOUNT, RT_NONE,
  step, T_WATER,
} from '../src/sim';
import type { GameConfig, GeneratedMap } from '../src/sim';
import { analyzeMap, mapConfig, SEAL_CAP, seatingFault, spread, teamsFromSpec } from '../scripts/mapview';
import type { MapReport, PlayerReport } from '../scripts/mapview';

const TYPES = Object.keys(MAP_TYPES);
/** Map types that are forest wherever nothing was kept open. */
const FOREST = ['gloamwood', 'marchwood'];
/** Team layouts as team sizes; "ffa5" is five players, every one for themselves. */
const LAYOUTS = ['1v1', 'ffa3', '2v2', '3v2', '3v3', '2v2v2', 'ffa6', '4v3', '4v4', '2v2v2v2', 'ffa8'];
const SEEDS_PER_LAYOUT = 5;

interface Case {
  label: string;
  type: string;
  layout: string;
  cfg: GameConfig;
  gen: GeneratedMap;
  rep: MapReport;
}

function teamsOf(layout: string): number[] {
  return layout.startsWith('ffa') ? teamsFromSpec('ffa', Number(layout.slice(3))) : teamsFromSpec(layout, 0);
}

/** A map and its measurements. `wilds` asks for the great beast's lair and the guarded camps, as the menus do. */
function makeCase(type: string, layout: string, seed: number, size = 0, wilds = false): Case {
  const cfg = mapConfig(type, teamsOf(layout), seed, size, wilds, wilds);
  const gen = generateMap(cfg);
  const label = `${type} ${layout} seed ${seed}${size ? ` size ${size}` : ''}${wilds ? ' wilds=1 camps=1' : ''}`;
  return { label, type, layout, cfg, gen, rep: analyzeMap(cfg, gen) };
}

/** A fingerprint of everything generateMap returns. */
function digest(gen: GeneratedMap): string {
  let h = 0x811c9dc5;
  const mix = (v: number) => { h = Math.imul(h ^ (v & 0xffff), 0x01000193) >>> 0; };
  const { map, waystones } = gen;
  mix(map.w);
  mix(map.h);
  for (let i = 0; i < map.terrain.length; i++) {
    mix(map.terrain[i]);
    mix(map.resT[i]);
    mix(map.resA[i]);
  }
  for (const s of map.starts) { mix(s.x); mix(s.y); }
  for (const ws of waystones) { mix(ws.tx); mix(ws.ty); }
  for (const c of gen.camps) {
    mix(c.x); mix(c.y); mix(c.home);
    for (const v of c.posts) mix(Math.round(v * 256));
    for (const st of c.stones) { mix(st.tx); mix(st.ty); }
  }
  return `${map.type}/${map.biome}/${map.starts.length}/${waystones.length}/${gen.camps.length}/${h.toString(16)}`;
}

/** The gaps between neighbours going round the ring of starts, in degrees. */
function ringGaps(players: { angle: number; team: number }[]): { gap: number; allied: boolean }[] {
  const seats = players.slice().sort((a, b) => a.angle - b.angle);
  return seats.map((s, k) => {
    const next = seats[(k + 1) % seats.length];
    return { gap: (next.angle - s.angle + 360) % 360 || 360, allied: seats.length > 1 && next.team === s.team };
  });
}

/** Team ids of a case, and whether it is a game of exactly two teams of the same size. */
function teamShape(c: Case): { teams: number[]; twoEqual: boolean } {
  const ids = c.cfg.players.map((p) => p.team);
  const teams = [...new Set(ids)];
  const sizes = teams.map((t) => ids.filter((x) => x === t).length);
  return { teams, twoEqual: teams.length === 2 && sizes[0] === sizes[1] };
}

/** Is this player next to an enemy on the ring? */
function isFlank(rep: MapReport, id: number): boolean {
  const seats = rep.players.slice().sort((a, b) => a.angle - b.angle);
  const k = seats.findIndex((s) => s.id === id);
  const n = seats.length;
  return seats[(k + 1) % n].team !== seats[k].team || seats[(k + n - 1) % n].team !== seats[k].team;
}

/** Every hall has room to build and the whole starting kit within reach. */
function expectKit(c: Case): void {
  for (const p of c.rep.players) {
    const who = `${c.label} P${p.id}`;
    expect(p.room, who).toBeGreaterThanOrEqual(360);
    // Food at the door, gold and stone a short walk away (distances are walked, from the hall's walls)...
    expect(p.berry[0], who).toBeLessThanOrEqual(8);
    expect(p.berryN[0], who).toBeGreaterThanOrEqual(5);
    expect(p.gold[0], who).toBeLessThanOrEqual(12);
    expect(p.goldN[0], who).toBeGreaterThanOrEqual(5);
    expect(p.stone[0], who).toBeLessThanOrEqual(13);
    expect(p.stoneN[0], who).toBeGreaterThanOrEqual(3);
    // ...second helpings of each further out...
    expect(p.gold[1], who).toBeLessThanOrEqual(25);
    expect(p.stone[1], who).toBeLessThanOrEqual(26);
    expect(p.berry[1], who).toBeLessThanOrEqual(23);
    // ...a few lone trees beside the hall and a proper wood within reach.
    expect(p.wood, who).toBeLessThanOrEqual(4);
    expect(p.trees20, who).toBeGreaterThanOrEqual(70);
    expect(p.waystone, who).toBeLessThanOrEqual(45);
  }
}

/** No seat has its kit much closer than another. */
function expectFair(c: Case): void {
  const of = (get: (p: PlayerReport) => number) => spread(c.rep.players.map(get));
  expect(of((p) => p.berry[0]), `${c.label} berries`).toBeLessThanOrEqual(5.5);
  expect(of((p) => p.gold[0]), `${c.label} gold`).toBeLessThanOrEqual(6);
  expect(of((p) => p.stone[0]), `${c.label} stone`).toBeLessThanOrEqual(6);
  expect(of((p) => p.gold[1]), `${c.label} second gold`).toBeLessThanOrEqual(7);
  expect(of((p) => p.stone[1]), `${c.label} second stone`).toBeLessThanOrEqual(7);
  expect(of((p) => p.berry[1]), `${c.label} second berries`).toBeLessThanOrEqual(8);
  expect(of((p) => p.wood), `${c.label} wood`).toBeLessThanOrEqual(3);
  expect(of((p) => p.room), `${c.label} room`).toBeLessThanOrEqual(40);
  expect(of((p) => p.berryN[0] + p.goldN[0] + p.stoneN[0]), `${c.label} kit size`).toBeLessThanOrEqual(2);
}

/** Real chokepoints on the forest maps and none on the open map. */
function expectChokes(c: Case): void {
  for (const p of c.rep.players) {
    const who = `${c.label} P${p.id}`;
    if (FOREST.includes(c.type)) {
      // A base can be walled in with a handful of tiles, but its ways out are not cracks either.
      expect(p.seal, who).toBeGreaterThanOrEqual(4);
      expect(p.seal, who).toBeLessThanOrEqual(16);
    } else {
      expect(p.seal, who).toBeGreaterThanOrEqual(15);
    }
  }
}

describe('map types', () => {
  it('lists every map type with a name, a description and a biome', () => {
    expect(TYPES).toEqual(expect.arrayContaining(['steppe', 'gloamwood', 'marchwood']));
    // Menus offer the first key by default: the open map.
    expect(TYPES[0]).toBe('steppe');
    const names = new Set<string>();
    for (const key of TYPES) {
      const def = MAP_TYPES[key];
      expect(def.key).toBe(key);
      expect(def.name.length).toBeGreaterThan(2);
      expect(def.desc.length).toBeGreaterThan(20);
      expect(def.biome.length).toBeGreaterThan(0);
      names.add(def.name);
    }
    expect(names.size).toBe(TYPES.length);
    for (const key of FOREST) expect(TYPES).toContain(key);
  });

  it('picks a larger map for more players', () => {
    expect(autoMapSize(2)).toBe(96);
    expect(autoMapSize(8)).toBe(168);
    for (let n = 1; n < 8; n++) expect(autoMapSize(n + 1)).toBeGreaterThanOrEqual(autoMapSize(n));
  });

  it('falls back to the open map for a map type it does not know', () => {
    for (const bad of ['nowhere', 'constructor', '__proto__', '']) {
      const gen = generateMap(mapConfig(bad, teamsOf('1v1'), 3));
      expect(gen.map.type).toBe('steppe');
      expect(gen.map.starts.length).toBe(2);
    }
  });
});

describe('determinism', () => {
  it('builds the same map, byte for byte, from the same config', () => {
    for (const type of TYPES) {
      const a = digest(generateMap(mapConfig(type, teamsOf('4v4'), 4242)));
      const b = digest(generateMap(mapConfig(type, teamsOf('4v4'), 4242)));
      expect(b, type).toBe(a);
      expect(digest(generateMap(mapConfig(type, teamsOf('4v4'), 4243))), type).not.toBe(a);
      expect(digest(generateMap(mapConfig(type, teamsOf('2v2v2v2'), 4242))), type).not.toBe(a);
      expect(digest(generateMap(mapConfig(type, teamsOf('4v4'), 4242, 200))), type).not.toBe(a);
    }
  });

  it('reads nothing from the players but how many they are and their teams', () => {
    for (const type of TYPES) {
      const plain = mapConfig(type, teamsOf('3v3'), 77);
      const dressed = mapConfig(type, teamsOf('3v3'), 77);
      dressed.players.forEach((p, i) => {
        p.name = `Somebody ${i}`;
        p.color = 7 - i;
        p.faction = FACTION_KEYS[(i + 1) % FACTION_KEYS.length];
        p.ai = 3;
      });
      expect(digest(generateMap(dressed)), type).toBe(digest(generateMap(plain)));
    }
  });

  it('lets the seed decide where the teams sit and who is on the flank', () => {
    const flank = new Set<boolean>();
    const quadrant = new Set<number>();
    for (let seed = 1; seed <= 24; seed++) {
      const cfg = mapConfig('steppe', teamsOf('4v4'), seed);
      const { map } = generateMap(cfg);
      const players = map.starts.map((s, id) => {
        let angle = (Math.atan2(s.y - map.h / 2, s.x - map.w / 2) * 180) / Math.PI;
        if (angle < 0) angle += 360;
        return { id, angle, team: cfg.players[id].team };
      });
      const seats = players.slice().sort((a, b) => a.angle - b.angle);
      const k = seats.findIndex((s) => s.id === 0);
      flank.add(seats[(k + 1) % 8].team !== 0 || seats[(k + 7) % 8].team !== 0);
      quadrant.add(Math.floor(players[0].angle / 90));
    }
    expect(flank.size).toBe(2);
    expect(quadrant.size).toBe(4);
  });
});

describe('maps at the automatic size', () => {
  const cases: Case[] = [];
  beforeAll(() => {
    TYPES.forEach((type, ti) => {
      LAYOUTS.forEach((layout, li) => {
        for (let s = 0; s < SEEDS_PER_LAYOUT; s++) cases.push(makeCase(type, layout, 1009 + s * 7919 + li * 131 + ti * 17));
      });
    });
  }, 180_000);
  const each = (fn: (c: Case, p: PlayerReport) => void) => {
    for (const c of cases) for (const p of c.rep.players) fn(c, p);
  };

  it('are sound: every start, waystone and resource can be reached on foot', () => {
    expect(cases.length).toBe(TYPES.length * LAYOUTS.length * SEEDS_PER_LAYOUT);
    for (const c of cases) {
      const { map, waystones } = c.gen;
      const n = c.cfg.players.length;
      expect(c.rep.problems, c.label).toEqual([]);
      expect(map.type, c.label).toBe(c.type);
      expect(map.w, c.label).toBe(autoMapSize(n));
      expect(map.h, c.label).toBe(map.w);
      expect(map.starts.length, c.label).toBe(n);
      // One waystone in the middle and one in every gap between two neighbours.
      expect(waystones.length, c.label).toBe(n + 1);
      for (const s of map.starts) {
        expect(Math.min(s.x, s.y, map.w - s.x, map.h - s.y), c.label).toBeGreaterThanOrEqual(10);
      }
      let wrong = 0;
      for (let i = 0; i < map.w * map.h; i++) {
        if (map.resA[i] !== RES_AMOUNT[map.resT[i]]) wrong++;
        if (map.resT[i] !== RT_NONE && map.terrain[i] === T_WATER) wrong++;
      }
      expect(wrong, c.label).toBe(0);
    }
  });

  it('seat teammates side by side and the teams apart', () => {
    for (const c of cases) {
      expect(seatingFault(c.rep), c.label).toBe('');
      const gaps = ringGaps(c.rep.players);
      const allied = gaps.filter((g) => g.allied).map((g) => g.gap);
      const enemy = gaps.filter((g) => !g.allied).map((g) => g.gap);
      // Every gap of one kind is the same, so nobody has a closer neighbour than anybody else...
      expect(spread(allied), c.label).toBeLessThan(4);
      expect(spread(enemy), c.label).toBeLessThan(4);
      // ...and the gap between two teams is wider than the gap between two teammates.
      if (allied.length && enemy.length) expect(Math.min(...enemy), c.label).toBeGreaterThan(Math.max(...allied) + 3);
      if (teamShape(c).twoEqual) {
        // Two equal teams face each other across the middle of the map.
        const dir = teamShape(c).teams.map((t) => {
          const mine = c.rep.players.filter((p) => p.team === t);
          const x = mine.reduce((a, p) => a + Math.cos((p.angle * Math.PI) / 180), 0);
          const y = mine.reduce((a, p) => a + Math.sin((p.angle * Math.PI) / 180), 0);
          return (Math.atan2(y, x) * 180) / Math.PI;
        });
        const facing = Math.abs(((dir[0] - dir[1] + 720) % 360) - 180);
        expect(facing, c.label).toBeLessThan(4);
      }
    }
  });

  it('put pockets behind their flanks: a pocket is further from the enemy than either flank of its team', () => {
    let checked = 0;
    for (const c of cases) {
      if (c.layout !== '3v3' && c.layout !== '4v4') continue;
      for (const team of teamShape(c).teams) {
        const mine = c.rep.players.filter((p) => p.team === team);
        const flanks = mine.filter((p) => isFlank(c.rep, p.id));
        const pockets = mine.filter((p) => !isFlank(c.rep, p.id));
        expect(flanks.length, c.label).toBe(2);
        expect(pockets.length, c.label).toBe(mine.length - 2);
        expect(Math.min(...pockets.map((p) => p.enemy)), c.label).toBeGreaterThan(Math.max(...flanks.map((p) => p.enemy)) + 5);
        checked++;
      }
    }
    expect(checked).toBe(TYPES.length * 2 * SEEDS_PER_LAYOUT * 2);
  });

  it('give every hall room to build and the same starting kit within reach', () => {
    for (const c of cases) expectKit(c);
  });

  it('are fair: no seat has its kit much closer than another', () => {
    for (const c of cases) expectFair(c);
  });

  it('share the waystones evenly between two equal teams', () => {
    let checked = 0;
    for (const c of cases) {
      const shape = teamShape(c);
      if (!shape.twoEqual) continue;
      const nearest = (ws: { tx: number; ty: number }, team: number) => Math.min(...c.gen.map.starts
        .filter((_, id) => c.cfg.players[id].team === team)
        .map((s) => Math.hypot(s.x - ws.tx - 1, s.y - ws.ty - 1)));
      let contested = 0;
      let home = 0;
      for (const ws of c.gen.waystones) {
        const d = nearest(ws, shape.teams[0]) - nearest(ws, shape.teams[1]);
        if (Math.abs(d) <= 2.5) contested++;
        else home += d < 0 ? 1 : -1;
      }
      // The middle one and the two on the border are as close to one team as to the other;
      // of the rest, each team has as many on its own side as the other.
      expect(contested, c.label).toBeGreaterThanOrEqual(3);
      expect(home, c.label).toBe(0);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('have real chokepoints on the forest maps and none on the open map', () => {
    for (const c of cases) expectChokes(c);
    expect(SEAL_CAP).toBeGreaterThan(16);
  });
});

describe('guarded camps', () => {
  const cases: Case[] = [];
  beforeAll(() => {
    TYPES.forEach((type, ti) => {
      LAYOUTS.forEach((layout, li) => {
        for (let s = 0; s < 3; s++) cases.push(makeCase(type, layout, 2003 + s * 6007 + li * 137 + ti * 23, 0, true));
      });
    });
  }, 180_000);

  it('are one for every player on a sound map, with the den, its stones and its guards on free ground', () => {
    expect(cases.length).toBe(TYPES.length * LAYOUTS.length * 3);
    for (const c of cases) {
      const n = c.cfg.players.length;
      // (analyzeMap reports a den or a stone on a resource or on water, a guard's post that is blocked,
      // and a camp that cannot be reached on foot.)
      expect(c.rep.problems, c.label).toEqual([]);
      expect(c.gen.camps.length, c.label).toBe(n);
      expect(c.gen.camps.map((k) => k.home).sort((a, b) => a - b), c.label).toEqual(c.cfg.players.map((_, i) => i));
      for (const k of c.gen.camps) {
        expect(k.posts.length, c.label).toBe(CAMP_GUARDS * 2);
        // The ring keeps most of its stones wherever it stands, and none of them is in the den.
        expect(k.stones.length, c.label).toBeGreaterThanOrEqual(4);
        for (const st of k.stones) expect(Math.hypot(st.tx + 0.5 - k.x, st.ty + 0.5 - k.y), c.label).toBeGreaterThan(CAMP_R - 1);
        // Nothing grows inside the ring and no water stands there.
        for (let y = Math.floor(k.y - CAMP_R); y <= k.y + CAMP_R; y++) {
          for (let x = Math.floor(k.x - CAMP_R); x <= k.x + CAMP_R; x++) {
            if (Math.hypot(x + 0.5 - k.x, y + 0.5 - k.y) > CAMP_R) continue;
            const i = y * c.gen.map.w + x;
            expect(c.gen.map.resT[i], `${c.label} tile ${x},${y}`).toBe(RT_NONE);
            expect(c.gen.map.terrain[i], `${c.label} tile ${x},${y}`).not.toBe(T_WATER);
          }
        }
      }
    }
  });

  it('are the same walk from home for everybody, and nearer to home than to any enemy', () => {
    for (const c of cases) {
      for (const p of c.rep.players) {
        const who = `${c.label} P${p.id}`;
        // A short march off to the side of the base: not on its doorstep, not out in the middle of the map.
        expect(p.camp, who).toBeGreaterThanOrEqual(16);
        expect(p.camp, who).toBeLessThanOrEqual(31);
        // An enemy has a good deal further to walk to it than its owner.
        expect(p.raid, who).toBeGreaterThanOrEqual(p.camp + 6);
        const k = c.gen.camps.find((q) => q.home === p.id)!;
        const s = c.gen.map.starts[p.id];
        const own = Math.hypot(k.x - s.x, k.y - s.y);
        c.gen.map.starts.forEach((o, q) => {
          if (c.cfg.players[q].team !== p.team) expect(Math.hypot(k.x - o.x, k.y - o.y), who).toBeGreaterThanOrEqual(own + 3.5);
          // Its ring touches nobody's base.
          expect(Math.hypot(k.x - o.x, k.y - o.y), who).toBeGreaterThanOrEqual(CAMP_R + 16);
        });
      }
      expect(spread(c.rep.players.map((p) => p.camp)), c.label).toBeLessThanOrEqual(5);
    }
  });

  it('are a dead end behind the base on the forest maps: no second way in', () => {
    let checked = 0;
    for (const c of cases) {
      expectChokes(c);
      if (!FOREST.includes(c.type)) continue;
      for (const p of c.rep.players) {
        // Whoever comes for a camp from another base has to come through the base it belongs to.
        if (p.enemy < Infinity) expect(p.raid, `${c.label} P${p.id}`).toBeGreaterThanOrEqual(p.enemy);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('leave everybody the same kit, as fair as on a map without them', () => {
    for (const c of cases) {
      expectKit(c);
      expectFair(c);
      expect(seatingFault(c.rep), c.label).toBe('');
      expect(c.gen.waystones.length, c.label).toBe(c.cfg.players.length + 1);
    }
  });

  it('are laid out only when the match asks for them, never in Keepfall, and always the same from one config', () => {
    for (const type of TYPES) {
      const cfg = mapConfig(type, teamsOf('4v4'), 4242, 0, true, true);
      const a = generateMap(cfg);
      expect(a.camps.length, type).toBe(8);
      expect(digest(generateMap(mapConfig(type, teamsOf('4v4'), 4242, 0, true, true))), type).toBe(digest(a));
      expect(generateMap(mapConfig(type, teamsOf('4v4'), 4242, 0, true, false)).camps, type).toEqual([]);
      const keepfall = mapConfig(type, teamsOf('4v4'), 4242, 0, true, true);
      keepfall.mode = 'keepfall';
      expect(generateMap(keepfall).camps, type).toEqual([]);
      // The camps do not depend on the great beast: a match without it has them all the same.
      expect(generateMap(mapConfig(type, teamsOf('4v4'), 4242, 0, false, true)).camps.length, type).toBe(8);
    }
  });

  it('are all there or not there at all on a map too small for them, and the map is sound either way', () => {
    // [layout, map size]: sizes under the automatic one, down to the smallest the game allows.
    const combos: [string, number][] = [['1v1', 64], ['2v2', 80], ['2v2', 96], ['3v3', 104], ['3v3', 120], ['4v4', 128], ['4v4', 144], ['ffa8', 144]];
    let none = 0;
    let all = 0;
    for (const type of TYPES) {
      combos.forEach(([layout, size], ci) => {
        const c = makeCase(type, layout, 97 + ci * 211, size, true);
        const n = c.cfg.players.length;
        expect(c.rep.problems, c.label).toEqual([]);
        expect([0, n], c.label).toContain(c.gen.camps.length);
        if (c.gen.camps.length === 0) none++;
        else all++;
      });
    }
    // (Both happen: this is not a test of one branch only.)
    expect(none).toBeGreaterThan(0);
    expect(all).toBeGreaterThan(0);
  });
});

describe('unusual sizes and player counts', () => {
  // [layout, map size]: the smallest size the game allows for a player count, the largest in the lobby, an odd one.
  const combos: [string, number][] = [
    ['ffa1', 0], ['ffa1', 64], ['1v1', 64], ['ffa4', 80], ['2v2', 96], ['3v3', 104], ['ffa6', 104],
    ['4v4', 128], ['ffa8', 128], ['ffa5', 131], ['ffa7', 0], ['4v4', 200],
  ];
  const cases: Case[] = [];
  beforeAll(() => {
    TYPES.forEach((type, ti) => {
      combos.forEach(([layout, size], ci) => {
        for (let s = 0; s < 2; s++) cases.push(makeCase(type, layout, 31 + s * 6007 + ci * 211 + ti * 19, size));
      });
    });
  }, 180_000);

  it('still give a sound map with the whole kit for everybody', () => {
    expect(cases.length).toBe(TYPES.length * combos.length * 2);
    for (const c of cases) {
      const n = c.cfg.players.length;
      expect(c.rep.problems, c.label).toEqual([]);
      expect(seatingFault(c.rep), c.label).toBe('');
      expect(c.gen.map.starts.length, c.label).toBe(n);
      expect(c.gen.waystones.length, c.label).toBe(n + 1);
      expect(c.gen.map.w, c.label).toBe(c.cfg.mapSize > 0 ? c.cfg.mapSize : autoMapSize(n));
      for (const p of c.rep.players) {
        const who = `${c.label} P${p.id}`;
        expect(p.room, who).toBeGreaterThanOrEqual(340);
        expect(p.berry[0], who).toBeLessThanOrEqual(10);
        expect(p.gold[0], who).toBeLessThanOrEqual(14);
        expect(p.stone[0], who).toBeLessThanOrEqual(15);
        expect(p.berry[1], who).toBeLessThanOrEqual(30);
        expect(p.gold[1], who).toBeLessThanOrEqual(30);
        expect(p.stone[1], who).toBeLessThanOrEqual(30);
        expect(p.wood, who).toBeLessThanOrEqual(4);
      }
    }
  });
});

describe('matches on every map type', () => {
  it('start with every hall, starting unit and waystone in place, and run without errors', () => {
    for (const type of TYPES) {
      const cfg = mapConfig(type, teamsOf('4v4'), 20261);
      cfg.players.forEach((p) => { p.ai = 3; });
      const s = createGame(cfg);
      expect(s.map.type, type).toBe(type);
      expect(s.ents.filter((e) => e.k === K_BUILDING && e.type === 'hall').length, type).toBe(8);
      expect(s.ents.filter((e) => e.type === 'waystone').length, type).toBe(9);
      expect(s.ents.filter((e) => e.k === K_UNIT && e.type === 'villager').length, type).toBe(40);
      expect(s.ents.filter((e) => e.k === K_UNIT && e.type === 'scout').length, type).toBe(8);
      for (let i = 0; i < 600; i++) step(s, []);
      expect(s.rt.errors, `${type}: ${s.rt.lastError}`).toBe(0);
      expect(s.ents.filter((e) => e.k === K_UNIT && e.type === 'villager').length, type).toBeGreaterThanOrEqual(40);
    }
  }, 120_000);

  it('are generated quickly, even the largest', () => {
    for (const type of TYPES) {
      const t0 = performance.now();
      for (let seed = 1; seed <= 4; seed++) generateMap(mapConfig(type, teamsOf('4v4'), seed, 200));
      const each = (performance.now() - t0) / 4;
      // Typically 10 to 40 ms; the bound is loose because test machines are busy.
      expect(each, type).toBeLessThan(1500);
    }
  }, 60_000);
});
