import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  fillSkyEnvironment,
  patchSpecularOnlyEnvironment,
  skyEnvironmentHours,
  SKY_ENVIRONMENT_STEP_HOURS,
} from '@/world/render/skyEnvironment';

describe('sky environment', () => {
  /** The chunk as three ships it: importing rendererSetup patches the shared one. */
  async function pristineChunk() {
    const { ShaderChunk } = await import('three/src/renderers/shaders/ShaderChunk.js');
    return ShaderChunk.lights_physical_pars_fragment as string;
  }

  it('removes the environment diffuse term from the installed three.js chunk', async () => {
    // Pinned so a three.js upgrade that rewrites the line fails here rather than lighting
    // every standard material by the sky twice.
    const { chunk, patched } = patchSpecularOnlyEnvironment(await pristineChunk());
    expect(patched).toBe(true);
    expect(chunk).not.toContain('vec3 indirectDiffuse = diffuse * cosineWeightedIrradiance;');
    expect(chunk).toContain('vec3 indirectDiffuse = vec3( 0.0 );');
    // The reflections stay.
    expect(chunk).toContain('vec3 indirectSpecular = radiance * singleScattering;');
  });

  it('is installed into the shared chunk with the renderer setup', async () => {
    await import('@/world/render/rendererSetup');
    expect(THREE.ShaderChunk.lights_physical_pars_fragment).toContain('vec3 indirectDiffuse = vec3( 0.0 );');
  });

  it('reports an unrecognised chunk rather than patching blind', () => {
    expect(patchSpecularOnlyEnvironment('void main() {}')).toEqual({ chunk: 'void main() {}', patched: false });
  });

  it('draws the zenith at the top, the horizon at eye level and the ground below', () => {
    const width = 8;
    const height = 64;
    const data = new Float32Array(width * height * 4);
    const zenith = new THREE.Color(0, 0, 1);
    const horizon = new THREE.Color(1, 0, 0);
    const ground = new THREE.Color(0, 1, 0);
    fillSkyEnvironment(data, width, height, { horizon, zenith, ground });
    const texel = (row: number) => Array.from(data.slice(row * width * 4, row * width * 4 + 3));

    const top = texel(0);
    expect(top[2]).toBeGreaterThan(0.95);
    expect(top[0]).toBeLessThan(0.05);
    // Just above the horizon the eased gradient has already moved off it, as the dome's does.
    const aboveHorizon = texel(height / 2 - 1);
    expect(aboveHorizon[0]).toBeGreaterThan(aboveHorizon[2]);
    const bottom = texel(height - 1);
    expect(bottom[0]).toBeCloseTo(0, 5);
    expect(bottom[1]).toBeGreaterThan(0);
    expect(bottom[1]).toBeLessThan(1);
    // Every column of a row is the same: the sky has no azimuth here.
    expect(Array.from(data.slice(4, 7))).toEqual(texel(0));
  });

  it('rebuilds on a fixed step of the clock, not on how often it is asked', () => {
    expect(skyEnvironmentHours(12.04)).toBeCloseTo(12, 9);
    expect(skyEnvironmentHours(12.06)).toBeCloseTo(12 + SKY_ENVIRONMENT_STEP_HOURS, 9);
    expect(skyEnvironmentHours(23.97)).toBeCloseTo(24, 9);
  });
});
