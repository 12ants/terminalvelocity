/** Named facade color palettes plus keyword-based area classification (historic/commercial/etc.) used to pick one. */
import * as THREE from 'three';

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

/**
 * Wall colours for the ~90% of buildings the data says nothing about, banded by height
 * because that is what tells a villa from a stone-city block from a tower here. Every
 * unmapped wall used to be one dusk grey-brown give or take a few percent.
 */
const STOCKHOLM_WALL_SWATCHES: ReadonlyArray<{ maxHeight: number; swatches: readonly WallSwatch[] }> = [
  // Villas and small houses: falu red, white and cream, ochre, pale grey and green.
  {
    maxHeight: 9,
    swatches: [
      { color: FALU_RED, weight: 0.35 },
      { color: '#D4CFC2', weight: 0.17 },
      { color: '#E0D3B0', weight: 0.13 },
      { color: OCHRE, weight: 0.2 },
      { color: '#B4B8AE', weight: 0.08 },
      { color: '#A9B79F', weight: 0.07 },
    ],
  },
  // Stone-city and mid-century blocks: ochre, salmon, beige, light plaster, brick.
  {
    maxHeight: 30,
    swatches: [
      { color: OCHRE, weight: 0.2 },
      { color: '#D6C58F', weight: 0.08 },
      { color: '#D39A7E', weight: 0.17 },
      { color: '#CDB99A', weight: 0.17 },
      { color: '#BEB9AF', weight: 0.15 },
      { color: '#9A5B45', weight: 0.13 },
      { color: '#B86E4F', weight: 0.1 },
    ],
  },
  // Towers: concrete and brick.
  {
    maxHeight: Infinity,
    swatches: [
      { color: '#9C9A94', weight: 0.3 },
      { color: '#B5B2AA', weight: 0.2 },
      { color: '#7D7B76', weight: 0.15 },
      { color: '#8A4F3C', weight: 0.2 },
      { color: '#A0705A', weight: 0.15 },
    ],
  },
];

/** A Stockholm wall colour for an unmapped building of `height`, picked by a stable
 * 0..1 `unit` against the band's weights. */
export function pickStockholmWallSwatch(unit: number, height: number): string {
  const band = STOCKHOLM_WALL_SWATCHES.find(entry => height <= entry.maxHeight) ?? STOCKHOLM_WALL_SWATCHES[0];
  const total = band.swatches.reduce((sum, swatch) => sum + swatch.weight, 0);
  let remaining = (Number.isFinite(unit) ? Math.min(Math.max(unit, 0), 0.999_999) : 0) * total;
  for (const swatch of band.swatches) {
    remaining -= swatch.weight;
    if (remaining < 0) return swatch.color;
  }
  return band.swatches[band.swatches.length - 1].color;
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
