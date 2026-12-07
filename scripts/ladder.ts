// Ladder: many bot-versus-bot games, summarised. The tool for checking the bot
// levels against each other, faction win rates, pacing and game length
// (see docs/BALANCE.md).
//
//   npx tsx scripts/ladder.ts [key=value ...]
//
//   a=3 b=3            bot level of every player on side A and on side B (1 easy .. 4 brutal)
//   fa=cycle fb=mirror faction of side A: a faction key, or "cycle" (a different one every round). Faction of
//                      side B: a key, "mirror" (the same as A, the default for level tests) or "cycle" (every
//                      other faction in turn: 12 rounds cover every pairing from both sides)
//   teams=1v1          size of the two sides: 1v1, 2v2, 3v3, 4v4 or uneven such as 2v1
//   maps=steppe,gloamwood   map types to rotate through (default: every map type there is)
//   games=10           number of games
//   seed=1             seed of the first round; a round is one map, played twice with the seats swapped
//                      (once with swap=0)
//   minutes=60         give up on a game after this many game minutes
//   swap=1             side A takes the first seats in even games and the last seats in odd ones (0 = always first)
//   shard=0/2          play only the games whose number % 2 is 0: run "shard=0/2" and "shard=1/2" side by side
//   out=FILE           append one JSON line per game to FILE
//   pop=200 res=1      population cap and starting resources
//   quiet=1            print only the summary
//
// Example: is Hard clearly better than Medium?
//   npx tsx scripts/ladder.ts a=3 b=2 games=20
import { appendFileSync } from 'node:fs';
import {
  AGE_NAMES, AI_NAMES, createGame, defaultConfig, FACTION_KEYS, K_UNIT, MAP_TYPES, step,
} from '../src/sim';

const opt: Record<string, string> = {};
for (const a of process.argv.slice(2)) {
  const eq = a.indexOf('=');
  if (eq > 0) opt[a.slice(0, eq)] = a.slice(eq + 1);
}
const num = (k: string, d: number) => (opt[k] !== undefined ? Number(opt[k]) : d);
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
}

