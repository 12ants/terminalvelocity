import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createPhysicsWorld, type PhysicsWorld } from '@/physics/world';
import { GTA_VEHICLES } from '@/game/vehicles/gtaVehicleCatalog';
import { NO_CONTROLS, type GtaVehicleControls } from '@/game/vehicles/gtaFlight';
import { createGtaVehicle, placeGtaVehicle, stepGtaVehicle, syncGtaVehicle, type GtaVehicle } from '@/game/vehicles/gtaVehicles';
import { CABIN_SEAT_STAND, DRIVER_SEAT, INTERIOR_DOORS } from '@/game/vehicles/winnebagoCabin';
import { poseClipPart, sourceName, splitClip } from '@/game/vehicles/winnebagoClipParts';
import { prepareWinnebagoScene, stepCamperParts, WINNEBAGO_LENGTH } from '@/game/vehicles/winnebagoModel';
import { loadWinnebagoSkeleton } from './winnebagoAsset';

const DT = 1 / 60;
const worldPosition = (node: THREE.Object3D) => node.getWorldPosition(new THREE.Vector3());
const pilot = (patch: Partial<GtaVehicleControls>): GtaVehicleControls => ({ ...NO_CONTROLS, ...patch });

function spawn(): { world: PhysicsWorld; vehicle: GtaVehicle } {
  const world = createPhysicsWorld();
  world.setGroundHeight(() => 0);
  const vehicle = createGtaVehicle('winnebago', loadWinnebagoSkeleton(), 'test-winnebago');
  world.addBody(vehicle.body);
  world.addVehicle(vehicle.gear!);
  placeGtaVehicle(vehicle, 0, 0, 0, 0);
  return { world, vehicle };
}

function run(world: PhysicsWorld, vehicle: GtaVehicle, seconds: number, controls: GtaVehicleControls | null) {
  for (let tick = 0; tick < Math.round(seconds / DT); tick += 1) {
    stepGtaVehicle(vehicle, controls, 9.81, DT);
    world.step(DT);
    syncGtaVehicle(vehicle, DT);
  }
}

describe('the Winnebago model', () => {
  it('is rebuilt in metres, nose along +z, driver on +x, floor at the origin', () => {
    const { scene, metadata } = prepareWinnebagoScene(loadWinnebagoSkeleton());
    scene.updateMatrixWorld(true);
    expect(metadata.wheels).toHaveLength(4);
    const [frontLeft, frontRight, rearLeft, rearRight] = metadata.wheels;
    expect(frontLeft.steered && frontRight.steered).toBe(true);
    expect(rearLeft.steered || rearRight.steered).toBe(false);
    // The front axle leads, the wheels are either side of the centreline, and their hubs
    // are below the floor by less than a tyre's height.
    expect(frontLeft.position.z).toBeGreaterThan(2.5);
    expect(rearLeft.position.z).toBeLessThan(-1);
    expect(frontLeft.position.z - rearLeft.position.z).toBeCloseTo(4.09, 1);
    expect(frontLeft.position.x).toBeGreaterThan(0.5);
    expect(frontRight.position.x).toBeCloseTo(-frontLeft.position.x, 2);
    expect(rearLeft.position.x).toBeGreaterThan(0.5);
    expect(rearRight.position.x).toBeLessThan(-0.5);
    for (const wheel of metadata.wheels) expect(wheel.position.y).toBeCloseTo(-0.227, 2);
    // The steering wheel is ahead of the driver's seat, on the driver's side, at hand height.
    let steeringWheel: THREE.Object3D | undefined;
    scene.traverse((node) => { if (!steeringWheel && sourceName(node) === 'SteeringWheel') steeringWheel = node; });
    const wheelAt = worldPosition(steeringWheel!);
    expect(wheelAt.x).toBeCloseTo(DRIVER_SEAT.x, 1);
    expect(wheelAt.z).toBeGreaterThan(DRIVER_SEAT.z);
    expect(wheelAt.y).toBeGreaterThan(0.8);
    expect(wheelAt.y).toBeLessThan(1.2);
    // The hull is the declared length, within the bumpers.
    const hull = metadata.colliders[0];
    expect(hull.shape.kind).toBe('box');
    expect(metadata.hullBottom).toBeLessThan(0);
    expect(WINNEBAGO_LENGTH).toBeCloseTo(7.9, 5);
  });

  it('drops the viewer ground slab and the turntable tilt', () => {
    const { scene } = prepareWinnebagoScene(loadWinnebagoSkeleton());
    const names: string[] = [];
    scene.traverse((node) => names.push(sourceName(node)));
    expect(names).not.toContain('Box002');
    expect(names).not.toContain('Sketchfab_model');
    expect(names).toContain('Winnebago');
  });

  it('declares one driver seat, reached from the cabin and with no door of its own', () => {
    const { metadata } = prepareWinnebagoScene(loadWinnebagoSkeleton());
    expect(metadata.seats).toHaveLength(1);
    const seat = metadata.seats[0];
    expect(seat.driver).toBe(true);
    expect(seat.door).toBeNull();
    expect(seat.entrances).toHaveLength(1);
    expect(seat.entrances[0].position.x).toBeCloseTo(CABIN_SEAT_STAND.x, 5);
    expect(seat.entrances[0].position.y).toBe(0);
  });

  it('names a missing node rather than building a vehicle without it', () => {
    const scene = loadWinnebagoSkeleton();
    let door: THREE.Object3D | undefined;
    scene.traverse((node) => { if (!door && sourceName(node) === 'Cylinder011') door = node; });
    door!.removeFromParent();
    expect(() => prepareWinnebagoScene(scene)).toThrow(/Cylinder011/);
    const bare = loadWinnebagoSkeleton();
    bare.animations = [];
    expect(() => prepareWinnebagoScene(bare)).toThrow(/clip/);
  });
});

