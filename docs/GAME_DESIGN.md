# Game design

What Hearthmarch is as a game, and why it is that way. This document describes mechanics and intent. It contains no statistics: every cost, rate and stat is in `src/sim/defs.ts`, and the method and findings of balancing are in [BALANCE.md](BALANCE.md). How the mechanics are implemented is in [ARCHITECTURE.md](ARCHITECTURE.md); what is planned is in [ROADMAP.md](ROADMAP.md); the evidence behind the choices is in [DESIGN_RESEARCH.md](DESIGN_RESEARCH.md).

## Pillars

1. **The economy is the game under the game.** Villagers, four resources, drop-off buildings and a town that must keep growing. Armies are paid for by decisions made minutes earlier.
2. **Readable counters, real control.** A small roster where every unit has a clear job and a clear weakness. Attacks take time to land and projectiles fly, so positioning and timing change outcomes. Nothing in combat is rolled.
3. **Team games first.** The reference match is four against four, with friends and bots mixed freely. Shared objectives on the map give teams something to fight over besides each other's towns.
4. **One roster, small faction twists.** Every faction fields the same units and buildings and differs by a few bonuses, so a player who knows one faction can read all of them.
5. **Instant and light.** It runs in a browser tab on an ordinary laptop, with no install and no downloads beyond the page.
6. **Original.** The name, factions, units, maps, models and sounds are Hearthmarch's own. The genre is the inspiration; nothing is copied from any game in it.

## The reference match

The default is a 4v4: the skirmish screen opens on it and a multiplayer room has eight seats in two teams. It is meant to play like the genre's team games on three kinds of ground: open land, where early raids and map control decide things; dense forest, where economies grow behind chokepoints and large armies meet late; and a hybrid of the two. Smaller team games, one against one and free-for-all use the same rules.

Settings a host can change: map and map size, starting resources, population cap, whether the map starts revealed, the seed, teams, factions (or random), and a bot level for any seat.

## A match from first villager to conquest

1. **Start.** Each player has a Great Hall, a handful of villagers, an Outrider and a small stockpile (`START_VILLAGERS`, `START_RES` in `src/sim/game.ts`).
2. **Hearth Age.** Villagers go to food and wood. Houses raise the population limit. The Great Hall should never stop training villagers. The Outrider scouts and can claim a waystone.
3. **Banner Age.** The three military lines open, with the Forge and Watchtowers. First raids, first fights over waystones.
4. **Citadel Age.** Lancers and siege engines arrive; fortified positions can now be broken.
5. **Crown Age.** The last upgrades. Large armies, and games that are still open are decided here.
6. **End.** A player with no buildings left is out. The last team with a player standing wins. If the last teams fall in the same instant the match is a draw. A player may resign at any time.

## Ages

A player advances by researching the next age at the Great Hall. Which age unlocks what is the `age` field of each definition; as the game stands:

| Age | Opens |
|---|---|
| Hearth Age | Villager, Militia. Great Hall, House, Lumberyard, Miner's Camp, Granary, Farm, Barracks. |
| Banner Age | Spearman, Archer, Skirmisher, Outrider. Archery Yard, Stable, Forge, Watchtower. First upgrades. |
| Citadel Age | Lancer, Battering Ram, Catapult. Siege Yard. Stronger upgrades. |
| Crown Age | The final tier of upgrades. |

## Resources and drop-offs

| Resource | Comes from | Dropped at | Mostly pays for |
|---|---|---|---|
| Food | Berry bushes, then farms | Great Hall, Granary | Villagers, most soldiers, advancing an age |
| Wood | Trees | Great Hall, Lumberyard | Buildings, farms, ranged units, siege |
| Gold | Gold ore, held waystones | Great Hall, Miner's Camp | The strongest units and most military upgrades |
| Stone | Stone outcrops | Great Hall, Miner's Camp | Great Halls and Watchtowers |

The last column describes the costs as they stand; the `cost` of each entry in `UNITS`, `BUILDINGS` and `TECHS` decides.

Design points:

