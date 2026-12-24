import { describe, expect, it } from 'vitest';
import { resolveCurrentStreet, streetNameOf } from '@/game/currentStreet';
import type { WorldLabel, WorldRoad } from '@/world/types';

const roads: WorldRoad[] = [{
  id: 'road',
  kind: 'residential',
  width: 7,
  points: [{ x: -100, z: 0 }, { x: 100, z: 0 }],
}];

const labels: WorldLabel[] = [{
  id: 'street',
  text: 'Strandvägen',
  point: { x: 8, z: 2 },
  category: 'street',
}];

describe('resolveCurrentStreet', () => {
  it('associates the nearest street label with a nearby road', () => {
    expect(resolveCurrentStreet({ x: 0, z: 3 }, roads, labels)).toBe('Strandvägen');
    expect(resolveCurrentStreet(
      { x: 0, z: 3 },
      roads,
      [{ ...labels[0], category: 'Road' }],
    )).toBe('Strandvägen');
  });

  it('ignores non-street labels and distant roads', () => {
    expect(resolveCurrentStreet(
      { x: 0, z: 3 },
      roads,
      [{ ...labels[0], category: 'place' }],
    )).toBeNull();
    expect(resolveCurrentStreet({ x: 0, z: 50 }, roads, labels, 20)).toBeNull();
  });

  it('falls back to the nearest street label when none belongs to the road underfoot', () => {
    // The point is on an unnamed stub; the named street it plainly joins is a junction
    // away, too far from the stub to be associated with it directly.
    const stub: WorldRoad = {
      id: 'stub', kind: 'service', width: 5,
      points: [{ x: 0, z: 0 }, { x: 0, z: 30 }],
    };
    const nearbyLabel: WorldLabel[] = [{
      id: 'street', text: 'Krukmakargatan', point: { x: 55, z: 5 }, category: 'street',
    }];

    expect(resolveCurrentStreet({ x: 0, z: 10 }, [stub], nearbyLabel)).toBe('Krukmakargatan');
    // Still bounded — a label a block away is somebody else's street.
    expect(resolveCurrentStreet(
      { x: 0, z: 10 },
      [stub],
      [{ ...nearbyLabel[0], point: { x: 400, z: 5 } }],
    )).toBeNull();
  });

  it('caps display-safe names and handles empty road geometry', () => {
    const long = 'A'.repeat(40);
    expect(resolveCurrentStreet(
      { x: 0, z: 0 },
      roads,
      [{ ...labels[0], text: long }],
    )).toBe('A'.repeat(24));
    expect(resolveCurrentStreet({ x: 0, z: 0 }, [{ ...roads[0], points: [] }], labels)).toBeNull();
  });

  it('answers from every road, near or far, and again once a road is added to the same array', () => {
    // Many roads far away, so the per-road box test does the rejecting, and the right one
    // last, so it is not found by luck of order.
    const many: WorldRoad[] = Array.from({ length: 200 }, (_, index) => ({
      id: `far-${index}`,
      kind: 'residential',
      width: 7,
      points: [{ x: 1000 + index * 10, z: 1000 }, { x: 1005 + index * 10, z: 1000 }],
    }));
    many.push(roads[0]);
    expect(resolveCurrentStreet({ x: 0, z: 3 }, many, labels)).toBe('Strandvägen');
    const crossing: WorldRoad = { id: 'crossing', kind: 'residential', width: 7, points: [{ x: 1000, z: 990 }, { x: 1000, z: 1010 }] };
    const crossingLabel: WorldLabel = { id: 'cross', text: 'Tvärgatan', point: { x: 1001, z: 1004 }, category: 'street' };
    const named = [...labels];
    expect(resolveCurrentStreet({ x: 1000.5, z: 995 }, many, named)).toBeNull();
    many.push(crossing);
    named.push(crossingLabel);
    expect(resolveCurrentStreet({ x: 1000.5, z: 995 }, many, named)).toBe('Tvärgatan');
  });
});

describe('streetNameOf', () => {
  const name = (text: string, x: number, z: number, along: { x: number; z: number }): WorldLabel => ({ id: text, text, point: { x, z }, category: 'Road', along });

  it('does not take the name of the street that crosses it, however near', () => {
    const names = [name('Tvärgatan', 0, 1, { x: 0, z: 1 }), name('Långgatan', 60, 0, { x: -1, z: 0 })];
    expect(streetNameOf(roads[0], { x: 1, z: 0 }, names)).toBe('Långgatan');
  });

  it('gives a short piece of a street the name lying just past its end', () => {
    const piece: WorldRoad = { ...roads[0], points: [{ x: 0, z: 0 }, { x: 15, z: 0 }] };
    expect(streetNameOf(piece, { x: 5, z: 0 }, [name('Långgatan', 50, 0, { x: 1, z: 0 })])).toBe('Långgatan');
    expect(streetNameOf(piece, { x: 5, z: 0 }, [name('Tvärgatan', 12, 0, { x: 0, z: 1 })])).toBeNull();
  });
});
