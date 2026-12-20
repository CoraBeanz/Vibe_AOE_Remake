// Game data: units, buildings, technologies and factions.
//
// This file is pure data plus the function that folds a player's faction,
// age and researched techs into concrete stats. To add content (a unit, a
// building, a tech, a faction) you normally only need to edit this file and
// give the new thing a model in src/client/render/models.ts.
//
// All names and numbers are original to Hearthmarch. Costs are
// [food, wood, gold, stone]. Times are seconds. Distances are tiles.

export type AtkType = 'melee' | 'pierce' | 'siege';

export interface UnitDef {
  key: string;
  name: string;
  desc: string;
  /** Armour/bonus classes, e.g. 'infantry', 'archer', 'cavalry', 'siege', 'villager'. */
  classes: string[];
  cost: number[];
  time: number;
  pop: number;
  hp: number;
  speed: number; // tiles per second
  radius: number;
  los: number;
  atk: number;
  atkType: AtkType;
  /** 0 = melee. */
  range: number;
  minRange: number;
  reload: number; // seconds between attacks
  windup: number; // seconds the unit must stand still before the hit lands / arrow leaves
  projSpeed: number; // tiles per second, ranged only
  splash: number; // splash radius in tiles, 0 = single target
  /** Extra attack against targets having the class. */
  bonus: Record<string, number>;
  /** [melee armour, pierce armour] */
  armor: [number, number];
  age: number;
  canGather?: boolean;
  canBuild?: boolean;
  /** Rams: may only target buildings and siege. */
  onlyBuildings?: boolean;
  /**
   * A creature of the wilds (wilds.ts): nobody trains it, nobody owns it, and it is not part of any roster.
   * Whatever lists the units a player can have must leave these out.
   */
  wild?: boolean;
  /**
   * A hero (heroes.ts): in a match with heroes every player has exactly one, of the class picked before the
   * match (HEROES has the classes, by the same key). Nobody trains it, and it is in no roster: whatever lists
   * the units a player can train must leave these out too. Its numbers here are those of a hero of the first
   * level; heroFold() raises them with its level. Nobody pays its `cost`: that is what the arithmetic of the
   * bots counts it as.
   */
  hero?: boolean;
}

export interface BuildingDef {
  key: string;
  name: string;
  desc: string;
  size: number; // footprint is size x size tiles
  cost: number[];
  time: number;
  hp: number;
  armor: [number, number];
  los: number;
  age: number;
  /** Population capacity provided. */
  pop: number;
  /** Stockpile resources (indices) that can be dropped here. */
  dropoff?: number[];
  trains?: string[];
  techs?: string[];
  /** Defensive fire. */
  atk?: number;
  range?: number;
  reload?: number;
  projSpeed?: number;
  /**
   * Arrows in a volley of its defensive fire (1 if not given). The first leaves as a building's one arrow
   * always did and the others after it, VOLLEY_GAP ticks apart, each at another enemy in reach while there
   * are that many (updateDefense() in buildings.ts). Any building that shoots can have one.
   */
  volley?: number;
  /** Units can walk over it (farms). */
  walkable?: boolean;
  /** Villager build-menu tab: 0 economy, 1 military. -1 = not buildable by players. */
  menu: number;
  /** Cannot be attacked or destroyed (waystones). */
  invulnerable?: boolean;
  /** Max number a player may own (0 = unlimited). */
  limit?: number;
  /**
   * A wall segment (palisade, stone wall, gate): one tile of a barrier. It
   * does not keep its owner in the game, and segments without `gate` are
   * laid as a dragged line (the `wall` command).
   */
  wall?: boolean;
  /** A gate: walkable for the owner's team, a wall to everyone else (blockFor() in state.ts). */
  gate?: boolean;
  /**
   * Musters soldiers by itself, for nothing, in a Keepfall match (keepfall.ts).
   * It has no `trains` list: what it may muster is musterChoices().
   */
  muster?: boolean;
  /**
   * How many of its owner's units can shelter inside it (the `garrison` command; shelter.ts). They are off
   * the map while they are in there, so nothing can harm them, and each of them adds an arrow to every volley
   * of a building that shoots.
   */
  shelter?: number;
}

/** The arrows of a building's volley (BuildingDef.volley) leave one after another, this many ticks apart. */
export const VOLLEY_GAP = 2;

/**
 * Who can shelter in a building: villagers and soldiers on foot. Riders and engines do not fit through the
 * door, a hero does not hide (whoever has it at their mercy is owed the experience), and the creatures of the
 * wilds are nobody's to send anywhere.
 */
export function canShelter(def: UnitDef): boolean {
  if (def.hero || def.wild) return false;
  return def.classes.indexOf('cavalry') < 0 && def.classes.indexOf('siege') < 0;
}

/** The arrows that the units sheltering in a building add to its volley leave one after another, this many ticks apart. */
export const SHELTER_ARROW_GAP = 2;

/** Sound the alarm at a Great Hall: the villagers within this many tiles of it come in, the nearest first (the client picks them). */
export const ALARM_RANGE = 16;

/** A stat or player-level modifier granted by a tech or a faction. */
export interface Effect {
  /** Target unit/building keys. */
  unit?: string[];
  /** Or target classes ('building' and 'tower' are valid classes for buildings). */
  cls?: string[];
  /** hp | atk | armorM | armorP | range | speed | los | reload | cost | time | bonus:<class> */
  stat?: string;
  /** Player-level modifier: gather0..3 | farm | carry | build | techCost | vilSpeed */
  p?: string;
  add?: number;
  mul?: number;
  /** Boolean feature switch, e.g. 'leadingShots', 'spies'. */
  flag?: string;
  /** Only active from this age on (faction bonuses). */
  minAge?: number;
  /** Display rename of a unit line (purely cosmetic). */
  rename?: string;
}

export interface TechDef {
  key: string;
  name: string;
  desc: string;
  cost: number[];
  time: number;
  age: number;
  requires?: string[];
  effects: Effect[];
  /** Age this tech advances the player to (age-up techs only). */
  toAge?: number;
  /**
   * Added to `cost` for every villager the player's enemies have at the moment of the order (Spies only:
   * `techPrice()` in spies.ts). A technology with this is priced by the state of the match, so whatever
   * shows or charges its price asks `techPrice()`, and the queue remembers what was paid (`ProdItem.paid`).
   */
  perVillager?: number[];
  /**
   * A technology of Keepfall alone (keepfall.ts): it is researched only in that mode, and it counts only
   * there (computePlayerStats()), so whatever hands a player every technology in a standard match changes
   * nothing by it.
   */
  keepfall?: boolean;
}

export interface FactionDef {
  key: string;
  name: string;
  motto: string;
  desc: string;
  perks: string[];
  effects: Effect[];
}

const U = (d: Partial<UnitDef> & { key: string; name: string }): UnitDef => ({
  desc: '',
  classes: [],
  cost: [0, 0, 0, 0],
  time: 20,
  pop: 1,
  hp: 40,
  speed: 1.25,
  radius: 0.27,
  los: 5,
  atk: 3,
  atkType: 'melee',
  range: 0,
  minRange: 0,
  reload: 2,
  windup: 0.3,
  projSpeed: 0,
  splash: 0,
  bonus: {},
  armor: [0, 0],
  age: 0,
  ...d,
});

