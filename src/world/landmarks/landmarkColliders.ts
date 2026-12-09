/**
 * Colliders shaped like a Mapbox landmark, from its own triangles.
 *
 * A landmark used to collide as its footprint extruded to its tallest point. Most of them
 * are not one block: Hötorgsskraporna is five towers on a two-storey podium, all one
 * landmark, so the whole 111 x 206 m block was a 66 m wall, nothing could stand on the
 * podium, and the streets between the towers were solid. The physics has boxes and
 * nothing else (physics/types.ts), so the model is turned into boxes: its roof heights
 * sampled on a grid square to the footprint, and runs of cells at the same height merged
 * into rectangles, each standing on the ground at its own height. Podiums, towers,
 * setbacks and courtyards come out as they are drawn; an overhang or an arcade is solid
 * down to the ground, since a heightmap only knows what is on top.
 *
 * Pure geometry on the landmark's own vertices (local meters, base at y = 0), done once
 * when a tile is parsed, never per physics refresh.
 */
import * as THREE from 'three';
import { dominantFrame } from '@/world/buildings/footprintBoxes';
import type { LocalPoint } from '@/world/types';

/** Grid cell side, meters. A wall lands within a cell's half of where it is drawn; finer
 * and a tower's tens of thousands of cells would cost more to parse than they fix. */
export const LANDMARK_COLLIDER_CELL = 2;
/** Cells a side at most: a landmark a kilometre long coarsens its grid instead of
 * allocating a million cells. */
const MAX_CELLS_PER_SIDE = 320;
/** Heights merged into one box are within this of each other. The box takes the highest,
 * so a body stands at most this far above a pitched roof's surface. */
const HEIGHT_STEP = 0.5;
/** A cell whose roof is lower than this is ground (a plaza, a forecourt, a ramp the model
 * draws at street level), not building: solid there, it would be a kerb nobody sees. */
const MIN_SOLID_HEIGHT = 1;
/** How far outside a triangle a cell centre may be and still take its height, in the
 * triangle's barycentric units: keeps a centre exactly on a shared edge from falling
 * through both neighbours. */
const EDGE_TOLERANCE = 1e-6;

export interface LandmarkColliderBlock {
  /** The block's four corners, local meters. */
  ring: LocalPoint[];
  /** Top of the block above the landmark's base, meters. */
  top: number;
}

/**
 * The blocks a landmark collides as. `frame` (its footprint, when it has one) sets the
 * grid's orientation so the blocks run square to its walls; the geometries are the
 * landmark's meshes with positions already in local meters.
 */
export function landmarkColliderBlocks(
  geometries: readonly THREE.BufferGeometry[],
  frame: readonly LocalPoint[] | null,
): LandmarkColliderBlock[] {
  const angle = frame && frame.length >= 3 ? dominantFrame(frame) : 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const geometry of geometries) {
    const position = geometry.getAttribute('position');
    if (!position) continue;
    for (let i = 0; i < position.count; i += 1) {
      const x = position.getX(i);
      const z = position.getZ(i);
      const u = x * cos + z * sin;
      const v = -x * sin + z * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
  }
  if (!Number.isFinite(minU)) return [];

  const cell = Math.max(
    LANDMARK_COLLIDER_CELL,
    (maxU - minU) / MAX_CELLS_PER_SIDE,
    (maxV - minV) / MAX_CELLS_PER_SIDE,
  );
  const columns = Math.max(1, Math.ceil((maxU - minU) / cell));
  const rows = Math.max(1, Math.ceil((maxV - minV) / cell));
  const heights = new Float32Array(columns * rows).fill(-Infinity);

  for (const geometry of geometries) {
    rasterizeRoofs(geometry, heights, columns, rows, cell, minU, minV, cos, sin);
  }

  const levels = new Int32Array(columns * rows);
  for (let i = 0; i < heights.length; i += 1) {
    levels[i] = heights[i] >= MIN_SOLID_HEIGHT ? Math.max(1, Math.round(heights[i] / HEIGHT_STEP)) : 0;
  }

  const blocks: LandmarkColliderBlock[] = [];
  const taken = new Uint8Array(columns * rows);
  const toLocal = (u: number, v: number): LocalPoint => ({ x: u * cos - v * sin, z: u * sin + v * cos });
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const start = row * columns + column;
      const level = levels[start];
      if (level === 0 || taken[start]) continue;
      let width = 1;
      while (column + width < columns) {
        const next = start + width;
        if (levels[next] !== level || taken[next]) break;
        width += 1;
      }
      let depth = 1;
      grow: while (row + depth < rows) {
        const rowStart = (row + depth) * columns + column;
        for (let k = 0; k < width; k += 1) {
          if (levels[rowStart + k] !== level || taken[rowStart + k]) break grow;
        }
        depth += 1;
      }
      let top = 0;
      for (let r = 0; r < depth; r += 1) {
        for (let k = 0; k < width; k += 1) {
          const index = (row + r) * columns + column + k;
          taken[index] = 1;
          if (heights[index] > top) top = heights[index];
        }
      }
      const u0 = minU + column * cell;
      const u1 = u0 + width * cell;
      const v0 = minV + row * cell;
      const v1 = v0 + depth * cell;
      blocks.push({
        ring: [toLocal(u0, v0), toLocal(u1, v0), toLocal(u1, v1), toLocal(u0, v1)],
        top,
      });
    }
  }
  return blocks;
}

