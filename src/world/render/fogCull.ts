/**
 * Not drawing what the fog has already hidden.
 *
 * Over real elevation the ground, landuse and ground roads are cut on the 8m elevation
 * grid out to 1.6km from where the world was built (groundMesh.ts), which is the fog's
 * reach plus the drift allowed before a restream. Seen from anywhere in that, most of the
 * tiles in front of the camera (splitGeometryJob.ts) lie past the depth where the fog is
 * opaque: frustum culling keeps them, and under software WebGL they cost more than all the
 * visible ground did.
 *
 * three's fog goes by view depth, not distance (`-mvPosition.z`), so the test is the
 * nearest view depth of a tile's box against the depth where the fog leaves under
 * FOG_CULL_TRANSMITTANCE of a surface's own colour. A distance from the player would be
 * wrong twice over: the chase and free cameras are not at the player, and with the default
 * 95 degree field of view a tile at the edge of the screen is fogged by about half its
 * distance.
 *
 * What shows where a culled tile was is whatever lies behind it, further still and so as
 * fogged, or the sky, which the skyline's own cut at the fog's edge already relies on
 * matching the fog near the horizon.
 */
import * as THREE from 'three';

/** exp(-2.5^2): under 0.2% of a surface's colour is left past this, against the 0.3% the
 * retro look's fog leaves at the skyline's cut (renderOptions.ts). */
const FOG_CULL_DENSITY_DEPTH = 2.5;

export interface FogCullEntry {
  object: THREE.Object3D;
  center: THREE.Vector3;
  half: THREE.Vector3;
}

/** The view depth past which the fog leaves nothing worth drawing; Infinity with none. */
export function fogOpaqueDepth(fog: THREE.Fog | THREE.FogExp2 | null): number {
  if (!fog) return Infinity;
  if (fog instanceof THREE.FogExp2) return fog.density > 0 ? FOG_CULL_DENSITY_DEPTH / fog.density : Infinity;
  return fog.far;
}

/**
 * A mesh's box for fog culling. The mesh has to stand untransformed in the world, as the
 * world's ground layers do: their vertices are in world coordinates.
 */
export function fogCullEntry(mesh: THREE.Mesh): FogCullEntry {
  const geometry = mesh.geometry;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  return {
    object: mesh,
    center: box.getCenter(new THREE.Vector3()),
    half: box.getSize(new THREE.Vector3()).multiplyScalar(0.5),
  };
}

const eye = new THREE.Vector3();
const forward = new THREE.Vector3();

/** Shows each entry whose box comes nearer the camera than the fog's opaque depth. */
export function applyFogCull(entries: readonly FogCullEntry[], camera: THREE.Camera, fog: THREE.Fog | THREE.FogExp2 | null): void {
  const opaque = fogOpaqueDepth(fog);
  eye.setFromMatrixPosition(camera.matrixWorld);
  // The camera looks down its own -Z.
  forward.set(-camera.matrixWorld.elements[8], -camera.matrixWorld.elements[9], -camera.matrixWorld.elements[10]).normalize();
  const reachX = Math.abs(forward.x);
  const reachY = Math.abs(forward.y);
  const reachZ = Math.abs(forward.z);
  for (const entry of entries) {
    const { center, half } = entry;
    const depth = (center.x - eye.x) * forward.x + (center.y - eye.y) * forward.y + (center.z - eye.z) * forward.z
      - (half.x * reachX + half.y * reachY + half.z * reachZ);
    entry.object.visible = depth < opaque;
  }
}
