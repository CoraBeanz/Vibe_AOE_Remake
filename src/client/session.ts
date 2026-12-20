// One running game on this machine: owns the driver (simulation), the 3D
// renderer, input, HUD and minimap, and turns player input into Commands.

import {
  AGE_NAMES, BUILDINGS, canPlace, Command, Entity, FOOD, GameState, K_BUILDING, K_UNIT, PLAYER_COLORS, Player,
  RT_NONE, SimEvent, STANCE_AGGRESSIVE, STANCE_DEFENSIVE, STANCE_HOLD, statsOf, step, techCost, TECHS, TICK_RATE,
  UNITS, Vision, canAfford,
} from '../sim';
import { buyCost, GOLD, MARKET_LOT, MARKET_MAX_LOTS, RES_NAMES, sellGain, STONE, TRIBUTE_FEE_PCT, WOOD } from '../sim';
import type { Driver } from '../net/driver';
import { fights, walkOrder } from './amove';
import { Audio, getAudio } from './audio';
import type { CmdButton, GameResult } from './cmd';
import { Hud } from './hud';
import { Input } from './input';
import { Minimap } from './minimap';
import { isFoe, orderSees } from './orders';
import { buildingVisible, createWorldView, FrameInput, Ghost, PickResult, WallPreview, WorldView } from './render';
import { WALL_MAX, wallLine } from '../sim';
import { isKeepfall, keepfallAgeDue, makesSoldiers, musterChoices, musterOf, musterPace, musterTime, openResearch, worksOf } from '../sim';
import { BEAST, beastBounty, beastLeader, isAsleep } from '../sim';
import { CAMP_PRIZE, CAMP_RETURN, GUARD, hasCamps } from '../sim';
import { hasHeroes, heroBeastXp, HEROES, heroOf, heroWait } from '../sim';
import { ALARM_RANGE, canShelter, shelteredIds, shelterRoom } from '../sim';
import { foeVillagers, SPIES, techPrice } from '../sim';
import { clock, cssColor } from './dom';
import { onSettings, QUALITY, settings, updateSettings } from './settings';
import { hasSides, paintPlayers, Relation, relationOf, SIDE_WORDS } from './sides';

export type { CmdButton, GameResult } from './cmd';
export { SLOT_KEYS } from './cmd';
import { SLOT_KEYS, WORKS_KEY } from './cmd';

/**
 * Keepfall: the keep's card slot for Raise a Keep (bottom row, key V). The soldiers a keep musters fill the
 * first two rows, and the stance of its new soldiers is on Z X C before it, as on every building that makes
 * soldiers (YARD_STANCES).
 */
const RAISE_SLOT = 13;
/** Shelter: Take shelter on a unit's card (key G), and Sound the alarm and All clear on a Great Hall's (Z and X). */
const SHELTER_SLOT = 9;
const ALARM_SLOT = 10;
const CLEAR_SLOT = 11;
/** What the screens call the great beast. */
const BEAST_NAME = UNITS.cairnback.name;
/** What the screens call the guards of a camp, one and many. */
const GUARD_NAME = UNITS[GUARD].name;
/**
 * The colours in which the world answers an order: a ring on the ground for an order on a place, a box round the
 * thing for an order on a thing. Green to go, yellow to work (gather, farm, build, repair), red to attack, blue for
 * a rally point, and a paler blue for a building that units were told to shelter in.
 */
const ORDER_MOVE = 0x7dff8a;
const ORDER_WORK = 0xffe066;
const ORDER_ATTACK = 0xff5a4d;
const ORDER_RALLY = 0x66c8ff;
const ORDER_SHELTER = 0x9fd8ff;

export interface SessionOptions {
  onExit: () => void;
}

/** A unit that fights on its own, and that an attack-move means something to: everything armed except villagers. */
function soldier(type: string): boolean {
  const def = UNITS[type];
  return def.atk > 0 && !def.canGather;
}

/** What the Attack-move button says of itself: by what a plain right click does (settings.attackMove), and once it is armed. */
const AMOVE_DESC = 'Left-click a spot: the units go there and fight every enemy they meet on the way. Quicker: hold Ctrl and right-click the spot. Settings can make every right click of your soldiers do this.';
const AMOVE_DESC_ON = 'Left-click a spot: the units go there and fight every enemy they meet on the way. Your right click does the same (see Settings): hold Ctrl with it for a plain walk that fights nothing.';
const AMOVE_ARMED = 'Now left-click where they should go, on the map or the minimap: they fight every enemy they meet on the way. Shift+click adds further points. Right click or Esc calls it off.';

/** The stance buttons of the command card: bottom row, keys Z X C. */
const STANCE_BUTTONS: { s: number; slot: number; icon: string; title: string; desc: string }[] = [
  {
    s: STANCE_AGGRESSIVE, slot: 10, icon: 'stanceAggressive', title: 'Aggressive stance',
    desc: 'The units go after every enemy they see. Units start out like this.',
  },
  {
    s: STANCE_DEFENSIVE, slot: 11, icon: 'stanceDefensive', title: 'Defensive stance',
    desc: 'The units fight what comes near, follow it a short way at most, then walk back to their post. Your orders still come first.',
  },
  {
    s: STANCE_HOLD, slot: 12, icon: 'stanceHold', title: 'Hold position',
    desc: 'The units stay where they stand and hit only what comes within reach or range. Your orders still come first.',
  },
];

/**
 * The same three buttons on a building that makes soldiers (makesSoldiers()): the stance its new soldiers
 * step out with. Same slots and keys as on the soldiers themselves.
 */
const YARD_STANCES: { title: string; desc: string }[] = [
  {
    title: 'New soldiers: aggressive',
    desc: 'Soldiers from here step out ready to go after every enemy they see, as soldiers do unless told otherwise.',
  },
  {
    title: 'New soldiers: defensive',
    desc: 'Soldiers from here step out on the defensive stance: they fight what comes near, follow it a short way at most, then walk back to their post. Those already out keep the stance they have.',
  },
  {
    title: 'New soldiers: hold position',
    desc: 'Soldiers from here step out holding position: they stay where they come to stand (at the rally point, if there is one) and hit only what comes within reach or range. Those already out keep the stance they have.',
  },
];

export class GameSession {
  readonly driver: Driver;
  readonly root: HTMLElement;
  /** The view of the world. Known here only by its interface, so that another renderer can stand in (render/view.ts). */
  readonly renderer: WorldView;
  readonly hud: Hud;
  readonly input: Input;
  readonly minimap: Minimap;
  readonly vision: Vision;
  readonly audio: Audio;
  readonly selection = new Set<number>();
  readonly ghosts = new Map<number, Ghost>();
  private groups: number[][] = [];
  /** Building type being placed, or null. */
  placing: string | null = null;
  placeTile: { tx: number; ty: number; ok: boolean; why: string } | null = null;
  /** Waiting for a target click for this command, or null. */
  targeting: 'attackMove' | 'patrol' | null = null;
  /** Open submenu: '' | 'eco' | 'mil' (villagers' build tabs) | 'tribute' (the Market's tribute panel). */
  menu = '';
  /** Resource tile shown in the selection panel (left-clicked), or -1. */
  inspectTile = -1;
  private inspectAt = { x: 0, z: 0 };
  private frameIn: FrameInput;
  private placeView = { type: '', tx: 0, ty: 0, ok: false };
  /** Tile where the line of a palisade or a stone wall began (the button is held down), or null. */
  wallFrom: { tx: number; ty: number } | null = null;
  /** The line as it would be laid now: its tiles and which of them get a segment. Reused every frame. */
  private wallView: WallPreview = { type: '', n: 0, tiles: new Int32Array(WALL_MAX * 2), ok: new Uint8Array(WALL_MAX) };
  /** What the line costs, shown beside the pointer; '' when no line is being placed. */
  wallText = '';
  /** How the match ended for this screen; null while playing. */
  result: GameResult | null = null;
  /**
   * The colour every player is drawn in on the map and the minimap, by player id: their own, or the colour of their
   * side (`bySide`). `slots` are places in `PLAYER_COLORS`, `tints` the colours themselves and `tintCss` the same
   * as CSS. Everything that shows a player's things as they are on the map reads these.
   */
  readonly slots: number[] = [];
  readonly tints: number[] = [];
  readonly tintCss: string[] = [];
  /** The list of players is held open (Tab): while it is, the map shows the other colouring. */
  peek = false;
  /** Somebody in this match has an ally, so there are sides to paint the map by. Not so in a duel or a free-for-all. */
  readonly teamed: boolean;
  /** Spectators: the player whose economy the top bar shows. */
  private watching = 0;
  private stopped = false;
  private offSettings: () => void;
  private raf = 0;
  private lastFrame = 0;
  private time = 0;
  private lastVisionTick = -100;
  private lastHud = 0;
  private lastMini = 0;
  private opts: SessionOptions;
  private lastAlert: { x: number; y: number } | null = null;
  private lastSignal = 0;
  private lastAttackAlert = -1000;
  private idleCycle = 0;
  private fpsAcc = 0;
  private fpsN = 0;
  fps = 0;

  constructor(root: HTMLElement, driver: Driver, opts: SessionOptions) {
    this.root = root;
    this.driver = driver;
    this.opts = opts;
    root.innerHTML = '';
    const view = document.createElement('div');
    view.className = 'game-view';
    root.appendChild(view);
    const state = driver.state;
    this.renderer = createWorldView(view, state, QUALITY[settings.quality]);
    this.vision = new Vision(state.map.w, state.map.h);
    this.teamed = hasSides(state.players);
    this.paint();
    this.frameIn = {
      state, alpha: 0, dt: 0, time: 0, localPlayer: driver.localPlayer, team: -1, vision: this.vision,
      selection: this.selection, ghosts: this.ghosts, placing: null, wall: null, color: 0, tints: this.tints, mark: null,
    };
    this.audio = getAudio();
    this.hud = new Hud(root, this);
    this.minimap = new Minimap(this.hud.minimapCanvas, this);
    this.input = new Input(view, this);
    const start = this.localPlayer >= 0 ? state.map.starts[this.localPlayer] : { x: state.map.w / 2, y: state.map.h / 2 };
    this.renderer.camera.jump(start.x, start.y + 2);
    if (this.localPlayer < 0) this.renderer.camera.dist = this.renderer.camera.maxDist;
    window.addEventListener('resize', this.onResize);
    this.offSettings = onSettings((s) => this.renderer.setQuality(QUALITY[s.quality]));
    if (driver.chat) driver.onChat = (from, text, color) => this.hud.chatLine(from, text, color);
    if (driver.signal) driver.onSignal = (pid, x, y) => this.showSignal(pid, x, y);
    this.updateVision(true);
    this.renderer.syncFog(this.vision);
    // Joining a match that is already decided (late spectator, reconnect).
    if (state.winner !== -1) this.showEnd(this.resultFor(state.winner));
  }

  get state(): GameState {
    return this.driver.state;
  }

  get localPlayer(): number {
    return this.driver.localPlayer;
  }

