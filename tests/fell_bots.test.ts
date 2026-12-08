// The bots of the standard game and the enemy's heroes (src/sim/ai_fell.ts): a bot's soldiers turn on a hero
// that they can bring down within the seconds its level gives itself, and leave a whole one to the fight;
// archers go for one in their range, blades for one a few steps off, riders from further; nobody who is
// walking off is turned round; a hero that gets away is let go, and one that will not fall is left alone
// for a while; the soldiers of an ally that are at the hero count; the arithmetic is near the truth; an
// Easy bot does none of it; and a match without heroes is left exactly as it was. What a bot does for its
// own hero is tested in hero_bots.test.ts.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { fellOdds, fellSecs, fellsHeroes, noFell } from '../src/sim/ai_fell';
import { heroOut } from '../src/sim/ai_heroes';
import { killEntity } from '../src/sim/combat';
import {
  applyCommand, blockedAt, createGame, defaultConfig, deserializeState, Entity, GameState, hashState, HERO_XP, heroOf, K_UNIT, maxHpOf,
  rebuildBlock, refreshStats, RT_NONE, serializeState, spawnUnit, STANCE_HOLD, step, T_GRASS, TICK_RATE,
} from '../src/sim';

const SECOND = TICK_RATE;

/**
 * The tests fight on the straight way between two towns: it is cleared this far to either side, from OPEN
 * tiles before each hall. (A waystone stands in the middle of it, 32 tiles out in a duel and 44 in a 2v2:
 * the scenes are laid out beyond it.)
 */
const WIDE = 8;
const OPEN = 4;

const gap = (a: { x: number; y: number }, b: { x: number; y: number }): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * A match on the steppe with heroes, without the beast and the camps: `levels[i]` is the bot level of seat i
 * (0 = a person, who does nothing unless the test does), `heroes[i]` the class of its hero and `teams[i]` its
 * team. Nobody has a faction's bonuses, the scouts are taken off the map, and the way from seat 0's town to
 * the town of the first seat of the other team is open ground: no trees, no ore, no water.
 */
function game(levels: number[], heroes: string[] | null, teams: number[] = [0, 1]): GameState {
  const cfg = defaultConfig();
  cfg.seed = 77;
  cfg.mapType = 'steppe';
  cfg.wilds = false;
  cfg.camps = false;
  cfg.heroes = !!heroes;
  cfg.players = teams.map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: levels[i], ...(heroes ? { hero: heroes[i] } : {}) }));
  const s = createGame(cfg);
  for (const e of s.ents) if (e.k === K_UNIT && e.type === 'scout') killEntity(s, e, -1);
  for (const p of s.players) {
    p.faction = 'none';
    refreshStats(s, p.id);
  }
  const { w, h } = s.map;
  const a = s.map.starts[0];
  const [ux, uy] = towards(s);
  const far = gap(a, s.map.starts[foeSeat(s)]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const along = (x + 0.5 - a.x) * ux + (y + 0.5 - a.y) * uy;
      const across = (y + 0.5 - a.y) * ux - (x + 0.5 - a.x) * uy;
      if (along < OPEN || along > far - OPEN || Math.abs(across) > WIDE) continue;
      const i = y * w + x;
      s.map.terrain[i] = T_GRASS;
      s.map.resT[i] = RT_NONE;
      s.map.resA[i] = 0;
    }
  }
  rebuildBlock(s);
  return s;
}

/** The first seat that is not on seat 0's team. */
const foeSeat = (s: GameState): number => s.players.findIndex((p) => p.team !== s.players[0].team);
const ai = (s: GameState, pid = 0): AIState => s.players[pid].aiState as AIState;
const fell = (s: GameState, pid = 0) => (s.players[pid].aiState as AIState | null)?.fell;
/** The hero that seat `pid`'s soldiers are after (its entity), or 0. */
const prey = (s: GameState, pid = 0): number => fell(s, pid)?.id ?? 0;

/** The unit vector from seat 0's start towards the enemy's. */
function towards(s: GameState): [number, number] {
  const a = s.map.starts[0];
  const b = s.map.starts[foeSeat(s)];
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  return [(b.x - a.x) / d, (b.y - a.y) / d];
}

