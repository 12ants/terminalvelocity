import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { gltfLoader } from '@/game/gltfLoaders';
import { createPhysicsWorld, type PhysicsWorld } from '@/physics/world';
import { GTA_VEHICLES } from '@/game/vehicles/gtaVehicleCatalog';
import { NO_CONTROLS, type GtaVehicleControls } from '@/game/vehicles/gtaFlight';
import { createGtaVehicle, placeGtaVehicle, stepGtaVehicle, syncGtaVehicle, type GtaVehicle } from '@/game/vehicles/gtaVehicles';
import {
  CABIN_DOOR_INSIDE, CABIN_SEAT_STAND, CABIN_WALKABLE, DRIVER_SEAT, HATCH_SIDE, LADDER_FOOT, ROOF_WALKABLE, ROOF_Y,
} from '@/game/vehicles/rvCabin';
import {
  lightCamperCabin, prepareRvScene, RV_LENGTH, setCamperCutaway, showOnTelevision, stepCamperParts,
} from '@/game/vehicles/rvModel';

const DT = 1 / 60;
const pilot = (patch: Partial<GtaVehicleControls>): GtaVehicleControls => ({ ...NO_CONTROLS, ...patch });

/** The shipped GLB, so that one built again with other names or measures fails here and not
 * in the game. Its sheet cannot decode in Node and is skipped. */
let template: THREE.Object3D;
const fresh = () => template.clone(true);
beforeAll(async () => {
  vi.spyOn(THREE.ImageLoader.prototype, 'load').mockImplementation(function (_url, _onLoad, _onProgress, onError) {
    queueMicrotask(() => onError?.(new Error('no images in tests')));
    return document.createElement('img');
  });
  const quiet = [vi.spyOn(console, 'error').mockImplementation(() => {}), vi.spyOn(console, 'warn').mockImplementation(() => {})];
  const bytes = readFileSync(resolve(process.cwd(), 'src/assets/models/vehicles/rv.glb'));
  // An ArrayBuffer of the test realm, which GLTFLoader tells from JSON with instanceof.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  template = await new Promise((done, fail) => { gltfLoader().parse(buffer, '', (gltf) => done(gltf.scene), fail); });
  for (const spy of quiet) spy.mockRestore();
});

