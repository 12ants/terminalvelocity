/** The GPS at Kaknästornet: a dark handheld with an amber screen, as the HUD draws it. */
import * as THREE from 'three';
import { createPickupModel, type PickupModel } from './pickupModel';

export function createGpsPickupModel(): PickupModel {
  const body = new THREE.MeshStandardMaterial({
    color: 0x3a4240, emissive: 0x141a18, roughness: 0.6, metalness: 0.1, flatShading: true,
  });
  const screen = new THREE.MeshStandardMaterial({ color: 0xffb13d, emissive: 0xff9a20, emissiveIntensity: 1.1, roughness: 0.4 });
  const keys = new THREE.MeshStandardMaterial({ color: 0x9ddc72, emissive: 0x4f8a34, emissiveIntensity: 0.6, roughness: 0.6 });
  // Wider and shorter than the phone, with a stub of an aerial.
  return createPickupModel('gps-pickup', [body, screen, keys], [
    { size: [0.072, 0.12, 0.026], at: [0, 0, 0], material: 0 },
    { size: [0.056, 0.056, 0.004], at: [0, 0.02, 0.014], material: 1 },
    { size: [0.056, 0.056, 0.004], at: [0, 0.02, -0.014], material: 1 },
    { size: [0.04, 0.014, 0.004], at: [0, -0.032, 0.014], material: 2 },
    { size: [0.016, 0.04, 0.016], at: [-0.024, 0.078, 0], material: 0 },
  ], 0xffb13d);
}
