// What a bot of the standard game does about an enemy's hero (heroes.ts): its soldiers turn on one that
// they can bring down. Called from think() in ai.ts at the end of its army control, so that it has the
// last word over the soldiers it takes.
//
// A hero that falls is gone for minutes, and whoever felled it learns from it: that is what a hero risks
// in a fight, and what its player has to look out for. A soldier strikes at whatever stands nearest to it,
// so until there was this file a bot felled a hero only where the hero was that: one that stood a step
// behind a spearman with a tenth of its health left was as safe from a bot as it would be at home. A
// person picks it out, and so does a bot now:
//
//   - The call. At every decision the bot looks at each hero of the enemy that soldiers of its army can get
//     at, adds up what their blows take from it in a second (its armour, and the auras over both, counted
//     as the game counts them), and divides the health the hero has left by that. If it would be down
//     within FellPlay.secs seconds, those soldiers are told to attack it. So a hero that is whole and
//     stands among its own is left to the fight, and one that is hurt, or has come within reach of an
//     army, is not.
//   - Who goes. Archers that have it in range or a step from it; blades that are a few steps from it, and
//     no more of them than can stand round one hero (FRONT); riders from further off, because they catch
//     what walks away. Soldiers of its allies that are already at the hero are counted, and left to their
//     players. Nobody is turned round who is walking off from something, no ram goes, and no engine that
//     throws stones into a press. An archer of a Brutal bot that steps away from a blade between two shots
//     (kiteRanged() in ai.ts) is in the fight all the same: it is counted, it finishes its step, and its
//     next shot is at the hero.
//   - How long. The soldiers stay on the hero while the arithmetic holds, with some slack (KEEP), and one
//     of them that the hero has left behind (LEASH) is let go. A hunt that has not brought the hero down
//     in LONG times the seconds it gave itself is called off, and that hero is left alone for REST
//     seconds: one that has got away has got away, and nobody follows it into its town.
//
// A soldier that is let go has no order: it strikes at what is nearest again, and the army control has it
// back at its next decision (a soldier of a wave marches on, one at home walks to the rally point).
//
// The rule of the house holds here too: a bot acts only through the commands a player has, and decides
// from what every player can see: a hero's health and level are public, and so is who stands near it. It
// needs no random numbers.
//
// Keepfall has no heroes, and think() is not called there. In a match without heroes this file does
// nothing, not even make room for its memory (see fellDuty()).

import { K_UNIT, TICK_RATE } from './constants';
import type { Command } from './commands';
import { canReach, reachOf, targetDist } from './combat';
import { heroHas, UNBOWED_SHARE, UNITS, UnitDef } from './defs';
import { auraDamage, heroOf } from './heroes';
import { areEnemies, CELL, classesOfEntity, Entity, GameState, maxHpOf, Player, statsOf } from './state';
import type { AIState } from './ai';

/** A bot's memory of the hero its soldiers are after: plain data in Player.aiState (hashed, in snapshots), created the first time it sends them at one. */
export interface FellMemory {
  /** The enemy hero its soldiers are after: the hero's entity (0: none) ... */
  id: number;
  /** ... the soldiers that are after it ... */
  ids: number[];
  /** ... and the tick the first of them were sent. */
  since: number;
  /** The hero it last called a hunt off from (its entity), and the tick until which it leaves that one alone. */
  gone: number;
  until: number;
  /**
   * A switch for experiments that the game never sets: this bot's soldiers strike at whatever stands
   * nearest, as every bot's did before there was this file (scripts/ladder.ts, herohunt=).
   */
  off?: boolean;
}

/** How each level goes after an enemy's hero, by Player.ai (1 Easy .. 4 Brutal). */
interface FellPlay {
  /** Its soldiers turn on a hero that they would bring down within this many seconds. */
  secs: number;
}

