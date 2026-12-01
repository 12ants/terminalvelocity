import { describe, expect, it } from 'vitest';

import { PEDESTRIAN_STREET_WIDTH, repavePaths, roadSurfaceElevation } from '@/world/threeWorld';
import { getRoadFamily, getRoadStyleKey, PAVED_FOOTWAY_KIND } from '@/world/roads/roadStyle';
import type { DensityGrid } from '@/world/terrain/groundTone';
import type { WorldRoad } from '@/world/types';

/** Built up (0.6) east of x = 0, open (0.05) west of it, in 10m cells from x = -100. */
const density: DensityGrid = (() => {
  const columns = 20;
  const rows = 20;
  const values = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) values[row * columns + column] = column >= 10 ? 0.6 : 0.02;
  }
  return { cellSize: 10, minX: -100, minZ: -100, columns, rows, density: values };
})();

const way = (id: string, kind: string, xs: number[]): WorldRoad => ({
  id, kind, width: 2, points: xs.map((x) => ({ x, z: 0 })),
});

describe('repavePaths', () => {
  it('paves a footway through built-up ground, and leaves one through the open as gravel', () => {
    const [city, park] = repavePaths([way('c', 'path', [20, 40, 60]), way('p', 'path', [-60, -40, -20])], density);
    expect(city.kind).toBe(PAVED_FOOTWAY_KIND);
    expect(park.kind).toBe('path');
  });

  it('never paves a track, a bridleway or steps, and leaves streets alone', () => {
    const roads = ['track', 'bridleway', 'steps', 'minor'].map((kind) => way(kind, kind, [20, 40, 60]));
    const out = repavePaths(roads, density);
    out.forEach((road, index) => expect(road).toBe(roads[index]));
  });

  it('decides per way, by most of its length', () => {
    const [mostly] = repavePaths([way('m', 'footway', [-15, 20, 40, 60])], density);
    expect(mostly.kind).toBe(PAVED_FOOTWAY_KIND);
    const [barely] = repavePaths([way('b', 'footway', [-60, -40, -20, 40])], density);
    expect(barely.kind).toBe('footway');
  });

  it('paves a pedestrian street in the city at a street\'s width, and leaves one on a bridge or in the open alone', () => {
    const street = { ...way('s', 'path', [20, 40, 60]), pedestrian: true as const };
    const [city, bridge, open] = repavePaths([
      street,
      { ...street, id: 'b', structure: 'bridge' },
      { ...street, id: 'o', points: [-60, -40, -20].map((x) => ({ x, z: 0 })) },
    ], density);
    expect(city).toMatchObject({ kind: PAVED_FOOTWAY_KIND, width: PEDESTRIAN_STREET_WIDTH });
    expect(bridge).toMatchObject({ kind: PAVED_FOOTWAY_KIND, width: 2 });
    expect(open).toMatchObject({ kind: 'path', width: 2 });
  });

  it("is still a path to everything that asks, at a path's height, drawn in its own style", () => {
    expect(getRoadFamily(PAVED_FOOTWAY_KIND)).toBe('path');
    expect(getRoadStyleKey(PAVED_FOOTWAY_KIND)).toBe('paved');
    expect(roadSurfaceElevation(way('a', PAVED_FOOTWAY_KIND, [0, 1]))).toBe(roadSurfaceElevation(way('b', 'path', [0, 1])));
  });
});
