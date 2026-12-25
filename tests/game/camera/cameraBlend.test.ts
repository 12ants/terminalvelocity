import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  beginCameraBlend, blendedFov, cameraBlendWeight, CAMERA_BLEND_SECONDS, stepCameraBlend,
} from '@/game/camera/cameraBlend';

function cameraAt(x: number, y: number, z: number, yaw = 0) {
  return {
    position: new THREE.Vector3(x, y, z),
    quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
  };
}

describe('cameraBlend', () => {
  it('starts exactly on the captured pose and ends exactly on the new one', () => {
    const origin = new THREE.Vector3(0, 0, 0);
    const blend = beginCameraBlend(cameraAt(10, 5, 0), 60, origin, 0);
    const first = cameraAt(0, 2, 0);
    stepCameraBlend(blend, first, origin, 0, 0);
    expect(first.position.x).toBeCloseTo(10, 6);
    expect(first.position.y).toBeCloseTo(5, 6);
    expect(blendedFov(blend, 95)).toBeCloseTo(60, 6);

    const last = cameraAt(0, 2, 0);
    expect(stepCameraBlend(blend, last, origin, 0, CAMERA_BLEND_SECONDS)).toBe(1);
    expect(last.position.toArray()).toEqual([0, 2, 0]);
    expect(blendedFov(blend, 95)).toBe(95);
  });

  it('eases in and out, lingering at the start', () => {
    const blend = beginCameraBlend(cameraAt(0, 0, 0), 60, new THREE.Vector3(), 0, { duration: 1 });
    const weights = [0.1, 0.5, 0.9].map((t) => {
      blend.elapsed = t;
      return cameraBlendWeight(blend);
    });
    expect(weights[0]).toBeLessThan(0.01);
    // Well short of halfway at half time: the start is drawn out, not the end.
    expect(weights[1]).toBeLessThan(0.02);
    expect(weights[1]).toBeGreaterThan(0.001);
    expect(weights[2]).toBeGreaterThan(0.9);
  });

  it('has barely left the film three seconds into the hand-over', () => {
    const blend = beginCameraBlend(cameraAt(0, 0, 0), 60, new THREE.Vector3(), 0);
    expect(CAMERA_BLEND_SECONDS).toBeGreaterThanOrEqual(9);
    blend.elapsed = 3;
    expect(cameraBlendWeight(blend)).toBeLessThan(0.01);
    blend.elapsed = CAMERA_BLEND_SECONDS * 0.9;
    expect(cameraBlendWeight(blend)).toBeGreaterThan(0.9);
  });

  it('sets off and arrives with no jolt: flat in speed and acceleration at both ends', () => {
    const blend = beginCameraBlend(cameraAt(0, 0, 0), 60, new THREE.Vector3(), 0, { duration: 1 });
    const weightAt = (t: number) => {
      blend.elapsed = t;
      return cameraBlendWeight(blend);
    };
    const h = 1e-3;
    // Speed (first difference) and acceleration (second difference) both vanish at the ends,
    // which a plain smoothstep's acceleration does not.
    expect(weightAt(h) / h).toBeLessThan(1e-4);
    expect((weightAt(2 * h) - 2 * weightAt(h) + weightAt(0)) / (h * h)).toBeLessThan(0.1);
    expect((1 - weightAt(1 - h)) / h).toBeLessThan(1e-4);
  });

  it('sets off with no jerk either: the acceleration itself rises from rest', () => {
    const blend = beginCameraBlend(cameraAt(0, 0, 0), 60, new THREE.Vector3(), 0, { duration: 1 });
    const weightAt = (t: number) => {
      blend.elapsed = t;
      return cameraBlendWeight(blend);
    };
    // The quintic's weight at 5% in is 1e-3; this curve is about 35x gentler there.
    expect(weightAt(0.05)).toBeLessThan(3e-4);
    // Still monotonic, and slower to set off than to settle.
    let last = 0;
    for (let t = 0.01; t <= 1.0001; t += 0.01) {
      const w = weightAt(t);
      expect(w).toBeGreaterThanOrEqual(last);
      last = w;
    }
    expect(weightAt(0.3)).toBeLessThan(1 - weightAt(0.7));
  });

  it('sets a start that was standing still off from rest, and takes it along with the bus', () => {
    // A planted shot 10m off a bus doing 10 m/s along +z.
    const velocity = new THREE.Vector3(0, 0, 10);
    const blend = beginCameraBlend(cameraAt(10, 3, 0), 60, new THREE.Vector3(), 0, { frameVelocity: velocity });
    const at = (seconds: number) => {
      const camera = cameraAt(0, 2, seconds * 10 - 2);
      stepCameraBlend(blend, camera, new THREE.Vector3(0, 0, seconds * 10), 0, seconds - blend.elapsed);
      return camera.position.z;
    };
    expect(at(0.05)).toBeLessThan(0.05);
    // Up to its speed three seconds in, and never far behind.
    const three = at(3);
    expect(three).toBeGreaterThan(30 - 15);
    expect(at(3.1) - three).toBeGreaterThan(0.8);
  });

  it('comes in round the subject from ahead of it, never through it, with it in shot', () => {
    const origin = new THREE.Vector3();
    const look = (camera: { position: THREE.Vector3; quaternion: THREE.Quaternion }) => {
      camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(camera.position, origin, new THREE.Vector3(0, 1, 0)));
      return camera;
    };
    const blend = beginCameraBlend(look(cameraAt(6, 8, 24)), 60, origin, 0);
    let last = blend.offset.clone();
    for (let t = 0.1; t <= CAMERA_BLEND_SECONDS + 0.1; t += 0.1) {
      const camera = look(cameraAt(0, 1.7, -1.4));
      stepCameraBlend(blend, camera, origin, 0, 0.1);
      expect(Math.hypot(camera.position.x, camera.position.z)).toBeGreaterThan(1.39);
      expect(camera.position.distanceTo(last)).toBeLessThan(2);
      const view = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
      expect(view.dot(camera.position.clone().negate().normalize())).toBeGreaterThan(0.9);
      last = camera.position.clone();
    }
    expect(last.toArray()).toEqual([0, 1.7, -1.4]);
  });

  it('carries the start pose with a moving, turning frame', () => {
    // Captured 10m off the left of a bus heading +z; the bus then drives 20m on and turns
    // a quarter: the start pose is still 10m off its side, not back where it was.
    const blend = beginCameraBlend(cameraAt(10, 3, 0), 60, new THREE.Vector3(0, 0, 0), 0);
    const origin = new THREE.Vector3(0, 0, 20);
    const camera = cameraAt(0, 2, 20);
    stepCameraBlend(blend, camera, origin, Math.PI / 2, 0);
    expect(camera.position.x).toBeCloseTo(0, 6);
    expect(camera.position.y).toBeCloseTo(3, 6);
    expect(camera.position.z).toBeCloseTo(10, 6);
  });
});
