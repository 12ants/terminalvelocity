import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getLandmarkSourceDiagnostics,
  isLandmarkSourceUnavailable,
  loadLandmarkTile,
  resetLandmarkSource,
} from '@/world/landmarks/landmarkSource';

const ORIGIN = { lng: 18.0686, lat: 59.3293 };
const TILE = { z: 14, x: 9016, y: 4798 };

describe('world/landmarks/landmarkSource', () => {
  beforeEach(() => {
    resetLandmarkSource();
  });

  it('caches confirmed-empty 204 tiles and avoids duplicate network fetches', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const first = await loadLandmarkTile(TILE, ORIGIN, undefined, fetchMock);
    const second = await loadLandmarkTile(TILE, ORIGIN, undefined, fetchMock);
    expect(first).toEqual([]);
    expect(second).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const diag = getLandmarkSourceDiagnostics();
    expect(diag.emptyTiles).toBe(1);
    expect(diag.cacheHits).toBe(1);
    expect(isLandmarkSourceUnavailable()).toBe(false);
  });

  it('marks landmarks unavailable for the session when proxy answers 503 and no client token exists', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ configured: false }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const first = await loadLandmarkTile(TILE, ORIGIN, undefined, fetchMock);
    const second = await loadLandmarkTile({ z: 14, x: 9017, y: 4798 }, ORIGIN, undefined, fetchMock);
    expect(first).toEqual([]);
    expect(second).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isLandmarkSourceUnavailable()).toBe(true);
  });

  it('falls back to VITE_MAPBOX_ACCESS_TOKEN when a static host answers 404 HTML for the proxy', async () => {
    vi.stubEnv('VITE_MAPBOX_ACCESS_TOKEN', 'pk.test-token');
    try {
      const fetchMock = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(new Response('<html>Not Found</html>', {
          status: 404,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
      const result = await loadLandmarkTile(TILE, ORIGIN, undefined, fetchMock);
      expect(result).toEqual([]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(String(fetchMock.mock.calls[1][0])).toContain('https://api.tiles.mapbox.com/3dtiles/v1/');
      expect(String(fetchMock.mock.calls[1][0])).toContain('access_token=pk.test-token');
      const diag = getLandmarkSourceDiagnostics();
      expect(diag.proxyDisabled).toBe(true);
      expect(diag.unavailable).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
