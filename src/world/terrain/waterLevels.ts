/**
 * The height each water polygon of a snapshot is drawn at. The renderer and the water index
 * (waterIndex.ts) both take it from here, or a swimmer floats off the surface.
 */
import { pointInRing, ringBounds } from '@/world/geo';
import type { WorldArea } from '@/world/types';
import { waterLevelAt, type ElevationSampler } from './elevation';
import { waterSurfaceHeightAtIndexed, type TerrainIndex } from './terrain';

/** Metres past a seam the water on its other side is looked for. */
const BEYOND_SEAM = 0.5;
/** Two waters of different kinds surveyed further apart than this, metres, are not made level:
 * a river mapped on into the lake it falls to. */
const LEVEL_TOLERANCE = 1.5;
/** The sea's level in the terrain model, everywhere: what lies in a water's own samples is the
 * grid's mean of water and quay, which put one sea at 1.0 m in town and at 0 a mile out. */
const SEA_LEVEL = 0;
/** What opens on to the sea lies at most this far over it, metres: Mälaren behind its locks.
 * Sampled for itself, the sliver of it in sight from Danvik was at 3.6 and Norrström at 5.9. */
const OVER_THE_SEA = 1;
/** The side of the box a short channel lies in, metres. */
const SHORT_CHANNEL = 400;
/** Less than this between two waters that meet is one sheet, metres. */
const LEAST_STEP = 0.05;
/** Areas whose height is read between two yields. */
const AREAS_PER_YIELD = 16;

/**
 * The surface heights of `water` over `index`. On surveyed ground the pieces a lake is cut
 * into (WorldArea.seams) are drawn at one level: each has its own from its own samples, and
 * the difference was a step along the tile border, a dark line kilometres long across open
 * water. It is the lowest of theirs. What a sample gets wrong is always too high, a quay or a
 * cliff beside the water, and not only in the small pieces: the tile of Mälaren west of
 * Stockholm comes out at 7.8 m where the lake lies at 1.
 */
