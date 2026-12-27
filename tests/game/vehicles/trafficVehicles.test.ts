import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { gltfLoader } from '@/game/gltfLoaders';
import {
  fixTrafficMaterial, libraryModelNames, prepareTrafficModel, prepareTrafficScene, resolveTrafficCellSpot, SEATED_HEAD_HEIGHT, trafficCellHasCar, trafficHash,
  TRAFFIC_MODELS, trafficModelLabel,
} from '@/game/vehicles/trafficVehicles';
import { liveriesOf } from '@/game/vehicles/carPaint';
import { createTrafficVehicle, gtaVehicleDisplayLabel, placeGtaVehicle, stepGtaVehicle, syncGtaVehicle } from '@/game/vehicles/gtaVehicles';
import { createBody } from '@/physics/rigidBody';
import { box, collider } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';
import { crashVehicleDamage } from '@/game/combat/crashDamage';
import type { GtaVehicleControls } from '@/game/vehicles/gtaFlight';
import type { WorldRoad } from '@/world/types';

/** A plain box standing in for a model: no wheel, seat or collision markers, exactly the
 * case prepareTrafficScene exists for. */
function boxScene(x: number, y: number, z: number): THREE.Scene {
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(x, y, z), new THREE.MeshBasicMaterial()));
  return scene;
}

const DRIVE: GtaVehicleControls = { forward: 1, turn: 0, boost: false, brake: false, climb: 0 };

/** The models that carry their own wheel nodes, parsed in Node (textures fail fast, as
 * in gtaVehicles.test.ts; only geometry and node names are read). */
const WHEEL_MODELS = [
  { file: 'car_dmc_delorean_1981.glb', length: 4.2 },
  { file: 'car_shenmue.glb', length: 4.5 },
  { file: 'bus_sl_red.glb', length: 11 },
];
const parsedWheels = new Map<string, THREE.Object3D>();

beforeAll(async () => {
  vi.spyOn(THREE.ImageLoader.prototype, 'load').mockImplementation(function (_url, _onLoad, _onProgress, onError) {
    queueMicrotask(() => onError?.(new Error('no images in tests')));
    return document.createElement('img');
  });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  for (const model of WHEEL_MODELS) {
    const bytes = readFileSync(resolve(process.cwd(), 'src/assets/models/vehicles', model.file));
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const scene = await new Promise<THREE.Object3D>((resolveScene, reject) => {
      gltfLoader().parse(buffer, '', (gltf) => resolveScene(gltf.scene), reject);
    });
    parsedWheels.set(model.file, scene);
  }
  error.mockRestore();
  warn.mockRestore();
});

