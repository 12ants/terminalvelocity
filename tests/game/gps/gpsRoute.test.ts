import { describe, expect, it } from 'vitest';
import { alongRoute, hasStrayed } from '@/game/gps/gpsRoute';

const L = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }];

describe('alongRoute', () => {
  it('finds the nearest point on the way and what is left of it', () => {
    expect(alongRoute(L, 40, 10)).toEqual({ index: 0, x: 40, z: 0, off: 10, remaining: 160 });
    expect(alongRoute(L, 95, 50)).toMatchObject({ index: 1, x: 100, z: 50, off: 5, remaining: 50 });
    expect(alongRoute(L, 100, 130)).toMatchObject({ off: 30, remaining: 0 });
  });

  it('is nothing without a way, and survives a doubled point', () => {
    expect(alongRoute([{ x: 0, z: 0 }], 0, 0)).toBeNull();
    expect(alongRoute([{ x: 5, z: 0 }, { x: 5, z: 0 }], 5, 3)).toMatchObject({ off: 3, remaining: 0 });
  });
});

describe('hasStrayed', () => {
  it('allows sixty metres, and as far again as the way was off from the start', () => {
    expect(hasStrayed(L, 50, -50, 0)).toBe(false);
    expect(hasStrayed(L, 50, -70, 0)).toBe(true);
    expect(hasStrayed(L, 50, -70, 40)).toBe(false);
  });
});
