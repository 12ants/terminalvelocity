/**
 * Fetches and decodes Mapterhorn terrain tiles, and resamples them into the elevation grid
 * a world snapshot stands on (see terrain/elevation.ts).
 *
 * Shaped like vectorTileSource.ts and for the same reasons: tiles committed under
 * `vendor/worldcache/elevation/` (scripts/prefetch-world.mjs) are tried before the network,
 * decoded tiles are kept in a small LRU because consecutive snapshots overlap, and one
 * failed tile is a hole the resampler fills rather than a failed world.
 *
 * It never throws for want of ground. With no way to decode a WebP (no
 * `createImageBitmap`/`OffscreenCanvas`, which is Node and jsdom) or with every tile
 * failing, the snapshot simply has no elevation and the world is the flat one it always
 * was — a world with no hills is playable, a world that never loads is not.
 */
import {
  ELEVATION_CELL_SIZE,
  ELEVATION_TILE_SIZE,
  ELEVATION_TILE_TEMPLATE,
  ELEVATION_TILE_ZOOM,
  decodeTerrarium,
  elevationBoundsFor,
  elevationLattice,
  elevationTileId,
  elevationTileKeys,
  resampleElevationJob,
  type LocalBounds,
  type WorldElevation,
} from '@/world/terrain/elevation';
import { lngLatToLocal } from '@/world/geo';
import type { ChunkKey, LngLat } from '@/world/types';
import { getTileDbCache } from './tileDbCache';

/**
 * Decoded tiles kept, at a megabyte each (512² floats). A radial snapshot needs nine to
 * twelve and the next one along shares most of them; two dozen also holds the bus
 * corridor's tiles alongside the world's.
 */
const TILE_CACHE_LIMIT = 24;
const cache = new Map<string, Float32Array>();
const pending = new Map<string, Promise<Float32Array | null>>();

/** Simultaneous elevation requests. Few and large, and never what the player is waiting on
 * ahead of the vector tiles, so they keep out of those tiles' way. */
const MAX_CONCURRENT_ELEVATION_FETCHES = 4;

export interface ElevationSourceDiagnostics {
  cacheHits: number;
  localHits: number;
  idbHits: number;
  networkFetches: number;
  failures: number;
}

const diagnostics: ElevationSourceDiagnostics = { cacheHits: 0, localHits: 0, idbHits: 0, networkFetches: 0, failures: 0 };

export function getElevationSourceDiagnostics(): Readonly<ElevationSourceDiagnostics> {
  return { ...diagnostics };
}

/** Test/teardown hook, the same contract as resetTileSource. */
export function resetElevationSource(): void {
  cache.clear();
  pending.clear();
  for (const key of Object.keys(diagnostics) as Array<keyof ElevationSourceDiagnostics>) diagnostics[key] = 0;
}

/** Whether this environment can decode a WebP to pixels at all. */
export function canDecodeElevation(): boolean {
  return typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function';
}

function remember(id: string, heights: Float32Array): void {
  cache.set(id, heights);
  while (cache.size > TILE_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined || oldest === id) break;
    cache.delete(oldest);
  }
}

async function decodeTile(blob: Blob): Promise<Float32Array> {
  // Both options matter: a browser that colour-manages or premultiplies the bitmap changes
  // the bytes, and the bytes are the heights.
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  try {
    const canvas = new OffscreenCanvas(ELEVATION_TILE_SIZE, ELEVATION_TILE_SIZE);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No 2D context to decode an elevation tile');
    context.drawImage(bitmap, 0, 0, ELEVATION_TILE_SIZE, ELEVATION_TILE_SIZE);
    return decodeTerrarium(context.getImageData(0, 0, ELEVATION_TILE_SIZE, ELEVATION_TILE_SIZE).data);
  } finally {
    bitmap.close();
  }
}

