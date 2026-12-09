/**
 * The scene's environment map: the sky the dome draws, as something metal and glass can
 * reflect.
 *
 * Until there was one, every MeshStandardMaterial with any metalness lost its diffuse to
 * the metal and had nothing to reflect in its place, so a metal panel or a Mapbox
 * landmark's curtain wall drew black whatever the hour. The map is the dome's own
 * gradient (horizon to zenith, eased the same way, see sky.ts) over a ground that fades
 * from the horizon into the hemisphere light's ground colour, rebuilt as the clock moves.
 *
 * It carries reflections only. The HemisphereLight already is the sky's diffuse light,
 * and three adds an environment's irradiance to every standard material's diffuse as well;
 * left in, the whole city would have been lit by the sky twice. installSpecularOnlyEnvironment
 * patches that term out of three's physical lighting chunk, once, the way
 * shadowEdgeFade.ts patches the shadow chunk. Without an environment the term it removes is
 * zero anyway, so nothing that does not reflect looks any different.
 */
import * as THREE from 'three';

/** Equirectangular source size. The dome's gradient is smooth and has no sun in it (the
 * DirectionalLight already draws the sun's highlight), so a coarse map loses nothing that
 * PMREM's blur would not take away anyway, and keeps each rebuild to a fraction of a
 * millisecond. */
export const SKY_ENVIRONMENT_WIDTH = 64;
export const SKY_ENVIRONMENT_HEIGHT = 32;

/**
 * The clock step the map is rebuilt on, in hours: six game minutes, under a second of
 * real time by day. The map is a function of the clock rounded to this, never of how
 * many updates happened, so a dropped frame or a jump in time shows exactly what an
 * unbroken run would.
 */
export const SKY_ENVIRONMENT_STEP_HOURS = 0.1;

/** How far below the horizon (as the sine of the angle) the ground colour takes over: a
 * few degrees, so a mirror at eye level shows the horizon's colour meeting the ground the
 * way the fogged world meets the dome, not a hard line. */
const GROUND_BLEND = 0.15;
/** The ground as a reflection sees it: the hemisphere's ground colour is an irradiance
 * tint, far brighter than ground actually looks next to the sky. */
const GROUND_RADIANCE = 0.35;

export interface SkyEnvironmentColors {
  horizon: THREE.Color;
  zenith: THREE.Color;
  ground: THREE.Color;
}

/** The clock rounded to the rebuild step: the map shown for `hours`. */
export function skyEnvironmentHours(hours: number): number {
  return Math.round(hours / SKY_ENVIRONMENT_STEP_HOURS) * SKY_ENVIRONMENT_STEP_HOURS;
}

/**
 * Writes the sky into an RGBA float equirectangular image, row 0 at the zenith as three
 * samples it. Pure, so the gradient can be pinned without a renderer.
 */
export function fillSkyEnvironment(
  data: Float32Array,
  width: number,
  height: number,
  colors: SkyEnvironmentColors,
): void {
  const { horizon, zenith, ground } = colors;
  for (let row = 0; row < height; row += 1) {
    // Texel centres from straight up (row 0) to straight down.
    const latitude = Math.PI * (0.5 - (row + 0.5) / height);
    const y = Math.sin(latitude);
    let r: number;
    let g: number;
    let b: number;
    if (y >= 0) {
      const t = Math.pow(y, 0.55);
      r = horizon.r + (zenith.r - horizon.r) * t;
      g = horizon.g + (zenith.g - horizon.g) * t;
      b = horizon.b + (zenith.b - horizon.b) * t;
    } else {
      const t = THREE.MathUtils.smoothstep(-y, 0, GROUND_BLEND);
      r = horizon.r + (ground.r * GROUND_RADIANCE - horizon.r) * t;
      g = horizon.g + (ground.g * GROUND_RADIANCE - horizon.g) * t;
      b = horizon.b + (ground.b * GROUND_RADIANCE - horizon.b) * t;
    }
    for (let column = 0; column < width; column += 1) {
      const i = (row * width + column) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 1;
    }
  }
}

/** Three's physical indirect lighting adds this much environment irradiance to diffuse.
 * The line as three r185 writes it. */
const IBL_DIFFUSE_LINE = 'vec3 indirectDiffuse = diffuse * cosineWeightedIrradiance;';
const IBL_DIFFUSE_REMOVED = 'vec3 indirectDiffuse = vec3( 0.0 ); // diffuse is the HemisphereLight\'s (skyEnvironment.ts)';

/**
 * Returns the chunk with the environment's diffuse term removed, and whether it found it.
 * Pure, so a test pins it against the installed three.js: an upgrade that rewrites the
 * line fails there rather than silently lighting the city twice.
 */
export function patchSpecularOnlyEnvironment(chunk: string): { chunk: string; patched: boolean } {
  if (!chunk.includes(IBL_DIFFUSE_LINE)) return { chunk, patched: false };
  return { chunk: chunk.replace(IBL_DIFFUSE_LINE, IBL_DIFFUSE_REMOVED), patched: true };
}

let installed = false;

/** Patches THREE.ShaderChunk in place, once, before the first standard material compiles
 * (three resolves includes at compile time and caches the program). */
export function installSpecularOnlyEnvironment(): void {
  if (installed) return;
  installed = true;
  const { chunk, patched } = patchSpecularOnlyEnvironment(THREE.ShaderChunk.lights_physical_pars_fragment);
  if (!patched) {
    console.warn(
      'skyEnvironment: three\'s physical lighting chunk no longer has the environment diffuse line; '
        + 'the sky environment will brighten every standard material.',
    );
    return;
  }
  THREE.ShaderChunk.lights_physical_pars_fragment = chunk;
}

export interface SkyEnvironment {
  /** The prefiltered map to hang on scene.environment. Stays the same texture across
   * updates, so materials never recompile for a new one. */
  readonly texture: THREE.Texture;
  /** Rebuilds the map for these sky colours. */
  update(colors: SkyEnvironmentColors): void;
  dispose(): void;
}

export function createSkyEnvironment(renderer: THREE.WebGLRenderer): SkyEnvironment {
  const data = new Float32Array(SKY_ENVIRONMENT_WIDTH * SKY_ENVIRONMENT_HEIGHT * 4);
  const source = new THREE.DataTexture(
    data,
    SKY_ENVIRONMENT_WIDTH,
    SKY_ENVIRONMENT_HEIGHT,
    THREE.RGBAFormat,
    THREE.FloatType,
  );
  source.mapping = THREE.EquirectangularReflectionMapping;
  source.colorSpace = THREE.LinearSRGBColorSpace;
  source.magFilter = THREE.LinearFilter;
  source.minFilter = THREE.LinearFilter;
  const generator = new THREE.PMREMGenerator(renderer);
  // Filled black first so the target exists from the start, and scene.environment can
  // point at its texture before the first time of day arrives.
  source.needsUpdate = true;
  const target = generator.fromEquirectangular(source);

  return {
    texture: target.texture,
    update(colors) {
      fillSkyEnvironment(data, SKY_ENVIRONMENT_WIDTH, SKY_ENVIRONMENT_HEIGHT, colors);
      source.needsUpdate = true;
      // Into the same target: a new one per rebuild would hand the scene a new texture
      // each time and leak the last.
      generator.fromEquirectangular(source, target);
    },
    dispose() {
      target.dispose();
      source.dispose();
      generator.dispose();
    },
  };
}
