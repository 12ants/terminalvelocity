import { describe, expect, it } from 'vitest';
import {
  CROSSING_ALL_RED_BEFORE_WALK,
  CROSSING_VEHICLE_AMBER_SECONDS,
  CROSSING_VEHICLE_GREEN_SECONDS,
  CROSSING_WALK_SECONDS,
  findRouteSignalStops,
  JUNCTION_WALK_SECONDS,
  nextBlockingSignalStop,
  resolveWalkAspect,
  resolveSignalAspect,
  SIGNAL_AMBER_SECONDS,
  SIGNAL_CYCLE_SECONDS,
  SIGNAL_GREEN_SECONDS,
  SIGNAL_SPILL_RADIUS,
  trafficSignalSpill,
  trafficSignalSpillSources,
  walkSpillId,
  type TrafficSignal,
} from '@/world/roads/trafficLights';
import type { LocalPoint } from '@/world/types';

const signal = (overrides: Partial<TrafficSignal> = {}): TrafficSignal => ({
  x: 0, z: 0, yaw: 0, group: 0, offsetSeconds: 0, stops: [], ...overrides,
});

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

  it('waits for one light where a slanting street\'s line lies on its own', () => {
    const slant = { x: -2, z: 0.3, dirX: Math.cos(0.35), dirZ: Math.sin(0.35), acrossStart: 0.5, acrossEnd: 4 };
    const crossing = signal({ group: 1, stops: [slant] });
    for (const signals of [[near, crossing], [crossing, near]]) {
      expect(findRouteSignalStops(eastbound, signals).map((stop) => stop.signal)).toEqual([near]);
    }
    // Another junction's a few metres on is a light of its own.
    const other = signal({ group: 1, offsetSeconds: 7, stops: [slant] });
    expect(findRouteSignalStops(eastbound, [near, other])).toHaveLength(2);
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

describe('trafficSignalSpillSources', () => {
  const mast = signal({ id: 'mast', x: 10, z: 20, y: 0.1, yaw: Math.PI / 2 });

  it('throws the heads colour along the street and the walk signals across it', () => {
    const sources = trafficSignalSpillSources([mast], 0);
    const heads = sources.filter((source) => source.id === 'mast');
    const walk = sources.filter((source) => source.id === walkSpillId('mast'));
    // One in front of each face, none round the mast itself.
    expect(heads.map(({ x, z }) => [Math.sign(Math.round(x - 10)), Math.round(z - 20)])).toEqual([[1, 0], [-1, 0]]);
    expect(walk.map(({ x, z }) => [Math.round(x - 10), Math.sign(Math.round(z - 20))])).toEqual([[0, -1], [0, 1]]);
    for (const source of heads) {
      expect(Math.abs(source.x - 10) + source.radius).toBeCloseTo(SIGNAL_SPILL_RADIUS, 5);
      expect(source.y).toBe(0.1);
      // Its long way is along the street.
      expect(Math.abs(source.oval!.x)).toBeCloseTo(1, 5);
      expect(source.oval!.across).toBeLessThan(source.radius);
      // Group 0 has green at 0, and the walkers across it red.
      expect(source.g).toBeGreaterThan(source.r);
    }
    for (const source of walk) expect(source.r).toBeGreaterThan(source.g);
  });

  it('changes both with the clock', () => {
    const { heads, walk } = trafficSignalSpill(mast, SIGNAL_CYCLE_SECONDS / 2 + 1);
    expect(heads.r).toBeGreaterThan(heads.g);
    expect(walk.g).toBeGreaterThan(walk.r);
  });
});

describe('junction walk signals', () => {
  it('never shows walk while the traffic being crossed has anything but red', () => {
    for (const walksWith of [0, 1] as const) {
      const crossed = signal({ group: (1 - walksWith) as 0 | 1, offsetSeconds: 7 });
      const alongside = signal({ group: walksWith, offsetSeconds: 7 });
      let greenSeconds = 0;
      for (let t = 0; t < SIGNAL_CYCLE_SECONDS * 2; t += 0.25) {
        if (resolveWalkAspect(crossed, t) !== 'green') continue;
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
    const walkStart = CROSSING_VEHICLE_GREEN_SECONDS + CROSSING_VEHICLE_AMBER_SECONDS + CROSSING_ALL_RED_BEFORE_WALK;
    for (let t = 0; t < SIGNAL_CYCLE_SECONDS * 2; t += 0.5) {
      const v = resolveSignalAspect(vehicle, t);
      const p = resolveWalkAspect(vehicle, t);
      if (p === 'green') expect(v).toBe('red');
      if (v !== 'red') expect(p).toBe('red');
    }
    expect(resolveSignalAspect(vehicle, 1)).toBe('green');
    expect(resolveSignalAspect(vehicle, CROSSING_VEHICLE_GREEN_SECONDS + 1)).toBe('amber');
    expect(resolveWalkAspect(vehicle, walkStart + 1)).toBe('green');
    expect(resolveWalkAspect(vehicle, walkStart + CROSSING_WALK_SECONDS + 0.5)).toBe('red');
    expect(resolveSignalAspect(vehicle, walkStart + CROSSING_WALK_SECONDS + 0.5)).toBe('red');
  });
});
