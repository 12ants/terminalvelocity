import { describe, expect, it } from 'vitest';

import { DOOR_PALETTE, doorSwatchIndex, resolveDoorStyle } from '@/world/buildings/doorStyle';
import type { WorldBuilding } from '@/world/types';

const building: WorldBuilding = {
  id: 'door-style',
  height: 12,
  properties: { building: 'apartments' },
  rings: [[
    { x: 0, z: 0 },
    { x: 10, z: 0 },
    { x: 10, z: 8 },
    { x: 0, z: 8 },
  ]],
};

describe('resolveDoorStyle', () => {
  it('uses explicit entrance tags ahead of the facade-family default', () => {
    expect(resolveDoorStyle({
      building,
      family: 'residential',
      entranceTags: { door: 'double' },
      seed: 0.3,
    }).kind).toBe('double');
    expect(resolveDoorStyle({
      building,
      family: 'residential',
      entranceTags: { access: 'private', entrance: 'service' },
      seed: 0.3,
    }).kind).toBe('service');
  });

  it.each([
    ['residential', 'solid'],
    ['store', 'shopfront'],
    ['industrial', 'service'],
  ] as const)('resolves %s facades to a suitable %s door', (family, kind) => {
    expect(resolveDoorStyle({
      building,
      family,
      entranceTags: {},
      seed: 0.1,
    }).kind).toBe(kind);
  });

  it('keeps numeric style values bounded and deterministic', () => {
    const input = {
      building,
      family: 'commercial' as const,
      entranceTags: { entrance: 'main', 'addr:housenumber': '12' },
      seed: 0.67,
    };
    const first = resolveDoorStyle(input);

    expect(resolveDoorStyle(input)).toEqual(first);
    expect(first.frameWidth).toBeGreaterThanOrEqual(0.04);
    expect(first.frameWidth).toBeLessThanOrEqual(0.18);
    expect([1, 2, 4]).toContain(first.panelCount);
    expect(first.glassRatio).toBeGreaterThanOrEqual(0);
    expect(first.glassRatio).toBeLessThanOrEqual(0.9);
    expect(first.color).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('door palette', () => {
  it('locates every resolved door colour in the palette the shader indexes', () => {
    expect(DOOR_PALETTE).toHaveLength(15);
    const families = ['residential', 'store', 'industrial', 'commercial', 'office'] as const;
    const tagSets = [{}, { door: 'double' }, { entrance: 'main' }, { entrance: 'service' }];
    for (const family of families) {
      for (const entranceTags of tagSets) {
        for (const seed of [0.05, 0.5, 0.95]) {
          const style = resolveDoorStyle({ building, family, entranceTags, seed });
          expect(DOOR_PALETTE[doorSwatchIndex(style)]).toBe(style.color);
        }
      }
    }
  });

  it('paints residential doors in more than one colour', () => {
    const swatches = new Set([0.1, 0.5, 0.9].map(seed => doorSwatchIndex(resolveDoorStyle({
      building, family: 'residential', entranceTags: {}, seed,
    }))));
    expect(swatches.size).toBe(3);
  });

  it('reports a colour outside the palette instead of guessing one', () => {
    expect(doorSwatchIndex({ kind: 'solid', color: '#123456' })).toBe(-1);
  });
});