  get player(): Player | null {
    return this.localPlayer >= 0 ? this.state.players[this.localPlayer] : null;
  }

  get team(): number {
    const p = this.player;
    return p ? p.team : -1;
  }

  /**
   * Is the map painted by side right now (you, your allies, the enemy) and not every player in their own colour?
   * It is the setting, turned round for as long as Tab holds the list of players open.
   */
  get bySide(): boolean {
    return this.teamed && settings.sideColors !== this.peek;
  }

  /** What a player is to whoever sits at this screen: 'you', 'ally', 'enemy', or '' to a spectator. */
  relation(pid: number): Relation {
    return relationOf(this.state.players, this.localPlayer, pid);
  }

  /** Work out the colour every player is drawn in. Once a frame: eight players, and nothing is allocated. */
  private paint(): void {
    const slots = paintPlayers(this.slots, this.state.players, this.localPlayer, this.bySide);
    const tints = this.tints;
    for (let i = 0; i < slots.length; i++) {
      const c = PLAYER_COLORS[slots[i]];
      if (tints[i] === c) continue;
      tints[i] = c;
      this.tintCss[i] = cssColor(c);
    }
    tints.length = slots.length;
  }

  /** Paint the map by side, or every player in their own colour again. It is a setting: the next match starts the same way. */
  setSideColors(on: boolean): void {
    if (on === settings.sideColors) return;
    // Pressed while Tab shows the other colouring: that colouring is the one asked for, so it stays as it is shown.
    this.peek = false;
    updateSettings({ sideColors: on });
    this.audio.play('click', 0.3);
    this.hud.alert(
      !on ? 'Every player is in their own colour again.'
        : this.localPlayer >= 0 ? `Colours by side: you are ${SIDE_WORDS[0]}, your allies ${SIDE_WORDS[1]}, your enemies ${SIDE_WORDS[2]}.` : 'Colours by team.',
      'info',
    );
    this.hud.update();
  }

  toggleSideColors(): void {
    // Where nobody has an ally everybody else is the enemy, and one colour for them all would only hide who is who.
    if (!this.teamed) this.hud.alert('This match has no teams, so every player keeps their own colour.', 'info');
    else this.setSideColors(!settings.sideColors);
  }

  /**
   * What this screen calls a team: "Your team" for the viewer's own, a lone player by name, "The enemy team" for the
   * other one of two to somebody who plays, otherwise "Team N". `mid` is for the middle of a sentence.
   */
  teamLabel(team: number, mid = false): string {
    const playing = this.localPlayer >= 0;
    if (playing && team === this.team) return mid ? 'your team' : 'Your team';
    const members = this.state.players.filter((p) => p.team === team);
    if (members.length === 1) return members[0].name;
    // With two teams the other one needs no number: it is the enemy.
    if (playing && this.state.players.every((p) => p.team === team || p.team === this.team)) return mid ? 'the enemy team' : 'The enemy team';
    return `Team ${team + 1}`;
  }

  private onResize = () => {
    this.renderer.resize();
  };

  start(): void {
    // First evening with friends: nobody has read the manual.
    if (!this.driver.local && this.driver.chat) {
      const sides = this.teamed ? '  ·  O: colours by side' : '';
      this.hud.alert(this.localPlayer >= 0 ? `Enter: chat  ·  Shift+Enter: allies only  ·  Alt+click: signal allies  ·  hold Tab: players${sides}` : `Enter: chat  ·  hold Tab: players${sides}`, 'info');
    }
    // Asked for, but the map had no room: say so once, when the match is first shown.
    const state = this.state;
    if (hasCamps(state.config) && state.camps.length === 0) this.hud.alert('This map has no room for guarded camps, so this match has none.', 'info');
    // Keepfall: nobody finds the upgrades by looking for them, so say where they are once, at the first tick.
    if (this.keepfall && this.localPlayer >= 0 && state.tick < 5 * TICK_RATE && worksOf(state, this.localPlayer).length > 0) {
      this.hud.alert(`Research your upgrades at the ${BUILDINGS.forge.name} and the ${BUILDINGS.guildhall.name} behind your keep. They are free: press ${WORKS_KEY}.`, 'info');
    }
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
    this.offSettings();
    if (this.driver.onChat) this.driver.onChat = undefined;
    if (this.driver.onSignal) this.driver.onSignal = undefined;
    this.input.dispose();
    this.minimap.dispose();
    this.hud.dispose();
    this.renderer.dispose();
    this.driver.dispose();
  }

  exit(): void {
    this.stop();
    this.opts.onExit();
  }

  // ---------------------------------------------------------------------
  // Frame loop
  // ---------------------------------------------------------------------

  private frame = (now: number) => {
    if (this.stopped) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;
    this.fpsAcc += dt;
    this.fpsN++;
    if (this.fpsAcc >= 0.5) {
      this.fps = Math.round(this.fpsN / this.fpsAcc);
      this.fpsAcc = 0;
      this.fpsN = 0;
    }
    this.input.update(dt);
    const alpha = this.driver.update(now, this.afterStep);
    const state = this.state;
    if (state.tick - this.lastVisionTick >= 3) this.updateVision(false);
    this.updatePlacement();
    // One reused input object: nothing is allocated per frame on the way to the renderer.
    const fi = this.frameIn;
    fi.state = state;
    fi.alpha = alpha;
    fi.dt = dt;
    fi.time = this.time;
    fi.localPlayer = this.localPlayer;
    fi.team = this.team;
    this.paint();
    fi.wall = this.placing && this.placeTile && this.lineType(this.placing) ? this.wallView : null;
    if (this.placing && this.placeTile && !fi.wall) {
      const pv = this.placeView;
      pv.type = this.placing;
      pv.tx = this.placeTile.tx;
      pv.ty = this.placeTile.ty;
      pv.ok = this.placeTile.ok;
      fi.placing = pv;
    } else fi.placing = null;
    fi.color = this.player ? this.player.color : 0;
    fi.mark = this.inspectTile >= 0 ? this.inspectAt : null;
    this.renderer.frame(fi);
    if (now - this.lastHud > 100) {
      this.lastHud = now;
      this.hud.update();
    }
    if (now - this.lastMini > (this.minimap.animating ? 50 : 120)) {
      this.lastMini = now;
      this.minimap.draw();
    }
  };

  /**
   * Testing aid: run a local game ahead by `ticks` as fast as the machine
   * allows (no rendering in between). Used by automated play to reach the
   * late game quickly; it does nothing in a network game.
   */
  fastForward(ticks: number): void {
    if (!this.driver.local || this.stopped) return;
    this.quiet = true;
    for (let i = 0; i < ticks && this.state.winner === -1; i++) {
      step(this.state, []);
      this.afterStep(this.state);
    }
    this.quiet = false;
  }

  /** Set while the game is run ahead unseen: no visual effects are queued for those ticks. */
  private quiet = false;

  /** Called after every simulation tick. */
  private afterStep = (state: GameState) => {
    const events = state.events;
    if (events.length > 0) {
      this.renderer.onEvents(events, state, this.vision, !this.quiet);
      for (const ev of events) this.handleEvent(ev, state);
      this.minimap.onEvents(events);
    }
    // Belt and braces: the match is decided even if the event was missed (snapshot resync).
    if (state.winner !== -1 && !this.decided) this.showEnd(this.resultFor(state.winner));
  };

  /** True once the final result (not just our own defeat) has been shown. */
  private decided = false;

  /** Keepfall: the tick and age of the last "first to an age" that was announced (see keepfallAge()). */
  private kfAgeSaid = -1;

  /**
   * Keepfall: an age is news once, when the first player of the match gets
   * there, because everyone else follows at a known time (keepfallAgeDue()).
   * The player's own age is always told, since it comes with everything in it.
   */
  private keepfallAge(owner: number, age: number, state: GameState): void {
    const me = this.localPlayer;
    const name = AGE_NAMES[age];
    // The first of this tick's events for an age that nobody had before this tick.
    const key = state.tick * 8 + age;
    const first = state.kfAges[age - 1] === state.tick && this.kfAgeSaid !== key;
    if (first) this.kfAgeSaid = key;
    // Is that player alone ahead, or did the age come to everyone at once (the clock)?
    const ahead = first && state.players.some((q) => !q.defeated && q.age < age);
    const due = clock(Math.ceil(keepfallAgeDue(state, age - 1) / TICK_RATE));
    if (owner === me) {
      // (The age hands out the soldiers and their drills; what the Forge and the Guildhall research it only opens.)
      const open = worksOf(state, me).length > 0 ? ` New upgrades are open at your ${BUILDINGS.forge.name} and ${BUILDINGS.guildhall.name} (${WORKS_KEY}).` : '';
      this.hud.alert((ahead ? `You are first to the ${name}: its soldiers are yours alone until ${due}.` : `You have reached the ${name}: new soldiers!`) + open, 'good');
      this.audio.play('fanfare', 0.6);
    } else if (ahead) {
      this.hud.alert(`${state.players[owner].name} is first to the ${name}: everyone else has it by ${due}.`, 'info');
    } else if (first && me < 0) {
      this.hud.alert(`The ${name} has come to everyone.`, 'info');
    }
  }

  /**
   * A player's spies are out (spies.ts). Everybody is told: the team that sees more from now on, and the
   * players who are seen, who must not have to guess it.
   */
  private spiesOut(owner: number, state: GameState): void {
    const me = this.localPlayer;
    const who = state.players[owner];
    if (me < 0) {
      this.hud.alert(`${who.name} has sent out spies: ${this.teamLabel(who.team)} sees whatever its enemies see.`, 'info');
    } else if (who.team === this.team) {
      this.hud.alert(owner === me ? 'Your spies are out: your team sees whatever your enemies see.'
        : `${who.name}'s spies are out: your team sees whatever your enemies see.`, 'good');
      this.audio.play('done', 0.5);
      // (The fog follows by itself: it is worked out afresh every few ticks.)
    } else {
      const alone = this.state.players.filter((q) => q.team === who.team).length === 1;
      this.hud.alert(alone ? `${who.name} has spies among your people and sees whatever you see, for the rest of the match.`
        : `${who.name} has spies among your people: ${this.teamLabel(who.team)} sees whatever you see, for the rest of the match.`, 'bad');
      this.audio.play('alarm', 0.5);
    }
  }

  private resultFor(winner: number): GameResult {
    if (winner === -2) return 'draw';
    if (this.localPlayer < 0) return 'over';
    return winner === this.team ? 'win' : 'lose';
  }

