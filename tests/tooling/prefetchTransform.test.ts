import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { areaFileName, roundWorldData, slugify } from '../../scripts/lib/prefetchTransform.mjs';

describe('slugify', () => {
  it('lowercases and hyphenates', () => {
    expect(slugify('Krukmakargatan')).toBe('krukmakargatan');
    expect(slugify('Gamla Stan')).toBe('gamla-stan');
    expect(slugify('Sergels Torg')).toBe('sergels-torg');
  });

  it('strips characters outside [a-z0-9-]', () => {
    expect(slugify("Söder Malm!")).toBe('s-der-malm');
  });
});

describe('areaFileName', () => {
  it('changes with the content and only with it', () => {
    expect(areaFileName('nacka', 'a')).toBe(areaFileName('nacka', 'a'));
    expect(areaFileName('nacka', 'a')).not.toBe(areaFileName('nacka', 'b'));
  });

  it('is named so that vercel.json caches it for good, and its manifest not at all', () => {
    const { headers } = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../vercel.json'), 'utf8')) as { headers: Array<{ source: string }> };
    const immutable = headers
      .filter((rule) => rule.source.startsWith('/worldcache/areas/'))
      .map((rule) => new RegExp(`^${rule.source.replace(':file', '')}$`));
    const cachedForGood = (file: string) => immutable.some((pattern) => pattern.test(`/worldcache/areas/${file}`));
    expect(cachedForGood(areaFileName('sergels-torg', 'a'))).toBe(true);
    expect(cachedForGood('sergels-torg.ground-fine.c2d26fee240d.bin')).toBe(true);
    expect(cachedForGood('manifest.json')).toBe(false);
  });
});

describe('roundWorldData', () => {
  const sample = () => ({
    source: 'maplibre',
    roads: [{ id: 'r1', kind: 'street', width: 9, points: [{ x: 1.2345, z: -6.7891 }] }],
    buildings: [{ id: 'b1', height: 12, rings: [[{ x: 3.14159, z: 2.71828 }]], properties: {} }],
    water: [{ id: 'w1', kind: 'water', rings: [[{ x: 0.005, z: 0.004 }]] }],
    parks: [],
    labels: [{ id: 'l1', text: 'Main St', point: { x: 1.999, z: 0 } }],
    objects: [{ id: 'o1', kind: 'entrance', point: { x: -0.001, z: 0.006 }, properties: {} }],
    railways: [{ id: 'rl1', kind: 'rail', points: [{ x: 4.5678, z: 1.0049 }] }],
  });

  it('rounds every LocalPoint to the nearest precision, at 1cm', () => {
    const rounded = roundWorldData(sample(), 1);
    expect(rounded.roads[0].points[0]).toEqual({ x: 1.23, z: -6.79 });
    expect(rounded.railways[0].points[0]).toEqual({ x: 4.57, z: 1 });
    expect(rounded.buildings[0].rings[0][0]).toEqual({ x: 3.14, z: 2.72 });
    expect(rounded.water[0].rings[0][0]).toEqual({ x: 0, z: 0 });
    expect(rounded.labels[0].point).toEqual({ x: 2, z: 0 });
    expect(rounded.objects[0].point).toEqual({ x: 0, z: 0.01 });
  });

  it('leaves no floating point tail in the JSON', () => {
    const at = (x: number) => roundWorldData({ ...sample(), labels: [{ id: 'l', text: '', point: { x, z: 0 } }] }, 1).labels[0].point;
    // 971 * 0.01 is 9.71000000000000x: digits every deployed area was carrying.
    expect(JSON.stringify([at(9.712), at(-2573.9689), at(4.5501)].map((point) => point.x))).toBe('[9.71,-2573.97,4.55]');
  });

  it('rounds to a coarser grid at 100cm without dropping any array entries', () => {
    const rounded = roundWorldData(sample(), 100);
    expect(rounded.roads[0].points[0]).toEqual({ x: 1, z: -7 });
    expect(rounded.roads).toHaveLength(1);
    expect(rounded.buildings).toHaveLength(1);
  });

  it('is structurally identical apart from the numbers', () => {
    const original = sample();
    const rounded = roundWorldData(original, 1);
    expect(rounded.roads[0].id).toBe('r1');
    expect(rounded.roads[0].kind).toBe('street');
    expect(rounded.roads[0].width).toBe(9);
    expect(rounded.buildings[0].properties).toEqual({});
    expect(Object.keys(rounded)).toEqual(Object.keys(original));
  });
});
