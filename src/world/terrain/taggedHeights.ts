/**
 * The ground raised only from the heights mapped in OpenStreetMap: nodes with an `ele` tag,
 * which the vector tiles carry on their peaks (WorldData.heights). Everything else is the
 * flat world at 0.
 *
 * A tag is a height at one point and says nothing of the ground round it, so the hill under
 * it is made up: a gentle foot that gets steeper all the way up to the top. The result is an
 * ordinary elevation grid, so the ground mesh, the roads and the physics stand on it as they
 * do on the surveyed one.
 */
import type { LocalPoint, WorldArea, WorldHeightTag } from '@/world/types';
import type { ElevationLattice, WorldElevation } from './elevation';
import { rasterizeWater } from './waterLattice';

/** Metres of foot per metre of height. With the rise below, 10 makes a hill 30% just under
 * its top, 7% halfway out and level at the foot. */
const HILL_RUN = 10;
/** A hill's foot at most, metres. Past it a mountain gets steeper instead of wider: a foot
 * wider than the snapshot would lift the ground under a player as its peak streamed in. */
const MAX_HILL_FOOT = 1_200;
/** The shore a hill comes down to the water over, metres, or as near as its own top is. */
const SHORE_RUN = 150;
/** Water at least this big (m²) holds the ground at 0. A garden pond on a hill does not:
 * it would be a shaft down to the sea. */
const LEVEL_WATER_AREA = 20_000;
/** Grid cells a tag on a water node is moved to find land, a small island being narrower
 * than a cell. */
const LAND_SEARCH = 2;

export interface TaggedGround {
  elevation: WorldElevation;
  /** The nodes round each tag, by index, and the height they are tagged with. */
  tops: ReadonlyMap<number, number>;
}

/** `heights` over `lattice`, or null when no tag raises any of it. */
export function* taggedElevationJob(
  lattice: ElevationLattice,
  heights: readonly WorldHeightTag[],
  water: readonly WorldArea[],
): Generator<void, TaggedGround | null, void> {
  const { minX, minZ, cellSize, columns, rows } = lattice;
  const shore = yield* waterDistanceJob(lattice, water);
  const out = new Float32Array(columns * rows);
  const tops = new Map<number, number>();
  for (const tag of heights) {
    if (!(tag.ele > 0)) continue;
    // Level over the whole cell the tag is in: with only its nearest node raised, the ground
    // at the tag itself had already come down part of the slope.
    const crown = crownNodes(lattice, shore, tag.point);
    if (!crown.length) continue;
    const foot = Math.min(MAX_HILL_FOOT, tag.ele * HILL_RUN);
    let shoreRun = SHORE_RUN;
    let left = Infinity;
    let right = -Infinity;
    let near = Infinity;
    let far = -Infinity;
    for (const at of crown) {
      tops.set(at, Math.max(tops.get(at) ?? 0, tag.ele));
      shoreRun = Math.min(shoreRun, shore[at]);
      const column = at % columns;
      const row = (at - column) / columns;
      left = Math.min(left, column);
      right = Math.max(right, column);
      near = Math.min(near, row);
      far = Math.max(far, row);
    }
    const reach = Math.ceil(foot / cellSize);
    for (let row = Math.max(0, near - reach); row <= Math.min(rows - 1, far + reach); row += 1) {
      const dr = Math.max(near - row, 0, row - far);
      for (let column = Math.max(0, left - reach); column <= Math.min(columns - 1, right + reach); column += 1) {
        const dc = Math.max(left - column, 0, column - right);
        const at = row * columns + column;
        const away = Math.hypot(dc, dr) * cellSize / foot;
        if (away >= 1) continue;
        // Steepest at the top, as a rock is: a smoothstep was steepest halfway down and
        // rounded over the summit.
        const rise = (1 - away) ** 3;
        const height = tag.ele * rise * Math.min(1, shore[at] / shoreRun);
        // The higher of two hills, not their sum.
        if (height > out[at]) out[at] = height;
      }
    }
    yield;
  }
  if (!tops.size) return null;
  const elevation = { minX, minZ, cellSize, columns, rows, heights: out };
  return { elevation: withTaggedTops(elevation, tops), tops };
}

/** The ground with every tag's nodes at its height: again after the streets are graded,
 * which cut the tops down (Skinnarviksberget's 53 m to 31 on the 64 m grid). */
