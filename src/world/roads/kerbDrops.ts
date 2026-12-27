/**
 * Lowered kerbs: where a footpath meets the street, the kerb comes down to the road's
 * level over the path's width, as a Stockholm kerb does at every crossing, with a short
 * ramp either side.
 *
 * The sidewalk has one kerb height everywhere since it was grown from the road surface
 * (2026-11-16), so a path ran to a 10 cm step at the street and a zebra's stripes started
 * at the foot of one. A drop is found where a path's centreline crosses the line the
 * sidewalk is kerbed on (the carriageway's closed outline), at an angle a crossing makes,
 * and laid by the sidewalk's builder (sidewalks.ts): the paving's outline gets a vertex at
 * each drop's sides and at the foot of its ramps, so the kerb's corners there can stand at
 * their own heights instead of the kerb sloping down over the whole straight it lies on.
 */
import type { Polygon } from './polygonOps';
import type { LocalPoint } from '@/world/types';

/** A lowered kerb's top over the road: a couple of centimetres, which a wheelchair and a
 * pram roll over, against the 8 cm it stands elsewhere (sidewalks.ts' KERB_HEIGHT). */
export const KERB_DROP = 0.02;
/** How far past the path's own edge either side the kerb is down. */
const DROP_MARGIN = 0.3;
/** The kerb's ramp back up to its height, either side of a drop, along it. */
export const DROP_RAMP = 0.8;
/** How far a drop reaches across the kerb: under the road a little, and back into the
 * paving past where any sidewalk ends, so the cuts cross it whole. */
const DROP_UNDER_ROAD = 0.5;
const DROP_INTO_PAVING = 10.5;
/** A path crossing the kerb line more slantwise than this (45 degrees) is a footway
 * drifting along the street, not one meeting it. */
const MIN_CROSSING_SIN = Math.SQRT1_2;
/** No drop wider than this along the kerb, half of it: a pedestrian street meeting a road
 * at a slant would otherwise lower a whole block's kerb. */
const MAX_HALF_WIDTH = 5;
/** A vertex this far outside a drop's sides still counts as on them: the cut puts it there
 * to the centimetre the clipper works in. */
const ON_SIDE = 0.02;

export interface KerbDrop {
  /** Where the path's centreline crosses the kerb line. */
  x: number;
  z: number;
  /** Along the kerb, unit. */
  tx: number;
  tz: number;
  /** Across it, unit, pointing off the carriageway into the paving. */
  nx: number;
  nz: number;
  /** Half the lowered stretch along the kerb, ramps not included. */
  halfWidth: number;
}

/** A way that may meet the kerb: a path's centreline and half its width. */
export interface DropPath {
  points: readonly LocalPoint[];
  halfWidth: number;
}

/** Whether (x, z) is inside `rings` (even-odd: outlines and their holes alike). */
function insideRings(rings: ReadonlyArray<readonly LocalPoint[]>, x: number, z: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const a = ring[index];
      const b = ring[previous];
      if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    }
  }
  return inside;
}

/**
 * The drops where `paths` cross the outline `kerbLine` (rings in metres: the carriageway
 * the sidewalk is cut from, before any tile's box cut it, so no seam is read as a kerb).
 */
