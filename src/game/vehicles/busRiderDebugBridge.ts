/**
 * Opt-in debug surface for the bus ride and the rider walking inside it, so a Playwright
 * spec can prove the pill actually moves under player input while the bus is in transit,
 * without pixel comparison. A typed, schema-versioned window.__TERMINALVELOCITY_*__ global installed
 * only when a URL flag is present, like the performance bridge, and deliberately separate
 * from it: this is bus/rider state, not a performance metric. Gated by the existing ?dev=1
 * flag (devMode.ts).
 */
import { isDevModeRequested } from '@/game/devMode';
import type { BusPhase } from './busLifecycle';
import type { PlayerMode } from '@/game/terminalVelocityRuntime';

export interface TerminalVelocityBusRiderSnapshot {
  phase: BusPhase;
  mode: PlayerMode;
  /** Bus body pose, world space. */
  bus: { x: number; z: number; rotationY: number };
  /** Pill pose, world space. `heading` is additive, so the schema version stays 1. */
  person: { x: number; z: number; heading: number };
  /** Rider's position within the bus cabin, in bus-local coordinates — what
   * clampToBusFloor bounds. Only meaningful while aboard; mirrors riderLocalOffsetRef. */
  riderLocal: { x: number; z: number };
  /** Simulated seconds since the scene mounted: fixed ticks times their length. What a
   * spec waits on instead of the wall clock, which under software WebGL runs several
   * times faster than the game does. */
  simSeconds: number;
  /** Whether the on-foot body is held inside a parked bus's shell (insideBusRef). Lets a
   * spec tell "set down outside the door" from "left standing in the aisle". Additive, so
   * the schema version stays 1. */
  insideBus: boolean;
  /** Where the rider is in the opening's seat (openingSeat.ts): 'none' once up, or on any
   * other ride. Additive, so the schema version stays 1. */
  seat: 'none' | 'seated' | 'awake' | 'rising';
  /** The camera: its mode, how many seconds into a hand-over it is, the director's last shot,
   * and where it is and looks from the rider, in the bus's axes. Additive too. */
  camera?: { mode: string; blend: number | null; shot: string; fromRider: number[]; forward: number[] };
  /** Imported-vehicle ownership and door state for the developer inspector. */
  vehicles?: {
    id: string; kind: string; position: number[]; entrances: number[][]; doors: number[]; gear: number;
    /** Metres per second, and how level it stands: 1 upright, 0 on its side. */
    speed?: number; upright?: number;
    /** The RV only: where to stand to step in, and how open its door and its hatch are, 0..1. */
    camper?: { door: number[]; entryDoor: number; hatch: number; television: boolean } | null;
  }[];
  /** The horse, once there is one: where it and the seat on its back are, and the rider's hips,
   * for a spec that asks whether he is sat on it. Additive, so the schema version stays 1. */
  horse?: {
    mode: string; gait: string; speed: number; position: number[]; heading: number; seat: number[]; hips: number[] | null;
    /** Rising or falling, m/s, in a leap; and its coat's seed. */
    vy: number | null; seed: number;
  } | null;
  /** The gulls, deer and foxes out (wildlife/wildlifeLayer.ts). */
  wildlife?: { kind: string; x: number; y: number; z: number; mood: string }[];
  /** The loose horses in the fields round about. Additive too. */
  herd?: { x: number; y: number; z: number; heading: number; speed: number; dead?: boolean }[];
  /** The CRT TV beside the newest sedan (crtTelevision/), for a spec that cannot pick it
   * out on screen: where it is, the way its screen faces on the ground plane, how level it
   * stands (1 upright, 0 on its side) and the sedan it belongs to. Additive, so the schema
   * version stays 1. */
  crtTelevision?: { position: number[]; facing: number[]; upright: number; sedanId: string } | null;
  /** The player on foot inside a camper: where in its frame, and what E would do there. */
  cabin?: { vehicleId: string; phase: string; local: number[]; heading: number; action: string | null; onRoof: boolean; station: string | null } | null;
  interaction?: { vehicleId: string; phase: string; clip: string; visible: boolean } | null;
  /** The on-foot body's ball and the stamina it climbs on (ballMotion.ts, stamina.ts), for
   * a spec that cannot see a ball on screen. Additive, so the schema version stays 1. */
  ball: {
    active: boolean;
    /** On a wall, curled up or as a walker's jump-climb: whatever is draining stamina. */
    climbing: boolean;
    /** Metres rolled since mount, signed along the way the body faces: the ball's spin. */
    rolled: number;
    /** Feet height of whichever on-foot body is out. */
    feetY: number;
    stamina: number;
    staminaMax: number;
    /** Stamina items placed around the player right now. */
    items: number;
    /** Their ids (itemCellKey), so a spec can check a saved collection stays collected
     * after a reload. Built per read, which only a spec ever does. */
    itemKeys: number[];
  };
}

