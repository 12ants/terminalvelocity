import { existsSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isLookedFor } from '@/game/lookFor';
import { greatCircleMeters } from '@/world/geo';
import { resetPoiSearch, SEARCH_LIMIT, SEARCH_RADIUS, searchPlaces } from '@/world/providers/poiSearch';
import type { ChunkKey } from '@/world/types';

const { fetchTiles } = vi.hoisted(() => ({ fetchTiles: vi.fn() }));
vi.mock('@/world/providers/vectorTileSource', () => ({ fetchTiles }));

/** The tiles the game ships, as fetchTiles gives them: those it cannot have are left out. */
const shipped = async (keys: ChunkKey[]) => keys.flatMap((key) => {
  const file = `vendor/worldcache/tiles/${key.z}/${key.x}/${key.y}.pbf`;
  if (!existsSync(file)) return [];
  const bytes = readFileSync(file);
  return [{ key, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }];
});
const askedFor = () => fetchTiles.mock.calls.flatMap(([keys]) => keys as ChunkKey[]);
const never = () => new AbortController().signal;

const NACKA = { lng: 18.17649, lat: 59.31211 };
const CENTRE = { lng: 18.0718, lat: 59.3148 };
const gas = (kind: { class: string; subclass: string }) => isLookedFor('gas', kind);

describe('searchPlaces', () => {
  beforeEach(() => {
    resetPoiSearch();
    fetchTiles.mockReset().mockImplementation(shipped);
  });

  it('finds the gas stations nearest a place, nearest first, and no charging posts', async () => {
    const places = await searchPlaces(NACKA, gas, never());
    expect(places.length).toBeGreaterThan(0);
    // The station gas is looted at in the game's own notes, on this very spot.
    expect(places[0].distance).toBeLessThan(100);
    expect(places.every((place) => place.subclass === 'fuel')).toBe(true);
    const distances = places.map((place) => place.distance);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(distances.at(-1)).toBeLessThanOrEqual(SEARCH_RADIUS);
  });

  it('reads only as many tiles as it takes for what is on every corner', async () => {
    const places = await searchPlaces(CENTRE, (kind) => kind.class === 'restaurant', never());
    expect(places).toHaveLength(SEARCH_LIMIT);
    expect(askedFor().length).toBeLessThanOrEqual(8);
  });

  it('names a place once', async () => {
    const places = await searchPlaces(CENTRE, (kind) => kind.class === 'bus', never());
    for (const [index, place] of places.entries()) {
      for (const other of places.slice(index + 1)) {
        if (other.name === place.name) expect(greatCircleMeters(place, other)).toBeGreaterThanOrEqual(60);
      }
    }
  });

  it('reads no tile twice, looking again or for something else', async () => {
    await searchPlaces(CENTRE, gas, never());
    fetchTiles.mockClear();
    await searchPlaces(CENTRE, (kind) => kind.class === 'cafe', never());
    const missing = askedFor().filter((key) => existsSync(`vendor/worldcache/tiles/${key.z}/${key.x}/${key.y}.pbf`));
    expect(missing).toEqual([]);
  });

  it('goes on past tiles that cannot be had, and fails only when none can', async () => {
    fetchTiles.mockRejectedValueOnce(new Error('offline'));
    await expect(searchPlaces(CENTRE, gas, never())).resolves.not.toHaveLength(0);
    resetPoiSearch();
    fetchTiles.mockReset().mockRejectedValue(new Error('offline'));
    await expect(searchPlaces(CENTRE, gas, never())).rejects.toThrow('offline');
  });

  it('stops when it is called off', async () => {
    const search = new AbortController();
    fetchTiles.mockImplementation(async (keys: ChunkKey[]) => {
      search.abort(new Error('called off'));
      return shipped(keys);
    });
    const found = vi.fn();
    await expect(searchPlaces(CENTRE, gas, search.signal, found)).rejects.toThrow('called off');
    expect(found).not.toHaveBeenCalled();
  });
});