export function kerbDropsFor(paths: readonly DropPath[], kerbLine: ReadonlyArray<readonly LocalPoint[]>): KerbDrop[] {
  const drops: KerbDrop[] = [];
  if (paths.length === 0 || kerbLine.length === 0) return drops;
  const edges: Array<{ a: LocalPoint; b: LocalPoint; minX: number; maxX: number; minZ: number; maxZ: number }> = [];
  for (const ring of kerbLine) {
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      edges.push({ a, b, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) });
    }
  }
  for (const path of paths) {
    for (let index = 1; index < path.points.length; index += 1) {
      const p = path.points[index - 1];
      const q = path.points[index];
      const minX = Math.min(p.x, q.x), maxX = Math.max(p.x, q.x), minZ = Math.min(p.z, q.z), maxZ = Math.max(p.z, q.z);
      const rx = q.x - p.x;
      const rz = q.z - p.z;
      const pathLength = Math.hypot(rx, rz);
      if (pathLength < 1e-6) continue;
      for (const edge of edges) {
        if (edge.maxX < minX || edge.minX > maxX || edge.maxZ < minZ || edge.minZ > maxZ) continue;
        const sx = edge.b.x - edge.a.x;
        const sz = edge.b.z - edge.a.z;
        const denominator = rx * sz - rz * sx;
        if (Math.abs(denominator) < 1e-12) continue;
        const qpx = edge.a.x - p.x;
        const qpz = edge.a.z - p.z;
        const t = (qpx * sz - qpz * sx) / denominator;
        const u = (qpx * rz - qpz * rx) / denominator;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const edgeLength = Math.hypot(sx, sz);
        const tx = sx / edgeLength;
        const tz = sz / edgeLength;
        const sin = Math.abs(denominator) / (pathLength * edgeLength);
        if (sin < MIN_CROSSING_SIN) continue;
        const x = p.x + rx * t;
        const z = p.z + rz * t;
        // Off the carriageway: whichever side of the edge is not inside it.
        let nx = -tz;
        let nz = tx;
        if (insideRings(kerbLine, x + nx * 0.2, z + nz * 0.2)) { nx = -nx; nz = -nz; }
        drops.push({ x, z, tx, tz, nx, nz, halfWidth: Math.min(MAX_HALF_WIDTH, path.halfWidth / sin + DROP_MARGIN) });
      }
    }
  }
  return drops;
}

/**
 * The sidewalk with a vertex put on its outline wherever it crosses a drop's side or the
 * foot of one of its ramps, near the drop: the corners the kerb needs to stand at the
 * drop's height over the drop and at its own past the ramps. Otherwise the same outline;
 * unchanged with no drops.
 *
 * Not cut into pieces along those lines: the triangulation partitions what it is given
 * along the ground's contours in one strictly simple clip, which took 80 ms over a tile's
 * pieces that share their cut edges, and joined them again.
 */
export function withKerbDropVertices(sidewalk: readonly Polygon[], drops: readonly KerbDrop[]): Polygon[] {
  if (drops.length === 0) return sidewalk.slice();
  const ring = (points: readonly LocalPoint[]): LocalPoint[] => {
    const out: LocalPoint[] = [];
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      out.push(a);
      const cuts: number[] = [];
      for (const drop of drops) {
        const along = (b.x - a.x) * drop.tx + (b.z - a.z) * drop.tz;
        if (Math.abs(along) < 1e-9) continue;
        const from = (a.x - drop.x) * drop.tx + (a.z - drop.z) * drop.tz;
        for (const side of [-drop.halfWidth - DROP_RAMP, -drop.halfWidth, drop.halfWidth, drop.halfWidth + DROP_RAMP]) {
          const u = (side - from) / along;
          if (!(u > 1e-6 && u < 1 - 1e-6)) continue;
          const x = a.x + (b.x - a.x) * u;
          const z = a.z + (b.z - a.z) * u;
          const across = (x - drop.x) * drop.nx + (z - drop.z) * drop.nz;
          if (across >= -DROP_UNDER_ROAD && across <= DROP_INTO_PAVING) cuts.push(u);
        }
      }
      cuts.sort((p, q) => p - q);
      for (const u of cuts) out.push({ x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u });
    }
    return out;
  };
  return sidewalk.map((polygon) => ({ outer: ring(polygon.outer), holes: polygon.holes.map(ring) }));
}

/** Whether a point of the kerb line is on a lowered stretch, its sides included. */
export function droppedAt(drops: readonly KerbDrop[]): (x: number, z: number) => boolean {
  if (drops.length === 0) return () => false;
  return (x, z) => drops.some((drop) => {
    const dx = x - drop.x;
    const dz = z - drop.z;
    return Math.abs(dx * drop.tx + dz * drop.tz) <= drop.halfWidth + ON_SIDE
      && Math.abs(dx * drop.nx + dz * drop.nz) <= DROP_INTO_PAVING + ON_SIDE;
  });
}
