// Entry point of the game server process.
//
//   npm run dev:server   (tsx, restarts on change)   -> http://localhost:8787
//   npm run build && npm start                        -> serves dist/client too
//
// Environment:
//   PORT         port to listen on (default 8787)
//   HOST         interface to bind (default: all interfaces)
//   STATIC_DIR   directory with the built client (default: dist/client next to the bundle)
//   TRUST_PROXY  set to 0 when the server is reached directly, without a hosting proxy
//
// Everything interesting lives in server.ts (HTTP + sockets) and room.ts
// (lobby + match clock).

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server';

const here = path.dirname(fileURLToPath(import.meta.url));

function findStaticDir(): string | undefined {
  const env = process.env.STATIC_DIR;
  const candidates = env
    ? [path.resolve(env)]
    : [
        path.resolve(here, '../client'), // dist/server/index.js -> dist/client
        path.resolve(here, '../dist/client'), // server/index.ts (dev) -> dist/client
      ];
  for (const dir of candidates) if (existsSync(path.join(dir, 'index.html'))) return dir;
  return undefined;
}

function findVersion(): string {
  for (const file of [path.resolve(here, '../../package.json'), path.resolve(here, '../package.json')]) {
    try {
      const pkg = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string };
      if (pkg.name === 'hearthmarch' && typeof pkg.version === 'string') return pkg.version;
    } catch {
      // try the next location
    }
  }
  return '0.0.0';
}

const port = Number.parseInt(process.env.PORT ?? '', 10);

const server = await startServer({
  port: Number.isInteger(port) && port >= 0 && port < 65536 ? port : 8787,
  host: process.env.HOST || undefined,
  staticDir: findStaticDir(),
  trustProxy: process.env.TRUST_PROXY !== '0',
  version: findVersion(),
}).catch((err: unknown) => {
  console.error(`Could not start the server: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

// Node runs as PID 1 in the container, where signals have no default action:
// without these handlers a deploy would wait out the full kill timeout.
let stopping = false;
const stop = (signal: string): void => {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down`);
  const hard = setTimeout(() => process.exit(0), 1500);
  hard.unref();
  server.close().then(
    () => process.exit(0),
    () => process.exit(0),
  );
};
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));

// Every socket and timer handler already catches its own errors. If
// something still escapes, keep the other rooms alive, but give up when it
// keeps happening so the host can restart a broken process.
let crashes = 0;
const onFatal = (kind: string, err: unknown): void => {
  console.error(`${new Date().toISOString()} ${kind}: ${err instanceof Error ? err.stack : String(err)}`);
  crashes++;
  setTimeout(() => crashes--, 60000).unref();
  if (crashes > 10) process.exit(1);
};
process.on('uncaughtException', (err) => onFatal('uncaughtException', err));
process.on('unhandledRejection', (err) => onFatal('unhandledRejection', err));