export const UNITS: Record<string, UnitDef> = {
  villager: U({
    key: 'villager',
    name: 'Villager',
    desc: 'Gathers resources, constructs and repairs buildings.',
    classes: ['villager'],
    cost: [50, 0, 0, 0],
    time: 16,
    hp: 30,
    speed: 1.25,
    radius: 0.24,
    los: 5,
    atk: 3,
    reload: 2,
    canGather: true,
    canBuild: true,
  }),
  militia: U({
    key: 'militia',
    name: 'Militia',
    desc: 'Cheap early infantry. Good against spearmen and buildings.',
    classes: ['infantry'],
    cost: [50, 0, 20, 0],
    time: 16,
    hp: 40,
    speed: 1.2,
    atk: 5,
    reload: 1.8,
    bonus: { building: 2 },
  }),
  spearman: U({
    key: 'spearman',
    name: 'Spearman',
    desc: 'Anti-cavalry infantry. Weak against archers and swords.',
    classes: ['infantry', 'spear'],
    cost: [30, 25, 0, 0],
    time: 15,
    hp: 42,
    speed: 1.3,
    atk: 3,
    reload: 2.4,
    bonus: { cavalry: 16 },
    age: 1,
  }),
  archer: U({
    key: 'archer',
    name: 'Archer',
    desc: 'Ranged foot soldier. Shreds slow infantry; fragile up close.',
    classes: ['archer'],
    cost: [0, 30, 40, 0],
    time: 20,
    hp: 30,
    speed: 1.3,
    radius: 0.25,
    los: 6,
    atk: 5,
    atkType: 'pierce',
    range: 4.5,
    reload: 1.9,
    windup: 0.35,
    projSpeed: 9,
    bonus: { infantry: 4 },
    age: 1,
  }),
  skirmisher: U({
    key: 'skirmisher',
    name: 'Skirmisher',
    desc: 'Javelin thrower with heavy pierce armour. Counters archers.',
    classes: ['archer', 'skirmisher'],
    cost: [30, 30, 0, 0],
    time: 17,
    hp: 32,
    speed: 1.3,
    radius: 0.25,
    los: 6,
    atk: 2,
    atkType: 'pierce',
    range: 4.5,
    reload: 2.6,
    windup: 0.35,
    projSpeed: 8,
    bonus: { archer: 4, spear: 3 },
    armor: [0, 3],
    age: 1,
  }),
  scout: U({
    key: 'scout',
    name: 'Outrider',
    desc: 'Fast light cavalry for scouting and raiding villagers.',
    classes: ['cavalry'],
    cost: [80, 0, 0, 0],
    time: 22,
    hp: 55,
    speed: 2.15,
    radius: 0.36,
    los: 7,
    atk: 4,
    reload: 1.9,
    armor: [0, 2],
    age: 1,
  }),
  knight: U({
    key: 'knight',
    name: 'Lancer',
    desc: 'Heavy cavalry. Fast, tough and hits hard. Beware of spears.',
    classes: ['cavalry'],
    cost: [60, 0, 75, 0],
    time: 26,
    hp: 100,
    speed: 1.9,
    radius: 0.38,
    los: 5,
    atk: 10,
    reload: 1.8,
    armor: [2, 1],
    age: 2,
  }),
  ram: U({
    key: 'ram',
    name: 'Battering Ram',
    desc: 'Siege engine that crushes buildings and shrugs off arrows.',
    classes: ['siege', 'ram'],
    // No gold: a war that outlasts the gold on the map can still bring a town down (see docs/BALANCE.md).
    cost: [80, 180, 0, 0],
    time: 32,
    pop: 2,
    hp: 190,
    speed: 0.85,
    radius: 0.52,
    los: 4,
    atk: 3,
    atkType: 'siege',
    reload: 4.5,
    windup: 0.6,
    bonus: { building: 110 },
    armor: [-3, 60],
    age: 2,
    onlyBuildings: true,
  }),
  catapult: U({
    key: 'catapult',
    name: 'Catapult',
    desc: 'Lobs stones that damage every enemy in an area. Slow shots can be dodged.',
    classes: ['siege'],
    cost: [0, 160, 130, 0],
    time: 38,
    pop: 2,
    hp: 60,
    speed: 0.85,
    radius: 0.5,
    los: 8,
    atk: 34,
    atkType: 'siege',
    range: 7,
    minRange: 2.5,
    reload: 6,
    windup: 0.9,
    projSpeed: 5,
    splash: 1.25,
    bonus: { building: 29 },
    armor: [0, 6],
    age: 2,
  }),
  // The great beast (wilds.ts has its rules; these are only its numbers). One blow fells a militiaman in two
  // and a lancer in four; arrows find little to bite on; and it outruns every horse, so that nothing inside
  // its ring can lead it a dance.
  cairnback: U({
    key: 'cairnback',
    name: 'Cairnback',
    desc: 'A great beast as old as the Waystones, with standing stones grown into its back.',
    classes: ['beast'],
    time: 0,
    pop: 0,
    hp: 4000,
    speed: 2.4,
    radius: 1.15,
    los: 9,
    atk: 34,
    reload: 2.4,
    windup: 0.8,
    armor: [2, 4],
    wild: true,
  }),
  // A guard of a camp (wilds.ts has the rules of the camps; these are only its numbers). Three of them hold
  // a den: a warband of the first soldiers a player has can clear one, and pays for it with some of them.
  // Like the great beast it is faster than anything a player can have, so that nothing leads it a dance.
  cairnling: U({
    key: 'cairnling',
    name: 'Cairnling',
    desc: 'One of the lesser kin of the Cairnback, with its first stone on its back. It guards its den and never leaves it.',
    classes: ['beast'],
    time: 0,
    pop: 0,
    hp: 110,
    speed: 2.4,
    radius: 0.45,
    los: 6,
    atk: 7,
    reload: 2,
    windup: 0.5,
    armor: [1, 2],
    wild: true,
  }),
  // The heroes (heroes.ts has their rules, HEROES below their classes and skills; these are the numbers of a
  // hero of the first level). A hero is of no class that a bonus or an upgrade names: nothing counters it and
  // no Forge makes it better. What it is comes from its level alone, and everybody can read that off it.
  oathblade: U({
    key: 'oathblade',
    name: 'Oathblade',
    desc: 'A sworn sword who fights at the front. Worth three or four of your first soldiers, and more with every level.',
    classes: ['hero'],
    cost: [200, 0, 100, 0],
    time: 0,
    pop: 0,
    hp: 180,
    speed: 1.4,
    radius: 0.3,
    los: 6,
    atk: 9,
    reload: 1.6,
    armor: [1, 1],
    hero: true,
  }),
  bulwark: U({
    key: 'bulwark',
    name: 'Bulwark',
    desc: 'A wall of a warrior behind a tower shield. Hard to bring down, and the soldiers beside it are harder to bring down too.',
    classes: ['hero'],
    cost: [200, 0, 100, 0],
    time: 0,
    pop: 0,
    hp: 300,
    speed: 1.2,
    radius: 0.34,
    los: 6,
    atk: 6,
    reload: 1.9,
    windup: 0.35,
    armor: [3, 4],
    hero: true,
  }),
  farshot: U({
    key: 'farshot',
    name: 'Farshot',
    desc: 'A hunter with a great bow who outranges every archer. Deadly from a distance, in trouble up close.',
    classes: ['hero'],
    cost: [200, 0, 100, 0],
    time: 0,
    pop: 0,
    hp: 130,
    speed: 1.45,
    radius: 0.27,
    los: 8,
    atk: 10,
    atkType: 'pierce',
    range: 6,
    reload: 1.7,
    windup: 0.35,
    projSpeed: 11,
    armor: [0, 1],
    hero: true,
  }),
  wayseer: U({
    key: 'wayseer',
    name: 'Wayseer',
    desc: 'A reader of the Waystones. Its bolt bursts where it lands and no armour turns it; later it mends the soldiers around it.',
    classes: ['hero'],
    cost: [200, 0, 100, 0],
    time: 0,
    pop: 0,
    hp: 110,
    speed: 1.3,
    radius: 0.27,
    los: 7,
    atk: 7,
    // (Like a catapult's stone, the bolt is turned by no armour.)
    atkType: 'siege',
    range: 5.5,
    reload: 2.2,
    windup: 0.5,
    projSpeed: 8,
    splash: 0.8,
    armor: [0, 0],
    hero: true,
  }),
};

const B = (d: Partial<BuildingDef> & { key: string; name: string; size: number }): BuildingDef => ({
  desc: '',
  cost: [0, 0, 0, 0],
  time: 30,
  hp: 800,
  armor: [1, 8],
  los: 5,
  age: 0,
  pop: 0,
  menu: 0,
  ...d,
});

