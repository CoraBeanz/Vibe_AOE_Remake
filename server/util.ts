// Small server-side helpers: rate limiting, random identifiers, logging.

import { randomBytes, randomInt } from 'node:crypto';
import { CODE_ALPHABET, ROOM_CODE_LEN } from '../src/net/protocol';

/** Token bucket: `cap` actions at once, refilled at `perSec`. */
export class Bucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly cap: number,
    private readonly perSec: number,
  ) {
    this.tokens = cap;
    this.last = Date.now();
  }

  /** Take `n` tokens; false (and nothing taken) when there are not enough. */
  take(n = 1): boolean {
    const now = Date.now();
    const dt = now - this.last;
    if (dt > 0) {
      this.tokens = Math.min(this.cap, this.tokens + (dt / 1000) * this.perSec);
      this.last = now;
    }
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}

export function randomCode(): string {
  let s = '';
  for (let i = 0; i < ROOM_CODE_LEN; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

/** Unguessable seat token (144 bits, URL-safe). */
export function randomToken(): string {
  return randomBytes(18).toString('base64url');
}

/** A map seed in 1..2^31-1. */
export function randomSeed(): number {
  return randomInt(1, 0x7fffffff);
}

export function shuffleInPlace<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
}

export function makeLogger(quiet: boolean): Logger {
  if (quiet) return { info() {}, warn() {} };
  const stamp = () => new Date().toISOString();
  return {
    info: (msg) => console.log(`${stamp()} ${msg}`),
    warn: (msg) => console.warn(`${stamp()} WARN ${msg}`),
  };
}
