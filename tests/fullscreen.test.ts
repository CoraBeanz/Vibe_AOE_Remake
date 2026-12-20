// Full screen from a button and from Alt+Enter (src/client/fullscreen.ts). On a full screen the mouse stops
// at the edge of the screen, which a browser window cannot do for the game. The suite runs without a browser:
// the page below is the little of one that the module asks for.

import { afterEach, describe, expect, it, vi } from 'vitest';

type Listener = (e: unknown) => void;

interface Key {
  code: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
}

/** A page: what it was asked to do, in order, and the means to press a key on it or to end its full screen. */
function page(opts: { fullscreen?: boolean; keyboard?: 'yes' | 'no' | 'refuses' } = {}) {
  const asked: string[] = [];
  const onDoc = new Map<string, Listener[]>();
  const onWin: { type: string; fn: Listener; capture: boolean }[] = [];
  const fire = (type: string) => { for (const fn of onDoc.get(type) ?? []) fn({}); };
  const root = {
    requestFullscreen: () => {
      asked.push('enter');
      doc.fullscreenElement = root;
      fire('fullscreenchange');
      return Promise.resolve();
    },
  };
  const doc = {
    fullscreenEnabled: opts.fullscreen !== false,
    fullscreenElement: null as unknown,
    documentElement: root,
    exitFullscreen: () => {
      asked.push('leave');
      doc.fullscreenElement = null;
      fire('fullscreenchange');
      return Promise.resolve();
    },
    addEventListener: (type: string, fn: Listener) => { onDoc.set(type, [...(onDoc.get(type) ?? []), fn]); },
    removeEventListener: (type: string, fn: Listener) => { onDoc.set(type, (onDoc.get(type) ?? []).filter((f) => f !== fn)); },
  };
  const keyboard = {
    lock: (keys: string[]) => {
      asked.push(`lock ${keys.join(',')}`);
      return opts.keyboard === 'refuses' ? Promise.reject(new Error('refused')) : Promise.resolve();
    },
    unlock: () => { asked.push('unlock'); },
  };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', { addEventListener: (type: string, fn: Listener, capture = false) => { onWin.push({ type, fn, capture }); } });
  vi.stubGlobal('navigator', opts.keyboard === 'no' ? {} : { keyboard });
  return {
    asked,
    listeners: onWin,
    /** Press a key; says whether the page's own handlers would still hear it and whether the browser would still act on it. */
    press(k: Key): { heard: boolean; acted: boolean } {
      let heard = true;
      let acted = true;
      const e = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false, ...k, preventDefault: () => { acted = false; }, stopPropagation: () => { heard = false; } };
      for (const l of onWin) if (l.type === 'keydown') l.fn(e);
      return { heard, acted };
    },
    /** The browser ends the full screen by itself: Esc held, or another window on top. */
    browserLeaves(): void {
      doc.fullscreenElement = null;
      fire('fullscreenchange');
    },
  };
}

