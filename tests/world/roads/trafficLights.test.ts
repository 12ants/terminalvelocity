import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  createPedestrianSignals,
  createTrafficLights,
  CROSSING_ALL_RED_BEFORE_WALK,
  CROSSING_VEHICLE_AMBER_SECONDS,
  CROSSING_VEHICLE_GREEN_SECONDS,
  CROSSING_WALK_SECONDS,
  findCrossingSignals,
  findRouteSignalStops,
  findTrafficSignals,
  findTrafficSignalsJob,
  nextBlockingSignalStop,
  resolvePedestrianAspect,
  resolveSignalAspect,
  SIGNAL_AMBER_SECONDS,
  SIGNAL_CYCLE_SECONDS,
  SIGNAL_GREEN_SECONDS,
  type TrafficSignal,
} from '@/world/roads/trafficLights';
import type { LocalPoint, WorldRoad } from '@/world/types';

const signal = (overrides: Partial<TrafficSignal> = {}): TrafficSignal => ({
  x: 0, z: 0, yaw: 0, group: 0, offsetSeconds: 0, ...overrides,
});

/** A crossroads: one primary running east-west, one residential running north-south. */
function crossroads(atX = 0, atZ = 0, suffix = ''): WorldRoad[] {
  return [
    {
      id: `main${suffix}`, kind: 'primary', width: 14,
      points: [{ x: atX - 60, z: atZ }, { x: atX, z: atZ }, { x: atX + 60, z: atZ }],
    },
    {
      id: `side${suffix}`, kind: 'residential', width: 9,
      points: [{ x: atX, z: atZ - 60 }, { x: atX, z: atZ }, { x: atX, z: atZ + 60 }],
    },
  ];
}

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

