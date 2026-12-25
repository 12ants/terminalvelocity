import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { applyCarControls, CAR_COM_HEIGHT, createCarVehicle } from '@/game/vehicles/carPhysics';
import { WET_GRIP_LOSS, wetRoadGrip } from '@/game/vehicles/wetRoad';
import { createWheelSpray, SPRAY_LIFE, SPRAY_POOL } from '@/game/vehicles/wheelSpray';
import { createPhysicsWorld } from '@/physics/world';

const DT = 1 / 60;

function rig(wet: number) {
  const world = createPhysicsWorld();
  const vehicle = createCarVehicle();
  vehicle.chassis.position.set(0, CAR_COM_HEIGHT, 0);
  world.addBody(vehicle.chassis);
  world.addVehicle(vehicle);
  vehicle.setRoadGrip(wetRoadGrip(wet));
  const spray = createWheelSpray();
  let now = 0;
  const drive = (seconds: number, input: { forward: number; turn?: number; brake?: boolean }) => {
    for (let tick = 0; tick < Math.round(seconds / DT); tick += 1) {
      applyCarControls(vehicle, { turn: 0, brake: false, boost: false, ...input }, DT);
      world.step(DT);
      now += DT;
      spray.lay(vehicle, () => wet, now);
    }
    spray.update(now);
  };
  return { vehicle, spray, drive, now: () => now };
}

describe('wheel spray', () => {
  it('rises from a wet road at speed, and never from a dry one', () => {
    const dry = rig(0);
    dry.drive(5, { forward: 1 });
    expect(dry.spray.thrown()).toBe(0);
    expect(dry.spray.points.visible).toBe(false);
    const wet = rig(1);
    wet.drive(5, { forward: 1 });
    expect(wet.spray.thrown()).toBeGreaterThan(40);
    expect(wet.spray.points.visible).toBe(true);
    wet.spray.update(wet.now() + SPRAY_LIFE + 0.01);
    expect(wet.spray.points.visible).toBe(false);
  });

  it('throws nothing at a crawl or across a teleport, and never outgrows its pool', () => {
    const spray = createWheelSpray();
    const key = {};
    const at = new THREE.Vector3();
    for (let step = 0; step < 100; step += 1) spray.layWheel(key, at.set(0, 0, step * 0.05), { x: 0, z: 3 }, () => 1, step);
    spray.layWheel(key, at.set(500, 0, 0), { x: 0, z: 20 }, () => 1, 101);
    expect(spray.thrown()).toBe(0);
    for (let step = 0; step < SPRAY_POOL * 2; step += 1) spray.layWheel(key, at.set(500, 0, step), { x: 0, z: 20 }, () => 1, 102);
    spray.update(102);
    expect(spray.points.geometry.drawRange.count).toBe(SPRAY_POOL);
  });
});

describe('a wet road', () => {
  it('is as it was when dry, and lets go sooner the wetter it is', () => {
    expect(wetRoadGrip(0)).toBe(1);
    expect(wetRoadGrip(1)).toBeCloseTo(1 - WET_GRIP_LOSS);
    expect(wetRoadGrip(0.5)).toBeGreaterThan(wetRoadGrip(1));
  });

  it('slides a car that corners flat out further out of its bend', () => {
    const turned = (wet: number) => {
      const { vehicle, drive } = rig(wet);
      drive(4, { forward: 1 });
      drive(1.5, { forward: 0.6, turn: 1 });
      const { x, z } = vehicle.chassis.linearVelocity;
      return Math.abs(Math.atan2(x, z));
    };
    expect(turned(1)).toBeLessThan(turned(0) * 0.9);
  });
});