/** The module afresh: it remembers that it has put its listeners up. */
async function load() {
  vi.resetModules();
  return import('../src/client/fullscreen');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('full screen: the button', () => {
  it('goes to a full screen and back', async () => {
    const p = page();
    const fs = await load();
    expect(fs.canFullscreen()).toBe(true);
    expect(fs.isFullscreen()).toBe(false);
    expect(fs.fullscreenLabel()).toBe('Full screen');
    fs.toggleFullscreen();
    expect(fs.isFullscreen()).toBe(true);
    expect(fs.fullscreenLabel()).toBe('Leave full screen');
    fs.toggleFullscreen();
    expect(fs.isFullscreen()).toBe(false);
    expect(p.asked.filter((a) => a === 'enter' || a === 'leave')).toEqual(['enter', 'leave']);
  });

  it('is not there, and does nothing, where the browser has no full screen for a page', async () => {
    const p = page({ fullscreen: false });
    const fs = await load();
    expect(fs.canFullscreen()).toBe(false);
    fs.toggleFullscreen();
    fs.installFullscreenKey();
    expect(p.asked).toEqual([]);
    expect(p.listeners).toEqual([]);
  });

  it('tells whoever shows it when the screen changes, until told to stop', async () => {
    const p = page();
    const fs = await load();
    let seen = 0;
    const off = fs.onFullscreenChange(() => { seen++; });
    fs.toggleFullscreen();
    p.browserLeaves();
    expect(seen).toBe(2);
    off();
    fs.toggleFullscreen();
    expect(seen).toBe(2);
  });
});

describe('full screen: Esc stays the game\'s key where the browser allows it', () => {
  it('asks for Esc with every full screen and gives it back when one ends, however it ends', async () => {
    const p = page();
    const fs = await load();
    fs.toggleFullscreen();
    expect(p.asked).toEqual(['enter', 'lock Escape']);
    fs.toggleFullscreen();
    expect(p.asked).toEqual(['enter', 'lock Escape', 'leave', 'unlock']);
    fs.toggleFullscreen();
    p.browserLeaves();
    expect(p.asked).toEqual(['enter', 'lock Escape', 'leave', 'unlock', 'enter', 'lock Escape', 'unlock']);
  });

  it('goes to a full screen all the same where the browser has no such thing, or refuses', async () => {
    const none = page({ keyboard: 'no' });
    let fs = await load();
    fs.toggleFullscreen();
    fs.toggleFullscreen();
    expect(none.asked).toEqual(['enter', 'leave']);
    vi.unstubAllGlobals();

    const refuses = page({ keyboard: 'refuses' });
    fs = await load();
    fs.toggleFullscreen();
    // The refusal is a rejected promise: nothing may be left of it for the page to report as an error.
    await new Promise((r) => setTimeout(r, 0));
    expect(fs.isFullscreen()).toBe(true);
    expect(refuses.asked).toEqual(['enter', 'lock Escape']);
  });
});

describe('full screen: Alt+Enter', () => {
  it('goes to a full screen and back, and nothing else hears the key', async () => {
    const p = page();
    const fs = await load();
    fs.installFullscreenKey();
    fs.installFullscreenKey();
    expect(p.listeners.length).toBe(1);
    // Before anything else on the page: the chat sends its line on Enter.
    expect(p.listeners[0].capture).toBe(true);
    expect(p.press({ code: 'Enter', altKey: true })).toEqual({ heard: false, acted: false });
    expect(fs.isFullscreen()).toBe(true);
    expect(p.press({ code: 'NumpadEnter', altKey: true })).toEqual({ heard: false, acted: false });
    expect(fs.isFullscreen()).toBe(false);
  });

  it('is one switch for one press, however long the key is held', async () => {
    const p = page();
    const fs = await load();
    fs.installFullscreenKey();
    p.press({ code: 'Enter', altKey: true });
    for (let i = 0; i < 5; i++) expect(p.press({ code: 'Enter', altKey: true, repeat: true })).toEqual({ heard: false, acted: false });
    expect(fs.isFullscreen()).toBe(true);
  });

  it('leaves Enter to the chat, and every other key to whoever had it', async () => {
    const p = page();
    const fs = await load();
    fs.installFullscreenKey();
    const untouched = { heard: true, acted: true };
    expect(p.press({ code: 'Enter' })).toEqual(untouched);
    expect(p.press({ code: 'Enter', shiftKey: true })).toEqual(untouched);
    expect(p.press({ code: 'Enter', ctrlKey: true, altKey: true })).toEqual(untouched);
    expect(p.press({ code: 'Enter', metaKey: true, altKey: true })).toEqual(untouched);
    expect(p.press({ code: 'KeyA', altKey: true })).toEqual(untouched);
    expect(p.press({ code: 'Digit1', altKey: true })).toEqual(untouched);
    expect(p.press({ code: 'Escape' })).toEqual(untouched);
    expect(fs.isFullscreen()).toBe(false);
    expect(p.asked).toEqual([]);
  });
});
