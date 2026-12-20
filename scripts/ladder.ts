// Ladder: many bot-versus-bot games, summarised. The tool for checking the bot
// levels against each other, faction win rates, pacing and game length
// (see docs/BALANCE.md).
//
//   npx tsx scripts/ladder.ts [key=value ...]
//
//   a=3 b=3            bot level of every player on side A and on side B (1 easy .. 4 brutal)
//   fa=cycle fb=mirror faction of side A: a faction key, or "cycle" (a different one every round). Faction of
//                      side B: a key, "mirror" (the same as A, the default for level tests) or "cycle" (every
//                      other faction in turn: 12 rounds cover every pairing from both sides, and the maps move
//                      on by one after every 12, so with three maps 36 rounds, which is 72 games, play every
//                      pairing on every map from both sides)
//   teams=1v1          size of the two sides: 1v1, 2v2, 3v3, 4v4 or uneven such as 2v1
//   maps=steppe,gloamwood   map types to rotate through (default: every map type there is)
//   games=10           number of games
//   seed=1             seed of the first round; a round is one map, played twice with the seats swapped
//                      (once with swap=0)
//   minutes=60         give up on a game after this many game minutes
//   swap=1             side A takes the first seats in even games and the last seats in odd ones (0 = always first).
//                      With swap=0 and two sides that are the same in everything, every game is a match of its own
//                      and side A's share of the decided games is what the first seats are worth. Every summary
//                      also says how often the side that sat to the east of the other won, and the side to the
//                      south: nothing in the rules is meant to make a seat or a side of the map worth anything
//                      (docs/BALANCE.md, "The outriders")
//   shard=0/2          play only the games whose number % 2 is 0: run "shard=0/2" and "shard=1/2" side by side
//   out=FILE           append one JSON line per game to FILE
//   in=FILE,FILE       play nothing: read the games from files written with out= and print them and the summary
//                      (give the same arguments as the run that wrote them: the summary's headings come from them)
//   pop=200 res=1      population cap and starting resources
//   concord=10 limit=90  a Concord countdown and a time limit, in minutes (both off unless given). With a Concord
//                      every game also reports its countdowns: who started them, how long they ran, what ended them
//   mode=keepfall      game mode (a MODES key; default standard). A Keepfall game also reports when the first
//                      building was razed, the first keep fell and the first player was out, what each side razed,
//                      the keeps among it and the yards its villagers built, and its peak soldiers
//   wilds=0            no great beast (the default is a match with one, as the menus have it). With the beast every
//                      game also reports its fights: who began each, how long it took, what it cost, who was paid;
//                      and the summary has the falls of a game one by one, since the beast comes back tougher
//   beastpay=0         an experiment, not a way to play: a kill of the great beast pays nothing (the food and
//                      gold are taken back in the tick they are paid, and the boon is not given), while the bots
//                      go for it as before. Against the same line without it, this says what the reward does to
//                      a match: the two play the same game up to the first fall. beastpay=boon pays the boon
//                      alone and beastpay=res the food and gold alone, to tell the two halves of the reward apart
//   camps=0            no guarded camps (the default is a match with them, as the menus have it). With camps every
//                      game also reports how many each side cleared, when it cleared its first, what the guards
//                      killed and how many were cleared by somebody other than the player they lie beside
//   camppay=0          an experiment, like beastpay=0: a cleared camp pays nothing (the hoard is taken back in
//                      the tick it is paid), while the bots go for their camps as before
//   heroes=1           a hero for every player (off unless asked for, as in the menus). The two sides lead the same
//                      classes, a different set every four rounds (in which, with the factions in rotation,
//                      every faction leads each of them equally often, on either side); in a 2v2 that is four
//                      sets in sixteen rounds. heroes=oathblade,wayseer gives every side those
//                      classes in that order. With heroes every game also reports the levels its heroes ended
//                      at, how often they fell, and how the two sides' heroes stood at minute 15; and the
//                      summary says when the levels came: how many heroes had each, and by what minute half did
//   ha=bulwark hb=wayseer   with heroes=1: the classes of side A's players and of side B's, in order, where the
//                      two sides are not to lead the same ones. With the factions mirrored and the levels equal,
//                      the classes are then all that sets the sides apart: a class against a class
//   heroxp=0           an experiment, like beastpay=0: heroes learn nothing (what a hero gains is taken back in
//                      the tick it gains it, so every hero stays at its first level), while the bots lead them as
//                      before. Against the same line without it, this says what the levels do to a match.
//                      heroxp=A lets only side A's heroes learn (heroxp=B only side B's): what the levels are
//                      worth to a side, the two being the same in all else
//   herofor=A          an experiment: only side A has heroes (herofor=B: only side B). The other side's are taken
//                      off the map in the first tick and do not come back, and its bots play as they do in a
//                      match without heroes. This says what a hero is worth to a side
//   wb=2               an experiment, in a match with heroes: a fallen hero of side B waits twice as long for its
//                      return as the rules have it (wa= for side A; any number, 0.5 is half as long). The two
//                      sides are the same in all else, so this says what the wait is worth: how much a fall costs
//   herocare=A         an experiment, in a match with heroes: only the bots of side A look after their heroes
//                      (ai_heroes.ts), and the bots of side B lead theirs as one more soldier, which stays to
//                      the end of every fight. herocare=B is the other way round, and herocare=0 switches it
//                      off for both. This says what the care is worth: the two sides are the same in all else
//   herohunt=A         an experiment, in a match with heroes: only the bots of side A send their soldiers at an
//                      enemy's hero that they can bring down (ai_fell.ts), and the soldiers of side B strike at
//                      whatever stands nearest, as every bot's did before. herohunt=B is the other way round, and
//                      herohunt=0 switches it off for both. With heroes every summary says how often each side
//                      went for a hero, how often such a hunt ended with the hero down, and how often a hero
//                      that had just come back from its fall fell again within a quarter of a minute
//   order=B            an experiment: the bots of side B decide before those of side A. As the game has it, a
//                      bot decides for the first time at tick 20 + 3 x its seat and then at every think of
//                      its level, so the first seats decide a few ticks before the last ones for the whole
//                      match. order=B gives side B's bots the earlier ticks whichever seats they sit in,
//                      order=A gives them to side A's, and order=same lets every bot decide in the same tick
//                      (they are still taken in the order of their seats within it). With swap=0 and two sides
//                      that are the same in everything, this says how much of what a seat is worth is the
//                      order of deciding: side A sits in the first seats, and order=B takes that from it
//   sa=infantry sb=archers   an experiment: the army every bot of side A favours, and of side B: archers, riders
//                      or infantry. As the game has it, a bot draws that in the first tick of a match (pickStyle()
//                      in ai.ts: three times in four the one its faction is good at), and it is the only thing a
//                      match between bots throws dice for. Give one side or both. With the factions mirrored,
//                      the armies are then all that sets the sides apart: an army against an army. With both
//                      sides given the same one, a ladder that compares factions compares the factions alone
//   try=name,name      an experiment: play with trial changes to the game (scripts/trials.ts lists them and says
//                      how to add one: other numbers for a unit, other shares for a bot's army). They hold for
//                      both sides of every game; against the same line without them, this says what a change
//                      would do. A trial that is a switch in the bots' code can be given to one side alone,
//                      try=name.A: with both sides the same in all else (sa=archers sb=archers), that says
//                      whether the change makes a bot better
//   quiet=1            print only the summary
//
// Every game's line also says what the living soldiers of each side cost, per player, at minutes 12, 16, 20
// and 24 ("army@12/16/20/24": which side had the larger army on the way, where the winner only says who had
// it at the end), and when each side lost its first player ("first out"); the summary gives the means, and
// for team games which side lost a player first and how often that side went on to lose the match.
//
// Example: is Hard clearly better than Medium?
//   npx tsx scripts/ladder.ts a=3 b=2 games=20
// Keepfall between Hard bots, 4v4, two shards side by side:
//   npx tsx scripts/ladder.ts teams=4v4 mode=keepfall games=4 shard=0/2
import { appendFileSync, readFileSync } from 'node:fs';
import { applyTrials, seatTrials, trialText } from './trials';
import type { AIState } from '../src/sim/ai';
import { noFell } from '../src/sim/ai_fell';
import { noCare } from '../src/sim/ai_heroes';
import {
  AGE_NAMES, AI_NAMES, beastBounty, BUILDINGS, CAMP_PRIZE, CAMP_R, createGame, defaultConfig, FACTION_KEYS, FOOD, GOLD, hashState, HERO_KEYS, heroOf,
  HEROES, K_UNIT, MAP_TYPES, maxHpOf, refreshStats, step, teamScores, UNITS, WILD, WON_BY_CONCORD, WON_BY_TIME,
} from '../src/sim';