export const BUILDINGS: Record<string, BuildingDef> = {
  hall: B({
    key: 'hall',
    name: 'Great Hall',
    desc: 'Heart of your settlement. Trains villagers, advances ages, accepts all resources and shoots at raiders. Villagers and soldiers on foot can shelter inside: nothing can harm them there, and each adds an arrow to its volley.',
    size: 4,
    cost: [0, 300, 0, 120],
    time: 110,
    hp: 2400,
    armor: [3, 9],
    los: 9,
    pop: 10,
    dropoff: [0, 1, 2, 3],
    trains: ['villager'],
    techs: ['age2', 'age3', 'age4', 'homespun', 'handcarts', 'wagons', 'spies'],
    atk: 5,
    range: 6.5,
    reload: 2,
    projSpeed: 10,
    shelter: 15,
    menu: 0,
    age: 0,
  }),
  house: B({
    key: 'house',
    name: 'House',
    desc: 'Provides room for 5 population.',
    size: 2,
    cost: [0, 25, 0, 0],
    time: 18,
    hp: 550,
    pop: 5,
    los: 3,
  }),
  lumberyard: B({
    key: 'lumberyard',
    name: 'Lumberyard',
    desc: 'Drop-off point for wood. Researches woodcutting upgrades.',
    size: 2,
    cost: [0, 100, 0, 0],
    time: 22,
    hp: 600,
    dropoff: [1],
    techs: ['axes1', 'axes2', 'axes3'],
  }),
  minecamp: B({
    key: 'minecamp',
    name: "Miner's Camp",
    desc: 'Drop-off point for gold and stone. Researches mining upgrades.',
    size: 2,
    cost: [0, 100, 0, 0],
    time: 22,
    hp: 600,
    dropoff: [2, 3],
    techs: ['picks1', 'picks2', 'chisels1', 'chisels2'],
  }),
  granary: B({
    key: 'granary',
    name: 'Granary',
    desc: 'Drop-off point for berries. Researches farming upgrades.',
    size: 2,
    cost: [0, 100, 0, 0],
    time: 22,
    hp: 600,
    dropoff: [0],
    techs: ['plows1', 'plows2', 'plows3'],
  }),
  farm: B({
    key: 'farm',
    name: 'Farm',
    desc: 'An endless, steady source of food for one villager. What it grows goes straight to your stockpile, wherever the farm lies.',
    size: 3,
    cost: [0, 60, 0, 0],
    time: 10,
    hp: 350,
    armor: [0, 6],
    los: 2,
    walkable: true,
  }),
  market: B({
    key: 'market',
    name: 'Market',
    desc: 'Sells food, wood and stone for gold and buys them back, at prices every trade in the match moves. Lets you send resources to allies.',
    size: 3,
    cost: [0, 160, 0, 0],
    time: 35,
    hp: 1200,
    los: 6,
    age: 1,
  }),
  barracks: B({
    key: 'barracks',
    name: 'Barracks',
    desc: 'Trains infantry.',
    size: 3,
    cost: [0, 150, 0, 0],
    time: 35,
    hp: 1200,
    trains: ['militia', 'spearman'],
    techs: ['swordsman', 'longsword', 'champion', 'pikeman'],
    menu: 1,
  }),
  range: B({
    key: 'range',
    name: 'Archery Yard',
    desc: 'Trains archers and skirmishers.',
    size: 3,
    cost: [0, 150, 0, 0],
    time: 35,
    hp: 1200,
    trains: ['archer', 'skirmisher'],
    techs: ['crossbow', 'arbalest', 'eliteskirm'],
    menu: 1,
    age: 1,
  }),
  stable: B({
    key: 'stable',
    name: 'Stable',
    desc: 'Trains cavalry.',
    size: 3,
    cost: [0, 150, 0, 0],
    time: 35,
    hp: 1200,
    trains: ['scout', 'knight'],
    techs: ['lightcav', 'cavalier'],
    menu: 1,
    age: 1,
  }),
  forge: B({
    key: 'forge',
    name: 'Forge',
    desc: 'Researches weapon and armour upgrades.',
    size: 3,
    cost: [0, 150, 0, 0],
    time: 30,
    hp: 1200,
    techs: [
      'forging',
      'ironcasting',
      'blastfurnace',
      'scalemail',
      'chainmail',
      'barding',
      'platebarding',
      'fletching',
      'bodkin',
      'paddedarmor',
      'leadingshots',
      // Keepfall only (TechDef.keepfall): the last step of every line, which the standard game does not have.
      'plateharness',
      'crownbarding',
      'warbows',
      'gambesons',
      'brigandines',
    ],
    menu: 1,
    age: 1,
  }),
  tower: B({
    key: 'tower',
    name: 'Watchtower',
    desc: 'Shoots arrows at enemies. Great for guarding resources and chokepoints.',
    size: 1,
    cost: [0, 50, 0, 110],
    time: 45,
    hp: 950,
    armor: [2, 9],
    los: 9,
    atk: 6,
    range: 7.5,
    reload: 2,
    projSpeed: 10,
    menu: 1,
    age: 1,
  }),
  siegeyard: B({
    key: 'siegeyard',
    name: 'Siege Yard',
    desc: 'Builds rams and catapults.',
    size: 3,
    cost: [0, 200, 0, 0],
    time: 40,
    hp: 1300,
    trains: ['ram', 'catapult'],
    techs: [],
    menu: 1,
    age: 2,
  }),
  // Walls are priced per tile: a line across an approach is a real share of
  // an early stockpile, and stone that goes into a wall is not a tower.
  palisade: B({
    key: 'palisade',
    name: 'Palisade',
    desc: 'A fence of sharpened stakes. Drag to lay a line. Cheap and quick, and gone in moments once soldiers reach it.',
    size: 1,
    cost: [0, 5, 0, 0],
    time: 7,
    hp: 220,
    armor: [0, 6],
    los: 2,
    menu: 1,
    age: 0,
    wall: true,
  }),
  wall: B({
    key: 'wall',
    name: 'Stone Wall',
    desc: 'Drag to lay a line. Shrugs off arrows and blades for a long time; rams and catapults go through it.',
    size: 1,
    cost: [0, 0, 0, 8],
    time: 12,
    hp: 900,
    armor: [6, 10],
    los: 2,
    menu: 1,
    age: 1,
    wall: true,
  }),
  gate: B({
    key: 'gate',
    name: 'Gate',
    desc: 'Your team walks through, enemies do not. Build it in a gap, or on a finished wall segment of yours to replace it.',
    size: 1,
    cost: [0, 40, 0, 30],
    time: 25,
    hp: 1000,
    armor: [6, 10],
    los: 4,
    menu: 1,
    age: 1,
    wall: true,
    gate: true,
  }),
  // Keepfall only (keepfall.ts): never on a villager's build menu. Its armour is above the attack of
  // every soldier with every upgrade, so each blow or arrow does the least damage there is: a full
  // army needs minutes to bring a keep down and six rams need under one. A keep falls to rams, so
  // nobody is out before the Citadel Age (tests/keepfall.test.ts holds this). It shoots a volley
  // (`volley`), five arrows where it shot one, which is what makes it a place nobody stands under: its
  // strength is in how many arrows there are and not in the arrow, which armour still stops as it did
  // (docs/BALANCE.md, "The keep's volley"; tests/keep_fire.test.ts).
  keep: B({
    key: 'keep',
    name: 'Keep',
    desc: 'Musters soldiers by itself and houses them, and shoots a volley of arrows at whatever comes near. Lose your last one and you are out; raze an enemy keep and its stone raises one of your own.',
    size: 4,
    cost: [0, 0, 0, 600],
    time: 90,
    hp: 5000,
    armor: [20, 12],
    los: 10,
    pop: 40,
    atk: 10,
    range: 7,
    reload: 1.2,
    projSpeed: 10,
    volley: 5,
    menu: -1,
    age: 0,
    muster: true,
  }),
  // Keepfall only, like the keep: it stands at every start beside the Forge (placeWorks() in
  // keepfall_works.ts) and nobody builds one. It is the place of the upgrades that are not a smith's: stone
  // and siege. It has nothing for the keep's arrows, on purpose: a keep's strength is the number of arrows in
  // its volley and not the arrow, so that armour still counts under one (docs/BALANCE.md, "Keepfall's upgrades").
  guildhall: B({
    key: 'guildhall',
    name: 'Guildhall',
    desc: 'The masons and engineers of your keep. Researches stonework and siegecraft, for nothing but time.',
    size: 3,
    time: 40,
    hp: 1500,
    techs: ['stonework', 'buttresses', 'siegecraft'],
    menu: -1,
  }),
  waystone: B({
    key: 'waystone',
    name: 'Waystone',
    desc: 'An ancient standing stone. Hold units beside it to claim it: it trickles gold and reveals the land around it.',
    size: 2,
    hp: 9999,
    los: 7,
    menu: -1,
    invulnerable: true,
  }),
  cairn: B({
    key: 'cairn',
    name: 'Standing Stone',
    desc: 'One of the stones of the Cairnback\'s ring. The beast can be fought only from inside the ring, and nothing can be built there.',
    size: 1,
    hp: 9999,
    los: 0,
    menu: -1,
    invulnerable: true,
  }),
  den: B({
    key: 'den',
    name: 'Cairnling Den',
    desc: 'Cairnlings drag what they find into dens like this one and guard it. Whoever clears a den of its guards has the hoard.',
    size: 2,
    hp: 9999,
    los: 0,
    menu: -1,
    invulnerable: true,
  }),
  denstone: B({
    key: 'denstone',
    name: 'Den Stone',
    desc: 'One of the stones round a Cairnling den. Its guards can be fought only from inside the ring, and nothing can be built there.',
    size: 1,
    hp: 9999,
    los: 0,
    menu: -1,
    invulnerable: true,
  }),
};

