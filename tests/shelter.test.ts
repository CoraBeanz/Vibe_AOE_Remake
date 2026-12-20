// Shelter: villagers and soldiers on foot inside a Great Hall (src/sim/shelter.ts). A unit that is inside is
// off the map, so nothing can harm it; each one inside adds an arrow to the hall's volley; and it comes out
// again, with what it left waiting for it, on the player's word or when the hall falls.
//
// The scenarios run on a patch of open ground cleared in a real game, far from every base.

import { describe, expect, it } from 'vitest';
import {
  applyCommand, BUILDINGS, canShelter, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, heroOf,
  foeVillagers, K_BUILDING, K_UNIT, PlayerCommand, rebuildBlock, RT_TREE, serializeState, shelteredIds, shelterRoom,
  spawnBuilding, spawnUnit, statsOf, step, TECHS, techPrice, TICK_RATE, UNITS, WOOD,
} from '../src/sim';
import { killEntity } from '../src/sim/combat';

const SECOND = TICK_RATE;
const PATCH = 17;
const ROOM = BUILDINGS.hall.shelter ?? 0;
const RELOAD = Math.round((BUILDINGS.hall.reload ?? 2) * TICK_RATE);

const cmd = (p: number, c: unknown): PlayerCommand => ({ p, c }) as unknown as PlayerCommand;
const far = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));

/**
 * A game of two people (enemies; `allies` puts a third on player 0's team) with a 34x34 patch of open ground
 * far from every base; (ax, ay) is the tile in its middle.
 */
function patch(opts: { allies?: boolean; heroes?: boolean } = {}): { s: GameState; ax: number; ay: number } {
  const cfg = defaultConfig();
  const teams = opts.allies ? [0, 1, 0] : [0, 1];
  cfg.players = teams.map((team, i) => ({ name: `P${i}`, team, color: i, faction: 'solari', ai: 0 }));
  cfg.mapSize = 144;
  cfg.heroes = opts.heroes === true;
  const s = createGame(cfg);
  const { w, h } = s.map;
  const reach = PATCH + 4;
  let best = -1;
  let bestN = 1e9;
  for (let cy = reach; cy < h - reach; cy += 2) {
    for (let cx = reach; cx < w - reach; cx += 2) {
      let cnt = 0;
      for (const e of s.ents) if (Math.abs(e.x - cx) < reach && Math.abs(e.y - cy) < reach) cnt += e.owner >= 0 ? 1000 : 1;
      if (cnt < bestN) { bestN = cnt; best = cy * w + cx; }
    }
  }
  if (bestN >= 1000) throw new Error('no room for a patch on this map');
  const ax = best % w;
  const ay = Math.floor(best / w);
  s.ents = s.ents.filter((e) => {
    const out = Math.abs(e.x - ax) >= reach || Math.abs(e.y - ay) >= reach;
    if (!out) s.rt.byId.delete(e.id);
    return out;
  });
  for (let y = ay - PATCH; y < ay + PATCH; y++) {
    for (let x = ax - PATCH; x < ax + PATCH; x++) {
      const i = y * w + x;
      s.map.resT[i] = 0;
      s.map.resA[i] = 0;
      s.map.terrain[i] = 0;
    }
  }
  rebuildBlock(s);
  return { s, ax, ay };
}

/** A finished Great Hall of player `pid` whose middle is the middle of the patch. */
function hallAt(s: GameState, pid: number, ax: number, ay: number): Entity {
  return spawnBuilding(s, 'hall', pid, ax - 2, ay - 2, true);
}

/** `n` units of `type` in a row three tiles below the hall. */
function row(s: GameState, type: string, pid: number, hall: Entity, n: number): Entity[] {
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) out.push(spawnUnit(s, type, pid, hall.x - (n - 1) * 0.35 + i * 0.7, hall.y + 5));
  return out;
}

function run(s: GameState, ticks: number, cmds: PlayerCommand[] = []): void {
  step(s, cmds);
  for (let i = 1; i < ticks; i++) step(s, []);
}

/** Play until every one of `units` is inside `hall`, a quarter of a minute at most. */
function goIn(s: GameState, pid: number, hall: Entity, units: Entity[]): void {
  step(s, [cmd(pid, { t: 'garrison', ids: units.map((u) => u.id), id: hall.id })]);
  for (let t = 0; t < 15 * SECOND && hall.gar.length < units.length; t++) step(s, []);
}

