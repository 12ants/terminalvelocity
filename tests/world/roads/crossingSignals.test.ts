import { describe, expect, it } from 'vitest';

import { crossingIslandFor, ISLAND_GAP, ISLAND_LENGTH, islandLamp, refugesOf, type CrossingPlace } from '@/world/roads/crossingIslands';
import { planCrossingSignalsJob, trafficSignalsOn } from '@/world/roads/crossingSignals';
import { findRouteSignalStops } from '@/world/roads/trafficLights';
import type { WorldRoad } from '@/world/types';

function street(id: string, kind: string, width: number, alongX: boolean, overrides: Partial<WorldRoad> = {}): WorldRoad {
  const at = (along: number) => (alongX ? { x: along, z: 0 } : { x: 0, z: along });
  return { id, kind, width, points: [at(-120), at(120)], ...overrides };
}
const walk = (id: string, from: [number, number], to: [number, number]): WorldRoad => ({
  id, kind: 'footway', width: 2.2, points: [{ x: from[0], z: from[1] }, { x: to[0], z: to[1] }],
});
const place = (road: WorldRoad, x: number, z: number, dirX: number, dirZ: number): CrossingPlace => ({ road, x, z, dirX, dirZ });
const plan = (places: readonly CrossingPlace[], side: 'left' | 'right' = 'right') => {
  const refuges = refugesOf(places.map((at, index) => ({
    id: `${index}`, place: at, island: crossingIslandFor(`${index}`, at.road, at.x, at.z, at.dirX, at.dirZ),
  })));
  const job = planCrossingSignalsJob(refuges, side);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
};

const main = street('main', 'primary', 12, true);
const side = street('side', 'secondary', 9, false);

describe('planCrossingSignalsJob', () => {
  it('stands one mast on the raised half of the island its lamp does not take, and nothing at the kerbs', () => {
    const { vehicle, walk: walkers } = plan([place(main, 0, 0, 1, 0)]);
    expect(vehicle).toHaveLength(1);
    const lamp = islandLamp(crossingIslandFor('0', main, 0, 0, 1, 0)!, 0);
    expect(vehicle[0].x).toBeCloseTo(-lamp.x, 5);
    for (const post of [...vehicle, ...walkers]) {
      expect(Math.abs(post.z)).toBeLessThan(1e-9);
      expect(Math.abs(post.x)).toBeGreaterThan(ISLAND_GAP / 2);
      expect(Math.abs(post.x)).toBeLessThan(ISLAND_LENGTH / 2);
    }
    // One walk signal for the walkers at each kerb, on either side of where they walk.
    expect(walkers).toHaveLength(2);
    expect(Math.cos(walkers[0].yaw)).toBeCloseTo(-Math.cos(walkers[1].yaw), 5);
    expect(Math.abs(Math.cos(walkers[0].yaw))).toBeCloseTo(1, 5);
  });

  it('puts none in a street too narrow for an island', () => {
    expect(plan([place(street('lane', 'tertiary', 6, true), 0, 0, 1, 0)]).vehicle).toHaveLength(0);
  });

  it('stops each direction before the crossing, on its own half of the street', () => {
    for (const drives of ['right', 'left'] as const) {
      const { stops } = plan([place(main, 0, 0, 1, 0)], drives).vehicle[0];
      expect(stops).toHaveLength(2);
      for (const line of stops) {
        expect(line.x * line.dirX).toBeCloseTo(-2.6, 5);
        const middle = (line.acrossStart + line.acrossEnd) / 2;
        expect(Math.sign(middle)).toBe(drives === 'right' ? 1 : -1);
        expect(Math.min(Math.abs(line.acrossStart), Math.abs(line.acrossEnd))).toBeCloseTo(0.5, 5);
      }
    }
  });

  it('stops both carriageways of a divided road at the one mast in its median', () => {
    const east = street('east', 'primary', 9, true, { oneway: 1 });
    const west = street('west', 'primary', 9, true, { oneway: 1 });
    const { vehicle } = plan([place(east, 0, 6, 1, 0), place(west, 0, -6, -1, 0)]);
    expect(vehicle).toHaveLength(1);
    expect(vehicle[0].z).toBeCloseTo(0, 5);
    expect(vehicle[0].stops.map((line) => [line.dirX, line.z])).toEqual([[1, 6], [-1, -6]]);
  });

  it('runs the arms of a junction in two phases, stopping traffic only on its way in', () => {
    const arms = [place(main, -12, 0, 1, 0), place(main, 12, 0, 1, 0), place(side, 0, -14, 0, 1), place(side, 0, 14, 0, 1)];
    const { vehicle, walk: walkers } = plan(arms);
    expect(vehicle.map((mast) => mast.group).sort()).toEqual([0, 0, 1, 1]);
    expect(new Set(vehicle.map((mast) => mast.offsetSeconds)).size).toBe(1);
    for (const mast of vehicle) {
      expect(mast.group).toBe(Math.abs(mast.x) > 1 ? 0 : 1);
      expect(mast.stops).toHaveLength(1);
      const [line] = mast.stops;
      // Toward the junction's middle.
      expect(line.x * line.dirX + line.z * line.dirZ).toBeLessThan(0);
    }
    // Walkers over a street go with the traffic of the other.
    for (const walker of walkers) expect(walker.junctionGroup).toBe(Math.abs(walker.x) > 1 ? 1 : 0);
    // The same whatever order the map gave them in, which changes from build to build.
    const again = plan(arms.slice().reverse());
    const key = (masts: typeof vehicle) => masts.map((mast) => [mast.x, mast.z, mast.group, mast.offsetSeconds].join()).sort();
    expect(key(again.vehicle)).toEqual(key(vehicle));
  });

  it('leaves crossings further along one street on their own cycles', () => {
    const { vehicle } = plan([place(main, -60, 0, 1, 0), place(main, 60, 0, 1, 0)]);
    expect(vehicle.map((mast) => mast.group)).toEqual([undefined, undefined]);
    expect(vehicle[0].offsetSeconds).not.toBe(vehicle[1].offsetSeconds);
  });
});

describe('trafficSignalsOn', () => {
  const roads = [main, side, walk('over-main', [-12, -20], [-12, 20]), walk('over-side', [-20, 14], [20, 14])];

  it('finds the masts of a road network, for a route to stop at', () => {
    const signals = trafficSignalsOn(roads);
    expect(signals).toHaveLength(2);
    const stops = findRouteSignalStops([{ x: -100, z: 0 }, { x: 100, z: 0 }], signals);
    expect(stops).toHaveLength(1);
    expect(stops[0].traveledMeters).toBeCloseTo(100 - 12 - 2.6, 5);
    // Out of the junction over the same crossing, it has nothing to wait for.
    expect(findRouteSignalStops([{ x: 0, z: 0 }, { x: -100, z: 0 }], signals)).toHaveLength(0);
  });

  it('signals nothing where a bridge or a tunnel passes, or no footway crosses', () => {
    expect(trafficSignalsOn([main, side])).toHaveLength(0);
    expect(trafficSignalsOn([{ ...main, structure: 'bridge' }, roads[2]])).toHaveLength(0);
    expect(trafficSignalsOn([main, { ...roads[2], structure: 'tunnel' }])).toHaveLength(0);
  });
});
