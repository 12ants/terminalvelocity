/**
 * Pitched roofs for small houses: which buildings get one, and the triangles that draw it.
 *
 * The live tiles carry no `roof:shape` at all, so every building used to be capped flat
 * and Nacka's villa districts rendered as rows of 4-5m flat boxes. Here a small, simple
 * footprint is roofed the way a Swedish house is — gabled mostly, hipped some of the
 * time — over its minimum-area oriented rectangle, the same box its collider is
 * (buildingColliders.ts), with the ridge along the long side.
 *
 * Pure geometry: no THREE, no WebGL. threeWorld wraps the arrays in a BufferGeometry.
 *
 * The collider is still the flat-topped box at eave height, so vehicles and the physics
 * world see a flat roof. What stands on a pitched roof, and what the camera's sightlines
 * stop at, is the roof's own volume (roofVolumes.ts), built from the same rectangle and
 * rise as the roof drawn here: a pill that climbs a building edge (buildingColliders.ts
 * marks them climbable) walks up the slope from the eaves rather than standing in the attic.
 */
import { minAreaOrientedRect, polygonArea, type OrientedRect } from '@/world/orientedRect';
import { currentRegion, type Region } from '@/world/region';
import { stableNumber } from '@/world/terrain/terrain';
import type { LocalPoint, WorldBuilding } from '@/world/types';
import { BLOCK_EAVE_DROP, planBlockRoof, type BlockRoof } from './blockRoofs';

export type RoofShape = 'flat' | 'gabled' | 'hipped' | 'skillion' | 'mansard' | 'pyramidal' | 'round' | 'block';
/** The shapes built over the footprint's rectangle. A 'block' follows its outline (blockRoofs.ts). */
export type PitchedRoofShape = Exclude<RoofShape, 'flat' | 'block'>;

interface RoofPlan {
  shape: RoofShape;
  /** The rectangle a pitched roof is built over; null for a flat one. */
  rect: OrientedRect | null;
  /** True when this pyramidal roof is a tall church/landmark spire. */
  spire?: boolean;
  /** Its height over the walls, where the building says (WorldBuilding.spire). */
  rise?: number;
  /** A 'block' roof's own plan; it has no rectangle. */
  block?: BlockRoof;
}

/** Linear-space colour, as THREE.Color stores it. */
export interface LinearColor {
  r: number;
  g: number;
  b: number;
}

export interface PitchedRoofData {
  /** Non-indexed triangles, three floats per vertex, in the building's local frame
   * (world x/z, y from the building's own base). */
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  /** Ridge height over the eaves. */
  rise: number;
  /** Floats of `positions` that are the roof itself. Past them are the boards along its
   * edges, a few centimetres thick, which only the near tier draws. */
  bodyFloats: number;
  /** Whether its undersides are worth drawing far off: under a house's eaves they are, under
   * a block's, five floors up, they are not. */
  soffits: boolean;
}

/** Taller than this is a block, not a house: two storeys and a bit (OMT rounds levels up). */
const PITCHED_MAX_HEIGHT = 9;
/** Footprints a house actually has. Below is a shed or garage, above a block or a hall. */
const PITCHED_MIN_AREA = 40;
const PITCHED_MAX_AREA = 350;
/** Classic Stockholm / European mid-rise perimeter blocks eligible for a mansard roof. */
const MANSARD_MIN_HEIGHT = 10;
const MANSARD_MAX_HEIGHT = 22;
const MANSARD_MIN_AREA = 140;
const MANSARD_MAX_AREA = 900;
const MANSARD_MAX_RISE = 3.6;
/** How much of its oriented rectangle the footprint fills. A roof is built over the
 * rectangle, so a footprint that fills less would have it overhang an L's open corner. */
const PITCHED_MIN_FILL = 0.88;
/** Narrowest span that gets a ridge. The rise has a floor (PITCHED_MIN_RISE), so a
 * narrower building would get a roof steeper than any house has. */
const PITCHED_MIN_SPAN = 4;
/**
 * What a region does with an unmapped roof: the share of houses under a flat one, where rain
 * is rare or the roof is another room, and the share of mid-rise blocks with a mansard.
 */
const REGIONAL_SHAPES: Readonly<Record<Region, { flatHouses: number; mansards: number }>> = {
  nordic: { flatHouses: 0, mansards: 0.25 },
  temperate: { flatHouses: 0, mansards: 0.3 },
  paris: { flatHouses: 0, mansards: 0.75 },
  alpine: { flatHouses: 0, mansards: 0.1 },
  mediterranean: { flatHouses: 0.45, mansards: 0 },
  desert: { flatHouses: 0.95, mansards: 0 },
  tropical: { flatHouses: 0.4, mansards: 0 },
  eastAsia: { flatHouses: 0.12, mansards: 0 },
  northAmerica: { flatHouses: 0.05, mansards: 0.04 },
};
const GABLED_SHARE = 0.68;
const HIPPED_SHARE = 0.24;

