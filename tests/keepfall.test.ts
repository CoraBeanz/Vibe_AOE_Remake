// Keepfall, the mode without an economy (src/sim/keepfall.ts, src/sim/fort.ts): a fort of four keeps at every
// start, keeps that muster their faction's soldier by themselves, ages from a player's own kills, villagers
// from razed buildings, and a player who is out with their last keep. These are the rules; a match of idle
// human players is enough to see all of them. The bots of the mode are in keepfall_bots.test.ts.

import { describe, expect, it } from 'vitest';
import {
  BUILDINGS, canPlace, Command, createGame, defaultConfig, deserializeState, ensureRegions, Entity, FACTION_KEYS, factionCounts, GameState, hashState,
  isKeepfall, isRaze, K_BUILDING, K_UNIT, KEEPFALL_AGE, KEEPFALL_BARRED, KEEPFALL_BOWS, KEEPFALL_BUILDS, KEEPFALL_FACTIONS, KEEPFALL_MUSTER,
  KEEPFALL_RAZE, KEEPFALL_TOWERS, KEEPFALL_VILLAGERS, keepfallBuilds, keepfallProgress, keepsOf, MAP_TYPES, MODE_KEYS, MODES, musterFor, musterHave,
  musterOf, musterOfFaction, normalizeConfig, popRoom, serializeState, SimEvent, spawnBuilding, spawnUnit, step, TECHS, TICK_RATE, UNITS, viewTeam,
  WON_BY_CONQUEST,
} from '../src/sim';
import { applyDamage, killEntity } from '../src/sim/combat';
import { FORT_GATE, FORT_POSTERN, FORT_R, fortPlan } from '../src/sim/fort';
import { parseClientMsg, validateCommand } from '../src/net/protocol';

const MINUTE = 60 * TICK_RATE;

/** A match of idle human players, one per entry of `teams`, each of the faction given (Valemark unless said). */
function game(teams: number[] = [0, 1], mode = 'keepfall', factions: string[] = [], mapType = 'steppe', seed = 77): GameState {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = mapType;
  cfg.mode = mode;
  cfg.players = teams.map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: factions[i] ?? 'valemark', ai: 0 }));
  return createGame(cfg);
}

const own = (s: GameState, pid: number, type: string): Entity[] => s.ents.filter((e) => e.k === K_BUILDING && e.type === type && e.owner === pid && !e.dead);
const units = (s: GameState, pid: number, type?: string): Entity[] => s.ents.filter((e) => e.k === K_UNIT && e.owner === pid && !e.dead && (!type || e.type === type));
const plan = (s: GameState, pid: number) => fortPlan(Math.floor(s.map.starts[pid].x), Math.floor(s.map.starts[pid].y), s.map.w, s.map.h);

/** Step `ticks` ticks, giving `cmds` to player `pid` on the first; returns every event of those ticks. */
function run(s: GameState, ticks: number, pid = 0, cmds: Command[] = []): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    step(s, i === 0 ? cmds.map((c) => ({ p: pid, c })) : []);
    for (const ev of s.events) events.push(ev);
  }
  return events;
}

/** Player `by` brings building `b` down: one of their soldiers is the one that did it. Returns the events of it. */
function raze(s: GameState, by: number, b: Entity): SimEvent[] {
  const u = units(s, by)[0] ?? spawnUnit(s, 'militia', by, s.map.starts[by].x, s.map.starts[by].y);
  s.events.length = 0;
  killEntity(s, b, u.id);
  return s.events.slice();
}

/** A free place for a building of `type` inside the fort of `pid`. */
function siteIn(s: GameState, pid: number, type: string): { tx: number; ty: number } {
  const st = s.map.starts[pid];
  for (let d = 0; d < FORT_R; d++) {
    for (let ty = Math.floor(st.y) - d; ty <= Math.floor(st.y) + d; ty++) {
      for (let tx = Math.floor(st.x) - d; tx <= Math.floor(st.x) + d; tx++) if (canPlace(s, type, tx, ty)) return { tx, ty };
    }
  }
  throw new Error(`no place for a ${type}`);
}

