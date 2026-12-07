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
| `scripts/arena.ts duel` | One match-up in detail, with per-side age, upgrades, faction, rank and simple micro (`kite`, `focus`) | `npx tsx scripts/arena.ts duel archer militia microA=kite` |
| `scripts/arena.ts siege` | Units against a building, including its defensive fire | `npx tsx scripts/arena.ts siege ram tower count=4` |
| `scripts/ladder.ts` | Many bot games, summarised: win rates by level, faction and map, game length, age-up times, villager counts, army mix | `npx tsx scripts/ladder.ts a=3 b=2 games=60` |
| `scripts/bench.ts` | One bot game with a timeline, for looking closely | `npx tsx scripts/bench.ts 8 60 marchwood 11 3,3,3,3,3,3,3,3 teams=4v4` |

Arguments are documented at the top of each file. Reading a matrix cell: `+62` means the row unit won with 62 percent of its value alive; `-45` means it lost and the column unit kept 45 percent.

Practical notes:

- A ladder of 96 one-against-one games takes about three minutes on four cores when split with `shard=0/4` … `shard=3/4` and a shared `out=` file.
- **Sample size matters.** With about 15 games per faction pairing, a 9 to 6 result means nothing. Look at a faction's total over 45 or more games, and repeat on new seeds (`seed=`) before believing a difference of less than 15 points.
- To test a change without touching your working tree, copy the repository to a scratch folder, link `node_modules` into it, change the number there and run the ladder from that folder.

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
| Lancers: more health and melee armour; the heavy lance upgrade is larger | The gold-heavy unit is worth its gold: it beats everything except spears |
| Catapults: less damage to units, more to buildings | Still punish clumps; no longer erase armies |
| Leading Shots costs less; the Crown Age costs more and takes longer | The technology is bought; the last age arrives in the target window |

Where it stands (row against column, equal value, no micro):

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

Bots get no resource bonus at any level. Levels differ in economy size, number of halls and production buildings, whether they research upgrades and build counters, whether their archers hit and run, and whether they judge a fight before taking it and pull back from one they are losing (`LEVELS` in `src/sim/ai.ts`).

| Pairing (60 games each, factions mirrored) | Stronger level wins |
|---|---|
| Brutal against Hard | 73% |
| Hard against Medium | 73% |
| Medium against Easy | 85% |

Bot games end: one game in 180 ran out the 75-minute limit.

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

## Open questions for playtesters

- Is the Stormriders' 5 percent speed still worth picking them for, and does Solari with mass lancers feel unfair?
- Are lancers too strong late for anyone who cannot afford spears in time? The matrix says spears answer them; games may say otherwise.
- Does kiting with archers feel rewarding without feeling mandatory?
- Is the Great Hall's defensive fire right against early pressure in team games, where two players can rush one?
- Are 4v4 games too long with conquest as the only way to win? Bots finish them in about 45 minutes, but one of eight took 76.
- Bots bank about 1,400 resources by minute 15 instead of spending them. That makes bots weaker than their economy and hides the value of economic bonuses in every bot test.
- Brutal and Hard are 73 percent apart from the level below, short of the 85 percent target. Is Hard hard enough for good players, and is Easy easy enough for newcomers?

## How to continue

1. Reproduce the complaint in the arena or the ladder first, and write down the command line.
2. Change one thing in `defs.ts` (or `LEVELS` and the bot code for bot problems).
3. Re-run the same command line and the neighbouring cells of the matrix: fixing one match-up usually moves two others.
4. Run `npx vitest run tests/balance.test.ts`. If a relation you meant to change is pinned there, change the test in the same commit and say why.
5. Add a line to this document: what was wrong, the evidence, the change, the result.
