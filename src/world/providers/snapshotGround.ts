/**
 * A snapshot's ground, loaded beside its map data and graded under its streets once the
 * two meet: in the ground worker (groundWorkerClient.ts) where there is one, else here on
 * the main thread.
 *
 * Measured on a teleport under software rendering (Nacka, 2026-12-09), the ground's own
 * work on the main thread was some 150 ms: 40 of decoding, 8 of resampling, 90 of grading.
 * It took 7 s, because every tile's decode and every slice of the grading waited for the
 * main thread to come back from drawing a frame, and the player stood on the old ground for
 * those seconds after the map data was in. In the worker it waits on nothing drawn.
 */
import { landmarkRectsIn } from '@/world/landmarks/landmarkGround';
import type { LandmarkRect } from '@/world/landmarks/landmarkPlaces';
import { elevationLattice, type LocalBounds, type WorldElevation } from '@/world/terrain/elevation';
import { taggedElevationJob, withTaggedTops } from '@/world/terrain/taggedHeights';
import { layShoresJob } from '@/world/terrain/shoreGround';
import { gradeElevationUnderStreetsJob } from '@/world/terrain/roadGrading';
import { gradingStreets, type GradedRoad } from '@/world/terrain/gradedStreets';
import type { LngLat, WorldArea, WorldHeightTag } from '@/world/types';
import {
  loadWorldElevation,
  runOnMainThread,
  snapshotElevationArea,
  type ElevationLoadOptions,
} from './elevationSource';
import { groundWorkerClient, type GroundWorkerClient } from './groundWorkerClient';
import { lookupPrecomputedGround, streetsFingerprint } from './precomputedGround';

interface Groundable {
  elevation?: WorldElevation;
  roads?: readonly GradedRoad[];
  heights?: readonly WorldHeightTag[];
  water?: readonly WorldArea[];
}

type Attach = <T extends Groundable>(data: T) => Promise<T>;

/** `attach`, and the ground it brings then laid down to the water along every shore. Here
 * and not in the worker or the bake, neither of which has the water: they grade by streets. */
const withShores = (attach: Attach, origin: LngLat, signal: AbortSignal): Attach => async (data) => {
  const grounded = await attach(data);
  if (!grounded.elevation || !data.water?.length) return grounded;
  const { minX, minZ, cellSize, columns, rows } = grounded.elevation;
  const landmarks = landmarkRectsIn(origin, { minX, minZ, maxX: minX + (columns - 1) * cellSize, maxZ: minZ + (rows - 1) * cellSize });
  return { ...grounded, elevation: await runOnMainThread(layShoresJob(grounded.elevation, data.water, landmarks), signal) };
};

/**
 * `startSnapshotElevation` for a load that may be of a place whose ground was baked by the
 * build: that ground where it is exactly the one wanted, the live one otherwise.
 *
 * The live load waits for the manifest to say there is none baked, so the tiles are not
 * fetched for nothing. The map data's lookup reads the same manifest, once a session, so
 * that is one request on the first load and none after.
 */
export function startPlaceElevation(
  origin: LngLat,
  center: LngLat,
  radius: number,
  corridor: { from: LngLat; to: LngLat; padMeters: number } | undefined,
  signal: AbortSignal,
  cellOrOptions: number | ElevationLoadOptions,
  client: GroundWorkerClient = groundWorkerClient,
): Attach {
  const live = () => startSurveyedElevation(origin, center, radius, corridor, signal, cellOrOptions, client);
  // A ribbon along a route is centred on wherever the bus is, and ground raised from the
  // map's own tags has no tiles to save: neither is baked.
  if (corridor || (typeof cellOrOptions === 'object' && cellOrOptions.tagged)) {
    return startSnapshotElevation(origin, center, radius, corridor, signal, cellOrOptions, client);
  }
  const { bounds, options } = snapshotElevationArea(origin, center, radius, corridor, cellOrOptions);
  const starting = lookupPrecomputedGround(origin, bounds, options, signal)
    .then((baked) => ({ baked, attach: baked || signal.aborted ? null : live() }));

  return withShores(async (data) => {
    const { baked, attach } = await untilAborted(starting, signal);
    if (attach) return attach(data);
    if (baked && streetsFingerprint(gradingStreets(data.roads ?? [])) === baked.streets) {
      return { ...data, elevation: baked.elevation };
    }
    return live()(data);
  }, origin, signal);
}

/**
 * Starts loading the ground for the snapshot a provider is about to be asked for, so the
 * two load side by side, and returns a function that attaches it once the snapshot is in.
 *
 * A failure is a flat snapshot (see elevationSource.ts), so a load whose vector tiles fail
 * first leaves nothing unhandled; the attach rethrows only the abort, which is the caller's
 * own.
 */
