import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BUS_SCALE, computeAckermannAngles } from '@/game/vehicles/busGeometry';
import {
  attachSlBusShell,
  BUS_AISLE_HALF_WIDTH,
  BUS_AXLE_Y,
  BUS_DOOR_BACK_Z,
  BUS_DOOR_FRONT_Z,
  BUS_DOOR_OPEN_ANGLE,
  BUS_DRIVER_POSITION,
  BUS_FLOOR_Y,
  BUS_FRONT_COLLIDERS,
  BUS_FRONT_AXLE_Z,
  BUS_HALF_TRACK,
  BUS_INTERIOR_HALF_LENGTH,
  BUS_INTERIOR_HALF_WIDTH,
  BUS_MAX_STEER,
  BUS_REAR_AXLE_Z,
  BUS_RIDER_COLLIDERS,
  BUS_SEAT_COLLIDERS,
  BUS_WHEEL_RADIUS,
  BUS_WHEELBASE,
  clampToBusFloor,
  computeRiderWorldPosition,
  createBusModel as createScaledBusModel,
  exportBusModelToGLB,
  exportBusModelToGLTF,
  resolveAgainstBusInterior,
  setBusBraking,
  setBusDisplayText,
  setBusDoorOpen,
  setBusNextStop,
  setBusNightFactor,
  setBusProximity,
  setBusShown,
  setBusSteer,
  setBusWheelRoll,
  setBusWheelTravel,
  isBusShown,
} from '@/game/vehicles/busModel';
import { createBusSuspension, wheelTravel } from '@/game/vehicles/busSuspension';

/** The model in its own frame, which every measurement here is taken in: it is built in the
 * dimension sheet's metres, and the group's scale (BUS_SCALE) is only how it is drawn. */
function createBusModel() {
  const model = createScaledBusModel();
  model.group.scale.setScalar(1);
  return model;
}
import { CHARACTER, MOVEMENT, SIMULATION } from '@/game/gameplayConfig';

function descendants(model: ReturnType<typeof createBusModel>) {
  const objects: THREE.Object3D[] = [];
  model.group.traverse((object) => objects.push(object));
  return objects;
}

