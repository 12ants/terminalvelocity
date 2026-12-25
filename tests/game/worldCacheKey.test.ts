import { describe, expect, it } from 'vitest';
import { BUS_CORRIDOR_PAD_METERS, worldCacheKey } from '@/game/terminalVelocityRuntime';
import { OPENING_RIDE, ROUTE_CORRIDOR_PAD_METERS, START_LOCATION, TELEPORT_LOCATIONS, WORLD_DATA_RADIUS } from '@/game/config';
import { RESTREAM_COVERAGE_SAFE } from '@/game/streamRestream';
import { originFor } from '@/game/worldOrigin';
import { lngLatToLocal, localToLngLat } from '@/world/geo';

// Mirrors worldCacheKey's own grid, not a plain decimal round — a raw `.toFixed(3)`
// only coincidentally matches the quantized value for some coordinates and silently
// diverges for others (WORLD_CACHE_GRID_DEGREES is 0.002, not 0.001).
const WORLD_CACHE_GRID_DEGREES = 0.002;
const quantize = (value: number) =>
  (Math.round(value / WORLD_CACHE_GRID_DEGREES) * WORLD_CACHE_GRID_DEGREES).toFixed(3);

describe('worldCacheKey', () => {
  it('quantizes a radial centre onto the cache grid', () => {
    const key = worldCacheKey('maplibre', START_LOCATION);
    expect(key).toBe(
      `maplibre:${quantize(START_LOCATION.lng)}:${quantize(START_LOCATION.lat)}:` +
      `${WORLD_DATA_RADIUS.buildings}:${WORLD_DATA_RADIUS.terrain}`,
    );
  });

  it('is stable for two centres that quantize to the same grid cell', () => {
    const a = worldCacheKey('maplibre', START_LOCATION);
    const b = worldCacheKey('maplibre', { lng: START_LOCATION.lng + 0.0001, lat: START_LOCATION.lat });
    expect(a).toBe(b);
  });

  it('includes a distinct corridor suffix', () => {
    const key = worldCacheKey('maplibre', OPENING_RIDE.from, {
      from: OPENING_RIDE.from,
      to: OPENING_RIDE.to,
      padMeters: BUS_CORRIDOR_PAD_METERS,
    });
    expect(key).toContain(':corridor:');
    expect(key).not.toBe(worldCacheKey('maplibre', OPENING_RIDE.from));
  });

  it('fetches the route ahead at the width the tile cache was prefetched at', () => {
    expect(BUS_CORRIDOR_PAD_METERS).toBe(ROUTE_CORRIDOR_PAD_METERS);
    // Narrower than the buildings kept around a radial load: the ribbon is a strip of
    // street the bus is about to pass through, not the city it sees from there.
    expect(BUS_CORRIDOR_PAD_METERS).toBeLessThan(WORLD_DATA_RADIUS.buildings);
  });

  // scripts/prefetch-world.mjs precomputes an area per map preset, filed under the key of
  // the preset itself. The runtime asks after a trip through local metres (loadWorldUnder),
  // so a preset on the edge of a grid cell would never find its area, silently.
  // The opening ride's start is the one area with no preset.
  it.each([...TELEPORT_LOCATIONS, { label: OPENING_RIDE.fromName, ...OPENING_RIDE.from }])('asks for the area precomputed for $label when the game goes there', ({ lng, lat }) => {
    const place = { lng, lat };
    expect(originFor(place)).toBe(START_LOCATION);
    const asked = localToLngLat(START_LOCATION, lngLatToLocal(START_LOCATION, place));
    expect(worldCacheKey('maplibre', asked)).toBe(worldCacheKey('maplibre', place));
  });

  it('gives every map preset an area of its own, far enough apart that a hop loads it', () => {
    expect(new Set(TELEPORT_LOCATIONS.map((place) => worldCacheKey('maplibre', place))).size).toBe(TELEPORT_LOCATIONS.length);
    const points = TELEPORT_LOCATIONS.map((place) => lngLatToLocal(START_LOCATION, place));
    points.forEach((a, index) => {
      for (const b of points.slice(index + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(RESTREAM_COVERAGE_SAFE);
    });
  });
});
