// What a bot of the standard game does for its hero (heroes.ts). Called from think() in ai.ts at the start
// of its army control; a hero that it has taken out of the army is left out of the rest of that section,
// and of the camp, the hunt and the waystones, until it is back.
//
// A hero that falls is gone for minutes, and whoever felled it learns from it. Led as one more soldier, a
// bot's hero fell three times in a match, and nearly always in the same way: it stood against more than it
// could, most often in the enemy's town with few of its own side near, where it had come before its
// soldiers (an Oathblade or a Farshot is quicker than anyone on foot) or stayed after them, and it lost
// three quarters of its health in its last ten seconds (docs/BALANCE.md, "Bots that look after their
// hero"). So most of this file is about where the hero stands when a fight begins, and the rest about
// getting it out in time:
//
//   - CARE_WAIT, on the march. A hero that marches with an attack wave and has got LEAD tiles nearer the
//     goal than the middle of the wave stops, and goes on with the wave once that has come up.
//   - CARE_REAR, in a fight. While an enemy soldier is within ENGAGE tiles and it has soldiers of its team
//     round it, the first blows are theirs. A hero that shoots keeps behind their middle for the whole of
//     the fight, as far back as it can be and still reach the enemy over their heads, and shoots at what
//     it reaches from there (stance: hold). A hero with a blade fights where its soldiers fight: it keeps
//     to their middle until some of their blades are at the enemy (MET), goes in with them, and comes back
//     to their middle when the blades are no longer at the enemy.
//   - CARE_AWAY, outmatched. The bot adds up what stands within LOOK tiles of the hero: the enemy's soldiers
//     and the towers that reach it, and its own team's with the hero itself. If the enemy's are worth
//     CarePlay.odds times its own, the hero walks off towards home, whatever its health, until they are
//     LOOK tiles behind it. There it stands and watches them from a little further off (WATCH), and it is
//     a soldier again when they have gone, or when its own side has come up and the odds are fair.
//   - CARE_HURT. The hero leaves the army once it is down to a share of its health (CarePlay.leave), or
//     sooner: once the blows of the last moments would bring it down within seconds (CarePlay.secs), because
//     against an army a share of its health is too late. What it does then depends on what is near it.
//     From what is too much for it with the health it has left, it walks: only to the far side of its own
//     soldiers if they hold the enemy there, and home if they do not. What is no match for it even now (a
//     lone rider that would follow it all the way home) it fights where it stands. And where nothing is
//     near it stops and mends, which a hero out of a fight does by itself (heroes.ts): a step out of the
//     ring is enough at a camp or at the lair. Mended to CarePlay.back it is a soldier again.
//
// While it is out the hero stands its ground (stance: defensive): it strikes back at what comes at it and
// goes after nothing. Back in the army it has the stance it had before.
//
// Home is where a hero that walks off is going, and where one that has fallen comes back. So the last rule
// is about a home that is no longer one: a town that the enemy holds (held(): their soldiers there are
// worth more than everything its own team has there, soldiers and the buildings that shoot). A hero that
// would go home to such a town goes to a refuge instead: the nearest Great Hall of its team whose town the
// enemy does not hold, an ally's or a second one of its own. It stays there, out of the army, until its
// town is free, because a soldier would be walked straight back to the rally point; and it takes another
// if the enemy comes for that one too. With no such hall there is nowhere further to go: at home it goes
// to the far side of its own Great Hall from the enemy.
//
// The rule of the house holds here too: a bot acts only through the commands a player has, and decides from
// what every player can see. It needs no random numbers.
//
// Keepfall has no heroes, and think() is not called there. In a match without heroes this file does nothing,
// not even make room for its memory (see heroDuty()).

import { ACT_ATTACK, CAMP_R, FOOD, GOLD, K_BUILDING, K_UNIT, LAIR_R, TICK_RATE, WOOD } from './constants';
import type { Command } from './commands';
import { BUILDINGS, UNITS } from './defs';
import { dist } from './dmath';
import { heroOf } from './heroes';
import {
  areEnemies, CELL, ensureRegions, Entity, GameState, maxHpOf, nearestFreeTile, Player, STANCE_AGGRESSIVE, STANCE_DEFENSIVE, STANCE_HOLD,
  viewTeam,
} from './state';
import { DEFENSIVE_LEASH, isWalkBack } from './units';
import { campGuards } from './wilds';
import type { AIState } from './ai';

