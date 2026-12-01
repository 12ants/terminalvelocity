import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { parsedColor } from '@/world/render/parsedColor';

describe('parsedColor', () => {
  it('parses a colour string once and hands back the same colour after', () => {
    const first = parsedColor('#a35c2e');
    expect(parsedColor('#a35c2e')).toBe(first);
    expect(first.equals(new THREE.Color('#a35c2e'))).toBe(true);
  });

  it('keeps distinct strings distinct', () => {
    expect(parsedColor('#000000').equals(parsedColor('#ffffff'))).toBe(false);
  });
});
