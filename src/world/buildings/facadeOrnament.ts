/**
 * Architectural ornament for facade walls: which period a building reads as, and what
 * that puts on each of its walls — plinth, cornice, belt courses, window surrounds and
 * pediments, quoins, pilasters, cladding, glazing bars, balcony railings, a door portal,
 * and a street-level shopfront.
 *
 * Everything here is pure and resolved once per wall on the CPU, then packed into four
 * floats per instance (packOrnament) that the facade shader decodes. Each feature is
 * admitted only where the wall's own window grid leaves room for it, so the shader never
 * has to ask whether a cornice runs into a window: by the time it draws one, the answer
 * is already no.
 */
import * as THREE from 'three';

import type { FacadeFamily, FacadeProfile } from './buildingFacade';
import type { FacadeDoorRecord } from './doorPlacement';
import { storeyGroundLine, WINDOW_SILL_HEIGHT, type FacadeLayout, type WindowArchetype } from './facadeLayout';
import type { FacadeAreaKind } from './facadePalette';

export type OrnamentStyle =
  | 'classic' | 'jugend' | 'functionalist' | 'modern' | 'villa' | 'industrial' | 'office';

/**
 * One bit per feature, decoded by the shader with integer ops. Kept under 2^24 so the
 * packed value survives a float32 attribute exactly.
 */
export const ORNAMENT_BITS = {
  dentils: 1 << 0,
  beltGround: 1 << 1,
  beltFloors: 1 << 2,
  surround: 1 << 3,
  lintel: 1 << 4,
  keystone: 1 << 5,
  pediment: 1 << 6,
  sill: 1 << 7,
  quoinStart: 1 << 8,
  quoinEnd: 1 << 9,
  cornerBoards: 1 << 10,
  rustication: 1 << 11,
  pilasters: 1 << 12,
  cladding: 1 << 13,
  glazingTransom: 1 << 14,
  glazingMullion: 1 << 15,
  railings: 1 << 16,
  lightFrames: 1 << 17,
  portal: 1 << 18,
  fanlight: 1 << 19,
  archedPortal: 1 << 20,
  doorLamp: 1 << 21,
  portalCap: 1 << 22,
  /**
   * A neon sign hangs on this wall's shop band (neonSigns.ts), and the band is left
   * unlettered: the painted lettering ran on beside the sign, a second name for the shop.
   * Set by the renderer from the signs actually placed, never by the record, since the
   * signs are capped nearest-first and can be switched off. The last bit a float32
   * carries exactly.
   */
  signBoard: 1 << 23,
} as const;

type OrnamentFeature = keyof typeof ORNAMENT_BITS;

/** Sizes in metres, shared with the shader (interpolated into its source). */
export const ORNAMENT_METRICS = {
  /** Flat architrave band around a window opening. */
  surround: 0.12,
  /** Cap over a window, above its surround. */
  lintel: 0.18,
  /** Triangular pediment over the cap, on the first floor only (the piano nobile). */
  pediment: 0.34,
  /** Projecting stone sill under a window. */
  sillLedge: 0.06,
  /** Belt course, centred on its floor line. */
  belt: 0.18,
  pilaster: 0.36,
  quoinCourse: 0.42,
  quoinLong: 0.78,
  quoinShort: 0.5,
  cornerBoard: 0.15,
  /** Frame around a door, at its sides and over its top. */
  portal: 0.16,
  /** Little cornice over a classical door portal. */
  portalCap: 0.14,
  /** Glazed panel over a door. An arched fanlight is a semicircle the door's width. */
  fanlight: 0.45,
  /** Lamp over a door: its own height, with the gap under it. */
  doorLamp: 0.34,
} as const;

/** Least wall left between one ornament and the next thing up or along. Below this two
 * bands read as one smudge rather than as two pieces of stonework. */
const CLEARANCE = 0.06;

type ShopfrontScheme = 'bays' | 'glazed' | 'arched';

/** Shader codes for the schemes; 0 means the wall has no shopfront. */
const SHOPFRONT_SCHEME_CODES: Readonly<Record<ShopfrontScheme, number>> = {
  bays: 1, glazed: 2, arched: 3,
};

