/**
 * window.__NACKA_PLACES__: the places of the current snapshot and what E would do where the
 * walker stands, for the Playwright check that a filling station is built, walked into and
 * played in (e2e/places.spec.ts).
 *
 * Installed only under ?dev=1, like the tunnel bridge, so a player never receives it.
 */
import { isDevModeRequested } from '@/game/devMode';
import type { PlaceSummary } from './placeLayer';

export interface NackaPlaceBridge {
  schemaVersion: 1;
  /** The snapshot's places, nearest the player first. */
  places(): PlaceSummary[];
  /** The prompt E answers to where the walker stands, or null. */
  prompt(): string | null;
  /** Whether the player is in a place's room. */
  inside(): boolean;
  /** The ball's stamina, now and at most. */
  stamina(): { current: number; max: number };
}

declare global {
  interface Window {
    __NACKA_PLACES__?: NackaPlaceBridge;
  }
}

interface InstallPlaceDebugBridgeOptions {
  target?: Window & { __NACKA_PLACES__?: NackaPlaceBridge };
  search?: string;
  places: NackaPlaceBridge['places'];
  prompt: NackaPlaceBridge['prompt'];
  inside: NackaPlaceBridge['inside'];
  stamina: NackaPlaceBridge['stamina'];
}

/** Installs the bridge under ?dev=1 and returns what removes it, or null without. */
export function installPlaceDebugBridge({
  target = window,
  search = target.location.search,
  places,
  prompt,
  inside,
  stamina,
}: InstallPlaceDebugBridgeOptions): (() => void) | null {
  if (!isDevModeRequested(search)) return null;
  const bridge: NackaPlaceBridge = {
    schemaVersion: 1,
    places: () => places(),
    prompt: () => prompt(),
    inside: () => inside(),
    stamina: () => stamina(),
  };
  target.__NACKA_PLACES__ = bridge;
  return () => {
    if (target.__NACKA_PLACES__ === bridge) delete target.__NACKA_PLACES__;
  };
}
