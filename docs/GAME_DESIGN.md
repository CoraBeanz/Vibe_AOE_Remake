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

Settings a host can change: map and map size, starting resources, population cap, whether the map starts revealed, whether the great beast is in the match, the seed, teams, factions (or random), and a bot level for any seat.

## A match from first villager to conquest

1. **Start.** Each player has a Great Hall, a handful of villagers, an Outrider and a small stockpile (`START_VILLAGERS`, `START_RES` in `src/sim/game.ts`).
2. **Hearth Age.** Villagers go to food and wood. Houses raise the population limit. The Great Hall should never stop training villagers. The Outrider scouts and can claim a waystone.
3. **Banner Age.** The three military lines open, with the Forge and Watchtowers. First raids, first fights over waystones.
4. **Citadel Age.** Lancers and siege engines arrive; fortified positions can now be broken.
5. **Crown Age.** The last upgrades. Large armies, and games that are still open are decided here.
6. **End.** A player with no buildings left is out (walls and gates do not count). The last team with a player standing wins. If the last teams fall in the same instant the match is a draw. A player may resign at any time. A match can also be set to end by Concord or at a time limit (see "Victory").

## Ages

A player advances by researching the next age at the Great Hall. Which age unlocks what is the `age` field of each definition; as the game stands:

| Age | Opens |
|---|---|
| Hearth Age | Villager, Militia. Great Hall, House, Lumberyard, Miner's Camp, Granary, Farm, Barracks, Palisade. |
| Banner Age | Spearman, Archer, Skirmisher, Outrider. Archery Yard, Stable, Forge, Watchtower, Market, Stone Wall, Gate. First upgrades. |
| Citadel Age | Lancer, Battering Ram, Catapult. Siege Yard. Stronger upgrades. |
| Crown Age | The final tier of upgrades. |

## Resources and drop-offs

| Resource | Comes from | Dropped at | Mostly pays for |
|---|---|---|---|
| Food | Berry bushes, then farms | Great Hall, Granary | Villagers, most soldiers, advancing an age |
| Wood | Trees | Great Hall, Lumberyard | Buildings, farms, palisades, ranged units, siege |
| Gold | Gold ore, held waystones, selling at the Market | Great Hall, Miner's Camp | The strongest units and most military upgrades |
| Stone | Stone outcrops | Great Hall, Miner's Camp | Great Halls, Watchtowers, stone walls and gates |

The last column describes the costs as they stand; the `cost` of each entry in `UNITS`, `BUILDINGS` and `TECHS` decides.

Design points:

- **Walking time is the hidden cost.** A villager carries a limited load back to a drop-off, so placing a Lumberyard, Miner's Camp or Granary next to the resource is the first economic skill the game teaches.
- **Farms never run out** and are worked by one villager each. Food is therefore safe in the late game and needs no upkeep.
- **Gold is the contested resource.** Ore runs out; waystones keep paying. Spearmen, Skirmishers, Outriders and Battering Rams cost no gold (as the costs stand), so a player short of gold can still field an army and still bring a town down, but cannot field the strongest army. The ram is on that list on purpose: when it cost gold, wars that outlasted the ore could not be finished ([BALANCE.md](BALANCE.md), "Wars that could not end").
- **Population** is limited by housing (Houses and Great Halls) and by the match's population cap.

## Market and tribute

From the Banner Age villagers can build a **Market** (`market` in `BUILDINGS`). It does two things.

**Trading.** At a Market a player sells food, wood or stone for gold, or buys them with gold, a lot at a time. The whole match shares one price list (`state.market`): every sale lowers the price of that resource a step, every purchase raises it, for everyone, and a price left alone drifts back to where it started. The Market keeps a cut both ways, so selling a lot and buying it back always loses gold. The numbers are the `MARKET_*` constants in `src/sim/defs.ts`; the rules are `trade()` and `updateMarket()` in `src/sim/market.ts`.

