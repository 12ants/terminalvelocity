import type { FacadeDoorRecord } from './doorPlacement';
import type { TerminalVelocityFacadeWall } from './facadeRecords';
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

/** Parallel-to-facade descending flight leaving one side of a compact door landing when
 * straight outward depth is blocked by a street/neighbour or exceeds MAX_STOOP_STEPS. */
export interface DogLegFlight {
  /** Which way along the facade the flight descends: +1 along (cos yaw, sin yaw), -1 opposite. */
  side: -1 | 1;
  /** Risers in the descending flight (total risers minus the top landing step). */
  flightSteps: number;
  /** Center of the descending flight in world XZ. */
  center: LocalPoint;
  /** Length of the descending flight along the facade (`flightSteps * STOOP_TREAD`). */
  length: number;
}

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
  /** Extra masonry skirt below `foot` needed so cross-slope corners never float. */
  skirt?: number;
  /** Optional parallel-to-facade flight attached to the landing (when present, the primary
   * box at `center` is the flat top landing and `dogLeg` carries the descending steps). */
  dogLeg?: DogLegFlight;
}

/** A stoop's rise per step and the going of each step below the landing. */
export const STOOP_RISER = 0.16;
export const STOOP_TREAD = 0.3;
/** The top step of a stoop is a landing someone can stand on to open the door. */
export const STOOP_LANDING = 0.75;

/** Most risers a straight stoop is given to reach the ground in front of a door on a slope:
 * 1.92m, a flight four metres deep. Past that, a parallel dog-leg flight takes over. */
export const MAX_STOOP_STEPS = 12;

/** Most risers a parallel-to-facade dog-leg flight may take (3.2m drop). */
export const MAX_DOG_LEG_STEPS = 20;

/** Compact landing depth for a parallel dog-leg flight hugging the facade. */
export const DOG_LEG_LANDING_DEPTH = 0.95;

/** Elevated building parts above head height (2.2m) do not block doorsteps underneath them. */
const OVERHANG_CLEARANCE = 2.2;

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
  /** True for a dog-leg's descending flight where every tread has uniform STOOP_TREAD
   * run from the landing edge (`out = -depth / 2`) without a built-in top landing. */
  noLanding?: boolean;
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
    steps: doorstep.kind === 'stair' && !doorstep.dogLeg ? doorstep.steps : 1,
  };
}

/** Every walkable surface a doorstep contributes: one for a straight step/stoop, or two
 * (the flat top landing plus the parallel descending flight) for a dog-leg stair. */
export function doorstepSurfaces(
  doorstep: DoorstepRecord,
  wall: { centerY: number; height: number; outwardX: number; outwardZ: number },
): DoorstepSurface[] {
  const main = doorstepSurface(doorstep, wall);
  if (!doorstep.dogLeg) return [main];
  const { dogLeg } = doorstep;
  const alongX = Math.cos(doorstep.yaw);
  const alongZ = Math.sin(doorstep.yaw);
  const flightHeight = doorstep.height * (dogLeg.flightSteps / Math.max(1, doorstep.steps));
  return [
    main,
    {
      centerX: dogLeg.center.x,
      centerZ: dogLeg.center.z,
      alongX: wall.outwardX,
      alongZ: wall.outwardZ,
      outwardX: alongX * dogLeg.side,
      outwardZ: alongZ * dogLeg.side,
      width: doorstep.depth,
      depth: dogLeg.length,
      baseY: main.baseY,
      height: flightHeight,
      steps: dogLeg.flightSteps,
      noLanding: true,
    },
  ];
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
    const fromStart = out + surface.depth / 2;
    if (surface.noLanding) {
      const stepDown = Math.min(surface.steps - 1, Math.max(0, Math.floor(fromStart / STOOP_TREAD)));
      risers = Math.max(1, surface.steps - stepDown);
    } else {
      const belowLanding = Math.max(0, Math.ceil((fromStart - STOOP_LANDING) / STOOP_TREAD - 1e-9));
      risers = Math.max(1, surface.steps - belowLanding);
    }
  }
  return surface.baseY + DOORSTEP_LIFT + surface.height * (risers / surface.steps);
}

export interface ResolveDoorstepInput {
  wall: TerminalVelocityFacadeWall;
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
}

