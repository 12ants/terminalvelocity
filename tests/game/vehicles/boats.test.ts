import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createPhysicsWorld } from '@/physics/world';
import { BOAT_MODELS, boatOfVariant, boatVariantOf } from '@/game/vehicles/boatCatalog';
import { BOAT_CELL, boatsInCell, gatherMooringsJob, type BoatMap } from '@/game/vehicles/boatField';
import { boatMetadata, createBoatScene } from '@/game/vehicles/boatModel';
import { boatFloatsAt, type BoatWorld } from '@/game/vehicles/boatMotion';
import { createBoatWake, WAKE_LIFE } from '@/game/vehicles/boatWake';
import { bodyHeading, NO_CONTROLS, type GtaVehicleControls } from '@/game/vehicles/gtaFlight';
import { createBoatVehicle, placeGtaVehicle, stepGtaVehicle, syncGtaVehicle } from '@/game/vehicles/gtaVehicles';
import type { WorldArea, WorldRoad } from '@/world/types';

const DT = 1 / 60;
const SURFACE = 2;
/** Water everywhere north of z = 0, shelving over 7 m, with a quay to the south. */
const bay: BoatWorld = {
  waterAt: (_x, z) => (z > 0 ? { surface: SURFACE, depth: Math.min(3.2, z * 0.45) } : null),
  groundAt: () => SURFACE + 1,
  now: 0,
};

function launch(index: number, x: number, z: number, heading: number) {
  const physics = createPhysicsWorld();
  // The physics ground runs on under the water at its level, and stands higher by a quay.
  physics.setGroundHeight(() => SURFACE + 0.4);
  const vehicle = createBoatVehicle(BOAT_MODELS[index], 'test');
  placeGtaVehicle(vehicle, x, SURFACE, z, heading);
  physics.addBody(vehicle.body);
  let ticks = 0;
  const run = (seconds: number, controls: Partial<GtaVehicleControls> | null, each?: () => void) => {
    for (let tick = 0; tick < seconds * 60; tick += 1) {
      ticks += 1;
      bay.now = ticks * DT;
      stepGtaVehicle(vehicle, controls && { ...NO_CONTROLS, ...controls }, 9.81, DT, bay);
      physics.step(DT);
      syncGtaVehicle(vehicle, DT);
      each?.();
    }
  };
  return { vehicle, run };
}

describe('boats afloat', () => {
  it.each(BOAT_MODELS.map((model, index) => [model.id, index] as const))('%s lies level at the waterline, off the ground under it', (_id, index) => {
    const { vehicle, run } = launch(index, 0, 60, 0.4);
    run(10, null);
    expect(Math.abs(vehicle.body.position.y - SURFACE)).toBeLessThan(0.08);
    expect(Math.hypot(vehicle.body.position.x, vehicle.body.position.z - 60)).toBeLessThan(0.05);
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion).y).toBeGreaterThan(0.99);
  });

  it.each(BOAT_MODELS.map((model, index) => [model.id, index] as const))('%s reaches about its top speed, and more with Shift', (_id, index) => {
    const { vehicle, run } = launch(index, 0, 60, 0);
    run(30, { forward: 1 });
    const { topSpeed } = BOAT_MODELS[index];
    const flat = vehicle.body.linearVelocity.length();
    expect(flat).toBeGreaterThan(topSpeed * 0.9);
    expect(flat).toBeLessThan(topSpeed * 1.05);
    run(20, { forward: 1, boost: true });
    expect(vehicle.body.linearVelocity.length()).toBeGreaterThan(flat * 1.15);
    run(40, null);
    expect(vehicle.body.linearVelocity.length()).toBeLessThan(0.5);
  });

  it('turns the way it is steered, and backs', () => {
    const { vehicle, run } = launch(2, 0, 200, 0);
    run(4, { forward: 1 });
    run(1.5, { forward: 1, turn: 1 });
    expect(bodyHeading(vehicle.body)).toBeGreaterThan(0.5);
    const back = launch(2, 0, 200, 0);
    back.run(5, { forward: -1 });
    expect(back.vehicle.body.linearVelocity.z).toBeLessThan(-1);
  });

  it('does not turn lying still', () => {
    const { vehicle, run } = launch(2, 0, 200, 0);
    run(4, { turn: 1 });
    expect(Math.abs(bodyHeading(vehicle.body))).toBeLessThan(0.05);
  });

  it.each(BOAT_MODELS.map((model, index) => [model.id, index] as const))('%s never runs up a quay, and backs off it again', (_id, index) => {
    const { vehicle, run } = launch(index, 0, 60, Math.PI);
    let least = Infinity;
    run(30, { forward: 1, boost: true }, () => { least = Math.min(least, vehicle.body.position.z); });
    expect(least).toBeGreaterThan(BOAT_MODELS[index].length * 0.4);
    expect(Math.abs(vehicle.body.position.y - SURFACE)).toBeLessThan(0.3);
    const from = vehicle.body.position.z;
    run(8, { forward: -1 });
    expect(vehicle.body.position.z).toBeGreaterThan(from + 3);
  });

  it('put down on land lies there and goes nowhere', () => {
    const { vehicle, run } = launch(0, 0, -40, 0);
    run(4, { forward: 1 });
    expect(Math.abs(vehicle.body.position.z + 40)).toBeLessThan(0.5);
    expect(vehicle.body.position.y).toBeGreaterThan(SURFACE + 0.9);
  });
});