describe('keepfall: the mode setting', () => {
  it('standard is the default and an unknown mode becomes standard', () => {
    expect(MODE_KEYS[0]).toBe('standard');
    expect(MODES.keepfall.name).toBe('Keepfall');
    expect(defaultConfig().mode).toBe('standard');
    expect(normalizeConfig({ ...defaultConfig(), mode: 'nonsense' }).mode).toBe('standard');
    expect(normalizeConfig({ ...defaultConfig(), mode: 'keepfall' }).mode).toBe('keepfall');
    expect(normalizeConfig({ ...defaultConfig(), mode: 7 } as never).mode).toBe('standard');
  });

  it('a snapshot from before modes existed loads as a standard match', () => {
    const s = game([0, 1], 'standard');
    run(s, 20);
    const raw = JSON.parse(serializeState(s));
    delete raw.config.mode;
    const t = deserializeState(JSON.stringify(raw));
    expect(t.config.mode).toBe('standard');
    expect(isKeepfall(t)).toBe(false);
  });

  it('the wire accepts the room setting, and no longer knows the two commands the mode used to have', () => {
    expect(parseClientMsg(JSON.stringify({ t: 'cfg', k: 'mode', v: 'keepfall' }))).toEqual({ t: 'cfg', k: 'mode', v: 'keepfall' });
    expect(parseClientMsg(JSON.stringify({ t: 'cfg', k: 'mode', v: 'nonsense' }))).toBeNull();
    expect(parseClientMsg(JSON.stringify({ t: 'cfg', k: 'mode', v: 3 }))).toBeNull();
    // A keep musters its faction's soldier and nobody raises a keep: neither is a choice any more.
    expect(validateCommand({ t: 'muster', ids: [5, 9], unit: 'archer' })).toBeNull();
    expect(validateCommand({ t: 'raise', tx: 10, ty: 12 })).toBeNull();
  });

  it('a standard match has none of it', () => {
    const s = game([0, 1], 'standard');
    expect(isKeepfall(s)).toBe(false);
    expect(s.kfRazes).toEqual([]);
    expect(own(s, 0, 'keep')).toHaveLength(0);
    expect(own(s, 0, 'wall')).toHaveLength(0);
    // And a soldier there is what the roster says: nothing of Keepfall's numbers.
    expect(s.rt.stats[0].types.archer.bonus.infantry).toBe(UNITS.archer.bonus.infantry);
    expect(s.rt.stats[0].types.spearman.bonus.building).toBeUndefined();
    expect(popRoom(s, s.players[0])).toBeLessThan(s.config.popCap);
  });
});