const T = (d: Partial<TechDef> & { key: string; name: string }): TechDef => ({
  desc: '',
  cost: [0, 0, 0, 0],
  time: 30,
  age: 0,
  effects: [],
  ...d,
});

const MELEE = ['infantry', 'cavalry'];

export const TECHS: Record<string, TechDef> = {
  // --- Ages ---
  age2: T({ key: 'age2', name: 'Advance to the Banner Age', desc: 'Unlocks archers, cavalry, the Forge and Watchtowers.', cost: [500, 0, 0, 0], time: 85, toAge: 1 }),
  age3: T({ key: 'age3', name: 'Advance to the Citadel Age', desc: 'Unlocks Lancers, siege engines and stronger upgrades.', cost: [800, 0, 200, 0], time: 110, age: 1, toAge: 2 }),
  age4: T({ key: 'age4', name: 'Advance to the Crown Age', desc: 'Unlocks the final tier of upgrades.', cost: [1200, 0, 1000, 0], time: 160, age: 2, toAge: 3 }),

  // --- Economy (Great Hall) ---
  homespun: T({ key: 'homespun', name: 'Homespun', desc: 'Villagers +15 HP and +1/+1 armour.', cost: [0, 0, 50, 0], time: 18, effects: [{ unit: ['villager'], stat: 'hp', add: 15 }, { unit: ['villager'], stat: 'armorM', add: 1 }, { unit: ['villager'], stat: 'armorP', add: 1 }] }),
  handcarts: T({ key: 'handcarts', name: 'Handcarts', desc: 'Villagers move 10% faster and carry +4.', cost: [150, 50, 0, 0], time: 45, age: 1, effects: [{ unit: ['villager'], stat: 'speed', mul: 1.1 }, { p: 'carry', add: 4 }] }),
  wagons: T({ key: 'wagons', name: 'Wagons', desc: 'Villagers move another 10% faster and carry +6.', cost: [250, 150, 0, 0], time: 55, age: 2, requires: ['handcarts'], effects: [{ unit: ['villager'], stat: 'speed', mul: 1.1 }, { p: 'carry', add: 6 }] }),
  // Spies: what ends a match that is won (spies.ts). The team sees whatever its enemies see, so the last house
  // of a beaten player is found. The price is the brake: a floor, and so much for every villager the enemies
  // have, which is little against a player who is beaten and more gold than a match yields against a side that
  // is whole. Bots do not research it: they see the whole map as it is.
  spies: T({ key: 'spies', name: 'Spies', desc: 'Your team sees whatever your enemies see, every unit and every building, for the rest of the match. Costs 200 gold and 40 more for every villager your enemies have: little to find the last house of a beaten enemy, a fortune against a thriving one. Your enemies are told.', cost: [0, 0, 200, 0], perVillager: [0, 0, 40, 0], time: 30, age: 1, effects: [{ flag: 'spies' }] }),

  // --- Lumberyard ---
  axes1: T({ key: 'axes1', name: 'Twin Axes', desc: 'Wood gathering +20%.', cost: [100, 50, 0, 0], time: 25, age: 1, effects: [{ p: 'gather1', mul: 1.2 }] }),
  axes2: T({ key: 'axes2', name: 'Bow Saws', desc: 'Wood gathering +20%.', cost: [150, 100, 0, 0], time: 45, age: 2, requires: ['axes1'], effects: [{ p: 'gather1', mul: 1.2 }] }),
  axes3: T({ key: 'axes3', name: 'Timber Gangs', desc: 'Wood gathering +15%.', cost: [300, 200, 0, 0], time: 60, age: 3, requires: ['axes2'], effects: [{ p: 'gather1', mul: 1.15 }] }),

  // --- Miner's Camp ---
  picks1: T({ key: 'picks1', name: 'Iron Picks', desc: 'Gold mining +15%.', cost: [100, 75, 0, 0], time: 30, age: 1, effects: [{ p: 'gather2', mul: 1.15 }] }),
  picks2: T({ key: 'picks2', name: 'Shaft Mining', desc: 'Gold mining +15%.', cost: [200, 150, 0, 0], time: 50, age: 2, requires: ['picks1'], effects: [{ p: 'gather2', mul: 1.15 }] }),
  chisels1: T({ key: 'chisels1', name: 'Stone Chisels', desc: 'Stone mining +15%.', cost: [100, 75, 0, 0], time: 30, age: 1, effects: [{ p: 'gather3', mul: 1.15 }] }),
  chisels2: T({ key: 'chisels2', name: 'Quarry Cranes', desc: 'Stone mining +15%.', cost: [200, 150, 0, 0], time: 50, age: 2, requires: ['chisels1'], effects: [{ p: 'gather3', mul: 1.15 }] }),

  // --- Granary ---
  plows1: T({ key: 'plows1', name: 'Ox Plows', desc: 'Farming +15%.', cost: [0, 75, 0, 0], time: 20, age: 1, effects: [{ p: 'farm', mul: 1.15 }] }),
  plows2: T({ key: 'plows2', name: 'Crop Rotation', desc: 'Farming +15%.', cost: [0, 175, 0, 0], time: 40, age: 2, requires: ['plows1'], effects: [{ p: 'farm', mul: 1.15 }] }),
  plows3: T({ key: 'plows3', name: 'Irrigation', desc: 'Farming +15%.', cost: [0, 300, 0, 0], time: 60, age: 3, requires: ['plows2'], effects: [{ p: 'farm', mul: 1.15 }] }),

  // --- Barracks ---
  swordsman: T({ key: 'swordsman', name: 'Swordsman Drill', desc: 'Militia become Swordsmen: +5 HP, +1 attack.', cost: [100, 0, 40, 0], time: 35, age: 1, effects: [{ unit: ['militia'], stat: 'hp', add: 5 }, { unit: ['militia'], stat: 'atk', add: 1 }, { unit: ['militia'], rename: 'Swordsman' }] }),
  longsword: T({ key: 'longsword', name: 'Longsword Drill', desc: 'Swordsmen become Longswords: +15 HP, +2 attack, +1 armour.', cost: [200, 0, 65, 0], time: 45, age: 2, requires: ['swordsman'], effects: [{ unit: ['militia'], stat: 'hp', add: 15 }, { unit: ['militia'], stat: 'atk', add: 2 }, { unit: ['militia'], stat: 'armorM', add: 1 }, { unit: ['militia'], rename: 'Longsword' }] }),
  champion: T({ key: 'champion', name: 'Champion Drill', desc: 'Longswords become Champions: +10 HP, +2 attack, +1 armour.', cost: [350, 0, 180, 0], time: 60, age: 3, requires: ['longsword'], effects: [{ unit: ['militia'], stat: 'hp', add: 10 }, { unit: ['militia'], stat: 'atk', add: 2 }, { unit: ['militia'], stat: 'armorM', add: 1 }, { unit: ['militia'], rename: 'Champion' }] }),
  pikeman: T({ key: 'pikeman', name: 'Pike Drill', desc: 'Spearmen become Pikemen: +10 HP, +1 attack, +10 vs cavalry.', cost: [215, 0, 90, 0], time: 40, age: 2, effects: [{ unit: ['spearman'], stat: 'hp', add: 10 }, { unit: ['spearman'], stat: 'atk', add: 1 }, { unit: ['spearman'], stat: 'bonus:cavalry', add: 10 }, { unit: ['spearman'], rename: 'Pikeman' }] }),

  // --- Archery Yard ---
  crossbow: T({ key: 'crossbow', name: 'Crossbows', desc: 'Archers become Crossbowmen: +5 HP, +1 attack, +0.5 range, +2 vs infantry.', cost: [125, 0, 75, 0], time: 35, age: 2, effects: [{ unit: ['archer'], stat: 'hp', add: 5 }, { unit: ['archer'], stat: 'atk', add: 1 }, { unit: ['archer'], stat: 'range', add: 0.5 }, { unit: ['archer'], stat: 'bonus:infantry', add: 2 }, { unit: ['archer'], rename: 'Crossbowman' }] }),
  arbalest: T({ key: 'arbalest', name: 'Arbalests', desc: 'Crossbowmen become Arbalesters: +5 HP, +1 attack, +2 vs infantry.', cost: [350, 0, 300, 0], time: 50, age: 3, requires: ['crossbow'], effects: [{ unit: ['archer'], stat: 'hp', add: 5 }, { unit: ['archer'], stat: 'atk', add: 1 }, { unit: ['archer'], stat: 'bonus:infantry', add: 2 }, { unit: ['archer'], rename: 'Arbalester' }] }),
  eliteskirm: T({ key: 'eliteskirm', name: 'Veteran Skirmishers', desc: 'Skirmishers +5 HP, +1 attack, +1 pierce armour, +0.5 range.', cost: [230, 130, 0, 0], time: 40, age: 2, effects: [{ unit: ['skirmisher'], stat: 'hp', add: 5 }, { unit: ['skirmisher'], stat: 'atk', add: 1 }, { unit: ['skirmisher'], stat: 'armorP', add: 1 }, { unit: ['skirmisher'], stat: 'range', add: 0.5 }, { unit: ['skirmisher'], rename: 'Veteran Skirmisher' }] }),

  // --- Stable ---
  lightcav: T({ key: 'lightcav', name: 'Light Cavalry', desc: 'Outriders +18 HP, +3 attack.', cost: [150, 0, 50, 0], time: 40, age: 2, effects: [{ unit: ['scout'], stat: 'hp', add: 18 }, { unit: ['scout'], stat: 'atk', add: 3 }, { unit: ['scout'], rename: 'Light Cavalry' }] }),
  cavalier: T({ key: 'cavalier', name: 'Heavy Lances', desc: 'Lancers +20 HP, +2 attack.', cost: [300, 0, 300, 0], time: 60, age: 3, effects: [{ unit: ['knight'], stat: 'hp', add: 20 }, { unit: ['knight'], stat: 'atk', add: 2 }, { unit: ['knight'], rename: 'Heavy Lancer' }] }),

  // --- Forge ---
  forging: T({ key: 'forging', name: 'Forging', desc: 'Infantry and cavalry +1 attack.', cost: [150, 0, 0, 0], time: 35, age: 1, effects: [{ cls: MELEE, stat: 'atk', add: 1 }] }),
  ironcasting: T({ key: 'ironcasting', name: 'Iron Casting', desc: 'Infantry and cavalry +1 attack.', cost: [220, 0, 120, 0], time: 50, age: 2, requires: ['forging'], effects: [{ cls: MELEE, stat: 'atk', add: 1 }] }),
  blastfurnace: T({ key: 'blastfurnace', name: 'Blast Furnace', desc: 'Infantry and cavalry +2 attack.', cost: [275, 0, 225, 0], time: 70, age: 3, requires: ['ironcasting'], effects: [{ cls: MELEE, stat: 'atk', add: 2 }] }),
  scalemail: T({ key: 'scalemail', name: 'Scale Mail', desc: 'Infantry +1/+1 armour.', cost: [100, 0, 0, 0], time: 30, age: 1, effects: [{ cls: ['infantry'], stat: 'armorM', add: 1 }, { cls: ['infantry'], stat: 'armorP', add: 1 }] }),
  chainmail: T({ key: 'chainmail', name: 'Chain Mail', desc: 'Infantry +1/+1 armour.', cost: [200, 0, 100, 0], time: 45, age: 2, requires: ['scalemail'], effects: [{ cls: ['infantry'], stat: 'armorM', add: 1 }, { cls: ['infantry'], stat: 'armorP', add: 1 }] }),
  barding: T({ key: 'barding', name: 'Barding', desc: 'Cavalry +1/+1 armour.', cost: [150, 0, 0, 0], time: 35, age: 1, effects: [{ cls: ['cavalry'], stat: 'armorM', add: 1 }, { cls: ['cavalry'], stat: 'armorP', add: 1 }] }),
  platebarding: T({ key: 'platebarding', name: 'Plate Barding', desc: 'Cavalry +1/+2 armour.', cost: [250, 0, 150, 0], time: 55, age: 2, requires: ['barding'], effects: [{ cls: ['cavalry'], stat: 'armorM', add: 1 }, { cls: ['cavalry'], stat: 'armorP', add: 2 }] }),
  fletching: T({ key: 'fletching', name: 'Fletching', desc: 'Archers, towers and Great Halls +1 attack and +1 range.', cost: [100, 0, 50, 0], time: 30, age: 1, effects: [{ cls: ['archer', 'tower'], stat: 'atk', add: 1 }, { cls: ['archer', 'tower'], stat: 'range', add: 1 }] }),
  bodkin: T({ key: 'bodkin', name: 'Bodkin Points', desc: 'Archers, towers and Great Halls +1 attack and +1 range.', cost: [200, 0, 100, 0], time: 45, age: 2, requires: ['fletching'], effects: [{ cls: ['archer', 'tower'], stat: 'atk', add: 1 }, { cls: ['archer', 'tower'], stat: 'range', add: 1 }] }),
  paddedarmor: T({ key: 'paddedarmor', name: 'Padded Jacks', desc: 'Archers +1/+1 armour.', cost: [100, 0, 0, 0], time: 30, age: 1, effects: [{ cls: ['archer'], stat: 'armorM', add: 1 }, { cls: ['archer'], stat: 'armorP', add: 1 }] }),
  leadingshots: T({ key: 'leadingshots', name: 'Leading Shots', desc: 'Archers and towers aim ahead of moving targets, so shots are much harder to dodge.', cost: [0, 200, 150, 0], time: 50, age: 2, effects: [{ flag: 'leadingShots' }] }),

  // --- Keepfall only (keepfall: true): researched there by the player, for nothing but time, and counted
  // nowhere else. The standard game has none of them, and its balance does not know them.
  // The Forge: the last step of each line.
  plateharness: T({ key: 'plateharness', name: 'Plate Harness', desc: 'Infantry +1/+2 armour.', time: 60, age: 3, requires: ['chainmail'], keepfall: true, effects: [{ cls: ['infantry'], stat: 'armorM', add: 1 }, { cls: ['infantry'], stat: 'armorP', add: 2 }] }),
  crownbarding: T({ key: 'crownbarding', name: 'Crown Barding', desc: 'Cavalry +1/+1 armour.', time: 60, age: 3, requires: ['platebarding'], keepfall: true, effects: [{ cls: ['cavalry'], stat: 'armorM', add: 1 }, { cls: ['cavalry'], stat: 'armorP', add: 1 }] }),
  warbows: T({ key: 'warbows', name: 'War Bows', desc: 'Archers +1 attack and +1 range.', time: 60, age: 3, requires: ['bodkin'], keepfall: true, effects: [{ cls: ['archer'], stat: 'atk', add: 1 }, { cls: ['archer'], stat: 'range', add: 1 }] }),
  gambesons: T({ key: 'gambesons', name: 'Gambesons', desc: 'Archers +1/+1 armour.', time: 45, age: 2, requires: ['paddedarmor'], keepfall: true, effects: [{ cls: ['archer'], stat: 'armorM', add: 1 }, { cls: ['archer'], stat: 'armorP', add: 1 }] }),
  brigandines: T({ key: 'brigandines', name: 'Brigandines', desc: 'Archers +1/+2 armour.', time: 60, age: 3, requires: ['gambesons'], keepfall: true, effects: [{ cls: ['archer'], stat: 'armorM', add: 1 }, { cls: ['archer'], stat: 'armorP', add: 2 }] }),
  // The Guildhall: stone and siege.
  stonework: T({ key: 'stonework', name: 'Stonework', desc: 'Buildings +10% hit points and +1/+1 armour.', time: 40, keepfall: true, effects: [{ cls: ['building'], stat: 'hp', mul: 1.1 }, { cls: ['building'], stat: 'armorM', add: 1 }, { cls: ['building'], stat: 'armorP', add: 1 }] }),
  buttresses: T({ key: 'buttresses', name: 'Buttresses', desc: 'Buildings another +10% hit points and +1/+1 armour.', time: 60, age: 2, requires: ['stonework'], keepfall: true, effects: [{ cls: ['building'], stat: 'hp', mul: 1.1 }, { cls: ['building'], stat: 'armorM', add: 1 }, { cls: ['building'], stat: 'armorP', add: 1 }] }),
  siegecraft: T({ key: 'siegecraft', name: 'Siegecraft', desc: 'Rams and catapults do 20% more damage to buildings; catapults +1 range.', time: 60, age: 3, keepfall: true, effects: [{ cls: ['siege'], stat: 'bonus:building', mul: 1.2 }, { unit: ['catapult'], stat: 'range', add: 1 }] }),
};

