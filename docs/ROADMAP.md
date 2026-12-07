# Roadmap

What exists, what is being worked on, what should come next, and what is known to be weak. The reasons and sources for most items are in [DESIGN_RESEARCH.md](DESIGN_RESEARCH.md), whose section 6 ranks 22 recommendations by impact for effort; "R7" below means recommendation 7 there. Design intent is in [GAME_DESIGN.md](GAME_DESIGN.md); the code structure referred to under "Files" is explained in [ARCHITECTURE.md](ARCHITECTURE.md).

Sizes use the research document's scale: **S** is days, **M** a week or two, **L** longer.

Keep this file current. When work lands, move it to "Done" and delete whatever it fixed from "Known limitations". When you find a weakness you are not fixing, add it there.

## Done

| Area | What exists | Where |
|---|---|---|
| Simulation | Deterministic tick, commands, snapshots, state hash; hardened after an independent review with one regression group per finding. | `src/sim`, `tests/sim.test.ts`, `tests/regress.test.ts` |
| Economy | Four resources as map tiles, drop-off buildings, permanent farms, housing and a population cap, production queues, rally points. | `src/sim/units.ts`, `buildings.ts` |
| Ages and content | Four ages, nine units, thirteen buildings plus three wall pieces and waystones, economy, unit-line and forge technologies, four factions on one roster. | `src/sim/defs.ts` |
| Combat | Wind-up and reload, simulated projectiles, class bonuses and two armour types, splash, veterancy, attack-move, formation moves, queued orders. | `src/sim/combat.ts`, `units.ts`, `commands.ts` |
| Unit control (R2) | Three stances per soldier (aggressive, defensive on a leash with a walk back to the post, hold position) and a patrol order, with command-card buttons that show the stance in force. | `STANCE_*` and `Entity.stance` in `src/sim/state.ts`, `acquire()`, `endAttack()` and `orderPatrol()` in `units.ts`, `stance` and `patrol` in `commands.ts`, `commandCard()` in `src/client/session.ts`, `tests/verbs.test.ts` |
| Ways to win (R5) | Two optional endings beside conquest, both off by default: Concord (a team that holds most waystones starts a public countdown, dropped the moment the hold breaks) and a time limit decided on score, with a draw on equal scores. A bar under the top bar, the time left beside the clock, alerts and a horn, and an end screen that says how the match was won and shows the score. Set in the skirmish setup, the lobby or the quick-start address. | `src/sim/victory.ts`, `concord` and `timeLimit` in `GameConfig` and `RoomConfig`, `Hud.updateVictory()`, `tests/victory.test.ts` |
| Market and tribute (R3) | A Market from the Banner Age: selling food, wood and stone for gold and buying them back, a lot at a time, on one price list for the whole match that every trade moves and that drifts back when left alone; the Market keeps a cut both ways. Tribute to an ally for a fee, from a panel at the Market, with an alert for the receiver. Bots that spend what they gather build a Market, sell a pile when they are short of gold and send an ally in need a share. | `market`, `MARKET_*` and `TRIBUTE_*` in `src/sim/defs.ts`, `src/sim/market.ts`, `trade` and `tribute` in `commands.ts`, `src/sim/ai_market.ts`, `marketCard()` in `src/client/session.ts`, `updateTribute()` in `hud.ts`, `tests/market.test.ts` |
| Walls and gates (R10) | Palisade from the Hearth Age, stone wall and gate from the Banner Age, one tile each. A palisade or a wall is dragged out as a line with the count and the price beside the pointer, and is paid for and built segment by segment. A gate lets the owner's team through and nobody else, and can replace a finished segment. Soldiers attack a wall only when it is in their way, and then break in by themselves. Walls and gates do not keep a player in the game. | `palisade`, `wall` and `gate` in `src/sim/defs.ts`, the `wall` command and `wallLine()` in `commands.ts`, `blockFor()` and `viewTeam()` in `state.ts`, `canReach()` in `combat.ts`, `acquireWalled()` in `units.ts`, `updateWallLine()` in `src/client/session.ts`, `tests/walls.test.ts` |
| Movement | Budgeted A*, shared group paths, path smoothing, unit separation, orders that always end. | `src/sim/path.ts`, `move.ts`, `step.ts` |
| Maps | Three generated map types (open, dense forest, and a hybrid with wooded homes round an open centre), everything a player needs guaranteed reachable, team-aware start positions with sheltered and exposed seats, equal starting kits, waystones, automatic map size; property tests and a map viewer (R11). | `src/sim/mapgen.ts`, `tests/mapgen.test.ts`, `scripts/mapview.ts` |
| Balance | Arena and ladder tools, a first pass over counters, pacing, factions and bot levels, and tests that pin the counter relations. | `scripts/arena.ts`, `scripts/ladder.ts`, `tests/balance.test.ts`, `docs/BALANCE.md` |
| Bots | Four levels inside the simulation, acting only through commands and with no free resources. From Medium up they spend what they gather to a plan, agree on one enemy as a team, help an ally whose town is attacked, trade and send tribute at the Market, and resign a game that is clearly lost; Hard and Brutal count towers and halls before they attack. | `LEVELS` and `think()` in `src/sim/ai.ts`, `src/sim/ai_market.ts`, `docs/BALANCE.md` |
| Client | Procedural 3D models, instanced rendering, units as jointed figures (next row), fog of war with remembered buildings, HUD with keyboard-grid command card, minimap, synthesised sound, quality settings, How to play. A graphics pass inside the same frame budget: varied ground with tufts, flowers and stumps, water coloured by depth, cloud shadows, wind, chimney and battle smoke, scaffolds, rally flags, arrow trails and toppling deaths, with the moving effects compiled out on Low. | `src/client`, `src/client/render` |
| Unit figures and swappable art | All nine units are figures with joints: a skeleton, a mesh hung on it, and clips for standing, walking, striking, dying and a villager's work, written in code. The animation is worked out beforehand into a texture, so a unit is one instance and a unit type one draw call; blows land on the tick of the damage and feet do not slide. The screens know the renderer only as a `WorldView`, and every model comes through `getModels()`, where another figure (a loaded model, for one) can take a unit's place. A figure lab shows figures and clips without a match. | `src/client/render/view.ts`, `index.ts`, `figure.ts`, `rig.ts`, `figures.ts`, `geo.ts`, `src/client/lab.ts`, `tests/figures.test.ts` |
| The great beast | The Cairnback: a neutral beast in a lair at the middle of every standard map, the owner's idea. Asleep until a fixed minute, fought only from inside its ring of stones, mending when the ring is empty, and paying the team that did most of the damage in food and gold and with a boon (units that mend between battles) until it returns, tougher. A match setting leaves it out. It has a figure with clips of its own, and its state is on every player's screens: a chip in the top bar, a bar with its health and each team's share, alerts, a ring on the minimap. Bots do not go for it yet (item 10). | `src/sim/wilds.ts`, the lair in `mapgen.ts`, `wildMind()` in `units.ts`, `canAttack()` in `combat.ts`, `cairnback()` in `src/client/render/figures.ts`, `updateBeast()` in `src/client/hud.ts`, `tests/wilds.test.ts` |
| Multiplayer | Rooms with codes, eight seats, teams, bots in seats, chat (all and allies), map signals to allies (Alt+click), pause, reconnect to the same seat, a bot (the regent) that holds a dropped player's seat until they return, late spectators, hash checks with snapshot repair, input validation and rate limits. | `src/net`, `server`, `tests/net.test.ts` |
| Hosting | Single-process server that also serves the client; a container image verified with the real game (also behind TLS); Render Blueprint, Fly.io config; hosting guide. | `server`, `Dockerfile`, `render.yaml`, `fly.toml`, `docs/HOSTING.md` |
| Process | CI on pull requests and `main`: type check, tests, build, and an image check when image inputs change. Design research with sources. | `.github/workflows/ci.yml`, `.github/workflows/docker.yml`, `docs/DESIGN_RESEARCH.md` |

