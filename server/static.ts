// Static file handler for the built client (dist/client). Deliberately small:
// GET/HEAD only, no directory listings, no path escapes, compressed copies of
// text assets cached in memory, long-lived caching for Vite's hashed files.

import { createReadStream, promises as fsp, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants as zc, gzip } from 'node:zlib';

// The asynchronous zlib calls run on the thread pool: compressing the main
// bundle must never stall the event loop that is ticking live matches.
const brotliAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.webmanifest': 'application/manifest+json',
};

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.map', '.svg', '.txt', '.webmanifest']);
/** Files larger than this are streamed as they are. */
const MAX_COMPRESS = 8 * 1024 * 1024;
const MAX_CACHE_BYTES = 64 * 1024 * 1024;

interface Packed {
  mtimeMs: number;
  size: number;
  /** Resolves to the compressed body, or null when the file could not be read. */
  body: Promise<Buffer | null>;
  bytes: number;
}

export interface StaticHandler {
  /** Serve the request; resolves once a response has been started. */
  handle(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void>;
  /** Script file names referenced by index.html (used to detect out-of-date clients). */
  builds(): string[];
  /** Compress the page and its assets ahead of the first request. Never rejects. */
  warm(): Promise<void>;
  readonly root: string | null;
}

function send(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(body);
}

export function createStaticHandler(rootDir: string | undefined): StaticHandler {
  let root: string | null = null;
  if (rootDir) {
    try {
      const abs = path.resolve(rootDir);
      if (statSync(abs).isDirectory()) root = abs;
    } catch {
      root = null;
    }
  }
  const cache = new Map<string, Packed>();
  let cacheBytes = 0;

  const pack = (file: string, mtimeMs: number, size: number, enc: 'br' | 'gzip'): Promise<Buffer | null> => {
    const key = `${enc}:${file}`;
    const hit = cache.get(key);
    if (hit && hit.mtimeMs === mtimeMs && hit.size === size) return hit.body;
    if (hit) {
      cacheBytes -= hit.bytes;
      cache.delete(key);
    }
    const entry: Packed = { mtimeMs, size, bytes: 0, body: Promise.resolve(null) };
    entry.body = fsp
      .readFile(file)
      .then((raw) =>
        enc === 'br'
          ? brotliAsync(raw, { params: { [zc.BROTLI_PARAM_QUALITY]: 9, [zc.BROTLI_PARAM_SIZE_HINT]: raw.length } })
          : gzipAsync(raw, { level: 9 }),
      )
      .then((body) => {
        if (cache.get(key) === entry) {
          if (cacheBytes + body.length <= MAX_CACHE_BYTES) {
            entry.bytes = body.length;
            cacheBytes += body.length;
          } else {
            cache.delete(key); // over budget: serve it this once, do not keep it
          }
        }
        return body as Buffer | null;
      })
      .catch(() => {
        if (cache.get(key) === entry) cache.delete(key);
        return null;
      });
    cache.set(key, entry);
    return entry.body;
  };

  const compressible = (ext: string, size: number): boolean =>
    COMPRESSIBLE.has(ext) && size <= MAX_COMPRESS && size >= 512;

  const warm = async (): Promise<void> => {
    if (!root) return;
    try {
      const files = [path.join(root, 'index.html')];
      const assets = await fsp.readdir(path.join(root, 'assets')).catch(() => [] as string[]);
      for (const name of assets.slice(0, 200)) files.push(path.join(root, 'assets', name));
      for (const file of files) {
        const st = await fsp.stat(file).catch(() => null);
        if (!st || !st.isFile() || !compressible(path.extname(file).toLowerCase(), st.size)) continue;
        // One at a time: this is background work on what may be half a CPU.
        await pack(file, st.mtimeMs, st.size, 'br');
        await pack(file, st.mtimeMs, st.size, 'gzip');
      }
    } catch {
      // warming is an optimisation only
    }
  };

  const builds = (): string[] => {
    if (!root) return [];
    try {
      const html = readFileSync(path.join(root, 'index.html'), 'utf8');
      const out: string[] = [];
      const re = /assets\/([\w.-]+\.js)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(html))) out.push(m[1]);
      return out;
    } catch {
      return [];
    }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
      return;
    }
    if (!root) {
      send(
        res,
        404,
        'Hearthmarch game server.\nThe client is not built here: run "npm run build", or use "npm run dev" and open the Vite address.\n',
      );
      return;
    }
    let rel: string;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      send(res, 400, 'Bad request');
      return;
    }
    if (rel.indexOf('\0') >= 0 || rel.indexOf('\\') >= 0) {
      send(res, 400, 'Bad request');
      return;
    }
    // Normalise as a URL path first so ".." can never climb above the root.
    rel = path.posix.normalize('/' + rel);
    if (rel.split('/').some((seg) => seg.startsWith('.'))) {
      send(res, 404, 'Not found');
      return;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    let file = path.join(root, rel);
    if (file !== root && !file.startsWith(root + path.sep)) {
      send(res, 404, 'Not found');
      return;
    }
    let st = await fsp.stat(file).catch(() => null);
    if (!st || !st.isFile()) {
      // A path without an extension is a page of the app: serve the shell.
      if (path.extname(rel) !== '') {
        send(res, 404, 'Not found');
        return;
      }
      file = path.join(root, 'index.html');
      st = await fsp.stat(file).catch(() => null);
      if (!st || !st.isFile()) {
        send(res, 404, 'Not found');
        return;
      }
    }
    const ext = path.extname(file).toLowerCase();
    const hashed = rel.startsWith('/assets/');
    const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers: Record<string, string | number> = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: etag,
      'X-Content-Type-Options': 'nosniff',
    };
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      res.end();
      return;
    }
    const accept = String(req.headers['accept-encoding'] ?? '');
    if (compressible(ext, st.size)) {
      headers.Vary = 'Accept-Encoding';
      const enc = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : null;
      if (enc) {
        const body = await pack(file, st.mtimeMs, st.size, enc);
        if (body) {
          headers['Content-Encoding'] = enc;
          headers['Content-Length'] = body.length;
          res.writeHead(200, headers);
          res.end(req.method === 'HEAD' ? undefined : body);
          return;
        }
      }
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  };

  return { handle, builds, warm, root };
}