  private handleEvent(ev: SimEvent, state: GameState): void {
    const me = this.localPlayer;
    switch (ev.t) {
      case 'death':
        this.selection.delete(ev.id);
        if (this.vision.isVisible(ev.x, ev.y)) this.audio.play(ev.k === K_BUILDING ? 'crash' : 'death', this.volumeAt(ev.x, ev.y));
        // Where the local player's hero fell is where Space looks next (the alert follows with the 'hero' event).
        if (ev.k === K_UNIT && ev.owner === me && me >= 0 && UNITS[ev.type]?.hero) {
          this.lastAlert = { x: ev.x, y: ev.y };
          this.minimap.ping(ev.x, ev.y);
        }
        // Keepfall: a lost keep is the one loss that can put a player out.
        if (ev.k === K_BUILDING && ev.owner === me && me >= 0 && BUILDINGS[ev.type].muster && this.keepfall) {
          const left = this.ownKeeps().length;
          this.lastAlert = { x: ev.x, y: ev.y };
          this.minimap.ping(ev.x, ev.y);
          this.hud.alert(left > 0 ? `You lost a keep! ${left} ${left === 1 ? 'keep stands' : 'keeps stand'}.` : 'You lost your last keep!', 'bad');
          this.audio.play('alarm', 0.6);
        }
        break;
      case 'attacked':
        if (ev.owner === me && state.tick - this.lastAttackAlert > 20 * 8) {
          this.lastAttackAlert = state.tick;
          this.lastAlert = { x: ev.x, y: ev.y };
          const what = ev.k !== K_BUILDING ? 'Your units are' : this.keepfall ? 'Your keep is' : 'Your settlement is';
          this.hud.alert(`${what} under attack!`, 'bad');
          this.minimap.ping(ev.x, ev.y);
          this.audio.play('alarm', 0.5);
        }
        break;
      case 'age':
        if (this.keepfall) {
          this.keepfallAge(ev.owner, ev.age, state);
        } else if (ev.owner === me) {
          this.hud.alert(`You have reached the ${AGE_NAMES[ev.age]}!`, 'good');
          this.audio.play('fanfare', 0.6);
        } else {
          this.hud.alert(`${state.players[ev.owner].name} reached the ${AGE_NAMES[ev.age]}.`, 'info');
        }
        break;
      case 'tech':
        if (ev.key === SPIES) {
          this.spiesOut(ev.owner, state);
        } else if (ev.owner === me) {
          this.hud.alert(`Research complete: ${TECHS[ev.key].name}`, 'good');
          this.audio.play('done', 0.4);
        }
        break;
      case 'built':
        if (ev.owner === me) {
          this.audio.play('done', 0.3);
          if (BUILDINGS[ev.type].muster && this.keepfall) this.hud.alert('Your new keep stands and musters soldiers.', 'good');
        }
        break;
      case 'spoils':
        // Razing a keep pays for one of your own: the player must not miss that they can raise it now.
        if (ev.player === me && state.winner === -1) {
          this.hud.alert(`Spoils: +${ev.stone} stone. Raise a keep of your own: click the stone in the top bar, or select a keep and press ${SLOT_KEYS[RAISE_SLOT]}.`, 'good');
          this.audio.play('coin', 0.6);
        }
        break;
      case 'regent':
        // The others read it in the chat, where the server says who dropped and who is back.
        if (ev.player === me && !ev.on) this.hud.alert('Welcome back. A bot held your seat while you were away: your town and army are yours again.', 'good');
        break;
      case 'trained':
        if (ev.owner === me) this.audio.play('pop', 0.25);
        break;
      case 'fire':
        if (this.vision.isVisible(ev.x, ev.y)) {
          // A hero that looses something that bursts looses a bolt of light, not a stone.
          const bolt = UNITS[ev.type]?.hero === true && UNITS[ev.type].splash > 0;
          this.audio.play(bolt ? 'bolt' : ev.type === 'catapult' ? 'thud' : 'bow', this.volumeAt(ev.x, ev.y) * 0.5);
        }
        break;
      case 'strike':
        if (this.vision.isVisible(ev.x, ev.y)) {
          // The great beast's blows land hard; a Cairnling's are smaller.
          if (UNITS[ev.type]?.wild) this.audio.play('thud', this.volumeAt(ev.x, ev.y) * (ev.type === BEAST ? 0.9 : 0.5));
          else this.audio.play(ev.type === 'villager' ? 'chop' : 'clang', this.volumeAt(ev.x, ev.y) * 0.45);
        }
        break;
      case 'impact':
        if (this.vision.isVisible(ev.x, ev.y)) this.audio.play(UNITS[ev.type]?.hero ? 'burst' : 'crash', this.volumeAt(ev.x, ev.y) * 0.6);
        break;
      case 'note':
        if (ev.player === me) {
          this.hud.alert(ev.msg, 'bad');
          this.audio.play('deny', 0.4);
        }
        break;
      case 'waystone': {
        // Only what matters to this player's team: with eight players, every claim on the map would flood the screen.
        const teams = state.rt.teams;
        const spectating = me < 0;
        if (ev.owner >= 0) {
          const p = state.players[ev.owner];
          if (ev.owner === me) this.hud.alert('You claimed a Waystone.', 'good');
          else if (spectating || teams[ev.owner] === this.team) this.hud.alert(`${p.name} claimed a Waystone.`, 'info');
        } else if (ev.prev === me) {
          this.hud.alert('You lost a Waystone!', 'bad');
          const w = state.rt.byId.get(ev.id);
          if (w) {
            this.lastAlert = { x: w.x, y: w.y };
            this.minimap.ping(w.x, w.y);
          }
        } else if (ev.prev >= 0 && teams[ev.prev] === this.team && !state.players[ev.prev].defeated) {
          this.hud.alert(`${state.players[ev.prev].name} lost a Waystone.`, 'info');
        }
        break;
      }
      case 'tribute': {
        const what = RES_NAMES[ev.res].toLowerCase();
        if (ev.to === me) {
          this.hud.alert(`${state.players[ev.from].name} sent you ${ev.got} ${what}.`, 'good');
          this.audio.play('coin', 0.5);
        } else if (ev.from === me) {
          this.hud.alert(`${state.players[ev.to].name} received ${ev.got} ${what}.`, 'info');
        }
        break;
      }
      case 'concord': {
        // A Concord countdown concerns everyone: it ends the match. Each side is told in its own terms.
        const ours = me >= 0 && ev.team === this.team;
        const who = this.teamLabel(ev.team);
        const tone = ours ? 'good' : me >= 0 ? 'bad' : 'info';
        if (ev.what === 'start') {
          const mins = state.config.concord;
          this.hud.alert(ours
            ? `Your team holds most Waystones. Keep them for ${mins} minutes to win.`
            : `${who} holds most Waystones and wins in ${mins} minutes${me >= 0 ? ' unless you take one back' : ''}.`, tone);
        } else if (ev.what === 'reset') {
          this.hud.alert(`${who} no longer holds most Waystones. The countdown is off.`, ours ? 'bad' : me >= 0 ? 'good' : 'info');
        } else {
          const time = ev.what === 'five' ? 'five minutes' : 'one minute';
          this.hud.alert(ours ? `Your team wins by Concord in ${time}.` : `${who} wins by Concord in ${time}!`, tone);
        }
        this.audio.play('horn', ev.what === 'reset' ? 0.4 : 0.6);
        break;
      }
      case 'beast': {
        // The great beast concerns everyone, and nothing about it is hidden: each side is told in its own terms.
        const b = state.beast;
        const name = BEAST_NAME;
        const ours = me >= 0 && ev.team === this.team;
        const who = ev.team >= 0 ? this.teamLabel(ev.team) : '';
        const tone = ours ? 'good' : me >= 0 && ev.team >= 0 ? 'bad' : 'info';
        if (ev.what === 'hunt' || ev.what === 'off') {
          // What a team's bots are up to is news for that team (and for someone watching), not for its enemies.
          if (me >= 0 && !ours) break;
          const allies = ours ? 'Your allies' : who;
          if (ev.what === 'off') {
            this.hud.alert(ours ? `Your allies have called off their hunt for the ${name}.` : `${who} has called off its hunt for the ${name}.`, 'info');
            break;
          }
          const lead = beastLeader(state);
          this.hud.alert(lead >= 0 && lead !== ev.team
            ? `${allies} ${ours ? 'are' : 'is'} marching on the lair, where ${this.teamLabel(lead, true)} is fighting the ${name}.`
            : `${allies} ${ours ? 'are' : 'is'} gathering at the lair to go for the ${name}.`, ours ? 'good' : 'info');
        } else if (ev.what === 'wake') {
          this.hud.alert(`The ${name} is awake in its lair at the middle of the map.`, 'info');
          this.audio.play('roar', 0.7);
        } else if (ev.what === 'roused') {
          this.hud.alert(ours ? `Your team has wounded the ${name}. It fights whoever stands inside its ring.` : `${who} is fighting the ${name}!`, tone);
          this.audio.play('roar', 0.6);
        } else if (ev.what === 'whole') {
          this.hud.alert(`The ${name} is whole again: the fight so far is forgotten.`, 'info');
        } else if (ev.what === 'slain') {
          // The fall has been counted by now: what was paid is the reward of the time before.
          const before = Math.max(0, state.beast.slain - 1);
          const pay = beastBounty(before);
          const prize = `${pay} food and ${pay} gold each${hasHeroes(state.config) ? `, ${heroBeastXp(before)} experience for each of its heroes there` : ''}`;
          this.hud.alert(ours
            ? `Your team has slain the ${name}: ${prize}, and your soldiers mend out of battle until it returns.`
            : ev.team >= 0 ? `${who} has slain the ${name}: ${prize}, and its soldiers mend out of battle until it returns.`
              : `The ${name} has fallen.`, tone);
          this.audio.play(ours ? 'fanfare' : 'horn', 0.6);
        } else {
          this.hud.alert(`The ${name} is back in its lair, tougher than before and worth more.${ev.team >= 0 ? (ours ? ' Your soldiers no longer mend.' : ` ${who} no longer mends.`) : ''}`, 'info');
          this.audio.play('roar', 0.6);
        }
        if (ev.what !== 'whole') {
          this.lastAlert = { x: b.hx, y: b.hy };
          this.minimap.ping(b.hx, b.hy);
        }
        break;
      }
      case 'camp': {
        // A camp is one player's matter: told to whoever is paid, whoever has it beside their base, and someone watching.
        const camp = state.camps[ev.camp];
        if (!camp) break;
        let msg = '';
        let tone: 'good' | 'bad' | 'info' = 'info';
        if (ev.what === 'cleared') {
          const who = ev.player >= 0 ? state.players[ev.player] : undefined;
          if (me >= 0 && ev.player === me) {
            msg = `Your soldiers have cleared the ${GUARD_NAME} den: ${CAMP_PRIZE} food and ${CAMP_PRIZE} gold. Its guards will be back in ${CAMP_RETURN / 60} minutes.`;
            tone = 'good';
            this.audio.play('fanfare', 0.35);
          } else if (me >= 0 && camp.home === me && who) {
            const ally = state.rt.teams[ev.player] === this.team;
            msg = ally ? `${who.name} has cleared the den beside your base and has its hoard.`
              : `${who.name} has cleared the den beside your base and taken its hoard.`;
            tone = ally ? 'info' : 'bad';
            if (!ally) this.audio.play('horn', 0.4);
          } else if (me < 0) {
            msg = who ? `${who.name} has cleared a ${GUARD_NAME} den.` : `A ${GUARD_NAME} den has been cleared.`;
          }
        } else if (me >= 0 && camp.home === me) {
          msg = `The ${GUARD_NAME}s are back in the den beside your base, and their hoard with them.`;
        } else if (me >= 0 && camp.by === me) {
          msg = `The ${GUARD_NAME}s are back in the den you cleared, and their hoard with them.`;
        }
        if (msg) {
          this.hud.alert(msg, tone);
          this.lastAlert = { x: camp.x, y: camp.y };
          this.minimap.ping(camp.x, camp.y);
        }
        break;
      }
      case 'hero': {
        // Nothing about a hero is hidden, but not everything is news: its own player is told all of it, its
        // team and its enemies when it falls (everybody plans around that), and its team when it is back.
        const p = state.players[ev.player];
        const h = p ? p.hero : null;
        if (!p || !h) break;
        const name = UNITS[h.cls].name;
        const mine = ev.player === me;
        const ally = !mine && me >= 0 && state.rt.teams[ev.player] === this.team;
        if (ev.what === 'level') {
          if (!mine) break;
          const learned = HEROES[h.cls].skills.find((k) => k.level === ev.level);
          this.hud.alert(learned ? `Your ${name} is level ${ev.level} and has learned ${learned.name}: ${learned.desc}` : `Your ${name} is level ${ev.level}.`, 'good');
          this.audio.play('level', 0.5);
        } else if (ev.what === 'fell') {
          const wait = clock(heroWait(ev.level));
          const by = ev.by >= 0 ? state.players[ev.by] : undefined;
          if (mine) {
            this.hud.alert(`Your ${name} has fallen${by ? ` to ${by.name}` : ''}. It is back at your Great Hall in ${wait}.`, 'bad');
            this.audio.play('fallen', 0.6);
          } else if (ally || me < 0) {
            this.hud.alert(`${p.name}'s ${name} has fallen${by ? ` to ${by.name}` : ''}. It is back in ${wait}.`, ally ? 'bad' : 'info');
          } else {
            const ours = by !== undefined && state.rt.teams[ev.by] === this.team;
            this.hud.alert(`${p.name}'s ${name} has fallen${ev.by === me ? ' to you' : ours && by ? ` to ${by.name}` : ''}. It is back in ${wait}.`, 'good');
            if (ours) this.audio.play('done', 0.4);
          }
        } else if (mine || ally) {
          this.hud.alert(mine ? `Your ${name} is back beside your Great Hall.` : `${p.name}'s ${name} is back.`, mine ? 'good' : 'info');
          if (mine) {
            this.audio.play('done', 0.4);
            const e = heroOf(state, me);
            if (e) this.lastAlert = { x: e.x, y: e.y };
          }
        }
        break;
      }
      case 'sundown':
        this.hud.alert(ev.what === 'five' ? 'Five minutes left. The best score wins.' : 'One minute left. The best score wins.', 'info');
        this.audio.play('horn', 0.6);
        break;
      case 'rank':
        break;
      case 'defeat':
        this.hud.alert(ev.player === me ? 'You have been defeated.' : `${state.players[ev.player].name} has been defeated.`, ev.player === me ? 'bad' : 'info');
        // Out of the match, but it may go on for the rest of the team.
        if (ev.player === me && state.winner === -1) this.showEnd('lose');
        break;
      case 'win':
        this.showEnd(this.resultFor(ev.team));
        break;
    }
  }