const onMap = (s: GameState, u: Entity): boolean => s.ents.indexOf(u) >= 0 && s.rt.byId.get(u.id) === u && !u.dead;

/** The hall's arrows that leave in `ticks` ticks. */
function arrows(s: GameState, ticks: number): number {
  let n = 0;
  for (let t = 0; t < ticks; t++) {
    step(s, []);
    for (const ev of s.events) if (ev.t === 'fire' && ev.type === 'hall') n++;
  }
  return n;
}

describe('shelter: who goes in', () => {
  it('a villager sent to a Great Hall walks up, goes in and is off the map', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const [v] = row(s, 'villager', 0, hall, 1);
    const p = s.players[0];
    const pop = p.pop;
    const deaths: number[] = [];
    step(s, [cmd(0, { t: 'garrison', ids: [v.id], id: hall.id })]);
    expect(v.order).toEqual({ t: 'garrison', id: hall.id });
    for (let t = 0; t < 15 * SECOND && hall.gar.length === 0; t++) {
      step(s, []);
      for (const ev of s.events) if (ev.t === 'death') deaths.push(ev.id);
    }
    expect(hall.gar).toEqual([v]);
    expect(s.ents.indexOf(v)).toBe(-1);
    expect(s.rt.byId.get(v.id)).toBeUndefined();
    expect(shelteredIds(s, 0)).toEqual([v.id]);
    // It is not dead and nobody was told that it is: it keeps its room in the population.
    expect(deaths).toEqual([]);
    expect(p.pop).toBe(pop);
    expect(p.score.lost).toBe(0);
    expect(s.rt.errors).toBe(0);
  });

  it('what it carries is home when it goes in: the hall is a drop site', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const [v] = row(s, 'villager', 0, hall, 1);
    v.carry = 7;
    v.carryT = WOOD;
    const wood = s.players[0].res[WOOD];
    goIn(s, 0, hall, [v]);
    expect(hall.gar.length).toBe(1);
    expect(v.carry).toBe(0);
    expect(s.players[0].res[WOOD]).toBe(wood + 7);
  });

  it('soldiers on foot go in; riders, engines and heroes stay outside', () => {
    expect(Object.keys(UNITS).filter((k) => canShelter(UNITS[k])).sort()).toEqual(['archer', 'militia', 'skirmisher', 'spearman', 'villager']);
    const { s, ax, ay } = patch({ heroes: true });
    const hall = hallAt(s, 0, ax, ay);
    const foot = ['militia', 'spearman', 'archer', 'skirmisher'].map((k) => spawnUnit(s, k, 0, hall.x, hall.y + 4));
    const rest = ['scout', 'knight', 'ram', 'catapult'].map((k) => spawnUnit(s, k, 0, hall.x + 3, hall.y + 5));
    const hero = heroOf(s, 0)!;
    expect(hero).toBeTruthy();
    hero.x = hall.x - 3;
    hero.y = hall.y + 5;
    step(s, [cmd(0, { t: 'garrison', ids: [...foot, ...rest, hero].map((u) => u.id), id: hall.id })]);
    for (const u of rest) expect(u.order).toBeNull();
    expect(hero.order).toBeNull();
    run(s, 12 * SECOND);
    expect(hall.gar.map((u) => u.type).sort()).toEqual(['archer', 'militia', 'skirmisher', 'spearman']);
    for (const u of rest) expect(onMap(s, u)).toBe(true);
    expect(onMap(s, hero)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it("only the player's own finished buildings that give shelter take anybody in", () => {
    const { s, ax, ay } = patch({ allies: true });
    const hall = hallAt(s, 0, ax, ay);
    const allied = spawnBuilding(s, 'hall', 2, ax + 6, ay - 2, true);
    const enemy = spawnBuilding(s, 'hall', 1, ax - 10, ay - 2, true);
    const rising = spawnBuilding(s, 'hall', 0, ax - 2, ay + 8, false);
    const house = spawnBuilding(s, 'house', 0, ax + 6, ay + 6, true);
    expect(shelterRoom(hall)).toBe(ROOM);
    expect(shelterRoom(rising)).toBe(0);
    expect(shelterRoom(house)).toBe(0);
    const [v] = row(s, 'villager', 0, hall, 1);
    for (const b of [allied, enemy, rising, house]) {
      step(s, [cmd(0, { t: 'garrison', ids: [v.id], id: b.id })]);
      expect(v.order).toBeNull();
    }
    // Somebody else's villager is not sent into ours either.
    const theirs = spawnUnit(s, 'villager', 1, hall.x, hall.y + 4);
    step(s, [cmd(0, { t: 'garrison', ids: [theirs.id], id: hall.id }), cmd(1, { t: 'garrison', ids: [theirs.id], id: hall.id })]);
    expect(theirs.order).toBeNull();
    expect(s.rt.errors).toBe(0);
  });

  it(`a hall holds ${ROOM}: whoever comes after that stays outside, and a full hall says so`, () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const vils = row(s, 'villager', 0, hall, ROOM + 3);
    step(s, [cmd(0, { t: 'garrison', ids: vils.map((u) => u.id), id: hall.id })]);
    run(s, 20 * SECOND);
    expect(hall.gar.length).toBe(ROOM);
    const outside = vils.filter((u) => onMap(s, u));
    expect(outside.length).toBe(3);
    for (const u of outside) expect(u.order).toBeNull();
    // Sent at a hall that is full already, nobody sets out, and the player is told.
    step(s, [cmd(0, { t: 'garrison', ids: outside.map((u) => u.id), id: hall.id })]);
    expect(s.events.filter((e) => e.t === 'note')).toEqual([{ t: 'note', player: 0, msg: 'The Great Hall is full' }]);
    for (const u of outside) expect(u.order).toBeNull();
    expect(s.rt.errors).toBe(0);
  });

  it('with Shift the order waits its turn behind what the unit is doing', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const [m] = row(s, 'militia', 0, hall, 1);
    step(s, [cmd(0, { t: 'move', ids: [m.id], x: hall.x + 6, y: hall.y + 6 })]);
    step(s, [cmd(0, { t: 'garrison', ids: [m.id], id: hall.id, q: true })]);
    expect(m.order && m.order.t).toBe('move');
    expect(m.queue).toEqual([{ t: 'garrison', id: hall.id }]);
    let reached = false;
    for (let t = 0; t < 20 * SECOND && hall.gar.length === 0; t++) {
      step(s, []);
      if (far(m.x, m.y, hall.x + 6, hall.y + 6) < 0.6) reached = true;
    }
    expect(reached).toBe(true);
    expect(hall.gar).toEqual([m]);
  });
});

