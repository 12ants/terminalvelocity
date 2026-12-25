import type { LngLat, WorldData } from '@/world/types';
import { unpackArea } from './areaPacking';
import type { TileBytes } from './decodedTiles';
import type { BuildingClipArea } from './maplibreNormalize';
import type { TileCounts, VectorTileDecodeRequest, VectorTileDecodeResponse } from './vectorTileDecodeProtocol';
import { addPart } from './worldParts';

export interface DecodeWorkerLike {
  onmessage: ((event: MessageEvent<VectorTileDecodeResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: VectorTileDecodeRequest, transfer: Transferable[]): void;
  terminate(): void;
}

interface DecodeClientOptions {
  workerFactory?: () => DecodeWorkerLike;
  /** Number of concurrent workers to spawn. Defaults to 2 with the browser worker factory
   * and 1 when a custom workerFactory is passed without specifying poolSize. */
  poolSize?: number;
}

interface DecodeAnswer {
  world: Record<string, unknown>;
  tiles?: TileCounts;
}

interface WorkerSlot {
  worker: DecodeWorkerLike;
  pending: Map<number, PendingRequest>;
}

interface PendingRequest {
  /** The answer so far, and the parts of it still to come. */
  answer: DecodeAnswer | null;
  left: number;
  resolve: (answer: DecodeAnswer) => void;
  reject: (error: Error) => void;
}

export interface VectorTileDecodeClient {
  /** Decodes and normalizes tiles inside a worker, which keeps the decoded ones for the next
   * snapshot, or returns null when workers are
   * unavailable so the caller can fall back to sliced main-thread normalization. */
  normalize(
    tiles: TileBytes[],
    origin: LngLat,
    clipArea?: BuildingClipArea,
    signal?: AbortSignal,
  ): Promise<{ normalized: Omit<WorldData, 'source'>; tiles: TileCounts } | null>;
  /** Parses a precomputed area JSON ArrayBuffer inside a worker, falling back to
   * main-thread JSON.parse when workers are unavailable. */
  parseAreaJson(bytes: ArrayBuffer, signal?: AbortSignal): Promise<WorldData>;
  reset(): void;
}

const DEFAULT_POOL_SIZE = 2;
/** Parts on their way at once. With one, a part waits out a whole frame whenever the main thread
 * is busy, and a world of thirty came in seconds late on a slow phone; a few land together
 * between two frames and are still a small share of one. */
const PARTS_AHEAD = 3;
const textDecoder = new TextDecoder();

const defaultWorkerFactory = (): DecodeWorkerLike => {
  if (typeof Worker === 'undefined') throw new Error('Web Workers are unavailable');
  return new Worker(new URL('./vectorTileDecode.worker.ts', import.meta.url), { type: 'module' });
};

export function createVectorTileDecodeClient(
  options: DecodeClientOptions = {},
): VectorTileDecodeClient {
  const workerFactory = options.workerFactory ?? defaultWorkerFactory;
  const targetPoolSize = Math.max(
    1,
    Math.floor(options.poolSize ?? (options.workerFactory ? 1 : DEFAULT_POOL_SIZE)),
  );
  let pool: WorkerSlot[] | null | undefined;
  let nextId = 1;
  /** The first world a page asks for is built behind the loading curtain, where there is no
   * picture to keep moving: in parts, each waited its turn between slices of the build, and
   * a world long since read took two seconds to arrive. */
  const isFirst = (id: number) => id === 1;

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
          if (!data.ok) {
            slot.pending.delete(data.id);
            request.reject(new Error(data.error));
            return;
          }
          const ask = () => worker.postMessage({ kind: 'next', id: data.id }, []);
          if ('head' in data) {
            request.answer = { world: data.head, tiles: data.tiles };
            request.left = data.parts;
            for (let asked = 0; asked < Math.min(PARTS_AHEAD, data.parts); asked += 1) ask();
          } else if (request.answer) {
            addPart(request.answer.world, data.part);
            request.left -= 1;
            if (request.left >= PARTS_AHEAD) ask();
          }
          if (request.left > 0) return;
          slot.pending.delete(data.id);
          if (request.answer) request.resolve(request.answer);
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
  ): Promise<DecodeAnswer> => {
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (slot.pending.delete(message.id)) slot.worker.postMessage({ kind: 'drop', id: message.id }, []);
        reject(signal?.reason ?? new Error('Worker request aborted'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      slot.pending.set(message.id, {
        answer: null,
        left: 0,
        resolve: (answer) => {
          cleanup();
          resolve(answer);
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
    async normalize(tiles, origin, clipArea, signal) {
      const slot = pickSlot();
      if (!slot) return null;
      const id = nextId;
      nextId += 1;
      // The bytes are copied, not transferred: they are the tile cache's (vectorTileSource.ts),
      // and a few megabytes flat is a millisecond or two.
      const answer = await dispatch(slot, { kind: 'normalize', id, tiles, origin, clipArea, whole: isFirst(id) }, [], signal);
      return {
        normalized: answer.world as unknown as Omit<WorldData, 'source'>,
        tiles: answer.tiles ?? { decoded: 0, failed: 0 },
      };
    },
    async parseAreaJson(bytes, signal) {
      const slot = pickSlot();
      if (!slot) {
        if (signal?.aborted) throw signal.reason;
        return unpackArea(JSON.parse(textDecoder.decode(bytes)) as object) as WorldData;
      }
      const id = nextId;
      nextId += 1;
      const { world } = await dispatch(slot, { kind: 'parseAreaJson', id, bytes, whole: isFirst(id) }, [bytes], signal);
      return world as unknown as WorldData;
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
