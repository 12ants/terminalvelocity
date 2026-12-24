import { describe, expect, it } from 'vitest';
import {
  applyWorldGeneration, buildingRank, DEFAULT_WORLD_GENERATION, normalizeWorldGeneration, roadIsLaid,
  type WorldGeneration,
} from '@/world/worldGeneration';
import { polygonArea } from '@/world/orientedRect';
import type { WorldArea, WorldBuilding, WorldData, WorldObject, WorldRoad } from '@/world/types';

const square = (x: number, z: number, size: number) => [
  { x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size },
];

const building = (id: string, size: number, height = 12, levels?: number): WorldBuilding => ({
  id, height, rings: [square(0, 0, size)], properties: {}, ...(levels ? { appearance: { levels } } : {}),
});

const road = (id: string, kind: string, width = 8): WorldRoad => ({ id, kind, width, points: [{ x: 0, z: 0 }, { x: 50, z: 0 }] });

function world(parts: Partial<WorldData> = {}): WorldData {
  return { buildings: [], roads: [], parks: [], water: [], labels: [], objects: [], ...parts } as WorldData;
}

const generate = (data: WorldData, patch: Partial<WorldGeneration>) => applyWorldGeneration(data, { ...DEFAULT_WORLD_GENERATION, ...patch });

/** A city's worth of footprints, 30 to 2000 square metres spread as the shipped areas'
 * are: a median of about 245, a few warehouses, a lot of sheds and houses. */
const CITY = Array.from({ length: 2000 }, (_, index) => building(`b${index}`, Math.sqrt(30 * (2000 / 30) ** ((index * 7919 % 2000) / 2000))));

