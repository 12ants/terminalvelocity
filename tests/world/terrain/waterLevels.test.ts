import { describe, expect, it } from 'vitest';
import { ElevationSampler } from '@/world/terrain/elevation';
import { buildTerrainIndex, WATER_SURFACE_EPSILON } from '@/world/terrain/terrain';
import { waterSurfaceHeights } from '@/world/terrain/waterLevels';
import type { WorldArea } from '@/world/types';

const box = (minX: number, maxX: number) => [
  { x: minX, z: -200 }, { x: maxX, z: -200 }, { x: maxX, z: 200 }, { x: minX, z: 200 },
];
/** Ground at `west` metres left of x = 0 and at `east` right of it. */
const ground = (west: number, east: number) => {
  const side = 65;
  const heights = new Float32Array(side * side).map((_, at) => ((at % side) < 32 ? west : east));
  return buildTerrainIndex([], undefined, new ElevationSampler({ minX: -512, minZ: -512, cellSize: 16, columns: side, rows: side, heights }, 1));
};
const pieces: WorldArea[] = [
  { id: 'east', kind: 'ocean', rings: [box(0, 200)], seams: [[false, false, false, true]] },
  { id: 'west', kind: 'ocean', rings: [box(-400, 0)], seams: [[false, true, false, false]] },
];

describe('waterSurfaceHeights', () => {
  it('draws the pieces of one water level across the tile border, at the lowest of their levels', () => {
    const heights = waterSurfaceHeights(pieces, ground(1, 0.4));
    expect(heights.get(pieces[1])).toBeCloseTo(0.4 + WATER_SURFACE_EPSILON, 4);
    expect(heights.get(pieces[0])).toBeCloseTo(0.4 + WATER_SURFACE_EPSILON, 4);
  });

  it('keeps apart what does not touch, and a river well above the lake it runs into', () => {
    const apart = pieces.map((area) => ({ ...area, seams: undefined }));
    expect(waterSurfaceHeights(apart, ground(1, 0.4)).get(apart[0])).toBeCloseTo(0.4 + WATER_SURFACE_EPSILON, 4);
    const river: WorldArea = { ...pieces[0], kind: 'river' };
    expect(waterSurfaceHeights([river, pieces[1]], ground(1, 6)).get(river)).toBeCloseTo(6 + WATER_SURFACE_EPSILON, 4);
  });

  it('does not raise a lake to a piece whose samples are mostly the quay, small or large', () => {
    expect(waterSurfaceHeights(pieces, ground(7.8, 1)).get(pieces[0])).toBeCloseTo(1 + WATER_SURFACE_EPSILON, 4);
    expect(waterSurfaceHeights(pieces, ground(7.8, 1)).get(pieces[1])).toBeCloseTo(1 + WATER_SURFACE_EPSILON, 4);
    expect(waterSurfaceHeights(pieces, ground(1, 6)).get(pieces[0])).toBeCloseTo(1 + WATER_SURFACE_EPSILON, 4);
  });
});
