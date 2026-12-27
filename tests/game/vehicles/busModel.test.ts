import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { gltfLoader } from '@/game/gltfLoaders';
import { BUS_DIMENSIONS, BUS_SCALE, computeAckermannAngles } from '@/game/vehicles/busGeometry';
import {
  attachBusGlb,
  BUS_AISLE_HALF_WIDTH,
  BUS_AXLE_Y,
  BUS_DOOR_BACK_Z,
  BUS_DOOR_FRONT_Z,
  BUS_DOOR_OPEN_ANGLE,
  BUS_DRIVER_POSITION,
  BUS_FLOOR_Y,
  BUS_FRONT_AXLE_Z,
  BUS_HALF_TRACK,
  BUS_FLOOR_BACK_Z,
  BUS_FLOOR_FRONT_Z,
  BUS_INTERIOR_HALF_WIDTH,
  BUS_MAX_STEER,
  BUS_REAR_AXLE_Z,
  BUS_RIDER_COLLIDERS,
  BUS_RIDER_RADIUS,
  BUS_SEAT_COLLIDERS,
  BUS_SEAT_CUSHION_TOP_Y,
  BUS_SEAT_X,
  BUS_WHEEL_RADIUS,
  BUS_WHEELBASE,
  clampToBusFloor,
  computeRiderWorldPosition,
  createBusModel as createScaledBusModel,
  resolveAgainstBusInterior,
  setBusBraking,
  setBusDisplayText,
  setBusDoorOpen,
  setBusNextStop,
  setBusNightFactor,
  setBusProximity,
  setBusShown,
  setBusStopRequested,
  setBusSteer,
  setBusWheelRoll,
  setBusWheelTravel,
  isBusShown,
} from '@/game/vehicles/busModel';

// The bus asks for its model as it is made, and there is no server here to ask. The real
// file is hung on it below, by the same call.
vi.mock('@/game/vehicles/trafficVehicles', () => ({ instantiateTrafficScene: () => new Promise(() => {}) }));

let glb: THREE.Group;
beforeAll(async () => {
  // The wear's sheets fail fast, as in trafficVehicles.test.ts: only the shapes are read.
  const image = vi.spyOn(THREE.ImageLoader.prototype, 'load').mockImplementation((_url, _onLoad, _onProgress, onError) => {
    queueMicrotask(() => onError?.(new Error('no images in tests')));
    return document.createElement('img');
  });
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const bytes = readFileSync('src/assets/models/vehicles/bus_sl_red.glb');
  glb = (await gltfLoader().parseAsync(new Uint8Array(bytes).buffer, '')).scene;
  image.mockRestore();
  error.mockRestore();
});

/** The model in its own frame, which every measurement here is taken in: it is built in the
 * dimension sheet's metres, and the group's scale (BUS_SCALE) is only how it is drawn. */
function createBusModel() {
  const model = createScaledBusModel();
  attachBusGlb(model, glb.clone(true));
  model.group.scale.setScalar(1);
  return model;
}
import { MOVEMENT, SIMULATION } from '@/game/gameplayConfig';

function descendants(model: ReturnType<typeof createBusModel>) {
  const objects: THREE.Object3D[] = [];
  model.group.traverse((object) => objects.push(object));
  return objects;
}

