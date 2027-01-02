/** Named facade color palettes plus keyword-based area classification (historic/commercial/etc.) used to pick one. */
import * as THREE from 'three';

import { currentRegion, type Region } from '@/world/region';

export type FacadeColorScheme =
  | 'stockholm-dusk' | 'nordic-day' | 'night-noir' | 'high-contrast';
export type FacadeAreaKind =
  | 'historic' | 'residential' | 'commercial' | 'industrial' | 'mixed' | 'unknown';
export type FacadeVariant = 0 | 1 | 2;
export type FacadeFamily = 'residential' | 'office' | 'commercial' | 'industrial' | 'store';

interface FacadePalette {
  residential: string;
  commercial: string;
  office: string;
  industrial: string;
  store: string;
  litWindow: string;
  doorAccent: string;
  pavement: string;
}

export const FACADE_PALETTES: Record<FacadeColorScheme, FacadePalette> = {
  'stockholm-dusk': { residential: '#6F655D', commercial: '#755C55', office: '#566473', industrial: '#665B50', store: '#8B4A3D', litWindow: '#FFD98A', doorAccent: '#9A603F', pavement: '#77736C' },
  'nordic-day': { residential: '#D8D3C8', commercial: '#C9B8A5', office: '#A9BBC8', industrial: '#B6B1A7', store: '#D9855F', litWindow: '#FFF2C2', doorAccent: '#76523C', pavement: '#C8C5BD' },
  'night-noir': { residential: '#2B2E33', commercial: '#342F32', office: '#202A35', industrial: '#35312D', store: '#4A2A28', litWindow: '#D7E8FF', doorAccent: '#7A5848', pavement: '#414349' },
  'high-contrast': { residential: '#737373', commercial: '#806A54', office: '#3F607A', industrial: '#6B624D', store: '#B5502E', litWindow: '#FFF59D', doorAccent: '#E69F00', pavement: '#B5B5B5' },
};

/** Falu red: the iron-oxide paint on most of Sweden's wooden houses. */
export const FALU_RED = '#853A2D';
/** Ochre plaster, Stockholm's commonest stone-city colour. */
export const OCHRE = '#C8A35C';

/**
 * What the CSS colour names in mapped data mean on a Stockholm wall. The tiles say
 * `yellow`, `red`, `firebrick`; taken literally those are traffic-sign primaries no
 * render of this city should show, so the garish ones map to the pigments a mapper
 * saying that word was looking at. Every value already sits inside the grading clamp
 * (see gradeFacadeColour), so the clamp never shifts one of these.
 */
export const FACADE_PIGMENTS: Readonly<Record<string, string>> = {
  yellow: OCHRE, gold: OCHRE,
  red: FALU_RED, firebrick: FALU_RED, darkred: FALU_RED, maroon: FALU_RED, crimson: FALU_RED,
  brown: '#7A5644', green: '#6E8467', blue: '#5D7891', black: '#3B3B3B', white: '#D4CFC2',
  beige: '#CDB99A', lightyellow: '#DDCD9C', brick: '#9A5B45', cream: '#E3D6B4',
};

interface WallSwatch {
  color: string;
  weight: number;
}
type WallBands = ReadonlyArray<{ maxHeight: number; swatches: readonly WallSwatch[] }>;

/**
 * Wall colours for the ~90% of buildings the data says nothing about, banded by height
 * because that is what tells a villa from a stone-city block from a tower here. Every
 * unmapped wall used to be one dusk grey-brown give or take a few percent.
 */
