// Heroes (src/sim/heroes.ts, with their data in src/sim/defs.ts).
//
// Heroes are an optional rule, and a hero is something to plan with and against, so what is pinned here is
// what makes it so: that a match has none unless it asks for them, and is then exactly the match it was;
// that with them everybody has one hero of the class they picked; where experience comes from and how much;
// what a level and each skill do, in plain numbers; that a fallen hero is gone for a known time and comes
// back at the Great Hall with what it had; and that all of it survives a snapshot.

import { describe, expect, it } from 'vitest';
import {
  applyCommand, AURA_MEND, AURA_MIGHT, AURA_WARD, BEAST, CLEAVE_SHARE, computePlayerStats, createGame, defaultConfig,
  deserializeState, ensureRegions, Entity, FACTIONS, GameState, GUARD, hasHeroes, hashState, HERO_ATK_GROWTH, HERO_BEHIND,
  HERO_HP_GROWTH, HERO_KEYS, HERO_MEND, HERO_REST, HERO_WAIT, HERO_WAIT_LEVEL, HERO_XP_BEAST, HERO_XP_FIRST,
  HERO_XP_GUARD, HERO_XP_HERO, HERO_XP_HERO_LEVEL, HERO_XP_PER, HERO_XP_RANGE, HERO_XP_STEP, heroAuras, heroFold, heroForSeat, heroHas, heroNext, heroOf,
  heroPlace, HEROES, heroSkills, heroBeastXp, heroSplash, heroWait, heroXp, heroXpAt, K_BUILDING, K_UNIT, MAP_TYPES, maxHpOf, musterOfFaction,
  nearestFreeTile, normalizeConfig, PlayerCommand, rebuildBlock, refreshStats, RT_NONE, serializeState, SimEvent, spawnBuilding,
  spawnUnit, Stats, statsOf, step, T_GRASS, TECHS, TICK_RATE, UNBOWED_SHARE, UNITS,
} from '../src/sim';
import { applyDamage } from '../src/sim/combat';

const FAC = Object.keys(FACTIONS);
const CLASSES = ['oathblade', 'bulwark', 'farshot', 'wayseer'];
/** A level far past the eighth, which was the last one once: a hero's levels have no end. */
const FAR = 20;

interface Opts {
  teams?: number[];
  wilds?: boolean;
  camps?: boolean;
  mode?: string;
  seed?: number;
  map?: string;
}

/**
 * A match between people (nobody acts unless the test does). `picks` are the classes of the players in
 * order; `false` is a match without heroes.
 */
function match(picks: (string | undefined)[] | false = CLASSES, o: Opts = {}): GameState {
  const teams = o.teams ?? [0, 1];
  const cfg = defaultConfig();
  cfg.seed = o.seed ?? 7;
  cfg.mapType = o.map ?? 'steppe';
  cfg.wilds = o.wilds === true;
  cfg.camps = o.camps === true;
  cfg.heroes = picks !== false;
  if (o.mode) cfg.mode = o.mode;
  cfg.startRes = 2;
  cfg.players = teams.map((team, i) => ({
    name: `P${i}`, team, color: i, faction: FAC[i % FAC.length], ai: 0,
    ...(picks !== false && picks[i] ? { hero: picks[i] } : {}),
  }));
  return createGame(cfg);
}

const hero = (s: GameState, pid = 0): Entity => {
  const e = heroOf(s, pid);
  expect(e, `player ${pid} has a living hero`).toBeDefined();
  return e!;
};
const state = (s: GameState, pid = 0) => s.players[pid].hero!;
const heroEvents = (s: GameState) => s.events.filter((e): e is Extract<SimEvent, { t: 'hero' }> => e.t === 'hero');

/** Exactly `amount` of damage to `target` from `by` (before any aura has its say), as a blow of `by` would do it. */
function hurt(s: GameState, by: Entity, target: Entity, amount: number): void {
  const stats = { ...statsOf(s, by), atk: amount, bonus: {} } as Stats;
  applyDamage(s, by.id, by.owner, stats, 'siege', 0, target);
}

/** Take a player's hero straight to `level`, whole, as if it had just gained the experience for it. */
function raise(s: GameState, pid: number, level: number): Entity {
  const h = state(s, pid);
  h.level = level;
  h.xp = heroXpAt(level);
  refreshStats(s, pid);
  const e = hero(s, pid);
  e.hp = maxHpOf(s, e);
  return e;
}

/**
 * The middle of a field for the test to use: of the places with no building within `r` tiles, the one
 * furthest from every base, every camp and the middle of the map, with the trees, the ore and the water
 * within `r` tiles of it cleared away. Nothing there shoots, and nobody there sees anybody who is not put
 * there.
 */
function field(s: GameState, r = 12): [number, number] {
  const { w, h } = s.map;
  // Tiles with a building within r of them, by a count over the square round each.
  const built = new Uint8Array(w * h);
  for (const e of s.ents) {
    if (e.k !== K_BUILDING) continue;
    for (let y = Math.max(0, e.ty - r); y < Math.min(h, e.ty + e.size + r); y++) {
      for (let x = Math.max(0, e.tx - r); x < Math.min(w, e.tx + e.size + r); x++) built[y * w + x] = 1;
    }
  }
  let best = -1;
  let bx = 0;
  let by = 0;
  for (let y = r + 1; y < h - r - 1; y++) {
    for (let x = r + 1; x < w - r - 1; x++) {
      if (built[y * w + x]) continue;
      let d = (x - w / 2) * (x - w / 2) + (y - h / 2) * (y - h / 2);
      for (const st of s.map.starts) d = Math.min(d, (st.x - x) * (st.x - x) + (st.y - y) * (st.y - y));
      for (const c of s.camps) d = Math.min(d, (c.x - x) * (c.x - x) + (c.y - y) * (c.y - y));
      if (d > best) { best = d; bx = x; by = y; }
    }
  }
  expect(best, 'the field is out of everybody\'s sight').toBeGreaterThan(20 * 20);
  for (let y = by - r; y <= by + r; y++) {
    for (let x = bx - r; x <= bx + r; x++) {
      const i = y * w + x;
      s.map.terrain[i] = T_GRASS;
      s.map.resT[i] = RT_NONE;
      s.map.resA[i] = 0;
    }
  }
  rebuildBlock(s);
  for (let y = by - r; y <= by + r; y++) for (let x = bx - r; x <= bx + r; x++) expect(s.rt.block[y * w + x], 'the field is clear').toBe(0);
  return [bx + 0.5, by + 0.5];
}

/** Put a unit somewhere at once, with nothing on its mind. */
function move(e: Entity, x: number, y: number): Entity {
  e.x = x;
  e.y = y;
  e.px = x;
  e.py = y;
  e.order = null;
  e.queue = [];
  e.path = null;
  return e;
}

/** Step until `done` says so (returns the ticks it took) or `max` ticks have passed (returns -1). */
function until(s: GameState, max: number, done: () => boolean, cmds: PlayerCommand[] = []): number {
  for (let i = 0; i < max; i++) {
    step(s, i === 0 ? cmds : []);
    if (done()) return i + 1;
  }
  return -1;
}

const attack = (p: number, ids: number[], id: number): PlayerCommand => ({ p, c: { t: 'attack', ids, id } });

