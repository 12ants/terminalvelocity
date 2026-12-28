/**
 * Wading, swimming and coming ashore (backlog item 10).
 *
 * Pure and WebGL-free on purpose: every function here takes plain numbers/records and
 * returns plain numbers/records, only ever advanced by the fixed 60Hz tick, so the same
 * recorded input swims the same way at any frame rate and can be checked without a renderer.
 */

interface SwimState {
  x: number;
  z: number;
  vx: number;
  vz: number;
}

/** Bounded horizontal speed for the swimming pill — noticeably slower than walking, so
 * swimming reads as its own distinct movement state rather than walking-with-a-splash. */
export const SWIM_MAX_SPEED = 3.2;
/** How quickly swim velocity approaches the requested input direction, 1/s. */
const SWIM_ACCEL = 6;

/**
 * One fixed tick of swim movement. `inputX`/`inputZ` are the raw (unnormalized,
 * unbounded) desired direction from keyboard/touch input; output velocity is clamped to
 * `SWIM_MAX_SPEED` regardless of how large the input was.
 */
export function stepSwim(state: SwimState, inputX: number, inputZ: number, fixedDt: number): SwimState {
  const inputLength = Math.hypot(inputX, inputZ);
  const targetX = inputLength > 1e-6 ? (inputX / inputLength) * SWIM_MAX_SPEED : 0;
  const targetZ = inputLength > 1e-6 ? (inputZ / inputLength) * SWIM_MAX_SPEED : 0;
  const blend = Math.min(1, SWIM_ACCEL * fixedDt);
  const vx = state.vx + (targetX - state.vx) * blend;
  const vz = state.vz + (targetZ - state.vz) * blend;
  return { x: state.x + vx * fixedDt, z: state.z + vz * fixedDt, vx, vz };
}

/**
 * Depth of water over the ground underfoot at which the pill starts swimming, and the
 * shallower depth at which it stands back up.
 *
 * Two thresholds, not one. At a single threshold a pill standing exactly at chest depth —
 * which is most of a gently shelving shore, and exactly where the player ends up wading
 * in — flips between swimming and walking every tick, and each flip changes both its
 * height and its speed. The gap is the hysteresis that makes the shore a place you cross
 * rather than a line you buzz on.
 */
export const SWIM_ENTER_DEPTH = 1.15;
const SWIM_EXIT_DEPTH = 0.85;

/**
 * Where a body set down at a point ends up, and whether it is swimming there.
 *
 * The one rule for putting a body somewhere it was not standing a moment ago — a
 * vehicle left in the water, a teleport, a spawn. Both of those used to place at a literal `y = 0`
 * or keep whatever height the body already had, which on this world's landuse extrusions
 * buries it and over open water leaves it standing on the bottom.
 *
 * `standY` is the surface underfoot (the ground, or the implied lake bed inside water) and
 * `waterY` is the water over it, or null where there is none. Uses the *exit* threshold
 * rather than the entry one: a body being placed has no momentum and no previous state to
 * be hysteretic about, and starting it swimming in water it could just about stand up in is
 * the harmless side of the choice — one tick of movement settles it either way.
 */
export function settleHeight(standY: number, waterY: number | null): { y: number; swimming: boolean } {
  const swimming = waterY !== null && waterY - standY > SWIM_EXIT_DEPTH;
  return { y: swimming ? swimSurfaceY(waterY) : standY, swimming };
}

/**
 * Where a floating body's origin sits relative to the surface, in metres.
 *
 * Negative: the origin of every playable body here is at its *feet* (see personModel's
 * PERSON_CENTER_Y), so placing it above the water line would float the whole 1.66m pill on
 * top of the sea like a boat. A swimmer is mostly under, with head and shoulders out.
 *
 * It is exactly `SWIM_ENTER_DEPTH` for a reason: a body wading out stands on the implied
 * bed, so its feet are already this far under at the moment the water gets deep enough to
 * swim in. Matching the two means the changeover has no step in it at all — the pill lifts
 * off the bottom instead of popping to a new height.
 */