describe('the Winnebago clip, part by part', () => {
  it('finds every moving part the game drives in the shipped clip', () => {
    const scene = loadWinnebagoSkeleton();
    const parts = splitClip(scene.animations[0], scene);
    for (const name of ['SteeringWheel', 'Object003', ...INTERIOR_DOORS.map((door) => door.node)]) {
      expect(parts.has(name), name).toBe(true);
    }
    expect(parts.get('Cylinder010')!.property).toBe('position');
    expect(parts.get('Object003')!.property).toBe('quaternion');
  });

  it('poses a part as a function of its fraction alone', () => {
    const scene = loadWinnebagoSkeleton();
    const door = splitClip(scene.animations[0], scene).get('Object003')!;
    poseClipPart(door, 0);
    expect(door.node.quaternion.angleTo(door.rest as THREE.Quaternion)).toBeCloseTo(0, 5);
    poseClipPart(door, 1);
    const open = door.node.quaternion.clone();
    // Swung most of the way round, flat against the coachwork.
    expect(open.angleTo(door.rest as THREE.Quaternion)).toBeGreaterThan(2.5);
    poseClipPart(door, 0.5);
    const half = door.node.quaternion.angleTo(door.rest as THREE.Quaternion);
    expect(half).toBeGreaterThan(0.3);
    expect(half).toBeLessThan(2.5);
    poseClipPart(door, 0.2);
    poseClipPart(door, 1);
    expect(door.node.quaternion.angleTo(open)).toBeCloseTo(0, 5);
    // Out of range is the nearest end, not an extrapolation.
    poseClipPart(door, 4);
    expect(door.node.quaternion.angleTo(open)).toBeCloseTo(0, 5);
  });

  it('mirrors a part the same travel the other way from rest', () => {
    const scene = loadWinnebagoSkeleton();
    const wheel = splitClip(scene.animations[0], scene).get('SteeringWheel')!;
    const rest = wheel.rest as THREE.Quaternion;
    poseClipPart(wheel, 0.25);
    const left = wheel.node.quaternion.clone();
    poseClipPart(wheel, 0.25, true);
    const right = wheel.node.quaternion.clone();
    expect(left.angleTo(rest)).toBeGreaterThan(0.2);
    expect(right.angleTo(rest)).toBeCloseTo(left.angleTo(rest), 4);
    // Opposite turns: one after the other is back at rest.
    const relative = (pose: THREE.Quaternion) => rest.clone().invert().multiply(pose);
    // (To within the keyframes' own float32 precision, which acos magnifies near zero.)
    expect(relative(left).multiply(relative(right)).angleTo(new THREE.Quaternion())).toBeCloseTo(0, 2);

    const slider = splitClip(scene.animations[0], scene).get('Cylinder010')!;
    poseClipPart(slider, 1);
    const travel = slider.node.position.clone().sub(slider.rest as THREE.Vector3);
    expect(travel.length()).toBeGreaterThan(3);
    poseClipPart(slider, 1, true);
    expect(slider.node.position.clone().sub(slider.rest as THREE.Vector3).add(travel).length()).toBeCloseTo(0, 5);
  });

  it('gives each vehicle its own parts, posed independently', () => {
    const first = prepareWinnebagoScene(loadWinnebagoSkeleton()).camper;
    const second = prepareWinnebagoScene(loadWinnebagoSkeleton()).camper;
    first.entryDoor.target = 1;
    for (let tick = 0; tick < 120; tick += 1) { stepCamperParts(first, 0, DT); stepCamperParts(second, 0, DT); }
    expect(first.entryDoor.opening).toBeGreaterThan(0.95);
    expect(second.entryDoor.opening).toBe(0);
    expect(second.entryDoor.part.node.quaternion.angleTo(second.entryDoor.part.rest as THREE.Quaternion)).toBeCloseTo(0, 5);
  });

  it('swings the side door open and shut, and eases the interior doors', () => {
    const { camper } = prepareWinnebagoScene(loadWinnebagoSkeleton());
    camper.entryDoor.target = 1;
    camper.interiorDoors[2].target = 1;
    for (let tick = 0; tick < 90; tick += 1) stepCamperParts(camper, 0.5, DT);
    expect(camper.entryDoor.opening).toBeGreaterThan(0.9);
    expect(camper.interiorDoors[2].opening).toBe(1);
    expect(camper.interiorDoors[0].opening).toBe(0);
    camper.entryDoor.target = 0;
    camper.interiorDoors[2].target = 0;
    for (let tick = 0; tick < 180; tick += 1) stepCamperParts(camper, 0, DT);
    expect(camper.entryDoor.opening).toBe(0);
    expect(camper.interiorDoors[2].opening).toBe(0);
    expect(camper.steering.node.quaternion.angleTo(camper.steering.rest as THREE.Quaternion)).toBeCloseTo(0, 2);
  });
});

