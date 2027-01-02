/**
 * Facade "profile" resolution: given a building/area context, pick a deterministic
 * wall/window/door look (colors, window grid spacing) and cache the resulting
 * THREE.Material so identical profiles share one material instance.
 */
import * as THREE from 'three';

import { currentRegion } from '@/world/region';
import { DEPTH_BIAS, withLogDepthBias } from '@/world/render/depthBias';
import { createLodFadeUniforms, LOD_FADE_PARS_GLSL, type LodFadeUniforms } from '@/world/render/lodFade';

import {
  FACADE_PIGMENTS,
  paintsCommercialLocally,
  pickWallSwatch,
  pickWorkplaceSwatch,
  resolveFacadeColors,
  stableFacadeVariant,
  type FacadeAreaKind,
  type FacadeColorScheme,
  type FacadeFamily,
  type FacadeVariant,
} from './facadePalette';
import { DEFAULT_DOOR_BOTTOM, DEFAULT_DOOR_HEIGHT } from './doorPlacement';
import { DOOR_PALETTE } from './doorStyle';
import { WINDOW_SILL_HEIGHT } from './facadeLayout';
import { PAINT_COLORS, PAINT_ZONES_GLSL, paintUniformColors, SHUTTER_GAP } from './facadeFinish';
import { ORNAMENT_BITS, ORNAMENT_METRICS, SHOPFRONT_METRICS, SIGN_PALETTE } from './facadeOrnament';
import { WALL_BASE_SINK, WALL_CORNER_OVERLAP, WALL_OUTWARD_STANDOFF, WALL_TOP_OVERLAP } from './facadeQuad';
import { createSceneLightingUniforms, SCENE_LIGHTING_PARS_GLSL } from '@/world/render/shaderLighting';
import { CLOUD_SHADOW_GLSL, CLOUD_SHADOW_UNIFORMS } from '@/world/render/cloudShadow';
import { HAZE_GLSL, SKY_COLOR_UNIFORMS } from '@/world/render/skyColor';
import { WET_SURFACE_GLSL, WET_UNIFORMS, WET_WALL_GLSL } from '@/world/render/wetness';
import { WALL_WEAR_GLSL } from '@/world/render/wear';
import { surfaceWearUniform } from '@/world/render/wearTextures';
export type { FacadeFamily } from './facadePalette';

/** Shortest a ground floor may ever be: tall enough that no window row (which always
 * starts at or above `firstFloorHeight`) can vertically reach down into a door's
 * rectangle, no matter which wall column the door sits in. A fixed 0.3m lintel gap
 * on top keeps the cut from reading as flush/accidental. */
export const MIN_GROUND_FLOOR_HEIGHT = DEFAULT_DOOR_BOTTOM + DEFAULT_DOOR_HEIGHT + 0.3;

export interface FacadeProfile {
  firstFloorHeight: number; // Height in meters where windows start
  roofPadding: number;       // Clear space kept below the roof line
  sidePadding: number;       // Side padding margin in meters
  windowWidth: number;       // Width of each window
  windowHeight: number;      // Height of each window
  windowSpacingX: number;    // Horizontal spacing (width + gap)
  windowSpacingY: number;    // Vertical spacing (floor height)
  wallColor: string;         // Hex color of the wall
  windowColor: string;       // Hex color of lit windows
  doorColor: string;         // Hex color of doors
  litRatio: number;          // Percent of lit windows (0.0 to 1.0)
  windowGlow?: number;       // Emissive glow multiplier for lit windows (default 0.8)
  /** 0..1, default 1: how far lit windows drift from windowColor toward a screen-lit
   * cool white or a curtained dim warm. Homes vary room to room. */
  windowVariety?: number;
  /** What the family always does with its ground storey. A store trades from it: the
   * shopfront there is drawn by the ornament (facadeOrnament.ts), and its window grid
   * is the flats above. */
  groundFloor?: 'shopfront';
}

interface FacadeContext {
  identity: string;
  areaId: string;
  areaKind: FacadeAreaKind;
  colorScheme: FacadeColorScheme;
  /** The key colour of the quarter it stands in (quarterUnit); left out, the region's whole mix. */
  quarter?: number;
}

export interface ResolvedFacadeProfile {
  family: FacadeFamily;
  variant: FacadeVariant;
  profileKey: string;
  profile: FacadeProfile;
}

function readBuildingHeight(properties: Record<string, unknown>): number {
  const parsed = Number(properties.height);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 44;
}

/** Deterministic 0..1 hash, independent of the family/variant/palette hashes elsewhere. */
function stableUnit(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0) / 4_294_967_296;
}

/** Fraction of otherwise-generic low/mid-rise buildings that spawn as ground-floor shops. */
const STORE_SPAWN_CHANCE = 0.1;
const STORE_SPAWN_MAX_HEIGHT = 22;

/** Quantize noisy source properties into the small material/batch vocabulary. `identity`
 * (a stable per-building id) unlocks probabilistic store spawning for otherwise generic
 * buildings — callers that omit it (unit tests, ad-hoc lookups) get purely tag-driven,
 * deterministic-without-randomness classification. */
export function getFacadeFamily(
  properties: Record<string, unknown> | null | undefined,
  identity?: string,
): FacadeFamily {
  const props = properties ?? {};
  const type = [
    props.type, props.class, props['building:use'], props.building,
    props.office, props.shop, props.amenity, props.tourism,
  ].filter(Boolean).join(' ').toLowerCase();
  const height = readBuildingHeight(props);
  if (/office|government|civic|hospital|university/.test(type) || height > 50) return 'office';
  // Any `shop=*` is a shop, whatever it sells: matching only the value against a word
  // list left `shop=clothes` and `shop=hairdresser` with no shopfront.
  const shopTag = String(props.shop ?? '').trim().toLowerCase();
  if (shopTag && shopTag !== 'no' && shopTag !== 'vacant') return 'store';
  if (/shop|store|boutique|kiosk|bakery|grocery|supermarket|convenience|market/.test(type)) return 'store';
  if (/commercial|retail|hotel|museum|restaurant/.test(type)) return 'commercial';
  if (/industrial|warehouse|factory|hangar|storage/.test(type)) return 'industrial';
  // A bare `building=yes`/untagged footprint carries no real information — the same
  // generic case Mapbox Standard fills in with occasional storefronts to break up
  // otherwise uniform residential blocks, rather than every ground floor being blank.
  const generic = type.trim().length === 0 || type.trim() === 'yes';
  if (identity && generic && height <= STORE_SPAWN_MAX_HEIGHT && stableUnit(`${identity}:store-roll`) < STORE_SPAWN_CHANCE) {
    return 'store';
  }
  return 'residential';
}

export function getFacadeProfile(properties: Record<string, unknown> | null | undefined): FacadeProfile {
  return buildProfileForFamily(getFacadeFamily(properties ?? {}));
}

/**
 * Builds the profile for an already-resolved family. Split out from getFacadeProfile
 * so resolveFacadeProfile can classify once (with its identity-aware, possibly
 * randomized `store` roll) and build from that exact result — calling
 * getFacadeFamily a second time here without the identity would silently disagree
 * with the first call on whether a building is a store.
 */
function buildProfileForFamily(family: FacadeFamily): FacadeProfile {
  // Default fallbacks (residential style)
  const profile: FacadeProfile = {
    firstFloorHeight: 4.0, 
    roofPadding: 0.8,
    sidePadding: 1.2,
    windowWidth: 0.9,
    windowHeight: 1.5,
    windowSpacingX: 1.8,
    windowSpacingY: 3.0,
    wallColor: '#2b2e3a',
    windowColor: '#ffeaad',
    doorColor: '#9A603F',
    litRatio: 0.6,
  };

  // Adjust parameters based on metadata
  if (family === 'office') {
    profile.firstFloorHeight = 5.0; // Taller entrance lobbies
    profile.roofPadding = 1.0;
    profile.sidePadding = 1.5;
    profile.windowWidth = 1.1;
    profile.windowHeight = 1.8;
    profile.windowSpacingX = 2.0;
    profile.windowSpacingY = 3.3;
    profile.wallColor = '#1f2530'; // Sleeker dark metal/glass look
    profile.windowColor = '#e0f2fe'; // Cool fluorescent blue-white
    profile.litRatio = 0.8;
  } else if (family === 'commercial') {
    profile.firstFloorHeight = 5.5; // High storefronts
    profile.roofPadding = 0.9;
    profile.sidePadding = 1.8;
    profile.windowWidth = 1.4;
    profile.windowHeight = 2.0;
    profile.windowSpacingX = 2.5;
    profile.windowSpacingY = 3.8;
    profile.wallColor = '#3f3939';
    profile.windowColor = '#ffe099';
    profile.litRatio = 0.7;
  } else if (family === 'industrial') {
    profile.firstFloorHeight = 6.0; // Big warehouses
    profile.roofPadding = 1.2;
    profile.sidePadding = 3.0;
    profile.windowWidth = 1.5;
    profile.windowHeight = 1.0;
    profile.windowSpacingX = 4.0;
    profile.windowSpacingY = 4.5;
    profile.wallColor = '#4a3f35'; // Brick/concrete brown
    profile.windowColor = '#ffd384';
    profile.litRatio = 0.2;
  } else if (family === 'store') {
    // A shop is the ground storey of an ordinary building, and the display glass is the
    // shopfront the ornament draws there (facadeOrnament.ts): this grid is the flats
    // over it. On a storey grid the residential module replaces these sizes; they stand
    // only where no storey count explains the height, and then start the grid over a
    // full pavilion-height shop storey so no row reaches down into the shop.
    profile.firstFloorHeight = SHOPFRONT_METRICS.pavilionStorey + WINDOW_SILL_HEIGHT;
    profile.roofPadding = 0.8;
    profile.sidePadding = 1.2;
    profile.windowWidth = 1.1;
    profile.windowHeight = 1.5;
    profile.windowSpacingX = 2.6;
    profile.windowSpacingY = 3.3;
    profile.wallColor = '#8a3b2e'; // Warm brick/terracotta storefront
    profile.doorColor = '#2a2118';
    profile.groundFloor = 'shopfront';
  }

  return profile;
}

