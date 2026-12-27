import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  canReverseDepth,
  configureWorldOutput,
  WORLD_EXPOSURE,
  WORLD_RENDERER_PARAMS,
  WORLD_SHADOW_MAP_TYPE,
} from '@/world/render/rendererSetup';
import { createWaterMaterial } from '@/world/render/worldMaterials';

/** The handful of renderer fields the setup touches; a real WebGLRenderer needs a GPU. */
function stubRenderer(maxAnisotropy = 8) {
  return {
    outputColorSpace: THREE.LinearSRGBColorSpace as THREE.ColorSpace,
    toneMapping: THREE.NoToneMapping as THREE.ToneMapping,
    toneMappingExposure: 1,
    shadowMap: { type: THREE.BasicShadowMap as THREE.ShadowMapType },
    capabilities: { getMaxAnisotropy: () => maxAnisotropy },
  };
}

describe('world renderer setup', () => {
  it('grades a renderer the way the world was tuned: ACES, sRGB, the world exposure', () => {
    const renderer = stubRenderer();
    configureWorldOutput(renderer);
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(renderer.toneMappingExposure).toBe(WORLD_EXPOSURE);
    expect(renderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
  });

  it('uses PCF shadows, not the deprecated soft variant three remaps with a warning', () => {
    expect(WORLD_SHADOW_MAP_TYPE).toBe(THREE.PCFShadowMap);
  });

  it('leaves the shadow type alone when only the output is configured', () => {
    // The game's shadow type belongs to R3F's reactive `shadows` prop, which re-applies
    // itself on every render; a second writer here would fight it.
    const renderer = stubRenderer();
    configureWorldOutput(renderer);
    expect(renderer.shadowMap.type).toBe(THREE.BasicShadowMap);
    expect(renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
  });

  it('asks for the logarithmic depth buffer every DEPTH_BIAS depends on', () => {
    expect(WORLD_RENDERER_PARAMS.logarithmicDepthBuffer).toBe(true);
    expect(WORLD_RENDERER_PARAMS.antialias).toBe(true);
  });

  it('reverses the depth only with the extension and a half-float target to draw into', () => {
    const context = (...names: string[]) => ({ getExtension: (name: string) => (names.includes(name) ? {} : null) }) as Pick<WebGL2RenderingContext, 'getExtension'>;
    expect(canReverseDepth(context('EXT_clip_control', 'EXT_color_buffer_float'))).toBe(true);
    expect(canReverseDepth(context('EXT_clip_control', 'EXT_color_buffer_half_float'))).toBe(true);
    expect(canReverseDepth(context('EXT_clip_control'))).toBe(false);
    expect(canReverseDepth(context('EXT_color_buffer_float'))).toBe(false);
  });

  it('draws each pixel of water once, however many polygons of it overlap there', () => {
    // A second sheet over the first, at 77% opacity looking down, was a darker patch.
    expect(WORLD_RENDERER_PARAMS.stencil).toBe(true);
    const water = createWaterMaterial(false);
    expect(water.stencilWrite).toBe(true);
    expect(water.stencilFunc).toBe(THREE.NotEqualStencilFunc);
    expect(water.stencilZPass).toBe(THREE.ReplaceStencilOp);
    expect(water.stencilRef).toBe(1);
    water.dispose();
  });

  it('pushes the renderer anisotropy limit onto the world detail maps', () => {
    configureWorldOutput(stubRenderer(4));
    const water = createWaterMaterial(true);
    expect((water.normalMap as THREE.Texture).anisotropy).toBe(4);
    water.dispose();
  });
});
