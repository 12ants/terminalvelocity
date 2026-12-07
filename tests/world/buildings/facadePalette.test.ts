import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  FACADE_PALETTES,
  FALU_RED,
  OCHRE,
  pickStockholmWallSwatch,
  plinthColorForWall,
  classifyFacadeArea,
  resolveFacadeColors,
  stableFacadeVariant,
} from '@/world/buildings/facadePalette';

describe('facade palettes', () => {
  it('contains the exact eight planned colors for all four schemes', () => {
    expect(FACADE_PALETTES).toEqual({
      'stockholm-dusk': {
        residential: '#6F655D', commercial: '#755C55', office: '#566473', store: '#8B4A3D',
        industrial: '#665B50', litWindow: '#FFD98A', doorAccent: '#9A603F', pavement: '#77736C',
      },
      'nordic-day': {
        residential: '#D8D3C8', commercial: '#C9B8A5', office: '#A9BBC8', store: '#D9855F',
        industrial: '#B6B1A7', litWindow: '#FFF2C2', doorAccent: '#76523C', pavement: '#C8C5BD',
      },
      'night-noir': {
        residential: '#2B2E33', commercial: '#342F32', office: '#202A35', store: '#4A2A28',
        industrial: '#35312D', litWindow: '#D7E8FF', doorAccent: '#7A5848', pavement: '#414349',
      },
      'high-contrast': {
        residential: '#737373', commercial: '#806A54', office: '#3F607A', store: '#B5502E',
        industrial: '#6B624D', litWindow: '#FFF59D', doorAccent: '#E69F00', pavement: '#B5B5B5',
      },
    });
  });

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
      pickStockholmWallSwatch(index / 200, height)));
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
    expect(pickStockholmWallSwatch(Number.NaN, Number.NaN)).toMatch(/^#[0-9A-F]{6}$/);
  });

  it('keeps plinth colours softly grounded without stark contrast on light or dark walls', () => {
    const paleWall = new THREE.Color('#D0C6AC');
    const palePlinth = plinthColorForWall(paleWall);
    // Slightly darker than the pale wall, but never crushed into a dark grey stripe.
    expect(palePlinth.r).toBeLessThan(paleWall.r);
    expect(palePlinth.r).toBeGreaterThan(paleWall.r * 0.65);

    const darkWall = new THREE.Color('#1f2530');
    const darkPlinth = plinthColorForWall(darkWall);
    // Never brightens a dark facade into a lighter grey skirt.
    expect(darkPlinth.r).toBeLessThanOrEqual(darkWall.r);
    expect(darkPlinth.g).toBeLessThanOrEqual(darkWall.g);
    expect(darkPlinth.b).toBeLessThanOrEqual(darkWall.b);
  });
});
