// What a bot does in a Keepfall match (keepfall.ts): there is no economy to
// run, so think() in ai.ts is not used. Called from updateAI() on the bot's
// usual beat, inside its try/catch.
//
// Like every bot code it acts only through commands (applyCommand), keeps its
// memory in the plain AIState, and takes random numbers only from dmath.
//
// A Keepfall bot makes six kinds of decision, each in its own section below:
//
// - Giving up (from Medium up): a team that has had a third of the enemy's
//   keeps or fewer for a minute and a half resigns, as a player would,
//   unless a person on the team plays on.
// - Research: what its Forge and its Guildhall work on (ai_works.ts).
// - What its keeps muster. Soldiers cost nothing but time, so the mix is the
//   whole strategy: a share of the army's value for every kind (by the bot's
//   style and age, and from Hard up against what the enemy fields), rams from
//   the Citadel Age, and a keep changes its kind only when a soldier has just
//   stepped out, so no work is lost.
// - Spoils: stone from a razed keep raises a keep of its own at once, beside
//   its first keep on the side away from the enemy.
// - Defence: rams or a real force at one of its keeps bring the army home,
//   and its melee soldiers go for the rams first. From Medium up it also goes
//   to an ally's keep under attack (four armies at one keep bring it down
//   without rams unless its team comes).
// - The army. Before it has rams it fights in the field and for the
//   waystones, and keeps out of reach of enemy keeps, which cannot be hurt
//   without rams. With enough rams it sets out on the team's beat at the
//   team's target, the soldiers walking just ahead of the rams so the two
//   arrive together, and pulls back from a fight it is losing (levels that
//   judge).
//
// Nothing here assumes the bot has played since the first tick: a seat taken
// over in the middle of a match (a regent) reads everything it needs from
// the state on its first decision.

import { DT, K_BUILDING, K_UNIT } from './constants';
import type { AIState, Level } from './ai';
import { findBuildSpot, FOCUS_WINDOW, LEVELS, TEAM_BEAT } from './ai';
import { scoutDuty } from './ai_scout';
import { worksDuty } from './ai_works';
import { soldierWorth, worthOf } from './ai_worth';
import { applyCommand } from './commands';
import { BUILDINGS, UNITS } from './defs';
import { dist } from './dmath';
import { musterChoices, musterOf, musterPace, musterTime } from './keepfall';
import { areEnemies, canAfford, ensureRegions, Entity, GameState, maxHpOf, nearestFreeTile, Player } from './state';

/** An enemy soldier this close (tiles) to one of the bot's keeps is at its door. */
const KF_DOOR = 16;
/** An enemy ram this close to one of the bot's keeps, or an ally's, calls every defender at once. */
const KF_RAM_ALARM = 24;
/** Enemy army value at a keep that is a real attack, not an outrider passing (about four soldiers). */
const KF_RAID = 300;
/** Inside this distance of an enemy keep's centre its arrows reach (range, half its size and a step). */
const KF_COVER = 10.5;
/** From Hard up, an enemy force at the door worth this many times the team's soldiers there is waited out under the keep. */
const KF_HOLD = 1.3;
/** Rams on their way stop while enemy soldiers are this close (tiles) and let their escort clear the way. */
const KF_ESCORT = 9;
/** ... if they are worth this much (a couple of soldiers: one outrider does not stop a siege). */
const KF_ESCORT_WORTH = 140;
/** Rams a bot wants before it besieges a keep: alone, and as one of a team that brings its own. */
const KF_RAMS_SOLO = 6;
const KF_RAMS_TEAM = 4;
/** The rams Easy brings: too few, which is its mistake. */
const KF_RAMS_EASY = 2;
/** A bot sets out with its rams once its population is this share of what its keeps house. */
const KF_LAUNCH_FILL = 0.6;
/** After a wave pulls back, no new one sets out for this many ticks. */
const KF_REGROUP = 600;
/** Easy marches on the nearest keep from this tick (four minutes), rams or not. */
const KF_EASY_FIRST = 4800;
/** How far (tiles) Medium walks for a waystone; from Hard up any waystone outside enemy cover will do. */
const KF_MEDIUM_WS = 45;
/** An ally counts as ready to besiege if it was at a decision this recent (ticks: longer than the slowest level's beat). */
const KF_READY = 130;
/** From Hard up, a team whose army is worth less than this share of the enemy's fights only on its own side. */
const KF_FIELD = 0.8;
/** An army that goes for a waystone gathers this far from its middle, on the side of the bot's home (a waystone is taken from within four tiles). */
const KF_STAND = 2.2;
/** Soldiers that leave the rally point together for the field (Easy waits for its first army size). */
const KF_GROUP = 5;
/** A keep held at the population cap changes its kind when that kind is this far above its share of the army. */
const KF_OVER = 0.3;
/** Weight of the answer to what the enemy fields, against the bot's own mix of 1 (counters only). */
const KF_COUNTER = 1.5;
/** A bot that gives up (Level.concede) does so when the enemy team has this many times its own team's keeps or more ... */
const KF_LOST = 3;
/** ... and has had for this long (ticks: a minute and a half) without a break. */
const KF_LOST_TICKS = 1800;