export const SHOPFRONT_METRICS = {
  /** Sign band over the display glass, where the storey has room for all of it. */
  fascia: 0.55,
  /** The slimmest the band gets in a low storey. A neon sign of the smallest size still
   * fits on it (neonSigns.ts); any slimmer and it reads as a stripe, not a sign board. */
  fasciaMin: 0.36,
  /**
   * The lowest the band's underside comes: an at-grade door's head (2.22m), a 0.06m
   * transom over it, and the 0.08m frame between the glass and the band. A low storey
   * slims the band down to this rather than lose the shopfront.
   */
  fasciaFloor: 2.36,
  /** Masonry between two display bays. */
  pier: 0.45,
  /** Wall kept between a bay and the door it stands beside. */
  doorMargin: 0.2,
  /** Solid panel under the display glass, per scheme. */
  riser: { bays: 0.45, glazed: 0.2, arched: 0.55 } as Readonly<Record<ShopfrontScheme, number>>,
  /**
   * Shortest storey a shopfront fits in: the band at its slimmest on `fasciaFloor`, with
   * the belt course over it. Explicit `building:levels` often makes a floor 3m or a little
   * under. This was 3.1 while the band could not slim, and a mapped shop in such a storey
   * got its door and its sign but no display glass.
   */
  minStorey: 2.85,
  /** A taller ground storey than this reads as a warehouse door, not a shop. */
  maxStorey: 4.6,
  /** Ground storey of a one-storey shop whose height no storey count explains. */
  pavilionStorey: 4,
} as const;

/** Fascia colours, uploaded to every facade material as a constant uniform array. The
 * same index colours a shop's awnings, so a shop's sign and its awnings match. */
export const SIGN_PALETTE: readonly string[] = [
  '#24402F', // bottle green
  '#5A1F1E', // oxblood
  '#1E2C44', // navy
  '#1C1B1A', // black
  '#7A5A22', // old gold
  '#24504E', // teal
  '#4A2233', // aubergine
  '#B9AE92', // stone
];

interface ShopfrontRecord {
  scheme: ShopfrontScheme;
  /** Index into SIGN_PALETTE. */
  signSwatch: number;
  /** Awnings over the display bays (bays scheme only draws them). */
  awnings: boolean;
}

export interface FacadeOrnament {
  style: OrnamentStyle;
  bits: number;
  /** Signed: >0 mixes the trim toward light stone by that much, <0 darkens it from the
   * wall colour. */
  trimTone: number;
  plinthHeight: number;
  corniceHeight: number;
  /** Top of the ground storey above the wall's base: where the ground belt course runs,
   * where rustication stops, and what a shopfront fills. 0 when the wall has none. */
  groundTop: number;
  shopfront?: ShopfrontRecord;
}

/** What a door adds to the wall it stands in, beyond its own leaf. */
export interface DoorOrnament {
  bits: number;
  /** A slab canopy over the door, at this height above the wall base. */
  canopyY?: number;
  /** How far the canopy stands out from the wall, set where the record knows the street
   * (facadeRecords.ts). Without it the canopy covers the doorstep, a metre at least. */
  canopyDepth?: number;
}

interface StyleRecipe {
  plinth: number;
  cornice: readonly [number, number];
  dentils: number;
  beltGround: number;
  beltFloors: number;
  surround: number;
  lintel: number;
  keystone: number;
  pediment: number;
  sill: number;
  quoins: number;
  cornerBoards: boolean;
  rustication: number;
  pilasters: number;
  cladding: number;
  glazingTransom: number;
  glazingMullion: number;
  railings: number;
  lightFrames: number;
  trim: readonly [number, number];
  portal: number;
  portalCap: number;
  fanlight: number;
  arched: number;
  lamp: number;
  canopy: number;
  /** Chances of a one-, two- and three-step stoop. */
  steps: readonly [number, number, number];
}

/**
 * What each period puts on a wall, as chances per building. Read off Stockholm: the
 * 1880s-1900s stone city is rusticated, corniced and pedimented; national romanticism and
 * jugend trade that for lesenes and arched portals; 1930s funkis keeps a thin parapet,
 * sill plates and a canopy over the door; the post-war slabs and towers show their floor
 * slabs; villas are boarded, white-trimmed and stand on a stoop.
 */
