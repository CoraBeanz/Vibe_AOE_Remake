// The armies the bots favour (src/sim/ai.ts: COMPOSITION, PRODUCTION, ANSWERS, GOLD_RICH). A bot favours one
// of three armies: archers, riders or infantry. Between equal bots the three used to be in an order: bots
// that favoured infantry lost nineteen games in twenty to either of the others (docs/BALANCE.md, "The
// armies"). Three things did it. A plan named soldiers the bot had no building for: the army of infantry
// asked for lancers and never built a stable. A bot answered the enemy's army by heads, so that a quarter
// of lancers, which is half of what an army cost, was no reason for spearmen, and the enemy's skirmishers
// were a reason for more skirmishers. And the plan did not lead: a bot bought whatever it could pay at the
// moment and added buildings in a fixed order, so every army was two fifths archers, and the dear kinds, the
// lancers above all, came to the armies that happened to have the stables. Now a bot from Medium up keeps
// aside the price of a kind its army is short of and adds the building that kind comes from.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AIState, answerClass, ANSWERS, answersTo, buildingFor, COMPOSITION, GOLD_RICH, orderSoldiers, PRODUCTION, shortfall, TRY } from '../src/sim/ai';
import { soldierWorth, worthOf } from '../src/sim/ai_worth';
import { BUILDINGS, createGame, defaultConfig, GameState, heroOf, K_BUILDING, K_UNIT, refreshStats, spawnUnit, STANCE_HOLD, step, TICK_RATE, UNITS } from '../src/sim';

const MINUTE = 60 * TICK_RATE;
const STYLES = ['archers', 'riders', 'infantry'];

describe('the armies: a bot can train what its plan names', () => {
  it('every kind in a style\'s shares, its answers and its list for spare gold comes from one of its buildings', () => {
    expect(COMPOSITION.length).toBe(STYLES.length);
    expect(PRODUCTION.length).toBe(STYLES.length);
    expect(GOLD_RICH.length).toBe(STYLES.length);
    for (let style = 0; style < STYLES.length; style++) {
      // The barracks every bot builds first, the style's own three, and the siege yard every bot builds.
      const houses = ['barracks', ...PRODUCTION[style], 'siegeyard'];
      const from = (u: string): string => houses.find((b) => (BUILDINGS[b].trains ?? []).indexOf(u) >= 0) ?? '';
      const named: string[] = [];
      for (const shares of COMPOSITION[style]) for (const u in shares) named.push(u);
      for (const u in GOLD_RICH[style]) named.push(u);
      for (const a of ANSWERS) named.push(a.unit);
      // What a bot falls back on when it has no gold and none coming (think(), "Military production").
      named.push('spearman', 'skirmisher', 'scout', 'ram');
      for (const u of named) {
        expect(UNITS[u], `${STYLES[style]}: ${u} is a unit`).toBeDefined();
        expect(from(u), `${STYLES[style]}: no building of this army trains ${u}`).not.toBe('');
      }
    }
  });

  it('every style has shares for every age, and soldiers of the first age in the first', () => {
    for (let style = 0; style < STYLES.length; style++) {
      expect(COMPOSITION[style].length).toBe(4);
      for (let age = 0; age < 4; age++) {
        const shares = COMPOSITION[style][age];
        // Something of it can be trained in that age, or the bot would stand idle.
        expect(Object.keys(shares).some((u) => UNITS[u].age <= age), `${STYLES[style]}, age ${age}`).toBe(true);
        for (const u in shares) expect(shares[u]).toBeGreaterThan(0);
      }
    }
  });

  it('each army puts two kinds of building first, and no two armies the same two', () => {
    const pairs = PRODUCTION.map((three) => {
      expect([...three].sort()).toEqual(['barracks', 'range', 'stable']);
      return [three[0], three[1]].sort().join('+');
    });
    expect(new Set(pairs).size).toBe(STYLES.length);
  });

  it('no experiment is switched on in the game as it is', () => {
    expect(TRY).toEqual({});
  });
});