const opt: Record<string, string> = {};
for (const a of process.argv.slice(2)) {
  const eq = a.indexOf('=');
  if (eq > 0) opt[a.slice(0, eq)] = a.slice(eq + 1);
}
const num = (k: string, d: number) => (opt[k] !== undefined ? Number(opt[k]) : d);
/** try=: trial changes to the game's data, made before any game is set up. */
const trials = applyTrials(opt.try);
const levelA = num('a', 3);
const levelB = num('b', 3);
const fa = opt.fa ?? 'cycle';
const fb = opt.fb ?? 'mirror';
const sizes = (opt.teams ?? '1v1').split('v').map(Number);
if (sizes.length !== 2 || !(sizes[0] > 0) || !(sizes[1] > 0)) throw new Error('teams= needs two sides, for example 1v1 or 4v4');
const maps = opt.maps ? opt.maps.split(',') : Object.keys(MAP_TYPES);
const games = num('games', 10);
const seed0 = num('seed', 1);
const minutes = num('minutes', 60);
const swap = (opt.swap ?? '1') === '1';
const [shardI, shardN] = (opt.shard ?? '0/1').split('/').map(Number);
const quiet = opt.quiet === '1';
const keepfall = opt.mode === 'keepfall';
/** beastpay=0, boon or res: a kill of the great beast pays nothing, or only half of what it pays (an experiment: what does the reward do to a match?). */
const beastPay = opt.beastpay ?? '1';
if (!['0', '1', 'boon', 'res'].includes(beastPay)) throw new Error('beastpay= is 0, boon or res');
const payRes = beastPay === '1' || beastPay === 'res';
const payBoon = beastPay === '1' || beastPay === 'boon';
/** camppay=0: a cleared camp pays nothing (an experiment: what does the hoard do to a match?). */
const campPay = (opt.camppay ?? '1') !== '0';
/** heroes=1, or a list of classes for the players of each side in order: a match with heroes. */
const heroesOn = !!opt.heroes && opt.heroes !== '0';
const classList = (k: string): string[] => {
  const list = opt[k] && opt[k] !== '1' ? opt[k].split(',') : [];
  for (const c of list) if (!Object.hasOwn(HEROES, c)) throw new Error(`${k}=: "${c}" is not a class of hero (${HERO_KEYS.join(', ')})`);
  return list;
};
const heroPicks = heroesOn ? classList('heroes') : [];
/**
 * The level that was the last one once. A hero's levels have no end now, and the summary still says when the
 * eighth came, so that a ladder can be read beside the ones on record (docs/BALANCE.md).
 */
const EIGHTH = 8;
/** ha= and hb=: the classes of side A's players and of side B's, where the two sides are not to lead the same ones. */
const heroPicksOf: Record<string, string[]> = { A: classList('ha'), B: classList('hb') };
if (!heroesOn && (heroPicksOf.A.length > 0 || heroPicksOf.B.length > 0)) throw new Error('ha= and hb= need heroes=1');
/** heroxp=0, A or B: no hero learns anything, or only that side's do (an experiment: what do the levels do to a match?). */
const heroXp = opt.heroxp ?? '1';
if (!['0', '1', 'A', 'B'].includes(heroXp)) throw new Error('heroxp= is 0, A or B');
const learns = (side: string): boolean => heroXp === '1' || heroXp === side;
/** herofor=A or B: only that side has heroes (an experiment: what is a hero worth to a side?). */
const heroFor = opt.herofor ?? '';
/** wa= and wb=: the wait of a fallen hero of each side, as a multiple of what the rules have (an experiment). */
const waitOf: Record<string, number> = { A: num('wa', 1), B: num('wb', 1) };
if (!(waitOf.A > 0) || !(waitOf.B > 0)) throw new Error('wa= and wb= are numbers above 0');
if (!heroesOn && (waitOf.A !== 1 || waitOf.B !== 1)) throw new Error('wa= and wb= need heroes=1');
if (!['', 'A', 'B'].includes(heroFor)) throw new Error('herofor= is A or B');
if (heroFor !== '' && !heroesOn) throw new Error('herofor= needs heroes=1');
/** herocare=A, B or 0: only that side's bots look after their heroes, or none do (an experiment: what is the care worth?). */
const heroCare = opt.herocare ?? '1';
if (!['0', '1', 'A', 'B'].includes(heroCare)) throw new Error('herocare= is A, B or 0');
/** A hero that falls within this many seconds of its return came back into the enemy: the summary counts them. */
const RETURN_SECS = 15;
/** herohunt=A, B or 0: only that side's bots send their soldiers at an enemy's hero, or none do (an experiment: what is going for the hero worth?). */
const heroHunt = opt.herohunt ?? '1';
if (!['0', '1', 'A', 'B'].includes(heroHunt)) throw new Error('herohunt= is A, B or 0');
/** sa=, sb=: the army every bot of a side favours, in place of the one it draws (AIState.style: 0 archers, 1 riders, 2 infantry). -1: as drawn. */
const STYLES = ['archers', 'riders', 'infantry'];
const styleOpt = (key: string): number => {
  const v = opt[key];
  if (v === undefined) return -1;
  if (!STYLES.includes(v)) throw new Error(`${key}= is ${STYLES.join(', ')}`);
  return STYLES.indexOf(v);
};
const styleFor: Record<string, number> = { A: styleOpt('sa'), B: styleOpt('sb') };
/** order=A, B or same: which side's bots decide first, or all in one tick (an experiment: what is deciding first worth?). 'seat' is the game's own order. */
const decideFirst = opt.order ?? 'seat';
if (!['seat', 'A', 'B', 'same'].includes(decideFirst)) throw new Error('order= is A, B or same');

interface SideStats {
  ages: (number | null)[]; // minutes at which the side's first player reached age 1, 2, 3
  vils10: number;
  vils20: number;
  peakArmy: number;
  peakPop: number;
  factions: string[];
  trained: Record<string, number>;
  float15: number;
  kills: number;
  lost: number;
  /**
   * What the side's dead soldiers cost (food, wood and gold), by what killed them: a kind of soldier,
   * 'buildings', 'the wilds', or 'nothing' (no killer: a unit lost with its player). Not in files written
   * before this was recorded.
   */
  lostTo?: Record<string, number>;
  /**
   * What the side's living soldiers cost (food, wood and gold), per player, at minutes 12, 16, 20 and 24;
   * null where the game was over by then. Not in files written before this was recorded.
   */
  armyAt?: (number | null)[];
  /** The minute at which the side lost its first player, or null. Not in files written before this was recorded. */
  firstOut?: number | null;
}
/** The minutes at which a game's armies are weighed (SideStats.armyAt). */
const ARMY_AT = [12, 16, 20, 24];
/** One Concord countdown: which side held most waystones, when it began, how long it ran and what ended it. */
interface ConcordRun {
  side: string;
  /** Minute it started, and minutes it ran. */
  start: number;
  ran: number;
  /**
   * 'won' (it ran out), 'open' (the match ended another way first), or what took the waystone that broke it:
   * 'soldiers', 'scout' (one or two outriders by themselves), 'villagers', or 'defeat' (the player holding it fell).
   */
  end: string;
}
/** One fight with the great beast: from its first wound to its fall, or to its being whole again. */
interface BeastFight {
  /** The side that began it ('-': nobody's). */
  by?: string;
  /** The side that began it; once the beast has fallen, the side that was paid for it ('-': nobody). */
  side: string;
  /** Minute of the first wound, and the seconds the fight took. */
  start: number;
  secs: number;
  /** 'slain', 'left' (it was let go and mended), or 'open' (the match ended first). */
  end: string;
  /** Soldiers alive on each side when it began, and the units of each side the beast killed in it. */
  army: Record<string, number>;
  killed: Record<string, number>;
}
/** One clearing of a guarded camp. */
interface CampClear {
  /** Minute its last guard fell. */
  at: number;
  /** The side that had its hoard ('-': nobody), and the side of the player beside whose base it lies. */
  side: string;
  home: string;
  /** It went to the very player it was laid out for. */
  own: boolean;
  /** Units of each side that the camp's guards killed since it was last full. */
  killed: Record<string, number>;
}
/** The heroes of one match, by side. */
interface HeroRecord {
  /** The classes of each side's players in order, and the level each ended at. */
  classes: Record<string, string[]>;
  levels: Record<string, number[]>;
  /** How often the heroes of each side fell. */
  falls: Record<string, number>;
  /** The levels the heroes of each side had between them at minute 15 (null: the match was over by then). */
  at15: Record<string, number> | null;
  /** The side whose hero fell first and the minute it fell (null: no hero fell). */
  firstFall: { side: string; at: number } | null;
  /** Minute the first hero had the last level (null: none got there). */
  top: number | null;
  /** Every level a hero gained and kept: its class, the level and the minute. */
  ups: { cls: string; level: number; at: number }[];
  /** How often the bots of each side sent their soldiers at an enemy's hero, and how many of those hunts ended with the hero down. */
  hunts: Record<string, number>;
  felled: Record<string, number>;
  /** How often a fallen hero of each side came back, and how many of those fell again within RETURN_SECS seconds. */
  returns: Record<string, number>;
  refell: Record<string, number>;
}
interface GameResult {
  g: number;
  map: string;
  seed: number;
  swapped: boolean;
  winner: 'A' | 'B' | 'draw' | 'none';
  minutes: number;
  A: SideStats;
  B: SideStats;
  errors: number;
  lastError: string;
  idleVils: number;
  /** How the match was won: 0 conquest (or no winner), 1 Concord, 2 the time limit (GameState.wonBy). */
  wonBy: number;
  /** Every Concord countdown of the match, in order. */
  runs: ConcordRun[];
  /** Team score and soldiers alive at the end, by side. */
  score: Record<string, number>;
  armyEnd: Record<string, number>;
  /** Hash of the final state: the same game on any machine must end on the same one. */
  hash: number;
  /** Where the sides sat: the middle of side A's starts less the middle of side B's, in tiles (x grows to the east, y to the south). */
  place?: { dx: number; dy: number };
  /** Keepfall: minute of the first raze, of the first keep that fell and of the first player out (null: never), and by side: razes, keeps among them, yards built, most soldiers at once. */
  kf?: { firstRaze: number | null; firstRazed: number | null; firstOut: number | null; razes: Record<string, number>; razed: Record<string, number>; yards: Record<string, number>; peakSoldiers: Record<string, number> };
  /** In a match with the great beast: its fights, in order. */
  beast?: BeastFight[];
  /** In a match with guarded camps: every clearing, in order. */
  camps?: CampClear[];
  /** In a match with heroes: where they got to. */
  heroes?: HeroRecord;
}

