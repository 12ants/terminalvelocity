/**
 * Depth bias that survives the logarithmic depth buffer.
 *
 * The scene runs with a logarithmic depth buffer where it cannot have a reversed one
 * (createWorldRenderer),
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
 * Where the depth is reversed instead (createWorldRenderer) it is the near plane over the
 * distance, and the same biases are a share of it: in the vertex shader on `gl_Position.z`,
 * which leaves the chip its early test, and in the fragment shader where the pull has a cap.
 * `polygonOffset` works there, so keep it off anything that lies on the ground: its slope
 * term has no cap, and some drivers add it to `gl_FragCoord.z` before the shader reads it, so
 * it came on top of the pulls below too, and roads near the horizon were drawn over walls
 * half as far away.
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

/**
 * What is added to those pulls, in pixels: how far the surface's own depth moves across that
 * many pixels of the screen (`fwidth`), the slope-scaled half of a polygon offset.
 *
 * The rasteriser snaps a triangle's corners to a fraction of a pixel (a sixteenth at worst,
 * the least WebGL allows), so two triangles of one plane disagree about its depth by up to a
 * sixteenth of what it moves across a pixel. Looking down that is nothing. Along the ground
 * from eye height a pixel is 13 cm of depth at 10 m and 13 m at 100 m on a 360-line screen,
 * and the millimetres above were lost in it: whole triangles of landuse went in and out of
 * the ground under them as the camera moved, worst at the low resolutions a phone draws at.
 *
 * `under` is the bottom of the landuse order over the ground mesh and `landuse` its top, a
 * level being a ninth of a pixel or so; `surface` is what is laid over any of it. What it
 * costs is that much of a pixel of whatever stands on the ground, at its foot.
 *
 * It is taken in one over the distance, which is what moves evenly across the screen: there
 * it is a shift of the surface by so many pixels and nothing else. Taken in metres it ran
 * away toward the horizon, where the next pixel is hundreds of metres nearer, and hazy ground
 * half a kilometre off came down in front of the houses: a broken pale line along eye level.
 *
 * `SLOPE_PULL_SHARE` caps the shift, a pixel of it, as a share of one over the distance. A
 * surface seen all but edge on (the top of a rise) comes right up to the eye within a pixel,
 * and the edges of a triangle have derivatives of points outside it, which can be anything.
 * So no wall loses to ground more than a sixth further off than it is. The cap goes with the
 * pixels, so the order still holds where it is reached.
 */
export const SLOPE_PULL_PIXELS = { under: 0.1, landuse: 1, surface: 1.15 } as const;
export const SLOPE_PULL_SHARE = 0.15;

/** What the shader in pulledFragmentDepth takes off a depth whose neighbouring pixel is
 * `slope` metres off, for a surface pulled by `pixels` of that. */
export function slopePullAt(depth: number, slope: number, pixels: number): number {
  return depth - depth / (1 + Math.min(slope / depth, SLOPE_PULL_SHARE) * pixels);
}

const VERTEX_HOOK = '#include <logdepthbuf_vertex>';
const FRAGMENT_HOOK = '#include <logdepthbuf_fragment>';

/**
 * How much of its nearness a pulled surface's triangles are brought forward by where the
 * pull's own depth is only ever taken back from that: more than any pull comes to (a sixth
 * by SLOPE_PULL_SHARE, and two hundredths by GROUND_SURFACE_PULL's fraction close to).
 *
 * A shader that writes its depth costs the chip its early test: it has to work out a pixel's
 * colour before it knows the pixel is behind a wall, and in a street most of the ground is.
 * Moving the pull to the vertex shader would give the test back, and the flicker with it
 * (pulledFragmentDepth says why). EXT_conservative_depth is the third way: a shader that
 * promises to write a depth no nearer than its triangle's lets the chip pass over what is
 * hidden by the triangle's own. So the triangle goes to the front of anything the pull can
 * ask for, and the shader takes it back to where it did ask. What is hidden by less than
 * this share is worked out as before, and drawn right all the same.
 *
 * Only on a reversed depth, whose test the triangle's depth is made for. The one cost is
 * that ground within an eighth of a metre of the camera is clipped, not a tenth.
 */
