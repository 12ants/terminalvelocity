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
    near.push({ road, reach, minX: lowX, maxX: highX, minZ: lowZ, maxZ: highZ });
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

interface Reach { road: WorldRoad; reach: number; minX: number; maxX: number; minZ: number; maxZ: number }

function alongCarriageway(x: number, z: number, dirX: number, dirZ: number, near: readonly Reach[]): boolean {
  for (const { road, reach, minX, maxX, minZ, maxZ } of near) {
    if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
    const points = road.points;
    for (let index = 1; index < points.length; index += 1) {
      const a = points[index - 1];
      const b = points[index];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq < 1e-12) continue;
      const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
      if (hypot2(a.x + dx * t - x, a.z + dz * t - z) > reach) continue;
      if (Math.abs(dirX * dx + dirZ * dz) / Math.sqrt(lengthSq) >= ALONG) return true;
    }
  }
  return false;
}