function play(g: number): GameResult {
  const round = swap ? Math.floor(g / 2) : g;
  const map = maps[round % maps.length];
  const seed = seed0 + round;
  const swapped = swap && g % 2 === 1;
  const nf = FACTION_KEYS.length;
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
      });
      sideOf.push(side);
    }
  }
  const s = createGame(cfg);
  const mk = (): SideStats => ({ ages: [null, null, null], vils10: 0, vils20: 0, peakArmy: 0, peakPop: 0, factions: [], trained: {}, float15: 0, kills: 0, lost: 0 });
  const stats: Record<string, SideStats> = { A: mk(), B: mk() };
  for (const p of s.players) stats[sideOf[p.id]].factions.push(p.faction);
  const census = () => {
    const vils: Record<string, number> = { A: 0, B: 0 };
    const army: Record<string, number> = { A: 0, B: 0 };
    for (const e of s.ents) {
      if (e.k !== K_UNIT || e.owner < 0 || e.dead) continue;
      if (e.type === 'villager') vils[sideOf[e.owner]]++;
      else army[sideOf[e.owner]]++;
    }
    return { vils, army };
  };
  const maxTicks = minutes * 1200;
  while (s.tick < maxTicks && s.winner === -1) {
    step(s, []);
    for (const ev of s.events) {
      if (ev.t === 'age') {
        const st = stats[sideOf[ev.owner]];
        if (st.ages[ev.age - 1] === null) st.ages[ev.age - 1] = s.tick / 1200;
      } else if (ev.t === 'trained' && ev.type !== 'villager') {
        const tr = stats[sideOf[ev.owner]].trained;
        tr[ev.type] = (tr[ev.type] ?? 0) + 1;
      }
    }
    if (s.tick % 600 === 0) {
      const c = census();
      for (const k of ['A', 'B']) {
        const st = stats[k];
        const n = k === 'A' ? sizes[0] : sizes[1];
        if (c.army[k] / n > st.peakArmy) st.peakArmy = c.army[k] / n;
        for (const p of s.players) if (sideOf[p.id] === k && p.pop > st.peakPop) st.peakPop = p.pop;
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
  let winner: GameResult['winner'] = 'none';
  if (s.winner === -2) winner = 'draw';
  else if (s.winner >= 0) winner = order[s.winner] as 'A' | 'B';
  return {
    g, map, seed, swapped, winner, minutes: s.tick / 1200, A: stats.A, B: stats.B, errors: s.rt.errors, lastError: s.rt.lastError, idleVils,
  };
}

const fmtAges = (a: (number | null)[]) => a.map((x) => (x === null ? '-' : x.toFixed(1))).join('/');
const fmtTrained = (t: Record<string, number>) => Object.keys(t).sort((x, y) => t[y] - t[x]).map((k) => `${k} ${t[k]}`).join(', ');
const results: GameResult[] = [];
const label = `A=${AI_NAMES[levelA]}(${fa}) vs B=${AI_NAMES[levelB]}(${fb}), ${sizes.join('v')}, maps ${maps.join(',')}`;
if (!quiet) console.log(`ladder: ${label}, ${games} games from seed ${seed0}, cap ${minutes} min`);
for (let g = 0; g < games; g++) {
  if (g % shardN !== shardI) continue;
  const r = play(g);
  results.push(r);
  if (opt.out) appendFileSync(opt.out, JSON.stringify({ label, ...r }) + '\n');
  if (!quiet) {
    console.log(
      `g${g} ${r.map} seed ${r.seed}${r.swapped ? ' (swapped)' : ''}: ${r.winner === 'none' ? 'NO WINNER' : r.winner === 'draw' ? 'draw' : r.winner + ' wins'} at ${r.minutes.toFixed(1)}m`
      + ` | ages A ${fmtAges(r.A.ages)} B ${fmtAges(r.B.ages)} | vils@10 ${r.A.vils10.toFixed(0)}/${r.B.vils10.toFixed(0)} @20 ${r.A.vils20.toFixed(0)}/${r.B.vils20.toFixed(0)}`
      + ` | ${r.A.factions.join('+')} v ${r.B.factions.join('+')} | peak army ${r.A.peakArmy.toFixed(0)}/${r.B.peakArmy.toFixed(0)} pop ${r.A.peakPop}/${r.B.peakPop} | float@15 ${r.A.float15.toFixed(0)}/${r.B.float15.toFixed(0)}`
      + ` | A trained ${fmtTrained(r.A.trained)} | B trained ${fmtTrained(r.B.trained)}${r.errors ? ` | SIM ERRORS ${r.errors}: ${r.lastError}` : ''}${r.idleVils > 3 ? ` | idle villagers at end ${r.idleVils}` : ''}`,
    );
  }
}
const n = results.length;
const wins = (w: string) => results.filter((r) => r.winner === w).length;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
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
console.log(`   villagers per player at 10 min A ${mean(results.map((r) => r.A.vils10)).toFixed(0)} B ${mean(results.map((r) => r.B.vils10)).toFixed(0)}; at 20 min A ${mean(results.filter((r) => r.minutes >= 20).map((r) => r.A.vils20)).toFixed(0)} B ${mean(results.filter((r) => r.minutes >= 20).map((r) => r.B.vils20)).toFixed(0)}`);
console.log(`   resources banked per player at 15 min: A ${mean(results.filter((r) => r.minutes >= 15).map((r) => r.A.float15)).toFixed(0)} B ${mean(results.filter((r) => r.minutes >= 15).map((r) => r.B.float15)).toFixed(0)}`);
console.log(`   highest population of any one player: A ${Math.max(0, ...results.map((r) => r.A.peakPop))} B ${Math.max(0, ...results.map((r) => r.B.peakPop))}`);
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
// Seat effect: how often the side in the first seats won.
if (swap && decided.length) console.log(`   first seats won ${decided.filter((r) => (r.winner === 'A') !== r.swapped).length} of ${decided.length} decided games`);
const errs = results.filter((r) => r.errors > 0).length;
if (errs) console.log(`   games with simulation errors: ${errs}`);
