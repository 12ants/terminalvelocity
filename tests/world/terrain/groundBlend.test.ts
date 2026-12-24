import { describe, expect, it } from 'vitest';

import {
  buildGroundBlendJob, groundBlendAt, hasOwnEdge, type BlendArea, type GroundBlend, type GroundTone,
} from '@/world/terrain/groundBlend';

const BASE: GroundTone = { r: 0.2, g: 0.2, b: 0.2, lawn: 0.35 };
const WOOD: GroundTone = { r: 0.1, g: 0.4, b: 0.1, lawn: 0 };
const YARD: GroundTone = { r: 0.5, g: 0.3, b: 0.3, lawn: 1 };

const square = (x: number, z: number, half: number) => [
  { x: x - half, z: z - half }, { x: x + half, z: z - half }, { x: x + half, z: z + half }, { x: x - half, z: z + half },
];
const draw = (areas: BlendArea[], centreX = 0, centreZ = 0): GroundBlend => {
  const job = buildGroundBlendJob(areas, centreX, centreZ, (_x, _z, out) => Object.assign(out, BASE));
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
};
const at = (blend: GroundBlend, x: number, z: number, warp = 0) => {
  const out: GroundTone = { r: 0, g: 0, b: 0, lawn: 0 };
  groundBlendAt(blend, x, z, warp, 0, out);
  return out;
};

describe('the ground map', () => {
  it('has each area inside it, the bare ground outside, and a change of metres between', () => {
    const blend = draw([{ rings: [square(100, -60, 50)], order: 0, tone: WOOD }]);
    expect(at(blend, 100, -60).g).toBeCloseTo(WOOD.g, 1);
    expect(at(blend, 100, -60).lawn).toBe(0);
    expect(at(blend, 0, -60).g).toBeCloseTo(BASE.g, 1);
    expect(at(blend, 0, -60).lawn).toBeCloseTo(BASE.lawn, 2);
    // Across the border at x = 150 it only ever falls, a little at a time.
    let before = at(blend, 135, -60).g;
    for (let x = 136; x <= 165; x += 1) {
      const next = at(blend, x, -60).g;
      expect(next).toBeLessThanOrEqual(before + 1e-6);
      expect(before - next).toBeLessThan(0.05);
      before = next;
    }
    expect(before).toBeCloseTo(BASE.g, 1);
  });

  it('puts the higher order on top whichever came first, and leaves a hole open', () => {
    const wood: BlendArea = { rings: [square(0, 0, 200), square(120, 0, 30)], order: 1, tone: WOOD };
    const yard: BlendArea = { rings: [square(-100, 0, 40)], order: 2, tone: YARD };
    const one = draw([wood, yard]);
    // As buffers: toEqual walks the million bytes one by one, for seconds.
    expect(Buffer.compare(one.data, draw([yard, wood]).data)).toBe(0);
    expect(at(one, -100, 0).r).toBeCloseTo(YARD.r, 1);
    expect(at(one, 120, 0).g).toBeCloseTo(BASE.g, 1);
    expect(at(one, 0, 0).g).toBeCloseTo(WOOD.g, 1);
  });

  it('follows its centre, clips what runs past it, and answers from its edge beyond it', () => {
    const blend = draw([{ rings: [square(5_000, 3_000, 4_000)], order: 0, tone: WOOD }], 5_000, 3_000);
    expect(at(blend, 5_000, 3_000).g).toBeCloseTo(WOOD.g, 1);
    expect(at(blend, 50_000, 3_000).g).toBeCloseTo(WOOD.g, 1);
  });

  it('reads off to the side by the warp', () => {
    const blend = draw([{ rings: [square(100, 0, 50)], order: 0, tone: WOOD }]);
    expect(at(blend, 30, 0, 40).g).toBeCloseTo(at(blend, 70, 0).g, 6);
  });
});

describe('hasOwnEdge', () => {
  it('keeps the line round what was laid out with one', () => {
    expect(hasOwnEdge('pitch')).toBe(true);
    expect(hasOwnEdge('grass', 'pitch')).toBe(true);
    expect(hasOwnEdge('wood')).toBe(false);
  });
});
