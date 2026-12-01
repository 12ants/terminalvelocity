import { describe, expect, it } from 'vitest';
import { crtTelevisionSpots, pickCrtSpot, type CrtSpot } from '@/game/crtTelevision/crtTelevisionPlacement';

/** The way the TV's screen points, on the ground plane: its local +z turned by its yaw. */
const screenNormal = (spot: CrtSpot) => ({ x: Math.sin(spot.yaw), z: Math.cos(spot.yaw) });

describe('crtTelevisionSpots', () => {
  it('places the first spot on the passenger side', () => {
    const [first] = crtTelevisionSpots(10, 20, 0);
    expect(first.x).toBeCloseTo(7.7);
    expect(first.z).toBeCloseTo(20.5);
  });

  it('turns the screen back along the car and toward it', () => {
    const [first] = crtTelevisionSpots(10, 20, 0);
    const normal = screenNormal(first);
    expect(normal.z).toBeLessThan(0);
    expect(normal.x).toBeGreaterThan(0);
  });

  it('rotates with the sedan', () => {
    const [first] = crtTelevisionSpots(0, 0, Math.PI / 2);
    expect(first.x).toBeCloseTo(0.5);
    expect(first.z).toBeCloseTo(2.3);
  });

  it("falls back to the driver's side, behind the door", () => {
    const [, fallback] = crtTelevisionSpots(0, 0, 0);
    expect(fallback.x).toBeCloseTo(2.3);
    expect(fallback.z).toBeCloseTo(-1.8);
    const normal = screenNormal(fallback);
    expect(normal.z).toBeLessThan(0);
    expect(normal.x).toBeLessThan(0);
  });
});

describe('pickCrtSpot', () => {
  const spots: CrtSpot[] = [{ x: 1, z: 0, yaw: 0 }, { x: 2, z: 0, yaw: 0 }];

  it('takes the first clear spot', () => {
    expect(pickCrtSpot(spots, (spot) => spot.x === 2)).toBe(spots[1]);
  });

  it('takes the first spot when none is clear', () => {
    expect(pickCrtSpot(spots, () => false)).toBe(spots[0]);
  });
});
