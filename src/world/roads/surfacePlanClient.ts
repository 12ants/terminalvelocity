/**
 * A pool of workers planning road-surface tiles (surfacePlan.worker.ts) for a build that
 * would otherwise clip them in its own slices on the main thread (roadSurface.ts'
 * SurfaceTileOffload).
 *
 * A plan's tiles go out at once, a few to a message, dealt round the workers. Handing a
 * worker its next batch only when it answers the last ties every batch to a turn of the
 * main thread's event loop, and a main thread drawing slow frames then keeps the workers
 * waiting longer than they work. Each worker queues what it is sent, and a cancelled plan's
 * batches are dropped from those queues. A worker that fails is let go and the tiles it
 * had come back unanswered, which the build then plans itself: losing the pool costs
 * speed, never a tile.
 */
import type { Box } from './polygonOps';
import type { SurfaceTileRequest, SurfaceWay } from './roadSurface';
import {
  packRuns,
  requestTransfers,
  unpackShapes,
  type PackedShapes,
  type SurfacePlanMessage,
  type SurfacePlanRequest,
  type SurfacePlanResponse,
} from './surfacePlanProtocol';

export interface SurfacePlanWorkerLike {
  onmessage: ((event: MessageEvent<SurfacePlanResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: SurfacePlanMessage, transfer: Transferable[]): void;
  terminate(): void;
}

interface SurfacePlanClientOptions {
  workerFactory?: () => SurfacePlanWorkerLike;
  poolSize?: number;
  /** Tiles a message holds. */
  batchSize?: number;
}

export interface SurfacePlanClient {
  /** The tiles under way, or null when there are no workers to plan them. */
  plan(tiles: ReadonlyArray<{ box: Box; runs: readonly SurfaceWay[] }>): SurfaceTileRequest | null;
  dispose(): void;
}

interface PlanState {
  id: number;
  answers: Array<PackedShapes | undefined>;
  /** Tiles neither answered nor given up on. */
  open: number;
}

interface Batch {
  plan: PlanState;
  /** The batch's tiles, by their index in the plan. */
  indices: number[];
}

interface Slot {
  worker: SurfacePlanWorkerLike;
  /** The batches sent and not answered, by message id. */
  sent: Map<number, Batch>;
}

/** A few tiles a message: fewer, and the main thread spends its time unpacking answers
 * that came one tile each; more, and one worker is left with a dense batch at the end
 * while the others stand idle. */
const DEFAULT_BATCH_SIZE = 3;

/** The main thread and the vector-tile decoders (vectorTileDecodeClient.ts) keep a core
 * each; a pool larger than four is past what one build's tiles keep busy. */
const defaultPoolSize = (): number => {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency > 0
    ? navigator.hardwareConcurrency
    : 4;
  return Math.min(4, Math.max(1, cores - 2));
};

const defaultWorkerFactory = (): SurfacePlanWorkerLike => {
  if (typeof Worker === 'undefined') throw new Error('Web Workers are unavailable');
  return new Worker(new URL('./surfacePlan.worker.ts', import.meta.url), { type: 'module' });
};

export function createSurfacePlanClient(options: SurfacePlanClientOptions = {}): SurfacePlanClient {
  const workerFactory = options.workerFactory ?? defaultWorkerFactory;
  const poolSize = Math.max(1, Math.floor(options.poolSize ?? (options.workerFactory ? 1 : defaultPoolSize())));
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? DEFAULT_BATCH_SIZE));
  /** undefined until first asked for; null once there is none to be had. */
  let pool: Slot[] | null | undefined;
  let nextId = 1;

  const giveUp = (batch: Batch) => {
    batch.plan.open -= batch.indices.length;
  };

  /** Lets a worker go, and with it the tiles it had. */
  const release = (slot: Slot) => {
    slot.worker.onmessage = null;
    slot.worker.onerror = null;
    slot.worker.terminate();
    for (const batch of slot.sent.values()) giveUp(batch);
    slot.sent.clear();
    if (!pool) return;
    pool = pool.filter((candidate) => candidate !== slot);
    if (pool.length === 0) pool = null;
  };

  const answer = (slot: Slot, response: SurfacePlanResponse) => {
    const batch = slot.sent.get(response.id);
    // A batch of a cancelled plan, planned before its cancel arrived.
    if (!batch) return;
    // A worker that cannot plan one tile will not plan the next.
    if (!response.ok) {
      release(slot);
      return;
    }
    slot.sent.delete(response.id);
    for (let index = 0; index < batch.indices.length; index += 1) {
      batch.plan.answers[batch.indices[index]] = response.shapes[index];
    }
    giveUp(batch);
  };

  const send = (slot: Slot, message: SurfacePlanMessage, transfer: Transferable[] = []): boolean => {
    try {
      slot.worker.postMessage(message, transfer);
      return true;
    } catch {
      release(slot);
      return false;
    }
  };

  const ensurePool = (): Slot[] | null => {
    if (pool !== undefined) return pool;
    const created: Slot[] = [];
    for (let index = 0; index < poolSize; index += 1) {
      let worker: SurfacePlanWorkerLike;
      try {
        worker = workerFactory();
      } catch {
        break;
      }
      const slot: Slot = { worker, sent: new Map() };
      worker.onmessage = ({ data }) => answer(slot, data);
      worker.onerror = (event) => {
        event.preventDefault?.();
        release(slot);
      };
      created.push(slot);
    }
    pool = created.length > 0 ? created : null;
    return pool;
  };

  return {
    plan(tiles) {
      if (!ensurePool()) return null;
      const plan: PlanState = { id: nextId++, answers: new Array<PackedShapes | undefined>(tiles.length), open: tiles.length };
      let turn = 0;
      for (let start = 0; start < tiles.length; start += batchSize) {
        const indices: number[] = [];
        for (let index = start; index < Math.min(tiles.length, start + batchSize); index += 1) indices.push(index);
        const batch: Batch = { plan, indices };
        if (!pool) {
          giveUp(batch);
          continue;
        }
        const slot = pool[turn++ % pool.length];
        const message: SurfacePlanRequest = {
          kind: 'plan',
          id: nextId++,
          plan: plan.id,
          tiles: indices.map((index) => ({ box: tiles[index].box, runs: packRuns(tiles[index].runs) })),
        };
        if (send(slot, message, requestTransfers(message))) slot.sent.set(message.id, batch);
        else giveUp(batch);
      }
      return {
        settled: () => plan.open <= 0,
        take(index) {
          const packed = plan.answers[index];
          if (!packed) return undefined;
          plan.answers[index] = undefined;
          return unpackShapes(packed);
        },
        cancel() {
          plan.answers.fill(undefined);
          if (plan.open <= 0) return;
          for (const slot of [...(pool ?? [])]) {
            let had = false;
            for (const [id, batch] of slot.sent) {
              if (batch.plan !== plan) continue;
              slot.sent.delete(id);
              giveUp(batch);
              had = true;
            }
            if (had) send(slot, { kind: 'cancel', plan: plan.id });
          }
        },
      };
    },

    dispose() {
      for (const slot of pool ?? []) {
        slot.worker.onmessage = null;
        slot.worker.onerror = null;
        slot.worker.terminate();
        for (const batch of slot.sent.values()) giveUp(batch);
        slot.sent.clear();
      }
      pool = null;
    },
  };
}

/** The page's pool, shared by every world on it (the shader warm-up's as well as the one on
 * screen), so the workers and the WebAssembly in each are started once. A world's plans
 * are dropped when its build is, which is all a world's teardown needs of it. */
export const surfacePlanClient = createSurfacePlanClient();