/** A bot's memory of its care for its hero: plain data in Player.aiState (hashed, in snapshots), created at its first decision with a hero on the map. */
export interface HeroCare {
  /**
   * Why the hero is out of its army: CARE_NONE it is not, CARE_HURT it is mending, CARE_AWAY it has left a
   * place where the enemy has the numbers, CARE_WAIT it has got ahead of the wave it marches with, CARE_REAR
   * it keeps behind its own soldiers in a fight.
   */
  out: number;
  /** The hero's health when the bot last looked at it, and the tick it looked (0: it has not, since the hero came back). */
  hp: number;
  t: number;
  /** What the hero has been losing a second of late: its losses from one look to the next, smoothed over WINDOW seconds. */
  rate: number;
  /** The tick of the last look that found its health down. */
  hit: number;
  /** CARE_WAIT: where the wave it waits for is going, and the tick it began to wait. */
  tx: number;
  ty: number;
  since: number;
  /** The stance the hero had when it was taken out: it has it again when it is back. */
  stance: number;
  /**
   * Its refuge: the Great Hall of its team that the hero has gone to because the enemy holds its own town
   * (the hall's entity; 0: it has none). While it has one it is out of the army.
   */
  ref: number;
  /**
   * A switch for experiments that the game never sets: this bot leads its hero as one more soldier, as
   * every bot did before there was this file (scripts/ladder.ts, herocare=).
   */
  off?: boolean;
  /**
   * A second switch for experiments that the game never sets: this bot's hero knows no refuge. With the
   * enemy in its town it goes to the far side of its own Great Hall, whoever holds the town, as every
   * bot's did before there was the rule (scripts/ladder.ts, herorefuge=).
   */
  stay?: boolean;
}

export const CARE_NONE = 0;
export const CARE_HURT = 1;
export const CARE_AWAY = 2;
export const CARE_WAIT = 3;
export const CARE_REAR = 4;

/** How each level looks after its hero, by Player.ai (1 Easy .. 4 Brutal). */
interface CarePlay {
  /** The hero leaves a fight once it is down to this share of its health ... */
  leave: number;
  /** ... or once the blows of the last moments would bring it down within this many seconds ... */
  secs: number;
  /** ... and is one of the army again once it has mended to this share. */
  back: number;
  /** It also leaves a place where the enemy near it is worth this many times its own team's soldiers there, itself among them. */
  odds: number;
}

const PLAY: (CarePlay | null)[] = [
  null,
  // Easy leads its hero as one more soldier: it stays to the end of every fight, and falls with it.
  null,
  // Medium does all of it, a little late: its hero takes more before it is called out, and turns round
  // only from twice what stands with it.
  { leave: 0.35, secs: 5, back: 0.75, odds: 2 },
  // Hard and Brutal weigh up a fight before they take it, and so does their hero.
  { leave: 0.35, secs: 7, back: 0.8, odds: 1.25 },
  { leave: 0.4, secs: 8, back: 0.85, odds: 1.25 },
];

/** Does a bot of this level (Player.ai) look after its hero at all? */
export function caresForHero(level: number): boolean {
  return !!PLAY[level];
}

/** What stands within this many tiles of the hero is "near it" ... */
const LOOK = 15;
/** ... and within this many for a hero that has left a place where it was outmatched: it looks back from where it stopped. */
const WATCH = 22;
/** What a tower or a Great Hall that shoots counts as, in army value: the enemy's that reach the hero, its own team's that cover it (Level.fort in ai.ts). */
const FORT = 250;
/** A building that shoots reaches the hero, or covers it, once the hero is within its range and this much more. */
const FORT_REACH = 2;
/** The hero's losses are smoothed over this many seconds. */
const WINDOW = 1.5;

