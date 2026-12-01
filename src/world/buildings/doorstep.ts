import type { FacadeDoorRecord } from './doorPlacement';
import type { NackaFacadeWall } from './facadeRecords';
import type { LocalPoint, WorldArea, WorldBuilding } from '@/world/types';
import { boundsOfPoints, boundsOverlap, memoizedSpatialGrid, type Bounds } from '@/world/spatialGrid';
import { pointInRing, segmentsCross } from '@/world/geo';
import type { CarriagewayIndex } from '@/world/roads/carriagewayIndex';

/**
 * Side of one cell in the two grids below, in meters. A doorstep is under a metre deep
 * and a couple of metres wide, so every query here is effectively a point — the cell only
 * has to be small enough that a bucket holds a block's worth of footprints rather than a
 * district's.
 */
const DOORSTEP_CELL_METERS = 40;

/** A polygon with the box of all its rings, so a candidate whose box misses the step's
 * is rejected before the overlap test. A bucket is a cell, not the step, and a lake too
 * big to file is in every query; the overlap test against one of those walked its whole
 * shore for every door in the city. */
interface Filed<T> {
  item: T;
  bounds: Bounds;
}

const filedWithBounds = <T extends { rings: LocalPoint[][] }>(items: T[]): Filed<T>[] => items.flatMap((item) => {
  const bounds = boundsOfPoints(item.rings.flat());
  return bounds ? [{ item, bounds }] : [];
});

/**
 * The world's footprints and water bodies, filed by area.
 *
 * A doorstep is refused if it overlaps any other building or any water, and this runs
 * once per door on every building in the snapshot — ~1 500 of them, each previously
 * tested against all ~1 500 footprints and every water polygon with a full
 * polygon-overlap test. That product was several seconds of a world build; over a grid it
 * is a handful of comparisons per door, for the same answers. See spatialGrid.ts.
 */
const buildingGrid = memoizedSpatialGrid<WorldBuilding[], Filed<WorldBuilding>>(
  filedWithBounds,
  (filed) => filed.bounds,
  { cellMeters: DOORSTEP_CELL_METERS },
);

const waterGrid = memoizedSpatialGrid<WorldArea[], Filed<WorldArea>>(
  filedWithBounds,
  (filed) => filed.bounds,
  { cellMeters: DOORSTEP_CELL_METERS },
);

type DoorstepKind = 'step' | 'stair' | 'landing' | 'hardstanding';

export interface DoorstepRecord {
  center: LocalPoint;
  yaw: number;
  width: number;
  depth: number;
  height: number;
  kind: DoorstepKind;
  /** Risers, bottom to landing: 1 for a single step, landing or hardstanding. */
  steps: number;
  /**
   * Height of the ground it stands on over the wall's base, metres: below it in front of a
   * door on the downhill side of a building on a slope, above it uphill. Absent on flat
   * ground, which is 0.
   */
  foot?: number;
}

/** A stoop's rise per step and the going of each step below the landing. */
export const STOOP_RISER = 0.16;
export const STOOP_TREAD = 0.3;
/** The top step of a stoop is a landing someone can stand on to open the door. */
export const STOOP_LANDING = 0.75;

/** Most risers a stoop is given to reach the ground in front of a door on a slope: 1.92m,
 * a flight four metres deep. Past that the door is set lower in its wall, onto the stair
 * that reaches it, rather than given a longer one. */
export const MAX_STOOP_STEPS = 12;

/** Depth of a stoop of `steps` risers: its landing and a tread for each step under it. */
export function stoopDepth(steps: number): number {
  return STOOP_LANDING + Math.max(0, steps - 1) * STOOP_TREAD;
}

/** How far over the wall's base every doorstep is drawn, so its bottom never shares
 * depth pixels with the pavement it stands on. */
export const DOORSTEP_LIFT = 0.02;

/**
 * A drawn doorstep, placed in the world, as something to stand on. On-foot bodies used to
 * walk through every step and stoop, which have no collider: their tops are asked for
 * through threeWorld's doorstepSurfaceAt instead.
 */
export interface DoorstepSurface {
  centerX: number;
  centerZ: number;
  alongX: number;
  alongZ: number;
  outwardX: number;
  outwardZ: number;
  width: number;
  depth: number;
  /** World height of the ground it stands on: the wall's base, or the slope in front. */
  baseY: number;
  height: number;
  /** Risers of a stoop; 1 for anything drawn as one block. */
  steps: number;
}

