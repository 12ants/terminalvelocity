/**
 * three's mergeGeometries as a build job: it copies into buffers sized up front and
 * yields every few thousand vertices.
 *
 * The road buckets were merged in one unbroken slice, about 135ms at Sergels Torg: the
 * footpath bucket alone (1 800 ribbons, 69 000 triangles) cost 30 to 48ms in a single
 * mergeGeometries call. Most of that is the index, which mergeGeometries builds as a
 * plain array one `getX` and `push` at a time before converting it. Here it is written
 * straight into a typed array, and the copy stops for the frame wherever it has done a
 * slice's worth.
 *
 * The result matches mergeGeometries(geometries, false) for what the world merges:
 * geometries that all have an index or all lack one, with the same plain attributes and
 * no morph targets. Anything else is handed to mergeGeometries whole, unsliced.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Vertices copied between yields. Measured on the road buckets at Sergels Torg, 20 000
 * road vertices took up to 7ms warm, so a slice is a third of that. */
const MERGE_VERTICES_PER_SLICE = 7_000;

type TypedArray = Float32Array | Float64Array | Int8Array | Int16Array | Int32Array
  | Uint8Array | Uint16Array | Uint32Array | Uint8ClampedArray;
type TypedArrayConstructor = new (length: number) => TypedArray;

interface AttributeLayout {
  name: string;
  constructor: TypedArrayConstructor;
  itemSize: number;
  normalized: boolean;
  gpuType: number | undefined;
}

/** The attribute layout every geometry shares, or null if they do not all share one. */
function sharedLayout(geometries: readonly THREE.BufferGeometry[]): AttributeLayout[] | null {
  const first = geometries[0];
  const indexed = first.index !== null;
  const layout: AttributeLayout[] = [];
  for (const [name, attribute] of Object.entries(first.attributes)) {
    if ((attribute as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return null;
    const plain = attribute as THREE.BufferAttribute;
    layout.push({
      name,
      constructor: plain.array.constructor as TypedArrayConstructor,
      itemSize: plain.itemSize,
      normalized: plain.normalized,
      gpuType: (plain as { gpuType?: number }).gpuType,
    });
  }
  if (!layout.some((attribute) => attribute.name === 'position')) return null;
  for (const geometry of geometries) {
    if ((geometry.index !== null) !== indexed) return null;
    if (Object.keys(geometry.morphAttributes).length) return null;
    if (Object.keys(geometry.attributes).length !== layout.length) return null;
    for (const expected of layout) {
      const attribute = geometry.attributes[expected.name] as THREE.BufferAttribute | undefined;
      if (!attribute || (attribute as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) return null;
      if (attribute.array.constructor !== expected.constructor
        || attribute.itemSize !== expected.itemSize
        || attribute.normalized !== expected.normalized
        || (attribute as { gpuType?: number }).gpuType !== expected.gpuType) return null;
    }
  }
  return layout;
}

export function* mergeGeometriesJob(
  geometries: readonly THREE.BufferGeometry[],
  verticesPerSlice = MERGE_VERTICES_PER_SLICE,
): Generator<void, THREE.BufferGeometry | null, void> {
  if (!geometries.length) return null;
  const layout = sharedLayout(geometries);
  if (!layout) return mergeGeometries([...geometries], false);

  let vertexCount = 0;
  let indexCount = 0;
  for (const geometry of geometries) {
    vertexCount += geometry.attributes.position.count;
    indexCount += geometry.index?.count ?? 0;
  }
  const arrays = layout.map((attribute) => new attribute.constructor(vertexCount * attribute.itemSize));
  // The index width setIndex would pick for these values: mergeGeometries hands it a
  // plain array, and three takes 32 bits once any value reaches 65 535 (kept free for
  // primitive restart). The largest value is the last vertex.
  const indexArray = geometries[0].index
    ? (vertexCount - 1 >= 65_535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount))
    : null;

  let vertexOffset = 0;
  let indexOffset = 0;
  let sinceYield = 0;
  for (const geometry of geometries) {
    for (let attribute = 0; attribute < layout.length; attribute += 1) {
      const source = geometry.attributes[layout[attribute].name] as THREE.BufferAttribute;
      arrays[attribute].set(source.array as ArrayLike<number>, vertexOffset * layout[attribute].itemSize);
    }
    const index = geometry.index;
    if (index && indexArray) {
      const source = index.array;
      for (let entry = 0; entry < index.count; entry += 1) {
        indexArray[indexOffset + entry] = source[entry] + vertexOffset;
      }
      indexOffset += index.count;
    }
    const count = geometry.attributes.position.count;
    vertexOffset += count;
    sinceYield += count;
    if (sinceYield >= verticesPerSlice) {
      sinceYield = 0;
      yield;
    }
  }

  const merged = new THREE.BufferGeometry();
  if (indexArray) merged.setIndex(new THREE.BufferAttribute(indexArray, 1));
  layout.forEach((attribute, slot) => {
    const result = new THREE.BufferAttribute(arrays[slot], attribute.itemSize, attribute.normalized);
    if (attribute.gpuType !== undefined) (result as { gpuType?: number }).gpuType = attribute.gpuType;
    merged.setAttribute(attribute.name, result);
  });
  return merged;
}

/** The same merge without slicing, for callers outside a build job. */
export function mergeGeometriesAtOnce(geometries: readonly THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  const job = mergeGeometriesJob(geometries, Infinity);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
