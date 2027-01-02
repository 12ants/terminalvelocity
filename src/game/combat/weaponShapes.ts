/**
 * The heavier weapons' shapes: each a list of painted boxes, tubes and balls, merged into
 * one geometry with its colours in the vertices, so that a gun of fifteen parts is one draw
 * call, and all of them share one material and one shader.
 *
 * Metres, pointing down +z from the grip, +y up, +x to the left as the walker holds it.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

type Triple = readonly [number, number, number];

interface Part {
  /** Width, height, length; or for a tube its radius at the back, at the front, and length;
   * or for a ball its half-widths. */
  box?: Triple;
  tube?: Triple;
  ball?: Triple;
  at: Triple;
  /** Radians about x: positive tips the front down. */
  tip?: number;
  colour: number;
}

// Lighter than life, as the pistol's gunmetal is: near-black is invisible on a night street.
const STEEL = 0x4a4e56;
const DARK = 0x33363c;
const BRIGHT = 0x9aa1a8;
const WOOD = 0x8a4f26;
const OLIVE = 0x56613a;
const ORANGE = 0xe0581a;

const RIFLE: readonly Part[] = [
  { box: [0.045, 0.075, 0.3], at: [0, 0.02, 0.08], colour: STEEL },
  { box: [0.036, 0.022, 0.24], at: [0, 0.066, 0.07], colour: DARK },
  // The stock, dropping away to the shoulder.
  { box: [0.036, 0.055, 0.12], at: [0, 0, -0.12], tip: -0.18, colour: WOOD },
  { box: [0.038, 0.1, 0.17], at: [0, -0.035, -0.25], tip: -0.18, colour: WOOD },
  { box: [0.034, 0.11, 0.045], at: [0, -0.07, -0.03], tip: 0.3, colour: WOOD },
  // The magazine, in three pieces for its curve.
  { box: [0.03, 0.08, 0.075], at: [0, -0.05, 0.13], tip: -0.12, colour: DARK },
  { box: [0.03, 0.08, 0.072], at: [0, -0.115, 0.15], tip: -0.38, colour: DARK },
  { box: [0.03, 0.07, 0.068], at: [0, -0.17, 0.183], tip: -0.65, colour: DARK },
  { box: [0.046, 0.05, 0.19], at: [0, 0.012, 0.325], colour: WOOD },
  { box: [0.036, 0.026, 0.17], at: [0, 0.055, 0.32], colour: WOOD },
  { tube: [0.011, 0.011, 0.32], at: [0, 0.024, 0.56], colour: STEEL },
  { tube: [0.01, 0.01, 0.12], at: [0, 0.055, 0.45], colour: STEEL },
  { box: [0.014, 0.06, 0.02], at: [0, 0.058, 0.64], colour: DARK },
  { tube: [0.016, 0.014, 0.05], at: [0, 0.024, 0.72], colour: DARK },
  { box: [0.03, 0.022, 0.04], at: [0, 0.085, 0.2], colour: DARK },
];

const SNIPER: readonly Part[] = [
  { box: [0.045, 0.065, 0.46], at: [0, -0.005, 0.12], colour: OLIVE },
  { box: [0.045, 0.1, 0.3], at: [0, -0.03, -0.24], colour: OLIVE },
  { box: [0.045, 0.035, 0.16], at: [0, 0.035, -0.25], colour: OLIVE },
  { box: [0.047, 0.12, 0.022], at: [0, -0.03, -0.4], colour: DARK },
  { box: [0.036, 0.11, 0.05], at: [0, -0.075, -0.08], tip: 0.35, colour: OLIVE },
  { box: [0.03, 0.06, 0.08], at: [0, -0.06, 0.1], colour: DARK },
  { tube: [0.02, 0.02, 0.3], at: [0, 0.042, 0.08], colour: STEEL },
  { tube: [0.014, 0.011, 0.68], at: [0, 0.042, 0.56], colour: STEEL },
  { tube: [0.02, 0.02, 0.08], at: [0, 0.042, 0.93], colour: DARK },
  // The bolt, out on the right where the hand is.
  { box: [0.05, 0.012, 0.012], at: [-0.04, 0.045, -0.02], colour: BRIGHT },
  { ball: [0.012, 0.012, 0.012], at: [-0.068, 0.04, -0.02], colour: DARK },
  { tube: [0.017, 0.017, 0.24], at: [0, 0.112, 0.07], colour: DARK },
  { tube: [0.017, 0.029, 0.06], at: [0, 0.112, 0.215], colour: DARK },
  { tube: [0.025, 0.018, 0.05], at: [0, 0.112, -0.07], colour: DARK },
  { box: [0.018, 0.045, 0.025], at: [0, 0.078, 0], colour: STEEL },
  { box: [0.018, 0.045, 0.025], at: [0, 0.078, 0.14], colour: STEEL },
  // The bipod, folded forward along the barrel.
  { box: [0.01, 0.012, 0.24], at: [0.024, 0.008, 0.46], colour: DARK },
  { box: [0.01, 0.012, 0.24], at: [-0.024, 0.008, 0.46], colour: DARK },
];

