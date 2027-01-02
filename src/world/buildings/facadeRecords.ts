/** Turns a WorldBuilding polygon into per-wall facade records (profile, layout, door) ready for facadeRenderer to instance. */
import {
  FACADE_VARIANT_SCALES,
  resolveFacadeProfile,
  type FacadeFamily,
  type FacadeProfile,
  type ResolvedFacadeProfile,
} from './buildingFacade';
import {
  DEFAULT_DOOR_BOTTOM,
  DEFAULT_DOOR_HEIGHT,
  DEFAULT_DOOR_WIDTH,
  glassPaneForDoor,
  selectBuildingDoors,
  snapDoorCenter,
  type DoorOutcome,
  type DoorWallCandidate,
  type FacadeDoorRecord,
} from './doorPlacement';
import {
  blankFacadeLayout,
  pickWindowModule,
  resolveStoreys,
  selectWindowArchetype,
  solveFacadeColumns,
  solveFacadeLayout,
  storeyGridProfile,
  type FacadeLayout,
  type WindowArchetype,
} from './facadeLayout';
import { classifyFacadeArea, quarterUnit, type FacadeAreaKind } from './facadePalette';
import { fitFinish, resolveFacadeFinish, type FacadeFinish } from './facadeFinish';
import { courtyardsOf } from './courtyards';
import { sharedWalls } from './partyWalls';
import { frontageStrip, resolveAwnings, type AwningRecord, type FrontageClear } from './awnings';
import { resolveBalconies, type BalconyRecord } from './balconies';
import { resolveStreetArt, type StreetArtRecord } from './streetArt';
import { resolveDoorStyle } from './doorStyle';
import {
  MAX_DOG_LEG_STEPS,
  MAX_STOOP_STEPS,
  resolveDogLegDoorstep,
  resolveDoorstep,
  STOOP_RISER,
  type DoorstepRecord,
} from './doorstep';
import { WALL_BASE_SINK } from './facadeQuad';
import {
  ornamentUnit,
  resolveBaseOrnamentAppearance,
  resolveDoorOrnament,
  resolveShopfront,
  resolveStoopSteps,
  resolveWallOrnament,
  selectOrnamentStyle,
  shopfrontLevels,
  wallTakesShopfront,
  type DoorOrnament,
  type FacadeOrnament,
  type OrnamentStyle,
} from './facadeOrnament';
import { currentRegion } from '@/world/region';
import { pointInRing, pointSegmentDistanceSquared } from '@/world/geo';
import type { CarriagewayIndex } from '@/world/roads/carriagewayIndex';
import { forEachBuildingNear, isInsideAnyBuilding } from '@/world/roads/roadClearance';
import type { WalkableIndex } from '@/world/roads/walkableIndex';
import type { LocalPoint, WorldArea, WorldBuilding } from '@/world/types';
import type { WorldInspectionRecord } from '@/world/inspection';

export interface TerminalVelocityFacadeWall {
  centerX: number;
  centerY: number;
  centerZ: number;
  width: number;
  height: number;
  yaw: number;
  outwardX: number;
  outwardZ: number;
  profileKey: string;
  family: FacadeFamily;
  variant: number;
  profile: FacadeProfile;
  layout: FacadeLayout;
  seed: number;
  door?: FacadeDoorRecord;
  doorstep?: DoorstepRecord;
  /** Plinth, cornice, window dressing, corners and shopfront — see facadeOrnament.ts. */
  ornament?: FacadeOrnament;
  /** What the wall is made of and painted in — see facadeFinish.ts. */
  finish?: FacadeFinish;
  /** What the door adds to this wall: frame, fanlight, lamp, canopy. Only on a door's wall. */
  doorOrnament?: DoorOrnament;
  /** Stands against a neighbour (partyWalls.ts): blank, and never a door's or a shop's. */
  shared?: true;
  /** Balconies standing out of this wall (balconies.ts). Only where the record was
   * asked for them (FacadeRecordContext.balconies). */
  balconies?: BalconyRecord;
  /** The one window column lit on this wall's top row, if this is the wall of its
   * building that has one (see LIT_WINDOW_BUILDING_SHARE). */
  litWindow?: number;
  /** A shop's awnings on this wall (awnings.ts). */
  awnings?: AwningRecord[];
  /** A street-level mural painted on this wall (streetArt.ts). */
  streetArt?: StreetArtRecord;
  /**
   * The ground along the wall over its base, metres, at its start and its end: a line no
   * window's sill goes under and the plinth rises with (the facade shader). Only on a
   * snapshot with real elevation; absent, the ground is the base.
   */
  ground?: { start: number; end: number };
  /**
   * How far under the wall's base the ground falls at its lowest along the wall, metres
   * (negative), where that is further than the drawn wall reaches (WALL_BASE_SINK): the
   * foundation facadeRenderer stands under it. Only on real elevation.
   */
  footing?: number;
  inspection?: WorldInspectionRecord;
}

export interface TerminalVelocityFacadeBuilding {
  id: string;
  centerX: number;
  centerZ: number;
  walls: TerminalVelocityFacadeWall[];
  doorOutcome: DoorOutcome;
}

interface FootprintEdge {
  start: LocalPoint;
  end: LocalPoint;
  width: number;
}

/**
 * Families whose window rows follow the building's storeys. A store is a block like any
 * other with a shop in its ground storey: its upper floors are flats, and the shopfront
 * (facadeOrnament.ts) takes the ground row's place. Commercial keeps its profile's tall
 * ground floor; industrial sheds have no storeys to count.
 */
const STOREY_GRID_FAMILIES: ReadonlySet<FacadeFamily> = new Set(['residential', 'office', 'store']);
/** Families that live in the residential window modules — a store's upper floors too. */
const ARCHETYPE_FAMILIES: ReadonlySet<FacadeFamily> = new Set(['residential', 'store']);

/** A corner sharper than this gets corner dressing (quoins, corner boards). A footprint
 * traced round a curve has a vertex every metre or two, and dressing each one striped
 * the curve. */
const DRESSED_CORNER_TURN = (25 * Math.PI) / 180;

