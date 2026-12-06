/**
 * The ground bent to fit under its roads: a street lies level from side to side, on a
 * hillside as on a plain, and the ground is cut or filled to meet it.
 *
 * Done on the elevation grid itself, once per snapshot, before anything reads it. The ground
 * mesh, every layer draped on it (latticeDrape.ts), the road profiles' datum, the trees and
 * the physics all stand on the grid, so grading it grades all of them at once and they
 * cannot disagree about where the ground is. Grading the renderer's copy only would have left
 * the physics ground a few metres off the drawn one along every shoulder.
 *
 * Each node near a street is pulled to the street's own height at the point along it
 * nearest the node: the ground's height under the street's line, smoothed along it. A node's
 * height then depends only on how far along the street it is, and a triangle with all three
 * corners so set is a plane that tilts along the street and not across it, wherever the
 * street cuts the lattice. A street is level across its width because of that, not because
 * of a flat strip the lattice could only draw where a node happens to fall.
 */
import type { LocalPoint, WorldRoad } from '@/world/types';
import { getRoadFamily } from '@/world/roads/roadStyle';
import { constrainInnerSeam, ElevationSampler, type ElevationGrid, type WorldElevation } from './elevation';

/** The part of a road that grading reads. */
export type GradedRoad = Pick<WorldRoad, 'kind' | 'width' | 'points' | 'structure' | 'pedestrian'>;

/** Metres of the smoothing window either side of a point, per grid cell: long enough that a
 * bump in the model is not a bump in the street, short enough that a street still climbs the
 * hill it is on. */
const SMOOTHING_CELLS = 3;
const MIN_SMOOTHING_METERS = 12;
/** Cells beyond a street's edge that are set to the street's height outright. A triangle
 * that touches the street has its corners up to a cell and a half out. */
const FLAT_CELLS = 0.75;
/** Cells over which the graded ground eases back to the natural one. */
const BLEND_CELLS = 1.25;
/** The most a node is moved, metres: a street mapped along the top of a cliff must not
 * level the cliff. */
const MAX_SHIFT = 4;
/** Narrowest a street is graded as. The tiles carry widths of a single lane for service
 * roads, whose shoulders still want leveling. */
const MIN_WIDTH = 5;
/** Road vertices walked between yields. */
const SAMPLES_PER_SLICE = 6_000;

/** Whether a way is a street the ground is graded under. Paths follow the ground, and a
 * structure stands off it or under it (roadDatum.ts). */
export function isGradedRoad(road: GradedRoad): boolean {
  if (road.points.length < 2) return false;
  if (road.structure && road.structure !== 'ground') return false;
  if (getRoadFamily(road.kind) === 'path' && !road.pedestrian) return false;
  return true;
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);

interface Resampled {
  x: Float64Array;
  z: Float64Array;
  /** The smoothed height at each sample. */
  height: Float64Array;
}

/** A polyline resampled every `step` metres, with the original grid's height under each
 * sample smoothed along the line. */
function resampleStreet(
  points: readonly LocalPoint[],
  step: number,
  ground: ElevationSampler,
  window: number,
): Resampled | null {
  let length = 0;
  for (let at = 1; at < points.length; at += 1) length += Math.hypot(points[at].x - points[at - 1].x, points[at].z - points[at - 1].z);
  if (!(length > 0)) return null;
  const count = Math.max(2, Math.ceil(length / step) + 1);
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  const spacing = length / (count - 1);
  let segment = 0;
  let segmentStart = 0;
  let segmentLength = Math.hypot(points[1].x - points[0].x, points[1].z - points[0].z);
  for (let sample = 0; sample < count; sample += 1) {
    const along = sample * spacing;
    while (segment < points.length - 2 && along > segmentStart + segmentLength) {
      segmentStart += segmentLength;
      segment += 1;
      segmentLength = Math.hypot(points[segment + 1].x - points[segment].x, points[segment + 1].z - points[segment].z);
    }
    const t = segmentLength > 1e-9 ? Math.min(1, Math.max(0, (along - segmentStart) / segmentLength)) : 0;
    x[sample] = points[segment].x + (points[segment + 1].x - points[segment].x) * t;
    z[sample] = points[segment].z + (points[segment + 1].z - points[segment].z) * t;
  }
  const raw = new Float64Array(count);
  const prefix = new Float64Array(count + 1);
  for (let sample = 0; sample < count; sample += 1) {
    raw[sample] = ground.heightAt(x[sample], z[sample]);
    prefix[sample + 1] = prefix[sample] + raw[sample];
  }
  const radius = Math.max(1, Math.round(window / spacing));
  const height = new Float64Array(count);
  for (let sample = 0; sample < count; sample += 1) {
    // Shrunk to what is left at an end rather than padded, so a street ends on the ground
    // it meets and its neighbour, which reads the same ground there, agrees.
    const reach = Math.min(radius, sample, count - 1 - sample);
    height[sample] = (prefix[sample + reach + 1] - prefix[sample - reach]) / (2 * reach + 1);
  }
  return { x, z, height };
}

/**
 * One grid's nodes graded under the streets that reach it. The heights are written into
 * `grid.heights`, which the caller owns a copy of; `ground` reads the grid as it was.
 */
