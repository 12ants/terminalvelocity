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
  ELEVATION_INNER_REACH,
  ELEVATION_INNER_TILE_ZOOM,
  ELEVATION_TILE_SIZE,
  ELEVATION_TILE_TEMPLATE,
  ELEVATION_TILE_ZOOM,
  constrainInnerSeam,
  decodeTerrarium,
  elevationBoundsFor,
  elevationLattice,
  elevationTileId,
  elevationTileKeys,
  innerElevationLattice,
  resampleElevationJob,
  type LocalBounds,
  type WorldElevation,
} from '@/world/terrain/elevation';
import { gradeElevationUnderRoadsJob, type GradedRoad } from '@/world/terrain/roadGrading';
import { lngLatToLocal } from '@/world/geo';
import type { ChunkKey, LngLat } from '@/world/types';
import { getTileDbCache } from './tileDbCache';

/**
 * Decoded tiles kept, at a megabyte each (512² floats). Holds outer z13 tiles alongside
 * nested inner z14/z15 tiles and bus corridor overlap without thrashing on restreams.
 */
const TILE_CACHE_LIMIT = 48;
const cache = new Map<string, Float32Array>();
const pending = new Map<string, Promise<Float32Array | null>>();
/** Network 404 tile IDs remembered for this session so regions outside z14/z15 LiDAR
 * coverage immediately fall back to parent z13 without repeated 404 round-trips. */
const missingTiles = new Set<string>();

/** Simultaneous elevation requests. Few and large, and never what the player is waiting on
 * ahead of the vector tiles, so they keep out of those tiles' way. */
const MAX_CONCURRENT_ELEVATION_FETCHES = 4;

export interface ElevationSourceDiagnostics {
  cacheHits: number;
  localHits: number;
  idbHits: number;
  networkFetches: number;
  failures: number;
  parentFallbacks: number;
}

const diagnostics: ElevationSourceDiagnostics = {
  cacheHits: 0,
  localHits: 0,
  idbHits: 0,
  networkFetches: 0,
  failures: 0,
  parentFallbacks: 0,
};

export function getElevationSourceDiagnostics(): Readonly<ElevationSourceDiagnostics> {
  return { ...diagnostics };
}

const LOCAL_ELEVATION_MANIFEST_URL = '/worldcache/elevation/manifest.json';

/** Shipped offline elevation tile IDs from vendor/worldcache/elevation/manifest.json, or
 * null if the manifest could not be read (fall back to trying local paths directly). */
let localElevationPromise: Promise<Set<string> | null> | null = null;

function localElevationSet(): Promise<Set<string> | null> {
  if (localElevationPromise) return localElevationPromise;
  localElevationPromise = (async () => {
    try {
      const response = await fetch(LOCAL_ELEVATION_MANIFEST_URL);
      if (!response.ok) {
        if (response.status !== 404) localElevationPromise = null;
        return null;
      }
      const manifest = await response.json() as { tiles?: unknown };
      return Array.isArray(manifest.tiles) ? new Set(manifest.tiles.map(String)) : null;
    } catch {
      localElevationPromise = null;
      return null;
    }
  })();
  return localElevationPromise;
}

