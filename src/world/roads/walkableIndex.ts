/**
 * Where someone stepping out of a door can walk to: the carriageways, the pavements along
 * them and the paths, filed once per snapshot so a wall can ask how far out of it the
 * nearest one is.
 *
 * A door the map does not place went in the middle of the longest wall, which is as often
 * the courtyard or the back garden as the street: measured on the shipped tiles round five
 * places from Nacka to Gamla stan, one door in seven had a neighbour's wall or the water
 * straight ahead of it, and round Nacka four in five were more than ten metres from
 * anything to walk on or had a wall in the way. The door now goes on the wall this index
 * finds the street from (doorPlacement.ts), and the pavement is grown to it
 * (doorPaving.ts).
 *
 * Per snapshot, not per build: the answer picks a building's door, and a door that moved
 * when the player walked a few metres and the build's road set changed would be a door
 * that jumps. So it files `data.roads`, every way at grade, the same for every build of
 * the snapshot, in slices: Nacka's snapshot is some ninety thousand segments, which a
 * single `createSpatialGrid` call files in about 120ms.
 */
import { pointInRing, segmentsCross } from '@/world/geo';
import type { LocalPoint, WorldArea, WorldBuilding, WorldRoad } from '@/world/types';
import { forEachBuildingNear, isInAnyWater } from './roadClearance';
import { getRoadFamily, getRoadStyleKey, PIER_KIND } from './roadStyle';
import { hypot2 } from '@/world/hypot';

/** `pavement`: a carriageway's sidewalk. `street`: a carriageway with a verge, walked at
 * its edge, as a suburb's street is. `path`: a footway, gravel or paved. */
export type WalkableKind = 'pavement' | 'street' | 'path';

export interface WalkableReach {
  /** Metres from the query point out to the surface's edge, along `dirX`/`dirZ`. */
  distance: number;
  kind: WalkableKind;
  /** Unit direction walked: straight out, or turned toward a street past the corner. */
  dirX: number;
  dirZ: number;
}

export interface WalkableIndex {
  /**
   * The nearest walkable surface out from (x, z), facing (outwardX, outwardZ), within
   * `maxDistance`, along a line no building or water crosses; or null. The point should
   * stand a few centimetres off its own wall, so that wall is not counted in the way.
   */
  reachFrom(x: number, z: number, outwardX: number, outwardZ: number, maxDistance: number): WalkableReach | null;
}

/** A segment and everything within `reach` of it: a strip with round ends. */
export interface Capsule<T> {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  reach: number;
  tag: T;
}

export interface CapsuleHit<T> {
  /** Distance along the ray to where it first comes within reach of the capsule. */
  t: number;
  capsule: Capsule<T>;
}

/** Capsules filed by area, for asking what a straight line out from a point runs into. */
export interface CapsuleGrid<T> {
  /** Every capsule the ray from (x, z) along unit (dirX, dirZ) meets within `maxDistance`,
   * appended to `out` once each, in no order. */
  hitsAlong(x: number, z: number, dirX: number, dirZ: number, maxDistance: number, out: Array<CapsuleHit<T>>): void;
}

/**
 * Directions tried from a wall, in radians either side of straight out. A street that runs
 * past the building's end is reached by stepping out and turning toward it, not by going
 * through the wall it is beside; 35 degrees is as far as a door still reads as facing it.
 */
export const DOOR_SPREAD = [0, (35 * Math.PI) / 180, (-35 * Math.PI) / 180];
/** Side of a cell. A query is a line up to forty metres long, in a few cells. */
const CELL_METERS = 32;
/** Road segments filed between two yields. Counted in segments, not roads: each asks the
 * surface plan for its pavement, and 800 roads were a 24ms slice where they were long ones. */
const SEGMENTS_PER_SLICE = 1500;
/** Capsules filed between two yields. */
const CAPSULES_PER_SLICE = 3_000;
/** Water is checked this often along the way to a hit: a lake's edge, not a ditch. */
const WATER_STEP = 2;

const EMPTY_GRID: CapsuleGrid<never> = { hitsAlong: () => undefined };
const EMPTY: WalkableIndex = { reachFrom: () => null };

/**
 * `capsules` filed in cells keyed `row * columns + column` over their own extent, in
 * slices. A query is range-checked before it builds a key: a column past the edge would
 * otherwise read the first column of the next row.
 */
