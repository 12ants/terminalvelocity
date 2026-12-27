/**
 * A thing lying about to be picked up, as drawn: built from boxes like everything else the
 * player handles, hovering and turning over a pool of its own light so it can be found across
 * a dark square without a real one.
 *
 * Its motion is a pure function of the animation clock (phonePickup.ts), never an
 * accumulator, so a dropped frame or a rebuild shows it exactly where it would have been.
 */
import * as THREE from 'three';
import { phoneBob, phoneSpin } from './phonePickup';

export interface PickupModel {
  group: THREE.Group;
  /** Stands it over `groundY` as it is at `time` seconds. */
  update(groundY: number, time: number): void;
  dispose(): void;
}

/** Drawn at about four times a real phone's size: at twice, checked on screen, it was a
 * dark speck at seven metres on a sunlit plaza. */
const SCALE = 4;
/** Radius of the glow on the paving under it, which is what catches the eye first. */
const GLOW_RADIUS = 0.9;

/** One box of it: its size, middle and which of the materials, in metres at life size. */
export interface PickupPart {
  size: readonly [number, number, number];
  at: readonly [number, number, number];
  material: number;
}

export function createPickupModel(
  name: string, materials: THREE.Material[], parts: readonly PickupPart[], glowColour: number,
): PickupModel {
  const group = new THREE.Group();
  group.name = name;
  // The thing itself, which bobs and turns; the glow under it stays on the paving.
  const body = new THREE.Group();
  group.add(body);
  const geometries: THREE.BufferGeometry[] = [];
  for (const { size, at, material } of parts) {
    const geometry = new THREE.BoxGeometry(...size);
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, materials[material]);
    mesh.position.set(at[0] * SCALE, at[1] * SCALE, at[2] * SCALE);
    mesh.scale.setScalar(SCALE);
    body.add(mesh);
  }

  // A pool of the screen's colour on the paving, added rather than lit: no real light, and
  // it reads by day as well as by night.
  const glowGeometry = new THREE.CircleGeometry(GLOW_RADIUS, 24);
  glowGeometry.rotateX(-Math.PI / 2);
  const glowMaterial = new THREE.MeshBasicMaterial({
    color: glowColour, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  geometries.push(glowGeometry);
  const glow = new THREE.Mesh(glowGeometry, glowMaterial);
  // Just clear of the surface, so it never fights the paving for the same depth pixels.
  glow.position.y = 0.03;
  group.add(glow);

  return {
    group,
    update(groundY, time) {
      group.position.y = groundY;
      body.position.y = phoneBob(time);
      body.rotation.y = phoneSpin(time);
    },
    dispose() {
      group.removeFromParent();
      for (const geometry of geometries) geometry.dispose();
      for (const material of [...materials, glowMaterial]) material.dispose();
    },
  };
}