interface FacadeRecordContext {
  buildings: WorldBuilding[];
  water: WorldArea[];
  baseY?: number;
  /** The storefront POIs this building fronts (storefrontFrontage.ts). Each puts a
   * shopfront, and a shop door, on the wall it faces. */
  storefronts?: readonly LocalPoint[];
  /** The snapshot's carriageways, which keep a doorstep off the street. */
  carriageways?: CarriagewayIndex;
  /** What there is to walk on round the building (walkableIndex.ts): a guessed door goes
   * in the wall the street is reached from. Without it, in the longest wall. */
  walkables?: WalkableIndex;
  /** World height of the ground at a point, where the snapshot has real elevation: a
   * wall's ground line, and the doors and doorsteps on a slope, are read off it. Without
   * it the ground is the building's base, as in the flat world. */
  groundAt?: (x: number, z: number) => number;
  /** Stand balconies out of the walls (balconies.ts). Off in the game. */
  balconies?: boolean;
}

/** Furthest a wall looks for something to walk on, in choosing where the door goes: a
 * detached house's set-back behind its garden, not across the next block. */
const DOOR_ACCESS_REACH = 40;
/** Metres of walk a metre of ground over or under a wall's floor costs it, in choosing
 * the door's wall: a door at grade on the side street beats one up six steps on the main
 * one. */
const DOOR_HEIGHT_COST = 4;
/** Highest the ground may stand over a wall's floor for a door to go in it, its sill
 * lifted to the ground: past this the door would open into the storey above. */
const MAX_DOOR_LIFT = 1.2;
/** Lowest the ground may fall under a wall's floor for a door to go in it: the most risers
 * a stoop is given, and its landing's step. */
const MAX_DOOR_DROP = (MAX_STOOP_STEPS + 1) * STOOP_RISER;
/** Steepest drop reachable by a parallel dog-leg flight before penalizing fallback/shop walls. */
const MAX_DOG_LEG_DROP = (MAX_DOG_LEG_STEPS + 1) * STOOP_RISER;
/** Minimum unobstructed outward depth ahead of a door (exceeds 2 * CHARACTER.radius = 0.84m). */
const DOOR_OUTWARD_CLEARANCE = 0.9;
/** Elevated building parts at or above head height do not block doorways underneath. */
const OVERHANG_CLEARANCE = 2.2;
/** Points along a wall the ground is read at, as fractions of its length: its ends and
 * enough between that a bulge in the slope is not missed under a window. */
const GROUND_SAMPLES = [0, 0.25, 0.5, 0.75, 1];

/** What choosing a door needs of a wall: where it runs, and whether a door fits in it. */
interface DoorWall {
  start: LocalPoint;
  end: LocalPoint;
  width: number;
  height: number;
  outwardX: number;
  outwardZ: number;
  shared: boolean;
  sidePadding: number;
}

/** A building's door as the world outside it sees it: where it opens, and onto what. */
export interface BuildingDoor {
  /** The middle of the door at the foot of its wall. */
  x: number;
  z: number;
  outwardX: number;
  outwardZ: number;
  width: number;
  /** The wall it is in, from its start corner to its end. */
  wallStart: LocalPoint;
  wallEnd: LocalPoint;
  source: FacadeDoorRecord['source'];
}

/** Checks that a doorway at (x, z) facing (outwardX, outwardZ) has at least 0.9m clear
 * walking depth outside without hitting an adjacent non-elevated building. */
function doorClearOutside(
  x: number,
  z: number,
  outwardX: number,
  outwardZ: number,
  building: WorldBuilding,
  buildings: WorldBuilding[] | undefined,
): boolean {
  if (!buildings || buildings.length <= 1) return true;
  const inside = { x: x - outwardX * 0.15, z: z - outwardZ * 0.15 };
  const p1 = { x: x + outwardX * 0.45, z: z + outwardZ * 0.45 };
  const p2 = { x: x + outwardX * DOOR_OUTWARD_CLEARANCE, z: z + outwardZ * DOOR_OUTWARD_CLEARANCE };
  const box = {
    minX: Math.min(p1.x, p2.x) - 0.1,
    maxX: Math.max(p1.x, p2.x) + 0.1,
    minZ: Math.min(p1.z, p2.z) - 0.1,
    maxZ: Math.max(p1.z, p2.z) + 0.1,
  };
  let blocked = false;
  forEachBuildingNear(box, buildings, (candidate) => {
    if (blocked || candidate.id === building.id) return;
    if ((candidate.minHeight ?? 0) >= OVERHANG_CLEARANCE) return;
    const outer = candidate.rings[0];
    if (!outer || outer.length < 3) return;
    // Sibling/parent building:part rings enclosing the same wall interior do not block outside.
    if (pointInRing(inside, outer)) return;
    for (const probe of [p1, p2]) {
      if (!pointInRing(probe, outer)) continue;
      let inHole = false;
      for (let h = 1; h < candidate.rings.length; h += 1) {
        if (pointInRing(probe, candidate.rings[h])) {
          inHole = true;
          break;
        }
      }
      if (!inHole) {
        blocked = true;
        return;
      }
    }
  });
  return !blocked;
}

/** The walls of a canonically wound footprint, as door choice sees them. */
function doorWallsOf(
  edges: readonly FootprintEdge[],
  shared: readonly boolean[] | null,
  height: number,
  sidePadding: number,
): DoorWall[] {
  return edges.map((edge, edgeIndex) => {
    const outward = outwardNormal((edge.end.x - edge.start.x) / edge.width, (edge.end.z - edge.start.z) / edge.width);
    return {
      start: edge.start,
      end: edge.end,
      width: edge.width,
      height,
      outwardX: outward.x,
      outwardZ: outward.z,
      shared: shared?.[edgeIndex] === true,
      sidePadding,
    };
  });
}

/**
 * The building's doors: a mapped entrance where the map has one, a shop's door on the wall
 * it faces, and otherwise one guessed door on the wall the street is reached from. Shared
 * by the facade record and the street build (resolveBuildingDoors), so the door the
 * pavement is grown to is the door that is drawn.
 */
