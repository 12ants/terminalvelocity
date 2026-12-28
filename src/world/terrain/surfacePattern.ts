/**
 * What breaks up a patch of ground: the light and dry patches across a lawn, tussocks in
 * a meadow, a pitch's mowing stripes, a field's rows, the plots of an allotment, the
 * flowers in a bed.
 *
 * Every landuse polygon and the ground under them were one flat colour edge to edge, and
 * the only detail they had (the grass normal map) is off under the PS2 look, which is the
 * default: a lawn, a field and a forest floor read as sheets of painted card. This tints
 * the colour instead, which survives a 448-line frame where a bump does not.
 *
 * In world space, like the paving's weathering (roads/pavements.ts): no UVs, and the broad
 * patches run on across a polygon's edge onto the verge beside it, so the seam is no change
 * of pattern; the colour itself runs across it from a map of the ground (groundBlend.ts). The noise is one small shared tile
 * (getSurfaceNoise); the plots and flowers are hashed per cell. Every detail finer than the
 * broad patches fades with the pixel's footprint, so nothing turns to shimmer as it
 * recedes. One program for every landuse polygon and the ground; the pattern is in each
 * material's uniforms.
 */
import * as THREE from 'three';

import { minAreaOrientedRect } from '@/world/orientedRect';
import { currentRegion, type Region } from '@/world/region';
import { getWindUniforms, windGlsl } from '@/world/render/wind';
import type { LocalPoint } from '@/world/types';
import { BLEND_WARP, createGroundBlendUniforms, GROUND_BLEND_PARS_GLSL, type GroundBlendUniforms } from './groundBlend';
import { groundCareOf, groundColors, regionalGround, type GroundCare } from './regionalGround';

export interface SurfaceStripes {
  /** Lightness swing either way, as a fraction. */
  amplitude: number;
  /** Metres from one stripe to the next of the same shade. */
  period: number;
  /** Which way the stripes lie against the polygon's long side: a pitch is mown across,
   * a field is sown along. */
  runs: 'across' | 'along';
}

export interface SurfacePlots {
  /** Lightness swing either way between one plot and the next, as a fraction. */
  amplitude: number;
  /** Metres, across the stripes' direction and along it. */
  length: number;
  width: number;
  /** Share of plots left as bare soil. */
  bare: number;
}

/** The blades that grow out of a surface close to (grassTufts.ts). */
export interface SurfaceTufts {
  /** Metres, a tuft's tallest blade at its middle height. */
  height: number;
  /** Share of the tufts' places with one standing in it, 0..1. */
  density: number;
}

export interface SurfacePattern {
  /** Lightness swing of the broad patches, tens of metres across, either way, at their
   * strongest: the lightest and darkest twentieth of the ground. */
  patches: number;
  /** How far the driest of those patches go toward straw, 0..1. */
  dry: number;
  /** How far the lowest of them go toward a damp, dark ground, 0..1. */
  damp: number;
  /** Lightness swing of the clumps a few metres across, at their strongest: tussocks,
   * bushes, stones. */
  clumps: number;
  /** How far the lowest patches go toward a lawn, 0..1: the grass between the blocks of a
   * suburb's yard, where the map draws the whole yard one built colour. */
  lawn: number;
  /** Share of half-metre cells with a flower in them. */
  flecks: number;
  stripes?: SurfaceStripes;
  plots?: SurfacePlots;
  /** Blades standing in it; none where absent. Its lawn grows LAWN_TUFTS as well. */
  tufts?: SurfaceTufts;
  /** How plainly the wind's gusts show on its colour, rolling across it, 0..1: a meadow's
   * long grass pressed flat shows its paler side, a mown lawn's does not. */
  sway: number;
}

const pattern = (patches: number, dry: number, damp: number, clumps: number, extra: Partial<SurfacePattern> = {}): SurfacePattern => ({
  patches, dry, damp, clumps, lawn: 0, flecks: 0, sway: 0, ...extra,
});
const tufts = (height: number, density: number): SurfaceTufts => ({ height, density });

/** The blades of a lawn, wherever a surface's lawn patches are (SurfacePattern.lawn). */
export const LAWN_TUFTS: SurfaceTufts = tufts(0.15, 1);

/** Mown grass: clear sunlit and shaded patches so parks read as living turf. */
const MOWN = pattern(0.11, 0.18, 0.06, 0.08, { flecks: 0.004, tufts: tufts(0.16, 0.9) });
/** Grass the map says nothing more about: a verge, a bank, a strip between blocks. */
const ROUGH = pattern(0.13, 0.28, 0.08, 0.1, { flecks: 0.006, tufts: tufts(0.18, 1), sway: 0.5 });
const LONG_GRASS = pattern(0.14, 0.34, 0.08, 0.12, { flecks: 0.018, tufts: tufts(0.36, 1), sway: 1 });
const BUSHES = pattern(0.13, 0.18, 0.1, 0.17, { tufts: tufts(0.22, 0.55), sway: 0.3 });
/** Grass in the clearings, not under the canopy: a forest floor is needles and moss. */
const FOREST_FLOOR = pattern(0.15, 0.24, 0.2, 0.16, { tufts: tufts(0.2, 0.3) });
/** Reeds and sedge. */
const WET = pattern(0.1, 0.12, 0.36, 0.13, { tufts: tufts(0.45, 0.85), sway: 0.7 });
const SAND = pattern(0.06, 0, 0.18, 0.05);
/** Raked by feet: paler and darker a few metres across, and nothing grows in it. */
const PLAY_SAND = pattern(0.08, 0, 0.12, 0.12);
/** Nacka's granite, with grass in its cracks. */
const ROCK = pattern(0.12, 0.12, 0.2, 0.13, { tufts: tufts(0.12, 0.15) });
const WORN = pattern(0.1, 0.24, 0.07, 0.08, { lawn: 0.18, tufts: tufts(0.12, 0.12) });
/** A yard, a school's grounds, a car park's margins: blends stone variation and courtyard grass. */
const BUILT = pattern(0.1, 0.18, 0.08, 0.09, { lawn: 0.38 });
/** Weeds. */
const WASTE = pattern(0.12, 0.25, 0.1, 0.11, { lawn: 0.16, tufts: tufts(0.26, 0.3), sway: 0.3 });
const PITCH = pattern(0.04, 0.1, 0, 0.03, { stripes: { amplitude: 0.06, period: 5.5, runs: 'across' }, tufts: tufts(0.07, 0.85) });