/** A hurt hero is back only after this many seconds without a loss. */
const QUIET = 3;
/** A hurt hero stops to mend once no enemy soldier is within this many tiles of it. */
const SAFE = 11;
/** It walks off only from an enemy worth more than this share of what it is worth itself with the health it has left; a weaker one it fights where it stands. */
const FIGHT = 0.5;
/** While its team's soldiers near it are worth this many times the enemy there, it only steps behind them ... */
const HOLD = 1;
/** ... this many tiles beyond their middle, on the side away from the enemy. Otherwise it walks home. */
const BACK = 6;

/** A hero that left because it was outmatched comes back once the enemy is down to this share of what sent it away. */
const EASE = 0.8;
/** Within this many tiles of its hall the hero is at home ... */
const AT_HOME = 26;
/** ... and with the enemy there it goes this far beyond the hall, on the side away from them. */
const BEHIND = 12;
/** A hero that is back goes straight to its bot's attack wave if that is within this many tiles. */
const JOIN = 40;
/** What stands within this many tiles of a Great Hall is in its town ... */
const TOWN = 20;
/** ... and the enemy holds a town only with soldiers worth this much at the least: a scout and a straggler hold nothing (RAID_WORTH in ai.ts). */
const RAID = 350;
/** At its refuge the hero stands this many tiles from the middle of the hall, on the side it came from. */
const BESIDE = 5;

/** On the march with a wave the hero waits once it is this many tiles nearer the goal than the middle of the wave ... */
const LEAD = 4;
/** ... until the middle of the wave is within this many tiles of being level with it ... */
const LEVEL = 1;
/** ... or this many seconds have passed. */
const WAIT_MAX = 40;
/** A wave of fewer soldiers than this is not waited for. */
const WAVE_MIN = 3;

/** A fight is on near the hero once an enemy soldier is within this many tiles of it, and until none is within ENGAGED ... */
const ENGAGE = 10;
const ENGAGED = 13;
/** ... and it has soldiers to stand behind while this many of its team are within BAND tiles of it. */
const REAR_MIN = 3;
const BAND = 9;
/** A hero that shoots keeps this many tiles behind the middle of those soldiers at the least ... */
const REAR = 2;
/** ... and, once they are at the enemy, as far behind it as leaves the enemy's middle this much inside its range. */
const REAR_REACH = 2;
/** It is put back in its place once it stands this much nearer the enemy than that, or this much further from it. */
const REAR_SLACK = 1.5;
const REAR_FAR = 1;
/** A hero with a blade keeps to the middle of them while fewer than this share of the blades among them (two, if there are two) are at the enemy. */
const MET = 0.15;

/** Standing this close to where it was sent, the hero has arrived (THERE_REAR: at its place behind its soldiers) ... */
const THERE = 2;
const THERE_REAR = 1;
/** ... and an order that leads this close to it is the same order. */
const SAME = 3;

/** Where a hero that is out is sent: home, to the far side of its team's soldiers, or to its place behind them in a fight. */
const GO_HOME = 1;
const GO_BEHIND = 2;
const GO_REAR = 3;

const worthOf = (state: GameState, u: Entity): number => {
  const c = state.rt.stats[u.owner].types[u.type].cost;
  return c[FOOD] + c[WOOD] + c[GOLD];
};

/** Does the point lie in a ring of the wilds that has something in it to fight: a camp with guards, the lair of a beast that is awake? */
function onWildGround(state: GameState, x: number, y: number): boolean {
  const b = state.beast;
  if (b && b.on && b.id !== 0 && b.due === 0) {
    const r = LAIR_R + 1;
    if ((x - b.x) * (x - b.x) + (y - b.y) * (y - b.y) <= r * r) return true;
  }
  const camps = state.camps;
  if (camps) {
    const r = CAMP_R + 1;
    for (let c = 0; c < camps.length; c++) {
      const camp = camps[c];
      if ((x - camp.x) * (x - camp.x) + (y - camp.y) * (y - camp.y) <= r * r && campGuards(camp) > 0) return true;
    }
  }
  return false;
}

