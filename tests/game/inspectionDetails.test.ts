import { describe, expect, it } from 'vitest';

import { describeInspection, recordOfRoadAt } from '@/game/inspectionDetails';
import type { WorldInspectionRecord } from '@/world/inspection';
import type { WorldBuilding, WorldLabel, WorldRoad } from '@/world/types';

const street: WorldRoad = { id: 'r1', kind: 'tertiary', width: 8.2, points: [{ x: 0, z: -100 }, { x: 0, z: 100 }], oneway: 1 };
const path: WorldRoad = { id: 'r2', kind: 'path', width: 2, points: [{ x: 8, z: -100 }, { x: 8, z: 100 }] };
const roads = [street, path];
const square = (x: number, z: number, size: number) => [
  { x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size },
];
const building: WorldBuilding = { id: 'maplibre:building:14/1/2:3:4', height: 19, rings: [square(12, 0, 20)], properties: { type: 'residential' } };
const label = (text: string, detail: string, x: number, z: number, category = 'POI'): WorldLabel => ({ id: text, text, detail, category, point: { x, z } });
const streetLabel = label('Götgatan', 'tertiary', 1, 0, 'Road');
const world = (labels: WorldLabel[]) => ({ buildings: [building], roads, labels: [streetLabel, ...labels], places: [] });
const record = (overrides: Partial<WorldInspectionRecord>): WorldInspectionRecord => ({
  id: building.id, category: 'building', title: `Building ${building.id}`, source: 'maplibre', properties: {}, ...overrides,
});
const wall = { x: 12, z: 10 };

describe('describeInspection', () => {
  it('names a house by its street, never by its map id', () => {
    const details = describeInspection(record({}), wall, world([]));
    expect(details.title).toBe('Building on Götgatan');
    expect(details.facts).toEqual([
      { label: 'Height', value: '19 m' },
      { label: 'Floors', value: 'about 6' },
      { label: 'Footprint', value: '400 m²' },
    ]);
  });

  it('reads a roof as the house it is on', () => {
    expect(describeInspection(record({ category: 'roof', title: 'Roof x' }), wall, world([])).title).toBe('Building on Götgatan');
  });

  it('names a house by the one place in it', () => {
    const details = describeInspection(record({}), wall, world([label('Kaffebar', 'cafe', 20, 10), label('Elsewhere', 'cafe', 60, 10)]));
    expect(details.title).toBe('Kaffebar');
    expect(details.subtitle).toBe('Cafe on Götgatan');
    expect(details.facts.some(({ label: name }) => name === 'Inside')).toBe(false);
  });

  it('names a church by the church and lists its tenants, but no shop among several', () => {
    const shops = [label('Kaffebar', 'cafe', 20, 10), label('Frisör', 'hairdresser', 22, 10)];
    const church = describeInspection(record({}), wall, world([...shops, label('Katarina kyrka', 'place_of_worship', 25, 10)]));
    expect(church.title).toBe('Katarina kyrka');
    expect(church.facts).toContainEqual({ label: 'Inside', value: 'Kaffebar, Frisör' });
    expect(describeInspection(record({}), wall, world(shops)).title).toBe('Building on Götgatan');
  });

  it('tells what a landmark is, and names one it has no note of by the place inside', () => {
    const landmark = (properties: WorldInspectionRecord['properties']) => record({ category: 'landmark', properties, rings: building.rings });
    expect(describeInspection(landmark({ name: 'Katarina kyrka', kind: 'Church', height: 65, built: '1695' }), wall, world([]))).toEqual({
      title: 'Katarina kyrka', subtitle: 'Church by Götgatan',
      facts: [{ label: 'Built', value: '1695' }, { label: 'Height', value: '65 m' }],
    });
    expect(describeInspection(landmark({ height: 40 }), wall, world([label('Rådhuset', 'townhall', 25, 10)])).title).toBe('Rådhuset');
    expect(describeInspection(landmark({ height: 40 }), wall, null).title).toBe('Landmark');
  });

  it('gives a street its name, and a footpath only the street it runs by', () => {
    const named = describeInspection(record({ id: 'r1', category: 'road', properties: { kind: 'tertiary' } }), { x: 0, z: 0 }, world([]));
    expect(named).toEqual({
      title: 'Götgatan', subtitle: 'Through street',
      facts: [{ label: 'Width', value: '8.2 m' }, { label: 'Traffic', value: 'One way' }],
    });
    const foot = describeInspection(record({ id: 'r2', category: 'road', properties: { kind: 'path' } }), { x: 8, z: 0 }, world([]));
    expect(foot.title).toBe('Footpath');
    expect(foot.subtitle).toBe('By Götgatan');
  });

  it('says what street furniture is and where, by its own name where it has one', () => {
    const bin = record({ id: 'b', category: 'object', title: 'waste basket', properties: { kind: 'waste_basket' } });
    expect(describeInspection(bin, { x: 4, z: 0 }, world([]))).toEqual({ title: 'Waste basket', subtitle: 'By Götgatan', facts: [] });
    const art = record({ id: 'a', category: 'object', title: 'Kasper', properties: { kind: 'artwork', name: 'Kasper' } });
    expect(describeInspection(art, { x: 4, z: 0 }, world([]))).toMatchObject({ title: 'Kasper', subtitle: 'Artwork by Götgatan' });
  });

  it('answers without a world', () => {
    expect(describeInspection(record({}), wall, null).title).toBe('Building');
    expect(describeInspection(record({ category: 'water', properties: { kind: 'ocean' } }), wall, null).title).toBe('Sea');
  });
});

describe('recordOfRoadAt', () => {
  const surface = (layer: string) => record({ id: `road-surface:${layer}`, category: 'road', title: layer, properties: { kind: layer } });

  it('makes the merged street surface out to the way under the point, of the sort that was hit', () => {
    expect(recordOfRoadAt(surface('carriageway'), { x: 5, z: 0 }, roads).id).toBe('r1');
    expect(recordOfRoadAt(surface('paths'), { x: 3, z: 0 }, roads).id).toBe('r2');
  });

  it('leaves every other record as it is', () => {
    const own = record({ id: 'r1', category: 'road' });
    expect(recordOfRoadAt(own, { x: 8, z: 0 }, roads)).toBe(own);
  });
});
