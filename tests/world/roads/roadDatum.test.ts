import { describe, expect, it } from 'vitest';
import { ElevationSampler, type WorldElevation } from '@/world/terrain/elevation';
import { buildTerrainIndex } from '@/world/terrain/terrain';
import { structureDatumsJob } from '@/world/roads/roadDatum';
import {
  buildRoadElevationProfiles,
  drapeRoadPolyline,
  roadGradeAtXZ,
  sampleRoadElevation,
  CROSSING_VERTICAL_CLEARANCE,
} from '@/world/roads/roadElevationProfile';
import type { WorldRoad } from '@/world/types';

/** A ground at `at(x, z)` metres, sampled on an 8m grid over ±240m. */
function samplerOf(at: (x: number, z: number) => number): ElevationSampler {
  const cellSize = 8;
  const columns = 61;
  const rows = 61;
  const heights = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) heights[row * columns + column] = at(-240 + column * cellSize, -240 + row * cellSize);
  }
  const elevation: WorldElevation = { minX: -240, minZ: -240, cellSize, columns, rows, heights };
  return new ElevationSampler(elevation, 1);
}

/** Two 20m banks either side of a valley at the water line, 80m wide. */
const valley = samplerOf((x) => {
  const distance = Math.abs(x);
  return distance >= 70 ? 20 : distance <= 40 ? 0 : ((distance - 40) / 30) * 20;
});

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const west: WorldRoad = { id: 'west', kind: 'primary', width: 10, points: [{ x: -200, z: 0 }, { x: -70, z: 0 }] };
const bridge: WorldRoad = {
  id: 'bridge', kind: 'primary', width: 10, structure: 'bridge', layer: 1,
  points: [{ x: -70, z: 0 }, { x: -20, z: 0 }, { x: 20, z: 0 }, { x: 70, z: 0 }],
};
const east: WorldRoad = { id: 'east', kind: 'primary', width: 10, points: [{ x: 70, z: 0 }, { x: 200, z: 0 }] };

describe('structureDatumsJob', () => {
  it('spans a bridge from the street at one end to the street at the other', () => {
    const datums = run(structureDatumsJob([west, bridge, east].map((road) => ({ points: road.points, structure: road.structure ?? 'ground' })), valley));
    const datum = datums.get(1)!;
    // Pinned where the streets meet it, and straight across the valley between.
    const end = valley.heightAt(-70, 0);
    expect(end).toBeGreaterThan(15);
    expect(Array.from(datum)).toEqual([end, end, end, end].map((value) => expect.closeTo(value, 4)));
    expect(datums.has(0)).toBe(false);
  });

  it('pins a loose end to the ground under it', () => {
    const lone: WorldRoad = { ...bridge, points: [{ x: -60, z: 0 }, { x: 0, z: 0 }] };
    const datum = run(structureDatumsJob([{ points: lone.points, structure: 'bridge' }], valley)).get(0)!;
    expect(datum[0]).toBeCloseTo(valley.heightAt(-60, 0), 4);
    expect(datum[1]).toBeGreaterThanOrEqual(valley.heightAt(0, 0));
  });

  it('runs a bridge carried on by a second bridge way along both, pinned at the far streets', () => {
    const first: WorldRoad = { ...bridge, id: 'first', points: [{ x: -70, z: 0 }, { x: 0, z: 0 }] };
    const second: WorldRoad = { ...bridge, id: 'second', points: [{ x: 0, z: 0 }, { x: 70, z: 0 }] };
    const lowWest: WorldRoad = { ...west, points: [{ x: -200, z: 0 }, { x: -70, z: 0 }] };
    const sloped = samplerOf((x) => (x < -60 ? 10 : x > 60 ? 30 : 0));
    const datums = run(structureDatumsJob(
      [lowWest, first, second, east].map((road) => ({ points: road.points, structure: road.structure ?? 'ground' })),
      sloped,
    ));
    // Half way across the pair, half way between the two streets' heights.
    expect(datums.get(1)![1]).toBeCloseTo(20, 1);
    expect(datums.get(2)![0]).toBeCloseTo(20, 1);
  });

  it('puts the node where a bridge runs straight into a tunnel at the ground, for both', () => {
    // A hill from x = -20 to 120; the deck comes in over the low ground and the tube runs
    // on through the hill. Left to the relaxation the node sat between the two far ends,
    // and the deck's datum was clamped up to the ground there and the tube's was not.
    const hill = samplerOf((x) => (Math.abs(x - 50) <= 70 ? 20 : 0));
    const lowWest: WorldRoad = { ...west, points: [{ x: -200, z: 0 }, { x: -100, z: 0 }] };
    const deck: WorldRoad = { ...bridge, id: 'deck', points: [{ x: -100, z: 0 }, { x: -50, z: 0 }, { x: 0, z: 0 }] };
    const tube: WorldRoad = { id: 'tube', kind: 'primary', width: 10, structure: 'tunnel', layer: -1, points: [{ x: 0, z: 0 }, { x: 80, z: 0 }, { x: 160, z: 0 }] };
    const farEast: WorldRoad = { ...east, points: [{ x: 160, z: 0 }, { x: 220, z: 0 }] };
    const datums = run(structureDatumsJob(
      [lowWest, deck, tube, farEast].map((road) => ({ points: road.points, structure: road.structure ?? 'ground' })),
      hill,
    ));
    const ground = hill.heightAt(0, 0);
    expect(datums.get(1)![2]).toBeCloseTo(ground, 4);
    expect(datums.get(2)![0]).toBeCloseTo(ground, 4);
  });

  it('holds a bridge cut at the outer snapshot boundary level with its anchored bank instead of collapsing into water', () => {
    // Only the west bank (+20m) and half the bridge are in the snapshot; the cut east end
    // sits over water (0m) on the snapshot's outer edge.
    const halfBridge: WorldRoad = { ...bridge, id: 'cut-bridge', points: [{ x: -70, z: 0 }, { x: -20, z: 0 }, { x: 0, z: 0 }] };
    const datums = run(structureDatumsJob(
      [west, halfBridge].map((road) => ({ points: road.points, structure: road.structure ?? 'ground' })),
      valley,
      (x) => x >= -5,
    ));
    const datum = datums.get(1)!;
    const bankHeight = valley.heightAt(-70, 0);
    expect(bankHeight).toBeGreaterThan(15);
    // Cut end holds the bank's deck height rather than dropping to water level (0m).
    expect(datum[2]).toBeCloseTo(bankHeight, 2);
  });
});

