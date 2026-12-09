// A bot's town and what comes to it: what the soldiers a bot has at home do about a rider that rides round
// the town, and about raiders that walk in.
//
//   npx tsx scripts/town.ts rider [key=value ...]
//   npx tsx scripts/town.ts raid [key=value ...]
//
// Not a match. One bot plays alone against a seat that does nothing, on a map for two, until the minute
// named with at=. Then the visitor appears and is watched:
//
//   rider   An outrider of the idle seat rides a circle round the bot's Great Hall and is given a new point
//           of the circle twice a second. Printed: how far from their rally point the bot's soldiers were,
//           how many of them were away from it at once, how far they walked, what became of the rider, and
//           whether the bot set out on an attack of its own in that time.
//   raid    Soldiers of the idle seat appear on open ground near the town and attack-move at the hall, again
//           whenever they have nothing to do. Printed: the seconds until the last of them was down, and
//           what the bot lost.
//
// Options, anywhere on the line. level, seed and radius take a list, and every combination is played:
//   level=3           the bot's level, 1 easy .. 4 brutal (level=2,3,4 plays all three)
//   seed=7            the map's seed (seed=11,23,31)
//   map=steppe        a MAP_TYPES key
//   faction=valemark  the bot's faction
//   at=12             the minute at which the visitor comes
//   secs=90           how long it is watched (raid: 120)
//   guard=0           the bot without the guard of its town (Level.guard in src/sim/ai.ts), which is the bot
//                     of before bots guarded: what a figure is set beside
//   stance=1          rider only: every soldier of the bot is held on that stance (1 defensive, 2 hold
//                     position) all through, by this script. With guard=0 that is the stance and nothing else
//   radius=14         rider only: the circle, in tiles from the hall (radius=10,14)
//   n=3 type=militia  raid only: the raiders, a UNITS key
//   turn=180          raid only: where they come from, in degrees round from the way to the middle of the
//                     map (180 is from behind the town, 90 from its side)
//   dist=16           raid only: how far from the hall they appear
//
// The figures in docs/BALANCE.md, "The guard of a bot's town", are these lines, and the same with guard=0:
//   npx tsx scripts/town.ts rider level=2,3,4 seed=11,23,31 radius=10,14
//   npx tsx scripts/town.ts raid seed=7,23 n=3 type=militia
//   npx tsx scripts/town.ts raid seed=7,23 n=4 type=archer
//   npx tsx scripts/town.ts raid seed=7,23 n=2 type=knight turn=90
//   npx tsx scripts/town.ts raid seed=7,23 n=8 type=militia
//
// A run takes a few seconds. The same line prints the same figures every time.
import {
  applyCommand, blockedAt, createGame, defaultConfig, FACTIONS, K_UNIT, MAP_TYPES, spawnUnit, step, UNITS,
} from '../src/sim';
import type { Entity, GameState } from '../src/sim';
import { LEVELS } from '../src/sim/ai';
import type { AIState } from '../src/sim/ai';

const opt: Record<string, string> = {
  level: '3', seed: '7', map: 'steppe', faction: 'valemark', at: '12', secs: '', guard: '1', stance: '0',
  radius: '14', n: '3', type: 'militia', turn: '180', dist: '16',
};
const scenario = process.argv[2] ?? '';
for (const a of process.argv.slice(3)) {
  const i = a.indexOf('=');
  if (i <= 0 || !Object.hasOwn(opt, a.slice(0, i))) throw new Error(`town.ts: "${a}" is not an option (see the top of the file)`);
  opt[a.slice(0, i)] = a.slice(i + 1);
}
if (scenario !== 'rider' && scenario !== 'raid') throw new Error('town.ts: the scenario is rider or raid, as in: npx tsx scripts/town.ts rider level=3');
if (!Object.hasOwn(MAP_TYPES, opt.map)) throw new Error(`town.ts: no map "${opt.map}"`);
if (!Object.hasOwn(FACTIONS, opt.faction)) throw new Error(`town.ts: no faction "${opt.faction}"`);
if (!Object.hasOwn(UNITS, opt.type)) throw new Error(`town.ts: no unit "${opt.type}"`);
const list = (v: string): number[] => v.split(',').filter((x) => x !== '').map(Number);
const levels = list(opt.level);
for (const l of levels) if (!LEVELS[l]) throw new Error(`town.ts: no level ${l}`);
const start = Math.round(Number(opt.at) * 60 * 20);
const ticks = Math.round(Number(opt.secs === '' ? (scenario === 'rider' ? 90 : 120) : opt.secs) * 20);
const stance = Number(opt.stance);
if (opt.guard === '0') for (const l of LEVELS) if (l) l.guard = false;
/** What a line says about the bot, after its level and seed. */
const how = `${opt.guard === '0' ? ', no guard' : ''}${stance > 0 ? `, held on stance ${stance}` : ''}`;

