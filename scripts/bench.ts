// Headless bot-vs-bot run: a smoke test, a rough performance benchmark and
// the workhorse for balance test-play.
//
//   npx tsx scripts/bench.ts [players] [minutes] [mapType] [seed] [levels] [key=value ...]
//
// Positional arguments (all optional):
//   players   number of bots (default 2; with teams= the team sizes decide and this value is ignored)
//   minutes   game minutes to simulate at most (default 20); the run stops early when the game is won
//   mapType   map generator key (default steppe)
//   seed      map / game seed (default 7)
//   levels    comma-separated bot levels per player, 1 easy .. 4 brutal (default 3 for everyone)
//
// Options, anywhere on the line:
//   teams=4v4        team sizes joined by "v": 4v4, 2v2v2, 1v1, 3v1 ... (default: free-for-all)
//   factions=a,b,..  faction key per player (default: cycles through all factions)
//   pop=200          population cap
//   res=1            starting resources: 0 low, 1 standard, 2 high
//   mode=keepfall    game mode (a MODES key; default standard). Keepfall progress lines show keeps instead of villagers,
//                    and keeps lost, razed and raised are listed as they happen
//   concord=10 limit=90  a Concord countdown and a time limit, in minutes (both off unless given)
//   wilds=0          no great beast (a standard match has one unless told otherwise, as in the menus)
//   camps=0          no guarded camps (the same: a standard match has them unless told otherwise)
//   heroes=1         a hero for every player (off unless asked for, as in the menus); heroes=oathblade,farshot,...
//                    gives the players those classes in order (a HEROES key each; whoever is left gets one by seat).
//                    Levels and falls are listed as they happen, and the summary says where every hero got to
//   every=2          minutes between progress lines (0 = none)
//   quiet=1          only print the final summary
//
// Examples:
//   npx tsx scripts/bench.ts 2 40 steppe 7 3,3
//   npx tsx scripts/bench.ts 8 60 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4
//   npx tsx scripts/bench.ts 8 40 steppe 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall
//
// Timing: "wall" figures are wall-clock time, so on a machine that is busy with other work they
// are inflated, the worst tick most of all. "cpu" is the processor time the run itself used
// (garbage collection included) and is the figure to compare between runs.
import {
  AGE_NAMES, AI_NAMES, BUILDINGS, createGame, defaultConfig, FACTION_KEYS, hashState, HEROES, K_BUILDING, K_UNIT, step, UNITS,
} from '../src/sim';

const positional: string[] = [];
const opts: Record<string, string> = {};
for (const a of process.argv.slice(2)) {
  const eq = a.indexOf('=');
  if (eq > 0) opts[a.slice(0, eq)] = a.slice(eq + 1);
  else positional.push(a);
}
const teamSizes = opts.teams && opts.teams !== 'ffa' ? opts.teams.split('v').map(Number).filter((n) => n > 0) : null;
const nPlayers = teamSizes ? teamSizes.reduce((a, b) => a + b, 0) : Number(positional[0] ?? 2);
const minutes = Number(positional[1] ?? 20);
const mapType = positional[2] ?? 'steppe';
const seed = Number(positional[3] ?? 7);
const levels = (positional[4] ?? '').split(',').filter(Boolean).map(Number);
const factions = (opts.factions ?? '').split(',').filter(Boolean);
const every = Number(opts.every ?? 2);
const quiet = opts.quiet === '1';

