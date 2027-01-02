import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  carryPose, dismountingPose, mirrorPose, MOUNT_STAND, mountingPose, ridingPose, SEATED, SEAT_HEIGHT, STANDING,
  type RiderPose, type RidingInput,
} from '@/game/player/riderPose';
import { createRiderRig, solveLimb, stretchedFoot } from '@/game/player/riderRig';

const still: RidingInput = { speed: 0, phase: 0, turning: 0, aiming: 0, aimYaw: 0, aimPitch: 0, swing: null };
const points = (pose: RiderPose) => [pose.hips, pose.handL, pose.handR, pose.footL, pose.footR];

describe('getting on and off', () => {
  it('goes from stood at the stirrup, facing the saddle, to sat in it, and back', () => {
    for (const stood of [mountingPose(0), dismountingPose(1)]) {
      expect(stood.hips.x).toBeCloseTo(MOUNT_STAND.x, 5);
      expect(stood.hips.y).toBeCloseTo(STANDING.hips.y, 5);
      expect(stood.facing).toBeCloseTo(MOUNT_STAND.facing, 5);
      expect(Math.min(stood.footL.y, stood.footR.y)).toBeLessThan(0.05);
    }
    expect(mountingPose(1)).toEqual(SEATED);
    expect(dismountingPose(0)).toEqual(SEATED);
  });

  it('moves without a jump anywhere on the way', () => {
    for (const move of [mountingPose, dismountingPose]) {
      for (let step = 1; step <= 200; step += 1) {
        const a = points(move((step - 1) / 200));
        const b = points(move(step / 200));
        a.forEach((from, index) => {
          expect(Math.hypot(b[index].x - from.x, b[index].y - from.y, b[index].z - from.z)).toBeLessThan(0.06);
        });
      }
    }
  });

  it('carries the off leg over the croup, not through the horse', () => {
    for (let t = 0; t <= 1; t += 0.01) {
      const { footR } = mountingPose(t);
      if (Math.abs(footR.x) < 0.2) expect(footR.y).toBeGreaterThan(1.45);
    }
  });

  it('is the same from the other side, left for right', () => {
    const near = mountingPose(0.3);
    const off = mirrorPose(near);
    expect(off.hips.x).toBe(-near.hips.x);
    expect(off.footR.y).toBe(near.footL.y);
    expect(mirrorPose(off)).toEqual(near);
  });
});

describe('a seat close to the floor', () => {
  it('stretches the legs ahead so the heels rest on the floor, and leaves feet that clear it alone', () => {
    const hip = { x: 0.1, y: 0.1, z: 0 };
    const hanging = { x: 0.12, y: -0.35, z: 0.3 };
    const foot = stretchedFoot(hip, hanging, 0.8, -0.15)!;
    expect(foot.y).toBeGreaterThan(-0.15);
    expect(foot.z).toBeGreaterThan(hanging.z);
    expect(Math.hypot(foot.y - hip.y, foot.z - hip.z)).toBeLessThan(0.8);
    expect(stretchedFoot(hip, hanging, 0.8, -0.15, 0.4)!.z).toBe(0.4);
    expect(stretchedFoot(hip, hanging, 0.8, -0.4)).toBeNull();
  });
});

describe('riding', () => {
  it('sits on the saddle, a foot either side, wherever the horse has carried it', () => {
    const pose = carryPose(ridingPose(still), { x: 0, y: SEAT_HEIGHT + 0.1, z: 0 }, 1);
    expect(pose.hips.y).toBeGreaterThan(SEAT_HEIGHT + 0.1);
    expect(pose.hips.y).toBeLessThan(SEAT_HEIGHT + 0.3);
    expect(pose.footL.x).toBeGreaterThan(0.25);
    expect(pose.footR.x).toBeLessThan(-0.25);
  });

  it('rises to the trot and leans forward out of the saddle at a canter', () => {
    const over = (speed: number) => {
      const heights = Array.from({ length: 20 }, (_, k) => ridingPose({ ...still, speed, phase: k / 20 }).hips.y);
      return Math.max(...heights) - Math.min(...heights);
    };
    expect(over(4.2)).toBeGreaterThan(0.05);
    expect(over(1.6)).toBeLessThan(0.01);
    expect(ridingPose({ ...still, speed: 7.5 }).lean).toBeGreaterThan(ridingPose(still).lean + 0.2);
  });

  it.each([0, 1.2, -1.2, 2.9])('holds the gun out along the aim, %f round', (aimYaw) => {
    const near = ridingPose({ ...still, aiming: 1, aimYaw }).handR;
    const down = ridingPose({ ...still, aiming: 1, aimYaw, aimPitch: -0.4 }).handR;
    const middle = ridingPose(still).hips;
    // The gun hand is ahead of the body in the direction shot in, and dips with the aim.
    // Less so straight back, where the chest can turn no further and the arm crosses it.
    expect((near.x - middle.x) * Math.sin(aimYaw) + (near.z - middle.z) * Math.cos(aimYaw)).toBeGreaterThan(Math.abs(aimYaw) > 2.2 ? 0.3 : 0.45);
    expect(down.y).toBeLessThan(near.y);
  });
});

