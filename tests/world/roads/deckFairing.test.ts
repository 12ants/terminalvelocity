import { describe, expect, it } from 'vitest';

import { fairDeck, fairDeckChain, followCarriageway, heightAlongSamples, reattachEnd } from '@/world/roads/deckFairing';
import type { RoadElevationProfile, RoadElevationSample } from '@/world/roads/roadElevationProfile';

/** A deck along +x from 0 to `length`, every `step` metres, at `heightAt`, over ground at 0. */
function deck(length: number, heightAt: (x: number) => number, step = 4, z = 0): RoadElevationSample[] {
  const samples: RoadElevationSample[] = [];
  for (let x = 0; x <= length + 1e-9; x += step) samples.push({ distanceAlong: x, point: { x, z }, height: heightAt(x), grade: 0 });
  return samples;
}

function profile(roadId: string, samples: RoadElevationSample[], layer = 1, width = 8): RoadElevationProfile {
  return { roadId, structure: 'bridge', layer, width, samples, unresolvedCrossings: [] };
}

/** Ramps up from the ground at each end to `top` over `ramp` metres. */
const span = (length: number, top: number, ramp = 60) => (x: number) => Math.min(top, (top * Math.min(x, length - x)) / ramp);

/** How far `samples` stands off its own running mean over ±window, at its worst, away from the ends. */
function worstBump(samples: readonly RoadElevationSample[], window = 20): number {
  const length = samples[samples.length - 1].distanceAlong;
  let worst = 0;
  for (let at = window + 60; at <= length - window - 60; at += 2) {
    let sum = 0;
    let count = 0;
    for (let d = -window; d <= window; d += 1) { sum += heightAlongSamples(samples, at + d); count += 1; }
    worst = Math.max(worst, Math.abs(heightAlongSamples(samples, at) - sum / count));
  }
  return worst;
}

describe('fairDeck', () => {
  it('flattens a hump along the deck, and keeps its ends where they meet the ground', () => {
    const shape = span(400, 10);
    const humped = deck(400, (x) => shape(x) + (Math.abs(x - 200) < 10 ? 0.5 : 0));
    expect(worstBump(humped)).toBeGreaterThan(0.25);
    const faired = fairDeck(humped, 0);
    // Under what the road survey counts as a bump.
    expect(worstBump(faired)).toBeLessThan(0.15);
    expect(faired[0].height).toBe(humped[0].height);
    expect(faired[faired.length - 1].height).toBe(humped[humped.length - 1].height);
  });

  it('holds a deck where a carriageway on the ground meets it', () => {
    const shape = span(400, 10);
    const humped = deck(400, (x) => shape(x) + (Math.abs(x - 200) < 10 ? 0.5 : 0));
    const faired = fairDeck(humped, 0, [200]);
    expect(heightAlongSamples(faired, 200)).toBeCloseTo(heightAlongSamples(humped, 200), 6);
  });

  it('never lowers a deck where it was lifted to clear a way under it', () => {
    const shape = span(400, 10);
    const humped = deck(400, (x) => shape(x) + (Math.abs(x - 200) <= 4 ? 1.2 : 0));
    const kept = [{ from: 196, to: 204 }];
    const faired = fairDeck(humped, 0, [], kept);
    for (const sample of faired) {
      if (sample.distanceAlong >= 196 && sample.distanceAlong <= 204) {
        expect(sample.height).toBeGreaterThanOrEqual(heightAlongSamples(humped, sample.distanceAlong) - 1e-9);
      }
    }
    // And the line over it is a curve, not a spike: a few metres off, it has come up too.
    expect(heightAlongSamples(faired, 214)).toBeGreaterThan(heightAlongSamples(humped, 214) + 0.3);
  });

  it('leaves a deck on the ground alone', () => {
    const flat = deck(100, () => 0.1);
    expect(fairDeck(flat, 0)).toBe(flat);
  });

  it('never makes a ramp steeper than it was', () => {
    // A ramp up a stacked interchange: 20 in 100 from end to end, with a crossing's
    // clearance halfway up.
    const ramp = deck(60, (x) => 1 + x * 0.2);
    const faired = fairDeck(ramp, 0, [], [{ from: 28, to: 32 }]);
    for (let index = 1; index < faired.length; index += 1) {
      const run = faired[index].distanceAlong - faired[index - 1].distanceAlong;
      if (run < 1) continue;
      expect(Math.abs(faired[index].height - faired[index - 1].height) / run).toBeLessThanOrEqual(0.2 + 0.006);
    }
  });
});

