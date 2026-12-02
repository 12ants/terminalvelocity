import { describe, expect, it } from 'vitest';
import { buildWaterwaysGeometry, visibleWaterwayRuns } from '@/world/terrain/waterways';
import type { WorldArea, WorldWaterway } from '@/world/types';

describe('waterways', () => {
  it('trims waterway segments already covered by mapped water polygons', () => {
    const lake: WorldArea = {
      id: 'lake-1',
      kind: 'water',
      rings: [[
        { x: 10, z: -10 },
        { x: 30, z: -10 },
        { x: 30, z: 10 },
        { x: 10, z: 10 },
      ]],
    };
    const runs = visibleWaterwayRuns([
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 20, z: 0 },
      { x: 30, z: 0 },
      { x: 40, z: 0 },
    ], [lake]);
    expect(runs).toHaveLength(2);
    expect(runs[0]).toEqual([{ x: 0, z: 0 }, { x: 10, z: 0 }]);
    expect(runs[1]).toEqual([{ x: 30, z: 0 }, { x: 40, z: 0 }]);
  });

  it('builds an indexed terrain-following ribbon geometry for visible waterways', () => {
    const stream: WorldWaterway = {
      id: 'stream-1',
      kind: 'stream',
      width: 3,
      points: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 40, z: 10 }],
    };
    const geometry = buildWaterwaysGeometry([stream], {
      heightAt: (x) => x * 0.05,
      water: [],
    });
    expect(geometry).not.toBeNull();
    expect(geometry!.getAttribute('position').count).toBe(6);
    expect(geometry!.getAttribute('uv').count).toBe(6);
    expect(geometry!.index!.count).toBe(12);
    geometry!.dispose();
  });
});
