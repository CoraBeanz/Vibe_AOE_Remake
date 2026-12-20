// Mouse and keyboard for a running game. Turns raw events into calls on the
// GameSession (select, order, place, hotkeys) and drives the camera.
//
// Mouse:  left = select / confirm, right = context order / cancel,
//         Ctrl + right = the attack-move in one go (amove.ts),
//         middle-drag = pan, wheel = zoom, drag = box select,
//         pushed to a side of the window = scroll that way (edge.ts).
// Keys:   see HOTKEYS in menu.ts (the How to play screen lists them all).

import { SLOT_KEYS } from './cmd';
import { edgePush, leftOver } from './edge';
import type { GameSession } from './session';
import { settings } from './settings';

const DRAG_PX = 5;
const DOUBLE_MS = 380;

export class Input {
  /** Pointer position over the game view, in CSS pixels. */
  mouseX = 0;
  mouseY = 0;

  private view: HTMLElement;
  private s: GameSession;
  private held = new Set<string>();
  private box: HTMLDivElement;
  /** Left-button press that may become a box selection. */
  private drag: { x: number; y: number; active: boolean; id: number } | null = null;
  /** Middle-button pan: the ground point that stays under the cursor. */
  private pan: { gx: number; gy: number; id: number } | null = null;
  private lastClick = { t: 0, type: '', owner: -2 };
  private lastGroup = { n: -1, t: 0 };
  /**
   * Pointer position in the window, for edge scrolling. It can lie beyond the
   * window: a pointer that left over an edge is kept there (onLeave), and a
   * held button goes on reporting one out there.
   */
  private winX = 0;
  private winY = 0;
  /** False until the pointer has been seen, and when nobody knows where it has gone. */
  private winKnown = false;
  private cursor = '';
  /** Ctrl (or Cmd) is down, as the last event of the mouse or the keyboard had it: a right click is turned round (amove.ts). */
  private ctrl = false;
  /** Pointer that is dragging out a wall line, or -1. */
  private wall = -1;
  /** What the wall line costs, beside the pointer. */
  private tip: HTMLDivElement;
  private tipText = '';
  private tipX = -1;
  private tipY = -1;

  constructor(view: HTMLElement, session: GameSession) {
    this.view = view;
    this.s = session;
    this.box = document.createElement('div');
    this.box.className = 'select-box';
    this.box.hidden = true;
    view.appendChild(this.box);
    this.tip = document.createElement('div');
    this.tip.className = 'wall-tip';
    this.tip.hidden = true;
    view.appendChild(this.tip);
    this.mouseX = view.clientWidth / 2;
    this.mouseY = view.clientHeight / 2;

    view.addEventListener('pointerdown', this.onDown);
    view.addEventListener('pointermove', this.onMove);
    view.addEventListener('pointerup', this.onUp);
    view.addEventListener('pointercancel', this.onCancel);
    view.addEventListener('wheel', this.onWheel, { passive: false });
    view.addEventListener('contextmenu', this.prevent);
    view.addEventListener('auxclick', this.prevent);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('pointermove', this.onWinMove);
    document.documentElement.addEventListener('pointerenter', this.onWinMove);
    document.documentElement.addEventListener('pointerleave', this.onLeave);
  }

  dispose(): void {
    const view = this.view;
    view.removeEventListener('pointerdown', this.onDown);
    view.removeEventListener('pointermove', this.onMove);
    view.removeEventListener('pointerup', this.onUp);
    view.removeEventListener('pointercancel', this.onCancel);
    view.removeEventListener('wheel', this.onWheel);
    view.removeEventListener('contextmenu', this.prevent);
    view.removeEventListener('auxclick', this.prevent);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointermove', this.onWinMove);
    document.documentElement.removeEventListener('pointerenter', this.onWinMove);
    document.documentElement.removeEventListener('pointerleave', this.onLeave);
    this.box.remove();
    this.tip.remove();
  }

  private prevent = (e: Event) => e.preventDefault();

