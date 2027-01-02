import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getElevationSourceDiagnostics,
  loadWorldElevation,
  resetElevationSource,
} from '@/world/providers/elevationSource';
import {
  ELEVATION_TILE_SIZE,
  ElevationSampler,
} from '@/world/terrain/elevation';
import type { LngLat } from '@/world/types';

const ORIGIN: LngLat = { lng: 18.176857, lat: 59.309383 };

function makeTerrariumPixels(height: number): Uint8ClampedArray {
  const value = height + 32768;
  const r = Math.floor(value / 256);
  const g = Math.floor(value - r * 256);
  const b = Math.round((value - r * 256 - g) * 256);
  const data = new Uint8ClampedArray(ELEVATION_TILE_SIZE * ELEVATION_TILE_SIZE * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return data;
}

function stubBrowserDecoder(pixelsByPayload: Map<string, Uint8ClampedArray>): void {
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const tag = await blob.text();
    return { tag, close: vi.fn() };
  });
  class FakeOffscreenCanvas {
    private tag = '';
    getContext() {
      return {
        drawImage: (bitmap: { tag: string }) => {
          this.tag = bitmap.tag;
        },
        getImageData: () => ({
          data: pixelsByPayload.get(this.tag) ?? makeTerrariumPixels(0),
        }),
      };
    }
  }
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
}

