/**
 * The ground's own colour as one map round the player, so that a wood, a meadow, a yard and
 * the bare ground run into each other rather than meeting at a line.
 *
 * Every landuse polygon is a mesh of its own colour, and its edge was where the colour
 * changed: a mapper's straight line across a hillside, seen from any rise. Softening it in
 * the geometry would want a strip along every border of every polygon. Instead the polygons
 * are drawn once more, a build, into a small map (in the order they lie over each other), the
 * map is smoothed over its neighbours, and the ground and the landuse both read their colour
 * from it (surfacePattern.ts): either side of a border the same place in the same map, so
 * there is nothing left at the line to see. The shader pushes the place it reads about by the
 * noise it has already read, which bends the borders off the mapper's ruler.
 *
 * What people lay out with an edge (hasOwnEdge) keeps its own colour to its line, and is left
 * out of the map so it does not bleed onto the grass round it.
 */
import * as THREE from 'three';

import type { LocalPoint } from '@/world/types';

/** Texels a side. */
const BLEND_SIZE = 512;
/** Metres a side: past where the landuse is drawn (MAX_TERRAIN_DRAW_DISTANCE either way),
 * so a texel is under 5 m and a border is some 12 m of change. */
const BLEND_EXTENT = 2_440;
/** The bare ground's colour is asked for at every this many texels and blended between: it
 * follows the density of the city, whose own cells are 80 m. */
const BASE_STEP = 8;
/** Texels filled or smoothed between two yields, about a millisecond. */
const TEXELS_PER_YIELD = 12_000;

/** Metres the shader pushes the place it reads by, per unit of the noise's two layings. */
export const BLEND_WARP = 28;

/** Kinds with an edge someone laid out: a pitch's touchline, a pool's rim. */
const OWN_EDGE: ReadonlySet<string> = new Set([
  'pitch', 'track', 'playground', 'swimming_pool', 'stadium', 'flowerbed', 'ice', 'glacier',
]);
export const hasOwnEdge = (kind: string, cover?: string): boolean => OWN_EDGE.has(kind) || (cover !== undefined && OWN_EDGE.has(cover));

/** What a place on the ground is: its colour, linear, and the share of it lawn may take
 * (SurfacePattern.lawn). */
export interface GroundTone {
  r: number;
  g: number;
  b: number;
  lawn: number;
}

export interface BlendArea {
  rings: readonly (readonly LocalPoint[])[];
  /** Its place in the order landuse is drawn over itself (landuseOrder): higher is on top. */
  order: number;
  tone: GroundTone;
}

export interface GroundBlendUniforms {
  [name: string]: THREE.IUniform;
  /** sRGB colour, and the lawn in alpha. */
  uGroundBlend: THREE.IUniform<THREE.Texture>;
  /** (least x, least z, 1 / metres a side, how much of it is used: 0 until it is drawn) */
  uGroundBlendFrame: THREE.IUniform<THREE.Vector4>;
}

let empty: THREE.DataTexture | null = null;
function emptyTexture(): THREE.DataTexture {
  if (!empty) {
    empty = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    empty.needsUpdate = true;
  }
  return empty;
}

/** One set a build, shared by its ground and landuse: the ground is on screen before the map
 * is drawn, in its own colours. */
export function createGroundBlendUniforms(): GroundBlendUniforms {
  return {
    uGroundBlend: { value: emptyTexture() },
    uGroundBlendFrame: { value: new THREE.Vector4(0, 0, 1, 0) },
  };
}

export interface GroundBlend {
  minX: number;
  minZ: number;
  /** RGBA a texel, `row * BLEND_SIZE + column`, row along z. */
  data: Uint8Array;
}

/** Linear light to an sRGB byte. A table, because the smoothing asks three times a texel. */
const ENCODE_STEPS = 4_096;
let encodeTable: Uint8Array | null = null;
function encodeByte(value: number): number {
  encodeTable ??= Uint8Array.from({ length: ENCODE_STEPS + 1 }, (_value, step) => {
    const linear = step / ENCODE_STEPS;
    return Math.round((linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055) * 255);
  });
  return encodeTable[Math.round(Math.min(1, Math.max(0, value)) * ENCODE_STEPS)];
}
const decodeByte = (byte: number): number => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};

