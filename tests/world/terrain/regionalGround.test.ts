import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';

import { landuseColor } from '@/world/build/geometry/groundGeometry';
import { GROUND_MUTING, muteColor } from '@/world/mutedPalette';
import { setWorldRegion, type Region } from '@/world/region';
import { groundToneFor } from '@/world/terrain/groundTone';
import { groundPattern, surfacePatternFor, surfaceUniforms } from '@/world/terrain/surfacePattern';
import type { WorldArea } from '@/world/types';

afterEach(() => setWorldRegion('nordic'));

const area = (kind: string, cover?: string) => ({ id: 'a', kind, cover, rings: [] }) as unknown as WorldArea;
/** Over 0 where a colour is greener than it is red. */
const greenness = (color: THREE.Color) => {
  const { r, g } = color.getRGB({ r: 0, g: 0, b: 0 } as THREE.RGB, THREE.SRGBColorSpace);
  return g - r;
};
const inRegion = <T>(region: Region, read: () => T): T => {
  setWorldRegion(region);
  return read();
};

describe('regional ground', () => {
  it('has its own palette in the north, muted and nothing else', () => {
    const muted = (hex: number) => muteColor(new THREE.Color(hex), GROUND_MUTING).getHex();
    expect(groundToneFor(0, new THREE.Color()).getHex()).toBe(muted(0x7f8d63));
    expect(groundToneFor(1, new THREE.Color()).getHex()).toBe(muted(0x7a7b77));
    expect(surfaceUniforms(groundPattern()).uSurfaceLawnColor.value.getHex()).toBe(muted(0x788d58));
    expect(surfacePatternFor('meadow').tufts?.density).toBe(1);
  });

  it('is sand in the desert, and green only where it is watered', () => {
    const bare = inRegion('desert', () => groundToneFor(0, new THREE.Color()));
    expect(greenness(bare)).toBeLessThan(-0.03);
    for (const kind of ['scrub', 'residential', 'meadow']) expect(greenness(landuseColor(area(kind)))).toBeLessThan(0);
    for (const kind of ['park', 'farmland']) expect(greenness(landuseColor(area(kind)))).toBeGreaterThan(0);
    expect(groundPattern().lawn).toBeLessThan(0.1);
    expect(surfacePatternFor('meadow').tufts!.density).toBeLessThan(0.2);
    expect(surfacePatternFor('park').tufts!.density).toBe(0.9);
  });

  it('is greener in the tropics and drier by the Mediterranean than in the north', () => {
    const at = (region: Region) => inRegion(region, () => greenness(groundToneFor(0, new THREE.Color())));
    expect(at('tropical')).toBeGreaterThan(at('nordic'));
    expect(at('mediterranean')).toBeLessThan(at('nordic'));
  });

  it('leaves pools and glaciers alone, and reads an unknown cover as its kind', () => {
    const pool = landuseColor(area('swimming_pool')).getHex();
    const north = landuseColor(area('park', 'nonsense')).getHex();
    setWorldRegion('desert');
    expect(landuseColor(area('swimming_pool')).getHex()).toBe(pool);
    expect(landuseColor(area('park', 'nonsense')).getHex()).toBe(landuseColor(area('park')).getHex());
    expect(landuseColor(area('park')).getHex()).not.toBe(north);
  });

  it('gives a kind the same pattern each time, since drawing groups polygons by it', () => {
    setWorldRegion('desert');
    expect(surfacePatternFor('meadow')).toBe(surfacePatternFor('grassland'));
    expect(groundPattern()).toBe(groundPattern());
  });
});
