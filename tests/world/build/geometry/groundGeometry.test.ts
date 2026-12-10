import { describe, expect, it } from 'vitest';
import {
  anyPointWithinDrawDistance,
  landuseColor,
  withinDrawDistance,
  groundPlaneGeometry,
  MAX_BUILDING_DRAW_DISTANCE,
  MAX_TERRAIN_DRAW_DISTANCE,
} from '@/world/build/geometry/groundGeometry';
import type { WorldArea } from '@/world/types';

/**
 * groundGeometry.ts was extracted from threeWorld.ts (2026-12-05 decompose plan)
 * with no tests of its own; threeWorld.test.ts exercises it only through a whole
 * streamed snapshot. The swimming_pool landuse colour is current game behaviour
 * (the 2026-12-09 swimming-pools change) worth pinning directly. repave.ts, its
 * neighbour in this folder, is already covered by tests/world/repavePaths.test.ts.
 */

describe('withinDrawDistance', () => {
  it('is inclusive at exactly the cutoff, in both axes', () => {
    expect(withinDrawDistance({ x: 3, z: 4 }, 0, 0, 5)).toBe(true);
    expect(withinDrawDistance({ x: 0, z: 5 }, 0, 0, 5)).toBe(true);
    expect(withinDrawDistance({ x: 3, z: 4.1 }, 0, 0, 5)).toBe(false);
    expect(withinDrawDistance({ x: -3, z: -4 }, 0, 0, 5)).toBe(true);
  });

  it('measures from the anchor, not the origin', () => {
    expect(withinDrawDistance({ x: 103, z: 104 }, 100, 100, 5)).toBe(true);
    expect(withinDrawDistance({ x: 103, z: 104 }, 0, 0, 5)).toBe(false);
  });

  it('keeps the documented draw radii ordered', () => {
    expect(MAX_TERRAIN_DRAW_DISTANCE).toBeGreaterThan(MAX_BUILDING_DRAW_DISTANCE);
  });
});

describe('anyPointWithinDrawDistance', () => {
  it('is true when any point reaches, so spans are not clipped early', () => {
    const span = [{ x: 500, z: 0 }, { x: 0, z: 0 }];
    expect(anyPointWithinDrawDistance(span, 0, 0, 10)).toBe(true);
    expect(anyPointWithinDrawDistance([{ x: 500, z: 0 }], 0, 0, 10)).toBe(false);
    expect(anyPointWithinDrawDistance([], 0, 0, 10)).toBe(false);
  });
});

describe('groundPlaneGeometry', () => {
  it('is segmented finely enough to keep log-depth interpolation sub-pixel', () => {
    const plane = groundPlaneGeometry();
    // 96x96 segments (groundGeometry.ts): 97*97 vertices on a 6km plane.
    expect(plane.getAttribute('position').count).toBe(97 * 97);
    plane.dispose();
  });
});

describe('landuseColor', () => {
  const area = (over: Partial<WorldArea>): WorldArea => ({
    id: 'a1', kind: 'park', rings: [[{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 1, z: 1 }]], ...over,
  });

  it('colours a swimming pool blue (the winter-pools change)', () => {
    const pool = landuseColor(area({ kind: 'swimming_pool' }));
    expect(pool.b).toBeGreaterThan(pool.r);
    expect(pool.b).toBeGreaterThan(pool.g);
  });

  it('prefers an explicit cover over the kind, and falls back for unknown kinds', () => {
    const covered = landuseColor(area({ kind: 'residential', cover: 'forest' }));
    const forest = landuseColor(area({ kind: 'forest' }));
    // Same id, so the same per-polygon drift: cover wins outright.
    expect(covered.getHex()).toBe(forest.getHex());
    const unknown = landuseColor(area({ kind: 'no_such_landuse' }));
    expect(Number.isFinite(unknown.r)).toBe(true);
  });

  it('is deterministic per polygon, with only a small shade drift', () => {
    const a = landuseColor(area({ id: 'forest-7', kind: 'forest' }));
    const b = landuseColor(area({ id: 'forest-7', kind: 'forest' }));
    expect(a.getHex()).toBe(b.getHex());
    const drifted = landuseColor(area({ id: 'forest-8', kind: 'forest' }));
    // Adjacent parcels stay unified: never a wild hue jump.
    expect(Math.abs(a.r - drifted.r)).toBeLessThan(0.1);
    expect(Math.abs(a.g - drifted.g)).toBeLessThan(0.1);
    expect(Math.abs(a.b - drifted.b)).toBeLessThan(0.1);
  });
});