function footprintClear(
  footprint: LocalPoint[],
  input: ResolveDoorstepInput,
  insidePoint: LocalPoint,
): boolean {
  const footprintBox = boundsOfPoints(footprint);
  if (!footprintBox) return false;
  if (waterGrid(input.water).anyNear(footprintBox, ({ item: area, bounds }) =>
    boundsOverlap(bounds, footprintBox)
    && area.rings.some(ring => polygonsOverlap(footprint, ring)))) return false;
  if (buildingGrid(input.allBuildings).anyNear(footprintBox, ({ item: candidate, bounds }) => {
    if (candidate.id === input.building.id) return false;
    // Ignore elevated overhangs (skybridges/arcades) above head height.
    if ((candidate.minHeight ?? 0) >= OVERHANG_CLEARANCE) return false;
    if (!boundsOverlap(bounds, footprintBox)) return false;
    // Ignore parent/sibling building:part rings sharing the same wall when the step clears
    // outside them; an enclosing neighbour that buries the step's front edge still blocks.
    const outer = candidate.rings[0];
    if (outer && pointInRing(insidePoint, outer) && !footprint.slice(2).some(corner => pointInRing(corner, outer))) {
      return false;
    }
    return candidate.rings.some(ring => polygonsOverlap(footprint, ring));
  })) return false;
  if (input.carriageways?.reaches(footprint)) return false;
  const parentRing = input.building.rings[0];
  if (!parentRing || footprint.slice(2).some(corner => pointInRing(corner, parentRing))) return false;
  return true;
}

export function resolveDoorstep(input: ResolveDoorstepInput): DoorstepRecord | null {
  const { wall, door } = input;
  if (wall.width < door.width + 0.6 || door.width <= 0) return null;

  const alongX = Math.cos(wall.yaw);
  const alongZ = Math.sin(wall.yaw);
  const doorOffset = door.centerX - wall.width / 2;
  const wallPoint = {
    x: wall.centerX + alongX * doorOffset,
    z: wall.centerZ + alongZ * doorOffset,
  };
  const insidePoint = {
    x: wallPoint.x - wall.outwardX * 0.15,
    z: wallPoint.z - wall.outwardZ * 0.15,
  };
  const baseKind = input.kind ?? doorstepKind(input.building);
  const styleSteps = baseKind === 'step' ? Math.max(1, Math.min(3, Math.round(input.steps ?? 1))) : 1;
  const depthOf = (kind: DoorstepKind, steps: number) => (kind === 'stair' ? stoopDepth(steps)
    : kind === 'landing' ? 0.85 : kind === 'hardstanding' ? 0.8 : 0.65);
  const footAt = input.footAt;
  /** The ground `out` metres in front of the door, over the wall's base. */
  const groundOut = (out: number, lateral = 0) => (footAt
    ? footAt(
      wallPoint.x + wall.outwardX * out + alongX * lateral,
      wallPoint.z + wall.outwardZ * out + alongZ * lateral,
    )
    : 0);
  let kind: DoorstepKind = styleSteps > 1 ? 'stair' : baseKind;
  let steps = styleSteps;
  let foot = 0;
  let skirt = 0;
  if (footAt) {
    const atWall = groundOut(0);
    const initialDepth = depthOf(kind, steps);
    const atInitialFront = groundOut(initialDepth);
    // Trigger downhill stairs both when the wall itself is above grade AND at hill crests
    // where terrain plunges steeply right outside the wall.
    if (atWall >= -STOOP_RISER / 2 && atInitialFront >= -STOOP_RISER) {
      // Level or uphill: the doorstep stands on the ground, the higher of the wall's foot and
      // its own front edge, so no part of it is buried.
      foot = Math.max(atWall, atInitialFront);
    } else {
      // Downhill: iterate until the moving front edge converges on the slope (up to 4 passes).
      const most = Math.max(styleSteps, Math.min(MAX_STOOP_STEPS, input.maxSteps ?? MAX_STOOP_STEPS));
      const base = baseKind === 'step' ? styleSteps : 0;
      for (let pass = 0; pass < 4; pass += 1) {
        const currentDepth = depthOf(steps > 1 ? 'stair' : kind, steps);
        const ground = Math.min(atWall, groundOut(currentDepth));
        const nextSteps = Math.max(1, Math.min(most, base + Math.round(-ground / STOOP_RISER)));
        const nextKind: DoorstepKind = nextSteps > 1 ? 'stair' : base > 0 || -ground > STOOP_RISER / 2 ? 'step' : baseKind;
        const converged = nextSteps === steps && nextKind === kind;
        steps = nextSteps;
        kind = nextKind;
        if (converged && pass >= 1) break;
      }
      foot = Math.min(atWall, groundOut(depthOf(kind, steps)));
      if (kind !== 'step' && kind !== 'stair') foot = atWall;
    }
  }
  const width = Math.min(door.width + (kind === 'landing' ? 0.8 : kind === 'stair' ? 0.7 : 0.6), wall.width - 0.2);
  const depth = depthOf(kind, steps);
  if (footAt) {
    const halfW = width * 0.5;
    const minCorner = Math.min(
      groundOut(0, -halfW),
      groundOut(0, halfW),
      groundOut(depth, -halfW),
      groundOut(depth, halfW),
    );
    skirt = Math.max(0, foot - minCorner);
  }
  const height = kind === 'step' || kind === 'stair' ? steps * STOOP_RISER : 0.08;
  const center = {
    x: wallPoint.x + wall.outwardX * depth / 2,
    z: wallPoint.z + wall.outwardZ * depth / 2,
  };
  const footprint = rectangleCorners(center, alongX, alongZ, wall.outwardX, wall.outwardZ, width, depth);
  if (!footprintClear(footprint, input, insidePoint)) return null;

  return {
    center,
    yaw: wall.yaw,
    width,
    depth,
    height,
    kind,
    steps,
    ...(footAt ? { foot } : {}),
    ...(skirt > 0.04 ? { skirt } : {}),
  };
}

