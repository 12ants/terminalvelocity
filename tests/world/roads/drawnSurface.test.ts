import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { upwardTriangles } from '@/world/roads/drawnSurface';

describe('upwardTriangles', () => {
  it('keeps a slab\'s top and leaves its walls and underside', () => {
    const slab = new THREE.BoxGeometry(4, 0.5, 10);
    const top = upwardTriangles(slab);
    // Two triangles, both at the top face's height.
    expect(top.length).toBe(18);
    for (let at = 1; at < top.length; at += 3) expect(top[at]).toBeCloseTo(0.25, 6);
  });

  it('keeps a ramp\'s tilted top', () => {
    const ramp = new THREE.PlaneGeometry(4, 10).rotateX(-Math.PI / 2 + 0.1);
    expect(upwardTriangles(ramp).length).toBe(18);
    expect(upwardTriangles(ramp.clone().rotateX(Math.PI)).length).toBe(0);
  });
});
