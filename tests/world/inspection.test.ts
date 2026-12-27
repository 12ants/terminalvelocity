import { describe, expect, it } from 'vitest';

import { faceRecordsOf, FaceRecords, sanitizeInspectionProperties } from '@/world/inspection';

describe('sanitizeInspectionProperties', () => {
  it('keeps only primitive values and returns keys in stable order', () => {
    expect(sanitizeInspectionProperties({
      zulu: true,
      nested: { unsafe: true },
      alpha: 3,
      empty: null,
      middle: 'road',
    })).toEqual({ alpha: 3, middle: 'road', zulu: true });
  });

  it('bounds key count, key length, and string length', () => {
    const input = Object.fromEntries(
      Array.from({ length: 18 }, (_, index) => [
        `${String(index).padStart(2, '0')}-${'k'.repeat(60)}`,
        'v'.repeat(180),
      ]),
    );

    const result = sanitizeInspectionProperties(input);

    expect(Object.keys(result)).toHaveLength(16);
    expect(Object.keys(result)[0]).toHaveLength(48);
    expect(Object.values(result)[0]).toHaveLength(160);
    expect(Object.keys(result).at(-1)?.startsWith('15-')).toBe(true);
  });
});

describe('FaceRecords', () => {
  const record = (id: string) => ({ id, category: 'road', title: id, source: 'runtime', properties: {} }) as const;
  const [a, b, c] = [record('a'), record('b'), record('c')];

  it('answers for each face as a record a face did, and for none past the last', () => {
    const faces = new FaceRecords();
    faces.add(a, 3);
    faces.add(b, 0);
    faces.add(b, 1);
    faces.add(c, 2);
    expect(faces.faces).toBe(6);
    expect([-1, 0, 2, 3, 4, 5, 6].map((face) => faces.at(face)?.id)).toEqual([undefined, 'a', 'a', 'b', 'c', 'c', undefined]);
    expect(faces.runOf(1)).toEqual({ start: 0, count: 3 });
    expect(faces.runOf(5)).toEqual({ start: 4, count: 2 });
    expect(faces.runOf(6)).toBeNull();
  });

  it('keeps one run for a record told of twice in a row', () => {
    const faces = new FaceRecords();
    faces.add(a, 2);
    faces.add(a, 2);
    expect(faces.runOf(0)).toEqual({ start: 0, count: 4 });
  });

  it('picks a tile\'s faces, in the tile\'s order', () => {
    const faces = faceRecordsOf([0, 0, 1, 1, 2, 0], [a, b, c]);
    const picked = faces.pick(new Uint32Array([1, 2, 3, 5, 0, 4]));
    expect(Array.from({ length: 6 }, (_face, index) => picked.at(index)!.id)).toEqual(['a', 'b', 'b', 'a', 'a', 'c']);
  });
});