export function doorstepSurface(
  doorstep: DoorstepRecord,
  wall: { centerY: number; height: number; outwardX: number; outwardZ: number },
): DoorstepSurface {
  return {
    centerX: doorstep.center.x,
    centerZ: doorstep.center.z,
    alongX: Math.cos(doorstep.yaw),
    alongZ: Math.sin(doorstep.yaw),
    outwardX: wall.outwardX,
    outwardZ: wall.outwardZ,
    width: doorstep.width,
    depth: doorstep.depth,
    baseY: wall.centerY - wall.height / 2 + (doorstep.foot ?? 0),
    height: doorstep.height,
    steps: doorstep.kind === 'stair' ? doorstep.steps : 1,
  };
}

/**
 * World height of the tread under (x, z), or null off the doorstep. A stoop's landing runs
 * from the wall, and each step below it reaches a tread further out, as the renderer's
 * stoopGeometry builds it.
 */
export function doorstepTreadAt(surface: DoorstepSurface, x: number, z: number): number | null {
  const dx = x - surface.centerX;
  const dz = z - surface.centerZ;
  const along = dx * surface.alongX + dz * surface.alongZ;
  const out = dx * surface.outwardX + dz * surface.outwardZ;
  if (Math.abs(along) > surface.width / 2 || Math.abs(out) > surface.depth / 2) return null;
  let risers = surface.steps;
  if (surface.steps > 1) {
    const fromWall = out + surface.depth / 2;
    const belowLanding = Math.max(0, Math.ceil((fromWall - STOOP_LANDING) / STOOP_TREAD - 1e-9));
    risers = Math.max(1, surface.steps - belowLanding);
  }
  return surface.baseY + DOORSTEP_LIFT + surface.height * (risers / surface.steps);
}

export function resolveDoorstep(input: {
  wall: NackaFacadeWall;
  door: FacadeDoorRecord;
  building: WorldBuilding;
  allBuildings: WorldBuilding[];
  water: WorldArea[];
  /** The snapshot's carriageways. A step that would stand in one is refused, as one
   * running into a neighbour is; without the index the street is not considered. */
  carriageways?: CarriagewayIndex;
  /** Risers a step should become a stoop of. Ignored for a landing or hardstanding. */
  steps?: number;
  /** Overrides the kind read off the building's tags — a shop door is at grade, whatever
   * the building it is in is tagged. */
  kind?: Exclude<DoorstepKind, 'stair'>;
  /** Height of the ground over the wall's base at a point, on a slope; without it the
   * ground is the base. */
  footAt?: (x: number, z: number) => number;
  /** Most risers the stoop may take to reach the ground (MAX_STOOP_STEPS). */
  maxSteps?: number;
}): DoorstepRecord | null {
  const { wall, door } = input;
  if (wall.width < door.width + 0.6 || door.width <= 0) return null;

  const alongX = Math.cos(wall.yaw);
  const alongZ = Math.sin(wall.yaw);
  const doorOffset = door.centerX - wall.width / 2;
  const wallPoint = {
    x: wall.centerX + alongX * doorOffset,
    z: wall.centerZ + alongZ * doorOffset,
  };
  const baseKind = input.kind ?? doorstepKind(input.building);
  const styleSteps = baseKind === 'step' ? Math.max(1, Math.min(3, Math.round(input.steps ?? 1))) : 1;
  const depthOf = (kind: DoorstepKind, steps: number) => (kind === 'stair' ? stoopDepth(steps)
    : kind === 'landing' ? 0.85 : kind === 'hardstanding' ? 0.8 : 0.65);
  const footAt = input.footAt;
  /** The ground `out` metres in front of the door, over the wall's base. */
  const groundOut = (out: number) => (footAt
    ? footAt(wallPoint.x + wall.outwardX * out, wallPoint.z + wall.outwardZ * out)
    : 0);
  let kind: DoorstepKind = styleSteps > 1 ? 'stair' : baseKind;
  let steps = styleSteps;
  let foot = 0;
  if (footAt) {
    const atWall = groundOut(0);
    if (atWall >= -STOOP_RISER / 2) {
      // Level or uphill: the doorstep stands on the ground, the higher of the wall's foot and
      // its own front edge, so no part of it is buried.
      foot = Math.max(atWall, groundOut(depthOf(kind, steps)));
    } else {
      // Downhill: as many more risers as reach the ground at the stoop's own front edge.
      // The edge moves out with every riser, so it is asked twice.
      const most = Math.max(styleSteps, Math.min(MAX_STOOP_STEPS, input.maxSteps ?? MAX_STOOP_STEPS));
      const base = baseKind === 'step' ? styleSteps : 0;
      for (let pass = 0; pass < 2; pass += 1) {
        const ground = Math.min(atWall, groundOut(depthOf(steps > 1 ? 'stair' : kind, steps)));
        steps = Math.max(1, Math.min(most, base + Math.round(-ground / STOOP_RISER)));
        kind = steps > 1 ? 'stair' : base > 0 || -ground > STOOP_RISER / 2 ? 'step' : baseKind;
      }
      foot = Math.min(atWall, groundOut(depthOf(kind, steps)));
      if (kind !== 'step' && kind !== 'stair') foot = atWall;
    }
  }
  const width = Math.min(door.width + (kind === 'landing' ? 0.8 : kind === 'stair' ? 0.7 : 0.6), wall.width - 0.2);
  const depth = depthOf(kind, steps);
  const height = kind === 'step' || kind === 'stair' ? steps * STOOP_RISER : 0.08;
  const center = {
    x: wallPoint.x + wall.outwardX * depth / 2,
    z: wallPoint.z + wall.outwardZ * depth / 2,
  };
  const footprint = rectangleCorners(center, alongX, alongZ, wall.outwardX, wall.outwardZ, width, depth);

  // Only polygons whose own bounding box reaches this step can overlap it, so the query
  // is the step's own box — nothing outside it is a candidate.
  const footprintBox = boundsOfPoints(footprint);
  if (!footprintBox) return null;
  if (waterGrid(input.water).anyNear(footprintBox, ({ item: area, bounds }) =>
    boundsOverlap(bounds, footprintBox)
    && area.rings.some(ring => polygonsOverlap(footprint, ring)))) return null;
  if (buildingGrid(input.allBuildings).anyNear(footprintBox, ({ item: candidate, bounds }) =>
    candidate.id !== input.building.id
    && boundsOverlap(bounds, footprintBox)
    && candidate.rings.some(ring => polygonsOverlap(footprint, ring)))) return null;

  // A stoop out on the asphalt is driven through, since nothing collides with it. Where
  // the street is too narrow for even one step, the door opens straight onto it.
  if (input.carriageways?.reaches(footprint)) return null;

  const parentRing = input.building.rings[0];
  if (!parentRing || footprint.slice(2).some(corner => pointInRing(corner, parentRing))) return null;

  return { center, yaw: wall.yaw, width, depth, height, kind, steps, ...(footAt ? { foot } : {}) };
}