- **Walking time is the hidden cost.** A villager carries a limited load back to a drop-off, so placing a Lumberyard, Miner's Camp or Granary next to the resource is the first economic skill the game teaches.
- **Farms never run out** and are worked by one villager each. Food is therefore safe in the late game and needs no upkeep.
- **Gold is the contested resource.** Ore runs out; waystones keep paying. Spearmen, Skirmishers and Outriders cost no gold (as the costs stand), so a player short of gold can still field an army, but not the strongest one.
- **Population** is limited by housing (Houses and Great Halls) and by the match's population cap.

## Units and counters

Nine units, one roster for everyone:

| Unit | Trained at | Job |
|---|---|---|
| Villager | Great Hall | Gathers, builds, repairs. |
| Militia | Barracks | Cheap early infantry; its upgrade line becomes the heavy infantry of the late game. |
| Spearman | Barracks | Beats cavalry. |
| Archer | Archery Yard | Ranged damage; strong against slow infantry. |
| Skirmisher | Archery Yard | Cheap ranged unit whose job is to beat archers. |
| Outrider | Stable | Fast scout and raider. |
| Lancer | Stable | Heavy cavalry: rides down archers and siege. |
| Battering Ram | Siege Yard | Destroys buildings, shrugs off arrows, cannot attack ordinary units. |
| Catapult | Siege Yard | Area damage at long range, with a minimum range. |

The counter system as the game teaches it (the How to play screen, `howToContent()` in `src/client/menu.ts`):

- Spearmen beat cavalry. Archers and swords beat spearmen.
- Archers shred slow infantry. Skirmishers and cavalry beat archers.
- Lancers ride down archers and siege, and fear spears.
- Rams flatten buildings and shrug off arrows. Catapults hit an area: spread out.
- Units that score kills earn ranks, and each rank adds attack and health.

How it is built: every unit has `classes`; attackers have bonus damage against classes; there are two kinds of armour, against melee and against piercing attacks; siege attacks ignore armour. A counter is therefore always visible in the definitions as a bonus or an armour value, never a hidden rule. Upgrades at the Barracks, Archery Yard and Stable improve one unit line each (some also rename it); the Forge improves attack and armour across lines.

What makes fights more than arithmetic:

- **Wind-up and reload.** A unit must stand still for a moment before its hit lands or its arrow leaves, then reload. Kiting works but costs damage; pulling a hurt unit back is worth doing.
- **Real projectiles.** Arrows and stones fly to where the target was. A moving target can dodge. The Leading Shots technology makes archers and towers aim ahead, and is the researchable answer to dodging.
- **Veterancy.** Units that kill earn ranks. Keeping veterans alive matters.
- **Attack-move, patrol and queued orders** are the control verbs. Group moves keep a formation. A patrol is an attack-move to and fro between where the unit stood and a point, until the next order.
- **Stances** decide how far a soldier goes after enemies it picks itself, and are the answer to being baited. *Aggressive*, the default, chases whatever comes into sight. *Defensive* fights what can be fought within a short leash of its post (or, on an attack-move or a patrol, of the spot where it left its route), lets the rest go and walks back. *Hold position* never takes a step: it hits what comes within reach or range. Attacked from beyond its leash, a defensive unit still answers, as far as the leash. A stance governs only what a unit does on its own: an order from the player always wins, and the stance is back in force when the order is done. Villagers have no stance. (`STANCE_*` in `src/sim/state.ts`; `acquire()`, `endAttack()` and `DEFENSIVE_LEASH` in `src/sim/units.ts`.)

## Factions

Four factions share the roster. Each has three bonuses (`FACTIONS` in `src/sim/defs.ts`; the figures are there):

| Faction | Motto | Leaning |
|---|---|---|
| Valemark | "Hold the line." | Sturdier infantry, cheaper farms, faster houses and watchtowers: a defensive, economic start. |
| Thornwood Clans | "The forest remembers." | Better wood gathering, faster training at the Archery Yard, longer archer range late: ranged armies. |
| Solari League | "Gold opens every gate." | Better gold mining, cheaper technologies, faster age-ups: technology and timing. |
| Stormriders | "Outrun the thunder." | Faster cavalry, cheaper Outriders, faster stables: raiding and mobility. |

The bonuses are deliberately small. Faction-unique units and abilities are on the roadmap, not in the game.

## Waystones

Standing stones are scattered over every map. Keep units beside one with no enemy near and it becomes yours; an enemy takes it the same way. A held waystone pays its owner a trickle of gold and reveals the land around it. A waystone cannot be attacked or destroyed.

