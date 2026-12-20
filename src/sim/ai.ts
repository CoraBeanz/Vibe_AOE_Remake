// Computer players. Bots run INSIDE the deterministic simulation: every
// client and the server compute the same bot decisions, so bots cost no
// bandwidth and work identically in single-player and multiplayer.
//
// A bot never touches game state directly. It reads the world and issues
// the same Commands a human would, through applyCommand().

import { FOOD, GOLD, K_BUILDING, K_UNIT, RT_TO_RES, STONE, WOOD } from './constants';
import { beastDuty, HuntMemory } from './ai_beast';
import { CampMemory, campDuty } from './ai_camps';
import { ConcordMemory, concordDuty } from './ai_concord';
import { fellDuty, FellMemory } from './ai_fell';
import { HeroCare, heroDuty, heroOut } from './ai_heroes';
import { thinkKeepfall } from './ai_keepfall';
import { botMarket, marketDue } from './ai_market';
import { scoutDuty } from './ai_scout';
import { worthOf as soldierOf } from './ai_worth';
import { applyCommand } from './commands';
import { findTarget } from './combat';
import { BUILDINGS, factionCounts, techCost, TECHS, UNITS } from './defs';
import { dist, randInt } from './dmath';
import { isKeepfall } from './keepfall';
import {
  areEnemies, blockedAt, canAfford, canPlace, ensureRegions, Entity, GameState, nearestFreeTile, Player, STANCE_AGGRESSIVE, STANCE_DEFENSIVE,
} from './state';
import { findFreeFarm, findResourceNear } from './units';

export const AI_NAMES = ['Human', 'Easy', 'Medium', 'Hard', 'Brutal'];

export interface Level {
  /** Ticks between decisions. */
  think: number;
  /** Villager target. */
  vils: number;
  /** Villagers needed before advancing from age 0, 1, 2. */
  ageVils: number[];
  maxAge: number;
  barracksAt: number;
  /** Army size for the first attack, growth per wave, cap. */
  armyFirst: number;
  armyGrow: number;
  armyMax: number;
  /** Earliest attack, in seconds. */
  firstAttack: number;
  upgrades: boolean;
  /** Max production buildings of each kind. */
  prod: number;
  counters: boolean;
  /** Great Halls the bot wants in each age (more halls train villagers faster). */
  halls: number[];
  /** Ticks between hit-and-run decisions for its archers (0 = never: they stand and shoot). */
  micro: number;
  /**
   * Hit and run is for a handful: the bot steps back with its shooters only while it has no more archers and
   * skirmishers than this, as a player does with a group of archers. A longer line stands and shoots, and
   * only a hero that shoots still steps back, which is one unit for a player's hand. (With
   * every shooter of forty stepping back in the tick it was due, a soldier on foot never got a blow in,
   * and between such bots an army was worth the shooters in it: docs/BALANCE.md, "The armies between Brutal
   * bots".)
   */
  handful: number;
  /**
   * Judging a fight before taking it: the bot sets out only with at least
   * this many times the value of the target's army (or once its own army is
   * full, or after `patience` ticks without an attack, so games still end),
   * keeps its army together, and pulls a wave back from a fight it is losing.
   * 0 = attack at the planned size whatever the enemy has.
   */
  judge: number;
  /** A bot that judges its fights still attacks after this many ticks without one, so no game stalls. */
  patience: number;
  /** Call the army home when the enemy near the base is worth this many times the defenders there (0 = never). */
  recall: number;
  /** What a bot that judges its fights counts each enemy tower or Great Hall as, in army value, before it attacks that player. */
  fort: number;
  /**
   * Plays as part of a team: goes for the enemy its team's bots have agreed
   * on (see "Common target"), walks further to help an ally whose town is
   * under attack, sends its reserve there while its own wave is away, and
   * puts a real attack on an ally ahead of setting out itself.
   */
  team: boolean;
  /**
   * Gives up a lost game, as a player would: once only two teams are left,
   * it resigns when its team's army has been worth less than two fifths of
   * the other team's, and its population less than three fifths, for
   * CONCEDE_TICKS without a break (never before CONCEDE_AFTER, and never
   * while a human ally is still playing). Without this a beaten bot with
   * towers, villagers and no gold left on either side cannot be finished
   * off: arrows and javelins do not bring buildings down. In Keepfall the
   * measure is keeps (KF_LOST in ai_keepfall.ts).
   */
  concede: boolean;
  /** Foundations it keeps in progress at once. */
  sites: number;
  /** Kinds of soldier it orders in one decision. */
  batch: number;
  /** Watchtowers it wants per age reached (0 = none). */
  towers: number;
  /**
   * Spends what it gathers instead of banking it, in a fixed order of claims
   * (`hold` in think()): the next villager and the wood for farms, houses
   * and drop sites; the next age (only the resources that age costs, so wood
   * and spare gold keep flowing); the next building; the next upgrade; and
   * everything left goes into soldiers, with no cap from the Banner Age on.
   * While its army is worth less than PRESSED of the enemy's, soldiers come
   * before the age, buildings and upgrades. Its villagers leave gold and
   * stone it has no use for, spare gold goes into soldiers that cost little
   * food (and the other way round), and rams come first once its waves have
   * come back twice (if a ram costs gold, its gold waits for the next one).
   * Its army follows its plan: the price of a kind the army is short of is
   * kept aside, and a building is added for the kind it is most short of
   * when all that train it are busy.
   */
  thrift: boolean;
  /**
   * Guards its town. The soldiers it has at home stand on the defensive stance, so that a rider that shows
   * itself draws nobody off. What comes near a hall and is no real attack (the enemy's soldiers within
   * GUARD_HOME of its halls are worth less than RAID_WORTH) is met by a picket worth GUARD_RATIO times as
   * much, while the army waits where it was and sets out when its time comes. A real attack is everybody's.
   * Without this (Easy), every soldier at home goes for whatever comes within sight of a hall, again at
   * every decision, and while anything is there the bot neither sets out nor leads its wave: one outrider
   * riding round its town holds its whole army (docs/BALANCE.md, "The guard of a bot's town").
   */
  guard: boolean;
}

// No level gets free resources or any other rule a player does not have: a
// higher level decides more often and grows a bigger economy. From Medium up
// the bots spend what they gather instead of banking it (thrift), play as a
// team (a common target, help for an ally under attack), guard their town
// (soldiers at home on the defensive stance, a picket for a scout) and give
// up a lost game. Hard and Brutal weigh up the enemy army and the towers behind it
// before they attack; Brutal also steps back with a handful of archers between
// volleys and comes home to defend.

export const LEVELS: (Level | null)[] = [
  null,
  { think: 40, vils: 20, ageVils: [18, 20, 99], maxAge: 2, barracksAt: 14, armyFirst: 6, armyGrow: 2, armyMax: 22, firstAttack: 600, upgrades: false, prod: 1, counters: false, halls: [1, 1, 1, 1], micro: 0, handful: 0, judge: 0, patience: 12000, recall: 0, fort: 0, team: false, concede: false, sites: 2, batch: 1, towers: 0, thrift: false, guard: false },
  { think: 20, vils: 42, ageVils: [17, 28, 40], maxAge: 3, barracksAt: 12, armyFirst: 10, armyGrow: 5, armyMax: 50, firstAttack: 450, upgrades: true, prod: 2, counters: false, halls: [1, 1, 1, 1], micro: 0, handful: 0, judge: 0, patience: 12000, recall: 0, fort: 0, team: true, concede: true, sites: 2, batch: 1, towers: 1, thrift: true, guard: true },
  { think: 10, vils: 68, ageVils: [16, 27, 42], maxAge: 3, barracksAt: 10, armyFirst: 12, armyGrow: 8, armyMax: 90, firstAttack: 360, upgrades: true, prod: 4, counters: true, halls: [1, 1, 2, 2], micro: 0, handful: 0, judge: 1, patience: 12000, recall: 0, fort: 250, team: true, concede: true, sites: 3, batch: 2, towers: 1, thrift: true, guard: true },
  { think: 10, vils: 90, ageVils: [16, 27, 44], maxAge: 3, barracksAt: 10, armyFirst: 14, armyGrow: 10, armyMax: 120, firstAttack: 300, upgrades: true, prod: 6, counters: true, halls: [1, 2, 3, 3], micro: 4, handful: 12, judge: 1.25, patience: 12000, recall: 1.5, fort: 250, team: true, concede: true, sites: 3, batch: 2, towers: 1, thrift: true, guard: true },
];

export interface AIState {
  next: number;
  n: number; // decisions made
  style: number; // 0 archers, 1 cavalry, 2 infantry
  /** Attack waves launched or escalated so far; army size targets grow with it. */
  wave: number;
  /** Size of the current wave when it set out. */
  waveSize: number;
  attacking: boolean;
  /** Tick the current attack started or was last escalated. */
  atkTick: number;
  /** Units committed to the current attack; everyone else is the reserve at home. */
  waveIds: number[];
  scoutId: number;
  /** Archers currently stepping away from a melee unit between shots (see kiteRanged). */
  kite: number[];
  rallyX: number;
  rallyY: number;
  /** Foundations found with no builder, id -> checks in a row (see "Foundations nobody is working on"). */
  orph: Record<string, number>;
  /** Per resource: tick until which "nothing left to gather around home" is taken as known. */
  noRes: number[];
  /** Common target: the enemy player this bot has picked for its team (-1 = none yet). Its allies read it. */
  focus: number;
  /** Tick since which the game has looked lost (0 = it does not); see Level.concede. */
  lost: number;
  /**
   * A bot that guards its town only (Level.guard): the soldiers that are out to meet a threat near home
   * that is no real attack (the picket), for as long as that threat is there. Created the first time one
   * comes, and gone when it has.
   */
  picket?: number[];
  /** Concord matches only: the memory of concordDuty() (ai_concord.ts), created there on its first decision. */
  cc?: ConcordMemory;
  /** Matches with the great beast only: the memory of beastDuty() (ai_beast.ts), created there once the beast is awake. */
  hunt?: HuntMemory;
  /** Matches with guarded camps only: the memory of campDuty() (ai_camps.ts), created there the first time it sends soldiers at its camp. */
  camp?: CampMemory;
  /** Matches with heroes only: the memory of heroDuty() (ai_heroes.ts), created there at the first decision of a bot that looks after its hero. */
  care?: HeroCare;
  /** Matches with heroes only: the memory of fellDuty() (ai_fell.ts), created there the first time the bot sends soldiers at an enemy's hero. */
  fell?: FellMemory;
  /** Keepfall only: the memory of thinkKeepfall() (ai_keepfall.ts), created there on its first decision. */
  kf?: {
    /** The enemy keep the current siege wave is going for (0 = none). */
    tgt: number;
    /** The waystone the army is going for (0 = none). */
    ws: number;
    /** No siege wave sets out before this tick (after a wave pulled back). */
    back: number;
    /** Where the army was last sent, so an order is repeated only when the point moves. */
    px: number;
    py: number;
    /** Tick of the last decision at which the bot was ready to besiege a keep; its allies read it to set out together. */
    rdy: number;
  };
}