describe('shelter: nothing can harm whoever is inside', () => {
  it('soldiers that were on a villager lose it at the door, and it keeps its health for as long as it stays in', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const [v] = row(s, 'villager', 0, hall, 1);
    const foes = [0, 1, 2].map((i) => spawnUnit(s, 'militia', 1, hall.x - 1 + i, hall.y + 9));
    step(s, [cmd(1, { t: 'attack', ids: foes.map((f) => f.id), id: v.id }), cmd(0, { t: 'garrison', ids: [v.id], id: hall.id })]);
    for (let t = 0; t < 10 * SECOND && hall.gar.length === 0; t++) step(s, []);
    expect(hall.gar).toEqual([v]);
    const hp = v.hp;
    const hallHp = hall.hp;
    run(s, 30 * SECOND);
    // The attack order on it is over (they have turned on the hall, which they can hit), and it is unhurt.
    for (const f of foes) if (!f.dead) expect(f.order && f.order.t === 'attack' && f.order.id === v.id).toBeFalsy();
    expect(v.hp).toBe(hp);
    expect(hall.gar).toEqual([v]);
    expect(hall.hp).toBeLessThan(hallHp);
    expect(s.rt.errors).toBe(0);
  });

  it('an arrow that was in the air for it when it went in finds nobody', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const v = spawnUnit(s, 'villager', 0, hall.x, hall.y + 2.6);
    const archer = spawnUnit(s, 'archer', 1, hall.x, hall.y + 2.6 + 3.5);
    step(s, [cmd(1, { t: 'attack', ids: [archer.id], id: v.id })]);
    // The arrow leaves, and the villager is through the door before it lands.
    for (let t = 0; t < 5 * SECOND && s.projs.every((p) => p.targetId !== v.id); t++) step(s, []);
    expect(s.projs.some((p) => p.targetId === v.id)).toBe(true);
    const hp = v.hp;
    step(s, [cmd(0, { t: 'garrison', ids: [v.id], id: hall.id })]);
    step(s, []);
    expect(hall.gar).toEqual([v]);
    run(s, 3 * SECOND);
    expect(v.hp).toBe(hp);
    expect(s.rt.errors).toBe(0);
  });
});