describe('keepfall: the fort', () => {
  it('everyone starts in a fort of four keeps, four towers and a ring of wall with two gateways, in the Banner Age, with nothing else', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      for (const teams of [[0, 1], [0, 0, 1, 1], [0, 0, 0, 0, 1, 1, 1, 1]]) {
        const s = game(teams, 'keepfall', [], mapType, 11);
        const tag = `${mapType}, ${teams.length} players`;
        for (const p of s.players) {
          const f = plan(s, p.id);
          expect(own(s, p.id, 'keep').map((b) => `${b.tx},${b.ty}`).sort(), tag).toEqual(f.keeps.map((t) => `${t.tx},${t.ty}`).sort());
          expect(own(s, p.id, 'tower').map((b) => `${b.tx},${b.ty}`).sort(), tag).toEqual(f.towers.map((t) => `${t.tx},${t.ty}`).sort());
          expect(own(s, p.id, 'gate').map((b) => `${b.tx},${b.ty}`).sort(), tag).toEqual(f.gates.map((t) => `${t.tx},${t.ty}`).sort());
          expect(own(s, p.id, 'wall').map((b) => `${b.tx},${b.ty}`).sort(), tag).toEqual(f.walls.map((t) => `${t.tx},${t.ty}`).sort());
          expect(f.keeps.length, tag).toBe(4);
          expect(f.gates.length, tag).toBe(FORT_GATE + FORT_POSTERN);
          // Everything stands finished, on the map, and is all the player has.
          const mine = s.ents.filter((e) => e.owner === p.id);
          expect(mine.length, tag).toBe(4 + 4 + f.gates.length + f.walls.length);
          for (const e of mine) {
            expect(e.built, tag).toBe(true);
            expect(e.tx >= 0 && e.ty >= 0 && e.tx < s.map.w && e.ty < s.map.h, tag).toBe(true);
          }
          expect(p.res, tag).toEqual([0, 0, 0, 0]);
          expect(p.age, tag).toBe(KEEPFALL_AGE);
          expect(s.kfRazes[p.id], tag).toBe(0);
        }
        // Nothing to hold and nothing of the wilds: no Waystone, no beast, no camp.
        expect(s.ents.filter((e) => e.owner < 0), tag).toEqual([]);
        expect(s.rt.errors, tag).toBe(0);
      }
    }
  });

  it('the walls shut an enemy out and let the owner\'s team through the gateways', () => {
    for (const mapType of Object.keys(MAP_TYPES)) {
      const s = game([0, 0, 1, 1], 'keepfall', [], mapType, 23);
      const { w } = s.map;
      const tile = (x: number, y: number) => Math.floor(y) * w + Math.floor(x);
      for (const p of s.players) {
        const f = plan(s, p.id);
        const inside = tile(f.x, f.y);
        const outside = tile(f.rallyX, f.rallyY);
        // With every gate shut (the grid of somebody with no gate), the yard is a place of its own ...
        const shut = ensureRegions(s);
        expect(shut[inside], mapType).toBeGreaterThan(0);
        expect(shut[inside], mapType).not.toBe(shut[outside]);
        // ... for the owner's team it is one ground with the field before the gateway ...
        const mine = ensureRegions(s, viewTeam(s, p.id));
        expect(mine[inside], mapType).toBe(mine[outside]);
        // ... and for the enemy it is not.
        const foe = s.players.find((q) => q.team !== p.team)!;
        const theirs = ensureRegions(s, viewTeam(s, foe.id));
        expect(theirs[inside], mapType).not.toBe(theirs[outside]);
      }
      // And from the field before one gateway every other can be walked to.
      const open = ensureRegions(s);
      const first = plan(s, 0);
      for (const p of s.players) {
        const f = plan(s, p.id);
        expect(open[tile(f.rallyX, f.rallyY)], mapType).toBe(open[tile(first.rallyX, first.rallyY)]);
      }
    }
  });

  it('a fort is the same fort turned by half a circle for the player across the map', () => {
    const key = (ts: { tx: number; ty: number }[]) => ts.map((t) => `${t.tx},${t.ty}`).sort();
    for (const [sx, sy] of [[20, 48], [48, 20], [30, 30], [70, 31], [48, 76]]) {
      const w = 96;
      const a = fortPlan(sx, sy, w, w);
      const b = fortPlan(w - sx, w - sy, w, w);
      const turn = (ts: { tx: number; ty: number }[], size: number) => ts.map((t) => ({ tx: w - t.tx - size, ty: w - t.ty - size }));
      expect(key(turn(a.walls, 1))).toEqual(key(b.walls));
      expect(key(turn(a.gates, 1))).toEqual(key(b.gates));
      expect(key(turn(a.towers, 1))).toEqual(key(b.towers));
      expect(key(turn(a.keeps, BUILDINGS.keep.size))).toEqual(key(b.keeps));
      // Turned and not mirrored: the keeps come in the same order for both, and so do the gates.
      expect(turn(a.keeps, BUILDINGS.keep.size)).toEqual(b.keeps);
      expect(turn(a.gates, 1)).toEqual(b.gates);
      expect(a.rallyX + b.rallyX).toBe(w);
      expect(a.rallyY + b.rallyY).toBe(w);
      // The gateway faces the middle of the map.
      expect((w / 2 - sx) * a.fx + (w / 2 - sy) * a.fy).toBeGreaterThan(0);
    }
  });

  it('a map set smaller than the automatic size is raised to it, so that the forts have room', () => {
    const cfg = defaultConfig();
    cfg.mode = 'keepfall';
    cfg.players = [0, 0, 0, 0, 1, 1, 1, 1].map((team, i) => ({ name: `P${i}`, team, color: i, faction: 'valemark', ai: 0 }));
    const auto = createGame({ ...cfg, mapSize: 0 });
    const small = createGame({ ...cfg, mapSize: 64 });
    expect(small.map.w).toBe(auto.map.w);
    for (const p of small.players) expect(own(small, p.id, 'keep')).toHaveLength(4);
  });
});

