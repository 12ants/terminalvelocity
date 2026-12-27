/**
 * Has the shadow maps' own programs ready before a caster needs one.
 *
 * three draws every caster with one depth material, and compiles another program for it the
 * first time a caster is instanced, tinted, skinned or two-sided. The program gate
 * (programGate.ts) cannot hold those back: a city drawn into the shadow cache without one of
 * its casters would keep the gap. So the frame waited for the link, and for every link queued
 * ahead of it. A caster of each kind in the game is compiled at start-up instead, from
 * materials that are kept, as a program goes with the last material that has it.
 */
import * as THREE from 'three';

interface Caster {
  /** As three draws it into the map: what faces front is drawn from behind. */
  side: THREE.Side;
  map?: boolean;
  instanced?: boolean;
  tinted?: boolean;
  skinned?: boolean;
  /** Without normals, as the buildings' volumes are (buildingShadows.ts). */
  bare?: boolean;
}

const CASTERS: readonly Caster[] = [
  { side: THREE.BackSide },
  { side: THREE.BackSide, bare: true },
  { side: THREE.BackSide, instanced: true },
  { side: THREE.BackSide, instanced: true, tinted: true },
  { side: THREE.DoubleSide, map: true },
  { side: THREE.DoubleSide, map: true, skinned: true },
  { side: THREE.DoubleSide, instanced: true },
  { side: THREE.DoubleSide, instanced: true, tinted: true },
  { side: THREE.DoubleSide, map: true, instanced: true, tinted: true },
];

/** One of each, to be compiled in a scene without fog and never drawn. */
export function createShadowStandIns(): THREE.Group {
  const group = new THREE.Group();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
  // Its normals decide the program too, though none reads them.
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(9), 3));
  const bareGeometry = new THREE.BufferGeometry();
  bareGeometry.setAttribute('position', geometry.getAttribute('position'));
  const map = new THREE.Texture();
  for (const { side, map: mapped, instanced, tinted, skinned, bare } of CASTERS) {
    const material = new THREE.MeshDepthMaterial({ side, map: mapped ? map : null });
    const mesh = instanced ? new THREE.InstancedMesh(geometry, material, 1)
      : skinned ? new THREE.SkinnedMesh(geometry, material) : new THREE.Mesh(bare ? bareGeometry : geometry, material);
    if (tinted) (mesh as THREE.InstancedMesh).setColorAt(0, new THREE.Color());
    group.add(mesh);
  }
  return group;
}