interface TerminalVelocityBusRiderBridge {
  readonly schemaVersion: 1;
  get(): TerminalVelocityBusRiderSnapshot | null;
  /**
   * Test-only control: boards a bus ride along whatever road is already loaded in the
   * current world, bypassing the opening ride's own cross-town corridor fetch and
   * pathfinding (see terminalVelocityRuntime.tsx's debugBoardBusRef). Returns true if a ride was
   * actually started. A normal player has no way to reach this — it is only reachable
   * through this ?dev=1-gated bridge.
   */
  board(): boolean;
  /**
   * Test-only control: the map's teleport, by lng/lat, for a spec that has to arrive
   * somewhere specific (the phone on Sergels torg) without driving there. Refused, as the
   * map's is, while a bus ride owns the player's position.
   */
  teleport(lng: number, lat: number): void;
  /**
   * Test-only control: stands the rider straight up out of the opening's seat, for a spec
   * that walks the cabin and is not about getting up: the rider gets up seconds of game
   * time after WAKE UP and the stand-up takes seconds more, which under software WebGL is
   * minutes of wall clock. Returns whether the rider was sat.
   */
  standUp(): boolean;
  /**
   * Test-only control: lets the bus that set the rider down count as out of sight, so it
   * is gone (phase `hidden`) as soon as it has started to pull away, rather than once it
   * has driven its 80m. Under software WebGL the game clock runs at a frame or so a
   * second, and the drive alone was over two minutes of wall clock in every spec that
   * waits for the bus before doing what it is about. Returns whether a bus was standing
   * or pulling away to send.
   */
  sendBusAway(): boolean;
}

declare global {
  interface Window {
    __TERMINALVELOCITY_BUS_RIDER__?: TerminalVelocityBusRiderBridge;
  }
}

function isBusRiderDebugRequested(search: string): boolean {
  return isDevModeRequested(search);
}

interface InstallBusRiderDebugBridgeOptions {
  target?: Window & { __TERMINALVELOCITY_BUS_RIDER__?: TerminalVelocityBusRiderBridge };
  search?: string;
  /** Reads the current frame's bus/rider state. Injected rather than imported so this
   * module has no dependency on the runtime's own refs. */
  read: () => TerminalVelocityBusRiderSnapshot | null;
  /** Attempts to start a bus ride for testing. See TerminalVelocityBusRiderBridge.board. */
  board: () => boolean;
  /** See TerminalVelocityBusRiderBridge.teleport. */
  teleport: (lng: number, lat: number) => void;
  /** See TerminalVelocityBusRiderBridge.standUp. */
  standUp: () => boolean;
  /** See TerminalVelocityBusRiderBridge.sendBusAway. */
  sendBusAway: () => boolean;
}

/**
 * Installs window.__TERMINALVELOCITY_BUS_RIDER__ when ?dev=1 is present, or does nothing and
 * returns null otherwise — a normal player never receives the global. Returns a dispose
 * function that removes it, or null when nothing was installed.
 */
export function installBusRiderDebugBridge({
  target = window,
  search = target.location.search,
  read,
  board,
  teleport,
  standUp,
  sendBusAway,
}: InstallBusRiderDebugBridgeOptions): (() => void) | null {
  if (!isBusRiderDebugRequested(search)) return null;

  const bridge: TerminalVelocityBusRiderBridge = {
    schemaVersion: 1,
    get: () => read(),
    board: () => board(),
    teleport: (lng, lat) => teleport(lng, lat),
    standUp: () => standUp(),
    sendBusAway: () => sendBusAway(),
  };
  target.__TERMINALVELOCITY_BUS_RIDER__ = bridge;

  return () => {
    if (target.__TERMINALVELOCITY_BUS_RIDER__ === bridge) delete target.__TERMINALVELOCITY_BUS_RIDER__;
  };
}