const RECIPES: Readonly<Record<OrnamentStyle, StyleRecipe>> = {
  classic: {
    plinth: 0.75, cornice: [0.62, 0.9], dentils: 0.6, beltGround: 0.9, beltFloors: 0.25,
    surround: 0.92, lintel: 0.7, keystone: 0.45, pediment: 0.45, sill: 0.9, quoins: 0.55,
    cornerBoards: false, rustication: 0.65, pilasters: 0.08, cladding: 0, glazingTransom: 0.8,
    glazingMullion: 0.8, railings: 0, lightFrames: 0.5, trim: [0.3, 0.58], portal: 1,
    portalCap: 0.7, fanlight: 0.7, arched: 0.2, lamp: 0.35, canopy: 0, steps: [0.4, 0.4, 0.2],
  },
  jugend: {
    plinth: 0.7, cornice: [0.5, 0.8], dentils: 0.1, beltGround: 0.8, beltFloors: 0.1,
    surround: 0.5, lintel: 0.3, keystone: 0.15, pediment: 0, sill: 0.8, quoins: 0.2,
    cornerBoards: false, rustication: 0.3, pilasters: 0.6, cladding: 0, glazingTransom: 0.75,
    glazingMullion: 0.5, railings: 0, lightFrames: 0.4, trim: [0.18, 0.42], portal: 1,
    portalCap: 0.2, fanlight: 0.75, arched: 0.55, lamp: 0.4, canopy: 0, steps: [0.5, 0.35, 0.15],
  },
  functionalist: {
    plinth: 0.45, cornice: [0.22, 0.32], dentils: 0, beltGround: 0.2, beltFloors: 0,
    surround: 0.15, lintel: 0, keystone: 0, pediment: 0, sill: 0.85, quoins: 0,
    cornerBoards: false, rustication: 0, pilasters: 0, cladding: 0, glazingTransom: 0.3,
    glazingMullion: 0.5, railings: 0, lightFrames: 0.7, trim: [0.25, 0.5], portal: 0.5,
    portalCap: 0, fanlight: 0.3, arched: 0, lamp: 0.5, canopy: 0.55, steps: [0.75, 0.25, 0],
  },
  modern: {
    plinth: 0.55, cornice: [0.25, 0.4], dentils: 0, beltGround: 0, beltFloors: 0.45,
    surround: 0, lintel: 0, keystone: 0, pediment: 0, sill: 0.5, quoins: 0,
    cornerBoards: false, rustication: 0, pilasters: 0.15, cladding: 0, glazingTransom: 0.2,
    glazingMullion: 0.45, railings: 0, lightFrames: 0.3, trim: [-0.3, 0.35], portal: 0.3,
    portalCap: 0, fanlight: 0, arched: 0, lamp: 0.4, canopy: 0.6, steps: [0.85, 0.15, 0],
  },
  villa: {
    plinth: 0.4, cornice: [0.22, 0.3], dentils: 0, beltGround: 0, beltFloors: 0,
    surround: 0.95, lintel: 0.3, keystone: 0, pediment: 0, sill: 0.9, quoins: 1,
    cornerBoards: true, rustication: 0, pilasters: 0, cladding: 0.7, glazingTransom: 0.65,
    glazingMullion: 0.65, railings: 0, lightFrames: 0.9, trim: [0.8, 0.92], portal: 0.9,
    portalCap: 0, fanlight: 0.25, arched: 0, lamp: 0.6, canopy: 0.35, steps: [0.25, 0.45, 0.3],
  },
  industrial: {
    plinth: 0.9, cornice: [0.3, 0.45], dentils: 0, beltGround: 0, beltFloors: 0,
    surround: 0, lintel: 0, keystone: 0, pediment: 0, sill: 0.6, quoins: 0,
    cornerBoards: false, rustication: 0, pilasters: 0.65, cladding: 0, glazingTransom: 0.7,
    glazingMullion: 0.7, railings: 0, lightFrames: 0, trim: [-0.35, -0.15], portal: 0,
    portalCap: 0, fanlight: 0, arched: 0, lamp: 0.5, canopy: 0.25, steps: [1, 0, 0],
  },
  office: {
    plinth: 0.8, cornice: [0.35, 0.6], dentils: 0, beltGround: 0.3, beltFloors: 0.5,
    surround: 0, lintel: 0, keystone: 0, pediment: 0, sill: 0.4, quoins: 0,
    cornerBoards: false, rustication: 0, pilasters: 0.4, cladding: 0, glazingTransom: 0.2,
    glazingMullion: 0.6, railings: 0, lightFrames: 0.2, trim: [0.15, 0.4], portal: 0.6,
    portalCap: 0.2, fanlight: 0.2, arched: 0, lamp: 0.5, canopy: 0.5, steps: [1, 0, 0],
  },
};

/** Deterministic 0..1 hash, independent of the other per-building hashes. */
export function ornamentUnit(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  // A second avalanche round: ids that differ only in a trailing digit otherwise land
  // close together, and a recipe's chances then come out the same for a whole street.
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d);
  hash ^= hash >>> 12;
  return (hash >>> 0) / 4_294_967_296;
}

/** Bounds of a building's dressing against its period's recipe: 0.35 is a block with its
 * ornament stripped in a renovation, 1.6 one dressed past its neighbours. */
export const RICHNESS_RANGE = [0.35, 1.6] as const;
/** Share of light-trimmed buildings painted with darker dressing instead. */
const DARK_TRIM_CHANCE = 0.22;

