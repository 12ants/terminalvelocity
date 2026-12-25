/**
 * A timed hand-over from one camera to another: the camera leaves the pose it had at the
 * switch and arrives at whatever the new mode places it at, over a fixed duration.
 *
 * Exists for leaving the cinematic director, which frames the bus from out in the street,
 * for chase, which aboard frames the rider from inside the cabin. The follow camera's own
 * easing alone made that move a lurch: it re-seeds from the camera and sets off toward the
 * new target at its fastest, so the first frames after WAKE UP were the most
 * violent of the whole move. Blending the final pose instead starts and ends at rest.
 *
 * The camera comes in round the subject, not straight at it: the bearing, reach and height it
 * had are each eased to the new mode's, so from ahead of the bus it swings round the side and
 * in behind the rider instead of through the windscreen. All of it is in the bus's moving
 * frame, whichever shot it leaves. A planted shot (the pass-by) stands still in the street, so
 * it gathers up the bus's speed over CATCH_UP_SECONDS, panning after it. Held in the street
 * for the whole move, as it was, it stared down an empty road while the bus drove off, and
 * the same press looked like two different transitions depending on the shot it fell in.
 *
 * Pure: no scene, no clock. The caller supplies the frame and the time step.
 */
import * as THREE from 'three';

/** How long the hand-over takes, in seconds. Long enough to read as one unhurried move
 * rather than a cut. At 2.2s the first second still read as the camera being yanked out
 * of the film, and at 5.2s it still felt like the film being called off rather than
 * drifting away: most of the distance, street to cabin, is covered mid-move, and a shorter
 * blend packs it into fewer frames. Out of the opening the rider stays sat for most of it
 * (openingSeat.ts), so the length costs no waiting either. */
export const CAMERA_BLEND_SECONDS = 11;

/**
 * The time warp under the blend's curve: progress is raised to this before the curve
 * reads it, so the camera lingers on the film's last pose and leaves it more gently than
 * it arrives. At 1 the curve is symmetric, and the hand-over set off as briskly as it
 * settled, which on leaving the film was the moment that mattered most: about a tenth of
 * the way there one second in. At 1.25 that was under a hundredth, but it was still under
 * way by mid-blend. At 2 the camera has gone a quarter of a percent of the way three
 * seconds in and a third of it at two-thirds time, so the first half of the move is the
 * film easing its grip; the end stays as flat as before, and the peak speed (about 0.3 of
 * the distance a second) is lower than either earlier curve's.
 */
const CAMERA_BLEND_EASE_IN = 3;

/** Time constant, in seconds, of a planted start gathering up the subject's speed. */
const CATCH_UP_SECONDS = 1.4;

export interface CameraBlend {
  elapsed: number;
  duration: number;
  /** Start position, as an offset from the frame origin in the frame's own axes. */
  offset: THREE.Vector3;
  /** Start orientation, with the bearing it was seen along taken out. */
  quaternion: THREE.Quaternion;
  /** Start field of view, in degrees. */
  fov: number;
  /** The frame's velocity at the start, in its own axes, which a planted start lacks; zero
   * for one already travelling with it. */
  shortfall: THREE.Vector3;
  /** The swing from the end's bearing to the start's as of the last step, so that one passing
   * straight ahead keeps going the way it was going. */
  swing: number | null;
}

interface CameraBlendOptions {
  duration?: number;
  /** For a start that was standing still: the frame's velocity in the world. */
  frameVelocity?: THREE.Vector3;
}

const startScratch = new THREE.Vector3();
const endScratch = new THREE.Vector3();
const turnScratch = new THREE.Quaternion();
const startQuatScratch = new THREE.Quaternion();
const endQuatScratch = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

const turned = (yaw: number) => turnScratch.setFromAxisAngle(UP, yaw);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** Captures `camera`'s pose relative to the frame at `origin` turned by `frameYaw`. */
export function beginCameraBlend(
  camera: { position: THREE.Vector3; quaternion: THREE.Quaternion },
  fov: number,
  origin: THREE.Vector3,
  frameYaw: number,
  { duration = CAMERA_BLEND_SECONDS, frameVelocity }: CameraBlendOptions = {},
): CameraBlend {
  const offset = camera.position.clone().sub(origin).applyQuaternion(turned(-frameYaw));
  const shortfall = (frameVelocity?.clone() ?? new THREE.Vector3()).applyQuaternion(turned(-frameYaw));
  const bearing = Math.atan2(offset.x, offset.z);
  return {
    elapsed: 0,
    duration,
    offset,
    quaternion: turned(-frameYaw - bearing).clone().multiply(camera.quaternion),
    fov,
    shortfall,
    swing: null,
  };
}

/** How far through the blend it is, 0 to 1, on the degree-7 smoothstep of warped time
 * (CAMERA_BLEND_EASE_IN): flat in speed, acceleration and jerk at both ends, so the
 * camera drifts off the film's last pose rather than setting off from it, and settles
 * onto the end without a bump. The quintic smootherstep this replaced had its
 * acceleration rise at full jerk from the first frame, which on the cabin hand-over read
 * as a lurch off the start. */
export function cameraBlendWeight(blend: CameraBlend): number {
  const linear = blend.duration > 0 ? THREE.MathUtils.clamp(blend.elapsed / blend.duration, 0, 1) : 1;
  const t = linear ** CAMERA_BLEND_EASE_IN;
  return t * t * t * t * (35 + t * (-84 + t * (70 - 20 * t)));
}

/**
 * Advances the blend by `dt` and moves `camera`, which holds this frame's end pose, part
 * of the way back round toward the start pose. Returns the weight applied (1 once finished).
 */
export function stepCameraBlend(
  blend: CameraBlend,
  camera: { position: THREE.Vector3; quaternion: THREE.Quaternion },
  origin: THREE.Vector3,
  frameYaw: number,
  dt: number,
): number {
  blend.elapsed += Math.max(0, dt);
  const weight = cameraBlendWeight(blend);
  if (weight >= 1) return 1;
  const fallenBehind = CATCH_UP_SECONDS * (1 - Math.exp(-blend.elapsed / CATCH_UP_SECONDS));
  const start = startScratch.copy(blend.offset).addScaledVector(blend.shortfall, -fallenBehind);
  const end = endScratch.copy(camera.position).sub(origin).applyQuaternion(turned(-frameYaw));
  const startBearing = Math.atan2(start.x, start.z);
  const endBearing = Math.atan2(end.x, end.z);
  const last = blend.swing ?? 0;
  blend.swing = last + wrap(startBearing - endBearing - last);
  const bearing = frameYaw + endBearing + blend.swing * (1 - weight);
  const reach = THREE.MathUtils.lerp(Math.hypot(start.x, start.z), Math.hypot(end.x, end.z), weight);
  // Each orientation is taken relative to its own bearing, so the subject stays in shot
  // while the camera goes round it.
  const endQuat = endQuatScratch.copy(turned(-frameYaw - endBearing)).multiply(camera.quaternion);
  const view = startQuatScratch.copy(blend.quaternion).slerp(endQuat, weight);
  camera.position.set(
    origin.x + Math.sin(bearing) * reach,
    origin.y + THREE.MathUtils.lerp(start.y, end.y, weight),
    origin.z + Math.cos(bearing) * reach,
  );
  camera.quaternion.copy(turned(bearing)).multiply(view);
  return weight;
}

/** The field of view part-way through the blend. */
export function blendedFov(blend: CameraBlend, endFov: number): number {
  return THREE.MathUtils.lerp(blend.fov, endFov, cameraBlendWeight(blend));
}
