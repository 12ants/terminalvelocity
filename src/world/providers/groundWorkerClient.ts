/**
 * The main thread's side of the ground worker (ground.worker.ts): one worker for the page,
 * asked for each snapshot's ground with a `load` and a `grade` (groundProtocol.ts).
 *
 * One worker, not a pool: a snapshot's ground is a few tiles and well under a second of
 * work, and two loads in flight (the foreground one and a preload) interleave in it as
 * their fetches do. A worker that fails is let go with every load it had, and each of them
 * is then the main thread's to do (snapshotGround.ts): losing the worker costs time, never
 * ground.
 */
import type { LocalBounds, WorldElevation } from '@/world/terrain/elevation';
import type { GradingStreet } from '@/world/terrain/roadGrading';
import type { LngLat } from '@/world/types';
import type { ElevationLoadOptions } from './elevationSource';
import {
  packStreets,
  streetTransfers,
  type GroundMessage,
  type GroundResponse,
} from './groundProtocol';

export interface GroundWorkerLike {
  onmessage: ((event: MessageEvent<GroundResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: GroundMessage, transfer: Transferable[]): void;
  terminate(): void;
}

/** One snapshot's ground, loading in the worker. */
export interface GroundLoad {
  /** The ground graded under `streets`, or undefined when there is none to be had. Rejects
   * when the worker could not do it, which the caller then does itself. */
  grade(streets: readonly GradingStreet[] | null): Promise<WorldElevation | undefined>;
  /** Not wanted after all: the worker drops it, and a grade under way never settles. */
  cancel(): void;
}

export interface GroundWorkerClient {
  /** The load under way, or null when there is no worker to take it. */
  load(origin: LngLat, bounds: LocalBounds, options: ElevationLoadOptions): GroundLoad | null;
  dispose(): void;
}

interface Waiting {
  resolve(elevation: WorldElevation | undefined): void;
  reject(error: Error): void;
}

const defaultWorkerFactory = (): GroundWorkerLike => {
  if (typeof Worker === 'undefined') throw new Error('Web Workers are unavailable');
  return new Worker(new URL('./ground.worker.ts', import.meta.url), { type: 'module' });
};

export function createGroundWorkerClient(
  workerFactory: () => GroundWorkerLike = defaultWorkerFactory,
): GroundWorkerClient {
  /** undefined until first asked for; null once there is none to be had. */
  let worker: GroundWorkerLike | null | undefined;
  let nextId = 1;
  const waiting = new Map<number, Waiting>();

  const fail = (reason: string) => {
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    }
    worker = null;
    for (const entry of waiting.values()) entry.reject(new Error(reason));
    waiting.clear();
  };

  const ensureWorker = (): GroundWorkerLike | null => {
    if (worker !== undefined) return worker;
    try {
      worker = workerFactory();
    } catch {
      worker = null;
      return null;
    }
    worker.onmessage = ({ data }) => {
      const entry = waiting.get(data.id);
      if (!entry) return;
      waiting.delete(data.id);
      if (data.ok) entry.resolve(data.elevation ?? undefined);
      else entry.reject(new Error(data.error));
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      fail(event.message || 'the ground worker failed');
    };
    return worker;
  };

  const send = (message: GroundMessage, transfer: Transferable[] = []): boolean => {
    const target = ensureWorker();
    if (!target) return false;
    try {
      target.postMessage(message, transfer);
      return true;
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  return {
    load(origin, bounds, options) {
      const id = nextId;
      nextId += 1;
      if (!send({ kind: 'load', id, origin, bounds, options })) return null;
      let asked = false;
      let cancelled = false;
      return {
        grade(streets) {
          if (cancelled) return new Promise(() => {});
          if (asked) return Promise.reject(new Error('a ground load is graded once'));
          asked = true;
          return new Promise<WorldElevation | undefined>((resolve, reject) => {
            waiting.set(id, { resolve, reject });
            const packed = streets && streets.length ? packStreets(streets) : null;
            if (!send({ kind: 'grade', id, streets: packed }, streetTransfers(packed))) {
              waiting.delete(id);
              reject(new Error('the ground worker is gone'));
            }
          });
        },
        cancel() {
          if (cancelled) return;
          cancelled = true;
          waiting.delete(id);
          if (worker) send({ kind: 'cancel', id });
        },
      };
    },
    dispose() {
      fail('disposed');
    },
  };
}

/** The page's ground worker, started on the first snapshot that wants ground. */
export const groundWorkerClient = createGroundWorkerClient();