function* gradeGridJob(
  grid: ElevationGrid,
  roads: readonly GradedRoad[],
  ground: ElevationSampler,
): Generator<void, number, void> {
  const { columns, rows, cellSize } = grid;
  const nodes = columns * rows;
  const sumWeight = new Float32Array(nodes);
  const sumTarget = new Float64Array(nodes);
  const peakWeight = new Float32Array(nodes);
  // Per street, the nearest each node comes to it: a street that doubles back on itself
  // would otherwise weigh a node in twice.
  const stamp = new Int32Array(nodes).fill(-1);
  const nearest = new Float32Array(nodes);
  const nearestHeight = new Float64Array(nodes);
  const touched: number[] = [];
  const window = Math.max(MIN_SMOOTHING_METERS, SMOOTHING_CELLS * cellSize);
  const maxX = grid.minX + (columns - 1) * cellSize;
  const maxZ = grid.minZ + (rows - 1) * cellSize;
  let moved = 0;
  let walked = 0;

  for (let road = 0; road < roads.length; road += 1) {
    const way = roads[road];
    const halfWidth = Math.max(MIN_WIDTH, way.width) / 2;
    const full = halfWidth + FLAT_CELLS * cellSize;
    const fade = BLEND_CELLS * cellSize;
    const reach = full + fade;
    let minX = Infinity;
    let maxPointX = -Infinity;
    let minZ = Infinity;
    let maxPointZ = -Infinity;
    for (const point of way.points) {
      if (point.x < minX) minX = point.x;
      if (point.x > maxPointX) maxPointX = point.x;
      if (point.z < minZ) minZ = point.z;
      if (point.z > maxPointZ) maxPointZ = point.z;
    }
    if (maxPointX + reach < grid.minX || minX - reach > maxX || maxPointZ + reach < grid.minZ || minZ - reach > maxZ) continue;
    const street = resampleStreet(way.points, Math.max(1, cellSize / 2), ground, window);
    if (!street) continue;
    walked += street.x.length;
    if (walked >= SAMPLES_PER_SLICE) {
      walked = 0;
      yield;
    }
    touched.length = 0;
    for (let sample = 0; sample + 1 < street.x.length; sample += 1) {
      const ax = street.x[sample];
      const az = street.z[sample];
      const bx = street.x[sample + 1];
      const bz = street.z[sample + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const lengthSquared = dx * dx + dz * dz;
      const column0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach - grid.minX) / cellSize));
      const column1 = Math.min(columns - 1, Math.floor((Math.max(ax, bx) + reach - grid.minX) / cellSize));
      const row0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach - grid.minZ) / cellSize));
      const row1 = Math.min(rows - 1, Math.floor((Math.max(az, bz) + reach - grid.minZ) / cellSize));
      for (let row = row0; row <= row1; row += 1) {
        const nodeZ = grid.minZ + row * cellSize;
        for (let column = column0; column <= column1; column += 1) {
          const nodeX = grid.minX + column * cellSize;
          const t = lengthSquared > 1e-12
            ? Math.min(1, Math.max(0, ((nodeX - ax) * dx + (nodeZ - az) * dz) / lengthSquared))
            : 0;
          const distance = Math.hypot(nodeX - (ax + dx * t), nodeZ - (az + dz * t));
          if (distance >= reach) continue;
          const node = row * columns + column;
          const target = street.height[sample] + (street.height[sample + 1] - street.height[sample]) * t;
          if (stamp[node] !== road) {
            stamp[node] = road;
            nearest[node] = distance;
            nearestHeight[node] = target;
            touched.push(node);
          } else if (distance < nearest[node]) {
            nearest[node] = distance;
            nearestHeight[node] = target;
          }
        }
      }
    }
    for (const node of touched) {
      const distance = nearest[node];
      const weight = distance <= full ? 1 : smoothstep(1 - (distance - full) / fade);
      if (!(weight > 0)) continue;
      sumWeight[node] += weight;
      sumTarget[node] += weight * nearestHeight[node];
      if (weight > peakWeight[node]) peakWeight[node] = weight;
    }
  }

  const original = grid.heights.slice();
  for (let node = 0; node < nodes; node += 1) {
    if (!(sumWeight[node] > 0)) continue;
    const shift = (sumTarget[node] / sumWeight[node] - original[node]) * peakWeight[node];
    const limited = Math.max(-MAX_SHIFT, Math.min(MAX_SHIFT, shift));
    if (Math.abs(limited) < 1e-4) continue;
    grid.heights[node] = original[node] + limited;
    moved += 1;
  }
  return moved;
}

const withHeights = (grid: ElevationGrid): ElevationGrid => ({ ...grid, heights: grid.heights.slice() });

/**
 * The elevation with the ground bent to fit under `roads`, or the very same object when
 * no street reaches it. Both tiers are graded, then the inner one's seam is put back on the
 * outer's edges so the two stay watertight.
 */
export function* gradeElevationUnderRoadsJob(
  elevation: WorldElevation,
  roads: readonly GradedRoad[],
): Generator<void, WorldElevation, void> {
  const streets = roads.filter(isGradedRoad);
  if (streets.length === 0) return elevation;
  const outer = withHeights(elevation);
  const movedOuter = yield* gradeGridJob(outer, streets, new ElevationSampler(elevation, 1));
  let inner: ElevationGrid | undefined;
  let movedInner = 0;
  if (elevation.inner) {
    inner = withHeights(elevation.inner);
    movedInner = yield* gradeGridJob(inner, streets, new ElevationSampler(elevation.inner, 1));
  }
  if (!movedOuter && !movedInner) return elevation;
  if (inner) constrainInnerSeam(outer, inner);
  return inner ? { ...outer, inner } : outer;
}

export function gradeElevationUnderRoads(elevation: WorldElevation, roads: readonly GradedRoad[]): WorldElevation {
  const job = gradeElevationUnderRoadsJob(elevation, roads);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