/** About 35 degrees: rise per metre of span, before clamping. */
const RISE_PER_SPAN = 0.36;
const PITCHED_MIN_RISE = 1.6;
/** Tallest ridge drawn over the eaves for ordinary houses, for bounding volumes. */
export const PITCHED_MAX_RISE = 4;
/** Tallest pyramidal spire drawn over a church or worship tower. */
const SPIRE_MAX_RISE = 12;
const SKILLION_MAX_RISE = 2.6;
const ROUND_MAX_RISE = 4.2;
const ROUND_SEGMENTS = 6;

/** Eaves overhang the long walls; a hipped roof overhangs all four. */
const EAVE_OVERHANG = 0.35;
/** How far a gabled roof runs past its gable ends. */
const VERGE_OVERHANG = 0.25;
/** Farthest any pitched roof reaches past its footprint's rectangle. */
export const PITCHED_MAX_OVERHANG = Math.max(EAVE_OVERHANG, VERGE_OVERHANG);

/**
 * Height of the roof surface over the wall line, above the wall top. The facade quad is
 * drawn WALL_TOP_OVERLAP (0.08m) past the wall top, and past each corner by
 * WALL_CORNER_OVERLAP (0.06m) (facadeRenderer.ts), which puts its top corners outside
 * the wall line, where the eave has already started to drop. The roof has to clear them,
 * or every house shows a sliver of wall poking up through each corner of its eaves; at
 * the steepest pitch built here (0.8, see PITCHED_MIN_SPAN) the plane drops 0.048m over
 * that overlap, so the eave needs 0.128m and 0.15 leaves a margin.
 */
export const PITCHED_EAVE_LIFT = 0.15;

const EXPLICIT_SHAPES: Readonly<Record<string, RoofShape>> = {
  flat: 'flat',
  gabled: 'gabled', saltbox: 'gabled', gambrel: 'gabled',
  hipped: 'hipped', 'half-hipped': 'hipped', side_hipped: 'hipped',
  skillion: 'skillion', monopitch: 'skillion', lean_to: 'skillion',
  mansard: 'mansard',
  pyramidal: 'pyramidal', spire: 'pyramidal', cone: 'pyramidal',
  round: 'round', barrel: 'round', quonset: 'round',
};

/** Uses that stay flat-roofed unless explicitly tagged otherwise. */
const FLAT_ROOFED_USE = /industrial|warehouse|factory|storage|garage|carport|parking|roof|transformer|greenhouse/;
const WORSHIP_USE = /church|chapel|cathedral|place_of_worship|bell_tower/;
const ROUND_ROOF_USE = /hangar|sports_hall|ice_rink|stadium|arena/;

function buildingUseString(building: WorldBuilding): string {
  return [
    building.appearance?.buildingKind,
    building.appearance?.buildingUse,
    building.properties.building,
    building.properties['building:use'],
    building.properties.type,
    building.properties.class,
  ].filter(Boolean).join(' ').toLowerCase();
}

export function isWorshipBuilding(building: WorldBuilding): boolean {
  return WORSHIP_USE.test(buildingUseString(building));
}

function explicitRoofShape(building: WorldBuilding): RoofShape | 'other' | null {
  const tag = String(building.appearance?.roofShape ?? building.properties['roof:shape'] ?? '').trim().toLowerCase();
  if (!tag) return null;
  return Object.hasOwn(EXPLICIT_SHAPES, tag) ? EXPLICIT_SHAPES[tag] : 'other';
}

function flatRoofedUse(building: WorldBuilding): boolean {
  return FLAT_ROOFED_USE.test(buildingUseString(building));
}

function roundRoofUse(building: WorldBuilding): boolean {
  return ROUND_ROOF_USE.test(buildingUseString(building));
}

/**
 * The roof a building gets. A mapped `roof:shape` is honoured where the footprint can
 * carry it (anything unrecognised stays flat); otherwise:
 * - Worship buildings get a pyramidal spire (compact footprints) or gabled roof.
 * - Hangars and sports halls get a round barrel vault.
 * - Mid-rise rectangular residential blocks (10..22 m, 140..900 m^2) occasionally take a
 *   classic European mansard roof.
 * - Small house footprints (<= 9 m, 40..350 m^2) take gabled, hipped, or skillion roofs.
 */
