import { describe, expect, it } from 'vitest';

import { buildTrainRuns, type TrainRun } from '@/game/vehicles/trainNetwork';
import { alightSpot, BOARD_REACH, carryRide, findBoardableCar } from '@/game/vehicles/trainRide';
import { buildTrainTimeline, STATION_DWELL, type TrainTimeline } from '@/game/vehicles/trainSchedule';
import { placeTrainCars, trainLength, trainSpec, type TrainCarPlacement, type TrainTrack } from '@/game/vehicles/trainTimetable';
import type { WorldRailway } from '@/world/types';

const line = (id: string, points: Array<[number, number]>, patch: Partial<WorldRailway> = {}): WorldRailway => ({
  id, kind: 'rail', points: points.map(([x, z]) => ({ x, z })), ...patch,
});
const flatTrack: TrainTrack = { baseAt: () => 0, hidden: () => false };
const car = (patch: Partial<TrainCarPlacement> = {}): TrainCarPlacement => ({
  runId: 'run', kind: 'rail', train: 0, car: 0, x: 0, y: 0.4, z: 0, yaw: 0, pitch: 0, atStop: 'Lillängen', ...patch,
});

describe('findBoardableCar', () => {
  it('boards the nearest car of a train standing at a station, from beside it', () => {
    const half = trainSpec('rail').width / 2;
    const cars = [car({ z: 0 }), car({ car: 1, z: 22 })];
    expect(findBoardableCar(cars, half + BOARD_REACH - 0.1, 20)?.car).toBe(1);
    expect(findBoardableCar(cars, -(half + 1), 2)?.car).toBe(0);
    expect(findBoardableCar(cars, half + BOARD_REACH + 0.5, 0)).toBeNull();
  });

  it('boards no train on the move', () => {
    expect(findBoardableCar([car({ atStop: null })], 2, 0)).toBeNull();
  });
});

describe('alightSpot', () => {
  it('steps off beside the car on the station\'s side, facing away from it', () => {
    const half = trainSpec('rail').width / 2;
    // A car along +z: facing +z, +x is on its left.
    const toEast = alightSpot(car(), { x: 40, z: 0 });
    expect(toEast.x).toBeGreaterThan(half);
    expect(Math.abs(toEast.z)).toBeLessThan(1e-9);
    expect(Math.sin(toEast.heading)).toBeCloseTo(1, 6);
    const toWest = alightSpot(car(), { x: -40, z: 3 });
    expect(toWest.x).toBeLessThan(-half);
    expect(Math.sin(toWest.heading)).toBeCloseTo(-1, 6);
  });
});

