/**
 * The one `RoadElevationProfile` builder: sampled per-road heights derived from
 * normalized `structure`/`layer` semantics, crossing resolution, and terrain
 * clearance, with slope-limited approach ramps. Rendering (`threeWorld.ts`) and
 * physics (`terminalVelocityRuntime.tsx`'s ground-height callback) both read the same profile
 * instead of keeping independent copies — see backlog item 8.
 *
 * `layer` is ordering evidence, not a height in meters (backlog item 8's own framing):
 * it only ever decides *which* of two crossing roads is resolved above the other. The
 * actual clearance in meters is a constant this module owns (`CROSSING_VERTICAL_CLEARANCE`),
 * applied on top of whichever baseline (terrain-cleared) height the lower road already has.
 */
import { roadRibbonFrames, extendRoadEndpoints, ribbonQuadCut, roadEndpointExtension } from './roadRibbon';
import { createSpatialGrid, createSpatialGridJob, type SpatialGrid } from '@/world/spatialGrid';
import {
  buildTerrainIndex,
  terrainBreaksAmong,
  terrainEnvelopeHeightAmong,
  terrainIndexCandidatesInBox,
  terrainReliefAtIndexed,
  terrainReliefAtXZIndexed,
  terrainReliefEnvelopeAtXZIndexed,
  settleTerrainInBox,
  type TerrainClearance,
  type TerrainIndex,
} from '@/world/terrain/terrain';
import type { ElevationSampler } from '@/world/terrain/elevation';
import { roadDatum, structureDatumsJob } from './roadDatum';
import { DECK_CURVE_REACH, deckBends, roundDeckBends, roundJoint } from './deckCurves';
import { levelMergingRoadsJob } from './mergeLevels';
import { levelPairedApproachesJob } from './pairedApproaches';
import { levelLandingsJob, levelStreetMouthsJob } from './streetMouths';
import { layDeckFootwaysJob } from './deckFootways';
import { fairDeck, fairDeckChain, reshapeAsOne, followCarriageway, reattachEnd } from './deckFairing';
import { getRoadFamily, PIER_KIND } from './roadStyle';
import { runsBesideCarriageway } from './sidewalkWays';
import type { LocalPoint, RoadStructure, WorldRoad } from '@/world/types';
import { lowerOverliftedRoadsJob } from './overliftedRoads';
import { joinLooseEndsJob } from './joinedEnds';
import { markOver, nearestAlong, stayDownBetween, townBridges, TOWN_CLEARANCE, TOWN_LOWEST_BED, TRACK_IN_STREET } from './townBridges';
import { hypot2 } from '@/world/hypot';

interface RoadStructureInfo {
  structure: RoadStructure;
  layer: number;
}

/** Bridge outranks ground/ford, which outrank tunnel — a bridge is always drawn above
 * whatever it crosses, a tunnel always below, and plain roads sort by `layer` only when
 * they tie on structure. */
const STRUCTURE_RANK: Record<RoadStructure, number> = { tunnel: 0, ground: 1, ford: 1, bridge: 2 };

/**
 * Reads a road's normalized `structure`/`layer` off its own typed fields — the
 * provider boundary (see `maplibreProvider.ts`) is what turns raw `brunnel`/`bridge`/
 * `tunnel`/`layer` tags into these two fields, once, so every consumer downstream reads
 * the same explicit state rather than re-parsing tags.
 */
export function structureInfo(road: Pick<WorldRoad, 'structure' | 'layer'>): RoadStructureInfo {
  return { structure: road.structure ?? 'ground', layer: Number.isFinite(road.layer) ? (road.layer as number) : 0 };
}

/**
 * Normalizes a raw OSM/vector-tile property bag into `{ structure, layer }` — the
 * minimal slice of backlog item 5's OSM semantic model this item actually depends on.
 * `brunnel` (OpenMapTiles' own bridge/tunnel/ford enum) wins when present; otherwise
 * falls back to boolean `bridge`/`tunnel`/`ford` tags. Unknown/missing tags default to
 * `'ground'` at `layer` 0 — a conservative default, never a guessed structure.
 */
export function normalizeRoadStructure(properties: Record<string, unknown> | undefined): RoadStructureInfo {
  const props = properties ?? {};
  const layerRaw = Number(props.layer);
  const layer = Number.isFinite(layerRaw) ? layerRaw : 0;
  const brunnel = String(props.brunnel ?? '').toLowerCase();
  if (brunnel === 'bridge' || String(props.bridge ?? '').toLowerCase() === 'yes') return { structure: 'bridge', layer };
  if (brunnel === 'tunnel' || String(props.tunnel ?? '').toLowerCase() === 'yes') return { structure: 'tunnel', layer };
  if (brunnel === 'ford' || String(props.ford ?? '').toLowerCase() === 'yes') return { structure: 'ford', layer };
  return { structure: 'ground', layer };
}

export interface RoadCrossing {
  roadId: string;
  otherRoadId: string;
  point: LocalPoint;
  /** Distance in meters along `roadId` from its first point to the crossing. */
  distanceAlong: number;
  /** Distance in meters along `otherRoadId`. */
  otherDistanceAlong: number;
  /** Which side resolves above the other, or 'unresolved' when structure and layer both
   * tie — surfaced for debug inspection rather than silently guessed. */
  resolution: 'road' | 'other' | 'unresolved';
}

function cumulativeDistances(points: LocalPoint[]): number[] {
  const out = [0];
  for (let index = 1; index < points.length; index += 1) {
    out.push(out[index - 1] + hypot2(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
  }
  return out;
}

/** Standard parametric segment/segment intersection; null when parallel or the
 * crossing falls outside either segment's own span. */
function segmentIntersection(
  a: LocalPoint, b: LocalPoint, c: LocalPoint, d: LocalPoint,
): { x: number; z: number; t: number; u: number } | null {
  const rx = b.x - a.x, rz = b.z - a.z;
  const sx = d.x - c.x, sz = d.z - c.z;
  const denom = rx * sz - rz * sx;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * sz - (c.z - a.z) * sx) / denom;
  const u = ((c.x - a.x) * rz - (c.z - a.z) * rx) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + t * rx, z: a.z + t * rz, t, u };
}

/**
 * Resolves which side of a crossing sits above the other, given each side's own
 * normalized structure/layer. Structure decides first (bridge > ground/ford > tunnel);
 * `layer` only breaks a tie between two roads of the same structure rank. Both tying
 * (e.g. two plain roads on the same layer that happen to cross) is `'unresolved'` — not
 * a conflict this module has evidence to resolve, and not something it guesses.
 */
export function resolveCrossing(road: RoadStructureInfo, other: RoadStructureInfo): 'road' | 'other' | 'unresolved' {
  const rankRoad = STRUCTURE_RANK[road.structure];
  const rankOther = STRUCTURE_RANK[other.structure];
  if (rankRoad !== rankOther) return rankRoad > rankOther ? 'road' : 'other';
  if (road.layer !== other.layer) return road.layer > other.layer ? 'road' : 'other';
  return 'unresolved';
}

interface RoadBounds { minX: number; maxX: number; minZ: number; maxZ: number }

/**
 * How near either way's end two ways that touch are meeting there, not crossing.
 *
 * A way that ends on another (a quay street at the foot of a canal bridge, a tram track
 * onto its bridge, stairs up to a deck) is a junction, and the segment test finds it all
 * the same: the end lies on the other's line. Taken as a crossing, the bridge was lifted
 * the full clearance over the street that joins it, and every way at its foot ramped up
 * to meet it. Central Amsterdam's canal bridges, 5 to 23 m long, all stood 5 m up, and
 * 1,002 of its ground ways were humped more than 3 m over them; Venice's 242. A way that
 * really passes under another crosses it somewhere along both.
 */
const CROSSING_END_TOUCH = 0.5;

function isAtEnd(distanceAlong: number, length: number): boolean {
  return distanceAlong <= CROSSING_END_TOUCH || distanceAlong >= length - CROSSING_END_TOUCH;
}

function boundsOf(points: LocalPoint[]): RoadBounds {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.z < minZ) minZ = point.z;
    if (point.z > maxZ) maxZ = point.z;
  }
  return { minX, maxX, minZ, maxZ };
}

function boundsOverlap(a: RoadBounds, b: RoadBounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}

function crossingsBetween(
  roadA: WorldRoad, infoA: RoadStructureInfo, distA: number[],
  roadB: WorldRoad, infoB: RoadStructureInfo, distB: number[],
): RoadCrossing[] {
  const out: RoadCrossing[] = [];
  const lengthA = distA[distA.length - 1] ?? 0;
  const lengthB = distB[distB.length - 1] ?? 0;
  for (let ai = 0; ai < roadA.points.length - 1; ai += 1) {
    for (let bi = 0; bi < roadB.points.length - 1; bi += 1) {
      const hit = segmentIntersection(roadA.points[ai], roadA.points[ai + 1], roadB.points[bi], roadB.points[bi + 1]);
      if (!hit) continue;
      const point = { x: hit.x, z: hit.z };
      const distanceAlongA = distA[ai] + hit.t * (distA[ai + 1] - distA[ai]);
      const distanceAlongB = distB[bi] + hit.u * (distB[bi + 1] - distB[bi]);
      if (isAtEnd(distanceAlongA, lengthA) || isAtEnd(distanceAlongB, lengthB)) continue;
      const resolution = resolveCrossing(infoA, infoB);
      out.push({ roadId: roadA.id, otherRoadId: roadB.id, point, distanceAlong: distanceAlongA, otherDistanceAlong: distanceAlongB, resolution });
      out.push({
        roadId: roadB.id, otherRoadId: roadA.id, point, distanceAlong: distanceAlongB, otherDistanceAlong: distanceAlongA,
        resolution: resolution === 'road' ? 'other' : resolution === 'other' ? 'road' : 'unresolved',
      });
    }
  }
  return out;
}

/**
 * Side of one cell in the crossing search's grid, in meters. A z14 tile is roughly 1.2 km
 * across and the roads inside it are a few hundred meters long at most, so a
 * quarter-kilometre cell puts almost every road in one or two cells while keeping the
 * number of cells over a 2.8 km fetch in the hundreds rather than the thousands.
 */
const CROSSING_GRID_CELL_METERS = 250;

/**
 * Finds every crossing between two *different* roads where at least one side carries
 * grade-separation evidence (a non-`'ground'` structure, or a non-zero `layer`). An
 * ordinary at-grade intersection — two plain roads, both layer 0 — is never searched
 * for: it has no ordering evidence at all, and every normal street junction in the
 * world is one of these, so treating them as candidate crossings would cost an O(n^2)
 * pair enumeration for nothing. Only pairs with at least one "special" road (bridge,
 * tunnel, ford, or non-zero layer) are considered at all.
 *
 * "Proportional to the bridges, not to the whole road count" was the intent, but pairing
 * every special road against every *other* road is still a product, and a real snapshot
 * is not sparse in bridges: Nacka's own opening fetch has 646 special roads out of
 * 10 840, which is seven million pairs — each of which built a two-id string and inserted
 * it into a Set *before* the bounding-box reject ever ran. That was ~23 seconds of
 * unyielded main-thread work, and the larger half of the game freezing on "Assembling
 * streets, water and rooftops".
 *
 * So candidates now come out of a uniform grid over road bounding boxes: a special road
 * only ever meets roads filed in the cells its own box covers. The result is identical,
 * order included — the outer loop is still `special` in input order, candidates are still
 * visited in ascending input index, and a special/special pair is still handled once from
 * the earlier road's side, which is exactly what the old first-come pair set worked out
 * to.
 *
 * A pair that *does* carry evidence but where `resolveCrossing` still can't decide which
 * side is above (e.g. two bridges crossing on the same layer) is still returned, with
 * `resolution: 'unresolved'` — that's the case backlog item 8 calls out for debug
 * inspection rather than a guess.
 */
export function findRoadCrossings(roads: WorldRoad[]): RoadCrossing[] {
  const job = crossingsFromIndexJob(indexRoads(roads));
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Road pairs tested between yields. A rail line kilometres long is filed in every cell it
 * spans and paired with every road in them: run whole, the search was a slice of 165 ms in
 * a central build. */
const CROSSING_PAIRS_PER_SLICE = 2_000;

/**
 * A way on a lower layer with no tunnel tag: not drawn (surfaceVisibility.ts), and no
 * evidence of where under the ground it runs. Mostly a station's passages, mapped below
 * the street without `indoor` or `tunnel`. A crossing with one asks nothing of either side:
 * a street crossing it rose the crossing clearance over a passage nobody sees (59 such on
 * the shipped tiles), and passages stacked under central Sydney lifted each other and the
 * stairs down to them 9.9 m into the air. Dug instead, as a tunnel loser is, the dig would
 * carry out through the stairs and entrances leading down to it on the flat world.
 */
function isHiddenGround(info: RoadStructureInfo): boolean {
  return info.structure !== 'bridge' && info.structure !== 'tunnel' && info.layer < 0;
}

/** Whether a road carries any grade-separation evidence at all — a non-`'ground'`
 * structure, or a non-zero `layer`. A plain road on layer 0 crossing another plain road
 * on layer 0 is an ordinary junction with nothing to resolve, which is what makes the
 * crossing search proportional to the bridges rather than to the whole road count. */
function hasSeparationEvidence(info: RoadStructureInfo): boolean {
  return info.structure !== 'ground' || info.layer !== 0;
}

/**
 * The per-road derived data both searches over a road set need — cumulative distances,
 * normalized structure, bounding boxes, and the grid that turns "which roads are near
 * this one" into a bounded lookup. Built once per `buildRoadElevationProfiles` call and
 * shared by the crossing search and the shared-node junction lookup, rather than each
 * walking every road's points again.
 */
interface RoadIndex {
  roads: WorldRoad[];
  distances: number[][];
  infos: RoadStructureInfo[];
  bounds: RoadBounds[];
  grid: SpatialGrid<number>;
}

function indexRoads(roads: WorldRoad[]): RoadIndex {
  const distances: number[][] = new Array(roads.length);
  const infos: RoadStructureInfo[] = new Array(roads.length);
  const bounds: RoadBounds[] = new Array(roads.length);
  for (let index = 0; index < roads.length; index += 1) {
    const road = roads[index];
    distances[index] = cumulativeDistances(road.points);
    infos[index] = structureInfo(road);
    bounds[index] = boundsOf(road.points);
  }
  // Candidate lookup by area: a special road only ever meets roads filed in the cells its
  // own bounding box covers. Indices rather than roads, so the crossing list can be kept
  // in input order without sorting by id.
  const grid = createSpatialGrid(
    bounds.map((_, index) => index),
    (index) => (Number.isFinite(bounds[index].minX) ? bounds[index] : null),
    { cellMeters: CROSSING_GRID_CELL_METERS },
  );
  return { roads, distances, infos, bounds, grid };
}

function* crossingsFromIndexJob({ roads, distances, infos, bounds, grid }: RoadIndex): Generator<void, RoadCrossing[], void> {
  const crossings: RoadCrossing[] = [];
  let pairs = 0;

  // "No separation evidence at all" is the only case worth skipping outright (see
  // hasSeparationEvidence). Anything else — including two same-layer bridges, which do
  // carry evidence, just not enough to resolve which is above — is worth searching so
  // resolveCrossing's own 'unresolved' outcome has a chance to surface.
  const special: number[] = [];
  for (let index = 0; index < roads.length; index += 1) {
    if (hasSeparationEvidence(infos[index])) special.push(index);
  }
  if (!special.length) return crossings;

  // Stamp-marking instead of a fresh Set per special road: a road filed in four cells
  // would otherwise be considered four times over, and allocating and clearing a Set for
  // every bridge costs more than the search it guards. -1 can never be a road index, so
  // the array needs no reset between roads.
  const consideredBy = new Int32Array(roads.length).fill(-1);
  const candidates: number[] = [];

  for (const indexA of special) {
    const boundsA = bounds[indexA];
    if (!Number.isFinite(boundsA.minX)) continue;
    candidates.length = 0;
    grid.forEachNear(boundsA, (indexB) => {
      if (consideredBy[indexB] === indexA) return;
      consideredBy[indexB] = indexA;
      candidates.push(indexB);
    });
    // Input order, so the crossing list comes out exactly as the unindexed search's did.
    candidates.sort((a, b) => a - b);

    const roadA = roads[indexA];
    const infoA = infos[indexA];
    for (const indexB of candidates) {
      if (indexA === indexB) continue;
      pairs += 1;
      if (pairs > CROSSING_PAIRS_PER_SLICE) {
        pairs = 0;
        yield;
      }
      // A special/special pair is reachable from both sides: take it from the earlier
      // road only, which is what the old first-come pair set amounted to.
      if (indexB < indexA && hasSeparationEvidence(infos[indexB])) continue;
      if (!boundsOverlap(boundsA, bounds[indexB])) continue;
      crossings.push(...crossingsBetween(
        roadA, infoA, distances[indexA],
        roads[indexB], infos[indexB], distances[indexB],
      ));
    }
  }
  return crossings;
}

/**
 * Crossings, both ways round, of two plain carriageways on the ground where one of them comes
 * within COVER_SEARCH_REACH of a way `isTunnel` names: the ways a tunnel's dig can be carried
 * out into and the streets over them. Only near a tunnel, as two plain ways are never asked
 * about anywhere else (crossingsFromIndexJob).
 */
function* plainCrossingsNearJob(
  { roads, distances, infos, bounds, grid }: RoadIndex,
  isTunnel: (road: WorldRoad) => boolean,
  isCarriageway: (road: WorldRoad) => boolean,
): Generator<void, RoadCrossing[], void> {
  const crossings: RoadCrossing[] = [];
  const plain = (index: number) => infos[index].structure === 'ground' && infos[index].layer === 0
    && Number.isFinite(bounds[index].minX) && isCarriageway(roads[index]);
  const near = new Uint8Array(roads.length);
  for (let index = 0; index < roads.length; index += 1) {
    if (!isTunnel(roads[index]) || !Number.isFinite(bounds[index].minX)) continue;
    const box = bounds[index];
    const reach = {
      minX: box.minX - COVER_SEARCH_REACH, maxX: box.maxX + COVER_SEARCH_REACH,
      minZ: box.minZ - COVER_SEARCH_REACH, maxZ: box.maxZ + COVER_SEARCH_REACH,
    };
    grid.forEachNear(reach, (other) => {
      if (plain(other) && boundsOverlap(reach, bounds[other])) near[other] = 1;
    });
  }
  const consideredBy = new Int32Array(roads.length).fill(-1);
  const candidates: number[] = [];
  /** Segment pairs tested since the last yield: a pair of long ways is hundreds of tests, a
   * pair of cul-de-sacs one, so counted by pairs a slice ran to 6 ms round Skvaltan. */
  let tests = 0;
  for (let indexA = 0; indexA < roads.length; indexA += 1) {
    if (!near[indexA]) continue;
    candidates.length = 0;
    grid.forEachNear(bounds[indexA], (indexB) => {
      if (indexB === indexA || consideredBy[indexB] === indexA || !plain(indexB)) return;
      consideredBy[indexB] = indexA;
      // A pair of two near ways is taken once, from the earlier.
      if (near[indexB] && indexB < indexA) return;
      if (boundsOverlap(bounds[indexA], bounds[indexB])) candidates.push(indexB);
    });
    for (const indexB of candidates) {
      tests += (roads[indexA].points.length - 1) * (roads[indexB].points.length - 1);
      crossings.push(...crossingsBetween(roads[indexA], infos[indexA], distances[indexA], roads[indexB], infos[indexB], distances[indexB]));
      if (tests > COVER_TESTS_PER_SLICE) {
        tests = 0;
        yield;
      }
    }
  }
  return crossings;
}

export interface RoadElevationSample {
  distanceAlong: number;
  point: LocalPoint;
  height: number;
  /**
   * The road's own at-grade height here — its class base, or just clear of the terrain it
   * crosses — so `height - grade` is how far grade separation actually lifted it. Absent
   * on a hand-built profile, where the caller's class base stands in for it.
   *
   * Measuring lift from the class base alone counted a road following the bank of a wood
   * as standing a metre in the air: it grew a deck slab and lost the dissolve at its tips.
   */
  grade?: number;
  /**
   * How much higher the road's `+offset` kerb stands than its `-offset` one (see
   * roadRibbonFrames), with `height` at the centre between them. Non-zero only where the
   * road lies on a bank that rises across it; absent means level.
   */
  tilt?: number;
  /** On a level bridge, over what it crosses: a deck there, though it stands no higher than
   * the street, which it is before and after (townBridges.ts's markOver). */
  over?: true;
}

export interface RoadElevationProfile {
  roadId: string;
  structure: RoadStructure;
  layer: number;
  /** The road's own paved width, carried here so `roadElevationAtPoint` can answer
   * "which deck covers this point" from the profile map alone — see its doc comment. */
  width: number;
  samples: RoadElevationSample[];
  /** Crossings involving this road that neither structure nor layer could resolve —
   * surfaced for debug inspection instead of an assumed height. */
  unresolvedCrossings: RoadCrossing[];
  /** How far each end's ribbon reaches past its last sample (extendRoadEndpoints), where
   * trimJoinedStubs cut it short of the full extension. The deck, its colliders and the
   * surface physics stands on are all laid through these. */
  stubs?: { start: number; end: number };
  /** Set on a way that is part of a deck sheet (bridgeDecks.ts): `roadElevationAtPoint`
   * answers with the sheet's own surface there, which is attached, rather than with this
   * way's, which the sheet blends into its neighbours' across the seams between them. */
  sheeted?: true;
  /** Roads whose lanes it climbs to and ends on, with no node between them (joinedEnds.ts). */
  joins?: string[];
  /** A drivable tunnel (`'tube'`), or a road its dig was carried out into (`'approach'`):
   * the ways the tunnel planner (tunnelPlan.ts) builds tubes and cuttings along. Absent on
   * every other road, a dug footpath underpass's approaches included. */
  tunnel?: 'tube' | 'approach';
  /** A street's bridge in town, level with the street while what it crosses goes down
   * (townBridges.ts). */
  level?: true;
}

/**
 * How far a road stands over bare ground, before threeWorld.ts's `roadSurfaceElevation`
 * adds its class step. One constant, which that function and the profile builder both
 * read, so a profiled road and a plain one agree on where "at grade" is.
 *
 * Physics stands on the bare terrain under a plain road and on this under a profiled one,
 * so it is also the gap between what a tyre or a foot rests on and the asphalt drawn over
 * it, and the step where the two kinds of road meet. At 14cm the ribbon painted over the
 * bottom of every tyre and both feet, and a car leaving a profiled road dropped off a
 * kerb. Coplanar layers are separated by DEPTH_BIAS in the road shader now, not by height,
 * so this only has to keep the ribbon visibly on top of the ground plane.
 */
export const ROAD_BASE_ELEVATION = 0.03;
/**
 * Clearance a road keeps over a park/landuse mound it runs across, measured from the taller
 * of the drawn bank and the solved one (see terrainBankEnvelope), so it only has to keep
 * the two out of each other's depth pixels — the same job, and the same size, as the base.
 * Before the drape sampled the ground under every bend, the road chorded across banks
 * between its vertices and needed more than this to stay out of them.
 */
export const ROAD_TERRAIN_CLEARANCE = 0.03;
/** Meters of elevation change allowed per meter traveled on a grade-separation approach
 * ramp. At 6% a 4.9m crossing clearance ramps out over about 80m, shallower than a car
 * park entrance. Terrain is no longer smoothed with it: a road over a mound follows the
 * bank (see drapeRoadPolyline). */
const ROAD_ELEVATION_MAX_SLOPE = 0.06;
/**
 * How steeply a dig may climb out to a junction holding it at grade (isGroundJunction): an
 * underpass's or a garage's ramp, steeper than a through road's. At 6% the minor road under
 * Värmdövägen at Danvikstull, its portal 10 m from a junction, was a metre under the road
 * it passes beneath.
 */
export const DIG_PIN_GRADE = 0.1;
/**
 * The same for a path that is not a street's sidewalk, leaving a ramp it meets. At the
 * road's 6% a park path joined to a bridge's approach stood up to 2.5 m over the lawn for
 * 40 m on, and each such path lifted the next it joined: 1,867 m of the paths round
 * Västerbron's north end were half a metre or more off the ground. A sidewalk mapped as a
 * way of its own keeps the road's grade (sidewalkWays.ts): at this one it dropped away from
 * the raised road beside it and bared its side.
 */
const PATH_ELEVATION_MAX_SLOPE = 0.12;
/** How far round a path's bounds a carriageway it might run beside is looked for: the
 * widest carriageway's half-width and SIDEWALK_REACH. */
const SIDEWALK_SEARCH = 25;

/**
 * How far a pier's deck stands over the water under it. Enough that a body on it is plainly
 * out of the water (the runtime swims a body whose ground is within 10cm of the surface),
 * and no more than a step: a pier whose first vertex is already over the water starts at
 * this height straight off the quay, and a body only finds ground within 30cm of its feet.
 */
export const PIER_FREEBOARD = 0.25;

/** How far a bridge deck's underside sits below its top surface, in meters — see
 * `deckThicknessProfile` in `threeWorld.ts`, which extrudes the slab, and
 * `bridgeDeckColliders`, which gives that slab its collision box. Enough to read as a slab
 * looking up from underneath without exaggerating the deck past what a real girder
 * bridge's structural depth would be at this scale. It lives here rather than with the
 * geometry because the clearance below has to be measured from the underside: a deck
 * lifted by only the headroom would leave its own slab hanging in that headroom. */
export const BRIDGE_DECK_THICKNESS = 0.4;
/** A slab thinner than this has no underside. It lies on the ground there, where nobody sees
 * one, and the underside is what the slab casts its shadow with: right beneath the top it
 * drew the road's own shadow on it, as stripes over the foot of every ramp. */
export const DECK_UNDERSIDE_FROM = 0.3;

/** Vertical clearance a road resolved "above" a crossing keeps over whatever it passes
 * over — enough for ordinary road/bus traffic underneath, not a rail loading gauge.
 * Measured to the deck's *underside*, so the slab's own depth is added on top. */
export const CROSSING_VERTICAL_CLEARANCE = 4.5 + BRIDGE_DECK_THICKNESS;

/**
 * How far a drivable tunnel's road lies under the ground over it, along its whole length:
 * five metres of headroom (the crossing clearance and the lights), the roof, and a margin
 * so the roof never shows through the landuse relief laid over it. Dug only where it
 * crossed a street, as tunnels used to be, a tunnel under a park stayed at grade on the
 * flat world, and there is no tube to drive through at grade.
 */
export const TUNNEL_DEPTH = 6;
/** Most passes over the crossings dug under another (buildRoadElevationProfilesJob): one
 * per tube a stack can have over another, and Förbifart Stockholm's at Skärholmen is four. */
const TUNNEL_STACK_PASSES = 4;

/**
 * How high a road tagged `bridge` stands over its own terrain baseline even where nothing
 * crosses underneath it.
 *
 * Crossing resolution alone only ever lifts a bridge that meets another *road*, and in a
 * city built on water most bridges cross none: they span a channel, a rail cut or a park,
 * so every one of them rendered as a ribbon lying 14cm above the water it was supposed to
 * carry traffic over. A deck is a deck because it was tagged one — that is source
 * evidence, exactly like `structure` is everywhere else in this module — so a tagged span
 * gets a deck's height whether or not the crossing search found something beneath it.
 *
 * Deliberately far below CROSSING_VERTICAL_CLEARANCE: this is "stands clear of what it
 * spans", not "a bus fits underneath". Where a crossing *is* found, the clearance it asks
 * for is larger and wins outright.
 */
export const BRIDGE_MIN_DECK_LIFT = 2.2;

/**
 * The lift a span of this length is actually given, which is the ceiling above capped by
 * what the bridge's own length can pay for: at `maxGrade`, a lift of `L` needs `L/maxGrade`
 * meters of approach ramp on each side, so capping the lift at `spanLength * maxGrade`
 * keeps each ramp no longer than the bridge it serves.
 *
 * Without the cap a six-metre footbridge over a ditch — which OSM tags exactly like a
 * motorway viaduct — would climb the full ceiling and push a 37m ramp into the footpaths at
 * both ends, turning a kerb-height hump into the largest earthwork in the neighbourhood.
 */
export function bridgeDeckLift(spanLength: number, maxGrade: number, ceiling = BRIDGE_MIN_DECK_LIFT): number {
  return Math.max(0, Math.min(ceiling, spanLength * maxGrade));
}

/**
 * Lift above a road's own ground baseline at which it stops being a ribbon lying on the
 * ground and starts being a deck standing over it. Terrain clearance alone can only ever
 * account for a landuse mound, and the tallest of those (a wood) tops out near 1.1m plus
 * ROAD_TERRAIN_CLEARANCE — so anything past this is grade separation, not a road riding
 * over a park boundary. Rendering reads it to decide which geometry needs to occlude
 * what passes underneath (see threeWorld.ts's road block).
 */
export const ROAD_DECK_LIFT = 1.5;

/** True if any part of this profile stands a deck's height over its own at-grade surface
 * — each sample's `grade` where the profile carries one, otherwise `baseElevation`, which
 * is the caller's to supply because the class-based offset lives in threeWorld.ts
 * (`roadSurfaceElevation`). */
export function isElevatedRoadProfile(profile: RoadElevationProfile, baseElevation: number): boolean {
  for (const sample of profile.samples) {
    if (sample.height - (sample.grade ?? baseElevation) > ROAD_DECK_LIFT) return true;
  }
  return false;
}

/** A road within this of its own grade is at grade: a profile that touches nothing it
 * has to clear is laid exactly on its grade (drapeRoadPolyline). */
const AT_GRADE = 0.01;

/**
 * Whether `profile` lies at grade, neither lifted nor dug, everywhere within `reach` of
 * `distanceAlong` it. Exact for the piecewise-linear lift between samples: its extremes on
 * the window are at the samples inside it and at the window's two ends.
 *
 * A road the grade-separation search touched gets a profile end to end, raised only where
 * it climbs, and most of one is the street it always was: on the cached map 1207 of 2725
 * roads in range, and asking only whether a road had a profile left 604 of its junctions
 * as overlapping ribbons.
 */
export function atGradeAround(profile: RoadElevationProfile, distanceAlong: number, reach: number, baseElevation: number): boolean {
  const from = distanceAlong - reach;
  const to = distanceAlong + reach;
  if (Math.abs(sampleRoadLift(profile, from, baseElevation)) > AT_GRADE) return false;
  if (Math.abs(sampleRoadLift(profile, to, baseElevation)) > AT_GRADE) return false;
  for (const sample of profile.samples) {
    if (sample.distanceAlong < from || sample.distanceAlong > to) continue;
    if (Math.abs(sample.height - (sample.grade ?? baseElevation)) > AT_GRADE) return false;
  }
  return true;
}

/**
 * How far this road stands over its own at-grade surface `distanceAlong` its length, in the
 * terms ROAD_DECK_LIFT is set in: zero on the ground, the deck's height off it on a bridge or
 * a ramp. For anything placed beside a road, which needs to know whether that road is a
 * street there or a structure.
 */
export function sampleRoadLift(profile: RoadElevationProfile, distanceAlong: number, baseElevation: number): number {
  const samples = profile.samples;
  if (samples.length === 0) return 0;
  const lift = (sample: RoadElevationSample) => sample.height - (sample.grade ?? baseElevation);
  if (samples.length === 1 || distanceAlong <= samples[0].distanceAlong) return lift(samples[0]);
  const lastIndex = samples.length - 1;
  if (distanceAlong >= samples[lastIndex].distanceAlong) return lift(samples[lastIndex]);
  for (let index = 1; index <= lastIndex; index += 1) {
    if (distanceAlong <= samples[index].distanceAlong) {
      const prev = samples[index - 1];
      const curr = samples[index];
      const span = curr.distanceAlong - prev.distanceAlong;
      const t = span > 1e-9 ? (distanceAlong - prev.distanceAlong) / span : 0;
      return lerp(lift(prev), lift(curr), t);
    }
  }
  return lift(samples[lastIndex]);
}

/**
 * How close two road vertices have to be, in meters, to count as the same physical node.
 *
 * Two OSM ways that share a junction node are decoded independently and their
 * coordinates are quantized to the vector tile's own extent grid (roughly 0.3m at z14),
 * so their copies of that node rarely land on the same float. Wide enough to absorb
 * that, far narrower than any road's width, so two genuinely distinct nodes a lane apart
 * never merge into one.
 *
 * Crossings are deliberately *not* found this way: grade-separated ways do not share a
 * node in OSM precisely because they do not meet, which is what makes vertex coincidence
 * the right evidence for "these two roads are physically joined and must agree on a
 * height here" — see propagateRampsAcrossJunctions.
 */
const JUNCTION_SNAP_METERS = 0.75;

/** Side of one cell in the shared-node lookup's grid, in meters. Small enough that a
 * lookup scans a handful of vertices rather than a whole neighbourhood's worth, large
 * enough that a 2.8km fetch files ~100k vertices into tens of thousands of buckets
 * rather than millions. */
const JUNCTION_CELL_METERS = 20;

interface RoadNode {
  roadIndex: number;
  vertex: number;
}

/**
 * A hash grid over every road *vertex*, so "which other roads have a vertex at this
 * point" is a lookup over the four cells the snap radius can straddle rather than a scan
 * of the whole road set.
 *
 * Built lazily and only once per `buildRoadElevationProfiles` call, and only when
 * something actually needs a ramp propagated — a snapshot with no grade separation in it
 * never pays for this at all. Cell keys are packed integers rather than strings: filing
 * a hundred thousand vertices is the whole cost of the structure, and string keys were
 * what made the old crossing search's own bookkeeping dominate the build.
 */
/** Roads filed into the node index between yields. Filed whole, the index over a central
 * Stockholm snapshot's 23 000 roads was 13 to 33ms of one slice. */
const NODE_INDEX_ROADS_PER_SLICE = 2_000;

function* createNodeIndexJob(
  roads: WorldRoad[],
  notNodes?: ReadonlyMap<number, ReadonlySet<number>>,
  track?: (roadIndex: number) => boolean,
): Generator<void, NodeLookup, void> {
  const cellOf = (value: number) => Math.floor(value / JUNCTION_CELL_METERS);
  // Packing offset: keeps a negative cell index (the world origin is a spawn point, not a
  // corner) positive before it is folded into one number.
  const CELL_ORIGIN = 1 << 15;
  const keyOf = (cellX: number, cellZ: number) => (cellX + CELL_ORIGIN) * (1 << 16) + (cellZ + CELL_ORIGIN);

  const cells = new Map<number, RoadNode[]>();
  for (let roadIndex = 0; roadIndex < roads.length; roadIndex += 1) {
    const points = roads[roadIndex].points;
    const skipped = notNodes?.get(roadIndex);
    for (let vertex = 0; vertex < points.length; vertex += 1) {
      const point = points[vertex];
      if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) continue;
      if (skipped?.has(vertex)) continue;
      const key = keyOf(cellOf(point.x), cellOf(point.z));
      const bucket = cells.get(key);
      if (bucket) bucket.push({ roadIndex, vertex });
      else cells.set(key, [{ roadIndex, vertex }]);
    }
    if ((roadIndex + 1) % NODE_INDEX_ROADS_PER_SLICE === 0) yield;
  }

  return (point, excludeRoadIndex, vertex) => {
    const found: RoadNode[] = [];
    // Both ways round: a vertex put in for a crossing is no node, and asked from one it finds
    // none either, or a span's end landing on the other way's own vertex joined the street
    // to the tunnel under it, and the tunnel's dig was carried along the street.
    if (vertex !== undefined && notNodes?.get(excludeRoadIndex)?.has(vertex)) return found;
    const asking = roads[excludeRoadIndex].points;
    const passesThrough = vertex !== undefined && vertex > 0 && vertex < asking.length - 1;
    const loX = cellOf(point.x - JUNCTION_SNAP_METERS);
    const hiX = cellOf(point.x + JUNCTION_SNAP_METERS);
    const loZ = cellOf(point.z - JUNCTION_SNAP_METERS);
    const hiZ = cellOf(point.z + JUNCTION_SNAP_METERS);
    for (let cellX = loX; cellX <= hiX; cellX += 1) {
      for (let cellZ = loZ; cellZ <= hiZ; cellZ += 1) {
        const bucket = cells.get(keyOf(cellX, cellZ));
        if (!bucket) continue;
        for (const node of bucket) {
          if (node.roadIndex === excludeRoadIndex) continue;
          // A train line and a street join at nothing but a level crossing, where both are at
          // grade anyway: a rail tunnel's vertex falling within the snap of a street's end
          // eight metres over it, as at Slussen, carried the tube's dig up into the street.
          if (track && track(node.roadIndex) !== track(excludeRoadIndex)) continue;
          if (passesThrough && apart(roads[node.roadIndex], roads[excludeRoadIndex], node.vertex)) continue;
          const other = roads[node.roadIndex].points[node.vertex];
          if (Math.abs(other.x - point.x) > JUNCTION_SNAP_METERS) continue;
          if (Math.abs(other.z - point.z) > JUNCTION_SNAP_METERS) continue;
          found.push(node);
        }
      }
    }
    return found;
  };
}

