#!/usr/bin/env node
// Development launcher: `npm run dev`.
//
// Starts the game server (tsx watch server/index.ts, port 8787, restarts on
// change) and the Vite dev server (port 5173, hot reload) side by side, with
// each line of output prefixed by where it came from. Vite proxies /ws and
// /api to the game server (see vite.config.ts), so open the Vite address:
//
//   http://localhost:5173
//
// Extra arguments go to Vite, for example: npm run dev -- --port 5180
// Ctrl+C stops both. If either one exits, the other is stopped too.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = (...parts) => path.join(root, 'node_modules', ...parts);
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);

const children = [];
let stopping = false;

// The children write to pipes, so they cannot see the terminal: tell them
// whether to colour their output. (Any FORCE_COLOR value, even "0", turns
// colour on in some tools, so it is removed rather than zeroed.)
const childEnv = { ...process.env };
if (color) {
  childEnv.FORCE_COLOR = '1';
} else {
  delete childEnv.FORCE_COLOR;
  childEnv.NO_COLOR = '1';
}

function start(name, tint, args) {
  // Run the tools' JavaScript entry files with this Node, so no shell is
  // needed (works the same on Windows, macOS and Linux).
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tag = paint(tint, `[${name}]`);
  for (const stream of [child.stdout, child.stderr]) {
    let rest = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) process.stdout.write(`${tag} ${line}\n`);
    });
    stream.on('end', () => {
      if (rest) process.stdout.write(`${tag} ${rest}\n`);
    });
  }
  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.log(`${tag} stopped (${signal ?? `exit code ${code}`}); stopping the rest`);
    stop(code ?? 1);
  });
  child.on('error', (err) => {
    console.error(`${tag} could not start: ${err.message}`);
    stop(1);
  });
  children.push(child);
}

function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  // Give them a moment to close their ports, then insist.
  const hard = setTimeout(() => {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    process.exit(code);
  }, 2000);
  let left = children.filter((c) => c.exitCode === null && c.signalCode === null).length;
  if (left === 0) {
    clearTimeout(hard);
    process.exit(code);
  }
  for (const child of children) {
    child.once('exit', () => {
      if (--left <= 0) {
        clearTimeout(hard);
        process.exit(code);
      }
    });
  }
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
process.on('SIGHUP', () => stop(0));

console.log(paint('1', 'Hearthmarch dev: game server on :8787, page on the Vite address below (default http://localhost:5173)'));
start('server', '36', [bin('tsx', 'dist', 'cli.mjs'), 'watch', '--clear-screen=false', 'server/index.ts']);
start('client', '35', [bin('vite', 'bin', 'vite.js'), ...process.argv.slice(2)]);