function spawn(): { world: PhysicsWorld; vehicle: GtaVehicle } {
  const world = createPhysicsWorld();
  world.setGroundHeight(() => 0);
  const vehicle = createGtaVehicle('rv', fresh(), 'test-rv');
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

/** The triangles of one of the model's meshes, in the body frame. */
function trianglesOf(scene: THREE.Object3D, name: string): THREE.Triangle[] {
  const mesh = scene.getObjectByName(name) as THREE.Mesh;
  mesh.updateWorldMatrix(true, false);
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getIndex()!;
  const corner = (at: number) => new THREE.Vector3().fromBufferAttribute(position, index.getX(at)).applyMatrix4(mesh.matrixWorld);
  return Array.from({ length: index.count / 3 }, (_, at) => new THREE.Triangle(corner(at * 3), corner(at * 3 + 1), corner(at * 3 + 2)));
}

describe('the RV model', () => {
  it('is in metres, nose along +z, driver on +x, floor at the origin', () => {
    const { scene, metadata } = prepareRvScene(fresh());
    const size = new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3());
    expect(size.z).toBeGreaterThan(RV_LENGTH - 0.3);
    expect(size.z).toBeLessThan(RV_LENGTH + 0.3);
    const [frontLeft, frontRight, rearLeft, rearRight] = metadata.wheels;
    expect(frontLeft.steered && frontRight.steered).toBe(true);
    expect(rearLeft.steered || rearRight.steered).toBe(false);
    expect(frontLeft.position.z - rearLeft.position.z).toBeCloseTo(6.1, 1);
    expect(frontLeft.position.x).toBeCloseTo(-frontRight.position.x, 2);
    expect(frontLeft.position.x).toBeGreaterThan(0.9);
    const steering = scene.getObjectByName('steering')!.getWorldPosition(new THREE.Vector3());
    expect(steering.x).toBeCloseTo(DRIVER_SEAT.x, 1);
    expect(steering.z).toBeGreaterThan(DRIVER_SEAT.z);
    expect(metadata.lamps?.map(({ role }) => role).sort()).toEqual(['head', 'reverse', 'tail']);
  });

  it('declares one driver seat, reached from the cabin and with no door of its own', () => {
    const { metadata } = prepareRvScene(fresh());
    expect(metadata.seats).toHaveLength(1);
    expect(metadata.seats[0]).toMatchObject({ driver: true, door: null });
    expect(metadata.seats[0].entrances[0].position.toArray()).toEqual([CABIN_SEAT_STAND.x, 0, CABIN_SEAT_STAND.z]);
  });

  it('names a missing node rather than building a vehicle without it', () => {
    const scene = fresh();
    scene.getObjectByName('hatch')!.removeFromParent();
    expect(() => prepareRvScene(scene)).toThrow(/hatch/);
  });

  it('has nothing standing where one walks, in the cabin or on the roof, or climbs', () => {
    const { scene } = prepareRvScene(fresh());
    const near = new THREE.Vector3();
    const clear = (triangles: THREE.Triangle[], x: number, z: number, heights: number[], room: number) => heights.every((y) => {
      const at = new THREE.Vector3(x, y, z);
      return triangles.every((triangle) => triangle.closestPointToPoint(at, near).distanceTo(at) > room);
    });
    const cabin = trianglesOf(scene, 'body-cabin');
    const shell = trianglesOf(scene, 'body-shell');
    const steps = [0, 0.25, 0.5, 0.75, 1];
    const blocked: string[] = [];
    for (const [name, rects, triangles, heights] of [
      ['cabin', CABIN_WALKABLE, cabin, [0.25, 0.6, 1, 1.5]], ['roof', ROOF_WALKABLE, shell, [ROOF_Y + 0.25, ROOF_Y + 0.8]],
    ] as const) {
      for (const rect of rects) {
        for (const u of steps) for (const v of steps) {
          const x = rect.minX + (rect.maxX - rect.minX) * u;
          const z = rect.minZ + (rect.maxZ - rect.minZ) * v;
          if (!clear(triangles, x, z, [...heights], 0.18)) blocked.push(`${name} ${x.toFixed(2)},${z.toFixed(2)}`);
        }
      }
    }
    expect(blocked).toEqual([]);
    // Straight up through the open hatch.
    const climb = Array.from({ length: 14 }, (_, at) => 0.3 + at * 0.25);
    expect(clear([...cabin, ...shell], LADDER_FOOT.x, LADDER_FOOT.z, climb, 0.22)).toBe(true);
    expect(clear(shell, HATCH_SIDE.x, HATCH_SIDE.z, [ROOF_Y + 0.3], 0.2)).toBe(true);
    expect(clear(cabin, CABIN_DOOR_INSIDE.x, CABIN_DOOR_INSIDE.z, [0.3, 1], 0.2)).toBe(true);
  });
});