describe('road profiles over real ground', () => {
  const index = buildTerrainIndex([], undefined, valley);

  it('keeps a bridge deck up across the valley instead of sagging into it', () => {
    const profiles = buildRoadElevationProfiles([west, bridge, east], [], { terrainIndex: index });
    const deck = profiles.get('bridge')!;
    for (const along of [10, 50, 70, 90, 130]) expect(sampleRoadElevation(deck, along)).toBeGreaterThan(20);
    // And meets the street it carries on into at the street's own height, plus its ramp.
    const street = profiles.get('west');
    if (street) expect(sampleRoadElevation(street, 0)).toBeCloseTo(roadGradeAtXZ(-200, 0, 0.03, index), 1);
  });

  it('clears a street in the valley by the crossing clearance, measured between the two as they stand', () => {
    const under: WorldRoad = { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -100 }, { x: 0, z: 100 }] };
    const profiles = buildRoadElevationProfiles([west, bridge, east, under], [], { terrainIndex: index });
    const deck = sampleRoadElevation(profiles.get('bridge')!, 70);
    const street = profiles.get('under') ? sampleRoadElevation(profiles.get('under')!, 100) : roadGradeAtXZ(0, 0, 0.03, index);
    expect(deck - street).toBeGreaterThanOrEqual(CROSSING_VERTICAL_CLEARANCE - 0.05);
  });

  it('runs a dug stretch from where its end at grade is laid, not from its profile height', () => {
    // A ridge along the road: laid over its cross-section, the vertex at grade stands on the
    // crest, well over the 1 m the profile gives it, as the Essinge tunnel's portal did.
    const ridge = samplerOf((x, z) => 5 - Math.abs(z) + Math.sin(x / 7));
    const ridgeIndex = buildTerrainIndex([], undefined, ridge);
    const points = [{ x: 0, z: 0 }, { x: 40, z: 0 }];
    const draped = drapeRoadPolyline(points, 8, 0.03, ridgeIndex, { heights: [1.03, -5], baselines: [1.03, 5.03] }, { elevationBreaks: true });
    expect(draped.points.length).toBeGreaterThan(2);
    const overall = Math.abs(draped.elevations[draped.elevations.length - 1] - draped.elevations[0]) / 40;
    for (let i = 1; i < draped.points.length; i += 1) {
      const run = draped.distances[i] - draped.distances[i - 1];
      expect(Math.abs(draped.elevations[i] - draped.elevations[i - 1]) / run).toBeLessThan(overall + 0.01);
    }
  });

  it('drapes a street over the real ground with a vertex on every crease when asked', () => {
    // Level across the road, so its kerbs and its centreline stand on the same ground.
    const slope = samplerOf((x) => x * 0.1 + Math.sin(x / 25) * 3);
    const slopeIndex = buildTerrainIndex([], undefined, slope);
    const points = [{ x: -100, z: 3.7 }, { x: 100, z: 3.7 }];
    const draped = drapeRoadPolyline(points, 8, 0.03, slopeIndex, undefined, { elevationBreaks: true });
    expect(draped.points.length).toBeGreaterThan(20);
    expect(drapeRoadPolyline(points, 8, 0.03, slopeIndex).points.length).toBe(2);
    for (let i = 0; i + 1 < draped.points.length; i += 1) {
      // Midway between two vertices the chord is on the ground's own plane there.
      const a = draped.points[i];
      const b = draped.points[i + 1];
      const mid = (draped.elevations[i] + draped.elevations[i + 1]) / 2;
      const ground = slope.heightAt((a.x + b.x) / 2, (a.z + b.z) / 2) + 0.03;
      expect(Math.abs(mid - ground)).toBeLessThan(0.01);
    }
  });

  it('leaves the flat world as it was', () => {
    const flat = buildRoadElevationProfiles([west, bridge, east], []);
    const lifted = buildRoadElevationProfiles([west, bridge, east], [], { terrainIndex: buildTerrainIndex([]) });
    expect(sampleRoadElevation(lifted.get('bridge')!, 70)).toBeCloseTo(sampleRoadElevation(flat.get('bridge')!, 70), 6);
  });
});
