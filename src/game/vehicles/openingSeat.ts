/**
 * The rider's seat in the opening: sat in a window seat, asleep, for as long as the film
 * holds; awake in it once WAKE UP is pressed, while the camera comes in from the street,
 * until the GET UP button that comes up on them is pressed; and then a slow climb out of
 * the seat into the aisle.
 *
 * Every other ride starts the rider standing in the aisle (terminalVelocityRuntime's BUS_SEAT_OFFSET),
 * and so did this one: the film cut in to a passenger already on their feet in the middle
 * of the bus, which is not someone who has just woken up.
 *
 * The rider's place in the saloon (the runtime's rider offset, which the aisle clamp, the
 * door button and the walk off all read) is the aisle spot beside the seat throughout.
 * The seat is only where the body is drawn, as an offset from that spot that closes as
 * the rider stands, so nothing that reasons about where the rider is ever sees them
 * inside a seat row.
 *
 * Pure, like busExit.ts: the runtime steps it with the hold and places the body from the
 * pose.
 */
import { CAMERA_BLEND_SECONDS } from '@/game/camera/cameraBlend';
import { BOXMAN_CLIP_SECONDS, type BoxmanClip } from '@/game/player/boxmanAnimation';
import { easeVehicleMove } from '@/game/player/vehicleMoves';
import { BUS_FLOOR_Y, BUS_SEAT_CUSHION_TOP_Y, BUS_SEAT_X, busSeatRowZ } from './busModel';

/** The row the opening seats the rider in: the sixth from the back, on the kerb side, so
 * the pass-by shot (which stands on the kerb) looks in at them through the window. Not
 * the row just ahead of the door, which is nearer the middle of the bus: a grab pole
 * stands in the aisle beside it, and getting up from there went through the pole. */
const OPENING_SEAT_ROW = 5;
const OPENING_SEAT_Z = busSeatRowZ(OPENING_SEAT_ROW);

/**
 * Where the sitting body's origin goes, in the bus's frame. The boxman's `sitting` clip
 * puts its hips about 0.1m above the origin and 0.1m behind it, its back 0.28m behind,
 * and its feet a quarter metre below: so the origin sits on the cushion, a little into it
 * (it is upholstered), and far enough forward that the back rests against the backrest's
 * face (0.155m behind the seat's centre) rather than through it.
 */
const SEATED_SINK = 0.06;
const SEATED_FORWARD = 0.12;
export const OPENING_SEAT_POSE = {
  x: -BUS_SEAT_X,
  z: OPENING_SEAT_Z + SEATED_FORWARD,
  lift: BUS_SEAT_CUSHION_TOP_Y - SEATED_SINK - BUS_FLOOR_Y,
} as const;

/**
 * Where the rider stands once up, and is all along as far as the saloon is concerned: in
 * the aisle beside the seat, as far over toward it as the rider's collider (0.42m round)
 * clears the seat's own collider, whose aisle edge is 0.58m off the centreline.
 */
export const OPENING_STAND_SPOT = { x: -0.14, z: OPENING_SEAT_POSE.z } as const;

/** How long after WAKE UP the GET UP button comes up on the rider. They wake in the seat
 * and stay in it while the camera drifts in from the street (cameraBlend.ts lingers on
 * the film for its first seconds), and nobody gets up the instant they open their eyes;
 * the button arriving as the view starts to move is the cue that the body is theirs. */
export const OPENING_GET_UP_PROMPT_SECONDS = 4;
/** Seconds after WAKE UP at which the rider gets up on their own: while the camera is
 * still coming in (it has three seconds left), so the body is theirs by the time the view
 * settles. */
export const OPENING_AUTO_GET_UP_SECONDS = CAMERA_BLEND_SECONDS - 3;
/** How slowly the stand-up clip plays: an eighth of its authored pace, so getting up
 * takes nearly five seconds, someone stiff from sleeping in a seat rather than a driver
 * hopping out of a car (which plays it at BOXMAN_SCRIPTED_RATE). At a third of the pace
 * it took under two seconds and read as a hop out of the seat. */
export const OPENING_STAND_UP_RATE = 0.12;
/** Standing up toward the aisle, which is on the rider's left facing forward (+x). */
const STAND_UP_CLIP: BoxmanClip = 'stand_up_left';
export const OPENING_STAND_UP_SECONDS = BOXMAN_CLIP_SECONDS[STAND_UP_CLIP] / OPENING_STAND_UP_RATE;

