// Stances and patrol: the unit-control verbs for defending and for not being
// baited. Every scenario runs on a cleared patch of a real map, and distances
// are taken from the unit definitions where they matter, so that a balance
// change does not break a test that is about behaviour.

import { describe, expect, it } from 'vitest';
import {
  applyCommand, Command, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, K_UNIT, makesSoldiers,
  PATROL_POINTS, PATROL_ROUND, PlayerCommand, rebuildBlock, serializeState, spawnBuilding, spawnUnit, STANCE_AGGRESSIVE,
  STANCE_DEFENSIVE, STANCE_HOLD, statsOf, step, UNITS,
} from '../src/sim';
import { applyDamage } from '../src/sim/combat';
import { DEFENSIVE_LEASH } from '../src/sim/units';

const FAC = ['valemark', 'thornwood', 'solari', 'stormriders'];
const ARENA = 17;

/**
 * A two-player game (players 0 and 1 are enemies) with a 34x34 patch of open
 * ground far from both bases. (ax, ay) is the tile in its middle.
 */
function arena(): { s: GameState; ax: number; ay: number } {
  const cfg = defaultConfig();
  cfg.players = [];
  for (let i = 0; i < 2; i++) cfg.players.push({ name: `P${i}`, team: i, color: i, faction: FAC[i], ai: 0 });
  cfg.startRes = 2;
  cfg.mapSize = 144;
  const s = createGame(cfg);
  const { w, h } = s.map;
  const reach = ARENA + 4;
  let best = -1;
  let bestN = 1e9;
  for (let cy = reach; cy < h - reach; cy += 2) {
    for (let cx = reach; cx < w - reach; cx += 2) {
      let cnt = 0;
      for (const e of s.ents) if (Math.abs(e.x - cx) < reach && Math.abs(e.y - cy) < reach) cnt += e.owner >= 0 ? 1000 : 1;
      if (cnt < bestN) { bestN = cnt; best = cy * w + cx; }
    }
  }
  if (bestN >= 1000) throw new Error('no room for an arena on this map');
  const ax = best % w;
  const ay = Math.floor(best / w);
  s.ents = s.ents.filter((e) => {
    const out = Math.abs(e.x - ax) >= reach || Math.abs(e.y - ay) >= reach;
    if (!out) s.rt.byId.delete(e.id);
    return out;
  });
  for (let y = ay - ARENA; y < ay + ARENA; y++) {
    for (let x = ax - ARENA; x < ax + ARENA; x++) {
      const i = y * w + x;
      s.map.resT[i] = 0;
      s.map.resA[i] = 0;
      s.map.terrain[i] = 0;
    }
  }
  rebuildBlock(s);
  return { s, ax, ay };
}

/** Any object as a command of player `p` (the tests send things no honest client would). */
const cmd = (p: unknown, c: unknown): PlayerCommand => ({ p, c }) as unknown as PlayerCommand;
const d2 = (ax: number, ay: number, bx: number, by: number): number => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
const maxHp = (s: GameState, e: Entity): number => statsOf(s, e).hp;

function run(s: GameState, ticks: number, cmds: PlayerCommand[] = []): void {
  step(s, cmds);
  for (let i = 1; i < ticks; i++) step(s, []);
}

/** Spawn a unit and, unless it is to stay aggressive, set its stance the way a player would. */
function put(s: GameState, type: string, owner: number, x: number, y: number, stance = STANCE_AGGRESSIVE): Entity {
  const e = spawnUnit(s, type, owner, x, y);
  if (stance !== STANCE_AGGRESSIVE) {
    applyCommand(s, owner, { t: 'stance', ids: [e.id], s: stance });
    expect(e.stance).toBe(stance);
  }
  return e;
}

/** Plain copy of everything a snapshot must carry (typed arrays as plain arrays). */
function plain(s: GameState): unknown {
  const { rt, events, map, ...rest } = s;
  void rt;
  void events;
  return JSON.parse(JSON.stringify({
    ...rest,
    map: { ...map, terrain: Array.from(map.terrain), resT: Array.from(map.resT), resA: Array.from(map.resA) },
  }));
}

type PatrolOrder = Extract<NonNullable<Entity['order']>, { t: 'patrol' }>;

/**
 * Play `ticks` ticks and say which of the points `pts` (x,y pairs) the unit came to, in the order it came to
 * them. A `twin` is played alongside and has to stay the same game, hash for hash.
 */
function walk(s: GameState, e: Entity, pts: number[], ticks: number, twin?: GameState): number[] {
  const seen: number[] = [];
  for (let i = 0; i < ticks; i++) {
    for (let k = 0; k < pts.length; k += 2) {
      if (d2(e.x, e.y, pts[k], pts[k + 1]) < 0.3 && seen[seen.length - 1] !== k / 2) seen.push(k / 2);
    }
    step(s, []);
    if (twin) {
      step(twin, []);
      if (i % 20 === 0) expect(hashState(twin)).toBe(hashState(s));
    }
  }
  return seen;
}

/**
 * The bait: a militia of player 0 stands at its post, an enemy scout waits
 * three tiles away until the militia is nearly on it and then rides off, far
 * out of the militia's sight. Returns how far from its post the militia got.
 */
function bait(stance: number): { s: GameState; m: Entity; px: number; py: number; far: number; fled: boolean } {
  const { s, ax, ay } = arena();
  const px = ax - 6 + 0.5;
  const py = ay + 0.5;
  const m = put(s, 'militia', 0, px, py, stance);
  const scout = put(s, 'scout', 1, px + 3, py, STANCE_HOLD);
  let far = 0;
  let fled = false;
  for (let i = 0; i < 700; i++) {
    const cmds: PlayerCommand[] = [];
    if (!fled && d2(m.x, m.y, scout.x, scout.y) < 1.6) {
      fled = true;
      cmds.push(cmd(1, { t: 'move', ids: [scout.id], x: px + 15, y: py }));
    }
    step(s, cmds);
    far = Math.max(far, d2(m.x, m.y, px, py));
  }
  expect(s.rt.errors).toBe(0);
  return { s, m, px, py, far, fled };
}

