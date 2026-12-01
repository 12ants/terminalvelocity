/**
 * The ground itself, over real elevation: a mesh on the elevation grid's own nodes and
 * triangles, so it is exactly the surface `ElevationSampler.heightAt` describes and every
 * layer cut onto the grid (latticeDrape.ts) lies parallel to it.
 *
 * It replaces the flat plane only when there is elevation; the flat world keeps the plane,
 * which slides with the camera. This cannot: its heights belong to where it is, so it is
 * built in world coordinates around the build's anchor and stays there until the next
 * build, which comes every restream — well inside its fine reach.
 *
 * Two tiers. Within FINE_REACH of the anchor every grid node is a vertex: that is the
 * ground roads, landuse and feet are on. Past it, out to the old plane's reach, a cell is
 * COARSE_STEP grid cells across: under the fog, nothing stands on it but the skyline, and
 * at full density it would be four times the vertices for ground nobody can make out.
 * The coarse ring's inner edge runs along fine nodes, so the two only meet at T-junctions,
 * never overlap.
 *
 * Under water the ground is carved down to the implied bed (waterIndex.ts) rather than
 * left at the lake's surveyed level, where it would show through the water sheet a couple
 * of centimetres above it. This is also the bed the shallows band was drawn to suggest.
 */
import * as THREE from 'three';
import { ElevationSampler } from './elevation';
import { SURFACE_LAWN_ATTRIBUTE } from './surfacePattern';

/** Metres from the anchor the fine tier reaches: the terrain draw distance and most of a
 * restream past it. */
const FINE_REACH = 1_600;
/** The box the fine tier covers at least, around an anchor: what is laid on the ground
 * (latticeDrape.ts) is kept inside it, so nothing cut on the fine lattice lies over the
 * coarse ring. */
export function groundFineBounds(anchorX: number, anchorZ: number): { minX: number; maxX: number; minZ: number; maxZ: number } {
  return { minX: anchorX - FINE_REACH, maxX: anchorX + FINE_REACH, minZ: anchorZ - FINE_REACH, maxZ: anchorZ + FINE_REACH };
}

/** Grid cells per coarse cell. */
const COARSE_STEP = 8;
/** Metres from the anchor the coarse tier reaches: the old ground plane's half-width. */
const COARSE_REACH = 3_000;
/** Rows of the fine tier between two yields: a few milliseconds. */
const ROWS_PER_SLICE = 24;
/** How far under the bed a carved node goes, so the bed never meets the sheet's own depth
 * band and the shallows read as shallows. */
const BED_CLEARANCE = 0.05;

/** The nodes of the fine tier round an anchor, in the sampler's node indices: on coarse
 * cell boundaries, so the coarse ring's edge runs exactly along them. */
function fineTier(sampler: ElevationSampler, anchorX: number, anchorZ: number) {
  const cell = sampler.cellSize;
  const toColumn = (x: number) => (x - sampler.minX) / cell;
  const toRow = (z: number) => (z - sampler.minZ) / cell;
  const snapDown = (value: number) => Math.floor(value / COARSE_STEP) * COARSE_STEP;
  const snapUp = (value: number) => Math.ceil(value / COARSE_STEP) * COARSE_STEP;
  return {
    c0: snapDown(toColumn(anchorX - FINE_REACH)),
    c1: snapUp(toColumn(anchorX + FINE_REACH)),
    r0: snapDown(toRow(anchorZ - FINE_REACH)),
    r1: snapUp(toRow(anchorZ + FINE_REACH)),
  };
}

/**
 * The elevation with the fine tier's nodes under water carved down to the bed, as the
 * ground mesh is drawn: the ground anything lying on it is to follow.
 *
 * The ground mesh carved itself, and the landuse draped on the elevation did not, so a
 * landuse polygon reaching over water stood at the surveyed ground there. Where the
 * terrain model resolves the water that is the water's own level, under its surface. Where
 * it does not, it is the land beside: an Amsterdam canal, 25 m across, is two or three
 * nodes of an 8 m grid surveyed at street level, and the canal ring's landuse (the
 * residential blanket, the heritage area) lay over most of it as a lawn a metre above the
 * water.
 */
