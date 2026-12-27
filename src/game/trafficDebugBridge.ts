/**
 * window.__TERMINALVELOCITY_TRAFFIC__: the ambient parked cars (trafficVehicles.ts) drawn round the
 * player, for the Playwright check that the model library actually spawns cars along the
 * roads and that they are real, drivable bodies (e2e/traffic.spec.ts).
 *
 * Installed only under ?dev=1, like the tunnel and bus rider bridges, so a player never
 * receives it.
 */
import { isDevModeRequested } from '@/game/devMode';

export interface TerminalVelocityTrafficCar {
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

/** Where the seated rider's head is against the car's roof, both in metres up the car's
 * own frame: the check that a walker fits inside a car whose seat was synthesized from its
 * bounding box rather than authored. */
export interface TerminalVelocityRiderFit {
  model: string;
  /** Top of the rider's posed, skinned mesh. */
  headY: number;
  /** Top of the car's body. */
  roofY: number;
  /** Bottom of the car (its wheels). */
  floorY: number;
  /** The rider's lowest point, for a rider sunk through the floor. */
  feetY: number;
  /** The seat the rider is posed on. */
  seatY: number;
  phase: string;
}

export interface TerminalVelocityTrafficBridge {
  schemaVersion: 1;
  count(): number;
  /** Quads of tire track laid so far, by any vehicle (tireTracks.ts). */
  tracks(): number;
  list(): TerminalVelocityTrafficCar[];
  /** The boats moored round the player (boatField.ts). `board` takes their ids too. */
  boats(): TerminalVelocityTrafficCar[];
  /** Stands the player at the car's door and gets in, as E would. False if it could not. */
  board(id: string): boolean;
  /** The rider against the car they are in, or null when not in a parked car. */
  riderFit(): TerminalVelocityRiderFit | null;
}

declare global {
  interface Window {
    __TERMINALVELOCITY_TRAFFIC__?: TerminalVelocityTrafficBridge;
  }
}

interface InstallTrafficDebugBridgeOptions {
  target?: Window & { __TERMINALVELOCITY_TRAFFIC__?: TerminalVelocityTrafficBridge };
  search?: string;
  count: TerminalVelocityTrafficBridge['count'];
  list: TerminalVelocityTrafficBridge['list'];
  boats?: TerminalVelocityTrafficBridge['boats'];
  tracks?: TerminalVelocityTrafficBridge['tracks'];
  board?: TerminalVelocityTrafficBridge['board'];
  riderFit?: TerminalVelocityTrafficBridge['riderFit'];
}

/** Installs the bridge under ?dev=1 and returns what removes it, or null without. */
export function installTrafficDebugBridge({
  target = window,
  search = target.location.search,
  count,
  list,
  boats = () => [],
  tracks = () => 0,
  board = () => false,
  riderFit = () => null,
}: InstallTrafficDebugBridgeOptions): (() => void) | null {
  if (!isDevModeRequested(search)) return null;
  const bridge: TerminalVelocityTrafficBridge = {
    schemaVersion: 1,
    count: () => count(),
    tracks: () => tracks(),
    list: () => list(),
    boats: () => boats(),
    board: (id) => board(id),
    riderFit: () => riderFit(),
  };
  target.__TERMINALVELOCITY_TRAFFIC__ = bridge;
  return () => {
    if (target.__TERMINALVELOCITY_TRAFFIC__ === bridge) delete target.__TERMINALVELOCITY_TRAFFIC__;
  };
}