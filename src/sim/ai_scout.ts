// What a bot does with its outrider, the rider every player starts with. Called from think() in ai.ts at
// the end of every decision, and from thinkKeepfall() in ai_keepfall.ts.
//
// Every bot used to send it to the nearest waystone that was not its team's. In a duel that is the same
// stone for both, the one in the middle, and the outrider that got there first cut the other down as it
// walked up: a unit on a march does not fight back until it arrives. The owner of the one that lived then
// held every waystone for the rest of the match and won seven matches in ten, and which of the two got
// there first was a matter of where on the map a player sat (docs/BALANCE.md, "The outriders").
//
// So two bots' outriders are no longer sent to the same place:
//
//   - A waystone of its own. Every gap between two seats on the ring has a waystone, so every player has
//     one that is theirs to claim: the one in the gap after their seat, going round the map the same way
//     for everybody (ownStone()). The outrider rides there first, and that is where it stands when it has
//     nothing else to do.
//   - Its team's side. With its own stone held it takes a stone that is not its team's yet if the stone
//     lies on its team's side of the map (clearly nearer one of the team's starts than any enemy's), and
//     of the team's bots it is the one that answers for it.
//   - Nothing else. It never goes for the stone in the middle, which is the armies' to fight for, nor for
//     one on the enemy's side or half way between. A stone it leaves alone is one that an enemy's outrider
//     may be on its way to.
//   - It does not stay to die (from Medium up). It walks to the rally point from soldiers that outmatch it,
//     keeps away from a place they or an enemy's tower hold, and comes back when they have gone.
//
// The rule of the house holds here too: a bot acts only through the commands a player has (here a move),
// and decides from what every player can see: where the waystones are, who holds them and who stands near
// them. It needs no random numbers and no memory.

import { FOOD, GOLD, K_BUILDING, K_UNIT, WOOD } from './constants';
import type { Command } from './commands';
import { WAYSTONE_RADIUS } from './buildings';
import { BUILDINGS, UNITS } from './defs';
import { dist } from './dmath';
import { blockedAt, CELL, Entity, GameState, nearestFreeTile, Player, viewTeam } from './state';
import type { AIState } from './ai';

/** How each level leads its outrider, by Player.ai (1 Easy .. 4 Brutal). */
interface ScoutPlay {
  /** It walks off from soldiers that outmatch it and keeps away from a place they hold. Easy's stands where it was sent. */
  wary: boolean;
  /** Beyond its own waystone it claims the ones on its team's side of the map. */
  side: boolean;
}

const PLAY: (ScoutPlay | null)[] = [
  null,
  { wary: false, side: false },
  { wary: true, side: true },
  { wary: true, side: true },
  { wary: true, side: true },
];

/** The outrider stands this far from the middle of a waystone, on the side of its own start (a waystone is taken from within WAYSTONE_RADIUS). */
const STAND = 2.2;
/** An outrider at rest this close to the middle of its waystone is at its post, wherever round it that is ... */
const POST = WAYSTONE_RADIUS - 0.6;
/** ... and one at rest this close to the rally point is there. */
const THERE = 2.5;
/** An order that leads this close to where it is to go is the same order, and is not given again. */
const SAME = 0.75;
/** Enemy soldiers this close to the outrider are weighed against it and its team's soldiers there ... */
const DANGER = 7;
/** ... and so are those this close to a place it would go to: further, or it would turn back the moment they were out of its sight. */
const FREE = 12;
/** They outmatch it when they are worth this many times what its team has there, the outrider included: two soldiers, not one. */
const OUTMATCH = 1.5;
/** An enemy building that shoots counts as this much army (enough to outmatch any outrider) at a place it reaches ... */
const FORT = 250;
/** ... and it is taken to reach this much further than it shoots. */
const FORT_REACH = 2;
/** How far round a place buildings are looked for: no building of the game shoots further than this less FORT_REACH. */
const FORT_LOOK = 12;
/** A waystone is on a team's side when it is this much nearer one of the team's starts than any enemy's. */
const SIDE = 4;

const worthOf = (state: GameState, u: Entity): number => {
  const c = state.rt.stats[u.owner].types[u.type].cost;
  return c[FOOD] + c[WOOD] + c[GOLD];
};

/**
 * The bearing of (x, y) from the origin as a number from 0 to 4 that rises all the way round, the same way
 * as the angle does. (The simulation has no arc tangent: this is the ratio of the sides, which is enough to
 * put bearings in order.)
 */
function bearing(x: number, y: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  if (ax + ay === 0) return 0;
  const t = ay / (ax + ay);
  if (x >= 0) return y >= 0 ? t : 4 - t;
  return y >= 0 ? 2 - t : 2 + t;
}