describe('keepfall: the muster', () => {
  it('a faction\'s keeps muster its own soldier, each in the faction\'s time, a quarter of it apart', () => {
    for (const f of FACTION_KEYS) {
      const m = musterOfFaction(f);
      expect(KEEPFALL_MUSTER[f], f).toBe(m);
      const s = game([0, 1], 'keepfall', [f, 'valemark']);
      expect(musterFor(s, 0).unit, f).toBe(m.unit);
      for (const k of own(s, 0, 'keep')) expect(musterOf(k), f).toBe(m.unit);
      const every = Math.ceil(m.every * TICK_RATE);
      // The first soldier after a quarter of the time ...
      run(s, Math.ceil(every / 4) + 2);
      expect(units(s, 0).map((u) => u.type), f).toEqual([m.unit]);
      // ... and all four keeps have sent one when the whole of it has passed.
      run(s, every - Math.ceil(every / 4));
      expect(units(s, 0).map((u) => u.type), f).toEqual([m.unit, m.unit, m.unit, m.unit]);
      // They are free and need no house: only the match's cap on people is their room.
      expect(s.players[0].res, f).toEqual([0, 0, 0, 0]);
      expect(popRoom(s, s.players[0]), f).toBe(s.config.popCap);
      expect(s.rt.errors, f).toBe(0);
    }
  });

  it('the keeps wait when the player has all the soldiers they keep up, and muster again when one falls', () => {
    const s = game();
    const m = musterFor(s, 0);
    const st = s.map.starts[0];
    for (let i = 0; i < m.cap; i++) spawnUnit(s, m.unit, 0, st.x, st.y);
    run(s, Math.ceil(m.every * TICK_RATE) * 2);
    expect(units(s, 0, m.unit).length).toBe(m.cap);
    expect(musterHave(s, 0)).toBe(m.cap);
    expect(own(s, 0, 'keep').every((k) => k.stall)).toBe(true);
    expect(keepfallProgress(s, 0)).toMatchObject({ have: m.cap, cap: m.cap });
    // Three fall: three come, and not a fourth.
    for (const u of units(s, 0, m.unit).slice(0, 3)) killEntity(s, u, 0);
    run(s, Math.ceil(m.every * TICK_RATE) * 2);
    expect(units(s, 0, m.unit).length).toBe(m.cap);
    // Soldiers of another kind do not count against what the keeps keep up.
    expect(m.unit).not.toBe('archer');
    for (let i = 0; i < 10; i++) spawnUnit(s, 'archer', 0, st.x, st.y);
    for (const u of units(s, 0, m.unit).slice(0, 2)) killEntity(s, u, 0);
    run(s, Math.ceil(m.every * TICK_RATE) * 2);
    expect(units(s, 0, m.unit).length).toBe(m.cap);
    expect(s.rt.errors).toBe(0);
  });

  it('nothing has a price, every soldier is of use against a building, and an archer has less of an edge on infantry', () => {
    const s = game();
    const t = s.rt.stats[0].types;
    for (const k in t) expect(t[k].cost, k).toEqual([0, 0, 0, 0]);
    for (const k of ['militia', 'spearman', 'archer', 'skirmisher', 'scout', 'knight']) {
      expect(t[k].bonus.building, k).toBe((UNITS[k].bonus.building ?? 0) + KEEPFALL_RAZE);
    }
    // An engine and a villager are what they were.
    expect(t.ram.bonus.building).toBe(UNITS.ram.bonus.building);
    expect(t.villager.bonus.building).toBe(UNITS.villager.bonus.building);
    expect(t.archer.bonus.infantry).toBe(Math.max(0, UNITS.archer.bonus.infantry - KEEPFALL_BOWS));
  });

  it('a keep stays proof against soldiers with every upgrade and falls to rams, while a gate opens to a blade', () => {
    const s = game();
    s.players[0].score.kills = 100000;
    run(s, 3);
    expect(s.players[0].age).toBe(KEEPFALL_AGE + 2);
    const keep = own(s, 1, 'keep')[0];
    const gate = own(s, 1, 'gate')[0];
    const t = s.rt.stats[0].types;
    const hit = (k: string, b: Entity): number => {
      const before = b.hp;
      applyDamage(s, 0, 0, t[k], UNITS[k].atkType, 0, b);
      return before - b.hp;
    };
    for (const k of ['militia', 'spearman', 'archer', 'skirmisher', 'scout', 'knight']) expect(hit(k, keep), k).toBe(1);
    expect(hit('ram', keep)).toBeGreaterThan(80);
    expect(hit('militia', gate)).toBeGreaterThan(KEEPFALL_RAZE);
    // Without what the mode adds, the same blade would do less to the gate by exactly that much.
    const plain = t.militia.atk + (UNITS.militia.bonus.building ?? 0) - s.rt.stats[1].types.gate.armorM;
    expect(hit('militia', gate)).toBe(Math.max(1, plain) + KEEPFALL_RAZE);
  });
});