describe('shelter: every unit inside adds an arrow to the volley', () => {
  /** A hall with `n` villagers inside and a ram of the enemy's in range: something that stands a lot of arrows. */
  function besieged(n: number): { s: GameState; hall: Entity; ram: Entity } {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    if (n > 0) goIn(s, 0, hall, row(s, 'villager', 0, hall, n));
    expect(hall.gar.length).toBe(n);
    const ram = spawnUnit(s, 'ram', 1, hall.x + 5, hall.y);
    ram.hp = 100000;
    return { s, hall, ram };
  }

  it('one arrow a volley from an empty hall, and one more for each unit inside', () => {
    for (const n of [0, 1, 4, ROOM]) {
      const { s } = besieged(n);
      // The first look for a target and the first arrow, then five whole volleys.
      let first = 0;
      for (let t = 0; t < 10 && first === 0; t++) first = arrows(s, 1);
      expect(first).toBe(1);
      const got = arrows(s, RELOAD * 5 - 1);
      expect(got).toBe(n + 5 * (n + 1) - (n + 1));
      expect(s.rt.errors).toBe(0);
    }
  });

  it('they are the arrows of the hall: a full hall does its damage as many times over', () => {
    const hurt: number[] = [];
    for (const n of [0, ROOM]) {
      const { s, ram } = besieged(n);
      run(s, 60 * SECOND);
      hurt.push(100000 - ram.hp);
    }
    expect(hurt[0]).toBeGreaterThan(0);
    expect(hurt[1] / hurt[0]).toBeGreaterThan(ROOM + 1 - 1.5);
    expect(hurt[1] / hurt[0]).toBeLessThan(ROOM + 1 + 1.5);
  });

  it('when what the hall shoots at is down, the rest of the volley goes for the next enemy in range', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    goIn(s, 0, hall, row(s, 'villager', 0, hall, ROOM));
    const weak = spawnUnit(s, 'villager', 1, hall.x + 4, hall.y);
    const next = spawnUnit(s, 'villager', 1, hall.x - 6, hall.y);
    weak.hp = 3;
    const hp = next.hp;
    run(s, RELOAD + 10 + 3 * SECOND);
    expect(weak.dead).toBe(true);
    expect(next.dead || next.hp < hp).toBe(true);
  });

  it('raiders that stand under a full hall are shot down, and the same raiders outlast an empty one', () => {
    const left: number[] = [];
    for (const n of [0, ROOM]) {
      const { s, ax, ay } = patch();
      const hall = hallAt(s, 0, ax, ay);
      if (n > 0) goIn(s, 0, hall, row(s, 'villager', 0, hall, n));
      const foes = [0, 1, 2, 3, 4, 5].map((i) => spawnUnit(s, 'militia', 1, hall.x - 2 + i * 0.8, hall.y + 4));
      step(s, [cmd(1, { t: 'attack', ids: foes.map((f) => f.id), id: hall.id })]);
      run(s, 40 * SECOND);
      left.push(foes.filter((f) => !f.dead).length);
      expect(hall.dead).toBe(false);
    }
    expect(left[0]).toBeGreaterThanOrEqual(4);
    expect(left[1]).toBe(0);
  });
});

