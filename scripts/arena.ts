// Arena command line: controlled fights for balancing counters.
//
//   npx tsx scripts/arena.ts matrix [age=1] [techs=none|all] [budget=1200] [micro=none|kite|focus|kite+focus] [units=a,b,..]
//       Every unit against every other at equal resource value. A cell reads from the row unit's
//       side: "+62" = the row unit won with 62% of its value alive, "-45" = it lost and the column
//       unit kept 45%. `micro` applies to ranged row units only (the column side just attack-moves).
//   npx tsx scripts/arena.ts duel <unitA> <unitB> [age=1] [techs=none|all] [budget=1200] [countA=N] [countB=N]
//       [microA=..] [microB=..] [ageA=..] [ageB=..] [techsA=..] [techsB=..] [factionA=..] [factionB=..] [rankA=N] [rankB=N]
//       [heroA=class] [heroB=class] [levelA=N] [levelB=N]
//       A unit may be a hero (oathblade, bulwark, farshot, wayseer): then the side is that one hero, at `level`.
//       With heroA or heroB a side of soldiers has a hero of that class behind it, by the rules of a match with
//       heroes (its blows, its auras), which is how to see what an aura is worth: the same fight with and without.
//   npx tsx scripts/arena.ts siege <unit> <building> [count=10] [age=2] [techs=none|all] [ownerAge=2] [ownerTechs=none|all]
//   npx tsx scripts/arena.ts beast <unit>:<count>[,<unit>:<count>..] [age=1] [techs=none|all] [faction=key] [micro=none|edge|bait] [max=300] [trace=1] [size=4] [falls=0] [level=1]
//       An army sent at the great beast (src/sim/wilds.ts) from outside its ring: does the beast fall, how
//       long does it take, and what does it cost. `micro` tries the two tricks the ring's rules are there
//       to make pointless: shooting from the edge of the ring, and an outrider that draws the beast off.
//       `size` is the largest team of the match the beast is from (it is as big as the teams: 4 is the
//       beast of a 4v4, 1 that of a duel) and `falls` how often it has been slain before (it returns tougher).
//       One of the units may be a hero (`oathblade:1`), at `level`.
//   npx tsx scripts/arena.ts camp <unit>:<count>[,<unit>:<count>..] [age=0] [techs=none|all] [faction=key] [micro=none|edge|bait] [max=240] [trace=1]
//       [hp=N] [atk=N] [armorM=N] [armorP=N] [speed=N] [reload=N] [level=1]
//       An army sent at the guarded camp beside its owner's base (src/sim/wilds.ts) from outside the ring of
//       stones: is the camp cleared, how long does it take, and what does it cost against what the hoard
//       pays. `micro` tries the same two tricks as with the beast. The six in the second row try other numbers
//       for the guards than those in UNITS. One of the units may be a hero (`oathblade:1`), at `level`: a hero
//       alone is `camp oathblade:1 level=4`.
//
// Notes: "equal value" counts food + wood + gold + stone (goldw=1.5 weights gold higher). Fights are
// deterministic; change budget or gap to see how robust a result is.
import { UNITS } from '../src/sim';
import { beastFight, campFight, fight, FightResult, Micro, score, Side, siege } from './arena-lib';

const args = process.argv.slice(2);
const mode = args[0] ?? 'matrix';
const pos: string[] = [];
const opt: Record<string, string> = {};
for (const a of args.slice(1)) {
  const eq = a.indexOf('=');
  if (eq > 0) opt[a.slice(0, eq)] = a.slice(eq + 1);
  else pos.push(a);
}
const num = (k: string, d: number) => (opt[k] !== undefined ? Number(opt[k]) : d);
const techsOf = (v: string | undefined): Side['techs'] => (v === undefined || v === 'none' ? 'none' : v === 'all' ? 'all' : v.split(','));
const budget = num('budget', 1200);
const goldWeight = num('goldw', 1);
const gap = num('gap', 12);
const describe = (r: FightResult) =>
  `${r.count[0]} vs ${r.count[1]} -> left ${r.left[0]} / ${r.left[1]}, value ${(r.valueLeft[0] * 100).toFixed(0)}% / ${(r.valueLeft[1] * 100).toFixed(0)}%, ${r.seconds.toFixed(0)}s${r.timedOut ? ' (timed out)' : ''}, winner ${r.winner === 0 ? 'A' : r.winner === 1 ? 'B' : 'none'}`;

