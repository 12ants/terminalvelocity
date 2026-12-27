/**
 * The far version of what lies on the ground: the same vertices with fewer triangles.
 *
 * A street's surface has a corner wherever its kerb bends a few centimetres, where a side
 * street, a tile's edge or the elevation grid cuts it. Past a couple of hundred metres all of
 * that is far under a pixel, and it was a fifth of the triangles in view in the middle of
 * Stockholm. meshoptimizer takes out the corners that move no edge by more than is seen. What
 * it gives back are corners of the vertices there are, so the far version is a stretch of
 * indices and no buffers of its own (viewRuns.ts).
 */
import type * as THREE from 'three';

/** What is given up of a mesh with distance, in `userData.viewDetail`. */
export interface CoarseDetail {
  /** Metres an edge may lie off its place. */
  size: number;
  /** The components of attributes that tell two surfaces apart which share a corner: a kerb's
   * stone and the slabs behind it. The same is within `slack` of each other, or none. All
   * others are taken from either. */
  keep?: ReadonlyArray<readonly [attribute: string, component: number, slack?: number]>;
}

/** Gives back the corners left of `corners`, of `positions` three to a vertex, with no edge
 * moved by more than `error`. */
export type Simplify = (corners: Uint32Array, positions: Float32Array, error: number) => Uint32Array;

/** Heights count for this many times as much as places in plan: what lies on the ground lies
 * centimetres over it, and a fold smoothed by the size of an edge would sink under it. */
const HEIGHT_WEIGHT = 30;

let loading: Promise<Simplify | null> | null = null;

/** meshoptimizer's, fetched the first time something is far off; null where it does not run. */
export function loadSimplify(): Promise<Simplify | null> {
  loading ??= import('three/examples/jsm/libs/meshopt_simplifier.module.js').then(async ({ MeshoptSimplifier }) => {
    if (!MeshoptSimplifier.supported) return null;
    await MeshoptSimplifier.ready;
    return (corners: Uint32Array, positions: Float32Array, error: number) =>
      MeshoptSimplifier.simplify(corners, positions, 3, 0, error, ['ErrorAbsolute'])[0];
  }).catch(() => null);
  return loading;
}

// Kept from piece to piece: a street has thousands, a few made each frame while driving.
/** The geometry's vertex of each of the piece's own. */
let vertices = new Uint32Array(0);
let places = new Float32Array(0);
let local = new Uint32Array(0);
/** Hashed by place; one more than the piece's vertex there. */
let table = new Uint32Array(0);

/**
 * A coarser version of the triangles `corners` holds from `from` to `until`, written to `out`
 * from `at`; how many corners that is. Never more than there were.
 *
 * The simplifier leaves a corner alone where it takes two surfaces to meet, which it does
 * wherever two vertices lie in one place, as they do along every piece a street is cut into.
 * So those are made one first.
 */
export function coarsen(
  geometry: THREE.BufferGeometry, corners: ArrayLike<number>, from: number, until: number,
  detail: CoarseDetail, simplify: Simplify, out: Uint16Array | Uint32Array, at: number,
): number {
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const kept = (detail.keep ?? []).filter(([name]) => name in geometry.attributes)
    .map(([name, component, slack = 0]) => ({ attribute: geometry.attributes[name] as THREE.BufferAttribute, component, slack }));
  const total = until - from;
  const mask = (1 << Math.ceil(Math.log2(total * 2))) - 1;
  if (vertices.length < total) {
    vertices = new Uint32Array(total);
    places = new Float32Array(total * 3);
    local = new Uint32Array(total);
  }
  if (table.length <= mask) table = new Uint32Array(mask + 1);
  else table.fill(0, 0, mask + 1);
  let count = 0;
  let left = 0;
  const isSame = (one: number, other: number): boolean =>
    kept.every(({ attribute, component, slack }) => Math.abs(attribute.getComponent(one, component) - attribute.getComponent(other, component)) <= slack);
  for (let corner = from; corner < until; corner += 1) {
    const vertex = corners[corner];
    const x = position.getX(vertex);
    const y = position.getY(vertex) * HEIGHT_WEIGHT;
    const z = position.getZ(vertex);
    places[count * 3] = x;
    places[count * 3 + 1] = y;
    places[count * 3 + 2] = z;
    let slot = (Math.imul(x * 128, 73_856_093) ^ Math.imul(z * 128, 19_349_663)) & mask;
    for (; table[slot]; slot = (slot + 1) & mask) {
      const found = table[slot] - 1;
      if (places[found * 3] === places[count * 3] && places[found * 3 + 1] === places[count * 3 + 1]
        && places[found * 3 + 2] === places[count * 3 + 2] && isSame(vertices[found], vertex)) break;
    }
    if (!table[slot]) {
      vertices[count] = vertex;
      count += 1;
      table[slot] = count;
    }
    local[left] = table[slot] - 1;
    left += 1;
    // A triangle whose corners have become one is none.
    if (left % 3 === 0 && (local[left - 1] === local[left - 2] || local[left - 1] === local[left - 3] || local[left - 2] === local[left - 3])) left -= 3;
  }
  if (!left) return 0;
  const coarse = simplify(local.subarray(0, left), places.subarray(0, count * 3), detail.size);
  for (let corner = 0; corner < coarse.length; corner += 1) out[at + corner] = vertices[coarse[corner]];
  return coarse.length;
}
