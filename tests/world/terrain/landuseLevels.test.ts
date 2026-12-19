import { describe, expect, it } from 'vitest';

import { LANDUSE_MAX_LEVEL, landuseLevels } from '@/world/terrain/landuseLevels';
import type { WorldArea } from '@/world/types';

function square(id: string, x: number, z: number, size: number, clockwise = false): WorldArea {
  const ring = [{ x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size }];
  return { id, kind: 'park', rings: [clockwise ? ring.reverse() : ring] } as WorldArea;
}

describe('landuseLevels', () => {
  it('puts each polygon one over the largest it lies on', () => {
    const blanket = square('residential', 0, 0, 500);
    const park = square('park', 100, 100, 200);
    const playground = square('playground', 150, 150, 20, true);
    const levels = landuseLevels([playground, park, blanket]);
    expect(levels.get(blanket)).toBe(0);
    expect(levels.get(park)).toBe(1);
    expect(levels.get(playground)).toBe(2);
  });

  it('keeps neighbours that only share an edge on one level', () => {
    const row = Array.from({ length: 12 }, (_, index) => square(`field${index}`, index * 50, 0, 50, index % 2 === 1));
    const levels = landuseLevels(row);
    expect(new Set(levels.values())).toEqual(new Set([0]));
  });

  it('separates neighbours whose borders overlap in a sliver', () => {
    // Two plots mapped along their own ways, the east one 15 cm over the west one's edge:
    // left on one level, the strip between them flickered along the border.
    const west = square('west', 0, 0, 40);
    const east = square('east', 39.85, 0, 38);
    const levels = landuseLevels([west, east]);
    expect(new Set([levels.get(west), levels.get(east)])).toEqual(new Set([0, 1]));
  });

  it('separates one polygon mapped twice', () => {
    const one = square('a', 0, 0, 30);
    const two = square('b', 0, 0, 30);
    const levels = landuseLevels([one, two]);
    expect(new Set([levels.get(one), levels.get(two)])).toEqual(new Set([0, 1]));
  });

  it('finds a partial overlap, and stops at the top level', () => {
    const left = square('left', 0, 0, 100);
    const right = square('right', 60, 10, 90);
    expect(landuseLevels([left, right]).get(right)).toBe(1);
    const pile = Array.from({ length: LANDUSE_MAX_LEVEL + 4 }, (_, index) => square(`p${index}`, index, index, 200 - index * 5));
    const levels = landuseLevels(pile);
    expect(Math.max(...levels.values())).toBe(LANDUSE_MAX_LEVEL);
  });
});
