// What a bot does in a Keepfall match (keepfall.ts): there is no economy to
// run, so think() in ai.ts is not used. Called from updateAI() on the bot's
// usual beat, inside its try/catch.
//
// Like every bot code it acts only through commands (applyCommand), keeps its
// memory in the plain AIState, and takes random numbers only from dmath.
//
// A bot's keeps muster by themselves and nobody chooses what, so a Keepfall
// bot makes five kinds of decision, each in its own section below:
//
// - Giving up (from Medium up): a team that has had a third of the enemy's
//   keeps or fewer for a minute and a half resigns, as a player would,
//   unless a person on the team plays on.
// - What its villagers build and its buildings train. Villagers come with
//   razes. They set a Siege Yard down first, once the bot's age allows one,
//   then the buildings of the soldiers its army is shortest of, in the side
//   yards of its fort. Those buildings train, for nothing, what the army
//   wants by the bot's style and age and (from Hard up) against what the
//   enemy fields, and the Siege Yard the rams.
// - Defence: rams or a real force at one of its keeps bring the army home,
//   and its melee soldiers go for the rams first. From Medium up it also goes
//   to an ally's keep under attack.
// - The wave. A bot sets out when its keeps have filled most of their cap, on
//   the team's beat and at the team's target. Without rams it is a raid: the
//   soldiers go for a gate or a tower of that fort, which is a raze, and so
//   villagers. With rams it is a siege: the rams go for a keep, by way of a
//   gate or a tower if the walls still bar the way, the soldiers walking
//   just ahead so the two arrive together. From Medium up a wave pulls back
//   from a fight it is losing, and soldiers wait inside the walls for a force
//   at the door that outmatches them: a kill is a step toward the enemy's
//   next age, so a bot that fights on to the last soldier feeds.
// - The field. Between waves the army gathers before its gateway. From Hard
//   up it goes for an enemy force in the open that its team outmatches,
//   since kills bring the ages, and keeps out of the arrows of enemy forts.
//
// Nothing here assumes the bot has played since the first tick: a seat taken
// over in the middle of a match (a regent) reads everything it needs from
// the state on its first decision.

import { K_BUILDING, K_UNIT } from './constants';
import type { AIState, Level } from './ai';
import { findBuildSpot, FOCUS_WINDOW, LEVELS, TEAM_BEAT } from './ai';
import { soldierWorth, worthOf } from './ai_worth';
import { canReach } from './combat';
import { applyCommand } from './commands';
import { BUILDINGS, KEEPFALL_BUILDS, UNITS } from './defs';
import { dist } from './dmath';
import { FORT_R, fortPlan } from './fort';
import { isRaze, keepfallBuilds, keepfallTrains, musterFor } from './keepfall';
import { areEnemies, ensureRegions, Entity, GameState, maxHpOf, Player, popRoom, statsOf } from './state';

/** An enemy soldier this close (tiles) to one of the bot's keeps is at its door. */
const KF_DOOR = 16;
/** An enemy ram this close to one of the bot's keeps, or an ally's, calls every defender at once. */
const KF_RAM_ALARM = 24;
/** Enemy army value at a keep that is a real attack, not a rider passing (about four soldiers). */
const KF_RAID = 300;
/** How far outside the walls of an enemy fort its arrows reach (a Watchtower's range and a step). */
const KF_COVER = 8.5;
/** From Medium up, an enemy force at the door worth this many times the team's soldiers there is waited out inside the walls. */
const KF_HOLD = 1.3;
/** Rams on their way stop while enemy soldiers are this close (tiles) and let their escort clear the way. */
const KF_ESCORT = 9;
/** ... if they are worth this much (a couple of soldiers: one rider does not stop a siege). */
const KF_ESCORT_WORTH = 140;
/** Rams a bot wants before it besieges a keep: alone, and as one of a team that brings its own. */
const KF_RAMS_SOLO = 8;
const KF_RAMS_TEAM = 6;
/**
 * The rams Easy brings: too few, which is its mistake. (Two, until the keeps had their volley: with two rams
 * an Easy bot's siege no longer got a keep down, and 13 duels of 48 against a Medium bot had no winner in an
 * hour, 7 with four. Medium still wins three of four that end.)
 */
const KF_RAMS_EASY = 4;
/** A bot sets out once it has this share of the soldiers its keeps muster at most. */
const KF_LAUNCH_FILL = 0.6;
/** After a wave pulls back, no new one sets out for this many ticks. */
const KF_REGROUP = 600;
/** Easy marches on the nearest fort from this tick (four minutes), whatever it has. */
const KF_EASY_FIRST = 4800;
/** An ally counts as ready to set out if it was at a decision this recent (ticks: longer than the slowest level's beat). */
const KF_READY = 130;
/** From Hard up, a team whose army is worth less than this share of the enemy's does not go looking for a fight. */
const KF_FIELD = 0.8;
/** Soldiers that leave the rally point together for the field (Easy waits for its first army size). */
const KF_GROUP = 5;
/** Weight of the answer to what the enemy fields, against the bot's own mix of 1 (counters only). */
const KF_COUNTER = 1.5;
/** A bot that gives up (Level.concede) does so when the enemy team has this many times its own team's keeps or more ... */
const KF_LOST = 3;
/** ... and has had for this long (ticks: a minute and a half) without a break. */
const KF_LOST_TICKS = 1800;
/** Buildings that train soldiers a bot has its villagers lay, the Siege Yard included: Easy, Medium, and from Hard up. */
const KF_YARDS = [2, 4, 6];
/** The share of the match's population cap a bot fills with what its buildings train: Easy, Medium, and from Hard up. */
const KF_POP = [0.35, 0.6, 0.8];
/** A building that trains soldiers has at most this many on order. */
const KF_QUEUE = 2;
/** How far along the side walls of its fort, from the middle of the fort toward its back, a bot looks for room first. */
const KF_YARD_BACK = 3;
/** A wave looks this far round its foremost soldier for the enemy it is walking into, */
const KF_FRONT = 14;
/** and turns back when that enemy is worth this many times the whole wave and the allies there. */
const KF_OUTRUN = 1.25;
/** A raid counts the enemy's soldiers within this of the building it is at, */
const KF_RAZE_CLEAR = 10;
/** and its own within this; */
const KF_RAZE_AT = 12;
/** it keeps soldiers worth this many times the enemy's free to fight, and the rest go at the building. */
const KF_RAZE_GUARD = 1.5;