describe('elevationSource parent-tile fallback and nested grids', () => {
  afterEach(() => {
    resetElevationSource();
    vi.unstubAllGlobals();
  });

  it('falls back to parent z13 tiles on z14 404 and caches 404s across loads', async () => {
    const z13Pixels = makeTerrariumPixels(24.5);
    const pixels = new Map<string, Uint8ClampedArray>([['z13', z13Pixels]]);
    stubBrowserDecoder(pixels);

    let z14Requests = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.startsWith('/worldcache/')) {
        return new Response('not found', { status: 404 });
      }
      if (url.includes('/14/')) {
        z14Requests += 1;
        return new Response('missing', { status: 404 });
      }
      if (url.includes('/13/')) {
        return new Response('z13', { status: 200, headers: { 'content-type': 'image/webp' } });
      }
      return new Response('missing', { status: 404 });
    }));

    const bounds = { minX: -120, maxX: 120, minZ: -120, maxZ: 120 };
    const options = { outerCellSize: 16, innerCellSize: 8, innerZoom: 14, innerReach: 64 };

    const first = await loadWorldElevation(ORIGIN, bounds, new AbortController().signal, options);
    expect(first).toBeDefined();
    expect(first!.cellSize).toBe(16);
    expect(first!.inner).toBeDefined();
    expect(first!.inner!.cellSize).toBe(8);
    const sampler = new ElevationSampler(first!, 1);
    expect(sampler.heightAt(0, 0)).toBeCloseTo(24.5, 2);
    expect(getElevationSourceDiagnostics().parentFallbacks).toBeGreaterThan(0);
    expect(z14Requests).toBeGreaterThan(0);

    // Second load in the same 404 region reuses the negative cache and avoids re-fetching z14.
    const z14Before = z14Requests;
    const second = await loadWorldElevation(ORIGIN, bounds, new AbortController().signal, options);
    expect(second?.inner).toBeDefined();
    expect(z14Requests).toBe(z14Before);
  });

  it('steps down to z12 where a country has no survey of its own', async () => {
    stubBrowserDecoder(new Map([['z12', makeTerrariumPixels(40)]]));
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => (String(input).includes('mapterhorn') && String(input).includes('/12/')
      ? new Response('z12', { status: 200, headers: { 'content-type': 'image/webp' } })
      : new Response('missing', { status: 404 }))));
    const bounds = { minX: -200, maxX: 200, minZ: -200, maxZ: 200 };
    const elevation = await loadWorldElevation({ lng: -43.169, lat: -22.953 }, bounds, new AbortController().signal, 64);
    expect(new ElevationSampler(elevation!, 1).heightAt(0, 0)).toBeCloseTo(40, 2);
  });

  it('uses z14 inner tiles when available and constrains the inner seam to outer z13', async () => {
    const pixels = new Map<string, Uint8ClampedArray>([
      ['z13', makeTerrariumPixels(10)],
      ['z14', makeTerrariumPixels(15)],
    ]);
    stubBrowserDecoder(pixels);

    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.startsWith('/worldcache/')) return new Response('not found', { status: 404 });
      if (url.includes('/14/')) return new Response('z14', { status: 200, headers: { 'content-type': 'image/webp' } });
      if (url.includes('/13/')) return new Response('z13', { status: 200, headers: { 'content-type': 'image/webp' } });
      return new Response('missing', { status: 404 });
    }));

    const bounds = { minX: -128, maxX: 128, minZ: -128, maxZ: 128 };
    const elevation = await loadWorldElevation(ORIGIN, bounds, new AbortController().signal, {
      outerCellSize: 16,
      innerCellSize: 4,
      innerZoom: 14,
      innerReach: 64,
    });
    expect(elevation?.inner).toBeDefined();
    const sampler = new ElevationSampler(elevation!, 1);
    // Interior of inner grid reads the z14 tile height (15m), while seam edge matches outer (10m).
    expect(sampler.heightAt(0, 0)).toBeCloseTo(15, 2);
    expect(sampler.heightAt(elevation!.inner!.minX, 0)).toBeCloseTo(10, 2);
    expect(sampler.heightAt(110, 0)).toBeCloseTo(10, 2);
  });

  it('consults the elevation manifest to skip uncached local tiles and avoids z14 fetches when innerZoom is z13', async () => {
    const pixels = new Map<string, Uint8ClampedArray>([['z13', makeTerrariumPixels(18)]]);
    stubBrowserDecoder(pixels);

    const localRequests: string[] = [];
    const networkRequests: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === '/worldcache/elevation/manifest.json') {
        // Advertise the shipped z13 tiles around Stockholm's origin (matching manifest.json).
        return new Response(JSON.stringify({
          tiles: ['13/4508/2409', '13/4509/2409', '13/4510/2409', '13/4508/2410', '13/4509/2410', '13/4510/2410'],
        }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.startsWith('/worldcache/elevation/')) {
        localRequests.push(url);
        return new Response('z13', { status: 200, headers: { 'content-type': 'image/webp' } });
      }
      networkRequests.push(url);
      return new Response('z13', { status: 200, headers: { 'content-type': 'image/webp' } });
    }));

    const bounds = { minX: -128, maxX: 128, minZ: -128, maxZ: 128 };
    const elevation = await loadWorldElevation(ORIGIN, bounds, new AbortController().signal, {
      outerCellSize: 16,
      innerCellSize: 8,
      innerZoom: 13,
      innerReach: 64,
    });
    expect(elevation?.inner?.cellSize).toBe(8);
    expect(localRequests.length).toBeGreaterThan(0);
    // Every z13 tile is served locally and no z14 or remote requests are issued.
    expect(networkRequests).toEqual([]);
    expect(getElevationSourceDiagnostics().localHits).toBe(localRequests.length);
    expect(getElevationSourceDiagnostics().networkFetches).toBe(0);

    // Requesting a tile not listed in the manifest skips the doomed local /worldcache fetch.
    resetElevationSource();
    localRequests.length = 0;
    networkRequests.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === '/worldcache/elevation/manifest.json') {
        return new Response(JSON.stringify({ tiles: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.startsWith('/worldcache/elevation/')) {
        localRequests.push(url);
        return new Response('not found', { status: 404 });
      }
      networkRequests.push(url);
      return new Response('z13', { status: 200, headers: { 'content-type': 'image/webp' } });
    }));

    const remote = await loadWorldElevation(ORIGIN, bounds, new AbortController().signal, {
      outerCellSize: 16,
      innerCellSize: 8,
      innerZoom: 13,
      innerReach: 64,
    });
    expect(remote?.inner?.cellSize).toBe(8);
    expect(localRequests).toEqual([]);
    expect(networkRequests.length).toBeGreaterThan(0);
  });
});
