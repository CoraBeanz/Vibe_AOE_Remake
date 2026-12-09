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
// bonus at all, and the bots' three armies there with outriders and lancers written into KF_MIX. So were the
// two ends of the default match ("The two ends: Thornwood and the Stormriders"): each of Thornwood's bonuses
// out and a part off, and two candidates for the Stormriders, of which the cheaper lancer went in: at 15%
// less first, and at 13% once the game with 15% built in had been set against all three other factions at
// once and the Stormriders had come out first. So play a candidate against all four before it is built in.
//
// A trial can also change nothing that matters. One that moves a bonus by a hair leaves a faction as strong
// as it was and makes every match another match, so the same ladder with it is a second draw of the same
// question on the same maps, and says how much of a figure is the luck of its set (the same section):
//
//     again: {
//       what: 'Thornwood as it is, played again: wood gathering +15.01%',
//       apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.p === 'gather1') e.mul = 1.1501; },
//     },
import { TRY } from '../src/sim/ai';
import { FACTIONS } from '../src/sim/defs';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  /** A change to the tables. A trial without one is a switch in the bots' code (TRY in src/sim/ai.ts), read there by its name. */
  apply?: () => void;
}

/** What is being asked now: Valemark, the last of the four factions by a little (roadmap item 13, "Left" 3). */
export const TRIALS: Record<string, Trial> = {
  vsame: {
    what: 'Valemark as it is, played again: houses and watchtowers go up 39.99% faster',
    apply: () => { for (const e of FACTIONS.valemark.effects) if (e.stat === 'time') e.mul = 0.6001; },
  },
  vsame2: {
    what: 'Valemark as it is, played a third time: houses and watchtowers go up 40.01% faster',
    apply: () => { for (const e of FACTIONS.valemark.effects) if (e.stat === 'time') e.mul = 0.5999; },
  },
  nohp: {
    what: "Valemark: infantry has everybody's health",
    apply: () => { FACTIONS.valemark.effects = FACTIONS.valemark.effects.filter((e) => e.stat !== 'hp'); },
  },
  nofarm: {
    what: "Valemark: farms cost what everybody pays",
    apply: () => { FACTIONS.valemark.effects = FACTIONS.valemark.effects.filter((e) => e.stat !== 'cost'); },
  },
  nobuild: {
    what: "Valemark: houses and watchtowers go up at everybody's pace",
    apply: () => { FACTIONS.valemark.effects = FACTIONS.valemark.effects.filter((e) => e.stat !== 'time'); },
  },
  hp20: {
    what: 'Valemark: infantry has 20% more health, where it is 15%',
    apply: () => { for (const e of FACTIONS.valemark.effects) if (e.stat === 'hp') e.mul = 1.2; },
  },
  farms5: {
    what: 'Valemark: farms yield 5% faster',
    apply: () => { FACTIONS.valemark.effects.push({ p: 'farm', mul: 1.05 }); },
  },
  farms10: {
    what: 'Valemark: farms yield 10% faster',
    apply: () => { FACTIONS.valemark.effects.push({ p: 'farm', mul: 1.1 }); },
  },
  footcost: {
    what: 'Valemark: infantry costs 10% less',
    apply: () => { FACTIONS.valemark.effects.push({ cls: ['infantry'], stat: 'cost', mul: 0.9 }); },
  },
  hp18: {
    what: 'Valemark: infantry has 18% more health, where it is 15%',
    apply: () => { for (const e of FACTIONS.valemark.effects) if (e.stat === 'hp') e.mul = 1.18; },
  },
  farm35: {
    what: 'Valemark: farms cost 35% less, where it is 30% (39 wood, where it is 42)',
    apply: () => { for (const e of FACTIONS.valemark.effects) if (e.stat === 'cost') e.mul = 0.65; },
  },
  farm40: {
    what: 'Valemark: farms cost 40% less, where it is 30% (36 wood, where it is 42)',
    apply: () => { for (const e of FACTIONS.valemark.effects) if (e.stat === 'cost') e.mul = 0.6; },
  },
  farm33: {
    what: 'Valemark: farms cost a third less, where it is 30% (40 wood, where it is 42)',
    apply: () => { for (const e of FACTIONS.valemark.effects) if (e.stat === 'cost') e.mul = 2 / 3; },
  },
  farms2: {
    what: 'Valemark: farms yield 2% faster',
    apply: () => { FACTIONS.valemark.effects.push({ p: 'farm', mul: 1.02 }); },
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