/** An attack that has dragged on this long (ticks) commits more: the army target grows as after a lost wave. */
const ESCALATE_TICKS = 2400;

/**
 * Army style of a new bot: 0 archers, 1 cavalry, 2 infantry. Most bots play
 * the style their faction's bonuses favour; the rest, and the factions
 * without a military bonus, pick at random. So does every bot in a mode where
 * the bonuses do not count (factionCounts(): Keepfall), which is asked with
 * no faction: a bonus that is not there is no reason for a taste.
 *
 * The map has no say, and that was asked. Between Hard bots a whole side of
 * archers holds the forest map and loses the open one, yet a side whose bots
 * weighed the map when they picked won no more games than one whose bots did
 * not, and with every bot weighing it more forest games had no winner within
 * the hour (docs/BALANCE.md, "The map and the army a bot picks").
 */
function pickStyle(state: GameState, faction: string): number {
  const fav = faction === 'thornwood' ? 0 : faction === 'stormriders' ? 1 : faction === 'valemark' ? 2 : -1;
  const any = randInt(state, 3);
  return fav >= 0 && randInt(state, 4) > 0 ? fav : any;
}
/** A thrifty bot whose army is worth less than this share of the enemy's buys soldiers before it invests. */
const PRESSED = 0.7;
/** A thrifty bot buys the military upgrades of an age once it has this many soldiers per age (8 in the Banner Age, 16 in the Citadel Age ...). */
const UPGRADE_ARMY = 8;
/** A foundation found abandoned this many checks in a row is given up (deleted; the unbuilt share is refunded). */
const ORPHAN_LIMIT = 4;
/** How long (ticks) a failed search for a resource is trusted before looking again. */
const NO_RES_TICKS = 300;
/** Bots with allies only set out on this beat (ticks), so a team's waves leave together instead of trickling in. */
export const TEAM_BEAT = 1800;
/** The team's target is looked at again in the last ticks before each beat, so everyone sets out knowing it. */
export const FOCUS_WINDOW = 200;
/** A bot that concedes does so no earlier than this tick (25 minutes) ... */
const CONCEDE_AFTER = 30000;
/** ... and only after the game has looked lost for this long (8 minutes) without a break. */
const CONCEDE_TICKS = 9600;
/** An enemy unit that is no villager and stands within this many tiles of one of a bot's halls is a threat to its town. */
export const THREAT_NEAR = 18;
/**
 * An enemy force near a hall, the bot's own or an ally's, worth this much (five swords) is a real attack, not
 * a scout passing. For a bot that guards its town it is the alarm: less than this is met by a picket.
 */
export const RAID_WORTH = 350;
/**
 * A bot that guards its town (Level.guard): what counts as at home, in tiles from its first hall. Its
 * soldiers within that are on the defensive stance while the enemy's soldiers within the same distance of
 * its halls are worth less than RAID_WORTH, and what has come is met by a picket.
 */
export const GUARD_HOME = 30;
/** The picket that goes to meet a threat that is no real attack is worth this many times what has come ... */
export const GUARD_RATIO = 2;
/** ... and is never fewer soldiers than this, while the bot has them at home. */
export const GUARD_LEAST = 3;
/**
 * A soldier of the picket that has got further than this from every hall of its bot is called back. It is
 * more than THREAT_NEAR, or a picket would be called back from what it was sent at, and less than GUARD_HOME
 * by what the farthest-sighted unit of a bot sees, so whatever a picket can see from where it may go has
 * been counted for the alarm: nothing can wait for it out there. (tests/guard_bots.test.ts holds both.)
 */
export const GUARD_REACH = 22;

/**
 * Composition weights by style (0 archers, 1 cavalry, 2 infantry) and age: unit -> weight, a share of the
 * soldiers by count. This is the army a bot means to have, and from Medium up it is nearly the army it gets:
 * such a bot keeps aside the price of a kind it is short of and adds the buildings that kind comes from
 * (think(), "Military production" and "Buildings"). The three are: archers behind a line of spearmen;
 * lancers with archers and catapults behind them; swords and spearmen with lancers beside them and
 * catapults behind. Between equal bots the three are level within what a ladder can tell, and they were not
 * (docs/BALANCE.md, "The armies"): a change to one of them, or to the buildings below, is a change to that,
 * so measure it (`scripts/ladder.ts sa=infantry sb=archers`).
 *
 * So is a change to a unit that an army is built on. The two armies with lancers in them were written round
 * a lancer that rode through arrows, and when the lancer was brought down for people they fell behind the
 * archers' army, the riders' by twenty games in a hundred. What they were short of was something that
 * reaches a line of archers from further off, and both have about twice the catapults they had since, the
 * riders' army with fewer lancers and more archers as well (docs/BALANCE.md, "The bots' armies, after the
 * lancer").
 */
export const COMPOSITION: Record<string, number>[][] = [
  // archers
  [{ militia: 1 }, { archer: 3, spearman: 1, skirmisher: 1 }, { archer: 4, spearman: 2, skirmisher: 1, knight: 0.5, catapult: 0.6 }, { archer: 4, spearman: 2, skirmisher: 1, knight: 0.7, catapult: 0.8 }],
  // cavalry
  [{ militia: 1 }, { scout: 3, spearman: 1, archer: 1 }, { knight: 3, scout: 1, archer: 2.5, catapult: 1 }, { knight: 3.5, archer: 3.5, catapult: 1.3 }],
  // infantry
  [{ militia: 1 }, { militia: 2.5, spearman: 1.5 }, { militia: 3, spearman: 1.5, knight: 2, skirmisher: 0.5, catapult: 1.2 }, { militia: 3.5, spearman: 1.5, knight: 2.5, skirmisher: 0.5, catapult: 1.5 }],
];

/**
 * The buildings a bot's soldiers come from, by style, in the order it puts the first of each up: the first
 * is the one its army comes from, the second follows when it has soldiers or gold to spare, the third in the
 * Citadel Age. (Every bot builds a barracks before any of these, so a barracks in the list is there already
 * when its turn comes.) Each army puts two of the three kinds first, and no two armies the same two: archers
 * the range and the barracks, riders the stable and the range, infantry the barracks and the stable. How
 * many of each a bot has after the first follows what its army is short of (buildingFor()). (Every kind that
 * COMPOSITION, ANSWERS and GOLD_RICH name for a style has to be trained in one of these or in the siege
 * yard: tests/army_bots.test.ts.)
 */
export const PRODUCTION: [string, string, string][] = [
  ['range', 'barracks', 'stable'],
  ['stable', 'range', 'barracks'],
  ['barracks', 'stable', 'range'],
];

/**
 * What a bot that answers the enemy's army (Level.counters) adds to its shares: more of `unit` as the soldiers
 * of the class `cls` take a larger share of the enemy's armies. The share is of what those armies cost, not
 * of heads (a lancer is two spearmen's worth), and it is all the enemy's soldiers together. Nothing up to
 * `over`, all of `add` from `full` on, and in proportion between the two, so that an answer does not come
 * and go as a share crosses a line. Skirmishers are counted in the total and answered by nothing: they are
 * themselves an answer, and more skirmishers are no answer to them.
 */
export const ANSWERS: { cls: 'cavalry' | 'archer' | 'infantry'; over: number; full: number; unit: string; add: number }[] = [
  { cls: 'cavalry', over: 0.15, full: 0.45, unit: 'spearman', add: 3 },
  { cls: 'archer', over: 0.15, full: 0.4, unit: 'skirmisher', add: 3 },
  { cls: 'infantry', over: 0.3, full: 0.6, unit: 'archer', add: 2 },
];

/** The enemy's soldiers by class, in what they cost: what `answersTo()` reads. */
export interface FoeArmy { cavalry: number; archer: number; infantry: number; total: number }

/** The class an enemy soldier of that type is counted under, or '' for one that is in the total only. */
export function answerClass(type: string): 'cavalry' | 'archer' | 'infantry' | '' {
  const cls = UNITS[type].classes;
  if (cls.indexOf('cavalry') >= 0) return 'cavalry';
  if (cls.indexOf('skirmisher') >= 0) return '';
  if (cls.indexOf('archer') >= 0) return 'archer';
  if (cls.indexOf('infantry') >= 0) return 'infantry';
  return '';
}

/** What the answers add to a bot's shares against that army: unit -> weight (see ANSWERS). */
export function answersTo(foe: FoeArmy): Record<string, number> {
  const out: Record<string, number> = {};
  if (foe.total <= 0) return out;
  for (const a of ANSWERS) {
    const share = foe[a.cls] / foe.total;
    if (share <= a.over) continue;
    const k = a.full > a.over ? Math.min(1, (share - a.over) / (a.full - a.over)) : 1;
    out[a.unit] = (out[a.unit] ?? 0) + a.add * k;
  }
  return out;
}

/**
 * What a thrifty bot adds to its shares while it has gold that its food cannot keep up with, by style: the
 * soldiers of its army that cost little or no food. (A kind counts from the age it can be trained in: UNITS
 * says which.)
 */
export const GOLD_RICH: Record<string, number>[] = [
  { archer: 3 },
  { archer: 3, knight: 1 },
  { knight: 2, archer: 1 },
];

/** The buildings soldiers are trained in. */
const SOLDIER_HOUSES = ['barracks', 'range', 'stable', 'siegeyard'];
/** A thrifty bot has at most this many siege yards (of the other three: Level.prod). */
const YARDS = 2;

/**
 * How far each kind is below its share of the army: the shares `comp` against the soldiers a bot has, by
 * kind. The answer for a kind is a share of the army, above nought for a kind the army is short of. (Soldiers
 * of kinds that have no share are not counted, nor are those still in training.)
 */
