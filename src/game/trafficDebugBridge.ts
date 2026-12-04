/**
 * window.__NACKA_TRAFFIC__: the ambient parked cars (trafficVehicles.ts) drawn round the
 * player, for the Playwright check that the model library actually spawns cars along the
 * roads and that they are real, drivable bodies (e2e/traffic.spec.ts).
 *
 * Installed only under ?dev=1, like the tunnel and bus rider bridges, so a player never
 * receives it.
 */
import { isDevModeRequested } from '@/game/devMode';

export interface NackaTrafficCar {
  id: string;
  /** The model file it was drawn from. */
  model: string;
  x: number;
  y: number;
  z: number;
  /** atan2(dx, dz) of the way it faces. */
  heading: number;
  /** Ground speed, m/s. */
  speed: number;
  wrecked: boolean;
}

export interface NackaTrafficBridge {
  schemaVersion: 1;
  count(): number;
  list(): NackaTrafficCar[];
}

declare global {
  interface Window {
    __NACKA_TRAFFIC__?: NackaTrafficBridge;
  }
}

interface InstallTrafficDebugBridgeOptions {
  target?: Window & { __NACKA_TRAFFIC__?: NackaTrafficBridge };
  search?: string;
  count: NackaTrafficBridge['count'];
  list: NackaTrafficBridge['list'];
}

/** Installs the bridge under ?dev=1 and returns what removes it, or null without. */
export function installTrafficDebugBridge({
  target = window,
  search = target.location.search,
  count,
  list,
}: InstallTrafficDebugBridgeOptions): (() => void) | null {
  if (!isDevModeRequested(search)) return null;
  const bridge: NackaTrafficBridge = {
    schemaVersion: 1,
    count: () => count(),
    list: () => list(),
  };
  target.__NACKA_TRAFFIC__ = bridge;
  return () => {
    if (target.__NACKA_TRAFFIC__ === bridge) delete target.__NACKA_TRAFFIC__;
  };
}