import { describe, expect, it } from 'vitest';

import { buildTrainRuns, type TrainRun } from '@/game/vehicles/trainNetwork';
import { placeTrainCars, trainSpec, type TrainCarPlacement, type TrainTrack } from '@/game/vehicles/trainTimetable';
import { railHeadLift } from '@/world/rails/railGeometry';
import type { WorldRailway } from '@/world/types';

const line = (id: string, points: Array<[number, number]>, patch: Partial<WorldRailway> = {}): WorldRailway => ({
  id, kind: 'rail', points: points.map(([x, z]) => ({ x, z })), ...patch,
});

const flatTrack: TrainTrack = { baseAt: () => 0, hidden: () => false };

/** One long single track north from the origin's latitude, its run as built. */
const longRun = (patch: Partial<WorldRailway> = {}): TrainRun => buildTrainRuns([line('long', [[0, -6000], [0, 6000]], patch)])[0];

/** The cars of the train whose first car is nearest `z`, front first. */
function trainNear(cars: TrainCarPlacement[], z: number): TrainCarPlacement[] {
  const leaders = cars.filter((car) => car.car === 0);
  const leader = leaders.reduce((best, car) => (Math.abs(car.z - z) < Math.abs(best.z - z) ? car : best));
  return cars.filter((car) => car.train === leader.train && car.runId === leader.runId).sort((a, b) => a.car - b.car);
}

