/** The phone lying on Sergels torg: the same 1997 candybar the HUD shows. */
import * as THREE from 'three';
import { createPickupModel, type PickupModel } from './pickupModel';

export function createPhonePickupModel(): PickupModel {
  // Emissive, like the stamina crystals: one more real light would be charged to every lit
  // fragment in the scene.
  const body = new THREE.MeshStandardMaterial({
    color: 0x5a666a, emissive: 0x1c2628, roughness: 0.55, metalness: 0.2, flatShading: true,
  });
  const screen = new THREE.MeshStandardMaterial({ color: 0x9fe8a8, emissive: 0x6fdc84, emissiveIntensity: 1.1, roughness: 0.4 });
  const keys = new THREE.MeshStandardMaterial({ color: 0xc9d1cc, emissive: 0x405048, emissiveIntensity: 0.4, roughness: 0.6 });
  // Upright, screen facing +z; it turns, so every side of the square sees it.
  return createPickupModel('phone-pickup', [body, screen, keys], [
    { size: [0.05, 0.13, 0.022], at: [0, 0, 0], material: 0 },
    { size: [0.036, 0.03, 0.004], at: [0, 0.032, 0.012], material: 1 },
    { size: [0.034, 0.04, 0.004], at: [0, -0.024, 0.012], material: 2 },
    { size: [0.008, 0.03, 0.008], at: [0.016, 0.078, 0], material: 0 },
  ], 0x6fdc84);
}