function chooseDoors(
  walls: readonly DoorWall[],
  building: WorldBuilding,
  shops: readonly LocalPoint[],
  walkables: WalkableIndex | undefined,
  riseAt?: (x: number, z: number) => number,
  buildings?: WorldBuilding[],
) {
  let access: ((wallIndex: number) => number | null) | undefined;
  if (walkables) {
    const strict = walls.map((wall) => wallAccess(wall, walkables, riseAt, building, buildings));
    if (strict.some((score) => score !== null)) {
      access = (wallIndex) => strict[wallIndex];
    }
  }
  if (!access && (riseAt || (buildings && buildings.length > 1))) {
    // Fallback slope + clearance ranking when no wall met strict walkables (or walkables
    // was omitted): keeps doors out of tight (< 0.9m) gaps, uphill buries, and steep cliffs.
    const fallbackScores = walls.map((wall) => fallbackWallAccess(wall, riseAt, building, buildings));
    const hasSlopeOrBlock = riseAt !== undefined || fallbackScores.some((score) => score >= 1_000);
    if (hasSlopeOrBlock) access = (wallIndex) => fallbackScores[wallIndex];
  }
  const selection = selectBuildingDoors({
    walls: walls.map(toDoorCandidate),
    entrances: (building.entrances ?? []).map((entrance, index) => ({
      id: `entrance:${index}`,
      x: entrance.point.x,
      y: entrance.point.z,
    })),
    detail: 'balanced',
    access,
  });
  // Each mapped shop takes the nearest wall in view, and opens a door in it where the
  // shop is. A guessed door gives way to them; a mapped entrance stays where it is.
  const shopWalls = assignShopWalls(walls, shops, riseAt, building, buildings);
  const shopDoors = [...shopWalls].flatMap(([wallIndex, point]) => {
    const centerX = shopDoorCenter(walls[wallIndex], point);
    return centerX === null ? [] : [{
      wallIndex,
      centerX,
      bottom: DEFAULT_DOOR_BOTTOM,
      width: DEFAULT_DOOR_WIDTH,
      height: DEFAULT_DOOR_HEIGHT,
      source: 'storefront' as const,
      entranceId: `storefront:${wallIndex}`,
    }];
  });
  const shopsReplaceGuess = selection.outcome === 'fallback' && shopDoors.length > 0;
  const doors = shopsReplaceGuess
    ? shopDoors
    : [...selection.doors, ...shopDoors.filter((shop) => !selection.doors.some((door) => door.wallIndex === shop.wallIndex))];
  // Doors placed from the map's shops are as mapped as an entrance node's.
  const outcome: DoorOutcome = shopsReplaceGuess ? 'mapped' : selection.outcome;
  return { doors, outcome, shopWalls };
}

/**
 * How far out of the middle of a wall it is to something to walk on, or null, with what
 * the ground at the wall's foot costs on a slope: a door there sits on a stoop down to the
 * ground, or has its sill lifted to it. Asked from a few centimetres off the wall, so the
 * wall itself is not in the way.
 */
function wallAccess(
  wall: DoorWall,
  walkables: WalkableIndex,
  riseAt: ((x: number, z: number) => number) | undefined,
  building: WorldBuilding,
  buildings: WorldBuilding[] | undefined,
): number | null {
  const middleX = (wall.start.x + wall.end.x) / 2;
  const middleZ = (wall.start.z + wall.end.z) / 2;
  if (!doorClearOutside(middleX, middleZ, wall.outwardX, wall.outwardZ, building, buildings)) return null;
  const rise = riseAt ? riseAt(middleX, middleZ) : 0;
  const maxLift = Math.min(MAX_DOOR_LIFT, Math.max(0, wall.height - DEFAULT_DOOR_HEIGHT - 0.3));
  if (rise > maxLift || -rise > MAX_DOOR_DROP) return null;
  const x = middleX + wall.outwardX * 0.05;
  const z = middleZ + wall.outwardZ * 0.05;
  const distance = walkables.reachFrom(x, z, wall.outwardX, wall.outwardZ, DOOR_ACCESS_REACH)?.distance;
  return distance === undefined ? null : distance + DOOR_HEIGHT_COST * Math.abs(rise);
}

/** Penalty score used only when no wall passed strict walkables: prefers clear walls with
 * the smallest vertical gap over blocked alleys, buried uphill walls, or cliff drops. */
function fallbackWallAccess(
  wall: DoorWall,
  riseAt: ((x: number, z: number) => number) | undefined,
  building: WorldBuilding,
  buildings: WorldBuilding[] | undefined,
): number {
  const middleX = (wall.start.x + wall.end.x) / 2;
  const middleZ = (wall.start.z + wall.end.z) / 2;
  let score = 0;
  if (!doorClearOutside(middleX, middleZ, wall.outwardX, wall.outwardZ, building, buildings)) score += 1_000;
  if (riseAt) {
    const rise = riseAt(middleX, middleZ);
    const maxUphill = Math.max(0, wall.height - DEFAULT_DOOR_HEIGHT - 0.3);
    if (rise > maxUphill) score += 500 + (rise - maxUphill) * 50;
    else if (-rise > MAX_DOG_LEG_DROP) score += 200 + (-rise - MAX_DOG_LEG_DROP) * 20;
    score += DOOR_HEIGHT_COST * Math.abs(rise);
  }
  return score;
}

/** The ground's height over `baseY` at a point, or undefined in the flat world. */
function riseOver(groundAt: FacadeRecordContext['groundAt'], baseY: number): ((x: number, z: number) => number) | undefined {
  return groundAt ? (x, z) => groundAt(x, z) - baseY : undefined;
}

/** The lowest the drawn wall can meet the ground: WALL_BASE_SINK under its base, less a
 * margin for the ground mesh's own triangles across its eight-metre cells. Lower than
 * this and the wall stood on nothing on the downhill side of a steep plot. */
const FOOTING_REACH = -(WALL_BASE_SINK - 0.3);

/** The lowest the ground falls along a wall, over its base, at the points the ground line
 * is read at. */
export function wallLowestGround(
  start: LocalPoint,
  end: LocalPoint,
  riseAt: (x: number, z: number) => number,
): number {
  let lowest = Infinity;
  for (const t of GROUND_SAMPLES) lowest = Math.min(lowest, riseAt(start.x + (end.x - start.x) * t, start.z + (end.z - start.z) * t));
  return lowest;
}

/**
 * The ground along a wall over its base, as the straight line between its ends raised by
 * the most the slope bulges over that line anywhere along it: a line no window's sill is
 * put under, so it errs on the side of the hill.
 */
export function wallGroundLine(
  start: LocalPoint,
  end: LocalPoint,
  riseAt: (x: number, z: number) => number,
): { start: number; end: number } {
  const rises = GROUND_SAMPLES.map((t) => riseAt(start.x + (end.x - start.x) * t, start.z + (end.z - start.z) * t));
  const first = rises[0];
  const last = rises[rises.length - 1];
  let bulge = 0;
  GROUND_SAMPLES.forEach((t, index) => {
    bulge = Math.max(bulge, rises[index] - (first + (last - first) * t));
  });
  return { start: first + bulge, end: last + bulge };
}

