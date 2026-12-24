import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { buildDensityGrid, cityShare, densityAt, groundToneFor, landuseCityShare, toneLanduse } from '@/world/terrain/groundTone';
import type { WorldBuilding } from '@/world/types';

const box = (id: string, x: number, z: number, size: number): WorldBuilding => ({
  id, height: 12, properties: {},
  rings: [[{ x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size }]],
});

/** A block of buildings covering about half the ground from (0, 0) to (400, 400). */
function city(): WorldBuilding[] {
  const buildings: WorldBuilding[] = [];
  for (let x = 0; x < 400; x += 20) for (let z = 0; z < 400; z += 20) buildings.push(box(`b${x}:${z}`, x, z, 14));
  return buildings;
}

describe('buildDensityGrid', () => {
  it('reads a built-up block as dense and open ground beside it as nothing', () => {
    const grid = buildDensityGrid(city());
    expect(densityAt(grid, 200, 200)).toBeGreaterThan(0.9);
    expect(densityAt(grid, 2_000, 2_000)).toBe(0);
    // Off the grid on the near side too: no wrap onto the far edge of a row.
    expect(densityAt(grid, -500, 200)).toBe(0);
  });

  it('has nothing to say without buildings', () => {
    expect(buildDensityGrid([])).toBeNull();
    expect(densityAt(null, 0, 0)).toBe(0);
  });
});

describe('ground tone', () => {
  it('runs from green open ground to grey city ground', () => {
    const open = groundToneFor(0, new THREE.Color());
    const dense = groundToneFor(1, new THREE.Color());
    const hsl = (color: THREE.Color) => color.getHSL({ h: 0, s: 0, l: 0 });
    expect(hsl(open).s).toBeGreaterThan(hsl(dense).s);
    expect(hsl(dense).s).toBeLessThan(0.07);
  });

  it('greys built landuse with the city and leaves a park its own green', () => {
    const green = new THREE.Color(0x557b55);
    expect(toneLanduse('park', green.clone(), 1).equals(green)).toBe(true);
    const residential = new THREE.Color(0x9b9b86);
    const toned = toneLanduse('residential', residential.clone(), 1);
    expect(toned.equals(residential)).toBe(false);
    expect(toneLanduse('residential', residential.clone(), 0).equals(residential)).toBe(true);
  });

  it('counts how much of the city built landuse takes on, and none for anything planted', () => {
    expect(cityShare(0)).toBe(0);
    expect(cityShare(1)).toBe(1);
    expect(cityShare(0.45)).toBeGreaterThan(0);
    expect(cityShare(0.45)).toBeLessThan(1);
    expect(landuseCityShare('residential', 1)).toBe(1);
    // A district is drawn as the houses in it.
    expect(landuseCityShare('suburb', 1)).toBe(1);
    expect(landuseCityShare('grass', 1)).toBe(0);
  });
});
