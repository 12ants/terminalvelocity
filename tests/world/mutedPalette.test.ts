import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { FOLIAGE_MUTING, GROUND_MUTING, muteColor } from '@/world/mutedPalette';

const hsl = (color: THREE.Color) => color.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);

describe('muteColor', () => {
  it('quiets a colour without turning it into another', () => {
    for (const muting of [GROUND_MUTING, FOLIAGE_MUTING]) {
      const before = hsl(new THREE.Color(0x799360));
      const after = hsl(muteColor(new THREE.Color(0x799360), muting));
      expect(after.s).toBeLessThan(before.s * 0.8);
      expect(after.s).toBeGreaterThan(0.03);
      expect(Math.abs(after.h - before.h)).toBeLessThan(0.05);
    }
  });

  it('brings two kinds of ground closer and keeps which is the darker', () => {
    const wood = hsl(muteColor(new THREE.Color(0x587759), GROUND_MUTING)).l;
    const meadow = hsl(muteColor(new THREE.Color(0x829562), GROUND_MUTING)).l;
    const apart = hsl(new THREE.Color(0x829562)).l - hsl(new THREE.Color(0x587759)).l;
    expect(meadow).toBeGreaterThan(wood);
    expect(meadow - wood).toBeLessThan(apart);
  });
});
