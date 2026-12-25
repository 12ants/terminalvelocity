/**
 * The colour of each horse, drawn from one number: its coat, its mane and tail, and what
 * white it has.
 *
 * Real coats are few, and a horse of any other colour reads as a toy, so the number picks one
 * of them and then moves it a little lighter, darker or redder. White comes on top by chance:
 * a blaze, a stocking on any leg, and now and then the big patches of a pinto.
 *
 * The parts are told apart by the colours horse.glb ships with, all of which are here.
 * Pure: numbers in, bytes out, so every horse can be checked without a renderer.
 */

type Rgb = readonly [number, number, number];

interface Coat {
  name: string;
  /** sRGB hex, as picked by eye. */
  body: number;
  mane: number;
  /** The legs below the knee. */
  legs: number;
  /** How often this one comes up against the others. */
  weight: number;
}

const COATS: readonly Coat[] = [
  { name: 'bay', body: 0x693f29, mane: 0x1c1512, legs: 0x231913, weight: 5 },
  { name: 'chestnut', body: 0x855034, mane: 0x78452c, legs: 0x78462e, weight: 4 },
  { name: 'flaxen chestnut', body: 0x7a4830, mane: 0xcdb08a, legs: 0x70422d, weight: 2 },
  { name: 'black', body: 0x2b2725, mane: 0x171412, legs: 0x1f1b19, weight: 3 },
  { name: 'dark brown', body: 0x4a3224, mane: 0x1a1310, legs: 0x2a1d16, weight: 3 },
  { name: 'dapple grey', body: 0x9b9a97, mane: 0x55534f, legs: 0x5f5d5a, weight: 3 },
  { name: 'white', body: 0xdedad0, mane: 0xcfc9bb, legs: 0xc9c3b6, weight: 2 },
  { name: 'palomino', body: 0xc79a5a, mane: 0xeadfc6, legs: 0xc29a62, weight: 3 },
  { name: 'buckskin', body: 0xb9935f, mane: 0x231b15, legs: 0x2c221a, weight: 2 },
  { name: 'fjord dun', body: 0xc4ab82, mane: 0x4a3c2e, legs: 0x6b5842, weight: 2 },
  { name: 'red roan', body: 0x9c7a70, mane: 0x5a3228, legs: 0x5c382e, weight: 2 },
];
const WHITE = 0xe6e0d4;
const HOOF = 0x3a302a;
const MUZZLE = 0x2a211d;

export type HorsePart = 'body' | 'hoof' | 'muzzle' | 'mane' | 'blaze' | 'eye';

/** The model's own colours, linear bytes as the file holds them, and what each one is. */
const PARTS: ReadonlyMap<number, HorsePart> = new Map(([
  [97, 27, 10, 'body'], [26, 6, 3, 'hoof'], [27, 10, 9, 'muzzle'], [12, 3, 2, 'mane'], [133, 73, 38, 'blaze'], [10, 3, 2, 'eye'],
] as const).map(([r, g, b, part]) => [(r << 16) | (g << 8) | b, part]));

export function horsePartOf(r: number, g: number, b: number): HorsePart | null {
  return PARTS.get((r << 16) | (g << 8) | b) ?? null;
}

/** A 32-bit mix of a seed and a salt, 0 to 1. */
export function horseChance(seed: number, salt: number): number {
  let h = Math.imul(seed ^ Math.imul(salt + 1, 0x9e3779b1), 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  h = Math.imul(h, 0x27d4eb2d);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const linear = (byte: number) => {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const rgb = (hex: number): Rgb => [linear((hex >> 16) & 255), linear((hex >> 8) & 255), linear(hex & 255)];

export interface HorseCoat {
  name: string;
  body: Rgb;
  mane: Rgb;
  legs: Rgb;
  blaze: boolean;
  /** A white stocking per leg, in HORSE_LEGS order: how high it goes, metres, or 0. */
  stockings: readonly [number, number, number, number];
  pinto: boolean;
  seed: number;
}

export function horseCoat(seed: number): HorseCoat {
  const total = COATS.reduce((sum, coat) => sum + coat.weight, 0);
  let pick = horseChance(seed, 1) * total;
  const coat = COATS.find((each) => (pick -= each.weight) < 0) ?? COATS[0];
  const light = 0.78 + horseChance(seed, 2) * 0.5;
  const warm = (horseChance(seed, 3) - 0.5) * 0.24;
  const shade = (hex: number, by: number): Rgb => {
    const [r, g, b] = rgb(hex);
    return [Math.min(1, r * by * (1 + warm)), Math.min(1, g * by), Math.min(1, b * by * (1 - warm))];
  };
  const pinto = coat.name !== 'white' && horseChance(seed, 4) < 0.22;
  const stocking = (leg: number) => (horseChance(seed, 10 + leg) < (pinto ? 0.85 : 0.3) ? 0.16 + horseChance(seed, 20 + leg) * 0.3 : 0);
  return {
    name: coat.name,
    body: shade(coat.body, light), mane: shade(coat.mane, 0.85 + horseChance(seed, 5) * 0.3), legs: shade(coat.legs, light),
    blaze: horseChance(seed, 6) < 0.5, stockings: [stocking(0), stocking(1), stocking(2), stocking(3)], pinto, seed,
  };
}

/** Smooth lumps about half a metre across, -1 to 1: a pinto's patches. */
function patches(x: number, y: number, z: number, seed: number): number {
  const a = horseChance(seed, 30) * 6.3;
  const b = horseChance(seed, 31) * 6.3;
  const c = horseChance(seed, 32) * 6.3;
  return (Math.sin(z * 5.1 + a + x * 2.3) + Math.sin(y * 6.3 + b - z * 2.9) + Math.sin(x * 7.7 + c + z * 3.7)) / 3;
}

/**
 * The colour of one vertex, linear 0 to 1: `part` is what the model says it is, the place is
 * its bind-pose one in metres, and `leg` the leg it is on in HORSE_LEGS order, or -1.
 */
export function coatColour(coat: HorseCoat, part: HorsePart, x: number, y: number, z: number, leg: number): Rgb {
  if (part === 'eye') return rgb(0x0c0a09);
  if (part === 'mane') return coat.mane;
  if (part === 'muzzle') return coat.blaze && y < 1.3 ? rgb(0x8a6a62) : rgb(MUZZLE);
  if (part === 'blaze') {
    if (z < 0) return coat.mane;
    return coat.blaze ? rgb(WHITE) : coat.body;
  }
  if (part === 'hoof' && leg < 0) return rgb(HOOF);
  if (leg >= 0) {
    if (part === 'hoof') return rgb(coat.stockings[leg] > 0 ? 0x8b7a66 : HOOF);
    if (coat.stockings[leg] > 0) return rgb(WHITE);
    return coat.legs;
  }
  if (coat.pinto && patches(x, y, z, coat.seed) > 0.12) return rgb(WHITE);
  return coat.body;
}
