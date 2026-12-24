/**
 * The land's colours as in Roy Andersson's films: chalk, putty and sage under a flat sky,
 * nothing in the picture louder than anything else. Applied where a palette is read rather
 * than written into each hex, so the tables keep saying which kind is greener than which,
 * and every region is brought to the same quiet.
 */
import * as THREE from 'three';

/** What the pale ground goes toward: old plaster. */
const PUTTY = [0x99 / 255, 0x9e / 255, 0x8c / 255] as const;

export interface Muting {
  /** Of a colour's saturation, how much is taken. */
  grey: number;
  /** How far it then goes toward PUTTY. Lifts what is dark, so little of it for foliage. */
  putty: number;
}
/** The ground stays the lighter part of the picture and the trees the darker. */
export const GROUND_MUTING: Muting = { grey: 0.26, putty: 0.18 };
export const FOLIAGE_MUTING: Muting = { grey: 0.34, putty: 0.12 };

const _rgb: THREE.RGB = { r: 0, g: 0, b: 0 };

/** `color` muted, in place. Mixed in sRGB, where the steps are the ones an eye sees. */
export function muteColor(color: THREE.Color, { grey, putty }: Muting): THREE.Color {
  color.getRGB(_rgb, THREE.SRGBColorSpace);
  const luma = _rgb.r * 0.2126 + _rgb.g * 0.7152 + _rgb.b * 0.0722;
  const mute = (value: number, toward: number) => {
    const quiet = value + (luma - value) * grey;
    return quiet + (toward - quiet) * putty;
  };
  return color.setRGB(mute(_rgb.r, PUTTY[0]), mute(_rgb.g, PUTTY[1]), mute(_rgb.b, PUTTY[2]), THREE.SRGBColorSpace);
}