const STOCKHOLM_WALL_SWATCHES: WallBands = [
  // Villas and small houses: falu red, white and cream, ochre, and the pale paints between.
  {
    maxHeight: 9,
    swatches: [
      { color: FALU_RED, weight: 0.34 },
      { color: '#D4CFC2', weight: 0.14 },
      { color: '#E0D3B0', weight: 0.12 },
      { color: OCHRE, weight: 0.13 },
      { color: '#DCC07F', weight: 0.06 },
      { color: '#B4B8AE', weight: 0.06 },
      { color: '#A9B79F', weight: 0.06 },
      { color: '#9FB0B8', weight: 0.05 },
      { color: '#6F7F78', weight: 0.04 },
    ],
  },
  // Stone-city and mid-century blocks: ochre, apricot, rose, beige, light plaster, brick.
  {
    maxHeight: 30,
    swatches: [
      { color: OCHRE, weight: 0.13 },
      { color: '#D6C58F', weight: 0.09 },
      { color: '#DDB48A', weight: 0.1 },
      { color: '#D39A7E', weight: 0.1 },
      { color: '#CFA79B', weight: 0.07 },
      { color: '#CDB99A', weight: 0.1 },
      { color: '#DCD2BC', weight: 0.08 },
      { color: '#BEB9AF', weight: 0.08 },
      { color: '#9A5B45', weight: 0.08 },
      { color: '#B07458', weight: 0.06 },
      // Across the wheel from the ochres and from the brick: the few that set them off.
      { color: '#8FA1AB', weight: 0.06 },
      { color: '#A9B59A', weight: 0.05 },
    ],
  },
  // Towers: concrete and brick, and the coloured panels of the sixties.
  {
    maxHeight: Infinity,
    swatches: [
      { color: '#A39F96', weight: 0.22 },
      { color: '#C4BDAE', weight: 0.18 },
      { color: '#84827D', weight: 0.1 },
      { color: '#8A4F3C', weight: 0.14 },
      { color: '#A0705A', weight: 0.12 },
      { color: '#C9AE84', weight: 0.1 },
      { color: '#8C9DA3', weight: 0.08 },
      { color: '#98A58F', weight: 0.06 },
    ],
  },
];

/** The same three heights elsewhere: a house, a block, a tower. Broad regional habits, not
 * surveys: what the eye expects of a street there. */
const wallBands = (house: WallSwatches, block: WallSwatches, tower: WallSwatches): WallBands => [
  { maxHeight: 9, swatches: weighted(house) },
  { maxHeight: 30, swatches: weighted(block) },
  { maxHeight: Infinity, swatches: weighted(tower) },
];
type WallSwatches = Readonly<Record<string, number>>;
const weighted = (swatches: WallSwatches): WallSwatch[] =>
  Object.entries(swatches).map(([color, weight]) => ({ color, weight }));

