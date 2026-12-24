import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createFewLights } from '@/world/render/fewLights';

describe('few lights', () => {
  it('stands in for the lights that are on, where they are in the world', () => {
    const car = new THREE.Group();
    car.position.set(100, 2, -40);
    const headlight = new THREE.SpotLight(0xffe6bd, 32, 55, 0.4, 0.5, 1);
    headlight.position.set(0, 1, 2);
    headlight.target.position.set(0, 0, 20);
    car.add(headlight, headlight.target);
    const out = new THREE.SpotLight(0xffffff, 0);
    const torch = new THREE.SpotLight(0xffffff, 9);
    const few = createFewLights([out, headlight, torch], 3);
    few.update();
    const [first, second, third] = few.lights;
    expect([first.intensity, second.intensity, third.intensity]).toEqual([32, 9, 0]);
    expect(first.position.toArray()).toEqual([100, 3, -38]);
    expect(first.target.position.toArray()).toEqual([100, 2, -20]);
    expect([first.distance, first.angle, first.penumbra, first.decay]).toEqual([55, 0.4, 0.5, 1]);

    headlight.intensity = 0;
    few.update();
    expect([first.intensity, second.intensity]).toEqual([9, 0]);
  });

  it('takes no more than it has', () => {
    const few = createFewLights([1, 2, 3].map((intensity) => new THREE.SpotLight(0xffffff, intensity)), 2);
    few.update();
    expect(few.lights.map((light) => light.intensity)).toEqual([1, 2]);
  });
});
