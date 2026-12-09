# Contributing

For people working on Hearthmarch. If you are an AI agent, read [CLAUDE.md](../CLAUDE.md) instead; if you are a person, read it too, because the rules and the recipes there ("how do I add a unit, a command, a map") are not repeated here.

- How the code works: [ARCHITECTURE.md](ARCHITECTURE.md)
- What the game is meant to be: [GAME_DESIGN.md](GAME_DESIGN.md)
- What to work on, and what is known to be weak: [ROADMAP.md](ROADMAP.md)
- Running a server for friends: [HOSTING.md](HOSTING.md)
- How balance is tested: [BALANCE.md](BALANCE.md)

## Setup

1. Install [Node.js](https://nodejs.org) 22. It is the version CI uses, and the network tests need its built-in WebSocket client.
2. Clone the repository (the address is in the README) and run `npm ci` in it.
3. Run `npm run dev` and open <http://localhost:5173>.

`npm run dev` starts two processes: the game server on port 8787, restarted whenever a file under `server/` or `src/` that it uses changes, and Vite on port 5173 with hot reload for the client. Use the 5173 address while developing. Single-player needs only the client; multiplayer goes through Vite's proxy to the server.

No editor setup is required. TypeScript is strict (`tsconfig.json`); there is no linter or formatter, so match the code around you.

## The edit and test loop

| You changed | Check it with |
|---|---|
| Anything | `npm run typecheck` |
| The simulation (`src/sim`) | The test for that behaviour, by file or name: `npx vitest run tests/regress.test.ts -t "finding 2"`. Then a bot game: `npx tsx scripts/bench.ts 4 20 steppe 7`. |
| Numbers in `src/sim/defs.ts` | The balance tools and tests described in [BALANCE.md](BALANCE.md). |
| A faction's bonuses (`FACTIONS` in `defs.ts`) | `npx vitest run tests/factions.test.ts`, which holds every line a player reads against the numbers it speaks of: change the line, the effect and the test's table together. Then the faction against the other three in bot matches, as it is and with the change as a trial: `npx tsx scripts/ladder.ts teams=1v1 games=360 fa=stormriders fb=cycle try=<name>` (on GitHub; duels, 2v2s and 4v4s, since a bonus can be level in one size and not in another: [BALANCE.md](BALANCE.md#the-stormriders)). |
| The great beast (`src/sim/wilds.ts`) | `npx vitest run tests/wilds.test.ts`, then an army against it: `npx tsx scripts/arena.ts beast militia:30,archer:30` (the beast of a 4v4; add `size=1` for a duel's, `falls=1` for the tougher one that returns). In the browser it wakes twelve minutes in: `__hm.session.fastForward(14400)`. |
| How bots hunt the beast (`src/sim/ai_beast.ts`) | `npx vitest run tests/beast_bots.test.ts`, which also holds the bots' estimate of a fight against real ones. Then bot matches: a ladder's summary says when the beast fell, to whom and at what price (`npx tsx scripts/ladder.ts teams=2v2 games=4`, or a long one on GitHub through `scripts/ladder-request.txt`). |
| The guarded camps (`src/sim/wilds.ts`) | `npx vitest run tests/camps.test.ts`, then an army against one: `npx tsx scripts/arena.ts camp militia:8` (add `micro=edge` or `micro=bait` for the two tricks the rules are there to close, and `hp=` or `atk=` to try other guards). Where the camps lie: the `guarded camps` group of `tests/mapgen.test.ts`. In the browser the camps are there from the first minute: `__hm.session.lookAtCamp()`. |
| How bots clear their camp (`src/sim/ai_camps.ts`) | `npx vitest run tests/camp_bots.test.ts`, which also holds the bots' estimate against real fights: it may be too careful, but it must never send a party that is beaten. Then bot matches: a ladder's summary says which camps were cleared, when, and what the guards killed. |
| The heroes (`src/sim/heroes.ts`, `HEROES` in `defs.ts`) | `npx vitest run tests/heroes.test.ts`, then controlled fights: `npx tsx scripts/arena.ts duel bulwark archer level=4` sets a hero alone against soldiers, `duel militia militia heroA=oathblade levelA=2` puts one behind a side, and `camp oathblade:1,militia:3` takes one to a camp. Then two bot games: one with heroes, which lists every level and every fall (`npx tsx scripts/bench.ts 4 30 steppe 7 3,3,2,2 teams=2v2 heroes=1`), and the same one without, which must end on the hash it ended on before your change. In the browser: `/?quick=1&teams=2v2&heroes=1&hero=wayseer`. |
| A hero class, a skill or a hero's numbers (`HEROES` and the four classes in `UNITS`, `defs.ts`) | The row above, and the class against each of the others in bot matches: `npx tsx scripts/ladder.ts teams=2v2 games=8 heroes=1 ha=bulwark hb=oathblade` gives both players of a side one class, with the factions mirrored, so the class is all that sets the sides apart (48 games a pair on GitHub through `scripts/ladder-request.txt`: fewer cannot tell three games in five from an even match). The summary also says when the levels came, by class. What the four classes did against each other is in [BALANCE.md](BALANCE.md#heroes-the-balance-pass). |
| How bots look after their hero (`src/sim/ai_heroes.ts`) | `npx vitest run tests/hero_bots.test.ts`, a case for each rule. Then matches in which only one side's bots do it, the two sides being the same in all else: `npx tsx scripts/ladder.ts teams=2v2 games=8 heroes=1 herocare=A` says how often each side's heroes fell and who won (a long one on GitHub through `scripts/ladder-request.txt`). And the bot game without heroes above must end on the hash it ended on before your change. |
| How bots go for an enemy's hero (`src/sim/ai_fell.ts`) | `npx vitest run tests/fell_bots.test.ts`. If you changed what a blow takes off or how a soldier gets at its target, the arithmetic of `fellOdds()` has to follow: the test holds it against real fights. Then matches in which only one side's bots do it: `npx tsx scripts/ladder.ts teams=2v2 games=8 heroes=1 herohunt=A` says how often each side went for a hero, how often that ended with the hero down, how often each side's heroes fell and who won (a long one on GitHub through `scripts/ladder-request.txt`). The bot game without heroes above must end on the hash it ended on before your change, and the one with heroes on the same hash twice. |
| What a bot does with its outrider (`src/sim/ai_scout.ts`), or anything a bot or a rule does at a place on the map | `npx vitest run tests/scout_bots.test.ts`, and for a rule the test that plays the case turned by half a circle (`finding 15` in `tests/regress.test.ts` is one). Then a ladder in which the two sides are the same in everything and side A always sits in the first seats: `npx tsx scripts/ladder.ts teams=1v1 games=40 swap=0` (hundreds of games on GitHub through `scripts/ladder-request.txt`; forty say nothing). Its summary says how often side A won, the side to the east and the side to the south, and all three have to be half: [BALANCE.md](BALANCE.md#the-outriders) has what it looked like when they were not. |
| The client (`src/client`) | Your eyes. Hot reload shows most changes at once; quick-start addresses and the `window.__hm` console handle are listed in [CLAUDE.md](../CLAUDE.md#verifying-a-change). |
| A unit's figure or the way it moves (`src/client/render/figures.ts`, `rig.ts`) | `npx vitest run tests/figures.test.ts`, then the figure lab: `/?lab=figures&unit=militia&sheet=8` shows every clip of one unit as a row of frozen moments. |
| The renderer (`src/client/render`) | The same match before and after: `node scripts/renderstats.cjs medium` prints the draw calls and triangles of one frozen bot match. Low must not get dearer. |
| The protocol or the server (`src/net`, `server`) | `npx vitest run tests/net.test.ts`, then two browser tabs in one room. Remember that a server restart drops every room. |
| Before you push | `npm run typecheck && npm test && npm run build`, which is what CI runs. |

When a test fails, re-run only that file or test until it passes, then the whole suite once.

Write the test first when you fix a bug: a small arena in `tests/regress.test.ts` that sets up exactly the broken situation, fails, and passes after the fix. The existing groups show how to build one in a few lines.

## Code style, as practised

- TypeScript, strict, ES modules. Two-space indentation, single quotes, semicolons, trailing commas in multi-line literals. Lines are as long as they need to be.
- Named exports only. `import type` for types.
- Every file starts with a comment that says what the file is for and what a reader must know before changing it. Exported functions and non-obvious fields have a doc comment. Comments explain why, not what.
- The simulation is plain data and free functions. The only classes in `src/sim` are `Pathfinder` and `Vision`, and neither is part of the game state. Short field names on `Entity` are deliberate (the state is serialised often); each has a comment.
- The client is plain DOM (`el()` in `src/client/dom.ts`) and Three.js. No UI framework.
- Constants are `UPPER_SNAKE`, types `PascalCase`, everything else `camelCase`. Keys of units, buildings and technologies are lowercase words (`siegeyard`, `leadingshots`).
- Identifiers use `color` and `armor`; text the player reads uses British spelling ("armour", "colour").
- Avoid `any` and type assertions; validate unknown input instead, as `parseClientMsg()` does.
- Names, descriptions and help text are original and plain. No references to other games anywhere in the repository.
- Commit messages are one imperative sentence that says what changed ("Add allied map signals"), with detail in the body if needed.

## Playing a test build with friends

On one computer, in the repository:

```sh
npm run build
npm start
```

Everyone on the same network opens `http://<that computer's address>:8787` and joins the room by its code or link. How to find the address, what to tell the firewall, and how to let in friends from outside with a tunnel are in [HOSTING.md](HOSTING.md) under "Running it on your own computer".

Things that catch people out:

- **Rebuild, restart, refresh.** After changing code, run both commands again, and have everyone reload the page. A tab still running the old build is refused with a message asking for a refresh.
- **Restarting the server ends every room and match.** Nothing is saved.
- **The page is served over plain http on a LAN.** That is fine for the game. Browser features that need https do not work there, so new client code must not depend on them.
- **One slow machine does not slow the others.** The server keeps its own clock; a client that falls behind catches up or asks for a fresh snapshot.

After a session, the server's terminal output is worth keeping: it has a line for each match start (with map and seed), each result, and each desync.

## Reporting a desync

A desync means one player's simulation disagreed with the server's. The game repairs it by sending that player a fresh copy of the state, so players usually notice only a brief hitch, or after several in a row the message that the game "keeps drifting out of step". The server log is the record. Please include:

1. The server log lines for the match. The start line looks like `room BCDFG: match 1 started, 3 human(s), 5 bot(s) (...), map steppe, seed 123456` and each desync like `room BCDFG: Dana out of sync at tick 5400 (client 111, server 222), 1 so far`.
2. The room settings that the log does not show: map size, starting resources, population cap, teams and factions.
3. Who desynced: browser and version, operating system, and the kind of processor if you know it (a difference between machines is the most interesting case).
4. Whether it happened once or kept happening, and whether it was always the same player.
5. What was going on at that moment, if anyone noticed: a reconnect, a large fight, someone resigning, a tab that had been in the background.
6. Whether everyone had refreshed since the last server update.

If it happens in a match of bots only, it can be reproduced exactly from the map, seed and bot levels: say so.

## Reporting a balance problem

"Lancers feel too strong" is hard to act on. This is easy to act on:

1. **What happened, in one sentence,** with numbers if you have them: "about twenty Skirmishers beat fifteen Lancers in the open in the Citadel Age".
2. **The match:** map, seed, map size, starting resources, population cap, teams, factions and bot levels. In a skirmish, type `window.__hm.driver.state.config` in the browser console to see all of it. In multiplayer, the server log has the map and seed.
3. **When:** game time and each side's age and upgrades.
4. **A way to see it again,** if you can: the `scripts/bench.ts` command line for a bot game, or a `scripts/arena.ts duel` command line for a match-up.
5. **What you expected instead,** and why (which counter the game teaches says otherwise).

[BALANCE.md](BALANCE.md) describes how balance is measured and what has been found so far. A change to numbers should come with the measurement that motivated it.

## Pull request checklist

- [ ] The change does one thing, and the description says what and why.
- [ ] `npm run typecheck`, `npm test` and `npm run build` pass locally.
- [ ] Simulation changes: no banned builtins, no new state outside `GameState`, new entity fields have a default in `blankEntity()` and are hashed if they matter. A bot game prints the same final hash twice.
- [ ] New commands are in `validateCommand()`; new or changed messages are validated, rate limited, and come with a `PROTOCOL_VERSION` bump.
- [ ] A bug fix has a regression test that failed before it.
- [ ] Client changes were looked at in a browser, in a 4v4, at the default quality setting. Renderer changes come with the figures of `scripts/renderstats.cjs` before and after.
- [ ] No asset files, no new dependencies without a reason in the description, nothing borrowed from another game.
- [ ] The documents that describe the changed behaviour are updated: the architecture, game design, balance or roadmap document, and `CLAUDE.md` if a rule, recipe or command changed.

Pull requests go to `main`. CI must pass, and merging is the repository owner's call.
