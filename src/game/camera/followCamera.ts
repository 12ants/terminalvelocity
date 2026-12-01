/**
 * The follow camera's easing: how the camera gets from where it is to where cameraRig
 * says it should be.
 *
 * It used to ease in world space, lerping the camera's position toward the target and
 * slerping its rotation toward one aimed from the *target*. An exponential follower trails
 * a target moving at v by about v times its time constant, so with the default 0.45s the
 * camera fell 1.4m behind a walking pill, 11m behind a car at 26 m/s and 35m behind one
 * on boost: hood and cockpit became a low chase view of the car's tail, first person on
 * foot sat at the back of the pill's head, and a teleport flew the camera across the city
 * through every building on the way while the culler worked from the mid-flight pose.
 *
 * Here the boom is eased *relative to the body it follows* instead: a bearing, a reach
 * and a height around the anchor, plus a look point in the same frame. The body's own
 * travel is carried exactly, so the only thing smoothed is how the shot itself changes
 * (a turn, a mode change, a new dial value), which is what the easing was for.
 *
 * Pure: no scene, no clock. The caller supplies the anchor, the frame's yaw (the bus's
 * heading for a rider aboard, so the cabin turns the camera with it; 0 otherwise), the
 * target placement and the time step.
 */
import * as THREE from 'three';

import type { CameraPlacement } from './cameraRig';

/**
 * Time constant, in seconds, for the anchor's height. Horizontal travel is carried
 * exactly, but a body's height carries suspension heave and the pill's jump arc, and
 * passed straight through those shake every boom shot; this short settle keeps them in
 * the shot as motion of the body rather than of the camera.
 */
export const FOLLOW_ANCHOR_HEIGHT_TAU = 0.15;

/**
 * A change in the anchor's height this large in one step is a teleport or a respawn, not
 * motion, and is taken at once rather than eased over.
 */
const ANCHOR_HEIGHT_SNAP = 5;

/** One eased value: where it is, and the target it was eased toward last step. */
interface Channel {
  value: number;
  target: number;
}

export interface FollowCameraState {
  /** Names the subject and frame being followed; a new one re-seeds from the camera. */
  key: string | null;
  /** Boom bearing around the anchor, in the frame, in the `(sin a, 0, cos a)` convention. */
  yaw: Channel;
  radius: Channel;
  /** Boom height above the eased anchor. */
  height: Channel;
  lookX: Channel;
  lookY: Channel;
  lookZ: Channel;
  anchorY: Channel;
}

interface FollowCameraPose extends CameraPlacement {
  /** The boom's world bearing, which orientFollowCamera falls back on when looking straight down. */
  boomYaw: number;
}

interface FollowCameraInput {
  key: string;
  /** The followed body's position, world. */
  anchor: THREE.Vector3;
  /** Yaw of the frame the boom is held in. */
  frameYaw: number;
  target: CameraPlacement;
  dt: number;
  tau: number;
  anchorTau: number;
}

const channel = (): Channel => ({ value: 0, target: 0 });

export function createFollowCameraState(): FollowCameraState {
  return {
    key: null,
    yaw: channel(),
    radius: channel(),
    height: channel(),
    lookX: channel(),
    lookY: channel(),
    lookZ: channel(),
    anchorY: channel(),
  };
}

export function createFollowCameraPose(): FollowCameraPose {
  return { position: new THREE.Vector3(), lookAt: new THREE.Vector3(), boomYaw: 0 };
}

const wrap = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians));

/**
 * One exponential step toward a target assumed to have moved in a straight line since the
 * last step: the exact solution of the first-order lag for a ramp input.
 *
 * The plain `value += (target - value)(1 - e^(-dt/tau))` treats the target as having
 * jumped at the start of the step, so a target moving steadily (a body turning on the
 * spot, a boom swinging round) is followed half a frame further behind at 30fps than at
 * 144fps, and the shot depended on the frame rate. Taking the target as linear over the
 * step makes the result the same however the time is cut up.
 */
function rampStep(state: Channel, target: number, dt: number, tau: number, angular: boolean): void {
  const moved = angular ? wrap(target - state.target) : target - state.target;
  const offset = angular ? wrap(state.value - state.target) : state.value - state.target;
  if (!(tau > 0)) {
    state.value = target;
    state.target = target;
    return;
  }
  if (!(dt > 0)) {
    // No time has passed, so nothing has moved; the next step ramps from here.
    state.target = target;
    return;
  }
  const decay = Math.exp(-dt / tau);
  const lag = (moved / dt) * tau;
  // Relative to the previous target, which sits at 0; the new target is at `moved`.
  const next = moved - lag + (offset + lag) * decay;
  state.value = angular ? wrap(state.target + next) : state.target + next;
  state.target = target;
}

const seedChannel = (state: Channel, value: number) => {
  state.value = value;
  state.target = value;
};

// Scratch, reused every frame: nothing here outlives a call.
const offsetScratch = new THREE.Vector3();
const forwardScratch = new THREE.Vector3();

/** Rotates (x, z) by -yaw into the frame, writing `out`'s x/z. */
function toFrame(x: number, z: number, yaw: number, out: THREE.Vector3): THREE.Vector3 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return out.set(x * cos - z * sin, out.y, x * sin + z * cos);
}

