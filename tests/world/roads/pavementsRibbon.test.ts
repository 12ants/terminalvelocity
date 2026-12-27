import { describe, expect, it } from 'vitest';
import {
  isDriveway,
  pavementWidthFor,
  takesDeckSidewalk,
  takesPavement,
  DRIVEWAY_MAX_WIDTH,
  MAJOR_PAVEMENT_WIDTH,
  NARROW_PAVEMENT_WIDTH,
  PAVEMENT_WIDTH,
} from '@/world/roads/pavements';
import {
  extendRoadEndpoints,
  JOINED_END_EXTENSION,
  ribbonQuadCut,
  roadEndpointExtension,
  roadRibbonFrames,
} from '@/world/roads/roadRibbon';
import type { WorldRoad } from '@/world/types';

/**
 * pavements.ts and roadRibbon.ts decide where a street gets a kerb and how every
 * ribbon that sits on a road's edge (deck walls, railings, the carriageway itself)
 * is framed. roadRibbon.ts's header is explicit that a second, independently derived
 * offset drifts off the pavement at bends — these pin the shared frame.
 */

const road = (over: Partial<WorldRoad>): WorldRoad => ({
  id: 'r', kind: 'residential', width: 7,
  points: [{ x: 0, z: 0 }, { x: 10, z: 0 }],
  ...over,
});

describe('takesPavement', () => {
  it('gives an ordinary street on the ground a pavement', () => {
    expect(takesPavement(road({}))).toBe(true);
    expect(takesDeckSidewalk(road({}))).toBe(true);
  });

  it('withholds it from tunnels, piers, raised layers and one-point ways', () => {
    expect(takesPavement(road({ structure: 'tunnel' }))).toBe(false);
    expect(takesPavement(road({ kind: 'pier' }))).toBe(false);
    expect(takesPavement(road({ layer: 1 }))).toBe(false);
    expect(takesPavement(road({ points: [{ x: 0, z: 0 }] }))).toBe(false);
  });

  it('a bridge gets a deck sidewalk but not a ground pavement', () => {
    const bridge = road({ structure: 'bridge', layer: 2 });
    expect(takesPavement(bridge)).toBe(false);
    expect(takesDeckSidewalk(bridge)).toBe(true);
    // ...but a tunnel has no deck to lay one on.
    expect(takesDeckSidewalk(road({ structure: 'tunnel' }))).toBe(false);
  });

  it('withholds it from paths and highways, which have verges or nothing', () => {
    expect(takesPavement(road({ kind: 'footway' }))).toBe(false);
    expect(takesPavement(road({ kind: 'motorway' }))).toBe(false);
    expect(takesDeckSidewalk(road({ kind: 'motorway' }))).toBe(false);
    expect(takesDeckSidewalk(road({ ramp: true }))).toBe(false);
  });

  it('a narrow service road is a driveway and gets no pavement of its own', () => {
    expect(isDriveway(road({ kind: 'service', width: DRIVEWAY_MAX_WIDTH }))).toBe(true);
    expect(isDriveway(road({ kind: 'service', width: DRIVEWAY_MAX_WIDTH + 0.1 }))).toBe(false);
    expect(isDriveway(road({ kind: 'residential', width: 3 }))).toBe(false);
    expect(takesPavement(road({ kind: 'service', width: 4 }))).toBe(false);
    expect(takesPavement(road({ kind: 'service', width: 8 }))).toBe(true);
  });
});

describe('pavementWidthFor', () => {
  it('sizes by class: major wide, living/service narrow, the rest standard', () => {
    expect(pavementWidthFor(road({ kind: 'primary' }))).toBe(MAJOR_PAVEMENT_WIDTH);
    expect(pavementWidthFor(road({ kind: 'motorway' }))).toBe(MAJOR_PAVEMENT_WIDTH);
    expect(pavementWidthFor(road({ kind: 'living_street' }))).toBe(NARROW_PAVEMENT_WIDTH);
    expect(pavementWidthFor(road({ kind: 'service', width: 8 }))).toBe(NARROW_PAVEMENT_WIDTH);
    expect(pavementWidthFor(road({ kind: 'residential' }))).toBe(PAVEMENT_WIDTH);
    expect(MAJOR_PAVEMENT_WIDTH).toBeGreaterThan(PAVEMENT_WIDTH);
    expect(PAVEMENT_WIDTH).toBeGreaterThan(NARROW_PAVEMENT_WIDTH);
  });
});