  private local(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.view.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  // -------------------------------------------------------------------------
  // Pointer
  // -------------------------------------------------------------------------

  private onDown = (e: PointerEvent) => {
    const s = this.s;
    const p = this.local(e);
    this.mouseX = p.x;
    this.mouseY = p.y;
    this.ctrl = e.ctrlKey || e.metaKey;
    if (s.hud.menuOpen) return;
    if (e.button === 1) {
      e.preventDefault(); // no browser auto-scroll
      const g = s.renderer.groundAt(p.x, p.y);
      if (g) {
        this.pan = { gx: g.x, gy: g.y, id: e.pointerId };
        this.capture(e.pointerId);
      }
      return;
    }
    if (e.button === 2) {
      if (s.placing || s.targeting) {
        // Also drops a wall line that is being dragged out.
        this.wall = -1;
        s.cancelModes();
        s.hud.update();
        return;
      }
      if (s.localPlayer < 0) return;
      // An order looks past the player's own people: a click on a tree is for the tree, whoever stands behind it.
      const pick = s.renderer.pick(p.x, p.y, s.state, s.orderSees);
      if (pick) s.contextCommand(pick, e.shiftKey, e.ctrlKey || e.metaKey);
      return;
    }
    if (e.button !== 0) return;
    if (e.altKey && !s.placing && !s.targeting) {
      // Alt+click: point at this place for the team.
      const g = s.renderer.groundAt(p.x, p.y);
      if (g) s.sendSignal(g.x, g.y);
      return;
    }
    if (s.placing) {
      if (s.lineType(s.placing)) {
        // A palisade or a stone wall is dragged out: the line runs from here to where the button comes up.
        s.beginWall();
        this.wall = e.pointerId;
        this.capture(e.pointerId);
        return;
      }
      s.confirmPlacement(e.shiftKey);
      s.hud.update();
      return;
    }
    if (s.targeting) {
      const pick = s.renderer.pick(p.x, p.y, s.state, s.canSee);
      if (pick) s.confirmTarget(pick, e.shiftKey);
      s.hud.update();
      return;
    }
    this.drag = { x: p.x, y: p.y, active: false, id: e.pointerId };
    this.capture(e.pointerId);
  };

  private capture(id: number): void {
    try {
      this.view.setPointerCapture(id);
    } catch {
      // not fatal: the drag just ends if the pointer leaves the view
    }
  }

  private release(id: number): void {
    try {
      if (this.view.hasPointerCapture(id)) this.view.releasePointerCapture(id);
    } catch {
      // ignore
    }
  }

  private onMove = (e: PointerEvent) => {
    const p = this.local(e);
    this.mouseX = p.x;
    this.mouseY = p.y;
    this.ctrl = e.ctrlKey || e.metaKey;
    const d = this.drag;
    if (d && d.id === e.pointerId) {
      if (!d.active && Math.hypot(p.x - d.x, p.y - d.y) > DRAG_PX) d.active = true;
      if (d.active) this.drawBox(d.x, d.y, p.x, p.y);
    }
    const pan = this.pan;
    if (pan && pan.id === e.pointerId) {
      const g = this.s.renderer.groundAt(p.x, p.y);
      if (g) this.s.renderer.camera.shift(pan.gx - g.x, pan.gy - g.y);
    }
  };

  private onUp = (e: PointerEvent) => {
    const p = this.local(e);
    if (this.pan && this.pan.id === e.pointerId) {
      this.pan = null;
      this.release(e.pointerId);
      return;
    }
    if (this.wall === e.pointerId && e.button === 0) {
      this.wall = -1;
      this.release(e.pointerId);
      this.mouseX = p.x;
      this.mouseY = p.y;
      this.s.endWall(e.shiftKey);
      this.s.hud.update();
      return;
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId || e.button !== 0) return;
    this.drag = null;
    this.box.hidden = true;
    this.release(e.pointerId);
    const s = this.s;
    if (d.active) {
      if (s.localPlayer >= 0) s.selectBox(d.x, d.y, p.x, p.y, e.shiftKey);
      return;
    }
    this.click(p.x, p.y, e);
  };

  private onCancel = (e: PointerEvent) => {
    if (this.drag && this.drag.id === e.pointerId) {
      this.drag = null;
      this.box.hidden = true;
    }
    if (this.pan && this.pan.id === e.pointerId) this.pan = null;
    if (this.wall === e.pointerId) {
      this.wall = -1;
      this.s.wallFrom = null;
    }
  };

  private drawBox(x0: number, y0: number, x1: number, y1: number): void {
    const b = this.box;
    b.hidden = false;
    b.style.left = `${Math.min(x0, x1)}px`;
    b.style.top = `${Math.min(y0, y1)}px`;
    b.style.width = `${Math.abs(x1 - x0)}px`;
    b.style.height = `${Math.abs(y1 - y0)}px`;
  }

  /** A plain left click on the world. */
  private click(x: number, y: number, e: PointerEvent): void {
    const s = this.s;
    const pick = s.renderer.pick(x, y, s.state, s.canSee);
    if (!pick) return;
    const ent = pick.entity;
    if (ent) {
      // The event's own time, so a slow frame cannot stretch a double click apart.
      const now = e.timeStamp;
      const mine = ent.owner === s.localPlayer && s.localPlayer >= 0;
      const dbl = now - this.lastClick.t < DOUBLE_MS && this.lastClick.type === ent.type && this.lastClick.owner === ent.owner;
      this.lastClick = { t: now, type: ent.type, owner: ent.owner };
      if (mine && (dbl || e.ctrlKey || e.metaKey)) s.selectSameTypeOnScreen(ent);
      else if (e.shiftKey) {
        // Only your own things can be mixed into a selection.
        if (mine && s.selected().every((o) => o.owner === s.localPlayer)) s.toggle(ent);
      } else s.select([ent]);
      s.audio.play('select', 0.25);
      return;
    }
    this.lastClick.t = 0;
    if (pick.kind === 'res' && pick.tile !== undefined) s.inspect(pick.tile);
    else if (!e.shiftKey) s.select([]);
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const s = this.s;
    if (s.hud.menuOpen) return;
    const cam = s.renderer.camera;
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1; // lines / pages -> pixels
    const factor = Math.min(1.35, Math.max(0.74, Math.exp(e.deltaY * unit * 0.0012)));
    const before = cam.dist;
    cam.zoom(factor);
    const real = cam.dist / before;
    // Zoom toward the cursor: the ground point under it stays (roughly) in place.
    const p = this.local(e);
    const g = s.renderer.groundAt(p.x, p.y);
    if (g && real !== 1) {
      cam.tx += (g.x - cam.tx) * (1 - real);
      cam.tz += (g.y - cam.tz) * (1 - real);
      cam.clamp();
    }
  };

  private onWinMove = (e: PointerEvent) => {
    this.winX = e.clientX;
    this.winY = e.clientY;
    this.winKnown = true;
  };

  /**
   * The pointer has left the page. A mouse that went over an edge of the
   * window is still pushing that way, and the view scrolls until it comes
   * back: in a browser window nothing stops the pointer at the edge. A finger
   * or a pen that has lifted pushes nowhere.
   */
  private onLeave = (e: PointerEvent) => {
    const at = e.pointerType === 'mouse' ? leftOver(e.clientX, e.clientY, window.innerWidth, window.innerHeight) : null;
    this.winKnown = at !== null;
    if (at) {
      this.winX = at.x;
      this.winY = at.y;
    }
  };

  private onBlur = () => {
    this.held.clear();
    this.ctrl = false;
    this.s.hud.showPlayers(false);
    this.winKnown = false;
    this.drag = null;
    this.pan = null;
    this.box.hidden = true;
  };

  // -------------------------------------------------------------------------
  // Keyboard
  // -------------------------------------------------------------------------

  private typingInto(t: EventTarget | null): boolean {
    const n = t as HTMLElement | null;
    if (!n || !n.tagName) return false;
    const tag = n.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || n.isContentEditable;
  }

  private onKeyUp = (e: KeyboardEvent) => {
    this.held.delete(e.code);
    this.ctrl = e.ctrlKey || e.metaKey;
    if (e.code === 'Tab') this.s.hud.showPlayers(false);
    if ((e.code === 'AltLeft' || e.code === 'AltRight') && !this.s.hud.typing && !this.typingInto(e.target)) e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const s = this.s;
    const hud = s.hud;
    const code = e.code;
    this.ctrl = e.ctrlKey || e.metaKey;
    if (hud.typing) return;
    if (hud.menuOpen) {
      if (code === 'Escape' || code === 'F10') {
        e.preventDefault();
        hud.toggleMenu(false);
      }
      return;
    }
    if (this.typingInto(e.target)) return;
    // A bare Alt press would hand the keyboard to the browser's menu after an Alt+click or Alt+digit.
    if (code === 'AltLeft' || code === 'AltRight') {
      e.preventDefault();
      return;
    }
    const mod = e.ctrlKey || e.metaKey || e.altKey;

    // Camera keys are tracked as held; everything else acts once per press.
    if (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'ArrowUp' || code === 'ArrowDown') {
      this.held.add(code);
      e.preventDefault();
      return;
    }
    // Control groups: Ctrl/Alt+digit sets, Shift+digit adds, digit recalls.
    const digit = /^(Digit|Numpad)([1-9])$/.exec(code);
    if (digit) {
      const n = Number(digit[2]);
      e.preventDefault();
      if (e.repeat || s.localPlayer < 0) return;
      if (mod) {
        if (s.selection.size > 0) {
          s.setGroup(n);
          hud.alert(`Group ${n} set`, 'info');
          s.audio.play('click', 0.3);
        }
      } else if (e.shiftKey) {
        s.addToGroup(n);
      } else {
        const now = e.timeStamp;
        const twice = this.lastGroup.n === n && now - this.lastGroup.t < 400;
        this.lastGroup = { n, t: now };
        s.recallGroup(n, twice);
      }
      return;
    }
    if (mod) return; // leave browser shortcuts alone
    if (e.repeat) {
      if (code === 'Space' || code === 'Tab') e.preventDefault();
      return;
    }

    switch (code) {
      case 'Escape':
        e.preventDefault();
        if (s.placing || s.targeting || s.menu) {
          s.cancelModes();
          s.menu = '';
          hud.update();
        } else if (s.selection.size > 0 || s.inspectTile >= 0) s.select([]);
        else hud.toggleMenu(true);
        return;
      case 'F10':
        e.preventDefault();
        hud.toggleMenu(true);
        return;
      case 'KeyP':
      case 'Pause':
        e.preventDefault();
        s.togglePause();
        return;
      case 'Enter':
      case 'NumpadEnter':
        if (s.driver.chat) {
          e.preventDefault();
          hud.openChat(e.shiftKey);
        }
        return;
      case 'Space':
        e.preventDefault();
        s.jumpToAlert();
        return;
      case 'Tab':
        e.preventDefault();
        hud.showPlayers(true); // held: who is who
        return;
      case 'KeyO':
        // Whose side everybody is on: the map by side, or every player in their own colour again.
        e.preventDefault();
        s.toggleSideColors();
        return;
      case 'KeyH':
      case 'Home':
        e.preventDefault();
        s.selectHall();
        return;
      case 'Backquote':
        // The key left of 1, beside the groups: the hero, in a match with heroes.
        e.preventDefault();
        s.selectHero();
        return;
      case 'KeyN': {
        // The same as Alt+click, for desktops where Alt+click moves the window.
        const g = s.renderer.groundAt(this.mouseX, this.mouseY);
        if (g) s.sendSignal(g.x, g.y);
        return;
      }
      case 'Period':
        e.preventDefault();
        s.selectNextIdleVillager(e.shiftKey);
        return;
      case 'Comma':
        e.preventDefault();
        s.selectArmy();
        return;
      case 'KeyU':
        // Keepfall: the next Forge or Guildhall with an upgrade waiting (WORKS_KEY in session.ts).
        if (!s.keepfall) break;
        e.preventDefault();
        s.selectNextWork();
        return;
      case 'Delete':
        e.preventDefault();
        s.deleteSelected();
        return;
      case 'Equal':
      case 'NumpadAdd':
        s.renderer.camera.zoom(0.85);
        return;
      case 'Minus':
      case 'NumpadSubtract':
        s.renderer.camera.zoom(1.18);
        return;
    }
    // Command card grid.
    if (code.startsWith('Key') && code.length === 4) {
      const slot = SLOT_KEYS.indexOf(code[3]);
      if (slot >= 0 && s.pressSlot(slot, e.shiftKey)) e.preventDefault();
    }
  };

  // -------------------------------------------------------------------------
  // Per-frame: camera movement and cursor
  // -------------------------------------------------------------------------

  update(dt: number): void {
    const s = this.s;
    const cam = s.renderer.camera;
    let dx = 0;
    let dy = 0;
    if (this.held.has('ArrowLeft')) dx -= 1;
    if (this.held.has('ArrowRight')) dx += 1;
    if (this.held.has('ArrowUp')) dy += 1;
    if (this.held.has('ArrowDown')) dy -= 1;
    // The mouse at an edge of the window, or gone over one. Not while the view is being dragged, on the ground or on the minimap.
    if (settings.edgeScroll && this.winKnown && !this.pan && !s.minimap.dragging && !s.hud.menuOpen && document.hasFocus()) {
      dx += edgePush(this.winX, window.innerWidth);
      dy -= edgePush(this.winY, window.innerHeight);
    }
    if (dx !== 0 || dy !== 0) {
      const speed = cam.dist * 0.8 * settings.scrollSpeed * dt;
      const len = Math.hypot(dx, dy);
      cam.pan((dx / len) * speed, (dy / len) * speed);
    }
    // The cost of the wall line being placed follows the pointer.
    const text = s.placing ? s.wallText : '';
    if (text !== this.tipText) {
      this.tipText = text;
      this.tip.textContent = text;
      this.tip.hidden = text === '';
      this.tip.classList.toggle('bad', s.placeTile !== null && !s.placeTile.ok);
    }
    if (text && (this.mouseX !== this.tipX || this.mouseY !== this.tipY)) {
      this.tipX = this.mouseX;
      this.tipY = this.mouseY;
      this.tip.style.transform = `translate(${this.mouseX + 16}px, ${this.mouseY + 18}px)`;
    }
    // The crosshair is the pointer of an attack-move: one that is armed, or the one a right click would give now.
    const cursor = s.placing ? 'cell' : s.targeting || s.rightClickFights(this.ctrl) ? 'crosshair' : this.pan ? 'grabbing' : '';
    if (cursor !== this.cursor) {
      this.cursor = cursor;
      this.view.style.cursor = cursor;
    }
  }
}
