/**
 * The wear's patterns, worked out once and read back with one texture fetch a pixel.
 *
 * Reckoned in the shaders they were up to a dozen noises a pixel over walls and streets, which
 * between them are most of the picture. Baked, a fetch does for all four channels, and the
 * mip levels bring each pattern to its own mean before it is finer than a pixel.
 */
import * as THREE from 'three';

const SIZE = 256;

/** Metres one repeat covers: of a wall, of the plaster fallen off it, of a prop, of the ground,
 * of asphalt close to. */
export const WALL_TILE = 32;
export const PLASTER_TILE = 8;
export const PROP_TILE = 4;
export const GROUND_TILE = 12;
export const ASPHALT_TILE = 8;
/** Metres across a texel, for the mip level where a fetch is in a branch. */
export const GROUND_TEXEL = GROUND_TILE / SIZE;
export const ASPHALT_TEXEL = ASPHALT_TILE / SIZE;
export const WALL_TEXEL = WALL_TILE / SIZE;
export const PLASTER_TEXEL = PLASTER_TILE / SIZE;
/** The distance to a crack that the ground's red channel tops out at, metres. */
export const CRACK_RANGE = 0.16;
/** The distance to a craze line that asphalt's green channel tops out at, metres. */
export const CRAZE_RANGE = 0.12;
/** Pieces of crazed asphalt along a side of its tile: a hand's breadth or two each. */
const CRAZE_CELLS = 28;

/**
 * Adds `weight` of smooth value noise, `columns` by `rows` cells, to `field`; it meets itself at
 * the edges. The corners' values are drawn once and a row's blend worked out once: hashed for
 * every texel, the two patterns took 0.2s to make, which a phone feels as a stall.
 */
function addNoise(field: Float32Array, columns: number, rows: number, seed: number, weight = 1): Float32Array {
  // A small seeded generator (mulberry32), so every visit gets the same stains.
  let state = seed * 0x9e3779b9;
  const corners = Float32Array.from({ length: columns * rows }, () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  });
  const line = new Float32Array(columns);
  for (let row = 0, at = 0; row < SIZE; row += 1) {
    const y = (row / SIZE) * rows;
    const low = Math.floor(y);
    const high = (low + 1) % rows;
    const fy = (y - low) ** 2 * (3 - 2 * (y - low));
    for (let column = 0; column < columns; column += 1) {
      line[column] = corners[low * columns + column] * (1 - fy) + corners[high * columns + column] * fy;
    }
    for (let column = 0; column < SIZE; column += 1, at += 1) {
      const x = (column / SIZE) * columns;
      const left = Math.floor(x);
      const f = x - left;
      const fx = f * f * (3 - 2 * f);
      field[at] += weight * (line[left] * (1 - fx) + line[(left + 1) % columns] * fx);
    }
  }
  return field;
}

const blank = () => new Float32Array(SIZE * SIZE);

function packed(channels: readonly Float32Array[]): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(SIZE * SIZE * 4);
  channels.forEach((channel, offset) => {
    for (let at = 0; at < channel.length; at += 1) data[at * 4 + offset] = Math.round(Math.min(1, Math.max(0, channel[at])) * 255);
  });
  return data;
}

/** Red: a wall's pale and dark patches. Green: what runs down it. Blue: where its plaster has
 * gone (PLASTER_TILE). Alpha: the dirt on a prop (PROP_TILE). */
export function surfaceWearData(): Uint8Array<ArrayBuffer> {
  return packed([
    addNoise(blank(), 8, 9, 1),
    addNoise(blank(), 54, 4, 2),
    addNoise(addNoise(blank(), 9, 10, 3, 0.84), 56, 60, 4, 0.16),
    addNoise(addNoise(blank(), 14, 14, 5, 0.6), 62, 62, 6, 0.4),
  ]);
}

/** How far each texel is from where `field` passes its middle, metres, and by its sign to which
 * side: a line that wanders like a crack. The height there over its own slope: by the height
 * alone a crack swelled into a blot wherever the noise ran level. */
function distanceToMiddle(field: Float32Array): Float32Array {
  const away = blank();
  const last = SIZE - 1;
  for (let row = 0, at = 0; row < SIZE; row += 1) {
    for (let column = 0; column < SIZE; column += 1, at += 1) {
      const across = field[row * SIZE + ((column + 1) & last)] - field[row * SIZE + ((column - 1) & last)];
      const along = field[((row + 1) & last) * SIZE + column] - field[((row - 1) & last) * SIZE + column];
      const slope = Math.sqrt(across * across + along * along) / (2 * GROUND_TEXEL);
      away[at] = (field[at] - 0.5) / Math.max(slope, 0.02);
    }
  }
  return away;
}

