/**
 * Where a gravel road or path gives way to the ground beside it.
 *
 * Gravel has no kerb: it thins out into the grass over a metre or so, and drawn to one clean
 * line at full strength a forest road was a strip of beige card laid through the trees. The
 * shader can thin it (roadStyle.ts's uGravel), and what then shows is the ground itself,
 * whatever grows there. But it has to know how far in from the edge a pixel is, and the
 * surface is triangulated from kerb to kerb, with no vertex between them to say so.
 *
 * So the surface is also cut along each way's `core`, the part of it that is all gravel, and
 * every vertex told how far out between the core and the edge it lies. From the ways rather
 * than the surface's outline: an outline is cut at every tile's seam, and thinned toward
 * those too, a road would have had a gap at each.
 */
import { bufferPolylines, cutPathsToBox, unionPaths, type Box, type ClipPaths } from './polygonOps';
import type { SurfaceWay } from './roadSurface';

/** The widest a way's edge is, metres, and the most of its half-width: a footpath keeps a
 * middle. */
const RIM = 1.15;
const RIM_SHARE = 0.44;
/** How far outside a box its cores are kept: two tiles then cut the same line at their seam. */
const MARGIN = 4;
const CELL = 24;

const rimOf = (halfWidth: number): number => Math.min(RIM, halfWidth * RIM_SHARE);

export interface GravelEdges {
  /** The outlines of the cores that reach `box`, none inside another's. */
  coresIn(box: Box): ClipPaths;
  /** 0 in a core, 1 at a way's edge and past it. */
  outAt(x: number, z: number): number;
}

interface Segment {
  ax: number;
  az: number;
  dx: number;
  dz: number;
  lengthSq: number;
  core: number;
  rim: number;
  way: SurfaceWay;
}

export function gravelEdges(ways: readonly SurfaceWay[]): GravelEdges {
  const cells = new Map<string, Segment[]>();
  for (const way of ways) {
    if (way.layer !== 'gravel') continue;
    const rim = rimOf(way.halfWidth);
    for (let index = 1; index < way.points.length; index += 1) {
      const a = way.points[index - 1];
      const b = way.points[index];
      const [dx, dz] = [b.x - a.x, b.z - a.z];
      const segment = { ax: a.x, az: a.z, dx, dz, lengthSq: dx * dx + dz * dz, core: way.halfWidth - rim, rim, way };
      const reach = way.halfWidth;
      for (let column = Math.floor((Math.min(a.x, b.x) - reach) / CELL); column <= Math.floor((Math.max(a.x, b.x) + reach) / CELL); column += 1) {
        for (let row = Math.floor((Math.min(a.z, b.z) - reach) / CELL); row <= Math.floor((Math.max(a.z, b.z) + reach) / CELL); row += 1) {
          const key = `${column},${row}`;
          const cell = cells.get(key);
          if (cell) cell.push(segment);
          else cells.set(key, [segment]);
        }
      }
    }
  }
  return {
    coresIn(box) {
      const reach: Box = { minX: box.minX - MARGIN, minZ: box.minZ - MARGIN, maxX: box.maxX + MARGIN, maxZ: box.maxZ + MARGIN };
      const found = new Set<SurfaceWay>();
      for (let column = Math.floor(reach.minX / CELL); column <= Math.floor(reach.maxX / CELL); column += 1) {
        for (let row = Math.floor(reach.minZ / CELL); row <= Math.floor(reach.maxZ / CELL); row += 1) {
          for (const { way } of cells.get(`${column},${row}`) ?? []) found.add(way);
        }
      }
      if (!found.size) return [];
      // Joined: the partition counts how many outlines a point is inside, and where two cores
      // lay over each other it would have taken their overlap for the outside.
      const cores = [...found].flatMap((way) => bufferPolylines([way.points], way.halfWidth - rimOf(way.halfWidth)));
      return cutPathsToBox(unionPaths(cores), reach);
    },
    outAt(x, z) {
      let out = 1;
      for (const { ax, az, dx, dz, lengthSq, core, rim } of cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
        const along = lengthSq > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
        out = Math.min(out, (Math.hypot(ax + dx * along - x, az + dz * along - z) - core) / rim);
        // A core's rounded end is drawn in chords, a few centimetres inside its arc.
        if (out <= 0.04) return 0;
      }
      return out;
    },
  };
}
