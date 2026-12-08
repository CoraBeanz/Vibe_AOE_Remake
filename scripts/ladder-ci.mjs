// Plays ladders (scripts/ladder.ts) on GitHub's machines: the steps of
// .github/workflows/ladder.yml. A balance ladder of 4v4 games is a quarter of
// an hour of four cores, so it is asked for with a push and read from the
// workflow's report instead of being run on a developer's machine.
//
//   node scripts/ladder-ci.mjs plan     read the request, check it, and hand the workflow its list of jobs
//   node scripts/ladder-ci.mjs play     one job: its share of one ladder, PROCS games at a time, into ladder-out/
//   node scripts/ladder-ci.mjs report   every job's games, gathered: each ladder's games and its summary
//
// The request is scripts/ladder-request.txt (one ladder per line: the
// arguments of scripts/ladder.ts), or the arguments typed into "Run workflow"
// on GitHub (LADDER_ARGS). To try the three steps on your own machine:
//
//   node scripts/ladder-ci.mjs plan > plan.json
//   LADDER_PLAN="$(cat plan.json)" node scripts/ladder-ci.mjs play      (plays every job of the plan in turn)
//   LADDER_PLAN="$(cat plan.json)" node scripts/ladder-ci.mjs report
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';

/** Games played side by side in one job: a GitHub runner for a public repository has four cores. */
const PROCS = 4;
/** Jobs one ladder is spread over at most (so at most PROCS * MAX_JOBS games run at once). */
const MAX_JOBS = 5;
const MAX_LADDERS = 12;
const MAX_GAMES = 400;
const REQUEST = 'scripts/ladder-request.txt';
const OUT = 'ladder-out';
/** Arguments the workflow sets itself. */
const RESERVED = ['shard', 'out', 'in', 'quiet'];

function fail(msg) {
  console.error(`ladder-ci: ${msg}`);
  process.exit(1);
}

/** One line of the request as a list of key=value arguments, or an error. Nothing here ever reaches a shell. */
function parseLine(text) {
  const args = text.trim().split(/\s+/).filter((a) => a !== '');
  for (const a of args) {
    if (!/^[a-z]+=[A-Za-z0-9_.,/-]+$/.test(a)) fail(`"${a}" is not a key=value argument of scripts/ladder.ts`);
    if (RESERVED.includes(a.slice(0, a.indexOf('=')))) fail(`"${a}": the workflow sets ${RESERVED.join(', ')} itself`);
  }
  return args;
}

function gamesOf(args) {
  const g = args.find((a) => a.startsWith('games='));
  const n = g ? Number(g.slice(6)) : 10; // the default of scripts/ladder.ts
  if (!Number.isInteger(n) || n < 1 || n > MAX_GAMES) fail(`games= must be a whole number from 1 to ${MAX_GAMES}`);
  return n;
}