Parts of later recommendations that already exist: villagers per resource, the idle-villager button and the selection keys (R1); allied chat (R3); rejoining from a snapshot and pausing (R7); late spectators with full vision (R8); pathing regression tests and local order markers (R6).

## In progress

As of 7 December 2026, pull requests 1 to 14 are merged: Keepfall's bots and screens, the regent (items 5 and 6), bots that fight over a Concord countdown (item 4, "Done so far"), Keepfall's second balance pass (item 5, "Done so far"), the units as jointed figures behind two seams (item 9, "Done so far") and the great beast as something a person can go for (item 10, "Done so far") are in. The owner has been shown pictures of the looks and has the choice between them (item 9, "Left"). In progress, in this order, are the rest of his three requests of 7 December: bots that go for the beast and its balance (item 10, "Left"), guarded camps (item 11) and heroes as an optional setting (item 12). When you start an item from "Next", say so here so two people do not build it twice.

## Next

In rough order. Each is small enough to be one pull request or a short series.

### 1. Stances and patrol, the rest (R2), size S

- **What:** bots that put the soldiers they leave at home on the defensive stance and patrol their own approaches; patrol routes with more than two points (Shift+click adds a waypoint); a line on the ground for the patrol route and a mark for the guard point of selected units; a stance for newly trained units, set on the building, so that reinforcements arrive the way the player wants them.
- **Why:** the stances and the two-point patrol exist, but only people use them: bots never issue `stance` or `patrol`, so their defenders can still be baited. A patrol cannot follow a wall or go round a base, and nothing on the ground shows where a defensive unit will walk back to.
- **Files:** the defence part of `think()` in `ai.ts`; the `patrol` variant of `Order` (`state.ts`), `orderPatrol()` in `units.ts` and `mixOrder` in `hash.ts` for waypoints; markers in `render/world.ts`; a default stance on production buildings (`buildings.ts`, a command, `commandCard()`).

