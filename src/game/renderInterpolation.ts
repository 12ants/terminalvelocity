/**
 * Drawing a body between its last two simulation ticks rather than where the last one left
 * it.
 *
 * Bodies move at a fixed 60 Hz (SIMULATION.fixedDt) and the screen refreshes at whatever
 * the display does. Drawn where the last tick left them, a 120 or 144 Hz display showed the
 * followed body move on one frame and stand still on the next, and since the camera follows
 * that body the whole picture stepped with it. At 60 Hz the ticks and frames drift in and
 * out of phase, so a frame now and then shows two ticks of motion or none. Drawn at the
 * accumulator's leftover fraction between the previous tick and the latest, motion is as
 * smooth as the display allows, at the price of up to one tick (17ms) of latency.
 *
 * The simulation never sees a drawn pose. Each frame starts by putting every body back on
 * its latest simulated pose, the ticks run from there, and only then is the drawn pose
 * written. A body that something outside the tick has moved since it was drawn (a teleport,
 * boarding, a respawn: all event handlers, between frames) is taken at its word, with
 * nothing to interpolate from. So is a body that jumps further in one tick than anything
 * here can move, so a respawn inside a tick does not streak across the screen for a frame.
 */
import * as THREE from 'three';

/** Further than this in one tick is a jump, not motion: the car's boost tops out at 2.5m. */
const JUMP_DISTANCE = 4;
/** And so is any angle changing by more than this in one tick (a quarter turn in 17ms). */
const JUMP_ANGLE = Math.PI / 2;

/**
 * Rotation is kept as the object's own Euler angles, not its quaternion. The bus, the pill
 * and the horse are steered by writing `rotation.y` and read back the same way, and three
 * re-derives the Euler from a quaternion in XYZ order, which folds any heading past a
 * quarter turn into x = pi, y = pi - heading, z = pi: every reader of the heading would have
 * flipped round.
 */
interface Pose {
  position: THREE.Vector3;
  rotation: THREE.Euler;
}

export interface TransformHistory {
  /** The object this history belongs to; a different one starts it afresh. */
  object: THREE.Object3D | null;
  previous: Pose;
  current: Pose;
  /** What was last written to the object for drawing, to tell whether anything else has
   * moved it since. */
  presented: Pose;
}

const pose = (): Pose => ({ position: new THREE.Vector3(), rotation: new THREE.Euler() });

export function createTransformHistory(): TransformHistory {
  return { object: null, previous: pose(), current: pose(), presented: pose() };
}

const copyPose = (into: Pose, from: Pose) => {
  into.position.copy(from.position);
  into.rotation.copy(from.rotation);
};

const copyFrom = (into: Pose, object: THREE.Object3D) => {
  into.position.copy(object.position);
  into.rotation.copy(object.rotation);
};

const settle = (history: TransformHistory, object: THREE.Object3D) => {
  history.object = object;
  copyFrom(history.current, object);
  copyFrom(history.previous, object);
  copyFrom(history.presented, object);
};

/** The signed difference b - a, wrapped into (-pi, pi]. */
const arc = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

const jumped = (from: Pose, to: Pose) =>
  from.position.distanceToSquared(to.position) > JUMP_DISTANCE * JUMP_DISTANCE
  || from.rotation.order !== to.rotation.order
  || Math.abs(arc(from.rotation.x, to.rotation.x)) > JUMP_ANGLE
  || Math.abs(arc(from.rotation.y, to.rotation.y)) > JUMP_ANGLE
  || Math.abs(arc(from.rotation.z, to.rotation.z)) > JUMP_ANGLE;

/**
 * At the start of a frame, before anything reads the object: puts it back on its latest
 * simulated pose. If anything moved it since it was last drawn, that is its pose now, and
 * there is nothing to interpolate from.
 */
export function restoreSimulated(history: TransformHistory, object: THREE.Object3D | null): void {
  if (!object) {
    history.object = null;
    return;
  }
  if (history.object !== object
    || !object.position.equals(history.presented.position)
    || !object.rotation.equals(history.presented.rotation)) {
    settle(history, object);
    return;
  }
  object.position.copy(history.current.position);
  object.rotation.copy(history.current.rotation);
}

/** After each simulation tick: the pose it left the object in becomes the latest. */
export function recordTick(history: TransformHistory, object: THREE.Object3D | null): void {
  if (!object) return;
  if (history.object !== object) {
    settle(history, object);
    return;
  }
  copyPose(history.previous, history.current);
  copyFrom(history.current, object);
  // A respawn, a boarding or anything else placed inside a tick is a cut, not a move.
  if (jumped(history.previous, history.current)) copyPose(history.previous, history.current);
}

/**
 * After the frame's ticks: draws the object `alpha` (0..1, the accumulator's leftover
 * fraction of a tick) of the way from its previous tick's pose to its latest. Each angle
 * goes the short way round, from the previous value, so a heading kept unwrapped stays so.
 */
export function presentInterpolated(history: TransformHistory, object: THREE.Object3D | null, alpha: number): void {
  if (!object || history.object !== object) return;
  // Something placed it during this frame, outside a tick (the opening ride sets the bus
  // on its route from inside the frame loop): that is its pose. Drawn over on a frame that
  // owed no tick, the placement was undone, and the next frame restored the old pose.
  if (!object.position.equals(history.current.position) || !object.rotation.equals(history.current.rotation)) {
    settle(history, object);
    return;
  }
  const t = THREE.MathUtils.clamp(alpha, 0, 1);
  const { previous, current } = history;
  object.position.lerpVectors(previous.position, current.position, t);
  object.rotation.set(
    previous.rotation.x + arc(previous.rotation.x, current.rotation.x) * t,
    previous.rotation.y + arc(previous.rotation.y, current.rotation.y) * t,
    previous.rotation.z + arc(previous.rotation.z, current.rotation.z) * t,
    current.rotation.order,
  );
  copyFrom(history.presented, object);
}