function play(g: number): GameResult {
  const round = swap ? Math.floor(g / 2) : g;
  const nf = FACTION_KEYS.length;
  // With the factions of both sides in rotation (fb=cycle) the pairings come round every nf * (nf - 1) rounds,
  // and three maps go into twelve: every pairing would meet on one map for ever, and a pair of factions
  // would know one map only when it is side B's. So the maps move on by one each time the pairings have
  // come round. Every other ladder plays the maps it always played.
  const lap = fb === 'cycle' ? Math.floor(round / (nf * (nf - 1))) : 0;
  const map = maps[(round + lap) % maps.length];
  const seed = seed0 + round;
  const swapped = swap && g % 2 === 1;
  const factionOf = (side: string, i: number): string => {
    const ia = (round + i) % nf;
    const a = fa === 'cycle' ? FACTION_KEYS[ia] : fa;
    if (side === 'A' || fb === 'mirror') return a;
    if (fb === 'cycle') return FACTION_KEYS[(FACTION_KEYS.indexOf(a) + 1 + (Math.floor(round / nf) % (nf - 1))) % nf];
    return fb;
  };
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = map;
  if (opt.pop) cfg.popCap = Number(opt.pop);
  if (opt.res) cfg.startRes = Number(opt.res);
  if (opt.concord) cfg.concord = Number(opt.concord);
  if (opt.limit) cfg.timeLimit = Number(opt.limit);
  if (opt.mode) cfg.mode = opt.mode;
  cfg.wilds = opt.wilds !== '0';
  cfg.camps = opt.camps !== '0';
  cfg.heroes = heroesOn;
  // Both sides lead the same classes, so that a ladder compares the sides and not the classes: the ones
  // asked for, or a different set every round. Unless a side has a list of its own (ha=, hb=).
  const classOf = (side: string, i: number): string => {
    const list = heroPicksOf[side].length > 0 ? heroPicksOf[side] : heroPicks;
    // The set stays for as many rounds as there are factions and then moves on by one. In those rounds a seat
    // of either side has had every faction in turn (fa=cycle, fb=cycle), so every faction has led each class
    // of the set equally often: a set that moved with the factions would give a faction the same class in
    // every game, and the ladder would take the one for the other.
    return list.length > 0 ? list[i % list.length] : HERO_KEYS[(i + Math.floor(round / FACTION_KEYS.length)) % HERO_KEYS.length];
  };
  cfg.players = [];
  const sideOf: string[] = [];
  const first = swapped ? 'B' : 'A';
  const order = [first, first === 'A' ? 'B' : 'A'];
  for (let t = 0; t < 2; t++) {
    const side = order[t];
    const size = side === 'A' ? sizes[0] : sizes[1];
    for (let i = 0; i < size; i++) {
      cfg.players.push({
        name: `${side}${i + 1}`,
        team: t,
        color: cfg.players.length,
        faction: factionOf(side, i),
        ai: side === 'A' ? levelA : levelB,
        ...(heroesOn ? { hero: classOf(side, i) } : {}),
      });
      sideOf.push(side);
    }
  }
  seatTrials(sideOf);
  const s = createGame(cfg);
  // Where the two sides sit on this map, for the summary's line on the sides of the map.
  const place = { dx: 0, dy: 0 };
  s.map.starts.forEach((st, i) => {
    if (i >= sideOf.length) return;
    const k = (sideOf[i] === 'A' ? 1 : -1) / (sideOf[i] === 'A' ? sizes[0] : sizes[1]);
    place.dx += st.x * k;
    place.dy += st.y * k;
  });
  const mk = (): SideStats => ({ ages: [null, null, null], vils10: 0, vils20: 0, peakArmy: 0, peakPop: 0, factions: [], trained: {}, float15: 0, kills: 0, lost: 0, lostTo: {}, armyAt: ARMY_AT.map(() => null), firstOut: null });
  const stats: Record<string, SideStats> = { A: mk(), B: mk() };
  for (const p of s.players) stats[sideOf[p.id]].factions.push(p.faction);
  const census = () => {
    const vils: Record<string, number> = { A: 0, B: 0 };
    const army: Record<string, number> = { A: 0, B: 0 };
    const worth: Record<string, number> = { A: 0, B: 0 };
    for (const e of s.ents) {
      if (e.k !== K_UNIT || e.owner < 0 || e.dead) continue;
      if (e.type === 'villager') vils[sideOf[e.owner]]++;
      else {
        army[sideOf[e.owner]]++;
        const c = UNITS[e.type].cost;
        if (!UNITS[e.type].hero) worth[sideOf[e.owner]] += c[0] + c[1] + c[2];
      }
    }
    return { vils, army, worth };
  };
  // Concord countdowns: a waystone that goes neutral is remembered, so a broken countdown can say what broke it.
  const runs: ConcordRun[] = [];
  let run: ConcordRun | null = null;
  let loss = { tick: -100, id: 0, prev: -1 };
  const brokenBy = (holder: number): string => {
    if (s.tick - loss.tick > 10) return 'other';
    if (loss.prev >= 0 && s.players[loss.prev].defeated) return 'defeat';
    const stone = s.rt.byId.get(loss.id);
    if (!stone) return 'other';
    let soldiers = 0;
    let scouts = 0;
    let vils = 0;
    for (const e of s.ents) {
      if (e.k !== K_UNIT || e.dead || e.owner < 0 || s.players[e.owner].team === holder) continue;
      const dx = e.x - stone.x;
      const dy = e.y - stone.y;
      if (dx * dx + dy * dy > 36) continue;
      if (e.type === 'villager') vils++;
      else if (e.type === 'scout') scouts++;
      else soldiers++;
    }
    return soldiers > 0 || scouts > 2 ? 'soldiers' : scouts > 0 ? 'scout' : vils > 0 ? 'villagers' : 'other';
  };
  const kf = { firstRaze: null as number | null, firstRazed: null as number | null, firstOut: null as number | null, razes: { A: 0, B: 0 } as Record<string, number>, razed: { A: 0, B: 0 } as Record<string, number>, yards: { A: 0, B: 0 } as Record<string, number>, peakSoldiers: { A: 0, B: 0 } as Record<string, number> };
  // The great beast: a fight runs from its first wound to its fall, or until it has been let go and is whole again.
  const fights: BeastFight[] = [];
  let fight: BeastFight | null = null;
  // The guarded camps: every clearing, and what the guards of each camp have killed since it was last full.
  const clears: CampClear[] = [];
  const campKills = s.camps.map(() => ({ A: 0, B: 0 } as Record<string, number>));
  /** The camp on whose ground the point lies (a little beyond the ring: a soldier struck at its edge), or -1. */
  const campAt = (x: number, y: number): number => {
    for (let c = 0; c < s.camps.length; c++) {
      const dx = x - s.camps[c].x;
      const dy = y - s.camps[c].y;
      if (dx * dx + dy * dy <= (CAMP_R + 2) * (CAMP_R + 2)) return c;
    }
    return -1;
  };
  // The heroes: who fell first, when the first had the last level, and how the sides stood at minute 15.
  const heroes: HeroRecord = { classes: { A: [], B: [] }, levels: { A: [], B: [] }, falls: { A: 0, B: 0 }, at15: null, firstFall: null, top: null, ups: [], hunts: { A: 0, B: 0 }, felled: { A: 0, B: 0 }, returns: { A: 0, B: 0 }, refell: { A: 0, B: 0 } };
  /** The hero that each bot's soldiers are after (its entity; 0: none), as of the last tick, and the tick at which each player's hero last came back from a fall. */
  const prey: number[] = s.players.map(() => 0);
  const backAt: number[] = s.players.map(() => -1e9);
  const levelsNow = (): Record<string, number> => {
    const out: Record<string, number> = { A: 0, B: 0 };
    for (const p of s.players) if (p.hero) out[sideOf[p.id]] += p.hero.level;
    return out;
  };
  const maxTicks = minutes * 1200;
  while (s.tick < maxTicks && s.winner === -1) {
    step(s, []);
    if (heroesOn && heroCare !== '1' && s.tick === 1) {
      // The bots have their memory since this first tick, and decide nothing before the twentieth.
      for (const p of s.players) {
        const ai = p.aiState as AIState | null;
        if (ai && sideOf[p.id] !== heroCare) ai.care = noCare();
      }
    }
    if ((styleFor.A >= 0 || styleFor.B >= 0) && s.tick === 1) {
      // A bot has drawn its army in this first tick and decides nothing before the twentieth.
      for (const p of s.players) {
        const ai = p.aiState as AIState | null;
        if (ai && styleFor[sideOf[p.id]] >= 0) ai.style = styleFor[sideOf[p.id]];
      }
    }
    if (decideFirst !== 'seat' && s.tick === 1) {
      // A bot's first decision is at tick 20 + 3 x its seat (updateAI()), and it keeps that beat for the whole
      // match. Here the side named takes the early ticks, in the order of its seats, and the other side the
      // ticks after those; with order=same everybody has tick 20.
      const early = decideFirst === 'B' ? 'B' : 'A';
      const ahead = sizes[early === 'A' ? 0 : 1];
      const taken: Record<string, number> = { A: 0, B: 0 };
      for (const p of s.players) {
        const ai = p.aiState as AIState | null;
        if (!ai) continue;
        const k = taken[sideOf[p.id]]++;
        ai.next = decideFirst === 'same' ? 20 : 20 + 3 * (sideOf[p.id] === early ? k : ahead + k);
      }
    }
    if (heroesOn && heroHunt !== '1' && s.tick === 1) {
      for (const p of s.players) {
        const ai = p.aiState as AIState | null;
        if (ai && sideOf[p.id] !== heroHunt) ai.fell = noFell();
      }
    }
    if (heroesOn) {
      // The hunts of an enemy's hero: one begins when a bot's memory names a hero, and ends when it names none (or another).
      for (const p of s.players) {
        const f = (p.aiState as AIState | null)?.fell;
        const now = f && !f.off ? f.id : 0;
        const was = prey[p.id];
        if (now === was) continue;
        if (was !== 0) {
          const h = s.rt.byId.get(was);
          if (!h || h.dead) heroes.felled[sideOf[p.id]]++;
        }
        if (now !== 0) heroes.hunts[sideOf[p.id]]++;
        prey[p.id] = now;
      }
    }
    if (heroesOn && heroFor !== '' && s.tick === 1) {
      // The other side's heroes leave the map for good, before anybody has given an order.
      for (const p of s.players) {
        if (sideOf[p.id] === heroFor || !p.hero) continue;
        const e = heroOf(s, p.id);
        if (e) {
          e.dead = true;
          e.hp = 0;
          s.rt.anyDead = true;
        }
        p.hero = null;
        refreshStats(s, p.id);
      }
    }
    if (heroesOn && s.tick === 18000) heroes.at15 = levelsNow();
    for (const ev of s.events) {
      if (ev.t === 'hero') {
        if (ev.what === 'back') {
          heroes.returns[sideOf[ev.player]]++;
          backAt[ev.player] = s.tick;
        } else if (ev.what === 'fell') {
          heroes.falls[sideOf[ev.player]]++;
          if (s.tick - backAt[ev.player] <= RETURN_SECS * 20) heroes.refell[sideOf[ev.player]]++;
          if (!heroes.firstFall) heroes.firstFall = { side: sideOf[ev.player], at: s.tick / 1200 };
          const longer = waitOf[sideOf[ev.player]];
          if (longer !== 1) {
            // Its return was set in this tick: move it, before anybody has acted on it.
            const h = s.players[ev.player].hero!;
            h.due = s.tick + Math.max(1, Math.round((h.due - s.tick) * longer));
          }
        } else if (ev.what === 'level') {
          if (!learns(sideOf[ev.player])) {
            // It gained the level in this tick: take it back, and the health that came with it, before it strikes a blow with it.
            const p = s.players[ev.player];
            const h = p.hero!;
            const e = heroOf(s, p.id);
            const had = e ? maxHpOf(s, e) : 0;
            h.level = 1;
            refreshStats(s, p.id);
            if (e) e.hp = Math.max(1, Math.min(maxHpOf(s, e), e.hp - (had - maxHpOf(s, e))));
          } else {
            heroes.ups.push({ cls: s.players[ev.player].hero!.cls, level: ev.level, at: s.tick / 1200 });
            if (ev.level >= EIGHTH && heroes.top === null) heroes.top = s.tick / 1200;
          }
        }
        continue;
      }
      if (ev.t === 'beast') {
        if (ev.what === 'roused') {
          const by = ev.team >= 0 ? order[ev.team] : '-';
          fight = { by, side: by, start: s.tick / 1200, secs: 0, end: 'open', army: census().army, killed: { A: 0, B: 0 } };
          fights.push(fight);
        } else if (fight && (ev.what === 'slain' || ev.what === 'whole')) {
          fight.secs = (s.tick / 1200 - fight.start) * 60;
          fight.end = ev.what === 'slain' ? 'slain' : 'left';
          if (ev.what === 'slain') fight.side = ev.team >= 0 ? order[ev.team] : '-';
          fight = null;
        }
        if (ev.what === 'slain' && ev.team >= 0) {
          if (!payRes) {
            // The reward was paid in this tick, after the bots had their turn: take it back before anyone spends it.
            const pay = beastBounty(s.beast.slain - 1);
            for (const p of s.players) {
              if (p.team !== ev.team || p.defeated) continue;
              p.res[FOOD] = Math.max(0, p.res[FOOD] - pay);
              p.res[GOLD] = Math.max(0, p.res[GOLD] - pay);
              p.score.gathered[FOOD] -= pay;
              p.score.gathered[GOLD] -= pay;
            }
          }
          if (!payBoon) s.beast.boon = -1;
        }
      } else if (ev.t === 'death' && ev.k === K_UNIT && ev.by === WILD && ev.owner >= 0) {
        // A unit that the wilds killed: one of a camp's guards did it, if it fell on a camp's ground; else the beast.
        const c = campAt(ev.x, ev.y);
        if (c >= 0) campKills[c][sideOf[ev.owner]]++;
        else if (fight) fight.killed[sideOf[ev.owner]]++;
      } else if (ev.t === 'camp' && ev.what === 'cleared') {
        const camp = s.camps[ev.camp];
        clears.push({
          at: s.tick / 1200, side: ev.player >= 0 ? sideOf[ev.player] : '-', home: sideOf[camp.home], own: ev.player === camp.home,
          killed: campKills[ev.camp],
        });
        campKills[ev.camp] = { A: 0, B: 0 };
        if (!campPay && ev.player >= 0) {
          // The hoard was paid in this tick, after the bots had their turn: take it back before anyone spends it.
          const p = s.players[ev.player];
          p.res[FOOD] = Math.max(0, p.res[FOOD] - CAMP_PRIZE);
          p.res[GOLD] = Math.max(0, p.res[GOLD] - CAMP_PRIZE);
          p.score.gathered[FOOD] -= CAMP_PRIZE;
          p.score.gathered[GOLD] -= CAMP_PRIZE;
        }
      }
      if (ev.t === 'waystone' && ev.owner < 0) loss = { tick: s.tick, id: ev.id, prev: ev.prev };
      else if (ev.t === 'concord' && ev.what === 'reset' && run) {
        run.ran = s.tick / 1200 - run.start;
        run.end = brokenBy(ev.team);
        run = null;
      } else if (ev.t === 'concord' && ev.what === 'start') {
        run = { side: order[ev.team], start: s.tick / 1200, ran: 0, end: 'open' };
        runs.push(run);
      }
      if (keepfall) {
        if (ev.t === 'raze') {
          kf.razes[sideOf[ev.player]]++;
          if (kf.firstRaze === null) kf.firstRaze = s.tick / 1200;
          if (ev.type === 'keep') {
            kf.razed[sideOf[ev.player]]++;
            if (kf.firstRazed === null) kf.firstRazed = s.tick / 1200;
          }
        } else if (ev.t === 'defeat' && kf.firstOut === null) kf.firstOut = s.tick / 1200;
        else if (ev.t === 'built' && BUILDINGS[ev.type].trains && ev.type !== 'keep') kf.yards[sideOf[ev.owner]]++;
      }
      if (ev.t === 'defeat' && stats[sideOf[ev.player]].firstOut === null) stats[sideOf[ev.player]].firstOut = s.tick / 1200;
      if (ev.t === 'death' && ev.k === K_UNIT && ev.owner >= 0 && ev.type !== 'villager' && !UNITS[ev.type].hero) {
        // Who kills whom: what the dead soldier cost, under the kind of what killed it.
        const c = UNITS[ev.type].cost;
        const by = ev.by === WILD ? 'the wilds' : ev.byType === '' ? 'nothing' : UNITS[ev.byType] ? ev.byType : 'buildings';
        const to = stats[sideOf[ev.owner]].lostTo!;
        to[by] = (to[by] ?? 0) + c[0] + c[1] + c[2];
      }
      if (ev.t === 'age') {
        const st = stats[sideOf[ev.owner]];
        if (st.ages[ev.age - 1] === null) st.ages[ev.age - 1] = s.tick / 1200;
      } else if (ev.t === 'trained' && ev.type !== 'villager') {
        const tr = stats[sideOf[ev.owner]].trained;
        tr[ev.type] = (tr[ev.type] ?? 0) + 1;
      }
    }
    if (heroesOn && heroXp !== '1') for (const p of s.players) if (p.hero && !learns(sideOf[p.id])) p.hero.xp = 0;
    if (s.tick % 600 === 0) {
      const c = census();
      for (const k of ['A', 'B']) {
        const st = stats[k];
        const n = k === 'A' ? sizes[0] : sizes[1];
        if (c.army[k] / n > st.peakArmy) st.peakArmy = c.army[k] / n;
        if (c.army[k] > kf.peakSoldiers[k]) kf.peakSoldiers[k] = c.army[k];
        for (const p of s.players) if (sideOf[p.id] === k && p.pop > st.peakPop) st.peakPop = p.pop;
        const at = ARMY_AT.indexOf(s.tick / 1200);
        if (at >= 0) st.armyAt![at] = c.worth[k] / n;
        if (s.tick === 12000) st.vils10 = c.vils[k] / n;
        if (s.tick === 24000) st.vils20 = c.vils[k] / n;
        if (s.tick === 18000) {
          let f = 0;
          for (const p of s.players) if (sideOf[p.id] === k) f += p.res[0] + p.res[1] + p.res[2] + p.res[3];
          st.float15 = f / n;
        }
      }
    }
  }
  let idleVils = 0;
  for (const e of s.ents) if (e.k === K_UNIT && e.type === 'villager' && !e.dead && !e.order && e.queue.length === 0) idleVils++;
  for (const p of s.players) {
    stats[sideOf[p.id]].kills += p.score.kills;
    stats[sideOf[p.id]].lost += p.score.lost;
  }
  for (const p of s.players) {
    if (!p.hero) continue;
    heroes.classes[sideOf[p.id]].push(p.hero.cls);
    heroes.levels[sideOf[p.id]].push(p.hero.level);
  }
  let winner: GameResult['winner'] = 'none';
  if (s.winner === -2) winner = 'draw';
  else if (s.winner >= 0) winner = order[s.winner] as 'A' | 'B';
  if (run) {
    run.ran = s.tick / 1200 - run.start;
    if (s.wonBy === WON_BY_CONCORD) run.end = 'won';
  }
  if (fight) fight.secs = (s.tick / 1200 - fight.start) * 60;
  const ts = teamScores(s);
  const end = census();
  return {
    g, map, seed, swapped, winner, minutes: s.tick / 1200, A: stats.A, B: stats.B, errors: s.rt.errors, lastError: s.rt.lastError, idleVils,
    wonBy: s.wonBy, runs, score: { [order[0]]: ts[0], [order[1]]: ts[1] }, armyEnd: end.army, hash: hashState(s), place,
    ...(keepfall ? { kf } : {}),
    ...(s.beast.on ? { beast: fights } : {}),
    ...(s.camps.length > 0 ? { camps: clears } : {}),
    ...(heroesOn ? { heroes } : {}),
  };
}