describe('placeTrainCars', () => {
  it('moves a train along its run at its kind\'s speed, from the clock alone', () => {
    const run = longRun();
    const spec = trainSpec('rail');
    const at = (t: number) => trainNear(placeTrainCars([run], t, flatTrack), 0)[0];
    const first = at(100);
    const later = placeTrainCars([run], 101, flatTrack).find((car) => car.train === first.train && car.car === 0)!;
    const travelled = Math.hypot(later.x - first.x, later.z - first.z);
    expect(travelled).toBeCloseTo(spec.speed, 3);
    // Moving the way the run runs.
    const direction = run.points[run.points.length - 1].z - run.points[0].z;
    expect(Math.sign(later.z - first.z)).toBe(Math.sign(direction));
    // Asked again, or after asking about other times, the same answer.
    placeTrainCars([run], 5_000, flatTrack);
    expect(at(100)).toEqual(first);
  });

  it('leaves out only the cars that are out of reach', () => {
    const run = longRun();
    const reach = 400;
    const { carLength } = trainSpec('rail');
    for (const t of [0, 77, 150, 1234]) {
      for (const [x, z] of [[0, 0], [300, 2_000], [0, 6_200], [900, 0]]) {
        const all = placeTrainCars([run], t, flatTrack);
        expect(placeTrainCars([run], t, flatTrack, { near: { x, z, radius: reach } }))
          .toEqual(all.filter((car) => Math.hypot(car.x - x, car.z - z) <= reach + carLength));
      }
    }
  });

  it('runs trains a headway apart', () => {
    const run = longRun();
    const spec = trainSpec('rail');
    const leaders = placeTrainCars([run], 1234, flatTrack).filter((car) => car.car === 0).sort((a, b) => a.z - b.z);
    expect(leaders.length).toBeGreaterThan(1);
    for (let index = 1; index < leaders.length; index += 1) {
      expect(leaders[index].z - leaders[index - 1].z).toBeCloseTo(spec.speed * spec.headway, 1);
    }
  });

  it('couples its cars a car length and a gap apart, along the run', () => {
    const run = longRun();
    const spec = trainSpec('rail');
    const cars = trainNear(placeTrainCars([run], 77, flatTrack), 0);
    expect(cars).toHaveLength(spec.cars);
    for (let index = 1; index < cars.length; index += 1) {
      expect(Math.hypot(cars[index].x - cars[index - 1].x, cars[index].z - cars[index - 1].z)).toBeCloseTo(spec.carLength + spec.gap, 3);
    }
  });

  it('keeps the trains near the world origin where they were when the run grows at its far end', () => {
    // A rebuild round a player who has moved on loads more of the line: the trains already
    // in sight must not jump.
    const short = buildTrainRuns([line('near', [[0, -2000], [0, 2000]])]);
    const grown = buildTrainRuns([line('near', [[0, -2000], [0, 2000]]), line('far', [[0, 2000], [0, 6000]])]);
    const leadersIn = (runs: TrainRun[], t: number) => placeTrainCars(runs, t, flatTrack)
      .filter((car) => car.car === 0 && Math.abs(car.z) < 1500)
      .map((car) => Math.round(car.z * 1000) / 1000)
      .sort((a, b) => a - b);
    // Its direction too: both are keyed to the way nearest the origin, which is the same.
    expect(Math.sign(grown[0].points[1].z - grown[0].points[0].z)).toBe(Math.sign(short[0].points[1].z - short[0].points[0].z));
    let seen = 0;
    // Main-line trains are 5 km apart: over a headway, one passes the origin.
    for (let t = 0; t < trainSpec('rail').headway; t += 20) {
      expect(leadersIn(grown, t)).toEqual(leadersIn(short, t));
      seen += leadersIn(short, t).length;
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('shows no car past either end of its run', () => {
    const run = buildTrainRuns([line('short', [[0, 0], [0, 300]])])[0];
    for (let t = 0; t < 600; t += 7) {
      for (const car of placeTrainCars([run], t, flatTrack)) {
        expect(car.z).toBeGreaterThanOrEqual(-1e-6);
        expect(car.z).toBeLessThanOrEqual(300 + 1e-6);
      }
    }
  });

  it('stands each car on the rail heads under its bogies, pitched between them', () => {
    const run = longRun();
    // A line climbing 1 m in 50 m, as up a rail bridge's ramp.
    const ramp: TrainTrack = { baseAt: (_rail, _along, _x, z) => z / 50, hidden: () => false };
    const [car] = trainNear(placeTrainCars([run], 300, ramp), 0);
    expect(car.y).toBeCloseTo(car.z / 50 + railHeadLift('rail'), 3);
    const climbing = Math.sign(run.points[run.points.length - 1].z - run.points[0].z);
    expect(car.pitch * climbing).toBeCloseTo(Math.atan(1 / 50), 3);
    expect(Math.abs(Math.sin(car.yaw))).toBeLessThan(1e-6);
  });

  it('hides a car inside a tunnel past its mouth', () => {
    const run = longRun({ structure: 'tunnel' });
    const underHill: TrainTrack = { baseAt: () => -6, hidden: (_rail, structure, _x, z) => structure === 'tunnel' && z > 0 };
    const cars = placeTrainCars([run], 900, underHill);
    expect(cars.length).toBeGreaterThan(0);
    for (const car of cars) expect(car.z).toBeLessThan(trainSpec('rail').carLength);
  });

  it('runs a tram slower, shorter and in the street', () => {
    const tram = trainSpec('tram');
    const main = trainSpec('rail');
    expect(tram.speed).toBeLessThan(main.speed);
    expect(tram.cars * tram.carLength).toBeLessThan(main.cars * main.carLength);
    const run = longRun({ kind: 'tram' });
    const [car] = trainNear(placeTrainCars([run], 50, flatTrack), 0);
    expect(car.y).toBeCloseTo(railHeadLift('tram'), 6);
  });

  it('places only the cars near a point when asked', () => {
    const run = longRun();
    const near = placeTrainCars([run], 2000, flatTrack, { near: { x: 0, z: 0, radius: 800 } });
    for (const car of near) expect(Math.hypot(car.x, car.z)).toBeLessThanOrEqual(800 + trainSpec('rail').carLength);
    expect(near.length).toBeLessThan(placeTrainCars([run], 2000, flatTrack).length);
  });
});