Why: gold ore runs out and food and wood do not, so long games used to end with full granaries and nothing to spend them on. The Market turns a surplus into gold at a falling rate. The first lots pay well and a flooded market pays little, so it gets a starved economy moving again without replacing mining, and the ore and the waystones stay worth fighting over. Because the prices are shared, heavy selling by one player spoils the price for all the others, allies and enemies alike.

**Tribute.** A player with a Market can send any of the four resources to a living ally in round amounts; a share is lost on the way (`TRIBUTE_*`, `tribute()`). The receiver needs no Market and is told who sent what. Tribute lets a team feed its strongest army or put a raided ally back on its feet, and the fee keeps it from being a free common purse.

**Bots** of the levels that spend what they gather build a Market from the Citadel Age once food and wood pile up. They sell a lot at a time while they are short of gold, but not into a flooded market; they buy only when they are out of food or wood and rich in gold; and they send a share of a large pile to an ally who has run out (`src/sim/ai_market.ts`).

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

## Walls and gates

Villagers can close ground off. Three pieces, all one tile, on the military tab of the build menu (`palisade`, `wall` and `gate` in `BUILDINGS`):

| Piece | From | What it is |
|---|---|---|
| Palisade | Hearth Age | Stakes, paid in wood. Cheap and quick to put up, and it falls to a handful of soldiers in moments: it stops scouts and early raiders and buys time against anything more. |
| Stone Wall | Banner Age | Paid in stone. Blades and arrows barely mark it; rams and catapults go through it. |
| Gate | Banner Age | Wood and stone. The owner's team walks through it; to everyone else it is a wall. |

**Laying a line.** A palisade or a stone wall is dragged: press where the line starts, release where it ends. Every free tile on the line gets a segment and is paid for one by one, so a line stops where the stockpile does, and the pointer shows the number of segments and the price before the button comes up. Trees, water and buildings on the line are left as part of the barrier. A diagonal comes out as a staircase, because units could be pushed between two segments that only touch at a corner. The builders share the line out and work along it. One drag lays at most `WALL_MAX` segments.

**Gates** are placed one at a time, in a gap or on a finished segment of the player's own, which the gate replaces. The gap is open until the gate is about a third built, like any foundation. Allies pass through each other's gates; enemies never do, and an enemy standing in a gateway when the gate closes is put outside.

**What walls do to a fight.** Soldiers leave walls alone unless a wall is in their way: an enemy they would go for is out of reach behind it, or they are on an attack-move or a patrol to a place they cannot walk to. Then they take on the nearest segment they can get at, break through and carry on. Archers and towers shoot over walls at anything in range. A soldier does not set off on its own after an enemy it cannot get at. Walls, palisades and gates do not keep a player in the game: a player whose other buildings are gone is out, and their walls go with them.

Why: on open ground the only defence used to be soldiers and towers, so the open map had no answer to an early raid except a bigger army. A wall is that answer, and the prices make it a decision. A palisade round a whole town is a real share of an early stockpile, and stone in a wall is stone that is not in a tower or a second Great Hall. The gate is what makes a wall usable: without it a player walls their own army in. The rule that a foundation does not block until it is about a third built applies to walls too, so nobody is sealed in or out by a row of unbuilt outlines.

Bots do not build walls yet. They break through them like anyone else.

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

Why they exist: they give the scout something to do from the first minute, give teams a reason to leave their towns, and tie late-game gold to ground that must be held rather than to a safe corner. They are also what the optional Concord victory is fought over (see "Victory").

## The great beast

At the middle of the map, round the central waystone, stands a ring of standing stones, and inside it lies the Cairnback: a beast the size of a house, with a cairn grown onto its back. It belongs to nobody. Slaying it is the one thing in a match that a team has to set out to do together, and it pays the team that does. The rules are in `src/sim/wilds.ts`; the numbers are the `BEAST_*` constants there and in `src/sim/constants.ts`, and the `cairnback` entry of `UNITS`. A host can leave the beast out ("The great beast" in the skirmish setup and in a room), Keepfall never has it, and a map made too small to keep the lair well away from every town has none.