describe('shelter: out again', () => {
  it('everybody comes out on a tile of their own beside the hall, the same units as went in', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const units = [...row(s, 'villager', 0, hall, 9), ...row(s, 'militia', 0, hall, 6)];
    for (let i = 0; i < units.length; i++) units[i].hp -= i;
    const hp = units.map((u) => u.hp);
    const pop = s.players[0].pop;
    goIn(s, 0, hall, units);
    expect(hall.gar.length).toBe(ROOM);
    step(s, [cmd(0, { t: 'eject', ids: [hall.id] })]);
    expect(hall.gar).toEqual([]);
    expect(shelteredIds(s, 0)).toEqual([]);
    const tiles = new Set<number>();
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      expect(onMap(s, u)).toBe(true);
      expect(u.hp).toBe(hp[i]);
      expect(u.order).toBeNull();
      // On free ground, right beside the footprint.
      expect(s.rt.block[Math.floor(u.y) * s.map.w + Math.floor(u.x)]).toBe(0);
      expect(Math.max(Math.abs(u.x - hall.x), Math.abs(u.y - hall.y))).toBeLessThan(hall.size / 2 + 1);
      tiles.add(Math.floor(u.y) * s.map.w + Math.floor(u.x));
    }
    expect(tiles.size).toBe(units.length);
    expect(s.ents.filter((e) => units.indexOf(e) >= 0).length).toBe(units.length);
    expect(s.players[0].pop).toBe(pop);
    run(s, 5 * SECOND);
    expect(s.rt.errors).toBe(0);
  });

  it('a villager called in from its work goes back to it: to its trees, to its field', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const w = s.map.w;
    const tree = (ay + 6) * w + ax - 6;
    s.map.resT[tree] = RT_TREE;
    s.map.resA[tree] = 300;
    rebuildBlock(s);
    const farm = spawnBuilding(s, 'farm', 0, ax + 4, ay + 4, true);
    const chopper = spawnUnit(s, 'villager', 0, ax - 5, ay + 5);
    const farmer = spawnUnit(s, 'villager', 0, farm.x, farm.y);
    const idler = spawnUnit(s, 'villager', 0, hall.x, hall.y + 5);
    step(s, [cmd(0, { t: 'gather', ids: [chopper.id], tile: tree }), cmd(0, { t: 'farm', ids: [farmer.id], id: farm.id })]);
    run(s, 8 * SECOND);
    expect(chopper.order && chopper.order.t).toBe('gather');
    expect(farmer.order && farmer.order.t).toBe('farm');
    goIn(s, 0, hall, [chopper, farmer, idler]);
    expect(hall.gar.length).toBe(3);
    // What each left waits behind the order that brought it in.
    expect(chopper.queue.map((o) => o.t)).toEqual(['gather']);
    expect(farmer.queue.map((o) => o.t)).toEqual(['farm']);
    expect(idler.queue).toEqual([]);
    step(s, [cmd(0, { t: 'eject', ids: [hall.id] })]);
    step(s, []);
    expect(chopper.order).toMatchObject({ t: 'gather', res: WOOD });
    expect(farmer.order).toEqual({ t: 'farm', id: farm.id });
    expect(idler.order).toBeNull();
    const wood = s.players[0].score.gathered[WOOD];
    const food = s.players[0].score.gathered[0];
    run(s, 60 * SECOND);
    expect(s.players[0].score.gathered[WOOD]).toBeGreaterThan(wood);
    expect(s.players[0].score.gathered[0]).toBeGreaterThan(food);
    expect(s.rt.errors).toBe(0);
  });

  it("a person's villager that had been walked off its work goes back to it all the same, and a bot's waits for its bot", () => {
    for (const ai of [0, 3]) {
      const { s, ax, ay } = patch();
      const hall = hallAt(s, 0, ax, ay);
      const w = s.map.w;
      const tree = (ay + 6) * w + ax - 6;
      s.map.resT[tree] = RT_TREE;
      s.map.resA[tree] = 300;
      rebuildBlock(s);
      const v = spawnUnit(s, 'villager', 0, ax - 5, ay + 5);
      step(s, [cmd(0, { t: 'gather', ids: [v.id], tile: tree })]);
      run(s, 6 * SECOND);
      // Walked to the hall's door by hand: when the bell rings it is on no work, so none waits in its queue.
      step(s, [cmd(0, { t: 'move', ids: [v.id], x: hall.x, y: hall.y + 4 })]);
      run(s, 8 * SECOND);
      goIn(s, 0, hall, [v]);
      expect(hall.gar).toEqual([v]);
      expect(v.queue).toEqual([]);
      // (The seat is a bot's only from here on, so that the bot does not send the villager out itself.)
      s.players[0].ai = ai;
      applyCommand(s, 0, { t: 'eject', ids: [hall.id] });
      if (ai === 0) expect(v.order).toMatchObject({ t: 'gather', res: WOOD });
      else expect(v.order).toBeNull();
      expect(s.rt.errors).toBe(0);
    }
  });

  it('a villager that finds the hall full when it gets there goes straight back to its work', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const w = s.map.w;
    const tree = (ay + 7) * w + ax;
    s.map.resT[tree] = RT_TREE;
    s.map.resA[tree] = 300;
    rebuildBlock(s);
    const late = spawnUnit(s, 'villager', 0, ax + 0.5, ay + 6);
    step(s, [cmd(0, { t: 'gather', ids: [late.id], tile: tree })]);
    run(s, 4 * SECOND);
    const first = row(s, 'militia', 0, hall, ROOM);
    for (const m of first) { m.x = hall.x + (m.id % 4) - 1.5; m.y = hall.y + 2.6; }
    step(s, [cmd(0, { t: 'garrison', ids: [...first, late].map((u) => u.id), id: hall.id })]);
    run(s, 15 * SECOND);
    expect(hall.gar.length).toBe(ROOM);
    expect(onMap(s, late)).toBe(true);
    expect(late.order).toMatchObject({ t: 'gather', res: WOOD });
  });

  it('a villager with nothing to go back to does what a new one does: the rally point decides', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const w = s.map.w;
    const tree = (ay - 7) * w + ax + 1;
    s.map.resT[tree] = RT_TREE;
    s.map.resA[tree] = 300;
    rebuildBlock(s);
    const [v, m] = [spawnUnit(s, 'villager', 0, hall.x, hall.y + 4), spawnUnit(s, 'militia', 0, hall.x + 1, hall.y + 4)];
    goIn(s, 0, hall, [v, m]);
    step(s, [cmd(0, { t: 'rally', ids: [hall.id], x: ax + 1.5, y: ay - 6.5, tile: tree })]);
    step(s, [cmd(0, { t: 'eject', ids: [hall.id] })]);
    expect(v.order).toEqual({ t: 'gather', tile: tree, res: WOOD });
    // It steps out on the side of the rally point, not where it went in.
    expect(v.y).toBeLessThan(hall.y);
    // A soldier just stands beside the hall, where it went in.
    expect(m.order).toBeNull();
    expect(m.y).toBeGreaterThan(hall.y);
  });

  it('one unit can be sent out by itself', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const units = row(s, 'villager', 0, hall, 4);
    goIn(s, 0, hall, units);
    step(s, [cmd(0, { t: 'eject', ids: [hall.id], unit: units[2].id })]);
    expect(hall.gar.map((u) => u.id)).toEqual([units[0].id, units[1].id, units[3].id]);
    expect(onMap(s, units[2])).toBe(true);
    // A unit that is not in there, and an id that is nothing: nobody comes out.
    step(s, [cmd(0, { t: 'eject', ids: [hall.id], unit: units[2].id }), cmd(0, { t: 'eject', ids: [hall.id], unit: 999999 })]);
    expect(hall.gar.length).toBe(3);
    // Nobody else can turn them out.
    step(s, [cmd(1, { t: 'eject', ids: [hall.id] })]);
    expect(hall.gar.length).toBe(3);
    expect(s.rt.errors).toBe(0);
  });

  it('a hall hemmed in on every side lets nobody out, says so, and keeps them', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const units = row(s, 'villager', 0, hall, 2);
    goIn(s, 0, hall, units);
    const w = s.map.w;
    for (let y = ay - 20; y < ay + 20; y++) {
      for (let x = ax - 20; x < ax + 20; x++) {
        if (x >= hall.tx && x < hall.tx + 4 && y >= hall.ty && y < hall.ty + 4) continue;
        s.map.resT[y * w + x] = RT_TREE;
        s.map.resA[y * w + x] = 100;
      }
    }
    rebuildBlock(s);
    step(s, [cmd(0, { t: 'eject', ids: [hall.id] })]);
    expect(hall.gar.length).toBe(2);
    expect(s.events.some((e) => e.t === 'note' && e.player === 0)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });
});

