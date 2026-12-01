/**
 * Getting into and out of a vehicle as the boxman: the clips gta1111's Sketchbook states
 * play for it (OpenVehicleDoor, EnteringVehicle, ExitingVehicle, CloseVehicleDoorOutside,
 * and DropRolling for leaving one that is still moving), as a sequence of timed steps.
 *
 * Pure: a sequence is data, and where a step is up to is a function of time. The runtime
 * owns the body and moves it as each step's `motion` says.
 *
 * Which hand: the driver's door is on the vehicle's +x side (its left, facing forward),
 * as Sketchbook's is. Standing at it facing forward, the seat is on the body's right, so
 * the door opens and the body sits down with the `_right` clips; getting out, the door is
 * on the seat's left, so it stands up with `stand_up_left` and shuts the door behind it
 * with `close_door_standing_right` — the same choices `detectRelativeSide` makes there.
 */
import { BOXMAN_CLIP_SECONDS, BOXMAN_SCRIPTED_RATE, type BoxmanClip } from './boxmanAnimation';

/** What the body does while a step plays. */
export type VehicleMoveMotion =
  /** Stays by the door, settling onto it and turning to face along the vehicle. */
  | 'at-door'
  /** From the door into the seat. */
  | 'into-seat'
  /** From the seat out to the door. */
  | 'out-of-seat'
  /** Thrown clear of a moving vehicle, rolling on along its way. */
  | 'roll';

export interface VehicleMoveStep {
  clip: BoxmanClip;
  /** How long the step takes at BOXMAN_SCRIPTED_RATE. */
  seconds: number;
  motion: VehicleMoveMotion;
  /** Whether steering lets go of the rest of the sequence here. Opening a door and
   * shutting it can be walked away from, as in Sketchbook; once the body is moving between
   * door and seat, the move finishes. */
  cancellable: boolean;
}

/** Faster than this out of a moving vehicle, m/s (11 km/h), and there is no standing up
 * and shutting the door: the body comes out rolling, as Sketchbook's does. */
export const BAIL_OUT_SPEED = 3;
/** The fastest a bail-out roll carries on at, m/s: out of a car at motorway speed the roll
 * is a tumble on the verge, not a second car. */
const ROLL_MAX_SPEED = 8;
/** How quickly the roll's speed bleeds away, seconds: down to about a quarter by its end. */
const ROLL_DECAY_TAU = 0.32;

const timed = (clip: keyof typeof BOXMAN_CLIP_SECONDS, motion: VehicleMoveMotion, cancellable: boolean): VehicleMoveStep => ({
  clip,
  seconds: BOXMAN_CLIP_SECONDS[clip] / BOXMAN_SCRIPTED_RATE,
  motion,
  cancellable,
});

/** Getting in: open the door, then sit down into the seat. An airplane is climbed into in
 * one move, the way Sketchbook's EnteringVehicle does it, with no door to open. */
export function enterSequence(airplane: boolean): VehicleMoveStep[] {
  if (airplane) return [timed('enter_airplane_right', 'into-seat', false)];
  return [
    timed('open_door_standing_right', 'at-door', true),
    timed('sit_down_right', 'into-seat', false),
  ];
}

/** Getting out at `speed` (m/s, either way): stand up out of the seat and shut the door,
 * or, out of a vehicle still moving, roll clear. */
export function exitSequence(speed: number): VehicleMoveStep[] {
  if (Math.abs(speed) > BAIL_OUT_SPEED) return [timed('drop_running_roll', 'roll', false)];
  return [
    timed('stand_up_left', 'out-of-seat', false),
    timed('close_door_standing_right', 'at-door', true),
  ];
}

interface VehicleMoveSample {
  /** The step playing, or null once the sequence is over. */
  step: VehicleMoveStep | null;
  index: number;
  /** How far through that step, 0 to 1. */
  progress: number;
}

/** Where a sequence is `elapsed` seconds in. */
export function sampleVehicleMove(steps: readonly VehicleMoveStep[], elapsed: number): VehicleMoveSample {
  let start = 0;
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (elapsed < start + step.seconds) {
      return { step, index, progress: step.seconds > 0 ? Math.max(0, elapsed - start) / step.seconds : 1 };
    }
    start += step.seconds;
  }
  return { step: null, index: steps.length, progress: 1 };
}

/** A sine ease, Sketchbook's own for these moves (easeInOutSine). */
export function easeVehicleMove(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return (1 - Math.cos(Math.PI * t)) / 2;
}

/** The roll's pace `seconds` into it, starting from the vehicle's `speed`. */
export function rollPace(speed: number, seconds: number): number {
  return Math.min(ROLL_MAX_SPEED, Math.abs(speed)) * Math.exp(-Math.max(0, seconds) / ROLL_DECAY_TAU);
}
