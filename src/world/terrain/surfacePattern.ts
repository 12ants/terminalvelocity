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
 * patches run on across a polygon's edge onto the verge beside it, so the seam is a change
 * of colour rather than a change of pattern too. The noise is one small shared tile
 * (getSurfaceNoise); the plots and flowers are hashed per cell. Every detail finer than the
 * broad patches fades with the pixel's footprint, so nothing turns to shimmer as it
 * recedes. One program for every landuse polygon and the ground; the pattern is in each
 * material's uniforms.
 */
import * as THREE from 'three';

import { minAreaOrientedRect } from '@/world/orientedRect';
import { getWindUniforms, windGlsl } from '@/world/render/wind';
import type { LocalPoint } from '@/world/types';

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
export const LAWN_TUFTS: SurfaceTufts = tufts(0.1, 1);

/** Mown grass: a park's or a garden's, kept short and watered. */
const MOWN = pattern(0.15, 0.3, 0.05, 0.12, { flecks: 0.006, tufts: tufts(0.1, 0.9) });
/** Grass the map says nothing more about: a verge, a bank, a strip between blocks. */
const ROUGH = pattern(0.2, 0.55, 0.1, 0.18, { flecks: 0.012, tufts: tufts(0.18, 1), sway: 0.5 });
const LONG_GRASS = pattern(0.2, 0.7, 0.1, 0.2, { flecks: 0.05, tufts: tufts(0.36, 1), sway: 1 });
const BUSHES = pattern(0.2, 0.35, 0.12, 0.34, { tufts: tufts(0.22, 0.55), sway: 0.3 });
/** Grass in the clearings, not under the canopy: a forest floor is needles and moss. */
const FOREST_FLOOR = pattern(0.26, 0.5, 0.3, 0.28, { tufts: tufts(0.2, 0.3) });
/** Reeds and sedge. */
const WET = pattern(0.14, 0.2, 0.7, 0.22, { tufts: tufts(0.45, 0.85), sway: 0.7 });
const SAND = pattern(0.08, 0, 0.35, 0.05);
/** Nacka's granite, with grass in its cracks. */
const ROCK = pattern(0.18, 0.2, 0.35, 0.2, { tufts: tufts(0.12, 0.15) });
const WORN = pattern(0.14, 0.55, 0.08, 0.08, { lawn: 0.25, tufts: tufts(0.12, 0.12) });
/** A yard, a school's grounds, a car park's margins: built on, worn, and in the suburbs
 * mostly grass between the paths. */
const BUILT = pattern(0.14, 0.35, 0.08, 0.08, { lawn: 0.8 });
/** Weeds. */
const WASTE = pattern(0.18, 0.5, 0.15, 0.16, { lawn: 0.2, tufts: tufts(0.26, 0.3), sway: 0.3 });
const PITCH = pattern(0.05, 0.2, 0, 0.03, { stripes: { amplitude: 0.09, period: 5.5, runs: 'across' }, tufts: tufts(0.05, 0.85) });

