import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { gltfLoader } from '@/game/gltfLoaders';
import { createPhysicsWorld, type PhysicsWorld } from '@/physics/world';
import { GTA_VEHICLE_KINDS, type GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import { readGtaVehicleMetadata } from '@/game/vehicles/gtaVehicleModel';
import { createGtaVehicle, placeGtaVehicle, stepGtaVehicle, syncGtaVehicle, type GtaVehicle } from '@/game/vehicles/gtaVehicles';
import { bodyHeading, NO_CONTROLS, type GtaVehicleControls } from '@/game/vehicles/gtaFlight';

/** The three with Sketchbook's markers. The Winnebago has none and is Draco-compressed,
 * which Node cannot decode; it has its own tests (winnebagoModel.test.ts). */
type SketchbookKind = Exclude<GtaVehicleKind, 'winnebago' | 'traffic'>;
const SKETCHBOOK_KINDS = GTA_VEHICLE_KINDS.filter((kind): kind is SketchbookKind => kind !== 'winnebago');
const FILES: Record<SketchbookKind, string> = { sedan: 'car.glb', helicopter: 'heli.glb', airplane: 'airplane.glb' };
const scenes = new Map<GtaVehicleKind, THREE.Object3D>();

/** The real GLBs, parsed in Node. Their textures cannot decode here and are skipped;
 * geometry and the Sketchbook extras are all these tests read. */
async function parse(file: string): Promise<THREE.Object3D> {
  const bytes = readFileSync(resolve(process.cwd(), 'src/assets/models/gta', file));
  // Copied into an ArrayBuffer of the test realm: GLTFLoader tells binary from JSON with
  // instanceof, which a Node Buffer's backing store fails under jsdom.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Promise((resolve, reject) => {
    // The game's own loader: the GLBs are meshopt-compressed (scripts/compress-models.mjs).
    gltfLoader().parse(buffer, '', (gltf) => resolve(gltf.scene), reject);
  });
}

beforeAll(async () => {
  // jsdom never loads an <img>, so a texture would hold the parse open forever; failing it
  // at once lets GLTFLoader carry on without it, as it does for any texture it cannot read.
  vi.spyOn(THREE.ImageLoader.prototype, 'load').mockImplementation(function (_url, _onLoad, _onProgress, onError) {
    queueMicrotask(() => onError?.(new Error('no images in tests')));
    return document.createElement('img');
  });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const kind of SKETCHBOOK_KINDS) scenes.set(kind, await parse(FILES[kind]));
  error.mockRestore();
  warn.mockRestore();
});