Every rule can be read off the screen by every player:

- **It sleeps** until a fixed minute of the match (`BEAST_WAKE`). Asleep, it cannot be harmed. The top bar counts down to the minute.
- **Awake, it waits.** It harms nobody who has not harmed it, and no soldier, tower or stray shot goes for it by itself: fighting it takes an order.
- **It is fought from inside the ring.** Whoever is sent at it walks into the ring before striking or shooting, archers and catapults too, so it cannot be worn down from a safe distance. Rams, which only break buildings, cannot fight it at all, and nothing can be built inside the ring: no tower helps, and no wall pens it in.
- **Wounded, it fights whoever stands inside the ring**, the nearest first, whichever team they belong to. It finishes a blow it has begun, it outruns a horse, and it never leaves the ring. Stepping out of the ring is the way out of the fight.
- **While the ring is empty it walks back to its place and mends fast** (`BEAST_HEAL`). Once it is whole, what each team did to it is forgotten: it cannot be chipped away over a whole match, and a fight that was broken off starts from nothing.
- **The reward goes to the team that did most of the damage** since the beast was last whole, whoever struck the last blow: food and gold for each of its players still in the match (`BEAST_BOUNTY` the first time), and a boon, Cairnblood, under which the team's units mend by themselves once nothing has hit them for a while (`MEND_SHARE`, `MEND_AFTER`).
- **It comes back, tougher and worth more.** A fixed time after it falls (`BEAST_RETURN`) the beast is in its lair again, awake. Every time it has fallen it has more health, by a fixed share of its first health (`BEAST_GROWTH`), and pays more, by a fixed share of its first reward (`BOUNTY_GROWTH`, `beastBounty()`). The boon is the same every time, and it ends the moment the beast returns.
- **It is as big as the teams.** Its health follows the largest team of the match, counted when the match begins (`Beast.size`, `beastHealth()`): the health in `UNITS` is that of the first beast of a 4v4, and every player fewer in the team takes the same share off (`BEAST_SEAT`), down to well under half of it in a duel. The reward is per player, so it follows the teams by itself.

Everybody is told all of it: when the beast wakes, when a team wounds it, its health and each team's share of the damage for as long as the fight lasts, who slew it and holds the boon, and when it returns. The chip in the top bar and the beast's own panel say what the beast has and what it pays, and while it is gone, what the next one will have and pay. The fog of war still hides the armies standing at the lair, so what is left to scout is who is there and with how much.

Why it is built this way. The idea came from the people who play the game: a beast that it takes a deliberate effort to slay, in a game that stays predictable, so that the winner is whoever had the better plan and carried it out better. So nothing about the beast is rolled and nothing is hidden. Its place, its hour, its strength, its prize and the state of a fight are known to both teams, and what is left is decisions. Going for it takes an army away from the front for a minute or two and costs soldiers. The other team is told, and can strike the town that the army left, or come to the ring: arriving late does not steal the prize, because the prize follows the damage and not the last blow, but arriving in force breaks the fight up, and whoever stands nearest has the beast to deal with. The prize is worth having and does not decide a match: a handful of soldiers' worth of food and gold for each player, and an army that recovers between battles rather than one that hits harder. Measured between equal bots, the side that slays the beast first goes on to win about three matches in four, and three in five when the kills are made to pay nothing ([BALANCE.md](BALANCE.md#the-great-beast-bots-ladders-and-the-first-balance-pass)): the prize tilts a match and does not settle it. A unit that is being hit does not mend, so the boon shortens the wait between two battles more than it changes one.

That the fight is shown to everyone, and not only to those whose scouts see it, is a choice that could go the other way. It is made this way because a prize that one team can take unseen is a gamble for the team that did not happen to look.