describe('prepareTrafficScene', () => {
  it('synthesizes a full drivable metadata set from the bounding box', () => {
    const prepared = prepareTrafficScene(boxScene(1.8, 1.4, 4.4), 4.4);
    expect(prepared.length).toBeCloseTo(4.4, 1);
    expect(prepared.width).toBeCloseTo(1.8, 1);
    expect(prepared.metadata.colliders).toHaveLength(1);
    expect(prepared.metadata.wheels).toHaveLength(4);
    expect(prepared.metadata.wheels.filter((wheel) => wheel.steered)).toHaveLength(2);
    expect(prepared.metadata.seats).toHaveLength(1);
    expect(prepared.metadata.seats[0].driver).toBe(true);
    expect(prepared.metadata.seats[0].entrances).toHaveLength(1);
    // The hull bottom is below the origin, so the car rests on the ground rather than floating.
    expect(prepared.metadata.hullBottom).toBeLessThan(0);
  });

  it('seats the walker low enough that a seated head clears a hatchback roof', () => {
    // The Golf as drawn: 4.0 m long, 1.45 m tall. The seat at mid-box put the seated
    // diver's head 0.42 m through the roof (measured in the running game).
    const prepared = prepareTrafficScene(boxScene(1.95, 1.45, 4.0), 4.0);
    const seat = prepared.metadata.seats[0].position;
    const roof = prepared.metadata.hullBottom + prepared.height;
    expect(seat.y + SEATED_HEAD_HEIGHT).toBeLessThan(roof);
    expect(seat.y).toBeGreaterThan(prepared.metadata.hullBottom);
  });

  it('keeps a bus driver low rather than just under its tall roof', () => {
    const prepared = prepareTrafficScene(boxScene(2.5, 3.3, 11), 11);
    const seat = prepared.metadata.seats[0].position;
    expect(seat.y - prepared.metadata.hullBottom).toBeLessThanOrEqual(prepared.height * 0.34 + 1e-6);
  });

  it('draws unlit, see-through and spec-gloss bodies as solid lit paint', () => {
    const unlit = fixTrafficMaterial(new THREE.MeshBasicMaterial({ color: 0xff0000 }));
    expect(unlit).toBeInstanceOf(THREE.MeshLambertMaterial);
    const glassy = fixTrafficMaterial(new THREE.MeshStandardMaterial({ transparent: true }));
    expect(glassy.transparent).toBe(false);
    expect(glassy.alphaTest).toBe(0.5);
    const window = fixTrafficMaterial(new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4 }));
    expect(window.transparent).toBe(true);
    const transmissive = fixTrafficMaterial(new THREE.MeshPhysicalMaterial({ transmission: 0.8, opacity: 1 })) as THREE.MeshPhysicalMaterial;
    expect(transmissive.transmission).toBe(0);
    expect(transmissive.transparent).toBe(true);
    expect(transmissive.opacity).toBeLessThanOrEqual(0.35);
    const specGloss = new THREE.MeshStandardMaterial();
    specGloss.userData.gltfExtensions = { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [0, 0, 1, 1] } };
    const painted = fixTrafficMaterial(specGloss) as THREE.MeshStandardMaterial;
    expect(painted.color.b).toBeCloseTo(1);
    expect(painted.color.r).toBeCloseTo(0);
  });

  it('turns a model authored longer in x so its length runs along z', () => {
    const prepared = prepareTrafficScene(boxScene(4.4, 1.4, 1.8), 4.4);
    expect(prepared.length).toBeCloseTo(4.4, 1);
    expect(prepared.width).toBeCloseTo(1.8, 1);
  });

  it('centres a model authored off its own origin over the body\'s', () => {
    const scene = boxScene(1.8, 2.2, 5.4);
    scene.children[0].position.z = 2.7;
    const prepared = prepareTrafficScene(scene, 5.4);
    const centre = new THREE.Box3().setFromObject(prepared.scene).getCenter(new THREE.Vector3());
    expect(Math.abs(centre.z)).toBeLessThan(1e-6);
    const [front, , rear] = prepared.metadata.wheels;
    expect(front.position.z + rear.position.z).toBeCloseTo(0);
  });

  it('scales a model authored at another size to its real length', () => {
    const prepared = prepareTrafficScene(boxScene(0.9, 0.7, 2.2), 4.4);
    expect(prepared.length).toBeCloseTo(4.4, 1);
    expect(prepared.width).toBeCloseTo(1.8, 1);
  });

  it('wraps a model wheel node in a pivot that leaves it exactly where it was', () => {
    const scene = boxScene(1.8, 1.4, 4.4);
    const wheel = new THREE.Group();
    wheel.name = 'wheel1';
    const hub = new THREE.Vector3(0.9, 0.3, 1.3);
    wheel.position.copy(hub);
    wheel.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.6, 0.6), new THREE.MeshBasicMaterial()));
    scene.add(wheel);

    const prepared = prepareTrafficScene(scene, 4.4);
    expect(prepared.visualWheels).toHaveLength(1);
    const visual = prepared.visualWheels[0];
    expect(visual.steered).toBe(true);
    // The tyre is drawn at the hub still, on the model, and the pivot sits at the hub under
    // the scene root. The model as a whole is moved to centre it over the body's origin.
    const centre = new THREE.Box3().setFromObject(visual.pivot).getCenter(new THREE.Vector3());
    expect(centre.distanceTo(hub.clone().add(scene.position))).toBeLessThan(1e-6);
    expect(visual.pivot.parent).toBe(scene);
  });
});

describe('createTrafficVehicle', () => {
  it('drives forward under throttle through the sedan transmission', () => {
    const world = createPhysicsWorld();
    world.setGroundHeight(() => 0);
    const prepared = prepareTrafficScene(boxScene(1.8, 1.4, 4.4), 4.4);
    const vehicle = createTrafficVehicle(prepared.scene, 'traffic-test', prepared.metadata);
    world.addBody(vehicle.body);
    if (vehicle.gear) world.addVehicle(vehicle.gear);
    placeGtaVehicle(vehicle, 0, 0, 0, 0);
    const startZ = vehicle.body.position.z;
    for (let tick = 0; tick < 120; tick += 1) {
      stepGtaVehicle(vehicle, DRIVE, 9.81, 1 / 60);
      world.step(1 / 60);
      syncGtaVehicle(vehicle, 1 / 60);
    }
    expect(vehicle.body.position.z).toBeGreaterThan(startZ + 1);
  });
});