describe('applyWorldGeneration', () => {
  it('hands the map back untouched, the same object, where nothing is left out', () => {
    const data = world({ buildings: CITY.slice(0, 5), roads: [road('r', 'path'), { ...road('t', 'primary'), structure: 'tunnel' }] });
    expect(generate(data, { roads: 'all', tunnels: true })).toBe(data);
    const streets = world({ buildings: CITY.slice(0, 5), roads: [road('r', 'residential')] });
    expect(applyWorldGeneration(streets, DEFAULT_WORLD_GENERATION)).toBe(streets);
  });

  it('leaves the walking paths out by default, and the buildings and their indexes alone', () => {
    const data = world({ buildings: CITY.slice(0, 5), roads: [road('street', 'residential'), road('walk', 'footway'), road('square', 'pedestrian')] });
    const generated = applyWorldGeneration(data, DEFAULT_WORLD_GENERATION);
    expect(generated.roads.map(({ id }) => id)).toEqual(['street', 'square']);
    expect(generated.buildings).toBe(data.buildings);
  });

  it('still hands on the walks it leaves undrawn, for the crossings people walk over', () => {
    const data = world({ roads: [road('street', 'residential'), road('walk', 'footway'), road('track', 'track')] });
    expect(applyWorldGeneration(data, DEFAULT_WORLD_GENERATION).hiddenWalks?.map(({ id }) => id)).toEqual(['walk']);
    expect(generate(data, { roads: 'all' }).hiddenWalks).toBeUndefined();
  });

  it('leaves the road and rail tunnels out by default, but for the archways into courtyards', () => {
    const tunnel = (id: string, kind: string, x = 0): WorldRoad => ({
      id, kind, width: 8, structure: 'tunnel', points: [{ x, z: 5 }, { x: x + 20, z: 5 }],
    });
    const rail = (id: string, structure?: 'tunnel') => ({ id, kind: 'subway', points: [{ x: 0, z: 0 }, { x: 90, z: 0 }], ...(structure ? { structure } : {}) });
    const data = world({
      buildings: [building('block', 20)],
      roads: [road('street', 'residential'), tunnel('archway', 'service'), tunnel('underpass', 'service', 200), tunnel('motorway', 'motorway')],
      railways: [rail('open'), rail('under', 'tunnel')] as WorldData['railways'],
    });
    const generated = applyWorldGeneration(data, DEFAULT_WORLD_GENERATION);
    expect(generated.roads.map(({ id }) => id)).toEqual(['street', 'archway']);
    expect(generated.railways?.map(({ id }) => id)).toEqual(['open']);
    expect(generate(data, { tunnels: true })).toBe(data);
  });

  it('lays no cycleways by default, and every one with Cycle paths on', () => {
    const data = world({ roads: [road('street', 'residential'), road('bike', 'cycleway'), road('walk', 'footway')] });
    expect(applyWorldGeneration(data, DEFAULT_WORLD_GENERATION).roads.map(({ id }) => id)).toEqual(['street']);
    expect(generate(data, { roads: 'all' }).roads.map(({ id }) => id)).toEqual(['street', 'walk']);
    expect(generate(data, { roads: 'all', cycleways: true })).toBe(data);
    expect(roadIsLaid('cycleway', 'all', false)).toBe(false);
    expect(roadIsLaid('cycleway', 'all', true)).toBe(true);
  });

  it('reads a stored setting from before Cycle paths as off', () => {
    expect(normalizeWorldGeneration({ buildings: 1 }).cycleways).toBe(false);
    expect(normalizeWorldGeneration({ cycleways: true }).cycleways).toBe(true);
  });

  it('keeps about the share of buildings asked for, the smallest going first, and only adds as the share grows', () => {
    const data = world({ buildings: CITY });
    expect(generate(data, { buildings: 0 }).buildings).toEqual([]);
    const quarter = generate(data, { buildings: 0.25 }).buildings;
    const half = generate(data, { buildings: 0.5 }).buildings;
    expect(half.length / CITY.length).toBeGreaterThan(0.4);
    expect(half.length / CITY.length).toBeLessThan(0.6);
    const kept = new Set(half.map(({ id }) => id));
    expect(quarter.every(({ id }) => kept.has(id))).toBe(true);
    const meanArea = (list: WorldBuilding[]) => list.reduce((sum, entry) => sum + polygonArea(entry.rings[0]), 0) / list.length;
    const dropped = CITY.filter(({ id }) => !kept.has(id));
    expect(meanArea(half)).toBeGreaterThan(meanArea(dropped) * 1.5);
    // The same id ranks the same on every snapshot it is in.
    expect(buildingRank(building('b7', 12))).toBe(buildingRank(building('b7', 12)));
  });

  it('scales heights and storeys together, never below a storey', () => {
    const [taller] = generate(world({ buildings: [building('a', 10, 20, 6)] }), { buildingHeight: 1.5 }).buildings;
    expect(taller.height).toBe(30);
    expect(taller.appearance?.levels).toBe(9);
    const [lower] = generate(world({ buildings: [building('b', 10, 4)] }), { buildingHeight: 0.5 }).buildings;
    expect(lower.height).toBe(3);
  });

  it('lays every road, all but the paths, or only the main roads, and keeps piers under all three', () => {
    const roads = ['motorway', 'primary_construction', 'tertiary', 'minor', 'service', 'path', 'track', 'pier'].map((kind) => road(kind, kind));
    const kinds = (network: WorldGeneration['roads']) => generate(world({ roads }), { roads: network }).roads.map(({ kind }) => kind);
    expect(kinds('all')).toHaveLength(roads.length);
    expect(kinds('streets')).toEqual(['motorway', 'primary_construction', 'tertiary', 'minor', 'service', 'pier']);
    expect(kinds('main')).toEqual(['motorway', 'primary_construction', 'tertiary', 'pier']);
    expect(roadIsLaid('path', 'streets')).toBe(false);
  });

  it('widens or narrows every road by the same factor', () => {
    const [wide] = generate(world({ roads: [road('r', 'primary', 8.8)] }), { roadWidth: 1.25 }).roads;
    expect(wide.width).toBeCloseTo(11);
  });

  it('thins or thickens the trees of the land use, and leaves the surveyed trees standing or gone', () => {
    const parks: WorldArea[] = [
      { id: 'wood', kind: 'forest', rings: [square(0, 0, 100)] },
      { id: 'park', kind: 'park', rings: [square(200, 0, 100)], treeDensity: 1.5 },
    ];
    const objects: WorldObject[] = [
      ...Array.from({ length: 200 }, (_, index): WorldObject => ({ id: `tree${index}`, kind: 'tree', point: { x: index, z: 0 }, properties: {} })),
      { id: 'door', kind: 'entrance', point: { x: 0, z: 0 }, properties: {} },
    ];
    const data = world({ parks, objects });
    expect(generate(data, { trees: 1.6 }).parks.map((area) => area.treeDensity)).toEqual([1.6, 2]);
    const none = generate(data, { trees: 0 });
    expect(none.parks.map((area) => area.treeDensity)).toEqual([0, 0]);
    expect(none.objects.map(({ id }) => id)).toEqual(['door']);
    const few = generate(data, { trees: 0.5 }).objects.filter(({ kind }) => kind === 'tree').length;
    expect(few).toBeGreaterThan(70);
    expect(few).toBeLessThan(130);
  });
});

describe('normalizeWorldGeneration', () => {
  it('keeps what is in range, clamps what is not, and falls back on what is not a setting', () => {
    expect(normalizeWorldGeneration(undefined)).toEqual(DEFAULT_WORLD_GENERATION);
    expect(normalizeWorldGeneration({ buildings: 0.5, buildingHeight: 9, roads: 'main', roadWidth: 'wide', trees: -1 })).toEqual({
      buildings: 0.5, buildingHeight: 2, roads: 'main', roadWidth: 1, trees: 0, cycleways: false, tunnels: false,
    });
    expect(normalizeWorldGeneration({ roads: 'motorways' }).roads).toBe('streets');
  });
});
