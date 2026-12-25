import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { coatColour, horseCoat, horsePartOf } from '@/game/vehicles/horseCoats';

describe('horse coats', () => {
  it('knows every colour the shipped horse is made of', () => {
    const file = readFileSync('src/assets/models/animals/horse.glb');
    const length = file.readUInt32LE(12);
    const json = JSON.parse(file.subarray(20, 20 + length).toString('utf8')) as {
      meshes: Array<{ primitives: Array<{ attributes: { COLOR_0: number } }> }>;
      accessors: Array<{ bufferView: number; count: number }>;
      bufferViews: Array<{ byteOffset: number }>;
    };
    const { bufferView, count } = json.accessors[json.meshes[0].primitives[0].attributes.COLOR_0];
    const start = 28 + length + json.bufferViews[bufferView].byteOffset;
    for (let i = 0; i < count; i += 1) {
      expect(horsePartOf(file[start + i * 4], file[start + i * 4 + 1], file[start + i * 4 + 2]), `vertex ${i}`).not.toBeNull();
    }
  });

  it('gives a field of horses many coats, and one horse always the same', () => {
    const coats = Array.from({ length: 200 }, (_, seed) => horseCoat(seed * 7919));
    expect(new Set(coats.map((coat) => coat.name)).size).toBeGreaterThan(8);
    expect(new Set(coats.map((coat) => coat.body.map((c) => c.toFixed(2)).join())).size).toBeGreaterThan(100);
    expect(coats.filter((coat) => coat.pinto).length).toBeGreaterThan(15);
    expect(coats.filter((coat) => coat.pinto).length).toBeLessThan(80);
    expect(horseCoat(42)).toEqual(horseCoat(42));
  });

  it('keeps every colour in range, wherever on the horse it is', () => {
    for (let seed = 0; seed < 60; seed += 1) {
      const coat = horseCoat(seed);
      for (const part of ['body', 'hoof', 'muzzle', 'mane', 'blaze', 'eye'] as const) {
        for (const channel of coatColour(coat, part, 0.1, 1.2, seed / 30 - 1, seed % 5 - 1)) {
          expect(channel).toBeGreaterThanOrEqual(0);
          expect(channel).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
