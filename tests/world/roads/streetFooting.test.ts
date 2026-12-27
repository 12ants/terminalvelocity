import { describe, expect, it } from 'vitest';
import { crossingIslandFor, ISLAND_HEIGHT, islandSidewalkPieceJob } from '@/world/roads/crossingIslands';
import { buildSidewalkIndex, buildSidewalkPiece, KERB_HEIGHT, KERB_STONE_LIP, KERB_STONE_WIDTH } from '@/world/roads/sidewalks';
import { createStreetFooting, MAX_STREET_RISE, streetRise, type LaidTile } from '@/world/roads/streetFooting';
import { triangulateOnGround } from '@/world/roads/roadSurfaceMesh';
import { buildTerrainIndex, computeTerrainClearance, terrainReliefAtXZIndexed } from '@/world/terrain/terrain';
import type { Polygon } from '@/world/roads/polygonOps';
import type { WorldRoad } from '@/world/types';

const ROAD = 0.042;
const flat = buildTerrainIndex([]);
const rect = (minX: number, minZ: number, maxX: number, maxZ: number): Polygon => ({
  outer: [{ x: minX, z: maxZ }, { x: maxX, z: maxZ }, { x: maxX, z: minZ }, { x: minX, z: minZ }], holes: [],
});
/** A street 8 m wide along x through the tile at (column, row), its middle at z = 60. */
const tileAt = (column: number, row: number, height = ROAD): LaidTile => {
  const box = { minX: column * 128, minZ: row * 128, maxX: column * 128 + 128, maxZ: row * 128 + 128 };
  const street = rect(box.minX, box.minZ + 56, box.maxX, box.minZ + 64);
  return { box, surfaces: [triangulateOnGround([street], { heightAt: () => height, contoursIn: () => [] })] };
};
const paved = () => {
  const box = { minX: 0, minZ: 0, maxX: 128, maxZ: 128 };
  return buildSidewalkPiece([rect(10, 64, 118, 70)], [rect(0, 56, 128, 64)], {
    paving: { heightAt: () => ROAD + KERB_HEIGHT, contoursIn: () => [] }, roadAt: () => ROAD,
  }, box);
};

describe('the ground a street adds', () => {
  it('stands a wheel on the asphalt, on the kerb stone, on the paving, and on the bare ground past them', () => {
    const streets = createStreetFooting([tileAt(0, 0)]);
    const paving = buildSidewalkIndex([paved()]);
    const rise = (z: number) => streetRise(50, z, streets, paving, flat);
    expect(rise(60)).toBeCloseTo(ROAD, 6);
    expect(rise(64 + KERB_STONE_WIDTH / 2)).toBeCloseTo(ROAD + KERB_HEIGHT + KERB_STONE_LIP, 6);
    expect(rise(67)).toBeCloseTo(ROAD + KERB_HEIGHT, 6);
    expect(rise(75)).toBe(0);
  });

  it('answers in every tile, west and north of the origin too, and nowhere outside them', () => {
    const streets = createStreetFooting([tileAt(-1, -1, 0.03), tileAt(1, 0, 0.05)])!;
    expect(streets.topAt(-60, -68)).toBeCloseTo(0.03, 6);
    expect(streets.topAt(190, 60)).toBeCloseTo(0.05, 6);
    // A tile between them with no street, and one column past the last, which would wrap.
    expect(streets.topAt(60, 60)).toBeNull();
    expect(streets.topAt(256 + 10, -68)).toBeNull();
    expect(createStreetFooting([])).toBeNull();
  });

  it('is measured from the ground under the street, not from the plane', () => {
    const lawn = { id: 'wood', kind: 'wood', rings: [[{ x: 0, z: 0 }, { x: 128, z: 0 }, { x: 128, z: 128 }, { x: 0, z: 128 }]] };
    const relief = buildTerrainIndex(computeTerrainClearance([lawn]));
    const ground = terrainReliefAtXZIndexed(50, 60, relief);
    const streets = createStreetFooting([tileAt(0, 0, ground + 0.03)]);
    expect(ground).toBeGreaterThan(0);
    expect(streetRise(50, 60, streets, null, relief)).toBeCloseTo(0.03, 6);
  });

  it('takes a refuge island as ground and leaves a platform to its own solid', () => {
    const road: WorldRoad = { id: 'street', kind: 'secondary', width: 12, points: [{ x: 0, z: 60 }, { x: 128, z: 60 }] };
    const island = crossingIslandFor('island', road, 50, 60, 1, 0)!;
    const job = islandSidewalkPieceJob(island, () => ROAD);
    let step = job.next();
    while (!step.done) step = job.next();
    const top = buildSidewalkIndex([step.value!]);
    expect(streetRise(52.2, 60, null, top, flat)).toBeCloseTo(ROAD + ISLAND_HEIGHT, 6);
    const platform = buildSidewalkIndex([paved()], () => MAX_STREET_RISE);
    expect(streetRise(50, 67, null, platform, flat)).toBe(0);
  });
});
