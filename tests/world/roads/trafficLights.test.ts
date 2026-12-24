import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  createPedestrianSignals,
  createTrafficLights,
  CROSSING_ALL_RED_BEFORE_WALK,
  CROSSING_VEHICLE_AMBER_SECONDS,
  CROSSING_VEHICLE_GREEN_SECONDS,
  CROSSING_WALK_SECONDS,
  findRouteSignalStops,
  JUNCTION_WALK_SECONDS,
  nextBlockingSignalStop,
  resolvePedestrianAspect,
  resolveSignalAspect,
  SIGNAL_AMBER_SECONDS,
  SIGNAL_CYCLE_SECONDS,
  SIGNAL_GREEN_SECONDS,
  SIGNAL_LIGHT_FADE_SECONDS,
  type TrafficSignal,
} from '@/world/roads/trafficLights';
import type { LocalPoint } from '@/world/types';

const signal = (overrides: Partial<TrafficSignal> = {}): TrafficSignal => ({
  x: 0, z: 0, yaw: 0, group: 0, offsetSeconds: 0, stops: [], ...overrides,
});

/** A junction's two streets: one mast in each, the second crossing the first. */
const junction = (): TrafficSignal[] => [signal({ x: -12 }), signal({ z: 12, yaw: Math.PI / 2, group: 1 })];

describe('resolveSignalAspect', () => {
  it('runs green, then amber, then red within one cycle', () => {
    const head = signal();
    expect(resolveSignalAspect(head, 0)).toBe('green');
    expect(resolveSignalAspect(head, SIGNAL_GREEN_SECONDS - 0.1)).toBe('green');
    expect(resolveSignalAspect(head, SIGNAL_GREEN_SECONDS + 0.1)).toBe('amber');
    expect(resolveSignalAspect(head, SIGNAL_GREEN_SECONDS + SIGNAL_AMBER_SECONDS + 0.1)).toBe('red');
  });

  it('never shows green to both groups at once', () => {
    const a = signal({ group: 0 });
    const b = signal({ group: 1 });
    for (let t = 0; t < SIGNAL_CYCLE_SECONDS; t += 0.25) {
      const both = resolveSignalAspect(a, t) !== 'red' && resolveSignalAspect(b, t) !== 'red';
      expect([t, both]).toEqual([t, false]);
    }
  });

  it('repeats exactly once per cycle, and handles a clock behind its own offset', () => {
    const head = signal({ offsetSeconds: 7.5 });
    expect(resolveSignalAspect(head, 3)).toBe(resolveSignalAspect(head, 3 + SIGNAL_CYCLE_SECONDS));
    // A negative phase must wrap forward, not fall off the end of the cycle.
    expect(['red', 'amber', 'green']).toContain(resolveSignalAspect(head, -100));
  });
});

describe('findRouteSignalStops', () => {
  const line = (x: number, dirX: 1 | -1) => ({ x, z: 0, dirX, dirZ: 0, acrossStart: 0.5, acrossEnd: 4 });
  const near = signal({ stops: [line(-2.6, 1), line(2.6, -1)] });
  const far = signal({ x: 400, stops: [line(397.4, 1), line(402.6, -1)] });
  const eastbound: LocalPoint[] = [{ x: -60, z: 0.5 }, { x: 0, z: 0 }, { x: 460, z: 0 }];

  it('stops a route at the line its own direction waits at, once, in order', () => {
    const stops = findRouteSignalStops(eastbound, [far, near]);
    expect(stops.map((stop) => stop.signal)).toEqual([near, far]);
    expect(stops[0].traveledMeters).toBeCloseTo(57.4, 1);
    // The other way, at the line on the crossing's other side.
    const back = findRouteSignalStops([{ x: 60, z: 0 }, { x: -60, z: 0 }], [near]);
    expect(back.map((stop) => stop.traveledMeters)).toEqual([57.4]);
  });

  it('finds nothing for a route across the street, or along the next one', () => {
    expect(findRouteSignalStops([{ x: 0, z: -60 }, { x: 0, z: 60 }], [near])).toHaveLength(0);
    expect(findRouteSignalStops([{ x: -60, z: 12 }, { x: 60, z: 12 }], [near])).toHaveLength(0);
  });
});

