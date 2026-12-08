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
import { COMPOSITION, GOLD_RICH, PRODUCTION, TRY } from '../src/sim/ai';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  /** A change to the tables. A trial without one is a switch in the bots' code (TRY in src/sim/ai.ts), read by its name. */
  apply?: () => void;
}

/** One more effect of an upgrade on the sword line (the militia and what its drills make of it). */
const sword = (tech: string, stat: 'hp' | 'atk' | 'armorM' | 'armorP', add: number) => { TECHS[tech].effects.push({ unit: ['militia'], stat, add }); };

const ARCHERS = 0;
const INFANTRY = 2;
const BANNER = 1;
const CITADEL = 2;
const CROWN = 3;

export const TRIALS: Record<string, Trial> = {
  swordhp: {
    what: 'the sword line: Longsword Drill gives 20 health (15 now) and Champion Drill 15 (10 now)',
    apply: () => { sword('longsword', 'hp', 5); sword('champion', 'hp', 5); },
  },
  save: {
    what: 'bots: a kind of soldier the army is short of, and cannot be paid, has its price kept aside (now the cheaper kinds are bought with it, so an army follows what a bot can pay and not its plan)',
  },
  build: {
    what: 'bots: one more building of the kind that trains what the army is most short of, when all of that kind are busy (now more of the style\'s first building, then its second, then its third)',
  },
  foot: {
    what: 'bots: the infantry army is foot and engines from the Citadel Age: swords, spearmen, skirmishers and catapults in 3, 2, 2, 1; gold to spare goes into catapults and lancers',
    apply: () => {
      COMPOSITION[INFANTRY][CITADEL] = { militia: 3, spearman: 2, skirmisher: 2, catapult: 1 };
      COMPOSITION[INFANTRY][CROWN] = { militia: 3, spearman: 2, skirmisher: 2, catapult: 1 };
      GOLD_RICH[INFANTRY] = { catapult: 2, knight: 1 };
    },
  },
  lancers: {
    what: 'bots: the infantry army is swords, spears and lancers: its stable comes before its range, a quarter of it is lancers from the Citadel Age, and gold to spare goes into lancers first',
    apply: () => {
      PRODUCTION[INFANTRY] = ['barracks', 'stable', 'range'];
      COMPOSITION[INFANTRY][BANNER] = { militia: 2.5, spearman: 1.5 };
      COMPOSITION[INFANTRY][CITADEL] = { militia: 3, spearman: 1.5, knight: 2, skirmisher: 0.5, catapult: 0.6 };
      COMPOSITION[INFANTRY][CROWN] = { militia: 3.5, spearman: 1.5, knight: 2.5, skirmisher: 0.5, catapult: 0.8 };
      GOLD_RICH[INFANTRY] = { knight: 2, archer: 1 };
    },
  },
  spears: {
    what: 'bots: the archers\' army is archers behind spears: its barracks come before its stable, it has a third of the lancers, and gold to spare goes into archers alone',
    apply: () => {
      PRODUCTION[ARCHERS] = ['range', 'barracks', 'stable'];
      COMPOSITION[ARCHERS][CITADEL] = { archer: 4, spearman: 2, skirmisher: 1, knight: 0.5, catapult: 0.6 };
      COMPOSITION[ARCHERS][CROWN] = { archer: 4, spearman: 2, skirmisher: 1, knight: 0.7, catapult: 0.8 };
      GOLD_RICH[ARCHERS] = { archer: 3 };
    },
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
