/**
 * The automatic speed test's stretches, routed as the game routes them over the shipped
 * tiles: a stretch with no way through it, or one the car is done with before the recording
 * is, would be measured standing still.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SPEED_TEST_LEG_SECONDS, SPEED_TEST_LEGS } from '@/game/speedTestRun';
import { WORLD_ORIGIN } from '@/game/worldOrigin';
import { resolveDriveRoute } from '@/game/vehicles/busCorridor';
import { lngLatToLocal } from '@/world/geo';
import { resetTileSource } from '@/world/providers/vectorTileSource';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** Auto drive's own top speed on a road, m/s (autoDrive.ts). */
const CRUISE = 14;

describe('the automatic speed test’s stretches', () => {
  beforeAll(() => {
    resetTileSource();
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      const tile = /\/(\d+)\/(\d+)\/(\d+)\.pbf/.exec(url);
      if (!tile) return Response.json({ tiles: ['https://tiles.invalid/{z}/{x}/{y}.pbf'] });
      return new Response(readFileSync(resolve(rootDir, `vendor/worldcache/tiles/${tile[1]}/${tile[2]}/${tile[3]}.pbf`)));
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    resetTileSource();
  });

  it.each(SPEED_TEST_LEGS)('$label has a road longer than its recording', async ({ from, to }) => {
    const route = await resolveDriveRoute(from, to, new AbortController().signal);
    if (!route.ok) throw new Error(route.reason);
    const start = lngLatToLocal(WORLD_ORIGIN, from);
    expect(Math.hypot(route.path[0].x - start.x, route.path[0].z - start.z)).toBeLessThan(60);
    expect(route.lengthMeters).toBeGreaterThan(CRUISE * SPEED_TEST_LEG_SECONDS);
    expect(route.lengthMeters).toBeLessThan(3_000);
  });
});
