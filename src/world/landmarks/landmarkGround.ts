/**
 * The ground made level under the landmarks (landmarkPlaces.ts), so the whole of a model
 * stands over it.
 *
 * A model has a flat foot, and is set down at the lowest ground under it so that no side of it
 * hangs in the air (landmarkLayer.ts). On a slope the uphill side was then under the ground by
 * as much as the ground rose: over a metre for half of Stockholm's landmarks, 8 m for the
 * worst, which is a ground floor and its doors.
 *
 * Done to the elevation grid, as the streets are and by the same job (roadGrading.ts): the
 * ground mesh, the roads, the trees and the physics all read the grid. It comes after the
 * streets have been graded in, since those already cut the hill a church stands on down to
 * their own height; levelled first, on the hill as it was, the churches stood 11 m over streets
 * that then leaned to reach them.
 */
import type { LngLat, LocalPoint } from '@/world/types';
import type { ElevationGrid, LocalBounds } from '@/world/terrain/elevation';
import { distanceToRect, LANDMARK_PLACES, landmarkRect, type LandmarkPlace, type LandmarkRect } from './landmarkPlaces';

/** Level ground this far out from the walls, metres: a pavement's width. */
const APRON = 3;
/** Metres past that over which a fine grid eases back to the ground as it was. On a coarse one
 * the first cell past the walls is wider than this and is the slope by itself. */
const EASE = 30;
/** Metres between the points a landmark's ground is read and set at, at most; a quarter of a
 * cell where that is less, so no triangle the landmark stands on is stepped over. */
const SPACING = 8;
/** Rounds in which landmarks that share a node settle on one height for it. On a 64 m grid the
 * ones on Gamla stan stand on each other's triangles; the rounds spread what is left between
 * them rather than give the last one all it asks for. */
const ROUNDS = 12;

const smoothstep = (t: number) => t * t * (3 - 2 * t);

function samplesOf({ centre, along, halfWidth, halfDepth }: LandmarkRect, spacing: number): LocalPoint[] {
  const u = halfWidth + APRON;
  const v = halfDepth + APRON;
  const columns = Math.max(1, Math.ceil((2 * u) / spacing));
  const rows = Math.max(1, Math.ceil((2 * v) / spacing));
  const points: LocalPoint[] = [];
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const a = -u + (2 * u * column) / columns;
      const b = -v + (2 * v * row) / rows;
      points.push({ x: centre.x + a * along.x - b * along.z, z: centre.z + a * along.z + b * along.x });
    }
  }
  return points;
}

/** The nodes of the triangles a landmark stands on: the sampler's own split of a cell
 * (ElevationSampler.heightAt). */
function nodesUnder(grid: ElevationGrid, points: readonly LocalPoint[]): Set<number> {
  const nodes = new Set<number>();
  for (const { x, z } of points) {
    const u = (x - grid.minX) / grid.cellSize;
    const v = (z - grid.minZ) / grid.cellSize;
    const column = Math.floor(u);
    const row = Math.floor(v);
    if (column < 0 || row < 0 || column >= grid.columns - 1 || row >= grid.rows - 1) continue;
    const at = row * grid.columns + column;
    nodes.add(at).add(at + grid.columns + 1).add(u - column >= v - row ? at + 1 : at + grid.columns);
  }
  return nodes;
}

/**
 * Levels `grid` in place under each of `rects`, at the middle of the ground `heightAt` says it
 * stood on, and returns the nodes under each: what has to stay at one height for it to stay
 * level.
 */
export function levelUnderRects(
  grid: ElevationGrid,
  rects: readonly LandmarkRect[],
  heightAt: (x: number, z: number) => number,
): Uint32Array[] {
  const spacing = Math.min(SPACING, grid.cellSize / 4);
  const pads = rects.map((rect) => {
    const points = samplesOf(rect, spacing);
    const height = points.reduce((sum, { x, z }) => sum + heightAt(x, z), 0) / points.length;
    return { rect, height, under: nodesUnder(grid, points) };
  }).filter(({ under }) => under.size);
  const under = pads.map((pad) => pad.under);
  const sharers = new Map<number, number[]>();
  under.forEach((nodes, pad) => {
    for (const node of nodes) {
      const list = sharers.get(node);
      if (list) list.push(pad);
      else sharers.set(node, [pad]);
    }
  });
  const target = pads.map((pad) => pad.height);
  const heightOf = (node: number) => {
    const list = sharers.get(node)!;
    return list.reduce((sum, pad) => sum + target[pad], 0) / list.length;
  };
  for (let round = 0; round < ROUNDS; round += 1) {
    const next = under.map((nodes, pad) => {
      if (!nodes.size) return target[pad];
      let sum = 0;
      for (const node of nodes) sum += heightOf(node);
      return sum / nodes.size;
    });
    next.forEach((height, pad) => { target[pad] = height; });
  }

  const { heights } = grid;
  const eased = new Map<number, { share: number; pull: number; weight: number }>();
  const reach = APRON + EASE;
  pads.forEach(({ rect }, pad) => {
    const span = Math.hypot(rect.halfWidth, rect.halfDepth) + reach;
    const column0 = Math.max(0, Math.ceil((rect.centre.x - span - grid.minX) / grid.cellSize));
    const column1 = Math.min(grid.columns - 1, Math.floor((rect.centre.x + span - grid.minX) / grid.cellSize));
    const row0 = Math.max(0, Math.ceil((rect.centre.z - span - grid.minZ) / grid.cellSize));
    const row1 = Math.min(grid.rows - 1, Math.floor((rect.centre.z + span - grid.minZ) / grid.cellSize));
    for (let row = row0; row <= row1; row += 1) {
      for (let column = column0; column <= column1; column += 1) {
        const node = row * grid.columns + column;
        if (sharers.has(node)) continue;
        const distance = distanceToRect({ x: grid.minX + column * grid.cellSize, z: grid.minZ + row * grid.cellSize }, rect);
        if (distance >= reach) continue;
        const share = smoothstep(1 - Math.max(0, distance - APRON) / EASE);
        const entry = eased.get(node) ?? { share: 0, pull: 0, weight: 0 };
        entry.weight += share;
        entry.pull += share * target[pad];
        entry.share = Math.max(entry.share, share);
        eased.set(node, entry);
      }
    }
  });
  for (const [node, { share, pull, weight }] of eased) {
    if (weight > 0) heights[node] += (pull / weight - heights[node]) * share;
  }
  for (const node of sharers.keys()) heights[node] = heightOf(node);
  return under.map((nodes) => Uint32Array.from(nodes));
}

/** Where the ground under a map area is to be level: every landmark on it, in local metres
 * round `origin`. */
export function landmarkRectsIn(
  origin: LngLat,
  { minX, maxX, minZ, maxZ }: LocalBounds,
  places: readonly LandmarkPlace[] = LANDMARK_PLACES,
): LandmarkRect[] {
  return places
    .filter((place) => !place.stands)
    .map((place) => landmarkRect(place, origin))
    .filter(({ centre: { x, z } }) => x >= minX && x <= maxX && z >= minZ && z <= maxZ);
}
