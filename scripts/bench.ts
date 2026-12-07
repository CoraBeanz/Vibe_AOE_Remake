// Headless bot-vs-bot run: a smoke test and a rough performance benchmark.
//   npx tsx scripts/bench.ts [players] [minutes] [mapType] [seed]
import { createGame, defaultConfig, hashState, step, AI_NAMES, K_UNIT, K_BUILDING, AGE_NAMES } from '../src/sim';

const nPlayers = Number(process.argv[2] ?? 2);
const minutes = Number(process.argv[3] ?? 20);
const mapType = process.argv[4] ?? 'steppe';
const seed = Number(process.argv[5] ?? 7);
const levels = (process.argv[6] ?? '').split(',').filter(Boolean).map(Number);

const cfg = defaultConfig();
cfg.seed = seed;
cfg.mapType = mapType;
cfg.players = [];
const factions = ['valemark', 'thornwood', 'solari', 'stormriders'];
for (let i = 0; i < nPlayers; i++) {
  cfg.players.push({ name: `Bot ${i + 1}`, team: i, color: i, faction: factions[i % 4], ai: levels[i] ?? 3 });
}
const state = createGame(cfg);
console.log(`map ${state.map.w}x${state.map.h} ${mapType}, ${nPlayers} bots, ${minutes} min`);
const ticks = minutes * 60 * 20;
let worst = 0;
const t0 = performance.now();
let slow = 0;
for (let i = 0; i < ticks && state.winner === -1; i++) {
  const a = performance.now();
  step(state, []);
  const d = performance.now() - a;
  for (const ev of state.events) if (ev.t === 'age') console.log(`  ${(state.tick / 1200).toFixed(2)}m P${ev.owner} reached ${AGE_NAMES[ev.age]}`); else if (ev.t === 'defeat') console.log(`  ${(state.tick / 1200).toFixed(2)}m P${ev.player} defeated`);
  if (d > worst) worst = d;
  if (d > 8) slow++;
  if (state.tick % (20 * 60 * 2) === 0) {
    const line = state.players.map((p) => {
      let u = 0, b = 0, v = 0;
      for (const e of state.ents) if (e.owner === p.id) { if (e.k === K_UNIT) { u++; if (e.type === 'villager') v++; } else if (e.k === K_BUILDING) b++; }
      return `P${p.id}[${AI_NAMES[p.ai]} ${AGE_NAMES[p.age].split(' ')[0]} v${v} a${u - v} b${b} res ${p.res.map((r) => Math.round(r)).join('/')}${p.defeated ? ' DEAD' : ''}]`;
    }).join(' ');
    console.log(`${String(state.tick / 1200).padStart(4)}m ents=${state.ents.length} ${line}`);
  }
}
const total = performance.now() - t0;
console.log(`done at tick ${state.tick} (${(state.tick / 1200).toFixed(1)} min), winner team ${state.winner}, hash ${hashState(state)}`);
console.log(`avg ${(total / state.tick).toFixed(3)} ms/tick, worst ${worst.toFixed(1)} ms, ticks >8ms: ${slow}`);
for (const p of state.players) console.log(`P${p.id} score`, JSON.stringify(p.score));
