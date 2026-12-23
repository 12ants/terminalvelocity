import { describe, expect, it } from 'vitest';

import { buildSidewalkPiece, sidewalkGeometry, type SidewalkGround } from '@/world/roads/sidewalks';
import { planSquareFields } from '@/world/roads/squarePaving';
import type { LocalPoint } from '@/world/types';

const box = { minX: 0, minZ: 0, maxX: 128, maxZ: 128 };
const ground: SidewalkGround = { paving: { heightAt: () => 0.025, contoursIn: () => [] }, roadAt: () => 0 };

/** A rectangle about (x, z), turned by `turn`. */
function rect(x: number, z: number, width: number, depth: number, turn = 0): LocalPoint[] {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({
    x: x + (u * width * Math.cos(turn) - v * depth * Math.sin(turn)) / 2,
    z: z + (u * width * Math.sin(turn) + v * depth * Math.cos(turn)) / 2,
  }));
}

describe('planSquareFields', () => {
  it('leaves a border of pavement round a square', () => {
    const fields = planSquareFields([{ outer: rect(50, 50, 40, 40), holes: [] }])!;
    expect(fields.at(50, 50)).not.toBeNull();
    expect(fields.at(50, 69)).not.toBeNull();
    expect(fields.at(50, 69.8)).toBeNull();
  });

  it('leaves narrow and small ones to the pavement', () => {
    expect(planSquareFields([])).toBeNull();
    expect(planSquareFields([{ outer: rect(50, 50, 90, 4), holes: [] }])).toBeNull();
    expect(planSquareFields([{ outer: rect(50, 50, 11, 11), holes: [] }])).toBeNull();
  });

  it('joins two halves cut at a map tile, in one frame', () => {
    const fields = planSquareFields([{ outer: rect(40, 50, 20, 40), holes: [] }, { outer: rect(60, 50, 20, 40), holes: [] }])!;
    expect(fields.at(50, 50)).not.toBeNull();
    expect(fields.at(35, 50)).toBe(fields.at(65, 50));
  });

  it('turns with the square, and keeps out of its holes', () => {
    const turn = Math.PI / 6;
    const fields = planSquareFields([{ outer: rect(50, 50, 50, 30, turn), holes: [rect(50, 50, 8, 8)] }])!;
    const field = fields.at(50 + 15 * Math.cos(turn), 50 + 15 * Math.sin(turn))!;
    expect(Math.atan2(field.sin, field.cos)).toBeCloseTo(turn, 5);
    expect(fields.at(50, 50)).toBeNull();
  });

  it('signs only what reaches into the box', () => {
    const near = { outer: rect(50, 50, 40, 40), holes: [] };
    const far = { outer: rect(900, 50, 40, 40), holes: [] };
    expect(planSquareFields([near, far])!.signatureIn(box)).toBe(planSquareFields([near])!.signatureIn(box));
    expect(planSquareFields([far])!.signatureIn(box)).toBe(0);
  });
});

describe('a square in the sidewalk', () => {
  it('has every triangle wholly in the square or out of it, and covers the same ground', () => {
    const turn = 0.4;
    const outer = rect(64, 64, 60, 40, turn);
    const squares = planSquareFields([{ outer, holes: [] }]);
    const plain = sidewalkGeometry([buildSidewalkPiece([{ outer, holes: [] }], [], ground, box)])!;
    const paved = sidewalkGeometry([buildSidewalkPiece([{ outer, holes: [] }], [], ground, box, [], squares)])!;
    const areas = [plain, paved].map((geometry) => {
      const position = geometry.getAttribute('position');
      const pave = geometry.getAttribute('aPave');
      const index = geometry.getIndex()!;
      const area = { square: 0, all: 0 };
      for (let at = 0; at < index.count; at += 3) {
        const [a, b, c] = [index.getX(at), index.getX(at + 1), index.getX(at + 2)];
        const size = Math.abs((position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a))
          - (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a))) / 2;
        const inside = [a, b, c].filter((corner) => pave.getZ(corner) <= -2);
        expect([0, 3]).toContain(inside.length);
        area.all += size;
        if (inside.length) area.square += size;
        // The frame is metres: a side is as long in it as on the ground.
        if (inside.length) {
          expect(Math.hypot(pave.getX(b) - pave.getX(a), pave.getY(b) - pave.getY(a)))
            .toBeCloseTo(Math.hypot(position.getX(b) - position.getX(a), position.getZ(b) - position.getZ(a)), 3);
        }
      }
      return area;
    });
    expect(areas[0].square).toBe(0);
    expect(areas[1].all).toBeCloseTo(areas[0].all, 0);
    expect(areas[1].square).toBeGreaterThan(58 * 38);
    expect(areas[1].square).toBeLessThan(58.8 * 38.8);
  });
});
