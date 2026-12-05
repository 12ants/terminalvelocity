/**
 * How much of each frame the world builder gets, by how fast the player is going.
 *
 * The builder (threeWorld's sliced jobs) took a fixed 4 ms a frame. A streamed world is
 * about a second of that work, so at 60fps it landed some five seconds after its data, and
 * a street layer one or two: plenty on foot, and the world arriving a few hundred metres
 * late for a driver on boost, who restreams every three or four seconds. Driving that fast,
 * the city being there is worth more than the last few frames a second, so the builder's
 * share rises with speed, up to FAST_WORLD_BUILD_BUDGET_MS.
 */

/** Milliseconds per frame the builder gets at walking and city driving speeds: the slack a
 * 60fps frame has left once the scene itself is drawn (see terminalVelocityRuntime). */
export const WORLD_BUILD_BUDGET_MS = 4;
/** What it gets at 60 m/s: two and a half times the world built per second, about two
 * thirds of a 60fps frame's 16.7ms left to draw it. */
export const FAST_WORLD_BUILD_BUDGET_MS = 10;
/** The most it gets, on the car's boost (150 m/s). Over real ground at 10 ms a streamed
 * world took 3-5 s to build and its street layer one or two more, back to back with the
 * next, and the player came within sight of the end of its roads in a fifth of the frames
 * on the way into the city (`pnpm perf:stream`). At this, about one in twenty, for frames
 * of 24 ms rather than 20 while a world builds. */
export const BOOST_WORLD_BUILD_BUDGET_MS = 14;
/** Metres a second up to which the budget stays at its base: a car through town (54 km/h),
 * the bus. A street layer is rebuilt every 120 m or so and keeps up with this easily. */
const BUDGET_SPEED_FROM = 15;
/** Metres a second at which it reaches FAST_WORLD_BUILD_BUDGET_MS: 216 km/h, well into
 * the car's boost. */
const BUDGET_SPEED_TO = 60;
/** And BOOST_WORLD_BUILD_BUDGET_MS: the boost's top speed (carPhysics.ts). */
const BUDGET_SPEED_BOOST = 150;

export function worldBuildBudgetMs(speed: number): number {
  if (!(speed > BUDGET_SPEED_FROM)) return WORLD_BUILD_BUDGET_MS;
  if (speed > BUDGET_SPEED_TO) {
    const t = Math.min(1, (speed - BUDGET_SPEED_TO) / (BUDGET_SPEED_BOOST - BUDGET_SPEED_TO));
    return FAST_WORLD_BUILD_BUDGET_MS + (BOOST_WORLD_BUILD_BUDGET_MS - FAST_WORLD_BUILD_BUDGET_MS) * t;
  }
  const t = (speed - BUDGET_SPEED_FROM) / (BUDGET_SPEED_TO - BUDGET_SPEED_FROM);
  return WORLD_BUILD_BUDGET_MS + (FAST_WORLD_BUILD_BUDGET_MS - WORLD_BUILD_BUDGET_MS) * t;
}

/**
 * How fast the point the world is built round moves over the ground, in metres a second:
 * the same for the car, the bus, the plane or the pill, since it is read off where the
 * world is anchored and not off any one vehicle's speedometer.
 *
 * Smoothed over GROUND_SPEED_TAU, so a single long frame does not swing the budget, and a
 * jump no vehicle makes (a teleport, a respawn, a new game) is not read as speed at all.
 */
export interface GroundSpeed {
  /** Where the anchor is now, `dtSeconds` after the last sample. Returns the speed. */
  sample(x: number, z: number, dtSeconds: number): number;
  /** Re-seeds the anchor after a teleport so a single slow frame cannot read the jump as
   * driving speed and trigger a spurious look-ahead restream. */
  reset(x: number, z: number): void;
  speed(): number;
}

/** Seconds the speed is smoothed over: about the time a car takes to brake hard. */
const GROUND_SPEED_TAU = 0.5;
/** Faster than anything the game moves (the car's boost tops out at 150 m/s): a move past
 * this is a jump, not a drive. */
const MAX_GROUND_SPEED = 400;

export function createGroundSpeed(): GroundSpeed {
  let lastX = 0;
  let lastZ = 0;
  let started = false;
  let speed = 0;
  return {
    sample(x, z, dtSeconds) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return speed;
      if (!started || !(dtSeconds > 0)) {
        started = true;
        lastX = x;
        lastZ = z;
        return speed;
      }
      const instant = Math.hypot(x - lastX, z - lastZ) / dtSeconds;
      lastX = x;
      lastZ = z;
      if (instant > MAX_GROUND_SPEED) return speed;
      speed += (instant - speed) * (1 - Math.exp(-dtSeconds / GROUND_SPEED_TAU));
      return speed;
    },
    reset(x, z) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      started = true;
      lastX = x;
      lastZ = z;
      speed = 0;
    },
    speed: () => speed,
  };
}
