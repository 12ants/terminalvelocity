import { describe, expect, it } from 'vitest';

import { deckGapsJob, type GapStrip } from '@/world/roads/deckGaps';
import { bufferPolylines, type ClipPaths } from '@/world/roads/polygonOps';
import { CLOSE_RADIUS } from '@/world/roads/roadSurface';

/** Two roads 10 m wide of a sheet each, parting from one line and meeting on it again, `gap`
 * between their kerbs midway, each at its own height. */
function gapsOf(gap: number, heights: [number, number] = [8, 8], sheets: [number, number] = [0, 1], even = () => true) {
  const strips = [-1, 1].map((sign, at): GapStrip => ({
    sheet: sheets[at],
    line: [{ x: -60, z: 0 }, { x: -14, z: 0 }, { x: -5, z: sign * (5 + gap / 2) }, { x: 5, z: sign * (5 + gap / 2) }, { x: 14, z: 0 }, { x: 60, z: 0 }],
    halfWidth: 5,
    heightAt: () => heights[at],
  }));
  const grown = new Map<number, ClipPaths>();
  for (const { sheet, line, halfWidth } of strips) grown.set(sheet, [...(grown.get(sheet) ?? []), ...bufferPolylines([line], halfWidth + CLOSE_RADIUS)]);
  const job = deckGapsJob(strips, grown, even);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

describe('gaps between deck sheets', () => {
  it('are road where they are small, one height for both sheets, from the one road over to the other', () => {
    const [gap, ...more] = gapsOf(5, [8, 8.4]);
    expect(more).toEqual([]);
    for (const axis of ['x', 'z'] as const) {
      const along = gap.polygon.outer.map((point) => point[axis]);
      expect(Math.min(...along)).toBeLessThan(-1);
      expect(Math.max(...along)).toBeGreaterThan(1);
    }
    expect([...gap.sheets].sort()).toEqual([0, 1]);
    expect(gap.heightAt(0, 0)).toBeCloseTo(8.2, 2);
    expect(gap.heightAt(0, -2.5)).toBeCloseTo(8, 1);
    expect(gap.heightAt(0, 2.5)).toBeCloseTo(8.4, 1);
  });

  it('are left where they are as large as a yard, not even, or one sheet\'s own', () => {
    expect(gapsOf(20)).toEqual([]);
    expect(gapsOf(5, [8, 8], [0, 1], () => false)).toEqual([]);
    expect(gapsOf(5, [8, 8], [0, 0])).toEqual([]);
    // A bank from the one road down to the other.
    expect(gapsOf(5, [8, 9.6])).toEqual([]);
  });
});
