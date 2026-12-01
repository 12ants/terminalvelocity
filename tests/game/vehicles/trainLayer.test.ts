import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { createTrainLayer, type TrainWorld } from '@/game/vehicles/trainLayer';
import { trainSpec } from '@/game/vehicles/trainTimetable';
import { railHeadLift } from '@/world/rails/railGeometry';
import { buildRoadElevationProfiles } from '@/world/roads/roadElevationProfile';
import { railAsRoad } from '@/world/rails/railStyle';
import type { WorldRailway } from '@/world/types';

const rail = (id: string, points: Array<[number, number]>, patch: Partial<WorldRailway> = {}): WorldRailway => ({
  id, kind: 'rail', points: points.map(([x, z]) => ({ x, z })), ...patch,
});

function worldOf(railways: WorldRailway[], profiled = false): TrainWorld {
  const profiles = profiled ? buildRoadElevationProfiles(railways.map(railAsRoad), []) : new Map();
  return { getRailways: () => railways, getRoadElevationProfiles: () => profiles, getTunnelFootprints: () => null };
}

/** A time at which a train on a single run of `kind` has cars near the origin. */
function timeWithCars(layer: ReturnType<typeof createTrainLayer>, world: TrainWorld): number {
  const spec = trainSpec('rail');
  for (let t = 0; t < spec.headway; t += 5) {
    layer.update(t, world, () => 0, { x: 0, z: 0, radius: 600 });
    if (layer.placements().length) return t;
  }
  throw new Error('no train came by in a headway');
}