describe('the armies: the plan leads', () => {
  it('shortfall: how far each kind is below its share of the soldiers a bot has', () => {
    const short = shortfall({ militia: 3, knight: 1 }, { militia: 6, knight: 0, archer: 50 });
    // Six swords of seven counted (the archers have no share, and one is added so that nothing divides by nought).
    expect(short('knight')).toBeCloseTo(0.25, 6);
    expect(short('militia')).toBeCloseTo(0.75 - 6 / 7, 6);
    // With nobody yet, every kind is short by its share.
    const none = shortfall({ militia: 3, knight: 1 }, {});
    expect(none('militia')).toBeCloseTo(0.75, 6);
    expect(none('knight')).toBeCloseTo(0.25, 6);
  });

  it('buildingFor: one more of the building that trains what the army is most short of, if all of them are training', () => {
    const plan = { militia: 3, spearman: 1.5, knight: 2, catapult: 0.6 };
    const all = () => true;
    // No lancers: the stable. No swords either, and swords are the larger share: the barracks.
    expect(buildingFor(plan, { militia: 12, spearman: 6 }, 2, all, all)).toBe('stable');
    expect(buildingFor(plan, { knight: 8 }, 2, all, all)).toBe('barracks');
    // A stable that stands idle is not what the lancers are waiting for; then the next kind that is short.
    expect(buildingFor(plan, { militia: 12, spearman: 6 }, 2, all, (b) => b !== 'stable')).toBe('siegeyard');
    // Nor one the bot may not have more of.
    expect(buildingFor(plan, { militia: 12, spearman: 6 }, 2, (b) => b !== 'stable' && b !== 'siegeyard', all)).toBe('');
    // A kind of a later age is not waited for: in the Banner Age there are no lancers and no catapults.
    expect(buildingFor(plan, { militia: 12, spearman: 2 }, 1, all, all)).toBe('barracks');
    expect(buildingFor(plan, { militia: 12, spearman: 6 }, 1, all, all)).toBe('');
    // Nothing is training anywhere: no building.
    expect(buildingFor(plan, {}, 2, all, () => false)).toBe('');
  });

  it('orderSoldiers: a bot that saves keeps the price of a kind it is short of from the cheaper kinds', () => {
    // A purse of food alone, and three kinds that cost 50, 30 and 60 of it.
    const price: Record<string, number> = { militia: 50, spearman: 30, knight: 60 };
    const plan = { militia: 3, spearman: 1.5, knight: 2 };
    const order = (food: number, have: Record<string, number>, saves: boolean, free: (u: string) => boolean = () => true, batch = 2) => {
      let held = 0;
      const trained: string[] = [];
      const kept: string[] = [];
      orderSoldiers(
        plan, have, 2, batch, saves,
        (u) => food >= price[u] + held, free,
        (u) => { food -= price[u]; trained.push(u); },
        (u) => { held += price[u]; kept.push(u); },
      );
      return { trained, kept };
    };
    const foot = { militia: 12, spearman: 6 };
    // No lancers, and food for a spearman but not for a lancer. As it was: the spearman, every time.
    expect(order(55, foot, false)).toEqual({ trained: ['spearman'], kept: [] });
    // A bot that saves buys nothing, and the food stays for the lancer.
    expect(order(55, foot, true)).toEqual({ trained: [], kept: ['knight'] });
    // With the food for it, the lancer first and then the next kind, up to the kinds of one decision.
    expect(order(95, foot, true)).toEqual({ trained: ['knight', 'spearman'], kept: [] });
    expect(order(500, foot, true, undefined, 1)).toEqual({ trained: ['knight'], kept: [] });
    // Nothing is kept for a kind with no building free for it: then it is not money it is waiting for.
    expect(order(55, foot, true, (u) => u !== 'knight')).toEqual({ trained: ['spearman'], kept: [] });
    // Nor for a kind the army has its share of: an army of lancers alone saves for its swords and spearmen.
    expect(order(40, { knight: 10 }, true)).toEqual({ trained: [], kept: ['militia', 'spearman'] });
    // A kind of a later age is neither bought nor saved for.
    const early: string[] = [];
    orderSoldiers(plan, {}, 1, 2, true, () => true, () => true, (u) => early.push(u), () => {});
    expect(early).toEqual(['militia', 'spearman']);
  });

  it('a Hard bot\'s army is the army of its plan: lancers beside the swords, archers behind spears', () => {
    const cfg = defaultConfig();
    cfg.seed = 7;
    cfg.mapType = 'steppe';
    cfg.wilds = true;
    cfg.camps = true;
    cfg.players = [0, 1].map((i) => ({ name: `P${i + 1}`, team: i, color: i, faction: 'solari', ai: 3 }));
    const s: GameState = createGame(cfg);
    const trained: Record<string, number>[] = [{}, {}];
    let stableAt17 = false;
    let lancersAt17 = 0;
    for (let tick = 0; tick < 24 * MINUTE && s.winner === -1; tick++) {
      step(s, []);
      // A bot draws its army in its first decision; this one's is infantry, the other's archers.
      if (s.tick === 1) {
        (s.players[0].aiState as AIState).style = 2;
        (s.players[1].aiState as AIState).style = 0;
      }
      for (const ev of s.events) {
        if (ev.t === 'trained' && ev.owner >= 0 && ev.type !== 'villager') trained[ev.owner][ev.type] = (trained[ev.owner][ev.type] ?? 0) + 1;
      }
      if (s.tick === 17 * MINUTE) {
        stableAt17 = s.ents.some((e) => e.k === K_BUILDING && e.owner === 0 && e.type === 'stable' && e.built && !e.dead);
        lancersAt17 = trained[0].knight ?? 0;
      }
    }
    expect(s.rt.errors).toBe(0);
    expect(s.winner).toBe(-1);
    const built = (pid: number, type: string) => s.ents.filter((e) => e.k === K_BUILDING && e.owner === pid && e.type === type && e.built && !e.dead).length;
    const share = (pid: number, type: string) => {
      let all = 0;
      for (const u in trained[pid]) all += trained[pid][u];
      return (trained[pid][type] ?? 0) / Math.max(1, all);
    };
    // The army of infantry: a stable and lancers early in the Citadel Age (it used to have neither), then a
    // fifth of what it trains is lancers (it was a twelfth, and a third were archers: whatever it could pay).
    expect(s.players[0].age).toBeGreaterThanOrEqual(2);
    expect(stableAt17).toBe(true);
    expect(lancersAt17).toBeGreaterThan(0);
    // (How many stables stand at the end is the course of one game: two in three such duels of five, with
    // seeds 7 to 11, and a second one went up in this game's last minute until the bots began to guard
    // their towns, which made it another game.)
    expect(built(0, 'stable')).toBeGreaterThanOrEqual(1);
    expect(share(0, 'knight')).toBeGreaterThan(0.15);
    expect(share(0, 'archer')).toBeLessThan(0.15);
    expect(share(0, 'militia') + share(0, 'spearman')).toBeGreaterThan(0.45);
    // The army of archers: more ranges than stables, and archers well ahead of its lancers (it had as many
    // stables as ranges, and as many lancers as archers). The two lines used to stand at a third and at
    // 0.22, which was the course of this one game: in fifteen such duels, seeds 7 to 21, archers are 0.26 to
    // 0.44 of what that army trains and lancers 0.08 to 0.24, as they were before farmers stopped carrying
    // their food (0.27 to 0.44 and 0.10 to 0.22), and in this one they are 0.32 and 0.24 now, where they
    // were 0.44 and 0.11. So the lines stand outside what fifteen duels showed, and the fault itself is asked.
    // (Since the infantry army across the field has twice the catapults, the plan it was given when the
    // lancer was brought down, the same fifteen duels give 0.27 to 0.45 and 0.09 to 0.24, and never fewer
    // than six archers for five lancers: in this game 24 and 20, which is why the last line asks for a
    // tenth more archers than lancers, where it asked for a quarter more.)
    expect(built(1, 'range')).toBeGreaterThan(built(1, 'stable'));
    expect(share(1, 'archer')).toBeGreaterThan(0.25);
    expect(share(1, 'knight')).toBeLessThan(0.27);
    expect(share(1, 'archer')).toBeGreaterThan(share(1, 'knight') * 1.1);
  });
});

