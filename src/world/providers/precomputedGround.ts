/**
 * Graded ground baked by the release build (scripts/prefetch-world.mjs) for the places a
 * player is sent to by name, so their first load downloads a few kilobytes of heights
 * instead of terrain tiles of some 80 kB each that it then decodes, resamples and grades.
 *
 * Baked ground is only as good as its match with what the live path would have made, so it
 * is taken on two proofs and otherwise left alone:
 * - its key names the origin and the exact lattices, so another ground detail, a centre a
 *   cell over or another origin is a miss rather than ground that nearly fits;
 * - the streets it was graded under are the snapshot's own. The map data is cached apart
 *   from the ground, and a street graded where it no longer runs is a road through a bank.
 *
 * Every failure is a null, and the caller loads the ground live (snapshotGround.ts).
 */
import type { ElevationGrid, ElevationLattice, LocalBounds, WorldElevation } from '@/world/terrain/elevation';
import type { GradingStreet } from '@/world/terrain/roadGrading';
import type { LngLat } from '@/world/types';
import { fetchAreaManifest } from './areaManifestCache';
import { elevationLatticesFor, type ElevationLattices, type ElevationLoadOptions } from './elevationSource';
import { publicAssetUrl } from './publicUrl';

export interface PrecomputedGround {
  elevation: WorldElevation;
  /** The `streetsFingerprint` of the streets it was graded under. */
  streets: string;
}

const latticeKey = ({ minX, minZ, cellSize, columns, rows }: ElevationLattice) =>
  [minX, minZ, cellSize, columns, rows].join(',');

/** What a load's ground is filed under. */
export function groundKey(origin: LngLat, { outer, inner, innerZoom }: ElevationLattices): string {
  // Nine decimals of a degree: a tenth of a millimetre, past any difference in how the
  // origin was printed.
  const parts = [`${origin.lng.toFixed(9)},${origin.lat.toFixed(9)}`, latticeKey(outer)];
  if (inner) parts.push(latticeKey(inner), `z${innerZoom}`);
  return parts.join('|');
}

/**
 * A fingerprint of the streets the ground is graded under, in their order. Points are taken
 * to the millimetre: browsers disagree in the last bit of a cosine, and that much moves no
 * ground but would make every place a miss outside the engine that baked it.
 */
export function streetsFingerprint(streets: readonly GradingStreet[]): string {
  let a = 0x811c9dc5;
  let b = 0x9e3779b9;
  const mix = (value: number) => {
    a = Math.imul(a ^ value, 0x01000193);
    a ^= a >>> 15;
    b = Math.imul(b ^ value, 0x85ebca6b);
    b ^= b >>> 13;
  };
  for (const { points, width, tier } of streets) {
    mix(points.length);
    mix(tier);
    mix(Math.round(width * 1_000));
    for (const { x, z } of points) {
      mix(Math.round(x * 1_000));
      mix(Math.round(z * 1_000));
    }
  }
  return [a, b].map((half) => (half >>> 0).toString(16).padStart(8, '0')).join('');
}

/** The heights as they are shipped: the outer grid's float32s, then the inner's. Whole
 * floats, so the ground is the live path's to the bit; the lattices are the key's. */
export function encodeGround({ heights, inner }: WorldElevation): Uint8Array {
  const all = new Float32Array(heights.length + (inner?.heights.length ?? 0));
  all.set(heights);
  if (inner) all.set(inner.heights, heights.length);
  return new Uint8Array(all.buffer);
}

/** The ground in `bytes` on `lattices`, or null when they are not its bytes: a page served
 * in a file's place, or a download cut short. */
export function decodeGround(bytes: ArrayBuffer, { outer, inner }: ElevationLattices): WorldElevation | null {
  const outerNodes = outer.columns * outer.rows;
  const innerNodes = inner ? inner.columns * inner.rows : 0;
  if (bytes.byteLength !== (outerNodes + innerNodes) * Float32Array.BYTES_PER_ELEMENT) return null;
  const all = new Float32Array(bytes);
  // One NaN that reaches the physics ground is a body that falls forever.
  if (!all.every(Number.isFinite)) return null;
  const ground: ElevationGrid = { ...outer, heights: all.slice(0, outerNodes) };
  return inner ? { ...ground, inner: { ...inner, heights: all.slice(outerNodes) } } : ground;
}

/** The ground baked for exactly this load, or null. Never throws. */
export async function lookupPrecomputedGround(
  origin: LngLat,
  bounds: LocalBounds,
  options: ElevationLoadOptions,
  signal: AbortSignal,
): Promise<PrecomputedGround | null> {
  const manifest = await fetchAreaManifest();
  if (!manifest?.grounds?.length || signal.aborted) return null;
  const lattices = elevationLatticesFor(bounds, options);
  if (!lattices) return null;
  const key = groundKey(origin, lattices);
  const entry = manifest.grounds.find((candidate) => candidate.key === key);
  if (!entry) return null;
  try {
    const response = await fetch(publicAssetUrl(`worldcache/areas/${entry.file}`), { signal });
    if (!response.ok) return null;
    const elevation = decodeGround(await response.arrayBuffer(), lattices);
    return elevation && { elevation, streets: entry.streets };
  } catch {
    return null;
  }
}