/**
 * Whether `road`'s interior `vertex`, met by an interior vertex of `asking`, is two ways on
 * different levels passing over one another rather than a node they share. Ways that both
 * run on through a node they share are at one level there by construction: a bridge and a
 * street at grade under it cannot both pass through one point. The snap is wide enough
 * (JUNCTION_SNAP_METERS) for two such ways crossing at a shallow angle to quantize into
 * it: at Järva krog a street 0.7 m from a vertex of the ramp bridge over it was joined to
 * it, lifted 2.6 m to the deck and the deck pulled down onto it.
 */
function apart(road: WorldRoad, asking: WorldRoad, vertex: number): boolean {
  if (vertex <= 0 || vertex >= road.points.length - 1) return false;
  return (road.structure ?? 'ground') !== (asking.structure ?? 'ground') || (road.layer ?? 0) !== (asking.layer ?? 0);
}

/** The nodes other ways have at `point`; given `vertex`, the one of `excludeRoadIndex` asking. */
export type NodeLookup = (point: LocalPoint, excludeRoadIndex: number, vertex?: number) => RoadNode[];

/** Most a seam between ways meeting at a node is closed by, in meters (closeSeamsJob):
 * ways whose heights line up there, within a kerb's height. Up to 1.5 m was raised and
 * eased back until 2026-12-15, which bent a way up and down at a node it only crossed near. */
const SEAM_CLOSE_METERS = 0.3;
/**
 * The grade a closed seam is eased back along the lower way at. Raised at the node alone,
 * a seam of a decimetre on a way whose last segment is a decimetre long stood up as a 107%
 * wall at Slussen; eased, it is a bump some metres long.
 */
const SEAM_EASE_GRADE = 0.1;
/** Most passes closeSeamsJob makes; a chain of seams each raise opens is a few ways long. */
const SEAM_PASSES = 4;
/** Road vertices looked up between yields while closing seams. Each is a node-index and
 * height query; 20 000 of them were a 14 ms slice on a dense snapshot. */
const SEAM_VERTICES_PER_SLICE = 5_000;

/**
 * Every node where profiled ways meet at heights a little apart brought to the highest of
 * them, in place in `finals`, each lower way raised to it and eased back down along itself
 * at SEAM_EASE_GRADE. The relaxation brings the ways at a node to one height within their
 * grades and pins; where those cannot all be met, a step was left. At Roslagstull a slip
 * road coming out of its cutting met the ramp bridge it runs onto 0.4 m under its end: the
 * cutting's portal held it down, its grade let it climb 0.7 m of the 1.03 m in the 12 m it
 * had, and the bridge could not be brought below its own grade. A stretch a little steeper
 * than the grade is a bump; a step is a wall a wheel stops at. A seam wider than
 * SEAM_CLOSE_METERS is left for what it is, a fault to find. Nothing is lowered, so no
 * clearance a crossing was given is taken back.
 */
export function* closeSeamsJob(
  finals: Map<string, number[]>,
  roads: readonly WorldRoad[],
  roadIndexById: ReadonlyMap<string, number>,
  datumOf: ReadonlyMap<string, Float64Array>,
  cumDist: ReadonlyMap<string, readonly number[]>,
  nodesAt: NodeLookup,
): Generator<void, void, void> {
  /** Whether a way the builder did not profile meets this vertex: one lying on the ground
   * as it is, which nothing here moves. Raised past one, a tertiary eased up off a seam
   * stood 0.4 m over the service roads meeting it at Norsborg. */
  const heldBy = (position: number, vertex: number) =>
    nodesAt(roads[position].points[vertex], position, vertex).some((node) => !finals.has(roads[node.roadIndex].id));
  /** The way raised to `high` (world) at `vertex`, and eased back from it both ways, as
   * vertex and height pairs; null where the ease reaches a vertex held where it is. Cut
   * short there instead, the raise stood up as a 271% wall before a service road's
   * junction at Hammarby, so the seam is left as it was. */
  const raiseOf = (position: number, heights: number[], datum: Float64Array, distances: readonly number[], vertex: number, high: number) => {
    const raised: number[] = [];
    for (const step of [-1, 1]) {
      for (let at = step < 0 ? vertex : vertex + 1; at >= 0 && at < heights.length; at += step) {
        const wanted = high - Math.abs(distances[at] - distances[vertex]) * SEAM_EASE_GRADE;
        if (heights[at] + datum[at] >= wanted - JUNCTION_HEIGHT_EPSILON) break;
        if (at !== vertex && heldBy(position, at)) return null;
        raised.push(at, wanted - datum[at]);
      }
    }
    return raised;
  };
  let looked = 0;
  // Again while anything rose: a raise eased back along a way lifts it at the next node on
  // it too, a seam with the ways there that a pass already by them left open, as at
  // Liljeholmen, where one stood 0.9 m.
  for (let pass = 0; pass < SEAM_PASSES; pass += 1) {
    let raised = false;
    for (const [roadId, heights] of finals) {
      const position = roadIndexById.get(roadId)!;
      const road = roads[position];
      const datum = datumOf.get(roadId)!;
      const distances = cumDist.get(roadId)!;
      for (let vertex = 0; vertex < road.points.length; vertex += 1) {
        if (++looked % SEAM_VERTICES_PER_SLICE === 0) yield;
        const met = nodesAt(road.points[vertex], position, vertex);
        // A ring's two ends are one point the node index never pairs, a way not meeting
        // itself: a pier drawn round as a ring closed 0.3 m apart on western Kungsholmen.
        const last = road.points.length - 1;
        const ring = vertex === 0 && last > 1 && road.points[0].x === road.points[last].x && road.points[0].z === road.points[last].z;
        if (ring) met.push({ roadIndex: position, vertex: last });
        if (!met.length) continue;
        let low = heights[vertex] + datum[vertex];
        let high = low;
        const others: { position: number; heights: number[]; datum: Float64Array; distances: readonly number[]; vertex: number }[] = [];
        let held = false;
        for (const node of met) {
          const otherId = roads[node.roadIndex].id;
          const otherHeights = finals.get(otherId);
          if (!otherHeights) {
            held = true;
            break;
          }
          const otherDatum = datumOf.get(otherId)!;
          const height = otherHeights[node.vertex] + otherDatum[node.vertex];
          low = Math.min(low, height);
          high = Math.max(high, height);
          others.push({ position: node.roadIndex, heights: otherHeights, datum: otherDatum, distances: cumDist.get(otherId)!, vertex: node.vertex });
        }
        if (held || high - low <= JUNCTION_HEIGHT_EPSILON || high - low > SEAM_CLOSE_METERS) continue;
        others.push({ position, heights, datum, distances, vertex });
        const raises = others.map((way) => raiseOf(way.position, way.heights, way.datum, way.distances, way.vertex, high));
        if (raises.some((raise) => raise === null)) continue;
        raises.forEach((raise, at) => {
          for (let pair = 0; pair < raise!.length; pair += 2) others[at].heights[raise![pair]] = raise![pair + 1];
          if (raise!.length) raised = true;
        });
      }
    }
    if (!raised) break;
  }
}

/** Two arms of a node closer than this to a straight line through it (25 degrees) carry
 * one carriageway on: a slip road leaving a motorway, or two carriageways merging. */
const CONTINUATION_COSINE = Math.cos((25 * Math.PI) / 180);
/** Classes whose merges and diverges are carriageways meeting on whatever they stand on,
 * an embankment or a viaduct, rather than a junction in a street. */
const CARRIAGEWAY_MERGE_KINDS = new Set(['motorway', 'trunk']);

/** Unit direction from `points[from]` toward `points[to]`, stepping on past any vertex the
 * tile quantized onto it; null for a degenerate way. */
function armDirection(points: readonly LocalPoint[], from: number, step: 1 | -1): { x: number; z: number } | null {
  const origin = points[from];
  for (let at = from + step; at >= 0 && at < points.length; at += step) {
    const dx = points[at].x - origin.x;
    const dz = points[at].z - origin.z;
    const length = hypot2(dx, dz);
    if (length > 0.1) return { x: dx / length, z: dz / length };
  }
  return null;
}

/**
 * Whether `vertex` of road `roadIndex` is an at-grade junction: three or more arms of
 * carriageway meet there and every one of them is mapped on the ground. Such a node is
 * held at grade (see `pins` in buildRoadElevationProfilesJob), so a lift or a dig ramps
 * out along its own road and is spent before it gets there.
 *
 * Every arm being on the ground is what OSM says about the node: the map tags the ways of
 * a bridge or a tunnel, and a roundabout or a crossroads whose ways carry no such tag is on
 * the ground, an embankment included. Spread through such a node, the 6 m dig of a garage
 * ramp sank the roundabout beside it at Skvaltan 2.6 m into a walled cutting, and the
 * 4.9 m lift of the bridge over Värmdöleden stood the roundabout 15 m past its end 4 m up,
 * a railing round each island; across sixteen places in Stockholm 15% of the junctions of
 * ground ways stood more than half a metre off the ground.
 *
 * A motorway's or a trunk road's merge or diverge is not such a junction: every arm runs
 * straight on into another, and the carriageways meet on whatever carries them.
 */
function isGroundJunction(
  roads: readonly WorldRoad[],
  infos: readonly RoadStructureInfo[],
  nodesAt: NodeLookup,
  roadIndex: number,
  vertex: number,
  pinnable: (roadIndex: number) => boolean,
): boolean {
  if (!pinnable(roadIndex)) return false;
  const arms: { x: number; z: number }[] = [];
  let mergeClass = false;
  const addArms = (index: number, at: number) => {
    const points = roads[index].points;
    const last = points.length - 1;
    const closed = last > 1 && hypot2(points[0].x - points[last].x, points[0].z - points[last].z) <= JUNCTION_SNAP_METERS;
    const back = at > 0 ? armDirection(points, at, -1) : closed && index === roadIndex ? armDirection(points, last, -1) : null;
    const ahead = at < last ? armDirection(points, at, 1) : closed && index === roadIndex ? armDirection(points, 0, 1) : null;
    if (back) arms.push(back);
    if (ahead) arms.push(ahead);
    const road = roads[index];
    if (road.ramp || CARRIAGEWAY_MERGE_KINDS.has(road.kind)) mergeClass = true;
  };
  addArms(roadIndex, vertex);
  for (const node of nodesAt(roads[roadIndex].points[vertex], roadIndex, vertex)) {
    if (getRoadFamily(roads[node.roadIndex].kind) === 'path') continue;
    if (!pinnable(node.roadIndex) || infos[node.roadIndex].structure !== 'ground') return false;
    addArms(node.roadIndex, node.vertex);
  }
  if (arms.length < 3) return false;
  if (!mergeClass) return true;
  // A merge or a diverge is a Y: two of its arms leave the node side by side. A crossroads
  // also has every arm running straight on into another, and at Roslagstull a motorway's
  // slip road ending in one stood the crossroads 2.1 m off the ground with its streets.
  const forks = arms.some((arm, at) => arms.some((other, otherAt) => otherAt > at && arm.x * other.x + arm.z * other.z > CONTINUATION_COSINE));
  if (!forks) return true;
  return !arms.every((arm, at) => arms.some((other, otherAt) => otherAt !== at && arm.x * other.x + arm.z * other.z < -CONTINUATION_COSINE));
}

/** A road's at-grade height over ground standing at `ground`: its class base, or just clear
 * of the terrain where that is higher. The one formula for it, so a profiled road and a
 * plain one agree on where "at grade" is. */
function gradeHeight(ground: number, base: number): number {
  return ground > 0 ? Math.max(base, ground + ROAD_TERRAIN_CLEARANCE) : base;
}

/** In the relief frame: over the landuse relief, leaving out the real ground under it,
 * which the road's datum adds once the profile is built (roadDatum.ts). */
function groundDefaultHeight(point: LocalPoint, terrain: TerrainIndex, base: number): number {
  return gradeHeight(terrainReliefAtIndexed(point, terrain), base);
}

/**
 * A road's at-grade surface at (x, z) in the world's own heights: its class base, or just
 * clear of the relief, over the real ground there. The one formula outside the drape for
 * where a street lies, for the junction patches, fills and crossings laid between ribbons
 * and the pavements beside them. `envelope` clears the drawn bank as well as the solved one
 * (terrain.ts's terrainBankEnvelope), as a surface lying on it has to.
 */
export function roadGradeAtXZ(x: number, z: number, base: number, index: TerrainIndex, envelope = true): number {
  const relief = envelope ? terrainReliefEnvelopeAtXZIndexed(x, z, index) : terrainReliefAtXZIndexed(x, z, index);
  const grade = gradeHeight(relief, base);
  return index.elevation ? grade + index.elevation.heightAt(x, z) : grade;
}

/**
 * `roadGradeAtXZ` in the relief frame: over the landuse relief alone, leaving the real
 * ground out. For the road surface (roadSurfaceMesh.ts), which is built over the relief and
 * laid on the real ground by the lattice drape, like the landuse it lies on.
 */
export function roadReliefGradeAtXZ(x: number, z: number, base: number, index: TerrainIndex): number {
  return gradeHeight(terrainReliefEnvelopeAtXZIndexed(x, z, index), base);
}

/**
 * Parameters in (0, 1) along `a→b` where it crosses a crease of the elevation grid's
 * triangulation — a column, a row or a cell diagonal — appended to `out`. Between two of
 * them the ground under the line is one plane, so a road with a vertex on each lies on it
 * exactly. For the profiles physics stands on; what is drawn is cut on the lattice anyway
 * (latticeDrape.ts).
 */
function pushElevationBreaks(ax: number, az: number, bx: number, bz: number, elevation: ElevationSampler, out: number[]): void {
  const inverse = 1 / elevation.cellSize;
  const u0 = (ax - elevation.minX) * inverse;
  const v0 = (az - elevation.minZ) * inverse;
  const du = (bx - ax) * inverse;
  const dv = (bz - az) * inverse;
  const crossings = (start: number, delta: number, filter?: (t: number) => boolean) => {
    if (Math.abs(delta) < 1e-9) return;
    const end = start + delta;
    for (let line = Math.ceil(Math.min(start, end)); line <= Math.floor(Math.max(start, end)); line += 1) {
      const t = (line - start) / delta;
      if (t > 1e-6 && t < 1 - 1e-6 && (!filter || filter(t))) out.push(t);
    }
  };
  crossings(u0, du);
  crossings(v0, dv);
  crossings(u0 - v0, du - dv);
  const inner = elevation.inner;
  if (inner) {
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    const minZ = Math.min(az, bz);
    const maxZ = Math.max(az, bz);
    if (
      maxX >= elevation.innerMinX && minX <= elevation.innerMaxX
      && maxZ >= elevation.innerMinZ && minZ <= elevation.innerMaxZ
    ) {
      const innerInv = 1 / inner.cellSize;
      const iu0 = (ax - inner.minX) * innerInv;
      const iv0 = (az - inner.minZ) * innerInv;
      const idu = (bx - ax) * innerInv;
      const idv = (bz - az) * innerInv;
      const inInner = (t: number) => {
        const x = ax + (bx - ax) * t;
        const z = az + (bz - az) * t;
        return x >= elevation.innerMinX - 1e-5 && x <= elevation.innerMaxX + 1e-5
          && z >= elevation.innerMinZ - 1e-5 && z <= elevation.innerMaxZ + 1e-5;
      };
      crossings(iu0, idu, inInner);
      crossings(iv0, idv, inInner);
      crossings(iu0 - iv0, idu - idv, inInner);
    }
  }
}

/**
 * A road's polyline laid over the terrain: the input vertices plus a vertex everywhere the
 * ground under it changes slope (see terrain.ts's terrainBreaksAlongSegment), each with
 * both kerbs clear of the ground under them.
 *
 * This is what replaced a per-vertex terrain sample smoothed by a 6% slope limiter. Sampled
 * only at its own vertices a road ran straight through any mound between two of them —
 * vector tiles are full of 40m straights — and the limiter that hid the spikes lifted the
 * ribbon up to 0.8m over the bank the wheels were actually driving on. Following the ground
 * directly removes both, and draws the bank the car already climbs.
 *
 * Across its width the ribbon tilts rather than staying level: each kerb sits just clear of
 * its own ground, and both rise together only as far as the centreline needs. A level
 * cross-section has to clear the higher kerb everywhere, so a road meeting a bank at an
 * angle, or running along a wood with one kerb up its slope, was carried as a flat shelf up
 * to a metre over the ground under its other half.
 *
 * `profile`, when given, is the road's own height at each input vertex and the at-grade
 * baseline that height was lifted or dug from. Where grade separation raised the road,
 * neither kerb goes below that height (an inserted vertex interpolates it), so a deck is
 * level and two ways sharing a raised node still meet there exactly. Where it dug the road
 * in, the road is meant to be under the ground and stays level at the dug height. Where it
 * did neither, the road is simply draped, the same as one with no profile.
 *
 * Every input vertex is kept — miters and the tip dissolve are keyed on them — while an
 * inserted one is dropped again wherever the surface would be straight through it anyway,
 * so a road with no terrain near it comes back exactly as it went in.
 */