/** By OSM tag where the map gives one (WorldArea.cover), else by class. */
const SURFACE_PATTERNS: Readonly<Record<string, SurfacePattern>> = {
  grass: ROUGH, park: MOWN, garden: pattern(0.05, 0.1, 0.02, 0.05, { flecks: 0.012, tufts: tufts(0.15, 0.8) }),
  village_green: MOWN, recreation_ground: MOWN,
  meadow: LONG_GRASS, grassland: LONG_GRASS,
  heath: pattern(0.09, 0.22, 0.04, 0.11, { flecks: 0.01, tufts: tufts(0.2, 0.75), sway: 0.6 }),
  flowerbed: pattern(0.04, 0, 0, 0.07, { flecks: 0.12, tufts: tufts(0.12, 0.5) }),
  scrub: BUSHES, shrubbery: BUSHES,
  allotments: pattern(0.04, 0.08, 0, 0.05, { plots: { amplitude: 0.07, length: 9, width: 4.5, bare: 0.22 }, tufts: tufts(0.14, 0.45) }),
  golf_course: pattern(0.03, 0.06, 0, 0.02, { stripes: { amplitude: 0.03, period: 8, runs: 'across' }, tufts: tufts(0.08, 0.9) }),
  pitch: PITCH,
  stadium: { ...PITCH, stripes: { amplitude: 0.03, period: 5.5, runs: 'across' } },
  playground: PLAY_SAND, dog_park: WORN, track: pattern(0.02, 0, 0, 0.02),
  cemetery: MOWN, grave_yard: MOWN,
  wood: FOREST_FLOOR, forest: FOREST_FLOOR,
  wetland: WET, marsh: WET, bog: WET, swamp: WET, reedbed: WET, wet_meadow: WET,
  sand: SAND, beach: SAND,
  rock: ROCK, bare_rock: ROCK, scree: ROCK,
  farmland: pattern(0.07, 0.2, 0.03, 0.03, { stripes: { amplitude: 0.05, period: 3.5, runs: 'along' }, tufts: tufts(0.3, 0.9), sway: 0.9 }),
  orchard: pattern(0.05, 0.14, 0, 0.04, { stripes: { amplitude: 0.06, period: 5, runs: 'along' }, tufts: tufts(0.14, 0.95), sway: 0.3 }),
  vineyard: pattern(0.04, 0.14, 0, 0.03, { stripes: { amplitude: 0.06, period: 2.6, runs: 'along' }, tufts: tufts(0.1, 0.6) }),
  farmyard: WASTE, brownfield: WASTE, construction: WASTE, quarry: WASTE, landfill: WASTE,
  railway: pattern(0.05, 0.1, 0.03, 0.07, { tufts: tufts(0.18, 0.15) }),
};

/** The pattern for a polygon of this class and cover. Anything unnamed is built ground. */
export function surfacePatternFor(kind: string, cover?: string): SurfacePattern {
  const named = cover !== undefined && SURFACE_PATTERNS[cover] ? cover : kind;
  return asGrown(SURFACE_PATTERNS[named] ?? BUILT, groundCareOf(named) ?? 'earth');
}

/** Thinned patterns by the one they came from: drawing tells two surfaces apart by identity,
 * so a kind must get the same one each time. */
const thinned = new Map<Region, Map<SurfacePattern, SurfacePattern>>();

/** `surface` with the grass this region grows (regionalGround.ts); itself where it grows as
 * much as the table says, and where someone waters it. */
function asGrown(surface: SurfacePattern, care: GroundCare): SurfacePattern {
  const { lawnShare, wildTufts } = regionalGround();
  if (care === 'tended' || care === 'sown' || (lawnShare === 1 && wildTufts === 1)) return surface;
  const region = currentRegion();
  let kept = thinned.get(region);
  if (!kept) thinned.set(region, kept = new Map());
  let grown = kept.get(surface);
  if (!grown) {
    kept.set(surface, grown = {
      ...surface,
      lawn: surface.lawn * lawnShare,
      flecks: surface.flecks * wildTufts,
      sway: surface.sway * wildTufts,
      ...(surface.tufts ? { tufts: tufts(surface.tufts.height, surface.tufts.density * wildTufts) } : {}),
    });
  }
  return grown;
}

/** How much of a yard's lawn the city takes away where it is fully city. Not all of it:
 * the density counts a suburb of large slab blocks as city as surely as the stone city,
 * and the grass between those blocks is most of what is seen of them. */
const CITY_LAWN_LOSS = 0.3;