// The two armies with lancers in them were planned round a lancer that rode through arrows. When the lancer
// was brought down for people (docs/BALANCE.md, "The lancer, after test play") they fell behind the archers'
// army between bots: a side of the riders' army lost 70 2v2s in a hundred to it, where it had lost 49, and
// four Stormriders won 23 games of the default match in a hundred. What brought them back was catapults, and
// in the riders' army fewer lancers with more archers behind them (docs/BALANCE.md, "The bots' armies, after
// the lancer"). Whether the three armies are level is a ladder's to say and no test's; what is held here is
// what was decided, so that a plan is not written back to what it was without those ladders.
describe('the armies: after the lancer was brought down', () => {
  const price = (u: string) => UNITS[u].cost[0] + UNITS[u].cost[1] + UNITS[u].cost[2] + UNITS[u].cost[3];
  /** The part of an army's plan that `pick` names: of its heads, or with `worth` of what it costs. */
  const part = (style: number, age: number, pick: (u: string) => boolean, worth = false) => {
    let all = 0;
    let some = 0;
    const shares = COMPOSITION[style][age];
    for (const u in shares) {
      const n = shares[u] * (worth ? price(u) : 1);
      all += n;
      if (pick(u)) some += n;
    }
    return some / all;
  };
  const cls = (c: string) => (u: string) => UNITS[u].classes.indexOf(c) >= 0;

  it('the two armies with lancers bring catapults for a line of archers: more than one soldier in eight, where the archers\' army has fewer than one in ten', () => {
    for (const age of [2, 3]) {
      for (const style of [1, 2]) {
        expect(part(style, age, (u) => u === 'catapult'), `${STYLES[style]}, age ${age}`).toBeGreaterThan(1 / 8);
        // And still an army of soldiers: its engines are under a fifth of its heads.
        expect(part(style, age, (u) => u === 'catapult'), `${STYLES[style]}, age ${age}`).toBeLessThan(1 / 5);
      }
      expect(part(0, age, (u) => u === 'catapult'), `archers, age ${age}`).toBeLessThan(1 / 10);
    }
  });

  it('the riders\' army is still the riders\': no kind has more heads than its lancers, its riders are two fifths or more of what it costs, and more than its archers or its engines', () => {
    for (const age of [2, 3]) {
      const shares = COMPOSITION[1][age];
      for (const u in shares) expect(shares.knight, `age ${age}: ${u}`).toBeGreaterThanOrEqual(shares[u]);
      const riders = part(1, age, cls('cavalry'), true);
      expect(riders, `age ${age}`).toBeGreaterThanOrEqual(0.4);
      expect(riders, `age ${age}`).toBeGreaterThan(part(1, age, cls('archer'), true));
      expect(riders, `age ${age}`).toBeGreaterThan(part(1, age, cls('siege'), true));
      // It is the army with the most lancers of the three, by heads.
      for (const other of [0, 2]) expect(part(1, age, (u) => u === 'knight')).toBeGreaterThan(part(other, age, (u) => u === 'knight'));
      // And archers stand behind the lancers: a third of its heads or more are archers and engines.
      expect(part(1, age, (u) => u === 'archer' || u === 'catapult'), `age ${age}`).toBeGreaterThan(1 / 3);
    }
  });

  it('a Hard bot of the riders\' army fields that plan: lancers first, archers behind them, and catapults before the Crown Age is old', () => {
    const cfg = defaultConfig();
    cfg.seed = 8;
    cfg.mapType = 'steppe';
    cfg.wilds = true;
    cfg.camps = true;
    cfg.players = [0, 1].map((i) => ({ name: `P${i + 1}`, team: i, color: i, faction: 'solari', ai: 3 }));
    const s: GameState = createGame(cfg);
    const trained: Record<string, number> = {};
    for (let tick = 0; tick < 24 * MINUTE && s.winner === -1; tick++) {
      step(s, []);
      // A bot draws its army in its first decision; this one's is the riders', the other's the archers'.
      if (s.tick === 1) {
        (s.players[0].aiState as AIState).style = 1;
        (s.players[1].aiState as AIState).style = 0;
      }
      for (const ev of s.events) {
        if (ev.t === 'trained' && ev.owner === 0 && ev.type !== 'villager') trained[ev.type] = (trained[ev.type] ?? 0) + 1;
      }
    }
    expect(s.rt.errors).toBe(0);
    expect(s.winner).toBe(-1);
    expect(s.players[0].age).toBeGreaterThanOrEqual(2);
    // In this game: 26 lancers, 18 archers and 4 catapults by the 24th minute. With the plan as it was written
    // round the old lancer it was 39, 15 and 2 (and in the duels of seeds 7 and 9: 19, 16 and 3 where it was
    // 25, 9 and none; 22, 15 and 3 where it was 26, 9 and 1). A catapult costs more than two lancers and a
    // bot has two siege yards at most to build them in, so the engines come to their share late in a match,
    // and a match between Hard bots lasts three quarters of an hour.
    const lancers = trained.knight ?? 0;
    const archers = trained.archer ?? 0;
    for (const u in trained) expect(lancers, u).toBeGreaterThanOrEqual(trained[u]);
    expect(archers).toBeGreaterThan(lancers / 2);
    expect(trained.catapult ?? 0).toBeGreaterThanOrEqual(3);
  });
});