export const FACTIONS: Record<string, FactionDef> = {
  valemark: {
    key: 'valemark',
    name: 'Valemark',
    motto: 'Hold the line.',
    desc: 'A stubborn heartland kingdom of farmers and footmen.',
    perks: ['Infantry +15% HP', 'Farms cost a third less', 'Houses and Watchtowers build 40% faster'],
    effects: [
      { cls: ['infantry'], stat: 'hp', mul: 1.15 },
      { unit: ['farm'], stat: 'cost', mul: 2 / 3 },
      { unit: ['house', 'tower'], stat: 'time', mul: 0.6 },
    ],
  },
  thornwood: {
    key: 'thornwood',
    name: 'Thornwood Clans',
    motto: 'The forest remembers.',
    desc: 'Woodland clans whose archers never seem to run out of arrows.',
    perks: ['Wood gathering +15%', 'Archery Yard units train 20% faster', 'Archers +1 range from the Citadel Age'],
    effects: [
      { p: 'gather1', mul: 1.15 },
      { unit: ['archer', 'skirmisher'], stat: 'time', mul: 0.8 },
      { cls: ['archer'], stat: 'range', add: 1, minAge: 2 },
    ],
  },
  solari: {
    key: 'solari',
    name: 'Solari League',
    motto: 'Gold opens every gate.',
    desc: 'Rich merchant cities with the best smiths money can buy.',
    perks: ['Gold mining +10%', 'Technologies cost 15% less', 'Advancing an age is 15% faster'],
    effects: [
      { p: 'gather2', mul: 1.1 },
      { p: 'techCost', mul: 0.85 },
      { p: 'ageTime', mul: 0.85 },
    ],
  },
  stormriders: {
    key: 'stormriders',
    name: 'Stormriders',
    motto: 'Outrun the thunder.',
    desc: 'Horse lords of the open steppe who strike before you are ready.',
    perks: ['Cavalry +5% speed, Stables build 40% faster', 'Outriders cost 25% less, Lancers 13% less', 'Villagers walk 10% faster'],
    effects: [
      { cls: ['cavalry'], stat: 'speed', mul: 1.05 },
      { unit: ['stable'], stat: 'time', mul: 0.6 },
      { unit: ['scout'], stat: 'cost', mul: 0.75 },
      { unit: ['knight'], stat: 'cost', mul: 0.87 },
      { unit: ['villager'], stat: 'speed', mul: 1.1 },
    ],
  },
};
export const FACTION_KEYS = Object.keys(FACTIONS);