const LAUNCHER: readonly Part[] = [
  { tube: [0.03, 0.03, 0.88], at: [0, 0.06, 0], colour: OLIVE },
  { tube: [0.058, 0.03, 0.13], at: [0, 0.06, -0.49], colour: DARK },
  { tube: [0.042, 0.042, 0.26], at: [0, 0.06, -0.1], colour: WOOD },
  { tube: [0.037, 0.037, 0.035], at: [0, 0.06, 0.43], colour: DARK },
  { box: [0.032, 0.11, 0.045], at: [0, -0.03, 0.08], tip: 0.25, colour: DARK },
  { box: [0.032, 0.1, 0.04], at: [0, -0.025, -0.24], tip: 0.1, colour: WOOD },
  { box: [0.026, 0.05, 0.08], at: [0.024, 0.108, 0.1], colour: DARK },
  { box: [0.01, 0.05, 0.012], at: [0, 0.11, 0.36], colour: DARK },
];

/** Along its own middle, for the one in flight; WARHEAD_AT puts it in the tube. */
const ROCKET: readonly Part[] = [
  { tube: [0.026, 0.026, 0.22], at: [0, 0, -0.2], colour: BRIGHT },
  { tube: [0.026, 0.056, 0.09], at: [0, 0, -0.05], colour: OLIVE },
  { tube: [0.056, 0.056, 0.05], at: [0, 0, 0.02], colour: 0xc9a227 },
  { tube: [0.056, 0.016, 0.17], at: [0, 0, 0.13], colour: OLIVE },
  { tube: [0.016, 0.01, 0.035], at: [0, 0, 0.23], colour: DARK },
  { box: [0.15, 0.005, 0.06], at: [0, 0, -0.28], colour: DARK },
  { box: [0.005, 0.15, 0.06], at: [0, 0, -0.28], colour: DARK },
];

const GRENADE: readonly Part[] = [
  { ball: [0.042, 0.052, 0.042], at: [0, 0, 0], colour: OLIVE },
  { box: [0.03, 0.026, 0.03], at: [0, 0.056, 0], colour: BRIGHT },
  { box: [0.014, 0.075, 0.01], at: [0, 0.03, 0.044], tip: 0.12, colour: BRIGHT },
  { ball: [0.016, 0.016, 0.004], at: [0.028, 0.062, 0], colour: 0xc9a227 },
];

const CHAINSAW: readonly Part[] = [
  { box: [0.13, 0.13, 0.25], at: [0, 0, 0.02], colour: ORANGE },
  { box: [0.11, 0.05, 0.17], at: [0, 0.085, 0.01], colour: DARK },
  { box: [0.15, 0.07, 0.09], at: [0, -0.01, 0.08], colour: 0xd8d4c8 },
  // The rear handle, a loop.
  { box: [0.035, 0.03, 0.17], at: [0, 0.055, -0.18], colour: DARK },
  { box: [0.035, 0.1, 0.03], at: [0, 0.01, -0.255], colour: DARK },
  { box: [0.045, 0.025, 0.17], at: [0, -0.05, -0.18], colour: DARK },
  // The front one, over the top, and the guard ahead of it.
  { box: [0.02, 0.13, 0.025], at: [0.085, 0.07, 0.05], colour: DARK },
  { box: [0.02, 0.13, 0.025], at: [-0.085, 0.07, 0.05], colour: DARK },
  { box: [0.19, 0.022, 0.025], at: [0, 0.14, 0.05], colour: DARK },
  { box: [0.15, 0.08, 0.012], at: [0, 0.11, 0.135], tip: 0.25, colour: DARK },
  // The bar, and its chain as a darker rim.
  { box: [0.01, 0.075, 0.5], at: [0, 0, 0.39], colour: BRIGHT },
  { box: [0.016, 0.014, 0.52], at: [0, 0.042, 0.39], colour: DARK },
  { box: [0.016, 0.014, 0.52], at: [0, -0.042, 0.39], colour: DARK },
  { box: [0.016, 0.084, 0.02], at: [0, 0, 0.645], colour: DARK },
];

/** Where the rocket sits in the launcher before it is fired. */
export const WARHEAD_AT = new THREE.Vector3(0, 0.06, 0.56);

export type ShapeName = 'rifle' | 'sniper' | 'launcher' | 'rocket' | 'grenade' | 'chainsaw';

const SHAPES: Record<ShapeName, readonly Part[]> = {
  rifle: RIFLE, sniper: SNIPER, launcher: LAUNCHER, rocket: ROCKET, grenade: GRENADE, chainsaw: CHAINSAW,
};

function partGeometry(part: Part): THREE.BufferGeometry {
  let geometry: THREE.BufferGeometry;
  if (part.box) geometry = new THREE.BoxGeometry(...part.box);
  else if (part.tube) {
    const [back, front, length] = part.tube;
    // three stands a cylinder up its y axis, top first: tipped forward, the top is the front.
    geometry = new THREE.CylinderGeometry(front, back, length, 10).rotateX(Math.PI / 2);
  } else {
    geometry = new THREE.SphereGeometry(1, 12, 8).scale(...(part.ball ?? [1, 1, 1]));
  }
  if (part.tip) geometry.rotateX(part.tip);
  geometry.translate(...part.at);
  geometry.deleteAttribute('uv');
  const colour = new THREE.Color(part.colour);
  const count = geometry.attributes.position.count;
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) colour.toArray(colours, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  return geometry;
}

export function weaponGeometry(name: ShapeName): THREE.BufferGeometry {
  const parts = SHAPES[name].map(partGeometry);
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  merged.computeBoundingSphere();
  return merged;
}
