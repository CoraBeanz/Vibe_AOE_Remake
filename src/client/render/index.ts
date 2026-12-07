// The one place that says which renderer the game uses.
//
// The rest of the client imports from here and knows the view of the world
// only through the interfaces in view.ts. To try another renderer, implement
// `WorldView` and `ViewCamera` and return it from `createWorldView()`.

import type { GameState } from '../../sim';
import type { QualityProfile } from '../settings';
import type { WorldView } from './view';
import { WorldRenderer } from './world';

/** A view of `state`, drawn inside `container` at a quality level. The caller disposes it. */
export function createWorldView(container: HTMLElement, state: GameState, quality: QualityProfile): WorldView {
  return new WorldRenderer(container, state, quality);
}

export { buildingVisible } from './view';
export type { FrameInput, Ghost, PickResult, ViewCamera, WallPreview, WorldView } from './view';