async function fetchTile(key: ChunkKey, signal: AbortSignal): Promise<Float32Array | null> {
  const id = elevationTileId(key);
  const tileDb = getTileDbCache();
  let response: Response | undefined;
  try {
    response = await fetch(`/worldcache/elevation/${id}.webp`, { signal });
    // A dev server answers a missing public file with index.html and a 200.
    if (response.ok && !(response.headers.get('content-type') ?? '').includes('image')) response = undefined;
    else if (response.ok) diagnostics.localHits += 1;
  } catch (error) {
    if (signal.aborted) throw error;
  }
  if (response && response.ok) {
    return decodeTile(await response.blob());
  }
  const persisted = await tileDb.getElevationTile(id);
  if (signal.aborted) throw signal.reason;
  if (persisted) {
    diagnostics.idbHits += 1;
    return decodeTile(new Blob([persisted], { type: 'image/webp' }));
  }
  diagnostics.networkFetches += 1;
  const url = ELEVATION_TILE_TEMPLATE
    .replace('{z}', String(key.z))
    .replace('{x}', String(key.x))
    .replace('{y}', String(key.y));
  response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Elevation tile ${id} failed (${response.status})`);
  const bytes = await response.arrayBuffer();
  void tileDb.putElevationTile(id, bytes.slice(0));
  return decodeTile(new Blob([bytes], { type: 'image/webp' }));
}

/**
 * One tile, from the cache, a request already in flight, the local copy or the network,
 * or null if none of them could produce it. A request in flight is shared without the
 * caller's signal, like the tile index in vectorTileSource.ts: one load's cancellation
 * must not fail another that wants the same tile.
 */
function tileFor(key: ChunkKey, signal: AbortSignal): Promise<Float32Array | null> {
  const id = elevationTileId(key);
  const cached = cache.get(id);
  if (cached) {
    diagnostics.cacheHits += 1;
    cache.delete(id);
    cache.set(id, cached);
    return Promise.resolve(cached);
  }
  let shared = pending.get(id);
  if (!shared) {
    const controller = new AbortController();
    shared = fetchTile(key, controller.signal)
      .then((heights) => {
        if (heights) remember(id, heights);
        return heights;
      })
      .catch(() => {
        diagnostics.failures += 1;
        return null;
      })
      .finally(() => pending.delete(id));
    pending.set(id, shared);
  }
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    shared.then((value) => {
      signal.removeEventListener('abort', abort);
      resolve(value);
    });
  });
}

/**
 * Starts loading the ground for the snapshot a provider is about to be asked for, so the
 * two load side by side, and returns a function that attaches it once the snapshot is in.
 *
 * The promise inside never rejects (a failure is a flat snapshot, see the module comment),
 * so a load whose vector tiles fail first leaves nothing unhandled; the attach rethrows
 * only the abort, which is the caller's own.
 */
export function startSnapshotElevation(
  origin: LngLat,
  center: LngLat,
  radius: number,
  corridor: { from: LngLat; to: LngLat; padMeters: number } | undefined,
  signal: AbortSignal,
  cellSize = ELEVATION_CELL_SIZE,
): <T extends { elevation?: WorldElevation }>(data: T) => Promise<T> {
  const bounds = elevationBoundsFor(
    lngLatToLocal(origin, center),
    radius,
    corridor ? { from: lngLatToLocal(origin, corridor.from), to: lngLatToLocal(origin, corridor.to), padMeters: corridor.padMeters } : undefined,
  );
  const loading = loadWorldElevation(origin, bounds, signal, cellSize).catch(() => undefined);
  return async (data) => {
    const elevation = await loading;
    if (signal.aborted) throw signal.reason;
    return elevation ? { ...data, elevation } : data;
  };
}

/** Hands the frame back between slices of the resample, which runs on the main thread. */
const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/**
 * The elevation grid over `bounds` (local metres around `origin`), or undefined when there
 * is none to be had. Rejects only when `signal` aborts.
 */
export async function loadWorldElevation(
  origin: LngLat,
  bounds: LocalBounds,
  signal: AbortSignal,
  cellSize = ELEVATION_CELL_SIZE,
): Promise<WorldElevation | undefined> {
  if (!canDecodeElevation()) return undefined;
  const lattice = elevationLattice(bounds, cellSize);
  if (!lattice) return undefined;
  const keys = elevationTileKeys(origin, lattice, ELEVATION_TILE_ZOOM);
  const tiles = new Map<string, Float32Array | null>();
  let next = 0;
  const worker = async () => {
    while (next < keys.length) {
      const key = keys[next];
      next += 1;
      tiles.set(elevationTileId(key), await tileFor(key, signal));
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_ELEVATION_FETCHES, keys.length) }, worker));
  if (![...tiles.values()].some(Boolean)) return undefined;
  const job = resampleElevationJob(origin, lattice, tiles, ELEVATION_TILE_ZOOM);
  for (let step = job.next(); ; step = job.next()) {
    if (signal.aborted) throw signal.reason;
    if (step.done) return step.value ?? undefined;
    await nextTask();
  }
}
