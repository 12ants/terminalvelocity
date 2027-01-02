/**
 * Auto drive's ways over the shipped tiles, planned as the game plans them. What went wrong
 * before 2026-12-28 was in the map and not in the rules, so a synthetic graph shows none of
 * it: side streets that share no point with the street they meet, bridges joined to what is
 * under them, and ways that lie outside the strip of map between the two picks.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WORLD_ORIGIN } from '@/game/worldOrigin';
import { resolveDriveRoute } from '@/game/vehicles/busCorridor';
import { lngLatToLocal, pointSegmentDistanceSquared } from '@/world/geo';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { resetTileSource } from '@/world/providers/vectorTileSource';
import { isBusDrivableKind, PIER_KIND } from '@/world/roads/roadStyle';
import { isSurfaceVisible } from '@/world/roads/surfaceVisibility';
import { createSpatialGrid } from '@/world/spatialGrid';
import type { LngLat, LocalPoint, WorldDataProvider, WorldRoad } from '@/world/types';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** What the line crosses, metres: off every drawn street, against a one-way one, and on the
 * oncoming side of a two-way one. */
function measure(path: LocalPoint[], roads: WorldRoad[]) {
  const segments = roads
    .filter((road) => isBusDrivableKind(road.kind) && road.kind !== PIER_KIND && isSurfaceVisible(road))
    .flatMap((road) => road.points.slice(1).map((b, index) => ({ a: road.points[index], b, half: road.width / 2, oneway: road.oneway })));
  const grid = createSpatialGrid(segments, ({ a, b, half }) => ({
    minX: Math.min(a.x, b.x) - half, maxX: Math.max(a.x, b.x) + half, minZ: Math.min(a.z, b.z) - half, maxZ: Math.max(a.z, b.z) + half,
  }), { cellMeters: 25 });
  const metres = { offRoad: 0, wrongWay: 0, oncoming: 0 };
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1];
    const to = path[index];
    const step = Math.hypot(to.x - from.x, to.z - from.z);
    let road = false;
    let allowed = false;
    let oneway = false;
    grid.forEachNear({ minX: to.x, maxX: to.x, minZ: to.z, maxZ: to.z }, ({ a, b, half, oneway: way }) => {
      if (pointSegmentDistanceSquared(to.x, to.z, a, b) > half * half) return;
      road = true;
      const [dx, dz] = [b.x - a.x, b.z - a.z];
      const length = Math.hypot(dx, dz) || 1;
      const cosine = (dx * (to.x - from.x) + dz * (to.z - from.z)) / (length * (step || 1));
      // Metres to the left of its centreline, seen the way the line runs.
      const left = (((to.x - a.x) * dz - (to.z - a.z) * dx) / length) * Math.sign(cosine);
      if (Math.abs(cosine) < 0.8 || (way ? Math.sign(cosine) === way : left < 0.3)) allowed = true;
      else if (way) oneway = true;
    });
    if (!road) metres.offRoad += step;
    else if (!allowed) metres[oneway ? 'wrongWay' : 'oncoming'] += step;
  }
  return metres;
}

const DRIVES: Array<{ label: string; from: LngLat; to: LngLat; longest: number }> = [
  { label: 'across Östermalm', from: { lng: 18.0964, lat: 59.3271 }, to: { lng: 18.0681, lat: 59.3325 }, longest: 2_600 },
  { label: 'from Hammarby to Södermalm', from: { lng: 18.1121, lat: 59.3098 }, to: { lng: 18.0754, lat: 59.32 }, longest: 5_000 },
  { label: 'through the south of town', from: { lng: 18.0565, lat: 59.2958 }, to: { lng: 18.0306, lat: 59.3125 }, longest: 5_000 },
  // Over the water, and so round by the bridges in town, outside the strip between the two.
  { label: 'from Djurgården to Nacka', from: { lng: 18.1466, lat: 59.3228 }, to: { lng: 18.1329, lat: 59.3068 }, longest: 13_000 },
];

describe('auto drive over the shipped tiles', () => {
  let roads: WorldRoad[] = [];
  const real = createMapLibreProvider();
  const provider: WorldDataProvider = {
    source: 'maplibre',
    async load(...asked) {
      const data = await real.load(...asked);
      roads = data.roads;
      return data;
    },
  };

  beforeAll(() => {
    resetTileSource();
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
      const tile = /\/(\d+)\/(\d+)\/(\d+)\.pbf/.exec(String(input instanceof Request ? input.url : input));
      if (!tile) return Response.json({ tiles: ['https://tiles.invalid/{z}/{x}/{y}.pbf'] });
      try {
        return new Response(readFileSync(resolve(rootDir, `vendor/worldcache/tiles/${tile[1]}/${tile[2]}/${tile[3]}.pbf`)));
      } catch {
        return new Response(null, { status: 404 });
      }
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    resetTileSource();
  });

  it.each(DRIVES)('$label: a way there, in its own lane, with the traffic', async ({ from, to, longest }) => {
    const route = await resolveDriveRoute(from, to, new AbortController().signal, provider);
    if (!route.ok) throw new Error(route.reason);
    const end = route.path[route.path.length - 1];
    const goal = lngLatToLocal(WORLD_ORIGIN, to);
    expect(Math.hypot(end.x - goal.x, end.z - goal.z)).toBeLessThan(40);
    expect(route.lengthMeters).toBeLessThan(longest);
    // From the lane on: the bit from the pick to the street is over open ground.
    const first = Math.hypot(route.path[1].x - route.path[0].x, route.path[1].z - route.path[0].z) > 3 ? 1 : 0;
    const { offRoad, wrongWay, oncoming } = measure(route.path.slice(first), roads);
    const share = (metres: number) => metres / route.lengthMeters;
    // 0.03, 0.03 and 0.16 over sixty random drives before.
    expect({ label: 'off', share: share(offRoad), ok: share(offRoad) < 0.01 }).toMatchObject({ ok: true });
    expect({ label: 'wrong way', share: share(wrongWay), ok: share(wrongWay) < 0.13 }).toMatchObject({ ok: true });
    expect({ label: 'oncoming', share: share(oncoming), ok: share(oncoming) < 0.02 }).toMatchObject({ ok: true });
  }, 30_000);
});
