import { describe, expect, it } from 'vitest';

import {
  cachedTileShapes,
  createSurfaceTileCache,
  planRoadSurface,
  planTileSidewalk,
  tileKerbDrops,
  type RoadSurfacePlan,
  type SurfaceWay,
} from '@/world/roads/roadSurface';
import {
  bakeLanduseLevels,
  bakeTile,
  doorPavingKey,
  mergeSurfaceBakes,
  openSurfaceBake,
  type DoorPavingInputs,
  type SurfaceBakeFile,
} from '@/world/roads/surfaceBake';
import type { WorldArea, WorldData } from '@/world/types';

const street = (x: number): SurfaceWay => ({ points: [{ x, z: -150 }, { x: x + 7.123, z: 150 }], halfWidth: 3.5, layer: 'carriageway', pavement: 2.5 });
const WAYS: SurfaceWay[] = [
  street(0),
  { points: [{ x: -150, z: 3 }, { x: 150, z: 11 }], halfWidth: 4, layer: 'carriageway', pavement: 2.5 },
  { points: [{ x: -40, z: -60 }, { x: 60, z: -50 }], halfWidth: 1, layer: 'gravel', pavement: 0 },
];

const EMPTY: SurfaceBakeFile = { tiles: [], doorPaving: { ways: [], plans: [] }, landuse: null };

/** As it goes to the browser: through JSON. */
function shipped(ways: readonly SurfaceWay[]): SurfaceBakeFile {
  const cache = createSurfaceTileCache();
  planRoadSurface(ways, { cache });
  const tiles = [...cachedTileShapes(cache)].map(({ key, signature, shapes, sidewalk, drops }) => bakeTile(key, signature, shapes, sidewalk, drops));
  return JSON.parse(JSON.stringify({ ...EMPTY, tiles })) as SurfaceBakeFile;
}

const drawn = (plan: RoadSurfacePlan) => plan.tiles.map((tile) => ({
  box: tile.box, carriageway: tile.carriageway, cobble: tile.cobble, gravel: tile.gravel, drops: tileKerbDrops(tile), sidewalk: planTileSidewalk(tile),
}));

describe('road surface tiles planned at deploy', () => {
  it('are the tiles planned live, point for point', () => {
    const bake = openSurfaceBake(shipped(WAYS));
    let taken = 0;
    const plan = planRoadSurface(WAYS, {
      cache: createSurfaceTileCache(),
      bake: { ...bake, tile: (key, signature) => { const tile = bake.tile(key, signature); if (tile) taken += 1; return tile; } },
    });
    expect(taken).toBeGreaterThan(4);
    expect(drawn(plan)).toEqual(drawn(planRoadSurface(WAYS)));
  });

  it('are planned live where the ways are not the ones baked', () => {
    const moved = [street(1), ...WAYS.slice(1)];
    const plan = planRoadSurface(moved, { cache: createSurfaceTileCache(), bake: openSurfaceBake(shipped(WAYS)) });
    expect(drawn(plan)).toEqual(drawn(planRoadSurface(moved)));
  });

  it('refuse an outline that would not come back as it left', () => {
    const third = { outer: [{ x: 1 / 3, z: 0 }], holes: [] };
    expect(() => bakeTile('0,0', 1, { carriageway: [third], cobble: [], gravel: [] }, [], [])).toThrow('whole centimetres');
  });
});

describe('several builds in one bake', () => {
  it('keeps each build\'s tiles and door paving, and what they share once', () => {
    const [a, b, c] = WAYS;
    const build = (signature: number, key: string, ways: SurfaceWay[]): SurfaceBakeFile => ({
      ...EMPTY,
      tiles: [bakeTile('0,0', signature, { carriageway: [], cobble: [], gravel: [] }, [], []), bakeTile('1,0', 7, { carriageway: [], cobble: [], gravel: [] }, [], [])],
      doorPaving: { ways, plans: [{ key, ways: ways.map((_, index) => index) }] },
    });
    const merged = mergeSurfaceBakes([build(1, 'near', [a, b]), build(2, 'far', [c, a, b])]);
    expect(merged.tiles).toHaveLength(3);
    expect(merged.doorPaving.ways).toHaveLength(3);
    const bake = openSurfaceBake(merged);
    expect(bake.tile('0,0', 1)).not.toBeNull();
    expect(bake.tile('0,0', 2)).not.toBeNull();
    expect(bake.tile('0,0', 3)).toBeNull();
    expect(bake.doorPaving('near')).toEqual([a, b]);
    expect(bake.doorPaving('far')).toEqual([c, a, b]);
    expect(bake.doorPaving('other')).toBeNull();
  });
});

const area = (id: string): WorldArea => ({ id, kind: 'park', rings: [[{ x: 0, z: 0 }, { x: 9, z: 0 }, { x: 9, z: 9 }]] });
const world = (areaId?: string): WorldData => ({
  source: 'maplibre', ...(areaId ? { areaId } : {}), roads: [], buildings: [], water: [], parks: [area('a'), area('b')], labels: [], objects: [],
});

describe('landuse levels planned at deploy', () => {
  it('number the same area\'s polygons and no other\'s', () => {
    const data = world('nacka.1');
    const levels = new Map([[data.parks[1], 2]]);
    const bake = openSurfaceBake({ ...EMPTY, landuse: bakeLanduseLevels(data, levels) });
    const again = world('nacka.1');
    expect(bake.landuseLevels(again)).toEqual(new Map([[again.parks[1], 2]]));
    expect(bake.landuseLevels(world('nacka.2'))).toBeNull();
    expect(bake.landuseLevels(world())).toBeNull();
    expect(bakeLanduseLevels(world(), levels)).toBeNull();
  });
});

describe('doorPavingKey', () => {
  const elevation = { minX: 0, minZ: 0, cellSize: 64, columns: 2, rows: 1, heights: new Float32Array([1, 2]) } as WorldData['elevation'];
  const inputs = (): DoorPavingInputs => ({
    data: { ...world('nacka.1'), elevation },
    ways: WAYS,
    focus: { x: 0, z: 0, radius: 920 },
    profiles: new Map([['r1', { samples: [{ distanceAlong: 0, height: 1, grade: 1 }] }]]),
    settings: [true, { relief: 0 }],
  });

  it('changes with everything the paving is worked out from', () => {
    const key = doorPavingKey(inputs());
    expect(doorPavingKey(inputs())).toBe(key);
    const changed: Array<Partial<DoorPavingInputs>> = [
      { data: { ...world('nacka.2'), elevation } },
      { data: world('nacka.1') },
      { data: { ...world('nacka.1'), elevation: { ...elevation!, heights: new Float32Array([1, 2.001]) } } },
      { ways: WAYS.slice(1) },
      { ways: [{ ...WAYS[0], layer: 'cobble' }, ...WAYS.slice(1)] },
      { focus: { x: 0, z: 0, radius: 860 } },
      { profiles: new Map([['r1', { samples: [{ distanceAlong: 0, height: 1.5, grade: 1 }] }]]) },
      { profiles: new Map([['r1', { tunnel: 'tube', samples: [{ distanceAlong: 0, height: 1, grade: 1 }] }]]) },
      { settings: [false, { relief: 0 }] },
    ];
    for (const change of changed) expect(doorPavingKey({ ...inputs(), ...change })).not.toBe(key);
  });

  it('is none for a snapshot that is no shipped area', () => {
    expect(doorPavingKey({ ...inputs(), data: world() })).toBeNull();
  });
});