/** Base gather rates in resource units per second, by stockpile resource. */
export const GATHER_RATE = [0.5, 0.58, 0.56, 0.52];
/**
 * Food per second from a worked farm. A farmer carries nothing: what its field grows is in the stockpile as
 * it is grown (orderFarm() in units.ts), wherever the farm lies. The rate has the price of that in it. When
 * farmers still walked their loads to a granary or a hall, a field gave 0.48 a second and the walk took a
 * tenth of a farmer's time in bot matches of every size (docs/BALANCE.md, "Farmers that carry nothing"), so
 * a tenth less from the field leaves a town's food where it was.
 */
export const FARM_RATE = 0.432;
export const BASE_CARRY = 10;

/** Veterancy: kills needed for each rank. Each rank gives +1 attack and +8% max HP. */
export const VET_KILLS = [3, 7, 14];

// Keepfall, the mode without an economy (logic in keepfall.ts).
/** Resource value a keep musters per second: a soldier takes its whole price divided by this, so equal value arrives at equal speed. */
export const KEEPFALL_PACE = 14;
/** Kills that take a player to the Banner, the Citadel and the Crown Age ... */
export const KEEPFALL_AGE_KILLS = [20, 60, 130];
/** ... the seconds after the first player of the match gets there at which everybody else follows ... */
export const KEEPFALL_FOLLOW = 90;
/** ... and the minute of the match at which everybody still behind is taken there anyway. */
export const KEEPFALL_AGE_MINUTES = [5, 10, 15];
/** Each waystone a player holds speeds the muster of all their keeps by this percentage. */
export const KEEPFALL_WAYSTONE_PCT = 10;
/** Stone paid to the player who razes a finished keep: the price of one keep (BUILDINGS.keep.cost). */
export const KEEPFALL_SPOILS = 600;
/** What a keep musters until its owner chooses. */
export const KEEPFALL_FIRST = 'militia';
/**
 * The works of a Keepfall start: the buildings that stand beside every player's first keep from the first
 * tick, and in which that player researches. What is in their `techs` lists is researched by the player
 * there, for nothing but time, and no age hands it out (keepfall_works.ts).
 */
export const KEEPFALL_WORKS = ['forge', 'guildhall'];
/**
 * Whether a faction's bonuses count in Keepfall. They do not. They are made for the standard game, most of
 * them for its economy, which Keepfall does not have, and the few that are for a fight decided the mode: the
 * sturdier infantry of one faction won it two duels in three (docs/BALANCE.md, "Keepfall's factions and
 * armies"). So in Keepfall every player's keeps muster the same soldiers at the same pace, whatever faction
 * the player chose.
 */
export const KEEPFALL_FACTIONS: boolean = false;

/** Whether the factions' bonuses count in a match of `mode` (GameConfig.mode): everywhere but in Keepfall. */
export function factionCounts(mode: string): boolean {
  return mode !== 'keepfall' || KEEPFALL_FACTIONS;
}