const PLAY: (FellPlay | null)[] = [
  null,
  // Easy never picks a hero out: its soldiers strike at whatever stands nearest, and fell a hero only where it is that.
  null,
  // Medium finishes a hero that is nearly down.
  { secs: 3 },
  // Hard and Brutal also turn on one that a few volleys would bring down.
  { secs: 5 },
  { secs: 6 },
];

/** Does a bot of this level (Player.ai) send its soldiers at an enemy's hero at all? */
export function fellsHeroes(level: number): boolean {
  return !!PLAY[level];
}

/** The seconds within which a bot of this level wants a hero down before it sends its soldiers at it (0: it never does). */
export function fellSecs(level: number): number {
  return PLAY[level]?.secs ?? 0;
}

/** Archers go for a hero that is within their range, or this many tiles outside it ... */
const SHOT = 1;
/** ... blades for one that is this many tiles beyond their reach ... */
const STEP = 2.5;
/** ... and riders from this far: a rider is a blade this many times as fast as the hero, and catches it when it walks away. */
const RIDE = 6;
const FASTER = 1.25;
/** A soldier that is after the hero stays on it until the hero is this much further off than that. */
const LEASH = 2;
/**
 * No more blades than this get at one hero at a time: the rest of the press stands behind them. (Set against
 * real fights, as the whole of the arithmetic is: see its test. Three blades all strike; of six, of ten and of
 * sixteen that come at a hero from one side, between four and six do at any one time.)
 */
const FRONT = 5;
/** A hunt goes on while the arithmetic says that the hero falls within this many times the seconds that began it ... */
const KEEP = 1.5;
/** ... and for this many times those seconds at the most ... */
const LONG = 2.5;
/** ... and a hero that it was called off from for that is left alone for this many seconds. */
const REST = 10;
/** Soldiers of its allies that are at the hero are looked for within this many tiles of it. */
const ALLIES = 9;

const NONE: number[] = [];
const NOBODY: Entity[] = [];

/** A memory with the experiments' switch thrown: the bot that has it never sends its soldiers at a hero (FellMemory.off). */
export function noFell(): FellMemory {
  return { id: 0, ids: [], since: 0, gone: 0, until: 0, off: true };
}

/**
 * Soldiers that go for a hero: no rams (they cannot fight one), and no engines that throw stones into a
 * press. A bot's own hero goes whatever it fights with: its bolts burst, but it is no engine.
 */
const usable = (def: UnitDef): boolean => !def.onlyBuildings && (def.hero === true || !(def.splash > 0)) && def.atk > 0 && !def.canGather;

/** What soldier `u` takes from hero `h` in a second while it is at it: applyDamage() in combat.ts, by its rules. */
function bite(state: GameState, u: Entity, h: Entity): number {
  const def = UNITS[u.type];
  const us = statsOf(state, u);
  const hs = statsOf(state, h);
  const cls = classesOfEntity(h);
  let hit = us.atk + u.rank;
  for (const c in us.bonus) if (cls.indexOf(c) >= 0) hit += us.bonus[c];
  hit = Math.max(1, hit - (def.atkType === 'melee' ? hs.armorM : def.atkType === 'pierce' ? hs.armorP : 0));
  if (state.rt.auras.length > 0) hit = auraDamage(state, u.id, u.owner, h, hit);
  return hit / (us.reload + def.windup);
}

/** Is soldier `u` after hero `h` on a player's word (the bot's, when it is its own soldier), and not because the hero happened to stand nearest? */
const sent = (u: Entity, h: Entity): boolean => !!u.order && u.order.t === 'attack' && u.order.id === h.id && !u.order.auto;

/**
 * Can soldier `u` get at hero `h`: is the hero in its range, or near enough to walk up to (see SHOT, STEP and
 * RIDE)? `more` is added to that for a soldier that is after the hero already.
 */
