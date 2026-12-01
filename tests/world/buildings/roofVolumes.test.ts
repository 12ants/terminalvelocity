import { describe, expect, it } from 'vitest';
import { raycastRoofVolume, roofSurfaceHeight, roofVolumeFor } from '@/world/buildings/roofVolumes';
import type { WorldBuilding } from '@/world/types';

/** A 10m by 8m gabled house 5m to the eaves, centred on the origin: the ridge runs along x,
 * 0.15 + 2.88m over the wall top. */
const house = (properties: Record<string, string> = { 'roof:shape': 'gabled' }, height = 5): WorldBuilding => ({
  id: 'house',
  height,
  rings: [[{ x: -5, z: -4 }, { x: 5, z: -4 }, { x: 5, z: 4 }, { x: -5, z: 4 }]],
  properties,
});

const RIDGE_OVER_WALLS = 0.15 + 0.36 * 8;

describe('roofVolumeFor', () => {
  it('stands the roof on the wall top, ridge along the long side, as it is drawn', () => {
    const volume = roofVolumeFor(house(), 0)!;
    expect(volume.baseY).toBe(5);
    expect(volume.height).toBeCloseTo(RIDGE_OVER_WALLS, 6);
    expect(Math.abs(volume.alongX)).toBeCloseTo(1, 6);
    expect([volume.halfLong, volume.halfSpan]).toEqual([5, 4]);
    // On ground that is not at zero, carried with it.
    expect(roofVolumeFor(house(), 2)!.baseY).toBe(7);
  });

  it('has none for a flat roof, whose collider top already is the roof', () => {
    expect(roofVolumeFor(house({ 'roof:shape': 'flat' }), 0)).toBeNull();
    expect(roofVolumeFor(house({}, 20), 0)).toBeNull();
  });
});

describe('raycastRoofVolume', () => {
  const volume = roofVolumeFor(house(), 0)!;
  const ray = (origin: [number, number, number], direction: [number, number, number], max = 100) => {
    const length = Math.hypot(...direction);
    return raycastRoofVolume(
      volume,
      { x: origin[0], y: origin[1], z: origin[2] },
      { x: direction[0] / length, y: direction[1] / length, z: direction[2] / length },
      max,
    );
  };

  it('stops a sightline over the eaves that runs into the ridge', () => {
    // 2m over the wall top, along the ridge: the gable end is where it enters.
    expect(ray([-20, 7, 0], [1, 0, 0])!).toBeCloseTo(15, 6);
    // Across the span at the same height: the slope is where it enters.
    expect(ray([0, 7, -20], [0, 0, 1])!).toBeCloseTo(20 - 4 * (1 - 2 / RIDGE_OVER_WALLS), 6);
    // Down from overhead, onto the ridge.
    expect(ray([0, 20, 0], [0, -1, 0])!).toBeCloseTo(20 - 5 - RIDGE_OVER_WALLS, 6);
  });

  it('lets a sightline pass over the slope near the eaves, where a box would have stopped it', () => {
    expect(ray([-20, 7, 3.5], [1, 0, 0])).toBeNull();
  });

  it('leaves the walls to the colliders, and stops short of a roof beyond the subject', () => {
    expect(ray([-20, 4.5, 0], [1, 0, 0])).toBeNull();
    expect(ray([-20, 7, 0], [1, 0, 0], 10)).toBeNull();
    expect(ray([-20, 7, 0], [-1, 0, 0])).toBeNull();
  });

  it('answers zero from inside the roof', () => {
    expect(ray([0, 6, 0], [1, 0, 0])).toBe(0);
  });
});

describe('roofSurfaceHeight', () => {
  const volume = roofVolumeFor(house(), 0)!;

  it('rises from the wall top at the eaves to the ridge along the middle', () => {
    // The ridge runs along x; the span is across z, 4m either side.
    expect(roofSurfaceHeight(volume, 0, 0)!).toBeCloseTo(5 + RIDGE_OVER_WALLS, 9);
    expect(roofSurfaceHeight(volume, 3, 2)!).toBeCloseTo(5 + RIDGE_OVER_WALLS / 2, 9);
    expect(roofSurfaceHeight(volume, -4.9, -4)!).toBeCloseTo(5, 9);
  });

  it('has nothing to stand on off the roof', () => {
    expect(roofSurfaceHeight(volume, 0, 4.1)).toBeNull();
    expect(roofSurfaceHeight(volume, 5.1, 0)).toBeNull();
  });
});