describe('moorings', () => {
  const water: WorldArea[] = [{ id: 'bay', kind: 'ocean', rings: [[{ x: -400, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 600 }, { x: -400, z: 600 }]] }];
  const pier = { id: 'pier', kind: 'pier', width: 3, points: [{ x: 0, z: 0 }, { x: 0, z: 60 }] } as WorldRoad;
  const waterAt: BoatWorld['waterAt'] = (x, z) => {
    if (x < -400 || x > 400 || z < 0 || z > 600) return null;
    if (Math.abs(x) < 1.5 && z < 60) return null;
    return { surface: SURFACE, depth: Math.min(3.2, z * 0.45, (600 - z) * 0.45, (400 - Math.abs(x)) * 0.45) };
  };
  const gather = (areas: WorldArea[], roads: WorldRoad[]): BoatMap => {
    const job = gatherMooringsJob({ water: areas, roads });
    let step = job.next();
    while (!step.done) step = job.next();
    return step.value;
  };
  const all = (map: BoatMap) => {
    const spots = [];
    for (let cx = -6; cx <= 6; cx += 1) for (let cz = -1; cz <= 9; cz += 1) spots.push(...boatsInCell(map, cx, cz, waterAt));
    return spots;
  };

  it('lie afloat, the same ones each time, and apart from each other in a row', () => {
    const map = gather(water, [pier]);
    const spots = all(map);
    expect(spots.length).toBeGreaterThan(8);
    expect(all(gather(water, [pier]))).toEqual(spots);
    for (const spot of spots) {
      expect(boatFloatsAt(BOAT_MODELS[spot.modelIndex], spot.x, spot.z, spot.heading, waterAt)).toBe(SURFACE);
      expect(spot.fuel).toBeGreaterThan(0);
      for (const other of spots) {
        if (other === spot || other.key.replace(/:\d+$/, '') !== spot.key.replace(/:\d+$/, '')) continue;
        const apart = Math.hypot(other.x - spot.x, other.z - spot.z);
        expect(apart).toBeGreaterThan((BOAT_MODELS[spot.modelIndex].length + BOAT_MODELS[other.modelIndex].length) / 2);
      }
    }
  });

  it('come alongside the jetty, close enough to board from it', () => {
    const piers = [-250, -120, 0, 140, 260].map((x) => ({ ...pier, points: pier.points.map(({ z }) => ({ x, z })) }));
    const off = (x: number) => Math.min(...piers.map(({ points }) => Math.abs(x - points[0].x)));
    const map = gather(water, piers);
    const spots = [];
    for (let cx = -6; cx <= 6; cx += 1) {
      spots.push(...boatsInCell(map, cx, 0, (x, z) => (off(x) < 1.5 && z < 60 ? null : waterAt(x, z))));
    }
    const beside = spots.filter(({ x, modelIndex }) => off(x) - 1.5 - BOAT_MODELS[modelIndex].beam / 2 < 0.6);
    expect(beside.length).toBeGreaterThan(3);
  });

  it('are not laid along a seam between two tiles, or in a pool', () => {
    const seams = [[false, false, true, false]];
    const map = gather([{ ...water[0], seams }], []);
    expect([...map.shores.keys()].some((key) => key === `0:${Math.floor(600 / BOAT_CELL)}`)).toBe(false);
    const pool: WorldArea = { id: 'pool', kind: 'lake', rings: [[{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }]] };
    expect(gather([pool], []).shores.size).toBe(0);
  });
});

describe('boat models', () => {
  it.each(BOAT_MODELS.map((model) => [model.id, model] as const))('%s is one light mesh of its own size, sharing its geometry', (_id, model) => {
    const scene = createBoatScene(model, 0);
    const [mesh] = scene.children as THREE.Mesh[];
    const size = mesh.geometry.boundingBox!.getSize(new THREE.Vector3());
    expect(size.z).toBeGreaterThan(model.length * 0.98);
    expect(size.z).toBeLessThan(model.length + 0.9);
    expect(size.x).toBeGreaterThan(model.beam * 0.95);
    expect(size.x).toBeLessThan(model.beam + 0.45);
    expect(mesh.geometry.attributes.position.count / 3).toBeLessThan(3000);
    expect([...mesh.geometry.attributes.position.array].every(Number.isFinite)).toBe(true);
    expect((createBoatScene(model, 0).children[0] as THREE.Mesh).geometry).toBe(mesh.geometry);
    expect(scene.children.length).toBeLessThanOrEqual(2);
  });

  it('can be boarded from either side, and is named to a room by one number', () => {
    for (const [index, model] of BOAT_MODELS.entries()) {
      const [seat] = boatMetadata(model).seats;
      expect(seat.entrances.map(({ position }) => Math.sign(position.x)).sort()).toEqual([-1, 1]);
      expect(boatOfVariant(boatVariantOf(index, 3))).toEqual({ model, paint: 3 });
      expect(boatVariantOf(index, model.colors.length - 1)).toBeLessThan(256);
    }
  });
});

describe('the wake', () => {
  it('follows a moving boat and is gone soon after', () => {
    const wake = createBoatWake();
    for (let tick = 0; tick < 120; tick += 1) wake.lay(0, SURFACE, tick * 0.2, 0, 12, 2, tick * DT);
    wake.update(2);
    expect(wake.mesh.visible).toBe(true);
    expect(wake.mesh.geometry.drawRange.count).toBeGreaterThan(0);
    wake.update(2 + WAKE_LIFE);
    expect(wake.mesh.visible).toBe(false);
    wake.dispose();
  });

  it('is not laid by a boat lying still', () => {
    const wake = createBoatWake();
    for (let tick = 0; tick < 60; tick += 1) wake.lay(0, SURFACE, 0, 0, 0, 2, tick * DT);
    wake.update(1);
    expect(wake.mesh.visible).toBe(false);
    wake.dispose();
  });
});
