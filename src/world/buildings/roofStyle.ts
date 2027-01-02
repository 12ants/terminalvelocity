import { currentRegion, type Region } from '@/world/region';
import type { RoofCovering } from '@/world/render/roofPattern';
import type { WorldBuilding } from '@/world/types';
import { isWorshipBuilding, type RoofShape } from './roofShape';

export interface RoofStyle {
  color: string;
  roughness: number;
  capLift: number;
  /** What it is laid with, for the pattern (render/roofPattern.ts). */
  covering: RoofCovering;
}

/** Red tile, clay or concrete: the roof on most Swedish houses. */
export const RED_TILE = '#8A4635';
/** Black or anthracite sheet steel, the other common villa roof. */
export const BLACK_SHEET = '#2F3336';
/** Grey concrete tile. */
export const GREY_TILE = '#5A5F63';
/** Patinated copper green on Stockholm churches and civic mansards. */
const COPPER_GREEN = '#5F8A78';
/** Zinc / sheet-metal grey for barrel-vault halls and mansards. */
const ZINC_SHEET = '#626C74';

/** Terracotta barrel tile, paler and more orange than the north's. */
const TERRACOTTA = '#B0694A';
/** Glazed or smoked clay, blue-grey: Japan's kawara and its neighbours. */
const KAWARA = '#454D55';
const SLATE = '#4A5058';
/** Corrugated sheet, zinc where it is new and rust where it is not. */
const RUSTED_SHEET = '#8A5A42';
const BLEACHED_SHEET = '#9AA0A0';
const ASPHALT_SHINGLE = '#55504C';

/** Where a church's spire is copper gone green. Elsewhere it is roofed as the houses are. */
const COPPER_SPIRES: ReadonlySet<Region> = new Set(['nordic', 'paris', 'temperate', 'alpine', 'northAmerica']);

interface RoofSwatch { color: string; share: number }
interface RegionalRoofs {
  /** Unmapped pitched roofs, by share. */
  pitched: readonly RoofSwatch[];
  /** What `roof:material=tile` is there. */
  tile: string;
  /** Unmapped flat roofs, by share. */
  flat: readonly RoofSwatch[];
}

const REGIONAL_ROOFS: Readonly<Record<Region, RegionalRoofs>> = {
  nordic: {
    pitched: [{ color: RED_TILE, share: 0.5 }, { color: BLACK_SHEET, share: 0.3 }, { color: GREY_TILE, share: 0.2 }],
    tile: RED_TILE,
    flat: [{ color: '#46525c', share: 0.34 }, { color: '#79524a', share: 0.33 }, { color: '#8b654d', share: 0.33 }],
  },
  temperate: {
    pitched: [{ color: '#9A5140', share: 0.45 }, { color: SLATE, share: 0.35 }, { color: '#75533F', share: 0.2 }],
    tile: '#9A5140',
    flat: [{ color: '#6B6C6B', share: 0.45 }, { color: '#8B8A84', share: 0.3 }, { color: '#565C61', share: 0.25 }],
  },
  // Zinc and slate, some tile in the suburbs.
  paris: {
    pitched: [{ color: '#7C858C', share: 0.6 }, { color: SLATE, share: 0.3 }, { color: '#8A5A48', share: 0.1 }],
    tile: '#8A5A48',
    flat: [{ color: '#838B90', share: 0.55 }, { color: '#8B8A84', share: 0.25 }, { color: '#6C747A', share: 0.2 }],
  },
  alpine: {
    pitched: [{ color: '#6E6A64', share: 0.45 }, { color: '#5B4437', share: 0.35 }, { color: SLATE, share: 0.2 }],
    tile: '#7B4C3C',
    flat: [{ color: '#7A7A76', share: 0.6 }, { color: '#5E6366', share: 0.4 }],
  },
  mediterranean: {
    pitched: [{ color: TERRACOTTA, share: 0.6 }, { color: '#A9785A', share: 0.3 }, { color: '#96563F', share: 0.1 }],
    tile: TERRACOTTA,
    flat: [{ color: '#CFC9BB', share: 0.4 }, { color: '#B9AE9C', share: 0.35 }, { color: '#AD7C62', share: 0.25 }],
  },
  desert: {
    pitched: [{ color: '#A9785A', share: 0.6 }, { color: '#B79B78', share: 0.4 }],
    tile: '#A9785A',
    flat: [{ color: '#C4B090', share: 0.45 }, { color: '#B3A488', share: 0.3 }, { color: '#CFC8B8', share: 0.25 }],
  },
  tropical: {
    pitched: [
      { color: RUSTED_SHEET, share: 0.32 }, { color: BLEACHED_SHEET, share: 0.28 },
      { color: '#A0593F', share: 0.28 }, { color: '#5F7F86', share: 0.12 },
    ],
    tile: '#A0593F',
    flat: [{ color: '#A5A299', share: 0.45 }, { color: '#8B8A82', share: 0.35 }, { color: '#B4A68E', share: 0.2 }],
  },
  eastAsia: {
    pitched: [{ color: KAWARA, share: 0.5 }, { color: '#5C5B5A', share: 0.22 }, { color: '#5A4338', share: 0.18 }, { color: '#4E6670', share: 0.1 }],
    tile: KAWARA,
    // The green is the waterproofing painted over half the flat roofs of Tokyo and Seoul.
    flat: [{ color: '#9A9B98', share: 0.5 }, { color: '#7F8482', share: 0.3 }, { color: '#6F8F7C', share: 0.2 }],
  },
  northAmerica: {
    pitched: [{ color: ASPHALT_SHINGLE, share: 0.5 }, { color: '#6A5A4C', share: 0.28 }, { color: '#4A4F55', share: 0.22 }],
    tile: '#A0593F',
    flat: [{ color: '#8E8D88', share: 0.4 }, { color: '#5F6163', share: 0.35 }, { color: '#B3B0A8', share: 0.25 }],
  },
};

