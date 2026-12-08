// Trial changes to the game's data, by name, for the ladder and the arena: try=name,name.
//
// A balance question is usually "what if this were otherwise?", and the way to ask it is to play the same
// matches both ways. A trial is a named change to the tables the game is played from (UNITS, TECHS and
// FACTIONS in src/sim/defs.ts; the bots' COMPOSITION and ANSWERS in src/sim/ai.ts). It is made in this
// process before any game starts and holds for both sides of every game:
//
//   npx tsx scripts/ladder.ts teams=2v2 sa=infantry sb=archers try=foot
//   npx tsx scripts/arena.ts armies infantry@4800 archers@4800 age=2 techs=all counters=1 try=foot,value
//
// Nothing here is part of the game, and src/sim never reads it. When a trial has been decided, its change
// goes into src/sim, with what the matches said in docs/BALANCE.md, or it is dropped; either way its entry
// here is taken out. So this list is what is being asked now, and BALANCE.md is the record.
import { TECHS } from '../src/sim';
import { ANSWERS, COMPOSITION, TRY } from '../src/sim/ai';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  apply: () => void;
}

/** One more effect of an upgrade on the sword line (the militia and what its drills make of it). */
const sword = (tech: string, stat: 'hp' | 'atk' | 'armorM' | 'armorP', add: number) => { TECHS[tech].effects.push({ unit: ['militia'], stat, add }); };

const RIDERS = 1;
const INFANTRY = 2;
const CITADEL = 2;
const CROWN = 3;

export const TRIALS: Record<string, Trial> = {
  value: {
    what: 'bots: an answer to the enemy\'s army counts what the enemy spent, not heads; skirmishers are not counted as archers; and the answers grow with the share (spearmen from 15 to 45 in a hundred of riders, skirmishers from 15 to 40 of archers, archers from 30 to 60 of infantry)',
    apply: () => {
      TRY.value = true;
      for (const a of ANSWERS) {
        if (a.cls === 'cavalry') { a.over = 0.15; a.full = 0.45; }
        if (a.cls === 'archer') { a.over = 0.15; a.full = 0.4; }
        if (a.cls === 'infantry') { a.over = 0.3; a.full = 0.6; }
      }
    },
  },
  stable: {
    what: 'bots: a bot whose army is infantry builds stables from the Citadel Age (its army asks for lancers, and it never had a stable to train them in)',
    apply: () => { TRY.stable = true; },
  },
  pace: {
    what: 'bots: an attack wave keeps together on the way, at the pace of its slowest soldier or engine',
    apply: () => { TRY.pace = true; },
  },
  pikes: {
    what: 'bots: the infantry army has a spear line from the Citadel Age (a fifth of it), for the lancers it meets',
    apply: () => {
      COMPOSITION[INFANTRY][CITADEL] = { militia: 3, spearman: 1.5, archer: 1.5, knight: 1, catapult: 0.6 };
      COMPOSITION[INFANTRY][CROWN] = { militia: 4, spearman: 2, archer: 2, knight: 1, catapult: 0.8 };
    },
  },
  foot: {
    what: 'bots: the infantry army is all on foot from the Citadel Age, with a spear line and more catapults, and without the lancers it never had a stable for',
    apply: () => {
      COMPOSITION[INFANTRY][CITADEL] = { militia: 3, spearman: 2, skirmisher: 1, archer: 1, catapult: 1 };
      COMPOSITION[INFANTRY][CROWN] = { militia: 4, spearman: 2.5, skirmisher: 1, archer: 1.5, catapult: 1.4 };
    },
  },
  swordhp: {
    what: 'the sword line: Longsword Drill gives 20 health (15 now) and Champion Drill 15 (10 now)',
    apply: () => { sword('longsword', 'hp', 5); sword('champion', 'hp', 5); },
  },
  swordhp2: {
    what: 'the sword line: Longsword Drill gives 25 health (15 now) and Champion Drill 20 (10 now)',
    apply: () => { sword('longsword', 'hp', 10); sword('champion', 'hp', 10); },
  },
  swordam: {
    what: 'the sword line: Longsword Drill gives 2 armour against blades and lances (1 now)',
    apply: () => { sword('longsword', 'armorM', 1); },
  },
  lances: {
    what: 'bots: the riders\' army has swords from the Citadel Age (a fifth of it), for the spearmen it meets',
    apply: () => {
      COMPOSITION[RIDERS][CITADEL] = { knight: 4, militia: 1.5, archer: 1.5, catapult: 0.4 };
      COMPOSITION[RIDERS][CROWN] = { knight: 5, militia: 2, archer: 2, catapult: 0.6 };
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
