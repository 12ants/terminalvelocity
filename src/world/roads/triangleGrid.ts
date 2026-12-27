/**
 * How high a laid surface is over a point: its triangles (roadSurfaceMesh.ts) filed by the
 * cells of a grid over their own extent. What stands on a pavement or a street asks this, a
 * couple of hundred times a tick, so a query allocates nothing.
 */
import type { SurfaceTriangles } from './roadSurfaceMesh';

/** Side of a cell, metres. */
const CELL = 4;

export interface TriangleGrid {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  columns: number;
  /** Per cell, the first corner of each triangle crossing it. */
  cells: Map<number, number[]>;
}

/** Kept by the triangles, which are kept by their tile: a layer rebuilt over the same tiles
 * files only the new ones. */
const grids = new WeakMap<SurfaceTriangles, TriangleGrid | null>();

export const hasTriangleGrid = (triangles: SurfaceTriangles): boolean => grids.has(triangles);

/** The triangles' grid, made the first time it is asked for; null where there are none. */
export function triangleGridOf(triangles: SurfaceTriangles): TriangleGrid | null {
  let grid = grids.get(triangles);
  if (grid === undefined) grids.set(triangles, grid = makeGrid(triangles));
  return grid;
}

function makeGrid({ x, z, indices }: SurfaceTriangles): TriangleGrid | null {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let at = 0; at < x.length; at += 1) {
    if (x[at] < minX) minX = x[at];
    if (x[at] > maxX) maxX = x[at];
    if (z[at] < minZ) minZ = z[at];
    if (z[at] > maxZ) maxZ = z[at];
  }
  if (!(maxX >= minX) || indices.length === 0) return null;
  const columns = Math.floor((maxX - minX) / CELL) + 1;
  const cells = new Map<number, number[]>();
  for (let at = 0; at < indices.length; at += 3) {
    const a = indices[at], b = indices[at + 1], c = indices[at + 2];
    const fromColumn = Math.floor((Math.min(x[a], x[b], x[c]) - minX) / CELL);
    const toColumn = Math.floor((Math.max(x[a], x[b], x[c]) - minX) / CELL);
    const fromRow = Math.floor((Math.min(z[a], z[b], z[c]) - minZ) / CELL);
    const toRow = Math.floor((Math.max(z[a], z[b], z[c]) - minZ) / CELL);
    for (let row = fromRow; row <= toRow; row += 1) {
      for (let column = fromColumn; column <= toColumn; column += 1) {
        const key = row * columns + column;
        const cell = cells.get(key);
        if (cell) cell.push(at);
        else cells.set(key, [at]);
      }
    }
  }
  return { minX, minZ, maxX, maxZ, columns, cells };
}

/** The highest of the triangles over (px, pz) at or under `maxHeight`, or null off them all. */
export function topOnGrid(
  grid: TriangleGrid, triangles: SurfaceTriangles, px: number, pz: number, maxHeight = Infinity,
): number | null {
  // Off the grid's own extent first: a key built outside it lands in another row.
  if (px < grid.minX || px > grid.maxX || pz < grid.minZ || pz > grid.maxZ) return null;
  const cell = grid.cells.get(Math.floor((pz - grid.minZ) / CELL) * grid.columns + Math.floor((px - grid.minX) / CELL));
  if (!cell) return null;
  const { x, y, z, indices } = triangles;
  let best: number | null = null;
  for (const at of cell) {
    const a = indices[at], b = indices[at + 1], c = indices[at + 2];
    const det = (z[b] - z[c]) * (x[a] - x[c]) + (x[c] - x[b]) * (z[a] - z[c]);
    if (Math.abs(det) < 1e-12) continue;
    const u = ((z[b] - z[c]) * (px - x[c]) + (x[c] - x[b]) * (pz - z[c])) / det;
    const v = ((z[c] - z[a]) * (px - x[c]) + (x[a] - x[c]) * (pz - z[c])) / det;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const height = u * y[a] + v * y[b] + (1 - u - v) * y[c];
    if (height <= maxHeight && (best === null || height > best)) best = height;
  }
  return best;
}
