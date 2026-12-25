/**
 * The renderer settings the world is authored against: tone mapping, the logarithmic depth
 * buffer every DEPTH_BIAS is tuned under, the shadow type. A renderer built without them
 * draws every colour, sky and night scene brighter and more clipped than in play.
 */
import * as THREE from 'three';

import { installCloudShadow } from './cloudShadow';
import { installMatteShading } from './matteShading';
import { installRetroToneMapping } from './retroLook';
import { installShadowEdgeFade } from './shadowEdgeFade';
import { installBodyLampPools } from './shaderLighting';
import { installUnlitLights } from './unlitLights';
import { installSpecularOnlyEnvironment } from './skyEnvironment';
import { setWorldTextureAnisotropy } from './worldMaterials';

// Part of how the world is drawn, like the grade below, and it has to be in place before
// the renderer compiles its first program, which importing this module sees to.
installShadowEdgeFade();
installUnlitLights();
installCloudShadow();
installBodyLampPools();
installRetroToneMapping();
installSpecularOnlyEnvironment();
installMatteShading();

/** Exposure under ACES. Every palette in timeOfDay and every emissive in the world was
 * tuned looking through this, so it is part of the world's colours, not a preference. */
export const WORLD_EXPOSURE = 1.05;

/**
 * PCFShadowMap — see SHADOW_CONFIG in terminalVelocityRuntime.tsx for why it is not VSM, and why the
 * game hands it to R3F's `shadows` prop rather than setting it here. PCFSoftShadowMap is
 * deprecated in this three.js and silently remapped, with a console warning.
 */
export const WORLD_SHADOW_MAP_TYPE = THREE.PCFShadowMap;

/** Far plane of every camera that draws the world. The sky
 * dome (SKY_RADIUS) and the fog are sized inside it, so it has one owner rather than a
 * literal per camera that could drift below the dome and clip it. */
export const WORLD_CAMERA_FAR = 2_500;

/**
 * Constructor parameters for a renderer that draws the world.
 *
 * The logarithmic depth buffer is not optional: near 0.1 against far 2500 leaves a
 * standard depth buffer too coarse at distance, so ground, park and road layers fight,
 * and every DEPTH_BIAS in depthBias.ts only exists under it.
 */
export const WORLD_RENDERER_PARAMS = {
  antialias: true,
  logarithmicDepthBuffer: true,
  // For the water sheets, which draw each pixel once (createWaterMaterial). three no
  // longer asks for one by default.
  stencil: true,
} as const satisfies THREE.WebGLRendererParameters;

type WorldOutputTarget = Pick<THREE.WebGLRenderer, 'outputColorSpace' | 'toneMapping' | 'toneMappingExposure'> & {
  capabilities: Pick<THREE.WebGLCapabilities, 'getMaxAnisotropy'>;
};

/**
 * The output grade and texture filtering: everything but the shadow map. This is the
 * whole of what the game applies imperatively, because R3F re-applies its own `shadows`
 * prop on every Canvas render and would overwrite a shadow type set here.
 */
export function configureWorldOutput(renderer: WorldOutputTarget): void {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = WORLD_EXPOSURE;
  setWorldTextureAnisotropy(renderer.capabilities.getMaxAnisotropy());
}
