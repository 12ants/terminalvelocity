/**
 * window.__TERMINALVELOCITY_TUNNELS__: the built tunnels and the ground physics stands on in them, and
 * the track drawn round the player, for the Playwright checks that the real map's tunnels
 * are built and walkable and its rail lines drawn (e2e/tunnels.spec.ts).
 *
 * Installed only under ?dev=1, like the bus rider bridge, so a player never receives it.
 */
import { isDevModeRequested } from '@/game/devMode';

export interface TerminalVelocityTunnelTube {
  roadId: string;
  /** The middle of a tube run: its road's centreline, at the road's height. */
  x: number;
  y: number;
  z: number;
  /** The ground over it. */
  terrain: number;
  /** The road's direction there, as a heading in the runtime's forward = (sin h, cos h). */
  heading: number;
}

/** A tunnel's end: a portal (its mouth) or an end wall, at the middle of its floor. `across`
 * is the unit vector across the road there. */
export interface TerminalVelocityTunnelEnd {
  kind: 'portal' | 'end-wall';
  x: number;
  y: number;
  z: number;
  across: { x: number; z: number };
  /** The ceiling over the opening: with the roof over it, what stands over the ground at a
   * portal dug too shallow for its tube. */
  ceiling: number;
  roadId: string;
  /** A portal's: what its tube goes in under (TunnelEnd.cover). */
  cover?: 'building' | 'street' | 'hill';
  /** A rail tunnel portal's throat: how deep, and which way is in (TunnelEnd.throat). */
  throat?: { depth: number; inward: { x: number; z: number } };
}

/** The track in the scene: vertices of the bed and of the rails, how many sleepers, and how
 * far the nearest rail vertex is from the player. */
export interface TerminalVelocityTrack {
  bed: number;
  rails: number;
  sleepers: number;
  nearestRail: number;
}

/** The trains: how many cars are drawn round the player, how many run on the whole built
 * network, and the first of those, to watch it move. */
export interface TerminalVelocityTrainCar {
  runId: string;
  train: number;
  car: number;
  kind: string;
  x: number;
  y: number;
  z: number;
  /** The station its train stands at, or null while it moves. */
  atStop: string | null;
  /** atan2(dx, dz) of the way it faces. */
  yaw: number;
}

export interface TerminalVelocityTrains {
  shown: number;
  all: number;
  /** Of `all`, the cars standing at a station. */
  stopped: number;
  /** A moving car, if any moves. */
  first: TerminalVelocityTrainCar | null;
  /** A car of a train standing at a station, to board, if any stands. */
  standing: TerminalVelocityTrainCar | null;
  /** The ridden train's last car, where the rider is carried, while riding. */
  ridden: TerminalVelocityTrainCar | null;
  /** The physics bodies on cars near the player (trainBodies.ts). */
  bodies: number;
}

export interface TerminalVelocityTunnelBridge {
  schemaVersion: 1;
  tubes(): TerminalVelocityTunnelTube[];
  ends(): TerminalVelocityTunnelEnd[];
  /** The physics ground at (x, z) for a body asking from `maxHeight`. */
  groundAt(x: number, z: number, maxHeight: number): number;
  /** The terrain model alone at (x, z): what the ground is with no road dug into it. */
  terrainAt(x: number, z: number): number;
  track(): TerminalVelocityTrack;
  trains(): TerminalVelocityTrains;
  /** One car by who it is, wherever it now is, or null once it has left the built network. */
  trainCar(runId: string, train: number, car: number): TerminalVelocityTrainCar | null;
  /** Stands the walker at (x, z) on the ground under `y`, facing `heading`, so a screenshot
   * can be taken from inside a tube the free camera cannot be steered into. False when the
   * player is not on foot. */
  standIn(x: number, y: number, z: number, heading: number): boolean;
  /** Puts the camera in freecam at (x, y, z) looking along `yaw` (the freecam's: 0 looks
   * down -z) and `pitch` (negative looks down), so a script can frame a junction from the
   * air without flying there by key presses whose distance depends on the frame rate. */
  lookFrom(x: number, y: number, z: number, yaw: number, pitch: number): void;
  /** How much of the named scene object is drawn: an instanced mesh's instances, a mesh's
   * vertices, 0 for none. What a script waits on before it looks at the street layer. */
  drawn(name: string): number;
}

declare global {
  interface Window {
    __TERMINALVELOCITY_TUNNELS__?: TerminalVelocityTunnelBridge;
  }
}

interface InstallTunnelDebugBridgeOptions {
  target?: Window & { __TERMINALVELOCITY_TUNNELS__?: TerminalVelocityTunnelBridge };
  search?: string;
  tubes: TerminalVelocityTunnelBridge['tubes'];
  ends: TerminalVelocityTunnelBridge['ends'];
  groundAt: TerminalVelocityTunnelBridge['groundAt'];
  terrainAt: TerminalVelocityTunnelBridge['terrainAt'];
  track: TerminalVelocityTunnelBridge['track'];
  trains: TerminalVelocityTunnelBridge['trains'];
  trainCar: TerminalVelocityTunnelBridge['trainCar'];
  standIn: TerminalVelocityTunnelBridge['standIn'];
  lookFrom: TerminalVelocityTunnelBridge['lookFrom'];
  drawn: TerminalVelocityTunnelBridge['drawn'];
}

/** Installs the bridge under ?dev=1 and returns what removes it, or null without. */
export function installTunnelDebugBridge({
  target = window,
  search = target.location.search,
  tubes,
  ends,
  groundAt,
  terrainAt,
  track,
  trains,
  trainCar,
  standIn,
  lookFrom,
  drawn,
}: InstallTunnelDebugBridgeOptions): (() => void) | null {
  if (!isDevModeRequested(search)) return null;
  const bridge: TerminalVelocityTunnelBridge = {
    schemaVersion: 1,
    tubes: () => tubes(),
    ends: () => ends(),
    groundAt: (x, z, maxHeight) => groundAt(x, z, maxHeight),
    terrainAt: (x, z) => terrainAt(x, z),
    track: () => track(),
    trains: () => trains(),
    trainCar: (runId, train, car) => trainCar(runId, train, car),
    standIn: (x, y, z, heading) => standIn(x, y, z, heading),
    lookFrom: (x, y, z, yaw, pitch) => lookFrom(x, y, z, yaw, pitch),
    drawn: (name) => drawn(name),
  };
  target.__TERMINALVELOCITY_TUNNELS__ = bridge;
  return () => {
    if (target.__TERMINALVELOCITY_TUNNELS__ === bridge) delete target.__TERMINALVELOCITY_TUNNELS__;
  };
}
