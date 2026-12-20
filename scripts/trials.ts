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
// Valemark, the last of the four by a little, was asked the same way ("Valemark"): each of its bonuses out,
// more health for its infantry, farms that yield faster, and its farm at four prices, of which a third less
// went in once 35% less had put it first of the four in the default match. And a trial can say no. A switch
// that let a bot weigh the map when it picks its army, with a table of what each kind of map is worth to
// each of the three armies written by two more entries at two strengths, was played for one side alone and
// for every bot: the side that weighed the map won no more, more forest games had no winner within the hour,
// and the switch and its table were taken out again ("The map and the army a bot picks"). And a switch can
// ask what a habit costs between bots when what it is for lies elsewhere. A bot that guards its town
// (soldiers at home on the defensive stance, a picket for what is no real attack) cannot have its army led
// about by a player's rider, and bots do not lead each other about; so the switch was given to one side of
// every match to see that the habit loses a bot nothing. In 3,360 matches the side that had it won 55 duels
// in a hundred and half of the team games, and it went in for every bot from Medium up ("The guard of a
// bot's town").
//
// A trial can also change nothing that matters. One that moves a bonus by a hair leaves a faction as strong
// as it was and makes every match another match, so the same ladder with it is a second draw of the same
// question on the same maps, and says how much of a figure is the luck of its set (the same section):
//
//     again: {
//       what: 'Thornwood as it is, played again: wood gathering +15.01%',
//       apply: () => { for (const e of FACTIONS.thornwood.effects) if (e.p === 'gather1') e.mul = 1.1501; },
//     },
import { TECHS, UNITS } from '../src/sim';
import { COMPOSITION, TRY } from '../src/sim/ai';

export interface Trial {
  /** One line: what is changed. */
  what: string;
  /** A change to the tables. A trial without one is a switch in the bots' code (TRY in src/sim/ai.ts), read there by its name. */
  apply?: () => void;
}

/**
 * What is being asked now: the bots' armies after the lancer was brought down (docs/BALANCE.md, "The lancer,
 * after test play"). With the lancer as it is now a whole side of the riders' army loses 70 2v2s in a hundred
 * to a side of the archers' and 60 to a side of the infantry army, and the infantry army loses 60 to the
 * archers', where the three were level. The plans of the two that fell were written round the old lancer, so
 * other plans for them are tried here, each against the armies it lost to, on the maps of those ladders.
 * `oldcav` is the lancer as it was, for a fight or a ladder beside the game as it is.
 */
export const TRIALS: Record<string, Trial> = {
  oldcav: {
    what: 'the lancer as it was: 115 health and 3/2 armour (now 100, 2/1), Heavy Lances +25 health +4 attack (now +20, +2), spearmen +14 against cavalry (now +16)',
    apply: () => {
      UNITS.knight.hp = 115;
      UNITS.knight.armor = [3, 2];
      for (const e of TECHS.cavalier.effects) {
        if (e.stat === 'hp') e.add = 25;
        if (e.stat === 'atk') e.add = 4;
      }
      UNITS.spearman.bonus = { cavalry: 14 };
    },
  },
  oldplans: {
    what: 'bots: the riders\' army and the infantry army as they were planned round the old lancer (riders: 4 lancers, 1 outrider, 1.5 archers and 0.4 catapults in the Citadel Age, 5, 2 and 0.6 in the Crown Age; infantry: 0.6 and 0.8 catapults)',
    apply: () => {
      COMPOSITION[1][2] = { knight: 4, scout: 1, archer: 1.5, catapult: 0.4 };
      COMPOSITION[1][3] = { knight: 5, archer: 2, catapult: 0.6 };
      COMPOSITION[2][2] = { militia: 3, spearman: 1.5, knight: 2, skirmisher: 0.5, catapult: 0.6 };
      COMPOSITION[2][3] = { militia: 3.5, spearman: 1.5, knight: 2.5, skirmisher: 0.5, catapult: 0.8 };
    },
  },
  rarch: {
    what: 'bots, the riders\' army: fewer lancers and more archers behind them (Citadel 3 lancers to 2.5 archers, Crown 3.5 to 3.5; it was 4 to 1.5 and 5 to 2)',
    apply: () => {
      COMPOSITION[1][2] = { knight: 3, scout: 1, archer: 2.5, catapult: 0.4 };
      COMPOSITION[1][3] = { knight: 3.5, archer: 3.5, catapult: 0.6 };
    },
  },
  rsword: {
    what: 'bots, the riders\' army: swords beside the lancers, to break the spears that stop them (Citadel 3 lancers, 2 swords, 1.5 archers; Crown 3.5, 2.5, 2)',
    apply: () => {
      COMPOSITION[1][2] = { knight: 3, militia: 2, archer: 1.5, catapult: 0.4 };
      COMPOSITION[1][3] = { knight: 3.5, militia: 2.5, archer: 2, catapult: 0.6 };
    },
  },
  rcat: {
    what: 'bots, the riders\' army: more catapults behind the lancers, for the spears and archers that stand close (1 and 1.3 parts; it was 0.4 and 0.6)',
    apply: () => {
      COMPOSITION[1][2] = { knight: 4, scout: 1, archer: 1.5, catapult: 1 };
      COMPOSITION[1][3] = { knight: 5, archer: 2, catapult: 1.3 };
    },
  },
  rboth: {
    what: 'bots, the riders\' army: fewer lancers, more archers and more catapults (Citadel 3, 2.5 and 1; Crown 3.5, 3.5 and 1.3)',
    apply: () => {
      COMPOSITION[1][2] = { knight: 3, scout: 1, archer: 2.5, catapult: 1 };
      COMPOSITION[1][3] = { knight: 3.5, archer: 3.5, catapult: 1.3 };
    },
  },
  rmore: {
    what: 'bots, the riders\' army: as `rboth`, with half as many catapults again (Citadel 3 lancers, 2.5 archers and 1.5 catapults; Crown 3.5, 3.5 and 1.8)',
    apply: () => {
      COMPOSITION[1][2] = { knight: 3, scout: 1, archer: 2.5, catapult: 1.5 };
      COMPOSITION[1][3] = { knight: 3.5, archer: 3.5, catapult: 1.8 };
    },
  },
  iskirm: {
    what: 'bots, the infantry army: skirmishers in place of half its lancers (Citadel 1 lancer and 1.5 skirmishers, Crown 1.25 and 1.75; it was 2 and 0.5, 2.5 and 0.5)',
    apply: () => {
      COMPOSITION[2][2] = { militia: 3, spearman: 1.5, knight: 1, skirmisher: 1.5, catapult: 0.6 };
      COMPOSITION[2][3] = { militia: 3.5, spearman: 1.5, knight: 1.25, skirmisher: 1.75, catapult: 0.8 };
    },
  },
  icat: {
    what: 'bots, the infantry army: more catapults (1.2 and 1.5 parts; it was 0.6 and 0.8)',
    apply: () => {
      COMPOSITION[2][2] = { militia: 3, spearman: 1.5, knight: 2, skirmisher: 0.5, catapult: 1.2 };
      COMPOSITION[2][3] = { militia: 3.5, spearman: 1.5, knight: 2.5, skirmisher: 0.5, catapult: 1.5 };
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
