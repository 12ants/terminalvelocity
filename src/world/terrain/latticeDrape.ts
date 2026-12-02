/**
 * Lays finished geometry onto the real ground exactly: every triangle is cut along the
 * creases of the elevation grid's own triangulation (elevation.ts), so each piece lies in
 * one ground triangle, where the ground is a plane, and is lifted by it.
 *
 * Moving each vertex up by the ground under it is not enough. Between two vertices a
 * triangle is a plane and the ground is not: on the Stockholm tiles a road with a vertex
 * every 8m missed the drawn ground by 7cm at the 95th percentile and 15cm at the 99th,
 * against a road standing 3cm over it, and a landuse top triangulated on its own vertices
 * did the same. Cut on the lattice, the road, the landuse under it and the ground mesh are
 * the same planes offset by their relief, so every clearance the relief-frame builders
 * guarantee (a road over a bank, a bank over the plane) holds after the lift as it did
 * before, exactly, rather than to within a tolerance someone has to keep re-measuring.
 *
 * Vertical faces (a kerb, a slab edge) have no area to cut in plan; they are split instead
 * where the line they stand on crosses a crease, which keeps their foot on the ground.
 *
 * Every attribute is carried through by barycentric interpolation, and a `normal` is
 * sheared by the ground's slope the way the positions are, so whatever the layer's shading
 * was on the flat it is on the hill.
 *
 * It is most of what real elevation adds to a world build, so it is written to allocate
 * nothing per triangle: each clipped piece's corners are written once and fanned by index,
 * and the clip works in preallocated scratch.
 */
import * as THREE from 'three';
import type { ElevationSampler } from './elevation';

/** Work between two yields of `drapeOnLatticeJob` — a cell visited or a vertex written
 * counts one — about a millisecond's worth. Counted in work rather than input triangles:
 * one triangle of a district-sized landuse top covers thousands of cells. */
const WORK_PER_SLICE = 6_000;

/** Below this plan area (m²) a triangle is treated as vertical. */
const VERTICAL_AREA = 1e-4;

/** Floats per polygon vertex while clipping: u, v (lattice units) and three weights. */
const STRIDE = 5;
/** A triangle clipped by a strip, a column and a diagonal has at most 3 + 4 + 1 corners. */
const MAX_POLYGON = 12;

type NumericArray = Float32Array | Float64Array | Int32Array | Uint32Array | Uint16Array | Uint8Array | Int16Array | Int8Array | Uint8ClampedArray;

interface AttributeLayout {
  name: string;
  itemSize: number;
  normalized: boolean;
  integer: boolean;
  source: ArrayLike<number>;
  out: NumericArray;
  length: number;
  ctor: new (length: number) => NumericArray;
}

export interface LatticeDrapeOptions {
  /** The heights already include the ground at each vertex (the road drape and the junction
   * planners work in the world's own heights): it is taken off before the cut and put back,
   * exactly, after it. Otherwise they are heights over the ground. */
  absolute: boolean;
  /** Whether the `normal`s were worked out on the absolute positions (computeVertexNormals
   * after the lift), and so already lean with the ground, or set over flat ground. Absolute
   * ones are straightened at their own vertex before the cut, so the slope is not added
   * twice. Defaults to `absolute`. */
  absoluteNormals?: boolean;
  /**
   * Only what lies inside this box (world metres) is kept, cut at its edge on lattice lines.
   * A landuse polygon or a road is drawn whole once any of it is in range, and past the
   * ground mesh's fine tier (groundMesh.ts) it would lie on ground drawn far coarser than
   * itself, under the fog, for most of the vertices a build writes.
   */
  within?: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Cells (by lattice column and row) to leave out: drawn some other way by the caller,
   * as the inside of a landuse top is (drapeFlatTop). */
  skipCell?: (column: number, row: number) => boolean;
}

/**
 * `geometry` laid on the ground, as a new indexed geometry with the same attributes and
 * groups.
 */