export function shortfall(comp: Record<string, number>, have: Record<string, number>): (u: string) => number {
  let total = 0;
  let wsum = 0;
  for (const u in comp) { total += have[u] ?? 0; wsum += comp[u]; }
  return (u: string) => comp[u] / wsum - (have[u] ?? 0) / (total + 1);
}

/**
 * The building a thrifty bot adds for its army: the one that trains the kind furthest below its share, where
 * the bot may have one more of it (`room`) and every one it has is training (`busy`). '' if there is none:
 * then it is not buildings that the army is waiting for. So the buildings follow the plan, as the soldiers
 * do: an army that is to be a quarter lancers gets the stables for it.
 */
export function buildingFor(
  plan: Record<string, number>, have: Record<string, number>, age: number, room: (b: string) => boolean, busy: (b: string) => boolean,
): string {
  const short = shortfall(plan, have);
  let worst = 0;
  let out = '';
  for (const u in plan) {
    if (UNITS[u].age > age) continue;
    const d = short(u);
    if (d <= worst) continue;
    for (const b of SOLDIER_HOUSES) {
      const tr = BUILDINGS[b].trains;
      if (tr && tr.indexOf(u) >= 0 && room(b) && busy(b)) { worst = d; out = b; }
    }
  }
  return out;
}

/**
 * One decision's orders for soldiers: the kinds furthest below their share of `comp` first, up to `batch`
 * kinds. `can(u)` says whether the bot can pay for one now, `free(u)` whether a building has room for it,
 * and `train(u)` orders it. A bot that `saves` keeps aside the price of a kind its army is short of when a
 * building is free for it and the money is not there (`keep(u)`, after which `can` answers for what is
 * left). Left alone, the cheaper kinds further down the list eat what it is waiting for, and the army is
 * whatever could be paid at the moment: food is what runs short, so that was archers in every army, and the
 * dear kinds, lancers and catapults, hardly came.
 */
export function orderSoldiers(
  comp: Record<string, number>, have: Record<string, number>, age: number, batch: number, saves: boolean,
  can: (u: string) => boolean, free: (u: string) => boolean, train: (u: string) => void, keep: (u: string) => void,
): void {
  const short = shortfall(comp, have);
  const cands = Object.keys(comp).filter((u) => UNITS[u].age <= age);
  cands.sort((a, b) => short(b) - short(a) || (a < b ? -1 : 1));
  let trained = 0;
  for (const u of cands) {
    if (trained >= batch) break;
    const ok = can(u);
    if (!ok && !(saves && short(u) > 0)) continue;
    if (!free(u)) continue;
    if (!ok) { keep(u); continue; }
    train(u);
    trained++;
  }
}

/**
 * Switches for experiments on the bots, none of which is in the game: a change that is being measured sits
 * behind `tryOn('name', p.id)` while it is, and scripts/trials.ts gives the name to the players of one side
 * of a ladder (`try=name.A`) or to everybody (-1), so that a ladder between two sides that are the same in
 * all else says whether the change makes a bot better. Nothing but those scripts writes here, and a change
 * that is kept loses its switch.
 */
export const TRY: Record<string, number[]> = {};
export function tryOn(name: string, pid: number): boolean {
  const l = TRY[name];
  return l !== undefined && (l.indexOf(pid) >= 0 || l.indexOf(-1) >= 0);
}

const ECO_TECHS = ['axes1', 'homespun', 'plows1', 'picks1', 'handcarts', 'axes2', 'plows2', 'picks2', 'chisels1', 'wagons', 'axes3', 'plows3', 'chisels2'];
const MIL_TECHS = ['fletching', 'forging', 'scalemail', 'barding', 'paddedarmor', 'bodkin', 'ironcasting', 'chainmail', 'platebarding', 'leadingshots', 'blastfurnace'];
const LINE_TECHS: Record<string, string[]> = {
  militia: ['swordsman', 'longsword', 'champion'],
  spearman: ['pikeman'],
  archer: ['crossbow', 'arbalest'],
  skirmisher: ['eliteskirm'],
  scout: ['lightcav'],
  knight: ['cavalier'],
};

export function updateAI(state: GameState): void {
  for (const p of state.players) {
    if (p.ai <= 0 || p.defeated) continue;
    const lv = LEVELS[p.ai];
    if (!lv) continue;
    if (!p.aiState) {
      const s: AIState = {
        next: 20 + p.id * 3, n: 0, style: pickStyle(state, factionCounts(state.config.mode) ? p.faction : ''), wave: 0, waveSize: 0, attacking: false, atkTick: 0,
        waveIds: [], scoutId: 0, kite: [], rallyX: -1, rallyY: -1, orph: {}, noRes: [0, 0, 0, 0], focus: -1, lost: 0,
      };
      // A regent starts in the middle of a match: its patience with an army
      // that is not yet a match for the enemy's (Level.patience) runs from now,
      // not from the first tick, or it would send the player's soldiers out at once.
      if (p.regent) s.atkTick = state.tick;
      p.aiState = s;
    }
    const ai = p.aiState as AIState;
    if (lv.micro > 0 && (state.tick + p.id) % lv.micro === 0) {
      try {
        // (A hero that its bot has taken out of a fight is not turned round to shoot: ai_heroes.ts. And an
        // archer that is after an enemy's hero turns back on that: ai_fell.ts.)
        ai.kite = kiteRanged(state, p.id, ai.kite, lv.handful, heroOut(p, ai), ai.fell);
      } catch (err) {
        state.rt.errors++;
        state.rt.lastError = `bot ${p.id} micro: ${String(err)}`;
      }
    }
    if (state.tick < ai.next) continue;
    ai.next = state.tick + lv.think;
    ai.n++;
    // A bug in a bot must not take the match down with it: the bot skips this
    // decision (identically on every peer) and the game goes on.
    try {
      // Keepfall has no economy to run: its bots have a brain of their own (ai_keepfall.ts).
      if (isKeepfall(state)) thinkKeepfall(state, p, ai, lv);
      else think(state, p, ai, lv);
    } catch (err) {
      state.rt.errors++;
      state.rt.lastError = `bot ${p.id}: ${String(err)}`;
    }
  }
}

/**
 * Hit-and-run for a player's archers and skirmishers, done with ordinary
 * commands: one that has just shot and has a melee unit closing in steps
 * away from it while reloading, and turns back to fight when the next shot
 * is nearly ready. `kite` lists the units currently stepping away; the
 * updated list is returned. With a `handful`, no archer or skirmisher sets
 * out on a step while the player has more shooters than that
 * (Level.handful; 0 = however many there are, which is how the balance
 * arena asks what the stepping back is worth); those already on one are
 * turned back all the same, and a hero that shoots steps back as before. The
 * unit `skip` is left alone. A unit that is one of `hunt.ids` turns back on
 * the hero `hunt.id` (the soldiers that the bot has after an enemy's hero:
 * ai_fell.ts), not on what is nearest. Exported for the balance arena
 * (scripts/).
 */
export function kiteRanged(state: GameState, pid: number, kite: number[], handful = 0, skip = 0, hunt?: { id: number; ids: number[] }): number[] {
  const rt = state.rt;
  const { w, h } = state.map;
  const types = rt.stats[pid].types;
  const out: number[] = [];
  // Units that were stepping away: back into the fight once the shot is ready.
  for (const id of kite) {
    const u = rt.byId.get(id);
    if (!u || u.dead || u.owner !== pid || id === skip) continue;
    const o = u.order;
    if (!o || o.t !== 'move' || o.am) continue; // arrived, or has other orders by now
    if (u.cd > 5) { out.push(id); continue; }
    const prey = hunt && hunt.id !== 0 && hunt.ids.indexOf(id) >= 0 ? rt.byId.get(hunt.id) : undefined;
    if (prey && !prey.dead) {
      applyCommand(state, pid, { t: 'attack', ids: [id], id: prey.id });
      continue;
    }
    const t = findTarget(state, u, types[u.type].los + 2, true);
    if (t) applyCommand(state, pid, { t: 'move', ids: [id], x: t.x, y: t.y, am: true });
    else applyCommand(state, pid, { t: 'stop', ids: [id] });
  }
  // Hit and run is for a handful: a player with a longer line of shooters than that lets it stand and shoot.
  // A hero that shoots is one unit however long the line is, and still steps back.
  const line = handful > 0 && shooters(state, pid) > handful;
  if (line && !rt.heroic) return out;
  // Nor is it for a shooter under the volley of one of its team's own buildings, a keep in Keepfall: the
  // blade that comes for it there is in the volley already, and a shooter that stepped back drew whoever
  // came after it deeper in. Between two bots that both did that no siege got through, and one Keepfall 2v2
  // in six had no winner in 45 minutes (docs/BALANCE.md, "The keep's volley"). So it stands and shoots there.
  const forts: Entity[] = [];
  if (isKeepfall(state)) {
    for (const b of state.ents) {
      if (b.k === K_BUILDING && !b.dead && b.built && b.owner >= 0 && rt.teams[b.owner] === rt.teams[pid] && (BUILDINGS[b.type].volley ?? 1) > 1) forts.push(b);
    }
  }
  for (const u of state.ents) {
    if (u.owner !== pid || u.k !== K_UNIT || u.dead || u.wind > 0 || u.cd <= 5 || u.id === skip) continue;
    const def = UNITS[u.type];
    if (def.range <= 0 || def.splash > 0 || def.canGather) continue;
    if (line && !def.hero) continue;
    const o = u.order;
    if (o && o.t !== 'attack') continue; // marching, or already stepping away
    let home = false;
    for (const b of forts) if (dist(u.x, u.y, b.x, b.y) < rt.stats[b.owner].types[b.type].range + b.size / 2) home = true;
    if (home) continue;
    const t = findTarget(state, u, types[u.type].range - 0.4, true);
    if (!t) continue;
    const td = UNITS[t.type];
    if (td.range > 0 || td.onlyBuildings) continue; // only melee units are worth running from
    const dx = u.x - t.x;
    const dy = u.y - t.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const x = Math.max(1.5, Math.min(w - 1.5, u.x + (dx / d) * 2.6));
    const y = Math.max(1.5, Math.min(h - 1.5, u.y + (dy / d) * 2.6));
    if (blockedAt(state, x, y)) continue; // nowhere to go that way: stand and fight
    applyCommand(state, pid, { t: 'move', ids: [u.id], x, y });
    out.push(u.id);
  }
  return out;
}