export function planRoof(building: WorldBuilding): RoofPlan {
  const flat: RoofPlan = { shape: 'flat', rect: null };
  const ring = building.rings[0];
  if (!ring || ring.length < 3) return flat;
  if (building.spire) return { shape: 'pyramidal', rect: minAreaOrientedRect(ring), spire: true, rise: building.spire };
  const explicit = explicitRoofShape(building);
  if (explicit === 'flat' || explicit === 'other') return flat;

  if (explicit === null && hasBlockRoof(building)) {
    const block = planBlockRoof(building);
    if (block) return { shape: 'block', rect: null, block };
  }
  // Everything below stands on the outline's rectangle, and would roof its yard over.
  if (building.rings.length !== 1) return flat;

  const worship = isWorshipBuilding(building);
  const roundUse = roundRoofUse(building);
  const area = polygonArea(ring);

  const habits = REGIONAL_SHAPES[currentRegion()];
  if (explicit === null) {
    if (worship) {
      if (area < PITCHED_MIN_AREA || area > 1800) return flat;
    } else if (roundUse) {
      if (area < 180 || area > 6000) return flat;
    } else if (building.height <= PITCHED_MAX_HEIGHT) {
      if (flatRoofedUse(building) || area < PITCHED_MIN_AREA || area > PITCHED_MAX_AREA) return flat;
      if (habits.flatHouses > 0 && stableNumber(`${building.id}:flat-house`) < habits.flatHouses) return flat;
    } else if (
      building.height >= MANSARD_MIN_HEIGHT
      && building.height <= MANSARD_MAX_HEIGHT
      && !flatRoofedUse(building)
      && area >= MANSARD_MIN_AREA
      && area <= MANSARD_MAX_AREA
    ) {
      if (stableNumber(`${building.id}:mansard`) >= habits.mansards) return flat;
    } else {
      return flat;
    }
  }

  const rect = minAreaOrientedRect(ring);
  const rectArea = 4 * rect.halfWidth * rect.halfDepth;
  if (!(rectArea > 0) || area / rectArea < PITCHED_MIN_FILL) return flat;
  const halfSpan = Math.min(rect.halfWidth, rect.halfDepth);
  const halfLong = Math.max(rect.halfWidth, rect.halfDepth);
  if (2 * halfSpan < PITCHED_MIN_SPAN) return flat;

  if (explicit !== null) {
    return { shape: explicit as PitchedRoofShape, rect, ...(explicit === 'pyramidal' && worship ? { spire: true } : {}) };
  }
  if (worship) {
    return halfLong / halfSpan <= 2
      ? { shape: 'pyramidal', rect, spire: true }
      : { shape: 'gabled', rect };
  }
  if (roundUse) {
    return { shape: 'round', rect };
  }
  if (building.height > PITCHED_MAX_HEIGHT) {
    return { shape: 'mansard', rect };
  }
  const roll = stableNumber(`${building.id}:roof-shape`);
  const shape: PitchedRoofShape = roll < GABLED_SHARE
    ? 'gabled'
    : roll < GABLED_SHARE + HIPPED_SHARE
      ? 'hipped'
      : 'skillion';
  return { shape, rect };
}

/** Regions whose old blocks stand under sloping roofs. */
const BLOCK_ROOF_REGIONS: ReadonlySet<Region> = new Set(['nordic', 'paris', 'temperate', 'alpine']);
/** Share of the houses standing wall to wall that have one. The rest were built since. */
const BLOCK_ROOF_SHARE = 0.85;

function hasBlockRoof(building: WorldBuilding): boolean {
  return BLOCK_ROOF_REGIONS.has(currentRegion())
    && !flatRoofedUse(building)
    && !isWorshipBuilding(building)
    && !roundRoofUse(building)
    && stableNumber(`${building.id}:block-roof`) < BLOCK_ROOF_SHARE;
}

/** Ridge height over the eaves for a roof spanning `2 * halfSpan`. The one formula the drawn
 * roof and the camera's roof volume (roofVolumes.ts) both use. */
