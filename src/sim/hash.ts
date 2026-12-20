// State hash for desync detection. Every peer computes it every 20 ticks and
// the server compares, so it has to be cheap (well under a millisecond for a
// full 8-player game) and it has to see every part of the state a divergence
// could hide in: a difference confined to something left out here would only
// be caught later, once it had spread into something that is covered.
//
// Numbers are hashed bit for bit (the simulation is meant to be bit-identical
// everywhere), with two exceptions: -0 hashes like +0, because a snapshot
// (JSON) cannot tell them apart and they behave the same in the sim's maths,
// and every NaN hashes alike, because its bits differ between processors.
//
// Left out on purpose: what never changes after createGame (config, terrain,
// player names, teams and factions; a player's bot level is hashed, because a
// regent changes it in the middle of a match), what is rebuilt from the rest (state.rt), the one-tick event
// list, and the waypoints of paths beyond their count and position (a unit on
// a different path is at a different x/y a tick later).

import type { GameState, Order } from './state';

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
/** Index of the low word of a double on this machine (so the hash does not depend on host byte order). */
const LO = (() => {
  f64[0] = 1;
  return u32[0] === 0 ? 0 : 1;
})();

const strCache = new Map<string, number>();
/** 32-bit hash of a short key string (unit / building / tech names), cached. */
function strHash(s: string): number {
  let v = strCache.get(s);
  if (v === undefined) {
    v = 0x811c9dc5 | 0;
    for (let i = 0; i < s.length; i++) v = Math.imul(v ^ s.charCodeAt(i), 16777619);
    strCache.set(s, v);
  }
  return v;
}

/** What every NaN is hashed as. */
const NAN_BITS = 0x7ff80000;

/**
 * Hash of plain JSON-style data whose shape this file does not know (bot
 * memory, scores). Members of an object are combined in any order and
 * undefined ones are skipped, so the result does not change when the data
 * goes through a snapshot.
 */
function plainHash(v: unknown): number {
  if (typeof v === 'number') {
    if (v !== v) return NAN_BITS;
    f64[0] = v + 0;
    return Math.imul(Math.imul(u32[LO] ^ 0x51ed270b, 16777619) ^ u32[1 - LO], 16777619);
  }
  if (v === null || v === undefined) return 0x2545f491;
  if (typeof v === 'boolean') return v ? 0x1b873593 : 0x4cf5ad43;
  if (typeof v === 'string') {
    let x = 0x811c9dc5 | 0;
    for (let i = 0; i < v.length; i++) x = Math.imul(x ^ v.charCodeAt(i), 16777619);
    return x;
  }
  if (Array.isArray(v)) {
    let x = Math.imul(v.length ^ 0x27d4eb2f, 16777619);
    for (let i = 0; i < v.length; i++) x = Math.imul(x ^ plainHash(v[i]), 16777619);
    return x;
  }
  if (typeof v !== 'object') return 0;
  const o = v as Record<string, unknown>;
  let x = 0x3c6ef372;
  for (const k in o) {
    const m = o[k];
    if (m === undefined) continue;
    x = (x + Math.imul(Math.imul(plainHash(k), 0x85ebca6b) ^ plainHash(m), 16777619)) | 0;
  }
  return x;
}

const ORDER_CODE: Record<string, number> = { move: 1, attack: 2, gather: 3, farm: 4, build: 5, patrol: 6, garrison: 7 };