describe('every library model, as the garage spawns it', () => {
  const parsed = new Map<string, THREE.Object3D>();
  beforeAll(async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const model of TRAFFIC_MODELS) {
      const bytes = readFileSync(resolve(process.cwd(), 'src/assets/models/vehicles', model.file));
      const buffer = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(buffer).set(bytes);
      parsed.set(model.file, await new Promise<THREE.Object3D>((resolveScene, reject) => {
        gltfLoader().parse(buffer, '', (gltf) => resolveScene(gltf.scene), reject);
      }));
    }
    error.mockRestore();
    warn.mockRestore();
  });

  for (const [index, model] of TRAFFIC_MODELS.entries()) {
    it(`drives ${model.file} off under throttle, upright, and hard on the brakes without a crash`, () => {
      const world = createPhysicsWorld();
      world.setGroundHeight(() => 0);
      const impacts: number[] = [];
      world.onImpact((impact) => impacts.push(crashVehicleDamage(impact.speed)));
      const prepared = prepareTrafficModel(parsed.get(model.file)!.clone(true), model);
      const vehicle = createTrafficVehicle(prepared.scene, `garage-${index}`, prepared.metadata, prepared.visualWheels, model.file);
      world.addBody(vehicle.body);
      if (vehicle.gear) world.addVehicle(vehicle.gear);
      placeGtaVehicle(vehicle, 0, 0, 0, 0);
      const startZ = vehicle.body.position.z;
      const run = (controls: GtaVehicleControls, ticks: number) => {
        for (let tick = 0; tick < ticks; tick += 1) {
          stepGtaVehicle(vehicle, controls, 9.81, 1 / 60);
          world.step(1 / 60);
          syncGtaVehicle(vehicle, 1 / 60);
        }
      };
      run({ ...DRIVE, boost: true }, 180);
      expect(vehicle.body.position.z).toBeGreaterThan(startZ + 3);
      run({ forward: 0, turn: 0, boost: false, brake: true, climb: 0 }, 180);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion);
      expect(up.y).toBeGreaterThan(0.9);
      // Accelerating and braking on open ground meet nothing: no crash, no damage.
      expect(impacts.filter((damage) => damage > 0)).toEqual([]);
      expect(vehicle.metadata.seats.some((seat) => seat.driver)).toBe(true);
    });
  }

  it('names each one apart in the garage', () => {
    const names = libraryModelNames();
    expect(names).toHaveLength(TRAFFIC_MODELS.length);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('Toyota Carina II');
    expect(names).toContain('Muscle car');
    expect(names).toContain('Peugeot 504');
    expect(names).toContain('Volkswagen Golf II');
    expect(names).toContain('SL bus');
  });
});

