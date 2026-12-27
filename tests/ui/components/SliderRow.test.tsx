import { describe, expect, it } from 'vitest';

import { positionOf, valueAt } from '@/ui/components/SliderRow';

describe('a slider with what is normal in its middle', () => {
  const bounds = { min: 0.1, max: 10, step: 0.05 };

  it('reaches both ends, and comes back to exactly what is normal', () => {
    expect([0, 100, 200].map((position) => valueAt(position, bounds, 1))).toEqual([0.1, 1, 10]);
    expect([0, 100, 200].map((position) => valueAt(position, { min: 50, max: 1300, step: 10 }, 320))).toEqual([50, 320, 1300]);
  });

  it('never goes back as it is dragged on, and stays about where it was put', () => {
    let before = 0;
    for (let position = 0; position <= 200; position += 1) {
      const value = valueAt(position, bounds, 1);
      expect(value).toBeGreaterThanOrEqual(before);
      before = value;
      if (Math.abs(position - 100) > 12) expect(Math.abs(positionOf(value, bounds, 1) - position)).toBeLessThanOrEqual(3);
    }
  });
});
