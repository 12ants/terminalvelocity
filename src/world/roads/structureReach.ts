/**
 * Connected bridge and railway chain closure so roads, viaducts, and train tracks are not
 * cut off mid-span or mid-line at an arbitrary draw radius.
 *
 * Vector tiles split every road and railway at z14 tile boundaries (~1.25 km at Stockholm).
 * Filtering ways independently by distance slices multi-way bridges mid-water and breaks
 * train corridors well inside the already-fetched 5x5 tile snapshot. Starting from the ways
 * inside the draw reach, this module walks shared endpoints across bridges (plus their
 * abutting ground ramps) and rail lines out to a generous structural cap inside the snapshot.
 */
import { createSpatialGridJob } from '@/world/spatialGrid';
import { railAsRoad } from '@/world/rails/railStyle';
import { roadReaches } from './roadClearance';
import type { LocalPoint, WorldRailway, WorldRoad } from '@/world/types';

/** Extra reach past the main road draw radius used to finish connected bridge chains and
 * their abutting ground approach streets. */
export const BRIDGE_CHAIN_EXTENSION_METERS = 600;

/** Maximum reach from the build anchor for connected railway corridors inside the loaded
 * snapshot (~2.5 km tile footprint at Stockholm). */
export const RAIL_CHAIN_REACH_METERS = 2_200;

/** Extra context pad around drawn roads handed to road elevation profiling so edge bridges
 * still see the streets crossing under them and their approach ramps. */
export const PROFILE_PAD_METERS = 400;

/** Endpoint snap tolerance for joining bridge ways and their ground abutments (matches
 * roadElevationProfile's junction snap tolerance with margin for tile-edge rounding). */
const BRIDGE_SNAP_METERS = 1.0;

/** Endpoint snap tolerance for joining connected railway ways (matches trainNetwork's JOIN_METERS). */
const RAIL_SNAP_METERS = 1.5;

const ITEMS_PER_SLICE = 250;

export function isBridgeWay(road: Pick<WorldRoad, 'structure' | 'layer'>): boolean {
  return road.structure === 'bridge' || (road.layer ?? 0) > 0;
}

interface EndpointRef {
  index: number;
  point: LocalPoint;
}

function* buildEndpointGridJob(
  ways: ReadonlyArray<{ points: readonly LocalPoint[] }>,
  snapMeters: number,
) {
  const refs: EndpointRef[] = [];
  for (let index = 0; index < ways.length; index += 1) {
    const pts = ways[index].points;
    if (pts.length < 2) continue;
    refs.push({ index, point: pts[0] });
    refs.push({ index, point: pts[pts.length - 1] });
  }
  return yield* createSpatialGridJob(refs, (ref) => ({
    minX: ref.point.x - snapMeters,
    maxX: ref.point.x + snapMeters,
    minZ: ref.point.z - snapMeters,
    maxZ: ref.point.z + snapMeters,
  }), { cellMeters: 16 });
}

/**
 * Starting from `initialIds`, walks connected bridge ways across shared endpoints so no
 * bridge is cut off mid-span, and pulls in each bridge chain's abutting ground approach
 * roads (without walking further across ordinary street grids).
 */
export function* extendConnectedBridgeChainsJob(
  allRoads: readonly WorldRoad[],
  initialIds: ReadonlySet<string>,
  anchor: LocalPoint,
  maxReach: number,
): Generator<void, WorldRoad[], void> {
  const included = new Set<number>();
  const queue: number[] = [];
  for (let i = 0; i < allRoads.length; i += 1) {
    if (!initialIds.has(allRoads[i].id)) continue;
    included.add(i);
    if (isBridgeWay(allRoads[i])) queue.push(i);
  }
  if (!queue.length) {
    return allRoads.filter((_, index) => included.has(index));
  }
  const grid = yield* buildEndpointGridJob(allRoads, BRIDGE_SNAP_METERS);
  const visitedBridges = new Set<number>(queue);
  const snapSq = BRIDGE_SNAP_METERS * BRIDGE_SNAP_METERS;
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let processed = 0;

  for (let head = 0; head < queue.length; head += 1) {
    if (processed >= ITEMS_PER_SLICE) {
      processed = 0;
      yield;
    }
    processed += 1;
    const road = allRoads[queue[head]];
    if (road.points.length < 2) continue;
    const endpoints = [road.points[0], road.points[road.points.length - 1]];
    for (const end of endpoints) {
      box.minX = end.x - BRIDGE_SNAP_METERS;
      box.maxX = end.x + BRIDGE_SNAP_METERS;
      box.minZ = end.z - BRIDGE_SNAP_METERS;
      box.maxZ = end.z + BRIDGE_SNAP_METERS;
      grid.forEachNear(box, (ref) => {
        if (included.has(ref.index) && visitedBridges.has(ref.index)) return;
        const dx = ref.point.x - end.x;
        const dz = ref.point.z - end.z;
        if (dx * dx + dz * dz > snapSq) return;
        const candidate = allRoads[ref.index];
        if (!roadReaches(candidate, anchor, maxReach)) return;
        included.add(ref.index);
        if (isBridgeWay(candidate) && !visitedBridges.has(ref.index)) {
          visitedBridges.add(ref.index);
          queue.push(ref.index);
        }
      });
    }
  }
  return allRoads.filter((_, index) => included.has(index));
}

