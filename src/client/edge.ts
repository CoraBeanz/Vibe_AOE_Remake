// Edge scrolling: the mouse pushed to a side of the screen moves the camera
// that way. Plain arithmetic, kept apart from input.ts so that it can be
// tested without a browser (tests/edge_scroll.test.ts).
//
// On a full screen the pointer stops at the edge of the screen, and its last
// row of pixels would do. In an ordinary browser window it does not stop: it
// goes on over the edge, into the browser's tabs or the task bar, and the page
// hears no more of it. The game used to scroll only from the last three pixels
// and to stop when the pointer left, so in a window a push to the side passed
// over the three pixels and moved nothing. So two things count as a push now:
// the pointer in the rim of the window, and the pointer gone from the window
// over an edge, for as long as it stays away.

/**
 * The rim of the window that scrolls, in CSS pixels. The panels of the HUD
 * begin 8 pixels in (`.hud-top`, `.hud-bottom` in style.css), so this is the
 * strip of the game view that no panel covers, and no button lies in it.
 */
export const EDGE_PX = 8;

/**
 * How far inside the window a leaving pointer may be reported and still count
 * as gone over the nearest edge: the rim and a little more, for a position
 * that a scaled display has rounded inward. It stops short of the HUD's first
 * button (the minimap, 14 pixels in), because a page also hears that the
 * pointer has left when something comes up under it, a notification over the
 * command card or a menu of the browser, and that is no push to a side.
 */
export const LEAVE_SLACK = 12;

/**
 * Which way a pointer at `v` pushes the view along one axis of a window that
 * is `size` across: -1 toward 0, 1 toward `size`, 0 if it is not at an edge.
 * A pointer beyond the window (a held button goes on reporting it out there)
 * pushes as one at the edge.
 */
export function edgePush(v: number, size: number): number {
  if (v < EDGE_PX) return -1;
  if (v >= size - EDGE_PX) return 1;
  return 0;
}

/**
 * Where to take a mouse pointer to be that has left a window of `w` by `h`,
 * from where its leave event says it was: beyond the edge it went over, so
 * that `edgePush()` goes on pushing that way. Null when it was not near an
 * edge, which is a pointer that something has covered, not one pushed out.
 */
export function leftOver(x: number, y: number, w: number, h: number): { x: number; y: number } | null {
  // Reported outside already: that is where it is.
  if (x < 0 || y < 0 || x >= w || y >= h) return { x, y };
  const left = x;
  const right = w - 1 - x;
  const top = y;
  const bottom = h - 1 - y;
  const near = Math.min(left, right, top, bottom);
  if (near > LEAVE_SLACK) return null;
  if (near === left) return { x: -1, y };
  if (near === right) return { x: w, y };
  if (near === top) return { x, y: -1 };
  return { x, y: h };
}