describe('keepfall: factions', () => {
  it('no faction\'s bonuses count: whatever the faction, a soldier has the same numbers', () => {
    expect(KEEPFALL_FACTIONS).toBe(false);
    expect(factionCounts('keepfall')).toBe(false);
    expect(factionCounts('standard')).toBe(true);
    const s = game([0, 0, 1, 1], 'keepfall', FACTION_KEYS);
    for (const p of s.players) expect(s.rt.stats[p.id].types, p.faction).toEqual(s.rt.stats[0].types);
    // What a faction decides is the soldier of its keeps, and no two factions have the same.
    expect(new Set(FACTION_KEYS.map((f) => musterOfFaction(f).unit)).size).toBe(FACTION_KEYS.length);
    for (const f of FACTION_KEYS) {
      const u = UNITS[musterOfFaction(f).unit];
      expect(u.age, f).toBeLessThanOrEqual(KEEPFALL_AGE);
      expect(!u.hero && !u.wild && !u.onlyBuildings && !u.canBuild, f).toBe(true);
    }
  });
});

describe('keepfall: ages', () => {
  it('everyone starts in the Banner Age with what it brings, and nobody is told', () => {
    const s = game();
    const events = run(s, 2);
    expect(events.filter((e) => e.t === 'age')).toEqual([]);
    for (const p of s.players) {
      for (const key in TECHS) {
        const t = TECHS[key];
        // (Spies are bought for what the enemy has left, and no age brings them: tests/spies.test.ts.)
        const due = t.perVillager ? false : t.toAge !== undefined ? t.toAge <= KEEPFALL_AGE : (t.age ?? 0) <= KEEPFALL_AGE;
        expect(!!p.techs[key], key).toBe(due);
      }
    }
  });

  it('a player\'s own kills bring their next ages, and nobody follows them there', () => {
    const s = game([0, 1], 'keepfall', ['valemark', 'solari']);
    const [a, b] = musterFor(s, 0).kills;
    s.players[0].score.kills = a - 1;
    expect(run(s, 2).filter((e) => e.t === 'age')).toEqual([]);
    expect(keepfallProgress(s, 0)).toMatchObject({ kills: a - 1, need: a });
    s.players[0].score.kills = a;
    expect(run(s, 2).filter((e) => e.t === 'age')).toEqual([{ t: 'age', owner: 0, age: KEEPFALL_AGE + 1 }]);
    expect(s.players[0].age).toBe(KEEPFALL_AGE + 1);
    expect(s.players[0].techs.age3).toBe(true);
    expect(keepfallProgress(s, 0).need).toBe(b);
    // The other player has killed nobody: no clock and no leader brings them an age.
    run(s, 20 * MINUTE);
    expect(s.players[1].age).toBe(KEEPFALL_AGE);
    s.players[0].score.kills = b;
    run(s, 2);
    expect(s.players[0].age).toBe(KEEPFALL_AGE + 2);
    expect(keepfallProgress(s, 0).need).toBe(0);
    s.players[0].score.kills = b * 5;
    run(s, 2);
    expect(s.players[0].age).toBe(KEEPFALL_AGE + 2);
    // The other player's faction counts its own kills.
    const [c] = musterFor(s, 1).kills;
    s.players[1].score.kills = c;
    run(s, 2);
    expect(s.players[1].age).toBe(KEEPFALL_AGE + 1);
    expect(s.rt.errors).toBe(0);
  });
});