/**
 * The doors `buildFacadeRecord` would draw on `building`, without the rest of its record:
 * for the street build, which grows the pavement to them before any facade is built. The
 * same choice from the same inputs, so `buildings`, `storefronts`, `walkables`, `groundAt`
 * and `baseY` must be what the facade record is given.
 */
export function resolveBuildingDoors(
  building: WorldBuilding,
  context: Pick<FacadeRecordContext, 'buildings' | 'storefronts' | 'walkables' | 'groundAt' | 'baseY'>,
): BuildingDoor[] {
  if (!Number.isFinite(building.height) || building.height <= 0) return [];
  // Matches buildBuildingsInto's elevated-part skip so door paths are never paved to unrendered doors.
  if ((building.minHeight ?? 0) > 0) return [];
  const raw = normalizeFootprint(building.rings[0]);
  if (!raw) return [];
  const footprint = describeFootprint(raw);
  if (!footprint) return [];
  const edges = extractEdges(orientFootprint(raw, footprint.winding));
  if (!edges) return [];
  const shops = context.storefronts ?? [];
  let resolved = resolveBuildingFacadeProfile(building);
  if (shops.length && resolved.family === 'residential') {
    resolved = resolveBuildingFacadeProfile(building, undefined, true);
  }
  const shared = sharedWalls(doorWallsOf(edges, null, 0, 0), building, context.buildings);
  const walls = doorWallsOf(edges, shared, building.height, resolved.profile.sidePadding);
  return chooseDoors(walls, building, shops, context.walkables, riseOver(context.groundAt, context.baseY ?? 0), context.buildings).doors.map((door) => {
    const wall = walls[door.wallIndex];
    const t = door.centerX / wall.width;
    return {
      x: wall.start.x + (wall.end.x - wall.start.x) * t,
      z: wall.start.z + (wall.end.z - wall.start.z) * t,
      outwardX: wall.outwardX,
      outwardZ: wall.outwardZ,
      width: door.width,
      wallStart: wall.start,
      wallEnd: wall.end,
      source: door.source,
    };
  });
}

export interface BaseFacadeGrid {
  footprint: { center: LocalPoint; winding: 1 | -1 };
  /** The outline's edges, then every courtyard's. Doors, shops and dressed corners are for the
   * first `outlineEdges` of them. */
  edges: FootprintEdge[];
  outlineEdges: number;
  areaKind: FacadeAreaKind;
  resolved: ResolvedFacadeProfile;
  storeys: ReturnType<typeof resolveStoreys>;
  archetype: WindowArchetype | null;
  ornamentStyle: OrnamentStyle;
  finish: FacadeFinish;
  lightFrames: boolean;
  trimTone: number;
  basePlinth: number;
  baseCornice: number;
  walls: Array<{
    start: LocalPoint;
    end: LocalPoint;
    width: number;
    outwardX: number;
    outwardZ: number;
    layout: FacadeLayout;
    seed: number;
  }>;
  litWall: { wallIndex: number; column: number } | null;
}

/**
 * Pure, allocation-light building window grid and palette resolver shared by near facades
 * (`buildFacadeRecord`) and distant Simple skylines (`simpleSkylineWalls`). Runs zero
 * spatial or ornament queries while guaranteeing identical ring winding, window modules,
 * bay spacing, row/column counts, startY, frame colours, and lit window placement.
 */
export function solveBaseFacadeGrid(
  building: WorldBuilding,
  mappedShop = false,
): BaseFacadeGrid | null {
  if (!Number.isFinite(building.height) || building.height <= 0) return null;
  const raw = normalizeFootprint(building.rings[0]);
  if (!raw) return null;
  const footprint = describeFootprint(raw);
  if (!footprint) return null;
  const points = orientFootprint(raw, footprint.winding);
  const outline = extractEdges(points);
  if (!outline) return null;
  const edges = [...outline, ...courtyardEdges(building)];
  const areaKind = buildingAreaKind(building);
  let resolved = resolveBuildingFacadeProfile(building, areaKind);
  // A block the map has a shop in is flats over a shop, as a `shop=*` tag on it would
  // say. Residential and store take their wall colour the same way, so the box past the
  // facade radius, which knows nothing of POIs, keeps the same colour.
  if (mappedShop && resolved.family === 'residential') {
    resolved = resolveBuildingFacadeProfile(building, areaKind, true);
  }
  // One window row per storey, starting on the ground floor. The profile's own fixed
  // pitch put five rows on a four-storey house and, above 15m, a windowless 4m band
  // under every block that read as one storey more than the building has.
  const storeys = STOREY_GRID_FAMILIES.has(resolved.family)
    ? resolveStoreys(building.height, building.appearance?.levels)
    : null;
  let archetype: WindowArchetype | null = null;
  if (storeys) {
    let profile = resolved.profile;
    if (ARCHETYPE_FAMILIES.has(resolved.family)) {
      archetype = selectWindowArchetype({
        levels: storeys.levels,
        height: building.height,
        longestWall: edges.reduce((longest, edge) => Math.max(longest, edge.width), 0),
        roll: stableSeed(`${building.id}:windows`),
      });
      const module = pickWindowModule(archetype, stableSeed(`${building.id}:window-module`));
      const scale = FACADE_VARIANT_SCALES[resolved.variant];
      profile = {
        ...profile,
        windowWidth: module.windowWidth * scale,
        windowHeight: module.windowHeight * scale,
        windowSpacingX: module.windowSpacingX * scale,
      };
    }
    resolved.profile = storeyGridProfile(profile, storeys);
  } else if (building.height <= 15 && resolved.family === 'residential') {
    resolved.profile = {
      ...resolved.profile,
      // Heights no storey count explains (OMT's flat 5m default for an untagged
      // footprint is most of them). Shorter than the standard 4.0m ground floor, so
      // small houses still fit a window row near the ground. This can put row 0 at
      // door height, but the fragment shader drops any window cell that overlaps the
      // door's own rectangle instead of requiring the whole floor to clear it — so the
      // house keeps its other ground-floor windows and just skips the one over the door.
      firstFloorHeight: 1.25,
      roofPadding: Math.min(resolved.profile.roofPadding, 0.75),
      windowHeight: Math.min(resolved.profile.windowHeight, 1.35),
    };
  }
  const unit = (key: string) => ornamentUnit(`${building.id}:${key}`);
  const ornamentStyle = selectOrnamentStyle({
    family: resolved.family,
    archetype,
    height: building.height,
    areaKind,
    roll: unit('style'),
  });
  const baseAppearance = resolveBaseOrnamentAppearance(ornamentStyle, resolved.profile.wallColor, unit);
  const finish = resolveFacadeFinish({
    style: ornamentStyle,
    family: resolved.family,
    region: currentRegion(),
    wallColor: resolved.profile.wallColor,
    storeyGrid: storeys !== null,
    levels: storeys?.levels ?? 0,
    unit,
  });
  const walls = edges.map((edge, edgeIndex) => {
    const outward = outwardNormal((edge.end.x - edge.start.x) / edge.width, (edge.end.z - edge.start.z) / edge.width);
    // A bell tower has no storeys to light.
    const layout = building.spire
      ? blankFacadeLayout(edge.width)
      : solveFacadeLayout(edge.width, building.height, resolved.profile)
        ?? solveFacadeColumns(edge.width, resolved.profile);
    return {
      start: edge.start,
      end: edge.end,
      width: edge.width,
      outwardX: outward.x,
      outwardZ: outward.z,
      layout,
      seed: stableSeed(`${building.id}:${edgeIndex}`),
    };
  });
  const litWall = litWindowFor(building.id, walls);
  return {
    footprint,
    edges,
    outlineEdges: outline.length,
    areaKind,
    resolved,
    storeys,
    archetype,
    ornamentStyle,
    finish,
    lightFrames: baseAppearance.lightFrames,
    trimTone: baseAppearance.trimTone,
    basePlinth: baseAppearance.plinth,
    baseCornice: baseAppearance.cornice,
    walls,
    litWall,
  };
}