/**
 * The share of army value a bot wants in each kind of soldier, by style (0
 * archers, 1 cavalry, 2 infantry) and age. The soldiers its keeps muster
 * count toward their share; what is short of it is what its buildings
 * train, once villagers have laid them. Rams are counted apart. Kinds the
 * bot's age does not allow yet are skipped. (Nobody is in the Hearth Age in
 * Keepfall: the first row of each style is only there for the index.)
 *
 * Every army has riders in it: outriders in the Banner Age, and lancers for
 * two fifths of its value or more from the Citadel Age, because a keep falls
 * to rams and it is lancers that catch rams (docs/BALANCE.md, "Keepfall's
 * factions and armies").
 */
export const KF_MIX: Record<string, number>[][] = [
  [{ militia: 1 }, { archer: 3, scout: 2, spearman: 1, skirmisher: 0.5 }, { archer: 3, knight: 4, spearman: 1, skirmisher: 0.5 }, { archer: 3, knight: 5, spearman: 1, skirmisher: 0.5 }],
  [{ militia: 1 }, { scout: 3, spearman: 1, archer: 1 }, { knight: 4, archer: 1, spearman: 1 }, { knight: 4, archer: 1.5, spearman: 1 }],
  [{ militia: 1 }, { militia: 2, scout: 2, spearman: 1, archer: 1 }, { militia: 3, archer: 1.5, knight: 4, spearman: 0.5 }, { militia: 3, archer: 2, knight: 5, spearman: 0.5 }],
];
/** Easy's favourite soldier by style and age: its buildings train little else. */
export const KF_FAVOURITE: string[][] = [
  ['militia', 'archer', 'archer', 'archer'],
  ['militia', 'scout', 'knight', 'knight'],
  ['militia', 'militia', 'militia', 'militia'],
];

/** The building of Keepfall that trains `unit` ('' if none does). */
export function yardFor(unit: string): string {
  for (const b of KEEPFALL_BUILDS) {
    const tr = BUILDINGS[b].trains;
    if (tr && tr.indexOf(unit) >= 0) return b;
  }
  return '';
}

type KfMemory = NonNullable<AIState['kf']>;