/**
 * The share of army value a bot wants in each kind of soldier, by style (0
 * archers, 1 cavalry, 2 infantry) and age. Rams are counted apart (see the
 * muster section). Kinds the bot's age does not allow yet are skipped.
 *
 * Every army has riders in it: outriders in the Banner Age, and lancers for
 * two fifths of its value or more from the Citadel Age. The archers' army
 * and the infantry army used to have none and then few, and lost two team
 * games in three to the riders' army: the first keep to fall decides a
 * match, a keep falls to rams, and it is lancers that catch rams, so the
 * side with few of them lost its rams on the way and its keep to the rams
 * it could not stop (docs/BALANCE.md, "Keepfall's factions and armies").
 * A change here is measured with the armies named, at all three sizes:
 * `scripts/ladder.ts mode=keepfall teams=2v2 a=3 b=3 games=240 sa=infantry
 * sb=riders`, the other two pairings, and the same as duels and as 4v4s.
 */
export const KF_MIX: Record<string, number>[][] = [
  [{ militia: 1 }, { archer: 3, scout: 2, spearman: 1, skirmisher: 0.5 }, { archer: 3, knight: 4, spearman: 1, skirmisher: 0.5 }, { archer: 3, knight: 5, spearman: 1, skirmisher: 0.5 }],
  [{ militia: 1 }, { scout: 3, spearman: 1, archer: 1 }, { knight: 4, archer: 1, spearman: 1 }, { knight: 4, archer: 1.5, spearman: 1 }],
  [{ militia: 1 }, { militia: 2, scout: 2, spearman: 1, archer: 1 }, { militia: 3, archer: 1.5, knight: 4, spearman: 0.5 }, { militia: 3, archer: 2, knight: 5, spearman: 0.5 }],
];
/** Easy's favourite soldier by style and age: it musters little else. */
export const KF_FAVOURITE: string[][] = [
  ['militia', 'archer', 'archer', 'archer'],
  ['militia', 'scout', 'knight', 'knight'],
  ['militia', 'militia', 'militia', 'militia'],
];

type KfMemory = NonNullable<AIState['kf']>;