/** The archers and skirmishers a player has: the soldiers that hit and run (no engine, no hero). */
export function shooters(state: GameState, pid: number): number {
  let n = 0;
  for (const u of state.ents) {
    if (u.owner !== pid || u.k !== K_UNIT || u.dead) continue;
    const def = UNITS[u.type];
    if (def.range > 0 && def.splash <= 0 && !def.canGather && !def.hero) n++;
  }
  return n;
}

function sum4(a: number[], b: number[]): number[] {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]];
}

function think(state: GameState, p: Player, ai: AIState, lv: Level): void {
  const pid = p.id;
  const rt = state.rt;
  const { w, h } = state.map;
  const stats = rt.stats[pid];
  const cmd = (c: Parameters<typeof applyCommand>[2]) => applyCommand(state, pid, c);
  const costOf = (key: string) => stats.types[key].cost;

  // ---- Census.
  const vils: Entity[] = [];
  const idleVils: Entity[] = [];
  const army: Entity[] = [];
  const bl: Record<string, Entity[]> = {};
  let unbuilt = 0;
  const gath = [0, 0, 0, 0];
  let builders = 0;
  const myCount: Record<string, number> = {};
  const enemyCls: FoeArmy = { cavalry: 0, archer: 0, infantry: 0, total: 0 }; // in what the soldiers cost
  let enemyN = 0; // enemy soldiers, by heads
  let scout: Entity | null = null;
  const stones: Entity[] = []; // the waystones of the match, whoever holds them
  const myTeam = rt.teams[pid];
  const allyHalls: Entity[] = [];
  /**
   * Army value: what the soldiers alive cost (food, wood and gold), at the price of their kind and not at what
   * their owner paid (ai_worth.ts): a faction's cheaper riders are not weaker ones.
   */
  const worthOf = (u: Entity): number => soldierOf(state, u);
  let myWorth = 0;
  let foeWorth = 0; // every enemy army together
  const sheltering: number[] = []; // buildings of this player with units inside
  for (const e of state.ents) {
    if (e.dead) continue;
    if (e.type === 'waystone') stones.push(e);
    if (e.owner !== pid && e.owner >= 0 && e.type === 'hall' && rt.teams[e.owner] === myTeam) allyHalls.push(e);
    if (e.owner === pid) {
      if (e.k === K_UNIT) {
        if (e.type === 'villager') {
          vils.push(e);
          const o = e.order;
          if (!o && e.queue.length === 0) idleVils.push(e);
          else if (o && o.t === 'gather') gath[o.res]++;
          else if (o && o.t === 'farm') gath[FOOD]++;
          else if (o && o.t === 'build') builders++;
        } else {
          if (e.id === ai.scoutId) scout = e;
          else { army.push(e); myWorth += worthOf(e); }
          myCount[e.type] = (myCount[e.type] ?? 0) + 1;
        }
      } else if (e.type !== 'waystone') {
        (bl[e.type] ??= []).push(e);
        if (!e.built) unbuilt++;
        if (e.gar.length > 0) sheltering.push(e.id);
      }
    } else if (e.k === K_UNIT && areEnemies(state, pid, e.owner)) {
      const cls = UNITS[e.type].classes;
      if (cls.indexOf('villager') >= 0) continue;
      if (e.owner >= 0) foeWorth += worthOf(e);
      enemyN++;
      if (e.owner >= 0) {
        const v = worthOf(e);
        const c = answerClass(e.type);
        enemyCls.total += v;
        if (c !== '') enemyCls[c] += v;
      }
    }
  }
  // A bot shelters nobody (shelter.ts). Whoever a person left inside a building when a regent took the seat
  // comes out and goes back to work; the regent counts them from its next decision on.
  if (sheltering.length > 0) cmd({ t: 'eject', ids: sheltering });
  // ---- A lost game: give up (see Level.concede).
  // A regent never gives up: the seat is a person's, held only until they come back.
  if (lv.concede && !p.regent && state.tick >= CONCEDE_AFTER && ai.n % 10 === 0) {
    const worthBy: number[] = []; // army value and population by team
    const popBy: number[] = [];
    const alive: boolean[] = [];
    for (let i = 0; i < state.players.length; i++) { worthBy.push(0); popBy.push(0); alive.push(false); }
    let human = false;
    for (const q of state.players) {
      if (q.defeated) continue;
      alive[rt.teams[q.id]] = true;
      popBy[rt.teams[q.id]] += q.pop;
      // A seat a regent holds counts as the person who will be back to play it.
      if ((q.ai === 0 || q.regent) && rt.teams[q.id] === myTeam) human = true;
    }
    for (const e of state.ents) {
      if (!e.dead && e.k === K_UNIT && e.owner >= 0 && !UNITS[e.type].canGather) worthBy[rt.teams[e.owner]] += worthOf(e);
    }
    let sides = 0; // while three or more teams are left, being behind the leader is not being beaten
    let foeW = 0;
    let foeP = 0;
    for (let t = 0; t < worthBy.length; t++) {
      if (!alive[t]) continue;
      sides++;
      if (t === myTeam) continue;
      if (worthBy[t] > foeW) foeW = worthBy[t];
      if (popBy[t] > foeP) foeP = popBy[t];
    }
    if (human || sides !== 2 || worthBy[myTeam] * 5 >= foeW * 2 || popBy[myTeam] * 5 >= foeP * 3) ai.lost = 0;
    else if (ai.lost === 0) ai.lost = state.tick;
    else if (state.tick - ai.lost >= CONCEDE_TICKS) {
      cmd({ t: 'resign' });
      return;
    }
  }
  const has = (type: string) => (bl[type] ? bl[type].length : 0);
  const builtOf = (type: string) => (bl[type] ? bl[type].filter((b) => b.built) : []);
  const halls = builtOf('hall');
  const hall = halls[0] ?? null;
  const homeE = hall ?? (bl.hall && bl.hall[0]) ?? vils[0] ?? army[0];
  if (!homeE) return;
  const homeX = homeE.x;
  const homeY = homeE.y;
  if (ai.rallyX < 0) {
    const dx = w / 2 - homeX;
    const dy = h / 2 - homeY;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    ai.rallyX = homeX + (dx / d) * 8;
    ai.rallyY = homeY + (dy / d) * 8;
  }
  // The starting outrider becomes the scout.
  if (!ai.scoutId && ai.n <= 2) {
    const s = army.find((u) => u.type === 'scout');
    if (s) {
      ai.scoutId = s.id;
      army.splice(army.indexOf(s), 1);
      scout = s;
    }
  }

  /**
   * Walkable region around home, for placing buildings where villagers can
   * reach them. Looked up afresh every time: placing a building renumbers
   * the regions, so an id remembered from earlier in this decision is stale.
   */
  const homeRegion = (): number => {
    const regions = ensureRegions(state);
    const t = nearestFreeTile(state, Math.floor(homeX), Math.floor(homeY), 8);
    return t >= 0 ? regions[t] : 0;
  };

  // ---- Helpers.
  const pickBuilder = (x: number, y: number): Entity | null => {
    let best: Entity | null = null;
    let bestD = 1e18;
    for (const v of vils) {
      const o = v.order;
      if (o && o.t === 'build') continue;
      let d = dist(v.x, v.y, x, y);
      if (o) d += 6; // prefer idle villagers
      if (v.carry > 0) d += 4;
      if (d < bestD) { bestD = d; best = v; }
    }
    return best;
  };
  const tryBuild = (type: string, cx: number, cy: number, minR: number, maxR: number, margin: number, builder?: Entity | null): boolean => {
    if (!canAfford(p, costOf(type))) return false;
    const spot = findBuildSpot(state, type, cx, cy, minR, maxR, margin, homeRegion());
    if (!spot) return false;
    const b = builder ?? pickBuilder(spot.tx, spot.ty);
    if (!b) return false;
    cmd({ t: 'build', ids: [b.id], type, tx: spot.tx, ty: spot.ty });
    unbuilt++;
    const i = idleVils.indexOf(b);
    if (i >= 0) idleVils.splice(i, 1);
    return true;
  };
  const nearestDropDist = (res: number, x: number, y: number): number => {
    let best = 1e18;
    for (const key in bl) {
      const drop = BUILDINGS[key].dropoff;
      if (!drop || drop.indexOf(res) < 0) continue;
      for (const b of bl[key]) {
        const d = dist(b.x, b.y, x, y);
        if (d < best) best = d;
      }
    }
    return best;
  };

  // ---- Foundations nobody is working on (the builder died or gave up): send
  // someone. One that keeps being abandoned cannot be reached: delete it (the
  // unbuilt share of its cost comes back) so it stops holding up housing and
  // production.
  if (ai.n % 4 === 1) {
    const orph: Record<string, number> = {};
    for (const key in bl) {
      for (const b of bl[key]) {
        if (b.built) continue;
        let staffed = false;
        for (const v of vils) {
          if (v.order && v.order.t === 'build' && v.order.id === b.id) { staffed = true; break; }
        }
        if (staffed) continue;
        const k = (ai.orph[b.id] ?? 0) + 1;
        if (k > ORPHAN_LIMIT) {
          cmd({ t: 'delete', ids: [b.id] });
          unbuilt--;
          continue;
        }
        orph[b.id] = k;
        const v = pickBuilder(b.x, b.y);
        if (v) {
          cmd({ t: 'assist', ids: [v.id], id: b.id });
          const i = idleVils.indexOf(v);
          if (i >= 0) idleVils.splice(i, 1);
        }
      }
    }
    ai.orph = orph;
  }

  // ---- Lost the hall: rebuild it.
  if (has('hall') === 0 && vils.length > 0) {
    tryBuild('hall', homeX, homeY, 0, 14, 1);
  }

  // ---- Age-up intent.
  const ageKey = ['age2', 'age3', 'age4'][p.age];
  const ageNeed = Math.min(lv.ageVils[p.age] ?? 99, lv.vils); // never more villagers than the bot will ever train
  const wantAge = p.age < lv.maxAge && !!ageKey && !p.researching[ageKey] && vils.length >= ageNeed && has('barracks') > 0;
  const ageCost = wantAge ? TECHS[ageKey].cost : [0, 0, 0, 0];
  if (wantAge && hall && canAfford(p, ageCost) && hall.q.length <= 1) {
    cmd({ t: 'research', id: hall.id, tech: ageKey });
  }
  const saving = wantAge && !p.researching[ageKey];
  const thrift = lv.thrift;
  // A thrifty level invests (the next age, upgrades, more buildings) ahead of
  // soldiers only while its army is worth at least PRESSED of its share of
  // the enemy's: enough to hold its town with the hall and towers behind it.
  // Further behind, soldiers come first: a bigger town is no use to a bot that cannot hold it.
  let mates = 0;
  for (const q of state.players) if (!q.defeated && rt.teams[q.id] === myTeam) mates++;
  // (Its outrider is not of its army, but the enemy's outriders are of theirs, since nobody can tell an outrider
  // from a rider that is a soldier: so it counts here, or the bot would feel pressed from the first minute, by
  // riders that stand at their waystones.)
  const pressed = thrift && myWorth + (scout ? worthOf(scout) : 0) < (PRESSED * foeWorth) / Math.max(1, mates);
  /**
   * What is kept aside, by resource: the price of the next age and, for a
   * thrifty level, whatever else comes before soldiers (see `claim`).
   */
  const hold = saving && !pressed ? ageCost.slice() : [0, 0, 0, 0];
  const claim = (cost: number[]) => { for (let r = 0; r < 4; r++) hold[r] += cost[r]; };
  /**
   * Can afford `cost` while keeping the age-up money aside? A thrifty level
   * keeps aside only the resources the purchase would take from: wood is
   * never held up by an age that costs food and gold.
   */
  const spare = (cost: number[]): boolean => {
    if (!thrift) return canAfford(p, saving ? sum4(cost, ageCost) : cost);
    for (let r = 0; r < 4; r++) if (cost[r] > 0 && p.res[r] < cost[r] + hold[r]) return false;
    return true;
  };

  const style = ai.style;
  const [first, second, third] = PRODUCTION[style];
  /** The army this bot means to have: the shares of its style at its age, and its answers to the enemy's army. */
  const plan = { ...COMPOSITION[style][Math.min(3, p.age)] };
  if (lv.counters && enemyN >= 6) {
    const more = answersTo(enemyCls);
    for (const u in more) plan[u] = (plan[u] ?? 0) + more[u];
  }
  /** A thrifty level in the Banner Age puts up the building its army comes from before it lays more farms. */
  const firstDue = thrift && p.age >= 1 && has('barracks') > 0 && has(first) === 0;
  if (thrift) {
    // Soldiers and upgrades are cheap and bought every decision: left alone
    // they keep the stockpile under the price of anything dearer. So the next
    // villager always has its food, and from the Banner Age the wood for a
    // farm, a house or a drop site stays in the yard.
    if (vils.length < lv.vils) claim(costOf('villager'));
    if (p.age >= 1) hold[WOOD] += 100;
  }

  // ---- Villagers.
  // While saving for the next age, pause villagers only once the money is nearly there.
  const pauseVils = saving && p.res[FOOD] < ageCost[FOOD] + 50 && (p.res[FOOD] >= ageCost[FOOD] * 0.5 || vils.length >= ageNeed + 5);
  if (hall && vils.length < lv.vils && !pauseVils) {
    // Every Great Hall keeps a villager in training (the command queues at the hall with the shortest queue).
    let queued = 0;
    let room = 0;
    for (const hl of halls) {
      for (const it of hl.q) if (it.u === 'villager') queued++;
      if (hl.q.length < 2) room++;
    }
    let n = Math.min(room, lv.vils - vils.length - queued);
    const hallIds = halls.map((b) => b.id);
    while (n-- > 0 && canAfford(p, costOf('villager'))) cmd({ t: 'train', ids: hallIds, unit: 'villager' });
  }

  // ---- Housing.
  const cap = Math.min(p.popCap, state.config.popCap);
  let housesPending = 0;
  if (bl.house) for (const b of bl.house) if (!b.built) housesPending++;
  if (p.popCap < state.config.popCap && p.pop + 3 + p.age * 2 >= cap + housesPending * 5 && housesPending < (thrift ? 2 : 1) + (p.age >= 2 ? 1 : 0)) {
    tryBuild('house', homeX, homeY, 6, 20, 1);
  }

  // ---- Idle villagers -> work.
  const totalG = gath[0] + gath[1] + gath[2] + gath[3] + idleVils.length;
  const want = p.age === 0 ? [0.58, 0.42, 0, 0] : p.age === 1 ? [0.46, 0.3, 0.2, 0.04] : [0.4, 0.26, 0.28, 0.06];
  if (p.age === 0 && has('barracks') > 0) { want[2] = 0.08; want[0] = 0.52; want[1] = 0.4; }
  // Lean toward whatever the stockpile is short of.
  for (let r = 0; r < 4; r++) {
    if (thrift) {
      // Counted without what the next age will take, and down to nobody at all
      // on gold or stone that is only piling up (stone buys little: a short pile is plenty).
      const k = 1.45 - (p.res[r] - hold[r]) / (r === STONE ? 220 : 450);
      const lo = r === GOLD || r === STONE ? 0 : 0.35;
      want[r] *= k < lo ? lo : k > 2.2 ? 2.2 : k;
    } else {
      const k = 1.45 - p.res[r] / 450;
      want[r] *= k < 0.35 ? 0.35 : k;
    }
  }
  if (saving) want[FOOD] *= 1.25;
  const wsum0 = want[0] + want[1] + want[2] + want[3];
  for (let r = 0; r < 4; r++) want[r] /= wsum0;
  const hallTile = Math.floor(homeY) * w + Math.floor(homeX);
  let pendingDrop = false;
  /**
   * A tile of `res` for villager `v` to work: around home first, then around
   * the drop sites already built (they may be far from the hall), then
   * anywhere within a long walk. A miss is remembered for a while, so a
   * crowd of idle villagers does not rescan the map every decision.
   */
  const findWork = (v: Entity, res: number): number => {
    if (state.tick < ai.noRes[res]) return -1;
    let tile = findResourceNear(state, hallTile, res, res === FOOD ? 22 : 45, v);
    if (tile < 0 && res !== FOOD) {
      for (const key in bl) {
        if (key === 'hall' || tile >= 0) continue;
        const drop = BUILDINGS[key].dropoff;
        if (!drop || drop.indexOf(res) < 0) continue;
        for (const b of bl[key]) {
          if (!b.built) continue;
          tile = findResourceNear(state, Math.floor(b.y) * w + Math.floor(b.x), res, 14, v);
          if (tile >= 0) break;
        }
      }
      if (tile < 0) tile = findResourceNear(state, hallTile, res, 90, v);
    }
    if (tile < 0) ai.noRes[res] = state.tick + NO_RES_TICKS;
    return tile;
  };
  const assign = (v: Entity, res: number): boolean => {
    if (res === FOOD) {
      const berry = findWork(v, FOOD);
      if (berry >= 0) {
        const bx = (berry % w) + 0.5;
        const by = Math.floor(berry / w) + 0.5;
        if (nearestDropDist(FOOD, bx, by) > 6.5 && !pendingDrop && p.res[WOOD] >= 100) {
          pendingDrop = true;
          if (tryBuild('granary', bx, by, 0, 5, 0, v)) return true;
        }
        if (nearestDropDist(FOOD, bx, by) <= 14) {
          cmd({ t: 'gather', ids: [v.id], tile: berry });
          return true;
        }
      }
      const farm = findFreeFarm(state, v, homeX, homeY, 40);
      if (farm) {
        farm.wk = v.id;
        cmd({ t: 'farm', ids: [v.id], id: farm.id });
        return true;
      }
      if (canAfford(p, costOf('farm')) && (!firstDue || p.res[WOOD] >= costOf('farm')[WOOD] + costOf(first)[WOOD] + hold[WOOD])) {
        // Farms hug a granary or the hall. Not for the walk: a farmer carries nothing (orderFarm() in
        // units.ts). A town that keeps together is one its hall, its towers and its guard can hold.
        const anchors = builtOf('granary').concat(halls);
        for (const a of anchors) {
          if (tryBuild('farm', a.x, a.y, 0, 7, 0, v)) return true;
        }
      }
      return false;
    }
    const tile = findWork(v, res);
    if (tile < 0) return false;
    const tx = (tile % w) + 0.5;
    const ty = Math.floor(tile / w) + 0.5;
    if (nearestDropDist(res, tx, ty) > 6.5 && !pendingDrop && p.res[WOOD] >= 100) {
      pendingDrop = true;
      if (tryBuild(res === WOOD ? 'lumberyard' : 'minecamp', tx, ty, 0, 5, 0, v)) return true;
    }
    cmd({ t: 'gather', ids: [v.id], tile });
    return true;
  };
  const pickRes = (): number[] => {
    // Resources ordered by how far below the desired share they are.
    const order = [0, 1, 2, 3];
    const def = order.map((r) => want[r] * totalG - gath[r]);
    order.sort((a, b) => def[b] - def[a] || a - b);
    return order;
  };
  for (const v of idleVils.slice()) {
    for (const r of pickRes()) {
      if (want[r] <= 0) continue;
      if (assign(v, r)) { gath[r]++; break; }
    }
  }
  // Rebalance one worker at a time.
  if (ai.n % 6 === 0 && totalG > 6) {
    const order = pickRes();
    const lo = order[0];
    const hi = order[3];
    if (want[lo] * totalG - gath[lo] > 1.5 && gath[hi] - want[hi] * totalG > (want[hi] > 0 ? 1.5 : 0.5)) {
      for (const v of vils) {
        const o = v.order;
        const r = o && o.t === 'gather' ? o.res : o && o.t === 'farm' ? FOOD : -1;
        if (r === hi && v.carry === 0) {
          if (assign(v, lo)) break;
        }
      }
    }
  }
  // A thrifty level takes the last villagers off gold or stone it has stopped wanting, one a decision.
  if (thrift && totalG > 6) {
    for (const r of [GOLD, STONE]) {
      if (want[r] > 0 || gath[r] === 0) continue;
      const to = pickRes()[0];
      for (const v of vils) {
        const o = v.order;
        if (o && o.t === 'gather' && o.res === r && v.carry === 0 && assign(v, to)) { gath[r]--; gath[to]++; break; }
      }
    }
  }
  // Long walks mean a new drop site is due.
  if (ai.n % 8 === 3 && p.res[WOOD] >= 100 && unbuilt < 2) {
    for (const v of vils) {
      const o = v.order;
      if (!o || o.t !== 'gather' || o.res === FOOD) continue;
      const tx = (o.tile % w) + 0.5;
      const ty = Math.floor(o.tile / w) + 0.5;
      if (nearestDropDist(o.res, tx, ty) > 7.5) {
        if (tryBuild(o.res === WOOD ? 'lumberyard' : 'minecamp', tx, ty, 0, 5, 0, v)) break;
      }
    }
  }

  // ---- Buildings.
  if (hall && unbuilt < lv.sites) {
    const ring = (type: string) => tryBuild(type, homeX, homeY, 7, 24, 1);
    /** Every building of `type` is standing and training: one more would not sit idle. */
    const busy = (type: string): boolean => {
      for (const b of bl[type] ?? []) if (!b.built || b.q.length === 0) return false;
      return true;
    };
    if (thrift) {
      // Food and wood left over although the buildings are training: time for another one, of the kind
      // that trains what the army is most short of (buildingFor()).
      const over = Math.max(0, p.res[FOOD] - hold[FOOD]) + Math.max(0, p.res[WOOD] - hold[WOOD]);
      const room = (type: string) => has(type) > 0 && has(type) < (type === 'siegeyard' ? YARDS : lv.prod);
      // The first thing on the list that is wanted; its price is kept aside until it is paid.
      let next = '';
      if (has('barracks') === 0) { if (vils.length >= lv.barracksAt) next = 'barracks'; }
      else if (p.age >= 1) {
        if (has(first) === 0) next = first;
        else if (marketDue(p.age, has('market'), over)) next = 'market';
        else if (has('hall') < lv.halls[Math.min(3, p.age)] && vils.length >= 22) next = 'hall';
        else if (lv.upgrades && has('forge') === 0 && army.length >= 4) next = 'forge';
        else if (has(second) === 0 && (army.length >= 6 || p.res[GOLD] - hold[GOLD] > 300)) next = second;
        else if (p.age >= 2 && has(third) === 0 && army.length >= 8) next = third;
        else if (p.age >= 2 && has('siegeyard') === 0 && army.length >= 8) next = 'siegeyard';
        else {
          // Nothing on the list is missing: one more building for what the army is most short of, or a tower.
          if (over > 250) next = buildingFor(plan, myCount, p.age, room, busy);
          if (next === '' && has('tower') < p.age * lv.towers && p.res[STONE] >= 150) next = 'tower';
        }
      }
      if (next) {
        if (!spare(costOf(next))) { if (!pressed || next === first || next === 'barracks') claim(costOf(next)); }
        else if (next === 'hall') tryBuild('hall', homeX, homeY, 9, 28, 1);
        else if (next === 'tower') tryBuild('tower', homeX, homeY, 5, 12, 1);
        else ring(next);
      }
    } else if (has('barracks') === 0 && vils.length >= lv.barracksAt && spare(costOf('barracks'))) ring('barracks');
    else if (p.age >= 1) {
      if (has(first) === 0 && spare(costOf(first))) ring(first);
      else if (has('hall') < lv.halls[Math.min(3, p.age)] && vils.length >= 22 && spare(costOf('hall'))) tryBuild('hall', homeX, homeY, 9, 28, 1);
      else if (lv.upgrades && has('forge') === 0 && spare(costOf('forge')) && army.length >= 4) ring('forge');
      else if (has(second) === 0 && spare(costOf(second)) && army.length >= 6) ring(second);
      else if (p.age >= 2 && has(third) === 0 && spare(costOf(third)) && army.length >= 8) ring(third);
      else if (p.age >= 2 && has('siegeyard') === 0 && spare(costOf('siegeyard')) && army.length >= 8) ring('siegeyard');
      else if (has(first) < lv.prod && p.res[WOOD] > 450 && spare(costOf(first)) && has(first) < 1 + Math.floor(vils.length / 18)) ring(first);
      else if (has('tower') < p.age * lv.towers && p.res[STONE] >= 150 && spare(costOf('tower'))) tryBuild('tower', homeX, homeY, 5, 12, 1);
    }
  }

  // ---- Market: sell a pile for gold, buy what has run out, help an ally in need (ai_market.ts).
  if (thrift) botMarket(state, p, bl.market, hold);

  // ---- Research.
  const planned = Math.min(lv.armyMax, lv.armyFirst + ai.wave * lv.armyGrow + 6);
  if (lv.upgrades && (thrift || ai.n % 3 === 0)) {
    /** Price of the first upgrade that has a building free and is only waiting for the money. */
    let waiting: number[] | null = null;
    const tryTech = (key: string, mil = false): boolean => {
      const t = TECHS[key];
      if (!t || p.techs[key] || p.researching[key] || t.age > p.age) return false;
      if (mil && thrift && army.length < UPGRADE_ARMY * Math.max(1, t.age)) return false;
      if (t.requires) for (const r of t.requires) if (!p.techs[r]) return false;
      const cost = techCost(t, stats.mods);
      const ok = spare(cost);
      if (!ok && (!thrift || waiting)) return false;
      for (const bk in bl) {
        const list = BUILDINGS[bk].techs;
        if (!list || list.indexOf(key) < 0) continue;
        for (const b of bl[bk]) {
          if (b.built && b.q.length === 0) {
            if (!ok) { waiting = cost; return false; }
            cmd({ t: 'research', id: b.id, tech: key });
            return true;
          }
        }
      }
      return false;
    };
    let done = false;
    for (const k of ECO_TECHS) {
      // A thrifty level does not pay to speed up work hardly anyone is doing.
      if (thrift && ((k.startsWith('picks') && gath[GOLD] < 4) || (k.startsWith('chisels') && gath[STONE] < 4))) continue;
      if (!done && tryTech(k)) done = true;
    }
    // A thrifty level keeps aside the price of the first upgrade that is due
    // (for the army: once it is large enough for the upgrade to pay), so it
    // is bought before more soldiers, unless the enemy army is pressing.
    if (!done && army.length >= 5) {
      for (const k of MIL_TECHS) if (!done && tryTech(k, true)) done = true;
      for (const u in LINE_TECHS) {
        if ((myCount[u] ?? 0) < 4) continue;
        for (const k of LINE_TECHS[u]) if (!done && tryTech(k, true)) done = true;
      }
    }
    if (!done && waiting && !pressed) claim(waiting);
  }

  // ---- Military production.
  // The other levels hold the army to the size planned for the next wave and
  // bank the rest. A thrifty level has already kept aside what comes first:
  // from the Banner Age everything else is for soldiers.
  const armyCap = thrift && p.age >= 1 ? lv.armyMax : planned;
  if (army.length < armyCap && p.pop < cap) {
    const comp = { ...plan };
    // Rams bring buildings down. A thrifty level whose waves keep coming back
    // builds more of them and buys them first, or a won war drags on for want
    // of siege. Should a ram cost gold (as the prices stand it does not), the
    // bot's gold waits for the next one when gold is short (`ramGold`).
    const siege = thrift && ai.wave >= 2;
    let ramGold = 0;
    if (p.age >= 2 && army.length >= 8 && (myCount.ram ?? 0) < Math.min(siege ? 8 : 4, 2 + ai.wave)) {
      comp.ram = siege ? 6 : 1.2;
      if (siege && has('siegeyard') > 0 && p.res[GOLD] - hold[GOLD] < costOf('ram')[GOLD]) ramGold = costOf('ram')[GOLD];
    }
    // Gold that food cannot keep up with goes into the soldiers that cost little or no food.
    if (thrift && p.age >= 1 && p.res[GOLD] - hold[GOLD] > 300) {
      const rich = GOLD_RICH[style];
      for (const u in rich) if (UNITS[u].age <= p.age) comp[u] = (comp[u] ?? 0) + rich[u];
    } else if (thrift && p.age >= 1 && p.res[GOLD] - hold[GOLD] < 60 && p.res[FOOD] - hold[FOOD] > 200 && p.res[WOOD] - hold[WOOD] > 200) {
      // And the other way round: food and wood to spare but no gold buys the soldiers that need none.
      comp.spearman = (comp.spearman ?? 0) + 2;
      comp.skirmisher = (comp.skirmisher ?? 0) + 2;
    }
    // No gold and none coming in (the mines are spent): fall back on the units that cost none.
    if (p.res[GOLD] < 45 && gath[GOLD] === 0) {
      comp.spearman = (comp.spearman ?? 0) + 2;
      comp.skirmisher = (comp.skirmisher ?? 0) + 2;
      comp.scout = (comp.scout ?? 0) + 1.5;
    }
    // The kinds furthest below their share, and for a thrifty level the price of those it cannot pay yet.
    const houses = (u: string): number[] => {
      const ids: number[] = [];
      for (const bk in bl) {
        const tr = BUILDINGS[bk].trains;
        if (!tr || tr.indexOf(u) < 0) continue;
        for (const b of bl[bk]) if (b.built && b.q.length < 2) ids.push(b.id);
      }
      return ids;
    };
    orderSoldiers(
      comp, myCount, p.age, lv.batch, thrift,
      (u) => spare(costOf(u)) && !(ramGold > 0 && u !== 'ram' && costOf(u)[GOLD] > 0),
      (u) => houses(u).length > 0,
      (u) => cmd({ t: 'train', ids: houses(u), unit: u }),
      (u) => claim(costOf(u)),
    );
  }

  // ---- Army control.
  // In a match with heroes, a hero that its bot has taken out of the army (ai_heroes.ts: it is hurt, the
  // enemy has the numbers where it stands, it waits for the wave it has got ahead of, or it keeps behind
  // its soldiers in a fight) is no soldier of the army until it is back: nothing below sees it.
  const away = heroDuty(state, p, ai, homeX, homeY, cmd);
  if (away !== 0) {
    let k = 0;
    for (const u of army) if (u.id !== away) army[k++] = u;
    army.length = k;
  }
  // A bot that guards its town (Level.guard) keeps the soldiers it has at home on the defensive stance and
  // meets a scout or a handful of raiders with a picket, where every soldier used to go for whatever came
  // near a hall. `led` is everybody it leads, before the jobs below take soldiers out: their stances are
  // set at the end of this section. A regent sets none: its soldiers have the stances their player gave
  // them, and keep them.
  const guards = lv.guard;
  const led = guards && !p.regent ? army.slice() : null;
  // In a Concord match, soldiers sent to a waystone (ai_concord.ts) are on a job of their own: the rest of
  // this section does not see them until the job is over.
  const onJob = concordDuty(state, p, ai, lv, army, cmd);
  if (onJob.length > 0) {
    let k = 0;
    for (const u of army) if (onJob.indexOf(u.id) < 0) army[k++] = u;
    army.length = k;
  }
  // During an attack the army is split in two: the wave (units committed to
  // the attack) and the reserve (everything trained since, waiting at the
  // rally point). Reserves join in groups, never one at a time, and a spent
  // wave is called off so the next one sets out together and larger.
  const wave: Entity[] = [];
  const reserve: Entity[] = [];
  if (ai.attacking) {
    const inWave = new Set<number>(ai.waveIds);
    for (const u of army) (inWave.has(u.id) ? wave : reserve).push(u);
    ai.waveIds = wave.map((u) => u.id);
  }
  // Threats near home, or near an ally's hall?
  let threat: Entity | null = null;
  let threatD = THREAT_NEAR;
  let allyThreat: Entity | null = null;
  let allyThreatD = lv.team ? 110 : 64;
  let allyFoe = 0; // enemy army value around the allies' halls within that reach
  let nearestEnemyB: Entity | null = null;
  let nearestEnemyBD = 1e18;
  let otherEnemyB: Entity | null = null;
  let otherEnemyBD = 1e18;
  // In a team game the allies all go for the same enemy: the one whose start
  // is nearest to the middle of the team's own starts. Every ally works this
  // out the same way, so their waves meet at one base instead of four.
  let teamSize = 0;
  let focus = -1;
  // Common target. Bots that play as a team (lv.team) follow one of them, the
  // first in seat order: it picks the enemy that is near the team and weak
  // (a small army, few towers), looks again before every beat and changes its
  // mind only for a clearly better target. The others read its pick.
  let leader = -1;
  let teamX = 0;
  let teamY = 0;
  {
    const starts = state.map.starts;
    for (const q of state.players) {
      if (q.defeated || rt.teams[q.id] !== myTeam) continue;
      teamSize++;
      teamX += starts[q.id].x;
      teamY += starts[q.id].y;
      if (leader < 0 && q.ai > 0 && LEVELS[q.ai]?.team) leader = q.id;
    }
    if (teamSize > 1) {
      teamX /= teamSize;
      teamY /= teamSize;
      let bestD = 1e18;
      for (const q of state.players) {
        if (q.defeated || rt.teams[q.id] === myTeam) continue;
        const d = dist(starts[q.id].x, starts[q.id].y, teamX, teamY);
        if (d < bestD) { bestD = d; focus = q.id; }
      }
      if (lv.team && leader >= 0) {
        const pick: number = leader === pid ? ai.focus : (state.players[leader].aiState as AIState | null)?.focus ?? -1;
        const q = pick >= 0 ? state.players[pick] : null;
        if (q && !q.defeated && rt.teams[q.id] !== myTeam) focus = pick;
        else if (leader === pid) ai.focus = -1;
      }
    }
  }
  let ax = homeX;
  let ay = homeY;
  if (ai.attacking && wave.length > 0) {
    ax = 0;
    ay = 0;
    for (const u of wave) { ax += u.x; ay += u.y; }
    ax /= wave.length;
    ay /= wave.length;
  }
  // Strength is counted as the resources spent on the soldiers alive. Only
  // the levels that judge a fight (lv.judge) look at these sums.
  const judge = lv.judge > 0;
  const weigh = judge || (lv.team && teamSize > 1);
  const worth = worthOf;
  const foeBy: number[] = []; // army value of every enemy player, and of the towers and halls that would shoot back
  for (let i = 0; i < state.players.length; i++) foeBy.push(0);
  let foeNear = 0; // enemy army value around the wave ...
  let friendNear = 0; // ... and the team's own there
  let foeHome = 0; // enemy army value around the base
  let foeNigh = 0; // ... and within what a bot that guards its town takes for home
  for (const e of state.ents) {
    if (e.dead) continue;
    if (!areEnemies(state, pid, e.owner)) {
      if (judge && e.k === K_UNIT && e.owner >= 0 && rt.teams[e.owner] === myTeam && !UNITS[e.type].canGather && dist(e.x, e.y, ax, ay) < 13) friendNear += worth(e);
      continue;
    }
    if (e.k === K_UNIT) {
      if (UNITS[e.type].classes.indexOf('villager') >= 0) continue;
      let d = dist(e.x, e.y, homeX, homeY);
      for (let i = 1; i < halls.length; i++) d = Math.min(d, dist(e.x, e.y, halls[i].x, halls[i].y));
      if (d < threatD) { threatD = d; threat = e; }
      const v = e.owner >= 0 ? worth(e) : 0;
      if (d < 20) foeHome += v;
      if (d < GUARD_HOME) foeNigh += v;
      if (weigh && e.owner >= 0) {
        foeBy[e.owner] += v;
        if (dist(e.x, e.y, ax, ay) < 13) foeNear += v;
      }
      if (d < (lv.team ? 110 : allyThreatD)) {
        for (const ah of allyHalls) {
          if (dist(e.x, e.y, ah.x, ah.y) < 14) {
            allyFoe += v;
            if (d < allyThreatD) { allyThreatD = d; allyThreat = e; }
            break;
          }
        }
      }
    } else if (!BUILDINGS[e.type].invulnerable) {
      if (weigh && e.built && e.owner >= 0 && (BUILDINGS[e.type].atk ?? 0) > 0) foeBy[e.owner] += judge ? lv.fort : 250;
      const d = dist(e.x, e.y, ax, ay);
      if (focus >= 0 && e.owner !== focus) {
        if (d < otherEnemyBD) { otherEnemyBD = d; otherEnemyB = e; }
      } else if (d < nearestEnemyBD) { nearestEnemyBD = d; nearestEnemyB = e; }
    }
  }
  if (!nearestEnemyB) nearestEnemyB = otherEnemyB;
  if (lv.team && leader === pid && teamSize > 1 && (ai.focus < 0 || state.tick % TEAM_BEAT >= TEAM_BEAT - FOCUS_WINDOW)) {
    // Near and weak: every 50 of army value (a soldier, roughly) counts like a tile further away.
    const starts = state.map.starts;
    const score = (q: Player) => dist(starts[q.id].x, starts[q.id].y, teamX, teamY) + foeBy[q.id] / 50;
    let best = -1;
    let bestS = 1e18;
    for (const q of state.players) {
      if (q.defeated || rt.teams[q.id] === myTeam) continue;
      const sc = score(q);
      if (sc < bestS) { bestS = sc; best = q.id; }
    }
    if (best >= 0 && (ai.focus < 0 || state.players[ai.focus].defeated || bestS < score(state.players[ai.focus]) * 0.8)) ai.focus = best;
  }
  // With allies, set out on the team's beat (a little under strength is fine: the allies are coming too).
  const onBeat = teamSize <= 1 || state.tick % TEAM_BEAT < lv.think;
  const free = (u: Entity) => !u.order || (u.order.t === 'move' && !u.order.am);
  const idle = (u: Entity) => !u.order && u.queue.length === 0;
  const ids = (list: Entity[]) => list.map((u) => u.id);
  const launchSize = () => {
    const n = Math.min(lv.armyMax - 4, lv.armyFirst + ai.wave * lv.armyGrow);
    return teamSize > 1 ? Math.ceil(n * 0.75) : n;
  };
  const raided = foeHome >= RAID_WORTH || (allyThreat !== null && allyFoe >= RAID_WORTH);
  // In a match with guarded camps, the soldiers a bot has sent at the camp beside its base (ai_camps.ts) are
  // on a job of their own, for the minute it takes: neither the hunt nor the rest of this section sees them
  // until they are done. Not while its town, or an ally's, is under a real attack, and not with soldiers
  // that are on a hunt.
  const atCamp = campDuty(state, p, ai, lv, ai.attacking ? reserve : army, raided, cmd);
  if (atCamp.length > 0) {
    let k = 0;
    for (const u of army) if (atCamp.indexOf(u.id) < 0) army[k++] = u;
    army.length = k;
    k = 0;
    for (const u of reserve) if (atCamp.indexOf(u.id) < 0) reserve[k++] = u;
    reserve.length = k;
  }
  // In a match with the great beast, the soldiers on the team's hunt (ai_beast.ts) are on a job of their own
  // as well: the rest of this section does not see them until the hunt is over. A bot whose town, or an
  // ally's, is under a real attack stays out of the hunt.
  const onHunt = beastDuty(state, p, ai, lv, ai.attacking ? reserve : army, raided, cmd);
  if (onHunt.length > 0) {
    let k = 0;
    for (const u of army) if (onHunt.indexOf(u.id) < 0) army[k++] = u;
    army.length = k;
    k = 0;
    for (const u of reserve) if (onHunt.indexOf(u.id) < 0) reserve[k++] = u;
    reserve.length = k;
  }
  let armyWorth = 0;
  let homeWorth = 0;
  if (judge) {
    for (const u of army) {
      const v = worth(u);
      armyWorth += v;
      if (dist(u.x, u.y, homeX, homeY) < 30) homeWorth += v;
    }
  }
  // What is near home is a real attack (or the bot does not guard its town, and takes whatever comes for
  // one): every soldier answers it, as below. Brutal's call for its army (Level.recall) rings it too.
  const alarm = !guards || foeNigh >= RAID_WORTH || (lv.recall > 0 && ai.attacking && foeHome > 300 && foeHome > homeWorth * lv.recall);
  // A bot that guards its town meets less than that with a picket: soldiers worth GUARD_RATIO times what has
  // come, the nearest first, who go where the nearest of it is, hunt it as soldiers always did (they are on
  // the aggressive stance: see the end of this section) and are called back from further than GUARD_REACH,
  // so that nothing leads them to where an enemy waits that the bot has not counted. They stay the picket
  // while the threat lasts, and the rest of this section does not see them: the army waits where it was,
  // and sets out when its time comes. (A defensive picket was tried first. It could not be led anywhere,
  // and it took a third longer to clear three swords out of a town: docs/BALANCE.md.)
  if (guards && threat && !alarm) {
    const pool = ai.attacking ? reserve : army;
    const was = ai.picket ?? [];
    const out: Entity[] = [];
    const rest: Entity[] = [];
    let have = 0;
    for (const u of pool) {
      if (UNITS[u.type].onlyBuildings) continue;
      if (was.indexOf(u.id) >= 0) { out.push(u); have += worth(u); } else if (free(u) && dist(u.x, u.y, homeX, homeY) < 50) rest.push(u);
    }
    const need = foeNigh * GUARD_RATIO;
    if (have < need || out.length < GUARD_LEAST) {
      const tx = threat.x;
      const ty = threat.y;
      rest.sort((a, b) => dist(a.x, a.y, tx, ty) - dist(b.x, b.y, tx, ty) || a.id - b.id);
      for (const u of rest) {
        if (have >= need && out.length >= GUARD_LEAST) break;
        out.push(u);
        have += worth(u);
      }
    }
    const go: number[] = [];
    const back: number[] = [];
    for (const u of out) {
      let d = dist(u.x, u.y, homeX, homeY);
      for (let i = 1; i < halls.length; i++) d = Math.min(d, dist(u.x, u.y, halls[i].x, halls[i].y));
      if (d > GUARD_REACH) {
        if (!u.order || u.order.t !== 'move' || u.order.am) back.push(u.id);
      } else if (free(u)) go.push(u.id);
    }
    if (back.length > 0) cmd({ t: 'move', ids: back, x: ai.rallyX, y: ai.rallyY });
    if (go.length > 0) cmd({ t: 'move', ids: go, x: threat.x, y: threat.y, am: true });
    ai.picket = ids(out);
    if (out.length > 0) {
      let k = 0;
      for (const u of army) if (out.indexOf(u) < 0) army[k++] = u;
      army.length = k;
      k = 0;
      for (const u of reserve) if (out.indexOf(u) < 0) reserve[k++] = u;
      reserve.length = k;
      if (judge) for (const u of out) armyWorth -= worth(u);
    }
  } else if (ai.picket) {
    ai.picket = undefined;
  }
  /** The army cannot grow any further: go, whatever the enemy has. */
  const full = army.length >= lv.armyMax - 2 || p.pop >= state.config.popCap - 2;
  /** Is the army a match for the one it would meet at `target`, and standing together? */
  const strong = (target: Entity): boolean => {
    if (!judge || full || state.tick - ai.atkTick > lv.patience) return true;
    if (target.owner >= 0 && armyWorth < lv.judge * foeBy[target.owner]) return false;
    let near = 0;
    for (const u of army) if (dist(u.x, u.y, ai.rallyX, ai.rallyY) < 14) near++;
    return near >= army.length * 0.8;
  };
  const launch = (target: Entity) => {
    ai.attacking = true;
    ai.atkTick = state.tick;
    ai.waveSize = army.length;
    ai.waveIds = ids(army);
    cmd({ t: 'move', ids: ai.waveIds, x: target.x, y: target.y, am: true });
  };
  const standDown = () => {
    ai.attacking = false;
    ai.waveIds = [];
    if (army.length > 0) cmd({ t: 'move', ids: ids(army), x: ai.rallyX, y: ai.rallyY });
  };
  /** Idle soldiers of `list` that strayed from the rally point walk back to it. */
  const gather = (list: Entity[]) => {
    const back: number[] = [];
    for (const u of list) if (idle(u) && dist(u.x, u.y, ai.rallyX, ai.rallyY) > 7) back.push(u.id);
    if (back.length > 0) cmd({ t: 'move', ids: back, x: ai.rallyX, y: ai.rallyY, am: true });
  };
  if (threat && alarm) {
    const def: number[] = [];
    for (const u of army) if (free(u) && dist(u.x, u.y, homeX, homeY) < 50 && !UNITS[u.type].onlyBuildings) def.push(u.id);
    if (def.length > 0) cmd({ t: 'move', ids: def, x: threat.x, y: threat.y, am: true });
    if (lv.recall > 0 && ai.attacking && foeHome > 300 && foeHome > homeWorth * lv.recall) {
      // The base is in real danger and the army is away: call it home to fight.
      ai.attacking = false;
      ai.waveIds = [];
      const back: number[] = [];
      for (const u of army) if (!UNITS[u.type].onlyBuildings) back.push(u.id);
      if (back.length > 0) cmd({ t: 'move', ids: back, x: threat.x, y: threat.y, am: true });
    }
  } else if (ai.attacking) {
    // A siege that drags on commits more, like a lost wave would: the army target grows.
    if (state.tick - ai.atkTick > ESCALATE_TICKS) {
      ai.wave++;
      ai.atkTick = state.tick;
    }
    if (!nearestEnemyB) {
      standDown();
    } else if (wave.length < Math.max(3, ai.waveSize * 0.3)) {
      // The wave is spent. Go again at once if the reserve is already a wave by itself, else regroup.
      ai.wave++;
      if (reserve.length >= launchSize() && state.tick >= lv.firstAttack * 20 && strong(nearestEnemyB)) launch(nearestEnemyB);
      else standDown();
    } else if (judge && !full && foeNear > friendNear * 1.4) {
      // Outmatched where it stands: pull back and come again with more.
      ai.wave++;
      standDown();
    } else {
      if (lv.team && allyThreat && allyFoe >= RAID_WORTH && reserve.length >= 4) {
        // The wave is away but the reserve is at home: it goes to the ally under a real attack
        // (not after a scout passing by: then it reinforces the wave as usual).
        const help: number[] = [];
        for (const u of reserve) if (free(u) && !UNITS[u.type].onlyBuildings) help.push(u.id);
        if (help.length > 0) cmd({ t: 'move', ids: help, x: allyThreat.x, y: allyThreat.y, am: true });
      } else if (reserve.length >= Math.max(4, Math.ceil(ai.waveSize * 0.25))) {
        for (const u of reserve) ai.waveIds.push(u.id);
        cmd({ t: 'move', ids: ids(reserve), x: nearestEnemyB.x, y: nearestEnemyB.y, am: true });
      } else {
        gather(reserve);
      }
      const on: number[] = [];
      for (const u of wave) if (idle(u)) on.push(u.id);
      if (on.length > 0) cmd({ t: 'move', ids: on, x: nearestEnemyB.x, y: nearestEnemyB.y, am: true });
    }
  } else if (onBeat && (army.length >= launchSize() || full) && state.tick >= lv.firstAttack * 20 && nearestEnemyB && strong(nearestEnemyB)
    && !(lv.team && allyThreat && allyFoe >= RAID_WORTH) && onHunt.length === 0) {
    // (`full`: after many waves the size asked for can be more than the population cap leaves room for.)
    // (Not while its soldiers are on a hunt: what is left at home, siege engines at most, is no attack wave.)
    launch(nearestEnemyB);
  } else if (allyThreat && army.length >= 5) {
    // An ally's base is under attack and ours is not: go and help.
    const help: number[] = [];
    for (const u of army) if (free(u) && !UNITS[u.type].onlyBuildings) help.push(u.id);
    if (help.length > 0) cmd({ t: 'move', ids: help, x: allyThreat.x, y: allyThreat.y, am: true });
  } else {
    gather(army);
  }
  // The stances of a bot that guards its town. Whoever is at home stands on the defensive stance while
  // nothing worth an alarm is near: such a soldier fights what comes within DEFENSIVE_LEASH of where it
  // stands or of the way the bot sends it, and goes back, so a rider that shows itself draws nobody off. The
  // wave, the picket, the soldiers on a job, everybody away from home and, in an alarm, everybody are
  // aggressive, as a bot's soldiers always were. (After the orders above, so that a wave that has just set
  // out is one. A hero that the bot has taken out of the army is not among `led`: ai_heroes.ts holds it by
  // a stance of its own.)
  if (led) {
    const inWave = ai.attacking ? new Set<number>(ai.waveIds) : null;
    const picket = ai.picket ?? [];
    const hold: number[] = [];
    const loose: number[] = [];
    for (const u of led) {
      const home = !alarm && !(inWave && inWave.has(u.id)) && picket.indexOf(u.id) < 0 && onJob.indexOf(u.id) < 0 && atCamp.indexOf(u.id) < 0
        && onHunt.indexOf(u.id) < 0 && dist(u.x, u.y, homeX, homeY) < GUARD_HOME;
      if (u.stance !== (home ? STANCE_DEFENSIVE : STANCE_AGGRESSIVE)) (home ? hold : loose).push(u.id);
    }
    if (hold.length > 0) cmd({ t: 'stance', ids: hold, s: STANCE_DEFENSIVE });
    if (loose.length > 0) cmd({ t: 'stance', ids: loose, s: STANCE_AGGRESSIVE });
  }
  // In a match with heroes, the soldiers that can bring an enemy's hero down turn on it (ai_fell.ts). It
  // comes last, so that it has the last word: whatever this section has just told those soldiers, they go
  // for the hero, and they are this section's again when it has fallen or got away.
  fellDuty(state, p, ai, army, cmd);

  // ---- The outrider: its own waystone, then those on its team's side, and away from what outmatches it (ai_scout.ts).
  scoutDuty(state, p, ai, scout, stones, cmd);
}

