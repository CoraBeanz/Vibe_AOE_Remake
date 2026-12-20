// The volley of a building that shoots (BuildingDef.volley; updateDefense() in src/sim/buildings.ts), and
// the keep of Keepfall, which is the building that has one: how many arrows leave and when, whom each goes
// for, that rams are shot at last, that a building without a volley shoots as it always did, and what a
// volley is for, which is a keep that nobody stands under.

import { describe, expect, it } from 'vitest';
import { kiteRanged, LEVELS } from '../src/sim/ai';
import { killEntity } from '../src/sim/combat';
import {
  applyCommand, BUILDINGS, Command, createGame, defaultConfig, deserializeState, enterShelter, Entity, GameState, hashState, K_BUILDING, K_UNIT,
  serializeState, spawnUnit, STANCE_HOLD, statsOf, step, TICK_RATE, UNITS, VOLLEY_GAP,
} from '../src/sim';

/** A match of two idle people: Keepfall unless `mode` says otherwise. */
function game(mode = 'keepfall'): GameState {
  const cfg = defaultConfig();
  cfg.seed = 77;
  cfg.mapType = 'steppe';
  cfg.mode = mode;
  cfg.wilds = false;
  cfg.players = [0, 1].map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: 0 }));
  return createGame(cfg);
}

const building = (s: GameState, pid: number, type: string): Entity => s.ents.filter((e) => e.k === K_BUILDING && e.type === type && e.owner === pid && !e.dead)[0];
const alive = (s: GameState, ids: number[]): number => ids.filter((id) => { const e = s.rt.byId.get(id); return e !== undefined && !e.dead; }).length;

interface Arrow { tick: number; target: number }

/**
 * Step `ticks` ticks and return every arrow that building `b` shot in them, in the order they left.
 * `still` holds the building's muster back (a keep cannot be told to stop: its work on a soldier is thrown
 * away every tick instead), so that the arrows are all that the building does.
 */
function watch(s: GameState, b: Entity, ticks: number, still = true, cmds: { p: number; c: Command }[] = []): Arrow[] {
  const seen = new Set<object>(s.projs);
  const out: Arrow[] = [];
  for (let i = 0; i < ticks; i++) {
    if (still) b.q.length = 0;
    step(s, i === 0 ? cmds : []);
    for (const p of s.projs) {
      if (seen.has(p)) continue;
      seen.add(p);
      if (p.srcId === b.id) out.push({ tick: s.tick, target: p.targetId });
    }
  }
  return out;
}

/**
 * A keep of player 1 that stands alone, with nobody of its own about, and `types`, the units of player 0,
 * in a row to the west of it: the first `first` tiles from its middle, each of the others `apart` further
 * off. They hold their position, so the order of their distances stays what it is. (A fort has four keeps
 * and a tower on each corner; the other three keeps, the towers and the walls are taken off the map here,
 * so that the arrows are this keep's and nobody else musters.)
 */
function siege(types: string[], first = 5, apart = 0.6): { s: GameState; keep: Entity; ids: number[] } {
  const s = game();
  const keep = building(s, 1, 'keep');
  for (const e of s.ents.filter((b) => b.k === K_BUILDING && b.owner === 1 && b.id !== keep.id)) killEntity(s, e, 0);
  keep.q.length = 0;
  step(s, []);
  applyCommand(s, 1, { t: 'delete', ids: s.ents.filter((e) => e.k === K_UNIT && e.owner === 1).map((e) => e.id) });
  const ids = types.map((t, i) => spawnUnit(s, t, 0, keep.x - first - i * apart, keep.y).id);
  applyCommand(s, 0, { t: 'stance', ids, s: STANCE_HOLD });
  return { s, keep, ids };
}

const VOLLEY = BUILDINGS.keep.volley ?? 1;
const RELOAD = Math.round(BUILDINGS.keep.reload! * TICK_RATE);