describe('the armies: answers to what the enemy fields', () => {
  const foe = (cavalry: number, archer: number, infantry: number, rest = 0) => ({ cavalry, archer, infantry, total: cavalry + archer + infantry + rest });

  it('an enemy soldier is counted under the class that has an answer, and a skirmisher under none', () => {
    expect(answerClass('knight')).toBe('cavalry');
    expect(answerClass('scout')).toBe('cavalry');
    expect(answerClass('archer')).toBe('archer');
    expect(answerClass('militia')).toBe('infantry');
    expect(answerClass('spearman')).toBe('infantry');
    // A skirmisher has the class of an archer for what hits it; it is no reason for more skirmishers.
    expect(UNITS.skirmisher.classes).toContain('archer');
    expect(answerClass('skirmisher')).toBe('');
    expect(answerClass('catapult')).toBe('');
    expect(answerClass('ram')).toBe('');
  });

  it('nothing up to the share where an answer begins, all of it from the share where it is full, in proportion between', () => {
    for (const a of ANSWERS) {
      expect(a.full).toBeGreaterThan(a.over);
      const at = (share: number) => {
        const f = { cavalry: 0, archer: 0, infantry: 0, total: 1000 };
        f[a.cls] = share * 1000;
        return answersTo(f)[a.unit] ?? 0;
      };
      expect(at(0)).toBe(0);
      expect(at(a.over)).toBe(0);
      expect(at((a.over + a.full) / 2)).toBeCloseTo(a.add / 2, 6);
      expect(at(a.full)).toBeCloseTo(a.add, 6);
      expect(at(1)).toBeCloseTo(a.add, 6);
      // More of the class never means less of the answer.
      let last = 0;
      for (let share = 0; share <= 1.0001; share += 0.05) {
        const now = at(share);
        expect(now).toBeGreaterThanOrEqual(last - 1e-9);
        last = now;
      }
    }
  });

  it('no army, no answer; and an army of nothing but engines and skirmishers is answered by nothing', () => {
    expect(answersTo(foe(0, 0, 0))).toEqual({});
    expect(answersTo(foe(0, 0, 0, 5000))).toEqual({});
  });

  it('lancers count for what they cost: a quarter of an army by heads is reason for spearmen', () => {
    // 25 lancers among 75 archers and spearmen: a quarter by heads, about four tenths of what the army cost.
    const cost = (u: string) => UNITS[u].cost[0] + UNITS[u].cost[1] + UNITS[u].cost[2];
    const army: Record<string, number> = { knight: 25, archer: 40, spearman: 35 };
    const f = { cavalry: 0, archer: 0, infantry: 0, total: 0 };
    let heads = 0;
    for (const u in army) {
      const c = answerClass(u);
      f.total += army[u] * cost(u);
      heads += army[u];
      if (c !== '') f[c] += army[u] * cost(u);
    }
    expect(army.knight / heads).toBe(0.25);
    expect(f.cavalry / f.total).toBeGreaterThan(0.35);
    const spears = ANSWERS.find((a) => a.cls === 'cavalry')!;
    expect(spears.unit).toBe('spearman');
    expect(answersTo(f).spearman).toBeGreaterThan(spears.add / 2);
  });
});