export function pitchedRoofRise(halfSpan: number, shape: PitchedRoofShape = 'gabled', spire = false): number {
  if (shape === 'skillion') {
    return Math.min(SKILLION_MAX_RISE, Math.max(1.0, 0.22 * 2 * halfSpan));
  }
  if (shape === 'mansard') {
    return Math.min(MANSARD_MAX_RISE, Math.max(2.0, 0.28 * 2 * halfSpan));
  }
  if (shape === 'pyramidal') {
    return spire
      ? Math.min(SPIRE_MAX_RISE, Math.max(4.5, 1.25 * 2 * halfSpan))
      : Math.min(PITCHED_MAX_RISE, Math.max(PITCHED_MIN_RISE, 0.42 * 2 * halfSpan));
  }
  if (shape === 'round') {
    return Math.min(ROUND_MAX_RISE, Math.max(1.8, 0.32 * 2 * halfSpan));
  }
  return Math.min(PITCHED_MAX_RISE, Math.max(PITCHED_MIN_RISE, RISE_PER_SPAN * 2 * halfSpan));
}

export function inferRoofShape(building: WorldBuilding): RoofShape {
  return planRoof(building).shape;
}

/**
 * Gable ends and the strip under the eaves read as painted timber cladding, a shade
 * darker than the wall and leaning toward the roof. They are lit as an ordinary surface,
 * not by the facade shader, so they could never exactly match the wall below at night;
 * a distinct material makes that read as intended rather than as a seam.
 */
export function gableTone(wall: LinearColor, roof: LinearColor): LinearColor {
  const mix = (a: number, b: number) => (a * 0.75 + b * 0.25) * 0.8;
  return { r: mix(wall.r, roof.r), g: mix(wall.g, roof.g), b: mix(wall.b, roof.b) };
}

/**
 * Triangles for a pitched roof over `rect`, plus the vertical cladding that closes the
 * gap between every footprint edge and the roof above it — on a rectangle that is the
 * gable ends, on a near-rectangle also the strips over its notched walls. Together with
 * the roof surface those close the attic completely, so no flat cap is needed under it.
 *
 * The cladding stands on the footprint edge itself, from `wallTop` up: flush with the
 * box fallback's walls, and behind the facade quad (which stands off the footprint) for
 * the few centimetres they overlap, so the two never z-fight.
 */
