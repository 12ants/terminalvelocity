/**
 * Fetches and decodes Mapbox 3D Buildings (landmarks) GLB tiles at zoom 14.
 *
 * Delivery order:
 * 1. Server proxy `/api/mapbox/landmarks?z=...&x=...&y=...` (keeps the Mapbox token
 *    server-side on Vercel and under `pnpm dev`).
 * 2. Optional client fallback using `VITE_MAPBOX_ACCESS_TOKEN` if the proxy reports 503
 *    (unconfigured) or is unreachable.
 * 3. If neither is available, marks landmarks unavailable for the session so no further
 *    network requests are wasted.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { ChunkKey, LngLat } from '@/world/types';
import {
  LANDMARK_TILE_ZOOM,
  parseLandmarkScene,
  type LandmarkRecord,
} from './landmarkGeometry';
import { createPbrSpecularGlossinessPlugin } from './pbrSpecularGlossiness';

const MAPBOX_LANDMARKS_TILESET = 'mapbox.mapbox-3dbuildings-v1-meshopt';
const MAX_CONCURRENT_FETCHES = 4;
const RAW_CACHE_LIMIT = 32;

export type LandmarkTileKey = string;

export function landmarkTileKey(tile: ChunkKey): LandmarkTileKey {
  return `${tile.z}/${tile.x}/${tile.y}`;
}

export interface LandmarkSourceDiagnostics {
  cacheHits: number;
  networkFetches: number;
  emptyTiles: number;
  failures: number;
  proxyDisabled: boolean;
  unavailable: boolean;
}

const diagnostics: LandmarkSourceDiagnostics = {
  cacheHits: 0,
  networkFetches: 0,
  emptyTiles: 0,
  failures: 0,
  proxyDisabled: false,
  unavailable: false,
};

/** Raw GLB bytes (or null for confirmed-empty tiles), LRU-bounded. */
const rawCache = new Map<LandmarkTileKey, ArrayBuffer | null>();
const inFlight = new Map<LandmarkTileKey, Promise<ArrayBuffer | null>>();

let activeFetches = 0;
const fetchQueue: Array<() => void> = [];

function readClientToken(): string {
  return (import.meta.env.VITE_MAPBOX_ACCESS_TOKEN ?? '').trim();
}

function rememberRaw(key: LandmarkTileKey, data: ArrayBuffer | null): void {
  rawCache.delete(key);
  rawCache.set(key, data);
  while (rawCache.size > RAW_CACHE_LIMIT) {
    const oldest = rawCache.keys().next().value;
    if (oldest === undefined || oldest === key) break;
    rawCache.delete(oldest);
  }
}

async function withConcurrency<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  if (activeFetches >= MAX_CONCURRENT_FETCHES) {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const idx = fetchQueue.indexOf(start);
        if (idx >= 0) fetchQueue.splice(idx, 1);
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      const start = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      fetchQueue.push(start);
    });
  }
  activeFetches += 1;
  try {
    return await fn();
  } finally {
    activeFetches -= 1;
    const next = fetchQueue.shift();
    if (next) next();
  }
}

function createLandmarkGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loader.register(createPbrSpecularGlossinessPlugin);
  return loader;
}

/** Disposes all GPU resources owned by a list of parsed LandmarkRecords. */
export function disposeLandmarkRecords(records: readonly LandmarkRecord[]): void {
  for (const record of records) {
    record.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        for (const value of Object.values(mat)) {
          if (value instanceof THREE.Texture) value.dispose();
        }
        mat.dispose();
      }
    });
  }
}