// Market (logic in market.ts). There is one market for the whole match: its
// prices are the gold one lot of food, wood or stone is worth, and every
// trade by anybody moves them.
/** Resource units in one lot: all trading is in whole lots. */
export const MARKET_LOT = 100;
/** Price of a lot at the start of a match, by resource index (gold itself is not traded). */
export const MARKET_START = [100, 100, 0, 130];
/** Prices never leave this range. */
export const MARKET_MIN = 20;
export const MARKET_MAX = 300;
/** Selling a lot lowers its price by this much; buying one raises it by as much. */
export const MARKET_STEP = 3;
/** A seller is paid this percentage of the price, a buyer pays this percentage: the gap is the market's cut. */
export const MARKET_SELL_PCT = 70;
export const MARKET_BUY_PCT = 130;
/** Every so many seconds each price moves one point back towards its start. */
export const MARKET_DRIFT_SECS = 15;
/** Most lots one trade command may carry. */
export const MARKET_MAX_LOTS = 5;
/** Tribute to an ally: sent in steps of TRIBUTE_STEP up to TRIBUTE_MAX at a time; this percentage is lost on the way. */
export const TRIBUTE_STEP = 100;
export const TRIBUTE_MAX = 1000;
export const TRIBUTE_FEE_PCT = 20;

// ---------------------------------------------------------------------------
// Stat resolution
// ---------------------------------------------------------------------------

/** Concrete stats of one unit or building type for one player. */
export interface Stats {
  name: string;
  hp: number;
  atk: number;
  armorM: number;
  armorP: number;
  range: number;
  speed: number;
  los: number;
  reload: number;
  cost: number[];
  time: number;
  bonus: Record<string, number>;
}

export interface PlayerMods {
  gather: number[];
  farm: number;
  carry: number;
  build: number;
  techCost: number;
  ageTime: number;
  flags: Record<string, boolean>;
}

export interface PlayerStats {
  types: Record<string, Stats>;
  mods: PlayerMods;
}

function classesOf(key: string): string[] {
  const u = UNITS[key];
  if (u) return u.classes;
  const b = BUILDINGS[key];
  if (!b) return [];
  const cls = ['building'];
  if (b.atk) cls.push('tower');
  return cls;
}

function applies(e: Effect, key: string): boolean {
  if (e.unit && e.unit.indexOf(key) >= 0) return true;
  if (e.cls) {
    const cls = classesOf(key);
    for (let i = 0; i < e.cls.length; i++) if (cls.indexOf(e.cls[i]) >= 0) return true;
  }
  return false;
}

/**
 * Fold faction + age + researched techs into concrete stats. Pure function
 * of its inputs; the result is cached in the runtime and rebuilt whenever a
 * tech completes. `keepfall` is true for a player of a Keepfall match: the
 * technologies of that mode count, and no technology has a price.
 */
export function computePlayerStats(faction: string, age: number, techs: Record<string, boolean>, keepfall = false): PlayerStats {
  const effects: Effect[] = [];
  const f = FACTIONS[faction];
  if (f) for (const e of f.effects) if ((e.minAge ?? 0) <= age) effects.push(e);
  // Iterate TECHS in definition order (not research order) so the result is
  // independent of the order techs were researched in. A technology of Keepfall counts in a Keepfall match only.
  for (const key in TECHS) {
    if (!techs[key] || (TECHS[key].keepfall && !keepfall)) continue;
    for (const e of TECHS[key].effects) effects.push(e);
  }

  const mods: PlayerMods = { gather: [1, 1, 1, 1], farm: 1, carry: 0, build: 1, techCost: 1, ageTime: 1, flags: {} };
  for (const e of effects) {
    if (e.flag) mods.flags[e.flag] = true;
    if (!e.p) continue;
    const add = e.add ?? 0;
    const mul = e.mul ?? 1;
    switch (e.p) {
      case 'gather0': mods.gather[0] = mods.gather[0] * mul + add; break;
      case 'gather1': mods.gather[1] = mods.gather[1] * mul + add; break;
      case 'gather2': mods.gather[2] = mods.gather[2] * mul + add; break;
      case 'gather3': mods.gather[3] = mods.gather[3] * mul + add; break;
      case 'farm': mods.farm = mods.farm * mul + add; break;
      case 'carry': mods.carry += add; break;
      case 'build': mods.build = mods.build * mul + add; break;
      case 'techCost': mods.techCost = mods.techCost * mul + add; break;
      case 'ageTime': mods.ageTime = mods.ageTime * mul + add; break;
    }
  }
  // Keepfall has no stockpile to pay from: a technology costs its time there and nothing else (techCost()).
  if (keepfall) mods.techCost = 0;

  const types: Record<string, Stats> = {};
  const fold = (key: string, s: Stats) => {
    for (const e of effects) {
      if (!applies(e, key)) continue;
      if (e.rename) s.name = e.rename;
      if (!e.stat) continue;
      const add = e.add ?? 0;
      const mul = e.mul ?? 1;
      if (e.stat.startsWith('bonus:')) {
        const c = e.stat.slice(6);
        s.bonus[c] = (s.bonus[c] ?? 0) * mul + add;
      } else if (e.stat === 'cost') {
        s.cost = s.cost.map((c) => Math.round(c * mul + add));
      } else {
        const k = e.stat as 'hp' | 'atk' | 'armorM' | 'armorP' | 'range' | 'speed' | 'los' | 'reload' | 'time';
        s[k] = s[k] * mul + add;
      }
    }
    s.hp = Math.round(s.hp);
    types[key] = s;
  };
  for (const key in UNITS) {
    const u = UNITS[key];
    fold(key, {
      name: u.name, hp: u.hp, atk: u.atk, armorM: u.armor[0], armorP: u.armor[1], range: u.range, speed: u.speed,
      los: u.los, reload: u.reload, cost: u.cost.slice(), time: u.time, bonus: { ...u.bonus },
    });
  }
  for (const key in BUILDINGS) {
    const b = BUILDINGS[key];
    fold(key, {
      name: b.name, hp: b.hp, atk: b.atk ?? 0, armorM: b.armor[0], armorP: b.armor[1], range: b.range ?? 0, speed: 0,
      los: b.los, reload: b.reload ?? 2, cost: b.cost.slice(), time: b.time, bonus: {},
    });
  }
  return { types, mods };
}

/** Cost of a tech for a player (applies the techCost modifier). */
export function techCost(t: TechDef, mods: PlayerMods): number[] {
  if (mods.techCost === 1 || t.toAge !== undefined) return t.cost;
  return t.cost.map((c) => Math.round(c * mods.techCost));
}

export function techTime(t: TechDef, mods: PlayerMods): number {
  return t.toAge !== undefined ? t.time * mods.ageTime : t.time;
}

// ---------------------------------------------------------------------------
// Heroes (the rules are in heroes.ts; this is their data)
// ---------------------------------------------------------------------------
//
// In a match with heroes every player has one hero, of a class picked before the match. A class is a unit
// in UNITS (same key, `hero: true`) and an entry here with its skills. Everything about a hero is fixed and
// can be read off the screen by everybody: its numbers follow from its level by the two growth rates below,
// and its three skills come at fixed levels and hold all the time from then on. There is nothing to press.

/** A rule a skill switches on, which heroes.ts reads by name. */
export type HeroRule =
  /** Every blow also strikes the other enemies close to its target. */
  | 'cleave'
  /** Its shots are turned by no armour. */
  | 'pierce'
  /** It mends in a fight too. */
  | 'unbowed';

/** What an aura gives: more damage with every hit, less damage from every hit, or mending out of a fight. */
export type AuraKind = 'might' | 'ward' | 'mend';

/**
 * An aura: what every unit of the hero's team within `r` tiles of it gets while the hero lives. Auras of
 * one kind do not add up: a unit in two of them has the stronger one.
 */
export interface HeroAura {
  kind: AuraKind;
  r: number;
  /** might: damage added to each of its hits. ward: damage taken off each hit on it. mend: health a second. */
  n: number;
}