export const EARLY_DEPTH_SHARE = 1.25;
/** Defined by the driver's compiler once the context was asked for the extension, for both
 * shaders of a program alike (enableConservativeDepth). */
const EARLY_DEPTH_GLSL = 'defined( USE_REVERSED_DEPTH_BUFFER ) && defined( GL_EXT_conservative_depth )';
const EARLY_DEPTH_FRAGMENT_PARS = `#if ${EARLY_DEPTH_GLSL}
  layout( depth_less ) out highp float gl_FragDepth;
#endif
`;
const VERSION_LINE = '#version 300 es\n';

/**
 * Asks `context` for EXT_conservative_depth and has the shaders that use it say so: the line has
 * to come before any other in the source, where three has no place for one of ours. Where the
 * context has no such extension nothing changes and the pulled surfaces go without the early test.
 */
export function enableConservativeDepth(context: Pick<WebGL2RenderingContext, 'getExtension' | 'shaderSource'>): boolean {
  if (!context.getExtension('EXT_conservative_depth')) return false;
  const shaderSource = context.shaderSource.bind(context);
  context.shaderSource = (shader, source) => shaderSource(shader, source.includes(EARLY_DEPTH_FRAGMENT_PARS)
    ? source.replace(VERSION_LINE, `${VERSION_LINE}#extension GL_EXT_conservative_depth : enable\n`)
    : source);
  return true;
}

/**
 * `logdepthbuf_fragment` with the depth it writes pulled `pull` metres nearer and by `pixels`
 * of its slope (SLOPE_PULL_PIXELS), both GLSL, `pull` over `groundDepth`, one more than the
 * distance as `vFragDepth` is.
 *
 * In the fragment shader, because a pull with a cap is not linear and a vertex's is
 * blended across its triangle: on the 64 m ground grid a triangle from 30 m behind the
 * camera to 60 m in front of it was pulled 1 mm at 10 m where the pull there is 6 mm, less
 * than a smaller polygon lying under it, and the two traded places as the camera moved.
 *
 * From `gl_FragCoord.w`, one over the distance, floored: along an edge the rasteriser can ask
 * for a point just outside a triangle seen edge on, past the horizon, where that is zero or
 * less, and the distance made from it was behind the camera and so in front of everything.
 */
function pulledFragmentDepth(pull: string, pixels: string): string {
  return `#if defined( USE_LOGARITHMIC_DEPTH_BUFFER ) || defined( USE_REVERSED_DEPTH_BUFFER )
    float groundNearness = max( gl_FragCoord.w, 1e-6 );
    float groundDepth = 1.0 + 1.0 / groundNearness;
    float groundPulled = groundNearness + min( fwidth( gl_FragCoord.w ), groundNearness * ${SLOPE_PULL_SHARE.toFixed(4)} ) * ${pixels};
    groundPulled /= 1.0 - ( ${pull} ) * groundPulled;
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
    gl_FragDepth = vIsPerspective == 0.0 ? gl_FragCoord.z : log2( 1.0 + 1.0 / groundPulled ) * logDepthBufFC * 0.5;
  #else
    // The depth is the near plane over the distance, so it grows as that does.
  #ifdef GL_EXT_conservative_depth
    gl_FragDepth = min( max( gl_FragCoord.z, 0.0 ) * ${(1 / EARLY_DEPTH_SHARE).toFixed(4)} * groundPulled / groundNearness, gl_FragCoord.z );
  #else
    gl_FragDepth = max( gl_FragCoord.z, 0.0 ) * groundPulled / groundNearness;
  #endif
  #endif
  #endif`;
}

type ShaderSources = Pick<THREE.WebGLProgramParametersWithUniforms, 'vertexShader' | 'fragmentShader'>;

/** `shader` with its depth pulled as pulledFragmentDepth does. */
function pullDepth(shader: ShaderSources, pull: string, pixels: string): void {
  if (!shader.vertexShader.includes(VERTEX_HOOK) || !shader.fragmentShader.includes(FRAGMENT_HOOK)) {
    throw new Error('a pulled depth needs shaders that include logdepthbuf_vertex and logdepthbuf_fragment');
  }
  shader.vertexShader = shader.vertexShader.replace(VERTEX_HOOK, `${VERTEX_HOOK}
  #if ${EARLY_DEPTH_GLSL}
    gl_Position.z *= ${EARLY_DEPTH_SHARE.toFixed(4)};
  #endif`);
  shader.fragmentShader = EARLY_DEPTH_FRAGMENT_PARS + shader.fragmentShader.replace(FRAGMENT_HOOK, pulledFragmentDepth(pull, pixels));
}

