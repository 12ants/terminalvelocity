import { describe, expect, it } from 'vitest';
import { BLACK_SHEET, GREY_TILE, RED_TILE, resolveRoofStyle, roofColorFromTag } from '@/world/buildings/roofStyle';

const building = {
  id: 'roofed', height: 12, properties: {},
  rings: [[{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 4 }, { x: 0, z: 4 }]],
};

describe('roof style', () => {
  it('prefers explicit roof metadata without generating rooftop equipment settings', () => {
    const style = resolveRoofStyle({
      ...building,
      appearance: { roofColor: '#aabbcc', roofMaterial: 'metal', roofShape: 'flat' },
    });
    expect(style.color).toBe('#aabbcc');
    expect(style.roughness).toBeLessThan(0.8);
    expect(style).not.toHaveProperty('equipmentChance');
    expect(style.capLift).toBeGreaterThanOrEqual(0.035);
  });

  it('is stable for the same building', () => {
    expect(resolveRoofStyle(building)).toEqual(resolveRoofStyle(building));
  });
});

describe('pitched roof style', () => {
  const villa = (id: string, appearance?: Parameters<typeof resolveRoofStyle>[0]['appearance']) => ({
    id, height: 5, properties: {}, appearance,
    rings: [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }, { x: 0, z: 8 }]],
  });

  it('paints unmapped pitched roofs in Swedish tile and sheet, mostly red tile', () => {
    const counts = new Map<string, number>();
    // Tile-style ids: FNV over `house-0..N` happens to under-roll the middle band.
    for (let index = 0; index < 600; index += 1) {
      const color = resolveRoofStyle(villa(`maplibre:14/9012/4800:${1000 + index * 7}:0`), 'gabled').color;
      counts.set(color, (counts.get(color) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual([BLACK_SHEET, GREY_TILE, RED_TILE].sort());
    expect(counts.get(RED_TILE)!).toBeGreaterThan(counts.get(BLACK_SHEET)!);
    expect(counts.get(BLACK_SHEET)!).toBeGreaterThan(counts.get(GREY_TILE)!);
  });

  it('keeps flat caps on their own bands', () => {
    for (let index = 0; index < 50; index += 1) {
      expect([RED_TILE, BLACK_SHEET, GREY_TILE]).not.toContain(resolveRoofStyle(villa(`block-${index}`)).color);
    }
  });

  it('follows the mapped roof material, and a mapped colour over everything', () => {
    expect(resolveRoofStyle(villa('sheet', { roofMaterial: 'metal' }), 'hipped').color).toBe(BLACK_SHEET);
    expect(resolveRoofStyle(villa('tiles', { roofMaterial: 'roof_tiles' }), 'gabled').color).toBe(RED_TILE);
    expect(resolveRoofStyle(villa('concrete', { roofMaterial: 'concrete' }), 'gabled').color).toBe(GREY_TILE);
    expect(resolveRoofStyle(villa('painted', { roofColor: '#336699', roofMaterial: 'metal' }), 'gabled').color).toBe('#336699');
  });

  it('turns mapped roof colours into something THREE parses and a roof could be', () => {
    expect(roofColorFromTag('aabbcc')).toBe('#aabbcc');
    expect(roofColorFromTag('abc')).toBe('#abc');
    expect(roofColorFromTag('#aabbcc')).toBe('#aabbcc');
    expect(roofColorFromTag('red')).toBe(RED_TILE);
    expect(roofColorFromTag('brick')).toBe(RED_TILE);
    expect(roofColorFromTag('black')).toBe(BLACK_SHEET);
    expect(roofColorFromTag('slategray')).toBe('slategray');
    expect(resolveRoofStyle(villa('bare-hex', { roofColor: 'aabbcc' })).color).toBe('#aabbcc');
  });
});