describe('shelter: when the hall falls', () => {
  it('whoever was inside is out in the open, alive, where the hall stood', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const units = [...row(s, 'villager', 0, hall, 5), ...row(s, 'archer', 0, hall, 3)];
    goIn(s, 0, hall, units);
    const pop = s.players[0].pop;
    const cap = s.players[0].popCap;
    step(s, []);
    killEntity(s, hall, 0);
    for (const u of units) {
      expect(onMap(s, u)).toBe(true);
      expect(far(u.x, u.y, hall.x, hall.y)).toBeLessThan(5);
    }
    step(s, []);
    expect(s.ents.indexOf(hall)).toBe(-1);
    for (const u of units) expect(onMap(s, u)).toBe(true);
    expect(s.players[0].pop).toBe(pop);
    expect(s.players[0].popCap).toBe(cap - BUILDINGS.hall.pop);
    expect(s.players[0].defeated).toBe(false);
    run(s, 5 * SECOND);
    expect(s.rt.errors).toBe(0);
  });

  it('a unit that went in during the very tick the hall fell is on the map once, not twice', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const v = spawnUnit(s, 'villager', 0, hall.x, hall.y + 2.6);
    step(s, [cmd(0, { t: 'garrison', ids: [v.id], id: hall.id })]);
    // The tick in which it goes in; the hall comes down before the tick's sweep would have run again.
    step(s, []);
    expect(hall.gar).toEqual([v]);
    const before = s.ents.length;
    // (As a hit later in the same tick would do it: the unit is put back by hand where the sweep took it from.)
    s.ents.push(v);
    s.rt.byId.set(v.id, v);
    killEntity(s, hall, 0);
    expect(s.ents.filter((e) => e === v).length).toBe(1);
    expect(v.dead).toBe(false);
    step(s, []);
    expect(s.ents.filter((e) => e === v).length).toBe(1);
    expect(s.ents.length).toBe(before);
  });

  it("with the player's last building they go as everything else of that player goes", () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const units = row(s, 'villager', 0, hall, 4);
    goIn(s, 0, hall, units);
    for (const b of s.ents.filter((e) => e.k === K_BUILDING && e.owner === 0 && e !== hall)) killEntity(s, b, 0);
    expect(s.players[0].defeated).toBe(false);
    step(s, [cmd(0, { t: 'delete', ids: [hall.id] })]);
    expect(s.players[0].defeated).toBe(true);
    for (const u of units) expect(u.dead).toBe(true);
    step(s, []);
    expect(s.ents.some((e) => e.owner === 0 && e.k === K_UNIT)).toBe(false);
    expect(s.players[0].pop).toBe(0);
    expect(s.winner).toBe(1);
    expect(s.rt.errors).toBe(0);
  });

  it('a hall its owner pulls down lets them out the same way', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const units = row(s, 'militia', 0, hall, 3);
    goIn(s, 0, hall, units);
    step(s, [cmd(0, { t: 'delete', ids: [hall.id] })]);
    for (const u of units) expect(onMap(s, u)).toBe(true);
  });
});

