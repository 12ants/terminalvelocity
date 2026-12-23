import { describe, expect, it } from 'vitest';
import { deckBends, roundDeckBends, roundJoint } from '@/world/roads/deckCurves';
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

describe('roundJoint', () => {
  // Two ways laid end to end at 50 m, the second falling 8 in 100.
  it('rounds the bend at the joint and leaves any other alone', () => {
    const two = profile([[0, 10], [25, 9], [50, 10], [100, 6]]);
    const rounded = roundJoint(two, 0, 50);
    const at = (distance: number) => rounded.find((sample) => Math.abs(sample.distanceAlong - distance) < 1e-9)!.height;
    expect(at(25)).toBe(9);
    expect(at(50)).toBeLessThan(10);
    expect(worstBend(rounded.filter((sample) => sample.distanceAlong > 40))).toBeLessThan(0.05);
  });

  it('rounds a dig\'s bends too, never by more than the headroom it can spare nor over the ground', () => {
    const dig = profile([[0, -2], [50, -6], [100, -2]]);
    const rounded = roundJoint(dig, 0, 50);
    const lowest = rounded.find((sample) => Math.abs(sample.distanceAlong - 50) < 1e-9)!;
    expect(lowest.height).toBeGreaterThan(-6);
    expect(lowest.height).toBeLessThanOrEqual(-5.85 + 1e-9);
    for (const sample of rounded) expect(sample.height).toBeLessThanOrEqual(0);
    // Not at all beside a stretch dug to clear something.
    expect(roundJoint(dig, 0, 50, [], [{ from: 52, to: 60 }])).toBe(dig);
  });

  it('leaves a joint on the ground, or one another way meets, as it is', () => {
    const ground = profile([[0, 0], [50, 0], [100, 0.2]]);
    expect(worstBend(roundJoint(ground, 0, 50))).toBeCloseTo(worstBend(ground), 9);
    const crested = profile([[0, 10], [50, 10], [100, 6]]);
    expect(roundJoint(crested, 0, 50, [50])).toBe(crested);
  });
});