const DT = 1 / 60;
function spawn(kind: GtaVehicleKind): { world: PhysicsWorld; vehicle: GtaVehicle } {
  const world = createPhysicsWorld();
  world.setGroundHeight(() => 0);
  const vehicle = createGtaVehicle(kind, scenes.get(kind)!.clone(true), `test-${kind}`);
  world.addBody(vehicle.body);
  if (vehicle.gear) world.addVehicle(vehicle.gear);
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

const pilot = (patch: Partial<GtaVehicleControls>): GtaVehicleControls => ({ ...NO_CONTROLS, ...patch });

describe('gta11 vehicle metadata', () => {
  it('reads the hull, wheels and moving parts Sketchbook marks, in metres', () => {
    const sedan = readGtaVehicleMetadata(scenes.get('sedan')!.clone(true), 1.7);
    expect(sedan.wheels).toHaveLength(4);
    expect(sedan.wheels.filter((wheel) => wheel.steered)).toHaveLength(2);
    // Front wheels lead: the GLB faces +z, which is this world's forward.
    for (const wheel of sedan.wheels.filter((w) => w.steered)) expect(wheel.position.z).toBeGreaterThan(1);
    expect(sedan.colliders.length).toBeGreaterThan(5);

    const heli = readGtaVehicleMetadata(scenes.get('helicopter')!.clone(true), 1.7);
    expect(heli.wheels).toHaveLength(0);
    expect(heli.rotors).toHaveLength(2);
    expect(heli.hullBottom).toBeLessThan(-0.8);

    const plane = readGtaVehicleMetadata(scenes.get('airplane')!.clone(true), 1.7);
    expect(plane.wheels).toHaveLength(3);
    expect(plane.leftAileron).not.toBeNull();
    expect(plane.rightAileron).not.toBeNull();
    expect(plane.elevators).toHaveLength(2);
    expect(plane.rudder).not.toBeNull();
  });

  it('resolves driver seats, entrances and optional doors from the shipped assets', () => {
    for (const kind of SKETCHBOOK_KINDS) {
      const metadata = readGtaVehicleMetadata(scenes.get(kind)!.clone(true), 1.7);
      const driver = metadata.seats.find((seat) => seat.driver)!;
      expect(driver, kind).toBeDefined();
      expect(driver.entrances.length, kind).toBe(kind === 'airplane' ? 2 : 1);
      expect(driver.door !== null, kind).toBe(kind !== 'airplane');
      expect(driver.position.length()).toBeGreaterThan(0);
      expect(driver.entrances[0].position.distanceTo(driver.position)).toBeGreaterThan(0.5);
    }
  });

  it('hides the collision hull, as Sketchbook does', () => {
    const scene = scenes.get('sedan')!.clone(true);
    readGtaVehicleMetadata(scene, 1.7);
    scene.traverse((node) => {
      if (node.userData.data === 'collision') expect(node.visible).toBe(false);
    });
  });
});

describe('gta11 vehicles in the physics world', () => {
  it('stands every vehicle at rest where it is put, without a bounce or a tip', () => {
    for (const kind of SKETCHBOOK_KINDS) {
      const { world, vehicle } = spawn(kind);
      const startY = vehicle.body.position.y;
      run(world, vehicle, 3, null);
      expect(Math.abs(vehicle.body.position.y - startY), kind).toBeLessThan(0.25);
      expect(Math.hypot(vehicle.body.position.x, vehicle.body.position.z), kind).toBeLessThan(0.3);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion);
      expect(up.y, kind).toBeGreaterThan(0.97);
    }
  });

  it('drives the sedan forward on W and turns it left on A', () => {
    const { world, vehicle } = spawn('sedan');
    run(world, vehicle, 4, pilot({ forward: 1 }));
    expect(vehicle.body.position.z).toBeGreaterThan(20);
    expect(vehicle.gear!.wheels.every((wheel) => wheel.grounded)).toBe(true);
    run(world, vehicle, 1.5, pilot({ forward: 1, turn: 1 }));
    // Heading grows to the left in this world's convention.
    expect(bodyHeading(vehicle.body)).toBeGreaterThan(0.3);
  });

  it('holds the sedan on its brakes once nobody is in it', () => {
    const { world, vehicle } = spawn('sedan');
    run(world, vehicle, 3, pilot({ forward: 1 }));
    run(world, vehicle, 4, null);
    expect(vehicle.body.linearVelocity.length()).toBeLessThan(0.2);
  });

  it('lifts the helicopter on the collective, holds it in a hover, and flies it nose first', () => {
    const { world, vehicle } = spawn('helicopter');
    // Spool up on the ground first; the rotor takes a couple of seconds to come in.
    run(world, vehicle, 2.5, pilot({}));
    run(world, vehicle, 3, pilot({ climb: 1 }));
    const climbed = vehicle.body.position.y;
    expect(climbed).toBeGreaterThan(8);
    run(world, vehicle, 3, pilot({}));
    expect(Math.abs(vehicle.body.linearVelocity.y)).toBeLessThan(1);
    expect(Math.abs(vehicle.body.position.y - climbed)).toBeLessThan(6);
    run(world, vehicle, 5, pilot({ forward: 1 }));
    expect(vehicle.body.position.z).toBeGreaterThan(30);
    expect(vehicle.body.linearVelocity.z).toBeGreaterThan(10);
    // Stick back to centre and it levels.
    run(world, vehicle, 3, pilot({}));
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion);
    expect(up.y).toBeGreaterThan(0.97);
  });

  it('yaws the helicopter left on A', () => {
    const { world, vehicle } = spawn('helicopter');
    run(world, vehicle, 2.5, pilot({}));
    run(world, vehicle, 2, pilot({ climb: 1 }));
    run(world, vehicle, 1, pilot({ turn: 1 }));
    expect(bodyHeading(vehicle.body)).toBeGreaterThan(0.8);
  });

  it('settles a helicopter nobody is flying back onto the ground', () => {
    const { world, vehicle } = spawn('helicopter');
    run(world, vehicle, 2.5, pilot({}));
    run(world, vehicle, 2, pilot({ climb: 1 }));
    expect(vehicle.body.position.y).toBeGreaterThan(4);
    run(world, vehicle, 12, null);
    expect(vehicle.body.position.y).toBeLessThan(vehicle.restHeight + 0.4);
  });

  it('takes the airplane off on full throttle with the stick back, and keeps it flying', () => {
    const { world, vehicle } = spawn('airplane');
    run(world, vehicle, 12, pilot({ boost: true }));
    expect(vehicle.body.linearVelocity.z).toBeGreaterThan(25);
    run(world, vehicle, 2, pilot({ boost: true, forward: -0.6 }));
    run(world, vehicle, 6, pilot({ boost: true }));
    expect(vehicle.body.position.y).toBeGreaterThan(10);
    expect(vehicle.gear!.wheels.some((wheel) => wheel.grounded)).toBe(false);
  });

  it('banks the airplane left on A and turns it that way', () => {
    const { world, vehicle } = spawn('airplane');
    run(world, vehicle, 12, pilot({ boost: true }));
    run(world, vehicle, 0.6, pilot({ boost: true, forward: -0.6 }));
    run(world, vehicle, 4, pilot({ boost: true }));
    const before = bodyHeading(vehicle.body);
    run(world, vehicle, 0.6, pilot({ boost: true, turn: 1 }));
    run(world, vehicle, 3, pilot({ boost: true, forward: -0.3 }));
    expect(bodyHeading(vehicle.body) - before).toBeGreaterThan(0.4);
  });
});
