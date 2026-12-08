import { describe, expect, it } from 'vitest';
import { deckBends, roundDeckBends } from '@/world/roads/deckCurves';
import type { RoadElevationSample } from '@/world/roads/roadElevationProfile';

/** A straight road along x, its height at each distance given, its grade at 0. */
function profile(heights: Array<[number, number]>): RoadElevationSample[] {
  return heights.map(([distance, height]) => ({ distanceAlong: distance, point: { x: distance, z: 0 }, height, grade: 0, tilt: 0 }));
}

/** The largest change of grade from one stretch between samples to the next. */
function worstBend(samples: readonly RoadElevationSample[]): number {
  let worst = 0;
  for (let index = 1; index < samples.length - 1; index += 1) {
    const [a, b, c] = [samples[index - 1], samples[index], samples[index + 1]];
    const bend = (c.height - b.height) / (c.distanceAlong - b.distanceAlong) - (b.height - a.height) / (b.distanceAlong - a.distanceAlong);
    worst = Math.max(worst, Math.abs(bend));
  }
  return worst;
}

describe('roundDeckBends', () => {
  // Level at 10 m, then falling 8 in 100 from x=50: a crest in one sample.
  const crest = profile([[0, 10], [50, 10], [100, 6]]);

  it('rounds a deck\'s crest into a curve, its ends where they were', () => {
    expect(worstBend(crest)).toBeCloseTo(0.08, 6);
    const rounded = roundDeckBends(crest, 0);
    expect(rounded.length).toBeGreaterThan(crest.length);
    expect(worstBend(rounded)).toBeLessThan(0.025);
    expect(rounded[0].height).toBe(10);
    expect(rounded[rounded.length - 1].height).toBe(6);
    // Lowered over the crest by no more than MAX_LOWER, and raised nowhere a crest is.
    for (const sample of rounded) {
      const before = sample.distanceAlong <= 50 ? 10 : 10 - (sample.distanceAlong - 50) * 0.08;
      expect(sample.height).toBeLessThanOrEqual(before + 1e-9);
      expect(sample.height).toBeGreaterThan(before - 0.15 - 1e-9);
    }
  });

  it('leaves a road on the ground as it lies', () => {
    const ground = profile([[0, 0.1], [50, 0.1], [100, 0.2]]);
    expect(deckBends(ground, 0)).toEqual([]);
    expect(roundDeckBends(ground, 0)).toBe(ground);
  });

  it('holds a junction along it at its height', () => {
    expect(roundDeckBends(crest, 0, [50])).toBe(crest);
    const rounded = roundDeckBends(crest, 0, [46]);
    expect(rounded.find((sample) => Math.abs(sample.distanceAlong - 46) < 1e-9)?.height).toBe(10);
    // Rounded only on the side away from it, and less than it would be.
    expect(worstBend(rounded)).toBeGreaterThan(worstBend(roundDeckBends(crest, 0)));
  });
});
