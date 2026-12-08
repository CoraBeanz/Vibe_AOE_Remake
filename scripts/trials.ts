// Trial changes to the game, by name, for the ladder and the arena: try=name,name.
//
// A balance question is usually "what if this were otherwise?", and the way to ask it is to play the same
// matches both ways. A trial is a named change of one of two kinds:
//
// - A change to the tables the game is played from (UNITS, TECHS and FACTIONS in src/sim/defs.ts; the bots'
//   COMPOSITION, PRODUCTION, ANSWERS and GOLD_RICH in src/sim/ai.ts), made by its `apply` in this process
//   before any game starts. It holds for both sides of every game: the tables are the game's.
//
//     lancers: {
//       what: 'bots: the infantry army is a quarter lancers from the Citadel Age',
//       apply: () => { COMPOSITION[2][2] = { militia: 3, spearman: 1.5, knight: 2, catapult: 0.6 }; },
//     },
//
// - A switch in the bots' code: an entry with no `apply`, for a change that sits behind
//   `tryOn('name', p.id)` in src/sim/ai.ts while it is being measured. A switch can be given to one side of
//   a ladder alone, try=name.A: with the two sides the same in all else (sa=archers sb=archers), the ladder
//   then says whether the change makes a bot better, which no ladder between two changed sides can.
//
//   npx tsx scripts/ladder.ts teams=2v2 sa=infantry sb=archers try=lancers
//   npx tsx scripts/ladder.ts teams=2v2 sa=archers sb=archers try=save.A
//   npx tsx scripts/arena.ts armies infantry@4800 archers@4800 age=2 techs=all counters=1 try=lancers
//
// Nothing here is part of the game, and src/sim never reads this file. When a trial has been decided, its
// change goes into src/sim (and a switch is taken out of the code), with what the matches said in
// docs/BALANCE.md, or it is dropped; either way its entry here is taken out. So this list is what is being
// asked now, and BALANCE.md is the record. The armies of the bots were levelled this way ("The armies").
import { TRY } from '../src/sim/ai';
import { Effect, FACTIONS } from '../src/sim/defs';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  /** A change to the tables. A trial without one is a switch in the bots' code (TRY in src/sim/ai.ts), read there by its name. */
  apply?: () => void;
}

/** The Stormriders' bonuses, which the trials below add to or change. */
const riders = (): Effect[] => FACTIONS.stormriders.effects;

/**
 * What is being asked now: what would bring the Stormriders level with the other three factions (roadmap
 * item 13; docs/BALANCE.md, "The factions, with the armies level": they win 29 duels in a hundred and 41
 * 2v2s). Each is one bonus, added to the three they have or in place of one of them, to be played in duels
 * and in 2v2s beside the game as it is:
 *   npx tsx scripts/ladder.ts teams=1v1 a=3 b=3 games=360 seed=23500 fa=cycle fb=cycle try=ridertrain
 */
export const TRIALS: Record<string, Trial> = {
  speed10: {
    what: 'Stormriders: cavalry is 10% faster (it is 5%, and was 10% until pass one)',
    apply: () => { for (const e of riders()) if (e.stat === 'speed') e.mul = 1.1; },
  },
  ridertrain: {
    what: 'Stormriders: outriders and lancers train in four fifths of the time, as Thornwood\'s archers do',
    apply: () => { riders().push({ unit: ['scout', 'knight'], stat: 'time', mul: 0.8 }); },
  },
  vilspeed: {
    what: 'Stormriders: villagers walk 10% faster',
    apply: () => { riders().push({ unit: ['villager'], stat: 'speed', mul: 1.1 }); },
  },
  cavhp: {
    what: 'Stormriders: cavalry has 10% more health',
    apply: () => { riders().push({ cls: ['cavalry'], stat: 'hp', mul: 1.1 }); },
  },
  ridercost: {
    what: 'Stormriders: lancers cost a tenth less',
    apply: () => { riders().push({ unit: ['knight'], stat: 'cost', mul: 0.9 }); },
  },
  farm10: {
    what: 'Stormriders: farms yield 10% faster',
    apply: () => { riders().push({ p: 'farm', mul: 1.1 }); },
  },
};

/** The switches named with a side ("save.A"): which side of a ladder each holds for. */
const sided: Record<string, string> = {};

/**
 * Apply the trials named in `list` ("a,b.A"), in that order, and return the names as they were given. Unknown
 * names are an error. A switch in the bots' code can be given to one side of a ladder alone, "name.A" or
 * "name.B"; a change to the tables cannot.
 */
export function applyTrials(list: string | undefined): string[] {
  const names = (list ?? '').split(',').filter((n) => n !== '');
  for (const full of names) {
    const [n, side] = full.split('.');
    if (!Object.hasOwn(TRIALS, n)) throw new Error(`try=: no trial "${n}" (scripts/trials.ts has ${Object.keys(TRIALS).join(', ') || 'none'})`);
    const t = TRIALS[n];
    if (t.apply) {
      if (side) throw new Error(`try=: "${n}" changes the game's tables, which are the same for both sides`);
      t.apply();
    } else if (side) {
      if (side !== 'A' && side !== 'B') throw new Error(`try=: a side is A or B, as in ${n}.A`);
      sided[n] = side;
      TRY[n] = [];
    } else TRY[n] = [-1];
  }
  return names;
}

/** What a trial changes, for a name as it was given ("name" or "name.A"). */
export function trialText(full: string): string {
  const [n, side] = full.split('.');
  return `${TRIALS[n].what}${side ? ` (for the bots of side ${side} only)` : ''}`;
}

/** Before a game of a ladder: give the switches that were named with a side to the players of that side. */
export function seatTrials(sideOf: string[]): void {
  for (const n in sided) {
    const ids: number[] = [];
    sideOf.forEach((sd, i) => { if (sd === sided[n]) ids.push(i); });
    TRY[n] = ids;
  }
}