const fmtAges = (a: (number | null)[]) => a.map((x) => (x === null ? '-' : x.toFixed(1))).join('/');
const fmtTrained = (t: Record<string, number>) => Object.keys(t).sort((x, y) => t[y] - t[x]).map((k) => `${k} ${t[k]}`).join(', ');
const fmtArmy = (a: (number | null)[]) => a.map((x) => (x === null ? '-' : x.toFixed(0))).join('/');
const fmtMin = (x: number | null | undefined) => (x === null || x === undefined ? '-' : `${x.toFixed(1)}m`);
const fmtRuns = (rs: ConcordRun[]) => (rs.length ? rs.map((c) => `${c.side}@${c.start.toFixed(1)}m ran ${c.ran.toFixed(1)}m ${c.end}`).join('; ') : 'no countdown');
const other = (w: string) => (w === 'A' ? 'B' : 'A');
const fmtFights = (fs: BeastFight[]) => (fs.length
  ? fs.map((f) => `${f.by ?? f.side}@${f.start.toFixed(1)}m ${f.end}${f.end === 'slain' && f.by !== undefined && f.by !== f.side ? ` (${f.side} was paid)` : ''} in ${f.secs.toFixed(0)}s, soldiers ${f.army.A}/${f.army.B}, killed ${f.killed.A}/${f.killed.B}`).join('; ')
  : 'left alone');