export function* buildCapsuleGridJob<T>(capsules: ReadonlyArray<Capsule<T>>): Generator<void, CapsuleGrid<T>, void> {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const capsule of capsules) {
    minX = Math.min(minX, capsule.ax - capsule.reach, capsule.bx - capsule.reach);
    maxX = Math.max(maxX, capsule.ax + capsule.reach, capsule.bx + capsule.reach);
    minZ = Math.min(minZ, capsule.az - capsule.reach, capsule.bz - capsule.reach);
    maxZ = Math.max(maxZ, capsule.az + capsule.reach, capsule.bz + capsule.reach);
  }
  if (!capsules.length || !Number.isFinite(minX + maxX + minZ + maxZ)) return EMPTY_GRID;
  yield;
  const minCellX = Math.floor(minX / CELL_METERS);
  const minCellZ = Math.floor(minZ / CELL_METERS);
  const columns = Math.floor(maxX / CELL_METERS) - minCellX + 1;
  const rows = Math.floor(maxZ / CELL_METERS) - minCellZ + 1;
  const cells: Array<number[] | undefined> = new Array(columns * rows);
  for (let index = 0; index < capsules.length; index += 1) {
    const capsule = capsules[index];
    const fromX = Math.floor((Math.min(capsule.ax, capsule.bx) - capsule.reach) / CELL_METERS) - minCellX;
    const toX = Math.floor((Math.max(capsule.ax, capsule.bx) + capsule.reach) / CELL_METERS) - minCellX;
    const fromZ = Math.floor((Math.min(capsule.az, capsule.bz) - capsule.reach) / CELL_METERS) - minCellZ;
    const toZ = Math.floor((Math.max(capsule.az, capsule.bz) + capsule.reach) / CELL_METERS) - minCellZ;
    for (let row = fromZ; row <= toZ; row += 1) {
      for (let column = fromX; column <= toX; column += 1) {
        const key = row * columns + column;
        const bucket = cells[key];
        if (bucket) bucket.push(index);
        else cells[key] = [index];
      }
    }
    if ((index + 1) % CAPSULES_PER_SLICE === 0) yield;
  }

  // The query that last tested each capsule, so one in several cells is tested once.
  const stamps = new Uint32Array(capsules.length);
  let stamp = 0;
  return {
    hitsAlong(x, z, dirX, dirZ, maxDistance, out) {
      stamp += 1;
      const endX = x + dirX * maxDistance;
      const endZ = z + dirZ * maxDistance;
      const fromX = Math.max(Math.floor(Math.min(x, endX) / CELL_METERS) - minCellX, 0);
      const toX = Math.min(Math.floor(Math.max(x, endX) / CELL_METERS) - minCellX, columns - 1);
      const fromZ = Math.max(Math.floor(Math.min(z, endZ) / CELL_METERS) - minCellZ, 0);
      const toZ = Math.min(Math.floor(Math.max(z, endZ) / CELL_METERS) - minCellZ, rows - 1);
      for (let row = fromZ; row <= toZ; row += 1) {
        for (let column = fromX; column <= toX; column += 1) {
          const bucket = cells[row * columns + column];
          if (!bucket) continue;
          for (const index of bucket) {
            if (stamps[index] === stamp) continue;
            stamps[index] = stamp;
            const capsule = capsules[index];
            const t = rayCapsule(x, z, dirX, dirZ, capsule);
            if (t <= maxDistance) out.push({ t, capsule });
          }
        }
      }
    },
  };
}

/** A way someone on foot walks on or beside: at grade, so not a deck or a tunnel's bore,
 * and not a motorway or a trunk road, which the world gives no pavement (takesPavement)
 * and a door's footpath should not end on. */
function isWalkable(road: WorldRoad): boolean {
  return road.points.length >= 2 && road.width > 0 && road.kind !== PIER_KIND
    && road.structure !== 'bridge' && road.structure !== 'tunnel' && (road.layer ?? 0) === 0
    && getRoadStyleKey(road.kind) !== 'highway';
}

/** Building parts elevated at least this high clear a walking person's head (CHARACTER.height = 1.8m)
 * and do not block door sightlines or entry paths underneath them. */
const OVERHANG_CLEARANCE = 2.2;

/**
 * Whether the open line from (x, z) to (toX, toZ) crosses a wall of any of `buildings`
 * or runs over water. A building holding `inside`, a point just inside the wall the line
 * leaves, is that building or one traced over it (a duplicate, a building part, a mall
 * the map draws as several overlapping outlines) and is not in its own way: the outline
 * over it stands a few centimetres proud of the wall, and counted, it blocked every door
 * of the building it covers.
 */
