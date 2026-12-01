import { describe, expect, it } from 'vitest';
import { cleanRing, coverFootprint, type FootprintBox } from '@/world/buildings/footprintBoxes';
import { pointInRing } from '@/world/geo';
import type { LocalPoint } from '@/world/types';

function inBox(point: LocalPoint, box: FootprintBox): boolean {
  const dx = point.x - box.center.x;
  const dz = point.z - box.center.z;
  const cos = Math.cos(box.yaw);
  const sin = Math.sin(box.yaw);
  return Math.abs(dx * cos + dz * sin) <= box.halfWidth + 1e-6 && Math.abs(-dx * sin + dz * cos) <= box.halfDepth + 1e-6;
}

const covered = (point: LocalPoint, boxes: readonly FootprintBox[]) => boxes.some((box) => inBox(point, box));

function insideFootprint(point: LocalPoint, rings: LocalPoint[][]): boolean {
  return pointInRing(point, rings[0]) && !rings.slice(1).some((ring) => pointInRing(point, ring));
}

function distanceToOutline(point: LocalPoint, rings: LocalPoint[][]): number {
  let best = Infinity;
  for (const ring of rings) {
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(point.x - a.x - dx * t, point.z - a.z - dz * t));
    }
  }
  return best;
}

/**
 * Samples the footprint's bounds, grown by two metres, every 25cm: how much box stands
 * outside the footprint further than `tolerance` from it (a wall where there is none), and
 * how much of the footprint further than `tolerance` inside is in no box (a hole in it).
 */
function fit(rings: LocalPoint[][], boxes: readonly FootprintBox[], tolerance = 0.31) {
  const xs = rings[0].map((point) => point.x);
  const zs = rings[0].map((point) => point.z);
  let outside = 0;
  let hollow = 0;
  for (let x = Math.min(...xs) - 2; x <= Math.max(...xs) + 2; x += 0.25) {
    for (let z = Math.min(...zs) - 2; z <= Math.max(...zs) + 2; z += 0.25) {
      const point = { x, z };
      const inside = insideFootprint(point, rings);
      const boxed = covered(point, boxes);
      if (boxed && !inside && distanceToOutline(point, rings) > tolerance) outside += 1;
      if (!boxed && inside && distanceToOutline(point, rings) > tolerance) hollow += 1;
    }
  }
  return { outside, hollow };
}

const rotate = (ring: LocalPoint[], angle: number): LocalPoint[] => ring.map(({ x, z }) => ({
  x: x * Math.cos(angle) - z * Math.sin(angle),
  z: x * Math.sin(angle) + z * Math.cos(angle),
}));

const L_SHAPE: LocalPoint[] = [
  { x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 6 }, { x: 6, z: 6 }, { x: 6, z: 20 }, { x: 0, z: 20 },
];

describe('cleanRing', () => {
  it('drops the closing point, doubled points and corners on a straight line', () => {
    const ring = [
      { x: 0, z: 0 }, { x: 5, z: 0.04 }, { x: 10, z: 0 }, { x: 10, z: 0.01 }, { x: 10, z: 8 }, { x: 0, z: 8 }, { x: 0, z: 0 },
    ];
    expect(cleanRing(ring)).toEqual([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }, { x: 0, z: 8 }]);
  });
});

