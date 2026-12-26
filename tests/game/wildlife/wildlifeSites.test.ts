/** Where the animals are, over the shipped tiles of Djurgården: real woods, lawns and shores. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { START_LOCATION, START_PLACE } from '@/game/config';
import { deerInCell, foxInCell, gatherWildsJob, gullsInCell, WILD_CELL, type GullSpot, type WildMap, type WildSpot } from '@/game/wildlife/wildlifeSites';
import { lngLatToLocal } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { resetTileSource } from '@/world/providers/vectorTileSource';
import type { WorldData } from '@/world/types';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const REACH = 900;

describe('the animals of Djurgården', () => {
  const middle = lngLatToLocal(START_LOCATION, START_PLACE);
  let map: WildMap;
  let data: WorldData;
  const found = { deer: [] as WildSpot[], fox: [] as WildSpot[], gull: [] as GullSpot[] };

  const gathered = (x: number, z: number, reach: number) => {
    const job = gatherWildsJob(data, x, z, reach);
    let step = job.next();
    while (!step.done) step = job.next();
    return step.value;
  };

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
    data = await createMapLibreProvider().load(START_PLACE, { buildings: 1100, terrain: 1100 }, new AbortController().signal, START_LOCATION);
    map = gathered(middle.x, middle.z, REACH + 200);
    for (let x = Math.floor((middle.x - REACH) / WILD_CELL); x <= (middle.x + REACH) / WILD_CELL; x += 1) {
      for (let z = Math.floor((middle.z - REACH) / WILD_CELL); z <= (middle.z + REACH) / WILD_CELL; z += 1) {
        found.deer.push(...deerInCell(map, x, z));
        found.fox.push(...foxInCell(map, x, z));
        found.gull.push(...gullsInCell(map, x, z));
      }
    }
  }, 60_000);
  afterAll(() => { vi.unstubAllGlobals(); resetTileSource(); });

  it('has some of each', () => {
    expect(found.deer.length).toBeGreaterThan(10);
    expect(found.fox.length).toBeGreaterThan(10);
    expect(found.gull.length).toBeGreaterThan(30);
  });

  it('puts deer on open grass near trees', () => {
    for (const { x, z } of found.deer) expect(map.green(x, z)).toBe(true);
  });

  it('puts no fox in the water or a house', () => {
    for (const { x, z } of found.fox) expect(map.water(x, z) || map.built(x, z)).toBe(false);
  });

  it('floats gulls on the water and stands the rest on the shore', () => {
    expect(found.gull.some(({ ashore }) => ashore)).toBe(true);
    for (const { x, z, ashore } of found.gull) {
      expect(map.water(x, z)).toBe(!ashore);
      expect(map.built(x, z)).toBe(false);
    }
  });

  it('finds the same animals however it is come to', () => {
    const { x, z } = found.deer[0];
    const cellX = Math.floor(x / WILD_CELL);
    const cellZ = Math.floor(z / WILD_CELL);
    const nearby = gathered(x + 100, z - 60, 400);
    expect(deerInCell(nearby, cellX, cellZ)).toEqual(deerInCell(map, cellX, cellZ));
  });
});
