import { describe, expect, it } from 'vitest';

import { buildTrainRuns, type TrainRun } from '@/game/vehicles/trainNetwork';
import {
  buildTrainTimeline,
  railwayStations,
  STATION_DWELL,
  stopsOnRun,
  TRAIN_ACCELERATION,
} from '@/game/vehicles/trainSchedule';
import { placeTrainCars, trainLength, trainSpec, type TrainTrack } from '@/game/vehicles/trainTimetable';
import type { WorldLabel, WorldRailway } from '@/world/types';

const line = (id: string, points: Array<[number, number]>, patch: Partial<WorldRailway> = {}): WorldRailway => ({
  id, kind: 'rail', points: points.map(([x, z]) => ({ x, z })), ...patch,
});
const flatTrack: TrainTrack = { baseAt: () => 0, hidden: () => false };

/** A straight run along +z from z = -3000 to 3000, whichever way buildTrainRuns turned it,
 * as distance along it from its own start. */
function northRun(): { run: TrainRun; alongOf: (z: number) => number } {
  const run = buildTrainRuns([line('long', [[0, -3000], [0, 3000]])])[0];
  const north = run.points[run.points.length - 1].z > run.points[0].z;
  return { run, alongOf: (z) => (north ? z + 3000 : 3000 - z) };
}

describe('railwayStations', () => {
  it('takes the railway stations from the map\'s points of interest', () => {
    const labels: WorldLabel[] = [
      { id: 'a', text: 'Lillängen', category: 'POI', detail: 'railway', point: { x: 1, z: 2 } },
      { id: 'b', text: 'Nacka Forum', category: 'POI', detail: 'shop', point: { x: 3, z: 4 } },
      { id: 'c', text: 'Värmdövägen', category: 'Road', detail: 'primary', point: { x: 5, z: 6 } },
    ];
    expect(railwayStations(labels)).toEqual([{ name: 'Lillängen', point: { x: 1, z: 2 } }]);
  });
});

describe('stopsOnRun', () => {
  it('stops a train with its middle at each station by the line, and nowhere else', () => {
    const { run, alongOf } = northRun();
    const length = trainLength(trainSpec('rail'));
    const stops = stopsOnRun(run, [
      { name: 'By the line', point: { x: 30, z: 500 } },
      { name: 'Far off', point: { x: 400, z: 0 } },
    ], length);
    expect(stops).toHaveLength(1);
    expect(stops[0].name).toBe('By the line');
    expect(stops[0].front - length / 2).toBeCloseTo(alongOf(500), 3);
  });

  it('makes one stop of a station mapped twice', () => {
    const { run } = northRun();
    const stops = stopsOnRun(run, [
      { name: 'Station', point: { x: 20, z: 500 } },
      { name: 'Station entrance', point: { x: -25, z: 540 } },
    ], 100);
    expect(stops).toHaveLength(1);
  });
});