/**
 * Steps the follower one frame and writes the camera's pose to `out`.
 *
 * `camera` is read only when the state needs seeding (first use, or a new `key`): the
 * boom is then taken from wherever the camera is now, so a subject switch or a return
 * from freecam is still a sweep rather than a cut. A teleport keeps the key, so the boom
 * goes with the body: an instant cut, which is what a teleport is.
 */
export function stepFollowCamera(
  state: FollowCameraState,
  input: FollowCameraInput,
  camera: { position: THREE.Vector3; quaternion: THREE.Quaternion },
  out: FollowCameraPose,
): FollowCameraPose {
  const { anchor, frameYaw, target, dt, tau } = input;

  if (state.key !== input.key) {
    state.key = input.key;
    seedChannel(state.anchorY, anchor.y);
    const offset = toFrame(camera.position.x - anchor.x, camera.position.z - anchor.z, frameYaw, offsetScratch);
    seedChannel(state.yaw, Math.atan2(offset.x, offset.z));
    seedChannel(state.radius, Math.hypot(offset.x, offset.z));
    seedChannel(state.height, camera.position.y - anchor.y);
    // The look point the camera has now: along its view, as far out as the new target's.
    const forward = forwardScratch.set(0, 0, -1).applyQuaternion(camera.quaternion);
    const reach = camera.position.distanceTo(target.lookAt);
    const look = forward.multiplyScalar(reach).add(camera.position);
    const lookOffset = toFrame(look.x - anchor.x, look.z - anchor.z, frameYaw, offsetScratch);
    seedChannel(state.lookX, lookOffset.x);
    seedChannel(state.lookZ, lookOffset.z);
    seedChannel(state.lookY, look.y - anchor.y);
  }

  if (Math.abs(anchor.y - state.anchorY.value) > ANCHOR_HEIGHT_SNAP) {
    // A teleport or respawn: carry the boom's height with it rather than easing up a cliff.
    seedChannel(state.anchorY, anchor.y);
  } else {
    rampStep(state.anchorY, anchor.y, dt, input.anchorTau, false);
  }

  const offset = toFrame(target.position.x - anchor.x, target.position.z - anchor.z, frameYaw, offsetScratch);
  const targetRadius = Math.hypot(offset.x, offset.z);
  // A boom with no reach has no bearing; keep the last one rather than reading noise.
  const targetYaw = targetRadius > 1e-6 ? Math.atan2(offset.x, offset.z) : state.yaw.target;
  rampStep(state.yaw, targetYaw, dt, tau, true);
  rampStep(state.radius, targetRadius, dt, tau, false);
  rampStep(state.height, target.position.y - anchor.y, dt, tau, false);
  const lookOffset = toFrame(target.lookAt.x - anchor.x, target.lookAt.z - anchor.z, frameYaw, offsetScratch);
  rampStep(state.lookX, lookOffset.x, dt, tau, false);
  rampStep(state.lookZ, lookOffset.z, dt, tau, false);
  rampStep(state.lookY, target.lookAt.y - anchor.y, dt, tau, false);

  // Back out of the frame: rotate by +frameYaw.
  const cos = Math.cos(frameYaw);
  const sin = Math.sin(frameYaw);
  const boomX = Math.sin(state.yaw.value) * state.radius.value;
  const boomZ = Math.cos(state.yaw.value) * state.radius.value;
  const baseY = state.anchorY.value;
  out.position.set(
    anchor.x + boomX * cos + boomZ * sin,
    baseY + state.height.value,
    anchor.z - boomX * sin + boomZ * cos,
  );
  out.lookAt.set(
    anchor.x + state.lookX.value * cos + state.lookZ.value * sin,
    baseY + state.lookY.value,
    anchor.z - state.lookX.value * sin + state.lookZ.value * cos,
  );
  out.boomYaw = state.yaw.value + frameYaw;
  return out;
}

/**
 * How close to vertical (as the horizontal share of the view direction) a view has to be
 * before its roll is taken from the boom rather than from the view itself. About 6
 * degrees off straight down.
 */
const STEEP_VIEW_HORIZONTAL = 0.1;

const lookMatrixScratch = new THREE.Matrix4();
const upScratch = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Aims a camera at `pose.lookAt` from `pose.position`, writing the rotation to `out`.
 *
 * Aimed from the camera's actual position rather than slerped toward a rotation aimed
 * from the target, which left the subject off-centre by however far the boom lagged: 18
 * degrees turning on the spot. Near straight down, which way is "up" on screen is set by
 * a few millimetres of horizontal offset and swings half a turn as that offset crosses
 * zero, so there the roll is taken from the boom's bearing (screen-up pointing in from
 * the boom) and blended back to world up as the
 * view tilts away from vertical.
 */
export function orientFollowCamera(pose: FollowCameraPose, out: THREE.Quaternion): THREE.Quaternion {
  const dx = pose.lookAt.x - pose.position.x;
  const dy = pose.lookAt.y - pose.position.y;
  const dz = pose.lookAt.z - pose.position.z;
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-9) return out;
  const horizontal = Math.hypot(dx, dz) / length;
  const up = upScratch.copy(WORLD_UP);
  if (horizontal < STEEP_VIEW_HORIZONTAL) {
    const vertical = horizontal / STEEP_VIEW_HORIZONTAL;
    up.set(-Math.sin(pose.boomYaw) * (1 - vertical), vertical, -Math.cos(pose.boomYaw) * (1 - vertical)).normalize();
  }
  return out.setFromRotationMatrix(lookMatrixScratch.lookAt(pose.position, pose.lookAt, up));
}
