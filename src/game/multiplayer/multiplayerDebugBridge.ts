/**
 * window.__TERMINALVELOCITY_MULTIPLAYER__: where this page draws the other players, and
 * where it is itself, for the Playwright check that a peer's state reaches the scene
 * (e2e/multiplayer.spec.ts). A peer's avatar is otherwise only pixels.
 *
 * Installed only under ?dev=1, like the combat bridge, so a player never receives it.
 */
import { isDevModeRequested } from '@/game/devMode';
import type { LocalPoint } from '@/world/types';

export interface RemotePlayerSnapshot {
  id: number;
  name: string;
  visible: boolean;
  x: number;
  y: number;
  z: number;
}

export interface TerminalVelocityMultiplayerBridge {
  schemaVersion: 1;
  get(): { self: LocalPoint & { heading: number }; peers: RemotePlayerSnapshot[] };
}

declare global {
  interface Window {
    __TERMINALVELOCITY_MULTIPLAYER__?: TerminalVelocityMultiplayerBridge;
  }
}

/** Installs the bridge under ?dev=1 and returns what removes it, or null without. */
export function installMultiplayerDebugBridge(
  get: TerminalVelocityMultiplayerBridge['get'],
  target: Window = window,
  search: string = target.location.search,
): (() => void) | null {
  if (!isDevModeRequested(search)) return null;
  const bridge: TerminalVelocityMultiplayerBridge = { schemaVersion: 1, get: () => get() };
  target.__TERMINALVELOCITY_MULTIPLAYER__ = bridge;
  return () => {
    if (target.__TERMINALVELOCITY_MULTIPLAYER__ === bridge) delete target.__TERMINALVELOCITY_MULTIPLAYER__;
  };
}