export function thinkKeepfall(state: GameState, p: Player, ai: AIState, lv: Level): void {
  const pid = p.id;
  const rt = state.rt;
  const { w, h } = state.map;
  const myTeam = rt.teams[pid];
  const cmd = (c: Parameters<typeof applyCommand>[2]) => applyCommand(state, pid, c);
  const kf: KfMemory = ai.kf ?? (ai.kf = { tgt: 0, back: 0, px: -1, py: -1, rdy: -1 });
  /** Easy: no team play, no judgement, no counters, and the mistakes of a beginner (see the field and wave sections). */
  const naive = !lv.team && lv.judge <= 0;
  const judge = lv.judge > 0;
  /**
   * From Medium up a bot does not feed: its wave turns back from what it cannot beat, and its soldiers wait
   * inside the walls for a force at its door that outmatches them. Kills are the enemy's ages in this mode, so
   * it is the first thing a player learns, and a Medium bot without it lost every other duel to an Easy one.
   */
  const wary = !naive;
  /** 0 Easy, 1 Medium, 2 from Hard up. */
  const grade = naive ? 0 : judge ? 2 : 1;
  const muster = musterFor(state, pid);

  // ---- Census: one pass over everything.
  const myKeeps: Entity[] = [];
  const army: Entity[] = []; // soldiers (rams and villagers excluded)
  const rams: Entity[] = [];
  const vils: Entity[] = [];
  const yards: Entity[] = []; // the bot's buildings that train, finished or not
  const allyKeeps: Entity[] = [];
  const foeKeeps: Entity[] = [];
  /** Enemy buildings that are a raze and no keep: gates, towers, whatever villagers have laid. */
  const foeSoft: Entity[] = [];
  /** Enemy stretches of plain wall. */
  const foeWalls: Entity[] = [];
  const foeUnits: Entity[] = [];
  const friends: Entity[] = []; // the soldiers of the team, the bot's own included (rams not)
  const have: Record<string, number> = {}; // army value by kind
  let myWorth = 0;
  // Enemy army value by class, for the counters: cavalry, archers, skirmishers, spears, other infantry.
  let fCav = 0;
  let fArch = 0;
  let fSkirm = 0;
  let fSpear = 0;
  let fInf = 0;
  const foeBy: number[] = [];
  for (let i = 0; i < state.players.length; i++) foeBy.push(0);
  for (const e of state.ents) {
    if (e.dead || e.owner < 0) continue;
    if (e.k === K_BUILDING) {
      const def = BUILDINGS[e.type];
      const foe = areEnemies(state, pid, e.owner);
      if (def.muster) {
        if (!e.built) continue;
        if (e.owner === pid) myKeeps.push(e);
        else if (foe) foeKeeps.push(e);
        else if (rt.teams[e.owner] === myTeam) allyKeeps.push(e);
      } else if (e.owner === pid) {
        if (def.trains) yards.push(e);
      } else if (foe) {
        if (isRaze(e)) foeSoft.push(e);
        else if (def.wall && e.built) foeWalls.push(e);
      }
      continue;
    }
    if (e.k !== K_UNIT) continue;
    const def = UNITS[e.type];
    if (def.canGather) {
      if (e.owner === pid) vils.push(e);
      continue;
    }
    if (rt.teams[e.owner] === myTeam && !def.onlyBuildings) friends.push(e);
    if (e.owner === pid) {
      const v = worthOf(state, e);
      have[e.type] = (have[e.type] ?? 0) + v;
      if (def.onlyBuildings) rams.push(e);
      else { army.push(e); myWorth += v; }
    } else if (areEnemies(state, pid, e.owner)) {
      foeUnits.push(e);
      const v = worthOf(state, e);
      foeBy[e.owner] += v;
      const cls = def.classes;
      if (cls.indexOf('cavalry') >= 0) fCav += v;
      else if (cls.indexOf('skirmisher') >= 0) fSkirm += v;
      else if (cls.indexOf('archer') >= 0) fArch += v;
      else if (cls.indexOf('spear') >= 0) fSpear += v;
      else if (cls.indexOf('infantry') >= 0) fInf += v;
    }
  }
  if (myKeeps.length === 0) return; // nothing left to play for (the player is out at the end of this tick)

  // ---- A lost game: give up, as a player would (Level.concede). Keeps are the whole economy here, so a team
  // with a third of the enemy's keeps is out-mustered three to one, and razing its last keeps one by one decides
  // nothing. Never while a person on the team plays on, and never as a regent, whose seat is a person's.
  if (lv.concede && !p.regent) {
    let human = false;
    const alive: boolean[] = [];
    for (const q of state.players) {
      if (q.defeated) continue;
      alive[rt.teams[q.id]] = true;
      if ((q.ai === 0 || q.regent) && rt.teams[q.id] === myTeam) human = true;
    }
    let sides = 0; // while three or more teams are left, being behind the leader is not being beaten
    for (let t = 0; t < alive.length; t++) if (alive[t]) sides++;
    if (human || sides !== 2 || (myKeeps.length + allyKeeps.length) * KF_LOST > foeKeeps.length) ai.lost = 0;
    else if (ai.lost === 0) ai.lost = state.tick;
    else if (state.tick - ai.lost >= KF_LOST_TICKS) {
      cmd({ t: 'resign' });
      return;
    }
  }
  // Home is the middle of the bot's fort while a keep of its own stands there, else its oldest keep.
  const start = state.map.starts[pid];
  let inFort = false;
  for (const b of myKeeps) if (Math.max(Math.abs(b.x - start.x), Math.abs(b.y - start.y)) < FORT_R) inFort = true;
  const home = inFort ? { x: start.x, y: start.y } : { x: myKeeps[0].x, y: myKeeps[0].y };
  /** The way the fort faces (fort.ts): toward the middle of the map, along an axis. */
  const plan = fortPlan(start.x, start.y, w, h);
  // The rally point: before the gateway of the fort, under its towers.
  if (inFort) {
    ai.rallyX = plan.rallyX;
    ai.rallyY = plan.rallyY;
  } else {
    const dx = w / 2 - home.x;
    const dy = h / 2 - home.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    ai.rallyX = home.x + (dx / d) * 7;
    ai.rallyY = home.y + (dy / d) * 7;
  }
  // Its keeps and the buildings that train send their soldiers there, with the order a player gives them. A
  // regent leaves the rally points alone: they are the person's.
  if (!p.regent) {
    for (const b of myKeeps) {
      if (b.rx < 0 || dist(b.rx, b.ry, ai.rallyX, ai.rallyY) > 0.5) cmd({ t: 'rally', ids: [b.id], x: ai.rallyX, y: ai.rallyY });
    }
    for (const b of yards) {
      if (b.built && (b.rx < 0 || dist(b.rx, b.ry, ai.rallyX, ai.rallyY) > 0.5)) cmd({ t: 'rally', ids: [b.id], x: ai.rallyX, y: ai.rallyY });
    }
  }
  /** People the match has room for (the cap of a Keepfall match is the match's own). */
  const room = popRoom(state, p);
  const full = p.pop >= room - 2;
  /** The enemy forts that still shoot: the start of every enemy who has a keep. */
  const foeForts: { x: number; y: number }[] = [];
  {
    const seen: boolean[] = [];
    for (const b of foeKeeps) {
      if (seen[b.owner]) continue;
      seen[b.owner] = true;
      foeForts.push(state.map.starts[b.owner]);
    }
  }

  // ---- Team: allies, and the enemy the team goes for (the "Common target" of think()).
  let teamSize = 0;
  let leader = -1;
  for (const q of state.players) {
    if (q.defeated || rt.teams[q.id] !== myTeam) continue;
    teamSize++;
    if (leader < 0 && q.ai > 0 && LEVELS[q.ai]?.team) leader = q.id;
  }
  // The middle of the team: its keeps, the bot's own included.
  let teamX = home.x;
  let teamY = home.y;
  {
    let n = 1;
    for (const b of allyKeeps) if (b.built) { teamX += b.x; teamY += b.y; n++; }
    teamX /= n;
    teamY /= n;
  }
  /** Each enemy player's keep nearest the team, and how near. */
  const nearKeep: (Entity | null)[] = [];
  const nearD: number[] = [];
  for (let i = 0; i < state.players.length; i++) { nearKeep.push(null); nearD.push(1e18); }
  for (const b of foeKeeps) {
    const d = dist(b.x, b.y, teamX, teamY);
    if (d < nearD[b.owner]) { nearD[b.owner] = d; nearKeep[b.owner] = b; }
  }
  /** How much a team would like to go for player `q`: near, a small army, a keep already hurt or still rising. */
  const enemyScore = (q: number): number => {
    const k = nearKeep[q];
    if (!k) return 1e18;
    let s = nearD[q] + foeBy[q] / 50;
    if (!k.built) s -= 20;
    else s -= (1 - k.hp / maxHpOf(state, k)) * 40;
    return s;
  };
  let focus = -1;
  if (lv.team && leader >= 0 && teamSize > 1) {
    if (leader === pid) {
      const cur = ai.focus >= 0 && !state.players[ai.focus].defeated && nearKeep[ai.focus] ? ai.focus : -1;
      if (cur < 0 || state.tick % TEAM_BEAT >= TEAM_BEAT - FOCUS_WINDOW) {
        let best = -1;
        let bestS = 1e18;
        for (const q of state.players) {
          if (q.defeated || rt.teams[q.id] === myTeam) continue;
          const s = enemyScore(q.id);
          if (s < bestS) { bestS = s; best = q.id; }
        }
        // A change of mind only for a clearly better target, so the team does not dither.
        ai.focus = cur < 0 || (best >= 0 && bestS < enemyScore(cur) * 0.8) ? best : cur;
      }
      focus = ai.focus;
    } else {
      const pick = (state.players[leader].aiState as AIState | null)?.focus ?? -1;
      if (pick >= 0 && !state.players[pick].defeated && nearKeep[pick]) focus = pick;
    }
  }
  if (focus < 0) {
    // Alone, or the leader has not picked: the nearest enemy (Easy), or the best by the team's measure.
    let bestS = 1e18;
    for (const q of state.players) {
      if (q.defeated || !areEnemies(state, pid, q.id) || !nearKeep[q.id]) continue;
      const s = naive ? nearD[q.id] : enemyScore(q.id);
      if (s < bestS) { bestS = s; focus = q.id; }
    }
  }

  // ---- What the villagers build and the buildings train.
  const ramsWanted = naive ? KF_RAMS_EASY : teamSize > 1 ? KF_RAMS_TEAM : KF_RAMS_SOLO;
  const age = Math.min(3, p.age);
  const can = (u: string) => UNITS[u].age <= p.age && keepfallTrains(u);
  const mix: Record<string, number> = {};
  let mixSum = 0;
  if (naive) {
    const fav = KF_FAVOURITE[ai.style % 3][age];
    mix[can(fav) ? fav : 'militia'] = 1;
    mixSum = 1;
  } else {
    const base = KF_MIX[ai.style % 3][age];
    for (const k in base) if (can(k)) { mix[k] = base[k]; mixSum += base[k]; }
    const fTotal = fCav + fArch + fSkirm + fSpear + fInf;
    if (lv.counters && fTotal > 0 && mixSum > 0) {
      // The answer to what the enemy fields, with the same weight as the bot's own taste.
      const add = (k: string, v: number) => {
        if (!can(k) || v <= 0) return;
        const x = (v / fTotal) * KF_COUNTER * mixSum;
        mix[k] = (mix[k] ?? 0) + x;
      };
      add('spearman', fCav);
      add('skirmisher', fArch * 0.6);
      add(can('knight') ? 'knight' : 'scout', fArch * 0.4 + fSkirm * 0.3);
      add('archer', fSpear * 0.6 + fInf * 0.6);
      add('militia', fSpear * 0.4 + fSkirm * 0.7);
      add('knight', fInf * 0.4);
      mixSum = 0;
      for (const k in mix) mixSum += mix[k];
    }
  }
  {
    yards.sort((a, b) => a.id - b.id);
    // What the army will be: everything alive, and what the buildings have on order.
    const planned: Record<string, number> = {};
    for (const k in have) if (k !== 'ram') planned[k] = have[k];
    let ramsPlan = rams.length;
    let onOrder = 0; // people
    const count: Record<string, number> = {};
    for (const b of yards) {
      count[b.type] = (count[b.type] ?? 0) + 1;
      for (const item of b.q) {
        if (!item.u) continue;
        onOrder += UNITS[item.u].pop;
        if (item.u === 'ram') ramsPlan++;
        else planned[item.u] = (planned[item.u] ?? 0) + soldierWorth(item.u);
      }
    }
    /** How far kind `k` is below its share of the army's value. */
    const short = (k: string): number => {
      let total = 0;
      for (const q in planned) total += planned[q];
      return (mix[k] ?? 0) / (mixSum || 1) - (total > 0 ? (planned[k] ?? 0) / total : 0);
    };
    // Villagers: finish what is begun, then lay the next building.
    const hands: number[] = [];
    for (const v of vils) if (!v.order && v.queue.length === 0) hands.push(v.id);
    if (hands.length > 0) {
      let site: Entity | null = null;
      for (const b of yards) if (!b.built) { site = b; break; }
      if (site) {
        cmd({ t: 'assist', ids: hands, id: site.id });
      } else {
        // A Siege Yard as soon as the age allows one: rams are what ends a match (a place is kept for it
        // among the buildings the bot allows itself). Then the building of the kind the army is shortest
        // of, a kind that has no building yet before a second one of any.
        let type = '';
        if (p.age >= BUILDINGS.siegeyard.age && !count.siegeyard) type = 'siegeyard';
        else if (yards.length < KF_YARDS[grade] - (count.siegeyard ? 0 : 1)) {
          let best = -1e18;
          for (const k in mix) {
            const y = yardFor(k);
            if (!y || BUILDINGS[y].age > p.age) continue;
            const s = short(k) + (count[y] ? 0 : 1);
            if (s > best) { best = s; type = y; }
          }
        }
        if (type && keepfallBuilds(state, pid, type)) {
          // In the side yards of the fort, a little toward its back, on either side in turn: nothing there
          // stands in the way between the keeps and the gateway.
          const side = yards.length % 2 === 0 ? 1 : -1;
          const cx = home.x - plan.fx * KF_YARD_BACK + plan.fy * side * (FORT_R - 3.5);
          const cy = home.y - plan.fy * KF_YARD_BACK + plan.fx * side * (FORT_R - 3.5);
          const at = Math.floor(home.y) * w + Math.floor(home.x);
          const reg = inFort && rt.block[at] === 0 ? ensureRegions(state)[at] : 0;
          const spot = (reg > 0 ? findBuildSpot(state, type, cx, cy, 0, FORT_R * 2, 1, reg) : null)
            ?? findBuildSpot(state, type, ai.rallyX, ai.rallyY, 0, 14, 1, 0);
          if (spot) cmd({ t: 'build', ids: hands, type, tx: spot.tx, ty: spot.ty });
        }
      }
    }
    // The buildings: rams from the Siege Yard, and from the others the kind the army is shortest of.
    const fill = Math.floor(room * KF_POP[grade]);
    for (const b of yards) {
      if (!b.built || b.q.length >= KF_QUEUE) continue;
      const trains = BUILDINGS[b.type].trains ?? [];
      if (trains.indexOf('ram') >= 0 && can('ram')) {
        if (ramsPlan < ramsWanted && p.pop + onOrder + UNITS.ram.pop <= room) {
          cmd({ t: 'train', ids: [b.id], unit: 'ram' });
          ramsPlan++;
          onOrder += UNITS.ram.pop;
        }
        continue;
      }
      // (Room is kept for the rams still to come.)
      const keepFree = p.age >= UNITS.ram.age ? Math.max(0, ramsWanted - ramsPlan) * UNITS.ram.pop : 0;
      if (p.pop + onOrder + 1 > Math.min(fill, room - keepFree)) continue;
      let pick = '';
      let best = -1e18;
      for (const k of trains) {
        if (!can(k) || !mix[k]) continue;
        const s = short(k);
        if (s > best) { best = s; pick = k; }
      }
      if (!pick) continue;
      cmd({ t: 'train', ids: [b.id], unit: pick });
      planned[pick] = (planned[pick] ?? 0) + soldierWorth(pick);
      onOrder += UNITS[pick].pop;
    }
  }

  // ---- Threats to the bot's keeps and its allies'.
  let doorFoe = 0; // enemy army value at the bot's keeps
  let door: Entity | null = null; // the nearest enemy there
  let doorD = KF_DOOR;
  const alarmRams: Entity[] = []; // enemy rams coming at one of the bot's keeps
  let allyFoe = 0;
  const allyRams: Entity[] = []; // enemy rams coming at an ally's keep
  let allyAt: Entity | null = null; // an enemy at an ally's keep
  let allyD = 1e18;
  for (const e of foeUnits) {
    let d = 1e18;
    for (const b of myKeeps) d = Math.min(d, dist(e.x, e.y, b.x, b.y));
    const ram = UNITS[e.type].onlyBuildings === true;
    if (d < KF_DOOR || (ram && d < KF_RAM_ALARM)) {
      doorFoe += worthOf(state, e);
      if (ram) alarmRams.push(e);
      if (d < doorD || (ram && !door)) { doorD = d; door = e; }
      continue;
    }
    if (!lv.team) continue;
    for (const b of allyKeeps) {
      const da = dist(e.x, e.y, b.x, b.y);
      if (da < KF_DOOR || (ram && da < KF_RAM_ALARM)) {
        allyFoe += ram ? KF_RAID : worthOf(state, e);
        if (ram) allyRams.push(e);
        const dh = dist(e.x, e.y, home.x, home.y);
        if (dh < allyD) { allyD = dh; allyAt = e; }
        break;
      }
    }
  }
  const atDoor = door !== null && (alarmRams.length > 0 || doorFoe >= KF_RAID || naive);

  // ---- Army helpers.
  const ids = (list: Entity[]) => list.map((u) => u.id);
  const idle = (u: Entity) => !u.order && u.queue.length === 0;
  const free = (u: Entity) => !u.order || (u.order.t === 'move' && !u.order.am);
  /** Not in a fight of its own: walking, or on its way somewhere with an attack-move. */
  const loose = (u: Entity) => !u.order || u.order.t === 'move';
  /** Inside the arrows of an enemy fort: within KF_COVER of the square of its walls, while a keep stands in it. */
  const covered = (x: number, y: number, pad = 0): boolean => {
    for (const f of foeForts) {
      if (Math.max(Math.abs(x - f.x), Math.abs(y - f.y)) < FORT_R + KF_COVER + pad) return true;
    }
    return false;
  };
  /** Enemy army value (rams aside) within `r` of (x,y). */
  const foeAround = (x: number, y: number, r: number): number => {
    let v = 0;
    for (const e of foeUnits) if (!UNITS[e.type].onlyBuildings && dist(e.x, e.y, x, y) < r) v += worthOf(state, e);
    return v;
  };
  /** The team's army value within `r` of (x,y). */
  const teamAround = (x: number, y: number, r: number): number => {
    let v = 0;
    for (const e of friends) if (dist(e.x, e.y, x, y) < r) v += worthOf(state, e);
    return v;
  };
  /**
   * Send `list` to (x,y). Units already on their way there are left alone,
   * so a decision does not make the whole army find its path again; when the
   * point moves, everyone gets the new one.
   */
  const sendArmy = (list: Entity[], x: number, y: number) => {
    const moved = dist(x, y, kf.px, kf.py) > 3;
    kf.px = x;
    kf.py = y;
    const go: number[] = [];
    for (const u of list) if ((moved && free(u)) || (idle(u) && dist(u.x, u.y, x, y) > 6)) go.push(u.id);
    if (go.length > 0) cmd({ t: 'move', ids: go, x, y, am: true });
  };
  /** Idle units of `list` away from the rally point walk back to it (rams at a walk, they do not fight units). */
  const gather = (list: Entity[]) => {
    const back: number[] = [];
    for (const u of list) if (idle(u) && dist(u.x, u.y, ai.rallyX, ai.rallyY) > 7) back.push(u.id);
    if (back.length > 0) cmd({ t: 'move', ids: back, x: ai.rallyX, y: ai.rallyY });
  };
  /** Melee soldiers go for the nearest of `foeRams`; everyone else attack-moves to `at`. */
  const killRams = (list: Entity[], foeRams: Entity[], at: Entity) => {
    const per: number[][] = foeRams.map(() => []);
    const rest: number[] = [];
    for (const u of list) {
      if (UNITS[u.type].range > 0 || foeRams.length === 0) {
        const o = u.order;
        // (One already on its way there is left alone, so its path is not searched again.)
        if (loose(u) && !(o && o.t === 'move' && o.am && dist(o.x, o.y, at.x, at.y) < 4)) rest.push(u.id);
        continue;
      }
      let bi = 0;
      let bd = 1e18;
      for (let i = 0; i < foeRams.length; i++) {
        const d = dist(u.x, u.y, foeRams[i].x, foeRams[i].y);
        if (d < bd) { bd = d; bi = i; }
      }
      const o = u.order;
      if (o && o.t === 'attack' && o.id === foeRams[bi].id) continue;
      per[bi].push(u.id);
    }
    for (let i = 0; i < foeRams.length; i++) if (per[i].length > 0) cmd({ t: 'attack', ids: per[i], id: foeRams[i].id });
    if (rest.length > 0) cmd({ t: 'move', ids: rest, x: at.x, y: at.y, am: true });
  };
  const standDown = (regroup: boolean) => {
    ai.attacking = false;
    ai.waveIds = [];
    kf.tgt = 0;
    kf.px = -1;
    if (regroup) kf.back = state.tick + KF_REGROUP;
    const all = army.concat(rams);
    if (all.length > 0) cmd({ t: 'move', ids: ids(all), x: ai.rallyX, y: ai.rallyY });
  };

  /**
   * Whether the enemy's soldiers where the foremost of `list` stands, on its way to `to`, are worth more than
   * the whole team's there and all of `list` together, by KF_OUTRUN.
   */
  const outrun = (list: Entity[], to: Entity): boolean => {
    if (list.length === 0) return false;
    let lead = list[0];
    let ld = dist(lead.x, lead.y, to.x, to.y);
    let mine = 0;
    for (const u of list) {
      mine += worthOf(state, u);
      const d = dist(u.x, u.y, to.x, to.y);
      if (d < ld) { ld = d; lead = u; }
    }
    let others = 0;
    for (const e of friends) if (e.owner !== pid && dist(e.x, e.y, lead.x, lead.y) < KF_FRONT) others += worthOf(state, e);
    return foeAround(lead.x, lead.y, KF_FRONT) > (mine + others) * KF_OUTRUN;
  };

  // The wave (out on a raid or a siege) and the reserve (everything that has come since).
  const wave: Entity[] = [];
  const waveRams: Entity[] = [];
  const reserve: Entity[] = [];
  const reserveRams: Entity[] = [];
  if (ai.attacking) {
    const inWave = new Set<number>(ai.waveIds);
    for (const u of army) (inWave.has(u.id) ? wave : reserve).push(u);
    for (const u of rams) (inWave.has(u.id) ? waveRams : reserveRams).push(u);
    ai.waveIds = ids(wave).concat(ids(waveRams));
  }
  const homeArmy = ai.attacking ? reserve : army;

  /**
   * What a wave goes for at the fort of enemy `owner`: the building nearest to (x,y) that `probe`, one of the
   * wave, can get at, of the best kind there is. With rams that is a keep; failing that, and for a wave
   * without rams, a gate, a tower or whatever else is a raze; and with rams, when the walls bar the way to
   * all of those, the wall itself. The building the wave is on already stays its target while none of a
   * better kind can be got at.
   */
  const pickTarget = (probe: Entity, x: number, y: number, owner: number, withRams: boolean, cur: Entity | undefined): Entity | null => {
    const def = UNITS[probe.type];
    const stats = statsOf(state, probe);
    const nearest = (list: Entity[]): Entity | null => {
      let best: Entity | null = null;
      let bd = 1e18;
      for (const b of list) {
        if (b.owner !== owner || !canReach(state, probe, def, stats, b)) continue;
        if (cur && b.id === cur.id) return b;
        const d = dist(b.x, b.y, x, y);
        if (d < bd) { bd = d; best = b; }
      }
      return best;
    };
    return (withRams ? nearest(foeKeeps) : null) ?? nearest(foeSoft) ?? (withRams ? nearest(foeWalls) : null);
  };

  // ---- Defence: the bot's own keeps first.
  if (door && atDoor) {
    // Easy defends only with what stands near home; the others bring everyone not on a siege.
    const def: Entity[] = [];
    for (const u of homeArmy) if (!naive || dist(u.x, u.y, door.x, door.y) < 30) def.push(u);
    if (wary && alarmRams.length === 0 && doorFoe > (teamAround(door.x, door.y, KF_DOOR) + 1) * KF_HOLD) {
      // Outmatched at its own door, and no rams to stop: the soldiers wait under the keep's arrows, where the
      // enemy cannot stay, instead of going out one by one as they are mustered. They fight when the rams come.
      let keep = myKeeps[0];
      for (const b of myKeeps) if (dist(b.x, b.y, door.x, door.y) < dist(keep.x, keep.y, door.x, door.y)) keep = b;
      // (Beside that keep, on the side of the middle of the fort: inside the walls.)
      const hx = keep.x + (home.x - keep.x) * 0.6;
      const hy = keep.y + (home.y - keep.y) * 0.6;
      const back: number[] = [];
      for (const u of def) if (loose(u) && dist(u.x, u.y, hx, hy) > 5) back.push(u.id);
      if (back.length > 0) cmd({ t: 'move', ids: back, x: hx, y: hy });
      kf.px = -1;
    } else killRams(def, alarmRams, door);
    // Brutal calls a wave home from its siege when the keep is in real danger; the others when rams are at it and the wave is not yet at its own target.
    let recall = false;
    if (ai.attacking) {
      let homeWorth = 0;
      for (const u of def) homeWorth += worthOf(state, u);
      // (Soldiers alone cannot hurt a keep: only a force that could hold the door until rams come is worth a recall.)
      if (lv.recall > 0 && doorFoe > homeWorth * lv.recall && (alarmRams.length > 0 || doorFoe >= KF_RAID * 3)) recall = true;
      if (!naive && alarmRams.length > 0) {
        // Rams at its only keep end the game: the wave comes home unless its own rams are already at their keep.
        let built = 0;
        for (const b of myKeeps) if (b.built) built++;
        const t = kf.tgt ? rt.byId.get(kf.tgt) : undefined;
        let there = false;
        if (t && !t.dead) for (const r of waveRams) if (dist(r.x, r.y, t.x, t.y) < 8) there = true;
        if (waveRams.length === 0 || (built <= 1 && !there)) recall = true;
      }
    }
    if (recall) {
      ai.attacking = false;
      ai.waveIds = [];
      kf.tgt = 0;
      kf.back = state.tick + KF_REGROUP;
      killRams(wave, alarmRams, door);
    }
  }

  // ---- The wave: a raid without rams, a siege with them.
  let besieging = false;
  if (ai.attacking) {
    const all = wave.concat(waveRams);
    let wx = 0;
    let wy = 0;
    for (const u of all) { wx += u.x; wy += u.y; }
    if (all.length > 0) { wx /= all.length; wy /= all.length; }
    const cur = kf.tgt ? rt.byId.get(kf.tgt) : undefined;
    const live = cur && !cur.dead && areEnemies(state, pid, cur.owner) ? cur : undefined;
    let tgt: Entity | null = null;
    if (all.length > 0) {
      const probe = waveRams.length > 0 ? waveRams[0] : wave[0];
      // The fort the wave is at, while there is something left to go for there; then the team's target.
      if (live) tgt = pickTarget(probe, wx, wy, live.owner, waveRams.length > 0, live);
      if (!tgt && focus >= 0) tgt = pickTarget(probe, wx, wy, focus, waveRams.length > 0, undefined);
    }
    kf.tgt = tgt ? tgt.id : 0;
    const spent = wave.length < 3 && waveRams.length === 0;
    if (!tgt || spent) {
      // Nothing left to go for, or nothing left to go with.
      ai.wave++;
      standDown(true);
    } else if (wary && !full && (foeAround(wx, wy, 13) > (teamAround(wx, wy, 13) + 1) * 1.4 || outrun(wave, tgt))) {
      // Outmatched where it stands, or strung out toward an enemy that the whole of it could not beat: pull
      // back and come again with more. (A wave that stayed fed the enemy its kills one soldier at a time.)
      ai.wave++;
      standDown(true);
    } else {
      besieging = true;
      // Rams go for the building; soldiers walk a few tiles ahead of the rams, and close in once the rams are near.
      // (Where the rams are is where the foremost of them is: the wave does not turn back for a ram that has
      // just rolled out of the yard at home and joined it.)
      let rx = wx;
      let ry = wy;
      if (waveRams.length > 0) {
        let lead = waveRams[0];
        let ld = dist(lead.x, lead.y, tgt.x, tgt.y);
        for (const r of waveRams) {
          const d = dist(r.x, r.y, tgt.x, tgt.y);
          if (d < ld) { ld = d; lead = r; }
        }
        rx = lead.x;
        ry = lead.y;
      }
      const dr = dist(rx, ry, tgt.x, tgt.y);
      // On the way, rams that meet enemy soldiers wait for their escort to clear them (not Easy): a ram cannot fight.
      let blocker: Entity | null = null;
      if (!naive && dr > 9 && waveRams.length > 0 && foeAround(rx, ry, KF_ESCORT) >= KF_ESCORT_WORTH) {
        let bd = 1e18;
        for (const e of foeUnits) {
          const d = dist(e.x, e.y, rx, ry);
          if (d < bd && !UNITS[e.type].onlyBuildings) { bd = d; blocker = e; }
        }
      }
      const blocked = blocker !== null;
      const ramIds: number[] = [];
      for (const r of waveRams) {
        const o = r.order;
        if (blocked) { if (o) ramIds.push(r.id); } else if (!o || o.t !== 'attack' || o.id !== tgt.id) ramIds.push(r.id);
      }
      if (ramIds.length > 0) cmd(blocked ? { t: 'stop', ids: ramIds } : { t: 'attack', ids: ramIds, id: tgt.id });
      if (waveRams.length === 0) {
        // A raid. Soldiers bring the building down themselves. Whoever comes to stop them is met by soldiers
        // worth KF_RAZE_GUARD times as much, and everyone else stays on the building: a fort musters a
        // soldier every few seconds, so a raid that turned on each of them with everybody would raze nothing.
        const there: Entity[] = [];
        let at = 0;
        for (const u of wave) if (dist(u.x, u.y, tgt.x, tgt.y) < KF_RAZE_AT) { there.push(u); at += worthOf(state, u); }
        const guard = foeAround(tgt.x, tgt.y, KF_RAZE_CLEAR) * KF_RAZE_GUARD;
        if (there.length < 3 || guard >= at) {
          // Not there yet, or a fight to win first.
          const off: number[] = [];
          for (const u of there) if (u.order && u.order.t === 'attack' && !u.order.auto && u.order.id === tgt.id) off.push(u.id);
          if (off.length > 0) cmd({ t: 'move', ids: off, x: tgt.x, y: tgt.y, am: true });
          sendArmy(wave, tgt.x, tgt.y);
        } else {
          // (In the order of their ids, so that the same soldiers guard from one decision to the next.)
          const go: number[] = [];
          const off: number[] = [];
          let kept = 0;
          for (const u of there) {
            const o = u.order;
            const onIt = !!o && o.t === 'attack' && !o.auto && o.id === tgt.id;
            if (kept < guard) {
              kept += worthOf(state, u);
              if (onIt) off.push(u.id);
            } else if (!onIt && (!o || o.t !== 'attack' || o.auto || o.id !== tgt.id)) go.push(u.id);
          }
          if (off.length > 0) cmd({ t: 'move', ids: off, x: tgt.x, y: tgt.y, am: true });
          if (go.length > 0) cmd({ t: 'attack', ids: go, id: tgt.id });
          // The rest of the wave is still on its way.
          const rest: Entity[] = [];
          for (const u of wave) if (dist(u.x, u.y, tgt.x, tgt.y) >= KF_RAZE_AT) rest.push(u);
          sendArmy(rest, tgt.x, tgt.y);
        }
      } else if (dr > 10) {
        // The soldiers walk with the rams, a step ahead, so whatever comes at the rams meets them.
        if (blocker) sendArmy(wave, blocker.x, blocker.y);
        else sendArmy(wave, rx + ((tgt.x - rx) / dr) * 2, ry + ((tgt.y - ry) / dr) * 2);
      } else {
        sendArmy(wave, tgt.x, tgt.y);
      }
      // The reserve joins in groups, never one at a time, and rams only with soldiers to guard them.
      if (reserve.length >= 4 && (reserveRams.length === 0 || reserveRams.length >= 2 || naive)) {
        const join = reserve.concat(reserveRams);
        for (const u of join) ai.waveIds.push(u.id);
        cmd({ t: 'move', ids: ids(reserve), x: rx, y: ry, am: true });
        if (reserveRams.length > 0) cmd({ t: 'move', ids: ids(reserveRams), x: rx, y: ry });
      } else if (!atDoor) {
        gather(reserve);
        gather(reserveRams);
      }
    }
  }
  // A small force at the door is left to the fort and the soldiers already sent to it: it does not stop the
  // army from setting out (or an enemy that throws soldiers at a fort could keep a bot at home for ever).
  const pinned = door !== null && atDoor && (alarmRams.length > 0 || doorFoe * 3 > myWorth);
  if (besieging || pinned) {
    // The reserve of a team player goes to an ally's keep under a real attack; otherwise it waits.
    if (besieging && lv.team && allyAt && allyFoe >= KF_RAID && !atDoor && reserve.length >= 4) killRams(reserve, allyRams, allyAt);
    return;
  }

  // ---- Not out on a wave: set out on one, help an ally, or fight in the field.
  const onBeat = teamSize <= 1 || !lv.team || state.tick % TEAM_BEAT < lv.think;
  /** A Siege Yard stands: the bot will have rams, and waits for them. */
  let ramsComing = false;
  for (const b of yards) if (b.built && (BUILDINGS[b.type].trains ?? []).indexOf('ram') >= 0 && p.age >= UNITS.ram.age) ramsComing = true;
  let ready: boolean;
  if (naive) {
    ready = state.tick >= KF_EASY_FIRST && army.length >= lv.armyFirst + ai.wave * lv.armyGrow;
  } else {
    const filled = army.length >= muster.cap * KF_LAUNCH_FILL || full;
    // (A full army cannot make room for more rams without losses, so it goes with the rams it has.)
    ready = filled && (!ramsComing || rams.length >= ramsWanted || full) && state.tick >= kf.back;
  }
  /** Could join an ally already on its way: an escort is worth sending even when the bot is not ready itself. */
  const canJoin = !naive && lv.team && army.length >= KF_GROUP && state.tick >= kf.back;
  if (ready) kf.rdy = state.tick;
  let owner = focus;
  // A team sets out together: a bot that is ready waits on the beat until half the team's bots are ready too,
  // and one already on its way is joined at its fort whatever the beat.
  let together = true;
  let joining = false;
  if (lv.team && teamSize > 1 && (ready || canJoin)) {
    let bots = 0;
    let n = 0;
    for (const q of state.players) {
      if (q.defeated || rt.teams[q.id] !== myTeam || q.ai <= 0) continue;
      bots++;
      const m = (q.aiState as AIState | null)?.kf;
      if (!m) continue;
      const a = q.aiState as AIState;
      if (q.id !== pid && a.attacking && m.tgt) {
        const t = rt.byId.get(m.tgt);
        if (t && !t.dead && areEnemies(state, pid, t.owner)) { owner = t.owner; joining = true; break; }
      }
      if (m.rdy >= state.tick - KF_READY) n++;
    }
    together = joining || n * 2 >= bots;
  }
  if (joining) ready = true;
  // What the wave would go for: seen from where the army gathers, by one of its own.
  let target: Entity | null = null;
  if (ready && owner >= 0 && (army.length > 0 || rams.length > 0)) {
    target = pickTarget(rams.length > 0 ? rams[0] : army[0], ai.rallyX, ai.rallyY, owner, rams.length > 0, undefined);
  }
  if (lv.team && allyAt && allyFoe >= KF_RAID && army.length >= 5) {
    // An ally's keep is under a real attack and ours is not: go and help.
    killRams(army, allyRams, allyAt);
    kf.px = -1;
    gather(rams);
  } else if (ready && together && (onBeat || joining) && target && (!judge || full || myWorth + 1 >= lv.judge * foeBy[target.owner] * 0.5)) {
    // Set out: the whole army and its rams, at the team's target.
    ai.attacking = true;
    ai.atkTick = state.tick;
    ai.waveSize = army.length;
    ai.waveIds = ids(army).concat(ids(rams));
    kf.tgt = target.id;
    kf.px = -1;
    if (rams.length > 0) cmd({ t: 'attack', ids: ids(rams), id: target.id });
    if (army.length > 0) {
      // Easy marches straight at the fort; the others start toward the rams so they leave together.
      let rx = target.x;
      let ry = target.y;
      if (!naive && rams.length > 0) {
        rx = 0;
        ry = 0;
        for (const r of rams) { rx += r.x; ry += r.y; }
        rx /= rams.length;
        ry /= rams.length;
      }
      sendArmy(army, rx, ry);
    }
  } else {
    // In the field. From Hard up: an enemy force in the open that the team outmatches (kills bring the ages),
    // unless the team's whole army is clearly the smaller.
    let teamWorth = 0;
    let foeWorth = 0;
    for (const e of friends) teamWorth += worthOf(state, e);
    for (let i = 0; i < foeBy.length; i++) foeWorth += foeBy[i];
    const timid = judge && !full && teamWorth < foeWorth * KF_FIELD;
    let prey: Entity | null = null;
    if (judge && !timid) {
      let bd = full ? 1e18 : 40; // a full army goes looking for a fight: its losses make room for rams
      for (const e of foeUnits) {
        if (UNITS[e.type].onlyBuildings) continue;
        const d = dist(e.x, e.y, home.x, home.y);
        if (d < bd && !covered(e.x, e.y, 1)) { bd = d; prey = e; }
      }
      if (prey && !full && foeAround(prey.x, prey.y, 12) * lv.judge * 1.2 > myWorth + teamAround(prey.x, prey.y, 20)) prey = null;
    }
    let gx = -1;
    let gy = -1;
    if (prey) { gx = prey.x; gy = prey.y; } else if (naive && state.tick >= KF_EASY_FIRST && focus >= 0 && nearKeep[focus]) {
      // Easy's mistake: it walks at the nearest fort whatever it has, and whatever stands there.
      gx = nearKeep[focus]!.x;
      gy = nearKeep[focus]!.y;
    }
    // Soldiers leave the rally point in groups, never one by one into a fight; the group in the field gathers at the goal.
    const atHome: Entity[] = [];
    const out: Entity[] = [];
    let ox = 0;
    let oy = 0;
    for (const u of army) {
      if (dist(u.x, u.y, ai.rallyX, ai.rallyY) < 12) atHome.push(u);
      else { out.push(u); ox += u.x; oy += u.y; }
    }
    if (out.length > 0) { ox /= out.length; oy /= out.length; }
    const losing = (x: number, y: number) => foeAround(x, y, 13) > (teamAround(x, y, 13) + 1) * 1.4;
    if (judge && out.length > 0 && !full && (losing(ox, oy) || (gx >= 0 && losing(gx, gy)))) {
      // The group in the field is losing: back under the fort's arrows.
      const back: number[] = [];
      for (const u of out) if (free(u) || (u.order && u.order.t === 'move')) back.push(u.id);
      if (back.length > 0) cmd({ t: 'move', ids: back, x: ai.rallyX, y: ai.rallyY });
      kf.px = -1;
    } else if (gx < 0) {
      gather(army);
    } else {
      const group = naive ? lv.armyFirst : KF_GROUP;
      const moved = dist(gx, gy, kf.px, kf.py) > 3;
      kf.px = gx;
      kf.py = gy;
      const go: number[] = [];
      if (atHome.length >= group || (out.length >= group && atHome.length >= 2)) for (const u of atHome) if (free(u)) go.push(u.id);
      for (const u of out) if ((moved && free(u)) || (idle(u) && dist(u.x, u.y, gx, gy) > 6)) go.push(u.id);
      if (go.length > 0) cmd({ t: 'move', ids: go, x: gx, y: gy, am: true });
    }
    gather(rams);
    // Between waves nobody stays under enemy arrows: soldiers that chased into a fort's reach come out (not Easy).
    if (!naive) {
      const out: number[] = [];
      for (const u of army) if (covered(u.x, u.y)) out.push(u.id);
      if (out.length > 0) cmd({ t: 'move', ids: out, x: ai.rallyX, y: ai.rallyY });
    }
  }
}
