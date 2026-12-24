import { describe, expect, it } from 'vitest';
import { createRailCorridorTest, createTrackCrossingTest, hasBallastBed, railAsRoad, railCorridorWidth, railGauge } from '@/world/rails/railStyle';
import type { WorldRailway } from '@/world/types';

const rail = (kind: string, patch: Partial<WorldRailway> = {}): WorldRailway => ({
  id: `r-${kind}`, kind, points: [{ x: 0, z: 0 }, { x: 0, z: 100 }], ...patch,
});

describe('railStyle', () => {
  it('lays Roslagsbanan at its narrow gauge and everything else at standard gauge', () => {
    expect(railGauge('narrow_gauge')).toBeCloseTo(0.891, 3);
    for (const kind of ['rail', 'subway', 'light_rail', 'tram', 'funicular', 'preserved']) expect(railGauge(kind)).toBeCloseTo(1.435, 3);
  });

  it('beds every line on ballast but a tram, which runs in the street', () => {
    expect(hasBallastBed('tram')).toBe(false);
    for (const kind of ['rail', 'subway', 'light_rail', 'narrow_gauge']) expect(hasBallastBed(kind)).toBe(true);
  });

  it('gives a bedded line a corridor wider than its sleepers and a tram one just round its rails', () => {
    expect(railCorridorWidth('rail')).toBeGreaterThan(2.6);
    expect(railCorridorWidth('tram')).toBeLessThan(2.2);
    expect(railCorridorWidth('tram')).toBeGreaterThan(railGauge('tram'));
  });

  it('hands the profile builder a road-shaped way with the rail\'s own id and tags', () => {
    const road = railAsRoad(rail('subway', { structure: 'tunnel', layer: -1 }));
    expect(road).toEqual({
      id: 'r-subway', kind: 'subway', width: railCorridorWidth('subway'),
      points: [{ x: 0, z: 0 }, { x: 0, z: 100 }], structure: 'tunnel', layer: -1,
    });
  });
});

describe('createRailCorridorTest', () => {
  it('answers whether a point is on a line\'s corridor, each line at its own width', () => {
    const onTrack = createRailCorridorTest([rail('rail'), rail('tram', { points: [{ x: 50, z: 0 }, { x: 50, z: 100 }] })]);
    expect(onTrack(0, 50)).toBe(true);
    expect(onTrack(railCorridorWidth('rail') / 2 - 0.1, 50)).toBe(true);
    expect(onTrack(railCorridorWidth('rail') / 2 + 0.1, 50)).toBe(false);
    expect(onTrack(50 + railCorridorWidth('tram') / 2 + 0.1, 50)).toBe(false);
    expect(onTrack(0, 150)).toBe(false);
    expect(onTrack(-10_000, 50)).toBe(false);
  });

  it('is never on a track with no lines', () => {
    expect(createRailCorridorTest([])(0, 0)).toBe(false);
  });

  it('tells a road that crosses a track near a point from one that runs along it', () => {
    const crosses = createTrackCrossingTest([rail('subway')]);
    const over = { points: [{ x: -30, z: 40 }, { x: 30, z: 44 }] };
    const along = { points: [{ x: 5, z: 0 }, { x: 5, z: 100 }] };
    expect(crosses([over], 2, 38)).toBe(true);
    expect(crosses([along], 2, 38)).toBe(false);
    expect(crosses([along, over], 2, 38)).toBe(true);
    // The same road, further along the track than its crossing is wide.
    expect(crosses([over], 2, 70)).toBe(false);
    expect(createTrackCrossingTest([])([over], 2, 38)).toBe(false);
  });
});