/** 32-bit FNV-1a style fold over the whole gameplay state. */
export function hashState(state: GameState): number {
  let h = 0x811c9dc5 | 0;
  const mix = (v: number) => {
    h ^= v | 0;
    h = Math.imul(h, 16777619);
  };
  /** Exact bits of a double (-0 folded into +0, every NaN alike). */
  const mixF = (v: number) => {
    if (v !== v) {
      h = Math.imul(h ^ NAN_BITS, 16777619);
      return;
    }
    f64[0] = v + 0;
    h = Math.imul(h ^ u32[LO], 16777619);
    h = Math.imul(h ^ u32[1 - LO], 16777619);
  };
  const mixOrder = (o: Order) => {
    mix(ORDER_CODE[o.t]);
    switch (o.t) {
      case 'move': mixF(o.x); mixF(o.y); mix(o.am ? 1 : 0); break;
      case 'attack': mix(o.id); mix(o.auto ? 1 : 0); break;
      case 'gather': mix(o.tile); mix(o.res); break;
      case 'farm': mix(o.id); break;
      case 'build': mix(o.id); break;
      case 'garrison': mix(o.id); break;
      case 'patrol':
        mixF(o.x); mixF(o.y); mixF(o.bx); mixF(o.by);
        // The route, where there is one: its points, the unit's place in it and its way through it.
        if (o.pts) {
          mix(o.pts.length + 1);
          for (let k = 0; k < o.pts.length; k++) mixF(o.pts[k]);
          mix((o.i ?? 0) + 1);
          mix((o.d ?? 1) + 2);
        }
        break;
    }
  };

  mix(state.tick);
  mix(state.seed);
  mix(state.nextId);
  mix(state.winner);
  mix(state.wonBy);
  mix(state.concord ? state.concord.team : -1);
  mix(state.concord ? state.concord.since : 0);
  // Keepfall: when each age was first reached. Mixed in that mode only, where alone it is kept.
  if (state.config.mode === 'keepfall' && state.kfAges) for (let i = 0; i < state.kfAges.length; i++) mix(state.kfAges[i]);
  // The great beast: its clock, who has hurt it how much, who holds its boon. Mixed only in a match that has
  // one. (The beast itself is an entity like any other, further down.)
  const beast = state.beast;
  if (beast && beast.on) {
    mix(beast.id);
    mix(beast.due);
    mix(beast.hurt);
    mix(beast.boon);
    mix(beast.slain);
    mix(beast.size);
    for (let i = 0; i < beast.dmg.length; i++) mixF(beast.dmg[i]);
  }
  // The guarded camps: who guards them, their clocks, who has hurt their guards how much. (The guards
  // themselves are entities like any other, further down.)
  const camps = state.camps;
  if (camps && camps.length > 0) {
    mix(camps.length);
    for (const camp of camps) {
      for (let i = 0; i < camp.ids.length; i++) mix(camp.ids[i]);
      mix(camp.hurt);
      mix(camp.due);
      mix(camp.cleared);
      mix(camp.by);
      for (let i = 0; i < camp.dmg.length; i++) mixF(camp.dmg[i]);
    }
  }
  mix(state.ents.length);
  for (const p of state.players) {
    mixF(p.res[0]);
    mixF(p.res[1]);
    mixF(p.res[2]);
    mixF(p.res[3]);
    mix(p.pop);
    mix(p.popCap);
    mix(p.age);
    mix(p.defeated ? 1 : 0);
    // Who plays the seat: a person, a bot of some level, or a regent holding it for a person.
    // A peer that missed a takeover would run a different player from then on.
    mix(p.ai);
    mix(p.regent ? 1 : 0);
    // Tech sets are folded order-independently (key order is not part of the state).
    let techs = 0;
    for (const k in p.techs) if (p.techs[k]) techs = (techs + strHash(k)) | 0;
    let pending = 0;
    for (const k in p.researching) if (p.researching[k]) pending = (pending + strHash(k)) | 0;
    mix(techs);
    mix(pending);
    mix(plainHash(p.score));
    // Bot memory decides what a bot does next, long before it shows anywhere else.
    mix(plainHash(p.aiState));
    // The player's hero: its level and experience, and when it is back. Mixed only where there is one, so
    // that a match without heroes hashes as it always did. (The hero itself is an entity, further down.)
    const hero = p.hero;
    if (hero) {
      mix(strHash(hero.cls));
      mix(hero.id);
      mix(hero.level);
      mix(hero.xp);
      mix(hero.due);
      mix(hero.falls);
    }
  }
  for (const e of state.ents) {
    mix(e.id);
    mix(e.k);
    mix(strHash(e.type));
    mix(e.owner);
    mixF(e.x);
    mixF(e.y);
    mixF(e.hp);
    mix(e.cd);
    mix(e.hitT);
    if (e.k === 0) {
      // Unit.
      mixF(e.px);
      mixF(e.py);
      mixF(e.vx);
      mixF(e.vy);
      mixF(e.dx);
      mixF(e.dy);
      mix(e.wind);
      mix(e.carry);
      mix(e.carryT);
      mixF(e.gacc);
      mix(e.ph);
      mix(e.drop);
      mix(e.kills);
      mix(e.rank);
      mix(e.stuck);
      mix(e.fail);
      mix(e.scan);
      mixF(e.ox);
      mixF(e.oy);
      mix(e.stance);
      mixF(e.gx);
      mixF(e.gy);
      mix(e.act);
      mix(e.goalT);
      mix(e.pw ? e.pwT + 1 : 0);
      mix(e.path ? e.path.length * 4096 + e.pi : -1);
      if (e.order) mixOrder(e.order);
      else mix(0);
      mix(e.queue.length);
      for (let i = 0; i < e.queue.length; i++) mixOrder(e.queue[i]);
      // The work a villager goes back to. Kept only for a person's villager, and mixed only where there is
      // one, so that a match between bots hashes as it always did.
      if (e.job) { mix(0x10b5eed); mixOrder(e.job); }
    } else {
      // Building.
      mix(e.tx);
      mix(e.ty);
      mix(e.size);
      mix(e.built ? 1 : 0);
      mix(e.solid ? 1 : 0);
      mixF(e.bp);
      mix(e.nb);
      mix(e.nbp);
      mix(e.wk);
      mix(e.tgt);
      mix(e.cap);
      mix(e.capBy);
      mixF(e.rx);
      mixF(e.ry);
      mix(e.rTile);
      mix(e.rId);
      // What a rally point on a resource was set for: only a person sets one, and it is mixed only where set.
      if (e.rRes >= 0) { mix(0x4a11e5); mix(e.rRes); }
      mix(e.stall ? 1 : 0);
      // The stance a building holds for the soldiers it trains. Mixed only where one is set, so that a match
      // in which nobody sets one hashes as it always did.
      if (e.stance !== 0) { mix(0x57a9ce); mix(e.stance); }
      // The units sheltering inside: who they are and what they come out with. They are in no other list.
      // Mixed only where there are some, so that a match in which nobody shelters hashes as it always did.
      if (e.gar.length > 0) {
        mix(0x6a55e7);
        mix(e.gar.length);
        for (const u of e.gar) {
          mix(u.id);
          mix(strHash(u.type));
          mix(u.owner);
          mixF(u.x);
          mixF(u.y);
          mixF(u.hp);
          mix(u.cd);
          mix(u.carry);
          mix(u.carryT);
          mixF(u.gacc);
          mix(u.kills);
          mix(u.rank);
          mix(u.stance);
          if (u.order) mixOrder(u.order);
          else mix(0);
          mix(u.queue.length);
          for (let i = 0; i < u.queue.length; i++) mixOrder(u.queue[i]);
          if (u.job) { mix(0x10b5eed); mixOrder(u.job); }
        }
      }
      mix(e.q.length);
      for (let i = 0; i < e.q.length; i++) {
        const it = e.q[i];
        mix(it.u ? strHash(it.u) : 0);
        mix(it.tech ? strHash(it.tech) : 0);
        mixF(it.p);
        // What was paid for a technology priced by the match (Spies). Mixed only where there is one, so that
        // a match without such an order hashes as it always did.
        if (it.paid) { mix(0x5b1e5); for (let r = 0; r < it.paid.length; r++) mix(it.paid[r]); }
      }
    }
  }
  mix(state.projs.length);
  for (const pr of state.projs) {
    mixF(pr.sx);
    mixF(pr.sy);
    mixF(pr.tx);
    mixF(pr.ty);
    mix(pr.t);
    mix(pr.dur);
    mix(pr.owner);
    mix(pr.srcId);
    mix(strHash(pr.srcType));
    mixF(pr.extra);
    mix(pr.targetId);
    mixF(pr.splash);
  }
  // Market prices.
  if (state.market) for (let i = 0; i < state.market.length; i++) mix(state.market[i]);
  // Resources left on the map (what has been chopped or mined so far).
  const resA = state.map.resA;
  let r = 0x811c9dc5 | 0;
  for (let i = 0; i < resA.length; i++) r = Math.imul(r ^ resA[i], 16777619);
  mix(r);
  return h >>> 0;
}