function plan() {
  const typed = (process.env.LADDER_ARGS ?? '').trim();
  const lines = typed !== ''
    ? [typed]
    : readFileSync(REQUEST, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l !== '' && !l.startsWith('#'));
  if (lines.length > MAX_LADDERS) fail(`${lines.length} ladders asked for; ${MAX_LADDERS} at most in one request`);
  const jobs = [];
  lines.forEach((text, ladder) => {
    const args = parseLine(text);
    const n = Math.min(MAX_JOBS, Math.ceil(gamesOf(args) / PROCS));
    for (let job = 0; job < n; job++) jobs.push({ ladder, job, jobs: n, args: args.join(' '), name: `${ladder + 1}.${job + 1} of ${n}: ${args.join(' ')}` });
  });
  const json = JSON.stringify(jobs);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${json}\ncount=${jobs.length}\n`);
    console.error(`${lines.length} ladder(s) in ${jobs.length} job(s):`);
    for (const j of jobs) console.error(`  ${j.name}`);
  } else {
    console.log(json);
  }
}

function run(args, onLine) {
  return new Promise((resolve) => {
    const child = spawn('npx', ['tsx', 'scripts/ladder.ts', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    let rest = '';
    const feed = (chunk) => {
      text += chunk;
      rest += chunk;
      const parts = rest.split('\n');
      rest = parts.pop() ?? '';
      if (onLine) for (const p of parts) onLine(p);
    };
    child.stdout.setEncoding('utf8').on('data', feed);
    child.stderr.setEncoding('utf8').on('data', feed);
    child.on('error', (err) => resolve({ code: 1, text: `${text}\n${String(err)}` }));
    child.on('close', (code) => {
      if (onLine && rest !== '') onLine(rest);
      resolve({ code: code ?? 1, text });
    });
  });
}

/** The jobs to play here: the one the workflow names, or (on a developer's machine) every job of LADDER_PLAN. */
function jobsHere() {
  if (process.env.LADDER !== undefined && process.env.LADDER !== '') {
    const ladder = Number(process.env.LADDER);
    const job = Number(process.env.JOB);
    const jobs = Number(process.env.JOBS);
    if (!Number.isInteger(ladder) || !Number.isInteger(job) || !Number.isInteger(jobs) || ladder < 0 || job < 0 || job >= jobs || jobs > MAX_JOBS) fail('LADDER, JOB and JOBS do not name a job');
    return [{ ladder, job, jobs, args: process.env.LADDER_ARGS ?? '' }];
  }
  return JSON.parse(process.env.LADDER_PLAN ?? '[]');
}

async function play() {
  mkdirSync(OUT, { recursive: true });
  let failed = 0;
  for (const j of jobsHere()) {
    const args = parseLine(j.args);
    const shards = j.jobs * PROCS;
    const started = Date.now();
    const runs = [];
    for (let k = 0; k < PROCS; k++) {
      const shard = j.job * PROCS + k;
      const out = `${OUT}/ladder-${j.ladder}-shard-${shard}.jsonl`;
      runs.push(run([...args, `shard=${shard}/${shards}`, `out=${out}`], (line) => {
        // The games as they finish; each shard's own summary is left out, the report job prints the whole ladder's.
        if (/^g\d+ /.test(line)) console.log(`[${shard}/${shards}] ${line.length > 220 ? `${line.slice(0, 220)} ...` : line}`);
      }));
    }
    const done = await Promise.all(runs);
    done.forEach((d, k) => {
      if (d.code === 0) return;
      failed++;
      console.error(`shard ${j.job * PROCS + k}/${shards} failed (exit ${d.code}):\n${d.text.slice(-4000)}`);
    });
    console.log(`ladder ${j.ladder + 1}, job ${j.job + 1} of ${j.jobs}: done in ${((Date.now() - started) / 60000).toFixed(1)} min`);
  }
  if (failed > 0) process.exit(1);
}

async function report() {
  const jobs = JSON.parse(process.env.LADDER_PLAN ?? '[]');
  const ladders = [];
  for (const j of jobs) if (!ladders[j.ladder]) ladders[j.ladder] = j;
  const files = existsSync(OUT) ? readdirSync(OUT) : [];
  const problems = [];
  let summary = '';
  for (const l of ladders) {
    const args = parseLine(l.args);
    const mine = files.filter((f) => f.startsWith(`ladder-${l.ladder}-shard-`) && f.endsWith('.jsonl')).map((f) => `${OUT}/${f}`).sort();
    const title = `Ladder ${l.ladder + 1}: ${l.args}`;
    console.log(`\n${'='.repeat(100)}\n${title}\n${'='.repeat(100)}`);
    if (mine.length === 0) {
      problems.push(`${title}: no games arrived`);
      continue;
    }
    let games = 0;
    let errors = 0;
    for (const f of mine) {
      for (const text of readFileSync(f, 'utf8').split('\n')) {
        if (!text.trim()) continue;
        games++;
        if (JSON.parse(text).errors > 0) errors++;
      }
    }
    const res = await run([...args, `in=${mine.join(',')}`]);
    console.log(res.text);
    const want = gamesOf(args);
    if (res.code !== 0) problems.push(`${title}: the summary failed`);
    if (games !== want) problems.push(`${title}: ${games} of ${want} games arrived`);
    if (errors > 0) problems.push(`${title}: ${errors} game(s) with errors inside the simulation`);
    // The page of the run shows the summary lines; the games themselves are in this job's log.
    const lines = res.text.split('\n');
    const at = lines.findIndex((x) => x.startsWith('== '));
    summary += `### ${title}\n\n\`\`\`\n${(at >= 0 ? lines.slice(at) : lines).join('\n').trim()}\n\`\`\`\n\n`;
  }
  if (problems.length > 0) summary += `### Problems\n\n${problems.map((p) => `- ${p}`).join('\n')}\n`;
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  if (problems.length > 0) {
    console.error(`\nProblems:\n${problems.map((p) => `  ${p}`).join('\n')}`);
    process.exit(1);
  }
}

const step = process.argv[2];
if (step === 'plan') plan();
else if (step === 'play') await play();
else if (step === 'report') await report();
else fail('say plan, play or report');
