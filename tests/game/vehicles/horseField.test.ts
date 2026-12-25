/** Where the horses are, over the shipped tiles of Djurgården: real fields, woods and roads. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OPENING_RIDE, START_LOCATION } from '@/game/config';
import { isSafeSpawnPoint } from '@/game/randomSpawn';
import { FIELD_CELL, gatherFieldsJob, horsesInCell, type FieldMap, type HorseSpot } from '@/game/vehicles/horseField';
import { lngLatToLocal, pointSegmentDistanceSquared } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { resetTileSource } from '@/world/providers/vectorTileSource';
import type { WorldData } from '@/world/types';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const REACH = 900;

describe('horses in the fields of Djurgården', () => {
  let data: WorldData;
  const middle = lngLatToLocal(START_LOCATION, OPENING_RIDE.horse);
  let spots: HorseSpot[];
  let cells = 0;

  beforeAll(async () => {
    resetTileSource();
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const file = input === '/worldcache/tiles/manifest.json' ? 'manifest.json'
        : /^\/worldcache\/tiles\/(\d+\/\d+\/\d+\.pbf)$/.exec(input)?.[1];
      if (!file) return { ok: true, status: 200, json: async () => ({ tiles: ['https://tiles.invalid/{z}/{x}/{y}.pbf'] }) };
      const bytes = readFileSync(resolve(rootDir, 'vendor/worldcache/tiles', file));
      return {
        ok: true, status: 200, json: async () => JSON.parse(bytes.toString('utf8')) as unknown,
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      };
    }));
    data = await createMapLibreProvider().load(OPENING_RIDE.horse, { buildings: 1000, terrain: 1000 }, new AbortController().signal, START_LOCATION);
    const map = gathered(middle.x, middle.z, REACH + 100);
    spots = [];
    for (let x = Math.floor((middle.x - REACH) / FIELD_CELL); x <= (middle.x + REACH) / FIELD_CELL; x += 1) {
      for (let z = Math.floor((middle.z - REACH) / FIELD_CELL); z <= (middle.z + REACH) / FIELD_CELL; z += 1) {
        cells += 1;
        spots.push(...horsesInCell(map, x, z));
      }
    }
  }, 60_000);
  afterAll(() => { vi.unstubAllGlobals(); resetTileSource(); });

  function gathered(x: number, z: number, reach: number): FieldMap {
    const job = gatherFieldsJob(data, x, z, reach);
    let step = job.next();
    while (!step.done) step = job.next();
    return step.value;
  }

  it('has a good number of them, some near where the bus sets the player down', () => {
    expect(spots.length).toBeGreaterThan(20);
    expect(spots.length).toBeLessThan(cells);
    expect(spots.filter((spot) => Math.hypot(spot.x - middle.x, spot.z - middle.z) < 120).length).toBeGreaterThan(3);
  });

  it('stands every one on open ground, off the roads and out of the water and the houses', () => {
    for (const spot of spots) {
      expect(isSafeSpawnPoint(spot, data), spot.key).toBe(true);
      // One assertion a horse: one a road segment is some millions of them.
      const on = data.roads.find((road) => road.structure !== 'tunnel' && road.points.some((point, index) => index > 0
        && pointSegmentDistanceSquared(spot.x, spot.z, road.points[index - 1], point) <= (road.width / 2) ** 2));
      expect(on?.kind, spot.key).toBeUndefined();
    }
  });

  it('is the same field however it is come to', () => {
    const [cellX, cellZ] = spots[0].key.split(',').map(Number);
    const other = gathered((cellX + 1) * FIELD_CELL, cellZ * FIELD_CELL, FIELD_CELL * 2);
    expect(horsesInCell(other, cellX, cellZ)[0]).toEqual(spots[0]);
  });
});
