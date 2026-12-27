import { describe, expect, it } from 'vitest';

import { walkableStretches, type RaisedStretch } from '@/world/roads/walkableDecks';

const stretch = (id: string, from: number, to: number, kind = 'residential'): RaisedStretch => {
  const points = [{ x: from, z: 0 }, { x: to, z: 0 }];
  return { road: { id, kind, width: 8, points }, points };
};
const walked = (road: RaisedStretch['road']) => road.kind !== 'motorway';
/** Houses stand west of x = 0. */
const builtUp = (points: ReadonlyArray<{ x: number }>) => points.some(({ x }) => x < 0);
const ids = (stretches: RaisedStretch[]) => [...walkableStretches(stretches, walked, builtUp).keys()].map((road) => road.id).sort();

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

  it('gives none to a road nobody walks along, and does not carry one across it', () => {
    expect(ids([stretch('town', -20, 40), stretch('motorway', 40, 100, 'motorway'), stretch('far', 100, 140)])).toEqual(['town']);
  });

  it('keeps every raised stretch of one road', () => {
    const { road } = stretch('hill', -20, 200);
    const parts = [[{ x: -20, z: 0 }, { x: 10, z: 0 }], [{ x: 150, z: 0 }, { x: 200, z: 0 }]];
    // Two stretches with ground between them are two bridges, each by its own houses.
    expect(walkableStretches(parts.map((points) => ({ road, points })), walked, builtUp).get(road)).toEqual([parts[0]]);
    expect(walkableStretches(parts.map((points) => ({ road, points })), walked, () => true).get(road)).toEqual(parts);
  });
});
