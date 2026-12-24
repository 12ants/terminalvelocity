import { describe, expect, it } from 'vitest';

import {
  FALU_RED,
  OCHRE,
  pickWallSwatch,
  quarterUnit,
  classifyFacadeArea,
  resolveFacadeColors,
  stableFacadeVariant,
} from '@/world/buildings/facadePalette';

describe('facade palettes', () => {
  it('selects all three variants deterministically without random state', () => {
    const first = stableFacadeVariant('building-a', 'gamla-stan', 'stockholm-dusk');
    expect(stableFacadeVariant('building-a', 'gamla-stan', 'stockholm-dusk')).toBe(first);
    const variants = new Set(
      Array.from({ length: 100 }, (_, index) =>
        stableFacadeVariant(`building-${index}`, 'gamla-stan', 'stockholm-dusk')),
    );
    expect([...variants].sort()).toEqual([0, 1, 2]);
  });

  it('normalizes available place context into the bounded area vocabulary', () => {
    expect(classifyFacadeArea('Gamla Stan', [])).toBe('historic');
    expect(classifyFacadeArea('', ['landuse: industrial'])).toBe('industrial');
    expect(classifyFacadeArea('', ['poi: shopping centre'])).toBe('commercial');
    expect(classifyFacadeArea('', [])).toBe('unknown');
  });

  it('keeps high-contrast colors bounded while varying other schemes', () => {
    const base = resolveFacadeColors('high-contrast', 'office', 1, 'unknown');
    const shifted = resolveFacadeColors('high-contrast', 'office', 2, 'historic');
    expect(base.windowColor).toBe('#FFF59D');
    expect(shifted.wallColor).toMatch(/^#[0-9A-F]{6}$/);
    expect(shifted.doorColor).toBe('#E69F00');
  });

  it('bands unmapped Stockholm wall colours by height', () => {
    const swatches = (height: number) => new Set(Array.from({ length: 200 }, (_, index) =>
      pickWallSwatch(index / 200, height)));
    const houses = swatches(5);
    const blocks = swatches(19);
    const towers = swatches(45);
    expect(houses.has(FALU_RED)).toBe(true);
    // Falu red is a house paint, not a stone-city or tower one.
    expect(blocks.has(FALU_RED)).toBe(false);
    expect(towers.has(FALU_RED)).toBe(false);
    expect(blocks.has(OCHRE)).toBe(true);
    expect(houses.size).toBeGreaterThanOrEqual(5);
    expect(blocks.size).toBeGreaterThanOrEqual(5);
    expect(towers.size).toBeGreaterThanOrEqual(4);
    expect(pickWallSwatch(Number.NaN, Number.NaN)).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('gives a quarter one key colour, and the next quarter its own', () => {
    expect(quarterUnit(10, 10)).toBe(quarterUnit(160, 160));
    // Either side of the origin is another quarter, not the same one mirrored.
    expect(quarterUnit(10, 10)).not.toBe(quarterUnit(-10, 10));
    expect(quarterUnit(Number.NaN, 0)).toBe(0);
    const units = Array.from({ length: 400 }, (_, index) => quarterUnit((index % 20) * 170 + 1, Math.floor(index / 20) * 170 + 1));
    expect(Math.min(...units)).toBeLessThan(0.05);
    expect(Math.max(...units)).toBeGreaterThan(0.95);
    expect(new Set(units).size).toBeGreaterThan(395);
  });

  it('lets the key colour lead its quarter and leaves the city its mix', () => {
    const share = (colors: string[], color: string) => colors.filter((c) => c === color).length / colors.length;
    const street = (quarter: number | null) => Array.from({ length: 400 }, (_, index) =>
      pickWallSwatch(index / 400, 19, 'nordic', quarter));
    // The first swatch of the band, so the lowest roll makes it the key.
    expect(share(street(0), OCHRE)).toBeGreaterThan(share(street(null), OCHRE) * 1.8);
    // Its quarter still has the others: led, not painted all alike.
    expect(new Set(street(0)).size).toBeGreaterThanOrEqual(7);
    const city = Array.from({ length: 100 }, (_, index) => street(index / 100)).flat();
    for (const color of new Set(street(null))) {
      expect(Math.abs(share(city, color) - share(street(null), color))).toBeLessThan(0.08);
    }
  });
});
