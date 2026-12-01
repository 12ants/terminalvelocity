import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { GrassGround, GrassSample } from '@/world/terrain/grassField';
import { buildGrassGroundJob, type GrassGroundInputs } from '@/world/terrain/grassGround';
import { LAWN_TUFTS, surfacePatternFor } from '@/world/terrain/surfacePattern';
import type { LocalPoint, WorldArea } from '@/world/types';

function drain<T>(job: Generator<void, T, void>): T {
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
}

const square = (x: number, z: number, side: number): LocalPoint[] => [
  { x, z }, { x: x + side, z }, { x: x + side, z: z + side }, { x, z: z + side },
];

const area = (id: string, kind: string, rings: LocalPoint[][], cover?: string): WorldArea => ({ id, kind, rings, ...(cover ? { cover } : {}) });

const MEADOW = area('meadow', 'grass', [square(0, 0, 40)], 'meadow');
// A pond in the meadow, mapped as a hole.
const MEADOW_WITH_POND = area('pond-meadow', 'grass', [square(100, 0, 40), square(110, 10, 10)], 'meadow');
const YARD = area('yard', 'residential', [square(200, 0, 300)]);
const PARK_IN_YARD = area('park', 'grass', [square(210, 10, 20)], 'park');

function ground(overrides: Partial<GrassGroundInputs> = {}): GrassGround {
  return drain(buildGrassGroundJob({
    areas: [MEADOW, MEADOW_WITH_POND, YARD, PARK_IN_YARD],
    areaColor: (entry) => new THREE.Color(entry.kind === 'residential' ? 0x9b9b86 : 0x739363),
    areaCityShare: () => 0,
    // The park is drawn over the yard it is in.
    areaHeight: (entry) => (entry.id === 'park' ? 0.05 : 0.02),
    bareGround: { colorAt: (_x, _z, out) => { out.setHex(0x8a8a78); }, cityShareAt: () => 0 },
    groundAt: (x) => x * 0.01,
    roads: [{ id: 'lane', kind: 'residential', width: 6, points: [{ x: 20, z: -10 }, { x: 20, z: 50 }] }],
    buildings: [{ id: 'house', height: 6, rings: [square(5, 5, 8)], properties: {} }],
    water: [area('lake', 'water', [square(-100, 0, 50)])],
    plazas: [{ id: 'square', kind: 'square', rings: [square(30, 30, 6)] }],
    ...overrides,
  }));
}

function sample(at: GrassGround, x: number, z: number): GrassSample {
  const out: GrassSample = { height: 0, tuft: 0, density: 0, color: new THREE.Color() };
  at(x, z, out);
  return out;
}

describe('buildGrassGroundJob', () => {
  const at = ground();

  it('grows a meadow\'s long grass in a meadow, in the meadow\'s colour, on the ground\'s height', () => {
    const meadow = sample(at, 10, 30);
    expect(meadow.height).toBeCloseTo(0.1, 9);
    expect(meadow.density).toBe(surfacePatternFor('grass', 'meadow').tufts!.density);
    const tall = surfacePatternFor('grass', 'meadow').tufts!.height;
    expect(meadow.tuft).toBeGreaterThanOrEqual(tall * 0.75 - 1e-9);
    expect(meadow.tuft).toBeLessThanOrEqual(tall * 1.25 + 1e-9);
    // Green, give or take its patches.
    expect(meadow.color.g).toBeGreaterThan(meadow.color.r);
  });

  it('grows nothing on a road, a building, water, a square or what the caller keeps bare, nor a polygon in its holes', () => {
    expect(sample(at, 20, 20).density).toBe(0);
    expect(sample(at, 23.1, 20).density).toBe(0);
    expect(sample(at, 9, 9).density).toBe(0);
    expect(sample(at, -80, 20).density).toBe(0);
    expect(sample(at, 33, 33).density).toBe(0);
    // A hole is the bare ground under it, not the meadow's.
    expect(sample(ground({ bareGround: null }), 115, 15).density).toBe(0);
    expect(sample(at, 105, 5).density).toBeGreaterThan(0);
    const fenced = ground({ bare: (x) => x < 15 });
    expect(sample(fenced, 10, 30).density).toBe(0);
    expect(sample(fenced, 30, 10).density).toBeGreaterThan(0);
    // Still the height of the ground: whatever stands there is placed on it.
    expect(sample(at, 9, 9).height).toBeCloseTo(0.09, 9);
  });

  it('takes the polygon drawn on top where two overlap', () => {
    const park = sample(at, 220, 20);
    expect(park.density).toBe(surfacePatternFor('grass', 'park').tufts!.density);
  });

  it('grows a lawn\'s blades only in a yard\'s lawn patches, and fewer of them in the city', () => {
    const yard: GrassSample[] = [];
    for (let x = 240; x < 480; x += 4) {
      for (let z = 20; z < 280; z += 4) yard.push(sample(at, x, z));
    }
    const grown = yard.filter((texel) => texel.density > 0);
    expect(grown.length).toBeGreaterThan(yard.length * 0.1);
    expect(grown.length).toBeLessThan(yard.length * 0.9);
    for (const texel of grown) expect(texel.tuft).toBeLessThanOrEqual(LAWN_TUFTS.height * 1.25 + 1e-9);
    const inTown = ground({ areaCityShare: () => 1 });
    const grownInTown = yard.length && (() => {
      let count = 0;
      for (let x = 240; x < 480; x += 4) {
        for (let z = 20; z < 280; z += 4) if (sample(inTown, x, z).density > 0) count += 1;
      }
      return count;
    })();
    expect(grownInTown).toBeLessThan(grown.length);
  });

  it('grows the bare ground\'s lawn where no polygon is drawn, and nothing where the ground is not', () => {
    let grown = 0;
    for (let x = 600; x < 800; x += 4) {
      for (let z = 0; z < 200; z += 4) if (sample(at, x, z).density > 0) grown += 1;
    }
    expect(grown).toBeGreaterThan(0);
    const noGround = ground({ bareGround: null });
    expect(sample(noGround, 700, 100).density).toBe(0);
  });
});