  private showEnd(result: GameResult): void {
    const final = this.state.winner !== -1;
    if (this.decided || (this.result && !final)) return;
    this.decided = final;
    this.result = result;
    this.selection.clear();
    this.inspectTile = -1;
    this.cancelModes();
    this.hud.showGameOver(result);
    this.audio.play(result === 'win' ? 'fanfare' : 'alarm', 0.6);
  }

  /** Loudness of a world sound by distance from the camera target. */
  private volumeAt(x: number, y: number): number {
    const d = Math.hypot(x - this.renderer.camera.targetX, y - this.renderer.camera.targetZ);
    const reach = this.renderer.camera.distance * 0.9;
    return Math.max(0, 1 - d / reach);
  }

  private updateVision(first: boolean): void {
    const state = this.state;
    this.lastVisionTick = state.tick;
    const p = this.player;
    if (state.config.reveal || this.result || !p || p.defeated) {
      this.vision.revealAll();
    } else {
      this.vision.update(state, this.team);
    }
    // Remember enemy buildings we have seen, so they stay drawn under fog.
    const teams = state.rt.teams;
    for (const e of state.ents) {
      if (e.k !== K_BUILDING || e.dead) continue;
      if (e.owner >= 0 && teams[e.owner] === this.team) continue;
      if (!buildingVisible(this.vision, e.tx, e.ty, e.size)) continue;
      const st = statsOf(state, e);
      this.ghosts.set(e.id, {
        id: e.id, type: e.type, owner: e.owner, x: e.x, y: e.y, tx: e.tx, ty: e.ty, size: e.size, built: e.built,
        frac: e.built ? 1 : Math.min(1, e.bp / st.time),
      });
    }
    for (const [id, g] of this.ghosts) {
      const live = state.rt.byId.get(id);
      if ((!live || live.dead) && buildingVisible(this.vision, g.tx, g.ty, g.size)) this.ghosts.delete(id);
    }
    void first;
  }

  /** Can the local player currently see (or remember) this entity? */
  canSee = (e: Entity): boolean => {
    if (e.owner >= 0 && this.state.rt.teams[e.owner] === this.team) return true;
    if (e.k === K_UNIT) return this.vision.isVisible(e.x, e.y);
    return buildingVisible(this.vision, e.tx, e.ty, e.size) || this.ghosts.has(e.id);
  };

  // ---------------------------------------------------------------------
  // Selection
  // ---------------------------------------------------------------------

  selected(): Entity[] {
    const out: Entity[] = [];
    const byId = this.state.rt.byId;
    for (const id of this.selection) {
      const e = byId.get(id);
      // Someone else's unit drops out of the selection once it walks into the fog.
      if (e && !e.dead && (e.k !== K_UNIT || this.canSee(e))) out.push(e);
      else this.selection.delete(id);
    }
    return out;
  }

  /** Is this entity in view right now (not just remembered under the fog)? */
  inView(e: Entity): boolean {
    if (e.owner >= 0 && this.state.rt.teams[e.owner] === this.team) return true;
    return e.k === K_UNIT ? this.vision.isVisible(e.x, e.y) : buildingVisible(this.vision, e.tx, e.ty, e.size);
  }

  /** Own units in the selection (the ones that can take orders). */
  ownUnits(): Entity[] {
    return this.selected().filter((e) => e.k === K_UNIT && e.owner === this.localPlayer);
  }

  ownBuildings(): Entity[] {
    return this.selected().filter((e) => e.k === K_BUILDING && e.owner === this.localPlayer);
  }

  select(ents: Entity[], add = false): void {
    if (!add) this.selection.clear();
    for (const e of ents) this.selection.add(e.id);
    this.inspectTile = -1;
    this.menu = '';
    this.cancelModes();
    this.hud.update();
  }

  /** Show a resource tile's details in the selection panel. */
  inspect(tile: number): void {
    this.selection.clear();
    this.menu = '';
    this.cancelModes();
    this.inspectTile = tile;
    const w = this.state.map.w;
    this.inspectAt.x = (tile % w) + 0.5;
    this.inspectAt.z = Math.floor(tile / w) + 0.5;
    this.hud.update();
  }

  toggle(e: Entity): void {
    if (this.selection.has(e.id)) this.selection.delete(e.id);
    else this.selection.add(e.id);
    this.menu = '';
    this.hud.update();
  }

  /** Box selection: own units win; a box with no units in it takes own buildings instead. */
  selectBox(x0: number, y0: number, x1: number, y1: number, add: boolean): void {
    const units = this.renderer.unitsInRect(x0, y0, x1, y1, this.state, this.localPlayer);
    if (units.length === 0) {
      const minX = Math.min(x0, x1);
      const maxX = Math.max(x0, x1);
      const minY = Math.min(y0, y1);
      const maxY = Math.max(y0, y1);
      const buildings = this.state.ents.filter((b) => {
        if (b.k !== K_BUILDING || b.dead || b.owner !== this.localPlayer) return false;
        const p = this.renderer.project(b.x, 0.3, b.y);
        return !!p && p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
      });
      if (buildings.length > 0) {
        this.select(buildings, add);
        this.audio.play('select', 0.25);
      } else if (!add) this.select([]);
      return;
    }
    // A mixed box of soldiers and villagers selects only the soldiers.
    const mil = units.filter((u) => !UNITS[u.type].canGather);
    this.select(mil.length > 0 && mil.length < units.length ? mil : units, add);
    this.audio.play('select', 0.25);
  }

  selectSameTypeOnScreen(e: Entity): void {
    if (e.owner !== this.localPlayer) return;
    if (e.k === K_UNIT) {
      const r = this.renderer;
      const size = r.canvas.getBoundingClientRect();
      const units = r.unitsInRect(0, 0, size.width, size.height, this.state, this.localPlayer).filter((u) => u.type === e.type);
      this.select(units);
    } else {
      const all = this.state.ents.filter((b) => b.k === K_BUILDING && b.owner === this.localPlayer && b.type === e.type && !b.dead);
      const onScreen = all.filter((b) => {
        const p = this.renderer.project(b.x, 0, b.y);
        const size = this.renderer.canvas.getBoundingClientRect();
        return p && p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height;
      });
      this.select(onScreen);
    }
  }

  setGroup(n: number): void {
    this.groups[n] = [...this.selection];
  }

  /** Shift+digit: add the selection to a control group. */
  addToGroup(n: number): void {
    const set = new Set(this.groups[n] ?? []);
    for (const id of this.selection) set.add(id);
    this.groups[n] = [...set];
  }

  recallGroup(n: number, center: boolean): void {
    const ids = this.groups[n];
    if (!ids) return;
    const byId = this.state.rt.byId;
    const ents = ids.map((id) => byId.get(id)).filter((e): e is Entity => !!e && !e.dead);
    // (A unit that is sheltering in a building is off the map, not gone: it stays in its group for when it comes out.)
    const inside = new Set(shelteredIds(this.state, this.localPlayer));
    this.groups[n] = ids.filter((id) => inside.has(id) || ents.some((e) => e.id === id));
    if (ents.length === 0) return;
    this.select(ents);
    if (center) this.centerOn(ents);
  }

  centerOn(ents: Entity[]): void {
    if (ents.length === 0) return;
    let x = 0;
    let y = 0;
    for (const e of ents) { x += e.x; y += e.y; }
    this.renderer.camera.tx = x / ents.length;
    this.renderer.camera.tz = y / ents.length;
  }

  /** Alt+click (or N): point at a place for the team. In a network game it travels like allied chat. */
  sendSignal(x: number, y: number): void {
    if (!this.player) return;
    const now = performance.now();
    if (now - this.lastSignal < 350) return; // a double click is one signal
    this.lastSignal = now;
    if (this.driver.signal) this.driver.signal(x, y);
    else this.showSignal(this.localPlayer, x, y); // local game: nobody to tell, but the control can be tried
  }

