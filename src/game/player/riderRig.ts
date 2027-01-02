/**
 * Puts a character's bones where a `RiderPose` says the hips, hands and feet are.
 *
 * Every character is on the boxman's skeleton (scripts/rig-characters.mjs) with joints of
 * its own, so the lengths and shoulders are measured off the one in hand rather than being
 * the boxman's. The boxman's shoulders hang off his hips' bone, not his chest's, and his
 * clips key them in place; turned at the waist they would stay behind, so they are carried
 * round here.
 *
 * Lies over whatever clip is playing, by `weight`, so getting off can fade into standing.
 */
import * as THREE from 'three';
import type { Point, RiderPose } from './riderPose';

const BONES = [
  'body_IK', 'body_lower', 'body_upper', 'head',
  'arm_upperL', 'arm_lowerL', 'arm_upperR', 'arm_lowerR', 'leg_upperL', 'leg_lowerL', 'leg_upperR', 'leg_lowerR',
] as const;
type BoneName = (typeof BONES)[number];

interface Joint {
  bone: THREE.Object3D;
  /** At rest, in the group's frame, metres. */
  at: THREE.Vector3;
  /** What the clip had it at, put back before the next clip frame: three only writes a
   * track that changed, so a held pose over a still clip would otherwise stay for good. */
  clipPosition: THREE.Vector3;
  clipQuaternion: THREE.Quaternion;
  worldPosition: THREE.Vector3;
  worldQuaternion: THREE.Quaternion;
}

export interface RiderRig {
  /** Undoes the last `apply`, before the mixer runs. */
  release(): void;
  /** Bends the body to `pose`, in the group's own frame. */
  apply(pose: RiderPose, weight: number): void;
  /** Puts the hands on what is held, in the group's own frame, and leaves the rest of the body
   * to its clip: a null left hand stays with the clip too. */
  reach(right: Point, left: Point | null, weight: number): void;
  /** Stretches the legs ahead of a seated clip so that no foot goes under `floor`, a height in
   * the group's own frame, and no heel further than `ahead` of its origin. A foot the clip already has above it stays with the clip. */
  tuckLegs(floor: number, ahead: number, weight: number): void;
}

/** How far a boot's heel hangs under the end of a shin that is stretched ahead, metres. */
const HEEL = 0.08;
/** How straight a stretched leg is, as a share of its length: a knee still bends. */
const STRETCH = 0.94;

/** Where the end of a leg goes so its heel rests on `floor`: as far ahead of the hip as the leg
 * reaches or `ahead` allows, at the clip's own `foot` across. Null when the clip's foot is clear of the floor. */
export function stretchedFoot(hip: Point, foot: Point, length: number, floor: number, ahead = Infinity): Point | null {
  if (foot.y >= floor) return null;
  const y = Math.min(hip.y, floor + HEEL);
  const reach = length * STRETCH;
  return { x: foot.x, y, z: Math.min(ahead, hip.z + Math.sqrt(Math.max(0, reach * reach - (hip.y - y) ** 2))) };
}

const UP = new THREE.Vector3(0, 1, 0);

/** The joint between two bones reaching from `from` to `to`, bent toward `pole`. Writes the
 * end too, short of `to` when it is out of reach. */
export function solveLimb(
  from: THREE.Vector3, to: THREE.Vector3, upper: number, lower: number, pole: THREE.Vector3,
  joint: THREE.Vector3, end: THREE.Vector3,
): void {
  const aim = to.clone().sub(from);
  const distance = Math.min(upper + lower - 1e-4, Math.max(Math.abs(upper - lower) + 1e-4, aim.length()));
  aim.normalize();
  const along = (upper * upper - lower * lower + distance * distance) / (2 * distance);
  const out = Math.sqrt(Math.max(0, upper * upper - along * along));
  const side = pole.clone().addScaledVector(aim, -pole.dot(aim));
  if (side.lengthSq() < 1e-8) side.set(0, 0, 1).addScaledVector(aim, -aim.z);
  side.normalize();
  joint.copy(from).addScaledVector(aim, along).addScaledVector(side, out);
  end.copy(from).addScaledVector(aim, distance);
}

