/**
 * Proxies Mapbox 3D Buildings (landmarks) GLB tiles so the Mapbox access token stays
 * server-side. A Vercel function (and, under `pnpm dev`, the same handler mounted by
 * vite.config.ts).
 *
 * Reads MAPBOX_ACCESS_TOKEN, MAPBOX_TOKEN, or MAPBOX from the server environment. When
 * none is set, answers 503 `{ configured: false }` so the client can fall back to
 * VITE_MAPBOX_ACCESS_TOKEN or quietly disable landmarks for the session.
 */

export const DEFAULT_LANDMARKS_TILESET = 'mapbox.mapbox-3dbuildings-v1-meshopt';

const TILESET_PATTERN = /^[a-z0-9][a-z0-9._-]{0,80}$/i;
const MIN_ZOOM = 0;
const MAX_ZOOM = 16;

export interface LandmarkProxyRequest {
  method?: string;
  url?: string;
}

export interface LandmarkProxyResponse {
  status(code: number): LandmarkProxyResponse;
  setHeader(name: string, value: string): unknown;
  json(body: unknown): unknown;
  send(body: Buffer | string): unknown;
  end(): unknown;
}

export interface ParsedLandmarkTileRequest {
  z: number;
  x: number;
  y: number;
  tileset: string;
}

export type LandmarkProxyResult =
  | { kind: 'binary'; status: 200; body: Buffer; contentType: string; cacheControl: string }
  | { kind: 'empty'; status: 200; cacheControl: string }
  | { kind: 'json'; status: number; body: Record<string, unknown>; cacheControl: string };

function parseStrictInt(value: string | null): number | null {
  if (value === null || !/^\d+$/.test(value)) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function parseLandmarkTileRequest(
  url: string | undefined,
): { ok: true; value: ParsedLandmarkTileRequest } | { ok: false; error: string } {
  const query = new URL(url ?? '/', 'http://localhost').searchParams;
  const z = parseStrictInt(query.get('z'));
  const x = parseStrictInt(query.get('x'));
  const y = parseStrictInt(query.get('y'));
  if (z === null || z < MIN_ZOOM || z > MAX_ZOOM) {
    return { ok: false, error: 'invalid z' };
  }
  const limit = 2 ** z;
  if (x === null || x < 0 || x >= limit) return { ok: false, error: 'invalid x' };
  if (y === null || y < 0 || y >= limit) return { ok: false, error: 'invalid y' };
  const rawTileset = query.get('tileset')?.trim() || DEFAULT_LANDMARKS_TILESET;
  if (!TILESET_PATTERN.test(rawTileset)) {
    return { ok: false, error: 'invalid tileset' };
  }
  return { ok: true, value: { z, x, y, tileset: rawTileset } };
}

export function buildMapboxLandmarkUrl(tile: ParsedLandmarkTileRequest, token: string): string {
  return `https://api.tiles.mapbox.com/3dtiles/v1/${tile.tileset}/${tile.z}/${tile.x}/${tile.y}.glb?access_token=${encodeURIComponent(token)}`;
}

/**
 * A tile with no landmarks, which is most of them. An empty 200 rather than a 204: Vercel's
 * CDN does not store a 204, so every player's request for every empty tile used to run this
 * function and ask Mapbox again.
 */
const EMPTY_TILE = { kind: 'empty', status: 200, cacheControl: 'public, max-age=86400' } as const;

export async function proxyLandmarkTile(
  request: LandmarkProxyRequest,
  token: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<LandmarkProxyResult> {
  if (request.method && request.method !== 'GET') {
    return { kind: 'json', status: 405, body: { error: 'GET only' }, cacheControl: 'no-store' };
  }
  const parsed = parseLandmarkTileRequest(request.url);
  if (!parsed.ok) {
    return { kind: 'json', status: 400, body: { error: parsed.error }, cacheControl: 'no-store' };
  }
  const trimmedToken = token?.trim() ?? '';
  if (!trimmedToken) {
    return {
      kind: 'json',
      status: 503,
      body: { error: 'Mapbox landmarks not configured', configured: false },
      cacheControl: 'no-store',
    };
  }

  let upstream: Response;
  try {
    upstream = await fetchImpl(buildMapboxLandmarkUrl(parsed.value, trimmedToken));
  } catch {
    return { kind: 'json', status: 502, body: { error: 'Mapbox upstream unreachable' }, cacheControl: 'no-store' };
  }

  if (upstream.status === 204 || upstream.status === 404) {
    return EMPTY_TILE;
  }
  if (upstream.status === 401 || upstream.status === 403) {
    return {
      kind: 'json',
      status: 503,
      body: { error: 'Mapbox token rejected', configured: false },
      cacheControl: 'no-store',
    };
  }
  if (!upstream.ok) {
    return {
      kind: 'json',
      status: 502,
      body: { error: `Mapbox upstream returned ${upstream.status}` },
      cacheControl: 'no-store',
    };
  }

  const buffer = Buffer.from(await upstream.arrayBuffer());
  if (buffer.byteLength === 0) {
    return EMPTY_TILE;
  }
  return {
    kind: 'binary',
    status: 200,
    body: buffer,
    contentType: 'model/gltf-binary',
    cacheControl: 'public, max-age=86400',
  };
}

export default async function handler(
  request: LandmarkProxyRequest,
  response: LandmarkProxyResponse,
): Promise<void> {
  const token = process.env.MAPBOX_ACCESS_TOKEN || process.env.MAPBOX_TOKEN || process.env.MAPBOX;
  const result = await proxyLandmarkTile(request, token);
  response.setHeader('Cache-Control', result.cacheControl);
  if (result.kind === 'empty') {
    response.setHeader('Content-Type', 'model/gltf-binary');
    response.status(result.status).end();
    return;
  }
  if (result.kind === 'binary') {
    response.setHeader('Content-Type', result.contentType);
    response.status(result.status).send(result.body);
    return;
  }
  response.status(result.status).json(result.body);
}