describe('shelter: the state', () => {
  it('a snapshot carries the units inside, and the game goes on from it bit for bit', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const w = s.map.w;
    const tree = (ay + 6) * w + ax - 6;
    s.map.resT[tree] = RT_TREE;
    s.map.resA[tree] = 300;
    rebuildBlock(s);
    const chopper = spawnUnit(s, 'villager', 0, ax - 5, ay + 5);
    step(s, [cmd(0, { t: 'gather', ids: [chopper.id], tile: tree })]);
    run(s, 6 * SECOND);
    const units = [chopper, ...row(s, 'villager', 0, hall, 5), ...row(s, 'archer', 0, hall, 2)];
    goIn(s, 0, hall, units);
    expect(hall.gar.length).toBe(8);
    const foes = [0, 1, 2].map((i) => spawnUnit(s, 'militia', 1, hall.x - 1 + i, hall.y + 6));
    step(s, [cmd(1, { t: 'attack', ids: foes.map((f) => f.id), id: hall.id })]);
    run(s, 23);
    const copy = deserializeState(serializeState(s));
    expect(hashState(copy)).toBe(hashState(s));
    const there = copy.rt.byId.get(hall.id)!;
    expect(there.gar.map((u) => u.id)).toEqual(hall.gar.map((u) => u.id));
    for (const u of there.gar) expect(copy.rt.byId.get(u.id)).toBeUndefined();
    for (let t = 0; t < 30 * SECOND; t++) {
      const cmds = t === 200 ? [cmd(0, { t: 'eject', ids: [hall.id], unit: chopper.id })] : t === 400 ? [cmd(0, { t: 'eject', ids: [hall.id] })] : [];
      step(s, cmds);
      step(copy, cmds);
      if (t % 20 === 0) expect(hashState(copy)).toBe(hashState(s));
    }
    expect(hashState(copy)).toBe(hashState(s));
    expect(copy.rt.byId.get(hall.id)!.gar).toEqual([]);
    expect(s.rt.errors + copy.rt.errors).toBe(0);
  });

  it('the hash sees who is inside and how they are', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const units = row(s, 'villager', 0, hall, 3);
    const empty = hashState(s);
    goIn(s, 0, hall, units);
    const full = hashState(s);
    expect(full).not.toBe(empty);
    hall.gar[1].hp -= 1;
    const hurt = hashState(s);
    expect(hurt).not.toBe(full);
    hall.gar[1].hp += 1;
    expect(hashState(s)).toBe(full);
    hall.gar.reverse();
    expect(hashState(s)).not.toBe(full);
  });

  it('a snapshot from before there was shelter loads with nobody inside anything', () => {
    const { s } = patch();
    const raw = JSON.parse(serializeState(s));
    for (const e of raw.ents) delete e.gar;
    const old = deserializeState(JSON.stringify(raw));
    for (const e of old.ents) expect(e.gar).toEqual([]);
    expect(hashState(old)).toBe(hashState(s));
    run(old, 40);
    expect(old.rt.errors).toBe(0);
  });

  it('commands that make no sense are ignored and never stop the tick', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const units = row(s, 'villager', 0, hall, 2);
    goIn(s, 0, hall, [units[0]]);
    const junk: unknown[] = [
      { t: 'garrison' }, { t: 'garrison', ids: [units[1].id] }, { t: 'garrison', ids: 'x', id: hall.id },
      { t: 'garrison', ids: [units[1].id], id: 'hall' }, { t: 'garrison', ids: [units[1].id], id: NaN },
      { t: 'garrison', ids: [units[1].id], id: units[1].id }, { t: 'garrison', ids: [hall.id], id: hall.id },
      { t: 'garrison', ids: [units[0].id], id: hall.id }, { t: 'garrison', ids: [units[1].id], id: -1 },
      { t: 'eject' }, { t: 'eject', ids: null }, { t: 'eject', ids: [hall.id], unit: 'a' }, { t: 'eject', ids: [hall.id], unit: -5 },
      { t: 'eject', ids: [hall.id], unit: NaN }, { t: 'eject', ids: [units[1].id] }, { t: 'eject', ids: [{}], unit: {} },
      // Orders for a unit that is inside: it is not there to take them.
      { t: 'move', ids: [units[0].id], x: 5, y: 5 }, { t: 'delete', ids: [units[0].id] }, { t: 'stop', ids: [units[0].id] },
      { t: 'attack', ids: [units[1].id], id: units[0].id },
    ];
    for (const c of junk) step(s, [cmd(0, c), cmd(1, c)]);
    expect(s.rt.errors).toBe(0);
    expect(hall.gar).toEqual([units[0]]);
    expect(units[1].order).toBeNull();
    expect(statsOf(s, hall).hp).toBeGreaterThan(0);
  });
});

