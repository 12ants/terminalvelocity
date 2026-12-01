/**
 * The phone lying on Sergels torg, as drawn: the same 1997 candybar the HUD shows, built
 * from boxes like everything else the player handles, its screen lit so it can be found
 * across a dark square at night without a light of its own.
 *
 * Its motion is a pure function of the animation clock (phonePickup.ts), never an
 * accumulator, so a dropped frame or a rebuild shows it exactly where it would have been.
 */
import * as THREE from 'three';
import { phoneBob, phoneSpin } from './phonePickup';

export interface PhonePickupModel {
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

export function createPhonePickupModel(): PhonePickupModel {
  const group = new THREE.Group();
  group.name = 'phone-pickup';
  // The phone itself, which bobs and turns; the glow under it stays on the paving.
  const phone = new THREE.Group();
  group.add(phone);
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const part = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x * SCALE, y * SCALE, z * SCALE);
    mesh.scale.setScalar(SCALE);
    mesh.castShadow = false;
    phone.add(mesh);
    return mesh;
  };
  const body = new THREE.MeshStandardMaterial({
    color: 0x5a666a, emissive: 0x1c2628, roughness: 0.55, metalness: 0.2, flatShading: true,
  });
  // Emissive, like the stamina crystals: one more real light would be charged to every lit
  // fragment in the scene.
  const screen = new THREE.MeshStandardMaterial({ color: 0x9fe8a8, emissive: 0x6fdc84, emissiveIntensity: 1.1, roughness: 0.4 });
  const keys = new THREE.MeshStandardMaterial({ color: 0xc9d1cc, emissive: 0x405048, emissiveIntensity: 0.4, roughness: 0.6 });
  materials.push(body, screen, keys);

  // Upright, screen facing +z; the group turns it so every side of the square sees it.
  part(new THREE.BoxGeometry(0.05, 0.13, 0.022), body, 0, 0, 0);
  part(new THREE.BoxGeometry(0.036, 0.03, 0.004), screen, 0, 0.032, 0.012);
  part(new THREE.BoxGeometry(0.034, 0.04, 0.004), keys, 0, -0.024, 0.012);
  part(new THREE.BoxGeometry(0.008, 0.03, 0.008), body, 0.016, 0.078, 0);

  // A pool of the screen's green on the paving, added rather than lit: no real light, and
  // it reads by day as well as by night.
  const glowGeometry = new THREE.CircleGeometry(GLOW_RADIUS, 24);
  glowGeometry.rotateX(-Math.PI / 2);
  const glowMaterial = new THREE.MeshBasicMaterial({
    color: 0x6fdc84, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  geometries.push(glowGeometry);
  materials.push(glowMaterial);
  const glow = new THREE.Mesh(glowGeometry, glowMaterial);
  // Just clear of the surface, so it never fights the paving for the same depth pixels.
  glow.position.y = 0.03;
  group.add(glow);

  return {
    group,
    update(groundY, time) {
      group.position.y = groundY;
      phone.position.y = phoneBob(time);
      phone.rotation.y = phoneSpin(time);
    },
    dispose() {
      group.removeFromParent();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