describe('the 90s cars', () => {
  const cars = TRAFFIC_MODELS.filter((model) => model.authored);
  const parse = async (file: string) => {
    const bytes = readFileSync(resolve(process.cwd(), 'src/assets/models/vehicles', file));
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const scene = await new Promise<THREE.Object3D>((done, reject) => {
      gltfLoader().parse(buffer, '', (gltf) => done(gltf.scene), reject);
    });
    error.mockRestore();
    return scene;
  };

  it('are twelve, and leave every older car its place in the list a room names it by', () => {
    expect(cars).toHaveLength(12);
    expect(TRAFFIC_MODELS.slice(-12)).toEqual(cars);
    expect(TRAFFIC_MODELS.findIndex((model) => model.file === 'bus_sl_red.glb')).toBe(14);
  });

  it('are all that is parked in the streets, in every colour they come in', () => {
    // One street, a segment to each of a thousand cells along it.
    const street = Array.from({ length: 1000 }, (_, at) => ({
      id: `r${at}`, kind: 'residential', width: 8, points: [{ x: at * 80 + 5, z: 40 }, { x: at * 80 + 75, z: 40 }],
    })) as unknown as WorldRoad[];
    const seen = new Set<string>();
    for (let cx = 0; cx < street.length; cx += 1) {
      const spot = resolveTrafficCellSpot(street, cx, 0, { x: -900, z: 0 }, 18, 80)!;
      expect(TRAFFIC_MODELS[spot.modelIndex].authored).toBe(true);
      seen.add(`${spot.modelIndex}#${spot.paint}`);
    }
    expect(seen.size).toBe(cars.length * 8);
  });

  it('are pushed off a lamp post they are set down over, not fired out of the city', async () => {
    const model = cars.find((car) => car.file === 'car_lada_samara.glb')!;
    const world = createPhysicsWorld();
    world.setGroundHeight(() => 0);
    const prepared = prepareTrafficModel(await parse(model.file), model);
    const vehicle = createTrafficVehicle(prepared.scene, 'on-a-post', prepared.metadata, prepared.visualWheels, model.file);
    placeGtaVehicle(vehicle, 0, 0, 0, 0);
    world.addBody(createBody({
      id: 'post', type: 'static', position: new THREE.Vector3(0, 0, 0.65),
      colliders: [collider(box(0.12, 3, 0.12), new THREE.Vector3(0, 3, 0))],
    }));
    world.addBody(vehicle.body);
    world.addVehicle(vehicle.gear!);
    let fastest = 0;
    for (let tick = 0; tick < 180; tick += 1) {
      stepGtaVehicle(vehicle, { ...DRIVE, forward: 0 }, 9.81, 1 / 60);
      world.step(1 / 60);
      syncGtaVehicle(vehicle, 1 / 60);
      fastest = Math.max(fastest, vehicle.body.linearVelocity.length());
    }
    expect(fastest).toBeLessThan(12);
  });

  for (const model of cars) {
    it(`gives ${model.file} five colours and three patched-up looks its own sheet has panels for`, async () => {
      const liveries = liveriesOf(model);
      expect(liveries).toHaveLength(8);
      let panels: Record<string, number[]> = {};
      (await parse(model.file)).traverse((object) => { if (object.userData.panels) panels = object.userData.panels; });
      for (const { patches } of liveries.slice(5)) {
        const odd = patches.filter(({ panel }) => panels[panel]);
        expect(odd.length).toBeGreaterThanOrEqual(3);
      }
    });

    it(`reads ${model.file} as the sedan is read, and stands it on its tyres`, async () => {
      const prepared = prepareTrafficModel(await parse(model.file), model);
      const { metadata } = prepared;
      expect(Math.abs(prepared.length - model.length)).toBeLessThan(0.06);
      expect(metadata.wheels.filter((wheel) => wheel.steered).map((wheel) => wheel.position.z > 0)).toEqual([true, true]);
      expect(metadata.wheels).toHaveLength(4);
      expect(metadata.colliders).toHaveLength(2);
      const [seat] = metadata.seats;
      expect(seat.driver).toBe(true);
      expect(seat.door?.node.name).toBe('door_1');
      expect(seat.position.x).toBeGreaterThan(0);
      expect(seat.entrances[0].position.x).toBeGreaterThan(prepared.width / 2);
      const roof = new THREE.Box3().setFromObject(prepared.scene).max.y;
      expect(seat.position.y + SEATED_HEAD_HEIGHT).toBeLessThan(roof);

      const vehicle = createTrafficVehicle(prepared.scene, 'nineties', metadata, prepared.visualWheels, model.file);
      placeGtaVehicle(vehicle, 0, 0, 0, 0);
      for (const [index, pivot] of vehicle.wheelPivots.entries()) {
        expect(metadata.wheels[index].radius).toBeCloseTo(vehicle.gear!.wheels[index].spec.radius);
        expect(pivot.children).toContain(metadata.wheels[index].node);
      }
      // At rest the body is where its hubs are a tyre's radius over the road.
      const hub = vehicle.restHeight + metadata.wheels[0].position.y;
      expect(hub).toBeCloseTo(metadata.wheels[0].radius!, 2);
    });

    it(`lights ${model.file}'s own lenses instead of placing boxes over them`, async () => {
      const prepared = prepareTrafficModel(await parse(model.file), model);
      const vehicle = createTrafficVehicle(prepared.scene, 'nineties', prepared.metadata, [], model.file);
      expect(vehicle.lights.group.children).toHaveLength(0);
      const lamp = (role: string) => prepared.metadata.lamps!.find((entry) => entry.role === role)!.mesh;
      expect(lamp('head').material).toBe(vehicle.lights.headlightLensMaterial);
      expect(lamp('tail').material).toBe(vehicle.lights.tailLensMaterial);
      expect(new THREE.Box3().setFromObject(lamp('head')).min.z).toBeGreaterThan(0);
      expect(new THREE.Box3().setFromObject(lamp('tail')).max.z).toBeLessThan(0);
      const { leftOrigin, rightOrigin } = vehicle.lights;
      expect(leftOrigin.x).toBeGreaterThan(0.3);
      // Mirrored but for the dents.
      expect(Math.abs(rightOrigin.x + leftOrigin.x)).toBeLessThan(0.03);
      expect(leftOrigin.z).toBeGreaterThan(prepared.length * 0.45);
    });
  }
});