describe('nextBlockingSignalStop', () => {
  const stopAt = (traveledMeters: number, overrides: Partial<TrafficSignal> = {}) => ({
    traveledMeters,
    signal: signal({ offsetSeconds: 0, ...overrides }),
  });

  it('returns null when nothing is ahead', () => {
    expect(nextBlockingSignalStop([], 0, 0)).toBeNull();
  });

  it('ignores a stop already behind the bus', () => {
    const stops = [stopAt(10)];
    expect(nextBlockingSignalStop(stops, 50, 0)).toBeNull();
  });

  it('ignores a stop currently showing green', () => {
    const stops = [stopAt(50)];
    // t=0 is green for group 0 (see resolveSignalAspect tests above).
    expect(nextBlockingSignalStop(stops, 0, 0)).toBeNull();
  });

  it('blocks on a stop currently showing red or amber', () => {
    const stops = [stopAt(50)];
    const redAt = SIGNAL_GREEN_SECONDS + SIGNAL_AMBER_SECONDS + 0.1;
    expect(nextBlockingSignalStop(stops, 0, redAt)?.traveledMeters).toBe(50);
  });

  it('skips a green stop and blocks on the next red one ahead', () => {
    const stops = [stopAt(50, { group: 0 }), stopAt(100, { group: 1 })];
    // At t=0, group 0 is green and group 1 is red (opposed phases).
    expect(nextBlockingSignalStop(stops, 0, 0)?.traveledMeters).toBe(100);
  });
});

describe('createTrafficLights', () => {
  it('builds an empty, harmless batch when there is nothing to signal', () => {
    const batch = createTrafficLights([]);
    expect(batch.group.children).toHaveLength(0);
    expect(() => batch.update(12)).not.toThrow();
    expect(() => batch.setNight(1)).not.toThrow();
  });

  it('glows at night round the lit lens only, and tells of each change', () => {
    const signals = junction();
    const batch = createTrafficLights(signals);
    const mesh = (name: string) => batch.group.getObjectByName(`world:traffic-lights:${name}`) as THREE.InstancedMesh;
    const changed: TrafficSignal[] = [];
    batch.update(0, (which) => changed.push(which));
    expect(changed).toEqual(signals);
    // By day the glows are not drawn at all.
    batch.setNight(0);
    for (const name of ['red-glow', 'amber-glow', 'green-glow']) expect(mesh(name).visible).toBe(false);
    batch.setNight(1);
    for (const name of ['red-glow', 'amber-glow', 'green-glow']) {
      expect(mesh(name).visible).toBe(true);
      expect((mesh(name).material as THREE.ShaderMaterial).blending).toBe(THREE.AdditiveBlending);
    }
    // The first street is green at 0 and the crossing one red: only those lenses glow. Two
    // heads to a mast, so mast `i`'s front head is instance 2i.
    const lit = (aspect: string, signal: number) => mesh(`${aspect}-glow`).geometry.getAttribute('aLit').getX(signal * 2);
    expect([lit('red', 0), lit('amber', 0), lit('green', 0)]).toEqual([0, 0, 1]);
    expect([lit('red', 1), lit('amber', 1), lit('green', 1)]).toEqual([1, 0, 0]);
    // Told again when it changes, and not while it shows what it did: what the light baked
    // round the mast is recoloured by.
    batch.update(1, (which) => changed.push(which));
    expect(changed).toHaveLength(2);
    batch.update(SIGNAL_CYCLE_SECONDS / 2 + 1, (which) => changed.push(which));
    expect(changed).toHaveLength(4);
    expect([lit('red', 0), lit('green', 0)]).toEqual([1, 0]);
    // And the lit lens itself runs past white at night.
    const lens = mesh('green').material as THREE.MeshBasicMaterial;
    expect(lens.color.r).toBeGreaterThan(1);
    batch.setNight(0);
    expect(lens.color.r).toBe(1);
  });

  it('switches the lens at once and fades the light on its own housing', () => {
    const batch = createTrafficLights(junction());
    const mesh = (part: string) => batch.group.getObjectByName(`world:traffic-lights:${part}`) as THREE.InstancedMesh;
    const glow = () => mesh('housings').geometry.getAttribute('aHeadGlow').getY(0);
    // Signal 0 turns red at green + amber; a rebuild painting it mid-red shows red at once.
    batch.update(SIGNAL_GREEN_SECONDS + SIGNAL_AMBER_SECONDS + 5);
    const red = new THREE.Color(0xff2d1c);
    const green = new THREE.Color(0x2bff62);
    expect(glow()).toBeCloseTo(red.g, 5);
    // Back to the start of the cycle and on into green: the lens is green at once, the light
    // half way from red to green a moment after.
    batch.update(SIGNAL_CYCLE_SECONDS);
    batch.update(SIGNAL_CYCLE_SECONDS + SIGNAL_LIGHT_FADE_SECONDS / 2);
    const lens = new THREE.Color();
    mesh('green').getColorAt(0, lens);
    expect(lens.g).toBeGreaterThan(0.9);
    expect(glow()).toBeGreaterThan(red.g + 0.1);
    expect(glow()).toBeLessThan(green.g - 0.1);
    batch.update(SIGNAL_CYCLE_SECONDS + SIGNAL_LIGHT_FADE_SECONDS + 0.01);
    expect(glow()).toBeCloseTo(green.g, 5);
  });

  it('lights exactly one lens per head and repaints it when the aspect changes', () => {
    const batch = createTrafficLights(junction());
    const lens = (aspect: string) => batch.group.getObjectByName(`world:traffic-lights:${aspect}`) as THREE.InstancedMesh;
    // Signal `i`'s front head is instance 2i.
    const brightness = (mesh: THREE.InstancedMesh, signal: number) => {
      const color = new THREE.Color();
      mesh.getColorAt(signal * 2, color);
      return color.r + color.g + color.b;
    };

    batch.update(0);
    const green = lens('green');
    const red = lens('red');
    expect(brightness(green, 0)).toBeGreaterThan(brightness(red, 0));

    // The crossing street is stopped at the very same instant.
    expect(brightness(red, 1)).toBeGreaterThan(brightness(green, 1));

    // Half a cycle later the two have swapped.
    batch.update(SIGNAL_CYCLE_SECONDS / 2);
    expect(brightness(red, 0)).toBeGreaterThan(brightness(green, 0));
    expect(brightness(green, 1)).toBeGreaterThan(brightness(red, 1));
  });

  it('keeps an extinguished signal head dark across aspect updates', () => {
    const batch = createTrafficLights(junction());
    const mesh = (part: string) => batch.group.getObjectByName(`world:traffic-lights:${part}`) as THREE.InstancedMesh;
    batch.setNight(1);
    batch.update(0);
    batch.setLit(0, false);
    for (const aspect of ['red', 'amber', 'green']) {
      expect(mesh(`${aspect}-glow`).geometry.getAttribute('aLit').getX(0)).toBe(0);
      expect(mesh(`${aspect}-glow`).geometry.getAttribute('aLit').getX(1)).toBe(0);
    }
    // Advancing the clock must not re-light the knocked-over head.
    batch.update(SIGNAL_CYCLE_SECONDS / 2);
    for (const aspect of ['red', 'amber', 'green']) {
      expect(mesh(`${aspect}-glow`).geometry.getAttribute('aLit').getX(0)).toBe(0);
    }
  });
});

