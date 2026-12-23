import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

describe('a wall\'s window grid', () => {
  // Blended across the wall, a count of 12 is 12.000001 in some pixels, and `cell < count`
  // drew a speckled thirteenth window by the corner.
  it.each([
    ['src/world/buildings/buildingFacade.ts', 'vGrid'],
    ['src/world/buildings/buildingSkyline.ts', 'vSkyGrid'],
  ])('is counted in whole numbers in %s', (file, grid) => {
    const source = readFileSync(file, 'utf8');
    expect(source).toContain(`float columns = floor(${grid}.z + 0.5);`);
    expect(source).toContain(`float rows = floor(${grid}.w + 0.5);`);
  });
});