/** Writes into `heights` the highest surface of `geometry` over each cell's centre. A
 * wall seen from above is a line and covers no centre, so only roofs, ledges and slopes
 * count, which is what a heightmap is. */
function rasterizeRoofs(
  geometry: THREE.BufferGeometry,
  heights: Float32Array,
  columns: number,
  rows: number,
  cell: number,
  minU: number,
  minV: number,
  cos: number,
  sin: number,
): void {
  const position = geometry.getAttribute('position');
  if (!position) return;
  const index = geometry.getIndex();
  const triangleCount = Math.floor((index ? index.count : position.count) / 3);
  const corner = (i: number) => {
    const x = position.getX(i);
    const z = position.getZ(i);
    return [(x * cos + z * sin - minU) / cell, (-x * sin + z * cos - minV) / cell, position.getY(i)];
  };
  for (let t = 0; t < triangleCount; t += 1) {
    const ia = index ? index.getX(t * 3) : t * 3;
    const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const [au, av, ay] = corner(ia);
    const [bu, bv, by] = corner(ib);
    const [cu, cv, cy] = corner(ic);
    const det = (bv - cv) * (au - cu) + (cu - bu) * (av - cv);
    // Vertical (a wall) or degenerate: covers no area seen from above.
    if (Math.abs(det) < 1e-9) continue;
    // Cell (c, r) has its centre at (c + 0.5, r + 0.5) in grid units.
    const c0 = Math.max(0, Math.ceil(Math.min(au, bu, cu) - 0.5));
    const c1 = Math.min(columns - 1, Math.floor(Math.max(au, bu, cu) - 0.5));
    const r0 = Math.max(0, Math.ceil(Math.min(av, bv, cv) - 0.5));
    const r1 = Math.min(rows - 1, Math.floor(Math.max(av, bv, cv) - 0.5));
    for (let r = r0; r <= r1; r += 1) {
      const pv = r + 0.5;
      for (let c = c0; c <= c1; c += 1) {
        const pu = c + 0.5;
        const l1 = ((bv - cv) * (pu - cu) + (cu - bu) * (pv - cv)) / det;
        const l2 = ((cv - av) * (pu - cu) + (au - cu) * (pv - cv)) / det;
        const l3 = 1 - l1 - l2;
        if (l1 < -EDGE_TOLERANCE || l2 < -EDGE_TOLERANCE || l3 < -EDGE_TOLERANCE) continue;
        const y = l1 * ay + l2 * by + l3 * cy;
        const at = r * columns + c;
        if (y > heights[at]) heights[at] = y;
      }
    }
  }
}