describe('fairDeckChain', () => {
  it('fairs a deck the map cut in two as one, through the cut', () => {
    // A 400 m deck cut at 200 m, the second half drawn the other way; each half alone kept
    // the 0.6 m the cut stands off the line at.
    const shape = (x: number) => span(400, 10)(x) + (Math.abs(x - 200) < 1 ? 0.6 : 0);
    const first = deck(200, shape);
    const second = deck(200, (x) => shape(400 - x));
    const [a, b] = fairDeckChain([
      { samples: first, reversed: false, pinned: [], kept: [] },
      { samples: second, reversed: true, pinned: [], kept: [] },
    ], 0);
    const joint = a[a.length - 1].height;
    expect(b[b.length - 1].height).toBeCloseTo(joint, 6);
    expect(joint).toBeLessThan(10.2);
    // Each keeps its own direction and distances.
    expect(a[0].distanceAlong).toBe(0);
    expect(b[0].distanceAlong).toBe(0);
    expect(b[0].height).toBeCloseTo(second[0].height, 6);
  });
});

describe('followCarriageway', () => {
  it('lays a sidewalk on a deck level with its carriageway', () => {
    const road = profile('road', deck(400, span(400, 10)));
    const walk = profile('walk', deck(400, (x) => span(400, 10)(x) + 0.4 * Math.sin(x / 20), 4, 6));
    expect(followCarriageway(walk, 0, [road])).toBe(true);
    for (const sample of walk.samples) {
      if (sample.distanceAlong < 80 || sample.distanceAlong > 320) continue;
      expect(sample.height).toBeCloseTo(heightAlongSamples(road.samples, sample.distanceAlong), 1);
    }
  });

  it('fades a path onto its carriageway rather than stepping where it starts to follow', () => {
    // A path beside the carriageway for its middle 200 m only, 0.8 m under it; off its
    // ends it bends away (too far to follow).
    const road = profile('road', deck(400, () => 10));
    const walk = profile('walk', deck(400, () => 9.2, 4, 6));
    for (const sample of walk.samples) if (sample.distanceAlong < 100 || sample.distanceAlong > 300) sample.point = { x: sample.point.x, z: 40 };
    expect(followCarriageway(walk, 0, [road])).toBe(true);
    for (let index = 1; index < walk.samples.length; index += 1) {
      const run = walk.samples[index].distanceAlong - walk.samples[index - 1].distanceAlong;
      expect(Math.abs(walk.samples[index].height - walk.samples[index - 1].height) / run).toBeLessThan(0.1);
    }
    expect(heightAlongSamples(walk.samples, 200)).toBeCloseTo(10, 1);
  });

  it('lifts a sidewalk out of a sag as deep as it is, where it meets its carriageway at both ends', () => {
    // Västerbron's: level at the abutments, 7 m under the street at the middle of the water.
    const road = profile('road', deck(400, () => 19));
    const sag = (x: number) => 19 - 7 * Math.sin((Math.PI * x) / 400);
    const walk = profile('walk', deck(400, sag, 4, 6));
    expect(followCarriageway(walk, 0, [road])).toBe(true);
    for (const sample of walk.samples) expect(sample.height).toBeCloseTo(19, 0);
    expect(heightAlongSamples(walk.samples, 200)).toBeCloseTo(19, 1);
  });

  it('lifts one whose end lands a couple of metres off the carriageway\'s', () => {
    const road = profile('road', deck(400, () => 19));
    const walk = profile('walk', deck(400, (x) => 17 - 7 * Math.sin((Math.PI * x) / 400), 4, 6));
    expect(followCarriageway(walk, 0, [road])).toBe(true);
    expect(heightAlongSamples(walk.samples, 200)).toBeCloseTo(19, 1);
  });

  it('leaves a path alone on its deck that never meets the carriageway beside it', () => {
    const road = profile('road', deck(400, () => 19));
    const walk = profile('walk', deck(400, () => 12, 4, 6));
    expect(followCarriageway(walk, 0, [road])).toBe(false);
    // Nor one that meets it at one end alone, on its way down to somewhere else.
    const down = profile('down', deck(400, (x) => 19 - x / 40, 4, 6));
    expect(followCarriageway(down, 0, [road])).toBe(false);
  });

  it('leaves a path alone that runs under a deck on another level', () => {
    const road = profile('road', deck(400, span(400, 10)), 2);
    const walk = profile('walk', deck(400, span(400, 6), 4, 6), 1);
    expect(followCarriageway(walk, 0, [road])).toBe(false);
  });
});

describe('reattachEnd', () => {
  it('eases an end onto a deck, no steeper than one in sixteen, and never moves the other end', () => {
    const way = profile('way', deck(100, () => 5));
    reattachEnd(way, true, 6.2);
    expect(way.samples[0].height).toBeCloseTo(6.2, 6);
    expect(way.samples[way.samples.length - 1].height).toBe(5);
    for (let index = 1; index < way.samples.length; index += 1) {
      const run = way.samples[index].distanceAlong - way.samples[index - 1].distanceAlong;
      expect(Math.abs(way.samples[index].height - way.samples[index - 1].height) / run).toBeLessThanOrEqual(0.0601);
    }
    const short = profile('short', deck(8, () => 5));
    reattachEnd(short, false, 5.5);
    expect(short.samples[0].height).toBe(5);
  });
});