describe('coverFootprint', () => {
  it('covers a rectangle, turned or not, with the one box it is', () => {
    for (const angle of [0, 0.4, -1.1]) {
      const ring = rotate([{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 7 }, { x: 0, z: 7 }], angle);
      const cover = coverFootprint([ring]);
      expect(cover.kind).toBe('box');
      expect(cover.boxes).toHaveLength(1);
      expect(cover.boxes[0].halfWidth * cover.boxes[0].halfDepth * 4).toBeCloseTo(84, 4);
    }
  });

  it('keeps one box for an outline a few centimetres out of square', () => {
    const ring = [{ x: 0, z: 0 }, { x: 15.05, z: 0.04 }, { x: 15, z: 9.03 }, { x: -0.04, z: 9 }];
    expect(coverFootprint([ring]).kind).toBe('box');
  });

  it('cuts an L into the rectangles it is made of, in whatever frame it stands, leaving the notch open', () => {
    for (const angle of [0, 0.52]) {
      const ring = rotate(L_SHAPE, angle);
      const cover = coverFootprint([ring]);
      expect(cover.kind).toBe('pieces');
      expect(cover.boxes).toHaveLength(2);
      const area = cover.boxes.reduce((sum, box) => sum + box.halfWidth * box.halfDepth * 4, 0);
      expect(area).toBeCloseTo(20 * 6 + 6 * 14, 4);
      const [notch] = rotate([{ x: 13, z: 13 }], angle);
      expect(covered(notch, cover.boxes)).toBe(false);
      expect(fit([ring], cover.boxes)).toEqual({ outside: 0, hollow: 0 });
    }
  });

  it('tiles a block round its courtyard, and leaves the courtyard open', () => {
    const outer = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 30 }, { x: 0, z: 30 }];
    const yard = [{ x: 10, z: 8 }, { x: 30, z: 8 }, { x: 30, z: 22 }, { x: 10, z: 22 }];
    const cover = coverFootprint([outer, yard]);
    expect(cover.kind).toBe('pieces');
    expect(covered({ x: 20, z: 15 }, cover.boxes)).toBe(false);
    expect(fit([outer, yard], cover.boxes)).toEqual({ outside: 0, hollow: 0 });
  });

  it('puts walls on the facades of an outline that is not square, stood off none of them and solid within', () => {
    const shapes: Record<string, LocalPoint[]> = {
      // The old single box filled the corner the chamfer cuts off.
      chamfered: [{ x: 0, z: 0 }, { x: 16, z: 0 }, { x: 16, z: 6 }, { x: 10, z: 12 }, { x: 0, z: 12 }],
      trapezoid: [{ x: 0, z: 0 }, { x: 30, z: 0 }, { x: 24, z: 10 }, { x: 4, z: 10 }],
      parallelogram: [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 28, z: 9 }, { x: 8, z: 9 }],
      // A block following a street that bends: one facade at an angle to the rest.
      bent: [{ x: 0, z: 0 }, { x: 30, z: 0 }, { x: 30, z: 12 }, { x: 18, z: 12 }, { x: 0, z: 20 }],
    };
    for (const [name, ring] of Object.entries(shapes)) {
      const cover = coverFootprint([ring]);
      expect(cover.kind, name).toBe('walls');
      expect(fit([ring], cover.boxes), name).toEqual({ outside: 0, hollow: 0 });
    }
  });

  it('keeps a sharp corner solid nearly to its point, and nothing outside it', () => {
    const ring = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 12 }];
    const cover = coverFootprint([ring]);
    // Under 17 degrees: a wall cut back from the point is cut back a long way.
    const { outside, hollow } = fit([ring], cover.boxes);
    expect(outside).toBe(0);
    // A sliver within the first metre or two of the point, of a 240 square metre roof.
    expect(hollow * 0.25 * 0.25).toBeLessThan(1.5);
    // The facades themselves are solid that close to the point.
    expect(covered({ x: 3, z: 0.1 }, cover.boxes)).toBe(true);
  });

  it('keeps every box inside an outline that crosses back over itself at a corner', () => {
    // From the map: the outline steps back 47cm at its foot, its last facade crossing the
    // first. A wall from the step reached clean through the next facade.
    const ring = [
      { x: 0, z: 0 }, { x: 7.91, z: 60.83 }, { x: -1.1, z: 62.03 }, { x: -10.48, z: 57.19 }, { x: -16.25, z: 15.86 }, { x: 0.38, z: 0.28 },
    ];
    const cover = coverFootprint([ring]);
    expect(fit([ring], cover.boxes, 0.35).outside).toBe(0);
  });

  it('has nothing to cover in a footprint with no area', () => {
    expect(coverFootprint([[{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 10, z: 0 }]]).boxes).toEqual([]);
    expect(coverFootprint([[]]).boxes).toEqual([]);
  });
});
