/**
 * The freecam's flight arithmetic: seeding the look angles from where the camera is
 * already pointing, integrating a look input into new angles, and turning a movement
 * input into a direction to fly along.
 *
 * Everything here is pure arithmetic on plain numbers, so the frame loop only has to feed
 * it this frame's input and read the result back. It was lifted out of `terminalVelocityRuntime`'s
 * useFrame (see the freecam block there) to shrink that file and to pin the flight maths
 * under test: the direction a key flies is easy to get backwards, and a unit test is the
 * only thing that catches it without a browser.
 *
 * Convention, as in lookControls: the camera looks down its own -Z, so yaw 0 looks toward
 * -Z and a positive yaw turns toward -X. `pitch` is the elevation, positive looking up.
 */
import { FREECAM } from './gameplayConfig';
import { LOOK } from './player/lookControls';

export interface FreecamLook {
  /** Heading about the vertical axis, radians. */
  yaw: number;
  /** Elevation, radians, clamped to +/- FREECAM.maxPitch. */
  pitch: number;
}

export interface FreecamLookInput {
  /** Held look-key rate, -1..1, from the keyboard or touch look pad. */
  lookX: number;
  lookY: number;
  /** Drag delta in pixels this frame (mouse or touch look pad). */
  lookDx: number;
  lookDy: number;
  /** Seconds to integrate the held-key rate over (already bounded by the caller). */
  lookDt: number;
}

export interface FreecamMoveInput {
  /** Forward/back, -1..1. */
  forward: number;
  /** Turn/right, -1..1 (positive is right). */
  turn: number;
  /** Rise/fall, -1..1, applied after the horizontal move is normalized. */
  vertical: number;
}

export interface FreecamMove {
  x: number;
  y: number;
  z: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/**
 * The look angles to start from, recovered from the direction the camera is actually
 * facing rather than from its rotation channels: the chase/orbit rigs set the camera as a
 * quaternion and leave the Euler angles in whatever order they last used.
 */
export function seedFreecamLook(facing: { x: number; y: number; z: number }): FreecamLook {
  return {
    yaw: Math.atan2(-facing.x, -facing.z),
    pitch: Math.asin(clamp(facing.y, -1, 1)),
  };
}

/**
 * Advance the look angles by one frame of held-key rate and drag. The held-key rate is
 * integrated against real frame time (the caller bounds it) so the turn rate is the same
 * at any frame rate; the drag is a direct per-pixel offset. Pitch is clamped so the view
 * never flips over the top.
 */
export function integrateFreecamLook(look: FreecamLook, input: FreecamLookInput): FreecamLook {
  const yaw = look.yaw + input.lookX * FREECAM.lookSpeed * input.lookDt - input.lookDx * LOOK.yawPerPixel;
  const pitch = clamp(
    look.pitch + input.lookY * FREECAM.lookSpeed * input.lookDt - input.lookDy * LOOK.yawPerPixel,
    -FREECAM.maxPitch,
    FREECAM.maxPitch,
  );
  return { yaw, pitch };
}

/**
 * The direction to fly along for one frame: the camera's forward and right, scaled by the
 * movement input, normalized so a diagonal is not faster, then with the vertical axis added
 * on top so rising while flying forward does not slow the forward run.
 */
export function freecamMove(look: FreecamLook, input: FreecamMoveInput): FreecamMove {
  const cosPitch = Math.cos(look.pitch);
  const sinYaw = Math.sin(look.yaw);
  const cosYaw = Math.cos(look.yaw);
  // Forward: the camera's -Z from yaw/pitch. Right: the camera's +X on the ground plane.
  const forwardX = -sinYaw * cosPitch;
  const forwardY = Math.sin(look.pitch);
  const forwardZ = -cosYaw * cosPitch;
  const rightX = cosYaw;
  const rightZ = -sinYaw;
  let x = forwardX * input.forward - rightX * input.turn;
  let y = forwardY * input.forward;
  let z = forwardZ * input.forward - rightZ * input.turn;
  if (x * x + y * y + z * z > 0) {
    const inv = 1 / Math.hypot(x, y, z);
    x *= inv;
    y *= inv;
    z *= inv;
  }
  y += input.vertical;
  return { x, y, z };
}