/** A building's own dressing multiplier on its recipe's chances, stable per building.
 * Squared toward the middle so most blocks stay near the norm and the extremes are rare. */
export function buildingRichness(unit: (key: string) => number): number {
  const t = unit('richness');
  const eased = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
  return lerp(RICHNESS_RANGE[0], RICHNESS_RANGE[1], eased);
}

/** Share of ordinary blocks that take a neighbouring period's dress: a 1930s refacing of
 * a stone-city block, a jugend house among the classic ones. */
const PERIOD_MIX_CHANCE = 0.18;
const PERIOD_NEIGHBOURS: Readonly<Partial<Record<OrnamentStyle, readonly OrnamentStyle[]>>> = {
  classic: ['jugend', 'functionalist'],
  jugend: ['classic', 'functionalist'],
  functionalist: ['modern', 'classic'],
  modern: ['functionalist', 'office'],
};

/** The period a building reads as. `archetype` is its window module when it has one. */
export function selectOrnamentStyle(input: {
  family: FacadeFamily;
  archetype: WindowArchetype | null;
  height: number;
  areaKind: FacadeAreaKind;
  roll: number;
}): OrnamentStyle {
  const style = selectBaseOrnamentStyle(input);
  // Gamla stan and the like keep to their own two periods: nobody refaced them in funkis.
  const neighbours = (PERIOD_NEIGHBOURS[style] ?? [])
    .filter((neighbour) => input.areaKind !== 'historic' || neighbour === 'classic' || neighbour === 'jugend');
  if (!neighbours.length || input.family === 'industrial' || input.family === 'office') return style;
  // A second roll, from the first one's fraction past the decision it already made, so the
  // same building never has to be hashed twice and the base choice stays where it was.
  const mix = (input.roll * 7.31) % 1;
  if (mix >= PERIOD_MIX_CHANCE) return style;
  return neighbours[Math.min(neighbours.length - 1, Math.floor((mix / PERIOD_MIX_CHANCE) * neighbours.length))];
}

function selectBaseOrnamentStyle(input: {
  family: FacadeFamily;
  archetype: WindowArchetype | null;
  height: number;
  areaKind: FacadeAreaKind;
  roll: number;
}): OrnamentStyle {
  const { family, archetype, roll } = input;
  if (family === 'industrial') return 'industrial';
  if (family === 'office') return roll < 0.35 ? 'classic' : 'office';
  if (family === 'commercial') return roll < 0.45 ? 'classic' : roll < 0.7 ? 'jugend' : 'office';
  const kind = archetype ?? (input.height <= 9 ? 'villa' : 'classic');
  if (kind === 'villa') return 'villa';
  if (kind === 'tower') return 'modern';
  if (kind === 'slab') return roll < 0.75 ? 'modern' : 'functionalist';
  if (input.areaKind === 'historic') return roll < 0.6 ? 'classic' : 'jugend';
  return roll < 0.38 ? 'classic' : roll < 0.6 ? 'jugend' : 'functionalist';
}

/** Chance a building of this family/style trades on its ground floor. */
function shopfrontChance(family: FacadeFamily, style: OrnamentStyle, levels: number | null): number {
  if (family === 'store') return 1;
  if (family === 'commercial') return 0.6;
  if (family === 'office') return 0.2;
  if (family !== 'residential' || style === 'villa' || style === 'industrial') return 0;
  // The stone city's blocks have shops under most of them; post-war slabs rarely do.
  if (style === 'classic' || style === 'jugend') return levels !== null && levels >= 4 ? 0.35 : 0.15;
  return style === 'functionalist' ? 0.2 : 0.1;
}

/**
 * Whether this building has a shopfront, and which. Null when it does not. The same
 * record goes on every wall that carries one (see wallTakesShopfront).
 */
export function resolveShopfront(input: {
  family: FacadeFamily;
  style: OrnamentStyle;
  levels: number | null;
  unit: (key: string) => number;
  /** The map has a shop in this building: no roll, whatever its family or period. */
  mapped?: boolean;
}): ShopfrontRecord | null {
  if (!input.mapped && input.unit('shopfront') >= shopfrontChance(input.family, input.style, input.levels)) return null;
  const roll = input.unit('shop-scheme');
  const scheme: ShopfrontScheme = input.style === 'classic' || input.style === 'jugend'
    ? (roll < 0.6 ? 'bays' : 'arched')
    : (roll < 0.55 ? 'glazed' : 'bays');
  return {
    scheme,
    signSwatch: Math.min(SIGN_PALETTE.length - 1, Math.floor(input.unit('sign') * SIGN_PALETTE.length)),
    awnings: scheme === 'bays' && input.unit('awnings') < 0.6,
  };
}

