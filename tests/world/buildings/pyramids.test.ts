import { describe, expect, it } from 'vitest';
import { isPyramidPoi, PYRAMID_FOOT, shapePyramids } from '@/world/buildings/pyramids';
import { planRoof } from '@/world/buildings/roofShape';
import type { WorldBuilding } from '@/world/types';

const block = (id: string, x: number, width: number, depth: number, height: number, extra: Partial<WorldBuilding> = {}): WorldBuilding => ({
  id, height, properties: {}, ...extra,
  rings: [[{ x, z: 0 }, { x: x + width, z: 0 }, { x: x + width, z: depth }, { x, z: depth }]],
});
const KHUFU = { x: 115, z: 115 };

describe('shapePyramids', () => {
  const khufu = block('khufu', 0, 230, 230, 139);
  it('slopes a named one and the small ones by it, from its foot to the height on the map', () => {
    const shaped = shapePyramids([khufu, block('queen', 300, 47, 46, 30)], [KHUFU]);
    for (const [at, height] of [[0, 139], [1, 30]]) {
      expect(shaped[at].height).toBe(PYRAMID_FOOT);
      expect(shaped[at].height + shaped[at].spire!).toBe(height);
      expect(planRoof(shaped[at])).toMatchObject({ shape: 'pyramidal', rise: height - PYRAMID_FOOT });
    }
  });

  it('leaves what is long, low, tall, small or held up as it is', () => {
    const others = [
      block('temple', 300, 260, 137, 46), block('tomb', 600, 50, 50, 8), block('hotel', 700, 30, 30, 40),
      block('hut', 760, 10, 10, 6), block('slab', 780, 40, 40, 25, { minHeight: 5 }),
    ];
    expect(shapePyramids(others, [KHUFU])).toEqual(others);
  });

  it('makes none where the map names none near', () => {
    expect(shapePyramids([khufu], [])).toEqual([khufu]);
    expect(shapePyramids([khufu], [{ x: 5_000, z: 0 }])).toEqual([khufu]);
  });
});

describe('isPyramidPoi', () => {
  it('takes the sights and not the hotels, by whichever name can be read', () => {
    expect(isPyramidPoi({ class: 'attraction', name: 'هرم خوفو', 'name:en': 'Great Pyramid of Giza' })).toBe(true);
    expect(isPyramidPoi({ class: 'lodging', name: 'Pyramids Yard Hotel' })).toBe(false);
    expect(isPyramidPoi({ class: 'attraction', name: 'Sphinx' })).toBe(false);
  });
});