  /** A signal from our team, our own included: rings on the ground and the minimap, a sound, and Space goes there. */
  private showSignal(pid: number, x: number, y: number): void {
    const from = this.state.players[pid];
    if (!from) return;
    x = Math.min(this.state.map.w, Math.max(0, x));
    y = Math.min(this.state.map.h, Math.max(0, y));
    this.renderer.addMarker(x, y, PLAYER_COLORS[from.color], 6);
    this.minimap.ping(x, y, from.color);
    this.audio.play('signal', 0.6);
    if (pid !== this.localPlayer) {
      this.lastAlert = { x, y };
      this.hud.alert(`${from.name} signals the map. Space to look.`, 'info');
    }
  }

  jumpToAlert(): void {
    if (this.lastAlert) {
      this.renderer.camera.tx = this.lastAlert.x;
      this.renderer.camera.tz = this.lastAlert.y;
    } else {
      this.centerOn(this.selected());
    }
  }

  idleVillagers(): Entity[] {
    return this.state.ents.filter(
      (e) => e.owner === this.localPlayer && e.type === 'villager' && !e.dead && !e.order && e.queue.length === 0,
    );
  }

  selectNextIdleVillager(all: boolean): void {
    const idle = this.idleVillagers();
    if (idle.length === 0) return;
    if (all) {
      this.select(idle);
      this.centerOn([idle[0]]);
      return;
    }
    const e = idle[this.idleCycle++ % idle.length];
    this.select([e]);
    this.centerOn([e]);
  }

  /**
   * Keepfall: the local player's works (the Forge and the Guildhall) that stand idle with something open to
   * research, in the order of worksOf().
   */
  idleWorks(): Entity[] {
    if (!this.keepfall || this.localPlayer < 0) return [];
    return worksOf(this.state, this.localPlayer).filter((b) => b.q.length === 0 && openResearch(this.state, b).length > 0);
  }

  /** Keepfall: how many technologies the idle works could be researching now (the number on the button in the top bar). */
  waitingResearch(): number {
    let n = 0;
    for (const b of this.idleWorks()) n += openResearch(this.state, b).length;
    return n;
  }

  /**
   * Keepfall: select the next work that has an upgrade waiting (the key U, or the button in the top bar), so
   * that its card is under the hand wherever the view is. With none waiting, the works in turn. The view
   * stays where it is: a player who is in a fight orders the upgrade and goes on. Asked again of the one
   * work that is already selected, it looks at it.
   */
  selectNextWork(): void {
    if (!this.keepfall || this.localPlayer < 0) return;
    const idle = this.idleWorks();
    const list = idle.length > 0 ? idle : worksOf(this.state, this.localPlayer);
    if (list.length === 0) return;
    const sel = this.selected();
    if (list.length === 1 && sel.length === 1 && sel[0] === list[0]) {
      this.centerOn(list);
      return;
    }
    // The one after the selected work, if a work is what is selected; otherwise the first.
    const at = sel.length === 1 ? list.indexOf(sel[0]) : -1;
    this.select([list[(at + 1) % list.length]]);
    this.audio.play('click', 0.3);
  }

  selectArmy(): void {
    const army = this.state.ents.filter(
      (e) => e.owner === this.localPlayer && e.k === K_UNIT && !e.dead && !UNITS[e.type].canGather,
    );
    if (army.length) this.select(army);
  }

  /** True in a Keepfall match (the mode cannot change during a match). */
  get keepfall(): boolean {
    return isKeepfall(this.state);
  }

  /** The local player's living keeps, finished or rising. */
  ownKeeps(): Entity[] {
    return this.state.ents.filter((e) => e.owner === this.localPlayer && e.k === K_BUILDING && !e.dead && BUILDINGS[e.type].muster === true);
  }

  /**
   * The local player's hero (the chip in the top bar, or the key left of 1): select it, and look at it if it
   * is the selection already. A hero that has fallen says when it is back.
   */
  selectHero(): void {
    const me = this.localPlayer;
    const h = me >= 0 ? this.state.players[me].hero : null;
    if (!h) return;
    const e = heroOf(this.state, me);
    if (!e) {
      const left = Math.ceil((h.due - this.state.tick) / TICK_RATE);
      this.hud.alert(`Your ${UNITS[h.cls].name} has fallen. ${left > 0 ? `It is back at your Great Hall in ${clock(left)}.` : 'It comes back as soon as you have a Great Hall.'}`, 'info');
      return;
    }
    const already = this.selection.size === 1 && this.selection.has(e.id);
    this.select([e]);
    if (already) this.centerOn([e]);
  }

  /** H or Home: the next Great Hall, or in Keepfall the next keep, which plays the hall's part there. */
  selectHall(): void {
    const halls = this.keepfall ? this.ownKeeps() : this.state.ents.filter((e) => e.owner === this.localPlayer && e.type === 'hall' && !e.dead);
    if (halls.length === 0) return;
    const already = halls.findIndex((h) => this.selection.has(h.id));
    const h = halls[(already + 1) % halls.length];
    this.select([h]);
    this.centerOn([h]);
  }

  // ---------------------------------------------------------------------
  // Commands
  // ---------------------------------------------------------------------

  send(c: Command): void {
    if (this.result || this.localPlayer < 0) return;
    // The server ignores orders while a network match is paused: say so instead of failing silently.
    if (!this.driver.local && this.driver.paused) {
      this.hud.alert('The match is paused. Press P to resume.', 'info');
      return;
    }
    this.driver.send(c);
  }

  /** Pause or resume: directly in a local game, by asking the server in a network game. */
  togglePause(): void {
    const d = this.driver;
    if (this.decided) return;
    if (d.local) d.paused = !d.paused;
    else if (d.requestPause && this.localPlayer >= 0) d.requestPause(!d.paused);
    this.hud.update();
  }

  /** True once the local player has asked to resign (the result screen words it differently). */
  resigned = false;

  resign(): void {
    if (this.result || this.localPlayer < 0) return;
    if (!this.driver.local && this.driver.paused) {
      this.hud.alert('The match is paused. Press P to resume, then resign.', 'info');
      return;
    }
    this.resigned = true;
    this.send({ t: 'resign' });
  }

  /** The player whose stockpile the top bar shows: you, or the one a spectator is watching. */
  viewPlayer(): Player | null {
    if (this.localPlayer >= 0) return this.state.players[this.localPlayer];
    return this.state.players[this.watching] ?? this.state.players[0] ?? null;
  }

  /** Spectators: watch another player and jump to their settlement. */
  watchPlayer(pid: number): void {
    const p = this.state.players[pid];
    if (!p) return;
    this.watching = pid;
    const home = this.keepfall ? 'keep' : 'hall';
    const hall = this.state.ents.find((e) => e.owner === pid && e.type === home && !e.dead);
    const at = hall ?? this.state.map.starts[pid];
    if (at) {
      this.renderer.camera.tx = at.x;
      this.renderer.camera.tz = at.y;
    }
  }

  cancelModes(): void {
    this.placing = null;
    this.placeTile = null;
    this.targeting = null;
    this.wallFrom = null;
    this.wallText = '';
  }

  /** Is `type` laid as a dragged line (a palisade or a stone wall) rather than placed one at a time? */
  lineType(type: string): boolean {
    const def = BUILDINGS[type];
    return def.wall === true && !def.gate;
  }

  /** A finished wall or palisade segment of the local player on this tile: a gate may take its place. */
  private ownSegmentAt(tx: number, ty: number): boolean {
    const { w, h } = this.state.map;
    if (tx < 0 || ty < 0 || tx >= w || ty >= h) return false;
    const e = this.state.rt.byId.get(this.state.rt.bgrid[ty * w + tx]);
    if (!e || e.dead || !e.built || e.owner !== this.localPlayer) return false;
    return BUILDINGS[e.type].wall === true && !BUILDINGS[e.type].gate;
  }

  /**
   * The line of a palisade or a stone wall from where the button went down
   * (or just the tile under the pointer) to the pointer: which tiles get a
   * segment, and what that costs. The simulation lays them in this order and
   * stops when the player cannot pay, so the preview does the same.
   */
  private updateWallLine(type: string, tx: number, ty: number): void {
    const v = this.wallView;
    const from = this.wallFrom ?? { tx, ty };
    const line = wallLine(from.tx, from.ty, tx, ty);
    const p = this.player;
    const cost = p ? this.state.rt.stats[p.id].types[type].cost : BUILDINGS[type].cost;
    let can = WALL_MAX;
    if (p) for (let r = 0; r < cost.length; r++) if (cost[r] > 0) can = Math.min(can, Math.floor(p.res[r] / cost[r]));
    let free = 0;
    let dark = false;
    v.type = type;
    v.n = line.length / 2;
    for (let i = 0; i < v.n; i++) {
      const x = line[i * 2];
      const y = line[i * 2 + 1];
      v.tiles[i * 2] = x;
      v.tiles[i * 2 + 1] = y;
      let ok = canPlace(this.state, type, x, y);
      if (ok && !this.vision.isExplored(x + 0.5, y + 0.5)) { ok = false; dark = true; }
      if (ok) free++;
      v.ok[i] = ok && free <= can ? 1 : 0;
    }
    const n = Math.min(free, can);
    const why = dark ? 'Explore that ground first' : free === 0 ? 'Cannot build there' : n === 0 ? 'Not enough resources' : '';
    this.placeTile = { tx, ty, ok: !why, why };
    let text = why;
    if (!why) {
      const parts: string[] = [];
      for (let r = 0; r < cost.length; r++) if (cost[r] > 0) parts.push(`${cost[r] * n} ${RES_NAMES[r].toLowerCase()}`);
      text = `${n} ${n === 1 ? 'segment' : 'segments'}: ${parts.join(', ')}`;
      if (n < free) text += ` (not enough for ${free})`;
    }
    this.wallText = text;
  }

  /** The button went down while a palisade or a stone wall is being placed: the line starts on this tile. */
  beginWall(): void {
    this.updatePlacement();
    if (this.placing && this.placeTile && this.lineType(this.placing)) this.wallFrom = { tx: this.placeTile.tx, ty: this.placeTile.ty };
  }

  /** The button came up: lay the line from where it went down to here (one segment for a plain click). */
  endWall(shift: boolean): void {
    const from = this.wallFrom;
    if (!from || !this.placing || !this.lineType(this.placing)) { this.wallFrom = null; return; }
    // The line as it stands at this moment, not as of the last frame.
    this.updatePlacement();
    this.wallFrom = null;
    const to = this.placeTile;
    if (!to) return;
    if (!to.ok) {
      this.hud.alert(to.why || 'Cannot build there', 'bad');
      this.audio.play('deny', 0.4);
      return;
    }
    const ids = this.ownUnits().filter((u) => UNITS[u.type].canBuild).map((u) => u.id);
    if (ids.length === 0) { this.cancelModes(); return; }
    this.send({ t: 'wall', ids, type: this.placing, x0: from.tx, y0: from.ty, x1: to.tx, y1: to.ty, q: shift });
    this.audio.play('place', 0.4);
    if (!shift) {
      this.cancelModes();
      this.menu = '';
    }
  }