describe('keepfall: razes and villagers', () => {
  it('a gate, a tower, a yard or a keep is a raze, a piece of wall is not, and from the faction\'s number on a raze brings villagers', () => {
    const s = game();
    const need = musterFor(s, 0).razes;
    expect(need).toBe(2);
    expect(isRaze(own(s, 1, 'wall')[0])).toBe(false);
    for (const type of ['gate', 'tower', 'keep']) expect(isRaze(own(s, 1, type)[0]), type).toBe(true);
    expect(raze(s, 0, own(s, 1, 'wall')[0]).filter((e) => e.t === 'raze')).toEqual([]);
    expect(s.kfRazes[0]).toBe(0);
    expect(raze(s, 0, own(s, 1, 'gate')[0]).filter((e) => e.t === 'raze')).toEqual([{ t: 'raze', player: 0, type: 'gate', razes: 1, need, villagers: 0 }]);
    expect(units(s, 0, 'villager')).toHaveLength(0);
    expect(keepfallProgress(s, 0)).toMatchObject({ razes: 1, razesNeed: need });
    expect(raze(s, 0, own(s, 1, 'tower')[0]).filter((e) => e.t === 'raze')).toEqual([{ t: 'raze', player: 0, type: 'tower', razes: 2, need, villagers: KEEPFALL_VILLAGERS }]);
    // They stand in the yard of the player's own fort.
    const st = s.map.starts[0];
    const vils = units(s, 0, 'villager');
    expect(vils).toHaveLength(KEEPFALL_VILLAGERS);
    for (const v of vils) expect(Math.max(Math.abs(v.x - st.x), Math.abs(v.y - st.y))).toBeLessThan(FORT_R - 1);
    // And every raze after that brings as many again: a yard that the enemy's villagers built counts too.
    const yard = spawnBuilding(s, 'barracks', 1, siteIn(s, 1, 'barracks').tx, siteIn(s, 1, 'barracks').ty, true);
    expect(raze(s, 0, yard).filter((e) => e.t === 'raze')).toMatchObject([{ razes: 3, villagers: KEEPFALL_VILLAGERS }]);
    expect(units(s, 0, 'villager')).toHaveLength(2 * KEEPFALL_VILLAGERS);
    expect(s.players[0].score.razed).toBeGreaterThanOrEqual(3);
    expect(s.rt.errors).toBe(0);
  });

  it('what is not finished, an ally\'s building and one\'s own are no raze', () => {
    const s = game([0, 0, 1, 1]);
    const site = siteIn(s, 2, 'barracks');
    expect(raze(s, 0, spawnBuilding(s, 'barracks', 2, site.tx, site.ty, false)).filter((e) => e.t === 'raze')).toEqual([]);
    expect(raze(s, 0, own(s, 1, 'gate')[0]).filter((e) => e.t === 'raze')).toEqual([]);
    expect(raze(s, 0, own(s, 0, 'tower')[0]).filter((e) => e.t === 'raze')).toEqual([]);
    expect(s.kfRazes).toEqual([0, 0, 0, 0]);
  });

  it('a faction that needs one raze has its villagers with the first', () => {
    const s = game([0, 1], 'keepfall', ['solari', 'valemark']);
    expect(musterFor(s, 0).razes).toBe(1);
    expect(raze(s, 0, own(s, 1, 'gate')[0]).filter((e) => e.t === 'raze')).toMatchObject([{ razes: 1, need: 1, villagers: KEEPFALL_VILLAGERS }]);
  });
});