/** Null when the model is not on the boxman's skeleton, which then rides as it stands. */
export function createRiderRig(group: THREE.Object3D): RiderRig | null {
  group.updateWorldMatrix(true, true);
  const inverse = group.matrixWorld.clone().invert();
  const joints = {} as Record<BoneName, Joint>;
  for (const name of BONES) {
    const bone = group.getObjectByName(name);
    if (!bone) return null;
    joints[name] = {
      bone, at: new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld).applyMatrix4(inverse),
      clipPosition: new THREE.Vector3(), clipQuaternion: new THREE.Quaternion(),
      worldPosition: new THREE.Vector3(), worldQuaternion: new THREE.Quaternion(),
    };
  }
  const rest = (name: BoneName) => joints[name].at;
  const hipsY = rest('body_IK').y;
  const arm = rest('arm_upperL').distanceTo(rest('arm_lowerL'));
  const thigh = rest('leg_upperL').distanceTo(rest('leg_lowerL'));
  // The far end of a shin or a forearm has no bone to measure: a shin ends on the ground,
  // and a forearm is as long as the arm above it.
  const shin = Math.max(0.05, rest('leg_lowerL').y - 0.02);
  const shoulderY = rest('arm_upperL').y - rest('body_upper').y;
  const spine = rest('body_upper').y - rest('body_lower').y;
  const neck = rest('head').y - rest('body_upper').y;

  let applied = false;
  const matrix = new THREE.Matrix4();
  const parentMatrix = new THREE.Matrix4();
  const parentPosition = new THREE.Vector3();
  const parentQuaternion = new THREE.Quaternion();
  const parentScale = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const position = new THREE.Vector3();

  const orient = (name: BoneName, at: THREE.Vector3, along: THREE.Vector3, back: THREE.Vector3) => {
    // The boxman's bones point down their own +y; a limb's +z is the back of the knee or
    // the elbow's crook turned away, a trunk's is its front.
    const y = along.clone().normalize();
    const z = back.clone().addScaledVector(y, -back.dot(y)).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    matrix.makeBasis(x, y, z);
    joints[name].worldPosition.copy(at);
    joints[name].worldQuaternion.setFromRotationMatrix(matrix);
  };

  const limb = (
    side: 'L' | 'R', kind: 'arm' | 'leg', from: THREE.Vector3, to: Point, pole: THREE.Vector3, upper: number, lower: number,
  ) => {
    const middle = new THREE.Vector3();
    const end = new THREE.Vector3();
    solveLimb(from, new THREE.Vector3(to.x, to.y, to.z), upper, lower, pole, middle, end);
    // At rest a limb's +z faces behind the body, knees and elbows alike. A knee bends
    // toward the front, an elbow toward the back.
    const back = kind === 'leg' ? pole.clone().negate() : pole;
    orient(`${kind}_upper${side}`, from, middle.clone().sub(from), back);
    orient(`${kind}_lower${side}`, middle, end.clone().sub(middle), back);
  };

  const solve = (pose: RiderPose) => {
    const hips = new THREE.Vector3(pose.hips.x, pose.hips.y, pose.hips.z);
    const facing = new THREE.Vector3(Math.sin(pose.facing), 0, Math.cos(pose.facing));
    const left = new THREE.Vector3(Math.cos(pose.facing), 0, -Math.sin(pose.facing));
    const lean = new THREE.Quaternion().setFromAxisAngle(left, pose.lean);
    const back = UP.clone().applyQuaternion(lean);
    const turn = (angle: number) => new THREE.Quaternion().setFromAxisAngle(back, angle);

    // The hips' bone lies on its back, as the rig has it: +y behind, +z up.
    orient('body_IK', hips, facing.clone().negate(), UP);
    // A third of the turn from the belly, the rest from the chest, so the waist wrings.
    const front = facing.clone().applyQuaternion(lean);
    const bellyFront = front.clone().applyQuaternion(turn(pose.twist * 0.35));
    const chestFront = front.clone().applyQuaternion(turn(pose.twist));
    const chest = hips.clone().addScaledVector(back, spine);
    orient('body_lower', hips, back, bellyFront);
    orient('body_upper', chest, back, chestFront);
    // The head stays level however far the back tips.
    const headUp = back.clone().lerp(UP, 0.75).normalize();
    orient('head', chest.clone().addScaledVector(back, neck), headUp,
      chestFront.clone().applyQuaternion(new THREE.Quaternion().setFromAxisAngle(headUp, pose.headTurn)));

    const chestLeft = new THREE.Vector3().crossVectors(back, chestFront);
    for (const side of ['L', 'R'] as const) {
      const sign = side === 'L' ? 1 : -1;
      const shoulderOut = Math.abs(rest(`arm_upper${side}`).x);
      const hipOut = Math.abs(rest(`leg_upper${side}`).x);
      const shoulder = chest.clone().addScaledVector(back, shoulderY).addScaledVector(chestLeft, sign * shoulderOut);
      const hip = hips.clone().addScaledVector(left, sign * hipOut);
      hip.y += rest(`leg_upper${side}`).y - hipsY;
      // Elbows down and a little out behind; knees forward and out round the barrel.
      const elbow = chestFront.clone().multiplyScalar(-0.6).addScaledVector(UP, -0.6).addScaledVector(chestLeft, sign * 0.5);
      const knee = facing.clone().addScaledVector(left, sign * 0.75).addScaledVector(UP, 0.35);
      limb(side, 'arm', shoulder, side === 'L' ? pose.handL : pose.handR, elbow, arm, arm);
      limb(side, 'leg', hip, side === 'L' ? pose.footL : pose.footR, knee, thigh, shin);
    }
  };

  const keepClip = () => {
    applied = true;
    for (const name of BONES) {
      joints[name].clipPosition.copy(joints[name].bone.position);
      joints[name].clipQuaternion.copy(joints[name].bone.quaternion);
    }
    group.updateWorldMatrix(true, true);
    inverse.copy(group.matrixWorld).invert();
  };
  const shoulder = new THREE.Vector3();
  const hip = new THREE.Vector3();
  const foot = new THREE.Vector3();
  const elbowOut = new THREE.Vector3();
  const kneeUp = new THREE.Vector3(0, 1, 0.3);

  /** A limb of two bones turned to where `limb` has put them, by `weight`. */
  const turnLimb = (upper: Joint, lower: Joint, weight: number) => {
    for (const { bone, worldQuaternion, clipQuaternion } of [upper, lower]) {
      bone.parent!.updateWorldMatrix(true, false);
      parentMatrix.multiplyMatrices(inverse, bone.parent!.matrixWorld).decompose(parentPosition, parentQuaternion, parentScale);
      quaternion.multiplyQuaternions(parentQuaternion.invert(), worldQuaternion);
      bone.quaternion.slerpQuaternions(clipQuaternion, quaternion, weight);
    }
  };

  return {
    release() {
      if (!applied) return;
      applied = false;
      for (const name of BONES) {
        joints[name].bone.position.copy(joints[name].clipPosition);
        joints[name].bone.quaternion.copy(joints[name].clipQuaternion);
      }
    },
    apply(pose, weight) {
      if (weight <= 0) return;
      this.release();
      keepClip();
      solve(pose);
      // Parents before children (BONES is in that order), each against its parent as posed.
      for (const name of BONES) {
        const { bone, worldPosition, worldQuaternion, clipPosition, clipQuaternion } = joints[name];
        bone.parent!.updateWorldMatrix(true, false);
        parentMatrix.multiplyMatrices(inverse, bone.parent!.matrixWorld).decompose(parentPosition, parentQuaternion, parentScale);
        parentQuaternion.invert();
        position.copy(worldPosition).sub(parentPosition).applyQuaternion(parentQuaternion).divide(parentScale);
        quaternion.multiplyQuaternions(parentQuaternion, worldQuaternion);
        bone.position.lerpVectors(clipPosition, position, weight);
        bone.quaternion.slerpQuaternions(clipQuaternion, quaternion, weight);
      }
    },
    reach(right, left, weight) {
      if (weight <= 0) return;
      this.release();
      keepClip();
      for (const side of ['R', 'L'] as const) {
        const hand = side === 'R' ? right : left;
        if (!hand) continue;
        const upper = joints[`arm_upper${side}`];
        // From where the clip has the shoulder, so the arms go with a stride.
        shoulder.setFromMatrixPosition(upper.bone.matrixWorld).applyMatrix4(inverse);
        elbowOut.set(side === 'L' ? 0.5 : -0.5, -0.8, -0.3);
        limb(side, 'arm', shoulder, hand, elbowOut, arm, arm);
        turnLimb(upper, joints[`arm_lower${side}`], weight);
      }
    },
    tuckLegs(floor, ahead, weight) {
      if (weight <= 0) return;
      this.release();
      keepClip();
      for (const side of ['L', 'R'] as const) {
        const upper = joints[`leg_upper${side}`];
        const lower = joints[`leg_lower${side}`];
        hip.setFromMatrixPosition(upper.bone.matrixWorld).applyMatrix4(inverse);
        // A shin runs down its bone's own +y.
        foot.setFromMatrixColumn(lower.bone.matrixWorld, 1).transformDirection(inverse).multiplyScalar(shin)
          .add(position.setFromMatrixPosition(lower.bone.matrixWorld).applyMatrix4(inverse));
        const to = stretchedFoot(hip, foot, thigh + shin, floor, ahead);
        if (!to) continue;
        limb(side, 'leg', hip, to, kneeUp, thigh, shin);
        turnLimb(upper, lower, weight);
      }
    },
  };
}
