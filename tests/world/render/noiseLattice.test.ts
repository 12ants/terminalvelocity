import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { LATTICE_CELLS, NOISE_LATTICE_GLSL, noiseLatticeData, noiseLatticeUniform } from '@/world/render/noiseLattice';
import { withRoofPattern } from '@/world/render/roofPattern';
import { createLampLightUniforms, withLampPools } from '@/world/render/shaderLighting';
import { WET_PARS_GLSL } from '@/world/render/wetness';
import { withPavingPattern } from '@/world/roads/pavements';
import { getOrCreateRoadMaterial, ROAD_FRAGMENT_SHADER } from '@/world/roads/roadStyle';

const compiled = (material: THREE.Material) => {
  const { lambert } = THREE.ShaderLib;
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: lambert.vertexShader, fragmentShader: lambert.fragmentShader };
  material.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader;
};

describe('the noise lattice', () => {
  const data = noiseLatticeData();

  it('is an even spread, and the same every time', () => {
    expect(data).toHaveLength(LATTICE_CELLS ** 2);
    expect(noiseLatticeData()).toEqual(data);
    const counts = new Array<number>(16).fill(0);
    for (const value of data) counts[value >> 4] += 1;
    for (const count of counts) expect(count / data.length).toBeCloseTo(1 / 16, 2);
  });

  // What the roads' first hash did: its patterns began again after ten cells.
  it('does not repeat within itself', () => {
    for (let step = 1; step <= 64; step += 1) {
      for (const stride of [step, step * LATTICE_CELLS]) {
        let sum = 0;
        for (let at = 0; at < data.length; at += 1) sum += (data[at] / 255 - 0.5) * (data[(at + stride) % data.length] / 255 - 0.5);
        expect(Math.abs((sum / data.length) * 12)).toBeLessThan(0.02);
      }
    }
  });

  // The first hash ran out of a float's digits kilometres out, and the grain came out as stripes.
  it('still has a place within the cell 10 km from the origin, at the finest grain', () => {
    const f = Math.fround;
    const places = new Set<number>();
    for (let step = 0; step < 200; step += 1) {
      const p = f(f(10_000 + step * 0.0015) * 13);
      places.add(f(p - Math.floor(p)));
    }
    expect(places.size).toBeGreaterThan(50);
  });

  it('wraps in the shader where the texture does, and is filtered without mip levels', () => {
    expect(Math.log2(LATTICE_CELLS) % 1).toBe(0);
    expect(NOISE_LATTICE_GLSL).toContain(`mod(cell, ${LATTICE_CELLS}.0)`);
    expect(NOISE_LATTICE_GLSL).toContain(`& ${LATTICE_CELLS - 1}`);
    const texture = noiseLatticeUniform().value;
    expect([texture.wrapS, texture.wrapT, texture.magFilter, texture.minFilter])
      .toEqual([THREE.RepeatWrapping, THREE.RepeatWrapping, THREE.LinearFilter, THREE.LinearFilter]);
  });

  it('is one texture for everything that reads it, never a copy', () => {
    const shared = noiseLatticeUniform();
    expect(getOrCreateRoadMaterial('residential', new Map()).uniforms.uNoiseLattice).toBe(shared);
    const ground = withLampPools(new THREE.MeshLambertMaterial(), createLampLightUniforms());
    expect(compiled(ground).uniforms.uNoiseLattice).toBe(shared);
    expect(compiled(withPavingPattern(ground)).uniforms.uNoiseLattice).toBe(shared);
    expect(compiled(withRoofPattern(new THREE.MeshStandardMaterial(), 'tile')).uniforms.uNoiseLattice).toBe(shared);
  });

  it('may be brought twice, by the wet ground and by what lies on it', () => {
    expect(WET_PARS_GLSL).toContain(NOISE_LATTICE_GLSL);
    expect(ROAD_FRAGMENT_SHADER.split(NOISE_LATTICE_GLSL)).toHaveLength(3);
    expect(NOISE_LATTICE_GLSL.trim()).toMatch(/^#ifndef NOISE_LATTICE\s+#define NOISE_LATTICE[\s\S]*#endif$/);
  });
});