function reaches(state: GameState, u: Entity, h: Entity, more: number): boolean {
  const def = UNITS[u.type];
  const us = statsOf(state, u);
  const d = targetDist(u, h);
  if (def.range > 0) {
    if (d > us.range + SHOT + more || d < def.minRange) return false;
  } else if (d > reachOf(def, us, h) + (us.speed >= statsOf(state, h).speed * FASTER ? RIDE : STEP) + more) {
    return false;
  }
  // (Walls: a hero behind one is out of a blade's reach, however near it stands.)
  return !(state.rt.walls > 0 && !canReach(state, u, def, us, h));
}

/** A hunt as the arithmetic has it: the bot's own soldiers that can get at the hero, and the seconds the hero stands (1e18: for ever). */
export interface FellOdds {
  party: Entity[];
  secs: number;
}

/**
 * The arithmetic of a hunt, on what every player can see: the soldiers of `army` (player `pid`'s) that can
 * get at hero `h`, and how long the hero stands if all of them, and the soldiers of `pid`'s allies that are
 * at it already, strike at it and at nothing else. Every soldier deals what its weapon does to the hero's
 * armour, as often as it strikes; of the blades only the FRONT nearest count, because no more get at one
 * hero; and a hero that mends in a fight (the Bulwark's Unbowed) has that back every second. `hunt` lists
 * the soldiers that the bot has after this hero already (they are held to it a little longer: LEASH), and
 * `kite` its archers that are stepping away from a blade between two shots (they shoot again from where
 * that step takes them).
 */
export function fellOdds(state: GameState, pid: number, h: Entity, army: Entity[], hunt: number[] = NONE, kite: number[] = NONE): FellOdds {
  const rt = state.rt;
  const party: Entity[] = [];
  let shots = 0; // what the shooters take from it in a second
  const blades: { d: number; id: number; dps: number }[] = [];
  for (const u of army) {
    if (u.dead || u.k !== K_UNIT) continue;
    const def = UNITS[u.type];
    if (!usable(def)) continue;
    const o = u.order;
    const on = !!o && o.t === 'attack' && o.id === h.id;
    const steps = !!o && o.t === 'move' && !o.am && kite.indexOf(u.id) >= 0;
    if (!on && !steps && o) {
      // A soldier that is walking off is not turned round, and one that was told to attack something else
      // keeps to that.
      if (o.t === 'move' && !o.am) continue;
      if (o.t === 'attack' && !o.auto) continue;
    }
    if (!reaches(state, u, h, steps || (on && hunt.indexOf(u.id) >= 0) ? LEASH : 0)) continue;
    party.push(u);
    if (def.range > 0) shots += bite(state, u, h);
    else blades.push({ d: targetDist(u, h), id: u.id, dps: bite(state, u, h) });
  }
  if (party.length === 0) return { party, secs: 1e18 };
  // Its allies' soldiers that are at the hero already.
  const team = rt.teams[pid];
  const cx0 = Math.max(0, Math.floor((h.x - ALLIES) / CELL));
  const cy0 = Math.max(0, Math.floor((h.y - ALLIES) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((h.x + ALLIES) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((h.y + ALLIES) / CELL));
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const u = cell[i];
        if (u.dead || u.k !== K_UNIT || u.owner < 0 || u.owner === pid || rt.teams[u.owner] !== team) continue;
        const o = u.order;
        if (!o || o.t !== 'attack' || o.id !== h.id) continue;
        const def = UNITS[u.type];
        if (!usable(def) || !reaches(state, u, h, 0)) continue;
        if (def.range > 0) shots += bite(state, u, h);
        else blades.push({ d: targetDist(u, h), id: u.id, dps: bite(state, u, h) });
      }
    }
  }
  blades.sort((a, b) => a.d - b.d || a.id - b.id);
  let dps = shots;
  for (let i = 0; i < blades.length && i < FRONT; i++) dps += blades[i].dps;
  // (What the hero mends while they are at it: updateHeroes() in heroes.ts.)
  const hs = h.owner >= 0 ? state.players[h.owner].hero : null;
  if (hs && heroHas(hs.cls, hs.level, 'unbowed')) dps -= Math.max(1, Math.round(maxHpOf(state, h) * UNBOWED_SHARE));
  return { party, secs: dps > 0 ? h.hp / dps : 1e18 };
}

