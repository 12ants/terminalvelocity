/**
 * Talking to the bus driver: when the prompt comes up, and what the riding hint says.
 *
 * Pure, like openingCinematic.ts: the runtime reads the rider's place in the saloon and
 * the ride's state into these and applies the answer, so every decision here is testable
 * without a scene. The conversation itself is DriverDialogue's.
 */
import { BUS_DRIVER_POSITION } from './busModel';
import type { BusPhase } from './busLifecycle';
import type { CameraMode } from '@/game/camera/cameraModes';
import { ridingHint, type OpeningHold } from '@/game/camera/openingCinematic';
import { BUS_DOOR_HINT } from './busExit';
import type { PlayerMode } from '@/game/terminalVelocityRuntime';

export const DRIVER_TALK_HINT = 'E · TALK TO DRIVER';

/**
 * How close the rider has to be to the driver's seat for the prompt to come up, in metres
 * on the saloon floor (bus-local x and z; the driver sits higher, which does not matter).
 *
 * The front housings and the cab keep the rider's body out of the cab
 * (BUS_FRONT_COLLIDERS), so the nearest they can get is about 1.05m, pressed against the
 * cab's back wall at the head of the aisle. Sized against that, not against the seat: a
 * radius the rider cannot reach is a prompt that never comes up. 1.8m takes in the aisle
 * between the humps, three quarters of a metre deep, where 1.5m was only the last half
 * metre before the wall; and still nothing back by the front row of seats, which ends
 * 2.2m from the driver.
 */
export const DRIVER_TALK_RADIUS = 1.8;

export function isWithinDriverReach(riderLocal: Readonly<{ x: number; z: number }>): boolean {
  return Math.hypot(riderLocal.x - BUS_DRIVER_POSITION.x, riderLocal.z - BUS_DRIVER_POSITION.z)
    <= DRIVER_TALK_RADIUS;
}

/**
 * Whether the rider can talk to the driver now: aboard, while the bus is under way, near
 * enough. Not while it pulls in or stands at a stop, when the rider is getting off anyway
 * and the question would be moot; and not in freecam, where App does not pass E on, so a
 * prompt there would name a key that does nothing.
 *
 * Positional rather than one options object because the runtime asks every frame.
 */
export function canTalkToDriver(
  mode: PlayerMode,
  busPhase: BusPhase,
  inside: boolean,
  cameraMode: CameraMode,
  riderLocal: Readonly<{ x: number; z: number }>,
): boolean {
  return mode === 'bus'
    && busPhase === 'driving'
    && inside
    && cameraMode !== 'freecam'
    && isWithinDriverReach(riderLocal);
}

/**
 * The hint while the bus is driving. Nothing during the opening hold, because until
 * WAKE UP the view is a film; after it the talk prompt, or by the door the get-off
 * prompt, replaces PRESS B TO GET OFF while it is up. `promptUp` is false while the
 * conversation is open, when the prompt has done its job and B is still the way off. The
 * two prompts never compete: the driver's reach and the door's are metres apart.
 */
export function drivingHint(hold: OpeningHold, promptUp: boolean, doorPromptUp = false): string | null {
  if (hold === 'holding') return null;
  if (promptUp) return DRIVER_TALK_HINT;
  if (doorPromptUp) return BUS_DOOR_HINT;
  return ridingHint(hold);
}
