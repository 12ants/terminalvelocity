/** The GPS at Kaknästornet: where it lies, checked against the shipped tiles as the phone is. */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { START_LOCATION } from '@/game/config';
import { KAKNASTORNET } from '@/game/lookFor';
import { GPS_FOUND_FLAG, GPS_PICKUP_LOCATION } from '@/game/quests/gpsPickup';
import { resolveGuideRoute } from '@/game/vehicles/busCorridor';
import { isSafeSpawnPoint } from '@/game/randomSpawn';
import { lngLatToLocal } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { resetTileSource } from '@/world/providers/vectorTileSource';
import type { WorldData } from '@/world/types';
import openingProject from '@/story/projects/terminalvelocity-opening.json';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const TILE_INDEX_URL = 'https://tiles.openfreemap.org/planet';
const NETWORK_TEMPLATE = 'https://tiles.invalid/{z}/{x}/{y}.pbf';

describe('the GPS at Kaknästornet, on the shipped tiles', () => {
  let data: WorldData;

  beforeAll(async () => {
    resetTileSource();
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      if (input === TILE_INDEX_URL) return { ok: true, status: 200, json: async () => ({ tiles: [NETWORK_TEMPLATE] }) };
      const local = /^\/worldcache\/tiles\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(input);
      if (local) {
        const bytes = readFileSync(resolve(rootDir, 'vendor/worldcache/tiles', local[1], local[2], `${local[3]}.pbf`));
        const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        return { ok: true, status: 200, arrayBuffer: async () => body };
      }
      return { ok: false, status: 404 };
    }));
    data = await createMapLibreProvider().load(
      GPS_PICKUP_LOCATION, { buildings: 300, terrain: 300 }, new AbortController().signal, START_LOCATION,
    );
  }, 30_000);

  afterAll(() => {
    vi.unstubAllGlobals();
    resetTileSource();
  });

  it('lies on open paving, clear of the tower and every wall for four metres', () => {
    const gps = lngLatToLocal(START_LOCATION, GPS_PICKUP_LOCATION);
    for (let step = 0; step < 16; step += 1) {
      const angle = (step / 16) * Math.PI * 2;
      for (const radius of [0, 1, 2, 3, 4]) {
        const point = { x: gps.x + Math.cos(angle) * radius, z: gps.z + Math.sin(angle) * radius };
        expect(isSafeSpawnPoint(point, data), `${radius}m at ${step}/16`).toBe(true);
      }
    }
  });

  it('can be led away from by the streets, though the tower\'s own drive joins none of them', async () => {
    const sergel = { lng: 18.0645, lat: 59.3325 };
    const found = await resolveGuideRoute(GPS_PICKUP_LOCATION, sergel, new AbortController().signal);
    if (!found.ok) throw new Error(found.reason);
    const from = lngLatToLocal(START_LOCATION, GPS_PICKUP_LOCATION);
    const to = lngLatToLocal(START_LOCATION, sergel);
    expect(Math.hypot(found.path[0].x - from.x, found.path[0].z - from.z)).toBeLessThan(250);
    expect(Math.hypot(found.path.at(-1)!.x - to.x, found.path.at(-1)!.z - to.z)).toBeLessThan(80);
    expect(found.lengthMeters).toBeGreaterThan(3500);
    expect(found.lengthMeters).toBeLessThan(5500);
  }, 30_000);

  it('lies where the driver sends the player, and is a flag the opening project declares', () => {
    expect(KAKNASTORNET).toMatchObject(GPS_PICKUP_LOCATION);
    expect(openingProject.flags).toContain(GPS_FOUND_FLAG);
  });
});