/**
 * Does the enemy hold the town round (x, y), as player `pid` sees it? It does when its soldiers within TOWN
 * tiles of that point are worth RAID at the least, and more than `odds` times what `pid`'s team has there:
 * its soldiers, and FORT for every building of its that shoots. `skip` (the hero that asks) is not counted.
 */
function held(state: GameState, pid: number, x: number, y: number, odds: number, skip: Entity): boolean {
  const rt = state.rt;
  const team = rt.teams[pid];
  let foe = 0;
  let own = 0;
  const cx0 = Math.max(0, Math.floor((x - TOWN) / CELL));
  const cy0 = Math.max(0, Math.floor((y - TOWN) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((x + TOWN) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((y + TOWN) / CELL));
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const u = cell[i];
        if (u.dead || u.owner < 0 || u === skip) continue;
        const ours = rt.teams[u.owner] === team;
        if (!ours && !areEnemies(state, pid, u.owner)) continue;
        const dx = u.x - x;
        const dy = u.y - y;
        if (dx * dx + dy * dy > TOWN * TOWN) continue;
        if (u.k === K_UNIT) {
          const def = UNITS[u.type];
          if (def.canGather || def.atk <= 0 || def.onlyBuildings) continue;
          if (ours) own += worthOf(state, u);
          else foe += worthOf(state, u);
        } else if (ours && u.k === K_BUILDING && u.built && (BUILDINGS[u.type].atk ?? 0) > 0) {
          own += FORT;
        }
      }
    }
  }
  return foe >= RAID && foe > odds * own;
}

/**
 * A refuge for the hero `e` of player `pid`, whose own town, round (homeX, homeY), the enemy holds: the
 * finished Great Hall of its team that is nearest to it and whose town the enemy does not hold. It keeps
 * the one it has (`ref`) while that is so. Undefined: there is none.
 */
function refuge(state: GameState, pid: number, e: Entity, homeX: number, homeY: number, odds: number, ref: number): Entity | undefined {
  const rt = state.rt;
  const team = rt.teams[pid];
  const ok = (b: Entity | undefined): b is Entity => !!b && !b.dead && b.k === K_BUILDING && b.type === 'hall' && b.built && b.owner >= 0
    && rt.teams[b.owner] === team && dist(b.x, b.y, homeX, homeY) >= TOWN && !held(state, pid, b.x, b.y, odds, e);
  const has = ref !== 0 ? rt.byId.get(ref) : undefined;
  if (ok(has)) return has;
  let best: Entity | undefined;
  let bestD = 1e18;
  for (const b of state.ents) {
    // (The nearest first: the towns of the ones further off are not looked at.)
    if (b.k !== K_BUILDING || b.type !== 'hall' || b.dead) continue;
    const d = dist(b.x, b.y, e.x, e.y);
    if (d >= bestD || !ok(b)) continue;
    best = b;
    bestD = d;
  }
  return best;
}

/** A memory with the experiments' switch thrown: the bot that has it leads its hero as one more soldier (HeroCare.off). */
export function noCare(): HeroCare {
  return { out: CARE_NONE, hp: 0, t: 0, rate: 0, hit: 0, tx: 0, ty: 0, since: 0, stance: STANCE_AGGRESSIVE, ref: 0, off: true };
}

/** A memory with the second switch thrown: the bot that has it looks after its hero, but its hero knows no refuge (HeroCare.stay). */
export function noRefuge(): HeroCare {
  return { out: CARE_NONE, hp: 0, t: 0, rate: 0, hit: 0, tx: 0, ty: 0, since: 0, stance: STANCE_AGGRESSIVE, ref: 0, stay: true };
}

/** The id of the hero that player `p`'s bot has taken out of its army, or 0. */
export function heroOut(p: Player, ai: AIState): number {
  const care = ai.care;
  return care && care.out !== CARE_NONE && p.hero ? p.hero.id : 0;
}

/**
 * A bot leaves a seat and its memory goes with it (a regent hands the seat back: setRegent() in
 * commands.ts). A hero that it has out of its army gets the stance back that it had, so that its player
 * finds it as they left it. `cmd` applies a command for that player.
 */