### 2. Team kit: shouts, kinds of signal (R3), size S

- **What:** a dozen original numbered shouts; kinds of signal (attack here, defend here) on top of the single "look here" signal that exists.
- **Why:** coordination is the skill of team games, and silent teams are a common complaint in the research.
- **Files:** signals are not simulation state: the `signal` message is relayed to the sender's team the way allied chat is (`protocol.ts`, `Room.handle()`, `NetClient.onFrame()`, `Driver.signal`, `Minimap.ping()`), and a kind would be one more field on it. Shouts are chat macros with a synthesised voice (`hud.ts`, `audio.ts`).

### 3. Economy and production at a glance, the rest (R1), size S

- **What:** a marker on a Great Hall or military building that sits idle while its unit is affordable; a strip listing everything in production with click-to-jump; a key to select all buildings of one type.
- **Why:** shows what strong players track by habit and leaves acting on it manual.
- **Files:** `hud.ts`, `session.ts`, `input.ts`, the overlay in `render/world.ts`.

### 4. Ways to end and pace a match, the rest (R5), size S to M each

- **Done so far:** bots that play for Concord (`src/sim/ai_concord.ts`, `tests/concord_bots.test.ts`): they break an enemy countdown, guard their team's waystones and claim the ones on their side, each level at its own moment and in its own strength (see "Bots" in [GAME_DESIGN.md](GAME_DESIGN.md#bots) and the measurements in [BALANCE.md](BALANCE.md#concord-and-the-time-limit)).
- **Left:** bots that count the score near a time limit; a truce timer; start variants. Then what only play can settle: how long the countdown should be for each team size, whether "most" should ask for more than a bare majority on large maps, the weights in the score, and how hard the bots should press a countdown of their own (they guard and claim, but they do not plan a push for the last waystone).
- **Why:** a truce protects the opening of a team game; start variants change how it opens; and the countdown's length decides whether Concord is a quicker way out for the stronger side or only another way to say who has won.
- **Files:** the army and defence sections of `think()` in `ai.ts`, reading `state.concord`, `concordLeft()` and `teamScores()`; a truce is one more option in `GameConfig` and `RoomConfig` and a check where attacks are ordered and targets are acquired (`commands.ts`, `units.ts`); start variants are options read by `createGame()` (`game.ts`) and `generateMap()`; the `SCORE_*` weights are in `victory.ts`.

### 5. Auto-spawn battle mode (R17), size M