describe('buildTrainTimeline', () => {
  const spec = trainSpec('rail');

  it('runs at its speed past the anchor where the run has no stop', () => {
    const { run } = northRun();
    const timeline = buildTrainTimeline(run, [], spec);
    expect(timeline.frontAt(0)).toBeCloseTo(run.anchor.along, 6);
    expect(timeline.frontAt(10) - timeline.frontAt(0)).toBeCloseTo(spec.speed * 10, 6);
    expect(timeline.timeAt(run.anchor.along + 220)).toBeCloseTo(10, 6);
  });

  it('brakes to a stop at a station, waits there, and pulls away, never faster than its speed', () => {
    const { run, alongOf } = northRun();
    const stop = { name: 'Station', front: alongOf(1000) };
    const timeline = buildTrainTimeline(run, [stop], spec);
    const arrive = timeline.timeAt(stop.front);
    expect(timeline.frontAt(arrive)).toBeCloseTo(stop.front, 6);
    expect(timeline.frontAt(arrive + STATION_DWELL / 2)).toBeCloseTo(stop.front, 6);
    expect(timeline.frontAt(arrive + STATION_DWELL)).toBeCloseTo(stop.front, 6);
    expect(timeline.frontAt(arrive + STATION_DWELL + 5)).toBeGreaterThan(stop.front);
    expect(timeline.atStop(arrive + 1)?.name).toBe('Station');
    expect(timeline.atStop(arrive + STATION_DWELL + 5)).toBeNull();
    // Smooth: no faster than its speed, no harder than its acceleration, never backwards.
    const step = 0.25;
    let previousSpeed = (timeline.frontAt(arrive - 200 + step) - timeline.frontAt(arrive - 200)) / step;
    for (let u = arrive - 200 + step; u < arrive + 200; u += step) {
      const speed = (timeline.frontAt(u + step) - timeline.frontAt(u)) / step;
      expect(speed).toBeGreaterThanOrEqual(-1e-6);
      expect(speed).toBeLessThanOrEqual(spec.speed + 1e-6);
      expect(Math.abs(speed - previousSpeed) / step).toBeLessThanOrEqual(TRAIN_ACCELERATION * 1.05 + 1e-6);
      previousSpeed = speed;
    }
  });

  it('never reaches full speed between two stops close together', () => {
    const { run, alongOf } = northRun();
    const timeline = buildTrainTimeline(run, [{ name: 'A', front: alongOf(0) }, { name: 'B', front: alongOf(200) }], spec);
    const leave = timeline.timeAt(alongOf(0)) + STATION_DWELL;
    const arrive = timeline.timeAt(alongOf(200));
    let fastest = 0;
    for (let u = leave; u < arrive; u += 0.25) fastest = Math.max(fastest, (timeline.frontAt(u + 0.25) - timeline.frontAt(u)) / 0.25);
    expect(fastest).toBeLessThan(Math.sqrt(TRAIN_ACCELERATION * 200) + 0.2);
    expect(timeline.frontAt(arrive)).toBeCloseTo(alongOf(200), 6);
  });

  it('keeps the timeline at the anchor when the run grows past a far stop', () => {
    const short = buildTrainRuns([line('near', [[0, -2000], [0, 2000]])])[0];
    const grown = buildTrainRuns([line('near', [[0, -2000], [0, 2000]]), line('far', [[0, 2000], [0, 5000]])])[0];
    const north = (run: TrainRun) => run.points[run.points.length - 1].z > run.points[0].z;
    expect(north(grown)).toBe(north(short));
    const alongIn = (run: TrainRun, z: number) => (north(run) ? z - run.points[0].z : run.points[0].z - z);
    const stopsFor = (run: TrainRun) => [{ name: 'A', front: alongIn(run, 500) }, { name: 'B', front: alongIn(run, -700) }]
      .sort((a, b) => a.front - b.front);
    const shortLine = buildTrainTimeline(short, stopsFor(short), spec);
    const grownLine = buildTrainTimeline(grown, [...stopsFor(grown), { name: 'C', front: alongIn(grown, 4000) }].sort((a, b) => a.front - b.front), spec);
    for (const u of [-60, -10, 0, 15, 40, 90]) {
      const zShort = short.points[0].z + (north(short) ? 1 : -1) * shortLine.frontAt(u);
      const zGrown = grown.points[0].z + (north(grown) ? 1 : -1) * grownLine.frontAt(u);
      expect(zGrown).toBeCloseTo(zShort, 6);
    }
  });
});

describe('placeTrainCars with stops', () => {
  it('holds a train still at a station, and says so', () => {
    const { run, alongOf } = northRun();
    const spec = trainSpec('rail');
    const stop = { name: 'Station', front: alongOf(0) + trainLength(spec) / 2 };
    const timelines = new Map([[run, buildTrainTimeline(run, [stop], spec)]]);
    // Find a moment a train stands at the station.
    let found: number | null = null;
    for (let t = 0; t < spec.headway && found === null; t += 1) {
      const atStation = placeTrainCars([run], t, flatTrack, { timelines }).filter((car) => car.atStop === 'Station');
      if (atStation.length === spec.cars) found = t;
    }
    expect(found).not.toBeNull();
    const before = placeTrainCars([run], found!, flatTrack, { timelines }).filter((car) => car.atStop === 'Station');
    const after = placeTrainCars([run], found! + 2, flatTrack, { timelines }).filter((car) => car.atStop === 'Station');
    expect(after.map((car) => car.z)).toEqual(before.map((car) => car.z));
    // Its middle at the station.
    const middle = before.reduce((sum, car) => sum + car.z, 0) / before.length;
    expect(Math.abs(middle)).toBeLessThan(1);
  });
});