export function buildFacadeRecord(
  building: WorldBuilding,
  context?: FacadeRecordContext,
): TerminalVelocityFacadeBuilding | null {
  const baseY = context?.baseY ?? 0;
  const mappedShops = context?.storefronts ?? [];
  const base = solveBaseFacadeGrid(building, mappedShops.length > 0);
  if (!base) return null;
  const { footprint, edges, outlineEdges, areaKind, resolved, storeys, archetype } = base;
  // Without the other buildings there is nothing to stand against.
  const shared = context
    ? sharedWalls(edges.map((edge) => {
      const outward = outwardNormal((edge.end.x - edge.start.x) / edge.width, (edge.end.z - edge.start.z) / edge.width);
      return { start: edge.start, end: edge.end, outwardX: outward.x, outwardZ: outward.z };
    }), building, context.buildings)
    : null;
  const walls = edges.map((edge, edgeIndex) => {
    // A party wall is blank where it stands above its neighbour, as a real one is. A
    // wall with no room for a window row still keeps its columns, for the display bays
    // of a one-storey shop.
    const isShared = shared?.[edgeIndex] === true;
    const layout = isShared
      ? blankFacadeLayout(edge.width)
      : base.walls[edgeIndex].layout;
    const wall = createWall(edge, edgeIndex, building, resolved, layout, baseY);
    if (isShared) wall.shared = true;
    return wall;
  });

  const riseAt = riseOver(context?.groundAt, baseY);
  if (riseAt) {
    walls.forEach((wall, index) => {
      const { start, end } = edges[index];
      wall.ground = wallGroundLine(start, end, riseAt);
      const lowest = wallLowestGround(start, end, riseAt);
      if (lowest < FOOTING_REACH) wall.footing = lowest;
    });
  }
  const { doors, outcome: doorOutcome, shopWalls } = chooseDoors(
    doorWallsOf(edges.slice(0, outlineEdges), shared, building.height, resolved.profile.sidePadding),
    building,
    mappedShops,
    context?.walkables,
    riseAt,
    context?.buildings,
  );
  for (const door of doors) {
    const { wallIndex, ...record } = door;
    const entranceIndex = Number(door.entranceId?.split(':')[1]);
    const entranceTags = door.source === 'storefront'
      ? SHOP_ENTRANCE_TAGS
      : Number.isInteger(entranceIndex)
        ? building.entrances?.[entranceIndex]?.tags ?? {}
        : {};
    const style = resolveDoorStyle({
      building,
      family: walls[wallIndex].family,
      entranceTags,
      seed: walls[wallIndex].seed,
    });
    walls[wallIndex].door = {
      ...record,
      style,
      glass: style.glassRatio > 0.2
        ? glassPaneForDoor(Math.min(walls[wallIndex].seed, 0.44), record)
        : undefined,
    };
  }

  // Ornament: one period per building, each wall dressed as far as its own grid allows.
  const unit = (key: string) => ornamentUnit(`${building.id}:${key}`);
  const ornamentStyle = selectOrnamentStyle({
    family: resolved.family,
    archetype,
    height: building.height,
    areaKind,
    roll: unit('style'),
  });
  const shopfront = resolveShopfront({
    family: resolved.family,
    style: ornamentStyle,
    levels: storeys?.levels ?? null,
    unit,
    mapped: shopWalls.size > 0,
  });
  const corners = dressedCorners(edges.slice(0, outlineEdges));
  walls.forEach((wall, wallIndex) => {
    wall.ornament = resolveWallOrnament({
      style: ornamentStyle,
      wall,
      storeyGrid: storeys !== null,
      corners: corners[wallIndex] ?? { start: false, end: false },
      // Where the map says which walls the shops face, those are the shopfronts.
      shopfront: shopfront && wallIndex < outlineEdges && !wall.shared && (shopWalls.size
        ? shopWalls.has(wallIndex)
        : wallTakesShopfront(
          { width: wall.width, hasDoor: wall.door !== undefined },
          unit(`shop-wall:${wallIndex}`),
        )) ? shopfront : null,
      wallColor: resolved.profile.wallColor,
      unit,
    });
    wall.finish = fitFinish(base.finish, wall, wall.ornament);
  });

  // Balconies are off unless asked for: stood out of every period block at once, they read
  // as shelving bolted to the street rather than as balconies.
  if (context?.balconies) walls.forEach((wall, wallIndex) => {
    const record = resolveBalconies({
      style: ornamentStyle,
      wall,
      wallIndex,
      storeyGrid: storeys !== null,
      unit,
      // A balcony that would stand into the next building, or into a wing of this one
      // across a notch, is left off.
      clearAhead: (centerX, depth) => {
        const { start } = wallEnds(wall);
        return !isInsideAnyBuilding(
          start.x + Math.cos(wall.yaw) * centerX + wall.outwardX * depth,
          start.z + Math.sin(wall.yaw) * centerX + wall.outwardZ * depth,
          context.buildings,
        );
      },
    });
    if (record) wall.balconies = record;
  });

  const litWall = litWindowFor(building.id, walls);
  if (litWall) walls[litWall.wallIndex].litWindow = litWall.column;

  for (const wall of walls) {
    if (!wall.door || !wall.ornament) continue;
    const shopDoor = wall.door.style.kind === 'shopfront';
    if (context) {
      const steps = resolveStoopSteps({
        style: ornamentStyle,
        doorKind: wall.door.style.kind,
        shopfront: wall.ornament.shopfront !== undefined,
        unit,
      });
      // A shop door is at grade. So is a flats' door beside it where the step would lift
      // its head into the shop's band: a low storey slims the band down to just over an
      // at-grade door (SHOPFRONT_METRICS.fasciaFloor).
      const atGrade = shopDoor || (wall.ornament.shopfront !== undefined
        && wall.door.bottom + steps * STOOP_RISER + wall.door.height
          > shopfrontLevels(wall.ornament.groundTop).fasciaBottom - DOOR_BAND_CLEARANCE);
      const doorstepInput = {
        wall,
        door: wall.door,
        building,
        allBuildings: context.buildings,
        water: context.water,
        carriageways: context.carriageways,
        ...(atGrade ? { kind: 'landing' as const } : {}),
        ...(riseAt ? { footAt: riseAt } : {}),
      };
      const along = wall.door.centerX - wall.width / 2;
      const riseAtDoor = riseAt
        ? riseAt(wall.centerX + Math.cos(wall.yaw) * along, wall.centerZ + Math.sin(wall.yaw) * along)
        : 0;
      // A stoop that runs into a neighbour, the water or the street falls back to a
      // parallel dog-leg flight (on downhill slopes), then a shorter straight flight, then
      // a single step before giving up on a step at all.
      let resolvedStep = resolveDoorstep({ ...doorstepInput, steps });
      const straightShort = resolvedStep !== null
        && riseAt !== undefined
        && riseAtDoor < -STOOP_RISER
        && (resolvedStep.foot ?? 0) + resolvedStep.height < -STOOP_RISER;
      if ((!resolvedStep && riseAt && riseAtDoor < -STOOP_RISER) || straightShort) {
        const dogLeg = resolveDogLegDoorstep({ ...doorstepInput, steps });
        if (dogLeg && (!resolvedStep || (dogLeg.foot ?? 0) + dogLeg.height > (resolvedStep.foot ?? 0) + resolvedStep.height + 0.05)) {
          resolvedStep = dogLeg;
        }
      }
      wall.doorstep = (resolvedStep
        ?? (riseAt ? resolveDoorstep({ ...doorstepInput, steps, maxSteps: MAX_STOOP_STEPS / 2 }) : null)
        ?? (steps > 1 || riseAt ? resolveDoorstep({ ...doorstepInput, steps: 1, maxSteps: 1 }) : null)) ?? undefined;
      const foot = wall.doorstep?.foot ?? 0;
      // The door stands on its step rather than behind it: a stoop of three risers in
      // front of a door at grade hid the bottom half metre of the door. On a slope the
      // step stands on the ground, and the door on top of it: lifted to the hill on the
      // uphill side, on the stair's top downhill.
      let bottom = wall.door.bottom;
      if (wall.doorstep && (wall.doorstep.kind === 'step' || wall.doorstep.kind === 'stair')) {
        bottom = DEFAULT_DOOR_BOTTOM + foot + wall.doorstep.height;
      } else if (riseAt) {
        const rise = wall.doorstep ? foot : riseAtDoor;
        // When every step/stair attempt failed on a downhill wall, lower the door flush to
        // street grade instead of clamping at 0 (which left it stranded in mid-air).
        bottom = DEFAULT_DOOR_BOTTOM + (wall.doorstep ? Math.max(0, rise) : rise);
      }
      if (riseAt) {
        // Within the drawn wall: it reaches WALL_BASE_SINK under the base, and the door's
        // head stays under the eaves.
        bottom = Math.max(0.3 - WALL_BASE_SINK, Math.min(bottom, wall.height - wall.door.height - 0.3));
      }
      if (bottom !== wall.door.bottom) wall.door = { ...wall.door, bottom };
    }
    wall.doorOrnament = resolveDoorOrnament({
      style: ornamentStyle,
      wall,
      ornament: wall.ornament,
      door: wall.door,
      unit,
    });
  }

  // What stands out over the pavement — a door's canopy, a shop's awnings — is kept off
  // the street as a stoop is: overhead, but under the bus's roof.
  const streets = context?.carriageways;
  const clearOf = (wall: TerminalVelocityFacadeWall): FrontageClear | undefined => (streets
    ? (centerX, width, depth) => !streets.reaches(frontageStrip(wall, centerX, width, depth))
    : undefined);
  for (let wallIndex = 0; wallIndex < walls.length; wallIndex += 1) {
    const wall = walls[wallIndex];
    const clear = clearOf(wall);
    if (wall.door && wall.doorOrnament?.canopyY !== undefined) {
      const ornament = wall.doorOrnament;
      const stoop = wall.doorstep?.depth ?? 0;
      const width = Math.min(wall.door.width + 0.9, wall.width - 0.1);
      const depth = [Math.max(CANOPY_MIN_DEPTH, stoop), Math.max(CANOPY_SHALLOW_DEPTH, stoop)]
        .find((candidate) => !clear || clear(wall.door!.centerX, width, candidate));
      wall.doorOrnament = depth === undefined
        ? { bits: ornament.bits }
        : { ...ornament, canopyDepth: depth };
    }
    const awnings = resolveAwnings(building.id, wall, clear);
    if (awnings.length) wall.awnings = awnings;
    const streetArt = resolveStreetArt(building.id, wallIndex, wall);
    if (streetArt) wall.streetArt = streetArt;
  }
  return { id: building.id, centerX: footprint.center.x, centerZ: footprint.center.z, walls, doorOutcome };
}

