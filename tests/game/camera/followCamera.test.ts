import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import {
  CABIN_CAMERA_BOUNDS, clampPointToCabin, FOOT_RIG, INTERIOR_RIG, resolveCameraPlacement,
  VEHICLE_RIG, type CameraRig,
} from '@/game/camera/cameraRig';
import type { CameraMode } from '@/game/camera/cameraModes';
import { BUS_FLOOR_Y, BUS_INTERIOR_HALF_LENGTH, computeRiderWorldPosition } from '@/game/vehicles/busModel';
import {
  createFollowCameraPose, createFollowCameraState,
  FOLLOW_ANCHOR_HEIGHT_TAU, orientFollowCamera, stepFollowCamera, type FollowCameraState,
} from '@/game/camera/followCamera';

const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const TAU = 0.45;

interface Body { position: THREE.Vector3; heading: number }

/**
 * Drives a follower the way the runtime does: resolve the target for the body, step, aim.
 * Starts the camera on the first target, so any later distance is lag, not a seed.
 */
function makeFollower(mode: CameraMode, rig: CameraRig) {
  const state: FollowCameraState = createFollowCameraState();
  const pose = createFollowCameraPose();
  const camera = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  let seeded = false;
  return {
    camera,
    state,
    step(body: Body, dt: number, options: { key?: string; frameYaw?: number } = {}) {
      const target = resolveCameraPlacement(mode, rig, body.position, body.heading);
      if (!seeded) {
        seeded = true;
        camera.position.copy(target.position);
        orientFollowCamera({ ...target, boomYaw: 0 }, camera.quaternion);
      }
      stepFollowCamera(state, {
        key: options.key ?? 'body',
        anchor: body.position,
        frameYaw: options.frameYaw ?? 0,
        target,
        dt,
        tau: TAU,
        anchorTau: Math.min(FOLLOW_ANCHOR_HEIGHT_TAU, TAU),
      }, camera, pose);
      camera.position.copy(pose.position);
      orientFollowCamera(pose, camera.quaternion);
      return { target, pose };
    },
  };
}

const forwardOf = (heading: number) => new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
const viewOf = (quaternion: THREE.Quaternion) => new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion);