describe('the RV, part by part', () => {
  it('swings the door out and the hatch up, each vehicle its own', () => {
    const first = prepareRvScene(fresh()).camper;
    const second = prepareRvScene(fresh()).camper;
    first.entryDoor.target = 1;
    first.hatch.target = 1;
    for (let tick = 0; tick < 120; tick += 1) { stepCamperParts(first, 0, DT); stepCamperParts(second, 0, DT); }
    expect(first.entryDoor.opening).toBeGreaterThan(0.95);
    // The door hangs back along -z from its hinge, and opens to the road, which is at -x.
    expect(new THREE.Vector3(0, 0, -1).applyQuaternion(first.entryDoor.node.quaternion).x).toBeLessThan(-0.8);
    expect(new THREE.Vector3(1, 0, 0).applyQuaternion(first.hatch.node.quaternion).y).toBeGreaterThan(0.9);
    expect(second.entryDoor.opening).toBe(0);
    first.entryDoor.target = 0;
    for (let tick = 0; tick < 240; tick += 1) stepCamperParts(first, 0, DT);
    expect(first.entryDoor.opening).toBe(0);
  });

  it('turns the steering wheel left for a left turn, and back to rest', () => {
    const { camper } = prepareRvScene(fresh());
    const { node, rest } = camper.steering;
    stepCamperParts(camper, 0.2, DT);
    // The rim's top goes to the driver's left, +x.
    const top = new THREE.Vector3(0, 1, 0);
    expect(top.clone().applyQuaternion(node.quaternion).x).toBeGreaterThan(0.3);
    stepCamperParts(camper, 0, DT);
    expect(node.quaternion.angleTo(rest)).toBeCloseTo(0, 5);
  });

  it('is cut away by hiding its outside, the cabin staying', () => {
    const { scene, camper } = prepareRvScene(fresh());
    setCamperCutaway(camper, true);
    expect(scene.getObjectByName('body-shell')!.visible).toBe(false);
    expect(scene.getObjectByName('body-glass')!.visible).toBe(false);
    expect(scene.getObjectByName('body-cabin')!.visible).toBe(true);
    setCamperCutaway(camper, false);
    expect(scene.getObjectByName('body-shell')!.visible).toBe(true);
  });

  it('carries the CRT television, dark and undrawn until someone watches', () => {
    const { camper } = prepareRvScene(fresh());
    const { group, screen } = camper.television;
    expect(group.visible).toBe(false);
    const { uniforms } = screen.material as THREE.ShaderMaterial;
    expect(uniforms.signal.value).toBe(0);
    const picture = new THREE.Texture();
    showOnTelevision(camper, picture);
    expect(uniforms.map.value).toBe(picture);
    expect(uniforms.signal.value).toBe(1);
    // Its screen looks across the cabin at the sofa.
    expect(new THREE.Vector3(0, 0, 1).applyQuaternion(group.quaternion).x).toBeCloseTo(1, 5);
    showOnTelevision(camper, null);
    expect(uniforms.signal.value).toBe(0);
  });

  it('lights the cabin with the dark', () => {
    const { camper } = prepareRvScene(fresh());
    lightCamperCabin(camper, 0);
    expect(camper.cabin!.emissiveIntensity).toBe(0);
    lightCamperCabin(camper, 1);
    expect(camper.cabin!.emissiveIntensity).toBeGreaterThan(0.2);
  });
});

describe('the RV in the physics world', () => {
  it('stands at the model\'s own ride height without a bounce or a tip', () => {
    const { world, vehicle } = spawn();
    // The cabin floor is the body origin, 0.82m over the road.
    expect(vehicle.restHeight).toBeCloseTo(0.82, 1);
    const startY = vehicle.body.position.y;
    run(world, vehicle, 3, null);
    expect(Math.abs(vehicle.body.position.y - startY)).toBeLessThan(0.1);
    expect(Math.hypot(vehicle.body.position.x, vehicle.body.position.z)).toBeLessThan(0.1);
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion).y).toBeGreaterThan(0.995);
    expect(vehicle.gear!.wheels.every((wheel) => wheel.grounded)).toBe(true);
  });

  it('pulls away gently and tops out under 80 km/h', () => {
    const { world, vehicle } = spawn();
    run(world, vehicle, 4, pilot({ forward: 1 }));
    expect(vehicle.body.position.z).toBeGreaterThan(8);
    expect(vehicle.body.position.z).toBeLessThan(20);
    run(world, vehicle, 40, pilot({ forward: 1 }));
    const top = vehicle.gear!.forwardSpeed();
    expect(top).toBeGreaterThan(15);
    expect(top).toBeLessThan(22.2);
    expect(GTA_VEHICLES.rv.mass).toBeGreaterThan(GTA_VEHICLES.traffic.mass);
  });

  it('turns left on A, turning the steering wheel with the road wheels, and stays upright', () => {
    const { world, vehicle } = spawn();
    run(world, vehicle, 3, pilot({ forward: 1 }));
    run(world, vehicle, 2, pilot({ forward: 1, turn: 1 }));
    expect(vehicle.body.position.x).toBeGreaterThan(0.5);
    const { steering } = vehicle.camper!;
    expect(steering.node.quaternion.angleTo(steering.rest)).toBeGreaterThan(0.1);
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion).y).toBeGreaterThan(0.95);
  });

  it('holds on its parked brake when nobody is at the wheel', () => {
    const { world, vehicle } = spawn();
    run(world, vehicle, 4, pilot({ forward: 1 }));
    run(world, vehicle, 6, null);
    expect(vehicle.body.linearVelocity.length()).toBeLessThan(0.05);
  });
});
