/**
 * The height each water polygon of a snapshot is drawn at. The renderer and the water index
 * (waterIndex.ts) both take it from here, or a swimmer floats off the surface.
 */
import { pointInRing, ringBounds } from '@/world/geo';
import type { WorldArea } from '@/world/types';
import { waterLevelAt } from './elevation';
import { waterSurfaceHeightAtIndexed, type TerrainIndex } from './terrain';

/** Metres past a seam the water on its other side is looked for. */
const BEYOND_SEAM = 0.5;
/** Two waters of different kinds surveyed further apart than this, metres, are not made level:
 * a river mapped on into the lake it falls to. Pieces of one lake always are: a strip of it
 * along a quay takes most of its samples on the quay, and came out metres too high. */
const LEVEL_TOLERANCE = 1.5;

/**
 * The surface heights of `water` over `index`. On surveyed ground the pieces a lake is cut
 * into (WorldArea.seams) are drawn level with the largest of them: each takes its level from
 * its own samples, and a few decimetres between two drew a step along the tile border, a
 * dark line kilometres long across open water.
 */
export function waterSurfaceHeights(water: readonly WorldArea[], index: TerrainIndex): Map<WorldArea, number> {
  const levels = index.elevation ? joinedLevels(water, index.elevation) : null;
  return new Map(water.map((area) => [area, waterSurfaceHeightAtIndexed(area.rings[0] ?? [], index, levels?.get(area))]));
}

function joinedLevels(water: readonly WorldArea[], elevation: NonNullable<TerrainIndex['elevation']>): Map<WorldArea, number> {
  const boxes = new Map(water.map((area) => [area, ringBounds(area.rings[0] ?? [])]));
  const extent = (area: WorldArea) => {
    const box = boxes.get(area)!;
    return (box.maxX - box.minX) * (box.maxZ - box.minZ);
  };
  const beyond = (area: WorldArea): Set<WorldArea> => {
    const found = new Set<WorldArea>();
    area.seams?.forEach((flags, ringIndex) => flags?.forEach((seam, edge) => {
      if (!seam) return;
      const ring = area.rings[ringIndex];
      const a = ring[edge];
      const b = ring[(edge + 1) % ring.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) return;
      const nx = (-(b.z - a.z) / length) * BEYOND_SEAM;
      const nz = ((b.x - a.x) / length) * BEYOND_SEAM;
      for (const side of [1, -1]) {
        const point = { x: (a.x + b.x) / 2 + nx * side, z: (a.z + b.z) / 2 + nz * side };
        for (const other of water) {
          const box = boxes.get(other)!;
          if (other === area || found.has(other)) continue;
          if (point.x < box.minX || point.x > box.maxX || point.z < box.minZ || point.z > box.maxZ) continue;
          if (pointInRing(point, other.rings[0])) found.add(other);
        }
      }
    }));
    return found;
  };
  const neighbours = new Map<WorldArea, Set<WorldArea>>(water.map((area) => [area, new Set()]));
  for (const area of water) {
    for (const other of beyond(area)) {
      neighbours.get(area)!.add(other);
      neighbours.get(other)!.add(area);
    }
  }
  const levels = new Map<WorldArea, number>();
  for (const largest of [...water].sort((a, b) => extent(b) - extent(a))) {
    if (levels.has(largest)) continue;
    const level = waterLevelAt(largest.rings[0] ?? [], elevation);
    levels.set(largest, level);
    const queue = [largest];
    for (let area = queue.pop(); area; area = queue.pop()) {
      for (const other of neighbours.get(area)!) {
        if (levels.has(other)) continue;
        const oneWater = other.kind === area.kind && area.kind !== 'river';
        if (!oneWater && Math.abs(waterLevelAt(other.rings[0] ?? [], elevation) - level) > LEVEL_TOLERANCE) continue;
        levels.set(other, level);
        queue.push(other);
      }
    }
  }
  return levels;
}
