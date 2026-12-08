# Architecture

How Hearthmarch works, for someone about to change it. File and symbol names are exact; line numbers are left out because they move. Tuning numbers are not repeated here: each one is named by its symbol so you can read the current value in the code.

Related documents: [CLAUDE.md](../CLAUDE.md) (commands, rules in brief, recipes), [GAME_DESIGN.md](GAME_DESIGN.md) (what the mechanics are for), [ROADMAP.md](ROADMAP.md) (what is missing or weak), [HOSTING.md](HOSTING.md) (running the server for real).

## Layers

```
            browser                                        Node process
 +------------------------------+             +------------------------------+
 | src/client                   |             | server                       |
 |  main.ts     menus, routing  |             |  index.ts   entry, env vars  |
 |  session.ts  GameSession     |             |  server.ts  HTTP, /ws, rate  |
 |  hud, input, minimap, audio  |             |             limits           |
 |  render/     Three.js        |             |  room.ts    lobby, match     |
 +--------------+---------------+             |             clock            |
                | Driver interface            |  static.ts  built client     |
 +--------------+---------------+             +--------------+---------------+
 | src/net                      |  JSON text                 |
 |  driver.ts    LocalDriver    |  frames over               |
 |  netdriver.ts NetClient,     |<----- one WebSocket ------>|
 |               NetDriver      |  at /ws                    |
 |  protocol.ts  messages, validators (imported by both sides)               |
 +--------------+---------------+----------------------------+---------------+
                |                                            |
 +--------------+--------------------------------------------+---------------+
 | src/sim   the deterministic simulation: createGame, step, applyCommand,   |
 |           hashState, serializeState. The same code runs on both sides.    |
 +---------------------------------------------------------------------------+
```

Import rules, which the code follows today and which keep the layers testable:

- `src/sim` imports nothing outside itself: no packages, no DOM, no Node APIs. Its public surface is `src/sim/index.ts`.
- `src/net` imports only `src/sim`. It uses `globalThis.WebSocket`, so it runs in a browser and under Node 22 (the network tests use it that way).
- `server/` imports `src/sim` and `src/net/protocol.ts`, plus `ws` and Node built-ins.
- `src/client` imports `src/sim`, `src/net` and `three`.

Bots are part of `src/sim`. They run inside the tick on every peer, so they cost no bandwidth and behave the same in single-player and multiplayer.

## The path of a command

The client never changes game state. It builds a `Command` (`src/sim/commands.ts`), hands it to a `Driver` (`src/net/driver.ts`), and draws whatever state the driver holds.

### Single-player

1. `Input` (`src/client/input.ts`) turns a click or key into a call on `GameSession` (`src/client/session.ts`): `contextCommand()` for a right-click, `pressSlot()` for a command card button, `confirmPlacement()` for a building site. Each builds a `Command` and calls `GameSession.send()`.
2. `LocalDriver.send()` queues the command with the local player's id.
3. On the next animation frame `GameSession.frame` calls `driver.update(now, afterStep)`. `LocalDriver` runs one `step(state, queuedCommands)` per tick interval that has passed (scaled by `speed`, with a cap on steps per frame) and calls `afterStep` after each.
4. `afterStep` passes `state.events` to the renderer (effects), the session (alerts, sounds) and the minimap (pings).
5. `WorldRenderer.frame()` draws the state. Units are drawn between their previous position (`px`, `py`) and current one (`x`, `y`) using the interpolation factor that `update()` returned, so 20 ticks a second look smooth at any frame rate.

### Multiplayer

```
 client A (NetDriver)             server (Room)                client B (NetDriver)
      |  cmd {c}                       |                              |
      |------------------------------->| parseClientMsg, rate limit,  |
      |                                | pending.push({p: A, c})      |
      |                                |                              |
      |                  every tickMs: step(state, pending)           |
      |  tick {n, c: [[p, c], ...]}    |  tick {n, c: [...]}          |
      |<-------------------------------|----------------------------->|
      | queue it; play the queue out   |                              | same
      | one tick per 50 ms:            |                              |
      | step(state, commands)          |                              |
      |                                |                              |
      |  hash {n, h}   every HASH_EVERY ticks                         |
      |------------------------------->| compare with own hash at n   |
      |  game {snap, ...}   only if the two differ                    |
      |<-------------------------------|                              |
```

The server runs the real simulation on its own clock. A command takes effect on every machine, the sender's included, only when it comes back inside a `tick` message; nothing is applied locally first. The delay a player feels is one round trip plus up to one tick plus the client's small jitter buffer. Selection, camera, the placement preview, order markers and sounds are local and immediate.

## Simulation state

Everything is in one `GameState` object (`src/sim/state.ts`):

| Field | Contents |
|---|---|
| `tick`, `seed`, `nextId` | Tick counter, random number generator state, next entity id. |
| `config` | The `GameConfig` the match was created from (seed, map type and size, player setups, starting resources, population cap, reveal, the optional Concord countdown and time limit, the mode, and whether the match has wilds). Never changes. |
| `map` | `GameMap`: size, `terrain` (a `T_*` per tile), `resT` (resource node kind per tile, `RT_*`), `resA` (amount left per tile), `starts`. Tile index is `ty * w + tx`. |
| `players` | `Player[]`: stockpile `res`, `pop`, `popCap`, `age`, `techs`, `researching`, `defeated`, `score`, `ai` (bot level, 0 for a person), `regent` (a bot holds a dropped player's seat) and `aiState` (a bot's memory). |
| `ents` | `Entity[]`: every unit and building, in creation order. One interface for both; `k` is `K_UNIT` or `K_BUILDING`. |
| `projs` | `Projectile[]` in flight. |
| `market` | The match's one price list: the gold price of a lot of each resource, by resource index (0 for gold, which is not traded). Plain numbers, hashed and carried by snapshots; a snapshot from before the Market existed is given the starting prices. |
| `events` | `SimEvent[]` produced by the last tick, for the client's effects, sounds and alerts. Cleared at the start of each tick; the simulation never reads it. |
| `winner` | Winning team id; -1 while the match runs; -2 for a draw. |
| `wonBy`, `concord` | How the match was won (`WON_BY_CONQUEST`, `WON_BY_CONCORD`, `WON_BY_TIME`), and the running Concord countdown: the team that holds most waystones (-1 for none) and the tick it began. |
| `kfAges` | Keepfall only: the tick at which the first player of the match reached each age after the first (0: nobody yet). Everyone else follows a fixed time later (see "Game modes: Keepfall"). All zero in a standard match. |
| `beast` | The great beast of a match with wilds: where its lair is, its entity, its clock, what each team has done to it and who holds its boon (see "The wilds: the great beast"). `on` is false in a match without one. |
| `rt` | `Runtime`: everything derived. See below. |

