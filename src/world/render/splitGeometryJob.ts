/**
 * One large mesh as several, by where its triangles lie, so three can frustum-cull the
 * parts the camera is not looking at.
 *
 * three culls whole meshes against their bounding sphere. The flat world's big surfaces
 * were cheap (the ground was two triangles), but over real elevation the ground mesh and
 * the larger landuse polygons are cut on the 8m elevation grid (latticeDrape.ts): the
 * ground alone is about 350 000 triangles, with a bounding sphere wider than the far
 * plane, so all of it was drawn every frame whichever way the camera faced, and software
 * WebGL ran the hilly world at under half the flat world's frame rate.
 *
 * Triangles are filed by centroid on a square grid. A tile with fewer than `minTriangles`
 * goes in with its sparse neighbours, in squares of two, four and eight tiles a side, and only
 * what is too sparse even for those into one remainder geometry: the ground's coarse
 * outer ring (64m cells) is a few dozen triangles per tile, and a few hundred extra draw
 * calls for it would cost more than drawing it whole. All of it in one remainder was the
 * largest thing in a frame once the dense tiles were culled: 38 000 triangles of streets at
 * Skeppsholmen, a hundredth of them in view. Triangle order within a tile is
 * kept. Order across tiles is not: three sorts the tiles front to back. A mesh that paints
 * coplanar triangles over each other by their order (a road bucket's junction patches)
 * passes `fileBy` to file everything that overlaps at one place by one point, so it all
 * lands in one tile.
 */
import * as THREE from 'three';

/** Triangles filed or copied between yields: a millisecond or two. */
const TRIANGLES_PER_SLICE = 20_000;

/** How far sparse tiles are gathered before they go to the remainder: squares of 2^3 tiles. */
const GATHER_LEVELS = 3;

export interface SplitGeometryOptions {
  /** Metres across a tile. */
  tileSize: number;
  /** Fewest triangles a tile needs to be a mesh of its own. */
  minTriangles: number;
  /** Where a triangle with this centroid is filed, written into `out`; its centroid when
   * not given. */
  fileBy?: (x: number, z: number, out: { x: number; z: number }) => void;
}

export interface SplitGeometryResult {
  pieces: THREE.BufferGeometry[];
  /** For each piece, the source triangle each of its triangles was, in order; null when
   * the geometry came back whole. What a per-face inspection record list is split by. */
  triangles: Int32Array[] | null;
}

type TypedArray = Float32Array | Float64Array | Int8Array | Int16Array | Int32Array
  | Uint8Array | Uint16Array | Uint32Array | Uint8ClampedArray;

/**
 * The pieces of `geometry`, or `[geometry]` itself when it would not split into more than
 * one (the caller then keeps it; otherwise it disposes it). Geometries with draw groups,
 * interleaved or morphed attributes are returned whole.
 */
