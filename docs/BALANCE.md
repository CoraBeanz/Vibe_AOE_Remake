# Balance: method and findings

How Hearthmarch is balanced, which tools to use, what the first pass found and changed, and what is still open. All numbers that define the game live in `src/sim/defs.ts`; this document records evidence and decisions, not stats.

**Read this first:** everything here was measured with bots and scripted fights. Bots are not people. They bank resources, they do not scout, and they micro in simple ways. Treat the results as a floor for sanity ("nothing is obviously broken"), and treat reports from real games as the higher authority.

## What "balanced" means here

1. **The counters the game teaches are true at equal cost**, in every age where both units exist: spears beat cavalry; archers and swords beat spears; archers shred slow infantry; skirmishers and cavalry beat archers; lancers ride down archers and siege and fear spears; rams flatten buildings and shrug off arrows; catapults punish clumps and die to anything that reaches them.
2. **No unit is good against everything, and none is useless.**
3. **Pacing:** a well-played start reaches the Banner Age around minute 6 to 8, the Citadel Age around 13 to 16 and the Crown Age around 22 to 28. A 1v1 between good players ends in roughly 25 to 45 minutes.
4. **Factions** stay near 45 to 55 percent against each other.
5. **Bot levels** are clearly ordered, Easy is beatable by a newcomer, and no level gets free resources.

## Tools

All tools are deterministic: the same command line gives the same result.

| Tool | What it answers | Example |
|---|---|---|
| `scripts/arena.ts matrix` | Every unit against every other at equal resource value, for an age and upgrade level | `npx tsx scripts/arena.ts matrix age=3 techs=all` |
| `scripts/arena.ts duel` | One match-up in detail, with per-side age, upgrades, faction, rank and simple micro (`kite`, `focus`, and `bot`: the hit and run of a Brutal bot, by every shooter of the side) | `npx tsx scripts/arena.ts duel archer militia microA=kite` |
| `scripts/arena.ts siege` | Units against a building, including its defensive fire | `npx tsx scripts/arena.ts siege ram tower count=4` |
| `scripts/arena.ts beast` | An army sent at the great beast from outside its ring: does the beast fall, how long does it take, what does it cost; the beast of a smaller match (`size=1` to `4`, the largest team) or one that has fallen before (`falls=`); and the two tricks the ring is there to stop (`micro=edge`, `micro=bait`) | `npx tsx scripts/arena.ts beast militia:20,archer:20 age=1 size=2` |
| `scripts/arena.ts camp` | An army sent at a guarded camp from outside its ring: is the camp cleared, how long does it take, what does it cost; the two tricks (`micro=edge`, `micro=bait`); and guards with other numbers, to try a change before making it (`hp=`, `atk=`, `speed=` and so on) | `npx tsx scripts/arena.ts camp militia:8` |
| `scripts/arena.ts armies` | Two armies of several kinds at equal cost, each drawn up as an army walks: who wins, what is left, and which kind did the killing, by what the dead cost. An army is a list (`militia:12,archer:8`) or one of the bots' three plans at a price (`infantry@4800`), and `counters=1` lets each plan answer the other as a Hard bot does. A quick look at a plan, and a brittle guide: see [The armies](#the-armies) | `npx tsx scripts/arena.ts armies infantry@4800 archers@4800 age=2 techs=all counters=1` |
| `scripts/ladder.ts` | Many bot games, summarised: win rates by level, faction and map, game length, age-up times, villager counts, army mix; and every fight at the great beast's lair, with a summary for the first fall, the second and so on (`beastpay=0`, `boon` or `res` plays the same games with a kill that pays nothing or half, to measure what the reward does); and every clearing of a guarded camp: when, by whom, at what price (`camppay=0` plays the same games with camps that pay nothing, `camps=0` without camps); and with `heroes=1` the heroes: the levels they ended at, how often they fell, when the levels came, with a class list for each side (`ha=`, `hb=`) and five experiments that change one thing for one side only (`herocare=A`, `herohunt=A`, `heroxp=A`, `herofor=A`, `wb=2`); `swap=0` leaves side A in the first seats in every game, which is how to ask what a seat is worth, and every summary says how often the side to the east of the other won and the side to the south; `order=B` lets side B's bots decide before side A's, which says what the order of deciding is worth; `sa=infantry sb=archers` gives every bot of a side the army it favours (`archers`, `riders`, `infantry`), which is otherwise the one thing a bot match throws dice for; every game lists what each side trained, what its living soldiers cost per player at minutes 12, 16, 20 and 24 and the minute it lost its first player, and the summary says what each side's dead soldiers cost and which kinds killed them; `try=name,name` plays the ladder with trial changes from `scripts/trials.ts` switched on, and `try=name.A` gives a trial in the bots' code to side A alone (the arena takes `try=` too) | `npx tsx scripts/ladder.ts a=3 b=2 games=60` |
| `scripts/trials.ts` | Not a tool to run: the list of changes that are being tried, by name. A change to the game's tables (`UNITS`, `TECHS`, `FACTIONS`, the bots' army tables) or a switch in the bots' code, measured with `try=` before it goes into the game or is dropped. A trial that is answered is taken out; what stays is the way back from a change that a report from a real game brought (`oldcav`, the lancer as it was, and `oldplans`, the bots' armies as they were planned round it) | `npx tsx scripts/ladder.ts teams=2v2 sa=infantry sb=archers try=<name>` |
| `scripts/town.ts` | A bot's town and what comes to it, without a match: a rider that rides round the town (how far the bot's soldiers went after it, how many of them at once, whether the bot still set out on its attack) and raiders that walk in (how long they lasted, what the bot lost). `guard=0` plays either against the bot that does not guard its town ([The guard of a bot's town](#the-guard-of-a-bots-town)) | `npx tsx scripts/town.ts rider level=2,3,4 seed=11,23,31 radius=10,14` |
| `scripts/bench.ts` | One bot game with a timeline, for looking closely | `npx tsx scripts/bench.ts 8 60 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4` |

Arguments are documented at the top of each file. Reading a matrix cell: `+62` means the row unit won with 62 percent of its value alive; `-45` means it lost and the column unit kept 45 percent.

Practical notes:

- A ladder of 96 one-against-one games takes about three minutes on four cores when split with `shard=0/4` … `shard=3/4` and a shared `out=` file.
- **Long ladders run on GitHub.** A ladder of twelve 4v4 games is a quarter of an hour of four cores. Write its arguments on a line of `scripts/ladder-request.txt` and push the branch (any branch but `main`): the `Ladder` workflow spreads each ladder over up to five machines that play four games at a time, and its `report` job lists every game and prints the summary, which also appears on the page of the run. `Run workflow` on the Actions page does the same from typed arguments. Every game is printed with the hash of its final state, so the same line played on your machine must show the same hash; a game with an error inside the simulation fails the run.
- **Keepfall ladders are short enough for a developer's machine.** A Keepfall duel between bots takes about a second of one core, a 2v2 three and a 4v4 ten, so 240 2v2s are three to four minutes in four parts (`shard=k/4` with a shared `out=`, then `in=` for the report). Play a batch of them from a copy of the repository that nothing edits (`git worktree add --detach`, with `node_modules` linked into it): a ladder loads `src/sim` when it starts, so an edit in the working tree changes the ladders still to start ([Keepfall's factions and armies](#keepfalls-factions-and-armies)).
- **Sample size matters.** With about 15 games per faction pairing, a 9 to 6 result means nothing. Look at a faction's total over 45 or more games, and repeat on new seeds (`seed=`) before believing a difference of less than 15 points.
- **Count by map when the answer should be a half.** What a seat or a side of the map is worth is asked of games that share maps, and the games on one map are not so many tries. Take for every map the games the one won less the games the other won, and set the sum of those against the root of the sum of their squares; two ladders on one set of maps are one sample ([The armies](#the-armies), "For the next ladder").
- To test a change without touching your working tree, copy the repository to a scratch folder, link `node_modules` into it, change the number there and run the ladder from that folder. For a change that is a number in a table or a switch in the bots, a trial does it without a copy: an entry in `scripts/trials.ts` and `try=<name>` on the ladder's line, which also plays on GitHub.
- **Older results need `wilds=0`.** `scripts/bench.ts` and `scripts/ladder.ts` play with the great beast unless told otherwise, as the menus do, and a map with its lair is laid out differently in the middle. Every ladder and bench line quoted in this document from before "The great beast: first numbers" replays the games it was measured on only with `wilds=0` added (Keepfall lines excepted: that mode has no beast). `tests/wilds.test.ts` checks that a match without wilds has the map it always had. The guarded camps are the same story: both scripts play with them unless told `camps=0`, and a map with camps is laid out differently beside every base, so a line quoted from before "The guarded camps" needs `camps=0` as well.
- **A ladder with the factions of both sides in rotation plays every pairing on every map, in 72 games.** With `fa=cycle fb=cycle` the pairings of factions come round every twelve rounds, and the maps move on by one after every twelve, so that 36 rounds, which is 72 games, play every pairing on every map from both sides: use a multiple of 72 to compare factions. Until [Heroes: the balance pass](#heroes-the-balance-pass) the maps did not move on, a pairing met on one map for ever, and a faction of side B knew one or two maps only. So the faction figures of the earlier sections were measured on a schedule that was not level, and a line with `fa=cycle fb=cycle` quoted from before that pass replays its games only up to the twenty-fourth (with `heroes=1` not at all). With heroes, the classes of such a ladder stay for four rounds and then move on by one, so that every faction leads each class as often as the others; before that pass they moved with side A's factions.
- **One faction against the other three: `fa=<key> fb=cycle`.** Side A then leads that faction in every game and side B each of the others in turn, so no game is played that a change to the faction cannot change, and side A's share is the faction's. In a 2v2 or a 4v4 it is a whole side of one faction against a whole side of another, which `fa=cycle` cannot set up. Use 360 games, 120 against each of the three, on GitHub, and beside the shares count the games that changed hands against the same ladder without the change ([The Stormriders](#the-stormriders)).
- **Play a ladder again to see what its figure owes to luck.** A trial that moves one bonus by a hair (wood gathering at +15.01%, where it is +15%) leaves a faction as strong as it was and makes every game another game, so the same line with that trial is a second draw of the same question on the same maps. Between two such draws four duels in ten change hands, about as many one way as the other. So 360 duels are good to about three in a hundred either way and the 120 against one faction to five or six, and a candidate is picked on a figure that is partly luck: play it again on maps that nothing has been played on, with the game as it is beside it, before it goes in ([The two ends: Thornwood and the Stormriders](#the-two-ends-thornwood-and-the-stormriders)).
- **Read the pairings, and reckon the fight first.** A faction's total with every faction against every other stands on three pairings, each of some 160 games on three sets of maps of the default match, and the draw of one pairing moves the total by up to four in a hundred: a move in such a table is believed when it comes back on maps that nothing has been played on. What a change gives one faction can come wholly out of one other, which the totals do not say and the pairings do. And before a ladder is spent on a number that counts in a fight, reckon what it changes there: health counts in blows, and a step that adds no blow is no step ([Valemark](#valemark)).
- **Read every figure by map.** A ladder plays the kinds of map in turn, so its total is a mean over them, and every summary has the line `by map, side A won`. Between Hard bots a whole side of archers wins three forest games of the default match in four against a whole side of riders and loses three in five on the steppe, so a faction whose bots field archers leads in the forest and trails in the open whatever its bonuses are. Before a bonus is blamed for a lead on one map, play the faction with the same army on both sides (`sa=archers sb=archers`). And a side that is all of one army, or four of one faction, shows a difference larger than a side of several has it ([The map and the army a bot picks](#the-map-and-the-army-a-bot-picks)).
- **One job of a round can hang on its machine.** If a job is still playing long after its neighbours have finished, play its share on your machine: the same line with `shard=k/20` for the four parts of that job (job j of five plays parts 4j-4 to 4j-1 of twenty) and a shared `out=`. The games it had reported must end on the same hashes. A push of the next request cancels the job, and the report of a cancelled round still lists what arrived.

`tests/balance.test.ts` pins the relations in point 1 and the direction of the bot ladder, so a change that breaks the counter triangle fails CI. It runs in a few seconds because it uses the arena, not full games.

## Pass one (7 December 2026)

### Determinism re-check

Run after the simulation review fixes, before any balance work:

- Four configurations (2 to 8 bots, two maps) gave identical hashes at every 3,000-tick checkpoint in separate processes.
- Snapshot rule: four games, a snapshot restored and followed in parallel for 37,000 to 64,000 shadow steps each, no divergence.
- Command fuzz: four games with about 5,600 commands each, 5 to 40 percent of them corrupted, no exception and no broken invariant.

### The start

A new game showed population 6/5: five villagers and an outrider against a Great Hall that housed five. The Great Hall now houses 10, so the first house matters after four more villagers instead of before the first.

### Counters

The arena showed several taught relations failing or lopsided in the first build. The changes, all in `defs.ts`:

| Change | Effect in the arena |
|---|---|
| Militia: less health, slower, no pierce armour; the sword upgrades give less | Swords were the answer to everything in the early ages; archers now beat them, as taught |
| Archers: +1 attack and a bonus against all infantry (was spears only); crossbow and arbalest upgrades add to it | "Archers shred slow infantry" holds in every age |
| Skirmishers: longer range, no minimum range, larger bonus against spears; the veteran upgrade adds range | They reliably beat archers and are not helpless when something reaches them |
| Spearmen: slightly slower; the pike upgrade gives a little less health | Still the answer to cavalry, no longer an all-purpose line |
| Lancers: more health and melee armour; the heavy lance upgrade is larger | The gold-heavy unit is worth its gold: it beats everything except spears. (Taken back after the first report from a real game: [The lancer, after test play](#the-lancer-after-test-play).) |
| Catapults: less damage to units, more to buildings | Still punish clumps; no longer erase armies |
| Leading Shots costs less; the Crown Age costs more and takes longer | The technology is bought; the last age arrives in the target window |

Where it stood after pass one (row against column, equal value, no micro; the matrix with the lancer as it is now is under [The lancer, after test play](#the-lancer-after-test-play)):

```
Banner Age, no upgrades
              militia  spearman    archer skirmisher     scout
    militia         .       +38       -53       +73       +39
   spearman       -38         .       -54       +15       +84
     archer       +53       +54         .       -77       -58
 skirmisher       -73       -15       +77         .       -87
      scout       -39       -84       +58       +87         .

Crown Age, every upgrade
              militia  spearman    archer skirmisher     scout    knight  catapult
    militia         .       +74       -30       +83       +61       -25       +42
   spearman       -74         .       -65       +46       +74       +67       -14
     archer       +30       +65         .       -61       -73       -82       -35
 skirmisher       -83       -46       +61         .       -94       -96       -83
      scout       -61       -74       +73       +94         .       -64       +55
     knight       +25       -67       +82       +96       +64         .       +65
   catapult       -42       +14       +35       +83       -55       -65         .
```

Also pinned by tests: hit-and-run archers shred slow infantry but still lose to cavalry and skirmishers; a watchtower stops a handful of swords but not a real push; arrows do not take a tower and rams do; the Great Hall holds off an early rush by itself but not an army; ranks from kills help without snowballing.

### Pacing

From 60-game ladders between neighbouring bot levels on all three maps:

- Hard and Brutal bots reach the Banner Age at about 7.3 minutes, the Citadel Age at about 14 and the Crown Age at 20.5 to 21.5.
- About 30 villagers at minute 10; 46 (Hard) to 59 (Brutal) at minute 20; Brutal reaches the 200 population cap.
- 1v1 games last 35 minutes on average (23 to 63).
- Eight 4v4 games between Hard bots, on all three maps, all ended: 36 to 76 minutes, median 44.

### Bots

Bots get no resource bonus at any level. Levels differ in economy size, number of halls and production buildings, whether they research upgrades and build counters, whether their archers hit and run, whether they judge a fight before taking it and pull back from one they are losing, and, since the bot pass below, whether they spend to a plan, play as a team and give up a lost game (`LEVELS` in `src/sim/ai.ts`).

| Pairing (1v1, factions mirrored, all three maps) | Pass one (60 games each) | After the bot pass (40 games each) |
|---|---|---|
| Brutal against Hard | 73% | 82% (33 of 40) |
| Hard against Medium | 73% | 80% (32 of 40) |
| Medium against Easy | 85% | 95% (38 of 40) |

With 40 games a result is good to about 13 points either way. Medium against Easy did not move with this pass: on the same 40 games the pass-one bot code wins 39. Pass one's 85 percent was measured on other seeds, and why the two samples differ is not known, so read that step as somewhere between 85 and 95 percent.

#### The bot pass (7 December 2026)

Pass one left three bot problems open: bots banked about 1,400 resources by minute 15, the upper levels were too close together, and allied bots did nothing for each other. Everything below is in `src/sim/ai.ts` and is switched by a field of `LEVELS`. Easy has none of the new fields set and plays exactly as before: 40 Medium against Easy games came out the same, game for game, with the pass-one bot code and with the new code before Medium was given `thrift`.

**Why bots banked.** In 24 Hard mirror games the bank at minute 15 was 1,456, but 868 of it was gold and 346 stone. Food and wood, which every purchase needs, stood at about 120 each. Three causes:

1. Gold arrives whether the bot can use it or not: waystones pay it, and miners stayed on it. In the Banner Age gold buys nothing without food and wood.
2. A few villagers mined stone all game. Only towers and halls use stone, so more than 700 lay unused by minute 25.
3. While a bot saved for the next age, `spare()` added the whole price of the age to every other purchase. For about a quarter of the minutes between 6 and 26 the bot bought nothing while holding close to 2,000.

**Spending to a plan (`thrift`: Medium, Hard, Brutal).**

- A purchase is checked resource by resource against what is set aside (`hold`, `claim()`), so food saved for an age no longer blocks a house that costs wood.
- Set aside: the next villager, a little wood for the next house, the first production building of the bot's style (farms wait for it), the next building it wants, the next age, and the first upgrade that is waiting.
- Villagers follow what the bot can use. The split counts only stock beyond what is set aside, and miners leave gold and stone the bot has no use for.
- When food and wood pile up while every building of a kind is busy, it adds a production building, up to the level's `prod`.
- The army is no longer capped at the size of the next wave. From the Banner Age the bot trains up to `armyMax`, and a surplus goes into the unit it suits: gold into archers and lancers, food and wood without gold into spearmen and skirmishers.
- Military upgrades wait for an army worth upgrading (`UPGRADE_ARMY`).
- A bot that is clearly outnumbered (`PRESSED`) stops saving for an age and for upgrades and trains soldiers. Without this the thrifty Hard lost to Medium's first wave: it met seven soldiers.
- From its second wave on the bot wants more rams and buys them first, so an army of javelins does not end up in front of buildings it cannot bring down. (When rams cost gold it also kept its gold for them. They no longer do: see "Wars that could not end".)

**Counting forts (`fort`: Hard, Brutal).** When a bot that judges fights weighs up an attack, each enemy tower and hall now counts as so much army. Before, it counted soldiers only and walked into towers.

**A wave that could never leave.** `launchSize()` grows with every wave. Late in a long game it grew past what the population cap leaves for soldiers, and a Brutal bot sat at home with 108 soldiers while its enemy had three houses left. A bot now also sets out when its army is full.

**Team play (`team`: Medium, Hard, Brutal).**

- One target. Shortly before each `TEAM_BEAT` (`FOCUS_WINDOW`) the first bot of the team in seat order picks one enemy, by how far it is from the team and what defends it, and keeps the pick unless another is clearly better. Its allies read the pick (`AIState.focus`) and all waves go there.
- Help. Soldiers standing at home go to an allied hall that is under attack, from further away than before. While a bot's wave is away its reserve goes too, but only to a real attack (`RAID_WORTH`), not after a scout passing by.
- A real attack on an ally (`RAID_WORTH`) comes first: the bot deals with it before it sets out on its own wave.

**Giving up (`concede`: Medium, Hard, Brutal).** Late in a game (`CONCEDE_AFTER`), once only two teams are left, a bot whose side has had a far smaller army and population than the other side for `CONCEDE_TICKS` without a break resigns. It never does while a human ally is still playing. The reason is under "Games end" below.

**What it did to the bank.** Average over 40 games (24 for pass one), as food / wood / gold / stone:

| | Minute 15 | Minute 25 | Soldiers at minute 25 |
|---|---|---|---|
| Hard, pass one | 1,456 (120 / 121 / 868 / 346) | 1,375 (180 / 171 / 292 / 732) | 26 |
| Hard, now | 1,050 (130 / 209 / 544 / 167) | 949 (177 / 263 / 177 / 332) | 49 |
| Brutal, pass one | 1,349 (48 / 86 / 957 / 259) | 2,530 (390 / 497 / 556 / 1,087) | not recorded |
| Brutal, now | 1,158 (180 / 171 / 652 / 155) | 1,826 (389 / 689 / 292 / 456) | 62 |

The pass-one rows are from mirror games, the new ones from Brutal against Hard. Hard's bank fell by about 30 percent, Brutal's by 14 percent at minute 15 and 28 percent at minute 25. The better measure is what was bought with it: a Hard bot has nearly twice the soldiers at minute 25 with a slightly larger economy (65 villagers, was 60), and the thrifty Hard beat the pass-one Hard in 25 of 39 games (64 percent). What is still banked: gold that piles up during the Banner Age, when little can use it (about 550 at minute 15), and, for Brutal, everything it gathers after it reaches the population cap around minute 25 to 30.

**Tried and dropped.**

- Spending whatever is there, with nothing set aside: 12 wins in 39 against the old Hard. Cheap spearmen ate the wood and the archery range was never built.
- Upgrades as soon as they are affordable: twice the upgrades and half the soldiers at minute 15; 22 of 40.
- Standing down from ageing whenever the enemy has the larger army: the bot never advanced; 27 of 40 against Medium. `PRESSED` is set well below an even fight for that reason.

**Medium.** With `thrift` for Hard and Brutal only, Hard beat Medium in 75 of 80 games: too big a step. With it Medium loses to Hard in 32 of 40 and beats Easy in 38 of 40 (39 without it, on the same games), so Medium has it too. Lowering Medium's `armyMax` as well changed neither result (33 and 38 of 40) and was dropped.

**Team games.** Six 4v4 games of Hard against Hard, one side with `team` and one without, on all three maps: the side that plays as a team won 4 of the 5 that ended (38 to 45 minutes, median 40). In 2v2 the first seven games went the other way (1 win for the team side), which looked like help that trickles in: a reserve of four walking to an ally's hall as soon as any enemy unit came near it. Twenty-four more 2v2 games, eight on each map, came out 12 to 12, so the seven were noise and team play neither helps nor hurts in 2v2. The reserve rule was tightened all the same (a real attack only, see "Help" above), because four soldiers sent after a scout are four soldiers missing from the next wave. The tests pin the mechanism (`tests/balance.test.ts`: allies agree on one enemy, soldiers at home march to an ally's hall under attack), not that it wins.

One of the six 4v4 games did not end within 100 minutes. Each side lost one player by minute 45, the gold ran out, and three bots a side traded spearmen and skirmishers evenly from then on (about 6,200 kills each). `concede` does nothing for an even game. Hard against Hard with `team` on both sides, the default team game, was slower than pass one: of 6 games 5 ended, after 50 to 58 minutes (median 51; pass one 36 to 76, median 44), and one was still going at 100 minutes. Both games that did not end were on Gloamwood. What was done about it is under "Wars that could not end" below.

**Games end, when one side is ahead.** When the gold on a map is gone neither side can build rams or catapults, and bot armies turn into skirmishers and spearmen. Skirmishers win that field but are slow against buildings: in the arena 40 of them need three minutes for a hall that 40 spearmen take in 42 seconds. So a bot that has won the fighting can fail to take the town. Brutal against Hard ran into the 75-minute limit that way in 4 of 40 games, all on Marchwood. With `concede` the same 40 games all end (median 38.5 minutes, longest 58). The 36 that had a winner keep the same winner, so no bot gave up a game it would have won, and 30 of the 40 end sooner because the loser resigns instead of being razed hall by hall. No ladder row in this pass has a simulation error.

### Factions

Hard against Hard, every pairing from both seats, all three maps:

| Faction | Before (76 games) | After (95 games) | New seeds (144 games) |
|---|---|---|---|
| Stormriders | 70% | 57% | 44% |
| Solari League | 37% | 51% | 51% |
| Thornwood Clans | 46% | 48% | 54% |
| Valemark | 47% | 44% | 51% |

Pooled over the two runs after the change (236 decided games), every faction is between 48 and 51 percent. The swing between the two runs (Stormriders 57, then 44) shows how noisy 45 to 70 games per faction are.

- **Change:** the Stormriders' cavalry speed bonus went from 10 to 5 percent. Speed lets cavalry choose every fight, and bots that favour cavalry were winning two games in three.
- **Tried and rejected:** making Solari bots favour cavalry. Their gold bonus then feeds a lancer army and they won 72 percent of 92 games. Solari bots keep choosing a style at random, which lands near 50 percent. This says something about people too: Solari with lancers is the pairing to watch in real games.

## Pass two (7 December 2026): wars that end, the Market, walls

### Wars that could not end

**What was wrong.** After the bot pass 2 of 12 4v4 games between Hard bots were still going at 100 minutes, both on Gloamwood. The pattern was the same each time: by minute 45 the ore was mined out, a ram cost 160 wood and 70 gold and a catapult 160 wood and 130 gold, so neither side could build siege, and armies of skirmishers and spearmen traded evenly in front of halls and towers they could not bring down while their owners banked tens of thousands of food and wood.

**The change.** The Battering Ram costs 80 food and 180 wood and no gold (`UNITS.ram` in `defs.ts`). It costs a little more in all than before and is paid in what a late economy still has. The catapult keeps its gold price: breaking a town must always be possible, erasing an army from range stays tied to gold. The bots needed no change: from their second wave they already want more rams and buy them first.

**The result.** Hard against Hard, 4v4, `team` on both sides, factions mirrored, all three maps:

| Sample | Ended within 100 minutes | Length of the games that ended |
|---|---|---|
| Bot pass, rams cost gold (seeds 910 to 915) | 5 of 6 | 50 to 58 minutes, median 51 |
| Rams without gold (seeds 910 to 921) | 12 of 12 | 36 to 77, median 51 |
| Rams without gold, on the finished build of this pass with the Market, walls and the endings code in (seeds 930 to 941) | 12 of 12 | 42 to 67, median 56 |

The two games that had not ended were played again with the new price: one ended after 55 minutes, the other after 99. So the change turns "never" into "late" for the worst case and does nothing for the typical length: a 4v4 between Hard bots takes 50 to 55 minutes, against 44 in pass one. No game in these samples has a simulation error, and the counter tests still hold (rams flatten buildings, shrug off arrows and die to anything that reaches them).

`tests/balance.test.ts` now pins that the ram costs no gold and that four of them flatten a Great Hall, so a later price change cannot bring the stall back unnoticed.

What it costs: a player with no gold can now mass rams. They cannot hit soldiers, are slow, and fall to any melee unit, so this is a town that must be defended with an army rather than a new way to win a fight. Watch for it in real games.

### The Market

The Market (`MARKET_*` in `defs.ts`) was built so that food and wood left over late in a game can become gold. Checked with one long game, Gloamwood 4v4 between Hard bots, played twice from the same seed (before the ram change, so on a game that drags):

- Market off: the game ended after 64 minutes.
- Market on: no winner at 80 minutes. The bots built their Markets between minutes 18 and 30, sold 194 lots for 4,431 gold in all, about 23 gold a lot, and sent each other 134 tributes.

Two readings. First, the price floor works as designed: bots stop selling into a flooded market (`ai_market.ts`), prices sat near that floor from then on, and eight players together took about as much gold from the Market in the whole game as two or three held waystones pay in that time (a waystone pays 24 gold a minute). The Market is a way out of a shortage, not an income, and it does not replace ore or waystones. Second, it does not end stalled games and may lengthen them: both sides get the same trickle, and tribute keeps a losing ally alive. One pair of games cannot say how much. The 12 games on the finished build above ran a median of 56 minutes against 51 in the sample before it; that difference is inside the noise of 12 games, so it neither confirms nor rules out that the Market makes games longer.

Not measured yet: what a person does with it. A human can sell at the start of a match, when a lot of food is worth a full price, to reach an age early. `MARKET_SELL_PCT` and the price step are the numbers to turn if that becomes the only opening.

### Walls

Prices and strengths are a first guess (`palisade`, `wall`, `gate` in `defs.ts`). What the arena says (`npx tsx scripts/arena.ts siege <unit> <piece> count=N`):

| Attackers | Against | Time to break one segment |
|---|---|---|
| 5 Militia | Palisade | 22 seconds |
| 4 Outriders | Palisade | 34 seconds |
| 10 Archers | Palisade | 55 seconds |
| 10 Militia | Stone Wall | 199 seconds |
| 10 Militia | Gate | 220 seconds |
| 3 Battering Rams | Stone Wall | 24 seconds |
| 3 Battering Rams | Gate | 26 seconds |
| 3 Catapults | Stone Wall | 36 seconds |

The first, fourth and sixth rows are pinned by `tests/balance.test.ts` with wide margins. A palisade does what it is for: it stops a scout and costs an early raid half a minute. A stone wall is close to proof against soldiers: their blades do the minimum damage against its armour, and rams and catapults arrive only in the Citadel Age, so a player who finishes a stone ring in the Banner Age is safe from soldiers for several minutes. That is the genre's rule, and stone is scarce (a ring also costs the towers and the second hall it could have been), but whether it is right for the open map is a question for real games. Bots do not build walls, so no ladder can answer it yet.

Cost to the machine, for the record: a 4v4 tick took 1.14 ms without walls and 1.76 ms with 1,000 segments on the map, and a snapshot grew from 530 to 1,056 KiB.

### Concord and the time limit

Both are off by default. The length of the countdown, whether "most" should mean more than a bare majority on large maps, and the weights of the score (`SCORE_*` in `victory.ts`) are first guesses waiting for games. No bot plays for the score yet.

**Concord bots (December 2026).** Before the bots played for Concord, a Concord match between Hard bots went to whoever's scout stood on the waystones: 8 of 12 games of a 4v4 with `concord=10` were won by a countdown that a scout started in the first minute and nobody broke (`scripts/ladder.ts teams=4v4 a=3 b=3 games=12 seed=930 concord=10`, played on GitHub). With `src/sim/ai_concord.ts`:

- 2v2, Hard against Hard, `concord=6`, 4 games from seed 40 (`scripts/ladder.ts teams=2v2 a=3 b=3 games=4 seed=40 concord=6 minutes=45`). Before: all four won by Concord at minute 7.8 to 8.0, each by the first countdown, started at minute 1.8 to 2.0. After: two won by Concord at minute 38.7 by a team with 197 soldiers left against 27, and two still running at the 45-minute cap with 209 soldiers against 2 (a countdown of the stronger team had 2.2 minutes to go). Of 126 countdowns, 118 were ended by soldiers and 4 by a scout; a broken countdown had run 0.8 minutes on average.
- 2v2, Hard against Easy, `concord=6`, the same seeds: Hard won all four, two by Concord (minutes 13.8 and 26.2) and two by conquest (29.0 and 31.4).

- 4v4, Hard against Hard, `concord=10`, the ladder of the first paragraph again (12 games, which are 6 maps played from both sides). 10 games decided, 6 by conquest and 4 by Concord, and 2 still running at the 60-minute cap; the decided games took 49.9 minutes on average (median 51.8, 36.1 to 59.4), where the median was 13.7 before. There were 456 countdowns, 38 a game, the first at minute 1.2: soldiers ended 418 of them and a scout 26, 8 were still running when the game ended another way, and 4 ran out. A broken countdown had run 0.8 minutes on average and 5.0 at most. In all four Concord wins the winner also had the higher score and more soldiers alive.
- The same 12 games without Concord (`scripts/ladder.ts teams=4v4 a=3 b=3 games=12 seed=930`): 10 decided, 2 at the cap, 48.2 minutes on average (median 46.4, 42.3 to 58.8). Concord did not shorten these games; it changed how four of them ended.
- 4v4, Hard against Medium, `concord=10` (`scripts/ladder.ts teams=4v4 a=3 b=2 games=6 seed=950 concord=10`): Hard won 5 of 6, four by conquest and one by Concord, and one game ran to the cap; 47.8 minutes on average. Of 165 countdowns (Hard 93, Medium 72) soldiers ended 139 and a scout 18; a broken countdown had run 1.4 minutes on average and 7.1 at most.

So a countdown now needs a team that holds the map, and an even Concord match between bots runs as long as a conquest one. Whether that is the right length, or Concord should be a quicker way out for the stronger side (a shorter countdown, or a hold that bots press harder), is a question for play.

One thing that was watched. In the Hard against Hard ladder the team in the first four seats won all five maps that were decided with Concord on, and one of the five decided without it. Five maps cannot tell a lean from chance (a fair coin does that once in sixteen tries, counting both sides), nothing in the rules or in `ai_concord.ts` reads a team's number, and 18 distinct 2v2 games showed no lean: the first seats won 6 of the 14 that were decided (`scripts/ladder.ts teams=2v2 a=3 b=3 games=18 seed=300 concord=6 minutes=45 fa=cycle fb=cycle`). The check on distinct 4v4 games settles it: in 24 games with Concord on (`teams=4v4 a=3 b=3 games=24 seed=960 concord=10 fa=cycle fb=cycle`, on GitHub) the first seats won 6 of the 20 that were decided, and in the same 24 games without Concord 9 of 19. So the five maps were chance, and the seats decide nothing. The same ladders say again what the first ones said about length: 47.5 minutes on average with Concord and 48.7 without, four of the twenty won by Concord, and of 978 countdowns soldiers ended 850.

## Open questions for playtesters

- Is the Stormriders' 5 percent speed still worth picking them for, and does Solari with mass lancers feel unfair?
- ~~Are lancers too strong late for anyone who cannot afford spears in time? The matrix says spears answer them; games may say otherwise.~~ A game said otherwise: [The lancer, after test play](#the-lancer-after-test-play).
- With the lancer brought down, the sword line with every upgrade wins five fights of six at equal cost in the Crown Age and loses only to archers. Is the Champion the unit to ask about next, or does its pace keep it honest?
- Does kiting with archers feel rewarding without feeling mandatory?
- Is the Great Hall's defensive fire right against early pressure in team games, where two players can rush one?
- 4v4 games between Hard bots all end now, but they take 50 to 55 minutes where pass one took 44, and the longest in 24 games ran 77. Late in such a game bots sit on tens of thousands of food and wood with armies of 20 to 70, because their production buildings are capped (`prod`). To try: bots that add production and switch to spearmen and scouts when they are rich and out of gold. Bots now contest a Concord countdown, and with it on the same games took as long (49.9 minutes against 48.2), so Concord by default would not shorten a team game of bots: should it be on by default for people?
- Is a ram that costs no gold too easy to mass against a player who has no army at home?
- Are stone walls too strong before the Citadel Age, and is a palisade worth its wood? Is 8 stone a segment the right price?
- Does selling food at the Market in the first minutes make one opening better than all others?
- Do allied bots help or hurt each other? In 4v4 the side that plays as a team won 4 of 5; in 2v2 it made no difference (12 of 24). Watch whether being the one enemy all four bots pick is any fun.
- Bots from Medium up resign a game they have clearly lost. Does that feel right, or do players want to take the last hall?
- Easy lost 38 of 40 games to Medium here (85 percent of 60 in pass one). Is the step from Easy to Medium too big for someone who has just learned to beat Easy, and is Hard hard enough for good players?
- The faction table above was measured with pass-one bots. Bots that spend their gold may favour the Solari gold bonus: repeat the faction ladder.
- Bots still hold about 550 gold at minute 15 that they cannot use yet, still lose villagers to raids without reacting, and Brutal has nothing to buy once it reaches the population cap.

## How to continue

1. Reproduce the complaint in the arena or the ladder first, and write down the command line.
2. Change one thing in `defs.ts` (or `LEVELS` and the bot code for bot problems).
3. Re-run the same command line and the neighbouring cells of the matrix: fixing one match-up usually moves two others.
4. Run `npx vitest run tests/balance.test.ts`. If a relation you meant to change is pinned there, change the test in the same commit and say why.
5. Add a line to this document: what was wrong, the evidence, the change, the result.

## Keepfall: first pass

**Method.** Bot games only, with `mode=keepfall` on `scripts/bench.ts` and `scripts/ladder.ts` (the ladder then reports, per game, the minute the first keep fell and the first player was out, keeps razed and raised by side, and the most soldiers a side had at once). The bots are those of `src/sim/ai_keepfall.ts`; no `KEEPFALL_*` number and nothing of the keep was changed in this pass. Short runs only (four to twelve games); a ladder in which both sides have the same level and the same factions plays each map twice with the seats swapped, and those two games are the same game mirrored, so a six-game 4v4 ladder of Hard bots is three distinct games.

**Findings.**

- **Levels.** Hard beat Medium and Medium beat Easy in three or four games of four in 1v1 and 2v2, and Hard beat Medium in a 4v4 bench game. Brutal is not clearly better than Hard (one to three and three to three in small samples): its archers' hit-and-run and its recall matter little when soldiers cost nothing.
- **Pacing in 4v4 between Hard bots.** Every game ended by conquest, in 22 to 35 minutes, longer than the 15 to 25 aimed at. Nobody was out before minute 13 and the first keep fell between minutes 13 and 19, well after rams arrive with the Citadel Age: a keep defended by its whole team, whose soldiers are mustered at its door, holds against anything but a clearly stronger force. In 1v1 and 2v2 games last 12 to 25 minutes.
- **The snowball.** In all but one game one side razed every keep and the other none. Once a team wins the field, its kills bring the ages sooner, it takes the waystones (each one a faster muster), and the first keep it razes puts a player out for good while the razer gains a second keep and the room for as many soldiers again. Making the bots defend better (waiting under the keep instead of going out one by one into a stronger force, keeping to their own side while weaker, coming home for rams) turned many games around in the field but not after the first keep fell. This looks like a matter of the rules rather than of the bots. Worth trying, one at a time: a second keep for every player at the start, so that losing one is a setback and not the end; spoils that pay less than a keep; or fewer waystones' worth of pace (`KEEPFALL_WAYSTONE_PCT`).
- **Factions.** A twelve-game 2v2 ladder of Hard bots with different factions on the two sides (`fa=cycle fb=cycle`) had Valemark win 9 of 12 and Stormriders 8 of 12, Thornwood 4 and Solari 3: too few games to judge, but the order is the one to watch in the full ladder (infantry and cavalry bonuses may count for more when soldiers cost nothing but time).

**Next.** Run the full ladders on GitHub (`scripts/ladder-request.txt`): `teams=4v4 mode=keepfall games=12 minutes=50`, the same with `a=3 b=2` and with `a=2 b=1`, `teams=1v1 mode=keepfall a=3 b=2 games=12`, and `teams=2v2 mode=keepfall fa=cycle fb=cycle games=24`.

## Keepfall: second pass

**Method.** Bot games again, now in numbers that can carry a decision: every figure below is from 4v4 games between Hard bots in which the two sides have different factions (`scripts/ladder.ts teams=4v4 mode=keepfall a=3 b=3 fa=cycle fb=cycle minutes=50`), so no game is the mirror of another. A Keepfall game takes five to twelve seconds to play, so these ladders run on a developer's machine. Read from each game: its length, the share of games inside the 15 to 25 minutes aimed at, the minute the first keep fell, the time from then to the end, whether both sides razed a keep, and how often the side whose first player reached an age before the other side's won.

**Where the first rules stood (72 games).** 27.0 minutes on average (median 25.3, longest 49.1), 46 percent of games inside the window. The first keep fell at minute 16.5 and the game went on for 10.4 more. Both sides razed a keep in 12 percent of games. The side first to the Banner Age won 70 percent, first to the Citadel Age 74 percent (by then 1.9 minutes ahead on average), first to the Crown Age 86 percent. In one traced game a single player reached the Crown Age at minute 10.6 while everyone else waited for the clock at minute 15, with four to six waystones in hand.

**One number at a time (24 games each, the same seeds; the first rules on those seeds: 26.7 minutes, 46 percent, 75 percent for the side first to the Citadel Age).**

| Change | Minutes | In the window | First keep falls | From then to the end | Both sides razed a keep | First to the Citadel Age won |
|---|---|---|---|---|---|---|
| Keep with 3,500 hit points | 26.1 | 70% | 15.9 | 10.1 | 13% | 74% |
| The clock at 4, 8 and 12 minutes | 27.7 | 39% | 16.2 | 11.5 | 13% | 71% |
| Spoils of 300 stone, half a keep | 27.3 | 38% | 16.8 | 10.5 | 21% | 71% |
| A waystone worth 5 percent | 28.7 | 33% | 17.5 | 11.3 | 21% | 79% |
| A pace of 18 | 26.7 | 50% | 15.5 | 11.2 | 8% | 75% |
| A keep that houses 30 | 29.6 | 12% | 17.1 | 12.5 | 21% | 62% |
| Ages at 20, 60 and 130 kills | 23.9 | 71% | 14.7 | 9.1 | 0% | 95% |
| Ages for the whole team, kills pooled | 26.6 | 45% | 16.5 | 10.1 | 9% | 71% |
| The same at 20, 55 and 110 kills a head | 21.6 | 88% | 13.1 | 8.4 | 0% | 96% |
| Everyone follows the first player 120 s later | 27.9 | 42% | 16.3 | 11.6 | 21% | 58% |
| ... 90 s later | 26.5 | 50% | 15.6 | 10.9 | 25% | 54% |
| ... 60 s later | 27.1 | 41% | 15.1 | 12.0 | 14% | 68% |
| 90 s later, and ages at 20, 60 and 130 kills | 23.8 | 71% | 13.1 | 10.6 | 17% | 81% |
| 60 s later, and ages at 20, 60 and 130 kills | 24.5 | 67% | 13.9 | 10.6 | 21% | 48% |

Samples of 24 are coarse (a share near one half is good to about ten points either way), but the table reads the same way on every line. The numbers of the keep, the waystones, the spoils and the pace move a match by a minute or not at all. Fewer kills for an age shorten it by three minutes and hand it to whoever is first (95 percent). What bounds that is letting everyone follow the first player after a fixed time. The two together were played again on 48 more games each: with 90 seconds, 24.3 minutes, 72 percent in the window, and the side first to the Citadel Age won 63 percent (43 of 68); with 60 seconds, 24.5 minutes, 72 percent, and 51 percent (36 of 70).

**The change.** `KEEPFALL_FOLLOW = 90`: ninety seconds after the first player of the match reaches an age, everyone has it; and `KEEPFALL_AGE_KILLS` from 25, 80 and 180 to 20, 60 and 130. Ninety and not sixty because being first should stay worth something: at sixty the side that was first won no more often than the other. The top bar and an alert tell every player when an age comes to them.

**Three faults of the bots that these ladders found, all fixed in the same change.**

- **A standstill.** Two full armies with no rams could wait at home for ever: a keep at the population cap holds a finished ram until somebody falls, and bots that have nothing to fight for lose nobody. It was rare while one player ran ahead in age, and it showed in several of the variants above as games without a winner (and in `tests/keepfall_bots.test.ts`, where a small match stopped ending). A bot now disbands its cheapest soldiers to let a waiting ram out.
- **The tail.** After the first keep fell a match went on for ten minutes while the loser's keeps were razed one by one. From Medium up a bot now resigns when the enemy team has had three times its own team's keeps for a minute and a half, unless a person on its team plays on.
- **Easy beat Medium in every 4v4 game** (12 of 12, on the first rules and on the new ones alike). Easy walks at the nearest keep at minute four, and in a 4v4 two or three Easy armies arrive at the same keep, where four armies bring a keep down without rams in about a minute. Medium fought alone at its own door while its allies stood at home. From Medium up a bot now goes to an ally whose keep is under a real attack, which was Hard's habit only.

**Where the rules stand now.**

| Ladder | Games | Result | Minutes | In the window |
|---|---|---|---|---|
| 4v4, Hard against Hard | 72 | 36 to 36 | 21.8 (median 19.9, 14.0 to 45.2) | 75% |
| 4v4, Brutal against Hard | 12 | 8 to 4 | 21.6 | 67% |
| 4v4, Hard against Medium | 48 | 31 to 16, one without a winner in 50 minutes | 21.0 | 83% |
| 4v4, Medium against Easy | 12 | 10 to 2 | 23.6 | 67% |
| 2v2, Hard against Hard | 12 | 6 to 6 | 15.6 | 33% |
| 2v2, Hard against Medium | 12 | 10 to 2 | 12.9 | 0% |
| 2v2, Medium against Easy | 12 | 10 to 2 | 17.9 | 75% |
| 1v1, Hard against Hard | 12 | 6 to 6 | 14.0 | 42% |
| 1v1, Medium against Medium | 12 | 5 to 7 | 14.5 | 42% |
| 1v1, Medium against Easy | 12 | 8 to 4 | 13.8 | 25% |

Forty-eight of the 72 games between Hard bots were played again on GitHub (`teams=4v4 mode=keepfall a=3 b=3 games=48 seed=301 fa=cycle fb=cycle minutes=50`) and came out the same to the last figure: 26 to 22, 22.5 minutes on average, 14.0 to 45.2.

In the 72 games between Hard bots the first keep fell at minute 14.3 and the match ended 7.5 minutes later; the side first to the Banner Age won 61 percent, first to the Citadel Age 67 percent (1.1 minutes ahead on average), first to the Crown Age 80 percent. Every level beats the one below it at every size that was played. The one game without a winner was a real war: both sides razed keeps and lost players from minute 11 to minute 39.

**Still open.**

- **Losing the first keep is still losing the match.** Both sides razed a keep in 18 percent of the 72 games (12 percent before). A player with one keep is out when it falls and the razer gains a second; half the spoils changed nothing. A second keep for every player at the start is the change left to try, and it changes the opening.
- **1v1 and 2v2 are short**, 13 to 16 minutes, because the first keep to fall is the last one or nearly so. That may be right for a small match; people will say.
- **Factions** in Keepfall have not been measured beyond the twelve games of the first pass. *Since measured* ([The Stormriders](#the-stormriders)): in 360 duels between Hard bots, every pairing from both seats, Valemark wins 65 in a hundred, the Stormriders 50, the Solari League 45 and Thornwood 40. Nothing has been changed for it. *Since changed* ([Keepfall's factions and armies](#keepfalls-factions-and-armies)): no faction's bonuses count in Keepfall now.
- **People.** All of this is bots against bots. A person can disband soldiers with the Delete key, but nothing tells them that a ram is waiting for room except the keep's own panel.

## The great beast: first numbers

*This is where the beast started, kept as it was written. Its table still holds: it is the first beast of a 4v4, which has not changed. The reward, the beast of a smaller match and the beast that returns have changed since, bots go for it now, and the list at the end of this section is answered in [the next one](#the-great-beast-bots-ladders-and-the-first-balance-pass).*

**Method.** Controlled fights only. `scripts/arena.ts beast <army>` puts an army just outside the ring of a real lair on a real map, orders it at the beast, which is awake, and reports whether the beast fell, how long it took and what it cost. No bot goes for the beast yet, so there is no ladder, and nobody has fought it by hand in a real match: these numbers are where the beast starts, not where it should end. They are the `BEAST_*` and `MEND_*` constants in `src/sim/wilds.ts`, `BEAST_GROWTH` and `LAIR_R` in `src/sim/constants.ts`, and the `cairnback` entry of `UNITS`.

**What the numbers were set for.** The beast wakes at minute twelve, when a good start is about to reach the Citadel Age. At that point one player's army should not be able to take it, the armies of two or three players together should, at a real price, and a raiding party should be wiped out. The reward should be worth more to the team than the fight cost, without deciding the match.

| Army | Result |
|---|---|
| 20 militia, Banner Age | all lost; the beast keeps 54% of its health |
| 30 militia, Banner Age | slain after 179 s; 27 lost |
| 40 militia, Banner Age | slain after 110 s; 17 lost |
| 30 spearmen, Banner Age | all lost; 73% |
| 30 archers, Banner Age | all lost; 84% |
| 20 outriders, Banner Age | all lost; 71% |
| 20 militia and 20 archers, Banner Age | all lost; 20% |
| 30 militia and 30 archers, Banner Age | slain after 94 s; 14 militia lost |
| 12 lancers, Citadel Age | all lost; 6% |
| 20 lancers, Citadel Age | slain after 67 s; 3 lost |
| 6 catapults, Citadel Age | all lost; 99% |
| 20 militia, Citadel Age, every upgrade | slain after 78 s; 11 lost |
| 15 militia and 15 archers, Citadel Age, every upgrade | slain after 64 s; 9 lost |
| 20 militia, Crown Age, every upgrade | slain after 42 s; 2 lost |
| 25 militia and 25 archers, Crown Age, every upgrade | slain after 27 s; 1 lost |
| 20 lancers, Crown Age, every upgrade | slain after 36 s; none lost |

The lines are of the form `npx tsx scripts/arena.ts beast militia:30 age=1` and `... beast militia:15,archer:15 age=2 techs=all`; `age` counts from 0, so 1 is the Banner Age. The armies are plain ones without a faction's bonus.

**The two tricks the ring is there to stop.** Twenty archers that step out of the ring whenever the beast comes near and back in to shoot (`micro=edge`) had done it no lasting harm after five minutes and had lost half their number: every step out gives the beast time to mend more than a volley took. Nineteen archers with an outrider that rides round inside the ring to draw the beast off (`micro=bait`) were all dead in 70 seconds: the beast is faster than the rider and strikes on the run. `tests/wilds.test.ts` pins both.

**What a kill is worth.** `BEAST_BOUNTY` food and as much gold for each player of the team. To the team of a 4v4 that is 2,400 in all, where the thirty militia that can take the beast in the Banner Age cost 2,100 and twenty-seven of them fall, and the sixty-strong mixed army loses 980 worth. To a team of two it is 1,200, which is about what the fight costs. The boon gives a unit back `MEND_SHARE` of its health a second once nothing has hit it for `MEND_AFTER` seconds, so an army is whole again about a minute after a battle, for as long as the beast stays away (`BEAST_RETURN`).

**Known to be wrong, and next.**

- **Late in a match the beast is cheap.** From the Citadel Age with every upgrade one player's army takes it, and in the Crown Age it falls in half a minute for a soldier or two. It grows only with the times it has been slain (`BEAST_GROWTH`), so a first kill in the Crown Age meets the beast of minute twelve. Its strength should follow the match: the highest age anybody has reached, or the minutes played.
- **The reward does not know the size of the team.** Every player is paid the same, so the team of a 4v4 gets four times what the winner of a 1v1 gets for the same beast, and the two teams of a 4v4 have twice the soldiers of a 2v2 to bring.
- **No bot goes for it,** so nothing is known about when it falls in a real match, how often, to whom, or what the boon does to the rest of the match. That takes bots that go for it and a ladder on GitHub (`scripts/ladder-request.txt`).
- **A ranged army pays in its front line.** Archers alone cannot take the beast before the upgrades, on purpose: they have to stand inside the ring, where it reaches them at once. A mixed army loses its militia and keeps its archers. Whether that is the right price is a question for people.
- **For people to say:** whether minute twelve is the right hour; whether a fight announced to everyone draws the other team to the ring or to the town that the army left; and whether an army that mends between battles is felt at all.

## The great beast: bots, ladders and the first balance pass

**Method.** From Medium up the bots of a team go for the beast together now (`src/sim/ai_beast.ts`; what each level accepts is under [Bots](GAME_DESIGN.md#bots) in the design document), so there are matches to read where "first numbers" had only controlled fights. Two tools grew for it:

- `scripts/ladder.ts` reports the beast. Every game lists its fights at the lair: who began each and when, how it ended (`slain`, `left` when it was let go and the beast mended, `open` when the match ended first), how long it took, the soldiers each side had when it began, how many of each the beast killed, and who was paid when that was not the side that began. The summary then says, for the first fall, the second and so on, at what minute it came, how long the fight took, how many soldiers the side that was paid had, and how many of them the beast killed. Each of those is three figures: the lowest, the middle one and the highest. The soldiers are all that a side has in the field at that moment, wherever they stand: the ladder does not know who was in the party.
- `scripts/arena.ts beast` takes `size=` (the largest team of the match, 1 to 4) and `falls=` (how often the beast has been slain before), so a fight with any beast of any match can be played alone.

Five rounds of ladders were played on GitHub from `scripts/ladder-request.txt`, 652 bot matches in all, every one between Hard bots unless a line says otherwise. Two sides of the same level always have different factions (`fa=cycle fb=cycle`), so no game is the mirror of another. A match without a winner after an hour is stopped and counted as such, and the lengths below are the mean of the games that were decided. No game of any round had an error inside the simulation.

| Round | What it asked | Ladders |
|---|---|---|
| 1 | What do bots and the first numbers make of the beast? | `teams=4v4 a=3 b=3 games=24 seed=1200 fa=cycle fb=cycle`, the same with `wilds=0`, `teams=2v2 … games=16 seed=1300 …`, `teams=1v1 … games=16 seed=1400 …`, `teams=4v4 a=3 b=2 games=12 seed=1500`, `teams=4v4 a=4 b=3 games=12 seed=1600` |
| 2 | The new numbers on the same games | the same lines without the `wilds=0` one, and `teams=3v3 a=3 b=3 games=12 seed=1700 fa=cycle fb=cycle` |
| 3 | Do matches take longer with the beast? | `teams=2v2 … games=32 seed=1350 …` and `teams=4v4 … games=24 seed=1250 …`, each with the beast and with `wilds=0` |
| 4 | What does the reward do to a match? | the two lines of round 3 with `beastpay=0`; `teams=1v1 … games=32 seed=1450 …` and `teams=3v3 … games=24 seed=1750 …`, each as it is and with `beastpay=0` |
| 5 | Which half of the reward does it? | the 2v2, 1v1 and 3v3 lines of round 4 with `beastpay=boon` and with `beastpay=res` |

**What the first round found.** The beast then had 4,000 health in every match, 6,000 and 8,000 on its first and second return, and paid 300 food and 300 gold a player every time.

- **Bots take it, as a team, in every team game.** It fell in all 24 games of the 4v4 ladder, 59 times in all, the first time at minute 18.5 on average and never before minute 15. Of 64 fights that bots began they let 3 go.
- **The first beast of a 4v4 was the fight it was meant to be.** In the middle game it took 52 seconds and killed 4 soldiers of a side that had 59 in the field, about fifteen a player. The dearest kill cost 23 soldiers of 55, in 139 seconds, by a side that went in just after the other had given up.
- **The beast that returned was nothing.** The second fall took 22 seconds in the middle game and 12 in the fastest, and in the middle game nobody died. The third took 38 seconds. By then a side had 322 soldiers in the field where it had had 59, more than five times as many, and the beast one and a half times the health.
- **Small teams paid more for the same beast, and later.** Whatever the size of the teams, the side that took the first beast had about sixty soldiers in the field (59 in a 4v4, 57 in a 2v2, 59 in a duel), because the beast was the same. Four players have sixty soldiers between them at minute 18.1, two at minute 20.4, and one alone at minute 24.5 or not at all: in 4 of the 16 duels the beast never fell.
- **It did not make matches longer or one-sided.** The same 24 games of 4v4 with the beast and without it: 10 to 8 with 6 without a winner, and 10 to 10 with 4; 50.0 minutes and 50.4.
- **Between unequal sides the weaker one takes it first, and loses.** Hard beat Medium 12 to 0, and the Medium side took the first beast in 8 of those 12 games. Brutal beat Hard 11 to 0 with one game without a winner, and the Hard side took it first in 8 of the 11.

**The changes** (`beastHealth()` in `src/sim/state.ts`, `beastBounty()` in `src/sim/wilds.ts`, the constants in `src/sim/constants.ts` and `wilds.ts`).

| | First numbers | Now |
|---|---|---|
| Health the first time | 4,000 in every match | 4,000 in a 4v4, and three sixteenths of that less for every player fewer in the largest team (`BEAST_SEAT`): 3,250 in a 3v3, 2,500 in a 2v2, 1,750 in a duel |
| Health on its returns | half of the first health more every time (`BEAST_GROWTH` 0.5): 6,000, 8,000, 10,000 | one and a half times the first health more every time (1.5): 10,000, 16,000, 22,000 in a 4v4; 4,375 and 7,000 in a duel |
| Reward a player | 300 food and 300 gold, every time | half of the first reward more every time (`BOUNTY_GROWTH` 0.5): 300, 450, 600, 750 of each |

Why these. The largest team of the match is counted when the match begins and never again, so the beast does not shrink when a player is beaten, and a team that is a player short faces the beast of the full match. The health does not fall as fast as the teams do (a duel's beast has 44 percent of a 4v4's, not a quarter) because armies do not either: when the first beast falls, a side of four has about sixty soldiers in the field and a player alone has thirty-five; and because a beast that a raiding party could kill would be no decision at all. The growth is by falls and not by the clock, so that what the next beast has is known the moment the last one falls, and both are on every player's top bar. The reward grows more slowly than the beast because the boon comes with it every time.

**What the second round found.** Each fall, by its number: the health of the beast, how often it happened, the minute it fell in the middle game, how long the fight took (the middle game; the shortest and the longest in brackets), the soldiers the side that was paid had in the field, and how many of them the beast killed (the middle game; the most in brackets).

| Match | Fall | First numbers | New numbers, the same seeds |
|---|---|---|---|
| 4v4, 24 games | first | 4,000; 24 times; minute 18.1; 52 s (21 to 147); 59 soldiers, 4 killed (23) | the same beast and the same fights |
| | second | 6,000; 24 times; minute 36.8; 22 s (12 to 155); 322 soldiers, none killed (2) | 10,000; 23 times; minute 37.0; 32 s (20 to 93); 328 soldiers, none killed (6) |
| | third | 8,000; 11 times; minute 48.7; 38 s (26 to 78); 293 soldiers, 1 killed (8) | 16,000; 14 times; minute 49.9; 66 s (38 to 114); 369 soldiers, 3 killed (9) |
| 3v3, 12 games | first | not played | 3,250; 12 times; minute 18.6; 59 s (22 to 254); 52 soldiers, 6 killed (18) |
| | second | | 8,125; 10 times; minute 34.1; 32 s (23 to 64); 274 soldiers, 1 killed (4) |
| | third | | 13,000; 4 times; minute 46.9; 73 s (55 to 112); 275 soldiers, 4 killed (7) |
| 2v2, 16 games | first | 4,000; 16 times; minute 20.4; 51 s (37 to 73); 57 soldiers, 6 killed (9) | 2,500; 16 times; minute 20.0; 44 s (24 to 56); 43 soldiers, 4 killed (7) |
| | second | 6,000; 12 times; minute 33.9; 40 s (26 to 101); 186 soldiers, 2 killed (7) | 6,250; 15 times; minute 32.4; 35 s (20 to 51); 162 soldiers, 2 killed (5) |
| | third | 8,000; twice | 10,000; 5 times; minute 45.3; 54 s (34 to 217); 183 soldiers, 3 killed (10) |
| 1v1, 16 games | first | 4,000; 12 times; minute 24.5; 41 s (30 to 57); 59 soldiers, 3 killed (6) | 1,750; 16 times; minute 21.0; 32 s (15 to 41); 35 soldiers, 3 killed (6) |
| | second | 6,000; 3 times | 4,375; once |

| Ladder | First numbers | New numbers, the same seeds |
|---|---|---|
| 4v4, Hard against Hard, 24 games | 10 to 8, 6 without a winner; 50.0 minutes | 10 to 7, 7 without a winner; 50.7 minutes |
| 3v3, 12 games | not played | 7 to 5; 48.2 minutes |
| 2v2, 16 games | 10 to 5, 1 without a winner; 43.8 minutes | 7 to 5, 4 without a winner; 44.6 minutes |
| 1v1, 16 games | 7 to 9; 39.5 minutes | 10 to 6; 37.7 minutes |
| 4v4, Hard against Medium, 12 games | 12 to 0; 42.8 minutes | 12 to 0; 43.2 minutes |
| 4v4, Brutal against Hard, 12 games | 11 to 0, 1 without a winner; 46.0 minutes | 11 to 0, 1 without a winner; 46.4 minutes |

- **The first beast of a 4v4 is untouched,** and so is the game up to it: the first falls of the 24 games are the same fights as before.
- **A beast that returns now takes the armies of its hour about as long as the first one takes the armies of minute eighteen:** 32 seconds the second time and 66 the third in a 4v4, where it was 22 and 38. It still kills next to nobody (see "Still open").
- **Every duel sees the beast fall now,** three and a half minutes sooner than before, to a player with 35 soldiers where it took 59. In a 2v2 the side that took it had 43 where it had 57, and lost fewer, but the minute hardly moved (20.0 from 20.4): what holds two Hard bots back there is not the beast's health but their own rule that the party left after the kill must still be a match for the enemy's whole army.
- **The first fall still comes later the smaller the teams:** minute 18.1, 18.6, 20.0 and 21.0 in the middle game, from four players a side to one.
- **The levels stand as they stood:** the same results in the same games, and the weaker side again took the first beast in 8 games of 12 and 8 of 11 and lost them all.
- **Whoever begins the fight is nearly always the one paid.** Of the 61 kills of the 4v4 ladder one went to the side that had not begun the fight, and in the middle game the side that was paid had 1.23 times the other's soldiers in the field. Bots weigh the enemy's army before they go, and the other team's bots seldom come.

**Do matches take longer with the beast? (Round 3.)** The second round had more games without a winner than the first: 12 of 80 on the same seeds where it had been 8, and 4 of the 16 games of 2v2 where it had been 1. Sixteen games cannot tell a lean from chance, so the question was put directly, on seeds that no earlier ladder had used.

| Ladder | With the beast | The same games without it (`wilds=0`) |
|---|---|---|
| 2v2, 32 games | 17 to 13, 2 without a winner; 43.2 minutes | 13 to 18, 1 without a winner; 45.1 minutes |
| 4v4, 24 games | 9 to 7, 8 without a winner; 48.6 minutes | 8 to 8, 8 without a winner; 48.2 minutes |

They do not. The four games of the second round were chance, and about a third of the even 4v4 games between Hard bots have no winner after an hour, where these ladders stop them, with the beast or without it. The falls on these seeds read as they did in the second round: in the 2v2 the first at minute 19.4 in 44 seconds (4 killed of 40), the second at 32.2 in 31 seconds, the third at 46.9 in 68; in the 4v4 the first at minute 18.0 in 54 seconds (5 killed of 63), the second at 38.9 in 36 seconds, the third at 51.7 in 82.

**What is the reward worth? (Round 4.)** In the 2v2 games of round 3 the side that slew the beast first went on to win 26 of the 30 that were decided. That can mean two things: the reward decides small matches, or the beast goes to the side that was winning anyway. `scripts/ladder.ts` takes `beastpay=0` to tell them apart: a kill pays nothing (the food and gold are taken back in the tick they are paid, and the boon is not given), while the bots go for the beast exactly as before. A line with it and the same line without it play the same game up to the first fall, so the same side slays the beast first in both, and whatever differs after that is the reward's doing.

| Ladder | The side that slew it first won, with the reward | ... with a kill that pays nothing |
|---|---|---|
| 1v1, 32 games | 24 of 32 | 19 of 32 |
| 2v2, 32 games | 26 of 30 | 22 of 31 |
| 3v3, 24 games | 14 of 21 | 8 of 17 |
| 4v4, 24 games | 11 of 16 | 7 of 14 |
| All 112 | 75 of 99, three in four | 56 of 94, three in five |

In all 112 games the first fall was the same fight both ways. Of the 86 that were decided both ways, the side that slew the beast first won 46 either way and lost 14 either way; 19 it won only when the kills paid, and 7 only when they did not. So some of "the first to slay it wins" is the beast going to the stronger side (three in five without any reward, and more than that in a 2v2), and the reward adds about fifteen points to that side's chances. It is worth setting out for and it does not settle a match, which is what it was meant to be. Matches were no shorter for it (36.9 minutes both ways in a duel; 43.2 against 46.0, 47.2 against 46.1 and 48.6 against 49.8 in the team games), and fewer were left without a winner: 13 of the 112 with the reward, 18 without.

**Which half of the reward? (Round 5.)** The same games once more with one half of the reward alone, in the three sizes where most games are decided (a third of the 4v4 games have no winner, so that size was left out). The figures are again the games that the side that slew the beast first went on to win.

| Ladder | The full reward | Food and gold alone (`beastpay=res`) | The boon alone (`beastpay=boon`) | Nothing (`beastpay=0`) |
|---|---|---|---|---|
| 1v1, 32 games | 24 of 32 | 28 of 32 | 25 of 32 | 19 of 32 |
| 2v2, 32 games | 26 of 30 | 24 of 30 | 25 of 30 | 22 of 31 |
| 3v3, 24 games | 14 of 21 | 11 of 21 | 9 of 18 | 8 of 17 |
| The three | 64 of 83, 77% | 63 of 83, 76% | 59 of 80, 74% | 49 of 80, 61% |

Either half alone does nearly what both do together. With eighty games a column a difference under ten points is noise, so this says two things and no more: the food and gold count and so does the boon, and the two do not add up. Part of how it works shows in the later falls: with any of the reward the side that slew the first beast also took the second two times in three (129 of 191), and with none of it little more than every other time (42 of 77). Half the reward would not weigh half as much, and a turn of these numbers has to be measured and cannot be reckoned. It also says something for the guarded camps that come next: 300 food and 300 gold a player, growing, is enough to tilt a match, so a prize that is meant to be modest has to be well under it.

**The new beasts in the arena.** The armies are plain ones without a faction's bonus, sent in together from the edge of the ring. The lines are of the form `npx tsx scripts/arena.ts beast militia:10,archer:10 age=2 techs=all size=1` and `... beast militia:50,archer:50 age=3 techs=all falls=2`; a lancer's key is `knight`.

| Beast | Army | Result |
|---|---|---|
| A duel's (1,750) | 12 militia, Banner Age | all lost; the beast keeps 62% of its health |
| | 20 militia, Banner Age | slain after 106 s; 16 lost |
| | 6 lancers, Citadel Age | all lost; 43% |
| | 10 lancers, Citadel Age | slain after 57 s; 4 lost |
| | 10 militia and 10 archers, Citadel Age, every upgrade | slain after 41 s; 6 militia lost |
| A 2v2's (2,500) | 20 militia, Banner Age | all lost; 27% |
| | 30 militia, Banner Age | slain after 79 s; 11 lost |
| | 25 militia and 25 archers, Banner Age | slain after 69 s; 10 militia lost |
| | 14 lancers, Citadel Age | slain after 55 s; 3 lost |
| | 15 militia and 15 archers, Citadel Age, every upgrade | slain after 37 s; 5 militia lost |
| A 3v3's (3,250) | 30 militia, Banner Age | slain after 112 s; 17 lost |
| | 30 militia and 30 archers, Banner Age | slain after 74 s; 10 militia lost |
| | 16 lancers, Citadel Age | slain after 63 s; 4 lost |
| | 15 militia and 15 archers, Citadel Age, every upgrade | slain after 49 s; 7 militia lost |
| The second of a 4v4 (10,000) | 40 militia and 40 archers, Citadel Age, every upgrade | slain after 58 s; 6 militia lost |
| | 25 militia and 25 archers, Crown Age, every upgrade | slain after 60 s; 5 militia lost |
| | 50 militia and 50 archers, Crown Age, every upgrade | slain after 37 s; nobody lost |
| | 100 militia and 100 archers, Crown Age, every upgrade | slain after 26 s; nobody lost |
| | 40 lancers, Crown Age, every upgrade | slain after 53 s; nobody lost |
| The third (16,000) | 25 militia and 25 archers, Crown Age, every upgrade | slain after 98 s; 10 militia lost |
| | 50 militia and 50 archers, Crown Age, every upgrade | slain after 57 s; 1 lost |
| | 100 militia and 100 archers, Crown Age, every upgrade | slain after 36 s; nobody lost |
| | 40 lancers, Crown Age, every upgrade | slain after 84 s; 2 lost |
| The fourth (22,000) | 50 militia and 50 archers, Crown Age, every upgrade | slain after 76 s; 2 lost |
| | 100 militia and 100 archers, Crown Age, every upgrade | slain after 46 s; nobody lost |

A party that can only just take a small beast pays most of itself for it, as it should, and a party twice that size pays a third or less. A beast that has returned takes time and little else from an army of the Crown Age: its blow falls on one soldier at a time, and the soldiers it reaches are whole ones.

**The bots' estimate.** A bot calls a hunt on what it expects the fight to take and to cost (`huntOdds()`), and that estimate has to stay near the truth or the levels mean nothing. `tests/beast_bots.test.ts` holds it against twenty arena fights, eight of them with a smaller beast or one that has returned. On thirty fights like those of the table above it called the outcome right every time, the length within fifteen seconds, and the price within seventeen points of the army's worth: a few points high for a large army that loses nearly nobody, and up to that much low for a party that only just wins (twenty militia of the Banner Age at a duel's beast: 70 percent expected, 80 lost).

**Still open.**

- **A beast that has returned is a clock, not a danger.** In the 4v4 ladders the second beast killed nobody or one soldier in the middle game, of sides with more than three hundred in the field, and the third killed three to six. What a late kill costs is the half minute to two minutes that the army stands in the ring while both teams know where it is, and bots do not make the other team pay for that: they neither come in force nor strike the town the army left. Whether it is price enough between people is for people to say. If it is not, the two changes to try are a blow that sweeps everything in front of the beast, so that the harm grows with the party, and more growth (`BEAST_GROWTH`). The first is one more rule a player has to learn, where everything now is on the top bar.
- **The fastest second kill is still short:** 20 seconds in a 4v4, by a side with 367 soldiers in the field.
- **A beast that nobody has slain stays the first one.** It grows with its falls, not with the clock. Between Hard bots in team games the first fall never came later than minute 24, but Hard against Medium it came once at minute 34, in nine seconds, to a side with 369 soldiers; and two duels left it until minutes 36 and 40. A team that waits gets the first reward for nothing. Growth by the clock as well would close that, at the price of a beast whose strength has to be looked up instead of remembered.
- **How much the reward should weigh is a choice.** Fifteen points of winning chance to the side that takes the first beast is what these numbers give between equal bots. `BEAST_BOUNTY`, `BOUNTY_GROWTH`, `MEND_SHARE`, `MEND_AFTER` and `BEAST_RETURN` are what to turn, and since the halves of the reward do not add up, `beastpay=` and a ladder are the way to see what a turn did. Why either half alone does as much as both is not understood.
- **Small matches.** A duel's beast falls to ten lancers of the Citadel Age. Whether that is still a deliberate effort for one player, and whether the first fall should come as early in a duel as in a 4v4, is for duels between people.
- **The bots at the lair.** They do not time a hunt to an enemy attack somewhere else, they do not strike the town of a team whose army is at the lair, and from Hard up they are careful to a fault in small matches (the 2v2 above). So a fight that is announced to everyone has cost a team of bots nothing so far.
- **For people to say,** as before: whether minute twelve is the right hour; whether a fight announced to everyone draws the other team to the ring or to the town that the army left; and whether an army that mends between battles is felt at all.

## The guarded camps

**Method.** Controlled fights first: `scripts/arena.ts camp <army>` puts an army just outside the ring of a real camp on a real map, orders it at the guard that faces the camp's base, and reports whether the camp was cleared, how long it took and what it cost. Then matches between bots, which clear the camp beside their base from Medium up. Nobody has fought a camp by hand in a match between people. The numbers are the `CAMP_*` constants in `src/sim/wilds.ts`, `CAMP_R` in `src/sim/constants.ts` and the `cairnling` entry of `UNITS`.

**What the numbers were set for.** A camp is a small errand for one player, early: the warband a player has at minute eight or nine, eight of the first soldiers, should be able to clear it and pay for it with some of their number, so that going early is a real choice; a few soldiers more, or better ones, should lose next to nobody; and a handful should be cut down. The hoard should be worth having without being an income: 150 food and 150 gold is about four of those first soldiers, or what one or two villagers gather between two returns of the guards.

The first guards (130 health, attack 8) cost eight militia five or six of their number, and bots did not get to their camps before minute thirteen. With 110 health and attack 7:

| Army | Result |
|---|---|
| 6 militia, Hearth Age | all lost |
| 7 militia | cleared; 2 lost |
| 8 militia | cleared after 28 s; 3 lost (210 of the 300 the hoard pays) |
| 9 militia | cleared; 2 lost |
| 10 to 30 militia | cleared; nobody lost |
| 5 militia with the Banner Age's upgrades | cleared; 2 lost |
| 8 militia with the Banner Age's upgrades | cleared; nobody lost |
| 8 villagers | all lost |
| 12 villagers | cleared; 3 lost |
| 10 spearmen, Banner Age | all lost |
| 12 spearmen | cleared; 5 lost |
| 8 archers, Banner Age | all lost |
| 10 archers | cleared; 4 lost |
| 12 archers | cleared; 2 lost |
| 16 skirmishers | all lost |
| 6 outriders | all lost |
| 8 outriders | cleared; 2 lost |
| 6 militia and 6 archers | cleared after 20 s; 2 militia lost |
| 4 militia and 4 archers | cleared; 4 lost |
| 1 lancer, Citadel Age | lost |
| 2 lancers | cleared after 42 s; nobody lost |
| 20 militia and 20 archers, Citadel Age, with upgrades | cleared after 6 s; nobody lost |

Spearmen and skirmishers are poor at it, as they should be: their bonuses are against horses and archers. From the Banner Age with its upgrades a camp falls to any real army for nothing.

**The cheap ways, and what closes them.** Three were tried, and each has a rule against it.

- *Wearing the camp down.* Walking in, striking and walking out again. The guards mend 20 health a second from the tick the ring is empty, and once they are whole what was done is forgotten. Eight or twelve archers that step in and out at the edge of the ring (`micro=edge`) do the camp no lasting harm in four minutes: it has 99 to 100 percent of its health at the end.
- *Shooting from safety.* The guards are fought from inside the ring only, and they are faster (2.4 tiles a second) than anything a player can have (an outrider with its faction's bonus rides 2.26), so archers alone are caught: eight are all lost.
- *A rider as bait.* An outrider ridden round and round inside the ring while the others fight (`micro=bait`). Alone it is dead after 17 seconds, a lancer after 38. With an army it is one more body and no more: in six pairs of fights, the same army with the outrider as bait and with the outrider fighting, the bait came out better twice and worse four times (ten archers lost nobody with it and three without; eight militia lost two with it and one without).

One more rule came out of the first bot matches. At first the damage a player had done stayed on the books as long as a guard lay dead, so a raider who killed two guards and left kept the claim for good, and the player whose camp it was could finish the work and see the hoard go to the raider. Now the books are wiped whenever the guards that are left are whole: whoever walks away has no claim.

**The bots' estimate.** A bot goes for its camp on what it expects the fight to cost (`campOdds()`), so the estimate has to be near the truth. Against 67 arena fights of ordinary armies it called the outcome right 66 times (the one miss: a single lancer with every upgrade of the Citadel Age, which it thought too few), and where both said the camp falls the price was out by 39 on average, mostly on the dear side: ten to twelve militia lose nobody and it expects two. `tests/camp_bots.test.ts` holds it against 27 fights like them, and fails if the arithmetic ever says that a camp falls which then stands.

Very small parties needed two corrections, both found in bot matches, where a bot late in a match sent the two or three soldiers it had at home. The arithmetic gave every guard a soldier of its own and left the others idle, so against two soldiers the third guard did nothing: a lancer and a militiaman were "enough". Now the guards share the soldiers with blades while there are any. And the fight of a handful hangs on who reaches the guards first, which no arithmetic knows: four archers and a lancer clear a camp when the lancer is in front and are all lost when the archers are. So a bot goes only if the camp would fall even with guards 35 percent tougher than they are (`SPARE`). Set against real fights of every party of one to five soldiers, 2,351 of them: the plain arithmetic would have sent 1,014 parties, 15 of them to their death; with the room to spare it sends 848, and all of them clear the camp. The price is 231 parties that stay at home though they would have won.

**The muster.** In the first ladder with camps one clearing cost a Medium bot 17 soldiers. Its party had walked to the camp strung out along the way, and the first to arrive fought three guards alone, then the next. Bots now gather outside the ring, on the side of their hall, and go in when the party stands together, as they do at the great beast's lair. In the same four games (Hard against Medium, 2v2) a clearing went from 1.6 soldiers on average and 17 at most to 0.8 and 3: what the arena says it should cost. One replayed fight shows the difference: eight militia that went in strung out lost three, killed no guard and gave up; the same eight, gathered first, cleared the camp in 28 seconds for three of their number, as in the table.

**Matches between bots.** One round on GitHub, 168 games with no error in any: Hard against Hard, every pairing of factions, the three maps in turn, the same seeds three ways. "Pay nothing" is `camppay=0`: the bots go for their camps as before and the hoard is taken back in the tick it is paid, so that line and the first play the same game up to the first clearing.

| 4v4, 24 games a column (`seed=2100`) | With camps | Camps that pay nothing | Without camps |
|---|---|---|---|
| Decided within the hour | 17 | 16 | 18 |
| Mean length of a decided game | 50.4 min | 48.9 min | 50.2 min |
| Crown Age reached, the two sides | 19.4 / 19.7 | 19.5 / 19.7 | 19.8 / 19.5 |
| First fall of the great beast | 19.0 | 19.8 | 18.9 |
| Camps cleared a game | 27.2 | 27.3 | |
| A side's first clearing | minute 10.0 (8.2 to 16.7) | 9.9 (8.2 to 14.6) | |
| Soldiers a clearing cost | 0.4 (4 at most; none in 486 of 653) | 0.4 (3 at most; none in 494 of 655) | |
| The side that cleared a camp first won | 13 of 17 | 10 of 16 | |
| The side that cleared more camps won | 17 of 17 | 16 of 16 | |

| 2v2, 32 games a column (`seed=2200`) | With camps | Camps that pay nothing | Without camps |
|---|---|---|---|
| Decided within the hour | 32 | 27 | 30 |
| Mean length of a decided game | 43.1 min | 44.3 min | 42.6 min |
| Crown Age reached, the two sides | 20.2 / 20.0 | 20.2 / 20.2 | 20.1 / 20.3 |
| First fall of the great beast | 18.5 | 19.2 | 18.8 |
| Camps cleared a game | 12.0 | 13.4 | |
| A side's first clearing | minute 11.7 (8.2 to 17.2) | 11.8 (8.2 to 17.7) | |
| Soldiers a clearing cost | 0.4 (3 at most; none in 290 of 385) | 0.4 (3 at most; none in 327 of 428) | |
| The side that cleared a camp first won | 14 of 32 | 8 of 27 | |
| The side that cleared more camps won | 28 of 28 | 26 of 27 | |

What they say:

- **The camps are used.** Every side cleared camps in every game: about three clearings a player in a match, the first at minute ten in a 4v4. Three clearings in four cost nobody, and the dearest cost four soldiers, which is what the arena says the first one costs a small warband.
- **They do not change the shape of a match.** Matches are as long with camps as without (50.4 against 50.2 minutes, 43.1 against 42.6), the ages come when they came, and the great beast falls when it fell. A player's three or four hoards come to about a thousand food and gold in a match in which a bot gathers some thirty thousand in its first half hour: under three percent.
- **Clearing more camps is a sign of winning, not the cause.** The side that cleared more won every decided game but one, and just as often when the camps paid nothing: the side that is ahead has soldiers at home when the guards come back.
- **What the hoard itself does is small, and these games cannot say how small.** The side that cleared first won 27 of 49 decided games with the hoard and 18 of 43 without it: thirteen points, in the same direction in both sizes, from columns of 16 to 32 games, where a difference under fifteen points is noise. It is no more than a tilt. A round of 96 one-against-one games would say more.
- **Nobody raids.** All 653 and 385 hoards went to the player the camp lies beside: bots clear only their own.

**Still open.**

- **Nobody has cleared a camp by hand in a match.** Whether eight soldiers at minute eight, three of them lost, is a choice people make; whether 150 food and 150 gold is worth the walk; and whether a prize this small is "a way to get rewards" in the sense the idea was meant. The hoard (`CAMP_PRIZE`) is the number to turn, with `camppay=0` and a ladder to see what a turn did.
- **After the first clearing a camp is an errand.** With the Banner Age's upgrades it costs nothing, and it comes back every eight minutes: three or four times a match a player sends ten soldiers on a one-minute walk for 300. The research behind the roadmap warns of exactly this, camps that become a chore once armies have outgrown them. What could be tried: guards that grow with every return as the beast does, a longer return (`CAMP_RETURN`), or a hoard that is larger the first time.
- **The raid.** Anybody may clear anybody's camp, and a hoard taken from the enemy is one the enemy does not have. Bots neither do it nor guard against it, so nothing here says what it is worth.
- **Bots wait a little longer than they need to.** The estimate is on the dear side for parties of ten to sixteen, and it leaves room to spare, so a Hard bot goes with nine or ten of its first soldiers where eight would have paid.

## Heroes

*This is the first pass, kept as it was written. Its controlled fights still hold for three of the classes; the Bulwark has been changed since, and what it does alone, behind soldiers and at a camp is in [Heroes: the balance pass](#heroes-the-balance-pass). Bots look after their hero now, so what this section says of how often a hero falls in their hands is answered in [the next section](#bots-that-look-after-their-hero), and the rest of the list at its end in the balance pass.*

**Method.** Controlled fights first. `scripts/arena.ts duel <class> <unit> level=N` sets one hero against a number of soldiers, `duel <unit> <unit> heroA=<class> levelA=N` puts a hero behind one side of an ordinary fight by the rules of a match with heroes, and `arena.ts camp` and `arena.ts beast` take a hero as one of the army (`oathblade:1 level=4`). Then matches between bots, which lead a hero as one more soldier: `scripts/bench.ts ... heroes=1` lists every level and every fall, and `scripts/ladder.ts heroes=1` plays many and says where the heroes got to. Nobody has led a hero by hand in a match between people. The numbers are the four classes in `UNITS`, `HEROES`, `HERO_XP` and the growth of a level in `src/sim/defs.ts`, and the `HERO_*` constants in `src/sim/heroes.ts`.

**What the numbers were set for.** A hero should be worth having and worth looking after, and it should not be what wins a match: by its own blows about a handful of soldiers of its age, at its first level against the first soldiers and at its last against the last, with the rest of its worth in what it does for the soldiers round it. A camp should be where it earns its first level, with help. And a fall should cost minutes: three at the first level and five and a third at the last.

**A hero alone.** The most soldiers of one kind that a hero beats by itself, and the health it has left then. The soldiers are of the age the level belongs to, with every upgrade of that age from the second row on.

| | Militia | Spearmen | Archers | Outriders, then lancers |
|---|---|---|---|---|
| **Level 1, Banner Age, no upgrades** | | | | |
| Oathblade | 4 (7%) | 6 (21%) | 4 (22%) | 4 (2%) |
| Bulwark | 5 (27%) | 11 (11%) | 10 (5%) | 7 (6%) |
| Farshot | 3 (31%) | 4 (22%) | 4 (14%) | 2 (45%) |
| Wayseer | 3 (18%) | 5 (5%) | 3 (32%) | 2 (35%) |
| **Level 4, Citadel Age, upgraded** | | | | |
| Oathblade | 3 (22%) | 7 (8%) | 5 (12%) | 1 (48%) |
| Bulwark | 4 (50%) | 20 (84%) | 10 (38%) | 2 (73%) |
| Farshot | 3 (5%) | 5 (1%) | 4 (16%) | 1 (58%) |
| Wayseer | 3 (11%) | 8 (1%) | 3 (43%) | 1 (1%) |
| **Level 8, Crown Age, upgraded** | | | | |
| Oathblade | 5 (4%) | 17 (2%) | 7 (19%) | 2 (12%) |
| Bulwark | 5 (27%) | 29 (100%) | 32 (45%) | 2 (74%) |
| Farshot | 4 (14%) | 7 (10%) | 5 (18%) | 2 (14%) |
| Wayseer | 3 (16%) | 12 (29%) | 5 (2%) | 1 (13%) |

Against the soldiers that are meant to fight, the militia line and the lancers, a hero is worth three to five of the first and one or two of the second at every level: the levels keep pace with the Forge, no more. Spearmen and archers hit lightly and often, which is what armour and mending answer, so the Bulwark stands against any number of them from the Citadel Age on (its blows are few: a fight with 32 archers takes minutes). That is the one result here that may be too much.

**A hero behind twenty soldiers.** Twenty soldiers with a hero behind them against more and more of the same soldiers: the most they beat. Without a hero twenty beat 18 to 20.

| 20 militia against militia | No hero | Oathblade | Bulwark | Farshot | Wayseer |
|---|---|---|---|---|---|
| Level 1, Banner Age | 19 | 25 | 24 | 23 | 23 |
| Level 2, Banner Age | 19 | 29 | 28 | 23 | 23 |
| Level 3, Citadel Age, upgraded | 18 | 22 | 23 | 22 | 23 |
| Level 4, Citadel Age, upgraded | 18 | 26 | 23 | 22 | 26 |
| Level 6, Crown Age, upgraded | 19 | 24 | 24 | 23 | 23 |
| Level 8, Crown Age, upgraded | 19 | 25 | 24 | 23 | 24 |

A hero adds four to six soldiers' worth to a group of twenty, and up to ten in the levels where a skill has just come and the soldiers have not caught up: Cleave and Shield Wall at level 2 against the first militia, Warcry and the Wide Bolt at level 4. With twenty archers the Farshot and the Wayseer add one to four and the Oathblade three to six, while the Bulwark adds six to twenty-three: it walks into the enemy's archers, who shoot at the nearest and do it no harm. With twenty lancers no hero adds more than two. An aura reaches six tiles, so what it is worth grows with the army that stands in it; twenty soldiers is a small one.

**At a camp.** A hero alone, by level, and a hero of the first level with some of the first militia (who clear a camp alone from eight, losing three):

| | Alone | Level 1 with militia |
|---|---|---|
| Oathblade | falls at levels 1 and 2; clears from level 3, with 12% of its health left (33% at level 4, 73% at level 8) | 3 are enough and all three fall; with 4, two fall; with 8, nobody |
| Bulwark | falls at level 1; clears from level 2 in two minutes; from level 4 without a scratch left on it | 2 are enough and both fall; with 6, three fall; with 8, two |
| Farshot | falls at levels 1 to 5; clears from level 6 with a fifth of its health | 4 are enough and all four fall; with 5 or 6, two fall; with 8, nobody |
| Wayseer | never: it falls at every level | 4 are enough and all four fall; with 8, two |

So a hero does not farm its camp alone at the start, which is the point of the guards being three and faster than it; with half a warband it does, and the three guards are a level and a fifth (`HERO_XP_GUARD`). An Oathblade or a Bulwark that has its levels can go alone later, which is an errand by then.

**At the great beast.** A hero changes little there: forty militia of the Citadel Age take the beast of a 4v4 in 40 seconds and lose three, and with any hero of level 4 they take it in 38 to 40 and lose two to four. No hero brings it down alone. The nearest is a Bulwark of the last level at a duel's beast, the smallest there is: it stands for six minutes and falls with 15% of the beast's health left. The others are dead within three quarters of a minute.

**The beast's experience.** At first the beast was worth 400, shared like everything else between the heroes near it of the team that struck the last blow. Two things were wrong with that. It did not go the way of the reward, which is paid to the team that did most of the damage, so a last blow could take the experience without the prize. And one hero alone at the lair had all 400: in a bot match a Farshot went from level 3 to level 5 in one tick. Now every hero at the lair of the team that is paid gains 100, and 150 and 200 from the beasts that return (`heroBeastXp()`): a team gains most by bringing all its heroes, and nobody gains anything by keeping the others away.

**The bots' estimates with a hero.** A bot's hero goes with its party to the camp and to the beast, so `campOdds()` and `huntOdds()` have to be near the truth with a hero among the soldiers. For the camp: every class at levels 1, 2, 3, 4, 6 and 8, alone and with one to eight militia, 192 fights. The estimate said that the camp falls 0 times when it stood, and that it stands 18 times when it fell: too careful, never too bold. `tests/camp_bots.test.ts` holds a part of that, 64 fights, and `tests/beast_bots.test.ts` holds `huntOdds()` against seven fights with a hero in the party. Neither estimate knows of an aura, which errs on the side of staying at home.

**One thing the first bot matches showed.** Bots left their Wayseer at home when they went for a camp or the beast, so it earned nothing there: the bots send no engine that throws stones into a press, and a Wayseer's bolt bursts as a stone does. A hero now goes whatever it fights with.

**Two matches between bots, read line by line** (`bench.ts`, Hard bots, heroes by seat):

- *A 2v2 of half an hour on the open map (seed 7).* The first camps at minutes 8.1 and 8.4 make the first level 2. The beast at minute 17.4 gives both heroes of the team that slew it a level. At the half hour the four heroes are at levels 4, 5, 5 and 5 and have fallen four, two, three and two times.
- *A 4v4 of forty minutes on the forest map (seed 11).* Level 2 comes between minutes 7.5 and 16, with each player's first camp or first fight. The first hero is at the last level at minute 28.3; at minute 40 four of the eight are there, two are at level 7, one at 6, and one, on the side that is losing, at 4. Heroes fell 21 times, two to four times each. A hero gains its last levels quickly once the armies are large, three levels in under a minute in one fight, because a battle of the Crown Age leaves a thousand points of experience on the field.

**Matches between bots.** One round on GitHub, 168 games with no error in any: Hard against Hard, the factions in rotation, the three maps in turn, the same seeds three ways, with the great beast and the camps in all of them. Both sides lead the same classes, another set every round, so these games do not set the classes against each other. "Learn nothing" is `heroxp=0`: the heroes are there and the bots lead them as before, but a level is taken back in the tick it is gained, so every hero stays at its first. The columns without heroes are the camps' round played again, and came out figure for figure as they did then.

| 4v4, 24 games a column (`seed=2100`) | With heroes | Heroes that learn nothing | Without heroes |
|---|---|---|---|
| Decided within the hour | 13 | 15 | 17 |
| Mean length of a decided game | 49.4 min | 49.3 min | 50.4 min |
| Banner Age reached | 6.8 | 6.8 | 7.1 |
| Crown Age reached, the two sides | 19.3 / 19.3 | 19.2 / 19.3 | 19.4 / 19.7 |
| First fall of the great beast | 19.9 | 18.2 | 19.0 |
| Camps cleared a game | 29.0 | 28.1 | 27.2 |
| A side's first clearing | minute 8.0 (7.3 to 9.0) | 8.0 (7.3 to 9.0) | 10.0 (8.2 to 16.7) |
| Soldiers a clearing cost | 0.6 (8 at most; none in 488 of 697) | 0.6 (4 at most; none in 469 of 675) | 0.4 (4 at most; none in 486 of 653) |
| A hero's level at minute 15 | 2.0 | 1 | |
| A hero's level at the end | 7.3 (the winners' 7.5, the losers' 6.6) | 1 | |
| The first hero at the last level | minute 30.2 (24.5 at the earliest), in every game | never | |
| Falls of heroes in a game | 35.0, which is 4.4 a hero (the winners' 12.6, the losers' 17.3) | 44.3, which is 5.5 a hero (16.8 and 22.3) | |
| The first fall of a hero | minute 12.6 | 12.6 | |
| Level at the end: Oathblade, Bulwark, Farshot, Wayseer | 7.0, 7.4, 7.6, 7.3 | | |
| The side ahead in levels at minute 15 won | 6 of 11 | | |
| The side that felled a hero first won | 5 of 13 | 7 of 15 | |
| The side that slew the beast first won | 8 of 13 | 12 of 15 | 14 of 17 |

| 2v2, 32 games a column (`seed=2200`) | With heroes | Heroes that learn nothing | Without heroes |
|---|---|---|---|
| Decided within the hour | 30 | 30 | 32 |
| Mean length of a decided game | 44.4 min | 43.6 min | 43.1 min |
| Banner Age reached | 6.9 | 6.9 | 7.1 |
| Crown Age reached, the two sides | 20.1 / 19.8 | 19.9 / 20.0 | 20.2 / 20.0 |
| First fall of the great beast | 18.6 | 18.7 | 18.5 |
| Camps cleared a game | 13.3 | 12.8 | 12.0 |
| A side's first clearing | minute 9.9 (7.3 to 16.2) | 9.9 (7.3 to 14.6) | 11.7 (8.2 to 17.2) |
| Soldiers a clearing cost | 0.6 (6 at most; none in 298 of 427) | 0.6 (6 at most; none in 289 of 411) | 0.4 (3 at most; none in 290 of 385) |
| A hero's level at minute 15 | 2.2 | 1 | |
| A hero's level at the end | 6.8 (the winners' 7.3, the losers' 6.2) | 1 | |
| The first hero at the last level | minute 32.8 (26.8 at the earliest), in 29 of 32 games | never | |
| Falls of heroes in a game | 13.9, which is 3.5 a hero (the winners' 5.5, the losers' 7.9) | 17.6, which is 4.4 a hero (7.0 and 9.6) | |
| The first fall of a hero | minute 14.1 | 13.9 | |
| Level at the end: Oathblade, Bulwark, Farshot, Wayseer | 6.6, 6.8, 7.3, 6.4 | | |
| The side ahead in levels at minute 15 won | 11 of 15 | | |
| The side that felled a hero first won | 15 of 30 | 15 of 30 | |
| The side that slew the beast first won | 22 of 30 | 16 of 30 | 27 of 32 |

What they say:

- **Heroes do not change the shape of a match.** A decided game is as long with heroes as without (49.4 against 50.4 minutes, 44.4 against 43.1), the Crown Age comes when it came, and the great beast falls when it fell. The Banner Age comes a quarter of a minute sooner with a hero, whether it learns or not. That is most likely the bots and not the rules: a bot counts its hero as one of its soldiers from the first minute, which moves what it trains and builds at the start.
- **Camps come two minutes sooner, and cost a little more.** With its hero in the party a bot's arithmetic is content with three or four soldiers where it wanted eight to ten, so a side's first clearing is at minute 8.0 where it was at 10.0 in a 4v4, and at 9.9 for 11.7 in a 2v2. A clearing costs 0.6 soldiers where it cost 0.4, and one cost eight. The first camp is the hero's first level, as it was meant to be: a hero is at level 2 at minute 15.
- **Every hero gets near the last level, and the levels after the second come in a rush.** Level 2 by minute 15, the first hero at level 8 at minute 30 in a 4v4, and 7.3 on average at the end of one. Levels 3 to 8 are earned in the quarter of an hour in which the armies grow to their full size and meet, and for the last third of a long match most heroes are level with each other again. A ladder that everybody finishes cannot run away with a match. But the part of it that sets one hero apart from another is short, and in it the levels come faster than a player can plan for: three in one fight, in the match read above.
- **In the hands of bots a hero falls often.** 4.4 times a hero in a 4v4 and 3.5 in a 2v2, and at three to five and a third minutes a fall that is a quarter to a third of the match away from the field. A bot does nothing to keep its hero alive: it stays to the end of every fight. So in these games the fall is a toll that everybody pays, not a punishment that somebody avoids, and they say nothing of how hard it is on a player who looks after a hero, or of what such a player gains over one who does not.
- **Levels keep a hero alive, and these matches show no more of them than that.** Heroes that learn nothing fall a quarter more often, 5.5 and 4.4 times each. Otherwise the two columns are the same match: as long, decided as often (15 and 30 against 13 and 30), with the ages, the beast and the camps at the same minutes.
- **The winners' heroes are higher and fall less, which says little.** 7.5 against 6.6 at the end of a 4v4 and 7.3 against 6.2 in a 2v2, and 12.6 falls a game against 17.3: the side that wins the fights has both. The side that was ahead in levels at minute 15 won 17 of the 26 decided games in which one was ahead. That is too few games to count on, and a side that is ahead at minute 15 is ahead in more than levels. A hero felled early, which a long wait might have turned into a lead, predicts nothing: the side that felled a hero first won 20 of 43 decided games with levels and 22 of 45 without.
- **The classes end close together.** The Farshot, which stands behind, ends highest (7.6 and 7.3) and the Oathblade or the Wayseer lowest (7.0 in a 4v4; 6.4 in a 2v2): six tenths of a level apart in a 4v4 and nine tenths in a 2v2. This is how the classes fare in the hands of bots, not which of them wins, because both sides led the same ones.
- **Fewer 4v4s ended within the hour: 13 of 24 with heroes against 17 without.** With 24 games a column that is within chance, and the 2v2 shows nothing of it (30 of 32 against 32). If it is real, the likely reason is where a hero returns: at its own hall, so a defender's hero is back in the fight at once and an attacker's has the map to cross.

**Without heroes nothing has moved.** The five reference games that are replayed whenever the simulation changes (a 2v2 on the open map with the beast and the camps, with the beast alone and with neither, and two 4v4s on the forest map) end on the hashes they ended on before there were heroes. The ladder above says the same of 56 games more: its columns without heroes are the camps' round, figure for figure.

**Still open.**

- **Nobody has led a hero by hand in a match.** Everything above is bots, and bots lead a hero as one more soldier. Whether a hero is worth the attention it asks for in a 4v4, whether skills that need no button are what "learns new skills" was meant to be, whether three to five minutes away is the right punishment: only matches between people say. The names, the numbers and the rules are listed for the owner in [ROADMAP.md](ROADMAP.md#decisions-waiting-for-the-owner).
- **Bots that look after their hero.** Walking it out of a fight when it is hurt, keeping the Wayseer behind the line, sending a hero that can clear a camp alone, going after an enemy's hero when it is within reach. Until they do, the falls above are a measure of the bots, and a person who simply retreats in time has a hero when the bots have none.
- **How fast the last levels come.** The dials are the ladder itself (`HERO_XP`), what a soldier is worth (`HERO_XP_PER`) and the sharing between the heroes in reach. A battle of the Crown Age is worth more than the whole ladder, so anything that slows the end has to count such a battle for less, not the camps and skirmishes that come before it.
- **The Bulwark against arrows.** From the Citadel Age on archers and spearmen do it no harm at all (the table of a hero alone). The dial is the pierce armour of Bastion, or a least damage for a hero's armour as there is for the Shield Wall.
- **The classes against each other.** `ladder.ts` gives both sides the same classes. A ladder with a list for each side would say whether four Bulwarks beat four Wayseers, and which pair is best beside which army.
- **What a lead in levels is worth.** The way to measure it is a ladder in which one side's heroes learn and the other's do not; `heroxp=0` switches both off.
- **Whether heroes make a 4v4 harder to finish**, the 13 of 24 above: the next round, with more games.
- **The factions in the 2v2 with heroes** came out further from one half than they do without: 19 of 31, 17 of 30, 13 of 30 and 11 of 29 against 16, 17, 15 and 16 of 32, and nearly the same with heroes that learn nothing. Thirty games a faction cannot tell that from chance, and both sides led the same classes; it is noted here so that the next round looks.

## Bots that look after their hero

*Kept as it was written. What it left open about the levels, the sides of a ladder and the factions is answered in [the next section](#heroes-the-balance-pass), and what it left open about an enemy's hero and about a hero at home in [the one after](#bots-that-go-for-a-hero).*

**Why.** In the first round a bot led its hero as one more soldier, and a hero fell 4.4 times in a 4v4 and 3.5 times in a 2v2: a toll that everybody paid, in matches that could say nothing of what a hero that lives is worth. From Medium up a bot looks after its hero now (`src/sim/ai_heroes.ts`). What it does is under [Bots](GAME_DESIGN.md#bots) in the design document and how it does it under [Bots](ARCHITECTURE.md#bots) in the architecture; this section is what it was built on and what it changed.

**Method.** Twelve 2v2 matches of forty minutes first, on the open map and the forest map: four between Hard bots, three between Brutal, three between Medium and two mixed, the same twelve before any change and after every one. A throwaway script played them, which is not in the repository, and wrote down where each hero fell and what its health had been in the half minute before. Twelve matches tell a rule that halves the falls from one that does not, and no more than that. What stays is in `scripts/ladder.ts`: the summary of a ladder with heroes says how often each side's heroes fell, and `herocare=A` lets only the bots of side A look after theirs, so that two sides that are the same in everything else can be set against each other. Then one round on GitHub, 176 games with no error in any.

**How bots lost their heroes.** 146 falls in the twelve matches, three for every hero: 81 in the enemy's town, 46 in the hero's own and 19 in the field between. A hero that fell had 92% of its health half a minute before, 88% twenty seconds before, 74% ten seconds before and 53% five seconds before. It did not wear down in a long fight. It was brought down in ten seconds by more than it could stand against, most often with few of its own side near. The Oathblade (3.5 falls) and the Wayseer (3.4) fell most, the Farshot (2.7) and the Bulwark (2.6) least, and the three levels of bot were alike: 3.4, 2.8 and 3.1 for Medium, Hard and Brutal. (In these twelve matches one team leads the two heroes with a blade and the other the two that shoot, so they compare a rule with itself better than one class with another.)

Two things follow. A rule that sends a hero home at a third of its health is too late against an army: it has to leave when what it has left is what it loses in a few seconds (`CarePlay.secs`). And most of the work is not getting out but not being there: not ahead of its wave, not in front of its soldiers, not where the enemy has the numbers.

**What each rule was worth**, in the same twelve matches with their 48 heroes:

| The bots' care | Falls | A hero |
|---|---|---|
| None: the hero is one more soldier | 146 | 3.0 |
| It leaves when it is hurt or outmatched, and nothing else | 79 | 1.6 |
| It also waits for its wave and keeps behind its soldiers | 36 | 0.75 |
| The same without the wait | 40 | 0.8 |
| The same with a blade hero that goes in at once | 40 | 0.8 |
| As it is now | 34 | 0.7 |

The two ways out take the falls from 146 to 79. The wait, the place behind the soldiers and the numbers that were settled on the way take them on to 36. Of the single rules that hold a hero back, the wait and the blade hero's place are each worth four falls here, which twelve matches cannot tell from nothing; both are kept for what they do in the scenes of `tests/hero_bots.test.ts`, where a hero without them is the first at the enemy. Two things were tried and taken out again. A blade hero that stays in for the rest of a fight once its soldiers have met the enemy: 47 falls, and the blade heroes' own went up. And Hard and Brutal turning round only from one and a half times their side's worth where they turn from one and a quarter: 36, no different, so the more careful number stayed. One fault the matches had hidden and a test found: a hero that shoots was placed so far behind its soldiers that the enemy was out of its reach, and it hardly shot. Its place is measured from its range now (`REAR_REACH`).

As it is now, 24 of the 34 falls are at home, 5 in the field and 5 in the enemy's town, where there had been 81. The Bulwark falls 0.3 times, the Oathblade 0.75, the Wayseer 0.8 and the Farshot 0.9; a Medium bot's hero 1.1 times, a Hard one's 0.7 and a Brutal one's 0.3. A hero is held back for about a quarter of the time it is alive: behind its soldiers in a fight for 12.6% of it, standing off from an enemy that outweighs its side for 5.7%, waiting for its wave for 5.5% and hurt for 2.3%. Nine of the twelve matches were decided in their forty minutes where six had been, and a hero ended at level 6.1 where it had ended at 5.8.

**The round on GitHub.** Six ladders with the great beast and the camps, the three maps in turn. The first two are the first round's ladders with heroes played again, Hard against Hard with the same seeds, factions and classes, now that both sides look after their heroes; the column "One more soldier" is that round's.

| 4v4, 24 games a column (`seed=2100`) | One more soldier (the first round) | Looked after |
|---|---|---|
| Decided within the hour | 13 | 15 |
| Mean length of a decided game | 49.4 min | 49.8 min |
| Banner Age reached | 6.8 | 6.8 |
| Crown Age reached, the two sides | 19.3 / 19.3 | 19.1 / 19.3 |
| First fall of the great beast | 19.9 | 19.3 |
| Camps cleared a game | 29.0 | 28.4 |
| A side's first clearing | minute 8.0 (7.3 to 9.0) | 8.0 (7.3 to 9.0) |
| Soldiers a clearing cost | 0.6 (8 at most; none in 488 of 697) | 0.6 (4 at most; none in 478 of 682) |
| A hero's level at minute 15 | 2.0 | 1.8 |
| A hero's level at the end | 7.3 (the winners' 7.5, the losers' 6.6) | 7.3 (7.5 and 6.7) |
| The first hero at the last level | minute 30.2 (24.5 at the earliest), in every game | 31.6 (24.9), in 23 of 24 games |
| Falls of heroes in a game | 35.0, which is 4.4 a hero (the winners' 12.6, the losers' 17.3) | 10.5, which is 1.3 a hero (2.9 and 6.1) |
| The first fall of a hero | minute 12.6 | 17.8 |
| Level at the end: Oathblade, Bulwark, Farshot, Wayseer | 7.0, 7.4, 7.6, 7.3 | 7.5, 7.3, 7.4, 7.0 |
| The side ahead in levels at minute 15 won | 6 of 11 | 5 of 12 |
| The side that felled a hero first won | 5 of 13 | 11 of 15 |
| The side that slew the beast first won | 8 of 13 | 9 of 15 |

| 2v2, 32 games a column (`seed=2200`) | One more soldier (the first round) | Looked after |
|---|---|---|
| Decided within the hour | 30 | 31 |
| Mean length of a decided game | 44.4 min | 43.0 min |
| Banner Age reached | 6.9 | 6.9 |
| Crown Age reached, the two sides | 20.1 / 19.8 | 19.9 / 19.7 |
| First fall of the great beast | 18.6 | 17.9 |
| Camps cleared a game | 13.3 | 12.4 |
| A side's first clearing | minute 9.9 (7.3 to 16.2) | 9.9 (7.3 to 14.1) |
| Soldiers a clearing cost | 0.6 (6 at most; none in 298 of 427) | 0.7 (6 at most; none in 278 of 397) |
| A hero's level at minute 15 | 2.2 | 2.0 |
| A hero's level at the end | 6.8 (the winners' 7.3, the losers' 6.2) | 6.9 (7.3 and 6.5) |
| The first hero at the last level | minute 32.8 (26.8 at the earliest), in 29 of 32 games | 31.8 (25.0), in 27 of 32 games |
| Falls of heroes in a game | 13.9, which is 3.5 a hero (the winners' 5.5, the losers' 7.9) | 4.2, which is 1.0 a hero (1.3 and 2.8) |
| The first fall of a hero | minute 14.1 | 22.1 |
| Level at the end: Oathblade, Bulwark, Farshot, Wayseer | 6.6, 6.8, 7.3, 6.4 | 6.8, 7.3, 6.9, 6.7 |
| The side ahead in levels at minute 15 won | 11 of 15 | 7 of 12 |
| The side that felled a hero first won | 15 of 30 | 16 of 31 |
| The side that slew the beast first won | 22 of 30 | 23 of 31 |

In the next two only the bots of side A look after their heroes (`herocare=A`). Both sides are Hard and have the same factions and the same classes at the same seats, so the care is all that sets them apart. A round is one map played twice with the seats swapped.

| Only side A looks after its heroes | 4v4, 24 games (`seed=2400`) | 2v2, 48 games (`seed=2300`) |
|---|---|---|
| Side A won | 7 of 17 decided games | 21 of 40 |
| Rounds in which side A did better, worse, the same | 1, 3, 8 | 4, 3, 17 |
| Falls of side A's heroes in a game | 5.5, which is 1.4 a hero | 2.7, which is 1.4 a hero |
| Falls of side B's heroes in a game | 17.0, which is 4.3 a hero | 7.3, which is 3.7 a hero |
| Level at the end, side A and side B | 7.3 and 6.8 | 7.1 and 6.6 |
| Mean length of a decided game | 48.3 min | 42.8 min |

The last two are the other levels, with both sides looking after their heroes; the Hard column is the 2v2 above.

| 2v2, both sides the same level | Medium, 24 games (`seed=2500`) | Hard, 32 games (`seed=2200`) | Brutal, 24 games (`seed=2600`) |
|---|---|---|---|
| Decided within the hour | 24 | 31 | 20 |
| Mean length of a decided game | 39.1 min | 43.0 min | 47.0 min |
| Falls of heroes in a game | 5.7, which is 1.4 a hero (the winners' 1.8, the losers' 3.9) | 4.2, which is 1.0 a hero (1.3 and 2.8) | 3.3, which is 0.8 a hero (0.8 and 2.0) |
| The first fall of a hero | minute 15.7 | 22.1 | 26.3 |
| A hero's level at the end | 6.2 (the winners' 6.6, the losers' 5.7) | 6.9 (7.3 and 6.5) | 7.3 (7.6 and 6.8) |
| The first hero at the last level | minute 31.7, in 12 of 24 games | 31.8, in 27 of 32 games | 32.4, in 23 of 24 games |
| Level at the end: Oathblade, Bulwark, Farshot, Wayseer | 5.9, 6.3, 6.0, 6.5 | 6.8, 7.3, 6.9, 6.7 | 7.3, 7.5, 7.3, 7.3 |

What they say:

- **A hero falls about once in a match where it fell four times.** 1.3 times a hero in a 4v4 for 4.4, and 1.0 in a 2v2 for 3.5, with the first fall five and eight minutes later than it was (minute 17.8 for 12.6, and 22.1 for 14.1). The better the bot, the fewer: 1.4 for Medium, 1.0 for Hard, 0.8 for Brutal. And the fall has become what it was meant to be, something that happens to the side that is losing the fight: a winner's hero falls 0.7 times in a match and a loser's 1.5 in a 4v4, 0.65 and 1.4 in a 2v2.
- **Looking after a hero does not win a bot a match.** With the care on one side only, that side won 7 of 17 and 21 of 40, and of the 36 rounds it did better in 5 and worse in 6. Its heroes fell a third as often, 1.4 times against 4.3 and 3.7, and ended half a level higher. So among bots a hero that lives is not worth more than a hero that fights every fight to the end and is back three to five minutes later. Two things are in that, and these games do not part them. A hero is a small part of the armies of a long match: four to six soldiers' worth beside twenty by the controlled fights, where a side fields sixty to over a hundred. And the care is paid for: a hero that is looked after is held back for a quarter of its time, while the hero that is not takes the blows a soldier would have taken, to the last. What a fall costs a person, who gets more from a hero than a bot does, these games cannot say.
- **The shape of a match has not moved.** The ages, the great beast and the camps come at the minutes they came at, a decided game is as long, and as many games are decided: 15 of 24 for 13 in the 4v4 and 31 of 32 for 30 in the 2v2.
- **Every hero still gets near the last level**, as before: 7.3 at the end of a 4v4 and 6.9 at the end of a 2v2 between Hard bots, 7.3 between Brutal ones, and 6.2 between Medium ones, whose matches are shorter. Where a hero reaches level 8, the first does at minute 31 or 32 at every level of bot. A hero that waits for its wave and stands off from a bigger army earns a little less at the start (level 1.8 at minute 15 for 2.0, and 2.0 for 2.2) and nothing less in the end. How fast the last levels come is as open as it was.
- **The classes end close together, as before.** Half a level between the highest and the lowest in a 4v4, where it was six tenths, and six tenths in a 2v2, where it was nine. The Farshot, which used to end highest by standing behind, has lost that now that every hero is kept out of the worst. In the 2v2s the Bulwark ends highest or next to it at every level of bot, and between Hard bots the Wayseer ends lowest.
- **A hero felled first may say a little more than it did.** The side that felled a hero first won 55 of the 90 decided games of the four ladders in which both sides look after theirs, where it won 20 of 43 in the first round. That is what one would expect when a hero no longer falls by accident, and it is not enough games to count on.

**Without heroes nothing has moved.** `heroDuty()` returns at once in a match without heroes and makes no memory there (`tests/hero_bots.test.ts` holds that). Four reference games without heroes, the 2v2 on the open map with the beast and the camps, with the beast alone and with neither, and the 4v4 on the forest map, end on the hashes they ended on before. With heroes a bot game is another game than it was, as it has to be, and the same one every time it is played.

**Still open.**

- **Nobody has led a hero by hand in a match.** That has not changed, and the ladders with the care on one side make the question sharper: is the wait at the Great Hall the punishment it was meant to be, when a side that pays it three times as often wins as many matches? Among bots it is not, or looking after a hero costs them as much as it saves. Only matches between people say what it is for a player.
- **A hero at home with the enemy in the town.** 24 of the 34 falls that are left in the trial matches are there. The hero goes to the far side of its Great Hall and has nowhere further to go. It may be right that a hero falls with its town; a bot could also take it out of the town altogether.
- **What bots still do not do with a hero.** They do not go after an enemy's hero. They do not send a hero alone to a camp that it could clear by itself. They do not place it for its aura: it stands where it is safe, not where it covers most. And a hero waits for its wave, but a wave does not wait for its hero: riders are at the enemy long before a hero on foot.
- **In the ladders with the factions in rotation, side A won 56 of the 90 decided games** (12 of 15, 17 of 31, 14 of 24 and 13 of 20), and of the 52 rounds it did better in 21 and worse in 6. The seats are swapped within a round, so it is not the ground, and the same arrangement gave 64 against 73 over the six ladders of the first round. In such a ladder the sides differ in one thing. Both lead the same classes at the same seats, but side A's factions go round with the classes, so that on side A the Thornwood Clans always lead the Bulwark, Valemark the Oathblade, the Solari League the Farshot and the Stormriders the Wayseer, while on side B another faction leads each class, a different one every four rounds. In the 2v2s side A won 28 of the 38 decided games of the rounds in which it had the Thornwood Clans with the Bulwark, and 16 of 37 in the others. One reading is that a hero matters more now that it lives, and that a Bulwark in front of the faction with the best archers is a strong pair. It is a reading of 90 games and not a finding. `ladder.ts` gives both sides the same classes; a list for each side is what would show it.
- **With heroes the Thornwood Clans win more 2v2s and the Stormriders fewer.** 47 of 76 for the first and 28 of 74 for the second in this round's three 2v2 ladders with the factions in rotation, after 17 and 13 of 30 in the first round, and against 17 and 15 of 32 without heroes. The Solari League and Valemark, which stood furthest from a half in the first round, are at 39 of 77 and 36 of 73. It may be the pairs of the point above. It may also be that a hero helps an army of archers most and an army of riders least, since the riders leave it behind.
- **Whether heroes make a 4v4 harder to finish.** 15 of 24 this time and 17 of 24 with the care on one side, against 17 of 24 without heroes and 13 in the first round. Nothing in it so far.
- **How fast the last levels come, the Bulwark against arrows, the classes against each other and what a lead in levels is worth** stand as they are listed at the end of [Heroes](#heroes).

## Heroes: the balance pass

**What it had to answer.** The lists at the end of the two sections above: the classes against each other, the Bulwark against arrows, how fast the last levels come, what a lead in levels is worth, what a fall costs, why side A won the ladders with the factions in rotation, and whether heroes tilt the factions. It changed one class, the Bulwark, and nothing else in the rules.

**Method.** Five rounds on GitHub, 1,488 games with no error in any, 1,176 of them with heroes: Hard against Hard, the three maps in turn, the great beast and the camps in every game, every map played twice with the seats swapped. The first two rounds were played with the Bulwark as it was, the last three with the Bulwark as it is. `scripts/ladder.ts` learned what the questions needed, and all of it stays:

- `ha=` and `hb=` give each side a list of classes of its own. With the factions mirrored and the levels of the bots equal, the classes are then all that sets the sides apart.
- `heroxp=A` lets only one side's heroes learn, `herofor=A` gives only one side heroes, and `wb=2` makes only one side's fallen heroes wait twice as long. Each is one difference between two sides that are the same in all else, so side A's share of the decided games is what that difference is worth.
- The summary says when the levels came: how many heroes had each, and the minute by which half of them did.
- With the factions in rotation, the classes of a ladder no longer follow the factions, and every pairing of factions meets on every map. Both were faults of the tool, and this pass found them in its own results (see "The sides of a ladder" below).

A hero alone against soldiers is `scripts/arena.ts duel bulwark archer countB=15 age=3 techs=all level=8`, one fight for every cell of the tables.

**What a hero is worth, and what its levels are worth** (round one). In the first two columns only side A has heroes: the others' are taken off the map in the first tick. In the last two both sides have them, and side B's stay at their first level.

| | Only side A has heroes (`herofor=A`) | | Only side A's heroes learn (`heroxp=A`) | |
|---|---|---|---|---|
| | 2v2, 48 games | 4v4, 24 games | 2v2, 48 games | 4v4, 24 games |
| Side A won | 36 of 46 decided games | 18 of 20 | 24 of 44 | 10 of 13 |
| Banner Age reached, side A and side B | 6.9 and 7.5 | 6.8 and 7.4 | 6.8 and 6.8 | 6.8 and 6.8 |
| Villagers a player at minute 10 | 32 and 29 | 32 and 29 | 32 and 32 | 32 and 32 |
| Camps a side cleared in a game | 6.5 and 5.8 | 13.7 and 10.7 | 6.6 and 6.2 | 15.1 and 13.5 |
| Games in which the side slew the great beast first | 23 and 25 | 22 and 2 | 30 and 18 | 13 and 11 |
| Falls of the side's heroes in a game | 1.8 | 3.7 | 2.3 and 3.1 | 5.6 and 9.0 |
| A hero's level at the end | 6.9 | 6.8 | 6.9 and 1 | 7.3 and 1 |

- **A side with heroes beats a side without: four games in five in a 2v2, nine in ten in a 4v4.** Nobody plays that match, because heroes are a setting for the whole table. It says that a hero is not an ornament: with everything else equal, it and what it does for the soldiers round it decide most games.
- **Part of that is how the bots take it.** A bot of Medium or above buys soldiers before it invests while its army is worth less than seven tenths of its share of the enemy's (`PRESSED` in `ai.ts`), and a hero counts as an army worth 300 from the first minute. So the side without heroes arms against them at once: in one game that was replayed both ways its two bots had five and six soldiers at minute five and a half where each has two in the match without heroes, and they reached the Banner Age at 7.4 where they reach it at 7.0. Over the ladders that side reached it at 7.5 and 7.4 and had 29 villagers at minute 10; in matches without heroes bots reach it at 7.1 with 31. A person would not have to answer that way, so these figures are an upper mark.
- **Levels are worth little in a 2v2 and, it seems, a great deal in a 4v4.** A side whose heroes learn won 24 of 44 against one whose heroes stay at their first level, and 10 of 13 in a 4v4, where 11 of the 24 games were not decided. Thirteen games are few. If the difference is real, the likely reason is the auras, which are most of what a level adds for anybody but the hero: in a 4v4 a side leads all four classes, so the side that learns has the Warcry and the Shield Wall over an army of hundreds and the other has neither, and in a 2v2 a side leads two classes and its army is half that size.
- **In a real match the two sides are never seven levels apart.** There the side that was ahead in levels at minute 15 won 64 of the 129 decided 2v2 games in which one was ahead (the ladders of rounds four and five with the classes in rotation) and 14 of 22 in the 4v4s of round three: a side that is ahead then is ahead in more than levels, and in a 2v2 it is still a coin.

**The classes against each other** (round two). Both players of a side lead one class and both of the other side another, six pairs, 48 games each on the same maps (`seed=4100`), factions mirrored.

| Side A against side B | Side A won | Falls of the side's two heroes in a game | A side's first camp | Slew the beast first |
|---|---|---|---|---|
| Oathblade against Bulwark | 13 of 46 decided games | 4.4 and 1.5 | minute 7.8 and 10.0 | 18 and 30 |
| Oathblade against Farshot | 25 of 43 | 3.6 and 1.8 | 7.8 and 11.0 | 28 and 20 |
| Oathblade against Wayseer | 26 of 44 | 3.5 and 2.5 | 7.8 and 12.0 | 24 and 24 |
| Bulwark against Farshot | 25 of 45 | 1.3 and 1.5 | 9.8 and 10.9 | 33 and 15 |
| Bulwark against Wayseer | 23 of 39 | 1.4 and 2.2 | 9.8 and 11.8 | 29 and 19 |
| Farshot against Wayseer | 19 of 43 | 2.0 and 2.1 | 10.8 and 11.8 | 25 and 23 |

The Bulwark won 81 of its 130 decided games, the Oathblade 64 of 133, the Wayseer 58 of 126 and the Farshot 57 of 131. So one class stood out, and against one class above all: 33 of 46 against the Oathblade.

**What made the Bulwark win.** Two things stood out, and the levels show the first. Its Shield Wall came at level 2, which a Bulwark had at minute 10, and the Oathblade's Warcry at level 4, at minute 22 or 23. The two auras are the two skills that count in every hit of every soldier near the hero, and one takes off what the other adds. So for the twelve minutes in which the first fights are fought, the first camps cleared and the great beast first slain, one side had its aura and the other had none. The second is what the controlled fights had shown: from the Citadel Age on archers and spearmen did the Bulwark no harm, because its armour took their hits down to 1 and Unbowed mended more than that. A side's two Bulwarks fell 1.3 to 1.5 times in a game between them, and two Oathblades 3.5 to 4.4.

**What was changed.** The Bulwark learns the same three skills in another order, and two of them are smaller (`HEROES`, `UNBOWED_SHARE`):

| | Before | Now |
|---|---|---|
| Level 2 | Shield Wall: the units of its team within 6 tiles take 1 less from every hit | Bastion: +1 armour against blades and +2 against arrows |
| Level 4 | Unbowed: it mends 1% of its health a second in a fight | Shield Wall, as it was |
| Level 6 | Bastion: +2 armour against blades and +3 against arrows | Unbowed: half a percent of its health a second |

The wall now comes at the level of the Warcry, so the two heroes that fight at the front have their aura at the same time. What the Bulwark learns first is its own: it is harder to bring down from its first camp on, which is what a tank is for, and the mending that made it stand against any number is the last thing it learns and half of what it was.

The Bulwark alone, by the same fights as the table under [Heroes](#heroes), fought to the end with ten minutes at most for each (that table stopped a fight after two and a half minutes and counted who had more left, so its Bulwark beats fewer spearmen):

| The most it beats alone | Militia | Spearmen | Archers | Lancers |
|---|---|---|---|---|
| Level 4, Citadel Age, upgraded: before | 4 | 23 | 10 | 2 |
| Level 4: now | 3 | 13 | 12 | 1 |
| Level 6, Crown Age, upgraded: before | 4 | 31 | 28 | 2 |
| Level 6: now | 3 | 13 | 13 | 1 |
| Level 8, Crown Age, upgraded: before | 5 | 39 | 33 | 2 |
| Level 8: now | 3 | 15 | 15 | 2 |

Before, a Bulwark of the last level beat 39 pikemen and had all its health at the end, and one of level 6 beat 28 arbalesters with 78% of it. Now thirteen to fifteen of either are its limit at every level from the fourth, and sixteen arbalesters bring one of the last level down in a minute and a half. It is still the hero to send against arrows and spears: an Oathblade of the last level beats 17 spearmen and 7 archers. Alone, it is at its first two levels what it was: Bastion does for it at level 2 what the Shield Wall did (4 militia, 13 spearmen, 11 archers or 8 outriders of the Banner Age, before and now).

Behind twenty soldiers (the second table under [Heroes](#heroes)) it is worth what it was from level 4 on, and less before: with twenty militia against militia the twenty beat 24, 25, 19, 23, 23 and 24 at levels 1, 2, 3, 4, 6 and 8, where they beat 24, 28, 23, 23, 24 and 24; without a hero they beat 18 or 19. With twenty archers against archers it adds six to twelve, where it added six to twenty-three. At a camp it falls alone at its first level and clears alone from its second in two minutes, as before, with 16% of its health left at level 2 and 64% at level 4; without a scratch only from level 6, where that began at level 4.

**The same pairs again** (round three, the same maps and seeds):

| Side A against side B | Side A won, before | Side A won, now | Falls of the Bulwarks in a game, before and now |
|---|---|---|---|
| Oathblade against Bulwark | 13 of 46 | 23 of 43 | 1.5 and 1.8 |
| Bulwark against Farshot | 25 of 45 | 24 of 40 | 1.3 and 1.7 |
| Bulwark against Wayseer | 23 of 39 | 27 of 43 | 1.4 and 1.8 |

The Bulwark and the Oathblade are level now, 20 games to 23, and the Bulwark has its fourth level at minute 22 or 23 as the Oathblade has. The order of the skills and their size were changed together, so these games do not say how much each did. With the three pairs that were not played again, the Oathblade has won 74 of 130 decided games, the Bulwark 71 of 126, the Wayseer 58 of 130 and the Farshot 53 of 126.

**The two that fight at the front against the two that shoot.** That is the difference that is left: an Oathblade or a Bulwark side wins three games in five against a Farshot or a Wayseer side (102 of 170 over the four pairs), and so does a side of an Oathblade and a Bulwark against a side of a Farshot and a Wayseer (28 of 45, round four). Within each two the classes are level: 23 to 20, and 19 to 24. Three things are in it, and these games do not part them:

- *The camps.* A bot goes for its camp when the soldiers it has at home can clear it at a price its level accepts, and with a hero that the guards run down it needs more of them. A side of Oathblades cleared its first camp at minute 7.8, a side of Bulwarks at 9.8 or 10.0, Farshots at 10.8 to 11.0 and Wayseers at 11.7 to 12.0, and in the four pairs in which they met, the side at the front cleared 7.0 to 7.9 camps in a game and the side that shoots 6.1 to 6.4. The first camp is the first level: half the Oathblades had level 2 at minute 7.8 and half the Wayseers at 13.6.
- *The auras.* The Warcry and the Shield Wall grow with the army that stands in them. What a Farshot or a Wayseer adds in a fight is its own shots: the Wayseer's mending makes an army whole between fights and does nothing in one.
- *The great beast.* A side with Bulwarks slew it first in two games of three (32 of 48, 34 of 48 and 25 of 47 in round three), most likely because a bot's estimate of that fight is content with fewer soldiers beside the hero with the most health.

In a 4v4 it does not show. A side that leads all four classes against a side of two Oathblades and two Bulwarks won 9 of 19 decided games and lost 10 (round four): two auras of a kind do not add up, so the third and the fourth hero of a team are worth their own blows, and there the two that shoot hold their place. The default match is a 4v4, so nothing was changed for this. In a 2v2 or a duel between bots the two that shoot are the weaker choice, and whether they are in the hands of a person, who clears a camp when it suits and walks a Farshot round the enemy, only matches between people say.

**When the levels come.** The minute by which half the heroes of a ladder had a level, and how many of them ever did. The 2v2 is round four's 96 games with the classes in rotation; the 4v4 is two ladders of round three, 24 games each.

| | 2v2, 384 heroes | 4v4, 384 heroes |
|---|---|---|
| Level 2 | minute 9.7 (all of them) | 9.7 and 12.2 (all) |
| Level 3 | 18.2 (all but one) | 18.9 and 19.6 (all) |
| Level 4 | 23.4 (376) | 24.1 and 24.7 (378) |
| Level 5 | 27.0 (360) | 28.2 and 28.8 (358) |
| Level 6 | 30.9 (311) | 33.2 and 33.3 (326) |
| Level 7 | 36.2 (258) | 38.6 and 39.2 (284) |
| Level 8 | 52.1 (194) | 48.7 and 45.2 (234) |
| The first hero of a game at level 8 | minute 32.2, in 84 of 96 games | 30.7 and 30.2, in 47 of 48 |
| Mean length of a decided game | 43.3 min | 47.5 and 49.9 min |

The earlier sections read the last line but one, the first hero of a game, and took the levels to come in a rush. The hero in the middle tells another story. It has its first skill at the first camp, its second at minute 23 to 25 and its third at 30 to 33, and it reaches the last level ten to twenty minutes after the first hero of its game, or not at all: a little over half the heroes of a 2v2 and three in five of a 4v4 ever do. (Round five's three 2v2 ladders, 864 heroes, say what the first column says: level 2 by minute 9.3 to 11.0, level 4 by 23.1 to 23.6, level 6 by 30.0 to 31.1, and the last level for 476 of them, with the first hero of a game there at minute 32 or 33.) That is a ladder that lasts the match, with all three skills in play for the last third of it and the last level for those who fought best. So `HERO_XP` stays as it is. What remains true is that the leading hero climbs fast once the armies are large, and that levels 5 to 7 come one to three minutes sooner in a 2v2 than in a 4v4, most likely because the heroes of a team share what falls near them and a 4v4 has four.

**What a fall costs.** In round four a fallen hero of side B waited twice as long as the rules have it (`wb=2`): six minutes at the first level and ten and two thirds at the last, with the sides the same in all else.

| | 2v2, 48 games | 4v4, 24 games |
|---|---|---|
| The side with the usual wait won | 22 of 45 decided games | 12 of 18 |
| Falls of the side's heroes in a game, side A and side B | 2.4 and 2.0 | 4.9 and 5.1 |
| A hero's level at the end | 6.7 and 6.6 | 7.4 and 6.9 |

In a 2v2 the longer wait cost nothing that can be seen, and in a 4v4 the side that waited longer won 6 of 18, which is the same direction as the levels above and too few games to count on. Together with the round on the bots' care, where the side whose heroes fell a third as often won no more matches, it says that among bots the wait is not much of a punishment, at three to five minutes or at six to eleven. A bot's hero falls about once in a match, mostly on the side that is losing the fight anyway: the side that felled a hero first won 179 of the 284 decided games of the 2v2 ladders of rounds four and five with the classes in rotation, which says who was winning the first fights and not what the fall did. What a fall is to a person is not in these games. If it should weigh more, time alone is a weak dial; the others are in [ROADMAP.md](ROADMAP.md#decisions-waiting-for-the-owner).

**The sides of a ladder.** In the earlier ladders with the factions in rotation side A won 56 of 90 decided games. The seats are swapped every game, so the two sides of such a ladder ought to be the same thing. They were not, in two ways, and this pass found both in its own results.

- *The classes moved with the factions of one side.* In those ladders a faction of side A led the same class in every game (Thornwood the Bulwark, Valemark the Oathblade, the Solari League the Farshot, the Stormriders the Wayseer), and on side B it led the other three in turn. Round three's ladders had the fault the other way round: there the factions of side B kept a class in all but a few rounds (Thornwood the Oathblade, the Solari League the Bulwark, the Stormriders the Farshot, Valemark the Wayseer), and side A won 36 of 59. Where the sides did not differ in this (one class for everybody in round one, the classes as they rotate now in round four, and round four's ladder without heroes), side A won 112 of 238. So it seems that some pairs of faction and class are stronger than others between bots, and that both arrangements happened to favour side A; which pairs they are has not been measured. The classes of a ladder now stay for four rounds and then move on by one, so that every faction leads each class as often as every other faction does, on either side.
- *A pair of factions kept to some maps.* With both sides' factions in rotation (`fa=cycle fb=cycle`) the pairings come round every twelve rounds, and three maps go into twelve. So a pairing met on one map for ever, and as side B a pair of factions knew one or two maps only: of the 45 decided games of the Stormriders and Valemark in round four's ladder with heroes, 30 were in Marchwood, and of the 45 of Valemark and Thornwood, 30 were on the steppe. That came out of reading round four by map. The tool has had this schedule since pass one. The maps now move on by one each time the pairings have come round, so that 72 games play every pairing on every map from both sides.

Round five played three ladders on that schedule with heroes and the same three without, 432 games on new seeds. Side A won 94 of 197 decided games with heroes and 96 of 199 without.

**The factions, with heroes and without.** The earlier 2v2 ladders had Thornwood ahead and the Stormriders behind with heroes, and level without, over 32 games. Round four played 96 with heroes and the same 96 without and found a spread in both, but on the old schedule, in which a pair of factions kept to some maps. So the table is round five's: three ladders of 72 games on the level schedule with heroes, every faction leading every class as often as the others, and the same three without.

| 2v2, 216 games a column (`seed=5200`, `5300` and `5400`) | With heroes | Without heroes |
|---|---|---|
| Solari | 116 of 198 | 127 of 201 |
| Thornwood | 110 of 199 | 111 of 199 |
| Stormriders | 87 of 195 | 88 of 199 |
| Valemark | 81 of 196 | 72 of 197 |
| The pair Thornwood and Solari | 67 of 98 | 73 of 101 |
| That pair on the steppe, in Gloamwood, in Marchwood | 22 of 34, 22 of 34, 23 of 30 | 23 of 34, 24 of 35, 26 of 32 |
| The pair Solari and Stormriders | 49 of 100 | 54 of 100 |
| The pair Valemark and Thornwood | 43 of 101 | 38 of 98 |
| The pair Stormriders and Valemark | 38 of 95 | 34 of 99 |
| That pair on the steppe, in Gloamwood, in Marchwood | 13 of 32, 14 of 33, 11 of 30 | 12 of 33, 12 of 33, 10 of 33 |

- **Heroes do not tilt the factions.** The order is the same with them and without, and the spread is no wider with them: the best pair wins 68% for 72% and the worst 40% for 34%. What the earlier ladders seemed to show, Thornwood further ahead with heroes and the Stormriders further behind, does not come back on the level schedule: the Stormriders win 45% with heroes and 44% without, Thornwood 55% and 56%.
- **The factions are not level in a 2v2 between Hard bots.** Without heroes the Solari League wins 63% of its games and Valemark 37%, over about two hundred games each. A ladder gives a side two factions that stand next to each other in the list, and the side of Thornwood and the Solari League wins seven games in ten, on every map, where the side of the Stormriders and Valemark wins one in three. [Pass one](#factions) had the four within 48 to 51 percent. That was in duels, before there were Markets, walls, camps or a great beast, and on the schedule that kept a faction of side B to some maps.
- **So this is a question about the factions in team games, not about heroes**, and nothing was changed for it here. It may be a question about the bots as much as about the factions: most Thornwood bots field archers, most Stormriders bots riders and most Valemark bots infantry (`pickStyle()` in `ai.ts`), so among bots a faction's win rate is also its style's. It is item 13 of the roadmap, with the tool now fit to measure it: `ladder.ts teams=2v2 games=72 fa=cycle fb=cycle`, and the same line with `heroes=1`.

**Without heroes nothing has moved.** The change is to `HEROES` and to one constant that only a hero reads. The four reference games end on the hashes they ended on before: the 2v2 on the open map with the beast and the camps (3724732557), with the beast alone (270550176) and with neither (1919286676), and the 4v4 on the forest map (1918819827).

**Still open.**

- **Nobody has led a hero by hand in a match.** As before, and it bounds everything above.
- **The two classes that shoot in a 2v2**, three games in five against them. The dials, if matches between people show the same: the reach of the two auras (`r` in `HEROES`), what the two that shoot are worth at a camp at their first levels, and the bots, which could send a Farshot or a Wayseer to the camp with the soldiers they send an Oathblade with and lose one more.
- **A side with Bulwarks slays the great beast first in two games of three.** Whether `huntOdds()` is right to count a Bulwark for that much, or sends such a side too early, has not been looked at. The match between Oathblades and Bulwarks is level all the same.
- **What a fall costs**, above: among bots, little.
- **The factions in a 2v2**, above: the largest thing these games found, and not about heroes.
- **Which class beside which faction.** Seen only by accident, in the ladders whose sides differed in it ("The sides of a ladder"). `ladder.ts teams=2v2 heroes=1 fa=thornwood ha=bulwark hb=oathblade` sets two classes against each other beside one faction, and nobody has run it.
- **A hero at home with the enemy in the town, and bots that go after an enemy's hero**: both were taken up next, in [Bots that go for a hero](#bots-that-go-for-a-hero).

## Bots that go for a hero

**Why.** A bot looked after its own hero and did nothing about an enemy's. A soldier strikes at whatever stands nearest to it, so a hero in a fight took the blows that came its way and no more, and one that stood a step behind a spearman with a tenth of its health left was as safe as at home. The fall is what a hero risks, and only the hero's own bot had a say in it. From Medium up a bot's soldiers now turn on an enemy's hero that they can bring down (`src/sim/ai_fell.ts`). What they do is under [Bots](GAME_DESIGN.md#bots) in the design document and how they do it under [Bots](ARCHITECTURE.md#bots) in the architecture; this section is what it was built on and what it changed. It also holds the other thing the two sections above left open, a hero at home with the enemy in its town: a way out for it was built, measured and taken out again.

**Method.** Twelve matches between Hard bots first, ten 2v2s of forty-five minutes and two 4v4s of fifty on the three maps, the same twelve before the change and after it. A throwaway script played them, which is not in the repository, and wrote down every fall: where it was, who stood near, what the hero's health had been. Then controlled fights, for the arithmetic that a bot acts on. Then three rounds on GitHub, 2,152 games with no error in any, with the great beast and the camps in every game and the three maps in turn. What stays is in `scripts/ladder.ts`: `herohunt=A` lets only the bots of side A go for a hero (`herohunt=0`: nobody's), the two sides being the same in all else, and the summary of a ladder with heroes says how often each side's bots went for a hero, how often that ended with the hero down, and how often a hero that had come back from its fall fell again within a quarter of a minute.

A ladder whose two sides are the same in everything (one level, the same factions and classes, no option for one side alone) plays every match twice: the second game of a round is the first with the seats swapped, which is the same game. The tables below count such a match once.

**How bots lost their heroes before.** 55 falls in the twelve matches: 24 within thirty tiles of the hero's own Great Hall, 17 in the field and 14 in the enemy's base. Every fall that the script followed to its end, 49 of them, came while the hero's bot was already taking it out of the fight: the hero had 92% of its health half a minute before, 89% twenty seconds before, 71% ten seconds before and half of it five seconds before. In 37 of the 55 the enemy's soldiers near it were worth more than its own side's. Away from home it fell in a press, with twenty to twenty-five enemies near it in the middle case. At home it had eight or nine enemies near and one soldier of its own, and seven of the 24 fell there to one or two enemies, riders nearly all, that kept after a hero that was hurt. So a hero fell where an army rolled over it or a rider ran it down, and never because somebody chose to bring it down.

**What a bot reckons.** At every decision a bot works out, for each hero of the enemy that soldiers of its army can get at, how long the hero would stand if all of them struck at it and at nothing else (`fellOdds()`): what each soldier's blow takes from it through its armour and the auras over both, as often as that soldier strikes, with no more than five blades at one hero, and with what Unbowed mends taken off. If the hero would be down within three seconds for a Medium bot, five for a Hard one and six for a Brutal one (`FellPlay.secs`), those soldiers get the order to attack it. They keep it while the estimate stays within one and a half times those seconds, for two and a half times those seconds at most, and a hero that got away that long is left alone for ten seconds.

The estimate was set against 341 controlled fights: three, six, ten and sixteen soldiers of one of six kinds against each class at levels 1, 4 and 8, whole and at half its health, wherever every soldier can get at the hero and the estimate is a minute at most. The fights took between 0.69 and 1.47 times the seconds that the estimate gave them. Three soldiers take what it says (0.90 to 1.01 times). Six blades take up to one and a half times as long, because they come up one after another and the estimate has them all striking from the first second. Sixteen light riders take seven to eight tenths of it, because more of them get round a hero than the five that are counted. Archers and skirmishers take 0.73 to 1.16 times. `tests/fell_bots.test.ts` holds twelve such parties between 0.65 and one and a half times the estimate.

**The twelve matches again.** With every bot going for heroes the same twelve matches saw 83 falls where they had seen 55: 28 within thirty tiles of the hero's own Great Hall where there had been 24, 52 further off where there had been 31, and 3 of a player whose last Great Hall had gone. So what the hunt adds, it adds where armies meet: a hero that is hurt in a fight is picked out before it has walked out of it.

**The hunt on one side.** In six ladders only the bots of side A go for a hero (`herohunt=A`). Both sides have the same level, factions and classes, so the hunt is all that sets them apart. Where a cell has two figures, the first is the first round's ladder and the second the second round's. Two bots that go for the same hero are two in the count.

| Only side A goes for a hero | Medium, 2v2, 72 games (`seed=7900`) | Hard, 2v2, 144 games (`seed=7200`) | Brutal, 2v2, 72 and 144 games (`seed=7800`, `8400`) | Hard, 4v4, 48 and 48 games (`seed=7600`, `8600`) |
|---|---|---|---|---|
| Side A won | 35 of 71 decided games | 70 of 132 | 24 of 56 and 60 of 116 | 17 of 36 and 22 of 35 |
| Falls of side A's heroes in a game | 2.7 | 2.4 | 1.7 and 1.6 | 5.3 and 5.8 |
| Falls of side B's heroes in a game | 3.1 | 3.3 | 2.8 and 3.0 | 6.7 and 7.5 |
| Times a game that the bots of side A went for a hero | 4.6 | 5.9 | 7.1 and 7.0 | 17.6 and 18.6 |
| Of those, the hero fell in | 243 of 328 | 577 of 846 | 258 of 510 and 546 of 1,012 | 605 of 846 and 695 of 894 |
| A hero's level at the end, side A and side B | 6.1 and 5.9 | 7.0 and 6.7 | 7.4 and 7.3, then 7.2 and 7.0 | 7.1 and 6.9, then 7.2 and 7.0 |
| Mean length of a decided game | 39.3 min | 44.8 min | 47.4 and 46.0 min | 48.7 and 49.4 min |

The first round was played while the game still had the refuge that is described below, for the heroes of both sides in these ladders. It made no difference that could be measured, and the second round, without it, says what the first said.

**The same matches with the hunt and without.** The second round played a ladder of 2v2s and a ladder of 4v4s twice, once with every bot going for heroes and once with none (`herohunt=0`), on the same maps with the same factions and classes. The two sides of these ladders are the same in everything, so a column is 48 matches of a 2v2 or 24 of a 4v4.

| | 2v2, 48 matches a column (`seed=8200`) | | 4v4, 24 matches a column (`seed=8300`) | |
|---|---|---|---|---|
| | Nobody goes for a hero | Everybody does | Nobody | Everybody |
| Decided within the hour | 44 | 38 | 11 | 17 |
| Mean length of a decided game | 44.9 min | 45.4 min | 52.4 min | 50.4 min |
| Crown Age reached | 19.7 | 19.6 | 19.4 | 19.5 |
| First fall of the great beast | 18.7 | 18.5 | 18.8 | 18.8 |
| Camps cleared a game | 13.6 | 14.5 | 31.2 | 28.4 |
| Falls of heroes in a game | 4.6, which is 1.2 a hero (the winners' 1.4, the losers' 3.0) | 7.2, which is 1.8 a hero (2.6 and 3.9) | 12.6, which is 1.6 a hero (3.3 and 7.5) | 16.3, which is 2.0 a hero (6.1 and 9.4) |
| The first fall of a hero | minute 22.6 | 20.6 | 18.3 | 17.7 |
| Times a game that the bots of a side went for a hero | | 5.9 | | 20.3 |
| Of those, the hero fell in | | 407 of 571 | | 761 of 974 |
| A hero's level at the end | 6.8 (the winners' 7.2, the losers' 6.3) | 6.9 (7.1 and 6.4) | 7.6 (7.6 and 7.0) | 7.1 (7.2 and 6.6) |
| Half the heroes had level 2, 4 and 6 by minute | 9.4, 22.8 and 31.6 | 9.4, 23.8 and 33.7 | 10.2, 25.0 and 33.1 | 10.2, 25.0 and 34.2 |
| Half the heroes had level 7 by minute | 36.4 | 39.7 | 37.2 | 40.7 |
| Heroes that reached the last level | 96 of 192 | 105 of 192 | 148 of 192 | 112 of 192 |
| The first hero of a game at the last level | minute 32.2, in 38 of 48 | 34.4, in 41 of 48 | 29.6, in every game | 32.2, in every game |
| A hero that came back fell again within 15 seconds | 1 of 141 returns | 5 of 262 | 1 of 236 | 4 of 314 |
| The side that felled a hero first won | 25 of 43 | 23 of 38 | 7 of 11 | 7 of 17 |
| The side that slew the great beast first won | 29 of 44 | 25 of 38 | 8 of 11 | 13 of 17 |

The third round was played for another question (the seats, below), and three of its ladders say the same things on more maps: the 2v2 on 200 other maps, once with every bot going for heroes and once with none, and a 4v4 with the hunt on 72. Every game of them is a match of its own.

| | 2v2, 200 matches a column (`seed=9100`) | | 4v4, 72 matches (`seed=9400`) |
|---|---|---|---|
| | Nobody goes for a hero | Everybody does | Everybody does |
| Decided within the hour | 182 | 185 | 50 |
| Mean length of a decided game | 44.5 min | 44.2 min | 48.9 min |
| Falls of heroes in a game | 4.7, which is 1.2 a hero (the winners' 1.5, the losers' 3.1) | 6.3, which is 1.6 a hero (2.1 and 4.1) | 15.6, which is 1.9 a hero (5.5 and 9.3) |
| The first fall of a hero | minute 22.6 | 20.3 | 16.7 |
| Times a game that the bots of a side went for a hero | | 5.6 | 19.6 |
| Of those, the hero fell in | | 1,508 of 2,239 | 2,104 of 2,828 |
| A hero's level at the end | 7.0 (the winners' 7.3, the losers' 6.5) | 6.7 (7.1 and 6.1) | 6.9 (6.9 and 6.4) |
| Half the heroes had level 2, 4 and 6 by minute | 9.7, 23.3 and 31.0 | 9.7, 23.6 and 32.9 | 12.2, 25.6 and 35.1 |
| Half the heroes had level 7 by minute | 34.7 | 40.1 | 42.3 |
| Heroes that reached the last level | 428 of 800 | 358 of 800 | 311 of 576 |
| A hero that came back fell again within 15 seconds | 2 of 617 returns | 17 of 927 | 5 of 903 |
| The side that felled a hero first won | 116 of 181 | 107 of 185 | 26 of 50 |
| The side that slew the great beast first won | 126 of 181 | 120 of 184 | 34 of 50 |

What they say:

- **The hunt fells heroes.** With it on one side, that side's heroes fall as often as they did and the other side's about four times for every three: 3.3 times a game against 2.4 between Hard bots in a 2v2, 3.1 against 2.7 between Medium ones, 6.7 against 5.3 and 7.5 against 5.8 in a 4v4. Between Brutal bots, which lose few heroes any other way, it is nearly twice as often: 2.8 against 1.7 and 3.0 against 1.6. With it on both sides a hero falls 1.6 to 1.8 times in a 2v2 where it fell 1.2 (6.3 falls a game for 4.7 over the 200 maps of the third round, 7.2 for 4.6 over the 48 of the second), and 1.9 to 2.0 times in a 4v4 where it fell 1.6, and the first fall of a 2v2 comes two minutes sooner.
- **Two hunts in three end with the hero down, and one in two between Brutal bots.** A Hard bot goes for a hero three times in a 2v2 (5.9 for the two of a side) and four to five times in a 4v4, and the hero falls in 67 to 78 of a hundred such hunts. A Medium bot, which goes only for a hero that is nearly down, does it a little over twice a game and has it in three of four. A Brutal bot does it three and a half times and has it in half: it begins at six seconds, and the hero it goes for is a Brutal bot's too, which leaves a fight sooner than any other. The hero that got away is what a bot's care of its hero is for.
- **It wins a bot no more matches.** The side that hunts won 228 of the 446 decided games of the six ladders: 35 of 71 between Medium bots, 70 of 132 between Hard ones, 84 of 172 between Brutal ones and 39 of 71 in the 4v4s. The first round's 24 of 56 between Brutal bots looked like a cost and was chance: the second round's 144 games gave 60 of 116. This is the third measurement that says the same thing from another side. A side whose heroes fell a third as often won no more matches (the bots' care), a side whose heroes waited twice as long lost no more (the wait), and a side that fells the other's heroes a third more often wins no more. Among bots the fall is a small thing.
- **The shape of a match holds.** The ages, the great beast and the camps come at the minutes they came at. A decided game is as long: 45.4 minutes for 44.9 in a 2v2 and 50.4 for 52.4 in a 4v4. As many matches are decided within the hour, 55 of the second round's 72 either way: fewer of its 2v2s with the hunt (38 for 44) and more of its 4v4s (17 for 11), neither of them enough matches to count on. The 200 2v2s of the third round settle it: 185 decided with the hunt and 182 without, in 44.2 and 44.5 minutes.
- **The levels come as they came up to the fourth, and the last ones later.** Half the heroes have level 6 two minutes later in a 2v2 and one minute later in a 4v4, and level 7 three to five minutes later. Fewer reach the last level: 358 of 800 heroes where 428 had in the third round's 2v2s, and 112 of 192 where 148 had in the second round's 4v4s. (The second round's 48 2v2s had said a few more, 105 for 96, and were too few to say it.) A hero ends three tenths of a level lower in those 2v2s and half a level lower in those 4v4s. A hero that has fallen learns nothing while it waits, and one that is gone from a fight is not there when its side wins it. `HERO_XP` was left alone.
- **The fall is still the lot of the side that is losing.** Without the hunt the losers' heroes fell twice as often as the winners' (3.0 against 1.4 and 3.1 against 1.5 in a 2v2, 7.5 against 3.3 in a 4v4); with it, one and a half times to twice as often (3.9 against 2.6 and 4.1 against 2.1 in a 2v2, 9.4 against 6.1 and 9.3 against 5.5 in a 4v4). A side that is winning its fights now loses a hero in them too. Who felled a hero first says a little less than it did: that side won 163 of 290 decided matches with the hunt and 148 of 235 without.

**A refuge, tried and taken out.** The two sections above left open what a bot's hero should do at home with the enemy in its town, where 24 of the 55 falls were. The first round played with a rule for it. A bot's hero whose town the enemy held walked to the nearest Great Hall of its team that the enemy did not hold, and came home when the town was free; a town counted as held when the enemy's soldiers within twenty tiles of the Great Hall were worth 350 or more and more than one and a quarter times its own side's there, towers counted in. `herorefuge=A` gave the rule to side A only.

| Only side A's heroes have a refuge | 2v2, 144 games (`seed=7400`) | 4v4, 48 games (`seed=7700`) |
|---|---|---|
| Side A won | 66 of 135 decided games | 19 of 36 |
| Falls of side A's heroes in a game | 3.0 | 7.2 |
| Falls of side B's heroes in a game | 3.0 | 7.3 |
| Times a game that a hero of side A went to a refuge | 1.5 | 4.0 |

It saved no hero, and the twelve matches, traced with the rule and without it, say why. With the rule there were 40 walks to a refuge. 27 ended with the town free again and the hero back in it, 10 with the hero felled on the road out of its own town, one to 33 seconds after it set out, 1 with it felled at the refuge, and 2 with the match. Without the rule, 7 heroes fell at home in a town that the enemy held. 87 falls with it, 83 without. Three things are in that. Twenty-eight of the walks began at odds between one and a quarter and two to one, in a town that was still being fought for and that mostly held (27 of the 40 walks ended with it free), and seven of those heroes fell on the way out. A hero that leaves a town the enemy holds has to pass the army that holds it. And the fall that the rule was meant for most, that of a hero that comes back from its fall into a town that is overrun, it does not prevent: of the four heroes that set out just after their return, three were down three to nine seconds later. So the rule is out again, with its tests and its ladder option. A bot's hero at home stands on the far side of its Great Hall, as before.

**A hero that comes back into the enemy.** What is left of that question is counted now: a hero that falls again within fifteen seconds of its return. In the six ladders of the second and third rounds in which bots go for heroes it happened 47 times in 3,346 returns (5 of 262, 4 of 314, 11 of 456 and 5 of 484 in the second round, 17 of 927 and 5 of 903 in the third): once in seventy returns, or once in six to fourteen games. It never happened to a side that went on to win. Without the hunt it happened 4 times in 994 returns. The twelve traced matches have one: a Farshot of level 6, back for two seconds in a town where the enemy's soldiers were worth twenty-two times its own side's. That is the rule of the return, a hero comes back at its Great Hall, at its harshest: a side that is losing its town can pay the wait twice. It is rare and it falls on a side that is losing anyway, so nothing was changed for it. It is listed for the owner in [ROADMAP.md](ROADMAP.md#decisions-waiting-for-the-owner).

**The seats.** In the first two rounds the side in the first seats won 416 of the 727 decided games (a match that a ladder played twice counted once), where it had won 650 of 1,329 in the five rounds of the balance pass. A ladder swaps the seats within a round, so nothing above depends on it. But a seat that is worth something would be a fault of the game, so the third round asked. Its six ladders have `swap=0` and two sides that are the same in everything: every game is a match of its own on a map of its own, and side A always sits in the first seats.

| Side A always sits in the first seats | Side A won | Side A slew the great beast first |
|---|---|---|
| 2v2 with heroes, 200 games (`seed=9100`) | 106 of 185 decided games | 122 of 200 |
| The same 200 maps with heroes and no hunt (`herohunt=0`) | 102 of 182 | 115 of 200 |
| The same 200 maps without heroes | 95 of 176 | 111 of 200 |
| 4v4 without heroes, 72 games (`seed=9400`) | 27 of 50 | 43 of 72 |
| The same 72 maps with heroes | 25 of 50 | 38 of 72 |
| Duels without heroes, 400 games (`seed=9700`) | 195 of 394 | 193 of 388 |

- **In a duel the seats decide nothing**, and in a 4v4 nothing that 72 maps can show.
- **In a 2v2 between bots the first seats win 56 games in a hundred.** 303 of 543 over the three ladders. They share their maps, so that is fewer matches than it looks: of the 150 maps that were decided all three times, the first seats took 89 by two games to one or by three. They also slay the great beast first more often, 348 times of 600. It does not come from the hunt or from heroes: the ladder without heroes has it, and that is the game as it was before this work. The 2v2s of the balance pass before it do not have it (604 of 1,227), and that difference is not explained. (*Corrected.* The three ladders share one set of 200 maps, and the lean is that set's and not the seats': on 800 maps that nothing had been played on, the first seats won 357 of 702 games. See "The seats" under [The outriders](#the-outriders).)
- **What it is not.** It is not the fighting: in 432 fights between two equal blocks of one kind of soldier (six kinds, ten to forty a side, with the players, the sides of the field, the order they were spawned in and the order of their commands all swapped) the player with the lower number won exactly half. It is not the ground: the seed decides which team sits where, and side A sat east of side B on 94 of the 200 maps. What is left to look at is what a bot does by its seat: a bot decides a few ticks before the bot in the next seat does, the first seat of a team calls its hunt for the great beast and picks the enemy that the team goes for, and all teams set out on one beat.

**The place on the map.** Looking for the cause turned up a larger thing. Every ladder game has its map on record, so every game can be asked where the two sides sat. East is the right of the minimap (the larger `x`) and south its bottom (the larger `y`).

| Every game the ladders have played on GitHub since the great beast came, by where the sides sat | The side to the east won | The side to the south won |
|---|---|---|
| Duels, the 400 maps of the third round | 144 of 393 decided games | 177 of 383 |
| Duels, all | 203 of 553 | 245 of 535 |
| 2v2, all | 1,560 of 2,837 | 1,569 of 2,835 |
| 3v3, all | 34 of 89 | 53 of 89 |
| 4v4, all | 288 of 612 | 340 of 612 |

Between two Hard bots of one faction, the one that sits to the west wins 63 duels in a hundred, on each of the three maps (65, 61 and 64 in a hundred). Seen from the loser, the winner of a duel sat to the south-west, west, north-west or north in 367 of the 554 decided duels and to the east, south-east or south in 122. In a 2v2 it is the other way round and weaker: the team to the east wins 55 in a hundred and the team to the south 55, again on every map. In a 4v4 the team to the south wins 56 in a hundred. Many of the team games were played on maps that several ladders used, so they are fewer matches than they look. The 400 duels of the third round are 400 maps, and 144 of 393 is not chance.

The map generator turns the ring of seats by an angle that the seed decides, so every finding of a ladder stands: sides and factions sit everywhere equally often. But nothing in the rules makes one side of a map better than another, and something in the simulation, or in what the bots do, reads east from west. It was item 14 of the roadmap, and what it was is in [The outriders](#the-outriders): the bots' outriders, which met at one waystone in the first minute of a match.

(*Corrected.* This paragraph went on to say that a part of the lean was in the fighting itself, because the block on the east side of the field had won 272 of the 432 mirror fights above, with militia 60 of 72. That was a fault of the measurement: the field of those fights had a waystone on it, off the line the two blocks were mirrored in. On a field with nothing on it east and west are level.)

**Without heroes nothing has moved.** `fellDuty()` returns at once in a match without heroes and makes no memory there (`tests/fell_bots.test.ts` holds that). The four reference games end on the hashes they ended on before: the 2v2 on the open map with the beast and the camps (3724732557), with the beast alone (270550176) and with neither (1919286676), and the 4v4 on the forest map (1918819827). With heroes a bot game is another game than it was, as it has to be, and the same one every time it is played: a 2v2 and a 4v4 of thirty minutes, each played twice, ended on one hash each.

**Still open.**

- **Nobody has led a hero by hand in a match.** As before. The hunt is the first thing a person does to an enemy's hero, so a bot match has some of that pressure now, and a person who leads a hero against bots will meet it: a Hard bot goes for a hero that its soldiers can bring down in five seconds. Whether that is fair to a person, who looks away, is not in these games. The dial is `FellPlay.secs`.
- **What a fall costs**: among bots, little, for the third time. If it should weigh more, the dials are in [ROADMAP.md](ROADMAP.md#decisions-waiting-for-the-owner).
- **A hero at home with the enemy in the town.** 28 of the 83 falls of the trial matches are still near the hero's own Great Hall, 7 of them in a town that the enemy holds. Walking out of it did not help. What might: a return that waits until the Great Hall is free, or one at another Great Hall of the team. Both change the rule of the return and are the owner's to decide.
- **Half the hunts of a Brutal bot fail.** Six seconds may be too eager against a hero that is looked after as well as a Brutal bot's is. It costs the soldiers a few seconds of the fight they were in, and the side that hunts won as many games as the side that does not, so it was left.
- **What bots still do not do about a hero.** They go for an enemy's hero with the soldiers that are near it and send no party out for one. They do not follow it home, and do not wait for it where it comes back. For their own they still do not send it alone to a camp that it could clear by itself, do not place it for its aura, and a wave does not wait for its hero.
- **The seats and the place on the map**, above: between bots the first seats win more 2v2s than they should, and a duel goes to the player in the west 63 times in a hundred. Neither is explained. The next piece of work, item 14 of the roadmap. (*Since done:* [The outriders](#the-outriders).)
- **The factions in a 2v2**, [above](#heroes-the-balance-pass), after that.

## The outriders

**Why.** The third round of the section above ended on a fault: between two equal Hard bots the one that sat in the west of the map won 63 duels in a hundred, team games leaned as well, and nothing in the rules is meant to make one side of a map better than another. This section is what it was, what was changed, and what a side of the map and a seat are worth now. It was item 14 of the roadmap. What a bot does with its outrider is under [Bots](GAME_DESIGN.md#bots) in the design document, and how under [Bots](ARCHITECTURE.md#bots) in the architecture.

**Method.** Five things, of which the last two stay in the repository.

- *The first minutes again.* A ladder game can be made again from its map type, its seed and the sizes of its teams. A throwaway script played the first three minutes of the 672 games of the third round's three ladders without heroes (400 duels, 200 2v2s, 72 4v4s), on the game as it was and as it is, and wrote down every order an outrider was given, every outrider that fell, and who held which waystone at minute three.
- *A map with nothing on it.* The same script could clear a map of its woods, water and ore once it was generated. What is left to tell two players apart on such a map is in the rules and in the bots.
- *Two blocks.* Two groups of one kind of soldier on an empty field, each the other turned by half a circle about the middle of the field, each sent at the other with one attack-move: militia, archers, spearmen and lancers, in groups of 5, 7, 10, 13, 17, 20 and 23, from twelve directions, at two distances, and every fight twice with the two players exchanged. That is 1,344 fights, of which about a hundred end with nobody left or do not end.
- *The ladder's own lines.* Every summary of `scripts/ladder.ts` now says how often the side that sat to the east of the other won, and the side to the south. East is the right of the minimap (the larger `x`) and south its bottom (the larger `y`), and a side's place is the middle of its players' starts. With `swap=0` and two sides that are the same in everything, every game is a match of its own on a map of its own and side A always sits in the first seats, so that line and side A's share of the decided games say what a place and a seat are worth. And `order=B` lets the bots of side B decide before those of side A (`order=same`: all in one tick), which says what the order of deciding is worth.
- *Three rounds on GitHub*: 5,416 games, with no error inside the simulation in any. The first played the maps of the round before, so that before and after stand side by side. The second and the third played maps that nothing had been played on, which turned out to matter (see "The seats").

**A correction first.** The section above said that a part of the lean was in the fighting itself: that of 432 fights between two equal blocks, the block on the east side of the field won 272. That was a fault of the measurement and not of the game. The field of those fights was not empty: a waystone stood on it, half a tile off the line the two blocks were mirrored in, so the two blocks did not walk over the same ground. On a field with nothing on it, east and west are level, on the game as it was too: the block to the west won 626 of 1,244 decided fights. The paragraph above is corrected where it stands. What that measurement could not see is that north and south were not level for small groups, which is under Keepfall below.

**What it was.** Every player starts with an outrider, and a bot sent its outrider to the nearest waystone that did not belong to its team. For the two players of a duel that is one and the same stone, the one at the middle of the map, and in a team game the bots of both teams went for the same few. The outrider that got there first stood still, and an idle soldier strikes at an enemy that comes within its reach. The second walked up on a plain move order, which does not turn to fight until it has arrived, and was cut down on the way: in the duels, 45 to 47 seconds into the match. The first then had the map to itself and took every waystone its bot sent it to. A waystone pays 24 gold a minute, about what one villager mines, from the first minute of a match to its end.

Which of the two got there first was decided by where a player sat. Every outrider started on the same spot beside its Great Hall: four tiles east and three south of the hall's middle. For a player in the north-west of the map that is the side that faces the middle, and for the player opposite it is the far side. An outrider covers 2.15 tiles a second.

| The first three minutes of the third round's games, played again | 400 duels | 200 2v2s | 72 4v4s |
|---|---|---|---|
| **As it was.** Games in which an outrider fell | 400 | 200 | 68 |
| Outriders that fell in a game | 1.2 | 2.4 | 2.9 |
| Games in which one side held more waystones than the other at minute three | 400 | 199 | 68 |
| How much nearer the middle of the map one outrider started than another, in tiles: the mean of the games (the most) | 7.5 (11.4) | 10.3 | 11.1 |
| **As it is.** Games in which an outrider fell, or was sent at another | 0 | 0 | 0 |
| Waystones each side held at minute three, in every game | 1 and 1 | 2 and 2 | 4 and 4 |
| How much nearer the middle one outrider starts than another: the mean (the most) | 0 | 0.4 (1.1) | 0.8 (1.6) |

In every one of the 400 duels one player held all three waystones at minute three, on the game as it was. In the 2v2s one team held all five in 132 games and four of them in 65.

Set beside who went on to win those games in the third round, the side that held more waystones at minute three won 273 of the 394 decided duels, 124 of the 175 decided 2v2s and 25 of the 47 decided 4v4s. In the duels the outriders' fight went to the player in the west 343 times of 400. Where the west player's outrider lived, the west player won 234 matches of 340, and where the east player's lived, the west player won 15 of 54. So the place said nothing beyond the outriders: it decided whose outrider lived, and whose outrider lived decided seven duels in ten, and seven 2v2s in ten. In a 2v2 the side with more waystones was the team to the east on 124 maps of 199 and the team to the south on 116, which is the lean that the team games had, the other way round from the duels'.

**What was changed.**

- *A waystone of its own.* The map generator puts one waystone at the middle of the map and one in every gap between two neighbouring starts, and always did. Every player now has one of them by its place, the one in the gap after its start going round the map, and a bot's outrider goes to that one and stands beside it on the side of its own start. With that stone held, the outrider of a Medium bot or a better one takes the stones that lie on its team's side of the map, one outrider to a stone. Beyond its own, no bot's outrider goes for the stone at the middle, for one on an enemy's side or for one half way between, so two bots never send theirs to one place. From Medium up it also walks home from soldiers that outmatch it and comes back when they have gone (`src/sim/ai_scout.ts`, `tests/scout_bots.test.ts`).
- *The start.* An outrider starts on the side of its Great Hall that faces the middle of the map (`placeOutrider()` in `game.ts`), in Keepfall beside its keep. No outrider is nearer the middle than another by more than the halls are. This one is for people too: a person's outrider starts there as well.
- *A bot's own outrider counts.* A bot that spends what it gathers puts soldiers ahead of its next age while the enemy's armies outweigh its own (`pressed` in `think()`). It counted the enemy's outriders and not its own, so with every outrider alive every bot found itself outweighed from the first minute and spent on soldiers what it was saving for its first age. It counts its own now.

**Keepfall had a lean of its own**, to the south, and it was not the outriders alone. With only the outriders mended the lean turned round, and three more things came out one after another on maps with nothing on them.

| Keepfall duels between two Hard bots, `swap=0` | The player to the south won | The player to the east won | The first seat won |
|---|---|---|---|
| As it was, 800 maps (`seed=9700` and `seed=20000`) | 496 of 779 decided games | 409 of 794 | 397 of 800 |
| As it was, the 400 maps of this section's round (`seed=30000`) | 248 of 396 | 192 of 397 | 184 of 400 |
| As it was, 400 maps with nothing on them | 267 of 388 | 209 of 399 | 212 of 400 |
| With the outriders alone mended, the 800 maps | 345 of 779 | | |
| With the outriders alone mended, the maps with nothing on them | 127 of 388 | | |
| As it is, the 800 maps | 371 of 779 | 416 of 794 | 382 of 800 |
| As it is, the 400 maps with nothing on them | 184 of 388 | 200 of 399 | 158 of 400 |
| As it is, the 400 maps of the round, played on GitHub | 208 of 396 | 203 of 397 | 167 of 400 |

- *A soldier steps out below its keep* unless the keep has a rally point (`spawnAtBuilding()`), which is the enemy's side for a player in the north and the far side for a player in the south. A Keepfall bot now gives its keeps its own rally point, which lies toward the middle of the map from its first keep. With that, north and south were level on the maps with nothing on them and the player to the west won 60 duels in a hundred there.
- *A group lined up from the top of the map.* `formationMove()` laid a group out in rows from the north and from the west whichever way the group was going, so a group that came from the north arrived with its short row in front and one that came from the south with its short row behind. A Keepfall bot sends its soldiers out in groups of five. Of two such groups that were each other turned by half a circle, the one to the north won 119 fights of 184; with twenty in a group, which fill their rows, it won 85 of 170. A group is laid out from its front now, by the way it is going, and of the 1,217 decided fights the block to the north won 609 (`finding 15` in `tests/regress.test.ts`). This one is in the rules, not in the bots, so it is for people too.
- *An army gathered south-east of a waystone*, for everybody: beside the stone, 1.6 tiles east and 1.6 south of it. It gathers on the side of its own home now.

What is left of a place in Keepfall is within what 1,200 games can tell from nothing: on the game as it is the player to the east won 619 of 1,191 decided duels and the player to the south 579 of 1,175. The first seat is another matter (549 of 1,200), and it is under "Still open".

**The rounds on GitHub.** Every ladder has `swap=0` and two sides that are the same in everything, and is Hard against Hard unless it says otherwise. The first round played the maps of the round before:

| The maps of the round before | As it was: the first seats won | The side to the east | The side to the south | As it is: the first seats won | The side to the east | The side to the south |
|---|---|---|---|---|---|---|
| Duels, 400 maps (`seed=9700`) | 195 of 394 | 144 of 393 | 177 of 383 | 184 of 395 | 186 of 394 | 190 of 383 |
| 2v2, 200 maps (`seed=9100`) | 95 of 176 | 104 of 176 | 92 of 176 | 105 of 177 | 86 of 177 | 94 of 177 |
| The same with heroes | 106 of 185 | 87 of 185 | 112 of 185 | 111 of 176 | 89 of 176 | 102 of 176 |
| 4v4, 72 maps (`seed=9400`) | 27 of 50 | 21 of 50 | 31 of 50 | 27 of 55 | 24 of 55 | 25 of 55 |

The second and the third played maps that nothing had been played on, as did one ladder of the first:

| Maps of their own, the game as it is | The first seats won | The side to the east | The side to the south |
|---|---|---|---|
| 2v2, 400 maps (`seed=12000`) | 160 of 345 | 155 of 345 | 175 of 345 |
| The same without the great beast and the camps | 172 of 374 | 172 of 374 | 195 of 374 |
| The same with heroes | 171 of 346 | 175 of 346 | 186 of 346 |
| 2v2, 400 more maps (`seed=16000`) | 197 of 357 | 199 of 357 | 193 of 357 |
| 2v2 between Brutal bots, 200 maps (`seed=14000`) | 82 of 156 | 75 of 156 | 82 of 156 |
| 2v2 between Medium bots, 200 maps (`seed=13000`) | 97 of 191 | 102 of 191 | 104 of 190 |
| 3v3, 200 maps (`seed=15000`) | 91 of 175 | 83 of 175 | 84 of 173 |
| 4v4, 144 maps (`seed=9500`) | 61 of 107 | 50 of 107 | 46 of 107 |

**The place is level.** Counting every set of maps once (the nine ladders of the two tables that are the standard game without heroes, with the beast and the camps), the side to the east won 960 of 1,957 decided games and the side to the south 993 of 1,943: 49.1 and 51.1 in a hundred. In the duels, where the player to the west had won 249 of 393, it now wins 208 of 394. No level of bot and no size of team stands out. The figure that chance is least likely to give is the east's 199 of 357 on one set of 2v2 maps, beside 155 of 345 on another, and of eighteen such figures one that far out is what chance gives.

**The seats.** With `swap=0`, side A's share of the decided games is what the first seats are worth. The round before gave them 56 games in a hundred in a 2v2 and left it unexplained. Five things came out.

- *It was 200 maps.* The three ladders behind that figure, and two of the first round here, were all played on the maps of `seed=9100`. There the first seats win whatever else is changed: 95 of 176, 106 of 185 and 102 of 182 on the game as it was, 105 of 177 and 111 of 176 on the game as it is. On 400 maps that nothing had been played on they won 160 of 345, and on 400 more 197 of 357.
- *Two ladders on the same maps are not two samples.* Between two 2v2 ladders on one set of maps the same side won on two maps in three, whatever was different between the ladders: heroes (104 of 157 maps), the game as it was and as it is (107 of 157), the order of deciding (200 of 306). Chance would give one in two. So a set of maps has a lean of its own, a second ladder on it repeats that lean and does not test it, and the 543 games behind "56 in a hundred" were 200 matches. A Keepfall duel is the other way: three ladders on the same 400 maps named the same winner on 201, 219 and 208 of them, which is what a coin does.
- *A large part of what a map brings with it is the armies.* A match between bots throws its only dice in its first tick: the army each bot will favour (`pickStyle()` in `ai.ts`: archers, riders or infantry, and three times in four the one its faction is good at). The seed that makes the map makes that draw too, so every ladder on a set of maps sets the same armies against each other. And the draw goes a long way to deciding the match: on the 1,000 maps of the three 2v2 ladders between Hard bots, the side with more infantry bots than the other won 81 of 356 decided games. Where one side had more of them, two ladders on the same maps named the same winner on seven maps in ten, and where both sides had drawn the same two armies, on six in ten. The draw is even between the two sides in the long run (side A had the fewer infantry bots on 212 of the 1,000 maps and side B on 187) and uneven in a set: the bots of side A drew infantry 266 times and those of side B 251 times on the maps of `seed=12000`, and 232 and 267 times on those of `seed=16000`, which is the way those two sets leaned. (On the maps of `seed=9100` it was 133 and 139, so that set's lean is not the draw's, and what it is has not been found.) The ground says little by comparison. The map generator deals every seat the same on average (ore, stone, berries and wood near the hall, the walk to the camp, 44.4 tiles to the middle of the map and 68.0 to the nearest enemy, for each of the four seats over 200 maps), and no difference between the two sides' ground went with winning. Why the infantry style loses three games in four is the next piece of work, with the factions (item 13 of the roadmap).
- *Counted once a set, a seat is worth nothing that can be told from chance.* In the nine ladders that the place was counted on, the first seats won 1,004 of 1,958 decided games, 51.3 in a hundred: 184 of 395 duels and 820 of 1,563 team games. The team games alone are 52.5 in a hundred, which chance gives about once in twenty tries. So nothing is shown, and two games in a hundred in a team game are not ruled out.
- *The order of deciding is worth nothing in the standard game.* A bot decides at tick 20 + 3 x its seat and keeps that beat for the whole match (`updateAI()`), so in a duel and in a 2v2 the first seats decide before the others every time, by 0.15 to 0.45 seconds (in larger teams the turns of the two sides come one between the other). It is the one thing about a seat that is in the bots and not in the simulation, and the ladder can turn it round:

| The first seats won, when | they decide first (the game's own order) | the others decide first (`order=B`) | all decide in one tick (`order=same`) |
|---|---|---|---|
| 2v2, the 400 maps of `seed=12000` | 160 of 345 | 179 of 354 | 181 of 352 |
| 2v2, the 200 maps of `seed=9100` | 105 of 177 | 93 of 179 | |
| Keepfall duels, the 400 maps of `seed=30000` | 167 of 400 | 206 of 400 | 192 of 400 |

Over the two sets of 2v2 maps the first seats won 265 of 522 games deciding first and 272 of 533 deciding second. In a Keepfall duel it is not nothing: see "Still open".

**What a match between bots looks like now.** The three ladders without heroes that were played on the same maps before and after. A match has the shape it had. It is a minute longer, a side clears its first camp a minute later, and the side that slays the great beast first still wins seven games in ten.

| Hard against Hard, `swap=0` | 400 duels (`seed=9700`) | | 200 2v2s (`seed=9100`) | | 72 4v4s (`seed=9400`) | |
|---|---|---|---|---|---|---|
| | As it was | As it is | As it was | As it is | As it was | As it is |
| Decided within the hour | 394 | 395 | 176 | 177 | 50 | 55 |
| Mean length of a decided game | 36.6 min | 37.7 min | 44.5 min | 45.7 min | 47.8 min | 49.6 min |
| Banner, Citadel and Crown Age reached, minute | 7.3, 13.0, 20.6 | 7.2, 13.0, 20.5 | 7.1, 12.7, 20.0 | 6.9, 12.6, 20.0 | 7.1, 12.6, 19.6 | 6.8, 12.4, 19.6 |
| First fall of the great beast, minute | 21.1 | 21.1 | 18.8 | 19.5 | 18.9 | 19.2 |
| Camps cleared a game | 5.1 | 5.2 | 13.1 | 13.3 | 27.1 | 26.4 |
| A side's first camp, minute | 12.8 | 13.6 | 11.4 | 12.6 | 10.4 | 11.5 |
| The side that slew the great beast first won | 269 of 377 | 266 of 386 | 131 of 176 | 124 of 177 | 40 of 50 | 38 of 55 |

**What this means for everything measured before.** Every ladder in this document was played between bots whose outriders met in the first minutes, and the side whose outrider lived won seven duels in ten and seven 2v2s in ten. Three things follow.

- *The comparisons stand.* A ladder plays every map from both seats, and the map generator turns the ring of seats by an angle that the seed decides, so the outriders' fight went for each side, each faction and each class as often as against it. What a ladder said about one thing against another (a level, a class, an option that one side had and the other had not), it said through that noise and not because of it.
- *The figures for one side of a match were measured in matches that were half decided in their first minutes.* "The side that slew the great beast first won three games in four" is the one this document leans on most, and it holds: seven in ten now, in the table above. The others have not been measured again.
- *Differences that were small may have been lost in it.* A match that the outriders decided could not be decided by the thing a ladder was asking about. The findings that came out as "it makes no difference to who wins" (the bots' care for their hero, the wait of a fallen hero, the hunt for an enemy's hero) were found in such matches, and the factions in a 2v2 (item 13 of the roadmap) were too. The factions are the next thing to be measured, and they will be measured on the game as it is.

**Every match is another match.** An outrider that stands somewhere else changes everything that comes after it, so no bot game ends on the hash it ended on before: with heroes or without, in the standard game or in Keepfall. That is the rule about a match without heroes kept, not broken: the game changed for every match, and heroes had no part in it. The reference games, each played twice with the same hash and no error inside the simulation:

| Game | Ended on, as it was | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 3724732557 | 287357362 |
| The same with `camps=0` | 270550176 | 790443584 |
| The same with `wilds=0 camps=0` | 1919286676 | 3353454728 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 1918819827 | 2933562021 |
| The 2v2 with `heroes=1` | | 3644411538 |
| The 4v4 with `heroes=1` | | 897548137 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | | 112236060 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | | 4008579640 |

**For the next ladder.** Ask what a seat or a place is worth on maps that nothing has been played on (another `seed=`), and count the maps, not the games. To set two versions of the game against each other, play both on the same maps: what the maps bring is then in both. And a ladder that compares factions or classes is also comparing the armies the bots drew, until the draw is something a ladder can pin.

**Still open.**

- **In a Keepfall duel the first seat wins 46 games in a hundred.** 549 of 1,200 on the game as it is (382 of 800 and 167 of 400), where it had won 581 of 1,200 before this work. A Keepfall duel is a coin on every map, so those are 1,200 matches, and chance alone gives a share that far from a half about three times in a thousand. The order of deciding is in it: with the second seat deciding first the first seat won 206 of 400, and with both in one tick 192 of 400. And one thing more is in those ladders that is not understood: with the order turned round the player to the east won 231 of 397 duels, where the game's own order gives 619 of 1,191 and both in one tick 200 of 397. So something in Keepfall between bots depends on the tick in which a bot decides. A candidate that has not been tested: the keeps of two equal bots muster in the same ticks, a bot sees a new soldier at its next turn, and the turn of one of the two always comes sooner after those ticks than the other's, so its groups set out a third of a second earlier every time. Nothing was changed for it, because every change to when bots decide makes every bot match another match again, and this pull request's rounds would have had to be played over.
- **Whether the first seats of a team game are worth two games in a hundred.** 820 of 1,563. More maps would say, or better a game and its twin: the same map with the two teams' seats exchanged and the bots' armies pinned, which takes the map and the draw out of the question. The ladder cannot do either yet. (*Since done:* they are not, see "The seats, asked again" under [A hero's place](#a-heros-place); and asked once more with the armies level, where one round had the first seats ahead and the next did not, see [The armies](#the-armies) and the section after it.)
- **With heroes, the south.** In the two ladders with heroes the team to the south won 102 of 176 games and 186 of 346, 55 in a hundred together, where it won 94 of 177 and 175 of 345 on the same maps without. That is not far enough from chance to claim. But a hero starts at the south-west corner of its hall's row for everybody and comes back below its hall for everybody (`placeHeroes()`, `spawnAtBuilding()`), which is the kind of thing this section is about, so it is the next thing to be made the same from every side, with a ladder before and after. (*Since done:* [A hero's place](#a-heros-place).)
- **A unit steps out below its building**, for everybody, unless the building has a rally point. A Keepfall bot gives its keeps one now. In the standard game the place is level with it, so it was left: it is listed under Pitfalls in `CLAUDE.md`.
- **What a bot's outrider does not do.** Between bots the waystone at the middle belongs to nobody until soldiers come by, on their way or for the great beast, whose lair is round it. When a bot's outrider has fallen, none of its other riders takes its place. An Easy bot's claims its own stone and nothing else. And no bot sends its outrider to look at an enemy, since a bot sees the whole map anyway.
- **Nobody has played a match against these bots.** A person's outrider is theirs to send. What a person will find is that a bot's outrider holds the bot's own waystone within the first minutes, leaves the person's alone, and from Medium up rides off from soldiers that are too much for it.
- **The infantry style and the factions.** The side with more infantry bots loses three games in four, so among bots a faction's result is the result of the army its bots prefer. Item 13 of the roadmap, next. (*Since done:* the three armies are level between Hard bots and between Medium ones, see [The armies](#the-armies), and the factions have been measured again, see [The factions, with the armies level](#the-factions-with-the-armies-level).)

## A hero's place

8 December 2026, pull request 22: the first thing [the outriders](#the-outriders) left on their list.

**Why.** When a match began a hero stood at the west end of the row of villagers below its Great Hall, and a fallen hero came back below its hall, for every player. For a player in the north of the map that is the side of the town that faces the middle, and the enemy; for a player in the south it is the far side. In the two ladders with heroes of the outriders' rounds the side to the south won 288 of 522 decided games, where it won 269 of 522 on the same maps without heroes. Chance gives a lean like that about once in fifty tries, and that section has a dozen such figures, so it was a reason to look and not a finding.

**What was changed.** A hero has one place, where it starts and where it comes back (`heroPlace()` in `src/sim/heroes.ts`): on the walk round its Great Hall, on the side away from the middle of the map (`HERO_BEHIND`, measured as the outrider's place is in front of the hall). It is the same place for everybody seen from the middle, so two players who face each other have their heroes where the other's is, turned by half a circle. It is behind the hall and not in front because the outrider stands in front, and because behind is the side that a hero coming back into a town under attack is furthest from the attack on. Where a building stands on the place, or a wall has shut it off, it is the nearest free ground from which the hall can be walked to. `tests/heroes.test.ts` ("a hero's place") holds it on every map type, for 2, 4 and 8 players.

**The ladders.** Three ladders of 2v2s between Hard bots with heroes, `swap=0`, the two sides the same in everything, played on GitHub: the 600 maps of the earlier ladders again, and 400 that nothing had been played on. 1,000 games, 892 decided, no error inside the simulation.

| 2v2 with heroes | As it was: the first seats won | The side to the east | The side to the south | As it is: the first seats won | The side to the east | The side to the south |
|---|---|---|---|---|---|---|
| 400 maps (`seed=12000`) | 171 of 346 | 175 of 346 | 186 of 346 | 173 of 355 | 198 of 355 | 182 of 355 |
| 200 maps (`seed=9100`) | 111 of 176 | 89 of 176 | 102 of 176 | 99 of 186 | 96 of 186 | 99 of 186 |
| 400 new maps (`seed=17000`) | | | | 162 of 351 | 174 of 351 | 181 of 351 |
| Together | 282 of 522 | 264 of 522 | 288 of 522 | 434 of 892 | 468 of 892 | 462 of 892 |

- **The south won 462 of 892**, 51.8 games in a hundred where it was 55.2, and 181 of 351 on the new maps. Chance gives a share that far from a half more than one time in four.
- **The east won 468 of 892**, 52.5 in a hundred, which chance gives one time in seven. Nearly all of the surplus is one set of maps: on those of `seed=12000` the east won 198 of 355, where it had won 175 of 346 with the old place and 155 of 345 without heroes. That is three versions of the game on one set of maps, between 45 and 56 in a hundred, and it is what the last section said a single set is worth. On the new maps the east won 174 of 351.
- **What the ladders cannot say is whether the old place made the south win.** Of the 474 maps that were decided before and after, 287 name the same winner. Of the 187 whose winner changed, 88 went to the side to the south and 99 to the side to the north, and eleven games' difference in 187 is well inside chance. Heroes of the team to the south fell 1,978 times and those of the team to the north 2,080 before; now it is 3,289 and 3,363. So the place is the same for everybody because it is laid out that way and tested, not because a ladder shows it.

**What stayed.** Matches with heroes are what they were:

| | `seed=12000`, as it was | As it is | `seed=9100`, as it was | As it is | `seed=17000` |
|---|---|---|---|---|---|
| Mean length of a decided game | 45.2 min | 44.9 min | 45.0 min | 44.6 min | 45.6 min |
| Heroes that fell, a game | 6.7 | 6.6 | 6.8 | 6.6 | 6.7 |
| The first fall, minute | 20.5 | 20.3 | 20.3 | 20.0 | 20.5 |
| A hero's level at the end | 6.8 | 6.8 | 6.8 | 6.7 | 6.8 |
| A game in which a hero had the last level | 334 of 400 | 332 of 400 | 164 of 200 | 159 of 200 | 335 of 400 |
| A hero that came back fell again within 15 seconds | 31 of 1,996 | 10 of 1,990 | 11 of 1,017 | 15 of 969 | 18 of 2,015 |
| The side that slew the great beast first won | 220 of 345 | 224 of 354 | 124 of 176 | 125 of 186 | 227 of 351 |

A hero that comes back behind its hall falls again at once in 43 returns of 4,974, where it was 42 of 3,013: a little less often, and still almost only on the side that goes on to lose (3 of the 43 were the winners').

**A match without heroes is bit for bit what it was**: `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` ends on 287357362 and `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` on 2933562021, as in the table of the last section. Every bot match with heroes is another match: the 2v2 with `heroes=1` now ends on 2605827427 (it was 3644411538) and the 4v4 on 2582394960 (it was 897548137), each played twice.

**The seats, asked again.** The last section left open whether the first seats of a team game are worth two games in a hundred (820 of 1,563), and wanted a game and its twin: the same map with the two teams' seats exchanged and the bots' armies pinned. The ladder can pin them now (`sa=`, `sb=`: the army every bot of a side favours), and the three ladders below are 576 such pairs. In the 517 pairs that were decided both ways, the same army won both games of 400. Where the seat decided, the first seats won both games of 54 pairs and the last seats both of 63. With the three ladders above, in which the first seats won 434 of 892, that settles it: a seat is worth nothing in a team game. (*Since:* that was with armies that were not level, which decided 400 of the 517 pairs. With the armies level the first seats were ahead in one round and not in the next: [The armies](#the-armies), "The first seats, a new question".)

**Played in the same round, for the factions** (roadmap item 13). The lead of the last section was that a side with more bots of the infantry style loses three games in four. With every bot of a side given its army and the factions mirrored, each pairing on the same 192 maps from both seats (`teams=2v2 a=3 b=3 games=384 seed=18000 sa=infantry sb=archers`, and so on):

| An army against an army, 2v2, Hard | Won | Mean length |
|---|---|---|
| Infantry against archers | 26 of 361 | 44.4 min |
| Infantry against riders | 18 of 364 | 41.4 min |
| Archers against riders | 260 of 365 | 45.0 min |

So it is worse than the lead said, and it is not the infantry alone: among bots the three armies are in an order, and a faction's bots draw their army by their faction three times in four. The economies are the same (the ages come at minute 6.9, 12.6 to 12.8 and 19.7 to 20.2 on every side, with 56 to 59 villagers a player at minute 20): it is the fights. What does it, and what to change, is the next piece of work. (*Since done:* the next section.)

## The armies

8 December 2026, pull request 23: item 13 of the roadmap, from where [A hero's place](#a-heros-place) left it. Among bots the three armies were in an order. With every bot of a side given its army, infantry won 26 of 361 2v2s against archers and 18 of 364 against riders, and archers won 260 of 365 against riders. A faction's bots draw their army by their faction three times in four, so the factions could not be measured before the armies were level. They are level now between Hard bots and between Medium ones, and no unit's numbers were changed for it, nor a faction's: what was wrong was in the bots.

**What stood in a bot's army.** A bot has a plan: a share of its army for each kind of soldier, by the army it favours and its age (`COMPOSITION` in `src/sim/ai.ts`), and more of the kinds that answer what the enemy fields. The table is what stood in the armies of Hard bots at minute 24, in a hundred soldiers, over twelve 2v2s for each pairing: the first six maps of `seed=18000` from both seats, on `main` as it was and on this branch. Kinds under three in a hundred are left out.

| The army | Against | As it was | As it is |
|---|---|---|---|
| Infantry | archers | archers 49, swords 32, skirmishers 14, catapults 3 | swords 29, lancers 20, spearmen 17, skirmishers 15, archers 7, rams 6, catapults 5 |
| Infantry | riders | archers 47, swords 30, skirmishers 13, spearmen 5, catapults 3 | swords 26, spearmen 25, lancers 20, archers 9, rams 7, skirmishers 6, catapults 6 |
| Archers | infantry | archers 45, lancers 22, skirmishers 16, spearmen 12 | archers 38, spearmen 24, lancers 17, skirmishers 9, rams 8, catapults 3 |
| Archers | riders | archers 44, skirmishers 20, lancers 17, spearmen 15 | archers 34, spearmen 32, lancers 16, skirmishers 8, rams 6, catapults 3 |
| Riders | infantry | archers 45, lancers 25, skirmishers 23, outriders 3 | lancers 40, archers 24, spearmen 16, rams 8, outriders 5, catapults 4 |
| Riders | archers | archers 44, lancers 25, skirmishers 24, outriders 3, catapults 3 | lancers 37, archers 23, skirmishers 14, spearmen 10, rams 6, outriders 6, catapults 3 |

So the three armies were one army: nearly half archers whatever the plan said, with whatever the bot's buildings trained beside them. For two of the three that was lancers. For the infantry it was swords, and not one lancer.

**Why.** Three things, and a person would do none of them.

1. *A bot bought what it could pay for at the moment.* At every decision it went down its kinds, the one furthest below its share first, and trained the first ones it could pay. Food is what a bot has least of to spare: villagers, the ages and the upgrades are paid before soldiers, and food is most of what they cost (a villager 50 food, the three ages 500 food, 800 food and 200 gold, 1,200 food and 1,000 gold). What they leave is seldom the price of a soldier, while wood and gold lie about. An archer costs wood and gold and no food. So whichever kind headed the list, the archer further down was the one that could be paid, and the next decision went the same way. And nothing was ever saved for. A lancer and a catapult are the dearest soldiers a bot trains, and catapults were two or three in a hundred of an army where the plans had six to eight.
2. *Its buildings came in a fixed order:* more of the kind its army puts first, then of the second, whatever the army was waiting for. And a bot of the infantry army put up a barracks and a range and never a stable, so the lancers in its plan, one soldier in seven, could not be trained at all.
3. *It answered heads.* A Hard bot adds spearmen to its plan against riders, skirmishers against archers and archers against infantry, and it did so when a class was more than 35 or 50 in a hundred of the enemy's soldiers by count. A lancer costs what two archers cost. An army that is a quarter lancers is two fifths lancers by what it cost, and went unanswered.

**Who does the killing.** A death now says what kind of unit struck the blow (`byType` in the `death` event), and a ladder's summary adds up what each side's dead soldiers cost and what brought them down. In the fourth round, with the stable and the saving in (below) and the plans as they were, the infantry side lost 37 in a hundred of its dead soldiers' worth to lancers against the archers' army and 46 against the riders', and lancers were 13 in a hundred of what it trained itself, where the archers' side trained 23 and the riders' 31. The two sides of those games lost nearly the same in soldiers: against the archers' army 60,700 resources' worth a game for the infantry and 54,300 for the archers, and the infantry won 27 games of 123. So between bots a small edge in the fights decides most games, and an army that is a little worse loses nearly always. That is why the first figures looked like a broken unit and were not.

**The rounds.** Five rounds of trials on GitHub, twelve ladders of 128 2v2s between Hard bots in each: the first 64 maps of `seed=18000` from both seats, so that every candidate met the same maps. 7,680 games, no error inside the simulation. A trial is a named change in `scripts/trials.ts` that a ladder switches on with `try=`, to the bots' tables or to a unit's numbers, and a change in the bots' code can be given to one side alone (`try=save.A`). Won by the army named first, of the games decided within the hour:

| Trial | What it changes | Infantry against archers | Infantry against riders | Archers against riders |
|---|---|---|---|---|
| | As it was, on these 64 maps | 12 of 121 | 3 of 122 | 87 of 121 |
| `stable` | A bot of the infantry army builds a stable in the Citadel Age | 29 of 121 | 23 of 126 | |
| `stable,value` | And answers count what the enemy's soldiers cost, and grow by degrees | 30 of 125 | 27 of 113 | 64 of 109 |
| `stable,value,swordhp` | And the sword line has more health (Longsword Drill 20 for 15, Champion Drill 15 for 10) | 36 of 119 | 35 of 120 | |
| `stable,value,swordhp2` | The same with 25 and 20 | 40 of 117 | 37 of 119 | 62 of 112 |
| `save` | The first two built in. A bot keeps aside the price of a kind its army is short of | 27 of 123 | 40 of 125 | 70 of 115 |
| `save,build` | And adds a building for the kind it is most short of | 15 of 127 | 34 of 122 | 83 of 122 |
| `save,build,lancers` | And the infantry army is a quarter lancers, with its stable before its range | 46 of 124 | 69 of 123 | |
| `save,build,lancers,spears` | And the archers' army stands behind spearmen, with a third of the lancers it had | 58 of 120 | | 68 of 122 |
| The same with `swordhp` | | 57 of 121 | 62 of 124 | |

- **What was kept** is the last row but one, which is the game as it is now: infantry won 58 of 120 against archers and 69 of 123 against riders, and archers 68 of 122 against riders.
- **Following the plan does not by itself make a bot better.** With both sides the archers' army and only side A saving and building for its plan, side A won 62 of 118; with both the riders', 53 of 119. And with both sides following plans that were as they were, the infantry did worse than before against archers (15 of 127), because the archers' army had become what its plan said too. What levelled the armies was the plans, once a plan was something a bot carried out.
- **No unit was changed.** The sword line with more health won the infantry five to ten games in a hundred while its army was the wrong one, and nothing once it was right (57 of 121 for 58 of 120, 62 of 124 for 69 of 123). So the sword line stays as it is.
- **A plan that is not carried out cannot be tuned.** The third round changed the infantry's plan three ways (more lancers and a spear line, gold into lancers first, twice the catapults) and what its bots trained did not move: 26 to 31 games in a hundred against archers and 27 to 36 against riders, whatever the plan. That is what sent the search from the plans to the purse.
- **Tried and dropped,** each within chance of the row it was tried on, or worse: more armour for the sword line against blades and lances (`swordam`); a spear line in the infantry army as it was (`pikes`); swords in the riders' army (`lances`, which made it worse: archers won 98 of 117); a wave that keeps to the pace of its slowest (`pace`); a second siege yard as a rule of its own (`yards`); and an infantry army of foot and engines alone, swords, spearmen, skirmishers and catapults (`foot`: 37 of 123 against archers without the saving and 28 of 121 with it and the buildings).

**What a controlled fight could not say.** `scripts/arena.ts armies infantry@4800 archers@4800 age=2 techs=all counters=1` sets two planned armies of equal cost against each other, drawn up as an army walks, and says who did the killing. It was the quick way to look at a plan, and a brittle guide. Such a fight is decided by a margin of one catapult. Catapults do a third to a half of the killing in it: a stone hurts every enemy it lands among and nobody of its own side, and two armies that walk into each other stand close. And the army of foot and engines beat both other plans there, and then lost seven ladder games in ten. A plan is worth what it wins in whole matches, where it also has to be paid for and marched.

**What was changed** (`src/sim/ai.ts`; all of it for bots only, and none of it in Keepfall, whose bots have a table of their own).

- *The plan leads,* from Medium up (`Level.thrift`). `orderSoldiers()` keeps aside the price of a kind the army is short of when a building is free for it and the money is not there, so that the cheaper kinds no longer eat what it is waiting for. `buildingFor()` adds one more building of the kind that trains what the army is most short of, when all that train it are busy and food and wood are left over: up to `Level.prod` of a kind, and two siege yards (`YARDS`).
- *The buildings* an army starts from are a table, `PRODUCTION`, and every army has all three kinds from the Citadel Age: the range and the barracks first for archers, the stable and the range for riders, the barracks and the stable for infantry.
- *The plans* (`COMPOSITION`). Infantry: swords and spearmen with a quarter lancers from the Citadel Age, and a few skirmishers. Archers: archers behind a line of spearmen, with skirmishers and one lancer in sixteen. Riders: as it was. (*Since:* the riders' army and the infantry army were planned again when the lancer was brought down, with fewer lancers in the first and more catapults in both: [The bots' armies, after the lancer](#the-bots-armies-after-the-lancer).)
- *The answers* (`ANSWERS`, `answersTo()`): a share of what the enemy's armies cost, not of heads; nothing up to a first share, all of it from a second, in proportion between; and skirmishers are not counted as archers.
- *Gold to spare* goes into the soldiers of the bot's own army that cost little food (`GOLD_RICH`): archers for the archers' army, lancers before archers for the infantry.

An army is still not its plan to the soldier. When every building that trains the kinds it is short of is full, a bot trains what it has room for, and against riders or archers it adds its answers: the archers' army at minute 24 is a sixth lancers where its plan has one in sixteen.

**The confirmation.** The game as it is, on three times as many games as a trial ladder, on maps that nothing had been played on, and at the two other levels that follow a plan. 2,688 2v2s on GitHub, no error inside the simulation. Won by the army named first, of the games decided within the hour:

| Bots of one level, each bot of a side given its army | Infantry against archers | Infantry against riders | Archers against riders |
|---|---|---|---|
| Hard, as it was: the 192 maps of `seed=18000` from both seats | 26 of 361 | 18 of 364 | 260 of 365 |
| Hard, as it is: the same maps | 164 of 363 | 195 of 370 | 201 of 366 |
| Hard: 128 maps nothing had been played on (`seed=21000`) | 109 of 248 | 114 of 246 | 134 of 243 |
| Hard, both together | 273 of 611 | 309 of 616 | 335 of 609 |
| Medium: the first 64 maps of `seed=18000` | 55 of 128 | 66 of 126 | 58 of 125 |
| Brutal: the same 64 maps | 30 of 114 | 38 of 115 | 64 of 99 |

- **Hard is level:** 45, 50 and 55 games in a hundred, and the new maps say what the old ones say. The archers' army is a little ahead of both others. That is inside what was aimed for (40 to 60) and was left: a finer tuning than this would be a tuning of bots.
- **Medium is level:** 43, 52 and 46.
- **Brutal is not.** Infantry wins 26 games in a hundred against archers and 33 against riders there, and archers win 65 against riders: the armies come in the order of the archers they have. A Brutal bot's shooters step back from a blade between two shots (`kiteRanged()`), which a sword line has no answer to. At Brutal the infantry side loses 40 in a hundred of its dead soldiers' worth to archers, where it is 31 at Hard. Whether Brutal was better or worse before is not known: it was never measured. It is on the roadmap's list for item 13. (Since pull request 25 a Brutal bot steps back only with a handful of shooters, and two of the three pairings are where Hard bots have them: [The armies between Brutal bots](#the-armies-between-brutal-bots).)

**What stayed.** A match between Hard bots has the shape it had, on the 192 maps played before and after:

| | Infantry against archers, as it was | As it is | Infantry against riders, as it was | As it is | Archers against riders, as it was | As it is |
|---|---|---|---|---|---|---|
| Decided within the hour, of 384 | 361 | 363 | 364 | 370 | 365 | 366 |
| Mean length of a decided game | 44.4 min | 43.9 min | 41.4 min | 42.2 min | 45.0 min | 44.0 min |
| First fall of the great beast, minute | 18.6 | 19.7 | 18.9 | 19.3 | 19.1 | 19.8 |
| Camps cleared a game | 12.6 | 12.3 | 11.7 | 11.9 | 12.4 | 12.1 |
| The side that slew the great beast first won | 282 of 360 | 222 of 363 | 279 of 364 | 249 of 370 | 240 of 365 | 210 of 366 |

The ages come when they came (minute 6.9, 12.5 to 12.8 and 19.8 to 20.1 on every side), with 57 or 58 villagers a player at minute 20. Rams are in every army now, 6 to 8 soldiers in a hundred at minute 24: a bot's plan always had them, and they cost food and wood that was never kept for them.

The last row corrects an earlier figure. "The side that slew the great beast first won seven games in ten" was measured between sides whose armies were not level, and the stronger army both slew the beast first and won. Between level armies it is 681 of 1,099, six games in ten.

**The first seats, a new question.** With the armies pinned, the two games of a map are a game and its twin, the seats exchanged. Between Hard bots as they are now the first seats won 995 of 1,836 decided games, 54.2 in a hundred, on both sets of maps alike (596 of 1,099 and 399 of 737), on every map type and at every length of game. Of the pairs that the seat decided and not the army, the first seats won both games of 272 and the last seats of 197. On `main`, with the armies as they were, it was 54 pairs and 63, and the first seats won 542 of 1,090 games. At Medium the first seats won 193 of 379 and at Brutal 155 of 328. The six games on a map are not six tries, so the map is the unit to count by: the first seats won more of a map's games than the last on 153 maps, fewer on 107 and as many on 60, which chance gives about three times in a thousand. So in this round something gave the first seats of a team game an edge between Hard bots whose armies are level, and it was not there before, or the armies hid it. The side of the map is not it: the side to the east won 915 of those 1,836 games and the side to the south 920. Nor is the economy: the first seats reach the three ages at minute 6.94, 12.68 and 19.95 and the last at 6.91, 12.66 and 19.93, have 58.0 villagers a player at minute 20 where the last have 57.8, and 1,019.5 resources a player unspent at minute 15 where the last have 1,019.2. And each slew the great beast first as often (967 times and 953). What it is has not been found, and the round after this one did not show it again (the end of [the next section](#the-factions-with-the-armies-level)). It is item 14's question again, and it is on the roadmap there.

One thing was looked at on the way and is worth knowing. `scripts/arena.ts armies` fights an army against its own mirror image when both names are the same, and such a fight is never even. Over 378 of them (the three armies at 21 sizes, from three distances, with the army that is put down first once to the west and once to the east; played with a copy of the tool that can turn the field round) the winner kept a seventh of its army on average, and none was a draw. The army whose soldiers were put on the field second, which act later in every tick, won 208 of the 378, which chance gives one time in twenty; and the riders' army won 83 of its 126 fights from the west of the field, where whole matches show no lean to a side of the map. So two equal armies do not meet as equals, and which wins hangs on small things, the order the soldiers were made in and where each stood among them: it is the steepness above seen from close by. It does not explain the seats. In a match the soldiers of two players are of all ages mixed, and the first seats' are, if anything, the older, which by these fights would cost them games and not win them.

**Every bot match in the standard game is another match,** because every bot from Medium up buys and builds differently, and an Easy bot's army has the new shares and, in the Citadel Age, a third kind of building. Keepfall's bots do not read these tables, and its matches are bit for bit what they were. The reference games, each played twice with the same hash and no error inside the simulation:

| Game | Ended on, as it was | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 287357362 | 1182409398 |
| The same with `camps=0` | 790443584 | 4072107661 |
| The same with `wilds=0 camps=0` | 3353454728 | 4014058658 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 2933562021 | 4121472216 |
| The 2v2 with `heroes=1` | 2605827427 | 2824526730 |
| The 4v4 with `heroes=1` | 2582394960 | 1057575902 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | 112236060 | 112236060 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | 4008579640 | 4008579640 |

**For the next ladder.**

- *A win rate between equal bots is steep.* Two sides that lose nearly the same in soldiers are 25 against 75 in games. So a figure far from a half says that something is a little worse, not that it is hopeless, and inside 40 to 60 a ladder of 128 games (nine games in a hundred either way) cannot steer: use 384 or more.
- *Ask what a bot fields before asking what a unit is worth.* The first figures here read like a broken sword line. `scripts/ladder.ts` prints what each side trained in every game, and the line "soldiers lost, in what they cost" in its summary says what did the killing.
- *A trial is cheaper than a guess.* A candidate goes into `scripts/trials.ts` under a name, and one round on GitHub plays twelve of them side by side on the same maps. A change to the bots' code goes behind `tryOn()` while it is measured, and `try=name.A` gives it to one side of a mirror: that is the only ladder that says whether a change makes a bot better, where a ladder between two changed sides says whether it suits one army more than another. A trial that has been decided is taken out of the file.
- *Count by map.* The games on one map are not so many tries, and two ladders on one set of maps are one sample. So a share that should be a half (a seat, a side of the map) is tested by map: for every map the games the one won less the games the other won, and the sum of those set against the root of the sum of their squares.
- *Seeds used here:* 18000 (192 maps) and 21000 (128 maps) with the armies pinned.

**Left open.**

- **Brutal** (above): the armies are not level at the level whose shooters hit and run. Taken up in [The armies between Brutal bots](#the-armies-between-brutal-bots).
- **The first seats** (above, and the end of the next section).
- **Nobody has played against these armies.** A bot of the infantry army now comes with lancers and rams, and one of the archers' army behind a line of spearmen, where every bot used to come with archers and little else. What that is like to play against, and whether Hard is still the level it was for a person, has to be seen.
- **The plans are three, and fixed.** A bot does not change its plan for the map, for its faction's bonuses beyond the army it draws, or for what its allies field: two allies with the infantry army field the same army twice.
- **The archers' army is a little ahead** at Hard, 55 games in a hundred against each of the others.

## The factions, with the armies level

8 December 2026, pull request 23, the round after [The armies](#the-armies): 2,592 games on GitHub, no error inside the simulation. With the armies level between Hard bots, a faction could be measured for the first time without measuring the army its bots favour. Twelve ladders:

- the factions in 2v2s between Hard bots (`teams=2v2 a=3 b=3 games=360 fa=cycle fb=cycle`): twice with the armies as the bots draw them, on 180 maps each from both seats (`seed=22000`, `seed=22200`), and three times on the first 180 maps with every bot of both sides given the same army (`sa=archers sb=archers`, and so for `riders` and `infantry`);
- the factions in 360 duels with the armies as drawn (`teams=1v1`, `seed=23500`), every pairing 60 times;
- the three armies against each other in 4v4s, the default size, which had not been played: 72 games a pairing (`seed=23000`);
- the bot levels a step apart, 72 2v2s a step (`seed=22500`).

**The armies in a 4v4, and the levels.**

| | Won | Not decided within the hour |
|---|---|---|
| 4v4, Hard: infantry against archers | 28 of 60 | 12 of 72 |
| 4v4, Hard: infantry against riders | 36 of 65 | 7 of 72 |
| 4v4, Hard: archers against riders | 34 of 60 | 12 of 72 |
| 2v2: Medium against Easy | 72 of 72 | none |
| 2v2: Hard against Medium | 68 of 71 | 1 of 72 |
| 2v2: Brutal against Hard | 66 of 71 | 1 of 72 |

The armies are level at the default size as far as 72 games say: 47, 55 and 57 in a hundred, each good to twelve either way. A decided 4v4 takes 47 to 49 minutes, and one in seven is not decided within the hour. The levels are in order, each more than nine games in ten above the one below, and this work did not move the steps: the same 72 games played with the code as it was gave Hard 64 of 71 against Medium and Brutal 64 of 69 against Hard (on one machine, not in the round). In duels after the bot pass the same two steps were 32 and 33 games of 40 ([Bots](#bots)); a 2v2 sets the levels further apart.

**The factions in a 2v2.** A faction's share of the games it was in, a game with a faction on both sides counted once as won and once as lost:

| 2v2, Hard against Hard | Thornwood | Solari | Valemark | Stormriders |
|---|---|---|---|---|
| Before the armies were level: 216 games ([Heroes: the balance pass](#heroes-the-balance-pass)) | 56% | 63% | 37% | 44% |
| Armies as drawn: 720 games on 360 maps | 414 of 697 (59%) | 367 of 698 (53%) | 331 of 698 (47%) | 284 of 699 (41%) |
| Every bot the archers' army: 360 games | 188 of 342 (55%) | 185 of 338 (55%) | 154 of 340 (45%) | 151 of 336 (45%) |
| Every bot the riders' army: 360 games | 189 of 346 (55%) | 187 of 348 (54%) | 159 of 344 (46%) | 157 of 346 (45%) |
| Every bot the infantry army: 360 games | 197 of 346 (57%) | 170 of 344 (49%) | 175 of 346 (51%) | 148 of 344 (43%) |

A side of a 2v2 leads two factions that stand next to each other in the list, so a faction's share is also its partners'. What such a ladder says cleanly is two contrasts, each with the same partner beside both, and the two ways it splits the four into pairs:

| Won by the side named first | Armies as drawn | Every bot archers | Riders | Infantry |
|---|---|---|---|---|
| Thornwood against the Stormriders, the same partner beside both | 146 of 232 (63%) | 68 of 115 (59%) | 66 of 116 (57%) | 67 of 117 (57%) |
| Solari against Valemark, the same partner beside both | 132 of 235 (56%) | 68 of 113 (60%) | 71 of 114 (62%) | 48 of 117 (41%) |
| Thornwood and Solari against the Stormriders and Valemark | 77 of 115 (67%) | 32 of 53 (60%) | 32 of 57 (56%) | 40 of 56 (71%) |
| Thornwood and Valemark against Solari and the Stormriders | 74 of 116 (64%) | 30 of 58 (52%) | 34 of 59 (58%) | 31 of 55 (56%) |

**The factions in a duel,** armies as drawn, all 360 decided (mean length 35.1 minutes). The row beat the column:

| | Solari | Thornwood | Valemark | Stormriders | All |
|---|---|---|---|---|---|
| Solari | | 38 of 60 | 34 of 60 | 42 of 60 | 114 of 180 (63%) |
| Thornwood | 22 of 60 | | 36 of 60 | 47 of 60 | 105 of 180 (58%) |
| Valemark | 26 of 60 | 24 of 60 | | 38 of 60 | 88 of 180 (49%) |
| Stormriders | 18 of 60 | 13 of 60 | 22 of 60 | | 53 of 180 (29%) |

What a bot fielded can be read off what it trained (a fifth swords or more is the infantry army; otherwise the riders' if it trained more lancers than archers, else the archers'). A Stormriders bot fielded the riders' army in 148 of its 180 duels and won 45 of those; with the archers' army it won 4 of 16 and with the infantry army 4 of 16. A Solari bot fielded the riders' army in 71 duels and won 45 of them.

- **The armies were most of it, and not all.** As drawn, the four are 41 to 59 in a hundred where they were 37 to 63, and Valemark, whose bots mostly field infantry, went from 37 to 47. What is left is the factions themselves: with every bot fielding the same army, whichever of the three, Thornwood is still first and the Stormriders are still last.
- **The Stormriders are behind, everywhere and with every army.** Against Thornwood beside the same partner they win 37 games in a hundred as drawn and 41 to 43 with the armies the same, the riders' army too. A side with the Stormriders is behind in all eight cells of the last two rows. In duels they win 29 in a hundred and lose to each of the other three, and the riders' army that wins a Stormriders bot 30 duels in a hundred wins a Solari bot 63. So it is not what their bots field.
- **Why, as a reading that has not been tested.** The Stormriders' three bonuses are cavalry 5 in a hundred faster, outriders a quarter cheaper and stables that go up sooner (`FACTIONS` in `src/sim/defs.ts`). They are the only faction with no bonus for the economy as a whole, where Thornwood has wood, the Solari League gold and cheaper technologies and Valemark cheaper farms: their one saving is on the outrider, a twentieth of the army their bots mostly field. And they have nothing for a soldier in a fight, as Valemark's infantry and Thornwood's archers have. What they have is speed, and a bot makes little of speed: it does not raid, pick its fights or pull riders out of one. The speed was 10 in a hundred and was halved in pass one, because Stormriders bots won 70 duels in a hundred ([Factions](#factions)). Those duels were played while every bot's outrider rode for the same waystone and the first to arrive held them all ([The outriders](#the-outriders)), a race that the faster outrider wins. If that is what the 70 measured, the race is gone and the cut that answered it is still there. No ladder has yet taken one bonus out to say what it is worth.
- **Thornwood is ahead in team games** (55 to 59 in a hundred), with every army. Its three bonuses all reach a bot's army: wood, which every kind of soldier costs but the sword, the lancer and the outrider, archers and skirmishers that train in four fifths of the time, and a tile of range for archers from the Citadel Age, and every army has archers in it.
- **Solari and Valemark** are a contrast that turns with the army. Solari is ahead where the bots field archers or riders (60 and 62 in a hundred beside the same partner) and Valemark where they field infantry (59), which is its bonus: 15 in a hundred more health for infantry is worth most in an army of infantry. As drawn, Solari wins 56. In duels Solari wins most of all (63 in a hundred), Thornwood's included.
- **Nothing was changed.** The Stormriders need a bonus that is worth something, and which one is a question for rounds of its own: what each of their bonuses is worth among bots (a ladder with one taken out), and candidates tried as trials (`FACTIONS` is a table that `scripts/trials.ts` can change), in duels and in team games. A caution for that work: speed is worth more to a person than to a bot, so a faction made level among bots by speed alone would be too strong in a person's hands. It is the roadmap's item 13, next. *Since done* ([The Stormriders](#the-stormriders)): more speed turned out to be worth nothing to a bot, so the cut of pass one was not what held them back; they have two bonuses more, villagers that walk a tenth faster and lancers a tenth cheaper, and win 42 duels in a hundred with them, 50 2v2s and 40 4v4s.

**What this round did not ask.** The armies against each other in duels with the armies pinned (in the duels above the army a bot fielded goes with its faction, so the two cannot be told apart there: bots with the archers' army won 139 of 241 duels, with the infantry army 108 of 224 and with the riders' 113 of 255, of which 68 of 107 without the Stormriders). The factions in a 4v4, where both sides lead all four. And the two pairs that a 2v2 ladder never makes, Valemark beside Solari and Thornwood beside the Stormriders.

**The first seats and the sides, in this round.** The confirmation round had the first seats ahead (the last section). This one, on 360 other maps, does not: between Hard bots in 2v2s the first seats won 875 of 1,728 decided games, 50.6 in a hundred, and more of a map's games than the last seats on 125 maps and fewer on 124. Both rounds together are 1,870 of 3,564, 52.5 in a hundred, which chance gives about once in seventy tries counted by map. So if the first seats of a team game have an edge between Hard bots, it is nearer two games in a hundred than four. The two rounds differ in more than their maps: in the first the two sides had the same factions and different armies, and the first seats were ahead in all six ladders (51 to 56 in a hundred); in this one they had different factions and the same army, or the army as drawn, and the five ladders are 47 to 57. In this round it is the side to the west that won more than its share, 924 of 1,728 (53.5 in a hundred, on both sets of maps; once in sixty tries by map), which the confirmation round did not show (921 of 1,836). The side to the south won 870 of 1,728. In the duels the first seat won 173 of 360, and in the 4v4s the first seats won 88 of 185. Two leans of this size in two rounds, neither of them twice, are more than chance should give and less than a finding: the next round for it replays the confirmation's ladders on maps of its own, and the same ladders with the bots' order of deciding turned round (`order=B`, `order=same`).

**Seeds used here:** 22000 and 22200 (180 maps each, 2v2), 22500 (36 maps, the levels), 23000 (36 maps, 4v4), 23500 (180 maps, duels).

## The Stormriders

With the bots' armies level, one faction lost everywhere and whatever army its bots fielded ([the last section](#the-factions-with-the-armies-level)). This section is what was asked about it, what the matches said and what was changed (pull request 24): 17,688 games in five rounds on GitHub, none with an error inside the simulation.

**In short.** As they were, the Stormriders won a quarter of their duels against the other three factions between Hard bots, a little fewer of their 2v2s and fewer still of their 4v4s. Their three bonuses gave a bot nothing to win with. They have two more now: their villagers walk a tenth faster and their lancers cost a tenth less. With those they win 42 duels in a hundred, 50 2v2s and 40 4v4s, which puts them beside Valemark in duels and in the middle of the field in team games. On the way the work found a mistake in the bots, and it is mended: a bot took a soldier for what its owner had paid, and so an army of the Stormriders' cheaper riders for less than it was (rounds four and five). The Solari League is still ahead of everybody in duels, and it and Thornwood a little in team games: that is the next question, and it is a smaller one. (Since pull request 28 the lancers cost 13% less, where this section made it a tenth, and four Stormriders are level in the default match: [The two ends](#the-two-ends-thornwood-and-the-stormriders).)

**How one faction is measured.** `scripts/ladder.ts fa=stormriders fb=cycle` gives side A the Stormriders in every game and side B each of the other factions in turn, four maps running from both seats. In a duel that is the Stormriders against each of the three, 120 games of 360 each. In a 2v2 it is two Stormriders against two of one other faction, and in a 4v4 four against four, which no ladder with `fa=cycle` can set up. Side A's share is the faction's, and no game is played that a change to the faction cannot change. A candidate is a trial (`scripts/trials.ts`) that changes `FACTIONS.stormriders` before any game starts, played on the same maps as the game without it. The tables below also give the games that changed hands: those the Stormriders won with the change and lost without it, against those the other way round, on the same map from the same seats. That pair says whether a change did anything better than two shares do: seven games in ten on one set of maps end the same way when a change does nothing (the first two candidates of round one), so two shares from the same maps are not two samples.

**Round one: one bonus at a time** (duels on seed 24000 and 2v2s on 24500, 180 maps each; 4,320 games).

| Hard against Hard | Duels won | Changed hands | 2v2s won | Changed hands |
|---|---|---|---|---|
| The Stormriders as they were | 87 of 360 (24%) | | 92 of 349 (26%) | |
| Cavalry 10 in a hundred faster, where it is 5 (`speed10`) | 98 of 360 (27%) | 55 for, 44 against | not played | |
| Outriders and lancers trained in four fifths of the time (`ridertrain`) | 96 of 360 (27%) | 56 for, 47 against | 103 of 352 (29%) | 68 for, 57 against |
| Villagers that walk a tenth faster (`vilspeed`) | 119 of 360 (33%) | 80 for, 48 against | 133 of 345 (39%) | 82 for, 43 against |
| Cavalry with a tenth more health (`cavhp`) | 124 of 359 (35%) | 71 for, 34 against | 132 of 346 (38%) | 84 for, 44 against |
| Lancers a tenth cheaper (`ridercost`) | 125 of 358 (35%) | 69 for, 31 against | not played | |
| Farms that yield a tenth faster (`farm10`) | 136 of 360 (38%) | 92 for, 43 against | 159 of 352 (45%) | 98 for, 37 against |

- **A quarter of their games is what a faction wins that has nothing a bot can use.** As they were, the Stormriders lost to each of the three alike: 28, 30 and 29 duels of 120 against the Solari League, Thornwood and Valemark. Their economy ran behind from the start: they reached the Citadel Age at minute 13.5 where the others did at 12.8, and had 55 villagers at minute 20 where the others had 59. Each of the other three has something that every villager or every soldier feels, and that is worth a great deal between bots that are otherwise the same.
- **More speed is worth nothing to a bot, and neither is a rider that trains sooner.** Twice the cavalry's speed bonus moved 55 duels one way and 44 the other, which chance does. So the suspicion of the last section, that the cut of pass one was what held the Stormriders back, does not hold: with the 10 in a hundred back they are where they were. Faster training did as little (124 games for and 104 against over both kinds of match), which fits what the armies' work found: a bot's soldiers wait for food and gold, not for a building.
- **Four bonuses each gave 9 to 14 duels in a hundred,** and the three of them that were played in 2v2s gave 12 to 19 there: two for the economy (the villagers' pace, the farms) and two for the riders (their health, the lancer's price). None is enough alone. The strongest is the farms: food is what a bot is short of ([The armies](#the-armies)).

**Round two: two at a time** (duels on seed 25000 and 2v2s on 25500, 180 maps each that nothing had been played on; 4,320 games). One bonus for the economy with one for the riders, and three at once to see where too much begins.

| Hard against Hard | Duels won | Changed hands | 2v2s won | Changed hands |
|---|---|---|---|---|
| The Stormriders as they were | 87 of 359 (24%) | | 82 of 350 (23%) | |
| The villagers' pace and the lancers' price | 159 of 360 (44%) | 108 for, 37 against | 159 of 343 (46%) | 110 for, 36 against |
| The villagers' pace and the cavalry's health | 139 of 359 (39%) | 92 for, 40 against | 148 of 345 (43%) | 104 for, 36 against |
| The farms and the lancers' price | 201 of 360 (56%) | 141 for, 27 against | 190 of 346 (55%) | 130 for, 25 against |
| The farms and the cavalry's health | 176 of 359 (49%) | 118 for, 30 against | 179 of 347 (52%) | 127 for, 32 against |
| The villagers' pace, the lancers' price and the cavalry's health | 185 of 360 (51%) | 134 for, 36 against | 199 of 341 (58%) | 141 for, 28 against |

With the villagers' pace and the lancers' price the Stormriders won 54, 54 and 51 duels of 120 against the Solari League, Thornwood and Valemark, and 47 of 114, 53 of 112 and 59 of 117 2v2s. They reached the Citadel Age at minute 13.3 and had 57 villagers at minute 20, and the two sides lost the same in soldiers (17,363 and 17,580 a duel in what they cost).

**The choice: the villagers' pace and the lancers' price.**

- *It is their own.* The Stormriders are horse lords of the open steppe who strike before the enemy is ready. A people that is quick on its feet and fields more riders for its money is that. Farms that yield more are Valemark's ground, a kingdom of farmers whose farms are cheaper, and cavalry with more health is Valemark's bonus on a horse (its infantry has 15 in a hundred more). The game already knows the kind: the Handcarts and Wagons technologies each make villagers a tenth faster, and the faction's bonus multiplies with them.
- *Cheaper, not better.* A lancer of theirs is anybody's lancer in a fight, so the counters stand where they stood. At equal cost in the Citadel Age with every upgrade, spearmen beat the Stormriders' lancers with 78 in a hundred of their value left (82 against anybody's), and their lancers beat archers with 79 left (79) and swords with 41 (29). `tests/factions.test.ts` holds that.
- *A little under level, on purpose.* The pair leaves the Stormriders at 44 to 46 in a hundred between bots, where the farms with the cavalry's health came out at 49 to 52 in duels and 2v2s. But what the Stormriders keep besides, cavalry that is faster and an outrider that is a quarter cheaper, is worth little to a bot (more speed did nothing in round one) and something to a person, who raids, picks fights and rides for the waystones. A faction made level between bots with those on top would be ahead in a person's hands. And the 4v4s of round three say that the other pair was not level at all where it counts most.
- *What was dropped.* More speed and faster training, which did nothing. The farms with the lancers' price, which is past level (56 and 55), and all three at once (58 in 2v2s).

**Round three: the choice, with all four factions** (3,000 games). The duels and the 2v2s of the last section were played again on their own maps with the change (seeds 23500, and 22000 and 22200), so that every game without a Stormrider is the game it was. Then what had not been asked: the 4v4, Medium bots and Keepfall.

Duels, armies as drawn, all 360 decided. The row beat the column:

| | Solari | Thornwood | Valemark | Stormriders | All | It was |
|---|---|---|---|---|---|---|
| Solari | | 38 of 60 | 34 of 60 | 34 of 60 | 106 of 180 (59%) | 114 (63%) |
| Thornwood | 22 of 60 | | 36 of 60 | 27 of 60 | 85 of 180 (47%) | 105 (58%) |
| Valemark | 26 of 60 | 24 of 60 | | 35 of 60 | 85 of 180 (47%) | 88 (49%) |
| Stormriders | 26 of 60 | 33 of 60 | 25 of 60 | | 84 of 180 (47%) | 53 (29%) |

2v2s, 720 games on 360 maps. A faction's share of the games it was in, and the contrasts that such a ladder gives cleanly:

| 2v2, Hard against Hard | Thornwood | Solari | Valemark | Stormriders |
|---|---|---|---|---|
| As it was | 414 of 697 (59%) | 367 of 698 (53%) | 331 of 698 (47%) | 284 of 699 (41%) |
| With the change | 372 of 692 (54%) | 375 of 683 (55%) | 317 of 701 (45%) | 320 of 692 (46%) |

| Won by the side named first | As it was | With the change |
|---|---|---|
| Thornwood against the Stormriders, the same partner beside both | 146 of 232 (63%) | 134 of 229 (59%) |
| Solari against Valemark, the same partner beside both | 132 of 235 (56%) | 133 of 234 (57%) |
| Thornwood and Solari against the Stormriders and Valemark | 77 of 115 (67%) | 69 of 114 (61%) |
| Thornwood and Valemark against Solari and the Stormriders | 74 of 116 (64%) | 52 of 115 (45%) |

The 4v4, four Stormriders against four of one other faction, 96 games on 48 maps for each line; Medium bots in duels (seed 27000, 180 maps); and Keepfall, every pairing in duels (seed 26500), where the figure is the faction's share of its 180 duels:

| | As it was | With the change | Changed hands |
|---|---|---|---|
| 4v4, Hard, maps from seed 26000 | 22 of 87 (25%) | 38 of 84 (45%) | 23 for, 8 against |
| 4v4, Hard, maps from seed 26100 | 9 of 87 (10%) | 33 of 77 (43%) | 28 for, 4 against |
| The 4v4 on both | 31 of 174 (18%) | 71 of 161 (44%) | 51 for, 12 against |
| 4v4 from seed 26000 with the farms and the cavalry's health instead | 22 of 87 (25%) | 55 of 89 (62%) | 37 for, 7 against |
| Duels, Medium against Medium | 97 of 359 (27%) | 160 of 359 (45%) | 103 for, 41 against |
| Keepfall duels, Hard: Valemark | 119 of 180 (66%) | 117 of 180 (65%) | |
| Keepfall duels, Hard: the Stormriders | 89 of 180 (49%) | 93 of 180 (52%) | |
| Keepfall duels, Hard: Solari | 79 of 180 (44%) | 77 of 180 (43%) | |
| Keepfall duels, Hard: Thornwood | 73 of 180 (41%) | 73 of 180 (41%) | |

(These are the figures of round three as it was played. Round five plays the same ladders again with a mistake in the bots mended, and what stands is there.)

- **The Stormriders are in the field now.** In duels three factions are at 47 in a hundred and the Solari League at 59. In 2v2s the four are 45 to 55 where they were 41 to 59, and the pair that lost two games in three, the Stormriders beside Valemark, wins two in five. On maps of their own the Stormriders won 44 duels in a hundred and 46 2v2s (round two), which is what the old maps say with all four in play.
- **The 4v4 needed it most.** Four Stormriders won 31 games of 174 against four of another faction, fewer than in a duel or a 2v2, and they win 71 of 161 with the change: 20 of 54 against the Solari League, 23 of 53 against Thornwood and 28 of 54 against Valemark. More 4v4s go the whole hour undecided now (31 of 192, where it was 18), as even matches do.
- **The other pair would have been wrong.** The farms with the cavalry's health looked the nearer to level in duels and 2v2s, and in the 4v4 they won 55 games of 89. Which of the two grows with the size of the match was not asked (in round one the farms alone gave 14 duels in a hundred and 19 2v2s). The villagers' pace with the lancers' price brought the Stormriders to the same place in all three sizes, 44, 46 and 44 in a hundred, and it is the default match that has to come out level.
- **Medium bots say the same** as Hard ones: 27 duels in a hundred as they were and 45 with the change.
- **Keepfall is hardly touched, and it is not level.** There a keep musters a soldier in the time its price says (`musterTime()` in `src/sim/keepfall.ts`), so a cheaper lancer is one that comes sooner. That moved four duels of 180 their way, and there are no villagers to walk faster. But the ladder that asked it is the first of any size to set Keepfall's factions against each other (the first pass played twelve games), and Valemark wins two duels in three there. Its infantry has 15 in a hundred more health in a mode that is nothing but fights, where the Solari League's three bonuses are for gold, the price of technologies and the time an age takes, none of which Keepfall has. Nothing was changed for it here.

**Round four: the game as built, and a question about the bots** (2,520 games). The pair went into `FACTIONS`, and the game as built played five ladders of rounds two and three again. All 1,800 games ended on the hash they had ended on as a trial, so what was built is what was measured.

Two ladders more asked something that the cheaper lancer had raised. A bot weighs armies by what their soldiers cost: its own against the enemy's before it marches (`Level.judge`) and to know whether it is pressed, and the kinds in the enemy's army against each other to know what to answer. It counted what the owner had paid. The Stormriders pay a quarter less for an outrider and now a tenth less for a lancer, and both fight as anybody's do. So every bot took an army of Stormriders for less than it was, the Stormriders' own bot too. A switch in `think()` (`try=baseworth`) made a soldier count there for the price of its kind:

| Hard against Hard, the Stormriders against the other three | Duels won (seed 25000) | 2v2s won (seed 25500) |
|---|---|---|
| A soldier counts for what its owner paid | 159 of 360 (44%) | 159 of 343 (46%) |
| In `think()`, for the price of its kind | 125 of 360 (35%) | 159 of 347 (46%) |
| Changed hands | 51 for, 85 against | 78 for, 75 against |

- **Where a bot weighs two armies, the old count was worth nine duels in a hundred to the Stormriders.** With the switch they won 43, 50 and 32 duels of 120 against the Solari League, Thornwood and Valemark, where they had won 54, 54 and 51. The code says how, though the matches were not taken apart further: an enemy that took their army for less than it was marched on it sooner than its own rule allows and added fewer spearmen than their riders called for. In 2v2s it changed nothing that 360 games can show; why not was not asked.
- **It was the bots' mistake, whichever way it cut.** An army is as strong as its soldiers, not as its bill, and a count that takes a discount for a weakness is wrong about every faction that will ever have one.

**What a bot takes a soldier for now.** `worthOf()` in `src/sim/ai_worth.ts`: the price of the soldier's kind in `UNITS`, whoever leads it. The switch in `think()` was one of seven places that counted the owner's price, and the rule is in all of them now: `think()`; the bots of Keepfall, in their fights and in the shares of the army they muster; the enemy a bot finds at a waystone in a Concord match; the sides round its hero and round its outrider; and the enemy at a camp and at the beast's lair, with the party a team has there. Two things are still read from the owner's numbers, and should be. What a party would lose to a camp's guards or to the beast, which those two estimates set against what the job pays: a soldier that was cheaper to buy is cheaper to lose (`paid()` in `ai_camps.ts` and `ai_beast.ts`). And a hero, which nobody buys: its price in its player's numbers is the worth of its level. The change in `think()` alone replays the trial (four duels, hash for hash). A match without a Stormrider is bit for bit what it was, since nobody else pays less for a soldier: a duel, a 2v2 and a Keepfall duel were replayed.

**Round five: the faction again, between bots that count the price of the kind** (3,528 games). Everything above was played by bots with the old count, so the ladders that the choice stands on were played again with the game as it is: the Stormriders against each of the others in duels, 2v2s and 4v4s and between Medium bots, the four factions against each other in duels and 2v2s, and Keepfall. Beside them, on the same maps, the Stormriders as they were before their two bonuses (`try=oldriders`, a trial that takes the two out again; on the old bots it replays the old faction's duels hash for hash).

The Stormriders against each of the other three. The last column is the same ladder as the old bots played it (rounds two and three):

| Hard against Hard unless said | As they were | With the two bonuses | Changed hands | With the old count: as they were, with the two |
|---|---|---|---|---|
| Duels (seed 25000) | 91 of 359 (25%) | 151 of 360 (42%) | 101 for, 42 against | 87 of 359, 159 of 360 |
| 2v2s (seed 25500) | 70 of 340 (21%) | 174 of 345 (50%) | 126 for, 29 against | 82 of 350, 159 of 343 |
| 4v4s (seed 26000) | 14 of 89 (16%) | 29 of 83 (35%) | 24 for, 8 against | 22 of 87, 38 of 84 |
| 4v4s (seed 26100) | not played | 36 of 80 (45%) | | 9 of 87, 33 of 77 |
| The 4v4 on both | | 65 of 163 (40%) | | 31 of 174, 71 of 161 |
| Duels, Medium against Medium (seed 27000) | not played | 169 of 359 (47%) | | 97 of 359, 160 of 359 |

With the two bonuses they won 52, 56 and 43 duels of 120 against the Solari League, Thornwood and Valemark, 58 of 114, 53 of 114 and 63 of 117 2v2s, and 22 of 56, 21 of 55 and 22 of 52 4v4s.

Duels with all four (seed 23500), 358 of 360 decided. The row beat the column:

| | Solari | Thornwood | Valemark | Stormriders | All | In round three |
|---|---|---|---|---|---|---|
| Solari | | 38 of 60 | 34 of 60 | 36 of 59 | 108 of 179 (60%) | 106 of 180 |
| Thornwood | 22 of 60 | | 36 of 60 | 36 of 60 | 94 of 180 (52%) | 85 of 180 |
| Valemark | 26 of 60 | 24 of 60 | | 28 of 59 | 78 of 179 (44%) | 85 of 180 |
| Stormriders | 23 of 59 | 24 of 60 | 31 of 59 | | 78 of 178 (44%) | 84 of 180 |

2v2s with all four, 720 games on 360 maps (seeds 22000 and 22200), and Keepfall duels, every pairing (seed 26500):

| A faction's share of the games it was in | Thornwood | Solari | Valemark | Stormriders |
|---|---|---|---|---|
| 2v2s, Hard | 359 of 690 (52%) | 369 of 686 (54%) | 317 of 686 (46%) | 327 of 682 (48%) |
| The same in round three | 372 of 692 (54%) | 375 of 683 (55%) | 317 of 701 (45%) | 320 of 692 (46%) |
| Keepfall duels, Hard | 72 of 180 (40%) | 81 of 180 (45%) | 117 of 180 (65%) | 90 of 180 (50%) |
| The same in round three | 73 of 180 (41%) | 77 of 180 (43%) | 117 of 180 (65%) | 93 of 180 (52%) |

| 2v2s, won by the side named first | Round five | Round three |
|---|---|---|
| Thornwood against the Stormriders, the same partner beside both | 125 of 228 (55%) | 134 of 229 (59%) |
| Solari against Valemark, the same partner beside both | 136 of 230 (59%) | 133 of 234 (57%) |
| Thornwood and Solari against the Stormriders and Valemark | 61 of 114 (54%) | 69 of 114 (61%) |
| Thornwood and Valemark against Solari and the Stormriders | 56 of 114 (49%) | 52 of 115 (45%) |

- **The faction stands where the first three rounds put it.** Between bots that count the price of the kind the Stormriders win 42 duels in a hundred against the other three, 50 2v2s and 40 4v4s; the same ladders gave 44, 46 and 44 with the old count. None of them moved by more than chance does: 72 duels changed hands for the Stormriders and 80 against, 77 2v2s and 62, 26 4v4s and 30, and between Medium bots 77 duels and 67. Nor did the faction as it was: 51 duels for and 48 against, 36 2v2s and 49, 7 4v4s and 14. So what rounds one to three compared holds, and the choice with it.
- **The old count had helped the Stormriders in one place and cost them in the others.** The switch of round four was in `think()` alone and took nine duels in a hundred from them. The rule in all seven places gives seven of the nine back: 151 duels where the switch gave 125, with 47 changed hands for them and 21 against (94 of the 360 were the same game to the last tick). In the other places the count is another question: a Stormrider's outrider weighed against an enemy's, which it took itself for three quarters of; its party at the lair against a rival's; the riders an enemy finds standing at its camp. Which of the three gave what was not asked. In 24 duels played with one of them at a time beside `think()`, the outrider's count changed 10 games, the beast's 9 and the camps' 6.
- **What the two bonuses are worth is plainer now:** between these bots they take the Stormriders from 25 duels in a hundred to 42, from 21 2v2s to 50 and, on the one set of maps that was asked, from 16 4v4s to 35.
- **The four in duels:** the Solari League 60 in a hundred, Thornwood 52, Valemark and the Stormriders 44 each. The pairings with a Stormrider in them moved by two to nine games of 60 either way against round three, which is what 60 games do.
- **The four in 2v2s** are 46 to 54 in a hundred, where they were 41 to 59 before the Stormriders' bonuses, and two Stormriders against two of another faction win as often as they lose.
- **The 4v4 is the least sure.** 65 games of 163, on two sets of 48 maps that say 35 and 45 in a hundred. It is the default match, and it is where the faction stands lowest; a set of 48 maps is good to ten in a hundred either way at best, so it wants more maps before anything is changed for it.
- **Keepfall is where it was,** though its bots count the new way too: Valemark 65 in a hundred, the Stormriders 50, the Solari League 45 and Thornwood 40.

**What was changed.** Two things.

*The faction.* `FACTIONS.stormriders` in `src/sim/defs.ts` has two effects more, and its three lines for the player read "Cavalry +5% speed, Stables build 40% faster", "Outriders cost 25% less, Lancers 10% less" and "Villagers walk 10% faster". A lancer costs a Stormrider 54 food and 68 gold where it costs 60 and 75, and a villager walks 1.375 tiles a second where it walks 1.25. (Since pull request 28 the line reads "Lancers 13% less" and the price is 52 food and 65 gold.) Nothing they had was taken away, no other faction was touched and no unit's own numbers were. `tests/factions.test.ts` is new: every faction's lines stand there beside the numbers they speak of, and at every age the numbers that differ from a player without a faction have to be exactly those, so a line and its bonus can no longer drift apart unseen.

*The bots.* A soldier counts for the price of its kind wherever a bot weighs a strength (`src/sim/ai_worth.ts`, above). `tests/army_bots.test.ts` holds it three ways. A Hard bot plays six minutes against a seat that nobody plays, in whose town ten outriders stand: the Stormriders' in one game and Valemark's in the other, and the two have to be the same game (with the old count they parted after three minutes). A hero counts for the worth of its level. And the test reads the bots' source: the owner's price of a soldier on the map may be read in the two estimates of a loss and for a hero, and nowhere else.

The trials are out of `scripts/trials.ts` again, and the switch out of `think()`.

**Every match with a Stormrider in it is another match,** twice over, and a match without one is bit for bit the match it was: a duel between Valemark and Thornwood ends on 2228741084 before and after both changes, and so does a 2v2 without a Stormrider on 2884744603. The faction's change as built plays the games of its trial: eight games (four duels, two 2v2s and two Keepfall 2v2s) ended on the same hashes with `try=vilspeed,ridercost` on the old table and without it on the new one, and then all 1,800 of round four. The reference games, each played twice with the same hash and no error inside the simulation (bots of a `bench.ts` game take the four factions in turn, so all but the Keepfall duel have a Stormrider):

| Game | Ended on, as it was | With the two bonuses | Ends on now |
|---|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 1182409398 | 2422996813 | 722535991 |
| The same with `camps=0` | 4072107661 | 3073131331 | 1479554180 |
| The same with `wilds=0 camps=0` | 4014058658 | 3362141688 | 2349867539 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 4121472216 | 2700179757 | 3075385109 |
| The 2v2 with `heroes=1` | 2824526730 | 185600101 | 1706023821 |
| The 4v4 with `heroes=1` | 1057575902 | 2898493307 | 3397943468 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | 112236060 | 112236060 | 112236060 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | 4008579640 | 3432023025 | 2199174652 |

**Left open.**

- *The top.* The Solari League wins 60 duels in a hundred and 54 2v2s, and Thornwood 52 of each, with Valemark and the Stormriders at 44 in duels and 46 to 48 in 2v2s. It is the same question for both ends: bring two down a little or two up a little. One bonus at a time, as here, will say which of the Solari League's three carries it. ([The Solari League](#the-solari-league) is what came of that.)
- *The 4v4.* Four Stormriders win 40 games in a hundred against four of another faction, from two sets of maps that say 35 and 45. More maps first.
- *Keepfall's factions.* Valemark wins 65 duels in a hundred there, and Thornwood 40. The mode needs bonuses of its own, or none. *Since done:* none ([Keepfall's factions and armies](#keepfalls-factions-and-armies)).
- *People.* All of this is bots against bots. Speed, the cheap outrider and villagers that get away from a raid on foot are worth more to a person than to a bot, which is why the Stormriders were left a little under level; whether that is the right amount, only matches between people can say.
- *Where the old count cost the Stormriders.* Their outrider, their party at the lair or the riders at an enemy's camp: the three were not told apart (round five).
- *A set of maps has a lean of its own, in the 4v4 too.* As they were, four Stormriders won 22 games of 87 on the 48 maps from seed 26000 and 9 of 87 on the 48 from 26100 (with the old count), and with their bonuses they win 29 of 83 on the one and 36 of 80 on the other.
- *Brutal bots,* whose armies were not level then ([The armies between Brutal bots](#the-armies-between-brutal-bots) is what came of that), were not asked.

**Seeds used here:** 24000 and 25000 (180 maps each, duels), 24500 and 25500 (180 maps each, 2v2), 26000 and 26100 (48 maps each, 4v4), 26500 (180 maps, Keepfall duels), 27000 (180 maps, Medium duels), and again 23500, 22000 and 22200. Rounds four and five played no new maps.

## The armies between Brutal bots

9 December 2026, pull request 25: the second thing [The armies](#the-armies) left open. Between Brutal bots the three armies were in an order: with every bot of a side given its army, infantry won 29 of 113 2v2s against archers and 36 of 115 against riders, and archers won 69 of 101 against riders. Between Hard bots and between Medium ones the same three are level. What was wrong was one habit of that level: every shooter a Brutal bot had stepped back from a blade between two shots, however many it had. A Brutal bot now does that only while it has a handful of shooters, and with that the three stand between Brutal bots nearly as they stand between Hard ones. Over 192 maps infantry wins 44 2v2s in a hundred against archers, where it was 26, and archers win 56 against riders, where it was 65; in 4v4s all three pairings are where Hard bots have them. One pairing is still short: in 2v2s infantry wins 40 in a hundred against riders, where it was 31 and where Hard bots have 50, and that is not this habit's doing. No plan, no unit and no faction was changed.

**What a shooter that steps back is worth.** An archer or a skirmisher stands still to shoot, and then it has nearly two seconds before its next shot is due. A Brutal bot's shooter spends them walking away from the nearest blade and turns back in time to shoot again (`kiteRanged()` in `src/sim/ai.ts`). It loses no shot by it. A shooter walks as fast as a spearman and faster than a sword, so the blade behind it gains only the half second the shooter stands, and is shot at all the way. `scripts/arena.ts duel archer militia age=2 techs=all` sets one kind against another at equal cost, and `microA=bot` gives the first side that habit. What was left of the winner, of what it had cost:

| At equal cost, Citadel Age, every upgrade | Shooters that stand | Shooters that step back |
|---|---|---|
| 17 archers against 17 swords | archers, 35 in a hundred | archers, 100: not one was touched |
| 17 archers against 22 spearmen | archers, 59 | archers, 97 |
| 20 skirmishers against 17 swords | swords, 74 | skirmishers, 58 |
| 20 skirmishers against 22 spearmen | spearmen, 36 | skirmishers, 70 |
| 17 archers against 9 lancers | lancers, 80 | lancers, 65 |
| 20 skirmishers against 9 lancers | lancers, 93 | lancers, 91 |

So a soldier on foot never catches a shooter that steps back, and two fights that the swords and spears win are turned round: skirmishers, the cheap answer to archers that every blade is meant to beat, beat them both. Riders catch a shooter all the same. That is hit and run, and it is meant to be in the game: it is the archer's craft in this genre, and a player who leads a group of archers that way has earned what it brings ([DESIGN_RESEARCH.md](DESIGN_RESEARCH.md)). But a player leads a group that way. A Brutal bot did it with every shooter it had, forty of them by the thirtieth minute in the archers' army, each in the tick it was due.

**The rounds.** Three rounds of trials on GitHub, 4,552 games and no error inside the simulation: thirty-five ladders of 128 2v2s between Brutal bots, on the first 64 maps of `seed=18000` from both seats (the maps the earlier Brutal ladders were played on) with every bot of a side given its army, and one ladder of 72 against Hard bots. Each trial was a switch in the bots' code or a number in a table (`scripts/trials.ts`). Won by the army named first, of the games decided within the hour:

| Trial | What a Brutal bot's shooters do | Infantry against archers | Infantry against riders | Archers against riders |
|---|---|---|---|---|
| | As it was: every one of them steps back | 29 of 113 | 36 of 115 | 69 of 101 |
| `nokite` | They stand and shoot, as a Hard bot's do | 56 of 110 | 51 of 116 | 60 of 114 |
| `near` | They step back only from a blade within a tile and a half | 36 of 117 | 44 of 119 | 71 of 118 |
| `dive` | As it was, and the bot's riders go for the enemy's shooters and engines within six tiles | 38 of 111 | 54 of 111 | 64 of 99 |
| `hands4` | At most four of a bot's shooters are stepping back at one time, those a blade is nearest to | 38 of 114 | 51 of 121 | 66 of 112 |
| `hands8` | At most eight | 38 of 116 | 36 of 117 | 64 of 110 |
| `hands12` | At most twelve | 38 of 118 | 37 of 119 | 57 of 105 |
| `few6` | They step back only while the bot has no more than six shooters | 57 of 115 | 57 of 122 | 67 of 117 |
| `few12` | No more than twelve | 56 of 116 | 54 of 119 | 62 of 110 |
| `few20` | No more than twenty | 56 of 113 | 54 of 116 | 61 of 106 |
| `few30` | No more than thirty | 55 of 115 | 48 of 117 | 63 of 107 |

- **It was nearly all of it.** With shooters that stand, the three armies are between Brutal bots about where they are between Hard ones: 51, 44 and 53 games in a hundred on these maps, where it was 26, 31 and 68 and where Hard bots have 45, 50 and 55. What is left is infantry against riders, which the confirmation below puts at 40 over three times as many maps.
- **It is the blow that is never taken, not the volleys on the way.** A shooter that steps back only once a blade is nearly upon it (`near`) keeps most of what the habit was worth: 31, 37 and 60. With every shooter stepping back, the archers' side lost 77,100 resources' worth of soldiers a game against the infantry, and with none 88,600, while the infantry side lost 93,100 either way. The habit did not kill more. It kept the bot's own shooters alive.
- **A few at a time is the same thing.** A player's hands are not on forty archers at once, so the first way to give a bot a player's hands was to let only so many shooters be on a step at one time, those a blade was nearest to (`hands4`, `hands8`, `hands12`). Infantry against archers did not move: 38 games of 114, of 116 and of 118. The shooters a blade gets to are few at any moment, and they were the ones that stepped back. A rule that leaves the bot the steps that count leaves it everything.
- **Riders that go for shooters make a bot no better.** With `dive` a Brutal bot's lancers and outriders turned from whatever they had come upon to the nearest enemy shooter or engine, which is what a player does with riders. It brought the infantry up against the riders' army (54 of 111) because that army's riders rode into the infantry's spears on their way to its skirmishers. With both sides the riders' army and only side A diving, side A won 42 games of 111; with both the infantry army, 63 of 116. It was dropped.
- **A handful.** The other way to give a bot a player's hands is to let it do with a group what a player does with a group, and no more: while a bot has only a few shooters it steps back with all of them, and a longer line stands and shoots (`few6` to `few30`). That gives the same at six, at twelve and at twenty (50, 47 and 57; 48, 45 and 56; 50, 47 and 58), which is what shooters that never step back give, and at thirty the infantry begins to slip against the riders (41). The armies that decide a match between Brutal bots are far past any of these numbers, which is why the number hardly matters: in six 2v2s on new maps, a bot of the archers' army first had more than twelve shooters at minute 20.4 on average and one of the infantry army at minute 22.7, and at minute 25 they had 38 and 24.

**What was changed.** `Level.handful` in `src/sim/ai.ts`, twelve for Brutal: a bot steps back with its shooters only while it has no more archers and skirmishers than that (`shooters()`: engines and heroes are not counted). `kiteRanged()` takes the number. No archer or skirmisher sets out on a new step while the bot has more, and one that is on a step is still turned back when its shot is due, so none is left walking off. A hero that shoots, the Farshot, is not one of the line: it steps back from a blade however many shooters its bot has, as it always did, because a hero is one unit for a player's hand. Twelve is a group that a player leads by hand, and the middle of the three numbers that gave the same. The code as built plays the games of its trial: the 128 games of infantry against archers with `try=few12` ended on the same 128 hashes without it (the first line of the confirmation), and four games with every shooter stepping back again (`try=allstep`, a number in the table of levels) ended on the hashes they had on `main`. The hero's exemption was written after that round. A match without heroes cannot tell, because the function returns before it looks for a hero: the reference game below ends on the same hash with it and without, and the last request (`scripts/ladder-request.txt`) played 200 games of the confirmation again on the code as it is, the 128 of infantry against archers on the first 64 new maps and the 72 of Brutal against Hard: every one ended on the hash it had ended on.

So a Brutal bot still hits and runs where a player would: with the handful of archers it has in the first twenty minutes, which is when it meets a rush of swords, and again with what is left of a line that has been worn down. `tests/micro_bots.test.ts` is new and holds both halves: a handful steps back and is not caught (eight archers beat eight swords with eight left, ten skirmishers beat the twelve spearmen they lose to standing, four lancers catch eight archers all the same), a line of eighteen stands and the blades get their blows in, a line worn down to a handful steps back with what is left, a shooter on its step when reinforcements arrive is still turned back, a Farshot behind a line that stands still steps back, and a Hard bot never steps back at all. `scripts/arena.ts` and the balance tests ask what the habit itself is worth, so there `microA=bot` has no limit.

**The confirmation.** One more round with the rule built in, 1,640 games and no error inside the simulation: the three pairings on 128 maps that nothing had been played on (`seed=28000`, from both seats), the same as it was on the first 64 of them (`try=allstep`), the three in 4v4s on the 36 maps the Hard bots' 4v4s were played on (`seed=23000`), and Brutal against Hard. Won by the army named first, of the games decided within the hour:

| 2v2s between Brutal bots | Infantry against archers | Infantry against riders | Archers against riders |
|---|---|---|---|
| The old maps (64), as it was | 29 of 113 | 36 of 115 | 69 of 101 |
| The old maps, now | 56 of 116 | 54 of 119 | 62 of 110 |
| The new maps, the first 64, as it was | 29 of 113 | 38 of 120 | 67 of 107 |
| The new maps, the first 64, now | 42 of 114 | 45 of 116 | 61 of 111 |
| The new maps, the other 64, now | 57 of 119 | 42 of 118 | 57 of 103 |
| **As it was, 128 maps** | **58 of 226 (26%)** | **74 of 235 (31%)** | **136 of 208 (65%)** |
| **Now, 192 maps** | **155 of 349 (44%)** | **141 of 353 (40%)** | **180 of 324 (56%)** |
| Between Hard bots ([The armies](#the-armies)) | 273 of 611 (45%) | 309 of 616 (50%) | 335 of 609 (55%) |

| 4v4s between Brutal bots, 36 maps | Infantry against archers | Infantry against riders | Archers against riders |
|---|---|---|---|
| As it was | 11 of 54 (20%) | | |
| Now | 25 of 47 (53%) | 32 of 54 (59%) | 34 of 55 (62%) |
| Between Hard bots, the same maps | 28 of 60 (47%) | 36 of 65 (55%) | 34 of 60 (57%) |

- **Two pairings are where Hard bots have them.** Infantry against archers, 44 in a hundred where Hard bots have 45, and archers against riders, 56 where they have 55. On the 64 new maps that were played both ways, 21 games went from the archers' army to the infantry and 11 the other way; of archers against riders, 19 went to the riders and 11 to the archers.
- **In 4v4s, the default size, all three are.** Infantry against archers went from 20 in a hundred to 53 (14 games changed hands for the infantry and 2 against), and the other two are at 59 and 62 where Hard bots have 55 and 57. Thirty-six maps are good to ten in a hundred either way, so that is the same.
- **Infantry against riders in 2v2s is not level: 40 in a hundred.** It is the pairing the habit had least to do with, since a rider catches a shooter that steps back: on the 64 maps played both ways 16 games went to the infantry and 9 to the riders. And it is not the handful that is left of the habit: on the old maps the infantry won 51 games of 116 against the riders with no shooter of either side stepping back at all (`nokite`), and 54 of 119 with the handful. So between Brutal bots something else holds the infantry down against riders in a 2v2 that does not between Hard bots, where it is 50, nor in a 4v4. It is the first thing under "Left open".
- **Sixty-four maps were too few to call it level.** On the old maps the rule gave 48, 45 and 56, which reads as level. The infantry's share against archers on the three sets of 64 maps was 48, 37 and 48. All 192 say 44, 40 and 56.
- **The killing.** On the new maps the archers' side now loses 84,400 resources' worth of soldiers a game to the infantry where it lost 76,400, and the infantry's side 88,600 where it lost 92,000. The archers that the blades now reach are the difference.
- **Brutal is still well above Hard:** 60 games of 69, where it was 66 of 71 with every shooter stepping back and 59 of 71 with none.
- **Length.** Matches are as long as they were: 46 minutes on average for infantry against archers in a 2v2, either way, and of the 2v2s on the new maps 87 of 768 were undecided at the hour, where it was 44 of 384. In 4v4s between Brutal bots a quarter to a third are (25, 18 and 17 of 72; 18 as it was).
- **Seats.** In the three trial ladders on the old maps the first seats had won 191 games of 345. On the new maps they won 330 of 681, and by map there is no lean (z of 0.3, -1.4 and -0.3 for the three ladders): it was the 64 maps'.

**What stayed.** Only Brutal bots hit and run, so a match without one is bit for bit the match it was: the eight reference games of [The Stormriders](#the-stormriders), which are played by Hard and Medium bots, end on the hashes in that table, each played twice again here with no error inside the simulation. A match with a Brutal bot is another match from the minute one of them has more than twelve shooters, in Keepfall too, where the same habit runs. Two reference games for that level, without heroes and with them, each played twice on each version with no error inside the simulation:

| Game | Ended on, as it was | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 4,4,4,4 teams=2v2` | 1378238129 | 769760677 |
| The same with `heroes=1` (a Farshot is one of the four) | 1196848383 | 808362890 |

**For the next ladder.**

- *Sixty-four maps from both seats are not enough to say that two armies are level.* The three sets of 64 here gave 48, 37 and 48 for one pairing, and the first set alone read as level for all three. They were enough to find the cause, which moved a pairing by 25 in a hundred. For "level", play 128 maps or more, and new ones.
- *A controlled fight could not have said this either way.* Twelve archers that step back beat twelve swords without a loss, so in the arena the handful looks like most of the habit. In a match it is nearly none of it, because by the time armies decide a match no bot has a handful. And the arena's fight of two planned armies (`arena.ts armies infantry@4800 archers@4800 age=2 techs=all counters=1`, then with `microB=bot`) said that stepping back made the archers' army worse: it kept 42 in a hundred of what it had cost standing and 10 stepping back, and lost one of the two fights, where in matches the habit was worth 25 games in a hundred. Half the killing in that fight is the catapults', which is not how a match goes.
- *Ask what a change is worth to the side that makes it.* Riders that went for shooters looked like the missing answer, and one ladder said so: it brought the infantry level with the riders. The ladder with the change on one side of a mirror said that it makes a bot of the riders' army worse, which is why the first ladder had moved.
- *A rule that spares a few can be the whole of a lean.* At most four shooters stepping back at a time, of forty, kept everything, because the four were the ones under a blade. Which soldiers a rule touches matters more than how many.

**Left open.**

- **Infantry against riders between Brutal bots in 2v2s:** 141 games of 353, 40 in a hundred, where Hard bots have 50 and Brutal bots in 4v4s 59. Stepping back is not it (above). What else sets Brutal apart from Hard is in its row of `LEVELS`: a larger economy (90 villagers for 68, and more halls), a larger army that sets out sooner and more buildings to train it from, an army that sets out only when it is worth a quarter more than the enemy's (`judge`), and one that is called home when the enemy at its base is worth half as much again as the defenders there (`recall`), a walk that riders make in two thirds of the time swords need. Each is a number, so each can be a trial (`apply: () => { LEVELS[4].recall = 0; }`), played on the 128 maps of `seed=28000` beside the 87 games of 234 that the game has there. ([Brutal's infantry against riders](#brutals-infantry-against-riders) played them.)
- **Keepfall's Brutal bots** were never measured, before or after. A keep musters soldiers free, so a bot there has more than a handful of shooters within minutes, and its shooters now stand for most of a match.
- **What a person meets.** A Brutal bot's line of archers can now be caught by swords and spears, where it never could. That makes Brutal a little easier to play against with an army on foot, and whether it is still the level it should be for a person has to be seen.
- **A group, not a count.** A player would hit and run with a dozen archers on one flank whatever stood elsewhere. The bot counts every shooter it has, wherever they are.
- **The archers' army is a little ahead** of the riders' between Brutal bots as between Hard ones, 56 games in a hundred and 55.

**Seeds used here:** 18000 again (the first 64 maps, 2v2), 28000 (128 maps, 2v2), 23000 again (36 maps, 4v4), 22500 again (Brutal against Hard), and 28200 to 28205 for the six games played on one machine.

## The Solari League

With the Stormriders in the field, one faction was still ahead of the rest: the Solari League won 60 duels in a hundred between Hard bots and 54 2v2s ([The Stormriders](#the-stormriders), "Left open"). This section is what was asked about it, what the matches said and what was changed (pull request 26): 10,080 games in four rounds on GitHub, none with an error inside the simulation. Seven more ladders of the same rounds asked about the armies of Brutal bots, and the [next section](#brutals-infantry-against-riders) has them.

**In short.** As it was, a side of the League won 54 duels in a hundred against a side of each other faction between Hard bots, 56 2v2s and 59 4v4s, and 57 duels between Medium bots. Two of its three bonuses carry that, the gold and the cheaper technologies, each worth about ten duels in a hundred; the faster ages are worth three. Its gold bonus is +10% now, where it was +15%. With that the League wins 51 duels in a hundred, 51 2v2s and 52 4v4s, and 51 duels between Medium bots. The last round asked the default match of every faction for the first time, four of it against four of each other: Thornwood wins 57 games in a hundred there, the League 54, Valemark 48 and the Stormriders 40. So the League is where it should be, and the two ends of the field are the next question.

**How it was measured.** As the Stormriders were: `scripts/ladder.ts fa=solari fb=cycle` gives side A the League in every game and side B each of the other factions in turn, a candidate is a trial (`scripts/trials.ts`) that changes `FACTIONS.solari` before any game starts, and it is played on the maps of the game without it. "Changed hands" are the games the League won with the change and lost without it, against those the other way round, on the same map from the same seats.

**Round one: one bonus out at a time** (duels on seed 29000 and 2v2s on 29500, 180 maps each that nothing had been played on; 2,880 games).

| Hard against Hard | Duels won | Changed hands | 2v2s won | Changed hands |
|---|---|---|---|---|
| The League as it was | 197 of 359 (55%) | | 188 of 345 (54%) | |
| No gold bonus (`nogold`) | 161 of 359 (45%) | 60 for, 97 against | 140 of 338 (41%) | 52 for, 96 against |
| Technologies at their full price (`notech`) | 157 of 360 (44%) | 58 for, 98 against | 126 of 344 (37%) | 43 for, 99 against |
| Ages at everybody's pace (`noage`) | 187 of 358 (52%) | 73 for, 81 against | 163 of 347 (47%) | 57 for, 86 against |

- **The League was ahead of each of the three,** not of one: it won 70 duels of 120 against the Stormriders, 63 of 119 against Thornwood and 64 of 120 against Valemark, and 63 2v2s of 114, 58 of 117 and 67 of 114.
- **The gold and the technologies carry it.** Without either the League is behind the others: 45 and 44 duels in a hundred, 41 and 37 2v2s. Each is worth about ten duels in a hundred and 13 to 18 2v2s.
- **The faster ages are worth three duels in a hundred,** which 360 duels cannot tell from nothing (73 changed hands for, 81 against), and seven 2v2s. With them the League reaches the Banner Age at minute 7.1, the Citadel Age at 12.9 and the Crown Age at 20.3, and without them at 7.3, 13.2 and 20.9.
- **A whole bonus is too much to take.** Without either of the two the League is as far under level as it was over, or further. So the next round asked for a third of one.

**Round two: a third off** (the same maps, and for the 4v4 the 48 maps from seed 29900; 2,448 games).

| Hard against Hard | Duels won | Changed hands | 2v2s won | Changed hands | 4v4s won | Changed hands |
|---|---|---|---|---|---|---|
| The League as it was | 197 of 359 (55%) | | 188 of 345 (54%) | | 45 of 83 (54%) | |
| Gold mining +10% (`gold10`) | 184 of 360 (51%) | 72 for, 85 against | 164 of 342 (48%) | 57 for, 77 against | 42 of 83 (51%) | 11 for, 19 against |
| Technologies 10% cheaper, where it is 15% (`tech10`) | 176 of 359 (49%) | 67 for, 87 against | 178 of 343 (52%) | 59 for, 67 against | 44 of 77 (57%) | 13 for, 9 against |
| Both | 164 of 360 (46%) | 59 for, 92 against | 149 of 352 (42%) | 52 for, 95 against | not played | |

- **Either one brings the League level, and both together take it under** (46 duels in a hundred and 42 2v2s).
- **The gold gave the same answer at all three sizes:** 51, 48 and 51 in a hundred. The technologies gave 49 and 52, and 57 in the 4v4, on 77 games that say little either way.

**The choice: the gold, at +10%.**

- *It was level in a duel, a 2v2 and a 4v4.* The Stormriders' work had a pair of bonuses that was level in duels and 2v2s and won 62 4v4s in a hundred, and the 4v4 is the default match. So a candidate is asked at all three sizes before it is chosen. On 48 maps the gold came out at 51 4v4s in a hundred and the discount at 57: too few games to tell the two apart, and the only hint there was. Rounds three and four then asked the gold's 4v4 on four more sets of maps.
- *One number in one line.* The League's three lines for the player read "Gold mining +10%", "Technologies cost 15% less" and "Advancing an age is 15% faster". The smiths that money buys and the timing of the ages, which are what the League is about, are what they were.
- *Nothing else moves.* No other faction's numbers were touched and no unit's, so every match without the League is the match it was.

**Round three: the confirmation** (3,264 games), with the bonus in `FACTIONS`. The trial's 360 duels were played again by the game as built, and every one ended on the hash it had ended on as a trial. Then the League against the other three on maps that nothing had been played on, in duels, 2v2s and two sets of 4v4s and between Medium bots, the 4v4s and the Medium duels also as the League was (`try=oldgold`, a trial that puts the 15 back), and all four factions on the maps they were last set against each other on. **Round four** (1,488 games) added the League as it was on the new maps of the duels and the 2v2s, by the same trial, and the default match for every faction on two more sets of maps.

The League against each of the other three:

| Hard against Hard unless said | As it was | With gold mining +10% | Changed hands |
|---|---|---|---|
| Duels (seed 29000) | 197 of 359 (55%) | 184 of 360 (51%) | 72 for, 85 against |
| Duels (seed 32000) | 194 of 360 (54%) | 182 of 360 (51%) | 68 for, 80 against |
| 2v2s (seed 29500) | 188 of 345 (54%) | 164 of 342 (48%) | 57 for, 77 against |
| 2v2s (seed 32500) | 195 of 344 (57%) | 190 of 349 (54%) | 61 for, 68 against |
| 4v4s (seed 29900) | 45 of 83 (54%) | 42 of 83 (51%) | 11 for, 19 against |
| 4v4s (seed 33000) | 51 of 85 (60%) | 42 of 83 (51%) | 9 for, 17 against |
| 4v4s (seed 33100) | 49 of 79 (62%) | 43 of 83 (52%) | 15 for, 16 against |
| 4v4s (seed 33200) | not played | 43 of 88 (49%) | |
| 4v4s (seed 33300) | not played | 51 of 85 (60%) | |
| Duels, Medium against Medium (seed 32200) | 204 of 359 (57%) | 183 of 360 (51%) | 64 for, 86 against |
| All the duels between Hard bots | 391 of 719 (54%) | 366 of 720 (51%) | 140 for, 165 against |
| All the 2v2s | 383 of 689 (56%) | 354 of 691 (51%) | 118 for, 145 against |
| The 4v4s on the three sets played both ways | 145 of 247 (59%) | 127 of 249 (51%) | 35 for, 52 against |
| The 4v4s on all five sets | | 221 of 422 (52%) | |

With the bonus at +10% the League won 128 duels of 240 against the Stormriders, 118 of 240 against Thornwood and 120 of 240 against Valemark; 118 2v2s of 227, 106 of 228 and 130 of 236; and 76 4v4s of 139, 68 of 144 and 77 of 139.

Duels with all four (seed 23500, the maps of [The Stormriders](#the-stormriders)), 359 of 360 decided. The row beat the column:

| | Solari | Thornwood | Valemark | Stormriders | All | It was |
|---|---|---|---|---|---|---|
| Solari | | 31 of 60 | 30 of 60 | 38 of 60 | 99 of 180 (55%) | 108 of 179 (60%) |
| Thornwood | 29 of 60 | | 36 of 60 | 36 of 60 | 101 of 180 (56%) | 94 of 180 (52%) |
| Valemark | 30 of 60 | 24 of 60 | | 28 of 59 | 82 of 179 (46%) | 78 of 179 (44%) |
| Stormriders | 22 of 60 | 24 of 60 | 31 of 59 | | 77 of 179 (43%) | 78 of 178 (44%) |

2v2s with all four, 720 games on 360 maps (seeds 22000 and 22200). In these a side is two factions that stand next to each other in the list, so the League is one player of a side:

| A faction's share of the games it was in | Thornwood | Solari | Valemark | Stormriders |
|---|---|---|---|---|
| 2v2s, Hard | 364 of 691 (53%) | 369 of 689 (54%) | 317 of 683 (46%) | 322 of 681 (47%) |
| As it was | 359 of 690 (52%) | 369 of 686 (54%) | 317 of 686 (46%) | 327 of 682 (48%) |

| 2v2s, won by the side named first | Now | As it was |
|---|---|---|
| Thornwood against the Stormriders, the same partner beside both | 125 of 231 (54%) | 125 of 228 (55%) |
| Solari against Valemark, the same partner beside both | 130 of 227 (57%) | 136 of 230 (59%) |
| Thornwood and Solari against the Stormriders and Valemark | 66 of 115 (57%) | 61 of 114 (54%) |
| Thornwood and Valemark against Solari and the Stormriders | 57 of 113 (50%) | 56 of 114 (49%) |

The default match: four of a faction against four of each other faction in turn, on 96 maps that nothing had been played on (seeds 33200 and 33300), 768 games of which 660 were decided. Every game is in two rows of the first table, once for each side.

| 4v4s, Hard, a faction's share of the games it was in | Both sets | Seed 33200 | Seed 33300 |
|---|---|---|---|
| Thornwood | 187 of 327 (57%) | 101 of 163 (62%) | 86 of 164 (52%) |
| Solari | 180 of 332 (54%) | 84 of 168 (50%) | 96 of 164 (59%) |
| Valemark | 161 of 334 (48%) | 78 of 170 (46%) | 83 of 164 (51%) |
| Stormriders | 132 of 327 (40%) | 69 of 163 (42%) | 63 of 164 (38%) |

| 4v4s, won by the four named first | |
|---|---|
| Thornwood against the Stormriders | 72 of 104 (69%) |
| Solari against Valemark | 68 of 110 (62%) |
| Valemark against the Stormriders | 68 of 115 (59%) |
| Thornwood against Valemark | 58 of 109 (53%) |
| Solari against the Stormriders | 55 of 108 (51%) |
| Solari against Thornwood | 57 of 114 (50%) |

- **The League is level with the other three taken together.** 51 duels in a hundred and 51 2v2s, on the maps of the trial and on new ones, 52 4v4s over five sets of maps, and 51 duels between Medium bots. Everywhere it was played both ways it came down: by four duels in a hundred, four 2v2s, eight 4v4s and six duels between Medium bots.
- **The default match is where it stood highest and where it moved most:** 145 games of 247 as it was, 127 of 249 now, on the same three sets of maps. Why there most was not asked. A 4v4 between Hard bots lasts 48 minutes where a duel lasts 35, and gold is what a late army costs.
- **A set of maps has a lean of its own, here too.** The League's five sets of 4v4s say 51, 51, 52, 49 and 60 in a hundred, and its two sets of 2v2s 48 and 54. The second set of 2v2s is the one where it had stood highest as it was, at 57.
- **With all four in duels the League came from 60 to 55 on the maps of seed 23500,** where Thornwood is first now with 56. The 180 duels of that ladder without the League ended on the hashes they had, and so did the 120 2v2s without it: no match was touched that the League is not in.
- **Beside another faction in a 2v2 the change shows less.** Of the 480 2v2s of that ladder with more of the League on one side than on the other, the side with more won 252 of 455 where it had won 255 of 458, with 92 games changed hands for it and 97 against. One player of a side has the smaller bonus there, and 455 games cannot show half of four in a hundred.
- **The League still beats Valemark in team games:** 130 2v2s of 236 and, in the last round, 68 4v4s of 110. Against the other two it wins as often as it loses.
- **The default match is not level, and it is the two ends now.** Four of Thornwood win 57 games in a hundred and four Stormriders 40, and Thornwood beats the Stormriders in 69 4v4s of a hundred. As side A against each of the others in turn, which is the ladder their own section played on two older sets of maps, the Stormriders won 59 games of 161 here and 65 of 163 there: 38 in a hundred on 192 maps. And with the League down a step Thornwood is first in duels with all four as well: the seven duels it gained there are all against the League.

**What was changed.** One number and the line that says it. `FACTIONS.solari` in `src/sim/defs.ts` multiplies gold mining by 1.1, where it was 1.15, and the first of the League's three lines for the player reads "Gold mining +10%". `tests/factions.test.ts` holds the line against the number. The trials are out of `scripts/trials.ts` again.

**What stayed.** A match without the League is bit for bit the match it was: the 300 games of round three that have none ended on the hashes of [The Stormriders](#the-stormriders), round five. Keepfall has no gold, so a Keepfall match is the match it was whoever plays it. The reference games, each played twice with the same hash and no error inside the simulation (bots of a `bench.ts` game take the four factions in turn, so every game here with four players or more has the League in it, and the two Keepfall games end where they did because Keepfall has no gold):

| Game | Ended on, before | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 722535991 | 3011639461 |
| The same with `camps=0` | 1479554180 | 1625630970 |
| The same with `wilds=0 camps=0` | 2349867539 | 695708793 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 3075385109 | 3957104904 |
| The 2v2 with `heroes=1` | 1706023821 | 2481512227 |
| The 4v4 with `heroes=1` | 3397943468 | 3498663059 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | 112236060 | 112236060 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | 2199174652 | 2199174652 |
| `npx tsx scripts/bench.ts 4 30 steppe 7 4,4,4,4 teams=2v2` | 769760677 | 3065967538 |
| The same with `heroes=1` | 808362890 | 2782749112 |

And with the trials out of the tree, the beginnings of three ladders of the last two rounds were played once more on GitHub: 36 duels and 36 2v2s of the League against the other three on the confirmation's new maps, and 12 4v4s of four of Thornwood against four of each other faction. All 84 games ended on the hashes they had.

**Left open.**

- *Thornwood.* First in duels with all four (56 in a hundred on one set of maps) and in the default match (57). In duels and 2v2s it has not been measured as the Stormriders and the League were, a side of it against a side of each other faction (`fa=thornwood fb=cycle`), nor with one bonus out at a time.
- *The Stormriders in the default match.* 40 games in a hundred, and 31 against Thornwood, where they are at 42 to 44 in duels and near level in 2v2s. Their section left them a little under level on purpose, for what speed is worth to a person; in the match that the game is made for it is more than a little.
- *Valemark.* 46 in a hundred in duels and in 2v2s and 48 in the default match, and it loses 62 4v4s in a hundred to the League.
- *The technologies' discount* was the other way to the same place in duels and 2v2s, and its 4v4 was not asked on more than 48 maps.
- *Keepfall's factions* are where they were: the League's change does nothing there. *Since changed:* no faction's bonuses count there ([Keepfall's factions and armies](#keepfalls-factions-and-armies)).
- *People.* All of this is bots against bots, as before.

**Seeds used here:** 29000 and 32000 (180 maps each, duels), 29500 and 32500 (180 maps each, 2v2), 29900, 33000, 33100, 33200 and 33300 (48 maps each, 4v4), 32200 (180 maps, Medium duels), and again 23500, 22000 and 22200.

## Brutal's infantry against riders

[The armies between Brutal bots](#the-armies-between-brutal-bots) left one pairing short: in 2v2s between Brutal bots the infantry army won 40 games in a hundred against the riders' army, where Hard bots have 50, and stepping back was not it. Seven ladders of the first two rounds of [The Solari League](#the-solari-league) asked what is (1,792 games on GitHub, none with an error inside the simulation). Nothing was changed for it, and this section is what they said.

**What was asked.** In a match without heroes and without a Concord countdown, which is every match of these ladders, a Brutal bot is a Hard bot with other numbers in its row of `LEVELS` (`src/sim/ai.ts`), and nothing else sets the two apart: what the two accept at the beast's lair, at a camp and for their outrider is the same. Hit and run is one of those numbers, and the last section measured it. The others fall into four groups, and each group was set to what Hard has, as a trial that writes into Brutal's row before any game starts (`apply: () => { Object.assign(LEVELS[4], { judge: 1 }); }`):

- *The army called home* (`recall`). A Brutal bot calls its army back when the enemy at its base is worth half as much again as the defenders there. A Hard bot never does.
- *The margin before it sets out* (`judge`). A Brutal bot sets out only with an army worth a quarter more than the army of the player it goes for, unless its own is full or it has waited out its patience. A Hard bot sets out with an army worth as much.
- *The economy* (`vils`, `ageVils`, `halls`). 90 villagers where Hard has 68, the Crown Age at 44 villagers for 42, and two Great Halls from the Banner Age and three from the Citadel Age where Hard has one and then two.
- *The army* (`armyFirst`, `armyGrow`, `armyMax`, `firstAttack`, `prod`). A first attack from minute five with 14 soldiers where Hard's is from minute six with 12, waves that grow by 10 for 8 up to 120 for 90, and six buildings of a kind to train from for four.

The pairing was played on the 128 maps of seed 28000 from both seats, where the game has it at 87 games of 234. The last row is Hard bots on the same maps.

| 2v2s, infantry against riders | Infantry won | Changed hands against the game | The same, by map |
|---|---|---|---|
| Brutal as it is | 87 of 234 (37%) | | |
| The army is never called home | 85 of 236 (36%) | 18 for, 25 against | z -0.3 |
| It sets out with an army worth the enemy's | 102 of 238 (43%) | 28 for, 16 against | z +2.0 |
| Hard's economy | 99 of 244 (41%) | 45 for, 39 against | z +1.2 |
| Hard's army | 82 of 219 (37%) | 36 for, 48 against | z -0.5 |
| An army worth the enemy's, and Hard's economy | 113 of 246 (46%) | 52 for, 36 against | z +2.5 |
| All four: a Hard bot that hits and runs with a handful | 107 of 247 (43%) | 60 for, 43 against | z +2.0 |
| Hard bots | 122 of 244 (50%) | 67 for, 42 against | z +3.1 |

"By map" is the count of [Tools](#tools), between two ladders on the same maps: for every map, the games the infantry won there in that ladder less the games it won there as the game is, and the sum of those set against the root of the sum of their squares. Where a row is set against level below, it is the same count within one ladder: the games the infantry won on a map less the games the riders won there.

- **It is the level and not the maps.** On the maps where Brutal's infantry wins 37 games in a hundred, Hard's wins exactly half (by map, z 0.0 for Hard and -3.9 for Brutal).
- **No one number is it.** The margin gave six games in a hundred and the economy three; calling the army home and the size and pace of the army gave nothing that 128 maps can tell from chance.
- **The margin and the economy together give back nine of the thirteen.** With both at Hard's the infantry wins 46 in a hundred, which these maps cannot tell from Hard's 50 (9 games fewer over the same maps, z -0.8) nor from level (z -1.3).
- **All four together give back less than those two** (43 in a hundred), though not by more than chance does: 15 games fewer than Hard bots over the same maps, z -1.4. What is left between that row and the last is hit and run with a handful, which is not it: on the maps of [The armies between Brutal bots](#the-armies-between-brutal-bots) the pairing stood at 44 in a hundred with no shooter stepping back at all and at 45 with the handful.

**How the two would do it** is what the code says, and no match was taken apart to see it. A bot weighs an army by what its soldiers cost (`src/sim/ai_worth.ts`), and a lancer costs 135 where a sword costs 70. So an army of riders is worth nearly twice an army of as many swords. The bot of the riders' army has its quarter more almost as soon as it has an army, and sets out. The bot of the infantry army has it only with more than twice the heads, which it reaches late or never, and mostly sets out when its army is full. A larger economy fills the riders' army with lancers sooner, and gold is what a lancer costs.

**Why nothing was changed.** The margin and the economy are two of the things that set a Brutal bot above a Hard one (Brutal won 60 2v2s of 69 against Hard), and what either is worth there was not asked. A margin of nothing brings this pairing to 43 in a hundred, not to 50, and what it does to the other two pairings, to the 4v4 and to Brutal against Hard was not asked. And a person does not meet the pairing. A person meets a Brutal bot of one army or another, and what the pairing says about that is that the one with riders is the harder of the two in a 2v2.

**For the next ladder.**

- *What a margin is worth to the bot that has it* is the ladder with the change on one side of a mirror (`sa=riders sb=riders`, and so for the other two armies). A number in `LEVELS` is the same for both sides, so that ladder needs a switch in `think()` where `lv.judge` is read (`tryOn('judge1', p.id)`), not a trial that writes into the table.
- *The margin is counted in what soldiers cost, and a cheap army has many heads.* A margin in heads, or one that counts the cap an army can reach, is the other thing to try.

## Keepfall's factions and armies

[The Stormriders](#the-stormriders) measured Keepfall's factions for the first time and left them: Valemark won 65 duels in a hundred there. This section is what was asked about it, what the matches said and what was changed (pull request 27): 18,768 Keepfall games, all but 192 of them between Hard bots: 15,192 on a developer's machine, where a Keepfall duel takes about a second to play, a 2v2 three and a 4v4 ten, and 3,576 on GitHub, none with an error inside the simulation.

**In short.** As the game was, a Valemark bot won two Keepfall duels in three against the other three factions, and a side of Valemark 60 2v2s in a hundred and 56 4v4s. One bonus did it, the health of its infantry, and no smaller value of that bonus was level, because every army opens as swords, and a sword that stands one blow more than another stands an eighth more. So no faction's bonuses count in Keepfall now: every player's keeps muster the same soldiers at the same pace. With the bonuses out, a faction still decided which army its bots fielded, and the three armies were not level there either: the riders' army won two team games in three against each of the other two. So a Keepfall bot draws its army without a look at its faction, and the two armies that lost were given what the riders' army had: outriders in the Banner Age, and lancers for two fifths of their value or more from the Citadel Age. On 504 maps that nothing had been played on, where the armies as they were and as they are played the same maps, the archers' army and the riders' are level in team games now: the archers' wins 52 2v2s in a hundred and 48 4v4s, where it won 36 and 31. The infantry army is still the weakest of the three, by less than it was: 45 and 44 2v2s in a hundred against the other two and 39 and 40 4v4s, where it won 33 and 36, and 25 and 40.

**How it was measured.** As the factions of the standard game were, with `mode=keepfall` on the ladder's line: `fa=<key> fb=cycle` sets one faction against each of the others, `fa=cycle fb=cycle` all four against each other, `sa=` and `sb=` give every bot of a side the army named, and a candidate is a trial in `scripts/trials.ts` played on the maps of the game without it. The ladders of the search were played from a frozen copy of the repository (`git worktree add --detach`), each in four parts at once (`shard=k/4`), so that an edit to the working tree could not change the ladders still to start. A Keepfall match between bots throws the same dice as any bot match, the army each bot favours and nothing else, so with the armies named nothing in a ladder is left to chance but its maps.

**The factions as the game was.** Every bot of both sides with the same army, and the four factions in duels against each other (seed 31200, 360 duels a row, so every faction is in 180):

| Every bot fields | Valemark | Stormriders | Thornwood | Solari |
|---|---|---|---|---|
| The archers' army | 125 of 180 (69%) | 87 (48%) | 81 (45%) | 67 (37%) |
| The riders' army | 128 of 180 (71%) | 82 (46%) | 77 (43%) | 73 (41%) |
| The infantry army | 139 of 180 (77%) | 81 (45%) | 67 (37%) | 73 (41%) |

Valemark against each of the other three (seed 31600, 360 duels a row), by what its infantry is given:

| Valemark's infantry has | Valemark won |
|---|---|
| 15% more health, as in the game | 237 of 360 (66%) |
| 10% more | 226 of 360 (63%) |
| 8% more | 214 of 360 (59%) |
| 5% more | 206 of 360 (57%) |
| No more than anybody's | 154 of 360 (43%) |
| 15% more from the Banner Age on | 193 of 360 (54%) |
| 15% more from the Citadel Age on | 163 of 360 (45%) |

All four against each other (seed 31800, 360 duels a row), and a side of Valemark against a side of each other faction in team games (seed 34000 for the 2v2s, 34500 for the 4v4s):

| Duels won | Valemark | Stormriders | Solari | Thornwood |
|---|---|---|---|---|
| The game | 118 of 180 (66%) | 91 (51%) | 78 (43%) | 73 (41%) |
| Valemark's bonus from the Banner Age on | 103 of 180 (57%) | 92 (51%) | 87 (48%) | 78 (43%) |
| No faction has any bonus | 82 of 180 (46%) | 95 (53%) | 95 (53%) | 88 (49%) |

| Won by Valemark's side | The game | No faction has any bonus |
|---|---|---|
| 2v2s | 215 of 360 (60%) | 129 of 360 (36%) |
| 4v4s | 54 of 96 (56%) | 39 of 93 (42%) |

- **It is one bonus, and it works whatever army a bot fields.** Valemark won 392 duels of 540 with all bots on one army, 69 in a hundred with the archers' army and 71 with the riders'. In the second table it won 43 in a hundred without the health of its infantry.
- **The opening is where it works.** Every army opens as swords, because the Hearth Age has no other soldier (`KF_MIX[style][0]` in `src/sim/ai_keepfall.ts`). A sword has 40 health and another sword's blow takes 5, so it stands eight blows. With 46 health it stands ten: fifteen in a hundred more health is a quarter more fight in a sword. Kills bring the ages, so the side that wins the opening has the Banner Age first, and then the Citadel Age and its rams. Given from the Banner Age on, the same bonus is worth eleven duels in a hundred where it was worth 23, and from the Citadel Age on it is worth two.
- **No smaller value is level.** With any more than 40 health a sword stands a ninth blow, so 5 in a hundred more still won 57 duels in a hundred. The bonus cannot be made small in a mode whose first five minutes are swords against swords.
- **The other factions have next to nothing there.** A keep musters a soldier in the time its price says and an age brings its upgrades for nothing, so of the twelve lines of the four factions these count in Keepfall: Valemark's health, the Stormriders' cavalry speed and their cheaper Outriders and Lancers (cheaper is sooner there), and Thornwood's longer reach from the Citadel Age. The Solari League has nothing at all, and was last or next to last in every table of the game as it was.
- **With no bonuses the factions are not level either, and that is the bots.** A bot fields the army its faction's bonuses suit five times in six (`pickStyle()` in `src/sim/ai.ts`), and the armies are not level in Keepfall (below). Valemark's bots field infantry, and with no bonuses a side of them won 36 2v2s in a hundred. As the game was, the Stormriders beat Valemark in 65 2v2s of 120, health bonus and all.

**The choice: no faction's bonuses count in Keepfall.**

- *The bonuses are made for another game.* Eight of the twelve lines are about villagers, gathering, building, training or research, which Keepfall does not have. A faction there was whichever of the remaining four it happened to hold.
- *The one that decided it cannot be tuned.* Any more health in a sword is a ninth blow.
- *It is the mode's own rule.* Keepfall takes the roster and its counters from the standard game "without a second set of numbers" ([GAME_DESIGN.md](GAME_DESIGN.md#keepfall-the-battle-mode)). Bonuses of Keepfall's own for every faction would be a second set, to be balanced apart from the first for a mode that is an extra. That stays the alternative, and it is listed for the owner in the roadmap.
- *A person can read it.* The setup screen, the lobby and How to play say that no faction's bonuses count there, where they would list them. A faction is still chosen, and is a name and a banner.

**The armies, with no faction's bonuses.** What a faction still decided was the army its bots field, so the three armies were set against each other, every bot of a side with the army named and the two sides the same in all else:

| Won by the side named first | Duels (seed 31000) | 2v2s (seed 34200) | 4v4s (seed 34600) |
|---|---|---|---|
| Infantry against riders | 104 of 240 (43%) | 79 of 240 (33%) | 26 of 96 (27%) |
| Infantry against archers | 98 of 240 (41%) | 95 of 240 (40%) | 29 of 95 (31%) |
| Archers against riders | 131 of 240 (55%) | 83 of 239 (35%) | 32 of 93 (34%) |

- **The infantry army is behind at every size, and the riders' army wins the more the larger the teams.** The archers' army beats the riders' in a duel and loses two team games in three to it.
- **So a bot's faction must not pick its army there.** A Keepfall bot now draws one of the three armies evenly, whatever its faction (`pickStyle()` is asked with no faction where `factionCounts()` says no). A side of Valemark's bots would otherwise field the weakest army five times in six.

**Why the riders' army wins team games.** The 240 2v2s of infantry against riders were played again with everything counted: who set out when, what each side mustered and lost and to what, and what became of the rams.

- *The first keep to fall is the match.* Both sides razed a keep in one game of 240. The first keep falls at minute 15.4 and the match is over at 17.0.
- *The opening is the same for both.* Every army is swords until the Banner Age, both sides stand at 75 soldiers of the 80 their keeps house at minute four, and until minute seven the two sides' soldiers are worth the same.
- *Nor is it who goes first.* The side that set out first with its rams won 144 games of 240, and that was the infantry side in 118.
- *It is the rams.* The infantry side made 23.2 rams a game and lost 20.7 of them, 9.1 to lancers. The riders' side made 20.1 and lost 15.0, 4.3 to lancers. A ram is slow, a blade takes more off it than off anything else, and a lancer is the fastest blade there is: a bot's soldiers go for rams at their team's keeps before anything else, and lancers get there. By the end of a match the riders' side had mustered 27 lancers and 32 outriders, the infantry side 14 and 5.
- *What follows is the army.* From the first siege on the infantry side's soldiers dwindle and the riders' do not: worth 3,388 against 3,811 at minute ten, 2,279 against 3,447 at minute fourteen. A keep that falls takes its muster with it and gives the razer a second.
- *Archers against riders is the same picture:* the archers' side lost 19.8 rams of 22.4, 8.6 of them to lancers, and the riders' 14.2 of 19.2.
- *In a duel there are next to no lancers.* A bot's one keep musters its six rams first, which takes it two minutes of the Citadel Age, and the match is over less than three minutes after that: the infantry side mustered two lancers a game and the riders' five. A duel is decided in the Banner Age and by the first siege. The side that set out first won 198 duels of 240.

**What was tried** (2v2s on the 120 maps of seed 34200, 240 games a ladder; each line changes the table of one army, and the other side is as it was unless the line says both):

| Trial | Infantry against riders | Infantry against archers | Archers against riders |
|---|---|---|---|
| As it was | 79 of 240 (33%) | 95 of 240 (40%) | 83 of 239 (35%) |
| A lancer takes two places in a keep, where it takes one | 86 of 240 (36%) | 91 of 240 (38%) | 98 of 238 (41%) |
| The riders' army takes the infantry's shares from the Citadel Age | 104 of 240 (43%) | | |
| Infantry: lancers for 2 and 3 parts, where they were 1 and 1.5 | 87 of 239 (36%) | 98 of 240 (41%) | |
| Infantry: lancers for 4 and 5 parts | 93 of 240 (39%) | 123 of 240 (51%) | |
| Infantry: outriders in the Banner Age | 92 of 240 (38%) | | |
| Infantry: both | 108 of 240 (45%) | | |
| Archers: lancers for 3 and 4 parts, where they were 1.5 and 2 | | 80 of 239 (33%) | 101 of 240 (42%) |
| Archers: lancers for 4 and 5 parts | | | 99 of 240 (41%) |
| Archers: outriders in the Banner Age | | | 105 of 240 (44%) |
| Archers: both | | | 123 of 240 (51%) |
| Both armies, both changes | 108 of 240 (45%) | 110 of 240 (46%) | 123 of 240 (51%) |

- **It is not the room in a keep.** A keep houses forty soldiers by heads and a lancer costs what two swords cost, so a full army of lancers is worth nearly twice a full army of swords. With a lancer taking two places the riders' army still won 64 games in a hundred against the infantry.
- **It is the riders in the riders' army, early and late.** With the infantry's shares from the Citadel Age on, the riders' army came down by ten games in a hundred. The seven it kept are the Banner Age, where it had outriders and the infantry army swords.
- **Lancers and outriders each do a part, and the parts add up.** For the infantry army lancers alone gave six games in a hundred against the riders' and outriders alone five, and the two together twelve. For the archers' army it was six, nine and sixteen. Past three or four parts more lancers gave the archers' army nothing.
- **An army with more lancers is stronger against everything,** not only against riders: the infantry army with them won half its games against the archers' army as it was, and the archers' army with them took seven more in a hundred off the infantry as it was.

**The change** (`KF_MIX` in `src/sim/ai_keepfall.ts`: the parts of an army's value a bot wants in each kind, by the army it favours and its age; every army is swords in the Hearth Age):

| Army | Banner Age | Citadel Age | Crown Age |
|---|---|---|---|
| Archers, as it was | archers 3, spearmen 1, skirmishers 1 | archers 3, lancers 1.5, spearmen 1, skirmishers 0.5 | archers 3, lancers 2, spearmen 1, skirmishers 0.5 |
| Archers, now | archers 3, outriders 2, spearmen 1, skirmishers 0.5 | archers 3, lancers 4, spearmen 1, skirmishers 0.5 | archers 3, lancers 5, spearmen 1, skirmishers 0.5 |
| Infantry, as it was | swords 3, spearmen 1, archers 1, skirmishers 0.5 | swords 3, archers 1.5, lancers 1, spearmen 0.5 | swords 3, archers 2, lancers 1.5, spearmen 0.5 |
| Infantry, now | swords 2, outriders 2, spearmen 1, archers 1 | swords 3, archers 1.5, lancers 4, spearmen 0.5 | swords 3, archers 2, lancers 5, spearmen 0.5 |
| Riders, unchanged | outriders 3, spearmen 1, archers 1 | lancers 4, archers 1, spearmen 1 | lancers 4, archers 1.5, spearmen 1 |

The parts are of an army's value, and a lancer costs nearly what two swords or two archers cost. By heads an infantry army of the Citadel Age is still two fifths swords, three in ten lancers and a fifth archers, and an archers' army more than two fifths archers and three in ten lancers; the riders' army is half lancers. A Hard bot also adds its answers to what the enemy fields to the table (`KF_COUNTER`), and every army's first soldiers are swords, as many as its keep houses, so what two sides muster over a match is closer than their tables.

With the change, on the maps of the trials:

| Won by the side named first | Duels | 2v2s | 4v4s |
|---|---|---|---|
| Infantry against riders | 119 of 240 (50%), was 43% | 108 of 240 (45%), was 33% | 40 of 95 (42%), was 27% |
| Infantry against archers | 109 of 240 (45%), was 41% | 110 of 240 (46%), was 40% | 39 of 94 (41%), was 31% |
| Archers against riders | 130 of 240 (54%), was 55% | 123 of 240 (51%), was 35% | 40 of 94 (43%), was 34% |

Counted again with the change, the 2v2s of infantry against riders are a match between equals for longer. The infantry side still loses 19.8 rams of 23.1, 8.7 of them to lancers, and the riders' side now loses 17.8 of 21.9, 6.2 to lancers, where it lost 15.0 of 20.1 and 4.3. The two sides' soldiers are worth the same until minute ten (3,575 against 3,583) and 2,776 against 3,006 at minute fourteen, and the infantry side loses 1.11 keeps a game to the riders' 0.91, where it was 1.35 to 0.66. In the 4v4s the riders' side still has the larger army from the first siege on: 5,297 against 7,029 at minute fourteen, where it was 4,836 against 7,585, and the infantry side loses 2.54 keeps a game to the riders' 1.92, where it was 3.12 to 1.29.

**The confirmation,** on maps that nothing had been played on: 3,576 games on GitHub with the rule and the armies built in, and 3,024 on a developer's machine with the armies as they were.

*The factions.* All four in duels, every pairing from both seats (`mode=keepfall teams=1v1 fa=cycle fb=cycle`, 360 duels on the 180 maps of seed 35000): every faction won 90 of its 180 games. It could not be otherwise, and that is the point. The two games of a map differ in nothing but the factions' names, and each of the 180 pairs ended on one hash, with the same seat the winner of both.

*The armies,* every bot of a side with the army named, on 180 maps for the duels (seed 35200), 180 for the 2v2s (seed 35400) and 144 for the 4v4s (seed 35600, three sets of 48). The same ladders were played on a developer's machine with the rule built in and the tables as they were (3,024 games), so that the change is measured on these maps and not only on the maps it was found on. "Changed hands" counts the games that ended otherwise, by their number in the ladder. "By map" is the count of [Tools](#tools): for every map the games the side named first won there less the games the other side won, and the sum of those set against the root of the sum of their squares; for the change, what the side named first gained on each map.

| Won by the side named first | As it was | Now | By map, now | Changed hands | By map, the change |
|---|---|---|---|---|---|
| Duels, infantry against riders | 157 of 360 (44%) | 177 of 360 (49%) | z -0.4 | 72 to the infantry, 52 from it | z +1.7 |
| Duels, infantry against archers | 159 of 360 (44%) | 163 of 360 (45%) | z -2.3 | 61 to the infantry, 57 from it | z +0.4 |
| Duels, archers against riders | 184 of 360 (51%) | 208 of 360 (58%) | z +3.0 | 77 to the archers, 53 from them | z +2.1 |
| 2v2s, infantry against riders | 120 of 360 (33%) | 163 of 360 (45%) | z -1.9 | 85 to the infantry, 42 from it | z +3.7 |
| 2v2s, infantry against archers | 130 of 360 (36%) | 158 of 360 (44%) | z -2.5 | 88 to the infantry, 60 from it | z +2.2 |
| 2v2s, archers against riders | 128 of 359 (36%) | 186 of 358 (52%) | z +0.8 | 111 to the archers, 52 from them | z +4.4 |
| 4v4s, infantry against riders | 71 of 288 (25%) | 111 of 288 (39%) | z -4.0 | 82 to the infantry, 42 from it | z +3.5 |
| 4v4s, infantry against archers | 115 of 285 (40%) | 115 of 285 (40%) | z -3.3 | 66 to the infantry, 65 from it | z 0.0 |
| 4v4s, archers against riders | 88 of 286 (31%) | 137 of 286 (48%) | z -0.7 | 91 to the archers, 43 from them | z +4.1 |

- **The riders' army no longer wins the team games.** Against the archers' army it won 64 2v2s in a hundred on these maps and 69 4v4s, and wins 48 and 52 now, which these maps cannot tell from half.
- **The infantry army is still the weakest of the three, by less.** In 2v2s it came from 33 and 36 in a hundred to 45 and 44, and in 4v4s from 25 to 39 against the riders' army. Against the archers' army in 4v4s it stands at 40 as it did: the change gave both armies their riders, 66 games went to the infantry and 65 from it, and the ten in a hundred that the maps of the trials showed there (31 to 41 on 48 maps) were those maps. It is level with the riders' army in a duel and five in a hundred under the archers', five to six under both in a 2v2, and ten to eleven under both in a 4v4, which is no chance (z -4.0 and -3.3 by map).
- **In a duel the archers' army leads the riders'** by more than chance, 58 in a hundred on these maps. On the maps of the trials it led before the change (55) and the change did nothing to it (54); on these it stood at 51 and the change gave it 24 games (z +2.1 by map). Over both sets, 300 maps, it won 315 duels of 600 before and 338 after. What the archers' army has in a duel that it did not have is outriders in the Banner Age, where a duel is decided; whether they are those games was not asked.
- **What the infantry army has that the other two do not is swords,** for a third of its value. At equal cost a line of swords loses to archers and to lancers ([The armies](#the-armies)), and those are the same soldiers here. More lancers and archers in the swords' place would level the army and leave no infantry in it, so it was left where two rounds of trials brought it.
- **The first seat of a duel is still short of half:** 500 of the 1,080 duels with the armies named (z -1.6 by map), which agrees with the 46 in a hundred of [The outriders](#the-outriders). In the 2v2s the first seats won 574 of 1,078 and in the 4v4s 453 of 859 (z +1.6 and +1.3 by map), which these maps cannot tell from half.

*The levels* stand in their order with the new armies: Hard beat Medium in 66 2v2s of 96 and Medium beat Easy in 90 of 96 (seeds 35800 and 35900).

**What was changed.**

- *The rule.* `KEEPFALL_FACTIONS` and `factionCounts()` in `src/sim/defs.ts`; `playerStats()` in `src/sim/state.ts` resolves a Keepfall player's stats with no faction, at the start, after an age and from a snapshot alike. `Player.faction` is what the player chose, and the hash never held it.
- *The bots.* `updateAI()` asks `pickStyle()` with no faction in Keepfall; `KF_MIX` is the table above.
- *What a player is told.* The setup screen and the lobby say "In Keepfall no faction's bonuses count: every player commands the same soldiers." where they list a faction's three lines in the standard game, and How to play says it on the Keepfall page and on the Factions page (`NO_BONUS_HINT` in `src/client/menu.ts`).
- *Tests.* `tests/keepfall.test.ts`, the group "keepfall: factions": the bonuses count in the standard game and not in Keepfall; every faction has the same soldiers at the same pace in every age; a duel between bots is the same duel, hash for hash, whatever factions the two lead; a bot draws its army without a look at its faction. `tests/keepfall_bots.test.ts`, the group "keepfall bots: the armies": every kind an army's parts name is one a keep musters by that age; every army has outriders in the Banner Age and lancers for two fifths of its value or more after it; a bot of each army musters them. `tests/factions.test.ts` held the old rule in one case (the Stormriders' cheaper riders come sooner in Keepfall) and holds the new one.

**What stayed.** A standard match is bit for bit the match it was: nothing in it asks `factionCounts()` for anything but yes. The reference games, each played twice with the same hash and no error inside the simulation; the two Keepfall games are new games, as they must be:

| Game | Ended on, before | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 3011639461 | 3011639461 |
| The same with `camps=0` | 1625630970 | 1625630970 |
| The same with `wilds=0 camps=0` | 695708793 | 695708793 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 3957104904 | 3957104904 |
| The 2v2 with `heroes=1` | 2481512227 | 2481512227 |
| The 4v4 with `heroes=1` | 3498663059 | 3498663059 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | 112236060 | 359545620 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | 2199174652 | 2903198753 |
| `npx tsx scripts/bench.ts 4 30 steppe 7 4,4,4,4 teams=2v2` | 3065967538 | 3065967538 |
| The same with `heroes=1` | 2782749112 | 2782749112 |

And the armies as built play the games of their trial: the first 24 2v2s of infantry against archers and the first 24 duels of archers against riders, played by the old tables with the trial and by the new ones without, ended on the same 48 hashes.

**Left open.**

- *The infantry army.* Level with the riders' army in a duel and five games in a hundred under the archers', five to six under both in a 2v2 and ten to eleven in a 4v4. Three ways on: still more lancers and archers in it, which makes it one of the other two armies; a draw between two armies only; or a use for the sword in the mode's rules (next point).
- *A soldier's price in Keepfall is time, and gold counts as food does.* A guess, not tested: in the standard game gold is what runs short, and the soldiers that cost little of it or none have their place for that, the sword among them. A keep musters by the whole price, so that reason is gone there. A keep's time could weigh gold more than food and wood; that is a rule of the mode, it changes the mode for people, and it is the owner's to ask for.
- *The lancer in Keepfall.* A keep houses by heads, and a lancer is worth nearly two swords; a ram is slow, and a lancer is the fastest blade. A lancer that takes two places in a keep moved the three pairings by three, two and six games in a hundred, so the room in a keep is not most of it. Whether a person finds that outriders and then lancers are the answer to everything there has to be seen, and if so it is a matter for the mode's rules and not for the bots' tables.
- *The size of the teams.* The riders' army wins 42 duels in a hundred against the archers' army, 48 2v2s and 52 4v4s. A 3v3 was not played.
- *Who sets out first.* In a duel the bot that set out first with its rams won 198 games of 240, and in a 2v2 the side that did won 144. When to set out is the bots' judgement. The first seat of a Keepfall duel is still short of half ([ROADMAP.md](ROADMAP.md), item 14).
- *Medium, Brutal and Easy.* The three pairings were played between Hard bots only. A Medium bot does not answer the enemy's army, so its army is its table and nothing else. Brutal bots in Keepfall have never been measured. An Easy bot musters little but its favourite soldier (`KF_FAVOURITE`), which was not changed: one of the infantry army is swords to the end.
- *Bonuses of Keepfall's own* for the factions are the alternative to none. `KEEPFALL_FACTIONS` set to true gives the standard game's bonuses back, which is where this section began.
- *People.* All of this is bots against bots.

**Seeds used here:** 31000 (120 maps, duels with the armies named), 31200, 31600 and 31800 (180 maps each, duels by faction), 34000 (180 maps, 2v2s by faction), 34200 (120 maps, 2v2s with the armies named), 34500 and 34600 (48 maps each, 4v4s), and on GitHub 35000 (180 maps, duels by faction), 35200 (180 maps, duels with the armies named), 35400 (180 maps, 2v2s), 35600 (144 maps, 4v4s), and 35800 and 35900 (48 maps each, the levels); 35200, 35400 and 35600 were also played on a developer's machine with the tables as they were.

## The keep's volley

The owner played Keepfall on the hosted game and asked for its towers to be much stronger. The keep is the only thing that shoots in that mode, so this section is about the keep: what "stronger" was taken to mean, what bot matches said of each way to it, what was built, and what is left to whoever changes the mode next. It is 5,880 Keepfall games, all on a developer's machine and none with an error inside the simulation.

**In short.** A keep shoots a volley of five arrows where it shot one, one after another, each at another enemy in its reach, and none at a ram while a soldier is there. That is five times the fire, and nobody stands under a keep any more. An arrow is what it was, and so are the keep's hit points and its armour, so rams bring a keep down as fast as they did; what the volley takes is their escort. Between Hard bots every match still ends, later than it did: a duel takes 18 minutes where it took 13, a 2v2 21 where it took 16, a 4v4 24 where it took 20 to 22. Five is where the ending stops being sure: with eight arrows one duel in eleven had no winner in 45 minutes, and so had one 2v2 in twenty with five arrows and half again the hit points. One habit of the bots had to go with it: a Brutal bot's shooters no longer step back between shots while they stand under their own keep, because between two bots that did no siege got through.

**What the keep did, and what it does.** One arrow of 10 every 1.2 seconds, which the ages take to 11 and 12 with the Forge's two technologies for arrows, and its reach from 7 tiles to 9. A sword of the first age stands four such arrows and one of the Crown Age seven; a lancer of the Crown Age stands twenty; a ram, with a hide of 60 against arrows, takes one point from each and stands 190. So a keep killed a sword in five to eight seconds and a lancer in 24, which is about half of what the same keep musters in that time (`KEEPFALL_PACE`): an army could stand at an enemy's door and trade with what stepped out of it, and bots did. With five arrows it kills five swords in the time one took, two to three times what a keep musters, and a dozen swords of the first age that stand under it are dead in half a minute by its arrows alone (`tests/keep_fire.test.ts`).

**Why more arrows and not a harder arrow.** An arrow of 30 would go through the armour that the ages bring as if it were not there, and the lancers of the Crown Age would fall as fast as the swords of the first. With five arrows of 10 armour counts as it did: a lancer still stands four volleys where a sword stands one and a half. And a volley thins a whole front, each arrow at another soldier, where one hard arrow would spend most of itself on a soldier who was all but dead.

**What a volley is** (`volley` in `BuildingDef`; `updateDefense()` and `volleyTarget()` in `src/sim/buildings.ts`). The first arrow leaves when the building's one arrow always did and the rest after it, two ticks apart (`VOLLEY_GAP`). Arrow number k goes for the k-th nearest enemy in reach, and round them again when there are fewer enemies than arrows. What an arrow cannot hurt, which is whatever takes the least damage there is from it, is shot at only when nothing else is in reach: the keep used to shoot at the nearest unit whatever it was, and the nearest unit of a siege is a ram at the wall. Nothing is stored for it: which arrow is due is read off the reload the building already counts, so a snapshot taken in the middle of a volley goes on bit for bit. Any building that shoots can be given one, and only the keep has. A standard match has no keep and plays as it did, hash for hash.

**How it was measured.** Hard bots against Hard bots with `mode=keepfall` on the ladder's line, 120 duels, 96 2v2s and 48 4v4s for every line of the table, the same maps for all of them (`seed=48000`, `48200` and `48400`), a cap of 45 minutes, and `swap=0`: no faction's bonuses count in Keepfall, so two sides of Hard bots differ in nothing, and without it every map would be played twice. Each candidate was a trial that wrote the keep's numbers, played from a frozen copy of the repository in four parts at once. For every line: the mean length of the matches that ended, and how many had no winner in 45 minutes.

| The keep | Duels: minutes | no winner | 2v2s: minutes | no winner | 4v4s: minutes | no winner |
|---|---|---|---|---|---|---|
| As it was: one arrow, 5,000 hit points | 13.5 | 0 of 120 | 17.0 | 0 of 96 | 22.1 | 2 of 48 |
| Three arrows | 15.0 | 0 | 18.1 | 1 | 21.8 | 0 |
| Five arrows | 18.6 | 0 | 20.7 | 0 | 23.1 | 0 |
| **Five arrows, as built** | **18.9** | **0** | **22.0** | **1** | **23.3** | **1** |
| Eight arrows | 24.7 | 11 | 26.6 | 9 | 25.3 | 0 |
| One arrow, 10,000 hit points | 14.7 | 0 | 20.6 | 0 | 24.7 | 1 |
| Five arrows as built, 7,500 hit points | 21.1 | 1 | 26.0 | 5 | 25.0 | 3 |
| Five arrows, 10,000 hit points | 23.4 | 1 | 27.3 | 5 | 28.0 | 1 |

The lines that are not "as built" were played with a first version whose arrows all left in the same tick; the five arrows were played both ways and came out the same, so the others were not played again.

**What the volley does to a match.** It moves the first siege. In a duel the first keep to fall is the match, and it fell at minute 13.5; with five arrows it falls at 18.9, and nowhere before minute 10, since rams come with the Citadel Age as they did. The side that comes with its rams and an army no larger than the defender's loses the army under the keep and then the rams to the soldiers that step out of it, so a siege has to win the field first, and a beaten army has a place to fall back to. A 4v4 hardly changes: four armies at one keep are more than five arrows stop, and what decides there is the field. The match that was too short is the one that grew: duels and 2v2s took 13 to 17 minutes, under the 15 to 25 the mode is meant for, and take 19 and 22.

**Why matches still end.** Because a keep falls to rams and its arrows cannot hurt one. Six rams that nobody stops need the same 40 seconds for a keep as before. So the volley does not make a keep that cannot be taken, only one that cannot be taken by an army that has not won; and that is where the limit is. With eight arrows the escort is gone before the rams have done half their work, and one duel in eleven and one 2v2 in eleven had no winner in 45 minutes.

**More hit points.** By themselves they do little to a duel and lengthen the team games, since a team's rams are many: sixteen rams of a 4v4 take 5,000 hit points down in a quarter of a minute. On top of the volley they stack: half again the hit points made every size of match two to four minutes longer and left five 2v2s of 96 and three 4v4s of 48 without a winner. So the keep's hit points are what they were. The owner's word was "stronger", and a keep that is tougher as well is his to ask for at that price; it is one number, `hp` of the keep in `BUILDINGS`.

**On maps that nothing had been played on** (`seed=50000`, `50300`, `50600`; the same numbers of games). The keep as built: duels 17.6 minutes, 2v2s 20.5, 4v4s 23.7, and not one of the 264 matches without a winner. The game as it was, on the same maps: 13.1, 16.1 and 20.3, and none without a winner either.

**On the game of the same day.** While this was measured, the lancer was brought down after test play ([The lancer after test play](#the-lancer-after-test-play)) and the Great Hall learned to give shelter, whose arrows leave by the same function as a volley's (`restOfVolley()` in `src/sim/buildings.ts`). So those three ladders were played again on that game, with the keep as built and with the keep as it was, 528 games: duels take 18.1 minutes with the volley and 13.3 without, 2v2s 21.1 and 16.2, 4v4s 23.5 and 21.5. One 2v2 of 96 and one 4v4 of 48 had no winner in 45 minutes with the volley, and two 4v4s of 48 without it. The weaker lancer changes nothing here. The other figures of this section are from the game before it. One scene does take longer, and it is no match between equals: a Hard bot alone against two seats that nobody plays, whose eighty swords never leave their keeps, razed its first keep in minute 23 and does it in minute 31 (`tests/keepfall_bots.test.ts`, which gives the scene 40 minutes where it gave 30).

**The bots were asked to be more careful, and it made them no better.** A keep that shoots five times as much might want a bot that reckons with it, so three switches were played, each for the bots of one side alone and the sides the same in all else (240 duels, 144 2v2s and 48 4v4s each, 1,296 games, on `seed=48600`, `48800` and `49000`). A bot that reads the reach of an enemy keep off its range as its owner has it, where it has the keep's first range: 217 games of 430. A bot whose siege counts the arrows of the keep it stands under among the enemy when it asks whether it is outmatched there, at the price of the archers that shoot as much: 227 of 431, and 21 of the 48 4v4s. A bot that sets out against a keep only when it outweighs the army and the arrows: 188 of 427, which is worse, as the earlier passes would have said, since whoever sets out first wins most Keepfall duels. None went in, and the bots are what they were. What they do already is what the volley asks of them: from Medium up they keep out of an enemy keep's reach until they have rams, wait under their own keep when they are outmatched at its door, and pull a losing fight back under its arrows.

**The levels.** With the keep as built, in 2v2s on `seed=49200`, `49400` and `49600`: Medium beat Easy in 96 games of 96 (it was 90 of 96), since an Easy bot walks at the nearest keep long before it has rams, which is its mistake and costs it more now; Hard beat Medium in 69 of 94; and Brutal beat Hard in 61 of 95, where it won 47 of 96 with the keep as it was and had never been told from Hard in this mode ([Keepfall: first pass](#keepfall-first-pass)). Between Medium bots a 2v2 takes 22.4 minutes where it took 19.7, and none of 96 was without a winner.

**Brutal bots, and the one thing that was changed in a bot.** What makes Brutal better now is its hit and run (`kiteRanged()` in `src/sim/ai.ts`): a shooter that steps back from a blade draws it after itself, and under a keep's volley whoever follows is shot. With the volley and the bots as they were, Brutal beat Hard in 63 games of 89, seven had no winner in 45 minutes, and between two sides of Brutal bots 16 2v2s of 96 had none (`seed=50900`), where it was one of 96 with the old keep. The same 96 matches were played three times more with one of Brutal's habits taken out by a trial: without the siege that is called home, 15 had no winner; with Hard's judgement of a fight, 6; without the hit and run, none, and the matches took 20.8 minutes, as between Hard bots. So it was the hit and run, and the place where it stops a match is under a bot's own keep: the escort of a siege goes after shooters that it never catches, deeper under the arrows, and the rams are left to the soldiers that step out of the keep. A Brutal bot's shooter that stands within the reach of one of its team's keeps now stands and shoots, and steps back everywhere else as it did (the `forts` in `kiteRanged()`; the last group of `tests/keep_fire.test.ts`). With that, the same 96 matches left 5 without a winner, Brutal still beats Hard (61 of 95, above), and between Brutal bots 10 duels of 120 and 3 4v4s of 48 had no winner in 45 minutes (`seed=51500`, `51800`). That is not nothing, and it is under "Left open". The standard game has no building with a volley, and its bots hit and run as they did.

**Left open.**

- *Hit points.* "Stronger" was read as what a keep does to whoever comes near it. A keep that is also harder to bring down is one number, and the table says what it costs.
- *Brutal against Brutal.* One match in fifteen to twenty between two sides of Brutal bots has no winner in 45 minutes, at every size. What is left of it is the hit and run in front of a keep, which leads whoever follows into the volley: a skill, when a person does it. A siege whose soldiers did not go after shooters under a keep would be the mend on the other side, and the siege of the bots is being written anew for the mode's rework.
- *Nobody has played it.* Every figure is bots against bots. What a person makes of a keep that kills a dozen swords in half a minute, and whether five arrows read as "way stronger" on the screen, is for the owner to say.
- *The rework of the mode.* It gives every player several keeps and towers beside them. The fire of all of them together is what has to be measured then, against the same question: does a siege that has won the field still get through, and does every match end. `volley` can be given to any building that shoots, and the table above is the record of where one keep's limit was.

## The two ends: Thornwood and the Stormriders

The League's section ended on the default match of every faction, four of it against four of each other: Thornwood won 57 games in a hundred there, the League 54, Valemark 48 and the Stormriders 40, and Thornwood beat the Stormriders in 69 of a hundred ([The Solari League](#the-solari-league), "Left open"). This section is what was asked about the two ends of that field, what the matches said and what was changed (pull request 28): 17,340 games in eight rounds on GitHub and 7,992 more on a developer's machine, none with an error inside the simulation.

**In short.** Neither end is the army its bots favour. With every bot of both sides on the same army Thornwood is still ahead and the Stormriders are still behind, in duels and in the default match, and the three armies stand to each other in a 4v4 as they do in a 2v2. It is the bonuses. The Stormriders' lancers cost 13% less now, where it was 10%: 52 food and 65 gold. With that four Stormriders win 51 games of the default match in a hundred against four of another faction, where they won 42, and with every faction set against every other the League, Thornwood and the Stormriders each win 51 games of the default match in a hundred and Valemark 47; in duels it is 52, 51, 50 and 46. 15% less was tried first and built in, and was a step too far: against all three others the Stormriders came out first, with 55 games of the default match in a hundred. Thornwood was not changed. Its wood carries it (worth 30 duels in a hundred, where its faster training is worth eight and its tile of range four), but it is ahead of two factions and not of three: against the League it wins as often as it loses, and what it led by in the default match was mostly what it won against the Stormriders. On maps that nothing had been played on it stood level with the League and Valemark there before anything was changed, and its wood is no fine lever: one point off it cost four duels in a hundred. Valemark is last now, by four to six games in a hundred, and it is the next question.

**How it was measured.** As the League was: `scripts/ladder.ts fa=thornwood fb=cycle` gives side A Thornwood in every game and side B each of the other factions in turn, a candidate is a trial (`scripts/trials.ts`) that changes `FACTIONS` before any game starts, and it is played on the maps of the game without it. "Changed hands" are the games the faction won with the change and lost without it, against those the other way round, on the same map from the same seats. Four things are new here.

- *A ladder played again* (1,440 duels on a developer's machine). A trial that changes a bonus by a hair (Thornwood's wood at +15.01% or +14.99%, the Stormriders' villagers 10.01% or 9.99% faster) changes no strength and every game: the first villager that arrives a tick sooner makes the match another match. So such a ladder is a second draw of the same question on the same maps, and it says what no ladder had said before: how much of a figure is the luck of the draw. On the 180 duel maps of seed 36000 Thornwood won 218 games of 360, then 209, then 210; the Stormriders 138 of 358, then 148 of 360, then 143 of 359. Between two draws of the same game 134 to 154 duels of 360 changed hands, four in ten, about as many one way as the other. So a ladder of 360 duels is good to about three in a hundred either way; a faction's share against one other faction, 120 duels, is good to five or six (Thornwood against the League: 64, 59 and 71 of 120; against Valemark 79, 73 and 64); and "changed hands" says something only by the difference between its two numbers, not by their size.
- *New maps for every candidate.* A candidate is picked because it did well on the maps it was first played on, and so were the maps' own figures: the Stormriders' 138 duels of 358 on seed 36000 was a low draw (148 of 360 played again), and against it both candidates looked better than they are. Round four played everything again on maps that nothing had been played on, the game as it is beside each candidate, and each candidate kept about half of what it had seemed to give in duels.
- *A side's soldiers by the minute, and its first player out.* Every game line of a ladder now says what the living soldiers of each side cost, per player, at minutes 12, 16, 20 and 24, and the minute at which each side lost its first player; the summary adds both up (`ARMY_AT` in `scripts/ladder.ts`). It was written to ask whether the Stormriders stand in the field with less than the others. By a little, late: a Stormrider has what the others have up to minute 20 and six to nine in a hundred less at minute 24, at every size of match (in the default match on the three new sets of round five, 4,460 a player against 4,830, in what the soldiers' kinds cost); with the lancer at 15% less it is four to seven less (4,520 against 4,800), and at 13% less seven in the default match (4,500 against 4,850 on the same sets). What it showed besides is how a 4v4 between bots is decided: in the seven 4v4 ladders of round three the side that lost a player first lost 552 games of 565, in all the 4v4 ladders of rounds three and five to eight 3,071 of 3,152, and the first player is out at minute 37 on average.
- *All four against each other, before a number goes in.* A candidate was measured as the League's were, a side of its faction against each of the others in turn. The first choice here was confirmed that way on five sets of maps and built in, and only then set against all three others on the maps where each section before this one had left its last word on the four (duels on seed 23500, 2v2s on seeds 22000 and 22200). Those said it was too much (round six), and the number was changed a second time. They are a trial like any other and take half an hour on GitHub: play them before a number is built in, not after.

One part of round two hung on its machine: one job of sixty was still playing after 38 minutes where its neighbours took 7 to 15. Its 72 games were played on a developer's machine (the same line with `shard=16/20` to `19/20`): all 72 ended, and the 63 that the job had reported before it hung ended on the same hashes. So it was the machine and not a match that does not end. The next push cancels such a job, and the report of the cancelled round still lists the games that arrived.

**Round one: is it the armies?** (2,208 games on GitHub, and 2,520 duels on a developer's machine.) A faction's bots field its own army five times in six (`pickStyle()`), so a faction that is ahead might only have the better army. With `sa=` and `sb=` every bot of both sides fields the same one:

| Hard against Hard, side A's share against the other three | Four of Thornwood (4v4s, seed 33200) | Thornwood (duels, seed 36000) | Four Stormriders (4v4s, seed 33200) | The Stormriders (duels, seed 36000) |
|---|---|---|---|---|
| The armies as the bots draw them | 51 of 80 (64%) | 218 of 360 (61%) | 30 of 78 (38%) | 138 of 358 (39%) |
| Every bot the archers' army | 43 of 75 (57%) | 198 of 358 (55%) | 31 of 82 (38%) | 152 of 357 (43%) |
| Every bot the riders' army | 47 of 82 (57%) | 190 of 359 (53%) | 38 of 73 (52%) | 145 of 360 (40%) |
| Every bot the infantry army | 43 of 85 (51%) | 189 of 359 (53%) | 35 of 87 (40%) | 132 of 359 (37%) |
| The three together | 133 of 242 (55%) | 577 of 1,076 (54%) | 104 of 242 (43%) | 429 of 1,076 (40%) |

- **Thornwood is ahead with every army,** by five in a hundred in the default match and four in duels. With the armies as drawn it stands higher still, since its bots mostly field archers and the archers' army beats the riders' (below).
- **The Stormriders are behind with every army:** 37 to 43 duels in a hundred, and 38 and 40 of the default match with two armies of the three. The 52 with every bot on riders is one ladder of 73 decided games, and the same question in duels says 40.
- **On a second set of maps (seed 36800) the default match stood the same:** four of Thornwood won 47 games of 81 and four Stormriders 29 of 76.

The same round took Thornwood's three bonuses out one at a time, and round two a part off each (duels on seed 36000, 2v2s on seed 36400; round three added the line for +13%):

| Hard against Hard | Duels won | Changed hands | 2v2s won | Changed hands |
|---|---|---|---|---|
| Thornwood as it is | 218 of 360 (61%); played again 209 and 210 | | 188 of 344 (55%) | |
| No wood bonus (`nowood`) | 106 of 360 (29%) | 35 for, 147 against | not played | |
| Wood +10% (`wood10`) | 172 of 360 (48%) | 67 for, 113 against | not played | |
| Wood +13% (`wood13`) | 174 of 360 (48%) | 47 for, 91 against | 168 of 346 (49%) | 64 for, 82 against |
| Archers and skirmishers train at everybody's pace (`notrain`) | 181 of 358 (51%) | 61 for, 96 against | 178 of 344 (52%) | 65 for, 76 against |
| They train 10% faster, where it is 20% (`train10`) | 207 of 360 (58%) | 61 for, 72 against | not played | |
| No tile of range (`norange`) | 197 of 360 (55%) | 59 for, 80 against | 178 of 340 (52%) | 55 for, 63 against |
| The tile of range from the Crown Age (`range3`) | 195 of 360 (54%) | 54 for, 77 against | not played | |

- **The wood carries Thornwood.** Without it Thornwood wins 29 duels in a hundred, which is what a faction with nothing for its economy wins: the Stormriders as they first were won 25. Set against the three draws of Thornwood as it is (59 duels in a hundred), the wood is worth 30 duels in a hundred, the faster training eight and the tile of range four; in 2v2s the training and the range are worth about three each.
- **The tile of range is worth the same from the Crown Age as not at all,** between bots: 195 and 197 duels. A bot's archers stand and shoot; what a longer reach is worth to a player who steps back with them is not in these numbers, which is one reason it was left alone.

**Round two: the three armies in a 4v4** (2,664 games on GitHub, and the 72 of the part that hung and 1,080 duels on a developer's machine). The default match had been asked for the armies once, on 72 games a pairing by an older game ([The factions, with the armies level](#the-factions-with-the-armies-level)). Two new sets of 48 maps, every bot of a side on the army named and both sides leading all four factions:

| Hard against Hard, won by the army named first | 4v4s, seed 36900 | 4v4s, seed 37000 | 4v4s, both | In 2v2s | In duels (seed 36200) |
|---|---|---|---|---|---|
| Infantry against archers | 40 of 79 | 37 of 76 | 77 of 155 (50%) | 45% | 168 of 359 (47%) |
| Infantry against riders | 42 of 93 | 40 of 84 | 82 of 177 (46%) | 50% | 178 of 359 (50%) |
| Archers against riders | 47 of 83 | 46 of 82 | 93 of 165 (56%) | 55% | 203 of 359 (57%) |

The armies stand in the default match as they do in a 2v2, the archers' army a little ahead of the riders'. So the Stormriders' 38 in a hundred there is not their bots' army, and nothing in the bots' tables was touched. The last column is new: the three armies had never been set against each other in duels with the armies named (roadmap item 13, "Left" 4), and they stand there as they do in team games.

**Round three: candidates** (2,472 games on GitHub, 720 duels on a developer's machine). For the Stormriders two things that their own section had found worth something alone: lancers at 15% less (`lancer15`; they are at 10%) and 5% more health for their cavalry (`cavhp5`). For Thornwood a small part off the wood (`wood13`, above). On the maps where each end had been played as it is:

| Hard against Hard | The Stormriders as they are | Lancers 15% less | Changed hands | Cavalry +5% health | Changed hands |
|---|---|---|---|---|---|
| Duels (seed 36000) | 138 of 358 (39%); played again 148 of 360 | 162 of 356 (46%) | 80 for, 55 against | 154 of 360 (43%) | 78 for, 62 against |
| 2v2s (seed 36400) | 168 of 344 (49%) | 186 of 346 (54%) | 65 for, 50 against | 184 of 345 (53%) | 67 for, 53 against |
| 4v4s (seed 33200) | 30 of 78 (38%) | 41 of 78 (53%) | 13 for, 7 against | 38 of 78 (49%) | 12 for, 9 against |
| 4v4s (seed 36800) | 29 of 76 (38%) | 36 of 83 (43%) | 17 for, 10 against | 40 of 81 (49%) | 18 for, 9 against |

| Hard against Hard | Thornwood as it is | Wood +13% | Changed hands |
|---|---|---|---|
| Duels (seed 36000) | 218 of 360 (61%); played again 209 and 210 | 174 of 360 (48%) | 47 for, 91 against |
| 2v2s (seed 36400) | 188 of 344 (55%) | 168 of 346 (49%) | 64 for, 82 against |
| 4v4s (seed 33200) | 51 of 80 (64%) | 40 of 75 (53%) | 5 for, 13 against |
| 4v4s (seed 33300) | 42 of 82 (51%) | 32 of 82 (39%) | 10 for, 20 against |
| 4v4s (seed 36800) | 47 of 81 (58%) | 49 of 88 (56%) | 13 for, 16 against |

- **Either candidate lifts the Stormriders, most in the default match:** ten 4v4s in a hundred (77 of 161 and 78 of 159, where they won 59 of 154), five 2v2s, and seven duels or four. Both together were not played: either alone takes their 2v2s over level.
- **Two points off Thornwood's wood cost it too much:** eleven duels in a hundred against its three draws, six 2v2s and eight 4v4s (121 of 245, where it won 140 of 243), which would leave it under level at every size once the Stormriders are up.

**Round four: new maps** (4,320 games). Both ends as they are and with each candidate, in duels (seed 37100) and 2v2s (seed 37500), and for Thornwood a smaller step beside the one that was too large:

| Hard against Hard, new maps | Duels won | Changed hands | 2v2s won | Changed hands |
|---|---|---|---|---|
| The Stormriders as they are | 159 of 360 (44%) | | 163 of 352 (46%) | |
| Lancers 15% less (`lancer15`) | 172 of 359 (48%) | 68 for, 54 against | 173 of 344 (50%) | 72 for, 62 against |
| Cavalry +5% health (`cavhp5`) | 163 of 360 (45%) | 72 for, 68 against | 179 of 341 (52%) | 78 for, 57 against |
| Thornwood as it is | 198 of 359 (55%) | | 191 of 346 (55%) | |
| Wood +14% (`wood14`) | 183 of 359 (51%) | 76 for, 90 against | 173 of 348 (50%) | 55 for, 76 against |
| Wood +13% (`wood13`) | 187 of 359 (52%) | 79 for, 90 against | 166 of 348 (48%) | 64 for, 86 against |

- **Both candidates hold on new maps, by less.** The cheaper lancer: four duels in a hundred and four 2v2s, where the old maps had said seven and five. The health: one duel and six 2v2s, where they had said four and four.
- **Thornwood stands at 55 in a hundred on new maps, in duels and in 2v2s,** and not at 61: the duel maps of seed 36000 are a high set for it (59 over three draws).
- **Even one point of wood is a large step:** four duels in a hundred and five 2v2s for +14%, three and seven for +13%. Taken with the old maps, two points of the fifteen cost seven to eight games in a hundred at every size, a quarter of what the whole bonus is worth in a duel.

**Round five: the default match on new maps** (1,152 games on GitHub, and 720 duels between Medium bots on a developer's machine). Three sets of 48 maps that nothing had been played on (seeds 37900, 38000 and 38100). On each of them the Stormriders as they are and with the cheaper lancer; on the first two a side of each other faction as well, so that all four can be read off the same maps as the game was:

| 4v4s, Hard against Hard, new maps | The Stormriders as they are | Lancers 15% less | Changed hands |
|---|---|---|---|
| Seed 37900 | 40 of 81 (49%) | 48 of 80 (60%) | 14 for, 10 against |
| Seed 38000 | 36 of 84 (43%) | 44 of 87 (51%) | 18 for, 9 against |
| Seed 38100 | 31 of 78 (40%) | 43 of 79 (54%) | 17 for, 12 against |
| The three | 107 of 243 (44%) | 135 of 246 (55%) | 49 for, 31 against |
| With the two sets of round three | 166 of 397 (42%) | 212 of 407 (52%) | 79 for, 48 against |

| The default match as the game was (seeds 37900 and 38000), won by four of | Against the League | Against Thornwood | Against Valemark | Against the Stormriders | Against the three |
|---|---|---|---|---|---|
| The League | | 54 of 105 | 58 of 112 | 53 of 101 | 165 of 318 (52%) |
| Thornwood | 51 of 105 | | 59 of 114 | 56 of 106 | 166 of 325 (51%) |
| Valemark | 54 of 112 | 55 of 114 | | 67 of 110 | 176 of 336 (52%) |
| The Stormriders | 48 of 101 | 50 of 106 | 43 of 110 | | 141 of 317 (44%) |

- **The cheaper lancer does in the default match on new maps what it did on the old:** eleven games in a hundred on the three new sets and ten over all five, where 79 games went to the Stormriders and 48 away from them. Against the League they win 71 of 133 with it where they won 62 of 133, against Thornwood 64 of 130 (50 of 129), against Valemark 77 of 144 (54 of 135).
- **On new maps Thornwood is not ahead in the default match.** As the game was, the League, Valemark and Thornwood are within two games in a hundred of each other there, and only the Stormriders are out of line. The two sets of the League's section (seeds 33200 and 33300) had said 57 for Thornwood, 54 for the League, 48 for Valemark and 40 for the Stormriders; the four sets together say 54 (353 of 652), 53 (345 of 650), 50 (337 of 670) and 42 (273 of 644). For one faction two sets of 48 maps stand four to six in a hundred from two other sets, so the one thing all four sets say is that the Stormriders were last, and most of Thornwood's lead was what it won against them: 128 games of 210 (61%), where it won 108 of 219 against the League and 117 of 223 against Valemark.
- **Between Medium bots the cheaper lancer is worth more than between Hard ones:** on new duel maps (seed 38300) the Stormriders won 157 of 360 as they are (44%) and 193 of 359 with it (54%); 83 duels went to them and 46 away.

**The first choice: the Stormriders' lancers at 15% less, and Thornwood as it is.**

- *The cheaper lancer is the candidate that helps in a duel too.* Over the old maps and the new the Stormriders win 297 duels of 718 as they are (41%), 334 of 715 with the cheaper lancer (47%) and 317 of 720 with the health (44%); 331 2v2s of 696 (48%), 359 of 690 (52%) and 363 of 686 (53%). In the default match the two did the same where both were played. So the health would have left the duels at 44 and taken the 2v2s furthest over level.
- *It is a number in a line the Stormriders already have.* Their riders stay what their section made them, cheaper and no better: one of theirs is one of anybody's in a fight, so a fight between riders reads the same whoever leads them. What a lower price buys is more of them for the same money, and at equal cost that shows where lancers win already: against swords theirs win by 41 to 46 parts in a hundred of an army's value at three sizes of purse, where anybody's win by 18 to 35. The counter stands: spears beat their lancers by 77 to 78 parts in a hundred, where they beat anybody's by 81 to 82 (`tests/factions.test.ts` holds it).
- *Thornwood is ahead of two factions, not of three.* As it is, a side of Thornwood won against a side of each of the others:

| Thornwood as it is, won against | The League | The Stormriders | Valemark |
|---|---|---|---|
| Duels (seeds 36000 and 37100) | 115 of 239 (48%) | 152 of 240 (63%) | 149 of 240 (62%) |
| 2v2s (seeds 36400 and 37500) | 116 of 232 (50%) | 133 of 230 (58%) | 130 of 228 (57%) |
| 4v4s (seeds 33200, 33300 and 36800) | 43 of 83 (52%) | 50 of 76 (66%) | 47 of 84 (56%) |

  Against the League it wins as often as it loses, at every size. What it led by in the default match was mostly what it won against the Stormriders, which a stronger Stormriders takes away. What is left is what Thornwood wins against Valemark, and that is Valemark's question, the next one. A part off Thornwood's wood on top would have put it under the League, which it does not beat.
- *Its wood is no fine lever.* One point of the fifteen cost four duels in a hundred and five 2v2s on new maps, and it is the smallest step there is to take. If Thornwood still stands out once Valemark has been looked at, its faster training is the gentler one: half of it cost at most three duels in a hundred (207 of 360, where Thornwood as it is won 218, 209 and 210).

**Round six: the game with 15% built in** (1,740 games), the lancer's price in `FACTIONS` and no trial in the tree.

- *The trial, replayed.* The beginnings of three of the trial's ladders were played again by the game as built: 12 games of the default match on seed 37900, 36 2v2s on seed 37500 and 36 duels on seed 37100. All 84 ended on the hashes they had ended on as trials, so what rounds three to five measured as `lancer15` was this game.
- *Nothing else moved.* A side of each of the other three factions was played again on the two new sets of round five (576 games). The 384 games without Stormriders ended on the hashes of round five, every one.
- *And all four against each other,* which no round had asked of the candidate. In the default match: the 192 games of those six ladders that the Stormriders are in, with the two ladders of their own from round five. In duels and in 2v2s: the ladders with every faction on both sides in turn, on the maps where each section before this one left its last word on the four (seeds 23500, and 22000 with 22200).

| The default match (seeds 37900 and 38000), won by four of | As the game was | With lancers at 15% less |
|---|---|---|
| The Stormriders | 141 of 317 (44%) | 180 of 326 (55%) |
| Thornwood | 166 of 325 (51%) | 168 of 329 (51%) |
| The League | 165 of 318 (52%) | 159 of 322 (49%) |
| Valemark | 176 of 336 (52%) | 150 of 337 (45%) |

| All four against each other, on the maps of the record | As the game was | With lancers at 15% less |
|---|---|---|
| Duels (seed 23500): Thornwood | 101 of 180 (56%) | 98 of 180 (54%) |
| Duels: the Stormriders | 77 of 179 (43%) | 96 of 180 (53%) |
| Duels: the League | 99 of 180 (55%) | 85 of 180 (47%) |
| Duels: Valemark | 82 of 179 (46%) | 81 of 180 (45%) |
| 2v2s (seeds 22000 and 22200): a side with the Stormriders against a side with Thornwood | 211 of 459 (46%) | 256 of 457 (56%) |
| 2v2s: a side with the League against a side with Valemark | 252 of 455 (55%) | 249 of 461 (54%) |

  (A 2v2 ladder with all four gives a side two factions that stand next to each other in the list, so every game in which the Stormriders are on one side only has Thornwood on the other, and so the League and Valemark: it yields those two figures. The sections before this one counted a faction that is on both sides as a win and a loss, which pulls every figure toward a half; by that count the same games read 47 and 54 before.)

- **With 15% the Stormriders are first, not level.** Set against all three others they have about ten games in a hundred more than they had, at every size: 55 of the default match where they had 44 on these maps, 53 duels where they had 43, and 56 2v2s against Thornwood's side where they had 46. Their own ladders had said ten more in the default match too, and five more in duels and four in 2v2s, on other maps. The two kinds of ladder ask the same thing on different maps, and maps differ by that much. Taken together the cheaper lancer is worth seven to ten games in a hundred, and in team games the Stormriders were short by less than that: by two to four in 2v2s and by eight in the default match. Every game of the default match with it together: 300 of 566 (53%).
- **And over level is the wrong side for this faction.** Its section left it a little under on purpose, because what it has besides, faster riders, a cheap outrider and villagers that get away on foot, is worth more in a person's hands than in a bot's. A faction that is first between bots and has the most to gain from a player is not what this pass was for.
- **Valemark paid for it:** four of Valemark won 67 games of 110 against four Stormriders as the game was and 41 of 111 with the cheaper lancer, and went from first of the four on these maps to last.

**The second choice: lancers at 13% less.** A price is whole food and whole gold, so there are few steps between 10% and 15%: the lancer costs 122 in all at 10% less, 120 at 11%, 119 at 12%, 117 at 13% and at 14%, and 115 at 15%. The step to 115 was worth about ten games in a hundred, and the Stormriders were short by eight in the default match (42 in a hundred over four sets of maps as the game was), by two to four in 2v2s and by seven to nine in duels. Five sevenths of the step, 117, is seven games in a hundred by that arithmetic: level in the match the game is made for, a little over in 2v2s, a little under in duels. So the price is 13% less: 52 food and 65 gold.

**Rounds seven and eight: the game with 13% built in** (1,416 and 1,368 games on GitHub, and 1,080 duels and 360 2v2s on a developer's machine). Round seven: the Stormriders' default match on all five sets of maps, the other three factions' on the two new sets, and the Stormriders' 2v2s on the new 2v2 maps. Round eight: all four against each other in duels and 2v2s on the maps of the record, and the other three factions' default match on the third new set. On a developer's machine the Stormriders' duels and their 2v2s on the old maps, played as a trial on the old game (`lancer13`), which is the same game: the build ended the first eight duels of the trial's ladder on the trial's hashes, and the 360 duels with all four were played both ways, by the trial on a developer's machine and by the build in round eight, and ended on the same hashes, every one (they are counted once).

| Hard against Hard, a side of Stormriders against a side of each other faction | Lancers 10% less, as the game was | 13% less, as it is now | 15% less |
|---|---|---|---|
| The default match, seed 33200 | 30 of 78 (38%) | 45 of 79 (57%) | 41 of 78 (53%) |
| The default match, seed 36800 | 29 of 76 (38%) | 36 of 76 (47%) | 36 of 83 (43%) |
| The default match, seed 37900 | 40 of 81 (49%) | 40 of 81 (49%) | 48 of 80 (60%) |
| The default match, seed 38000 | 36 of 84 (43%) | 45 of 80 (56%) | 44 of 87 (51%) |
| The default match, seed 38100 | 31 of 78 (40%) | 34 of 75 (45%) | 43 of 79 (54%) |
| The five sets | 166 of 397 (42%) | 200 of 391 (51%) | 212 of 407 (52%) |
| 2v2s, seed 36400 | 168 of 344 (49%) | 172 of 347 (50%) | 186 of 346 (54%) |
| 2v2s, seed 37500 | 163 of 352 (46%) | 179 of 339 (53%) | 173 of 344 (50%) |
| Duels, seed 36000 | 138 of 358 (39%); played again 148 and 143 | 168 of 358 (47%) | 162 of 356 (46%) |
| Duels, seed 37100 | 159 of 360 (44%) | 156 of 360 (43%) | 172 of 359 (48%) |
| Duels between Medium bots, seed 38300 | 157 of 360 (44%) | 188 of 360 (52%) | 193 of 359 (54%) |

| All four against each other | Lancers 10% less | 13% less | 15% less |
|---|---|---|---|
| The default match (seeds 37900 and 38000): the Stormriders | 141 of 317 (44%) | 166 of 320 (52%) | 180 of 326 (55%) |
| The default match: Thornwood | 166 of 325 (51%) | 166 of 327 (51%) | 168 of 329 (51%) |
| The default match: the League | 165 of 318 (52%) | 159 of 322 (49%) | 159 of 322 (49%) |
| The default match: Valemark | 176 of 336 (52%) | 160 of 333 (48%) | 150 of 337 (45%) |
| Duels (seed 23500): the League | 99 of 180 (55%) | 94 of 180 (52%) | 85 of 180 (47%) |
| Duels: Thornwood | 101 of 180 (56%) | 92 of 179 (51%) | 98 of 180 (54%) |
| Duels: the Stormriders | 77 of 179 (43%) | 90 of 179 (50%) | 96 of 180 (53%) |
| Duels: Valemark | 82 of 179 (46%) | 83 of 180 (46%) | 81 of 180 (45%) |
| 2v2s (seeds 22000 and 22200): a side with the Stormriders against a side with Thornwood | 211 of 459 (46%) | 221 of 464 (48%) | 256 of 457 (56%) |
| 2v2s: a side with the League against a side with Valemark | 252 of 455 (55%) | 249 of 460 (54%) | 249 of 461 (54%) |

Round eight added the third new set (seed 38100) for the other three factions, so the default match can be read with every faction against every other on three sets of 48 maps, as the game is now:

| The default match now (seeds 37900, 38000 and 38100), won by four of | Against the League | Against Thornwood | Against Valemark | Against the Stormriders | Against the three |
|---|---|---|---|---|---|
| The League | | 81 of 159 | 96 of 164 | 67 of 151 | 244 of 474 (51%) |
| Thornwood | 78 of 159 | | 84 of 169 | 84 of 154 | 246 of 482 (51%) |
| The Stormriders | 84 of 151 | 70 of 154 | 83 of 163 | | 237 of 468 (51%) |
| Valemark | 68 of 164 | 85 of 169 | | 80 of 163 | 233 of 496 (47%) |

- **With every faction against every other, the four are closer than they have been.** On the two sets where all three prices were played, four in a hundred lie between the first and the last in the default match, where it was eight as the game was and eleven with 15%; in duels six, where it was thirteen. On the three sets the League, Thornwood and the Stormriders are within one game in a hundred of each other, and Valemark is four under.
- **One pairing of the six stands out in the default match: the League beats Valemark,** in 96 games of 164 (59%). It is uneven from set to set, 58 of 112 on the first two and 38 of 52 on the third, and it was 62 in a hundred on the maps of the League's own section. That pairing is all of what Valemark is short by there: against Thornwood and against the Stormriders it wins half. Thornwood beats the Stormriders in 84 of 154 (55%) and the Stormriders beat the League in 84 of 151 (56%); neither is more than that many games can say by chance.
- **The Stormriders are level in the default match:** over every game of it with the Stormriders on one side they win 281 of 550 (51%), where they won 231 of 549 (42%) as the game was and 300 of 566 (53%) with 15%; with the third set of round eight for the other three factions it is 318 of 623 (51%). On their own five ladders 68 games went to them and 41 away.
- **On the Stormriders' own ladders 13% gave more than the arithmetic had said:** nine games of the default match in a hundred, not seven, which is nearly all of what 15% gave there (51 and 52). Where the two prices differ is against all three others at once: 52 and 55 games of the default match in a hundred on the two sets, 50 and 53 duels, and 48 and 56 2v2s for their side against Thornwood's. On every one of those 13% is the nearer to level, and on none is it further from level than these rounds can tell from nothing.
- **In 2v2s they are level, by both kinds of ladder.** On their own ladders the Stormriders win 351 games of 686 over the old maps and the new (51%), where they won 331 of 696 (48%) as the game was and 359 of 690 (52%) with 15%; on the old maps alone 13% moved next to nothing (172 of 347, where 168 of 344: 61 games went to them and 63 away). With all four on the maps of the record a side with the Stormriders wins 221 games of 464 against a side with Thornwood (48%), where it won 211 of 459 as the game was and 256 of 457 with 15%.
- **In duels it is worth four in a hundred between Hard bots** (324 of 718 on the two sets, where 10% won 297 of 718 and 15% 334 of 715), which leaves a Stormrider at 45 in a hundred against the other three in turn and at 50 with all four on the maps of the record. Between Medium bots it is worth nine: 188 of 360, where 157 of 360.
- **Nothing else moved.** The 384 games of round seven without Stormriders ended on the hashes of round five, every one, and so did the 300 of round eight on the maps of the record (180 duels and 120 2v2s) on the hashes they had in the League's section.

**What was changed.** One number and the line that says it. `FACTIONS.stormriders` in `src/sim/defs.ts` multiplies the lancer's price by 0.87, where it was 0.9: 52 food and 65 gold, where anybody pays 60 and 75 and the Stormriders paid 54 and 68. The second of their three lines for the player reads "Outriders cost 25% less, Lancers 13% less". `tests/factions.test.ts` holds the line against the number, and holds the spears' counter at a purse where the price shows in the count (21 lancers for the price of anybody's 18). Bots weigh a soldier by the price of its kind and not by what its owner paid ([The Stormriders](#the-stormriders)), so the cheaper lancer makes no army look weaker to them. `scripts/ladder.ts` keeps the two new figures of a game line. The trials are out of `scripts/trials.ts` again.

**What stayed.** A match without the Stormriders is bit for bit the match it was: the 384 games of round seven that have none ended on the hashes of round five, as the 384 of round six had, the 300 of round eight on the maps of the record ended on the hashes of the League's section, and a duel of Valemark against Thornwood ends where it did (below). No faction's bonuses count in Keepfall, so a Keepfall match is the match it was whoever plays it. The reference games, each played twice with the same hash and no error inside the simulation (the bots of a `bench.ts` game take the four factions in turn, so every standard game here with four players or more has a Stormrider in it and is a new game, as it must be):

| Game | Ended on, before | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 3011639461 | 3464475749 |
| The same with `camps=0` | 1625630970 | 3059461555 |
| The same with `wilds=0 camps=0` | 695708793 | 3958223075 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 3957104904 | 425423175 |
| The 2v2 with `heroes=1` | 2481512227 | 823197330 |
| The 4v4 with `heroes=1` | 3498663059 | 105463353 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | 359545620 | 359545620 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | 2903198753 | 2903198753 |
| `npx tsx scripts/bench.ts 4 30 steppe 7 4,4,4,4 teams=2v2` | 3065967538 | 940589419 |
| The same with `heroes=1` | 2782749112 | 2478401225 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1` (Valemark against Thornwood) | 2228741084 | 2228741084 |

**Left open.**

- *Valemark.* Last of the four now, by four to six games in a hundred: 47 of the default match with every faction against every other, 46 duels, and in 2v2s a side with it wins 46 in a hundred against a side with the League (211 of 460). In the default match what it is short by is what it loses to the League, 68 games of 164, where it wins half against Thornwood and against the Stormriders; in duels on the maps of the record it lost most to Thornwood (24 of 60) and was level with the League. It is the next question: begin as here, a side of it against a side of each other faction at all three sizes (`fa=valemark fb=cycle`) on maps that nothing has been played on, each ladder played twice, then its bonuses out one at a time, and a candidate against all four before it is built in.
- *Thornwood* was left as it is. On new maps it is level with the League and Valemark in the default match, and ahead of Valemark in duels and 2v2s; if it still stands out once Valemark has been looked at, the lever is its faster training and not its wood.
- *Why Thornwood's wood is so steep.* The whole bonus is worth 30 duels in a hundred, two for each of its fifteen points, and the last two points cost seven. Nothing in the rules has a step in it there: a villager's load grows by the bonus every tick (`gacc` in `src/sim/units.ts`). So it is either the bots, which wait for the whole price of a thing before they start it, or chance: two points cost three duels in a hundred on one set of maps and eleven on the other.
- *The Stormriders between people.* Between bots they are level in the default match now, and no longer under it on purpose: the step that would have left them a little under was not found, since 13% gave nearly all of what 15% gave. What they have besides (faster riders, a cheap outrider, villagers that get away on foot) is worth more to a person than to a bot, so they may be strong in a person's hands, and only matches between people can say. The number to turn back is the lancer's price, and 12% less (53 food and 66 gold) and 11% (53 and 67) are the steps that were not played.
- *The Stormriders in duels and at other levels.* 45 duels in a hundred between Hard bots against the other three in turn and 50 with all four on the maps of the record; 52 between Medium bots. Their team games between Medium bots, and everything between Brutal ones, were not played.
- *The cavalry's health* (5% more) was the other way to the same place in team games, and did less in duels. The two together were not played.
- *Thornwood's tile of range* is worth the same from the Crown Age as not at all between bots. What it is worth to a player who steps back with archers is not known.
- *The archers' army against the riders'.* With the armies named it leads at every size of match: 57 duels in a hundred (203 of 359 on seed 36200), 55 2v2s and 56 4v4s. The infantry army is level with the riders' in duels (178 of 359) and a little under the archers' (168 of 359). That is the bots' tables (`COMPOSITION`, `ANSWERS`) and not the factions.
- *A set of maps has a lean.* 48 maps of the default match say where a faction stands to within about five games in a hundred, and 180 duel maps to within three. A claim smaller than that needs more maps than any round here played.
- *People.* All of this is bots against bots, as before.

**Seeds used here:** 36000 and 37100 (180 maps each, duels), 36400 and 37500 (180 maps each, 2v2), 36800, 36900, 37000, 37900, 38000 and 38100 (48 maps each, 4v4), 38300 (180 maps, Medium duels), 36200 (180 maps, duels with the armies named), and again 33200, 33300, 23500, 22000 and 22200.

## Valemark

The last section left Valemark the last of the four, by a little: with every faction against every other between Hard bots, four of Valemark won 47 games of the default match in a hundred where the other three won 51 each, a Valemark bot 46 duels in a hundred, and a side with Valemark 46 2v2s against a side with the League ([The two ends](#the-two-ends-thornwood-and-the-stormriders), "Left open"). This section is what was asked about it, what the matches said and what was changed (pull request 29): 10,080 games in six rounds on GitHub and 6,944 more on a developer's machine, none with an error inside the simulation.

**In short.** Valemark was behind by a little at every size of match. Its cheaper farms are most of what it has between bots (fourteen duels in a hundred), the health of its infantry is worth six, and its faster houses and watchtowers nothing that could be seen; and it is ahead where every bot fields infantry and behind where every bot fields archers or riders. More health did nothing, because health counts in blows, and a farm that yields faster was too steep. The price of a farm was the one fine dial: at 35% less (39 wood) Valemark came out first of the four in the default match, and at a third less (40 wood) it is over level at no size. So its farms cost a third less now. On four sets of maps that nothing had been played on, four of Valemark won 42 games of the default match in a hundred against four of another faction without that and 53 with it, and with every faction against every other over seven sets they win half. What the step moved is one pairing: Valemark wins 58 games of the default match in a hundred against the League, where it won 43. The League had been level in the default match by what it won against Valemark, and it is the last of the four there now, with 46 in a hundred, and still the first in duels and 2v2s; Thornwood leads the default match with 54. Those two are the next question. A match without Valemark is bit for bit the match it was.

**How it was measured.** As the two ends were. `scripts/ladder.ts fa=valemark fb=cycle` gives side A Valemark in every game and side B each of the other factions in turn. A bonus taken out, or a candidate, is a trial (`scripts/trials.ts`) played on the maps of the game without it, and "changed hands" are the games Valemark won with the change and lost without it, against those the other way round. A ladder is played again before its figure is trusted: the trial `vsame` let Valemark's houses and watchtowers go up 39.99% faster, where it is 40%, which changes no strength and every game. A candidate goes to maps that nothing has been played on, and it is set against all four factions before it is built in.

**Where it stood.** A side of Valemark against a side of each other faction, by the game as it was:

| Hard against Hard | Valemark won | Against the League | Against Thornwood | Against the Stormriders |
|---|---|---|---|---|
| Duels, new maps (seed 38500) | 165 of 359 (46%) | 54 of 120 | 49 of 120 | 62 of 119 |
| 2v2s, new maps (seed 38700) | 169 of 347 (49%) | 56 of 113 | 55 of 116 | 58 of 118 |
| The default match, seed 37900 | 37 of 82 (45%) | 14 of 28 | 12 of 29 | 11 of 25 |
| The same, played again | 46 of 84 (55%) | 14 of 30 | 16 of 27 | 16 of 27 |
| The default match, seed 38000 | 40 of 84 (48%) | 13 of 28 | 15 of 30 | 12 of 26 |
| The same, played again | 37 of 79 (47%) | 11 of 26 | 14 of 27 | 12 of 26 |
| The default match, seed 38100 | 38 of 85 (45%) | 7 of 26 | 17 of 30 | 14 of 29 |
| The same, played again | 41 of 81 (51%) | 12 of 24 | 12 of 25 | 17 of 32 |

- **Behind by a little at every size.** On maps that nothing had been played on Valemark won 46 duels in a hundred, which is what it won on the maps of the record (83 of 180), and 49 2v2s. In the default match its own ladders gave 46 in a hundred over the three sets by the first draw and 51 by the second.
- **Two draws of one set differ by as much as Valemark was behind.** The first set gave 37 games of 82 and then 46 of 84: nine games on 48 maps, with nothing changed that has a strength. The duels were steadier, 165 of 359 and 165 of 360, though 62 games went each way between the two draws.
- **What it lost to was not one faction.** In the default match it was the League (34 games of 82 and again 37 of 80, where it won 44 of 89 and 42 of 79 against Thornwood), as the last section saw. In duels it was Thornwood (49 of 120 and again 48 of 120), and against the League it won 54 of 120 both times.

**What a game line says about it.** Every game line of a ladder holds the minute of each age, the villagers at minutes 10 and 20 and what each side's living soldiers cost at four minutes of the match (the last section added those). Four of Valemark against four of another faction, in the 496 decided games of the default match that the last section played with every faction against every other, per player:

| Four of Valemark against four of | The Citadel Age, minute | Villagers at minute 20 | Soldiers at minute 12, in what they cost | At minute 16 | At minute 20 | At minute 24 |
|---|---|---|---|---|---|---|
| The League (Valemark won 68 of 164) | 12.1 against 12.4 | 60 against 58 | 660 against 540 | 1,040 against 1,090 | 2,090 against 2,030 | 4,730 against 4,960 |
| Thornwood (85 of 169) | 12.1 against 12.6 | 60 against 58 | 670 against 560 | 970 against 1,100 | 2,090 against 2,170 | 4,380 against 4,490 |
| The Stormriders (80 of 163) | 12.1 against 12.8 | 60 against 57 | 670 against 550 | 970 against 1,100 | 2,090 against 2,070 | 4,620 against 4,320 |

Valemark is not behind in its economy: it has two or three villagers more at minute 20 than anybody and reaches the Citadel Age a third to two thirds of a minute sooner. Its soldiers come early, a fifth more than anybody's at minute 12, because swords come from the first building a bot has and cost little gold; four minutes later it has a tenth fewer than Thornwood or the Stormriders, and from minute 20 it is level. Against the League, the one faction it lost to in the default match as the game was, it had a twentieth fewer at minute 24.

**Round one: the army, and what its bonuses are worth** (1,944 games on GitHub, and 3,240 duels on a developer's machine). A Valemark bot fields the infantry army five times in six (`pickStyle()`), and the health of its infantry is worth most in that army. With `sa=` and `sb=` every bot of both sides fields the same one:

| Hard against Hard, Valemark against the other three | The default match (seed 37900) | Duels (seed 38500) |
|---|---|---|
| The armies as the bots draw them | 37 of 82 (45%); played again 46 of 84 (55%) | 165 of 359 (46%) |
| Every bot the infantry army | 46 of 85 (54%) | 193 of 358 (54%) |
| Every bot the archers' army | 31 of 78 (40%) | 173 of 358 (48%) |
| Every bot the riders' army | 31 of 78 (40%) | 168 of 359 (47%) |

- **Valemark is ahead where every bot fields the infantry army, and behind where none does.** With the infantry army on both sides it won 54 games of the default match in a hundred and 54 duels; with the archers' army 40 and 48, and with the riders' 40 and 47. The health of its infantry is a bonus for one army of the three: in that army it is worth what this table says, and in the other two Valemark has its farms and little else.
- **So a part of where Valemark stands is the army its bots draw**, five times in six the infantry army. As the bots draw their armies it won 46 duels in a hundred, less than with any one army on both sides: its infantry meets the armies the others favour, and between Hard bots with the armies named the infantry army is a little under the archers' in duels (168 of 359) and level with the riders' ([The two ends](#the-two-ends-thornwood-and-the-stormriders), "Left open"). That is the bots' tables and not the faction, and nothing was changed for it here.

Its three bonuses, taken out one at a time, and three candidates:

| Hard against Hard, Valemark against the other three | Duels (seed 38500) | Changed hands | The default match (seed 37900) | Changed hands | 2v2s (seed 38700) | Changed hands |
|---|---|---|---|---|---|---|
| Valemark as it was | 165 of 359 (46%) | | 37 of 82 (45%); played again 46 of 84 (55%) | 18 for, 13 against | 169 of 347 (49%) | |
| Infantry with everybody's health (`nohp`) | 143 of 359 (40%) | 58 for, 80 against | 27 of 80 (34%) | 8 for, 17 against | not played | |
| Farms at everybody's price (`nofarm`) | 114 of 360 (32%) | 43 for, 94 against | 23 of 81 (28%) | 9 for, 19 against | not played | |
| Houses and watchtowers at everybody's pace (`nobuild`) | 157 of 360 (44%) | 72 for, 81 against | not played | | not played | |
| Infantry with 20% more health, where it is 15% (`hp20`) | 164 of 360 (46%) | 53 for, 54 against | 50 of 86 (58%) | 19 for, 9 against | 171 of 342 (50%) | 60 for, 58 against |
| Farms that yield 5% faster (`farms5`) | 210 of 360 (58%) | 99 for, 55 against | 48 of 73 (66%) | 25 for, 12 against | 196 of 349 (56%) | 86 for, 63 against |
| Infantry that costs 10% less (`footcost`) | 195 of 358 (54%) | 89 for, 60 against | 53 of 80 (66%) | 22 for, 10 against | not played | |

(In the default match the games that changed hands are counted against the first of the two draws.)

- **The cheaper farms are most of what Valemark has.** Without them it won 32 duels in a hundred where it won 46, and 23 games of 81 in the default match. A bot lays a farm for every villager it sends to food once the food that lies about its hall is eaten, and it lays one only when it can pay for it (`assign()` in `ai.ts`), so a farm at 42 wood where everybody pays 60 comes sooner every time, for the whole match.
- **The health of its infantry is worth six duels in a hundred**, and more where four armies meet four: without it Valemark won 27 games of 80 in the default match.
- **The faster houses and watchtowers are worth nothing that 360 duels can see.** Without them Valemark won 157 of 360, and 72 games went its way against 81 the other way, which is what two draws of the same game do.
- **Farms that yield faster are too steep.** One part in twenty more food from a farm gave Valemark 58 duels in a hundred, 56 2v2s and 48 games of 73 in the default match: twelve duels in a hundred for five points, nearly what its cheaper farms are worth altogether. A bonus of that kind would have to be one or two in a hundred, which is not a line that a player can read or feel.
- **Infantry that costs a tenth less was too much as well** (195 duels of 358 and 53 games of 80 in the default match), and it would have been a fourth line.

**Round two: smaller steps** (1,680 games on GitHub, and 1,440 duels on a developer's machine). Each is one number in a line Valemark has: the health of its infantry at 20%, and its farms at 35% and at 40% less, which is 39 and 36 wood where it paid 42. The default match was played on the three sets where Valemark's had been played by the game as it was, and that game was played again on each of them, so that every set has two draws to read a step against (the three sets are given in the order of their seeds):

| Hard against Hard, Valemark against the other three | Duels (seed 38500) | Changed hands | The default match (seeds 37900, 38000, 38100) | 2v2s (seed 38700) | Changed hands |
|---|---|---|---|---|---|
| Valemark as it was | 165 of 359 (46%) | | 115 of 251 (46%): 37 of 82, 40 of 84, 38 of 85 | 169 of 347 (49%) | |
| The same, played again | 165 of 360 (46%) | 62 for, 62 against | 124 of 244 (51%): 46 of 84, 37 of 79, 41 of 81 | not played | |
| Infantry with 20% more health (`hp20`) | 164 of 360 (46%) | 53 for, 54 against | 127 of 247 (51%): 50 of 86, 38 of 80, 39 of 81 | 171 of 342 (50%) | 60 for, 58 against |
| Farms at 35% less (`farm35`) | 183 of 360 (51%) | 77 for, 59 against | 135 of 249 (54%): 48 of 83, 43 of 85, 44 of 81 | 158 of 344 (46%) | 63 for, 73 against |
| Farms at 40% less (`farm40`) | 192 of 358 (54%) | 91 for, 64 against | 143 of 251 (57%): 52 of 87, 45 of 88, 46 of 76 | 178 of 351 (51%) | 75 for, 70 against |

- **Five points more health do nothing, because health counts in blows.** A sword of Valemark has 46 health and would have 48: either stands ten blows of a sword (5 a blow), six arrows (9 against infantry) and five blows of a lancer (10). A spear has 48 and would have 50, and the same holds for it. So the duels and the 2v2s did not move, and the 50 of 86 that the first set of the default match gave is what that set had given the game as it was on its second draw (46 of 84): the other two sets gave 38 of 80 and 39 of 81.
- **The price of a farm answers evenly.** Three wood off a farm, and three more: 46, 51 and 54 duels in a hundred, and 48 (the two draws together), 54 and 57 games of the default match. The 2v2s are the size at which Valemark was behind least, and neither step shows there: 46 and 51 in a hundred where it was 49, which is what two draws of one game differ by.
- **40% less is too much**: 54 duels in a hundred and 57 games of the default match, for a faction that was behind by four and by two to four.
- **So the first candidate was 35% less**, a farm for 39 wood.

**Round three: 35% less against all four factions** (1,944 games), on the maps where the last section left its word on the four. The other three factions' default matches on the three sets, in which the games against Valemark are the ones that change, every faction against every other in 2v2s (seeds 22000 and 22200) and in duels (seed 23500). The 876 games of the round that have no Valemark in them ended on the hashes they had.

| Every faction against every other | As the game was | Farms at 35% less |
|---|---|---|
| The default match: Valemark | 233 of 496 (47%); with its own ladders played again 242 of 489 (49%) | 272 of 499 (55%) |
| The default match: Thornwood | 246 of 482 (51%) | 247 of 472 (52%) |
| The default match: the League | 244 of 474 (51%) | 222 of 476 (47%) |
| The default match: the Stormriders | 237 of 468 (51%) | 222 of 479 (46%) |
| 2v2s: a side with Valemark | 211 of 460 (46%) | 220 of 451 (49%) |
| Duels: Valemark | 83 of 180 (46%) | 86 of 179 (48%) |

- **In the default match 35% is a step too far.** Valemark came out first of the four with 55 games in a hundred, and the League and the Stormriders went to 47 and 46. It is what the Stormriders' lancers did at 15% less in the last section, and it is on the wrong side of level for the same reason: a faction is brought up to the others, not past them.
- **In 2v2s and in duels the same step only brings it level**: 49 and 48 in a hundred.
- **So the three sizes do not ask for the same price.** Why is not known. A decided game of the default match lasts 48 minutes in the mean and a duel 35, so a cheaper farm has longer to count in it; but a 2v2 lasts 43, and the 2v2s answered least. The default match is the one the game is made for, so the price is set by it, and the candidate became the step below.

**Round four: a third less against all four factions** (1,152 games on GitHub, and 2,160 duels on a developer's machine). A farm for 40 wood, which is the step between: the default match on the same three sets with every faction against every other, Valemark's own ladders and the other three's; duels with all four on the maps of the record; and duels on a second set of maps that nothing had been played on (seed 38900), beside the game as it was. The 576 games of the round on GitHub that have no Valemark in them ended on the hashes they had, and so did the 180 such duels.

| Every faction against every other | As the game was | Farms at a third less (40 wood) | Farms at 35% less (39 wood) |
|---|---|---|---|
| The default match: Valemark | 233 of 496 (47%); played again 242 of 489 (49%) | 231 of 489 (47%) | 272 of 499 (55%) |
| The default match: Thornwood | 246 of 482 (51%) | 260 of 474 (55%) | 247 of 472 (52%) |
| The default match: the League | 244 of 474 (51%) | 222 of 470 (47%) | 222 of 476 (47%) |
| The default match: the Stormriders | 237 of 468 (51%) | 240 of 473 (51%) | 222 of 479 (46%) |
| Duels: Valemark | 83 of 180 (46%) | 83 of 180 (46%) | 86 of 179 (48%) |
| 2v2s: a side with Valemark | 211 of 460 (46%) | 219 of 461 (48%), from round five | 220 of 451 (49%) |

| Valemark against the other three, in duels | As the game was | Farms at a third less | Farms at 35% less |
|---|---|---|---|
| The maps of round one (seed 38500) | 165 of 359 (46%); played again 165 of 360 | 174 of 359 (48%) | 183 of 360 (51%) |
| New maps (seed 38900) | 187 of 360 (52%); played again 165 of 360 (46%) | 183 of 359 (51%) | 200 of 358 (56%) |

- **A third less is over at no size.** On these maps, with every faction against every other, four of Valemark won 47 games of the default match in a hundred with it, as they had without, and a Valemark bot 46 duels in a hundred, as it had.
- **By its own ladders it cannot be told from the game as it was.** Its duels are nine games up on the first set and level on the maps of the record; on the new set they are four under one draw of the game as it was and eighteen over the other. Two wood in 42 is a small step, and these ladders see three games in a hundred at best.
- **The draw decides more than the step.** On the new duel maps Valemark as it was won 187 duels of 360, where it had won 46 in a hundred on each of the other two sets, and that looked like a set that leans its way. Played again on the same maps it won 165: 59 duels went to it and 81 away, six in a hundred between two draws of one game, for a faction whose distance from level is in question by less than that. (The two draws of the first set had agreed to a game, 165 and 165.) On those maps 35% less took it to 200 of 358.
- **One pairing's draw moves a faction's total.** No game between two of the other three changed in any of these rounds: they ended on the same hashes. Thornwood still read 51, 50, 55 and 52 games of the default match in a hundred on these three sets, by four plays of its games against Valemark alone (the game as it was twice, and the two prices), of which it won 50, 48, 61 and 53 in a hundred. No price explains that: a cheaper farm does not make Valemark lose to Thornwood, and on the four new sets of round five the same step moved that pairing the other way. A pairing is some 160 games, a third of what a faction plays, and thirteen in a hundred between its plays are four in the faction's total, so four in a hundred is what such a table can be wrong by. The League's figure is another matter. It read 51 by both plays of the game as it was and 47 at both prices, because Valemark won 54 and 55 games in a hundred against it with the cheaper farm where it had won 41 and 44, and round six found the same on new maps: that is the price, not the draw.

**The run of prices.** What no single step shows, the four prices together do. Valemark against the other three, by the price of its farm (60 wood is the farm without its bonus, from round one):

| A farm costs | The default match, every faction against every other (three sets) | The default match, Valemark's own ladders (the same three sets) | Duels (seed 38500) | 2v2s (seed 38700) |
|---|---|---|---|---|
| 60 wood, as anybody's | not played | 23 of 81 (28%), one set | 114 of 360 (32%) | not played |
| 42 wood, as it was | 233 of 496 (47%); played again 242 of 489 (49%) | 115 of 251 (46%); played again 124 of 244 (51%) | 165 of 359 (46%); played again 165 of 360 | 169 of 347 (49%) |
| 40 wood | 231 of 489 (47%) | 119 of 243 (49%) | 174 of 359 (48%) | not played |
| 39 wood | 272 of 499 (55%) | 135 of 249 (54%) | 183 of 360 (51%) | 158 of 344 (46%) |
| 36 wood | not played | 143 of 251 (57%) | 192 of 358 (54%) | 178 of 351 (51%) |

- **The duels climb evenly**, by a game and a third in a hundred for each wood: 46, 48, 51 and 54.
- **The default match climbs a little faster and, as played, not evenly.** In Valemark's own ladders it is 48 (the two draws together), 49, 54 and 57, and with every faction against every other nothing for the first two wood and seven for the third. No step in the rules is known there, and the ladders do not need one: a straight line through the four figures of Valemark's own ladders, weighted by their games, runs from 48 at 42 wood through 51 at 40 and 53 at 39 to 57 at 36, and none of the four is further from it than two in a hundred, which is less than any of them is good to. By the line a wood is worth a game and a half of the default match in a hundred, and four of Valemark win half their default matches at a price between 41 and 40 wood. In duels, where Valemark starts lower, the same reckoning says 39 or 40.

**Round five: a third less on maps of its own** (2,208 games). Three things that round four had left: four sets of the default match that nothing had been played on (seeds 39300, 39400, 39500 and 39600), Valemark against the other three, as the game was and with farms at a third less; 2v2s with every faction against every other on the maps of the record; and duels between Medium bots on new maps (seed 39700), a level that no round had asked of Valemark.

| Hard against Hard but for the last row | As the game was | Farms at a third less | Changed hands |
|---|---|---|---|
| The default match, four new sets: Valemark against the other three | 134 of 317 (42%): 32 of 78, 34 of 78, 33 of 83, 35 of 78 | 179 of 336 (53%): 42 of 87, 45 of 83, 49 of 87, 43 of 79 | 72 for, 39 against |
| There, against the League | 47 of 104 | 68 of 112 | 29 for, 13 against |
| Against Thornwood | 36 of 101 | 55 of 112 | 28 for, 11 against |
| Against the Stormriders | 51 of 112 | 56 of 112 | 15 for, 15 against |
| 2v2s, every faction against every other: a side with Valemark | 211 of 460 (46%) | 219 of 461 (48%) | |
| 2v2s: a side with the League | 249 of 460 (54%) | 242 of 461 (52%) | |
| 2v2s: a side with Thornwood | 243 of 464 (52%) | 238 of 465 (51%) | |
| 2v2s: a side with the Stormriders | 221 of 464 (48%) | 227 of 465 (49%) | |
| Duels between Medium bots, new maps: Valemark against the other three | 174 of 359 (48%) | 186 of 358 (52%) | 87 for, 75 against |

- **On the new maps Valemark was further behind than on the old, and a third less brings it level.** As the game was, four of Valemark won 42 games in a hundred against four of another faction there, and no more than 45 on any of the four sets, where the three old sets had given 46 by one draw and 51 by the other. With farms at a third less it won 53. 72 games went its way and 39 the other way, and every set moved the same way (z +2.9 by map over the 192 maps).
- **So the step that the old maps could not tell from nothing is a real one.** On the three old sets a third less stood at 119 of 243, between the two draws of the game as it was (115 of 251 and 124 of 244). Over all seven sets it is 298 of 579 (51%), where the game as it was won 249 of 568 (44%) by the first draw of the old sets and 258 of 561 (46%) by the second.
- **On these sets it gains against the League and against Thornwood**: 29 games for and 13 against, and 28 and 11; against the Stormriders 15 went each way. (Against Thornwood the old sets had gone the other way, and round six adds the two up.)
- **In 2v2s the four are closer with it than without**: 52, 51, 49 and 48 in a hundred, where it was 54, 52, 48 and 46. The 120 games of the two ladders that have no Valemark in them ended on the hashes they had.
- **Between Medium bots Valemark was hardly behind**, 48 duels in a hundred, and with the step it wins 52: 87 duels went its way and 75 the other, which two draws of one game do as well.

**The choice: a third less.** Valemark's farms cost a third less now, 40 wood. Four things speak for that price. It is over level at no size of match and at neither level that was asked: with every faction against every other four of Valemark win half their games of the default match over seven sets of maps (round six, below), a side with it wins 48 2v2s in a hundred, and a Valemark bot wins 46 to 51 duels in a hundred between Hard bots, by the set of maps, and 52 between Medium ones. It is the price at which the run of prices on the old maps put level in the default match, the match the game is made for, and on maps that no price was picked on it took four of Valemark from 42 games in a hundred to 53. The step after it is known to be too far: 39 wood put Valemark first of the four. And it is a line that a player reads at a glance: "Farms cost a third less". What it is not is a fine measurement. Two wood were worth nothing that could be seen on three sets of maps and eleven games of the default match in a hundred on four others, about six over all seven, and nothing here says more than that. One thing speaks against it, and it came last: what the step gave Valemark in the default match it took from the League (round six, below). The choice is listed for the owner in the roadmap's decisions with that, to change at a word.

**Round six: where the four stand now** (1,152 games, by the game as built). The default match of the other three factions on the four new sets, a third of whose games are against Valemark. With Valemark's own ladders of round five, that is every faction against every other on 192 maps that no price was picked on, and with round four's three old sets on 336:

| The default match now, seven sets of 48 maps, won by four of | Against the League | Against Thornwood | Against Valemark | Against the Stormriders | Against the three |
|---|---|---|---|---|---|
| Thornwood | 185 of 373 | | 214 of 379 | 206 of 364 | 605 of 1,116 (54%) |
| The Stormriders | 211 of 377 | 158 of 364 | 200 of 391 | | 569 of 1,132 (50%) |
| Valemark | 222 of 384 | 165 of 379 | | 191 of 391 | 578 of 1,154 (50%) |
| The League | | 188 of 373 | 162 of 384 | 166 of 377 | 516 of 1,134 (46%) |

| Against the three, by the sets | The three old sets, as the game was | The three old sets now | The four new sets now |
|---|---|---|---|
| Thornwood | 246 of 482 (51%) | 260 of 474 (55%) | 345 of 642 (54%) |
| The Stormriders | 237 of 468 (51%) | 240 of 473 (51%) | 329 of 659 (50%) |
| Valemark | 233 of 496 (47%) | 231 of 489 (47%) | 347 of 665 (52%) |
| The League | 244 of 474 (51%) | 222 of 470 (47%) | 294 of 664 (44%) |

- **Valemark is level in the default match.** Over the seven sets four of Valemark win 578 games of 1,154 against four of another faction (z by map +0.1): 47 in a hundred on the three old sets, where the step did not show, and 52 on the four new ones. Over everything that was played of the game as it was, the three old sets with every faction against every other and its own ladders on the four new ones, they had won 45 (367 of 813).
- **Nearly all of what it gained, it took from the League.** As the game was, Valemark won 43 games in a hundred against the League: 68 of 164 on the old sets and 47 of 104 in its own ladders on the new. It wins 58 now, 86 of 160 on the old sets and 136 of 224 on the new. Against the Stormriders it won 48 and wins 49; against Thornwood 45 and 44. Two wood off a farm turned one pairing round and left the other two where they were.
- **So the League has taken Valemark's place in the default match.** It stood at 51 games in a hundred on the old sets as the game was, with what it won against Valemark. It stands at 47 there now and at 44 on the new sets: 516 of 1,134 over the seven (z by map -2.6). Against Thornwood it wins half, and against the Stormriders 44 in a hundred, as it has since their lancers became cheaper. In duels and in 2v2s it is still the first of the four.
- **And Thornwood leads the default match**, with 605 games of 1,116 (z by map +2.4): 55 in a hundred on the old sets and 54 on the new. It beats the Stormriders in 57 games of a hundred and Valemark in 56, and wins half against the League.
- **Over the three sizes the four are closer than they were; in the default match alone they are not.** In a hundred, with every faction against every other between Hard bots:

| | The default match, as the game was (three sets) | Now (seven sets) | 2v2s, as the game was | Now | Duels, as the game was | Now |
|---|---|---|---|---|---|---|
| Thornwood | 51 | 54 | 52 | 51 | 51 | 52 |
| The Stormriders | 51 | 50 | 48 | 49 | 50 | 50 |
| Valemark | 47 | 50 | 46 | 48 | 46 | 46 |
| The League | 51 | 46 | 54 | 52 | 52 | 52 |

As the game was, Valemark was the last at every size and the League the first, or level with the first, at every size. Now Valemark is level in the default match and the last in duels and 2v2s, by less in 2v2s; the League is the last in the default match and the first in duels and 2v2s. No faction is last everywhere, and the two ends of the default match are the League and Thornwood, eight or nine games in a hundred apart, where they were Valemark and the three others, four apart on the old sets (on the new ones only Valemark's own ladders were played of the game as it was, and it stood at 42 in them).

**What was changed.** One number and the line that says it. `FACTIONS.valemark` in `src/sim/defs.ts` multiplies the farm's price by two thirds, where it was 0.7: 40 wood, where anybody pays 60 and Valemark paid 42. The second of its three lines for the player reads "Farms cost a third less". `tests/factions.test.ts` holds the line against the number. The trials are out of `scripts/trials.ts` again. And the game as built is the trial: it played 48 duels between Hard bots, twelve between Medium ones, twelve 2v2s and eight games of the default match that the trial had played, and each ended on the trial's hash.

**A check that held by where its looks fell.** One test did not pass with the new price, and the bot was not what was wrong. `tests/balance.test.ts` plays a Hard bot of Valemark for twenty minutes and looks every half minute at what its villagers are on; with 330 stone banked and nothing to spend it on, no more than one of them may still be mining it. With a farm at 40 wood that game is another game, and one look found two. A thrifty bot takes its miners off stone one a decision, and never one with ore in hand, so a pile that passes 330 while the last two carry their load to the camp is a pile the bot has done all it can about: ten to 35 seconds later they are gone. The check had asked at once, and it had held by where its looks fell: by the game as it was, a look falls on such a moment on two seeds in twelve. It gives the pile one look to show now, as the check on gold beside it gives the gold three; it counts that such a look was reached; and a bot that keeps villagers on stone whatever its pile still fails it.

**What stayed.** A match without Valemark is bit for bit the match it was: the 876 games of round three that have none ended on the hashes they had, and so did the 576 of round four, the 180 duels without it on the maps of the record and the 120 such 2v2s of round five, 1,752 games in all and every one of them. No faction's bonuses count in Keepfall, so a Keepfall match is the match it was whoever plays it. The reference games, each played twice with the same hash and no error inside the simulation (the bots of a `bench.ts` game take the four factions in turn beginning with Valemark, so every standard game here that names no factions has a Valemark bot in it and is a new game, as it must be):

| Game | Ended on, before | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 3464475749 | 3049877002 |
| The same with `camps=0` | 3059461555 | 4053931972 |
| The same with `wilds=0 camps=0` | 3958223075 | 2651195033 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 425423175 | 2868183828 |
| The 2v2 with `heroes=1` | 823197330 | 597574947 |
| The 4v4 with `heroes=1` | 105463353 | 2738572915 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | 359545620 | 359545620 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | 2903198753 | 2903198753 |
| `npx tsx scripts/bench.ts 4 30 steppe 7 4,4,4,4 teams=2v2` | 940589419 | 679057650 |
| The same with `heroes=1` | 2478401225 | 1836785749 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1` (Valemark against Thornwood) | 2228741084 | 4167173110 |
| The duel with `factions=thornwood,solari` | 1761486578 | 1761486578 |
| The 2v2 with `factions=thornwood,solari,stormriders,thornwood` | 4117782273 | 4117782273 |
| The 4v4 with `factions=thornwood,solari,stormriders,thornwood,solari,stormriders,thornwood,solari` | 884625079 | 884625079 |

**Left open.**

- *The League in the default match.* The last of the four there now, with 46 games in a hundred over seven sets, and the first in duels and 2v2s still. Its gold bonus was made a third smaller when it led at every size ([The Solari League](#the-solari-league)); since then the Stormriders' cheaper lancers beat it in 56 games of the default match in a hundred and Valemark's cheaper farms in 58. It is the next question, and it is a question about the default match alone: what is given back to it there must not put it further ahead in duels and 2v2s. The farm's price is the other half of the same pairing. At 42 wood the League beat Valemark in 57 games of a hundred and at 40 Valemark beats the League in 58; 41 wood was not played.
- *Thornwood at the top of the default match.* 54 games in a hundred over seven sets, with 57 against the Stormriders and 56 against Valemark. The last section left it as it is on the strength of two new sets on which it stood level; seven sets say that it leads. The dial named there is its faster training, not its wood.
- *Valemark in duels and 2v2s.* With every faction against every other a Valemark bot still wins 46 duels in a hundred between Hard bots, and a side with it 48 2v2s. The farm could mend that only at the price of the default match, where 39 wood put it first.
- *The army.* Valemark is ahead where every bot of both sides fields the infantry army and behind where every bot fields archers or riders. With the infantry army on both sides it won 54 games in a hundred of the default match and of duels; with the archers' army 40 and 48, with the riders' 40 and 47. Its bots field the infantry army five times in six, and the health of its infantry is a bonus for that army alone. So a part of where it stands is where the infantry army stands among the three, which is the bots' tables and not the faction: the archers' army leads the riders' at every size of match with the armies named ([The two ends](#the-two-ends-thornwood-and-the-stormriders), "Left open"), and that is the next thing to be looked at there.
- *Why two wood count, and why against the League.* A bot lays a farm only when it holds the farm's whole price and what is due before it (`assign()` in `src/sim/ai.ts`), so a price is a threshold as well as a sum, and nothing here measured which of the two it is. Nor is it known why the step shows against the League and against nobody else, or why the 2v2s answered least to every price that was played.
- *The health of the infantry is a bonus in steps.* Against the plain blow of a sword the next value that is a blow more is 27% (51 health); between it and the 15% it has, nothing changes but what an upgrade to a weapon or to armour happens to make of it.
- *Medium and Brutal.* Between Medium bots Valemark wins 52 duels in a hundred now, on one set of 180 maps. Its team games between Medium bots, and everything between Brutal ones, were not played.
- *People.* All of this is bots against bots. A bot lays a farm by a rule, when it sends a villager to food and can pay; a person lays one when they choose, and what two wood are worth to a person is not in any of these numbers.

**Seeds used here:** 38500 and 38900 (180 maps each, duels), 38700 (180 maps, 2v2), 39300, 39400, 39500 and 39600 (48 maps each, 4v4), 39700 (180 maps, Medium duels), and again 37900, 38000, 38100, 23500, 22000 and 22200.

## The map and the army a bot picks

The last section left two ends in the default match, Thornwood first with 54 games in a hundred and the League last with 46, and said they were the next to be asked ([Valemark](#valemark), "Left open"). This section is what came of asking (pull request 30). It began as a look at the games that had been played already, and what they said was larger than either end. Then the plain mend was tried and dropped, in 2,592 games, and the finding was asked again on new maps in 1,152 more. All of it is Hard bots against Hard bots unless it says otherwise, and no game had an error inside the simulation.

**In short.** A faction's standing between bots goes with the kind of map, and by more than the factions differ from each other: four of Thornwood win 66 games of the default match in a hundred on the forest map and 41 on the open one, and four Stormriders 43 and 57. It is the army and not the bonuses. A whole side of archers holds the forest and loses the open map, the more so the larger the teams, and a faction's bots field the faction's army wherever they are. So "Thornwood leads the default match" and "the archers' army leads the riders'", which the last two sections left open as two things, are one thing, and neither is a number to change. The plain mend, a bot that weighs the map when it picks its army, was built behind a switch and measured: its side won no more games, and where every bot did it nearly a third of the forest games had no winner within the hour. It was taken out again. Asked again on maps that nothing had been played on, the finding came back between Hard bots, where a whole side of archers won 81 forest games in a hundred against a whole side of riders and 41 on the steppe, and between Brutal ones in the forest. Between Medium bots the map decides nothing, and their riders' army beats their archers' in six games of the default match in ten on every map, which is new and is left open. Nothing in the game is changed. The ladder says every result by map now, and that is how a figure is read from here on.

**What the games already played said.** Every ladder plays its maps in turn, a third of its games on each of the three kinds, and every figure in the sections above is a share over all three. Read by the kind of map, the seven sets of the default match in which every faction has met every other ([Valemark](#valemark), round six: 2,268 decided games between Hard bots) come apart:

| The default match, won by four of | On Gloamwood, the forest | On Marchwood | On the Highgrass Steppe, the open map | On all three |
|---|---|---|---|---|
| Thornwood | 231 of 351 (66%) | 216 of 381 (57%) | 158 of 384 (41%) | 605 of 1,116 (54%) |
| The Stormriders | 151 of 350 (43%) | 193 of 384 (50%) | 225 of 398 (57%) | 569 of 1,132 (50%) |
| Valemark | 180 of 360 (50%) | 178 of 388 (46%) | 220 of 406 (54%) | 578 of 1,154 (50%) |
| The League | 151 of 365 (41%) | 176 of 373 (47%) | 189 of 396 (48%) | 516 of 1,134 (46%) |

- **A faction's standing goes with the map, and by more than the factions differ.** Thornwood, the first of the four over the three maps, is the first by far in the forest and the last by far in the open: 25 games in a hundred lie between its two ends, where eight lie between the first and the last faction over all the maps. It beats each of the other three in the forest (59, 70 and 68 games in a hundred against the League, the Stormriders and Valemark) and loses to each of them on the steppe (40, 41 and 43).
- **The Stormriders are its mirror**, 43 in the forest and 57 in the open, and the pairing of the two runs from 70 games in a hundred for Thornwood in the forest to 59 for the Stormriders on the steppe.
- **On any one map the four are further apart than the table of the four says.** Between the first and the last there are 25 games in a hundred in the forest, eleven on Marchwood and sixteen on the steppe. A match is played on one map. And a new skirmish opens on the steppe unless its player picks another (`defaultSetup()` in `src/client/menu.ts`), where Thornwood is the last of the four and not the first.
- **It was so before the last two changes.** On the three sets where the game after pull request 28 was played with every faction against every other, Thornwood won 64, 52 and 37 games in a hundred by the map and the Stormriders 40, 49 and 62.
- **And at every size.** In duels with every faction against every other (seed 23500, 60 duels of a faction on each map) Thornwood wins 68, 50 and 37 in a hundred.

**It is the army, not the bonuses.** A faction's bots field the army its bonuses are for five times in six (`pickStyle()` in `src/sim/ai.ts`): Thornwood's the archers' army, the Stormriders' the riders', Valemark's the infantry army, and the League's any of the three. Two kinds of ladder on record tell the faction from the army. With the same army named for every bot of both sides, what is left is the faction:

| Thornwood against the other three, the same army on both sides | Gloamwood | Marchwood | Steppe |
|---|---|---|---|
| The default match, the three armies together (the game before pull request 28, seed 33200) | 45 of 76 (59%) | 45 of 86 (52%) | 43 of 80 (54%) |
| Duels, the archers' army on both sides (seed 36000) | 66 of 120 | 68 of 118 | 64 of 120 |
| Duels, the riders' | 60 of 120 | 62 of 119 | 68 of 120 |
| Duels, the infantry army | 65 of 120 | 63 of 119 | 61 of 120 |
| Duels, the armies as its bots and the others' draw them | 74 of 120 (62%); played again 75 of 120 | 73 of 120 (61%); played again 78 of 120 | 62 of 120 (52%); played again 57 of 120 |

With the armies level, Thornwood stands the same on every map: 53, 54 and 54 duels in a hundred. With the armies its bots and the others' bots draw, it is ten in a hundred better in the forest than in the open. And with the factions in rotation and the armies named, what is left is the army:

| Hard against Hard, the armies named | Gloamwood | Marchwood | Steppe | All three |
|---|---|---|---|---|
| The default match (seeds 36900 and 37000): archers against riders | 43 of 58 (74%) | 30 of 53 (57%) | 20 of 54 (37%) | 93 of 165 (56%) |
| Archers against infantry | 33 of 49 (67%) | 27 of 54 (50%) | 18 of 52 (35%) | 78 of 155 (50%) |
| Infantry against riders | 31 of 58 (53%) | 24 of 59 (41%) | 27 of 60 (45%) | 82 of 177 (46%) |
| 2v2s (seeds 18000 and 21000, the game of pull request 23): archers against riders | 127 of 203 (63%) | 114 of 201 (57%) | 94 of 205 (46%) | 335 of 609 (55%) |
| Archers against infantry | 133 of 201 (66%) | 114 of 200 (57%) | 91 of 210 (43%) | 338 of 611 (55%) |
| Infantry against riders | 113 of 203 (56%) | 98 of 207 (47%) | 98 of 206 (48%) | 309 of 616 (50%) |
| Duels (seed 36200): archers against riders | 70 of 119 (59%) | 72 of 120 (60%) | 61 of 120 (51%) | 203 of 359 (57%) |
| Archers against infantry | 63 of 120 (52%) | 69 of 119 (58%) | 59 of 120 (49%) | 191 of 359 (53%) |
| Infantry against riders | 67 of 120 (56%) | 61 of 119 (51%) | 50 of 120 (42%) | 178 of 359 (50%) |

- **The archers' army holds the forest and loses the open map.** On these two sets, in a 4v4 on Gloamwood it beats the riders' army in three games of four and the infantry army in two of three; on the steppe it loses five games of eight to either. The figures on record for the armies, "the archers' army leads the riders' by 56 games in a hundred" and "the three are level in 2v2s", are the means of that.
- **The larger the teams, the more the map decides.** Between the forest and the steppe the pairing of archers and riders moves by eight duels in a hundred, by seventeen 2v2s and by 37 games of a 4v4.
- **So the two things the last sections left open are one thing.** "Thornwood leads the default match" and "the archers' army leads the riders'" are the forest, and what Thornwood loses on the steppe is the same army in the wrong place. Why the forest is the archers' is not measured here. The likely reading is the plain one: on a trail between the trees the spearmen at the front of that army fill the way, every archer behind them shoots, and lancers have no way round; in the open they come from every side.
- **Medium bots do not show it, and Brutal bots show half of it**, on the little that was played of them with the armies named (2v2s only): between Medium bots the archers' army won 17 games of 42 against the riders' in the forest, and between Brutal ones 42 of 69 there and 35 of 75 on the steppe, where it beat the infantry army in 53 of 83. Round two, below, asks both in the default match.

**The trial: a bot that weighs the map.** If the army decides and the map decides for the army, the plain mend is a bot that looks at the map before it picks. So `pickStyle()` was given a switch for the time of the asking (`lean`, in `scripts/trials.ts`): on a map with a line in a table, a bot drew its army by weight, the map's weight for each of the three armies, times ten for the army its faction's bonuses are for. Ten to one and one is the five times in six of the game as it is, so a map whose three weights are equal changed nothing. Two tables were played. The strong one gave the forest 30 to 1 to 1 for archers, riders and infantry and the steppe 1 to 30 to 20: every bot but a quarter of the Stormriders' and Valemark's fields archers in the forest, and on the steppe five Thornwood bots in six leave their archers. The mild one gave 6 to 1 to 1 and 1 to 6 to 4: in the forest a third of the Stormriders' and Valemark's bots and three League bots in four field archers, and on the steppe half of Thornwood's still do. Marchwood had no line and was drawn for as ever. Round one was 1,152 games of the default match on GitHub and 1,440 duels on a developer's machine, between Hard bots, with no error in any.

| Only side A's bots weigh the map; both sides lead the same factions | On Gloamwood | On the steppe | Both |
|---|---|---|---|
| The default match, the strong table (seeds 39900 and 40000) | 36 of 72 | 42 of 91 | 78 of 163 (48%) |
| The default match, the mild table (the same maps) | 39 of 73 | 44 of 89 | 83 of 162 (51%) |
| Duels, the strong table (seed 40200) | 190 of 360 | 187 of 360 | 377 of 720 (52%) |
| Duels, the mild table (the same maps) | 184 of 360 | 190 of 360 | 374 of 720 (52%) |

- **A side whose bots weigh the map is not the better side.** In the default match it won 161 games of 325, and on neither map and with neither table more than 39 of 73. This is the one kind of ladder that says whether a change makes a bot better ([The armies](#the-armies)), and it says that this one does not.
- **In duels there may be two games in a hundred in it, which is less than two draws of one ladder differ by** ([Valemark](#valemark), round four). What there is of it is the League's: a League bot, which has no army of its own and takes the map's for nothing, won 203 duels of 360 against a League bot that drew as ever, and the other three factions 548 of 1,080. A Thornwood bot that weighed the steppe with the strong table, which takes it off its archers five times in six, won 38 duels of 90.
- **What whole sides promise is small in a side of several, and it did not show.** In the forest games of the strong table side A's bots fielded archers six times in seven and side B's one time in three. If an army counted, in a side of several, for a quarter of what a side of four of it counts for, and for what it is worth in the hands of its own faction (below), the strong table would be worth some eight forest games in a hundred and two on the steppe, and the mild one about half as much: about 175 of these 325 games, where 161 were won. Two tables on two sets of maps cannot tell 175 from 161 for certain. They do say that weighing the map is worth no more in a side of several than whole sides promise, and nothing says that it is worth as much.

**Where the map and the faction pull apart.** Three of the twelve pairs of a faction and a map have a faction's army against the map's: the Stormriders and Valemark in the forest, and Thornwood on the steppe. Four ladders set four of a faction with the map's army against four of the same faction with its own (seed 40100, 96 games each):

| The default match, four of a faction against four of the same | The map's army won |
|---|---|
| The Stormriders on Gloamwood, archers against their riders | 51 of 81 (63%) |
| Valemark on Gloamwood, archers against its infantry | 40 of 70 (57%) |
| Thornwood on the steppe, riders against its archers | 36 of 76 (47%) |
| Thornwood on the steppe, infantry against its archers | 46 of 87 (53%) |

- **A faction's own army does better in its hands**, by eleven to fourteen games in a hundred for the Stormriders and for Thornwood and by three for Valemark: that is what lies between these figures and the same pairings with the factions in rotation (77, 60, 61 and 64 over four sets of maps; round two, below).
- **In the forest the archers' army is the better one even in the hands of a faction whose bonuses are for another**, when the whole side takes it. **On the steppe Thornwood's archers are as good as anything else it could field.** So what Thornwood loses on the open map it does not lose by its bots' choice, and a rule for the steppe would have cost it its bonuses for nothing.

**With every bot weighing the map.** Every faction's default match on a set of maps where the game as it is had been played (seed 39300, the strong table; 384 games, of which the 128 on Marchwood ended on the hashes they had, as they had to):

| Won by four of | On Gloamwood, as the game is | With every bot weighing the map | On the steppe, as the game is | With every bot weighing the map |
|---|---|---|---|---|
| Thornwood | 42 of 57 (74%) | 27 of 53 (51%) | 20 of 56 (36%) | 24 of 55 (44%) |
| The Stormriders | 24 of 55 (44%) | 18 of 43 (42%) | 32 of 63 (51%) | 34 of 57 (60%) |
| Valemark | 24 of 57 (42%) | 24 of 41 (59%) | 35 of 61 (57%) | 30 of 58 (52%) |
| The League | 24 of 59 (41%) | 19 of 39 (49%) | 32 of 58 (55%) | 24 of 54 (44%) |
| Games with a winner within the hour | 114 of 128 | 88 of 128 | 119 of 128 | 112 of 128 |

- **The four come closer in the forest**, from 33 games in a hundred between the first and the last to 17, on one set of maps and some fifty games a cell. On the steppe 16 lie between them where 21 did, and the order is another.
- **And the forest stops ending.** Where nearly every bot fields archers, 40 forest games of 128 had no winner within the hour, where 14 had. It is the same thing seen from the other side: an army that holds a trail holds it against its like as well. Of Valemark's 96 forest games of archers against infantry above, 26 had no winner.

**So the switch was taken out, and a bot picks its army as it did.** No ladder saw a side win by it. What whole sides promise for it is a few games in a hundred, in the forest. Against that, where every bot fields the map's army nearly a third of the forest games have no winner within the hour; a player who meets the Stormriders in the forest meets archers, and the factions that the game tells apart by their armies look alike on two maps of three; and what it would level, the four factions on one kind of map, is a figure that only whole sides of one faction show. `pickStyle()` says in its comment that the map has no say and that this was asked.

**Round two: the finding again, on new maps.** With nothing left to try, the second round asked the finding itself, in the game as it is and on maps that nothing had been played on: the three armies against each other in the default match with the factions in rotation, 1,152 games with no error. Six ladders were between Hard bots on two new sets, and six between Medium and Brutal bots, of whom only 2v2s had been played with the armies named.

| The default match, the armies named, on maps that nothing had been played on | Gloamwood | Marchwood | Steppe | All three |
|---|---|---|---|---|
| Hard (seeds 40400 and 40500): archers against riders | 38 of 47 (81%) | 29 of 54 (54%) | 23 of 56 (41%) | 90 of 157 (57%) |
| Archers against infantry | 28 of 52 (54%) | 29 of 56 (52%) | 20 of 54 (37%) | 77 of 162 (48%) |
| Infantry against riders | 40 of 55 (73%) | 25 of 54 (46%) | 25 of 58 (43%) | 90 of 167 (54%) |
| Hard, with the two sets on record: archers against riders | 81 of 105 (77%) | 59 of 107 (55%) | 43 of 110 (39%) | 183 of 322 (57%) |
| Archers against infantry | 61 of 101 (60%) | 56 of 110 (51%) | 38 of 106 (36%) | 155 of 317 (49%) |
| Infantry against riders | 71 of 113 (63%) | 49 of 113 (43%) | 52 of 118 (44%) | 172 of 344 (50%) |
| Medium (40600 and 40700): archers against riders | 26 of 62 (42%) | 23 of 63 (37%) | 26 of 63 (41%) | 75 of 188 (40%) |
| Medium (40600): archers against infantry | 19 of 31 | 17 of 31 | 15 of 31 | 51 of 93 (55%) |
| Brutal (40800 and 40900): archers against riders | 32 of 38 (84%) | 23 of 44 (52%) | 23 of 50 (46%) | 78 of 132 (59%) |
| Brutal (40800): archers against infantry | 14 of 21 | 9 of 20 | 13 of 23 | 36 of 64 (56%) |

- **Between Hard bots the finding came back.** On the two new sets a whole side of archers won 81 forest games in a hundred against a whole side of riders and 41 on the steppe, where the two sets on record had 74 and 37. Over the four sets it is 77 and 39, with Marchwood between them at 55.
- **The forest has an order and the steppe has the other one.** Over the four sets, in the forest the archers' army beats the infantry army (60 in a hundred) and the riders' (77), and the infantry army beats the riders' (63). On the steppe the riders' army beats the infantry army (56) and the archers' (61), and the infantry army beats the archers' (64). Over the three maps the pairings come out at 57, 49 and 50: what is on record as three armies that are level but for the archers' lead over the riders' ([The armies](#the-armies)) is the mean of two orders. One cell is less sure than the rest: the infantry army against the riders' in the forest stood at 53 on the sets on record and at 73 on the new ones.
- **Between Medium bots the map decides nothing, and the riders' army leads on every map.** The archers' army won 42, 37 and 41 games in a hundred against it by the map, 75 of 188 in all (z by map -2.9). In 2v2s the two had been level, 58 of 125 for the archers' ([The armies](#the-armies)), and it was 2v2s that the armies were levelled in. A Medium bot fields its shares and does not answer the enemy's army, and what its riders are worth grows with the teams. This is the level a new skirmish gives its bots. It is not mended here.
- **Between Brutal bots the forest is the archers' as it is between Hard ones**, 32 games of 38 against the riders', **and the steppe is nobody's**, 23 of 50.
- **How often a match ends goes with the level.** Between Medium bots 281 of these 288 games had a winner within the hour, in 40 minutes on average. Between Hard bots 486 of 576 had one, in 47 to 48 minutes. Between Brutal bots 196 of 288 had one, and of their 96 forest games 59.

**What was changed.** Nothing in the game. `src/sim` differs from the game of pull request 29 by the comment on `pickStyle()`, and the reference game `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` ends on 3049877002 as it did. `scripts/ladder.ts` prints one line more in the summary of a ladder that played more than one kind of map: `by map, side A won: gloamwood 43 of 58, marchwood 30 of 53, steppe 20 of 54`. `scripts/trials.ts` is empty again, and its header says what this trial was.

**How a figure is read from here on.**

- *By map.* A ladder plays the kinds of map in turn, so its total is a mean over them, and the two ends of that mean lie further apart than most things a ladder is asked about. A figure for a faction or an army is read from the line `by map, side A won` first. The sections above are not rewritten: their figures are right as means over three maps, and a match is played on one.
- *A whole side of a kind is a magnifying glass.* The default match of four of a faction against four of another, and a ladder with an army named for a whole side, both set a side that is all of one kind against a side that is all of another. That is what makes a difference large enough to see in a hundred games. It is not the match people play, where the bots of a side lead factions drawn one by one and field several armies. What one faction or one army is worth in such a side is not measured, since a ladder cannot name a faction for one seat; a quarter of what four are worth is a reckoning, and round one could not tell it from nothing.
- *Before a faction's bonus is blamed for a lead on one map,* play it with the same army on both sides (`sa=archers sb=archers`). Thornwood's lead in the default match was looked for in its bonuses twice ([The two ends](#the-two-ends-thornwood-and-the-stormriders), [Valemark](#valemark)) before it was read by map.

**Left open.**

- *The League.* The last of the four in the default match with 46 games in a hundred, and under half on every kind of map (41, 47 and 48), so its place is not the map's doing as Thornwood's is. It is still the first in duels and 2v2s. The one thing found here that moves it, a League bot that takes the map's army (203 duels of 360), moves it where it leads already. Its three bonuses a part at a time at all three sizes, and Valemark's farm at 41 wood, are what is left to ask ([Valemark](#valemark), "Left open").
- *Why a trail is the archers'.* Nothing here measured the fight itself: the arena has no terrain. The plain reading is that on a trail the spearmen at the front of that army fill the way, every archer behind them shoots, and lancers have no way round, while in the open they come from every side. If the forest is found too much the archers', between people or between bots, the mend is not in the pick. It is in what the other two armies bring against a line of archers (`COMPOSITION`, `ANSWERS`) or in the width of the trails (`mapgen.ts`).
- *Forest games that do not end.* Over the seven sets, 183 forest games of 896 between Hard bots had no winner within the hour, 133 on Marchwood and 104 on the steppe; where nearly every bot fields archers it is one forest game in three. A match can be given a time limit or a Concord ([Concord and the time limit](#concord-and-the-time-limit)), and none of these ladders had one.
- *A faction as one of four.* What a faction is worth in a side of several factions, by map, which is what a match with friends is. It needs a ladder that can name a faction for one seat, and, at a quarter of what whole sides show, some thousands of games a figure.
- *The armies between Medium bots in the default match.* A whole side of riders beats a whole side of archers in 60 games of a hundred there, on every kind of map (113 of 188), and the archers' army beat the infantry army in 51 of 93. Two pairings were played, on two sets and on one, and the third not at all. A Medium bot fields its shares and no answers, so a mend is in the shares (`COMPOSITION`), measured at the size of the default match, which the levelling of the armies was not.
- *Brutal's games that do not end.* A third of the default match between Brutal bots with the armies named has no winner within the hour (92 of 288), and two forest games in five (37 of 96).
- *People.* All of this is bots against bots. Whether a person holds a trail with archers as a bot does, and whether a person on the steppe rides them down, is in none of these figures.

**Seeds used here:** 39900 and 40000 (48 maps each, 4v4, the forest and the steppe only), 40100 (48 maps, 4v4, one kind of map a ladder), 40200 (180 maps, duels, one kind of map a ladder), 40400, 40500, 40600, 40700, 40800 and 40900 (48 maps each, 4v4), and again 39300.

## The guard of a bot's town

The first of the roadmap's next things had two halves. The tools for people came with pull request 31: patrol routes, rounds, and a stance for the soldiers a building makes. This section is the other half (pull request 32): bots that use a stance at home. The roadmap asked for it because "the defenders they leave at home can be baited". Looking at how they were baited found something larger than the stance, and the mend is in what a bot does about a threat as much as in how its soldiers stand. It was measured in two ways: in a town with a rider riding round it and with raiders walking in, 70 runs, and in 3,360 matches in which the bots of one side guard their town and the bots of the other do not. No run and no match had an error inside the simulation.

**In short.** A bot from Medium up guards its town now. The soldiers it has at home stand on the defensive stance, so a rider that shows itself draws nobody off. What comes near a hall and is no real attack is met by a picket, a few soldiers worth twice what has come, while the army waits where it was and sets out when its time comes. A real attack is everybody's, as it was. As the game was, anything at all within sight of a hall, one outrider, took every soldier the bot had at home, again at every decision, and for as long as it was there the bot neither set out nor led its wave on: a player with one rider could hold a Hard bot's whole army in its town. The stance alone, which is what the roadmap named, mends a tenth of that. Between bots, who do not bait each other, the guard costs nothing that these matches can see and wins duels: with one side guarding and the other not, the side that guards won 529 duels of 955 (55 in a hundred, and more than half at each of the three levels) and 1,094 team games of 2,195 (50 in a hundred). Two cells of the nine lean under a half and neither is told from it: Hard 2v2s at 48 in a hundred and Brutal 4v4s at 45, each over three sets of maps. An Easy bot does none of it and can still be led about. Bots still do not patrol, and that is a choice: a bot sees the whole map, so a patrol would tell it nothing, and it would put soldiers away from the army that has to be together before it sets out.

**What a bot did about anything near its town.** In the army control of `think()` a bot looks for the nearest enemy unit that is not a villager within 18 tiles of one of its halls (`threat`; the number has a name now, `THREAT_NEAR`). While there was one, the first branch of the control was taken, whatever the unit was and however many stood behind it:

- every soldier within 50 tiles of home that was free was sent at it by attack-move, again at every decision, which is twice a second for a Hard bot;
- the bot did not set out on an attack whose time had come, since that is a later branch;
- a bot whose wave was out did not lead it on, and its reserve at home did not follow;
- and nobody was called back to the rally point.

On top of that every soldier was on the aggressive stance, so between two decisions each went after what it saw by itself, as far as six tiles beyond its sight from where it began. The roadmap's limitation said that the defenders could be baited because they were aggressive. The stance was the smaller half: with every soldier on the defensive stance and nothing else changed, the bot's own order still sent the whole army after one rider (the middle column of the table below).

**The guard.** Three things, from Medium up (`Level.guard`, and the constants `GUARD_*` beside `RAID_WORTH` in `src/sim/ai.ts`):

- *At home, the defensive stance.* A soldier within `GUARD_HOME` tiles of its bot's first hall that is not in the wave, not in the picket and not on a job (a Concord errand, the camp, the beast) stands on the defensive stance. Everybody else is aggressive, as a bot's soldiers always were. The bot sets a stance only where it differs, at the end of the army control, so a wave that has just set out is aggressive from its first step and a soldier that comes home is defensive again.
- *An alarm.* The bot adds up what the enemy's soldiers within `GUARD_HOME` of any of its halls are worth. From `RAID_WORTH`, which is five swords, it is a real attack: every soldier is aggressive and everybody goes, by the branch that was there. A Brutal bot's call for its army to come home is an alarm too.
- *A picket.* Less than that is met by a picket: soldiers worth `GUARD_RATIO` times what has come and never fewer than `GUARD_LEAST`, the nearest to the threat first. They are the same soldiers while the threat lasts, they are aggressive, and they are sent at it by attack-move as everybody used to be. A soldier of the picket that has got further than `GUARD_REACH` from every hall is called back with a plain move, so a picket cannot be led away either. The picket is taken out of the army for that decision, and the rest of the control goes on as if nothing were there: the army gathers, sets out when its time has come, and a wave that is out is led on.

So one outrider draws three soldiers, three swords six, four swords eight, and five swords everybody. `GUARD_REACH` is more than `THREAT_NEAR`, or a picket would be called back from what it was sent at, and it is less than `GUARD_HOME` by what the farthest-sighted unit sees, so whatever a picket can see from where it may go has been counted for the alarm.

A regent, the bot that holds a dropped player's seat, meets a threat with a picket too, and leaves every stance as its player set it.

**A rider round the town.** A bot plays alone against a seat that does nothing, on the steppe, for twelve minutes. Then an outrider of that seat rides a circle round the bot's Great Hall for a minute and a half, 10 or 14 tiles out, given a new point of the circle twice a second. Medium, Hard and Brutal, three seeds and both circles, which is eighteen runs, played three ways. Two of the eighteen are left out, in which the bot's army was already on its way to the enemy when the rider came. The rally point of a bot is eight tiles from its hall, toward the middle of the map. In the middle column the bot is the bot it was and every soldier of it is held on the defensive stance, which is the stance and nothing else.

| A rider circling the town for 90 seconds, 16 runs | As the game was | With the defensive stance alone | With the guard |
|---|---|---|---|
| How far the soldiers were from their rally point, on average | 9.9 tiles (8.7 to 11.5 by the run) | 8.9 tiles (7.5 to 11.9) | 4.4 tiles (3.5 to 6.4) |
| Share of the time a soldier spent more than ten tiles from it | 53% (40 to 77) | 47% (34 to 69) | 17% (0 to 31) |
| Most soldiers more than ten tiles from it at one moment | every soldier, in every run | every soldier, in every run | one to four; thirteen in one run, when the attack set out |
| Tiles the soldiers walked, all together | 790 (300 to 1,219) | 700 (348 to 1,225) | 337 (167 to 815) |
| The rider was brought down | in 8 runs | in 12 runs | in 13 runs |
| The bot set out on its attack while the rider was there | never | never | twice |

- **As the game was, the whole army followed the rider.** In every run every soldier was more than ten tiles from the rally point at some moment, and on average the army was as far from it as the rider's circle. The soldiers walked more than twice as far as with the guard, in a string behind the rider, which is how a player's archers would want to find them.
- **The stance alone is a tenth of the mend.** With every soldier defensive and the bot as it was, the army was 8.9 tiles from its rally point where it had been 9.9, every soldier was still far out at some moment of every run, and the bot still never set out. A stance governs what a soldier does by itself, and it was the bot's order that sent them.
- **With the guard three or four soldiers go and the rest stand.** The rider passes within a few tiles of the rally point on its circle, and the soldiers there strike at it as it passes and do not follow. It comes down more often, not less.
- **And the bot's attack is its own again.** In two runs the bot's time to attack came while the rider was about, and it set out, with the picket still after the rider. In the same two runs as the game was, the bot had the soldiers and stayed. In one of them, a Hard bot with sixteen soldiers, that was for the whole minute and a half.

**Raiders in the town.** The same town of a Hard bot, twelve minutes in, with seven or eight soldiers at home. Raiders appear 16 tiles from the hall, on open ground, and attack-move at it. Seconds until the last of them was down:

| Raiders, on two seeds | As the game was | With the guard |
|---|---|---|
| Three swords | 29 and 21 | 29 and 21 |
| Four archers | 26 and 24 | 26 and 24 |
| Two lancers, from the side | 52 and 58 | 53 and 58 |
| Eight swords, which is a real attack | 35 and 38 | 43 and 38 |

- **A raid is cleared as fast as it was.** With seven or eight soldiers at home a picket worth twice three swords or twice two lancers is most of them, and it meets the raid as the army used to.
- **A real attack is met by everybody, as it was.** In one of the two runs the last raider took eight seconds longer: when the attack is down to four swords it is no alarm any more, the picket goes on with it, and the others turn back to their posts.

**A picket on the defensive stance was tried first, and it went.** The first form put the picket on the defensive stance as well, with the post at the threat. It cleared small raids a third slower (37 seconds where it took 26, 37 for 29, 34 for 24), and after a real attack the last raider lived 99 seconds where it had lived 35. A trace of that run showed why. A defensive soldier takes a target that is within its leash by the straight line. When the way to it is a detour longer than the leash, round a building or a stand of trees, the soldier sets out, is called back by the leash half way, walks back, and takes the same target again. Two soldiers did that for a minute. So the picket is aggressive and is bounded by `GUARD_REACH` and a call back, which is a rule about where it is and not about how far it has walked. With that the raids are cleared in the seconds above. The stance itself still has that habit, for a player's defensive soldiers too, and it is on the roadmap (item 1, "Left, and smaller").

**The matches.** Bots do not bait each other: a bot's outrider claims waystones and walks off from soldiers, and its army comes as a wave. So no ladder can say what the guard is for. A ladder can say what the guard costs between bots, and that was asked the way a change to a bot is asked ([The armies](#the-armies)): the bots of side A guard and the bots of side B do not (`try=guard.A`), the two sides lead the same factions (`fa=cycle fb=mirror`), every bot draws its army as ever, and every map is played from both seats. Round one was twelve ladders, 2,160 games: the three levels that guard, each in duels, 2v2s and 4v4s. Three of its nine cells read under a half, the Hard 2v2s and the Brutal 2v2s and 4v4s, and a lean on one set of maps is not a finding, so round two played those three again on two new sets each, and the Medium 2v2s on one: seven ladders, 1,200 games. z is by map: for every map, the games the guarding side won less the games the other won, the sum of that over the root of the sum of its squares.

| Won by the side that guards | Round one | Round two, on new maps | Both, with z by map |
|---|---|---|---|
| Medium: duels | 192 of 360 (53%) | | 192 of 360 (53%), +1.5 |
| Medium: 2v2s | 122 of 239 (51%) | 126 of 238 (53%) | 248 of 477 (52%), +1.0 |
| Medium: 4v4s, two sets | 47 of 96 and 51 of 96 | | 98 of 192 (51%), +0.4 |
| Hard: duels | 202 of 358 (56%) | | 202 of 358 (56%), +2.9 |
| Hard: 2v2s | 105 of 226 (46%) | 110 of 231 (48%) and 114 of 230 (50%) | 329 of 687 (48%), -1.3 |
| Hard: 4v4s, three sets | 40 of 82, 52 of 88 and 40 of 80 | | 132 of 250 (53%), +1.0 |
| Brutal: duels | 135 of 237 (57%) | | 135 of 237 (57%), +2.4 |
| Brutal: 2v2s | 62 of 133 (47%) | 69 of 125 (55%) and 66 of 133 (50%) | 197 of 391 (50%), +0.2 |
| Brutal: 4v4s | 28 of 62 (45%) | 34 of 69 (49%) and 28 of 67 (42%) | 90 of 198 (45%), -1.5 |
| All duels | 529 of 955 (55%) | | 529 of 955 (55%), +3.9 |
| All 2v2s | 289 of 598 (48%) | 485 of 957 (51%) | 774 of 1,555 (50%), -0.2 |
| All 4v4s | 258 of 504 (51%) | 62 of 136 (46%) | 320 of 640 (50%), 0.0 |
| All team games | 547 of 1,102 (50%) | 547 of 1,093 (50%) | 1,094 of 2,195 (50%), -0.2 |
| Everything | 1,076 of 2,057 (52%) | 547 of 1,093 (50%) | 1,623 of 3,150 (52%), +2.0 |

| Won by the side that guards, both rounds | Gloamwood | Marchwood | Steppe |
|---|---|---|---|
| Duels | 174 of 319 (55%) | 186 of 316 (59%) | 169 of 320 (53%) |
| 2v2s | 259 of 516 (50%) | 256 of 511 (50%) | 259 of 528 (49%) |
| 4v4s | 104 of 200 (52%) | 110 of 217 (51%) | 106 of 223 (48%) |

- **In duels the side that guards wins 55 in a hundred,** at every level (53, 56 and 57) and on every kind of map (55, 59 and 53), and by map that is well beyond chance (z +3.9). Nothing else in these matches is.
- **In team games the two sides are level:** 774 2v2s of 1,555 and 320 4v4s of 640. By level it is 346 of 669 for Medium, 461 of 937 for Hard and 287 of 589 for Brutal.
- **Two cells lean under a half, and neither is told from it.** Hard 2v2s read 46, 48 and 50 on their three sets, 329 of 687 in all. Brutal 4v4s read 45, 49 and 42 on theirs, 90 of 198. Six cells of team games that were all truly level would show one as low as the lower of these one time in three, and the six z of the team games (+1.0, +0.4, -1.3, +1.0, +0.2, -1.5) are what six draws of nothing look like. But these games cannot say that nothing is there either: 198 decided games put a cell within seven in a hundred, and the Brutal 4v4s were under a half on all three sets. It is written down as open, below.
- **Nothing else sets the two sides apart.** In every one of the nineteen ladders the two sides had the same soldiers, in what they cost, at minutes 12, 16, 20 and 24, to within five in a hundred and now one ahead, now the other. Over all of them the side that guards slew the great beast 2,736 times of 5,408 and cleared 20,908 camps of 41,912.
- **How often a match ends is as it was.** No winner within the hour: 5 duels of 960, 77 2v2s of 1,632 and 128 4v4s of 768. By level it is 3 games of 1,032 between Medium bots, 73 of 1,368 between Hard ones and 134 of 960 between Brutal ones, of whose 4v4s 90 of 288 had none, which is the third on record for that level ([The map and the army a bot picks](#the-map-and-the-army-a-bot-picks)).

**What a picket meets between bots.** Six duels and six 2v2s between Hard bots that all guard, with every bot looked at twice a second (a scratch script, not in the repository):

| Six matches between Hard bots that guard, to minute 45 | Duels (the first maps of seed 41100) | 2v2s (the first maps of seed 41500) |
|---|---|---|
| Share of the time a bot had a picket out | 1.5% | 1.0% |
| Pickets | 15 | 54 |
| How long one was out, on average and at the longest | 23 seconds and 169 | 11 seconds and 49 |
| What it met, by the time | one outrider 78% | one spearman 23%, two spearmen 14%, one lancer 8%, one sword 7%, one outrider 3% |
| Share of the time a real attack was near, which is an alarm | 17% | 17% |

- **In a duel a picket is for the other bot's outrider.** A bot had one out for three seconds in two hundred, fifteen times in the six duels, and nearly four fifths of that time what it met was one outrider. As the game was, each of those visits took every soldier the bot had at home and stopped whatever the bot was about.
- **In a 2v2 it is for a soldier or two of an army.** A bot had a picket out for one second in a hundred, 54 times in the six games and for eleven seconds at a time, and what it met was one or two spearmen, a lancer or a sword. A lone outrider was three in a hundred of it.
- **Why the duels gain and the team games do not was not asked.** The plain reading is that in a duel a bot's attack is all there is, and a bot that an outrider does not hold up has its army together and sets out on time, while in a team game the attack is the team's and no one bot's delay decides it. Nothing here measured that.

**What was changed.** `Level.guard` in `LEVELS` (`src/sim/ai.ts`), which Medium, Hard and Brutal have and Easy has not, and in the army control of `think()` the three things above: the alarm (`alarm`, with `foeNigh` added up beside what was already counted), the picket (`AIState.picket`, plain data, so it comes through a snapshot) and the stances, set in one place at the end of the control. The numbers are `THREAT_NEAR` (18, the number that was there), `RAID_WORTH` (350, the worth a bot already took for a real attack on a hall), `GUARD_HOME` (30), `GUARD_RATIO` (2), `GUARD_LEAST` (3) and `GUARD_REACH` (22). `guard: false` in a line of `LEVELS` gives the bot of before. No command was added and nothing in the rules changed: the stance of a bot's soldier is set with the `stance` command a player has.

The game as built plays the trial again. With the switch given to every bot (`try=guard` on the commit of the trial) and with the game as built, 12 duels between Hard bots, four 2v2s between Brutal bots, four between Medium ones and two 4v4s between Hard ones ended on the same 22 hashes. The scenarios came out as they had with the switch, to the figure. And the reference games, each played twice with the same hash and no error inside the simulation, say what is another match now and what is not:

| Game | Ended on, before | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 3049877002 | 396515855 |
| The same with `camps=0` | 4053931972 | 1393863685 |
| The same with `wilds=0 camps=0` | 2651195033 | 553879794 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 2868183828 | 2383290134 |
| The 2v2 with `heroes=1` | 597574947 | 3503750236 |
| The 4v4 with `heroes=1` | 2738572915 | 851923226 |
| `npx tsx scripts/bench.ts 4 30 steppe 7 4,4,4,4 teams=2v2` | 679057650 | 1987505450 |
| `npx tsx scripts/bench.ts 4 25 steppe 7 1,1,1,1 teams=2v2`, which is Easy bots | 854259094 | 854259094 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | 359545620 | 359545620 |
| `npx tsx scripts/bench.ts 4 12 gloamwood 5 3,3,3,3 teams=2v2 mode=keepfall` | 695161558 | 695161558 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | 2903198753 | 2903198753 |
| The first game with `guard: false` in every line of `LEVELS` | 3049877002 | 3049877002 |

Every match of the standard game with a bot from Medium up in it is another match. A match of Easy bots, every Keepfall match, and the game with the guard switched off are bit for bit what they were.

- *Tests.* `tests/guard_bots.test.ts`, twelve cases: which levels guard; who is defensive and who is not (at home, in the wave, away); a rider draws a picket and not the army; a picket is worth twice what has come; a real attack is everybody's; a picket is called back from beyond its reach; a scout near the town does not keep the army at home; the picket comes out of the reserve while a wave is out; a regent pickets and sets no stance; the picket comes through a snapshot; the same from the other side of the map; and the reach of a picket against `THREAT_NEAR`, `GUARD_HOME` and what every unit sees. Each rule was checked by breaking it once. Two older tests were brought along: a bot's hero that comes back at its hall is on the defensive stance there, as the soldiers are (`tests/hero_bots.test.ts`), and a count that was the course of one game, two stables by the end of one duel, asks for one or more (`tests/army_bots.test.ts`; that game is another game now, and the same duel has one, two, three, two and one over five seeds).
- *The tool.* `scripts/town.ts` plays the rider and the raids from the repository, so the two tables above can be made again by whoever changes the guard: `npx tsx scripts/town.ts rider level=2,3,4 seed=11,23,31 radius=10,14`, the same with `guard=0`, and with `guard=0 stance=1`; and `npx tsx scripts/town.ts raid seed=7,23 n=3 type=militia` and its three fellows in the header of the file.
- *The trial.* `scripts/trials.ts` is empty again and its header says what this trial was. `tryOn()` stays in `ai.ts` for the next one.

**For the next change to what a bot does at home.**

- *A scenario before a ladder.* Bots do not bait each other, so no ladder could have found this fault, and no ladder can show the mend. One town with one rider showed both in a minute and a half a run. What a ladder is for, with a habit of this kind, is its price between bots: one side alone, all three sizes, every level it touches.
- *Measure the cause that was named, by itself.* The roadmap named the stance. Held on the defensive stance and with nothing else changed, the army was led about nine tenths as far. The cause was an order, and it was found by reading what the bot did in the tick the rider came into sight.
- *A lean in one cell is played again before it is believed, and it may stay a question.* Three cells of nine were under a half in round one. On new maps one came back level (Brutal 2v2s, 47 and then 55 and 50), one came half way (Hard 2v2s, 46 and then 48 and 50), and one stayed (Brutal 4v4s, 45 and then 49 and 42).
- *A leash is asked of the straight line.* The defensive picket failed on that and not on its numbers, and the trace of two soldiers found it where the seconds alone would have said "slower".

**Left open.**

- *Brutal bots in the default match.* With one side guarding, that side won 90 games of 198 between Brutal bots in 4v4s, on three sets of maps and under a half on each (z by map -1.5), with a third of those games undecided at the hour. It is not told from a half and it is not shown to be one. The guard was kept for Brutal all the same: what it mends is a Brutal bot whose whole army one rider holds at home, the same bots win 57 duels in a hundred with it and are level in 2v2s, and nothing in the summaries sets the two sides apart. To ask again, give the guard back its switch for one side (`tryOn()`), play `scripts/ladder.ts teams=4v4 a=4 b=4 games=96 fa=cycle fb=mirror` on four new sets or more, and look first at what a picket meets in a Brutal 4v4.
- *Hard bots in 2v2s,* 329 games of 687 for the side that guards over three sets (z by map -1.3): two in a hundred under a half if it is anything.
- *A picket that suits what has come.* The picket is the nearest soldiers, whatever they are: three swords walk after a rider they cannot catch, and one rider still keeps three of a bot's soldiers busy for as long as it lives, which was the whole minute and a half in three runs of sixteen. Riders or archers first for something fast is a sort in the picket's choice.
- *The defensive stance that gives up and takes again,* for a player's soldiers as for a bot's (roadmap item 1, "Left, and smaller").
- *An Easy bot* can be led about and held at home with one rider, as every bot could. That is left for a new player to find, and one word in `LEVELS` changes it.
- *People.* What baited the bots here is a script: one rider on a circle, and raiders that walk in. Nobody has tried to get round the guard on purpose. Four swords at a time, which is under the alarm and draws eight soldiers, is the first thing to try.

**Seeds used here:** round one 41100 and 42100 (180 maps each, duels), 43000 (120 maps, duels), 41500 and 42500 (120 maps each, 2v2s), 43300 (72 maps, 2v2s), 41800, 41900, 42000, 42800, 42900 and 43500 (48 maps each, 4v4s); round two 43600, 43900 and 44800 (120 maps each, 2v2s), 44200 and 44400 (72 maps each, 2v2s), 44600 and 44700 (48 maps each, 4v4s). Free from 45000.

## Farmers that carry nothing

The owner asked for two things on 18 December 2026: that farms need no reseeding, "if they aren't already", and that farmers need not walk their food to a drop site: "it just automatically deposits upon gaining it", with slower farming for it. The first was already so: a farm never runs out. This section is the second, what it cost before, and what the slower rate is.

**In short.** A farmer carries nothing now. What its field grows is in the stockpile as it is grown, a food at a time, wherever the farm lies and whether or not a granary or a hall still stands. For that a field gives a tenth less a second: `FARM_RATE` is 0.432, where it was 0.48. The tenth is what the walk took: in bot matches of every size a farmer spent nine tenths of its time at its field and one tenth on the way to a drop site and back, so a bot's town has the food it had. A farm that a player had laid right against a granary or a hall yields a tenth less than it did; one with another farm between it and the granary yields a tenth more; and nobody has to think about where a farm goes any more. In 2,448 matches between Hard bots, half by each game, a match is as long as it was, the ages come five to ten seconds sooner, and no faction moved by more than two draws of one ladder differ by; Valemark, whose bonus is the farm, leans up in the default match and is written down to be asked. No command, no message and no field of the state was added.

**What the walk cost.** One villager on one farm for ten minutes, with nothing researched, by the game as it was and as it is (a scratch script, not in the repository):

| The farm lies | Food in ten minutes, before | Now |
|---|---|---|
| against a granary or a Great Hall | 286 | 259 |
| one tile from a granary | 270 | 259 |
| three tiles from it, which is a farm between | 237 | 259 |
| six tiles from it | 200 | 259 |

A farmer works from anywhere within a tile of the middle of its field and reaches a building from 0.8 of a tile, so on a farm that touched its drop site it came to stand where it reached both, and its loads cost it nothing. The farms a town can lay against its hall and its granaries are few, though, and every ring further out paid more.

Nine bot matches by the game as it was, 30 minutes each, with every farmer watched in every tick from its first food on (seeds 7 and 45001 to 45008, a scratch script): what a farmer gathered, against what the field would have given it had it never left.

| Match | Share of a farmer's time at its field | Farmer-minutes |
|---|---|---|
| Duel, Hard, steppe | 0.878 | 735 |
| Duel, Hard, gloamwood | 0.893 | 1,000 |
| Duel, Medium, steppe | 0.918 | 626 |
| Duel, Brutal, marchwood | 0.884 | 1,244 |
| 2v2, Hard, steppe | 0.901 | 1,873 |
| 2v2, Hard, gloamwood | 0.908 | 1,820 |
| 2v2, Medium, marchwood | 0.902 | 1,498 |
| 4v4, Hard, steppe | 0.906 | 3,666 |
| 4v4, Hard, gloamwood | 0.897 | 3,927 |
| All nine | 0.900 | 16,389 |

- **A tenth, at every size of match.** No game was under 0.88 or over 0.92, and the two games of the default match were at 0.90 and 0.91.
- **It went with the minute.** The first farms, which a bot lays nearest its hall, lost five or six in a hundred up to minute 10. From minute 10 to minute 20, when the rings fill, it was 11 to 13. After minute 25, with Handcarts and Wagons, 7 to 8. One rate cannot be all three, so the new one is a little under what the first farms gave (about five in a hundred) and a little over what the farms of the middle of a match gave (two or three).
- **Now a farmer is at its field.** Four of the same matches by the game as it is: 0.9993 to 0.9999 of a farmer's time is at its field, and in none of them had a farmer a load in its hands in any tick.

**The rate.** 0.48 times 0.900 is 0.432. The owner asked for farming that is slower "for this tradeoff", and how much slower was left open. A tenth is the size at which the trade is even for a town as bots lay it, which is also what every figure in this document was played with. A larger step would have been a change to the economy of every match on top of the one asked for; this one can be made at a word (`FARM_RATE` in `src/sim/defs.ts`; [ROADMAP.md](ROADMAP.md), "Decisions waiting for the owner").

**What it does to a match.** 24 duels between Hard bots, 30 minutes each, on seeds 47000 to 47023 with the three kinds of map in turn and the factions in rotation, by the game as it was and as it is (48 players each; a scratch script). The matches are not the same matches, so these are means of two draws:

| | Before | Now |
|---|---|---|
| Banner Age, Citadel Age, Crown Age reached, mean minute | 7.14, 12.90, 20.18 | 7.15, 12.81, 20.33 |
| Food gathered by minute 10, 15, 20, 25 | 2,242, 4,709, 8,636, 13,697 | 2,271, 4,771, 8,822, 13,919 |
| Wood gathered by minute 10, 15, 20, 25 | 1,873, 4,042, 6,571, 11,030 | 1,876, 4,054, 6,669, 11,149 |
| Gold gathered by minute 10, 15, 20, 25 | 867, 1,296, 3,151, 6,149 | 882, 1,316, 3,265, 6,391 |
| Villagers at minute 10, 15, 20, 25 | 32, 40, 59, 67 | 32, 40, 59, 65 |

The ages come when they came, and a player has gathered one or two in a hundred more food by every mark. Part of that is the duels between Hard bots, whose farmers were at their fields for 0.88 to 0.89 of their time, a little under the nine tenths of all nine matches; the ladders below, which are fifty times as many matches, find the same small lead at every size.

**What is different, and for whom.**

- **Where a farm lies is no skill any more.** That is what was asked for. A player who had every farm against a granary has a tenth less food from them; a player whose farms lay where there was room has more. Farms still want to be inside the town, for the reason everything does.
- **Handcarts and Wagons do nothing for a farmer.** A larger load meant fewer walks, and a farmer has no load. Both still do what they did for wood, gold, stone and berries, and villagers still walk faster with them.
- **The Stormriders' faster villagers do nothing for a farm,** for the same reason. A tenth off a walk that took a tenth of the time was one part in a hundred of a farm's food, and the ladders below do not find it.
- **A farm is no drop site.** A villager that comes to a farm with berries in its hands walks them to a granary or a hall first and farms then; if no drop site stands it keeps them, farms, and looks again every few seconds (`FARM_LOAD_LOOK`). Were a load banked at the field, a farm beside the bushes would be a granary for the price of a field. Wood, gold or stone in hand is put down when a villager turns to a farm, as it always was at a change of work.
- **A town with no hall and no granary still farms.** It could not before: a farmer filled its hands and stood.
- **Bots were not changed,** and two of their habits read a farmer's hands. A bot picks a builder a little less willingly if it carries something (`pickBuilder()` in `src/sim/ai.ts`), and takes a villager off a resource it has too many on only if its hands are empty (the rebalance in `think()`). A farmer's hands are always empty now, so farmers build and change work a little more readily than they did. The table above has that in it.

**A test that was the course of one game.** `tests/army_bots.test.ts` plays one duel between a bot with the infantry army and one with the archers' army and asked that more than a third of what the second trains be archers and under 0.22 lancers. In that duel it is 0.32 and 0.24 now, where it was 0.44 and 0.11. Fifteen such duels, seeds 7 to 21, by both games:

| What the archers' army trained, fifteen duels | Before | Now |
|---|---|---|
| Archers, mean and span | 0.34, 0.27 to 0.44 | 0.35, 0.26 to 0.44 |
| Lancers, mean and span | 0.14, 0.10 to 0.22 | 0.16, 0.08 to 0.24 |
| Spearmen, mean | 0.29 | 0.28 |

The army is the army it was, and the old line stood in the middle of the old game too: in nine of its fifteen duels the archers were 0.33 of that army or less. The test's two lines stand outside the spans now (0.25 and 0.27), and it asks the fault itself as well, that the archers' army trains clearly more archers than lancers.

**The factions and the pace, in 2,448 matches.** A change to every town's food is a change to every faction's game, and to one faction's unevenly, so the same six ladders were played on GitHub twice between Hard bots: by the game as it was and by the game as it is, 1,224 matches each on seeds 45100 to 46447, which nothing had been played on. No match of either round had an error inside the simulation. 54 of the first round and 56 of the second had no winner within the hour, all but one of each in team games.

| Ladder | Side A won, before | Now |
|---|---|---|
| Duels, every faction against every other, 360 | 173 of 360 | 175 of 360 |
| Duels, the Stormriders against each of the others, 360 | 161 of 359 (45%) | 166 of 359 (46%) |
| 2v2s, every faction, 216 | 100 of 206 | 101 of 206 |
| The default match, four Stormriders against four of another faction, 96 | 36 of 78 (46%) | 34 of 78 (44%) |
| The same on another set of maps, 96 | 39 of 86 (45%) | 39 of 84 (46%) |
| The default match, four of Valemark against four of another faction, 96 | 39 of 81 (48%) | 43 of 81 (53%) |

| Every faction against every other | Duels, of 180, before | Now | 2v2s, a player's games, before | Now |
|---|---|---|---|---|
| The Solari League | 107 | 98 | 109 of 206 | 106 of 205 |
| Thornwood | 87 | 102 | 96 of 208 | 108 of 203 |
| Valemark | 90 | 86 | 97 of 206 | 100 of 207 |
| The Stormriders | 76 | 74 | 110 of 204 | 98 of 209 |

- **The two rounds are two draws.** Of the 1,119 matches that had a winner in both rounds, 478 went to the other side in the second, which is the four in ten that any two draws of a ladder differ by ("The two ends", above). So a cell of these tables is good to what one ladder is good to, and no more: about three in a hundred for 360 duels and five for a set of the default match.
- **The Stormriders stand where they stood.** Theirs is the one bonus that the change takes a part of. In their duels they won 237 of 539 and win 240 (both ladders), and in the default match 75 of 164 and 73 of 162. In the 2v2s their players won 110 games of 204 and win 98 of 209, with Thornwood, the faction they share a side with there, the other way about; that is one ladder of 216 and under what it can tell.
- **Valemark leans up in the default match, and it is the faction to ask first.** Four of Valemark won 39 of 81 and win 43, and as the other side of the Stormriders' two ladders four of Valemark won 27 of 54 and win 39 of 59: together 66 of 135 and 82 of 140, 49 in a hundred and 59. That is ten in a hundred over three sets of maps, about one and a half times what such a difference is uncertain by, so it is written down and not believed yet. It has a reason that would fit: Valemark's farms cost a third less, so its bots have more of them sooner, and its Citadel Age comes a fifth of a minute sooner than it did where everybody else's comes a tenth sooner. In duels nothing of the kind shows (90 of 180 and 86, and 66 of 120 against the Stormriders and 69). Asking it properly is three sets of the default match or more by both games, with the price of Valemark's farm beside it, and belongs to roadmap item 13.
- **Thornwood and the League are two draws.** Thornwood is up fifteen duels of 180 in the first ladder and down ten of 120 against the Stormriders in the second; the League is down nine in the first and level in the second.
- **Both rounds say something that neither is about.** On these maps the Stormriders win 44 duels in a hundred and 45 or 46 games of the default match, before the change and after it, where the record has them at about 50 in both ("The two ends" and "Valemark", above). The record was played before bots guarded their towns and on other maps, and one set of maps has a lean of its own; this is one more thing for item 13 to ask, and it is not this change.

The pace, over every decided match of the six ladders (1,170 before, 1,168 now), both sides:

| | Before | Now |
|---|---|---|
| Citadel Age and Crown Age reached, mean minute | 12.75, 20.21 | 12.67, 20.05 |
| Soldiers a player has, in what they cost, at minute 12, 16, 20, 24 | 562, 986, 2,171, 4,635 | 586, 1,018, 2,311, 4,757 |
| Villagers a player has at minute 20 | 58 | 59 |
| Length of a decided duel, 2v2, default match, mean minutes | 34.9, 43.2, 47.6 | 34.9, 43.6, 47.5 |

A match is as long as it was, and a little ahead on the way: the Citadel Age comes five seconds sooner and the Crown Age ten, and a player has three to six in a hundred more soldiers at every mark. A tenth off the field is therefore a hair less than the whole price of the walk between bots. Why was not measured. What would fit: half a load was always in every farmer's hands or on the road, and is in the stockpile now; farmers, who stand nearest to where a town builds, are picked to build more readily than villagers who had to come from the trees; and the farms of the middle of a match give two or three in a hundred more than they did. A rate that took that back as well would be somewhere near 0.42 to 0.425, by reckoning and not by measurement. It was left at the tenth, which is a figure with a reason, and the difference is far under what a player's own layout of farms was worth either way.

**What is another match.** The reference games, each played twice with the same hash and no error inside the simulation:

| Game | Ended on, before | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 396515855 | 2075297077 |
| The same with `camps=0` | 1393863685 | 3151092595 |
| The same with `wilds=0 camps=0` | 553879794 | 1283607472 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 2383290134 | 3334384000 |
| The 2v2 with `heroes=1` | 3503750236 | 4190213204 |
| The 4v4 with `heroes=1` | 851923226 | 190502255 |
| `npx tsx scripts/bench.ts 4 30 steppe 7 4,4,4,4 teams=2v2` | 1987505450 | 3575100900 |
| `npx tsx scripts/bench.ts 4 25 steppe 7 1,1,1,1 teams=2v2`, which is Easy bots | 854259094 | 2522143189 |
| `npx tsx scripts/bench.ts 2 30 steppe 7 3,3 teams=1v1 mode=keepfall` | 359545620 | 359545620 |
| `npx tsx scripts/bench.ts 4 12 gloamwood 5 3,3,3,3 teams=2v2 mode=keepfall` | 695161558 | 695161558 |
| `npx tsx scripts/bench.ts 8 30 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4 mode=keepfall` | 2903198753 | 2903198753 |

Every match of the standard game in which somebody farms is another match, the Easy bots' too. Keepfall has no farms and is bit for bit what it was.

- *What was changed.* `orderFarm()` in `src/sim/units.ts`: the food of a field goes to `Player.res` and to the score as it is grown, and a load of food that the villager came with goes to a drop site first. `FARM_RATE` in `src/sim/defs.ts`, and the lines players read: the farm's and the granary's descriptions, the farm's panel, and How to play.
- *Tests.* `tests/farming.test.ts`, nine cases: the food comes a food at a time and the farmer never leaves its field or holds anything; a farm yields the same beside a granary, far from everything and with no drop site standing; the farming upgrades count and the carts do not; the rate is under the bushes' and under what it was; a snapshot taken while a farmer works goes on as the game does; berries in hand go to a drop site and not to the farm; with no drop site they stay in hand until one is built; wood in hand is put down; and a farmer whose field is razed takes home a load it still holds. Seven of the nine fail on the game as it was.

## Shelter in the Great Hall

The owner asked on 19 December 2026, from test play, for "a way of housing units in town centers such that they will shoot more arrows and be safe from attack". What was built is in [GAME_DESIGN.md](GAME_DESIGN.md#shelter-in-the-great-hall). This section is what its numbers do in a fight, so that they can be changed with open eyes. The request named none of them.

**In short.** A hall holds fifteen, and each unit inside adds one arrow of the hall's own to every volley: 5 piercing damage at a range of 6.5 tiles, once in two seconds, whatever the unit is. A full hall therefore shoots sixteen arrows where it shot one. That ends a raid of a handful of soldiers in seconds and with next to no harm to the hall, and it changes little against rams or against an army of the late ages, which bring a full hall down nearly as fast as an empty one. So shelter is an answer to raids and not a second set of walls. It was not measured in matches: bots do not shelter, so no ladder can ask it, and every match between bots is the match it was.

**What the arrows do.** A finished hall on cleared ground, villagers inside, and raiders eight tiles off with an order to attack the hall, stepped until the raiders are dead, the hall is down or three minutes have passed (a scratch script, not in the repository). Nothing researched unless the row says so.

| Raiders | Inside | What happened | The hall lost, of 2,400 |
|---|---|---|---|
| 6 Militia | 0 | all dead after 98 s | 624 |
| | 5 | all dead after 22 s | 108 |
| | 10 | all dead after 13 s | 52 |
| | 15 | all dead after 10 s | 36 |
| 6 Outriders | 0 | 2 still there after 180 s | 336 |
| | 5 | all dead after 43 s | 64 |
| | 10 | all dead after 25 s | 36 |
| | 15 | all dead after 18 s | 25 |
| 20 Militia | 0 | the hall fell after 75 s, 16 left | 2,400 |
| | 15 | all dead after 27 s | 352 |
| 4 Battering Rams | 0 | the hall fell after 32 s | 2,400 |
| | 15 | the hall fell after 37 s, 3 rams left | 2,400 |
| 4 Battering Rams and 12 Militia | 0 | the hall fell after 28 s | 2,400 |
| | 15 | the hall fell after 30 s, 14 of the 16 left | 2,400 |
| 20 of the Crown Age's infantry (all three drills, both mails, the three forge technologies for the blade) | 0 | the hall fell after 25 s, 20 left | 2,400 |
| | 15 | the hall fell after 30 s, 11 left | 2,400 |
| 12 Lancers of the Crown Age (Heavy Lances, both bardings, two forge technologies) | 0 | the hall fell after 35 s, 12 left | 2,400 |
| | 15 | the hall fell after 37 s, 11 left | 2,400 |

Three things to read off it.

- *The first five count most.* Five inside cut the time six swords last from 98 seconds to 22; the next ten bring it to 10. A player who rings the bell with a third of a hall has most of what a full one gives, which is as it should be: the price is paid per villager and the first ones buy the most.
- *The early ages are where it decides.* Twenty Militia bring an empty hall down and lose four; under a full one all twenty are dead in under half a minute. That is a large swing for the Hearth and Banner Ages, and it is the one to watch in play: a rush on a town can no longer end at the hall itself while the defender has villagers to put in it. What the rush still takes is the gathering of every villager inside for as long as it stays, and everything a hall's arrows do not reach.
- *Armour and rams undo it.* An arrow of the hall takes one point off a ram and off a Lancer with both bardings, and three off a soldier on foot in the Crown Age's mail, who has 70 health by then, so sixteen arrows are sixteen scratches: a full hall buys two to five seconds and a few of the attackers. Whoever is inside then comes out alive in the middle of the army that did it.

**The other numbers.** The alarm calls the villagers within `ALARM_RANGE` (16 tiles) of the hall, which takes in a hall's own fields, the wood and the gold beside it and not a camp at the far end of the town. The arrows of a volley leave `SHELTER_ARROW_GAP` (two ticks) apart, so a volley of sixteen takes a second and a half of the two the hall reloads in: it reads as a stream, and a target that falls in the middle of it leaves the rest for the next one. Who may go in is `canShelter()`: villagers and soldiers on foot. An archer inside adds what a villager adds, on purpose for a first version: the count on the hall's bar is then all an attacker has to read.

**What it does not touch.** Nothing in a match in which nobody shelters: a building's `gar` is mixed into the hash only when somebody is inside, and four bot matches replayed to the hash they had before the change, among them the default 4v4, a Keepfall game and a game with heroes.

| Match | Hash, before and after |
|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,3,3 teams=2v2` | 3953581067 |
| `npx tsx scripts/bench.ts 8 22 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 3069091522 |
| `npx tsx scripts/bench.ts 4 20 steppe 11 3,3,3,3 teams=2v2 mode=keepfall` | 1272186409 |
| `npx tsx scripts/bench.ts 4 25 marchwood 9 4,4,2,2 teams=2v2 heroes=1` | 134059099 |

**Left.** Bots that shelter their villagers, with the rule for when to ring and when to stop measured by `scripts/town.ts raid` and then by ladders for one side alone. Whether fifteen and one arrow each are right is a question for play between people, and the two dials are `shelter` on the hall and, for an arrow that should be worth more or less than the hall's own, `restOfVolley()` in `src/sim/buildings.ts`.

- *What was changed.* `src/sim/shelter.ts` (new), the `garrison` and `eject` commands, `orderGarrison()` in `units.ts`, `restOfVolley()` in `buildings.ts`, `killEntity()` in `combat.ts` for a hall that falls, the hash, and on the client the buttons, the hall's panel and the number on its bar.
- *Tests.* `tests/shelter.test.ts`, 29 cases in eight groups: who goes in, that nothing can harm whoever is inside, an arrow for each, out again, when the hall falls, the state, what counts a player's villagers (the price of Spies), and bots.

## Spies: the price

Spies let a team see whatever its enemies see, for the rest of the match (`src/sim/spies.ts`; [GAME_DESIGN.md](GAME_DESIGN.md#spies)). They are there so that a match that is won can be ended, and the price is the only thing that keeps them out of a match that is not: `TECHS.spies` costs a floor in gold and so much more for every villager the buyer's enemies have at the moment of the order. Two things were measured to set the two numbers, both on 20 December 2026 with the game as it was after pull request 34. No ladder was played: bots do not buy spies, and a match between bots has the hash it had (three were replayed before and after, a duel, 25 minutes of the default 4v4 and a 2v2 with heroes, and a Keepfall 4v4).

**What a beaten player has left.** A Hard bot against a weaker one, on the open map and the forest map with three seeds each, and a look at the weaker one at the moment its last Great Hall fell:

| The beaten bot | Villagers left | Buildings left that keep it in the match | From the fall of the hall to the end |
|---|---|---|---|
| Easy, six games | 2 to 18 (2, 4, 4, 5, 8, 18) | 8 to 20 | 0.7 to 2.3 minutes |
| Medium, four games of six (it won the other two) | 3 to 36 (3, 4, 13, 36) | 21 to 43 | 0.9 to 2.7 minutes |

The buildings are houses, lumberyards, mining camps, granaries and farms, wherever the wood and the gold were. A bot ends such a match within three minutes, because it sees them. That time is what a person does not have, and those buildings are what spies are for. At 40 gold a villager over a floor of 200, finding an Easy bot's last buildings costs 280 to 920 gold and a Medium bot's 320 to 1,640.

**What a side that is whole costs.** A Hard bot works up to 68 villagers and a Medium one to 42 (`LEVELS` in `src/sim/ai.ts`). So spies against one Hard bot at its full number cost 2,920 gold and against a side of four 11,080; against four Medium bots, 6,920. In 25 minutes of the default 4v4 (four Hard bots against four Medium ones) a Hard bot gathered 4,852 to 7,182 gold in all and a Medium one 5,982 to 6,956, and in a duel of 31 minutes two Hard bots gathered 8,074 and 11,983. So against a whole side of a team game the price is more than a player's gold of the whole match, and in a duel it is a quarter to a third of it, which is the price of the Crown Age three times over for a look at an enemy who can still answer what is seen.

**What is not known.** All of this is bots, who neither buy spies nor hide. Whether a person buys them in a duel that is still open, and what that does to the duel, only play between people can say; the dial is `perVillager` in `TECHS.spies`, and the floor beside it is what a match that is truly over pays. The price also tells the buyer how many villagers the enemy has, on the button, before anything is paid.

## Heroes that learn faster, and without end

The owner asked for three things about the optional heroes on 19 December 2026, from a match on the hosted game: that they "level up a little faster", that their experience scale "more for killing military units than villagers", and that "level 8 should not be the max level. it should go infinitely". (A fourth, that a hero be "more obvious", is the look of it and is in [GAME_DESIGN.md](GAME_DESIGN.md#heroes) and [ARCHITECTURE.md](ARCHITECTURE.md).) This section is what was changed for the three, what 1,248 bot matches say about it, and what is open.

**In short.** A level takes a quarter less experience than it did, every one of the eight there were: the second begins at 75 where it began at 100, and each level after takes 30 more than the one before, where it was 40 more (`heroXpAt()`, `HERO_XP_FIRST`, `HERO_XP_STEP` in `src/sim/defs.ts`). A villager is worth a point for every 25 it cost and a soldier a point for every 10 as before (`HERO_XP_PER` in `src/sim/heroes.ts`), so a villager gives 2 where a swordsman gives 7; it gave 5. And there is no last level: the same rule gives a ninth level, a twentieth and any after, each with the health and the attack every level adds, and the three skills still come at levels 2, 4 and 6. Between Hard bots half the heroes have their second skill about three minutes sooner (minute 22, where it was 25) and their third four to five (minute 28 to 30, where it was 33 to 34); a hero ends a match at level 8 or 9 where it ended at 6 or 7, and the highest of a match is at level 11 to 13 on average and was at 21 three times. Sides, lengths and the classes stand as they stood. One thing is not settled: in 2v2s more games ran past the hour with no last level than with one.

**Where a hero's experience came from.** Three bot matches by the game as it was, with every point a hero earned put down by its source (a scratch change to `gain()`, not in the repository):

| Source | Share of all experience |
|---|---|
| Enemy soldiers | 59 to 70 in a hundred |
| The guards of the camps | 10 to 26 |
| The great beast | 5 to 10 |
| Enemy heroes | 4 to 6 |
| Enemy villagers | 5 to 10 |

A villager was worth 5 and a swordsman or an archer 7, which is what the owner saw: a raid on a mining camp taught a hero nearly as much as a fight. At 2 a villager is worth less than a third of the cheapest soldier, and a hero's levels come from fights, camps and the beast. Villagers were a tenth of the experience at most, so that rule alone would have slowed a hero by about one part in twenty; the quarter off every level is what makes it faster.

**How it was asked.** Six lines of `scripts/ladder.ts` between Hard bots with `heroes=1`, on maps that nothing had been played on (seeds 48000 to 48531): 96 2v2s and two sets of 48 games of the default match with the factions in rotation (`fa=cycle fb=cycle`), and three 2v2 ladders that give each side classes of its own (`ha=oathblade,bulwark hb=farshot,wayseer`, `ha=oathblade hb=bulwark`, `ha=farshot hb=wayseer`). Round one played all six twice, 832 games: by the new numbers with the eighth level still the last, and by the old ones (a trial, `try=oldxp`, which replayed the game of before hash for hash and has been taken out). Round two played the six again by the game as it is, with no last level, 416 games. No game of the 1,248 had an error inside the simulation.

**When the levels come.** The minute by which half of the heroes had a level, of 384 heroes in each column; the two figures of the default match are its two sets of maps:

| Level | 2v2, before | 2v2, now | Default match, before | Default match, now |
|---|---|---|---|---|
| 2 | 10.5 | 10.4 | 11.8, 9.5 | 11.8, 9.4 |
| 3 | 18.6 | 16.4 | 19.3, 19.4 | 17.4, 17.5 |
| 4, the second skill | 24.4 | 21.5 | 25.2, 25.5 | 22.6, 22.4 |
| 5 | 27.7 | 25.0 | 29.0, 29.9 | 26.6, 26.6 |
| 6, the third skill | 32.9 | 27.6 | 34.3, 34.3 | 30.4, 30.3 |
| 7 | 38.4 | 31.2 | 39.8, 42.3 | 34.4, 34.5 |
| 8 | never (144 heroes had it) | 35.5 (247) | never (190, 185) | 41.6, 41.0 (226, 224) |
| 9 | | 47.1 (198) | | never (165, 178) |
| 10 | | 155 heroes | | 128, 126 heroes |
| 12 | | 69 | | 49, 56 |
| 14 | | 23 | | 20, 18 |

- **The second level comes when it came.** A hero earns it at the camp beside its base, whose guards are worth 40 each, and a bot clears that camp when its soldiers can, not when its hero wants a level.
- **From the third level on a hero is two to three minutes ahead, and it gains.** The second skill is three minutes sooner, the third four to five, and the seventh level five to eight.
- **With the cap still on, the same.** Round one's columns for the new numbers differ from round two's by a tenth of a minute up to the eighth level, as they must: the two games are the same game until a hero would have a ninth.
- **How far it goes.** A hero ended a match at level 8.8 in the 2v2s and 8.4 and 8.5 in the default match, where it ended at 6.5 and at 6.8 and 6.7. The highest level of a match was 11.4 on average in the 2v2s and 12.6 and 12.4 in the default match; the highest of all was 21, three times and a Bulwark each time, in games of 58 minutes and more. Level 20 takes 6,555 experience, and each level beyond takes 30 more than the last, so the levels come slower and never stop.
- **The Bulwark gets furthest.** It ended at level 9.3 to 10.0 in the six ladders, the Farshot at 8.3 to 8.9, the Oathblade at 7.7 to 8.7 and the Wayseer at 7.4 to 8.1. It stands in the middle of every fight, where the experience is. With the cap all four ended within one level of each other.

**What it does to a match.** The same maps by the three games:

| | Before | Faster, eight levels | Faster, no last level |
|---|---|---|---|
| Side A won, 2v2s (seed 48000) | 51 of 95 | 51 of 96 | 48 of 86 |
| Side A won, default match (48100, 48500) | 27 of 42, 21 of 39 | 27 of 47, 25 of 44 | 26 of 44, 27 of 45 |
| Length of a decided 2v2, mean minutes | 42.5 | 43.7 | 42.7 |
| Length of a decided default match | 48.4, 47.0 | 46.0, 46.7 | 45.8, 47.3 |
| A hero fell, times a match (2v2; default match) | 1.5; 1.7, 1.6 | 1.5; 1.4, 1.5 | 1.4; 1.4, 1.5 |
| No winner within the hour, all 320 2v2s | 6 | 10 | 19 |
| No winner within the hour, all 96 default matches | 15 | 5 | 7 |

- **Nothing moved a side.** Side A leads on these maps by all three games alike, which is the maps' lean and the factions' (the sides differ in their factions here).
- **The games that do not end.** Of the 96 2v2s of the first line, ten had no winner within the hour with no last level; every one of the ten had a winner with eight levels, most of them late (seven after minute 47). In eight of the ten a hero stood at level 14 to 20 at the end, in five of them a Bulwark, and in eight a side had lost a player and was not beaten. Over all four 2v2 ladders it is 19 games of 320, where it was 10 with eight levels and 6 by the game of before. The default match says the opposite: 7 of 96, where the game of before had 15. So a hero far past its eighth level can hold a town in a small match for a long while, a 2v2 between bots runs past the hour six times in a hundred where it was two or three, and the default match is no longer than it was. Whether that is a fault is the owner's to say: it is what levels without end are. The dials are under "Still open".

**The classes, set against each other.** Both players of a side with one class, or one pair of classes:

| Side A against side B | Before | Faster, eight levels | Faster, no last level |
|---|---|---|---|
| Oathblade and Bulwark against Farshot and Wayseer (96 games) | 63 of 93 | 61 of 93 | 62 of 91 |
| Oathblade against Bulwark (64) | 28 of 64 | 29 of 61 | 27 of 62 |
| Farshot against Wayseer (64) | 29 of 62 | 33 of 60 | 32 of 62 |

The classes stand to each other as they stood. That the two with a blade beat the two that shoot two times in three in a 2v2 between bots is older than this change (it was three in five on other maps, [above](#heroes-the-balance-pass)) and is still open.

**A hero past its eighth level, alone.** The most soldiers of a kind that one hero beats by itself, in the Crown Age with everything researched (`scripts/arena.ts duel <class> militia countB=N age=3 techs=all level=N max=600`):

| Class | Swords, at level 8, 12, 16, 20 | Archers, at level 8, 12, 16, 20 |
|---|---|---|
| Oathblade | 5, 7, 9, 13 | 7, 10, 11, 15 |
| Bulwark | 3, 5, 7, 10 | 15, 18, 25, 28 |
| Farshot | 4, 4, 6, 7 | 5, 8, 9, 10 |
| Wayseer | 3, 7, 11, 12 | 5, 7, 10, 11 |

A level adds `HERO_HP_GROWTH` and `HERO_ATK_GROWTH` of the first level's numbers, so a hero of level 20 has four and a half times its first health and three and a quarter times its first attack, and is worth ten to thirteen swords of the last age by its own blows where one of level 8 is worth three to five. That is a great deal for one unit and little beside the armies of that hour, which are a hundred and fifty soldiers a side in a 2v2 and twice that in the default match. The Bulwark's armour is what stands out: arrows do next to nothing to it by then, and only blades and lancers bring it down.

**What is another match.** Each game played twice with the same hash and no error inside the simulation:

| Game | Ended on, before | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 2075297077 | 2075297077 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 3334384000 | 3334384000 |
| The 2v2 with `heroes=1` | 4190213204 | 1904953529 |
| The 4v4 with `heroes=1` | 190502255 | 3945047257 |
| `npx tsx scripts/bench.ts 4 25 marchwood 9 4,4,2,2 teams=2v2 heroes=1`, the game with heroes of [the shelter's table](#shelter-in-the-great-hall) | 134059099 | 2514756606 |

A match without heroes is bit for bit what it was. Every match with heroes is another match.

All of this section, the 1,248 matches and the table, was played before the lancer was changed ([The lancer, after test play](#the-lancer-after-test-play)), which came into the game in the same hour and makes every bot match another match, with heroes or without. With both changes in, the five games of the table end on 596725513, 2205073979, 2093043880, 281684679 and 2439344883, and the two without heroes end on the same two hashes with the lancer's change alone. What the lancer's change does to the figures of this section has not been asked: a hero's levels come from what its side kills, whatever it kills.

- *What was changed.* `heroXpAt()` in `src/sim/defs.ts` in place of a table of eight entries, and `heroFold()`, which no longer stops at a top; `HERO_XP_PER`, `heroXp()`, `heroNext()` and `gain()` in `src/sim/heroes.ts`. The hero's panel, the top bar and How to play read the same function. `scripts/ladder.ts` lists the levels as far as a ladder's heroes got and says the highest level of a game; the arena takes any `level=`.
- *Tests.* `tests/heroes.test.ts`: what a kill is worth (a villager 2, and no soldier as little as a villager), that every level takes more than the one before and there is no last one, a hero that is taken past its eighth level by kills and keeps its numbers through a snapshot, and the fold at level 20. `tests/camp_bots.test.ts` holds the bots' arithmetic of a camp against real fights with a hero of level 12 in the party as well.

**Still open.**

- No match between people has been played with any of this. A person who keeps a hero alive will take it further than a bot does.
- The numbers are picks: a quarter off every level, and a villager at a point for every 25 it cost. Both are one constant each.
- The small matches that run long (above). Three dials would shorten them, none of them tried: levels past the last skill that add less than the first eight (`heroFold()`), a wait that grows faster with the level, or a steeper `HERO_XP_STEP`.
- A fallen hero waits three minutes and twenty seconds more for every level it has (`heroWait()`), and that has no top now either: six minutes forty at level 12, nine minutes twenty at level 20. It is listed for the owner in [ROADMAP.md](ROADMAP.md), "Decisions waiting for the owner".
- The Bulwark ends a level or two above the others when the levels do not end. Its side won 35 games of 62 against the Oathblade's with that, where it won 32 of 61 with the cap, which 64 games cannot tell apart.

## The lancer, after test play

The first report on a unit from a real game came on 20 December 2026, from the owner, test playing the hosted game: "heavy calvalry are wayyyy too strong", and "the pikemen and archers need a buff respect to them". This document says at its top that reports from real games are the higher authority, and its open questions had asked this one: "Are lancers too strong late for anyone who cannot afford spears in time? The matrix says spears answer them; games may say otherwise." This section is what the report was measured against, what was changed, and what bot matches say of the change.

**In short.** The report holds, and the matrix had hidden it. At equal cost spearmen did beat lancers, which is all the matrix asks. But ten lancers rode down fifteen spearmen and thirty archers, the answer the game teaches (spears with archers behind them) lost to lancers of the same price until every upgrade of the Citadel Age was bought, an arrow took 3 of a lancer's 115 health, and the lancer beat every kind of soldier but the spearman at every stage of a match. The lancer has 100 health now and 2/1 armour (it had 115 and 3/2), Heavy Lances give +20 health and +2 attack (+25 and +4), and a spearman has +16 against cavalry (+14; a pikeman +26). Its price, its speed and its blow are what they were, and it is still the strongest soldier there is one against one. Fifteen spearmen beat ten lancers at every stage now, spears with archers behind them beat lancers of the same price at every stage, a pikeman with the Citadel Age's upgrades beats a lancer with them one against one, and a lancer falls to 25 arrows where it took 39. Pass one had made the lancer tougher "so that the gold-heavy unit is worth its gold: it beats everything except spears"; that is the change this one takes back, with something added for the spear.

**What the report was measured against.** Scripted fights on a cleared field, both sides attack-moving at each other, each fight both ways round (`scripts/arena.ts`; the fights by heads and the mixed armies with a scratch script on `scripts/arena-lib.ts`, and `tests/balance.test.ts` holds the ones that matter). Four states of a match: the Citadel Age with no upgrade bought, the Citadel Age with the Banner Age's upgrades (the usual state of things when lancers first ride), the Citadel Age with every upgrade, and the Crown Age with every upgrade, where the Lancer is the Heavy Lancer and the Spearman the Pikeman. In Keepfall a player has every upgrade of an age the moment the age comes, so the third and the fourth are Keepfall's fights.

By heads, which is what a player sees. Ten lancers (1,350 resources) against fifteen spearmen (825), against thirty archers (2,100) and against thirty swords (2,100): who is left, lancers / the others, the mean of both ways round.

| Ten lancers against | | No upgrades | Banner Age's upgrades | Citadel, every upgrade | Crown, every upgrade |
|---|---|---|---|---|---|
| 15 spearmen | before | 6.5 / 0 | 6.5 / 0 | 0 / 13.5 | 1.5 / 1.5 |
| | now | 0 / 10.5 | 0 / 10.5 | 0 / 14 | 0 / 12.5 |
| 10 spearmen | before | 10 / 0 | 10 / 0 | 2 / 2.5 | 9 / 0 |
| | now | 7.5 / 0 | 7.5 / 0 | 0 / 7 | 5 / 0 |
| 30 archers | before | 9 / 0 | 8 / 0 | 6 / 0 | 7.5 / 0 |
| | now | 7 / 0 | 6 / 0 | 0 / 6.5 | 5.5 / 0 |
| 30 swords | before | | 7.5 / 0 | | |
| | now | | 0 / 9 | | |

Twenty lancers (2,700) against armies of the same price: the share of its value each side kept, lancers / the others.

| Twenty lancers against | | No upgrades | Banner Age's upgrades | Citadel, every upgrade | Crown, every upgrade |
|---|---|---|---|---|---|
| 25 spearmen and 19 archers | before | 23 / 0 | 23 / 0 | 0 / 74 | 0 / 45 |
| | now | 0 / 63 | 0 / 64 | 0 / 81 | 0 / 71 |
| 12 spearmen and 29 archers | before | 60 / 0 | 61 / 0 | 28 / 0 | 52 / 0 |
| | now | 43 / 0 | 37 / 0 | 0 / 62 | 25 / 0 |
| 39 archers | before | 87 / 0 | 82 / 0 | 73 / 0 | 79 / 0 |
| | now | 79 / 0 | 72 / 0 | 57 / 0 | 66 / 0 |
| 20 swords and 19 archers | before | 84 / 0 | 77 / 0 | 53 / 0 | 55 / 0 |
| | now | 72 / 0 | 61 / 0 | 21 / 0 | 14 / 0 |
| 39 swords | before | 86 / 0 | 74 / 0 | 24 / 0 | 25 / 0 |
| | now | 76 / 0 | 59 / 0 | 0 / 36 | 0 / 50 |
| 49 spearmen | before | 0 / 60 | 0 / 60 | 0 / 81 | 0 / 64 |
| | now | 0 / 71 | 0 / 71 | 0 / 83 | 0 / 77 |

- **Spears alone were always the answer, and only spears alone.** Forty-nine spearmen beat twenty lancers at every stage, before and now, which is the cell the matrix shows. An army is not forty-nine spearmen. Half spears and half archers, the army How to play teaches against riders, lost to lancers until the last upgrade of the Citadel Age was in, and by heads a player needed two spearmen for every lancer before a line of them held.
- **Archers did nothing to a lancer.** An arrow of 5 against 2 pierce armour takes 3, and the upgrades of the two kept step (an arrow of 8 against armour of 5 in the Citadel Age, 9 against 5 in the Crown Age). A lancer stood 39 arrows, 35 as a Heavy Lancer. Thirty archers, which cost half as much again as ten lancers, brought down one to four of them.
- **Nothing but a spear beat it.** At equal cost the lancer won against swords, archers, skirmishers, outriders and catapults at every stage, by 86 to 100 in a hundred with no upgrades and still by 29 against swords with every upgrade in. "No unit is good against everything" held by the one cell.

**Reckoned in blows**, which is what a number in a fight comes to (`computePlayerStats()`; a blow or an arrow takes its attack and bonus less the armour).

| | No upgrades | Banner Age's upgrades | Citadel, every upgrade | Crown, every upgrade |
|---|---|---|---|---|
| Arrows to bring down a lancer, before and now | 39, 25 | 39, 25 | 39, 25 | 35, 24 |
| A spearman's blows to bring down a lancer | 9, 6 | 9, 6 | 5, 4 | 6, 4 |
| A sword's blows to bring down a lancer | 58, 34 | 39, 25 | 23, 17 | 16, 12 |
| A lancer's blows to fell a spearman | 5, 5 | 5, 5 | 6, 6 | 4, 4 |
| A lancer's blows to fell an archer | 3, 3 | 3, 3 | 4, 4 | 3, 3 |
| A lancer's blows to fell a sword | 4, 4 | 5, 5 | 7, 7 | 5, 6 |
| A spearman's blows to bring down an outrider | 4, 3 | 4, 3 | 3, 3 | 3, 3 |

The lancer hits what it hit, in the blows it took, with one exception: a Champion stands six blows of a Heavy Lancer where it stood five. What changed is how long the lancer stands. So a charge into archers that nobody protects ends as it did, and a charge into a line that holds does not. The third row is where the lancer's melee armour of 3 showed most: a sword that strikes for 5 took 2 off a lancer and takes 3 now, and a militiaman needed 58 blows for one. The last row is what the spear's two points do beside what they were for: an outrider without the Light Cavalry upgrade falls to three blows of a spear where it stood four. It lost to spears by 84 in a hundred at equal cost before and loses by 86.

**What was changed,** all of it in `src/sim/defs.ts`:

| | Was | Is |
|---|---|---|
| Lancer, health | 115 | 100 |
| Lancer, armour against blows and against arrows | 3 / 2 | 2 / 1 |
| Heavy Lances (Crown Age) | +25 health, +4 attack | +20 health, +2 attack |
| Spearman, bonus against cavalry | +14 | +16 (with Pike Drill +26, where it was +24) |

The archer was asked for by name and has no number of its own changed: what it gains against lancers is the point of armour the lancer lost against arrows, so that it stands to every other unit as it stood, the outrider included, which is the cheap answer to archers and keeps its 2. The lancer's health and melee armour are those of the first build, before pass one, less five health.

**What was tried on the way,** in the same fights:

- *Health alone (100).* Fifteen spearmen still lost to ten lancers without upgrades (4 lancers left), and swords with every upgrade still lost at equal cost (+13 for the lancers).
- *Health and melee armour, the spear as it was.* Fifteen spearmen beat ten lancers with 5.5 left; with +16 for the spear it is 10.5. More than +16 gave little more (+18: the mixed army kept 66 in a hundred where it keeps 63), and a larger bonus from Pike Drill changed no fight that was tried, because a pikeman's blows to bring down a lancer stay four up to a bonus that would make it three, which is +32.
- *No pierce armour at all (2 / 0).* Thirty archers then beat ten lancers in the Citadel Age with 16.5 left and are level with ten Heavy Lancers. Not taken: cavalry is the game's answer to archers, and at equal cost lancers should go on riding down archers that nobody stands in front of (79, 66 and 70 in a hundred now; it was 86, 79 and 81).
- *A bonus against cavalry for the archer.* +1 does for a lancer exactly what a point of its armour does, and falls on the outrider as well.
- *Heavy Lances at +20 and +3.* The same blows as +2 against every soldier but the Champion, so nothing that could be told apart.

**Where it stands** (row against column at equal cost, no micro, as in pass one; `npx tsx scripts/arena.ts matrix age=2 techs=all` and so on):

```
Citadel Age, no upgrades
              militia  spearman    archer skirmishe     scout    knight  catapult
    militia         .       +35       -51       +72       +37       -76        +8
   spearman       -35         .       -55        -0       +86       +74       +14
     archer       +51       +55         .       -77       -58       -79       -95
 skirmisher       -72        +0       +77         .       -89       -94       -97
      scout       -37       -86       +58       +89         .       -82       +45
     knight       +76       -74       +79       +94       +82         .      +100
   catapult        -8       -14       +95       +97       -45      -100         .

Citadel Age, every upgrade
              militia  spearman    archer skirmishe     scout    knight  catapult
    militia         .       +69       -34       +75       +42       +30        -7
   spearman       -69         .       -58       +36       +80       +84       -62
     archer       +34       +58         .       -69       -76       -66       -65
 skirmisher       -75       -36       +69         .       -93       -91       -84
      scout       -42       -80       +76       +93         .       -25       +53
     knight       -30       -84       +66       +91       +25         .       +51
   catapult        +7       +62       +65       +84       -53       -51         .

Crown Age, every upgrade
              militia  spearman    archer skirmishe     scout    knight  catapult
    militia         .       +74       -28       +83       +60       +47       +36
   spearman       -74         .       -65       +49       +74       +78       -23
     archer       +28       +65         .       -60       -73       -70       -25
 skirmisher       -83       -49       +60         .       -93       -93       -84
      scout       -60       -74       +73       +93         .       -43       +53
     knight       -47       -78       +70       +93       +43         .       +59
   catapult       -36       +23       +25       +84       -53       -59         .
```

Three things to read off it.

- **Swords with every upgrade beat lancers at equal cost now** (-30 in the Citadel Age, -47 in the Crown Age, where it was +29 both times), and lose to them until their own upgrades are bought (+76, and +57 with the Banner Age's). That fight was always near even, and it is steep: nine lancers lose to seventeen swords by 30 and ten win by 14, which is the whole of what the Stormriders' cheaper lancer buys (`tests/factions.test.ts`). It was not asked for and follows from the rest. It is also what the first principle of this document always said: it names archers and siege as what a lancer rides down, and never named swords.
- **In the Crown Age the sword line wins five fights of six** at equal cost and loses only to archers, where the lancer used to win five of six and lose only to spears. A Champion is slow, so it wins the fights it is given and not the ones it chooses, which is the other half of what made the lancer too strong: it was the best soldier and the fastest but one. Whether the Champion is now the unit to ask about is a question for a real game, and is written down with the others.
- **The outrider loses to the lancer by less** (-25 with every upgrade, where it was -51). Nothing of the outrider's changed but what spears do to it: +86 for the spears in the Banner Age, where it was +84.

**Tests.** `tests/balance.test.ts`, the group "the lancer, after test play", five cases of which four fail with the lancer as it was: fifteen spearmen beat ten lancers at all four stages; spears with archers behind them beat lancers of the same price at all four; a pikeman with the Citadel Age's upgrades beats a lancer with them one against one; a lancer falls to 25 arrows or fewer at every stage, thirty archers bring down ten lancers in the Citadel Age, and lancers still ride down archers at equal cost; and a lancer still beats every other soldier one against one. Beside them, "lancers ride down archers and swords" became two: they ride down archers, and swords that have no upgrades; and swords with every upgrade stand up to them and are not run over either (between -60 and +10). `tests/factions.test.ts` says of the Stormriders' cheaper lancer what is true now: by a little more than anybody's against archers and against swords without upgrades, and against swords with every upgrade the one lancer more that turns a fight that is near even. `tests/camp_bots.test.ts` shows the room a bot leaves at a camp on other handfuls than before, since a party of four archers and one lancer no longer clears a camp even by the plain arithmetic.

**Bot matches.** Bots are not who reported this, and a ladder cannot say whether the lancer is right for people now. What it can say is what the change does to the things that were levelled between bots with the lancer as it was: the three armies a bot may favour, of which the riders' is mostly lancers, and the Stormriders, whose lancers cost less and whose bots mostly field that army. It did a good deal. Between Hard bots a side of the riders' army lost 70 2v2s in a hundred to a side of the archers' army where it had lost 49, the infantry army fell with its lancers, and four Stormriders won 23 games of the default match in a hundred where they had won 43; Keepfall, where every army is two fifths lancers on both sides, did not move. So the bots' two armies with lancers in them were planned again, and that, with every ladder, is the next section: [The bots' armies, after the lancer](#the-bots-armies-after-the-lancer).

## The bots' armies, after the lancer

20 December 2026, pull request 44, the round after [The lancer, after test play](#the-lancer-after-test-play): 18,992 bot matches, 13,376 of them in seven rounds on GitHub and the rest on a developer's machine, with no error inside the simulation in any. The lancer was brought down for people, on a report from a real game. This section is what that did between bots, where three armies and four factions had been levelled round the lancer as it was, and what was changed for the bots so that they are level again. No unit's number is changed here, and nothing a person's own soldiers do.

**In short.** With the new lancer the two armies that have lancers in them fell, the riders' furthest: between Hard bots a whole side of it lost 70 2v2s in a hundred to a side of the archers' army and 60 to a side of the infantry army, where all three had been level, it lost 77 games of the default match in a hundred to the archers' army, and four Stormriders, whose bots mostly field it, won 23 games of the default match in a hundred against four of another faction. Keepfall did not move at all. What the two armies were short of, with a lancer that no longer rides through a line of archers, is catapults: the riders' army has fewer lancers, more archers and more than twice the catapults now, and the infantry army twice the catapults (`COMPOSITION` in `src/sim/ai.ts`). With that the three armies are level again in 2v2s, on the maps the plans were picked on and on new ones (55 and 53 games in a hundred for the archers' army against the riders', 53 and 52 for the infantry army against the riders', 48 and 47 for the infantry army against the archers'), and the Stormriders win 45 duels in a hundred against the other three, where they won 46 with the old lancer on the same maps and 38 without the new plans. At the size of the default match the riders' army is most of the way back and not all of it: a side of the archers' army beats it in 64 games of a hundred over two sets of maps, where it won 57 with the old lancer and 77 with the old plans, a side of the infantry army in 60, and four Stormriders win 40 games of the default match in a hundred against four of another faction, where they won 45 with the old lancer and 23 with the old plans. A further step of catapults did not close that, and it is left open below. The infantry army is level with the archers' army there again (56 games in a hundred over two sets of maps, where it had fallen to 43), which half of its step in catapults did not do. Between Medium bots, which a new skirmish has, the lancer and the new plans changed little; between Brutal bots the riders' army came back by less than between Hard ones and is still behind in 2v2s.

**What the lancer did between bots** (round one: GitHub run 50578851864, seeds 52000 to 53499, 2,544 matches). Six ladders between Hard bots, each played twice on the same maps: by the game with the new lancer and with `try=oldcav`, which puts the old numbers back (`scripts/trials.ts`). The side named first, and its games in a hundred of those that were decided:

| Hard bots, the same maps both times | The old lancer | The new lancer |
|---|---|---|
| 2v2: the archers' army against the riders' | 114 of 232 (49) | 161 of 229 (70) |
| 2v2: the infantry army against the riders' | 116 of 235 (49) | 142 of 235 (60) |
| 2v2: the infantry army against the archers' | 116 of 228 (51) | 91 of 227 (40) |
| The default match (4v4): the archers' army against the riders' | 49 of 81 (60) | 64 of 83 (77) |
| Duels: the Stormriders against each other faction | 165 of 359 (46) | 136 of 360 (38) |
| The default match: four Stormriders against four of another faction | 34 of 80 (43) | 19 of 82 (23) |

- **The riders' army fell against both others, and on every kind of map.** Against the archers' army it used to win the open map two games in three (54 of 80 on the steppe) and lose the forest; with the new lancer it lost all three (30 of 79 on the steppe, 20 of 76 on Gloamwood, 18 of 74 on Marchwood). The armies were as large as before at every minute that was counted and a match as long (44 minutes): what changed is what a lancer is worth in the fight. Of the soldiers the archers' side lost, lancers killed 44 parts in a hundred before and 36 after, and the riders' side lost 67,800 resources' worth of soldiers a game where it had lost 63,400.
- **The infantry army fell too, by its lancers.** A quarter of that army is lancers from the Citadel Age. Against the archers' army it went from level to 40 games in a hundred.
- **The Stormriders fell with the army their bots field,** against the League and Thornwood in duels (from 53 and 45 duels in a hundred to 36 and 38; against Valemark it stood at 40 both times) and by twenty games in a hundred in the default match. Their bonuses are all the riders': faster cavalry, cheaper outriders and lancers, faster stables.
- **The arena did not see it coming.** `scripts/arena.ts armies`, which sets two planned armies against each other at equal cost on a cleared field, had the archers' army ahead of the riders' before the change as well as after. A fight of two planned armies says which kinds do the killing; how the three armies stand to each other is a question for matches, as it was for stepping back ([The armies between Brutal bots](#the-armies-between-brutal-bots)).

**Keepfall did not move** (seeds 54000 to 55349, 3,456 matches on a developer's machine: the three pairings as duels, 2v2s and 4v4s, each twice). Every army a Keepfall bot fields is two fifths lancers from the Citadel Age, on both sides of every match, so a weaker lancer is weaker for both. The side named first, old lancer and then new:

| Keepfall, Hard bots | Duels | 2v2s | 4v4s |
|---|---|---|---|
| Infantry against riders | 116, then 130 of 240 | 102 of 240, then 101 of 240 | 39, then 43 of 96 |
| Infantry against archers | 114, then 110 of 240 | 117 of 240, then 107 of 239 | 41 of 96, then 43 of 95 |
| Archers against riders | 136, then 137 of 240 | 112 of 240, then 124 of 239 | 45 of 93, then 48 of 95 |

No cell moved by more than two plays of one ladder do (the most is 14 duels of 240). What that mode's armies leave open is what it left open before ([Keepfall's factions and armies](#keepfalls-factions-and-armies)).

**What the two armies were short of** (round two: run 50582144402, 2,880 matches on the maps of round one). The plans of the two armies were written round the old lancer, so other plans were tried, each a trial that writes into `COMPOSITION` and each against the armies it lost to. For the riders' army, how many 2v2s in a hundred it lost:

| The riders' army | To the archers' army | To the infantry army |
|---|---|---|
| As it was (4 lancers to 1.5 archers and 0.4 catapults in the Citadel Age) | 161 of 229 (70) | 142 of 235 (60) |
| More archers and fewer lancers (`rarch`: 3 to 2.5) | 142 of 224 (63) | 131 of 235 (56) |
| Swords beside the lancers (`rsword`) | 166 of 227 (73) | 126 of 232 (54) |
| More catapults (`rcat`: 1 part, and 1.3 in the Crown Age) | 138 of 228 (61) | 124 of 233 (53) |
| More archers and more catapults (`rboth`) | 128 of 234 (55) | 109 of 234 (47) |
| The same with half as many catapults again (`rmore`, round three) | 101 of 221 (46) | 112 of 227 (49) |

And for the infantry army, how many it won:

| The infantry army | Against the archers' army | Against the riders' army as it was |
|---|---|---|
| As it was (0.6 catapults in the Citadel Age, 0.8 in the Crown Age) | 91 of 227 (40) | 142 of 235 (60) |
| Skirmishers for half its lancers (`iskirm`) | 91 of 226 (40) | 122 of 224 (54) |
| Twice the catapults (`icat`) | 110 of 229 (48) | 139 of 231 (60) |

- **Catapults are what answers a line of archers now.** The old lancer rode through arrows (39 to bring one down) and did the killing itself. The new one falls to 25, so what reaches a line of archers has to come from further off: a stone that lands on a close line. More catapults were worth nine games in a hundred to the riders' army and eight to the infantry army, and they cost the infantry army nothing against riders.
- **More archers behind the lancers are worth nearly as much,** seven games in a hundred, and the two add up: 15 games in a hundred together against the archers' army, 13 against the infantry army.
- **Swords and skirmishers are not it.** Swords beside the lancers helped against the infantry army and not against archers, which is where the army stood worst; skirmishers, the unit the game teaches against archers, changed nothing for the infantry army against the archers' (91 of 226, where it was 91 of 227).

**The two together** (round three: run 50584863045, 2,016 matches, and 2,160 duels on a developer's machine). The riders' army with more archers and more catapults and the infantry army with twice the catapults, in one game (`try=rboth,icat`): on the maps the plans were picked on wherever a ladder was still missing, on maps that nothing had been played on, at the size of the default match, and for the Stormriders. The side named first:

| Hard bots, 2v2s | The old lancer | The new lancer, the old plans | The new plans, the same maps | The new plans, new maps |
|---|---|---|---|---|
| The archers' army against the riders' | 114 of 232 (49) | 161 of 229 (70) | 128 of 234 (55) | 124 of 232 (53) |
| The infantry army against the riders' | 116 of 235 (49) | 142 of 235 (60) | 121 of 230 (53) | 120 of 230 (52) |
| The infantry army against the archers' | 116 of 228 (51) | 91 of 227 (40) | 110 of 229 (48) | 107 of 226 (47) |

In 2v2s the three are level again within what a ladder of 240 games can tell, and on maps that had no part in the choice as on the others. They are where the record had them before the lancer was touched, too: 55, 50 and 45 ([The armies](#the-armies), "Hard is level"), inside the 40 to 60 that was aimed for then. The map decides less between the archers' army and the riders' than it did: the riders' army used to win two games in three on the steppe and lose two in three on Gloamwood, and it wins 53 in a hundred on the steppe now and loses 62 on Gloamwood (on the maps of round one; 55 and 65 on the new ones).

**The default match** (round three, and round four: run 50587720549, 864 matches). A ladder is 96 games on 48 maps, which is good to about five games in a hundred, so the pairing that fell furthest was played on two sets, and the old lancer was played on every set the new plans were:

| Hard bots, 4v4s | The old lancer | The new lancer, the old plans | The new plans |
|---|---|---|---|
| The archers' army against the riders', the maps of round one (seed 53400) | 49 of 81 (60) | 64 of 83 (77) | 49 of 79 (62) |
| The same on new maps (57100) | 46 of 85 (54) | not played | 54 of 82 (66) |
| The infantry army against the riders' (56900) | 39 of 84 (46) | not played | 52 of 86 (60) |
| The infantry army against the archers' (57000) | 46 of 82 (56) | 38 of 83 (46) | 43 of 84 (51) |
| The same on new maps (58900, round seven) | not played | 32 of 80 (40) | 50 of 83 (60) |
| Four Stormriders against four of another faction, the maps of round one (53300) | 34 of 80 (43) | 19 of 82 (23) | 29 of 82 (35) |
| The same on new maps (57200) | 40 of 85 (47) | not played | 35 of 77 (45) |

- **Most of the way back.** Against the archers' army the riders' army lost 77 games in a hundred with the old plans and loses 64 over the two sets with the new ones (103 of 161), where it lost 57 with the old lancer (95 of 166), which is the figure on record as well ([The factions, with the armies level](#the-factions-with-the-armies-level)). Four Stormriders won 23 in a hundred and win 40 over the two sets (64 of 159), where they won 45 (74 of 165).
- **And not all of it.** In the default match the riders' army is behind both others now, by about six games in ten each: it used to be level with the infantry army there (46 in a hundred for the infantry army on these maps, 55 on record). The infantry army and the archers' are level again: 56 games in a hundred for the infantry army over the two sets (93 of 167), where it won 43 with the old plans (70 of 163) and 56 with the old lancer on the first of them.
- **A further step of catapults does not close it.** With half as many catapults again in the riders' army (`rmore`) the archers' army won 49 of 79 and 45 of 81 (59 in a hundred over the two sets), the infantry army 52 of 83 (63), and four Stormriders 31 of 79 and 36 of 79 (42). None of that can be told from the first step by ladders of this size, the pairing with the infantry army is no better for it, and in 2v2s the further step puts the riders' army past level (it wins 54 in a hundred against the archers'). So the first step stands, and what the riders' army still lacks in a large fight is not catapults.

**The Stormriders and the four factions in duels.** One Stormrider against each other faction in turn on the maps of round one, and every faction against every other on the maps of the record (`fa=cycle fb=cycle seed=23500`, 180 duels a faction), each played three ways:

| Hard bots, duels | The old lancer | The new lancer, the old plans | The new plans |
|---|---|---|---|
| The Stormriders against each other faction (seed 52900) | 165 of 359 (46) | 136 of 360 (38) | 163 of 360 (45) |
| Every faction against every other (23500): the Solari League | 49 | 47 | 52 |
| The Stormriders | 41 | 37 | 43 |
| Thornwood | 59 | 64 | 56 |
| Valemark | 52 | 52 | 50 |

In duels the Stormriders are where they were, and the four stand closer together than before the lancer was touched: between 43 and 56 in a hundred, where it was 41 to 59 on these maps and 37 to 64 in between. (The record has 52, 52, 50 and 46 for this set of maps. That was the game of 9 December; farmers that carry nothing and the guard of a bot's town have changed every match since, and "the old lancer" here is the game of 19 December.) With the further step the Stormriders won 177 of 359 duels on seed 52900 and stood at 44 in a hundred on seed 23500: it is worth a little in duels and nothing that shows in the default match.

**The other two levels** (round five: run 50591436198, 2,144 matches). The plans were picked between Hard bots. Medium is the level a new skirmish and a new room have, and a Medium bot fields its shares and no answers; a Brutal bot answers as a Hard one does. Both were played with the plans as they are and as they were (`try=oldplans`), on maps that nothing had been played on. The side named first:

| Medium bots | On record, the old lancer | The new lancer, the old plans | The new plans |
|---|---|---|---|
| 2v2: the archers' army against the riders' (seed 57300) | 58 of 125 (46) | 98 of 235 (42) | 106 of 237 (45) |
| 2v2: the infantry army against the riders' (57600) | 66 of 126 (52) | 116 of 239 (49) | 122 of 237 (51) |
| 2v2: the infantry army against the archers' (57900) | 55 of 128 (43) | 107 of 236 (45) | 147 of 239 (62) |
| The default match: the archers' army against the riders' (58200) | 75 of 188 (40) | 40 of 95 (42) | 40 of 92 (43) |
| The default match: the infantry army against the archers' (58800, round six) | not played | 42 of 93 (45) | 46 of 92 (50) |

| Brutal bots, 2v2s | On record, the old lancer | The new lancer, the old plans | The new plans |
|---|---|---|---|
| The archers' army against the riders' (58300) | 180 of 324 (56) | 88 of 114 (77) | 72 of 105 (69) |
| The infantry army against the riders' (58500) | 141 of 353 (40) | not played | 57 of 117 (49) |
| The infantry army against the archers' (58700) | 155 of 349 (44) | not played | 47 of 118 (40) |

- **The lancer hardly touched Medium.** With the old plans the three pairings stand in 2v2s where the record has them (42, 49 and 45 for 46, 52 and 43), and in the default match a side of Medium bots' riders still beats a side of their archers in six games of ten, which was open before the lancer ([ROADMAP.md](ROADMAP.md), item 13, "Left" 6). What brought the riders' army down between Hard bots was a line of archers with the spearmen a Hard bot adds against riders in front of it; a Medium bot adds none. That is a reading and was not asked.
- **The riders' new plan changes nothing there** that these ladders can tell: 45 for 42 in 2v2s, 43 for 42 in the default match.
- **Twice the catapults is much for a Medium bot's infantry in 2v2s:** it wins 62 games in a hundred against the archers' army, where it won 45, with catapults doing 26 parts in a hundred of the killing where they did 21. In the default match the two are level with it (50, where it was 45). What was asked about that is in the next part, and on new maps it did not come back.
- **Between Brutal bots the riders' army fell as between Hard ones and came back by less.** A side of the archers' army beat it in 77 2v2s of a hundred with the old plans and beats it in 69 with the new ones, where the record has 56. The infantry army stands at 49 against the riders' and 40 against the archers', where the record has 40 and 44. About one Brutal 2v2 in ten has no winner within the hour, as before (58 of 512 here).

**Half a step for the infantry army** (round six: run 50593298666, 2,048 matches; round seven: run 50595583967, 880). Because twice the catapults looked like too much between Medium bots, half of that step was tried (`ihalf`: 0.9 parts of catapults in the Citadel Age and 1.15 in the Crown Age, where the old plan has 0.6 and 0.8 and the game 1.2 and 1.5), at all three levels and beside the whole step and none of it on the same maps. Won by the infantry army:

| The infantry army | None of the step (the old plan) | Half of it | The whole step, which is in the game |
|---|---|---|---|
| Hard, 2v2s against the archers' army, the maps of round one (52600) | 91 of 227 (40) | 101 of 227 (44) | 110 of 229 (48) |
| The same on the new maps of round three (56600) | not played | 107 of 224 (48) | 107 of 226 (47) |
| Hard, 2v2s against the riders' army as it is now (52300) | 109 of 234 (47) | 101 of 229 (44) | 121 of 230 (53) |
| The same on new maps (56300) | not played | 111 of 227 (49) | 120 of 230 (52) |
| Hard, the default match against the riders' army (56900) | not played | 52 of 85 (61) | 52 of 86 (60) |
| Hard, the default match against the archers' army (57000) | 38 of 83 (46) | 31 of 84 (37) | 43 of 84 (51) |
| The same on new maps (58900) | 32 of 80 (40) | 34 of 78 (44) | 50 of 83 (60) |
| Medium, 2v2s against the archers' army (57900) | 107 of 236 (45) | 125 of 239 (52) | 147 of 239 (62) |
| The same on new maps (59200) | not played | not played | 124 of 234 (53) |
| Medium, 2v2s against the riders' army (57600) | 116 of 239 (49) | 123 of 235 (52) | 122 of 237 (51) |
| Medium, the default match against the archers' army (58800) | 42 of 93 (45) | 49 of 92 (53) | 46 of 92 (50) |
| Brutal, 2v2s against the archers' army (58700) | not played | 37 of 116 (32) | 47 of 118 (40) |
| The same on new maps (59000) | not played | 41 of 107 (38) | 44 of 115 (38) |

- **The whole step stands.** In the default match between Hard bots it is what brings the infantry army level with the archers': 56 games in a hundred over the two sets of maps (93 of 167), where half of it gives 40 (65 of 162), which is no more than none of it gives (43; 70 of 163). Between Brutal bots half is no better than the whole (35 in a hundred over two sets, 78 of 223, for 39, 91 of 233). And in 2v2s between Hard bots the two cannot be told apart against the archers' army (46 and 48 in a hundred over two sets) and half is a little under against the riders' (46 for 52).
- **Medium's 62 was one draw's.** The same ladder on new maps gave 53 (124 of 234), which is 57 over both sets (271 of 473) and inside what was aimed for; half the step gave 52 on the first set, and in the default match between Medium bots the whole step is at 50 and half at 53. So twice the catapults is a little much for a Medium bot's infantry in 2v2s, if it is anything, and right at the size of the default match.
- **How it was decided.** A rule was set before round six was read: half goes in if the infantry army keeps 43 games in a hundred against the archers' in Hard 2v2s on both sets and comes to 57 or less in Medium ones. Round six met it, and in the same round the infantry army fell with half a step in the two places the rule had not named, the default match between Hard bots (37) and Brutal 2v2s (32). So nothing was built in on round six, and round seven asked those two again on maps that nothing had been played on, with a rule that named them: half goes in only at 43 or more in the Hard default match over both sets and 38 or more between Brutal bots. It came to 40 and 35.
- **One ladder's figure is one draw.** On the maps of seed 57000 the infantry army won 46 games of the default match in a hundred with none of the step, 37 with half and 51 with all of it, which is no order at all; on new maps it was 40, 44 and 60. Each of those is 96 games on 48 maps. The two sets together say what neither does.

**What is in the game now** (`COMPOSITION` in `src/sim/ai.ts`; the shares are of an army's soldiers by number, and a Hard or a Brutal bot adds its answers to them):

| | Citadel Age | Crown Age |
|---|---|---|
| The riders' army, as it was | 4 lancers, 1 outrider, 1.5 archers, 0.4 catapults | 5 lancers, 2 archers, 0.6 catapults |
| The riders' army now | 3 lancers, 1 outrider, 2.5 archers, 1 catapult | 3.5 lancers, 3.5 archers, 1.3 catapults |
| The infantry army, as it was | 3 swords, 1.5 spearmen, 2 lancers, 0.5 skirmishers, 0.6 catapults | 3.5 swords, 1.5 spearmen, 2.5 lancers, 0.5 skirmishers, 0.8 catapults |
| The infantry army now | the same with 1.2 catapults | the same with 1.5 catapults |
| Tried and not taken: the riders' army with half as many catapults again (`rmore`) | 1.5 catapults | 1.8 catapults |
| Tried and not taken: the infantry army with half its step (`ihalf`) | 0.9 catapults | 1.15 catapults |

The archers' army is what it was, and so are both armies in the first two ages, the answers (`ANSWERS`), the buildings (`PRODUCTION`) and every army of Keepfall (`KF_MIX`). The riders' army is still the one with the most lancers, two fifths of its soldiers, where the infantry army has a quarter, and its riders are half of what it costs in the Citadel Age and more than two fifths in the Crown Age, and the only one whose first building is the stable. `tests/army_bots.test.ts` holds what was decided here: the two armies with lancers have more than one soldier in eight in catapults from the Citadel Age, and the archers' army fewer than one in ten; no kind in the riders' army has more heads than its lancers, its riders are two fifths or more of its price and more than its archers or its engines, and it has more lancers than either other army; and a Hard bot of that army has trained lancers before all else, more than half as many archers, and three catapults by the 24th minute of a duel. All three fail with the plans as they were. The older case that plays the infantry army against the archers' asks the archers' army for a tenth more archers than lancers now, where it asked for a quarter more: with twice the catapults across the field that army trained 24 and 20 in that game, and never fewer than six to five in fifteen such duels. `try=oldplans` plays the plans as they were (`scripts/trials.ts`), and the built-in plans replay the trial they were picked as, game for game and hash for hash.

**What is another match.** Every match in which a bot fields the riders' army or the infantry army in the Citadel Age, which is nearly every match with bots in it. The two reference games, each played twice with the same hash and no error inside the simulation:

| Game | Ended on, with the new lancer and the old plans | Ends on now |
|---|---|---|
| `npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2` | 596725513 | 1291855969 |
| `npx tsx scripts/bench.ts 8 30 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` | 2205073979 | 3305942748 |

A match whose bots all field the archers' army is the match it was (two of the first eight duels of the ladder on seed 23500 end on the hash they had), and so is every Keepfall match, whose bots have a table of their own (`KF_MIX`).

**What it does not say, and what is left.**

- *The riders' army in the default match.* It loses about six games in ten to each of the other two between Hard bots now, and four Stormriders win 40 games in a hundred, where they won 45. It is the open map that it lost. Against the archers' army it stands in the forest where it stood with the old lancer (it loses 68 games of the default match in a hundred on Gloamwood and 63 on Marchwood over the two sets, where it lost 66 and 66), and on the steppe it wins 39 in a hundred (21 of 54), where it won 60 (34 of 57). The old lancer won the open map by riding a line of archers down, the more so the larger the armies ([The map and the army a bot picks](#the-map-and-the-army-a-bot-picks)); the new plans win the steppe back in 2v2s (53 and 55 in a hundred for the riders' army) and not at this size. Not asked: the answers (`ANSWERS`: a Hard bot adds three parts of spearmen against an army of riders, and a spearman brings a lancer down in six blows now where it took nine), a side of several armies beside a whole side of one, and the Stormriders' own bonuses, which are all the riders' and are numbers for people too. And it may be left as it is: a lancer that is weaker in a large fight in the open is what the report asked for ([ROADMAP.md](ROADMAP.md), item 13, "Left" 9).
- *The four factions in team games.* Only the Stormriders' own ladders and one set of duels between all four were played. Where Thornwood, Valemark and the League stand in 2v2s and in the default match with the lancer as it is has not been asked, and Valemark's bots mostly field the infantry army, which has a new plan as well.
- *Medium bots.* What was open there before the lancer is open still: in the default match a whole side of their riders beats a whole side of their archers in six games of ten (52 of 92 now). And the infantry army against the archers' in 2v2s stands at 57 in a hundred over two sets with twice the catapults, with one set at 62. The Stormriders and the other factions were not played between Medium bots with the lancer as it is.
- *Brutal bots.* A side of the archers' army beats a side of the riders' in 69 2v2s of a hundred there, where the record has 56, so between Brutal bots the riders' army is behind in 2v2s as well as in the default match, which was not played at that level. The infantry army wins 39 in a hundred against the archers' over two sets, where the record has 44. Why the new plans bring back less there than between Hard bots was not asked.
- *Keepfall.* Its figures here are of the mode as it stood at pull request 41. The mode was being changed the same night (a keep's volley, and more is planned), and its armies are that work's to measure.
- *People.* Nobody has played against the new plans. A bot of the riders' army has three or four catapults by the 24th minute of a duel where it had one or two, and a stone spares its own side, which is a rule the owner may want otherwise ([ROADMAP.md](ROADMAP.md#decisions-waiting-for-the-owner), "The bots' armies").

**Rules that came out of it.**

- *A change to a unit that an army is built on is a change to the bots' armies and to a faction.* Play the three pairings of armies and the faction that fields the unit beside the old numbers on the same maps (a trial that puts them back, as `oldcav` did) before the change is merged or in the hour after, and say in the pull request what they said. The lancer's change was merged at the owner's word before its ladders were in, which was right for a report from a real game; the bots were three hours behind it.
- *What a planned army is short of shows in "soldiers lost, in what they cost".* The share of the killing that lancers did fell from 44 parts in a hundred to 36, and nothing took it up until catapults did (23 with the new plan).
- *An army's plan is tried against every army it meets, on the maps of the ladder it lost.* Each of the six plans cost two ladders of 240 2v2s and could be read beside a figure that was already there; the two that were taken were then played together, since a plan for one army changes the fights of the other.
- *A rule that is set before a round is read names every ladder of the round.* The first rule for half a step named two of twelve, and the ten it left out were what spoke against the step. And a figure that decides something is played on a second set of maps before it does: Medium's 62 was 53 there, and the Hard default match's 37 stood beside 46 for no step at all.
- *The request file on `main` is played again by every branch that merges `main` in.* It held round one's twelve ladders after pull request 41, and two other branches played them again that night. A pull request leaves the file with no line to play.