describe('findTrafficSignals', () => {
  it('signals no crossing where one road bridges or tunnels under the other', () => {
    // Two main roads that would be a signalled junction on the ground. Grade-separated, the
    // masts stood on the ground under the deck, and a bus on the bridge stopped for them.
    const under: WorldRoad = { id: 'under', kind: 'primary', width: 12, points: [{ x: -200, z: 0 }, { x: 200, z: 0 }] };
    const across = (structure: WorldRoad['structure']): WorldRoad => ({
      id: 'across', kind: 'primary', width: 12, structure, layer: structure === 'tunnel' ? -1 : 1,
      points: [{ x: 0, z: -200 }, { x: 0, z: 200 }],
    });
    expect(findTrafficSignals([under, { ...across('bridge'), structure: undefined, layer: undefined }], 40)).toHaveLength(4);
    expect(findTrafficSignals([under, across('bridge')], 40)).toEqual([]);
    expect(findTrafficSignals([under, across('tunnel')], 40)).toEqual([]);
  });

  it('signals a big crossing, one head per approach', () => {
    const signals = findTrafficSignals(crossroads(), 64);

    expect(signals).toHaveLength(4);
    expect(signals.filter((head) => head.group === 0)).toHaveLength(2);
    expect(signals.filter((head) => head.group === 1)).toHaveLength(2);
    // Every head shares the junction's cycle offset — they are one junction, not four.
    expect(new Set(signals.map((head) => head.offsetSeconds)).size).toBe(1);
    // ...and each stands back from the junction rather than in the middle of it.
    for (const head of signals) {
      expect(Math.hypot(head.x, head.z)).toBeGreaterThan(5);
      expect(Math.hypot(head.x, head.z)).toBeLessThan(20);
    }
  });

  it('stands each head on the near side of the traffic it stops, whichever side that keeps to', () => {
    for (const side of ['right', 'left'] as const) {
      for (const head of findTrafficSignals(crossroads(), 64, side)) {
        // The traffic it stops runs the reverse of where the head faces, toward the
        // junction; the head stands on that traffic's right where it keeps right. With x
        // east and z south, a heading (dx, dz)'s right is (-dz, dx).
        const dx = -Math.sin(head.yaw);
        const dz = -Math.cos(head.yaw);
        const across = head.x * -dz + head.z * dx;
        if (side === 'right') expect(across).toBeGreaterThan(0);
        else expect(across).toBeLessThan(0);
      }
    }
  });

  it('ignores a junction with no major road, and a road crossing nothing', () => {
    const minorOnly = crossroads().map((road) => ({ ...road, kind: 'residential' }));
    expect(findTrafficSignals(minorOnly, 64)).toHaveLength(0);

    expect(findTrafficSignals([crossroads()[0]], 64)).toHaveLength(0);
  });

  it('leaves a main road crossed by a back lane unsignalled', () => {
    // A driveway or service road off a main road is not a signalised junction, however
    // major the road it joins — signalling those put four heads on every car park exit.
    const lane = crossroads();
    lane[1] = { ...lane[1], kind: 'service', width: 4.5 };
    expect(findTrafficSignals(lane, 64)).toHaveLength(0);

    // A proper two-lane side street crossing the same road still counts.
    expect(findTrafficSignals(crossroads(), 64)).toHaveLength(4);
  });

  it('ignores two roads that merely run alongside each other', () => {
    // Parallel carriageways sharing a cell are a dual carriageway, not a crossing.
    const parallel: WorldRoad[] = [
      { id: 'a', kind: 'primary', width: 14, points: [{ x: -50, z: 0 }, { x: 50, z: 0 }] },
      { id: 'b', kind: 'primary', width: 14, points: [{ x: -50, z: 4 }, { x: 50, z: 4 }] },
    ];
    expect(findTrafficSignals(parallel, 64)).toHaveLength(0);
  });

  it('treats one junction as one junction however many vertices describe it', () => {
    const dense: WorldRoad[] = [
      {
        id: 'main', kind: 'primary', width: 14,
        points: [{ x: -30, z: 0 }, { x: -2, z: 0 }, { x: 0, z: 0 }, { x: 2, z: 0 }, { x: 30, z: 0 }],
      },
      {
        id: 'side', kind: 'secondary', width: 12,
        points: [{ x: 0, z: -30 }, { x: 0, z: -2 }, { x: 0, z: 0 }, { x: 0, z: 2 }, { x: 0, z: 30 }],
      },
    ];
    expect(findTrafficSignals(dense, 64)).toHaveLength(4);
  });

  it('staggers neighbouring junctions rather than switching the whole city together', () => {
    const signals = findTrafficSignals([...crossroads(0, 0, '-a'), ...crossroads(400, 0, '-b')], 64);
    const offsets = new Set(signals.map((head) => head.offsetSeconds));
    expect(signals).toHaveLength(8);
    expect(offsets.size).toBe(2);
  });

  it('honours the limit without emitting a part-signalled junction', () => {
    expect(findTrafficSignals(crossroads(), 3)).toHaveLength(0);
    expect(findTrafficSignals([...crossroads(0, 0, '-a'), ...crossroads(400, 0, '-b')], 4)).toHaveLength(4);
    expect(findTrafficSignals(crossroads(), 0)).toHaveLength(0);
  });

  it('finds junctions on both sides of both axes, kilometres from the origin', () => {
    // Integer cell keys have to stay distinct across negative coordinates: a key that
    // folded a negative row onto a neighbouring column would merge or lose junctions.
    const sites = [[-5_000, -7_000], [6_000, -3_000], [-4_000, 8_000], [9_000, 9_000], [-14, 14]];
    const roads = sites.flatMap(([x, z], index) => crossroads(x, z, `-${index}`));
    const signals = findTrafficSignals(roads, 64);
    expect(signals).toHaveLength(sites.length * 4);
    for (const [x, z] of sites) {
      const heads = signals.filter((head) => Math.hypot(head.x - x, head.z - z) < 30);
      expect(heads, `junction at ${x},${z}`).toHaveLength(4);
    }
  });

  it('hands the frame back across a district, finding what the eager search finds', () => {
    const roads: WorldRoad[] = [];
    for (let row = 0; row < 8; row += 1) {
      for (let column = 0; column < 8; column += 1) {
        roads.push(...crossroads(column * 200, row * 200, `-${row}-${column}`));
      }
    }
    const job = findTrafficSignalsJob(roads, 160);
    let yields = 0;
    let step = job.next();
    while (!step.done) {
      yields += 1;
      step = job.next();
    }
    expect(yields).toBeGreaterThan(1);
    expect(step.value.length).toBe(160);
    expect(step.value).toEqual(findTrafficSignals(roads, 160));
  });
});

