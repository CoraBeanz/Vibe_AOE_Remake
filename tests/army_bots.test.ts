// The armies the bots favour (src/sim/ai.ts: COMPOSITION, PRODUCTION, ANSWERS, GOLD_RICH). A bot favours one
// of three armies: archers, riders or infantry. Between equal bots the three used to be in an order: bots
// that favoured infantry lost nineteen games in twenty to either of the others (docs/BALANCE.md, "The
// armies"). Part of that was a plan that named soldiers the bot had no building for: the army of infantry
// asked for lancers and never built a stable. And a bot answered the enemy's army by heads, so that a
// quarter of lancers, which is half of what an army cost, was no reason for spearmen, and the enemy's
// skirmishers were a reason for more skirmishers.

import { describe, expect, it } from 'vitest';
import { AIState, answerClass, ANSWERS, answersTo, COMPOSITION, GOLD_RICH, PRODUCTION } from '../src/sim/ai';
import { BUILDINGS, createGame, defaultConfig, GameState, K_BUILDING, step, TICK_RATE, UNITS } from '../src/sim';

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

  it('a bot whose army is infantry has a stable and lancers in the Citadel Age', () => {
    const cfg = defaultConfig();
    cfg.seed = 7;
    cfg.mapType = 'steppe';
    cfg.wilds = true;
    cfg.camps = true;
    cfg.players = [0, 1].map((i) => ({ name: `P${i + 1}`, team: i, color: i, faction: 'solari', ai: 3 }));
    const s: GameState = createGame(cfg);
    let lancers = 0;
    for (let tick = 0; tick < 17 * MINUTE && s.winner === -1; tick++) {
      step(s, []);
      // A bot draws its army in its first decision; this one's is infantry, the other's archers.
      if (s.tick === 1) {
        (s.players[0].aiState as AIState).style = 2;
        (s.players[1].aiState as AIState).style = 0;
      }
      for (const ev of s.events) if (ev.t === 'trained' && ev.owner === 0 && ev.type === 'knight') lancers++;
    }
    expect(s.rt.errors).toBe(0);
    expect(s.players[0].age).toBeGreaterThanOrEqual(2);
    expect(s.ents.some((e) => e.k === K_BUILDING && e.owner === 0 && e.type === 'stable' && e.built && !e.dead)).toBe(true);
    expect(lancers).toBeGreaterThan(0);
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
