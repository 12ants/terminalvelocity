import * as THREE from 'three';

/** three numbers its materials, as its own order reads, but its types leave that out. */
const materialId = (material: THREE.Material): number => (material as THREE.Material & { id: number }).id;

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

export function installDrawOrder(renderer: THREE.WebGLRenderer): void {
  // A material not drawn yet has no program: it goes first, once.
  const programOf = (material: THREE.Material): number => (
    renderer.properties.get(material) as { currentProgram?: { id: number } }
  ).currentProgram?.id ?? -1;
  renderer.setOpaqueSort((a, b) => compareOpaque(a as DrawItem, b as DrawItem, programOf));
}
