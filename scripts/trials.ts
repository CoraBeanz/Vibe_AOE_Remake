// Trial changes to the game, by name, for the ladder and the arena: try=name,name.
//
// A balance question is usually "what if this were otherwise?", and the way to ask it is to play the same
// matches both ways. A trial is a named change of one of two kinds:
//
// - A change to the tables the game is played from (UNITS, TECHS and FACTIONS in src/sim/defs.ts; the bots'
//   COMPOSITION, PRODUCTION, ANSWERS, GOLD_RICH and LEVELS in src/sim/ai.ts), made by its `apply` in this
//   process before any game starts. It holds for both sides of every game: the tables are the game's.
//
//     lancers: {
//       what: 'bots: the infantry army is a quarter lancers from the Citadel Age',
//       apply: () => { COMPOSITION[2][2] = { militia: 3, spearman: 1.5, knight: 2, catapult: 0.6 }; },
//     },
//     ridercost: {
//       what: 'Stormriders: lancers cost a tenth less',
//       apply: () => { FACTIONS.stormriders.effects.push({ unit: ['knight'], stat: 'cost', mul: 0.9 }); },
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
//   npx tsx scripts/ladder.ts teams=1v1 games=360 fa=stormriders fb=cycle try=ridercost,vilspeed
//
// The last line is how a faction is measured: side A leads it in every game and side B each other faction
// in turn, so no game is played that the trial cannot change, and side A's share is the faction's.
//
// Nothing here is part of the game, and src/sim never reads this file. When a trial has been decided, its
// change goes into src/sim (and a switch is taken out of the code), with what the matches said in
// docs/BALANCE.md, or it is dropped; either way its entry here is taken out. So this list is what is being
// asked now, and BALANCE.md is the record. The armies of the bots were levelled this way ("The armies"), the
// Stormriders were given the two bonuses that brought them into the field ("The Stormriders"), a switch of
// this kind found that bots took a soldier for what its owner had paid (the same section), and a number in
// the table of levels, tried at four values, is how a Brutal bot came to hit and run with a handful of its
// shooters and no more ("The armies between Brutal bots").
import { LEVELS, TRY } from '../src/sim/ai';
import { FACTIONS } from '../src/sim/defs';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  /** A change to the tables. A trial without one is a switch in the bots' code (TRY in src/sim/ai.ts), read there by its name. */
  apply?: () => void;
}

/** One of the Solari League's three bonuses taken out: the player-level modifier of that name. */
const solariWithout = (p: string) => (): void => {
  FACTIONS.solari.effects = FACTIONS.solari.effects.filter((e) => e.p !== p);
};
/** Brutal's row of the levels, with some of its numbers set to what Hard has. */
const brutal = (as: Partial<NonNullable<(typeof LEVELS)[number]>>) => (): void => { Object.assign(LEVELS[4]!, as); };

/**
 * What is being asked now (roadmap item 13; docs/BALANCE.md, "The Stormriders" and "The armies between Brutal
 * bots", both under "Left open").
 *
 * The Solari League wins 60 duels in a hundred between Hard bots and 54 2v2s. Which of its three bonuses
 * carries that? Each is taken out in turn and played beside the game as it is, the League against each of
 * the other three:
 *   npx tsx scripts/ladder.ts teams=1v1 a=3 b=3 games=360 seed=29000 fa=solari fb=cycle try=nogold
 *
 * Between Brutal bots the infantry army wins 40 2v2s in a hundred against the riders' army, where Hard bots
 * have 50, and it is not the shooters' hit and run. What else sets Brutal apart from Hard is numbers in its
 * row of LEVELS; each group of them is set to Hard's in turn:
 *   npx tsx scripts/ladder.ts teams=2v2 a=4 b=4 games=256 seed=28000 sa=infantry sb=riders try=recall0
 */
export const TRIALS: Record<string, Trial> = {
  nogold: { what: 'Solari League: no bonus to gold mining (it is +15%)', apply: solariWithout('gather2') },
  notech: { what: 'Solari League: technologies at their full price (they cost 15% less)', apply: solariWithout('techCost') },
  noage: { what: 'Solari League: an age takes as long as anybody\'s (it is 15% faster)', apply: solariWithout('ageTime') },
  recall0: { what: 'bots: a Brutal bot does not call its army home to defend (as Hard)', apply: brutal({ recall: 0 }) },
  judge1: { what: 'bots: a Brutal bot sets out with an army worth the enemy\'s (it wants a quarter more; as Hard)', apply: brutal({ judge: 1 }) },
  hardeco: {
    what: 'bots: a Brutal bot has the economy of a Hard one (68 villagers, its ages at Hard\'s counts, Hard\'s halls)',
    apply: brutal({ vils: 68, ageVils: [16, 27, 42], halls: [1, 1, 2, 2] }),
  },
  hardarmy: {
    what: 'bots: a Brutal bot has the army of a Hard one (first attack, growth, size and buildings to train from)',
    apply: brutal({ armyFirst: 12, armyGrow: 8, armyMax: 90, firstAttack: 360, prod: 4 }),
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
