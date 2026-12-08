// The bots of the standard game and the great beast (src/sim/ai_beast.ts): a team's bots go for it when the
// arithmetic says it falls at a price their level accepts, gather outside the ring before they go in, break
// off a fight that is lost, leave the lair to a stronger rival and fight a weaker one, march on an enemy
// team that goes for it (Hard and Brutal), join an ally who has begun, and leave a match without the beast
// exactly as it was. The rules of the beast itself are tested in wilds.test.ts.
//
// The beast is as big as the teams of the match, so the armies here are sized for the match they are in: a
// duel's beast has well under half the health of the one that the four armies of a 4v4 come for.

import { describe, expect, it } from 'vitest';
import type { AIState } from '../src/sim/ai';
import { HUNT_CLEAR, HUNT_MUSTER, HUNT_STRIKE, huntOdds, huntsBeast, Odds } from '../src/sim/ai_beast';
import { killEntity } from '../src/sim/combat';
import {
  BEAST, BEAST_AWAKE, beastBounty, beastHealth, beastOf, beastPhase, createGame, defaultConfig, deserializeState, Entity, FOOD,
  GameState, GOLD, hashState, inLair, K_UNIT, LAIR_R, maxHpOf, PlayerCommand, refreshStats, serializeState, SimEvent, spawnUnit,
  statsOf, step, TECHS, TICK_RATE, UNITS, WOOD,
} from '../src/sim';
import { beastFight } from '../scripts/arena-lib';

const SECOND = TICK_RATE;
const MINUTE = 60 * TICK_RATE;
const CITADEL = 2;
const CROWN = 3;

/**
 * A match on the steppe with the great beast: `levels[i]` is the bot level of seat i (0 = a person, who does
 * nothing unless the test does), `teams[i]` its team. Everyone is in `age` with every upgrade of it, and the
 * scouts are taken off the map, so that whatever happens at the lair is the doing of the soldiers put there.
 */
function game(levels: number[], teams: number[], age = CROWN, wilds = true): GameState {
  const cfg = defaultConfig();
  cfg.seed = 77;
  cfg.mapType = 'steppe';
  cfg.wilds = wilds;
  cfg.players = teams.map((team, i) => ({ name: `P${i + 1}`, team, color: i, faction: 'valemark', ai: levels[i] }));
  const s = createGame(cfg);
  for (const e of s.ents) if (e.k === K_UNIT && e.type === 'scout') killEntity(s, e, -1);
  for (const p of s.players) {
    p.age = age;
    for (const k in TECHS) if (TECHS[k].toAge === undefined && TECHS[k].age <= age) p.techs[k] = true;
    refreshStats(s, p.id);
  }
  return s;
}

/** Wake the beast now instead of twelve minutes in. */
function wake(s: GameState): Entity {
  s.beast.due = s.tick + 1;
  step(s, []);
  expect(beastPhase(s)).toBe(BEAST_AWAKE);
  return beastOf(s)!;
}

/** `n` soldiers of `type` for player `pid`, a few tiles from its start toward the middle of the map. */
function soldiers(s: GameState, pid: number, type: string, n: number): Entity[] {
  const st = s.map.starts[pid];
  const dx = s.map.w / 2 - st.x;
  const dy = s.map.h / 2 - st.y;
  const d = Math.sqrt(dx * dx + dy * dy);
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) out.push(spawnUnit(s, type, pid, st.x + (dx / d) * 8 + (i % 6) * 0.8, st.y + (dy / d) * 8 + Math.floor(i / 6) * 0.8));
  return out;
}

/** `n` soldiers of `type` for player `pid` at the lair: `r` tiles from its middle, on the far side from the beast's place. */
function atLair(s: GameState, pid: number, type: string, n: number, r: number): Entity[] {
  const b = s.beast;
  const d = Math.sqrt((b.hx - b.x) * (b.hx - b.x) + (b.hy - b.y) * (b.hy - b.y));
  const ux = -(b.hx - b.x) / d;
  const uy = -(b.hy - b.y) / d;
  const out: Entity[] = [];
  for (let i = 0; i < n; i++) out.push(spawnUnit(s, type, pid, b.x + ux * r - uy * ((i % 6) - 2.5) * 0.8, b.y + uy * r + ux * ((i % 6) - 2.5) * 0.8 + Math.floor(i / 6) * 0.01));
  return out;
}

const memory = (s: GameState, pid = 0) => (s.players[pid].aiState as AIState | null)?.hunt;
const mode = (s: GameState, pid = 0): number => memory(s, pid)?.mode ?? 0;
const fromLair = (s: GameState, e: Entity): number => Math.sqrt((e.x - s.beast.x) * (e.x - s.beast.x) + (e.y - s.beast.y) * (e.y - s.beast.y));
const alive = (list: Entity[]): Entity[] => list.filter((u) => !u.dead);
const worth = (s: GameState, list: Entity[]): number => list.reduce((a, u) => a + statsOf(s, u).cost[FOOD] + statsOf(s, u).cost[WOOD] + statsOf(s, u).cost[GOLD], 0);

