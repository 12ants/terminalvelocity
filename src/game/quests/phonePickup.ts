/**
 * The phone as something found rather than owned: the game opens without it, and it lies
 * on Sergels torg, turning over its own glow, until the player walks over it.
 *
 * Framework-agnostic on purpose (no React, no THREE, no DOM), like phone.ts: where it lies,
 * how close counts as picking it up, and how it moves are all small pure functions a test
 * can run without a scene. `phonePickupModel.ts` draws it; the runtime does the reaching;
 * App owns whether the player has it, as the story flag below.
 */
import type { LngLat } from '@/world/types';

/**
 * On the open paving of Sergels torg, between the fountain round the glass obelisk and
 * Kulturhuset, about 34m south-west of the fountain's middle. Checked against the shipped
 * tiles: outside every water polygon and building footprint for four metres all round, so
 * it never lies in the pond (where the old teleport preset put anyone arriving) or inside
 * a wall. The teleport preset now lands beside it.
 */
export const PHONE_PICKUP_LOCATION: LngLat = { lng: 18.064778, lat: 59.332384 };

/** The story flag that records the phone has been found. Persisted with the rest of the
 * story (storyEngine), so a reload does not put it back on the plaza. */
export const PHONE_FOUND_FLAG = 'phone:found';

/** Reach, centre to centre on the ground plane, at which an on-foot body picks it up. A
 * little more than a stamina crystal's: the phone lies low, and walking straight over it
 * should never step past it. */
export const PHONE_PICKUP_RADIUS = 1.5;

/** How far off the drawn phone is worth drawing and animating at all. Past this it is a
 * few pixels at best, and the plaza itself may not be streamed in. */
export const PHONE_DRAW_DISTANCE = 400;

/** Height of the phone's centre over the paving: hip height, hovering, so it reads as an
 * item to pick up from across the square rather than litter. */
const PHONE_HOVER = 0.7;
const PHONE_BOB_AMPLITUDE = 0.1;
const PHONE_BOB_RATE = 2.2;
const PHONE_SPIN_RATE = 1.3;

/** Height of the phone's centre over the ground at `time` seconds on the animation clock. */
export function phoneBob(time: number): number {
  return PHONE_HOVER + Math.sin(time * PHONE_BOB_RATE) * PHONE_BOB_AMPLITUDE;
}

/** The phone's turn about the vertical at `time` seconds. */
export function phoneSpin(time: number): number {
  return time * PHONE_SPIN_RATE;
}

/** Whether a body at (x, z) is close enough to the phone at (phoneX, phoneZ) to take it. */
export function phoneInReach(x: number, z: number, phoneX: number, phoneZ: number): boolean {
  return Math.hypot(x - phoneX, z - phoneZ) <= PHONE_PICKUP_RADIUS;
}
