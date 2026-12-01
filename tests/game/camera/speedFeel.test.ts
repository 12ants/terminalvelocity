import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { resolveCameraPlacement, VEHICLE_RIG } from '@/game/camera/cameraRig';
import type { CameraMode } from '@/game/camera/cameraModes';
import {
  applySpeedDolly, applySpeedShake, createSpeedFeel, easeSpeedFovBoost, resolveSpeedFeel,
  type SpeedFeelBody,
} from '@/game/camera/speedFeel';

const feel = (speed: number, mode: CameraMode = 'chase', body: SpeedFeelBody | null = 'vehicle', t = 0, amount = 1) =>
  resolveSpeedFeel(speed, mode, body, t, amount, createSpeedFeel());

describe('resolveSpeedFeel', () => {
  it('does nothing at a standstill', () => {
    expect(feel(0)).toEqual(createSpeedFeel());
  });

  it('kicks the lens wider the faster the car goes, up to a ceiling', () => {
    let previous = -1;
    for (let v = 0; v <= 150; v += 5) {
      const boost = feel(v).fovBoostDeg;
      expect(boost).toBeGreaterThanOrEqual(previous);
      expect(boost).toBeLessThanOrEqual(9);
      previous = boost;
    }
    expect(feel(26).fovBoostDeg).toBeGreaterThan(1);
    expect(feel(150).fovBoostDeg).toBe(9);
  });

  it('gives a sprint a smaller kick than a car, and the bus a small steady one at cruise', () => {
    expect(feel(7, 'chase', 'foot').fovBoostDeg).toBe(3);
    expect(feel(7, 'chase', 'foot').fovBoostDeg).toBeLessThan(feel(150, 'chase', 'vehicle').fovBoostDeg);
    // At the bus's 12.5 m/s top speed the car's curve would give a third of a degree.
    const cruise = feel(12.5, 'chase', 'bus').fovBoostDeg;
    expect(cruise).toBeGreaterThan(1.5);
    expect(cruise).toBeLessThanOrEqual(2);
  });

  it('leaves freecam, the directed shots and anything without a body alone', () => {
    for (const mode of ['freecam', 'cinematic'] as const) {
      expect(feel(150, mode)).toEqual(createSpeedFeel());
    }
    expect(feel(150, 'chase', null)).toEqual(createSpeedFeel());
  });

  it('scales with the speed-effects dial, and turns off entirely at zero', () => {
    expect(feel(150, 'chase', 'vehicle', 0.3, 0)).toEqual(createSpeedFeel());
    expect(feel(150, 'chase', 'vehicle', 0.3, 0.5).fovBoostDeg).toBeCloseTo(4.5, 9);
    expect(feel(150, 'chase', 'vehicle', 0.3, 0.5).shakeX).toBeCloseTo(feel(150, 'chase', 'vehicle', 0.3).shakeX / 2, 9);
  });

  it('only shakes on boost, and as a pure function of the clock', () => {
    for (const t of [0.1, 0.37, 2.9]) {
      const cruising = feel(39, 'chase', 'vehicle', t);
      expect([cruising.shakeX, cruising.shakeY, cruising.roll]).toEqual([0, 0, 0]);
    }
    const a = feel(120, 'chase', 'vehicle', 12.34);
    const b = feel(120, 'chase', 'vehicle', 12.34);
    expect(a).toEqual(b);
    expect(Math.hypot(a.shakeX, a.shakeY)).toBeGreaterThan(0);
    expect(Math.abs(a.shakeX)).toBeLessThanOrEqual(0.05 * 1.6);
    expect(Math.abs(a.roll)).toBeLessThanOrEqual(THREE.MathUtils.degToRad(0.2));
    // Never on foot or aboard, however the numbers fall.
    expect(feel(120, 'chase', 'foot', 12.34).shakeX).toBe(0);
  });
});

describe('applySpeedDolly', () => {
  it('holds the subject the same size on screen while the lens widens', () => {
    const baseFov = 48;
    const subjectHeight = 1.5;
    const screenSize = (v: number) => {
      const fov = baseFov + feel(v).fovBoostDeg;
      const placement = resolveCameraPlacement('chase', VEHICLE_RIG, new THREE.Vector3(0, 0, 0), 0);
      applySpeedDolly(placement, 'chase', baseFov, fov);
      const distance = placement.position.distanceTo(placement.lookAt);
      return subjectHeight / (distance * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    };
    const atRest = screenSize(0);
    for (let v = 0; v <= 60; v += 5) {
      expect(Math.abs(screenSize(v) / atRest - 1)).toBeLessThan(0.01);
    }
    // And it really did dolly: the full kick pulls a 48 degree chase in by a fifth.
    const full = resolveCameraPlacement('chase', VEHICLE_RIG, new THREE.Vector3(0, 0, 0), 0);
    const before = full.position.distanceTo(full.lookAt);
    applySpeedDolly(full, 'chase', 48, 57);
    expect(full.position.distanceTo(full.lookAt) / before).toBeCloseTo(0.82, 2);
  });

});

describe('easeSpeedFovBoost', () => {
  it('reaches the same kick at 30 and 144 fps', () => {
    const after = (fps: number, seconds: number) => {
      let boost = 0;
      for (let frame = 0; frame < Math.round(seconds * fps); frame += 1) boost = easeSpeedFovBoost(boost, 9, 1 / fps);
      return boost;
    };
    expect(Math.abs(after(30, 0.4) - after(144, 0.4))).toBeLessThan(0.05);
    expect(after(30, 0.4)).toBeGreaterThan(3);
    expect(after(30, 0.4)).toBeLessThan(9);
  });

  it('comes to rest exactly on the target rather than a hair off it', () => {
    let boost = 9;
    for (let frame = 0; frame < 600; frame += 1) boost = easeSpeedFovBoost(boost, 0, 1 / 60);
    expect(boost).toBe(0);
  });
});

describe('applySpeedShake', () => {
  it('moves the camera in its own frame and rolls it about its view axis', () => {
    const camera = { position: new THREE.Vector3(0, 0, 0), quaternion: new THREE.Quaternion() };
    // Looking east: the camera's right is world -z.
    camera.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
    applySpeedShake(camera, { fovBoostDeg: 0, shakeX: 0.04, shakeY: 0.02, roll: 0.003 });
    expect(camera.position.x).toBeCloseTo(0, 9);
    expect(camera.position.y).toBeCloseTo(0.02, 9);
    expect(camera.position.z).toBeCloseTo(0.04, 9);
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    expect(forward.x).toBeCloseTo(1, 6);
  });

  it('leaves a camera alone when there is no shake', () => {
    const camera = { position: new THREE.Vector3(1, 2, 3), quaternion: new THREE.Quaternion(0, 0.6, 0, 0.8) };
    applySpeedShake(camera, createSpeedFeel());
    expect(camera.position.toArray()).toEqual([1, 2, 3]);
    expect(camera.quaternion.toArray()).toEqual([0, 0.6, 0, 0.8]);
  });
});
