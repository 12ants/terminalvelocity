/**
 * Point-in-ring for a ring asked about thousands of times: the edges filed in horizontal
 * bands, so a test walks the few edges crossing the point's own band instead of the whole
 * ring.
 *
 * A shoreline is a few hundred vertices, and the water a coast road runs beside is too big
 * to file in the clearance grid's cells (spatialGrid.ts' unfileable items), so it is in
 * every query. The pavement planner asks "is this the water" at every probe of every
 * station along every street, and walking each such ring in full was a sixth of a street
 * layer's build.
 *
 * Exactly `pointInRing`'s answer: the same crossing test on the same edges, in the same
 * floating point. An edge can only flip the answer for a point whose z it spans, and every
 * such edge is filed in that z's band, since rounding is monotone; the rest are left out,
 * and the parity of the flips does not depend on their order.
 */
import { pointInRing } from './geo';
import type { LocalPoint } from './types';

export interface RingIndex {
  contains(x: number, z: number): boolean;
}

/** Fewer vertices than this and the plain walk is as quick as the band lookup. */
const MIN_INDEXED_POINTS = 32;
/** Metres per band: a few edges of a shoreline drawn a vertex every few metres. */
const BAND_METERS = 8;
/** Bands at most, for a ring kilometres tall; the bands just widen past it. */
const MAX_BANDS = 4096;

export function createRingIndex(ring: readonly LocalPoint[]): RingIndex {
  const count = ring.length;
  if (count < MIN_INDEXED_POINTS) {
    const points = ring as LocalPoint[];
    return { contains: (x, z) => pointInRing({ x, z }, points) };
  }
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    if (point.z < minZ) minZ = point.z;
    if (point.z > maxZ) maxZ = point.z;
  }
  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
    const points = ring as LocalPoint[];
    return { contains: (x, z) => pointInRing({ x, z }, points) };
  }
  const bandMeters = Math.max(BAND_METERS, (maxZ - minZ) / MAX_BANDS);
  const bands = Math.floor((maxZ - minZ) / bandMeters) + 1;
  const bandOf = (z: number) => Math.floor((z - minZ) / bandMeters);

  // Compressed rows: offsets[band]..offsets[band + 1] index `edges`, each edge's index
  // being that of its `a` end in pointInRing's walk (b is the vertex before it).
  const offsets = new Int32Array(bands + 1);
  for (let index = 0, previous = count - 1; index < count; previous = index, index += 1) {
    const lo = bandOf(Math.min(ring[index].z, ring[previous].z));
    const hi = bandOf(Math.max(ring[index].z, ring[previous].z));
    for (let band = lo; band <= hi; band += 1) offsets[band + 1] += 1;
  }
  for (let band = 0; band < bands; band += 1) offsets[band + 1] += offsets[band];
  const edges = new Int32Array(offsets[bands]);
  const fill = offsets.slice(0, bands);
  for (let index = 0, previous = count - 1; index < count; previous = index, index += 1) {
    const lo = bandOf(Math.min(ring[index].z, ring[previous].z));
    const hi = bandOf(Math.max(ring[index].z, ring[previous].z));
    for (let band = lo; band <= hi; band += 1) edges[fill[band]++] = index;
  }

  return {
    contains(x, z) {
      // Past either end in z no edge spans the point, which is pointInRing's "outside".
      if (!(z >= minZ && z <= maxZ)) return false;
      const band = bandOf(z);
      let inside = false;
      for (let slot = offsets[band], end = offsets[band + 1]; slot < end; slot += 1) {
        const index = edges[slot];
        const a = ring[index];
        const b = ring[index === 0 ? count - 1 : index - 1];
        if (((a.z > z) !== (b.z > z))
          && x < ((b.x - a.x) * (z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x) {
          inside = !inside;
        }
      }
      return inside;
    },
  };
}
