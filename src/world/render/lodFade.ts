/**
 * The cross-fade between the near tier's buildings and the skyline's.
 *
 * A building near the player is drawn in full (its facade, roof and plinth); past the near
 * tier's edge it is the skyline's merged box (buildingSkyline.ts). Swapped outright, every
 * building crossing that edge changed at once. Instead, over a band inside the edge both are
 * drawn, each keeping only its share of the pixels by an ordered dither: the near tier's
 * share falls from all to none across the band while the skyline's rises, pixel for pixel
 * the complement, so no pixel is drawn by both and none by neither.
 *
 * The edge is a circle round the point the near tier was chosen round, and its radius the
 * distance it was chosen to: the near tier holds every building within it (whole cells, so
 * more besides), which is what lets the skyline drop out entirely inside the band without a
 * hole. It moves only when a near tier is swapped in, so what each side draws never runs
 * ahead of what the other has built.
 */
import * as THREE from 'three';

export interface LodFadeUniforms {
  uLodCenter: { value: THREE.Vector2 };
  /** The near tier's edge, metres; below 0 nothing fades and each side draws everything. */
  uLodRadius: { value: number };
  /** How far inside the edge the fade starts, metres. */
  uLodBand: { value: number };
}

/** Metres over which one tier dissolves into the other: a building or two across, enough
 * that the dither reads as a soft edge rather than a stripe of noise. */
export const LOD_FADE_BAND = 24;

export function createLodFadeUniforms(): LodFadeUniforms {
  return {
    uLodCenter: { value: new THREE.Vector2() },
    uLodRadius: { value: -1 },
    uLodBand: { value: LOD_FADE_BAND },
  };
}

/** Points the fade at a near tier swapped in round (x, z) out to `radius`, or off. */
export function setLodFade(uniforms: LodFadeUniforms, x: number, z: number, radius: number | null): void {
  uniforms.uLodCenter.value.set(x, z);
  uniforms.uLodRadius.value = radius ?? -1;
}

/**
 * `uLodSide` is the material's own: 1 for the skyline, drawn past the edge, -1 for the near
 * tier, drawn inside it, and 0 for a material on neither side (a skyline cell the near tier
 * does not cover). `lodFade(worldXZ)` discards the fragment the other side keeps.
 */
export const LOD_FADE_PARS_GLSL = `
  uniform vec2 uLodCenter;
  uniform float uLodRadius;
  uniform float uLodBand;
  uniform float uLodSide;
  float lodBayer4(vec2 fragCoord) {
    ivec2 cell = ivec2(mod(fragCoord, 4.0));
    const float threshold[16] = float[16](
      0.0, 8.0, 2.0, 10.0,
      12.0, 4.0, 14.0, 6.0,
      3.0, 11.0, 1.0, 9.0,
      15.0, 7.0, 13.0, 5.0
    );
    return (threshold[cell.x + cell.y * 4] + 0.5) / 16.0;
  }
  void lodFade(vec2 worldXZ) {
    if (uLodRadius < 0.0 || abs(uLodSide) < 0.5) return;
    float band = max(uLodBand, 1e-3);
    float past = smoothstep(uLodRadius - band, uLodRadius, distance(worldXZ, uLodCenter));
    // Shift phase relative to retroBayer4 (retroLook.ts) so near and skyline pixels
    // sample balanced 5-bit quantization thresholds instead of biasing in opposite ways.
    float threshold = lodBayer4(gl_FragCoord.xy + vec2(2.0, 1.0));
    if (uLodSide > 0.0 ? past <= threshold : past > threshold) discard;
  }
`;

const lodFadePatched = new WeakSet<THREE.Material>();

const LOD_FADE_SHADER_VERTEX = `
  #ifdef USE_INSTANCING
    vLodWorldXZ = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xz;
  #else
    vLodWorldXZ = (modelMatrix * vec4(position, 1.0)).xz;
  #endif
`;