const cfg = defaultConfig();
cfg.seed = seed;
cfg.mapType = mapType;
if (opts.pop) cfg.popCap = Number(opts.pop);
if (opts.res) cfg.startRes = Number(opts.res);
if (opts.mode) cfg.mode = opts.mode;
if (opts.concord) cfg.concord = Number(opts.concord);
if (opts.limit) cfg.timeLimit = Number(opts.limit);
cfg.wilds = opts.wilds !== '0';
cfg.camps = opts.camps !== '0';
cfg.heroes = !!opts.heroes && opts.heroes !== '0';
const heroPicks = cfg.heroes ? opts.heroes.split(',').filter((k) => Object.hasOwn(HEROES, k)) : [];
const keepfall = opts.mode === 'keepfall';
cfg.players = [];
const teamOf: number[] = [];
if (teamSizes) teamSizes.forEach((size, t) => { for (let i = 0; i < size; i++) teamOf.push(t); });
for (let i = 0; i < nPlayers; i++) {
  cfg.players.push({
    name: `Bot ${i + 1}`,
    team: teamSizes ? teamOf[i] : i,
    color: i,
    faction: factions[i] ?? FACTION_KEYS[i % FACTION_KEYS.length],
    ai: levels[i] ?? 3,
    ...(heroPicks[i] ? { hero: heroPicks[i] } : {}),
  });
}
const state = createGame(cfg);
const teamLabel = teamSizes ? teamSizes.join('v') : 'free-for-all';
console.log(`map ${state.map.w}x${state.map.h} ${state.map.type}, ${nPlayers} bots (${teamLabel}), up to ${minutes} min, seed ${seed}${keepfall ? ', Keepfall' : ''}`);
const ticks = minutes * 60 * 20;
const min = (t: number) => (t / 1200).toFixed(2);
let worst = 0;
let slow = 0;
let peakEnts = 0;
const cpu0 = process.cpuUsage();
const t0 = performance.now();
for (let i = 0; i < ticks && state.winner === -1; i++) {
  const a = performance.now();
  step(state, []);
  const d = performance.now() - a;
  if (d > worst) worst = d;
  if (d > 8) slow++;
  if (state.ents.length > peakEnts) peakEnts = state.ents.length;
  if (!quiet) {
    for (const ev of state.events) {
      if (ev.t === 'age') console.log(`  ${min(state.tick)}m P${ev.owner} reached ${AGE_NAMES[ev.age]}`);
      else if (ev.t === 'defeat') console.log(`  ${min(state.tick)}m P${ev.player} defeated`);
      else if (ev.t === 'raze') console.log(`  ${min(state.tick)}m P${ev.player} razed a ${ev.type} (${ev.razes} of ${ev.need})${ev.villagers ? `, ${ev.villagers} villagers` : ''}`);
      else if (ev.t === 'beast' && ev.what === 'slain') console.log(`  ${min(state.tick)}m team ${ev.team} slew the great beast`);
      else if (ev.t === 'camp' && ev.what === 'cleared') console.log(`  ${min(state.tick)}m ${ev.player >= 0 ? `P${ev.player}` : 'nobody'} has the hoard of the camp beside P${state.camps[ev.camp].home}`);
      else if (ev.t === 'hero' && ev.what === 'level') console.log(`  ${min(state.tick)}m P${ev.player}'s ${UNITS[state.players[ev.player].hero!.cls].name} reached level ${ev.level}`);
      else if (ev.t === 'hero' && ev.what === 'fell') console.log(`  ${min(state.tick)}m P${ev.player}'s ${UNITS[state.players[ev.player].hero!.cls].name} (level ${ev.level}) fell${ev.by >= 0 ? ` to P${ev.by}` : ''}`);
      else if (keepfall && ev.t === 'built' && ev.type !== 'wall' && ev.type !== 'palisade') console.log(`  ${min(state.tick)}m P${ev.owner} built a ${ev.type}`);
      else if (keepfall && ev.t === 'death' && ev.type === 'keep') console.log(`  ${min(state.tick)}m P${ev.owner} lost a keep`);
    }
  }
  if (!quiet && every > 0 && state.tick % (20 * 60 * every) === 0) {
    const line = state.players.map((p) => {
      let u = 0, b = 0, v = 0;
      for (const e of state.ents) if (e.owner === p.id) { if (e.k === K_UNIT) { u++; if (e.type === 'villager') v++; } else if (e.k === K_BUILDING) b++; }
      if (keepfall) {
        let k = 0, y = 0;
        for (const e of state.ents) if (e.owner === p.id && e.k === K_BUILDING) { if (e.type === 'keep') k++; else if (BUILDINGS[e.type].trains) y++; }
        return `P${p.id}[${AI_NAMES[p.ai]} ${AGE_NAMES[p.age].split(' ')[0]} k${k} y${y} v${v} a${u - v} pop ${p.pop} kills ${p.score.kills} razes ${state.kfRazes[p.id] ?? 0}${p.defeated ? ' DEAD' : ''}]`;
      }
      return `P${p.id}[${AI_NAMES[p.ai]} ${AGE_NAMES[p.age].split(' ')[0]} v${v} a${u - v} b${b} res ${p.res.map((r) => Math.round(r)).join('/')}${p.defeated ? ' DEAD' : ''}]`;
    }).join(' ');
    console.log(`${String(state.tick / 1200).padStart(4)}m ents=${state.ents.length} ${line}`);
  }
}
const total = performance.now() - t0;
const cpu = process.cpuUsage(cpu0);
const ran = Math.max(1, state.tick);
const how = state.wonBy === 1 ? ' by Concord' : state.wonBy === 2 ? ' on score at the time limit' : '';
const result = state.winner === -1 ? 'no winner yet' : state.winner === -2 ? `draw${how}` : `team ${state.winner} wins${how}`;
console.log(`done at tick ${state.tick} (${(state.tick / 1200).toFixed(1)} min): ${result}; hash ${hashState(state)}`);
console.log(`avg ${(total / ran).toFixed(3)} ms/tick wall, ${((cpu.user + cpu.system) / 1000 / ran).toFixed(3)} cpu; worst tick ${worst.toFixed(1)} ms wall, ticks >8ms: ${slow}, peak entities ${peakEnts}, sim errors ${state.rt.errors}${state.rt.errors ? ` (${state.rt.lastError})` : ''}`);
for (const p of state.players) {
  const h = p.hero;
  const hero = h ? `, ${UNITS[h.cls].name} level ${h.level} (${h.xp} xp, fell ${h.falls} times)` : '';
  console.log(`P${p.id} team ${p.team} ${AI_NAMES[p.ai]} ${p.faction}${p.defeated ? ' (defeated)' : ''}: ${AGE_NAMES[p.age]}${hero}, score ${JSON.stringify(p.score)}`);
}
