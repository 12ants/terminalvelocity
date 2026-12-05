/**
 * The GET OFF button on the bus door: when it comes up, and where it is drawn.
 *
 * Pure, like busDriver.ts: the runtime reads the rider's place in the saloon and the ride's
 * state into these and applies the answer. B gets off from anywhere in the bus; the button,
 * and E while it is up, are the same request offered where getting off happens.
 */
import { BUS_DOOR_BACK_Z, BUS_DOOR_FRONT_Z, BUS_DOOR_SIDE_X, BUS_FLOOR_Y } from './busModel';
import type { BusPhase } from './busLifecycle';
import type { CameraMode } from '@/game/camera/cameraModes';
import type { OpeningHold } from '@/game/camera/openingCinematic';
import type { PlayerMode } from '@/game/terminalVelocityRuntime';

/**
 * How far past either end of the doorway, along the saloon, the rider can be for the
 * button to come up. Measured along the bus only: the aisle is barely a metre wide, so a
 * rider level with the door is near it whichever side of the aisle they stand. 1m takes
 * in the doorway and a seat row either side of it, and stops short of the middle of the
 * bus where a ride starts the rider (z = 0, 0.3m past the front of the reach) and of the
 * window seat the opening wakes them in, further forward still.
 */
export const BUS_DOOR_REACH = 1;

/** The riding hint while the button is up, naming the key that does what it does. */
export const BUS_DOOR_HINT = 'E · GET OFF';

/** Where the button sits, in the bus's local frame: the middle of the doorway at about
 * chest height, so it reads as a sign on the door rather than on the floor. */
export const BUS_DOOR_BUTTON_ANCHOR = {
  x: BUS_DOOR_SIDE_X,
  y: BUS_FLOOR_Y + 1.5,
  z: (BUS_DOOR_BACK_Z + BUS_DOOR_FRONT_Z) / 2,
} as const;

export function isNearBusDoor(riderLocal: Readonly<{ x: number; z: number }>): boolean {
  return riderLocal.z >= BUS_DOOR_BACK_Z - BUS_DOOR_REACH && riderLocal.z <= BUS_DOOR_FRONT_Z + BUS_DOOR_REACH;
}

/**
 * Whether the button is up: aboard, while the bus is under way (once it is pulling in the
 * request has been made), with the rider near the door. Not during the opening film, which
 * has only WAKE UP over it, and not in freecam, where the view has left the bus.
 *
 * Positional rather than one options object because the runtime asks every frame.
 */
export function canGetOffAtDoor(
  mode: PlayerMode,
  busPhase: BusPhase,
  inside: boolean,
  hold: OpeningHold,
  cameraMode: CameraMode,
  riderLocal: Readonly<{ x: number; z: number }>,
): boolean {
  return mode === 'bus'
    && busPhase === 'driving'
    && inside
    && hold !== 'holding'
    && cameraMode !== 'freecam'
    && isNearBusDoor(riderLocal);
}
