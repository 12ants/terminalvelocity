import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LANDMARKS_TILESET,
  parseLandmarkTileRequest,
  proxyLandmarkTile,
} from '../../api/mapbox/landmarks';

describe('api/mapbox/landmarks', () => {
  describe('parseLandmarkTileRequest', () => {
    it('parses valid z/x/y with default tileset', () => {
      const result = parseLandmarkTileRequest('/api/mapbox/landmarks?z=14&x=9016&y=4798');
      expect(result).toEqual({
        ok: true,
        value: { z: 14, x: 9016, y: 4798, tileset: DEFAULT_LANDMARKS_TILESET },
      });
    });

    it('rejects out-of-range or non-integer tile coordinates', () => {
      expect(parseLandmarkTileRequest('/api/mapbox/landmarks?z=17&x=0&y=0').ok).toBe(false);
      expect(parseLandmarkTileRequest('/api/mapbox/landmarks?z=14&x=16384&y=0').ok).toBe(false);
      expect(parseLandmarkTileRequest('/api/mapbox/landmarks?z=14&x=-1&y=0').ok).toBe(false);
      expect(parseLandmarkTileRequest('/api/mapbox/landmarks?z=14&x=1.5&y=0').ok).toBe(false);
    });

    it('rejects path-traversal tileset names', () => {
      expect(parseLandmarkTileRequest('/api/mapbox/landmarks?z=14&x=1&y=1&tileset=../secret').ok).toBe(false);
      expect(parseLandmarkTileRequest('/api/mapbox/landmarks?z=14&x=1&y=1&tileset=custom.tiles-v1')).toEqual({
        ok: true,
        value: { z: 14, x: 1, y: 1, tileset: 'custom.tiles-v1' },
      });
    });
  });

  describe('proxyLandmarkTile', () => {
    it('rejects non-GET requests', async () => {
      const res = await proxyLandmarkTile({ method: 'POST', url: '/?z=14&x=1&y=1' }, 'pk.test');
      expect(res.kind).toBe('json');
      expect(res.status).toBe(405);
    });

    it('returns 503 configured=false when no server token is set', async () => {
      const res = await proxyLandmarkTile({ method: 'GET', url: '/?z=14&x=9016&y=4798' }, undefined);
      expect(res).toMatchObject({ kind: 'json', status: 503, body: { configured: false } });
    });

    it('streams GLB bytes on upstream 200', async () => {
      const glb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00]);
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(glb, { status: 200, headers: { 'content-type': 'model/gltf-binary' } }),
      );
      const res = await proxyLandmarkTile({ method: 'GET', url: '/?z=14&x=9016&y=4798' }, 'pk.secret', fetchMock);
      expect(fetchMock).toHaveBeenCalledWith(
        `https://api.tiles.mapbox.com/3dtiles/v1/${DEFAULT_LANDMARKS_TILESET}/14/9016/4798.glb?access_token=pk.secret`,
      );
      expect(res.kind).toBe('binary');
      if (res.kind === 'binary') {
        expect(res.status).toBe(200);
        expect(res.contentType).toBe('model/gltf-binary');
        expect(new Uint8Array(res.body)).toEqual(glb);
      }
    });

    it('answers an upstream 404 or empty tile with an empty 200, which the CDN can cache', async () => {
      const fetch404 = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
      const res404 = await proxyLandmarkTile({ method: 'GET', url: '/?z=14&x=9016&y=4798' }, 'pk.secret', fetch404);
      expect(res404).toMatchObject({ kind: 'empty', status: 200 });

      const fetchEmpty = vi.fn<typeof fetch>().mockResolvedValue(new Response(new Uint8Array(0), { status: 200 }));
      const resEmpty = await proxyLandmarkTile({ method: 'GET', url: '/?z=14&x=9016&y=4798' }, 'pk.secret', fetchEmpty);
      expect(resEmpty).toMatchObject({ kind: 'empty', status: 200 });
    });

    it('returns 503 configured=false on upstream 401/403', async () => {
      const fetch401 = vi.fn<typeof fetch>().mockResolvedValue(new Response('Unauthorized', { status: 401 }));
      const res = await proxyLandmarkTile({ method: 'GET', url: '/?z=14&x=9016&y=4798' }, 'pk.bad', fetch401);
      expect(res).toMatchObject({ kind: 'json', status: 503, body: { configured: false } });
    });
  });
});