Why it grows, and why it is as big as the teams. A beast with one fixed strength is right at one moment of one kind of match. Bot matches showed both halves of that ([BALANCE.md](BALANCE.md#the-great-beast-bots-ladders-and-the-first-balance-pass)): the beast that cost a team of four a minute and a handful of soldiers at minute eighteen fell in twenty seconds, for nothing, to the armies of minute thirty-seven, and a player alone in a duel came to it six minutes later than a team of four, or not at all. So the beast grows the way the armies do, by steps that are fixed and announced: a team knows what the next one has before it sets out. The reward grows more slowly than the beast, because the boon comes with it every time. And the strength follows the size of the teams, because that is what decides how many soldiers can come.

What is not settled. The numbers have been through five rounds of bot matches, some six hundred and fifty games, and no match between people. Late in a match the beast is still no danger to a full army by itself: what a late kill costs is the time the army stands in the ring while the other team knows where it is. And a team that leaves the first beast alone until late meets the small first one ([ROADMAP.md](ROADMAP.md)).

## Guarded camps

Beside every player's base lies a den inside a small ring of stones, and by it stand three Cairnlings: creatures of the Cairnback's kind, the size of a boar. They guard a hoard. Clearing a camp is the small errand next to the beast's great one: something a player does alone, with a warband, in the first ten minutes or whenever there are soldiers to spare, for a prize that is worth about four of those first soldiers and no more. The rules are in `src/sim/wilds.ts` ("Guarded camps"); the numbers are the `CAMP_*` constants there and the `cairnling` entry of `UNITS`. A host can leave the camps out ("Guarded camps" in the skirmish setup and in a room), Keepfall never has them, and a map with no room for a camp for everybody has none.

As with the beast, every rule can be read off the screen by every player:

- **One camp for every player, at the same place from home.** The map generator gives every seat a camp beside its own base, the same walk from the hall for everybody and nearer to that hall than to any base of another team. On the maps set in the trees a camp is a pocket in the forest at the end of a way of its own from the hall. The camp is nobody's all the same: anybody may clear anybody's.
- **The guards wait.** They stand by their den from the first minute, harm nobody who has not harmed them, and nothing goes for them by itself: fighting them takes an order.
- **They are fought from inside the ring.** Whoever is sent at a guard walks into the ring before striking or shooting, archers too. Rams cannot fight them, and nothing can be built inside the ring.
- **Wounded, they all fight whoever stands inside the ring**, the nearest first. They never leave the ring, and they are faster than anything a player can train, so nothing leads them a dance and nobody outruns them inside it. Stepping out of the ring is the way out of the fight.
- **While the ring is empty they go back to their places and mend within seconds** (`CAMP_HEAL`). Once the guards that are left are whole, the camp is at rest and what anybody did to it is forgotten. A guard that has fallen stays fallen until the camp has been cleared.
- **The hoard goes to one player**: the one whose soldiers did most of the damage since the camp was last at rest, whoever struck the last blow. It is food and gold (`CAMP_PRIZE` of each), the same every time, and it is that player's alone, not the team's.
- **The guards come back.** A fixed time after a camp is cleared (`CAMP_RETURN`) its guards stand there again, the same as before, and the hoard with them. They do not grow.

Everybody can see all of it: the camps are drawn on the minimap from the first minute, whatever the fog hides; a player's own camp has a chip in the top bar that says how many guards it has left or when they are back; a guard's panel says who has done what to its camp; and a player is told when their soldiers clear a camp, when somebody else clears the one beside their base, and when its guards are back.

What a camp costs. Eight of the first soldiers a player has can clear a camp and lose about three of their number, which is most of what the hoard pays; ten or more lose next to nobody, and so do better soldiers. A handful is cut down, and so are archers without soldiers in front of them. The figures are in [BALANCE.md](BALANCE.md#the-guarded-camps).

Why they are built this way. The idea came from the people who play the game: a second way to get resources, through a fight, beside the villagers' work. It had to fit a game that is meant to be predictable, in which the better plan wins. So a camp has no chance in it and nothing hidden: its place, its guards, its prize and its hour of return are the same for everybody and known from the first minute, and what is left is the decision of when to send whom. The prize is small on purpose. Villagers stay the economy: a camp cleared at its every return is worth what one or two villagers gather in the same time, and it takes soldiers away from home to get it. And it is one player's, because a prize for the whole team at every base would be eight prizes.

Three rules are there to close the cheap ways. The guards mend at once and forget, so a camp cannot be worn down by walking in and out, and a raider who wounds a camp and leaves has no claim on it. They are faster than any horse, so a rider cannot lead them round the ring while archers shoot. And they are fought from inside the ring, so nothing shoots them from safety. What is left is the plain fight, which costs what it costs.

What is not settled. The numbers are from controlled fights and from matches between bots, and no match between people. From the Banner Age on, with a few upgrades, a camp falls to any real army without loss: after the first clearing it is an errand, not a fight. The guards could grow with the match, as the beast does, but then a camp would be one more thing to keep track of. And nothing in the rules keeps a player's camp for that player: an enemy who clears it has its hoard, which is a raid worth making and one that bots do not make yet ([ROADMAP.md](ROADMAP.md)).

## Maps

Maps are generated from a seed, so every match is new and a seed can be replayed. The map types are the entries of `MAP_TYPES` in `src/sim/mapgen.ts`:

- **Highgrass Steppe:** open grassland. Few natural defences; scouting and raids matter early.
- **Gloamwood:** dense forest with trails and chokepoints. Safer economies, later and larger fights.
- **Marchwood:** homes hidden in deep forest around an open heartland rich in gold and waystones. Teams grow behind the trees and fight in the open.

Start positions follow the teams: allies sit side by side on one arc, facing the other team, so a team of three or four has sheltered inner seats and exposed outer ones. Whatever the map, the generator's job is fairness: every player gets comparable resources near their Great Hall, and everything a player needs is reachable. The great beast's lair is at the very middle, the one spot as far from every seat as from any other, on bare ground with open land all round it, and two teams of the same size see mirror images of it. In a match with guarded camps every seat has its camp at the same distance from its hall, off to the same side of every base, so that there is one camp in every gap between two bases.

## Victory

Conquest is always on: destroy every building of every enemy team. Two more endings can be switched on for a match, in the skirmish setup or by the host of a room. Both are off unless chosen (`concord` and `timeLimit` in `GameConfig`; the rules are in `src/sim/victory.ts`).

- **Concord.** A team that holds most of the waystones, strictly more than half of all of them, starts a countdown that every player sees. If the team still holds most when it runs out, the team wins. The moment the team does not, the countdown is off; the next team to hold most, the same one or another, starts from the top. Allies' waystones count together, and a defeated player holds none. Why: a long game gets a clear target and a deadline instead of a slow siege of the last town, and the waystones become worth an army. The countdown is long and public on purpose: everybody has several chances to break it, and nobody loses to something they could not see coming.
- **Time limit.** When the time is up, the team with the highest score wins, and equal best scores are a draw. A team's score is the sum of its players' scores, fallen allies included, but a team with nobody left cannot win. A player's score (`playerScore()`) counts what they destroyed, built, trained, gathered and researched, their age, their population and buildings, and the waystones they hold. Why: some evenings have an end, and a fixed length suits a group that wants one more game.

Conquest still ends a match early under either setting, and the end screen says which way the match was won. Bots play for Concord, each level in its own way (see "Bots"). They send soldiers to break an enemy countdown, guard the waystones of their team, and take the waystones on their side of the map, so against bots a countdown has to be held, not only started. There is no wonder and no relic victory.

## Keepfall, the battle mode

A second mode for nights when nobody wants a long match: no villagers, no gathering, no build orders. It is the owner's request for a mode in which soldiers arrive by themselves and the whole game is the fight. It is chosen as the Mode in the skirmish setup and in a multiplayer room, it has its own top bar and command card, and bots of all four levels play it.

- **Keeps muster by themselves.** Every player starts with one Keep and an outrider. A keep turns out one kind of soldier, for nothing, for as long as it stands, and its owner only chooses which kind. A soldier takes its price divided by a fixed pace to arrive (`musterTime()`), so a costly soldier comes slowly and a cheap one quickly: equal value arrives at equal speed, and the counters of the standard game decide fights here too. Changing the kind loses the work done on the soldier in hand, so answering the enemy costs a little time.
- **A keep houses what it musters.** Each keep houses a fixed number of soldiers (`pop` of the keep). An army at that size stops growing until it loses someone, so a player cannot win by waiting.
- **Kills bring the ages.** A player advances at fixed numbers of kills (`KEEPFALL_AGE_KILLS`), and with the age come all its soldiers and upgrades at once.
- **Being first is a head start, not the match.** A fixed time after the first player of the match reaches an age (`KEEPFALL_FOLLOW`), everybody has it, friend and enemy alike, and at fixed minutes (`KEEPFALL_AGE_MINUTES`) an age comes to all whatever the kills. The top bar shows each player when the next age comes to them, and an alert names whoever got there first, so the stretch in which one side has the better soldiers is known to both. Nobody is locked out of the late game and every match reaches siege.
- **Waystones speed the muster.** Each waystone a player holds makes all their keeps faster (`KEEPFALL_WAYSTONE_PCT`). They are the thing to fight over before anybody can hurt a keep.
- **Keeps fall to rams.** A keep's armour is above the attack of every soldier, so a full army with every upgrade needs minutes to bring one down while its garrison keeps arriving; six rams need under one. Rams come with the Citadel Age, and until then the fight is in the field.
- **Spoils.** Whoever razes a finished keep is paid its stone (`KEEPFALL_SPOILS`), exactly the price of raising a keep of their own wherever they like. A raised keep builds itself, musters what the first keep musters, and houses as many soldiers again.
- **Out without a keep.** A player with no keep left is out, whatever army they still have, and the last team with a keep wins.
- **A keep takes a rally point** like any building that turns out soldiers: right-click with it selected and its soldiers walk there as they step out.

Why these rules: the pace rule keeps the roster's balance without a second set of numbers; ages by kills reward fighting early instead of hiding; following the first player keeps that reward to a lead both sides can plan around, where at first one player's kills could put a whole team four minutes ahead and the match was over ([BALANCE.md](BALANCE.md#keepfall-second-pass)); the clock keeps a losing player in the game; and spoils turn a razed keep into momentum that the other side can see coming and answer. What is still open is in the roadmap: the side that loses the first keep rarely razes one back.

**Bots in Keepfall** play the mode with a brain of their own (`src/sim/ai_keepfall.ts`) and the same four levels. Composition is the whole strategy when soldiers cost nothing, so a bot sets each keep to the kind its army is shortest of, by its style and age, and changes a keep's kind just after a soldier steps out, when nothing is lost. Before the Citadel Age it fights in the field and for the waystones and keeps out of the arrows of enemy keeps; from then on it musters rams and besieges a keep with them, its soldiers walking just ahead so the rams are never alone. Spoils raise a keep at once, beside its first one on the side away from the enemy. Rams at one of its keeps bring its soldiers home, and its melee soldiers go for the rams first. A bot whose army is full when a ram is ready disbands its cheapest soldiers to let the ram out, as a player would with the Delete key, so two full armies cannot wait each other out. From Medium up a bot gives up a match that is lost: when the enemy team has had three times its own team's keeps for a minute and a half, it resigns, unless a person on its team plays on. Easy musters little but its favourite soldier, walks at the nearest keep long before it has rams to hurt it, and brings too few. Medium keeps a mixed army, brings enough rams, and plays with its team: one bot picks the enemy and the waystone, the team sets out together once half of it is ready, and it goes to an ally whose keep is under a real attack. Hard also answers what the enemy fields, weighs a fight before it takes it, keeps to its own side of the map while its team is clearly the weaker, and waits under its keep instead of going out one by one into a stronger force. Brutal adds the hit-and-run of its archers and calls a siege home when its keep is in real danger. A bot can take a seat at any moment of a match and plays it from what it finds.

## Bots

Bots fill any seat, as allies or enemies, at four levels: Easy, Medium, Hard and Brutal. They issue the same commands a player does and, as the levels stand, none is given free resources, cheaper units or stronger soldiers. A higher level decides more often, grows a bigger economy and army, researches upgrades and adapts its army to what the enemy fields. From Medium up a bot spends what it gathers to a plan instead of banking it. Hard and Brutal weigh up the enemy army and the towers behind it before they attack; Brutal also pulls its archers back between volleys and calls its army home when its base is in danger (`LEVELS` in `src/sim/ai.ts`). Each bot favours archers, cavalry or infantry: usually the one its faction's bonuses suit, otherwise chosen at random per match.

**As a team.** From Medium up, the bots of a team agree on one enemy and send their waves there on a shared beat, walk to an ally's Great Hall that is under attack, and put a real attack on an ally ahead of setting out themselves. With a Market they send a share of a large stockpile to an ally who has run out.

**Giving up.** From Medium up, a bot resigns a game that has been clearly lost for several minutes, late in the match and once only two teams are left, the way a player would. It never does while a human ally is still playing, and a seat a regent holds counts as a human's.

**Concord.** In a match with a Concord countdown the bots fight over the waystones with soldiers, not only with their scout. Breaking an enemy countdown comes first: the bot sends a detachment to the nearest waystone the counting team holds and stays until it is its team's; when the enemy holds more than one beyond a bare majority, the bots of a team go to different waystones. Easy does this only in the last two minutes, with a few soldiers, so a person can win by Concord against it. Medium waits until half the countdown has run. Hard and Brutal go once a countdown has run for half a minute, size the detachment to the enemy standing at the waystone (and leave one alone that they could not take), and in the last three minutes send everything they have, an attack wave included. From Hard up, a bot also drives enemies away from a waystone of its team (one bot answers, the one whose town is nearest); Medium does so only while its team's countdown runs. From Medium up, a bot with soldiers to spare and no attack under way takes the waystones on its side of the map; Hard and Brutal also go for the one waystone their team lacks for most when they are the stronger there. Brutal leaves a few soldiers at a waystone it took while its team holds most. Soldiers on such a job are left out of the bot's waves and its walk back to the rally point until the job is done.

**The great beast.** From Medium up, the bots of a team go for the beast together (`src/sim/ai_beast.ts`). One of them, the team's first seat that hunts, decides for all, on arithmetic that a player could do: what the soldiers the team could send deal a second, how long each of them stands under the beast's blows, and so whether the beast falls, how long it takes and what it costs (`huntOdds()`, which is checked against real fights in the tests). Soldiers that are out on an attack or on a Concord job are not counted, and neither are siege engines. What a level accepts is in the `PLAY` table: Easy never goes; Medium goes when the beast falls for at most six tenths of the party and no more than the team is paid for it; Hard and Brutal pay less, and go only when the party that would be left after the kill is still a match for the strongest enemy team's whole army, so that the enemy could not come and take the kill. The bots gather outside the ring on their own side of it, go in together once nearly all are there, and are given no other orders while they are at it. They break off a fight that the arithmetic says is lost, walk out of the ring and leave the beast alone for some minutes. They leave the lair to an enemy army that is stronger than they are and drive off a weaker one before they turn to the beast. Hard and Brutal also march on an enemy team that is fighting the beast with too few soldiers to hold them off as well, whether or not they could take the beast themselves. A bot whose town is under attack, or whose ally's is, stays out of the hunt. When a person of the team has sent soldiers at the beast, the bots count those soldiers with their own and come straight in if that is enough. The team is told when its bots gather for the beast and when they call a hunt off; the other team hears of the fight, as it does of any.

**Guarded camps.** From Medium up, a bot clears the camp beside its own base (`src/sim/ai_camps.ts`). Every bot decides for itself, since the hoard is one player's, and on arithmetic that a player could do: what the soldiers it has at home deal a second, how long each of them stands under the guards' blows, and so whether the camp falls and what it costs (`campOdds()`, which is checked against real fights in the tests). It goes when the fallen would cost no more than a share of the hoard that its level accepts (the `PLAY` table: Medium seven tenths, Hard and Brutal half, Easy never), and only if the camp would fall with room to spare, because the fight of a handful of soldiers hangs by a thread. The party gathers outside the ring on the side of the bot's hall and goes in together, with one order: soldiers who arrive one by one are beaten one by one. It walks out of a fight that the arithmetic says is lost and leaves the camp alone for some minutes. A bot whose town is under attack, or whose ally's is, calls its party home, and gives the town a minute of quiet before it goes back. It stays away while an enemy's soldiers stand at its camp, and while somebody else has done so much to the guards that the hoard would be theirs.

**The regent: when a player's connection drops.** In a multiplayer match the town of a player who has lost their connection stands still for a few seconds while their game tries to reconnect, and everyone is told in the chat. If they are still away after that (`regentAfterMs` in `server/room.ts`), a bot takes over their seat and plays it from where it stands: it puts idle villagers to work, keeps the town growing and defends it, the way a Medium bot does by default (`regentLevel`). The team is told in the chat that a bot holds the seat, and the seat keeps its name and colour. A regent never resigns, and the seat does not forfeit while it holds it: it waits for its player as long as the match lasts. The moment the player is back, the seat is theirs again, with whatever the regent made of it. Leaving the room on purpose still resigns at once.

What bots do not do yet: they are not limited by fog of war (they read the whole map), they do not answer signals or requests, they never change stance or patrol, they do not build walls, and they do not play for score as a time limit nears. At the great beast they do not time a hunt to an enemy attack elsewhere, and they do not strike the town of a team whose army is at the lair. They clear only the camp beside their own base: they do not raid an enemy's camp, they do not drive a raider off their own, and an Easy bot never clears its camp at all.

## Deliberate differences from the genre's classics

| Choice | Why |
|---|---|
| A foundation does not block movement until it is about a third built. | Placing foundations to trap units or wall instantly reads as an exploit. Blocking is earned by work. |
| Soldiers attack a wall only when it is in their way. | An army walking past a town should not stop to chew on its fence, and an army sent into a walled town should break in without being told which segment to hit. |
| Walls and gates do not keep a player in the game. | A match must not hang on a forgotten stretch of palisade in a corner of the map. |
| Battering Rams cost food and wood, no gold. | The ore runs out. A side that has won the field must still be able to take the town. |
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
| One neutral beast, on a clock, fought in the open and announced to everyone. | See "The great beast". The genre's wild animals are food or a nuisance; this one is an objective, and it is built so that taking it is a plan the other team can read and answer. |
| Reconnecting, pausing, spectating and bots in empty seats are built in. | Long team games among friends should not be lost to one dropped connection or one missing player. |
| Simultaneous elimination is a draw. | The result is decided once per tick, by teams, so no side wins by update order. |

Things that are missing rather than decided against (sheltering villagers in buildings, hunting, water units, faction-unique units, a cost for repairs) are listed in the roadmap.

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
