import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CLOUD_GLSL, cloudDrift, cloudLight, cloudNoise } from '@/world/render/clouds';
import { skyState } from '@/world/render/timeOfDay';

const luminance = (color: THREE.Color) => 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;

describe('clouds', () => {
  it('tiles without a seam', () => {
    const size = 64;
    const noise = cloudNoise(size);
    const step = (a: number, b: number) => Math.abs(noise[a] - noise[b]);
    let inside = 0;
    let across = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size - 1; x += 1) inside += step(y * size + x, y * size + x + 1) / (size * (size - 1));
      across += step(y * size + size - 1, y * size) / size;
    }
    expect(across).toBeLessThan(inside * 1.5);
  });

  it('leaves most of the sky clear, and not all of it', () => {
    const noise = cloudNoise(64);
    const covered = noise.filter((value) => value / 255 > 0.6).length / noise.length;
    expect(covered).toBeGreaterThan(0.12);
    expect(covered).toBeLessThan(0.45);
  });

  it('drifts as a function of the clock, wrapped to the tile', () => {
    const late = cloudDrift(40_000, new THREE.Vector4());
    expect(cloudDrift(40_000, new THREE.Vector4(9, 9, 9, 9)).toArray()).toEqual(late.toArray());
    for (const value of late.toArray()) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(cloudDrift(0, new THREE.Vector4()).toArray()).toEqual([0, 0, 0, 0]);
    expect(cloudDrift(10, new THREE.Vector4()).x).toBeGreaterThan(0);
  });

  it('lights them from the key light: brighter than their shade by day, faint at night', () => {
    const noon = cloudLight(skyState(12));
    const night = cloudLight(skyState(0));
    expect(luminance(noon.lit)).toBeGreaterThan(luminance(noon.shade) * 1.8);
    // Against the noon sky they are clouds, not holes in it.
    expect(luminance(noon.shade)).toBeGreaterThan(luminance(skyState(12).zenithColor));
    expect(luminance(night.lit)).toBeLessThan(luminance(noon.lit) * 0.1);
    const dusk = cloudLight(skyState(18));
    expect(dusk.lit.r).toBeGreaterThan(dusk.lit.b * 2);
    expect(noon.direction.length()).toBeCloseTo(1, 6);
    // At night the moon, which is up, rather than the sun under the ground.
    expect(night.direction.y).toBeGreaterThan(0);
  });

  it('is gone at the horizon line, where the dome has to be the plain fog colour', () => {
    expect(CLOUD_GLSL).toContain('float fade = smoothstep(0.025, 0.16, dir.y);');
    expect(CLOUD_GLSL).toContain('if (fade <= 0.0) return sky;');
  });
});