/** The point `along` tiles from seat 0's start on the way to the enemy's, and `across` tiles to the side of it: open ground on this map. */
function spot(s: GameState, along: number, across = 0): [number, number] {
  const [ux, uy] = towards(s);
  const st = s.map.starts[0];
  const x = st.x + ux * along - uy * across;
  const y = st.y + uy * along + ux * across;
  expect(blockedAt(s, x, y), `open ground at ${along}, ${across}`).toBe(false);
  return [x, y];
}

/** Put a unit somewhere else, with nothing to do. */
function put(e: Entity, x: number, y: number): void {
  e.x = x;
  e.y = y;
  e.px = x;
  e.py = y;
  e.order = null;
  e.queue.length = 0;
  e.path = null;
  e.gx = -1;
}

/** Seat `pid`'s hero at `level`, whole. */
function raise(s: GameState, pid: number, level: number): Entity {
  const h = s.players[pid].hero!;
  h.level = level;
  h.xp = HERO_XP[level - 1];
  refreshStats(s, pid);
  const e = heroOf(s, pid)!;
  e.hp = maxHpOf(s, e);
  return e;
}

/** `n` soldiers of `type` for `pid` in rows round (x, y). */
function band(s: GameState, pid: number, type: string, n: number, x: number, y: number): Entity[] {
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) out.push(spawnUnit(s, type, pid, x + ((i % 4) - 1.5) * 0.8, y + (Math.floor(i / 4) - 0.5) * 0.8));
  return out;
}

/** Soldiers of a person that stand where they are and strike only what comes within their reach. */
function still(s: GameState, pid: number, list: Entity[]): void {
  applyCommand(s, pid, { t: 'stance', ids: list.map((u) => u.id), s: STANCE_HOLD });
}

/**
 * The hero of a person that stands where it is and strikes nobody, so that the numbers of a scene stay what
 * the test made them: it holds its position, and its next blow is a long way off.
 */
function target(s: GameState, pid: number, cls: string | null, x: number, y: number, level = 1): Entity {
  const hero = raise(s, pid, level);
  if (cls) expect(hero.type).toBe(cls);
  put(hero, x, y);
  still(s, pid, [hero]);
  hero.cd = 1e6;
  return hero;
}

/** Guards that a scene needs for longer than a volley takes: they stand where they are, and have the health of a wall. */
function guardsAt(s: GameState, pid: number, n: number, x: number, y: number): Entity[] {
  const list = band(s, pid, 'militia', n, x, y);
  still(s, pid, list);
  for (const u of list) u.hp = 100000;
  return list;
}

/** A bot's own hero is no part of these scenes: it has fallen, and is not back before they are over. */
function noHero(s: GameState, pid: number): void {
  killEntity(s, heroOf(s, pid)!, -1);
}

/** The middle of the living among `list`. */
function middleOf(list: Entity[]): { x: number; y: number } {
  const alive = list.filter((u) => !u.dead);
  return { x: alive.reduce((a, u) => a + u.x, 0) / alive.length, y: alive.reduce((a, u) => a + u.y, 0) / alive.length };
}

/** Is `u` after `h` because its player said so? */
const sentAt = (u: Entity, h: Entity): boolean => !!u.order && u.order.t === 'attack' && u.order.id === h.id && !u.order.auto;

/** Step until `done` says so (true) or `max` ticks have passed (false). `each` is called after every tick. */
function run(s: GameState, max: number, done: () => boolean = () => false, each: () => void = () => {}): boolean {
  for (let i = 0; i < max; i++) {
    step(s, []);
    each();
    if (done()) return true;
  }
  return false;
}