function pickRoof(swatches: readonly RoofSwatch[], roll: number): string {
  let remaining = roll;
  for (const swatch of swatches) {
    remaining -= swatch.share;
    if (remaining < 0) return swatch.color;
  }
  return swatches[swatches.length - 1].color;
}

/**
 * What a colour word in `roof:colour` means on a roof. Taken literally `red` is a
 * traffic-sign primary no tiled roof has, and `brick`/`cream` (accepted by
 * normalizeAppearance) are not CSS names at all: THREE warns on them and paints the
 * roof white. Green is the copper patina on Stockholm's church and civic roofs.
 */
const ROOF_PIGMENTS: Readonly<Record<string, string>> = {
  red: RED_TILE, darkred: RED_TILE, firebrick: RED_TILE, maroon: RED_TILE, brick: RED_TILE, crimson: RED_TILE,
  black: BLACK_SHEET, grey: GREY_TILE, gray: GREY_TILE, darkgrey: GREY_TILE, darkgray: GREY_TILE,
  brown: '#5E4436', green: COPPER_GREEN, cream: '#E3D6B4',
};

/**
 * A mapped roof colour as something THREE.Color parses. Bare hex arrives without its
 * '#' (normalizeAppearance accepts it that way), which THREE reads as an unknown colour
 * name and paints white.
 */
export function roofColorFromTag(tag: string): string {
  if (Object.hasOwn(ROOF_PIGMENTS, tag)) return ROOF_PIGMENTS[tag];
  if (/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(tag)) return `#${tag}`;
  return tag;
}

function stableNumber(value: string): number {
  let hash = 2_166_136_261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0) / 4_294_967_296;
}

/** Painted white, as the boards under the roof of nearly every Swedish house are. */
const WHITE_BOARDS = '#E2DCCE';
const BOARDED_REGIONS: ReadonlySet<Region> = new Set(['nordic', 'temperate', 'alpine', 'northAmerica']);

/** The colour of the boards along a pitched roof's edges, or null where houses have none: a
 * tiled roof in the south ends in its own tiles. */
export function roofTrimColor(building: WorldBuilding): string | null {
  return BOARDED_REGIONS.has(currentRegion()) && !isWorshipBuilding(building) ? WHITE_BOARDS : null;
}

function pitchedRoofColor(material: string, variation: number): string {
  if (/metal|steel|tin|slate/.test(material)) return BLACK_SHEET;
  if (/tile|brick|clay/.test(material)) return REGIONAL_ROOFS[currentRegion()].tile;
  if (/concrete|eternit/.test(material)) return GREY_TILE;
  if (/copper/.test(material)) return COPPER_GREEN;
  return pickRoof(REGIONAL_ROOFS[currentRegion()].pitched, variation);
}

/**
 * How a roof looks. `shape` is the roof that is actually drawn (see roofShape.ts): a
 * pitched roof is a house roof, so unmapped ones take the tile and sheet colours houses
 * have in this region, where a flat cap keeps the broader slate/brown bands of a block's roof.
 */
export function resolveRoofStyle(building: WorldBuilding, shape: RoofShape = 'flat'): RoofStyle {
  const style = roofFinish(building, shape);
  // Sheet is the smoother of the two in every branch, mapped colours and all.
  return { ...style, covering: shape === 'flat' ? 'flat' : style.roughness < 0.7 ? 'sheet' : 'tile' };
}

function roofFinish(building: WorldBuilding, shape: RoofShape): Omit<RoofStyle, 'covering'> {
  const variation = stableNumber(building.id);
  const appearance = building.appearance;
  const material = appearance?.roofMaterial ?? String(building.properties['roof:material'] ?? '').toLowerCase();
  const explicit = appearance?.roofColor === undefined ? undefined : roofColorFromTag(appearance.roofColor);
  const capLift = 0.035 + variation * 0.012;
  if (shape === 'pyramidal' && !explicit) {
    const color = (building.spire || isWorshipBuilding(building)) && COPPER_SPIRES.has(currentRegion())
      ? (variation < 0.7 ? COPPER_GREEN : BLACK_SHEET)
      : pitchedRoofColor(material, variation);
    return { color, roughness: color === COPPER_GREEN || color === BLACK_SHEET ? 0.58 : 0.84, capLift };
  }
  // The old city's roofs: tile and black sheet, with a green copper one here and there.
  if (shape === 'block' && !explicit && !material && currentRegion() === 'nordic' && variation > 0.96) {
    return { color: COPPER_GREEN, roughness: 0.6, capLift };
  }
  if (shape === 'mansard' && !explicit) {
    const color = variation < 0.16 ? COPPER_GREEN : variation < 0.65 ? BLACK_SHEET : ZINC_SHEET;
    return { color, roughness: 0.6, capLift };
  }
  if (shape === 'round' && !explicit) {
    const color = material ? pitchedRoofColor(material, variation) : ZINC_SHEET;
    return { color, roughness: 0.58, capLift };
  }
  if (shape !== 'flat') {
    const color = explicit ?? pitchedRoofColor(material, variation);
    return { color, roughness: color === BLACK_SHEET ? 0.55 : 0.84 + variation * 0.08, capLift };
  }
  const color = explicit
    ?? (material === 'metal' ? '#56646b'
      : /tile|brick/.test(material) ? '#8b5142'
        : pickRoof(REGIONAL_ROOFS[currentRegion()].flat, variation));
  return {
    color,
    roughness: material === 'metal' ? 0.62 : /tile|brick/.test(material) ? 0.88 : 0.82 + variation * 0.12,
    capLift,
  };
}