/** Red: how far the nearest crack is, 0.5 on it and CRACK_RANGE to either end. With its sign: a
 * crack is thinner than a texel, and without one it came out as a row of dashes, wherever a
 * texel happened to lie on it. Green: where the top layer is thin. Blue: how mossy the joints
 * are. Alpha: a fine jag, for what breaks unevenly. */
export function groundWearData(): Uint8Array<ArrayBuffer> {
  return packed([
    distanceToMiddle(addNoise(addNoise(blank(), 7, 7, 12, 0.9), 40, 40, 11, 0.1)).map((away) => 0.5 + away / (2 * CRACK_RANGE)),
    addNoise(addNoise(blank(), 13, 13, 14, 0.8), 60, 60, 18, 0.2),
    addNoise(addNoise(blank(), 4, 4, 15, 0.7), 60, 60, 19, 0.3),
    addNoise(blank(), 100, 100, 16),
  ]);
}

/** How far each texel is from the line between its two nearest points of a jittered grid,
 * metres: the net of cracks, like a crocodile's back, that asphalt breaks up in under load. */
function distanceToCraze(): Float32Array {
  const pitch = ASPHALT_TILE / CRAZE_CELLS;
  const jitterX = addNoise(blank(), CRAZE_CELLS, CRAZE_CELLS, 21);
  const jitterZ = addNoise(blank(), CRAZE_CELLS, CRAZE_CELLS, 22);
  const points = new Float32Array(CRAZE_CELLS * CRAZE_CELLS * 2);
  for (let cell = 0; cell < CRAZE_CELLS * CRAZE_CELLS; cell += 1) {
    const at = Math.floor(((Math.floor(cell / CRAZE_CELLS)) * SIZE) / CRAZE_CELLS) * SIZE + Math.floor(((cell % CRAZE_CELLS) * SIZE) / CRAZE_CELLS);
    points[cell * 2] = jitterX[at];
    points[cell * 2 + 1] = jitterZ[at];
  }
  const away = blank();
  for (let row = 0, at = 0; row < SIZE; row += 1) {
    const z = (row / SIZE) * CRAZE_CELLS;
    const cellZ = Math.floor(z);
    for (let column = 0; column < SIZE; column += 1, at += 1) {
      const x = (column / SIZE) * CRAZE_CELLS;
      const cellX = Math.floor(x);
      let nearest = Infinity;
      let second = Infinity;
      for (let dz = -1; dz <= 1; dz += 1) {
        const line = ((cellZ + dz + CRAZE_CELLS) % CRAZE_CELLS) * CRAZE_CELLS;
        for (let dx = -1; dx <= 1; dx += 1) {
          const point = (line + ((cellX + dx + CRAZE_CELLS) % CRAZE_CELLS)) * 2;
          const px = cellX + dx + points[point] - x;
          const pz = cellZ + dz + points[point + 1] - z;
          const apart = px * px + pz * pz;
          if (apart < nearest) { second = nearest; nearest = apart; } else if (apart < second) second = apart;
        }
      }
      away[at] = (Math.sqrt(second) - Math.sqrt(nearest)) * 0.5 * pitch;
    }
  }
  return away;
}

/** Red: the grain of the chippings, in two sizes. Green: how far the nearest craze line is, 1 at
 * CRAZE_RANGE. Blue: spots of oil. Alpha: a raggedness for edges, coarse with a fine jag. */
export function asphaltData(): Uint8Array<ArrayBuffer> {
  return packed([
    addNoise(addNoise(blank(), 22, 22, 31, 0.45), 104, 104, 32, 0.55),
    distanceToCraze().map((away) => away / CRAZE_RANGE),
    addNoise(addNoise(blank(), 17, 17, 33, 0.7), 60, 60, 34, 0.3),
    addNoise(addNoise(blank(), 6, 6, 35, 0.6), 42, 42, 36, 0.4),
  ]);
}

function wearTexture(data: Uint8Array<ArrayBuffer>): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  // One level, not a blend of two: half the reads, and on faint stains the step does not show.
  texture.minFilter = THREE.LinearMipmapNearestFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

let surface: THREE.IUniform<THREE.DataTexture> | null = null;
let ground: THREE.IUniform<THREE.DataTexture> | null = null;
let asphalt: THREE.IUniform<THREE.DataTexture> | null = null;

/** One uniform each, for every material and for the page's lifetime: hand it over by
 * reference, since UniformsUtils.merge would clone the texture and upload it per material. */
export const surfaceWearUniform = () => (surface ??= { value: wearTexture(surfaceWearData()) });
export const groundWearUniform = () => (ground ??= { value: wearTexture(groundWearData()) });
export const asphaltUniform = () => (asphalt ??= { value: wearTexture(asphaltData()) });
