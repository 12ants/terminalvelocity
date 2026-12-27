/**
 * What a map snapshot is worked into before the player can stand in it: the generated data,
 * the ground, and the water over it.
 *
 * A streamed snapshot arrives in the middle of a drive. All of this used to be done in the
 * one handler that received it: 107 ms by day in the city and 109 by night with the processor
 * slowed three times (2026-12-27), the longest single stop of either drive but for memory
 * clean-ups. In slices, a little a frame, the old snapshot stays the one played in until the
 * new one is whole.
 */
import type { WorldData } from '@/world/types';
import type { RenderOptions } from '@/world/render/renderOptions';
import { buildGroundIndexJob, type TerrainIndex } from '@/world/terrain/terrain';
import { buildWaterIndexJob, type WaterIndex } from '@/world/terrain/waterIndex';
import { applyWorldGenerationJob } from '@/world/worldGeneration';

export interface ArrivedSnapshot {
  data: WorldData;
  ground: TerrainIndex;
  water: WaterIndex;
}

export type SnapshotSettings = Pick<RenderOptions, 'world' | 'parks' | 'terrain'>;

/** Of a frame, milliseconds. The slices come to some thirty in the city, so the snapshot is a
 * quarter of a second later: it was asked for hundreds of metres ahead. */
const ARRIVAL_BUDGET_MS = 2;
/** A hidden page draws no frames, and a load must still come in. */
const NO_FRAME_MS = 250;

export function* arriveJob(loaded: WorldData, settings: SnapshotSettings): Generator<void, ArrivedSnapshot, void> {
  const data = yield* applyWorldGenerationJob(loaded, settings.world);
  yield;
  const ground = yield* buildGroundIndexJob(settings.parks, data, settings.terrain);
  yield;
  const water = yield* buildWaterIndexJob(data.water, ground);
  return { data, ground, water };
}

/** Straight through, for a load behind the curtain. */
export function arriveNow(loaded: WorldData, settings: SnapshotSettings): ArrivedSnapshot {
  const job = arriveJob(loaded, settings);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** The next frame, or soon after without one. */
export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    let frame = 0;
    const timer = setTimeout(() => { cancelAnimationFrame(frame); resolve(); }, NO_FRAME_MS);
    frame = requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
  });
}

/** A budget's worth a frame. Null when `wanted` says no on the way: a newer load took over. */
export async function arriveOverFrames(
  loaded: WorldData, settings: SnapshotSettings, wanted: () => boolean,
  frame: () => Promise<void> = nextFrame, now: () => number = () => performance.now(),
): Promise<ArrivedSnapshot | null> {
  const job = arriveJob(loaded, settings);
  for (;;) {
    await frame();
    if (!wanted()) return null;
    const until = now() + ARRIVAL_BUDGET_MS;
    do {
      const step = job.next();
      if (step.done) return step.value;
    } while (now() < until);
  }
}