const firstClear = (cs: CampClear[], side: string): number | null => {
  const c = cs.find((x) => x.side === side);
  return c ? c.at : null;
};
const fmtCamps = (cs: CampClear[]) => (cs.length
  ? `cleared ${cs.filter((c) => c.side === 'A').length}/${cs.filter((c) => c.side === 'B').length}, first ${fmtMin(firstClear(cs, 'A'))}/${fmtMin(firstClear(cs, 'B'))}, guards killed ${cs.reduce((a, c) => a + c.killed.A, 0)}/${cs.reduce((a, c) => a + c.killed.B, 0)}`
    + `${cs.some((c) => !c.own) ? `, not by their own player ${cs.filter((c) => !c.own).length}` : ''}`
  : 'left alone');
const fmtHeroes = (h: HeroRecord) => {
  const side = (k: string) => h.classes[k].map((c, i) => `${UNITS[c].name} ${h.levels[k][i]}`).join(', ');
  return `A ${side('A')}; B ${side('B')}; fell ${h.falls.A}/${h.falls.B}${h.at15 ? `; levels at 15m ${h.at15.A}/${h.at15.B}` : ''}${h.firstFall ? `; first to fall ${h.firstFall.side}'s at ${h.firstFall.at.toFixed(1)}m` : ''}`;
};
const WON_BY = ['conquest', 'Concord', 'the time limit'];
const results: GameResult[] = [];
const label = `A=${AI_NAMES[levelA]}(${fa}) vs B=${AI_NAMES[levelB]}(${fb}), ${sizes.join('v')}, maps ${maps.join(',')}`;
if (!quiet) console.log(`ladder: ${label}, ${games} games from seed ${seed0}, cap ${minutes} min`);
const line = (r: GameResult): string =>
  `g${r.g} ${r.map} seed ${r.seed}${r.swapped ? ' (swapped)' : ''}: ${r.winner === 'none' ? 'NO WINNER' : r.winner === 'draw' ? 'draw' : r.winner + ' wins'} at ${r.minutes.toFixed(1)}m`
  + ` | ages A ${fmtAges(r.A.ages)} B ${fmtAges(r.B.ages)}${r.kf ? '' : ` | vils@10 ${r.A.vils10.toFixed(0)}/${r.B.vils10.toFixed(0)} @20 ${r.A.vils20.toFixed(0)}/${r.B.vils20.toFixed(0)}`}`
  + ` | ${r.A.factions.join('+')} v ${r.B.factions.join('+')} | peak army ${r.A.peakArmy.toFixed(0)}/${r.B.peakArmy.toFixed(0)} pop ${r.A.peakPop}/${r.B.peakPop}${r.kf ? '' : ` | float@15 ${r.A.float15.toFixed(0)}/${r.B.float15.toFixed(0)}`}`
  + (r.A.armyAt && r.B.armyAt ? ` | army@${ARMY_AT.join('/')} A ${fmtArmy(r.A.armyAt)} B ${fmtArmy(r.B.armyAt)} | first out A ${fmtMin(r.A.firstOut)} B ${fmtMin(r.B.firstOut)}` : '')
  + ` | A trained ${fmtTrained(r.A.trained)} | B trained ${fmtTrained(r.B.trained)}${r.errors ? ` | SIM ERRORS ${r.errors}: ${r.lastError}` : ''}${r.idleVils > 3 ? ` | idle villagers at end ${r.idleVils}` : ''}`
  + (opt.concord || opt.limit ? ` | won by ${WON_BY[r.wonBy]}, score ${r.score.A}/${r.score.B}, soldiers at end ${r.armyEnd.A}/${r.armyEnd.B}` : '')
  + (opt.concord ? ` | countdowns: ${fmtRuns(r.runs)}` : '')
  + (r.kf ? ` | first raze ${fmtMin(r.kf.firstRaze)}, first keep fell ${fmtMin(r.kf.firstRazed)}, first out ${fmtMin(r.kf.firstOut)} | razes ${r.kf.razes.A}/${r.kf.razes.B} keeps ${r.kf.razed.A}/${r.kf.razed.B} yards ${r.kf.yards.A}/${r.kf.yards.B} | peak soldiers ${r.kf.peakSoldiers.A}/${r.kf.peakSoldiers.B}` : '')
  + (r.beast ? ` | beast: ${fmtFights(r.beast)}` : '')
  + (r.camps ? ` | camps: ${fmtCamps(r.camps)}` : '')
  + (r.heroes ? ` | heroes: ${fmtHeroes(r.heroes)}` : '')
  + ` | hash ${r.hash}`;