interface Town { s: GameState; ai: AIState; hall: Entity; soldiers: () => Entity[] }

/** The bot's town at the minute the visitor comes. */
function town(level: number, seed: number): Town {
  const cfg = defaultConfig();
  cfg.seed = seed;
  cfg.mapType = opt.map;
  cfg.players = [
    { name: 'Bot', team: 0, color: 0, faction: opt.faction, ai: level },
    { name: 'Idle', team: 1, color: 1, faction: 'thornwood', ai: 0 },
  ];
  const s = createGame(cfg);
  for (let i = 0; i < start; i++) step(s, []);
  const ai = s.players[0].aiState as AIState;
  const hall = s.ents.find((e) => e.owner === 0 && e.type === 'hall' && !e.dead);
  if (!hall) throw new Error('town.ts: the bot has no Great Hall');
  const soldiers = () => s.ents.filter((e) => e.k === K_UNIT && e.owner === 0 && !e.dead && UNITS[e.type].atk > 0 && !UNITS[e.type].canGather && e.id !== ai.scoutId);
  return { s, ai, hall, soldiers };
}

const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
const range = (v: number[], digits = 0): string => `(${Math.min(...v).toFixed(digits)} to ${Math.max(...v).toFixed(digits)} by the run)`;
let errors = 0;