/** Test/teardown hook, the same contract as resetTileSource. */
export function resetElevationSource(): void {
  cache.clear();
  pending.clear();
  missingTiles.clear();
  localElevationPromise = null;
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
  if (missingTiles.has(id)) return null;
  const tileDb = getTileDbCache();
  const localSet = await localElevationSet();
  if (signal.aborted) throw signal.reason;
  let response: Response | undefined;
  if (localSet === null || localSet.has(id)) {
    try {
      response = await fetch(`/worldcache/elevation/${id}.webp`, { signal });
      // A dev server answers a missing public file with index.html and a 200.
      if (response.ok && !(response.headers.get('content-type') ?? '').includes('image')) response = undefined;
      else if (response.ok) diagnostics.localHits += 1;
    } catch (error) {
      if (signal.aborted) throw error;
    }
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
  if (response.status === 404) {
    // Mapterhorn serves z14-z16 only where high-res LiDAR exists; remember 404 so parent
    // overzoom takes over immediately on later restreams.
    if (key.z > ELEVATION_TILE_ZOOM) missingTiles.add(id);
    return null;
  }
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
  if (missingTiles.has(id)) return Promise.resolve(null);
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
 * Fetches `key`, walking up parent tiles `(z - 1, x >> 1, y >> 1)` down to
 * `ELEVATION_TILE_ZOOM` whenever a higher zoom is unavailable (404 / offline).
 */
async function tileWithFallback(
  key: ChunkKey,
  signal: AbortSignal,
): Promise<{ key: ChunkKey; heights: Float32Array } | null> {
  let current: ChunkKey = key;
  while (current.z >= ELEVATION_TILE_ZOOM) {
    const heights = await tileFor(current, signal);
    if (heights) {
      if (current.z < key.z) diagnostics.parentFallbacks += 1;
      return { key: current, heights };
    }
    if (current.z <= ELEVATION_TILE_ZOOM) break;
    current = { z: current.z - 1, x: current.x >> 1, y: current.y >> 1 };
  }
  return null;
}

/** Options controlling outer and optional nested inner elevation grid resolution. */
export interface ElevationLoadOptions {
  outerCellSize: number;
  innerCellSize?: number;
  innerZoom?: number;
  innerReach?: number;
  innerCenter?: { x: number; z: number };
}

function normalizeLoadOptions(
  cellOrOptions: number | ElevationLoadOptions,
  defaultInnerCenter?: { x: number; z: number },
): ElevationLoadOptions {
  if (typeof cellOrOptions === 'number') {
    return { outerCellSize: cellOrOptions, innerCenter: defaultInnerCenter };
  }
  return {
    ...cellOrOptions,
    innerCenter: cellOrOptions.innerCenter ?? defaultInnerCenter,
  };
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
  cellOrOptions: number | ElevationLoadOptions = ELEVATION_CELL_SIZE,
): <T extends { elevation?: WorldElevation; roads?: readonly GradedRoad[] }>(data: T) => Promise<T> {
  const localCenter = lngLatToLocal(origin, center);
  const bounds = elevationBoundsFor(
    localCenter,
    radius,
    corridor ? { from: lngLatToLocal(origin, corridor.from), to: lngLatToLocal(origin, corridor.to), padMeters: corridor.padMeters } : undefined,
  );
  const options = normalizeLoadOptions(cellOrOptions, localCenter);
  const loading = loadWorldElevation(origin, bounds, signal, options).catch(() => undefined);
  return async (data) => {
    const elevation = await loading;
    if (signal.aborted) throw signal.reason;
    if (!elevation) return data;
    // Graded here, where the roads and the ground first meet: every reader of the snapshot's
    // ground, the renderer and the physics alike, then stands on the one surface.
    const graded = data.roads?.length
      ? await runSliced(gradeElevationUnderRoadsJob(elevation, data.roads), signal)
      : elevation;
    return { ...data, elevation: graded };
  };
}

/**
 * Milliseconds of a sliced job run before the thread is handed back. The jobs yield every
 * few milliseconds of work or less, and handing back at each yield cost far more than the
 * work in play: a timer waits behind the frame being drawn, so each yield was a frame.
 * Under software rendering a teleport's grading was 19 slices of about 2 ms waiting 400 ms
 * each, 7.5 s with the player stood on the old ground (Nacka, 2026-12-09); a frame's worth
 * at a time it is a handful of waits.
 */
const SLICE_BUDGET_MS = 8;

async function runSliced<V>(job: Generator<void, V, void>, signal: AbortSignal): Promise<V> {
  let handBackAt = performance.now() + SLICE_BUDGET_MS;
  for (let step = job.next(); ; step = job.next()) {
    if (signal.aborted) throw signal.reason;
    if (step.done) return step.value;
    if (performance.now() < handBackAt) continue;
    await nextTask();
    handBackAt = performance.now() + SLICE_BUDGET_MS;
  }
}

/** Hands the frame back between slices of the resample, which runs on the main thread. */
const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/**
 * The elevation grid over `bounds` (local metres around `origin`), or undefined when there
 * is none to be had. When `innerCellSize` is configured, also builds a nested high-res
 * inner grid from `innerZoom` tiles (falling back to parent z13 tiles where unavailable)
 * and constrains its perimeter conformally to the outer grid. Rejects only when `signal` aborts.
 */
export async function loadWorldElevation(
  origin: LngLat,
  bounds: LocalBounds,
  signal: AbortSignal,
  cellOrOptions: number | ElevationLoadOptions = ELEVATION_CELL_SIZE,
): Promise<WorldElevation | undefined> {
  if (!canDecodeElevation()) return undefined;
  const options = normalizeLoadOptions(cellOrOptions);
  const outerLattice = elevationLattice(bounds, options.outerCellSize);
  if (!outerLattice) return undefined;

  const innerCenter = options.innerCenter ?? {
    x: (bounds.minX + bounds.maxX) * 0.5,
    z: (bounds.minZ + bounds.maxZ) * 0.5,
  };
  const innerReach = options.innerReach ?? ELEVATION_INNER_REACH;
  const innerZoom = options.innerZoom ?? ELEVATION_INNER_TILE_ZOOM;
  const innerLattice = options.innerCellSize && options.innerCellSize < options.outerCellSize
    ? innerElevationLattice(
      outerLattice,
      {
        minX: innerCenter.x - innerReach,
        maxX: innerCenter.x + innerReach,
        minZ: innerCenter.z - innerReach,
        maxZ: innerCenter.z + innerReach,
      },
      options.innerCellSize,
    )
    : null;

  const outerKeys = elevationTileKeys(origin, outerLattice, ELEVATION_TILE_ZOOM);
  // Request tiles covering the widest smoothing apron we might need (z13 fallback uses apron 2).
  const innerKeys = innerLattice && innerZoom > ELEVATION_TILE_ZOOM
    ? elevationTileKeys(origin, innerLattice, innerZoom, 2)
    : [];
  const seenKeys = new Set<string>();
  const allKeys: Array<{ key: ChunkKey; isInner: boolean }> = [];
  for (const key of outerKeys) {
    const id = elevationTileId(key);
    if (seenKeys.has(id)) continue;
    seenKeys.add(id);
    allKeys.push({ key, isInner: false });
  }
  for (const key of innerKeys) {
    const id = elevationTileId(key);
    if (seenKeys.has(id)) continue;
    seenKeys.add(id);
    allKeys.push({ key, isInner: true });
  }
  const tiles = new Map<string, Float32Array | null>();
  let innerBestZoom = ELEVATION_TILE_ZOOM;
  let next = 0;
  const worker = async () => {
    while (next < allKeys.length) {
      const index = next;
      next += 1;
      const { key, isInner } = allKeys[index];
      const resolved = await tileWithFallback(key, signal);
      if (resolved) {
        tiles.set(elevationTileId(resolved.key), resolved.heights);
        if (isInner && resolved.key.z > innerBestZoom) {
          innerBestZoom = resolved.key.z;
        }
      } else {
        const id = elevationTileId(key);
        if (!tiles.has(id)) tiles.set(id, null);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_ELEVATION_FETCHES, allKeys.length) }, worker));
  if (![...tiles.values()].some(Boolean)) return undefined;

  const runResample = (job: Generator<void, WorldElevation | null, void>) => runSliced(job, signal);

  const outer = await runResample(resampleElevationJob(origin, outerLattice, tiles, ELEVATION_TILE_ZOOM));
  if (!outer) return undefined;
  if (!innerLattice) return outer;

  // Use the highest zoom actually loaded for the inner patch to choose smoothing passes so
  // an offline/fallback z13 patch still removes 0.25m terracing while z14/z15 stay crisp.
  const inner = await runResample(resampleElevationJob(origin, innerLattice, tiles, innerZoom, innerBestZoom));
  if (!inner) return outer;
  constrainInnerSeam(outer, inner);
  return { ...outer, inner };
}