describe('signal heads', () => {
  const instanceAt = (mesh: THREE.InstancedMesh, index: number) => {
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(index, matrix);
    const position = new THREE.Vector3();
    position.setFromMatrixPosition(matrix);
    return { position };
  };

  it('gives every mast a head each way showing the same aspect', () => {
    const signals = junction();
    const batch = createTrafficLights(signals);
    const mesh = (part: string) => batch.group.getObjectByName(`world:traffic-lights:${part}`) as THREE.InstancedMesh;
    expect(mesh('housings').count).toBe(signals.length * 2);
    expect(mesh('green').count).toBe(signals.length * 2);
    expect(mesh('poles').count).toBe(signals.length);
    batch.setNight(1);
    batch.update(0);
    const glow = (aspect: string, index: number) => mesh(`${aspect}-glow`).geometry.getAttribute('aLit').getX(index);
    for (let index = 0; index < signals.length; index += 1) {
      expect(glow('green', index * 2 + 1)).toBe(glow('green', index * 2));
      expect(glow('red', index * 2 + 1)).toBe(glow('red', index * 2));
      // In front of the mast and behind it, both clear of the pole.
      const head = signals[index];
      const front = instanceAt(mesh('housings'), index * 2).position;
      const back = instanceAt(mesh('housings'), index * 2 + 1).position;
      const along = (at: THREE.Vector3) => (at.x - head.x) * Math.sin(head.yaw) + (at.z - head.z) * Math.cos(head.yaw);
      expect(along(front)).toBeGreaterThan(0.1);
      expect(along(back)).toBeLessThan(-0.1);
    }
  });

  it('draws flat lenses and one merged, vertex-coloured head', () => {
    const batch = createTrafficLights([signal()]);
    const lens = batch.group.getObjectByName('world:traffic-lights:red') as THREE.InstancedMesh;
    const housing = batch.group.getObjectByName('world:traffic-lights:housings') as THREE.InstancedMesh;
    expect(lens.geometry).toBeInstanceOf(THREE.CircleGeometry);
    expect(housing.geometry.getAttribute('color')).toBeDefined();
    expect((housing.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
  });

  it('puts a figure in the walk lenses, a different one for each', () => {
    const batch = createPedestrianSignals([{ x: 0, z: 6, yaw: Math.PI, offsetSeconds: 0 }]);
    const map = (aspect: string) => ((batch.group.getObjectByName(`world:pedestrian-signals:${aspect}`) as THREE.InstancedMesh)
      .material as THREE.MeshBasicMaterial).map as THREE.DataTexture;
    expect(map('red')).toBeInstanceOf(THREE.DataTexture);
    expect(map('green')).toBeInstanceOf(THREE.DataTexture);
    const red = map('red').image.data as Uint8Array;
    const green = map('green').image.data as Uint8Array;
    expect(Math.max(...red)).toBe(255);
    expect(Math.min(...red)).toBeLessThan(100);
    expect(red).not.toEqual(green);
  });
});

describe('junction walk signals', () => {
  it('never shows walk while the traffic being crossed has anything but red', () => {
    for (const walksWith of [0, 1] as const) {
      const crossed = signal({ group: (1 - walksWith) as 0 | 1, offsetSeconds: 7 });
      const alongside = signal({ group: walksWith, offsetSeconds: 7 });
      const walk = { offsetSeconds: 7, junctionGroup: walksWith };
      let greenSeconds = 0;
      for (let t = 0; t < SIGNAL_CYCLE_SECONDS * 2; t += 0.25) {
        if (resolvePedestrianAspect(walk, t) !== 'green') continue;
        greenSeconds += 0.25;
        expect(resolveSignalAspect(crossed, t)).toBe('red');
        expect(resolveSignalAspect(alongside, t)).toBe('green');
      }
      expect(greenSeconds).toBeCloseTo(JUNCTION_WALK_SECONDS * 2, 0);
    }
  });
});

describe('zebra crossing traffic lights', () => {
  it('keeps vehicle green/amber and pedestrian green strictly mutually exclusive with all-red clearance', () => {
    const vehicle = signal({ group: undefined });
    const ped = { offsetSeconds: 0 };
    const walkStart = CROSSING_VEHICLE_GREEN_SECONDS + CROSSING_VEHICLE_AMBER_SECONDS + CROSSING_ALL_RED_BEFORE_WALK;
    for (let t = 0; t < SIGNAL_CYCLE_SECONDS * 2; t += 0.5) {
      const v = resolveSignalAspect(vehicle, t);
      const p = resolvePedestrianAspect(ped, t);
      if (p === 'green') expect(v).toBe('red');
      if (v !== 'red') expect(p).toBe('red');
    }
    expect(resolveSignalAspect(vehicle, 1)).toBe('green');
    expect(resolveSignalAspect(vehicle, CROSSING_VEHICLE_GREEN_SECONDS + 1)).toBe('amber');
    expect(resolvePedestrianAspect(ped, walkStart + 1)).toBe('green');
    expect(resolvePedestrianAspect(ped, walkStart + CROSSING_WALK_SECONDS + 0.5)).toBe('red');
    expect(resolveSignalAspect(vehicle, walkStart + CROSSING_WALK_SECONDS + 0.5)).toBe('red');
  });

  it('creates an instanced pedestrian signal batch that switches lenses and darkens when extinguished', () => {
    const batch = createPedestrianSignals([{ x: 0, z: 6, y: 0.1, yaw: Math.PI, offsetSeconds: 0 }]);
    const redGlow = batch.group.getObjectByName('world:pedestrian-signals:red-glow') as THREE.InstancedMesh;
    const greenGlow = batch.group.getObjectByName('world:pedestrian-signals:green-glow') as THREE.InstancedMesh;
    batch.setNight(1);
    batch.update(1);
    expect([redGlow.geometry.getAttribute('aLit').getX(0), greenGlow.geometry.getAttribute('aLit').getX(0)]).toEqual([1, 0]);
    batch.update(CROSSING_VEHICLE_GREEN_SECONDS + CROSSING_VEHICLE_AMBER_SECONDS + CROSSING_ALL_RED_BEFORE_WALK + 1);
    expect([redGlow.geometry.getAttribute('aLit').getX(0), greenGlow.geometry.getAttribute('aLit').getX(0)]).toEqual([0, 1]);
    batch.setLit(0, false);
    expect([redGlow.geometry.getAttribute('aLit').getX(0), greenGlow.geometry.getAttribute('aLit').getX(0)]).toEqual([0, 0]);
  });
});