export function* drapeOnLatticeJob(
  geometry: THREE.BufferGeometry,
  sampler: ElevationSampler,
  options: LatticeDrapeOptions,
): Generator<void, THREE.BufferGeometry, void> {
  const absolute = options.absolute;
  const skipCell = options.skipCell;
  const absoluteNormals = options.absoluteNormals ?? absolute;
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0) return geometry.clone();
  if (position instanceof THREE.InterleavedBufferAttribute) throw new Error('drapeOnLattice does not take interleaved positions');
  const index = geometry.getIndex();
  const cornerCount = index ? index.count : position.count;
  const triangleCount = Math.floor(cornerCount / 3);
  const indexArray = index ? index.array : null;
  const px = position.array as ArrayLike<number>;
  const capacity = Math.max(64, triangleCount * 4);

  const layouts: AttributeLayout[] = [];
  for (const name of Object.keys(geometry.attributes)) {
    const attribute = geometry.getAttribute(name);
    if (!(attribute instanceof THREE.BufferAttribute) || name === 'position') continue;
    const ctor = (attribute.array as Float32Array).constructor as AttributeLayout['ctor'];
    layouts.push({
      name,
      itemSize: attribute.itemSize,
      normalized: attribute.normalized,
      integer: !(attribute.array instanceof Float32Array || attribute.array instanceof Float64Array),
      source: attribute.array,
      out: new ctor(capacity * attribute.itemSize),
      length: 0,
      ctor,
    });
  }
  const normalLayout = layouts.find((layout) => layout.name === 'normal' && layout.itemSize === 3) ?? null;

  // Per source vertex, once: its height over the ground, and its normal on the flat.
  const reliefY = new Float64Array(position.count);
  const slope = { x: 0, z: 0 };
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    reliefY[vertex] = px[vertex * 3 + 1] - (absolute ? sampler.heightAt(px[vertex * 3], px[vertex * 3 + 2]) : 0);
  }
  if (normalLayout && absoluteNormals) {
    const flat = new Float32Array(normalLayout.source.length);
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      sampler.gradientAt(px[vertex * 3], px[vertex * 3 + 2], slope);
      const ny = normalLayout.source[vertex * 3 + 1];
      flat[vertex * 3] = normalLayout.source[vertex * 3] + slope.x * ny;
      flat[vertex * 3 + 1] = ny;
      flat[vertex * 3 + 2] = normalLayout.source[vertex * 3 + 2] + slope.z * ny;
    }
    normalLayout.source = flat;
  }

  let positions = new Float32Array(capacity * 3);
  let vertexCount = 0;
  let indices = new Uint32Array(capacity * 3);
  let indexCount = 0;

  const cell = sampler.cellSize;
  const inverse = 1 / cell;
  const lastCellColumn = sampler.columns - 2;
  const lastCellRow = sampler.rows - 2;
  const inner = sampler.inner;
  const innerRatio = inner ? Math.round(cell / inner.cellSize) : 1;
  const hasInner = inner !== null && innerRatio >= 2;
  const innerC0 = hasInner ? Math.round((inner.minX - sampler.minX) * inverse) : 0;
  const innerC1 = hasInner ? innerC0 + Math.round((inner.columns - 1) / innerRatio) : 0;
  const innerR0 = hasInner ? Math.round((inner.minZ - sampler.minZ) * inverse) : 0;
  const innerR1 = hasInner ? innerR0 + Math.round((inner.rows - 1) / innerRatio) : 0;
  const inInnerCell = (c: number, r: number) => hasInner && c >= innerC0 && c < innerC1 && r >= innerR0 && r < innerR1;
  // The kept box in cells, outward to whole cells.
  const keepC0 = options.within ? Math.floor((options.within.minX - sampler.minX) * inverse) : -Infinity;
  const keepC1 = options.within ? Math.ceil((options.within.maxX - sampler.minX) * inverse) - 1 : Infinity;
  const keepR0 = options.within ? Math.floor((options.within.minZ - sampler.minZ) * inverse) : -Infinity;
  const keepR1 = options.within ? Math.ceil((options.within.maxZ - sampler.minZ) * inverse) - 1 : Infinity;
  const triangle = new Float64Array(3 * STRIDE);
  const strip = new Float64Array(MAX_POLYGON * STRIDE);
  const scratchA = new Float64Array(MAX_POLYGON * STRIDE);
  const scratchB = new Float64Array(MAX_POLYGON * STRIDE);
  const subStrip = new Float64Array(MAX_POLYGON * STRIDE);
  const subA = new Float64Array(MAX_POLYGON * STRIDE);
  const subB = new Float64Array(MAX_POLYGON * STRIDE);
  const piece = new Float64Array(MAX_POLYGON * STRIDE);
  const cuts: number[] = [];
  // The three source vertices of the triangle being cut.
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let x0 = 0; let x1 = 0; let x2 = 0;
  let z0 = 0; let z1 = 0; let z2 = 0;
  let y0 = 0; let y1 = 0; let y2 = 0;

  const grow = (vertices: number, corners: number) => {
    if (vertexCount + vertices > positions.length / 3) {
      const grown = new Float32Array(Math.max(positions.length * 2, (vertexCount + vertices) * 3));
      grown.set(positions.subarray(0, vertexCount * 3));
      positions = grown;
      for (const layout of layouts) {
        const next = new layout.ctor(grown.length / 3 * layout.itemSize);
        next.set(layout.out.subarray(0, layout.length) as never);
        layout.out = next;
      }
    }
    if (indexCount + corners > indices.length) {
      const grown = new Uint32Array(Math.max(indices.length * 2, indexCount + corners));
      grown.set(indices.subarray(0, indexCount));
      indices = grown;
    }
  };

  /** Writes one vertex at weights (w0, w1, w2) of the source triangle; returns its index. */
  const emit = (w0: number, w1: number, w2: number): number => {
    const x = x0 * w0 + x1 * w1 + x2 * w2;
    const z = z0 * w0 + z1 * w1 + z2 * w2;
    const at = vertexCount * 3;
    positions[at] = x;
    positions[at + 1] = y0 * w0 + y1 * w1 + y2 * w2 + sampler.heightAt(x, z);
    positions[at + 2] = z;
    for (let l = 0; l < layouts.length; l += 1) {
      const layout = layouts[l];
      const size = layout.itemSize;
      const source = layout.source;
      const out = layout.out;
      const a = s0 * size;
      const b = s1 * size;
      const c = s2 * size;
      const base = layout.length;
      for (let component = 0; component < size; component += 1) {
        const value = source[a + component] * w0 + source[b + component] * w1 + source[c + component] * w2;
        out[base + component] = layout.integer ? Math.round(value) : value;
      }
      if (layout === normalLayout) {
        // Positions are sheared by y' = y + h(x, z); normals go by its inverse transpose.
        sampler.gradientAt(x, z, slope);
        const ny = out[base + 1];
        const tx = out[base] - slope.x * ny;
        const tz = out[base + 2] - slope.z * ny;
        const length = Math.hypot(tx, ny, tz) || 1;
        out[base] = tx / length;
        out[base + 1] = ny / length;
        out[base + 2] = tz / length;
      }
      layout.length = base + size;
    }
    return vertexCount++;
  };

  /**
   * Vertices already written, so each point is written once. A lattice node inside a big
   * landuse top is a corner of six pieces, and a crease crossing one of two; written per
   * piece, the parks of a hilly snapshot came to four times the vertices.
   *
   * A source vertex is one point whichever triangle reaches it, and so is a crossing on a
   * source edge, which an indexed mesh shares between the two triangles either side: those
   * are kept for the whole geometry (an edge's crossings only while the pair of vertex
   * numbers and the place along it fit one exact float key). A point inside one triangle
   * is kept until the next, by its weights in it.
   */
  const sourceVertices = new Int32Array(position.count).fill(-1);
  const edgePoints = position.count <= 65_535 ? new Map<number, number>() : null;
  const shared = new Map<number, number>();
  const ON_EDGE = 1e-9;
  const vertexAt = (w0: number, w1: number, w2: number): number => {
    const off0 = w0 < ON_EDGE;
    const off1 = w1 < ON_EDGE;
    const off2 = w2 < ON_EDGE;
    if ((off1 && off2) || (off0 && off2) || (off0 && off1)) {
      const source = !off0 ? s0 : !off1 ? s1 : s2;
      if (sourceVertices[source] < 0) sourceVertices[source] = emit(off0 ? 0 : 1, off1 ? 0 : 1, off2 ? 0 : 1);
      return sourceVertices[source];
    }
    let key: number;
    let map = shared;
    if (edgePoints && (off0 || off1 || off2)) {
      // The edge's two ends, low number first, and how far along from the low one.
      const a = off0 ? s1 : s0;
      const b = off0 ? s2 : off1 ? s2 : s1;
      const wa = off0 ? w1 : w0;
      const wb = off0 ? w2 : off1 ? w2 : w1;
      const low = Math.min(a, b);
      const along = low === a ? wb / (wa + wb) : wa / (wa + wb);
      key = (low * 65_536 + Math.max(a, b)) * 1_048_576 + Math.round(along * 1e6);
      map = edgePoints;
    } else {
      key = Math.round(w0 * 1e7) * 2e7 + Math.round(w1 * 1e7);
    }
    const known = map.get(key);
    if (known !== undefined) return known;
    const index = emit(w0, w1, w2);
    map.set(key, index);
    return index;
  };
  const corners: number[] = [];

  /** Writes a clipped polygon's corners (once per source triangle) and fans them by index,
   * leaving out slivers with no area in plan (for a vertical face, nothing). */
  const emitPolygon = (polygon: Float64Array, count: number, vertical: boolean): number => {
    if (count < 3) return 0;
    grow(count, (count - 2) * 3);
    const before = vertexCount;
    corners.length = 0;
    for (let corner = 0; corner < count; corner += 1) {
      const at = corner * STRIDE;
      corners.push(vertexAt(polygon[at + 2], polygon[at + 3], polygon[at + 4]));
    }
    for (let fan = 1; fan < count - 1; fan += 1) {
      if (!vertical) {
        const b = fan * STRIDE;
        const c = (fan + 1) * STRIDE;
        const area = (polygon[b] - polygon[0]) * (polygon[c + 1] - polygon[1])
          - (polygon[c] - polygon[0]) * (polygon[b + 1] - polygon[1]);
        if (Math.abs(area) < 1e-12) continue;
      }
      indices[indexCount] = corners[0];
      indices[indexCount + 1] = corners[fan];
      indices[indexCount + 2] = corners[fan + 1];
      indexCount += 3;
    }
    return vertexCount - before;
  };

  const emitWhole = () => {
    grow(3, 3);
    indices[indexCount] = emit(1, 0, 0);
    indices[indexCount + 1] = emit(0, 1, 0);
    indices[indexCount + 2] = emit(0, 0, 1);
    indexCount += 3;
  };

  const loadTriangle = (u0: number, v0: number, u1: number, v1: number, u2: number, v2: number) => {
    triangle[0] = u0; triangle[1] = v0; triangle[2] = 1; triangle[3] = 0; triangle[4] = 0;
    triangle[5] = u1; triangle[6] = v1; triangle[7] = 0; triangle[8] = 1; triangle[9] = 0;
    triangle[10] = u2; triangle[11] = v2; triangle[12] = 0; triangle[13] = 0; triangle[14] = 1;
  };

  const pushCrossings = (
    start: number,
    delta: number,
    length: number,
    filter?: (s: number) => boolean,
  ) => {
    if (Math.abs(delta) < 1e-12) return;
    const end = start + delta * length;
    for (let line = Math.ceil(Math.min(start, end)); line <= Math.floor(Math.max(start, end)); line += 1) {
      const s = (line - start) / delta;
      if (s > 1e-6 && s < length - 1e-6 && (!filter || filter(s))) cuts.push(s);
    }
  };

  /** A face standing on a line: split where the line crosses a column, a row or a diagonal. */
  const splitVertical = (u0: number, v0: number, u1: number, v1: number, u2: number, v2: number): number => {
    // The longest plan edge is the line the face stands on.
    const l01 = Math.hypot(u1 - u0, v1 - v0);
    const l12 = Math.hypot(u2 - u1, v2 - v1);
    const l20 = Math.hypot(u0 - u2, v0 - v2);
    let fromU = u0; let fromV = v0; let toU = u1; let toV = v1; let best = l01;
    if (l12 > best) { fromU = u1; fromV = v1; toU = u2; toV = v2; best = l12; }
    if (l20 > best) { fromU = u2; fromV = v2; toU = u0; toV = v0; best = l20; }
    if (!(best > 1e-9)) {
      emitWhole();
      return 3;
    }
    const du = (toU - fromU) / best;
    const dv = (toV - fromV) / best;
    cuts.length = 0;
    pushCrossings(fromU, du, best);
    pushCrossings(fromV, dv, best);
    pushCrossings(fromU - fromV, du - dv, best);
    if (hasInner) {
      const minSegU = Math.min(fromU, toU);
      const maxSegU = Math.max(fromU, toU);
      const minSegV = Math.min(fromV, toV);
      const maxSegV = Math.max(fromV, toV);
      if (maxSegU >= innerC0 && minSegU <= innerC1 && maxSegV >= innerR0 && minSegV <= innerR1) {
        const insideInner = (s: number) => {
          const u = fromU + du * s;
          const v = fromV + dv * s;
          return u >= innerC0 - 1e-6 && u <= innerC1 + 1e-6 && v >= innerR0 - 1e-6 && v <= innerR1 + 1e-6;
        };
        pushCrossings((fromU - innerC0) * innerRatio, du * innerRatio, best, insideInner);
        pushCrossings((fromV - innerR0) * innerRatio, dv * innerRatio, best, insideInner);
        pushCrossings(
          ((fromU - innerC0) - (fromV - innerR0)) * innerRatio,
          (du - dv) * innerRatio,
          best,
          insideInner,
        );
      }
    }
    if (cuts.length === 0) {
      emitWhole();
      return 3;
    }
    cuts.sort((a, b) => a - b);
    // Deduplicate overlapping outer/inner crease crossings so zero-width slivers are skipped.
    let uniqueCount = 1;
    for (let k = 1; k < cuts.length; k += 1) {
      if (cuts[k] - cuts[uniqueCount - 1] > 1e-6) cuts[uniqueCount++] = cuts[k];
    }
    cuts.length = uniqueCount;
    // Each corner's `u` slot holds its distance along the line, so the clip is 1D.
    loadTriangle(
      (u0 - fromU) * du + (v0 - fromV) * dv, 0,
      (u1 - fromU) * du + (v1 - fromV) * dv, 0,
      (u2 - fromU) * du + (v2 - fromV) * dv, 0,
    );
    let written = 0;
    for (let k = 0; k <= cuts.length; k += 1) {
      let count = 3;
      let source: Float64Array = triangle;
      if (k > 0) {
        count = clipInto(source, count, scratchA, 1, 0, -cuts[k - 1]);
        source = scratchA;
      }
      if (count >= 3 && k < cuts.length) {
        count = clipInto(source, count, piece, -1, 0, cuts[k]);
        source = piece;
      }
      if (count >= 3) written += emitPolygon(source, count, true);
    }
    return written;
  };

  let work = 0;
  const groups = geometry.groups.length
    ? geometry.groups
    : [{ start: 0, count: cornerCount, materialIndex: 0 }];
  const outGroups: Array<{ start: number; count: number; materialIndex: number }> = [];
  for (const group of groups) {
    const groupStart = indexCount;
    const end = Math.min(group.start + group.count, cornerCount);
    for (let corner = group.start; corner + 2 < end; corner += 3) {
      if (work >= WORK_PER_SLICE) {
        work = 0;
        yield;
      }
      work += 1;
      s0 = indexArray ? indexArray[corner] : corner;
      s1 = indexArray ? indexArray[corner + 1] : corner + 1;
      s2 = indexArray ? indexArray[corner + 2] : corner + 2;
      x0 = px[s0 * 3]; z0 = px[s0 * 3 + 2]; y0 = reliefY[s0];
      x1 = px[s1 * 3]; z1 = px[s1 * 3 + 2]; y1 = reliefY[s1];
      x2 = px[s2 * 3]; z2 = px[s2 * 3 + 2]; y2 = reliefY[s2];
      if (shared.size) shared.clear();
      const u0 = (x0 - sampler.minX) * inverse;
      const v0 = (z0 - sampler.minZ) * inverse;
      const u1 = (x1 - sampler.minX) * inverse;
      const v1 = (z1 - sampler.minZ) * inverse;
      const u2 = (x2 - sampler.minX) * inverse;
      const v2 = (z2 - sampler.minZ) * inverse;
      const minU = Math.min(u0, u1, u2);
      const maxU = Math.max(u0, u1, u2);
      const minV = Math.min(v0, v1, v2);
      const maxV = Math.max(v0, v1, v2);
      if (maxU < keepC0 || minU > keepC1 + 1 || maxV < keepR0 || minV > keepR1 + 1) continue;
      const straddles = minU < keepC0 || maxU > keepC1 + 1 || minV < keepR0 || maxV > keepR1 + 1;
      // No grid to cut it on: lift it as it is.
      if (!(minU >= 0 && minV >= 0 && maxU <= lastCellColumn + 1 && maxV <= lastCellRow + 1)) {
        emitWhole();
        continue;
      }
      const c0 = Math.floor(minU);
      const r0 = Math.floor(minV);
      // One ground triangle holds it all: lift it as it is.
      if (!straddles && Math.floor(maxU) === c0 && Math.floor(maxV) === r0) {
        if (skipCell && skipCell(c0, r0)) continue;
        if (!inInnerCell(c0, r0)) {
          const side0 = u0 - c0 >= v0 - r0;
          if (side0 === (u1 - c0 >= v1 - r0) && side0 === (u2 - c0 >= v2 - r0)) {
            emitWhole();
            continue;
          }
        } else {
          const iu0 = (u0 - c0) * innerRatio;
          const iv0 = (v0 - r0) * innerRatio;
          const iu1 = (u1 - c0) * innerRatio;
          const iv1 = (v1 - r0) * innerRatio;
          const iu2 = (u2 - c0) * innerRatio;
          const iv2 = (v2 - r0) * innerRatio;
          const sc0 = Math.floor(Math.min(iu0, iu1, iu2));
          const sr0 = Math.floor(Math.min(iv0, iv1, iv2));
          if (Math.floor(Math.max(iu0, iu1, iu2)) === sc0 && Math.floor(Math.max(iv0, iv1, iv2)) === sr0) {
            const side0 = iu0 - sc0 >= iv0 - sr0;
            if (side0 === (iu1 - sc0 >= iv1 - sr0) && side0 === (iu2 - sc0 >= iv2 - sr0)) {
              emitWhole();
              continue;
            }
          }
        }
      }
      const planArea = Math.abs((x1 - x0) * (z2 - z0) - (x2 - x0) * (z1 - z0)) / 2;
      if (planArea < VERTICAL_AREA) {
        work += splitVertical(u0, v0, u1, v1, u2, v2);
        continue;
      }
      loadTriangle(u0, v0, u1, v1, u2, v2);
      const r1 = Math.min(Math.floor(maxV), keepR1);
      // A row of cells at a time, and in it only the columns the triangle reaches: a sliver
      // of a big landuse top has a bounding box of thousands of cells it never touches.
      for (let row = Math.max(r0, keepR0); row <= r1; row += 1) {
        let count = clipInto(triangle, 3, scratchA, 0, 1, -row);
        if (count === 0) continue;
        const stripCount = clipInto(scratchA, count, strip, 0, -1, row + 1);
        if (stripCount < 3) continue;
        let low = Infinity;
        let high = -Infinity;
        for (let at = 0; at < stripCount; at += 1) {
          const u = strip[at * STRIDE];
          if (u < low) low = u;
          if (u > high) high = u;
        }
        for (let column = Math.max(Math.floor(low), keepC0); column <= Math.min(Math.floor(high), keepC1); column += 1) {
          work += 1;
          if (skipCell && skipCell(column, row)) continue;
          count = clipInto(strip, stripCount, scratchA, 1, 0, -column);
          if (count === 0) continue;
          count = clipInto(scratchA, count, scratchB, -1, 0, column + 1);
          if (count < 3) continue;
          if (!inInnerCell(column, row)) {
            // The cell's two ground triangles: below its diagonal (u - c >= v - r) and above.
            work += emitPolygon(piece, clipInto(scratchB, count, piece, 1, -1, row - column), false);
            work += emitPolygon(piece, clipInto(scratchB, count, piece, -1, 1, column - row), false);
          } else {
            // Outer cell lies inside the nested inner grid: cut onto its ratio×ratio sub-cells
            // and their diagonals so every triangle stays parallel to the inner ground mesh.
            let minSubV = Infinity;
            let maxSubV = -Infinity;
            for (let at = 0; at < count; at += 1) {
              const v = scratchB[at * STRIDE + 1];
              if (v < minSubV) minSubV = v;
              if (v > maxSubV) maxSubV = v;
            }
            const srFrom = Math.max(0, Math.floor((minSubV - row) * innerRatio));
            const srTo = Math.min(innerRatio - 1, Math.floor((maxSubV - row) * innerRatio));
            for (let sr = srFrom; sr <= srTo; sr += 1) {
              const vLow = row + sr / innerRatio;
              const vHigh = row + (sr + 1) / innerRatio;
              let subCount = clipInto(scratchB, count, subA, 0, 1, -vLow);
              if (subCount === 0) continue;
              const subStripCount = clipInto(subA, subCount, subStrip, 0, -1, vHigh);
              if (subStripCount < 3) continue;
              let minSubU = Infinity;
              let maxSubU = -Infinity;
              for (let at = 0; at < subStripCount; at += 1) {
                const u = subStrip[at * STRIDE];
                if (u < minSubU) minSubU = u;
                if (u > maxSubU) maxSubU = u;
              }
              const scFrom = Math.max(0, Math.floor((minSubU - column) * innerRatio));
              const scTo = Math.min(innerRatio - 1, Math.floor((maxSubU - column) * innerRatio));
              for (let sc = scFrom; sc <= scTo; sc += 1) {
                work += 1;
                const uLow = column + sc / innerRatio;
                const uHigh = column + (sc + 1) / innerRatio;
                subCount = clipInto(subStrip, subStripCount, subA, 1, 0, -uLow);
                if (subCount === 0) continue;
                subCount = clipInto(subA, subCount, subB, -1, 0, uHigh);
                if (subCount < 3) continue;
                work += emitPolygon(piece, clipInto(subB, subCount, piece, 1, -1, vLow - uLow), false);
                work += emitPolygon(piece, clipInto(subB, subCount, piece, -1, 1, uLow - vLow), false);
              }
            }
          }
        }
      }
    }
    const count = indexCount - groupStart;
    if (count > 0) outGroups.push({ start: groupStart, count, materialIndex: group.materialIndex ?? 0 });
  }

  const draped = new THREE.BufferGeometry();
  draped.setAttribute('position', new THREE.BufferAttribute(positions.slice(0, vertexCount * 3), 3));
  for (const layout of layouts) {
    draped.setAttribute(layout.name, new THREE.BufferAttribute(layout.out.slice(0, layout.length), layout.itemSize, layout.normalized));
  }
  draped.setIndex(new THREE.BufferAttribute(
    vertexCount - 1 >= 65_535 ? indices.slice(0, indexCount) : Uint16Array.from(indices.subarray(0, indexCount)),
    1,
  ));
  if (geometry.groups.length) for (const group of outGroups) draped.addGroup(group.start, group.count, group.materialIndex);
  draped.name = geometry.name;
  return draped;
}