export function* splitGeometryByTilesJob(
  geometry: THREE.BufferGeometry,
  options: SplitGeometryOptions,
): Generator<void, SplitGeometryResult, void> {
  const whole: SplitGeometryResult = { pieces: [geometry], triangles: null };
  const position = geometry.getAttribute('position');
  if (!position || geometry.groups.length > 0 || Object.keys(geometry.morphAttributes).length > 0) return whole;
  const entries = Object.entries(geometry.attributes);
  const attributes: [string, THREE.BufferAttribute][] = [];
  for (const [name, attribute] of entries) {
    if (!(attribute instanceof THREE.BufferAttribute)) return whole;
    attributes.push([name, attribute]);
  }
  const index = geometry.index;
  const triangleCount = Math.floor((index ? index.count : position.count) / 3);
  if (triangleCount < options.minTriangles * 2) return whole;
  const vertexOf = index ? (corner: number) => index.getX(corner) : (corner: number) => corner;

  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const { tileSize } = options;
  const columns = Math.max(1, Math.ceil((box.max.x - box.min.x) / tileSize));
  const rows = Math.max(1, Math.ceil((box.max.z - box.min.z) / tileSize));

  // File every triangle by its centroid, or where `fileBy` puts it.
  const tileOf = new Int32Array(triangleCount);
  const perTile = new Int32Array(columns * rows);
  const filed = { x: 0, z: 0 };
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    if (triangle > 0 && triangle % TRIANGLES_PER_SLICE === 0) yield;
    const a = vertexOf(triangle * 3);
    const b = vertexOf(triangle * 3 + 1);
    const c = vertexOf(triangle * 3 + 2);
    let x = (position.getX(a) + position.getX(b) + position.getX(c)) / 3;
    let z = (position.getZ(a) + position.getZ(b) + position.getZ(c)) / 3;
    if (options.fileBy) {
      options.fileBy(x, z, filed);
      x = filed.x;
      z = filed.z;
    }
    const column = Math.min(columns - 1, Math.max(0, Math.floor((x - box.min.x) / tileSize)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor((z - box.min.z) / tileSize)));
    const tile = row * columns + column;
    tileOf[triangle] = tile;
    perTile[tile] += 1;
  }

  // Tiles worth a mesh each, then squares of sparse ones, then the remainder.
  const outputOf = new Int32Array(columns * rows).fill(-1);
  let outputs = 0;
  let remainder = triangleCount;
  for (let level = 0; level <= GATHER_LEVELS && remainder > 0; level += 1) {
    const across = ((columns - 1) >> level) + 1;
    const squareOf = (tile: number) => (Math.floor(tile / columns) >> level) * across + ((tile % columns) >> level);
    const perSquare = new Int32Array(across * (((rows - 1) >> level) + 1));
    for (let tile = 0; tile < perTile.length; tile += 1) {
      if (outputOf[tile] < 0) perSquare[squareOf(tile)] += perTile[tile];
    }
    const outputOfSquare = new Int32Array(perSquare.length).fill(-1);
    for (let square = 0; square < perSquare.length; square += 1) {
      if (perSquare[square] < options.minTriangles) continue;
      outputOfSquare[square] = outputs;
      outputs += 1;
      remainder -= perSquare[square];
    }
    for (let tile = 0; tile < perTile.length; tile += 1) {
      if (outputOf[tile] < 0) outputOf[tile] = outputOfSquare[squareOf(tile)];
    }
  }
  const remainderOutput = remainder > 0 ? outputs : -1;
  const outputCount = outputs + (remainder > 0 ? 1 : 0);
  if (outputCount <= 1) return whole;

  // Triangles in output order, stable within an output (a counting sort).
  const counts = new Int32Array(outputCount);
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const output = outputOf[tileOf[triangle]];
    counts[output < 0 ? remainderOutput : output] += 1;
  }
  const starts = new Int32Array(outputCount + 1);
  for (let output = 0; output < outputCount; output += 1) starts[output + 1] = starts[output] + counts[output];
  const cursor = starts.slice(0, outputCount);
  const order = new Int32Array(triangleCount);
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const tile = outputOf[tileOf[triangle]];
    const output = tile < 0 ? remainderOutput : tile;
    order[cursor[output]] = triangle;
    cursor[output] += 1;
  }
  yield;

  // Each output gets its own compact vertex list: `local` maps a source vertex to its
  // place in the output being built, and is reset through `touched` afterwards rather
  // than reallocated per output.
  const local = new Int32Array(position.count).fill(-1);
  const pieces: THREE.BufferGeometry[] = [];
  let sinceYield = 0;
  for (let output = 0; output < outputCount; output += 1) {
    const first = starts[output];
    const end = starts[output + 1];
    const touched: number[] = [];
    const corners = new Uint32Array((end - first) * 3);
    for (let slot = first; slot < end; slot += 1) {
      const triangle = order[slot];
      for (let corner = 0; corner < 3; corner += 1) {
        const vertex = vertexOf(triangle * 3 + corner);
        let mapped = local[vertex];
        if (mapped < 0) {
          mapped = touched.length;
          local[vertex] = mapped;
          touched.push(vertex);
        }
        corners[(slot - first) * 3 + corner] = mapped;
      }
      sinceYield += 1;
      if (sinceYield >= TRIANGLES_PER_SLICE) {
        sinceYield = 0;
        yield;
      }
    }
    const piece = new THREE.BufferGeometry();
    for (const [name, attribute] of attributes) {
      const source = attribute.array as TypedArray;
      const { itemSize } = attribute;
      const Constructor = source.constructor as new (length: number) => TypedArray;
      const copy = new Constructor(touched.length * itemSize);
      for (let vertex = 0; vertex < touched.length; vertex += 1) {
        const from = touched[vertex] * itemSize;
        for (let component = 0; component < itemSize; component += 1) copy[vertex * itemSize + component] = source[from + component];
      }
      const built = new THREE.BufferAttribute(copy, itemSize, attribute.normalized);
      built.gpuType = attribute.gpuType;
      piece.setAttribute(name, built);
    }
    piece.setIndex(new THREE.BufferAttribute(touched.length > 65_535 ? corners : Uint16Array.from(corners), 1));
    pieces.push(piece);
    for (const vertex of touched) local[vertex] = -1;
    sinceYield += touched.length;
    if (sinceYield >= TRIANGLES_PER_SLICE) {
      sinceYield = 0;
      yield;
    }
  }
  const triangles: Int32Array[] = [];
  for (let output = 0; output < outputCount; output += 1) triangles.push(order.subarray(starts[output], starts[output + 1]));
  return { pieces, triangles };
}
