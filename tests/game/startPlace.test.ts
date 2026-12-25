/** Where the title opens, checked against the shipped tiles as the opening ride's start is. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OPENING_RIDE, START_LOCATION, START_PLACE, START_PLACE_NAME, TELEPORT_LOCATIONS } from '@/game/config';
import { isSafeSpawnPoint } from '@/game/randomSpawn';
import { lngLatToLocal, ringCentroid } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { resetTileSource } from '@/world/providers/vectorTileSource';
import type { WorldData } from '@/world/types';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

describe('the start on Djurgården, on the shipped tiles', () => {
  const start = lngLatToLocal(START_LOCATION, START_PLACE);
  let data: WorldData;

  beforeAll(async () => {
    resetTileSource();
    // The shipped tiles and nothing else: a tile missing here is one a player would wait for.
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const local = /^\/worldcache\/tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(input);
      if (!local) return { ok: false, status: 404 };
      const bytes = readFileSync(resolve(rootDir, 'vendor/worldcache/tiles', local[1], local[2], `${local[3]}.pbf`));
      const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      return { ok: true, status: 200, arrayBuffer: async () => body };
    }));
    data = await createMapLibreProvider().load(
      START_PLACE, { buildings: 600, terrain: 600 }, new AbortController().signal, START_LOCATION,
    );
  }, 30_000);

  afterAll(() => {
    vi.unstubAllGlobals();
    resetTileSource();
  });

  it('is sparse: a handful of buildings within 200m, none close, and few within 450m', () => {
    const away = data.buildings.map(({ rings }) => {
      const centre = ringCentroid(rings[0]);
      return Math.hypot(centre.x - start.x, centre.z - start.z);
    });
    expect(Math.min(...away)).toBeGreaterThan(60);
    expect(away.filter((distance) => distance < 200).length).toBeLessThan(6);
    expect(away.filter((distance) => distance < 450).length).toBeLessThan(30);
  });

  it('stands on dry open ground, with room round it', () => {
    for (let step = 0; step < 16; step += 1) {
      const angle = (step / 16) * Math.PI * 2;
      for (const radius of [0, 4, 8]) {
        expect(isSafeSpawnPoint({ x: start.x + Math.cos(angle) * radius, z: start.z + Math.sin(angle) * radius }, data)).toBe(true);
      }
    }
  });

  it('has a road to drive off on close by', () => {
    const nearest = Math.min(...data.roads.flatMap((road) => road.points.map((point) => Math.hypot(point.x - start.x, point.z - start.z))));
    expect(nearest).toBeLessThan(60);
  });

  it('is the map\'s own Djurgården, so that both load the one precomputed area', () => {
    expect(TELEPORT_LOCATIONS.find((place) => place.label === START_PLACE_NAME)).toMatchObject(START_PLACE);
  });

  it('is where NEW GAME\'s bus leaves from, so that it plays in the world behind the title', () => {
    expect(OPENING_RIDE.from).toBe(START_PLACE);
  });
});