/** By OSM tag where the map gives one (WorldArea.cover), else by class. */
const SURFACE_PATTERNS: Readonly<Record<string, SurfacePattern>> = {
  grass: ROUGH, park: MOWN, garden: pattern(0.1, 0.2, 0.04, 0.1, { flecks: 0.04, tufts: tufts(0.1, 0.7) }),
  village_green: MOWN, recreation_ground: MOWN,
  meadow: LONG_GRASS, grassland: LONG_GRASS,
  heath: pattern(0.18, 0.5, 0.08, 0.24, { flecks: 0.03, tufts: tufts(0.2, 0.75), sway: 0.6 }),
  flowerbed: pattern(0.06, 0, 0, 0.14, { flecks: 0.45, tufts: tufts(0.12, 0.5) }),
  scrub: BUSHES, shrubbery: BUSHES,
  allotments: pattern(0.06, 0.15, 0, 0.1, { plots: { amplitude: 0.16, length: 9, width: 4.5, bare: 0.3 }, tufts: tufts(0.14, 0.45) }),
  golf_course: pattern(0.05, 0.12, 0, 0.03, { stripes: { amplitude: 0.06, period: 8, runs: 'across' }, tufts: tufts(0.06, 0.9) }),
  pitch: PITCH,
  stadium: { ...PITCH, stripes: { amplitude: 0.06, period: 5.5, runs: 'across' } },
  playground: WORN, dog_park: WORN, track: pattern(0.04, 0, 0, 0.03),
  cemetery: MOWN, grave_yard: MOWN,
  wood: FOREST_FLOOR, forest: FOREST_FLOOR,
  wetland: WET, marsh: WET, bog: WET, swamp: WET, reedbed: WET, wet_meadow: WET,
  sand: SAND, beach: SAND,
  rock: ROCK, bare_rock: ROCK, scree: ROCK,
  farmland: pattern(0.14, 0.45, 0.06, 0.05, { stripes: { amplitude: 0.1, period: 3.5, runs: 'along' }, tufts: tufts(0.3, 0.9), sway: 0.9 }),
  orchard: pattern(0.1, 0.3, 0, 0.08, { stripes: { amplitude: 0.12, period: 5, runs: 'along' }, tufts: tufts(0.14, 0.95), sway: 0.3 }),
  vineyard: pattern(0.08, 0.3, 0, 0.05, { stripes: { amplitude: 0.14, period: 2.6, runs: 'along' }, tufts: tufts(0.1, 0.6) }),
  farmyard: WASTE, brownfield: WASTE, construction: WASTE, quarry: WASTE, landfill: WASTE,
  railway: pattern(0.1, 0.2, 0.06, 0.16, { tufts: tufts(0.18, 0.15) }),
};

/** The pattern for a polygon of this class and cover. Anything unnamed is built ground. */
export function surfacePatternFor(kind: string, cover?: string): SurfacePattern {
  return (cover !== undefined ? SURFACE_PATTERNS[cover] : undefined) ?? SURFACE_PATTERNS[kind] ?? BUILT;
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

/** The bare ground between the polygons (groundTone.ts gives its colour): verge, worn
 * paving, rough open ground, and the grass of every yard the map draws no polygon over,
 * which in the suburbs is most of them. */
export const GROUND_PATTERN: SurfacePattern = pattern(0.14, 0.4, 0.08, 0.08, { lawn: 0.6, tufts: tufts(0.14, 0.06) });

/** The per-vertex attribute withGroundSurface scales the ground's lawn by: lawnInTown at
 * the vertex, since one ground mesh runs from the suburbs into the stone city. */
export const SURFACE_LAWN_ATTRIBUTE = 'surfaceLawn';

/** Per-vertex 0..1 edge factor on landuse polygons (terrainGeometry.ts): 0 on the outer
 * outline, 1 on the interior cap, perturbed in the shader by the broad world-space noise
 * so landuse borders dissolve into the surrounding ground tone. */
export const SURFACE_EDGE_ATTRIBUTE = 'surfaceEdge';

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
  uSurfaceSway: THREE.IUniform<number>;
  uSurfaceNoise: THREE.IUniform<THREE.Texture>;
  uSurfaceEdgeColor: THREE.IUniform<THREE.Color>;
}

export function surfaceUniforms(
  surface: SurfacePattern,
  frame: SurfaceFrame | null = null,
  edgeColor: THREE.Color | null = null,
): SurfaceUniforms {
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
    uSurfaceSway: { value: surface.sway },
    uSurfaceNoise: { value: getSurfaceNoise() },
    uSurfaceEdgeColor: { value: edgeColor ? edgeColor.clone() : new THREE.Color(0x7e8375) },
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
  const broad = noiseTexel(0, x / BROAD_TILE, z / BROAD_TILE) * BROAD_WEIGHTS[0]
    + noiseTexel(0, (COS_TURN * x + SIN_TURN * z) * second + 0.31, (-SIN_TURN * x + COS_TURN * z) * second + 0.31) * BROAD_WEIGHTS[1];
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
  color.lerp(LAWN_COLOR, lawnShare);
  const tint = (1 + clampSpread(at.spread) * 0.5 * surface.patches) * (1 + clampSpread(at.clump) * 0.5 * surface.clumps);
  const dry = surface.dry * smoothstep(0.3, 1.5, at.spread);
  const damp = surface.damp * (1 - smoothstep(-1.5, -0.3, at.spread));
  color.r *= tint * (1 + (DRY_TINT[0] - 1) * dry) * (1 + (DAMP_TINT[0] - 1) * damp);
  color.g *= tint * (1 + (DRY_TINT[1] - 1) * dry) * (1 + (DAMP_TINT[1] - 1) * damp);
  color.b *= tint * (1 + (DRY_TINT[2] - 1) * dry) * (1 + (DAMP_TINT[2] - 1) * damp);
  return lawnShare;
}