/** The boxman's bones where the shipped GLB has them, in metres. */
function skeleton(): THREE.Group {
  const group = new THREE.Group();
  const bone = (name: string, parent: THREE.Object3D, x: number, y: number, z = 0) => {
    const made = new THREE.Bone();
    made.name = name;
    group.updateMatrixWorld(true);
    parent.add(made);
    made.position.copy(parent.worldToLocal(new THREE.Vector3(x, y, z)));
    return made;
  };
  const hips = bone('body_IK', group, 0, 0.6);
  hips.rotation.x = -Math.PI / 2;
  bone('head', bone('body_upper', bone('body_lower', hips, 0, 0.6), 0, 0.93), 0, 1.3);
  for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
    bone(`arm_lower${side}`, bone(`arm_upper${side}`, hips, 0.34 * sign, 1.17), 0.34 * sign, 0.89);
    bone(`leg_lower${side}`, bone(`leg_upper${side}`, hips, 0.12 * sign, 0.58), 0.12 * sign, 0.3);
  }
  return group;
}

describe('the rig', () => {
  it('reaches a limb to a point and no further than it is long', () => {
    const joint = new THREE.Vector3();
    const end = new THREE.Vector3();
    solveLimb(new THREE.Vector3(), new THREE.Vector3(0, -0.4, 0), 0.3, 0.3, new THREE.Vector3(0, 0, 1), joint, end);
    expect(end.distanceTo(new THREE.Vector3(0, -0.4, 0))).toBeLessThan(1e-3);
    expect(joint.z).toBeGreaterThan(0.1);
    solveLimb(new THREE.Vector3(), new THREE.Vector3(0, -9, 0), 0.3, 0.3, new THREE.Vector3(0, 0, 1), joint, end);
    expect(end.y).toBeCloseTo(-0.6, 2);
  });

  it('puts the hips and knees where the pose has them, wherever the body stands', () => {
    const group = skeleton();
    group.position.set(120, 8, -40);
    group.rotation.y = 1.1;
    const rig = createRiderRig(group)!;
    rig.apply(SEATED, 1);
    group.updateMatrixWorld(true);
    const at = (name: string) => group.worldToLocal(new THREE.Vector3().setFromMatrixPosition(group.getObjectByName(name)!.matrixWorld));
    expect(at('body_IK').distanceTo(new THREE.Vector3(SEATED.hips.x, SEATED.hips.y, SEATED.hips.z))).toBeLessThan(1e-3);
    // Knees out round the barrel, ahead of the hips.
    expect(at('leg_lowerL').x).toBeGreaterThan(0.22);
    expect(at('leg_lowerR').x).toBeLessThan(-0.22);
    expect(at('leg_lowerL').z).toBeGreaterThan(SEATED.hips.z);
  });

  it('gives the bones back as the clip had them', () => {
    const group = skeleton();
    const thigh = group.getObjectByName('leg_upperL')!;
    const before = thigh.quaternion.clone();
    const rig = createRiderRig(group)!;
    rig.apply(SEATED, 1);
    expect(thigh.quaternion.angleTo(before)).toBeGreaterThan(0.5);
    rig.release();
    expect(thigh.quaternion.angleTo(before)).toBeLessThan(1e-6);
  });

  it('puts the hands on what is held and leaves the rest of the body to its clip', () => {
    const group = skeleton();
    group.position.set(40, 2, 9);
    group.rotation.y = -0.7;
    const at = (name: string) => group.worldToLocal(new THREE.Vector3().setFromMatrixPosition(group.getObjectByName(name)!.matrixWorld));
    const rig = createRiderRig(group)!;
    const shoulder = at('arm_upperR');
    const length = shoulder.distanceTo(at('arm_lowerR'));
    const grip = shoulder.clone().add(new THREE.Vector3(-0.1, -0.1, length * 1.3));
    const others = ['arm_upperL', 'leg_upperR', 'body_upper'].map((name) => group.getObjectByName(name)!.quaternion.clone());
    rig.reach(grip, null, 1);
    group.updateMatrixWorld(true);
    // The elbow is an arm's length from the shoulder and a forearm's from the grip.
    expect(at('arm_upperR').distanceTo(shoulder)).toBeLessThan(1e-3);
    expect(Math.abs(at('arm_lowerR').distanceTo(grip) - length)).toBeLessThan(0.01);
    ['arm_upperL', 'leg_upperR', 'body_upper'].forEach((name, i) => {
      expect(group.getObjectByName(name)!.quaternion.angleTo(others[i]), name).toBeLessThan(1e-6);
    });
  });

  it('leaves alone a body that is not on this skeleton', () => {
    expect(createRiderRig(new THREE.Group())).toBeNull();
  });
});
