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
/** The opening ride's standing hint until the driver has said where to go: getting off
 * waits for that, so PRESS B TO GET OFF would name a key that does nothing. */
export const DRIVER_FIRST_HINT = 'TALK TO THE DRIVER';
/** Seconds the rider has been on their feet before it says so: time to look round first. */
export const DRIVER_FIRST_HINT_DELAY = 10;
/** Said when the rider asks to get off before then. */
export const DRIVER_FIRST_LINE = 'Talk to the driver first.';

/**
 * The driver's errand on the opening ride, which the story starts from: 'due' from boarding
 * until he has said it, then 'told'. 'none' on every other ride, where the rider gets off
 * as they please. While it is due the bus takes no request to stop, and at the end of its
 * route it stands with the door shut.
 */
export type DriverErrand = 'none' | 'due' | 'told';

/**
 * Whether a bus at the end of its route waits there rather than letting the rider off: until
 * the errand is told, and then until the conversation is over, which pulling in would end in
 * the middle of his question.
 */
export function waitsAtRouteEnd(errand: DriverErrand, talking: boolean): boolean {
  return errand === 'due' || (errand === 'told' && talking);
}

/**
 * How close the rider has to be to the driver's seat for the prompt to come up, in metres
 * on the saloon floor (bus-local x and z; the driver sits higher, which does not matter).
 *
 * The cab keeps the rider's body out (BUS_FRONT_COLLIDERS), so the nearest they can get is
 * about 0.7m, level with the seat. 1.8m takes in the aisle from the front wheel housings
 * on, and nothing back by the front row of seats.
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
 *
 * With the driver's errand due the way off is to talk to him, so that is what it says, and
 * nothing for the first DRIVER_FIRST_HINT_DELAY seconds or once the talk is open (`quiet`).
 */
export function drivingHint(hold: OpeningHold, promptUp: boolean, doorPromptUp = false, errandDue = false, quiet = false): string | null {
  if (hold === 'holding') return null;
  if (promptUp) return DRIVER_TALK_HINT;
  if (errandDue) return quiet ? null : DRIVER_FIRST_HINT;
  if (doorPromptUp) return BUS_DOOR_HINT;
  return ridingHint(hold);
}