/**
 * Share of buildings with a window lit, and then only one, in the top storey. The city is
 * a deserted one: a window grid lit at random read as an office block left on, on every
 * house in the street, which is the opposite of the mood. One lamp high up in one house
 * in ten is somebody still awake.
 */
export const LIT_WINDOW_BUILDING_SHARE = 0.1;

/** Which wall and column of a building carries its one lit window, or null for the nine
 * in ten that are dark. Stable per building id, so a rebuild never moves the light. */
export function litWindowFor(
  buildingId: string,
  walls: readonly Pick<TerminalVelocityFacadeWall, 'shared' | 'layout'>[],
): { wallIndex: number; column: number } | null {
  if (ornamentUnit(`${buildingId}:lit-window`) >= LIT_WINDOW_BUILDING_SHARE) return null;
  const candidates = walls.flatMap((wall, wallIndex) => (
    !wall.shared && wall.layout.rows > 0 && wall.layout.columns > 0 ? [wallIndex] : []
  ));
  if (!candidates.length) return null;
  const wallIndex = candidates[Math.min(candidates.length - 1, Math.floor(ornamentUnit(`${buildingId}:lit-wall`) * candidates.length))];
  const columns = walls[wallIndex].layout.columns;
  return { wallIndex, column: Math.min(columns - 1, Math.floor(ornamentUnit(`${buildingId}:lit-column`) * columns)) };
}

