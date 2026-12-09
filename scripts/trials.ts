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
// asked now, and BALANCE.md is the record. The armies of the bots were levelled this way ("The armies"), and
// the Stormriders were given the two bonuses that brought them level with the other factions ("The
// Stormriders").
import { TRY } from '../src/sim/ai';
import { FACTIONS } from '../src/sim/defs';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  /** A change to the tables. A trial without one is a switch in the bots' code (TRY in src/sim/ai.ts), read there by its name. */
  apply?: () => void;
}

/**
 * What is being asked now. Bots take a soldier for the price of its kind since they stopped taking it for
 * what its owner paid (src/sim/ai_worth.ts), and every earlier figure on the Stormriders was played by bots
 * that took their riders for too little. So the faction is measured again, and beside it the faction as it
 * was before its two new bonuses, to say what the two are worth between bots that judge an army truly.
 */
export const TRIALS: Record<string, Trial> = {
  oldriders: {
    what: 'Stormriders: as they were before their two new bonuses (lancers at the full price, villagers at the common pace)',
    apply: () => {
      const f = FACTIONS.stormriders;
      f.effects = f.effects.filter((e) => !(e.stat === 'cost' && e.unit?.[0] === 'knight') && !(e.stat === 'speed' && e.unit?.[0] === 'villager'));
    },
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