  private updatePlacement(): void {
    if (!this.placing) return;
    const g = this.renderer.groundAt(this.input.mouseX, this.input.mouseY);
    if (!g) { this.placeTile = null; this.wallText = ''; return; }
    const size = BUILDINGS[this.placing].size;
    const tx = Math.round(g.x - size / 2);
    const ty = Math.round(g.y - size / 2);
    if (this.lineType(this.placing)) { this.updateWallLine(this.placing, tx, ty); return; }
    // A gate may also go where a finished wall or palisade segment of the player's own stands.
    let ok = canPlace(this.state, this.placing, tx, ty) || (BUILDINGS[this.placing].gate === true && this.ownSegmentAt(tx, ty));
    let why = ok ? '' : 'Cannot build there';
    // Must have seen the ground we are building on.
    if (ok) {
      for (let y = ty; y < ty + size && ok; y++) {
        for (let x = tx; x < tx + size; x++) if (!this.vision.isExplored(x + 0.5, y + 0.5)) { ok = false; why = 'Explore that ground first'; break; }
      }
    }
    const p = this.player;
    if (ok && p && !canAfford(p, this.state.rt.stats[p.id].types[this.placing].cost)) {
      ok = false;
      why = this.raising() ? 'Not enough stone: raze an enemy keep first' : 'Not enough resources';
    }
    this.placeTile = { tx, ty, ok, why };
  }

  /** Keepfall: whether the local player's stone pays for a keep now. */
  canRaise(): boolean {
    const p = this.player;
    return p !== null && !p.defeated && !this.result && this.keepfall && canAfford(p, this.state.rt.stats[p.id].types.keep.cost);
  }

  /** Keepfall: take a keep in hand to raise (the Raise a Keep button, or a click on the stone in the top bar). */
  startRaise(): void {
    if (this.result) return;
    if (!this.canRaise()) {
      this.hud.alert('Not enough stone: raze an enemy keep to raise one', 'bad');
      this.audio.play('deny', 0.4);
      return;
    }
    this.placing = 'keep';
    this.targeting = null;
    this.audio.play('click', 0.3);
  }

  /** Keepfall: the building in hand is a keep to raise from spoils, which needs no builder. */
  private raising(): boolean {
    return this.placing !== null && BUILDINGS[this.placing].muster === true && this.keepfall;
  }

  /** Left click while placing a building. */
  confirmPlacement(shift: boolean): void {
    if (!this.placing || !this.placeTile) return;
    if (!this.placeTile.ok) {
      this.hud.alert(this.placeTile.why || 'Cannot build there', 'bad');
      this.audio.play('deny', 0.4);
      return;
    }
    if (this.raising()) {
      this.send({ t: 'raise', tx: this.placeTile.tx, ty: this.placeTile.ty });
      this.audio.play('place', 0.4);
      if (!shift) this.cancelModes();
      return;
    }
    const ids = this.ownUnits().filter((u) => UNITS[u.type].canBuild).map((u) => u.id);
    if (ids.length === 0) { this.cancelModes(); return; }
    this.send({ t: 'build', ids, type: this.placing, tx: this.placeTile.tx, ty: this.placeTile.ty, q: shift });
    this.audio.play('place', 0.4);
    if (!shift) {
      this.cancelModes();
      this.menu = '';
    }
  }

  /** Left click (on the ground or the minimap) while a target is being chosen: attack-move or patrol. */
  confirmTarget(pick: PickResult, shift: boolean): void {
    const units = this.ownUnits();
    const ids = units.map((u) => u.id);
    if (ids.length && this.targeting === 'attackMove') {
      const e = pick.entity;
      if (e && this.foe(e)) {
        this.send({ t: 'attack', ids, id: e.id, q: shift });
        this.renderer.boxEntity(e.id, ORDER_ATTACK);
      } else {
        this.send({ t: 'move', ids, x: pick.x, y: pick.y, am: true, q: shift });
        this.renderer.addMarker(pick.x, pick.y, ORDER_ATTACK);
      }
      this.audio.play('order', 0.3);
    } else if (this.targeting === 'patrol') {
      // Villagers in the selection stay at their work: a patrol never ends by itself.
      const pids = units.filter((u) => !UNITS[u.type].canGather).map((u) => u.id);
      if (pids.length) {
        this.send({ t: 'patrol', ids: pids, x: pick.x, y: pick.y, q: shift });
        this.renderer.addMarker(pick.x, pick.y, 0x6fb7ff);
        this.audio.play('order', 0.3);
      }
    }
    // Shift keeps the mode armed for the next waypoint: of an attack-move, or of a patrol route.
    if (!shift) this.targeting = null;
  }

  /**
   * Something the local player's soldiers can be sent at: what an enemy owns (but not what cannot be harmed),
   * the great beast once it is awake, and the guards of a camp (always: anybody may fight anybody's camp).
   */
  private foe(e: Entity): boolean {
    return isFoe(this.state, this.localPlayer, e);
  }

  /**
   * What a right click can be about (orderSees() in orders.ts): the filter for the pick behind an order. It looks
   * past the player's own people, so that a click on a tree is a click on the tree whoever stands behind it.
   */
  orderSees = (e: Entity): boolean => this.canSee(e) && orderSees(this.state, this.localPlayer, e);

  /** Look at the great beast's lair. */
  lookAtLair(): void {
    const b = this.state.beast;
    if (!b.on) return;
    this.renderer.camera.tx = b.x;
    this.renderer.camera.tz = b.y;
    this.renderer.camera.clamp();
  }

  /** Look at the local player's own guarded camp, the one beside their base (nothing without one). */
  lookAtCamp(): void {
    const me = this.localPlayer;
    if (me < 0) return;
    const camp = this.state.camps.find((c) => c.home === me);
    if (!camp) return;
    this.renderer.camera.tx = camp.x;
    this.renderer.camera.tz = camp.y;
    this.renderer.camera.clamp();
  }

  /**
   * Would a right click send the selected soldiers on an attack-move? The setting says, and Ctrl (`ctrl`) held
   * with the click turns it round (amove.ts). Never without a soldier in the selection: villagers only walk.
   */
  rightClickFights(ctrl: boolean): boolean {
    if (this.localPlayer < 0 || !fights(settings.attackMove, ctrl)) return false;
    const byId = this.state.rt.byId;
    for (const id of this.selection) {
      const e = byId.get(id);
      if (e && !e.dead && e.k === K_UNIT && e.owner === this.localPlayer && soldier(e.type)) return true;
    }
    return false;
  }

  /**
   * Right click: the context-sensitive "do the obvious thing" command. With `ctrl`, or with the setting that
   * makes it the rule, soldiers that are sent to a place fight what they meet on the way: an attack-move.
   */
  contextCommand(pick: PickResult, shift: boolean, ctrl = false): void {
    const state = this.state;
    const me = this.localPlayer;
    const units = this.ownUnits();
    if (units.length > 0) {
      const ids = units.map((u) => u.id);
      const fight = this.rightClickFights(ctrl);
      const vilIds = units.filter((u) => UNITS[u.type].canGather).map((u) => u.id);
      const e = pick.entity;
      // An order on a thing boxes the thing for a moment: a ring on the ground would lie under a tree or a hall,
      // where nobody sees it. An order on bare ground keeps its ring.
      if (e && this.foe(e)) {
        this.send({ t: 'attack', ids, id: e.id, q: shift });
        this.renderer.boxEntity(e.id, ORDER_ATTACK);
        this.audio.play('order', 0.3);
        return;
      }
      // Sent at the sleeping beast, they walk up to it: say why nobody strikes.
      if (e && isAsleep(state, e)) {
        this.hud.alert(`The ${BEAST_NAME} sleeps until ${clock(Math.ceil(state.beast.due / TICK_RATE))}. Nothing can harm it before it wakes.`, 'info');
      }
      // A building of ours that gives shelter: soldiers on foot go inside, and so do villagers, unless it wants
      // mending, which is what a villager sent at a damaged building has always done (Take shelter on the
      // card, key G, sends them in whatever its state). Whoever cannot go in walks up to it.
      if (e && e.owner === me && e.k === K_BUILDING && shelterRoom(e) > 0) {
        const mend = e.hp < statsOf(state, e).hp;
        const inIds = units.filter((u) => canShelter(UNITS[u.type]) && !(mend && UNITS[u.type].canBuild)).map((u) => u.id);
        if (inIds.length > 0) {
          const mendIds = mend ? vilIds : [];
          this.send({ t: 'garrison', ids: inIds, id: e.id, q: shift });
          if (mendIds.length > 0) this.send({ t: 'assist', ids: mendIds, id: e.id, q: shift });
          this.renderer.boxEntity(e.id, ORDER_SHELTER);
          this.audio.play('order', 0.3);
          this.moveRest(ids, [...inIds, ...mendIds], pick, shift, fight);
          return;
        }
      }
      if (e && e.owner === me && e.k === K_BUILDING && vilIds.length > 0) {
        const st = statsOf(state, e);
        if (!e.built || e.hp < st.hp) {
          this.send({ t: 'assist', ids: vilIds, id: e.id, q: shift });
          this.renderer.boxEntity(e.id, ORDER_WORK);
          this.audio.play('order', 0.3);
          this.moveRest(ids, vilIds, pick, shift, fight);
          return;
        }
        if (e.type === 'farm') {
          this.send({ t: 'farm', ids: vilIds, id: e.id, q: shift });
          this.renderer.boxEntity(e.id, ORDER_WORK);
          this.audio.play('order', 0.3);
          this.moveRest(ids, vilIds, pick, shift, fight);
          return;
        }
      }
      if (pick.kind === 'res' && pick.tile !== undefined && vilIds.length > 0) {
        this.send({ t: 'gather', ids: vilIds, tile: pick.tile, q: shift });
        this.renderer.boxTile(pick.tile, ORDER_WORK);
        this.audio.play('order', 0.3);
        this.moveRest(ids, vilIds, pick, shift, fight);
        return;
      }
      this.send(walkOrder(ids, pick.x, pick.y, fight, shift));
      this.renderer.addMarker(pick.x, pick.y, fight ? ORDER_ATTACK : ORDER_MOVE);
      this.audio.play('order', 0.3);
      return;
    }
    const buildings = this.ownBuildings().filter((b) => BUILDINGS[b.type].trains || BUILDINGS[b.type].muster);
    if (buildings.length > 0) {
      const c: Command = { t: 'rally', ids: buildings.map((b) => b.id), x: pick.x, y: pick.y };
      if (pick.kind === 'res' && pick.tile !== undefined && state.map.resT[pick.tile] !== RT_NONE) c.tile = pick.tile;
      if (pick.entity && pick.entity.owner === me) c.target = pick.entity.id;
      this.send(c);
      // A rally point on a resource or on one of the player's own things: whoever steps out goes to work there.
      const t = pick.entity;
      if (c.tile !== undefined) this.renderer.boxTile(c.tile, ORDER_RALLY);
      else if (t && c.target !== undefined && t.k === K_BUILDING && (t.type === 'farm' || !t.built)) this.renderer.boxEntity(t.id, ORDER_RALLY);
      else this.renderer.addMarker(pick.x, pick.y, ORDER_RALLY);
      this.audio.play('order', 0.3);
    }
  }