export function waterSurfaceHeights(water: readonly WorldArea[], index: TerrainIndex): ReadonlyMap<WorldArea, number> {
  const job = waterSurfaceHeightsJob(water, index);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const known = new WeakMap<TerrainIndex, WeakMap<readonly WorldArea[], ReadonlyMap<WorldArea, number>>>();

/** `waterSurfaceHeights` in slices. Kept per snapshot and ground: the water index and the
 * rivers that fall (riverFall.ts) both start from it. */
export function* waterSurfaceHeightsJob(water: readonly WorldArea[], index: TerrainIndex): Generator<void, ReadonlyMap<WorldArea, number>, void> {
  let byWater = known.get(index);
  if (!byWater) known.set(index, byWater = new WeakMap());
  const done = byWater.get(water);
  if (done) return done;
  const { elevation } = index;
  let levels: Map<WorldArea, number> | null = null;
  if (elevation) {
    // Read before the shores were laid down to them (shoreGround.ts), where they were: the
    // ground is no longer the survey's by then.
    const surveyed = elevation.waterLevels;
    if (surveyed && water.every((area) => surveyed.has(area.id))) {
      levels = new Map(water.map((area) => [area, surveyed.get(area.id)! * elevation.scale]));
    } else levels = yield* surveyedLevelsJob(water, elevation);
  }
  const heights = new Map<WorldArea, number>();
  for (const area of water) {
    if (heights.size % AREAS_PER_YIELD === AREAS_PER_YIELD - 1) yield;
    heights.set(area, waterSurfaceHeightAtIndexed(area.rings[0] ?? [], index, levels?.get(area)));
  }
  byWater.set(water, heights);
  return heights;
}

/** For each of `water`, the waters it meets at a seam that lie lower: where the higher one ends
 * in a step, a lock or a weir, there is a face to draw between them (waterBasin.ts). */
export function lowerWaters(water: readonly WorldArea[], heights: ReadonlyMap<WorldArea, number>): Map<WorldArea, WorldArea[]> {
  const lower = new Map<WorldArea, WorldArea[]>();
  const boxes = new Map(water.map((area) => [area, ringBounds(area.rings[0] ?? [])]));
  for (const area of water) {
    if (!area.seams) continue;
    const box = boxes.get(area)!;
    const found = water.filter((other) => {
      const near = boxes.get(other)!;
      return heights.get(area)! - heights.get(other)! > LEAST_STEP
        && near.minX <= box.maxX + BEYOND_SEAM && near.maxX >= box.minX - BEYOND_SEAM
        && near.minZ <= box.maxZ + BEYOND_SEAM && near.maxZ >= box.minZ - BEYOND_SEAM;
    });
    if (found.length) lower.set(area, found);
  }
  return lower;
}

/** The level each water was surveyed at, on ground as it was surveyed. */
export function* surveyedLevelsJob(water: readonly WorldArea[], elevation: ElevationSampler): Generator<void, Map<WorldArea, number>, void> {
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
    if (!area.seams) continue;
    for (const other of beyond(area)) {
      neighbours.get(area)!.add(other);
      neighbours.get(other)!.add(area);
    }
    yield;
  }
  const bySize = [...water].sort((a, b) => extent(b) - extent(a));
  /** Each piece's whole water: itself and what of its own kind it runs on into. Not rivers,
   * which fall along their length. */
  const wholes = new Map<WorldArea, { pieces: WorldArea[]; level: number }>();
  for (const first of bySize) {
    if (wholes.has(first)) continue;
    const whole = { pieces: [first], level: Infinity };
    wholes.set(first, whole);
    for (const piece of whole.pieces) {
      whole.level = Math.min(whole.level, waterLevelAt(piece.rings[0] ?? [], elevation));
      yield;
      if (piece.kind === 'river') continue;
      for (const other of neighbours.get(piece)!) {
        if (other.kind !== piece.kind || wholes.has(other)) continue;
        wholes.set(other, whole);
        whole.pieces.push(other);
      }
    }
  }
  // Then what opens into it, a dock or a river's mouth, where that is about as high.
  const levels = new Map<WorldArea, number>();
  for (const first of bySize) {
    if (levels.has(first)) continue;
    const { level, pieces } = wholes.get(first)!;
    const joined = [...pieces];
    for (const piece of pieces) levels.set(piece, level);
    for (const piece of joined) {
      for (const other of neighbours.get(piece)!) {
        const beside = wholes.get(other)!;
        if (levels.has(other) || Math.abs(beside.level - level) > LEVEL_TOLERANCE) continue;
        for (const part of beside.pieces) levels.set(part, level);
        joined.push(...beside.pieces);
      }
    }
  }
  const sea = SEA_LEVEL * elevation.scale;
  const lake = (SEA_LEVEL + OVER_THE_SEA) * elevation.scale;
  // Every piece of a lake whose one end meets the sea, or it would step at a tile's border.
  const held = new Set<WorldArea>();
  for (const area of water) {
    if (area.kind !== 'ocean') continue;
    levels.set(area, sea);
    for (const other of neighbours.get(area)!) {
      if (other.kind === 'ocean') continue;
      for (const piece of wholes.get(other)!.pieces) held.add(piece);
    }
  }
  // And a short channel between two reaches of one, as Riddarholmen's.
  for (const area of water) {
    const beside = neighbours.get(area)!;
    if (area.kind !== 'river' || held.has(area) || beside.size === 0 || extent(area) > SHORT_CHANNEL ** 2) continue;
    if ([...beside].every((other) => held.has(other) || other.kind === 'ocean')) held.add(area);
  }
  for (const area of held) levels.set(area, /dock|pond|basin/.test(area.kind) ? sea : Math.max(sea, Math.min(lake, levels.get(area)!)));
  return levels;
}
