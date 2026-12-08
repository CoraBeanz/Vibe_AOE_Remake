// Trial changes to the game's data, by name, for the ladder and the arena: try=name,name.
//
// A balance question is usually "what if this were otherwise?", and the way to ask it is to play the same
// matches both ways. A trial is a named change to the tables the game is played from (UNITS, TECHS and
// FACTIONS in src/sim/defs.ts; the bots' COMPOSITION, ANSWERS and GOLD_RICH in src/sim/ai.ts). It is made in this
// process before any game starts and holds for both sides of every game:
//
//   npx tsx scripts/ladder.ts teams=2v2 sa=infantry sb=archers try=swordhp,foot
//   npx tsx scripts/arena.ts armies infantry@4800 archers@4800 age=2 techs=all counters=1 try=foot
//
// A trial can also be a switch in the bots' code, while a question about it is open (TRY in src/sim/ai.ts):
// such a one can be given to one side of a ladder alone, try=save.A, and then the two sides differ in that
// one thing, which is how to ask whether a change makes a bot better.
//
// Nothing here is part of the game, and src/sim never reads it. When a trial has been decided, its change
// goes into src/sim, with what the matches said in docs/BALANCE.md, or it is dropped; either way its entry
// here is taken out. So this list is what is being asked now, and BALANCE.md is the record.
import { TECHS } from '../src/sim';
import { COMPOSITION, GOLD_RICH, TRY } from '../src/sim/ai';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  /** A change to the tables. A trial without one is a switch in the bots' code (TRY in src/sim/ai.ts), read by its name. */
  apply?: () => void;
}

/** One more effect of an upgrade on the sword line (the militia and what its drills make of it). */
const sword = (tech: string, stat: 'hp' | 'atk' | 'armorM' | 'armorP', add: number) => { TECHS[tech].effects.push({ unit: ['militia'], stat, add }); };

const INFANTRY = 2;
const CITADEL = 2;
const CROWN = 3;

export const TRIALS: Record<string, Trial> = {
  swordhp: {
    what: 'the sword line: Longsword Drill gives 20 health (15 now) and Champion Drill 15 (10 now)',
    apply: () => { sword('longsword', 'hp', 5); sword('champion', 'hp', 5); },
  },
  save: {
    what: 'bots: a kind of soldier the army is short of, and cannot be paid, has its price kept aside (now the cheaper kinds are bought with it, so the dear ones, catapults above all, hardly come)',
  },
  yards: {
    what: 'bots: a second siege yard once the first is busy and food and wood are left over (now one)',
  },
  foot: {
    what: 'bots: the infantry army is foot and engines from the Citadel Age: swords, spearmen, skirmishers and catapults in 3, 2, 2, 1',
    apply: () => {
      COMPOSITION[INFANTRY][CITADEL] = { militia: 3, spearman: 2, skirmisher: 2, catapult: 1 };
      COMPOSITION[INFANTRY][CROWN] = { militia: 3, spearman: 2, skirmisher: 2, catapult: 1 };
    },
  },
  footgold: {
    what: 'bots: a bot whose army is infantry puts gold it has to spare into catapults and lancers (now archers 3, lancers 1)',
    apply: () => { GOLD_RICH[INFANTRY] = { catapult: 2, knight: 1 }; },
  },
};

/** The switches named with a side ("save.A"): which side of a ladder each holds for. */
const sided: Record<string, string> = {};

/**
 * Apply the trials named in `list` ("a,b"), in that order, and return their names. Unknown names are an error.
 * A switch in the bots' code can be given to one side of a ladder alone, "save.A": then the two sides differ
 * in that one thing, which is how to ask whether a change makes a bot better. (A change to the tables holds
 * for everybody: the tables are the game's.)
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

/** Before a game of a ladder: give the switches that were named with a side to the players of that side. */
export function seatTrials(sideOf: string[]): void {
  for (const n in sided) {
    const ids: number[] = [];
    sideOf.forEach((sd, i) => { if (sd === sided[n]) ids.push(i); });
    TRY[n] = ids;
  }
}