  /** Non-villagers in a mixed selection just walk to the clicked spot (on an attack-move, when the click was one). */
  private moveRest(all: number[], vil: number[], pick: PickResult, shift: boolean, fight = false): void {
    if (vil.length === all.length) return;
    const set = new Set(vil);
    const rest = all.filter((id) => !set.has(id));
    if (rest.length) this.send(walkOrder(rest, pick.x, pick.y, fight, shift));
  }

  stopSelected(): void {
    const ids = this.ownUnits().map((u) => u.id);
    if (ids.length) this.send({ t: 'stop', ids });
  }

  // ---- Shelter (src/sim/shelter.ts) ----

  /** The local player's finished buildings that give shelter: the Great Halls. */
  private shelters(): Entity[] {
    return this.state.ents.filter((b) => b.owner === this.localPlayer && !b.dead && shelterRoom(b) > 0);
  }

  /**
   * Take shelter (G): every selected unit that can goes into the nearest of the player's Great Halls that has
   * room for it, whatever else it was doing.
   */
  takeShelter(shift = false): void {
    const units = this.ownUnits().filter((u) => canShelter(UNITS[u.type]));
    if (units.length === 0) return;
    const halls = this.shelters();
    if (halls.length === 0) {
      this.hud.alert(`You have no ${BUILDINGS.hall.name} to shelter in.`, 'bad');
      this.audio.play('deny', 0.4);
      return;
    }
    const sent = this.intoShelters(units, halls, 1e9, shift);
    if (sent === 0) {
      this.hud.alert(halls.length > 1 ? `Your ${BUILDINGS.hall.name}s are full.` : `Your ${BUILDINGS.hall.name} is full.`, 'bad');
      this.audio.play('deny', 0.4);
      return;
    }
    this.audio.play('order', 0.3);
  }

  /**
   * Sound the alarm at the selected Great Halls: the villagers within ALARM_RANGE of each come in, the nearest
   * first, as many as it has room for. Each goes back to its work when it is sent out again.
   */
  soundAlarm(halls: Entity[]): void {
    const vils = this.state.ents.filter((u) => u.owner === this.localPlayer && u.k === K_UNIT && !u.dead && UNITS[u.type].canGather);
    const sent = this.intoShelters(vils, halls, ALARM_RANGE, false);
    if (sent === 0) {
      const full = halls.every((h) => h.gar.length >= shelterRoom(h));
      this.hud.alert(full ? 'No room left inside.' : 'No villagers near enough to call in.', 'info');
      this.audio.play('deny', 0.4);
      return;
    }
    this.audio.play('signal', 0.6);
    this.hud.alert(`The alarm is sounded: ${sent} villager${sent === 1 ? '' : 's'} run${sent === 1 ? 's' : ''} for shelter.`, 'info');
  }

  /**
   * Send `units` into `halls`: each into the nearest hall that is within `range` of it and still has room,
   * counting those already on their way there, the units nearest to a hall first. Returns how many were sent.
   */
  private intoShelters(units: Entity[], halls: Entity[], range: number, shift: boolean): number {
    const room = new Map<number, number>();
    for (const h of halls) room.set(h.id, shelterRoom(h) - h.gar.length);
    // Whoever is walking to one already has its place.
    const picked = new Set(units.map((u) => u.id));
    for (const u of this.state.ents) {
      const o = u.order;
      if (u.owner !== this.localPlayer || u.dead || !o || o.t !== 'garrison' || picked.has(u.id)) continue;
      const left = room.get(o.id);
      if (left !== undefined) room.set(o.id, left - 1);
    }
    const pairs: { u: Entity; h: Entity; d: number }[] = [];
    for (const u of units) {
      for (const h of halls) {
        const d = Math.hypot(u.x - h.x, u.y - h.y);
        if (d <= range) pairs.push({ u, h, d });
      }
    }
    pairs.sort((a, b) => a.d - b.d || a.u.id - b.u.id);
    const going = new Map<number, number[]>();
    const done = new Set<number>();
    for (const { u, h } of pairs) {
      const left = room.get(h.id) ?? 0;
      if (done.has(u.id) || left <= 0) continue;
      done.add(u.id);
      room.set(h.id, left - 1);
      let ids = going.get(h.id);
      if (!ids) { ids = []; going.set(h.id, ids); }
      ids.push(u.id);
    }
    // (Each hall that somebody is on the way to is boxed for a moment, as for any order on a thing.)
    for (const [id, ids] of going) {
      this.send({ t: 'garrison', ids, id, q: shift });
      this.renderer.boxEntity(id, ORDER_SHELTER);
    }
    return done.size;
  }

  /** All clear: everybody inside the selected buildings comes out (`unit`: only that one). */
  sendOut(buildings: number[], unit?: number): void {
    if (buildings.length === 0) return;
    this.send(unit === undefined ? { t: 'eject', ids: buildings } : { t: 'eject', ids: buildings, unit });
    this.audio.play('click', 0.3);
  }

  /** The player's selected units that have a stance: everything armed except villagers. */
  private stanceUnits(): Entity[] {
    return this.ownUnits().filter((u) => soldier(u.type));
  }

  /** The stance (STANCE_*) every military unit in the selection shares, or -1: none selected, or they differ. */
  selectionStance(): number {
    const units = this.stanceUnits();
    if (units.length === 0) return -1;
    const stance = units[0].stance;
    for (const u of units) if (u.stance !== stance) return -1;
    return stance;
  }

  /** Set the stance (STANCE_*) of the military units in the selection. */
  setStance(stance: number): void {
    const ids = this.stanceUnits().map((u) => u.id);
    if (!ids.length) return;
    this.send({ t: 'stance', ids, s: stance });
    this.audio.play('click', 0.3);
  }

  deleteSelected(): void {
    const ids = this.selected().filter((e) => e.owner === this.localPlayer).map((e) => e.id);
    // Deleting is destructive: one entity per key press.
    if (ids.length) this.send({ t: 'delete', ids: [ids[0]] });
  }

  // ---------------------------------------------------------------------
  // Command card
  // ---------------------------------------------------------------------

  commandCard(): CmdButton[] {
    const p = this.player;
    if (!p || this.result) return [];
    const state = this.state;
    const stats = state.rt.stats[p.id];
    const out: CmdButton[] = [];
    const units = this.ownUnits();
    const buildings = this.ownBuildings();
    const need = (age: number) => (age > p.age ? `Requires the ${AGE_NAMES[age]}` : undefined);
    const afford = (cost: number[]) => (canAfford(p, cost) ? undefined : 'Not enough resources');

    if (units.length > 0) {
      const hasVil = units.some((u) => UNITS[u.type].canBuild);
      const hasMil = units.some((u) => !UNITS[u.type].canGather && UNITS[u.type].atk > 0);
      if (this.menu === 'eco' || this.menu === 'mil') {
        const tab = this.menu === 'eco' ? 0 : 1;
        let slot = 0;
        for (const key in BUILDINGS) {
          const def = BUILDINGS[key];
          if (def.menu !== tab) continue;
          const cost = stats.types[key].cost;
          const why = need(def.age) ?? afford(cost);
          out.push({
            slot: slot++, icon: key, title: `Build ${def.name}`, desc: def.desc, cost, time: stats.types[key].time,
            enabled: !why, why, active: this.placing === key,
            action: () => { this.placing = key; this.targeting = null; },
          });
        }
        out.push({ slot: 14, icon: 'back', title: 'Back', desc: '', enabled: true, action: () => { this.menu = ''; this.cancelModes(); } });
        return out;
      }
      if (hasVil) {
        out.push({ slot: 0, icon: 'buildEco', title: 'Build: Economy', desc: 'Houses, farms, drop-off buildings, Great Halls.', enabled: true, action: () => { this.menu = 'eco'; } });
        out.push({ slot: 1, icon: 'buildMil', title: 'Build: Military', desc: 'Barracks, archery yards, stables, towers and more.', enabled: true, action: () => { this.menu = 'mil'; } });
      }
      if (hasMil) {
        const marching = this.targeting === 'attackMove';
        out.push({
          slot: 5, icon: 'attackMove', title: 'Attack-move',
          desc: marching ? AMOVE_ARMED : settings.attackMove ? AMOVE_DESC_ON : AMOVE_DESC,
          enabled: true, active: marching, armed: marching,
          action: () => { this.targeting = 'attackMove'; this.placing = null; },
        });
        out.push({
          slot: 7, icon: 'patrol', title: 'Patrol',
          desc: 'Left-click a spot: the units go to and fro between here and there, fighting what they meet, until you give them another order. Hold Shift and click on for a route of more points: they walk it out and back. A Shift+click where the route began makes it a round.',
          enabled: true,
          active: this.targeting === 'patrol', armed: this.targeting === 'patrol',
          action: () => { this.targeting = 'patrol'; this.placing = null; },
        });
        // The stance in force is the lit button; none is lit when the selected units differ.
        const stance = this.selectionStance();
        for (const b of STANCE_BUTTONS) {
          out.push({ slot: b.slot, icon: b.icon, title: b.title, desc: b.desc, enabled: true, active: stance === b.s, action: () => this.setStance(b.s) });
        }
      }
      out.push({ slot: 6, icon: 'stop', title: 'Stop', desc: 'Drop everything and stand still.', enabled: true, action: () => this.stopSelected() });
      if (!this.keepfall && units.some((u) => canShelter(UNITS[u.type]))) {
        out.push({
          slot: SHELTER_SLOT, icon: 'shelter', title: 'Take shelter',
          desc: `Into your nearest ${BUILDINGS.hall.name} with room: nothing can harm a unit in there, and each one inside adds an arrow to its volley. Villagers and soldiers on foot only. A right-click on the hall does the same. A villager goes back to its work when you send it out.`,
          enabled: true, action: (shift) => this.takeShelter(shift),
        });
      }
      return out;
    }

    if (buildings.length > 0) {
      const type = buildings[0].type;
      const same = buildings.filter((b) => b.type === type);
      const def = BUILDINGS[type];
      const b0 = same[0];
      if (!same.some((b) => b.built)) return out;
      const ids = same.filter((b) => b.built).map((b) => b.id);
      if (type === 'market') return this.marketCard(out, p, ids[0]);
      if (def.muster && this.keepfall) return this.keepCard(out, p, same.filter((b) => b.built));
      const yard = makesSoldiers(type);
      if (yard) this.yardStances(out, same);
      if (def.shelter) this.shelterCard(out, same.filter((b) => b.built));
      let slot = 0;
      for (const u of def.trains ?? []) {
        const ud = UNITS[u];
        const st = stats.types[u];
        const why = need(ud.age) ?? afford(st.cost);
        let queued = 0;
        for (const b of same) for (const it of b.q) if (it.u === u) queued++;
        out.push({
          slot: slot++, icon: u, title: `Train ${st.name}`, desc: ud.desc, cost: st.cost, time: st.time, enabled: !why, why,
          badge: queued || undefined,
          action: (shift) => {
            const n = shift ? 5 : 1;
            for (let i = 0; i < n; i++) this.send({ t: 'train', ids, unit: u });
            this.audio.play('click', 0.3);
          },
        });
      }
      if (slot > 0 && slot < 5 && (def.techs?.length ?? 0) > 0 && type !== 'hall') slot = 5;
      // Only the next age-up is offered; researched techs disappear.
      const nextAge = ['age2', 'age3', 'age4'][p.age];
      for (const key of def.techs ?? []) {
        const t = TECHS[key];
        if (p.techs[key]) continue;
        // (A technology of Keepfall is on the Forge's list in every mode, and is offered in that one.)
        if (t.keepfall && !this.keepfall) continue;
        if (t.toAge !== undefined && key !== nextAge) continue;
        if (t.requires && t.requires.some((r) => !p.techs[r])) continue;
        // (The stance buttons of a building that makes soldiers keep their slots, whatever it researches.)
        if (yard && slot === STANCE_BUTTONS[0].slot) slot = STANCE_BUTTONS[STANCE_BUTTONS.length - 1].slot + 1;
        // (And so do the two shelter buttons of a building that gives shelter.)
        if (def.shelter && slot === ALARM_SLOT) slot = CLEAR_SLOT + 1;
        if (slot > 14) break;
        // (A price that follows the match, Spies: so much for every villager the enemies have right now.)
        const cost = t.perVillager ? techPrice(state, p.id, t, this.foeCount(p.id)) : techCost(t, stats.mods);
        const busy = p.researching[key];
        const why = busy ? 'Already being researched' : need(t.age) ?? afford(cost);
        out.push({
          slot: slot++, icon: key, title: t.name, desc: t.desc, cost, time: t.time, enabled: !why, why,
          action: () => {
            // Research at the selected building of this type with the shortest queue.
            const best = same.filter((b) => b.built).sort((a, b) => a.q.length - b.q.length)[0] ?? b0;
            this.send({ t: 'research', id: best.id, tech: key });
            this.audio.play('click', 0.3);
          },
        });
      }
    }
    return out;
  }