/** Window-module scale per palette variant, so the three variants of one family differ
 * in proportion as well as colour. */
export const FACADE_VARIANT_SCALES: Readonly<Record<FacadeVariant, number>> = [0.96, 1, 1.04];

export function resolveFacadeProfile(
  properties: Record<string, unknown> | null | undefined,
  context: FacadeContext,
): ResolvedFacadeProfile {
  const family = getFacadeFamily(properties, context.identity);
  const variant = stableFacadeVariant(context.identity, context.areaId, context.colorScheme);
  const scale = FACADE_VARIANT_SCALES[variant];
  const colors = resolveFacadeColors(context.colorScheme, family, variant, context.areaKind);
  const base = buildProfileForFamily(family);
  const height = readBuildingHeight(properties ?? {});
  const mappedWallColor = resolveMappedWallColor(properties, context.identity, height);
  // An ordinary building (a shop is one with a shopfront) takes a wall colour of its
  // region and a workplace one of its trade; the other schemes keep their palette's own.
  const swatchUnit = stableUnit(`${context.identity}:swatch`);
  const unmappedWallColor = context.colorScheme !== 'stockholm-dusk' ? colors.wallColor
    : family === 'residential' || family === 'store' || (family === 'commercial' && paintsCommercialLocally(currentRegion()))
      ? pickWallSwatch(swatchUnit, height, currentRegion(), context.quarter ?? null)
      : pickWorkplaceSwatch(family, swatchUnit, context.quarter ?? null);
  return {
    family,
    variant,
    profileKey: `${family}:${context.colorScheme}`,
    profile: {
      ...base,
      windowWidth: base.windowWidth * scale,
      windowHeight: base.windowHeight * scale,
      windowSpacingX: base.windowSpacingX * scale,
      windowSpacingY: base.windowSpacingY * scale,
      wallColor: mappedWallColor ?? jitterWallColor(unmappedWallColor, context.identity, height),
      windowColor: colors.windowColor,
      doorColor: colors.doorColor,
    },
  };
}

/**
 * Layers a small continuous hue/lightness/saturation drift onto the family's palette
 * color, seeded by building id (so it's stable across rebuilds) and biased by height
 * (taller buildings trend a touch cooler/greyer, like glass-and-steel towers; short
 * ones trend warmer). This sits on top of the palette's existing 3 discrete variants
 * to break up the "every building on this variant looks identical" repetition —
 * every building gets its own shade, not just one of three. `amplitude` scales the
 * whole drift, for colours that came from data and should stay near what it said.
 *
 * Worked in sRGB rather than Three's linear working space: a fixed lightness step in
 * linear is a large visible swing on a dark wall and next to nothing on a light one,
 * which matters now that walls run from falu red to white.
 */
