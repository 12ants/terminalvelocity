import type * as THREE from 'three';

/**
 * Sets how many instances a batch shows, and takes it out of the frame at none. three goes on
 * switching to an empty batch's program and sending it every light and the fog, for a draw
 * of nothing, and half a dozen of these (shots, puffs, debris) are empty nearly always.
 */
export function setInstanceCount(mesh: THREE.InstancedMesh, count: number): void {
  mesh.count = count;
  mesh.visible = count > 0;
}