/** `drapeOnLatticeJob` run whole. */
export function drapeOnLattice(geometry: THREE.BufferGeometry, sampler: ElevationSampler, options: LatticeDrapeOptions): THREE.BufferGeometry {
  const job = drapeOnLatticeJob(geometry, sampler, options);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Sutherland–Hodgman against `a·u + b·v + c >= 0`, from `input` into `output`. */
function clipInto(input: Float64Array, count: number, output: Float64Array, a: number, b: number, c: number): number {
  let written = 0;
  let current = (count - 1) * STRIDE;
  let dc = a * input[current] + b * input[current + 1] + c;
  for (let index = 0; index < count; index += 1) {
    const next = index * STRIDE;
    const dn = a * input[next] + b * input[next + 1] + c;
    // The edge from `current` to `next`: its crossing, then `next` if it is kept.
    if ((dc >= 0) !== (dn >= 0) && written < MAX_POLYGON) {
      const t = dc / (dc - dn);
      const out = written * STRIDE;
      for (let k = 0; k < STRIDE; k += 1) output[out + k] = input[current + k] + (input[next + k] - input[current + k]) * t;
      written += 1;
    }
    if (dn >= 0 && written < MAX_POLYGON) {
      const out = written * STRIDE;
      for (let k = 0; k < STRIDE; k += 1) output[out + k] = input[next + k];
      written += 1;
    }
    current = next;
    dc = dn;
  }
  return written;
}
