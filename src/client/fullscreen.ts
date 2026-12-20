// Full screen, from a button and from Alt+Enter.
//
// In a browser window nothing stops the mouse at the edge of the game: it goes
// on into the browser's tabs and the task bar. A page cannot hold the pointer
// inside a window, but on a full screen the pointer stops where the screen
// ends, and the last pixels there scroll the view (edge.ts). So the game
// offers the full screen where a player will find it: a button in the top bar
// of a match, one in Settings, and Alt+Enter on every screen.
//
// Esc. A browser keeps Esc for leaving a full screen that a page has asked
// for, and the game uses Esc to cancel, to deselect and to open the menu.
// Where the browser can leave the key to the page (the Keyboard Lock API:
// Chrome and Edge, on https or localhost), the game asks for it with every
// full screen: then a short press is the game's, and holding Esc leaves the
// full screen, which the browser says on the way in. Elsewhere Esc leaves the
// full screen. The browser's own full screen (F11) keeps Esc for the game
// everywhere, and a page can neither start it nor see it.

interface KeyboardLock {
  lock?: (keys?: string[]) => Promise<void>;
  unlock?: () => void;
}

const keyboard = (): KeyboardLock | undefined => (navigator as Navigator & { keyboard?: KeyboardLock }).keyboard;

/** Whether this browser lets a page go to a full screen at all. Where it does not, no button is shown. */
export function canFullscreen(): boolean {
  return typeof document !== 'undefined' && document.fullscreenEnabled === true && typeof document.documentElement.requestFullscreen === 'function';
}

/** Whether the page fills the screen because it asked to. The browser's own full screen (F11) does not count: a page cannot see it. */
export function isFullscreen(): boolean {
  return document.fullscreenElement !== null;
}

/**
 * Go to a full screen, or leave it. A browser allows the first only from a
 * click or a key press, so call this from the handler of one. The whole page
 * goes, not the game view, so the full screen lasts from the menu through the
 * lobby into the match.
 */
export function toggleFullscreen(): void {
  if (!canFullscreen()) return;
  if (isFullscreen()) {
    document.exitFullscreen().catch(() => {});
    return;
  }
  watch();
  document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}

let watching = false;

/**
 * Esc is asked for with every full screen and given back with each one that
 * ends, however it ends. Refused or not there, Esc leaves the full screen.
 */
function watch(): void {
  if (watching) return;
  watching = true;
  document.addEventListener('fullscreenchange', () => {
    const kb = keyboard();
    if (!kb) return;
    if (isFullscreen()) {
      if (kb.lock) kb.lock(['Escape']).catch(() => {});
    } else if (kb.unlock) kb.unlock();
  });
}

/** Call `fn` whenever the page enters or leaves a full screen. Returns the way to stop that. */
export function onFullscreenChange(fn: () => void): () => void {
  document.addEventListener('fullscreenchange', fn);
  return () => document.removeEventListener('fullscreenchange', fn);
}

/** What a button that calls `toggleFullscreen()` says, as things are. */
export function fullscreenLabel(): string {
  return isFullscreen() ? 'Leave full screen' : 'Full screen';
}

let installed = false;

/**
 * Alt+Enter goes to a full screen and back, on every screen of the game. Once
 * for the page (main.ts). The key is taken before anything else hears it, so
 * that it does not also send a line of chat.
 */
export function installFullscreenKey(): void {
  if (installed || !canFullscreen()) return;
  installed = true;
  window.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || (e.code !== 'Enter' && e.code !== 'NumpadEnter')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) toggleFullscreen();
  }, true);
}