const REGIONAL_WALLS: Readonly<Record<Region, WallBands>> = {
  nordic: STOCKHOLM_WALL_SWATCHES,
  // Brick and render, then stone and brick, then concrete.
  temperate: wallBands(
    { '#9A5B45': 0.28, '#DAD5C8': 0.26, '#E0D3B0': 0.18, '#C9B493': 0.14, '#B8B2A4': 0.14 },
    { '#D2C6AC': 0.28, '#DAD5C8': 0.2, '#9A5B45': 0.2, '#C4B08C': 0.16, '#7E5344': 0.08, '#B4B0A6': 0.06, '#C9A58A': 0.07, '#A3AEA0': 0.04, '#9CABB3': 0.04 },
    { '#A9A69E': 0.4, '#C2BEB4': 0.3, '#8F8B84': 0.15, '#A0705A': 0.15 },
  ),
  // Limestone, cream to grey, and its plaster neighbours.
  paris: wallBands(
    { '#DDD3BC': 0.36, '#D3C7AC': 0.24, '#DAD5C8': 0.24, '#C9B493': 0.12, '#A9785F': 0.04 },
    { '#D9CDB2': 0.36, '#CFC2A4': 0.26, '#DDD5C4': 0.24, '#C6BBA4': 0.12, '#B08A70': 0.02 },
    { '#C2BEB4': 0.5, '#B5B0A4': 0.3, '#A9A69E': 0.2 },
  ),
  // Dark timber over white render.
  alpine: wallBands(
    { '#6B4A33': 0.38, '#8A6243': 0.2, '#DCD8CC': 0.32, '#E0D3B0': 0.1 },
    { '#DCD8CC': 0.42, '#E0D3B0': 0.2, '#7A563B': 0.14, '#CDB99A': 0.12, '#D8BE8C': 0.1, '#CFA79B': 0.06, '#A9B59A': 0.05 },
    { '#C2BEB4': 0.6, '#A9A69E': 0.4 },
  ),
  // Whitewash, cream and sun-worn ochre and rose.
  mediterranean: wallBands(
    { '#E2DED2': 0.5, '#E3D6B4': 0.2, '#D8BE8C': 0.14, '#D3A084': 0.09, '#C9B493': 0.07 },
    { '#E3D6B4': 0.26, '#E2DED2': 0.22, '#D8BE8C': 0.2, '#D3A084': 0.14, '#CDB99A': 0.1, '#BE8B76': 0.07, '#D9AE93': 0.08, '#B4BBA0': 0.04, '#A9B6BA': 0.03 },
    { '#D6CFBE': 0.5, '#C9BBA0': 0.3, '#B5B2AA': 0.2 },
  ),
  // Mud brick, sandstone and plaster the colour of both.
  desert: wallBands(
    { '#D2B68C': 0.32, '#C6A57A': 0.22, '#E0D2B4': 0.24, '#DCD6C8': 0.12, '#B58E68': 0.1 },
    { '#D8C4A0': 0.34, '#C9AE86': 0.24, '#E0D6C0': 0.24, '#BFA080': 0.1, '#CFC8BA': 0.08 },
    { '#CFC3AA': 0.4, '#B9B3A6': 0.3, '#D8D2C4': 0.3 },
  ),
  // Limewash in every colour, stained by the rain, and bare concrete.
  tropical: wallBands(
    { '#DCD8C8': 0.26, '#E0CC94': 0.18, '#8FB5AE': 0.12, '#D69C7E': 0.13, '#A9BE96': 0.1, '#B0ACA2': 0.15, '#9DB4C4': 0.06 },
    { '#D4CFBE': 0.3, '#B4B0A6': 0.22, '#DCC898': 0.16, '#D3A78C': 0.12, '#A8BDB4': 0.1, '#C9B493': 0.1, '#A3B6C2': 0.06, '#D8BBAA': 0.06 },
    { '#C9C6BC': 0.45, '#AFACA4': 0.3, '#D6CFBE': 0.25 },
  ),
  // Pale siding and small tile, with dark timber among the houses.
  eastAsia: wallBands(
    { '#D8D4CA': 0.34, '#C8BCA6': 0.22, '#B2AEA6': 0.16, '#6E5646': 0.14, '#8C8A86': 0.08, '#D9CBA8': 0.06 },
    { '#D2CEC4': 0.3, '#C2B6A2': 0.22, '#ABA8A2': 0.2, '#A68672': 0.12, '#DAD6CC': 0.12, '#B98F78': 0.06, '#9DA79E': 0.05, '#A3ACB2': 0.05 },
    { '#C6C4BE': 0.4, '#A8A8A6': 0.3, '#B6AA98': 0.2, '#8C8C8C': 0.1 },
  ),
  // Painted clapboard, then brick and brownstone.
  northAmerica: wallBands(
    { '#DCD9D0': 0.32, '#C2BCAC': 0.18, '#A3AEB6': 0.12, '#D8CBA6': 0.14, '#8E5444': 0.14, '#9AA58C': 0.1 },
    { '#8E5444': 0.26, '#A8705A': 0.16, '#C8B592': 0.2, '#6E4A3E': 0.1, '#B8B2A6': 0.16, '#D4CCB8': 0.12, '#A3AEB6': 0.05, '#9AA58C': 0.04 },
    { '#C2B69E': 0.3, '#A9A69E': 0.25, '#8A5F4E': 0.2, '#D0CABC': 0.25 },
  ),
};