if (mode === 'duel') {
  const [ua, ub] = pos;
  const a: Side = {
    unit: ua, age: num('ageA', num('age', 1)), techs: techsOf(opt.techsA ?? opt.techs), faction: opt.factionA ?? 'none',
    micro: (opt.microA ?? 'none') as Micro, rank: num('rankA', 0), count: opt.countA ? Number(opt.countA) : undefined,
    hero: opt.heroA, level: num('levelA', num('level', 1)),
  };
  const b: Side = {
    unit: ub, age: num('ageB', num('age', 1)), techs: techsOf(opt.techsB ?? opt.techs), faction: opt.factionB ?? 'none',
    micro: (opt.microB ?? 'none') as Micro, rank: num('rankB', 0), count: opt.countB ? Number(opt.countB) : undefined,
    hero: opt.heroB, level: num('levelB', num('level', 1)),
  };
  console.log(`${ua} vs ${ub}: ${describe(fight(a, b, { budget, goldWeight, gap, maxSeconds: num('max', 150), trace: opt.trace === '1' }))}`);
} else if (mode === 'beast') {
  const units: Record<string, number> = {};
  for (const part of (pos[0] ?? 'militia:20').split(',')) {
    const [u, n] = part.split(':');
    units[u] = Number(n ?? 1);
  }
  const r = beastFight(
    { units, age: num('age', 1), techs: techsOf(opt.techs), faction: opt.faction ?? 'none', level: num('level', 1) },
    { maxSeconds: num('max', 300), micro: (opt.micro ?? 'none') as 'none' | 'edge' | 'bait', trace: opt.trace === '1', size: num('size', 4), falls: num('falls', 0) },
  );
  const list = (o: Record<string, number>) => Object.keys(o).map((k) => `${o[k]} ${k}`).join(', ') || 'nobody';
  console.log(
    `${list(r.sent)} (worth ${r.value}) vs the beast: ${r.slain ? 'slain' : `not slain, ${(r.beastLeft * 100).toFixed(0)}% of its health left`} after ${r.seconds.toFixed(0)}s; `
    + `lost ${list(r.lost)} (worth ${r.valueLost}, ${((r.valueLost / Math.max(1, r.value)) * 100).toFixed(0)}% of the army)`,
  );
} else if (mode === 'camp') {
  const units: Record<string, number> = {};
  for (const part of (pos[0] ?? 'militia:10').split(',')) {
    const [u, n] = part.split(':');
    units[u] = Number(n ?? 1);
  }
  const guard: Record<string, number> = {};
  for (const k of ['hp', 'atk', 'armorM', 'armorP', 'speed', 'reload']) if (opt[k] !== undefined) guard[k] = Number(opt[k]);
  const r = campFight(
    { units, age: num('age', 0), techs: techsOf(opt.techs), faction: opt.faction ?? 'none', level: num('level', 1) },
    { maxSeconds: num('max', 240), micro: (opt.micro ?? 'none') as 'none' | 'edge' | 'bait', trace: opt.trace === '1', guard },
  );
  const list = (o: Record<string, number>) => Object.keys(o).map((k) => `${o[k]} ${k}`).join(', ') || 'nobody';
  console.log(
    `${list(r.sent)} (worth ${r.value}) vs a camp: ${r.cleared ? 'cleared' : `not cleared, ${r.guardsLeft} guards left with ${(r.healthLeft * 100).toFixed(0)}% of the camp's health`} after ${r.seconds.toFixed(0)}s; `
    + `lost ${list(r.lost)} (worth ${r.valueLost}), paid ${r.paid}`,
  );
} else if (mode === 'siege') {
  const [unit, building] = pos;
  const r = siege(
    { unit, count: num('count', 10), age: num('age', 2), techs: techsOf(opt.techs) },
    building,
    { age: num('ownerAge', num('age', 2)), techs: techsOf(opt.ownerTechs) },
    { maxSeconds: num('max', 240) },
  );
  console.log(`${num('count', 10)} ${unit} vs ${building}: ${r.destroyed ? 'destroyed' : `standing with ${r.buildingHp} hp`} after ${r.seconds.toFixed(0)}s, attackers lost ${r.attackersLost}`);
} else {
  const age = num('age', 1);
  const techs = techsOf(opt.techs);
  const micro = (opt.micro ?? 'none') as Micro;
  const units = opt.units ? opt.units.split(',') : Object.keys(UNITS).filter((k) => UNITS[k].age <= age && !UNITS[k].onlyBuildings && !UNITS[k].wild && !UNITS[k].hero && k !== 'villager');
  console.log(`matrix: age ${age}, techs ${opt.techs ?? 'none'}, budget ${budget}, gold weight ${goldWeight}, ranged row micro ${micro}`);
  const pad = (s: string, n: number) => (s.length >= n ? s : ' '.repeat(n - s.length) + s);
  console.log(pad('', 11) + units.map((u) => pad(u.slice(0, 9), 10)).join(''));
  const cache: Record<string, number> = {};
  const one = (a: string, b: string): number => {
    const k = `${a}>${b}`;
    if (cache[k] === undefined) {
      cache[k] = score(fight(
        { unit: a, age, techs, micro: UNITS[a].range > 0 ? micro : 'none' },
        { unit: b, age, techs, micro: opt.both === '1' && UNITS[b].range > 0 ? micro : 'none' },
        { budget, goldWeight, gap },
      ));
    }
    return cache[k];
  };
  for (const a of units) {
    let line = pad(a, 11);
    let wins = 0;
    for (const b of units) {
      if (a === b) { line += pad('.', 10); continue; }
      // Fights are not perfectly symmetric (the side spawned first acts first), so without micro
      // each cell is the mean of the fight and its mirror image.
      const sc = micro === 'none' ? (one(a, b) - one(b, a)) / 2 : one(a, b);
      if (sc > 0) wins++;
      line += pad(`${sc > 0 ? '+' : ''}${(sc * 100).toFixed(0)}`, 10);
    }
    console.log(`${line}   wins ${wins}/${units.length - 1}`);
  }
}