/** Draws the map round (centreX, centreZ), in slices. `baseTone` is the bare ground's. */
export function* buildGroundBlendJob(
  areas: readonly BlendArea[],
  centreX: number,
  centreZ: number,
  baseTone: (x: number, z: number, out: GroundTone) => void,
): Generator<void, GroundBlend, void> {
  const size = BLEND_SIZE;
  const texel = BLEND_EXTENT / size;
  const minX = centreX - BLEND_EXTENT / 2;
  const minZ = centreZ - BLEND_EXTENT / 2;
  let work = 0;

  const steps = size / BASE_STEP + 1;
  const base = new Float32Array(steps * steps * 4);
  const scratch: GroundTone = { r: 0, g: 0, b: 0, lawn: 0 };
  for (let row = 0; row < steps; row += 1) {
    for (let column = 0; column < steps; column += 1) {
      baseTone(minX + column * BASE_STEP * texel, minZ + row * BASE_STEP * texel, scratch);
      base.set([scratch.r, scratch.g, scratch.b, scratch.lawn], (row * steps + column) * 4);
    }
  }
  yield;

  // Which area is on top of each texel, 0 for none: the polygons over each other in the
  // order they are drawn, each filled between where its edges cross the row.
  const sorted = [...areas].sort((a, b) => a.order - b.order);
  const owner = new Uint16Array(size * size);
  const crossings: number[][] = Array.from({ length: size }, () => []);
  for (let index = 0; index < sorted.length; index += 1) {
    let first = size;
    let last = -1;
    for (const ring of sorted[index].rings) {
      for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
        const ax = (ring[before].x - minX) / texel - 0.5;
        const az = (ring[before].z - minZ) / texel - 0.5;
        const bx = (ring[at].x - minX) / texel - 0.5;
        const bz = (ring[at].z - minZ) / texel - 0.5;
        const from = Math.max(0, Math.ceil(Math.min(az, bz)));
        const to = Math.min(size - 1, Math.ceil(Math.max(az, bz)) - 1);
        for (let row = from; row <= to; row += 1) crossings[row].push(ax + ((bx - ax) * (row - az)) / (bz - az));
        if (from <= to) {
          first = Math.min(first, from);
          last = Math.max(last, to);
          work += to - from;
        }
      }
    }
    for (let row = first; row <= last; row += 1) {
      const across = crossings[row];
      if (!across.length) continue;
      across.sort((a, b) => a - b);
      for (let pair = 0; pair + 1 < across.length; pair += 2) {
        const start = Math.max(0, Math.ceil(across[pair]));
        const end = Math.min(size - 1, Math.floor(across[pair + 1]));
        if (start > end) continue;
        owner.fill(index + 1, row * size + start, row * size + end + 1);
        work += (end - start) >> 3;
      }
      across.length = 0;
    }
    work += 20;
    if (work > TEXELS_PER_YIELD) {
      work = 0;
      yield;
    }
  }

  const data = new Uint8Array(size * size * 4);
  const sum = [0, 0, 0, 0];
  const add = (column: number, row: number, weight: number) => {
    const area = owner[row * size + column];
    if (area) {
      const { tone } = sorted[area - 1];
      sum[0] += tone.r * weight;
      sum[1] += tone.g * weight;
      sum[2] += tone.b * weight;
      sum[3] += tone.lawn * weight;
      return;
    }
    const fx = (column + 0.5) / BASE_STEP;
    const fz = (row + 0.5) / BASE_STEP;
    const c = Math.floor(fx);
    const r = Math.floor(fz);
    const tx = fx - c;
    const tz = fz - r;
    const at = (r * steps + c) * 4;
    const below = at + steps * 4;
    for (let part = 0; part < 4; part += 1) {
      const over = base[at + part] * (1 - tx) + base[at + 4 + part] * tx;
      const under = base[below + part] * (1 - tx) + base[below + 4 + part] * tx;
      sum[part] += (over * (1 - tz) + under * tz) * weight;
    }
  };
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      sum.fill(0);
      const at = row * size + column;
      const own = owner[at];
      let even = true;
      if (row > 0 && column > 0 && row < size - 1 && column < size - 1) {
        for (let dz = -size; even && dz <= size; dz += size) {
          even = owner[at + dz - 1] === own && owner[at + dz] === own && owner[at + dz + 1] === own;
        }
      }
      if (even) add(column, row, 1);
      else {
        // A tent over the texel and its eight neighbours.
        for (let dz = -1; dz <= 1; dz += 1) {
          for (let dx = -1; dx <= 1; dx += 1) add(column + dx, row + dz, (dx ? 0.25 : 0.5) * (dz ? 0.25 : 0.5));
        }
      }
      data[at * 4] = encodeByte(sum[0]);
      data[at * 4 + 1] = encodeByte(sum[1]);
      data[at * 4 + 2] = encodeByte(sum[2]);
      data[at * 4 + 3] = Math.round(Math.min(1, sum[3]) * 255);
    }
    if (row % Math.round(TEXELS_PER_YIELD / size) === 0) yield;
  }
  return { minX, minZ, data };
}

/** Puts a drawn map in front of the materials that read `uniforms`. */
export function showGroundBlend(uniforms: GroundBlendUniforms, blend: GroundBlend): THREE.DataTexture {
  const texture = new THREE.DataTexture(blend.data, BLEND_SIZE, BLEND_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  uniforms.uGroundBlend.value = texture;
  uniforms.uGroundBlendFrame.value.set(blend.minX, blend.minZ, 1 / BLEND_EXTENT, 1);
  return texture;
}

/** The map at a place, as the shader reads it: `warpX` and `warpZ` are the noise's push,
 * metres. For what grows out of the ground, which has to be the ground's colour. */
export function groundBlendAt(blend: GroundBlend, x: number, z: number, warpX: number, warpZ: number, out: GroundTone): void {
  const texel = BLEND_EXTENT / BLEND_SIZE;
  const last = BLEND_SIZE - 1;
  const fx = Math.min(last, Math.max(0, (x + warpX - blend.minX) / texel - 0.5));
  const fz = Math.min(last, Math.max(0, (z + warpZ - blend.minZ) / texel - 0.5));
  const c = Math.min(last - 1, Math.floor(fx));
  const r = Math.min(last - 1, Math.floor(fz));
  const read = (part: number, decode: (byte: number) => number) => {
    const at = (r * BLEND_SIZE + c) * 4 + part;
    const { data } = blend;
    const over = decode(data[at]) * (1 - fx + c) + decode(data[at + 4]) * (fx - c);
    const under = decode(data[at + BLEND_SIZE * 4]) * (1 - fx + c) + decode(data[at + BLEND_SIZE * 4 + 4]) * (fx - c);
    return over * (1 - fz + r) + under * (fz - r);
  };
  out.r = read(0, decodeByte);
  out.g = read(1, decodeByte);
  out.b = read(2, decodeByte);
  out.lawn = read(3, (byte) => byte / 255);
}

export const GROUND_BLEND_PARS_GLSL = /* glsl */ `
uniform sampler2D uGroundBlend;
uniform vec4 uGroundBlendFrame;
`;