describe('the Winnebago in the physics world', () => {
  it('stands at the model\'s own ride height without a bounce or a tip', () => {
    const { world, vehicle } = spawn();
    // The cabin floor is the body origin, 0.69m over the road.
    expect(vehicle.restHeight).toBeCloseTo(0.69, 1);
    const startY = vehicle.body.position.y;
    run(world, vehicle, 3, null);
    expect(Math.abs(vehicle.body.position.y - startY)).toBeLessThan(0.1);
    expect(Math.hypot(vehicle.body.position.x, vehicle.body.position.z)).toBeLessThan(0.1);
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion).y).toBeGreaterThan(0.995);
    expect(vehicle.gear!.wheels.every((wheel) => wheel.grounded)).toBe(true);
  });

  it('pulls away slower than the sedan and tops out under 80 km/h', () => {
    const { world, vehicle } = spawn();
    run(world, vehicle, 4, pilot({ forward: 1 }));
    expect(vehicle.body.position.z).toBeGreaterThan(8);
    expect(vehicle.body.position.z).toBeLessThan(20);
    run(world, vehicle, 40, pilot({ forward: 1 }));
    const top = vehicle.gear!.forwardSpeed();
    expect(top).toBeGreaterThan(15);
    expect(top).toBeLessThan(22.2);
    expect(GTA_VEHICLES.winnebago.mass).toBeGreaterThan(GTA_VEHICLES.traffic.mass);
  });

  it('turns left on A, turning the steering wheel with the road wheels, and stays upright', () => {
    const { world, vehicle } = spawn();
    run(world, vehicle, 3, pilot({ forward: 1 }));
    run(world, vehicle, 2, pilot({ forward: 1, turn: 1 }));
    expect(vehicle.body.position.x).toBeGreaterThan(0.5);
    const steering = vehicle.camper!.steering;
    expect(steering.node.quaternion.angleTo(steering.rest as THREE.Quaternion)).toBeGreaterThan(0.1);
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion).y).toBeGreaterThan(0.95);
  });

  it('holds on its parked brake when nobody is at the wheel', () => {
    const { world, vehicle } = spawn();
    run(world, vehicle, 4, pilot({ forward: 1 }));
    run(world, vehicle, 6, null);
    expect(vehicle.body.linearVelocity.length()).toBeLessThan(0.05);
  });
});