export function buildPitchedRoofData(input: {
  ring: readonly LocalPoint[];
  rect: OrientedRect;
  shape: PitchedRoofShape;
  wallTop: number;
  roofColor: LinearColor;
  gableColor: LinearColor;
  spire?: boolean;
  /** Ridge height over the eaves, in place of pitchedRoofRise's. */
  rise?: number;
  /** Colour of the boards along a gabled or hipped roof's edges. Absent, it has none. */
  trimColor?: LinearColor;
}): PitchedRoofData {
  const { rect, shape, wallTop } = input;
  const widthIsLong = rect.halfWidth >= rect.halfDepth;
  const halfLong = widthIsLong ? rect.halfWidth : rect.halfDepth;
  const halfSpan = widthIsLong ? rect.halfDepth : rect.halfWidth;
  const cos = Math.cos(rect.angle);
  const sin = Math.sin(rect.angle);
  const along = widthIsLong ? { x: cos, z: sin } : { x: -sin, z: cos };
  const across = { x: -along.z, z: along.x };
  const rise = input.rise ?? pitchedRoofRise(halfSpan, shape, input.spire === true);
  const slope = rise / halfSpan;
  const eaveY = wallTop + PITCHED_EAVE_LIFT;
  const ridgeY = eaveY + rise;

  const toUV = (point: LocalPoint) => {
    const dx = point.x - rect.center.x;
    const dz = point.z - rect.center.z;
    return { u: dx * along.x + dz * along.z, v: dx * across.x + dz * across.z };
  };
  const fromUV = (u: number, v: number, y: number): Vec3 => [
    rect.center.x + along.x * u + across.x * v,
    y,
    rect.center.z + along.z * u + across.z * v,
  ];

  // Mansard geometry parameters shared between roof surface and cladding height query.
  const mansardInset = Math.min(halfSpan * 0.34, halfLong * 0.34, 2.2);
  const mansardSkirtRise = rise * 0.72;
  const mansardInnerLong = Math.max(0.2, halfLong - mansardInset);
  const mansardInnerSpan = Math.max(0.2, halfSpan - mansardInset);

  // Round barrel-vault piecewise-linear profile across `v`, matching the drawn quads.
  const roundProfileV: number[] = [];
  const roundProfileY: number[] = [];
  if (shape === 'round') {
    for (let seg = 0; seg <= ROUND_SEGMENTS; seg += 1) {
      const theta = -Math.PI / 2 + (Math.PI * seg) / ROUND_SEGMENTS;
      roundProfileV.push(halfSpan * Math.sin(theta));
      roundProfileY.push(eaveY + rise * Math.cos(theta));
    }
  }

  const roofHeightAt = (u: number, v: number): number => {
    if (shape === 'skillion') {
      return eaveY + rise * Math.max(0, Math.min(1, (halfSpan - v) / (2 * halfSpan)));
    }
    if (shape === 'pyramidal') {
      const frac = Math.max(Math.abs(u) / halfLong, Math.abs(v) / halfSpan);
      return eaveY + rise * Math.max(0, 1 - frac);
    }
    if (shape === 'mansard') {
      const toEave = Math.max(0, halfSpan - Math.abs(v));
      const toEnd = Math.max(0, halfLong - Math.abs(u));
      const dist = Math.min(toEave, toEnd);
      if (dist <= mansardInset) {
        return eaveY + (mansardInset > 1e-6 ? (dist / mansardInset) * mansardSkirtRise : mansardSkirtRise);
      }
      const upperToEave = Math.max(0, mansardInnerSpan - Math.abs(v));
      const upperToEnd = Math.max(0, mansardInnerLong - Math.abs(u));
      const upperFrac = mansardInnerSpan > 1e-6 ? Math.min(upperToEave, upperToEnd) / mansardInnerSpan : 1;
      return eaveY + mansardSkirtRise + (rise - mansardSkirtRise) * Math.min(1, upperFrac);
    }
    if (shape === 'round') {
      const clampedV = Math.max(-halfSpan, Math.min(halfSpan, v));
      for (let seg = 0; seg < ROUND_SEGMENTS; seg += 1) {
        const v0 = roundProfileV[seg];
        const v1 = roundProfileV[seg + 1];
        if (clampedV <= v1 + 1e-6 || seg === ROUND_SEGMENTS - 1) {
          const span = v1 - v0;
          const frac = span > 1e-6 ? Math.max(0, Math.min(1, (clampedV - v0) / span)) : 0;
          return roundProfileY[seg] + (roundProfileY[seg + 1] - roundProfileY[seg]) * frac;
        }
      }
      return eaveY;
    }
    const toEave = Math.max(0, halfSpan - Math.abs(v));
    const toEnd = shape === 'hipped' ? Math.max(0, halfLong - Math.abs(u)) : Infinity;
    return eaveY + slope * Math.min(toEave, toEnd);
  };

  const builder = createTriangleBuilder();
  const eaveV = halfSpan + EAVE_OVERHANG;
  const eaveEdgeY = eaveY - slope * EAVE_OVERHANG;
  const up: Vec3 = [0, 1, 0];

  if (shape === 'gabled') {
    const endU = halfLong + VERGE_OVERHANG;
    for (const side of [1, -1]) {
      builder.quad(
        fromUV(-endU, 0, ridgeY), fromUV(endU, 0, ridgeY),
        fromUV(endU, side * eaveV, eaveEdgeY), fromUV(-endU, side * eaveV, eaveEdgeY),
        up, input.roofColor,
      );
    }
  } else if (shape === 'hipped') {
    const ridgeU = Math.max(0, halfLong - halfSpan);
    const endU = halfLong + EAVE_OVERHANG;
    for (const side of [1, -1]) {
      builder.quad(
        fromUV(-ridgeU, 0, ridgeY), fromUV(ridgeU, 0, ridgeY),
        fromUV(endU, side * eaveV, eaveEdgeY), fromUV(-endU, side * eaveV, eaveEdgeY),
        up, input.roofColor,
      );
      builder.triangle(
        fromUV(side * ridgeU, 0, ridgeY),
        fromUV(side * endU, eaveV, eaveEdgeY),
        fromUV(side * endU, -eaveV, eaveEdgeY),
        up, input.roofColor,
      );
    }
  } else if (shape === 'skillion') {
    const endU = halfLong + VERGE_OVERHANG;
    const skillionSlope = rise / (2 * halfSpan);
    const highY = ridgeY + skillionSlope * EAVE_OVERHANG;
    const lowY = eaveY - skillionSlope * EAVE_OVERHANG;
    builder.quad(
      fromUV(-endU, -eaveV, highY),
      fromUV(endU, -eaveV, highY),
      fromUV(endU, eaveV, lowY),
      fromUV(-endU, eaveV, lowY),
      up, input.roofColor,
    );
  } else if (shape === 'pyramidal') {
    const overhang = input.spire ? EAVE_OVERHANG * 0.45 : EAVE_OVERHANG;
    const endU = halfLong + overhang;
    const endV = halfSpan + overhang;
    const drop = Math.min(PITCHED_EAVE_LIFT * 0.85, (rise / halfSpan) * overhang);
    const cornerY = eaveY - drop;
    const apex = fromUV(0, 0, ridgeY);
    const corners: Vec3[] = [
      fromUV(-endU, -endV, cornerY),
      fromUV(endU, -endV, cornerY),
      fromUV(endU, endV, cornerY),
      fromUV(-endU, endV, cornerY),
    ];
    for (let i = 0; i < 4; i += 1) {
      builder.triangle(apex, corners[i], corners[(i + 1) % 4], up, input.roofColor);
    }
  } else if (shape === 'mansard') {
    const overhang = 0.18;
    const outerU = halfLong + overhang;
    const outerV = halfSpan + overhang;
    const skirtY = eaveY + mansardSkirtRise;
    const skirtColor: LinearColor = {
      r: input.roofColor.r * 0.82,
      g: input.roofColor.g * 0.82,
      b: input.roofColor.b * 0.82,
    };
    const outerCorners: Vec3[] = [
      fromUV(-outerU, -outerV, eaveY),
      fromUV(outerU, -outerV, eaveY),
      fromUV(outerU, outerV, eaveY),
      fromUV(-outerU, outerV, eaveY),
    ];
    const innerCorners: Vec3[] = [
      fromUV(-mansardInnerLong, -mansardInnerSpan, skirtY),
      fromUV(mansardInnerLong, -mansardInnerSpan, skirtY),
      fromUV(mansardInnerLong, mansardInnerSpan, skirtY),
      fromUV(-mansardInnerLong, mansardInnerSpan, skirtY),
    ];
    for (let i = 0; i < 4; i += 1) {
      const next = (i + 1) % 4;
      builder.quad(outerCorners[i], outerCorners[next], innerCorners[next], innerCorners[i], up, skirtColor);
    }
    const upperRidgeU = Math.max(0, mansardInnerLong - mansardInnerSpan);
    for (const side of [1, -1]) {
      builder.quad(
        fromUV(-upperRidgeU, 0, ridgeY),
        fromUV(upperRidgeU, 0, ridgeY),
        fromUV(mansardInnerLong, side * mansardInnerSpan, skirtY),
        fromUV(-mansardInnerLong, side * mansardInnerSpan, skirtY),
        up, input.roofColor,
      );
      builder.triangle(
        fromUV(side * upperRidgeU, 0, ridgeY),
        fromUV(side * mansardInnerLong, mansardInnerSpan, skirtY),
        fromUV(side * mansardInnerLong, -mansardInnerSpan, skirtY),
        up, input.roofColor,
      );
    }
  } else if (shape === 'round') {
    const endU = halfLong + VERGE_OVERHANG;
    for (let seg = 0; seg < ROUND_SEGMENTS; seg += 1) {
      const v0 = roundProfileV[seg];
      const y0 = roundProfileY[seg];
      const v1 = roundProfileV[seg + 1];
      const y1 = roundProfileY[seg + 1];
      builder.quad(
        fromUV(-endU, v0, y0),
        fromUV(endU, v0, y0),
        fromUV(endU, v1, y1),
        fromUV(-endU, v1, y1),
        up, input.roofColor,
      );
    }
  }

  // Cladding from each footprint edge's wall top up to the roof surface above it.
  const ring = openRing(input.ring);
  const outwardSign = signedArea(ring) > 0 ? 1 : -1;
  const cuts: number[] = [];
  const tops: number[] = [];
  for (let index = 0; index < ring.length; index += 1) {
    const start = ring[index];
    const end = ring[(index + 1) % ring.length];
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    if (!(length > 1e-6)) continue;
    const outward: Vec3 = [(outwardSign * dz) / length, 0, (-outwardSign * dx) / length];
    const a = toUV(start);
    const b = toUV(end);
    const du = b.u - a.u;
    const dv = b.v - a.v;
    cuts.length = 0;
    cuts.push(0, 1);
    const addCut = (numerator: number, denominator: number) => {
      if (Math.abs(denominator) < 1e-12) return;
      const t = numerator / denominator;
      if (t > 1e-6 && t < 1 - 1e-6) cuts.push(t);
    };
    if (shape === 'gabled' || shape === 'hipped' || shape === 'mansard') {
      addCut(-a.v, dv);
    }
    if (shape === 'hipped' || shape === 'mansard') {
      for (const su of [1, -1]) {
        for (const sv of [1, -1]) {
          addCut(halfSpan - halfLong - (sv * a.v - su * a.u), sv * dv - su * du);
        }
      }
    }
    if (shape === 'pyramidal') {
      for (const su of [1, -1]) {
        for (const sv of [1, -1]) {
          addCut(sv * (a.v / halfSpan) - su * (a.u / halfLong), su * (du / halfLong) - sv * (dv / halfSpan));
        }
      }
    }
    if (shape === 'mansard') {
      for (const sign of [1, -1]) {
        addCut(sign * mansardInnerSpan - a.v, dv);
        addCut(sign * mansardInnerLong - a.u, du);
      }
    }
    if (shape === 'round') {
      for (let seg = 1; seg < ROUND_SEGMENTS; seg += 1) {
        addCut(roundProfileV[seg] - a.v, dv);
      }
    }
    cuts.sort((left, right) => left - right);
    tops.length = 0;
    for (const t of cuts) tops.push(roofHeightAt(a.u + du * t, a.v + dv * t));

    let from = 0;
    for (let cut = 1; cut < cuts.length; cut += 1) {
      const t0 = cuts[from];
      const t1 = cuts[cut];
      if (t1 - t0 < 1e-9) continue;
      const next = cut + 1;
      if (next < cuts.length) {
        const straight = tops[from] + ((tops[next] - tops[from]) * (t1 - t0)) / (cuts[next] - t0);
        if (Math.abs(straight - tops[cut]) < 1e-6) continue;
      }
      const p0 = { x: start.x + dx * t0, z: start.z + dz * t0 };
      const p1 = { x: start.x + dx * t1, z: start.z + dz * t1 };
      builder.quad(
        [p0.x, wallTop, p0.z], [p1.x, wallTop, p1.z],
        [p1.x, tops[cut], p1.z], [p0.x, tops[from], p0.z],
        outward, input.gableColor,
      );
      from = cut;
    }
  }

  const bodyFloats = builder.used();
  if (input.trimColor && (shape === 'gabled' || shape === 'hipped')) {
    const trim = input.trimColor;
    const endU = halfLong + (shape === 'gabled' ? VERGE_OVERHANG : EAVE_OVERHANG);
    const board = (from: Vec3, to: Vec3, facing: Vec3) => builder.quad(
      [from[0], from[1] + TRIM_LIP, from[2]], [to[0], to[1] + TRIM_LIP, to[2]],
      [to[0], to[1] - TRIM_DROP, to[2]], [from[0], from[1] - TRIM_DROP, from[2]],
      facing, trim,
    );
    for (const side of [1, -1]) {
      const end: Vec3 = [along.x * side, 0, along.z * side];
      board(fromUV(-endU, side * eaveV, eaveEdgeY), fromUV(endU, side * eaveV, eaveEdgeY), [across.x * side, 0, across.z * side]);
      if (shape === 'gabled') {
        for (const half of [1, -1]) board(fromUV(side * endU, 0, ridgeY), fromUV(side * endU, half * eaveV, eaveEdgeY), end);
      } else {
        board(fromUV(side * endU, eaveV, eaveEdgeY), fromUV(side * endU, -eaveV, eaveEdgeY), end);
      }
    }
  }
  return { ...builder.finish(), rise, bodyFloats, soffits: true };
}

