import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { patchShadowEdgeFade, SHADOW_EDGE_FADE_SITES } from '@/world/render/shadowEdgeFade';

const SHADOW_RETURN = 'return mix( 1.0, shadow, shadowIntensity );';

describe('shadow edge fade', () => {
  /** The chunk as three ships it: importing rendererSetup patches the shared one. */
  async function pristineChunk() {
    const { ShaderChunk } = await import('three/src/renderers/shaders/ShaderChunk.js');
    return ShaderChunk.shadowmap_pars_fragment as string;
  }

  it('fades every directional and spot shadow variant in the installed three.js', async () => {
    // Pinned so a three.js upgrade that reshapes the chunk fails here, not on screen.
    const original = await pristineChunk();
    const { chunk, patched } = patchShadowEdgeFade(original);
    expect(patched).toBe(SHADOW_EDGE_FADE_SITES);
    expect(chunk.match(/smoothstep\( 0\.0, 0\.10, min\( shadowEdge\.x, shadowEdge\.y \) \)/g)?.length)
      .toBe(SHADOW_EDGE_FADE_SITES);
  });

  it('leaves the point-light cube shadows alone', async () => {
    // Their shadowCoord is a light-to-fragment vector, not a map coordinate.
    const original = await pristineChunk();
    const { chunk } = patchShadowEdgeFade(original);
    const pointStart = chunk.indexOf('float getPointShadow(');
    expect(pointStart).toBeGreaterThan(0);
    const pointPart = chunk.slice(pointStart);
    expect(pointPart).not.toContain('shadowEdge');
    expect(pointPart).toContain(SHADOW_RETURN);
    expect(chunk.slice(0, pointStart)).not.toContain(SHADOW_RETURN);
  });

  it('is installed into the shared chunk before anything that draws the world compiles', async () => {
    await import('@/world/render/rendererSetup');
    expect(THREE.ShaderChunk.shadowmap_pars_fragment).toContain('shadowEdge');
    // The facades and roads reach the same code through getShadowMask.
    expect(THREE.ShaderChunk.shadowmask_pars_fragment).toContain('getShadow(');
  });

  it('reports finding nothing in a chunk that has no getShadow', () => {
    expect(patchShadowEdgeFade('void main() {}')).toEqual({ chunk: 'void main() {}', patched: 0 });
  });
});
