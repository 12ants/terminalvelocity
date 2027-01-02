import { describe, expect, it } from 'vitest';

import { FACADE_FRAGMENT_SHADER } from '@/world/buildings/buildingFacade';
import {
  fitFinish,
  JOINERY_COLORS,
  packFinish,
  PAINT_COLORS,
  paintUniformColors,
  resolveFacadeFinish,
  SURFACES,
  type FacadeFinish,
} from '@/world/buildings/facadeFinish';
import { ORNAMENT_BITS, ornamentUnit, type OrnamentStyle } from '@/world/buildings/facadeOrnament';
import type { Region } from '@/world/region';

const finishes = (
  style: OrnamentStyle, wallColor: string, region: Region = 'nordic', over: { storeyGrid?: boolean; levels?: number } = {},
) => Array.from({ length: 200 }, (_, index) => resolveFacadeFinish({
  style, family: 'residential', region, wallColor, storeyGrid: true, levels: 5, ...over,
  unit: (key) => ornamentUnit(`house-${index}:${key}`),
}));
const share = (list: FacadeFinish[], test: (finish: FacadeFinish) => boolean) => list.filter(test).length / list.length;

describe('facade finish', () => {
  it('gives the same house the same finish, and a street many', () => {
    const street = finishes('classic', '#C8A35C');
    expect(finishes('classic', '#C8A35C')).toEqual(street);
    expect(new Set(street.map(finish => packFinish(finish, 0))).size).toBeGreaterThan(60);
  });

  it('lays brick only on walls the colour of brick, and boards the wooden houses of the north', () => {
    expect(share(finishes('classic', '#9A5B45'), ({ surface }) => surface === 'brick')).toBeGreaterThan(0.7);
    for (const pale of ['#C8A35C', '#8FA1AB', '#D4CFC2']) {
      expect(share(finishes('classic', pale), ({ surface }) => surface === 'brick')).toBe(0);
    }
    expect(share(finishes('villa', '#853A2D'), ({ surface }) => surface === 'brick')).toBe(0);
    expect(share(finishes('villa', '#853A2D'), ({ surface }) => surface === 'boards')).toBeGreaterThan(0.3);
  });

  it('paints a ground storey only where there are storeys', () => {
    const painted = ({ zone }: FacadeFinish) => zone === 'ground' || zone === 'groundAndTop';
    expect(share(finishes('classic', '#C8A35C'), painted)).toBeGreaterThan(0.3);
    expect(share(finishes('classic', '#C8A35C', 'nordic', { storeyGrid: false }), painted)).toBe(0);
    expect(share(finishes('villa', '#C8A35C', 'nordic', { levels: 1 }), painted)).toBe(0);
  });

  it('stripes a bright wall in its own hue, never in grey', () => {
    const striped = finishes('modern', '#9A5B45').filter(({ zone }) => zone === 'columns' || zone === 'rows');
    expect(striped.length).toBeGreaterThan(50);
    const allowed = new Set(['#C48D6C', '#D5C2A2', '#D2BC8C', '#C69C92', '#A08A66']);
    expect(striped.filter(({ paint }) => !allowed.has(PAINT_COLORS[paint]))).toEqual([]);
  });

  it('hangs shutters in the south, and only where a wall has room beside its windows', () => {
    expect(share(finishes('classic', '#E2DED2', 'nordic'), ({ shutters }) => shutters)).toBe(0);
    const south = finishes('classic', '#E2DED2', 'mediterranean').filter(({ shutters }) => shutters);
    expect(south.length).toBeGreaterThan(90);
    expect(south.every(({ joinery }) => joinery !== null)).toBe(true);

    const modern = finishes('functionalist', '#CDB99A', 'mediterranean');
    expect(modern.some(({ zone }) => zone === 'columns' || zone === 'rows')).toBe(true);
    expect(modern.some(({ zone, shutters }) => shutters && (zone === 'columns' || zone === 'rows'))).toBe(false);

    const wall = (windowSpacingX: number) => ({
      layout: { columns: 4, rows: 4, startX: 1.2 }, profile: { windowWidth: 0.95, windowSpacingX },
    });
    expect(fitFinish(south[0], wall(2), { bits: 0 }).shutters).toBe(true);
    expect(fitFinish(south[0], wall(1.4), { bits: 0 }).shutters).toBe(false);
    expect(fitFinish(south[0], wall(2), { bits: ORNAMENT_BITS.pilasters }).shutters).toBe(false);
  });

  it('packs every choice into its own bits of a float a float32 carries', () => {
    const fullest: FacadeFinish = {
      surface: 'scored', zone: 'rows', paint: PAINT_COLORS.length - 1, joinery: JOINERY_COLORS.length - 1,
      shutters: true, glazing: 'offset', dressing: 'blinds',
    };
    const packed = packFinish(fullest, 3.9);
    expect(Math.fround(packed)).toBe(packed);
    expect(packed & 3).toBe(3);
    expect((packed >> 2) & 7).toBe(SURFACES.indexOf('scored'));
    expect((packed >> 5) & 7).toBe(4);
    expect((packed >> 8) & 15).toBe(PAINT_COLORS.length - 1);
    expect((packed >> 12) & 15).toBe(JOINERY_COLORS.length);
    expect((packed >> 16) & 1).toBe(1);
    expect((packed >> 17) & 3).toBe(3);
    expect((packed >> 19) & 3).toBe(2);
    expect(packFinish(undefined, 2.5)).toBe(2);
  });

  it('hands the shader one palette, as long as it declares', () => {
    expect(FACADE_FRAGMENT_SHADER).toContain(`uniform vec3 uPaint[${paintUniformColors().length}]`);
    expect(FACADE_FRAGMENT_SHADER).toContain('flat varying vec4 vFacadeParams');
  });
});
