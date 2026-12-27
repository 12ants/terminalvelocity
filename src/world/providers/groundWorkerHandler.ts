/**
 * What the ground worker does with its messages (groundProtocol.ts), apart from the worker
 * itself (ground.worker.ts) so it can be run in a test.
 *
 * Loads run side by side, as fetches do; the resampling and grading in them are worked a
 * stretch at a time, so a cancel or a later snapshot's tiles are read between stretches
 * rather than after a whole grading.
 */
import { landmarkRectsIn } from '@/world/landmarks/landmarkGround';
import type { LandmarkRect } from '@/world/landmarks/landmarkPlaces';
import { gradeElevationUnderStreetsJob } from '@/world/terrain/roadGrading';
import type { WorldElevation } from '@/world/terrain/elevation';
import { canDecodeElevation, loadWorldElevation, sliceRunner, type SliceRunner } from './elevationSource';
import {
  elevationTransfers,
  unpackStreets,
  type GroundMessage,
  type GroundResponse,
} from './groundProtocol';

/** Milliseconds worked before the worker reads its messages again. Nothing is drawn here,
 * so it only bounds how late a cancel is read. */
const WORKER_SLICE_MS = 30;

/** A load nobody asked to grade or cancel in this long is let go: its map data failed, and
 * the caller that would have graded it is gone. */
const GROUND_LOAD_TTL_MS = 5 * 60_000;

interface Load {
  controller: AbortController;
  elevation: Promise<WorldElevation | undefined>;
  landmarks: LandmarkRect[];
  startedAt: number;
}

export type GroundPost = (response: GroundResponse, transfer: Transferable[]) => void;

/** A message tick, which unlike a timer is not clamped once nested. */
function messageTick(): () => Promise<void> {
  if (typeof MessageChannel === 'undefined') return () => new Promise((resolve) => { setTimeout(resolve, 0); });
  const channel = new MessageChannel();
  const waiting: Array<() => void> = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  return () => new Promise<void>((resolve) => {
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });
}

export function createGroundWorkerHandler(
  post: GroundPost,
  run: SliceRunner = sliceRunner(WORKER_SLICE_MS, messageTick()),
): (message: GroundMessage) => void {
  const loads = new Map<number, Load>();

  const sweep = (now: number) => {
    for (const [id, load] of loads) {
      if (now - load.startedAt < GROUND_LOAD_TTL_MS) continue;
      load.controller.abort();
      loads.delete(id);
    }
  };

  const answer = async (id: number, load: Load, streets: Parameters<typeof unpackStreets>[0] | null) => {
    const { signal } = load.controller;
    try {
      if (!canDecodeElevation()) {
        post({ id, ok: false, error: 'no WebP decoder in the worker' }, []);
        return;
      }
      const elevation = await load.elevation;
      if (signal.aborted) return;
      const graded = elevation
        ? await run(gradeElevationUnderStreetsJob(elevation, streets ? unpackStreets(streets) : [], load.landmarks), signal)
        : elevation;
      const response: GroundResponse = { id, ok: true, elevation: graded ?? null };
      post(response, elevationTransfers(response.elevation));
    } catch (error) {
      if (signal.aborted) return;
      post({ id, ok: false, error: error instanceof Error ? error.message : String(error) }, []);
    } finally {
      loads.delete(id);
    }
  };

  return (message) => {
    if (message.kind === 'load') {
      const now = performance.now();
      sweep(now);
      const controller = new AbortController();
      const elevation = loadWorldElevation(message.origin, message.bounds, controller.signal, message.options, run)
        // A load that fails is a snapshot with no ground, as on the main thread; an abort is
        // only ever this worker's own, for a load nobody will answer.
        .catch(() => undefined);
      loads.set(message.id, { controller, elevation, landmarks: landmarkRectsIn(message.origin, message.bounds), startedAt: now });
      return;
    }
    const load = loads.get(message.id);
    if (message.kind === 'cancel') {
      load?.controller.abort();
      loads.delete(message.id);
      return;
    }
    if (!load) {
      post({ id: message.id, ok: false, error: 'no such load' }, []);
      return;
    }
    void answer(message.id, load, message.streets);
  };
}
