/**
 * Depth bias that survives the logarithmic depth buffer.
 *
 * The scene runs with `logarithmicDepthBuffer: true` (see the Canvas in terminalVelocityRuntime),
 * which is what keeps ground, landuse and roads apart at a kilometre with a 0.1m near
 * plane. The catch is that three.js implements it by having *every* fragment shader write
 * `gl_FragDepth`:
 *
 *     gl_FragDepth = log2( vFragDepth ) * logDepthBufFC * 0.5;
 *
 * A shader-written depth replaces the one rasterisation produced — and polygon offset is
 * applied during rasterisation. So `polygonOffset` on any material in this scene does
 * exactly nothing, silently. Every place in this codebase that reached for it to separate
 * two near-coplanar layers (road surfaces, water sheets, the fallback building box, the
 * bus's scruff patches, the inspection highlight) has been getting no separation at all,
 * which is the z-fighting that survived every other fix.
 *
 * The equivalent under a log buffer is to bias `vFragDepth` itself. Because the stored
 * depth is a logarithm, scaling that value by a constant shifts the result by a constant
 * *number of depth-buffer units at every distance* — which is the behaviour polygon offset
 * has to approximate with its slope-scaled term, and here it comes out exactly.
 *
 * The existing `polygonOffset` settings are deliberately left in place alongside these:
 * they are correct and would take over unchanged if the log buffer were ever switched off.
 */
import * as THREE from 'three';

/**
 * Bias values, as a fraction of `vFragDepth`. Positive pulls a surface toward the camera
 * so it wins the depth test against whatever it is coplanar with.
 *
 * The scale: with far = 2500 the stored depth is `log2(1 + w) * 0.0886`, so a relative
 * change `b` moves it by about `0.128 * b`, and one unit of a 24-bit depth buffer is
 * 6e-8. `SURFACE` is therefore worth roughly 100 depth units — far more than the couple
 * of units of numerical noise that makes two coplanar surfaces flicker, and still small
 * enough that nothing visibly floats.
 */
export const DEPTH_BIAS = {
  /** Flat layers stacked on the ground: roads over terrain, water over the ground plane. */
  surface: 5e-5,
  /** A wall over the roof and neighbouring walls it shares an edge with. */
  facade: 2e-5,
  /** Decals that belong *on* a surface — paint, scuffs, the inspection highlight. */
  decal: 1e-4,
  /** Pushes a surface back instead: the plain building box, so anything drawn on the
   * same footprint wins over it. */
  behind: -4e-5,
} as const;

/**
 * How far the surfaces laid on the ground (the road surface, its paint, the sidewalk) are
 * pulled toward the camera, as a fraction of their distance and never by more than `cap`
 * metres.
 *
 * A road has to be on top of the ground it lies on, always. Its mesh is fitted to the
 * ground and lifted clear of it (roads/roadSurfaceMesh.ts), but to a tolerance, and
 * `DEPTH_BIAS.surface` is worth a twentieth of a millimetre at a metre: a road a few
 * millimetres under the shoulder of a bank showed the bank. Seen from a height h, a pull
 * of this fraction is worth that fraction of h in height, 3mm on foot and a centimetre
 * from a chase camera, which is the tolerance and no more: the same height of a tyre's
 * foot or a kerb's is lost under the road, and nobody can see that. The cap is what stops
 * it growing with distance: uncapped, a helicopter saw the road painted a metre up the
 * houses in front of it.
 *
 * Every one of those surfaces takes the same pull, so the order among them is still
 * decided by where they are.
 */
export const GROUND_SURFACE_PULL = { fraction: 0.002, cap: 0.08 } as const;

const VERTEX_HOOK = '#include <logdepthbuf_vertex>';

/**
 * The `logdepthbuf_vertex` include followed by the bias. Guarded on the same define
 * three.js uses, so a build with the log buffer off compiles this away and falls back to
 * the material's own `polygonOffset`.
 */
export function logDepthBiasChunk(bias: number): string {
  return `${VERTEX_HOOK}
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
    vFragDepth *= ${(1 - bias).toFixed(8)};
  #endif`;
}

/** `withLogDepthBias` for a surface laid on the ground: pulled by GROUND_SURFACE_PULL
 * rather than by a fraction alone. `vFragDepth` is one more than the view depth, in metres. */
export function withGroundSurfacePull(vertexShader: string): string {
  if (!vertexShader.includes(VERTEX_HOOK)) {
    throw new Error('withGroundSurfacePull needs a vertex shader that includes logdepthbuf_vertex');
  }
  return vertexShader.replace(VERTEX_HOOK, `${VERTEX_HOOK}
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
    vFragDepth -= min(vFragDepth * ${GROUND_SURFACE_PULL.fraction.toFixed(6)}, ${GROUND_SURFACE_PULL.cap.toFixed(4)});
  #endif`);
}

/**
 * Rewrites a shader source of ours to carry the bias. The source has to already include
 * `logdepthbuf_vertex`; without it there is no depth for the bias to apply to and this
 * would be a silent no-op, so it throws instead.
 */
export function withLogDepthBias(vertexShader: string, bias: number): string {
  if (!vertexShader.includes(VERTEX_HOOK)) {
    throw new Error('withLogDepthBias needs a vertex shader that includes logdepthbuf_vertex');
  }
  return vertexShader.replace(VERTEX_HOOK, logDepthBiasChunk(bias));
}

/**
 * Same thing for a built-in material, whose shader we only get to touch on compile.
 *
 * `customProgramCacheKey` is not optional here: two MeshStandardMaterials that differ
 * only by what `onBeforeCompile` did to them would otherwise share one compiled program,
 * and whichever compiled first would decide the bias for both.
 */
export function applyLogDepthBias<T extends THREE.Material>(material: T, bias: number): T {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = withLogDepthBias(shader.vertexShader, bias);
  };
  material.customProgramCacheKey = () => `logDepthBias:${bias}`;
  return material;
}

/**
 * `applyLogDepthBias` for a material that already has an `onBeforeCompile` of its own (the
 * lamp pools, the surface pattern): chained after it, and its program keyed apart.
 * Landuse lies flush with the ground mesh when the relief is off, so without this the
 * two are coplanar and flicker.
 */
export function withChainedLogDepthBias<T extends THREE.Material>(material: T, bias: number): T {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.vertexShader = withLogDepthBias(shader.vertexShader, bias);
  };
  material.customProgramCacheKey = () => `${key()}|logDepthBias:${bias}`;
  return material;
}