type BeastEvent = Extract<SimEvent, { t: 'beast' }> & { tick: number };
/**
 * Step until `done` says so (true) or `max` ticks have passed (false). What happens to the beast goes into
 * `log`; what the bots tell their team about a hunt ('hunt', 'off') goes into `news`.
 */
function run(
  s: GameState, max: number, done: () => boolean = () => false, log: BeastEvent[] = [], cmds: PlayerCommand[] = [], news: BeastEvent[] = [],
): boolean {
  for (let i = 0; i < max; i++) {
    step(s, i === 0 ? cmds : []);
    for (const ev of s.events) if (ev.t === 'beast') (ev.what === 'hunt' || ev.what === 'off' ? news : log).push({ ...ev, tick: s.tick });
    if (done()) return true;
  }
  return false;
}

describe('bots and the great beast', () => {
  it('a Hard bot whose army is enough gathers outside the ring, goes in together and slays the beast', () => {
    const s = game([3, 0], [0, 1]);
    const army = soldiers(s, 0, 'knight', 24);
    const beast = wake(s);
    const log: BeastEvent[] = [];
    const news: BeastEvent[] = [];
    const food = s.players[0].score.gathered[FOOD];
    // The call comes at its first look at the lair, and with it the walk to the muster point. Its team is told.
    expect(run(s, 10 * SECOND, () => mode(s) === HUNT_MUSTER, log, [], news)).toBe(true);
    const m = memory(s)!;
    expect(m.ids.length).toBe(24);
    expect(news.map((ev) => `${ev.what} ${ev.team}`)).toEqual(['hunt 0']);
    // The muster point is outside the ring, on the bot's own side of it.
    const st = s.map.starts[0];
    const out = Math.sqrt((m.mx - s.beast.x) * (m.mx - s.beast.x) + (m.my - s.beast.y) * (m.my - s.beast.y));
    expect(out).toBeGreaterThan(LAIR_R + 3);
    expect(out).toBeLessThan(LAIR_R + 6);
    expect((m.mx - s.beast.x) * (st.x - s.beast.x) + (m.my - s.beast.y) * (st.y - s.beast.y)).toBeGreaterThan(0);
    // Until the word is given nobody sets foot in the ring and the beast is left alone.
    let inside = 0;
    expect(run(s, MINUTE, () => {
      if (mode(s) === HUNT_MUSTER) for (const u of army) if (inLair(s, u.x, u.y)) inside++;
      return mode(s) === HUNT_STRIKE;
    }, log)).toBe(true);
    expect(inside).toBe(0);
    expect(log.length).toBe(0);
    expect(beast.hp).toBe(maxHpOf(s, beast));
    // They went in together: most of the party is at the lair when the word comes.
    expect(army.filter((u) => fromLair(s, u) < LAIR_R + 10).length).toBeGreaterThanOrEqual(20);
    // And the beast falls, at the price the arithmetic promised (next to nothing).
    expect(run(s, 2 * MINUTE, () => s.beast.id === 0, log)).toBe(true);
    expect(log.map((ev) => ev.what)).toEqual(['roused', 'slain']);
    expect(log[1].team).toBe(0);
    expect(s.beast.boon).toBe(0);
    expect(alive(army).length).toBeGreaterThanOrEqual(22);
    expect(s.players[0].score.gathered[FOOD] - food).toBeGreaterThanOrEqual(300);
    // The hunt is over (a kill is not a hunt called off): the soldiers are its army again and walk home.
    run(s, 2 * SECOND, () => false, log, [], news);
    expect(news.length).toBe(1);
    expect(mode(s)).toBe(0);
    expect(memory(s)!.ids.length).toBe(0);
    run(s, 40 * SECOND);
    for (const u of alive(army)) expect(fromLair(s, u)).toBeGreaterThan(LAIR_R + 3);
    expect(s.rt.errors).toBe(0);
  });

  it('a Hard bot stays away at a price a Medium bot pays, and an Easy bot never goes', () => {
    // Nine lancers of the Citadel Age against the beast of a duel: by the arithmetic the beast falls and
    // three of them with it. That is more than Hard gives for what one player is paid, and within what
    // Medium gives.
    const hard = game([3, 0], [0, 1], CITADEL);
    const hardArmy = soldiers(hard, 0, 'knight', 9);
    const beast = wake(hard);
    const reward = 2 * beastBounty(0);
    const odds = huntOdds(hard, hardArmy, beast);
    expect(odds.falls).toBe(true);
    expect(odds.lost).toBeGreaterThan(0.6 * reward);
    expect(odds.lost).toBeLessThanOrEqual(reward);
    expect(odds.lost).toBeLessThanOrEqual(0.6 * odds.worth);
    const log: BeastEvent[] = [];
    run(hard, 3 * MINUTE, () => mode(hard) !== 0, log);
    expect(mode(hard)).toBe(0);
    expect(memory(hard)).toBeTruthy();
    expect(log.length).toBe(0);
    for (const u of hardArmy) expect(fromLair(hard, u)).toBeGreaterThan(LAIR_R + 10);
    expect(hard.rt.errors).toBe(0);

    const medium = game([2, 0], [0, 1], CITADEL);
    const mediumArmy = soldiers(medium, 0, 'knight', 9);
    wake(medium);
    const mlog: BeastEvent[] = [];
    expect(run(medium, 4 * MINUTE, () => medium.beast.id === 0, mlog)).toBe(true);
    expect(mlog[mlog.length - 1].what).toBe('slain');
    expect(mlog[mlog.length - 1].team).toBe(0);
    // What it cost is what the arithmetic said, give or take a lancer or two.
    const fallen = 9 - alive(mediumArmy).length;
    expect(fallen).toBeGreaterThanOrEqual(1);
    expect(fallen).toBeLessThanOrEqual(5);
    expect(medium.rt.errors).toBe(0);

    expect(huntsBeast(1)).toBe(false);
    const easy = game([1, 0], [0, 1]);
    const easyArmy = soldiers(easy, 0, 'knight', 24);
    wake(easy);
    const elog: BeastEvent[] = [];
    run(easy, 3 * MINUTE, () => false, elog);
    expect(memory(easy)).toBeUndefined();
    expect(elog.length).toBe(0);
    for (const u of easyArmy) expect(fromLair(easy, u)).toBeGreaterThan(LAIR_R + 10);
    expect(easy.rt.errors).toBe(0);
  });

  it('a Hard bot does not go while the enemy army could take the kill away; a Medium bot does not look', () => {
    for (const level of [3, 2]) {
      const s = game([level, 0], [0, 1]);
      const army = soldiers(s, 0, 'knight', 24);
      // The enemy has thirty-four lancers at home: more than the party would be after the kill.
      const theirs = soldiers(s, 1, 'knight', 34);
      const beast = wake(s);
      const odds = huntOdds(s, army, beast);
      expect(odds.lost).toBeLessThanOrEqual(0.5 * 2 * beastBounty(0));
      expect(odds.worth - odds.lost).toBeLessThan(0.8 * worth(s, theirs));
      const log: BeastEvent[] = [];
      const called = run(s, 30 * SECOND, () => mode(s) !== 0, log);
      if (level === 2) {
        expect(called).toBe(true);
        continue;
      }
      expect(called).toBe(false);
      expect(log.length).toBe(0);
      // With twelve of them gone the party is a match for the rest, and it goes.
      for (let i = 0; i < 12; i++) killEntity(s, theirs[i], -1);
      expect(odds.worth - odds.lost).toBeGreaterThanOrEqual(0.8 * worth(s, alive(theirs)));
      expect(run(s, 10 * SECOND, () => mode(s) === HUNT_MUSTER, log)).toBe(true);
      expect(s.rt.errors).toBe(0);
    }
  });

  it('two bots that are enough only together go together', () => {
    const s = game([3, 3, 0, 0], [0, 0, 1, 1], CITADEL);
    const a = soldiers(s, 0, 'knight', 7);
    const beast = wake(s);
    // The beast of a 2v2. Seven lancers by themselves do not kill it.
    expect(maxHpOf(s, beast)).toBe(beastHealth(UNITS[BEAST].hp, 2, 0));
    expect(huntOdds(s, a, beast).falls).toBe(false);
    const log: BeastEvent[] = [];
    run(s, 2 * MINUTE, () => mode(s) !== 0, log);
    expect(mode(s)).toBe(0);
    expect(log.length).toBe(0);
    // With the ally's seven it falls, at a price a team of two is paid for well over.
    const b = soldiers(s, 1, 'knight', 7);
    const odds = huntOdds(s, a.concat(b), beast);
    expect(odds.falls).toBe(true);
    expect(odds.lost).toBeLessThanOrEqual(0.6 * 2 * 2 * beastBounty(0));
    // The first seat calls, and both send what they have.
    expect(run(s, 10 * SECOND, () => mode(s) === HUNT_MUSTER, log)).toBe(true);
    expect(run(s, 5 * SECOND, () => memory(s, 1)!.ids.length === 7 && memory(s)!.ids.length === 7)).toBe(true);
    expect(mode(s, 1)).toBe(0); // (the second seat follows; it does not lead)
    expect(run(s, 4 * MINUTE, () => s.beast.id === 0, log)).toBe(true);
    expect(log[log.length - 1].what).toBe('slain');
    expect(log[log.length - 1].team).toBe(0);
    // Both were in the fight (and both are paid).
    expect(a.filter((u) => u.dead || fromLair(s, u) < LAIR_R + 10).length).toBeGreaterThanOrEqual(5);
    expect(b.filter((u) => u.dead || fromLair(s, u) < LAIR_R + 10).length).toBeGreaterThanOrEqual(5);
    expect(s.players[0].score.gathered[GOLD]).toBeGreaterThanOrEqual(beastBounty(0));
    expect(s.players[1].score.gathered[GOLD]).toBeGreaterThanOrEqual(beastBounty(0));
    expect(s.rt.errors).toBe(0);
  });

  it('the four bots of a team go together for the beast of a 4v4, and weigh up the tougher one that returns', () => {
    const s = game([3, 3, 3, 3, 0, 0, 0, 0], [0, 0, 0, 0, 1, 1, 1, 1], CITADEL);
    const team = [0, 1, 2, 3];
    const armies = team.map((pid) => soldiers(s, pid, 'knight', 6));
    const all = armies[0].concat(armies[1], armies[2], armies[3]);
    let beast = wake(s);
    // The beast of the default match: the one in UNITS.
    expect(maxHpOf(s, beast)).toBe(UNITS[BEAST].hp);
    // What Hard accepts, for a team of four at a beast that has fallen `falls` times.
    const fair = (o: Odds, falls: number) => o.falls && o.lost <= 0.4 * o.worth && o.lost <= 0.6 * 4 * 2 * beastBounty(falls);
    // One army of six lancers does not kill it and two would pay too dearly; the four together lose a lancer or two.
    expect(huntOdds(s, armies[0], beast).falls).toBe(false);
    expect(fair(huntOdds(s, armies[0].concat(armies[1]), beast), 0)).toBe(false);
    expect(fair(huntOdds(s, all, beast), 0)).toBe(true);
    const log: BeastEvent[] = [];
    const news: BeastEvent[] = [];
    // One call for the team, by its first seat; the other three follow it with all they have.
    expect(run(s, 10 * SECOND, () => mode(s) === HUNT_MUSTER, log, [], news)).toBe(true);
    expect(run(s, 5 * SECOND, () => team.every((pid) => memory(s, pid)!.ids.length === 6), log, [], news)).toBe(true);
    for (const pid of [1, 2, 3]) expect(mode(s, pid)).toBe(0);
    // They gather, go in together and slay it.
    let gold: number[] = [];
    const slain = () => {
      if (s.beast.id === 0) return true;
      gold = s.players.map((p) => p.score.gathered[GOLD]);
      return false;
    };
    expect(run(s, 4 * MINUTE, slain, log, [], news)).toBe(true);
    expect(news.map((ev) => `${ev.what} ${ev.team}`)).toEqual(['hunt 0']);
    expect(log.map((ev) => `${ev.what} ${ev.team}`)).toEqual(['roused 0', 'slain 0']);
    expect(alive(all).length).toBeGreaterThanOrEqual(21);
    for (const army of armies) expect(army.filter((u) => u.dead || fromLair(s, u) < LAIR_R + 10).length).toBeGreaterThanOrEqual(5);
    // Every player of the team is paid the first reward (the gold a villager brought in on that tick aside).
    for (const p of s.players) {
      const paid = p.score.gathered[GOLD] - gold[p.id];
      if (p.team !== 0) expect(paid).toBe(0);
      else {
        expect(paid).toBeGreaterThanOrEqual(beastBounty(0));
        expect(paid).toBeLessThan(beastBounty(0) + 40);
      }
    }
    run(s, 5 * SECOND);
    for (const pid of team) expect(memory(s, pid)!.ids.length).toBe(0);

    // It comes back (here at once, not ten minutes on) with two and a half times the health, and worth more.
    s.beast.due = s.tick + 1;
    run(s, 2);
    beast = beastOf(s)!;
    expect(maxHpOf(s, beast)).toBe(beastHealth(UNITS[BEAST].hp, 4, 1));
    expect(beast.hp).toBe(maxHpOf(s, beast));
    expect(beastBounty(1)).toBeGreaterThan(beastBounty(0));
    // The lancers that took the first one would lose too many of themselves to this one, and the bots know it.
    expect(huntOdds(s, alive(all), beast).falls).toBe(true);
    expect(fair(huntOdds(s, alive(all), beast), 1)).toBe(false);
    const again: BeastEvent[] = [];
    expect(run(s, 12 * SECOND, () => mode(s) !== 0, again, [], news)).toBe(false);
    expect(again.length).toBe(0);
    // With four more lancers each it is within their means again, and they go.
    const more = team.map((pid) => soldiers(s, pid, 'knight', 4));
    const party = alive(all).concat(more[0], more[1], more[2], more[3]);
    expect(fair(huntOdds(s, party, beast), 1)).toBe(true);
    expect(run(s, 10 * SECOND, () => mode(s) === HUNT_MUSTER, again, [], news)).toBe(true);
    expect(run(s, 5 * MINUTE, slain, again, [], news)).toBe(true);
    expect(again.map((ev) => `${ev.what} ${ev.team}`)).toEqual(['roused 0', 'slain 0']);
    expect(s.beast.slain).toBe(2);
    for (const p of s.players) {
      const paid = p.score.gathered[GOLD] - gold[p.id];
      if (p.team !== 0) expect(paid).toBe(0);
      else {
        expect(paid).toBeGreaterThanOrEqual(beastBounty(1));
        expect(paid).toBeLessThan(beastBounty(1) + 40);
      }
    }
    expect(news.map((ev) => `${ev.what} ${ev.team}`)).toEqual(['hunt 0', 'hunt 0']);
    expect(s.rt.errors).toBe(0);
  });

  it('breaks off a fight that is lost, walks out of the ring and leaves the beast alone for a while', () => {
    const s = game([2, 0], [0, 1], CITADEL);
    const army = soldiers(s, 0, 'knight', 10);
    const beast = wake(s);
    const full = maxHpOf(s, beast);
    const log: BeastEvent[] = [];
    expect(run(s, 2 * MINUTE, () => mode(s) === HUNT_STRIKE && beast.hp < 0.85 * full, log)).toBe(true);
    expect(beast.hp).toBeGreaterThan(0.6 * full);
    // Mid-fight most of the party is gone (as if a rival's arrows had found it): three lancers do not finish a beast.
    const standing = alive(army);
    for (let i = 3; i < standing.length; i++) killEntity(s, standing[i], -1);
    expect(alive(army).length).toBe(3);
    expect(huntOdds(s, alive(army), beast).falls).toBe(false);
    const news: BeastEvent[] = [];
    expect(run(s, 2 * SECOND, () => mode(s) === 0, log, [], news)).toBe(true);
    expect(news.map((ev) => `${ev.what} ${ev.team}`)).toEqual(['off 0']);
    const m = memory(s)!;
    expect(m.ids.length).toBe(0);
    expect(m.rest - s.tick).toBeGreaterThan(3 * MINUTE);
    // The survivors are told to walk home, straight: none of them stays to be killed in the ring.
    const left = alive(army);
    expect(left.length).toBeGreaterThan(0);
    for (const u of left) expect(u.order && u.order.t === 'move' && !u.order.am).toBe(true);
    expect(run(s, 40 * SECOND, () => log.some((ev) => ev.what === 'whole'), log)).toBe(true);
    for (const u of alive(army)) expect(inLair(s, u.x, u.y)).toBe(false);
    // And it does not come back for more while it rests, though the beast is whole again.
    run(s, 2 * MINUTE, () => mode(s) !== 0, log);
    expect(mode(s)).toBe(0);
    expect(beast.hp).toBe(full);
    expect(s.rt.errors).toBe(0);
  });

  it('leaves the lair to a stronger rival, and fights a weaker one before it turns to the beast', () => {
    // Stronger: thirty enemy lancers turn up at the lair while its twenty-four gather.
    const s = game([3, 0], [0, 1]);
    const army = soldiers(s, 0, 'knight', 24);
    wake(s);
    const log: BeastEvent[] = [];
    expect(run(s, 10 * SECOND, () => mode(s) === HUNT_MUSTER, log)).toBe(true);
    const rivals = atLair(s, 1, 'knight', 30, LAIR_R + 6);
    expect(run(s, 2 * SECOND, () => mode(s) === 0, log)).toBe(true);
    expect(memory(s)!.rest - s.tick).toBeGreaterThan(MINUTE);
    run(s, 30 * SECOND, () => false, log);
    expect(log.length).toBe(0);
    expect(alive(army).length).toBe(24);
    expect(alive(rivals).length).toBe(30);
    for (const u of army) expect(fromLair(s, u)).toBeGreaterThan(LAIR_R + 10);
    // And while they stand there it does not call again.
    run(s, 3 * MINUTE, () => mode(s) !== 0, log);
    expect(mode(s)).toBe(0);
    expect(s.rt.errors).toBe(0);

    // Weaker: six enemy lancers at the lair. The party gathers, drives them off, and then goes for the beast.
    const t = game([3, 0], [0, 1]);
    const mine = soldiers(t, 0, 'knight', 24);
    const few = atLair(t, 1, 'knight', 6, LAIR_R + 6);
    wake(t);
    const tlog: BeastEvent[] = [];
    let cleared = false;
    expect(run(t, 5 * MINUTE, () => {
      if (mode(t) === HUNT_CLEAR) cleared = true;
      return t.beast.id === 0;
    }, tlog)).toBe(true);
    expect(cleared).toBe(true);
    // (One that got away is a straggler, not an army: the party does not run after it.)
    expect(alive(few).length).toBeLessThanOrEqual(1);
    expect(tlog[tlog.length - 1].what).toBe('slain');
    expect(tlog[tlog.length - 1].team).toBe(0);
    expect(alive(mine).length).toBeGreaterThanOrEqual(16);
    expect(t.rt.errors).toBe(0);
  });

  it('a Hard bot marches on an enemy team that goes for the beast; a Medium bot goes only for a beast it can take', () => {
    for (const level of [3, 2]) {
      const s = game([level, 0], [0, 1], CITADEL);
      // Twenty spearmen: the beast would cost them more than either level gives; six lancers they see off.
      const army = soldiers(s, 0, 'spearman', 20);
      const beast = wake(s);
      const mine = huntOdds(s, army, beast);
      expect(mine.lost).toBeGreaterThan(2 * beastBounty(0));
      expect(mine.lost).toBeGreaterThan(0.6 * mine.worth);
      // Six lancers are too few for the beast, which their owner has yet to find out.
      const theirs = atLair(s, 1, 'knight', 6, LAIR_R + 2);
      expect(huntOdds(s, theirs, beast).falls).toBe(false);
      expect(worth(s, army)).toBeGreaterThan(1.3 * worth(s, theirs));
      const log: BeastEvent[] = [];
      run(s, 20 * SECOND, () => mode(s) !== 0, log);
      // Enemy soldiers that only stand at the lair are not its business.
      expect(mode(s)).toBe(0);
      // They go for the beast.
      run(s, 1, () => true, log, [{ p: 1, c: { t: 'attack', ids: theirs.map((u) => u.id), id: beast.id } }]);
      expect(run(s, 20 * SECOND, () => log.some((ev) => ev.what === 'roused' && ev.team === 1), log)).toBe(true);
      const called = run(s, 20 * SECOND, () => mode(s) !== 0, log);
      // What the hunt would cost at the moment of the call (or, uncalled, at the end of the wait).
      const now = huntOdds(s, alive(army), beast);
      const reward = 2 * beastBounty(0);
      if (level === 2) {
        // Medium does not march to spoil a hunt. It comes only once the enemy has worn the beast down so far
        // that its own soldiers can take it at a price it accepts, and not a moment before.
        if (called) {
          expect(beast.hp).toBeLessThan(0.9 * maxHpOf(s, beast));
          expect(now.falls && now.lost <= 0.6 * now.worth && now.lost <= reward).toBe(true);
        } else {
          for (const u of army) expect(fromLair(s, u)).toBeGreaterThan(LAIR_R + 10);
        }
      } else {
        // Hard comes at its next look at the lair, for the enemy's sake: the beast is still beyond its means.
        expect(called).toBe(true);
        expect(mode(s)).toBe(HUNT_MUSTER);
        expect(beast.hp).toBeGreaterThan(0.8 * maxHpOf(s, beast));
        expect(now.falls && now.lost <= 0.4 * now.worth && now.lost <= 0.6 * reward).toBe(false);
        // It gathers, then falls on them: the hunters at the beast are caught between the two.
        expect(run(s, 2 * MINUTE, () => mode(s) === HUNT_CLEAR, log)).toBe(true);
        expect(run(s, 3 * MINUTE, () => alive(theirs).length <= 1, log)).toBe(true);
        // The kill is not the enemy's.
        expect(log.some((ev) => ev.what === 'slain' && ev.team === 1)).toBe(false);
      }
      expect(s.rt.errors).toBe(0);
    }
  });

  it("joins a person of its team who has begun, counting that person's soldiers with its own", () => {
    // Seat 1 is a person, seat 2 a Hard bot of the same team. The bot's eight lancers are too few by themselves.
    const s = game([0, 3, 0, 0], [0, 0, 1, 1], CITADEL);
    const bots = soldiers(s, 1, 'knight', 8);
    const beast = wake(s);
    expect(huntOdds(s, bots, beast).falls).toBe(false);
    const log: BeastEvent[] = [];
    run(s, 30 * SECOND, () => mode(s, 1) !== 0, log);
    expect(mode(s, 1)).toBe(0);
    // The person brings nine, which would win alone but dearly, and sends them at the beast.
    const people = atLair(s, 0, 'knight', 9, LAIR_R + 2);
    expect(huntOdds(s, people, beast).lost).toBeGreaterThan(0.6 * huntOdds(s, people, beast).worth);
    expect(huntOdds(s, bots.concat(people), beast).lost).toBeLessThanOrEqual(0.6 * 2 * 2 * beastBounty(0));
    // Soldiers of the person that only stand there are not counted on.
    run(s, 15 * SECOND, () => mode(s, 1) !== 0, log);
    expect(mode(s, 1)).toBe(0);
    run(s, 1, () => true, log, [{ p: 0, c: { t: 'attack', ids: people.map((u) => u.id), id: beast.id } }]);
    // No gathering now: the bot's soldiers come straight in.
    expect(run(s, 10 * SECOND, () => mode(s, 1) !== 0, log)).toBe(true);
    expect(mode(s, 1)).toBe(HUNT_STRIKE);
    expect(memory(s, 1)!.ids.length).toBe(8);
    expect(run(s, 3 * MINUTE, () => s.beast.id === 0, log)).toBe(true);
    expect(log[log.length - 1].what).toBe('slain');
    expect(log[log.length - 1].team).toBe(0);
    expect(bots.filter((u) => u.dead || fromLair(s, u) < LAIR_R + 10).length).toBe(8);
    expect(s.rt.errors).toBe(0);
  });

  it('a bot whose town is under attack stays out of the hunt', () => {
    const s = game([3, 0], [0, 1]);
    const army = soldiers(s, 0, 'knight', 24);
    wake(s);
    expect(run(s, 10 * SECOND, () => mode(s) === HUNT_MUSTER)).toBe(true);
    // Raiders at its Great Hall: eight enemy lancers, a real attack.
    const st = s.map.starts[0];
    const raiders: Entity[] = [];
    for (let i = 0; i < 8; i++) raiders.push(spawnUnit(s, 'knight', 1, st.x + 5 + (i % 4) * 0.8, st.y + 5 + Math.floor(i / 4) * 0.8));
    expect(run(s, 2 * SECOND, () => mode(s) === 0)).toBe(true);
    const m = memory(s)!;
    expect(m.out).toBe(true);
    expect(m.ids.length).toBe(0);
    // The army comes home to fight instead.
    expect(run(s, 2 * MINUTE, () => alive(raiders).length === 0)).toBe(true);
    expect(alive(army).length).toBeGreaterThan(12);
    expect(s.rt.errors).toBe(0);
  });

  it('leave a match without the beast alone, wait for a sleeping one, and play the same from a snapshot taken during a hunt', () => {
    // No wilds: the bots never even make room for the memory.
    const off = game([3, 0], [0, 1], CROWN, false);
    soldiers(off, 0, 'knight', 24);
    for (let i = 0; i < 2 * MINUTE; i++) step(off, []);
    expect(off.players[0].aiState).toBeTruthy();
    expect(memory(off)).toBeUndefined();
    expect(off.rt.errors).toBe(0);
    // Asleep: nothing to decide yet.
    const asleep = game([3, 0], [0, 1]);
    const idle = soldiers(asleep, 0, 'knight', 24);
    for (let i = 0; i < 2 * MINUTE; i++) step(asleep, []);
    expect(memory(asleep)).toBeUndefined();
    for (const u of idle) expect(fromLair(asleep, u)).toBeGreaterThan(LAIR_R + 10);

    const make = () => {
      const s = game([2, 0], [0, 1], CITADEL);
      soldiers(s, 0, 'knight', 10);
      wake(s);
      return s;
    };
    const one = make();
    const two = make();
    // A snapshot from the walk to the muster point, and one from the middle of the fight.
    for (const at of [HUNT_MUSTER, HUNT_STRIKE]) {
      expect(run(one, 2 * MINUTE, () => mode(one) === at && one.tick % 7 === 3 && (at === HUNT_MUSTER || one.beast.hurt > 0))).toBe(true);
      run(two, one.tick - two.tick);
      expect(hashState(two)).toBe(hashState(one));
      const copy = deserializeState(serializeState(one));
      expect(hashState(copy)).toBe(hashState(one));
      run(one, 30 * SECOND);
      run(copy, 30 * SECOND);
      run(two, 30 * SECOND);
      expect(hashState(copy)).toBe(hashState(one));
      expect(hashState(two)).toBe(hashState(one));
      expect(one.rt.errors + copy.rt.errors).toBe(0);
    }
  });

  it('give soldiers on a hunt no other orders: one walk to the muster point, one order to attack', () => {
    const s = game([3, 0], [0, 1]);
    const army = soldiers(s, 0, 'knight', 24);
    const beast = wake(s);
    const last = new Map<number, unknown>();
    const moves = new Map<number, number>();
    const attacks = new Map<number, number>();
    let elsewhere = 0;
    for (let i = 0; i < 3 * MINUTE && s.beast.id !== 0; i++) {
      step(s, []);
      const m = memory(s);
      if (!m || m.mode === 0) continue;
      for (const u of army) {
        const o = u.order;
        if (!o || o === last.get(u.id)) continue;
        last.set(u.id, o);
        if (o.t === 'move') {
          moves.set(u.id, (moves.get(u.id) ?? 0) + 1);
          // (A group that is sent to a point lines up round it: each soldier has its own spot a few tiles from it.)
          if ((o.x - m.mx) * (o.x - m.mx) + (o.y - m.my) * (o.y - m.my) > 5 * 5) elsewhere++;
        } else if (o.t === 'attack' && o.id === beast.id) attacks.set(u.id, (attacks.get(u.id) ?? 0) + 1);
        else elsewhere++;
      }
    }
    expect(s.beast.id).toBe(0);
    expect(moves.size).toBe(24);
    expect(attacks.size).toBe(24);
    for (const n of moves.values()) expect(n).toBeLessThanOrEqual(2);
    for (const n of attacks.values()) expect(n).toBeLessThanOrEqual(2);
    expect(elsewhere).toBe(0);
    expect(s.rt.errors).toBe(0);
  });
});