/** 'none' when the rider is not in the opening's seat (every ride but the opening, and
 * the opening once they are up); 'seated' while the film holds; 'awake' from WAKE UP
 * until GET UP is pressed, still sat; 'rising' from then until they stand in the aisle. */
interface OpeningSeat {
  phase: 'none' | 'seated' | 'awake' | 'rising';
  /** Seconds since WAKE UP while awake, and since GET UP while rising. */
  elapsed: number;
}

export function createOpeningSeat(): OpeningSeat {
  return { phase: 'none', elapsed: 0 };
}

/** Sits the rider down for the opening. */
export function takeOpeningSeat(seat: OpeningSeat): void {
  seat.phase = 'seated';
  seat.elapsed = 0;
}

/** Drops the seat outright: a new ride, or the walk off the bus taking the body over. */
export function leaveOpeningSeat(seat: OpeningSeat): void {
  seat.phase = 'none';
  seat.elapsed = 0;
}

/** Steps the seat by `dt`: still seated while the film holds, awake in it after, and up
 * out of it once GET UP has been pressed (requestOpeningGetUp) or OPENING_AUTO_GET_UP_SECONDS
 * have gone by. */
export function stepOpeningSeat(seat: OpeningSeat, holding: boolean, dt: number): void {
  if (seat.phase === 'seated') {
    if (!holding) {
      seat.phase = 'awake';
      seat.elapsed = 0;
    }
    return;
  }
  if (seat.phase === 'none') return;
  seat.elapsed += Math.max(0, dt);
  if (seat.phase === 'awake' && seat.elapsed >= OPENING_AUTO_GET_UP_SECONDS) {
    seat.phase = 'rising';
    seat.elapsed = 0;
    return;
  }
  if (seat.phase === 'rising' && seat.elapsed >= OPENING_STAND_UP_SECONDS) leaveOpeningSeat(seat);
}

/** Whether the GET UP button is up: awake in the seat, and long enough after WAKE UP. */
export function openingGetUpOffered(seat: OpeningSeat): boolean {
  return seat.phase === 'awake' && seat.elapsed >= OPENING_GET_UP_PROMPT_SECONDS;
}

/** GET UP, from the button or its key. Only while the button is up, so a key pressed
 * before it shows does nothing the screen has not offered. Returns whether it took. */
export function requestOpeningGetUp(seat: OpeningSeat): boolean {
  if (!openingGetUpOffered(seat)) return false;
  seat.phase = 'rising';
  seat.elapsed = 0;
  return true;
}

interface OpeningSeatPose {
  /** The clip to script over the walker's own, or null when the seat has no say. */
  clip: BoxmanClip | null;
  /** The rate to play it at. */
  rate: number;
  /** Where the body is drawn relative to OPENING_STAND_SPOT, in the bus's frame, and how
   * far above the saloon floor its origin is. All zero once standing. */
  offsetX: number;
  offsetZ: number;
  lift: number;
  /** Whether the walk controls are held: nobody walks the aisle from a seat. */
  holdsInput: boolean;
}

const FREE: OpeningSeatPose = { clip: null, rate: 1, offsetX: 0, offsetZ: 0, lift: 0, holdsInput: false };

/** How the seated rider is posed now. */
export function openingSeatPose(seat: OpeningSeat): OpeningSeatPose {
  if (seat.phase === 'none') return FREE;
  const seated = {
    offsetX: OPENING_SEAT_POSE.x - OPENING_STAND_SPOT.x,
    offsetZ: OPENING_SEAT_POSE.z - OPENING_STAND_SPOT.z,
    lift: OPENING_SEAT_POSE.lift,
  };
  if (seat.phase !== 'rising') return { clip: 'sitting', rate: 1, ...seated, holdsInput: true };
  // The body travels with the clip, on the same sine ease the vehicle moves use, so the
  // hips come up off the cushion and over into the aisle as the legs straighten.
  const remaining = 1 - easeVehicleMove(seat.elapsed / OPENING_STAND_UP_SECONDS);
  return {
    clip: STAND_UP_CLIP,
    rate: OPENING_STAND_UP_RATE,
    offsetX: seated.offsetX * remaining,
    offsetZ: seated.offsetZ * remaining,
    lift: seated.lift * remaining,
    holdsInput: true,
  };
}
