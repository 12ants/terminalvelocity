import { describe, expect, it } from 'vitest';
import { createRailCorridorTest, hasBallastBed, railAsRoad, railCorridorWidth, railGauge, RAIL_MOUTH_REACH, trimTunnelInterior } from '@/world/rails/railStyle';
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
});

describe('trimTunnelInterior', () => {
  const length = (points: Array<{ x: number; z: number }>) => points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index].x, point.z - points[index].z), 0);
  /** A bored tunnel 2 km long, a vertex every 10 m, bending halfway. */
  const bore = (): WorldRailway => {
    const points = [];
    for (let at = 0; at <= 1000; at += 10) points.push({ x: 0, z: at });
    for (let at = 10; at <= 1000; at += 10) points.push({ x: at, z: 1000 });
    return rail('subway', { structure: 'tunnel', points });
  };

  it('keeps each mouth\'s reach of a long tunnel as it was and joins them straight', () => {
    const original = bore();
    const trimmed = trimTunnelInterior(original);
    expect(trimmed.id).toBe(original.id);
    expect(trimmed.points[0]).toEqual(original.points[0]);
    expect(trimmed.points[trimmed.points.length - 1]).toEqual(original.points[original.points.length - 1]);
    // Its mouths are where they were, and as long as RAIL_MOUTH_REACH each.
    const startReach = trimmed.points.filter((point) => point.x === 0 && point.z <= RAIL_MOUTH_REACH);
    expect(length(startReach)).toBeCloseTo(RAIL_MOUTH_REACH, 6);
    expect(trimmed.points.length).toBeLessThan(original.points.length / 2);
    // Straight across the middle: one segment from one reach's end to the other's.
    expect(length(trimmed.points)).toBeLessThan(length(original.points));
  });

  it('leaves a short tunnel, and any line not in a tunnel, as it is', () => {
    const short = rail('subway', { structure: 'tunnel', points: [{ x: 0, z: 0 }, { x: 0, z: RAIL_MOUTH_REACH * 1.5 }] });
    expect(trimTunnelInterior(short)).toBe(short);
    const open = rail('rail', { points: bore().points });
    expect(trimTunnelInterior(open)).toBe(open);
  });
});