describe('bus model', () => {
  it('has a muted-red shell, dark floor, left-side driver partition, and clear doorway', () => {
    const model = createBusModel();
    const floor = model.group.getObjectByName('bus:floor') as THREE.Mesh;
    const body = model.group.getObjectByName('bus:body-roof') as THREE.Mesh;
    const partition = model.group.getObjectByName('bus:driver-partition');
    const driver = model.group.getObjectByName('bus:driver');
    const seats = descendants(model).filter((object) => object.name.startsWith('bus:seat'));

    expect((body.material as THREE.MeshStandardMaterial).color.r)
      .toBeGreaterThan((body.material as THREE.MeshStandardMaterial).color.b);
    expect((floor.material as THREE.MeshStandardMaterial).color.getHex()).toBe(0x17191a);
    expect(partition?.position.x).toBeGreaterThan(0);
    expect(driver?.position.x).toBeGreaterThan(0);
    expect(seats.some((seat) => seat.position.x < 0 && seat.position.z > -3.1 && seat.position.z < -1.3)).toBe(false);
    expect(BUS_DOOR_OPEN_ANGLE).toBeCloseTo(-Math.PI / 2);
    model.dispose();
  });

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

    const tail = (model.group.getObjectByName('bus:tail-lamp--0.82') as THREE.Mesh).material as THREE.MeshStandardMaterial;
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
    expect(lights).toHaveLength(3);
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
    expect(lit()).toEqual([true, true, true]);
    setBusShown(model, false);
    expect(isBusShown(model)).toBe(false);
    expect(drawn('bus:body-roof')).toBe(false);
    expect(counted()).toBe(true);
    expect(lit()).toEqual([false, false, false]);
    // Night falling while it is away does not light a bus that is not there.
    setBusNightFactor(model, 0.9);
    expect(lit()).toEqual([false, false, false]);

    setBusShown(model, true);
    expect(isBusShown(model)).toBe(true);
    expect(drawn('bus:body-roof')).toBe(true);
    expect(lit()).toEqual([true, true, true]);
    model.dispose();
  });

  it('builds deterministic fixed scruff patch transforms', () => {
    const first = createBusModel();
    const second = createBusModel();
    const transforms = (model: typeof first) => descendants(model)
      .filter((object) => object.name.startsWith('bus:scruff-'))
      .map((object) => [object.position.toArray(), object.rotation.toArray(), object.scale.toArray()]);

    expect(transforms(first)).toHaveLength(8);
    expect(transforms(second)).toEqual(transforms(first));
    first.dispose();
    second.dispose();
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

  it('exports to glTF JSON with the expected structure', async () => {
    const model = createBusModel();
    const json = await exportBusModelToGLTF(model);
    const doc = JSON.parse(json);

    expect(doc.asset.version).toBe('2.0');
    expect(doc.scenes).toBeDefined();
    expect(doc.meshes.length).toBeGreaterThan(0);
    expect(doc.meshes.some((m: { primitives: { attributes: { POSITION?: unknown } }[] }) =>
      m.primitives.some((p) => p.attributes.POSITION !== undefined))).toBe(true);
    model.dispose();
  });

  it('exports to GLB binary starting with the glTF magic header', async () => {
    const model = createBusModel();
    const buffer = await exportBusModelToGLB(model);
    const view = new Uint32Array(buffer);

    // GLB magic number is 0x46546C67 ('glTF' in ASCII)
    expect(view[0]).toBe(0x46546C67);
    expect(buffer.byteLength).toBeGreaterThan(0);
    model.dispose();
  });

  it('includes canvas texture images in the glTF export', async () => {
    const model = createBusModel();
    // Force a display text change so the canvas texture has content
    setBusDisplayText(model, 'TEST STOP');
    const json = await exportBusModelToGLTF(model);
    const doc = JSON.parse(json);

    expect(doc.images.length).toBeGreaterThan(0);
    const hasEmbeddedDisplay = doc.images.some(
      (img: { uri?: string; bufferView?: number }) => img.uri !== undefined || img.bufferView !== undefined,
    );
    expect(hasEmbeddedDisplay).toBe(true);
    model.dispose();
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
      // rather than a flap hinged along one edge.
      expect(front.children[0].position.z).toBe(0);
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
    expect(BUS_WHEELBASE).toBeGreaterThan(6);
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

  it('rolls all six wheels together about their own axle, independent of steer lock', () => {
    const model = createBusModel();
    try {
      expect(model.wheelRoll).toHaveLength(6);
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
  it('lights the saloon and its ceiling panels as night comes in', () => {
    const model = createBusModel();
    try {
      // Never fully out: the roof shades the saloon from the sun, so a bus with its
      // lamps off in the afternoon is a black box inside. See INTERIOR_DAY_FLOOR.
      setBusNightFactor(model, 0);
      const daylight = model.interiorLight.intensity;
      expect(daylight).toBeGreaterThan(0);
      expect(model.interiorPanelMaterial.emissiveIntensity).toBeGreaterThan(0);

      // Both interior lighting and dipped headlights stay on by day and ramp up with dusk.
      const dayBeam = model.headlights[0].intensity;
      expect(dayBeam).toBeGreaterThan(0);
      setBusNightFactor(model, 0.2);
      expect(model.interiorLight.intensity).toBeGreaterThan(daylight);
      expect(model.headlights[0].intensity).toBeGreaterThan(dayBeam);

      setBusNightFactor(model, 1);
      const full = model.interiorLight.intensity;
      expect(full).toBeGreaterThan(0);
      // Dim and warm, not a second pair of headlights pointed at the seats.
      expect(full).toBeLessThan(model.headlights[0].intensity);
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

  it('keeps the saloon dim enough that the world outside stays the brighter thing', () => {
    const model = createBusModel();
    try {
      setBusNightFactor(model, 1);
      // The ceiling panels are unlit emissive surfaces; over 1 they blow out to flat
      // white and take the windows with them.
      expect(model.interiorPanelMaterial.emissiveIntensity).toBeLessThan(0.5);
      // Well under the sun's own daytime intensity (3.2), so the fill reads as a lamp
      // rather than as a second key light on the seats.
      expect(model.interiorLight.intensity).toBeLessThanOrEqual(2);
      // And dim for a night bus, which the opening wakes the rider in: the night ambient
      // through the windows carries the seats, the lamps only warm them.
      expect(model.interiorLight.intensity).toBeLessThanOrEqual(0.8);
      expect(model.interiorPanelMaterial.emissiveIntensity).toBeLessThanOrEqual(0.2);
      const pools = model.group.getObjectByName('bus:light-pools') as THREE.Mesh;
      expect((pools.material as THREE.MeshBasicMaterial).opacity).toBeLessThanOrEqual(0.16);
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
  /** The seats run down negative z (BUS_SEAT_OFFSET.z is -4.35), the windscreen is at
   * +z. A sign's plane faces its own +z, so a yaw of PI is what turns it to the saloon. */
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
    // Proud of the front glass, which sits at z 5.45.
    expect(model.display.position.z).toBeGreaterThan(5.45);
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

  it('clamps z to the interior half-length', () => {
    expect(clampToBusFloor(0, BUS_INTERIOR_HALF_LENGTH + 5)).toEqual({ x: 0, z: BUS_INTERIOR_HALF_LENGTH });
    expect(clampToBusFloor(0, -BUS_INTERIOR_HALF_LENGTH - 5)).toEqual({ x: 0, z: -BUS_INTERIOR_HALF_LENGTH });
  });

  it('clamps both axes independently at once', () => {
    const result = clampToBusFloor(BUS_INTERIOR_HALF_WIDTH + 1, -BUS_INTERIOR_HALF_LENGTH - 1);
    expect(result).toEqual({ x: BUS_AISLE_HALF_WIDTH, z: -BUS_INTERIOR_HALF_LENGTH });
  });
});

describe('resolveAgainstBusInterior', () => {
  it('leaves a point in the aisle, clear of every seat box, untouched', () => {
    expect(BUS_SEAT_COLLIDERS.length).toBeGreaterThan(0);
    const result = resolveAgainstBusInterior(0, 0, 0.3);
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

  it('boxes in the drawn front humps and cab, wherever the aisle can reach them', () => {
    // Read off the model, so moving a panel without its collider fails here. The housings'
    // returns along the side wall are left out: they stand where no rider can go.
    const model = createBusModel();
    try {
      model.group.updateMatrixWorld(true);
      const parts = ['bus:wheel-housings', 'bus:cab-back', 'bus:driver-partition', 'bus:driver-screen', 'bus:cab-back-screen'];
      let checked = 0;
      for (const name of parts) {
        const mesh = model.group.getObjectByName(name) as THREE.Mesh;
        const position = mesh.geometry.getAttribute('position');
        const vertex = new THREE.Vector3();
        for (let index = 0; index < position.count; index += 1) {
          vertex.fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
          if (vertex.z < 0 || Math.abs(vertex.x) > 1.1) continue;
          checked += 1;
          const inside = BUS_FRONT_COLLIDERS.some((box) => vertex.x >= box.minX - 1e-3 && vertex.x <= box.maxX + 1e-3
            && vertex.z >= box.minZ - 1e-3 && vertex.z <= box.maxZ + 1e-3);
          if (!inside) throw new Error(`${name} vertex (${vertex.x.toFixed(3)}, ${vertex.z.toFixed(3)}) is outside every rider collider`);
        }
      }
      expect(checked).toBeGreaterThan(100);
    } finally {
      model.dispose();
    }
  });

  it('stops a run up the aisle at the cab\'s back wall, between the humps', () => {
    // From the seat a ride boards at, held straight for twelve seconds at a run. With a
    // single sweep the rider squeezed between the kerb-side hump and the partition into
    // the floor beside the cab, and on at the windscreen.
    const end = walkRider({ x: 0.88, z: -4.35 }, () => 0, 12 * 60, MOVEMENT.personRunSpeed, () => {});
    // Pressed into the corner of the cab's back wall and the kerb-side hump.
    const cabBack = BUS_FRONT_COLLIDERS[2];
    expect(end.z).toBeGreaterThan(cabBack.minZ - CHARACTER.radius);
    expect(end.z).toBeLessThan(cabBack.minZ - CHARACTER.radius + 0.1);
    expect(Math.abs(end.x)).toBeLessThan(BUS_FRONT_COLLIDERS[0].minX - CHARACTER.radius + 1e-3);
  });

  it('keeps a rider wandering the saloon out of the front humps and the cab', () => {
    // Every tick of 300 twenty-second walks that turn at random, at a walk and at a run,
    // from anywhere in the aisle behind the front housings.
    let random = 0x2f6b;
    const next = () => {
      random = (random * 1103515245 + 12345) & 0x7fffffff;
      return random / 0x7fffffff;
    };
    let worst = 0;
    let deepest = -Infinity;
    for (let walk = 0; walk < 300; walk += 1) {
      const start = { x: next() * 1.1 - 0.55, z: next() * 7.8 - 5.3 };
      let heading = next() * Math.PI * 2;
      walkRider(start, (tick) => {
        if (tick % 30 === 0) heading += (next() - 0.5) * 2.5;
        return heading;
      }, 20 * 60, walk % 2 ? MOVEMENT.personRunSpeed : MOVEMENT.personWalkSpeed, (at) => {
        worst = Math.max(worst, deepestOverlap(at, BUS_RIDER_COLLIDERS));
        deepest = Math.max(deepest, at.z);
      });
    }
    expect(worst).toBeLessThan(1e-3);
    // Never past the cab's back wall, so never in the cab or on the floor beside it.
    expect(deepest).toBeLessThan(BUS_FRONT_COLLIDERS[2].minZ - CHARACTER.radius + 0.1);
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
  let at = resolveAgainstBusInterior(clamped.x, clamped.z, CHARACTER.radius);
  for (let tick = 0; tick < ticks; tick += 1) {
    const angle = heading(tick);
    const step = clampToBusFloor(at.x + Math.sin(angle) * pace * dt, at.z + Math.cos(angle) * pace * dt);
    at = resolveAgainstBusInterior(step.x, step.z, CHARACTER.radius);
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
    worst = Math.max(worst, CHARACTER.radius - Math.hypot(dx, dz));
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
      // Between the cab's back wall and the console, which is what the cab is.
      expect(BUS_DRIVER_POSITION.z).toBeGreaterThan(3.96);
      expect(BUS_DRIVER_POSITION.z).toBeLessThan(4.58);
      // Seat, uniform and skin: three draws however much detail the figure carries.
      expect(driver.children.map((child) => child.name).sort()).toEqual([
        'bus:driver-body', 'bus:driver-seat', 'bus:driver-skin',
      ]);
    } finally {
      model.dispose();
    }
  });
});

/** The wheel-travel limit the suspension actually clamps to, read from it rather than
 * restated, so a change there has to keep these clearances or fail them. */
const FULL_TRAVEL = wheelTravel(createBusSuspension(), 0, 0, 10);
const FULL_DROOP = wheelTravel(createBusSuspension(), 0, 0, -10);

/** Steer angles from full lock one way to full lock the other. */
const STEER_SWEEP = Array.from({ length: 17 }, (_, index) => -BUS_MAX_STEER + (2 * BUS_MAX_STEER * index) / 16);

/** Every object on a wheel's own axle: the tyres and hubs that move. */
function wheelParts(model: ReturnType<typeof createBusModel>): Set<THREE.Object3D> {
  const parts = new Set<THREE.Object3D>();
  for (const axle of model.wheelRoll) axle.traverse((object) => parts.add(object));
  return parts;
}

function poseWheels(model: ReturnType<typeof createBusModel>, steer: number, travel: number): void {
  setBusSteer(model, steer);
  setBusWheelTravel(model, model.wheelRoll.map(() => travel));
  model.group.updateMatrixWorld(true);
}

/** A tyre or hub as the solid cylinder its faceted mesh is inscribed in, in the frame
 * its mesh puts it in: axle along local x, after the quarter turn baked into it. */
interface WheelSolid {
  inverse: THREE.Matrix4;
  radius: number;
  halfWidth: number;
}

function wheelSolids(axle: THREE.Group): WheelSolid[] {
  return axle.children.map((child) => {
    const mesh = child as THREE.Mesh;
    const { radiusTop, height } = (mesh.geometry as THREE.CylinderGeometry).parameters;
    return { inverse: mesh.matrixWorld.clone().invert(), radius: radiusTop, halfWidth: height / 2 };
  });
}

const scratch = new THREE.Vector3();

/** Signed distance from a bus-local point to the nearest of `solids`: negative inside. */
function distanceToSolids(point: THREE.Vector3, solids: readonly WheelSolid[]): number {
  let nearest = Infinity;
  for (const solid of solids) {
    const local = scratch.copy(point).applyMatrix4(solid.inverse);
    const across = Math.abs(local.x) - solid.halfWidth;
    const out = Math.hypot(local.y, local.z) - solid.radius;
    const distance = Math.min(Math.max(across, out), 0) + Math.hypot(Math.max(across, 0), Math.max(out, 0));
    nearest = Math.min(nearest, distance);
  }
  return nearest;
}

/** Every triangle of every mesh but the wheels', in the bus's frame. */
function staticTriangles(model: ReturnType<typeof createBusModel>): THREE.Triangle[] {
  model.group.updateMatrixWorld(true);
  const wheels = wheelParts(model);
  const triangles: THREE.Triangle[] = [];
  model.group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || wheels.has(object)) return;
    const geometry = object.geometry as THREE.BufferGeometry;
    const position = geometry.getAttribute('position');
    const index = geometry.getIndex();
    const count = index ? index.count : position.count;
    const corner = (at: number) => new THREE.Vector3()
      .fromBufferAttribute(position, index ? index.getX(at) : at)
      .applyMatrix4(object.matrixWorld);
    for (let at = 0; at < count; at += 3) triangles.push(new THREE.Triangle(corner(at), corner(at + 1), corner(at + 2)));
  });
  return triangles;
}

/** How close any other part of the bus may come to a tyre or hub. */
const REQUIRED_CLEARANCE = 0.01;

/**
 * Whether any point of a triangle comes within `clearance` of the solids. Exact rather
 * than sampled, by branch and bound on distance changing no faster than position does:
 * no point of a piece can be nearer than its centre's distance less its radius, so a
 * piece is split only while that bound falls inside `clearance` and its centre does not.
 */
function comesWithin(triangle: THREE.Triangle, solids: readonly WheelSolid[], clearance: number): boolean {
  const centre = new THREE.Vector3();
  const visit = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): boolean => {
    centre.copy(a).add(b).add(c).divideScalar(3);
    const distance = distanceToSolids(centre, solids);
    if (distance < clearance) return true;
    const reach = Math.max(centre.distanceTo(a), centre.distanceTo(b), centre.distanceTo(c));
    if (distance - reach >= clearance) return false;
    // A piece this small that still straddles the line is as good as touching it.
    if (reach < 1e-4) return true;
    const ab = a.clone().add(b).multiplyScalar(0.5);
    const bc = b.clone().add(c).multiplyScalar(0.5);
    const ca = c.clone().add(a).multiplyScalar(0.5);
    return visit(a, ab, ca) || visit(ab, b, bc) || visit(ca, bc, c) || visit(ab, bc, ca);
  };
  return visit(triangle.a, triangle.b, triangle.c);
}

interface SightHit {
  object: THREE.Object3D;
  distance: number;
  point: THREE.Vector3;
}

/**
 * Lines of sight through the model as it is posed now, cast against its triangles
 * flattened into the bus's frame once. Three's raycaster inverts every mesh's matrix
 * again for every ray, and these tests cast thousands. Faces are culled the way the
 * renderer culls them: a single-sided face blocks the view only from its front. Glass
 * and lamplight are kept apart, since neither hides what is behind it.
 */
function sightlines(model: ReturnType<typeof createBusModel>) {
  model.group.updateMatrixWorld(true);
  const flatten = (keep: (material: THREE.Material) => boolean) => {
    const corners: number[] = [];
    const owners: THREE.Mesh[] = [];
    const twoSided: boolean[] = [];
    const corner = new THREE.Vector3();
    model.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const material = object.material as THREE.Material;
      if (!keep(material)) return;
      const geometry = object.geometry as THREE.BufferGeometry;
      const position = geometry.getAttribute('position');
      const index = geometry.getIndex();
      const count = index ? index.count : position.count;
      for (let at = 0; at < count; at += 3) {
        for (let k = 0; k < 3; k += 1) {
          corner.fromBufferAttribute(position, index ? index.getX(at + k) : at + k).applyMatrix4(object.matrixWorld);
          corners.push(corner.x, corner.y, corner.z);
        }
        owners.push(object);
        twoSided.push(material.side === THREE.DoubleSide);
      }
    });
    return { corners: Float64Array.from(corners), owners, twoSided };
  };
  const opaque = flatten((material) => !material.transparent);
  const glass = flatten((material) => material.transparent && material.blending !== THREE.AdditiveBlending);

  /** Nearest hit within `far`, by Moller-Trumbore. */
  const cast = (set: ReturnType<typeof flatten>, origin: THREE.Vector3, direction: THREE.Vector3, far: number) => {
    const d = direction.clone().normalize();
    let best = far;
    let owner: THREE.Mesh | undefined;
    const c = set.corners;
    for (let tri = 0; tri < set.owners.length; tri += 1) {
      const o = tri * 9;
      const e1x = c[o + 3] - c[o]; const e1y = c[o + 4] - c[o + 1]; const e1z = c[o + 5] - c[o + 2];
      const e2x = c[o + 6] - c[o]; const e2y = c[o + 7] - c[o + 1]; const e2z = c[o + 8] - c[o + 2];
      const px = d.y * e2z - d.z * e2y; const py = d.z * e2x - d.x * e2z; const pz = d.x * e2y - d.y * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      // Positive when the ray meets the face's front, the side its winding faces.
      if (set.twoSided[tri] ? Math.abs(det) < 1e-12 : det < 1e-12) continue;
      const sx = origin.x - c[o]; const sy = origin.y - c[o + 1]; const sz = origin.z - c[o + 2];
      const u = (sx * px + sy * py + sz * pz) / det;
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y; const qy = sz * e1x - sx * e1z; const qz = sx * e1y - sy * e1x;
      const v = (d.x * qx + d.y * qy + d.z * qz) / det;
      if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (t > 1e-6 && t < best) {
        best = t;
        owner = set.owners[tri];
      }
    }
    return owner ? { object: owner, distance: best, point: origin.clone().addScaledVector(d, best) } : undefined;
  };
  return {
    /** The first thing a ray meets that blocks the view. */
    first: (origin: THREE.Vector3, direction: THREE.Vector3, far = 4): SightHit | undefined =>
      cast(opaque, origin, direction, far),
    /** Whether a ray passes through glass in the bus's side before going `before` metres. */
    throughGlass: (origin: THREE.Vector3, direction: THREE.Vector3, before: number) => {
      const hit = cast(glass, origin, direction, before);
      return hit !== undefined && Math.abs(hit.point.x) > 1.2;
    },
  };
}

const isWheel = (name: string) => /^bus:wheel-(front|rear)-/.test(name);

describe('bus wheel housings', () => {
  it('keeps every other part of the bus clear of every tyre at full lock and full travel', () => {
    const model = createBusModel();
    try {
      expect(FULL_TRAVEL).toBeGreaterThan(0.1);
      expect(FULL_DROOP).toBeCloseTo(-FULL_TRAVEL, 6);
      const triangles = staticTriangles(model);
      const restCentres = model.wheelRoll.map((axle) => axle.getWorldPosition(new THREE.Vector3()));
      // As far as any point of a wheel gets from where it rests: the tread's corner, plus
      // suspension travel, plus the clearance being asked for.
      const sweep = Math.hypot(BUS_WHEEL_RADIUS, 0.14) + FULL_TRAVEL + REQUIRED_CLEARANCE;
      const bounds = new THREE.Sphere();
      const near = restCentres.map((centre) => triangles.filter((triangle) => {
        triangle.getMidpoint(bounds.center);
        bounds.radius = Math.max(...[triangle.a, triangle.b, triangle.c].map((v) => v.distanceTo(bounds.center)));
        return bounds.center.distanceTo(centre) - bounds.radius < sweep;
      }));
      // The housings, bands, skirt, sill and floor all come within reach of some wheel,
      // so this is a real check and not a vacuous one.
      expect(near.every((list) => list.length > 50)).toBe(true);

      const touching = new Set<string>();
      for (const travel of [FULL_DROOP, 0, FULL_TRAVEL]) {
        for (const steer of STEER_SWEEP) {
          poseWheels(model, steer, travel);
          model.wheelRoll.forEach((axle, index) => {
            // Steering only moves the front wheels; the duals need each travel once.
            const front = axle.parent !== model.group;
            if (!front && steer !== STEER_SWEEP[0]) return;
            // Measured to the round cylinder each faceted tyre and hub is inscribed in.
            const solids = wheelSolids(axle);
            if (near[index].some((triangle) => comesWithin(triangle, solids, REQUIRED_CLEARANCE))) {
              touching.add(`${axle.name} at steer ${steer.toFixed(2)}, travel ${travel.toFixed(2)}`);
            }
          });
        }
      }
      expect([...touching]).toEqual([]);
    } finally {
      model.dispose();
    }
  }, 30_000);

  it('roofs every wheel over with its housing\'s lid', () => {
    const model = createBusModel();
    try {
      poseWheels(model, 0, FULL_TRAVEL);
      const sight = sightlines(model);
      for (const axle of model.wheelRoll) {
        const top = axle.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, BUS_WHEEL_RADIUS + 0.002, 0));
        const hit = sight.first(top, new THREE.Vector3(0, 1, 0));
        expect(hit?.object.name).toBe('bus:wheel-housings');
        expect(hit!.distance).toBeLessThan(0.1);
      }
    } finally {
      model.dispose();
    }
  });

  it('shows only wheel, housing and bodywork through an arch: never the saloon or the underframe', () => {
    const model = createBusModel();
    try {
      const sight = sightlines(model);
      const allowed = /^bus:(wheel-|left-(skirt|sill)|right-(skirt|sill|step-riser)|door-post)/;
      const up = new THREE.Vector3(0, 1, 0);
      const failures = new Set<string>();
      for (const axleZ of [BUS_REAR_AXLE_Z, BUS_FRONT_AXLE_Z]) {
        for (const side of [-1, 1]) {
          const inward = new THREE.Vector3(-side, 0, 0);
          const directions = [
            inward,
            inward.clone().applyAxisAngle(up, THREE.MathUtils.degToRad(25)),
            inward.clone().applyAxisAngle(up, THREE.MathUtils.degToRad(-25)),
            new THREE.Vector3(-side * Math.cos(0.35), -Math.sin(0.35), 0),
            new THREE.Vector3(-side * Math.cos(0.2), Math.sin(0.2), 0),
          ];
          for (let along = -0.6; along <= 0.6001; along += 0.05) {
            for (let y = 0.32; y <= 1.25; y += 0.05) {
              const origin = new THREE.Vector3(side * 1.5, y, axleZ + along);
              for (const direction of directions) {
                const hit = sight.first(origin, direction);
                // Looking down past the skirt is looking at the road, which is fine.
                const roadAt = direction.y < 0 ? origin.y / -direction.y : Infinity;
                if (!hit || hit.distance > roadAt) {
                  if (roadAt === Infinity) failures.add(`nothing behind the arch at ${axleZ}, side ${side}`);
                  continue;
                }
                // So is a view in through the glass of the door next to the kerb-side arch:
                // that is a window, not the arch.
                if (sight.throughGlass(origin, direction, hit.distance)) continue;
                if (!allowed.test(hit.object.name) || side * hit.point.x < 0.45) {
                  failures.add(`${hit.object.name} through the arch at ${axleZ}, side ${side}`);
                }
              }
            }
          }
        }
      }
      expect([...failures]).toEqual([]);
    } finally {
      model.dispose();
    }
  });

  it('runs an arch band over the top of every wheel', () => {
    const model = createBusModel();
    try {
      const sight = sightlines(model);
      for (const axleZ of [BUS_REAR_AXLE_Z, BUS_FRONT_AXLE_Z]) {
        for (const side of [-1, 1]) {
          // Down onto the top of the wheel from outside, and level at the band's height.
          const above = sight.first(new THREE.Vector3(side * 1.3, 2.2, axleZ), new THREE.Vector3(0, -1, 0));
          expect(above?.object.name).toBe('bus:wheel-arches');
          const level = sight.first(new THREE.Vector3(side * 1.6, BUS_AXLE_Y + 0.7, axleZ), new THREE.Vector3(-side, 0, 0));
          expect(level?.object.name).toBe('bus:wheel-arches');
          // Outside the band's top corners, inside the skirt's square cut, is body-coloured
          // panel (a spat at the back, infill at the front, the door's post where the
          // kerb-side rear arch meets the doorway), not the dark of the housing.
          for (const along of [-0.55, 0.55]) {
            const corner = sight.first(new THREE.Vector3(side * 1.6, BUS_AXLE_Y + 0.6, axleZ + along), new THREE.Vector3(-side, 0, 0));
            expect(corner?.object.name).toMatch(/^bus:(wheel-spats|door-post)/);
          }
        }
      }
    } finally {
      model.dispose();
    }
  });

  it('spats over most of each rear dual, leaving the bottom of the tyre in sight', () => {
    const model = createBusModel();
    try {
      const sight = sightlines(model);
      for (const side of [-1, 1]) {
        let covered = 0;
        let total = 0;
        for (let up = -BUS_WHEEL_RADIUS; up <= BUS_WHEEL_RADIUS; up += 0.02) {
          for (let along = -BUS_WHEEL_RADIUS; along <= BUS_WHEEL_RADIUS; along += 0.02) {
            if (Math.hypot(up, along) > BUS_WHEEL_RADIUS) continue;
            const origin = new THREE.Vector3(side * 1.6, BUS_AXLE_Y + up, BUS_REAR_AXLE_Z + along);
            const hit = sight.first(origin, new THREE.Vector3(-side, 0, 0));
            total += 1;
            if (hit && !isWheel(hit.object.name)) covered += 1;
          }
        }
        expect(covered / total).toBeGreaterThan(0.6);
        expect(covered / total).toBeLessThan(0.9);
      }
    } finally {
      model.dispose();
    }
  });

  it('hides every tyre from the saloon, at any lock and travel', () => {
    const model = createBusModel();
    try {
      // Seated and standing, down the aisle and either side of it, from the back seat to
      // the cab's back wall.
      const eyes: THREE.Vector3[] = [];
      for (const x of [-0.4, 0, 0.4]) {
        for (const height of [0.9, 1.45]) {
          for (let z = -5; z <= 3.5; z += 1.5) eyes.push(new THREE.Vector3(x, BUS_FLOOR_Y + height, z));
        }
      }
      const visible = new Set<string>();
      for (const [steer, travel] of [[0, FULL_TRAVEL], [BUS_MAX_STEER, FULL_TRAVEL], [-BUS_MAX_STEER, FULL_DROOP]] as const) {
        poseWheels(model, steer, travel);
        const sight = sightlines(model);
        for (const axle of model.wheelRoll) {
          const tyre = axle.children.find((child) => !child.name.endsWith('-hub'))!;
          const targets = Array.from({ length: 12 }, (_, index) => {
            const angle = (index / 12) * Math.PI * 2;
            return new THREE.Vector3(0, Math.cos(angle), Math.sin(angle))
              .multiplyScalar(BUS_WHEEL_RADIUS * 0.98)
              .applyMatrix4(tyre.matrixWorld);
          });
          for (const eye of eyes) {
            for (const target of targets) {
              const direction = target.clone().sub(eye);
              const hit = sight.first(eye, direction, direction.length() - 0.01);
              if (!hit || isWheel(hit.object.name)) visible.add(`${tyre.name} from ${eye.toArray()}`);
            }
          }
        }
      }
      expect([...visible]).toEqual([]);
    } finally {
      model.dispose();
    }
  });
});

describe('bus interior lighting', () => {
  const meshMaterial = <T extends THREE.Material>(model: ReturnType<typeof createBusModel>, name: string) =>
    (model.group.getObjectByName(name) as THREE.Mesh).material as T;

  it('adds no real lights: the two headlights and the one saloon fill, as before', () => {
    const model = createBusModel();
    try {
      const lights = descendants(model).filter((object): object is THREE.Light => object instanceof THREE.Light);
      expect(lights.map((light) => light.type).sort()).toEqual(['PointLight', 'SpotLight', 'SpotLight']);
    } finally {
      model.dispose();
    }
  });

  it('runs fluorescent diffusers down both sides of the saloon, on the panel material', () => {
    const model = createBusModel();
    try {
      const tubes = model.group.getObjectByName('bus:light-tubes') as THREE.Mesh;
      expect(tubes.material).toBe(model.interiorPanelMaterial);
      const bounds = new THREE.Box3().setFromObject(tubes);
      expect(bounds.min.x).toBeLessThan(-1.1);
      expect(bounds.max.x).toBeGreaterThan(1.1);
      expect(bounds.max.z - bounds.min.z).toBeGreaterThan(9);
    } finally {
      model.dispose();
    }
  });

  it('keeps the faked lamps and light pools dark by day and lights them at night', () => {
    const model = createBusModel();
    try {
      const pools = model.group.getObjectByName('bus:light-pools') as THREE.Mesh;
      const indicators = meshMaterial<THREE.MeshBasicMaterial>(model, 'bus:indicator-lamps');

      setBusNightFactor(model, 0);
      expect(pools.visible).toBe(false);
      const dayIndicators = indicators.color.r;
      const dayTubes = model.interiorPanelMaterial.emissiveIntensity;

      setBusNightFactor(model, 1);
      expect(pools.visible).toBe(true);
      expect((pools.material as THREE.MeshBasicMaterial).opacity).toBeGreaterThan(0);
      expect(indicators.color.r).toBeCloseTo(1, 6);
      // Dim by day, the way the rest of the saloon is: no more than a third of night.
      expect(dayIndicators).toBeGreaterThan(0);
      expect(dayIndicators).toBeLessThanOrEqual(indicators.color.r / 3 + 1e-6);
      expect(dayTubes).toBeLessThanOrEqual(model.interiorPanelMaterial.emissiveIntensity / 3 + 1e-6);

      setBusNightFactor(model, 0);
      expect(pools.visible).toBe(false);
      expect(indicators.color.r).toBeCloseTo(dayIndicators, 6);
    } finally {
      model.dispose();
    }
  });

  it('lights the step lamps only with the doors open, brighter after dark, in whatever order the setters run', () => {
    const stepLights = (model: ReturnType<typeof createBusModel>) => ({
      lamp: meshMaterial<THREE.MeshBasicMaterial>(model, 'bus:step-lights').color.r,
      pool: (model.group.getObjectByName('bus:step-pool') as THREE.Mesh).visible,
    });
    const model = createBusModel();
    const other = createBusModel();
    try {
      setBusNightFactor(model, 1);
      setBusDoorOpen(model, 0);
      expect(stepLights(model)).toEqual({ lamp: 0, pool: false });

      setBusDoorOpen(model, 1);
      const night = stepLights(model);
      expect(night.lamp).toBeGreaterThan(0);
      expect(night.pool).toBe(true);

      setBusNightFactor(model, 0);
      const day = stepLights(model);
      expect(day.lamp).toBeGreaterThan(0);
      expect(day.lamp).toBeLessThan(night.lamp);
      expect(day.pool).toBe(false);

      // And out again when the doors shut, night or not.
      setBusNightFactor(model, 1);
      setBusDoorOpen(model, 0);
      expect(stepLights(model)).toEqual({ lamp: 0, pool: false });

      // The same two inputs the other way round, and one of them repeated, land in the
      // same place: the lamps follow the latest door and night values, not a history.
      setBusDoorOpen(other, 1);
      setBusDoorOpen(other, 1);
      setBusNightFactor(other, 1);
      expect(stepLights(other)).toEqual(night);
    } finally {
      model.dispose();
      other.dispose();
    }
  });
});

describe('SL bus shell', () => {
  it('replaces the procedural exterior with the SL bus shell while keeping the interior saloon visible', () => {
    const model = createBusModel();
    const shell = new THREE.Group();
    const bodyMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.5, 3.14, 10.23),
      new THREE.MeshStandardMaterial({ name: 'body', color: 0x8f3631 }),
    );
    const interiorMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 1.5, 9.8),
      new THREE.MeshStandardMaterial({ name: 'interior', color: 0x111111 }),
    );
    const glassMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.5, 1.2, 9.9),
      new THREE.MeshStandardMaterial({ name: 'glass', transparent: true, opacity: 0.77 }),
    );
    const disposeSpy = vi.spyOn(bodyMesh.geometry, 'dispose');
    shell.add(bodyMesh, interiorMesh, glassMesh);

    try {
      attachSlBusShell(model, shell);
      expect(shell.parent?.name).toBe('bus:body');
      expect(interiorMesh.visible).toBe(false);
      expect(bodyMesh.visible).toBe(true);
      expect((glassMesh.material as THREE.MeshStandardMaterial).side).toBe(THREE.DoubleSide);
      expect((glassMesh.material as THREE.MeshStandardMaterial).opacity).toBeLessThanOrEqual(0.35);

      const roof = descendants(model).find((object) => object.name === 'bus:body-roof');
      const floor = descendants(model).find((object) => object.name === 'bus:floor');
      const sign = descendants(model).find((object) => object.name === 'bus:interior-sign');
      expect(roof?.visible).toBe(false);
      expect(floor?.visible).toBe(true);
      expect(sign?.visible).toBe(true);
    } finally {
      model.dispose();
    }
    expect(disposeSpy).not.toHaveBeenCalled();
  });
});

describe('bus draw budget', () => {
  /**
   * The bus drew 133 meshes before it had wheel housings or any faked lighting. Every
   * fitting added since is batched into one mesh per material, and the old ceiling
   * lamps, arch hoops and valance with them, so it now draws fewer; this keeps it so.
   */
  const BUS_MESH_BUDGET = 128;

  it(`draws no more than ${BUS_MESH_BUDGET} meshes`, () => {
    const model = createBusModel();
    try {
      const meshes = descendants(model).filter((object) => object instanceof THREE.Mesh);
      expect(meshes.length).toBeLessThanOrEqual(BUS_MESH_BUDGET);
    } finally {
      model.dispose();
    }
  });
});