describe('bus model', () => {
  it('uses exactly two shadowless headlights, on by default by day and brighter at night, with rear brake lamps', () => {
    const model = createBusModel();
    const lights = descendants(model).filter((object): object is THREE.SpotLight => object instanceof THREE.SpotLight);
    expect(lights).toHaveLength(2);
    expect(lights.map((light) => light.name)).toEqual([
      'bus:headlight-left',
      'bus:headlight-right',
    ]);
    expect(lights.every((light) => !light.castShadow && light.intensity > 0)).toBe(true);

    setBusNightFactor(model, 0);
    const dayBeam = lights[0].intensity;
    expect(dayBeam).toBeGreaterThan(0);

    setBusNightFactor(model, 1);
    expect(lights[0].intensity).toBeGreaterThan(dayBeam);

    const tail = (model.group.getObjectByName('body-rearlght') as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const running = tail.emissiveIntensity;
    expect(running).toBeGreaterThan(0);
    setBusBraking(model, true);
    expect(tail.emissiveIntensity).toBeGreaterThan(running * 1.5);
    setBusBraking(model, false);
    expect(tail.emissiveIntensity).toBe(running);
    model.dispose();
  });

  it('hides its body but keeps its lights counted, put out, while it is away', () => {
    // Every lit material in the world is compiled for the number of lights in view, so a
    // light that comes and goes with the bus recompiled the city each time it did.
    const model = createBusModel();
    const lights = descendants(model).filter((object): object is THREE.Light => object instanceof THREE.Light);
    expect(lights).toHaveLength(2);
    const lit = () => lights.map((light) => light.intensity > 0);
    const counted = () => lights.every((light) => {
      for (let at: THREE.Object3D | null = light; at; at = at.parent) if (!at.visible) return false;
      return true;
    });
    const drawn = (name: string) => {
      for (let at: THREE.Object3D | null = model.group.getObjectByName(name)!; at; at = at.parent) if (!at.visible) return false;
      return true;
    };

    setBusNightFactor(model, 1);
    expect(lit()).toEqual([true, true]);
    setBusShown(model, false);
    expect(isBusShown(model)).toBe(false);
    expect(drawn('body-paint')).toBe(false);
    expect(counted()).toBe(true);
    expect(lit()).toEqual([false, false]);
    // Night falling while it is away does not light a bus that is not there.
    setBusNightFactor(model, 0.9);
    expect(lit()).toEqual([false, false]);

    setBusShown(model, true);
    expect(isBusShown(model)).toBe(true);
    expect(drawn('body-paint')).toBe(true);
    expect(lit()).toEqual([true, true]);
    model.dispose();
  });

  it('updates the amber display only when text changes and disposes resources once', () => {
    const model = createBusModel();
    const texture = (model.display.material as THREE.MeshBasicMaterial).map!;
    const initialVersion = texture.version;
    setBusDisplayText(model, 'Strandvägen');
    expect(model.display.userData.text).toBe('STRANDVÄGEN');
    expect(texture.version).toBeGreaterThan(initialVersion);
    const unchangedVersion = texture.version;
    setBusDisplayText(model, 'Strandvägen');
    expect(texture.version).toBe(unchangedVersion);

    const geometry = model.display.geometry;
    const material = model.display.material as THREE.Material;
    const geometryDispose = vi.spyOn(geometry, 'dispose');
    const materialDispose = vi.spyOn(material, 'dispose');
    const textureDispose = vi.spyOn(texture, 'dispose');
    model.dispose();
    model.dispose();
    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(materialDispose).toHaveBeenCalledTimes(1);
    expect(textureDispose).toHaveBeenCalledTimes(1);
  });
});

describe('bus doors', () => {
  const leaves = (model: ReturnType<typeof createBusModel>) => [
    model.door.getObjectByName('bus:door-leaf-rear')!,
    model.door.getObjectByName('bus:door-leaf-front')!,
  ];

  it('hangs each leaf on an axle down its own centre, inside the clear opening', () => {
    const model = createBusModel();
    try {
      const [rear, front] = leaves(model);
      // Both axles sit between the door posts, and the front one further forward.
      for (const leaf of [rear, front]) {
        expect(leaf.position.z).toBeGreaterThan(BUS_DOOR_BACK_Z);
        expect(leaf.position.z).toBeLessThan(BUS_DOOR_FRONT_Z);
      }
      expect(front.position.z).toBeGreaterThan(rear.position.z);
      // The leaf itself is centred on its axle — that is what makes it a pivot door
      // rather than a flap hinged along one edge — and the two together fill the doorway.
      model.group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(front);
      expect((box.min.z + box.max.z) / 2).toBeCloseTo(front.position.z, 2);
      expect(box.max.z).toBeCloseTo(BUS_DOOR_FRONT_Z, 2);
      expect(new THREE.Box3().setFromObject(rear).min.z).toBeCloseTo(BUS_DOOR_BACK_Z, 2);
    } finally {
      model.dispose();
    }
  });

  it('turns the two leaves opposite ways, so the opening grows from the middle out', () => {
    const model = createBusModel();
    try {
      const [rear, front] = leaves(model);
      setBusDoorOpen(model, 1);
      expect(Math.abs(rear.rotation.y)).toBeCloseTo(Math.abs(BUS_DOOR_OPEN_ANGLE), 6);
      expect(Math.abs(front.rotation.y)).toBeCloseTo(Math.abs(BUS_DOOR_OPEN_ANGLE), 6);
      expect(Math.sign(rear.rotation.y)).toBe(-Math.sign(front.rotation.y));

      setBusDoorOpen(model, 0);
      expect(rear.rotation.y).toBeCloseTo(0, 6);
      expect(front.rotation.y).toBeCloseTo(0, 6);
    } finally {
      model.dispose();
    }
  });

  it('clamps a fraction outside 0..1 rather than over-rotating the leaves', () => {
    const model = createBusModel();
    try {
      const [, front] = leaves(model);
      setBusDoorOpen(model, 4);
      expect(front.rotation.y).toBeCloseTo(BUS_DOOR_OPEN_ANGLE, 6);
      setBusDoorOpen(model, -1);
      expect(front.rotation.y).toBeCloseTo(0, 6);
    } finally {
      model.dispose();
    }
  });
});

describe('bus steering', () => {
  it('puts the steered axle ahead of the driven one, a wheelbase apart', () => {
    expect(BUS_FRONT_AXLE_Z).toBeGreaterThan(BUS_REAR_AXLE_Z);
    expect(BUS_WHEELBASE).toBeCloseTo(BUS_FRONT_AXLE_Z - BUS_REAR_AXLE_Z, 6);
    // Long enough for the tail to off-track noticeably, short enough to leave the
    // overhangs a real bus has at both ends of an 11m body.
    expect(BUS_WHEELBASE).toBeGreaterThan(5);
    expect(BUS_WHEELBASE).toBeLessThan(9);
  });

  it('splits the front wheels into distinct Ackermann angles and turns the driver much further', () => {
    const model = createBusModel();
    try {
      setBusSteer(model, 0.3);
      const expected = computeAckermannAngles(0.3, BUS_WHEELBASE, BUS_HALF_TRACK * 2);
      const [left, right] = model.frontWheels;
      expect(left.rotation.y).toBeCloseTo(expected.left, 6);
      expect(right.rotation.y).toBeCloseTo(expected.right, 6);
      // Turning left, the left (inner) wheel points sharper than the right (outer) one —
      // the defining signature of Ackermann geometry, not parallel steer.
      expect(left.rotation.y).toBeGreaterThan(right.rotation.y);
      // A big wheel on a slow box: the driver's hands move several times as far as the
      // road wheels, and the other way, since the rim faces them.
      const rim = model.steeringWheel.children[0].rotation.z;
      expect(Math.sign(rim)).toBe(-1);
      expect(Math.abs(rim)).toBeGreaterThan(1);
    } finally {
      model.dispose();
    }
  });

  it('holds the commanded angle at full lock rather than winding past it', () => {
    const model = createBusModel();
    try {
      setBusSteer(model, 10);
      const left = computeAckermannAngles(BUS_MAX_STEER, BUS_WHEELBASE, BUS_HALF_TRACK * 2);
      expect(model.frontWheels[0].rotation.y).toBeCloseTo(left.left, 6);
      expect(model.frontWheels[1].rotation.y).toBeCloseTo(left.right, 6);
      setBusSteer(model, -10);
      const right = computeAckermannAngles(-BUS_MAX_STEER, BUS_WHEELBASE, BUS_HALF_TRACK * 2);
      expect(model.frontWheels[0].rotation.y).toBeCloseTo(right.left, 6);
      expect(model.frontWheels[1].rotation.y).toBeCloseTo(right.right, 6);
    } finally {
      model.dispose();
    }
  });

  it('rolls all four wheels together about their own axle, independent of steer lock', () => {
    const model = createBusModel();
    try {
      expect(model.wheelRoll).toHaveLength(4);
      setBusWheelRoll(model, 2.4);
      for (const wheel of model.wheelRoll) expect(wheel.rotation.x).toBeCloseTo(2.4, 6);

      // A front wheel's roll is nested inside its steer group, so locking the wheels
      // over does not itself change how far they have rolled...
      setBusSteer(model, BUS_MAX_STEER);
      for (const wheel of model.wheelRoll) expect(wheel.rotation.x).toBeCloseTo(2.4, 6);
      // ...and rolling further does not reset the lock.
      const locked = computeAckermannAngles(BUS_MAX_STEER, BUS_WHEELBASE, BUS_HALF_TRACK * 2);
      setBusWheelRoll(model, 3.1);
      expect(model.frontWheels[0].rotation.y).toBeCloseTo(locked.left, 6);
      for (const wheel of model.wheelRoll) expect(wheel.rotation.x).toBeCloseTo(3.1, 6);
    } finally {
      model.dispose();
    }
  });
});

describe('bus interior', () => {
  it('has no lamp in the saloon, by day or by night', () => {
    const model = createBusModel();
    try {
      const lights = descendants(model).filter((object) => object instanceof THREE.Light);
      expect(lights).toEqual([...model.headlights]);
      for (const night of [0, 1]) {
        setBusNightFactor(model, night);
        const lining = descendants(model).map((object) => (object as THREE.Mesh).material as THREE.MeshStandardMaterial)
          .find((material) => material?.name === 'lining');
        expect(lining!.emissive.getHex()).not.toBe(0xffffff);
        expect(lining!.emissiveIntensity).toBe(0);
      }
    } finally {
      model.dispose();
    }
  });

  it('is laid out for its wear, outside and in', () => {
    const model = createBusModel();
    try {
      const worn = new Set(descendants(model).filter((object) => (object as THREE.Mesh).geometry?.hasAttribute('uv'))
        .map((object) => ((object as THREE.Mesh).material as THREE.Material).name));
      for (const surface of ['paint', 'lining', 'floor', 'seat', 'rim']) expect(worn).toContain(surface);
    } finally {
      model.dispose();
    }
  });

  it('names the next stop and counts the distance down as the bus covers it', () => {
    const model = createBusModel();
    try {
      setBusNextStop(model, 'Slussen', 1240);
      const far = model.interiorSign.userData.text as string;
      expect(far).toContain('Slussen');
      expect(far).toContain('1.2 km');

      setBusNextStop(model, 'Slussen', 240);
      expect(model.interiorSign.userData.text).toContain('240 m');

      // Rounded to 10m so a bus at 14 m/s does not turn the sign into a flickering
      // odometer.
      setBusNextStop(model, 'Slussen', 236);
      expect(model.interiorSign.userData.text).toContain('240 m');
    } finally {
      model.dispose();
    }
  });

  it('says STOPPING once the rider has asked to get off, whatever the next stop does', () => {
    const model = createBusModel();
    try {
      setBusNextStop(model, 'Slussen', 240);
      expect(model.interiorSign.userData.text).toContain('NEXT STOP');
      setBusStopRequested(model, true);
      setBusNextStop(model, 'Slussen', 120);
      expect(model.interiorSign.userData.text).toContain('STOPPING');
      expect(model.interiorSign.userData.text).toContain('120 m');
      setBusStopRequested(model, false);
      expect(model.interiorSign.userData.text).not.toContain('STOPPING');
    } finally {
      model.dispose();
    }
  });

  it('names the stop without a distance before the ride has one', () => {
    const model = createBusModel();
    try {
      setBusNextStop(model, 'Slussen', null);
      expect(model.interiorSign.userData.text).toContain('Slussen');
      expect(model.interiorSign.userData.text).not.toMatch(/\d\s*(m|km)/);
    } finally {
      model.dispose();
    }
  });
});

describe('bus proximity strip', () => {
  const entry = (name: string, distance: number, direction: string) => ({ name, distance, direction });

  it('runs the nearest places with a bearing arrow and a distance', () => {
    const model = createBusModel();
    try {
      setBusProximity(model, [entry('Skansen', 180, 'ahead'), entry('Vasamuseet', 1420, 'left')]);
      const line = model.proximitySign.userData.text as string;
      expect(line).toContain('SKANSEN');
      expect(line).toContain('180m');
      expect(line).toContain('↑');
      expect(line).toContain('VASAMUSEET');
      expect(line).toContain('1.4km');
      expect(line).toContain('←');
    } finally {
      model.dispose();
    }
  });

  it('shows only as many places as stay readable at a glance', () => {
    const model = createBusModel();
    try {
      setBusProximity(model, [
        entry('Alpha', 10, 'ahead'),
        entry('Beta', 20, 'ahead'),
        entry('Gamma', 30, 'ahead'),
      ]);
      expect(model.proximitySign.userData.text).not.toContain('GAMMA');
    } finally {
      model.dispose();
    }
  });

  it('truncates a long name rather than pushing its distance off the strip', () => {
    const model = createBusModel();
    try {
      setBusProximity(model, [entry('Kungliga Djurgardens Museum', 240, 'right')]);
      const line = model.proximitySign.userData.text as string;
      expect(line).toContain('240m');
      expect(line).not.toContain('MUSEUM');
    } finally {
      model.dispose();
    }
  });

  it('says nothing rather than nonsense when there is nothing nearby', () => {
    const model = createBusModel();
    try {
      setBusProximity(model, []);
      expect(model.proximitySign.userData.text).toBe('· · ·');
    } finally {
      model.dispose();
    }
  });
});

describe('bus signage faces the people it is for', () => {
  /** The seats run down from the front, and the windscreen is at +z. A sign's plane faces its own +z, so a yaw of PI is what turns it to the saloon. */
  const facesSaloon = (mesh: THREE.Object3D) => Math.abs(Math.abs(mesh.rotation.y) - Math.PI) < 1e-6;

  it('turns the next-stop sign and the proximity strip back down the saloon', () => {
    const model = createBusModel();

    expect(facesSaloon(model.interiorSign)).toBe(true);
    expect(facesSaloon(model.proximitySign)).toBe(true);
    // In front of the seats, so a seated passenger is looking at them.
    expect(model.interiorSign.position.z).toBeGreaterThan(0);
    expect(model.proximitySign.position.z).toBeGreaterThan(0);
    // The strip sits under the sign, where a real vehicle puts its running info line.
    expect(model.proximitySign.position.y).toBeLessThan(model.interiorSign.position.y);
    model.dispose();
  });

  it('puts the destination blind outside the windscreen facing the street', () => {
    const model = createBusModel();

    // Read by people waiting at a stop, so it must not face into the saloon.
    expect(facesSaloon(model.display)).toBe(false);
    expect(model.display.rotation.y).toBe(0);
    // Proud of the model's own display glass, which leans back from z 5.29 at its foot.
    expect(model.display.position.z).toBeGreaterThan(5.29);
    model.dispose();
  });
});

describe('clampToBusFloor', () => {
  it('leaves a point already inside the floor untouched', () => {
    expect(clampToBusFloor(0.3, -1.2)).toEqual({ x: 0.3, z: -1.2 });
  });

  it('clamps x to the aisle half-width, narrower than the full interior', () => {
    expect(clampToBusFloor(BUS_INTERIOR_HALF_WIDTH + 5, 0)).toEqual({ x: BUS_AISLE_HALF_WIDTH, z: 0 });
    expect(clampToBusFloor(-BUS_INTERIOR_HALF_WIDTH - 5, 0)).toEqual({ x: -BUS_AISLE_HALF_WIDTH, z: 0 });
    expect(BUS_AISLE_HALF_WIDTH).toBeLessThan(BUS_INTERIOR_HALF_WIDTH);
  });

  it('clamps z to the floor: the back row, and the dashboard', () => {
    expect(clampToBusFloor(0, 9)).toEqual({ x: 0, z: BUS_FLOOR_FRONT_Z });
    expect(clampToBusFloor(0, -9)).toEqual({ x: 0, z: BUS_FLOOR_BACK_Z });
  });

  it('clamps both axes independently at once', () => {
    expect(clampToBusFloor(9, -9)).toEqual({ x: BUS_AISLE_HALF_WIDTH, z: BUS_FLOOR_BACK_Z });
  });
});

describe('resolveAgainstBusInterior', () => {
  it('leaves a point in the aisle, clear of every seat box, untouched', () => {
    expect(BUS_SEAT_COLLIDERS.length).toBeGreaterThan(0);
    const result = resolveAgainstBusInterior(0, 0, BUS_RIDER_RADIUS);
    expect(result).toEqual({ x: 0, z: 0 });
  });

  it('pushes a point out of the seat box it overlaps', () => {
    const seat = BUS_SEAT_COLLIDERS[0];
    const centerX = (seat.minX + seat.maxX) / 2;
    const centerZ = (seat.minZ + seat.maxZ) / 2;
    const result = resolveAgainstBusInterior(centerX, centerZ, 0.3);
    // No longer inside the box it was pushed out of.
    expect(result.x < seat.minX || result.x > seat.maxX || result.z < seat.minZ || result.z > seat.maxZ).toBe(true);
  });

  it('boxes in every seat and housing the model has beside the floor', () => {
    // Read off the model, so a new one without new colliders fails here.
    const model = createBusModel();
    try {
      model.group.updateMatrixWorld(true);
      let checked = 0;
      for (const name of ['body-seat', 'body-floor']) {
        const mesh = model.group.getObjectByName(name) as THREE.Mesh;
        const position = mesh.geometry.getAttribute('position');
        const vertex = new THREE.Vector3();
        for (let index = 0; index < position.count; index += 1) {
          vertex.fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
          if (vertex.z < BUS_FLOOR_BACK_Z || vertex.y < BUS_FLOOR_Y + 0.05) continue;
          checked += 1;
          const inside = BUS_RIDER_COLLIDERS.some((box) => vertex.x >= box.minX - 0.01 && vertex.x <= box.maxX + 0.01
            && vertex.z >= box.minZ - 0.01 && vertex.z <= box.maxZ + 0.01);
          if (!inside) throw new Error(`${name} vertex (${vertex.x.toFixed(3)}, ${vertex.z.toFixed(3)}) is outside every rider collider`);
        }
      }
      expect(checked).toBeGreaterThan(100);
    } finally {
      model.dispose();
    }
  });

  it('lets a run up the aisle through between the seats to the dashboard', () => {
    const end = walkRider({ x: 0, z: BUS_FLOOR_BACK_Z }, () => 0, 12 * 60, MOVEMENT.personRunSpeed, () => {});
    expect(end.z).toBeCloseTo(BUS_FLOOR_FRONT_Z, 6);
  });

  it('keeps a rider wandering the saloon out of the front humps and the cab', () => {
    // Every tick of 300 twenty-second walks that turn at random, at a walk and at a run,
    // from anywhere on the low floor behind the cab.
    let random = 0x2f6b;
    const next = () => {
      random = (random * 1103515245 + 12345) & 0x7fffffff;
      return random / 0x7fffffff;
    };
    let worst = 0;
    for (let walk = 0; walk < 300; walk += 1) {
      const start = { x: next() * 1.1 - 0.55, z: next() * 5 - 1.5 };
      let heading = next() * Math.PI * 2;
      walkRider(start, (tick) => {
        if (tick % 30 === 0) heading += (next() - 0.5) * 2.5;
        return heading;
      }, 20 * 60, walk % 2 ? MOVEMENT.personRunSpeed : MOVEMENT.personWalkSpeed, (at) => {
        worst = Math.max(worst, deepestOverlap(at, BUS_RIDER_COLLIDERS));
      });
    }
    expect(worst).toBeLessThan(1e-3);
  });
});

/** The runtime's riding step, tick by tick: a walk along `heading`, kept to the aisle and
 * out of the saloon's fittings. Reports where the rider is after every tick. */
function walkRider(
  start: { x: number; z: number },
  heading: (tick: number) => number,
  ticks: number,
  pace: number,
  onTick: (at: { x: number; z: number }) => void,
): { x: number; z: number } {
  const dt = SIMULATION.fixedDt;
  const clamped = clampToBusFloor(start.x, start.z);
  let at = resolveAgainstBusInterior(clamped.x, clamped.z, BUS_RIDER_RADIUS);
  for (let tick = 0; tick < ticks; tick += 1) {
    const angle = heading(tick);
    const step = clampToBusFloor(at.x + Math.sin(angle) * pace * dt, at.z + Math.cos(angle) * pace * dt);
    at = resolveAgainstBusInterior(step.x, step.z, BUS_RIDER_RADIUS);
    onTick(at);
  }
  return at;
}

/** How far the rider's body reaches into the box it overlaps most, or 0. */
function deepestOverlap(at: { x: number; z: number }, boxes: readonly typeof BUS_RIDER_COLLIDERS[number][]): number {
  let worst = 0;
  for (const box of boxes) {
    const dx = at.x - THREE.MathUtils.clamp(at.x, box.minX, box.maxX);
    const dz = at.z - THREE.MathUtils.clamp(at.z, box.minZ, box.maxZ);
    worst = Math.max(worst, BUS_RIDER_RADIUS - Math.hypot(dx, dz));
  }
  return worst;
}

describe('bus scale', () => {
  it('draws the bus a little larger than its sheet, the whole body alike', () => {
    expect(BUS_SCALE).toBeGreaterThan(1);
    expect(BUS_SCALE).toBeLessThan(1.3);
    const model = createScaledBusModel();
    expect(model.group.scale.toArray()).toEqual([BUS_SCALE, BUS_SCALE, BUS_SCALE]);
  });

  it('moves a wheel by its travel in the world, inside the scaled body', () => {
    const model = createScaledBusModel();
    setBusWheelTravel(model, model.wheelRoll.map(() => 0.1));
    model.group.updateMatrixWorld(true);
    const rear = model.wheelRoll[0];
    const world = rear.getWorldPosition(new THREE.Vector3());
    expect(world.y).toBeCloseTo(BUS_AXLE_Y * BUS_SCALE + 0.1, 6);
  });
});

describe('computeRiderWorldPosition', () => {
  it('carries a bus-local offset out through the body\'s scale when given one', () => {
    const result = computeRiderWorldPosition({ x: 10, z: 20 }, 0, { x: 1, z: 2 }, BUS_SCALE);
    expect(result.x).toBeCloseTo(10 + BUS_SCALE);
    expect(result.z).toBeCloseTo(20 + 2 * BUS_SCALE);
  });

  it('adds an unrotated local offset straight onto the bus position when the bus faces forward', () => {
    const result = computeRiderWorldPosition({ x: 10, z: 20 }, 0, { x: 1, z: 2 });
    expect(result.x).toBeCloseTo(11);
    expect(result.z).toBeCloseTo(22);
  });

  it('rotates the local offset by the bus heading before adding it', () => {
    // A quarter turn (pi/2) swings a rider standing to the bus's local +x side (its
    // left) around to sit behind the bus in world +z, the same way a real seat fixed
    // to the chassis follows the chassis when it turns.
    const result = computeRiderWorldPosition({ x: 0, z: 0 }, Math.PI / 2, { x: 1, z: 0 });
    expect(result.x).toBeCloseTo(0);
    expect(result.z).toBeCloseTo(-1);
  });

  it('tracks the bus body as it moves, which is the whole point: this must run every tick the bus is occupied, including while driving or braking', () => {
    // This is the regression this test exists for: computeRiderWorldPosition captures
    // the "position = bus position + rotated local offset" math that must run on
    // every occupied tick (see the `if (riding)`, not `else if`, comment at its call
    // site in terminalVelocityRuntime.tsx). If that were ever chained back onto `else if
    // (riding)` after `if (traveling)`, the rider's position would freeze while the
    // bus is actually driving or braking even though this function itself still
    // computes correctly — so this test pins the pure math a caller-side regression
    // would silently stop invoking.
    const busAtStop = { x: 0, z: 0 };
    const busMidRoute = { x: 50, z: 30 };
    const offset = { x: 0.5, z: -1 };

    const atStop = computeRiderWorldPosition(busAtStop, 0, offset);
    const midRoute = computeRiderWorldPosition(busMidRoute, 0, offset);

    expect(midRoute.x - atStop.x).toBeCloseTo(busMidRoute.x - busAtStop.x);
    expect(midRoute.z - atStop.z).toBeCloseTo(busMidRoute.z - busAtStop.z);
  });
});

describe('bus driver', () => {
  it('sits at BUS_DRIVER_POSITION, in the cab on the driver\'s side', () => {
    const model = createBusModel();
    try {
      const driver = model.group.getObjectByName('bus:driver')!;
      expect(driver.position.toArray()).toEqual([BUS_DRIVER_POSITION.x, BUS_DRIVER_POSITION.y, BUS_DRIVER_POSITION.z]);
      expect(BUS_DRIVER_POSITION.x).toBeGreaterThan(0);
      // On the model's own driver's seat: over the cushion, clear of the backrest.
      model.group.updateMatrixWorld(true);
      const body = new THREE.Box3().setFromObject(driver);
      expect(body.min.y).toBeCloseTo(BUS_FLOOR_Y, 1);
      expect(body.min.z).toBeGreaterThan(3.95);
      expect(body.max.z).toBeLessThan(4.85);
      // A silhouette: one shape, near black, that no light falls on.
      const material = (driver as THREE.Mesh).material as THREE.MeshBasicMaterial;
      expect(material).toBeInstanceOf(THREE.MeshBasicMaterial);
      expect(Math.max(material.color.r, material.color.g, material.color.b)).toBeLessThan(0.01);
    } finally {
      model.dispose();
    }
  });
});

describe('bus interior lighting', () => {
  it('adds no real lights beyond the two headlights', () => {
    const model = createBusModel();
    try {
      expect(descendants(model).filter((object) => object instanceof THREE.Light)).toHaveLength(2);
    } finally {
      model.dispose();
    }
  });
});

describe('the SL bus model file', () => {
  const boxOf = (model: ReturnType<typeof createBusModel>, name: string) => {
    model.group.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(model.group.getObjectByName(name)!);
  };

  it('is what the whole bus is drawn with: only the signs and the driver are built', () => {
    const bare = createScaledBusModel();
    const built = descendants(bare).filter((object) => object instanceof THREE.Mesh).map((mesh) => mesh.name).sort();
    expect(built).toEqual(['bus:display', 'bus:driver', 'bus:interior-sign', 'bus:proximity-sign']);
    bare.dispose();
  });

  it('measures what the dimension sheet says', () => {
    const model = createBusModel();
    try {
      const body = boxOf(model, 'bus:body');
      expect(body.max.z - body.min.z).toBeCloseTo(BUS_DIMENSIONS.length, 1);
      expect(body.max.y).toBeCloseTo(BUS_DIMENSIONS.height, 2);
      expect(boxOf(model, 'body-paint').max.x).toBeCloseTo(BUS_DIMENSIONS.width / 2, 1);
      // One level floor, from the back row to the dashboard.
      const floor = model.group.getObjectByName('body-floor')!;
      for (const z of [BUS_FLOOR_BACK_Z, -2.6, 0, 2.9, BUS_FLOOR_FRONT_Z]) {
        const down = new THREE.Raycaster(new THREE.Vector3(0, 1.5, z), new THREE.Vector3(0, -1, 0));
        expect(down.intersectObject(floor)[0].point.y).toBeCloseTo(BUS_FLOOR_Y, 2);
      }
    } finally {
      model.dispose();
    }
  });

  it('stands every tyre on the road, round its own axle', () => {
    const model = createBusModel();
    try {
      model.group.updateMatrixWorld(true);
      for (const wheel of model.wheelRoll) {
        const box = new THREE.Box3().setFromObject(wheel);
        const hub = wheel.getWorldPosition(new THREE.Vector3());
        expect(box.min.y).toBeCloseTo(0, 2);
        expect(box.max.y - hub.y).toBeCloseTo(BUS_WHEEL_RADIUS, 2);
        expect((box.min.z + box.max.z) / 2).toBeCloseTo(hub.z, 2);
        expect(Math.abs((box.min.x + box.max.x) / 2 - hub.x)).toBeLessThan(0.04);
      }
    } finally {
      model.dispose();
    }
  });

  it('has a seat where the opening sits the rider down', () => {
    const model = createBusModel();
    try {
      model.group.updateMatrixWorld(true);
      const seats = model.group.getObjectByName('body-seat') as THREE.Mesh;
      const down = new THREE.Raycaster(new THREE.Vector3(-BUS_SEAT_X, 1.2, 1.1), new THREE.Vector3(0, -1, 0));
      const [cushion] = down.intersectObject(seats);
      expect(Math.abs(cushion.point.y - BUS_SEAT_CUSHION_TOP_Y)).toBeLessThan(0.06);
    } finally {
      model.dispose();
    }
  });

  it('leaves the doorway open to walk through once the doors are', () => {
    const model = createBusModel();
    try {
      const out = new THREE.Raycaster(
        new THREE.Vector3(0, 1.4, (BUS_DOOR_BACK_Z + BUS_DOOR_FRONT_Z) / 2 + 0.1), new THREE.Vector3(-1, 0, 0), 0, 2.5,
      );
      setBusDoorOpen(model, 0);
      model.group.updateMatrixWorld(true);
      expect(out.intersectObject(model.group, true).length).toBeGreaterThan(0);
      setBusDoorOpen(model, 1);
      model.group.updateMatrixWorld(true);
      expect(out.intersectObject(model.group, true)).toHaveLength(0);
    } finally {
      model.dispose();
    }
  });

  it('is shared: a disposed bus leaves the geometry and the materials to the others', () => {
    const scene = glb.clone(true);
    const paint = scene.getObjectByName('body-paint') as THREE.Mesh;
    const template = paint.material as THREE.Material;
    const geometryDispose = vi.spyOn(paint.geometry, 'dispose');
    const templateDispose = vi.spyOn(template, 'dispose');
    const model = createScaledBusModel();
    attachBusGlb(model, scene);
    expect(paint.material).not.toBe(template);
    const ownDispose = vi.spyOn(paint.material as THREE.Material, 'dispose');
    model.dispose();
    expect(ownDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).not.toHaveBeenCalled();
    expect(templateDispose).not.toHaveBeenCalled();
  });

  it('draws few meshes', () => {
    const model = createBusModel();
    try {
      expect(descendants(model).filter((object) => object instanceof THREE.Mesh).length).toBeLessThanOrEqual(35);
    } finally {
      model.dispose();
    }
  });
});