/** The waystones of the match, in the order of their ids. */
export function waystones(state: GameState): Entity[] {
  const out: Entity[] = [];
  for (const e of state.ents) if (e.type === 'waystone' && !e.dead) out.push(e);
  return out;
}

/** The waystone in the middle of the map: the one nearest to it. Null on a map without waystones. */
export function middleStone(state: GameState, stones: Entity[]): Entity | null {
  const cx = state.map.w / 2;
  const cy = state.map.h / 2;
  let best: Entity | null = null;
  let bestD = 1e18;
  for (const e of stones) {
    const d = dist(e.x, e.y, cx, cy);
    if (d < bestD || (d === bestD && best !== null && e.id < best.id)) { bestD = d; best = e; }
  }
  return best;
}

/**
 * The waystone that is a player's own to claim: of those round the ring (all but the middle one), the
 * first after the player's start, going round the middle of the map the way the bearing rises. The map
 * generator puts one in every gap between two seats, so no two players have the same one, whatever the
 * seats and the teams. Null on a map that has none.
 */
export function ownStone(state: GameState, pid: number, stones: Entity[] = waystones(state)): Entity | null {
  const s = state.map.starts[pid];
  if (!s) return null;
  const cx = state.map.w / 2;
  const cy = state.map.h / 2;
  const mid = middleStone(state, stones);
  const from = bearing(s.x - cx, s.y - cy);
  let best: Entity | null = null;
  let bestD = 1e18;
  for (const e of stones) {
    if (e === mid) continue;
    let d = bearing(e.x - cx, e.y - cy) - from;
    if (d < 0) d += 4;
    if (d < bestD || (d === bestD && best !== null && e.id < best.id)) { bestD = d; best = e; }
  }
  return best;
}

/**
 * Is the waystone on the side of `team`: nearer one of its players' starts than any enemy's, by SIDE tiles
 * at least? (Players that are out do not count on either side.) It cannot be so for two teams at once,
 * and it is not so for the stone half way between a player and an enemy, which is one of the two's own.
 */
export function onSideOf(state: GameState, team: number, e: Entity): boolean {
  const starts = state.map.starts;
  let ours = 1e18;
  let theirs = 1e18;
  for (const q of state.players) {
    if (q.defeated) continue;
    const d = dist(starts[q.id].x, starts[q.id].y, e.x, e.y);
    if (state.rt.teams[q.id] === team) { if (d < ours) ours = d; } else if (d < theirs) theirs = d;
  }
  return ours + SIDE <= theirs;
}

/**
 * The outrider's part of a bot's decision. `scout` is the bot's outrider (null once it has fallen: then
 * there is nothing to do), `stones` the waystones of the match, and the rally point of the bot
 * (ai.rallyX, ai.rallyY) is where it waits when it has nowhere to be.
 */
