/**
 * The noise that roads, puddles, paving and roofs are drawn with, worked out once.
 *
 * Every pixel of a street reckoned up to ten smooth noises, each of them four hashes and three
 * blends. The hashes are baked here instead, one texel to a cell, and the graphics chip's own
 * filter does the blending: one fetch a noise, and the same noise. (The blend is eased in the
 * coordinate, so the filter gives the smoothstep between cells that the sum did.)
 *
 * Not one of wearTextures.ts' tiles, which bake a finished pattern at one size: these are
 * noises at some thirty sizes, and this lays all of them.
 */
import * as THREE from 'three';

/** Cells before the noise starts over: a power of two, for the mask in latticeCell. The finest
 * grain on the asphalt, 7 cm a cell, comes round after 37 m, too fine to know again. */
export const LATTICE_CELLS = 512;

/** Numbers of an even spread, the same on every visit (mulberry32, as wearTextures.ts'). */
export function noiseLatticeData(): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(LATTICE_CELLS * LATTICE_CELLS);
  let state = 0x2f6e2b1;
  for (let at = 0; at < data.length; at += 1) {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    data[at] = (t ^ (t >>> 14)) & 255;
  }
  return data;
}

let lattice: THREE.IUniform<THREE.DataTexture> | null = null;

/** One uniform for every material and the page's lifetime: hand it over by reference, as
 * groundWearUniform. */
export function noiseLatticeUniform(): THREE.IUniform<THREE.DataTexture> {
  if (lattice) return lattice;
  const texture = new THREE.DataTexture(noiseLatticeData(), LATTICE_CELLS, LATTICE_CELLS, THREE.RedFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  // No mip levels: each pattern fades by its own distance, and a level down is another noise.
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  lattice = { value: texture };
  return lattice;
}

/**
 * `latticeNoise(p)`, smooth noise 0..1 with a cell to each whole number, and `latticeCell(cell)`,
 * a whole-numbered cell's own 0..1. Needs `uNoiseLattice` (noiseLatticeUniform). Both name their
 * mip level, so they may stand in a branch. Guarded, since the wet ground's GLSL and that of the
 * surface it lies on both bring it.
 *
 * The cell is wrapped before anything is added to it: kilometres from WORLD_ORIGIN a float has
 * no digits left for the place within one, and the grain came out as stripes.
 */
export const NOISE_LATTICE_GLSL = `
#ifndef NOISE_LATTICE
#define NOISE_LATTICE
  uniform sampler2D uNoiseLattice;
  float latticeNoise(vec2 p) {
    vec2 cell = floor(p);
    vec2 offset = p - cell;
    offset = offset * offset * (3.0 - 2.0 * offset);
    return textureLod(uNoiseLattice, (mod(cell, ${LATTICE_CELLS.toFixed(1)}) + offset + 0.5) * ${1 / LATTICE_CELLS}, 0.0).r;
  }
  float latticeCell(vec2 cell) {
    return texelFetch(uNoiseLattice, ivec2(cell) & ${LATTICE_CELLS - 1}, 0).r;
  }
#endif
`;