export function swimSurfaceY(waterHeight: number): number {
  return waterHeight - SWIM_ENTER_DEPTH;
}

/** How fast the body settles onto the surface it is floating on, in seconds. Slow enough
 * to read as buoyancy lifting it rather than as a snap to a new height. */
const SWIM_SURFACE_TAU = 0.25;

/** Slowest a body wades: knee-deep water barely slows you, chest-deep nearly stops you,
 * and past that you are swimming and this no longer applies. */
const MIN_WADE_FACTOR = 0.45;

/**
 * Walking-speed multiplier for standing in water too shallow to swim in. Without it the
 * only thing the shallows do is change the pill's height, and wading in reads as walking
 * onto a blue floor.
 */
export function wadeSpeedFactor(depth: number): number {
  if (depth <= 0) return 1;
  const t = Math.min(1, depth / SWIM_ENTER_DEPTH);
  return 1 - (1 - MIN_WADE_FACTOR) * t;
}

/** A body that may be in water: whether it is currently swimming, and the swim velocity
 * it carries between ticks. Held by the runtime per playable body; `stepWaterMovement`
 * is the only thing that writes it. */
export interface SwimBody {
  swimming: boolean;
  vx: number;
  vz: number;
}

export function initialSwimBody(): SwimBody {
  return { swimming: false, vx: 0, vz: 0 };
}

interface WaterMovement {
  /** Where the body wants to be this tick, before world collision has its say. */
  x: number;
  z: number;
  swimming: boolean;
  /** Ground speed the HUD reads, m/s. */
  speed: number;
}

/**
 * One fixed tick of horizontal motion for a playable body, whether it is on dry land, in
 * the shallows, or swimming — and the single place the swimming/walking decision is made.
 *
 * `body` is updated in place: the caller keeps one per playable body and hands the same
 * one back every tick, which is what carries swim momentum (and the hysteresis state)
 * across ticks. Movement is still requested as heading + throttle, the same tank layout
 * every other mode uses, so the controls do not change meaning when you swim out of your
 * depth — only what they produce does.
 *
 * `waterHeight` is null where no water polygon covers the body at all; `groundY` is the
 * surface it would be standing on there.
 */
export function stepWaterMovement(
  body: SwimBody,
  position: { x: number; z: number },
  heading: number,
  throttle: number,
  walkPace: number,
  waterHeight: number | null,
  groundY: number,
  fixedDt: number,
): WaterMovement {
  const depth = waterHeight === null ? 0 : Math.max(0, waterHeight - groundY);
  body.swimming = waterHeight !== null
    && depth > (body.swimming ? SWIM_EXIT_DEPTH : SWIM_ENTER_DEPTH);

  if (!body.swimming) {
    // Wading or dry. Swim momentum is dropped rather than decayed: standing up in the
    // shallows is a change of medium, and carrying a stroke's velocity onto your feet
    // would slide the pill up the beach.
    body.vx = 0;
    body.vz = 0;
    const pace = walkPace * wadeSpeedFactor(depth);
    return {
      x: position.x + Math.sin(heading) * pace * throttle * fixedDt,
      z: position.z + Math.cos(heading) * pace * throttle * fixedDt,
      swimming: false,
      speed: pace * Math.abs(throttle),
    };
  }

  const stroke = stepSwim(
    { x: position.x, z: position.z, vx: body.vx, vz: body.vz },
    Math.sin(heading) * throttle,
    Math.cos(heading) * throttle,
    fixedDt,
  );
  body.vx = stroke.vx;
  body.vz = stroke.vz;
  return { x: stroke.x, z: stroke.z, swimming: true, speed: Math.hypot(stroke.vx, stroke.vz) };
}

/**
 * Where a swimming body's origin should be this tick: eased towards the floating height
 * rather than pinned to it, so entering the water is a body settling into it and a passing
 * change in the surface underneath does not teleport it.
 */
export function swimBodyY(currentY: number, waterHeight: number, fixedDt: number): number {
  const target = swimSurfaceY(waterHeight);
  return currentY + (target - currentY) * (1 - Math.exp(-fixedDt / SWIM_SURFACE_TAU));
}