describe('a volley: how a building with one shoots', () => {
  it('the keep has one, and it fits inside its reload', () => {
    expect(VOLLEY).toBeGreaterThan(1);
    expect((VOLLEY - 1) * VOLLEY_GAP).toBeLessThan(RELOAD);
  });

  it('every reload it shoots its arrows one after another, each at another enemy, the nearest first', () => {
    const types: string[] = [];
    for (let i = 0; i < VOLLEY + 2; i++) types.push('militia');
    const { s, keep, ids } = siege(types);
    const arrows = watch(s, keep, RELOAD + 6);
    const t0 = arrows[0].tick;
    const one = arrows.filter((a) => a.tick < t0 + RELOAD);
    expect(one.length).toBe(VOLLEY);
    expect(one.map((a) => a.tick - t0)).toEqual(one.map((_, k) => k * VOLLEY_GAP));
    // The nearest soldiers have one arrow each, in the order of their distance; the two furthest have none.
    expect(one.map((a) => a.target)).toEqual(ids.slice(0, VOLLEY));
    // And the next volley begins one reload after the first.
    const next = arrows.filter((a) => a.tick >= t0 + RELOAD);
    expect(next.length).toBeGreaterThan(0);
    expect(next[0].tick).toBe(t0 + RELOAD);
    expect(s.rt.errors).toBe(0);
  });

  it('with fewer enemies than arrows it goes round them again', () => {
    const { s, keep, ids } = siege(['knight', 'knight']);
    const arrows = watch(s, keep, RELOAD);
    const t0 = arrows[0].tick;
    const one = arrows.filter((a) => a.tick < t0 + RELOAD);
    expect(one.length).toBe(VOLLEY);
    expect(one.map((a) => a.target)).toEqual(one.map((_, k) => ids[k % 2]));
  });

  it('what its arrows cannot hurt is shot at last: a ram only when no soldier is in reach', () => {
    // A ram at the wall and one soldier far behind it: every arrow is the soldier's.
    {
      const { s, keep, ids } = siege(['ram', 'knight'], 4, 3);
      expect(statsOf(s, s.rt.byId.get(ids[0])!).armorP).toBeGreaterThan(statsOf(s, keep).atk);
      const arrows = watch(s, keep, RELOAD * 2);
      expect(arrows.length).toBeGreaterThanOrEqual(VOLLEY);
      for (const a of arrows) expect(a.target).toBe(ids[1]);
    }
    // Rams alone: they are shot at, for the little it does.
    {
      const { s, keep, ids } = siege(['ram', 'ram'], 4, 1.5);
      const arrows = watch(s, keep, RELOAD);
      const t0 = arrows[0].tick;
      const one = arrows.filter((a) => a.tick < t0 + RELOAD);
      expect(one.length).toBe(VOLLEY);
      expect(one.map((a) => a.target)).toEqual(one.map((_, k) => ids[k % 2]));
    }
  });

  it('an arrow that finds nobody is not shot, and nobody in reach means no arrows at all', () => {
    const { s, keep, ids } = siege(['militia']);
    // (Up to the first arrow of the first volley and no further, however few arrows a volley has.)
    let first: Arrow[] = [];
    for (let i = 0; i < RELOAD * 2 && first.length === 0; i++) first = watch(s, keep, 1);
    expect(first.length).toBe(1);
    // The one soldier is gone in the middle of the volley: the arrows that were still due stay in the quiver.
    const rest = watch(s, keep, RELOAD * 3, true, [{ p: 0, c: { t: 'delete', ids } }]);
    expect(first.length + rest.length).toBeLessThan(VOLLEY);
    expect(rest.filter((a) => a.tick > s.tick - RELOAD * 2).length).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('a snapshot taken in the middle of a volley goes on bit for bit', () => {
    const types: string[] = [];
    for (let i = 0; i < 8; i++) types.push(i % 2 ? 'militia' : 'knight');
    const { s, keep } = siege(types);
    watch(s, keep, 9, false);
    expect(keep.cd).toBeGreaterThan(0); // the first arrow has left and the volley is on its way
    const copy = deserializeState(serializeState(s));
    for (let i = 0; i < 200; i++) { step(s, []); step(copy, []); }
    expect(hashState(copy)).toBe(hashState(s));
  });

  it('units sheltering in a building with a volley shoot after it, at what the building is shooting at', () => {
    // No building has both a volley and room for units (the keep has the one, the Great Hall the other), so
    // the keep is given room for this one scene.
    const INSIDE = 3;
    BUILDINGS.keep.shelter = INSIDE;
    try {
      const types: string[] = [];
      for (let i = 0; i < VOLLEY + 2; i++) types.push('knight');
      const { s, keep, ids } = siege(types);
      for (let i = 0; i < INSIDE; i++) enterShelter(s, spawnUnit(s, 'militia', 1, keep.x + 3 + i, keep.y), keep);
      expect((VOLLEY - 1 + INSIDE) * VOLLEY_GAP).toBeLessThan(RELOAD);
      const arrows = watch(s, keep, RELOAD + 6);
      const t0 = arrows[0].tick;
      const one = arrows.filter((a) => a.tick < t0 + RELOAD);
      // The volley's own arrows first, each at another enemy, and then one for each unit inside, all at
      // the enemy the building holds as its target, which is the nearest one.
      expect(one.length).toBe(VOLLEY + INSIDE);
      expect(one.map((a) => a.tick - t0)).toEqual(one.map((_, k) => k * VOLLEY_GAP));
      expect(one.slice(0, VOLLEY).map((a) => a.target)).toEqual(ids.slice(0, VOLLEY));
      expect(one.slice(VOLLEY).map((a) => a.target)).toEqual([ids[0], ids[0], ids[0]]);
      expect(keep.gar.length).toBe(INSIDE);
      expect(s.rt.errors).toBe(0);
    } finally {
      delete BUILDINGS.keep.shelter;
    }
  });

  it('a building without a volley shoots one arrow a reload, as it always did', () => {
    for (const k in BUILDINGS) if (k !== 'keep') expect(BUILDINGS[k].volley, k).toBeUndefined();
    const s = game('standard');
    const hall = building(s, 1, 'hall');
    const reload = Math.round(BUILDINGS.hall.reload! * TICK_RATE);
    const ids = [0, 1, 2].map((i) => spawnUnit(s, 'knight', 0, hall.x - 5 - i, hall.y).id);
    applyCommand(s, 0, { t: 'stance', ids, s: STANCE_HOLD });
    const arrows = watch(s, hall, reload * 3, false);
    expect(arrows.length).toBe(3);
    expect(arrows[1].tick - arrows[0].tick).toBe(reload);
    expect(arrows[2].tick - arrows[1].tick).toBe(reload);
    for (const a of arrows) expect(a.target).toBe(ids[0]);
  });
});

describe('the keep: what its volley is for', () => {
  it('a dozen swords of the first age that stand in the yard of a fort are dead in half a minute, by its keeps\' arrows alone', () => {
    // The whole fort this time, as it stands at the start of a match: four keeps round the yard, each with
    // its volley. Nobody of the owner's is about, and no keep musters while the scene lasts.
    const s = game();
    const keeps = s.ents.filter((e) => e.k === K_BUILDING && e.type === 'keep' && e.owner === 1);
    expect(keeps.length).toBe(4);
    applyCommand(s, 1, { t: 'delete', ids: s.ents.filter((e) => e.k === K_UNIT && e.owner === 1).map((e) => e.id) });
    const mx = (keeps[0].x + keeps[1].x + keeps[2].x + keeps[3].x) / 4;
    const my = (keeps[0].y + keeps[1].y + keeps[2].y + keeps[3].y) / 4;
    const ids: number[] = [];
    for (let i = 0; i < 12; i++) ids.push(spawnUnit(s, 'militia', 0, mx - 1.5 + (i % 4), my - 1 + Math.floor(i / 4)).id);
    applyCommand(s, 0, { t: 'stance', ids, s: STANCE_HOLD });
    const from = new Set<number>();
    const seen = new Set<object>(s.projs);
    for (let i = 0; i < 30 * TICK_RATE; i++) {
      for (const k of keeps) k.q.length = 0;
      step(s, []);
      for (const p of s.projs) if (!seen.has(p)) { seen.add(p); from.add(p.srcId); }
    }
    expect(alive(s, ids)).toBe(0);
    // Every arrow was a keep's (the towers on the corners do not reach the yard), and every keep shot.
    expect([...from].sort((a, b) => a - b)).toEqual(keeps.map((k) => k.id).sort((a, b) => a - b));
    for (const k of keeps) expect(k.hp).toBe(statsOf(s, k).hp);
    expect(s.rt.errors).toBe(0);
  });

  it('one arrow of it is the arrow the keep always had: what is new is how many', () => {
    // (Its strength is the volley. An arrow that did more would go through the armour that the ages bring,
    // and the soldiers of the last age would fall as fast as those of the first.)
    const { s, keep, ids } = siege(['knight']);
    const u = s.rt.byId.get(ids[0])!;
    const hp = u.hp;
    watch(s, keep, RELOAD + 30);
    const each = statsOf(s, keep).atk - statsOf(s, u).armorP;
    expect((hp - u.hp) % each).toBe(0);
    expect(hp - u.hp).toBeGreaterThanOrEqual(each * VOLLEY);
  });

  it('rams still walk through it: six of them bring a keep down, and its arrows cost them next to nothing', () => {
    const { s, keep, ids } = siege(['ram', 'ram', 'ram', 'ram', 'ram', 'ram'], 3.4, 0);
    // (In a row along the wall, not behind each other.)
    ids.forEach((id, i) => { const r = s.rt.byId.get(id)!; r.x = keep.x - 3.4; r.y = keep.y - 2.5 + i; });
    applyCommand(s, 0, { t: 'attack', ids, id: keep.id });
    const ram = UNITS.ram;
    const blow = ram.atk + (ram.bonus.building ?? 0) - BUILDINGS.keep.armor[0];
    const need = Math.ceil(BUILDINGS.keep.hp / blow / 6) * ram.reload + 15;
    for (let i = 0; i < need * TICK_RATE && !keep.dead; i++) { keep.q.length = 0; step(s, []); }
    expect(keep.dead).toBe(true);
    expect(alive(s, ids)).toBe(6);
    expect(s.rt.errors).toBe(0);
  });
});

describe('the keep: a Brutal bot under its own volley', () => {
  /**
   * Four archers of player 1, `from` tiles west of their keep, with the hit and run of a Brutal bot, and six
   * lancers of player 0 that come for them from further west. Returns how many steps back the archers set
   * out on in twenty seconds.
   */
  const steps = (from: number, mode = 'keepfall'): number => {
    const s = game(mode);
    const home = building(s, 1, mode === 'keepfall' ? 'keep' : 'hall');
    applyCommand(s, 1, { t: 'delete', ids: s.ents.filter((e) => e.k === K_UNIT && e.owner === 1).map((e) => e.id) });
    const archers = [0, 1, 2, 3].map((i) => spawnUnit(s, 'archer', 1, home.x - from, home.y - 1.5 + i).id);
    const riders = [0, 1, 2, 3, 4, 5].map((i) => spawnUnit(s, 'knight', 0, home.x - from - 6, home.y - 2.5 + i).id);
    applyCommand(s, 0, { t: 'move', ids: riders, x: home.x - from, y: home.y, am: true });
    let kite: number[] = [];
    let n = 0;
    for (let i = 0; i < 20 * TICK_RATE; i++) {
      if (mode === 'keepfall') home.q.length = 0;
      step(s, []);
      if (i % LEVELS[4]!.micro === 0) {
        const next = kiteRanged(s, 1, kite, LEVELS[4]!.handful);
        for (const id of next) if (kite.indexOf(id) < 0) n++;
        kite = next;
      }
    }
    expect(alive(s, archers) + alive(s, riders)).toBeGreaterThan(0);
    expect(s.rt.errors).toBe(0);
    return n;
  };
  const reach = BUILDINGS.keep.range! + BUILDINGS.keep.size / 2;

  it('its shooters step back from a blade in the field, as they did', () => {
    expect(steps(reach + 9)).toBeGreaterThan(0);
  });

  it('and stand and shoot within the reach of their keep, where the volley does the work', () => {
    expect(steps(4.5)).toBe(0);
    expect(steps(reach - 2)).toBe(0);
  });

  it('in the standard game nothing has a volley, and a shooter beside its hall steps back as it did', () => {
    expect(steps(4.5, 'standard')).toBeGreaterThan(0);
  });
});