  /** The two shelter buttons of a building that gives shelter: call the villagers in, and send everybody out. */
  private shelterCard(out: CmdButton[], halls: Entity[]): void {
    const room = halls.reduce((n, h) => n + shelterRoom(h), 0);
    const inside = halls.reduce((n, h) => n + h.gar.length, 0);
    const full = inside >= room;
    out.push({
      slot: ALARM_SLOT, icon: 'alarm', title: 'Sound the alarm',
      desc: `Your villagers within ${ALARM_RANGE} tiles drop their work and run inside, the nearest first, ${BUILDINGS.hall.shelter} at most. Nothing can harm them in there, and each adds an arrow to the hall's volley. All clear sends them back to the work they left.`,
      enabled: !full, why: full ? 'No room left inside' : undefined,
      action: () => this.soundAlarm(halls),
    });
    out.push({
      slot: CLEAR_SLOT, icon: 'allClear', title: 'All clear',
      desc: 'Everybody inside comes out. A villager goes back to the work it left, or where the rally point sends it; soldiers wait beside the hall. Click one in the panel to send out only that one.',
      enabled: inside > 0, why: inside > 0 ? undefined : 'Nobody is inside', badge: inside || undefined,
      action: () => this.sendOut(halls.filter((h) => h.gar.length > 0).map((h) => h.id)),
    });
  }

  /** The villagers the local player's enemies have, counted once a tick at most (the price of Spies goes by it). */
  private foeCount(pid: number): number {
    if (this.foes.tick !== this.state.tick) {
      this.foes.tick = this.state.tick;
      this.foes.n = foeVillagers(this.state, pid);
    }
    return this.foes.n;
  }
  private foes = { tick: -1, n: 0 };

  /**
   * The stance buttons of buildings that make soldiers: the stance their new soldiers step out with. The lit
   * button is the one in force; none is lit when the selected buildings differ.
   */
  private yardStances(out: CmdButton[], yards: Entity[]): void {
    const ids = yards.map((b) => b.id);
    let stance = yards[0].stance;
    for (const b of yards) if (b.stance !== stance) stance = -1;
    for (const b of STANCE_BUTTONS) {
      out.push({
        slot: b.slot, icon: b.icon, title: YARD_STANCES[b.s].title, desc: YARD_STANCES[b.s].desc, enabled: true, active: stance === b.s,
        action: () => {
          this.send({ t: 'stance', ids, s: b.s });
          this.audio.play('click', 0.3);
        },
      });
    }
  }

  /**
   * Keepfall: the card of one or more finished keeps. Every soldier of the
   * roster keeps its own slot, in roster order, so a key always means the same
   * soldier; the ones the age does not allow yet are shown disabled. The kind
   * the keeps muster is lit. The stance of the soldiers to come is on the
   * stance buttons, and Raise a Keep sits apart on RAISE_SLOT.
   */
  private keepCard(out: CmdButton[], p: Player, keeps: Entity[]): CmdButton[] {
    const state = this.state;
    const stats = state.rt.stats[p.id];
    const can = musterChoices(state, p.id);
    const pace = musterPace(state, p.id);
    const ids = keeps.map((b) => b.id);
    let slot = 0;
    for (const u in UNITS) {
      const ud = UNITS[u];
      if (ud.canGather || ud.canBuild || ud.wild || ud.hero) continue;
      if (slot >= STANCE_BUTTONS[0].slot) break;
      const st = stats.types[u];
      const ok = can.indexOf(u) >= 0;
      const why = ok ? undefined : ud.age > p.age ? `Requires the ${AGE_NAMES[ud.age]}` : 'Cannot be mustered';
      let on = 0;
      for (const b of keeps) if (musterOf(b) === u) on++;
      const secs = musterTime(state, p.id, u) / pace;
      out.push({
        slot: slot++, icon: u, title: `Muster ${st.name}`,
        desc: `${ud.desc} Free: one arrives every ${Math.round(secs)} seconds${pace > 1 ? ', sped up by your Waystones' : ''}. Changing what a keep musters loses the work on the soldier in hand.`,
        cost: [0, 0, 0, 0], time: secs, enabled: ok, why,
        active: on > 0 && on === keeps.length,
        badge: keeps.length > 1 && on > 0 ? on : undefined,
        action: () => {
          this.send({ t: 'muster', ids, unit: u });
          this.audio.play('click', 0.3);
        },
      });
    }
    this.yardStances(out, keeps);
    const cost = stats.types.keep.cost;
    const short = canAfford(p, cost) ? undefined : 'Not enough stone: raze an enemy keep to earn it';
    out.push({
      slot: RAISE_SLOT, icon: 'keep', title: `Raise a ${stats.types.keep.name}`,
      desc: 'Click where it should stand. Nobody needs to build it: it rises by itself, musters what your first keep musters and houses soldiers of its own. Spoils from a razed enemy keep pay for it.',
      cost, time: stats.types.keep.time, enabled: !short, why: short, active: this.raising(),
      action: () => this.startRaise(),
    });
    return out;
  }

  /** The Market's card: sell on Q W E, buy on A S D (Shift: five lots), the tribute panel on Z. */
  private marketCard(out: CmdButton[], p: Player, id: number): CmdButton[] {
    const prices = this.state.market;
    const traded = [FOOD, WOOD, STONE];
    for (let i = 0; i < traded.length; i++) {
      const r = traded[i];
      const name = RES_NAMES[r].toLowerCase();
      const gain = sellGain(prices[r]);
      const cost = buyCost(prices[r]);
      const noStock = p.res[r] < MARKET_LOT ? `Not enough ${name}` : undefined;
      out.push({
        slot: i, icon: `sell${RES_NAMES[r]}`, title: `Sell ${MARKET_LOT} ${name}`,
        desc: `Pays ${gain} gold now. Every sale in the match lowers the price a little. Shift: sell ${MARKET_MAX_LOTS} lots.`,
        badge: gain, enabled: !noStock, why: noStock,
        action: (shift) => this.tradeAt(id, r, false, shift),
      });
      const noGold = p.res[GOLD] < cost ? 'Not enough gold' : undefined;
      out.push({
        slot: 5 + i, icon: `buy${RES_NAMES[r]}`, title: `Buy ${MARKET_LOT} ${name}`,
        desc: `Costs ${cost} gold now. Every purchase in the match raises the price a little. Shift: buy ${MARKET_MAX_LOTS} lots.`,
        cost: [0, 0, cost, 0], badge: cost, enabled: !noGold, why: noGold,
        action: (shift) => this.tradeAt(id, r, true, shift),
      });
    }
    const teams = this.state.rt.teams;
    const allies = this.state.players.some((q) => q.id !== p.id && teams[q.id] === teams[p.id] && !q.defeated);
    out.push({
      slot: 10, icon: 'tribute', title: 'Tribute',
      desc: `Send resources to an ally. ${TRIBUTE_FEE_PCT}% is lost on the road.`,
      enabled: allies, why: allies ? undefined : 'No ally to send to', active: this.menu === 'tribute',
      action: () => { this.menu = this.menu === 'tribute' ? '' : 'tribute'; this.audio.play('click', 0.3); },
    });
    return out;
  }

  private tradeAt(id: number, res: number, buy: boolean, shift: boolean): void {
    this.send({ t: 'trade', id, res, buy, n: shift ? MARKET_MAX_LOTS : 1 });
    this.audio.play('coin', 0.35);
  }

  pressSlot(slot: number, shift: boolean): boolean {
    const btn = this.commandCard().find((b) => b.slot === slot);
    if (!btn) return false;
    if (!btn.enabled) {
      if (btn.why) this.hud.alert(btn.why, 'bad');
      this.audio.play('deny', 0.4);
      return true;
    }
    btn.action(shift);
    this.hud.update();
    return true;
  }

  cancelQueue(buildingId: number, idx: number): void {
    this.send({ t: 'cancel', id: buildingId, idx });
  }

  /** Seconds of game time elapsed. */
  gameSeconds(): number {
    return this.state.tick / TICK_RATE;
  }

  /** Number of a player's villagers gathering each resource (default: the local player). */
  gathererCounts(pid = this.localPlayer): number[] {
    const out = [0, 0, 0, 0];
    for (const e of this.state.ents) {
      if (e.owner !== pid || e.type !== 'villager' || !e.order || e.dead) continue;
      if (e.order.t === 'gather') out[e.order.res]++;
      else if (e.order.t === 'farm') out[FOOD]++;
    }
    return out;
  }

  playerColorCss(pid: number): string {
    const c = PLAYER_COLORS[this.state.players[pid].color];
    return `#${c.toString(16).padStart(6, '0')}`;
  }
}
