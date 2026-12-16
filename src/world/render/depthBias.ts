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

import { LANDUSE_MAX_LEVEL } from '@/world/terrain/landuseLevels';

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

/** The per-vertex attribute withLanduseDepthOrder reads: a polygon's place in the order
 * landuse is drawn over itself, 0 (under) to 1 (over). */
export const LANDUSE_ORDER_ATTRIBUTE = 'landuseOrder';

/**
 * How far landuse is pulled toward the camera, in metres of `vFragDepth`: `fraction` of the
 * distance up to `cap`, plus `far` of the distance beyond it, scaled by the polygon's order
 * from `floor` (the bottom of the order) to 1 (the top).
 *
 * Metres rather than a fraction alone, as the roads' GROUND_SURFACE_PULL is, because what
 * two flush surfaces drawn from different triangles disagree by is a few tenths of a
 * millimetre of float rounding wherever they are, and a fraction of the distance is worth
 * nothing near the camera: the 100-odd depth units DEPTH_BIAS.surface gave every polygon
 * were a millimetre at 10 m, and the order's share of that between two polygons of nearly
 * one size was under one unit. Here one level of the order (landuseLevels.ts) is about a
 * twelfth of the pull: half a millimetre at 10 m, 2.5 mm at 100 m, 4 mm at a kilometre,
 * dozens of depth units at any distance the landuse is drawn at, and the bottom of the
 * order a quarter of the pull clear of the ground mesh.
 *
 * Always under GROUND_SURFACE_PULL, at every distance to the far plane (2500 m), so a road,
 * a pavement or a platform is still drawn over any landuse, and small enough that what
 * stands on the ground is not visibly cut off by it: 6 mm at 10 m, under 3 cm at 100 m,
 * where a pitch's lines stand 4 cm up (sportsPitches.ts).
 */
export const LANDUSE_PULL = { fraction: 0.0006, cap: 0.025, far: 0.00002, floor: 0.25 } as const;

/** The pull at the top of the order, in metres, for a fragment `depth` metres away: what the
 * shader in withLanduseDepthOrder applies, scaled down by the order. */
export function landusePullAt(depth: number, order = 1): number {
  const v = depth + 1;
  const scale = LANDUSE_PULL.floor + (1 - LANDUSE_PULL.floor) * Math.min(1, Math.max(0, order));
  return (Math.min(v * LANDUSE_PULL.fraction, LANDUSE_PULL.cap) + v * LANDUSE_PULL.far) * scale;
}

/**
 * Landuse pulled by LANDUSE_PULL, chained after the shader hooks its materials already have
 * (lamp pools, surface patterns), each vertex by its polygon's LANDUSE_ORDER_ATTRIBUTE.
 * Landuse lies flush with the ground, and two polygons the map overlaps (a park inside a
 * residential blanket, a wood over a nature reserve) lay at one depth and flickered against
 * each other wherever they met; drawn in an order, one is always over the other, and
 * nothing is lifted.
 */
export function withLanduseDepthOrder<T extends THREE.Material>(material: T): T {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    if (!shader.vertexShader.includes(VERTEX_HOOK)) {
      throw new Error('withLanduseDepthOrder needs a vertex shader that includes logdepthbuf_vertex');
    }
    const { fraction, cap, far, floor } = LANDUSE_PULL;
    shader.vertexShader = `attribute float ${LANDUSE_ORDER_ATTRIBUTE};\n${shader.vertexShader.replace(VERTEX_HOOK, `${VERTEX_HOOK}
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
    vFragDepth -= (min(vFragDepth * ${fraction.toFixed(6)}, ${cap.toFixed(4)}) + vFragDepth * ${far.toFixed(6)})
      * (${floor.toFixed(4)} + ${(1 - floor).toFixed(4)} * ${LANDUSE_ORDER_ATTRIBUTE});
  #endif`)}`;
  };
  material.customProgramCacheKey = () => `${key()}|landuseOrder`;
  return material;
}

/**
 * A landuse polygon's place in the draw order, 0 to 1: its level (landuseLevels.ts, the
 * smaller over the larger where two overlap), and within a level by the log of its area
 * from 10 m² to 10 km² with a hash of its id in the last thousandth, which only
 * separates (a little) two polygons whose overlap the levels missed.
 */
export function landuseOrder(level: number, area: number, id: string): number {
  let hash = 2166136261;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const byArea = Math.min(1, Math.max(0, (7 - Math.log10(Math.max(area, 1))) / 6));
  const within = Math.min(1, byArea * 0.999 + ((hash >>> 0) / 4294967296) * 0.001);
  const steps = LANDUSE_MAX_LEVEL + 1;
  return (Math.min(LANDUSE_MAX_LEVEL, Math.max(0, Math.floor(level))) + within * 0.9) / steps;
}