/** The share of its lawn a surface keeps where the ground takes on `cityShare` of the
 * city (groundTone.ts's cityShare, 0..1): fewer lawns as the colour greys, since a stone
 * city's yards are paved more than grown. */
export function lawnInTown(cityShare: number): number {
  return 1 - CITY_LAWN_LOSS * Math.min(1, Math.max(0, cityShare));
}

/** The pattern of a polygon that takes on `cityShare` of the city; itself where it takes on
 * none. */
export function surfaceInTown(surface: SurfacePattern, cityShare: number): SurfacePattern {
  if (!(cityShare > 0) || surface.lawn === 0) return surface;
  return { ...surface, lawn: surface.lawn * lawnInTown(cityShare) };
}

/** `surface` with no gusts rolling across it: the wind is the grass's, and a world drawn
 * without the grass (RenderOptions.grass) skips the fetch the gusts cost every pixel of a
 * meadow. */
export function stillSurface(surface: SurfacePattern): SurfacePattern {
  return surface.sway === 0 ? surface : { ...surface, sway: 0 };
}

/** The bare ground between the polygons (groundTone.ts gives its colour): kept subtle
 * so bare ground and mapped landuse merge without visible boundary jumps. */
const BARE_GROUND = pattern(0.07, 0.18, 0.04, 0.04, { lawn: 0.35, tufts: tufts(0.14, 0.06) });
export const groundPattern = (): SurfacePattern => asGrown(BARE_GROUND, 'wild');

/** The per-vertex attribute withGroundSurface scales the ground's lawn by: lawnInTown at
 * the vertex, since one ground mesh runs from the suburbs into the stone city. */
export const SURFACE_LAWN_ATTRIBUTE = 'surfaceLawn';

/** The per-vertex attributes withVertexPatterns reads a pattern from: (patches, dry, damp,
 * clumps), and (flecks, lawn, sway, how far it takes the ground's map: uSurfaceBlend). */
export const SURFACE_TONE_ATTRIBUTE = 'surfaceTone';
export const SURFACE_GROWTH_ATTRIBUTE = 'surfaceGrowth';

/**
 * Lays `surface` in a geometry's vertices, for withVertexPatterns: all of it but the stripes
 * and plots, which want a frame of the polygon's own. Every part of a pattern is a share of
 * one, so sixteen bits a part are more than the eye asks, in half the bytes of floats.
 */
export function layVertexPattern(geometry: THREE.BufferGeometry, surface: SurfacePattern, blended = true): void {
  const count = geometry.getAttribute('position').count;
  const lay = (name: string, parts: readonly number[]) => {
    const value = parts.map((part) => Math.round(Math.min(1, Math.max(0, part)) * 65_535));
    const values = new Uint16Array(count * 4);
    for (let at = 0; at < values.length; at += 1) values[at] = value[at % 4];
    geometry.setAttribute(name, new THREE.BufferAttribute(values, 4, true));
  };
  lay(SURFACE_TONE_ATTRIBUTE, [surface.patches, surface.dry, surface.damp, surface.clumps]);
  lay(SURFACE_GROWTH_ATTRIBUTE, [surface.flecks, surface.lawn, surface.sway, blended ? 1 : 0]);
}

/** Where a pattern's stripes and plots are laid from: the polygon's own lines. */
export interface SurfaceFrame {
  /** Unit vector the stripes step along, x and z. */
  direction: LocalPoint;
  /** The stripes and plots are counted from here, so a pitch's halfway line is a stripe's
   * edge and two allotments side by side are not laid out the same. */
  centre: LocalPoint;
}

/**
 * The frame a polygon's stripes and plots are laid in, off its smallest enclosing
 * rectangle; null where the pattern has neither, so a lawn or a wood never pays for the
 * rectangle. Taken off the whole polygon, before anything is cut out of it, so the pieces
 * of one field keep one set of rows.
 */
export function surfaceFrameFor(ring: readonly LocalPoint[], surface: SurfacePattern): SurfaceFrame | null {
  if ((!surface.stripes && !surface.plots) || ring.length < 3) return null;
  const rect = minAreaOrientedRect(ring);
  const longAngle = rect.halfWidth >= rect.halfDepth ? rect.angle : rect.angle + Math.PI / 2;
  // A pitch is mown in stripes across it, so they step along its length; a field's rows run
  // along it, and step across.
  const angle = surface.stripes?.runs === 'along' ? longAngle + Math.PI / 2 : longAngle;
  return { direction: { x: Math.cos(angle), z: Math.sin(angle) }, centre: { ...rect.center } };
}

/** Where withSurfacePattern leaves a material's pattern uniforms, as withLampPools leaves
 * its own: the program is shared, so these are the only thing telling two apart. */
export const SURFACE_UNIFORMS_KEY = 'surfaceUniforms';

export interface SurfaceUniforms {
  [name: string]: THREE.IUniform;
  /** (patches, dry, damp, clumps) */
  uSurfaceTone: THREE.IUniform<THREE.Vector4>;
  /** (stripe amplitude, stripes per metre, plot amplitude, flecks) */
  uSurfaceMarks: THREE.IUniform<THREE.Vector4>;
  /** (direction x, direction z, centre x, centre z) */
  uSurfaceFrame: THREE.IUniform<THREE.Vector4>;
  /** (plots per metre along, plots per metre across, share of bare plots) */
  uSurfacePlots: THREE.IUniform<THREE.Vector3>;
  uSurfaceLawn: THREE.IUniform<number>;
  /** The region's (regionalGround.ts), linear. */
  uSurfaceLawnColor: THREE.IUniform<THREE.Color>;
  uSurfaceSway: THREE.IUniform<number>;
  uSurfaceNoise: THREE.IUniform<THREE.Texture>;
  /** How far the surface takes its colour and lawn from the ground's map (groundBlend.ts)
   * rather than its own, 0..1. */
  uSurfaceBlend: THREE.IUniform<number>;
}