/** A door canopy covers its doorstep and stands out a metre at least. */
const CANOPY_MIN_DEPTH = 1;
/** Cut back to this where a full one would reach over the carriageway, and left off
 * where even this would. */
const CANOPY_SHALLOW_DEPTH = 0.6;

/** Wall kept between a door's head and the shop band over it. */
const DOOR_BAND_CLEARANCE = 0.04;

/** What a shop's own door reads as to resolveDoorStyle: a glazed shop door. */
const SHOP_ENTRANCE_TAGS: Readonly<Record<string, unknown>> = { entrance: 'shop' };

/** Wall index to the first shop facing it, for the walls in view nearest each shop. */
function assignShopWalls(
  walls: readonly DoorWall[],
  shops: readonly LocalPoint[],
  riseAt: ((x: number, z: number) => number) | undefined,
  building: WorldBuilding,
  buildings: WorldBuilding[] | undefined,
): Map<number, LocalPoint> {
  const assigned = new Map<number, LocalPoint>();
  for (const shop of shops) {
    let best = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    walls.forEach((wall, wallIndex) => {
      if (wall.shared) return;
      const dist = Math.sqrt(pointSegmentDistanceSquared(shop.x, shop.z, wall.start, wall.end));
      let penalty = 0;
      const along = Math.max(0, Math.min(wall.width,
        ((shop.x - wall.start.x) * (wall.end.x - wall.start.x) + (shop.z - wall.start.z) * (wall.end.z - wall.start.z)) / wall.width));
      const t = wall.width > 0 ? along / wall.width : 0.5;
      const px = wall.start.x + (wall.end.x - wall.start.x) * t;
      const pz = wall.start.z + (wall.end.z - wall.start.z) * t;
      if (!doorClearOutside(px, pz, wall.outwardX, wall.outwardZ, building, buildings)) penalty += 1_000;
      if (riseAt) {
        const rise = riseAt(px, pz);
        const maxUphill = Math.max(0, wall.height - DEFAULT_DOOR_HEIGHT - 0.3);
        if (rise > maxUphill) penalty += 500 + (rise - maxUphill) * 50;
        else if (-rise > MAX_DOG_LEG_DROP) penalty += 200 + (-rise - MAX_DOG_LEG_DROP) * 20;
        else if (Math.abs(rise) > 1.0) penalty += (Math.abs(rise) - 1.0) * 2;
      }
      const score = dist + penalty;
      if (score < bestScore) {
        best = wallIndex;
        bestScore = score;
      }
    });
    if (best >= 0 && !assigned.has(best)) assigned.set(best, shop);
  }
  return assigned;
}

/** Where along the wall a shop's door stands: across from the shop, kept off the
 * wall's ends. Null on a wall with no room for a door. */
function shopDoorCenter(wall: DoorWall, shop: LocalPoint): number | null {
  if (wall.height < DEFAULT_DOOR_BOTTOM + DEFAULT_DOOR_HEIGHT + 0.3) return null;
  const along = ((shop.x - wall.start.x) * (wall.end.x - wall.start.x) + (shop.z - wall.start.z) * (wall.end.z - wall.start.z)) / wall.width;
  return snapDoorCenter(along, wall.width, wall.sidePadding);
}

function wallEnds(wall: TerminalVelocityFacadeWall): { start: LocalPoint; end: LocalPoint } {
  const halfX = Math.cos(wall.yaw) * wall.width / 2;
  const halfZ = Math.sin(wall.yaw) * wall.width / 2;
  return {
    start: { x: wall.centerX - halfX, z: wall.centerZ - halfZ },
    end: { x: wall.centerX + halfX, z: wall.centerZ + halfZ },
  };
}

function buildingAreaKind(building: WorldBuilding): FacadeAreaKind {
  const propertyDetails = Object.entries(building.properties)
    .map(([key, value]) => `${key}=${String(value)}`);
  return classifyFacadeArea(String(building.properties.name ?? ''), propertyDetails);
}

/** The facade look of a building before any wall geometry: family, variant, colours. */
function resolveBuildingFacadeProfile(
  building: WorldBuilding,
  areaKind: FacadeAreaKind = buildingAreaKind(building),
  mappedShop = false,
): ResolvedFacadeProfile {
  const corner = building.rings[0]?.[0];
  const resolved = resolveFacadeProfile({
    ...building.properties,
    ...(mappedShop ? { shop: 'yes' } : {}),
    ...(building.appearance ?? {}),
    'building:colour': building.appearance?.wallColor ?? building.properties['building:colour'],
    height: building.height,
  }, {
    identity: building.id,
    areaId: 'nacka-world',
    areaKind,
    colorScheme: 'stockholm-dusk',
    quarter: corner && quarterUnit(corner.x, corner.z),
  });
  if (!building.partOf) return resolved;
  return { ...resolved, profile: { ...resolved.profile, wallColor: resolveBuildingWallColor({ ...building.partOf, rings: [] }) } };
}

/**
 * The colour a building's facade walls are painted, for every other representation of
 * the same walls — the plain box past the facade radius, a pitched roof's gable ends.
 * Resolved from the same inputs as buildFacadeRecord, so a building crossing the facade
 * radius keeps its colour instead of jumping to an unrelated one.
 */
export function resolveBuildingWallColor(building: WorldBuilding): string {
  return resolveBuildingFacadeProfile(building).profile.wallColor;
}

