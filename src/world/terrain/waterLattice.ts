/**
 * Water polygons on a regular node lattice: which nodes lie in one, and which stand round a
 * cell its shore runs through. For ground that has to meet the water
 * (taggedHeights.ts), or keep out of its way (openWaterNodes).
 */
import { ringBounds } from '@/world/geo';
import type { WorldArea } from '@/world/types';
import type { ElevationLattice } from './elevation';

/** Per node of `lattice`, 1 where every cell round it is open water: no shore in any. */
export function* openWaterNodesJob(lattice: ElevationLattice, water: readonly WorldArea[]): Generator<void, Uint8Array, void> {
  const open = new Uint8Array(lattice.columns * lattice.rows);
  const shored = new Uint8Array(open.length);
  for (const area of water) {
    rasterizeWater(lattice, area, (at) => { open[at] = 1; }, (at) => { shored[at] = 1; });
    yield;
  }
  for (let at = 0; at < open.length; at += 1) if (shored[at]) open[at] = 0;
  return open;
}

/** Calls `inside` for every node in `area`, and `shore` for each corner of every cell its
 * shore runs through (more than once for most). */
export function rasterizeWater(
  lattice: ElevationLattice,
  area: Pick<WorldArea, 'rings' | 'seams'>,
  inside: (at: number) => void,
  shore: (at: number) => void,
): void {
  const { minX, minZ, cellSize, columns, rows } = lattice;
  const { rings, seams } = area;
  const mark = (column: number, row: number) => {
    if (column >= 0 && column < columns && row >= 0 && row < rows) shore(row * columns + column);
  };
  const outer = rings[0];
  if (!outer?.length) return;
  const bounds = ringBounds(outer);
  const firstRow = Math.max(0, Math.ceil((bounds.minZ - minZ) / cellSize));
  const lastRow = Math.min(rows - 1, Math.floor((bounds.maxZ - minZ) / cellSize));
  for (let row = firstRow; row <= lastRow; row += 1) {
    // Where the row crosses the rings, in pairs: even-odd, so an island is a hole.
    const z = minZ + row * cellSize;
    const crossings: number[] = [];
    for (const ring of rings) {
      for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
        const a = ring[previous];
        const b = ring[index];
        if ((a.z > z) === (b.z > z)) continue;
        crossings.push(a.x + ((z - a.z) / (b.z - a.z)) * (b.x - a.x));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let index = 0; index + 1 < crossings.length; index += 2) {
      const first = Math.max(0, Math.ceil((crossings[index] - minX) / cellSize));
      const last = Math.min(columns - 1, Math.floor((crossings[index + 1] - minX) / cellSize));
      for (let column = first; column <= last; column += 1) inside(row * columns + column);
    }
  }
  rings.forEach((ring, ringIndex) => {
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      // Edge `previous` runs from that vertex to this one; more water lies past a seam.
      if (seams?.[ringIndex]?.[previous]) continue;
      const a = ring[previous];
      const b = ring[index];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (cellSize / 4)));
      for (let step = 0; step < steps; step += 1) {
        const column = Math.floor((a.x + ((b.x - a.x) * step) / steps - minX) / cellSize);
        const row = Math.floor((a.z + ((b.z - a.z) * step) / steps - minZ) / cellSize);
        mark(column, row);
        mark(column + 1, row);
        mark(column, row + 1);
        mark(column + 1, row + 1);
      }
    }
  });
}
