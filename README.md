# Hearthmarch

*Working title. The repository name stays `Vibe_AOE_Remake`.*

Hearthmarch is an original 3D real-time strategy game that runs in the browser. It is made in the spirit of the classic medieval "ages" strategy games: villagers and a four-resource economy, a race through four ages, armies with real counters and micro, and team games with friends. Everything in it (name, factions, maps, models, sounds) is its own. There are no art or audio files: models are built in code and sounds are synthesised.

**Status:** early but playable. Single-player against bots and hosted multiplayer both work. See [What is in the game](#what-is-in-the-game) and [What is next](#what-is-next).

## Play it

You need [Node.js](https://nodejs.org) 20 or newer.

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
| Ctrl+1…9, then 1…9 | Save and recall control groups (press twice to jump there) |
| . and , | Next idle villager / all military units |
| H or Home, Space | Jump to your Great Hall / to the last alert |
| Arrow keys, screen edges, middle-drag, mouse wheel | Move and zoom the camera |
| Delete | Destroy the selected unit or building |
| Esc, F10, P | Cancel or menu / menu / pause |
| Enter, Shift+Enter | Chat with everyone / with allies (multiplayer) |

The full guide is in the game under **How to play**.

## What is in the game

- **Economy:** villagers gather food, wood, gold and stone and carry them to drop-off buildings; houses raise the population limit; farms never run out.
- **Four ages:** Hearth, Banner, Citadel and Crown, each unlocking buildings, units and upgrades.
- **Combat with micro:** every attack has a wind-up and a reload, arrows and stones are real projectiles that can be dodged, and units earn ranks for kills. Spears beat cavalry, cavalry beats archers, archers beat slow infantry, siege beats buildings.
- **Four factions** on one shared, readable unit roster: Valemark, Thornwood Clans, Solari League and Stormriders.
- **Maps:** Highgrass Steppe (open grassland) and Gloamwood (dense forest with trails and chokepoints).
- **Waystones:** standing stones that give gold and vision to whoever holds them.
- **Bots** at four levels (Easy, Medium, Hard, Brutal). They play by the same rules and issue the same commands as a player.
- **Multiplayer:** rooms, teams, chat, pause, reconnect, spectators.

## Develop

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
- `window.__hm` in the browser console holds the running session and driver.

### Layout

| Path | What lives there |
|---|---|
| `src/sim/` | The deterministic simulation: rules, units, economy, combat, pathfinding, map generation, bots. No DOM, no Three.js. Shared by client and server. |
| `src/client/` | The browser game: Three.js renderer, HUD, input, minimap, menus, lobby, sound. |
| `src/net/` | The driver interface, the local (single-player) driver, the network driver and the wire protocol. |
| `server/` | The game server: static files, rooms, authoritative simulation, WebSocket. |
| `tests/` | Vitest suites for the simulation, regressions and networking. |
| `scripts/` | Development tools (`dev.mjs`, `bench.ts`). |
| `docs/` | Hosting guide and design research. |

### Two rules that matter most

1. **The simulation must stay deterministic.** Multiplayer is lockstep: every client and the server run the same simulation from the same commands and compare hashes. Inside `src/sim` use only `+ - * /` and `Math.sqrt`, `floor`, `round`, `ceil`, `abs`, `min`, `max`, `imul`. No `Math.random`, `Math.sin`, `Math.cos`, `Math.pow`, `Date` or anything else that can differ between machines; `src/sim/dmath.ts` has deterministic replacements. A test enforces this.
2. **Client and server must be built from the same commit.** A server and a page running different simulation code disagree every tick.

## What is next

Team-aware start positions and a third map that mixes open ground and forest, a balance pass from test play, fuller contributor documentation, and then new mechanics from [docs/DESIGN_RESEARCH.md](docs/DESIGN_RESEARCH.md): stances and patrol, walls and gates, a market and tribute, an auto-spawn battle mode, campaigns and a map set in space.