describe('the setting', () => {
  it('is off unless a match asks for it, and only `true` asks', () => {
    expect(defaultConfig().heroes).toBe(false);
    for (const v of [undefined, null, 0, 1, 'true', 'yes', {}, []]) {
      expect(normalizeConfig({ ...defaultConfig(), heroes: v as never }).heroes, String(v)).toBe(false);
    }
    expect(normalizeConfig({ ...defaultConfig(), heroes: true }).heroes).toBe(true);
    expect(hasHeroes(normalizeConfig({ ...defaultConfig(), heroes: true }))).toBe(true);
    expect(hasHeroes(normalizeConfig({ ...defaultConfig(), heroes: true, mode: 'keepfall' }))).toBe(false);
  });

  it('gives a match without heroes none of it', () => {
    const s = match(false, { wilds: true, camps: true });
    expect(s.config.heroes).toBe(false);
    expect(s.rt.heroic).toBe(false);
    for (const p of s.players) expect(p.hero).toBeNull();
    // (Nor a word of a class in its config: it is the config it was before there were heroes.)
    for (const p of s.config.players) expect('hero' in p).toBe(false);
    expect(s.ents.filter((e) => e.k === K_UNIT && UNITS[e.type].hero).length).toBe(0);
    for (let i = 0; i < 200; i++) step(s, []);
    expect(s.rt.auras.length).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('leaves the match it is added to as it was: the same map, the same first units, the same wilds, with the same ids', () => {
    const without = match(false, { wilds: true, camps: true, teams: [0, 0, 1, 1] });
    const withThem = match(CLASSES, { wilds: true, camps: true, teams: [0, 0, 1, 1] });
    const others = withThem.ents.filter((e) => !(e.k === K_UNIT && UNITS[e.type].hero));
    expect(others.map((e) => [e.id, e.type, e.owner, e.x, e.y])).toEqual(without.ents.map((e) => [e.id, e.type, e.owner, e.x, e.y]));
    expect(Array.from(withThem.map.terrain)).toEqual(Array.from(without.map.terrain));
    expect(Array.from(withThem.map.resA)).toEqual(Array.from(without.map.resA));
    // The heroes are the last things made.
    const last = Math.max(...without.ents.map((e) => e.id));
    for (const e of withThem.ents) if (UNITS[e.type]?.hero) expect(e.id).toBeGreaterThan(last);
  });

  it('is not for Keepfall, whatever the config says', () => {
    const s = match(CLASSES, { mode: 'keepfall' });
    expect(s.rt.heroic).toBe(false);
    for (const p of s.players) expect(p.hero).toBeNull();
    expect(s.ents.filter((e) => e.k === K_UNIT && UNITS[e.type].hero).length).toBe(0);
    // And no keep musters a hero.
    for (const f in FACTIONS) expect(UNITS[musterOfFaction(f).unit].hero, f).toBeFalsy();
  });
});

describe('the classes', () => {
  it('are four units of their own, each with three skills at fixed levels', () => {
    expect(HERO_KEYS.slice().sort()).toEqual(CLASSES.slice().sort());
    const names = new Set<string>();
    for (const k of HERO_KEYS) {
      const u = UNITS[k];
      expect(u, k).toBeDefined();
      expect(u.hero).toBe(true);
      expect(u.pop).toBe(0);
      expect(u.classes).toEqual(['hero']);
      const def = HEROES[k];
      expect(def.key).toBe(k);
      expect(def.skills.map((x) => x.level)).toEqual([2, 4, 6]);
      for (const sk of def.skills) {
        expect(sk.desc.length, `${k} ${sk.key}`).toBeGreaterThan(10);
        expect(names.has(sk.name), `${sk.name} is the name of one skill only`).toBe(false);
        names.add(sk.name);
        // A skill does something: it changes numbers, switches a rule on, widens a shot or is an aura.
        expect(!!sk.stats || !!sk.rule || sk.splash !== undefined || !!sk.aura, `${k} ${sk.key}`).toBe(true);
      }
    }
    // Nobody trains one.
    expect(HERO_KEYS.length).toBe(4);
  });

  it('are of no class that a faction, a technology or a bonus names: only the level makes a hero better', () => {
    const all: Record<string, boolean> = {};
    for (const k in TECHS) all[k] = true;
    for (const f of FAC) {
      const plain = computePlayerStats(f, 0, {});
      const full = computePlayerStats(f, 3, all);
      for (const k of HERO_KEYS) {
        const u = UNITS[k];
        for (const ps of [plain, full]) {
          const st = ps.types[k];
          expect([st.hp, st.atk, st.armorM, st.armorP, st.range, st.speed, st.los, st.reload], `${f} ${k}`)
            .toEqual([u.hp, u.atk, u.armor[0], u.armor[1], u.range, u.speed, u.los, u.reload]);
        }
      }
    }
    for (const k in UNITS) for (const c in UNITS[k].bonus) expect(c, `${k} has a bonus against heroes`).not.toBe('hero');
  });

  it('grow by fixed shares of their first health and attack with every level', () => {
    for (const k of HERO_KEYS) {
      const u = UNITS[k];
      let lastHp = 0;
      let lastAtk = 0;
      for (let level = 1; level <= FAR; level++) {
        const ps = computePlayerStats('valemark', 0, {});
        heroFold(ps, k, level);
        const st = ps.types[k];
        expect(st.hp, `${k} level ${level}`).toBe(Math.round(u.hp * (1 + HERO_HP_GROWTH * (level - 1))));
        expect(st.atk, `${k} level ${level}`).toBe(Math.round(u.atk * (1 + HERO_ATK_GROWTH * (level - 1))));
        expect(st.hp).toBeGreaterThan(lastHp);
        expect(st.atk).toBeGreaterThanOrEqual(lastAtk);
        lastHp = st.hp;
        lastAtk = st.atk;
      }
      // A hero of the first level is the unit as UNITS has it, and there is no level at which the growing stops:
      // the eighth was the last one once, and a hero five levels past it has five levels' more health and attack.
      const first = computePlayerStats('valemark', 0, {});
      heroFold(first, k, 1);
      expect(first.types[k]).toEqual(computePlayerStats('valemark', 0, {}).types[k]);
      const eighth = computePlayerStats('valemark', 0, {});
      heroFold(eighth, k, 8);
      const over = computePlayerStats('valemark', 0, {});
      heroFold(over, k, 13);
      expect(over.types[k].hp).toBe(Math.round(u.hp * (1 + HERO_HP_GROWTH * 12)));
      expect(over.types[k].hp).toBeGreaterThan(eighth.types[k].hp);
      expect(over.types[k].atk).toBeGreaterThan(eighth.types[k].atk);
    }
  });

  it('need more experience for every level, and there is no last level', () => {
    expect(heroXpAt(1)).toBe(0);
    expect(heroXpAt(2)).toBe(HERO_XP_FIRST);
    // The first eight, as the screens and the documents say them.
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(heroXpAt)).toEqual([0, 75, 180, 315, 480, 675, 900, 1155]);
    // Every level takes HERO_XP_STEP more than the one before it took, the fortieth as the third: whole numbers all the way.
    for (let l = 2; l <= 40; l++) {
      const took = heroXpAt(l) - heroXpAt(l - 1);
      expect(Number.isInteger(heroXpAt(l)), `level ${l}`).toBe(true);
      expect(took, `level ${l}`).toBe(HERO_XP_FIRST + HERO_XP_STEP * (l - 2));
      expect(heroNext(l - 1)).toBe(heroXpAt(l));
      expect(heroNext(l)).toBeGreaterThan(heroXpAt(l));
    }
  });
});

describe('the heroes of a new match', () => {
  it('are one for every player, of the class the player picked, by their Great Hall', () => {
    const s = match(['wayseer', 'farshot', 'bulwark', 'oathblade'], { teams: [0, 0, 1, 1] });
    expect(s.rt.heroic).toBe(true);
    for (const p of s.players) {
      const h = p.hero!;
      expect(h).not.toBeNull();
      expect(h.cls).toBe(['wayseer', 'farshot', 'bulwark', 'oathblade'][p.id]);
      expect([h.level, h.xp, h.due, h.falls]).toEqual([1, 0, 0, 0]);
      const mine = s.ents.filter((e) => e.owner === p.id && e.k === K_UNIT && UNITS[e.type].hero);
      expect(mine.length).toBe(1);
      const e = mine[0];
      expect(e.id).toBe(h.id);
      expect(e.type).toBe(h.cls);
      expect(e.hp).toBe(UNITS[h.cls].hp);
      const st = s.map.starts[p.id];
      expect(Math.sqrt((e.x - st.x) * (e.x - st.x) + (e.y - st.y) * (e.y - st.y))).toBeLessThan(9);
      expect(heroOf(s, p.id)).toBe(e);
    }
    // It takes no room in the population: everybody has the people they have without heroes.
    const plain = match(false, { teams: [0, 0, 1, 1] });
    expect(s.players.map((p) => p.pop)).toEqual(plain.players.map((p) => p.pop));
  });

  it('give a player who picked no class, or something that is none, one by seat', () => {
    const s = match([undefined, 'nonsense', 'constructor', 'farshot'], { teams: [0, 0, 1, 1] });
    expect(s.players.map((p) => p.hero!.cls)).toEqual([heroForSeat(0), heroForSeat(1), heroForSeat(2), 'farshot']);
    expect(s.config.players.map((p) => p.hero)).toEqual([heroForSeat(0), heroForSeat(1), heroForSeat(2), 'farshot']);
    for (let i = 0; i < 8; i++) expect(HERO_KEYS).toContain(heroForSeat(i));
  });

  it('take the orders every soldier takes, and cannot be deleted', () => {
    const s = match();
    const e = hero(s, 0);
    applyCommand(s, 0, { t: 'move', ids: [e.id], x: e.x + 3, y: e.y + 2 });
    expect(e.order).toMatchObject({ t: 'move' });
    applyCommand(s, 0, { t: 'stance', ids: [e.id], s: 2 });
    expect(e.stance).toBe(2);
    applyCommand(s, 0, { t: 'delete', ids: [e.id] });
    expect(e.dead).toBe(false);
    expect(state(s).id).toBe(e.id);
    // Nobody else orders it about.
    applyCommand(s, 1, { t: 'stop', ids: [e.id] });
    expect(e.order).toMatchObject({ t: 'move' });
    // And no building trains one.
    const hall = s.ents.find((b) => b.owner === 0 && b.type === 'hall')!;
    applyCommand(s, 0, { t: 'train', ids: [hall.id], unit: 'oathblade' });
    expect(hall.q.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('a hero\'s place', () => {
  // A hero starts behind its Great Hall and comes back there: on the side away from the middle of the map,
  // so that it is the same place for every player seen from the middle. (It was the west end of the row
  // below the hall at the start, and below the hall on the return, for everybody: toward the enemy for a
  // player in the north and out of the way for one in the south. docs/BALANCE.md, "The outriders", has what
  // a thing of that kind did to the outriders.)
  const SIZES = [[0, 1], [0, 0, 1, 1], [0, 0, 0, 0, 1, 1, 1, 1]];

  it('is behind the hall, away from the middle of the map, for every player on every map', () => {
    let seen = 0;
    for (const map of Object.keys(MAP_TYPES)) {
      for (const teams of SIZES) {
        for (const seed of [3, 11]) {
          const s = match([], { teams, map, seed, camps: true, wilds: true });
          const { w, h } = s.map;
          for (const p of s.players) {
            const e = hero(s, p.id);
            const st = s.map.starts[p.id];
            const at = `${map}, ${teams.length} players, seed ${seed}, player ${p.id}`;
            // As far from the hall's middle as the rule says, measured the way the hall's walls are ...
            expect(Math.max(Math.abs(e.x - st.x), Math.abs(e.y - st.y)), at).toBeCloseTo(HERO_BEHIND, 9);
            // ... on the far side of it from the middle of the map ...
            expect((e.x - st.x) * (st.x - w / 2) + (e.y - st.y) * (st.y - h / 2), at).toBeGreaterThan(0);
            // ... on free ground, clear of the villagers and of the outrider.
            expect(s.rt.block[Math.floor(e.y) * w + Math.floor(e.x)], at).toBe(0);
            for (const u of s.ents) {
              if (u === e || u.k !== K_UNIT || u.owner !== p.id) continue;
              expect(Math.sqrt((u.x - e.x) * (u.x - e.x) + (u.y - e.y) * (u.y - e.y)), at).toBeGreaterThan(0.9);
            }
            seen++;
          }
        }
      }
    }
    expect(seen).toBe(Object.keys(MAP_TYPES).length * 2 * (2 + 4 + 8));
  });

  it('is, for two players who face each other, where the other\'s is turned by half a circle', () => {
    for (const map of Object.keys(MAP_TYPES)) {
      const s = match(['oathblade', 'oathblade'], { map, seed: 5 });
      const [a, b] = s.map.starts;
      // (The two starts of a duel are each other turned round the middle of the map.)
      expect([a.x + b.x, a.y + b.y], map).toEqual([s.map.w, s.map.h]);
      const e = hero(s, 0);
      const f = hero(s, 1);
      expect(e.x - a.x, map).toBeCloseTo(-(f.x - b.x), 9);
      expect(e.y - a.y, map).toBeCloseTo(-(f.y - b.y), 9);
    }
  });

  it('is where a fallen hero comes back: the place it started at', () => {
    for (const pid of [0, 1]) {
      const s = match();
      const mine = hero(s, pid);
      const [x0, y0] = [mine.x, mine.y];
      const [x, y] = field(s);
      move(mine, x, y);
      const foe = spawnUnit(s, 'ram', 1 - pid, x + 14, y);
      step(s, []);
      hurt(s, foe, mine, 99999);
      const due = state(s, pid).due;
      while (s.tick < due) step(s, []);
      const e = hero(s, pid);
      expect([e.x, e.y]).toEqual([x0, y0]);
      expect(e.order).toBeNull();
      expect(s.rt.errors).toBe(0);
    }
  });

  it('with a building on it, or a wall round it, is the nearest ground from which the hall can be walked to', () => {
    const s = match();
    const { w } = s.map;
    const hall = s.ents.find((b) => b.owner === 0 && b.type === 'hall')!;
    const [px, py] = heroPlace(s, hall.x, hall.y);
    const tx = Math.floor(px);
    const ty = Math.floor(py);
    const ground = ensureRegions(s)[nearestFreeTile(s, Math.floor(hall.x), Math.floor(hall.y), 6)];
    expect(ensureRegions(s)[ty * w + tx]).toBe(ground);

    // A house on the place (it reaches away from the hall): beside the house then.
    const house = spawnBuilding(s, 'house', 0, px > hall.x ? tx : tx - 1, py > hall.y ? ty : ty - 1, true);
    let [x, y] = heroPlace(s, hall.x, hall.y);
    expect(s.rt.block[Math.floor(y) * w + Math.floor(x)]).toBe(0);
    expect(ensureRegions(s)[Math.floor(y) * w + Math.floor(x)]).toBe(ensureRegions(s)[nearestFreeTile(s, Math.floor(hall.x), Math.floor(hall.y), 6)]);
    expect(Math.max(Math.abs(x - px), Math.abs(y - py))).toBeLessThanOrEqual(2.5);
    applyDamage(s, 0, -1, { ...statsOf(s, house), atk: 99999, bonus: {} } as Stats, 'siege', 0, house);
    step(s, []);
    expect(house.dead).toBe(true);
    expect(heroPlace(s, hall.x, hall.y)).toEqual([px, py]);

    // A ring of palisade round the place, with the place free inside it: outside the ring then, on the
    // hall's ground, and not in the pen.
    // (The hall's own wall is a part of the ring.)
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((dx !== 0 || dy !== 0) && s.rt.block[(ty + dy) * w + tx + dx] === 0) spawnBuilding(s, 'palisade', 0, tx + dx, ty + dy, true);
      }
    }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) expect(s.rt.block[(ty + dy) * w + tx + dx] !== 0).toBe(dx !== 0 || dy !== 0);
    }
    expect(s.rt.block[ty * w + tx]).toBe(0);
    [x, y] = heroPlace(s, hall.x, hall.y);
    expect(Math.max(Math.abs(Math.floor(x) - tx), Math.abs(Math.floor(y) - ty))).toBeGreaterThanOrEqual(2);
    expect(s.rt.block[Math.floor(y) * w + Math.floor(x)]).toBe(0);
    expect(ensureRegions(s)[Math.floor(y) * w + Math.floor(x)]).toBe(ensureRegions(s)[nearestFreeTile(s, Math.floor(hall.x), Math.floor(hall.y), 6)]);

    // And that is where the hero comes back.
    const mine = hero(s, 0);
    const [fx, fy] = field(s);
    move(mine, fx, fy);
    const foe = spawnUnit(s, 'ram', 1, fx + 14, fy);
    step(s, []);
    hurt(s, foe, mine, 99999);
    const due = state(s).due;
    while (s.tick < due) step(s, []);
    const e = hero(s, 0);
    expect([e.x, e.y]).toEqual(heroPlace(s, hall.x, hall.y));
    expect([e.x, e.y]).toEqual([x, y]);
    expect(s.rt.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('experience', () => {
  it('is a fixed amount for everything that can fall', () => {
    const s = match(CLASSES, { wilds: true, camps: true });
    const [x, y] = field(s);
    const worth = (type: string) => heroXp(s, spawnUnit(s, type, 1, x, y));
    // A soldier is worth a tenth of its price, and a villager far less of its own: an army teaches a hero more
    // than the people in the fields do. (A villager was worth 5 once, beside a swordsman's 7.)
    expect(worth('villager')).toBe(2);
    expect(worth('militia')).toBe(7);
    expect(worth('archer')).toBe(7);
    expect(worth('knight')).toBe(14);
    expect(worth('catapult')).toBe(29);
    expect(HERO_XP_PER.worker).toBeGreaterThan(HERO_XP_PER.soldier);
    let workers = 0;
    for (const k in UNITS) {
      const u = UNITS[k];
      if (u.wild || u.hero) continue;
      // Whoever gathers or builds is no soldier; everything else that is trained is, the siege engines too.
      const worker = u.canGather === true || u.canBuild === true;
      if (worker) workers++;
      const price = u.cost[0] + u.cost[1] + u.cost[2];
      expect(worth(k), k).toBe(Math.max(1, Math.round(price / (worker ? HERO_XP_PER.worker : HERO_XP_PER.soldier))));
      // No soldier is worth as little as a villager, whatever it cost.
      if (!worker) expect(worth(k), k).toBeGreaterThan(worth('villager'));
    }
    expect(workers).toBe(1);
    expect(heroXp(s, s.ents.find((e) => e.type === GUARD)!)).toBe(HERO_XP_GUARD);
    // The great beast is not shared out like the rest: it has an amount of its own for every hero, which grows as its reward does.
    expect(heroXp(s, s.ents.find((e) => e.type === BEAST)!)).toBe(0);
    expect([0, 1, 2, 3].map(heroBeastXp)).toEqual([100, 150, 200, 250]);
    expect(heroBeastXp(0)).toBe(HERO_XP_BEAST);
    // An enemy hero: more with every level it has.
    expect(heroXp(s, hero(s, 1))).toBe(HERO_XP_HERO + HERO_XP_HERO_LEVEL);
    raise(s, 1, 5);
    expect(heroXp(s, hero(s, 1))).toBe(HERO_XP_HERO + 5 * HERO_XP_HERO_LEVEL);
    // A building is worth none.
    expect(heroXp(s, s.ents.find((e) => e.k === K_BUILDING && e.owner === 1)!)).toBe(0);
  });

  it('comes to a hero from what its team kills near it, and from nothing else', () => {
    const s = match();
    const [x, y] = field(s);
    const mine = move(hero(s, 0), x, y);
    const soldier = spawnUnit(s, 'militia', 0, x + 1, y);
    const foe = (dx: number) => spawnUnit(s, 'militia', 1, x + dx, y);
    // Its own kill.
    hurt(s, mine, foe(2), 999);
    expect(state(s).xp).toBe(7);
    // A kill of one of its player's soldiers.
    hurt(s, soldier, foe(2), 999);
    expect(state(s).xp).toBe(14);
    // As far away as counts, and a step further.
    hurt(s, soldier, foe(HERO_XP_RANGE), 999);
    expect(state(s).xp).toBe(21);
    hurt(s, soldier, foe(HERO_XP_RANGE + 0.2), 999);
    expect(state(s).xp).toBe(21);
    // What the enemy kills beside it is nothing to it, and nothing to the enemy's hero far away.
    const theirs = spawnUnit(s, 'militia', 1, x + 3, y);
    hurt(s, theirs, soldier, 999);
    expect(state(s, 0).xp).toBe(21);
    expect(state(s, 1).xp).toBe(0);
    // A building that falls is worth nothing.
    const house = spawnBuilding(s, 'house', 1, Math.floor(x) + 3, Math.floor(y) + 3, true);
    spawnBuilding(s, 'house', 1, Math.floor(x) + 6, Math.floor(y) + 3, true);
    hurt(s, mine, house, 99999);
    expect(house.dead).toBe(true);
    expect(state(s).xp).toBe(21);
    // A unit that is deleted, or that nobody killed, neither.
    const gone = foe(2);
    applyCommand(s, 1, { t: 'delete', ids: [gone.id] });
    expect(gone.dead).toBe(true);
    expect(state(s).xp).toBe(21);
    expect(s.rt.errors).toBe(0);
  });

  it('is shared equally by the heroes of the team that are near, and an ally\'s kill counts like one\'s own', () => {
    const s = match(CLASSES, { teams: [0, 0, 1, 1] });
    const [x, y] = field(s);
    const a = move(hero(s, 0), x, y);
    const b = move(hero(s, 1), x + 2, y);
    hurt(s, a, spawnUnit(s, 'knight', 2, x + 1, y + 1), 999);
    expect([state(s, 0).xp, state(s, 1).xp]).toEqual([7, 7]);
    // The ally's soldier strikes: both heroes again.
    const ally = spawnUnit(s, 'militia', 1, x + 1, y - 1);
    hurt(s, ally, spawnUnit(s, 'knight', 3, x + 1, y + 1), 999);
    expect([state(s, 0).xp, state(s, 1).xp]).toEqual([14, 14]);
    // One of them away: the other has all of it.
    move(b, x + HERO_XP_RANGE + 6, y);
    hurt(s, ally, spawnUnit(s, 'knight', 3, x + 1, y + 1), 999);
    expect([state(s, 0).xp, state(s, 1).xp]).toEqual([28, 14]);
    // A villager is worth 2, and shared that is a point each.
    move(b, x + 2, y);
    const cheap = spawnUnit(s, 'villager', 2, x + 1, y + 1);
    expect(heroXp(s, cheap)).toBe(2);
    hurt(s, a, cheap, 999);
    expect([state(s, 0).xp, state(s, 1).xp]).toEqual([29, 15]);
    // The enemy's heroes had none of it.
    expect([state(s, 2).xp, state(s, 3).xp]).toEqual([0, 0]);
  });

  it('comes from the guards of a camp and from the great beast', () => {
    const s = match(CLASSES, { wilds: true, camps: true });
    const camp = s.camps.find((c) => c.home === 0)!;
    const e = move(hero(s, 0), camp.x + 1, camp.y + 1);
    const guard = s.rt.byId.get(camp.ids[0])!;
    hurt(s, e, guard, 99999);
    expect(guard.dead).toBe(true);
    expect(state(s).xp).toBe(HERO_XP_GUARD);
    expect(state(s).level).toBe(1);
    // The whole camp is a level and something over.
    hurt(s, e, s.rt.byId.get(camp.ids[1])!, 99999);
    hurt(s, e, s.rt.byId.get(camp.ids[2])!, 99999);
    expect(state(s).xp).toBe(3 * HERO_XP_GUARD);
    expect(state(s).level).toBe(2);
    expect(camp.due).toBeGreaterThan(0);
    const beast = s.rt.byId.get(s.beast.id)!;
    move(e, s.beast.x + 2, s.beast.y);
    hurt(s, e, beast, 999999);
    expect(beast.dead).toBe(true);
    expect(state(s).xp).toBe(3 * HERO_XP_GUARD + HERO_XP_BEAST);
    expect(s.rt.errors).toBe(0);
  });

  it('of the great beast goes to every hero at the lair of the team that is paid for it, whoever struck last', () => {
    const s = match(CLASSES, { teams: [0, 0, 1, 1], wilds: true });
    const beast = s.rt.byId.get(s.beast.id)!;
    const full = maxHpOf(s, beast);
    const [bx, by] = [s.beast.x, s.beast.y];
    // Team 0 has two heroes at the lair. Team 1 has one there and one at home.
    const a = move(hero(s, 0), bx + 2, by);
    move(hero(s, 1), bx - 2, by + 1);
    const c = move(hero(s, 2), bx, by + 2);
    const far = hero(s, 3);
    expect((far.x - bx) * (far.x - bx) + (far.y - by) * (far.y - by)).toBeGreaterThan(HERO_XP_RANGE * HERO_XP_RANGE);
    // Team 0 does most of the work, and team 1 strikes the blow that fells it.
    hurt(s, a, beast, Math.round(full * 0.6));
    hurt(s, c, beast, full);
    expect(beast.dead).toBe(true);
    expect(s.events.find((e) => e.t === 'beast' && e.what === 'slain')).toMatchObject({ team: 0 });
    // Both heroes of the team that is paid have the whole amount each. The team of the last blow has nothing.
    expect([0, 1, 2, 3].map((i) => state(s, i).xp)).toEqual([HERO_XP_BEAST, HERO_XP_BEAST, 0, 0]);
    expect([0, 1, 2, 3].map((i) => state(s, i).level)).toEqual([2, 2, 1, 1]);
    expect(s.rt.errors).toBe(0);

    // A beast that has fallen before is worth more, as its reward is; and a hero that is not there has none of it.
    const t = match(CLASSES, { teams: [0, 0, 1, 1], wilds: true });
    t.beast.slain = 1;
    const again = t.rt.byId.get(t.beast.id)!;
    const d = move(hero(t, 2), t.beast.x + 2, t.beast.y);
    hurt(t, d, again, 9999999);
    expect(again.dead).toBe(true);
    expect([0, 1, 2, 3].map((i) => state(t, i).xp)).toEqual([0, 0, heroBeastXp(1), 0]);
    expect(heroBeastXp(1)).toBe(150);
    expect(t.rt.errors).toBe(0);
  });

  it('makes levels at fixed amounts, each with more health and attack, and the wounds stay', () => {
    const s = match();
    const [x, y] = field(s);
    const e = move(hero(s, 0), x, y);
    const u = UNITS.oathblade;
    e.hp = 100;
    // Just short of the second level: nothing yet.
    const feed = (n: number) => {
      // (Rams: worth 26 each, and they hit nobody.)
      for (let i = 0; i < n; i++) hurt(s, e, spawnUnit(s, 'ram', 1, x + 2, y), 99999);
    };
    feed(2);
    expect(state(s).xp).toBe(52);
    expect(state(s).level).toBe(1);
    expect(heroEvents(s).length).toBe(0);
    feed(1);
    expect(state(s).xp).toBe(78);
    expect(state(s).level).toBe(2);
    expect(heroEvents(s)).toEqual([{ t: 'hero', what: 'level', player: 0, level: 2, by: -1 }]);
    const hp2 = Math.round(u.hp * (1 + HERO_HP_GROWTH));
    expect(maxHpOf(s, e)).toBe(hp2);
    expect(statsOf(s, e).atk).toBe(Math.round(u.atk * (1 + HERO_ATK_GROWTH)));
    // It has what the level added and no more: it is as wounded as it was.
    expect(e.hp).toBe(100 + hp2 - u.hp);
    // No rank from its kills: a hero has its levels.
    expect(e.kills).toBe(3);
    expect(e.rank).toBe(0);
    // One point short of the fourth level is the third, however it got there.
    s.events.length = 0;
    state(s).xp = heroXpAt(4) - 1 - 26;
    feed(1);
    expect(state(s).level).toBe(3);
    state(s).xp = heroXpAt(3);
    state(s).level = 2;
    refreshStats(s, 0);
    s.events.length = 0;
    hurt(s, e, move(hero(s, 1), x + 2, y), 99999);
    // (An enemy hero of the first level: 75. From 180 that is 255: still the third level.)
    expect(state(s).xp).toBe(heroXpAt(3) + HERO_XP_HERO + HERO_XP_HERO_LEVEL);
    expect(state(s).level).toBe(3);
    // Two levels at once: enough for the fifth, from the third.
    s.events.length = 0;
    state(s).xp = heroXpAt(5) - 20;
    feed(1);
    expect(state(s).level).toBe(5);
    expect(heroEvents(s).map((ev) => ev.level)).toEqual([4, 5]);
  });

  it('goes on past the eighth level, which was the last one once: there is no end', () => {
    const s = match();
    const [x, y] = field(s);
    const e = move(hero(s, 0), x, y);
    const u = UNITS.oathblade;
    state(s).xp = heroXpAt(8) - 5;
    state(s).level = 7;
    refreshStats(s, 0);
    const feed = () => hurt(s, e, spawnUnit(s, 'ram', 1, x + 2, y), 99999);
    feed();
    expect(state(s).level).toBe(8);
    // Nothing is thrown away at the eighth: what it gains is kept and counts toward the ninth.
    expect(state(s).xp).toBe(heroXpAt(8) - 5 + 26);
    expect(heroNext(8)).toBe(heroXpAt(9));
    const hp8 = maxHpOf(s, e);
    while (state(s).xp < heroXpAt(9)) feed();
    expect(state(s).level).toBe(9);
    expect(maxHpOf(s, e)).toBe(Math.round(u.hp * (1 + HERO_HP_GROWTH * 8)));
    expect(maxHpOf(s, e)).toBeGreaterThan(hp8);
    expect(statsOf(s, e).atk).toBe(Math.round(u.atk * (1 + HERO_ATK_GROWTH * 8)));
    // A long way further, in one go: every level on the way is told, one event each, and it has the numbers of where it is.
    s.events.length = 0;
    state(s).xp = heroXpAt(FAR) - 1;
    feed();
    expect(state(s).level).toBe(FAR);
    expect(heroEvents(s).map((ev) => ev.level)).toEqual(Array.from({ length: FAR - 9 }, (_, i) => i + 10));
    expect(maxHpOf(s, e)).toBe(Math.round(u.hp * (1 + HERO_HP_GROWTH * (FAR - 1))));
    // It still has the three skills of its class and no more, the wait for its return still grows with its level,
    // and it is worth more to whoever fells it.
    expect(heroSkills('oathblade', FAR).length).toBe(3);
    expect(heroWait(FAR)).toBe(HERO_WAIT + (FAR - 1) * HERO_WAIT_LEVEL);
    expect(heroXp(s, e)).toBe(HERO_XP_HERO + FAR * HERO_XP_HERO_LEVEL);
    // And it is the same hero after a snapshot.
    const t = deserializeState(serializeState(s));
    expect(t.players[0].hero).toEqual(s.players[0].hero);
    expect(hashState(t)).toBe(hashState(s));
    expect(maxHpOf(t, hero(t, 0))).toBe(maxHpOf(s, e));
    expect(s.rt.errors).toBe(0);
  });
});

describe('the skills', () => {
  it('are learned at their levels and not before', () => {
    for (const k of HERO_KEYS) {
      expect(heroSkills(k, 1)).toEqual([]);
      expect(heroSkills(k, 2).length).toBe(1);
      expect(heroSkills(k, 3).length).toBe(1);
      expect(heroSkills(k, 4).length).toBe(2);
      expect(heroSkills(k, 6).length).toBe(3);
      expect(heroSkills(k, 8).length).toBe(3);
      expect(heroSkills(k, FAR).length).toBe(3);
    }
    expect(heroHas('oathblade', 1, 'cleave')).toBe(false);
    expect(heroHas('oathblade', 2, 'cleave')).toBe(true);
    expect(heroHas('bulwark', 5, 'unbowed')).toBe(false);
    expect(heroHas('bulwark', 6, 'unbowed')).toBe(true);
    expect(heroHas('farshot', 3, 'pierce')).toBe(false);
    expect(heroHas('farshot', 4, 'pierce')).toBe(true);
    expect(heroHas('wayseer', 8, 'cleave')).toBe(false);
    expect(heroSplash('wayseer', 1)).toBe(UNITS.wayseer.splash);
    expect(heroSplash('wayseer', 4)).toBe(1.2);
    expect(heroSplash('oathblade', 8)).toBe(0);
    // Of two auras of a kind that a hero has learned, the later one counts, alone.
    expect(heroAuras('wayseer', 1)).toEqual([]);
    expect(heroAuras('wayseer', 2)).toEqual([{ kind: 'mend', r: 6, n: 2 }]);
    expect(heroAuras('wayseer', 6)).toEqual([{ kind: 'mend', r: 8, n: 4 }]);
    expect(heroAuras('oathblade', 4)).toEqual([{ kind: 'might', r: 6, n: 1 }]);
    // The two auras that count in every hit come at the same level, so that neither class has its own for a quarter of an hour alone.
    expect(heroAuras('bulwark', 3)).toEqual([]);
    expect(heroAuras('oathblade', 3)).toEqual([]);
    expect(heroAuras('bulwark', 4)).toEqual([{ kind: 'ward', r: 6, n: 1 }]);
  });

  it('Oathblade, Cleave: every blow also strikes the enemies beside its target, for half as much', () => {
    for (const level of [1, 2]) {
      const s = match();
      const [x, y] = field(s);
      const e = raise(s, 0, level);
      move(e, x, y);
      // Villagers do not hit back: three in a knot, and one out of reach of the blow.
      const target = spawnUnit(s, 'villager', 1, x + 1.2, y);
      const beside = [spawnUnit(s, 'villager', 1, x + 1.75, y + 0.3), spawnUnit(s, 'villager', 1, x + 1.75, y - 0.3)];
      const away = spawnUnit(s, 'villager', 1, x + 4.5, y);
      const friend = spawnUnit(s, 'villager', 0, x + 1.3, y + 0.75);
      const full = target.hp;
      expect(until(s, 200, () => target.hp < full, [attack(0, [e.id], target.id)])).toBeGreaterThan(0);
      const atk = statsOf(s, e).atk;
      expect(target.hp).toBe(full - atk);
      const share = level >= 2 ? atk - Math.floor(atk * (1 - CLEAVE_SHARE)) : 0;
      for (const b of beside) expect(b.hp, `level ${level}`).toBe(full - share);
      expect(away.hp).toBe(full);
      expect(friend.hp).toBe(full);
      if (level >= 2) expect(share).toBe(5);
      expect(s.rt.errors).toBe(0);
    }
  });

  it('Oathblade, Warcry: allied units within reach deal 1 more with every hit; it does not add up', () => {
    const s = match(['oathblade', 'oathblade', 'bulwark', 'wayseer'], { teams: [0, 0, 1, 1] });
    const [x, y] = field(s);
    move(raise(s, 0, 4), x, y);
    move(hero(s, 1), x - 30 > 2 ? x - 30 : x + 30, y); // the ally's hero: far away for now
    const near = spawnUnit(s, 'militia', 1, x + 5.9, y); // an ally's soldier, inside
    const far = spawnUnit(s, 'militia', 0, x + 6.1, y); // one of its own, a step outside
    const foe = spawnUnit(s, 'ram', 2, x + 12, y);
    const tower = spawnBuilding(s, 'tower', 0, Math.floor(x) + 2, Math.floor(y) + 2, true);
    step(s, []);
    expect(s.rt.auras.filter((a) => a.kind === AURA_MIGHT).length).toBe(1);
    const dealt = (by: Entity, n = 10): number => {
      const before = foe.hp;
      hurt(s, by, foe, n);
      return before - foe.hp;
    };
    expect(dealt(near)).toBe(11);
    expect(dealt(far)).toBe(10);
    expect(dealt(hero(s, 0))).toBe(11);
    // A building is no unit: its shots are what they were.
    expect(dealt(tower)).toBe(10);
    // The enemy's units gain nothing from it.
    expect(dealt(spawnUnit(s, 'militia', 3, x + 1, y))).toBe(10);
    // A second Warcry over the same soldier: still 1.
    move(raise(s, 1, 4), x + 4, y);
    step(s, []);
    expect(s.rt.auras.filter((a) => a.kind === AURA_MIGHT).length).toBe(2);
    expect(dealt(near)).toBe(11);
    // Below the level there is none.
    raise(s, 0, 3);
    raise(s, 1, 3);
    step(s, []);
    expect(s.rt.auras.length).toBe(0);
    expect(dealt(near)).toBe(10);
  });

  it('Oathblade, Relentless: strikes a quarter faster', () => {
    const s = match();
    expect(statsOf(s, raise(s, 0, 5)).reload).toBe(UNITS.oathblade.reload);
    expect(statsOf(s, raise(s, 0, 6)).reload).toBeCloseTo(UNITS.oathblade.reload * 0.75, 10);
  });

  it('Bulwark, Shield Wall: allied units within reach take 1 less from every hit, never less than 1', () => {
    const s = match(['bulwark', 'oathblade']);
    const [x, y] = field(s);
    move(raise(s, 0, 3), x, y);
    step(s, []);
    expect(s.rt.auras.length).toBe(0);
    raise(s, 0, 4);
    const inside = spawnUnit(s, 'knight', 0, x + 5.9, y);
    const outside = spawnUnit(s, 'knight', 0, x + 6.1, y);
    const foe = spawnUnit(s, 'ram', 1, x + 14, y);
    const house = spawnBuilding(s, 'house', 0, Math.floor(x) + 2, Math.floor(y) + 2, true);
    step(s, []);
    expect(s.rt.auras.filter((a) => a.kind === AURA_WARD).length).toBe(1);
    const taken = (t: Entity, n: number): number => {
      const before = t.hp;
      hurt(s, foe, t, n);
      return before - t.hp;
    };
    expect(taken(inside, 10)).toBe(9);
    expect(taken(outside, 10)).toBe(10);
    expect(taken(inside, 1)).toBe(1);
    expect(taken(hero(s, 0), 10)).toBe(9);
    // Buildings are not shielded, and neither is the enemy.
    expect(taken(house, 10)).toBe(10);
    const theirs = spawnUnit(s, 'knight', 1, x + 1, y + 1);
    const before = theirs.hp;
    hurt(s, inside, theirs, 10);
    expect(before - theirs.hp).toBe(10);
    // Gone with the Bulwark.
    hurt(s, foe, hero(s, 0), 99999);
    step(s, []);
    expect(s.rt.auras.length).toBe(0);
    expect(taken(inside, 10)).toBe(10);
  });

  it('Bulwark, Bastion and Unbowed: it is better armoured, and at the end it mends in a fight too', () => {
    const s = match(['bulwark', 'oathblade']);
    const [x, y] = field(s);
    const foe = spawnUnit(s, 'ram', 1, x + 14, y);
    for (const level of [5, 6]) {
      const e = move(raise(s, 0, level), x, y);
      const max = maxHpOf(s, e);
      hurt(s, foe, e, 100);
      const hp = e.hp;
      // One second of a fight: its last cry of "under attack" is fresh.
      for (let i = 0; i < TICK_RATE; i++) step(s, []);
      expect(e.hp, `level ${level}`).toBe(level >= 6 ? hp + Math.max(1, Math.round(max * UNBOWED_SHARE)) : hp);
    }
    // What it mends in a fight is a part of what it mends at rest, or nothing but a blow at once would bring it down.
    expect(UNBOWED_SHARE).toBeLessThan(HERO_MEND);
    const u = UNITS.bulwark;
    expect([statsOf(s, raise(s, 0, 1)).armorM, statsOf(s, hero(s, 0)).armorP]).toEqual([u.armor[0], u.armor[1]]);
    expect([statsOf(s, raise(s, 0, 2)).armorM, statsOf(s, hero(s, 0)).armorP]).toEqual([u.armor[0] + 1, u.armor[1] + 2]);
    expect([statsOf(s, raise(s, 0, FAR)).armorM, statsOf(s, hero(s, 0)).armorP]).toEqual([u.armor[0] + 1, u.armor[1] + 2]);
  });

  it('Farshot, Keen Eye and Quick Draw: it sees and shoots further, then faster', () => {
    const s = match(['farshot', 'oathblade']);
    const u = UNITS.farshot;
    expect([statsOf(s, raise(s, 0, 1)).range, statsOf(s, hero(s, 0)).los]).toEqual([u.range, u.los]);
    expect([statsOf(s, raise(s, 0, 2)).range, statsOf(s, hero(s, 0)).los]).toEqual([u.range + 1.5, u.los + 2]);
    expect(statsOf(s, raise(s, 0, 5)).reload).toBe(u.reload);
    expect(statsOf(s, raise(s, 0, 6)).reload).toBeCloseTo(u.reload * 0.7, 10);
  });

  it('Farshot, Piercing Shots: its arrows are turned by no armour', () => {
    for (const level of [3, 4]) {
      const s = match(['farshot', 'oathblade']);
      const [x, y] = field(s);
      const e = move(raise(s, 0, level), x, y);
      // A ram shrugs off arrows, and it hits nobody.
      const ram = spawnUnit(s, 'ram', 1, x + 4, y);
      const full = ram.hp;
      expect(until(s, 200, () => ram.hp < full, [attack(0, [e.id], ram.id)])).toBeGreaterThan(0);
      expect(full - ram.hp, `level ${level}`).toBe(level >= 4 ? statsOf(s, e).atk : 1);
      expect(s.rt.errors).toBe(0);
    }
  });

  it('Wayseer: its bolt bursts where it lands, on enemies only, and no armour turns it; Wide Bolt bursts wider', () => {
    for (const level of [1, 4]) {
      const s = match(['wayseer', 'oathblade']);
      const [x, y] = field(s);
      const e = move(raise(s, 0, level), x, y);
      const atk = statsOf(s, e).atk;
      // Villagers do not hit back and do not run. One in the middle, one beside it, one a tile off, one well away.
      const target = spawnUnit(s, 'villager', 1, x + 4, y);
      const close = spawnUnit(s, 'villager', 1, x + 4, y + 0.6);
      const wide = spawnUnit(s, 'villager', 1, x + 4, y - 1);
      const away = spawnUnit(s, 'villager', 1, x + 4, y + 2.5);
      const friend = spawnUnit(s, 'villager', 0, x + 4.5, y - 0.4);
      const full = target.hp;
      expect(until(s, 300, () => target.hp < full, [attack(0, [e.id], target.id)])).toBeGreaterThan(0);
      // (The screens draw it as a bolt of light and not as a stone: where it lands, the event says whose it was.)
      expect(s.events.find((ev) => ev.t === 'impact')).toMatchObject({ type: 'wayseer', splash: level >= 4 ? 1.2 : UNITS.wayseer.splash });
      expect(full - target.hp).toBe(atk);
      expect(full - close.hp).toBe(atk);
      expect(full - wide.hp, `level ${level}`).toBe(level >= 4 ? atk : 0);
      expect(full - away.hp).toBe(0);
      expect(full - friend.hp).toBe(0);
      // A ram has 60 against arrows: the bolt takes no notice.
      applyCommand(s, 0, { t: 'stop', ids: [e.id] });
      const ram = spawnUnit(s, 'ram', 1, x - 4, y);
      const whole = ram.hp;
      expect(until(s, 300, () => ram.hp < whole, [attack(0, [e.id], ram.id)])).toBeGreaterThan(0);
      expect(whole - ram.hp).toBe(atk);
      expect(s.rt.errors).toBe(0);
    }
  });

  it('Wayseer, Mending Light and Renewal: allied units around it mend while they are out of a fight', () => {
    const s = match(['wayseer', 'wayseer', 'oathblade', 'bulwark'], { teams: [0, 0, 1, 1] });
    const [x, y] = field(s);
    const seer = move(raise(s, 0, 2), x, y);
    const second = move(hero(s, 1), x, y + 40 < s.map.h - 2 ? y + 40 : y - 40);
    // (Both hold their ground, so that neither goes for the enemy villager that stands in their light.)
    seer.stance = 2;
    second.stance = 2;
    const foe = spawnUnit(s, 'ram', 2, x, y + 11); // out of everybody's sight
    const mine = spawnUnit(s, 'knight', 0, x + 3, y);
    const ally = spawnUnit(s, 'knight', 1, x - 3, y);
    const outside = spawnUnit(s, 'knight', 0, x + 6.2, y);
    const fresh = spawnUnit(s, 'villager', 0, x, y + 3); // wounded a moment ago: still in a fight
    const theirs = spawnUnit(s, 'villager', 2, x, y - 5.9);
    for (const u of [mine, ally, outside]) u.hp = 50;
    theirs.hp = 10;
    // Up to the tick before the next whole second, then the wound, then one second of mending.
    while (s.tick % TICK_RATE !== TICK_RATE - 1) step(s, []);
    hurt(s, foe, fresh, 10);
    const hp = [mine, ally, outside, fresh, theirs].map((u) => u.hp);
    for (let i = 0; i < TICK_RATE; i++) step(s, []);
    expect(s.rt.auras.filter((a) => a.kind === AURA_MEND).length).toBe(1);
    expect(mine.hp - hp[0]).toBe(2);
    expect(ally.hp - hp[1]).toBe(2);
    expect(outside.hp - hp[2]).toBe(0);
    expect(fresh.hp - hp[3]).toBe(0);
    expect(theirs.hp - hp[4]).toBe(0);
    // Once its cry of "under attack" is old, the villager mends too.
    for (let i = 0; i < HERO_REST * TICK_RATE; i++) step(s, []);
    const calm = fresh.hp;
    for (let i = 0; i < TICK_RATE; i++) step(s, []);
    expect(fresh.hp - calm).toBe(2);
    // A second Mending Light over the same soldier adds nothing.
    move(raise(s, 1, 2), x + 1, y);
    const two = mine.hp;
    for (let i = 0; i < TICK_RATE; i++) step(s, []);
    expect(s.rt.auras.filter((a) => a.kind === AURA_MEND).length).toBe(2);
    expect(mine.hp - two).toBe(2);
    // Renewal: further and twice as much, in place of the first aura and not on top of it.
    raise(s, 0, 6);
    const [m, o] = [mine.hp, outside.hp];
    for (let i = 0; i < TICK_RATE; i++) step(s, []);
    expect(s.rt.auras.filter((a) => a.kind === AURA_MEND).length).toBe(2);
    expect(mine.hp - m).toBe(4);
    expect(outside.hp - o).toBe(4);
    // Nobody is mended past whole.
    mine.hp = maxHpOf(s, mine) - 1;
    for (let i = 0; i < TICK_RATE; i++) step(s, []);
    expect(mine.hp).toBe(maxHpOf(s, mine));
    expect(s.rt.errors).toBe(0);
  });
});

describe('a hero out of a fight', () => {
  it('mends by itself, a fixed share of its health a second', () => {
    const s = match();
    const [x, y] = field(s);
    const e = move(hero(s, 0), x, y);
    const max = maxHpOf(s, e);
    const foe = spawnUnit(s, 'ram', 1, x + 14, y);
    hurt(s, foe, e, 100);
    const hp = e.hp;
    const rest = HERO_REST * TICK_RATE;
    // While the cry of "under attack" is fresh: nothing.
    for (let i = 0; i < rest - 1; i++) step(s, []);
    expect(e.hp).toBe(hp);
    for (let i = 0; i < 3 * TICK_RATE; i++) step(s, []);
    const per = Math.max(1, Math.round(max * HERO_MEND));
    expect((e.hp - hp) % per).toBe(0);
    expect(e.hp - hp).toBeGreaterThanOrEqual(2 * per);
    expect(e.hp - hp).toBeLessThanOrEqual(3 * per);
    for (let i = 0; i < 80 * TICK_RATE; i++) step(s, []);
    expect(e.hp).toBe(max);
  });
});

describe('a hero that falls', () => {
  it('is gone for a time that grows with its level, and whoever felled it has the experience', () => {
    expect(heroWait(1)).toBe(HERO_WAIT);
    for (let l = 2; l <= FAR; l++) expect(heroWait(l)).toBe(HERO_WAIT + (l - 1) * HERO_WAIT_LEVEL);
    expect(HERO_WAIT).toBeGreaterThanOrEqual(120);
    const s = match();
    const [x, y] = field(s);
    const mine = move(raise(s, 0, 3), x, y);
    const theirs = move(hero(s, 1), x + 3, y);
    step(s, []);
    hurt(s, theirs, mine, 99999);
    expect(mine.dead).toBe(true);
    const h = state(s, 0);
    expect(h.id).toBe(0);
    expect(h.falls).toBe(1);
    expect(h.due).toBe(s.tick + heroWait(3) * TICK_RATE);
    expect([h.level, h.xp]).toEqual([3, heroXpAt(3)]);
    expect(heroOf(s, 0)).toBeUndefined();
    expect(heroEvents(s)).toContainEqual({ t: 'hero', what: 'fell', player: 0, level: 3, by: 1 });
    expect(state(s, 1).xp).toBe(HERO_XP_HERO + 3 * HERO_XP_HERO_LEVEL);
    expect(state(s, 1).level).toBe(2);
    // The population is what it was: a hero takes no room and leaves none.
    expect(s.players[0].pop).toBe(match(false).players[0].pop);
  });

  it('comes back beside its Great Hall when the time is up, whole, with the level and the experience it had', () => {
    const s = match();
    const [x, y] = field(s);
    const mine = move(raise(s, 0, 2), x, y);
    const foe = spawnUnit(s, 'ram', 1, x + 14, y);
    state(s).xp = heroXpAt(2) + 33;
    step(s, []);
    hurt(s, foe, mine, 99999);
    const due = state(s).due;
    expect(due).toBe(s.tick + heroWait(2) * TICK_RATE);
    while (s.tick < due - 1) step(s, []);
    expect(state(s).id).toBe(0);
    expect(heroEvents(s).length).toBe(0);
    step(s, []);
    expect(heroEvents(s)).toEqual([{ t: 'hero', what: 'back', player: 0, level: 2, by: -1 }]);
    const h = state(s);
    expect(h.id).toBeGreaterThan(0);
    expect([h.level, h.xp, h.due, h.falls]).toEqual([2, heroXpAt(2) + 33, 0, 1]);
    const e = hero(s, 0);
    expect(e.id).not.toBe(mine.id);
    expect(e.type).toBe('oathblade');
    expect(e.hp).toBe(maxHpOf(s, e));
    const hall = s.ents.find((b) => b.owner === 0 && b.type === 'hall')!;
    expect(Math.abs(e.x - hall.x)).toBeLessThan(5);
    expect(Math.abs(e.y - hall.y)).toBeLessThan(5);
    // It stands where it appeared: the hall's rally point is for villagers.
    expect(e.order).toBeNull();
    expect(s.rt.errors).toBe(0);
  });

  it('waits while its player has no finished Great Hall, and comes back at the oldest one', () => {
    const s = match();
    const [x, y] = field(s);
    const mine = move(hero(s, 0), x, y);
    const foe = spawnUnit(s, 'ram', 1, x + 14, y);
    const hall = s.ents.find((b) => b.owner === 0 && b.type === 'hall')!;
    // Another building keeps the player in the game.
    spawnBuilding(s, 'house', 0, Math.floor(x) - 6, Math.floor(y) - 6, true);
    step(s, []);
    hurt(s, foe, mine, 99999);
    hurt(s, foe, hall, 999999);
    expect(hall.dead).toBe(true);
    expect(s.players[0].defeated).toBe(false);
    const due = state(s).due;
    while (s.tick < due + 200) step(s, []);
    expect(state(s).id).toBe(0);
    // A foundation is no hall yet.
    const site = spawnBuilding(s, 'hall', 0, Math.floor(x) - 6, Math.floor(y) + 2, false);
    for (let i = 0; i < 40; i++) step(s, []);
    expect(state(s).id).toBe(0);
    const second = spawnBuilding(s, 'hall', 0, Math.floor(x) + 4, Math.floor(y) + 2, true);
    site.built = true;
    step(s, []);
    const e = hero(s, 0);
    // (The first hall to be founded is the older one, though it was finished second.)
    expect(Math.abs(e.x - site.x) + Math.abs(e.y - site.y)).toBeLessThan(Math.abs(e.x - second.x) + Math.abs(e.y - second.y));
    expect(state(s).due).toBe(0);
  });

  it('does not come back for a player who is out of the game', () => {
    const s = match(CLASSES, { teams: [0, 0, 1, 1] });
    const [x, y] = field(s);
    const mine = move(hero(s, 0), x, y);
    const foe = spawnUnit(s, 'ram', 2, x + 14, y);
    step(s, []);
    hurt(s, foe, mine, 99999);
    expect(state(s, 0).due).toBeGreaterThan(0);
    applyCommand(s, 0, { t: 'resign' });
    expect(s.players[0].defeated).toBe(true);
    expect([state(s, 0).id, state(s, 0).due]).toEqual([0, 0]);
    // And the hero of a player who resigns with it alive is gone like everything else of theirs.
    const other = hero(s, 1);
    applyCommand(s, 1, { t: 'resign' });
    step(s, []);
    expect(other.dead).toBe(true);
    expect([state(s, 1).id, state(s, 1).due]).toEqual([0, 0]);
    for (let i = 0; i < (HERO_WAIT + 10) * TICK_RATE; i++) step(s, []);
    expect(s.ents.filter((e) => (e.owner === 0 || e.owner === 1) && e.k === K_UNIT).length).toBe(0);
    expect(s.rt.errors).toBe(0);
  });
});

describe('snapshots and the state hash', () => {
  it('carry the heroes: a match restored from a snapshot goes on exactly as the one it was taken from', () => {
    const s = match(['oathblade', 'wayseer', 'bulwark', 'farshot'], { teams: [0, 0, 1, 1], wilds: true, camps: true });
    const [x, y] = field(s);
    // Something of everything: auras, a fight, a hero that has fallen and one that is wounded.
    move(raise(s, 0, 4), x, y);
    move(raise(s, 1, 6), x + 2, y + 1);
    move(raise(s, 2, 2), x + 5, y);
    const fallen = move(hero(s, 3), x + 6, y + 1);
    for (let i = 0; i < 6; i++) spawnUnit(s, 'militia', i % 2, x + 1 + (i % 3) * 0.7, y - 1 - Math.floor(i / 3) * 0.7);
    for (let i = 0; i < 6; i++) spawnUnit(s, 'militia', 2 + (i % 2), x + 4 + (i % 3) * 0.7, y - 1 - Math.floor(i / 3) * 0.7);
    step(s, []);
    hurt(s, hero(s, 0), fallen, 99999);
    for (let i = 0; i < 60; i++) step(s, []);
    const copy = deserializeState(serializeState(s));
    expect(hashState(copy)).toBe(hashState(s));
    expect(copy.rt.heroic).toBe(true);
    expect(copy.players.map((p) => p.hero)).toEqual(s.players.map((p) => p.hero));
    expect(statsOf(copy, heroOf(copy, 1)!)).toEqual(statsOf(s, heroOf(s, 1)!));
    for (let i = 0; i < 400; i++) {
      step(s, []);
      step(copy, []);
      if (i % 50 === 0) expect(hashState(copy), `tick ${s.tick}`).toBe(hashState(s));
    }
    expect(hashState(copy)).toBe(hashState(s));
    expect(s.rt.errors + copy.rt.errors).toBe(0);
  });

  it('tell a level, a little experience and a fall apart', () => {
    const base = () => match();
    const a = base();
    const b = base();
    expect(hashState(a)).toBe(hashState(b));
    state(b).xp = 1;
    expect(hashState(a)).not.toBe(hashState(b));
    const c = base();
    state(c).level = 2;
    expect(hashState(a)).not.toBe(hashState(c));
    const d = base();
    state(d).due = 5;
    expect(hashState(a)).not.toBe(hashState(d));
    const e = base();
    state(e).cls = 'bulwark';
    expect(hashState(a)).not.toBe(hashState(e));
  });

  it('read a snapshot from before there were heroes as a match without them', () => {
    const s = match(false);
    const raw = JSON.parse(serializeState(s));
    delete raw.config.heroes;
    for (const p of raw.players) delete p.hero;
    const old = deserializeState(JSON.stringify(raw));
    expect(old.config.heroes).toBe(false);
    for (const p of old.players) expect(p.hero).toBeNull();
    expect(old.rt.heroic).toBe(false);
    expect(hashState(old)).toBe(hashState(s));
    for (let i = 0; i < 100; i++) { step(old, []); step(s, []); }
    expect(hashState(old)).toBe(hashState(s));
  });
});