describe('keepfall: what a player may do', () => {
  /** A match in which player 0 has a villager in the yard of their fort. */
  const withVillager = (): { s: GameState; v: Entity } => {
    const s = game();
    const v = spawnUnit(s, 'villager', 0, s.map.starts[0].x, s.map.starts[0].y);
    return { s, v };
  };

  it('villagers lay out the mode\'s buildings, for nothing, and no others', () => {
    const { s, v } = withVillager();
    for (const type of ['house', 'farm', 'hall', 'market', 'keep', 'forge']) {
      if (!BUILDINGS[type]) continue;
      expect(keepfallBuilds(s, 0, type), type).toBe(false);
      const before = s.ents.length;
      const at = siteIn(s, 0, 'barracks');
      run(s, 1, 0, [{ t: 'build', ids: [v.id], type, tx: at.tx, ty: at.ty }]);
      expect(s.ents.length, type).toBe(before);
    }
    for (const type of KEEPFALL_BUILDS) expect(BUILDINGS[type], type).toBeDefined();
    const at = siteIn(s, 0, 'barracks');
    run(s, 1, 0, [{ t: 'build', ids: [v.id], type: 'barracks', tx: at.tx, ty: at.ty }]);
    expect(own(s, 0, 'barracks')).toHaveLength(1);
    expect(s.players[0].res).toEqual([0, 0, 0, 0]);
    expect(s.rt.errors).toBe(0);
  });

  it('a player has no more Watchtowers than the mode allows, the four of the fort among them', () => {
    const { s, v } = withVillager();
    expect(keepfallBuilds(s, 0, 'tower')).toBe(true);
    while (own(s, 0, 'tower').length < KEEPFALL_TOWERS) {
      const at = siteIn(s, 0, 'tower');
      spawnBuilding(s, 'tower', 0, at.tx, at.ty, true);
    }
    expect(keepfallBuilds(s, 0, 'tower')).toBe(false);
    const at = siteIn(s, 0, 'tower');
    run(s, 1, 0, [{ t: 'build', ids: [v.id], type: 'tower', tx: at.tx, ty: at.ty }]);
    expect(own(s, 0, 'tower')).toHaveLength(KEEPFALL_TOWERS);
    // (The other player's towers are their own affair.)
    expect(keepfallBuilds(s, 1, 'tower')).toBe(true);
  });

  it('a yard trains its soldiers for nothing, and nobody trains what the mode bars', () => {
    const s = game();
    s.players[0].score.kills = musterFor(s, 0).kills[1];
    run(s, 4);
    expect(s.players[0].age).toBe(KEEPFALL_AGE + 2);
    const a = siteIn(s, 0, 'siegeyard');
    const yard = spawnBuilding(s, 'siegeyard', 0, a.tx, a.ty, true);
    const b = siteIn(s, 0, 'barracks');
    const barracks = spawnBuilding(s, 'barracks', 0, b.tx, b.ty, true);
    expect(KEEPFALL_BARRED).toContain('catapult');
    expect(BUILDINGS.siegeyard.trains).toContain('catapult');
    run(s, 1, 0, [
      { t: 'train', ids: [yard.id], unit: 'catapult' },
      { t: 'train', ids: [barracks.id], unit: 'spearman' },
    ]);
    expect(yard.q).toEqual([]);
    expect(barracks.q.map((it) => it.u)).toEqual(['spearman']);
    run(s, 1, 0, [{ t: 'train', ids: [yard.id], unit: 'ram' }]);
    expect(yard.q.map((it) => it.u)).toEqual(['ram']);
    expect(s.players[0].res).toEqual([0, 0, 0, 0]);
    expect(s.rt.errors).toBe(0);
  });

  it('nobody takes their own keeps, gates or towers down; a piece of wall or a yard they may', () => {
    const s = game();
    const b = siteIn(s, 0, 'barracks');
    const barracks = spawnBuilding(s, 'barracks', 0, b.tx, b.ty, true);
    const stay = [own(s, 0, 'keep')[0], own(s, 0, 'gate')[0], own(s, 0, 'tower')[0]];
    const go = [own(s, 0, 'wall')[0], barracks];
    for (const e of stay.concat(go)) run(s, 2, 0, [{ t: 'delete', ids: [e.id] }]);
    for (const e of stay) expect(e.dead, e.type).toBe(false);
    for (const e of go) expect(e.dead, e.type).toBe(true);
    expect(own(s, 0, 'keep')).toHaveLength(4);
    expect(s.players[0].defeated).toBe(false);
  });
});

