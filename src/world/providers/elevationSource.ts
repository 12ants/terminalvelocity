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
 *
 * In the game it runs in the ground worker (ground.worker.ts), where it waits on nothing the
 * main thread is drawing; so it imports nothing of the renderer. snapshotGround.ts is the
 * game's way in, and runs it here on the main thread only when there is no worker.
 */
import {
  ELEVATION_CELL_SIZE,
  ELEVATION_INNER_REACH,
  ELEVATION_INNER_TILE_ZOOM,
  ELEVATION_TILE_SIZE,
  ELEVATION_TILE_TEMPLATE,
  ELEVATION_TILE_ZOOM,
  ELEVATION_WORLD_TILE_ZOOM,
  groundUnderSurface,
  constrainInnerSeam,
  decodeTerrarium,
  elevationBoundsFor,
  elevationLattice,
  elevationTileId,
  elevationTileKeys,
  innerElevationLattice,
  resampleElevationJob,
  type ElevationLattice,
  type LocalBounds,
  type WorldElevation,
} from '@/world/terrain/elevation';
import { lngLatToLocal } from '@/world/geo';
import type { ChunkKey, LngLat } from '@/world/types';
import { publicAssetUrl } from './publicUrl';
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

const LOCAL_ELEVATION_MANIFEST_URL = publicAssetUrl('worldcache/elevation/manifest.json');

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

const groundOf = (key: ChunkKey, heights: Float32Array): Float32Array =>
  (key.z <= ELEVATION_WORLD_TILE_ZOOM ? groundUnderSurface(heights) : heights);