export function* carveUnderWaterJob(
  sampler: ElevationSampler,
  anchorX: number,
  anchorZ: number,
  waterAt: ElevatedGroundOptions['waterAt'],
): Generator<void, ElevationSampler, void> {
  if (!(sampler.scale > 0)) return sampler;
  const { c0, c1, r0, r1 } = fineTier(sampler, anchorX, anchorZ);
  const heights = sampler.heights.slice();
  const fromColumn = Math.max(0, c0);
  const toColumn = Math.min(sampler.columns - 1, c1);
  const fromRow = Math.max(0, r0);
  const toRow = Math.min(sampler.rows - 1, r1);
  let carved = 0;
  for (let row = fromRow; row <= toRow; row += 1) {
    if (row > fromRow && (row - fromRow) % ROWS_PER_SLICE === 0) yield;
    const z = sampler.minZ + row * sampler.cellSize;
    for (let column = fromColumn; column <= toColumn; column += 1) {
      const water = waterAt(sampler.minX + column * sampler.cellSize, z);
      if (!water) continue;
      const at = row * sampler.columns + column;
      const bed = (water.surface - water.depth - BED_CLEARANCE) / sampler.scale;
      if (bed < heights[at]) {
        heights[at] = bed;
        carved += 1;
      }
    }
  }
  if (!carved) return sampler;
  return new ElevationSampler({
    minX: sampler.minX,
    minZ: sampler.minZ,
    cellSize: sampler.cellSize,
    columns: sampler.columns,
    rows: sampler.rows,
    heights,
  }, sampler.scale);
}

export interface ElevatedGroundOptions {
  anchorX: number;
  anchorZ: number;
  /** The ground tone at a point, written into `out` (groundTone.ts). */
  toneAt: (x: number, z: number, out: THREE.Color) => void;
  /** The share of the ground's lawn at a point (surfacePattern.ts's lawnInTown), laid on as
   * the SURFACE_LAWN_ATTRIBUTE; none is laid without it. */
  lawnAt?: (x: number, z: number) => number;
  /** The water surface and the depth of water over the bed at a point, or null on land. */
  waterAt: (x: number, z: number) => { surface: number; depth: number } | null;
}

/**
 * The ground mesh around the anchor: indexed, with per-vertex colour and normals. A
 * generator so the build can spread it over frames.
 */
