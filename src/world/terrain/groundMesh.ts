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
import { constrainInnerSeam, ElevationSampler, type ElevationGrid } from './elevation';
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
/** Target vertices/cells processed per generator slice so build steps stay sub-millisecond
 * even on denser inner grids. */
const VERTICES_PER_SLICE = 4_000;
const INDICES_PER_SLICE = 16_000;
/** How far under the bed a carved node goes, so the bed never meets the sheet's own depth
 * band and the shallows read as shallows. */
const BED_CLEARANCE = 0.05;

const sliceRows = (columns: number, budget: number) => Math.max(4, Math.floor(budget / Math.max(1, columns)));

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
 * When a nested inner grid is present, both tiers are carved consistently and the inner
 * perimeter is re-constrained to outer's edges so lakes and canals crossing the seam keep
 * watertight triangles.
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
  const outerSlice = sliceRows(toColumn - fromColumn + 1, VERTICES_PER_SLICE);
  let carved = 0;
  for (let row = fromRow; row <= toRow; row += 1) {
    if (row > fromRow && (row - fromRow) % outerSlice === 0) yield;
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
  const inner = sampler.inner;
  let innerGrid: ElevationGrid | undefined;
  let innerCarved = 0;
  if (inner) {
    const innerHeights = inner.heights.slice();
    const minFineX = sampler.minX + c0 * sampler.cellSize;
    const maxFineX = sampler.minX + c1 * sampler.cellSize;
    const minFineZ = sampler.minZ + r0 * sampler.cellSize;
    const maxFineZ = sampler.minZ + r1 * sampler.cellSize;
    const ic0 = Math.max(0, Math.floor((minFineX - inner.minX) / inner.cellSize));
    const ic1 = Math.min(inner.columns - 1, Math.ceil((maxFineX - inner.minX) / inner.cellSize));
    const ir0 = Math.max(0, Math.floor((minFineZ - inner.minZ) / inner.cellSize));
    const ir1 = Math.min(inner.rows - 1, Math.ceil((maxFineZ - inner.minZ) / inner.cellSize));
    const innerSlice = sliceRows(ic1 - ic0 + 1, VERTICES_PER_SLICE);
    for (let row = ir0; row <= ir1; row += 1) {
      if (row > ir0 && (row - ir0) % innerSlice === 0) yield;
      const z = inner.minZ + row * inner.cellSize;
      for (let column = ic0; column <= ic1; column += 1) {
        const water = waterAt(inner.minX + column * inner.cellSize, z);
        if (!water) continue;
        const at = row * inner.columns + column;
        const bed = (water.surface - water.depth - BED_CLEARANCE) / sampler.scale;
        if (bed < innerHeights[at]) {
          innerHeights[at] = bed;
          innerCarved += 1;
        }
      }
    }
    innerGrid = {
      minX: inner.minX,
      minZ: inner.minZ,
      cellSize: inner.cellSize,
      columns: inner.columns,
      rows: inner.rows,
      heights: innerHeights,
    };
  }
  if (!carved && !innerCarved) return sampler;
  const outerGrid: ElevationGrid = {
    minX: sampler.minX,
    minZ: sampler.minZ,
    cellSize: sampler.cellSize,
    columns: sampler.columns,
    rows: sampler.rows,
    heights,
  };
  if (innerGrid) constrainInnerSeam(outerGrid, innerGrid);
  return new ElevationSampler(innerGrid ? { ...outerGrid, inner: innerGrid } : outerGrid, sampler.scale);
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
 *
 * When `sampler.inner` is present, the outer fine tier omits the cells covered by the
 * nested inner patch and the inner patch is emitted conformally inside that hole, with
 * its perimeter vertices constrained to outer's linear edge interpolation.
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

  const inner = sampler.inner;
  const ratio = inner ? Math.round(cell / inner.cellSize) : 1;
  let holeC0 = 0;
  let holeC1 = 0;
  let holeR0 = 0;
  let holeR1 = 0;
  let ic0 = 0;
  let ir0 = 0;
  let innerCols = 0;
  let innerRows = 0;
  let hasInner = false;
  if (inner && ratio >= 2) {
    const innerOuterC0 = Math.round((inner.minX - sampler.minX) / cell);
    const innerOuterR0 = Math.round((inner.minZ - sampler.minZ) / cell);
    const innerOuterC1 = innerOuterC0 + Math.round((inner.columns - 1) / ratio);
    const innerOuterR1 = innerOuterR0 + Math.round((inner.rows - 1) / ratio);
    holeC0 = Math.max(fineC0, innerOuterC0);
    holeC1 = Math.min(fineC1, innerOuterC1);
    holeR0 = Math.max(fineR0, innerOuterR0);
    holeR1 = Math.min(fineR1, innerOuterR1);
    if (holeC1 > holeC0 && holeR1 > holeR0) {
      hasInner = true;
      ic0 = (holeC0 - innerOuterC0) * ratio;
      ir0 = (holeR0 - innerOuterR0) * ratio;
      innerCols = (holeC1 - holeC0) * ratio + 1;
      innerRows = (holeR1 - holeR0) * ratio + 1;
    }
  }

  const ringC0 = fineC0 - Math.ceil((COARSE_REACH - FINE_REACH) / coarse) * COARSE_STEP;
  const ringC1 = fineC1 + Math.ceil((COARSE_REACH - FINE_REACH) / coarse) * COARSE_STEP;
  const ringR0 = fineR0 - Math.ceil((COARSE_REACH - FINE_REACH) / coarse) * COARSE_STEP;
  const ringR1 = fineR1 + Math.ceil((COARSE_REACH - FINE_REACH) / coarse) * COARSE_STEP;
  const ringColumns = (ringC1 - ringC0) / COARSE_STEP + 1;
  const ringRows = (ringR1 - ringR0) / COARSE_STEP + 1;

  const fineVerts = fineColumns * fineRows;
  const innerVerts = hasInner ? innerCols * innerRows : 0;
  const ringVerts = ringColumns * ringRows;
  const totalVerts = fineVerts + innerVerts + ringVerts;

  const outerCellCount = (fineColumns - 1) * (fineRows - 1) - (hasInner ? (holeC1 - holeC0) * (holeR1 - holeR0) : 0);
  const innerCellCount = hasInner ? (innerCols - 1) * (innerRows - 1) : 0;
  const ringHoleCells = ((fineC1 - fineC0) / COARSE_STEP) * ((fineR1 - fineR0) / COARSE_STEP);
  const ringCellCount = (ringColumns - 1) * (ringRows - 1) - ringHoleCells;
  const totalIndices = (outerCellCount + innerCellCount + ringCellCount) * 6;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const lawns = options.lawnAt ? new Float32Array(totalVerts) : null;
  const indices = totalVerts - 1 >= 65_535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);
  let indexCursor = 0;

  const color = new THREE.Color();
  const heights = new Float32Array(fineVerts);
  const wetVerts = new Uint8Array(fineVerts);
  const fineVertSlice = sliceRows(fineColumns, VERTICES_PER_SLICE);

  for (let row = 0; row < fineRows; row += 1) {
    if (row > 0 && row % fineVertSlice === 0) yield;
    const z = sampler.minZ + (fineR0 + row) * cell;
    for (let column = 0; column < fineColumns; column += 1) {
      const x = sampler.minX + (fineC0 + column) * cell;
      let y = sampler.nodeHeight(fineC0 + column, fineR0 + row);
      const water = options.waterAt(x, z);
      const vertex = row * fineColumns + column;
      if (water) {
        y = Math.min(y, water.surface - water.depth - BED_CLEARANCE);
        wetVerts[vertex] = 1;
      }
      heights[vertex] = y;
      const at = vertex * 3;
      positions[at] = x;
      positions[at + 1] = y;
      positions[at + 2] = z;
      options.toneAt(x, z, color);
      if (water) color.multiplyScalar(0.68);
      colors[at] = color.r;
      colors[at + 1] = color.g;
      colors[at + 2] = color.b;
      if (lawns && options.lawnAt) lawns[vertex] = options.lawnAt(x, z);
    }
  }

  // Split on each cell's low-to-high diagonal, as the sampler interpolates it, and wound to
  // face up. Skip cells covered by the nested inner patch.
  const fineIdxSlice = sliceRows(fineColumns, INDICES_PER_SLICE);
  for (let row = 0; row < fineRows - 1; row += 1) {
    if (row > 0 && row % fineIdxSlice === 0) yield;
    const outerR = fineR0 + row;
    const inHoleRow = hasInner && outerR >= holeR0 && outerR < holeR1;
    for (let column = 0; column < fineColumns - 1; column += 1) {
      if (inHoleRow) {
        const outerC = fineC0 + column;
        if (outerC >= holeC0 && outerC < holeC1) continue;
      }
      const a = row * fineColumns + column;
      const b = a + 1;
      const c = a + fineColumns;
      const d = c + 1;
      indices[indexCursor++] = a;
      indices[indexCursor++] = d;
      indices[indexCursor++] = b;
      indices[indexCursor++] = a;
      indices[indexCursor++] = c;
      indices[indexCursor++] = d;
    }
  }
  yield;

  // Normals from the carved heights, by central difference, so a shore shades as the slope
  // it is drawn as. Dry vertices immediately bordering water also pick up a subtle damp
  // bank darkening so water meets land organically.
  const fineNormSlice = sliceRows(fineColumns, INDICES_PER_SLICE);
  for (let row = 0; row < fineRows; row += 1) {
    if (row > 0 && row % fineNormSlice === 0) yield;
    for (let column = 0; column < fineColumns; column += 1) {
      const leftIdx = row * fineColumns + Math.max(0, column - 1);
      const rightIdx = row * fineColumns + Math.min(fineColumns - 1, column + 1);
      const upIdx = Math.max(0, row - 1) * fineColumns + column;
      const downIdx = Math.min(fineRows - 1, row + 1) * fineColumns + column;
      const left = heights[leftIdx];
      const right = heights[rightIdx];
      const up = heights[upIdx];
      const down = heights[downIdx];
      const spanX = (Math.min(fineColumns - 1, column + 1) - Math.max(0, column - 1)) * cell || cell;
      const spanZ = (Math.min(fineRows - 1, row + 1) - Math.max(0, row - 1)) * cell || cell;
      const nx = -(right - left) / spanX;
      const nz = -(down - up) / spanZ;
      const length = Math.hypot(nx, 1, nz);
      const vertex = row * fineColumns + column;
      const at = vertex * 3;
      normals[at] = nx / length;
      normals[at + 1] = 1 / length;
      normals[at + 2] = nz / length;
      if (!wetVerts[vertex] && heights[vertex] < 2.2
        && (wetVerts[leftIdx] || wetVerts[rightIdx] || wetVerts[upIdx] || wetVerts[downIdx])) {
        colors[at] *= 0.86;
        colors[at + 1] *= 0.87;
        colors[at + 2] *= 0.85;
      }
    }
  }

  // Nested high-resolution inner patch inside the outer hole.
  const innerBase = fineVerts;
  if (hasInner && inner) {
    const innerCell = inner.cellSize;
    const innerHeights = new Float32Array(innerVerts);
    const innerVertSlice = sliceRows(innerCols, VERTICES_PER_SLICE);
    for (let row = 0; row < innerRows; row += 1) {
      if (row > 0 && row % innerVertSlice === 0) yield;
      const z = inner.minZ + (ir0 + row) * innerCell;
      for (let column = 0; column < innerCols; column += 1) {
        const x = inner.minX + (ic0 + column) * innerCell;
        let y = inner.nodeHeight(ic0 + column, ir0 + row);
        const water = options.waterAt(x, z);
        if (water) y = Math.min(y, water.surface - water.depth - BED_CLEARANCE);
        innerHeights[row * innerCols + column] = y;
      }
    }
    // Enforce exact linear agreement along all four perimeter edges against the carved outer
    // fine heights so the seam is watertight even when waterAt carves directly in this call.
    const holeFineC0 = holeC0 - fineC0;
    const holeFineR0 = holeR0 - fineR0;
    for (const row of [0, innerRows - 1]) {
      const fr = holeFineR0 + Math.round(row / ratio);
      const rowBase = row * innerCols;
      for (let column = 0; column < innerCols; column += 1) {
        const fc = holeFineC0 + Math.floor(column / ratio);
        const frac = (column % ratio) / ratio;
        const h0 = heights[fr * fineColumns + fc];
        const h1 = frac > 0 ? heights[fr * fineColumns + fc + 1] : h0;
        innerHeights[rowBase + column] = h0 + (h1 - h0) * frac;
      }
    }
    for (const column of [0, innerCols - 1]) {
      const fc = holeFineC0 + Math.round(column / ratio);
      for (let row = 0; row < innerRows; row += 1) {
        const fr = holeFineR0 + Math.floor(row / ratio);
        const frac = (row % ratio) / ratio;
        const h0 = heights[fr * fineColumns + fc];
        const h1 = frac > 0 ? heights[(fr + 1) * fineColumns + fc] : h0;
        innerHeights[row * innerCols + column] = h0 + (h1 - h0) * frac;
      }
    }
    for (let row = 0; row < innerRows; row += 1) {
      if (row > 0 && row % innerVertSlice === 0) yield;
      const z = inner.minZ + (ir0 + row) * innerCell;
      for (let column = 0; column < innerCols; column += 1) {
        const x = inner.minX + (ic0 + column) * innerCell;
        const local = row * innerCols + column;
        const vertex = innerBase + local;
        const at = vertex * 3;
        positions[at] = x;
        positions[at + 1] = innerHeights[local];
        positions[at + 2] = z;
        options.toneAt(x, z, color);
        colors[at] = color.r;
        colors[at + 1] = color.g;
        colors[at + 2] = color.b;
        if (lawns && options.lawnAt) lawns[vertex] = options.lawnAt(x, z);
      }
    }
    const innerNormSlice = sliceRows(innerCols, INDICES_PER_SLICE);
    for (let row = 0; row < innerRows; row += 1) {
      if (row > 0 && row % innerNormSlice === 0) yield;
      for (let column = 0; column < innerCols; column += 1) {
        const left = innerHeights[row * innerCols + Math.max(0, column - 1)];
        const right = innerHeights[row * innerCols + Math.min(innerCols - 1, column + 1)];
        const up = innerHeights[Math.max(0, row - 1) * innerCols + column];
        const down = innerHeights[Math.min(innerRows - 1, row + 1) * innerCols + column];
        const spanX = (Math.min(innerCols - 1, column + 1) - Math.max(0, column - 1)) * innerCell || innerCell;
        const spanZ = (Math.min(innerRows - 1, row + 1) - Math.max(0, row - 1)) * innerCell || innerCell;
        const nx = -(right - left) / spanX;
        const nz = -(down - up) / spanZ;
        const length = Math.hypot(nx, 1, nz);
        const at = (innerBase + row * innerCols + column) * 3;
        normals[at] = nx / length;
        normals[at + 1] = 1 / length;
        normals[at + 2] = nz / length;
      }
    }
    const innerIdxSlice = sliceRows(innerCols, INDICES_PER_SLICE);
    for (let row = 0; row < innerRows - 1; row += 1) {
      if (row > 0 && row % innerIdxSlice === 0) yield;
      for (let column = 0; column < innerCols - 1; column += 1) {
        const a = innerBase + row * innerCols + column;
        const b = a + 1;
        const c = a + innerCols;
        const d = c + 1;
        indices[indexCursor++] = a;
        indices[indexCursor++] = d;
        indices[indexCursor++] = b;
        indices[indexCursor++] = a;
        indices[indexCursor++] = c;
        indices[indexCursor++] = d;
      }
    }
    yield;
  }

  // The coarse ring, on a lattice of coarse cells aligned with the fine tier's corners.
  const ringBase = fineVerts + innerVerts;
  const slope = { x: 0, z: 0 };
  const ringVertSlice = sliceRows(ringColumns, VERTICES_PER_SLICE);
  for (let row = 0; row < ringRows; row += 1) {
    if (row > 0 && row % ringVertSlice === 0) yield;
    for (let column = 0; column < ringColumns; column += 1) {
      const nodeColumn = ringC0 + column * COARSE_STEP;
      const nodeRow = ringR0 + row * COARSE_STEP;
      const x = sampler.minX + nodeColumn * cell;
      const z = sampler.minZ + nodeRow * cell;
      const vertex = ringBase + row * ringColumns + column;
      const at = vertex * 3;
      positions[at] = x;
      positions[at + 1] = sampler.heightAt(x, z);
      positions[at + 2] = z;
      options.toneAt(x, z, color);
      colors[at] = color.r;
      colors[at + 1] = color.g;
      colors[at + 2] = color.b;
      if (lawns && options.lawnAt) lawns[vertex] = options.lawnAt(x, z);
      sampler.gradientAt(x, z, slope);
      const length = Math.hypot(slope.x, 1, slope.z);
      normals[at] = -slope.x / length;
      normals[at + 1] = 1 / length;
      normals[at + 2] = -slope.z / length;
    }
  }
  const ringIdxSlice = sliceRows(ringColumns, INDICES_PER_SLICE);
  for (let row = 0; row < ringRows - 1; row += 1) {
    if (row > 0 && row % ringIdxSlice === 0) yield;
    for (let column = 0; column < ringColumns - 1; column += 1) {
      const c0 = ringC0 + column * COARSE_STEP;
      const r0 = ringR0 + row * COARSE_STEP;
      // Inside the fine tier: drawn there already.
      if (c0 >= fineC0 && c0 + COARSE_STEP <= fineC1 && r0 >= fineR0 && r0 + COARSE_STEP <= fineR1) continue;
      const a = ringBase + row * ringColumns + column;
      const b = a + 1;
      const c = a + ringColumns;
      const d = c + 1;
      indices[indexCursor++] = a;
      indices[indexCursor++] = d;
      indices[indexCursor++] = b;
      indices[indexCursor++] = a;
      indices[indexCursor++] = c;
      indices[indexCursor++] = d;
    }
  }
  yield;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (lawns) geometry.setAttribute(SURFACE_LAWN_ATTRIBUTE, new THREE.BufferAttribute(lawns, 1));
  geometry.setIndex(new THREE.BufferAttribute(indexCursor === indices.length ? indices : indices.subarray(0, indexCursor), 1));
  return geometry;
}
