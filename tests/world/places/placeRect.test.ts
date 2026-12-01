import { describe, expect, it } from 'vitest';
import {
  polylineHitsRect, rectContains, rectCorners, rectFront, rectHitsRing, rectToLocal, rectToWorld, rectsOverlap,
  segmentHitsRect, turnRect,
} from '@/world/places/placeRect';
import type { PlaceRect } from '@/world/types';

const rect: PlaceRect = { center: { x: 10, z: -5 }, angle: Math.PI / 6, halfWidth: 4, halfDepth: 2 };

describe('placeRect', () => {
  it('goes to the world and back', () => {
    const world = rectToWorld(rect, 1.5, -0.7);
    const local = rectToLocal(rect, world.x, world.z);
    expect(local.x).toBeCloseTo(1.5, 9);
    expect(local.z).toBeCloseTo(-0.7, 9);
  });

  it('has the axes a THREE object turned by -angle has', () => {
    // Local +x along (cos, sin), local +z along (-sin, cos): the front.
    const front = rectFront(rect);
    expect(front.x).toBeCloseTo(-Math.sin(rect.angle), 9);
    expect(front.z).toBeCloseTo(Math.cos(rect.angle), 9);
    const ahead = rectToWorld(rect, 0, 1);
    expect(ahead.x - rect.center.x).toBeCloseTo(front.x, 9);
  });

  it('turns a quarter, swapping its sides, and stays the same ground', () => {
    const turned = turnRect(rect, 1);
    expect(turned.halfWidth).toBe(rect.halfDepth);
    expect(turned.halfDepth).toBe(rect.halfWidth);
    for (const corner of rectCorners(turned)) expect(rectContains(rect, corner.x, corner.z, 1e-6)).toBe(true);
    expect(turnRect(rect, 4)).toEqual(rect);
  });

  it('knows a segment through it, past it, and inside it', () => {
    const through = [rectToWorld(rect, -10, 0), rectToWorld(rect, 10, 0)] as const;
    const past = [rectToWorld(rect, -10, 3), rectToWorld(rect, 10, 3)] as const;
    const inside = [rectToWorld(rect, -1, 0), rectToWorld(rect, 1, 0)] as const;
    expect(segmentHitsRect(through[0], through[1], rect)).toBe(true);
    expect(segmentHitsRect(past[0], past[1], rect)).toBe(false);
    expect(segmentHitsRect(past[0], past[1], rect, 1.5)).toBe(true);
    expect(segmentHitsRect(inside[0], inside[1], rect)).toBe(true);
    expect(polylineHitsRect([past[0], past[1]], rect)).toBe(false);
    expect(polylineHitsRect([past[0], past[1], inside[1]], rect)).toBe(true);
  });

  it('knows a ring overlapping it, holding it, and clear of it', () => {
    const square = (cx: number, cz: number, half: number) => [
      { x: cx - half, z: cz - half }, { x: cx + half, z: cz - half }, { x: cx + half, z: cz + half }, { x: cx - half, z: cz + half },
    ];
    expect(rectHitsRing(rect, square(10, -5, 50))).toBe(true);
    expect(rectHitsRing(rect, square(14, -3, 1))).toBe(true);
    expect(rectHitsRing(rect, square(40, 40, 3))).toBe(false);
  });

  it('knows two rectangles overlapping by their separating axes', () => {
    const beside = { ...rect, center: rectToWorld(rect, 9, 0) };
    expect(rectsOverlap(rect, beside)).toBe(false);
    expect(rectsOverlap(rect, beside, 0.6)).toBe(true);
    expect(rectsOverlap(rect, { ...rect, angle: rect.angle + 1 })).toBe(true);
  });
});
