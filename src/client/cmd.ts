// The command card: what one of its 15 buttons carries, and which key
// triggers each slot. Kept apart from session.ts so the HUD and the input
// handler can use these without importing the session at run time.

export interface CmdButton {
  /** 0..14, row-major in the 5 x 3 grid. */
  slot: number;
  /** Icon key: a unit, building or tech key, or a symbol name (see icons.ts). */
  icon: string;
  title: string;
  desc: string;
  cost?: number[];
  /** Seconds to train, build or research. */
  time?: number;
  enabled: boolean;
  /** Why the button is disabled. */
  why?: string;
  /** Small number badge (queued count). */
  badge?: number;
  /** Highlighted: the mode this button starts is active right now. */
  active?: boolean;
  /** The button has armed an order that waits for a click on the map: its tooltip stays up until then, to say so. */
  armed?: boolean;
  action: (shift: boolean) => void;
}

/** Hotkey letter of each slot: the grid mirrors the left side of the keyboard. */
export const SLOT_KEYS = 'QWERTASDFGZXCVB';

/** Keepfall: the key that selects the next Forge or Guildhall with an upgrade waiting (KeyU in input.ts), as the screens name it. */
export const WORKS_KEY = 'U';

/** What the stances are called in running text (STANCE_* in src/sim/state.ts as index). */
export const STANCE_NAMES = ['aggressive', 'defensive', 'holding position'];

/** How the match ended for the person at this screen. */
export type GameResult = 'win' | 'lose' | 'draw' | 'over';