/** The boards along a roof's edges: how far they stand over the tiles, and hang under them. */
const TRIM_LIP = 0.03;
const TRIM_DROP = 0.19;

/** The triangles of a block's roof (blockRoofs.ts): a slope or a gable to each wall, and the
 * deck between them. `triangulate` is the caller's, as this module knows no THREE. */
export function buildBlockRoofData(input: {
  roof: BlockRoof;
  wallTop: number;
  roofColor: LinearColor;
  gableColor: LinearColor;
  triangulate: (outline: readonly LocalPoint[], yards: readonly LocalPoint[][]) => readonly number[][];
}): PitchedRoofData {
  const { roof, wallTop, roofColor, gableColor } = input;
  const eaveY = wallTop + PITCHED_EAVE_LIFT;
  const deckY = eaveY + roof.rise;
  const builder = createTriangleBuilder();
  const up: Vec3 = [0, 1, 0];
  const at = (point: LocalPoint, y: number): Vec3 => [point.x, y, point.z];
  for (const { ring, party, eaves, deck } of roof.walls) {
    for (let index = 0; index < ring.length; index += 1) {
      const next = (index + 1) % ring.length;
      if (party[index]) {
        const outward: Vec3 = [ring[next].z - ring[index].z, 0, ring[index].x - ring[next].x];
        builder.quad(at(ring[index], wallTop), at(ring[next], wallTop), at(deck[next], deckY), at(deck[index], deckY), outward, gableColor);
      } else {
        builder.quad(at(eaves[index], eaveY - BLOCK_EAVE_DROP), at(eaves[next], eaveY - BLOCK_EAVE_DROP), at(deck[next], deckY), at(deck[index], deckY), up, roofColor);
      }
    }
  }
  const [outline, ...yards] = roof.walls.map((line) => line.deck);
  const corners = [outline, ...yards].flat();
  for (const [a, b, c] of input.triangulate(outline, yards)) builder.triangle(at(corners[a], deckY), at(corners[b], deckY), at(corners[c], deckY), up, roofColor);
  return { rise: roof.rise, bodyFloats: builder.used(), soffits: false, ...builder.finish() };
}