Why they exist: they give the scout something to do from the first minute, give teams a reason to leave their towns, and tie late-game gold to ground that must be held rather than to a safe corner. They are also the hook for a future victory condition based on map control (see the roadmap).

## Maps

Maps are generated from a seed, so every match is new and a seed can be replayed. The map types are the entries of `MAP_TYPES` in `src/sim/mapgen.ts`:

- **Highgrass Steppe:** open grassland. Few natural defences; scouting and raids matter early.
- **Gloamwood:** dense forest with trails and chokepoints. Safer economies, later and larger fights.
- **Marchwood:** homes hidden in deep forest around an open heartland rich in gold and waystones. Teams grow behind the trees and fight in the open.

Start positions follow the teams: allies sit side by side on one arc, facing the other team, so a team of three or four has sheltered inner seats and exposed outer ones. Whatever the map, the generator's job is fairness: every player gets comparable resources near their Great Hall, and everything a player needs is reachable.

## Victory

Conquest is the only way to win today: destroy every building of every enemy team. There is no score victory, timer or wonder. Alternative conditions are on the roadmap and will be optional settings.

## Bots

Bots fill any seat, as allies or enemies, at four levels: Easy, Medium, Hard and Brutal. They issue the same commands a player does and, as the levels stand, none is given free resources, cheaper units or stronger soldiers. A higher level decides more often, grows a bigger economy and army, researches upgrades, adapts its army to what the enemy fields and, at the top, pulls its archers back between volleys, weighs up the enemy army before it attacks and calls its army home when its base is in danger (`LEVELS` in `src/sim/ai.ts`). Each bot favours archers, cavalry or infantry, chosen at random per match.

Two things bots do not do yet: they are not limited by fog of war (they read the whole map), and allied bots do not coordinate with their team or respond to requests.

## Deliberate differences from the genre's classics

| Choice | Why |
|---|---|
| A foundation does not block movement until it is about a third built. | Placing foundations to trap units or wall instantly reads as an exploit. Blocking is earned by work. |
| Farms are permanent and take one villager. | Removes a late-game chore without removing the decision of how many to build. |
| Villagers at work pass through each other and through their own idle soldiers. | Resource lines never jam, and a parked army cannot shut down its own economy. |
| Every attack has a wind-up; projectiles can miss a moving target; nothing is random. | Control is rewarded and outcomes are explainable. |
| Leading Shots is a technology. | Dodging stays a skill early and has a paid answer later. |
| Units earn ranks for kills. | Preserving an army matters, and a fight leaves a story. |
| The Great Hall shoots back on its own. | An undefended town is punished less brutally by one early raid. |
| Command buttons sit on a keyboard-shaped grid, by key position. | Every action has a hotkey from the first game, on any keyboard layout. |
| The top bar shows villagers per resource and idle villagers. | The information strong players track by habit is visible; acting on it stays manual. |
| No automatic villager queue. | Keeping the Great Hall busy is the genre's core habit. Shift-click queues five at once to save clicks, not decisions. |
| Waystones pay gold and give vision. | See "Waystones". |
| Reconnecting, pausing, spectating and bots in empty seats are built in. | Long team games among friends should not be lost to one dropped connection or one missing player. |
| Simultaneous elimination is a draw. | The result is decided once per tick, by teams, so no side wins by update order. |

Things that are missing rather than decided against (walls and gates, a market and tribute, sheltering villagers in buildings, hunting, water units, faction-unique units, a cost for repairs) are listed in the roadmap.

## What the design avoids

Taken from the "Things to avoid" section of the design research, which gives sources for each:

- Automating decisions in standard rules.
- Shrinking the economy, or making income safe and endless: because farms are endless food, late gold must stay tied to contested ground.
- Projectiles that cannot miss, sluggish attack timing, or dice in combat.
- Hidden-rule tricks as tests of skill. A technique is either an explicit command or it is left out.
- Hard bans on forward building. Prefer soft costs.
- Many half-finished modes. Add a mode when the last one is polished.
- Unlocks, decks or paid factions, and separate rosters per faction.
- Population caps that ordinary machines cannot hold with eight players.
- Ranked ladders and anti-cheat for strangers. This is a game for people who know each other.
- Borrowed names, voice lines or numbers.
