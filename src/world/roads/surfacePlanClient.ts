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
import type { Box, Polygon } from './polygonOps';
import type { SidewalkInputs, SurfaceTileRequest, SurfaceWay } from './roadSurface';
import {
  packRuns,
  packSidewalkInputs,
  requestTransfers,
  unpackShapes,
  unpackSidewalk,
  type PackedShapes,
  type SidewalkPlanRequest,
  type SurfacePlanMessage,
  type SurfacePlanRequest,
  type SurfaceWorkRequest,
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
  /** The tiles' sidewalks under way, or null when there are no workers to plan them. */
  sidewalks(tiles: readonly SidewalkInputs[]): SidewalkRequest | null;
  dispose(): void;
}

export interface SidewalkRequest {
  /** Every tile answered or given up on. */
  settled(): boolean;
  /** Whether the tile asked for at `index` has been answered or given up on. */
  done(index: number): boolean;
  /** The sidewalk of the tile at `index`, unpacked now and handed over once; undefined for one
   * not answered (yet, or ever). */
  take(index: number): Polygon[] | undefined;
  cancel(): void;
}

interface PlanState {
  id: number;
  answers: Array<PackedShapes | PackedPolygonsLike | undefined>;
  /** Per tile, answered or given up on. */
  closed: boolean[];
  /** Tiles neither answered nor given up on. */
  open: number;
}

type PackedPolygonsLike = Parameters<typeof unpackSidewalk>[0];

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
    for (const index of batch.indices) batch.plan.closed[index] = true;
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
    const answers = 'sidewalks' in response ? response.sidewalks : response.shapes;
    for (let index = 0; index < batch.indices.length; index += 1) {
      batch.plan.answers[batch.indices[index]] = answers[index];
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

  /** Deals `count` tiles' messages round the workers, a few a message. */
  const dispatch = (
    count: number,
    messageFor: (indices: number[]) => Omit<SurfacePlanRequest, 'id' | 'plan'> | Omit<SidewalkPlanRequest, 'id' | 'plan'>,
  ): { state: PlanState; cancel: () => void } | null => {
    if (!ensurePool()) return null;
    const state: PlanState = { id: nextId++, answers: new Array(count), closed: new Array(count).fill(false), open: count };
    let turn = 0;
    for (let start = 0; start < count; start += batchSize) {
      const indices: number[] = [];
      for (let index = start; index < Math.min(count, start + batchSize); index += 1) indices.push(index);
      const batch: Batch = { plan: state, indices };
      if (!pool) {
        giveUp(batch);
        continue;
      }
      const slot = pool[turn++ % pool.length];
      const message = { ...messageFor(indices), id: nextId++, plan: state.id } as SurfaceWorkRequest;
      if (send(slot, message, requestTransfers(message))) slot.sent.set(message.id, batch);
      else giveUp(batch);
    }
    return {
      state,
      cancel() {
        state.answers.fill(undefined);
        if (state.open <= 0) return;
        for (const slot of [...(pool ?? [])]) {
          let had = false;
          for (const [id, batch] of slot.sent) {
            if (batch.plan !== state) continue;
            slot.sent.delete(id);
            giveUp(batch);
            had = true;
          }
          if (had) send(slot, { kind: 'cancel', plan: state.id });
        }
      },
    };
  };

  return {
    plan(tiles) {
      const plan = dispatch(tiles.length, (indices) => ({
        kind: 'plan',
        tiles: indices.map((index) => ({ box: tiles[index].box, runs: packRuns(tiles[index].runs) })),
      }));
      if (!plan) return null;
      return {
        settled: () => plan.state.open <= 0,
        take(index) {
          const packed = plan.state.answers[index] as PackedShapes | undefined;
          if (!packed) return undefined;
          plan.state.answers[index] = undefined;
          return unpackShapes(packed);
        },
        cancel: plan.cancel,
      };
    },

    sidewalks(tiles) {
      const plan = dispatch(tiles.length, (indices) => ({
        kind: 'sidewalk',
        tiles: indices.map((index) => packSidewalkInputs(tiles[index])),
      }));
      if (!plan) return null;
      return {
        settled: () => plan.state.open <= 0,
        done: (index) => plan.state.closed[index] === true,
        take(index) {
          const packed = plan.state.answers[index] as PackedPolygonsLike | undefined;
          if (!packed) return undefined;
          plan.state.answers[index] = undefined;
          return unpackSidewalk(packed);
        },
        cancel: plan.cancel,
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