export function heroRelease(p: Player, cmd: (c: Command) => void): void {
  const ai = p.aiState as AIState | null;
  const id = ai ? heroOut(p, ai) : 0;
  if (id !== 0) cmd({ t: 'stance', ids: [id], s: ai!.care!.stance });
}

/**
 * The hero part of a bot's army control. In a match without heroes, or for a level that does not look
 * after its hero, it returns at once and touches nothing. Otherwise the bot looks at its hero and at what
 * stands around it, and takes it out of the army, tells it where to stand, lets it mend or brings it back.
 * (`homeX`, `homeY`) is the bot's Great Hall. Returns the id of the hero while it is out (the caller
 * leaves it alone), else 0.
 */
export function heroDuty(
  state: GameState, p: Player, ai: AIState, homeX: number, homeY: number, cmd: (c: Command) => void,
): number {
  const rt = state.rt;
  if (!rt.heroic) return 0;
  const play = PLAY[p.ai];
  if (!play) return 0;
  let mem = ai.care;
  if (mem && mem.off) return 0;
  const pid = p.id;
  const e = heroOf(state, pid);
  if (!e) {
    // Fallen. The one that comes back at the hall is whole, and one of the army.
    if (mem && (mem.out !== CARE_NONE || mem.t !== 0)) {
      mem.out = CARE_NONE;
      mem.t = 0;
      mem.rate = 0;
      mem.ref = 0;
    }
    return 0;
  }
  if (!mem) mem = ai.care = { out: CARE_NONE, hp: e.hp, t: 0, rate: 0, hit: 0, tx: 0, ty: 0, since: 0, stance: STANCE_AGGRESSIVE, ref: 0 };
  const was = mem.out;
  const tick = state.tick;
  const id = e.id;

  // ---- What it has been losing: from the last look to this one, smoothed.
  if (mem.t > 0 && tick > mem.t) {
    const dt = (tick - mem.t) / TICK_RATE;
    const lost = mem.hp - e.hp;
    if (lost > 0) mem.hit = tick;
    mem.rate += ((lost > 0 ? lost / dt : 0) - mem.rate) * Math.min(1, dt / WINDOW);
  }
  mem.hp = e.hp;
  mem.t = tick;

  // ---- What stands near it: the enemy's soldiers and the towers that reach it, and its own team's. A hero
  // that has walked off from the enemy looks back from further away, or it would turn round as soon as
  // they were out of its sight, and walk into them again.
  const look = was === CARE_AWAY ? WATCH : LOOK;
  const myTeam = rt.teams[pid];
  const mine = worthOf(state, e);
  let foe = 0;
  let friends = mine;
  let near2 = 1e18; // how near the nearest enemy soldier is (squared)
  let fort = false; // an enemy tower reaches it
  let fx = 0; // where the enemy near it stands: the sum of their places, and how many
  let fy = 0;
  let fn = 0;
  let gx = 0; // and the same for its own team
  let gy = 0;
  let gn = 0;
  let bx = 0; // its team's soldiers close by (within BAND): where they stand, how many, how many of them have
  let by = 0; // blades, and how many of those are at the enemy
  let bn = 0;
  let blades = 0;
  let striking = 0;
  const cx0 = Math.max(0, Math.floor((e.x - look) / CELL));
  const cy0 = Math.max(0, Math.floor((e.y - look) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((e.x + look) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((e.y + look) / CELL));
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const u = cell[i];
        if (u.dead || u.owner < 0 || u === e) continue;
        const ours = rt.teams[u.owner] === myTeam;
        if (!ours && !areEnemies(state, pid, u.owner)) continue;
        const dx = u.x - e.x;
        const dy = u.y - e.y;
        const d2 = dx * dx + dy * dy;
        if (u.k === K_UNIT) {
          // Soldiers: no villagers, and no rams, which can do nothing to a hero or for it.
          const def = UNITS[u.type];
          if (def.canGather || def.atk <= 0 || def.onlyBuildings || d2 > look * look) continue;
          const v = worthOf(state, u);
          if (ours) {
            friends += v;
            gx += u.x;
            gy += u.y;
            gn++;
            if (d2 <= BAND * BAND) {
              bx += u.x;
              by += u.y;
              bn++;
              if (def.range <= 0) {
                blades++;
                if (u.act === ACT_ATTACK) striking++;
              }
            }
          } else {
            foe += v;
            fx += u.x;
            fy += u.y;
            fn++;
            if (d2 < near2) near2 = d2;
          }
        } else if (u.k === K_BUILDING && u.built) {
          const b = BUILDINGS[u.type];
          if ((b.atk ?? 0) <= 0) continue;
          const r = (b.range ?? 0) + FORT_REACH;
          if (ours) {
            if (d2 > r * r) continue;
            friends += FORT;
            gx += u.x;
            gy += u.y;
            gn++;
          } else {
            // (The enemy's count from as much further off as the hero looks.)
            const far = r + look - LOOK;
            if (d2 > far * far) continue;
            foe += FORT;
            fx += u.x;
            fy += u.y;
            fn++;
            if (d2 <= r * r) fort = true;
          }
        }
      }
    }
  }

  // ---- The wave it marches with, if it does: where its middle is, without the hero.
  let wn = 0;
  let wx = 0;
  let wy = 0;
  if (ai.attacking) {
    for (const w of ai.waveIds) {
      const u = w !== id ? rt.byId.get(w) : undefined;
      if (!u || u.dead) continue;
      wx += u.x;
      wy += u.y;
      wn++;
    }
    if (wn > 0) {
      wx /= wn;
      wy /= wn;
    }
  }

  // ---- Its town: does the enemy hold it? (Asked only where it matters: by a hero that would go home, and
  // by one that is at a refuge. A hero that has a refuge leaves it for a town a little freer than the one
  // that sent it there, or it would be on the road between the two all day.)
  let town = -1;
  const lost = (c: HeroCare): boolean => {
    if (town < 0) town = !c.stay && held(state, pid, homeX, homeY, play.odds * (c.ref !== 0 ? EASE : 1), e) ? 1 : 0;
    return town === 1;
  };
  if (mem.ref !== 0 && !lost(mem)) mem.ref = 0;

  // ---- In or out?
  const o = e.order;
  const ranged = UNITS[e.type].range > 0;
  const share = e.hp / maxHpOf(state, e);
  // (A fight is on near it while an enemy soldier is.)
  const fight = near2 <= (was === CARE_REAR ? ENGAGED * ENGAGED : ENGAGE * ENGAGE);
  let out = was;
  if (out === CARE_HURT && share >= play.back && tick - mem.hit > QUIET * TICK_RATE) out = CARE_NONE;
  if (out !== CARE_HURT) {
    if (share <= play.leave || e.hp <= mem.rate * play.secs) out = CARE_HURT;
    else if (foe > play.odds * (out === CARE_AWAY ? EASE : 1) * friends) out = CARE_AWAY;
    // (At its refuge, or on the way there: it is away from its town for as long as the enemy holds that.)
    else if (mem.ref !== 0) out = CARE_AWAY;
    else if (fight && bn >= REAR_MIN && (ranged || striking < Math.min(blades, Math.max(2, blades * MET)))) {
      // A fight is on, and it has soldiers to stand behind: the first blows are theirs. A hero that shoots
      // stays behind them for all of it. One with a blade is in the fight while their blades are at the
      // enemy (with nothing but archers round it, it is the blade, and goes in at once).
      out = CARE_REAR;
    } else if (out === CARE_WAIT) {
      // It waits until the wave has come up, and not for ever.
      if (wn === 0 || tick - mem.since > WAIT_MAX * TICK_RATE
        || dist(wx, wy, mem.tx, mem.ty) - dist(e.x, e.y, mem.tx, mem.ty) <= LEVEL) out = CARE_NONE;
    } else {
      out = CARE_NONE;
      // On the march with a wave, and well ahead of it? (A hero that has turned on something is not on the march.)
      if (wn >= WAVE_MIN && o && o.t === 'move' && o.am && ai.waveIds.indexOf(id) >= 0
        && dist(wx, wy, o.x, o.y) - dist(e.x, e.y, o.x, o.y) > LEAD) {
        out = CARE_WAIT;
        mem.tx = o.x;
        mem.ty = o.y;
        mem.since = tick;
      }
    }
  }
  mem.out = out;
  if (out === CARE_NONE) {
    if (was === CARE_NONE) return 0;
    // Back with the army. During an attack it goes to the wave if that is near; otherwise think() has it
    // as a soldier at home, or as one of the reserve, and it walks to the rally point with the idle.
    if (e.stance !== mem.stance) cmd({ t: 'stance', ids: [id], s: mem.stance });
    if (wn > 0 && ai.waveIds.indexOf(id) < 0 && dist(e.x, e.y, wx, wy) <= JOIN) {
      ai.waveIds.push(id);
      cmd({ t: 'move', ids: [id], x: wx, y: wy, am: true });
    }
    return 0;
  }
  if (was === CARE_NONE) {
    // It leaves whatever it was part of: the wave, the party at the camp, the hunt, the waystone, the
    // soldiers that are after an enemy's hero.
    const drop = (list: number[] | undefined): void => {
      const i = list ? list.indexOf(id) : -1;
      if (i >= 0) list!.splice(i, 1);
    };
    drop(ai.waveIds);
    drop(ai.kite);
    drop(ai.cc ? ai.cc.ids : undefined);
    drop(ai.camp ? ai.camp.ids : undefined);
    drop(ai.hunt ? ai.hunt.ids : undefined);
    drop(ai.fell ? ai.fell.ids : undefined);
    mem.stance = e.stance;
  }
  // While it is out it stands its ground: it fights what comes at it and goes after nothing. Behind its
  // soldiers, a hero that shoots does not take a step: it shoots at what it reaches from there.
  const stance = out === CARE_REAR && ranged ? STANCE_HOLD : STANCE_DEFENSIVE;
  if (e.stance !== stance) cmd({ t: 'stance', ids: [id], s: stance });

  // ---- Out: walk while there is something to walk from, or somewhere to stand, and stay put when not.
  // A hero that is outmatched walks towards home until the enemy is out of its sight and no tower reaches
  // it. A hurt one walks from what is too much for it with the health it has left: only to the far side of
  // its own soldiers if they hold the enemy there, and home if they do not. What is no match for it even
  // now (a rider that would follow it all the way) it fights.
  let to = 0;
  let px = 0; // where it is sent, if that is a place of its own and not the rally point
  let py = 0;
  if (out === CARE_AWAY) {
    if (near2 <= LOOK * LOOK || fort || mem.ref !== 0) to = GO_HOME;
  } else if (out === CARE_HURT) {
    if (onWildGround(state, e.x, e.y)) to = GO_HOME;
    else if ((near2 <= SAFE * SAFE || fort) && foe > FIGHT * mine * share) {
      to = gn > 0 && friends - mine >= HOLD * foe ? GO_BEHIND : GO_HOME;
    }
  } else if (out === CARE_REAR) {
    // Its place is on the far side of the soldiers close by, as the enemy sees them. A hero with a blade
    // stands at their middle. A hero that shoots stands behind it: REAR tiles while the enemy is still
    // coming, and once the two are in each other as far back as it can be and still reach the enemy over
    // their heads. It is put there when it stands too far forward, or too far back to reach anything.
    const mx = bx / bn;
    const my = by / bn;
    let ux = mx - fx / fn; // from the enemy's middle to its soldiers' middle
    let uy = my - fy / fn;
    const apart = Math.sqrt(ux * ux + uy * uy);
    let d = apart;
    if (d < 1) {
      // (The two are in each other: the side that the hero stands on is behind.)
      ux = e.x - fx / fn;
      uy = e.y - fy / fn;
      d = Math.sqrt(ux * ux + uy * uy);
    }
    if (d >= 0.5) {
      ux /= d;
      uy /= d;
      const want = ranged ? Math.max(REAR, rt.stats[pid].types[e.type].range - REAR_REACH - apart) : 0;
      const behind = (e.x - mx) * ux + (e.y - my) * uy;
      // (A hero with a blade may fight what comes at its place, as far as a unit that stands its ground
      // goes. And a hero that is on its way to its place is left to arrive.)
      if (behind < want - (ranged ? REAR_SLACK : DEFENSIVE_LEASH + 1) || behind > want + REAR_FAR
        || (!!o && o.t === 'move' && !o.am)) {
        to = GO_REAR;
        px = mx + ux * want;
        py = my + uy * want;
      }
    }
  }
  if (to !== 0) {
    const { w, h } = state.map;
    // Home is the rally point; with the hero at home already and the enemy in the town, the far side of the
    // hall. And a town that the enemy holds is no home: then it is the refuge, if there is one.
    let sx = ai.rallyX;
    let sy = ai.rallyY;
    let place = true;
    const hall = to === GO_HOME && lost(mem) ? refuge(state, pid, e, homeX, homeY, play.odds, mem.ref) : undefined;
    if (to === GO_HOME) mem.ref = hall ? hall.id : 0;
    if (to === GO_BEHIND) {
      let ax = gx / gn - fx / fn;
      let ay = gy / gn - fy / fn;
      if (ax * ax + ay * ay < 1) {
        ax = e.x - fx / fn;
        ay = e.y - fy / fn;
      }
      const d = Math.sqrt(ax * ax + ay * ay) || 1;
      px = gx / gn + (ax / d) * BACK;
      py = gy / gn + (ay / d) * BACK;
    } else if (hall) {
      // (Beside the hall, on the side the hero comes from: it stands where it arrives.)
      const ax = e.x - hall.x;
      const ay = e.y - hall.y;
      const d = Math.sqrt(ax * ax + ay * ay) || 1;
      px = hall.x + (ax / d) * BESIDE;
      py = hall.y + (ay / d) * BESIDE;
    } else if (to === GO_HOME) {
      if (fn > 0 && dist(e.x, e.y, homeX, homeY) <= AT_HOME) {
        const ax = homeX - fx / fn;
        const ay = homeY - fy / fn;
        const d = Math.sqrt(ax * ax + ay * ay) || 1;
        px = homeX + (ax / d) * BEHIND;
        py = homeY + (ay / d) * BEHIND;
      } else if (fn > 0 && lost(mem)) {
        // (No home to go to and no refuge: away from the enemy near it, a stretch at a time.)
        const ax = e.x - fx / fn;
        const ay = e.y - fy / fn;
        const d = Math.sqrt(ax * ax + ay * ay) || 1;
        px = e.x + (ax / d) * BEHIND;
        py = e.y + (ay / d) * BEHIND;
      } else place = false;
    }
    if (place) {
      // (The nearest free tile to that point that the hero can walk to.)
      const tv = viewTeam(state, pid);
      const tx = Math.max(2, Math.min(w - 3, Math.floor(px)));
      const ty = Math.max(2, Math.min(h - 3, Math.floor(py)));
      const reg = ensureRegions(state, tv)[Math.floor(e.y) * w + Math.floor(e.x)];
      const t = nearestFreeTile(state, tx, ty, 6, reg > 0 ? reg : 0, tv);
      if (t >= 0) {
        sx = (t % w) + 0.5;
        sy = Math.floor(t / w) + 0.5;
      }
    }
    if (dist(e.x, e.y, sx, sy) > (to === GO_REAR ? THERE_REAR : THERE)) {
      // (An order is given once, and not again while the hero is on its way there.)
      const going = !!o && o.t === 'move' && !o.am && dist(o.x, o.y, sx, sy) <= SAME;
      if (!going) cmd({ t: 'move', ids: [id], x: sx, y: sy });
      return id;
    }
  }
  // Nowhere to go, or it has arrived: it stops where it is. What a unit that stands its ground does by
  // itself, it may go on with: a blow at an enemy that came at it, and the walk back to its place after.
  let own = !o || (o.t === 'attack' && o.auto === true) || isWalkBack(e, o);
  for (const q of e.queue) if (!isWalkBack(e, q)) own = false;
  if (!own) cmd({ t: 'stop', ids: [id] });
  return id;
}