export function lineBlocked(
  x: number,
  z: number,
  toX: number,
  toZ: number,
  buildings: WorldBuilding[],
  water: readonly WorldArea[],
  inside?: LocalPoint,
): boolean {
  let crossed = false;
  const from = { x, z };
  const to = { x: toX, z: toZ };
  forEachBuildingNear(
    { minX: Math.min(x, toX), maxX: Math.max(x, toX), minZ: Math.min(z, toZ), maxZ: Math.max(z, toZ) },
    buildings,
    (building) => {
      if (crossed) return;
      if ((building.minHeight ?? 0) >= OVERHANG_CLEARANCE) return;
      if (inside && building.rings[0] && pointInRing(inside, building.rings[0])) return;
      for (const ring of building.rings) {
        for (let index = 0; index < ring.length && !crossed; index += 1) {
          if (segmentsCross(from, to, ring[index], ring[(index + 1) % ring.length])) crossed = true;
        }
      }
    },
  );
  if (crossed || !water.length) return crossed;
  const length = hypot2(toX - x, toZ - z);
  for (let along = WATER_STEP; along < length; along += WATER_STEP) {
    const t = along / length;
    if (isInAnyWater(x + (toX - x) * t, z + (toZ - z) * t, water)) return true;
  }
  return false;
}

/** Minimal road-elevation view needed by buildWalkableIndexJob to skip bridge ramps and
 * tunnel cuttings without importing the full elevation profile module. */
export interface WalkableRoadProfile {
  tunnel?: 'tube' | 'approach';
  samples: ReadonlyArray<{ distanceAlong: number; height: number; grade?: number }>;
}

/** Lifts past this metre threshold have parapets or approach walls that block walking off
 * a doorway onto them. */
const WALKABLE_MAX_LIFT = 1.0;

function segmentLifted(profile: WalkableRoadProfile, along: number): boolean {
  if (profile.tunnel) return true;
  const samples = profile.samples;
  if (!samples.length) return false;
  let nearest = samples[0];
  let best = Math.abs(nearest.distanceAlong - along);
  for (let i = 1; i < samples.length; i += 1) {
    const delta = Math.abs(samples[i].distanceAlong - along);
    if (delta < best) {
      best = delta;
      nearest = samples[i];
    }
  }
  return Math.abs(nearest.height - (nearest.grade ?? 0)) > WALKABLE_MAX_LIFT;
}

/**
 * The walkable surfaces of `roads`. `pavementAt` is how far a carriageway's sidewalk
 * reaches past its kerb at a point of it, 0 where it has none (the surface plan's own
 * answer, threeWorld.ts).
 */