describe('bots and the enemy\'s heroes', () => {
  it('a bot\'s archers leave a whole hero to the fight, and turn on it once they can bring it down', () => {
    const s = game([3, 0], ['oathblade', 'farshot']);
    noHero(s, 0);
    // Four militia of the enemy stand in front of its hero, and the bot's archers have both in their range.
    const guards = guardsAt(s, 1, 4, ...spot(s, 43.8));
    const hero = target(s, 1, 'farshot', ...spot(s, 45));
    const archers = band(s, 0, 'archer', 8, ...spot(s, 41));

    // Whole, it would stand eight archers for longer than a Hard bot gives itself: they shoot at what is nearest.
    step(s, []);
    expect(fellOdds(s, 0, hero, archers).party.length).toBe(8);
    expect(fellOdds(s, 0, hero, archers).secs).toBeGreaterThan(fellSecs(3));
    run(s, 6 * SECOND, () => false, () => {
      expect(prey(s)).toBe(0);
      expect(archers.some((u) => sentAt(u, hero))).toBe(false);
    });
    expect(hero.hp).toBe(maxHpOf(s, hero));
    expect(guards.some((u) => u.hp < 100000)).toBe(true);

    // With half its health gone it would not: the bot picks it out from behind its guards.
    hero.hp = Math.round(maxHpOf(s, hero) * 0.5);
    expect(fellOdds(s, 0, hero, archers).secs).toBeLessThan(fellSecs(3));
    expect(run(s, 1 * SECOND, () => prey(s) === hero.id)).toBe(true);
    expect(archers.every((u) => sentAt(u, hero))).toBe(true);
    expect(fell(s)!.ids.slice().sort((a, b) => a - b)).toEqual(archers.map((u) => u.id).sort((a, b) => a - b));
    const began = s.tick;
    expect(run(s, 12 * SECOND, () => hero.dead)).toBe(true);
    // (Near the arithmetic: the arrows are in the air for a moment, and the last volley is more than it needs.)
    expect((s.tick - began) / SECOND).toBeLessThan(fellSecs(3) * 1.5);
    expect(s.players[1].hero!.id).toBe(0);
    // It is over: the bot has no hero in mind, and the archers are at the guards again.
    expect(run(s, 1 * SECOND, () => prey(s) === 0)).toBe(true);
    expect(fell(s)!.ids).toEqual([]);
    const ids = guards.map((u) => u.id);
    expect(run(s, 3 * SECOND, () => archers.every((u) => !!u.order && u.order.t === 'attack' && ids.indexOf(u.order.id) >= 0))).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('archers go for a hero in their range, blades for one a few steps off, and riders from further', () => {
    const s = game([0, 0], ['oathblade', 'oathblade']);
    const hero = target(s, 1, null, ...spot(s, 46));
    // (Each of them `d` tiles from the hero, on a line of its own.)
    const at = (type: string, d: number, across: number): Entity => spawnUnit(s, type, 0, ...spot(s, 46 - Math.sqrt(d * d - across * across), across));
    const archerIn = at('archer', 5, 0);
    const archerOut = at('archer', 7, 1);
    const bladeIn = at('militia', 2.5, 1);
    const bladeOut = at('militia', 4.5, 2);
    const riderIn = at('knight', 6, 3);
    const riderOut = at('knight', 9, 4);
    const ram = at('ram', 1.5, -1);
    const stones = at('catapult', 5, -2);
    const villager = at('villager', 1.5, -1.4);
    const all = [archerIn, archerOut, bladeIn, bladeOut, riderIn, riderOut, ram, stones, villager];
    for (const u of all) still(s, 0, [u]);
    step(s, []);
    const party = () => fellOdds(s, 0, hero, all).party.map((u) => u.id).sort((a, b) => a - b);
    expect(party()).toEqual([archerIn.id, bladeIn.id, riderIn.id].sort((a, b) => a - b));

    // Nobody who is walking off is turned round, and nobody who was told to attack something else. One on
    // an attack-move is on its way to a fight: it goes.
    const other = spawnUnit(s, 'militia', 1, ...spot(s, 50));
    applyCommand(s, 0, { t: 'move', ids: [archerIn.id], x: hero.x - 12, y: hero.y });
    applyCommand(s, 0, { t: 'attack', ids: [bladeIn.id], id: other.id });
    applyCommand(s, 0, { t: 'move', ids: [riderIn.id], x: other.x, y: other.y, am: true });
    expect(party()).toEqual([riderIn.id]);
    expect(s.rt.errors).toBe(0);
  });

  it('counts the soldiers of an ally that are at the hero already, and no more blades than get at one hero', () => {
    const s = game([0, 0, 0, 0], ['oathblade', 'oathblade', 'oathblade', 'oathblade'], [0, 0, 1, 1]);
    const hero = target(s, 2, null, ...spot(s, 52));
    const mine = band(s, 0, 'militia', 3, ...spot(s, 50.4));
    still(s, 0, mine);
    step(s, []);
    const three = fellOdds(s, 0, hero, mine).secs;
    expect(three).toBeLessThan(1e9);
    // Two more of an ally stand as near: they count for nothing while they are not at the hero ...
    const theirs = band(s, 1, 'militia', 2, ...spot(s, 53.6));
    still(s, 1, theirs);
    step(s, []);
    expect(fellOdds(s, 0, hero, mine).secs).toBeCloseTo(three, 6);
    // ... and for as much as its own once they are: five blades take three fifths of the time.
    applyCommand(s, 1, { t: 'attack', ids: theirs.map((u) => u.id), id: hero.id });
    expect(fellOdds(s, 0, hero, mine).secs).toBeCloseTo((three * 3) / 5, 6);
    expect(fellOdds(s, 0, hero, mine).party.length).toBe(3);
    // A sixth and a seventh blade go with the party, and do not make it any quicker: they stand behind the five.
    const more = [...mine, ...band(s, 0, 'militia', 2, ...spot(s, 50.4, 2))];
    still(s, 0, more);
    step(s, []);
    expect(fellOdds(s, 0, hero, more).party.length).toBe(5);
    expect(fellOdds(s, 0, hero, more).secs).toBeCloseTo((three * 3) / 5, 6);
    expect(s.rt.errors).toBe(0);
  });

  it('a soldier that is after the hero stays on it a little further, and is let go when the hero has left it behind', () => {
    const s = game([3, 0], ['oathblade', 'oathblade']);
    noHero(s, 0);
    // An Oathblade with a quarter of its health, a step behind two of its militia; six of the bot's are at them.
    guardsAt(s, 1, 2, ...spot(s, 44.2));
    const hero = target(s, 1, 'oathblade', ...spot(s, 45.4));
    const low = Math.round(maxHpOf(s, hero) * 0.25);
    hero.hp = low;
    const blades = band(s, 0, 'militia', 6, ...spot(s, 42.4));
    expect(run(s, 6 * SECOND, () => prey(s) === hero.id && blades.filter((u) => sentAt(u, hero)).length >= 3, () => { hero.hp = low; })).toBe(true);
    const one = blades.filter((u) => sentAt(u, hero))[0];
    const here = middleOf(blades);
    // The hero is four tiles from one of them all at once. A soldier that was not after it would not go
    // for it from there; the one that is stays on it.
    const from = { x: hero.x, y: hero.y };
    const [ux, uy] = towards(s);
    put(hero, one.x + ux * 4.2, one.y + uy * 4.2);
    still(s, 1, [hero]);
    expect(fellOdds(s, 0, hero, [one]).party.length).toBe(0);
    expect(fellOdds(s, 0, hero, [one], fell(s)!.ids).party.length).toBe(1);
    // Nine tiles off, they are all let go: the bot has no hero in mind, and nobody is on the road after it.
    put(hero, from.x + ux * 9, from.y + uy * 9);
    still(s, 1, [hero]);
    expect(run(s, 1 * SECOND, () => prey(s) === 0, () => { hero.hp = low; })).toBe(true);
    expect(blades.some((u) => sentAt(u, hero))).toBe(false);
    run(s, 5 * SECOND, () => false, () => { hero.hp = low; });
    expect(prey(s)).toBe(0);
    for (const u of blades) expect(gap(u, here)).toBeLessThan(4);
    expect(hero.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('calls a hunt off that does not bring the hero down, and leaves that hero alone for a while', () => {
    const s = game([3, 0], ['oathblade', 'farshot']);
    noHero(s, 0);
    const hero = target(s, 1, 'farshot', ...spot(s, 45));
    const archers = band(s, 0, 'archer', 8, ...spot(s, 41));
    const low = Math.round(maxHpOf(s, hero) * 0.4);
    hero.hp = low;
    expect(run(s, 1 * SECOND, () => prey(s) === hero.id)).toBe(true);
    const began = s.tick;
    // This one does not fall: whatever they take from it, it has again.
    expect(run(s, 30 * SECOND, () => prey(s) === 0, () => { hero.hp = low; })).toBe(true);
    const secs = (s.tick - began) / SECOND;
    expect(secs).toBeGreaterThan(fellSecs(3) * 2);
    expect(secs).toBeLessThan(fellSecs(3) * 3);
    expect(archers.some((u) => sentAt(u, hero))).toBe(false);
    expect(fell(s)!.gone).toBe(hero.id);
    // The arithmetic would send them again at once: the bot does not, for ten seconds.
    const until = fell(s)!.until;
    expect((until - s.tick) / SECOND).toBeGreaterThan(8);
    run(s, until - s.tick - 2, () => false, () => {
      hero.hp = low;
      expect(prey(s)).toBe(0);
    });
    expect(run(s, 3 * SECOND, () => prey(s) === hero.id, () => { hero.hp = low; })).toBe(true);
    expect(s.rt.errors).toBe(0);
  });

  it('a bot\'s own hero goes for the enemy\'s with the rest, and is off the hunt when its bot takes it out of the fight', () => {
    const s = game([3, 0], ['oathblade', 'farshot']);
    // The enemy's hero stands alone and nearly down, and the bot's own, whole, is three steps from it.
    const hero = target(s, 1, 'farshot', ...spot(s, 46));
    hero.hp = Math.round(maxHpOf(s, hero) * 0.1);
    const own = raise(s, 0, 3);
    put(own, ...spot(s, 43.6));
    step(s, []);
    expect(fellOdds(s, 0, hero, [own]).party).toEqual([own]);
    expect(fellOdds(s, 0, hero, [own]).secs).toBeLessThan(fellSecs(3));
    expect(run(s, 1 * SECOND, () => prey(s) === hero.id)).toBe(true);
    expect(fell(s)!.ids).toEqual([own.id]);
    expect(heroOut(s.players[0], ai(s))).toBe(0);
    expect(!!own.order && own.order.t === 'attack' && own.order.id === hero.id).toBe(true);

    // Hurt, it is looked after first (ai_heroes.ts): it is no longer one of the soldiers that are after the
    // hero, it has no order to strike at it, and with nobody left to bring the hero down the hunt is over.
    own.hp = Math.round(maxHpOf(s, own) * 0.2);
    expect(run(s, 1 * SECOND, () => heroOut(s.players[0], ai(s)) === own.id)).toBe(true);
    expect(fell(s)!.ids).toEqual([]);
    expect(prey(s)).toBe(0);
    run(s, 3 * SECOND, () => false, () => {
      expect(sentAt(own, hero)).toBe(false);
      expect(prey(s)).toBe(0);
    });
    expect(hero.dead).toBe(false);
    expect(s.rt.errors).toBe(0);
  });

  it('the arithmetic is near the truth', () => {
    // A party of a person's is sent at a hero that stands and does not strike: how long does it really stand?
    const cases: [string, number, string, number, number][] = [
      ['archer', 10, 'wayseer', 1, 1],
      ['archer', 12, 'oathblade', 3, 0.6],
      ['skirmisher', 10, 'wayseer', 4, 0.5],
      ['militia', 3, 'farshot', 1, 1],
      ['militia', 6, 'farshot', 1, 1],
      ['militia', 10, 'oathblade', 4, 1],
      ['knight', 6, 'oathblade', 5, 0.7],
      ['knight', 4, 'bulwark', 4, 0.4],
      ['knight', 10, 'bulwark', 8, 0.5],
      ['knight', 16, 'oathblade', 8, 1],
      ['scout', 5, 'wayseer', 2, 1],
      ['scout', 16, 'farshot', 8, 1],
    ];
    for (const [type, n, cls, level, share] of cases) {
      const s = game([0, 0], ['oathblade', cls]);
      const hero = target(s, 1, cls, ...spot(s, 46), level);
      hero.hp = Math.round(maxHpOf(s, hero) * share);
      const party = band(s, 0, type, n, ...spot(s, type === 'archer' ? 42 : 44.6));
      for (const u of party) still(s, 0, [u]);
      step(s, []);
      const odds = fellOdds(s, 0, hero, party);
      expect(odds.party.length, `${n} ${type}`).toBe(n);
      applyCommand(s, 0, { t: 'attack', ids: party.map((u) => u.id), id: hero.id });
      const began = s.tick;
      expect(run(s, 120 * SECOND, () => hero.dead), `${n} ${type} at a ${cls}`).toBe(true);
      const real = (s.tick - began) / SECOND;
      // A volley is in the air at once and the arithmetic waits a reload for it; six blades that come from
      // one side are not all at the hero at once, and sixteen riders find more room round it than five. Of
      // 341 such fights (every soldier there is, 3 to 16 of them, at every class at its first, fourth and
      // last level, whole and at half its health) the quickest took 0.69 of what the arithmetic said and
      // the slowest 1.47.
      const what = `${n} ${type} at a ${cls} of level ${level}: ${real.toFixed(1)} s, reckoned ${odds.secs.toFixed(1)}`;
      expect(real, what).toBeGreaterThan(odds.secs * 0.65);
      expect(real, what).toBeLessThan(odds.secs * 1.5 + 0.5);
      expect(s.rt.errors).toBe(0);
    }
  });

  it('a Medium bot only finishes a hero that is nearly down, an Easy one picks none out, and neither does a bot with the switch of the experiments thrown', () => {
    expect(fellsHeroes(1)).toBe(false);
    expect([2, 3, 4].every(fellsHeroes)).toBe(true);
    expect(fellSecs(1)).toBe(0);
    expect(fellSecs(2)).toBeLessThan(fellSecs(3));
    expect(fellSecs(3)).toBeLessThanOrEqual(fellSecs(4));
    // The scene of the first test, with the hero at half its health: a Hard bot's archers turn on it.
    for (const [level, off, hunts] of [[1, false, false], [2, false, false], [3, true, false], [3, false, true], [4, false, true]] as [number, boolean, boolean][]) {
      const s = game([level, 0], ['oathblade', 'farshot']);
      noHero(s, 0);
      guardsAt(s, 1, 4, ...spot(s, 43.8));
      const hero = target(s, 1, 'farshot', ...spot(s, 45));
      const archers = band(s, 0, 'archer', 8, ...spot(s, 41));
      step(s, []);
      if (off) ai(s).fell = noFell();
      const half = Math.round(maxHpOf(s, hero) * 0.5);
      hero.hp = half;
      let sent = false;
      run(s, 5 * SECOND, () => false, () => {
        hero.hp = half;
        if (archers.some((u) => sentAt(u, hero))) sent = true;
      });
      expect(sent, `level ${level}${off ? ', switched off' : ''}`).toBe(hunts);
      if (off) expect(fell(s)).toEqual(noFell());
      else if (!hunts) expect(fell(s)).toBeUndefined();
      if (level === 2) {
        // Down to a fifth, it is within what a Medium bot gives itself.
        const fifth = Math.round(maxHpOf(s, hero) * 0.2);
        hero.hp = fifth;
        expect(fellOdds(s, 0, hero, archers).secs).toBeLessThan(fellSecs(2));
        expect(run(s, 3 * SECOND, () => archers.some((u) => sentAt(u, hero)), () => { hero.hp = fifth; })).toBe(true);
      }
      expect(s.rt.errors).toBe(0);
    }
  });

  it('a match goes on from a snapshot taken during a hunt as if nothing had happened', () => {
    const a = game([3, 3], ['oathblade', 'farshot']);
    noHero(a, 0);
    const hero = raise(a, 1, 2);
    put(hero, ...spot(a, 45.4));
    hero.hp = Math.round(maxHpOf(a, hero) * 0.45);
    band(a, 1, 'militia', 4, ...spot(a, 44));
    band(a, 0, 'archer', 10, ...spot(a, 41));
    let b: GameState | null = null;
    let hunted = false;
    for (let i = 0; i < 40 * SECOND; i++) {
      step(a, []);
      if (b) step(b, []);
      else if (prey(a, 0) !== 0) {
        b = deserializeState(serializeState(a));
        hunted = true;
      }
      if (b && i % 100 === 0) expect(hashState(b), `tick ${a.tick}`).toBe(hashState(a));
    }
    expect(hunted).toBe(true);
    expect(hashState(b!)).toBe(hashState(a));
    expect(a.rt.errors).toBe(0);
  });

  it('makes no room for a memory in a match without heroes', () => {
    const s = game([3, 3], null);
    band(s, 0, 'archer', 8, ...spot(s, 41));
    band(s, 1, 'militia', 6, ...spot(s, 44));
    run(s, 30 * SECOND);
    expect(fell(s, 0)).toBeUndefined();
    expect(fell(s, 1)).toBeUndefined();
    expect(s.rt.errors).toBe(0);
  });
});
