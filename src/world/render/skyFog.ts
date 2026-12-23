/**
 * The haze everything fades into with distance, in the colour the sky has at the horizon.
 *
 * Three hands a fog colour to every material encoded for the screen and never tone mapped,
 * since its own `fog_fragment` runs after both. The sky dome puts the same colour through
 * the grade, so the ground's haze met it in another shade; and a shader that mixed the
 * colour in before its own tone mapping had it encoded twice, which stood every far house
 * and road out of the haze as chalk. One colour, already graded, mixed in last by every
 * material is what makes them all end where the sky begins.
 */
import * as THREE from 'three';

/** Three's ACESFilmicToneMapping (tonemapping_pars_fragment), on the processor. */
export function acesFilmic(target: THREE.Color, r: number, g: number, b: number, exposure: number): THREE.Color {
  const scale = exposure / 0.6;
  const fit = (v: number): number => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const x = fit((0.59719 * r + 0.35458 * g + 0.04823 * b) * scale);
  const y = fit((0.076 * r + 0.90834 * g + 0.01566 * b) * scale);
  const z = fit((0.0284 * r + 0.13383 * g + 0.83777 * b) * scale);
  target.r = THREE.MathUtils.clamp(1.60475 * x - 0.53108 * y - 0.07367 * z, 0, 1);
  target.g = THREE.MathUtils.clamp(-0.10208 * x + 1.10813 * y - 0.00605 * z, 0, 1);
  target.b = THREE.MathUtils.clamp(-0.00327 * x - 0.07276 * y + 1.07602 * z, 0, 1);
  return target;
}

const graded = new THREE.Color();

/**
 * A fog colour that three reads graded when it draws to the screen. Drawn into a target
 * (postEffects.ts) the frame is linear light, graded as a whole afterwards, and the colour
 * is handed over as it is: that is what the asked-for colour space tells apart.
 */
class SkyFogColor extends THREE.Color {
  constructor(color: THREE.ColorRepresentation, private readonly exposure: number) {
    super(color);
  }

  override getRGB(target: THREE.RGB, colorSpace: string = THREE.ColorManagement.workingColorSpace): THREE.RGB {
    if (colorSpace === THREE.ColorManagement.workingColorSpace) return super.getRGB(target, colorSpace);
    return acesFilmic(graded, this.r, this.g, this.b, this.exposure).getRGB(target, colorSpace);
  }
}

export function createSkyFog(color: THREE.ColorRepresentation, density: number, exposure: number): THREE.FogExp2 {
  const fog = new THREE.FogExp2(color, density);
  fog.color = new SkyFogColor(color, exposure);
  return fog;
}
