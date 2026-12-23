import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { acesFilmic, createSkyFog } from '@/world/render/skyFog';

/** Three's shader, read as arithmetic: the port has to follow it if an upgrade changes it. */
function shaderConstants(): number[] {
  const source = THREE.ShaderChunk.tonemapping_pars_fragment;
  const from = source.indexOf('vec3 RRTAndODTFit');
  const body = source.slice(from, source.indexOf('return saturate( color );', from)).replace(/\/\/.*$/gm, '');
  return (body.match(/\d+\.\d+/g) ?? []).map(Number);
}

describe('the haze', () => {
  it('is handed to the screen graded as the sky is, and to a linear target as it is', () => {
    const fog = createSkyFog(0x91aeb7, 0.002, 1.05);
    const linear = { r: 0, g: 0, b: 0 };
    fog.color.getRGB(linear, THREE.LinearSRGBColorSpace);
    expect(linear).toEqual({ r: fog.color.r, g: fog.color.g, b: fog.color.b });

    const screen = { r: 0, g: 0, b: 0 };
    fog.color.getRGB(screen, THREE.SRGBColorSpace);
    const graded = acesFilmic(new THREE.Color(), fog.color.r, fog.color.g, fog.color.b, 1.05).convertLinearToSRGB();
    expect(screen.r).toBeCloseTo(graded.r, 6);
    expect(screen.g).toBeCloseTo(graded.g, 6);
    expect(screen.b).toBeCloseTo(graded.b, 6);
  });

  it('follows a colour copied into it, as each hour is', () => {
    const fog = createSkyFog(0xffffff, 0.002, 1);
    fog.color.copy(new THREE.Color(0x000000));
    const screen = { r: 1, g: 1, b: 1 };
    fog.color.getRGB(screen, THREE.SRGBColorSpace);
    expect(Math.max(screen.r, screen.g, screen.b)).toBeLessThan(0.02);
  });

  it('grades with the numbers of three\'s own ACES', () => {
    expect(shaderConstants()).toEqual([
      0.0245786, 0.000090537, 0.983729, 0.432951, 0.238081,
      0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777,
      1.60475, 0.10208, 0.00327, 0.53108, 1.10813, 0.07276, 0.07367, 0.00605, 1.07602,
      0.6,
    ]);
    // A mid grey, worked by hand from them.
    expect(acesFilmic(new THREE.Color(), 0.18, 0.18, 0.18, 0.6).r).toBeCloseTo(0.1055, 2);
  });

  it('is mixed in by every shader after its own encoding, never before', () => {
    const sources = readdirSync('src/world', { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts'))
      .map((file) => ({ file, source: readFileSync(join('src/world', file), 'utf8') }))
      .filter(({ source }) => /uniform vec3 fogColor/.test(source));
    expect(sources.length).toBeGreaterThan(3);
    for (const { file, source } of sources) {
      for (const match of source.matchAll(/mix\([^;]*fogColor/g)) {
        const before = source.slice(0, match.index);
        const encoded = before.lastIndexOf('#include <colorspace_fragment>');
        expect(encoded, file).toBeGreaterThan(before.lastIndexOf('void main()'));
      }
    }
  });
});