function doorstepKind(building: WorldBuilding): Exclude<DoorstepKind, 'stair'> {
  const use = [
    building.appearance?.buildingKind,
    building.appearance?.buildingUse,
    building.properties.building,
    building.properties['building:use'],
    building.properties.shop,
    building.properties.amenity,
  ].filter(Boolean).join(' ').toLowerCase();
  if (/industrial|warehouse|service|storage/.test(use)) return 'hardstanding';
  if (/shop|store|retail|civic|office|public|commercial/.test(use)) return 'landing';
  return 'step';
}

function rectangleCorners(
  center: LocalPoint,
  alongX: number,
  alongZ: number,
  outwardX: number,
  outwardZ: number,
  width: number,
  depth: number,
): LocalPoint[] {
  const halfWidth = width / 2;
  const halfDepth = depth / 2;
  return [
    { x: center.x - alongX * halfWidth - outwardX * halfDepth, z: center.z - alongZ * halfWidth - outwardZ * halfDepth },
    { x: center.x + alongX * halfWidth - outwardX * halfDepth, z: center.z + alongZ * halfWidth - outwardZ * halfDepth },
    { x: center.x + alongX * halfWidth + outwardX * halfDepth, z: center.z + alongZ * halfWidth + outwardZ * halfDepth },
    { x: center.x - alongX * halfWidth + outwardX * halfDepth, z: center.z - alongZ * halfWidth + outwardZ * halfDepth },
  ];
}

function polygonsOverlap(a: LocalPoint[], b: LocalPoint[]): boolean {
  if (a.some(point => pointInRing(point, b)) || b.some(point => pointInRing(point, a))) return true;
  return a.some((start, index) => {
    const end = a[(index + 1) % a.length];
    return b.some((otherStart, otherIndex) =>
      segmentsCross(start, end, otherStart, b[(otherIndex + 1) % b.length]));
  });
}