- **What:** a mode with no economy. Each player's keeps muster units on a timer up to a cap, kills advance the player's age, razing a keep grants builders, losing the last keep eliminates. The owner asked for a mode of this kind.
- **Done so far (Keepfall):** the rules (`src/sim/keepfall.ts`, described in [GAME_DESIGN.md](GAME_DESIGN.md#keepfall-the-battle-mode) and [ARCHITECTURE.md](ARCHITECTURE.md#game-modes-keepfall)), the `muster` and `raise` commands, the room setting, the keep and its model, tests (`tests/keepfall.test.ts`), and `?quick=1&mode=keepfall`. Spoils are stone that raises a keep, not builders. The screens: a Mode choice in the skirmish setup and the room, the keep's command card (a button per soldier, Raise a Keep) and selection panel, a top bar with kills toward the next age, keeps, stone and the Waystone pace, the mode's alerts and end screen, a How to play page and a README entry. The bots, at all four levels (`src/sim/ai_keepfall.ts`, tests in `tests/keepfall_bots.test.ts`), `mode=keepfall` for `scripts/bench.ts` and `scripts/ladder.ts`, and a first balance pass from bot games ([BALANCE.md](BALANCE.md#keepfall-first-pass)). A second pass on several hundred bot games ([BALANCE.md](BALANCE.md#keepfall-second-pass)): everyone follows the first player into an age a fixed time later (`KEEPFALL_FOLLOW`, `keepfallAgeDue()`), so that being first is a head start and not the match, with fewer kills for an age; bots that disband soldiers to let a waiting ram out, go to an ally's keep from Medium up, and resign a match that is lost. A 4v4 between Hard bots now takes about twenty minutes, three games in four end inside the 15 to 25 minutes aimed at, and every level beats the one below it.
- **Left:** losing the first keep is still losing the match (both sides raze a keep in fewer than one game in five, because a player with one keep is out when it falls and the razer gains a second): a second keep for every player at the start is the change left to try, and it changes the opening. 1v1 and 2v2 games are short, 13 to 16 minutes. Factions in Keepfall are unmeasured beyond twelve games. And everything so far is bots against bots: what a person needs to be told (that a ram is waiting for room, for one) will show when people play.
- **Why:** a 15 to 25 minute game that isolates army control, for nights when nobody wants a long match.
- **Files:** a mode setting in `GameConfig` and `RoomConfig`; the start state in `createGame()`; a keep in `defs.ts` with its spawn rule in `buildings.ts`; kill-based ageing next to `creditKill()`; an arena layout in `mapgen.ts`; an army-only branch in the bots; menus and lobby.
- **Caution:** the research warns against many half-finished modes. Do this after the standard mode feels right.

### 6. Holding a dropped seat (R7), size M

- **What:** a bot takes over a disconnected player's seat within seconds and hands it back on return ("Regent"), instead of the forfeit after a grace period; pause by vote with a limit; removing a player during a match; a periodic server autosave.
- **Done so far (the regent):** the server-only `regent` command (`setRegent()` in `src/sim/commands.ts`, refused by `validateCommand()`), `Player.regent` and the `regent` event, the bot level and the flag in the hash, the takeover and hand-back in `Room` (`startRegent()`, `endRegent()`, `Tuning.regentAfterMs` and `regentLevel`), bots that start in the middle of a match and a regent that never resigns, the scoreboard's "away, a bot plays" and the welcome back in the client, the same takeover in Keepfall (`tests/keepfall_bots.test.ts`), tests (`tests/regent.test.ts` and the regent group in `tests/net.test.ts`), described in [GAME_DESIGN.md](GAME_DESIGN.md#bots) and [ARCHITECTURE.md](ARCHITECTURE.md#reconnecting-late-joiners-and-spectators).
- **Left:** pause by vote; removing a player during a match (today the host can remove members only in the lobby, so a player who will not come back holds their seat, through the regent, until the match ends); autosave.
- **Why:** long team games should not hang on one connection, and a server restart currently ends every match.
- **Files:** the takeover must happen inside the simulation so every peer switches together: a command that only the server may issue (rejected by `validateCommand()` when it comes from a client, queued by `Room` the way `resign` is on forfeit); bot start-up mid-match in `updateAI()`; `Room.sweep()` and `Room.remove()`; autosave means writing `serializeState()` output and room state to disk and restoring it in `startServer()`.

### 7. Walls and gates, the rest (R10), size S to M

- **What:** bots that wall: a palisade across the open side of a town on the open map, a gate where their own villagers and army go through. A lock on a gate, so that the owner can shut allies out or leave it standing open. Wall prices and strengths from real games, and map generation that decides how much of a town each map leaves to be walled.
- **Why:** walls and gates exist (see "Done"), but only people build them, so against bots a wall is a free advantage on defence. The prices are a first guess: in the arena ten Militia need more than three minutes for one stone segment, and nothing in the Banner Age brings one down faster.
- **Files:** the "Buildings" section of `think()` in `ai.ts`, issuing the `wall` command along a line worked out from the map; a flag on the gate entity with a command and a button for the lock (`setBuildingTiles()` already opens a gate per team); `palisade`, `wall` and `gate` in `defs.ts`; `mapgen.ts` and `scripts/mapview.ts` for how open each start is.

### 8. Pathing and responsiveness as a tested pillar (R6), size M

- **What:** more deterministic movement tests (a villager's round trip stays near the shortest path, forty units pass a two-tile gap in bounded time, no unit stuck beyond a limit), the benchmark in CI, and a measured input-to-response time over a real connection.
- **Why:** unit obedience is the most cited complaint about the genre's classics.
- **Files:** `tests/regress.test.ts` or a new suite, `scripts/bench.ts`, `.github/workflows/ci.yml`.

### 9. The look of the units, and art that can be swapped (the owner's note), size M

- **What:** two things. First, a seam. The rules already know nothing about how anything is drawn (`src/sim` imports no Three.js), and the same should hold one layer up: the set of models, or the whole renderer, should be replaceable without touching the rules or the screens. Second, better-looking units. Figures and the way they move are the weak part of art that is made in code, so try animated low-poly figures from free packs with a clear licence against better built-in ones, drawn in a way that holds a full 4v4 on an ordinary laptop, and let the owner choose from pictures.
- **Why:** the owner asked when a port to a full game engine would be worth it. The answer was that the limit is the art and not the engine, and he chose to stay and "keep the engine as modular as possible".
- **Done so far:** both seams and new built-in figures, described in [ARCHITECTURE.md](ARCHITECTURE.md#renderer). The screens know the renderer only as a `WorldView` made by `createWorldView()`, and everything that is drawn comes from `getModels()`, where `useFigure()` puts another figure in a unit's place. All nine units are figures with joints whose animation is worked out beforehand into a texture: a unit is one instance, a unit type one draw call. There is a figure lab (`/?lab=figures`) and a test suite (`tests/figures.test.ts`). The cost was measured on one frozen late 4v4 against the rigid models the figures replaced: 13 to 29% fewer draw calls and 1 to 8% more triangles, with a third to a half as many points to move for each ([ARCHITECTURE.md](ARCHITECTURE.md#performance)).
- **The trial with free packs:** rigged, animated models from two public-domain (CC0) sets were loaded through `useFigure()` and played a 4v4. That proves the seam for loaded models: two bones a vertex, normals of their own, clothing in the team colour, clips sampled into the same table. The sets that could be reached from the development environment were the wrong ones for this game: small, big-headed modern people without weapons, whose heads hide their bodies from the game's camera, and a thin modern worker of 1,852 triangles. The heavier sets have 6,000 to 20,000 triangles and 31 to 62 bones a figure, far too many for 1,600 units without cutting them down. None has a mounted soldier or a siege engine, so riders and engines stay built in whatever is chosen. Nothing from a pack is in the repository, the trial loader included, and hard rule 8 of `CLAUDE.md` stands.
- **Left:** the owner's choice, from pictures of the same moments of one match in the old look, the new one and the pack figures. Medieval low-poly sets exist, but the sites that host them are blocked from the development environment, so their licences are unconfirmed and getting them needs the owner: allow those sites in the environment's network settings, or upload the archives. If a set is adopted: a loader beside `figures.ts` that turns a model into a `Figure`, a licence list in the repository, and hard rule 8 and the README changed in the same pull request. No paid tool without the owner's word. Sprites rendered from the 3D figures stay in reserve for the day big fights lag. Buildings and props still keep the corners of their faces apart; sharing them as the figures do would cut the points the graphics chip handles.
- **Why before the beast:** the beast, the camp guards and the heroes all need models, and they should be made the way the units are made, as figures.
- **Files:** `src/client/render/view.ts`, `index.ts`, `figure.ts`, `rig.ts`, `figures.ts` and `geo.ts`, the unit drawing in `render/world.ts`, the pose in the shader patch of `render/fow.ts`, `src/client/icons.ts`, `src/client/lab.ts`, `tests/figures.test.ts`, `scripts/screenshots.cjs` for the pictures; `renderer.stats()` before and after.

### 10. The great beast (the owner's request), size M

- **What:** one great neutral beast on every map, the Cairnback (a working name): a colossal creature with standing stones grown into its back, as old as the Waystones. Killing it takes a real army and a decision to go, and the team that did the work is paid a reward that everybody is told about. The owner's words: "there must be a deliberate effort to try to slay a big beast and get a big reward for it".
- **Kept predictable,** because the owner wants the best plan and execution to win and nothing hidden or swingy: a fixed place and schedule; the beast never leaves its lair; it heals when it is left alone, so it cannot be worn down across a whole match; the reward goes to the team that dealt most of the damage since the beast was last whole, not to whoever lands the last blow; and every player's screen shows the state of the beast and of a fight with it.
- **Done so far:** the beast is in the game and a person can go for it. The rules are in [GAME_DESIGN.md](GAME_DESIGN.md#the-great-beast): a lair at the middle of every map; asleep until a fixed minute; fought only from inside its ring; it mends when the ring is empty and then forgets the fight; food and gold for every player of the team that did most of the damage, and the boon Cairnblood (units that mend between battles) until the beast returns, tougher. A match setting leaves it out, and Keepfall has none. It has a figure of its own, with clips for sleeping, getting up, charging, its blow and its fall. How it is built is in [ARCHITECTURE.md](ARCHITECTURE.md#the-wilds-the-great-beast), and `tests/wilds.test.ts` pins the rules.
- **Left, in this order:**
  1. *Bots that go for it.* They do not know it exists. A team of bots should weigh the beast against an attack (is the army big enough, is the enemy at home), go together, leave a fight that is lost, and come to the ring when the enemy is at it. Most likely a file of its own beside `src/sim/ai_concord.ts`, called from `think()`, with the differences between the levels in a table.
  2. *A ladder* on GitHub of 4v4 games between such bots: the minute the beast first falls, how often and to whom, and how much more often the team that slew it wins the match.
  3. *The numbers.* The first ones were set in controlled fights ([BALANCE.md](BALANCE.md#the-great-beast-first-numbers)) and two things are known to be wrong. An army of the Crown Age with every upgrade kills the beast in half a minute for next to nothing, so its strength should follow the match (the ages reached, or the minutes played) and not only the times it has fallen. And every player is paid the same whatever the size of the team, so the beast is worth four times as much to a team of four as to the winner of a 1v1.
  4. *Pictures* of a fight at the lair for the README, once bots fight there by themselves.
- **Files:** `src/sim/wilds.ts`, the lair in `mapgen.ts`, `wildMind()` in `units.ts`, `canAttack()` in `combat.ts`, `src/sim/ai.ts`, `cairnback()` in `src/client/render/figures.ts`, `updateBeast()` in `src/client/hud.ts`, `tests/wilds.test.ts`, `scripts/arena.ts beast`, `scripts/ladder-request.txt`.

### 11. Guarded camps (the owner's request), size M

- **What:** a few small camps of neutral creatures at fixed, mirrored places on every map, each with guards whose number and kind are known and a modest, known prize (a cache of resources) for whoever clears it. The owner asked for "a way to get rewards through dungeons as an alternative" to villagers; the agreed shape keeps villagers the main economy, so a camp is worth a few minutes of gathering, and clearing one costs soldiers.
- **Why after the beast:** it uses the same neutral creatures (a unit owned by `WILD` that takes its orders from `wildMind()`; see [ARCHITECTURE.md](ARCHITECTURE.md#the-wilds-the-great-beast)), and with heroes switched on (item 12) the camps are where a hero earns its levels.
- **Files:** camp placement in `mapgen.ts` with the fairness figures of `scripts/mapview.ts`; guards that hold their ground; the cache as a pick-up or a one-time payment; minimap marks; bots that clear the camps near home once they can spare the soldiers; tests.

### 12. Heroes, an optional setting (the owner's request), size L

- **What:** a match setting, off by default, that gives every player one hero: a single strong unit of a class picked before the match (the owner named mage, warrior, archer and tank; they get the game's own names), which gains levels from fights and camps, learns a new skill at fixed levels, and when it falls returns at the Great Hall after a long wait, "like pretty big punishment". The default 4v4 stays as it is, and the group plays both and keeps what it keeps playing.
- **Kept predictable:** levels and skills are visible to everyone (panel, scoreboard, a mark on the minimap); skills are few and steady, such as auras and attacks with plain numbers, not bursts that decide a fight in a second; the wait to return is known and shown to both teams.
- **Files:** a hero entity with experience and levels (`Entity` fields, hash, snapshot), a class choice in `GameConfig` and the room (`protocol.ts`, `lobby.ts`, `menu.ts`), skills in `combat.ts` and `units.ts`, the return timer at the hall in `buildings.ts`, models, the HUD, bots that use and protect their hero, balance in the arena and ladders. Large: build it in slices behind the setting.

## Later

| Item | What | Size | Notes on files and risks |
|---|---|---|---|
| Fair lobbies (R4) | House rating with a balance shuffle, visible handicap, map vote, hidden factions in free-for-alls. | S to M | `room.ts`, `protocol.ts`, `lobby.ts`. A rating needs storage; the server has none. |
| Ledger and replays (R8) | End-of-match timelines; replays from the command log; a spectator overlay; eliminated players watching with their team's vision. | M | The server already has every tick's commands: record them with the config and add a replay `Driver`. Timelines extend `Player.score`. |
| Line-drag formations, spacing, attack-ground (R9) | Draw a line to spread units; tight and loose spacing; catapults target ground. | M | `input.ts`, `formationMove()`, new commands, `combat.ts`. Retune splash afterwards. |
| Age Oaths (R12) | A visible choice between two monuments at each age-up. | M | Replaces research-only age-ups: `defs.ts`, `buildings.ts`, `commandCard()`, bots. |
| Hearthlight (R13) | Military buildings far from a Great Hall or held waystone build slowly. | S to M | Build rate in `orderBuild()`; a radius overlay in the renderer. |
| Shelter and alarm (R14) | Villagers shelter in Great Halls and Watchtowers and add to their fire; an alarm sends them in and back. | M | Needs entities inside buildings: new state, commands, HUD. |
| Drills and a tutorial (R15) | Short scored challenges that teach the fundamentals. | M | Scenario setup beside `createGame()`, scoring, menu. |
| Co-op nights (R16) | Rule modifiers, bot personalities, allied bots that respond to signals. | M | `ai.ts` personalities build on the existing `style`; depends on map signals. |
| The hunt (R18) | Herds and game as explicit early food with a drive order. | M | Neutral creatures that move exist now (the great beast, `src/sim/wilds.ts`); herds need many of them and a drive order. `mapgen.ts`, `units.ts`. |
| Faction identity (R19) | One unique unit, one ability and one team bonus per faction. | M to L | Needs per-faction availability in `defs.ts`, `commandCard()` and the bots. |
| Thickets and ridgelines (R20) | Terrain that hides units or adds range. | M | Hiding is a display rule only (see the trust model in the architecture document). |
| Homeward Horn and named veterans (R21) | A costly retreat order; names for top-rank veterans. | S to M | A command and an order; names in the HUD. |
| Trade between markets | Carts that earn gold by travelling between allied Markets, as a late income that can be raided. | M | The Market and its prices exist (see "Done"). The research warns that late gold must stay contested, so the route has to be worth attacking. Needs a unit, an order and bots that guard the road. |
| The Sundered Sky (R22) | A map of islands in the void joined by causeways, with its own events. The owner asked for a map set in space. | M | The `T_VOID` terrain kind and its colours already exist. Events need new simulation state. |
| Campaign | Scripted scenarios with objectives. | L | Nothing exists: needs triggers, objectives and saved progress. The research rates co-op and one party mode above a long campaign for a group of friends. |
| Water | Ships, fishing, water maps. | L | Water is impassable terrain today. Not in the research priorities. |

## Known limitations

Behaviour a player or host will notice.

- **Rooms live in memory.** One server process, no storage. A restart or deploy ends every match and room. Running two instances would split rooms between them.
- **A dropped player's seat is played by a bot** (the regent) until they return, and nobody can be removed during a match, so a player who never comes back holds their seat to the end. The regent plays at one level (`regentLevel`), whatever the player's skill.
- **Commands are delayed by the network.** A command takes effect one round trip plus up to a tick later; there is no prediction. Fine on a good connection, untested on a bad one.
- **Fog of war is not secret.** Every client holds the full state, so a modified client, or a second tab watching as a spectator, sees everything.
- **Bots leave the great beast alone.** Against bots only the person's team ever goes for it, and nothing contests the fight. Its numbers have been tried in controlled fights only: late in a match a full army kills it far too cheaply, and its reward does not shrink with the size of the team (item 10).
- **Bots do not build walls or gates.** They break through a player's walls when those are in their way, but a human who walls in has a defence no bot has.
- **A wall line is capped** at `WALL_MAX` segments per drag, and every segment is an entity: a map with a thousand segments about doubles the size of a snapshot and adds about half to the cost of a tick (figures in the architecture document).
- **Stone walls are close to proof against soldiers.** Until rams and catapults arrive in the Citadel Age a finished stone wall holds almost anything out. Whether that is right for the open map is a playtest question.
- **Bots do not play for score.** They play for Concord (see [GAME_DESIGN.md](GAME_DESIGN.md#bots)), but they do not change their play as a time limit nears. A Concord match between even bot teams runs about as long as a conquest one, because soldiers break nearly every countdown within a minute or two. Both endings are off by default, and a conquest-only team game can still run long.
- **In Keepfall the first keep to fall usually decides the match.** A player with one keep is out when it falls and the razer gains a second, so comebacks are rare (figures in [BALANCE.md](BALANCE.md#keepfall-second-pass)). And nothing but the keep's own panel tells a person that a battering ram is waiting for room under the population cap.
- **Bots see the whole map.** Allied bots agree on one enemy, set out on a shared beat and walk to an ally whose town is attacked, but they do not answer signals or requests from a human ally.
- **Long wars between even sides.** Rams cost no gold, so a war that outlasts the ore can still be finished, and bots resign a game that is clearly lost. An even 4v4 between bots can still run past an hour (figures in [BALANCE.md](BALANCE.md)). Concord or a time limit gives a match a certain end.
- **Bots never change stance or patrol.** Their soldiers are always aggressive, so the defenders they leave at home can be baited.
- **Late-game snapshots are large** (hundreds of kilobytes of JSON). Joining late, reconnecting or a desync repair may hitch on a slow machine.
- **An upgraded unit looks the same.** A unit-line technology renames a unit and changes its numbers (Militia to Swordsman, Archer to Crossbowman), but its figure stays the one of its key, and all four factions share the same figures. A figure per step would be more entries in `makeFigures()` and a choice by the player's technologies in `drawUnit()`.
- **Repairing buildings is free.**
- **No terrain blocks vision,** and nothing can hide in forest.
- **Not yet verified:** a real host behind its proxy (the container was tested locally, including behind a TLS proxy), real latency and packet loss, Firefox and Safari, eight real browsers in one match, frame rate on real graphics hardware.

## Technical debt

Things a contributor will trip over. File references are to symbols because lines move.

- **No automated client tests.** Nothing exercises the renderer, HUD or input; they are checked by hand and by ad-hoc headless runs. Only the units' figures, which are plain data until drawn, have a suite (`tests/figures.test.ts`).
- **No linter or formatter.** Style is kept by convention (see [CONTRIBUTING.md](CONTRIBUTING.md)).
- **The research button shows the wrong time for age-ups** when a faction changes it: `commandCard()` passes `t.time` where the simulation and the queue display use `techTime()`.
- **Age-up keys are hard-coded** as `age2`, `age3`, `age4` in `commandCard()`.
- **The build menu overflows silently** past 14 buildings on a tab (the fifteenth would share slot 14 with Back).
- **Two constants named `MAX_IDS`** with different values, in `src/net/protocol.ts` and `src/sim/commands.ts`. Intended, but easy to confuse.
- **Stale comments:** `Effect.p` in `defs.ts` lists `vilSpeed`, which nothing implements, and omits `ageTime`; the comment on `GameState.winner` in `state.ts` does not mention -2 for a draw.
- **`map.biome`** is generated and stored but nothing reads it.
- **Faction `perks` text is hand-written** and can drift from `effects`.
- **Technology names.** Several forge and unit-line technology names are plain historical terms that other games in the genre also use. A naming pass would make the tree more distinctly Hearthmarch's.
- **Node versions disagree.** `package.json` allows Node 20 and the server bundle targets it, but CI and the tests use Node 22, and only Node 22 is exercised.
- **Two copies of some lists:** `POP_CAPS`, `MAP_SIZES`, `START_RES_NAMES` and `BOT_NAMES` exist in both `src/net/protocol.ts` (multiplayer) and `src/client/menu.ts` (skirmish), and the map sizes and bot names have already drifted apart. The controls table exists in `HOTKEYS` and in the README.

## Decisions waiting for the owner

- **Name.** "Hearthmarch" is a working title.
- **The look of the units** (item 9): which look the game ships with. Pictures of the options went to the owner on 7 December 2026. `main` has the new built-in figures; the open question is whether to look further at model files from free packs, which needs him to open the sites that host them or to upload the archives.
- **The great beast** (item 10), all of it proposals to change at a word: its name, "the Cairnback", and the boon's, "Cairnblood"; its numbers (it wakes twelve minutes in, returns ten minutes after it falls, pays 300 food and 300 gold a player); that a fight with it is announced to every player, not only to those who see it; and that the menus have it on unless the host unticks it.
- **Licence.** `package.json` says MIT but the repository has no licence file.
- **Where to host** for the group, and whether to pay for an instance that does not sleep (see [HOSTING.md](HOSTING.md)).
- The open playtest questions in section 8 of the design research: match length, the Concord threshold, wall cost, when Leading Shots should arrive, which bot level is fun.