export function surfaceUniforms(surface: SurfacePattern, frame: SurfaceFrame | null = null, blended = true): SurfaceUniforms {
  // Stripes and plots need a frame to be laid in; without one they are left off.
  const stripes = frame ? surface.stripes : undefined;
  const plots = frame ? surface.plots : undefined;
  return {
    uSurfaceTone: { value: new THREE.Vector4(surface.patches, surface.dry, surface.damp, surface.clumps) },
    uSurfaceMarks: {
      value: new THREE.Vector4(stripes?.amplitude ?? 0, stripes ? 1 / stripes.period : 0, plots?.amplitude ?? 0, surface.flecks),
    },
    uSurfaceFrame: {
      value: new THREE.Vector4(frame?.direction.x ?? 1, frame?.direction.z ?? 0, frame?.centre.x ?? 0, frame?.centre.z ?? 0),
    },
    uSurfacePlots: { value: new THREE.Vector3(plots ? 1 / plots.length : 0, plots ? 1 / plots.width : 0, plots?.bare ?? 0) },
    uSurfaceLawn: { value: surface.lawn },
    uSurfaceLawnColor: { value: groundColors().lawn },
    uSurfaceSway: { value: surface.sway },
    uSurfaceNoise: { value: getSurfaceNoise() },
    uSurfaceBlend: { value: blended ? 1 : 0 },
  };
}

/** Texels along a side of the noise tile. */
const NOISE_SIZE = 128;
/** Lattice cells along a side of the tile for each octave of the broad patches (red) and
 * for the clumps (green). Whole numbers, so the tile wraps without a seam. */
const BROAD_OCTAVES = [{ cells: 5, weight: 0.65 }, { cells: 13, weight: 0.35 }] as const;
const CLUMP_CELLS = 16;
/** The spread each channel is stretched to about its middle: a standard deviation of an
 * eighth, so four of them either way fit in a byte. */
export const SURFACE_NOISE_SPREAD = 0.125;

/** Tiny deterministic LCG, as grassTexture.ts's: the same noise on every load. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4_294_967_296;
  };
}

/** Value noise over a wrapping lattice of `cells` a side, smoothstepped between lattice
 * points and sampled at `size` texels a side. */
