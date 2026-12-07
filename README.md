# Hearthmarch

*Working title. The repository name stays `Vibe_AOE_Remake`.*

Hearthmarch is an original 3D real-time strategy game that runs in the browser. It is made in the spirit of the classic medieval "ages" strategy games: villagers and a four-resource economy, a race through four ages, armies with real counters and micro, and team games with friends. Everything in it (name, factions, maps, models, sounds) is its own. There are no art or audio files: models are built in code and sounds are synthesised.

**Status:** early but playable. Single-player against bots and hosted multiplayer both work. See [What is in the game](#what-is-in-the-game) and [What is next](#what-is-next).

## Play it

You need [Node.js](https://nodejs.org) 22 or newer (22 is the version the project is built and tested on).

```bash
git clone https://github.com/CoraBeanz/Vibe_AOE_Remake.git
cd Vibe_AOE_Remake
npm ci
npm run build
npm start
```

Then open <http://localhost:8787>. **Skirmish** starts a game against bots (the default is a 4v4 with three allied bots). **Multiplayer** opens a room with a five-letter code.

### Play with friends

- **Same network (LAN):** one person runs the commands above; everyone else opens `http://<that computer's IP address>:8787` and joins the room by its code or link.
- **Over the internet:** the server needs to run somewhere public. [docs/HOSTING.md](docs/HOSTING.md) compares hosts and gives click-by-click steps. The repository already contains a `Dockerfile`, a Render Blueprint (`render.yaml`) and a Fly.io config (`fly.toml`).

Up to eight players per room, with bots filling empty seats. A dropped player can rejoin the same seat, and late arrivals can watch.

## Controls

| Input | Action |
|---|---|
| Left click / drag | Select a unit or building / box-select units |
| Double-click or Ctrl+click | Select everything of that type on screen |
| Shift+click | Add to or remove from the selection |
| Right click | Move, attack, gather, build, repair or set a rally point |
| Shift+right click | Queue the order after the current one |
| Q W E R T / A S D F G / Z X C V B | The command card buttons, laid out like the keyboard |
| A, then left click | Attack-move |
| S | Stop |
| D, then left click | Patrol: to and fro between here and there, fighting what comes near, until the next order |
| Z / X / C | Stance of the selected soldiers: aggressive (chase what they see) / defensive (a short way, then back to their post) / hold position (never leave the spot) |
| Palisade or Stone Wall chosen, then drag | Lay a line of segments from where you press to where you let go; the pointer shows how many and what they cost (Shift keeps the piece in hand, right click cancels) |
| Gate chosen, then click | Place a gate in a gap, or on a finished wall segment of yours to replace it |
| Q W E / A S D / Z, at a Market | Sell food, wood or stone for gold / buy them with gold (Shift: five lots) / open the tribute panel |
| Ctrl+1…9, then 1…9 | Save and recall control groups (Shift+1…9 adds the selection to a group; press a number twice to jump there) |
| . and , | Next idle villager (Shift+. selects all idle villagers) / all military units |
| H or Home, Space | Jump to your Great Hall / to the last alert |
| Tab (hold) | Show the players: teams, colours, factions and ages |
| Arrow keys, screen edges, middle-drag, mouse wheel | Move and zoom the camera |
| Delete | Destroy the selected unit or building |
| Esc, F10, P or Pause | Cancel, deselect or menu / menu / pause |
| Enter, Shift+Enter | Chat with everyone / with allies (multiplayer) |
| Alt+click, or N | Signal the spot under the pointer to your allies (multiplayer) |

The full guide is in the game under **How to play**.

## What is in the game

- **Economy:** villagers gather food, wood, gold and stone and carry them to drop-off buildings; houses raise the population limit; farms never run out.
- **Four ages:** Hearth, Banner, Citadel and Crown, each unlocking buildings, units and upgrades.
- **Combat with micro:** every attack has a wind-up and a reload, arrows and stones are real projectiles that can be dodged, and units earn ranks for kills. Spears beat cavalry, cavalry beats archers, archers beat slow infantry, siege beats buildings.
- **Four factions** on one shared, readable unit roster: Valemark, Thornwood Clans, Solari League and Stormriders.
- **Maps:** Highgrass Steppe (open grassland), Gloamwood (dense forest with trails and chokepoints) and Marchwood (wooded homes round an open heartland). Teammates start side by side and every player gets the same starting resources.
- **Walls and gates:** palisades from the first age, stone walls and gates from the second. Drag to lay a line; your team walks through your gates and enemies do not; armies break in where a wall is in their way.
- **Waystones:** standing stones that give gold and vision to whoever holds them.
- **Market and tribute:** sell food, wood and stone for gold or buy them back on one price list the whole match shares and every trade moves; send resources to an ally for a fee.
- **Ways to win:** conquest, and two endings a match can switch on: Concord (hold most Waystones through a countdown that everyone sees) and a time limit decided on score.
- **Bots** at four levels (Easy, Medium, Hard, Brutal). They act only through the same commands a player has and get no free resources. From Medium up they pick one enemy as a team, come to an ally's aid, trade at the Market and resign a lost game.
- **Multiplayer:** rooms, teams, chat, pause, reconnect, spectators.

## Develop

New here, or an AI agent? Start with [CLAUDE.md](CLAUDE.md): commands, a map of the repository, the rules that keep multiplayer in step, and recipes for common changes. The longer documents are listed under [Documentation](#documentation).

```bash
npm run dev         # game server on :8787 and the client with hot reload on :5173
npm run typecheck   # TypeScript, whole tree
npm test            # simulation, regression and networking tests
npm run build       # client bundle (dist/client) and server bundle (dist/server)
npm run bench       # headless bot game: npm run bench -- 4 20 steppe 7
```

Handy URLs while developing (on the dev client):

- `/?quick=1&bots=3&teams=2v2&seed=7` starts a skirmish at once.
- `/?quick=1&spectate=1&bots=8&reveal=1` watches an all-bot game.
- `/?quick=1&bots=1&concord=6&limit=30` adds a Concord countdown and a time limit, both in minutes.
- `window.__hm` in the browser console holds the running session and driver.

### Layout

| Path | What lives there |
|---|---|
| `src/sim/` | The deterministic simulation: rules, units, economy, combat, pathfinding, map generation, bots. No DOM, no Three.js. Shared by client and server. |
| `src/client/` | The browser game: Three.js renderer, HUD, input, minimap, menus, lobby, sound. |
| `src/net/` | The driver interface, the local (single-player) driver, the network driver and the wire protocol. |
| `server/` | The game server: static files, rooms, authoritative simulation, WebSocket. |
| `tests/` | Vitest suites: simulation, regressions, networking, balance, map generation, and one per feature (stances, endings, market, walls). |
| `scripts/` | Development tools (`dev.mjs`, `bench.ts`) and balance tools. |
| `docs/` | Architecture, game design, roadmap, contributing, hosting, balance and design research. |

### Two rules that matter most

1. **The simulation must stay deterministic.** Multiplayer is lockstep: every client and the server run the same simulation from the same commands and compare hashes. Inside `src/sim` use only `+ - * /` and `Math.sqrt`, `floor`, `round`, `ceil`, `abs`, `min`, `max`, `imul`. No `Math.random`, `Math.sin`, `Math.cos`, `Math.pow`, `Date` or anything else that can differ between machines; `src/sim/dmath.ts` has deterministic replacements. A test enforces this.
2. **Client and server must be built from the same commit.** A server and a page running different simulation code disagree every tick.

The full set of rules, with reasons, is in [CLAUDE.md](CLAUDE.md#hard-rules) and under [Determinism rules](docs/ARCHITECTURE.md#determinism-rules).

## Documentation

| Document | What it is for |
|---|---|
| [CLAUDE.md](CLAUDE.md) | The starting point for contributors and AI agents: commands, repository map, hard rules, recipes, how to verify a change. `AGENTS.md` points to it. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the simulation, the multiplayer protocol, the server and the client work. |
| [docs/GAME_DESIGN.md](docs/GAME_DESIGN.md) | What the game is and why: pillars, ages, counters, factions, waystones, deliberate differences from the genre. |
| [docs/ROADMAP.md](docs/ROADMAP.md) | What is done, in progress and planned, known limitations and technical debt. |
| [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) | Setup, the edit and test loop, code style, testing with friends, reporting desyncs and balance problems, the pull request checklist. |
| [docs/HOSTING.md](docs/HOSTING.md) | Running a server for friends. |
| [docs/BALANCE.md](docs/BALANCE.md) | Balance method and findings. |
| [docs/DESIGN_RESEARCH.md](docs/DESIGN_RESEARCH.md) | What players value in the genre, with sources, and the recommendations the roadmap draws on. |

## What is next

Bots that wall, hold a Concord countdown and use stances; an auto-spawn battle mode; then campaigns and a map set in space, with more new mechanics from [docs/DESIGN_RESEARCH.md](docs/DESIGN_RESEARCH.md). [docs/ROADMAP.md](docs/ROADMAP.md) has the full list with sizes and the files each item touches.
