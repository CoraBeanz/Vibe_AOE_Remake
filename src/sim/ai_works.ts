// What a bot does at its Forge and its Guildhall in a Keepfall match
// (keepfall_works.ts): it researches there, as a player does, because no age
// hands those technologies out. Called once a decision from thinkKeepfall()
// in ai_keepfall.ts; a regent researches too, since what it leaves undone its
// player comes back to.
//
// Research costs nothing but a building's time, so there is nothing to weigh
// but the order. A building that stands idle is given the technology, of the
// ones open to it, that the bot's soldiers get most out of: the value of the
// soldiers it makes better (worthOf()), so that an army of archers has its
// arrows before its barding. What makes no soldier better (stone for the
// keep, arrows from its walls) is taken in the order of the building's list.
// One technology at a time and none queued behind it: the next choice is made
// when the building is free, by the army the bot has then.
//
// Easy does it badly, which is its part: the Forge alone and never the
// Guildhall, in the order of the list whatever its army is, and it lets the
// Forge stand idle for a good while between two technologies.
//
// Like all bot code it acts only through commands and holds no memory.

import { K_BUILDING, K_UNIT } from './constants';
import type { AIState, Level } from './ai';
import { worthOf } from './ai_worth';
import { applyCommand } from './commands';
import { TECHS, UNITS } from './defs';
import type { Effect } from './defs';
import { isWork, openResearch } from './keepfall_works';
import type { Entity, GameState, Player } from './state';

/** Easy starts a technology only on every so many of its decisions (about fifty seconds at its beat). */
const EASY_EVERY = 25;
/** What a technology that only sets a flag is counted as: the value of the soldiers of these classes. */
const FLAG_FOR: Record<string, string[]> = { leadingShots: ['archer'] };

/** Does effect `e` change a number of unit type `type`? */
function touches(e: Effect, type: string): boolean {
  if (e.unit && e.unit.indexOf(type) >= 0) return true;
  const cls = e.flag ? FLAG_FOR[e.flag] : e.cls;
  if (!cls) return false;
  const own = UNITS[type].classes;
  for (let i = 0; i < cls.length; i++) if (own.indexOf(cls[i]) >= 0) return true;
  return false;
}

/**
 * What technology `key` is worth to an army that has `have` (value by unit type): the value of the soldiers
 * at least one of its effects makes better.
 */
export function techWorth(key: string, have: Record<string, number>): number {
  const t = TECHS[key];
  let sum = 0;
  for (const type in have) {
    if (!UNITS[type]) continue;
    for (const e of t.effects) {
      if ((e.stat || e.flag) && touches(e, type)) { sum += have[type]; break; }
    }
  }
  return sum;
}

export function worksDuty(state: GameState, p: Player, ai: AIState, lv: Level): void {
  const pid = p.id;
  const works: Entity[] = [];
  const have: Record<string, number> = {};
  for (const e of state.ents) {
    if (e.dead || e.owner !== pid) continue;
    if (e.k === K_BUILDING) {
      if (e.built && isWork(e.type)) works.push(e);
    } else if (e.k === K_UNIT && !UNITS[e.type].canGather) {
      have[e.type] = (have[e.type] ?? 0) + worthOf(state, e);
    }
  }
  const easy = !lv.upgrades;
  if (easy && ai.n % EASY_EVERY !== 0) return;
  works.sort((a, b) => a.id - b.id);
  for (const b of works) {
    if (b.q.length > 0) continue;
    if (easy && b.type !== 'forge') continue;
    const open = openResearch(state, b);
    if (open.length === 0) continue;
    let pick = open[0];
    if (!easy) {
      // The technology the army gets most out of; between equals, the earlier on the building's list.
      let best = -1;
      for (const key of open) {
        const v = techWorth(key, have);
        if (v > best) { best = v; pick = key; }
      }
    }
    applyCommand(state, pid, { t: 'research', id: b.id, tech: pick });
  }
}