/** A shopfront runs along the door's wall and, on a corner building, along the other
 * long walls too. Short walls and a courtyard's back stay plain. */
export function wallTakesShopfront(wall: { width: number; hasDoor: boolean }, roll: number): boolean {
  return wall.hasDoor || (wall.width >= 8 && roll < 0.5);
}

export interface OrnamentWall {
  width: number;
  height: number;
  profile: FacadeProfile;
  layout: FacadeLayout;
}

function luminance(hex: string): number {
  const hsl = new THREE.Color(hex).getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
  return hsl.l;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * The top of a wall's ground storey: one floor height on a storey grid, the line halfway
 * between the first two rows otherwise, or 0 when nothing says where that is.
 */
function groundStoreyTop(wall: OrnamentWall, storeyGrid: boolean): number {
  const { profile, layout } = wall;
  if (storeyGrid) return storeyGroundLine(layout) + profile.windowSpacingY;
  if (layout.rows >= 2) return layout.startY + profile.windowHeight + (profile.windowSpacingY - profile.windowHeight) / 2;
  return 0;
}

/** Where a shopfront's parts sit, from the top of its storey down. Mirrors the shader:
 * the band keeps its full depth down to a storey of about 3.05m and slims below that. */
export function shopfrontLevels(groundTop: number): { fasciaTop: number; fasciaBottom: number; glassTop: number } {
  const SM = SHOPFRONT_METRICS;
  const fasciaTop = groundTop - ORNAMENT_METRICS.belt / 2 - 0.04;
  const fascia = Math.min(SM.fascia, Math.max(SM.fasciaMin, fasciaTop - SM.fasciaFloor));
  const fasciaBottom = fasciaTop - fascia;
  return { fasciaTop, fasciaBottom, glassTop: fasciaBottom - 0.08 };
}

/**
 * The ground storey a shopfront on this wall gets, or 0 when one does not fit. A storey
 * grid's ground floor; under a taller first row (the commercial families' raised first
 * floor), the band below that row; a one-storey shop with no rows, a pavilion storey.
 */
export function shopfrontStorey(wall: OrnamentWall, storeyGrid: boolean): number {
  const { profile, layout } = wall;
  let top: number;
  if (storeyGrid) top = storeyGroundLine(layout) + profile.windowSpacingY;
  else if (layout.rows > 0) top = Math.min(SHOPFRONT_METRICS.maxStorey, layout.startY - 0.6);
  else top = Math.min(SHOPFRONT_METRICS.pavilionStorey, wall.height - 0.6);
  return top >= SHOPFRONT_METRICS.minStorey && top <= SHOPFRONT_METRICS.maxStorey + 1e-6 ? top : 0;
}

/**
 * Resolves the ornament of one wall from its building's style. `unit` is the building's
 * own stable hash, so every wall of a building agrees on its period's choices; only what
 * the wall's own geometry rules out differs from wall to wall.
 */
export function resolveWallOrnament(input: {
  style: OrnamentStyle;
  wall: OrnamentWall;
  storeyGrid: boolean;
  corners: { start: boolean; end: boolean };
  shopfront?: ShopfrontRecord | null;
  wallColor: string;
  unit: (key: string) => number;
}): FacadeOrnament {
  const { style, wall, storeyGrid, unit } = input;
  const recipe = RECIPES[style];
  const M = ORNAMENT_METRICS;
  const { profile, layout } = wall;
  // How dressed this building is against its period's norm. The recipes are the period's
  // average; applied as they are, every block of a period wore the same kit, and a street
  // of one period read as one facade repeated. A plain one and a lavish one side by side
  // is what a street of the same decade actually looks like.
  const richness = buildingRichness(unit);
  const has = (feature: keyof StyleRecipe, chance: number) => chance > 0 && unit(feature) < Math.min(1, chance * richness);
  const hasGrid = layout.columns > 0 && layout.rows > 0;
  const ww = profile.windowWidth;
  const wh = profile.windowHeight;
  const hGap = profile.windowSpacingX - ww;
  const vGap = profile.windowSpacingY - wh;
  let bits = 0;
  const set = (feature: OrnamentFeature) => { bits |= ORNAMENT_BITS[feature]; };

  // Wall over the top row's heads, which the top row's dressing and the cornice share.
  const topClear = hasGrid ? wall.height - layout.endY : wall.height;
  const surround = hasGrid && has('surround', recipe.surround)
    && hGap >= 2 * M.surround + 0.15 && (layout.rows === 1 || vGap >= 2 * M.surround + 0.1)
    && topClear >= M.surround + CLEARANCE;
  const s = surround ? M.surround : 0;
  // What stands over each window's head: its surround, then a cap if it has one.
  let headStack = s;
  const lintel = hasGrid && has('lintel', recipe.lintel)
    && (layout.rows === 1 || vGap >= 2 * s + M.lintel + M.sillLedge + 0.2)
    && topClear >= s + M.lintel + CLEARANCE;
  if (lintel) headStack += M.lintel;

  let corniceHeight = lerp(recipe.cornice[0], recipe.cornice[1], unit('cornice')) * lerp(0.75, 1.2, Math.min(1, richness / RICHNESS_RANGE[1]));
  corniceHeight = Math.min(corniceHeight, topClear - headStack - CLEARANCE, wall.height * 0.18);
  if (corniceHeight < 0.15) corniceHeight = 0;
  if (corniceHeight > 0 && has('dentils', recipe.dentils) && corniceHeight >= 0.45) set('dentils');

  const firstRowBottom = hasGrid ? layout.startY - s - (has('sill', recipe.sill) ? M.sillLedge : 0) : wall.height;
  // A plinth may run under the ground-floor sills but not into them; windows are painted
  // over it anyway, and a plinth taller than the sill reads as a flood line.
  const plinthHeight = Math.min(recipe.plinth, Math.max(0, firstRowBottom - CLEARANCE), wall.height * 0.25);

  // Floor lines: on a storey grid, the line `roofPadding` over each head and a sill under
  // the next window. Everything between a head and its floor line is the head stack's.
  const headToFloor = storeyGrid ? profile.windowSpacingY - WINDOW_SILL_HEIGHT - wh : vGap / 2;
  const beltFits = hasGrid && headToFloor >= headStack + M.belt / 2 + CLEARANCE;
  const groundTop = groundStoreyTop(wall, storeyGrid);
  if (beltFits && storeyGrid && layout.rows >= 3 && has('beltFloors', recipe.beltFloors)) set('beltFloors');
  if (beltFits && groundTop > 0 && layout.rows >= 2 && has('beltGround', recipe.beltGround)) set('beltGround');
  const beltHalf = bits & (ORNAMENT_BITS.beltFloors | ORNAMENT_BITS.beltGround) ? M.belt / 2 : 0;

  if (surround) set('surround');
  if (lintel) set('lintel');
  if (surround && has('keystone', recipe.keystone)) set('keystone');
  if (lintel && storeyGrid && layout.rows >= 3 && has('pediment', recipe.pediment)
    && headToFloor >= headStack + M.pediment + beltHalf + CLEARANCE) set('pediment');
  if (hasGrid && has('sill', recipe.sill)) set('sill');

  // Corners: a long quoin block must clear the first and last window's surround.
  const cornerReach = recipe.cornerBoards ? M.cornerBoard : M.quoinLong;
  const startClear = hasGrid ? layout.startX - s : wall.width / 2;
  const endClear = hasGrid ? wall.width - layout.endX - s : wall.width / 2;
  if (wall.width >= 4 && has('quoins', recipe.quoins)) {
    if (input.corners.start && startClear >= cornerReach + 0.1) set('quoinStart');
    if (input.corners.end && endClear >= cornerReach + 0.1) set('quoinEnd');
    if (recipe.cornerBoards) set('cornerBoards');
  }

  const shopfrontStoreyTop = input.shopfront ? shopfrontStorey(wall, storeyGrid) : 0;
  const shopfront = shopfrontStoreyTop > 0 ? input.shopfront! : undefined;
  const ground = shopfront ? shopfrontStoreyTop : groundTop;
  if (ground > plinthHeight + 1.2 && has('rustication', recipe.rustication)) set('rustication');
  if (hasGrid && layout.columns >= 2 && layout.rows >= 2 && has('pilasters', recipe.pilasters)
    && hGap >= 2 * s + M.pilaster + 0.14) set('pilasters');
  if (has('cladding', recipe.cladding)) set('cladding');
  if (has('glazingTransom', recipe.glazingTransom) && wh >= 1.1) set('glazingTransom');
  if (has('glazingMullion', recipe.glazingMullion) && ww >= 0.8) set('glazingMullion');
  if (hasGrid && layout.rows >= 2 && has('railings', recipe.railings)) set('railings');
  const { lightFrames, trimTone } = resolveBaseOrnamentAppearance(style, input.wallColor, unit);
  if (lightFrames) set('lightFrames');

  return {
    style,
    bits,
    trimTone,
    plinthHeight,
    corniceHeight,
    groundTop: ground,
    ...(shopfront ? { shopfront } : {}),
  };
}

/**
 * Fast building-level ornament colours (light-frame flag, trim tone, nominal plinth and
 * cornice height) shared between near facades and Simple distant skylines so frame colour,
 * plinth, and cornice match across the LOD crossfade without full ornament solving.
 */
export function resolveBaseOrnamentAppearance(
  style: OrnamentStyle,
  wallColor: string,
  unit: (key: string) => number,
): { lightFrames: boolean; trimTone: number; plinth: number; cornice: number } {
  const recipe = RECIPES[style];
  const richness = buildingRichness(unit);
  const lightFrames = recipe.lightFrames > 0 && unit('lightFrames') < Math.min(1, recipe.lightFrames * richness);
  // Trim lighter than the wall reads on a dark wall and vanishes on a white one, which
  // then takes a darker stone instead. Villas keep white on white: that is the house.
  let trimTone = lerp(recipe.trim[0], recipe.trim[1], unit('trim'));
  if (trimTone > 0 && style !== 'villa' && luminance(wallColor) > 0.66) trimTone = -0.22 - trimTone * 0.3;
  // Some owners paint the dressing darker than the wall rather than lighter.
  else if (trimTone > 0 && style !== 'villa' && unit('trim-dark') < DARK_TRIM_CHANCE) trimTone = -0.15 - trimTone * 0.35;
  const cornice = lerp(recipe.cornice[0], recipe.cornice[1], unit('cornice'))
    * lerp(0.75, 1.2, Math.min(1, richness / RICHNESS_RANGE[1]));
  return { lightFrames, trimTone, plinth: recipe.plinth, cornice };
}

/** The half-width and top of what a door occupies on its wall: its frame, a fanlight or
 * shop transom over it, and a lamp over that. Nothing else may be drawn inside this. */
export function doorZone(
  door: Pick<FacadeDoorRecord, 'centerX' | 'bottom' | 'width' | 'height'> & { style?: { kind: string } },
  bits: number,
  ornament: Pick<FacadeOrnament, 'groundTop' | 'shopfront'>,
): { half: number; top: number } {
  const M = ORNAMENT_METRICS;
  const doorTop = door.bottom + door.height;
  const portal = bits & ORNAMENT_BITS.portal ? M.portal : 0;
  if (ornament.shopfront && door.style?.kind === 'shopfront') {
    return { half: door.width / 2 + portal, top: shopfrontLevels(ornament.groundTop).glassTop };
  }
  let top = doorTop;
  if (bits & ORNAMENT_BITS.archedPortal) top += door.width / 2;
  else if (bits & ORNAMENT_BITS.fanlight) top += M.fanlight;
  top += portal;
  if (bits & ORNAMENT_BITS.portalCap) top += M.portalCap;
  if (bits & ORNAMENT_BITS.doorLamp) top += M.doorLamp;
  return { half: door.width / 2 + portal, top };
}

/**
 * What a door adds to its wall: a frame, a fanlight (arched or square), a cap, a lamp, or
 * a canopy, as far as the headroom between the door and the window row over it allows.
 * Tried richest first and pared back until it fits.
 */
export function resolveDoorOrnament(input: {
  style: OrnamentStyle;
  wall: OrnamentWall;
  ornament: FacadeOrnament;
  door: Pick<FacadeDoorRecord, 'centerX' | 'bottom' | 'width' | 'height'> & { style: { kind: string } };
  unit: (key: string) => number;
}): DoorOrnament {
  const { wall, ornament, door, unit } = input;
  const recipe = RECIPES[input.style];
  const M = ORNAMENT_METRICS;
  const has = (feature: keyof StyleRecipe, chance: number) => chance > 0 && unit(`door-${feature}`) < chance;
  const shopDoor = ornament.shopfront !== undefined && door.style.kind === 'shopfront';
  if (shopDoor) return { bits: 0 };
  const doorTop = door.bottom + door.height;

  // The lowest window row that is drawn over the door: any row whose bottom (with its
  // surround and sill) is above the door top. Those under it are dropped where the door
  // zone overlaps them, so they do not bound it.
  const { profile, layout } = wall;
  const s = ornament.bits & ORNAMENT_BITS.surround ? M.surround : 0;
  const sill = ornament.bits & ORNAMENT_BITS.sill ? M.sillLedge : 0;
  let ceiling = wall.height - ornament.corniceHeight - CLEARANCE;
  for (let row = 0; row < layout.rows; row += 1) {
    const bottom = layout.startY + row * profile.windowSpacingY - s - sill;
    if (bottom > doorTop) {
      ceiling = Math.min(ceiling, bottom - 0.1);
      break;
    }
  }
  if (ornament.bits & ORNAMENT_BITS.beltGround && ornament.groundTop > doorTop) {
    ceiling = Math.min(ceiling, ornament.groundTop - M.belt / 2 - CLEARANCE);
  }
  if (ornament.shopfront) ceiling = Math.min(ceiling, shopfrontLevels(ornament.groundTop).fasciaBottom - CLEARANCE);

  const wanted = {
    portal: has('portal', recipe.portal),
    arched: has('arched', recipe.arched),
    fanlight: has('fanlight', recipe.fanlight),
    portalCap: has('portalCap', recipe.portalCap),
    lamp: has('lamp', recipe.lamp),
  };
  const candidates: number[] = [];
  const B = ORNAMENT_BITS;
  const portalBits = wanted.portal ? B.portal : 0;
  const fanBits = wanted.fanlight ? (wanted.arched && wanted.portal ? B.fanlight | B.archedPortal : B.fanlight) : 0;
  const capBits = wanted.portalCap && wanted.portal && !(fanBits & B.archedPortal) ? B.portalCap : 0;
  const lampBits = wanted.lamp ? B.doorLamp : 0;
  candidates.push(portalBits | fanBits | capBits | lampBits);
  candidates.push(portalBits | fanBits | capBits);
  candidates.push(portalBits | (fanBits & ~B.archedPortal) | lampBits);
  candidates.push(portalBits | lampBits);
  candidates.push(portalBits);
  let bits = 0;
  for (const candidate of candidates) {
    if (doorZone(door, candidate, ornament).top <= ceiling) {
      bits = candidate;
      break;
    }
  }
  const zoneTop = doorZone(door, bits, ornament).top;
  // A canopy is a slab: it needs no wall, only a little headroom, and it stands in for a
  // lamp or a fanlight rather than covering one.
  const canopy = !(bits & (B.fanlight | B.doorLamp)) && has('canopy', recipe.canopy)
    && zoneTop + 0.16 <= ceiling;
  return { bits, ...(canopy ? { canopyY: zoneTop + 0.06 } : {}) };
}

/** Steps up to a door: 0 for a door at grade with a landing, else 1-3 risers. */
export function resolveStoopSteps(input: {
  style: OrnamentStyle;
  doorKind: string;
  shopfront: boolean;
  unit: (key: string) => number;
}): number {
  if (input.doorKind !== 'solid' && input.doorKind !== 'glazed') return 0;
  const [one, two] = RECIPES[input.style].steps;
  const roll = input.unit('steps');
  const steps = roll < one ? 1 : roll < one + two ? 2 : 3;
  // A residential entrance between two shop windows is at grade, as the shops are.
  return input.shopfront ? 1 : steps;
}

interface ShopfrontBay {
  /** Centre of the bay's glass, from the wall's own start, in metres. */
  centerX: number;
  /** Width of the bay's glass. */
  width: number;
}

/**
 * The display bays of a shopfront wall: one under each column of the window grid, so a
 * pier stands under each stretch of wall between two windows above, as a real
 * shopfront's do. Bays the door zone reaches are left out; the door stands there.
 * CPU twin of the shader's bay test, for awnings and for tests.
 */
export function solveShopfrontBays(wall: {
  layout: FacadeLayout;
  profile: Pick<FacadeProfile, 'windowWidth' | 'windowSpacingX'>;
  door?: { centerX: number; zoneHalf: number };
}): ShopfrontBay[] {
  const { layout, profile } = wall;
  const half = (profile.windowSpacingX - SHOPFRONT_METRICS.pier) / 2;
  if (half <= 0.2) return [];
  const bays: ShopfrontBay[] = [];
  for (let column = 0; column < layout.columns; column += 1) {
    const centerX = layout.startX + profile.windowWidth / 2 + column * profile.windowSpacingX;
    if (wall.door && Math.abs(centerX - wall.door.centerX) < half + wall.door.zoneHalf + SHOPFRONT_METRICS.doorMargin) continue;
    bays.push({ centerX, width: half * 2 });
  }
  return bays;
}

/** The four floats the shader reads as aOrnament: bits, trim tone, ground storey top, and
 * the shopfront as scheme + 4 * sign swatch (0 for none). */
export function packOrnament(ornament: FacadeOrnament | undefined, doorBits = 0): [number, number, number, number] {
  if (!ornament) return [doorBits, 0, 0, 0];
  const shop = ornament.shopfront
    ? SHOPFRONT_SCHEME_CODES[ornament.shopfront.scheme] + 4 * ornament.shopfront.signSwatch
    : 0;
  return [ornament.bits | doorBits, ornament.trimTone, ornament.groundTop, shop];
}