/** How a dry patch and a damp one shift the colour under them, linear. Multiplied, so a
 * dry lawn yellows toward straw and a dry yard toward dust, each from its own colour. */
const DRY_TINT = [1.15, 1.04, 0.80] as const;
const DAMP_TINT = [0.74, 0.80, 0.82] as const;

const linear = (hex: number): string => {
  const color = new THREE.Color(hex);
  return `vec3(${color.r.toFixed(4)}, ${color.g.toFixed(4)}, ${color.b.toFixed(4)})`;
};
/** The grass a yard's lawn patches go to, sRGB: a little duller than a park's. */
const LAWN_HEX = 0x67795d;
const LAWN_COLOR = new THREE.Color(LAWN_HEX);
const LAWN = linear(LAWN_HEX);
/** Turned-over soil in a bare allotment plot, sRGB. */
const SOIL = linear(0x5a4c3e);
/** Buttercups, daisies, cranesbill and campion: muted to sit inside the Nordic palette. */
const FLOWERS = [linear(0xc9b04e), linear(0xdad8cf), linear(0x886b9e), linear(0xb05850)] as const;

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
#ifdef SURFACE_EDGE_ATTRIBUTE
attribute float ${SURFACE_EDGE_ATTRIBUTE};
varying float vSurfaceEdge;
#endif
`;

const SURFACE_VERTEX = /* glsl */ `
vSurfaceWorld = (modelMatrix * vec4(transformed, 1.0)).xz;
#ifdef SURFACE_LAWN_ATTRIBUTE
vSurfaceLawn = ${SURFACE_LAWN_ATTRIBUTE};
#endif
#ifdef SURFACE_EDGE_ATTRIBUTE
vSurfaceEdge = ${SURFACE_EDGE_ATTRIBUTE};
#endif
`;

const SURFACE_FRAGMENT_PARS = /* glsl */ `
varying vec2 vSurfaceWorld;
uniform vec4 uSurfaceTone;
uniform vec4 uSurfaceMarks;
uniform vec4 uSurfaceFrame;
uniform vec3 uSurfacePlots;
uniform float uSurfaceLawn;
uniform float uSurfaceSway;
uniform sampler2D uSurfaceNoise;
uniform vec3 uSurfaceEdgeColor;
#ifdef SURFACE_LAWN_ATTRIBUTE
varying float vSurfaceLawn;
#endif
#ifdef SURFACE_EDGE_ATTRIBUTE
varying float vSurfaceEdge;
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
  float broad = texture2D(uSurfaceNoise, surfaceAt * ${glslFloat(1 / BROAD_TILE)}).r * ${glslFloat(BROAD_WEIGHTS[0])}
    + texture2D(uSurfaceNoise, ${BROAD_TURN} * surfaceAt * ${glslFloat(1 / (BROAD_TILE * BROAD_SECOND_SCALE))} + 0.31).r * ${glslFloat(BROAD_WEIGHTS[1])};
  float clumpFade = surfaceVisible(metresPerPixel * ${glslFloat(1 / CLUMP_SIZE)});
  float fleckBlur = metresPerPixel * ${glslFloat(1 / FLECK_CELL)};
  float fleckFade = surfaceVisible(fleckBlur);
  float stripeBlur = metresPerPixel * uSurfaceMarks.y;
  float plotFade = surfaceVisible(metresPerPixel * max(uSurfacePlots.x, uSurfacePlots.y) * 3.0);

  float spread = (broad - 0.5) * ${glslFloat(1 / BROAD_SPREAD)};
  // Soften landuse polygon boundaries into the surrounding ground tone using the broad
  // world-space noise already fetched above (zero extra texture taps, stays opaque).
  vec3 baseSurface = diffuseColor.rgb;
  #ifdef SURFACE_EDGE_ATTRIBUTE
  float edgeMask = smoothstep(0.05, 0.95, vSurfaceEdge + clamp(spread, -1.5, 1.5) * 0.26);
  baseSurface = mix(uSurfaceEdgeColor, baseSurface, edgeMask);
  #endif
  // The lawn goes in first, so the patches, the dry and the damp go over it as over the rest.
  float lawn = uSurfaceLawn;
  #ifdef SURFACE_LAWN_ATTRIBUTE
  lawn *= vSurfaceLawn;
  #endif
  vec3 surfaceColor = mix(baseSurface, ${LAWN}, lawn * (1.0 - smoothstep(-0.5, 0.4, spread)));
  vec3 surfaceTint = vec3(1.0 + clamp(spread, -2.0, 2.0) * 0.5 * uSurfaceTone.x);
  surfaceTint *= mix(vec3(1.0), ${vec3(DRY_TINT)}, uSurfaceTone.y * smoothstep(0.3, 1.5, spread));
  surfaceTint *= mix(vec3(1.0), ${vec3(DAMP_TINT)}, uSurfaceTone.z * (1.0 - smoothstep(-1.5, -0.3, spread)));

  if (uSurfaceTone.w > 0.0 && clumpFade > 0.0) {
    // The finest mip: the clumps fade out before a texel of their tile is under a pixel.
    float clump = (textureLod(uSurfaceNoise, surfaceAt * ${glslFloat(1 / CLUMP_TILE)} + 0.57, 0.0).g - 0.5) * ${glslFloat(1 / SURFACE_NOISE_SPREAD)};
    surfaceTint *= 1.0 + clamp(clump, -2.0, 2.0) * 0.5 * uSurfaceTone.w * clumpFade;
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

  if (uSurfaceMarks.w > 0.0 && fleckFade > 0.0) {
    vec2 fleckAt = surfaceAt * ${glslFloat(1 / FLECK_CELL)};
    vec2 fleckCell = floor(fleckAt);
    if (surfaceHash(fleckCell + 41.0) < uSurfaceMarks.w) {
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
  if (uSurfaceSway > 0.0) {
    surfaceColor *= 1.0 + clamp(windGust(surfaceAt), -1.5, 2.0) * ${glslFloat(GUST_SHEEN)} * uSurfaceSway * uWind.z;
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
  edgeColor: THREE.Color | null = null,
): T {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  const uniforms = surfaceUniforms(surface, frame, edgeColor);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    Object.assign(shader.uniforms, uniforms, getWindUniforms());
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SURFACE_VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${SURFACE_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SURFACE_FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${SURFACE_FRAGMENT}`);
  };
  material.customProgramCacheKey = () => `${key()}|surface${edgeColor ? ':edge' : ''}`;
  if (edgeColor) material.defines = { ...material.defines, SURFACE_EDGE_ATTRIBUTE: '' };
  material.userData[SURFACE_UNIFORMS_KEY] = uniforms;
  return material;
}

/**
 * The bare ground's pattern (GROUND_PATTERN) over a standard or Lambert material, its lawn scaled
 * per vertex by the geometry's SURFACE_LAWN_ATTRIBUTE. A geometry without one grows none.
 */
export function withGroundSurface<T extends THREE.MeshStandardMaterial | THREE.MeshLambertMaterial>(material: T): T {
  withSurfacePattern(material, GROUND_PATTERN);
  material.defines = { ...material.defines, SURFACE_LAWN_ATTRIBUTE: '' };
  return material;
}