export interface HeroSkill {
  key: string;
  name: string;
  /** The level at which the hero has it. */
  level: number;
  /** What the screens say it does. Nothing checks it against the fields below. */
  desc: string;
  /** Changes to the hero's own numbers (heroFold()). */
  stats?: { stat: 'armorM' | 'armorP' | 'range' | 'los' | 'reload'; add?: number; mul?: number }[];
  rule?: HeroRule;
  /** From this level on its shots burst this wide (tiles). */
  splash?: number;
  /** Of two auras of one kind that a hero has learned, the later one counts. */
  aura?: HeroAura;
}

export interface HeroDef {
  /** The key of the class, and of its unit in UNITS. */
  key: string;
  /** The kind of hero in one plain word, for the setup screens. */
  role: string;
  /** One line on how it plays. */
  desc: string;
  /** In the order they are learned. */
  skills: HeroSkill[];
}

/** How far the Oathblade's Cleave reaches from the target of its blow (edge to edge), and the share of the blow it deals there. */
export const CLEAVE_R = 1;
export const CLEAVE_SHARE = 0.5;
/** The share of its health a second that the Bulwark's Unbowed mends in a fight. */
export const UNBOWED_SHARE = 0.005;

export const HEROES: Record<string, HeroDef> = {
  oathblade: {
    key: 'oathblade',
    role: 'Warrior',
    desc: 'Fights at the front and makes the soldiers around it hit harder.',
    skills: [
      { key: 'cleave', name: 'Cleave', level: 2, desc: 'Every blow also strikes the other enemies within 1 tile of its target, for half as much.', rule: 'cleave' },
      { key: 'warcry', name: 'Warcry', level: 4, desc: 'Allied units within 6 tiles deal 1 more damage with every hit.', aura: { kind: 'might', r: 6, n: 1 } },
      { key: 'relentless', name: 'Relentless', level: 6, desc: 'Strikes a quarter faster.', stats: [{ stat: 'reload', mul: 0.75 }] },
    ],
  },
  bulwark: {
    key: 'bulwark',
    role: 'Tank',
    desc: 'Very hard to bring down, and it shields the soldiers around it.',
    skills: [
      { key: 'bastion', name: 'Bastion', level: 2, desc: '+1 armour against blades and +2 against arrows.', stats: [{ stat: 'armorM', add: 1 }, { stat: 'armorP', add: 2 }] },
      { key: 'shieldwall', name: 'Shield Wall', level: 4, desc: 'Allied units within 6 tiles take 1 less damage from every hit (never less than 1).', aura: { kind: 'ward', r: 6, n: 1 } },
      { key: 'unbowed', name: 'Unbowed', level: 6, desc: 'Mends half a percent of its health a second, in a fight too.', rule: 'unbowed' },
    ],
  },
  farshot: {
    key: 'farshot',
    role: 'Archer',
    desc: 'Outranges every archer and picks its targets off one by one.',
    skills: [
      { key: 'keeneye', name: 'Keen Eye', level: 2, desc: '+1.5 range and +2 sight.', stats: [{ stat: 'range', add: 1.5 }, { stat: 'los', add: 2 }] },
      { key: 'piercing', name: 'Piercing Shots', level: 4, desc: 'Its arrows are turned by no armour.', rule: 'pierce' },
      { key: 'quickdraw', name: 'Quick Draw', level: 6, desc: 'Shoots 30% faster.', stats: [{ stat: 'reload', mul: 0.7 }] },
    ],
  },
  wayseer: {
    key: 'wayseer',
    role: 'Mage',
    desc: 'Its bolt bursts among the enemy, and it mends the soldiers around it.',
    skills: [
      { key: 'mendinglight', name: 'Mending Light', level: 2, desc: 'Allied units within 6 tiles that are out of a fight mend 2 health a second.', aura: { kind: 'mend', r: 6, n: 2 } },
      { key: 'widebolt', name: 'Wide Bolt', level: 4, desc: 'Its bolt bursts half as wide again: 1.2 tiles.', splash: 1.2 },
      { key: 'renewal', name: 'Renewal', level: 6, desc: 'Mending Light reaches 8 tiles and mends 4 health a second.', aura: { kind: 'mend', r: 8, n: 4 } },
    ],
  },
};
export const HERO_KEYS = Object.keys(HEROES);

/**
 * A hero's levels have no end, and every one takes more than the one before it: the second level takes
 * HERO_XP_FIRST experience, and every level after it HERO_XP_STEP more than the level before it took (75, then
 * 105, 135, 165 and so on). heroXpAt() adds them up. A hero learns its last skill at the sixth level; past
 * that a level is health and attack (heroFold()), a longer wait when it falls and a bigger prize for whoever
 * fells it (heroes.ts).
 *
 * (There were eight levels once, and each took a third more: 100, then 40 more each time. The owner asked,
 * after playing with heroes, for levels that come a little faster and never stop: "Heroes that learn faster,
 * and without end" in docs/BALANCE.md.)
 */
export const HERO_XP_FIRST = 75;
export const HERO_XP_STEP = 30;
/** The experience at which `level` begins: none for the first, then 75, 180, 315, 480, 675, 900, 1155 and on without end. */
export function heroXpAt(level: number): number {
  const n = Math.max(0, Math.floor(level) - 1);
  // (n * (n - 1) is even, so this is a whole number.)
  return HERO_XP_FIRST * n + (HERO_XP_STEP * n * (n - 1)) / 2;
}
/** Every level after the first adds this share of the hero's first health and of its first attack (rounded). */
export const HERO_HP_GROWTH = 0.18;
export const HERO_ATK_GROWTH = 0.12;
/** ... and this share to what the arithmetic of the bots counts it as (its `cost`). */
export const HERO_WORTH_GROWTH = 0.35;

/** The skills a hero of class `cls` has at `level`, in the order it learned them. */
export function heroSkills(cls: string, level: number): HeroSkill[] {
  const def = HEROES[cls];
  return def ? def.skills.filter((s) => s.level <= level) : [];
}

/** Does a hero of class `cls` at `level` have the rule `rule`? */
export function heroHas(cls: string, level: number, rule: HeroRule): boolean {
  const def = HEROES[cls];
  if (!def) return false;
  for (const s of def.skills) if (s.rule === rule && s.level <= level) return true;
  return false;
}

/** How wide the shots of a hero of class `cls` at `level` burst (0: they hit one target). */
export function heroSplash(cls: string, level: number): number {
  const def = HEROES[cls];
  let splash = UNITS[cls] ? UNITS[cls].splash : 0;
  if (def) for (const s of def.skills) if (s.splash !== undefined && s.level <= level) splash = s.splash;
  return splash;
}

/** The auras of a hero of class `cls` at `level`: of each kind, the one it learned last. */
export function heroAuras(cls: string, level: number): HeroAura[] {
  const def = HEROES[cls];
  const out: HeroAura[] = [];
  if (!def) return out;
  for (const s of def.skills) {
    if (!s.aura || s.level > level) continue;
    let at = -1;
    for (let i = 0; i < out.length; i++) if (out[i].kind === s.aura.kind) at = i;
    if (at >= 0) out[at] = s.aura; else out.push(s.aura);
  }
  return out;
}

/**
 * Raise the numbers of a hero's unit in a player's stats to those of its level: health, attack and worth by
 * the growth rates, then the changes of the skills it has. `ps` must come fresh from computePlayerStats():
 * folding the same stats twice would count every level twice. A hero of the first level is as UNITS has it.
 */
export function heroFold(ps: PlayerStats, cls: string, level: number): void {
  const def = HEROES[cls];
  const s = ps.types[cls];
  if (!def || !s) return;
  const up = Math.max(0, Math.floor(level) - 1);
  s.hp = Math.round(s.hp * (1 + HERO_HP_GROWTH * up));
  s.atk = Math.round(s.atk * (1 + HERO_ATK_GROWTH * up));
  s.cost = s.cost.map((c) => Math.round(c * (1 + HERO_WORTH_GROWTH * up)));
  for (const sk of def.skills) {
    if (sk.level > level || !sk.stats) continue;
    for (const c of sk.stats) s[c.stat] = s[c.stat] * (c.mul ?? 1) + (c.add ?? 0);
  }
}
