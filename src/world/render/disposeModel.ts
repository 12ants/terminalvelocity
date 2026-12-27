import * as THREE from 'three';

/**
 * Gives back everything a loaded model holds that is its own: geometries, materials, the
 * materials' textures, and the bones' matrices, which are a texture too.
 *
 * A material's dispose leaves its textures on the graphics chip, and a texture's leaves the
 * picture it was decoded to: an ImageBitmap lies outside the script's heap, so nothing hurries
 * its collection, and a body changed a few times held each of its pictures until then.
 *
 * Not for a copy of a kept template, whose geometry and textures the next copy shares.
 */
export function disposeModel(root: THREE.Object3D): void {
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    if (object instanceof THREE.SkinnedMesh) object.skeleton.dispose();
    if (!(object instanceof THREE.Mesh)) return;
    object.geometry.dispose();
    for (const material of [object.material].flat() as THREE.Material[]) if (material) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    texture.dispose();
    const image = texture.source.data as { close?: () => void } | null;
    if (typeof image?.close === 'function') image.close();
  }
}