async function fetchTile(key: ChunkKey, signal: AbortSignal): Promise<Float32Array | null> {
  const id = elevationTileId(key);
  if (missingTiles.has(id)) return null;
  const tileDb = getTileDbCache();
  const localSet = await localElevationSet();
  if (signal.aborted) throw signal.reason;
  let response: Response | undefined;
  if (localSet === null || localSet.has(id)) {
    try {
      response = await fetch(publicAssetUrl(`worldcache/elevation/${id}.webp`), { signal });
      // A dev server answers a missing public file with index.html and a 200.
      if (response.ok && !(response.headers.get('content-type') ?? '').includes('image')) response = undefined;
      else if (response.ok) diagnostics.localHits += 1;
    } catch (error) {
      if (signal.aborted) throw error;
    }
  }
  if (response && response.ok) {
    return groundOf(key, await decodeTile(await response.blob()));
  }
  const persisted = await tileDb.getElevationTile(id);
  if (signal.aborted) throw signal.reason;
  if (persisted) {
    diagnostics.idbHits += 1;
    return groundOf(key, await decodeTile(new Blob([persisted], { type: 'image/webp' })));
  }
  diagnostics.networkFetches += 1;
  const url = ELEVATION_TILE_TEMPLATE
    .replace('{z}', String(key.z))
    .replace('{x}', String(key.x))
    .replace('{y}', String(key.y));
  response = await fetch(url, { signal });
  if (response.status === 404) {
    // Mapterhorn serves z13 and up only where a country's own survey exists; remember 404 so
    // parent overzoom takes over immediately on later restreams.
    if (key.z > ELEVATION_WORLD_TILE_ZOOM) missingTiles.add(id);
    return null;
  }
  if (!response.ok) throw new Error(`Elevation tile ${id} failed (${response.status})`);
  const bytes = await response.arrayBuffer();
  void tileDb.putElevationTile(id, bytes.slice(0));
  return groundOf(key, await decodeTile(new Blob([bytes], { type: 'image/webp' })));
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
 * `ELEVATION_WORLD_TILE_ZOOM` whenever a higher zoom is unavailable (404 / offline).
 */
async function tileWithFallback(
  key: ChunkKey,
  signal: AbortSignal,
): Promise<{ key: ChunkKey; heights: Float32Array } | null> {
  let current: ChunkKey = key;
  while (current.z >= ELEVATION_WORLD_TILE_ZOOM) {
    const heights = await tileFor(current, signal);
    if (heights) {
      if (current.z < key.z) diagnostics.parentFallbacks += 1;
      return { key: current, heights };
    }
    if (current.z <= ELEVATION_WORLD_TILE_ZOOM) break;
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
  /** From the map's height tags, not from tiles: snapshotGround.ts takes these itself. */
  tagged?: true;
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

/** Where a snapshot's ground is to be loaded: its bounds round `center` (and along
 * `corridor`), and its grids, the inner one centred on `center`. */
export function snapshotElevationArea(
  origin: LngLat,
  center: LngLat,
  radius: number,
  corridor: { from: LngLat; to: LngLat; padMeters: number } | undefined,
  cellOrOptions: number | ElevationLoadOptions = ELEVATION_CELL_SIZE,
): { bounds: LocalBounds; options: ElevationLoadOptions } {
  const localCenter = lngLatToLocal(origin, center);
  const bounds = elevationBoundsFor(
    localCenter,
    radius,
    corridor ? { from: lngLatToLocal(origin, corridor.from), to: lngLatToLocal(origin, corridor.to), padMeters: corridor.padMeters } : undefined,
  );
  return { bounds, options: normalizeLoadOptions(cellOrOptions, localCenter) };
}

/** Runs a job to its end, handing the thread back between stretches of it. */
export type SliceRunner = <V>(job: Generator<void, V, void>, signal: AbortSignal) => Promise<V>;

/**
 * Milliseconds of a sliced job run on the main thread before it is handed back. The jobs
 * yield every few milliseconds of work or less, and handing back at each yield cost far
 * more than the work in play: a timer waits behind the frame being drawn, so each yield
 * was a frame. Under software rendering a teleport's grading was 19 slices of about 2 ms
 * waiting 400 ms each, 7.5 s with the player stood on the old ground (Nacka, 2026-12-09);
 * a frame's worth at a time it is a handful of waits.
 */
const SLICE_BUDGET_MS = 8;

/** A runner for `budgetMs` at a time, handing back through `handBack`. */
export function sliceRunner(budgetMs: number, handBack: () => Promise<void>): SliceRunner {
  return async <V>(job: Generator<void, V, void>, signal: AbortSignal): Promise<V> => {
    let handBackAt = performance.now() + budgetMs;
    for (let step = job.next(); ; step = job.next()) {
      if (signal.aborted) throw signal.reason;
      if (step.done) return step.value;
      if (performance.now() < handBackAt) continue;
      await handBack();
      handBackAt = performance.now() + budgetMs;
    }
  };
}

/** Hands the frame back between slices of a job on the main thread. */
const nextTask = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** The main thread's runner, for a load the ground worker could not take
 * (snapshotGround.ts). */
export const runOnMainThread: SliceRunner = sliceRunner(SLICE_BUDGET_MS, nextTask);

/** The node lattices a load over `bounds` resamples onto, and the zoom its inner one reads. */
export interface ElevationLattices {
  outer: ElevationLattice;
  inner: ElevationLattice | null;
  innerZoom: number;
}

export function elevationLatticesFor(bounds: LocalBounds, options: ElevationLoadOptions): ElevationLattices | null {
  const outer = elevationLattice(bounds, options.outerCellSize);
  if (!outer) return null;
  const center = options.innerCenter ?? {
    x: (bounds.minX + bounds.maxX) * 0.5,
    z: (bounds.minZ + bounds.maxZ) * 0.5,
  };
  const reach = options.innerReach ?? ELEVATION_INNER_REACH;
  const inner = options.innerCellSize && options.innerCellSize < options.outerCellSize
    ? innerElevationLattice(
      outer,
      { minX: center.x - reach, maxX: center.x + reach, minZ: center.z - reach, maxZ: center.z + reach },
      options.innerCellSize,
    )
    : null;
  return { outer, inner, innerZoom: options.innerZoom ?? ELEVATION_INNER_TILE_ZOOM };
}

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
  run: SliceRunner = runOnMainThread,
): Promise<WorldElevation | undefined> {
  if (!canDecodeElevation()) return undefined;
  const lattices = elevationLatticesFor(bounds, normalizeLoadOptions(cellOrOptions));
  if (!lattices) return undefined;
  const { outer: outerLattice, inner: innerLattice, innerZoom } = lattices;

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

  const runResample = (job: Generator<void, WorldElevation | null, void>) => run(job, signal);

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