function wrappedValueNoise(size: number, cells: number, seed: number): Float32Array {
  const random = createRng(seed);
  const lattice = Float32Array.from({ length: cells * cells }, random);
  const out = new Float32Array(size * size);
  const ease = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y += 1) {
    const v = (y / size) * cells;
    const y0 = Math.floor(v);
    const ty = ease(v - y0);
    for (let x = 0; x < size; x += 1) {
      const u = (x / size) * cells;
      const x0 = Math.floor(u);
      const tx = ease(u - x0);
      const at = (cx: number, cy: number) => lattice[(cy % cells) * cells + (cx % cells)];
      const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
      const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
      out[y * size + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

/** Stretched about its own mean to SURFACE_NOISE_SPREAD, so the shader can count in
 * standard deviations whatever the octaves add up to. */
function normalized(values: Float32Array): Float32Array {
  let sum = 0;
  for (const value of values) sum += value;
  const mean = sum / values.length;
  let squares = 0;
  for (const value of values) squares += (value - mean) ** 2;
  const scale = SURFACE_NOISE_SPREAD / Math.sqrt(squares / values.length);
  return values.map((value) => 0.5 + (value - mean) * scale);
}

let surfaceNoise: THREE.DataTexture | null = null;

/**
 * The noise every surface pattern is read from: a tile of the broad patches' octaves in
 * red and the clumps in green. A texture rather than noise worked out per pixel: hashing
 * the two octaves of value noise doubled what a lawn cost to shade under SwiftShader, where
 * two fetches cost a fraction of it, and the mipmaps fade the noise to its middle as it
 * recedes instead of letting it alias.
 */
export function getSurfaceNoise(): THREE.DataTexture {
  if (surfaceNoise) return surfaceNoise;
  const size = NOISE_SIZE;
  const broad = new Float32Array(size * size);
  BROAD_OCTAVES.forEach(({ cells, weight }, index) => {
    const octave = wrappedValueNoise(size, cells, 0x51ed270b + index * 0x9e3779b9);
    for (let texel = 0; texel < broad.length; texel += 1) broad[texel] += octave[texel] * weight;
  });
  const red = normalized(broad);
  const green = normalized(wrappedValueNoise(size, CLUMP_CELLS, 0x2545f491));
  const data = new Uint8Array(size * size * 4);
  const byte = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);
  for (let texel = 0; texel < size * size; texel += 1) {
    data[texel * 4] = byte(red[texel]);
    data[texel * 4 + 1] = byte(green[texel]);
    data[texel * 4 + 2] = 128;
    data[texel * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  // One mip level a fetch, not a blend of two: the noise is smooth enough that the step
  // between levels does not show, and under SwiftShader the blend cost a third again.
  texture.minFilter = THREE.LinearMipmapNearestFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  surfaceNoise = texture;
  return texture;
}

/** Metres across a broad patch: a lawn's dry corner, a damp hollow in a wood. */
const PATCH_SIZE = 34;
/** Metres across a clump. */
const CLUMP_SIZE = 3.1;
/** Metres across the cell a flower may stand in. */
const FLECK_CELL = 0.5;
/** The noise tile is laid twice for the broad patches, the second larger and turned off
 * the first by an angle no repeat of either lines up with: summed, the two never repeat
 * within sight, where one tile would repeat every 170 m. */
const BROAD_TILE = PATCH_SIZE * BROAD_OCTAVES[0].cells;
const BROAD_SECOND_SCALE = 1.37;
const BROAD_SECOND_TURN = 0.62;
const BROAD_WEIGHTS = [0.6, 0.4] as const;
/** The spread of the two layings summed, which are as good as independent. */
const BROAD_SPREAD = SURFACE_NOISE_SPREAD * Math.hypot(...BROAD_WEIGHTS);
const CLUMP_TILE = CLUMP_SIZE * CLUMP_CELLS;

/** The noise tile's channel at texture coordinates (u, v), filtered as the GPU filters its
 * finest level: bilinear between texel centres, wrapping. */
function noiseTexel(channel: 0 | 1, u: number, v: number): number {
  const data = getSurfaceNoise().image.data as Uint8Array;
  const size = NOISE_SIZE;
  const x = u * size - 0.5;
  const y = v * size - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const tx = x - x0;
  const ty = y - y0;
  const at = (cx: number, cy: number) => data[((((cy % size) + size) % size) * size + (((cx % size) + size) % size)) * 4 + channel];
  const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
  const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
  return (top + (bottom - top) * ty) / 255;
}

/** The broad patches and the clumps at a point, in standard deviations of the noise. */
export interface SurfaceNoise {
  spread: number;
  clump: number;
  /** Metres the ground's map is read off to the side by (groundBlend.ts). */
  warpX: number;
  warpZ: number;
}

const COS_TURN = Math.cos(BROAD_SECOND_TURN);
const SIN_TURN = Math.sin(BROAD_SECOND_TURN);

/**
 * The noise the pattern reads at (x, z), as the shader reads it close to: for what grows
 * out of the ground (grassGround.ts), whose colour has to be the ground's under it. The
 * same coordinates as SURFACE_FRAGMENT, its mat2 written out (GLSL's is column-major).
 */
export function surfaceNoiseAt(x: number, z: number, out: SurfaceNoise): SurfaceNoise {
  const second = 1 / (BROAD_TILE * BROAD_SECOND_SCALE);
  const one = noiseTexel(0, x / BROAD_TILE, z / BROAD_TILE);
  const other = noiseTexel(0, (COS_TURN * x + SIN_TURN * z) * second + 0.31, (-SIN_TURN * x + COS_TURN * z) * second + 0.31);
  const broad = one * BROAD_WEIGHTS[0] + other * BROAD_WEIGHTS[1];
  out.warpX = (one - 0.5) * BLEND_WARP;
  out.warpZ = (other - 0.5) * BLEND_WARP;
  out.spread = (broad - 0.5) / BROAD_SPREAD;
  out.clump = (noiseTexel(1, x / CLUMP_TILE + 0.57, z / CLUMP_TILE + 0.57) - 0.5) / SURFACE_NOISE_SPREAD;
  return out;
}

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};
const clampSpread = (value: number) => Math.min(2, Math.max(-2, value));

/**
 * The colour `surface` lays over `color` (linear, changed in place) where the noise is
 * `at`, close to: the lawn, the patches, the dry and the damp and the clumps, as
 * SURFACE_FRAGMENT lays them; not the stripes, plots or flowers, which are finer than what
 * asks. `lawn` is the surface's lawn where it is (surfaceInTown's, or the ground's scaled
 * by its vertex). Returns the share of lawn laid.
 */
export function surfaceColorAt(surface: SurfacePattern, lawn: number, at: SurfaceNoise, color: THREE.Color): number {
  const lawnShare = lawn * (1 - smoothstep(-0.5, 0.4, at.spread));
  color.lerp(groundColors().lawn, lawnShare);
  const tint = (1 + clampSpread(at.spread) * 0.5 * surface.patches) * (1 + clampSpread(at.clump) * 0.5 * surface.clumps);
  const dry = surface.dry * smoothstep(0.3, 1.5, at.spread);
  const damp = surface.damp * (1 - smoothstep(-1.5, -0.3, at.spread));
  color.r *= tint * (1 + (DRY_TINT[0] - 1) * dry) * (1 + (DAMP_TINT[0] - 1) * damp);
  color.g *= tint * (1 + (DRY_TINT[1] - 1) * dry) * (1 + (DAMP_TINT[1] - 1) * damp);
  color.b *= tint * (1 + (DRY_TINT[2] - 1) * dry) * (1 + (DAMP_TINT[2] - 1) * damp);
  return lawnShare;
}

/** Subtle dry and damp tints so patches blend across surfaces without harsh blotches. */
const DRY_TINT = [1.10, 1.03, 0.87] as const;
const DAMP_TINT = [0.84, 0.88, 0.89] as const;

const linear = (hex: number): string => {
  const color = new THREE.Color(hex);
  return `vec3(${color.r.toFixed(4)}, ${color.g.toFixed(4)}, ${color.b.toFixed(4)})`;
};
/** Turned-over soil in a bare allotment plot, sRGB. */
const SOIL = linear(0x5e4c39);
/** Buttercups, daisies, cranesbill and campion: what flowers a Stockholm lawn or bed. */
const FLOWERS = [linear(0xe8c22a), linear(0xeeeee6), linear(0x9a62c4), linear(0xd2433a)] as const;

/** How much lighter a meadow is under a gust of one standard deviation in a full wind. */
const GUST_SHEEN = 0.05;

const BROAD_TURN = `mat2(${Math.cos(BROAD_SECOND_TURN).toFixed(4)}, ${(-Math.sin(BROAD_SECOND_TURN)).toFixed(4)}, ${Math.sin(BROAD_SECOND_TURN).toFixed(4)}, ${Math.cos(BROAD_SECOND_TURN).toFixed(4)})`;
const vec3 = (values: readonly number[]) => `vec3(${values.map((value) => value.toFixed(3)).join(', ')})`;
const glslFloat = (value: number) => value.toFixed(4);

const SURFACE_VERTEX_PARS = /* glsl */ `
varying vec2 vSurfaceWorld;
#ifdef SURFACE_LAWN_ATTRIBUTE
attribute float ${SURFACE_LAWN_ATTRIBUTE};
varying float vSurfaceLawn;
#endif
#ifdef SURFACE_PATTERN_ATTRIBUTES
attribute vec4 ${SURFACE_TONE_ATTRIBUTE};
attribute vec4 ${SURFACE_GROWTH_ATTRIBUTE};
varying vec4 vSurfaceTone;
varying vec4 vSurfaceGrowth;
#endif
`;

const SURFACE_VERTEX = /* glsl */ `
vSurfaceWorld = (modelMatrix * vec4(transformed, 1.0)).xz;
#ifdef SURFACE_LAWN_ATTRIBUTE
vSurfaceLawn = ${SURFACE_LAWN_ATTRIBUTE};
#endif
#ifdef SURFACE_PATTERN_ATTRIBUTES
vSurfaceTone = ${SURFACE_TONE_ATTRIBUTE};
vSurfaceGrowth = ${SURFACE_GROWTH_ATTRIBUTE};
#endif
`;

const SURFACE_FRAGMENT_PARS = /* glsl */ `
varying vec2 vSurfaceWorld;
uniform vec4 uSurfaceTone;
uniform vec4 uSurfaceMarks;
uniform vec4 uSurfaceFrame;
uniform vec3 uSurfacePlots;
uniform float uSurfaceLawn;
uniform vec3 uSurfaceLawnColor;
uniform float uSurfaceSway;
uniform sampler2D uSurfaceNoise;
uniform float uSurfaceBlend;
${GROUND_BLEND_PARS_GLSL}#ifdef SURFACE_LAWN_ATTRIBUTE
varying float vSurfaceLawn;
#endif
#ifdef SURFACE_PATTERN_ATTRIBUTES
varying vec4 vSurfaceTone;
varying vec4 vSurfaceGrowth;
#endif
${windGlsl(SURFACE_NOISE_SPREAD)}// For the plots and the flowers, which want one random number per cell. No sin(): its
// argument here is a world coordinate kilometres out, where some GPUs lose enough precision
// to draw the noise as blocks.
float surfaceHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// 1 while a pixel spans well under one unit of 'footprint''s coordinate, 0 once it spans
// half of one: detail on that scale aliases to a shimmer long before it is too small to see.
float surfaceVisible(float footprint) {
  return 1.0 - smoothstep(0.2, 0.5, footprint);
}
`;

export interface GroundLookUniforms extends GroundBlendUniforms {
  uSurfaceNoise: THREE.IUniform<THREE.Texture>;
  uSurfaceLawnColor: THREE.IUniform<THREE.Color>;
}

/** What GROUND_LOOK_GLSL reads, off a build's map of the ground. */
export function groundLookUniforms(ground: GroundBlendUniforms = createGroundBlendUniforms()): GroundLookUniforms {
  return Object.assign(ground, { uSurfaceNoise: { value: getSurfaceNoise() }, uSurfaceLawnColor: { value: groundColors().lawn } });
}

/**
 * `groundLook(worldXZ, own)`: the colour of the open ground there as SURFACE_FRAGMENT lays it,
 * for another surface's shader to run out into it (a road's edge, roadStyle.ts), and `own` where
 * the build has no map of it. Without the clumps: finer than a road's edge is wide.
 */
export const GROUND_LOOK_GLSL = /* glsl */ `
uniform sampler2D uSurfaceNoise;
uniform vec3 uSurfaceLawnColor;
${GROUND_BLEND_PARS_GLSL}
/** The broad patches' two layings, 0..1 each. */
vec2 surfaceLayings(vec2 at) {
  return vec2(
    textureLod(uSurfaceNoise, at * ${glslFloat(1 / BROAD_TILE)}, 0.0).r,
    textureLod(uSurfaceNoise, ${BROAD_TURN} * at * ${glslFloat(1 / (BROAD_TILE * BROAD_SECOND_SCALE))} + 0.31, 0.0).r
  );
}
/** Both together, in standard deviations. */
float surfaceSpread(vec2 layings) {
  return (dot(layings, vec2(${BROAD_WEIGHTS.map(glslFloat).join(', ')})) - 0.5) * ${glslFloat(1 / BROAD_SPREAD)};
}
/** The broad patches from one laying alone, in standard deviations, for a surface that breaks it
 * up with surfacePatches: a read less, on what fills most of a street's picture. */
float surfaceBroad(vec2 at) {
  return (textureLod(uSurfaceNoise, at * ${glslFloat(1 / BROAD_TILE)}, 0.0).r - 0.5) * ${glslFloat(1 / SURFACE_NOISE_SPREAD)};
}
/** Patches of a few metres, likewise: the same noise laid five times closer, turned off it. */
float surfacePatches(vec2 at) {
  return (textureLod(uSurfaceNoise, mat2(0.8, 0.6, -0.6, 0.8) * at * ${glslFloat(5 / BROAD_TILE)} + 0.17, 0.0).r - 0.5) * ${glslFloat(1 / SURFACE_NOISE_SPREAD)};
}
vec3 groundLook(vec2 at, vec3 own) {
  if (uGroundBlendFrame.w <= 0.0) return own;
  vec2 layings = surfaceLayings(at);
  float spread = surfaceSpread(layings);
  vec2 blendAt = clamp((at + (layings - 0.5) * ${glslFloat(BLEND_WARP)} - uGroundBlendFrame.xy) * uGroundBlendFrame.z, 0.0, 1.0);
  vec4 blended = textureLod(uGroundBlend, blendAt, 0.0);
  vec3 look = mix(blended.rgb, uSurfaceLawnColor, blended.a * (1.0 - smoothstep(-0.5, 0.4, spread)));
  look *= 1.0 + clamp(spread, -2.0, 2.0) * 0.5 * ${glslFloat(BARE_GROUND.patches)};
  look *= mix(vec3(1.0), ${vec3(DRY_TINT)}, ${glslFloat(BARE_GROUND.dry)} * smoothstep(0.3, 1.5, spread));
  return look * mix(vec3(1.0), ${vec3(DAMP_TINT)}, ${glslFloat(BARE_GROUND.damp)} * (1.0 - smoothstep(-1.5, -0.3, spread)));
}
`;

/**
 * Every fade is worked out from one footprint, the metres a pixel spans, taken before any
 * branch: inside one that is not the same for the whole quad a derivative is undefined, and
 * so is a fetch that picks its mipmap by one. The clumps, the plots and the flowers are
 * skipped where they have faded out, which is most of the ground most of the time:
 * everything past a few dozen metres, at the angles a street is seen at.
 */
const SURFACE_FRAGMENT = /* glsl */ `
{
  vec2 surfaceAt = vSurfaceWorld;
  float metresPerPixel = length(fwidth(surfaceAt));
  vec2 layings = vec2(
    texture2D(uSurfaceNoise, surfaceAt * ${glslFloat(1 / BROAD_TILE)}).r,
    texture2D(uSurfaceNoise, ${BROAD_TURN} * surfaceAt * ${glslFloat(1 / (BROAD_TILE * BROAD_SECOND_SCALE))} + 0.31).r
  );
  float broad = dot(layings, vec2(${BROAD_WEIGHTS.map(glslFloat).join(', ')}));
  float clumpFade = surfaceVisible(metresPerPixel * ${glslFloat(1 / CLUMP_SIZE)});
  float fleckBlur = metresPerPixel * ${glslFloat(1 / FLECK_CELL)};
  float fleckFade = surfaceVisible(fleckBlur);
  float stripeBlur = metresPerPixel * uSurfaceMarks.y;
  float plotFade = surfaceVisible(metresPerPixel * max(uSurfacePlots.x, uSurfacePlots.y) * 3.0);

  float spread = (broad - 0.5) * ${glslFloat(1 / BROAD_SPREAD)};
  // The lawn goes in first, so the patches, the dry and the damp go over it as over the rest.
  #ifdef SURFACE_PATTERN_ATTRIBUTES
  vec4 tone = vSurfaceTone;
  float flecks = vSurfaceGrowth.x;
  float lawn = vSurfaceGrowth.y;
  float sway = vSurfaceGrowth.z;
  float blend = vSurfaceGrowth.w;
  #else
  vec4 tone = uSurfaceTone;
  float flecks = uSurfaceMarks.w;
  float lawn = uSurfaceLawn;
  float sway = uSurfaceSway;
  float blend = uSurfaceBlend;
  #endif
  #ifdef SURFACE_LAWN_ATTRIBUTE
  lawn *= vSurfaceLawn;
  #endif
  vec3 ownColor = diffuseColor.rgb;
  blend *= uGroundBlendFrame.w;
  if (blend > 0.0) {
    vec2 blendAt = (surfaceAt + (layings - 0.5) * ${glslFloat(BLEND_WARP)} - uGroundBlendFrame.xy) * uGroundBlendFrame.z;
    // Its last few texels give way to the surface's own colour: the ground runs on past it.
    vec2 toEdge = abs(blendAt - 0.5);
    blend *= 1.0 - smoothstep(0.485, 0.498, max(toEdge.x, toEdge.y));
    vec4 blended = textureLod(uGroundBlend, blendAt, 0.0);
    ownColor = mix(ownColor, blended.rgb, blend);
    lawn = mix(lawn, blended.a, blend);
  }
  vec3 surfaceColor = mix(ownColor, uSurfaceLawnColor, lawn * (1.0 - smoothstep(-0.5, 0.4, spread)));
  vec3 surfaceTint = vec3(1.0 + clamp(spread, -2.0, 2.0) * 0.5 * tone.x);
  surfaceTint *= mix(vec3(1.0), ${vec3(DRY_TINT)}, tone.y * smoothstep(0.3, 1.5, spread));
  surfaceTint *= mix(vec3(1.0), ${vec3(DAMP_TINT)}, tone.z * (1.0 - smoothstep(-1.5, -0.3, spread)));

  if (tone.w > 0.0 && clumpFade > 0.0) {
    // The finest mip: the clumps fade out before a texel of their tile is under a pixel.
    float clump = (textureLod(uSurfaceNoise, surfaceAt * ${glslFloat(1 / CLUMP_TILE)} + 0.57, 0.0).g - 0.5) * ${glslFloat(1 / SURFACE_NOISE_SPREAD)};
    surfaceTint *= 1.0 + clamp(clump, -2.0, 2.0) * 0.5 * tone.w * clumpFade;
  }

  surfaceColor *= surfaceTint;

  // Stripes and plots are laid out from the polygon's own lines (SurfaceFrame).
  if (uSurfaceMarks.x > 0.0 || (uSurfaceMarks.z > 0.0 && plotFade > 0.0)) {
    vec2 surfaceLocal = surfaceAt - uSurfaceFrame.zw;
    vec2 surfaceAlong = vec2(dot(surfaceLocal, uSurfaceFrame.xy), dot(surfaceLocal, vec2(-uSurfaceFrame.y, uSurfaceFrame.x)));
    // A sine divided by its own slope on screen: hard-edged close to, softening as a stripe
    // narrows toward a few pixels, then gone.
    if (uSurfaceMarks.x > 0.0) {
      float stripe = clamp(sin(6.2832 * surfaceAlong.x * uSurfaceMarks.y) / max(6.2832 * stripeBlur, 0.5), -1.0, 1.0);
      surfaceColor *= 1.0 + stripe * uSurfaceMarks.x * surfaceVisible(stripeBlur * 2.0);
    }
    if (uSurfaceMarks.z > 0.0 && plotFade > 0.0) {
      vec2 plot = floor(surfaceAlong * uSurfacePlots.xy);
      float plotTone = surfaceHash(plot + 3.7);
      surfaceColor *= 1.0 + (plotTone - 0.5) * 2.0 * uSurfaceMarks.z * plotFade;
      float bare = step(1.0 - uSurfacePlots.z, surfaceHash(plot + 11.1));
      surfaceColor = mix(surfaceColor, ${SOIL} * (0.85 + 0.3 * plotTone), bare * 0.85 * plotFade);
    }
  }

  if (flecks > 0.0 && fleckFade > 0.0) {
    vec2 fleckAt = surfaceAt * ${glslFloat(1 / FLECK_CELL)};
    vec2 fleckCell = floor(fleckAt);
    if (surfaceHash(fleckCell + 41.0) < flecks) {
      // Off the cell's centre, so the flowers do not stand in a grid.
      vec2 inCell = fract(fleckAt) - 0.5 - (vec2(surfaceHash(fleckCell + 5.1), surfaceHash(fleckCell + 9.7)) - 0.5) * 0.7;
      float bloom = 1.0 - smoothstep(0.12, 0.12 + fleckBlur, length(inCell));
      float pick = surfaceHash(fleckCell + 83.0);
      vec3 flower = pick < 0.4 ? ${FLOWERS[0]} : pick < 0.72 ? ${FLOWERS[1]} : pick < 0.9 ? ${FLOWERS[2]} : ${FLOWERS[3]};
      surfaceColor = mix(surfaceColor, flower, bloom * fleckFade);
    }
  }

  // A gust pressing long grass flat shows its paler side, rolling downwind across the field:
  // the wind where the blades are too far off to be drawn bending (grassTufts.ts).
  if (sway > 0.0) {
    surfaceColor *= 1.0 + clamp(windGust(surfaceAt), -1.5, 2.0) * ${glslFloat(GUST_SHEEN)} * sway * uWind.z;
  }

  diffuseColor.rgb = surfaceColor;
}
`;

/**
 * Lays `surface` over a standard or Lambert material's colour (and its vertex colours, where it
 * has them), after whatever it already does before compiling: chained, so it goes on over
 * withLampPools. The pattern is uniforms, so every polygon's material shares one program.
 */
export function withSurfacePattern<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(
  material: T,
  surface: SurfacePattern,
  frame: SurfaceFrame | null = null,
  ground: GroundBlendUniforms | null = null,
  blended = true,
): T {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const uniforms = surfaceUniforms(surface, frame, blended);
  const groundMap = ground ?? createGroundBlendUniforms();
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms, groundMap, getWindUniforms());
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SURFACE_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${SURFACE_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SURFACE_FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${SURFACE_FRAGMENT}`);
  };
  material.customProgramCacheKey = () => `${key()}|surface`;
  material.userData[SURFACE_UNIFORMS_KEY] = uniforms;
  return material;
}

/** A surface over `material` whose pattern is each vertex's own (layVertexPattern), so that
 * every polygon without stripes or plots can share a material and a mesh: a material a
 * pattern, a town's landuse was a fifth of all a phone's draws. */
export function withVertexPatterns<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(
  material: T,
  ground: GroundBlendUniforms | null = null,
): T {
  withSurfacePattern(material, BARE_GROUND, null, ground);
  material.defines = { ...material.defines, SURFACE_PATTERN_ATTRIBUTES: '' };
  return material;
}

/**
 * The bare ground's pattern (groundPattern) over a standard or Lambert material, its lawn scaled
 * per vertex by the geometry's SURFACE_LAWN_ATTRIBUTE. A geometry without one grows none.
 */
export function withGroundSurface<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(
  material: T,
  ground: GroundBlendUniforms | null = null,
): T {
  withSurfacePattern(material, groundPattern(), null, ground);
  material.defines = { ...material.defines, SURFACE_LAWN_ATTRIBUTE: '' };
  return material;
}
