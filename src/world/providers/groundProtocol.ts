/**
 * The ground worker's messages (ground.worker.ts, groundWorkerClient.ts).
 *
 * A snapshot's ground is one exchange: `load` when the snapshot is asked for, so the tiles
 * are fetched, decoded and resampled while the map data loads beside them; `grade` once the
 * map data is in, with the streets to grade under; and one answer, the graded ground. Two
 * messages out and one back, so the main thread waits on its own event loop once per
 * snapshot rather than once per tile and per slice of work, which under a slow frame was
 * most of the time the ground took.
 *
 * The streets go packed into float64 arrays and transferred: thousands of ways of points as
 * objects are a structured clone the main thread pays for, and as float64 every coordinate
 * arrives the number it left as, so ground graded in the worker is the ground graded here.
 */
import type { LocalBounds, WorldElevation } from '@/world/terrain/elevation';
import type { GradingStreet } from '@/world/terrain/roadGrading';
import type { LngLat, LocalPoint } from '@/world/types';
import type { ElevationLoadOptions } from './elevationSource';

/** Starts loading a snapshot's ground. */
export interface GroundLoadMessage {
  kind: 'load';
  id: number;
  origin: LngLat;
  bounds: LocalBounds;
  options: ElevationLoadOptions;
}

/** The load's ground is wanted now, graded under `streets` (none: as it is). */
export interface GroundGradeMessage {
  kind: 'grade';
  id: number;
  streets: PackedStreets | null;
}

/** The load is no longer wanted: its fetches are aborted and nothing is answered. */
export interface GroundCancelMessage {
  kind: 'cancel';
  id: number;
}

export type GroundMessage = GroundLoadMessage | GroundGradeMessage | GroundCancelMessage;

export type GroundResponse =
  | { id: number; ok: true; elevation: WorldElevation | null }
  /** The worker could not do it (no decoder there, an exception): the main thread does. */
  | { id: number; ok: false; error: string };

/** Per street its tier, its width and where its points start in `coords` (in points, one
 * more entry than there are streets); then every street's points, x then z. */
export interface PackedStreets {
  tiers: Uint8Array;
  widths: Float64Array;
  starts: Uint32Array;
  coords: Float64Array;
}

export function packStreets(streets: readonly GradingStreet[]): PackedStreets {
  let points = 0;
  for (const street of streets) points += street.points.length;
  const tiers = new Uint8Array(streets.length);
  const widths = new Float64Array(streets.length);
  const starts = new Uint32Array(streets.length + 1);
  const coords = new Float64Array(points * 2);
  let at = 0;
  for (let index = 0; index < streets.length; index += 1) {
    const street = streets[index];
    tiers[index] = street.tier;
    widths[index] = street.width;
    starts[index] = at / 2;
    for (const point of street.points) {
      coords[at] = point.x;
      coords[at + 1] = point.z;
      at += 2;
    }
  }
  starts[streets.length] = at / 2;
  return { tiers, widths, starts, coords };
}

export function unpackStreets({ tiers, widths, starts, coords }: PackedStreets): GradingStreet[] {
  const streets: GradingStreet[] = [];
  for (let index = 0; index < tiers.length; index += 1) {
    const points: LocalPoint[] = [];
    for (let point = starts[index]; point < starts[index + 1]; point += 1) {
      points.push({ x: coords[point * 2], z: coords[point * 2 + 1] });
    }
    streets.push({ points, width: widths[index], tier: tiers[index] });
  }
  return streets;
}

export function streetTransfers(streets: PackedStreets | null): ArrayBuffer[] {
  if (!streets) return [];
  return [streets.tiers.buffer, streets.widths.buffer, streets.starts.buffer, streets.coords.buffer] as ArrayBuffer[];
}

/** The grids' heights, each once: what an answer hands over rather than copies. */
export function elevationTransfers(elevation: WorldElevation | null): ArrayBuffer[] {
  if (!elevation) return [];
  const buffers = new Set<ArrayBuffer>([elevation.heights.buffer as ArrayBuffer]);
  if (elevation.inner) buffers.add(elevation.inner.heights.buffer as ArrayBuffer);
  return [...buffers];
}