/**
 * Resolves a parallel-to-facade dog-leg stair (compact top landing outside the door plus
 * a descending flight hugging the wall to the left or right) for narrow streets or steep
 * drops where a straight stoop hits the carriageway or exceeds MAX_STOOP_STEPS.
 */
export function resolveDogLegDoorstep(input: ResolveDoorstepInput): DoorstepRecord | null {
  const { wall, door, footAt } = input;
  if (!footAt || wall.width < door.width + 0.6 || door.width <= 0) return null;

  const alongX = Math.cos(wall.yaw);
  const alongZ = Math.sin(wall.yaw);
  const doorOffset = door.centerX - wall.width / 2;
  const wallPoint = {
    x: wall.centerX + alongX * doorOffset,
    z: wall.centerZ + alongZ * doorOffset,
  };
  const insidePoint = {
    x: wallPoint.x - wall.outwardX * 0.15,
    z: wallPoint.z - wall.outwardZ * 0.15,
  };
  const landingWidth = Math.min(Math.max(door.width + 0.3, 1.3), wall.width - 0.2);
  const landingDepth = DOG_LEG_LANDING_DEPTH;
  const landingCenter = {
    x: wallPoint.x + wall.outwardX * (landingDepth / 2),
    z: wallPoint.z + wall.outwardZ * (landingDepth / 2),
  };
  const landingFootprint = rectangleCorners(landingCenter, alongX, alongZ, wall.outwardX, wall.outwardZ, landingWidth, landingDepth);
  if (!footprintClear(landingFootprint, input, insidePoint)) return null;

  const most = Math.max(2, Math.min(MAX_DOG_LEG_STEPS, input.maxSteps ?? MAX_DOG_LEG_STEPS));
  const atWall = footAt(wallPoint.x, wallPoint.z);
  const spacePlus = Math.max(0, wall.width - door.centerX - landingWidth / 2);
  const spaceMinus = Math.max(0, door.centerX - landingWidth / 2);
  const sides: Array<-1 | 1> = spacePlus >= spaceMinus ? [1, -1] : [-1, 1];

  let best: DoorstepRecord | null = null;
  let bestScore = Infinity;

  for (const side of sides) {
    let steps = Math.max(2, Math.min(most, Math.round(-atWall / STOOP_RISER)));
    let foot = atWall;
    for (let pass = 0; pass < 4; pass += 1) {
      const flightLength = (steps - 1) * STOOP_TREAD;
      const bottomDist = landingWidth / 2 + flightLength;
      const bx = landingCenter.x + alongX * side * bottomDist;
      const bz = landingCenter.z + alongZ * side * bottomDist;
      const groundAtBottom = footAt(bx, bz);
      const nextSteps = Math.max(2, Math.min(most, Math.round(-Math.min(atWall, groundAtBottom) / STOOP_RISER)));
      foot = groundAtBottom;
      if (nextSteps === steps && pass >= 1) break;
      steps = nextSteps;
    }
    const flightSteps = steps - 1;
    const flightLength = flightSteps * STOOP_TREAD;
    if (flightLength < STOOP_TREAD * 0.5) continue;
    const flightCenter = {
      x: landingCenter.x + alongX * side * (landingWidth / 2 + flightLength / 2),
      z: landingCenter.z + alongZ * side * (landingWidth / 2 + flightLength / 2),
    };
    const flightFootprint = rectangleCorners(
      flightCenter,
      alongX,
      alongZ,
      wall.outwardX,
      wall.outwardZ,
      flightLength,
      landingDepth,
    );
    if (!footprintClear(flightFootprint, input, insidePoint)) continue;

    // Sample corners along landing + flight to compute cross-slope skirt.
    const corners = [...landingFootprint, ...flightFootprint];
    let minCorner = foot;
    for (const corner of corners) minCorner = Math.min(minCorner, footAt(corner.x, corner.z));
    const skirt = Math.max(0, foot - minCorner);
    const height = steps * STOOP_RISER;
    // Prefer the side whose flight stays within the building's own facade span and reaches closest to wall base.
    const overhangPenalty = Math.max(0, flightLength - (side > 0 ? spacePlus : spaceMinus)) * 0.5;
    const gapPenalty = Math.abs(foot + height);
    const score = gapPenalty + overhangPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = {
        center: landingCenter,
        yaw: wall.yaw,
        width: landingWidth,
        depth: landingDepth,
        height,
        kind: 'stair',
        steps,
        foot,
        ...(skirt > 0.04 ? { skirt } : {}),
        dogLeg: {
          side,
          flightSteps,
          center: flightCenter,
          length: flightLength,
        },
      };
    }
  }
  return best;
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
