// Trial changes to the game's data, by name, for the ladder and the arena: try=name,name.
//
// A balance question is usually "what if this were otherwise?", and the way to ask it is to play the same
// matches both ways. A trial is a named change to the tables the game is played from (UNITS, TECHS and
// FACTIONS in src/sim/defs.ts; the bots' COMPOSITION, ANSWERS and GOLD_RICH in src/sim/ai.ts). It is made in this
// process before any game starts and holds for both sides of every game:
//
//   npx tsx scripts/ladder.ts teams=2v2 sa=infantry sb=archers try=swordhp,heavy
//   npx tsx scripts/arena.ts armies infantry@4800 archers@4800 age=2 techs=all counters=1 try=heavy
//
// Nothing here is part of the game, and src/sim never reads it. When a trial has been decided, its change
// goes into src/sim, with what the matches said in docs/BALANCE.md, or it is dropped; either way its entry
// here is taken out. So this list is what is being asked now, and BALANCE.md is the record.
import { TECHS } from '../src/sim';
import { COMPOSITION, GOLD_RICH } from '../src/sim/ai';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  apply: () => void;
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
  swordhp2: {
    what: 'the sword line: Longsword Drill gives 25 health (15 now) and Champion Drill 20 (10 now)',
    apply: () => { sword('longsword', 'hp', 10); sword('champion', 'hp', 10); },
  },
  heavy: {
    what: 'bots: the infantry army has more lancers (a fifth of it, as the archers\' army has) and a spear line beside its swords',
    apply: () => {
      COMPOSITION[INFANTRY][CITADEL] = { militia: 4, knight: 1.5, archer: 1.5, spearman: 1, catapult: 0.6 };
      COMPOSITION[INFANTRY][CROWN] = { militia: 5, knight: 2, archer: 2, spearman: 1, catapult: 0.8 };
    },
  },
  goldk: {
    what: 'bots: a bot whose army is infantry puts gold it has to spare into lancers first (lancers 2, archers 1.5; now archers 3, lancers 1)',
    apply: () => { GOLD_RICH[INFANTRY] = { knight: 2, archer: 1.5 }; },
  },
  siege: {
    what: 'bots: the infantry army has twice the catapults',
    apply: () => {
      COMPOSITION[INFANTRY][CITADEL] = { ...COMPOSITION[INFANTRY][CITADEL], catapult: 1.2 };
      COMPOSITION[INFANTRY][CROWN] = { ...COMPOSITION[INFANTRY][CROWN], catapult: 1.6 };
    },
  },
};

/** Apply the trials named in `list` ("a,b"), in that order, and return their names. Unknown names are an error. */
export function applyTrials(list: string | undefined): string[] {
  const names = (list ?? '').split(',').filter((n) => n !== '');
  for (const n of names) {
    if (!Object.hasOwn(TRIALS, n)) throw new Error(`try=: no trial "${n}" (scripts/trials.ts has ${Object.keys(TRIALS).join(', ') || 'none'})`);
    TRIALS[n].apply();
  }
  return names;
}