describe('findRouteSignalStops', () => {
  const eastbound: LocalPoint[] = [{ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }];
  const northbound: LocalPoint[] = [{ x: 0, z: -60 }, { x: 0, z: 0 }, { x: 0, z: 60 }];

  it('finds exactly one stop for a route crossing a signalised junction', () => {
    const signals = findTrafficSignals(crossroads(), 64);
    const stops = findRouteSignalStops(eastbound, signals);

    expect(stops).toHaveLength(1);
    expect(stops[0].signal.group).toBe(0);
    expect(stops[0].traveledMeters).toBeGreaterThan(40);
    expect(stops[0].traveledMeters).toBeLessThan(60);
  });

  it('matches the crossing approach group for a route entering from the side street', () => {
    const signals = findTrafficSignals(crossroads(), 64);
    const stops = findRouteSignalStops(northbound, signals);

    expect(stops).toHaveLength(1);
    expect(stops[0].signal.group).toBe(1);
  });

  it('finds nothing for a route nowhere near any signal', () => {
    const signals = findTrafficSignals(crossroads(), 64);
    const farAway: LocalPoint[] = [{ x: 2000, z: 2000 }, { x: 2100, z: 2000 }];
    expect(findRouteSignalStops(farAway, signals)).toHaveLength(0);
  });

  it('orders stops by distance along the route', () => {
    const signals = findTrafficSignals([...crossroads(0, 0, '-a'), ...crossroads(400, 0, '-b')], 64);
    const longRoute: LocalPoint[] = [{ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 400, z: 0 }, { x: 460, z: 0 }];
    const stops = findRouteSignalStops(longRoute, signals);

    expect(stops.length).toBeGreaterThanOrEqual(2);
    expect(stops[0].traveledMeters).toBeLessThan(stops[stops.length - 1].traveledMeters);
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

  it('glows at night round the lit lens only, and throws its colour onto the road ahead', () => {
    const signals = findTrafficSignals(crossroads(), 64);
    const batch = createTrafficLights(signals);
    const mesh = (name: string) => batch.group.getObjectByName(`world:traffic-lights:${name}`) as THREE.InstancedMesh;
    batch.update(0);
    // By day the glow and the pools are not drawn at all.
    batch.setNight(0);
    for (const name of ['red-glow', 'amber-glow', 'green-glow', 'pools']) expect(mesh(name).visible).toBe(false);
    batch.setNight(1);
    for (const name of ['red-glow', 'amber-glow', 'green-glow', 'pools']) {
      expect(mesh(name).visible).toBe(true);
      expect((mesh(name).material as THREE.ShaderMaterial).blending).toBe(THREE.AdditiveBlending);
    }
    // The first head is green at 0 and the crossing one red: only those lenses glow.
    const lit = (aspect: string, index: number) => mesh(`${aspect}-glow`).geometry.getAttribute('aLit').getX(index);
    expect([lit('red', 0), lit('amber', 0), lit('green', 0)]).toEqual([0, 0, 1]);
    expect([lit('red', 2), lit('amber', 2), lit('green', 2)]).toEqual([1, 0, 0]);
    // The pool carries the colour shown, and changes with it.
    const pool = (index: number) => {
      const colors = mesh('pools').geometry.getAttribute('aPoolColor');
      return [colors.getX(index), colors.getY(index), colors.getZ(index)];
    };
    expect(pool(0)[1]).toBeGreaterThan(pool(0)[0]);
    expect(pool(2)[0]).toBeGreaterThan(pool(2)[1]);
    batch.update(SIGNAL_CYCLE_SECONDS / 2);
    expect(pool(0)[0]).toBeGreaterThan(pool(0)[1]);
    expect([lit('red', 0), lit('green', 0)]).toEqual([1, 0]);
    // On the ground ahead of the head, out along its facing, not at the mast.
    const at = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    mesh('pools').getMatrixAt(0, matrix);
    at.setFromMatrixPosition(matrix);
    const head = signals[0];
    const ahead = (at.x - head.x) * Math.sin(head.yaw) + (at.z - head.z) * Math.cos(head.yaw);
    expect(ahead).toBeGreaterThan(1);
    expect(at.y).toBeLessThan(0.2);
    // And the lit lens itself runs past white at night.
    const lens = mesh('green').material as THREE.MeshBasicMaterial;
    expect(lens.color.r).toBeGreaterThan(1);
    batch.setNight(0);
    expect(lens.color.r).toBe(1);
  });

  it('lights exactly one lens per head and repaints it when the aspect changes', () => {
    const batch = createTrafficLights(findTrafficSignals(crossroads(), 64));
    const lens = (aspect: string) => batch.group.getObjectByName(`world:traffic-lights:${aspect}`) as THREE.InstancedMesh;
    const brightness = (mesh: THREE.InstancedMesh, index: number) => {
      const color = new THREE.Color();
      mesh.getColorAt(index, color);
      return color.r + color.g + color.b;
    };

    batch.update(0);
    const green = lens('green');
    const red = lens('red');
    expect(brightness(green, 0)).toBeGreaterThan(brightness(red, 0));

    // The crossing approach is stopped at the very same instant. findTrafficSignals
    // emits both heads of group 0 before group 1, so index 2 is the crossing street.
    expect(brightness(red, 2)).toBeGreaterThan(brightness(green, 2));

    // Half a cycle later the two have swapped.
    batch.update(SIGNAL_CYCLE_SECONDS / 2);
    expect(brightness(red, 0)).toBeGreaterThan(brightness(green, 0));
    expect(brightness(green, 2)).toBeGreaterThan(brightness(red, 2));
  });

  it('keeps an extinguished signal head dark across aspect updates', () => {
    const batch = createTrafficLights(findTrafficSignals(crossroads(), 64));
    const mesh = (part: string) => batch.group.getObjectByName(`world:traffic-lights:${part}`) as THREE.InstancedMesh;
    batch.setNight(1);
    batch.update(0);
    batch.setLit(0, false);
    for (const aspect of ['red', 'amber', 'green']) {
      expect(mesh(`${aspect}-glow`).geometry.getAttribute('aLit').getX(0)).toBe(0);
    }
    const pool = mesh('pools').geometry.getAttribute('aPoolColor');
    expect([pool.getX(0), pool.getY(0), pool.getZ(0)]).toEqual([0, 0, 0]);
    // Advancing the clock must not re-light the knocked-over head.
    batch.update(SIGNAL_CYCLE_SECONDS / 2);
    for (const aspect of ['red', 'amber', 'green']) {
      expect(mesh(`${aspect}-glow`).geometry.getAttribute('aLit').getX(0)).toBe(0);
    }
    expect([pool.getX(0), pool.getY(0), pool.getZ(0)]).toEqual([0, 0, 0]);
  });

  it('uses muted signal colours, a modest night boost, and visored housings', () => {
    const batch = createTrafficLights(findTrafficSignals(crossroads(), 64));
    const mesh = (part: string) => batch.group.getObjectByName(`world:traffic-lights:${part}`) as THREE.InstancedMesh;
    batch.update(0);
    // Lit green and red stay muted rather than saturated neon primaries.
    const green = new THREE.Color();
    const red = new THREE.Color();
    mesh('green').getColorAt(0, green);
    mesh('red').getColorAt(2, red);
    expect(green.g).toBeLessThan(0.75);
    expect(red.r).toBeLessThan(0.85);
    // Night boost lifts lenses gently without blowing them out.
    batch.setNight(1);
    const lensMaterial = mesh('green').material as THREE.MeshBasicMaterial;
    expect(lensMaterial.color.r).toBeGreaterThan(1);
    expect(lensMaterial.color.r).toBeLessThan(1.8);
    // Visor hoods are merged into the housing geometry (a plain box has 24 vertices).
    expect(mesh('housings').geometry.getAttribute('position').count).toBeGreaterThan(24);
  });
});

describe('zebra crossing traffic lights', () => {
  const twoWayStreetWithPath = (): WorldRoad[] => [
    { id: 'ave', kind: 'primary', width: 10, points: [{ x: -120, z: 0 }, { x: 120, z: 0 }] },
    { id: 'walk', kind: 'footway', width: 2.2, points: [{ x: 0, z: -40 }, { x: 0, z: 40 }] },
  ];

  it('keeps vehicle green/amber and pedestrian green strictly mutually exclusive with all-red clearance', () => {
    const vehicle = signal({ kind: 'crossing', offsetSeconds: 0 });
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

  it('places two vehicle heads, two pedestrian heads, and two stop lines on a two-way primary crossing', () => {
    const roads = twoWayStreetWithPath();
    const result = findCrossingSignals(roads, [], 32, 'right');
    expect(result.vehicleSignals).toHaveLength(2);
    expect(result.pedestrianSignals).toHaveLength(2);
    expect(result.stopLines).toHaveLength(2);
    expect(result.vehicleSignals.every((head) => head.kind === 'crossing')).toBe(true);
    // Both approaches and pedestrian heads share one cycle offset.
    const offset = result.vehicleSignals[0].offsetSeconds;
    expect(result.vehicleSignals[1].offsetSeconds).toBe(offset);
    expect(result.pedestrianSignals[0].offsetSeconds).toBe(offset);
    expect(result.pedestrianSignals[1].offsetSeconds).toBe(offset);
    // Vehicle heads sit upstream on the right-hand kerb facing oncoming traffic.
    const eastbound = result.vehicleSignals.find((head) => head.x < 0)!;
    expect(eastbound.z).toBeGreaterThan(5);
    expect(Math.sin(eastbound.yaw)).toBeCloseTo(-1, 4);
    // Route stop matching finds the crossing head for an eastbound bus.
    const stops = findRouteSignalStops([{ x: -50, z: 0 }, { x: 50, z: 0 }], result.vehicleSignals);
    expect(stops).toHaveLength(1);
    expect(stops[0].signal).toBe(eastbound);
  });

  it('emits one approach per one-way carriageway and pairs divided roads onto one cycle', () => {
    const divided: WorldRoad[] = [
      { id: 'eb', kind: 'primary', width: 9, oneway: 1, points: [{ x: -120, z: 6 }, { x: 120, z: 6 }] },
      { id: 'wb', kind: 'primary', width: 9, oneway: 1, points: [{ x: 120, z: -6 }, { x: -120, z: -6 }] },
      { id: 'walk', kind: 'footway', width: 2.2, points: [{ x: 0, z: -40 }, { x: 0, z: 40 }] },
    ];
    const result = findCrossingSignals(divided, [], 32, 'right');
    expect(result.vehicleSignals).toHaveLength(2);
    expect(result.vehicleSignals[0].offsetSeconds).toBe(result.vehicleSignals[1].offsetSeconds);
  });

  it('skips crossings right next to an already signalised road junction', () => {
    const roads = [
      ...crossroads(0, 0),
      { id: 'walk', kind: 'footway', width: 2, points: [{ x: 15, z: -30 }, { x: 15, z: 30 }] } satisfies WorldRoad,
    ];
    const junction = findTrafficSignals(roads, 64, 'right');
    expect(junction).toHaveLength(4);
    const crossing = findCrossingSignals(roads, junction, 32, 'right');
    expect(crossing.vehicleSignals).toHaveLength(0);
    expect(crossing.pedestrianSignals).toHaveLength(0);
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
