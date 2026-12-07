// Multiplayer menu and lobby (create / join a room, pick settings, start).
// CONTRACT with main.ts: showMultiplayer() renders into `root` (replacing
// its content) and calls hooks.onGame(driver) when a match starts, or
// hooks.onBack() when the player returns to the main menu.

import type { Driver } from '../net/driver';

export interface LobbyHooks {
  /** A match is starting: the caller creates a GameSession around this driver. */
  onGame(driver: Driver): void;
  /** The player backed out to the main menu. */
  onBack(): void;
}

export function showMultiplayer(root: HTMLElement, hooks: LobbyHooks): void {
  root.innerHTML = '';
  const screen = document.createElement('div');
  screen.className = 'screen';
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.innerHTML = '<h2 class="title">Multiplayer</h2><p class="muted">Multiplayer is not wired up in this build yet.</p>';
  const back = document.createElement('button');
  back.className = 'btn';
  back.textContent = 'Back';
  back.onclick = () => hooks.onBack();
  panel.appendChild(back);
  screen.appendChild(panel);
  root.appendChild(screen);
}