export function drapeRoadPolyline(
  points: readonly LocalPoint[],
  width: number,
  base: number,
  terrainIndex: TerrainIndex,
  profile?: { heights: readonly number[]; baselines: readonly number[] },
  options: { elevationBreaks?: boolean } = {},
): DrapedRoadPolyline {
  const count = points.length;
  // Heights come out in the world's own terms: the relief drape over the real ground. The
  // profile handed in is in them too (its datum added, see roadDatum.ts).
  const elevation = terrainIndex.elevation;
  const elevationBreaks = options.elevationBreaks === true && elevation !== null;
  const half = width / 2;
  // The ground at which terrain clearance takes over from the class base (gradeHeight).
  const floor = base - ROAD_TERRAIN_CLEARANCE;
  // A frame needs a neighbour to point along; a lone point is draped as a dot.
  const frames = count >= 2 ? roadRibbonFrames(points, width) : points.map(() => LEVEL_FRAME);
  const raisedAt = (vertex: number) => profile !== undefined
    && profile.heights[vertex] > profile.baselines[vertex] + JUNCTION_HEIGHT_EPSILON;
  const dugAt = (vertex: number) => profile !== undefined
    && profile.heights[vertex] < profile.baselines[vertex] - JUNCTION_HEIGHT_EPSILON;
  const outPoints: LocalPoint[] = [];
  const elevations: number[] = [];
  const grades: number[] = [];
  const tilts: number[] = [];
  const distances: number[] = [];
  const original: boolean[] = [];
  /** The height of the polygons flat under the whole segment being draped; `segmentNear`
   * holds the rest (see settleSegmentTerrain). */
  let segmentFlat = 0;
  /** The same again for the one cross-section being sampled: `sampleNear`, narrowed from
   * `segmentNear`, and the height of the ones flat under all of it. */
  let sampleFlat = 0;
  const gradeAt = elevation
    ? (x: number, z: number) => gradeHeight(terrainEnvelopeHeightAmong(x, z, sampleNear, sampleFlat), base) + elevation.heightAt(x, z)
    : (x: number, z: number) => gradeHeight(terrainEnvelopeHeightAmong(x, z, sampleNear, sampleFlat), base);

  /** `height` is the profile's height here where it raised (or, with `dug`, dug) the road,
   * and null where the road is at grade. */
  const emit = (
    x: number, z: number, offsetX: number, offsetZ: number,
    distance: number, height: number | null, dug: boolean, isOriginal: boolean,
  ) => {
    // Narrowed again to this cross-section: a road on the bank of one polygon is usually
    // on the plateau of every other one near it, and settling those once here spares
    // each of the dozen questions below a point-in-ring test against them.
    sampleNear.length = 0;
    sampleFlat = segmentNear.length === 0 ? segmentFlat : Math.max(segmentFlat, settleTerrainInBox(
      Math.min(x - offsetX, x + offsetX), Math.max(x - offsetX, x + offsetX),
      Math.min(z - offsetZ, z + offsetZ), Math.max(z - offsetZ, z + offsetZ),
      segmentNear, sampleNear,
    ));
    const centre = gradeAt(x, z);
    let plus = gradeAt(x + offsetX, z + offsetZ);
    let minus = gradeAt(x - offsetX, z - offsetZ);
    // Two vertices across means a straight cross-section, so ground standing proud of the
    // line between the kerbs — the upper half of a bank the road lies across, a strip
    // narrower than the road, the ridge where a road cuts the corner of a wood — lifts
    // both kerbs together.
    let sag = centre - (plus + minus) / 2;
    // Only a polygon taller than the lower kerb less the clearance can reach past that line,
    // since each kerb already stands the clearance over its own ground. That, not the kerbs
    // and centre agreeing, is what lets the look across be skipped: a verge lying between
    // the centreline and one kerb meets none of the three, and skipping on their agreement
    // left it standing through the asphalt. The height test also spares the search every
    // lower bank under a road on a plateau, which is most of what a cross-section takes in.
    // In the relief frame: the polygons' heights are over the ground.
    const lowest = Math.min(plus, minus) - ROAD_TERRAIN_CLEARANCE
      - (elevation ? Math.max(elevation.heightAt(x + offsetX, z + offsetZ), elevation.heightAt(x - offsetX, z - offsetZ)) : 0);
    lateralNear.length = 0;
    for (const bounds of sampleNear) if (bounds.height > lowest) lateralNear.push(bounds);
    if (lateralNear.length > 0) {
      // Every contour the cross-section crosses, which is where the ground across it bends:
      // between two of them it is straight to within the drape's tolerance, so clearing
      // these clears all of it. A fixed handful of points across (the quarter points) left
      // a 12m road meeting a wood at 45 degrees six centimetres into the top of the bank,
      // which steepens across the road faster than the points were spaced.
      const mid = (plus + minus) / 2;
      const fall = (plus - minus) / 2;
      lateralBreaks.length = 0;
      terrainBreaksAmong(x - offsetX, z - offsetZ, x + offsetX, z + offsetZ, 0, lateralNear, lateralBreaks, floor);
      for (const t of lateralBreaks) {
        const fraction = 2 * t - 1;
        sag = Math.max(sag, gradeAt(x + offsetX * fraction, z + offsetZ * fraction) - (mid + fall * fraction));
      }
    }
    if (sag > 0) { plus += sag; minus += sag; }
    const grade = (plus + minus) / 2;
    if (height !== null) {
      if (dug) { plus = height; minus = height; } else { plus = Math.max(plus, height); minus = Math.max(minus, height); }
    }
    outPoints.push({ x, z });
    elevations.push((plus + minus) / 2);
    grades.push(grade);
    tilts.push(plus - minus);
    distances.push(distance);
    original.push(isOriginal);
  };

  // Where a vertex at grade ends a stretch the profile holds (raised or dug), the held
  // samples in between run from where that vertex is laid, which is over the ground's
  // cross-section, not from its profile height. On a hillside the two differ: at the
  // Essinge tunnel's portal the vertex was laid 0.42 m over its profile height across the
  // slope, and the first dug sample 0.7 m in was at the profile height, a 60% drop at the
  // mouth of the tube, and the same on the bridge leading into it.
  const laidAtGrade = new Map<number, number>();
  if (profile && count >= 2) {
    const held = (vertex: number) => raisedAt(vertex) || dugAt(vertex);
    for (let vertex = 0; vertex < count; vertex += 1) {
      if (held(vertex) || !((vertex > 0 && held(vertex - 1)) || (vertex < count - 1 && held(vertex + 1)))) continue;
      // The segment state the loop below lays this vertex with: its own segment's, or the
      // last segment's for the last vertex.
      segmentFlat = settleSegmentTerrain(points, frames, Math.min(vertex, count - 2), half, terrainIndex);
      emit(points[vertex].x, points[vertex].z, frames[vertex].offsetX, frames[vertex].offsetZ, 0, null, false, true);
      laidAtGrade.set(vertex, elevations.pop()!);
      outPoints.pop();
      grades.pop();
      tilts.pop();
      distances.pop();
      original.pop();
    }
  }
  const heldHeight = (vertex: number) => laidAtGrade.get(vertex) ?? profile!.heights[vertex];

  let distance = 0;
  for (let vertex = 0; vertex < count; vertex += 1) {
    const a = points[vertex];
    const frame = frames[vertex];
    // The last vertex keeps the last segment's polygons, whose box already covers its kerbs.
    if (vertex < count - 1 || count === 1) segmentFlat = settleSegmentTerrain(points, frames, vertex, half, terrainIndex);
    const vertexDug = dugAt(vertex);
    emit(
      a.x, a.z, frame.offsetX, frame.offsetZ, distance,
      vertexDug || raisedAt(vertex) ? profile!.heights[vertex] : null, vertexDug, true,
    );
    if (vertex >= count - 1) break;
    const b = points[vertex + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = hypot2(dx, dz);
    drapeBreaks.length = 0;
    if (segmentNear.length > 0 && length > 0) {
      terrainBreaksAmong(a.x, a.z, b.x, b.z, half, segmentNear, drapeBreaks, floor);
      pushOutlineBreaks(a.x, a.z, dx, dz, length, half, floor, drapeBreaks);
    }
    if (elevationBreaks && length > 0) pushElevationBreaks(a.x, a.z, b.x, b.z, elevation!, drapeBreaks);
    if (drapeBreaks.length > 0 && length > 0) {
      drapeBreaks.sort(ascending);
      // Inserted vertices are collinear, so their frame is the segment's own normal at
      // the road's plain half-width — exactly what roadRibbonFrames will give them.
      const offsetX = (-dz / length) * half;
      const offsetZ = (dx / length) * half;
      const dug = dugAt(vertex) || dugAt(vertex + 1);
      const held = dug || raisedAt(vertex) || raisedAt(vertex + 1);
      let previous = 0;
      for (const t of drapeBreaks) {
        const along = t * length;
        if (along - previous < DRAPE_MIN_SPACING || length - along < DRAPE_MIN_SPACING) continue;
        previous = along;
        emit(
          a.x + dx * t, a.z + dz * t, offsetX, offsetZ, distance + along,
          held ? heldHeight(vertex) + (heldHeight(vertex + 1) - heldHeight(vertex)) * t : null,
          dug, false,
        );
      }
    }
    distance += length;
  }

  const kept = simplifiedDrape([elevations, grades, tilts], distances, original);
  if (kept.length === outPoints.length) return { points: outPoints, elevations, grades, tilts, distances };
  return {
    points: kept.map((index) => outPoints[index]),
    elevations: kept.map((index) => elevations[index]),
    grades: kept.map((index) => grades[index]),
    tilts: kept.map((index) => tilts[index]),
    distances: kept.map((index) => distances[index]),
  };
}

const LEVEL_FRAME = { normalX: 0, normalZ: 0, offsetX: 0, offsetZ: 0 };

/** The polygons whose bank reaches the segment being draped, and of those the ones whose
 * bank reaches the cross-section being sampled. Module scratch, refilled per segment and
 * per sample, so draping allocates only what it returns. */
const segmentNear: TerrainClearance[] = [];
const sampleNear: TerrainClearance[] = [];
/** Of `sampleNear`, the polygons tall enough to stand proud of the cross-section. */
const lateralNear: TerrainClearance[] = [];

/**
 * Narrows the terrain to the ribbon between vertex `segment` and the next one — both ends'
 * mitered kerbs and the plain kerbs of the segment between — and settles it (see terrain.ts's
 * settleTerrainInBox): `segmentNear` is refilled with the polygons whose bank reaches it,
 * and the return value is the height of the ones it lies flat on. Every ground query and
 * break search the drape makes along the segment then reads only those.
 */
function settleSegmentTerrain(
  points: readonly LocalPoint[],
  frames: readonly { offsetX: number; offsetZ: number }[],
  segment: number,
  half: number,
  terrainIndex: TerrainIndex,
): number {
  const a = points[segment];
  const b = points[Math.min(points.length - 1, segment + 1)];
  const length = hypot2(b.x - a.x, b.z - a.z);
  // The plain kerbs of the segment's inserted vertices, which a sharp miter at either end
  // can tuck inside its own corners.
  const spreadX = length > 0 ? Math.abs((b.z - a.z) / length) * half : 0;
  const spreadZ = length > 0 ? Math.abs((b.x - a.x) / length) * half : 0;
  const frameA = frames[segment];
  const frameB = frames[Math.min(points.length - 1, segment + 1)];
  const reachX = Math.max(spreadX, Math.abs(frameA.offsetX), Math.abs(frameB.offsetX));
  const reachZ = Math.max(spreadZ, Math.abs(frameA.offsetZ), Math.abs(frameB.offsetZ));
  const minX = Math.min(a.x, b.x) - reachX;
  const maxX = Math.max(a.x, b.x) + reachX;
  const minZ = Math.min(a.z, b.z) - reachZ;
  const maxZ = Math.max(a.z, b.z) + reachZ;
  segmentNear.length = 0;
  return settleTerrainInBox(
    minX, maxX, minZ, maxZ,
    terrainIndexCandidatesInBox(minX, maxX, minZ, maxZ, terrainIndex),
    segmentNear,
  );
}

/** How far either side of a vertical-sided polygon's corner (ramp 0) the cross-sections
 * pushOutlineBreaks adds go — terrain.ts's STEP_BREAK_OFFSET, for the same reason. */
const OUTLINE_STEP_OFFSET = 0.06;
/** Up a sharp corner's ridge, no further than this to where its bank tops out: a sliver of
 * a corner tops out further than any road it is under could reach. */
const CORNER_RIDGE_REACH = 60;

/**
 * Cross-sections where a nearby polygon's outline turns inside the ribbon, and a ramp's
 * width either side of each, as parameters along the segment appended to `out`.
 *
 * The break search follows the centreline and both kerbs, and a polygon lying between two
 * of those lines — a verge or a median under a ribbon wider than the road — crosses none of
 * them. No cross-section was ever taken beside it, so it stood through the asphalt however
 * the look across was done. Its outline turning is where the ground across the road starts
 * and stops changing along it, and a ramp further in is where its bank tops out.
 *
 * At a sharp corner the bank tops out further in than a ramp: the two sides' banks meet in
 * a ridge up the corner's bisector, which reaches the full height a ramp over the sine of
 * half the corner's angle from it (CORNER_RIDGE_REACH at most). A grass gore ending in a wedge seven
 * degrees across, its tip under a motorway's right lane, climbed for ten metres between the
 * centreline and the kerb, and the road ran straight from a cross-section at the tip to one
 * past the wedge, under the ridge's shoulder.
 */
function pushOutlineBreaks(
  ax: number, az: number, dx: number, dz: number,
  length: number, half: number, floor: number,
  out: number[],
): void {
  const ux = dx / length;
  const uz = dz / length;
  for (const bounds of segmentNear) {
    // Ground no higher than the floor leaves the road on its class base (gradeHeight).
    if (!(bounds.height > floor)) continue;
    const reach = bounds.ramp > 0 ? bounds.ramp : OUTLINE_STEP_OFFSET;
    const ring = bounds.ring;
    for (let index = 0; index < ring.length; index += 1) {
      const vertex = ring[index];
      const rx = vertex.x - ax;
      const rz = vertex.z - az;
      if (Math.abs(rx * uz - rz * ux) >= half) continue;
      const along = rx * ux + rz * uz;
      if (along <= -reach || along >= length + reach) continue;
      if (along - reach > 0) out.push((along - reach) / length);
      if (along > 0 && along < length) out.push(along / length);
      if (along + reach < length) out.push((along + reach) / length);
      if (!(bounds.ramp > 0)) continue;
      // The corner's two sides, out from it, skipping the closing repeat of the first point.
      const last = ring.length - 1;
      const closed = ring[0].x === ring[last].x && ring[0].z === ring[last].z;
      const before = ring[index > 0 ? index - 1 : closed ? last - 1 : last];
      const after = ring[index < last ? index + 1 : closed ? 1 : 0];
      const px = before.x - vertex.x;
      const pz = before.z - vertex.z;
      const nx = after.x - vertex.x;
      const nz = after.z - vertex.z;
      const lengthP = hypot2(px, pz);
      const lengthN = hypot2(nx, nz);
      if (!(lengthP > 0 && lengthN > 0)) continue;
      // Up the bisector of the angle between the two sides: inside a sharp corner, out from
      // a reflex one, where the extra cross-section is straight and dropped again.
      const cos = Math.max(-1, Math.min(1, (px * nx + pz * nz) / (lengthP * lengthN)));
      const halfSine = Math.sqrt((1 - cos) / 2);
      const bx = px / lengthP + nx / lengthN;
      const bz = pz / lengthP + nz / lengthN;
      const bisector = hypot2(bx, bz);
      if (!(bisector > 0 && halfSine > 0)) continue;
      const top = Math.min(CORNER_RIDGE_REACH, bounds.ramp / halfSine);
      const ridge = along + ((bx / bisector) * ux + (bz / bisector) * uz) * top;
      if (ridge > 0 && ridge < length) out.push(ridge / length);
    }
  }
}

interface DrapedRoadPolyline {
  points: LocalPoint[];
  /** Centreline surface height at each point. */
  elevations: number[];
  /** At-grade height at each point — see RoadElevationSample.grade. */
  grades: number[];
  /** Cross-fall at each point — see RoadElevationSample.tilt. */
  tilts: number[];
  /** Distance along the polyline to each point. */
  distances: number[];
}

/** Scratch for the per-segment break list, reused so draping a road allocates only what it
 * returns. */
const drapeBreaks: number[] = [];
const lateralBreaks: number[] = [];
const ascending = (a: number, b: number) => a - b;

/** Two inserted vertices closer than this are one. The three lines a road is searched
 * along (centre and kerbs) cross a bank a little apart from one another, and a vertex for
 * each is a vertex whose terrain queries buy nothing; a vertical-sided step's pair of
 * breaks is 12cm apart (see terrain.ts), so it survives. */
const DRAPE_MIN_SPACING = 0.1;

/** How far off the straight line through its neighbours an inserted vertex has to be to be
 * worth keeping. Small next to the terrain clearance, so dropping one cannot put the road
 * into the bank. */
const DRAPE_TOLERANCE = 0.002;

/** Indices of the drape samples worth keeping: every input vertex, plus each inserted one
 * at which any of `channels` — the surface, its at-grade height (which deck thickness is
 * measured from) and its cross-fall — actually bends. Greedy, and rechecks every vertex it
 * has already dropped against the longer chord dropping one more would leave, so errors
 * cannot accumulate along a run. */
function simplifiedDrape(
  channels: readonly (readonly number[])[],
  distances: readonly number[],
  original: readonly boolean[],
): number[] {
  const count = distances.length;
  const kept: number[] = [0];
  const onChord = (from: number, to: number, at: number) => {
    const span = distances[to] - distances[from];
    const f = span > 1e-9 ? (distances[at] - distances[from]) / span : 0;
    for (const values of channels) {
      if (Math.abs(values[at] - (values[from] + (values[to] - values[from]) * f)) > DRAPE_TOLERANCE) return false;
    }
    return true;
  };
  for (let index = 1; index < count - 1; index += 1) {
    if (original[index]) { kept.push(index); continue; }
    const anchor = kept[kept.length - 1];
    let straight = true;
    for (let dropped = anchor + 1; dropped <= index && straight; dropped += 1) {
      straight = onChord(anchor, index + 1, dropped);
    }
    if (!straight) kept.push(index);
  }
  if (count > 1) kept.push(count - 1);
  return kept;
}

/** Slope-limited dilation toward peaks: never below `raw`, and any rise is spread over
 * at least `1/maxGrade` meters per meter of height, so a bridge's lift ramps in gently
 * instead of stepping. */
function maxTwoPass(raw: number[], segmentLength: number[], maxGrade: number): number[] {
  const count = raw.length;
  if (count < 2) return raw.slice();
  const left = raw.slice();
  for (let index = 1; index < count; index += 1) {
    left[index] = Math.max(raw[index], left[index - 1] - segmentLength[index - 1] * maxGrade);
  }
  const right = raw.slice();
  for (let index = count - 2; index >= 0; index -= 1) {
    right[index] = Math.max(raw[index], right[index + 1] - segmentLength[index] * maxGrade);
  }
  return raw.map((_, index) => Math.max(left[index], right[index]));
}

/** The dual of `maxTwoPass`: slope-limited erosion toward troughs, never above `cap`.
 * `cap` defaults to `Infinity` almost everywhere (no ceiling) except near a tunnel
 * crossing, where it dips to the required under-clearance height and then loosens back
 * toward `Infinity` at the same `maxGrade` moving away — the tunnel's own approach ramp. */
function minTwoPass(cap: number[], segmentLength: number[], maxGrade: number): number[] {
  const count = cap.length;
  if (count < 2) return cap.slice();
  const left = cap.slice();
  for (let index = 1; index < count; index += 1) {
    left[index] = Math.min(cap[index], left[index - 1] + segmentLength[index - 1] * maxGrade);
  }
  const right = cap.slice();
  for (let index = count - 2; index >= 0; index -= 1) {
    right[index] = Math.min(cap[index], right[index + 1] + segmentLength[index] * maxGrade);
  }
  return cap.map((_, index) => Math.min(left[index], right[index]));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * The upper hull of `heights` along `distances`, read back at every point: the lowest
 * profile over them that never turns from falling back to rising. A bridge's lower bounds
 * dilated (maxTwoPass) are a tent round each lift, a crossing's clearance or the deck
 * clearing its own span, and between two tents the deck sagged back down: a footway on a
 * deck by Centralbron climbed a metre, fell two and climbed two and a half again in 166 m.
 * A deck carries on across instead, rising and falling once, as gently as its highest
 * lift allows. Its slopes are its bounds' own, so it keeps to their grade.
 */
function upperHull(distances: readonly number[], heights: readonly number[]): number[] {
  const count = heights.length;
  const hull: number[] = [];
  for (let index = 0; index < count; index += 1) {
    while (hull.length >= 2) {
      const a = hull[hull.length - 2];
      const b = hull[hull.length - 1];
      // Over the line from the one before it to this point, the last stays on the hull.
      if ((heights[b] - heights[a]) * (distances[index] - distances[a])
        > (heights[index] - heights[a]) * (distances[b] - distances[a])) break;
      hull.pop();
    }
    hull.push(index);
  }
  const out = heights.slice();
  for (let at = 0; at < hull.length - 1; at += 1) {
    const a = hull[at];
    const b = hull[at + 1];
    const span = distances[b] - distances[a];
    for (let index = a + 1; index < b; index += 1) {
      out[index] = Math.max(heights[index], span > 1e-9
        ? lerp(heights[a], heights[b], (distances[index] - distances[a]) / span)
        : Math.max(heights[a], heights[b]));
    }
  }
  return out;
}


/** Height that would apply to `roadId` at `distanceAlong`, read out of its own already
 * (terrain-only) baseline heights before any crossing adjustment — used to size the
 * clearance the *other* side of a crossing needs, without a circular dependency on the
 * other road's still-being-computed final profile. */
function baselineHeightAt(baseline: ArrayLike<number>, cumDist: number[], distanceAlong: number): number {
  if (distanceAlong <= cumDist[0]) return baseline[0];
  const last = cumDist.length - 1;
  if (distanceAlong >= cumDist[last]) return baseline[last];
  for (let index = 1; index <= last; index += 1) {
    if (distanceAlong <= cumDist[index]) {
      const span = cumDist[index] - cumDist[index - 1];
      const t = span > 1e-9 ? (distanceAlong - cumDist[index - 1]) / span : 0;
      return lerp(baseline[index - 1], baseline[index], t);
    }
  }
  return baseline[last];
}

/** The segment index whose span contains `distanceAlong`, so a crossing's clearance
 * requirement can be applied to that segment's own two endpoints. */
function segmentIndexAt(cumDist: number[], distanceAlong: number): number {
  for (let index = 0; index < cumDist.length - 1; index += 1) {
    if (distanceAlong <= cumDist[index + 1]) return index;
  }
  return Math.max(0, cumDist.length - 2);
}

/** Past this, a crossing's footprint along a way is cut off: a way crossing another at a
 * glancing angle would otherwise be lifted or dug the length of a street for it. */
const CROSSING_SPAN_MAX = 30;
/** Clear of the other way's edge either side, so its kerb is under the deck too. */
const CROSSING_SPAN_MARGIN = 1;
/** An inserted vertex this close to one already there is that one. */
const CROSSING_VERTEX_MERGE = 0.5;
/** Vertices put in this far apart either side of a crossing's span, out to as far as a
 * ramp for its clearance runs at the road grade (4.9 m at 6% is 82 m), and only into a
 * segment longer than CROSSING_RAMP_SEGMENT: a way mapped in short segments has the
 * vertices to ramp at already. */
const CROSSING_RAMP_STEP = 20;
const CROSSING_RAMP_REACH = 120;
const CROSSING_RAMP_SEGMENT = 40;

/** Where along a way a crossing asks for its clearance: the stretch over or under the
 * other way's carriageway, `from` to `to`, measured along this one. */
interface CrossingSpan { from: number; to: number }

/** The vertices of a way (by its distances) inside a span: at least the two either side of
 * it, so a span that put no vertex in (it ran over the way's end) still lifts something. */
function spanVertices(distances: readonly number[], span: CrossingSpan): number[] {
  const out: number[] = [];
  for (let vertex = 0; vertex < distances.length; vertex += 1) {
    if (distances[vertex] >= span.from - CROSSING_VERTEX_MERGE && distances[vertex] <= span.to + CROSSING_VERTEX_MERGE) out.push(vertex);
  }
  if (out.length > 0) return out;
  const segment = segmentIndexAt(distances as number[], (span.from + span.to) / 2);
  return [segment, Math.min(distances.length - 1, segment + 1)];
}

/** Unit direction of the segment of `points` that `distanceAlong` falls in. */
function directionAt(points: readonly LocalPoint[], distances: readonly number[], distanceAlong: number): { x: number; z: number } {
  const segment = segmentIndexAt(distances as number[], distanceAlong);
  const a = points[segment];
  const b = points[Math.min(points.length - 1, segment + 1)];
  const length = hypot2(b.x - a.x, b.z - a.z);
  return length > 1e-9 ? { x: (b.x - a.x) / length, z: (b.z - a.z) / length } : { x: 1, z: 0 };
}

/** The stretch of `roadId` a crossing covers: the other way's width across it, widened by
 * how slanting the crossing is, and by `pad` either side. */
function crossingSpan(crossing: RoadCrossing, index: RoadIndex, position: Map<string, number>, pad = 0): CrossingSpan {
  const road = position.get(crossing.roadId)!;
  const other = position.get(crossing.otherRoadId)!;
  const along = directionAt(index.roads[road].points, index.distances[road], crossing.distanceAlong);
  const across = directionAt(index.roads[other].points, index.distances[other], crossing.otherDistanceAlong);
  const sine = Math.abs(along.x * across.z - along.z * across.x);
  const half = Math.min(CROSSING_SPAN_MAX, (index.roads[other].width / 2 + CROSSING_SPAN_MARGIN) / Math.max(sine, 0.05)) + pad;
  const length = index.distances[road][index.distances[road].length - 1];
  return { from: Math.max(0, crossing.distanceAlong - half), to: Math.min(length, crossing.distanceAlong + half) };
}

/**
 * `index` with a vertex put into its ways at each end of every crossing's span, and along a
 * long segment the span is in (CROSSING_RAMP_STEP), and which vertices were put in. Distances along a way are unchanged: the vertices are on its line.
 * They are not nodes (createNodeIndexJob): where two spans' ends fall together, the two
 * ways still cross rather than meet.
 *
 * A crossing's lift or dig used to be applied at the two vertices of the segment it fell in,
 * and a segment of a motorway can be a few hundred metres: the road under a bridge whose
 * junction held it short was dug from the bridge to the edge of the tile, where it stood
 * 10 m under the way it continues as at Gullmarsplan, and a bridge was lifted the whole of
 * a long segment where it needed its clearance over one street.
 */
function withCrossingVertices(index: RoadIndex, spans: Map<number, number[]>): { index: RoadIndex; inserted: Map<number, Set<number>> } {
  const inserted = new Map<number, Set<number>>();
  if (spans.size === 0) return { index, inserted };
  const roads = index.roads.slice();
  const distances = index.distances.slice();
  for (const [position, wanted] of spans) {
    const road = roads[position];
    const own = index.distances[position];
    const length = own[own.length - 1];
    // And along a long segment either side of the span, where the ramp to it runs: a height
    // only bends at a vertex, and the next one past the span on an 800 m segment is its end,
    // so a dig ramped out at 6% came out a straight line from the span to it.
    const ramps: number[] = [];
    for (let at = 0; at < wanted.length; at += 2) {
      for (let step = CROSSING_RAMP_STEP; step <= CROSSING_RAMP_REACH; step += CROSSING_RAMP_STEP) {
        if (wanted[at] - step > 0) ramps.push(wanted[at] - step);
        if (wanted[at + 1] + step < length) ramps.push(wanted[at + 1] + step);
      }
    }
    const isRamp = new Set(ramps.filter((at) => !wanted.includes(at)));
    const cuts = [...new Set([...wanted, ...ramps])].sort((a, b) => a - b);
    const points: LocalPoint[] = [road.points[0]];
    const along: number[] = [0];
    let cut = 0;
    for (let segment = 0; segment < road.points.length - 1; segment += 1) {
      const start = own[segment];
      const end = own[segment + 1];
      const a = road.points[segment];
      const b = road.points[segment + 1];
      while (cut < cuts.length && cuts[cut] < end - CROSSING_VERTEX_MERGE) {
        const at = cuts[cut];
        cut += 1;
        if (at <= along[along.length - 1] + CROSSING_VERTEX_MERGE || at <= start + CROSSING_VERTEX_MERGE) continue;
        if (isRamp.has(at) && end - start < CROSSING_RAMP_SEGMENT) continue;
        const t = (at - start) / (end - start);
        let mine = inserted.get(position);
        if (!mine) inserted.set(position, mine = new Set());
        mine.add(points.length);
        points.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
        along.push(at);
      }
      while (cut < cuts.length && cuts[cut] <= end + CROSSING_VERTEX_MERGE) cut += 1;
      points.push(b);
      along.push(end);
    }
    if (points.length === road.points.length) continue;
    roads[position] = { ...road, points };
    distances[position] = along;
  }
  return { index: { ...index, roads, distances }, inserted };
}

/**
 * Builds one `RoadElevationProfile` per road that actually needs one: any road carrying
 * bridge/tunnel/ford/non-zero-layer evidence, any plain road resolved as the *other*
 * side of one of those roads' crossings (needed to size that crossing's clearance, even
 * though the plain road's own profile stays at its terrain baseline), and any road a
 * lift or dig has to ramp out through to get back to ground level (see
 * `propagateRampsAcrossJunctions`). Every other road — the overwhelming majority in an
 * ordinary city block — never enters this map at all: `buildRoadGeometry` drapes those over
 * the terrain itself (drapeRoadPolyline), at no cost to this builder. See
 * `findRoadCrossings` for why the search itself is bounded the same way.
 *
 * Deterministic and order-independent: every crossing's clearance is sized off both
 * sides' plain terrain-cleared baselines (computed once, lazily, per road), never off
 * another road's own already-adjusted profile — so rebuilding from the same
 * `roads`/`terrain` always yields byte-identical output regardless of road order.
 */
export function* buildRoadElevationProfilesJob(
  inputRoads: WorldRoad[],
  terrain: TerrainClearance[] = [],
  options: {
    clearance?: number;
    maxGrade?: number;
    deckLift?: number;
    baseElevation?: (road: WorldRoad) => number;
    /**
     * The caller's own index over `terrain`, when it has one. This function asks for the
     * ground height once per point of every road it profiles — hundreds to thousands of
     * queries against an array that holds ~1000 landuse polygons — and a linear scan per
     * query was measured as the single dominant cost of the whole build (see
     * `docs/performance/2026-09-04-road-elevation-terrain-index.md`). Omit it and an index
     * is built here instead, which is still far cheaper than scanning; pass the one you
     * already have to skip even that.
     */
    terrainIndex?: TerrainIndex;
    /**
     * Roads that stand on a deck over the water (piers), and the water surface at a point,
     * or null on dry land. Without a deck a pier lay at street height on the water, and
     * anyone walking out along it was in the lake and swam. See PIER_FREEBOARD.
     */
    waterDeck?: {
      carries: (road: WorldRoad) => boolean;
      surfaceAt: (x: number, z: number) => number | null;
    };
    /** Tunnels the world builds a tube for (tunnelScope.ts): dug TUNNEL_DEPTH under the
     * ground along their whole length, with the dig carried out into their approaches. */
    drivableTunnel?: (road: WorldRoad) => boolean;
    /** Marks endpoints sitting on the outer edge of the loaded tile snapshot so cut bridges
     * hold their connected deck height rather than pinning down to water level. */
    boundaryEdge?: (x: number, z: number) => boolean;
    /** Which roads are streets: their junctions are held at grade (isGroundJunction), and
     * one passing under a bridge held short of its clearance is dug for the rest. Paths
     * never are; the caller leaves out what else is not, rails. Without it, every road but
     * a path is. */
    carriageway?: (road: WorldRoad) => boolean;
    /** Which ways carry trains: they meet each other at nodes, and never a road. */
    track?: (road: WorldRoad) => boolean;
    /** Which streets have houses along them: a bridge of one stays level with its doors, and
     * the street under it is dug for the clearance (townBridges). */
    inTown?: (road: WorldRoad) => boolean;
  } = {},
): Generator<void, Map<string, RoadElevationProfile>, void> {
  const clearance = options.clearance ?? CROSSING_VERTICAL_CLEARANCE;
  const terrainIndex = options.terrainIndex ?? buildTerrainIndex(terrain);
  const maxGrade = options.maxGrade ?? ROAD_ELEVATION_MAX_SLOPE;
  const deckLiftCeiling = options.deckLift ?? BRIDGE_MIN_DECK_LIFT;
  const baseElevationOf = options.baseElevation ?? (() => ROAD_BASE_ELEVATION);

  // The road index below has no yield inside it, so it is bracketed instead (11ms over
  // central Stockholm's 3 500 profiled roads). The ramp relaxation further down yields as
  // it goes: bracketed, it was the longest slice left in a build there.
  const found = indexRoads(inputRoads);
  yield;
  // Found on the ways as given, then their spans put into them as vertices: every distance
  // along a way is the same either side of that (withCrossingVertices).
  const crossings = yield* crossingsFromIndexJob(found);
  yield;
  /**
   * Crossings of two plain carriageways near a drivable tunnel, either of which its dig may
   * reach: a street over an approach is cover the tunnel planner roofs, and digs the approach
   * under it (coverCrossings, below). Found now, before anything is dug, for the vertices
   * their spans put into the ways: dug at the two vertices of the segment it fell in, an
   * approach a single segment long was dug from the street to its far end.
   */
  const coverCandidates: RoadCrossing[] = yield* plainCrossingsNearJob(found, (road) => options.drivableTunnel?.(road) === true,
    (road) => getRoadFamily(road.kind) !== 'path' && (options.carriageway?.(road) ?? true));
  const positionOf = new Map(inputRoads.map((road, position) => [road.id, position]));
  /** The stretch of a crossing's upper way lifted level, and inside it the stretch over the
   * other way's carriageway that the deck's curves must leave alone (clearSpans). Level for
   * a curve's reach beyond the carriageway, so rounding the crest at each end of it lowers
   * nothing over the road below: rounded inside the carriageway's stretch, a deck lifted to
   * the exact clearance came out 0.1 m short of it, and kept unrounded there, the curve
   * outside was squeezed into a steeper grade than the ramp's. */
  const spanOf = new Map<RoadCrossing, CrossingSpan>();
  const envelopeOf = new Map<RoadCrossing, CrossingSpan>();
  const cuts = new Map<number, number[]>();
  for (let position = 0; position < crossings.length; position += 1) {
    if (position > 0 && position % PROFILE_CHUNK === 0) yield;
    const crossing = crossings[position];
    if (crossing.resolution === 'unresolved') continue;
    // Only the upper way's entry is lifted ('road'); the lower way's is its mirror.
    const envelope = crossingSpan(crossing, found, positionOf);
    const span = crossing.resolution === 'road' ? crossingSpan(crossing, found, positionOf, DECK_CURVE_REACH) : envelope;
    spanOf.set(crossing, span);
    envelopeOf.set(crossing, envelope);
    const at = positionOf.get(crossing.roadId)!;
    let list = cuts.get(at);
    if (!list) cuts.set(at, list = []);
    list.push(span.from, span.to);
  }
  for (const crossing of coverCandidates) {
    const span = crossingSpan(crossing, found, positionOf);
    const at = positionOf.get(crossing.roadId)!;
    let list = cuts.get(at);
    if (!list) cuts.set(at, list = []);
    list.push(span.from, span.to);
  }
  const { index, inserted } = withCrossingVertices(found, cuts);
  const roads = index.roads;
  yield;
  // Which vertices are junctions is asked of every road a lift or a dig reaches, and the
  // deck bends ask which are nodes at all: one index over every vertex serves both. A
  // snapshot with nothing to lift or dig (no structure, no layer, no pier) needs neither.
  const needsNodes = roads.some((road, position) => hasSeparationEvidence(index.infos[position])
    || options.waterDeck?.carries(road) || options.drivableTunnel?.(road));
  const isCarriageway = (road: WorldRoad) => getRoadFamily(road.kind) !== 'path' && (options.carriageway?.(road) ?? true);
  const trackFlags = options.track ? roads.map((road) => options.track!(road)) : null;
  const isTrack = trackFlags ? (position: number) => trackFlags[position] : undefined;
  const nodesAt: NodeLookup | null = needsNodes ? yield* createNodeIndexJob(roads, inserted, isTrack) : null;
  /** Ways a junction can be pinned on: carriageways on the ground, not a pier and not a
   * tunnel dug along its whole length. Paths are left to follow what they join. */
  const pinnableCache = new Int8Array(roads.length);
  const pinnable = (position: number): boolean => {
    if (pinnableCache[position] === 0) {
      const road = roads[position];
      const info = index.infos[position];
      const ok = info.structure !== 'bridge' && info.structure !== 'tunnel' && info.layer === 0
        && isCarriageway(road)
        && !options.waterDeck?.carries(road) && !options.drivableTunnel?.(road);
      pinnableCache[position] = ok ? 1 : 2;
    }
    return pinnableCache[position] === 1;
  };
  const partners = yield* sideBySideDecks(index);
  yield;
  const released = nodesAt ? releasedDeckJunctions(roads, index.infos, index.distances, nodesAt, partners, pinnable, isCarriageway) : [];
  const isReleased = (point: LocalPoint) => released.some((node) =>
    Math.abs(node.x - point.x) <= JUNCTION_SNAP_METERS && Math.abs(node.z - point.z) <= JUNCTION_SNAP_METERS);
  yield;
  // The real ground each road is measured from, solved once for every bridge and tunnel
  // in range (roadDatum.ts). Everything below works in heights over it.
  const structureDatums = yield* structureDatumsJob(
    roads.map((road, position) => ({ points: road.points, structure: index.infos[position].structure })),
    terrainIndex.elevation,
    options.boundaryEdge,
  );
  const datumOf = new Map<string, Float64Array>();
  const roadIndexById = new Map(roads.map((road, position) => [road.id, position]));
  const roadById = new Map(roads.map((road) => [road.id, road]));
  const baseline = new Map<string, number[]>();
  const cumDist = new Map<string, number[]>();
  const segLengths = new Map<string, number[]>();
  const rawTarget = new Map<string, number[]>();
  const rawCap = new Map<string, number[]>();
  /**
   * Bounds that outrank the two above: a road's height may not climb (`high`) or sink
   * (`low`) faster than its grade away from a ground junction on it (isGroundJunction),
   * where both are its at-grade height. Carried back up a road's neighbours wherever they
   * bind, so a bridge whose approach reaches a junction comes down to meet it rather than
   * stepping. Absent on a road with none.
   */
  const pins = new Map<string, { high: number[]; low: number[] }>();
  const infoById = new Map<string, RoadStructureInfo>();
  const unresolved = new Map<string, RoadCrossing[]>();
  /** Roads a crossing actually moved off their own terrain baseline — the only ones with
   * anything to hand on to a neighbour. The rest of the profiled set (a plain road pulled
   * in only to size a crossing's clearance) sits exactly where the terrain put it, so
   * relaxing it would compute a full pair of slope sweeps to discover it has nothing to
   * say. */
  const offGround = new Set<string>();
  /** Drivable tunnels and every road their dig reaches: the only roads dug under real
   * ground, and the ones a cutting is opened over. */
  const deep = new Set<string>();

  const ensure = (roadId: string): void => {
    if (baseline.has(roadId)) return;
    const road = roadById.get(roadId);
    if (!road) return;
    const base = baseElevationOf(road);
    const heights = road.points.map((point) => groundDefaultHeight(point, terrainIndex, base));
    const distances = index.distances[roadIndexById.get(roadId)!];
    const lengths: number[] = [];
    for (let position = 0; position < distances.length - 1; position += 1) {
      lengths.push(distances[position + 1] - distances[position]);
    }
    baseline.set(roadId, heights);
    datumOf.set(roadId, roadDatum(road.points, structureDatums.get(roadIndexById.get(roadId)!), terrainIndex.elevation));
    cumDist.set(roadId, distances);
    segLengths.set(roadId, lengths);
    rawTarget.set(roadId, heights.slice());
    rawCap.set(roadId, road.points.map(() => Infinity));
    const structure = index.infos[roadIndexById.get(roadId)!].structure;
    if (structure === 'bridge' || structure === 'tunnel') {
      // A deck is never dug under its own grade, and a tube never lifted over it: a tunnel's
      // dig carried out into a bridge-tagged ramp sank the ramps of Centralbron at
      // Tegelbacken 8 m under the ground as the approach to Klaratunneln.
      const open = road.points.map(() => (structure === 'bridge' ? Infinity : -Infinity));
      // A tube no street is cut open to (not drivableTunnel) comes up to the street it meets
      // at its portal, at grade: over real ground that street is never dug for it, and a
      // tube dug to a crossing's clearance at its end left the street standing a storey over
      // it, as the service tunnel at Danvikstull did.
      if (structure === 'tunnel' && terrainIndex.elevation && nodesAt && !options.drivableTunnel?.(road)
        && getRoadFamily(road.kind) !== 'path') {
        const position = roadIndexById.get(roadId)!;
        for (let vertex = 0; vertex < road.points.length; vertex += 1) {
          const portal = nodesAt(road.points[vertex], position, vertex)
            .some((node) => index.infos[node.roadIndex].structure !== 'tunnel');
          if (portal) open[vertex] = heights[vertex];
        }
      }
      pins.set(roadId, structure === 'bridge' ? { high: open, low: heights.slice() } : { high: heights.slice(), low: open });
    } else if (nodesAt) {
      const position = roadIndexById.get(roadId)!;
      let high: number[] | null = null;
      for (let vertex = 0; vertex < road.points.length; vertex += 1) {
        if (!isGroundJunction(roads, index.infos, nodesAt, position, vertex, pinnable)) continue;
        if (released.length && isReleased(road.points[vertex])) continue;
        high ??= road.points.map(() => Infinity);
        high[vertex] = heights[vertex];
      }
      if (high) pins.set(roadId, { high, low: high.map((height) => (height === Infinity ? -Infinity : height)) });
    }
    infoById.set(roadId, structureInfo(road));
    unresolved.set(roadId, []);
  };

  /** The road's height as it stands right now: its lower bounds dilated and its upper
   * bounds eroded, both slope-limited, then intersected. The one place a height is ever
   * read from, so the propagation below and the profiles emitted at the end cannot
   * disagree about what a road's surface currently does. */
  const grades = new Map<string, number>();
  /** The steepest a road's profile climbs or falls: a carriageway's, or a sidewalk's beside
   * one, at `maxGrade`; any other path's steeper (PATH_ELEVATION_MAX_SLOPE). Asked only of
   * the roads a ramp or a dig reaches, and once each. */
  const gradeOf = (roadId: string): number => {
    let grade = grades.get(roadId);
    if (grade !== undefined) return grade;
    grade = maxGrade;
    const road = roadById.get(roadId)!;
    if (getRoadFamily(road.kind) === 'path' && PATH_ELEVATION_MAX_SLOPE > maxGrade) {
      const near = index.bounds[roadIndexById.get(roadId)!];
      const carriageways: WorldRoad[] = [];
      index.grid.forEachNear({
        minX: near.minX - SIDEWALK_SEARCH, maxX: near.maxX + SIDEWALK_SEARCH,
        minZ: near.minZ - SIDEWALK_SEARCH, maxZ: near.maxZ + SIDEWALK_SEARCH,
      }, (other) => {
        const candidate = index.roads[other];
        if (getRoadFamily(candidate.kind) !== 'path') carriageways.push(candidate);
      });
      if (!runsBesideCarriageway(road, carriageways)) grade = PATH_ELEVATION_MAX_SLOPE;
    }
    grades.set(roadId, grade);
    return grade;
  };
  /** The pins' own bounds on a road, slope-limited: the most it may stand at each vertex
   * (`ceiling`) and the least (`floor`). */
  // Kept until the road's pins move (forgetBounds): a road's heights are read once per
  // crossing on it, and a long one has dozens, each of which swept its pins four times.
  const boundsCache = new Map<string, { ceiling: number[]; floor: number[] } | null>();
  const forgetBounds = (roadId: string) => boundsCache.delete(roadId);
  const pinBounds = (roadId: string): { ceiling: number[]; floor: number[] } | null => {
    // Not one that has not been set up yet: its pins are set when it is (ensure).
    if (!baseline.has(roadId)) return computePinBounds(roadId);
    const cached = boundsCache.get(roadId);
    if (cached !== undefined) return cached;
    const bounds = computePinBounds(roadId);
    boundsCache.set(roadId, bounds);
    return bounds;
  };
  const computePinBounds = (roadId: string): { ceiling: number[]; floor: number[] } | null => {
    const pin = pins.get(roadId);
    if (!pin) return null;
    const lengths = segLengths.get(roadId)!;
    const grade = gradeOf(roadId);
    const digGrade = Math.max(grade, DIG_PIN_GRADE);
    const ceiling = minTwoPass(pin.high, lengths, grade);
    const floor = maxTwoPass(pin.low, lengths, digGrade);
    // Away from a pin a road keeps its grade over the ground and in the world both. Over the
    // ground alone, a ramp held to a junction on a hillside took the hill's slope on top of
    // its own: an underpass dug at its 10% from a junction, on ground falling away at 6%,
    // went down at 16%. The same for a structure's own pin, which holds every vertex: a deck
    // kept off its grade only over the ground followed the hillside its datum climbs where
    // it lands, and in the world it is held within the grade of the deck beside it.
    const datum = datumOf.get(roadId)!;
    const inWorld = (values: number[], sign: number) => values.map((value, position) => value + sign * datum[position]);
    // A street on the ground may be as steep as the ground is, though, and never stands on the
    // other side of it for the world's grade alone. Held to a ramp's grade from the junction
    // at the foot of a hill, a street was under the ground by its top, which its neighbours
    // there were dug for in turn: one street dug 4 m under a flyover in Seoul, and every
    // street uphill of it was in a cutting. Held so from the top, it stood in the air at its
    // foot.
    const ground = index.infos[roadIndexById.get(roadId)!].structure === 'ground' ? baseline.get(roadId)! : null;
    const climbs = (limit: number) => (ground
      ? lengths.map((length, position) => Math.max(length, Math.abs(datum[position + 1] - datum[position]) / limit))
      : lengths);
    const worldCeiling = inWorld(minTwoPass(inWorld(pin.high, 1), climbs(grade), grade), -1);
    const worldFloor = inWorld(maxTwoPass(inWorld(pin.low, 1), climbs(digGrade), digGrade), -1);
    return {
      ceiling: ceiling.map((value, position) => {
        const held = Math.min(value, worldCeiling[position]);
        return ground ? Math.max(held, Math.min(value, ground[position])) : held;
      }),
      floor: floor.map((value, position) => {
        const held = Math.max(value, worldFloor[position]);
        return ground ? Math.min(held, Math.max(value, ground[position])) : held;
      }),
    };
  };
  /** The road's height with nothing but its lifts: before its digs and its pins hold it. */
  const liftedHeights = (roadId: string): number[] => maxTwoPass(rawTarget.get(roadId)!, segLengths.get(roadId)!, gradeOf(roadId));
  /** The road's height before its pins hold it. */
  const unpinnedHeights = (roadId: string): number[] => {
    const lengths = segLengths.get(roadId)!;
    const smoothedTarget = liftedHeights(roadId);
    const smoothedCap = erodedCap(roadId, lengths);
    return smoothedTarget.map((value, position) => Math.min(value, smoothedCap[position]));
  };
  const pinned = (heights: number[], bounds: { ceiling: number[]; floor: number[] } | null): number[] => (bounds
    ? heights.map((height, position) => Math.min(Math.max(height, bounds.floor[position]), bounds.ceiling[position]))
    : heights);
  const currentHeights = (roadId: string): number[] => pinned(unpinnedHeights(roadId), pinBounds(roadId));

  /**
   * A road's upper bounds, eroded at the road grade. Over the ground, as a ramp's grade is
   * everywhere else. A tunnel's approach over real ground may also climb at the road grade
   * in the world, whichever lets it out sooner: out of a hillside portal the land falls
   * away, and over the ground alone the approach carried the full dig out under the plain
   * below the hill, three metres down for sixty metres where the real road runs at grade.
   * Where the land rises instead, the climb over the ground is the sooner one, as before.
   */
  const erodedCap = (roadId: string, lengths: number[]): number[] => {
    const cap = rawCap.get(roadId)!;
    const overGround = minTwoPass(cap, lengths, gradeOf(roadId));
    if (!terrainIndex.elevation || !deep.has(roadId) || infoById.get(roadId)!.structure === 'tunnel') return overGround;
    const datum = datumOf.get(roadId)!;
    const inWorld = minTwoPass(cap.map((height, position) => height + datum[position]), lengths, gradeOf(roadId));
    return overGround.map((height, position) => Math.max(height, inWorld[position] - datum[position]));
  };

  /** Raises `roadId`'s lower bound at `vertex` to `height`, and the decks beside it there
   * with it (sideBySideDecks): both vertices of the stretch beside, since a partner is
   * straight between them and a lift at only the nearer would leave it climbing across
   * the middle of the bridge. */
  /** The crossings' reads of a road's heights, kept until the loop lifts or digs it: a
   * long road under an interchange is read once per crossing over it. */
  const crossingReads = new Map<string, number[]>();
  const readHeights = (roadId: string): number[] => {
    let heights = crossingReads.get(roadId);
    if (!heights) crossingReads.set(roadId, heights = currentHeights(roadId));
    return heights;
  };
  const lift = (roadId: string, vertex: number, height: number) => {
    const target = rawTarget.get(roadId)!;
    target[vertex] = Math.max(target[vertex], height);
    crossingReads.delete(roadId);
    for (const link of partners.get(roadId) ?? []) {
      if (link.vertex !== vertex) continue;
      ensure(link.partner);
      crossingReads.delete(link.partner);
      const partnerTarget = rawTarget.get(link.partner);
      if (!partnerTarget) continue;
      partnerTarget[link.from] = Math.max(partnerTarget[link.from], height);
      partnerTarget[link.to] = Math.max(partnerTarget[link.to], height);
      offGround.add(link.partner);
    }
  };

  // Resolve lower structures first so stacked bridges clear the actual lower deck.
  crossings.sort((a, b) => {
    const left = structureInfo(roadById.get(a.roadId)!);
    const right = structureInfo(roadById.get(b.roadId)!);
    return STRUCTURE_RANK[left.structure] - STRUCTURE_RANK[right.structure]
      || left.layer - right.layer || a.roadId.localeCompare(b.roadId);
  });
  yield;
  for (let position = 0; position < crossings.length; position += 1) {
    if (position > 0 && position % PROFILE_CHUNK === 0) yield;
    ensure(crossings[position].roadId);
    ensure(crossings[position].otherRoadId);
  }
  yield;

  /** The span of a crossing on its other way. */
  const mirroredSpan = (crossing: RoadCrossing): CrossingSpan => crossingSpan({
    ...crossing,
    roadId: crossing.otherRoadId,
    otherRoadId: crossing.roadId,
    distanceAlong: crossing.otherDistanceAlong,
    otherDistanceAlong: crossing.distanceAlong,
  }, found, positionOf);
  // The streets under a town's street bridges, dug first: whatever they cannot give, held by
  // a junction near by, the bridge is lifted for below.
  const levelBridges = new Set<string>();
  const clearanceUnder = (roadId: string) => (levelBridges.has(roadId) ? Math.min(clearance, TOWN_CLEARANCE) : clearance);
  /** Crossings of a tram's rails in one of those streets: the street's own crossing is what
   * the bridge clears, and the rails are laid in it once its heights are settled. */
  const inStreet = new Set<RoadCrossing>();
  /** What each level bridge crosses. */
  const crossedBy = new Map<string, RoadCrossing[]>();
  if (options.inTown && terrainIndex.elevation) {
    const under = townBridges(crossings, (roadId) => roadById.get(roadId)!, options.inTown, isCarriageway);
    /** The stretches each street is dug over, along it. */
    const dugOver = new Map<string, CrossingSpan[]>();
    for (const [roadId, over] of under) {
      yield;
      levelBridges.add(roadId);
      crossedBy.set(roadId, over);
      for (const crossing of over) {
        const otherId = crossing.otherRoadId;
        if (!isCarriageway(roadById.get(otherId)!)) {
          if (options.track?.(roadById.get(otherId)!) && over.some((street) => isCarriageway(roadById.get(street.otherRoadId)!)
            && Math.abs(street.distanceAlong - crossing.distanceAlong) <= roadById.get(street.otherRoadId)!.width / 2 + TRACK_IN_STREET)) {
            inStreet.add(crossing);
            ensure(otherId);
          }
          continue;
        }
        const roadDist = cumDist.get(roadId)!;
        const roof = baselineHeightAt(baseline.get(roadId)!, roadDist, crossing.distanceAlong)
          + baselineHeightAt(datumOf.get(roadId)!, roadDist, crossing.distanceAlong) - clearanceUnder(roadId);
        const span = mirroredSpan(crossing);
        const cap = rawCap.get(otherId)!;
        const base = baseline.get(otherId)!;
        const datum = datumOf.get(otherId)!;
        for (const vertex of spanVertices(cumDist.get(otherId)!, span)) {
          const wanted = Math.max(roof, TOWN_LOWEST_BED) - datum[vertex];
          if (wanted >= Math.min(cap[vertex], base[vertex]) - JUNCTION_HEIGHT_EPSILON) continue;
          cap[vertex] = wanted;
          offGround.add(otherId);
          deep.add(otherId);
        }
        crossingReads.delete(otherId);
        const spans = dugOver.get(otherId);
        if (spans) spans.push(span);
        else dugOver.set(otherId, [span]);
      }
    }
    for (const [roadId, spans] of dugOver) {
      const pin = pins.get(roadId);
      stayDownBetween(spans, cumDist.get(roadId)!, datumOf.get(roadId)!, rawCap.get(roadId)!, (vertex) => !!pin && pin.high[vertex] !== Infinity);
    }
    yield;
  }

  // A tagged bridge is a deck whether or not the crossing search found a road beneath it
  // — see BRIDGE_MIN_DECK_LIFT. Crossings read this lift too: an upper deck must
  // clear the lower bridge itself, not the terrain below both of them.
  for (let position = 0; position < roads.length; position += 1) {
    if (position > 0 && position % PROFILE_CHUNK === 0) yield;
    const road = roads[position];
    if (options.waterDeck?.carries(road)) {
      // Clear of the water wherever the deck is over it; the slope sweeps then ramp it
      // down to the quay at the land end like any other lift.
      ensure(road.id);
      const target = rawTarget.get(road.id)!;
      const datum = datumOf.get(road.id)!;
      let lifted = false;
      // The water surface is in the world's own heights; the target is over the datum.
      const decks = road.points.map((point) => {
        const surface = options.waterDeck!.surfaceAt(point.x, point.z);
        return surface === null ? null : surface + PIER_FREEBOARD;
      });
      decks.forEach((deck, index) => {
        // A vertex on land next to one over the water takes its deck height too. The deck is
        // straight between vertices, so lifting only the end over the water left the
        // stretch past the shoreline a ramp up from street height, and on a two-node jetty
        // its first third sat inside the runtime's 10cm swim band: a body walking out fell
        // through the drawn planks into the lake. The step this leaves at the quay is the
        // freeboard at most, which PIER_FREEBOARD already allows for.
        const wanted = (deck ?? Math.max(decks[index - 1] ?? -Infinity, decks[index + 1] ?? -Infinity)) - datum[index];
        if (!(wanted > target[index])) return;
        target[index] = wanted;
        lifted = true;
      });
      if (lifted) offGround.add(road.id);
      continue;
    }
    if (options.drivableTunnel?.(road)) {
      ensure(road.id);
      const cap = rawCap.get(road.id)!;
      const datum = datumOf.get(road.id)!;
      const elevation = terrainIndex.elevation;
      road.points.forEach((point, vertex) => {
        // The ground over the tube in the relief frame: the landuse relief, and on real
        // ground the hill over the line this tunnel's datum runs along between its portals.
        const over = terrainReliefAtIndexed(point, terrainIndex) + (elevation ? elevation.heightAt(point.x, point.z) - datum[vertex] : 0);
        cap[vertex] = Math.min(cap[vertex], over - TUNNEL_DEPTH);
      });
      offGround.add(road.id);
      deep.add(road.id);
      continue;
    }
    if (structureInfo(road).structure !== 'bridge') continue;
    ensure(road.id);
    if (levelBridges.has(road.id)) continue;
    const distances = cumDist.get(road.id);
    if (!distances || distances.length < 2) continue;
    const deckLift = bridgeDeckLift(distances[distances.length - 1], maxGrade, deckLiftCeiling);
    if (deckLift <= JUNCTION_HEIGHT_EPSILON) continue;
    const base = baseline.get(road.id)!;
    for (let position = 0; position < base.length; position += 1) lift(road.id, position, base[position] + deckLift);
    offGround.add(road.id);
  }
  yield;
  // Each bridge's sags filled (upperHull) once all its own lifts are in, and before any
  // deck over it reads its height: the crossings run lowest first, so that is before the
  // first crossing of a higher layer. Filled after, a deck raised under another would
  // have eaten into the clearance the one over it was lifted for. Through the lift, so a
  // deck beside it rises with it.
  const decks = roads
    .filter((road) => structureInfo(road).structure === 'bridge' && !options.waterDeck?.carries(road))
    .map((road) => ({ id: road.id, layer: structureInfo(road).layer }))
    .sort((a, b) => a.layer - b.layer);
  let decksFilled = 0;
  /** Each crossing a road was lifted to clear, to check once the pins have had their say. */
  const lifted: {
    roadId: string; otherId: string; distanceAlong: number; otherDistanceAlong: number; under: CrossingSpan;
  }[] = [];
  /** The stretches of each road a crossing lifted it over, which rounding its bends must not
   * lower: the clearance there is exact, with nothing to spare for a curve. */
  const clearSpans = new Map<string, CrossingSpan[]>();
  /** Each crossing whose lower way, a tunnel, was dug under the other, to dig again once
   * the way over it has been dug itself. */
  const dugUnder: RoadCrossing[] = [];
  /** Digs the tunnel under `crossing` a clearance below the way over it as that way stands,
   * dug or lifted, not at its baseline: under a tube already dug its depth, a roof taken at
   * the tube's baseline was over the tunnel under it, and two tubes crossing at Skärholmen
   * stood at one height. Whether any vertex went deeper. */
  const digUnder = (crossing: RoadCrossing): boolean => {
    const roadId = crossing.roadId;
    const otherId = crossing.otherRoadId;
    const roadDist = cumDist.get(roadId)!;
    const otherDist = cumDist.get(otherId)!;
    const cap = rawCap.get(otherId)!;
    // Per vertex in the world, not once over the crossing: over a span ten metres or more
    // long on a hillside, one height over the ground is a different one in the world at
    // each end of it, and the road was dug or lifted along the slope rather than level.
    const roof = baselineHeightAt(readHeights(roadId), roadDist, crossing.distanceAlong)
      + baselineHeightAt(datumOf.get(roadId)!, roadDist, crossing.distanceAlong) - clearance;
    const otherDatum = datumOf.get(otherId)!;
    let deeper = false;
    for (const vertex of spanVertices(otherDist, mirroredSpan(crossing))) {
      const height = roof - otherDatum[vertex];
      if (height >= cap[vertex] - JUNCTION_HEIGHT_EPSILON) continue;
      cap[vertex] = height;
      deeper = true;
    }
    crossingReads.delete(otherId);
    offGround.add(otherId);
    return deeper;
  };
  const fillDecksUnder = (rank: number, layer: number) => {
    while (decksFilled < decks.length
      && (rank > STRUCTURE_RANK.bridge || (rank === STRUCTURE_RANK.bridge && decks[decksFilled].layer < layer))) {
      const { id } = decks[decksFilled];
      decksFilled += 1;
      const target = rawTarget.get(id);
      if (!target || target.length < 3) continue;
      const filled = upperHull(cumDist.get(id)!, maxTwoPass(target, segLengths.get(id)!, gradeOf(id)));
      for (let vertex = 0; vertex < filled.length; vertex += 1) {
        if (filled[vertex] <= target[vertex] + JUNCTION_HEIGHT_EPSILON) continue;
        lift(id, vertex, filled[vertex]);
        offGround.add(id);
      }
    }
  };
  for (let position = 0; position < crossings.length; position += 1) {
    if (position > 0 && position % PROFILE_CHUNK === 0) yield;
    const crossing = crossings[position];
    const winner = infoById.get(crossing.roadId)!;
    fillDecksUnder(STRUCTURE_RANK[winner.structure], winner.layer);
    if (crossing.resolution === 'unresolved') {
      unresolved.get(crossing.roadId)?.push(crossing);
      continue;
    }
    // Each undirected crossing is emitted twice (once from each road's perspective) —
    // only process the 'road'-side entry so the winner/loser pair below is handled once.
    if (crossing.resolution !== 'road' || inStreet.has(crossing)) continue;

    const roadId = crossing.roadId;
    const otherId = crossing.otherRoadId;
    const otherInfo = infoById.get(otherId)!;
    if (isHiddenGround(infoById.get(roadId)!) || isHiddenGround(otherInfo)) continue;
    const otherBaseline = readHeights(otherId);
    const roadDist = cumDist.get(roadId)!;
    const otherDist = cumDist.get(otherId)!;

    const otherHeightHere = baselineHeightAt(otherBaseline, otherDist, crossing.otherDistanceAlong);
    // The two are over different datums where a bridge spans a street: its own runs between
    // its ends, the street's is the ground there. The clearance is between the two roads as
    // they stand, so each side's target is the other's height brought into its own frame.
    const otherDatumHere = baselineHeightAt(datumOf.get(otherId)!, otherDist, crossing.otherDistanceAlong);

    if (otherInfo.structure === 'tunnel') {
      // The lower side is an explicit tunnel: dig it down, leave the winner (already
      // above by structure/layer) at its own baseline — a plain road doesn't rise just
      // because something tunnels beneath it.
      digUnder(crossing);
      dugUnder.push(crossing);
    } else {
      // No tunnel evidence on the loser: the winner (a bridge, or the higher-layer side
      // of an otherwise plain pair) is the one that physically rises to clear it.
      const floor = otherHeightHere + otherDatumHere + clearanceUnder(roadId);
      const roadDatum = datumOf.get(roadId)!;
      const span = spanOf.get(crossing)!;
      for (const vertex of spanVertices(roadDist, span)) lift(roadId, vertex, floor - roadDatum[vertex]);
      offGround.add(roadId);
      const spans = clearSpans.get(roadId);
      const envelope = envelopeOf.get(crossing)!;
      if (spans) spans.push(envelope);
      else clearSpans.set(roadId, [envelope]);
      lifted.push({
        roadId, otherId, distanceAlong: crossing.distanceAlong, otherDistanceAlong: crossing.otherDistanceAlong, under: mirroredSpan(crossing),
      });
    }
  }
  // The top layer's, which nothing reads from.
  fillDecksUnder(Infinity, Infinity);
  // The crossings ran lowest winner first, which a deck needs (the one over a lower deck
  // reads it filled), but a stack of tubes the other way round: under one dug for a tube
  // over it later, the tube under that was dug against where it had been. Again until no
  // tube goes deeper; a stack is a few tubes deep, so a pass or two.
  for (let pass = 0; pass < TUNNEL_STACK_PASSES; pass += 1) {
    let deeper = false;
    for (const crossing of dugUnder) deeper = digUnder(crossing) || deeper;
    if (!deeper) break;
  }
  crossingReads.clear();

  yield;
  const relaxation = {
    roads, index, nodesAt, roadById, roadIndexById, baseline, rawTarget, rawCap, pins, offGround, deep, ensure,
    liftedHeights, unpinnedHeights, pinBounds, pinned, currentHeights, forgetBounds,
  };
  yield* propagateRampsAcrossJunctions(relaxation, offGround);
  yield;
  // Where a junction held the upper road short of the clearance its crossing asked for, the
  // road under it is dug for the rest: a street rising off a roundabout cannot climb 4.9 m
  // in the 15 m it has, and the road it crosses is in a cutting under it, as Värmdöleden is
  // under the bridge beside the roundabout at Vikdalsvägen. Its own junctions hold the dig
  // the same way, and each dig carried on can leave another crossing short in turn, which
  // the next round digs. Not where the relaxation raised the road under it, as an approach
  // coming down off a higher bridge: dug there, its dig met the approach's lift at the next
  // node and the road stepped eleven metres, as Nynäsvägen did coming off Johanneshovsbron
  // under the bridge at Gullmarsplan. Nor is the upper road lifted again over it: where the
  // lower road is a ramp joining the upper one, as in Klara's interchanges, each lift raised
  // the ramp under it as much, and the two climbed thirty metres. Whatever is still short
  // after SHORTFALL_ROUNDS is left short.
  /** Roads the last round's relaxation moved: only a crossing on one can have changed. */
  let touched: Set<string> | null = null;
  for (let round = 0; round < SHORTFALL_ROUNDS; round += 1) {
    const moved = new Set<string>();
    for (let position = 0; position < lifted.length; position += 1) {
      if (position > 0 && position % PROFILE_CHUNK === 0) yield;
      const { roadId, otherId, distanceAlong, otherDistanceAlong, under } = lifted[position];
      if (touched && !touched.has(roadId) && !touched.has(otherId)) continue;
      const roadDist = cumDist.get(roadId)!;
      const otherDist = cumDist.get(otherId)!;
      const otherDatumHere = baselineHeightAt(datumOf.get(otherId)!, otherDist, otherDistanceAlong);
      const roof = baselineHeightAt(currentHeights(roadId), roadDist, distanceAlong)
        + baselineHeightAt(datumOf.get(roadId)!, roadDist, distanceAlong) - clearanceUnder(roadId);
      const lower = baselineHeightAt(currentHeights(otherId), otherDist, otherDistanceAlong);
      if (lower + otherDatumHere - roof <= SHORTFALL_TOLERANCE) continue;
      if (lower > baselineHeightAt(baseline.get(otherId)!, otherDist, otherDistanceAlong) + SHORTFALL_TOLERANCE) continue;
      // A road on the ground only: a deck under another is lowered by nothing but its own
      // crossings, and capped here it was held under the ramp joining it from the deck over it.
      if (!isCarriageway(roadById.get(otherId)!) || infoById.get(otherId)!.structure !== 'ground') continue;
      const cap = rawCap.get(otherId)!;
      const base = baseline.get(otherId)!;
      const otherDatum = datumOf.get(otherId)!;
      for (const vertex of spanVertices(otherDist, under)) {
        const wanted = roof - otherDatum[vertex];
        if (wanted >= cap[vertex] - JUNCTION_HEIGHT_EPSILON) continue;
        cap[vertex] = wanted;
        if (wanted < base[vertex]) deep.add(otherId);
        moved.add(otherId);
      }
    }
    if (moved.size === 0) break;
    for (const roadId of moved) offGround.add(roadId);
    touched = new Set(moved);
    yield;
    yield* propagateRampsAcrossJunctions(relaxation, moved, touched);
  }
  yield;

  // A street at grade crossing over a tunnel's dug approach, with no node between them, is
  // the cover the tunnel planner roofs it under (tunnelPlan.ts's STREET_COVER_MIN_DEPTH),
  // and a roof needs COVERED_DIG_DEPTH under it. Two plain ways on one layer are an
  // unresolved crossing, which nothing above digs for: where the approach was still ramping
  // up under the street the dig was 1 to 3 m, and the tube's ceiling and portal stood up to
  // 2 m out of the ground beside it (11 portals round Slussen). Dug here, the approach's
  // ramp carries the depth out the way any dig does; a junction holding it at grade still
  // holds it, and what is left short is left short.
  // Of the plain crossings near a drivable tunnel (coverCandidates), those of a street over
  // a way its dig reached.
  const coverCrossings = coverCandidates.filter((crossing) => deep.has(crossing.otherRoadId) && !deep.has(crossing.roadId)
    && !options.drivableTunnel?.(roadById.get(crossing.otherRoadId)!));
  for (const crossing of coverCrossings) ensure(crossing.roadId);
  touched = null;
  for (let round = 0; round < SHORTFALL_ROUNDS && coverCrossings.length; round += 1) {
    const moved = new Set<string>();
    for (let position = 0; position < coverCrossings.length; position += 1) {
      if (position > 0 && position % PROFILE_CHUNK === 0) yield;
      const crossing = coverCrossings[position];
      const streetId = crossing.roadId;
      const approachId = crossing.otherRoadId;
      if (touched && !touched.has(streetId) && !touched.has(approachId)) continue;
      const streetDist = cumDist.get(streetId)!;
      const approachDist = cumDist.get(approachId)!;
      const streetHeight = baselineHeightAt(currentHeights(streetId), streetDist, crossing.distanceAlong);
      // At grade: a street a ramp lifted is a deck over the approach, not a lid on it.
      if (Math.abs(streetHeight - baselineHeightAt(baseline.get(streetId)!, streetDist, crossing.distanceAlong)) > COVER_AT_GRADE) continue;
      const top = streetHeight + baselineHeightAt(datumOf.get(streetId)!, streetDist, crossing.distanceAlong);
      const approachDatum = datumOf.get(approachId)!;
      const depth = top - baselineHeightAt(currentHeights(approachId), approachDist, crossing.otherDistanceAlong)
        - baselineHeightAt(approachDatum, approachDist, crossing.otherDistanceAlong);
      if (depth < COVER_MIN_DEPTH || depth >= COVERED_DIG_DEPTH - SHORTFALL_TOLERANCE) continue;
      ensure(approachId);
      const cap = rawCap.get(approachId)!;
      for (const vertex of spanVertices(approachDist, mirroredSpan(crossing))) {
        const wanted = top - COVERED_DIG_DEPTH - approachDatum[vertex];
        if (wanted >= cap[vertex] - JUNCTION_HEIGHT_EPSILON) continue;
        cap[vertex] = wanted;
        moved.add(approachId);
      }
    }
    if (moved.size === 0) break;
    for (const roadId of moved) offGround.add(roadId);
    touched = new Set(moved);
    yield;
    yield* propagateRampsAcrossJunctions(relaxation, moved, touched);
  }
  yield;

  // Over real ground only a tunnel goes below its grade, and the streets a drivable
  // tunnel's dig is carried out into. The dig a tunnel is given carries out through its
  // portals into the streets that lead to it, as a cut those streets dive into; the
  // terrain model already has the real cut at every portal, and a street dug the crossing
  // clearance below it again was buried five metres under the hillside, out of sight. A
  // drivable tunnel's approach is cut open over it (tunnelPlan.ts), so it is a cutting to
  // drive down rather than a buried street, and only such a dig may do it.
  /** Rails laid in a dug street: in its cutting, with none of their own. */
  const laidInStreet = new Set<string>();
  const dugAllowed = (roadId: string) => laidInStreet.has(roadId) || !terrainIndex.elevation || infoById.get(roadId)!.structure === 'tunnel' || deep.has(roadId);
  const finals = new Map<string, number[]>();
  let sinceYield = 0;
  for (const roadId of baseline.keys()) {
    if (!roadById.has(roadId)) continue;
    if (sinceYield > PROFILE_DRAPE_VERTICES) {
      sinceYield = 0;
      yield;
    }
    const base = baseline.get(roadId)!;
    const heights = currentHeights(roadId);
    finals.set(roadId, dugAllowed(roadId) ? heights : heights.map((height, position) => Math.max(height, base[position])));
    sinceYield += base.length;
  }
  if (nodesAt) yield* closeSeamsJob(finals, roads, roadIndexById, datumOf, cumDist, nodesAt);
  yield;
  if (inStreet.size) {
    // The rails of a tram go down with the street they are set in.
    const streets = [...deep].filter((roadId) => finals.has(roadId) && isCarriageway(roadById.get(roadId)!));
    for (const roadId of finals.keys()) {
      const road = roadById.get(roadId)!;
      if (!options.track?.(road) || infoById.get(roadId)!.structure !== 'ground') continue;
      const heights = finals.get(roadId)!;
      const datum = datumOf.get(roadId)!;
      // Of the lines, so grown by the reach: rails straight down a straight street share no box.
      const { minX, minZ, maxX, maxZ } = index.bounds[roadIndexById.get(roadId)!];
      let laid = false;
      for (const streetId of streets) {
        const street = roadById.get(streetId)!;
        const reach = street.width / 2 + TRACK_IN_STREET;
        if (!boundsOverlap({ minX: minX - reach, minZ: minZ - reach, maxX: maxX + reach, maxZ: maxZ + reach }, index.bounds[roadIndexById.get(streetId)!])) continue;
        const bed = finals.get(streetId)!;
        const bedDatum = datumOf.get(streetId)!;
        const along = cumDist.get(streetId)!;
        road.points.forEach((point, vertex) => {
          const at = nearestAlong(street.points, along, point, reach);
          if (at === null) return;
          const height = baselineHeightAt(bed, along, at) + baselineHeightAt(bedDatum, along, at) - datum[vertex];
          if (height >= heights[vertex]) return;
          heights[vertex] = height;
          laid = true;
        });
      }
      if (laid) laidInStreet.add(roadId);
      yield;
    }
  }

  const profiles = new Map<string, RoadElevationProfile>();
  /** The bridge carriageways fairDeck faired, for the paths beside them to follow. */
  const fairedDecks: string[] = [];
  /** What fairDeck held and kept along each of them, for fairing them again as chains. */
  const fairHolds = new Map<string, { pinned: number[]; kept: readonly { from: number; to: number }[] }>();
  sinceYield = 0;
  for (const roadId of baseline.keys()) {
    const road = roadById.get(roadId);
    if (!road) continue;
    // Each of these runs two slope sweeps over the road (currentHeights) and drapes it over
    // the terrain, which queries the ground under every vertex — so the slice is measured
    // in vertices, not roads: one long arterial is worth dozens of cul-de-sacs. And in the
    // vertices the drape lays down, not the ones it is given: a short road across a wood
    // comes back with ten times as many, and counting its input let one slice run to 50ms.
    if (sinceYield > PROFILE_DRAPE_VERTICES) {
      sinceYield = 0;
      yield;
    }
    const info = infoById.get(roadId)!;
    const base = baseline.get(roadId)!;
    const final = finals.get(roadId)!;
    // Laid over the terrain here rather than when it is drawn, so the vertices physics
    // builds its surface from (profileSurfaceTriangles) are the ones the ribbon is drawn
    // through: a profiled road crossing a bank between two vertices would otherwise be
    // buried in it on screen and driven on as bare bank.
    // Into the world's own heights on the way to the drape, which lays the road over the
    // real ground as well as the relief.
    const datum = datumOf.get(roadId)!;
    // What a dug road is dug from is the ground over it, not its datum. A tunnel's datum is
    // the line between its portals, and under a hill that line runs well below the ground:
    // a tube left on it was not dug by its datum's measure, so the drape laid it at grade,
    // on top of the hill, and the tube's walls and roof stood up along a street there.
    const ground = dugAllowed(roadId) && terrainIndex.elevation ? terrainIndex.elevation : null;
    const draped = drapeRoadPolyline(road.points, road.width, baseElevationOf(road), terrainIndex, {
      heights: final.map((height, position) => height + datum[position]),
      baselines: base.map((height, position) => height + (ground
        ? Math.max(datum[position], ground.heightAt(road.points[position].x, road.points[position].z))
        : datum[position])),
    }, { elevationBreaks: true });
    sinceYield += Math.max(road.points.length, draped.points.length);
    let samples: RoadElevationSample[] = draped.points.map((point, position) => ({
      distanceAlong: draped.distances[position],
      point,
      height: draped.elevations[position],
      grade: draped.grades[position],
      tilt: draped.tilts[position],
    }));
    // A deck's bends rounded (deckCurves.ts) here, where they are laid, so the ribbon, the
    // deck sheet and physics all read the one curve; held where another way meets it,
    // whose end is at the height it was.
    if (nodesAt && info.structure === 'bridge') {
      // A bridge faired whole (deckFairing.ts), held only where a carriageway meets it:
      // held at every path and stair too, the deck kept the hump it had at each of them.
      const distances = cumDist.get(roadId)!;
      const position = roadIndexById.get(roadId)!;
      const held = road.points.flatMap((point, vertex) => {
        const meeting = nodesAt(point, position, vertex)
          .filter((node) => node.roadIndex !== position && isCarriageway(roads[node.roadIndex]));
        // A ramp meeting it alone is faired too, and eased onto it after
        // (settleOnFairedDecks); the ground holds a deck where it meets it, and so does a
        // junction of decks, whose ends could not all follow it.
        const holds = meeting.some((node) => index.infos[node.roadIndex].structure !== 'bridge') || meeting.length >= 2;
        return holds ? [distances[vertex]] : [];
      });
      samples = fairDeck(samples, baseElevationOf(road), held, clearSpans.get(roadId));
      if (isCarriageway(road)) {
        fairedDecks.push(roadId);
        fairHolds.set(roadId, { pinned: held, kept: clearSpans.get(roadId) ?? [] });
      }
    } else if (nodesAt && deckBends(samples, baseElevationOf(road)).length > 0) {
      const distances = cumDist.get(roadId)!;
      const position = roadIndexById.get(roadId)!;
      const held = road.points.flatMap((point, vertex) => (nodesAt(point, position, vertex).length > 0 ? [distances[vertex]] : []));
      samples = roundDeckBends(samples, baseElevationOf(road), held, clearSpans.get(roadId));
    }
    profiles.set(roadId, {
      roadId,
      structure: info.structure,
      layer: info.layer,
      width: road.width,
      samples,
      unresolvedCrossings: unresolved.get(roadId) ?? [],
      ...(levelBridges.has(roadId) ? { level: true as const } : {}),
      ...(deep.has(roadId) ? { tunnel: options.drivableTunnel?.(road) ? 'tube' as const : 'approach' as const } : {}),
    });
  }
  yield;
  // First of all, whether or not there is a deck: what is evened out after is evened from here.
  yield* levelLandingsJob(profiles, roads, crossings, {
    snap: JUNCTION_SNAP_METERS,
    isCarriageway: (roadId) => {
      const road = roadById.get(roadId);
      return !!road && isCarriageway(road);
    },
  });
  if (fairedDecks.length) {
    fairDeckChains(profiles, fairedDecks, fairHolds, (roadId) => baseElevationOf(roadById.get(roadId)!));
    yield;
    yield* lowerOverliftedRoadsJob(profiles, crossings, { snap: JUNCTION_SNAP_METERS, slope: ROAD_ELEVATION_MAX_SLOPE, clearance: CROSSING_VERTICAL_CLEARANCE },
      (roadId) => isCarriageway(roadById.get(roadId)!));
    yield* levelPairedDecks(profiles, fairedDecks, partners, fairHolds, (roadId) => roadById.get(roadId), crossings, (roadId) => isCarriageway(roadById.get(roadId)!));
    yield* settleOnFairedDecks(profiles, fairedDecks, (roadId) => {
      const road = roadById.get(roadId)!;
      return { base: baseElevationOf(road), carriageway: isCarriageway(road) };
    });
    yield* levelPairedApproachesJob(profiles, crossings, {
      snap: JUNCTION_SNAP_METERS,
      clearance: CROSSING_VERTICAL_CLEARANCE,
      isCarriageway: (roadId) => {
        const road = roadById.get(roadId);
        return !!road && isCarriageway(road);
      },
      sameRoad: (roadId, otherId) => sameRoad(roadById.get(roadId)!, roadById.get(otherId)!),
      roads,
    });
    yield* levelMergingRoadsJob(profiles, crossings, {
      snap: JUNCTION_SNAP_METERS,
      clearance: CROSSING_VERTICAL_CLEARANCE,
      isCarriageway: (roadId) => {
        const road = roadById.get(roadId);
        return !!road && isCarriageway(road);
      },
    });
    yield* levelStreetMouthsJob(profiles, crossings, {
      snap: JUNCTION_SNAP_METERS,
      isCarriageway: (roadId) => {
        const road = roadById.get(roadId);
        return !!road && isCarriageway(road);
      },
    });
    yield* layDeckFootwaysJob(profiles, crossings, {
      snap: JUNCTION_SNAP_METERS,
      roads,
      roleOf: (roadId) => {
        const road = roadById.get(roadId);
        if (!road) return 'other';
        if (isCarriageway(road)) return 'street';
        if (getRoadFamily(road.kind) !== 'path' || road.kind === PIER_KIND) return 'other';
        return road.steps ? 'steps' : 'path';
      },
    });
  }
  // Last of what moves a height: everything above settles where two ways' ends stand.
  if (nodesAt) yield* roundJointsJob(profiles, roads, roadIndexById, cumDist, nodesAt, clearSpans, isCarriageway, baseElevationOf);
  yield* joinLooseEndsJob(profiles, roads, {
    isCarriageway,
    layOnGround: (road) => {
      const { points, distances, elevations, grades, tilts } = drapeRoadPolyline(road.points, road.width, baseElevationOf(road), terrainIndex, undefined, { elevationBreaks: true });
      return points.map((point, at) => ({ point, distanceAlong: distances[at], height: elevations[at], grade: grades[at], tilt: tilts[at] }));
    },
  });
  yield* trimJoinedStubs(profiles, (roadId) => baseElevationOf(roadById.get(roadId)!));
  yield* settleJob(profiles, (roadId) => isCarriageway(roadById.get(roadId)!) && roadById.get(roadId)!.kind !== PIER_KIND);
  for (const [roadId, over] of crossedBy) {
    const profile = profiles.get(roadId);
    if (!profile || profile.samples.length < 2) continue;
    profile.samples = markOver(profile.samples, profile.width, over.map((crossing) => {
      const other = roadById.get(crossing.otherRoadId)!;
      const along = directionAt(roadById.get(roadId)!.points, cumDist.get(roadId)!, crossing.distanceAlong);
      const across = directionAt(other.points, cumDist.get(crossing.otherRoadId)!, crossing.otherDistanceAlong);
      return { along: crossing.distanceAlong, width: other.width, sine: Math.abs(along.x * across.z - along.z * across.x) };
    }));
    easeOffEnds(profile);
    if (terrainIndex.elevation) tiltWithGround(profile, terrainIndex.elevation);
  }
  return profiles;
}

/** A road this little over the ground lies on it, metres; and from the second up it stands as
 * high as it was built. */
const SETTLED_LIFT = 0.1;
const STANDING_LIFT = 0.5;
/** Up to this the ground's surface draws the road, at the ground (surfaceWays.ts's
 * GRADE_TOLERANCE): left over it, the deck that goes on from there began with a step. */
const DRAWN_ON_GROUND = 0.05;

/**
 * Roads that hover a few centimetres laid on the ground. A bridge is a straight line between
 * its ends and the ground under them is not, so a deck level with the street began two to nine
 * centimetres over it: a line across the asphalt and round the pavement at every such bridge,
 * its slab's edge seen from the side. Between the two heights the lift comes in evenly.
 */
function* settleJob(profiles: ReadonlyMap<string, RoadElevationProfile>, isCarriageway: (roadId: string) => boolean): Generator<void, void, void> {
  let work = 0;
  for (const [roadId, profile] of profiles) {
    if (!isCarriageway(roadId)) continue;
    work += profile.samples.length;
    for (const [index, sample] of profile.samples.entries()) {
      if (sample.grade === undefined) continue;
      const lift = sample.height - sample.grade;
      if (lift <= 0 || lift >= STANDING_LIFT) continue;
      const settled = Math.max(0, lift - SETTLED_LIFT) * STANDING_LIFT / (STANDING_LIFT - SETTLED_LIFT);
      profile.samples[index] = { ...sample, height: sample.grade + (settled < DRAWN_ON_GROUND ? 0 : settled) };
    }
    if (work > 4_000) {
      work = 0;
      yield;
    }
  }
}

/** How fast a level bridge comes up off the street at an end that lies on it, metres a metre. */
const EASE_GRADE = 0.025;

/**
 * A level bridge that stands a little over the ground in its middle, coming up over the length
 * of its deck. Where the ground falls away it did so in its last two metres, and its pavement
 * ended eight centimetres over the street's, in a step to trip on. It lies on the ground as far
 * as it is street (townBridges.ts's markOver), not only at its very end: a deck begun four
 * centimetres up drew a line across the pavement at Kungsgatan.
 */
export function easeOffEnds(profile: Pick<RoadElevationProfile, 'samples'>): void {
  const { samples } = profile;
  const liftOf = ({ height, grade }: RoadElevationSample) => height - (grade ?? height);
  /** How far in from an end that lies on the ground the bridge is street, or null at one that does not. */
  const streetTo = (inward: readonly RoadElevationSample[]): number | null => {
    if (Math.abs(liftOf(inward[0])) >= DRAWN_ON_GROUND) return null;
    const deck = inward.findIndex((sample) => sample.over);
    const street = inward.slice(0, Math.max(deck, 1));
    return (street.some((sample) => liftOf(sample) >= STANDING_LIFT) ? inward[0] : street[street.length - 1]).distanceAlong;
  };
  const start = streetTo(samples) ?? -Infinity;
  const end = streetTo([...samples].reverse()) ?? Infinity;
  profile.samples = samples.map((sample) => {
    const lift = liftOf(sample);
    if (lift <= 0 || lift >= STANDING_LIFT) return sample;
    const eased = Math.min(lift, Math.max(0, Math.min(sample.distanceAlong - start, end - sample.distanceAlong)) * EASE_GRADE);
    return eased === lift ? sample : { ...sample, height: sample.height - lift + (!sample.over && eased < DRAWN_ON_GROUND ? 0 : eased) };
  });
}

/** A level bridge leaning across as the ground does where it lies on it: held level, one of its
 * pavements began two centimetres under the street's and the other as much over it. */
function tiltWithGround(profile: RoadElevationProfile, ground: { heightAt(x: number, z: number): number }): void {
  const { samples, width } = profile;
  profile.samples = samples.map((sample, index) => {
    const share = 1 - (sample.height - (sample.grade ?? sample.height)) / STANDING_LIFT;
    if (share <= 0) return sample;
    const from = samples[Math.max(0, index - 1)].point;
    const to = samples[Math.min(samples.length - 1, index + 1)].point;
    const length = hypot2(to.x - from.x, to.z - from.z) || 1;
    const outX = (-(to.z - from.z) / length) * (width / 2);
    const outZ = ((to.x - from.x) / length) * (width / 2);
    const { x, z } = sample.point;
    return { ...sample, tilt: Math.min(1, share) * (ground.heightAt(x + outX, z + outZ) - ground.heightAt(x - outX, z - outZ)) };
  });
}

/** An end this far over its grade is up on a ramp or a deck, where its stub is a slab
 * that is drawn and stood on. */
const STUB_LIFT = 0.05;
/** Two ends this close in height carry one road on, rather than pass on two levels. */
const STUB_LEVEL = 0.1;
/** Turning further than this onto the next way, a way keeps its full stub (30 degrees):
 * the corner outside the bend is open that wide only a full stub closes it. */
const STUB_MAX_TURN = Math.cos((30 * Math.PI) / 180);
/** Overlap kept past what closes the bend, for the two ends' own mismatch. */
const STUB_MARGIN = 0.25;
/** Grid cells for the lifted ends, each filed over the 1.5m its node spans. */
const STUB_CELL_METERS = 2;
/** Profiles whose samples are looked up between two yields. */
const STUB_PROFILES_PER_YIELD = 256;

/**
 * Cuts the stub short at every lifted end that carries straight on into another profiled
 * way at its height, to what the bend between the two needs.
 *
 * A stub stands flat at its end's height for half the road's width, 6.8m on a motorway, to
 * close the hairline or the corner two ways leave where they meet. Up on a ramp the way it
 * reaches over keeps climbing or falling under it, so the stub stood over that way's
 * surface by its grade times the stub: up to 41cm where the motorway climbs onto its
 * bridge at the start. Its end wall was a dark ledge across the carriageway, and since
 * physics stands on the highest surface, a step under the wheels. Where the two carry
 * straight on their end sections lie on each other and no stub is needed; through a bend,
 * one as long as the corner outside it.
 *
 * Left whole: an end at grade, which dissolves into whatever it meets; one meeting nothing
 * at its height; one where a third way runs through the node; one turning more than
 * STUB_MAX_TURN onto any way it meets.
 */
/**
 * The faired bridge carriageways that run on end to end into each other, two ways to a
 * joint and no third, faired again as the one deck they are (fairDeckChain).
 */
function fairDeckChains(
  profiles: Map<string, RoadElevationProfile>,
  faired: readonly string[],
  holds: ReadonlyMap<string, { pinned: number[]; kept: readonly { from: number; to: number }[] }>,
  baseOf: (roadId: string) => number,
): void {
  const endPoint = (roadId: string, atStart: boolean) => {
    const samples = profiles.get(roadId)!.samples;
    return samples[atStart ? 0 : samples.length - 1].point;
  };
  const ends: Array<{ roadId: string; atStart: boolean; point: LocalPoint }> = [];
  for (const roadId of faired) {
    const samples = profiles.get(roadId)?.samples;
    if (!samples || samples.length < 2) continue;
    for (const atStart of [true, false]) ends.push({ roadId, atStart, point: endPoint(roadId, atStart) });
  }
  // By distance, not by a rounded key: two ends a few centimetres apart can round into
  // neighbouring cells, and a deck cut there was faired as two.
  const endGrid = createSpatialGrid(ends, (end) => ({
    minX: end.point.x - JUNCTION_SNAP_METERS, maxX: end.point.x + JUNCTION_SNAP_METERS,
    minZ: end.point.z - JUNCTION_SNAP_METERS, maxZ: end.point.z + JUNCTION_SNAP_METERS,
  }), { cellMeters: 8 });
  const probe = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  /** The way across the joint at `roadId`'s end, if exactly one other carries on there. */
  const across = (roadId: string, atStart: boolean): { roadId: string; atStart: boolean } | null => {
    const point = endPoint(roadId, atStart);
    probe.minX = probe.maxX = point.x;
    probe.minZ = probe.maxZ = point.z;
    const met: Array<{ roadId: string; atStart: boolean }> = [];
    endGrid.forEachNear(probe, (end) => {
      if (hypot2(end.point.x - point.x, end.point.z - point.z) <= JUNCTION_SNAP_METERS && !met.includes(end)) met.push(end);
    });
    if (met.length !== 2) return null;
    return met.find((end) => end.roadId !== roadId) ?? null;
  };
  const visited = new Set<string>();
  for (const roadId of faired) {
    if (visited.has(roadId) || !profiles.has(roadId)) continue;
    // Back to the chain's first way, then forward along it.
    let first = roadId;
    let firstReversed = false;
    for (let guard = 0; guard < faired.length; guard += 1) {
      const back = across(first, !firstReversed);
      if (!back || back.roadId === roadId) break;
      first = back.roadId;
      firstReversed = back.atStart;
    }
    const parts: Array<{ roadId: string; reversed: boolean }> = [];
    let current: { roadId: string; reversed: boolean } | null = { roadId: first, reversed: firstReversed };
    while (current && !visited.has(current.roadId)) {
      visited.add(current.roadId);
      parts.push(current);
      const next = across(current.roadId, current.reversed);
      current = next ? { roadId: next.roadId, reversed: !next.atStart } : null;
    }
    if (parts.length < 2) continue;
    const results = fairDeckChain(parts.map(({ roadId: id, reversed }) => ({
      samples: profiles.get(id)!.samples,
      reversed,
      pinned: holds.get(id)?.pinned ?? [],
      kept: holds.get(id)?.kept ?? [],
    })), baseOf(parts[0].roadId));
    parts.forEach(({ roadId: id }, index) => { profiles.get(id)!.samples = results[index]; });
  }
}

/** A change of grade between two ways' ends less than this is left alone, as along one way. */
const JOINT_BEND = 0.02;
/** How far a way's own grade at its end is measured over, metres. */
const JOINT_GRADE_REACH = 4;
/** Joints rounded between two yields. */
const JOINTS_PER_YIELD = 32;

/**
 * Rounds the bend where a carriageway off the ground carries on into one other: a bridge
 * into its ramp, a ramp into the street beyond, one stretch of a cutting into the next. Each way was
 * shaped with its ends held, so whatever bend is left between two of them stands in one
 * line across the road at the joint, up to 20 in 100, however smooth each is by itself.
 *
 * Only where the two are alone there and level: a third way at the node, a path too, meets
 * them at the height they have, and is left the road it was fitted to. The same goes for
 * the nodes along either, which stay where they are.
 */
function* roundJointsJob(
  profiles: Map<string, RoadElevationProfile>,
  roads: readonly WorldRoad[],
  roadIndexById: ReadonlyMap<string, number>,
  cumDist: ReadonlyMap<string, number[]>,
  nodesAt: NodeLookup,
  clearSpans: ReadonlyMap<string, readonly { from: number; to: number }[]>,
  isCarriageway: (road: WorldRoad) => boolean,
  baseElevationOf: (road: WorldRoad) => number,
): Generator<void, void, void> {
  /** The grade leaving `roadId`'s end, upwards positive. */
  const gradeFrom = (samples: readonly RoadElevationSample[], atStart: boolean): number => {
    const end = samples[atStart ? 0 : samples.length - 1];
    for (let step = 1; step < samples.length; step += 1) {
      const sample = samples[atStart ? step : samples.length - 1 - step];
      const run = Math.abs(sample.distanceAlong - end.distanceAlong);
      if (run >= JOINT_GRADE_REACH || step === samples.length - 1) return run > 1e-6 ? (sample.height - end.height) / run : 0;
    }
    return 0;
  };
  /** The nodes along `roadId` near enough its end to be moved with it, the end's own left out. */
  const heldNear = (roadId: string, atStart: boolean): number[] => {
    const position = roadIndexById.get(roadId)!;
    const points = roads[position].points;
    const distances = cumDist.get(roadId)!;
    const end = atStart ? 0 : points.length - 1;
    const held: number[] = [];
    for (let step = 1; step < points.length; step += 1) {
      const vertex = atStart ? step : end - step;
      if (Math.abs(distances[vertex] - distances[end]) > 2 * DECK_CURVE_REACH) break;
      if (nodesAt(points[vertex], position, vertex).length > 0) held.push(distances[vertex]);
    }
    return held;
  };
  // Not a tube: it keeps the depth it was dug to, which is headroom under what it was dug
  // beneath, and rounding the dip at its mouth would raise its floor.
  const shaped = (road: WorldRoad) => isCarriageway(road) && road.structure !== 'tunnel';
  const joints: Array<{ roadId: string; atStart: boolean; otherId: string; otherAtStart: boolean }> = [];
  for (const [roadId, profile] of profiles) {
    const position = roadIndexById.get(roadId);
    if (position === undefined || !shaped(roads[position])) continue;
    const points = roads[position].points;
    for (const atStart of [true, false]) {
      const vertex = atStart ? 0 : points.length - 1;
      const met = nodesAt(points[vertex], position, vertex);
      if (met.length !== 1) continue;
      const other = roads[met[0].roadIndex];
      const otherAtStart = met[0].vertex === 0;
      // Once for the pair, and only end to end.
      if (other.id <= roadId || !shaped(other)) continue;
      if (!otherAtStart && met[0].vertex !== other.points.length - 1) continue;
      const next = profiles.get(other.id);
      if (!next || profile.samples.length < 2 || next.samples.length < 2) continue;
      const end = profile.samples[atStart ? 0 : profile.samples.length - 1];
      const start = next.samples[otherAtStart ? 0 : next.samples.length - 1];
      if (Math.abs(end.height - start.height) > STUB_LEVEL) continue;
      if (Math.abs(gradeFrom(profile.samples, atStart) + gradeFrom(next.samples, otherAtStart)) <= JOINT_BEND) continue;
      joints.push({ roadId, atStart, otherId: other.id, otherAtStart });
    }
  }
  yield;
  // By id, not in the order the roads came in: a short way's two joints reach each other.
  joints.sort((a, b) => (a.roadId === b.roadId ? Number(b.atStart) - Number(a.atStart) : a.roadId < b.roadId ? -1 : 1));
  for (let index = 0; index < joints.length; index += 1) {
    const { roadId, atStart, otherId, otherAtStart } = joints[index];
    const profile = profiles.get(roadId)!;
    const next = profiles.get(otherId)!;
    const base = baseElevationOf(roads[roadIndexById.get(roadId)!]);
    [profile.samples, next.samples] = reshapeAsOne([
      { samples: profile.samples, reversed: atStart, pinned: heldNear(roadId, atStart), kept: clearSpans.get(roadId) ?? [] },
      { samples: next.samples, reversed: !otherAtStart, pinned: heldNear(otherId, otherAtStart), kept: clearSpans.get(otherId) ?? [] },
    ], (samples, pinned, kept, [joint]) => roundJoint(samples, base, joint, pinned, kept));
    if ((index + 1) % JOINTS_PER_YIELD === 0) yield;
  }
}

/** The steepest a deck raised to the one beside it (levelPairedDecks) is eased back to its
 * own height toward an end it lands on: a sixth of the road grade, gentle enough that the
 * easing is no hump of its own (at a third, two of the Essinge decks had one). */
const PAIRED_EASE_GRADE = ROAD_ELEVATION_MAX_SLOPE / 6;
/** Raises smaller than this are left: under a centimetre is no step between two decks. */
const PAIRED_MIN_RAISE = 0.01;
/** Two decks of one road side by side further apart than this in height are not one deck
 * faired apart but two at their own levels, one carried over something the other passes
 * under. A crossing's clearance: the most a lift handed to one of them asks. */
const PAIRED_MAX_RAISE = CROSSING_VERTICAL_CLEARANCE;
/** Unless it runs beside the other for this share of its length: then they are the two
 * carriageways of one bridge, and the lower has only sagged. Both of Gröndal's cross the
 * hill at 35 m, and over the valley past it one stayed at 36 and the other fell to 28.7. */
const PAIRED_WHOLE_SHARE = 0.8;
/** From this much, metres, such a deck is put on the other's line and eased only by where it
 * is held. Under it, the gentler easing all along is less of a hump than the gap is a step. */
const PAIRED_TRACK_RAISE = 1.5;
/** The most such a deck is raised, metres: past it, the map has drawn two bridges. At 12,
 * Gröndal's own two stood on the brink of it, and a metre of levelled ground under one
 * shore dropped its southbound deck 13 m under the northbound. */
const PAIRED_FAR_RAISE = 20;
/** How far past the edges of a deck over it a raised one is held down, metres. */
const PAIRED_OVER_REACH = 6;
/** The share of that raise it has to reach, or it is raised as any other pair is. */
const PAIRED_FAR_REACHED = 0.8;
/** A deck to be raised this much where it forks takes the two it forks into up with it,
 * metres: under it, the joint's own easing does. */
const PAIRED_FORK_RAISE = 1;
/** What a hold or a deck over may take off such a raise before it is given up, metres. */
const PAIRED_FORK_SLACK = 0.1;
/** How much more steeply than its own line such a deck may dip under what passes over it. */
const PAIRED_FORK_DIP = 0.08;
/** How steeply a deck so raised may climb from a place it is held. Between, it is on the
 * other deck's line and as smooth as that. */
const PAIRED_FAR_GRADE = ROAD_ELEVATION_MAX_SLOPE;
/** Most passes made settling the raises at the joints of decks run end to end. */
const PAIRED_JOINT_PASSES = 6;
/** A deck brought up to the others at a joint is eased over at least this far, metres, and no
 * steeper than this over its own line where there is room. */
const PAIRED_JOINT_EASE = 24;
const PAIRED_JOINT_GRADE = 0.03;

/**
 * Each faired bridge carriageway raised to the one beside it wherever that one stands
 * higher, so the two carriageways of one bridge are one deck at one height.
 *
 * They take each other's lifts at their vertices (sideBySideDecks), but a way's vertices
 * are where the map put them: Västerbron's southbound carriageway has none for 200 m where
 * the northbound has one over Långholmsgatan, and between them the two decks were faired
 * apart by up to 0.84 m. More than bridgeDecks.ts's SAME_LEVEL, they were two decks with a
 * parapet down the middle and a gap to the water between. The higher one is kept, not the
 * mean, so neither loses clearance over what it crosses.
 *
 * Eased back to the deck's own height toward an end where it lands on the street, which
 * holds it; where it runs on into another faired deck (a way cut at a tile's edge), the
 * two are raised alike at the joint, by the lesser of their raises there. Never into the
 * clearance of what passes over it. Exported for its tests.
 */
export function* levelPairedDecks(
  profiles: Map<string, RoadElevationProfile>,
  faired: readonly string[],
  partners: ReadonlyMap<string, readonly DeckPartner[]>,
  holds: ReadonlyMap<string, { pinned: number[] }>,
  roadOf: (roadId: string) => WorldRoad | undefined,
  crossings: readonly RoadCrossing[],
  isCarriageway: (roadId: string) => boolean = () => true,
): Generator<void, void> {
  const fairedIds = new Set(faired);
  /** Decks raised further than PAIRED_MAX_RAISE, which come on at PAIRED_FAR_GRADE. */
  const far = new Set<string>();
  /** The height of `deck` beside `point` running along (tx, tz), or null if it is not
   * beside it there. */
  const besideHeight = (deck: RoadElevationProfile, point: LocalPoint, tx: number, tz: number, width: number): number | null => {
    let best: { distance: number; height: number } | null = null;
    const samples = deck.samples;
    for (let index = 1; index < samples.length; index += 1) {
      const a = samples[index - 1];
      const b = samples[index];
      const span = hypot2(b.point.x - a.point.x, b.point.z - a.point.z);
      if (span < 1e-6) continue;
      const ux = (b.point.x - a.point.x) / span;
      const uz = (b.point.z - a.point.z) / span;
      if (Math.abs(ux * tx + uz * tz) < SIDE_BY_SIDE_COSINE) continue;
      // With the slack sideBySideDecks allows: a point beside a bend in the other deck falls
      // in the wedge between its two segments, past the end of each.
      const t = (point.x - a.point.x) * ux + (point.z - a.point.z) * uz;
      if (t < -SIDE_BY_SIDE_SLACK || t > span + SIDE_BY_SIDE_SLACK) continue;
      const clamped = Math.max(0, Math.min(span, t));
      const distance = hypot2(a.point.x + ux * clamped - point.x, a.point.z + uz * clamped - point.z);
      if (distance - width / 2 - deck.width / 2 > SIDE_BY_SIDE_DECK_GAP) continue;
      if (!best || distance < best.distance) best = { distance, height: lerp(a.height, b.height, clamped / span) };
    }
    return best ? best.height : null;
  };
  const raises = new Map<string, number[]>();
  let work = 0;
  for (const roadId of faired) {
    const deck = profiles.get(roadId);
    const links = partners.get(roadId);
    if (!deck || !links || deck.samples.length < 2) continue;
    const road = roadOf(roadId);
    const beside = [...new Set(links.map((link) => link.partner))]
      .filter((id) => {
        const other = roadOf(id);
        return fairedIds.has(id) && !!road && !!other && sameRoad(road, other);
      })
      .map((id) => profiles.get(id))
      .filter((profile): profile is RoadElevationProfile => !!profile && profile.samples.length >= 2);
    if (!beside.length) continue;
    const samples = deck.samples;
    const raise = samples.map(() => 0);
    let any = false;
    let besideCount = 0;
    for (let index = 0; index < samples.length; index += 1) {
      const a = samples[Math.max(0, index - 1)].point;
      const b = samples[Math.min(samples.length - 1, index + 1)].point;
      const length = hypot2(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      let found = false;
      for (const other of beside) {
        const height = besideHeight(other, samples[index].point, (b.x - a.x) / length, (b.z - a.z) / length, deck.width);
        if (height !== null && height - samples[index].height > raise[index]) raise[index] = height - samples[index].height;
        if (height !== null) found = true;
      }
      if (found) besideCount += 1;
      work += beside.reduce((sum, other) => sum + other.samples.length, 0);
      // In here, not between decks: one long deck beside another is all of it.
      if (work > PAIRED_WORK_PER_YIELD) {
        work = 0;
        yield;
      }
    }
    // Past the most, none at all, which the easing below then eases down to.
    const most = besideCount >= samples.length * PAIRED_WHOLE_SHARE ? PAIRED_FAR_RAISE : PAIRED_MAX_RAISE;
    for (let index = 0; index < raise.length; index += 1) {
      if (raise[index] > most) raise[index] = 0;
      if (raise[index] >= PAIRED_MIN_RAISE) any = true;
      if (most > PAIRED_MAX_RAISE && raise[index] > PAIRED_TRACK_RAISE) far.add(roadId);
    }
    if (any) raises.set(roadId, raise);
  }
  if (!raises.size) return;
  // Each end is held at its own height unless it runs on into another faired deck, where
  // the two are raised alike: by the lesser of what each is raised by there once eased,
  // so a short deck eased down from its far end holds the long one down with it.
  const samplesOf = (roadId: string) => profiles.get(roadId)!.samples;
  const lengthsOf = new Map<string, number[]>();
  for (const roadId of raises.keys()) {
    const samples = samplesOf(roadId);
    lengthsOf.set(roadId, samples.slice(1).map((sample, index) => sample.distanceAlong - samples[index].distanceAlong));
  }
  /** Every faired deck end within the snap of each raised deck's ends. */
  const joints = new Map<string, Array<{ end: 0 | 1; other: string; otherEnd: 0 | 1 }>>();
  for (const roadId of raises.keys()) {
    const samples = samplesOf(roadId);
    const list: Array<{ end: 0 | 1; other: string; otherEnd: 0 | 1 }> = [];
    for (const end of [0, 1] as const) {
      const point = samples[end === 0 ? 0 : samples.length - 1].point;
      for (const other of faired) {
        const theirs = other === roadId ? null : profiles.get(other)?.samples;
        if (!theirs || theirs.length < 2) continue;
        for (const otherEnd of [0, 1] as const) {
          const at = theirs[otherEnd === 0 ? 0 : theirs.length - 1].point;
          if (hypot2(at.x - point.x, at.z - point.z) <= JUNCTION_SNAP_METERS) list.push({ end, other, otherEnd });
        }
      }
    }
    joints.set(roadId, list);
  }
  /** The other decks at the fork `roadId` ends in at `point`, and which end of each is
   * there; null where anything else meets it, or one is raised a little for its own twin. */
  const forkedFrom = (roadId: string, point: LocalPoint): Array<{ roadId: string; end: 0 | 1 }> | null => {
    const found: Array<{ roadId: string; end: 0 | 1 }> = [];
    for (const [other, profile] of profiles) {
      if (other === roadId || !isCarriageway(other)) continue;
      const { samples } = profile;
      const last = samples.length - 1;
      for (let index = 0; index <= last; index += 1) {
        const at = samples[index].point;
        if (Math.abs(at.x - point.x) > JUNCTION_SNAP_METERS || Math.abs(at.z - point.z) > JUNCTION_SNAP_METERS) continue;
        // A way that is no deck, or one passing by on another level.
        if (Math.abs(samples[index].height - samplesOf(roadId)[0].height) > 1 && Math.abs(samples[index].height - samplesOf(roadId).at(-1)!.height) > 1) break;
        if (!fairedIds.has(other) || (raises.has(other) && !far.has(other)) || (index !== 0 && index !== last)) return null;
        found.push({ roadId: other, end: index === 0 ? 0 : 1 });
        break;
      }
    }
    return found.length ? found : null;
  };
  /** How low what passes over `roadId` and how high the ground and what it passes over keep
   * it, a clearance off each, at each of its samples. */
  const roomAlong = (roadId: string): { ceiling: number[]; floor: number[] } => {
    const samples = profiles.get(roadId)!.samples;
    const ceiling = samples.map(() => Infinity);
    const floor = samples.map((sample) => Math.min(sample.height, sample.grade ?? -Infinity));
    for (const { over, overAlong, along } of crossingsOf.get(roadId) ?? []) {
      const other = profiles.get(over);
      if (!other) continue;
      const theirs = sampleRoadElevation(other, overAlong);
      samples.forEach((sample, index) => {
        if (Math.abs(sample.distanceAlong - along) > other.width / 2 + PAIRED_OVER_REACH) return;
        if (theirs > sample.height) ceiling[index] = Math.min(ceiling[index], theirs - CROSSING_VERTICAL_CLEARANCE);
        else floor[index] = Math.max(floor[index], Math.min(sample.height, theirs + CROSSING_VERTICAL_CLEARANCE));
      });
    }
    return { ceiling, floor };
  };
  /** What raises a deck to `height` at one end and along the straight line from there to its
   * other; null where that is too steep, or something holds it or passes over on the way. */
  const riseFrom = (roadId: string, end: 0 | 1, height: number): number[] | null => {
    const { samples } = profiles.get(roadId)!;
    const last = samples.length - 1;
    const length = samples[last].distanceAlong;
    const from = end === 0 ? samples[0] : samples[last];
    const to = end === 0 ? samples[last] : samples[0];
    let steepest = ROAD_ELEVATION_MAX_SLOPE;
    for (let index = 1; index <= last; index += 1) {
      const run = samples[index].distanceAlong - samples[index - 1].distanceAlong;
      if (run > 1) steepest = Math.max(steepest, Math.abs(samples[index].height - samples[index - 1].height) / run);
    }
    if (!(length > 1) || Math.abs(height - to.height) / length > steepest) return null;
    const line = samples.map((sample) => height + ((to.height - height) * Math.abs(sample.distanceAlong - from.distanceAlong)) / length);
    const near = end === 0 ? 0 : last;
    // Under what passes over it, dipping to that and back no more steeply than a ramp, and
    // over the ground and what it passes over itself. On that line and not on its own where
    // its own is higher: that is the climb back out of the sag, at up to 44 in 100.
    const { ceiling, floor } = roomAlong(roadId);
    const lengths = samples.slice(1).map((sample, index) => sample.distanceAlong - samples[index].distanceAlong);
    const steep = Math.abs(height - to.height) / length + PAIRED_FORK_DIP;
    const least = minTwoPass(line.map((value, index) => Math.min(value, ceiling[index])), lengths, steep)
      .map((value, index) => Math.max(value, floor[index]));
    const pinned = holds.get(roadId)?.pinned ?? [];
    // Ramped up to each thing it clears, at the road grade or, where something passes over it
    // too near for that, no more steeply than it dips. Put at the clearance just where it was
    // asked for, Gullmarsplan's upper deck had a box across both lanes, 1.3 m high and sheer.
    for (const run of [maxTwoPass(least, lengths, PAIRED_FAR_GRADE), maxTwoPass(least, lengths, steep)]) {
      if (run.some((value, index) => value > Math.max(ceiling[index], samples[index].height) + PAIRED_FORK_SLACK)) continue;
      if (Math.abs(run[near] - height) > PAIRED_FORK_SLACK || Math.abs(run[last - near] - to.height) > PAIRED_FORK_SLACK) continue;
      const moved = run.map((value, index) => value - samples[index].height);
      const held = pinned.some((distance) => samples.some((sample, index) => Math.abs(sample.distanceAlong - distance) <= JUNCTION_SNAP_METERS
        && Math.abs(sample.distanceAlong - from.distanceAlong) > JUNCTION_SNAP_METERS && Math.abs(moved[index]) > PAIRED_FORK_SLACK));
      if (!held) return moved;
    }
    return null;
  };
  const baseCaps = new Map<string, number[]>();
  for (const [roadId, raise] of raises) {
    const cap = raise.map((value) => value);
    // Held where another carriageway meets the deck (fairDeck's holds), whose end is at the
    // height the deck had there.
    const samples = samplesOf(roadId);
    for (const distance of holds.get(roadId)?.pinned ?? []) {
      for (let index = 0; index < samples.length; index += 1) {
        if (Math.abs(samples[index].distanceAlong - distance) <= JUNCTION_SNAP_METERS) cap[index] = 0;
      }
    }
    baseCaps.set(roadId, cap);
  }
  // Never up into what passes over it, whichever of the two the crossing is listed from.
  const crossingsOf = new Map<string, Array<{ over: string; overAlong: number; along: number }>>();
  for (const { roadId, otherRoadId, distanceAlong, otherDistanceAlong } of far.size || raises.size ? crossings : []) {
    if (roadId === otherRoadId) continue;
    for (const [id, along, over, overAlong] of [[roadId, distanceAlong, otherRoadId, otherDistanceAlong], [otherRoadId, otherDistanceAlong, roadId, distanceAlong]] as const) {
      const known = crossingsOf.get(id);
      if (known) known.push({ over, overAlong, along });
      else crossingsOf.set(id, [{ over, overAlong, along }]);
    }
  }
  /** `raise` along `roadId`, held under the clearance of every deck over it. */
  const underDecks = (roadId: string, raise: readonly number[]): number[] => {
    const cap = raise.slice();
    const samples = samplesOf(roadId);
    for (const { over, overAlong, along } of crossingsOf.get(roadId) ?? []) {
      const deck = profiles.get(over);
      if (!deck) continue;
      const above = sampleRoadElevation(deck, overAlong);
      samples.forEach((sample, index) => {
        if (above < sample.height || Math.abs(sample.distanceAlong - along) > deck.width / 2 + PAIRED_OVER_REACH) return;
        cap[index] = Math.min(cap[index], Math.max(0, above - CROSSING_VERTICAL_CLEARANCE - sample.height));
      });
    }
    return cap;
  };
  for (const [roadId, cap] of baseCaps) baseCaps.set(roadId, underDecks(roadId, cap));
  yield;

  // A fork part way over: the deck to be raised runs into two others at a node both of them
  // start from, at the height it had sagged to, and was held there. They come up with it,
  // each on a straight line from the raised node to its own far end.
  /** Decks raised at a fork for another's sake, and whose. */
  const carried = new Map<string, string>();
  /** The ends of raised decks whose fork has been seen to. */
  const forked = new Set<string>();
  for (const roadId of [...far]) {
    // Each reads every carriageway for what is at its forks.
    yield;
    const samples = samplesOf(roadId);
    for (const end of [0, 1] as const) {
      const at = end === 0 ? 0 : samples.length - 1;
      const wanted = raises.get(roadId)![at] || raises.get(roadId)![end === 0 ? Math.min(1, at + 1) : Math.max(0, at - 1)];
      if (wanted < PAIRED_FORK_RAISE || forked.has(`${roadId}|${end}`)) continue;
      const node = samples[at];
      const others = forkedFrom(roadId, node.point);
      if (!others) continue;
      const level = node.height + wanted;
      // One that is coming up to its own twin needs only to be let go at the fork.
      const along = others.filter((other) => !far.has(other.roadId));
      const risen = along.map((other) => riseFrom(other.roadId, other.end, level));
      if (!risen.every((raise): raise is number[] => raise !== null)) continue;
      along.forEach((other, index) => {
        raises.set(other.roadId, risen[index]!);
        baseCaps.set(other.roadId, risen[index]!);
        joints.set(other.roadId, []);
        carried.set(other.roadId, roadId);
      });
      const meeting = [{ roadId, end }, ...others.filter((other) => far.has(other.roadId))];
      for (const one of meeting) {
        const theirs = samplesOf(one.roadId);
        const last = theirs.length - 1;
        const from = theirs[one.end === 0 ? 0 : last];
        // The pin that was the fork's.
        theirs.forEach((sample, index) => {
          if (Math.abs(sample.distanceAlong - from.distanceAlong) > JUNCTION_SNAP_METERS) return;
          raises.get(one.roadId)![index] = Math.max(0, level - sample.height);
          baseCaps.get(one.roadId)![index] = Math.max(0, level - sample.height);
        });
        for (const other of [...meeting, ...along]) {
          if (other.roadId === one.roadId || joints.get(one.roadId)!.some((link) => link.end === one.end && link.other === other.roadId)) continue;
          joints.get(one.roadId)!.push({ end: one.end, other: other.roadId, otherEnd: other.end });
        }
        forked.add(`${one.roadId}|${one.end}`);
      }
    }
  }
  const eased = new Map<string, number[]>();
  const endOf = (values: number[], end: 0 | 1) => values[end === 0 ? 0 : values.length - 1];
  /** `cap` with the deck, so raised, climbing from each place it is held at no more than
   * PAIRED_FAR_GRADE: on the road's own height and not the raise's, since the raise falls
   * away as fast as the deck under it climbs back to the other's level. */
  const fromHeld = (roadId: string, cap: readonly number[]): number[] => {
    const samples = samplesOf(roadId);
    const wanted = raises.get(roadId)!;
    const held = cap.map((value, index) => (index === 0 || index === cap.length - 1 || value === 0 || value < wanted[index] ? samples[index].height + value : Infinity));
    return minTwoPass(held, lengthsOf.get(roadId)!, PAIRED_FAR_GRADE)
      .map((limit, index) => Math.max(0, Math.min(cap[index], limit - samples[index].height)));
  };
  const settle = () => {
    eased.clear();
    for (let pass = 0; pass < PAIRED_JOINT_PASSES; pass += 1) {
      let moved = false;
      for (const roadId of raises.keys()) {
        const cap = baseCaps.get(roadId)!.slice();
        if (carried.has(roadId)) {
          eased.set(roadId, cap);
          continue;
        }
        for (const end of [0, 1] as const) {
          let joint = 0;
          for (const link of joints.get(roadId)!) {
            if (link.end !== end) continue;
            const theirs = eased.get(link.other) ?? baseCaps.get(link.other);
            const own = eased.get(roadId) ?? cap;
            joint = Math.max(joint, theirs ? Math.min(endOf(own, end), endOf(theirs, link.otherEnd)) : 0);
          }
          const index = end === 0 ? 0 : cap.length - 1;
          cap[index] = Math.min(cap[index], joint);
        }
        // A far raise is eased only out from where it is held: between, it is the other deck's
        // line, and a limit on its own slope left the two 2.4 m apart coming off the hill.
        const next = far.has(roadId) ? fromHeld(roadId, cap) : minTwoPass(cap, lengthsOf.get(roadId)!, PAIRED_EASE_GRADE);
        const previous = eased.get(roadId);
        if (!previous || next.some((value, index) => Math.abs(value - previous[index]) > 1e-4)) moved = true;
        eased.set(roadId, next);
      }
      if (!moved) break;
    }
  };
  yield;
  settle();
  yield;
  // A far raise is for a deck that can take it: one held low part way, by a slip road or a
  // deck that meets it there, came half way up and down again, a hump where there had been a
  // sag. It goes back to what any other pair is raised by.
  const halfway = [...far].filter((roadId) => Math.max(...eased.get(roadId)!) < Math.max(...raises.get(roadId)!) * PAIRED_FAR_REACHED);
  if (halfway.length) {
    for (const roadId of halfway) {
      far.delete(roadId);
      for (const [other, by] of carried) {
        if (by !== roadId) continue;
        carried.delete(other);
        raises.delete(other);
        baseCaps.delete(other);
        joints.delete(other);
      }
      joints.set(roadId, joints.get(roadId)!.filter((link) => !raises.has(link.other) || link.other !== roadId));
      const cap = baseCaps.get(roadId)!;
      raises.get(roadId)!.forEach((value, index) => { if (value > PAIRED_MAX_RAISE) cap[index] = 0; });
    }
    settle();
  }
  // What met at a joint still does. A way raised with its fork and one eased for its twin
  // come up by different amounts, and at Gullmarsplan three lanes of a bridge met a fourth
  // 0.8 m over it: the lower come up to the highest there, eased out along each.
  const met: Array<{ roadId: string; end: 0 | 1; others: Array<{ roadId: string; end: 0 | 1 }> }> = [];
  for (const [roadId, links] of joints) {
    for (const end of [0, 1] as const) {
      const height = endOf(samplesOf(roadId).map((sample) => sample.height), end);
      const others = links.filter((link) => link.end === end && Math.abs(endOf(samplesOf(link.other).map((sample) => sample.height), link.otherEnd) - height) <= SEAM_CLOSE_METERS)
        .map((link) => ({ roadId: link.other, end: link.otherEnd }));
      if (others.length) met.push({ roadId, end, others });
    }
  }
  for (const [roadId, values] of eased) {
    const deck = profiles.get(roadId)!;
    deck.samples = deck.samples.map((sample, index) => (values[index] !== 0 ? { ...sample, height: sample.height + values[index] } : sample));
  }
  for (const { roadId, end, others } of met) {
    const heightOf = (other: { roadId: string; end: 0 | 1 }) => samplesOf(other.roadId).at(other.end === 0 ? 0 : -1)!.height;
    const all = [{ roadId, end }, ...others];
    const level = Math.max(...all.map(heightOf));
    for (const one of all) {
      const rise = level - heightOf(one);
      if (rise < PAIRED_MIN_RAISE) continue;
      const samples = samplesOf(one.roadId);
      const from = samples.at(one.end === 0 ? 0 : -1)!.distanceAlong;
      // As far as the first place it is held, and not at all where that is too near.
      const clear = (holds.get(one.roadId)?.pinned ?? []).map((distance) => Math.abs(distance - from)).filter((away) => away > JUNCTION_SNAP_METERS);
      const over = Math.min(samples.at(-1)!.distanceAlong - samples[0].distanceAlong, Math.max(PAIRED_JOINT_EASE, rise / PAIRED_JOINT_GRADE), ...clear);
      if (rise / over > PAIRED_FAR_GRADE) continue;
      const raise = samples.map((sample) => rise * Math.max(0, 1 - Math.abs(sample.distanceAlong - from) / over));
      const room = underDecks(one.roadId, raise);
      if (endOf(room, one.end) < rise - PAIRED_MIN_RAISE) continue;
      profiles.get(one.roadId)!.samples = samples.map((sample, index) => (room[index] > 0 ? { ...sample, height: sample.height + room[index] } : sample));
    }
  }
  yield;
}

/** Profiles visited between yields in settleOnFairedDecks. */
const SETTLE_PROFILES_PER_YIELD = 64;
/** Samples of paired decks measured against each other between yields (levelPairedDecks). */
const PAIRED_WORK_PER_YIELD = 30_000;
/** A way's end within this of a faired deck, horizontally, and this far from it in height,
 * met the deck before it was faired, rather than passing over or under it. */
const SETTLE_END_LEVEL = 1.5;
/** Cells of the faired decks' segment grid, metres. */
const SETTLE_CELL_METERS = 16;

/**
 * The ways on and onto the faired bridge carriageways brought to them: a path on a bridge
 * running beside one laid level with it (followCarriageway), and any other way whose end
 * met a deck at the height it had before fairing eased onto the faired one (reattachEnd).
 */
function* settleOnFairedDecks(
  profiles: Map<string, RoadElevationProfile>,
  faired: readonly string[],
  infoOf: (roadId: string) => { base: number; carriageway: boolean },
): Generator<void, void> {
  const decks = faired.map((roadId) => profiles.get(roadId)).filter((profile): profile is RoadElevationProfile => !!profile);
  if (!decks.length) return;
  const reach = (deck: RoadElevationProfile) => deck.width / 2 + 12;
  // By segment, not by deck: a deck's box is hundreds of metres, and every way inside it
  // was measured against every one of its samples, which over a corridor of long decks
  // took seconds.
  interface DeckSegment { deck: RoadElevationProfile; index: number }
  const segments: DeckSegment[] = [];
  for (const deck of decks) for (let index = 1; index < deck.samples.length; index += 1) segments.push({ deck, index });
  const grid = createSpatialGrid(segments, ({ deck, index }) => {
    const a = deck.samples[index - 1].point;
    const b = deck.samples[index].point;
    const pad = reach(deck);
    return {
      minX: Math.min(a.x, b.x) - pad, maxX: Math.max(a.x, b.x) + pad,
      minZ: Math.min(a.z, b.z) - pad, maxZ: Math.max(a.z, b.z) + pad,
    };
  }, { cellMeters: SETTLE_CELL_METERS });
  const fairedIds = new Set(faired);
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  /** Where each deck passes within JUNCTION_SNAP_METERS of `x, z`: its height there, and how
   * far that is from the nearer of its ends. */
  const decksAt = (x: number, z: number) => {
    const found = new Map<RoadElevationProfile, { apart: number; height: number; fromEnd: number }>();
    box.minX = box.maxX = x;
    box.minZ = box.maxZ = z;
    grid.forEachNear(box, ({ deck, index }) => {
      const a = deck.samples[index - 1];
      const b = deck.samples[index];
      const dx = b.point.x - a.point.x;
      const dz = b.point.z - a.point.z;
      const span = dx * dx + dz * dz;
      const t = span > 1e-12 ? Math.min(1, Math.max(0, ((x - a.point.x) * dx + (z - a.point.z) * dz) / span)) : 0;
      const apart = hypot2(x - (a.point.x + dx * t), z - (a.point.z + dz * t));
      if (apart > JUNCTION_SNAP_METERS) return;
      const previous = found.get(deck);
      if (previous && previous.apart <= apart) return;
      const first = deck.samples[0].distanceAlong;
      const length = deck.samples[deck.samples.length - 1].distanceAlong - first;
      const along = a.distanceAlong + (b.distanceAlong - a.distanceAlong) * t - first;
      found.set(deck, { apart, height: a.height + (b.height - a.height) * t, fromEnd: Math.min(along, length - along) });
    });
    return found;
  };
  let done = 0;
  for (const profile of profiles.values()) {
    done += 1;
    if (done % SETTLE_PROFILES_PER_YIELD === 0) yield;
    // A tunnel's ends are its portals, dug to the ground there; a deck is never what one meets.
    if (profile.samples.length < 2 || profile.tunnel || profile.structure === 'tunnel') continue;
    const info = infoOf(profile.roadId);
    if (profile.structure === 'bridge' && !info.carriageway && !fairedIds.has(profile.roadId)) {
      const near = new Set<RoadElevationProfile>();
      box.minX = Infinity; box.maxX = -Infinity; box.minZ = Infinity; box.maxZ = -Infinity;
      for (const sample of profile.samples) {
        box.minX = Math.min(box.minX, sample.point.x); box.maxX = Math.max(box.maxX, sample.point.x);
        box.minZ = Math.min(box.minZ, sample.point.z); box.maxZ = Math.max(box.maxZ, sample.point.z);
      }
      grid.forEachNear(box, ({ deck }) => { if (deck !== profile) near.add(deck); });
      if (near.size) {
        followCarriageway(profile, info.base, [...near]);
        // Each is measured against every sample of its decks, so it is a step of its own.
        yield;
      }
    }
    // Each end that met a deck along it: at the deck's height where it meets it now. A
    // deck's own ends are held where they were (fairDeck), so a way meeting one there
    // meets it as it did.
    const last = profile.samples.length - 1;
    for (const atStart of [true, false]) {
      const end = profile.samples[atStart ? 0 : last];
      for (const [deck, met] of decksAt(end.point.x, end.point.z)) {
        if (deck === profile || met.fromEnd < 1) continue;
        if (Math.abs(met.height - end.height) < SETTLE_END_LEVEL) {
          reattachEnd(profile, atStart, met.height);
          break;
        }
      }
    }
  }
}

function* trimJoinedStubs(profiles: Map<string, RoadElevationProfile>, baseOf: (roadId: string) => number): Generator<void, void> {
  interface LiftedEnd {
    profile: RoadElevationProfile;
    atStart: boolean;
    x: number;
    z: number;
    height: number;
    /** Unit direction out past the end, away from the road. */
    outX: number;
    outZ: number;
    /** The stub the ways it carries on into need, 0 while it has met none. */
    needed: number;
    /** It keeps its full stub whatever else it meets. */
    whole: boolean;
  }
  const lifted: LiftedEnd[] = [];
  for (const profile of profiles.values()) {
    const last = profile.samples.length - 1;
    if (last < 1) continue;
    const base = baseOf(profile.roadId);
    for (const atStart of [true, false]) {
      const end = profile.samples[atStart ? 0 : last];
      if (end.height - (end.grade ?? base) < STUB_LIFT) continue;
      const next = profile.samples[atStart ? 1 : last - 1].point;
      const length = hypot2(end.point.x - next.x, end.point.z - next.z) || 1;
      lifted.push({
        profile, atStart, x: end.point.x, z: end.point.z, height: end.height,
        outX: (end.point.x - next.x) / length, outZ: (end.point.z - next.z) / length, needed: 0, whole: false,
      });
    }
  }
  if (!lifted.length) return;
  // Every sample is looked up among the few lifted ends, rather than every end among all
  // the samples: in the junctions' 20m cells that scanned hundreds of samples an end, and
  // took 10-27ms a build at Sergels Torg.
  const grid = createSpatialGrid(lifted, (end) => ({
    minX: end.x - JUNCTION_SNAP_METERS, maxX: end.x + JUNCTION_SNAP_METERS,
    minZ: end.z - JUNCTION_SNAP_METERS, maxZ: end.z + JUNCTION_SNAP_METERS,
  }), { cellMeters: STUB_CELL_METERS });
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let done = 0;
  for (const profile of profiles.values()) {
    done += 1;
    if (done % STUB_PROFILES_PER_YIELD === 0) yield;
    const last = profile.samples.length - 1;
    for (let index = 0; index <= last; index += 1) {
      const sample = profile.samples[index];
      box.minX = box.maxX = sample.point.x;
      box.minZ = box.maxZ = sample.point.z;
      grid.forEachNear(box, (end) => {
        if (end.whole || end.profile === profile) return;
        const apart = hypot2(sample.point.x - end.x, sample.point.z - end.z);
        if (apart > JUNCTION_SNAP_METERS || Math.abs(sample.height - end.height) > STUB_LEVEL) return;
        if (index !== 0 && index !== last) {
          end.whole = true;
          return;
        }
        // This way's own direction on from the node, against the end's out of it.
        const next = profile.samples[index === 0 ? 1 : last - 1].point;
        const length = hypot2(sample.point.x - next.x, sample.point.z - next.z) || 1;
        const turn = (end.outX * (next.x - sample.point.x) + end.outZ * (next.z - sample.point.z)) / length;
        if (turn < STUB_MAX_TURN) {
          end.whole = true;
          return;
        }
        const halfTan = Math.sqrt(Math.max(0, (1 - turn) / (1 + turn)));
        end.needed = Math.max(end.needed, apart + (Math.max(end.profile.width, profile.width) / 2) * halfTan + STUB_MARGIN);
      });
    }
  }
  for (const end of lifted) {
    const full = roadEndpointExtension(end.profile.width);
    if (end.whole || end.needed === 0 || end.needed >= full) continue;
    const stubs = end.profile.stubs ?? { start: full, end: full };
    stubs[end.atStart ? 'start' : 'end'] = end.needed;
    end.profile.stubs = stubs;
  }
}

/**
 * The whole job, run to completion. Every caller outside the sliced world build wants this
 * — tests, and anything that needs profiles before it can do anything else — and it is
 * also what keeps the generator above honest: there is exactly one implementation, so a
 * sliced build and an eager one cannot produce different profiles.
 */
export function buildRoadElevationProfiles(
  roads: WorldRoad[],
  terrain: TerrainClearance[] = [],
  options: Parameters<typeof buildRoadElevationProfilesJob>[2] = {},
): Map<string, RoadElevationProfile> {
  const job = buildRoadElevationProfilesJob(roads, terrain, options);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * Items per yield inside this builder's own loops.
 *
 * Sized so one chunk is well under a frame's build budget (WORLD_BUILD_BUDGET_MS is 4ms)
 * without making the generator machinery itself the cost: at ~3000 nearby roads the whole
 * emit loop is under 2ms, so a few hundred items is a fraction of a millisecond per chunk
 * and the scheduler still gets a dozen-odd chances to hand the frame back.
 */
const PROFILE_CHUNK = 256;

/** Road vertices per yield in the emit loop, which drapes each road over the terrain at
 * roughly 10-30µs a vertex where it crosses landuse — a slice of about a millisecond. */
const PROFILE_DRAPE_VERTICES = 64;

/** A height difference below this (1mm) is not a slope anyone can see and not a step
 * anything can fall off — the floor that stops the relaxation below from chasing
 * floating-point dust from one road to the next forever. */
const JUNCTION_HEIGHT_EPSILON = 1e-3;
/** A crossing this much short of its clearance, once the junctions have held its upper
 * road, is near enough: the road under it is not dug for a few centimetres. */
const SHORTFALL_TOLERANCE = 0.05;
/** Passes over the crossings left short after the relaxation, each digging what the last
 * one's relaxation left short. A few settle what is going to settle in a real interchange,
 * and the cap keeps a pathological one from running on. */
const SHORTFALL_ROUNDS = 3;
/**
 * How deep a dug approach is taken under a street at grade crossing over it: a tube's least
 * headroom and its roof (tunnelPlan.ts's TUNNEL_MIN_HEADROOM + TUNNEL_ROOF, which a test
 * holds this to; imported, the two modules would import each other).
 */
export const COVERED_DIG_DEPTH = 3.1;
/** Shallower than this the street is the junction the dig climbs out to, not cover over it
 * (tunnelPlan.ts's STREET_COVER_MIN_DEPTH). */
const COVER_MIN_DEPTH = 1;
/** A street within this of its own grade at the crossing is at grade over the approach. */
const COVER_AT_GRADE = 0.3;
/** How far from a drivable tunnel's own extent a plain way is asked whether a street crosses
 * it: its dig's ramp out at the road grade (TUNNEL_DEPTH at 6%, 100 m) and a junction more. */
const COVER_SEARCH_REACH = 150;
/** Segment pairs plainCrossingsNearJob tests between two yields. */
const COVER_TESTS_PER_SLICE = 20_000;

/**
 * Hard stop on the relaxation, so a pathological snapshot degrades into a slightly
 * shorter ramp rather than a hung build. Not normally approached: every hop sheds
 * `maxGrade` meters of lift per meter travelled, so a full CROSSING_VERTICAL_CLEARANCE
 * lift is spent inside ~75m of road no matter how many ways that 75m is cut into.
 */
const MAX_JUNCTION_RELAXATION_STEPS = 20_000;
/** Road vertices the ramp relaxation walks between yields. Each step runs the road's two
 * slope sweeps (currentHeights) and asks the node index about every lifted vertex; run
 * to quiescence in one go, the relaxation at Sergels Torg was 41 to 51ms of one slice. */
const RELAXATION_VERTICES_PER_SLICE = 2_000;

/**
 * Kerbs of two tagged bridges on one layer this close, side by side, make them one bridge
 * the map draws as several ways: a carriageway each way, a pavement, a cycle track. Past
 * it they are two bridges. roadCorridors.ts joins decks up to the same gap.
 */
const SIDE_BY_SIDE_DECK_GAP = 6;
/** Directions this close (15 degrees) run side by side. */
const SIDE_BY_SIDE_COSINE = Math.cos((15 * Math.PI) / 180);
/** How far past the end of the other way, along it, a vertex may stand and still be
 * beside it. */
const SIDE_BY_SIDE_SLACK = 1;

/** One vertex of a deck and the segment of the deck beside it that has to stand as high. */
interface DeckPartner {
  vertex: number;
  partner: string;
  /** The partner's two vertices either side of the point beside `vertex`. */
  from: number;
  to: number;
}

/**
 * For every tagged bridge, which of its vertices have another tagged bridge of its layer
 * beside them, and where on that one. The crossing search lifts a deck over what it
 * crosses, and a bridge drawn as two carriageways is two decks: one of Centralbron's
 * carriageways crosses a street the other's way stops short of, and was lifted 4.9m
 * where the other stood at 2.3m, a step down the middle of one bridge. So every lift a
 * deck is given, its own as a bridge and each crossing's clearance, is given to the decks
 * beside it too (`lift` in buildRoadElevationProfilesJob), and the ramp relaxation then
 * carries both out to street level as it would any lift.
 *
 * One hop, not a relaxation of its own: carried on from partner to partner, a lift ran
 * through every carriageway, slip road and pavement of the interchange at Centralbron's
 * north end and stood the whole bridge 7-10m up, where its tallest crossing wants 4.9m.
 */
function* sideBySideDecks(index: RoadIndex): Generator<void, Map<string, DeckPartner[]>, void> {
  const partners = new Map<string, DeckPartner[]>();
  const { roads, distances, infos, bounds, grid } = index;
  let widest = 0;
  for (const road of roads) widest = Math.max(widest, road.width);
  const reach = SIDE_BY_SIDE_DECK_GAP + widest;
  const seenBy = new Int32Array(roads.length).fill(-1);
  let work = 0;
  for (let at = 0; at < roads.length; at += 1) {
    const road = roads[at];
    if (infos[at].structure !== 'bridge' || road.points.length < 2) continue;
    if (work > PROFILE_CHUNK * 64) {
      work = 0;
      yield;
    }
    const box = bounds[at];
    const near: number[] = [];
    // The grid's cells are a quarter of a kilometre: a bridge's box, not its cell, is what
    // says another one could be beside it.
    const query = { minX: box.minX - reach, maxX: box.maxX + reach, minZ: box.minZ - reach, maxZ: box.maxZ + reach };
    grid.forEachNear(query, (other) => {
      if (other === at || seenBy[other] === at) return;
      seenBy[other] = at;
      const otherBox = bounds[other];
      if (otherBox.minX > query.maxX || otherBox.maxX < query.minX || otherBox.minZ > query.maxZ || otherBox.maxZ < query.minZ) return;
      if (infos[other].structure === 'bridge' && infos[other].layer === infos[at].layer && roads[other].points.length >= 2) near.push(other);
    });
    for (const other of near) work += road.points.length * roads[other].points.length;
    if (!near.length) continue;
    const links: DeckPartner[] = [];
    for (let vertex = 0; vertex < road.points.length; vertex += 1) {
      const point = road.points[vertex];
      const a = road.points[Math.max(0, vertex - 1)];
      const b = road.points[Math.min(road.points.length - 1, vertex + 1)];
      const length = hypot2(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      const tx = (b.x - a.x) / length;
      const tz = (b.z - a.z) / length;
      for (const other of near) {
        const otherRoad = roads[other];
        let best: { distance: number; segment: number } | null = null;
        for (let segment = 0; segment < otherRoad.points.length - 1; segment += 1) {
          const c = otherRoad.points[segment];
          const d = otherRoad.points[segment + 1];
          const span = distances[other][segment + 1] - distances[other][segment];
          if (span < 1e-6) continue;
          const ux = (d.x - c.x) / span;
          const uz = (d.z - c.z) / span;
          if (Math.abs(ux * tx + uz * tz) < SIDE_BY_SIDE_COSINE) continue;
          const t = (point.x - c.x) * ux + (point.z - c.z) * uz;
          if (t < -SIDE_BY_SIDE_SLACK || t > span + SIDE_BY_SIDE_SLACK) continue;
          const clamped = Math.max(0, Math.min(span, t));
          const distance = hypot2(c.x + ux * clamped - point.x, c.z + uz * clamped - point.z);
          if (distance - road.width / 2 - otherRoad.width / 2 > SIDE_BY_SIDE_DECK_GAP) continue;
          if (!best || distance < best.distance) best = { distance, segment };
        }
        if (best) links.push({ vertex, partner: otherRoad.id, from: best.segment, to: best.segment + 1 });
      }
    }
    if (links.length) partners.set(road.id, links);
  }
  return partners;
}

/** How far out along a deck's approach a junction held at grade is looked for: the run a
 * crossing's clearance needs to ramp out at the road grade. Past it, the approach is down
 * before it gets there whichever carriageway it is on. */
const PAIRED_END_REACH = CROSSING_VERTICAL_CLEARANCE / ROAD_ELEVATION_MAX_SLOPE;
/** How much further out one carriageway's approach has to run than the other's before the
 * shorter one's junction is let go: 5 m at the road grade is 0.3 m, the most two decks of
 * one bridge may stand apart and still be one sheet (bridgeDecks.ts's SAME_LEVEL). */
const PAIRED_END_SLACK = 5;

/**
 * The junctions held at grade (isGroundJunction) that are not to be held, because they cut
 * short the approach of one carriageway of a bridge whose other carriageway lands further
 * out. Each is the node's point.
 *
 * Two decks beside each other take each other's lifts (sideBySideDecks), and each ramps out
 * along its own approach to the street. Where one approach reaches a junction at grade
 * sooner than the other, the pin there held its deck down: Västerbron's southbound
 * carriageway runs 23 m onto Södermalm before a crossroads, where the northbound runs 95 m
 * before it is down, and the two decks landed 3.1 m apart. Each was then a deck of its own
 * with a parapet down the middle of the bridge, and Långholmsgatan was dug 1.2 m under the
 * low side for its clearance. Let go, the junction stands on the approach and its other
 * streets ramp down from it, as the real one does on the rise at Västerbroplan.
 */
/** Whether two ways side by side are the two carriageways of one road: one class, both slip
 * roads or neither. A service road or a slip road beside a motorway's deck is a way of its
 * own, at its own level. */
function sameRoad(a: WorldRoad, b: WorldRoad): boolean {
  return a.kind === b.kind && !!a.ramp === !!b.ramp;
}

function releasedDeckJunctions(
  roads: readonly WorldRoad[],
  infos: readonly RoadStructureInfo[],
  distances: readonly (readonly number[])[],
  nodesAt: NodeLookup,
  partners: ReadonlyMap<string, readonly DeckPartner[]>,
  pinnable: (roadIndex: number) => boolean,
  isCarriageway: (road: WorldRoad) => boolean,
): LocalPoint[] {
  const positionOf = new Map(roads.map((road, position) => [road.id, position]));
  const junctionAt = (roadIndex: number, vertex: number) => isGroundJunction(roads, infos, nodesAt, roadIndex, vertex, pinnable);
  /** The one carriageway on the ground going on from `vertex` of `roadIndex`, and the way
   * along it; null where there is none, or a choice of more than one. */
  const onward = (roadIndex: number, vertex: number): { road: number; vertex: number; step: 1 | -1 } | null => {
    let found: { road: number; vertex: number; step: 1 | -1 } | null = null;
    for (const node of nodesAt(roads[roadIndex].points[vertex], roadIndex, vertex)) {
      if (!isCarriageway(roads[node.roadIndex]) || infos[node.roadIndex].structure !== 'ground') continue;
      const last = roads[node.roadIndex].points.length - 1;
      if (found || (node.vertex !== 0 && node.vertex !== last)) return null;
      found = { road: node.roadIndex, vertex: node.vertex, step: node.vertex === 0 ? 1 : -1 };
    }
    return found;
  };
  /** How far out from deck end `vertex` of `roadIndex` its approach meets a junction held at
   * grade, and where; 'clear' where it runs on past PAIRED_END_REACH without one, null where
   * it goes somewhere this cannot follow (a fork, a way joined mid-way, another deck). */
  const approach = (roadIndex: number, vertex: number): { distance: number; road: number; vertex: number } | 'clear' | null => {
    let next = onward(roadIndex, vertex);
    let distance = 0;
    const seen = new Set<number>();
    while (next && !seen.has(next.road)) {
      seen.add(next.road);
      const along = distances[next.road];
      for (let at = next.vertex; at >= 0 && at < along.length; at += next.step) {
        distance = distance + (at === next.vertex ? 0 : Math.abs(along[at] - along[at - next.step]));
        if (distance > PAIRED_END_REACH) return 'clear';
        if (junctionAt(next.road, at)) return { distance, road: next.road, vertex: at };
      }
      const end = next.step === 1 ? along.length - 1 : 0;
      next = onward(next.road, end);
    }
    return null;
  };
  const released: LocalPoint[] = [];
  for (const [roadId, links] of partners) {
    const position = positionOf.get(roadId);
    if (position === undefined || !isCarriageway(roads[position])) continue;
    const points = roads[position].points;
    for (const end of [0, points.length - 1]) {
      const own = approach(position, end);
      // Further out than half the reach, the lift is most of the way down by the junction:
      // let go at 70 m at Tumba, it gained the deck end 0.4 m and stood the junction up on
      // a hillside, its streets falling away from it at 16% in the world.
      if (!own || own === 'clear' || own.distance > PAIRED_END_REACH / 2) continue;
      for (const link of links) {
        if (link.vertex !== end) continue;
        const partner = positionOf.get(link.partner);
        if (partner === undefined || !sameRoad(roads[position], roads[partner])) continue;
        // The partner's end on this side: the nearer of its two to this deck's end.
        const theirs = roads[partner].points;
        const a = theirs[0];
        const b = theirs[theirs.length - 1];
        const near = hypot2(a.x - points[end].x, a.z - points[end].z) <= hypot2(b.x - points[end].x, b.z - points[end].z) ? 0 : theirs.length - 1;
        const other = approach(partner, near);
        if (other !== 'clear' && (!other || other.distance <= own.distance + PAIRED_END_SLACK)) continue;
        released.push(roads[own.road].points[own.vertex]);
      }
    }
  }
  return released;
}

interface RelaxationState {
  roads: WorldRoad[];
  index: RoadIndex;
  nodesAt: NodeLookup | null;
  roadById: Map<string, WorldRoad>;
  roadIndexById: Map<string, number>;
  baseline: Map<string, number[]>;
  rawTarget: Map<string, number[]>;
  rawCap: Map<string, number[]>;
  pins: Map<string, { high: number[]; low: number[] }>;
  offGround: Set<string>;
  deep: Set<string>;
  ensure: (roadId: string) => void;
  liftedHeights: (roadId: string) => number[];
  unpinnedHeights: (roadId: string) => number[];
  pinBounds: (roadId: string) => { ceiling: number[]; floor: number[] } | null;
  pinned: (heights: number[], bounds: { ceiling: number[]; floor: number[] } | null) => number[];
  currentHeights: (roadId: string) => number[];
  /** Drops a road's cached pin bounds once its pins have moved. */
  forgetBounds: (roadId: string) => void;
}

/**
 * Carries a lift (or a dig) out through the junctions at a road's ends until it has
 * ramped back to ground level, pulling whatever roads it passes through into the profile
 * set on the way.
 *
 * Without this a deck simply stops in mid-air. OSM tags a bridge over exactly the span
 * it bridges, and that way is usually far shorter than the ~75m a
 * CROSSING_VERTICAL_CLEARANCE lift needs to ramp out at ROAD_ELEVATION_MAX_SLOPE, so
 * smoothing the bridge way alone leaves both its ends several meters above the ordinary
 * streets they join — a cliff the deck geometry ends on and a step physics drops a
 * vehicle off. Backlog item 8 calls for exactly this: "continuous approach ramps within
 * a defined maximum grade, extending beyond the tagged span when necessary".
 *
 * The evidence used is vertex coincidence (see JUNCTION_SNAP_METERS). Two ways sharing a
 * node meet physically and therefore must agree on a height there; two ways that cross
 * without sharing one — which is what grade separation looks like in OSM — must not, and
 * are left to the crossing resolution above. So the propagation can never flatten a
 * crossing it was built to separate.
 *
 * Mechanically this is a monotone relaxation over the same slope-limited bounds the rest
 * of the module uses: a raised node only ever raises a neighbour's lower bound, a dug one
 * only ever lowers a neighbour's upper bound, and a road is only revisited when one of
 * its own bounds actually moved. Because both bounds only travel in one direction and the
 * loop runs to quiescence, the result does not depend on which road is relaxed first.
 * Ordinary roads are never touched: a road whose height matches its own terrain baseline
 * everywhere propagates nothing, which is what keeps a flat city's profile map empty.
 *
 * It stops at a ground junction (isGroundJunction): the pins hold the junction at grade
 * and the road it arrives on comes down to it, and where a pin holds a road short of where
 * the rest of it would put it, the pin is handed on through the node to the road that
 * brought the lift, so the two stay joined. Pins only tighten, like the other bounds.
 *
 * Known limitation: a road that both passes under a deck and joins that deck's approach
 * a short way off gets raised by the approach, which eats into the clearance the crossing
 * asked for. Real junction layouts avoid this by not putting the two within a ramp length
 * of each other; the profile does not currently detect the case.
 */

function* propagateRampsAcrossJunctions(
  state: RelaxationState,
  seeds: Iterable<string>,
  touched?: Set<string>,
): Generator<void, void, void> {
  const {
    roads, index, nodesAt, roadById, roadIndexById, baseline, rawTarget, rawCap, pins, offGround, deep, ensure,
    liftedHeights, unpinnedHeights, pinBounds, pinned, currentHeights, forgetBounds,
  } = state;
  if (!nodesAt) return;
  const seeded = new Set(seeds);
  if (seeded.size === 0) return;

  const queued = new Set<string>();
  const queue: string[] = [];
  const enqueue = (roadId: string) => {
    touched?.add(roadId);
    if (queued.has(roadId)) return;
    queued.add(roadId);
    queue.push(roadId);
  };
  // Seeded in input order rather than in the order crossings happened to touch roads, so
  // a snapshot relaxes the same way however its roads were listed.
  for (const road of roads) if (seeded.has(road.id)) enqueue(road.id);

  /** A pin's bound handed on to the neighbour at `vertex`: true if it moved. */
  const handOn = (neighbourId: string, vertex: number, wanted: number, side: 'high' | 'low'): boolean => {
    // A ceiling never holds a road under both its grade and its own dig. Nothing needs it
    // to: it is handed on to bring a road down to a junction or a portal, which is at grade
    // or dug, and a road that may not be dug is laid at its grade whatever it says. Unbounded,
    // it ran away round loops of ways that climb steeply over their datum: each pin is eroded
    // at the grade over the ground and in the world both, so a ceiling taken round a loop
    // that climbs more than its grade allows came back lower than it left. Round Essingeleden's
    // decks and tubes on Stora Essingen it went 464 m down.
    const height = side === 'high' ? Math.max(wanted, Math.min(baseline.get(neighbourId)![vertex], rawCap.get(neighbourId)![vertex])) : wanted;
    let pin = pins.get(neighbourId);
    const current = pin ? pin[side][vertex] : side === 'high' ? Infinity : -Infinity;
    if (side === 'high' ? height >= current - JUNCTION_HEIGHT_EPSILON : height <= current + JUNCTION_HEIGHT_EPSILON) return false;
    if (!pin) {
      const count = roadById.get(neighbourId)!.points.length;
      pin = { high: new Array<number>(count).fill(Infinity), low: new Array<number>(count).fill(-Infinity) };
      pins.set(neighbourId, pin);
    }
    pin[side][vertex] = height;
    forgetBounds(neighbourId);
    return true;
  };

  let cursor = 0;
  let steps = 0;
  let sinceYield = 0;
  while (cursor < queue.length && steps < MAX_JUNCTION_RELAXATION_STEPS) {
    if (sinceYield > RELAXATION_VERTICES_PER_SLICE) {
      sinceYield = 0;
      yield;
    }
    steps += 1;
    const roadId = queue[cursor];
    cursor += 1;
    queued.delete(roadId);
    // The consumed prefix is dropped once it dominates, so a long relaxation doesn't grow
    // an unbounded array behind the cursor.
    if (cursor > 512 && cursor * 2 > queue.length) {
      queue.splice(0, cursor);
      cursor = 0;
    }

    const road = roadById.get(roadId)!;
    sinceYield += road.points.length;
    const free = unpinnedHeights(roadId);
    const bounds = pinBounds(roadId);
    const heights = pinned(free, bounds);
    const lifted = liftedHeights(roadId);
    const base = baseline.get(roadId)!;
    const position = roadIndexById.get(roadId)!;
    for (let vertex = 0; vertex < road.points.length; vertex += 1) {
      const lift = heights[vertex] - base[vertex];
      // A pin that holds this road here holds whatever it joins here too: handed back, it
      // brings the bridge an approach was lifted for down to the junction, not just the
      // approach, which would otherwise step down off the bridge's end. Binding over its floor
      // as well as its own height: a tube dug under its portal is held at its grade there by
      // its ceiling against the floor the street out of it hands it, and kept to itself, the
      // street lifted to the deck at its other end stood 1.7 m over the portal at Skanstull.
      const ceiling = bounds && bounds.ceiling[vertex] < Math.max(free[vertex], bounds.floor[vertex]) - JUNCTION_HEIGHT_EPSILON
        ? bounds.ceiling[vertex]
        : null;
      // Under what its lifts ask of it here, held by its dig or a pin: where it meets a deck
      // over it, the two have to settle between them where they meet (below).
      const held = heights[vertex] < lifted[vertex] - JUNCTION_HEIGHT_EPSILON;
      // What the road stands at, where a floor lifts it: under its ceiling, where the two
      // cross, as they do where the ground climbs faster than a road may either climb or be
      // dug. Handed its floor instead, the tube it runs into from a junction on a slope of 23%
      // by Hammarby came up a metre over the street's end.
      const floor = bounds && bounds.floor[vertex] > free[vertex] + JUNCTION_HEIGHT_EPSILON ? heights[vertex] : null;
      if (Math.abs(lift) <= JUNCTION_HEIGHT_EPSILON && ceiling === null && floor === null && !held) continue;
      for (const node of nodesAt(road.points[vertex], position, vertex)) {
        const neighbour = index.roads[node.roadIndex];
        let moved = false;
        if (ceiling !== null && baseline.has(neighbour.id)) moved = handOn(neighbour.id, node.vertex, ceiling, 'high') || moved;
        if (floor !== null && baseline.has(neighbour.id)) moved = handOn(neighbour.id, node.vertex, floor, 'low') || moved;
        // A deck over this road where they meet: the road comes up to it, as far as its pins
        // let it, and the deck comes down the rest. A dig is never carried into a deck, so a
        // road dug towards one comes up instead, as Klaratunneln's approach does to
        // Centralbron's upper deck; but a tube is never lifted over its grade, and a street
        // dug at one end climbs no faster than its grade from it. Brought only so far as
        // that, Söderleden's portal stood under the deck it runs out onto at Slussen by the
        // deck's whole lift, Essingeleden's by 4.5 m, and the decks at the end of a short
        // street up from Klaratunneln by 3.5 m at Tegelbacken. A deck is never pulled under
        // its grade (handOn), so nothing this hands on comes back round a loop any lower.
        if (neighbour.structure === 'bridge' && baseline.has(neighbour.id)) {
          // Counted against the slice: it sweeps the whole deck, every node of a road that
          // meets one, and a ramp's run of nodes under a long deck was a 21ms slice
          // counted as the ramp's few vertices.
          sinceYield += neighbour.points.length;
          const deckHeight = currentHeights(neighbour.id)[node.vertex];
          if (deckHeight > heights[vertex] + JUNCTION_HEIGHT_EPSILON) {
            const roof = bounds ? bounds.ceiling[vertex] : Infinity;
            if (deckHeight > roof + JUNCTION_HEIGHT_EPSILON) moved = handOn(neighbour.id, node.vertex, roof, 'high') || moved;
            if (handOn(roadId, vertex, Math.min(deckHeight, roof), 'low')) enqueue(roadId);
          }
        }
        if (lift > JUNCTION_HEIGHT_EPSILON) {
          ensure(neighbour.id);
          if (!baseline.has(neighbour.id)) continue;
          const target = rawTarget.get(neighbour.id)!;
          if (heights[vertex] > target[node.vertex] + JUNCTION_HEIGHT_EPSILON) {
            target[node.vertex] = heights[vertex];
            moved = true;
          }
        } else if (lift < -JUNCTION_HEIGHT_EPSILON) {
          ensure(neighbour.id);
          if (!baseline.has(neighbour.id)) continue;
          // A deck is never dug (above): capped, its floor still held it at grade at the node,
          // but the cap eroded at the grade across the rest of it and flattened all of it onto
          // the ground, as Centralbron's upper deck was where Klaratunneln's approach meets it,
          // with the ramp joining it still up in the air.
          if (neighbour.structure !== 'bridge') {
            const cap = rawCap.get(neighbour.id)!;
            // A road already dug as deep by another tunnel still joins this one's approaches:
            // its cutting is opened all the same. A carriageway only: a footpath or an archway
            // meeting the ramp is not a way into the tunnel, and spreading through them opened
            // every footpath underpass and courtyard arch the dig reached over the ground. (A
            // deck was left above: marked, it was given a cutting along it.)
            const joinsDeep = deep.has(roadId) && !deep.has(neighbour.id)
              && neighbour.structure !== 'tunnel' && getRoadFamily(neighbour.kind) !== 'path';
            if (joinsDeep) {
              deep.add(neighbour.id);
              moved = true;
            }
            if (heights[vertex] < cap[node.vertex] - JUNCTION_HEIGHT_EPSILON) {
              cap[node.vertex] = heights[vertex];
              moved = true;
            }
          }
        }
        // Whatever moved the neighbour, a ceiling handed to a deck included: left out of the
        // queue, a deck given one here never brought it along to its far end, and the deck
        // beyond stood 6.4 m over it at Essingen.
        if (!moved) continue;
        offGround.add(neighbour.id);
        enqueue(neighbour.id);
      }
    }
  }
}

/** Interpolated height along one road's own profile at `distanceAlong`, clamped to the
 * profile's own span. The one function rendering and physics both call — see this
 * file's header comment.
 *
 * `across` moves off the centreline, as a fraction of the half-width toward the `+offset`
 * kerb (-1 is the other kerb), and follows the deck's cross-fall there — see
 * RoadElevationSample.tilt. */
export function sampleRoadElevation(profile: RoadElevationProfile, distanceAlong: number, across = 0): number {
  const samples = profile.samples;
  if (samples.length === 0) return ROAD_BASE_ELEVATION;
  const at = (sample: RoadElevationSample) => sample.height + across * (sample.tilt ?? 0) / 2;
  if (samples.length === 1) return at(samples[0]);
  if (distanceAlong <= samples[0].distanceAlong) return at(samples[0]);
  const lastIndex = samples.length - 1;
  if (distanceAlong >= samples[lastIndex].distanceAlong) return at(samples[lastIndex]);
  // The first sample at or past the distance, halved for: a deck sheet asks this of every
  // way near each point it lays (bridgeDecks.ts), and walked from the start, a viaduct's
  // couple of hundred samples were most of what fitting a sheet to its heights cost.
  let low = 1;
  let high = lastIndex;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (distanceAlong <= samples[middle].distanceAlong) high = middle;
    else low = middle + 1;
  }
  // Only a NaN distance is past every sample here, and it read as the far end before.
  if (!(distanceAlong <= samples[low].distanceAlong)) return at(samples[lastIndex]);
  const prev = samples[low - 1];
  const curr = samples[low];
  const span = curr.distanceAlong - prev.distanceAlong;
  const t = span > 1e-9 ? (distanceAlong - prev.distanceAlong) / span : 0;
  return lerp(at(prev), at(curr), t);
}

/**
 * Side of one cell in the point-query index below, in meters. Sized to the *queries*
 * (a wheel contact point, a footfall — effectively a point) and to the quads filed in it,
 * which a draped road cuts into a few metres to a few tens of metres each.
 */
const ELEVATION_QUERY_CELL_METERS = 16;
/** A long straight quad on a motorway deck spans a few dozen cells at this size; past
 * this many it is checked against every query instead (createSpatialGrid). */
const ELEVATION_QUERY_MAX_CELLS_PER_QUAD = 256;

/** Every surface quad of one profile map at one margin, flattened so a query reads
 * numbers rather than chasing a profile, its surface cache and its arrays per visit. */
interface SurfaceQuadIndex {
  grid: SpatialGrid<number>;
  /** The road each quad belongs to, for `excludeRoadId`. */
  roadIds: string[];
  /** Two triangles per quad, nine numbers each. */
  triangles: Float64Array;
  /** Each quad's footprint as `minX, maxX, minZ, maxZ`. */
  boxes: Float64Array;
}

/**
 * Point-query index over one profile map's surface quads at one margin, memoized on the
 * map itself.
 *
 * `roadElevationAtPoint` is called from the physics ground callback, which runs a couple
 * of hundred point queries per tick, and from the railings, which ask every 20cm along
 * every parapet whether another deck meets it there. Filed by profile, a query walked
 * every quad of every profile whose bounds touched its cell, and a motorway's profile
 * is hundreds of quads long and touches a great many cells: on a central-Stockholm build
 * that walk was half of the whole build. Filed by quad, a query reads only the few quads
 * whose own footprint covers its cell.
 *
 * A profile map is built whole by `buildRoadElevationProfiles` and never mutated
 * afterwards, which is what makes memoizing on its identity safe: a rebuild produces a
 * new map, and the old index goes with the old map.
 */
const surfaceQuadIndexes = new WeakMap<Map<string, RoadElevationProfile>, Map<number, SurfaceQuadIndex>>();

/** Surfaces drawn as part of the decks without being any one road's: the fills joining
 * decks that stand side by side (roadCorridors.ts), per profile map. */
const attachedSurfaces = new WeakMap<Map<string, RoadElevationProfile>, AttachedRoadSurface[]>();

interface AttachedRoadSurface {
  /** Reported as the road a quad belongs to, for `excludeRoadId`; no road's own id, so a
   * railing asking past its own deck finds it. */
  id: string;
  /** Two triangles per quad, nine numbers each (x, y, z per corner). */
  triangles: readonly number[];
}

/**
 * Adds surfaces to what `roadElevationAtPoint` answers for this profile map, as they are
 * drawn: the margin a query asks at does not grow them, since a fill already reaches under
 * the decks either side of it. Must come before the map's first query or prepare: the
 * index is memoized on the map, and a surface attached after it is built is never seen.
 */
export function attachRoadSurfaces(profiles: Map<string, RoadElevationProfile>, surfaces: readonly AttachedRoadSurface[]): void {
  const attached = attachedSurfaces.get(profiles);
  if (attached) attached.push(...surfaces);
  else attachedSurfaces.set(profiles, [...surfaces]);
}

/** Per profile map, the roads answered from what was drawn of them (setDrawnRoadSurfaces)
 * rather than from their profiles. */
const drawnRoads = new WeakMap<Map<string, RoadElevationProfile>, Set<string>>();

/**
 * Answers `roadElevationAtPoint` for each of these roads from the faces it was drawn
 * with, in place of the ribbon its profile makes: `id` is the road's, and its triangles
 * are nine numbers each, in any number. The profile's ribbon is straight between samples
 * and tilted by each sample's cross-fall, where what is drawn is cut onto the elevation
 * grid's triangles across its width, and trimmed to where it leaves the ground; a body
 * stood on the one 5 to 50cm off the other, over a surface nobody could see. A road in
 * `onGround` was drawn by the ground's surface alone, which the terrain answers for. Drops
 * the map's query indexes, which the next prepare or query rebuilds with these.
 */
export function setDrawnRoadSurfaces(
  profiles: Map<string, RoadElevationProfile>,
  surfaces: ReadonlyArray<{ id: string; triangles: ArrayLike<number> }>,
  onGround: Iterable<string> = [],
): void {
  const drawn = drawnRoads.get(profiles) ?? new Set<string>();
  // Drawn only by the ground's surface: the ground answers for it. Its profile's ribbon
  // stood 20 to 50cm over the carriageway where the road's datum did, unseen.
  for (const id of onGround) if (profiles.has(id)) drawn.add(id);
  const attached: AttachedRoadSurface[] = [];
  for (const surface of surfaces) {
    if (!profiles.has(surface.id)) continue;
    drawn.add(surface.id);
    // Each triangle as a quad of two, itself twice: the index files quads, and two
    // neighbouring faces of a mesh need not be neighbours on the ground.
    const triangles: number[] = [];
    for (let at = 0; at + 9 <= surface.triangles.length; at += 9) {
      for (let copy = 0; copy < 2; copy += 1) for (let index = at; index < at + 9; index += 1) triangles.push(surface.triangles[index]);
    }
    if (triangles.length) attached.push({ id: surface.id, triangles });
  }
  drawnRoads.set(profiles, drawn);
  attachRoadSurfaces(profiles, attached);
  surfaceQuadIndexes.delete(profiles);
}

function attachedSurface(surface: AttachedRoadSurface): ProfileSurface {
  const boxes: number[] = [];
  for (let at = 0; at + 18 <= surface.triangles.length; at += 18) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let corner = at; corner < at + 18; corner += 3) {
      minX = Math.min(minX, surface.triangles[corner]);
      maxX = Math.max(maxX, surface.triangles[corner]);
      minZ = Math.min(minZ, surface.triangles[corner + 2]);
      maxZ = Math.max(maxZ, surface.triangles[corner + 2]);
    }
    boxes.push(minX, maxX, minZ, maxZ);
  }
  return { triangles: surface.triangles.slice(0, (boxes.length / 4) * 18), boxes };
}

function surfaceQuadIndex(profiles: Map<string, RoadElevationProfile>, margin: number): SurfaceQuadIndex {
  const cached = surfaceQuadIndexes.get(profiles)?.get(margin);
  if (cached) return cached;
  const job = surfaceQuadIndexJob(profiles, margin);
  while (!job.next().done) { /* a query that cannot wait: run the job through */ }
  return surfaceQuadIndexes.get(profiles)!.get(margin)!;
}

/** Profiles whose surfaces are triangulated between two yields of the index job: about
 * a millisecond's work on a central-Stockholm build. */
const SURFACES_PER_YIELD = 96;

function* surfaceQuadIndexJob(profiles: Map<string, RoadElevationProfile>, margin: number): Generator<void, void, void> {
  let byMargin = surfaceQuadIndexes.get(profiles);
  if (!byMargin) { byMargin = new Map(); surfaceQuadIndexes.set(profiles, byMargin); }
  if (byMargin.has(margin)) return;
  const surfaces: ProfileSurface[] = [];
  const owners: string[] = [];
  let quads = 0;
  const drawn = drawnRoads.get(profiles);
  for (const profile of profiles.values()) {
    if (profile.sheeted || drawn?.has(profile.roadId)) continue;
    const surface = profileSurface(profile, margin);
    surfaces.push(surface);
    owners.push(profile.roadId);
    quads += surface.boxes.length / 4;
    if (surfaces.length % SURFACES_PER_YIELD === 0) yield;
  }
  for (const attached of attachedSurfaces.get(profiles) ?? []) {
    const surface = attachedSurface(attached);
    surfaces.push(surface);
    owners.push(attached.id);
    quads += surface.boxes.length / 4;
    if (surfaces.length % SURFACES_PER_YIELD === 0) yield;
  }
  yield;
  const roadIds = new Array<string>(quads);
  const triangles = new Float64Array(quads * 18);
  const boxes = new Float64Array(quads * 4);
  let at = 0;
  for (let index = 0; index < surfaces.length; index += 1) {
    const surface = surfaces[index];
    const count = surface.boxes.length / 4;
    triangles.set(surface.triangles, at * 18);
    boxes.set(surface.boxes, at * 4);
    roadIds.fill(owners[index], at, at + count);
    at += count;
  }
  const grid = yield* createSpatialGridJob(
    Array.from({ length: quads }, (_, quad) => quad),
    (quad) => ({ minX: boxes[quad * 4], maxX: boxes[quad * 4 + 1], minZ: boxes[quad * 4 + 2], maxZ: boxes[quad * 4 + 3] }),
    { cellMeters: ELEVATION_QUERY_CELL_METERS, maxCellsPerItem: ELEVATION_QUERY_MAX_CELLS_PER_QUAD },
  );
  byMargin.set(margin, { grid, roadIds, triangles, boxes });
}

/**
 * Builds the point-query index `roadElevationAtPoint` will need at `margin`, sliced, so
 * the first query against a freshly built profile map is not the one that pays for it:
 * tens of milliseconds on a central-Stockholm build, which unsliced would be the railing
 * loop's first deck, or the physics step's first tick against the new world.
 */
export function* prepareRoadElevationQueriesJob(
  profiles: Map<string, RoadElevationProfile>,
  margin = 0,
): Generator<void, void, void> {
  if (profiles.size || attachedSurfaces.has(profiles)) yield* surfaceQuadIndexJob(profiles, margin);
}

/** Reused across queries: the physics step asks this a couple of hundred times a tick. */
const _queryBox = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };

/**
 * The road-surface counterpart to `terrainHeightAt`: height of whichever profiled road's
 * own paved surface (plus `margin`) covers `(x, z)`, or `null` off every one of them.
 * Where two profiled roads both cover the point (a deck crossing over a lower road), the
 * highest surface at or below `maxHeight` wins. Movement supplies its current
 * support height plus a small step allowance so an overhead deck cannot become ground. This is what feeds the shared ground-height callback physics uses (see
 * `terminalVelocityRuntime.tsx`), so a car on a bridge deck is grounded on the deck, not on the
 * terrain far beneath it.
 *
 * Reads the profile map alone, not a parallel road list. A profile already carries every
 * point, its distance along the road, and the road's width, so pairing the map back up
 * with `WorldRoad`s bought nothing and cost a fresh cumulative-distance array per road
 * per query — on a callback the physics step runs several times a frame. It also removes
 * the caller's need to guess which roads are profiled: the map itself is the answer, and
 * since `buildRoadElevationProfiles` now profiles approach ramps too, a guess made from
 * `structure` alone would have dropped a car back to terrain height the moment it left
 * the tagged deck for the ramp.
 */
export function roadElevationAtPoint(
  x: number,
  z: number,
  profiles: Map<string, RoadElevationProfile>,
  margin = 0,
  maxHeight = Infinity,
  minHeight = -Infinity,
  excludeRoadId?: string,
  excludeRoadIds?: ReadonlySet<string>,
  onlyRoadId?: string,
): number | null {
  let best: number | null = null;
  const { grid, roadIds, triangles, boxes } = surfaceQuadIndex(profiles, margin);
  // Only a quad whose footprint holds the point can answer, and such a quad is filed in
  // the point's own cell, so the query box is the point itself.
  _queryBox.minX = x;
  _queryBox.maxX = x;
  _queryBox.minZ = z;
  _queryBox.maxZ = z;
  // A quad filed in several cells is still visited once here, since a point touches one
  // cell; and taking the maximum would be idempotent if it were not.
  grid.forEachNear(_queryBox, (quad) => {
    if (x < boxes[quad * 4] || x > boxes[quad * 4 + 1] || z < boxes[quad * 4 + 2] || z > boxes[quad * 4 + 3]) return;
    if (roadIds[quad] === excludeRoadId || excludeRoadIds?.has(roadIds[quad])) return;
    if (onlyRoadId !== undefined && roadIds[quad] !== onlyRoadId) return;
    for (let i = quad * 18; i < quad * 18 + 18; i += 9) {
      const height = triangleHeightAt(x, z, triangles, i);
      if (height !== null && height <= maxHeight && height >= minHeight && (best === null || height > best)) best = height;
    }
  });
  return best;
}

interface ProfileSurface {
  /** Two triangles per quad, nine numbers each. */
  triangles: number[];
  /** Each quad's footprint as `minX, maxX, minZ, maxZ`. */
  boxes: number[];
}

/** The same triangles the renderer draws, including miters and endpoint overlaps. A
 * capsule around the centreline misses outer bends and invents round end caps. Each quad
 * is cut along the same diagonal as the drawn one (ribbonQuadCut): a tilted quad is not
 * flat, and cut the other way it would put the wheels centimetres off the road they are
 * drawn on. Not cached: the query index copies them, and is itself the cache. */
function profileSurface(profile: RoadElevationProfile, margin: number): ProfileSurface {
  const triangles: number[] = [];
  const boxes: number[] = [];
  if (profile.samples.length >= 2) {
    const points = extendRoadEndpoints(profile.samples.map(s => s.point), profile.width, undefined, profile.stubs);
    const frames = roadRibbonFrames(points, profile.width + margin * 2);
    const vertices = points.flatMap((point, i) => {
      const sample = profile.samples[Math.max(0, Math.min(profile.samples.length - 1, i - 1))];
      const halfTilt = (sample.tilt ?? 0) / 2;
      const frame = frames[i];
      return [
        point.x + frame.offsetX, sample.height + halfTilt, point.z + frame.offsetZ,
        point.x - frame.offsetX, sample.height - halfTilt, point.z - frame.offsetZ,
      ];
    });
    for (let i = 0; i < points.length - 1; i += 1) {
      const a = i * 2;
      const cut = ribbonQuadCut(vertices[a * 3 + 1], vertices[a * 3 + 4], vertices[a * 3 + 7], vertices[a * 3 + 10]);
      for (const corner of cut) {
        const vertex = a + corner;
        triangles.push(vertices[vertex * 3], vertices[vertex * 3 + 1], vertices[vertex * 3 + 2]);
      }
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let vertex = i * 2; vertex <= i * 2 + 3; vertex += 1) {
        const vx = vertices[vertex * 3];
        const vz = vertices[vertex * 3 + 2];
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        if (vz < minZ) minZ = vz;
        if (vz > maxZ) maxZ = vz;
      }
      boxes.push(minX - 1e-6, maxX + 1e-6, minZ - 1e-6, maxZ + 1e-6);
    }
  }
  return { triangles, boxes };
}

function triangleHeightAt(x: number, z: number, vertices: ArrayLike<number>, i: number): number | null {
  const ax = vertices[i], az = vertices[i + 2];
  const bx = vertices[i + 3], bz = vertices[i + 5];
  const cx = vertices[i + 6], cz = vertices[i + 8];
  const denominator = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (Math.abs(denominator) < 1e-10) return null;
  const a = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denominator;
  const b = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denominator;
  const c = 1 - a - b;
  if (a < -1e-8 || b < -1e-8 || c < -1e-8) return null;
  return a * vertices[i + 1] + b * vertices[i + 4] + c * vertices[i + 7];
}
