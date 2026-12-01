import { describe, expect, it } from 'vitest';
import { keepNearest, keepNearestBy } from '@/world/placementBudget';

const at = (x: number, z: number, id = `${x}:${z}`) => ({ id, x, z });

describe('keepNearest', () => {
  it('keeps the nearest item even when it was listed last', () => {
    const items = [at(500, 0, 'far'), at(300, 0, 'middle'), at(10, 0, 'near')];
    expect(keepNearest(items, { x: 0, z: 0 }, 1).map((item) => item.id)).toEqual(['near']);
  });

  it('returns the survivors in their original order, not by distance', () => {
    // A prop's identity carries its index in the batch, so reordering the survivors by
    // distance would renumber them every time the anchor moved.
    const items = [at(500, 0, 'far'), at(30, 0, 'b'), at(900, 0, 'gone'), at(10, 0, 'a')];
    expect(keepNearest(items, { x: 0, z: 0 }, 3).map((item) => item.id)).toEqual(['far', 'b', 'a']);
  });

  it('drops everything beyond the radius, even under the limit', () => {
    const items = [at(10, 0), at(0, 99), at(0, -101), at(80, 80)];
    expect(keepNearest(items, { x: 0, z: 0 }, 10, 100)).toEqual([at(10, 0), at(0, 99)]);
  });

  it('measures from the anchor, not from the origin', () => {
    const items = [at(0, 0, 'origin'), at(1_000, 1_000, 'anchor')];
    expect(keepNearest(items, { x: 990, z: 1_000 }, 1).map((item) => item.id)).toEqual(['anchor']);
  });

  it('breaks a tie at the cut in favour of the earlier item, so the result is stable', () => {
    const items = [at(10, 0, 'east'), at(-10, 0, 'west'), at(0, 10, 'north'), at(0, -10, 'south')];
    expect(keepNearest(items, { x: 0, z: 0 }, 2).map((item) => item.id)).toEqual(['east', 'west']);
    expect(keepNearest(items, { x: 0, z: 0 }, 2)).toEqual(keepNearest([...items], { x: 0, z: 0 }, 2));
  });

  it('keeps every item it can when there is room, and none when there is not', () => {
    const items = [at(1, 0), at(2, 0)];
    expect(keepNearest(items, { x: 0, z: 0 }, 5)).toEqual(items);
    expect(keepNearest(items, { x: 0, z: 0 }, 0)).toEqual([]);
    expect(keepNearest(items, { x: 0, z: 0 }, -3)).toEqual([]);
    expect(keepNearest([], { x: 0, z: 0 }, 5)).toEqual([]);
  });

  it('drops a placement with a non-finite position rather than letting it sort anywhere', () => {
    const items = [at(Number.NaN, 0, 'broken'), at(5, 0, 'fine')];
    expect(keepNearest(items, { x: 0, z: 0 }, 5).map((item) => item.id)).toEqual(['fine']);
  });
});

describe('keepNearestBy', () => {
  it('reads positions through the accessor it is given', () => {
    const objects = [
      { id: 'far', point: { x: 400, z: 0 } },
      { id: 'near', point: { x: 4, z: 0 } },
    ];
    expect(keepNearestBy(objects, (object) => object.point, { x: 0, z: 0 }, 1).map((object) => object.id))
      .toEqual(['near']);
  });
});