describe('roadRibbonFrames', () => {
  it('frames a straight road with unit normals and half-width offsets', () => {
    const frames = roadRibbonFrames([{ x: 0, z: 0 }, { x: 10, z: 0 }], 6);
    expect(frames).toHaveLength(2);
    for (const frame of frames) {
      expect(Math.hypot(frame.normalX, frame.normalZ)).toBeCloseTo(1, 6);
      // Running along +x, the normal is ±z and the offset is half the width.
      expect(Math.hypot(frame.offsetX, frame.offsetZ)).toBeCloseTo(3, 6);
      expect(frame.offsetX).toBeCloseTo(0, 6);
    }
  });

  it('stretches the miter at a bend so the ribbon keeps its width', () => {
    const frames = roadRibbonFrames([{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }], 6);
    const bend = frames[1];
    // Unit bisector direction, but a longer offset than half-width: that stretch is
    // what keeps consecutive segments sharing exact edge vertices through the corner.
    expect(Math.hypot(bend.normalX, bend.normalZ)).toBeCloseTo(1, 6);
    expect(Math.hypot(bend.offsetX, bend.offsetZ)).toBeGreaterThan(3);
    // Endpoints stay unstretched.
    expect(Math.hypot(frames[0].offsetX, frames[0].offsetZ)).toBeCloseTo(3, 6);
    expect(Math.hypot(frames[2].offsetX, frames[2].offsetZ)).toBeCloseTo(3, 6);
  });

  it('does not blow up on a zero-length segment or a hairpin', () => {
    const frames = roadRibbonFrames([{ x: 0, z: 0 }, { x: 0, z: 0 }, { x: -10, z: 0 }], 6);
    for (const frame of frames) {
      expect(Number.isFinite(frame.offsetX)).toBe(true);
      expect(Number.isFinite(frame.offsetZ)).toBe(true);
      // Miter clamped (roadRibbon.ts): offset never exceeds 3× the unstretched one.
      expect(Math.hypot(frame.offsetX, frame.offsetZ)).toBeLessThanOrEqual(9 + 1e-9);
    }
  });
});

describe('ribbonQuadCut', () => {
  it('cuts along the higher diagonal', () => {
    // a–d diagonal higher: [0,3,1, 0,2,3]
    expect(ribbonQuadCut(2, 0, 0, 2)).toEqual([0, 3, 1, 0, 2, 3]);
    // b–c diagonal higher: [0,2,1, 1,2,3]
    expect(ribbonQuadCut(0, 2, 2, 0)).toEqual([0, 2, 1, 1, 2, 3]);
  });

  it('ties go to the a–d cut, deterministically', () => {
    expect(ribbonQuadCut(1, 1, 1, 1)).toEqual([0, 3, 1, 0, 2, 3]);
  });
});

describe('extendRoadEndpoints', () => {
  const straight = [{ x: 0, z: 0 }, { x: 10, z: 0 }];

  it('adds stubs past both ends along the existing tangents, keeping the mapped ends', () => {
    const extended = extendRoadEndpoints(straight, 6);
    expect(extended).toHaveLength(4);
    expect(extended[1]).toEqual(straight[0]);
    expect(extended[2]).toEqual(straight[1]);
    expect(extended[0].x).toBeLessThan(0);
    expect(extended[0].z).toBe(0);
    expect(extended[3].x).toBeGreaterThan(10);
  });

  it('stretches by at least half a metre, and by half the width past that', () => {
    expect(roadEndpointExtension(0.5)).toBe(0.5);
    expect(roadEndpointExtension(10)).toBe(5);
    const extended = extendRoadEndpoints(straight, 10);
    expect(Math.abs(extended[0].x)).toBeCloseTo(5, 6);
  });

  it('joined ends get only the hairline stub, not the full extension', () => {
    const extended = extendRoadEndpoints(straight, 10, { start: true, end: true });
    expect(Math.abs(extended[0].x)).toBeCloseTo(JOINED_END_EXTENSION, 6);
    expect(Math.abs(extended[3].x - 10)).toBeCloseTo(JOINED_END_EXTENSION, 6);
  });

  it('leaves a one-point way alone', () => {
    const one = [{ x: 1, z: 2 }];
    expect(extendRoadEndpoints(one, 6)).toBe(one);
  });
});