describe('createTrainLayer', () => {
  it('runs trains on the world\'s built rails, on the ground where a line has no profile', () => {
    const layer = createTrainLayer({ budgetMs: Infinity });
    const world = worldOf([rail('line', [[0, -3000], [0, 3000]])]);
    const t = timeWithCars(layer, world);
    layer.update(t, world, () => 3, { x: 0, z: 0, radius: 600 });
    expect(layer.placements().length).toBeGreaterThan(0);
    for (const car of layer.placements()) expect(car.y).toBeCloseTo(3 + railHeadLift('rail'), 6);
    const rails = layer.group.getObjectByName('trains:rail') as THREE.InstancedMesh;
    expect(rails.count).toBe(layer.placements().length);
    // Everywhere on the run, not only near the point: from far off, none is shown, and the
    // run still has its train.
    layer.update(t, world, () => 3, { x: 50_000, z: 0, radius: 10 });
    expect(layer.placements()).toHaveLength(0);
    expect(rails.count).toBe(0);
    expect(layer.everywhere().length).toBeGreaterThan(0);
    layer.dispose();
  });

  it('stands a train on a rail bridge\'s deck where the line is profiled', () => {
    // A line with a road crossing under it: the profile lifts it there.
    const line = rail('line', [[0, -3000], [0, 3000]], { structure: 'bridge', layer: 1 });
    const world = worldOf([line], true);
    const profile = world.getRoadElevationProfiles().get('line')!;
    expect(profile).toBeDefined();
    const layer = createTrainLayer({ budgetMs: Infinity });
    layer.update(0, world, () => 0, { x: 0, z: 0, radius: 6000 });
    for (const car of layer.placements()) {
      const along = car.z + 3000;
      const deck = profile.samples.reduce((best, sample) => (Math.abs(sample.distanceAlong - along) < Math.abs(best.distanceAlong - along) ? sample : best));
      expect(Math.abs(car.y - (deck.height + railHeadLift('rail')))).toBeLessThan(0.5);
    }
    layer.dispose();
  });

  it('keeps the old runs while new ones are built a slice a frame, then swaps them in', () => {
    // Joining a central build's lines whole was a frame's worth of work on top of a frame.
    const layer = createTrainLayer({ budgetMs: 0 });
    const near = { x: 0, z: 0, radius: 6000 };
    const first = worldOf([rail('line', [[0, -3000], [0, 3000]])]);
    for (let frame = 0; frame < 100 && !layer.runs().length; frame += 1) layer.update(frame, first, () => 0, near);
    const runs = layer.runs();
    expect(runs).toHaveLength(1);
    const many = worldOf(Array.from({ length: 400 }, (_, index) => rail(`line-${index}`, [[index * 20, -500], [index * 20, 500]])));
    let frames = 0;
    while (layer.runs() === runs && frames < 1000) {
      layer.update(100 + frames, many, () => 0, near);
      frames += 1;
    }
    expect(frames).toBeGreaterThan(1);
    expect(layer.runs()).toHaveLength(400);
    layer.dispose();
  });

  it('stops its trains at the stations it is given', () => {
    const layer = createTrainLayer();
    const world = worldOf([rail('line', [[0, -3000], [0, 3000]])]);
    layer.setLabels([{ id: 'station', text: 'Lillängen', category: 'POI', detail: 'railway', point: { x: 30, z: 0 } }]);
    let seen = false;
    for (let t = 0; t < trainSpec('rail').headway * 2 && !seen; t += 2) {
      layer.update(t, world, () => 0, { x: 0, z: 0, radius: 6000 });
      seen = layer.everywhere().some((car) => car.atStop === 'Lillängen');
    }
    expect(seen).toBe(true);
    layer.dispose();
  });

  it('boards a train standing at a station, and keeps it where it was across a rebuild', () => {
    const layer = createTrainLayer();
    const near = { x: 0, z: 0, radius: 6000 };
    const first = worldOf([rail('line', [[0, -3000], [0, 3000]])]);
    layer.setLabels([{ id: 'station', text: 'Lillängen', category: 'POI', detail: 'railway', point: { x: 30, z: 0 } }]);
    let t = 0;
    let standing = null;
    for (; t < trainSpec('rail').headway * 2 && !standing; t += 1) {
      layer.update(t, first, () => 0, near);
      standing = layer.placements().find((car) => car.atStop === 'Lillängen') ?? null;
    }
    expect(standing).not.toBeNull();
    t -= 1;
    const car = layer.boardable(standing!.x + trainSpec('rail').width / 2 + 1, standing!.z);
    expect(car).not.toBeNull();
    layer.ride({ runId: car!.runId, train: car!.train });
    const where = layer.riddenCars().map((ridden) => [ridden.x, ridden.z]);
    expect(where).toHaveLength(trainSpec('rail').cars);
    // The world rebuilt round the rider: a way with a smaller id joins the line.
    const rebuilt = worldOf([rail('line', [[0, -3000], [0, 3000]]), rail('a-north', [[0, 3000], [0, 6000]])]);
    for (let frame = 0; frame < 50; frame += 1) layer.update(t, rebuilt, () => 0, near);
    expect(layer.runs().some((run) => run.pieces.some((piece) => piece.railId === 'a-north'))).toBe(true);
    const after = layer.riddenCars().map((ridden) => [ridden.x, ridden.z]);
    expect(after).toHaveLength(where.length);
    after.forEach(([x, z], index) => {
      expect(x).toBeCloseTo(where[index][0], 3);
      expect(z).toBeCloseTo(where[index][1], 3);
    });
    layer.ride(null);
    expect(layer.riddenCars()).toEqual([]);
    layer.dispose();
  });

  it('carries on with the ridden train into a tunnel, where none is drawn', () => {
    // The timetable whole in the first update: under a budget, a loaded run of the suite left
    // it unfinished and no run to ride.
    const layer = createTrainLayer({ budgetMs: Infinity });
    const world = worldOf([rail('tube', [[0, -3000], [0, 3000]], { kind: 'subway', structure: 'tunnel' })]);
    layer.update(100, world, () => 0, { x: 0, z: 0, radius: 6000 });
    expect(layer.placements()).toEqual([]);
    const run = layer.runs()[0];
    let found = false;
    for (let train = -4; train <= 4 && !found; train += 1) {
      layer.ride({ runId: run.id, train });
      layer.update(100, world, () => 0, { x: 0, z: 0, radius: 6000 });
      found = layer.riddenCars().length > 0;
    }
    expect(found).toBe(true);
    expect(layer.placements()).toEqual([]);
    layer.dispose();
  });

  it('builds its runs again only when the world lays new rails', () => {
    // Each build whole in one update, so a build finished late is not read as one begun again.
    const layer = createTrainLayer({ budgetMs: Infinity });
    const railways = [rail('line', [[0, -3000], [0, 3000]])];
    const world = worldOf(railways);
    layer.update(10, world, () => 0, { x: 0, z: 0, radius: 6000 });
    const runs = layer.runs();
    layer.update(11, world, () => 0, { x: 0, z: 0, radius: 6000 });
    expect(layer.runs()).toBe(runs);
    layer.update(12, worldOf([...railways]), () => 0, { x: 0, z: 0, radius: 6000 });
    expect(layer.runs()).not.toBe(runs);
    layer.dispose();
  });
});
