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
//   npx tsx scripts/arena.ts armies <army> <army> [age=2] [techs=none|all] [ageA=..] [ageB=..] [techsA=..] [techsB=..]
//       [factionA=..] [factionB=..] [microA=bot] [microB=bot] [counters=1] [max=240] [trace=1]
//       Two armies of several kinds against each other, each drawn up as an army walks: blades in front,
//       shooters behind, engines last. An army is a list, `militia:20,archer:7,knight:4`, or what a bot
//       of a style fields at that age for a sum: `infantry@4000` (archers, riders or infantry, by the
//       shares of COMPOSITION in src/sim/ai.ts; rams are left out). `counters=1` lets each of two such
//       armies answer the other as a Hard bot does (more spearmen against riders, more skirmishers
//       against archers, more archers against infantry). `microA=bot` lets every shooter of a side
//       step back from a blade between two shots, however many it has: what the hit and run is worth
//       (in a match a Brutal bot does it only with a handful, Level.handful in src/sim/ai.ts). The
//       fight is played both ways round and the mean is given, since the side put down first acts first.
//
// Every mode takes try=name,name: trial changes to the game's data (scripts/trials.ts), to see what a
// change would do to a fight before it is made.
//
// Notes: "equal value" counts food + wood + gold + stone (goldw=1.5 weights gold higher). Fights are
// deterministic; change budget or gap to see how robust a result is.
import { UNITS } from '../src/sim';
import { answerClass, answersTo, COMPOSITION } from '../src/sim/ai';
import { applyTrials, trialText } from './trials';
import { Army, armyFight, beastFight, campFight, costFor, fight, FightResult, Micro, score, Side, siege } from './arena-lib';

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
for (const t of applyTrials(opt.try)) console.log(`trial ${t}: ${trialText(t)}`);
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
} else if (mode === 'armies') {
  const STYLES = ['archers', 'riders', 'infantry'];
  const setup = (k: string): Omit<Army, 'units'> => ({
    age: num(`age${k}`, num('age', 2)), techs: techsOf(opt[`techs${k}`] ?? opt.techs), faction: opt[`faction${k}`] ?? 'none',
    micro: (opt[`micro${k}`] ?? 'none') as 'none' | 'bot',
  });
  /** The shares a bot of the style trains to at that age, of the kinds that age has (no rams: they fight no soldier). */
  const sharesOf = (style: number, age: number): Record<string, number> => {
    const o: Record<string, number> = {};
    const comp = COMPOSITION[style][Math.min(3, age)];
    for (const u in comp) if (UNITS[u].age <= age) o[u] = comp[u];
    return o;
  };
  /** What a Hard bot adds against an army with those shares (answersTo() in ai.ts, which think() asks as well). */
  const answer = (mine: Record<string, number>, theirs: Record<string, number>, age: number): Record<string, number> => {
    const o = { ...mine };
    const foe = { cavalry: 0, archer: 0, infantry: 0, total: 0 };
    for (const u in theirs) {
      // As a bot's census: in what the soldiers cost, skirmishers in the total only.
      const v = theirs[u] * (UNITS[u].cost[0] + UNITS[u].cost[1] + UNITS[u].cost[2]);
      const c = answerClass(u);
      foe.total += v;
      if (c !== '') foe[c] += v;
    }
    const more = answersTo(foe);
    for (const u in more) o[u] = (o[u] ?? 0) + more[u];
    for (const u in o) if (UNITS[u].age > age) delete o[u];
    return o;
  };
  /** As many soldiers in those shares as the sum buys. */
  const buy = (shares: Record<string, number>, sum: number, as: Omit<Army, 'units'>): Record<string, number> => {
    let w = 0;
    let each = 0;
    for (const u in shares) w += shares[u];
    for (const u in shares) each += (shares[u] / w) * costFor(u, as, goldWeight);
    const o: Record<string, number> = {};
    for (const u in shares) {
      const n = Math.round((sum / each) * (shares[u] / w));
      if (n > 0) o[u] = n;
    }
    return o;
  };
  const parse = (text: string, k: string): { shares?: Record<string, number>; sum: number; units?: Record<string, number> } => {
    const at = text.indexOf('@');
    if (at > 0) {
      const style = STYLES.indexOf(text.slice(0, at));
      if (style < 0) throw new Error(`a style is ${STYLES.join(', ')}`);
      return { shares: sharesOf(style, setup(k).age ?? 2), sum: Number(text.slice(at + 1)) };
    }
    const units: Record<string, number> = {};
    for (const part of text.split(',')) {
      const [u, n] = part.split(':');
      if (!UNITS[u]) throw new Error(`unknown unit ${u}`);
      units[u] = Number(n ?? 1);
    }
    return { units, sum: 0 };
  };
  const pa = parse(pos[0] ?? 'infantry@3000', 'A');
  const pb = parse(pos[1] ?? 'archers@3000', 'B');
  const withCounters = opt.counters === '1' && pa.shares && pb.shares;
  const ua = pa.units ?? buy(withCounters ? answer(pa.shares!, pb.shares!, setup('A').age ?? 2) : pa.shares!, pa.sum, setup('A'));
  const ub = pb.units ?? buy(withCounters ? answer(pb.shares!, pa.shares!, setup('B').age ?? 2) : pb.shares!, pb.sum, setup('B'));
  const a: Army = { units: ua, ...setup('A') };
  const b: Army = { units: ub, ...setup('B') };
  const o = { goldWeight, gap, maxSeconds: num('max', 240), trace: opt.trace === '1' };
  const r1 = armyFight(a, b, o);
  const r2 = armyFight(b, a, o); // the same fight with the sides put down the other way round
  const list = (x: Record<string, number>) => Object.keys(x).sort((p, q) => x[q] - x[p] || (p < q ? -1 : 1)).map((k) => `${x[k]} ${k}`).join(', ') || 'nobody';
  const leftA = (r1.valueLeft[0] + r2.valueLeft[1]) / 2;
  const leftB = (r1.valueLeft[1] + r2.valueLeft[0]) / 2;
  console.log(`A: ${list(r1.sent[0])} (worth ${r1.value[0]})`);
  console.log(`B: ${list(r1.sent[1])} (worth ${r1.value[1]})`);
  console.log(`   A kept ${(leftA * 100).toFixed(0)}% of its value and B ${(leftB * 100).toFixed(0)}% (the mean of both ways round: ${(r1.valueLeft[0] * 100).toFixed(0)}/${(r1.valueLeft[1] * 100).toFixed(0)} and ${(r2.valueLeft[1] * 100).toFixed(0)}/${(r2.valueLeft[0] * 100).toFixed(0)}), after ${r1.seconds.toFixed(0)}s and ${r2.seconds.toFixed(0)}s${r1.timedOut || r2.timedOut ? ' (timed out)' : ''}`);
  console.log(`   left, the first way round: A ${list(r1.left[0])}; B ${list(r1.left[1])}`);
  // Who did the work: what each side's kinds brought down, in what the dead cost, both ways round together.
  const work = (x: Record<string, number>, y: Record<string, number>) => {
    const o: Record<string, number> = {};
    let sum = 0;
    for (const k in x) { o[k] = (o[k] ?? 0) + x[k]; sum += x[k]; }
    for (const k in y) { o[k] = (o[k] ?? 0) + y[k]; sum += y[k]; }
    return Object.keys(o).sort((p, q) => o[q] - o[p] || (p < q ? -1 : 1)).map((k) => `${k} ${((o[k] / Math.max(1, sum)) * 100).toFixed(0)}%`).join(', ') || 'nothing';
  };
  console.log(`   the killing, by what the dead cost: A's ${work(r1.killed[0], r2.killed[1])}; B's ${work(r1.killed[1], r2.killed[0])}`);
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