if (scenario === 'rider') {
  const from: number[] = []; // by run: the soldiers' mean distance from the rally point
  const beyond: number[] = []; // the share of their time more than ten tiles from it, in a hundred
  const walk: number[] = []; // the tiles they walked, all together
  let runs = 0;
  let all = 0; // runs in which every soldier was beyond ten tiles at one moment
  let fell = 0;
  let setOut = 0;
  for (const level of levels) {
    for (const seed of list(opt.seed)) {
      for (const R of list(opt.radius)) {
        const { s, ai, hall, soldiers } = town(level, seed);
        const out = ai.attacking;
        let ang = Math.atan2(s.map.h / 2 - hall.y, s.map.w / 2 - hall.x);
        const rider = spawnUnit(s, 'scout', 1, hall.x + Math.cos(ang) * R, hall.y + Math.sin(ang) * R);
        const n0 = soldiers().length;
        let awayTicks = 0;
        let unitTicks = 0;
        let mostAway = 0;
        let dist = 0;
        let samples = 0;
        let walked = 0;
        let launched = -1;
        let fellAt = -1;
        for (let i = 0; i < ticks && !rider.dead; i++) {
          if (stance > 0 && i % 10 === 0) applyCommand(s, 0, { t: 'stance', ids: soldiers().map((u) => u.id), s: stance });
          if (i % 10 === 0) {
            ang = Math.atan2(rider.y - hall.y, rider.x - hall.x) + 0.5;
            applyCommand(s, 1, { t: 'move', ids: [rider.id], x: hall.x + Math.cos(ang) * R, y: hall.y + Math.sin(ang) * R });
          }
          step(s, []);
          if (rider.dead) fellAt = i + 1;
          if (ai.attacking && launched < 0) launched = i;
          const here = soldiers();
          let away = 0;
          let sum = 0;
          for (const u of here) {
            const d = Math.hypot(u.x - ai.rallyX, u.y - ai.rallyY);
            if (d > 10) away++;
            sum += d;
            walked += Math.hypot(u.x - u.px, u.y - u.py);
          }
          awayTicks += away;
          unitTicks += here.length;
          mostAway = Math.max(mostAway, away);
          if (here.length > 0) { dist += sum / here.length; samples++; }
        }
        errors += s.rt.errors;
        const head = `level ${level} seed ${seed} radius ${R}${how}`;
        if (out) {
          console.log(`${head}: the bot's army was out already when the rider came (not in the summary)`);
          continue;
        }
        const d = dist / Math.max(1, samples);
        const share = (100 * awayTicks) / Math.max(1, unitTicks);
        runs++;
        from.push(d);
        beyond.push(share);
        walk.push(walked);
        if (mostAway >= n0) all++;
        if (fellAt >= 0) fell++;
        if (launched >= 0) setOut++;
        console.log(`${head}: ${n0} soldiers (${soldiers().length} by the end), ${d.toFixed(1)} tiles from the rally point on average, `
          + `${share.toFixed(0)}% of the time beyond ten, ${mostAway} beyond ten at once at most, ${walked.toFixed(0)} tiles walked; `
          + `the rider ${fellAt >= 0 ? `fell after ${Math.round(fellAt / 20)} s` : `lived, with ${Math.round(rider.hp)} health`}; `
          + `the bot ${launched >= 0 ? `set out after ${Math.round(launched / 20)} s` : 'did not set out'}`
          + (s.rt.errors > 0 ? `; ${s.rt.errors} simulation errors (${s.rt.lastError})` : ''));
      }
    }
  }
  if (runs > 1) {
    console.log(`${runs} runs with the army at home${how}: ${mean(from).toFixed(1)} tiles from the rally point on average ${range(from, 1)}, `
      + `${mean(beyond).toFixed(0)}% of the time beyond ten ${range(beyond)}, every soldier beyond ten at one moment in ${all} runs, `
      + `${mean(walk).toFixed(0)} tiles walked ${range(walk)}, the rider fell in ${fell}, the bot set out in ${setOut}`);
  }
} else {
  const n = Number(opt.n);
  const R = Number(opt.dist);
  for (const level of levels) {
    for (const seed of list(opt.seed)) {
      const { s, ai, hall, soldiers } = town(level, seed);
      const ang = Math.atan2(s.map.h / 2 - hall.y, s.map.w / 2 - hall.x) + (Number(opt.turn) * Math.PI) / 180;
      // Open ground for them: the free stretch of tiles nearest to the point asked for. (A unit that is put
      // on a blocked tile does not step off it, and a raid that cannot move says nothing.)
      const cx = Math.floor(hall.x + Math.cos(ang) * R);
      const cy = Math.floor(hall.y + Math.sin(ang) * R);
      let sx = -1;
      let sy = -1;
      let best = Infinity;
      for (let y = cy - 8; y <= cy + 8; y++) {
        for (let x = cx - 8; x <= cx + 8; x++) {
          let ok = x >= 2 && y >= 2 && x + 5 < s.map.w - 2 && y + 4 < s.map.h - 2;
          for (let j = -1; j < 4 && ok; j++) for (let i = -1; i < 5 && ok; i++) if (blockedAt(s, x + i + 0.5, y + j + 0.5)) ok = false;
          const d = Math.hypot(x - cx, y - cy);
          if (ok && d < best) { best = d; sx = x + 0.5; sy = y + 0.5; }
        }
      }
      if (sx < 0) throw new Error(`town.ts: no open ground for the raiders (seed ${seed})`);
      const raiders: Entity[] = [];
      for (let i = 0; i < n; i++) raiders.push(spawnUnit(s, opt.type, 1, sx + (i % 4) * 0.8, sy + Math.floor(i / 4) * 0.8));
      const go = (ids: number[]) => applyCommand(s, 1, { t: 'move', ids, x: hall.x, y: hall.y, am: true });
      go(raiders.map((u) => u.id));
      const home = soldiers().map((u) => u.id);
      const villagers = () => s.ents.filter((e) => e.k === K_UNIT && e.owner === 0 && !e.dead && e.type === 'villager').length;
      const v0 = villagers();
      let cleared = -1;
      let picket = 0;
      for (let i = 0; i < ticks; i++) {
        if (i % 40 === 0) {
          const idle = raiders.filter((u) => !u.dead && !u.order).map((u) => u.id);
          if (idle.length > 0) go(idle);
        }
        step(s, []);
        picket = Math.max(picket, ai.picket ? ai.picket.length : 0);
        if (raiders.every((u) => u.dead)) { cleared = i + 1; break; }
      }
      errors += s.rt.errors;
      let lost = 0;
      for (const id of home) { const u = s.rt.byId.get(id); if (!u || u.dead) lost++; }
      console.log(`level ${level} seed ${seed}${how}, ${n} ${opt.type} from ${opt.turn} degrees: ${home.length} soldiers at home; `
        + `${cleared >= 0 ? `cleared after ${Math.round(cleared / 20)} s` : `not cleared in ${Math.round(ticks / 20)} s (${raiders.filter((u) => !u.dead).length} left)`}; `
        + `${lost} of those soldiers and ${v0 - villagers()} villagers fell; a picket of ${picket} at most`
        + (s.rt.errors > 0 ? `; ${s.rt.errors} simulation errors (${s.rt.lastError})` : ''));
    }
  }
}
if (errors > 0) process.exitCode = 1;
