import { afterEach, describe, expect, it } from 'vitest';

import { currentRegion, regionAt, setWorldRegion, type Region } from '@/world/region';
import { FALU_RED, pickWallSwatch } from '@/world/buildings/facadePalette';
import { inferRoofShape } from '@/world/buildings/roofShape';
import { RED_TILE, resolveRoofStyle } from '@/world/buildings/roofStyle';
import { resolveFacadeProfile } from '@/world/buildings/buildingFacade';
import { generateTrees, mappedTrees, type TreeForm } from '@/world/terrain/vegetation';
import type { WorldArea, WorldBuilding, WorldObject } from '@/world/types';

const REGIONS: Region[] = [
  'nordic', 'paris', 'temperate', 'alpine', 'mediterranean', 'desert', 'tropical', 'eastAsia', 'northAmerica',
];

afterEach(() => setWorldRegion('nordic'));

const house = (id: string): WorldBuilding => ({
  id, height: 6, properties: {},
  rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }]],
} as unknown as WorldBuilding);
const houses = Array.from({ length: 200 }, (_value, index) => house(`house-${index}`));
const area = (kind: string): WorldArea => ({
  id: kind, kind, rings: [[{ x: -300, z: -300 }, { x: 300, z: -300 }, { x: 300, z: 300 }, { x: -300, z: 300 }]],
} as unknown as WorldArea);
const formsIn = (kind: string): Set<TreeForm | undefined> => new Set(generateTrees([area(kind)]).map((tree) => tree.form));

describe('regionAt', () => {
  it.each<[string, number, number, Region]>([
    ['Nacka', 18.16, 59.31, 'nordic'], ['Visby', 18.29, 57.64, 'nordic'], ['Skåne', 13.45, 55.4, 'nordic'],
    ['Gothenburg', 11.97, 57.7, 'nordic'], ['Åre', 13.08, 63.4, 'nordic'], ['Strömstad', 11.17, 58.94, 'nordic'],
    ['Kiruna', 20.23, 67.86, 'nordic'], ['Haparanda', 24.1, 65.83, 'nordic'], ['Reykjavik', -21.9, 64.1, 'nordic'],
    ['London', -0.12, 51.5, 'temperate'], ['Edinburgh', -3.19, 55.95, 'temperate'], ['Paris', 2.29, 48.86, 'paris'],
    ['Berlin', 13.4, 52.52, 'temperate'], ['Sydney', 151.2, -33.87, 'temperate'],
    ['Zermatt', 7.75, 46.02, 'alpine'], ['Venice', 12.34, 45.44, 'mediterranean'], ['Santorini', 25.38, 36.46, 'mediterranean'],
    ['Barcelona', 2.17, 41.39, 'mediterranean'], ['Giza', 31.13, 29.98, 'desert'], ['Dubai', 55.27, 25.2, 'desert'],
    ['Mumbai', 72.83, 18.92, 'tropical'], ['Singapore', 103.86, 1.28, 'tropical'], ['Rio', -43.17, -22.97, 'tropical'],
    ['Miami', -80.13, 25.78, 'tropical'], ['Tokyo', 139.7, 35.66, 'eastAsia'], ['Hong Kong', 114.17, 22.3, 'eastAsia'],
    ['New York', -73.99, 40.76, 'northAmerica'], ['San Francisco', -122.42, 37.8, 'northAmerica'],
  ])('%s', (_name, lng, lat, region) => expect(regionAt({ lng, lat })).toBe(region));
});

describe('regional looks', () => {
  it('is Nordic until told otherwise', () => expect(currentRegion()).toBe('nordic'));

  it('keeps falu red and red tile to the north', () => {
    for (const region of REGIONS) {
      setWorldRegion(region);
      const walls = Array.from({ length: 200 }, (_value, index) => pickWallSwatch(index / 200, 6));
      const roofs = houses.map((building) => resolveRoofStyle(building, 'gabled').color);
      expect(walls.includes(FALU_RED)).toBe(region === 'nordic');
      expect(roofs.includes(RED_TILE)).toBe(region === 'nordic');
      for (const color of [...walls, ...roofs]) expect(color).toMatch(/^#[0-9A-F]{6}$/i);
    }
  });

  it('puts flat roofs on most desert houses, some southern ones and no northern ones', () => {
    const flat = (region: Region) => {
      setWorldRegion(region);
      return houses.filter((building) => inferRoofShape(building) === 'flat').length / houses.length;
    };
    expect(flat('nordic')).toBe(0);
    expect(flat('mediterranean')).toBeGreaterThan(0.3);
    expect(flat('mediterranean')).toBeLessThan(0.6);
    expect(flat('desert')).toBeGreaterThan(0.85);
  });

  it('honours a mapped roof shape and wall colour anywhere', () => {
    setWorldRegion('desert');
    expect(inferRoofShape({ ...house('mapped'), properties: { 'roof:shape': 'gabled' } })).toBe('gabled');
    const { profile } = resolveFacadeProfile({ height: 6, 'building:colour': '#123456' },
      { identity: 'mapped', areaId: 'a', areaKind: 'unknown', colorScheme: 'stockholm-dusk' });
    expect(profile.wallColor).toBe('#123456');
  });

  it('plants each region its own forms', () => {
    expect(formsIn('park')).toEqual(new Set(['spruce', 'pine', 'broadleaf', 'birch']));
    setWorldRegion('mediterranean');
    expect(formsIn('park')).toEqual(new Set(['palm', 'cypress', 'umbrella', 'broadleaf']));
    // A metre-high palm is a toy.
    expect(formsIn('scrub')).toEqual(new Set(['broadleaf']));
    setWorldRegion('tropical');
    expect(formsIn('forest')).toEqual(new Set(['palm', 'umbrella', 'broadleaf']));
  });

  it('draws a mapped tree as the species it is tagged, whatever the region', () => {
    const tree = (genus: string) => mappedTrees([
      { id: genus, kind: 'tree', point: { x: 0, z: 0 }, properties: { genus } } as unknown as WorldObject,
    ])[0].form;
    expect(tree('Phoenix canariensis')).toBe('palm');
    expect(tree('Acer palmatum')).toBe('broadleaf');
    expect(tree('Cupressus')).toBe('cypress');
    setWorldRegion('desert');
    expect(tree('Betula')).toBe('birch');
  });
});
