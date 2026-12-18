import { describe, expect, it } from 'vitest';
import { wrapAngle } from '@/world/angle';

describe('wrapAngle', () => {
  it('leaves an angle already in (-pi, pi] alone', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(1)).toBeCloseTo(1, 12);
    expect(wrapAngle(-1)).toBeCloseTo(-1, 12);
  });

  it('folds whole turns away', () => {
    expect(wrapAngle(1 + 2 * Math.PI)).toBeCloseTo(1, 12);
    expect(wrapAngle(-1 - 6 * Math.PI)).toBeCloseTo(-1, 12);
  });

  it('takes the shorter way round', () => {
    expect(wrapAngle(1.5 * Math.PI)).toBeCloseTo(-0.5 * Math.PI, 12);
    expect(wrapAngle(-1.5 * Math.PI)).toBeCloseTo(0.5 * Math.PI, 12);
  });
});
