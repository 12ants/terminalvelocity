/**
 * Whether a footpath is a street's sidewalk, mapped as a way of its own beside it, or a path
 * of its own through a park or a yard.
 *
 * The tiles carry no `footway=sidewalk`, so it is read from the geometry: a sidewalk runs
 * along a carriageway, a few metres off its kerb and pointing the same way, for most of its
 * length. The road profile asks it of a path a ramp lifts: a sidewalk keeps to the road's
 * grade beside it, and every other path comes down off the ramp as steeply as a path may.
 */
import type { WorldRoad } from '@/world/types';
import { hypot2 } from '@/world/hypot';

/** Past a carriageway's kerb a sidewalk lies within this, metres: a verge and the footway's
 * own half-width. A park path that happens to pass near a street is further off. */
export const SIDEWALK_REACH = 6;
/** Cosine of the most a sidewalk turns away from the carriageway beside it: 30 degrees. A
 * path leaving a street at a junction meets it across, not along. */
const ALONG = Math.cos((30 * Math.PI) / 180);
/** Of a path's length, the share that must run beside a carriageway. A sidewalk turns the
 * corner at each end of its block, and those metres point across the street. */
export const SIDEWALK_SHARE = 0.6;
/** Metres between the points a path is tested at. */
const STEP = 4;

/**
 * Whether `path` runs beside one of `carriageways` for SIDEWALK_SHARE of its length. The
 * carriageways are any that might be near: the caller narrows them by bounds, and those too
 * far away count for nothing.
 */
export function runsBesideCarriageway(path: WorldRoad, carriageways: readonly WorldRoad[]): boolean {
  const points = path.points;
  if (points.length < 2 || !carriageways.length) return false;
  // Each carriageway's box grown by its reach, and only those that meet the path's own: a
  // build asks this of every path a ramp lifts, without a yield between, and the caller's
  // candidates are every road in a quarter-kilometre cell.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.z < minZ) minZ = point.z;
    if (point.z > maxZ) maxZ = point.z;
  }
  const near: Reach[] = [];
  for (const road of carriageways) {
    const reach = road.width / 2 + SIDEWALK_REACH;
    let lowX = Infinity, highX = -Infinity, lowZ = Infinity, highZ = -Infinity;
    for (const point of road.points) {
      if (point.x < lowX) lowX = point.x;
      if (point.x > highX) highX = point.x;
      if (point.z < lowZ) lowZ = point.z;
      if (point.z > highZ) highZ = point.z;
    }
    lowX -= reach; highX += reach; lowZ -= reach; highZ += reach;
    if (lowX > maxX || highX < minX || lowZ > maxZ || highZ < minZ) continue;
    near.push({ road, reach, minX: lowX, maxX: highX, minZ: lowZ, maxZ: highZ, segments: segmentsFor(road, reach) });
  }
  if (!near.length) return false;
  let total = 0;
  let beside = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const length = hypot2(b.x - a.x, b.z - a.z);
    if (length < 1e-6) continue;
    const dirX = (b.x - a.x) / length;
    const dirZ = (b.z - a.z) / length;
    const steps = Math.max(1, Math.ceil(length / STEP));
    // Each step's middle, weighted by the step's length, so a path's share does not depend
    // on how densely it was mapped.
    for (let step = 0; step < steps; step += 1) {
      const t = (step + 0.5) / steps;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const run = length / steps;
      total += run;
      if (alongCarriageway(x, z, dirX, dirZ, near)) beside += run;
    }
  }
  return total > 0 && beside >= total * SIDEWALK_SHARE;
}

/** Per segment, in a flat array: start x and z, direction x and z (unnormalised), squared
 * length, length, and the box a point within `reach` of it must lie in (min x, max x, min z,
 * max z). */
const SEGMENT_STRIDE = 11;

interface Reach {
  road: WorldRoad;
  reach: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  segments: Float64Array;
}

/**
 * The road's segments worked out once, with their reach boxes. A path is tested every four
 * metres against every segment of every carriageway near it, and a segment whose box the point
 * is outside of is further than `reach` from it for certain: in central Stockholm the
 * square roots and divisions for the rest were a 30-140 ms slice, where the box tests are
 * not.
 */
function segmentsOf(road: WorldRoad, reach: number): Float64Array {
  const points = road.points;
  const out = new Float64Array(Math.max(0, points.length - 1) * SEGMENT_STRIDE);
  let count = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-12) continue;
    const at = count * SEGMENT_STRIDE;
    out[at] = a.x; out[at + 1] = a.z; out[at + 2] = dx; out[at + 3] = dz;
    out[at + 4] = lengthSq; out[at + 5] = Math.sqrt(lengthSq);
    out[at + 6] = Math.min(a.x, b.x) - reach; out[at + 7] = Math.max(a.x, b.x) + reach;
    out[at + 8] = Math.min(a.z, b.z) - reach; out[at + 9] = Math.max(a.z, b.z) + reach;
    count += 1;
  }
  return out.subarray(0, count * SEGMENT_STRIDE);
}

/** Each road's segments, kept: the same carriageways are tested for every path near them, and
 * worked out per path they were the cost (a 235 ms slice at Sergels Torg). A road's points
 * are not changed once it is built, and its reach is its width's. */
const segmentCache = new WeakMap<WorldRoad, { points: WorldRoad['points']; reach: number; segments: Float64Array }>();

function segmentsFor(road: WorldRoad, reach: number): Float64Array {
  const kept = segmentCache.get(road);
  if (kept && kept.points === road.points && kept.reach === reach) return kept.segments;
  const segments = segmentsOf(road, reach);
  segmentCache.set(road, { points: road.points, reach, segments });
  return segments;
}

function alongCarriageway(x: number, z: number, dirX: number, dirZ: number, near: readonly Reach[]): boolean {
  for (const { reach, minX, maxX, minZ, maxZ, segments } of near) {
    if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
    for (let at = 0; at < segments.length; at += SEGMENT_STRIDE) {
      if (x < segments[at + 6] || x > segments[at + 7] || z < segments[at + 8] || z > segments[at + 9]) continue;
      const ax = segments[at];
      const az = segments[at + 1];
      const dx = segments[at + 2];
      const dz = segments[at + 3];
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / segments[at + 4]));
      if (hypot2(ax + dx * t - x, az + dz * t - z) > reach) continue;
      if (Math.abs(dirX * dx + dirZ * dz) / segments[at + 5] >= ALONG) return true;
    }
  }
  return false;
}