/**
 * The part of a bot's army control that is about the enemy's heroes. In a match without heroes, or for a
 * level that never picks a hero out, it returns at once and touches nothing. `army` are the bot's soldiers
 * that it has in hand: none that is on a job of its own (a camp, the hunt of the beast, a waystone), and not
 * a hero that it has taken out of the army. `cmd` applies a command for the bot's player.
 */
export function fellDuty(state: GameState, p: Player, ai: AIState, army: Entity[], cmd: (c: Command) => void): void {
  const rt = state.rt;
  if (!rt.heroic) return;
  const play = PLAY[p.ai];
  if (!play) return;
  let mem = ai.fell;
  if (mem && mem.off) return;
  const pid = p.id;
  const tick = state.tick;

  /** The soldiers of the hunt that are still on the hero because the bot sent them: they are let go. */
  const release = (m: FellMemory, keep: Entity[]): void => {
    const h = rt.byId.get(m.id);
    const ids: number[] = [];
    if (h && !h.dead) {
      for (const id of m.ids) {
        const u = rt.byId.get(id);
        if (u && !u.dead && u.owner === pid && sent(u, h) && keep.indexOf(u) < 0) ids.push(id);
      }
    }
    if (ids.length > 0) cmd({ t: 'stop', ids });
  };

  // ---- The hunt that is on: does it still hold?
  let best: Entity | null = null;
  let party: Entity[] = NOBODY;
  if (mem && mem.id !== 0) {
    const h = rt.byId.get(mem.id);
    if (!h || h.dead) {
      // (Down, and the orders of the soldiers that were at it ended with it.)
      mem.id = 0;
      mem.ids = [];
    } else if (tick - mem.since > play.secs * LONG * TICK_RATE) {
      // It has got away: no more of this, and not again at once.
      release(mem, NOBODY);
      mem.gone = mem.id;
      mem.until = tick + REST * TICK_RATE;
      mem.id = 0;
      mem.ids = [];
    } else {
      const odds = fellOdds(state, pid, h, army, mem.ids, ai.kite);
      if (odds.secs <= play.secs * KEEP) {
        best = h;
        party = odds.party;
      } else {
        release(mem, NOBODY);
        mem.id = 0;
        mem.ids = [];
      }
    }
  }

  // ---- No hunt: is there a hero that its soldiers can bring down? The one that would be down first.
  if (!best) {
    let least = play.secs;
    for (const q of state.players) {
      if (!areEnemies(state, pid, q.id)) continue;
      const h = heroOf(state, q.id);
      if (!h || (mem && mem.gone === h.id && tick < mem.until)) continue;
      const odds = fellOdds(state, pid, h, army, NONE, ai.kite);
      if (odds.secs > least || (best && odds.secs === least)) continue;
      best = h;
      least = odds.secs;
      party = odds.party;
    }
    if (!best) return;
    if (!mem) mem = ai.fell = { id: 0, ids: [], since: 0, gone: 0, until: 0 };
    mem.id = best.id;
    mem.since = tick;
    mem.ids = [];
  }

  // ---- The soldiers that can get at it are sent, and the ones that no longer can are let go.
  const m = mem as FellMemory;
  release(m, party);
  const go: number[] = [];
  const ids: number[] = [];
  for (const u of party) {
    ids.push(u.id);
    const o = u.order;
    // (A soldier that is at the hero already, of its own accord, needs no telling. And an archer that is
    // stepping away between two shots finishes its step: kiteRanged() turns it on the hero after.)
    if (o && o.t === 'move' && !o.am) continue;
    if (!o || o.t !== 'attack' || o.id !== best.id) go.push(u.id);
  }
  if (go.length > 0) cmd({ t: 'attack', ids: go, id: best.id });
  m.ids = ids;
}
