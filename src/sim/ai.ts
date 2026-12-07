// Computer players. Bots run INSIDE the deterministic simulation: every
// client and the server compute the same bot decisions, so bots cost no
// bandwidth and work identically in single-player and multiplayer.
//
// A bot never touches game state directly. It reads the world and issues
// the same Commands a human would, through applyCommand().

import { FOOD, GOLD, K_BUILDING, K_UNIT, RT_TO_RES, STONE, WOOD } from './constants';
import { applyCommand } from './commands';
import { findTarget } from './combat';
import { BUILDINGS, techCost, TECHS, UNITS } from './defs';
import { dist, randInt } from './dmath';
import {
  areEnemies, blockedAt, canAfford, canPlace, ensureRegions, Entity, GameState, nearestFreeTile, Player,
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
  /** With more than this banked (food + wood + gold), the army is no longer held to the size of the next wave. 0 = never. */
  floatCap: number;
  /**
   * Judging a fight before taking it: the bot sets out only with at least
   * this many times the value of the target's army (or once its own army is
   * full, or after PATIENCE_TICKS without an attack, so games still end),
   * keeps its army together, and pulls a wave back from a fight it is losing.
   * 0 = attack at the planned size whatever the enemy has.
   */
  judge: number;
  /** Call the army home when the enemy near the base is worth this many times the defenders there (0 = never). */
  recall: number;
}

// No level gets free resources or any other rule a player does not have: a
// higher level decides more often, grows a bigger economy and spends what it
// banks; Hard and Brutal weigh up the enemy army before they attack, and
// Brutal also pulls its archers back between volleys and comes home to defend.

export const LEVELS: (Level | null)[] = [
  null,
  { think: 40, vils: 20, ageVils: [18, 20, 99], maxAge: 2, barracksAt: 14, armyFirst: 6, armyGrow: 2, armyMax: 22, firstAttack: 600, upgrades: false, prod: 1, counters: false, halls: [1, 1, 1, 1], micro: 0, floatCap: 0, judge: 0, recall: 0 },
  { think: 20, vils: 42, ageVils: [17, 28, 40], maxAge: 3, barracksAt: 12, armyFirst: 10, armyGrow: 5, armyMax: 50, firstAttack: 450, upgrades: true, prod: 2, counters: false, halls: [1, 1, 1, 1], micro: 0, floatCap: 0, judge: 0, recall: 0 },
  { think: 10, vils: 68, ageVils: [16, 27, 42], maxAge: 3, barracksAt: 10, armyFirst: 12, armyGrow: 8, armyMax: 90, firstAttack: 360, upgrades: true, prod: 4, counters: true, halls: [1, 1, 2, 2], micro: 0, floatCap: 1800, judge: 1, recall: 0 },
  { think: 10, vils: 90, ageVils: [16, 27, 44], maxAge: 3, barracksAt: 10, armyFirst: 14, armyGrow: 10, armyMax: 120, firstAttack: 300, upgrades: true, prod: 6, counters: true, halls: [1, 2, 3, 3], micro: 4, floatCap: 700, judge: 1.25, recall: 1.5 },
];

interface AIState {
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
}

/** An attack that has dragged on this long (ticks) commits more: the army target grows as after a lost wave. */
const ESCALATE_TICKS = 2400;
/** A bot that judges its fights still attacks after this long without one, so no game stalls. */
const PATIENCE_TICKS = 12000;

/**
 * Army style of a new bot: 0 archers, 1 cavalry, 2 infantry. Most bots play
 * the style their faction's bonuses favour; the rest, and the factions
 * without a military bonus, pick at random.
 */
function pickStyle(state: GameState, faction: string): number {
  const fav = faction === 'thornwood' ? 0 : faction === 'stormriders' ? 1 : faction === 'valemark' ? 2 : -1;
  const any = randInt(state, 3);
  return fav >= 0 && randInt(state, 4) > 0 ? fav : any;
}
/** A foundation found abandoned this many checks in a row is given up (deleted; the unbuilt share is refunded). */
const ORPHAN_LIMIT = 4;
/** How long (ticks) a failed search for a resource is trusted before looking again. */
const NO_RES_TICKS = 300;
/** Bots with allies only set out on this beat (ticks), so a team's waves leave together instead of trickling in. */
const TEAM_BEAT = 1800;