function intoMain(source: string, code: string): string | null {
  const match = /void\s+main\s*\(\s*(void)?\s*\)\s*\{/.exec(source);
  if (!match) return null;
  const at = match.index + match[0].length;
  return `${source.slice(0, at)}\n${code}\n${source.slice(at)}`;
}

function beforeMain(source: string, code: string): string {
  const match = /void\s+main\s*\(/.exec(source);
  if (!match) return source;
  return `${source.slice(0, match.index)}${code}\n${source.slice(match.index)}`;
}

/**
 * Brings the instances of a built-in material up out of their own feet inside the edge, each
 * whole and at its full size within the band: for small things nothing stands in for past it,
 * which dithered were specks coming and going on the ground.
 */
export function withLodGrowth<T extends THREE.Material>(material: T, uniforms: LodFadeUniforms): T {
  if (lodFadePatched.has(material)) return material;
  lodFadePatched.add(material);
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uLodCenter;\nuniform float uLodRadius;\nuniform float uLodBand;')
      .replace('#include <project_vertex>', `#ifdef USE_INSTANCING
        if (uLodRadius >= 0.0) transformed *= 1.0 - smoothstep(uLodRadius - uLodBand, uLodRadius, distance((modelMatrix * instanceMatrix[3]).xz, uLodCenter));
      #endif
      #include <project_vertex>`);
  };
  material.customProgramCacheKey = () => `${key()}|lodGrowth`;
  material.needsUpdate = true;
  return material;
}

/** Which side of the edge a material is drawn on (`uLodSide`). */
export type LodSide = 'near' | 'far';

/** Metres a whole instance may reach from its own middle: a crown's radius, and room. */
export const LOD_INSTANCE_REACH = 10;

/**
 * An instance the fade leaves no pixel of is folded to a point, so it is never rasterised:
 * the trees of a cell run on for hundreds of metres either side of the edge, and with the
 * logarithmic depth buffer every pixel of one is shaded before it is thrown away.
 */
const FOLD_INSTANCE_GLSL = `
  #ifdef USE_INSTANCING
    if (uLodRadius >= 0.0) {
      float lodAt = distance((modelMatrix * instanceMatrix[3]).xz, uLodCenter);
      if (uLodSide > 0.0 ? lodAt < uLodRadius - uLodBand - ${LOD_INSTANCE_REACH.toFixed(1)} : lodAt > uLodRadius + ${LOD_INSTANCE_REACH.toFixed(1)}) {
        gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
      }
    }
  #endif
`;
const FOLD_PARS_GLSL = 'uniform vec2 uLodCenter;\nuniform float uLodRadius;\nuniform float uLodBand;\nuniform float uLodSide;';

/**
 * Brings a built-in material (a near roof's MeshStandardMaterial, or an instanced
 * attachment material) into one side of the fade, after whatever it already does
 * before compiling. Its program is keyed apart from the unfaded one's. `fold` is for
 * instances no wider than LOD_INSTANCE_REACH, with a material of three's own.
 */
export function withLodFade<T extends THREE.Material>(material: T, uniforms: LodFadeUniforms, side: LodSide = 'near', fold = false): T {
  if (lodFadePatched.has(material) || material instanceof THREE.RawShaderMaterial) return material;
  lodFadePatched.add(material);
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms, { uLodSide: { value: side === 'far' ? 1 : -1 } });
    if (shader.vertexShader.includes('#include <project_vertex>')
      && shader.fragmentShader.includes('#include <clipping_planes_fragment>')) {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vLodWorldXZ;${fold ? `\n${FOLD_PARS_GLSL}` : ''}`)
        .replace(
          '#include <project_vertex>',
          '#include <project_vertex>\n#ifdef USE_INSTANCING\nvLodWorldXZ = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz;\n#else\nvLodWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;\n#endif'
            + (fold ? FOLD_INSTANCE_GLSL : ''),
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying vec2 vLodWorldXZ;\n${LOD_FADE_PARS_GLSL}`)
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nlodFade(vLodWorldXZ);');
      return;
    }
    // Custom ShaderMaterials (lamp halos, neon, no-signs) lack Three's built-in #include
    // hooks; inject into main() directly the same way revealFade.ts does.
    const vertex = intoMain(beforeMain(shader.vertexShader, 'varying vec2 vLodWorldXZ;'), LOD_FADE_SHADER_VERTEX);
    const fragment = intoMain(
      beforeMain(shader.fragmentShader, `varying vec2 vLodWorldXZ;\n${LOD_FADE_PARS_GLSL}`),
      'lodFade(vLodWorldXZ);',
    );
    if (!vertex || !fragment) return;
    shader.vertexShader = vertex;
    shader.fragmentShader = fragment;
  };
  material.customProgramCacheKey = () => `${key()}|lodFade${fold ? 'Fold' : ''}`;
  material.needsUpdate = true;
  return material;
}

/**
 * Patches every mesh material under `root` into the near side of `uniforms`, so lights,
 * trees and props dissolve in and out across the same dithered band as near buildings.
 */
export function applyLodFade(root: THREE.Object3D, uniforms: LodFadeUniforms, except?: (mesh: THREE.Mesh) => boolean): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || except?.(object)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) withLodFade(material, uniforms);
  });
}

/**
 * applyLodFade for what nothing stands in for past the edge. The meshes are marked with the
 * edge as well, so that viewRuns.ts leaves out what lies wholly past it: the dither alone
 * throws every pixel away only after all the corners have been worked out.
 */
export function applyPropFade(root: THREE.Object3D, uniforms: LodFadeUniforms, except?: (mesh: THREE.Mesh) => boolean): void {
  applyLodFade(root, uniforms, except);
  root.traverse((object) => {
    if (object instanceof THREE.Mesh && !except?.(object)) object.userData.lodEdge = uniforms;
  });
}