/**
 * Find a spot for a building near (cx,cy), searching outward ring by ring.
 * `margin` keeps a 1-tile lane to other buildings. `reg` (if > 0) requires
 * the spot to border the given walkable region so builders can reach it.
 */
export function findBuildSpot(
  state: GameState, type: string, cx: number, cy: number, minR: number, maxR: number, margin: number, reg: number,
): { tx: number; ty: number } | null {
  const size = BUILDINGS[type].size;
  const { w, h } = state.map;
  const { bgrid, block } = state.rt;
  const regions = ensureRegions(state);
  const ox = Math.floor(cx - size / 2);
  const oy = Math.floor(cy - size / 2);
  let best: { tx: number; ty: number } | null = null;
  let bestD = 1e18;
  const consider = (tx: number, ty: number) => {
    if (!canPlace(state, type, tx, ty)) return;
    let touches = reg <= 0;
    for (let y = ty - 1; y <= ty + size; y++) {
      for (let x = tx - 1; x <= tx + size; x++) {
        if (x >= tx && x < tx + size && y >= ty && y < ty + size) continue;
        if (x < 0 || y < 0 || x >= w || y >= h) { if (margin) return; continue; }
        const i = y * w + x;
        if (margin && bgrid[i] !== 0) return;
        if (!touches && block[i] === 0 && regions[i] === reg) touches = true;
      }
    }
    if (!touches) return;
    const dx = tx + size / 2 - cx;
    const dy = ty + size / 2 - cy;
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = { tx, ty }; }
  };
  for (let r = minR; r <= maxR; r++) {
    if (r === 0) consider(ox, oy);
    else {
      for (let d = -r; d <= r; d++) {
        consider(ox + d, oy - r);
        consider(ox + d, oy + r);
        if (d > -r && d < r) {
          consider(ox - r, oy + d);
          consider(ox + r, oy + d);
        }
      }
    }
    if (best && (r + 1) * (r + 1) > bestD) break;
  }
  return best;
}

export { GOLD, RT_TO_RES };