describe('keepfall: how a player is out', () => {
  it('a player with no keep left is out with everything they had, whatever else stands', () => {
    const s = game([0, 0, 1, 1]);
    const b = siteIn(s, 2, 'barracks');
    spawnBuilding(s, 'barracks', 2, b.tx, b.ty, true);
    for (let i = 0; i < 20; i++) spawnUnit(s, 'knight', 2, s.map.starts[2].x, s.map.starts[2].y);
    const ks = keepsOf(s, 2);
    expect(ks).toHaveLength(4);
    for (const k of ks.slice(0, 3)) raze(s, 0, k);
    run(s, 5);
    expect(s.players[2].defeated).toBe(false);
    const events = raze(s, 0, ks[3]).concat(run(s, 5));
    expect(s.players[2].defeated).toBe(true);
    expect(events.some((e) => e.t === 'defeat' && e.player === 2)).toBe(true);
    expect(s.ents.filter((e) => e.owner === 2 && !e.dead)).toEqual([]);
    // Their ally plays on, and the match goes to the last team with a keep.
    expect(s.winner).toBe(-1);
    const last = keepsOf(s, 3);
    for (const k of last.slice(0, 3)) raze(s, 1, k);
    // (The last one falls to a ram in the course of a tick, as in a match: that is when a winner is looked for.)
    last[3].hp = 1;
    const ram = spawnUnit(s, 'ram', 1, last[3].x + BUILDINGS.keep.size / 2 + 0.8, last[3].y);
    run(s, 1, 1, [{ t: 'attack', ids: [ram.id], id: last[3].id }]);
    for (let i = 0; i < 400 && s.winner === -1; i++) run(s, 1);
    expect(s.players[3].defeated).toBe(true);
    expect(s.winner).toBe(0);
    expect(s.wonBy).toBe(WON_BY_CONQUEST);
    expect(s.rt.errors).toBe(0);
  });
});

describe('keepfall: snapshots and the hash', () => {
  it('a match goes on from a snapshot bit for bit, and the razes are in both', () => {
    const s = game([0, 1], 'keepfall', ['thornwood', 'stormriders']);
    run(s, 2 * MINUTE);
    raze(s, 0, own(s, 1, 'gate')[0]);
    raze(s, 0, own(s, 1, 'tower')[0]);
    run(s, 20);
    const t = deserializeState(serializeState(s));
    expect(t.kfRazes).toEqual(s.kfRazes);
    expect(hashState(t)).toBe(hashState(s));
    run(s, 2 * MINUTE);
    run(t, 2 * MINUTE);
    expect(hashState(t)).toBe(hashState(s));
    const h = hashState(s);
    s.kfRazes[1]++;
    expect(hashState(s)).not.toBe(h);
    expect(s.rt.errors + t.rt.errors).toBe(0);
  });
});
