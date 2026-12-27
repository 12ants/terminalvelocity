import { describe, expect, it } from 'vitest';

import type { RailingSection } from '@/world/roads/bridgeRailings';
import { deckGuttersJob } from '@/world/roads/deckEdges';
import type { EdgePoint } from '@/world/roads/roadEdges';
import { planRoadMarkingsJob } from '@/world/roads/roadMarkings';

/** A parapet every 3 m along x at z = 4, with the deck on the side of the smaller z. */
const railing = (from: number, to: number, y: (x: number) => number): RailingSection[] => {
  const sections: RailingSection[] = [];
  const foot = (x: number) => ({ x, y: y(x), z: 4, height: 1 });
  for (let x = from; x < to - 1e-6; x += 3) sections.push({ a: foot(x), b: foot(x + 3) } as RailingSection);
  return sections;
};

/** One kerb face along x at z = 2, its stone reaching `into` the paving. */
const kerb = (from: number, to: number, into: number) => ({
  faces: [from, 2, 6.12, 6, to, 2, 6.12, 6],
  kerbFaces: 1,
  stones: [0, into, 0, into, 0, 0],
});

function deckGutters(...given: Parameters<typeof deckGuttersJob>): EdgePoint[][] {
  const job = deckGuttersJob(...given);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const flat = () => 6;
const zs = (line: EdgePoint[]) => line.map(({ z }) => Number(z.toFixed(3)));

describe('deck gutters', () => {
  it('runs along the foot of a parapet that stands on the roadway, fading at its open ends', () => {
    const [line, ...others] = deckGutters(flat, railing(0, 30, flat), null);
    expect(others).toHaveLength(0);
    expect(new Set(zs(line))).toEqual(new Set([3.88]));
    for (const point of line) {
      expect(point.outX).toBeCloseTo(0);
      expect(point.outZ).toBeCloseTo(1);
      expect(point.y).toBe(6);
    }
    expect(line.map(({ strength }) => strength)).toEqual([0, 1, 1, 0]);
    expect(Math.abs(line[0].x - line[line.length - 1].x)).toBeCloseTo(30);
  });

  it('runs along the kerb instead where the deck has a sidewalk, whichever way the face goes', () => {
    const onSidewalk = railing(0, 30, () => 6.12);
    for (const sidewalk of [kerb(0, 30, 0.3), kerb(30, 0, 0.3)]) {
      const [line, ...others] = deckGutters(flat, onSidewalk, sidewalk);
      expect(others).toHaveLength(0);
      expect(new Set(zs(line))).toEqual(new Set([2]));
      expect(line.every(({ outZ }) => outZ > 0.99)).toBe(true);
    }
    expect(deckGutters(flat, [], kerb(0, 30, -0.3))[0].every(({ outZ }) => outZ < -0.99)).toBe(true);
  });

  it('lies on a deck that rises and falls, within a centimetre', () => {
    const hump = (x: number) => 6 + 2 * Math.sin((x / 60) * Math.PI);
    const [line] = deckGutters(hump, railing(0, 60, hump), null);
    const points = [...line].sort((a, b) => a.x - b.x);
    for (let index = 1; index < points.length; index += 1) {
      const [a, b] = [points[index - 1], points[index]];
      for (const at of railing(0, 60, hump).map((section) => section.a.x).filter((x) => x >= a.x && x <= b.x)) {
        const t = (at - a.x) / (b.x - a.x);
        expect(Math.abs((a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t - hump(at))).toBeLessThanOrEqual(0.0101);
      }
    }
  });

  it('leaves out a scrap, and stops where the parapet is open', () => {
    expect(deckGutters(flat, railing(0, 30, flat).slice(0, 1).map(({ a, b }) => ({ a, b: { ...b, x: 2 } })), null)).toHaveLength(0);
    expect(deckGutters(flat, [...railing(0, 12, flat), ...railing(18, 30, flat)], null)).toHaveLength(2);
  });

  it('works a long bridge through in slices', () => {
    let asked = 0;
    let most = 0;
    const job = deckGuttersJob(() => { asked += 1; return 6; }, railing(0, 3000, flat), null);
    for (let step = job.next(); !step.done; step = job.next()) {
      most = Math.max(most, asked);
      asked = 0;
    }
    expect(most).toBeGreaterThan(0);
    // Two heights a section at most, over one yield's worth of them.
    expect(most).toBeLessThanOrEqual(100);
  });

  it('is laid as strips that face up, apart from the paint', () => {
    const job = planRoadMarkingsJob(
      [{ road: { id: 'deck', kind: 'secondary', width: 8, structure: 'bridge', points: [{ x: 0, z: 0 }, { x: 30, z: 0 }] }, profile: { liftAt: () => 6, heightAt: () => 6 } }],
      { surfaceAt: () => 0, deckGutters: [...deckGutters(flat, railing(0, 30, flat), null), ...deckGutters(flat, [], kerb(0, 30, -0.3))] },
    );
    let step = job.next();
    while (!step.done) step = job.next();
    const { raisedEdges, edges } = step.value;
    expect(edges).toBeNull();
    const position = raisedEdges!.getAttribute('position');
    const index = raisedEdges!.getIndex()!;
    expect(index.count).toBeGreaterThan(0);
    for (let at = 0; at < index.count; at += 3) {
      const [a, b, c] = [0, 1, 2].map((corner) => index.getX(at + corner));
      const up = (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a))
        - (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a));
      expect(up).toBeGreaterThan(0);
      expect(position.getY(a)).toBeCloseTo(6, 1);
    }
  });
});