// What a bot takes a soldier for (src/sim/ai_worth.ts). A bot weighs armies by what their soldiers cost, and
// it used to count what the owner had paid. The Stormriders buy their riders for less, and those riders fight
// as anybody's do: so every bot took an army of Stormriders for a tenth to a quarter less than it was. It
// marched on armies it could not beat and answered riders it had counted too few, which between Hard bots was
// worth nine duels in a hundred to the Stormriders (docs/BALANCE.md, "The Stormriders").
describe('the armies: what a soldier counts for', () => {
  const sum = (c: number[]) => c[0] + c[1] + c[2];
  /** A duel of a Hard bot of the Solari League with a seat that nobody plays, of the faction named. */
  const against = (faction: string): GameState => {
    const cfg = defaultConfig();
    cfg.seed = 7;
    cfg.mapType = 'steppe';
    cfg.wilds = true;
    cfg.camps = true;
    cfg.players = [
      { name: 'Bot', team: 0, color: 0, faction: 'solari', ai: 3 },
      { name: 'Idle', team: 1, color: 1, faction, ai: 0 },
    ];
    return createGame(cfg);
  };

  it('the price of its kind, whatever its owner paid', () => {
    const s = against('stormriders');
    const paid = (pid: number, type: string) => sum(s.rt.stats[pid].types[type].cost);
    // The Stormriders pay less for both their riders, and nobody else pays less for a soldier ...
    expect(paid(1, 'knight')).toBeLessThan(paid(0, 'knight'));
    expect(paid(1, 'scout')).toBeLessThan(paid(0, 'scout'));
    // ... and a rider of theirs counts for what the other's does.
    for (const type of ['knight', 'scout', 'spearman', 'archer']) {
      expect(soldierWorth(type)).toBe(sum(UNITS[type].cost));
      const mine = spawnUnit(s, type, 0, 20, 20);
      const theirs = spawnUnit(s, type, 1, 22, 20);
      expect(worthOf(s, theirs)).toBe(worthOf(s, mine));
      expect(worthOf(s, mine)).toBe(paid(0, type));
    }
  });

  it('a hero counts for what its level makes it worth', () => {
    // Nobody buys a hero: the price in its player's numbers stands for its worth, and rises with its level.
    const cfg = defaultConfig();
    cfg.seed = 7;
    cfg.mapType = 'steppe';
    cfg.heroes = true;
    cfg.players = [0, 1].map((i) => ({ name: `P${i + 1}`, team: i, color: i, faction: 'solari', ai: 0, hero: 'oathblade' }));
    const s = createGame(cfg);
    const hero = (pid: number) => heroOf(s, pid)!;
    expect(worthOf(s, hero(0))).toBe(soldierWorth('oathblade'));
    s.players[1].hero!.level = 5;
    refreshStats(s, 1);
    expect(worthOf(s, hero(0))).toBe(soldierWorth('oathblade'));
    expect(worthOf(s, hero(1))).toBeGreaterThan(soldierWorth('oathblade'));
    expect(worthOf(s, hero(1))).toBe(sum(s.rt.stats[1].types.oathblade.cost));
  });

  it('a bot plays the same game against the Stormriders\' riders as against anybody\'s', () => {
    // Ten outriders stand in the idle seat's town and hold their ground. At what the Stormriders pay they
    // come to 600 and at the price of an outrider to 800; the bot has six spearmen and its own outrider, and
    // with its first sword it stands between seven tenths of the one and of the other: pressed for soldiers
    // or not, by the measure it takes. Counting what the owner paid, it played another game after three
    // minutes. Nothing else sets the two games apart: the seat does nothing, and a Stormrider's rider that
    // stands still is anybody's rider.
    const games = ['stormriders', 'valemark'].map((faction) => {
      const s = against(faction);
      const st = s.map.starts;
      for (let i = 0; i < 9; i++) spawnUnit(s, 'scout', 1, st[1].x + 3 + (i % 5) * 0.9, st[1].y + 3 + Math.floor(i / 5) * 0.9);
      for (let i = 0; i < 6; i++) spawnUnit(s, 'spearman', 0, st[0].x + 3 + (i % 5) * 0.9, st[0].y + 3 + Math.floor(i / 5) * 0.9);
      for (const e of s.ents) if (e.owner === 1 && e.k === K_UNIT) e.stance = STANCE_HOLD;
      return s;
    });
    const seat = (s: GameState): string => {
      const mine = s.ents.filter((e) => e.owner === 0 && !e.dead).map((e) => `${e.id} ${e.type} ${e.x} ${e.y} ${e.hp} ${e.order ? e.order.t : '-'}`);
      return `${s.players[0].res.join(' ')} | age ${s.players[0].age} | ${mine.join('; ')}`;
    };
    let apart = -1;
    for (let tick = 0; tick < 6 * MINUTE && apart < 0; tick++) {
      for (const s of games) step(s, []);
      if (seat(games[0]) !== seat(games[1])) apart = games[0].tick;
    }
    expect(games[0].rt.errors + games[1].rt.errors).toBe(0);
    expect(apart).toBe(-1);
    // (The bot did something in that time: it has trained soldiers of its own.)
    expect(games[0].ents.filter((e) => e.owner === 0 && e.type === 'militia' && !e.dead).length).toBeGreaterThan(0);
  });

  it('no bot weighs an army by what its owner paid; only what a job would lose is counted so', () => {
    // The owner's price of a soldier on the map: rt.stats[<owner>].types[<type>].cost. Two estimates read it,
    // for the soldiers a party would lose to a camp's guards or to the beast, which they set against what
    // the job pays: a soldier that was cheaper to buy is cheaper to lose. Every strength is worthOf().
    const dir = join(__dirname, '..', 'src', 'sim');
    const reads: string[] = [];
    for (const f of readdirSync(dir).sort()) {
      if (!f.startsWith('ai') || !f.endsWith('.ts')) continue;
      const lines = readFileSync(join(dir, f), 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (/stats\[[^\]]+\]\.types\[[^\]]+\]\.cost/.test(line)) reads.push(`${f}: ${lines[i - 1].trim()}`);
      });
    }
    // (And worthOf() itself reads it for a hero, whose price there is the worth of its level.)
    expect(reads).toEqual([
      'ai_beast.ts: const paid = (state: GameState, u: Entity): number => {',
      'ai_camps.ts: const paid = (state: GameState, u: Entity): number => {',
      'ai_worth.ts: if (!UNITS[u.type].hero) return soldierWorth(u.type);',
    ]);
  });
});
