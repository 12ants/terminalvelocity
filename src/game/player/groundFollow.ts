import * as THREE from 'three';

/**
 * A rise or fall of the ground under the feet, per metre walked, that the walker rides
 * exactly rather than eases onto: steeper than any street or hill path the ground model
 * holds (45 degrees), and shallower than a kerb met at walking pace, which is a step.
 */
const SLOPE_FOLLOW_GRADE = 1;
/** Never more than this in one tick, however fast: a kerb taken at a sprint is still a step. */
const SLOPE_FOLLOW_MAX_STEP = 0.12;
/** Ground moving under feet that stand still (a settling deck, float noise) is ridden too. */
const SLOPE_FOLLOW_SLACK = 0.002;
/** The upward ease is this share of the downward one: a stoop's stairs are climbed at a
 * sprint inside DOORSTEP_STEP_REACH, while a step down stays a smooth drop. */
const UPWARD_SNAP_SHARE = 0.15;

/**
 * The feet height of a grounded walker after one tick, at `y` before it, standing over
 * `groundY` with `targetY` (the ground plus the walk bob) to settle on.
 *
 * The snap used to ease every change of ground, a slope's included, and an exponential
 * ease behind a steady ramp trails it by the ramp's rate times its time constant: a run
 * down a 20% hill floated a third of a metre over it, and up one sank into it. Now a change
 * of ground the size a slope makes over the distance `travelled` carries the feet with it
 * first, so only the bob and real steps (kerbs, stairs, a roof stepped onto) are eased.
 * `previousGroundY` is the ground under the last grounded tick, or null on the first.
 */
export function groundedFeetY(
  y: number,
  targetY: number,
  groundY: number,
  previousGroundY: number | null,
  travelled: number,
  dt: number,
  snapTau: number,
): number {
  let feet = y;
  if (previousGroundY !== null) {
    const rise = groundY - previousGroundY;
    const reach = Math.min(SLOPE_FOLLOW_MAX_STEP, Math.max(0, travelled) * SLOPE_FOLLOW_GRADE + SLOPE_FOLLOW_SLACK);
    if (Math.abs(rise) <= reach) feet += rise;
  }
  const tau = targetY > feet ? snapTau * UPWARD_SNAP_SHARE : snapTau;
  return THREE.MathUtils.lerp(feet, targetY, 1 - Math.exp(-dt / tau));
}

/**
 * How far the ground can fall away under a grounded walker before it is a fall rather than
 * a step down. Above the tallest thing walked off on purpose (a stoop's stair, a kerb, the
 * bus's 0.68 m floor at its door), and below a single storey. Without it a walker who
 * stepped off a roof or a bridge deck stayed `grounded` and was eased down to the street,
 * so the body glided down in its walk instead of falling, and landed without the roll.
 */
export const WALK_OFF_DROP = 1;

/** Whether a grounded walker with its feet at `feetY` has walked off an edge over `groundY`
 * and should start falling. */
export function walksOffLedge(feetY: number, groundY: number): boolean {
  return feetY - groundY > WALK_OFF_DROP;
}