/** Offices, works and the north's shops and hotels: stone, glass greys, brick and sheet
 * metal. They had one colour each, and any business street was a single block of slate. */
const WORKPLACE_WALLS = {
  office: weighted({
    '#5E6C7A': 0.2, '#8895A0': 0.14, '#B9B2A3': 0.18, '#A08F7C': 0.12, '#8A5A48': 0.12,
    '#6F7F78': 0.1, '#CFC8B8': 0.14,
  }),
  commercial: weighted({
    '#8A6A5C': 0.18, '#C2AE8E': 0.2, '#9A5B45': 0.16, '#B9B2A3': 0.16, '#C4937A': 0.12,
    '#7B8B94': 0.1, '#8E9B86': 0.08,
  }),
  industrial: weighted({
    '#8B5A48': 0.28, '#8F8B83': 0.24, '#A79A82': 0.16, '#6E7B80': 0.14, '#7A8672': 0.1, '#B08A5A': 0.08,
  }),
} as const;

/** A workplace's wall by a stable 0..1 `unit`, leaning to its quarter's key as a house does. */
export function pickWorkplaceSwatch(
  family: keyof typeof WORKPLACE_WALLS, unit: number, quarter: number | null = null,
): string {
  const swatches = WORKPLACE_WALLS[family];
  return pickSwatch(quarter === null ? swatches : keyedSwatches(swatches, pickSwatch(swatches, quarter)), unit);
}

/** Whether hotels and shops-in-a-block are painted as the houses round them are. In the
 * Nordic palette they have a dusk brown of their own; on Santorini that is a brown hotel
 * in a white village. */
export const paintsCommercialLocally = (region: Region): boolean => region !== 'nordic';

/** Side of a quarter, metres: a few blocks, so a street keeps one key and the next has another. */
const QUARTER_SIZE = 170;

/** The quarter a building stands in, as a stable 0..1 that picks its key colour. */
export function quarterUnit(x: number, z: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
  const column = Math.floor(x / QUARTER_SIZE);
  const row = Math.floor(z / QUARTER_SIZE);
  let hash = Math.imul(column ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(row ^ 0x7f4a7c15, 0xc2b2ae35);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = Math.imul(hash ^ (hash >>> 13), 0x297a2d39);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4_294_967_296;
}

/** How much oftener than city-wide a quarter paints its key colour, and its key's
 * neighbours on the wheel; whites and greys go with anything and keep their share. The
 * rest become the rare accent. */
const KEY_SHARE = 4;
const NEIGHBOUR_SHARE = 1.8;
const ACCENT_SHARE = 0.35;
/** Hues this near each other (of 1) are neighbours: some 18 degrees, ochre to salmon. */
const NEIGHBOUR_HUE = 0.05;
/** Below this HSL saturation a wall reads as white or grey rather than as a hue. */
const NEUTRAL_SATURATION = 0.15;

const hslOf = (hex: string) => new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);

function keyedShare(color: string, key: string): number {
  if (color === key) return KEY_SHARE;
  const own = hslOf(color);
  if (own.s < NEUTRAL_SATURATION) return 1;
  const keyed = hslOf(key);
  if (keyed.s < NEUTRAL_SATURATION) return ACCENT_SHARE;
  const apart = Math.abs(own.h - keyed.h);
  return Math.min(apart, 1 - apart) <= NEIGHBOUR_HUE ? NEIGHBOUR_SHARE : ACCENT_SHARE;
}

/** Each band as every one of its colours would have it as a key. Kept: a build asks once a
 * building. */
const keyedBands = new WeakMap<readonly WallSwatch[], ReadonlyMap<string, readonly WallSwatch[]>>();

