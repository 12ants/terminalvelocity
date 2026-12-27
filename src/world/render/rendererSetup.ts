/**
 * The renderer settings the world is authored against: tone mapping, the logarithmic depth
 * buffer every DEPTH_BIAS is tuned under, the shadow type. A renderer built without them
 * draws every colour, sky and night scene brighter and more clipped than in play.
 */
import * as THREE from 'three';

import { enableConservativeDepth } from './depthBias';
import { installCloudShadow } from './cloudShadow';
import { setKtx2Renderer } from './ktx2Textures';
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
 * Constructor parameters for a renderer that draws the world, where it has no reversed depth
 * (createWorldRenderer).
 *
 * The logarithmic depth buffer is not optional there: near 0.1 against far 2500 leaves a
 * standard depth buffer too coarse at distance, so ground, park and road layers fight.
 */
export const WORLD_RENDERER_PARAMS = {
  antialias: true,
  logarithmicDepthBuffer: true,
  // For the water sheets, which draw each pixel once (createWaterMaterial). three no
  // longer asks for one by default.
  stencil: true,
} as const satisfies THREE.WebGLRendererParameters;

/**
 * The game's renderer, on a context of its own making, because which depth buffer it gets has to
 * be known before three is asked for it.
 *
 * A logarithmic depth is written by every fragment shader, so the chip cannot tell that a pixel
 * is hidden until it has worked out its colour. A reversed one (near is 1, far is 0, as a float)
 * is as fine all the way out and is the chip's own, so what stands behind a wall is passed over.
 * It takes EXT_clip_control, and a float depth, which only a render target has: the post pass
 * therefore draws every frame then (postEffects.ts). Anything without the extension keeps the
 * logarithmic one, and the biases in depthBias.ts are written for either.
 */
export function createWorldRenderer(parameters: Omit<THREE.WebGLRendererParameters, 'canvas'> & { canvas: unknown }): THREE.WebGLRenderer {
  const canvas = parameters.canvas as HTMLCanvasElement;
  const { alpha = true, powerPreference = 'high-performance' } = parameters;
  const attributes = { alpha, depth: true, stencil: WORLD_RENDERER_PARAMS.stencil, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference };
  const context = canvas.getContext('webgl2', attributes) as WebGL2RenderingContext | null;
  const reversed = !!context && canReverseDepth(context);
  if (reversed) enableConservativeDepth(context);
  const renderer = new THREE.WebGLRenderer({
    ...WORLD_RENDERER_PARAMS,
    ...parameters,
    canvas,
    // The Antialiasing option is the post pass's, live. A canvas's own samples are fixed
    // when it is made, and would be paid for on every frame drawn through the pass.
    antialias: false,
    logarithmicDepthBuffer: !reversed,
    reversedDepthBuffer: reversed,
    ...(context ? { context } : {}),
  });
  setKtx2Renderer(renderer);
  return renderer;
}

/** Whether the frame can be drawn on a reversed depth: the extension, and the half-float target
 * the post pass needs. */
export function canReverseDepth(context: Pick<WebGL2RenderingContext, 'getExtension'>): boolean {
  return context.getExtension('EXT_clip_control') !== null
    && (context.getExtension('EXT_color_buffer_float') !== null || context.getExtension('EXT_color_buffer_half_float') !== null);
}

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