if (opt.in) {
  // Games played elsewhere (the shards of one ladder, each with its own out= file): gather them, in game order.
  for (const file of opt.in.split(',')) {
    for (const text of readFileSync(file, 'utf8').split('\n')) if (text.trim()) results.push(JSON.parse(text) as GameResult);
  }
  results.sort((x, y) => x.g - y.g);
  if (!quiet) for (const r of results) console.log(line(r));
} else {
  for (let g = 0; g < games; g++) {
    if (g % shardN !== shardI) continue;
    const r = play(g);
    results.push(r);
    if (opt.out) appendFileSync(opt.out, JSON.stringify({ label, ...r }) + '\n');
    if (!quiet) console.log(line(r));
  }
}
const n = results.length;
const wins = (w: string) => results.filter((r) => r.winner === w).length;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
/** The middle one of a list of numbers (the upper of the two middle ones of an even list). */
const mid = (xs: number[]) => (xs.length ? xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
const decided = results.filter((r) => r.winner === 'A' || r.winner === 'B');
const lens = decided.map((r) => r.minutes).sort((a, b) => a - b);
const ageMean = (side: 'A' | 'B', i: number) => {
  const xs = results.map((r) => r[side].ages[i]).filter((x): x is number => x !== null);
  return xs.length ? `${mean(xs).toFixed(1)} (${xs.length}/${n})` : '-';
};
console.log(`== ${label}: ${n} games`);
console.log(`   A wins ${wins('A')}, B wins ${wins('B')}, draws ${wins('draw')}, no winner in ${minutes} min ${wins('none')}  ->  A ${(100 * wins('A') / Math.max(1, decided.length)).toFixed(0)}% of decided games`);
if (lens.length) console.log(`   length of decided games: mean ${mean(lens).toFixed(1)} min, median ${lens[Math.floor(lens.length / 2)].toFixed(1)}, range ${lens[0].toFixed(1)} to ${lens[lens.length - 1].toFixed(1)}`);
console.log(`   mean minutes to reach ${AGE_NAMES.slice(1).join(' / ')}: A ${ageMean('A', 0)} / ${ageMean('A', 1)} / ${ageMean('A', 2)};  B ${ageMean('B', 0)} / ${ageMean('B', 1)} / ${ageMean('B', 2)}`);
if (!keepfall) console.log(`   villagers per player at 10 min A ${mean(results.map((r) => r.A.vils10)).toFixed(0)} B ${mean(results.map((r) => r.B.vils10)).toFixed(0)}; at 20 min A ${mean(results.filter((r) => r.minutes >= 20).map((r) => r.A.vils20)).toFixed(0)} B ${mean(results.filter((r) => r.minutes >= 20).map((r) => r.B.vils20)).toFixed(0)}`);
if (!keepfall) console.log(`   resources banked per player at 15 min: A ${mean(results.filter((r) => r.minutes >= 15).map((r) => r.A.float15)).toFixed(0)} B ${mean(results.filter((r) => r.minutes >= 15).map((r) => r.B.float15)).toFixed(0)}`);
// How large the armies were on the way, and which side lost a player first. (Games read from files written before this was recorded are left out.)
{
  const told = results.filter((r) => r.A.armyAt && r.B.armyAt);
  if (told.length > 0) {
    const at = (k: 'A' | 'B'): string => ARMY_AT.map((_, i) => {
      const xs = told.map((r) => r[k].armyAt![i]).filter((x): x is number => x !== null);
      return xs.length ? mean(xs).toFixed(0) : '-';
    }).join(' / ');
    console.log(`   soldiers per player, in what they cost, at minute ${ARMY_AT.join(' / ')}: A ${at('A')};  B ${at('B')}`);
    const out = told.filter((r) => (r.winner === 'A' || r.winner === 'B') && (r.A.firstOut !== null || r.B.firstOut !== null));
    if (out.length > 0 && Math.max(sizes[0], sizes[1]) > 1) {
      const first = (r: GameResult): 'A' | 'B' => (r.B.firstOut === null || (r.A.firstOut !== null && r.A.firstOut! <= r.B.firstOut!) ? 'A' : 'B');
      const when = out.map((r) => r[first(r)].firstOut!).sort((x, y) => x - y);
      console.log(`   the first player out: side A's in ${out.filter((r) => first(r) === 'A').length} of ${out.length} decided games, at minute ${mean(when).toFixed(1)} on average (earliest ${when[0].toFixed(1)}); the side that lost a player first lost ${out.filter((r) => r.winner !== first(r)).length} of them`);
    }
  }
}
console.log(`   highest population of any one player: A ${Math.max(0, ...results.map((r) => r.A.peakPop))} B ${Math.max(0, ...results.map((r) => r.B.peakPop))}`);
// Who kills whom: what each side's dead soldiers cost, and what killed them.
{
  const told = results.filter((r) => r.A.lostTo && r.B.lostTo);
  const line = (k: 'A' | 'B'): string => {
    const to: Record<string, number> = {};
    let sum = 0;
    for (const r of told) for (const by in r[k].lostTo!) { to[by] = (to[by] ?? 0) + r[k].lostTo![by]; sum += r[k].lostTo![by]; }
    const parts = Object.keys(to).sort((x, y) => to[y] - to[x] || (x < y ? -1 : 1)).filter((by) => to[by] >= sum * 0.02).map((by) => `${by} ${(100 * to[by] / sum).toFixed(0)}%`);
    return `${k} ${Math.round(sum / told.length)} a game (to ${parts.join(', ')})`;
  };
  if (told.length > 0 && !keepfall) console.log(`   soldiers lost, in what they cost: ${line('A')}; ${line('B')}`);
}
// Win rate by faction, over the games in which the two sides did not field the same factions.
const fw: Record<string, number[]> = {};
for (const r of decided) {
  if (r.A.factions.join() === r.B.factions.join()) continue;
  for (const side of ['A', 'B'] as const) {
    for (const f of r[side].factions) {
      const e = fw[f] ?? (fw[f] = [0, 0]);
      e[1]++;
      if (r.winner === side) e[0]++;
    }
  }
}
const fk = Object.keys(fw).sort();
if (fk.length) console.log(`   by faction (wins/games): ${fk.map((f) => `${f} ${fw[f][0]}/${fw[f][1]} (${(100 * fw[f][0] / fw[f][1]).toFixed(0)}%)`).join(', ')}`);
// By map: side A's share on each kind of map. An army, and a faction whose bots field it, can stand one way in
// the forest and the other way in the open, and a share over all the maps hides both.
if (maps.length > 1 && decided.length) {
  const told = maps.filter((m) => decided.some((r) => r.map === m));
  console.log(`   by map, side A won: ${told.map((m) => { const d = decided.filter((r) => r.map === m); return `${m} ${d.filter((r) => r.winner === 'A').length} of ${d.length}`; }).join(', ')}`);
}
// Seat effect: how often the side in the first seats won.
if (swap && decided.length) console.log(`   first seats won ${decided.filter((r) => (r.winner === 'A') !== r.swapped).length} of ${decided.length} decided games`);
// And the sides of the map: how often the side that sat to the east of the other won, and the side to the south.
// (Games read from files that were written before the place was recorded are left out.)
{
  const placed = decided.filter((r) => r.place);
  const ew = placed.filter((r) => Math.abs(r.place!.dx) > 0.5);
  const ns = placed.filter((r) => Math.abs(r.place!.dy) > 0.5);
  const east = ew.filter((r) => (r.winner === 'A') === (r.place!.dx > 0)).length;
  const south = ns.filter((r) => (r.winner === 'A') === (r.place!.dy > 0)).length;
  if (placed.length) console.log(`   by side of the map: the side to the east won ${east} of ${ew.length} decided games, the side to the south ${south} of ${ns.length}`);
}
if (styleFor.A >= 0 || styleFor.B >= 0) console.log(`   armies: ${(['A', 'B'] as const).map((k) => `every bot of side ${k} ${styleFor[k] >= 0 ? `favoured ${STYLES[styleFor[k]]}` : 'favoured the army it drew'}`).join(', ')}`);
if (trials.length > 0) for (const t of trials) console.log(`   trial ${t}: ${trialText(t)}`);
if (decideFirst !== 'seat') console.log(`   order=${decideFirst}: in these games ${decideFirst === 'same' ? 'every bot decided in the same tick' : `the bots of side ${decideFirst} decided before those of side ${decideFirst === 'A' ? 'B' : 'A'}, whichever seats they sat in`}`);
if (opt.concord || opt.limit) {
  console.log(`   won by: ${WON_BY.map((w, i) => `${w} ${decided.filter((r) => r.wonBy === i).length}`).join(', ')}${wins('draw') ? `, drawn at the time limit ${results.filter((r) => r.winner === 'draw' && r.wonBy === WON_BY_TIME).length}` : ''}`);
}
if (opt.concord) {
  // Countdowns: how many each side started, when the first one came, and what ended the ones that did not run out.
  const all = results.flatMap((r) => r.runs);
  const ends: Record<string, number> = {};
  for (const c of all) ends[c.end] = (ends[c.end] ?? 0) + 1;
  const firsts = results.filter((r) => r.runs.length > 0).map((r) => r.runs[0].start);
  const broken = all.filter((c) => c.end !== 'won' && c.end !== 'open');
  console.log(`   Concord of ${opt.concord} min: ${all.length} countdowns in ${firsts.length} of ${n} games (A ${all.filter((c) => c.side === 'A').length}, B ${all.filter((c) => c.side === 'B').length})${firsts.length ? `, the first at minute ${mean(firsts).toFixed(1)} on average (earliest ${Math.min(...firsts).toFixed(1)})` : ''}`);
  console.log(`   how they ended: ${Object.keys(ends).sort().map((k) => `${k} ${ends[k]}`).join(', ') || '-'}${broken.length ? `; a broken countdown had run ${mean(broken.map((c) => c.ran)).toFixed(1)} min on average, ${Math.max(...broken.map((c) => c.ran)).toFixed(1)} at most` : ''}`);
  const cw = decided.filter((r) => r.wonBy === WON_BY_CONCORD);
  if (cw.length) {
    console.log(`   the ${cw.length} Concord wins: the winner had the higher score in ${cw.filter((r) => r.score[r.winner] > r.score[other(r.winner)]).length}, more soldiers alive in ${cw.filter((r) => r.armyEnd[r.winner] > r.armyEnd[other(r.winner)]).length}`);
  }
}
const kfs = results.filter((r) => r.kf).map((r) => r.kf!);
if (kfs.length) {
  // Keepfall pacing: when the first building and the first keep fall, and whether both sides get to raze or the first blood decides it all.
  const when = (xs: (number | null)[]) => { const v = xs.filter((x): x is number => x !== null); return v.length ? `${mean(v).toFixed(1)} on average (earliest ${Math.min(...v).toFixed(1)}, in ${v.length} of ${xs.length} games)` : '-'; };
  const sum = (f: (k: (typeof kfs)[number]) => number) => kfs.reduce((a, k) => a + f(k), 0);
  console.log(`   Keepfall: first raze at minute ${when(kfs.map((k) => k.firstRaze))}; first keep fell at ${when(kfs.map((k) => k.firstRazed))}; first player out at ${when(kfs.map((k) => k.firstOut))}`);
  console.log(`   razes A ${sum((k) => k.razes.A)} B ${sum((k) => k.razes.B)}, keeps among them A ${sum((k) => k.razed.A)} B ${sum((k) => k.razed.B)}, yards built A ${sum((k) => k.yards.A)} B ${sum((k) => k.yards.B)}; both sides razed something in ${kfs.filter((k) => k.razes.A > 0 && k.razes.B > 0).length} of ${kfs.length} games, a keep in ${kfs.filter((k) => k.razed.A > 0 && k.razed.B > 0).length}; most soldiers on a side at once ${Math.max(0, ...kfs.map((k) => Math.max(k.peakSoldiers.A, k.peakSoldiers.B)))}`);
}
const withBeast = results.filter((r) => r.beast);
if (withBeast.length) {
  // The great beast: how often and when it falls, what a kill costs, whether the other side had a say, and
  // whether the side that takes it goes on to win.
  const all = withBeast.flatMap((r) => r.beast!);
  const falls = all.filter((f) => f.end === 'slain' && (f.side === 'A' || f.side === 'B'));
  const firsts = withBeast.map((r) => r.beast!.find((f) => f.end === 'slain')).filter((f): f is BeastFight => !!f);
  console.log(`   the great beast fell in ${firsts.length} of ${withBeast.length} games (${falls.length} falls: A ${falls.filter((f) => f.side === 'A').length}, B ${falls.filter((f) => f.side === 'B').length})${firsts.length ? `; the first fall at minute ${mean(firsts.map((f) => f.start + f.secs / 60)).toFixed(1)} on average (earliest ${Math.min(...firsts.map((f) => f.start + f.secs / 60)).toFixed(1)})` : ''}; ${all.length} fights begun, ${all.filter((f) => f.end === 'left').length} let go`);
  if (falls.length) {
    const ratio = falls.filter((f) => f.army[other(f.side)] > 0).map((f) => f.army[f.side] / f.army[other(f.side)]);
    const taken = falls.filter((f) => f.by !== undefined && f.by !== f.side).length;
    console.log(`   a kill took ${mean(falls.map((f) => f.secs)).toFixed(0)} s on average (${Math.min(...falls.map((f) => f.secs)).toFixed(0)} to ${Math.max(...falls.map((f) => f.secs)).toFixed(0)}) and the beast killed ${mean(falls.map((f) => f.killed[f.side])).toFixed(1)} of the side that was paid, ${mean(falls.map((f) => f.killed[other(f.side)])).toFixed(1)} of the other; the side that was paid had ${mid(ratio).toFixed(2)} times the other's soldiers when the fight began (the middle one of ${ratio.length}); ${taken} of the ${falls.length} kills went to the side that had not begun the fight`);
    // The beast comes back tougher every time: the falls of a game one by one (lowest / middle / highest).
    const nth: BeastFight[][] = [];
    for (const r of withBeast) {
      let n = 0;
      for (const f of r.beast!) if (f.end === 'slain' && (f.side === 'A' || f.side === 'B')) (nth[n++] ??= []).push(f);
    }
    const span = (xs: number[], digits = 0) => `${Math.min(...xs).toFixed(digits)} / ${mid(xs).toFixed(digits)} / ${Math.max(...xs).toFixed(digits)}`;
    nth.forEach((fs, n) => {
      console.log(`     fall ${n + 1}: ${fs.length} times; at minute ${span(fs.map((f) => f.start + f.secs / 60), 1)}; the fight took ${span(fs.map((f) => f.secs))} s; soldiers of the side that was paid ${span(fs.map((f) => f.army[f.side]))}, of which the beast killed ${span(fs.map((f) => f.killed[f.side]))}`);
    });
    const told = withBeast.filter((r) => (r.winner === 'A' || r.winner === 'B') && r.beast!.some((f) => f.end === 'slain' && (f.side === 'A' || f.side === 'B')));
    const firstTo = (r: GameResult) => r.beast!.find((f) => f.end === 'slain' && (f.side === 'A' || f.side === 'B'))!.side;
    const more = (r: GameResult) => {
      const a = r.beast!.filter((f) => f.end === 'slain' && f.side === 'A').length;
      const b = r.beast!.filter((f) => f.end === 'slain' && f.side === 'B').length;
      return a === b ? '' : a > b ? 'A' : 'B';
    };
    if (beastPay !== '1') console.log(`   beastpay=${beastPay}: in these games a kill paid ${payBoon ? 'the boon and no food or gold' : payRes ? 'food and gold and no boon' : 'nothing'}, and the bots went for it as if it paid in full`);
    console.log(`   of the ${told.length} decided games in which it fell, the side that slew it first won ${told.filter((r) => firstTo(r) === r.winner).length}, and the side that slew it more often won ${told.filter((r) => more(r) === r.winner).length} of ${told.filter((r) => more(r) !== '').length}`);
  }
}
const withCamps = results.filter((r) => r.camps);
if (withCamps.length) {
  // The guarded camps: how many are cleared and when, what the guards kill, who clears whose, and whether
  // the side that clears more goes on to win.
  const all = withCamps.flatMap((r) => r.camps!);
  const paid = all.filter((c) => c.side === 'A' || c.side === 'B');
  const firsts = withCamps.flatMap((r) => [firstClear(r.camps!, 'A'), firstClear(r.camps!, 'B')]).filter((x): x is number => x !== null);
  console.log(`   guarded camps: ${(all.length / withCamps.length).toFixed(1)} cleared a game (A ${paid.filter((c) => c.side === 'A').length}, B ${paid.filter((c) => c.side === 'B').length} in all)${firsts.length ? `; a side's first at minute ${mean(firsts).toFixed(1)} on average (earliest ${Math.min(...firsts).toFixed(1)}, latest ${Math.max(...firsts).toFixed(1)})` : ''}; a side cleared none in ${withCamps.reduce((a, r) => a + (firstClear(r.camps!, 'A') === null ? 1 : 0) + (firstClear(r.camps!, 'B') === null ? 1 : 0), 0)} of ${2 * withCamps.length}`);
  if (paid.length) {
    const cost = paid.map((c) => c.killed[c.side]);
    console.log(`   a clearing cost the side that was paid ${mean(cost).toFixed(1)} soldiers on average (${Math.min(...cost)} to ${Math.max(...cost)}; none in ${cost.filter((x) => x === 0).length} of ${cost.length}); ${all.filter((c) => !c.own).length} of ${all.length} hoards went to somebody other than the player the camp lies beside, ${paid.filter((c) => c.side !== c.home).length} of them to the other side`);
    if (!campPay) console.log('   camppay=0: in these games a cleared camp paid nothing, and the bots went for their camps as if it paid');
    const told = withCamps.filter((r) => r.winner === 'A' || r.winner === 'B');
    const more = (r: GameResult) => {
      const a = r.camps!.filter((c) => c.side === 'A').length;
      const b = r.camps!.filter((c) => c.side === 'B').length;
      return a === b ? '' : a > b ? 'A' : 'B';
    };
    const firstTo = (r: GameResult) => {
      const c = r.camps!.find((x) => x.side === 'A' || x.side === 'B');
      return c ? c.side : '';
    };
    console.log(`   of the ${told.length} decided games, the side that cleared a camp first won ${told.filter((r) => firstTo(r) === r.winner).length} of ${told.filter((r) => firstTo(r) !== '').length}, and the side that cleared more camps won ${told.filter((r) => more(r) === r.winner).length} of ${told.filter((r) => more(r) !== '').length}`);
  }
}
const withHeroes = results.filter((r) => r.heroes);
if (withHeroes.length) {
  // The heroes: where they get to, how often they fall, and whether the side that is ahead with them early goes on to win.
  const hs = withHeroes.map((r) => r.heroes!);
  const all = hs.flatMap((h) => [...h.levels.A, ...h.levels.B]);
  const told = withHeroes.filter((r) => r.winner === 'A' || r.winner === 'B');
  const won = told.flatMap((r) => r.heroes!.levels[r.winner]);
  const beaten = told.flatMap((r) => r.heroes!.levels[other(r.winner)]);
  const tops = hs.map((h) => h.top).filter((x): x is number => x !== null);
  const falls = hs.map((h) => h.falls.A + h.falls.B);
  const firsts = hs.map((h) => h.firstFall).filter((x): x is { side: string; at: number } => !!x);
  console.log(`   heroes: a hero ended at level ${mean(all).toFixed(1)} on average${told.length ? ` (the winners' ${mean(won).toFixed(1)}, the losers' ${mean(beaten).toFixed(1)})` : ''}; the highest level of a game was ${mean(hs.map((h) => Math.max(...h.levels.A, ...h.levels.B))).toFixed(1)} on average (${Math.max(...all)} at most); a hero had level ${EIGHTH} in ${tops.length} of ${hs.length} games${tops.length ? `, the first at minute ${mean(tops).toFixed(1)} on average (earliest ${Math.min(...tops).toFixed(1)})` : ''}`);
  console.log(`   a game saw ${mean(falls).toFixed(1)} heroes fall (${(mean(falls) / Math.max(1, all.length / hs.length)).toFixed(1)} times a hero)${told.length ? `; the winners' fell ${mean(told.map((r) => r.heroes!.falls[r.winner])).toFixed(1)} times a game, the losers' ${mean(told.map((r) => r.heroes!.falls[other(r.winner)])).toFixed(1)}` : ''}${firsts.length ? `; the first fall at minute ${mean(firsts.map((f) => f.at)).toFixed(1)} on average (earliest ${Math.min(...firsts.map((f) => f.at)).toFixed(1)})` : ''}`);
  const byClass: Record<string, { n: number; level: number }> = {};
  for (const h of hs) {
    for (const k of ['A', 'B']) {
      h.classes[k].forEach((c, i) => {
        const e = byClass[c] ?? (byClass[c] = { n: 0, level: 0 });
        e.n++;
        e.level += h.levels[k][i];
      });
    }
  }
  console.log(`   by class (level at the end, heroes): ${Object.keys(byClass).sort().map((c) => `${UNITS[c].name} ${(byClass[c].level / byClass[c].n).toFixed(1)} (${byClass[c].n})`).join(', ')}`);
  // When the levels came: of the heroes that could learn, how many had each level, and the minute by which half of them had it.
  const ups = hs.flatMap((h) => h.ups ?? []);
  if (ups.length) {
    const learners = hs.flatMap((h) => ['A', 'B'].filter((k) => learns(k)).flatMap((k) => h.classes[k]));
    // The minute by which half of `n` heroes had it: the middle one of them all, counting a hero that never had it as later than any.
    const half = (at: number[], n: number) => (at.length * 2 > n ? at.slice().sort((x, y) => x - y)[Math.floor(n / 2)].toFixed(1) : '-');
    const lv = Array.from({ length: Math.max(EIGHTH, ...ups.map((u) => u.level)) - 1 }, (_, i) => i + 2);
    console.log(`   levels (of ${learners.length} heroes, how many had it, and the minute by which half of them did): ${lv.map((l) => { const at = ups.filter((u) => u.level === l).map((u) => u.at); return `${l}: ${at.length}, ${half(at, learners.length)}`; }).join('; ')}`);
    console.log(`   the same by class, for the levels with a skill and the eighth: ${Object.keys(byClass).sort().map((c) => { const n = learners.filter((x) => x === c).length; return `${UNITS[c].name} ${[2, 4, 6, EIGHTH].map((l) => half(ups.filter((u) => u.cls === c && u.level === l).map((u) => u.at), n)).join(' / ')} (${ups.filter((u) => u.cls === c && u.level === EIGHTH).length} of ${n} had the eighth)`; }).join(', ')}`);
  }
  if (heroXp === '0') console.log('   heroxp=0: in these games heroes learned nothing and stayed at their first level, and the bots led them as before');
  else if (heroXp !== '1') console.log(`   heroxp=${heroXp}: in these games only the heroes of side ${heroXp} learned: the others stayed at their first level, and the bots led them as before`);
  if (heroFor !== '') console.log(`   herofor=${heroFor}: in these games only side ${heroFor} had heroes: the others' left the map in the first tick`);
  for (const k of ['A', 'B']) if (waitOf[k] !== 1) console.log(`   w${k.toLowerCase()}=${waitOf[k]}: in these games a fallen hero of side ${k} waited ${waitOf[k]} times as long for its return as the rules have it`);
  if (heroPicksOf.A.length > 0 || heroPicksOf.B.length > 0) {
    const led = (k: string) => (heroPicksOf[k].length > 0 ? heroPicksOf[k] : heroPicks).map((c) => UNITS[c].name).join(', ') || 'a different set every round';
    console.log(`   classes: side A led ${led('A')}; side B led ${led('B')}`);
  }
  const sideLine = (k: string) => `${mean(hs.map((h) => h.falls[k])).toFixed(1)} times a game and ended at level ${mean(hs.flatMap((h) => h.levels[k])).toFixed(1)}`;
  if (heroFor !== '') console.log(`   side ${heroFor}'s heroes fell ${sideLine(heroFor)}`);
  else console.log(`   side A's heroes fell ${sideLine('A')}, side B's ${sideLine('B')}`);
  {
    // Going for the enemy's hero: how often a side's bots sent their soldiers at one, and how often it fell to that.
    const hunts = (k: string) => hs.reduce((n, h) => n + (h.hunts ? h.hunts[k] : 0), 0);
    const felled = (k: string) => hs.reduce((n, h) => n + (h.felled ? h.felled[k] : 0), 0);
    const line = (k: string) => `${(hunts(k) / hs.length).toFixed(1)} times a game and brought it down ${felled(k)} times in ${hunts(k)}`;
    if (hunts('A') + hunts('B') > 0) console.log(`   going for a hero: side A's bots sent their soldiers at an enemy's hero ${line('A')}, side B's ${line('B')}`);
    // Back into the enemy: a hero comes back beside its Great Hall whoever stands there.
    const returns = hs.reduce((n, h) => n + (h.returns ? h.returns.A + h.returns.B : 0), 0);
    const refell = hs.reduce((n, h) => n + (h.refell ? h.refell.A + h.refell.B : 0), 0);
    const told2 = told.filter((r) => r.heroes!.returns);
    if (returns > 0) console.log(`   of the ${returns} times a fallen hero came back, it fell again within ${RETURN_SECS} seconds ${refell} times (${(refell / hs.length).toFixed(2)} a game)${told2.length ? `: the winners' ${told2.reduce((n, r) => n + r.heroes!.refell[r.winner], 0)} times in ${told2.reduce((n, r) => n + r.heroes!.returns[r.winner], 0)}, the losers' ${told2.reduce((n, r) => n + r.heroes!.refell[other(r.winner)], 0)} in ${told2.reduce((n, r) => n + r.heroes!.returns[other(r.winner)], 0)}` : ''}`);
    if (heroHunt !== '1') console.log(`   herohunt=${heroHunt}: in these games ${heroHunt === '0' ? 'no bot sent its soldiers at a hero' : `only the bots of side ${heroHunt} sent their soldiers at an enemy's hero`}: the ${heroHunt === '0' ? 'soldiers' : "others' soldiers"} struck at whatever stood nearest`);
  }
  if (heroCare !== '1') console.log(`   herocare=${heroCare}: in these games ${heroCare === '0' ? 'no bot looked after its hero' : `only the bots of side ${heroCare} looked after their heroes`}: the ${heroCare === '0' ? 'bots' : 'others'} led theirs as one more soldier`);
  if (told.length) {
    const ahead = told.filter((r) => r.heroes!.at15 && r.heroes!.at15.A !== r.heroes!.at15.B);
    const fell = told.filter((r) => r.heroes!.firstFall);
    console.log(`   of the ${told.length} decided games, the side whose heroes had more levels at minute 15 won ${ahead.filter((r) => (r.heroes!.at15!.A > r.heroes!.at15!.B ? 'A' : 'B') === r.winner).length} of ${ahead.length}, and the side that felled a hero first won ${fell.filter((r) => other(r.heroes!.firstFall!.side) === r.winner).length} of ${fell.length}`);
  }
}
const errs = results.filter((r) => r.errors > 0).length;
if (errs) console.log(`   games with simulation errors: ${errs}`);
