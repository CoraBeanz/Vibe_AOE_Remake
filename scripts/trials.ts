// Trial changes to the game, by name, for the ladder and the arena: try=name,name.
//
// A balance question is usually "what if this were otherwise?", and the way to ask it is to play the same
// matches both ways. A trial is a named change of one of two kinds:
//
// - A change to the tables the game is played from (UNITS, TECHS and FACTIONS in src/sim/defs.ts; the bots'
//   COMPOSITION, PRODUCTION, ANSWERS, GOLD_RICH and LEVELS in src/sim/ai.ts, and KF_MIX, their armies in
//   Keepfall, in src/sim/ai_keepfall.ts), made by its `apply` in this process before any game starts. It
//   holds for both sides of every game: the tables are the game's.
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
// this kind found that bots took a soldier for what its owner had paid (the same section), a number in the
// table of levels, tried at four values, is how a Brutal bot came to hit and run with a handful of its
// shooters and no more ("The armies between Brutal bots"), and a faction that was ahead of the others came
// level by a third off one bonus, after each of its three had been taken out in turn to see what it was
// worth ("The Solari League"). A trial can also put back what was changed: `oldgold`, the League's gold
// bonus as it was, played the old game on the maps of the new one. And Keepfall's factions and armies were
// asked this way ("Keepfall's factions and armies"): Valemark's health at five values, every faction with no
// bonus at all, and the bots' three armies there with outriders and lancers written into KF_MIX.
import { TRY } from '../src/sim/ai';
import { FACTIONS } from '../src/sim/defs';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  /** A change to the tables. A trial without one is a switch in the bots' code (TRY in src/sim/ai.ts), read there by its name. */
  apply?: () => void;
}

/**
 * What is being asked now: the two ends of the field in the default match (docs/ROADMAP.md, item 13). What each
 * of Thornwood's three bonuses is worth (one taken out), a part off each of them, and candidates for the
 * Stormriders; for `fa=thornwood fb=cycle` and `fa=stormriders fb=cycle` beside the same line without the trial.
 * The four `same` trials play an end as it is once more: a hair's change to one bonus changes no strength and
 * every game, so the ladder is a second draw of the same question on the same maps, and says how much of a
 * figure is the luck of its set.
 */
export const TRIALS: Record<string, Trial> = {
  nowood: {
    what: "Thornwood: wood is gathered at everybody's pace",
    apply: () => { FACTIONS.thornwood.effects = FACTIONS.thornwood.effects.filter((e) => e.p !== 'gather1'); },
  },
  notrain: {
    what: "Thornwood: archers and skirmishers train at everybody's pace",
    apply: () => { FACTIONS.thornwood.effects = FACTIONS.thornwood.effects.filter((e) => e.stat !== 'time'); },
  },
  norange: {
    what: "Thornwood: archers have everybody's range in every age",
    apply: () => { FACTIONS.thornwood.effects = FACTIONS.thornwood.effects.filter((e) => e.stat !== 'range'); },
  },
  wood10: {
    what: 'Thornwood: wood gathering +10%, where it is +15%',
    apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.p === 'gather1') e.mul = 1.1; },
  },
  wood13: {
    what: 'Thornwood: wood gathering +13%, where it is +15%',
    apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.p === 'gather1') e.mul = 1.13; },
  },
  wood14: {
    what: 'Thornwood: wood gathering +14%, where it is +15%',
    apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.p === 'gather1') e.mul = 1.14; },
  },
  wood12: {
    what: 'Thornwood: wood gathering +12%, where it is +15%',
    apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.p === 'gather1') e.mul = 1.12; },
  },
  tsame: {
    what: 'Thornwood as it is, played again: wood gathering +15.01%, which changes no strength and every game',
    apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.p === 'gather1') e.mul = 1.1501; },
  },
  tsame2: {
    what: 'Thornwood as it is, played a third time: wood gathering +14.99%',
    apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.p === 'gather1') e.mul = 1.1499; },
  },
  ssame: {
    what: 'The Stormriders as they are, played again: villagers walk 10.01% faster, which changes no strength and every game',
    apply: () => { for (const e of FACTIONS.stormriders.effects) if (e.stat === 'speed' && e.unit?.[0] === 'villager') e.mul = 1.1001; },
  },
  ssame2: {
    what: 'The Stormriders as they are, played a third time: villagers walk 9.99% faster',
    apply: () => { for (const e of FACTIONS.stormriders.effects) if (e.stat === 'speed' && e.unit?.[0] === 'villager') e.mul = 1.0999; },
  },
  train10: {
    what: 'Thornwood: archers and skirmishers train 10% faster, where it is 20%',
    apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.stat === 'time') e.mul = 0.9; },
  },
  range3: {
    what: 'Thornwood: the tile of range from the Crown Age, where it is the Citadel Age',
    apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.stat === 'range') e.minAge = 3; },
  },
  lancer15: {
    what: 'Stormriders: lancers cost 15% less, where it is 10%',
    apply: () => { for (const e of FACTIONS.stormriders.effects) if (e.stat === 'cost' && e.unit?.[0] === 'knight') e.mul = 0.85; },
  },
  lancer20: {
    what: 'Stormriders: lancers cost 20% less, where it is 10%',
    apply: () => { for (const e of FACTIONS.stormriders.effects) if (e.stat === 'cost' && e.unit?.[0] === 'knight') e.mul = 0.8; },
  },
  cavhp5: {
    what: 'Stormriders: cavalry has 5% more health',
    apply: () => { FACTIONS.stormriders.effects.push({ cls: ['cavalry'], stat: 'hp', mul: 1.05 }); },
  },
  cavhp10: {
    what: 'Stormriders: cavalry has 10% more health',
    apply: () => { FACTIONS.stormriders.effects.push({ cls: ['cavalry'], stat: 'hp', mul: 1.1 }); },
  },
  vil15: {
    what: 'Stormriders: villagers walk 15% faster, where it is 10%',
    apply: () => { for (const e of FACTIONS.stormriders.effects) if (e.stat === 'speed' && e.unit?.[0] === 'villager') e.mul = 1.15; },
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