// ---------------------------------------------------------------------------
describe('stances', () => {
  it('units start aggressive, and an aggressive unit runs after the bait as it always did', () => {
    const { m, far, fled } = bait(STANCE_AGGRESSIVE);
    expect(m.stance).toBe(STANCE_AGGRESSIVE);
    expect(m.gx).toBe(-1); // only defensive units keep a guard point
    expect(fled).toBe(true);
    expect(far).toBeGreaterThan(DEFENSIVE_LEASH + 3);
  });

  it('defensive: chases to the leash, lets the enemy go and walks back to its post', () => {
    const { m, px, py, far, fled } = bait(STANCE_DEFENSIVE);
    expect(fled).toBe(true);
    // It went after the scout as far as the leash allows, and no further (one step of slack).
    expect(far).toBeGreaterThan(DEFENSIVE_LEASH - 0.5);
    expect(far).toBeLessThan(DEFENSIVE_LEASH + 0.25);
    // And it is back where it stood, idle, still guarding the same point.
    expect(d2(m.x, m.y, px, py)).toBeLessThan(0.35);
    expect(m.order).toBeNull();
    expect(m.queue.length).toBe(0);
    expect(m.stance).toBe(STANCE_DEFENSIVE);
    expect(m.gx).toBe(px);
    expect(m.gy).toBe(py);
  });

  it('defensive: does not set out after an enemy it could not fight within the leash', () => {
    const { s, ax, ay } = arena();
    const x0 = ax + 0.5;
    const y0 = ay + 0.5;
    const guard = put(s, 'scout', 0, x0, y0, STANCE_DEFENSIVE);
    const los = statsOf(s, guard).los;
    const rad = UNITS.militia.radius;
    const zone = DEFENSIVE_LEASH + UNITS.scout.radius + 0.3 + rad; // centre distance it can fight at without leaving the leash
    expect(los + rad).toBeGreaterThan(zone + 0.4); // the scenario needs sight to reach past the leash
    // In plain sight, but just too far to fight without leaving the leash. (It holds position, so it stays there.)
    const foe = put(s, 'militia', 1, x0 + (zone + los + rad) / 2, y0, STANCE_HOLD);
    run(s, 120);
    expect(guard.x).toBe(x0);
    expect(guard.y).toBe(y0);
    expect(guard.order).toBeNull();
    expect(foe.hp).toBe(maxHp(s, foe));
    // The same enemy a little closer is fought.
    const near = put(s, 'militia', 1, x0 - (zone - 0.5), y0, STANCE_HOLD);
    run(s, 160);
    expect(near.hp).toBeLessThan(maxHp(s, near));
    expect(d2(guard.x, guard.y, x0, y0)).toBeLessThan(DEFENSIVE_LEASH + 0.25);
    expect(foe.hp).toBe(maxHp(s, foe));
    expect(s.rt.errors).toBe(0);
  });

  it('defensive: attacked from beyond the leash, it answers as far as the leash and comes back', () => {
    const { s, ax, ay } = arena();
    const px = ax - 6 + 0.5;
    const py = ay + 0.5;
    const m = put(s, 'militia', 0, px, py, STANCE_DEFENSIVE);
    // An archer far out of the militia's sight and of its own range; the hit is dealt by hand.
    const archer = put(s, 'archer', 1, px + DEFENSIVE_LEASH + statsOf(s, m).los + 4, py, STANCE_HOLD);
    run(s, 10);
    expect(m.order).toBeNull();
    applyDamage(s, archer.id, archer.owner, statsOf(s, archer), 'pierce', 0, m);
    expect(m.order).toEqual({ t: 'attack', id: archer.id, auto: true });
    let far = 0;
    for (let i = 0; i < 400; i++) {
      step(s, []);
      far = Math.max(far, d2(m.x, m.y, px, py));
    }
    expect(far).toBeGreaterThan(DEFENSIVE_LEASH - 0.5);
    expect(far).toBeLessThan(DEFENSIVE_LEASH + 0.25);
    expect(d2(m.x, m.y, px, py)).toBeLessThan(0.35);
    expect(m.order).toBeNull();
    expect(archer.hp).toBe(maxHp(s, archer));
    expect(s.rt.errors).toBe(0);
  });

  it('hold position: does not take a step towards an enemy out of reach, and hits one within reach', () => {
    const { s, ax, ay } = arena();
    const x0 = ax + 0.5;
    const y0 = ay + 0.5;
    const k = put(s, 'knight', 0, x0, y0, STANCE_HOLD);
    // An enemy archer in plain sight walks into range and shoots.
    const archer = put(s, 'archer', 1, x0 + 5, y0);
    run(s, 140);
    expect(k.hp).toBeLessThan(maxHp(s, k)); // it was shot at ...
    expect(k.x).toBe(x0); // ... and did not budge
    expect(k.y).toBe(y0);
    expect(k.order).toBeNull();
    expect(archer.hp).toBe(maxHp(s, archer));
    // An enemy that walks up to it is another matter.
    const foe = put(s, 'militia', 1, x0 - 3, y0);
    run(s, 140);
    expect(foe.hp).toBeLessThan(maxHp(s, foe));
    expect(d2(k.x, k.y, x0, y0)).toBeLessThan(0.3);
    expect(k.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('hold position: a ranged unit shoots what is in range and lets the rest be', () => {
    const { s, ax, ay } = arena();
    const x0 = ax + 0.5;
    const y0 = ay + 0.5;
    const a = put(s, 'archer', 0, x0, y0, STANCE_HOLD);
    const range = statsOf(s, a).range;
    const rad = UNITS.militia.radius;
    expect(statsOf(s, a).los).toBeGreaterThan(range + 0.6); // the far enemy must be in sight
    // The enemies hold position too, so nobody walks anywhere.
    const far = put(s, 'militia', 1, x0 + range + rad + 0.6, y0, STANCE_HOLD);
    run(s, 100);
    expect(a.order).toBeNull();
    expect(far.hp).toBe(maxHp(s, far));
    const near = put(s, 'militia', 1, x0 - (range + rad - 0.6), y0, STANCE_HOLD);
    run(s, 120);
    expect(near.hp).toBeLessThan(maxHp(s, near));
    expect(far.hp).toBe(maxHp(s, far));
    expect(a.x).toBe(x0);
    expect(a.y).toBe(y0);
    // The enemies were shot from out of their reach: holding position, they stayed where they were.
    expect(near.x).toBe(x0 - (range + rad - 0.6));
    expect(near.order).toBeNull();
    expect(s.rt.errors).toBe(0);
  });

  it('hold position: an aggressive unit in the same spot does walk over (the stance is what stops it)', () => {
    const { s, ax, ay } = arena();
    const x0 = ax + 0.5;
    const y0 = ay + 0.5;
    const a = put(s, 'archer', 0, x0, y0);
    const range = statsOf(s, a).range;
    const far = put(s, 'militia', 1, x0 + range + UNITS.militia.radius + 0.6, y0, STANCE_HOLD);
    run(s, 100);
    expect(a.x).toBeGreaterThan(x0 + 0.3);
    expect(far.hp).toBeLessThan(maxHp(s, far));
  });

  it('an order from the player wins over the stance, and the stance is back when the order is done', () => {
    const { s, ax, ay } = arena();
    const x0 = ax + 0.5;
    const y0 = ay + 0.5;
    const k = put(s, 'knight', 0, x0, y0, STANCE_HOLD);
    const foe = put(s, 'villager', 1, x0 + 4, y0);
    const other = put(s, 'villager', 1, x0 + 4, y0 + 3);
    run(s, 60);
    expect(k.x).toBe(x0);
    expect(foe.hp).toBe(maxHp(s, foe));
    // Told to attack, it goes and attacks.
    run(s, 300, [cmd(0, { t: 'attack', ids: [k.id], id: foe.id })]);
    expect(foe.dead).toBe(true);
    expect(k.x).toBeGreaterThan(x0 + 2);
    // The second villager is in sight but out of reach: the knight, holding position again, leaves it alone.
    const hx = k.x;
    const hy = k.y;
    run(s, 100);
    expect(k.x).toBe(hx);
    expect(k.y).toBe(hy);
    expect(k.order).toBeNull();
    expect(other.hp).toBe(maxHp(s, other));
    // Told to move, it moves.
    run(s, 200, [cmd(0, { t: 'move', ids: [k.id], x: x0 - 5, y: y0 })]);
    expect(d2(k.x, k.y, x0 - 5, y0)).toBeLessThan(0.3);
    expect(k.stance).toBe(STANCE_HOLD);
    expect(s.rt.errors).toBe(0);
  });

  it('a defensive unit takes a new post where the orders of the player end', () => {
    const { s, ax, ay } = arena();
    const x0 = ax + 0.5;
    const y0 = ay + 0.5;
    const m = put(s, 'militia', 0, x0, y0, STANCE_DEFENSIVE);
    run(s, 5);
    expect([m.gx, m.gy]).toEqual([x0, y0]);
    run(s, 200, [cmd(0, { t: 'move', ids: [m.id], x: x0 + 6, y: y0 + 2 })]);
    expect(m.order).toBeNull();
    expect(d2(m.x, m.y, x0 + 6, y0 + 2)).toBeLessThan(0.3);
    expect([m.gx, m.gy]).toEqual([m.x, m.y]);
    // Stop makes it guard the spot it stands on, too.
    m.gx = 1;
    m.gy = 1;
    run(s, 3, [cmd(0, { t: 'stop', ids: [m.id] })]);
    expect([m.gx, m.gy]).toEqual([m.x, m.y]);
  });

  it('switching to hold position ends a chase at once; switching back lets it go again', () => {
    const { s, ax, ay } = arena();
    const x0 = ax - 6 + 0.5;
    const y0 = ay + 0.5;
    const m = put(s, 'militia', 0, x0, y0);
    // A villager that walks a little way off: the militia follows.
    const v = put(s, 'villager', 1, x0 + 3, y0);
    run(s, 40, [cmd(1, { t: 'move', ids: [v.id], x: x0 + 6, y: y0 })]);
    expect(m.order).toEqual({ t: 'attack', id: v.id, auto: true });
    expect(m.x).toBeGreaterThan(x0 + 1);
    run(s, 2, [cmd(0, { t: 'stance', ids: [m.id], s: STANCE_HOLD })]);
    const hx = m.x;
    const hy = m.y;
    expect(m.order).toBeNull();
    run(s, 60);
    expect(m.x).toBe(hx);
    expect(m.y).toBe(hy);
    run(s, 60, [cmd(0, { t: 'stance', ids: [m.id], s: STANCE_AGGRESSIVE })]);
    expect(m.x).toBeGreaterThan(hx + 1);
    expect(s.rt.errors).toBe(0);
  });

  it('switching stance on the walk back to the post stops the walk', () => {
    const { s, ax, ay } = arena();
    const px = ax - 6 + 0.5;
    const py = ay + 0.5;
    const m = put(s, 'militia', 0, px, py, STANCE_DEFENSIVE);
    const archer = put(s, 'archer', 1, px + DEFENSIVE_LEASH + statsOf(s, m).los + 4, py, STANCE_HOLD);
    run(s, 5);
    applyDamage(s, archer.id, archer.owner, statsOf(s, archer), 'pierce', 0, m);
    let back = false;
    for (let i = 0; i < 400 && !back; i++) {
      step(s, []);
      back = !!m.order && m.order.t === 'move';
    }
    expect(back).toBe(true); // on its way home
    expect(m.order).toEqual({ t: 'move', x: px, y: py, am: true });
    run(s, 10);
    run(s, 2, [cmd(0, { t: 'stance', ids: [m.id], s: STANCE_HOLD })]);
    const hx = m.x;
    expect(m.order).toBeNull();
    expect(m.gx).toBe(-1);
    run(s, 60);
    expect(m.x).toBe(hx);
    expect(d2(m.x, m.y, px, py)).toBeGreaterThan(1);
  });

  it('villagers, enemy units and buildings that make no soldiers have no stance to set', () => {
    const { s, ax, ay } = arena();
    const v = put(s, 'villager', 0, ax + 0.5, ay + 0.5);
    const m = put(s, 'militia', 0, ax + 2.5, ay + 0.5);
    const foe = put(s, 'militia', 1, ax + 12.5, ay + 0.5);
    const hall = s.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
    run(s, 2, [cmd(0, { t: 'stance', ids: [v.id, m.id, foe.id, hall.id], s: STANCE_HOLD })]);
    expect(m.stance).toBe(STANCE_HOLD);
    expect(v.stance).toBe(STANCE_AGGRESSIVE);
    expect(foe.stance).toBe(STANCE_AGGRESSIVE);
    expect(hall.stance).toBe(STANCE_AGGRESSIVE);
  });
});

// ---------------------------------------------------------------------------
describe('patrol', () => {
  it('walks to the target and back, again and again, until told otherwise', () => {
    const { s, ax, ay } = arena();
    const x0 = ax - 5 + 0.5;
    const y0 = ay + 0.5;
    const x1 = ax + 5 + 0.5;
    const m = put(s, 'militia', 0, x0, y0);
    step(s, [cmd(0, { t: 'patrol', ids: [m.id], x: x1, y: y0 })]);
    step(s, []);
    expect(m.order).toEqual({ t: 'patrol', x: x1, y: y0, bx: x0, by: y0, pts: [x0, y0, x1, y0], i: 1, d: 1 });
    // Ends it was at, in order: 0 = where it started, 1 = the target.
    const seen: number[] = [];
    for (let i = 0; i < 900; i++) {
      step(s, []);
      expect(m.order && m.order.t).toBe('patrol');
      const at = d2(m.x, m.y, x1, y0) < 0.3 ? 1 : d2(m.x, m.y, x0, y0) < 0.3 ? 0 : -1;
      if (at >= 0 && seen[seen.length - 1] !== at) seen.push(at);
    }
    expect(seen.slice(0, 5)).toEqual([0, 1, 0, 1, 0]);
    run(s, 3, [cmd(0, { t: 'stop', ids: [m.id] })]);
    expect(m.order).toBeNull();
    const hx = m.x;
    run(s, 40);
    expect(m.x).toBe(hx);
    expect(s.rt.errors).toBe(0);
  });

  it('fights what it meets on the way and then takes up the patrol again', () => {
    const { s, ax, ay } = arena();
    const x0 = ax - 6 + 0.5;
    const y0 = ay + 0.5;
    const x1 = ax + 6 + 0.5;
    const m = put(s, 'militia', 0, x0, y0);
    // An enemy villager off to the side of the route, in sight from it.
    const v = put(s, 'villager', 1, ax + 0.5, y0 + 3);
    v.hp = 8;
    step(s, [cmd(0, { t: 'patrol', ids: [m.id], x: x1, y: y0 })]);
    let fought = false;
    let resumed = false;
    let reached = false;
    for (let i = 0; i < 700; i++) {
      step(s, []);
      if (m.order && m.order.t === 'attack') {
        fought = true;
        expect(m.order).toEqual({ t: 'attack', id: v.id, auto: true });
        expect(m.queue[0]).toEqual({ t: 'patrol', x: x1, y: y0, bx: x0, by: y0, pts: [x0, y0, x1, y0], i: 1, d: 1 }); // waiting to be picked up again
      } else if (fought && m.order && m.order.t === 'patrol') {
        resumed = true;
      }
      if (resumed && d2(m.x, m.y, x1, y0) < 0.3) reached = true;
    }
    expect(fought).toBe(true);
    expect(v.dead).toBe(true);
    expect(resumed).toBe(true);
    expect(reached).toBe(true); // the leg it was on when the fight began was finished afterwards
    expect(m.order && m.order.t).toBe('patrol');
    expect(m.kills).toBe(1);
    expect(s.rt.errors).toBe(0);
  });

  it('a unit holding position patrols past an enemy out of reach; a defensive one comes back to its route', () => {
    for (const stance of [STANCE_HOLD, STANCE_DEFENSIVE, STANCE_AGGRESSIVE]) {
      const { s, ax, ay } = arena();
      const x0 = ax - 6 + 0.5;
      const y0 = ay + 0.5;
      const x1 = ax + 6 + 0.5;
      const m = put(s, 'knight', 0, x0, y0, stance);
      // An enemy off the route that runs away as soon as the patrol comes near (and is too fast to catch).
      const scout = put(s, 'scout', 1, ax + 0.5, y0 + 3, STANCE_HOLD);
      step(s, [cmd(0, { t: 'patrol', ids: [m.id], x: x1, y: y0 })]);
      let fled = false;
      let off = 0;
      let reached = false;
      for (let i = 0; i < 500; i++) {
        const cmds: PlayerCommand[] = [];
        if (!fled && d2(m.x, m.y, scout.x, scout.y) < 2.6) {
          fled = true;
          cmds.push(cmd(1, { t: 'move', ids: [scout.id], x: ax + 0.5, y: y0 + 16 }));
        }
        step(s, cmds);
        off = Math.max(off, Math.abs(m.y - y0));
        if (d2(m.x, m.y, x1, y0) < 0.3) reached = true;
      }
      if (stance === STANCE_HOLD) {
        expect(off).toBeLessThan(0.01); // never left the line
        expect(fled).toBe(false);
        expect(reached).toBe(true);
      } else if (stance === STANCE_DEFENSIVE) {
        expect(fled).toBe(true);
        expect(off).toBeGreaterThan(0.3);
        expect(off).toBeLessThan(DEFENSIVE_LEASH + 0.25);
        expect(reached).toBe(true);
        expect(m.order && m.order.t).toBe('patrol');
      } else {
        expect(fled).toBe(true);
        expect(off).toBeGreaterThan(DEFENSIVE_LEASH + 1); // the aggressive one is led astray
      }
      expect(s.rt.errors).toBe(0);
    }
  });

  it('queued with shift, it starts from where the earlier orders end', () => {
    const { s, ax, ay } = arena();
    const x0 = ax + 0.5;
    const y0 = ay + 0.5;
    const m = put(s, 'militia', 0, x0, y0);
    run(s, 2, [
      cmd(0, { t: 'move', ids: [m.id], x: x0 + 4, y: y0 }),
      cmd(0, { t: 'patrol', ids: [m.id], x: x0 + 4, y: y0 + 6, q: true }),
    ]);
    expect(m.order).toEqual({ t: 'move', x: x0 + 4, y: y0, am: false });
    expect(m.queue).toEqual([{ t: 'patrol', x: x0 + 4, y: y0 + 6, bx: -1, by: -1 }]);
    run(s, 120);
    const o = m.order as Extract<NonNullable<Entity['order']>, { t: 'patrol' }>;
    expect(o.t).toBe('patrol');
    // The near end of the patrol is where the move ended, not where the unit stood when the orders were given.
    expect(d2(o.bx, o.by, x0 + 4, y0)).toBeLessThan(0.3);
    expect([o.x, o.y]).toEqual([x0 + 4, y0 + 6]);
  });

  it('a group patrols in formation, each unit between its own two ends, and villagers stay at work', () => {
    const { s, ax, ay } = arena();
    const ids: number[] = [];
    for (let i = 0; i < 6; i++) ids.push(put(s, i < 3 ? 'militia' : 'archer', 0, ax - 6 + 0.5 + (i % 3), ay + 0.5 + Math.floor(i / 3)).id);
    const v = put(s, 'villager', 0, ax - 6 + 0.5, ay + 3.5);
    run(s, 2, [cmd(0, { t: 'patrol', ids: [...ids, v.id], x: ax + 6.5, y: ay + 0.5 })]);
    expect(v.order).toBeNull();
    const ends = new Set<string>();
    for (const id of ids) {
      const e = s.rt.byId.get(id)!;
      const o = e.order as Extract<NonNullable<Entity['order']>, { t: 'patrol' }>;
      expect(o.t).toBe('patrol');
      expect(d2(o.x, o.y, ax + 6.5, ay + 0.5)).toBeLessThan(2);
      expect(d2(o.bx, o.by, e.x, e.y)).toBeLessThan(0.2);
      ends.add(`${o.x},${o.y}`);
    }
    expect(ends.size).toBe(6); // six different slots at the far end
    run(s, 500);
    for (const id of ids) expect(s.rt.byId.get(id)!.order!.t).toBe('patrol');
    expect(s.rt.errors).toBe(0);
  });

  it('a patrol to where the unit already stands is no patrol, and one to the far side of the map edge is clamped', () => {
    const { s, ax, ay } = arena();
    const m = put(s, 'militia', 0, ax + 0.5, ay + 0.5);
    run(s, 3, [cmd(0, { t: 'patrol', ids: [m.id], x: ax + 0.7, y: ay + 0.5 })]);
    expect(m.order).toBeNull();
    run(s, 3, [cmd(0, { t: 'patrol', ids: [m.id], x: 1e9, y: -1e9 })]);
    const o = m.order as Extract<NonNullable<Entity['order']>, { t: 'patrol' }> | null;
    if (o) {
      expect(o.t).toBe('patrol');
      expect(o.x).toBeGreaterThan(0);
      expect(o.x).toBeLessThan(s.map.w);
      expect(o.y).toBeGreaterThan(0);
      expect(o.y).toBeLessThan(s.map.h);
    }
    run(s, 100);
    expect(s.rt.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('patrol routes', () => {
  it('more points, given with shift, make a route: out along it, back along it, and a snapshot carries it', () => {
    const { s, ax, ay } = arena();
    const P = [ax - 6 + 0.5, ay - 4 + 0.5, ax + 0.5, ay - 4 + 0.5, ax + 0.5, ay + 4 + 0.5, ax - 6 + 0.5, ay + 4 + 0.5];
    const k = put(s, 'knight', 0, P[0], P[1]);
    step(s, [
      cmd(0, { t: 'patrol', ids: [k.id], x: P[2], y: P[3] }),
      cmd(0, { t: 'patrol', ids: [k.id], x: P[4], y: P[5], q: true }),
      cmd(0, { t: 'patrol', ids: [k.id], x: P[6], y: P[7], q: true }),
    ]);
    step(s, []);
    // One order holds the whole route, beginning where the unit stood; nothing waits behind it.
    expect(k.order).toEqual({ t: 'patrol', x: P[2], y: P[3], bx: P[0], by: P[1], pts: P, i: 1, d: 1 });
    expect(k.queue).toEqual([]);
    const seen = walk(s, k, P, 260);
    // On its way back from the far end: a snapshot taken here goes on as the game does.
    expect(seen).toEqual([0, 1, 2, 3]);
    expect((k.order as PatrolOrder).d).toBe(-1);
    const twin = deserializeState(serializeState(s));
    expect(plain(twin)).toEqual(plain(s));
    expect(hashState(twin)).toBe(hashState(s));
    expect(twin.rt.byId.get(k.id)!.order).toEqual(k.order);
    for (const at of walk(s, k, P, 420, twin)) if (seen[seen.length - 1] !== at) seen.push(at);
    expect(seen.slice(0, 8)).toEqual([0, 1, 2, 3, 2, 1, 0, 1]);
    expect(hashState(twin)).toBe(hashState(s));
    expect(k.order && k.order.t).toBe('patrol');
    expect(s.rt.errors).toBe(0);
    expect(twin.rt.errors).toBe(0);
  });

  it('a point added while the unit is on its way back still goes to the far end of the route', () => {
    const { s, ax, ay } = arena();
    const P = [ax - 5 + 0.5, ay + 0.5, ax + 5 + 0.5, ay + 0.5, ax + 5 + 0.5, ay + 6 + 0.5];
    const k = put(s, 'knight', 0, P[0], P[1]);
    step(s, [cmd(0, { t: 'patrol', ids: [k.id], x: P[2], y: P[3] })]);
    // Out to the far end, and a good part of the way back.
    for (let i = 0; i < 400 && !((k.order as PatrolOrder).d === -1 && k.x < ax + 2); i++) step(s, []);
    expect(k.order).toEqual({ t: 'patrol', x: P[0], y: P[1], bx: P[2], by: P[3], pts: P.slice(0, 4), i: 0, d: -1 });
    applyCommand(s, 0, { t: 'patrol', ids: [k.id], x: P[4], y: P[5], q: true });
    // It goes on to where it was going, and the route has its new point after the old far end.
    expect(k.order).toEqual({ t: 'patrol', x: P[0], y: P[1], bx: P[2], by: P[3], pts: P, i: 0, d: -1 });
    expect(k.queue).toEqual([]);
    expect(walk(s, k, P, 600).slice(0, 5)).toEqual([0, 1, 2, 1, 0]);
    expect(s.rt.errors).toBe(0);
  });

  it('a point given with shift where the route began makes a round of it, and one more point opens it again', () => {
    const { s, ax, ay } = arena();
    const P = [ax - 5 + 0.5, ay - 3 + 0.5, ax + 5 + 0.5, ay - 3 + 0.5, ax + 0.5, ay + 5 + 0.5];
    const k = put(s, 'knight', 0, P[0], P[1]);
    step(s, [
      cmd(0, { t: 'patrol', ids: [k.id], x: P[2], y: P[3] }),
      cmd(0, { t: 'patrol', ids: [k.id], x: P[4], y: P[5], q: true }),
      cmd(0, { t: 'patrol', ids: [k.id], x: P[0] + PATROL_ROUND - 1, y: P[1] - 0.5, q: true }),
    ]);
    step(s, []);
    // No fourth point: the route is the three, and the unit goes round them.
    expect(k.order).toEqual({ t: 'patrol', x: P[2], y: P[3], bx: P[0], by: P[1], pts: P, i: 1, d: 0 });
    expect(walk(s, k, P, 700).slice(0, 7)).toEqual([0, 1, 2, 0, 1, 2, 0]);
    // One more point, away from the start: the route has two ends again, and the unit walks on as it was.
    const was = k.order as PatrolOrder;
    const Q = [...P, ax + 0.5, ay + 11 + 0.5];
    applyCommand(s, 0, { t: 'patrol', ids: [k.id], x: Q[6], y: Q[7], q: true });
    expect(k.order).toEqual({ t: 'patrol', x: was.x, y: was.y, bx: was.bx, by: was.by, pts: Q, i: was.i, d: 1 });
    const seen = walk(s, k, Q, 700);
    const far = seen.indexOf(3);
    expect(far).toBeGreaterThan(0);
    expect(seen.slice(far, far + 4)).toEqual([3, 2, 1, 0]); // back along the route, not round
    expect(s.rt.errors).toBe(0);
  });

  it('a point far from where the route began is one more point, and two points make no round', () => {
    const { s, ax, ay } = arena();
    const x0 = ax - 5 + 0.5;
    const y0 = ay + 0.5;
    const k = put(s, 'knight', 0, x0, y0);
    // Back at the start after one point only: to and fro is all a route of two points can be.
    run(s, 2, [
      cmd(0, { t: 'patrol', ids: [k.id], x: x0 + 8, y: y0 }),
      cmd(0, { t: 'patrol', ids: [k.id], x: x0, y: y0 + 0.5, q: true }),
    ]);
    expect((k.order as PatrolOrder).pts).toEqual([x0, y0, x0 + 8, y0, x0, y0 + 0.5]);
    expect((k.order as PatrolOrder).d).toBe(1);
    // Just out of reach of the start: a point like any other.
    const m = put(s, 'knight', 0, x0, y0 + 8);
    run(s, 2, [
      cmd(0, { t: 'patrol', ids: [m.id], x: x0 + 8, y: y0 + 8 }),
      cmd(0, { t: 'patrol', ids: [m.id], x: x0 + 8, y: y0 + 12, q: true }),
      cmd(0, { t: 'patrol', ids: [m.id], x: x0 + PATROL_ROUND + 0.5, y: y0 + 8, q: true }),
    ]);
    expect((m.order as PatrolOrder).pts!.length).toBe(8);
    expect((m.order as PatrolOrder).d).toBe(1);
  });

  it('a route has at most PATROL_POINTS points, and nothing is ever queued behind a patrol', () => {
    const { s, ax, ay } = arena();
    const k = put(s, 'knight', 0, ax - 10 + 0.5, ay - 10 + 0.5);
    // A zigzag that leads away from where the route begins.
    const at = (i: number): [number, number] => [ax - 6 + i + 0.5, ay + (i % 2 === 0 ? -6 : 6) + 0.5];
    const cmds: PlayerCommand[] = [];
    for (let i = 0; i < PATROL_POINTS + 6; i++) cmds.push(cmd(0, { t: 'patrol', ids: [k.id], x: at(i)[0], y: at(i)[1], q: i > 0 }));
    run(s, 3, cmds);
    const o = k.order as PatrolOrder;
    expect(o.t).toBe('patrol');
    expect(o.pts!.length).toBe(2 * PATROL_POINTS);
    expect(o.pts!.slice(0, 2)).toEqual([ax - 10 + 0.5, ay - 10 + 0.5]);
    expect(o.pts!.slice(-2)).toEqual(at(PATROL_POINTS - 2)); // the start and eleven more
    expect(k.queue).toEqual([]);
    // The same once the unit is on its way.
    run(s, 3, [cmd(0, { t: 'patrol', ids: [k.id], x: ax + 12.5, y: ay + 12.5, q: true })]);
    expect((k.order as PatrolOrder).pts!.length).toBe(2 * PATROL_POINTS);
    expect(k.queue).toEqual([]);
    expect(s.rt.errors).toBe(0);
  });

  it('a route queued behind a move begins where the move ends, and can be closed to a round there', () => {
    const { s, ax, ay } = arena();
    const x0 = ax - 8 + 0.5;
    const y0 = ay + 0.5;
    const P = [x0 + 4, y0, x0 + 12, y0, x0 + 8, y0 + 7];
    const k = put(s, 'knight', 0, x0, y0);
    step(s, [
      cmd(0, { t: 'move', ids: [k.id], x: P[0], y: P[1] }),
      cmd(0, { t: 'patrol', ids: [k.id], x: P[2], y: P[3], q: true }),
      cmd(0, { t: 'patrol', ids: [k.id], x: P[4], y: P[5], q: true }),
      // Where the unit stands now is not where the route will begin ...
      cmd(0, { t: 'patrol', ids: [k.id], x: x0, y: y0 + 9, q: true }),
    ]);
    expect(k.order).toEqual({ t: 'move', x: P[0], y: P[1], am: false });
    expect(k.queue).toEqual([{ t: 'patrol', x: P[2], y: P[3], bx: -1, by: -1, pts: [P[4], P[5], x0, y0 + 9] }]);
    // ... the end of the move is.
    applyCommand(s, 0, { t: 'patrol', ids: [k.id], x: P[0] + 0.5, y: P[1] + 1, q: true });
    expect(k.queue).toEqual([{ t: 'patrol', x: P[2], y: P[3], bx: -1, by: -1, pts: [P[4], P[5], x0, y0 + 9], d: 0 }]);
    const R = [...P, x0, y0 + 9];
    const seen = walk(s, k, R, 900);
    expect(seen.slice(0, 9)).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0]);
    const o = k.order as PatrolOrder;
    expect(o.d).toBe(0);
    expect(o.pts!.length).toBe(8);
    expect(d2(o.pts![0], o.pts![1], P[0], P[1])).toBeLessThan(0.3);
    expect(s.rt.errors).toBe(0);
  });

  it('a group closes a round together, each unit round its own points', () => {
    const { s, ax, ay } = arena();
    const ids: number[] = [];
    for (let i = 0; i < 6; i++) ids.push(put(s, i < 3 ? 'militia' : 'archer', 0, ax - 6 + 0.5 + (i % 3), ay - 4 + 0.5 + Math.floor(i / 3)).id);
    const start = ids.map((id) => [s.rt.byId.get(id)!.x, s.rt.byId.get(id)!.y]);
    step(s, [
      cmd(0, { t: 'patrol', ids, x: ax + 6.5, y: ay - 3.5 }),
      cmd(0, { t: 'patrol', ids, x: ax + 0.5, y: ay + 6.5, q: true }),
      // Beside the corner of where the group stood, not at its middle: near one unit's start is near enough.
      cmd(0, { t: 'patrol', ids, x: ax - 6 + 0.5 - (PATROL_ROUND - 1), y: ay - 4 + 0.5, q: true }),
    ]);
    step(s, []);
    for (let n = 0; n < ids.length; n++) {
      const o = s.rt.byId.get(ids[n])!.order as PatrolOrder;
      expect(o.t).toBe('patrol');
      expect(o.d).toBe(0);
      expect(o.pts!.length).toBe(6);
      expect(o.pts!.slice(0, 2)).toEqual(start[n]);
    }
    run(s, 1200);
    for (const id of ids) {
      const e = s.rt.byId.get(id)!;
      expect(e.order && e.order.t).toBe('patrol');
      expect((e.order as PatrolOrder).d).toBe(0);
    }
    // With a unit in the group that is on no route, there is no round to close: those on the route get one more
    // point, and the newcomer a patrol of its own.
    const late = put(s, 'militia', 0, ax + 10.5, ay + 10.5);
    run(s, 2, [cmd(0, { t: 'patrol', ids: [...ids, late.id], x: start[0][0], y: start[0][1], q: true })]);
    for (const id of ids) {
      const o = s.rt.byId.get(id)!.order as PatrolOrder;
      expect(o.pts!.length).toBe(8);
      expect(o.d).toBe(1);
    }
    expect((late.order as PatrolOrder).pts!.length).toBe(4);
    expect(s.rt.errors).toBe(0);
  });
});

// ---------------------------------------------------------------------------
describe('the stance a building holds for its soldiers', () => {
  /** A barracks of player 0 on the cleared ground, and houses, so that there is room for its soldiers. */
  function yard(): { s: GameState; ax: number; ay: number; b: Entity } {
    const { s, ax, ay } = arena();
    const b = spawnBuilding(s, 'barracks', 0, ax - 2, ay - 2, true);
    spawnBuilding(s, 'house', 0, ax + 8, ay - 8, true);
    spawnBuilding(s, 'house', 0, ax + 11, ay - 8, true);
    return { s, ax, ay, b };
  }

  /** Train one `unit` at `b` and play until it steps out. */
  function trainOne(s: GameState, b: Entity, unit: string): Entity {
    const before = new Set(s.ents.map((e) => e.id));
    step(s, [cmd(b.owner, { t: 'train', ids: [b.id], unit })]);
    expect(b.q.length).toBe(1);
    for (let i = 0; i < 1200 && b.q.length > 0; i++) step(s, []);
    const out = s.ents.filter((e) => !before.has(e.id) && e.owner === b.owner && e.type === unit);
    expect(out.length).toBe(1);
    return out[0];
  }

  it('soldiers step out with the stance their building holds, and those already out keep theirs', () => {
    const { s, b } = yard();
    const first = trainOne(s, b, 'militia');
    expect(first.stance).toBe(STANCE_AGGRESSIVE); // nothing set: as it always was
    run(s, 2, [cmd(0, { t: 'stance', ids: [b.id], s: STANCE_DEFENSIVE })]);
    expect(b.stance).toBe(STANCE_DEFENSIVE);
    expect(first.stance).toBe(STANCE_AGGRESSIVE);
    const second = trainOne(s, b, 'militia');
    expect(second.stance).toBe(STANCE_DEFENSIVE);
    run(s, 5);
    expect(second.gx).toBeGreaterThan(0); // and it guards the place where it came out, as a defensive unit does
    run(s, 2, [cmd(0, { t: 'stance', ids: [b.id], s: STANCE_HOLD })]);
    const third = trainOne(s, b, 'militia');
    expect(third.stance).toBe(STANCE_HOLD);
    expect(second.stance).toBe(STANCE_DEFENSIVE);
    run(s, 2, [cmd(0, { t: 'stance', ids: [b.id], s: STANCE_AGGRESSIVE })]);
    expect(trainOne(s, b, 'militia').stance).toBe(STANCE_AGGRESSIVE);
    expect(s.rt.errors).toBe(0);
  });

  it('a soldier walks to the rally point first and stands by its stance there', () => {
    for (const stance of [STANCE_HOLD, STANCE_AGGRESSIVE]) {
      const { s, ax, ay, b } = yard();
      const rx = ax - 8 + 0.5;
      const ry = ay + 7 + 0.5;
      // In plain sight of the rally point and out of reach of a sword that stands there. (A villager does not move.)
      const foe = put(s, 'villager', 1, rx + 3, ry);
      run(s, 2, [
        cmd(0, { t: 'stance', ids: [b.id], s: stance }),
        cmd(0, { t: 'rally', ids: [b.id], x: rx, y: ry }),
      ]);
      const m = trainOne(s, b, 'militia');
      run(s, 400);
      expect(m.stance).toBe(stance);
      if (stance === STANCE_HOLD) {
        expect(d2(m.x, m.y, rx, ry)).toBeLessThan(0.3);
        expect(m.order).toBeNull();
        expect(foe.hp).toBe(maxHp(s, foe));
      } else {
        expect(foe.hp).toBeLessThan(maxHp(s, foe)); // the same soldier, left aggressive, goes for it
      }
      expect(s.rt.errors).toBe(0);
    }
  });

  it('only a building that makes soldiers holds a stance, and only its owner sets it', () => {
    const { s, ax, ay, b } = yard();
    for (const type of ['barracks', 'range', 'stable', 'siegeyard', 'keep']) expect(makesSoldiers(type)).toBe(true);
    for (const type of ['hall', 'house', 'tower', 'farm', 'market', 'palisade', 'no such building']) expect(makesSoldiers(type)).toBe(false);
    const hall = s.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
    const house = s.ents.find((e) => e.owner === 0 && e.type === 'house')!;
    const tower = spawnBuilding(s, 'tower', 0, ax + 8, ay + 6, true);
    run(s, 2, [
      cmd(0, { t: 'stance', ids: [hall.id, house.id, tower.id], s: STANCE_HOLD }),
      cmd(1, { t: 'stance', ids: [b.id], s: STANCE_HOLD }),
      cmd(0, { t: 'stance', ids: [b.id], s: 3 }),
      cmd(0, { t: 'stance', ids: [b.id], s: '2' }),
    ]);
    expect([hall.stance, house.stance, tower.stance, b.stance]).toEqual([0, 0, 0, 0]);
    // A foundation takes one too (it is set once, while the soldiers are still to come), and one command
    // serves soldiers and buildings alike.
    const range = spawnBuilding(s, 'range', 0, ax - 2, ay + 6, false);
    const m = put(s, 'militia', 0, ax - 6 + 0.5, ay + 0.5);
    run(s, 2, [cmd(0, { t: 'stance', ids: [range.id, b.id, m.id], s: STANCE_DEFENSIVE })]);
    expect([range.stance, b.stance, m.stance]).toEqual([STANCE_DEFENSIVE, STANCE_DEFENSIVE, STANCE_DEFENSIVE]);
    expect(s.rt.errors).toBe(0);
  });

  it('a keep holds one for the soldiers it musters (Keepfall)', () => {
    const cfg = defaultConfig();
    cfg.mode = 'keepfall';
    cfg.players = [0, 1].map((i) => ({ name: `P${i}`, team: i, color: i, faction: FAC[i], ai: 0 }));
    const s = createGame(cfg);
    // (All four keeps of the fort: the first soldier may step out of any of them.)
    const keeps = s.ents.filter((e) => e.owner === 0 && e.type === 'keep');
    expect(keeps.length).toBe(4);
    const before = new Set(s.ents.map((e) => e.id));
    step(s, [cmd(0, { t: 'stance', ids: keeps.map((k) => k.id), s: STANCE_HOLD })]);
    for (const keep of keeps) expect(keep.stance).toBe(STANCE_HOLD);
    const fresh = (pid: number): Entity | undefined => s.ents.find((e) => !before.has(e.id) && e.k === K_UNIT && e.owner === pid);
    for (let i = 0; i < 3000 && !(fresh(0) && fresh(1)); i++) step(s, []);
    expect(fresh(0)!.stance).toBe(STANCE_HOLD);
    expect(fresh(1)!.stance).toBe(STANCE_AGGRESSIVE); // the other player set nothing
    expect(s.rt.errors).toBe(0);
  });

  it('a snapshot carries it, the hash sees it, and a building set back to aggressive hashes as one never set', () => {
    const a = yard();
    const b = yard();
    expect(hashState(a.s)).toBe(hashState(b.s));
    run(a.s, 3, [cmd(0, { t: 'stance', ids: [a.b.id], s: STANCE_HOLD })]);
    run(b.s, 3);
    expect(hashState(a.s)).not.toBe(hashState(b.s));
    const twin = deserializeState(serializeState(a.s));
    expect(twin.rt.byId.get(a.b.id)!.stance).toBe(STANCE_HOLD);
    expect(plain(twin)).toEqual(plain(a.s));
    expect(hashState(twin)).toBe(hashState(a.s));
    // The restored game goes on as the game does: the soldier trained in each comes out holding its ground.
    const train = [cmd(0, { t: 'train', ids: [a.b.id], unit: 'militia' })];
    for (let i = 0; i < 420; i++) {
      step(a.s, i === 0 ? train : []);
      step(twin, i === 0 ? train : []);
      if (i % 20 === 0) expect(hashState(twin)).toBe(hashState(a.s));
    }
    const out = twin.ents.filter((e) => e.owner === 0 && e.type === 'militia');
    expect(out.length).toBe(1);
    expect(out[0].stance).toBe(STANCE_HOLD);
    expect(hashState(twin)).toBe(hashState(a.s));
    // Set back, the building is as one that never held a stance: nothing of it is left in the hash.
    const c = yard();
    run(c.s, 3, [
      cmd(0, { t: 'stance', ids: [c.b.id], s: STANCE_DEFENSIVE }),
      cmd(0, { t: 'stance', ids: [c.b.id], s: STANCE_AGGRESSIVE }),
    ]);
    expect(hashState(c.s)).toBe(hashState(b.s));
    expect(plain(c.s)).toEqual(plain(b.s));
  });
});

// ---------------------------------------------------------------------------
describe('stances and patrol: snapshots, hash and hostile input', () => {
  /** A scene with every new piece of state in use: stances, a guard point in mid-chase, a patrol in mid-leg. */
  function scene(): { s: GameState; ids: { hold: number; guard: number; patrol: number; foe: number } } {
    const { s, ax, ay } = arena();
    const hold = put(s, 'archer', 0, ax - 8 + 0.5, ay - 6 + 0.5, STANCE_HOLD);
    const guard = put(s, 'militia', 0, ax - 6 + 0.5, ay + 0.5, STANCE_DEFENSIVE);
    const patrol = put(s, 'knight', 0, ax - 6 + 0.5, ay + 8 + 0.5, STANCE_DEFENSIVE);
    const foe = put(s, 'scout', 1, ax - 3 + 0.5, ay + 0.5, STANCE_HOLD);
    run(s, 30, [
      cmd(0, { t: 'patrol', ids: [patrol.id], x: ax + 6.5, y: ay + 8.5 }),
      cmd(1, { t: 'move', ids: [foe.id], x: ax + 12.5, y: ay + 0.5 }),
    ]);
    return { s, ids: { hold: hold.id, guard: guard.id, patrol: patrol.id, foe: foe.id } };
  }

  it('stance, guard point and patrol survive a snapshot, and the game goes on identically', () => {
    const { s, ids } = scene();
    const g = s.rt.byId.get(ids.guard)!;
    expect(g.gx).toBeGreaterThan(0);
    expect(g.order).toEqual({ t: 'attack', id: ids.foe, auto: true }); // in mid-chase
    expect(s.rt.byId.get(ids.patrol)!.order!.t).toBe('patrol');
    const twin = deserializeState(serializeState(s));
    expect(plain(twin)).toEqual(plain(s));
    expect(hashState(twin)).toBe(hashState(s));
    expect(twin.rt.byId.get(ids.hold)!.stance).toBe(STANCE_HOLD);
    expect(twin.rt.byId.get(ids.guard)!.stance).toBe(STANCE_DEFENSIVE);
    expect(twin.rt.byId.get(ids.guard)!.gx).toBe(g.gx);
    expect(twin.rt.byId.get(ids.patrol)!.order).toEqual(s.rt.byId.get(ids.patrol)!.order);
    for (let i = 0; i < 600; i++) {
      const cmds = i === 200 ? [cmd(0, { t: 'stance', ids: [ids.hold, ids.guard, ids.patrol], s: STANCE_AGGRESSIVE })] : [];
      step(s, cmds);
      step(twin, cmds);
      if (i % 20 === 0) expect(hashState(twin)).toBe(hashState(s));
    }
    expect(hashState(twin)).toBe(hashState(s));
    expect(plain(twin)).toEqual(plain(s));
    expect(s.rt.errors).toBe(0);
    expect(twin.rt.errors).toBe(0);
  });

  it('the hash sees a difference in stance, guard point or patrol ends', () => {
    const { s, ids } = scene();
    const base = hashState(s);
    const changed = (f: (c: GameState) => void): boolean => {
      const c = deserializeState(serializeState(s));
      expect(hashState(c)).toBe(base);
      f(c);
      return hashState(c) !== base;
    };
    expect(changed((c) => { c.rt.byId.get(ids.hold)!.stance = STANCE_DEFENSIVE; })).toBe(true);
    expect(changed((c) => { c.rt.byId.get(ids.guard)!.gx += 0.5; })).toBe(true);
    expect(changed((c) => { c.rt.byId.get(ids.guard)!.gy += 0.5; })).toBe(true);
    expect(changed((c) => { (c.rt.byId.get(ids.patrol)!.order as { bx: number }).bx += 0.5; })).toBe(true);
    expect(changed((c) => { (c.rt.byId.get(ids.patrol)!.order as { by: number }).by += 0.5; })).toBe(true);
    expect(changed((c) => { (c.rt.byId.get(ids.patrol)!.order as { x: number }).x += 0.5; })).toBe(true);
    // The route: one of its points, the unit's place in it, the way it goes through it.
    expect((s.rt.byId.get(ids.patrol)!.order as PatrolOrder).pts!.length).toBe(4);
    expect(changed((c) => { (c.rt.byId.get(ids.patrol)!.order as PatrolOrder).pts![3] += 0.5; })).toBe(true);
    expect(changed((c) => { (c.rt.byId.get(ids.patrol)!.order as PatrolOrder).pts!.push(1, 1); })).toBe(true);
    expect(changed((c) => { (c.rt.byId.get(ids.patrol)!.order as PatrolOrder).i = 0; })).toBe(true);
    expect(changed((c) => { (c.rt.byId.get(ids.patrol)!.order as PatrolOrder).d = 0; })).toBe(true);
  });

  it('bad stance and patrol commands change nothing and never throw', () => {
    const make = () => {
      const { s, ax, ay } = arena();
      const m = put(s, 'militia', 0, ax + 0.5, ay + 0.5);
      const v = put(s, 'villager', 0, ax + 2.5, ay + 0.5);
      const foe = put(s, 'militia', 1, ax + 14.5, ay + 12.5);
      const hall = s.ents.find((e) => e.owner === 0 && e.type === 'hall')!;
      return { s, ax, ay, m, v, foe, hall };
    };
    const a = make();
    const b = make();
    const { m, v, foe, hall, ax, ay } = a;
    const junk: unknown[] = [
      { t: 'stance' }, { t: 'stance', ids: [m.id] }, { t: 'stance', s: 2 },
      { t: 'stance', ids: [m.id], s: 3 }, { t: 'stance', ids: [m.id], s: -1 }, { t: 'stance', ids: [m.id], s: 1.5 },
      { t: 'stance', ids: [m.id], s: '2' }, { t: 'stance', ids: [m.id], s: NaN }, { t: 'stance', ids: [m.id], s: null },
      { t: 'stance', ids: [m.id], s: [2] }, { t: 'stance', ids: [m.id], s: { valueOf: 2 } }, { t: 'stance', ids: [m.id], s: true },
      { t: 'stance', ids: 'abc', s: 2 }, { t: 'stance', ids: { length: 1, 0: m.id }, s: 2 }, { t: 'stance', ids: null, s: 2 },
      { t: 'stance', ids: [foe.id], s: 2 }, { t: 'stance', ids: [v.id], s: 2 }, { t: 'stance', ids: [hall.id], s: 1 },
      { t: 'stance', ids: [-1, 0, 1e12, 'x', null, {}], s: 1 },
      { t: 'patrol' }, { t: 'patrol', ids: [m.id] }, { t: 'patrol', ids: [m.id], x: ax + 5 },
      { t: 'patrol', ids: [m.id], x: NaN, y: ay }, { t: 'patrol', ids: [m.id], x: ax, y: Infinity },
      { t: 'patrol', ids: [m.id], x: -Infinity, y: ay }, { t: 'patrol', ids: [m.id], x: `${ax}`, y: ay },
      { t: 'patrol', ids: [m.id], x: [ax], y: ay }, { t: 'patrol', ids: [m.id], x: null, y: null },
      { t: 'patrol', ids: [foe.id], x: ax + 5, y: ay }, { t: 'patrol', ids: [v.id], x: ax + 5, y: ay },
      { t: 'patrol', ids: [hall.id], x: ax + 5, y: ay }, { t: 'patrol', ids: 7, x: ax + 5, y: ay },
      { t: 'patrol', ids: [], x: ax + 5, y: ay }, { t: 'patrol', ids: [m.id, 'x', null, {}], x: NaN, y: NaN },
    ];
    for (const c of junk) expect(() => applyCommand(a.s, 0, c as Command)).not.toThrow();
    // Other players (and things that are not players) cannot set anything on player 0's units either.
    const good: unknown[] = [{ t: 'stance', ids: [m.id], s: 2 }, { t: 'patrol', ids: [m.id], x: ax + 5, y: ay }];
    const cmds = [...junk.map((c) => cmd(0, c)), ...[1, 5, -1, '0', null, 0.5].flatMap((p) => good.map((c) => cmd(p, c)))];
    for (let i = 0; i < 20; i++) {
      step(a.s, i === 3 ? cmds : []);
      step(b.s, []);
      expect(hashState(a.s)).toBe(hashState(b.s));
    }
    expect(plain(a.s)).toEqual(plain(b.s));
    expect(a.s.rt.errors).toBe(0);
    // The well-formed ones do work for the owner.
    run(a.s, 2, good.map((c) => cmd(0, c)));
    expect(m.stance).toBe(STANCE_HOLD);
    expect(m.order && m.order.t).toBe('patrol');
    expect(hashState(a.s)).not.toBe(hashState(b.s));
  });
});
