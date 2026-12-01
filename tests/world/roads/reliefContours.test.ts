import { describe, expect, it } from 'vitest';
import { reliefContoursIn } from '@/world/roads/reliefContours';
import { buildTerrainIndex, computeTerrainClearance } from '@/world/terrain/terrain';
import type { WorldArea } from '@/world/types';

const square = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }, { x: 0, z: 40 }];
const box = { minX: -10, minZ: -10, maxX: 50, maxZ: 50 };

function contoursOf(parks: WorldArea[]) {
  return reliefContoursIn(box, buildTerrainIndex(computeTerrainClearance(parks)), 0);
}

function pointSet(curve: ReadonlyArray<{ X: number; Y: number }>): string {
  return curve.map((point) => `${point.X},${point.Y}`).sort().join(';');
}

describe('reliefContoursIn', () => {
  it('gives the line two mounds share once', () => {
    // The same outline mapped as two kinds of ground: two mounds of different heights, whose
    // contours lie on each other along the outline.
    const parks: WorldArea[] = [
      { id: 'meadow', kind: 'meadow', rings: [square] },
      { id: 'wood', kind: 'wood', rings: [square.slice(1).concat(square[0])] },
    ];
    const meadow = contoursOf([parks[0]]).map(pointSet);
    const wood = contoursOf([parks[1]]).map(pointSet);
    expect(meadow.some((curve) => wood.includes(curve))).toBe(true);

    const both = contoursOf(parks).map(pointSet);
    expect(new Set(both).size).toBe(both.length);
    expect(new Set(both)).toEqual(new Set([...meadow, ...wood]));
  });
});
