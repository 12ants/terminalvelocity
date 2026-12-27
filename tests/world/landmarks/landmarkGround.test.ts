import { describe, expect, it } from 'vitest';
import { lngLatToLocal, localToLngLat } from '@/world/geo';
import { landmarkRectsIn } from '@/world/landmarks/landmarkGround';
import { distanceToRect, LANDMARK_PLACES, landmarkPlaceAt, landmarkRect, lngLatOf, type LandmarkRect } from '@/world/landmarks/landmarkPlaces';
import { ElevationSampler, type ElevationGrid, type WorldElevation } from '@/world/terrain/elevation';
import { gradeElevationUnderRoads, type GradedRoad } from '@/world/terrain/gradedStreets';

/** A hillside rising toward +z at 15%. */
function hillside(cellSize: number, reach: number): ElevationGrid {
  const columns = (2 * reach) / cellSize + 1;
  const heights = new Float32Array(columns * columns);
  for (let at = 0; at < heights.length; at += 1) heights[at] = (Math.floor(at / columns) * cellSize) * 0.15;
  return { minX: -reach, minZ: -reach, cellSize, columns, rows: columns, heights };
}

const church: LandmarkRect = { centre: { x: 10, z: 20 }, along: { x: Math.cos(0.5), z: Math.sin(0.5) }, halfWidth: 35, halfDepth: 18 };

function rangeUnder(elevation: WorldElevation, rect: LandmarkRect): number {
  const ground = new ElevationSampler(elevation, 1);
  const heights: number[] = [];
  for (let x = -60; x <= 60; x += 2) {
    for (let z = -60; z <= 60; z += 2) {
      const point = { x: rect.centre.x + x, z: rect.centre.z + z };
      if (distanceToRect(point, rect) === 0) heights.push(ground.heightAt(point.x, point.z));
    }
  }
  return Math.max(...heights) - Math.min(...heights);
}

const street: GradedRoad = { kind: 'residential', width: 8, points: [{ x: -300, z: -45 }, { x: 300, z: -45 }] };

describe('level ground under landmarks', () => {
  it.each([64, 16, 4])('is level under the walls on a %d m grid, with streets and without', (cellSize) => {
    const hill = hillside(cellSize, 384);
    expect(rangeUnder(hill, church)).toBeGreaterThan(5);
    expect(rangeUnder(gradeElevationUnderRoads(hill, [], [church]), church)).toBeLessThan(0.02);
    expect(rangeUnder(gradeElevationUnderRoads(hill, [street], [church]), church)).toBeLessThan(0.05);
  });

  it('levels both of a pair that share the nodes of a coarse grid', () => {
    const next: LandmarkRect = { ...church, centre: { x: 70, z: 70 } };
    const graded = gradeElevationUnderRoads(hillside(64, 384), [street], [church, next]);
    expect(rangeUnder(graded, church)).toBeLessThan(0.3);
    expect(rangeUnder(graded, next)).toBeLessThan(0.3);
  });

  it('leaves the hill as it was a block away, and the grid it was given alone', () => {
    const hill = hillside(16, 384);
    const before = hill.heights.slice();
    const graded = new ElevationSampler(gradeElevationUnderRoads(hill, [], [church]), 1);
    expect(hill.heights).toEqual(before);
    expect(graded.heightAt(200, 200)).toBe(new ElevationSampler(hill, 1).heightAt(200, 200));
  });

  it('keeps the seam of the fine grid on the coarse one', () => {
    const outer = hillside(32, 384);
    const inner = hillside(16, 96);
    for (let at = 0; at < inner.heights.length; at += 1) inner.heights[at] += (384 - 96) * 0.15;
    const graded = gradeElevationUnderRoads({ ...outer, inner }, [street], [church]);
    const coarse = new ElevationSampler({ ...graded, inner: undefined }, 1);
    const fine = new ElevationSampler(graded, 1);
    for (let z = -96; z <= 96; z += 8) expect(fine.heightAt(96, z)).toBeCloseTo(coarse.heightAt(96, z), 3);
  });
});

describe('the list of landmarks', () => {
  const origin = { lng: 18.06, lat: 59.33 };

  it('has each once, with open street beside it to stand on', () => {
    expect(new Set(LANDMARK_PLACES.map(({ name }) => name)).size).toBe(LANDMARK_PLACES.length);
    for (const place of LANDMARK_PLACES) {
      const away = distanceToRect(lngLatToLocal(origin, lngLatOf(place.stand)), landmarkRect(place, origin));
      expect(away, place.name).toBeGreaterThan(8);
      expect(away, place.name).toBeLessThan(170);
    }
  });

  it('knows a model by where it stands, whatever the origin', () => {
    const hall = LANDMARK_PLACES.find(({ name }) => name === 'Stockholms stadshus')!;
    for (const from of [origin, { lng: 18.18, lat: 59.31 }]) {
      const { x, z } = lngLatToLocal(from, lngLatOf(hall.at));
      expect(landmarkPlaceAt({ x: x + 9, z }, from)?.name).toBe('Stockholms stadshus');
      expect(landmarkPlaceAt({ x: x - 400, z: z + 300 }, from)).toBeNull();
    }
  });

  it('levels nothing under a ship or against a cliff, nor off the map', () => {
    const near = { minX: -5_000, maxX: 5_000, minZ: -5_000, maxZ: 5_000 };
    const ship = LANDMARK_PLACES.find(({ name }) => name === 'Af Chapman')!;
    expect(landmarkRectsIn(origin, near, [ship])).toEqual([]);
    expect(landmarkRectsIn(origin, near).length).toBeGreaterThan(80);
    expect(landmarkRectsIn(localToLngLat(origin, { x: 90_000, z: 0 }), near)).toEqual([]);
  });
});