export function startSnapshotElevation(
  origin: LngLat,
  center: LngLat,
  radius: number,
  corridor: { from: LngLat; to: LngLat; padMeters: number } | undefined,
  signal: AbortSignal,
  cellOrOptions: number | ElevationLoadOptions,
  client: GroundWorkerClient = groundWorkerClient,
): Attach {
  const attach = startSurveyedElevation(origin, center, radius, corridor, signal, cellOrOptions, client);
  // Raised from the map's own tags, the ground is at 0 along the water already.
  return typeof cellOrOptions === 'object' && cellOrOptions.tagged ? attach : withShores(attach, origin, signal);
}

/** The ground as surveyed and graded, before its shores. */
function startSurveyedElevation(
  origin: LngLat,
  center: LngLat,
  radius: number,
  corridor: { from: LngLat; to: LngLat; padMeters: number } | undefined,
  signal: AbortSignal,
  cellOrOptions: number | ElevationLoadOptions,
  client: GroundWorkerClient,
): Attach {
  const { bounds, options } = snapshotElevationArea(origin, center, radius, corridor, cellOrOptions);
  if (options.tagged) return attachTaggedGround(origin, bounds, options.outerCellSize, signal);
  const offloaded = signal.aborted ? null : client.load(origin, bounds, options);
  if (!offloaded) return attachOnMainThread(loadOnMainThread(origin, bounds, options, signal), landmarkRectsIn(origin, bounds), signal);
  const cancel = () => offloaded.cancel();
  signal.addEventListener('abort', cancel, { once: true });

  return async (data) => {
    if (signal.aborted) throw signal.reason;
    // Classed here, by the road style tables the worker does without (gradedStreets.ts).
    const streets = data.roads?.length ? gradingStreets(data.roads) : null;
    let elevation: WorldElevation | undefined;
    try {
      elevation = await untilAborted(offloaded.grade(streets), signal);
    } catch {
      if (signal.aborted) throw signal.reason;
      // The worker could not do it: this snapshot's ground is the main thread's after all.
      return attachOnMainThread(loadOnMainThread(origin, bounds, options, signal), landmarkRectsIn(origin, bounds), signal)(data);
    } finally {
      signal.removeEventListener('abort', cancel);
    }
    return elevation ? { ...data, elevation } : data;
  };
}

function loadOnMainThread(
  origin: LngLat,
  bounds: LocalBounds,
  options: ElevationLoadOptions,
  signal: AbortSignal,
): Promise<WorldElevation | undefined> {
  return loadWorldElevation(origin, bounds, signal, options).catch(() => undefined);
}

function attachOnMainThread(loading: Promise<WorldElevation | undefined>, landmarks: readonly LandmarkRect[], signal: AbortSignal): Attach {
  return async (data) => {
    const elevation = await loading;
    if (signal.aborted) throw signal.reason;
    if (!elevation) return data;
    // Graded here, where the roads and the ground first meet: every reader of the snapshot's
    // ground, the renderer and the physics alike, then stands on the one surface.
    const streets = data.roads?.length ? gradingStreets(data.roads) : [];
    const graded = await runOnMainThread(gradeElevationUnderStreetsJob(elevation, streets, landmarks), signal);
    return { ...data, elevation: graded };
  };
}

/** The ground the map data itself says (terrain/taggedHeights.ts): nothing to load beside
 * it, so all of it waits for the data. Here rather than in the worker, which would need the
 * water sent to it as well as the streets. A place with no height tag stays flat. */
function attachTaggedGround(origin: LngLat, bounds: LocalBounds, cellSize: number, signal: AbortSignal): Attach {
  return async (data) => {
    if (signal.aborted) throw signal.reason;
    const lattice = data.heights?.length ? elevationLattice(bounds, cellSize) : null;
    if (!lattice || !data.heights) return data;
    const raised = await runOnMainThread(taggedElevationJob(lattice, data.heights, data.water ?? []), signal);
    if (!raised) return data;
    const grounded = await attachOnMainThread(Promise.resolve(raised.elevation), landmarkRectsIn(origin, bounds), signal)(data);
    return grounded.elevation ? { ...grounded, elevation: withTaggedTops(grounded.elevation, raised.tops) } : grounded;
  };
}

/** `promise`, or the abort's reason as soon as `signal` aborts. */
function untilAborted<V>(promise: Promise<V>, signal: AbortSignal): Promise<V> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<V>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error);
      },
    );
  });
}
