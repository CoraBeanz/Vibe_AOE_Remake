// Edge scrolling: the mouse pushed to a side of the window moves the camera
// that way (src/client/edge.ts). The game is played in an ordinary browser
// window as often as on a full screen, and there the pointer does not stop at
// the edge: it used to pass over the three pixels that scrolled and out of the
// window, where nothing scrolled at all.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EDGE_PX, LEAVE_SLACK, edgePush, leftOver } from '../src/client/edge';

const W = 1280;
const H = 720;

describe('edge scrolling: the pointer in the window', () => {
  it('pushes from the rim and from nowhere else', () => {
    expect(edgePush(0, W)).toBe(-1);
    expect(edgePush(EDGE_PX - 1, W)).toBe(-1);
    expect(edgePush(EDGE_PX, W)).toBe(0);
    expect(edgePush(W / 2, W)).toBe(0);
    expect(edgePush(W - EDGE_PX - 1, W)).toBe(0);
    expect(edgePush(W - EDGE_PX, W)).toBe(1);
    expect(edgePush(W - 1, W)).toBe(1);
  });

  it('has a rim as wide on one side as on the other', () => {
    for (const size of [W, H, 601]) {
      let low = 0;
      let high = 0;
      for (let v = 0; v < size; v++) {
        const p = edgePush(v, size);
        if (p < 0) low++;
        else if (p > 0) high++;
      }
      expect(low).toBe(EDGE_PX);
      expect(high).toBe(EDGE_PX);
    }
  });

  it('keeps the rim clear of the HUD: no panel begins nearer to an edge of the window', () => {
    // A rim that reached under a panel would scroll the view away from under a button the player is going for.
    const css = readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8');
    const inset = (rule: string, side: string): number => {
      const body = new RegExp(`^\\.${rule} \\{([^}]*)\\}`, 'm').exec(css);
      const px = body && new RegExp(`(?:^|[ ;])${side}: (\\d+)px`).exec(body[1]);
      if (!px) throw new Error(`.${rule} has no ${side} in style.css`);
      return Number(px[1]);
    };
    for (const side of ['top', 'left', 'right']) expect(inset('hud-top', side)).toBeGreaterThanOrEqual(EDGE_PX);
    for (const side of ['bottom', 'left', 'right']) expect(inset('hud-bottom', side)).toBeGreaterThanOrEqual(EDGE_PX);
    for (const rule of ['tooltip', 'tribute']) expect(inset(rule, 'right')).toBeGreaterThanOrEqual(EDGE_PX);
    expect(inset('chat', 'left')).toBeGreaterThanOrEqual(EDGE_PX);
  });

  it('goes on pushing beyond the window, where a held button still reports the pointer', () => {
    expect(edgePush(-40, W)).toBe(-1);
    expect(edgePush(W + 40, W)).toBe(1);
  });
});

describe('edge scrolling: the pointer that has left the window', () => {
  /** The push, on both axes, of a pointer whose leave event said (x, y); null when it pushes nowhere. */
  const push = (x: number, y: number): [number, number] | null => {
    const at = leftOver(x, y, W, H);
    return at ? [edgePush(at.x, W), edgePush(at.y, H)] : null;
  };

  it('goes on pushing over the edge it was reported beyond', () => {
    expect(push(640, -6)).toEqual([0, -1]); // into the browser's tabs
    expect(push(640, H + 10)).toEqual([0, 1]); // into the task bar
    expect(push(-8, 360)).toEqual([-1, 0]);
    expect(push(W + 10, 360)).toEqual([1, 0]);
    expect(push(640, H)).toEqual([0, 1]); // the first pixel that is not the window's
    expect(push(W, 360)).toEqual([1, 0]);
  });

  it('pushes both ways over a corner', () => {
    expect(push(-3, -3)).toEqual([-1, -1]);
    expect(push(W + 3, 2)).toEqual([1, -1]);
    expect(push(3, H + 3)).toEqual([-1, 1]);
  });

  it('takes a mouse reported a little short of an edge to have crossed that edge', () => {
    expect(push(640, 10)).toEqual([0, -1]);
    expect(push(640, H - 1 - 10)).toEqual([0, 1]);
    expect(push(10, 360)).toEqual([-1, 0]);
    expect(push(W - 1 - 10, 360)).toEqual([1, 0]);
    expect(push(640, LEAVE_SLACK)).toEqual([0, -1]);
    // Nearer the top than the left: over the top, and along the left rim as well only if it was in it.
    expect(push(11, 10)).toEqual([0, -1]);
    expect(push(5, 3)).toEqual([-1, -1]);
  });

  it('stops short of the first button of the HUD', () => {
    // The minimap begins 14 pixels in and the command card 17: a pointer that a notification covers there has not left.
    expect(LEAVE_SLACK).toBeGreaterThanOrEqual(EDGE_PX);
    expect(LEAVE_SLACK).toBeLessThan(14);
    expect(push(W - 1 - 17, H - 1 - 17)).toBeNull();
    expect(push(14, H - 1 - 14)).toBeNull();
  });

  it('pushes nowhere when the pointer was lost in the middle of the window', () => {
    // Something came up under the pointer (a notification, a menu of the browser): nobody pushed it to a side.
    expect(push(640, 360)).toBeNull();
    expect(push(640, LEAVE_SLACK + 1)).toBeNull();
    expect(push(W - 2 - LEAVE_SLACK, 360)).toBeNull();
    expect(push(200, H - 2 - LEAVE_SLACK)).toBeNull();
  });
});