export function scoutDuty(
  state: GameState, p: Player, ai: AIState, scout: Entity | null, stones: Entity[], cmd: (c: Command) => void,
): void {
  const play = PLAY[p.ai];
  if (!scout || !play) return;
  const rt = state.rt;
  const pid = p.id;
  const myTeam = rt.teams[pid];
  const mine = worthOf(state, scout);

  /** Soldiers of the enemy within `r` of the place, by army value (with the enemy's buildings that shoot that far) ... */
  let foe = 0;
  /** ... and the team's own there, the outrider among them. */
  let friends = 0;
  const weigh = (x: number, y: number, r: number): void => {
    foe = 0;
    friends = mine;
    const cx0 = Math.max(0, Math.floor((x - FORT_LOOK) / CELL));
    const cy0 = Math.max(0, Math.floor((y - FORT_LOOK) / CELL));
    const cx1 = Math.min(rt.cw - 1, Math.floor((x + FORT_LOOK) / CELL));
    const cy1 = Math.min(rt.ch - 1, Math.floor((y + FORT_LOOK) / CELL));
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const cell = rt.cells[cy * rt.cw + cx];
        for (let i = 0; i < cell.length; i++) {
          const u = cell[i];
          if (u.dead || u.owner < 0 || u === scout) continue;
          const ours = rt.teams[u.owner] === myTeam;
          const d = dist(u.x, u.y, x, y);
          if (u.k === K_UNIT) {
            // Soldiers: no villagers, and no rams, which can do nothing to a rider.
            const def = UNITS[u.type];
            if (d > r || def.canGather || def.atk <= 0 || def.onlyBuildings) continue;
            if (ours) friends += worthOf(state, u);
            else foe += worthOf(state, u);
          } else if (u.k === K_BUILDING && u.built && !ours) {
            const b = BUILDINGS[u.type];
            if ((b.atk ?? 0) > 0 && d <= (b.range ?? 0) + FORT_REACH) foe += FORT;
          }
        }
      }
    }
  };
  /** Send the outrider to a place, unless that is where it is going already. */
  const go = (x: number, y: number, am: boolean): void => {
    const o = scout.order;
    if (o && o.t === 'move' && (o.am === true) === am && Math.abs(o.x - x) <= SAME && Math.abs(o.y - y) <= SAME) return;
    cmd({ t: 'move', ids: [scout.id], x, y, am });
  };
  /** To the rally point, where the bot's soldiers gather. */
  const home = (): void => {
    if (ai.rallyX < 0) return;
    if (!scout.order && scout.queue.length === 0 && dist(scout.x, scout.y, ai.rallyX, ai.rallyY) <= THERE) return;
    go(ai.rallyX, ai.rallyY, false);
  };

  // ---- Where it is, the enemy is too much for it: away.
  if (play.wary) {
    weigh(scout.x, scout.y, DANGER);
    if (foe > friends * OUTMATCH) {
      home();
      return;
    }
  }
  // A fight it has picked, or been drawn into, with something that does not outmatch it, it fights out.
  if (scout.order && scout.order.t === 'attack') return;

  // ---- Where it belongs: at its own waystone, or at one on its team's side that is not the team's yet.
  const ours = (e: Entity): boolean => e.owner >= 0 && rt.teams[e.owner] === myTeam;
  const own = ownStone(state, pid, stones);
  let goal: Entity | null = own;
  if (play.side && (!own || ours(own))) {
    const mid = middleStone(state, stones);
    let bestD = 1e18;
    for (const e of stones) {
      if (e === own || e === mid || ours(e) || !onSideOf(state, myTeam, e) || !answers(state, p, e) || attended(state, scout, e)) continue;
      const d = dist(e.x, e.y, scout.x, scout.y);
      if (d < bestD) { bestD = d; goal = e; }
    }
  }
  if (!goal) {
    home();
    return;
  }
  // It stands beside the stone, on the side of its own start (or on the nearest free ground to that).
  const s = state.map.starts[pid];
  const dx = s.x - goal.x;
  const dy = s.y - goal.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  let x = goal.x + (dx / d) * STAND;
  let y = goal.y + (dy / d) * STAND;
  const tv = viewTeam(state, pid);
  if (blockedAt(state, x, y, tv)) {
    const t = nearestFreeTile(state, Math.floor(x), Math.floor(y), 3, 0, tv);
    if (t >= 0) {
      x = (t % state.map.w) + 0.5;
      y = Math.floor(t / state.map.w) + 0.5;
    }
  }
  let am = false;
  if (play.wary) {
    weigh(x, y, FREE);
    if (foe > friends * OUTMATCH) {
      home();
      return;
    }
    // Somebody it is a match for stands there: it comes ready to fight, not to be struck first.
    am = foe > 0;
  }
  if (!scout.order && scout.queue.length === 0 && dist(scout.x, scout.y, goal.x, goal.y) <= POST) return;
  go(x, y, am);
}

/**
 * Is this bot the one that answers for the waystone: of its team's bots that still have an outrider, the
 * one whose start is nearest to it (the lower seat, if two are as near)? One outrider goes, not all of them.
 */
function answers(state: GameState, p: Player, e: Entity): boolean {
  const rt = state.rt;
  const starts = state.map.starts;
  const myTeam = rt.teams[p.id];
  let best = -1;
  let bestD = 1e18;
  for (const q of state.players) {
    if (q.defeated || q.ai <= 0 || rt.teams[q.id] !== myTeam) continue;
    const id = (q.aiState as AIState | null)?.scoutId ?? 0;
    const u = id ? rt.byId.get(id) : undefined;
    if (!u || u.dead) continue;
    const d = dist(starts[q.id].x, starts[q.id].y, e.x, e.y);
    if (d < bestD) { bestD = d; best = q.id; }
  }
  return best === p.id;
}

/** Does somebody of the team, other than the outrider, stand at the waystone already? Then it is being taken, and needs nobody else. */
function attended(state: GameState, scout: Entity, e: Entity): boolean {
  const rt = state.rt;
  const myTeam = rt.teams[scout.owner];
  const r = WAYSTONE_RADIUS;
  const cx0 = Math.max(0, Math.floor((e.x - r) / CELL));
  const cy0 = Math.max(0, Math.floor((e.y - r) / CELL));
  const cx1 = Math.min(rt.cw - 1, Math.floor((e.x + r) / CELL));
  const cy1 = Math.min(rt.ch - 1, Math.floor((e.y + r) / CELL));
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const cell = rt.cells[cy * rt.cw + cx];
      for (let i = 0; i < cell.length; i++) {
        const u = cell[i];
        if (u.k !== K_UNIT || u.dead || u.owner < 0 || u === scout || rt.teams[u.owner] !== myTeam) continue;
        if (dist(u.x, u.y, e.x, e.y) <= r) return true;
      }
    }
  }
  return false;
}
