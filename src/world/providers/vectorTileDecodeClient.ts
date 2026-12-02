import type { ChunkKey, LngLat, WorldData } from '@/world/types';
import type { BuildingClipArea } from './maplibreNormalize';
import type { VectorTileDecodeRequest, VectorTileDecodeResponse } from './vectorTileDecodeProtocol';
import { decodeVectorTile, type MapLibreFeature } from './vectorTileDecoder';

export interface DecodeWorkerLike {
  onmessage: ((event: MessageEvent<VectorTileDecodeResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: VectorTileDecodeRequest, transfer: Transferable[]): void;
  terminate(): void;
}

interface DecodeClientOptions {
  workerFactory?: () => DecodeWorkerLike;
  fallback?: typeof decodeVectorTile;
  /** Number of concurrent workers to spawn. Defaults to 2 with the browser worker factory
   * and 1 when a custom workerFactory is passed without specifying poolSize. */
  poolSize?: number;
}

interface DecodeResult {
  features: MapLibreFeature[];
  mode: 'worker' | 'fallback';
}

interface WorkerSlot {
  worker: DecodeWorkerLike;
  pending: Map<number, PendingRequest>;
}

interface PendingRequest {
  resolve: (response: VectorTileDecodeResponse) => void;
  reject: (error: Error) => void;
}

export interface VectorTileDecodeClient {
  decode(key: ChunkKey, bytes: ArrayBuffer): Promise<DecodeResult>;
  /** Runs MapLibre feature normalization inside a worker, or returns null when workers are
   * unavailable so the caller can fall back to sliced main-thread normalization. */
  normalize(
    features: MapLibreFeature[],
    origin: LngLat,
    clipArea?: BuildingClipArea,
    signal?: AbortSignal,
  ): Promise<Omit<WorldData, 'source'> | null>;
  /** Parses a precomputed area JSON ArrayBuffer inside a worker, falling back to
   * main-thread JSON.parse when workers are unavailable. */
  parseAreaJson(bytes: ArrayBuffer, signal?: AbortSignal): Promise<WorldData>;
  reset(): void;
}

const DEFAULT_POOL_SIZE = 2;
const textDecoder = new TextDecoder();

const defaultWorkerFactory = (): DecodeWorkerLike => {
  if (typeof Worker === 'undefined') throw new Error('Web Workers are unavailable');
  return new Worker(new URL('./vectorTileDecode.worker.ts', import.meta.url), { type: 'module' });
};

export function createVectorTileDecodeClient(
  options: DecodeClientOptions = {},
): VectorTileDecodeClient {
  const workerFactory = options.workerFactory ?? defaultWorkerFactory;
  const fallback = options.fallback ?? decodeVectorTile;
  const targetPoolSize = Math.max(
    1,
    Math.floor(options.poolSize ?? (options.workerFactory ? 1 : DEFAULT_POOL_SIZE)),
  );
  let pool: WorkerSlot[] | null | undefined;
  let nextId = 1;

  const disableSlot = (slot: WorkerSlot, error: Error) => {
    slot.worker.terminate();
    for (const request of slot.pending.values()) request.reject(error);
    slot.pending.clear();
    if (pool) {
      pool = pool.filter((candidate) => candidate !== slot);
      if (pool.length === 0) pool = null;
    }
  };

  const ensurePool = (): WorkerSlot[] | null => {
    if (pool !== undefined) return pool;
    const created: WorkerSlot[] = [];
    for (let index = 0; index < targetPoolSize; index += 1) {
      try {
        const worker = workerFactory();
        const slot: WorkerSlot = { worker, pending: new Map() };
        worker.onmessage = ({ data }) => {
          const request = slot.pending.get(data.id);
          if (!request) return;
          slot.pending.delete(data.id);
          request.resolve(data);
        };
        worker.onerror = (event) => {
          disableSlot(slot, new Error(`Vector tile decode worker failed: ${event.message}`));
        };
        created.push(slot);
      } catch {
        break;
      }
    }
    pool = created.length > 0 ? created : null;
    return pool;
  };

  const pickSlot = (): WorkerSlot | null => {
    const active = ensurePool();
    if (!active || active.length === 0) return null;
    let best = active[0];
    for (let index = 1; index < active.length; index += 1) {
      if (active[index].pending.size < best.pending.size) best = active[index];
    }
    return best;
  };

  const dispatch = (
    slot: WorkerSlot,
    message: VectorTileDecodeRequest,
    transfer: Transferable[],
    signal?: AbortSignal,
  ): Promise<VectorTileDecodeResponse> => {
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        slot.pending.delete(message.id);
        reject(signal?.reason ?? new Error('Worker request aborted'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      slot.pending.set(message.id, {
        resolve: (response) => {
          cleanup();
          resolve(response);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
      });
      try {
        slot.worker.postMessage(message, transfer);
      } catch (error) {
        slot.pending.delete(message.id);
        cleanup();
        const wrapped = error instanceof Error ? error : new Error(String(error));
        disableSlot(slot, wrapped);
        reject(wrapped);
      }
    });
  };

  return {
    async decode(key, bytes) {
      const slot = pickSlot();
      if (!slot) {
        return { features: fallback(key, bytes), mode: 'fallback' };
      }
      const id = nextId;
      nextId += 1;
      const response = await dispatch(slot, { id, key, bytes }, [bytes]);
      if (!response.ok) throw new Error(`Vector tile decode failed: ${response.error}`);
      if (!('features' in response)) throw new Error('Unexpected worker response for decode');
      return { features: response.features, mode: 'worker' };
    },
    async normalize(features, origin, clipArea, signal) {
      const slot = pickSlot();
      if (!slot) return null;
      const id = nextId;
      nextId += 1;
      const response = await dispatch(slot, { kind: 'normalize', id, features, origin, clipArea }, [], signal);
      if (!response.ok) throw new Error(`Vector tile normalize failed: ${response.error}`);
      if (!('normalized' in response)) throw new Error('Unexpected worker response for normalize');
      return response.normalized;
    },
    async parseAreaJson(bytes, signal) {
      const slot = pickSlot();
      if (!slot) {
        if (signal?.aborted) throw signal.reason;
        return JSON.parse(textDecoder.decode(bytes)) as WorldData;
      }
      const id = nextId;
      nextId += 1;
      const response = await dispatch(slot, { kind: 'parseAreaJson', id, bytes }, [bytes], signal);
      if (!response.ok) throw new Error(`Area JSON parse failed: ${response.error}`);
      if (!('areaData' in response)) throw new Error('Unexpected worker response for parseAreaJson');
      return response.areaData;
    },
    reset() {
      if (pool) {
        for (const slot of pool) {
          slot.worker.terminate();
          for (const request of slot.pending.values()) {
            request.reject(new Error('Vector tile decode client reset'));
          }
          slot.pending.clear();
        }
      }
      pool = undefined;
      nextId = 1;
    },
  };
}

export const vectorTileDecodeClient = createVectorTileDecodeClient();