/** Composition weights by style and age: unit -> weight. */
const COMPOSITION: Record<string, number>[][] = [
  // archers
  [{ militia: 1 }, { archer: 3, spearman: 1, skirmisher: 1 }, { archer: 4, knight: 1.5, spearman: 1, catapult: 0.6 }, { archer: 4, knight: 2, spearman: 1, catapult: 0.8 }],
  // cavalry
  [{ militia: 1 }, { scout: 3, spearman: 1, archer: 1 }, { knight: 4, scout: 1, archer: 1.5, catapult: 0.4 }, { knight: 5, archer: 2, catapult: 0.6 }],
  // infantry
  [{ militia: 1 }, { militia: 2.5, spearman: 1, skirmisher: 1.5 }, { militia: 4, archer: 1.5, knight: 1, catapult: 0.6 }, { militia: 5, archer: 2, knight: 1, catapult: 0.8 }],
];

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
        next: 20 + p.id * 3, n: 0, style: pickStyle(state, p.faction), wave: 0, waveSize: 0, attacking: false, atkTick: 0,
        waveIds: [], scoutId: 0, kite: [], rallyX: -1, rallyY: -1, orph: {}, noRes: [0, 0, 0, 0],
      };
      p.aiState = s;
    }
    const ai = p.aiState as AIState;
    if (lv.micro > 0 && (state.tick + p.id) % lv.micro === 0) {
      try {
        ai.kite = kiteRanged(state, p.id, ai.kite);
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
      think(state, p, ai, lv);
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
 * updated list is returned. Exported for the balance arena (scripts/).
 */
export function kiteRanged(state: GameState, pid: number, kite: number[]): number[] {
  const rt = state.rt;
  const { w, h } = state.map;
  const types = rt.stats[pid].types;
  const out: number[] = [];
  // Units that were stepping away: back into the fight once the shot is ready.
  for (const id of kite) {
    const u = rt.byId.get(id);
    if (!u || u.dead || u.owner !== pid) continue;
    const o = u.order;
    if (!o || o.t !== 'move' || o.am) continue; // arrived, or has other orders by now
    if (u.cd > 5) { out.push(id); continue; }
    const t = findTarget(state, u, types[u.type].los + 2, true);
    if (t) applyCommand(state, pid, { t: 'move', ids: [id], x: t.x, y: t.y, am: true });
    else applyCommand(state, pid, { t: 'stop', ids: [id] });
  }
  for (const u of state.ents) {
    if (u.owner !== pid || u.k !== K_UNIT || u.dead || u.wind > 0 || u.cd <= 5) continue;
    const def = UNITS[u.type];
    if (def.range <= 0 || def.splash > 0 || def.canGather) continue;
    const o = u.order;
    if (o && o.t !== 'attack') continue; // marching, or already stepping away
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
  const enemyCls = { cavalry: 0, archer: 0, infantry: 0, total: 0 };
  let scout: Entity | null = null;
  const myTeam = rt.teams[pid];
  const allyHalls: Entity[] = [];
  for (const e of state.ents) {
    if (e.dead) continue;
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
          else army.push(e);
          myCount[e.type] = (myCount[e.type] ?? 0) + 1;
        }
      } else if (e.type !== 'waystone') {
        (bl[e.type] ??= []).push(e);
        if (!e.built) unbuilt++;
      }
    } else if (e.k === K_UNIT && areEnemies(state, pid, e.owner)) {
      const cls = UNITS[e.type].classes;
      if (cls.indexOf('villager') >= 0) continue;
      enemyCls.total++;
      if (cls.indexOf('cavalry') >= 0) enemyCls.cavalry++;
      else if (cls.indexOf('archer') >= 0) enemyCls.archer++;
      else if (cls.indexOf('infantry') >= 0) enemyCls.infantry++;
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
  /** Can afford `cost` while keeping the age-up money aside? */
  const spare = (cost: number[]) => canAfford(p, saving ? sum4(cost, ageCost) : cost);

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
  if (p.popCap < state.config.popCap && p.pop + 3 + p.age * 2 >= cap + housesPending * 5 && housesPending < 1 + (p.age >= 2 ? 1 : 0)) {
    tryBuild('house', homeX, homeY, 6, 20, 1);
  }

  // ---- Idle villagers -> work.
  const totalG = gath[0] + gath[1] + gath[2] + gath[3] + idleVils.length;
  const want = p.age === 0 ? [0.58, 0.42, 0, 0] : p.age === 1 ? [0.46, 0.3, 0.2, 0.04] : [0.4, 0.26, 0.28, 0.06];
  if (p.age === 0 && has('barracks') > 0) { want[2] = 0.08; want[0] = 0.52; want[1] = 0.4; }
  // Lean toward whatever the stockpile is short of.
  for (let r = 0; r < 4; r++) {
    const k = 1.45 - p.res[r] / 450;
    want[r] *= k < 0.35 ? 0.35 : k;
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
      if (canAfford(p, costOf('farm'))) {
        // Farms hug a granary or the hall.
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
    if (want[lo] * totalG - gath[lo] > 1.5 && gath[hi] - want[hi] * totalG > 1.5) {
      for (const v of vils) {
        const o = v.order;
        const r = o && o.t === 'gather' ? o.res : o && o.t === 'farm' ? FOOD : -1;
        if (r === hi && v.carry === 0) {
          if (assign(v, lo)) break;
        }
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
  const style = ai.style;
  if (hall && unbuilt < (p.ai >= 3 ? 3 : 2)) {
    const ring = (type: string) => tryBuild(type, homeX, homeY, 7, 24, 1);
    if (has('barracks') === 0 && vils.length >= lv.barracksAt && spare(costOf('barracks'))) ring('barracks');
    else if (p.age >= 1) {
      const first = style === 1 ? 'stable' : style === 0 ? 'range' : 'barracks';
      const second = style === 1 ? 'range' : style === 0 ? 'stable' : 'range';
      if (has(first) === 0 && spare(costOf(first))) ring(first);
      else if (has('hall') < lv.halls[Math.min(3, p.age)] && vils.length >= 22 && spare(costOf('hall'))) tryBuild('hall', homeX, homeY, 9, 28, 1);
      else if (lv.upgrades && has('forge') === 0 && spare(costOf('forge')) && army.length >= 4) ring('forge');
      else if (has(second) === 0 && spare(costOf(second)) && army.length >= 6) ring(second);
      else if (p.age >= 2 && has('siegeyard') === 0 && spare(costOf('siegeyard')) && army.length >= 8) ring('siegeyard');
      else if (has(first) < lv.prod && p.res[WOOD] > 450 && spare(costOf(first)) && has(first) < 1 + Math.floor(vils.length / 18)) ring(first);
      else if (p.ai >= 2 && has('tower') < p.age && p.res[STONE] >= 150 && spare(costOf('tower'))) tryBuild('tower', homeX, homeY, 5, 12, 1);
    }
  }

  // ---- Research.
  if (lv.upgrades && ai.n % 3 === 0) {
    const tryTech = (key: string): boolean => {
      const t = TECHS[key];
      if (!t || p.techs[key] || p.researching[key] || t.age > p.age) return false;
      if (t.requires) for (const r of t.requires) if (!p.techs[r]) return false;
      if (!spare(techCost(t, stats.mods))) return false;
      for (const bk in bl) {
        const list = BUILDINGS[bk].techs;
        if (!list || list.indexOf(key) < 0) continue;
        for (const b of bl[bk]) {
          if (b.built && b.q.length === 0) {
            cmd({ t: 'research', id: b.id, tech: key });
            return true;
          }
        }
      }
      return false;
    };
    let done = false;
    for (const k of ECO_TECHS) if (!done && tryTech(k)) done = true;
    if (!done && army.length >= 5) {
      for (const k of MIL_TECHS) if (!done && tryTech(k)) done = true;
      for (const u in LINE_TECHS) {
        if ((myCount[u] ?? 0) < 4) continue;
        for (const k of LINE_TECHS[u]) if (!done && tryTech(k)) done = true;
      }
    }
  }

  // ---- Military production.
  let armyCap = Math.min(lv.armyMax, lv.armyFirst + ai.wave * lv.armyGrow + 6);
  // Sitting on a pile of resources is worse than a bigger army than planned.
  if (lv.floatCap > 0 && p.res[FOOD] + p.res[WOOD] + p.res[GOLD] > lv.floatCap + (saving ? ageCost[0] + ageCost[1] + ageCost[2] : 0)) armyCap = lv.armyMax;
  if (army.length < armyCap && p.pop < cap) {
    const comp = { ...COMPOSITION[style][Math.min(3, p.age)] };
    if (lv.counters && enemyCls.total >= 6) {
      if (enemyCls.cavalry / enemyCls.total > 0.35) comp.spearman = (comp.spearman ?? 0) + 3;
      if (enemyCls.archer / enemyCls.total > 0.35) comp.skirmisher = (comp.skirmisher ?? 0) + 3;
      if (enemyCls.infantry / enemyCls.total > 0.5) comp.archer = (comp.archer ?? 0) + 2;
    }
    if (p.age >= 2 && army.length >= 8 && (myCount.ram ?? 0) < Math.min(4, 2 + ai.wave)) comp.ram = 1.2;
    // No gold and none coming in (the mines are spent): fall back on the units that cost none.
    if (p.res[GOLD] < 45 && gath[GOLD] === 0) {
      comp.spearman = (comp.spearman ?? 0) + 2;
      comp.skirmisher = (comp.skirmisher ?? 0) + 2;
      comp.scout = (comp.scout ?? 0) + 1.5;
    }
    // Train the unit type furthest below its target share.
    let total = 0;
    let wsum = 0;
    for (const u in comp) { total += myCount[u] ?? 0; wsum += comp[u]; }
    const cands = Object.keys(comp).filter((u) => UNITS[u].age <= p.age);
    cands.sort((a, b) => (comp[b] / wsum - (myCount[b] ?? 0) / (total + 1)) - (comp[a] / wsum - (myCount[a] ?? 0) / (total + 1)) || (a < b ? -1 : 1));
    let trained = 0;
    for (const u of cands) {
      if (trained >= (p.ai >= 3 ? 2 : 1)) break;
      if (!spare(costOf(u))) continue;
      const ids: number[] = [];
      for (const bk in bl) {
        const tr = BUILDINGS[bk].trains;
        if (!tr || tr.indexOf(u) < 0) continue;
        for (const b of bl[bk]) if (b.built && b.q.length < 2) ids.push(b.id);
      }
      if (ids.length === 0) continue;
      cmd({ t: 'train', ids, unit: u });
      trained++;
    }
  }

  // ---- Army control.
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
  let threatD = 18;
  let allyThreat: Entity | null = null;
  let allyThreatD = 64;
  let nearestEnemyB: Entity | null = null;
  let nearestEnemyBD = 1e18;
  let otherEnemyB: Entity | null = null;
  let otherEnemyBD = 1e18;
  // In a team game the allies all go for the same enemy: the one whose start
  // is nearest to the middle of the team's own starts. Every ally works this
  // out the same way, so their waves meet at one base instead of four.
  let teamSize = 0;
  let focus = -1;
  {
    const starts = state.map.starts;
    let sx = 0;
    let sy = 0;
    for (const q of state.players) {
      if (q.defeated || rt.teams[q.id] !== myTeam) continue;
      teamSize++;
      sx += starts[q.id].x;
      sy += starts[q.id].y;
    }
    if (teamSize > 1) {
      let bestD = 1e18;
      for (const q of state.players) {
        if (q.defeated || rt.teams[q.id] === myTeam) continue;
        const d = dist(starts[q.id].x, starts[q.id].y, sx / teamSize, sy / teamSize);
        if (d < bestD) { bestD = d; focus = q.id; }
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
  const worth = (u: Entity): number => {
    const c = rt.stats[u.owner].types[u.type].cost;
    return c[FOOD] + c[WOOD] + c[GOLD];
  };
  const foeBy: number[] = []; // army value of every enemy player
  for (let i = 0; i < state.players.length; i++) foeBy.push(0);
  let foeNear = 0; // enemy army value around the wave ...
  let friendNear = 0; // ... and the team's own there
  let foeHome = 0; // enemy army value around the base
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
      if (judge && e.owner >= 0) {
        const v = worth(e);
        foeBy[e.owner] += v;
        if (d < 20) foeHome += v;
        if (dist(e.x, e.y, ax, ay) < 13) foeNear += v;
      }
      if (d < allyThreatD) {
        for (const ah of allyHalls) {
          if (dist(e.x, e.y, ah.x, ah.y) < 14) { allyThreatD = d; allyThreat = e; break; }
        }
      }
    } else if (!BUILDINGS[e.type].invulnerable) {
      const d = dist(e.x, e.y, ax, ay);
      if (focus >= 0 && e.owner !== focus) {
        if (d < otherEnemyBD) { otherEnemyBD = d; otherEnemyB = e; }
      } else if (d < nearestEnemyBD) { nearestEnemyBD = d; nearestEnemyB = e; }
    }
  }
  if (!nearestEnemyB) nearestEnemyB = otherEnemyB;
  // With allies, set out on the team's beat (a little under strength is fine: the allies are coming too).
  const onBeat = teamSize <= 1 || state.tick % TEAM_BEAT < lv.think;
  const free = (u: Entity) => !u.order || (u.order.t === 'move' && !u.order.am);
  const idle = (u: Entity) => !u.order && u.queue.length === 0;
  const ids = (list: Entity[]) => list.map((u) => u.id);
  const launchSize = () => {
    const n = Math.min(lv.armyMax - 4, lv.armyFirst + ai.wave * lv.armyGrow);
    return teamSize > 1 ? Math.ceil(n * 0.75) : n;
  };
  let armyWorth = 0;
  let homeWorth = 0;
  if (judge) {
    for (const u of army) {
      const v = worth(u);
      armyWorth += v;
      if (dist(u.x, u.y, homeX, homeY) < 30) homeWorth += v;
    }
  }
  /** The army cannot grow any further: go, whatever the enemy has. */
  const full = army.length >= lv.armyMax - 2 || p.pop >= state.config.popCap - 2;
  /** Is the army a match for the one it would meet at `target`, and standing together? */
  const strong = (target: Entity): boolean => {
    if (!judge || full || state.tick - ai.atkTick > PATIENCE_TICKS) return true;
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
  if (threat) {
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
      if (reserve.length >= Math.max(4, Math.ceil(ai.waveSize * 0.25))) {
        for (const u of reserve) ai.waveIds.push(u.id);
        cmd({ t: 'move', ids: ids(reserve), x: nearestEnemyB.x, y: nearestEnemyB.y, am: true });
      } else {
        gather(reserve);
      }
      const on: number[] = [];
      for (const u of wave) if (idle(u)) on.push(u.id);
      if (on.length > 0) cmd({ t: 'move', ids: on, x: nearestEnemyB.x, y: nearestEnemyB.y, am: true });
    }
  } else if (onBeat && army.length >= launchSize() && state.tick >= lv.firstAttack * 20 && nearestEnemyB && strong(nearestEnemyB)) {
    launch(nearestEnemyB);
  } else if (allyThreat && army.length >= 5) {
    // An ally's base is under attack and ours is not: go and help.
    const help: number[] = [];
    for (const u of army) if (free(u) && !UNITS[u.type].onlyBuildings) help.push(u.id);
    if (help.length > 0) cmd({ t: 'move', ids: help, x: allyThreat.x, y: allyThreat.y, am: true });
  } else {
    gather(army);
  }

  // ---- Scout: claim waystones, then wander.
  if (scout && !scout.order && scout.queue.length === 0 && ai.n % 2 === 0) {
    let best: Entity | null = null;
    let bestD = 1e18;
    for (const e of state.ents) {
      if (e.type !== 'waystone') continue;
      if (e.owner >= 0 && rt.teams[e.owner] === myTeam) continue;
      const d = dist(e.x, e.y, scout.x, scout.y);
      if (d < 4.5) { best = null; bestD = -1; break; } // already standing on one that is not ours yet: stay
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) cmd({ t: 'move', ids: [scout.id], x: best.x + 1.6, y: best.y + 1.6 });
    else if (bestD > 0) cmd({ t: 'move', ids: [scout.id], x: 4 + randInt(state, w - 8), y: 4 + randInt(state, h - 8) });
  }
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
