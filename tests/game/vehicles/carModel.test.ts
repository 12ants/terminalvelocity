import { describe, expect, it } from 'vitest';

import * as THREE from 'three';

import { createCarModel, isCarBraking, setCarLights, setCarShown } from '@/game/vehicles/carModel';

const DAY = { nightFactor: 0, braking: false, reversing: false };
const NIGHT = { nightFactor: 1, braking: false, reversing: false };

describe('car brake detection', () => {
  it('lights the brakes whenever the driver holds the handbrake, moving or at rest', () => {
    expect(isCarBraking(true, 0, 12)).toBe(true);
    expect(isCarBraking(true, 0, -3)).toBe(true);
    expect(isCarBraking(true, 0, 0)).toBe(true);
  });

  it('lights them when throttle opposes rolling motion', () => {
    expect(isCarBraking(false, -1, 8)).toBe(true);
    expect(isCarBraking(false, 1, -4)).toBe(true);
  });

  it('leaves them off for coasting and for reversing proper', () => {
    expect(isCarBraking(false, 0, 12)).toBe(false);
    expect(isCarBraking(false, 1, 12)).toBe(false);
    expect(isCarBraking(false, -1, -4)).toBe(false);
    expect(isCarBraking(false, -1, 0)).toBe(false);
  });
});

describe('car lights', () => {
  it('has headlights and tail lamps on by default in daylight as well as at night', () => {
    const model = createCarModel();
    expect(model.headlights[0].intensity).toBeGreaterThan(0);
    expect(model.headlightLensMaterial.emissiveIntensity).toBeGreaterThan(0);

    setCarLights(model, DAY);
    const dayBeam = model.headlights[0].intensity;
    expect(dayBeam).toBeGreaterThan(0);
    expect(model.headlights[1].intensity).toBe(dayBeam);
    expect(model.headlightLensMaterial.emissiveIntensity).toBeGreaterThan(0);
    expect(model.tailLensMaterial.emissiveIntensity).toBeGreaterThan(0);

    setCarLights(model, NIGHT);
    expect(model.headlights[0].intensity).toBeGreaterThan(dayBeam);
    expect(model.headlightLensMaterial.emissiveIntensity).toBeGreaterThan(0);
    expect(model.tailLensMaterial.emissiveIntensity).toBeGreaterThan(0);
  });

  it('switches headlights and tail lamps off when toggled off, while keeping brake lamps working', () => {
    const model = createCarModel();
    setCarLights(model, { ...NIGHT, headlights: false });
    expect(model.headlights[0].intensity).toBe(0);
    expect(model.headlights[1].intensity).toBe(0);
    expect(model.headlightLensMaterial.emissiveIntensity).toBe(0);
    expect(model.tailLensMaterial.emissiveIntensity).toBe(0);

    setCarLights(model, { ...NIGHT, headlights: false, braking: true });
    expect(model.tailLensMaterial.emissiveIntensity).toBeGreaterThan(0);
  });

  it('lights the brakes at noon as readily as at midnight', () => {
    const model = createCarModel();
    setCarLights(model, { ...DAY, braking: true });
    const byDay = model.tailLensMaterial.emissiveIntensity;
    expect(byDay).toBeGreaterThan(0);

    setCarLights(model, { ...NIGHT, braking: true });
    expect(model.tailLensMaterial.emissiveIntensity).toBe(byDay);
  });

  it('makes braking clearly brighter than the tail lamps it shares a lens with', () => {
    const model = createCarModel();
    setCarLights(model, NIGHT);
    const tail = model.tailLensMaterial.emissiveIntensity;
    setCarLights(model, { ...NIGHT, braking: true });
    expect(model.tailLensMaterial.emissiveIntensity).toBeGreaterThan(tail * 2);
  });

  it('lights the reversing lamps only in reverse', () => {
    const model = createCarModel();
    setCarLights(model, NIGHT);
    expect(model.reverseLensMaterial.emissiveIntensity).toBe(0);
    setCarLights(model, { ...NIGHT, reversing: true });
    expect(model.reverseLensMaterial.emissiveIntensity).toBeGreaterThan(0);
  });

  it('adds exactly two dynamic lights to the scene', () => {
    // Three's forward renderer charges every lit fragment in the scene per light, so
    // the count here is a budget, not an implementation detail.
    const model = createCarModel();
    const lights = model.group.children.filter((child) => 'isLight' in child && child.isLight);
    expect(lights).toHaveLength(2);
  });
});

describe('showing and hiding the car', () => {
  /** Whether the renderer reaches the object: it skips a hidden object's whole subtree. */
  const reachable = (object: THREE.Object3D) => {
    for (let node: THREE.Object3D | null = object; node; node = node.parent) if (!node.visible) return false;
    return true;
  };

  it('hides every mesh but keeps both headlights in the scene, dark', () => {
    const model = createCarModel();
    setCarShown(model, false);
    const meshes: THREE.Mesh[] = [];
    model.group.traverse((child) => { if ((child as THREE.Mesh).isMesh) meshes.push(child as THREE.Mesh); });
    expect(meshes.length).toBeGreaterThan(0);
    for (const mesh of meshes) expect(reachable(mesh)).toBe(false);
    // Still counted by the renderer, so spawning the car changes no lit program.
    for (const light of model.headlights) expect(reachable(light)).toBe(true);
    // And dark however late it is.
    setCarLights(model, NIGHT);
    for (const light of model.headlights) expect(light.intensity).toBe(0);
  });

  it('lights up again once shown', () => {
    const model = createCarModel();
    setCarShown(model, false);
    setCarShown(model, true);
    setCarLights(model, NIGHT);
    expect(model.headlights[0].intensity).toBeGreaterThan(0);
    model.group.traverse((child) => { if ((child as THREE.Mesh).isMesh) expect(reachable(child)).toBe(true); });
  });

  it('keeps each headlight aimed where it was', () => {
    // The targets stay beside the lights rather than moving under the body group.
    const model = createCarModel();
    for (const light of model.headlights) expect(light.target.parent).toBe(model.group);
  });
});