/**
 * Starting from `initialIds`, walks connected railway ways of the same kind across shared
 * endpoints out to `maxReach` so rail corridors and train runs stay unbroken out to the
 * snapshot's loaded tile edge.
 */
export function* extendConnectedRailChainsJob(
  allRails: readonly WorldRailway[],
  initialIds: ReadonlySet<string>,
  anchor: LocalPoint,
  maxReach: number,
): Generator<void, WorldRailway[], void> {
  const included = new Set<number>();
  const queue: number[] = [];
  for (let i = 0; i < allRails.length; i += 1) {
    if (!initialIds.has(allRails[i].id)) continue;
    included.add(i);
    queue.push(i);
  }
  if (!queue.length) return [];
  const grid = yield* buildEndpointGridJob(allRails, RAIL_SNAP_METERS);
  const snapSq = RAIL_SNAP_METERS * RAIL_SNAP_METERS;
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let processed = 0;

  for (let head = 0; head < queue.length; head += 1) {
    if (processed >= ITEMS_PER_SLICE) {
      processed = 0;
      yield;
    }
    processed += 1;
    const rail = allRails[queue[head]];
    if (rail.points.length < 2) continue;
    const endpoints = [rail.points[0], rail.points[rail.points.length - 1]];
    for (const end of endpoints) {
      box.minX = end.x - RAIL_SNAP_METERS;
      box.maxX = end.x + RAIL_SNAP_METERS;
      box.minZ = end.z - RAIL_SNAP_METERS;
      box.maxZ = end.z + RAIL_SNAP_METERS;
      grid.forEachNear(box, (ref) => {
        if (included.has(ref.index)) return;
        const candidate = allRails[ref.index];
        if (candidate.kind !== rail.kind) return;
        const dx = ref.point.x - end.x;
        const dz = ref.point.z - end.z;
        if (dx * dx + dz * dz > snapSq) return;
        if (!roadReaches(railAsRoad(candidate), anchor, maxReach)) return;
        included.add(ref.index);
        queue.push(ref.index);
      });
    }
  }
  return allRails.filter((_, index) => included.has(index));
}

/**
 * Detects whether a point sits near the outer rim of the snapshot's loaded road/rail
 * bounding box (no adjacent tile in the snapshot beyond it). Used by `structureDatumsJob`
 * so a bridge cut by the snapshot's outer tile edge holds its connected deck height rather
 * than collapsing down to water level.
 */
export function snapshotBoundaryTest(
  roads: readonly Pick<WorldRoad, 'points'>[],
  rails: readonly Pick<WorldRailway, 'points'>[] = [],
  marginMeters = 48,
): (x: number, z: number) => boolean {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const scan = (list: readonly Pick<WorldRoad, 'points'>[]) => {
    for (const way of list) {
      for (const p of way.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
    }
  };
  scan(roads);
  scan(rails);
  if (!Number.isFinite(minX) || maxX - minX < marginMeters * 4 || maxZ - minZ < marginMeters * 4) {
    return () => false;
  }
  return (x, z) => (
    x <= minX + marginMeters
    || x >= maxX - marginMeters
    || z <= minZ + marginMeters
    || z >= maxZ - marginMeters
  );
}
