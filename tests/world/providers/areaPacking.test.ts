import { describe, expect, it } from 'vitest';
import { packArea, unpackArea } from '@/world/providers/areaPacking';

const line = (seed: number, count: number) => Array.from({ length: count }, (_, i) => ({
  x: Math.round((seed * 37.13 - i * 3.77) * 100) / 100, z: Math.round((i * 11.29 - seed * 5.01) * 100) / 100,
}));
const asRead = (area: object) => JSON.parse(JSON.stringify(area)) as object;
const roundTrip = (area: object) => unpackArea(asRead(packArea(area)));

describe('packArea', () => {
  const area = {
    source: 'maplibre', areaId: 'nacka.0123456789.json',
    roads: Array.from({ length: 40 }, (_, i) => ({
      id: `road:${i}`, width: 4.5, points: line(i, 2 + i % 7),
      ...(i % 3 ? {} : { oneway: 1, tags: { name: `Väg ${i}`, lit: null } }),
    })),
    water: [{ id: 'sea', kind: 'river', rings: [line(3, 9), line(4, 5)] }],
    labels: [], objects: Array.from({ length: 9 }, (_, i) => ({ id: i, point: { x: i / 3, z: -i } })),
    // Not on the centimetre, and with a height: neither may lose anything.
    waterways: [{ points: [{ x: -1991.4423899373194, z: 0.1 + 0.2 }, { x: 1, z: 2 }] }],
    heights: [{ points: [{ x: 1, y: 7, z: 2 }] }],
  };

  it('comes back as the JSON it stands for, to the bit', () => {
    expect(roundTrip(area)).toEqual(asRead(area));
    // Keys a row lacks stay lacking, which toEqual would let pass as undefined.
    const roads = (roundTrip(area) as typeof area).roads;
    expect(Object.hasOwn(roads[0], 'oneway')).toBe(true);
    expect(Object.hasOwn(roads[1], 'oneway')).toBe(false);
  });

  it('is much smaller than the plain JSON', () => {
    expect(JSON.stringify(packArea(area)).length).toBeLessThan(JSON.stringify(area).length * 0.75);
  });

  it('reads a file from before areas were packed as it is', () => {
    expect(unpackArea(area)).toBe(area);
  });
});