describe('TRAFFIC_MODELS', () => {
  it('lists only real files with a positive length', () => {
    expect(TRAFFIC_MODELS.length).toBeGreaterThan(0);
    for (const model of TRAFFIC_MODELS) {
      expect(model.file.endsWith('.glb')).toBe(true);
      expect(model.length).toBeGreaterThan(0);
    }
  });
});

describe('deterministic seeding', () => {
  const road: WorldRoad = {
    id: 'r1', kind: 'residential', points: [{ x: 0, z: -40 }, { x: 0, z: 40 }], width: 6,
    structure: 'ground',
  };

  it('hashes a cell stably and differently for different cells', () => {
    expect(trafficHash(3, 7, 1)).toBe(trafficHash(3, 7, 1));
    expect(trafficHash(3, 7, 1)).not.toBe(trafficHash(4, 7, 1));
    expect(trafficCellHasCar(3, 7)).toBe(trafficCellHasCar(3, 7));
  });

  it('resolves the same spot and model for a cell every time', () => {
    const player = { x: 1000, z: 1000 };
    const first = resolveTrafficCellSpot([road], 0, 0, player, 18);
    const second = resolveTrafficCellSpot([road], 0, 0, player, 18);
    expect(first).not.toBeNull();
    expect(second).toEqual(first);
    expect(first!.modelIndex).toBeGreaterThanOrEqual(0);
    expect(first!.modelIndex).toBeLessThan(TRAFFIC_MODELS.length);
  });

  it('gives a cell with no drivable road no spot', () => {
    expect(resolveTrafficCellSpot([road], 5, 5, { x: 1000, z: 1000 }, 18)).toBeNull();
  });

  it('refuses a spot that falls too near the player', () => {
    const spot = resolveTrafficCellSpot([road], 0, 0, { x: 1000, z: 1000 }, 18)!;
    expect(resolveTrafficCellSpot([road], 0, 0, { x: spot.x, z: spot.z }, 18)).toBeNull();
  });
});

describe('visual wheels on the real models', () => {
  for (const model of WHEEL_MODELS) {
    it(`lifts all four of ${model.file}'s wheels without moving them`, () => {
      const prepared = prepareTrafficScene(parsedWheels.get(model.file)!.clone(true), model.length);
      expect(prepared.visualWheels).toHaveLength(4);
      expect(prepared.visualWheels.filter((wheel) => wheel.steered)).toHaveLength(2);
      for (const visual of prepared.visualWheels) {
        // The wheel is still drawn at its hub: the pivot's geometry centres on the body-frame hub.
        const centre = new THREE.Box3().setFromObject(visual.pivot).getCenter(new THREE.Vector3());
        expect(centre.distanceTo(visual.bodyHub)).toBeLessThan(1e-4);
      }
    });
  }

  it('places the SL bus driver seat and entrance at the front left cab rather than the middle', () => {
    const slBus = TRAFFIC_MODELS.find((model) => model.file === 'bus_sl_red.glb');
    expect(slBus).toBeDefined();
    const prepared = prepareTrafficModel(boxScene(2.5, 3.1, 10.2), slBus!);
    const seat = prepared.metadata.seats[0];
    expect(seat.position.z).toBeGreaterThan(prepared.length * 0.3);
    expect(seat.position.x).toBeGreaterThan(0);
    expect(seat.entrances[0].position.z).toBeCloseTo(seat.position.z, 4);
  });

  it('caps dark tinted transparent glass so drivers stay visible', () => {
    const darkGlass = fixTrafficMaterial(new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.77 }));
    expect(darkGlass.transparent).toBe(true);
    expect(darkGlass.opacity).toBeLessThanOrEqual(0.35);

    // The SL bus's is dark on purpose, and says so in its material's extras.
    const tinted = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.62, depthWrite: false });
    tinted.userData.tinted = true;
    expect(fixTrafficMaterial(tinted)).toMatchObject({ transparent: true, opacity: 0.62, depthWrite: false });
    expect(darkGlass.depthWrite).toBe(false);
  });

  it('resolves display titles for traffic models like Peugeot 504', () => {
    expect(trafficModelLabel('car_peugeot_504.glb')).toBe('Peugeot 504');
    expect(gtaVehicleDisplayLabel({ kind: 'traffic', modelFile: 'car_peugeot_504.glb' })).toBe('Peugeot 504');
    expect(gtaVehicleDisplayLabel({ kind: 'sedan', modelFile: null })).toBe('Sedan');
  });
});