/**
 * The `logdepthbuf_vertex` include followed by the bias. Guarded on the same define
 * three.js uses, so a build with the log buffer off compiles this away and falls back to
 * the material's own `polygonOffset`.
 */
export function logDepthBiasChunk(bias: number): string {
  return `${VERTEX_HOOK}
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
    vFragDepth *= ${(1 - bias).toFixed(8)};
  #elif defined( USE_REVERSED_DEPTH_BUFFER )
    gl_Position.z *= ${(1 + bias).toFixed(8)};
  #endif`;
}

/** `withLogDepthBias` for a surface laid on the ground: pulled by GROUND_SURFACE_PULL
 * rather than by a fraction alone, so a fragment shader's to do (pulledFragmentDepth).
 * `vFragDepth` is one more than the view depth, in metres. */
export function pullGroundSurface<T extends ShaderSources>(shader: T): T {
  pullDepth(
    shader,
    `min(groundDepth * ${GROUND_SURFACE_PULL.fraction.toFixed(6)}, ${GROUND_SURFACE_PULL.cap.toFixed(4)})`,
    SLOPE_PULL_PIXELS.surface.toFixed(4),
  );
  return shader;
}

/** pullGroundSurface for a built-in material with no shader hook of its own: anything
 * thin that lies on the ground (a pitch's lines, a track's bed and rails), which landuse
 * pulled by most of a pixel would otherwise cover from a few dozen metres off. */
export function applyGroundSurfacePull<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    pullGroundSurface(shader);
  };
  material.customProgramCacheKey = () => 'groundSurfacePull';
  return material;
}

/** How much more than the ground under it a standing body is pulled, in pixels: enough to win,
 * where both came to the same the sole flickered. */
const STANDING_PULL_PIXELS = SLOPE_PULL_PIXELS.surface + 0.35;
/** How many pixels a metre is across, a metre away, for the view being drawn. */
const STANDING_FOCAL = { value: 1_000 };

/** The share of its nearness (one over the distance) a body on the ground is pulled by, `depth`
 * metres off and seen from `height` over its feet: what level ground there is, and a bit. */
export function standingPullShare(depth: number, height: number, focal: number): number {
  const nearness = 1 / depth;
  const pulled = nearness + Math.min(1 / (Math.max(height, 0.05) * focal), nearness * SLOPE_PULL_SHARE) * STANDING_PULL_PIXELS;
  const metres = Math.min((depth + 1) * GROUND_SURFACE_PULL.fraction, GROUND_SURFACE_PULL.cap);
  return pulled / (1 - metres * pulled) * depth - 1;
}

/**
 * A body that stands on the ground, pulled as far as the streets under it are, so its soles are
 * drawn over them: what lies on the ground comes up to a pixel nearer than it is, and took that
 * much off every foot, a centimetre or two at the camera's usual distance.
 *
 * Reckoned for level ground from the camera's height over the mesh's origin, which has to be at
 * the feet, and in the vertex shader: a leg's own slope says nothing of the ground's, and the
 * chip keeps its early depth test.
 *
 * It grows as the camera comes down to the height of the feet, and with the distance: a driver
 * in a car was drawn through its door and its roof, two metres nearer than they were from a low
 * camera up the road. So `grounded` is 0 for a body that is aboard something, whose feet lie on
 * no street.
 */