describe("the arithmetic of a hunt (huntOdds) against real fights", () => {
  // The bots decide on this estimate, so it has to be near the truth: every army below is sent at the beast in
  // the arena, and the estimate made just before the order must call the outcome and come close on the price.
  // [the army, its units, its age, its upgrades, the largest team of the beast's match (4 unless given), the
  // times the beast has fallen before (0 unless given), the level of the army's hero if it has one]
  const ARMIES: [string, Record<string, number>, number, 'none' | 'all', number?, number?, number?][] = [
    ['20 militia, Banner Age', { militia: 20 }, 1, 'none'],
    ['40 militia, Banner Age', { militia: 40 }, 1, 'none'],
    ['30 archers, Banner Age', { archer: 30 }, 1, 'none'],
    ['30 militia and 30 archers, Banner Age', { militia: 30, archer: 30 }, 1, 'none'],
    ['20 outriders, Banner Age', { scout: 20 }, 1, 'none'],
    ['20 militia, Citadel Age, upgraded', { militia: 20 }, 2, 'all'],
    ['20 lancers, Citadel Age, upgraded', { knight: 20 }, 2, 'all'],
    ['10 lancers, Citadel Age', { knight: 10 }, 2, 'none'],
    ['40 archers, Citadel Age, upgraded', { archer: 40 }, 2, 'all'],
    ['15 militia and 30 archers, Citadel Age, upgraded', { militia: 15, archer: 30 }, 2, 'all'],
    ['25 militia and 25 archers, Crown Age, upgraded', { militia: 25, archer: 25 }, 3, 'all'],
    ['20 lancers, Crown Age, upgraded', { knight: 20 }, 3, 'all'],
    // The smaller beasts of smaller matches.
    ["a duel's beast: 15 militia, Banner Age", { militia: 15 }, 1, 'none', 1],
    ["a duel's beast: 10 lancers, Citadel Age", { knight: 10 }, 2, 'none', 1],
    ["a duel's beast: 10 militia and 10 archers, Citadel Age, upgraded", { militia: 10, archer: 10 }, 2, 'all', 1],
    ["a 2v2's beast: 30 militia, Banner Age", { militia: 30 }, 1, 'none', 2],
    ["a 2v2's beast: 14 lancers, Citadel Age", { knight: 14 }, 2, 'none', 2],
    // The tougher beasts that return.
    ['the second beast of a 4v4: 20 lancers, Crown Age, upgraded', { knight: 20 }, 3, 'all', 4, 1],
    ['the second beast of a 4v4: 50 militia and 50 archers, Crown Age, upgraded', { militia: 50, archer: 50 }, 3, 'all', 4, 1],
    ['the third beast of a 4v4: 100 militia and 100 archers, Crown Age, upgraded', { militia: 100, archer: 100 }, 3, 'all', 4, 2],
    // In a match with heroes a bot's hero is one of the party, at the numbers its level gives it. (What its
    // aura does for the others is not in the estimate: that errs on the side of staying at home.)
    ['30 militia with an Oathblade of level 4, Citadel Age, upgraded', { militia: 30, oathblade: 1 }, 2, 'all', 4, 0, 4],
    ['30 militia with a Bulwark of level 4, Citadel Age, upgraded', { militia: 30, bulwark: 1 }, 2, 'all', 4, 0, 4],
    ['15 militia and 25 archers with a Farshot of level 6, Crown Age, upgraded', { militia: 15, archer: 25, farshot: 1 }, 3, 'all', 4, 0, 6],
    ["a duel's beast: 12 militia with a Wayseer of level 2, Banner Age", { militia: 12, wayseer: 1 }, 1, 'none', 1, 0, 2],
    ["a 2v2's beast: 20 militia with a Wayseer of level 4, Citadel Age, upgraded", { militia: 20, wayseer: 1 }, 2, 'all', 2, 0, 4],
    // No hero brings the beast down alone, not even the smallest beast and the toughest hero at its last level.
    ["a duel's beast: a Bulwark of level 8 alone", { bulwark: 1 }, 3, 'all', 1, 0, 8],
    ["a duel's beast: an Oathblade of level 8 alone", { oathblade: 1 }, 3, 'all', 1, 0, 8],
  ];
  for (const [name, units, age, techs, size, falls, level] of ARMIES) {
    it(name, () => {
      let odds: Odds | null = null;
      const real = beastFight({ units, age, techs, level }, { size, falls, maxSeconds: level && Object.keys(units).length === 1 ? 600 : undefined, onStart: (s, army, beast) => { odds = huntOdds(s, army, beast); } });
      const est = odds as unknown as Odds;
      expect(est.falls).toBe(real.slain);
      expect(est.worth).toBe(real.value);
      if (real.slain) {
        // The price: within twelve points of the army's value.
        expect(Math.abs(est.lost - real.valueLost) / real.value).toBeLessThanOrEqual(0.12);
        // And the time, within a third (the walk into the ring is not in the estimate).
        expect(Math.abs(est.secs - real.seconds) / real.seconds).toBeLessThanOrEqual(0.34);
      } else {
        expect(est.lost).toBe(est.worth);
      }
    });
  }
});