describe('stepFollowCamera', () => {
  it('keeps the chase boom on its mark at speed instead of trailing by speed times tau', () => {
    const dt = 1 / 60;
    const speed = 26;
    const body: Body = { position: at(0, 0, 0), heading: 0 };
    const follower = makeFollower('chase', VEHICLE_RIG);
    // The world-space lerp this replaced, for the record of what it did.
    const lerped = resolveCameraPlacement('chase', VEHICLE_RIG, body.position, 0).position;
    let target = resolveCameraPlacement('chase', VEHICLE_RIG, body.position, 0);
    for (let frame = 0; frame < 180; frame += 1) {
      body.position.z += speed * dt;
      target = follower.step(body, dt).target;
      lerped.lerp(target.position, 1 - Math.exp(-dt / TAU));
    }
    expect(follower.camera.position.distanceTo(target.position)).toBeLessThan(0.05);
    expect(lerped.distanceTo(target.position)).toBeGreaterThan(11);
  });

  it('turns on the spot without shrinking the boom or losing the subject from the centre', () => {
    const dt = 1 / 60;
    const body: Body = { position: at(4, 0, -9), heading: 0 };
    const follower = makeFollower('chase', FOOT_RIG);
    for (let frame = 0; frame < 120; frame += 1) {
      body.heading += 2.6 * dt;
      follower.step(body, dt);
      const offset = follower.camera.position.clone().sub(body.position);
      expect(Math.hypot(offset.x, offset.z)).toBeGreaterThan(FOOT_RIG.chaseBack * 0.98);
      expect(Math.hypot(offset.x, offset.z)).toBeLessThan(FOOT_RIG.chaseBack * 1.02);
      const toSubject = body.position.clone().setY(FOOT_RIG.targetUp).sub(follower.camera.position).normalize();
      expect(THREE.MathUtils.radToDeg(viewOf(follower.camera.quaternion).angleTo(toSubject))).toBeLessThan(1);
    }
  });

  it('ends up in the same place at 30, 60 and 144 fps', () => {
    const run = (fps: number) => {
      const dt = 1 / fps;
      const body: Body = { position: at(0, 0, 0), heading: 0 };
      const follower = makeFollower('chase', FOOT_RIG);
      const frames = Math.round(2 * fps);
      for (let frame = 1; frame <= frames; frame += 1) {
        // Turning and walking at once, so every channel is moving. In closed form, so
        // the body is in the same place at every frame rate and only the follower is
        // being compared.
        const t = frame * dt;
        body.heading = 1.4 * t;
        body.position.set((4 / 1.4) * (1 - Math.cos(1.4 * t)), 0, (4 / 1.4) * Math.sin(1.4 * t));
        follower.step(body, dt);
      }
      return follower.camera.position.clone();
    };
    const at60 = run(60);
    expect(run(30).distanceTo(at60)).toBeLessThan(0.01);
    expect(run(144).distanceTo(at60)).toBeLessThan(0.01);
  });

  it('sweeps rather than cuts when the subject changes', () => {
    const dt = 1 / 60;
    const car: Body = { position: at(0, 0, 0), heading: 0 };
    const pill: Body = { position: at(3, 0, 1), heading: 2 };
    const follower = makeFollower('chase', VEHICLE_RIG);
    follower.step(car, dt, { key: 'car' });
    const before = follower.camera.position.clone();
    const { target } = follower.step(pill, 0, { key: 'person' });
    expect(follower.camera.position.distanceTo(before)).toBeLessThan(1e-6);
    follower.step(pill, dt, { key: 'person' });
    const moved = follower.camera.position.distanceTo(before);
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(0.1 * before.distanceTo(target.position));
  });

  it('cuts with a teleport: the camera arrives with the body, not across the city', () => {
    const dt = 1 / 60;
    const body: Body = { position: at(0, 0, 0), heading: 0.5 };
    const follower = makeFollower('chase', FOOT_RIG);
    follower.step(body, dt);
    const before = follower.camera.position.clone();
    body.position.x += 4000;
    follower.step(body, dt);
    expect(follower.camera.position.x - before.x).toBeCloseTo(4000, 3);
    expect(follower.camera.position.z - before.z).toBeCloseTo(0, 3);
  });

  it('settles a jump or a suspension bump rather than passing it straight to the boom', () => {
    const dt = 1 / 60;
    const body: Body = { position: at(0, 0, 0), heading: 0 };
    const follower = makeFollower('chase', FOOT_RIG);
    let largest = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      // A 10cm buzz at 8Hz.
      body.position.y = 0.1 * Math.sin(frame * dt * Math.PI * 2 * 8);
      const { target } = follower.step(body, dt);
      largest = Math.max(largest, Math.abs(follower.camera.position.y - (target.position.y - body.position.y)));
    }
    expect(largest).toBeLessThan(0.05);
  });

  it('carries the camera with a bus at cruise and through its corners, inside the cabin', () => {
    const dt = 1 / 60;
    const busPosition = at(0, 0, 0);
    let busHeading = Math.PI / 2;
    const riderLocal = { x: 0.16, z: -4.35 };
    const follower = makeFollower('chase', INTERIOR_RIG);
    // The world-space lerp this replaced, which left the camera in the road behind.
    let lerped: THREE.Vector3 | null = null;
    const toBusLocal = (point: THREE.Vector3) => {
      const dx = point.x - busPosition.x;
      const dz = point.z - busPosition.z;
      return {
        x: dx * Math.cos(busHeading) - dz * Math.sin(busHeading),
        z: dx * Math.sin(busHeading) + dz * Math.cos(busHeading),
      };
    };
    for (let frame = 0; frame < 180; frame += 1) {
      // Cruise, with a quarter turn in the middle second.
      if (frame >= 60 && frame < 120) busHeading += (Math.PI / 2) * dt;
      busPosition.addScaledVector(forwardOf(busHeading), 12.5 * dt);
      const seat = computeRiderWorldPosition(busPosition, busHeading, riderLocal);
      const rider: Body = { position: at(seat.x, BUS_FLOOR_Y, seat.z), heading: busHeading };
      const { target } = follower.step(rider, dt, { key: 'rider', frameYaw: busHeading });
      clampPointToCabin(target.position, busPosition, busHeading);
      lerped = (lerped ?? target.position.clone()).lerp(target.position, 1 - Math.exp(-dt / TAU));
      // Clamped exactly as the runtime clamps its output.
      clampPointToCabin(follower.camera.position, busPosition, busHeading);
      const local = toBusLocal(follower.camera.position);
      expect(Math.abs(local.x)).toBeLessThanOrEqual(CABIN_CAMERA_BOUNDS.halfWidth + 1e-6);
      expect(Math.abs(local.z)).toBeLessThanOrEqual(CABIN_CAMERA_BOUNDS.halfLength + 1e-6);
    }
    expect(toBusLocal(lerped!).z).toBeLessThan(-BUS_INTERIOR_HALF_LENGTH);
  });
});

describe('orientFollowCamera', () => {
  const screenUp = (quaternion: THREE.Quaternion) => new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);

  it('aims level shots exactly as a plain look-at would', () => {
    const pose = { position: at(0, 4, 6), lookAt: at(0, 1, 0), boomYaw: 0 };
    const aimed = orientFollowCamera(pose, new THREE.Quaternion());
    const plain = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().lookAt(pose.position, pose.lookAt, new THREE.Vector3(0, 1, 0)),
    );
    expect(aimed.angleTo(plain)).toBeLessThan(1e-6);
  });

  it('keeps top-down north-up, and does not roll as the look point passes underneath', () => {
    // North is -z. Slide the look point under a camera 48m up, from 3m south to 3m north.
    let previous: THREE.Vector3 | null = null;
    for (let z = 3; z >= -3; z -= 0.01) {
      const pose = { position: at(0, 48, 0.01), lookAt: at(0, 1.2, z), boomYaw: 0 };
      const up = screenUp(orientFollowCamera(pose, new THREE.Quaternion()));
      if (previous) expect(THREE.MathUtils.radToDeg(up.angleTo(previous))).toBeLessThan(3);
      previous = up;
    }
    const overhead = screenUp(orientFollowCamera(
      { position: at(0, 48, 0.01), lookAt: at(0, 1.2, 0), boomYaw: 0 }, new THREE.Quaternion(),
    ));
    expect(overhead.z).toBeLessThan(-0.99);
  });
});
