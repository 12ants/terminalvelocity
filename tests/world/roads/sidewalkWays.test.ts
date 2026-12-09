import { describe, expect, it } from 'vitest';
import { runsBesideCarriageway, SIDEWALK_REACH } from '@/world/roads/sidewalkWays';
import type { WorldRoad } from '@/world/types';

const road = (id: string, kind: string, width: number, points: Array<[number, number]>): WorldRoad => ({
  id, kind, width, points: points.map(([x, z]) => ({ x, z })),
});
const street = road('street', 'secondary', 10, [[0, 0], [200, 0]]);

describe('runsBesideCarriageway', () => {
  it('takes a footway along the kerb for the street\'s sidewalk', () => {
    expect(runsBesideCarriageway(road('side', 'footway', 2, [[10, 8], [190, 8]]), [street])).toBe(true);
  });

  it('still does where it turns in to the street at its ends', () => {
    const side = road('side', 'footway', 2, [[20, 0], [24, 8], [180, 8], [184, 0]]);
    expect(runsBesideCarriageway(side, [street])).toBe(true);
  });

  it('does not take a path leaving the street across it', () => {
    expect(runsBesideCarriageway(road('park', 'footway', 2, [[100, 0], [100, 120]]), [street])).toBe(false);
  });

  it('does not take a path running along the street further off than a verge', () => {
    const off = 10 / 2 + SIDEWALK_REACH + 4;
    expect(runsBesideCarriageway(road('park', 'footway', 2, [[10, off], [190, off]]), [street])).toBe(false);
  });

  it('does not take a path that follows the street only a short way', () => {
    const path = road('park', 'footway', 2, [[0, 8], [30, 8], [60, 80], [90, 160]]);
    expect(runsBesideCarriageway(path, [street])).toBe(false);
  });

  it('takes nothing for a sidewalk with no carriageway near', () => {
    expect(runsBesideCarriageway(road('side', 'footway', 2, [[10, 8], [190, 8]]), [])).toBe(false);
  });
});