describe('carryRide', () => {
  /** The trains on `runs` with stops at z = 0, and the run north of z = -2000. */
  const setup = (rails: WorldRailway[]) => {
    const runs = buildTrainRuns(rails);
    const timelines = new Map<TrainRun, TrainTimeline>();
    for (const run of runs) {
      const north = run.points[run.points.length - 1].z > run.points[0].z;
      const along = north ? -run.points[0].z : run.points[0].z;
      const spec = trainSpec(run.kind);
      timelines.set(run, buildTrainTimeline(run, [{ name: 'Mid', front: along + trainLength(spec) / 2 }], spec));
    }
    return { runs, timelines, shifts: new Map<TrainRun, number>() };
  };

  it('finds the ridden train on the rebuilt runs where it was, and as it was', () => {
    const before = setup([line('near', [[0, -2000], [0, 2000]])]);
    // A rebuild round a player who has ridden north: the line is now cut differently, and
    // a way with a smaller id has joined it, which would re-phase every train on it.
    const after = setup([line('near', [[0, -2000], [0, 2000]]), line('a-north', [[0, 2000], [0, 6000]])]);
    let checked = 0;
    for (let t = 0; t < 2 * trainSpec('rail').headway; t += 13) {
      const ridden = placeTrainCars(before.runs, t, flatTrack, before).filter((placed) => placed.car === 0)[0];
      if (!ridden) continue;
      checked += 1;
      const carried = carryRide({ runId: ridden.runId, train: ridden.train }, before, after, t);
      expect(carried).not.toBeNull();
      const shifts = new Map([[carried!.run, carried!.shift]]);
      const now = placeTrainCars(after.runs, t, flatTrack, { ...after, shifts })
        .find((placed) => placed.runId === carried!.ride.runId && placed.train === carried!.ride.train && placed.car === 0)!;
      expect(now.x).toBeCloseTo(ridden.x, 3);
      expect(now.z).toBeCloseTo(ridden.z, 3);
      expect(now.atStop).toBe(ridden.atStop);
      // And it carries on as it would have: a second on, where the old one would be.
      const next = placeTrainCars(before.runs, t + 1, flatTrack, before).find((placed) => placed.runId === ridden.runId && placed.train === ridden.train && placed.car === 0)!;
      const nextNow = placeTrainCars(after.runs, t + 1, flatTrack, { ...after, shifts })
        .find((placed) => placed.runId === carried!.ride.runId && placed.train === carried!.ride.train && placed.car === 0)!;
      expect(nextNow.z).toBeCloseTo(next.z, 3);
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('keeps a train standing at a station there for the rest of its wait', () => {
    const before = setup([line('near', [[0, -2000], [0, 2000]])]);
    const after = setup([line('near', [[0, -2000], [0, 2000]]), line('a-north', [[0, 2000], [0, 6000]])]);
    let t = 0;
    let ridden: TrainCarPlacement | undefined;
    for (; t < 600 && !ridden; t += 1) ridden = placeTrainCars(before.runs, t, flatTrack, before).find((placed) => placed.car === 0 && placed.atStop === 'Mid');
    expect(ridden).toBeDefined();
    t -= 1;
    const carried = carryRide({ runId: ridden!.runId, train: ridden!.train }, before, after, t)!;
    const shifts = new Map([[carried.run, carried.shift]]);
    const leaves = (state: typeof before, offset: Map<TrainRun, number>, runId: string, train: number) => {
      for (let wait = 0; wait <= STATION_DWELL + 1; wait += 0.5) {
        const placed = placeTrainCars(state.runs, t + wait, flatTrack, { ...state, shifts: offset }).find((one) => one.runId === runId && one.train === train && one.car === 0);
        if (!placed?.atStop) return wait;
      }
      return Infinity;
    };
    expect(leaves(after, shifts, carried.ride.runId, carried.ride.train)).toBe(leaves(before, new Map(), ridden!.runId, ridden!.train));
  });

  it('carries a train just pulled out of a station on, not back into it', () => {
    // Rebuilt, the station projects a little further on than it did: read by where
    // the train is, it was before the stop on the new timeline, braked back into it and
    // waited there again.
    const before = setup([line('near', [[0, -2000], [0, 2000]])]);
    const after = setup([line('near', [[0, -2000], [0, 2000]]), line('a-north', [[0, 2000], [0, 6000]])]);
    const [run] = after.runs;
    const [stop] = after.timelines.get(run)!.stops;
    after.timelines.set(run, buildTrainTimeline(run, [{ ...stop, front: stop.front + 0.3 }], trainSpec('rail')));
    let t = 0;
    let standing: TrainCarPlacement | undefined;
    for (; t < 600 && !standing; t += 0.5) standing = placeTrainCars(before.runs, t, flatTrack, before).find((placed) => placed.car === 0 && placed.atStop === 'Mid');
    // Ride it out of the station, and a second past its wait.
    const leaving = t + STATION_DWELL + 1;
    const ridden = placeTrainCars(before.runs, leaving, flatTrack, before).find((placed) => placed.runId === standing!.runId && placed.train === standing!.train && placed.car === 0)!;
    expect(ridden.atStop).toBeNull();
    const carried = carryRide({ runId: ridden.runId, train: ridden.train }, before, after, leaving)!;
    const shifts = new Map([[carried.run, carried.shift]]);
    let previous = -Infinity;
    for (const later of [0, 1, 3]) {
      const now = placeTrainCars(after.runs, leaving + later, flatTrack, { ...after, shifts })
        .find((placed) => placed.runId === carried.ride.runId && placed.train === carried.ride.train && placed.car === 0)!;
      const then = placeTrainCars(before.runs, leaving + later, flatTrack, before)
        .find((placed) => placed.runId === ridden.runId && placed.train === ridden.train && placed.car === 0)!;
      expect(now.atStop).toBeNull();
      // As far on from the station as it was: the station's own 0.3 m shift, and no more.
      expect(Math.abs(now.z - then.z)).toBeLessThan(0.3 + 1e-3);
      // And on its way, not braking back.
      const travelled = Math.abs(now.z - standing!.z);
      expect(travelled).toBeGreaterThan(previous);
      previous = travelled;
    }
  });

  it('lets the ride go when the line it was on is gone', () => {
    const before = setup([line('near', [[0, -2000], [0, 2000]])]);
    const after = setup([line('elsewhere', [[900, -2000], [900, 2000]])]);
    expect(carryRide({ runId: before.runs[0].id, train: 0 }, before, after, 30)).toBeNull();
  });
});