Useful `Entity` fields. Units: `order` (the current `Order`, or null) and `queue` (orders added with Shift); `path` (flat list of waypoints), `pi` (index into it), `pw` and `pwT` (waiting for path budget, and since when); `wind` and `cd` (wind-up and reload, in ticks); `carry` and `carryT` (amount and resource carried); `px`, `py`, `vx`, `vy` (position before this tick and real movement over the last one); `kills`, `rank`; `stance` (how far a soldier goes after enemies on its own) and `gx`, `gy` (the guard point a defensive unit walks back to, `gx` below 0 when it has none). Buildings: `tx`, `ty`, `size` (footprint), `built`, `bp` (build progress), `solid` (blocks movement), `q` (production and research queue), `rx`, `ry`, `rTile`, `rId` (rally point), `wk` (a farm's worker), `cap`, `capBy` (waystone capture). Read the comments on `Entity` before adding a field.

`rt` (`Runtime`) holds what can be rebuilt from the rest: `byId` (id to entity), `block` (blocking bits per tile: `B_TERRAIN`, `B_RES`, `B_BUILDING`), `bgrid` (building id per tile, including walkable ones), `regions` (connected walkable regions), `tblock` and `tregions` (the same two as a team with gates of its own sees them, see "Walls, gates and the grid of a team"), `tgates` and `walls` (counts of solid gates per team and of solid wall segments), `pf` (the pathfinder), `cells` (spatial hash of entities, `CELL` tiles square, rebuilt every tick), `stats` (resolved stats per player), `teams`, and per-tick scratch (`pathBudget`, `shared`, `defeats`). `rt.errors` and `rt.lastError` are diagnostics. `initRuntime()` builds all of it; `serializeState()` leaves it out.

A match is created by `createGame(config)` in `src/sim/game.ts`: `normalizeConfig()` (turns any input into a playable config and never throws), `generateMap()`, players, `initRuntime()`, neutral waystones, for each player a finished Great Hall, `START_VILLAGERS` villagers and one Outrider, and last, in a match with wilds, the lair and the sleeping beast, and in a match with guarded camps the dens, their rings and their guards.

## The tick

`step(state, commands)` in `src/sim/step.ts` is the only function that advances the game. `TICK_RATE` (`src/sim/constants.ts`) is 20 ticks a second. In order:

1. Clear `events`, increment `tick`, reset the per-tick scratch in `rt`.
2. `buildSpatial()`: rebuild the spatial hash, in entity order. Then `updateMarket()` (`src/sim/market.ts`) lets the market prices drift a point towards their starting values, on its interval; `updateKeepfall()` does the bookkeeping of that mode; and `updateWilds()` (`src/sim/wilds.ts`) runs the great beast's clock, its mending and the boon, and the same for the guarded camps. Each of the last two returns at once in a match that has no use for it.
3. Apply each command with `applyCommand()`, inside a try/catch that counts failures in `rt.errors`.
4. `updateAI()` (`src/sim/ai.ts`), unless the match is decided.
5. For every unit, record how far it really moved last tick (`vx`, `vy`) and its position before this tick (`px`, `py`).
6. `updateBuilding()` for every building (`src/sim/buildings.ts`): production, research, defensive fire, waystone capture.
7. `updateUnit()` (`src/sim/units.ts`) for units waiting for a path, longest wait first, while path budget remains.
8. `updateUnit()` for all other units, in entity order.
9. `separate()`: soft collision between units. Then `keepWilds()` (`src/sim/wilds.ts`) puts the beast and every camp guard back inside its ring, should the tick have carried one out of it: the rule that they never leave is kept here, in one place, after everything that moves a unit.
10. `updateProjectiles()` (`src/sim/combat.ts`).
11. `decideWinner()`, if any player was defeated this tick. Deciding once, after everything has acted, is what makes two sides losing their last building in the same tick a draw.
12. `updateVictory()` (`src/sim/victory.ts`), unless the match is decided: the Concord countdown and the time limit, in matches that have them.
13. Remove dead entities from `ents` and `rt.byId`.

Entities spawned during a tick are not updated until the next one (the loops stop at the entity count taken before step 5).

### Commands

`applyCommand(state, playerId, command)` in `src/sim/commands.ts` is the only way anything outside the simulation changes the game. Players, bots, tests and the server all use it.

| `t` | Meaning |
|---|---|
| `move` | Move units to a point. `am` makes it an attack-move. A group gets formation slots (`formationMove()`). |
| `attack` | Attack a target entity. |
| `gather` | Gather from a resource tile; a group spreads over nearby tiles of the same kind. |
| `farm` | Work a farm. |
| `build` | Pay for and place a foundation, and send the units to build it. |
| `wall` | Lay a line of palisade or stone wall between two tiles: one foundation on every tile of `wallLine()` that can take one, `WALL_MAX` at most, paid for one by one while the player can afford them. The builders share the line out. A gate is not laid as a line: it is placed with `build`, where it may also replace a finished segment of the player's own. |
| `assist` | Help build an existing foundation, or repair a building. |
| `stop` | Drop all orders. |
| `patrol` | Attack-move to and fro between where each unit stands and a point, until another order replaces it. Formation slots as for `move`; villagers are left out. |
| `stance` | Set the stance of military units: `s` is 0 aggressive, 1 defensive or 2 hold position (`STANCE_*` in `state.ts`). |
| `train` | Queue a unit at whichever of the listed buildings has the shortest queue. |
| `research` | Queue a technology at a building. |
| `cancel` | Remove one item from a building's queue, with a refund. |
| `rally` | Set the rally point of buildings: a point, a resource tile or an own entity. |
| `trade` | Sell lots of food, wood or stone for gold at one of the player's finished Markets, or buy them (`buy`); `n` is the number of lots, up to `MARKET_MAX_LOTS`. Each lot moves the shared price a step, and the lots stop at what the player can pay. |
| `tribute` | Send a round amount of one resource to a living ally. Needs a finished Market; `TRIBUTE_FEE_PCT` of it is lost on the way. Emits a `tribute` event. |
| `muster` | Keepfall only: the listed keeps of the player muster this kind of soldier from now on (`setMuster()`). A soldier of a later age is refused, and work done on another kind is lost. |
| `raise` | Keepfall only: found a keep on a tile, paid in stone (`raiseKeep()`). Nobody builds it: it rises by itself. |
| `delete` | Destroy own units or buildings. An untouched foundation is refunded in full, a started one in proportion to what is unbuilt. |
| `resign` | Give up: the player is defeated. |
| `regent` | Server only. `level` 1 to 4: a regent, a bot of that level, takes over the seat of a person (`Player.ai` becomes the level, `Player.regent` true, bot memory starts empty). `level` 0: the regent hands the seat back. Emits a `regent` event either way. A real bot's seat and a defeated player are never touched; a takeover after the result is refused, a hand-back is not. `validateCommand()` refuses it from a client, the one command it refuses on purpose. |

Unit commands take `q: true` to queue after the current order instead of replacing it. The function rejects, by returning, anything that is not well formed, not owned by the player, sent by a defeated player or sent after the match is decided. It must never throw on any input; `tests/regress.test.ts` ("finding 1") feeds it junk.

## Determinism rules

Multiplayer works only if every peer computes exactly the same state from the same commands. The rules below apply to every file in `src/sim` and to anything those files call.

1. **Arithmetic.** Use only `+ - * /` and `Math.sqrt`, `Math.floor`, `Math.round`, `Math.ceil`, `Math.abs`, `Math.min`, `Math.max`, `Math.imul`. These are exactly specified, so every JavaScript engine and processor gives the same bits. `Math.sin`, `cos`, `tan`, `atan2`, `pow`, `exp`, `log`, `hypot` and the `**` operator are not: engines may round them differently. `src/sim/dmath.ts` has deterministic replacements (`dsin`, `dcos`, `dist`, `dist2`, `distToRect`, `clamp`, `hash2`, `noise2`, `fbm2`).
2. **Random numbers.** Never `Math.random`. Use `rand(state)`, `randInt(state, n)` or `randRange(state, a, b)` from `dmath.ts`. The generator's state is `state.seed`, so it is hashed and travels in snapshots. Only code that runs identically on every peer may draw from it: never call it from the client, from `Vision`, or from anything driven by frame rate.
3. **Time.** No `Date`, no `performance.now`. The only clock is `state.tick`.
4. **Order of iteration.** Walk `state.ents` and `state.players` by index. Do not let the iteration order of an object, `Map` or `Set` decide an outcome: it depends on insertion history, which a snapshot does not preserve. Where a set of keys is folded into a result, make the fold independent of order (as `computePlayerStats()` does by walking `TECHS` in definition order, and `hashState()` does by summing key hashes).
5. **Sorting.** Every comparator must be a total order: finish with an id tie-break, as the path queue does in `step()` (`a.pwT - b.pwT || a.id - b.id`).
6. **State that matters lives in `GameState`.** Anything that influences a future tick must be in the plain part of the state (so a restored snapshot continues identically) or be rebuilt exactly by `initRuntime()`. Bot memory is `Player.aiState`; a unit's path and its place in the path queue are `Entity` fields. Nothing may be kept in module-level variables, closures or on `rt` if a peer that joined from a snapshot would lack it.
7. **`rt` is derived or scratch.** Per-tick scratch on `rt` is reset at the start of `step()`. `rt.errors` and `rt.lastError` must never be read by game logic.
8. **Numbers must survive JSON.** Snapshots are JSON, which cannot carry `NaN`, `Infinity` or `-0`. Do not let the first two into state. `hashState()` treats `-0` as `+0` and all `NaN`s alike for the same reason.
9. **Commands are total.** `applyCommand()` behaves the same on every peer for every input, valid or not. Exceptions inside a command or a bot are caught by `step()` and `updateAI()`; that is deterministic only because the code that threw is.
10. **The simulation reads nothing from outside.** No vision data, no settings, no locale, no wall clock, no network state. Client code may read `GameState` but never write it. The one caller of `step()` on the client besides the drivers is `GameSession.fastForward()`, a testing aid for local games.
11. **Same code everywhere.** Client and server must be built from the same commit. See "Trust model and limits" for how the server enforces it.

What checks this:

- `tests/sim.test.ts`, "simulation code avoids non-deterministic builtins", greps every `src/sim/*.ts` file for the banned `Math` functions and clocks. It cannot see `**`, iteration order or missing tie-breaks, so passing it is necessary, not sufficient.
- "two runs of the same game produce identical hashes" and "a snapshot restores to a state that stays in step with the original" in the same file, and the "finding 14" group in `tests/regress.test.ts`.
- `tests/net.test.ts` plays whole matches with real clients and asserts that nobody needed a repair.
- At run time, the hash comparison described under "Multiplayer".

## Snapshots and the state hash

`serializeState()` (`src/sim/serialize.ts`) writes the state as JSON without `rt`; the three typed arrays in `map` are base64 strings (`resA` low byte first, on any machine). `deserializeState()` parses it and calls `initRuntime()`. The server sends this string at match start, to late joiners, on reconnect and to repair a desync, so a restored game must continue bit for bit like the original.

`hashState()` (`src/sim/hash.ts`) is a cheap 32-bit hash that every peer computes every `HASH_EVERY` ticks. It covers the tick, seed, next id, winner, how the match was won, the Concord countdown, each player's resources, population, age, technologies, research in progress, score, bot level, regent flag and bot memory, every entity field that affects behaviour (orders and queues included), projectiles, and the resource amounts left on the map. It leaves out what never changes after `createGame()` (config, terrain, player setup), `rt`, the event list, and path waypoints. The header of `hash.ts` explains each exclusion. When you add state, ask whether two peers could differ only in that field; if so, add it to the hash, and extend the test "the state hash sees every part of the state a divergence could hide in".

## Game data and stats

`src/sim/defs.ts` holds every definition (`UNITS`, `BUILDINGS`, `TECHS`, `FACTIONS`) and the gather rates. Costs are `[food, wood, gold, stone]`, times are seconds, distances are tiles.

`computePlayerStats(faction, age, techs)` folds a faction's effects and the researched technologies into a `PlayerStats`: concrete `Stats` for every unit and building type, plus `PlayerMods` (gather and farm rates, carry bonus, build speed, technology cost, age-up time, feature flags). It is a pure function. The result is cached in `rt.stats[playerId]`, rebuilt by `initRuntime()`, and refreshed by `refreshStats()` when a technology completes (`completeTech()` in `buildings.ts`). Game code reads stats through `statsOf(state, entity)` and `maxHpOf()`, never from the raw definitions, or faction and technology bonuses would be skipped.

## Movement and pathfinding

Files: `src/sim/path.ts` (A*), `src/sim/move.ts` (requesting and following paths), `separate()` in `step.ts`, `formationMove()` in `commands.ts`, and the stuck handling in `units.ts`.

- **Grid.** Paths are searched on the tile grid: `rt.block`, or the grid of the unit's own team once that team has a gate (below). `Pathfinder.find()` is A* over eight directions with integer costs and no cutting of blocked corners. It accepts a goal rectangle, so a unit can path to "any free tile touching this building". At its node limit it returns the path to the closest node it reached.
- **Smoothing.** `smoothPath()` removes waypoints that a unit can skip in a straight line (`lineClear()` checks a line with thickness).
- **Unreachable goals.** `ensureRegions()` labels connected walkable regions (recomputed lazily when blocking changes). If a goal is blocked or in another region, `pathToPoint()` aims for the nearest reachable free tile (`nearestFreeTile()`), so orders onto trees or across water still end somewhere sensible.
- **Budget.** All units share `PATH_BUDGET` search nodes per tick. A unit that finds the budget spent sets `pw` and waits; waiting units are served first on later ticks, oldest first. This bounds the worst tick when hundreds of units are ordered at once.
- **Shared paths.** A long search made this tick is remembered in `rt.shared`. A unit starting near it and heading to nearly the same place joins that path with two short searches instead of a full one (`followToPoint()`, `followToRect()`), for a small fixed charge against the budget.
- **Walking.** `stepAlongPath()` moves a unit along its waypoints at its speed. Units count ticks without real progress (`trackStuck()`), re-path a limited number of times, then give the order up: every order ends.
- **Separation.** `separate()` pushes overlapping units apart, capped per tick. Units in a wind-up hold their ground. Two walkers meeting head-on each step to their own right. Working villagers (gathering, farming, building) pass through each other and through idle units of their own player, so resource lines and parked armies never jam the economy.
- **Buildings.** `setBuildingTiles()` marks a footprint in `bgrid` at once (nothing else can be placed there) but in `block` only when the building becomes solid: `solidify()` runs when construction passes `SOLID_AT` and moves any unit standing inside to the edge. Farms are `walkable` and never block.

### Walls, gates and the grid of a team

Palisades, stone walls and gates are ordinary one-tile buildings with `wall: true` in their definition (`gate: true` as well for a gate). Everything above applies to them. What is new is that a gate blocks some players and not others, so "is this tile blocked?" depends on who asks.

- **Two kinds of grid.** `rt.block` is the map as someone with no gates sees it: every gate is shut. A team that owns at least one solid gate also has a grid of its own, `rt.tblock[team]`, kept equal to `rt.block` except that the team's gates are open. `setBuildingTiles()` and `removeResource()` keep all grids in step. A team's grid is dropped again with its last gate, so whether a team has one depends only on the plain state: a peer that joins from a snapshot (`rebuildBlock()` makes the grids again in entity order) and a peer that has played from the start hold the same grids and share paths alike.
- **Asking.** `viewTeam(state, owner)` returns the team to ask about, or -1 for the common grid; `blockFor(state, team)`, `blockedAt(state, x, y, team)`, `ensureRegions(state, team)` and `nearestFreeTile(..., team)` take it. Everything that moves a unit asks for the unit's own team: the path searches in `move.ts` (a shared path records the grid it was found on, `SharedPath.tv`, and is followed only by units of that grid), `stepAlongPath()`, `separate()`, `formationMove()`, the step out of a blocked tile in `idle()` and `findResourceNear()`. Region ids of two grids must never be compared with each other.
- **What still uses the common grid.** Placement (`canPlace()`), where trained units appear (`spawnAtBuilding()`), and the bots' search for building sites. All gates shut is the safe reading there: nothing is placed or spawned on a gate.
- **Cost.** A match without gates pays one null check per lookup. With gates, each team that has one keeps one more grid of a byte per tile and its own regions, filled on demand.
- **Gates.** `solidify()` leaves units of the gate's own team where they stand and puts everyone else outside. A destroyed gate opens the tile for everybody.
- **Laying a line.** `wallLine()` in `commands.ts` turns two tiles into the tiles of the line. Each tile shares an edge with the one before it, so a diagonal is a staircase: units cannot walk between two blocked tiles that touch only at a corner, but `separate()` could push them through. The client previews a line with the same function. After finishing a segment a builder goes on to the nearest unfinished one of its player (`nextWallSite()`), which is how a line longer than an order queue gets built.

## Combat

Files: `src/sim/combat.ts`, the attack order in `src/sim/units.ts`, defensive fire in `src/sim/buildings.ts`.

- **Targets.** `canAttack()` allows enemies only, never invulnerable buildings; units with `onlyBuildings` may hit only buildings and siege units. A pair with a creature of the wilds on either side is not a pair of enemies and has its own rule, `wildFight()` (see "The wilds: the great beast"). `findTarget()` searches the spatial hash and prefers units to buildings. Idle military units look for targets within their line of sight on a short interval, and retaliate when hit. Villagers do neither. Units on an attack-move or a patrol scan the same way and pick their order up again after the fight (`engageOnTheWay()`).
- **Walls.** While any wall segment stands (`rt.walls > 0`), `acquire()` hands over to `acquireWalled()`: a unit picks only what it can get at (`canReach()` in `combat.ts`: within reach where it stands, in the part of the map it can walk to on its team's grid, or, for a shooter, within range after a straight walk), and it picks a wall, palisade or gate only when one is in its way: an enemy it would go for is out of reach behind it, or the unit is on an attack-move or a patrol to a place it cannot walk to (`canWalkTo()`). A unit that took on a wall by itself looks again every `WALL_RECHECK` ticks and turns to what it can now reach. `formationMove()` keeps the true goal for an attack-move that walls shut the group out of, where it would otherwise form up outside. A unit holding position never goes for a wall. With no walls on the map none of this runs, so such a match picks targets exactly as before.
- **Stances.** What a unit picks by itself, and how far it follows, depends on `Entity.stance` (`acquire()` and `endAttack()` in `src/sim/units.ts`, the retaliation at the end of `applyDamage()`). Aggressive is the behaviour described above, with a long leash from where the chase began. Defensive takes only enemies it can fight within `DEFENSIVE_LEASH` of its guard point (`gx`, `gy`: where it came to rest, or where it left its route), drops a target that draws it further and walks back to the point before anything else. Hold position takes only what it can hit from where it stands and never paths towards a target. Orders given by the player ignore the stance.
- **Attack cycle.** In range, a unit stands still for its wind-up (`wind`), then the hit lands or the projectile leaves, then it reloads (`cd`). Moving cancels a wind-up, which is what makes hit-and-run cost something.
- **Damage.** `applyDamage()`: attack, plus the veterancy bonus, plus each class bonus the target qualifies for, minus the target's melee or pierce armour (siege attacks ignore armour), never less than 1. There is no randomness in combat.
- **Projectiles.** `fireProjectile()` aims at where the target is, or ahead of it when the shooter's player has the `leadingShots` flag (using the target's measured movement `vx`, `vy`). `updateProjectiles()` resolves a shot when it lands: a single-target shot hits only if the target is still near the aim point (buildings are always hit), and a miss can strike another enemy unit standing there. Splash shots damage every enemy in their radius.
- **Veterancy.** `creditKill()` raises `rank` at the kill counts in `VET_KILLS`; rank adds attack and maximum hit points (`maxHpOf()`).
- **Death and defeat.** `killEntity()` marks the entity dead and calls `checkDefeat()`: a player with no buildings left is out (`defeatPlayer()` removes everything they own and turns their waystones neutral). `countBuildings()` leaves out waystones and wall segments, so walls and gates alone do not keep a player in.

## Economy

Files: `src/sim/units.ts` (gather, farm, build orders), `src/sim/buildings.ts` (production, research), `src/sim/commands.ts` (paying and refunding).

- **Resources on the map are tiles.** `map.resT[tile]` is the kind, `map.resA[tile]` the amount left. A resource tile blocks movement (`B_RES`). `removeResource()` clears an exhausted tile and emits a `res` event so the renderer rebuilds that part of the map.
- **Gathering.** A villager walks next to the tile, gathers at `GATHER_RATE` times the player's modifier into `carry` up to the carry limit, walks to the nearest building whose `dropoff` list accepts that resource (`findDropSite()`), and repeats. When the tile runs out it looks for another of the same kind nearby (`findResourceNear()`).
- **Farms** are buildings worked by one villager at a time (`wk`) and never run out.
- **Building.** The `build` command pays on placement. Builders add progress to `bp`; extra builders help with diminishing returns. `completeBuilding()` finishes it and sends the builders on to sensible work (`autoTaskAfterBuild()`). Repair uses the same order on a damaged building.
- **Production and research.** Each building has one queue `q` of `ProdItem`s, up to `MAX_QUEUE`. A unit that would exceed the population limit waits in the queue (`stall`). The limit is the lower of the player's housing and the match's `popCap`. New units go to the rally point; a rally on a resource, farm or foundation puts villagers straight to work (`spawnAtBuilding()`).
- **Market and tribute.** `src/sim/market.ts`. `state.market` holds one gold price per resource for the whole match. `trade()` moves stock and gold lot by lot at `sellGain()` or `buyCost()` of the price at that moment (whole percentages and whole numbers, so every peer rounds alike), moves the price by `MARKET_STEP` inside `MARKET_MIN` to `MARKET_MAX`, and stops at what the player can afford. `updateMarket()` moves every price one point back towards `MARKET_START` every `MARKET_DRIFT_SECS`. `tribute()` takes whole steps of `TRIBUTE_STEP` from the sender, gives the receiver the amount less `TRIBUTE_FEE_PCT`, and emits the `tribute` event behind the receiver's alert. Both are reached only through the `trade` and `tribute` commands, which ask for a finished Market of the player's own. Every number is a `MARKET_*` or `TRIBUTE_*` constant in `defs.ts`.

## Waystones, defeat and victory

Waystones are neutral, invulnerable buildings placed by `generateMap()`. `updateWaystone()` in `buildings.ts`: when units of exactly one team stand within `WAYSTONE_RADIUS`, capture progress `cap` moves toward that team's player (`capBy`); at the top the waystone changes owner, and a rival must first wear the progress down to zero. Nothing changes while two teams are present or nobody is. An owned waystone pays its owner gold on an interval and, being an entity of that player, gives vision.

Conquest is always on: `decideWinner()` sets `state.winner` to the last team with an undefeated player, or -2 if none is left. A player can also `resign`.

Two more endings are optional and live in `src/sim/victory.ts`. `step()` calls `updateVictory()` once a tick, after `decideWinner()`, while the match is undecided. They are switched on by `GameConfig` (`concord` and `timeLimit`, in minutes, 0 for off; `normalizeConfig()` clamps them, and a config or snapshot from before they existed reads as off). With both off the function returns at once, so such a match plays exactly as it did before they existed.

- **Concord.** Every `CONCORD_EVERY` ticks `updateConcord()` counts waystones by team. A defeated player holds none, because `defeatPlayer()` hands their waystones back. The team with strictly more than half of all waystones is the holder. `state.concord` is `{ team, since }`: when the holder changes, the old countdown is dropped and a new one begins at that tick; a holder that has kept it for `config.concord` minutes wins. It is plain data, hashed and carried by snapshots, so a restored game ends on the same tick.
- **Time limit.** At `config.timeLimit` minutes `updateSundown()` compares `teamScores()`: the highest wins, equal best scores are a draw, and a team with no undefeated player cannot win. `playerScore()` is one integer per player, from `Player.score`, population, age, technologies and what `countHoldings()` finds on the map; the weights are the `SCORE_*` constants at the top of the file. The end screen shows the same number.

`state.wonBy` records which way the match ended, and all three raise the same `win` event. When several fall on one tick the order is conquest, Concord, the clock. For the interface there are two more events, `concord` (`start`, `reset`, `five`, `one`) and `sundown` (`five`, `one`), and `concordLeft()` and `timeLeft()` return the ticks remaining. `CONCORD_CHOICES` and `TIME_LIMIT_CHOICES` are the values the menus offer and `parseClientMsg()` accepts for a room.

## Game modes: Keepfall

`GameConfig.mode` names the mode of a match: `standard`, or `keepfall` (`MODES` in `src/sim/keepfall.ts`; `normalizeConfig()` turns anything else into `standard`, and a snapshot from before modes existed loads as `standard`). Everything Keepfall does is behind `isKeepfall(state)`, so a standard match never runs any of it. The room setting is the `cfg` key `mode`, and `?mode=keepfall` starts a quick skirmish in it.

Keepfall has no economy. The rules, all in `keepfall.ts`:

- **The start.** `createGame()` calls `keepfallStart()` instead of laying out a hall and villagers: empty stockpiles, one finished keep on every start, one outrider.
- **The muster.** A building whose definition says `muster` (the keep) produces without being asked or paid. `updateProduction()` in `buildings.ts` takes the time of its queue item from `musterTime()`, which is the soldier's whole price as that player pays it divided by `KEEPFALL_PACE`, and puts the same soldier back in the queue when one is done, so the queue always holds exactly one item: what the keep musters (`musterOf()`). The `muster` command replaces it. The population cap works as everywhere: a keep houses `pop` soldiers, and a finished soldier waits inside until there is room.
- **Waystones.** `updateKeepfall()`, called by `step()` once a tick, sets `rt.kfPace[player]` to 1 plus `KEEPFALL_WAYSTONE_PCT` percent for every waystone the player holds; production advances by that much per tick (`musterPace()`). It is derived state, rebuilt every tick.
- **Ages.** The same function advances a player while their kills (`Player.score.kills`) have reached `KEEPFALL_AGE_KILLS[age]` or the tick has reached `keepfallAgeDue(state, age)`: the clock's minute (`KEEPFALL_AGE_MINUTES[age]`), or `KEEPFALL_FOLLOW` seconds after the first player of the match got there, whichever is sooner. That first tick is kept in `GameState.kfAges`, one entry per age, 0 until somebody has it. It is plain state: a snapshot carries it, `deserializeState()` gives an older snapshot zeros, and `hashState()` mixes it in a Keepfall match only (a standard match never writes it). `advance()` sets the age and grants every technology of that age and the age-ups now behind the player in one recount of their stats, and emits the ordinary `age` event. `keepfallProgress()` gives the interface a player's kills, the kills needed, the tick the age comes anyway and the tick somebody else got there.
- **Keeps that rise and fall.** `raiseKeep()` places an unbuilt keep and `updateKeepfall()` builds it at the speed of one builder; a finished keep with an empty queue takes the muster of the player's first keep. `killEntity()` calls `keepRazed()`: a finished keep razed by an enemy pays `KEEPFALL_SPOILS` stone to the razer and emits a `spoils` event. Defeat needs nothing new: a player with no building left is out, and in this mode the keeps are the only buildings.

The bots of this mode live in `src/sim/ai_keepfall.ts`: `updateAI()` sends a Keepfall match to `thinkKeepfall()` instead of `think()`, on the same beat and inside the same try/catch, and `kiteRanged()` still runs for Brutal. One decision is one census pass over `state.ents` (the bot's keeps, soldiers and rams; allied and enemy keeps; enemy soldiers by class; waystones), then sections in a fixed order: giving up (levels with `concede`: `resign` once the enemy team has had `KF_LOST` times the keeps of the bot's team for `KF_LOST_TICKS`, counted in `AIState.lost`, never beside a person or as a regent); the team's target (the first team bot in seat order picks the enemy, as in `think()`, and the others read its `focus`); the muster (a share of army value per kind from `KF_MIX` by style and age, plus the answers to the enemy's classes from Hard up, rams counted apart; a keep changes kind only when its soldier has just stepped out, or at the cap when its kind is far over its share or a ram is missing); spoils (`raise` through `findBuildSpot()` beside the first keep, away from the enemy keeps); threats at its own keeps and its allies'; room for rams (a keep at the population cap holds a finished ram, so a bot that is not fighting disbands its cheapest soldiers with `delete` until the ram fits); the siege wave; and, when it is not on one, setting out, helping an ally, or the field (the team leader's waystone, soldiers leaving the rally point in groups). Memory is `AIState.kf` (the wave's target keep, the waystone, the regroup tick, the last point the army was sent to, and the tick it was last ready to besiege, which its allies read to set out together) beside the wave fields `think()` also uses. Nothing in it assumes the bot has run since the first tick, so a seat handed to a bot in the middle of a match is played from what is there. The tuning numbers are the `KF_*` constants at the top of the file; the level differences come from `LEVELS` (`team`, `judge`, `counters`, `recall`, `micro`, `think`, and for Easy `armyFirst` and `armyGrow`).

The client asks `isKeepfall()` (`GameSession.keepfall`) and changes only what the mode needs. The skirmish setup and the room offer the mode (`MODES`; the room sends `cfg` with `k: 'mode'`) and hide the starting resources, which `keepfallStart()` ignores (`modeIgnoresStartRes()` in `menu.ts`). `GameSession.keepCard()` is the card of the selected keeps: one button per soldier of the roster on a fixed slot, enabled by `musterChoices()`, lit when the keeps muster it, sending `muster`; and Raise a Keep, which takes a keep in hand like any building and sends `raise` instead of `build` on the click (`confirmPlacement()`). The HUD builds a different top bar once, in `buildTop()`: keeps, kills toward the next age from `keepfallProgress()` (with the time it comes anyway, and a tooltip that says whether somebody is there already), stone, population and the Waystone pace from `musterPace()`; the stone chip lights up and starts the placement while it pays for a keep. `musterHtml()` shows a keep's progress against `musterTime()` and why it waits. H selects the keeps instead of the hall, the `spoils`, `built`, `death` and `age` events get the mode's own alerts (`GameSession.keepfallAge()` announces only the first player to an age, with the time everyone else has it, and the player's own), and the end screen counts soldiers mustered instead of resources gathered. A standard match never reaches any of it.

## The wilds: the great beast

`src/sim/wilds.ts` holds what lives on the map and belongs to nobody: the great beast (the unit `cairnback`, key `BEAST`), described here, and the guards of the camps, described [below](#the-wilds-guarded-camps). What the beast is for is in [GAME_DESIGN.md](GAME_DESIGN.md#the-great-beast). A match has it when `hasWilds(config)` says so: `GameConfig.wilds` is on and the mode is not Keepfall. `normalizeConfig()` takes only `true` for on, so a config or a snapshot from before the wilds existed means what it meant then, and `defaultConfig()` leaves them off. Those who ask for them are the menus, the room (`RoomConfig.wilds`, the `cfg` key `wilds`), the quick start (`?wilds=0` leaves them out) and the scripts `bench.ts`, `ladder.ts` and `mapview.ts` (`wilds=0` likewise). In a match without wilds `state.beast.on` is false, `updateWilds()` returns at once and the map generator lays nothing out, so such a match is, map and hash, the match it was before the wilds existed.

- **The lair.** `generateMap()` returns a `Lair` when the map has room for one: a ring of radius `LAIR_R` round the central waystone that stays at least eight tiles clear of the ground of every base. At the automatic map size every match has one; a map set much smaller by hand may not (a 1v1 at the smallest size, four players on a forest map at theirs), and then the match has no beast. The `Lair` is the ring's centre, the beast's place `LAIR_HOME` from it, and the tiles of `LAIR_STONES` standing stones, all laid out from the line between the teams, so that two teams of the same size see mirror images. Nothing grows inside the ring, no ore lies there, and the ground round it is open. `createGame()` calls `placeBeast()` last, so that every player's first units have the ids they have in a match without wilds. The stones are neutral, invulnerable one-tile buildings (`cairn`) and block movement like any building. `canPlace()` refuses every tile inside the ring, so nobody walls the beast in or raises a tower beside it.
- **Whose it is.** The beast is a unit owned by `WILD` (-2). Like `NEUTRAL` that is no player, so `owner >= 0` still asks "is this somebody's?", and `areEnemies()` is false for it both ways: the searches for a target, towers and splash pass it over without knowing that it exists. `canAttack()` hands any pair with a wild side to `wildFight()`. A player's unit may attack the beast once it is awake (not a ram, which only breaks buildings); the beast may attack any player's unit and never a building. A soldier it hits answers it, as it would answer anybody. A splash shot aimed at the beast hurts it, and one aimed at somebody beside it does not (`updateProjectiles()`).
- **State.** `GameState.beast` (`Beast` in `state.ts`): `on`; the ring's centre `x`, `y` and the beast's place `hx`, `hy`; `id`, the beast's entity, 0 while it is gone; `due`, the tick at which it wakes or comes back, 0 otherwise; `hurt`, the tick of its last wound, 0 while it is whole; `dmg`, the damage each team has done since it was last whole; `boon`, the team whose units mend (-1 for none); `slain`, how often it has fallen; `size`, the number of players in the largest team when the match began. It is plain data: `hashState()` mixes it in a match that has a beast, snapshots carry it, and `deserializeState()` gives an older snapshot `noBeast()` (and one from before `size` existed the beast of a 4v4). `beastPhase()` turns it into what the screens ask about: `BEAST_NONE`, `BEAST_ASLEEP`, `BEAST_AWAKE`, `BEAST_ROUSED`, `BEAST_GONE`.
- **How big it is.** `beastHealth(base, size, slain)` in `state.ts` is the beast's health when whole, and `maxHpOf()` returns it for the beast: the health in `UNITS` is that of the first beast of a match whose largest team has `BEAST_TEAM` players, every player more or fewer in that team adds or takes `BEAST_SEAT` of it, and every fall adds `BEAST_GROWTH` of the first health. `placeBeast()` counts the largest team once, so a team that loses a player does not shrink the beast. The three constants are in `constants.ts`, because `state.ts` cannot import from `wilds.ts`, which imports it. `beastBounty(slain)` in `wilds.ts` is what each player of the team is paid, in food and again in gold, for the beast that has fallen `slain` times before: `BEAST_BOUNTY`, and `BOUNTY_GROWTH` of it more for every fall. The screens and the bots call the same two functions, so what a player is told is what is paid.
- **What it does.** For a unit whose definition says `wild`, `updateUnit()` asks `wildMind()` first, which asks `beastWants()`: nothing at all while it sleeps; while it is wounded, the nearest unit of any player inside the ring (`nearestInLair()`, looked up again every `BEAST_SCAN` ticks; in between it stays with the one it has); otherwise its place. The answer becomes an ordinary `attack` or `move` order, so walking, the windup and the blow are the code every unit runs, and a blow that has begun is finished. `orderAttack()` has two additions for it. Nobody is in range of a wild target from outside the ring (`inLair()`), so whoever is sent at the beast walks in first. And the beast closes on a target that backs away while still in its reach (`wildPress()`), without ever stepping out of the ring. `separate()` has a wild creature give way to nobody, so it cannot be shoved off its place or hemmed in.
- **Damage, death, reward.** `applyDamage()` calls `beastHit()` before the health comes off: the damage goes on the account of the attacker's team, and the first blow against a whole beast raises the event `roused`. `killEntity()` calls `beastSlain()`: `beastLeader()` names the team with the most damage (of two that are level, the team of the last blow), each of its undefeated players is paid `beastBounty(slain)` food and gold, which the score counts as gathered, the boon goes to that team, `slain` goes up by one and `due` is set `BEAST_RETURN` ahead.
- **Once a tick.** `updateWilds()`, called by `step()` after the spatial hash is built. At `due` it wakes the beast, or puts a new one in the lair, with the health `maxHpOf()` now gives it, and ends the boon. It mends a wounded beast by `BEAST_HEAL` of its health a second while `nearestInLair()` finds nobody, and when the beast is whole it clears `hurt` and `dmg`. And once a second it mends every unit of the team that holds the boon by `MEND_SHARE` of its health, if that unit's last cry of "under attack" (`Entity.hitT`) is `MEND_AFTER` seconds old.
- **Events.** `{ t: 'beast', what, team }`, where `what` is `wake`, `roused` (with the team that struck first), `whole` (it has mended, and the shares are gone), `slain` (with the team that has the reward, -1 for none) or `back` (with the team whose boon has ended). Two more are news for one team only, raised by the bot that leads its team's hunt (see [Bots](#bots)): `hunt` when it calls one and `off` when it calls one off. The client shows those two to that team and to someone watching, never to the team's enemies.

On the client the beast is a figure like any unit, of the kind `beast`, with two clips that only it has, `sleep` and `rise` (see [Figures](#figures-how-units-are-drawn)). The stones are a building model whose `turns` flag has the renderer turn and stretch each one by its tile (`drawBuilding()`), so that eight of one model do not stand like a fence. What the screens show is under [HUD, input, icons and sound](#hud-input-icons-and-sound). What the bots do about the beast is `src/sim/ai_beast.ts`, under [Bots](#bots).

### The wilds: guarded camps

The second thing in `src/sim/wilds.ts`: one camp for every player, a den with three guards and a hoard; what they are for is in [GAME_DESIGN.md](GAME_DESIGN.md#guarded-camps). A match has them when `hasCamps(config)` says so: `GameConfig.camps` is on and the mode is not Keepfall. The setting is separate from `wilds`, and it is asked for and left out in the same places: `normalizeConfig()` takes only `true` for on and `defaultConfig()` leaves it off, the menus, the room (`RoomConfig.camps`, the `cfg` key `camps`) and the scripts ask for it, and `?camps=0` or `camps=0` leaves it out. A match without camps has an empty `state.camps`, `updateCamps()` and the bots' `campDuty()` return at once, and the map generator lays nothing out, so such a match is, map and hash, the match it was before the camps existed (two reference games are compared with `main` whenever this code changes: [BALANCE.md](BALANCE.md#the-guarded-camps)).

- **Where they are.** `generateMap()` returns `camps: CampSite[]`, one for every seat or none at all. They are laid out before anybody's resources, which then find their places round them, so a map with camps is not the same map without them. Every seat gets its camp by the same rule: off to one side of the base, the same side for everybody, at the same distance from its hall (`campOk()` holds what a place needs: clear of every hall, nearer to its own base than to any base of another team by a margin, clear of the lair and of other camps). On a forest map the camp is a pocket cut into the trees, with a way kept open to its own hall and forest left standing between it and all other open ground. A crowded map takes, for every seat, the nearest place that will do at one common distance; a map with no room for everybody has no camps, and the client says so when the match begins. `scripts/mapview.ts` draws the camps and prints how far each is from its hall.
- **What a camp is made of.** A `CampSite` is the middle of the den (`x`, `y`: the corner where its four tiles meet), the seat it was laid out for (`home`), the places of its guards (`posts`, the first on the side of its own base) and the tiles of its ring of stones. `placeCamps()`, called by `createGame()` after the beast, puts down the den (`den`, two tiles square) and `CAMP_STONES` stones (`denstone`) as neutral, invulnerable buildings, and then `fillCamp()` the `CAMP_GUARDS` guards: units of the type `GUARD` (`cairnling`), owned by `WILD`, at `CAMP_POST` from the middle. The ring has the radius `CAMP_R` (`constants.ts`), and `canPlace()` refuses every tile inside it.
- **State.** `GameState.camps` is a list of `Camp` (`state.ts`): the middle, `home`, `posts`, the guards' entity ids by post (`ids`, 0 for one that has fallen), `hurt` (the tick of the last wound, 0 while the camp is at rest), `dmg` (what each player has done to the guards since the camp was last at rest), `due` (the tick at which the guards are back, while it is empty), and `cleared` and `by` (how often it has been cleared, and who had the hoard last). Plain data: `hashState()` mixes it in a match that has camps, and snapshots carry it. `campOf(state, id)` is the camp a guard belongs to, `inCamp(camp, x, y)` whether a point is on its ground, `campGuards(camp)` how many guards it has left.
- **What the guards do.** A guard is a wild unit like the beast, so `wildMind()` decides for it and asks `wildWants()`, which asks `guardWants()`: nothing while its camp is at rest; while it is roused, the nearest unit of any player inside the ring (looked up again every `WILD_SCAN` ticks), and otherwise its post. `wildFight()` lets any player's unit that is not a ram attack a guard at any time, and a guard attack any player's unit; `orderAttack()` has whoever is sent at a guard walk into the ring first (`onWildGround()`), and whoever was sent at one guard go on to the nearest one left when it falls.
- **Damage, clearing, the hoard.** `wildHit()` and `wildSlain()` hand a blow against a guard, or its death, to `guardHit()` and `guardSlain()`. A blow goes on the account of the attacker (a player, not a team) and rouses the camp. When the last guard falls, `campLeader()` names the player with the most damage (of two that are level, the one of the last blow if it is one of them, else the lower seat; nobody if that player is defeated), who is paid `CAMP_PRIZE` food and gold, counted as gathered; `due` is set `CAMP_RETURN` ahead.
- **Once a tick.** `updateCamps()`, called from `updateWilds()`: at `due` it fills the camp again; and while nobody stands inside the ring of a roused camp it mends every guard by `CAMP_HEAL` health a second, and once the ones that are left are whole it clears `hurt` and `dmg`.
- **Events.** `{ t: 'camp', what, camp, player }`, where `what` is `cleared` (with the player who has the hoard, -1 for nobody) or `back`. Unlike the beast's, they are news for one player: the client tells whoever is paid, whoever has the camp beside their base, and someone watching.

On the client a guard is a figure of the kind `beast` with its own, smaller build (`makeFigures()`), the den and its stones are building models, and the screens are under [HUD, input, icons and sound](#hud-input-icons-and-sound). What the bots do about their camps is `src/sim/ai_camps.ts`, under [Bots](#bots).

## Bots

`src/sim/ai.ts`. `updateAI()` runs once per tick and lets each bot decide every `think` ticks of its level; `think()` is one long function in marked sections (census, abandoned foundations, rebuilding a lost hall, age-up, villagers, housing, putting idle villagers to work, buildings, research, military production, army control, scouting for waystones).

- A bot reads `GameState` directly and acts only by calling `applyCommand()` through its `cmd()` helper, so it can do nothing a player cannot. It is not limited by fog of war: it sees the whole state.
- Levels differ only through the `LEVELS` table; the `Level` interface documents each field (how often the bot thinks, economy and army sizes, whether it researches upgrades, builds counters, controls its archers, judges a fight before taking it and calls its army home to defend). As the table stands, no level gets free resources or any rule a player does not have.
- Memory is an `AIState` object stored in `Player.aiState`: plain data, hashed and saved in snapshots.
- A bot that throws skips that decision on every peer alike (the error is counted in `rt.errors`).
- **The Market.** `src/sim/ai_market.ts` holds what a thrifty level does with it. `marketDue()` puts the Market on the building list from the Citadel Age once food and wood lie about beyond the bot's plans. `botMarket()`, called once per decision, sells one lot when gold is short and a pile has nowhere to go (never below `SELL_MIN_PRICE`), buys one lot when food or wood has run out and gold is plentiful, and sends an ally in need a share of a large pile at most once per `TRIBUTE_EVERY`. The thresholds are the constants at the top of that file, and its memory (`MarketMemory`) lives in `Player.aiState` with the rest.
- **Concord.** `src/sim/ai_concord.ts` holds what a bot of the standard game does about a Concord countdown. `concordDuty()` is called at the start of the army control section of `think()`; with Concord off it returns at once and touches nothing, not even the bot's memory, so a match without Concord plays exactly as before. Otherwise it makes one pass over `state.ents` for the waystones and reads the units around each from the spatial cells, keeps or picks one job (`JOB_BREAK` an enemy countdown, `JOB_GUARD` a waystone of the team, `JOB_CLAIM` one on the bot's side, `JOB_HOLD` for Brutal), in that order of priority, tops the detachment up and attack-moves only the soldiers that join it or have strayed idle from the waystone. It returns the ids on the job, and `think()` takes them out of `army`, so the wave, the reserve, home defence and `gather()` never order them about; when the job ends they are simply no longer returned and `gather()` brings them home. What each level does is the `PLAY` table in that file, indexed by `Player.ai`; Hard and Brutal size a detachment with `Level.judge`. Its memory is `AIState.cc` (`ConcordMemory`: the job, the waystone, the soldiers on it, when it began, and a pause after a failed claim), created on its first decision in a Concord match; a bot reads its allies' `cc` to spread its team over several waystones. Keepfall bots have their own waystone play in `ai_keepfall.ts` and never reach this code.
- **The great beast.** `src/sim/ai_beast.ts` holds what a bot of the standard game does about the beast. `beastDuty()` is called in the army control section of `think()`, after `concordDuty()` and before the army is weighed for an attack. In a match without wilds, and for a level with no entry in that file's `PLAY` table (Easy), it returns at once and makes no memory, so such a match plays exactly as before; while the beast sleeps it makes none either. Otherwise it returns the ids of the bot's soldiers on the hunt; `think()` takes them out of `army` and `reserve`, and launches no attack wave while it has any.
  - *One bot leads.* The team's first undefeated seat whose level hunts is the leader, and only it decides (`leadHunt()`): it holds the team's hunt in its `AIState.hunt` (`HuntMemory`: the mode, when it began, the muster point, where a rival stands, and a rest during which it calls nothing). The other bots of the team read the leader's memory and send their own soldiers; each keeps the ids of its hunters in its own. A bot whose town is under attack, or whose ally's is, sets `out` and keeps its soldiers.
  - *The arithmetic.* `huntOdds(state, party, beast)` estimates a fight without playing it: every soldier's damage a second against the beast's armour, how long it stands under the beast's blows, the blades first and the shooters behind them, at most `FRONT` blades at the beast at one time. It returns whether the beast falls, the worth of the soldiers lost, the party's worth and the seconds it takes. `tests/beast_bots.test.ts` holds it against real fights in the arena, for the beasts of every team size and for the ones that return. The leader counts as the party the usable soldiers of the team's hunting bots that are not out on a wave, a Concord job or scouting, and the soldiers of people of the team that have been ordered at the beast.
  - *The call.* `PLAY[level]` says what a level accepts: the share of the party it may lose, the share of the reward (`beastBounty()` for every player of the team) the loss may come to, how much stronger than an enemy army at the lair it has to be, and for Hard and Brutal `safe`, the share of the strongest enemy team's whole army that the party must still be worth after the kill, and `contest`, whether it marches on an enemy team that fights the beast.
  - *The modes.* `HUNT_MUSTER`: the hunters walk to the muster point, outside the ring on the team's side of it (`musterPoint()`), and nobody steps into the ring. `HUNT_STRIKE`: once nearly all have gathered, or those at the lair are enough by themselves, every hunter near the lair is ordered at the beast, once. `HUNT_CLEAR`: an enemy army stands at the lair and the party is the stronger, so it attacks that first. The leader ends a hunt when the arithmetic says the beast no longer falls, when a stronger rival arrives or when the gathering takes too long, and then rests (`REST_LOST`, `REST_RIVAL`, `REST_SHORT`); released hunters walk home with a plain move, so that none stays to fight in the ring. The constants are at the top of the file.

- **Guarded camps.** `src/sim/ai_camps.ts` holds what a bot of the standard game does about the camp beside its base. `campDuty()` is called in the army control section of `think()`, before `beastDuty()`; in a match without camps, and for a level with no entry in that file's `PLAY` table (Easy), it returns at once and makes no memory. It returns the ids of the bot's soldiers at the camp, and `think()` takes them out of `army` and `reserve`; the leader of a hunt does not count them either.
  - *Each bot for itself.* The hoard is one player's, so there is no leader: every bot looks at the camp whose `home` it is, every `LOOK` ticks, and keeps a `CampMemory` in `AIState.camp` (the soldiers out, when they were called, whether they have been sent in, the muster point, and a rest), created at its first call.
  - *The arithmetic.* `campOdds(state, party, camp, tough)` estimates the fight without playing it, as `huntOdds()` does for the beast: the party goes for one guard and spreads over the others once it has fallen, at most `FRONT` blades at one guard; every guard that stands takes a soldier of its own, the blades first and the shooters after them, and where there are fewer blades than guards the guards share them. It returns whether the camp falls, the worth of the soldiers lost, the party's worth and the seconds. `tests/camp_bots.test.ts` holds it against real fights in the arena.
  - *The call.* The party is what the bot has in hand within `REACH` of the camp: no attack wave, no hunters, no siege engines. It is called out if the camp falls, the fallen cost no more than `PLAY[level].pay` of the hoard, and the camp would still fall with guards `SPARE` times as tough (`tough`): the fight of a handful of soldiers hangs on who gets to the guards first, which the arithmetic cannot know, and without that margin one small party in seventy walked to its death.
  - *The muster and the strike.* The party walks to `musterPoint()`, `MUSTER_OUT` outside the ring towards the bot's hall. A soldier has arrived when it stands there with no order. Once `GATHERED` of the party's worth has arrived, everyone is ordered at the guard that faces home, once; after `MUSTER_WAIT` the ones who are there go if they are enough by themselves, and otherwise all walk home. In the fight the bot sends on whoever stands idle and works the odds out again at every decision: when the party can no longer win, it walks out of the ring with a plain move (the guards give up whoever leaves) and the bot rests for `REST_LOST`.
  - *What keeps it at home.* `pressed` (its town, or an ally's, is under a real attack: the same test that calls its army home) ends a party's outing at once and, for a bot that has a memory, holds the next call back until `REST_SHORT` after the attack; `open()` is false while enemy soldiers worth `FOE_MIN` stand at the camp, or while another player's damage on the books is more than the bot could still do.

## Vision and fog of war

`Vision` (`src/sim/vision.ts`) computes, for one team, which tiles are visible now and which were ever explored: a circle of the entity's line of sight around every living unit and building of the team, with no blocking by terrain. It lives in `src/sim` because it reads simulation types, but it is not part of the simulation: the hash ignores it and game logic never reads it.

`GameSession.updateVision()` refreshes it every few ticks for the local player's team. It reveals everything when the match setting `reveal` is on, for spectators, for defeated players and once the match is over. The renderer hides enemy units on tiles that are not visible, and keeps drawing enemy buildings the team has seen as "ghosts" until the team sees that they are gone. `FogOfWar` (`src/client/render/fow.ts`) turns the two arrays into a texture with one texel per tile.

Because every client holds the full state, fog is a display rule, not a secret. See "Trust model and limits".

## Multiplayer

Files: `src/net/protocol.ts` (shared), `src/net/netdriver.ts` (client), `server/server.ts` and `server/room.ts` (server). The header of `protocol.ts` has the model in one paragraph.

### Messages

One WebSocket per client at `/ws`, carrying JSON text frames with a string `t`. The exact shapes are the `ClientMsg` and `ServerMsg` types.

| Client to server | Purpose |
|---|---|
| `create`, `join` | First frame on a socket: open a room, or enter one by code. Both carry the protocol version and the page's bundle name; `join` may carry a seat `token` to resume. |
| `leave` | Leave the room. During a match this resigns. |
| `seat`, `sit`, `set`, `ready`, `cfg`, `fill`, `shuffle`, `kick`, `start` | Lobby: open, close or fill seats with bots, move seat or spectate, change team, faction, colour or bot level, ready up, change settings, shuffle teams, remove a member, start. Lobby only. |
| `chat` | A line for everyone, or with `allies` for the sender's team. |
| `cmd` | One simulation `Command` from this client's player. |
| `hash` | The client's state hash after tick `n`. |
| `pause` | Pause or resume for everyone. |
| `view` | `on`: send me the running match (a snapshot, then ticks). `off`: stop sending ticks. |
| `ping` | Latency probe, answered with `pong`. |

| Server to client | Purpose |
|---|---|
| `welcome` | Your member id, your seat token and the room state. |
| `room` | The room state changed (seats, spectators, settings, phase, host). |
| `error` | A code from `ErrorCode` and a message; `fatal` ones are followed by the socket closing. |
| `chat` | A chat line or a notice from the server. |
| `game` | A snapshot to enter or re-enter the match from: at match start, for a late spectator, after a reconnect, and to repair a desync. `you` is the receiver's player index or -1. |
| `tick` | Tick `n` was executed with these `[player, command]` pairs. Sent every tick, with no `c` when there were no commands. |
| `pause`, `over`, `pong` | Pause state changed; the match has a result; latency reply. |

### Rooms, seats and the lobby

A `Room` (`server/room.ts`) has a code of `ROOM_CODE_LEN` letters, `MAX_SEATS` seats (two teams of four by default), up to `MAX_SPECTATORS` spectators, a host and a `RoomConfig`. A newcomer gets the first open seat of the smaller team (`pickSeat()`), so friends arriving one at a time end up in even teams. The host can turn seats into bots, close them, shuffle teams, change settings and start. If the host leaves, `pickHost()` chooses another member. Lobby teams are numbered from 1 and converted to the simulation's 0-based teams at match start.

`startBlocker()` says why a match cannot start yet: fewer than two occupied seats, fewer than two teams, or a human other than the host who is disconnected or not ready.

Everything is held in memory in one process. Restarting the server ends every room.

### A match from start to finish

1. `startGame()` builds a `GameConfig` from the seats and settings, choosing random factions, a random map and a random seed where the lobby asked for them. This uses `Math.random` on the server, which is fine: the choices reach the simulation only as config. It calls `createGame()` and sends every connected member a `game` snapshot with `startIn`, a short delay so slow machines can build the scene.
2. The clock (`schedule()`, `onTimer`) calls `tick()` every `tickMs`. `tick()` takes the pending commands, runs `step()`, broadcasts the `tick` message to every member who is in the match, and stores the state hash every `HASH_EVERY` ticks. A long stall is not replayed in a burst.
3. Clients queue ticks and play them out in `NetDriver.update()`: at normal speed while at most two are waiting, gently faster when further behind, and as fast as a per-frame time budget allows when the backlog passes `BURST_DEPTH` or the frame rate is very low (`SLOW_FRAME_MS`).
4. `pause` from any undefeated player stops the clock for everyone (with a cooldown). Commands sent while paused are dropped.
5. When `state.winner` is set the server sends `over`, keeps ticking for `overGraceTicks`, then returns the room to its lobby with seats and settings kept for a rematch.
6. The clock sleeps while no socket is connected. A room whose match has had no connected socket for `emptyRoomMs` is closed.

### Hash checks and repair

Each client sends `hash {n, h}` every `HASH_EVERY` ticks. The server remembers its own recent hashes (`hashKeep`) and compares. On a mismatch it logs `room CODE: NAME out of sync at tick N (client X, server Y), K so far` and sends that client a fresh `game` snapshot (at most one per `resyncMinMs`), which `NetDriver.applySnapshot()` swaps in without leaving the game screen. After `REPAIR_ALERT` repairs within `REPAIR_WINDOW_MS` the client tells the player that the game keeps drifting.

A client that misses a tick, or lets `MAX_BACKLOG` ticks pile up in a hidden tab, drops its queue and asks for a snapshot (`view` off, then on) instead of replaying.

### Reconnecting, late joiners and spectators

- `welcome` carries a seat `token`. `NetClient` keeps it in browser storage and reconnects on its own with backoff (`RETRY_MS`), sending the token in `join`. `Room.resume()` gives the member their place back and `sendGame()` puts them into the running match from a snapshot. A token found in another tab's storage is a "soft" resume and does not displace a live connection.
- In the lobby a disconnected member keeps their seat for `lobbyGraceMs`. In a match, once a disconnected player has been away for `regentAfterMs` of unpaused match time, `Room.sweep()` queues a `regent` command for their player (`startRegent()`): from the next tick a bot of `regentLevel` plays the seat on the server and on every client alike, because it arrives in a tick like any command. While a regent holds the seat the forfeit clock stops, so the seat waits for its player as long as the match lasts. When the player comes back, `Room.entered()` queues the hand-back (`endRegent()`, `regent` with level 0) before `sendGame()` sends the snapshot, so it runs in the first tick the player receives after that snapshot. With `regentAfterMs` 0 there are no regents and a disconnected player has `dropForfeitMs` to return; after that `Room.sweep()` removes them and queues a `resign` for their player (that also applies if `dropForfeitMs` is the shorter of the two). Leaving on purpose resigns at once, and a member still away when the match ends is removed with the other disconnected members (`endGame()`).
- Someone who joins while a match is running becomes a spectator: they receive the snapshot with `you: -1`, see the whole map, can chat (marked as watching) and cannot send commands or pause. A lobby member can also choose to spectate with `sit` and seat -1.

### Trust model and limits

The server is the only authority. Clients never accept state or commands from each other, only the server's ticks and snapshots.

What a modified client cannot do:

- **Command someone else's units.** The server attaches the sender's player id to every command (`playerOf`), and `applyCommand()` checks ownership of every entity.
- **Act when it should not.** Spectators, defeated players and anyone after the result are ignored.
- **Break the server or other clients with bad input.** `parseClientMsg()` validates every frame and `validateCommand()` every command, returning clean copies; the simulation validates again and catches exceptions. The `hostile and broken clients` tests in `tests/net.test.ts` and "finding 1" in `tests/regress.test.ts` cover this.
- **Flood.** Each connection has token buckets (`Connection` in `server/server.ts`: `all`, `cmds`, `chats`, `lobby`, `views`, `joins`). Frames over `maxPayload`, too many malformed frames (`MAX_BAD_FRAMES`) or a flood close the socket. Commands waiting for a tick are capped (`MAX_PENDING`), id lists are capped (`MAX_IDS`), and connections are capped in total and per address (`maxConns`, `maxConnsPerIp`).
- **Change the result.** The server's own simulation decides the winner. A false `hash` only earns that client a snapshot.
- **Run a different build.** `create` and `join` carry `PROTOCOL_VERSION` and the file name of the page's entry bundle. `versionOk()` refuses a different protocol version, and a bundle name the server is not serving, with the fatal error `version` ("refresh the page"). The bundle check applies to production builds only: a development page sends no bundle name.

What it can do, and why that is accepted for games among friends:

- **See the whole map.** Every client holds the full state; fog is drawn, not enforced. A spectator sees everything too, so a player could also watch from a second tab. Hiding information would need the server to filter state per team, which lockstep cannot do.
- **Automate its own play** within the command rate limit.
- **Pause** (any player may, subject to the cooldown) and **disconnect on purpose** (a regent then plays the seat until the player returns).

There are no accounts. The room code is the only key: anyone who has it can join or watch. Whoever runs the server is trusted by everyone in it.

### HTTP, process and environment

`server/server.ts` serves `GET /healthz` (plain `ok`, for host health checks), `GET /api/info` (JSON status: version, protocol, counts of rooms, matches, players and connections, uptime, and tick cost figures such as `slowestTickMs`), the WebSocket upgrade at `/ws`, and the built client through `server/static.ts` (compressed, cached, confined to the client folder). Snapshots are compressed per message; ticks are sent as they are.

`server/index.ts` reads `PORT`, `HOST`, `STATIC_DIR` and `TRUST_PROXY` (its header documents each), stops cleanly on SIGTERM and SIGINT, and exits if uncaught errors keep coming so that the host restarts it. Timings and limits are the `Tuning` object in `server/room.ts` (`DEFAULT_TUNING`); tests pass a faster one to `startServer()`.

## The client

### Routing and drivers

`src/client/main.ts` decides what to show: `?room=CODE` opens the lobby, `?quick=1` starts a skirmish from URL parameters, otherwise the main menu (`src/client/menu.ts`). `startGame(driver)` creates a `GameSession` around any `Driver`:

- `LocalDriver` (`src/net/driver.ts`) creates the game itself and steps it on a local clock; `paused` and `speed` are free to change.
- `NetDriver` (`src/net/netdriver.ts`) is created from the server's `game` message and steps only from server ticks. `NetClient` owns the socket, the room state, reconnection and latency probes. The lobby (`src/client/lobby.ts`, loaded on demand) keeps one `NetClient` across matches.

`Driver.localPlayer` is -1 for a spectator. The optional members of `Driver` (chat, latency, pause requests) are provided only by the network driver.

### Frame loop

`GameSession.frame` runs once per animation frame:

1. `input.update(dt)`: camera movement from keys and screen edges.
2. `driver.update(now, afterStep)`: zero or more simulation ticks.
3. `updateVision()` every few ticks.
4. `updatePlacement()`: the building placement preview, or the line of a palisade or stone wall that is being dragged out.
5. `renderer.frame(frameInput)`. One `FrameInput` object is reused so nothing is allocated per frame on the way in.
6. `hud.update()` about ten times a second, and `minimap.draw()` on its own timer.

`GameSession` also owns selection, control groups, the build menu state and `commandCard()`, which builds up to 15 command buttons from the selection and the definitions: build menus from `BUILDINGS` by `menu` tab, train buttons from a building's `trains`, research buttons from its `techs`.

### Renderer

The screens know the renderer only as a `WorldView` (`src/client/render/view.ts`): a canvas, a camera (`ViewCamera`), one `frame(FrameInput)` call per animation frame, the tick's events for effects, picking, and `stats()`. `createWorldView()` in `src/client/render/index.ts` is the one place that says which renderer the game uses. `GameSession` and `Minimap` import from `./render` and from nothing below it, `Input` reaches the renderer only as `GameSession.renderer`, which is typed as a `WorldView`, and the HUD does not touch it. Today it returns the `WorldRenderer` (`src/client/render/world.ts`), which draws with three.js from `GameState` every frame and keeps no copy of it. Another renderer (sprites, another library) would be another class that implements `WorldView` and a change to that one function: nothing in `src/sim`, `src/net`, the HUD or the input code would notice. What the renderer draws comes in through a second seam, `getModels()`, described under [Figures](#figures-how-units-are-drawn).

- **Models** of buildings and props are built once in code (`src/client/render/models.ts`) with `GeoBuilder` (`src/client/render/geo.ts`): boxes, cylinders and cones with vertex colours, merged into flat-shaded geometry. Every vertex carries a `tint` attribute: 1 where the part takes the owner's colour (parts added to a `new GeoBuilder(1)`, or after `tinted(1)`), 0 where it keeps its own. A building is therefore one geometry and one draw call (`BuildingModel.geo`). `GeoBuilder.windFn` gives vertices a `wind` weight (trees, grass, banners). A building may name a `chimney` point where smoke leaves it, and one that `turns` is turned and stretched a little by the tile it stands on (the standing stones of the lair). Models face +Z, which is +y in the simulation.
- **Units** are figures: a mesh on a skeleton with its animation worked out beforehand, one draw call for all the units of a type. See [Figures](#figures-how-units-are-drawn).
- **Instancing.** Each building, prop and tool has a `Pool` (`src/client/render/pool.ts`) and each unit type a `FigurePool` (`figure.ts`): an instanced mesh refilled every frame (`begin()`, `add()` or the matrix-free `addYS()`, `end()`). Draw calls therefore depend on how many kinds of thing are on screen, not how many things.
- **One shader patch.** `FogOfWar.apply()` (`src/client/render/fow.ts`) patches every world material. It darkens by the fog-of-war texture, applies the instance colour through the `tint` attribute, poses the figures, and carries the cheap moving effects: cloud shadows, wind sway, ground grain, water ripples and shore foam, a softer fog edge and distance haze. Each is a few shader instructions, with no extra pass and one small generated noise texture. The effects are compiled in only when the quality profile's `fx` is above 0, so Low pays nothing for them. The patch replaces one line of three.js's `color_vertex` shader chunk and logs an error at start-up if an upgrade of three changes that line. The pose of a figure is spliced in at `#include` lines of three's own shaders, and `tests/figures.test.ts` fails if an upgrade renames them: the units would otherwise be drawn in their bind pose without any error.
- **Terrain** is one mesh built at start, coloured by terrain kind with noise for variety and worn towards packed earth under buildings (`paintTerrain()`, `wearUnder()`). Water is a second mesh coloured by depth (`buildWater()`). Trees, bushes and ore are instanced per chunk of `CHUNK` by `CHUNK` tiles and a chunk is rebuilt when a `res` event touches it; a felled tree leaves a stump. Ground detail (grass tufts, flowers, pebbles, reeds) is merged into one static mesh per block of `DCHUNK` tiles (`rebuildDetail()`), as dense as the quality profile's `detail` says and not drawn beyond `DETAIL_FAR`.
- **Culling.** `updateCull()` works out the ground area in view; units and buildings outside it are skipped.
- **Shadows.** Blob shadows by default; real shadow maps only when the quality profile asks for them.
- **Quality.** `QUALITY` in `src/client/settings.ts` sets pixel ratio, antialiasing, shadow maps, ground `detail` (0 to 2) and effects `fx` (0 to 2). `setQuality()` lists what each switches. Anything that costs frame time belongs behind one of them.
- **Effects** are a fixed table of `MAX_PARTICLES` particles (`PS` numbers each; kinds `P_*`: debris, smoke, dust, sparks, fire) filled by `spawn()` and drawn by `drawParticles()` without allocating. Ambient effects (chimney smoke, smoke and fire on damaged buildings, chips from tools) stop above `AMBIENT_PARTICLES`, which leaves the rest of the table for battles. Dying units are capped by `MAX_DYING`.
- **Picking** (`pick()`, `unitsInRect()`, `groundAt()`) works from simulation positions and the tile grids, not from meshes: units by projecting their positions to the screen, buildings and resources by marching the pointer ray through the tiles. A unit is hit within its own radius of its middle, and of several the one whose edge is nearest to the pointer wins, so that something as big as the great beast can be clicked anywhere on its body and soldiers standing against it can still be picked out.

Every unit and building type needs a model under its own key. Without one the type is simulated but not drawn and cannot be clicked (`drawUnit()` and `drawBuilding()` return early, and `pick()` passes it over). For units a test fails before that: `tests/figures.test.ts` asks for a figure for every key in `UNITS`.

### Figures: how units are drawn

A `Figure` (`src/client/render/figure.ts`) is everything the renderer needs to show one kind of unit. The renderer never asks where it came from.

| Member | What it is |
|---|---|
| `geo`, `lite` | The mesh in its bind pose, and the same mesh without its fine detail. Every vertex has `position`, `normal`, `color`, `tint`, `wind` and `hmSkin`: the bone it hangs on, a second bone, and the weight of the first. |
| `rig`, `baked` | The skeleton (`Rig`) and the table of poses (`Baked`): for every frame of every clip and every bone, the matrix that takes a vertex from the bind pose to that pose. |
| `two`, `flat` | Whether a vertex blends two bones (loaded models) or follows one (the built-in figures), and whether the mesh is lit by face. |
| `height`, `kind`, `stride` | Where the health bar goes; what sort of body it is (`foot`, `rider`, `engine`, `beast`), which decides how it flinches under a blow (`FLINCH`) and how its fall is drawn; the ground that one pass of its walk clip covers. |
| `carry`, `tools` | Where a carried load sits, and the tools that some clips have in hand. |

**Skeletons and clips** (`src/client/render/rig.ts`) are plain arithmetic: no WebGL, no three.js, no DOM. The tests read them in Node, and another renderer could use the same table. A bone is only a pivot, and a `Pose` turns bones about their pivots. A clip (`ClipDef`) is a function that poses the skeleton at a moment from 0 to 1. Clips are written the way one would describe them ("the left foot is planted here, the sword hand comes down to there"), and helpers work out the joints: `reach()` puts the end of a two-part limb on a point, `aim()` and `face()` point a bone, `moveTo()` brings one to a place, `track()` runs a point through keys. `bake()` samples every clip at `RIG_FPS` into `Baked.data` and refuses a pose that is not a number. A loop is baked without its last moment and a one-shot with it; `frameOf()` turns a moment of a clip into a frame of the table.

**Drawing** costs one instance per unit, however many joints the figure has. A `FigurePool` is one instanced mesh for all the units of a type. Each instance carries its place, its owner's colour and `hmAnim`: the frame to show, the frame it is easing out of, and how much of that is left. The table of poses is a float texture (`poseTexture()`: a row for a frame, three texels for a bone), and the vertex shader (`RIG_PARS` and `rigVertex()` in `fow.ts`) fetches the three rows of the vertex's bone with `texelFetch` and moves the vertex. The define `HM_RIG2` adds the second bone for figures that blend two. `HM_RIGX` adds the ease from one clip into the next, and is compiled in only when the quality profile's `fx` is above 0. Shadow maps pose the same way through `rigDepthMaterial()`. Every figure has materials of its own (`figureLook()`), because the table is a uniform of the material.

**Which frame** is decided in `drawUnit()`. A figure must have the clips `idle`, `walk`, `attack` and `die`. It may have `carry` (walking with a load) and the work clips `chop`, `mine`, `farm`, `forage` and `build`; `clipOf()` falls back through `CLIP_FALLBACK` to what there is. An attack is driven by the unit's own timers, so the blow lands on the tick on which the simulation deals the damage: the windup (`Entity.wind`) runs the clip up to its `strike`, and the time since the strike runs it out. A walk advances by the ground the unit covered, divided by `Figure.stride`, so feet and wheels do not slide whatever the unit's speed. A change of clip is eased over `CLIP_FADE`. A unit that dies plays `die`, eased out of the pose it was in (`drawDying()`). Two clips belong to the great beast alone: a unit for which the simulation's `isAsleep()` is true is drawn in `sleep`, and the first time it is seen awake after that it plays `rise` once. Both fall back to `idle` on a figure without them, and a renderer that joins a match after the beast woke simply finds it standing. A figure of the kind `beast` lies where it fell for longer than a soldier and raises more dust.

**Kept light** in three ways. The cost against the rigid models the figures replaced is in the table under [Performance](#performance).

- *Shared corners.* The built-in figures are indexed meshes whose faces share their corners (`liteGeometry()` in `geo.ts`). They are lit by face through the material's `flatShading` (`Figure.flat`), which takes the slope of a face from the picture and needs no normals from the mesh. A figure therefore poses about two points for every three triangles, where separate triangles pose nine.
- *A lighter mesh.* Parts marked fine (`Mesh.fine()` and `fineTeam()` in `figures.ts`: hands, straps, ropes, a bow's string, hub caps) are left out of `Figure.lite`. The world draws `lite` always when the profile's `detail` is 0, and on every setting once the camera is further away than `FINE_FAR` (`chooseFigureMeshes()`; `FINE_SLACK` keeps the change from flickering at the border). `FigurePool.setSource()` changes the mesh and leaves the instances alone.
- *Tools as props.* A clip may name a tool (`ClipDef.tool`): the villager's axe, pick, hoe and hammer. A tool is a small rigid mesh that the figure brings (`Figure.tools`: the mesh in the figure's bind pose, and a bone) with a `Pool` of its own. The world adds an instance only for a unit whose clip has the tool in hand, placed by `boneMatrix()` with the same ease as the shader's. The load a villager carries rides on a bone the same way (`Figure.carry`). A figure therefore does not carry every tool, hidden, all of the time.

**Where figures come from.** `getModels()` in `models.ts` is the art seam: the world, the icons and the lab take everything they draw from what it returns, by key. The built-in figures are assembled in code by `makeFigures()` (`src/client/render/figures.ts`): people (`Man`, `soldier()`), riders (`horseBones()`, `rider()`), engines and the great beast (`cairnback()`, four legs placed by `beastFeet()`), each a skeleton with a mesh hung on it bone by bone (`Mesh.on()`, `Mesh.team()`). `useFigure(unit, figure)` puts another figure in a unit's place before the view is made. A model loaded from a file has to be turned into the same thing: its mesh with `hmSkin` from its two strongest bone weights (`two: true`, and `flat: false` if it brings normals of its own), and its clips sampled into a `Baked` under the names above. This was tried with rigged models from free packs and needed no change to the renderer. The loader is not in the repository, because no pack was adopted ([ROADMAP.md](ROADMAP.md), "The look of the units").

**Icons** are portraits of the figures: `posedParts()` freezes a figure at one frame into plain geometries, split by what takes the team colour, and `src/client/icons.ts` renders the first moment of `idle`.

**The figure lab**, `/?lab=figures` on the dev server (`src/client/lab.ts`, loaded only when asked for), shows figures and clips without a match: one unit or all of them, chosen clips, a contact sheet of frozen moments, a line-up of the units a player trains (`wild=1` adds the beast), the lighter meshes, the shaders of the Low setting. Its header lists the parameters.

### HUD, input, icons and sound

- `Hud` (`src/client/hud.ts`) is plain DOM, refreshed on a timer and diffed so an idle HUD costs nothing.
- The Concord bar under the top bar and the time left beside the clock (`Hud.updateVictory()`) are read from the state on every refresh, so they are right after a snapshot too. Their alerts and the horn come from the `concord` and `sundown` events in `GameSession.handleEvent()`.
- The great beast is on the screens of every player alike, whatever their fog of war shows (`Hud.updateBeast()`, read from `state.beast` on every refresh): a chip in the top bar with the time until it wakes or returns, "Awake", or its health while it is fought, which looks at the lair when clicked (`GameSession.lookAtLair()`); and under the top bar, while it is wounded, a bar with its health and each team's share of the damage, and after its fall the team that holds Cairnblood and the time until the beast is back. `Minimap` draws the lair's ring over the fog in the colour of the beast's state, and the beast itself only where the player sees it. The chip's tooltip and the beast's panel say what the beast has and what it pays (`beastHealth()`, `beastBounty()`), and while it is gone, what the next one will. The alerts and the roar come from the `beast` events in `GameSession.handleEvent()`, each side told in its own terms; the `hunt` and `off` news of a team's bots reaches that team only. A right click on the beast is an attack order once it is awake (`GameSession.foe()`), and before that a move with a line that says when it wakes. Selected, it has a panel like any unit, with the state of the fight in place of a task (`Hud.beastNotes()`).
- A guarded camp is one player's matter, and the screens treat it so. In a match with camps a player who has one sees a chip in the top bar beside the beast's (`Hud.updateCamp()`, read from `state.camps` on every refresh): the guards its camp has left, marked while they are roused, or the time until they are back; a click looks at the den (`GameSession.lookAtCamp()`). `Minimap` draws every camp's ring and a dot at its middle over the fog, the local player's own a little brighter, the dot filled while the camp has guards and hollow while it is empty. A guard's panel says how its camp stands, each player's share of the damage and what clearing it pays (`Hud.campNotes()`); the den's and a stone's say the rule of the ring. The alerts come from the `camp` events in `GameSession.handleEvent()`, and `GameSession.foe()` lets a right-click on a guard be an attack. When a match was asked for with camps and the map has no room for them, the session says so once at the start.
- The Market's command card is `GameSession.marketCard()`: sell and buy buttons that carry the gold a lot pays or costs at that moment, and a Tribute button that sets `session.menu` to `'tribute'`. While it is set and a Market of the player's is selected, `Hud.updateTribute()` shows a panel with a row of send buttons per ally; Escape, the panel's close button or another selection clears it. `Hud.marketHtml()` puts the three prices in the selection panel of any Market in view.
- A palisade or a stone wall is placed by dragging (`GameSession.lineType()`): `beginWall()` notes the tile where the button went down, `updateWallLine()` fills a `WallPreview` every frame with the tiles of `wallLine()`, which of them can take a segment and how many the stockpile pays for, and `endWall()` sends one `wall` command. The renderer draws the preview from a pool of its own, and `Input` shows the count and the price beside the pointer (`.wall-tip`). A gate uses the ordinary one-tile preview, which also accepts a finished segment of the player's own (`ownSegmentAt()`).
- `Input` (`src/client/input.ts`) handles pointer and keyboard. Keys are read by physical position (`e.code`), so the command grid `SLOT_KEYS` is the same on every keyboard layout.
- `Minimap` (`src/client/minimap.ts`) keeps a cached terrain image and redraws entities over it on a timer, using the same `Vision`.
- Icons (`src/client/icons.ts`) are rendered from the 3D models in the local player's colour; a technology's icon is the unit or building it improves (`techBase()`) with a badge.
- Sound (`src/client/audio.ts`) is synthesised with WebAudio; volume falls with distance from the camera.
- Settings and saved setups use browser storage under keys starting with `hm.`.

## Performance

Budgets that the design relies on:

- **Tick.** A simulation step must take a small fraction of the tick interval on the server (which may run several rooms) and on the weakest client (which also has to draw). Path searches are rationed for this reason.
- **Hash.** `hashState()` runs every `HASH_EVERY` ticks on every peer and has to stay far below a millisecond for a full eight-player game.
- **Frame.** No allocation per frame in the render path; draw calls independent of unit count.
- **Network.** A tick without commands is a few bytes. Only snapshots are large, and they are compressed.

Recorded measurements. These come from the development sessions of 7 December 2026 on a four-core cloud container, before the balance and map work then in progress. Treat them as a baseline to compare against, not a guarantee.

| What | Result |
|---|---|
| Simulation step, eight Hard bots, whole game | mean 0.65 ms, 99th percentile 5.7 ms, worst 31 ms |
| Simulation step, 1,648 synthetic units (stress run from the independent review) | mean 3 to 5 ms, 99th percentile 14 to 21 ms |
| Server work per tick, eight human clients | about 0.9 ms |
| Network per client, eight humans, idle | 448 bytes/s down, 54 up |
| Network per client, eight humans, busy | 1,460 bytes/s down, 211 up |
| Snapshot at match start | 182 KB of JSON, 11.6 KB compressed |
| Snapshot after 20 minutes with eight Hard bots | 629 KB of JSON, about 60 KB compressed |
| Simulation step in a 4v4, without walls and with 1,000 wall segments on the map | mean 1.14 ms and 1.76 ms |
| Snapshot of that 4v4, without walls and with 1,000 wall segments | 530 KiB and 1,056 KiB of JSON: every segment is an entity |
| Client, late game, 1,054 entities (first build) | 155 draw calls, 141,712 triangles |
| Client, late 4v4, 1,030 entities, after the graphics pass | Medium: 58 draw calls, 109,800 triangles, 0.4 to 0.7 ms of preparation per frame. Low: 50 and 100,300. High (with shadow maps): 141 and 205,300 |
| Client, the units as figures against the rigid models they replaced: one late 4v4 frozen at the same tick (708 units), seen from close, from the middle distance and from as far as the camera goes (`scripts/renderstats.cjs`) | Low: 40, 55 and 82 draw calls where there were 56, 71 and 98, and 110,900, 149,400 and 219,800 triangles where there were 108,600, 147,100 and 216,100. Medium: 48, 64 and 83 calls for 64, 80 and 99, and 123,000, 164,700 and 220,100 triangles for 114,000, 154,800 and 216,400. High (with shadow maps): 104, 146 and 235 calls for 138, 180 and 270, and 230,400, 305,000 and 459,700 triangles for 213,000, 285,000 and 453,400 |
| The same, as time for a frame under the software rendering of a headless browser | Low and High: the same within the noise of the measurement. Medium: 2 to 7% longer over three runs each, in step with its triangles. The renderer's own work in a frame stayed between 0.5 and 1.4 ms on every setting |
| A figure's mesh | From 278 triangles on 203 points (villager) to 692 on 460 (lancer); the lighter meshes from 206 on 151 to 572 on 380. The rigid models had 200 to 356 triangles on three points each and took four draw calls a unit type, two for an engine |
| Client, the great beast and its lair: the middle of the open map at the start of a 4v4, close and from the middle distance, against the same seed without wilds | Low: 18 and 30 draw calls where there were 18 and 26, and 66,200 and 72,600 triangles where there were 68,000 and 73,400. Medium: 25 and 39 calls for 25 and 35, and 81,100 and 91,600 triangles for 82,700 and 92,100. High: 66 and 133 calls for 64 and 127, and 109,600 and 146,300 triangles for 111,600 and 147,200. The eight stones are one draw call and the beast another (twice that with shadow maps); the rest of the difference is the ground, which is laid out differently round the ring, and bare earth has fewer triangles than the grass and trees it replaced. The beast's figure has 616 triangles on 418 points, 436 on 296 from far off; a stone has 77 |
| Client, the frozen late 4v4 of the figures' row again, after the beast was added, played without wilds (the same scene: `renderstats.cjs` printed the same checksum) | Medium: 48, 64 and 83 draw calls and 122,900, 164,800 and 220,000 triangles. Nothing changed for a match that has no beast in view |
| Server shutdown on SIGTERM | 6 ms idle, 130 ms with open sockets |

Not measured: frame rate on real graphics hardware (headless software rendering manages about 10 frames a second and says nothing), real-world latency and packet loss, and eight real browsers at once.

To measure again: `scripts/bench.ts` prints mean and worst step time and peak entity count; `GET /api/info` reports tick cost for running matches; in the browser, `window.__hm.session.renderer.stats()` returns draw calls and triangles, and the top bar shows frames per second and, in multiplayer, ping. `scripts/renderstats.cjs` reads those counts from one seeded bot match frozen at a tick, so that two checkouts can be compared on the very same scene (its header says how). Its match has the great beast, as a quick start has; the rows above that were recorded before the beast existed are of the match that `wilds=0` in the script's third argument still plays.

## Tests

All tests are Vitest files in `tests/` and run with `npm test`. None needs a browser.

| File | Covers | How |
|---|---|---|
| `tests/sim.test.ts` | Determinism (same game twice, snapshot round trip, banned builtins) and gameplay basics (start state, gathering, housing and the population cap, ownership checks, bots developing). | Calls `createGame()`, `step()` and `applyCommand()` directly. |
| `tests/regress.test.ts` | One `describe` group per finding of the independent review: junk commands and configs, group movement and orders that always end, melee reach, bots, Leading Shots, minimum range, unreachable farms, draws, waystones on defeat, drop sites, validation gaps, very large group orders, pathfinder, hash and snapshot coverage. | Small arenas built in the test file; tests marked "(guard)" passed before the fix and protect behaviour that was already right. |
| `tests/net.test.ts` | Protocol validation, rooms and whole matches, hostile and broken clients, seats, grace periods and stored tokens, HTTP serving. | Starts a real server on a free port with a sped-up `Tuning` and connects real `NetClient` and `NetDriver` instances, plus raw sockets for the hostile cases. |
| `tests/verbs.test.ts` | Stances and patrol: each stance against bait, the leash and the walk back, patrol legs and fights on the way, snapshot and hash coverage of the new state, hostile input. | Small arenas, with distances taken from the unit definitions so that balance changes do not break them. |
| `tests/victory.test.ts` | Concord and the time limit: when a countdown starts, resets, passes to another team and wins; marks on the way; teams and defeated players; the score and its tie; config clamping; hash and snapshot coverage, old snapshots included. | Matches of idle players in which the test hands waystones and deeds to a player directly, then steps to the tick where the rule must act. |
| `tests/market.test.ts` | The Market and tribute: prices, the cut, partial fills, the bounds and the drift, one price list for everybody, who may trade and send, junk input, hash and snapshot coverage with old snapshots, and bots that sell a pile and help an ally. | Two-a-side matches with markets placed directly; expected sums are worked out from the constants in `defs.ts`. |
| `tests/walls.test.ts` | Walls and gates: the tiles of a line, paying segment by segment, the cap, builders that finish a long line; who may pass a gate, groups through it, a gate that falls, an enemy in a closing gateway; regions and paths as segments rise and fall; a gate in place of a segment; defeat with only walls left; armies that break in, soldiers that leave a wall alone, archers over a wall; snapshots that continue bit for bit and wall counters that match a recount; junk input. | Small arenas with segments placed directly, and whole fights stepped beside a restored snapshot. The wire shape of the `wall` command is in `tests/net.test.ts`. |
| `tests/keepfall.test.ts` | Keepfall: the mode setting and old snapshots, the wire shapes of `muster`, `raise` and the room setting; the start; the pace of the muster, the population cap, choosing and switching; waystones; ages by kills and by the clock with the technologies they grant, everyone following the first player there, and that record in the hash and in snapshots; raising a keep; spoils for a finished keep and none for a foundation; defeat without a keep; junk input; snapshots; a standard match that the mode's commands do not touch. | Matches of idle human players stepped through `step()`, with kill counts, stone and hit points set directly where a real fight would take minutes. |
| `tests/keepfall_bots.test.ts` | The bots of Keepfall: they change what their keeps muster and take waystones; rams from the Citadel Age raze a keep and the spoils raise one beside the first; a match between bots ends by conquest with no error; a full army makes room for a ram that waits; from Medium up a bot goes to an ally whose keep is attacked; a bot switched on in the middle of a match acts; the same match twice, and from a snapshot, ends on the same hash; a standard match never runs the Keepfall brain; giving up: when, when not yet, and never for Easy, beside a person or beside a regent. | Real bot matches (and bots against idle players) stepped through `step()`; about fifteen seconds. |
| `tests/regent.test.ts` | The regent, the bot that holds a dropped player's seat: the server-only `regent` command and what it refuses, a seat handed over and back with an event each way, the flag and the level in the hash, a match that continues bit for bit from a snapshot taken while a regent plays, old snapshots, and bots that take over in the middle of a match (an idle town, a town without its hall), never resign the seat and keep an ally from giving up. | Matches stepped through `step()` with the command issued as the server issues it. The server's side (when it takes over and hands back) is in `tests/net.test.ts`. |
| `tests/concord_bots.test.ts` | The bots in a Concord match: a Hard bot breaks an enemy countdown soon after it starts and an Easy one only in its last two minutes; a bot whose countdown runs drives a scout off its waystone; a Medium bot takes the waystones on its side; a match without Concord never makes the memory; the same match from a snapshot taken during a job; soldiers on a job get no other orders. | A 1v1 of a bot against an idle seat on the small steppe, stepped through `step()`; about a second. |
| `tests/beast_bots.test.ts` | The bots and the great beast: a Hard bot that gathers outside the ring, goes in together and slays it; the price Medium pays and Hard does not, and Easy that never goes; Hard that stays away while the enemy could take the kill; two bots that are enough only together; the four bots of a 4v4 at the first beast and at the tougher one that returns; a lost fight broken off; a stronger rival at the lair and a weaker one; Hard marching on an enemy team's hunt; joining a person who has begun; a raided bot that stays out; a match without wilds that never makes the memory; the same match from snapshots taken during a hunt; soldiers on a hunt that get no other orders. And the estimate `huntOdds()` against twenty real fights. | Matches of one to four bots against idle seats on the small steppe, everyone in a given age with its upgrades and soldiers put on the map; real fights through `beastFight()`. About four seconds. |
| `tests/wilds.test.ts` | The great beast. The setting, Keepfall and old configs; the lair on every map type, clear of every base and the same for both teams, and none on a map too small; the sleep and the hour it wakes; that nothing attacks it by itself and it attacks nobody unprovoked; fighting from inside the ring only, for archers, catapults and the shooting-from-the-edge and luring tricks; whom it goes for, the blow it finishes, the ring it never leaves; mending, and the shares that are forgotten when it is whole; the reward by damage and not by the last blow, the defeated who get none, the boon and when it stops; its return; its size on every team layout, and its health and its reward over three falls; the ring that cannot be built in; what it takes to slay it; hash and snapshot coverage with old snapshots; whole bot matches on every map type; and a match without wilds that is the match it was. | Matches of idle players with soldiers put in or beside the ring, stepped through `step()`; whole fights through `beastFight()` of `scripts/arena-lib.ts`. |
| `tests/camps.test.ts` | The guarded camps. The setting, Keepfall and old states; a den, a ring and guards for every player; guards that go for nobody and that nothing goes for by itself; fighting from inside the ring only; a roused camp against whoever stands inside and nobody else; guards that never leave the ring, mend when it is empty, and stay fallen; what it takes to clear a camp (a warband, a handful, villagers, shooters alone, the edge of the ring, a rider as bait); who has the hoard; the return after a fixed time; ground that cannot be built on; hash and snapshot coverage. | Duels on the steppe with soldiers placed at a camp, and the controlled fights of `scripts/arena-lib.ts` (`campFight()`). |
| `tests/camp_bots.test.ts` | The bots and their camps: a party that gathers outside the ring and goes in with one order; one that is strung out and waits; a muster that does not wait for ever; the price each level accepts; a lost fight broken off; the town first, and a minute of quiet after an attack; an enemy at the camp; somebody else's hoard; snapshots taken during the muster and in the fight; no memory in a match without camps; the arithmetic against real fights, small parties included, and its room to spare; whole bot matches on every map type. | Duels in which the test gives a bot its soldiers, and `campFight()` for the arithmetic. |
| `tests/mapgen.test.ts` | Map generation: the map types, the same map from the same config, starts that are reachable, fair and seated by team at the automatic size, chokepoints on the forest maps and none on the open one, unusual sizes and player counts, matches that start and run on every type; and the guarded camps: one for every seat on free ground, the same walk from home for everybody and nearer to home than to any enemy, a dead end on the forest maps, the same kit for everybody as without them, all or none on a map too small. | Generates maps and measures them, as `scripts/mapview.ts` does for a person. |
| `tests/figures.test.ts` | The units' figures. That every unit has one with the clips the renderer asks for and an attack whose blow the windup can reach; the villager's work clips, its tools (which stay in the fist) and its load; that what rides on a bone is eased as the shader eases the figure; meshes that hang on bones the skeleton has, share their corners and stay under the triangle limits, and lighter meshes that are the same figure without its fine parts; loops that run into their own start, planted feet that do not slide, the dead on the ground; the great beast, which lies down to sleep with its eyes shut, gets up, rears for its blow with its hind feet planted and falls on its belly; the parts the icons are made from; swapping a figure through the art seam. The skeleton arithmetic: the bind pose, baking, `reach()`, `aim()`, `face()`, `moveTo()`, `track()`. And that three.js still has the places in its shaders that the pose is spliced into. | Reads the figures as plain data in Node, with no browser and no WebGL. |
| `tests/balance.test.ts` | Balance invariants: the counter relations the game teaches, siege rules, the direction of the bot ladder. | Small deterministic fights on a cleared field (`scripts/arena-lib.ts`) and short bot games, with wide margins: a failure means a relation flipped, not that a number moved a little. Method: [BALANCE.md](BALANCE.md). |

There are no automated tests of the renderer, the HUD or the input code: check them by hand as described in [CLAUDE.md](../CLAUDE.md#verifying-a-change). The units' figures are the exception, because they are plain data until they are drawn.

Tools that are not tests, each documented in its file header: `scripts/bench.ts` (one headless bot game with timings), `scripts/arena.ts` (controlled fights between unit groups), `scripts/ladder.ts` (many bot games, summarised), `scripts/mapview.ts` (draws generated maps to an image and prints fairness figures) and `scripts/renderstats.cjs` (draw calls and triangles of one frozen bot match, to compare before and after a change to the renderer).