function normalizeFootprint(ring: LocalPoint[] | undefined): LocalPoint[] | null {
  if (!ring || ring.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.z))) {
    return null;
  }
  const points = [...ring];
  const first = points[0];
  const last = points.at(-1);
  if (points.length > 1 && first.x === last?.x && first.z === last.z) points.pop();
  return points.length >= 3 ? points : null;
}

function extractEdges(points: LocalPoint[]): FootprintEdge[] | null {
  const edges = points.map((start, index) => {
    const end = points[(index + 1) % points.length];
    return { start, end, width: Math.hypot(end.x - start.x, end.z - start.z) };
  });
  return edges.some(edge => !Number.isFinite(edge.width) || edge.width === 0) ? null : edges;
}

/** The walls round a building's yards, wound the other way from its outline, so that their
 * outward side is the yard. */
function courtyardEdges(building: WorldBuilding): FootprintEdge[] {
  return courtyardsOf(building).flatMap((ring) => {
    const raw = normalizeFootprint(ring);
    const described = raw && describeFootprint(raw);
    if (!raw || !described) return [];
    return extractEdges(orientFootprint(raw, described.winding > 0 ? -1 : 1)) ?? [];
  });
}

function describeFootprint(points: LocalPoint[]): { center: LocalPoint; winding: 1 | -1 } | null {
  let twiceArea = 0;
  let absoluteCrossSum = 0;
  let weightedX = 0;
  let weightedZ = 0;

  for (let index = 0; index < points.length; index += 1) {
    const point = points[index];
    const next = points[(index + 1) % points.length];
    const cross = point.x * next.z - next.x * point.z;
    twiceArea += cross;
    absoluteCrossSum += Math.abs(cross);
    weightedX += (point.x + next.x) * cross;
    weightedZ += (point.z + next.z) * cross;
  }

  const degenerateThreshold = Number.EPSILON * Math.max(1, absoluteCrossSum);
  if (Math.abs(twiceArea) <= degenerateThreshold) return null;

  const center = {
    x: weightedX / (3 * twiceArea),
    z: weightedZ / (3 * twiceArea),
  };
  return Number.isFinite(center.x) && Number.isFinite(center.z)
    ? { center, winding: twiceArea > 0 ? 1 : -1 }
    : null;
}

function createWall(
  edge: FootprintEdge,
  edgeIndex: number,
  building: WorldBuilding,
  resolved: ReturnType<typeof resolveFacadeProfile>,
  layout: FacadeLayout,
  baseY: number,
): TerminalVelocityFacadeWall {
  const dx = edge.end.x - edge.start.x;
  const dz = edge.end.z - edge.start.z;
  const edgeCenter = { x: (edge.start.x + edge.end.x) / 2, z: (edge.start.z + edge.end.z) / 2 };
  const outward = outwardNormal(dx / edge.width, dz / edge.width);
  return {
    centerX: edgeCenter.x,
    centerY: baseY + building.height / 2,
    centerZ: edgeCenter.z,
    width: edge.width,
    height: building.height,
    yaw: Math.atan2(dz, dx),
    outwardX: outward.x,
    outwardZ: outward.z,
    profileKey: resolved.profileKey,
    family: resolved.family,
    variant: resolved.variant,
    profile: resolved.profile,
    layout,
    seed: stableSeed(`${building.id}:${edgeIndex}`),
  };
}

/**
 * Reorders a footprint so its edges are always traversed in the same rotational
 * direction (negative signed area in this x/z frame), keeping the first vertex fixed
 * so the result stays deterministic for a given ring.
 *
 * Source polygons arrive in both windings, and the renderer builds each wall's instance
 * matrix as (edge direction, up, outward normal). For one winding that basis is
 * right-handed and for the other it is mirrored — a negative determinant, which flips
 * the drawn triangle winding. An InstancedMesh cannot compensate for that per instance
 * (Three only checks the mesh's own world matrix), so with mixed windings roughly half
 * the city's walls, doorsteps and awnings face inward. That was survivable only while
 * facades rendered DoubleSide, which paid for both faces of every wall and painted the
 * window grid on the inside as well. Canonicalizing the winding here is what lets those
 * materials cull to their outward face alone.
 */
function orientFootprint(points: LocalPoint[], winding: 1 | -1): LocalPoint[] {
  return winding > 0 ? [points[0], ...points.slice(1).reverse()] : points;
}

/** Outward normal of an edge of a canonically-wound footprint (see orientFootprint) —
 * the edge direction turned a quarter turn away from the polygon's interior. */
function outwardNormal(directionX: number, directionZ: number): LocalPoint {
  return { x: cleanZero(-directionZ), z: cleanZero(directionX) };
}

/**
 * For each edge of a canonically wound footprint, whether its start and end corners are
 * outside corners sharp enough to dress. Inside corners (the notch of an L) never are: a
 * quoin there would be painted into the re-entrant angle, where no mason puts one.
 */
function dressedCorners(edges: FootprintEdge[]): Array<{ start: boolean; end: boolean }> {
  const direction = (edge: FootprintEdge) => ({
    x: (edge.end.x - edge.start.x) / edge.width,
    z: (edge.end.z - edge.start.z) / edge.width,
  });
  const directions = edges.map(direction);
  // Canonical winding has negative signed area (see orientFootprint), so turning round
  // an outside corner is a negative cross product.
  const outsideCorner = (incoming: LocalPoint, outgoing: LocalPoint) => {
    const cross = incoming.x * outgoing.z - incoming.z * outgoing.x;
    const dot = incoming.x * outgoing.x + incoming.z * outgoing.z;
    return Math.atan2(-cross, dot) >= DRESSED_CORNER_TURN;
  };
  return directions.map((current, index) => ({
    start: outsideCorner(directions[(index - 1 + directions.length) % directions.length], current),
    end: outsideCorner(current, directions[(index + 1) % directions.length]),
  }));
}

function toDoorCandidate(wall: DoorWall): DoorWallCandidate {
  return {
    startX: wall.start.x,
    startY: wall.start.z,
    endX: wall.end.x,
    endY: wall.end.z,
    width: wall.width,
    height: wall.height,
    // A party wall's door would open into the neighbour: no entrance maps to it and the
    // fallback passes it over.
    minHeight: wall.shared ? wall.height : 0,
    sidePadding: wall.sidePadding,
  };
}

function stableSeed(value: string): number {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0) / 4_294_967_296;
}

function cleanZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}
