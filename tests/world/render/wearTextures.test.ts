import { describe, expect, it } from 'vitest';

import { asphaltData } from '@/world/render/wearTextures';

const SIZE = 256;

describe('asphaltData', () => {
  const data = asphaltData();
  const at = (row: number, column: number, channel: number) => data[(((row + SIZE) % SIZE) * SIZE + ((column + SIZE) % SIZE)) * 4 + channel];

  it('meets itself at its edges, so the tile shows no seam', () => {
    for (const channel of [0, 1, 2, 3]) {
      const step = (fromColumn: number) => {
        let sum = 0;
        for (let row = 0; row < SIZE; row += 1) sum += Math.abs(at(row, fromColumn, channel) - at(row, fromColumn + 1, channel));
        return sum / SIZE;
      };
      expect(step(-1), `channel ${channel}`).toBeLessThan(1.6 * Math.max(step(60), step(120), step(180)));
    }
  });

  it('keeps the net of cracks thin: most of it is the pieces between', () => {
    let cracks = 0;
    for (let texel = 0; texel < SIZE * SIZE; texel += 1) if (data[texel * 4 + 1] < 32) cracks += 1;
    expect(cracks / (SIZE * SIZE)).toBeGreaterThan(0.05);
    expect(cracks / (SIZE * SIZE)).toBeLessThan(0.3);
  });
});