export function withTaggedTops(elevation: WorldElevation, tops: TaggedGround['tops']): WorldElevation {
  const heights = elevation.heights.slice();
  for (const [at, ele] of tops) heights[at] = ele;
  return { ...elevation, heights };
}

/** The dry corners of the cell a tag is in; where all are wet, on an island narrower than a
 * cell, the nearest dry node. */
function crownNodes(lattice: ElevationLattice, shore: Float32Array, point: LocalPoint): number[] {
  const { columns, rows } = lattice;
  const u = (point.x - lattice.minX) / lattice.cellSize;
  const v = (point.z - lattice.minZ) / lattice.cellSize;
  if (!(u >= 0 && v >= 0 && u <= columns - 1 && v <= rows - 1)) return [];
  const column = Math.min(Math.floor(u), columns - 2);
  const row = Math.min(Math.floor(v), rows - 2);
  const corner = row * columns + column;
  const dry = [corner, corner + 1, corner + columns, corner + columns + 1].filter((at) => shore[at] > 0);
  if (dry.length) return dry;
  let best = -1;
  let bestAway = Infinity;
  for (let r = Math.max(0, row - LAND_SEARCH); r <= Math.min(rows - 1, row + 1 + LAND_SEARCH); r += 1) {
    for (let c = Math.max(0, column - LAND_SEARCH); c <= Math.min(columns - 1, column + 1 + LAND_SEARCH); c += 1) {
      const away = Math.hypot(c - u, r - v);
      if (shore[r * columns + c] === 0 || away >= bestAway) continue;
      bestAway = away;
      best = r * columns + c;
    }
  }
  return best < 0 ? [] : [best];
}

/** Metres from each node to the nearest water that lies at 0; 0 on it, Infinity for none. */
function* waterDistanceJob(lattice: ElevationLattice, water: readonly WorldArea[]): Generator<void, Float32Array, void> {
  const { columns, rows, cellSize } = lattice;
  const distance = new Float32Array(columns * rows).fill(Infinity);
  for (const area of water) {
    if (!holdsLevel(area)) continue;
    // Every node in the water, and every corner of a cell its shore runs through: with one of
    // those left up, the ground between the nodes rises through the edge of the water.
    const level = (at: number) => { distance[at] = 0; };
    rasterizeWater(lattice, area, level, level);
    yield;
  }
  // Two sweeps of a chamfer distance: within a few percent of the true one, which a made-up
  // slope has no use for.
  const diagonal = cellSize * Math.SQRT2;
  const relax = (at: number, column: number, row: number, dc: number, dr: number, step: number) => {
    const c = column + dc;
    const r = row + dr;
    if (c < 0 || c >= columns || r < 0 || r >= rows) return;
    const through = distance[r * columns + c] + step;
    if (through < distance[at]) distance[at] = through;
  };
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const at = row * columns + column;
      relax(at, column, row, -1, 0, cellSize);
      relax(at, column, row, 0, -1, cellSize);
      relax(at, column, row, -1, -1, diagonal);
      relax(at, column, row, 1, -1, diagonal);
    }
  }
  yield;
  for (let row = rows - 1; row >= 0; row -= 1) {
    for (let column = columns - 1; column >= 0; column -= 1) {
      const at = row * columns + column;
      relax(at, column, row, 1, 0, cellSize);
      relax(at, column, row, 0, 1, cellSize);
      relax(at, column, row, 1, 1, diagonal);
      relax(at, column, row, -1, 1, diagonal);
    }
  }
  yield;
  return distance;
}

/** Whether a water polygon is a sea, a river, a dock or a real lake. One cut at a tile seam is
 * taken for part of a bigger one: a sliver of the sea in the next tile is still the sea. */
function holdsLevel(area: WorldArea): boolean {
  if (area.kind === 'swimming_pool' || area.kind === 'pond') return false;
  if (area.kind === 'ocean' || area.kind === 'river' || area.kind === 'dock' || area.seams) return true;
  const ring = area.rings[0] ?? [];
  let doubled = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    doubled += ring[previous].x * ring[index].z - ring[index].x * ring[previous].z;
  }
  return Math.abs(doubled) / 2 >= LEVEL_WATER_AREA;
}