export function* buildElevatedGroundJob(
  sampler: ElevationSampler,
  options: ElevatedGroundOptions,
): Generator<void, THREE.BufferGeometry, void> {
  const { anchorX, anchorZ } = options;
  const cell = sampler.cellSize;
  const coarse = cell * COARSE_STEP;
  const { c0: fineC0, c1: fineC1, r0: fineR0, r1: fineR1 } = fineTier(sampler, anchorX, anchorZ);
  const fineColumns = fineC1 - fineC0 + 1;
  const fineRows = fineR1 - fineR0 + 1;

  const positions: number[] = [];
  const colors: number[] = [];
  const lawns: number[] = [];
  const indices: number[] = [];
  const color = new THREE.Color();
  const heights = new Float32Array(fineColumns * fineRows);

  for (let row = 0; row < fineRows; row += 1) {
    if (row > 0 && row % ROWS_PER_SLICE === 0) yield;
    for (let column = 0; column < fineColumns; column += 1) {
      const x = sampler.minX + (fineC0 + column) * cell;
      const z = sampler.minZ + (fineR0 + row) * cell;
      let y = sampler.nodeHeight(fineC0 + column, fineR0 + row);
      const water = options.waterAt(x, z);
      if (water) y = Math.min(y, water.surface - water.depth - BED_CLEARANCE);
      heights[row * fineColumns + column] = y;
      positions.push(x, y, z);
      options.toneAt(x, z, color);
      colors.push(color.r, color.g, color.b);
      if (options.lawnAt) lawns.push(options.lawnAt(x, z));
    }
  }
  // Split on each cell's low-to-high diagonal, as the sampler interpolates it, and wound to
  // face up.
  for (let row = 0; row < fineRows - 1; row += 1) {
    for (let column = 0; column < fineColumns - 1; column += 1) {
      const a = row * fineColumns + column;
      const b = a + 1;
      const c = a + fineColumns;
      const d = c + 1;
      indices.push(a, d, b, a, c, d);
    }
  }
  yield;

  // Normals from the carved heights, by central difference, so a shore shades as the slope
  // it is drawn as.
  const normals = new Float32Array(positions.length);
  for (let row = 0; row < fineRows; row += 1) {
    if (row > 0 && row % (ROWS_PER_SLICE * 4) === 0) yield;
    for (let column = 0; column < fineColumns; column += 1) {
      const left = heights[row * fineColumns + Math.max(0, column - 1)];
      const right = heights[row * fineColumns + Math.min(fineColumns - 1, column + 1)];
      const up = heights[Math.max(0, row - 1) * fineColumns + column];
      const down = heights[Math.min(fineRows - 1, row + 1) * fineColumns + column];
      const spanX = (Math.min(fineColumns - 1, column + 1) - Math.max(0, column - 1)) * cell || cell;
      const spanZ = (Math.min(fineRows - 1, row + 1) - Math.max(0, row - 1)) * cell || cell;
      const nx = -(right - left) / spanX;
      const nz = -(down - up) / spanZ;
      const length = Math.hypot(nx, 1, nz);
      const at = (row * fineColumns + column) * 3;
      normals[at] = nx / length;
      normals[at + 1] = 1 / length;
      normals[at + 2] = nz / length;
    }
  }

  // The coarse ring, on a lattice of coarse cells aligned with the fine tier's corners.
  const ringC0 = fineC0 - Math.ceil((COARSE_REACH - FINE_REACH) / coarse) * COARSE_STEP;
  const ringC1 = fineC1 + Math.ceil((COARSE_REACH - FINE_REACH) / coarse) * COARSE_STEP;
  const ringR0 = fineR0 - Math.ceil((COARSE_REACH - FINE_REACH) / coarse) * COARSE_STEP;
  const ringR1 = fineR1 + Math.ceil((COARSE_REACH - FINE_REACH) / coarse) * COARSE_STEP;
  const ringColumns = (ringC1 - ringC0) / COARSE_STEP + 1;
  const ringRows = (ringR1 - ringR0) / COARSE_STEP + 1;
  const ringBase = positions.length / 3;
  const ringNormals: number[] = [];
  const slope = { x: 0, z: 0 };
  for (let row = 0; row < ringRows; row += 1) {
    for (let column = 0; column < ringColumns; column += 1) {
      const nodeColumn = ringC0 + column * COARSE_STEP;
      const nodeRow = ringR0 + row * COARSE_STEP;
      const x = sampler.minX + nodeColumn * cell;
      const z = sampler.minZ + nodeRow * cell;
      positions.push(x, sampler.heightAt(x, z), z);
      options.toneAt(x, z, color);
      colors.push(color.r, color.g, color.b);
      if (options.lawnAt) lawns.push(options.lawnAt(x, z));
      sampler.gradientAt(x, z, slope);
      const length = Math.hypot(slope.x, 1, slope.z);
      ringNormals.push(-slope.x / length, 1 / length, -slope.z / length);
    }
  }
  for (let row = 0; row < ringRows - 1; row += 1) {
    for (let column = 0; column < ringColumns - 1; column += 1) {
      const c0 = ringC0 + column * COARSE_STEP;
      const r0 = ringR0 + row * COARSE_STEP;
      // Inside the fine tier: drawn there already.
      if (c0 >= fineC0 && c0 + COARSE_STEP <= fineC1 && r0 >= fineR0 && r0 + COARSE_STEP <= fineR1) continue;
      const a = ringBase + row * ringColumns + column;
      const b = a + 1;
      const c = a + ringColumns;
      const d = c + 1;
      indices.push(a, d, b, a, c, d);
    }
  }
  yield;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const allNormals = new Float32Array(positions.length);
  allNormals.set(normals);
  allNormals.set(ringNormals, normals.length);
  geometry.setAttribute('normal', new THREE.BufferAttribute(allNormals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  if (options.lawnAt) geometry.setAttribute(SURFACE_LAWN_ATTRIBUTE, new THREE.Float32BufferAttribute(lawns, 1));
  geometry.setIndex(indices);
  return geometry;
}
