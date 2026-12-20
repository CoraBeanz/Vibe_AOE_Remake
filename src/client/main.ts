// Entry point: boots the page, routes between the menus and a running game.
//
// URL parameters (for quick tests and automated play):
//   ?quick=1            start a skirmish at once, with:
//     bots=N            enemy bots (default 1); with spectate=1, bots in total
//     teams=4v4|3v3|2v2|1v1|ffa   team layout (overrides bots)
//     level=1..4        bot level (Easy..Brutal), default 2
//     map=<key>         map type key (see MAP_TYPES), default first
//     seed=N            map seed, default random
//     reveal=1          no fog of war
//     spectate=1        every seat is a bot; you only watch
//     speed=N           game speed multiplier
//     pop=N res=0..2    population cap and starting resources
//     concord=N limit=N Concord countdown and time limit in minutes (both off unless given)
//     mode=keepfall     the game mode (a key of MODES; standard unless given)
//     wilds=0           no great beast (a standard match has one unless told otherwise)
//     camps=0           no guarded camps (a standard match has them unless told otherwise)
//     heroes=1          every player leads a hero (off unless given); hero=<key> is the class of yours (see HEROES)
//   ?room=CODE          open the multiplayer lobby for that room
//   ?lab=figures        the figure lab: every unit's figure and clips, without a match (parameters: lab.ts)

import './base.css';
import './style.css';
import { HEROES, MAP_TYPES, MODES } from '../sim';
import { LocalDriver } from '../net/driver';
import type { Driver } from '../net/driver';
import { installFullscreenKey } from './fullscreen';
import {
  buildSkirmish, defaultSetup, isPreset, presetSeats, showHowTo, showMainMenu, showMessage, showSettings,
  showSkirmishSetup, SkirmishSetup,
} from './menu';
import { GameSession } from './session';
import { saveJson } from './settings';

interface DebugHandle {
  session: GameSession | null;
  driver: Driver | null;
}

declare global {
  interface Window {
    /** Handle for automated play and debugging; replaced whenever a game starts. */
    __hm: DebugHandle;
  }
}

const root = document.getElementById('app') as HTMLElement;
let session: GameSession | null = null;
window.__hm = { session: null, driver: null };

function endSession(): void {
  if (session) session.stop();
  session = null;
  window.__hm = { session: null, driver: null };
}

function startGame(driver: Driver): void {
  endSession();
  let s: GameSession;
  try {
    s = new GameSession(root, driver, {
      onExit: () => {
        session = null;
        window.__hm = { session: null, driver: null };
        if (driver.local) mainMenu();
        else multiplayer();
      },
    });
  } catch (err) {
    console.error(err);
    driver.dispose();
    showMessage(root, 'Could not start the game', webglHint(err), mainMenu);
    return;
  }
  session = s;
  window.__hm = { session: s, driver };
  s.start();
}

function webglHint(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return /webgl|context/i.test(msg)
    ? 'This browser could not create a 3D (WebGL) view. Try a current version of Chrome, Edge or Firefox, and make sure hardware acceleration is turned on.'
    : `Something went wrong while starting: ${msg}`;
}

function startSkirmish(setup: SkirmishSetup, spectate = false, level = 2, speed = 1): void {
  const { config, localPlayer, seed } = buildSkirmish(setup, spectate, level);
  saveJson('hm.lastSeed', seed);
  const driver = new LocalDriver(config, localPlayer);
  driver.speed = speed;
  startGame(driver);
}

function mainMenu(): void {
  endSession();
  showMainMenu(root, {
    skirmish: () => showSkirmishSetup(root, { onStart: (setup) => startSkirmish(setup), onBack: mainMenu }),
    multiplayer,
    howTo: () => showHowTo(root, mainMenu),
    settings: () => showSettings(root, mainMenu),
  });
}

function multiplayer(): void {
  endSession();
  // Loaded on demand: single-player never pays for the lobby and network code.
  import('./lobby')
    .then((m) => m.showMultiplayer(root, { onGame: startGame, onBack: mainMenu }))
    .catch((err) => {
      console.error(err);
      showMessage(root, 'Multiplayer is unavailable', 'The multiplayer screen could not be loaded. Check your connection and try again.', mainMenu);
    });
}

function boot(): void {
  installFullscreenKey();
  const q = new URLSearchParams(location.search);
  if (q.get('lab') === 'figures') {
    // Loaded only when asked for: the lab is a tool for whoever works on the figures, not part of the game.
    void import('./lab').then((lab) => lab.figureLab(root, q));
    return;
  }
  if (q.has('room')) {
    multiplayer();
    return;
  }
  if (q.get('quick')) {
    const setup = defaultSetup();
    const spectate = q.get('spectate') === '1';
    const level = Math.max(1, Math.min(4, Number(q.get('level')) || 2));
    const teams = q.get('teams');
    if (isPreset(teams)) setup.seats = presetSeats(teams, level, Math.max(2, Number(q.get('bots')) || 4));
    else {
      const bots = Math.max(1, Math.min(spectate ? 8 : 7, Number(q.get('bots')) || 1));
      setup.seats = presetSeats('ffa', level, spectate ? Math.max(2, bots) : bots + 1);
    }
    const map = q.get('map');
    if (map && MAP_TYPES[map]) setup.map = map;
    const seed = q.get('seed');
    if (seed && /^\d{1,10}$/.test(seed)) setup.seed = seed;
    setup.reveal = q.get('reveal') === '1';
    const pop = Number(q.get('pop'));
    if (pop >= 25 && pop <= 300) setup.popCap = pop;
    const res = q.get('res');
    if (res === '0' || res === '1' || res === '2') setup.startRes = Number(res);
    // Optional ways to end the match, in minutes (the simulation clamps them: src/sim/victory.ts).
    const concord = Number(q.get('concord'));
    if (concord > 0) setup.concord = concord;
    const limit = Number(q.get('limit'));
    if (limit > 0) setup.timeLimit = limit;
    // The quick start is always a standard match unless a mode is named.
    const mode = q.get('mode');
    setup.mode = mode && MODES[mode] ? mode : 'standard';
    setup.wilds = q.get('wilds') !== '0';
    setup.camps = q.get('camps') !== '0';
    // Heroes are off unless asked for; the first seat is yours.
    setup.heroes = q.get('heroes') === '1';
    const hero = q.get('hero');
    if (hero && HEROES[hero]) setup.seats[0].hero = hero;
    const speed = Math.max(0.25, Math.min(16, Number(q.get('speed')) || 1));
    startSkirmish(setup, spectate, level, speed);
    return;
  }
  mainMenu();
}

boot();
