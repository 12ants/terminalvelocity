import * as THREE from 'three';

/** three numbers its materials, as its own order reads, but its types leave that out. */
const materialId = (material: THREE.Material): number => (material as THREE.Material & { id: number }).id;

/**
 * The walls' render order: ahead of every other opaque surface. In a street they cover most of
 * what lies behind them, and the ground, the landuse and the props there are then passed over by
 * the depth test (on a reversed depth: createWorldRenderer) rather than shaded and painted over.
 * The streets come after them as it is, in the see-through pass.
 */
export const WALLS_RENDER_ORDER = -2;

/** What three sorts: the fields of its render items that the order reads. */
export interface DrawItem {
  id: number;
  groupOrder: number;
  renderOrder: number;
  material: THREE.Material;
  z: number;
}

/**
 * The opaque surfaces' order: three's own, with the ones that share a shader program kept
 * together ahead of the ones that share a material.
 *
 * Each change of program sends the new one every light in the scene, some hundred and thirty
 * values for the eighteen that are always there, lit or not. In three's order, by material
 * alone, a frame in central Stockholm changed program 77 times for 47 programs; in this one
 * 50. That is processor time, which is what a phone runs out of first.
 */
export function compareOpaque(a: DrawItem, b: DrawItem, programOf: (material: THREE.Material) => number): number {
  return a.groupOrder - b.groupOrder
    || a.renderOrder - b.renderOrder
    || (a.material === b.material ? 0 : programOf(a.material) - programOf(b.material) || materialId(a.material) - materialId(b.material))
    || a.z - b.z
    || a.id - b.id;
}

/** The transparent surfaces' order: three's own, the furthest first. */
export function compareTransparent(a: DrawItem, b: DrawItem): number {
  return a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || b.z - a.z || a.id - b.id;
}

/**
 * `compare` for a renderer with a reversed depth. There the nearer has the larger `z`, for which
 * three turns each sorted list round, and with it everything the list is sorted by before the
 * distance: the paint went under the roads and the sky was drawn first. So it is given the
 * list back to front, to turn into the right one.
 */
export function forReversedDepth(compare: (a: DrawItem, b: DrawItem) => number): (a: DrawItem, b: DrawItem) => number {
  const far = { id: 0, groupOrder: 0, renderOrder: 0, z: 0 } as DrawItem;
  const near = { ...far };
  const copy = (to: DrawItem, from: DrawItem) => {
    to.id = from.id;
    to.groupOrder = from.groupOrder;
    to.renderOrder = from.renderOrder;
    to.material = from.material;
    to.z = -from.z;
    return to;
  };
  return (a, b) => compare(copy(far, b), copy(near, a));
}

export function installDrawOrder(renderer: THREE.WebGLRenderer): void {
  // A material not drawn yet has no program: it goes first, once.
  const programOf = (material: THREE.Material): number => (
    renderer.properties.get(material) as { currentProgram?: { id: number } }
  ).currentProgram?.id ?? -1;
  const opaque = (a: DrawItem, b: DrawItem) => compareOpaque(a, b, programOf);
  if (!renderer.capabilities.reversedDepthBuffer) {
    renderer.setOpaqueSort((a, b) => opaque(a as DrawItem, b as DrawItem));
    return;
  }
  const opaqueTurned = forReversedDepth(opaque);
  const transparentTurned = forReversedDepth(compareTransparent);
  renderer.setOpaqueSort((a, b) => opaqueTurned(a as DrawItem, b as DrawItem));
  renderer.setTransparentSort((a, b) => transparentTurned(a as DrawItem, b as DrawItem));
}