type Vec3 = [number, number, number];

function openRing(ring: readonly LocalPoint[]): LocalPoint[] {
  const points = [...ring];
  const first = points[0];
  const last = points.at(-1);
  if (points.length > 1 && first.x === last?.x && first.z === last.z) points.pop();
  return points;
}

function signedArea(ring: readonly LocalPoint[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum;
}

/**
 * Scratch the triangle builder writes into before copying out exact-sized arrays. Grown,
 * never shrunk: roofs are built one at a time, and filling plain arrays and converting
 * them made every roof three growing arrays plus three conversions, on a path that runs
 * for each house the first time it comes into view.
 */
let scratchPositions = new Float32Array(9 * 64);
let scratchNormals = new Float32Array(9 * 64);
let scratchColors = new Float32Array(9 * 64);

/** Grows the scratch mid-roof, so it has to carry the `used` floats already written: a
 * fresh array dropped them, and the first roof past the old capacity lost its whole roof
 * surface (written first) and rendered as an open-topped house. */
function reserveScratch(floats: number, used: number): void {
  if (scratchPositions.length >= floats) return;
  const size = Math.max(floats, scratchPositions.length * 2);
  const grow = (from: Float32Array) => {
    const next = new Float32Array(size);
    next.set(from.subarray(0, used));
    return next;
  };
  scratchPositions = grow(scratchPositions);
  scratchNormals = grow(scratchNormals);
  scratchColors = grow(scratchColors);
}

/**
 * Flat-shaded triangle soup. Each triangle is wound so its geometric normal agrees with
 * the direction it should face (up for roof, outward for cladding) — the material draws
 * both sides so the eave soffits show from below, but lighting and shadow-side culling
 * still read the front face, and a footprint can arrive in either winding.
 */
function createTriangleBuilder() {
  let used = 0;
  const write = (vertex: Vec3, nx: number, ny: number, nz: number, color: LinearColor) => {
    scratchPositions[used] = vertex[0]; scratchPositions[used + 1] = vertex[1]; scratchPositions[used + 2] = vertex[2];
    scratchNormals[used] = nx; scratchNormals[used + 1] = ny; scratchNormals[used + 2] = nz;
    scratchColors[used] = color.r; scratchColors[used + 1] = color.g; scratchColors[used + 2] = color.b;
    used += 3;
  };
  const triangle = (a: Vec3, b: Vec3, c: Vec3, facing: Vec3, color: LinearColor) => {
    const e1x = b[0] - a[0]; const e1y = b[1] - a[1]; const e1z = b[2] - a[2];
    const e2x = c[0] - a[0]; const e2y = c[1] - a[1]; const e2z = c[2] - a[2];
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    // A degenerate triangle (a hip roof's ridge collapsed to a point) has no normal.
    if (!(length > 1e-9)) return;
    nx /= length; ny /= length; nz /= length;
    reserveScratch(used + 9, used);
    write(a, 0, 0, 0, color);
    if (nx * facing[0] + ny * facing[1] + nz * facing[2] < 0) {
      nx = -nx; ny = -ny; nz = -nz;
      write(c, nx, ny, nz, color);
      write(b, nx, ny, nz, color);
    } else {
      write(b, nx, ny, nz, color);
      write(c, nx, ny, nz, color);
    }
    scratchNormals[used - 9] = nx; scratchNormals[used - 8] = ny; scratchNormals[used - 7] = nz;
  };
  return {
    triangle,
    used: () => used,
    quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, facing: Vec3, color: LinearColor) {
      triangle(a, b, c, facing, color);
      triangle(a, c, d, facing, color);
    },
    finish() {
      // One allocation for all three: views into a shared buffer cost nothing to make,
      // where a typed array of its own is the most expensive thing a roof does here.
      const all = new Float32Array(used * 3);
      all.set(scratchPositions.subarray(0, used), 0);
      all.set(scratchNormals.subarray(0, used), used);
      all.set(scratchColors.subarray(0, used), used * 2);
      return {
        positions: all.subarray(0, used),
        normals: all.subarray(used, used * 2),
        colors: all.subarray(used * 2),
      };
    },
  };
}
