# CLAUDE.md

Start here if you are an AI agent (or a person in a hurry) about to change this repository. `AGENTS.md` points to this file. If the code and this file disagree, the code is right: fix this file in the same change.

## What this is

Hearthmarch (working title) is an original 3D real-time strategy game that runs in the browser, in the spirit of the classic medieval "ages" RTS genre: villagers and a four-resource economy, four ages, armies with counters, team games with friends and bots. One deterministic simulation (`src/sim`) is shared by the browser client and a Node game server; multiplayer is server-clocked lockstep with hash checks and snapshot repair. There are no art or audio files: models are built in code, icons are rendered from the models, and sound is synthesised.

## Commands

| Task | Command |
|---|---|
| Install | `npm ci` |
| Develop | `npm run dev`, then open <http://localhost:5173> (game server on 8787, Vite with hot reload on 5173) |
| Type check | `npm run typecheck` |
| All tests | `npm test` |
| One test file | `npx vitest run tests/regress.test.ts` |
| Tests by name | `npx vitest run tests/regress.test.ts -t "finding 3"` |
| Production build | `npm run build` (client to `dist/client`, server to `dist/server/index.js`) |
| Run the build | `npm start`, then open <http://localhost:8787> |
| Headless bot game | `npx tsx scripts/bench.ts 8 60 gloamwood 11 3,3,3,3,2,2,2,2 teams=4v4` (arguments: header of `scripts/bench.ts`); add `mode=keepfall` for a Keepfall game, `wilds=0` for a match without the great beast or `camps=0` for one without the guarded camps, here and in `scripts/ladder.ts` (both play with the beast and the camps unless told otherwise, as the menus do), and `heroes=1` for a match in which every player leads a hero (both play without heroes unless told to, as the menus do; `heroes=oathblade,wayseer` names the classes; in `ladder.ts`, `herocare=A` lets only side A's bots look after their heroes) |
| Balance and map tools | `npx tsx scripts/arena.ts matrix` (controlled fights; `arena.ts beast militia:30` sends an army at the great beast of a 4v4, and `size=1 falls=1` makes it a duel's beast that has fallen once; `arena.ts camp militia:8` sends one at a guarded camp; a hero fights in all of them: `arena.ts duel bulwark archer level=4` sets one alone against soldiers, `duel militia militia heroA=oathblade levelA=2` puts one behind a side, and `camp oathblade:1,militia:3` or `beast militia:30,wayseer:1 level=4` takes one along), `scripts/ladder.ts` (many bot games, summarised), `scripts/mapview.ts` (draws maps to an image, prints fairness figures). Arguments are in each file's header. |
| Renderer cost | `node scripts/renderstats.cjs medium`, with the dev server running: draw calls and triangles of one frozen bot match from three distances. Run it before and after a change to the renderer (arguments: header of the file; needs Playwright). |
| A long ladder, on GitHub | Write its arguments on a line of `scripts/ladder-request.txt`, push the branch, and read the `report` job of the `Ladder` workflow run (`.github/workflows/ladder.yml`). Use it for anything over ten minutes, such as a ladder of 4v4 games. |

Use Node 22, as CI does. CI (`.github/workflows/ci.yml`) runs `npm ci`, type check, tests and build on every pull request and every push to `main`. The network tests use the WebSocket client built into Node 22.

## Repository map

| Path | What it holds |
|---|---|
| `src/sim/` | The deterministic simulation. No DOM, no Three.js, no Node APIs. `index.ts` is its public surface. |
| `src/sim/defs.ts` | All game data (`UNITS`, `BUILDINGS`, `TECHS`, `FACTIONS`, `HEROES`, gather rates) and `computePlayerStats()`. Every balance number lives here. |
| `src/sim/state.ts` | `GameState`, `Entity`, `Player`, `Order`, `SimEvent`, `Runtime`, helpers that spawn and place entities, and the blocking grids (`blockFor`, `viewTeam`, `ensureRegions`). |
| `src/sim/step.ts`, `commands.ts` | The tick (`step`) and the only way to change the game from outside (`applyCommand`). |
| `src/sim/units.ts`, `buildings.ts`, `combat.ts`, `move.ts`, `path.ts` | Unit orders, production and research, damage and projectiles, movement, A*. |
| `src/sim/ai.ts`, `mapgen.ts`, `game.ts` | Bots, map generation (`MAP_TYPES`, `generateMap`), match setup (`createGame`). |
| `src/sim/victory.ts` | The optional endings: the Concord countdown, the time limit, and the score (`updateVictory`, `playerScore`). |
| `src/sim/market.ts`, `ai_market.ts` | The Market: the match's shared price list (`state.market`), trades and tribute; and what bots do with it. |
| `src/sim/ai_concord.ts` | What bots of the standard game do in a Concord match: break an enemy countdown, guard their team's waystones, claim the ones on their side (`concordDuty()`, called from `think()`). |
| `src/sim/keepfall.ts`, `ai_keepfall.ts` | Keepfall, the mode without an economy (`GameConfig.mode`): keeps that muster soldiers by themselves, ages from kills that everyone follows the first player into, spoils and raised keeps; and the bots of that mode (`thinkKeepfall()`). |
| `src/sim/wilds.ts` | The wilds: what lives on the map and belongs to nobody. Two things so far, each with a match setting of its own and neither in Keepfall. The great beast, the Cairnback (`GameConfig.wilds`): its lair, its clock, whom it fights and who may fight it, its mending, the reward and the boon (`state.beast`, `beastWants()`, `beastPhase()`, `beastBounty()`); its health follows the teams and its falls (`beastHealth()` in `state.ts`). And the guarded camps (`GameConfig.camps`): a den beside every player's base with its guards, the Cairnlings, and a hoard for the one player who clears it (`state.camps`, `placeCamps()`, `campOf()`, `campGuards()`, `campLeader()`, the `CAMP_*` constants). Shared by both: `updateWilds()` once a tick, `wildFight()` (who may fight whom), `wildWants()` (what a creature goes for) and `keepWilds()` (nothing wild leaves its ground). The lair and the camps are laid out in `mapgen.ts`. |
| `src/sim/ai_beast.ts` | What bots of the standard game do about the great beast: one bot leads its team's hunt on an estimate of the fight, the others send their soldiers (`beastDuty()`, called from `think()`; `huntOdds()`; the `PLAY` table of what each level accepts). |
| `src/sim/ai_camps.ts` | What bots of the standard game do about the guarded camps: each bot, for itself, clears the camp beside its own base when the soldiers it has at home can do it at a price its level accepts, after gathering them outside the ring (`campDuty()`, called from `think()`; `campOdds()`; `SPARE`, the room a bot leaves for a fight that goes worse than the arithmetic; the `PLAY` table). |
| `src/sim/heroes.ts` | The optional heroes (`GameConfig.heroes`: off unless a match asks for them, and never in Keepfall): one hero for every player, of the class its seat chose (`PlayerSetup.hero`, `Player.hero`, `heroOf()`). Experience from what its team kills near it (`heroDeath()`, `heroXp()`) and from the great beast (`heroBeast()`), levels (`gain()`), what the skills do (`heroCleave()`, `heroShotSplash()`, `heroShotType()`, the auras in `rt.auras` and `auraDamage()`), mending, the fall and the return at the Great Hall (`updateHeroes()` once a tick, `heroWait()`), and the `HERO_*` constants of all that. The classes, their skills and what a level adds are data in `defs.ts` (`HEROES`, `HERO_XP`, `heroFold()`). Bots lead a hero as one of their soldiers, and look after it (`ai_heroes.ts`). |
| `src/sim/ai_heroes.ts` | What bots of the standard game do for their hero, from Medium up: it waits for the attack wave it has got ahead of, keeps behind its soldiers in a fight if it shoots and goes in with them if it has a blade, walks off from an enemy that outweighs its side, and leaves a fight when it is hurt or losing health fast, to mend and come back (`heroDuty()`, called first in the army control of `think()`; the states `CARE_*` in the memory `HeroCare`; `heroOut()`; `heroRelease()` for a regent that leaves; the `PLAY` table and the constants at the top). |
| `src/sim/hash.ts`, `serialize.ts`, `vision.ts`, `dmath.ts` | State hash, snapshots, fog of war (derived, not hashed), deterministic maths and random numbers. |
| `src/net/` | `driver.ts` (`Driver`, `LocalDriver`), `netdriver.ts` (`NetClient`, `NetDriver`), `protocol.ts` (messages, limits, validators). |
| `server/` | Node game server: `index.ts` (entry, environment), `server.ts` (HTTP, WebSocket, rate limits), `room.ts` (lobby and authoritative match), `static.ts`, `util.ts`. |
| `src/client/` | Browser game: `main.ts` (routing), `session.ts` (`GameSession`: frame loop, selection, command card), `hud.ts`, `input.ts`, `minimap.ts`, `menu.ts`, `lobby.ts`, `icons.ts`, `audio.ts`, `settings.ts`, and `lab.ts` (the figure lab, `/?lab=figures`). |
| `src/client/render/` | The renderer, behind one seam: `view.ts` (`WorldView`, `ViewCamera`: all that the screens know of it) and `index.ts` (`createWorldView()`, the one place that picks the renderer). Behind it, Three.js: `world.ts` (`WorldRenderer`), `fow.ts` (fog texture and the shader patch every world material shares), `pool.ts` (instancing). The art: `models.ts` (`getModels()`, the art seam; buildings and props), `geo.ts` (`GeoBuilder`, the palette), `figure.ts` (`Figure`, `FigurePool`: what a unit is to the renderer), `rig.ts` (skeletons, poses and baked clips; plain arithmetic), `figures.ts` (`makeFigures()`: the built-in units, the four heroes, the great beast and the guards of the camps). |
| `tests/` | Vitest suites, one file per area (`tests/*.test.ts`): simulation basics, regressions (one group per fixed finding), networking, balance invariants, map generation, stances and patrol, the optional endings, the Market, walls and gates, Keepfall, the great beast (`wilds.test.ts`) and the bots that hunt it (`beast_bots.test.ts`), the guarded camps (`camps.test.ts`) and the bots that clear them (`camp_bots.test.ts`), the optional heroes (`heroes.test.ts`) and the bots that look after theirs (`hero_bots.test.ts`), the units' figures, and more as work lands. |
| `scripts/` | `dev.mjs` (dev launcher), `bench.ts` (one headless bot game), balance tools `arena.ts`, `arena-lib.ts`, `ladder.ts` (and `ladder-ci.mjs` with `ladder-request.txt`, which play ladders on GitHub), the map viewer `mapview.ts`, `screenshots.cjs` (retakes the README's pictures in `docs/images/` from bot games) and `renderstats.cjs` (counts what the renderer draws); the last two need Playwright. |
| `docs/` | [ARCHITECTURE](docs/ARCHITECTURE.md) (how it works), [GAME_DESIGN](docs/GAME_DESIGN.md) (what the game is and why), [ROADMAP](docs/ROADMAP.md) (done, in progress, next, known weaknesses), [CONTRIBUTING](docs/CONTRIBUTING.md) (workflow for people), [HOSTING](docs/HOSTING.md), [BALANCE](docs/BALANCE.md) (balance method and findings), [DESIGN_RESEARCH](docs/DESIGN_RESEARCH.md) (sources behind the roadmap). |

## Hard rules

1. **`src/sim` must stay deterministic.** Every client and the server run the same simulation from the same commands and compare hashes; one differing bit desyncs the match. Inside `src/sim` use only `+ - * /` and `Math.sqrt`, `floor`, `round`, `ceil`, `abs`, `min`, `max`, `imul`. No `Math.random`, `sin`, `cos`, `atan2`, `pow`, `exp`, `log`, `hypot`, no `**`, no `Date`, no `performance.now`: `src/sim/dmath.ts` has the replacements (`dsin`, `dcos`, `dist`, `rand(state)`, `randInt`, `noise2`). Give every sort an id tie-break and never let the iteration order of a `Map`, `Set` or object decide an outcome. A test greps for the banned builtins (`tests/sim.test.ts`), but the rule is wider than the test. Full list with reasons: [Determinism rules](docs/ARCHITECTURE.md#determinism-rules).
2. **`GameState` is plain data; `state.rt` is derived.** A snapshot (`serializeState`) must restore to a game that continues bit-identically, because reconnects, late joins and desync repair depend on it. Nothing outside `rt` may hold a class instance, `Map`, `Set` or function. Caches go in `rt` and must be rebuilt by `initRuntime()`. A new `Entity` field needs a default in `blankEntity()` and, if a divergence could hide in it, a line in `hashState()`.
3. **The game changes only through commands.** Players, bots, the server and tests all call `applyCommand(state, playerId, command)`. It validates everything and never throws, because commands can come from a hostile client.
4. **Every `Command` variant must also be in `validateCommand()` in `src/net/protocol.ts`.** The server drops commands it does not recognise, so a command that works in single-player silently does nothing in multiplayer.
5. **Client and server run the same commit.** They execute the same simulation code, and different builds drift apart within ticks. The server turns away a page built from another bundle (error `version`); bump `PROTOCOL_VERSION` when a message or command changes shape.
6. **The server trusts nothing a client sends.** Every frame goes through `parseClientMsg()` and a rate limit. A new message needs both.
7. **Original content only.** Do not use the name, factions, units, maps, art, sounds, icons or interface look of any existing game. In code, documents and commit messages write "the classic medieval ages RTS genre", never a specific title.
8. **No asset files.** Models are code (`src/client/render/models.ts` for buildings and props, `figures.ts` for units), icons are rendered from them (`src/client/icons.ts`), sound is synthesised (`src/client/audio.ts`). Do not add image, font, audio or model files for the game to load. The one exception is not part of the game: the README's screenshots in `docs/images/`, which `scripts/screenshots.cjs` takes from real bot matches (and the line-up of the units from the figure lab). Retake them when the look of the game changes, and never draw or edit one by hand.
9. **Keep it light.** The game is played on ordinary laptops. Draw with the instanced `Pool`s (units with a `FigurePool`), do not allocate per frame in the render path, and keep expensive effects behind the quality setting (`QUALITY` in `src/client/settings.ts`: `detail` for ground detail and the fine parts of figures, `fx` for moving effects and smoke, `shadows` for shadow maps). Low must stay as cheap as it is; compare `renderer.stats()` before and after a change to the renderer (`scripts/renderstats.cjs` does it on one frozen match; the figures on record are under [Performance](docs/ARCHITECTURE.md#performance)). A figure has at most 800 triangles and its lighter mesh at most 600 (`tests/figures.test.ts`).
10. **The default match is a 4v4** (`defaultSetup()` in `src/client/menu.ts`, eight seats in two teams in `server/room.ts`). Judge features and performance at that scale: eight players at the population cap. It is a match without heroes: they are a setting that is off in every default (`defaultConfig()`, `defaultSetup()`, a new room), and a match without them has to stay, map and hash, the match it was.
11. **The renderer and the art stay behind their seams.** The owner wants the models, or the whole renderer, to be replaceable later. Code outside `src/client/render/` uses the renderer only as a `WorldView` from `createWorldView()` (`render/view.ts`, `render/index.ts`): what a screen needs from it goes into that interface first. Everything that is drawn comes from `getModels()`, by key. The two exceptions draw models themselves and belong to the Three.js renderer in all but their folder: `src/client/icons.ts` and `src/client/lab.ts`.

## Recipes

Steps are in the order to make them. Numbers (stats, costs, rates) go in `src/sim/defs.ts` only.

**Add a unit**

1. Add an entry to `UNITS` in `src/sim/defs.ts` (fields: `UnitDef`). `classes` decide which bonuses and technologies apply to it.
2. Put its key in the `trains` list of a building in `BUILDINGS`. The train button, hotkey, cost and tooltip appear by themselves.
3. Give it a figure under the same key in `makeFigures()` in `src/client/render/figures.ts`: a skeleton (`Rig`), a mesh hung on its bones (`Mesh.on()` for plain parts, `Mesh.team()` for parts in the owner's colour, `fine()` and `fineTeam()` for detail that the lighter mesh goes without) and the clips `idle`, `walk`, `attack` and `die`. For a soldier on foot or a rider most of it exists: `soldier()` and `rider()` take the gear, the way the arms rest and the attack clip. The attack clip's `strike` is the moment the blow lands, and `stride` is the ground that one pass of the walk clip covers. Look at it in the figure lab (`/?lab=figures&unit=<key>`, with `&sheet=8` for frozen moments). This is not optional: `tests/figures.test.ts` fails for a unit without a figure, and such a unit would be simulated but neither drawn nor clickable, with a two-letter placeholder for an icon.
4. Teach the bots: `COMPOSITION` (and `LINE_TECHS` for an upgrade line) in `src/sim/ai.ts`, or they never train it.
5. Add it to the counters text in `howToContent()` in `src/client/menu.ts`.
6. Behaviour that is more than numbers goes in `src/sim/units.ts` or `combat.ts`. Check its match-ups with `scripts/arena.ts`.

A creature of the wilds is a unit too, with `wild: true` in its `UnitDef` and `WILD` for an owner. Nobody trains it and bots do not field it, so steps 2, 4 and 5 fall away; it takes its orders from `wildMind()` in `units.ts`, which asks `src/sim/wilds.ts` what it wants (`wildWants()`) and where it belongs (`wildPlace()`); and it still needs a figure (step 3). The great beast (`cairnback`) and the guards of the camps (`cairnling`) are the two there are. A hero is a unit too, with `hero: true`: see "Add a hero class or a skill" below.

**Add a hero class or a skill**

1. A class is an entry in `UNITS` with `hero: true`, `classes: ['hero']` and `pop: 0`, and an entry under the same key in `HEROES` (`defs.ts`) with its `role`, `desc` and three `skills`. The unit's numbers are those of level 1; every level adds `HERO_HP_GROWTH` and `HERO_ATK_GROWTH` of them (`heroFold()`). The setup screen, the lobby, protocol validation, the hero's panel and How to play read `HEROES` and `HERO_KEYS`, and a seat that names no class gets one from `heroForSeat()`.
2. A skill (`HeroSkill`) is one of four things: `stats`, changes to the hero's own numbers; `splash`; an `aura` of the kind `might`, `ward` or `mend` (`heroAuras()`, applied in `auraDamage()` and `updateHeroes()`); or a `rule` that code asks for by name with `heroHas()`. A new rule needs a name in `HeroRule` and the code that reads it (as `heroCleave()` is called from `orderAttack()`). Write `desc`, the text players read: nothing checks it against the fields. A skill holds all the time from its level on. There is nothing to press, and nothing an opponent cannot read off the screen: [GAME_DESIGN.md](docs/GAME_DESIGN.md#heroes) says why.
3. Give the class a figure under the same key in `makeFigures()`: `soldier()` at a hero's size, `cloaked()`, and the one thing the class carries. `tests/figures.test.ts` fails without it.
4. Bots need nothing: a bot leads whatever class its seat has, as one of its soldiers, and looks after it by what it fights with: a class with a `range` is kept behind the bot's soldiers in a fight, one without goes in with them (`src/sim/ai_heroes.ts`).
5. Try it: `scripts/arena.ts duel <class> militia level=4`, `arena.ts camp <class>:1 level=4`, then `scripts/ladder.ts heroes=1`. Rules are tested in `tests/heroes.test.ts`, a group for each.

**Add a building**

1. Add an entry to `BUILDINGS` in `defs.ts` (fields: `BuildingDef`). `menu` 0 puts it on the villagers' economy tab, 1 on the military tab, -1 makes it unbuildable. `dropoff`, `trains`, `techs`, `pop` and the attack fields switch on drop-off, production, research, housing and defensive fire.
2. Give it a model under the same key in `makeBuildings()`: plain pieces in a `new GeoBuilder()`, team-coloured pieces (roofs, banners) in a `new GeoBuilder(1)`, then `done(key, b, t, height)`, which merges both into `BuildingModel.geo`. Pass a `chimney` point as the last argument if smoke should rise from it.
3. Teach the bots: the "Buildings" section of `think()` in `ai.ts`.
4. New behaviour goes in `updateBuilding()` in `src/sim/buildings.ts`. A tab holds at most 14 buildings (slot 14 is Back).
5. A one-tile barrier piece sets `wall: true`: it is laid as a dragged line with the `wall` command, soldiers attack it only when it is in their way, and it does not keep its owner in the game. `gate: true` as well makes it passable for the owner's team (see "Blocking depends on who asks" under Pitfalls).

**Add a technology**

1. Add an entry to `TECHS` in `defs.ts` (fields: `TechDef`). Each `Effect` is a `stat` change for `unit` keys or `cls` classes, a player-level `p` modifier, a `flag`, or a `rename`.
2. Put its key in a building's `techs` list. The button appears by itself.
3. A new `p` modifier needs a field in `PlayerMods`, a case in `computePlayerStats()` and code that reads it. A new `flag` needs code that reads `state.rt.stats[pid].mods.flags` (see `leadingShots` in `fireProjectile()`, `src/sim/combat.ts`).
4. Bots research only what is listed in `ECO_TECHS`, `MIL_TECHS` or `LINE_TECHS` in `ai.ts`.
5. Age-ups are special: their keys are hard-coded in `commandCard()` and their names are in `AGE_NAMES`.

**Add a faction**

1. Add an entry to `FACTIONS` in `defs.ts`. `effects` use the same `Effect` shape; `minAge` delays a bonus.
2. Write `perks`, the text players read. Nothing checks it against `effects`.
3. Nothing else is needed: menus, the lobby, protocol validation and the How to play page read `FACTIONS` and `FACTION_KEYS`. All factions share one roster; faction-only units do not exist yet.

**Add a map type**

1. Add an entry to `MAP_TYPES` in `src/sim/mapgen.ts` and generate it in `generateMap()`, using only `dmath` random numbers seeded from the config. Menus, the lobby, `?map=` and protocol validation read `MAP_TYPES`.
2. A new terrain kind also needs a `T_*` constant in `constants.ts`, a decision in `terrainBlocks()` in `state.ts`, and colours in `TERRAIN_COLORS` (`render/world.ts`) and `TERRAIN_RGB` (`minimap.ts`).
3. Check that starts are fair and everything is reachable (`scripts/mapview.ts`, the map tests), then watch bots play it with `scripts/bench.ts`. A map type has to leave room for the great beast's lair at the middle and, at its automatic size, for a guarded camp beside every base: the `guarded camps` group of `tests/mapgen.test.ts` goes through `MAP_TYPES`.

**Add a command**

1. Add the variant to `Command` and a case to `applyCommand()` in `src/sim/commands.ts`. Check ownership with `ownUnits()` or `ownBuilding()` and reject bad input by returning.
2. Add the same variant to `validateCommand()` in `src/net/protocol.ts`.
3. If it introduces a new kind of unit order: `Order` in `state.ts`, a handler called from `updateUnit()` in `units.ts`, and `ORDER_CODE` and `mixOrder` in `hash.ts`.
4. Send it from `GameSession` (`contextCommand()` for right-click, `commandCard()` for a button) with `this.send()`.
5. Test the behaviour in `tests/regress.test.ts` or `sim.test.ts`, and the wire shape in the `protocol validation` group of `tests/net.test.ts`.
6. Bump `PROTOCOL_VERSION`.

**Add a HUD button or hotkey**

1. Command card: return a `CmdButton` from `GameSession.commandCard()` in `src/client/session.ts`, with a `slot` from 0 to 14 (keys: `SLOT_KEYS` in `src/client/cmd.ts`) and an `icon` that is a unit, building or technology key, or a symbol drawn in `drawSymbols()` in `src/client/icons.ts`.
2. Any other key: the `switch` on `e.code` in `src/client/input.ts`. List it in `HOTKEYS` in `menu.ts` and in the README controls table.
3. Top bar and panels: plain DOM in `src/client/hud.ts`.

**Change bot behaviour**

1. Edit the matching section of `think()` in `src/sim/ai.ts` (sections are marked `// ----`). Differences between levels belong in `LEVELS`. What a bot sells, buys and sends an ally at the Market is in `src/sim/ai_market.ts`. What it does about a Concord countdown is in `src/sim/ai_concord.ts`, what it does about the great beast in `src/sim/ai_beast.ts`, and what it does about the guarded camp beside its base in `src/sim/ai_camps.ts` (each has a `PLAY` table of its own that holds the differences between levels there). A change to how a bot weighs the beast has to keep `huntOdds()` near the truth: `tests/beast_bots.test.ts` holds it against real fights. The same goes for `campOdds()` and `tests/camp_bots.test.ts`, with one rule more: the arithmetic may be too careful, but it must never say that a camp falls when it stands, because a bot acts on it with a handful of soldiers. In a match with heroes a bot's hero is one of its `army` and goes where the army goes; `usable()` in both files lets it into a party whatever it fights with, and both estimates read its level from the stats, so both tests hold them against fights with a hero in the party. What a bot does for its hero is in `src/sim/ai_heroes.ts` (`heroDuty()`, with a `PLAY` table of its own): it runs first in the army control and takes a hero that is hurt, outmatched, ahead of its wave or behind its soldiers in a fight off `army` for that decision. So whatever orders soldiers about further down has to take them from `army` (or `wave`, `reserve`), never from `state.ents`, or it marches a hero back into the fight it has just left; `tests/hero_bots.test.ts` has a case for each rule.
2. Keep memory in `AIState`: plain data in `Player.aiState`, hashed and saved in snapshots.
3. Act only through `cmd()`, which calls `applyCommand()`, and take random numbers only from `randInt(state, n)`.
4. Check with `scripts/bench.ts`, `scripts/ladder.ts` and the `finding 4: bots` tests. A ladder's summary also says when the great beast fell, to whom and at what price, and which camps were cleared, when, and what the guards killed; `beastpay=0` and `camppay=0` play the same matches with rewards that pay nothing. With `heroes=1` it also says where the heroes got to and how often they fell, by side as well; `heroxp=0` plays the same matches with heroes that learn nothing, and `herocare=A` (or `B`, or `0`) with only that side's bots looking after their heroes, which is how to measure a change to `ai_heroes.ts`.

**Add a network message**

1. Add it to `ClientMsg` or `ServerMsg` in `src/net/protocol.ts`. A client message also needs a case in `parseClientMsg()` that validates every field.
2. Handle it in `Room.handle()` in `server/room.ts` (match messages above the lobby gate, lobby messages below it) or in `enter()` in `server/server.ts`, and charge one of the `Bucket`s on `Connection`.
3. Receive it in `NetClient.onFrame()` in `src/net/netdriver.ts`. If the game screen needs it, add an optional member to `Driver`, as `chat` and `requestPause` are.
4. Bump `PROTOCOL_VERSION` and add a case to `tests/net.test.ts`.

## Verifying a change

- Run `npm run typecheck && npm test` before every commit. After a failure, re-run only the failing file or test name.
- **Simulation:** run a bot game with `scripts/bench.ts`. It prints progress, timings and a final state hash. The same command line must print the same hash every time; if it does not, a determinism rule is broken.
- **Client:** look at it. Start `npm run dev` and open a quick-start address (parameters are read in `boot()` in `src/client/main.ts`):
  - `/?quick=1&teams=4v4&level=3&seed=7` starts a skirmish at once. `teams` is `1v1`, `2v2`, `3v3`, `4v4` or `ffa`; `bots=N` sets the number of bots in a free-for-all; `level` is 1 to 4.
  - `/?quick=1&spectate=1&teams=4v4&reveal=1&speed=4` watches bots play. Also: `map=<MAP_TYPES key>`, `seed=N`, `pop=N`, `res=0|1|2`, `concord=N`, `limit=N` (minutes) for a Concord countdown and a time limit, both off unless given, `wilds=0` for a match without the great beast, `camps=0` for one without the guarded camps, `heroes=1` for a match in which every player leads a hero (`hero=<HEROES key>` is the class of yours), and `mode=keepfall` for the mode without an economy.
  - `/?room=CODE` opens the multiplayer lobby on that room.
  - `/?lab=figures` is the figure lab: the units' figures and their clips without a match. `unit=militia` shows one unit, `clip=attack,die` some clips, `sheet=8` every clip as a row of frozen moments, `heroes=1` the four heroes, `lite=1` the lighter meshes that are drawn from far off and on Low (all parameters: header of `src/client/lab.ts`).
  - In the console, `window.__hm` is `{ session, driver }`. `__hm.session.fastForward(6000)` runs a local game five minutes ahead. `__hm.session.renderer.stats()` returns draw calls and triangles, and `__hm.session.renderer.camera` moves the view (`jump(x, y)` in tiles, `dist`). `__hm.driver.state.rt.errors` counts exceptions swallowed inside the simulation and must stay 0. The great beast wakes twelve minutes in: `__hm.session.fastForward(14400)` gets a local game there, and `__hm.driver.state.beast` is its state. `__hm.driver.state.camps` are the guarded camps (the local player's is the one whose `home` is `__hm.session.localPlayer`), and `__hm.session.lookAtCamp()` moves the view there. In a match with heroes `__hm.driver.state.players[n].hero` is a player's `HeroState` (class, level, experience, falls; `id` 0 while it has fallen), and `__hm.session.selectHero()` selects the local player's hero, as the key left of 1 does.
- **Headless browser:** Playwright is not a dependency of this repository; cloud agent environments usually provide it. WebGL needs two flags: `chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] })`. Software rendering gives about 10 frames a second, so use it to check that things appear and that the console is clean, never to judge performance.
- **Multiplayer:** `tests/net.test.ts` plays real matches over real sockets in one process. For a manual check run `npm run build && npm start` and open two tabs on <http://localhost:8787>.

## Pitfalls

- **Coordinates.** Simulation `x, y` are in tiles on the ground plane; the renderer maps simulation `y` to world `z`. A tile index is `ty * map.w + tx`.
- **Figures.** A model faces +Z with +Y up, so a figure's right hand is at -X. The built-in figures share the corners of their faces and are lit by face (`Figure.flat`): the normals in their meshes mean nothing. A tool that only some clips hold is a mesh of its own named by the clip (`ClipDef.tool`), not a part of the figure. The carried load and the tools ride on a bone through `boneMatrix()`, so they follow whatever a clip does to it.
- **Time.** Definitions in `defs.ts` are in seconds; entity timers (`cd`, `wind`) are in ticks. `TICK_RATE` is 20.
- **Costs** are `[food, wood, gold, stone]` (indices `FOOD`, `WOOD`, `GOLD`, `STONE`).
- **Teams** are 0-based in the simulation and 1-based in lobby seats. `state.winner` is a team id, -1 while the match runs and -2 for a draw.
- **Ids, not references.** Entities spawned during a tick first act on the next tick, and dead entities are removed at the end of the tick. Keep ids across ticks and look them up in `state.rt.byId`.
- **Blocking depends on who asks.** A gate is open to its owner's team and shut to everyone else, so there is no single answer to "is this tile blocked?". Code that moves a unit, or decides what it can reach, must ask for that unit's team: `const tv = viewTeam(state, e.owner)`, then `blockFor(state, tv)`, `blockedAt(state, x, y, tv)`, `ensureRegions(state, tv)`, `nearestFreeTile(..., tv)`. Reading `state.rt.block` directly answers for a player with no gates (every gate shut), which is right for placing and spawning things and wrong for walking. Never compare region ids that came from two different grids. Details: [Walls, gates and the grid of a team](docs/ARCHITECTURE.md#walls-gates-and-the-grid-of-a-team).
- **The wilds are nobody.** The great beast and the guards of the camps are units whose owner is `WILD` (-2). That is not a player: `state.players[e.owner]` is undefined for them, as for the neutral `-1`, so code that walks the units and reads their player must ask `e.owner >= 0` first. They are nobody's enemy either: `areEnemies()` is false for them both ways, which is why no soldier, tower or stray shot goes for them by itself. Who may fight a wild creature, and whom it fights, is decided in one place, `wildFight()`, which `canAttack()` asks; on the client, `GameSession.foe()`.
- **A camp belongs to nobody, and its hoard to one player.** `Camp.home` is only the player whose base the map generator laid the camp out beside: anybody may clear it, and the hoard goes to the one player (not the team) whose units did most of the damage since the camp was last at rest (`campLeader()`). `state.camps` is empty in a match without camps and also on a map that has no room for them, whatever `config.camps` says, so ask the array, not the setting. `createGame()` leaves the camps out unless the config asks for them (the menus, the server, `bench.ts` and `ladder.ts` ask), so a test that wants camps sets `camps: true`.
- **Heroes are there only when asked for.** `GameConfig.heroes` is off in `defaultConfig()`, in the menus and in a new room, and Keepfall has no heroes whatever it says: ask `hasHeroes(state.config)` or `state.rt.heroic`, not the setting. `createGame()` gives a match heroes only when its config asks, so a test that wants them sets `heroes: true` (and `hero: '<class>'` on a player, or the seat decides). A match without heroes has to stay bit for bit the match it was: nothing in `heroes.ts` does anything in one (its calls are behind `rt.heroic`, behind a list of auras that is empty, or behind a unit that is a hero), and `placeHeroes()` comes last in `createGame()` so that everything else keeps its id. Replay a bot game without heroes before and after a change there and compare the hashes.
- **A hero's level is not on its entity.** The hero is an ordinary unit. Its class, level, experience and the tick of its return are in `Player.hero` (`HeroState`), whose `id` is 0 while the hero has fallen; `heroOf(state, pid)` is the living one. The numbers of its level are folded into its player's resolved stats for that unit type (`heroFold()` in `refreshStats()`): read them with `statsOf()` and `maxHpOf()` as for any unit, never from `UNITS`, which holds the first level. Whatever changes a level calls `refreshStats()`, as `gain()` does. `rt.auras` is derived and made afresh every tick.
- **A bot's hero may not be in its army, and may not have the stance it was given.** `heroDuty()` takes the hero off `army` while it looks after it, and holds it by stance: defensive, or hold for a hero that shoots from behind its soldiers. It gives the old stance back when the hero returns, and `heroRelease()` does when a regent leaves the seat. `heroOut(p, ai)` is the id of a hero that is out, 0 otherwise. Whatever clears `Player.aiState` while the match goes on has to call `heroRelease()` first, as `setRegent()` does.
- **`UNITS` holds units that nobody trains.** The creatures of the wilds (`wild: true`) and the heroes (`hero: true`) are in it. Code that goes through `UNITS` for a menu, a matrix of fights or a bot's choices leaves both out.
- **Swallowed errors.** `step()` catches exceptions from commands and bots and counts them in `state.rt.errors` (`rt.lastError` has the message). A test that only checks "did not crash" can hide a bug: assert that `rt.errors` is 0.
- **Desyncs.** Hashes are compared every `HASH_EVERY` ticks. A mismatch shows as `out of sync at tick N` in the server log and the client receives a fresh snapshot. The cause is almost always a broken determinism rule or state that a snapshot does not carry.
- **Two `MAX_IDS`.** The wire limit in `src/net/protocol.ts` is deliberately smaller than the simulation's in `src/sim/commands.ts`.
- **`regent` is the one command `validateCommand()` refuses on purpose.** Only the server issues it (`Room.startRegent()`, `endRegent()`), so that a bot can hold a dropped player's seat. While one does, that player has `ai > 0` and `regent: true`: `ai > 0` alone does not mean the seat belongs to a bot.
- **Fog of war is client-side.** `Vision` is not part of the hashed state. Never read it from simulation code.
- **Ports.** Development uses 8787 (server) and 5173 (Vite, which proxies `/ws` and `/api` to 8787). In development open 5173: port 8787 serves the last production build in `dist/client` if there is one, not your working tree.
- **`dist/`** is build output, ignored by git. `npm start` serves whatever was built last.
- **Browser storage keys** all start with `hm.` (`hm.settings`, `hm.skirmish`, `hm.name`, `hm.lastSeed`, `hm.net.seat`, `hm.net.last`).
- **LAN play is plain http**, which is not a secure context: browser features that need https (the clipboard API, for example) must have a fallback, as the invite link in `src/client/lobby.ts` has.

## Working agreement

- Work on a branch and open a pull request to `main`. CI must pass before a merge. Merging is the repository owner's call: do not merge a pull request unless the owner has told you that you may.
- Every fixed bug gets a regression test; `tests/regress.test.ts` groups them by finding.
- When behaviour changes, update the document that describes it in the same pull request: structure in `docs/ARCHITECTURE.md`, mechanics in `docs/GAME_DESIGN.md`, balance findings in `docs/BALANCE.md`, plans and known weaknesses in `docs/ROADMAP.md`. Documents point to symbols; numbers stay in code.
- New mechanics should come from, or be added to, `docs/ROADMAP.md`; the evidence behind them is in `docs/DESIGN_RESEARCH.md`.
- Never commit `dist/` or `node_modules/`.