describe('shelter: what counts a player\'s villagers', () => {
  it('villagers inside a hall are villagers still for the price of Spies', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const vils = row(s, 'villager', 0, hall, 5);
    const soldiers = row(s, 'militia', 0, hall, 2);
    const before = foeVillagers(s, 1);
    const price = techPrice(s, 1, TECHS.spies);
    goIn(s, 0, hall, [...vils, ...soldiers]);
    expect(hall.gar.length).toBe(7);
    // (Nobody trains a villager in these few seconds: the seats are people's.)
    expect(foeVillagers(s, 1)).toBe(before);
    expect(techPrice(s, 1, TECHS.spies)).toEqual(price);
  });
});

describe('shelter: bots', () => {
  it('a regent that takes a seat sends out whoever its player left inside, and they go back to work', () => {
    const { s, ax, ay } = patch();
    const hall = hallAt(s, 0, ax, ay);
    const w = s.map.w;
    const tree = (ay + 6) * w + ax - 6;
    s.map.resT[tree] = RT_TREE;
    s.map.resA[tree] = 300;
    rebuildBlock(s);
    const chopper = spawnUnit(s, 'villager', 0, ax - 5, ay + 5);
    step(s, [cmd(0, { t: 'gather', ids: [chopper.id], tile: tree })]);
    run(s, 6 * SECOND);
    goIn(s, 0, hall, [chopper, ...row(s, 'militia', 0, hall, 2)]);
    expect(hall.gar.length).toBe(3);
    applyCommand(s, 0, { t: 'regent', level: 3 });
    run(s, 6 * SECOND);
    expect(hall.gar).toEqual([]);
    expect(onMap(s, chopper)).toBe(true);
    expect(s.rt.errors).toBe(0);
  });
});