async function fetchDirectTile(
  tile: ChunkKey,
  token: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<ArrayBuffer | null> {
  const url = `https://api.tiles.mapbox.com/3dtiles/v1/${MAPBOX_LANDMARKS_TILESET}/${tile.z}/${tile.x}/${tile.y}.glb?access_token=${encodeURIComponent(token)}`;
  const response = await fetchImpl(url, { signal });
  if (response.status === 204 || response.status === 404) {
    diagnostics.emptyTiles += 1;
    return null;
  }
  if (response.status === 401 || response.status === 403) {
    diagnostics.unavailable = true;
    diagnostics.failures += 1;
    return null;
  }
  if (!response.ok) {
    diagnostics.failures += 1;
    return null;
  }
  const buffer = await response.arrayBuffer();
  if (buffer.byteLength === 0) {
    diagnostics.emptyTiles += 1;
    return null;
  }
  return buffer;
}

async function fetchRawTile(
  tile: ChunkKey,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<ArrayBuffer | null> {
  if (diagnostics.unavailable) return null;
  const key = landmarkTileKey(tile);
  if (rawCache.has(key)) {
    diagnostics.cacheHits += 1;
    return rawCache.get(key) ?? null;
  }
  const existing = inFlight.get(key);
  if (existing) return existing;

  const task = withConcurrency(async () => {
    diagnostics.networkFetches += 1;
    const clientToken = readClientToken();

    if (!diagnostics.proxyDisabled) {
      try {
        const proxyUrl = `/api/mapbox/landmarks?z=${tile.z}&x=${tile.x}&y=${tile.y}`;
        const response = await fetchImpl(proxyUrl, { signal });
        const contentType = response.headers.get('content-type') ?? '';
        // Static hosts (e.g. GitHub Pages) have no /api/mapbox/landmarks route and answer
        // 404 with 404.html; treat that like an unconfigured proxy rather than an empty tile.
        if (response.status === 503 || (response.status === 404 && contentType.includes('text/html'))) {
          diagnostics.proxyDisabled = true;
          if (!clientToken) {
            diagnostics.unavailable = true;
            return null;
          }
          const direct = await fetchDirectTile(tile, clientToken, signal, fetchImpl);
          if (!diagnostics.unavailable) rememberRaw(key, direct);
          return direct;
        }
        if (response.status === 204 || response.status === 404) {
          diagnostics.emptyTiles += 1;
          rememberRaw(key, null);
          return null;
        }
        if (response.ok) {
          // A dev server / SPA fallback without the middleware can answer HTML with 200.
          if (contentType.includes('text/html')) {
            diagnostics.proxyDisabled = true;
            if (!clientToken) {
              diagnostics.unavailable = true;
              return null;
            }
            const direct = await fetchDirectTile(tile, clientToken, signal, fetchImpl);
            if (!diagnostics.unavailable) rememberRaw(key, direct);
            return direct;
          }
          const buffer = await response.arrayBuffer();
          if (buffer.byteLength === 0) {
            diagnostics.emptyTiles += 1;
            rememberRaw(key, null);
            return null;
          }
          rememberRaw(key, buffer);
          return buffer;
        }
        diagnostics.failures += 1;
        return null;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        if (!clientToken) {
          diagnostics.failures += 1;
          return null;
        }
        diagnostics.proxyDisabled = true;
      }
    }

    if (!clientToken) {
      diagnostics.unavailable = true;
      return null;
    }
    const direct = await fetchDirectTile(tile, clientToken, signal, fetchImpl);
    if (!diagnostics.unavailable) rememberRaw(key, direct);
    return direct;
  }, signal).finally(() => {
    inFlight.delete(key);
  });

  inFlight.set(key, task);
  return task;
}

/**
 * Fetches and parses one z14 Mapbox landmark tile into ready-to-mount `LandmarkRecord`s
 * in the local meter frame around `origin`. Returns an empty array if the tile has no
 * landmarks, is unavailable, or fails to parse.
 */
export async function loadLandmarkTile(
  tile: ChunkKey,
  origin: LngLat,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<LandmarkRecord[]> {
  if (tile.z !== LANDMARK_TILE_ZOOM) return [];
  const raw = await fetchRawTile(tile, signal, fetchImpl);
  if (!raw || raw.byteLength === 0) return [];
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  try {
    const loader = createLandmarkGltfLoader();
    // Slice so GLTFLoader/Meshopt never mutates the cached ArrayBuffer.
    const gltf = await loader.parseAsync(raw.slice(0), '');
    if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
    const records = parseLandmarkScene(gltf.scene, tile, origin);
    // Dispose temporary source scene geometries/materials that parseLandmarkScene cloned.
    gltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) mat?.dispose();
    });
    return records;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    diagnostics.failures += 1;
    return [];
  }
}

export function getLandmarkSourceDiagnostics(): Readonly<LandmarkSourceDiagnostics> {
  return { ...diagnostics };
}

export function isLandmarkSourceUnavailable(): boolean {
  return diagnostics.unavailable;
}

/** Test/teardown hook, matching resetElevationSource and resetTileSource. */
export function resetLandmarkSource(): void {
  rawCache.clear();
  inFlight.clear();
  diagnostics.cacheHits = 0;
  diagnostics.networkFetches = 0;
  diagnostics.emptyTiles = 0;
  diagnostics.failures = 0;
  diagnostics.proxyDisabled = false;
  diagnostics.unavailable = false;
}
