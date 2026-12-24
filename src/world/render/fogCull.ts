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
/** The fog goes by depth, and at the corner of the widest view a depth is this many times as
 * far off, a little over. */
export const CORNER_REACH = 1.8;

export interface FogCullEntry {
  object: THREE.Object3D;
  center: THREE.Vector3;
  half: THREE.Vector3;
  /** What it is given up as when the frame is short, or undefined for never: see
   * applyFogCull's `fineReach`. */
  fine?: FineLayer;
}

/** `tube`: the inside of a tunnel, seen from outside only through its mouths. `lines`: the
 * paint on the roads. `edges`: the gravel and dirt along the roads' edges, which are
 * more triangles than all the paint and nothing to see from afar, so never drawn past their
 * own reach. */
export type FineLayer = 'tube' | 'lines' | 'edges';

/** Metres out to which the `edges` are drawn. Their shader has faded them out by there
 * (ROAD_EDGE_FADE in roadStyle.ts). */
export const EDGE_REACH = 160;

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
export function fogCullEntry(mesh: THREE.Mesh, fine?: FineLayer): FogCullEntry {
  const geometry = mesh.geometry;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  return {
    object: mesh,
    center: box.getCenter(new THREE.Vector3()),
    half: box.getSize(new THREE.Vector3()).multiplyScalar(0.5),
    fine,
  };
}

/** fogCullEntry for a batch of instances: the box round all of them. */
export function instancesFogCullEntry(mesh: THREE.InstancedMesh): FogCullEntry {
  mesh.computeBoundingBox();
  const box = mesh.boundingBox!;
  return {
    object: mesh,
    center: box.getCenter(new THREE.Vector3()),
    half: box.getSize(new THREE.Vector3()).multiplyScalar(0.5),
  };
}

const eye = new THREE.Vector3();
const forward = new THREE.Vector3();

/** A tunnel's mouth, as what can be seen through it has to be looked for. */
export type TunnelMouth = THREE.Sphere;

const frustum = new THREE.Frustum();
const viewProjection = new THREE.Matrix4();

/** Whether any mouth is on screen, within `reach` of the camera and nearer than the fog. */
function mouthInView(mouths: readonly TunnelMouth[], camera: THREE.Camera, reach: number): boolean {
  if (!mouths.length) return false;
  frustum.setFromProjectionMatrix(
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    camera.coordinateSystem,
    camera.reversedDepth,
  );
  return mouths.some((mouth) => eye.distanceTo(mouth.center) - mouth.radius < reach && frustum.intersectsSphere(mouth));
}

/** Metres from the camera to an entry's box; 0 inside it. */
function distanceToEntry({ center, half }: FogCullEntry): number {
  return Math.hypot(
    Math.max(0, Math.abs(center.x - eye.x) - half.x),
    Math.max(0, Math.abs(center.y - eye.y) - half.y),
    Math.max(0, Math.abs(center.z - eye.z) - half.z),
  );
}

/**
 * Shows each entry whose box comes nearer the camera than the fog's opaque depth.
 *
 * `fineReach` is how far the fine layers (FineLayer) are drawn, for a machine that cannot
 * keep up. The insides of tunnels are also left out wherever no mouth is in view: the tubes
 * under central Stockholm were a tenth of a phone's draws while it stood on the street over
 * them. From inside a tunnel they are all drawn, since there the bore's far end is what is
 * looked at, and a tile left out is a hole with the sky in it.
 *
 * True when a tunnel's inside has come back: it casts the shadow its road lies in, and a
 * shadow map drawn while it was hidden has the sun shining down there.
 */
export function applyFogCull(
  entries: readonly FogCullEntry[],
  camera: THREE.Camera,
  fog: THREE.Fog | THREE.FogExp2 | null,
  fineReach = Infinity,
  mouths: readonly TunnelMouth[] | null = null,
): boolean {
  const opaque = fogOpaqueDepth(fog);
  eye.setFromMatrixPosition(camera.matrixWorld);
  // The camera looks down its own -Z.
  forward.set(-camera.matrixWorld.elements[8], -camera.matrixWorld.elements[9], -camera.matrixWorld.elements[10]).normalize();
  const reachX = Math.abs(forward.x);
  const reachY = Math.abs(forward.y);
  const reachZ = Math.abs(forward.z);
  const tubesWhole = entries.some((entry) => entry.fine === 'tube' && distanceToEntry(entry) === 0);
  const tubesShown = tubesWhole || !mouths || mouthInView(mouths, camera, Math.min(fineReach, opaque * CORNER_REACH));
  let tubeBack = false;
  for (const entry of entries) {
    const { center, half } = entry;
    const depth = (center.x - eye.x) * forward.x + (center.y - eye.y) * forward.y + (center.z - eye.z) * forward.z
      - (half.x * reachX + half.y * reachY + half.z * reachZ);
    let visible = depth < opaque;
    if (visible && entry.fine === 'tube') {
      visible = tubesShown && (tubesWhole || fineReach === Infinity || distanceToEntry(entry) < fineReach);
      if (visible && !entry.object.visible) tubeBack = true;
    } else if (visible && entry.fine === 'edges') {
      visible = distanceToEntry(entry) < Math.min(fineReach, EDGE_REACH);
    } else if (visible && entry.fine) {
      visible = fineReach === Infinity || distanceToEntry(entry) < fineReach;
    }
    entry.object.visible = visible;
  }
  return tubeBack;
}