export function applyStandingPull(mesh: THREE.Mesh, material: THREE.Material, grounded: { value: number }): void {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    if (!shader.vertexShader.includes(VERTEX_HOOK)) {
      throw new Error('applyStandingPull needs a vertex shader that includes logdepthbuf_vertex');
    }
    shader.uniforms.uStandingFocal = STANDING_FOCAL;
    shader.uniforms.uStandingGrounded = grounded;
    shader.vertexShader = `uniform float uStandingFocal;\nuniform float uStandingGrounded;\n${shader.vertexShader.replace(VERTEX_HOOK, `${VERTEX_HOOK}
  if ( uStandingGrounded > 0.5 && projectionMatrix[ 2 ][ 3 ] != 0.0 && gl_Position.w > 0.05 ) {
    float standNearness = 1.0 / gl_Position.w;
    float standHeight = max( cameraPosition.y - modelMatrix[ 3 ].y, 0.05 );
    float standPulled = standNearness + min( 1.0 / ( standHeight * uStandingFocal ), standNearness * ${SLOPE_PULL_SHARE.toFixed(4)} ) * ${STANDING_PULL_PIXELS.toFixed(4)};
    standPulled /= 1.0 - min( ( gl_Position.w + 1.0 ) * ${GROUND_SURFACE_PULL.fraction.toFixed(6)}, ${GROUND_SURFACE_PULL.cap.toFixed(4)} ) * standPulled;
  #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
    vFragDepth = 1.0 + 1.0 / standPulled;
  #elif defined( USE_REVERSED_DEPTH_BUFFER )
    gl_Position.z *= standPulled * gl_Position.w;
  #endif
  }`)}`;
  };
  material.customProgramCacheKey = () => `${key()}|standingPull`;
  const drawn = mesh.onBeforeRender;
  mesh.onBeforeRender = function measure(renderer, scene, camera, ...rest) {
    drawn.call(this, renderer, scene, camera, ...rest);
    const lines = renderer.getRenderTarget()?.height ?? renderer.domElement.height;
    STANDING_FOCAL.value = (lines / 2) * camera.projectionMatrix.elements[5];
  };
}

/** What a patch of shade on the open ground is pulled by: between landuse (LANDUSE_PULL),
 * which it has to lie over, and the roads and pavements, which it has to go under. */
const GROUND_SHADE_PULL = { fraction: 0.0013, cap: 0.045, pixels: 1.08 } as const;

/** applyGroundSurfacePull for a patch of shade on the ground (a tree's roots). */
export function applyGroundShadePull<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    const { fraction, cap, pixels } = GROUND_SHADE_PULL;
    pullDepth(shader, `min(groundDepth * ${fraction.toFixed(6)}, ${cap.toFixed(4)})`, pixels.toFixed(4));
  };
  material.customProgramCacheKey = () => 'groundShadePull';
  return material;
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
const LANDUSE_PULL = { fraction: 0.0006, cap: 0.025, far: 0.00002, floor: 0.25 } as const;

/** The pull at the top of the order, in metres, for a fragment `depth` metres away: what the
 * shader in withLanduseDepthOrder applies, scaled down by the order. */
export function landusePullAt(depth: number, order = 1): number {
  const v = depth + 1;
  const scale = LANDUSE_PULL.floor + (1 - LANDUSE_PULL.floor) * Math.min(1, Math.max(0, order));
  return (Math.min(v * LANDUSE_PULL.fraction, LANDUSE_PULL.cap) + v * LANDUSE_PULL.far) * scale;
}

/**
 * Landuse pulled by LANDUSE_PULL, chained after the shader hooks its materials already have
 * (lamp pools, surface patterns), each fragment by its polygon's LANDUSE_ORDER_ATTRIBUTE.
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
    const { fraction, cap, far, floor } = LANDUSE_PULL;
    pullDepth(
      shader,
      `(min(groundDepth * ${fraction.toFixed(6)}, ${cap.toFixed(4)}) + groundDepth * ${far.toFixed(6)})`
      + ` * (${floor.toFixed(4)} + ${(1 - floor).toFixed(4)} * vLanduseOrder)`,
      `mix(${SLOPE_PULL_PIXELS.under.toFixed(4)}, ${SLOPE_PULL_PIXELS.landuse.toFixed(4)}, vLanduseOrder)`,
    );
    shader.vertexShader = `attribute float ${LANDUSE_ORDER_ATTRIBUTE};\nvarying float vLanduseOrder;\n${
      shader.vertexShader.replace(VERTEX_HOOK, `${VERTEX_HOOK}\n  vLanduseOrder = ${LANDUSE_ORDER_ATTRIBUTE};`)}`;
    shader.fragmentShader = `varying float vLanduseOrder;\n${shader.fragmentShader}`;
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