function jitterWallColor(hex: string, identity: string, height: number, amplitude = 1): string {
  const color = new THREE.Color(hex);
  const hueJitter = (stableUnit(`${identity}:hue`) - 0.5) * 0.05 * amplitude;
  const lightnessJitter = (stableUnit(`${identity}:lightness`) - 0.5) * 0.08 * amplitude;
  const heightFactor = Math.min(1, Math.max(0, (height - 20) / 100));
  const hsl = color.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  color.setHSL(
    hsl.h + hueJitter - heightFactor * 0.02,
    clampUnit(hsl.s - heightFactor * 0.06),
    clampUnit(hsl.l + lightnessJitter),
    THREE.SRGBColorSpace,
  );
  return `#${color.getHexString().toUpperCase()}`;
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

const HEX_COLOUR = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Bounds a CSS colour name is graded into: wall paint, not signage. The lightness
 * ceiling is also what keeps a white wall from clipping under FACADE_SUN_RESPONSE. */
const NAMED_MAX_SATURATION = 0.5;
const NAMED_MIN_LIGHTNESS = 0.22;
const NAMED_MAX_LIGHTNESS = 0.8;

/**
 * A mapped wall colour as the hex a facade is painted with, or null when `raw` is not
 * a colour. Hex passes through exactly: it is an OSM tag someone measured. A CSS name
 * is graded: the garish primaries become pigments (FACADE_PIGMENTS) and every other
 * name is clamped into NAMED_* so `lime` or `magenta` still reads as painted plaster.
 */
export function gradeFacadeColour(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  const hex = HEX_COLOUR.exec(value)?.[1];
  if (hex) {
    const full = hex.length === 3 ? hex.split('').map(digit => digit + digit).join('') : hex;
    return `#${full.toUpperCase()}`;
  }
  // Own-property lookups throughout: a tag reading `constructor` is not a colour.
  const named = Object.hasOwn(FACADE_PIGMENTS, value) ? FACADE_PIGMENTS[value]
    : Object.hasOwn(THREE.Color.NAMES, value) ? THREE.Color.NAMES[value as keyof typeof THREE.Color.NAMES]
      : null;
  if (named === null) return null;
  const color = new THREE.Color(named);
  const hsl = color.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  color.setHSL(
    hsl.h,
    Math.min(hsl.s, NAMED_MAX_SATURATION),
    Math.min(NAMED_MAX_LIGHTNESS, Math.max(NAMED_MIN_LIGHTNESS, hsl.l)),
    THREE.SRGBColorSpace,
  );
  return `#${color.getHexString().toUpperCase()}`;
}

/**
 * The mapped wall colour, if the building has one. A graded name gets half the usual
 * jitter: the 428 buildings the tiles call `white` should not all be the same white,
 * but they should all still be white.
 */
function resolveMappedWallColor(
  properties: Record<string, unknown> | null | undefined,
  identity: string,
  height: number,
): string | null {
  const raw = String(properties?.['building:colour'] ?? properties?.['building:color'] ?? '').trim().toLowerCase();
  const graded = raw ? gradeFacadeColour(raw) : null;
  if (!graded) return null;
  return HEX_COLOUR.test(raw) ? graded : jitterWallColor(graded, identity, height, 0.5);
}

/**
 * A small, tileable pre-baked noise texture shared by every facade material —
 * replaces a per-pixel `sin(dot(...))*43758.5453` pseudo-random trick (used to pick
 * which window cells are lit) with a single texture fetch. Facade fragments are the
 * single largest per-pixel cost in this renderer (every visible wall pixel in the
 * city evaluates this), so trading the sin/fract/dot math for one cheap, cache-resident
 * texture lookup is a meaningful win. Baked once (deterministically, not Math.random,
 * so it doesn't change between reloads) and reused across every profile/material.
 */
const NOISE_TEXTURE_SIZE = 64;
let sharedNoiseTexture: THREE.DataTexture | null = null;
let sharedNoiseData: Uint8Array | null = null;

function facadeNoiseData(): Uint8Array {
  if (sharedNoiseData) return sharedNoiseData;
  const data = new Uint8Array(NOISE_TEXTURE_SIZE * NOISE_TEXTURE_SIZE);
  // A tiny deterministic LCG — not cryptographic, just needs to look random enough
  // for a window-lit dither pattern, and to stay identical across page reloads.
  let state = 0x9e3779b9;
  for (let index = 0; index < data.length; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[index] = state & 0xff;
  }
  sharedNoiseData = data;
  return data;
}

/** One distinct read offset per texel of the noise texture. */
const WINDOW_NOISE_KEYS = NOISE_TEXTURE_SIZE * NOISE_TEXTURE_SIZE;

/**
 * Where in the noise texture a wall reads its lit-window pattern from, as a whole texel
 * index (column `key % 64`, row `key / 64`). It used to be the raw 0..1 wall seed added
 * to the cell coordinate, which under nearest filtering never moved the column and moved
 * the row by at most one: every facade in the city showed one of exactly two lit
 * patterns, the second the first shifted up a floor. A whole-texel offset gives 4096.
 */
export function windowNoiseKey(seed: number): number {
  const unit = Number.isFinite(seed) ? Math.min(1, Math.max(0, seed)) : 0;
  return Math.min(WINDOW_NOISE_KEYS - 1, Math.floor(unit * WINDOW_NOISE_KEYS));
}

/**
 * CPU twin of the fragment shader's lit-window lookup: the noise value (0..1) the window
 * in `cellX`/`cellY` of a wall with `key` compares against its lit ratio. Kept beside the
 * texture it reads so the pattern can be tested without a GPU.
 */
export function facadeNoiseValue(key: number, cellX: number, cellY: number): number {
  const size = NOISE_TEXTURE_SIZE;
  const wrap = (value: number) => ((value % size) + size) % size;
  const column = wrap(cellX + (key % size));
  const row = wrap(cellY + Math.floor(key / size));
  return facadeNoiseData()[row * size + column] / 255;
}

let sharedDoorPalette: THREE.Color[] | null = null;

/** DOOR_PALETTE as linear colours, built once: identical for every facade material. */
function doorPaletteColors(): THREE.Color[] {
  sharedDoorPalette ??= DOOR_PALETTE.map(hex => new THREE.Color(hex));
  return sharedDoorPalette;
}

let sharedSignPalette: THREE.Color[] | null = null;

/** SIGN_PALETTE as linear colours, built once: identical for every facade material. */
function signPaletteColors(): THREE.Color[] {
  sharedSignPalette ??= SIGN_PALETTE.map(hex => new THREE.Color(hex));
  return sharedSignPalette;
}

function getSharedNoiseTexture(): THREE.DataTexture {
  if (sharedNoiseTexture) return sharedNoiseTexture;
  const size = NOISE_TEXTURE_SIZE;
  const texture = new THREE.DataTexture(facadeNoiseData(), size, size, THREE.RedFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  sharedNoiseTexture = texture;
  return texture;
}

/** A GLSL float literal. */
const glsl = (value: number): string => {
  const text = value.toFixed(4);
  return text.includes('.') ? text : `${text}.0`;
};

/** A colour as a GLSL vec3 in Three's linear working space, where the shader works. */
const glslColor = (hex: string): string => {
  const color = new THREE.Color(hex);
  return `vec3(${glsl(color.r)}, ${glsl(color.g)}, ${glsl(color.b)})`;
};

/** The bit constants, one `const int` per feature, generated so the shader cannot drift
 * from ORNAMENT_BITS. */
const ORNAMENT_BIT_GLSL = Object.entries(ORNAMENT_BITS)
  .map(([name, bit]) => `  const int B_${name.replace(/[A-Z]/g, letter => `_${letter}`).toUpperCase()} = ${bit};`)
  .join('\n');

/** How far over the ground a window's sill is kept on a wall a slope stands against: under
 * this the window is not drawn, rather than drawn half into the hill. */
export const WINDOW_GROUND_CLEARANCE = 0.3;
/** How far the plinth stands over the ground where a slope stands against a wall. */
export const GROUND_PLINTH_HEIGHT = 0.3;

export const FACADE_VERTEX_SHADER = `
  attribute vec4 aWallShape;
  attribute vec4 aGrid;
  attribute vec4 aWindowMetrics;
  attribute vec4 aFacadeParams;
  // .w: the ground over the wall's base at its start (facadeRecords.ts' wallGroundLine).
  attribute vec4 aFacadeColor;
  attribute vec4 aDoorRect;
  // .w: the ground over the wall's base at its end.
  attribute vec4 aDoorGlass;
  attribute vec4 aDoorStyle;
  attribute vec4 aOrnament;
  varying vec2 vLocalPos;
  varying vec4 vWallShape;
  varying vec4 vGrid;
  varying vec4 vWindowMetrics;
  // Flat as well: .w is packFinish's bitfield.
  flat varying vec4 vFacadeParams;
  varying vec4 vFacadeColor;
  varying vec4 vDoorRect;
  varying vec4 vDoorGlass;
  varying vec4 vDoorStyle;
  // Flat: .x is a bitfield, and an interpolated copy of it can arrive a hair off.
  flat varying vec4 vOrnament;
  varying vec3 vWorldNormal;
  varying vec3 vViewPosition;
  varying float vFogDepth;
  varying vec2 vLodWorldXZ;

  #include <common>
  #include <logdepthbuf_pars_vertex>
  #include <shadowmap_pars_vertex>

  void main() {
    vLocalPos = vec2(uv.x * aWallShape.x, uv.y * aWallShape.y);
    vWallShape = aWallShape;
    vGrid = aGrid;
    vWindowMetrics = aWindowMetrics;
    vFacadeParams = aFacadeParams;
    vFacadeColor = aFacadeColor;
    vDoorRect = aDoorRect;
    vDoorGlass = aDoorGlass;
    vDoorStyle = aDoorStyle;
    vOrnament = aOrnament;

    // The wall's true outward direction is the instance basis's third column (see
    // facadeRenderer's makeBasis) — taken directly rather than through
    // <defaultnormal_vertex>, because for one of the two footprint windings that basis
    // is mirrored (negative determinant) and the derived normal would point *into* the
    // building for every such wall. Reading the column keeps every facade in the city
    // agreeing on which way is out, which is the whole point of lighting them by the
    // real sun direction.
    vec3 outward = normalize(mat3(instanceMatrix)[2]);
    vWorldNormal = normalize(mat3(modelMatrix) * outward);
    vec3 transformed = vec3(position);
    vec3 transformedNormal = normalMatrix * outward;

    #include <project_vertex>
    // Camera-space position — the space Three uploads dynamic light positions in, see
    // dynamicLightsContribution in shaderLighting.ts.
    vViewPosition = mvPosition.xyz;
    vFogDepth = -mvPosition.z;
    // Evaluate lodFade on the footprint wall plane rather than +WALL_OUTWARD_STANDOFF
    // proud of it so near and skyline compute identical distance(worldXZ, uLodCenter)
    // at shared pixels and away-facing walls never punch see-through pinholes.
    vLodWorldXZ = ((modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz - vWorldNormal * ${glsl(WALL_OUTWARD_STANDOFF)}).xz;
    #include <worldpos_vertex>
    #include <shadowmap_vertex>
    #include <logdepthbuf_vertex>
  }
`;

const OM = ORNAMENT_METRICS;
const SM = SHOPFRONT_METRICS;

/** Deterministic per-room 0..1 hash shared by near facade and skyline shaders so cool
 * blue-white (18%) and dim (12%) lit rooms match identically across the LOD crossfade. */
export const ROOM_VARIETY_GLSL = `
  float roomVarietyHash(float noiseKey, float cellX, float cellY) {
    vec2 roomCell = vec2(cellX + mod(noiseKey, 64.0), cellY + floor(noiseKey / 64.0))
      + 0.5;
    return fract(sin(dot(roomCell + vec2(17.0, 29.0), vec2(127.1, 311.7))) * 43758.5453);
  }
`;

export const FACADE_FRAGMENT_SHADER = `
  uniform vec3 uWindowColor;
  uniform vec3 uDoorColor;
  uniform vec3 uDoorPalette[${DOOR_PALETTE.length}];
  uniform vec3 uSignPalette[${SIGN_PALETTE.length}];
  uniform float uWindowGlow;
  // 0..1: how much lit windows vary in colour from room to room — see windowVariety.
  uniform float uWindowVariety;
  // 1 when the material is drawn cel-shaded (toon lighting), 0 for smooth.
  uniform float uCelShaded;
  // A small pre-baked tileable noise texture — see getSharedNoiseTexture — sampled
  // instead of computing a per-pixel sin/fract pseudo-random value.
  uniform sampler2D uNoise;
  // Declared directly (not via the <fog_pars_fragment> chunk) — the chunk's
  // conditionally-declared uniforms were being dropped from this program's
  // active-uniform list, which crashes WebGLRenderer's per-frame fog refresh.
  uniform vec3 fogColor;
  uniform float fogDensity;

  varying vec2 vLocalPos;
  varying vec4 vWallShape;
  varying vec4 vGrid;
  varying vec4 vWindowMetrics;
  flat varying vec4 vFacadeParams;
  varying vec4 vFacadeColor;
  varying vec4 vDoorRect;
  varying vec4 vDoorGlass;
  varying vec4 vDoorStyle;
  flat varying vec4 vOrnament;
  varying vec3 vWorldNormal;
  varying vec3 vViewPosition;
  varying float vFogDepth;
  varying vec2 vLodWorldXZ;
  ${LOD_FADE_PARS_GLSL}
  ${ROOM_VARIETY_GLSL}
  ${PAINT_ZONES_GLSL}

  #include <common>
  #include <packing>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>
  #include <logdepthbuf_pars_fragment>
${SCENE_LIGHTING_PARS_GLSL}${CLOUD_SHADOW_GLSL}${WET_SURFACE_GLSL}${WALL_WEAR_GLSL}${WET_WALL_GLSL}${HAZE_GLSL}

  // Ornament feature bits — generated from ORNAMENT_BITS (facadeOrnament.ts).
${ORNAMENT_BIT_GLSL}

  // The drawn quad overhangs the real wall (facadeQuad.ts): local y=0 is this far under
  // the visible ground line, local x=0 half the corner overlap before the wall's start.
  const float BASE = ${glsl(WALL_BASE_SINK)};
  const float TOP_OVERLAP = ${glsl(WALL_TOP_OVERLAP)};
  const float CORNER_HALF = ${glsl(WALL_CORNER_OVERLAP / 2)};
  const float SILL = ${glsl(WINDOW_SILL_HEIGHT)};
  // On a slope (facadeRecords.ts' wallGroundLine): a window's sill is kept this far over
  // the ground, or the window is not drawn, and the plinth stands this far over it.
  const float GROUND_CLEARANCE = ${glsl(WINDOW_GROUND_CLEARANCE)};
  const float GROUND_PLINTH = ${glsl(GROUND_PLINTH_HEIGHT)};

  // ORNAMENT_METRICS and SHOPFRONT_METRICS (facadeOrnament.ts), which the CPU side uses
  // to decide what fits.
  const float SURROUND = ${glsl(OM.surround)};
  const float LINTEL = ${glsl(OM.lintel)};
  const float PEDIMENT = ${glsl(OM.pediment)};
  const float SILL_LEDGE = ${glsl(OM.sillLedge)};
  const float BELT_HALF = ${glsl(OM.belt / 2)};
  const float PILASTER_HALF = ${glsl(OM.pilaster / 2)};
  const float QUOIN_COURSE = ${glsl(OM.quoinCourse)};
  const float QUOIN_LONG = ${glsl(OM.quoinLong)};
  const float QUOIN_SHORT = ${glsl(OM.quoinShort)};
  const float CORNER_BOARD = ${glsl(OM.cornerBoard)};
  const float PORTAL = ${glsl(OM.portal)};
  const float PORTAL_CAP = ${glsl(OM.portalCap)};
  const float FANLIGHT = ${glsl(OM.fanlight)};
  const float DOOR_LAMP = ${glsl(OM.doorLamp)};
  const float FASCIA = ${glsl(SM.fascia)};
  const float FASCIA_MIN = ${glsl(SM.fasciaMin)};
  const float FASCIA_FLOOR = ${glsl(SM.fasciaFloor)};
  const float PIER = ${glsl(SM.pier)};
  const float SHOP_DOOR_MARGIN = ${glsl(SM.doorMargin)};
  const float RISER_BAYS = ${glsl(SM.riser.bays)};
  const float RISER_GLAZED = ${glsl(SM.riser.glazed)};
  const float RISER_ARCHED = ${glsl(SM.riser.arched)};

  const vec3 TRIM_STONE = ${glslColor('#E6DECB')};
  const vec3 PLINTH_STONE = ${glslColor('#6E6A65')};
  const vec3 IRON = ${glslColor('#1C1E20')};
  const vec3 SHOP_FRAME = ${glslColor('#2A2622')};
  // A cold, tired tube rather than a warm display: the shops on these streets are not
  // asking anyone in.
  const vec3 SHOP_LIGHT = ${glslColor('#C6D2C4')};
  const vec3 LETTERING = ${glslColor('#A39A86')};
  // The film of dirt over boards and glass that nobody has wiped in years.
  const vec3 GRIME = ${glslColor('#2B2925')};
  const vec3 LAMP_LIGHT = ${glslColor('#FFD08A')};
  // A display window is one evenly lit room, the same whatever family's material the
  // wall happens to be batched in; dimmer than it was (1.35), a shop half shut.
  const float SHOP_GLOW = 0.6;

  /** 1 strictly inside [0, size], falling off over one pixel at each edge. "scale" is
   * the local-space size of a pixel, from the caller's own screen-space derivative —
   * every window/frame edge in this shader is a hard rectangle boundary repeating at
   * roughly a meter, which aliases into a shimmering mess at any distance without it. */
  float bandMask(float value, float size, float scale) {
    float aa = max(scale, 1e-5);
    return smoothstep(-aa, aa, min(value, size - value));
  }

  /** 0 below edge, 1 above it, over one pixel. */
  float above(float value, float edge, float scale) {
    float aa = max(scale, 1e-5);
    return smoothstep(edge - aa, edge + aa, value);
  }

  bool hasBit(int bits, int bit) {
    return (bits & bit) != 0;
  }

  /** One texel of the shared noise, by whole cell. */
  float noiseAt(vec2 cell) {
    return texture2D(uNoise, (floor(cell) + 0.5) / ${NOISE_TEXTURE_SIZE.toFixed(1)}).r;
  }

  /**
   * How dark or light the stuff of the wall is here, round 1: bricks, lapped boards, cast
   * panels, glazed tile or render scored as ashlar (SURFACES in facadeFinish.ts). Bricks and
   * tiles are half as large again as real ones, or they would be gone at arm's length.
   */
  float surfaceTone(int surface, vec2 at, vec2 seam, vec2 pixel, float fine) {
    if (surface == 2) {
      float lap = mod(at.y, 0.2);
      return mix(0.97, 1.05 - 0.1 * (lap / 0.2) - 0.24 * bandMask(lap, 0.03, pixel.y), fine);
    }
    if (surface == 3) {
      // Joints on the window grid, each panel cast on another day than its neighbour.
      float joint = min(seam.x, seam.y);
      return 1.0 - 0.2 * (1.0 - above(joint, 0.025, max(pixel.x, pixel.y))) * fine;
    }
    if (surface == 5) {
      float course = floor(at.y / 0.5);
      float line = max(bandMask(mod(at.y, 0.5), 0.025, pixel.y),
        bandMask(mod(at.x + mod(course, 2.0) * 0.6, 1.2), 0.025, pixel.x));
      return mix(0.985, 1.0 - 0.2 * line, fine);
    }
    vec2 size = surface == 1 ? vec2(0.36, 0.12) : vec2(0.24, 0.24);
    float row = floor(at.y / size.y);
    float shifted = at.x + (surface == 1 ? mod(row, 2.0) * 0.5 * size.x : 0.0);
    vec2 inside = vec2(mod(shifted, size.x), mod(at.y, size.y));
    float joint = max(bandMask(inside.x, 0.018, pixel.x), bandMask(inside.y, 0.018, pixel.y));
    float piece = noiseAt(vec2(floor(shifted / size.x), row)) - 0.5;
    return surface == 1
      ? mix(0.97, 1.0 + piece * 0.34 + joint * 0.22, fine)
      : mix(1.0, 1.02 + piece * 0.16 - joint * 0.22, fine);
  }

  void main() {
    // The near side of the cross-fade to the skyline (lodFade.ts).
    lodFade(vLodWorldXZ);
    float localX = vLocalPos.x;
    float localY = vLocalPos.y;
    vec3 baseWallColor = vFacadeColor.xyz;
    vec3 albedo = baseWallColor;
    vec3 emissive = vec3(0.0);

    // How strongly a lit pane glows: faint by day, full at night.
    float glowScale = mix(0.12, 1.0, uNightFactor);

    int bits = int(vOrnament.x + 0.5);
    float trimTone = vOrnament.y;
    vec3 trim = trimTone >= 0.0
      ? mix(baseWallColor, TRIM_STONE, trimTone)
      : baseWallColor * (1.0 + trimTone);

    // Real-wall coordinates: y up from the visible ground line, x along from the wall's
    // true start and back from its true end.
    float y = localY - BASE;
    float wallTop = vWallShape.y - BASE - TOP_OVERLAP;
    float xs = localX - CORNER_HALF;
    float xe = vWallShape.x - CORNER_HALF * 2.0 - xs;
    // Derivatives of the *unwrapped* wall coordinates — every mod() below is
    // discontinuous at a cell boundary, so fwidth of a wrapped value would spike into a
    // full-cell-wide blur along each seam.
    float pixelX = fwidth(localX);
    float pixelY = fwidth(localY);
    // Detail finer than a few centimetres (glazing bars, balusters, joints) fades to the
    // tone it averages to before it is small enough on screen to alias.
    float fine = 1.0 - smoothstep(0.02, 0.05, max(pixelX, pixelY));
    // The ornament goes by how small it is on screen, not by how far off it is: from the
    // width of a sill to that of a cornice a pixel. By distance it all came up at once, 50 m
    // ahead of the player. Where the skyline takes over it is gone before that does.
    float detailFade = 1.0 - smoothstep(0.12, 0.3, max(pixelX, pixelY));
    if (uLodRadius > 0.0) {
      float detailEnd = max(28.0, uLodRadius - max(uLodBand, 1e-3));
      detailFade *= 1.0 - smoothstep(max(18.0, detailEnd - 14.0), detailEnd, vFogDepth);
    }
    bool closeDetail = detailFade > 0.01;
    bool microDetail = closeDetail && fine > 0.01;

    // The ground along the wall over its base, 0 on flat ground: on a slope the hill stands
    // against the uphill end. The plinth rises with it, from nothing where the ground is at
    // the base, so a wall with no plinth of its own gets one only where the hill is.
    float wallLength = max(vWallShape.x - CORNER_HALF * 2.0, 0.001);
    float groundStart = vFacadeColor.w;
    float groundEnd = vDoorGlass.w;
    float groundHere = mix(groundStart, groundEnd, clamp(xs / wallLength, 0.0, 1.0));
    float plinthTop = max(vWallShape.w, groundHere + GROUND_PLINTH * smoothstep(0.0, GROUND_PLINTH, groundHere));
    float corniceHeight = vWallShape.z;
    float corniceBottom = wallTop - corniceHeight;
    float groundTop = vOrnament.z;
    int shopCode = int(vOrnament.w + 0.5);
    int shopScheme = shopCode - (shopCode / 4) * 4;
    bool hasShop = shopScheme > 0 && groundTop > 0.0;

    // packFinish in facadeFinish.ts.
    int finish = int(vFacadeParams.w + 0.5);
    int surface = (finish >> 2) & 7;
    int joinery = (finish >> 12) & 15;
    vec3 joineryColor = uPaint[${PAINT_COLORS.length} + max(joinery - 1, 0)];

    // ---- Wall surface ---------------------------------------------------------------
    albedo = paintZones(albedo, (finish >> 5) & 7, (finish >> 8) & 15, vec2(localX, localY), vGrid, vWindowMetrics, vec2(pixelX, pixelY));
    if (surface > 0 && microDetail && y > plinthTop) {
      vec2 cell = vec2((localX - vGrid.x + (vWindowMetrics.z - vWindowMetrics.x) * 0.5) / vWindowMetrics.z,
        (localY - vGrid.y + SILL) / vWindowMetrics.w);
      vec2 seam = (0.5 - abs(fract(cell) - 0.5)) * vWindowMetrics.zw;
      float tone = surfaceTone(surface, vec2(xs, y), seam, vec2(pixelX, pixelY), fine);
      if (surface == 3) tone *= 1.0 + 0.1 * (noiseAt(floor(cell) + vFacadeParams.x) - 0.5) * fine;
      albedo *= mix(1.0, tone, detailFade);
    }
    if (microDetail && surface == 0 && hasBit(bits, B_CLADDING)) {
      // Board and batten: a raised batten every half metre with its shadow beside it.
      float batten = mod(xs, 0.5);
      albedo *= 1.0 + 0.1 * detailFade * mix(0.12, bandMask(batten, 0.06, pixelX), fine);
      albedo *= 1.0 - 0.28 * detailFade * mix(0.05, bandMask(batten - 0.06, 0.025, pixelX), fine);
    }
    if (microDetail && hasBit(bits, B_RUSTICATION) && y > plinthTop && y < groundTop - BELT_HALF) {
      float courseY = y - plinthTop;
      float course = floor(courseY / 0.42);
      float bedJoint = bandMask(mod(courseY, 0.42), 0.035, pixelY);
      float headJoint = bandMask(mod(xs + mod(course, 2.0) * 0.55, 1.1), 0.03, pixelX);
      albedo *= 1.0 - 0.32 * detailFade * mix(0.1, max(bedJoint, headJoint * 0.8), fine);
    }
    if (plinthTop > 0.0) {
      vec3 plinth = mix(baseWallColor, PLINTH_STONE, 0.65) * 0.85;
      plinth = mix(plinth, mix(baseWallColor, PLINTH_STONE, 0.5) * 1.08, above(y, plinthTop - 0.06, pixelY));
      albedo = mix(albedo, plinth, 1.0 - above(y, plinthTop, pixelY));
    }

    // ---- Corners ----------------------------------------------------------------------
    bool quoinStart = hasBit(bits, B_QUOIN_START);
    bool quoinEnd = hasBit(bits, B_QUOIN_END);
    if (closeDetail && (quoinStart || quoinEnd) && y > plinthTop && y < corniceBottom) {
      float edge = (quoinStart && quoinEnd) ? min(xs, xe) : (quoinStart ? xs : xe);
      if (hasBit(bits, B_CORNER_BOARDS)) {
        albedo = mix(albedo, trim, (1.0 - above(edge, CORNER_BOARD, pixelX)) * detailFade);
      } else {
        float courseY = (y - plinthTop) / QUOIN_COURSE;
        float reach = mod(floor(courseY), 2.0) < 0.5 ? QUOIN_LONG : QUOIN_SHORT;
        float joint = bandMask(fract(courseY) * QUOIN_COURSE, 0.03, pixelY);
        vec3 quoin = mix(trim, baseWallColor, 0.12) * (1.0 - 0.35 * mix(0.07, joint, fine));
        albedo = mix(albedo, quoin, (1.0 - above(edge, reach, pixelX)) * detailFade);
      }
    }

    // ---- The window grid, in cells centred on their own window -----------------------
    float ww = vWindowMetrics.x;
    float wh = vWindowMetrics.y;
    float sx = vWindowMetrics.z;
    float sy = vWindowMetrics.w;
    // Whole numbers, but blended across the wall like everything a vertex hands over: at a
    // hair over the count, the empty cell by the corner was a window in some pixels.
    float columns = floor(vGrid.z + 0.5);
    float rows = floor(vGrid.w + 0.5);
    float rx = localX - vGrid.x;
    float ry = localY - vGrid.y;
    // Centred so that a surround or a pilaster reaching past the opening still belongs
    // to its own window's cell. The CPU solver supplies a grid of complete modules only.
    float cellX = floor((rx + (sx - ww) * 0.5) / sx);
    float cellY = floor((ry + (sy - wh) * 0.5) / sy);
    float u = rx - cellX * sx - ww * 0.5;
    float v = ry - cellY * sy - wh * 0.5;
    bool inColumns = cellX >= 0.0 && cellX < columns;

    if (closeDetail && hasBit(bits, B_PILASTERS) && inColumns && y > max(groundTop, plinthTop) + BELT_HALF && y < corniceBottom) {
      // Between two columns, never outside the first or last.
      bool between = u > 0.0 ? cellX < columns - 1.0 : cellX > 0.0;
      if (between) {
        float fromSeam = sx * 0.5 - abs(u);
        // Lit on one face and shaded on the other, so it stands proud of the wall even
        // where the period's trim is close to the wall's own colour.
        float edge = bandMask(fromSeam - (PILASTER_HALF - 0.06), 0.06, pixelX);
        float shadedSide = u > 0.0 ? 1.0 : 0.0;
        vec3 pilaster = mix(baseWallColor * 1.1, trim, 0.5);
        pilaster *= 1.0 - edge * mix(-0.08, 0.3, shadedSide);
        albedo = mix(albedo, pilaster, (1.0 - above(fromSeam, PILASTER_HALF, pixelX)) * detailFade);
      }
    }

    // ---- Belt courses and cornice: they project, and from the street their underside
    // is the face in shade ---------------------------------------------------------------
    if (hasBit(bits, B_BELT_GROUND) && groundTop > 0.0) {
      float t = (y - (groundTop - BELT_HALF)) / (BELT_HALF * 2.0);
      vec3 belt = mix(trim * 0.62, trim, smoothstep(0.22, 0.32, t));
      albedo = mix(albedo, belt, bandMask(y - (groundTop - BELT_HALF), BELT_HALF * 2.0, pixelY));
    }
    if (closeDetail && hasBit(bits, B_BELT_FLOORS)) {
      float floorY = y - (vGrid.y - BASE - SILL);
      float level = floor(floorY / sy + 0.5);
      if (level >= 1.0 && level < rows) {
        float bandY = floorY - level * sy + BELT_HALF;
        vec3 belt = mix(trim * 0.62, trim, smoothstep(0.22, 0.32, bandY / (BELT_HALF * 2.0)));
        albedo = mix(albedo, belt, bandMask(bandY, BELT_HALF * 2.0, pixelY) * detailFade);
      }
    }
    if (corniceHeight > 0.0) {
      float t = (y - corniceBottom) / corniceHeight;
      float tPixel = pixelY / corniceHeight;
      vec3 cornice = mix(trim * 0.5, trim, above(t, 0.17, tPixel));
      if (microDetail && hasBit(bits, B_DENTILS)) {
        float dentil = bandMask(mod(xs, 0.24), 0.12, pixelX);
        float band = above(t, 0.24, tPixel) * (1.0 - above(t, 0.44, tPixel));
        cornice = mix(cornice, mix(trim * 0.62, trim * 1.04, mix(0.5, dentil, fine)), band * detailFade);
      }
      cornice = mix(cornice, trim * 1.08, above(t, 0.86, tPixel));
      albedo = mix(albedo, cornice, above(y, corniceBottom, pixelY));
    }

    #ifdef WEATHERED_FACADES
    // ---- Wear: under everything set into the wall, over everything that is of it ------
    albedo = wornWall(albedo, xs, y, groundHere, wallTop, floor(vFacadeParams.x + 0.5), detailFade, max(pixelX, pixelY));
    float overPlinth = y - max(plinthTop, groundHere);
    if (uWetPlain < 0.5 && microDetail && overPlinth > 0.0 && overPlinth < 3.2 && !hasBit(bits, B_CLADDING)) {
      // Plaster fallen off in small patches, rarer the further up, to the rougher render.
      float gone = plasterGone(vec2(xs + mod(vFacadeParams.x, 61.0) * 1.7, y), max(pixelX, pixelY)) - overPlinth * 0.05;
      albedo = mix(albedo, mix(baseWallColor, PLINTH_STONE, 0.4) * 0.88, smoothstep(0.0, 0.03, gone) * detailFade * fine * 0.4);
    }
    #endif

    // ---- The door and everything it owns ---------------------------------------------
    // The zone is the door with its frame, fanlight, cap and lamp: doorZone() in
    // facadeOrnament.ts, which the CPU uses to keep shop bays out of it.
    bool hasDoor = vFacadeParams.y > 0.5;
    float doorHalf = vDoorRect.z * 0.5;
    float doorBottom = vDoorRect.y - BASE;
    float doorTop = doorBottom + vDoorRect.w;
    float dx = localX - vDoorRect.x;
    bool shopDoor = hasShop && abs(vDoorStyle.x - 3.0) < 0.5;
    float portal = hasBit(bits, B_PORTAL) ? PORTAL : 0.0;
    float zoneHalf = doorHalf + portal;
    // shopfrontLevels() in facadeOrnament.ts: a low storey slims the band, not the glass.
    float fasciaTop = groundTop - BELT_HALF - 0.04;
    float fascia = clamp(fasciaTop - FASCIA_FLOOR, FASCIA_MIN, FASCIA);
    float fasciaBottom = fasciaTop - fascia;
    float glassTop = fasciaBottom - 0.08;
    float frameTop = doorTop;
    if (hasBit(bits, B_ARCHED_PORTAL)) frameTop += doorHalf;
    else if (hasBit(bits, B_FANLIGHT)) frameTop += FANLIGHT;
    float capBottom = frameTop + portal;
    float capTop = capBottom + (hasBit(bits, B_PORTAL_CAP) ? PORTAL_CAP : 0.0);
    float zoneTop = shopDoor ? glassTop : capTop + (hasBit(bits, B_DOOR_LAMP) ? DOOR_LAMP : 0.0);
    bool inDoorZone = hasDoor && abs(dx) <= zoneHalf && y >= doorBottom - 0.02 && y <= zoneTop;

    // ---- Shopfront ----------------------------------------------------------------------
    if (hasShop && y < groundTop - BELT_HALF && !inDoorZone) {
      float bayHalf = (sx - PIER) * 0.5;
      float firstCentre = vGrid.x + ww * 0.5;
      float shopLeft = firstCentre - bayHalf - PIER * 0.5;
      float shopWidth = (columns - 1.0) * sx + bayHalf * 2.0 + PIER;
      int signIndex = clamp(shopCode / 4, 0, ${SIGN_PALETTE.length - 1});
      if (columns > 0.0) {
        float along = bandMask(localX - shopLeft, shopWidth, pixelX);
        // Faded and dirty: the swatch under a coat of grime.
        vec3 board = mix(uSignPalette[signIndex], GRIME, 0.45);
        // Lettering: a row of glyph-sized blocks centred on the shop, some of them left
        // out as the gaps between words. None where a neon sign hangs on the band: the
        // sign is the shop's name, and lettering beside it read as a second one.
        float letters = 0.0;
        if (closeDetail) {
          if (!hasBit(bits, B_SIGN_BOARD)) {
            float textHalf = min(2.1, shopWidth * 0.32);
            float lx = localX - (shopLeft + shopWidth * 0.5 - textHalf);
            float ly = y - (fasciaBottom + fascia * 0.28);
            letters = bandMask(lx, textHalf * 2.0, pixelX) * bandMask(ly, fascia * 0.44, pixelY)
              * bandMask(mod(lx, 0.24), 0.16, pixelX)
              // Over a third of the letters gone: signage nobody has fixed.
              * step(0.38, noiseAt(vec2(lx / 0.24, float(signIndex) * 5.0 + vFacadeParams.x)));
            letters = mix(0.35 * bandMask(lx, textHalf * 2.0, pixelX) * bandMask(ly, fascia * 0.44, pixelY), letters, fine) * detailFade;
          }
        }
        float fasciaMask = along * bandMask(y - fasciaBottom, fascia, pixelY);
        albedo = mix(albedo, mix(board, LETTERING, letters), fasciaMask);
        emissive += LETTERING * 0.12 * glowScale * letters * fasciaMask;
      }
      float bayCentre = firstCentre + cellX * sx;
      bool bayClear = inColumns
        && (!hasDoor || abs(bayCentre - vDoorRect.x) >= bayHalf + zoneHalf + SHOP_DOOR_MARGIN);
      if (bayClear && y < fasciaBottom) {
        float riser = shopScheme == 1 ? RISER_BAYS : (shopScheme == 2 ? RISER_GLAZED : RISER_ARCHED);
        // Glazed fronts run nearly continuous, split only by slim mullions.
        float glassHalf = shopScheme == 2 ? sx * 0.5 - 0.05 : bayHalf;
        float au = abs(u);
        float glass = (1.0 - above(au, glassHalf, pixelX)) * bandMask(y - riser, glassTop - riser, pixelY);
        if (closeDetail && shopScheme == 3) {
          // A round head: the arch springs a half-bay below the glass top.
          float spring = glassTop - glassHalf;
          float archDistance = length(vec2(u, max(y - spring, 0.0)));
          float inArch = 1.0 - above(archDistance, glassHalf, max(pixelX, pixelY));
          glass = mix(glass, (1.0 - above(au, glassHalf, pixelX)) * above(y, riser, pixelY) * inArch, detailFade);
          float archivolt = (1.0 - above(archDistance, glassHalf + 0.14, max(pixelX, pixelY)))
            * above(y, spring, pixelY) * (1.0 - inArch);
          albedo = mix(albedo, trim, archivolt * detailFade);
          if (hasBit(bits, B_KEYSTONE)) {
            float key = (1.0 - above(au, 0.1 + (y - glassTop) * 0.25, pixelX))
              * bandMask(y - (glassTop - 0.04), 0.22, pixelY);
            albedo = mix(albedo, trim * 1.1, key * detailFade);
          }
        }
        // The panel under the glass, the bay's width.
        float riserMask = (1.0 - above(au, glassHalf, pixelX)) * (1.0 - above(y, riser, pixelY));
        vec3 riserColor = shopScheme == 3 ? trim * 0.9 : SHOP_FRAME * 1.4;
        albedo = mix(albedo, riserColor, riserMask);
        if (glass > 0.0) {
          float frameW = 0.06;
          float pane = (1.0 - above(au, glassHalf - frameW, pixelX))
            * bandMask(y - riser - frameW, glassTop - riser - frameW * 2.0, pixelY);
          vec3 sky = mix(mix(baseWallColor * 0.12, vec3(0.08, 0.12, 0.16), 0.55), uSkyColor * 0.5, 0.35);
          vec3 farGlassColor = mix(mix(sky, GRIME, 0.3), vec3(0.14), 0.3);
          vec3 farShopEmissive = SHOP_LIGHT * 0.12 * SHOP_GLOW * glowScale * pane * uNightFactor;
          if (closeDetail) {
            float bars = 0.0;
            if (shopScheme == 1) {
              bars = max(bars, bandMask(y - (glassTop - 0.55), 0.06, pixelY));
              if (glassHalf > 1.1) bars = max(bars, bandMask(u + 0.03, 0.06, pixelX));
            }
            if (shopScheme == 3) pane = mix(pane, glass * (1.0 - above(length(vec2(u, max(y - (glassTop - glassHalf), 0.0))), glassHalf - frameW, pixelX)), detailFade);
            // Behind the glass: shelves of goods, from the shared noise, per bay.
            float gy = y - riser;
            float slot = floor((u + glassHalf) / 0.32);
            float shelfRow = floor(gy / 0.55);
            float goods = noiseAt(vec2(slot + cellX * 7.0 + vFacadeParams.x, shelfRow + 11.0));
            float shelf = bandMask(mod(gy, 0.55), 0.04, pixelY) * step(gy, 1.7);
            // Grey, half-empty shelves: most of a bay's slots hold nothing.
            float stocked = step(0.62, goods);
            vec3 interior = mix(vec3(0.34, 0.32, 0.29), vec3(0.27, 0.29, 0.3), goods) * (0.35 + 0.4 * goods * stocked);
            interior = mix(interior, vec3(0.5, 0.5, 0.47), step(1.7, gy) * 0.35);
            interior = mix(interior, vec3(0.08), shelf * fine);
            // Most bays dark, by day and nearly all of them at night: closed, or gone.
            float shopLit = step(noiseAt(vec2(cellX + 23.0, vFacadeParams.x + 5.0)), mix(0.4, 0.1, uNightFactor));
            vec3 closeGlassColor = mix(mix(sky, GRIME, 0.3), interior * 0.4, 0.3);
            vec3 glassColor = mix(farGlassColor, closeGlassColor, detailFade);
            albedo = mix(albedo, SHOP_FRAME, glass - pane);
            albedo = mix(albedo, glassColor, pane);
            albedo = mix(albedo, SHOP_FRAME, bars * pane * detailFade);
            emissive += SHOP_LIGHT * interior * SHOP_GLOW * glowScale * shopLit * pane * (1.0 - bars) * detailFade
              + farShopEmissive * (1.0 - detailFade);
          } else {
            albedo = mix(albedo, SHOP_FRAME, glass - pane);
            albedo = mix(albedo, farGlassColor, pane);
            emissive += farShopEmissive;
          }
        }
      }
    }

    // ---- Windows ------------------------------------------------------------------------
    if (inColumns && cellY >= 0.0 && cellY < rows && !inDoorZone) {
      float cellLeft = vGrid.x + cellX * sx;
      float cellBottom = vGrid.y + cellY * sy - BASE;
      // A shopfront owns its storey: the grid's ground row is not drawn over it.
      bool shopStorey = hasShop && cellBottom < groundTop;
      // A door doesn't just blank the pixels directly under it — it blanks the whole
      // window module in its column/row, frame, fanlight and lamp included. Per-pixel
      // masking let a door slice through the middle of a window cell, leaving a jagged
      // sliver of frame and glass hugging the doorway; small low-rise houses (whose
      // ground floor starts low enough for row 0 to reach door height) hit this
      // constantly. Dropping the cell reads as one clean gap punched in the window row,
      // and short buildings still keep their other ground-floor windows.
      bool cellOverlapsDoor = hasDoor &&
        cellLeft < vDoorRect.x + zoneHalf &&
        cellLeft + ww > vDoorRect.x - zoneHalf &&
        cellBottom < zoneTop &&
        cellBottom + wh > doorBottom;

      // A window the hill reaches: its sill under the ground line at either side of it, or
      // within GROUND_CLEARANCE of it. Only where there is a hill, so on flat ground a low
      // sill is drawn as it always was.
      float cellGround = max(
        mix(groundStart, groundEnd, clamp((cellLeft - CORNER_HALF) / wallLength, 0.0, 1.0)),
        mix(groundStart, groundEnd, clamp((cellLeft + ww - CORNER_HALF) / wallLength, 0.0, 1.0)));
      bool buried = cellGround > 0.0 && cellBottom < cellGround + GROUND_CLEARANCE;

      if (!shopStorey && !cellOverlapsDoor && !buried) {
        float hw = ww * 0.5;
        float hh = wh * 0.5;
        float surround = closeDetail && hasBit(bits, B_SURROUND) ? SURROUND : 0.0;
        if (closeDetail) {
          if (surround > 0.0) {
            float outer = bandMask(u + hw + surround, ww + surround * 2.0, pixelX)
              * bandMask(v + hh + surround, wh + surround * 2.0, pixelY);
            albedo = mix(albedo, trim, outer * detailFade);
          }
          float headTop = hh + surround;
          if (hasBit(bits, B_LINTEL)) {
            float capHalf = hw + surround + 0.08;
            float cap = bandMask(u + capHalf, capHalf * 2.0, pixelX) * bandMask(v - headTop, LINTEL, pixelY);
            float underside = 1.0 - above(v, headTop + 0.04, pixelY);
            albedo = mix(albedo, mix(trim * 1.06, trim * 0.6, underside), cap * detailFade);
            headTop += LINTEL;
            // A pediment over the first floor's windows only: the piano nobile.
            if (hasBit(bits, B_PEDIMENT) && cellY > 0.5 && cellY < 1.5) {
              float pedimentHalf = capHalf + 0.04;
              float pv = v - headTop;
              float rake = pv / PEDIMENT + abs(u) / pedimentHalf;
              float rakePixel = pixelY / PEDIMENT + pixelX / pedimentHalf;
              float inside = above(pv, 0.0, pixelY) * (1.0 - above(rake, 1.0, rakePixel));
              float tympanum = above(pv, 0.07, pixelY) * (1.0 - above(rake, 0.74, rakePixel));
              albedo = mix(albedo, trim * 1.04, inside * detailFade);
              albedo = mix(albedo, trim * 0.8, tympanum * detailFade);
            }
          }
          if (hasBit(bits, B_KEYSTONE) && surround > 0.0) {
            float kv = v - (hh - 0.02);
            float keyHalf = 0.07 + kv * 0.2;
            float key = bandMask(kv, surround + 0.12, pixelY) * (1.0 - above(abs(u), keyHalf, pixelX));
            albedo = mix(albedo, trim * 1.1, key * detailFade);
          }
          if (hasBit(bits, B_SILL)) {
            float ledgeHalf = hw + surround + 0.06;
            float ledgeTop = -hh - surround;
            float across = bandMask(u + ledgeHalf, ledgeHalf * 2.0, pixelX);
            albedo = mix(albedo, albedo * 0.72, across * bandMask(v - (ledgeTop - SILL_LEDGE - 0.08), 0.08, pixelY) * detailFade);
            albedo = mix(albedo, trim * 1.08, across * bandMask(v - (ledgeTop - SILL_LEDGE), SILL_LEDGE, pixelY) * detailFade);
          }
        }

        if (closeDetail && abs(u) > hw && ((finish >> 16) & 1) == 1) {
          // Open shutters flat against the wall, a leaf each side (fitFinish has the room).
          float leaf = min(hw, (sx - ww) * 0.5 - surround - ${glsl(SHUTTER_GAP)});
          float across = abs(u) - hw - surround;
          float shutter = bandMask(across, leaf, pixelX) * bandMask(v + hh, wh, pixelY);
          float slats = bandMask(mod(v + hh, 0.11), 0.035, pixelY) * bandMask(across - 0.05, leaf - 0.1, pixelX);
          float shade = 1.0 - 0.3 * mix(0.3, slats, fine);
          albedo = mix(albedo, albedo * 0.7, bandMask(across, leaf + 0.04, pixelX) * bandMask(v + hh + 0.05, wh, pixelY) * detailFade);
          albedo = mix(albedo, joineryColor * shade, shutter * detailFade);
        }

        #ifdef WEATHERED_FACADES
        if (closeDetail) {
          // What the rain washes off a sill runs down from its ends. Gone before the cell
          // is, or it would be cut off level under every window.
          float below = -hh - surround - v;
          float reach = min(1.1, (sy - wh) * 0.5 - surround);
          if (below > 0.0 && below < reach) {
            float side = noiseAt(vec2(cellX * 2.0 + step(0.0, u) + vFacadeParams.x, cellY + 31.0));
            float fromEnd = (abs(u) - hw + 0.03) / (0.05 + 0.05 * side);
            float drip = exp(-fromEnd * fromEnd) * (1.0 - below / reach) * smoothstep(0.25, 0.9, side);
            albedo *= 1.0 - 0.15 * (1.0 - uWetness) * drip * detailFade * mix(0.3, 1.0, fine);
          }
        }
        #endif

        float openingMask = bandMask(u + hw, ww, pixelX) * bandMask(v + hh, wh, pixelY);
        // Every window is a clean rectangle with a frame; glazing bars, where a period
        // has them, fade out with distance rather than alias (see fine).
        float frameWidth = 0.055 + float(finish & 3) * 0.012;
        float paneMask = openingMask
          * bandMask(u + hw - frameWidth, ww - frameWidth * 2.0, pixelX)
          * bandMask(v + hh - frameWidth, wh - frameWidth * 2.0, pixelY);
        float frameMask = openingMask - paneMask;
        // A shallow reveal shadow along the head of a plain opening.
        float headShadow = (!closeDetail || surround > 0.0) ? 0.0 : (1.0 - openingMask)
          * bandMask(u + hw, ww, pixelX)
          * bandMask(v - hh, 0.07, pixelY) * detailFade;
        float bars = 0.0;
        if (microDetail) {
          if (hasBit(bits, B_GLAZING_MULLION)) bars = max(bars, bandMask(u + 0.025, 0.05, pixelX));
          if (hasBit(bits, B_GLAZING_TRANSOM)) bars = max(bars, bandMask(v - (hh - wh * 0.32) + 0.025, 0.05, pixelY));
          int glazing = (finish >> 17) & 3;
          if (glazing == 1) bars = bandMask(abs(u) - ww * 0.18, 0.05, pixelX);
          else if (glazing == 2) {
            vec2 light = vec2(ww, wh) / vec2(ww > 1.5 ? 4.0 : 2.0, 3.0);
            vec2 inLight = vec2(mod(u + hw + 0.02, light.x), mod(v + hh + 0.02, light.y));
            bars = max(bandMask(inLight.x, 0.04, pixelX), bandMask(inLight.y, 0.04, pixelY));
          } else if (glazing == 3) bars = bandMask(u - ww * 0.18, 0.055, pixelX);
          bars *= paneMask * fine * detailFade;
        }

        // Only the one window facadeRecords chose, in the top row: aFacadeParams.z is its
        // column plus one, 0 on the nine walls in ten that have none lit.
        float lit = (vFacadeParams.z > 0.5 && abs(cellX - (vFacadeParams.z - 1.0)) < 0.5 && abs(cellY - (rows - 1.0)) < 0.5) ? 1.0 : 0.0;
        vec3 litColor = uWindowColor;
        if (lit > 0.5) {
          // Deterministic per-room tint shared with SKYLINE_FRAGMENT_SHADER so cool and
          // dim lit windows match identically across the LOD crossfade.
          float noiseKey = floor(vFacadeParams.x + 0.5);
          float roomVal = roomVarietyHash(noiseKey, cellX, cellY);
          litColor = mix(uWindowColor, vec3(0.78, 0.86, 1.0), step(0.82, roomVal) * uWindowVariety);
          litColor *= 1.0 - step(roomVal, 0.12) * 0.4 * uWindowVariety;
        }
        // Unlit glazing picks up a little of the sky it faces, so daytime windows
        // read as reflective glass rather than black holes punched in the wall.
        vec3 darkGlass = mix(
          mix(baseWallColor * 0.12, vec3(0.08, 0.12, 0.16), 0.55),
          uSkyColor * 0.5,
          0.35
        );
        int dressing = (finish >> 19) & 3;
        if (closeDetail && dressing > 0 && paneMask > 0.0 && lit < 0.5) {
          // What hangs behind the glass, no two windows alike and a third of them bare.
          float hung = noiseAt(vec2(cellX + vFacadeParams.x, cellY * 3.0 + 17.0));
          float amount = clamp((hung - 0.33) / 0.67, 0.0, 1.0);
          float cloth = dressing == 1
            ? above(abs(u), hw - ww * (0.1 + 0.26 * amount), pixelX)
            : above(v, hh - wh * amount * 0.85, pixelY);
          float fold = dressing == 1 ? sin(u * 42.0) * 0.12 : bandMask(mod(v, 0.12), 0.03, pixelY) * -0.25;
          vec3 linen = mix(vec3(0.52, 0.47, 0.39), joineryColor, 0.18) * (1.0 + fold * fine);
          darkGlass = mix(darkGlass, linen, cloth * step(0.33, hung) * 0.5 * detailFade);
        }
        vec3 paneColor = mix(darkGlass, litColor, lit);
        vec3 frameColor = joinery > 0 ? joineryColor
          : hasBit(bits, B_LIGHT_FRAMES) ? trim * 0.92 : baseWallColor * 0.34;

        albedo = mix(albedo, frameColor, frameMask);
        albedo = mix(albedo, paneColor, paneMask);
        albedo = mix(albedo, frameColor, bars);
        albedo = mix(albedo, albedo * 0.6, headShadow);
        emissive += litColor * uWindowGlow * glowScale * lit * (paneMask - bars);

        // French balconies: a low iron railing across the upper floors' windows.
        if (closeDetail && hasBit(bits, B_RAILINGS) && cellY > 0.5) {
          float railHalf = hw + 0.05;
          float rv = v + hh;
          float span = bandMask(u + railHalf, railHalf * 2.0, pixelX) * bandMask(rv + 0.02, 0.8, pixelY);
          float rails = max(bandMask(rv - 0.73, 0.045, pixelY), bandMask(rv - 0.05, 0.03, pixelY));
          float balusters = mix(0.18, bandMask(mod(u + railHalf, 0.11), 0.02, pixelX), fine);
          float railing = span * max(rails, balusters) * detailFade;
          albedo = mix(albedo, IRON, railing);
          emissive *= 1.0 - railing;
        }
      }
    }

    // ---- Door assembly ------------------------------------------------------------------
    if (hasDoor && abs(dx) <= zoneHalf + 0.12 && y >= doorBottom - 0.02 && y <= zoneTop) {
      float adx = abs(dx);
      bool onDoor = adx <= doorHalf && y >= doorBottom && y <= doorTop;
      // Whether anyone is home behind this door: the fanlight, the door's glass and its
      // lamp are lit for a few doors in a street at night, as the windows over them are,
      // not for every one of them.
      float doorLit = (closeDetail || (onDoor && vDoorGlass.x > 0.0))
        ? step(noiseAt(vec2(floor(vDoorRect.x * 3.0) + 41.0, vFacadeParams.x + 9.0)), mix(0.3, 0.08, uNightFactor))
        : 0.0;
      if (shopDoor) {
        // The shop door's own transom, up to the display glass.
        float transom = (1.0 - above(adx, doorHalf, pixelX)) * bandMask(y - doorTop, glassTop - doorTop, pixelY);
        float pane = (1.0 - above(adx, doorHalf - 0.06, pixelX)) * bandMask(y - doorTop - 0.06, glassTop - doorTop - 0.12, pixelY);
        albedo = mix(albedo, SHOP_FRAME, transom);
        albedo = mix(albedo, mix(SHOP_FRAME, uSkyColor * 0.4, 0.5), pane);
        emissive += SHOP_LIGHT * 0.25 * SHOP_GLOW * glowScale * pane;
      } else if (closeDetail) {
        bool arched = hasBit(bits, B_ARCHED_PORTAL);
        float rise = max(y - doorTop, 0.0);
        float archDistance = length(vec2(dx, rise));
        // The frame: the zone up to the cap, following the arch where there is one.
        if (portal > 0.0) {
          float frame = (1.0 - above(adx, doorHalf + portal, pixelX)) * (1.0 - above(y, capBottom, pixelY));
          if (arched) frame *= 1.0 - above(archDistance, doorHalf + portal, max(pixelX, pixelY));
          albedo = mix(albedo, trim, frame * above(y, doorBottom, pixelY) * detailFade);
        }
        if (hasBit(bits, B_PORTAL_CAP)) {
          float cap = (1.0 - above(adx, doorHalf + portal + 0.1, pixelX)) * bandMask(y - capBottom, PORTAL_CAP, pixelY);
          float underside = 1.0 - above(y, capBottom + 0.04, pixelY);
          albedo = mix(albedo, mix(trim * 1.06, trim * 0.6, underside), cap * detailFade);
        }
        // Fanlight: a semicircle the door's width, or a square-headed light over it.
        float fan = 0.0;
        if (arched) fan = (1.0 - above(archDistance, doorHalf - 0.04, max(pixelX, pixelY))) * above(y, doorTop + 0.05, pixelY);
        else if (hasBit(bits, B_FANLIGHT)) fan = (1.0 - above(adx, doorHalf - 0.04, pixelX)) * bandMask(y - doorTop - 0.06, FANLIGHT - 0.1, pixelY);
        if (fan > 0.0) {
          float bar = bandMask(dx + 0.02, 0.04, pixelX) * fine;
          vec3 glass = mix(baseWallColor * 0.1, uSkyColor * 0.5, 0.4);
          albedo = mix(albedo, mix(glass, IRON, bar), fan * detailFade);
          emissive += uWindowColor * uWindowGlow * glowScale * 0.8 * fan * (1.0 - bar) * doorLit * detailFade;
        }
        if (hasBit(bits, B_DOOR_LAMP)) {
          float lampBottom = capTop + 0.06;
          float housing = (1.0 - above(adx, 0.09, pixelX)) * bandMask(y - lampBottom, DOOR_LAMP - 0.08, pixelY);
          float lampGlass = (1.0 - above(adx, 0.055, pixelX)) * bandMask(y - lampBottom - 0.05, DOOR_LAMP - 0.18, pixelY);
          albedo = mix(albedo, IRON, housing * detailFade);
          albedo = mix(albedo, LAMP_LIGHT * 0.5, lampGlass * detailFade);
          emissive += LAMP_LIGHT * 2.2 * uNightFactor * lampGlass * doorLit * detailFade;
        }
      }

      if (onDoor) {
        float styleShade = 0.82 + vDoorStyle.x * 0.045;
        // vDoorStyle.w is the door's own swatch in uDoorPalette (see doorSwatchIndex),
        // clamped because an out-of-range uniform-array index is undefined in GLSL.
        int doorSwatch = int(clamp(vDoorStyle.w + 0.5, 0.0, ${(DOOR_PALETTE.length - 1).toFixed(1)}));
        vec3 doorColor = vDoorStyle.w < 0.0 ? uDoorColor : uDoorPalette[doorSwatch];
        albedo = doorColor * styleShade;
        #ifdef WEATHERED_FACADES
        // Kicked and splashed at the bottom.
        albedo = mix(albedo, GRIME, 0.16 * (1.0 - smoothstep(0.05, 0.55, y - doorBottom)));
        #endif

        if (closeDetail) {
          float doorLocalX = (dx + doorHalf) / max(vDoorRect.z, 0.001);
          float panelLineDistance = abs(fract(doorLocalX * max(vDoorStyle.z, 1.0)) - 0.5);
          if (panelLineDistance > 0.5 - vDoorStyle.y) {
            albedo *= mix(1.0, 0.55, detailFade);
          }
          // A rail across the leaf at lock height and a kick plate, so a solid door reads
          // as panelled joinery rather than a painted rectangle.
          float doorY = y - doorBottom;
          albedo *= 1.0 - 0.3 * detailFade * max(bandMask(doorY - 0.98, 0.07, pixelY), bandMask(doorY, 0.14, pixelY)) * fine;
        }

        // A door's own glazed pane (see doorPlacement.ts's glassPaneForDoor) — sized and
        // vertically offset relative to the door rect, so it's always a sub-region of the
        // door itself and never spills onto the surrounding wall. aDoorGlass.x == 0 means
        // this door has no glass (a plain solid door).
        float glassHalfWidth = vDoorGlass.x * 0.5;
        if (
          vDoorGlass.x > 0.0 &&
          abs(dx) <= glassHalfWidth &&
          localY >= vDoorGlass.y &&
          localY <= vDoorGlass.y + vDoorGlass.z
        ) {
          // The pane reads as light spilling out through the doorway, over a faint tint
          // of the door's own frame color.
          albedo *= mix(1.0, 0.3, detailFade);
          emissive += uWindowColor * uWindowGlow * glowScale * doorLit * detailFade;
        }
      }
    }

    // Contact shadow at the real, visible ground line. The shadow map's own normalBias
    // — needed so a wall's face doesn't acne against itself — pushes its sample point
    // away from exactly this corner, which is where a caster/receiver pair sits closest
    // together. Without something to counter it, the base of every wall in the city read
    // as a stray *bright* line: lighter than the wall above it, right where a building
    // should look most anchored to the ground. Local y=0 is WALL_BASE_SINK below the real
    // base (facadeQuad.ts), so the visible seam is at y == WALL_BASE_SINK.
    float groundContact = 1.0 - smoothstep(0.0, 0.6, vLocalPos.y - ${WALL_BASE_SINK.toFixed(1)});
    albedo *= 1.0 - groundContact * 0.3;
    #ifdef WEATHERED_FACADES
    if (uWetness > 0.0) albedo *= wetWall(vWorldNormal, xs, y, floor(vFacadeParams.x + 0.5), max(pixelX, pixelY));
    #endif

    float shadowMask = getShadowMask() * cloudSunlight(lampWorldPosition(vViewPosition));
    vec2 nightShare = wallNightShare(vLocalPos.y - ${WALL_BASE_SINK.toFixed(1)});
    vec3 color = uCelShaded > 0.5
      ? shadeSurfaceCelWith(albedo, vWorldNormal, shadowMask, vViewPosition, uSunResponse, nightShare)
      : shadeSurfaceWith(albedo, vWorldNormal, shadowMask, vViewPosition, uSunResponse, nightShare);
    color += emissive;
    gl_FragColor = vec4(color, 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    // THREE.Color stores values in linear space (ColorManagement); built-in
    // materials convert back to the renderer's sRGB output via this chunk, but
    // a custom ShaderMaterial has to opt in explicitly or everything renders
    // far too dark.
    #include <colorspace_fragment>
    // Last, as three's own: the colour comes graded (skyFog.ts).
    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    // The sky's colour where the sky is behind: a wall is what stands up into it.
    vec3 haze = hazeBehind(fogColor, fogFactor, lampWorldPosition(vViewPosition) - cameraPosition);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, haze, fogFactor);
  }
`;

/**
 * How hard the direct sun drives a facade, relative to every other surface in the scene
 * (see the note on uSunResponse in shaderLighting).
 *
 * A building is the one thing in this world with large flat sides facing four different
 * directions at once, and that is what should say where the sun is: the south wall hot,
 * the north wall in its own shade, the two ends somewhere between. At a response of 1 the
 * hemisphere ambient term was close enough to the direct term that all four walls landed
 * within a few percent of each other, and a block read as a flat cut-out at every hour of
 * the day. Above 1 the sun-facing wall separates from the shaded one while the shaded one
 * still keeps its ambient — brighter where the light lands, not darker everywhere else.
 */
export const FACADE_SUN_RESPONSE = 1.85;

export function getOrCreateFacadeMaterial(
  profileKey: string,
  profile: FacadeProfile,
  materialsMap: Map<string, THREE.ShaderMaterial>,
  /** The cross-fade to the skyline, shared by reference with every material on its edge;
   * absent, a material of its own that never fades. */
  lod: LodFadeUniforms = createLodFadeUniforms(),
  /** Whether to use cell-shaded (toon) lighting. */
  celShaded = false,
): THREE.ShaderMaterial {
  // Include celShaded in the cache key so we don't mix materials with different shading modes
  const cacheKey = `${profileKey}:${celShaded ? 'cel' : 'smooth'}`;
  if (materialsMap.has(cacheKey)) {
    return materialsMap.get(cacheKey)!;
  }

  const windowColor = new THREE.Color(profile.windowColor);
  const doorColor = new THREE.Color(profile.doorColor);

  const material = new THREE.ShaderMaterial({
    vertexShader: withLogDepthBias(FACADE_VERTEX_SHADER, DEPTH_BIAS.facade),
    fragmentShader: FACADE_FRAGMENT_SHADER,
    // THREE.UniformsLib.fog supplies fogColor/fogDensity — for built-in material
    // types WebGLPrograms auto-merges that in, but for a plain ShaderMaterial the
    // renderer's per-frame uniform cache is just `material.uniforms` verbatim, so
    // without merging it in ourselves `material.fog = true` crashes the renderer
    // the first time it tries to refresh a fog uniform that was never declared here.
    // UniformsLib.lights is here for exactly the same reason, for `lights: true`:
    // it's what the <shadowmap_pars_*>/<shadowmask_pars_fragment> chunks below read
    // to receive the scene's directional shadow.
    uniforms: {
      ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog, THREE.UniformsLib.lights, {
        ...createSceneLightingUniforms(),
        uWindowColor: { value: windowColor },
        uDoorColor: { value: doorColor },
        uDoorPalette: { value: doorPaletteColors() },
        uSignPalette: { value: signPaletteColors() },
        uPaint: { value: paintUniformColors() },
        uWindowGlow: { value: profile.windowGlow ?? 0.8 },
        uWindowVariety: { value: profile.windowVariety ?? 1 },
        uNoise: { value: getSharedNoiseTexture() },
        uSunResponse: { value: FACADE_SUN_RESPONSE },
        uLodSide: { value: -1 },
        uCelShaded: { value: celShaded },
      }]),
      // By reference, not merged (merge clones): the fade's edge moves for every material
      // on it at once.
      ...lod,
      ...WET_UNIFORMS,
      ...CLOUD_SHADOW_UNIFORMS,
      ...SKY_COLOR_UNIFORMS,
      uSurfaceWear: surfaceWearUniform(),
    },
    /**
     * Outward only. A wall quad's +z is its outward normal (facadeRenderer builds the
     * instance basis from the footprint edge's outward normal), so FrontSide draws the
     * windowed face and nothing else. Under DoubleSide the same window grid, doors and
     * lit panes were also painted on the *inside* of every wall — visible straight
     * through any building whose far wall you could see over or past, and paid for twice
     * in fragments on a shader that is already the scene's most expensive.
     *
     * Shadows follow from this rather than being configured separately: Three casts a
     * FrontSide material from its back faces, which for a closed shell of zero-thickness
     * walls is exactly right — the shadow starts at the far wall, so a building's own lit
     * face never shadow-acnes against itself.
     */
    side: THREE.FrontSide,
    fog: true,
    lights: true,
  });

  materialsMap.set(cacheKey, material);
  return material;
}
