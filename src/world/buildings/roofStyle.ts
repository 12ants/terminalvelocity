import type { WorldBuilding } from '@/world/types';
import { isWorshipBuilding, type RoofShape } from './roofShape';

export interface RoofStyle {
  color: string;
  roughness: number;
  capLift: number;
}

/** Red tile, clay or concrete: the roof on most Swedish houses, slightly weathered. */
export const RED_TILE = '#7E453A';
/** Black or anthracite sheet steel, the other common villa roof. */
export const BLACK_SHEET = '#323639';
/** Grey concrete tile. */
export const GREY_TILE = '#5B5F62';
/** Patinated copper green on Stockholm churches and civic mansards. */
export const COPPER_GREEN = '#607E71';
/** Zinc / sheet-metal grey for barrel-vault halls and mansards. */
export const ZINC_SHEET = '#636B71';

/** Unmapped pitched roofs, by share. */
const PITCHED_ROOF_SWATCHES: ReadonlyArray<{ color: string; share: number }> = [
  { color: RED_TILE, share: 0.5 },
  { color: BLACK_SHEET, share: 0.3 },
  { color: GREY_TILE, share: 0.2 },
];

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

function pitchedRoofColor(material: string, variation: number): string {
  if (/metal|steel|tin|slate/.test(material)) return BLACK_SHEET;
  if (/tile|brick|clay/.test(material)) return RED_TILE;
  if (/concrete|eternit/.test(material)) return GREY_TILE;
  if (/copper/.test(material)) return COPPER_GREEN;
  let remaining = variation;
  for (const swatch of PITCHED_ROOF_SWATCHES) {
    remaining -= swatch.share;
    if (remaining < 0) return swatch.color;
  }
  return PITCHED_ROOF_SWATCHES[PITCHED_ROOF_SWATCHES.length - 1].color;
}

/**
 * How a roof looks. `shape` is the roof that is actually drawn (see roofShape.ts): a
 * pitched roof is a house roof, so unmapped ones take the tile and sheet colours Swedish
 * villas have, where a flat cap keeps the broader slate/brown bands of a block's roof.
 */
export function resolveRoofStyle(building: WorldBuilding, shape: RoofShape = 'flat'): RoofStyle {
  const variation = stableNumber(building.id);
  const appearance = building.appearance;
  const material = appearance?.roofMaterial ?? String(building.properties['roof:material'] ?? '').toLowerCase();
  const explicit = appearance?.roofColor === undefined ? undefined : roofColorFromTag(appearance.roofColor);
  const capLift = 0.035 + variation * 0.012;
  if (shape === 'pyramidal' && !explicit) {
    const color = isWorshipBuilding(building)
      ? (variation < 0.7 ? COPPER_GREEN : BLACK_SHEET)
      : pitchedRoofColor(material, variation);
    return { color, roughness: color === COPPER_GREEN || color === BLACK_SHEET ? 0.58 : 0.84, capLift };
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
        : variation < 0.34 ? '#46525c' : variation < 0.67 ? '#79524a' : '#8b654d');
  return {
    color,
    roughness: material === 'metal' ? 0.62 : /tile|brick/.test(material) ? 0.88 : 0.82 + variation * 0.12,
    capLift,
  };
}