export function* buildWalkableIndexJob(
  roads: readonly WorldRoad[],
  buildings: WorldBuilding[],
  water: readonly WorldArea[],
  pavementAt: (road: WorldRoad, point: LocalPoint) => number,
  roadProfiles?: ReadonlyMap<string, WalkableRoadProfile>,
): Generator<void, WalkableIndex, void> {
  const capsules: Array<Capsule<WalkableKind>> = [];
  let filed = 0;
  for (let index = 0; index < roads.length; index += 1) {
    if (filed >= SEGMENTS_PER_SLICE) { filed = 0; yield; }
    const road = roads[index];
    filed += road.points.length;
    if (isWalkable(road)) {
      const profile = roadProfiles?.get(road.id);
      if (profile?.tunnel) continue;
      const path = getRoadFamily(road.kind) === 'path';
      const halfWidth = road.width / 2;
      let travelled = 0;
      for (let point = 1; point < road.points.length; point += 1) {
        const a = road.points[point - 1];
        const b = road.points[point];
        const span = hypot2(b.x - a.x, b.z - a.z);
        const midAlong = travelled + span * 0.5;
        travelled += span;
        if (profile && segmentLifted(profile, midAlong)) continue;
        const pavement = path ? 0 : pavementAt(road, { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
        capsules.push({
          ax: a.x, az: a.z, bx: b.x, bz: b.z,
          reach: halfWidth + pavement,
          tag: path ? 'path' : pavement > 0 ? 'pavement' : 'street',
        });
      }
    }
  }
  if (!capsules.length) return EMPTY;
  const grid = yield* buildCapsuleGridJob(capsules);
  const hits: Array<CapsuleHit<WalkableKind> & { dirX: number; dirZ: number }> = [];
  const found: Array<CapsuleHit<WalkableKind>> = [];
  return {
    reachFrom(x, z, outwardX, outwardZ, maxDistance) {
      hits.length = 0;
      for (const angle of DOOR_SPREAD) {
        const dirX = outwardX * Math.cos(angle) - outwardZ * Math.sin(angle);
        const dirZ = outwardX * Math.sin(angle) + outwardZ * Math.cos(angle);
        found.length = 0;
        grid.hitsAlong(x, z, dirX, dirZ, maxDistance, found);
        for (const hit of found) hits.push({ ...hit, dirX, dirZ });
      }
      if (!hits.length) return null;
      hits.sort((a, b) => a.t - b.t);
      // Just inside the wall the query stands off.
      const inside = { x: x - outwardX * 0.1, z: z - outwardZ * 0.1 };
      for (const hit of hits) {
        if (hit.t > 0 && lineBlocked(x, z, x + hit.dirX * hit.t, z + hit.dirZ * hit.t, buildings, water, inside)) continue;
        return { distance: hit.t, kind: hit.capsule.tag, dirX: hit.dirX, dirZ: hit.dirZ };
      }
      return null;
    },
  };
}

/** `buildWalkableIndexJob` run to the end. */
export function buildWalkableIndex(
  roads: readonly WorldRoad[],
  buildings: WorldBuilding[],
  water: readonly WorldArea[],
  pavementAt: (road: WorldRoad, point: LocalPoint) => number,
  roadProfiles?: ReadonlyMap<string, WalkableRoadProfile>,
): WalkableIndex {
  const job = buildWalkableIndexJob(roads, buildings, water, pavementAt, roadProfiles);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * How far along the ray from (x, z) in unit direction (dirX, dirZ) it first comes within
 * `segment.reach` of the segment: 0 if it starts there, Infinity if it never does. The
 * strip either side of the segment and the discs round its two ends, which together are
 * every point within reach of it.
 */
export function rayCapsule(
  x: number,
  z: number,
  dirX: number,
  dirZ: number,
  segment: Pick<Capsule<unknown>, 'ax' | 'az' | 'bx' | 'bz' | 'reach'>,
): number {
  const { ax, az, bx, bz, reach } = segment;
  let best = Infinity;
  const abX = bx - ax;
  const abZ = bz - az;
  const length = hypot2(abX, abZ);
  if (length > 1e-9) {
    const ux = abX / length;
    const uz = abZ / length;
    const across0 = (x - ax) * -uz + (z - az) * ux;
    const acrossRate = dirX * -uz + dirZ * ux;
    const along0 = (x - ax) * ux + (z - az) * uz;
    const alongRate = dirX * ux + dirZ * uz;
    let lo = 0;
    let hi = Infinity;
    if (Math.abs(acrossRate) < 1e-12) {
      if (Math.abs(across0) > reach) hi = -1;
    } else {
      const t1 = (-reach - across0) / acrossRate;
      const t2 = (reach - across0) / acrossRate;
      lo = Math.max(lo, Math.min(t1, t2));
      hi = Math.min(hi, Math.max(t1, t2));
    }
    if (Math.abs(alongRate) < 1e-12) {
      if (along0 < 0 || along0 > length) hi = -1;
    } else {
      const t1 = -along0 / alongRate;
      const t2 = (length - along0) / alongRate;
      lo = Math.max(lo, Math.min(t1, t2));
      hi = Math.min(hi, Math.max(t1, t2));
    }
    if (lo <= hi) best = lo;
  }
  const atA = rayDisc(x, z, dirX, dirZ, ax, az, reach);
  if (atA === 0) return 0;
  const atB = rayDisc(x, z, dirX, dirZ, bx, bz, reach);
  if (atB === 0) return 0;
  return Math.min(best, atA, atB);
}

/** How far along the ray it first comes within `reach` of (cx, cz): 0 if it starts there,
 * Infinity if it never does. A function of its own rather than a loop over the two ends,
 * which allocated three arrays a call on a test run for every capsule near every door. */
function rayDisc(x: number, z: number, dirX: number, dirZ: number, cx: number, cz: number, reach: number): number {
  const ox = x - cx;
  const oz = z - cz;
  const c = ox * ox + oz * oz - reach * reach;
  if (c <= 0) return 0;
  const b = dirX * ox + dirZ * oz;
  const discriminant = b * b - c;
  if (discriminant < 0) return Infinity;
  const t = -b - Math.sqrt(discriminant);
  return t >= 0 ? t : Infinity;
}
