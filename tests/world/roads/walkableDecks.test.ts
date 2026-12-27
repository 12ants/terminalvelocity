import { describe, expect, it } from 'vitest';

import { walkableStretches, type RaisedStretch } from '@/world/roads/walkableDecks';

const stretch = (id: string, from: number, to: number, kind = 'residential'): RaisedStretch => {
  const points = [{ x: from, z: 0 }, { x: to, z: 0 }];
  return { road: { id, kind, width: 8, points }, points };
};
const walked = (road: RaisedStretch['road']) => road.kind !== 'motorway';
/** Houses stand west of x = 0. */
const builtUp = (points: ReadonlyArray<{ x: number }>) => points.some(({ x }) => x < 0);
const ids = (stretches: RaisedStretch[], landed: number[] = []) => [...walkableStretches(stretches, walked, builtUp, landed.map((x) => ({ x, z: 0 }))).keys()].map((road) => road.id).sort();

describe('walkableStretches', () => {
  it('gives a whole bridge a pavement where any piece of it has houses beside it', () => {
    const pieces = [stretch('far-ramp', 100, 140), stretch('span', 40, 100), stretch('near-ramp', -20, 40)];
    expect(ids(pieces)).toEqual(['far-ramp', 'near-ramp', 'span']);
    // In whatever order they come.
    expect(ids(pieces.reverse())).toEqual(['far-ramp', 'near-ramp', 'span']);
  });

  it('gives none to a bridge away from houses, nor to one that only comes near another', () => {
    expect(ids([stretch('town', -20, 40), stretch('country', 42, 100)])).toEqual(['town']);
  });

  it('gives one to both carriageways of a divided bridge where houses stand by the one', () => {
    const half = (id: string, from: number, to: number, z: number): RaisedStretch => {
      const points = [{ x: from, z }, { x: to, z }];
      return { road: { id, kind: 'tertiary', width: 8, points, oneway: 1 }, points };
    };
    const out = half('out', -20, 80, 0);
    expect(ids([out, half('back', 90, 10, 11)])).toEqual(['back', 'out']);
    // Not to one driven the same way beside it, nor to one on another bridge.
    expect(ids([out, half('beside', 10, 90, 11)])).toEqual(['out']);
    expect(ids([out, half('away', 90, 10, 60)])).toEqual(['out']);
  });

  it('gives none to a street\'s deck that runs on as a road nobody walks along, back to the ground', () => {
    const ramp = [stretch('foot', -40, -20), stretch('town', -20, 40)];
    const motorway = stretch('motorway', 40, 100, 'motorway');
    expect(ids(ramp, [-40])).toEqual(['foot', 'town']);
    expect(ids([...ramp, motorway], [-40])).toEqual([]);
    // Nor to one that ends on the middle of such a road's deck.
    const across = { ...motorway, points: [{ x: 40, z: -50 }, { x: 40, z: 0 }, { x: 40, z: 50 }] };
    expect(ids([...ramp, across], [-40])).toEqual([]);
  });

  it('keeps one that is on the ground where such a road begins, or goes on as another street', () => {
    const town = stretch('town', -20, 40);
    const motorway = stretch('motorway', 40, 100, 'motorway');
    expect(ids([town, motorway], [-20, 40])).toEqual(['town']);
    expect(ids([town, motorway, stretch('street', 40, 120)], [-20, 120])).toEqual(['street', 'town']);
    // That other street has to lead somewhere itself.
    expect(ids([town, motorway, stretch('street', 40, 120), stretch('ramp', 120, 160, 'motorway')], [-20])).toEqual([]);
  });

  it('keeps every raised stretch of one road', () => {
    const { road } = stretch('hill', -20, 200);
    const parts = [[{ x: -20, z: 0 }, { x: 10, z: 0 }], [{ x: 150, z: 0 }, { x: 200, z: 0 }]];
    // Two stretches with ground between them are two bridges, each by its own houses.
    expect(walkableStretches(parts.map((points) => ({ road, points })), walked, builtUp).get(road)).toEqual([parts[0]]);
    expect(walkableStretches(parts.map((points) => ({ road, points })), walked, () => true).get(road)).toEqual(parts);
  });
});