function keyedSwatches(swatches: readonly WallSwatch[], key: string): readonly WallSwatch[] {
  let keyed = keyedBands.get(swatches);
  if (!keyed) {
    keyed = new Map(swatches.map(({ color: k }) => [
      k, swatches.map(({ color, weight }) => ({ color, weight: weight * keyedShare(color, k) })),
    ]));
    keyedBands.set(swatches, keyed);
  }
  return keyed.get(key) ?? swatches;
}

function pickSwatch(swatches: readonly WallSwatch[], unit: number): string {
  const total = swatches.reduce((sum, swatch) => sum + swatch.weight, 0);
  let remaining = (Number.isFinite(unit) ? Math.min(Math.max(unit, 0), 0.999_999) : 0) * total;
  for (const swatch of swatches) {
    remaining -= swatch.weight;
    if (remaining < 0) return swatch.color;
  }
  return swatches[swatches.length - 1].color;
}

/**
 * This region's wall colour for an unmapped building of `height`, picked by a stable
 * 0..1 `unit` against the band's weights.
 *
 * With a `quarter` (quarterUnit) the weights lean to that quarter's key colour: one colour
 * leads a street, its neighbours on the wheel follow, and a rare one from across the wheel
 * sets them off. Rolled alone, every house drew from the whole box and any street was the
 * same confetti as the next. The key is picked by the same weights, so the city as a whole
 * keeps much the same mix.
 */
export function pickWallSwatch(
  unit: number, height: number, region: Region = currentRegion(), quarter: number | null = null,
): string {
  const bands = REGIONAL_WALLS[region];
  const { swatches } = bands.find(entry => height <= entry.maxHeight) ?? bands[0];
  return pickSwatch(quarter === null ? swatches : keyedSwatches(swatches, pickSwatch(swatches, quarter)), unit);
}

const AREA_KEYWORDS: Array<[FacadeAreaKind, readonly string[]]> = [
  ['historic', ['gamla stan', 'old town', 'historic']],
  ['industrial', ['industrial', 'warehouse', 'hamn']],
  ['commercial', ['commercial', 'shopping', 'retail']],
  ['residential', ['residential', 'housing', 'apartments']],
  ['mixed', ['mixed', 'civic', 'park']],
];

export function classifyFacadeArea(areaName: string, featureDetails: readonly string[]): FacadeAreaKind {
  const haystack = `${areaName} ${featureDetails.join(' ')}`.trim().toLowerCase();
  return AREA_KEYWORDS.find(([, words]) => words.some(word => haystack.includes(word)))?.[0] ?? 'unknown';
}

export function stableFacadeVariant(identity: string, areaId: string, scheme: FacadeColorScheme): FacadeVariant {
  let hash = 2166136261;
  for (const char of `${identity}|${areaId}|${scheme}`) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (Math.abs(hash >>> 0) % 3) as FacadeVariant;
}

function shifted(hex: string, hue: number, saturation: number, lightness: number): string {
  const color = new THREE.Color(hex);
  color.offsetHSL(hue, saturation, lightness);
  return `#${color.getHexString().toUpperCase()}`;
}

export function resolveFacadeColors(
  scheme: FacadeColorScheme,
  family: FacadeFamily,
  variant: FacadeVariant,
  areaKind: FacadeAreaKind,
) {
  const palette = FACADE_PALETTES[scheme];
  const lightness = ([-0.04, 0, 0.04] as const)[variant];
  const areaHue = scheme === 'high-contrast' ? 0 : areaKind === 'historic' ? 0.015 : areaKind === 'industrial' ? -0.01 : 0;
  const areaSaturation = scheme === 'high-contrast' ? 0 : areaKind === 'historic' ? 0.025 : areaKind === 'industrial' ? -0.03 : 0;
  return {
    wallColor: shifted(palette[family], areaHue, areaSaturation, lightness),
    windowColor: palette.litWindow,
    doorColor: palette.doorAccent,
  };
}