export function thinkKeepfall(state: GameState, p: Player, ai: AIState, lv: Level): void {
  const pid = p.id;
  const rt = state.rt;
  const { w, h } = state.map;
  const myTeam = rt.teams[pid];
  const cmd = (c: Parameters<typeof applyCommand>[2]) => applyCommand(state, pid, c);
  const kf: KfMemory = ai.kf ?? (ai.kf = { tgt: 0, ws: 0, back: 0, px: -1, py: -1, rdy: -1 });
  /** Easy: no team play, no judgement, no counters, and the mistakes of a beginner (see the field and siege sections). */
  const naive = !lv.team && lv.judge <= 0;
  const judge = lv.judge > 0;

  // ---- Census: one pass over everything.
  const myKeeps: Entity[] = [];
  const army: Entity[] = []; // soldiers, rams and the outrider excluded
  const rams: Entity[] = [];
  const allyKeeps: Entity[] = [];
  const foeKeeps: Entity[] = [];
  const foeUnits: Entity[] = [];
  const friends: Entity[] = []; // the soldiers of the team, the bot's own included (rams and outriders not)
  const stones: Entity[] = [];
  const have: Record<string, number> = {}; // army value by kind
  let scout: Entity | null = null;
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
    if (e.dead) continue;
    if (e.k === K_BUILDING) {
      if (e.type === 'waystone') stones.push(e);
      else if (!BUILDINGS[e.type].muster || e.owner < 0) continue;
      else if (e.owner === pid) myKeeps.push(e);
      else if (rt.teams[e.owner] === myTeam) allyKeeps.push(e);
      else foeKeeps.push(e);
      continue;
    }
    if (e.k !== K_UNIT || e.owner < 0) continue;
    const def = UNITS[e.type];
    if (def.canGather) continue;
    if (rt.teams[e.owner] === myTeam && !def.onlyBuildings && e.id !== ai.scoutId) friends.push(e);
    if (e.owner === pid) {
      if (e.id === ai.scoutId) { scout = e; continue; }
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
  // ---- Research at the Forge and the Guildhall (ai_works.ts).
  worksDuty(state, p, ai, lv);

  // Home is the oldest finished keep (ids grow, so the lowest), else the oldest keep rising.
  let home = myKeeps[0];
  for (const b of myKeeps) if ((b.built && !home.built) || (b.built === home.built && b.id < home.id)) home = b;
  // The rally point: in front of home, toward the middle of the map, under the keep's arrows.
  {
    const dx = w / 2 - home.x;
    const dy = h / 2 - home.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    ai.rallyX = home.x + (dx / d) * 7;
    ai.rallyY = home.y + (dy / d) * 7;
  }
  // Its keeps send their soldiers there, with the order a player gives a keep. A soldier steps out of a keep
  // on the side of the place it is sent to; one that is sent nowhere steps out below the keep, which is on
  // the enemy's side for a player in the north of the map and behind the keep for one in the south, and the
  // one in the north then won two Keepfall duels in three (docs/BALANCE.md, "The outriders"). A regent leaves
  // the rally points alone: they are the person's.
  if (!p.regent) {
    for (const b of myKeeps) {
      if (b.rx < 0 || dist(b.rx, b.ry, ai.rallyX, ai.rallyY) > 0.5) cmd({ t: 'rally', ids: [b.id], x: ai.rallyX, y: ai.rallyY });
    }
  }
  // The starting outrider runs for the waystones. A bot that takes a seat later uses the outrider it finds, if any.
  if (!ai.scoutId && ai.n <= 2) {
    for (let i = 0; i < army.length; i++) {
      const u = army[i];
      if (u.type !== 'scout') continue;
      ai.scoutId = u.id;
      scout = u;
      army.splice(i, 1);
      myWorth -= worthOf(state, u);
      have.scout -= worthOf(state, u);
      break;
    }
  }
  const choices = musterChoices(state, pid);
  const can = (u: string) => choices.indexOf(u) >= 0;
  /** Population the bot's keeps house now (the match's cap may be lower). */
  const room = Math.min(p.popCap, state.config.popCap);
  const full = p.pop >= room - 2;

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

  // ---- What the keeps muster.
  const ramsWanted = naive ? KF_RAMS_EASY : teamSize > 1 ? KF_RAMS_TEAM : KF_RAMS_SOLO;
  const age = Math.min(3, p.age);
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
    // Keeps whose soldier has just stepped out (within the last decision) can change kind for nothing.
    const fresh = (lv.think + 1) * DT * musterPace(state, pid);
    const keeps = myKeeps.filter((b) => b.built && b.q.length > 0).sort((a, b) => a.id - b.id);
    // Value the keeps already bring: everything alive, plus one of what every keep that stays is mustering.
    const plan: Record<string, number> = {};
    for (const k in have) plan[k] = have[k];
    let ramsPlan = rams.length;
    const free: Entity[] = [];
    const ramsShort = () => p.age >= 2 && ramsPlan < ramsWanted;
    let haveAll = 0;
    for (const k in have) if (k !== 'ram') haveAll += have[k];
    /** How far kind `u` is above its share of the army (a whole army of one kind at the cap, after a new age). */
    const over = (u: string) => (haveAll > 0 ? (have[u] ?? 0) / haveAll : 0) - (mixSum > 0 ? (mix[u] ?? 0) / mixSum : 0);
    for (const b of keeps) {
      const u = musterOf(b);
      const item = b.q[0];
      // At the population cap a keep that holds a finished soldier would lose it by changing; it does so only for a ram that is missing.
      // So does a keep at the cap whose kind the army has far too much of: one soldier lost, and the next one is right.
      const ok = (item.p <= fresh && !b.stall) || !can(u) || (b.stall && u !== 'ram' && (ramsShort() || over(u) > KF_OVER));
      if (ok) free.push(b);
      else if (u === 'ram') ramsPlan++;
      else plan[u] = (plan[u] ?? 0) + soldierWorth(u);
    }
    let ramKeeps = 0;
    const maxRamKeeps = Math.max(1, Math.ceil(keeps.length / 2));
    for (const b of free) {
      let pick = '';
      if (ramsShort() && ramKeeps < maxRamKeeps) {
        pick = 'ram';
        ramsPlan++;
        ramKeeps++;
      } else {
        // The kind furthest below its share of the army's value.
        let total = 0;
        for (const k in plan) if (k !== 'ram') total += plan[k];
        let bestGap = -1e18;
        for (const k of choices) {
          const m = mix[k];
          if (!m || k === 'ram') continue;
          const gap = m / mixSum - (total > 0 ? (plan[k] ?? 0) / total : 0);
          if (gap > bestGap) { bestGap = gap; pick = k; }
        }
        if (!pick) pick = 'militia';
        plan[pick] = (plan[pick] ?? 0) + soldierWorth(pick);
      }
      if (musterOf(b) !== pick) cmd({ t: 'muster', ids: [b.id], unit: pick });
    }
  }

  // ---- Spoils: raise a keep at once, beside home on the side away from the enemy.
  if (canAfford(p, rt.stats[pid].types.keep.cost)) {
    let ex = 0;
    let ey = 0;
    for (const b of foeKeeps) { ex += b.x; ey += b.y; }
    let dx = 0;
    let dy = 1;
    if (foeKeeps.length > 0) {
      dx = home.x - ex / foeKeeps.length;
      dy = home.y - ey / foeKeeps.length;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      dx /= d;
      dy /= d;
    }
    const t = nearestFreeTile(state, Math.floor(home.x), Math.floor(home.y + home.size / 2 + 1), 6);
    const reg = t >= 0 ? ensureRegions(state)[t] : 0;
    const spot = findBuildSpot(state, 'keep', home.x + dx * 8, home.y + dy * 8, 0, 10, 1, reg)
      ?? findBuildSpot(state, 'keep', home.x, home.y, 5, 16, 1, reg);
    if (spot) cmd({ t: 'raise', tx: spot.tx, ty: spot.ty });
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

  // ---- Room for rams. A keep at the population cap holds a finished ram until somebody falls, and an army
  // that nobody fights would wait for ever with no way to hurt a keep. So, as a player would, the bot disbands
  // its cheapest soldiers to let the ram out (not Easy, which marches without rams and makes room that way).
  if (!naive && !ai.attacking && !atDoor && p.age >= 2) {
    let need = p.pop - room;
    for (const b of myKeeps) if (b.built && b.stall && musterOf(b) === 'ram') need += UNITS.ram.pop;
    if (need > 0) {
      const spare = army.slice().sort((a, b) => worthOf(state, a) - worthOf(state, b) || a.id - b.id);
      const gone: number[] = [];
      for (let i = 0; i < spare.length && need > 0; i++) {
        gone.push(spare[i].id);
        need -= UNITS[spare[i].type].pop;
      }
      if (gone.length > 0) {
        cmd({ t: 'delete', ids: gone });
        return; // the army is counted again at the next decision
      }
    }
  }

  // ---- Army helpers.
  const ids = (list: Entity[]) => list.map((u) => u.id);
  const idle = (u: Entity) => !u.order && u.queue.length === 0;
  const free = (u: Entity) => !u.order || (u.order.t === 'move' && !u.order.am);
  /** Not in a fight of its own: walking, or on its way somewhere with an attack-move. */
  const loose = (u: Entity) => !u.order || u.order.t === 'move';
  /** Inside the arrows of an enemy keep. */
  const covered = (x: number, y: number, pad = 0): boolean => {
    for (const b of foeKeeps) if (b.built && dist(x, y, b.x, b.y) < KF_COVER + pad) return true;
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

  // The wave (on a siege) and the reserve (everything mustered since).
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

  // ---- Defence: the bot's own keeps first.
  if (door && atDoor) {
    // Easy defends only with what stands near home; the others bring everyone not on a siege.
    const def: Entity[] = [];
    for (const u of homeArmy) if (!naive || dist(u.x, u.y, door.x, door.y) < 30) def.push(u);
    if (judge && alarmRams.length === 0 && doorFoe > (teamAround(door.x, door.y, KF_DOOR) + 1) * KF_HOLD) {
      // Outmatched at its own door, and no rams to stop: the soldiers wait under the keep's arrows, where the
      // enemy cannot stay, instead of going out one by one as they are mustered. They fight when the rams come.
      let keep = home;
      for (const b of myKeeps) if (dist(b.x, b.y, door.x, door.y) < dist(keep.x, keep.y, door.x, door.y)) keep = b;
      const hx = keep.x + (ai.rallyX - home.x) * 0.45;
      const hy = keep.y + (ai.rallyY - home.y) * 0.45;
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

  // ---- The siege wave.
  let besieging = false;
  if (ai.attacking) {
    let tgt = kf.tgt ? rt.byId.get(kf.tgt) : undefined;
    let wx = 0;
    let wy = 0;
    const all = wave.concat(waveRams);
    for (const u of all) { wx += u.x; wy += u.y; }
    if (all.length > 0) { wx /= all.length; wy /= all.length; }
    if (!tgt || tgt.dead || !areEnemies(state, pid, tgt.owner)) {
      // The keep fell (or changed hands): on to the nearest enemy keep if the wave still has rams and one is near.
      tgt = undefined;
      kf.tgt = 0;
      if (waveRams.length > 0 && all.length > 0) {
        let bd = 45;
        for (const b of foeKeeps) {
          const d = dist(b.x, b.y, wx, wy) - (b.owner === focus ? 10 : 0);
          if (d < bd) { bd = d; tgt = b; }
        }
        if (tgt) kf.tgt = tgt.id;
      }
    }
    const spent = wave.length < 3 && waveRams.length === 0;
    if (!tgt || all.length === 0 || spent || (!naive && waveRams.length === 0 && reserveRams.length < 2)) {
      // Nothing left to besiege with, or nothing to besiege.
      ai.wave++;
      standDown(true);
    } else if (judge && !full && foeAround(wx, wy, 13) > (teamAround(wx, wy, 13) + 1) * 1.4) {
      // Outmatched where it stands: pull back and come again with more.
      ai.wave++;
      standDown(true);
    } else {
      besieging = true;
      // Rams go for the keep; soldiers walk a few tiles ahead of the rams, and close in once the rams are near.
      let rx = wx;
      let ry = wy;
      if (waveRams.length > 0) {
        rx = 0;
        ry = 0;
        for (const r of waveRams) { rx += r.x; ry += r.y; }
        rx /= waveRams.length;
        ry /= waveRams.length;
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
      if (dr > 10 && waveRams.length > 0) {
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
        if (reserveRams.length > 0) cmd({ t: 'attack', ids: ids(reserveRams), id: tgt.id });
      } else if (!atDoor) {
        gather(reserve);
        gather(reserveRams);
      }
    }
  }
  // A small force at the door is left to the keep and the soldiers already sent to it: it does not stop the
  // army from setting out (or an enemy that throws soldiers at a keep could keep a bot at home for ever).
  const pinned = door !== null && atDoor && (alarmRams.length > 0 || doorFoe * 3 > myWorth);
  if (besieging || pinned) {
    // The reserve of a team player goes to an ally's keep under a real attack; otherwise it waits.
    if (besieging && lv.team && allyAt && allyFoe >= KF_RAID && !atDoor && reserve.length >= 4) killRams(reserve, allyRams, allyAt);
    scoutDuty(state, p, ai, scout, stones, cmd);
    return;
  }

  // ---- Not on a siege: set out on one, help an ally, or fight in the field and for the waystones.
  const onBeat = teamSize <= 1 || !lv.team || state.tick % TEAM_BEAT < lv.think;
  let siegeReady: boolean;
  if (naive) {
    siegeReady = state.tick >= KF_EASY_FIRST && army.length >= lv.armyFirst + ai.wave * lv.armyGrow;
  } else {
    const filled = p.pop >= room * KF_LAUNCH_FILL || full;
    // A full army cannot make room for more rams without losses, so it goes with the rams it has.
    siegeReady = p.age >= 2 && filled && (rams.length >= ramsWanted || (full && rams.length >= 1)) && state.tick >= kf.back;
  }
  /** Could join an ally already on its way: an escort is worth sending even without rams of its own. */
  const canJoin = !naive && lv.team && p.age >= 2 && army.length >= KF_GROUP && state.tick >= kf.back;
  if (siegeReady) kf.rdy = state.tick;
  let target = focus >= 0 ? nearKeep[focus] : null;
  // A team sets out together: a bot that is ready waits on the beat until half the team's bots are ready too,
  // and one already on its way is joined at its keep whatever the beat.
  let together = true;
  let joining = false;
  if (lv.team && teamSize > 1 && (siegeReady || canJoin)) {
    let bots = 0;
    let ready = 0;
    for (const q of state.players) {
      if (q.defeated || rt.teams[q.id] !== myTeam || q.ai <= 0) continue;
      bots++;
      const m = (q.aiState as AIState | null)?.kf;
      if (!m) continue;
      const a = q.aiState as AIState;
      if (q.id !== pid && a.attacking && m.tgt) {
        const t = rt.byId.get(m.tgt);
        if (t && !t.dead && areEnemies(state, pid, t.owner)) { target = t; joining = true; break; }
      }
      if (m.rdy >= state.tick - KF_READY) ready++;
    }
    together = joining || ready * 2 >= bots;
  }
  if (joining) siegeReady = true;
  if (lv.team && allyAt && allyFoe >= KF_RAID && army.length >= 5) {
    // An ally's keep is under a real attack and ours is not: go and help.
    killRams(army, allyRams, allyAt);
    kf.px = -1;
    gather(rams);
  } else if (siegeReady && together && (onBeat || joining) && target && (!judge || full || myWorth + 1 >= lv.judge * foeBy[target.owner] * 0.5)) {
    // Set out: the whole army and its rams, at the team's target.
    ai.attacking = true;
    ai.atkTick = state.tick;
    ai.waveSize = army.length;
    ai.waveIds = ids(army).concat(ids(rams));
    kf.tgt = target.id;
    kf.px = -1;
    if (rams.length > 0) cmd({ t: 'attack', ids: ids(rams), id: target.id });
    if (army.length > 0) {
      // Easy marches straight at the keep; the others start toward the rams so they leave together.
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
    // In the field. The team leader picks the waystone (the others follow its pick, so a team fights as one):
    // from Hard up the best one not yet the team's, outside enemy cover and not held by a stronger force;
    // Medium the nearest free one not far from home. Easy leaves waystones to its outrider.
    let goal: Entity | null = null;
    const lead = lv.team && leader >= 0 && leader !== pid ? (state.players[leader].aiState as AIState | null)?.kf : undefined;
    // From Hard up, a team whose whole army is clearly the smaller keeps to the waystones on its own side of the map.
    let teamWorth = 0;
    let foeWorth = 0;
    for (const e of friends) teamWorth += worthOf(state, e);
    for (let i = 0; i < foeBy.length; i++) foeWorth += foeBy[i];
    const timid = judge && !full && teamWorth < foeWorth * KF_FIELD;
    const usable = (s: Entity, foe: number): boolean => {
      const ours = s.owner >= 0 && rt.teams[s.owner] === myTeam;
      // A waystone of the team's that enemies are standing on is one to take back.
      if ((ours && foe === 0) || covered(s.x, s.y, 2)) return false;
      if (!judge && (dist(s.x, s.y, home.x, home.y) > KF_MEDIUM_WS || (s.owner >= 0 && !ours))) return false;
      if (timid) {
        let dOwn = dist(s.x, s.y, home.x, home.y);
        for (const b of allyKeeps) dOwn = Math.min(dOwn, dist(s.x, s.y, b.x, b.y));
        let dFoe = 1e18;
        for (const b of foeKeeps) dFoe = Math.min(dFoe, dist(s.x, s.y, b.x, b.y));
        if (dOwn + 10 > dFoe || foe > 0) return false;
      }
      return !judge || full || foe <= (myWorth + teamAround(s.x, s.y, 25)) * lv.judge;
    };
    if (!naive && lead && lead.ws) {
      const s = rt.byId.get(lead.ws);
      if (s && !s.dead && usable(s, judge ? foeAround(s.x, s.y, 12) : 0)) goal = s;
    } else if (!naive) {
      let bestS = 1e18;
      for (const s of stones) {
        const foe = judge ? foeAround(s.x, s.y, 12) : 0;
        if (!usable(s, foe)) continue;
        let sc = dist(s.x, s.y, teamX, teamY) + foe / 50;
        if (s.id === kf.ws) sc -= 8; // stay with the waystone already chosen unless another is clearly better
        if (sc < bestS) { bestS = sc; goal = s; }
      }
    }
    kf.ws = goal ? goal.id : 0;
    // From Hard up, with nothing to take: an enemy force in the open that the team outmatches (kills bring the ages).
    let prey: Entity | null = null;
    if (!goal && judge && !timid) {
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
    if (goal) {
      // Beside the waystone, on the side of the bot's home: the same place, turned round, for an army from
      // either side. (It used to be a point south-east of the stone for everybody.)
      const hx = home.x - goal.x;
      const hy = home.y - goal.y;
      const hd = Math.sqrt(hx * hx + hy * hy) || 1;
      gx = goal.x + (hx / hd) * KF_STAND;
      gy = goal.y + (hy / hd) * KF_STAND;
    } else if (prey) { gx = prey.x; gy = prey.y; } else if (naive && state.tick >= KF_EASY_FIRST && target) {
      // Easy's mistake: it walks at the nearest keep long before it has the rams to hurt it.
      gx = target.x;
      gy = target.y;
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
      // The group in the field is losing: back under the keep's arrows.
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
    // Before a siege nobody stays under enemy arrows: soldiers that chased into a keep's reach come out (not Easy).
    if (!naive) {
      const out: number[] = [];
      for (const u of army) if (covered(u.x, u.y)) out.push(u.id);
      if (out.length > 0) cmd({ t: 'move', ids: out, x: ai.rallyX, y: ai.rallyY });
    }
  }
  scoutDuty(state, p, ai, scout, stones, cmd);
}
