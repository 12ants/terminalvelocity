/**
 * Builds and owns the full Three.js scene graph for one WorldData snapshot: ground,
 * parks, water, roads, buildings/roofs, facades, and street furniture. `replace()`
 * tears down and rebuilds everything under one `root` group each time new world
 * data or render options arrive — simple to reason about, at the cost of not
 * diffing (acceptable at this world's scale).
 *
 * Surfaces are layered by small, deliberate Y offsets (ground < water < parks <
 * roads) plus matching `polygonOffset` so near-coplanar layers don't z-fight.
 */
import * as THREE from 'three';
import { generateStreetFurniture, objectYaw } from '@/world/props/streetFurniture';
import { buildFacadeRecord, resolveBuildingDoors, resolveBuildingWallColor, type NackaFacadeBuilding } from '@/world/buildings/facadeRecords';
import { buildCarriagewayIndexJob, type CarriagewayIndex } from '@/world/roads/carriagewayIndex';
import { buildWalkableIndexJob, lineBlocked, type WalkableIndex } from '@/world/roads/walkableIndex';
import { PAVEMENT_MIN_DENSITY, pavementWidthFor, takesDeckSidewalk, takesPavement, withPavingPattern } from '@/world/roads/pavements';
import { BACK_LIP, buildSidewalkIndexJob, sidewalkGeometryJob, tileSidewalkPieceJob, type PavementIndex, type SidewalkGround, type SidewalkPiece } from '@/world/roads/sidewalks';
import { createSurfaceTileCache, onCarriageway, planRoadSurfaceJob, planTileSidewalkJob, SURFACE_TILE, tileKerbDrops, type RoadSurfacePlan, type SurfaceArea, type SurfaceTile, type SurfaceWay } from '@/world/roads/roadSurface';
import { buildPavingGridJob, doorPavingJob, type PavedBuilding } from '@/world/roads/doorPaving';
import { createStairMesh, isGroundFlight, stairFooting, stairTreadsJob, type StairFooting } from '@/world/roads/stairways';
import { mergedTriangles, surfaceGeometry, tileTrianglesJob, type SurfaceGround, type SurfaceTriangles } from '@/world/roads/roadSurfaceMesh';
import { passageMouths, surfaceWaysForJob } from '@/world/roads/surfaceWays';
import { reliefContoursIn } from '@/world/roads/reliefContours';
import { planRoadMarkingsJob, takesMarkings } from '@/world/roads/roadMarkings';
import { mergeGeometriesJob } from '@/world/render/mergeGeometriesJob';
import { createFacadeRenderer, type NackaFacadeRenderer } from '@/world/buildings/facadeRenderer';
import {
  buildSkylineGeometry,
  createSkylineMaterial,
  simpleSkylineWalls,
  SKYLINE_CELL_METERS,
  skylineCellDistanceSq,
  skylineCellKey,
  skylineCellOf,
  skylineWallsOf,
  type SkylineBuilding,
  type SkylineWall,
} from '@/world/buildings/buildingSkyline';
import { createLodFadeUniforms, LOD_FADE_BAND, setLodFade, withLodFade } from '@/world/render/lodFade';
import { createBuildScheduler, type BuildJob } from './buildScheduler';
import type { LocalPoint, WorldArea, WorldBuilding, WorldData, WorldRailway, WorldRoad } from './types';
import {
  DEFAULT_RENDER_OPTIONS,
  resolveEffectiveRenderQuality,
  type EffectiveRenderQuality,
  type RenderOptions,
} from '@/world/render/renderOptions';
import { COBBLE_KIND, effectiveRoadKind, getOrCreateRoadMaterial, getRoadFamily, getRoadStyleKey, PAVED_FOOTWAY_KIND, PIER_KIND, ROAD_LANES, ROAD_PAINT_KIND, roadMeshRenderOrder, roadPaint, type RoadStyleKey } from '@/world/roads/roadStyle';
import { isSurfaceVisible } from '@/world/roads/surfaceVisibility';
import { generateStreetLightsJob, STREET_LAMP_SPACING, type LampPlacement } from '@/world/props/streetLights';
import { createStreetLightInstances, type StreetLightBatch } from '@/world/props/streetLightMeshes';
import { roadRibbonFrames, roadEndpointExtension, extendRoadEndpoints, ribbonQuadCut } from '@/world/roads/roadRibbon';
import { bridgeDeckColliders, bridgeRailingColliders, type BridgeCollider } from '@/world/roads/bridgeColliders';
import {
  createRailingMaterial,
  lineRailingSectionsJob,
  RAILING_JUNCTION_MARGIN,
  railingLookFor,
  roadRailingSections,
  type RailingLook,
  type RailingSection,
} from '@/world/roads/bridgeRailings';
import { createRailingBatches } from '@/world/roads/railingMeshes';
import {
  generateBusStops,
  SHELTER_BENCH_DEPTH,
  SHELTER_BENCH_LENGTH,
  SHELTER_BENCH_Z,
  SHELTER_DEPTH,
  SHELTER_SEAT_HEIGHT,
  SHELTER_WALL_TOP,
  SHELTER_WIDTH,
  type BusStopPlacement,
} from '@/world/roads/busStops';
import { generateMailboxes, MAILBOX_FOOTPRINT, MAILBOX_TOP, mappedMailboxes, type MailboxPlacement } from '@/world/props/mailboxes';
import { occupyMappedObjects, PavementOccupancy } from '@/world/props/pavementOccupancy';
import { keepNearest } from './placementBudget';
import { streamLeadMeters } from './streamPrediction';
import {
  createPedestrianSignals,
  createTrafficLights,
  findCrossingSignalsJob,
  findTrafficSignalsJob,
  PEDESTRIAN_SIGNAL_TOP,
  SIGNAL_FOOTPRINT,
  SIGNAL_TOP,
  type CrossingSignalSite,
  type PedestrianSignalBatch,
  type TrafficLightBatch,
} from '@/world/roads/trafficLights';
import { inferDrivingSideJob } from '@/world/roads/drivingSide';
import { createNeonSigns, generateNeonSignsJob, type NeonSignBatch, type NeonSignPlacement } from '@/world/buildings/neonSigns';
import { createNoSigns, generateNoSigns, type NoSignBatch, type NoSignPlacement } from '@/world/props/noSigns';
import {
  createLightShadows, lampShadowSources, signShadowSources, type LightShadowBatch, type LightShadowCaster,
} from '@/world/props/lightShadows';
import { matchStorefrontsJob, type StorefrontMatch } from '@/world/buildings/storefrontFrontage';
import { placeDoorway } from '@/world/places/placeLayout';
import { mappedTrees, scatterTrees, TREE_CROWN_SHAPES, type TreePlacement } from '@/world/terrain/vegetation';
import type { GrassGround } from '@/world/terrain/grassField';
import { buildGrassGroundJob } from '@/world/terrain/grassGround';
import { createGrassLayer } from '@/world/terrain/grassTufts';
import { setWindTime } from '@/world/render/wind';
import { buildCrownIndex, type CrownIndex } from '@/world/terrain/treeCrowns';
import { isInAnyWater, isInsideAnyBuilding, isPointOnAnyRoad, MAX_ROAD_HALF_WIDTH, roadReaches } from '@/world/roads/roadClearance';
import { linkPathEndsJob } from '@/world/roads/pathLinks';
import { bridgePierColliders, createBridgePierMeshes, placeBridgePiers, type BridgePier, type PierContext } from '@/world/roads/bridgePiers';
import { boundsOfPoints } from './spatialGrid';
import type { WorldProp } from '@/world/props/propRegistry';
import {
  busStopProps,
  mailboxProps,
  noSignProps,
  mappedObjectProps,
  parkedCarProps,
  pedestrianSignalProps,
  placedIds,
  railingProps,
  streetLightProps,
  trafficSignalProps,
  treeProps,
} from '@/world/props/registerWorldProps';
import { appendOsmPropInstances, createParkedCarInstances, placeParkedCars } from '@/world/props/osmProps';
import { pointInRing, pointSegmentDistanceSquared, ringBounds, ringCentroid } from './geo';
import { buildWaterIndex, WATER_SHELF_WIDTH, waterSampleAtXZ } from '@/world/terrain/waterIndex';
import { buildWaterwaysGeometryJob } from '@/world/terrain/waterways';
import { buildPitchMarkingsGeometry, createPitchEquipmentGroup, planSportsPitches, type PlannedPitch } from '@/world/terrain/sportsPitches';
import { elevationSamplerFor } from '@/world/terrain/elevation';
import { drapeOnLatticeJob } from '@/world/terrain/latticeDrape';
import { buildElevatedGroundJob, carveUnderWaterJob, groundFineBounds } from '@/world/terrain/groundMesh';
import { splitGeometryByTilesJob } from '@/world/render/splitGeometryJob';
import { createSpatialGrid } from '@/world/spatialGrid';
import { drivableTunnelIds } from '@/world/roads/tunnelScope';
import { createRailCorridorTest, hasBallastBed, railAsRoad } from '@/world/rails/railStyle';
import { buildRailGeometryJob, createRailMaterial, createSleeperMesh, RAIL_DECK_THICKNESS, type RailGeometryContext } from '@/world/rails/railGeometry';
import {
  BRIDGE_CHAIN_EXTENSION_METERS,
  extendConnectedBridgeChainsJob,
  extendConnectedRailChainsJob,
  PROFILE_PAD_METERS,
  RAIL_CHAIN_REACH_METERS,
  snapshotBoundaryTest,
} from '@/world/roads/structureReach';
import { planTunnelsJob, type TunnelPlan, type TunnelWayInput } from '@/world/roads/tunnelPlan';
import { createTunnelFootprints, tunnelColliders, type TunnelFootprints } from '@/world/roads/tunnelGround';
import { buildTunnelGeometryJob, createTunnelLights, createTunnelMaterial, type TunnelMaterialKind } from '@/world/roads/tunnelGeometry';
import { createGroundCuts, planeToWorld, subtractCutsFromArea, subtractCutsJob, type GroundCuts } from '@/world/terrain/groundCuts';
import { differenceToPolygons, offsetPaths, ringsToPaths, type Box } from '@/world/roads/polygonOps';
import { createPlatformMarkingMaterial, planPlatforms, platformBox, platformColliders, platformLineAreas, platformMarkingsGeometry, platformPieceJob, type PlatformPlan } from '@/world/roads/platforms';
import { applyFogCull, fogCullEntry, fogOpaqueDepth, type FogCullEntry } from '@/world/render/fogCull';
import { buildPlinthGeometry, type PlinthDoorCutout } from '@/world/buildings/plinths';
import {
  areaTerrainHeight,
  buildGroundIndex,
  buildTerrainIndex,
  DEFAULT_TERRAIN_SETTINGS,
  footprintGround,
  insetRing,
  stableNumber,
  terrainBreaksAlongSegment,
  terrainSignatureInBox,
  terrainClearanceFor,
  terrainHeightAtIndexed,
  terrainHeightAtXZIndexed,
  terrainReliefEnvelopeAtXZIndexed,
  waterSurfaceHeightAtIndexed,
  type TerrainClearance,
  type TerrainIndex,
} from '@/world/terrain/terrain';
import {
  atGradeAround,
  attachRoadSurfaces,
  buildRoadElevationProfilesJob,
  BRIDGE_DECK_THICKNESS,
  drapeRoadPolyline,
  isElevatedRoadProfile,
  prepareRoadElevationQueriesJob,
  roadElevationAtPoint,
  ROAD_BASE_ELEVATION,
  ROAD_DECK_LIFT,
  ROAD_TERRAIN_CLEARANCE,
  roadGradeAtXZ,
  roadReliefGradeAtXZ,
  sampleRoadElevation,
  sampleRoadLift,
  type RoadElevationProfile,
} from '@/world/roads/roadElevationProfile';
import { planRoadCrossingsJob } from '@/world/roads/roadCrossings';
import { islandLamp, islandSidewalkPieceJob, type CrossingIsland } from '@/world/roads/crossingIslands';
import { createDeckSheetCache, footwayDeckWays, planDeckSheetsJob, RAILING_MIN_LIFT, type DeckFootway, type DeckSheet, type DeckWay } from '@/world/roads/bridgeDecks';
import { buildDrapedParkGeometryJob, buildParkGeometry } from '@/world/terrain/terrainGeometry';
import { buildDensityGrid, cityShare, densityAt, groundToneFor, landuseCityShare, toneLanduse, type DensityGrid } from '@/world/terrain/groundTone';
import {
  lawnInTown,
  SURFACE_LAWN_ATTRIBUTE,
  surfaceFrameFor,
  surfaceInTown,
  surfacePatternFor,
  stillSurface,
  withGroundSurface,
  withSurfacePattern,
} from '@/world/terrain/surfacePattern';
import { resolveRoofStyle, type RoofStyle } from '@/world/buildings/roofStyle';
import {
  buildPitchedRoofData,
  gableTone,
  planRoof,
  type PitchedRoofData,
  type RoofShape,
} from '@/world/buildings/roofShape';
import { collectRooftopDetails, type RooftopBuildingInput, type RooftopPlacement } from '@/world/buildings/rooftopDetails';
import {
  createShallowsMaterial,
  createShorelineFoamMaterial,
  createWaterMaterial,
  GROUND_DITHERING,
  groundSurfaceMaterial,
  landuseMaterialOptions,
  type GroundSurfaceMaterial,
  setWaterAnimationTime,
  setWaterSky,
} from '@/world/render/worldMaterials';
import {
  applyLampLight,
  applySceneLighting,
  createLampLightUniforms,
  setLampPoolNight,
  withLampPools,
  type SceneLighting,
} from '@/world/render/shaderLighting';
import {
  createLampLightBinding,
  lampCoverageRadius,
  lampLightRect,
  neonSpillSources,
  noSignSpillSources,
  shelterLightSources,
  splatLampLightJob,
  streetLampSources,
  type LampLightBinding,
} from '@/world/props/lampLightMap';
import {
  INSPECTION_USER_DATA_KEY,
  sanitizeInspectionProperties,
  type WorldInspectionRecord,
} from './inspection';

/**
 * Everything about where a road's surface actually is, in one value: the polyline extended
 * past each mapped endpoint (and, over terrain, with a vertex wherever the ground under it
 * bends), the height of the deck at every one of those points, and how far each of those
 * stands over the road's own at-grade surface.
 *
 * The carriageway, its slab walls, and its railings are three separate meshes in two
 * different materials, and all three have to agree to the millimetre about where the deck
 * is or the bridge visibly comes apart. Deriving all of them from one function is what
 * makes that structural rather than a matter of keeping three copies in step.
 *
 * `lifts` is the quantity `ROAD_DECK_LIFT` is expressed in: height above the road's own
 * at-grade surface — its class base, or just clear of the terrain it crosses — so it is
 * zero for the overwhelming majority of roads and only grows where grade separation reached
 * them. A road following the bank of a wood is on the ground, not a metre up on a deck.
 */
interface RoadDeckSamples {
  points: LocalPoint[];
  elevations: number[];
  baseElevation: number;
  lifts: number[];
  /** How much higher each point's `+offset` kerb stands than its `-offset` one, with the
   * elevation at the centre between them — see RoadElevationSample.tilt. */
  tilts: number[];
}

export function roadDeckSamples(
  road: WorldRoad,
  terrain: TerrainClearance[] = [],
  profile?: RoadElevationProfile,
  terrainIndex?: TerrainIndex,
): RoadDeckSamples {
  const baseElevation = roadSurfaceElevation(road);
  if (profile && profile.samples.length >= 2) {
    // The profile's own vertices, not the road's: the profile builder drapes them over the
    // terrain (adding vertices where the bank bends), and physics builds its surface from
    // exactly these, so drawing through any other set would part the two again.
    const samples = profile.samples;
    const last = samples.length - 1;
    // extendRoadEndpoints adds one stub at each end, so extended index i is sample i-1,
    // and both stubs carry their end's height flat — the same thing physics does.
    const sampleAt = (index: number) => samples[Math.max(0, Math.min(last, index - 1))];
    const points = extendRoadEndpoints(samples.map((sample) => sample.point), road.width, undefined, profile.stubs);
    const elevations = points.map((_, index) => sampleAt(index).height);
    const lifts = points.map((_, index) => {
      const sample = sampleAt(index);
      return sample.height - (sample.grade ?? baseElevation);
    });
    const tilts = points.map((_, index) => sampleAt(index).tilt ?? 0);
    return { points, elevations, baseElevation, lifts, tilts };
  }
  const extended = extendRoadEndpoints(road.points, road.width);
  const level = extended.map(() => 0);
  if (extended.length < 2) {
    return { points: extended, elevations: extended.map(() => baseElevation), baseElevation, lifts: level, tilts: level };
  }
  const draped = drapeRoadPolyline(extended, road.width, baseElevation, terrainIndex ?? buildTerrainIndex(terrain));
  return {
    points: draped.points,
    elevations: draped.elevations,
    baseElevation,
    lifts: draped.points.map(() => 0),
    tilts: draped.tilts,
  };
}

/**
 * Builds one continuous ribbon for the whole polyline instead of stitching
 * independent quads per segment — each interior point gets a *mitered* normal
 * (the bisector of its two adjacent segment normals, stretched to keep the
 * road's true width across the bend) so consecutive segments share exact edge
 * vertices and the road reads as one cohesive line instead of a chain of
 * slightly gapped/overlapping slabs at every corner.
 *
 * Also emits `aRoadUV`: x is distance along the road in meters (for dash
 * phase), y is -1..1 across the width (for the lane markings and edge fade), and z ramps
 * 0..1 across the endpoint extension so the shader can dissolve each tip (see below) —
 * except where the tip is up on a deck, which has an approach ramp to hand over to
 * rather than ground to dissolve against.
 *
 * `terrain` (see computeTerrainClearance) lets a road follow whichever park/landuse
 * mound it happens to pass through instead of being buried inside it — see the doc
 * comment on computeTerrainClearance for why that's needed at all, and
 * roadElevationProfile.ts's drapeRoadPolyline for how the ribbon is laid over it.
 *
 * Each end is extended slightly past its own mapped endpoint (see extendRoadEndpoints)
 * so two roads meant to meet at a shared junction node visually overlap there instead
 * of leaving a hairline gap from tiny coordinate mismatches between the source ways.
 *
 * `profile`, when given, is this road's own `RoadElevationProfile` (see
 * roadElevationProfile.ts) — the same sampled heights physics reads through
 * `roadElevationAtPoint`/`sampleRoadElevation`, so a bridge deck or tunnel dig renders
 * exactly where a vehicle driving it will actually be grounded. Omitted, the road is
 * draped over the terrain directly, which is what every ordinary road gets.
 */
export function buildRoadGeometry(
  road: WorldRoad,
  terrain: TerrainClearance[] = [],
  profile?: RoadElevationProfile,
  // Optional pre-built spatial index (see terrain.ts's buildTerrainIndex) over the same
  // `terrain` array. A caller building geometry for many roads against one terrain
  // profile — the normal world-build case — builds this once and passes it through
  // rather than paying to rebuild it on every road. Falls back to indexing `terrain`
  // itself so a caller that only has the plain array (tests, the World Editor preview)
  // still gets a spatial index rather than the old per-point linear scan.
  terrainIndex?: TerrainIndex,
): THREE.BufferGeometry {
  const deck = roadDeckSamples(road, terrain, profile, terrainIndex);
  const geometry = new THREE.BufferGeometry();
  if (deck.points.length < 2) return geometry;
  // Each end's stub, as extendRoadEndpoints laid it.
  const stubOf = (atStart: boolean) => (atStart ? profile?.stubs?.start : profile?.stubs?.end) ?? roadEndpointExtension(road.width);
  const { points, elevations, lifts, tilts } = deck;

  // The tip fade spans exactly the stub extendRoadEndpoints added — the mapped endpoint
  // is still a vertex of its own, which is what pins the channel to 1 there — so the road
  // is fully opaque everywhere it was actually surveyed and only the overlap it grew for
  // junction coverage dissolves.
  const startCap = stubOf(true);
  const endCap = stubOf(false);
  const totalLength = polylineLength(points);
  const frames = roadRibbonFrames(points, road.width);
  const halfWidth = road.width / 2;
  const positions: number[] = [];
  const roadUVs: number[] = [];
  const roadSides: number[] = [];
  let arcLength = 0;

  for (let index = 0; index < points.length; index += 1) {
    const curr = points[index];
    const y = elevations[index];
    const halfTilt = tilts[index] / 2;
    const { normalX: nx, normalZ: nz, offsetX: offX, offsetZ: offZ } = frames[index];

    positions.push(curr.x + offX, y + halfTilt, curr.z + offZ, curr.x - offX, y - halfTilt, curr.z - offZ);
    // Unit across-direction in x/z (miter scale deliberately left off — this is a
    // direction, not an offset), so the shader can tilt the surface normal toward the
    // crown (see ROAD_CAMBER). y is the road's half-width, which the lane markings are
    // laid out in metres against: a merged bucket holds roads of every width, and a
    // direction has no use for its y.
    roadSides.push(nx, halfWidth, nz, nx, halfWidth, nz);
    const fromStart = startCap > 0 ? Math.min(1, arcLength / startCap) : 1;
    const fromEnd = endCap > 0 ? Math.min(1, (totalLength - arcLength) / endCap) : 1;
    const groundedFade = Math.min(fromStart, fromEnd);
    // A tip standing off the ground has nothing to dissolve into. The dissolve is there
    // to hide the rectangular lip a ribbon otherwise ends on against the ground it lies
    // on; a deck's end hands over to the approach ramp that carries it back down (see
    // roadElevationProfile.ts's propagateRampsAcrossJunctions), so fading it only makes
    // the deck — walls, underside and end cap, which all inherit this channel — go
    // see-through exactly where the two meet.
    const lifted = Math.min(1, Math.max(0, lifts[index] / ROAD_DECK_LIFT));
    const endFade = groundedFade + (1 - groundedFade) * lifted;
    roadUVs.push(arcLength, 1, endFade, arcLength, -1, endFade);
    if (index < points.length - 1) {
      const next = points[index + 1];
      arcLength += Math.hypot(next.x - curr.x, next.z - curr.z);
    }
  }

  const indices: number[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = index * 2;
    const cut = ribbonQuadCut(positions[a * 3 + 1], positions[a * 3 + 4], positions[a * 3 + 7], positions[a * 3 + 10]);
    for (const corner of cut) indices.push(a + corner);
  }

  // Elevated decks get real vertical thickness: an underside ribbon plus side and end
  // walls, so the deck reads as a solid slab from below/the side instead of an infinitely
  // thin plane. Ordinary and tunnel roads are left as the single top ribbon — a tunnel's
  // "underside" is whatever terrain it was cut into, not open air, so there is nothing to
  // read as flat there.
  const thickness = deckThicknessProfile(road, lifts);
  if (thickness) extrudeDeckUnderside(points, positions, roadUVs, roadSides, indices, thickness);

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aRoadUV', new THREE.Float32BufferAttribute(roadUVs, 3));
  geometry.setAttribute('aRoadSide', new THREE.Float32BufferAttribute(roadSides, 3));
  // A carriageway's ribbon is the one asphalt, unpainted, like the surface it climbs out of
  // (roadSurfaceMesh.ts): its lines are strips of their own. A path or a pier keeps its own.
  const paint = roadPaint(positions.length / 3, getRoadFamily(road.kind) === 'path' || road.kind === PIER_KIND ? 1 : 0, ROAD_LANES.style);
  geometry.setAttribute('aRoadPaint', new THREE.Float32BufferAttribute(paint, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Per-point slab thickness for a road, or `null` for the overwhelming majority that are
 * plain ribbons on the ground.
 *
 * Two things get a slab, and they have to be one continuous one or the bridge visibly
 * stops being a bridge partway along itself:
 *
 * - A road tagged `bridge` is a deck over its whole tagged span, at full thickness, on the
 *   tag alone. It is the span someone surveyed as a structure.
 * - A road the elevation profile *lifted* — an approach ramp, which OSM does not tag at all
 *   (see roadElevationProfile.ts's propagateRampsAcrossJunctions) — is a deck for as long
 *   as it is genuinely in the air. Before this, the ramp carrying a deck back to street
 *   level was drawn as a bare ribbon, so a viaduct ended in a paper streamer hanging off
 *   the end cap of its own slab.
 *
 * The ramp's thickness tapers with its lift, reaching zero exactly where the ramp reaches
 * grade, so the slab closes itself off into the ground instead of ending on a step. A
 * tagged bridge does not taper: it is a structure end to end, and its own approaches are
 * the neighbouring ways that ramp.
 */
function deckThicknessProfile(road: WorldRoad, lifts: number[]): number[] | null {
  if (road.structure === 'bridge') return lifts.map(() => BRIDGE_DECK_THICKNESS);
  let anyThickness = false;
  const thickness = lifts.map((lift) => {
    const value = BRIDGE_DECK_THICKNESS * Math.min(1, Math.max(0, lift / ROAD_DECK_LIFT));
    if (value > DECK_THICKNESS_EPSILON) anyThickness = true;
    return value;
  });
  return anyThickness ? thickness : null;
}

/** Below this (1mm) a slab has no visible depth at all, so its walls and caps are not
 * worth the triangles — the thickness taper's own "this is back at grade" test. */
const DECK_THICKNESS_EPSILON = 1e-3;

/**
 * Appends an underside ribbon (offset each point's own `thickness` below the top one
 * already written into `positions`) plus the side and end walls joining the two, turning a
 * flat ribbon into a closed slab. A per-point thickness rather than a single depth is what
 * lets an approach ramp's slab taper into the ground — see `deckThicknessProfile`. `positions`/`roadUVs`/`roadSides`/`indices` are the same arrays
 * buildRoadGeometry's top-ribbon loop just filled — the top ribbon's per-point pairs are
 * at buffer indices `[index*2, index*2+1]` (left, right), which this reads to place every
 * vertex it adds.
 *
 * **Every face group gets its own copies of the vertices it needs** rather than sharing
 * the top ribbon's. `computeVertexNormals` averages the faces meeting at a vertex, and a
 * road ribbon is only two vertices wide — so when the walls hung off the top ribbon's own
 * vertices, *every* vertex of the deck surface was a wall corner too. The deck's normal
 * came out tilted outward (measurably: 0.16 in x against a flat road's clean 0,1,0) and,
 * because the two ends contribute differently, tilted by different amounts on its two
 * sides, so a deck was lit as a shallow lopsided roof instead of as a flat carriageway.
 * The walls had the mirror-image problem: each picked up the deck's up-normal and took
 * direct sun as if it were a floor. Copies cost 8N+8 vertices per deck against 4N, on the
 * ~2% of roads that are bridges, and every face group ends up with the normal it actually
 * has.
 *
 * `aRoadUV`/`aRoadSide` values are duplicated from the corresponding top vertex: the
 * underside and edges don't need the top surface's own camber shading, only attribute
 * buffers the same length as `position` so the shared road material doesn't choke on a
 * mismatched vertex count.
 */
function extrudeDeckUnderside(
  points: LocalPoint[],
  positions: number[],
  roadUVs: number[],
  roadSides: number[],
  indices: number[],
  thickness: number[],
): void {
  const count = points.length;
  /** Copies top-ribbon vertex `source`, optionally dropped to the underside by that
   * *point's* own thickness, and returns the new vertex's own index. All three attribute
   * arrays are 3-component, so one offset indexes every one of them. */
  const copyVertex = (source: number, toUnderside: boolean): number => {
    const at = source * 3;
    const index = positions.length / 3;
    // Two top vertices per point (left, right), so the point a buffer vertex belongs to
    // is its own index halved — which is what pairs it with its entry in `thickness`.
    const drop = toUnderside ? thickness[source >> 1] : 0;
    positions.push(positions[at], positions[at + 1] - drop, positions[at + 2]);
    roadUVs.push(roadUVs[at], roadUVs[at + 1], roadUVs[at + 2]);
    roadSides.push(roadSides[at], roadSides[at + 1], roadSides[at + 2]);
    return index;
  };

  // Underside: its own pairs, wound the opposite way from the top so its normal faces down.
  const underside: number[] = [];
  for (let index = 0; index < count; index += 1) {
    underside.push(copyVertex(index * 2, true), copyVertex(index * 2 + 1, true));
  }
  for (let index = 0; index < count - 1; index += 1) {
    const a = underside[index * 2], b = underside[index * 2 + 1];
    const c = underside[(index + 1) * 2], d = underside[(index + 1) * 2 + 1];
    indices.push(a, b, d, a, d, c);
  }

  // Side walls: the left edge (…*2) and the right edge (…*2+1), each a strip running the
  // length of the deck with its own top and bottom copies.
  for (const side of [0, 1]) {
    const wall: number[] = [];
    for (let index = 0; index < count; index += 1) {
      wall.push(copyVertex(index * 2 + side, false), copyVertex(index * 2 + side, true));
    }
    for (let index = 0; index < count - 1; index += 1) {
      const topA = wall[index * 2], botA = wall[index * 2 + 1];
      const topB = wall[(index + 1) * 2], botB = wall[(index + 1) * 2 + 1];
      if (side === 0) indices.push(topA, botA, topB, topB, botA, botB);
      else indices.push(topA, topB, botA, topB, botB, botA);
    }
  }

  // End caps, so the extrusion doesn't read as hollow from directly off either tip. A tip
  // the taper has already brought back to grade has no hollow to close — the slab is zero
  // deep there — so it is skipped rather than emitted as four coincident vertices.
  const capQuad = (point: number, flip: boolean) => {
    if (thickness[point] <= DECK_THICKNESS_EPSILON) return;
    const top0 = copyVertex(point * 2, false), top1 = copyVertex(point * 2 + 1, false);
    const bot0 = copyVertex(point * 2, true), bot1 = copyVertex(point * 2 + 1, true);
    if (flip) indices.push(top0, top1, bot1, top0, bot1, bot0);
    else indices.push(top0, bot1, top1, top0, bot0, bot1);
  };
  capQuad(0, true);
  capQuad(count - 1, false);
}

const ROAD_LAYER: Record<string, number> = {
  path: 0, footway: 0, [PAVED_FOOTWAY_KIND]: 0, service: 1, residential: 2, street: 2,
  tertiary: 3, secondary: 4, primary: 5, trunk: 6, motorway: 7,
};

/** Vertical gap between two consecutive road classes. Wide enough to survive the
 * logarithmic depth buffer's precision at the distances roads are actually seen from
 * (roughly a millimeter at 100m), small enough that a motorway crossing a footpath
 * still reads as one road surface rather than a ramp. */
const ROAD_CLASS_STEP = 0.006;

/**
 * Stable, class-ordered road elevation: a bigger road always sits above a smaller one it
 * crosses, so intersections resolve by class instead of by whichever way happened to be
 * nearer the camera that frame.
 *
 * Deliberately *not* jittered per road id. The old version added up to 1.7mm of per-id
 * noise to separate same-class roads, which is below the depth buffer's resolution at any
 * real viewing distance — it never separated anything, it only made the layering harder to
 * reason about. Same-class overlaps are now resolved by draw order instead
 * (see roadRenderOrder), which is exact rather than approximate.
 */
export function roadSurfaceElevation(road: WorldRoad): number {
  return ROAD_BASE_ELEVATION + (ROAD_LAYER[road.kind] ?? 2) * ROAD_CLASS_STEP;
}

/** Number of distinct draw slots reserved per road class — see roadRenderOrder. */
const ROAD_ORDER_SLOTS = 64;

/**
 * A deterministic per-road draw slot, which is what actually kills same-class
 * intersection flicker.
 *
 * Two roads of the same class are exactly coplanar where they cross, so the depth test
 * alone cannot separate them: whichever draws second wins that pixel. Three sorts opaque
 * objects sharing a material by distance from the camera, so the winner flipped as the
 * camera moved — the shimmering seam at every junction. Pinning each road to its own
 * renderOrder makes that ordering camera-independent: one of the two roads consistently
 * covers the overlap, exactly like a real resurfaced junction, and nothing flickers.
 *
 * Classes are kept in separate bands so draw order agrees with roadSurfaceElevation
 * rather than fighting it.
 */
export function roadRenderOrder(road: WorldRoad): number {
  let hash = 0;
  for (const character of road.id) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) | 0;
  return (ROAD_LAYER[road.kind] ?? 2) * ROAD_ORDER_SLOTS + (Math.abs(hash) % ROAD_ORDER_SLOTS);
}

/** The built-up density (groundTone.ts) over which a footway is paved rather than gravel:
 * the raised pavements' own, so where the streets have pavements the footways off them are
 * paved, as the suburbs' asphalt footways and cycle paths are. At twice it, every footway
 * in Nacka stayed gravel. Woods and fields are under it and keep their gravel. */
export const PAVED_PATH_MIN_DENSITY = PAVEMENT_MIN_DENSITY;
/** Classes a footway can be paved from. A track or a bridleway is dirt wherever it runs,
 * and steps are drawn as steps. */
const PAVEABLE_PATH_KINDS = new Set(['path', 'footway', 'pedestrian', 'cycleway', 'corridor']);
/** A pedestrian street's paving, paved: Västerlånggatan is five to seven metres between its
 * facades, Drottninggatan twelve and more. Drawn at the map's two metres it was a footpath
 * down a strip of bare ground between the shopfronts. What lies past a facade is under its
 * wall, and the pavement runs on to one standing a few metres further (doorPaving.ts). */
export const PEDESTRIAN_STREET_WIDTH = 7;

/**
 * `roads` with each footway that runs mostly through built-up ground (at least half its
 * vertices over PAVED_PATH_MIN_DENSITY) given PAVED_FOOTWAY_KIND: drawn as concrete paving,
 * as a city footway is, rather than the park path's gravel. It kept the gravel right up to
 * the raised pavement it ran into, a beige stripe ending at a grey kerb in the middle of
 * the city. The same objects for everything else, and per road rather than per stretch:
 * a ribbon is one style from end to end.
 */
export function repavePaths(roads: readonly WorldRoad[], density: DensityGrid | null): WorldRoad[] {
  if (!density) return roads.slice();
  return roads.map((road) => {
    if (!PAVEABLE_PATH_KINDS.has(road.kind) || road.points.length < 2) return road;
    let dense = 0;
    for (const point of road.points) if (densityAt(density, point.x, point.z) >= PAVED_PATH_MIN_DENSITY) dense += 1;
    if (dense * 2 < road.points.length) return road;
    // Only on the ground: on a bridge or in a tunnel a pedestrian way is its structure's width.
    const street = road.pedestrian && (road.structure ?? 'ground') === 'ground' && (road.layer ?? 0) === 0;
    return { ...road, kind: PAVED_FOOTWAY_KIND, ...(street ? { width: Math.max(road.width, PEDESTRIAN_STREET_WIDTH) } : {}) };
  });
}

/**
 * What the profile builder needs to stand piers on a deck over the water (see its
 * `waterDeck` option): which roads are piers, and the surface of the water under a point —
 * the highest water polygon containing it and not one of its islands, the same answer the
 * runtime's water index gives. Only the polygons some pier's box overlaps are asked, and
 * none at all when the build has no pier.
 */
function pierWaterDeck(
  roads: readonly WorldRoad[],
  water: readonly WorldArea[],
  surfaceOf: (water: WorldArea) => number,
): { carries: (road: WorldRoad) => boolean; surfaceAt: (x: number, z: number) => number | null } | undefined {
  const piers = roads.filter((road) => road.kind === PIER_KIND).map((road) => ringBounds(road.points));
  if (piers.length === 0) return undefined;
  const overlaps = (a: ReturnType<typeof ringBounds>, b: ReturnType<typeof ringBounds>) =>
    a.maxX >= b.minX && a.minX <= b.maxX && a.maxZ >= b.minZ && a.minZ <= b.maxZ;
  // Every pier's box at once first: most of a snapshot's water is nowhere near any pier.
  const all = {
    minX: Math.min(...piers.map((pier) => pier.minX)), maxX: Math.max(...piers.map((pier) => pier.maxX)),
    minZ: Math.min(...piers.map((pier) => pier.minZ)), maxZ: Math.max(...piers.map((pier) => pier.maxZ)),
  };
  const candidates: Array<{ area: WorldArea; bounds: ReturnType<typeof ringBounds> }> = [];
  for (const area of water) {
    const bounds = ringBounds(area.rings[0] ?? []);
    if (overlaps(all, bounds) && piers.some((pier) => overlaps(pier, bounds))) candidates.push({ area, bounds });
  }
  const probe = { x: 0, z: 0 };
  return {
    carries: (road) => road.kind === PIER_KIND,
    surfaceAt: (x, z) => {
      let surface: number | null = null;
      probe.x = x;
      probe.z = z;
      for (const { area, bounds } of candidates) {
        if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
        if (!pointInRing(probe, area.rings[0])) continue;
        let onIsland = false;
        for (let ring = 1; ring < area.rings.length && !onIsland; ring += 1) onIsland = pointInRing(probe, area.rings[ring]);
        if (onIsland) continue;
        const height = surfaceOf(area);
        if (surface === null || height > surface) surface = height;
      }
      return surface;
    },
  };
}

/** One merged road draw call's worth of input: the style it paints as, whether it stands
 * off the ground (which decides the material variant and the render-order band), and the
 * per-road geometry waiting to be merged into it. */
interface RoadMeshBucket {
  styleKey: RoadStyleKey;
  elevated: boolean;
  /** Zebra crossings, drawn after every ground surface (roadMeshRenderOrder). */
  crossing?: boolean;
  /** Ribbons inside a tunnel's tube, lit by it. */
  tunnel?: boolean;
  entries: { road: WorldRoad; geometry: THREE.BufferGeometry }[];
}

/** A street's vertex this near one of a dug way's is the node the two meet at: the profile
 * builder's own junction snap (tunnelPlan.ts' END_SNAP). */
const JUNCTION_NODE = 0.75;
/** A street within reach of a dug way and this near parallel to it (25 degrees) runs
 * alongside it: one crossing over it crosses at an angle. */
const ALONGSIDE_COS = Math.cos((25 * Math.PI) / 180);

/** How far round a tunnel's cutting nothing is placed: the occupancy test asks a post's
 * centre alone, and one centred on the cutting's rim stood half over the wall's top. */
const CUTTING_KEEP_OUT = 0.6;

/**
 * Whether a carriageway at grade covers (x, z): a street crossing a tunnel's cutting, which
 * is roofed there so the street is not left over a hole (tunnelPlan.ts). Only the roads near
 * the tunnels are filed: the test is asked along the cuttings alone, and a grid over every
 * road in range for that would cost more than all the asking.
 *
 * Asked for a way, a street that meets that way at a node of the map, or runs alongside it,
 * is not over it: the junction the dug road climbs out to, or the other carriageway of the
 * same road, which is drawn overlapping it. Counted as cover, a dig a few decimetres deep
 * beside its own other carriageway was roofed with a tube, and the roof stood five metres
 * over the street (at Slussen, four portals at once). A street crossing over shares no node
 * with the road under it and crosses it at an angle.
 */
export function atGradeCarriagewayTest(
  roads: readonly WorldRoad[],
  profiles: Map<string, RoadElevationProfile>,
  ways: readonly TunnelWayInput[],
): (x: number, z: number, wayId?: string) => boolean {
  const job = atGradeCarriagewayTestJob(roads, profiles, ways);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Dug ways whose meeting and alongside streets are found between two yields of
 * atGradeCarriagewayTestJob: round Sergels torg all 300 at once took 27 ms. */
const COVER_WAYS_PER_YIELD = 24;

/** `atGradeCarriagewayTest` in slices. */
export function* atGradeCarriagewayTestJob(
  roads: readonly WorldRoad[],
  profiles: Map<string, RoadElevationProfile>,
  ways: readonly TunnelWayInput[],
): Generator<void, (x: number, z: number, wayId?: string) => boolean, void> {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const way of ways) {
    for (const sample of way.profile.samples) {
      minX = Math.min(minX, sample.point.x);
      maxX = Math.max(maxX, sample.point.x);
      minZ = Math.min(minZ, sample.point.z);
      maxZ = Math.max(maxZ, sample.point.z);
    }
  }
  const pad = MAX_ROAD_HALF_WIDTH * 2;
  const segments: Array<{ ax: number; az: number; bx: number; bz: number; half: number; road: string }> = [];
  const vertices: Array<{ x: number; z: number; road: string }> = [];
  for (const road of roads) {
    if (road.points.length < 2 || getRoadFamily(road.kind) === 'path') continue;
    if (road.structure === 'tunnel' || road.structure === 'bridge' || profiles.get(road.id)?.tunnel) continue;
    for (let index = 1; index < road.points.length; index += 1) {
      const a = road.points[index - 1];
      const b = road.points[index];
      if (Math.max(a.x, b.x) < minX - pad || Math.min(a.x, b.x) > maxX + pad) continue;
      if (Math.max(a.z, b.z) < minZ - pad || Math.min(a.z, b.z) > maxZ + pad) continue;
      segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, half: road.width / 2, road: road.id });
      vertices.push({ x: a.x, z: a.z, road: road.id }, { x: b.x, z: b.z, road: road.id });
    }
  }
  if (!segments.length) return () => false;
  yield;
  const grid = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx) - segment.half,
    maxX: Math.max(segment.ax, segment.bx) + segment.half,
    minZ: Math.min(segment.az, segment.bz) - segment.half,
    maxZ: Math.max(segment.az, segment.bz) + segment.half,
  }), { cellMeters: 16 });
  // The streets each dug way meets at a node (a vertex of theirs on one of its own), and
  // those running alongside it within reach.
  const vertexGrid = createSpatialGrid(vertices, (vertex) => ({
    minX: vertex.x - JUNCTION_NODE, maxX: vertex.x + JUNCTION_NODE, minZ: vertex.z - JUNCTION_NODE, maxZ: vertex.z + JUNCTION_NODE,
  }), { cellMeters: 16 });
  const met = new Map<string, Set<string>>();
  const probe = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  for (let wayIndex = 0; wayIndex < ways.length; wayIndex += 1) {
    if (wayIndex > 0 && wayIndex % COVER_WAYS_PER_YIELD === 0) yield;
    const way = ways[wayIndex];
    const meets = new Set<string>();
    const samples = way.profile.samples;
    samples.forEach((sample, index) => {
      probe.minX = probe.maxX = sample.point.x;
      probe.minZ = probe.maxZ = sample.point.z;
      vertexGrid.forEachNear(probe, (vertex) => {
        if (Math.hypot(vertex.x - sample.point.x, vertex.z - sample.point.z) <= JUNCTION_NODE) meets.add(vertex.road);
      });
      const other = samples[index + 1] ?? samples[index - 1];
      if (!other) return;
      const wx = other.point.x - sample.point.x;
      const wz = other.point.z - sample.point.z;
      const wayLength = Math.hypot(wx, wz);
      if (wayLength < 1e-6) return;
      grid.forEachNear(probe, (segment) => {
        if (meets.has(segment.road)) return;
        const dx = segment.bx - segment.ax;
        const dz = segment.bz - segment.az;
        const length = Math.hypot(dx, dz);
        if (length < 1e-6 || Math.abs(dx * wx + dz * wz) / (length * wayLength) < ALONGSIDE_COS) return;
        const t = Math.min(1, Math.max(0, ((sample.point.x - segment.ax) * dx + (sample.point.z - segment.az) * dz) / (length * length)));
        if (Math.hypot(segment.ax + dx * t - sample.point.x, segment.az + dz * t - sample.point.z) <= segment.half + way.width / 2) meets.add(segment.road);
      });
    });
    if (meets.size) met.set(way.id, meets);
  }
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return (x, z, wayId) => {
    box.minX = box.maxX = x;
    box.minZ = box.maxZ = z;
    const meets = wayId === undefined ? undefined : met.get(wayId);
    return grid.anyNear(box, (segment) => {
      if (meets?.has(segment.road)) return false;
      const dx = segment.bx - segment.ax;
      const dz = segment.bz - segment.az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq)) : 0;
      return Math.hypot(segment.ax + dx * t - x, segment.az + dz * t - z) <= segment.half;
    });
  };
}

/** A build's tunnels as meshes in `target`, and their walls, ceilings and portals as
 * colliders on the bridge layer, which the chase camera's boom casts against too. */
function* buildTunnelsInto(
  target: THREE.Group,
  plan: TunnelPlan,
  colliders: BridgeCollider[],
  source: WorldData['source'],
): Generator<void, void, void> {
  const built = yield* buildTunnelGeometryJob(plan);
  const record: WorldInspectionRecord = {
    id: 'tunnels',
    category: 'road',
    title: 'tunnel',
    source,
    properties: { roads: [...new Set(plan.runs.map((run) => run.roadId))].join(', ') },
  };
  const parts: Array<[string, THREE.BufferGeometry | null, TunnelMaterialKind | 'parapet', boolean]> = [
    ['world:tunnel-walls', built.tubeWalls, 'wall', true],
    ['world:tunnel-ceilings', built.ceilings, 'ceiling', true],
    ['world:tunnel-floors', built.tubeFloors, 'floor', false],
    ['world:tunnel-cutting-floors', built.cuttingFloors, 'cutting-floor', false],
    ['world:tunnel-ends', built.endWalls, 'end', true],
    ['world:tunnel-portals', built.portals, 'portal', true],
    ['world:tunnel-cutting-walls', built.cuttingWalls, 'cutting', true],
    ['world:tunnel-parapets', built.parapets, 'parapet', true],
  ];
  for (const [name, geometry, kind, casts] of parts) {
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry, kind === 'parapet' ? createRailingMaterial() : createTunnelMaterial(kind));
    mesh.name = name;
    // The tube's ceiling is what shades a car in it from the sun the ground over it, which
    // casts nothing (see the ground plane), lets through.
    mesh.castShadow = casts;
    mesh.receiveShadow = kind === 'portal' || kind === 'cutting' || kind === 'cutting-floor' || kind === 'parapet';
    mesh.userData[INSPECTION_USER_DATA_KEY] = record;
    target.add(mesh);
  }
  const lights = createTunnelLights(plan.lights);
  if (lights) {
    lights.name = 'world:tunnel-lights';
    target.add(lights);
  }
  yield;
  colliders.push(...tunnelColliders(plan));
  // The parapet stops what it is seen to stop, as a bridge's does: drawn alone, a car went
  // through it and down six metres onto the road in the cutting.
  if (built.parapets) colliders.push(...bridgeRailingColliders('tunnel-parapets', built.parapets));
}

/**
 * The rails and sleepers round `anchor`, for the street layer: detail a few pixels wide past
 * the street's reach, built again round the player as they go. Drawn with the ground, they
 * were only ever round where the world was last built.
 */
function* buildRailDetailInto(
  target: THREE.Group,
  lines: readonly WorldRailway[],
  context: RailGeometryContext,
  anchor: LocalPoint,
  reach: number,
  maxRailReach = 650,
): Generator<void, void, void> {
  // Extend steel rails farther than dense sleepers so track iron stays continuous past
  // Performance's short buildingDistance without running past the fog's opaque depth.
  const railReach = Math.min(Math.max(reach * 1.5, 500), Math.max(reach, maxRailReach));
  // Trams are drawn full-length by buildRailsInto in the surface pass (no ballast/sleepers),
  // so the detail pass only builds bedded lines' rails, sleepers, and level crossings.
  const near = lines.filter((rail) => hasBallastBed(rail.kind) && roadReaches(railAsRoad(rail), anchor, railReach));
  if (!near.length) return;
  const built = yield* buildRailGeometryJob(near, {
    ...context,
    draw: 'detail',
    detail: { x: anchor.x, z: anchor.z, radius: reach },
    railReach,
  });
  const parts: Array<[string, THREE.BufferGeometry | null, 'rails' | 'embedded']> = [
    ['world:rail-rails', built.rails, 'rails'],
    ['world:rail-embedded', built.embedded, 'embedded'],
  ];
  for (const [name, geometry, kind] of parts) {
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry, createRailMaterial(kind));
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    target.add(mesh);
  }
  yield;
  const sleepers = createSleeperMesh(built.sleepers);
  if (sleepers) {
    sleepers.name = 'world:rail-sleepers';
    target.add(sleepers);
  }
}

/** A build's track as meshes in `target`, and its decks' and piers' colliders. */
function* buildRailsInto(
  target: THREE.Group,
  rails: readonly WorldRailway[],
  context: RailGeometryContext,
  pierContext: PierContext,
  colliders: BridgeCollider[],
  source: WorldData['source'],
  fogCulled?: FogCullEntry[],
): Generator<void, void, void> {
  const built = yield* buildRailGeometryJob(rails, context);
  const record: WorldInspectionRecord = {
    id: 'rails',
    category: 'road',
    title: 'railway',
    source,
    properties: { lines: rails.length },
  };
  const parts: Array<[string, THREE.BufferGeometry | null, Parameters<typeof createRailMaterial>[0], boolean]> = [
    ['world:rail-bed', built.bed, 'bed', false],
    ['world:rail-rails', built.rails, 'rails', false],
    ['world:rail-embedded', built.embedded, 'embedded', false],
    // A deck shades the street it crosses, as a road bridge's does.
    ['world:rail-decks', built.decks, 'deck', true],
  ];
  for (const [name, geometry, kind, casts] of parts) {
    if (!geometry) continue;
    const material = createRailMaterial(kind);
    const split = fogCulled
      ? yield* splitGeometryByTilesJob(geometry, ROAD_TILES)
      : { pieces: [geometry], triangles: null };
    if (split.pieces[0] !== geometry) geometry.dispose();
    for (const piece of split.pieces) {
      const mesh = new THREE.Mesh(piece, material);
      mesh.name = name;
      mesh.castShadow = casts;
      mesh.receiveShadow = true;
      mesh.userData[INSPECTION_USER_DATA_KEY] = record;
      target.add(mesh);
      fogCulled?.push(fogCullEntry(mesh));
    }
  }
  yield;
  const sleepers = createSleeperMesh(built.sleepers);
  if (sleepers) {
    sleepers.name = 'world:rail-sleepers';
    target.add(sleepers);
  }
  yield;
  const piers: BridgePier[] = [];
  for (let index = 0; index < built.deckSpans.length; index += 1) {
    // A deck at a time: placing piers asks the roads and buildings under each column, and
    // the viaducts round Sergels Torg together were a slice of 70 ms.
    if (index > 0) yield;
    const span = built.deckSpans[index];
    const thickness = span.points.map(() => RAIL_DECK_THICKNESS);
    colliders.push(...bridgeDeckColliders(span.railId, span.points, span.elevations, span.points.map(() => 0), thickness, span.width));
    const placed = placeBridgePiers(span.points, span.elevations, thickness, span.width, pierContext);
    colliders.push(...bridgePierColliders(span.railId, placed));
    piers.push(...placed);
  }
  if (piers.length) target.add(createBridgePierMeshes(piers, true));
}

function polylineLength(points: LocalPoint[]): number {
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    total += Math.hypot(points[index + 1].x - points[index].x, points[index + 1].z - points[index].z);
  }
  return total;
}

export function buildBuildingGeometry(building: WorldBuilding): THREE.ExtrudeGeometry {
  const points = building.rings[0] ?? [];
  const shape = new THREE.Shape();
  points.forEach((point, index) => {
    if (index === 0) shape.moveTo(point.x, -point.z);
    else shape.lineTo(point.x, -point.z);
  });
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: Math.max(3, building.height), bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export function buildRoofGeometry(building: WorldBuilding): THREE.ShapeGeometry {
  return areaGeometry(building.rings[0] ?? [], building.height + resolveRoofStyle(building).capLift);
}

/** Builds a world-Y BufferGeometry for a pitched roof without mutating the cached
 * PitchedRoofData positions array, so roofs can be merged by material across rebuilds. */
function pitchedRoofGeometryAt(data: PitchedRoofData, baseY: number): THREE.BufferGeometry {
  let positions: Float32Array;
  if (baseY === 0) {
    positions = data.positions;
  } else {
    positions = new Float32Array(data.positions.length);
    for (let index = 0; index < data.positions.length; index += 3) {
      positions[index] = data.positions[index];
      positions[index + 1] = data.positions[index + 1] + baseY;
      positions[index + 2] = data.positions[index + 2];
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  return geometry;
}

function createRooftopDetailMesh(
  name: string,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  placements: readonly RooftopPlacement[],
  castShadow: boolean,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, placements.length);
  mesh.name = name;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  placements.forEach((item, index) => {
    quat.setFromAxisAngle(up, -item.yaw);
    pos.set(item.x, item.y, item.z);
    scale.set(item.scaleX, item.scaleY, item.scaleZ);
    matrix.compose(pos, quat, scale);
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}


/** `holes` are cut out of the face — the islands in a water polygon, which the water
 * index already treats as land. ShapeGeometry sorts out each ring's winding itself. */
function areaGeometry(
  ring: Array<{ x: number; z: number }>,
  y: number,
  holes: readonly (readonly LocalPoint[])[] = [],
): THREE.ShapeGeometry {
  const shape = new THREE.Shape();
  ring.forEach((point, index) => index === 0 ? shape.moveTo(point.x, -point.z) : shape.lineTo(point.x, -point.z));
  shape.closePath();
  for (const hole of holes) {
    if (hole.length < 3) continue;
    const path = new THREE.Path();
    hole.forEach((point, index) => index === 0 ? path.moveTo(point.x, -point.z) : path.lineTo(point.x, -point.z));
    path.closePath();
    shape.holes.push(path);
  }
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(0, y, 0);
  return geometry;
}

/**
 * A ring of quads running inward from a polygon's own boundary, with a colour and an
 * opacity at each edge of the band — and the same running outward from each of its holes,
 * which in a water polygon are islands with a shore of their own. Both water bands are
 * this shape; the only differences are how far they reach and what they fade between.
 *
 * **The width is clamped to what the polygon can actually hold.** `insetRing` miters each
 * corner inward but has no notion of the ring running out of interior, so an inset wider
 * than the polygon's own half-width folds the inner ring inside-out — the band then draws
 * back over itself, and on the shallows band (which reaches 7m in, not 1.6m) that is the
 * difference between a shelving beach and a bright crease down the middle of every stream.
 * Bounding-box half-extent is the cheap bound: it is an over-estimate of the true inradius,
 * so the 0.85 factor covers the gap for anything but a pathological spiral. An island's
 * band is bounded the same way by the island (outward, its own concave bays fold instead),
 * and by the water between it and the outer shore, so a band round an island just off the
 * mainland stops short of painting shallows up the beach opposite.
 *
 * **No band crosses an island.** The sheet is cut round them, so a band drawn over one
 * paints a stripe of wash or foam on dry land. An island's band stops short of its
 * neighbours as it does of the outer shore. The outer band narrows only along the stretch
 * of shore an island lies off, never as a whole: a bay holds hundreds of islands, and the
 * one islet a few metres off some beach would otherwise take the shallows off all of it.
 */
function buildShoreBands(
  ring: LocalPoint[],
  holes: readonly LocalPoint[][],
  y: number,
  width: number,
  shore: { color: THREE.Color; alpha: number },
  open: { color: THREE.Color; alpha: number },
  // WorldArea.seams of the polygon `ring` and `holes` are the rings of, in that order.
  seams?: WorldArea['seams'],
): THREE.BufferGeometry | null {
  if (ring.length < 3) return null;
  const limit = width / 0.85;
  /** How near an island comes to each edge of the outer ring, edge `i` ending at vertex `i`,
   * where one comes within reach of the band at all. */
  const outerClearance = holes.length > 0 ? new Float64Array(ring.length).fill(Infinity) : null;
  const holeBounds = holes.map((hole) => ringBounds(hole));
  /** Each band's ring and its signed inset: positive runs into the polygon, negative out of a hole. */
  const bands: Array<{ edge: LocalPoint[]; offset: number; clearance?: Float64Array | null; seam?: readonly boolean[] }> = [];
  const effective = Math.min(width, holdableWidth(ring));
  if (effective > 0.05) bands.push({ edge: ring, offset: effective, clearance: outerClearance, seam: seams?.[0] });
  for (let index = 0; index < holes.length; index += 1) {
    const hole = holes[index];
    if (hole.length < 3) continue;
    let clearance = clearanceToRing(hole, ring, limit, outerClearance);
    const box = holeBounds[index];
    for (let other = 0; other < holes.length; other += 1) {
      const near = holeBounds[other];
      if (other === index || holes[other].length < 3) continue;
      // On the boxes first: a bay holds hundreds of islands, and walking every pair of them
      // edge by edge would be the square of that inside one slice of the build.
      if (near.minX - limit > box.maxX || near.maxX + limit < box.minX) continue;
      if (near.minZ - limit > box.maxZ || near.maxZ + limit < box.minZ) continue;
      clearance = Math.min(clearance, clearanceToRing(hole, holes[other], limit));
    }
    const reach = Math.min(width, holdableWidth(hole), clearance * 0.85);
    if (reach > 0.05) bands.push({ edge: hole, offset: -reach, seam: seams?.[index + 1] });
  }
  if (bands.length === 0) return null;

  let vertexCount = 0;
  for (const { edge } of bands) vertexCount += edge.length * 2;
  const positions = new Float32Array(vertexCount * 3);
  // Four components, not three: the shallows band fades to fully transparent at its inner
  // edge rather than to another colour, which is the only way a 7m band can end without
  // drawing a seam across open water. Alpha 1 throughout leaves a band exactly as it was.
  const colors = new Float32Array(vertexCount * 4);
  const indices: number[] = [];
  let written = 0;
  const writeVertex = (point: LocalPoint, tint: { color: THREE.Color; alpha: number }) => {
    positions[written * 3] = point.x;
    positions[written * 3 + 1] = y;
    positions[written * 3 + 2] = point.z;
    colors[written * 4] = tint.color.r;
    colors[written * 4 + 1] = tint.color.g;
    colors[written * 4 + 2] = tint.color.b;
    colors[written * 4 + 3] = tint.alpha;
    written += 1;
  };
  for (const { edge, offset, clearance, seam } of bands) {
    const count = edge.length;
    const first = written;
    // The same winding-aware inset used for the mounds (terrain.ts's insetRing), rather
    // than a bespoke step toward the centroid — that degenerates on concave rings, where
    // "toward the centroid" is not the same direction as "into the water" at a reflex vertex.
    for (const point of edge) writeVertex(point, shore);
    const inner = insetRing(edge, offset);
    if (seam) endBandsOnSeams(edge, inner, seam);
    for (let index = 0; index < count; index += 1) {
      const from = edge[index];
      const to = inner[index];
      // A vertex ends one edge and starts the next, so it is drawn back toward its shore
      // point until it lies no further from it than an island lies from either edge; then
      // both quads it is a corner of keep within that distance of their own edges. That is
      // the distance it moves, not the offset: a sharp corner's miter throws it up to four
      // offsets out, past the ends of its edges and at whatever lies there.
      const reach = Math.hypot(to.x - from.x, to.z - from.z);
      const allowed = clearance ? Math.min(clearance[index], clearance[(index + 1) % count]) * 0.85 : reach;
      if (allowed >= reach) {
        writeVertex(to, open);
        continue;
      }
      const t = Math.max(0, allowed) / reach;
      writeVertex({ x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t }, open);
    }
    for (let index = 0; index < count; index += 1) {
      // Water goes on past a seam: no shore, so no band (WorldArea.seams).
      if (seam?.[index]) continue;
      const next = (index + 1) % count;
      // Quad between this edge's shore pair and its open-water pair, as two triangles.
      // Winding is drawn both ways by the DoubleSide material this pairs with, since the
      // source ring's own winding isn't guaranteed either.
      indices.push(first + index, first + count + index, first + count + next, first + index, first + count + next, first + next);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Moves each inset corner where a shore meets a seam onto the seam (buildShoreBands), the
 * shore's band reaching its full width in along it. The miter went in along the bisector of
 * the two edges, so at a shore crossing a tile seam square on, each copy's shallows stopped
 * a band's width short of the seam, and the shore had a 14m gap in its wash at every seam.
 */
function endBandsOnSeams(edge: readonly LocalPoint[], inner: LocalPoint[], seam: readonly boolean[]): void {
  const count = edge.length;
  // The nearest vertex not where this one is: a ring repeats its first point as its last.
  const distinct = (index: number, step: 1 | -1) => {
    for (let offset = 1; offset < count; offset += 1) {
      const candidate = (index + step * offset + count) % count;
      if (edge[candidate].x !== edge[index].x || edge[candidate].z !== edge[index].z) return candidate;
    }
    return index;
  };
  for (let index = 0; index < count; index += 1) {
    const before = distinct(index, -1);
    const after = distinct(index, 1);
    const seamBefore = seam[before] ?? false;
    const seamAfter = seam[(after - 1 + count) % count] ?? false;
    if (seamBefore === seamAfter) continue;
    const corner = edge[index];
    const along = edge[seamAfter ? after : before];
    const shoreward = edge[seamAfter ? before : after];
    const seamLength = Math.hypot(along.x - corner.x, along.z - corner.z);
    const shoreLength = Math.hypot(shoreward.x - corner.x, shoreward.z - corner.z);
    if (seamLength < 1e-6 || shoreLength < 1e-6) continue;
    const sx = (along.x - corner.x) / seamLength;
    const sz = (along.z - corner.z) / seamLength;
    // The shore's normal toward the band, which the miter already went in along.
    let nx = -(shoreward.z - corner.z) / shoreLength;
    let nz = (shoreward.x - corner.x) / shoreLength;
    const dx = inner[index].x - corner.x;
    const dz = inner[index].z - corner.z;
    if (dx * nx + dz * nz < 0) {
      nx = -nx;
      nz = -nz;
    }
    const depth = dx * nx + dz * nz;
    const slant = sx * nx + sz * nz;
    // A seam running nearly along the shore: the miter's corner is as good as any.
    if (depth <= 0 || slant < 0.2) continue;
    const reach = Math.min(depth / slant, seamLength);
    inner[index] = { x: corner.x + sx * reach, z: corner.z + sz * reach };
  }
}

/** How far a band can run from this ring before folding through itself — see buildShoreBands. */
function holdableWidth(edge: readonly LocalPoint[]): number {
  const bounds = ringBounds(edge);
  return Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2 * 0.85;
}

/**
 * The least distance between the rings `from` and `to`, or `limit` when that is nearer.
 * Only the edges of `to` that come within `limit` of `from`'s box can be nearer, so those
 * are found in one pass first: a lake's shore runs to hundreds of vertices, and asking all
 * of them about every vertex of every island in it was most of the water build.
 *
 * Measured from both rings' vertices, not just `from`'s: where two rings come nearest can
 * be a corner of either against the side of the other, and a skerry's point a metre off an
 * island's long side is nowhere near any corner of the island.
 *
 * `byEdge` also keeps the answer per edge of `to` (edge `i` ending at vertex `i`), lowered
 * wherever `from` comes within `limit` and nearer than what it already holds.
 */
function clearanceToRing(
  from: readonly LocalPoint[],
  to: readonly LocalPoint[],
  limit: number,
  byEdge?: Float64Array | null,
): number {
  const box = ringBounds(from);
  const near: number[] = [];
  for (let index = 0, previous = to.length - 1; index < to.length; previous = index, index += 1) {
    const a = to[previous];
    const b = to[index];
    if (Math.min(a.x, b.x) - limit > box.maxX || Math.max(a.x, b.x) + limit < box.minX) continue;
    if (Math.min(a.z, b.z) - limit > box.maxZ || Math.max(a.z, b.z) + limit < box.minZ) continue;
    near.push(index);
  }
  let best = limit;
  for (const edge of near) {
    const a = to[edge === 0 ? to.length - 1 : edge - 1];
    const b = to[edge];
    let squared = limit * limit;
    for (let index = 0, previous = from.length - 1; index < from.length; previous = index, index += 1) {
      const p = from[previous];
      const q = from[index];
      // Two segments that do not cross are nearest at an end of one or the other, and
      // every vertex of `from` is the `q` of some edge.
      squared = Math.min(
        squared,
        pointSegmentDistanceSquared(q.x, q.z, a, b),
        pointSegmentDistanceSquared(a.x, a.z, p, q),
        pointSegmentDistanceSquared(b.x, b.z, p, q),
      );
    }
    const nearest = Math.sqrt(squared);
    if (nearest < best) best = nearest;
    if (byEdge && nearest < limit && nearest < byEdge[edge]) byEdge[edge] = nearest;
  }
  return best;
}

/**
 * Stands a batch of street furniture on the surface under each item.
 *
 * Every batch but the lamps was planted at `y = 0` regardless of what was underneath, so a
 * shelter beside a landuse mound stood knee-deep in the bank and a post box on a raised
 * verge was buried to the slot. `y = 0` is the *base* ground plane, not the ground.
 *
 * A post-step rather than something the generators do themselves, which is the opposite of
 * how the lamps handle it — deliberately. A lamp's height changes its *horizontal*
 * placement too (a deck lamp moves inboard of the kerb and skips the pavement-occupancy
 * check), so it has to be decided during generation. Nothing here works that way: where a
 * shelter goes is a question about roads and footprints, and how high it stands is a
 * question about the ground, and keeping the two apart leaves three generators that are
 * still purely about the map.
 *
 * **Road decks are deliberately not consulted.** The obvious way to add them is a point
 * query against the elevation profiles, and that is wrong: a point query answers with the
 * *highest* deck covering a point, so a shelter on the street running under a viaduct
 * would be hoisted onto the viaduct. Doing it properly needs each placement to carry the
 * road and the distance along it that it came from, the way `LampSurface.deckHeightAlong`
 * is keyed — which none of these three generators track today.
 */
function standOnGround<T extends { x: number; z: number }>(
  items: T[],
  heightAt: (x: number, z: number) => number,
): Array<T & { y: number }> {
  return items.map((item) => ({ ...item, y: heightAt(item.x, item.z) }));
}

/** How wide the foam band reaches in from a water polygon's own boundary, in meters. */
const SHORELINE_WIDTH = 1.6;
/** Foam is near-white at the true shoreline, fading to the water's own tint at the
 * band's inner edge so it blends into the plain surface mesh underneath rather than
 * needing its own alpha channel. */
const SHORELINE_FOAM_COLOR = new THREE.Color(0xeaf6f5);
const SHORELINE_WATER_COLOR = new THREE.Color(0x2d7186);

/**
 * A band of foam-to-water-tint vertex colour running just inside a water polygon's own
 * boundary, and out from the shore of each island in it — replaces the hard edge a flat,
 * uniformly-tinted surface reads as where it meets land. Always offset into the water,
 * never out over land: the rings alone are the shoreline, so a band on their other side
 * would draw foam on top of the ground/park mesh instead of the water it belongs to.
 * Returns null for a ring too small to form a polygon at all.
 */
export function buildShorelineGeometry(
  ring: LocalPoint[],
  y: number,
  width = SHORELINE_WIDTH,
  holes: readonly LocalPoint[][] = [],
  seams?: WorldArea['seams'],
): THREE.BufferGeometry | null {
  return buildShoreBands(
    ring, holes, y, width,
    { color: SHORELINE_FOAM_COLOR, alpha: 1 },
    { color: SHORELINE_WATER_COLOR, alpha: 1 },
    seams,
  );
}

/**
 * The shallows: a wash of pale bottom-colour running in from the shore, fading to nothing
 * exactly where the water stops being wadeable.
 *
 * This is what makes the depth model *visible*. `waterIndex.ts` shelves the bed from
 * nothing at the boundary to `WATER_OPEN_DEPTH` over `WATER_SHELF_WIDTH`, and everything
 * that moves reads that — but nothing drew it, so a bay was one uniform blue slab right up
 * to the beach and the only cue that the water got deeper was the player suddenly
 * swimming. The band uses the same shelf width on purpose: where the wash ends is where
 * you can no longer stand.
 *
 * Drawn *over* the surface rather than under it, which is the wrong way round physically
 * and the right way round here. This water is nearly opaque looking down (see the
 * view-angle tint), so a band underneath it would barely show through; a pale tint at low
 * alpha on top blends to almost exactly what shallow water over a light bottom looks like,
 * without the lake bed geometry this flat world has nowhere to put.
 */
const SHALLOWS_COLOR = new THREE.Color(0x9fb8a8);
const SHALLOWS_ALPHA = 0.5;

export function buildShallowsGeometry(
  ring: LocalPoint[],
  y: number,
  width = WATER_SHELF_WIDTH,
  holes: readonly LocalPoint[][] = [],
  seams?: WorldArea['seams'],
): THREE.BufferGeometry | null {
  return buildShoreBands(
    ring, holes, y, width,
    { color: SHALLOWS_COLOR, alpha: SHALLOWS_ALPHA },
    // Fades out entirely rather than into the water's tint: the band's inner edge is in
    // open water, where any colour at all would read as a seam ringing the polygon.
    { color: SHALLOWS_COLOR, alpha: 0 },
    seams,
  );
}

/**
 * The furthest any tier draws its street detail and near buildings from (the balanced
 * tier's buildingDistance). Buildings are drawn in full only within half of it (the
 * near tier); past that they are the merged skyline (buildingSkyline.ts), out to the
 * tier's skylineDistance, which is what lets them reach as far as the roads do without
 * a draw call or two per building.
 */
export const MAX_BUILDING_DRAW_DISTANCE = 500;
export const MAX_TERRAIN_DRAW_DISTANCE = 1_200;

function withinDrawDistance(point: LocalPoint, anchorX: number, anchorZ: number, maxDistance: number): boolean {
  const dx = point.x - anchorX;
  const dz = point.z - anchorZ;
  return dx * dx + dz * dz <= maxDistance * maxDistance;
}

/** True if any point of a road/area's geometry falls within maxDistance — a polyline or
 * polygon can span the cutoff, so (unlike a building) checking a single point isn't
 * enough to avoid clipping something that's still partly in range. */
function anyPointWithinDrawDistance(points: readonly LocalPoint[], anchorX: number, anchorZ: number, maxDistance: number): boolean {
  return points.some((point) => withinDrawDistance(point, anchorX, anchorZ, maxDistance));
}

/**
 * A single untessellated quad spanning tens of kilometers (as ground/water fallback
 * previously were) breaks the logarithmic depth buffer: depth is written per-vertex
 * then interpolated *linearly* across a huge triangle, which doesn't match the log
 * curve and shows up as dense horizontal banding/z-fighting stripes. The camera's far
 * plane (2500) and fog already hide anything past a few thousand units, so the plane
 * only needs to reach just beyond that — segmented finely enough that each triangle's
 * depth range stays small and the linear-interpolation error stays sub-pixel.
 */
const GROUND_PLANE_SIZE = 6_000;
const GROUND_PLANE_SEGMENTS = 96;

function groundPlaneGeometry(): THREE.PlaneGeometry {
  return new THREE.PlaneGeometry(GROUND_PLANE_SIZE, GROUND_PLANE_SIZE, GROUND_PLANE_SEGMENTS, GROUND_PLANE_SEGMENTS);
}

/** The ground plane, coloured per vertex by how built-up the ground under it is
 * (groundTone.ts), and as sparing with its lawns (surfacePattern.ts). The plane is laid
 * flat by a -90 degree turn about x, so its local y runs along world -z. */
function tonedGroundPlaneGeometry(density: DensityGrid | null, anchorX: number, anchorZ: number): THREE.PlaneGeometry {
  const geometry = groundPlaneGeometry();
  const positions = geometry.getAttribute('position');
  const colors = new Float32Array(positions.count * 3);
  const lawns = new Float32Array(positions.count);
  const color = new THREE.Color();
  for (let index = 0; index < positions.count; index += 1) {
    const builtUp = densityAt(density, anchorX + positions.getX(index), anchorZ - positions.getY(index));
    groundToneFor(builtUp, color);
    colors[index * 3] = color.r;
    colors[index * 3 + 1] = color.g;
    colors[index * 3 + 2] = color.b;
    lawns[index] = lawnInTown(cityShare(builtUp));
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute(SURFACE_LAWN_ATTRIBUTE, new THREE.BufferAttribute(lawns, 1));
  return geometry;
}

/** The bare ground's material: white, so the vertex colours are its tone. The lamps light
 * the verge as well as the road: without their pools here, a pool would stop dead at the
 * kerb, as if painted onto the asphalt. */
function groundMaterial(
  lampPoolUniforms: ReturnType<typeof createLampLightUniforms>,
  surfacePatterns: boolean,
  simpleLighting: boolean,
): GroundSurfaceMaterial {
  const parameters = { color: 0xffffff, vertexColors: true, roughness: 1, dithering: GROUND_DITHERING };
  // The patterns are physically shaded only; no tier draws them with simple lighting.
  if (surfacePatterns) return withGroundSurface(withLampPools(new THREE.MeshStandardMaterial(parameters), lampPoolUniforms));
  return withLampPools(groundSurfaceMaterial(parameters, simpleLighting), lampPoolUniforms);
}

/**
 * One entry per landuse/leisure/landcover class the data sources actually emit — the
 * OpenMapTiles `landcover` and `landuse` layers and OSM's `landuse`/`leisure` tags,
 * which between them cover far more ground types than the handful this used to know
 * about — and per OSM tag under a class (WorldArea.cover), which is looked up first: a
 * `grass` is a park, a meadow, scrub or a flowerbed. Anything unrecognised falls back to a
 * neutral green; the point of naming this many is that a beach, a farm field, a rail yard
 * and a sports pitch stop all being the same shade of grass.
 */
const LANDUSE_COLORS: Record<string, number> = {
  park: 0x66905a, garden: 0x64885d, grass: 0x6f9363, meadow: 0x739363, grassland: 0x76935f,
  flowerbed: 0x5d8650, shrubbery: 0x587048,
  forest: 0x3d6648, wood: 0x416b4b, scrub: 0x5b7449, heath: 0x7f8355,
  recreation_ground: 0x66865c, village_green: 0x6c9060, dog_park: 0x6a8b5e,
  cemetery: 0x647662, grave_yard: 0x647662, allotments: 0x71865e,
  orchard: 0x5f8449, vineyard: 0x6d854a, farmland: 0x9d9a5e, farmyard: 0x94886a,
  pitch: 0x4f8158, track: 0x8a6a4f, golf_course: 0x5d8a55, playground: 0x7c8a63,
  stadium: 0x6f7f68, sports_centre: 0x6f7f68,
  wetland: 0x5c7360, marsh: 0x5c7360, sand: 0xc4b489, beach: 0xc9bb92,
  bare_rock: 0x8d8b83, rock: 0x8d8b83, scree: 0x8b8880, quarry: 0x8b8175, brownfield: 0x8a8472,
  bog: 0x5c7360, swamp: 0x5c7360,
  // `suburb` and `neighbourhood` are districts, not a cover; drawn the neutral green, they
  // laid a lawn over whole suburbs. What is in one is mostly houses and their gardens.
  residential: 0x9b9b86, suburb: 0x9b9b86, neighbourhood: 0x9b9b86, quarter: 0x9b9b86,
  commercial: 0x958b80, retail: 0x9d8b80,
  industrial: 0x88847d, railway: 0x777873, military: 0x87866d,
  school: 0x9a9a83, kindergarten: 0x9a9a83, university: 0x9a9a83, college: 0x9a9a83,
  education: 0x9a9a83, hospital: 0xa19790,
  cemetery_wall: 0x647662, ice: 0xd8e4e8, glacier: 0xd8e4e8,
};

const NEUTRAL_LANDUSE_COLOR = 0x78906a;

/** Small deterministic shade drift per polygon. Real OSM data blankets whole
 * neighbourhoods in a single landuse class, and without this those read as one
 * enormous flat sheet of colour with polygon seams the only thing breaking it up. */
const LANDUSE_TINT_RANGE = 0.055;

function landuseColor(area: WorldArea): THREE.Color {
  const base = (area.cover !== undefined ? LANDUSE_COLORS[area.cover] : undefined) ?? LANDUSE_COLORS[area.kind] ?? NEUTRAL_LANDUSE_COLOR;
  const color = new THREE.Color(base);
  const drift = (stableNumber(area.id) - 0.5) * 2 * LANDUSE_TINT_RANGE;
  return color.offsetHSL(drift * 0.35, drift * 0.6, drift);
}

function createObjectInstances(data: WorldData, groundAt: (x: number, z: number) => number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:street-furniture';
  // `post_box` is deliberately absent: mapped boxes are built by createMailboxInstances
  // alongside the generated ones, so a surveyed box and a generated one on the next
  // street are the same object rather than a detailed model beside a mustard slab.
  const definitions = [
    { kinds: ['bench'], geometry: new THREE.BoxGeometry(1.8, 0.18, 0.48), color: 0x76563b, y: 0.62 },
    { kinds: ['bench'], part: 'legs', geometry: new THREE.BoxGeometry(1.4, 0.53, 0.32), color: 0x343c3a, y: 0.265 },
    { kinds: ['bench'], part: 'back', geometry: new THREE.BoxGeometry(1.8, 0.4, 0.1).translate(0, 0, -0.22), color: 0x76563b, y: 0.88 },
    { kinds: ['waste_basket'], part: 'lid', geometry: new THREE.CylinderGeometry(0.27, 0.27, 0.09, 10), color: 0x202d29, y: 0.845 },
    { kinds: ['fountain', 'drinking_water'], part: 'water', geometry: new THREE.CylinderGeometry(0.97, 0.97, 0.025, 24), color: 0x66bad0, y: 0.565 },
    { kinds: ['fountain', 'drinking_water'], part: 'jet', geometry: new THREE.CylinderGeometry(0.035, 0.09, 0.9, 8), color: 0xa5e4ed, y: 1.02 },
    { kinds: ['street_lamp'], geometry: new THREE.CylinderGeometry(0.06, 0.1, 4.2, 6), color: 0x32383a, y: 2.1 },
    { kinds: ['artwork', 'statue', 'sculpture'], geometry: new THREE.CylinderGeometry(0.35, 0.5, 1.8, 8), color: 0x817b6d, y: 0.9 },
    { kinds: ['waste_basket'], geometry: new THREE.CylinderGeometry(0.24, 0.19, 0.8, 8), color: 0x3f4c46, y: 0.4 },
    { kinds: ['bicycle_parking'], geometry: new THREE.TorusGeometry(0.34, 0.035, 5, 10, Math.PI), color: 0x6d737a, y: 0.36 },
    { kinds: ['fountain', 'drinking_water'], geometry: new THREE.CylinderGeometry(1.1, 1.25, 0.55, 12), color: 0x8d8b83, y: 0.28 },
    { kinds: ['flagpole', 'mast'], geometry: new THREE.CylinderGeometry(0.05, 0.08, 8, 6), color: 0xc9ccce, y: 4 },
  ] as const;
  for (const definition of definitions) {
    const objects = data.objects.filter(object => definition.kinds.includes(object.kind as never));
    if (!objects.length) {
      definition.geometry.dispose();
      continue;
    }
    const material = new THREE.MeshStandardMaterial({ color: definition.color, roughness: 0.85 });
    const mesh = new THREE.InstancedMesh(definition.geometry, material, objects.length);
    mesh.name = `world:objects:${definition.kinds[0]}${'part' in definition ? ':' + definition.part : ''}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const matrix = new THREE.Matrix4();
    objects.forEach((object, index) => {
      // Turned by the object's own yaw: a generated bench faces its street, and the
      // collision frame mappedObjectProps registers reads the same value.
      matrix.makeRotationY(objectYaw(object));
      matrix.setPosition(object.point.x, groundAt(object.point.x, object.point.z) + definition.y, object.point.z);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.userData[INSPECTION_USER_DATA_KEY] = objects.map((object) => ({
      id: object.id,
      category: 'object',
      title: object.kind.replaceAll('_', ' '),
      source: data.source,
      properties: sanitizeInspectionProperties({ kind: object.kind, ...object.properties }),
    } satisfies WorldInspectionRecord));
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }
  appendOsmPropInstances(group, data.objects, data.source, groundAt);
  return group;
}

/**
 * How far the player can get from the anchor a surface build was made around before the
 * next streamed snapshot replaces it — the runtime restreams at 520m (`STREAM_RESTREAM_
 * DISTANCE` in nackaRuntime.tsx). Buildings are re-chosen around the moving anchor four
 * times a second and the street layer is built again round it as it goes, but the trees,
 * footpaths, junctions and the fills between carriageways are built with the surfaces, so
 * anything of theirs clipped to the building distance alone ran out ahead of a player who
 * had driven most of that way.
 */
const ANCHOR_DRIFT = 520;
/** What of a frame the grass round the player is given to work out its field: a
 * millisecond while nothing is building, which keeps up with a car, and a fifth of one while
 * something is, which keeps up with a runner. A texel is about 5 µs. Given its millisecond
 * out of a build's four, it held up the street layer a slow machine was waiting on by a
 * quarter (54 s against 70 under SwiftShader at the rail spot of e2e/tunnels.spec.ts). */
const GRASS_FILL_MS = 1;
const GRASS_FILL_BUSY_MS = 0.2;

/** Trees added to the pavement-occupancy index, or asked whether they stand clear of it,
 * between two yields: about a millisecond's worth of either. */
const TREES_PER_YIELD = 1_500;

/** Hard cap on procedurally-placed lamps per world snapshot, independent of how dense
 * the underlying road network is — keeps a downtown grid from spawning thousands of
 * instances just because LAMP_SPACING packs them tightly along many short ways. */

/** Foliage palette endpoints, mixed per instance by a tree's own `tint` so a stand
 * reads as many trees rather than one repeated model. Conifers stay dark and blue-green,
 * broadleaves range from spring yellow-green to deep summer green. */
const NEEDLELEAF_FOLIAGE = [0x24402f, 0x35583a] as const;
const BROADLEAF_FOLIAGE = [0x4d7238, 0x6e8f42] as const;
const TRUNK_COLOR = 0x4a3a2c;

/**
 * Two crown silhouettes and one trunk, each an InstancedMesh with per-instance colour —
 * four draw calls for a whole forest. Crowns are deliberately low-poly: at the densities
 * generateTrees produces, a tree is a few pixels of silhouette for all but the nearest
 * dozen, and the shape is what reads, not the tessellation.
 */
function createTreeInstances(trees: TreePlacement[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:trees';
  if (!trees.length) return group;

  const needleleaf = trees.filter((tree) => tree.kind === 'needleleaf');
  const broadleaf = trees.filter((tree) => tree.kind === 'broadleaf');

  // Both crown geometries are built as a unit shape with its base (cone) or centre
  // (sphere) at the origin, so one instance matrix can carry position, size and yaw.
  const coneGeometry = new THREE.ConeGeometry(1, 1, 7);
  coneGeometry.translate(0, 0.5, 0);
  const sphereGeometry = new THREE.SphereGeometry(1, 7, 5);
  const trunkGeometry = new THREE.CylinderGeometry(1, 1.25, 1, 5);
  trunkGeometry.translate(0, 0.5, 0);

  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const from = new THREE.Color();
  const to = new THREE.Color();

  const addCrowns = (
    name: string,
    geometry: THREE.BufferGeometry,
    batch: TreePlacement[],
    palette: readonly [number, number],
    /** Fraction of total height the crown's own vertical extent occupies. */
    crownHeight: number,
    /** Height fraction the crown is centred at (spheres) or starts at (cones). */
    baseAt: number,
  ) => {
    if (!batch.length) {
      geometry.dispose();
      return;
    }
    const mesh = new THREE.InstancedMesh(
      geometry,
      new THREE.MeshStandardMaterial({ roughness: 0.92, flatShading: true }),
      batch.length,
    );
    mesh.name = `world:trees:${name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    from.setHex(palette[0]);
    to.setHex(palette[1]);
    batch.forEach((tree, index) => {
      matrix.makeRotationY(tree.yaw);
      matrix.scale(new THREE.Vector3(tree.radius, tree.height * crownHeight, tree.radius));
      matrix.setPosition(tree.x, tree.y + tree.height * baseAt, tree.z);
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, color.copy(from).lerp(to, tree.tint));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
  };

  addCrowns('needleleaf', coneGeometry, needleleaf, NEEDLELEAF_FOLIAGE,
    TREE_CROWN_SHAPES.needleleaf.extent, TREE_CROWN_SHAPES.needleleaf.base);
  addCrowns('broadleaf', sphereGeometry, broadleaf, BROADLEAF_FOLIAGE,
    TREE_CROWN_SHAPES.broadleaf.extent, TREE_CROWN_SHAPES.broadleaf.base);

  const trunks = new THREE.InstancedMesh(
    trunkGeometry,
    new THREE.MeshStandardMaterial({ color: TRUNK_COLOR, roughness: 0.95 }),
    trees.length,
  );
  trunks.name = 'world:trees:trunks';
  trunks.castShadow = true;
  trunks.receiveShadow = true;
  trees.forEach((tree, index) => {
    // A conifer's cone comes most of the way down, so only a stub shows; a broadleaf
    // crown floats and needs a real trunk under it.
    const trunkTop = tree.height * (tree.kind === 'needleleaf' ? 0.2 : 0.62);
    const trunkRadius = Math.max(0.06, tree.radius * 0.09);
    matrix.makeRotationY(tree.yaw);
    matrix.scale(new THREE.Vector3(trunkRadius, trunkTop, trunkRadius));
    matrix.setPosition(tree.x, tree.y, tree.z);
    trunks.setMatrixAt(index, matrix);
  });
  trunks.instanceMatrix.needsUpdate = true;
  group.add(trunks);

  return group;
}

/** A built bus-shelter batch, plus the one call that switches its tubes on. */
interface BusStopBatch {
  group: THREE.Group;
  /** 0 by day, 1 at full night. */
  setNight(nightFactor: number): void;
}

/** Shelter dimensions are busStops.ts's SHELTER_*, shared with the collision frame. The
 * roof is a half-cylinder of radius DEPTH/2, so the arch springs exactly from the tops of
 * the side walls. */
const SHELTER_BAR_RADIUS = 0.055;

/** Fluorescent tube colour off and on. Off it is the dead grey-green of unlit phosphor,
 * which is what keeps a shelter from reading as lit at noon; on it is the cool,
 * slightly green-cast white that gives a real bus stop its clinical night look. */
const TUBE_DARK = 0x8a9088;
const TUBE_LIT = 0xf3fff2;

/**
 * Glass-walled shelters: three glazed panels held between metal corner bars, an arched
 * roof over them, a wooden bench inside, and a baked fluorescent tube under the apex.
 *
 * Every part is one InstancedMesh across the whole batch, so a district's worth of
 * shelters costs seven draw calls rather than seven per shelter. Parts that repeat
 * within a shelter (corner bars, side panels, bench legs) take several instances each,
 * with their local offset rotated into place by the shelter's own yaw.
 */
function createBusStopInstances(stops: BusStopPlacement[]): BusStopBatch {
  const group = new THREE.Group();
  group.name = 'world:bus-stops';
  if (!stops.length) return { group, setNight: () => {} };

  const halfWidth = SHELTER_WIDTH / 2;
  const halfDepth = SHELTER_DEPTH / 2;
  const arch = halfDepth;

  const matrix = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const rotation = new THREE.Matrix4();
  /** Places one part instance: `local` is its offset/orientation inside the shelter,
   * which the shelter's yaw and world position then carry into the scene. */
  const place = (mesh: THREE.InstancedMesh, index: number, stop: BusStopPlacement, part: THREE.Matrix4) => {
    rotation.makeRotationY(stop.yaw);
    matrix.multiplyMatrices(rotation, part);
    // elements[13] is the part's own height inside the shelter; the shelter's own base is
    // whatever surface it was stood on (see standOnGround), and was previously always 0.
    matrix.setPosition(
      stop.x + matrix.elements[12],
      (stop.y ?? 0) + matrix.elements[13],
      stop.z + matrix.elements[14],
    );
    mesh.setMatrixAt(index, matrix);
  };

  const addPart = (
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    perStop: number,
    offsets: (stop: BusStopPlacement, slot: number) => THREE.Matrix4,
    shadows = true,
  ) => {
    const mesh = new THREE.InstancedMesh(geometry, material, stops.length * perStop);
    mesh.name = `world:bus-stops:${name}`;
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    stops.forEach((stop, stopIndex) => {
      for (let slot = 0; slot < perStop; slot += 1) {
        place(mesh, stopIndex * perStop + slot, stop, offsets(stop, slot));
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
    return mesh;
  };

  const metal = new THREE.MeshStandardMaterial({ color: 0x585e62, roughness: 0.38, metalness: 0.8 });
  // Transparent, not MeshPhysicalMaterial with transmission: transmission is a second
  // render pass of everything behind the panel, and at these counts that is a whole
  // extra pass over the city per shelter. A cheap tinted alpha plus a strong specular
  // is what reads as glass at driving speed anyway.
  const glass = new THREE.MeshStandardMaterial({
    color: 0xa8c4cc,
    roughness: 0.06,
    metalness: 0.1,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    // Glass in front of glass sorted wrongly against itself far more often than it
    // showed anything worth the sorting: the panels are a hint of a surface, and
    // writing depth would also punch the bench and the tube behind them out of the
    // frame.
    depthWrite: false,
  });
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5a39, roughness: 0.82 });
  const roofMaterial = new THREE.MeshStandardMaterial({
    color: 0x9aa2a6,
    roughness: 0.45,
    metalness: 0.55,
    side: THREE.DoubleSide,
  });
  const tubeMaterial = new THREE.MeshBasicMaterial({ color: TUBE_DARK });

  // Four corner bars, running the full height and carrying the roof.
  const barGeometry = new THREE.CylinderGeometry(SHELTER_BAR_RADIUS, SHELTER_BAR_RADIUS, SHELTER_WALL_TOP, 8);
  barGeometry.translate(0, SHELTER_WALL_TOP / 2, 0);
  const barSlots = [
    [-halfWidth, -halfDepth], [halfWidth, -halfDepth],
    [-halfWidth, halfDepth], [halfWidth, halfDepth],
  ] as const;
  addPart('bars', barGeometry, metal, 4, (_stop, slot) => {
    const [x, z] = barSlots[slot];
    return local.makeTranslation(x, 0, z);
  });

  // Glazing sits just inside the bars so the bars read as holding it, and stops short
  // of the ground and the roof the way a real panel sits in its frame.
  const glassHeight = SHELTER_WALL_TOP - 0.3;
  const glassY = 0.18 + glassHeight / 2;
  const backGlass = new THREE.BoxGeometry(SHELTER_WIDTH - SHELTER_BAR_RADIUS * 2, glassHeight, 0.03);
  addPart('glass-back', backGlass, glass, 1, () => local.makeTranslation(0, glassY, -halfDepth), false);

  const sideGlass = new THREE.BoxGeometry(SHELTER_DEPTH - SHELTER_BAR_RADIUS * 2, glassHeight, 0.03);
  addPart('glass-sides', sideGlass, glass, 2, (_stop, slot) => {
    local.makeRotationY(Math.PI / 2);
    local.setPosition(slot === 0 ? -halfWidth : halfWidth, glassY, 0);
    return local;
  }, false);

  // Half-cylinder shell, axis along the kerb. Theta 0..PI keeps the shell on the +X side
  // of the cylinder's own cross-section, and rotating +90 degrees about Z lays the
  // cylinder's axis onto X while turning that +X radius into +Y — so the arc springs
  // from the wall tops and its apex points up. (Rotating -90 instead hangs the same
  // shell downwards as a trough, which is what it did first.) Open-ended keeps the two
  // end caps out of the silhouette: an arched roof is a sheet, not a solid.
  const roofGeometry = new THREE.CylinderGeometry(arch, arch, SHELTER_WIDTH + 0.24, 14, 1, true, 0, Math.PI);
  roofGeometry.rotateZ(Math.PI / 2);
  roofGeometry.translate(0, SHELTER_WALL_TOP, 0);
  addPart('roof', roofGeometry, roofMaterial, 1, () => local.makeTranslation(0, 0, 0));

  // Baked light, not a real one: a point light per shelter would blow the dynamic-light
  // budget the same way per-lamp lights do. The tube is unlit geometry whose colour is
  // driven from the time of day — see setNight.
  const tubeGeometry = new THREE.BoxGeometry(SHELTER_WIDTH * 0.62, 0.07, 0.1);
  // Slung below the apex rather than pressed into it: at the crown the arch itself hides
  // the tube from anyone standing at the kerb, which is the one place it has to be seen.
  addPart('tube', tubeGeometry, tubeMaterial, 1, () => local.makeTranslation(0, SHELTER_WALL_TOP + arch * 0.3, 0), false);

  // Bench: a wooden slab on two metal legs, set against the back wall so it faces out
  // through the open side.
  const seatZ = SHELTER_BENCH_Z;
  const seatGeometry = new THREE.BoxGeometry(SHELTER_BENCH_LENGTH, 0.08, SHELTER_BENCH_DEPTH);
  addPart('bench-seat', seatGeometry, wood, 1, () => local.makeTranslation(0, SHELTER_SEAT_HEIGHT, seatZ));
  const backrestGeometry = new THREE.BoxGeometry(SHELTER_BENCH_LENGTH, 0.16, 0.05);
  addPart('bench-back', backrestGeometry, wood, 1, () => local.makeTranslation(0, 0.78, seatZ - 0.2));
  const legGeometry = new THREE.BoxGeometry(0.05, 0.46, 0.34);
  legGeometry.translate(0, 0.23, 0);
  addPart('bench-legs', legGeometry, metal, 2, (_stop, slot) =>
    local.makeTranslation(slot === 0 ? -SHELTER_WIDTH * 0.28 : SHELTER_WIDTH * 0.28, 0, seatZ));

  const records = stops.map((stop, index) => ({
    id: `runtime:bus-stop:${index}:${stop.x.toFixed(2)}:${stop.z.toFixed(2)}`,
    category: 'object',
    title: 'Bus stop',
    source: 'runtime',
    properties: { kind: 'bus_stop' },
  } satisfies WorldInspectionRecord));
  // One record per shelter, but the parts carry different instance counts, so each mesh
  // maps its own instance index back onto the shelter it belongs to.
  for (const child of group.children) {
    if (!(child instanceof THREE.InstancedMesh)) continue;
    const perStop = child.count / stops.length;
    child.userData[INSPECTION_USER_DATA_KEY] = Array.from(
      { length: child.count },
      (_value, index) => records[Math.floor(index / perStop)],
    );
  }

  const dark = new THREE.Color(TUBE_DARK);
  const lit = new THREE.Color(TUBE_LIT);
  return {
    group,
    setNight(nightFactor: number) {
      // Same curve as the street lamps, so a shelter and the post beside it come on
      // together instead of drifting apart across dusk.
      const level = Math.min(1, Math.max(0, nightFactor) * 1.8);
      tubeMaterial.color.copy(dark).lerp(lit, level);
    },
  };
}

/** Post box dimensions, in meters: local +Z is the slot side, facing the pavement. */
const MAILBOX_WIDTH = 0.5;
const MAILBOX_DEPTH = 0.34;
const MAILBOX_BODY_HEIGHT = 0.62;
/** Height of the underside of the body — a posting slot has to be reachable standing up,
 * not crouching, so the box hangs high on its post. */
const MAILBOX_BODY_BASE = 0.82;

/**
 * Swedish street post boxes: a yellow body with a rounded lid and a dark posting slot,
 * on a single grey post, with a small collection-times plate on the front.
 *
 * Five InstancedMeshes for the whole batch, same discipline as the shelters — a
 * district's boxes cost five draw calls, not five each.
 */
function createMailboxInstances(boxes: MailboxPlacement[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:mailboxes';
  if (!boxes.length) return group;

  const matrix = new THREE.Matrix4();
  const local = new THREE.Matrix4();
  const rotation = new THREE.Matrix4();
  const addPart = (
    name: string,
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    offset: () => THREE.Matrix4,
  ) => {
    const mesh = new THREE.InstancedMesh(geometry, material, boxes.length);
    mesh.name = `world:mailboxes:${name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    boxes.forEach((box, index) => {
      rotation.makeRotationY(box.yaw);
      matrix.multiplyMatrices(rotation, offset());
      matrix.setPosition(box.x + matrix.elements[12], (box.y ?? 0) + matrix.elements[13], box.z + matrix.elements[14]);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
    return mesh;
  };

  // Posten yellow, matte: a post box is painted steel that has stood outdoors for years,
  // so the roughness is high and there is no metalness left to speak of.
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf2c218, roughness: 0.62, metalness: 0.05 });
  const metal = new THREE.MeshStandardMaterial({ color: 0x50555a, roughness: 0.5, metalness: 0.6 });
  const slotMaterial = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.9 });

  const postGeometry = new THREE.CylinderGeometry(0.045, 0.05, MAILBOX_BODY_BASE, 8);
  postGeometry.translate(0, MAILBOX_BODY_BASE / 2, 0);
  addPart('post', postGeometry, metal, () => local.makeTranslation(0, 0, 0));

  const bodyGeometry = new THREE.BoxGeometry(MAILBOX_WIDTH, MAILBOX_BODY_HEIGHT, MAILBOX_DEPTH);
  addPart('body', bodyGeometry, yellow, () =>
    local.makeTranslation(0, MAILBOX_BODY_BASE + MAILBOX_BODY_HEIGHT / 2, 0));

  // Half-cylinder lid, axis across the box, so rain runs off the front. Same rotateZ
  // trick as the shelter roof: theta 0..PI on +X, rotated onto +Y.
  const lidGeometry = new THREE.CylinderGeometry(
    MAILBOX_DEPTH / 2, MAILBOX_DEPTH / 2, MAILBOX_WIDTH, 12, 1, false, 0, Math.PI);
  lidGeometry.rotateZ(Math.PI / 2);
  addPart('lid', lidGeometry, yellow, () =>
    local.makeTranslation(0, MAILBOX_BODY_BASE + MAILBOX_BODY_HEIGHT, 0));

  // Slot and plate stand a millimetre proud of the front face rather than flush with it:
  // coplanar faces z-fight, and at this size the offset is invisible.
  const slotGeometry = new THREE.BoxGeometry(MAILBOX_WIDTH * 0.66, 0.045, 0.012);
  addPart('slot', slotGeometry, slotMaterial, () =>
    local.makeTranslation(0, MAILBOX_BODY_BASE + MAILBOX_BODY_HEIGHT * 0.74, MAILBOX_DEPTH / 2 + 0.001));

  const plateGeometry = new THREE.BoxGeometry(MAILBOX_WIDTH * 0.5, 0.14, 0.01);
  addPart('plate', plateGeometry, metal, () =>
    local.makeTranslation(0, MAILBOX_BODY_BASE + MAILBOX_BODY_HEIGHT * 0.3, MAILBOX_DEPTH / 2 + 0.001));

  const records = boxes.map((box, index) => ({
    id: `runtime:mailbox:${index}:${box.x.toFixed(2)}:${box.z.toFixed(2)}`,
    category: 'object',
    title: 'Post box',
    source: 'runtime',
    properties: { kind: 'post_box' },
  } satisfies WorldInspectionRecord));
  // One instance per box in every part, so the instance index *is* the box index.
  for (const child of group.children) {
    if (!(child instanceof THREE.InstancedMesh)) continue;
    child.userData[INSPECTION_USER_DATA_KEY] = records;
  }
  return group;
}

/** Conservative bounding sphere around a building's whole extruded volume (footprint
 * ring expanded to its farthest corner from the centroid, up to its own height) —
 * cheap and deliberately loose (padded by 1m) rather than a tight fit, since it only
 * needs to answer "could any part of this building be on screen", not draw anything
 * itself. Reuses an already-computed centroid so callers that also need distance
 * filtering don't pay for it twice. */
/** How a rebuild is paid for. `incremental` stages the new world off-scene and slices
 * the work across frames (see buildScheduler) — the old world keeps drawing until the
 * new one is complete, so nothing blanks and no frame blocks. Everything else builds
 * straight through. */
interface RebuildOptions {
  incremental?: boolean;
  /**
   * `replace` only: let whatever is building finish first, and start on this snapshot
   * after it, instead of cancelling it. For a streamed snapshot, which a driver fast
   * enough asks for again before the last one has been built: each cancelled the build
   * in flight, everything it had done was thrown away, and past a speed the world on
   * screen never changed at all. A snapshot still waiting when another comes is dropped
   * for it. A first load or a teleport wants the old place gone, and cancels as before.
   */
  queue?: boolean;
}

/** Counts carried by a world snapshot and the subset that the renderer actually built. */
export interface WorldBuildCounts {
  buildings: number;
  roads: number;
  water: number;
  parks: number;
  objects: number;
}

/** Serializable diagnostics for the world build currently running or most recently committed. */
export interface WorldBuildDiagnostics {
  generationId: number;
  estimatedSlices: number;
  finishedSlices: number;
  worstSliceMs: number;
  elapsedMs: number;
  complete: boolean;
  replacementCount: number;
  /** See `SLICE_HISTOGRAM_BOUNDS_MS` in `buildScheduler.ts` for bucket bounds. */
  sliceHistogram: number[];
  input: WorldBuildCounts;
  built: WorldBuildCounts;
}

/** Where a world reports what it is building and why, for a developer's system log. */
export type WorldLogSink = (category: 'build' | 'render', message: string) => void;

export interface ThreeWorld {
  replace(data: WorldData, rebuild?: RebuildOptions): void;
  /** Advances an in-flight incremental rebuild by up to `budgetMs` of work. Returns
   * true while a rebuild is still outstanding. A no-op when nothing is building, so
   * the render loop can call it unconditionally every frame. */
  pump(budgetMs: number): boolean;
  /** True while an incremental rebuild is staged but not yet swapped in. */
  isBuilding(): boolean;
  /** Counts every build swapped in, the world's or the buildings layer's alone: what is
   * on screen changed exactly when this did. A staged build changes nothing until then,
   * so the runtime re-renders its baked shadow map on this rather than on isBuilding. */
  revision(): number;
  /**
   * How far the in-flight build has got, 0..1, from slices completed against the
   * estimate made when it started (see estimateBuildSteps). Capped just short of 1
   * while work remains, and exactly 1 when nothing is building — a loading screen can
   * show it directly without special-casing the idle state.
   *
   * Approximate on purpose: the estimate is drawn from the whole snapshot rather than
   * the draw-distance-clipped subset the build actually walks, so it errs toward
   * finishing early. A bar that arrives ahead of schedule reads far better than one
   * that sits at 99% waiting.
   */
  buildProgress(): number;
  /** A copied point-in-time view of the scheduler and the counts already known to this world. */
  buildDiagnostics(): WorldBuildDiagnostics;
  /** Rebuilds with the new options straight away, blocking, unless `rebuild` asks for an
   * incremental build — which an editor changing options on a live world wants, since a
   * blocking rebuild of a full snapshot is seconds of frozen page. */
  setRenderOptions(options: RenderOptions, rebuild?: RebuildOptions): void;
  /** Recenters the ground/water fallback planes under (x, z) each frame — they're
   * sized just past the camera's far plane/fog, not the whole world, so they must
   * track the camera or the ground disappears once it drives away from the origin. */
  setAnchor(x: number, z: number): void;
  /** How fast the anchor moves over the ground, metres a second: a faster player's street
   * layer is built further ahead of them (STREET_LEAD_SECONDS). */
  setTravelSpeed(metresPerSecond: number): void;
  /**
   * Re-evaluates which cells around the anchor are in the near tier and rebuilds only
   * the buildings/roofs/facades layer if that set changed — ground/parks/water/roads and
   * the skyline are untouched, so this is cheap enough to call every frame.
   *
   * By distance alone, a whole skyline cell at a time, with a release margin. It used to
   * be culled to the camera's frustum as well, which rebuilt the layer on every turn of
   * the view and opened each turn on the last one's buildings, filling the rest in over
   * the next check and a run of build slices: a pop-in on every look round. three.js
   * already culls each roof against the frustum as it draws.
   */
  updateVisibleBuildings(rebuild?: RebuildOptions): void;
  /**
   * Builds the street layer (pavements, lamps and their baked light, signals, shelters,
   * furniture, post boxes, signs, neon, trees) again round the anchor once it has got far
   * enough from where the committed one was built, ahead along the way it was going, and
   * swaps it in for that one, which is dropped with everything it placed behind. Sliced and
   * staged like the buildings layer, and never alongside it or a full rebuild: call it after
   * updateVisibleBuildings, which goes first. Cheap when there is nothing to do. `pump` asks
   * the same the moment the scheduler is free, so one that fell due behind another layer
   * starts without waiting for the next call.
   */
  updateStreetDetail(rebuild?: RebuildOptions): void;
  /** Whether the committed street layer covers the current anchor: false right after a
   * teleport outside the active street layer, until the new street layer swaps in. */
  streetLayerCoversAnchor(): boolean;
  /**
   * 0..1 multiplier from a render budget (see renderBudget.ts) — scales the facade
   * instance cap and, down to three quarters, the near building distance under
   * sustained frame drops. Always a pull *inward* from the user's chosen RENDER_QUALITY
   * tier, never past it (scale 1 reproduces exactly the unscaled tier). Never applied to
   * the skyline, the street lights or water/roads/parks.
   *
   * Only marks the buildings layer for a rebuild, which the next updateVisibleBuildings
   * slices like any other. It used to rebuild the whole world on the spot, blocking: a
   * second or more of frozen frame, and it came exactly when the frame was already slow,
   * which slowed it enough to step the budget down again.
   */
  setRenderBudgetScale(scale: number): void;
  /** Skyline cells in range still waiting to be built or rebuilt. They are built in
   * whatever is left of `pump`'s budget once nothing else is building. */
  skylinePending(): number;
  /**
   * Pushes the current time-of-day lighting into every custom ShaderMaterial this world
   * owns (facades, roads). Those shaders can't be reached by Three's own light uniforms,
   * so without this they'd keep the fixed, permanently-noon lighting they're born with
   * while the sky and every MeshStandardMaterial around them changed. The value is
   * cached and re-applied after each rebuild, so a material created between two
   * time-of-day changes is never left stale.
   */
  setSceneLighting(lighting: SceneLighting): void;
  /**
   * Advances everything in the world that animates on its own: the traffic signal cycle
   * and the neon flicker. `seconds` is a monotonic clock, not a delta — both are pure
   * functions of it, so a dropped frame, a pause or a rebuild changes nothing about what
   * they show, and nothing accumulates drift.
   *
   * Cheap enough for every frame: the signals repaint only the heads whose aspect
   * actually changed, and the signs are a single uniform write.
   */
  setAnimationTime(seconds: number): void;
  /**
   * Where the player's body stands, for the shadow it throws in the street lamps' and lit
   * boards' light (lightShadows.ts), or null when nothing should. Cheap every frame, and
   * remembered across rebuilds like the animation time.
   */
  setShadowCaster(caster: LightShadowCaster | null): void;
  getInspectionTargets(): THREE.Object3D[];
  /**
   * Collision frames for everything standing on this world's pavements, for the physics
   * layer to give bodies to (see propRegistry.ts). A fresh array identity each rebuild,
   * which is how a caller knows the props it is holding refer to meshes that no longer
   * exist.
   */
  getProps(): WorldProp[];
  /**
   * The committed build's tree crowns, indexed for sightline tests (treeCrowns.ts). For
   * the camera: the trunks are already props, but a crown hides a subject as well as a
   * wall does. Null before the first build with trees, or when it had none.
   */
  getTreeCrowns(): CrownIndex | null;
  /**
   * Height of the doorstep tread an on-foot body with its feet at `feetY` stands on over
   * `(x, z)`, or null. Only doorsteps the committed build drew count, so nothing is stood
   * on that is not on screen. Any tread up to DOORSTEP_STEP_REACH above the feet counts,
   * so a stoop is stepped onto from its side as from its front.
   *
   * Not a collider. A body here would also be seen by every wheel ray, which takes every
   * body there is, and by the bus's chassis: a stoop reaches into a narrow old-town
   * street. On foot, a step this low is stepped onto rather than walked into, so the
   * height under the feet is all a collider would have given.
   */
  doorstepSurfaceAt(x: number, z: number, feetY: number): number | null;
  /** The committed build's street lamps, for the real lights in the nearest of them
   * (lampLightRig.ts). */
  getStreetLamps(): readonly LampPlacement[];
  /** The committed build's lit "no" boards, which share the lamps' real lights. */
  getNoSignBoards(): readonly NoSignPlacement[];
  /** Turns off every light channel of a knocked-over street lamp, ad board, or traffic
   * signal and remembers it across future street rebuilds. */
  extinguishProp(propId: string): void;
  getBridgeColliders(): readonly BridgeCollider[];
  /**
   * The committed build's `RoadElevationProfile` per road id — see backlog item 8. This
   * is the single source both the rendered deck geometry (buildRoadGeometry) and the
   * physics ground-height callback (`nackaRuntime.tsx`) read, so a car never straddles a
   * gap between "where the deck is drawn" and "where the ground thinks it is standing".
   * Empty before the first roads-on build.
   */
  getRoadElevationProfiles(): Map<string, RoadElevationProfile>;
  /**
   * Where the committed build's drivable tunnels lie, a cutting or a tube, and the road's
   * height there: what the physics ground callback asks so a body under the terrain in a
   * tube stands on the road rather than on the hill over it (tunnelGround.ts). Null with no
   * tunnel in range.
   */
  getTunnelFootprints(): TunnelFootprints | null;
  /** The committed build's tunnel plan (tunnelPlan.ts), or null with no tunnel in range. */
  getTunnelPlan(): TunnelPlan | null;
  /**
   * The rail lines the committed build laid, as it laid them: a tunnel trimmed to its
   * mouths (trimTunnelInterior), under the ids getRoadElevationProfiles has their heights
   * by. What a train runs on. Empty before the first roads-on build.
   */
  getRailways(): readonly WorldRailway[];
  /**
   * Hands the world a way to compile the shader programs a staged object's materials will
   * need (the runtime's `renderer.compile`), or takes it away with null. With one, every
   * build compiles each staged layer as it finishes, while the rest of the build is still
   * slicing: the driver compiles off the main thread, where the first frame to draw a new
   * world used to stop dead until every program in it had compiled and linked, which was
   * the largest single part of the opening load.
   */
  setShaderWarmup(warmup: ((object: THREE.Object3D) => void) | null): void;
  /**
   * Where to report each build as it starts, is swapped in or is abandoned, the skyline's
   * work and the render budget's changes, for the developer's system log; null, the default,
   * reports nothing and formats nothing.
   */
  setLogSink(sink: WorldLogSink | null): void;
  dispose(): void;
}

/**
 * Items built between two yields of an incremental build.
 *
 * These were sized on the assumption that one slice would land comfortably under a
 * millisecond. Measured against a real snapshot they did not: a chunk of 64 landuse
 * polygons cost ~350ms and a chunk of 24 facade records ~175ms, which is a twenty-frame
 * stall in the middle of a build that exists precisely to avoid stalls — and on weaker
 * hardware, proportionally worse.
 *
 * They are small now, and deliberately so. `pump` keeps stepping until its millisecond
 * budget is spent, so a chunk smaller than the budget costs nothing on a fast machine
 * (several of them are simply coalesced into one pump) while putting a hard, low ceiling
 * on how long a single slice can run on a slow one. `estimateBuildSteps` reads these same
 * constants, so the progress readout follows automatically.
 */
// Half the others: a road over terrain is draped (drapeRoadPolyline), and the tail of eight
// such roads on a real snapshot ran to 7ms where four stay under the 4ms play budget.
const ROAD_CHUNK = 4;
/** Inspection records pushed between yields while a road bucket is merged: one per
 * triangle (see the merge loop), so a big bucket is tens of thousands of them. */
const ROAD_RECORD_FACES_PER_SLICE = 20_000;
/** What a draped face costs against that budget, in records: cutting a road onto the
 * elevation grid is a few microseconds a face where a record is a fraction of one. */
const ROAD_DRAPE_FACE_COST = 12;
const AREA_CHUNK = 8;
/** Tiles for the ground over real elevation: 512m holds about 8 000 of its triangles, and
 * with the default 95 degree field of view the camera faces about a third of the tiles
 * in the 3.2km fine tier. Smaller tiles cull a little more for more draw calls; under
 * software WebGL, where this was measured, triangles cost far more than calls. */
const GROUND_TILES = { tileSize: 512, minTriangles: 1_500 };
/** Tiles for a landuse polygon cut on the grid. Most are a single tile and stay whole. */
const LANDUSE_TILES = { tileSize: 384, minTriangles: 2_000 };

/** Landuse polygons drawn as one mesh: those of one material variant whose pieces centre
 * in one tile of the world's LANDUSE_TILES grid. */
interface LanduseBucket {
  material: THREE.Material;
  geometries: THREE.BufferGeometry[];
  records: WorldInspectionRecord[];
}

function faceCountOf(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3);
}

/**
 * Paints a landuse piece in its polygon's colour and files it under the tile its middle
 * lies in. The tile is the world's, not the polygon's: a tile of the polygon's own split
 * starts at its bounding box, so two polygons' tiles never line up to be merged.
 */
function fileLanduse(
  buckets: Map<string, LanduseBucket>,
  geometry: THREE.BufferGeometry,
  color: THREE.Color,
  variant: string,
  material: THREE.Material,
  record: WorldInspectionRecord,
): void {
  const position = geometry.getAttribute('position');
  if (!position?.count) {
    geometry.dispose();
    return;
  }
  const colors = new Float32Array(position.count * 3);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    colors[vertex * 3] = color.r;
    colors[vertex * 3 + 1] = color.g;
    colors[vertex * 3 + 2] = color.b;
    const x = position.getX(vertex);
    const z = position.getZ(vertex);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const column = Math.floor((minX + maxX) / 2 / LANDUSE_TILES.tileSize);
  const row = Math.floor((minZ + maxZ) / 2 / LANDUSE_TILES.tileSize);
  const key = `${variant}:${column}:${row}`;
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { material, geometries: [], records: [] };
    buckets.set(key, bucket);
  }
  bucket.geometries.push(geometry);
  const faces = faceCountOf(geometry);
  for (let face = 0; face < faces; face += 1) bucket.records.push(record);
}
/** Tiles for a draped ground road bucket. */
const ROAD_TILES = { tileSize: 384, minTriangles: 2_000 };
/** The road surface is drawn in blocks of this many planner tiles a side (roadSurface.ts):
 * 384m, the buckets' own tile, so a block out of view or under the fog is one mesh not
 * drawn rather than nine. */
const SURFACE_BLOCK_TILES = 3;
/** The carriageway's height over flat ground: a residential street's class step, so it
 * lies over the paths it crosses and a ramp's ribbon meets it within two centimetres. */
const CARRIAGEWAY_BASE_ELEVATION = ROAD_BASE_ELEVATION + 2 * 0.006;
const FACADE_RECORD_CHUNK = 4;
/** Milliseconds of skyline facade records solved between two yields: some twenty
 * buildings (buildFacadeRecord without the street, 50-100us each in Node). */
const SKYLINE_RECORD_SLICE_MS = 1.5;
const BUILDING_MESH_CHUNK = 16;

/** Holds the buildings, roofs and facades. Swapped as a unit so a rebuild of just this
 * layer never disturbs the much more expensive surfaces underneath it. */
const BUILDINGS_LAYER = 'world:buildings-layer';

/** Holds the street layer (buildStreetInto): swapped as a unit too, round wherever the
 * player has got to, while the ground and roads under it stay as the snapshot built them. */
const STREET_LAYER = 'world:street';

/**
 * How far the player gets from where the street layer was last asked for before it is built
 * round them again, as a fraction of its reach (the building distance). It used to be built
 * once per snapshot, round the point the snapshot was taken at, and the player gets 520m
 * from that before the next one lands: on a long drive the lamps, pavements and shelters ran
 * out a few hundred metres ahead, while the ones behind stayed up, in the shadow pass and
 * colliding, long after anyone could see them. At 400m of reach this is a rebuild every
 * 120m, about a third of a full rebuild's work each, and with the lead below the layer still
 * reaches 380m ahead when the next one is asked for.
 */
const STREET_REBUILD_FRACTION = 0.3;
/** How far ahead of the player the street layer is built round, along the way they came
 * since the last one, as a fraction of its reach: the street behind someone driving on is
 * the half nobody looks at, and the one ahead is where the next rebuild is late. */
const STREET_LEAD_FRACTION = 0.25;
/** A fast player's street layer leads by this many seconds of their speed instead, up to
 * STREET_MAX_LEAD_FRACTION of its reach: past about 70 m/s a full rebuild's world, which
 * the street layer waits behind, takes long enough that 100 m ahead was passed before the
 * next street layer could land, and the lamps and pavements ran out under the car. */
const STREET_LEAD_SECONDS = 1.5;
/** Metres the player must have come since the last surfaces build for its way to say where
 * to build the next (surfaceCentre). */
const SURFACE_DIRECTION_MIN_METERS = 40;
/** Metres of roads kept past the sight line behind a player the surfaces are built ahead of. */
const SURFACE_LEAD_MARGIN = 100;
/** Bytes of a staged world's buffers uploaded a frame before it goes in (uploadStagedJob):
 * a few milliseconds of a hardware upload, the whole of a world in five or six frames. */
const UPLOAD_BYTES_PER_FRAME = 4 * 1024 * 1024;
/** Pumps a staged world waits for a frame to be drawn before it stops waiting for one. */
const UPLOAD_PATIENCE = 3;
const STREET_MAX_LEAD_FRACTION = 0.6;

/** Hard ceiling on buildings drawn at once, whatever the quality tier or how dense the
 * area is. Applied after a nearest-first sort, so the cap costs the farthest buildings
 * rather than an arbitrary slice of the source data. */
const MAX_VISIBLE_BUILDINGS = 600;
/** Radius around the anchor within which 3D secondary facade details (awnings, doorsteps,
 * canopies, balconies) are emitted when facadeDetails is on: wide enough to cover the
 * player's cell and adjacent blocks without dressing the outer edge of a far near tier. */
const FACADE_DETAIL_RADIUS = 160;

/** Four heads per junction, so this is 40 signalised junctions in view at once — still
 * more than the densest part of central Stockholm puts inside the building draw
 * distance, kept below the old cap so junctions read as sparse rather than wall-to-wall. */
const MAX_TRAFFIC_SIGNALS = 160;
/** Separate budget for mid-block zebra crossing vehicle heads so crossings never starve
 * signalised road junctions. */
const MAX_CROSSING_SIGNALS = 80;

/** Neon is one draw call however many there are, so this bounds the placement search and
 * the instance buffers rather than draw cost. */
const MAX_NEON_SIGNS = 400;
/** "No" boards in one build: four draws however many, so this bounds the shadow-casting
 * posts and frames and keeps them an occasional sight rather than a forest. */
const MAX_NO_SIGNS = 40;

/** Whole kinds of thing the world can be built with or without. */
interface ThreeWorldFeatures {
  /** Neon over the shopfronts (neonSigns.ts). Off for now: kept built and tested, and one
   * flag from coming back. */
  neonSigns: boolean;
  /** Free-standing lit "no" boards along the streets (noSigns.ts). */
  noSigns: boolean;
}

export const DEFAULT_WORLD_FEATURES: ThreeWorldFeatures = { neonSigns: false, noSigns: true };
/** How far above an on-foot body's feet a doorstep tread still counts as underfoot. A
 * three-step stoop stands 0.5m, under the 0.85m a walker steps onto anything; a body
 * standing above a stoop on something higher keeps that, being the highest footing. */
export const DOORSTEP_STEP_REACH = 0.6;
/** A deck's sidewalk within this of the deck's height is the one a lamp beside it stands
 * on, not one on a deck over or under it. */
const DECK_SIDEWALK_REACH = 0.5;
/** How far over the terrain a pavement still counts as the street's footing for a post or
 * a bench: a street's pavement stands on a road lifted up to ROAD_DECK_LIFT over the
 * ground and a kerb over that; a bridge's sidewalk overhead is a deck, further up. */
const STREET_FOOTING_REACH = ROAD_DECK_LIFT + 0.3;

/** Shelters in one snapshot. Seven instanced parts each means the draw cost is fixed,
 * so this bounds instance-buffer size and the shadow-casting geometry, not draw calls. */
const MAX_BUS_STOPS = 48;

/** Post boxes in one snapshot. Higher than the shelter cap because residential streets
 * outnumber bus routes, and a box is a fifth of a shelter's geometry. */
const MAX_MAILBOXES = 64;

/**
 * Slices one full rebuild of `data` is expected to take, for the progress readout.
 * Mirrors the chunk sizes the two build jobs actually yield at; the stages
 * whose slices depend on what lies near the anchor (trees, street furniture, lamps,
 * signals, neon, post boxes, the facade batch) are counted as the constant, so the
 * estimate runs short on a dense snapshot and the bar finishes its last stretch late. Deliberately computed from the whole snapshot rather than the clipped
 * subset each stage walks — that subset isn't known until the job runs, and an
 * over-estimate is the harmless direction to be wrong in.
 */
function estimateBuildSteps(data: WorldData): number {
  const buildings = Math.min(data.buildings.length, MAX_VISIBLE_BUILDINGS);
  return 8
    + Math.ceil(data.parks.length / AREA_CHUNK)
    + Math.ceil(data.water.length / AREA_CHUNK)
    + Math.ceil(data.roads.length / ROAD_CHUNK)
    + Math.ceil(buildings / FACADE_RECORD_CHUNK)
    + Math.ceil(buildings / BUILDING_MESH_CHUNK);
}

/**
 * Order-independent fingerprint of a visible set, used only to answer "is this the same
 * set as last time". Replaces sorting 1500 id strings and joining them into a ~60 KB
 * string four times a second: two commutative accumulators over an FNV hash of each id
 * give the same answer for the same set in any order, at a fraction of the cost. A
 * collision would delay one rebuild by a visibility tick, which is why cheapness wins
 * over cryptographic strength here.
 */
function visibleFingerprint(buildings: WorldBuilding[]): string {
  let sum = 0;
  let mix = 0;
  for (const building of buildings) {
    let hash = 2_166_136_261;
    const id = building.id;
    for (let index = 0; index < id.length; index += 1) {
      hash = Math.imul(hash ^ id.charCodeAt(index), 16_777_619);
    }
    hash >>>= 0;
    sum = (sum + hash) >>> 0;
    mix ^= hash;
  }
  return `${buildings.length}:${sum}:${mix >>> 0}`;
}

/** Everything about a building that the visibility test needs and that never changes
 * for a given snapshot. Computed once per WorldData instead of per check — see
 * buildingMetricsFor. */
interface BuildingMetric {
  building: WorldBuilding;
  centroid: LocalPoint;
}

/** One skyline cell of a snapshot: the buildings whose centroid falls in it, and a
 * fingerprint of which they are, so a built cell is kept across a new snapshot that
 * holds the same buildings there and rebuilt where it does not. */
interface SkylineCell {
  key: number;
  cx: number;
  cz: number;
  metrics: BuildingMetric[];
  signature: string;
}

/** A built skyline cell. Lives outside the world root, across rebuilds and snapshots. */
interface SkylineEntry {
  cx: number;
  cz: number;
  mesh: THREE.Mesh | null;
  signature: string;
  /** setRenderOptions bumps the epoch: the ground a cell stands on depends on them. */
  epoch: number;
  /** How many buildings in the cell were built from full context-aware near facade
   * records (doors, party walls, storefronts, ground slopes); edge cells rebuild when
   * more near records become available in the cache. */
  contextCount: number;
}

/** How far past the near distance a cell already in the near tier may get before it is
 * handed back to the skyline. Without it a player standing on a cell boundary swapped
 * that cell between the two tiers on every step. */
const NEAR_RELEASE_MARGIN = 48;

/** The near tier: the cells and buildings drawn in full, and the point and distance they
 * were chosen round, which is the edge its buildings dissolve into the skyline at. */
interface NearTier {
  cells: Set<number>;
  key: string;
  buildings: WorldBuilding[];
  x: number;
  z: number;
  radius: number;
}
/** How far past the skyline distance a built cell is kept before it is disposed: driving
 * back and forth along the edge does not rebuild the same cell over and over. */
const SKYLINE_RELEASE_MARGIN = 160;
/** How far the anchor moves before the skyline's work list is drawn up again. */
const SKYLINE_REPLAN_METERS = 16;
/** Maximum milliseconds per pump spent filling missing visible skyline cells ahead of the
 * main scheduler job, so newly entered areas show buildings within frames while surfaces
 * or street detail are still building. */
const MISSING_SKYLINE_BUDGET_MS = 3;
/** Missing visible skyline cells within this distance (covering buildingLayer's 140m
 * collider activation radius plus hysteresis) always build at least one cell per pump,
 * even on a tight frame budget, so active collision boxes never stand in empty air. */
const COLLIDER_PRIORITY_RADIUS = 200;

/**
 * What a building looks like, as far as it depends on the building alone: never on the
 * camera, the anchor or the budget. Filled lazily by id rather than up front like
 * BuildingMetric, because resolving it for every building of a snapshot at once would
 * be one long unsliced block, while the buildings layer — rebuilt up to four times a
 * second as visibility changes — would otherwise re-resolve the same values each time.
 */
interface BuildingLooks {
  /** Facade wall colour, for the box fallback (see resolveBuildingWallColor). */
  wallColors: Map<string, string>;
  roofs: Map<string, BuildingRoof>;
}

/** The roof a building is drawn with: its shape (roofShape.ts), its style, and for a
 * pitched roof the triangles themselves, which take fitting the footprint's rectangle
 * and cutting its cladding to the roof line — too much to redo for every house on each
 * of the four visibility rebuilds a second. A flat cap is still triangulated per build
 * (buildRoofGeometry), as it always was. */
interface BuildingRoof {
  shape: RoofShape;
  style: RoofStyle;
  pitched: PitchedRoofData | null;
}

/** A world root under construction, before it is swapped in for the live one. */
interface SurfaceBuild {
  target: THREE.Group;
  /** Ground/water fallback planes, which have to be re-anchored on commit. */
  anchored: THREE.Object3D[];
  roadMaterials: Map<string, THREE.ShaderMaterial>;
  /** The build's water and shoreline-foam materials — one pair, shared by every water
   * polygon in it — held here so the commit can start writing the clock into them. */
  waterMaterials: THREE.Material[];
  bridgeColliders: BridgeCollider[];
  /** Ground layers cut on the elevation grid, shown only nearer than the fog's opaque
   * depth (fogCull.ts). */
  fogCulled: FogCullEntry[];
  builtCounts: WorldBuildCounts;
  /** Set once the roads layer builds — see getRoadElevationProfiles. */
  roadElevationProfiles: Map<string, RoadElevationProfile>;
  /** The drivable tunnels this build drew, and their footprints for physics: null with
   * none in range. See getTunnelFootprints. */
  tunnelPlan: TunnelPlan | null;
  tunnelFootprints: TunnelFootprints | null;
  /** The rail lines in range, as built. See getRailways. */
  railways: WorldRailway[];
  /** The flights of steps this build drew (stairways.ts), to stand on: null on flat
   * ground or with none in range. */
  stairs: StairFooting | null;
}

/**
 * What a surfaces build leaves for the street layer to stand on, kept for as long as that
 * build is the committed one. Everything here belongs to the snapshot and to where its
 * ground was laid, never to where the player is, which is what lets the street layer be
 * built again round the player without building the roads it lines again.
 */
/** Two pavement indexes asked as one: the higher top of the two under the ceiling. */
function joinedPavementIndex(a: PavementIndex | null, b: PavementIndex | null): PavementIndex | null {
  if (!a || !b) return a ?? b;
  return {
    topAt(x, z, maxHeight) {
      const first = a.topAt(x, z, maxHeight);
      const second = b.topAt(x, z, maxHeight);
      if (first === null) return second;
      return second === null ? first : Math.max(first, second);
    },
  };
}

/** A deck's railing as the surface build planned it, for the street layer to draw. */
interface StreetRailing {
  road: WorldRoad;
  look: RailingLook;
  sections: readonly RailingSection[];
  along: ReadonlyArray<readonly LocalPoint[]>;
}

interface StreetContext {
  data: WorldData;
  /** Center and draw reach of the surfaces build this street context belongs to. */
  surfaceCenter: LocalPoint;
  surfaceReach: number;
  /** The roads this build drew, which the street layer lines. */
  visibleRoads: WorldRoad[];
  terrainProfile: () => TerrainClearance[];
  terrainIndex: () => TerrainIndex;
  roadElevationProfiles: Map<string, RoadElevationProfile>;
  mappedTrees: TreePlacement[];
  /** Planted round the snapshot's anchor, out past where the player can get before the
   * next one: the street layer only takes out the ones its furniture stands in. */
  scatteredTrees: TreePlacement[];
  /** Each deck's railing, as the sections every street layer that comes near it draws and
   * gives props to, with the lines it runs along, which the street layer draws it near: a
   * road's own points, or every way of a deck sheet's. */
  railings: ReadonlyArray<StreetRailing>;
  piers: readonly BridgePier[];
  /** The fine tier of the ground this build laid (groundMesh.ts). */
  fineBounds: ReturnType<typeof groundFineBounds>;
  /** The ground roads as one surface, or null with roads switched off. */
  surfacePlan: RoadSurfacePlan | null;
  /** The ground this build opened over tunnel cuttings, which no pavement is laid over. */
  cuts: GroundCuts | null;
  /** The cuttings with a margin round them, which no furniture stands in. */
  keepOut: GroundCuts | null;
  /** Whether a point is on a rail line's corridor, which no furniture stands in either. */
  onTrack: ((x: number, z: number) => boolean) | null;
  /** The lines in range and how they are laid, for the rails and sleepers drawn round the
   * player. */
  rails: { lines: readonly WorldRailway[]; context: RailGeometryContext } | null;
  /** The sidewalks on the deck sheets (bridgeDecks.ts), on the decks' own heights. */
  deckSidewalks: readonly SidewalkPiece[];
  /** The map's platforms in range (platforms.ts), laid with the sidewalk. */
  platforms: readonly PlatformPlan[];
  /** The refuge islands on the crossings (crossingIslands.ts): laid with the sidewalk, and
   * each with its lamp. */
  islands: readonly CrossingIsland[];
  /** Every planned ground zebra crossing, kept for crossing traffic lights in the street layer. */
  crossings: readonly CrossingSignalSite[];
  /** What grows where, for the grass round the player (grassGround.ts); null with the
   * blades off. */
  grassGround: GrassGround | null;
  /** Mapped sports pitches planned in the surfaces build, for street-layer equipment. */
  pitches: readonly PlannedPitch[];
}

/** A street layer under construction, before it is swapped in for the live one. */
interface StreetBuild {
  target: THREE.Group;
  /** What it is built round: ahead of `from` along the way the player was going. */
  anchor: LocalPoint;
  /** Where the player was when it was asked for, which the next one is measured from. */
  from: LocalPoint;
  /** The batches that move on their own, held here so the commit can hand them to
   * setAnimationTime — a staged build must not drive anything that isn't on screen yet. */
  trafficLights: TrafficLightBatch | null;
  pedestrianSignals: PedestrianSignalBatch | null;
  neonSigns: NeonSignBatch | null;
  noSigns: NoSignBatch | null;
  lightShadows: LightShadowBatch | null;
  /** The shop bands this build's neon signs hang on (fasciaKey), which the facades draw
   * unlettered. Staged with the signs, so a facade never loses its lettering to a sign
   * that is not on screen yet. */
  signBoards: Set<string>;
  streetLights: StreetLightBatch | null;
  busStops: BusStopBatch | null;
  /** Physics collision frames harvested from the batches above as they are built. */
  props: WorldProp[];
  treeCrowns: CrownIndex | null;
  /** The raised pavements this build drew (pavements.ts), stood on like the doorsteps. */
  pavements: PavementIndex | null;
  /** The street lamps this build placed, for the real lights in the nearest of them. */
  lamps: LampPlacement[];
  /** The lit "no" boards this build stood up, which share those lights (lampLightRig.ts). */
  boards: NoSignPlacement[];
  /** Maps stable prop id to batch instance index so broken lights can be extinguished in place. */
  lampIndexById: Map<string, number>;
  boardIndexById: Map<string, number>;
  signalIndexById: Map<string, number>;
  pedSignalIndexById: Map<string, number>;
  /** Street furniture this build drew, mapped and generated, for the build counts. */
  objects: number;
  /** This build's baked lamp light (lampLightMap.ts), or null when it has none. Owned by
   * the build like its meshes: handed to the lit materials on commit, disposed with the
   * layer it was baked for, and never shown while staged. */
  lampLight: LampLightBinding | null;
}

const createStreetBuild = (anchor: LocalPoint, from: LocalPoint, objects: number): StreetBuild => {
  const target = new THREE.Group();
  target.name = STREET_LAYER;
  return {
    target,
    anchor: { ...anchor },
    from: { ...from },
    trafficLights: null,
    pedestrianSignals: null,
    neonSigns: null,
    noSigns: null,
    lightShadows: null,
    signBoards: new Set(),
    streetLights: null,
    busStops: null,
    props: [],
    treeCrowns: null,
    pavements: null,
    lamps: [],
    boards: [],
    lampIndexById: new Map(),
    boardIndexById: new Map(),
    signalIndexById: new Map(),
    pedSignalIndexById: new Map(),
    objects,
    lampLight: null,
  };
};

const emptyBuildCounts = (): WorldBuildCounts => ({ buildings: 0, roads: 0, water: 0, parks: 0, objects: 0 });

const inputBuildCounts = (data: WorldData): WorldBuildCounts => ({
  buildings: data.buildings.length,
  roads: data.roads.length,
  water: data.water.length,
  parks: data.parks.length,
  objects: data.objects.length,
});

export function createThreeWorld(
  scene: THREE.Scene,
  features: ThreeWorldFeatures = DEFAULT_WORLD_FEATURES,
): ThreeWorld {
  let root = new THREE.Group();
  let options = { ...DEFAULT_RENDER_OPTIONS };
  let effective: EffectiveRenderQuality = resolveEffectiveRenderQuality(options, 1);
  let currentData: WorldData | null = null;
  // Shared across every facade renderer instance for this world's whole lifetime —
  // see createFacadeRenderer's `materials` option doc comment. buildBuildingsLayer
  // now rebuilds far more often than the old ~1s streaming cadence (camera-frustum/
  // render-budget checks, up to 4x/sec), and a fresh materials Map per rebuild meant
  // recompiling every facade shader program from scratch each time — a real, serious
  // cost under WebGL, observed to pile up into multi-second stalls while driving
  // continuously. Disposed once, explicitly, in this world's own final clear() below —
  // never by an individual facadeRenderer instance.
  const facadeMaterials = new Map<string, THREE.ShaderMaterial>();
  /** The near tier's edge, which its buildings dissolve into the skyline's across
   * (lodFade.ts): shared by reference by every material on either side. */
  const lodFade = createLodFadeUniforms();
  /** Cached near-tier roof materials keyed by (pitched/flat, colour, roughness), one
   * shared plinth material, and shared rooftop-detail materials: reused across
   * visibility rebuilds like facadeMaterials so crossing a cell edge never reallocates
   * or recompiles MeshStandardMaterials. */
  const roofMaterials = new Map<string, THREE.MeshStandardMaterial>();
  const plinthMaterial = withLodFade(new THREE.MeshStandardMaterial({ color: 0x77716a, roughness: 0.95 }), lodFade);
  const rooftopMaterials = {
    chimney: withLodFade(new THREE.MeshStandardMaterial({ color: 0x7d4b3c, roughness: 0.9 }), lodFade),
    hvac: withLodFade(new THREE.MeshStandardMaterial({ color: 0x868c90, roughness: 0.65, metalness: 0.2 }), lodFade),
    skylight: withLodFade(new THREE.MeshStandardMaterial({ color: 0x5c7382, roughness: 0.25, metalness: 0.35 }), lodFade),
    finial: withLodFade(new THREE.MeshStandardMaterial({ color: 0x4f7665, roughness: 0.5, metalness: 0.4 }), lodFade),
  };
  /** World-lifetime materials that disposeMeshesIn must never dispose per rebuild; cleared
   * once in clear() / dispose(). */
  const sharedMaterials = new Set<THREE.Material>([
    plinthMaterial,
    rooftopMaterials.chimney,
    rooftopMaterials.hvac,
    rooftopMaterials.skylight,
    rooftopMaterials.finial,
  ]);
  const roofMaterialEntryFor = (pitched: boolean, style: RoofStyle): { key: string; material: THREE.MeshStandardMaterial } => {
    // resolveRoofStyle jitters roughness continuously per building id; quantizing to 0.05
    // bounds the cache to a handful of shared materials instead of one per building.
    const roughness = Math.round(style.roughness * 20) / 20;
    const key = pitched ? `pitched:${roughness}` : `flat:${style.color}:${roughness}`;
    let material = roofMaterials.get(key);
    if (!material) {
      material = withLodFade(
        pitched
          ? new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness, side: THREE.DoubleSide })
          : new THREE.MeshStandardMaterial({ color: new THREE.Color(style.color), roughness }),
        lodFade,
      );
      roofMaterials.set(key, material);
      sharedMaterials.add(material);
    }
    return { key, material };
  };
  let facadeRenderer: NackaFacadeRenderer = createFacadeRenderer(root, { materials: facadeMaterials, lodFade, celShaded: effective.celShaded });
  /** One lamp-pool uniform set for every ground and landuse material of every build,
   * held by reference (see withLampPools), so pointing it at a new build's map reaches
   * them all at once. */
  const lampPoolUniforms = createLampLightUniforms();
  const groundAnchored: THREE.Object3D[] = [];
  let fogCulled: FogCullEntry[] = [];
  /** Renders of the scene so far: what a staged world waiting for its buffers to be
   * uploaded watches for (uploadStagedJob). */
  let framesDrawn = 0;
  // Before every render, after three has placed the camera and before it culls: the
  // tiles past the fog are hidden for this camera (fogCull.ts).
  const previousBeforeRender = scene.onBeforeRender;
  scene.onBeforeRender = function beforeRender(renderer, renderedScene, camera, geometry, material, renderGroup) {
    previousBeforeRender.call(this, renderer, renderedScene, camera, geometry, material, renderGroup);
    framesDrawn += 1;
    if (fogCulled.length) applyFogCull(fogCulled, camera, scene.fog as THREE.Fog | THREE.FogExp2 | null);
    grass.cull(camera);
  };
  /** The road surface's tiles, kept from one snapshot to the next (roadSurface.ts). */
  const surfaceTileCache = createSurfaceTileCache();
  /** The deck sheets, kept across snapshots the same way (bridgeDecks.ts). */
  const deckSheetCache = createDeckSheetCache();
  const scheduler = createBuildScheduler();
  /** Set while a *full* rebuild is staged. Visibility checks stand down for its
   * duration: the layer they would rebuild is about to be replaced wholesale anyway,
   * and starting one would cancel the full rebuild it is a subset of. */
  let rebuildingAll = false;
  let shaderWarmup: ((object: THREE.Object3D) => void) | null = null;
  scene.add(root);

  let anchorX = 0;
  let anchorZ = 0;
  let travelSpeed = 0;
  let budgetScale = 1;
  /** Bumped whenever `effective` changes, so a build that read the old values knows, on
   * commit, that the layer it built is already out of date. */
  let effectiveVersion = 0;
  /** The near-tier cells of the last buildings layer actually built, as sorted joined
   * keys — lets updateVisibleBuildings skip a rebuild when the set hasn't changed (the
   * common case, until the player has crossed into another cell). An empty string is a
   * legitimate key (no near cells), so a *separate* forceRebuild flag — not a sentinel
   * key value — is what makes a budget change actually take effect on the next check. */
  let lastNearKey = '';
  let lastDetailAnchorX = 0;
  let lastDetailAnchorZ = 0;
  /** The near set an incremental buildings rebuild is currently working towards.
   * Without it, a rebuild that outlives one visibility check would be cancelled and
   * restarted by the next check for the very same set, forever. */
  let pendingNearKey: string | null = null;
  let pendingDetailAnchorX = 0;
  let pendingDetailAnchorZ = 0;
  /** The cells of that in-flight rebuild: moving across a cell edge while it overlaps
   * lets it finish rather than discarding its work and starving the near tier. */
  let pendingNearCells: ReadonlySet<number> | null = null;
  /** The committed surfaces build, which the street layer is rebuilt from as the player
   * moves; null before the first build. */
  let streetContext: StreetContext | null = null;
  /** Where the player was when the surfaces last built began: the way a fast player has
   * come since says which way to build the next ahead of them (surfaceCentre). */
  let surfacesFrom: LocalPoint | null = null;
  /** Where the player was when the committed street layer was asked for. */
  let streetFrom: LocalPoint | null = null;
  /** What the committed street layer was built round: the middle of what it covers. */
  let streetAt: LocalPoint | null = null;
  /** Set while a street layer alone is being rebuilt (rebuildStreetJob). */
  let pendingStreet = false;
  /** A streamed snapshot waiting for the build in flight to finish (RebuildOptions.queue). */
  let queuedData: WorldData | null = null;
  /** Slices the last street layer took, for the next one's progress estimate. */
  let streetSteps = 1;
  let logSink: WorldLogSink | null = null;
  /** Skyline cells built since the work list was last drawn up, for one line when it empties. */
  let skylineBuiltSincePlan = 0;
  /** Reports to the log sink, building the message only when there is one to read it. */
  const note = (category: 'build' | 'render', message: () => string) => {
    if (logSink) logSink(category, message());
  };
  const spot = (x: number, z: number) => `(${Math.round(x)}, ${Math.round(z)})`;
  /** The build in flight's own timing, read as it commits. */
  const jobTiming = () => {
    const diagnostics = scheduler.diagnostics();
    return `${Math.round(diagnostics.elapsedMs)} ms over ${diagnostics.finishedSlices} slices, worst ${diagnostics.worstSliceMs.toFixed(1)} ms`;
  };
  const streetSummary = (street: StreetBuild) =>
    `${street.lamps.length} lamps, ${street.props.length} props, ${street.objects} furniture, `
    + `${street.pavements ? 'pavements' : 'no pavements'}, ${street.signBoards.size} neon fascias`;
  let forceRebuild = false;
  let revision = 0;
  /** The cells the committed buildings layer draws in full. Their skyline meshes are
   * hidden, so no building is ever drawn twice, and shown again the moment a layer
   * without them is committed, so none is ever missing. */
  let nearCells: ReadonlySet<number> = new Set();
  /** The skyline: one group outside the root, so a rebuild of the world never takes
   * it down, and one material for the world's lifetime, like the facades'. */
  const skylineGroup = new THREE.Group();
  skylineGroup.name = 'world:skyline';
  scene.add(skylineGroup);
  /** The blades round the player: outside every rebuild like the skyline, since what they
   * stand on is a grid that follows the player, not a build (grassTufts.ts). */
  const grass = createGrassLayer(lampPoolUniforms);
  grass.setEnabled(effective.grassBlades);
  /** Whether a build has handed the grass to the shader warm-up yet. */
  let grassWarmed = false;
  /** Where the near tier on screen was chosen round and how far out, for the fade's edge. */
  let nearLodX = 0;
  let nearLodZ = 0;
  let nearLodRadius = 0;
  /** A cell only the skyline covers; one the near tier covers too, fading in past its edge;
   * and the near tier's own buildings past its facade budget, fading out. One program. */
  const skylineMaterial = createSkylineMaterial(lodFade, 0);
  const skylineFadeMaterial = createSkylineMaterial(lodFade, 1);
  const nearSkylineMaterial = createSkylineMaterial(lodFade, -1);
  const skylineMaterials = [skylineMaterial, skylineFadeMaterial, nearSkylineMaterial];
  for (const material of skylineMaterials) sharedMaterials.add(material);
  const skylineMeshes = new Map<number, SkylineEntry>();
  let skylineEpoch = 0;
  /** Visible cells with no skyline mesh at all yet, nearest first: filled ahead of surface
   * and street jobs so newly entered areas show buildings right away. */
  let missingSkylineQueue: SkylineCell[] = [];
  /** Remaining stale or hidden cells waiting to be rebuilt once the scheduler is idle. */
  let skylineQueue: SkylineCell[] = [];
  let skylinePlanned = false;
  let skylinePlannedData: WorldData | null = null;
  let skylinePlanX = 0;
  let skylinePlanZ = 0;
  let skylineWarmed = false;
  /** Road materials from the most recent renderSurfaces pass. Unlike facadeMaterials
   * these stay owned by the meshes that use them (disposed with the surfaces layer);
   * this reference only exists so setSceneLighting can reach the live ones. */
  let roadMaterials = new Map<string, THREE.ShaderMaterial>();
  let sceneLighting: SceneLighting | null = null;
  /** The committed build's baked lamp light, or null. The facade materials outlive every
   * build, so this is what they are re-pointed at on each commit (refreshSceneLighting)
   * rather than anything they own. */
  let lampLight: LampLightBinding | null = null;
  /** The live animated batches, or null when the current world has none of that kind.
   * Replaced wholesale on commit — a staged build's batches are never driven. */
  let trafficLights: TrafficLightBatch | null = null;
  let pedestrianSignals: PedestrianSignalBatch | null = null;
  let props: WorldProp[] = [];
  let treeCrowns: CrownIndex | null = null;
  let pavements: PavementIndex | null = null;
  let streetLamps: readonly LampPlacement[] = [];
  let streetBoards: readonly NoSignPlacement[] = [];
  let lampIndexById = new Map<string, number>();
  let boardIndexById = new Map<string, number>();
  let signalIndexById = new Map<string, number>();
  let pedSignalIndexById = new Map<string, number>();
  /** Prop ids of street lights, ad boards, and traffic signals knocked over this session,
   * kept across street rebuilds so broken props never pop back on. */
  const brokenLightIds = new Set<string>();
  let bridgeColliders: BridgeCollider[] = [];
  /** The committed build's flights of steps, stood on like the doorsteps. */
  let stairs: StairFooting | null = null;
  let tunnelPlan: TunnelPlan | null = null;
  let tunnelFootprints: TunnelFootprints | null = null;
  let railways: WorldRailway[] = [];
  let neonSigns: NeonSignBatch | null = null;
  let noSigns: NoSignBatch | null = null;
  let lightShadows: LightShadowBatch | null = null;
  /** The committed build's SurfaceBuild.signBoards. */
  let signBoards: ReadonlySet<string> = new Set();
  let streetLights: StreetLightBatch | null = null;
  let busStops: BusStopBatch | null = null;
  /** The committed build's water/foam materials — see SurfaceBuild.waterMaterials. */
  let waterMaterials: THREE.Material[] = [];
  /** The committed build's own RoadElevationProfile per road id — the same map
   * buildRoadGeometry sampled to place the rendered deck, so physics's ground-height
   * callback (see nackaRuntime.tsx) reads identical heights rather than a second,
   * independently-derived copy. Empty until the first surfaces build with roads on. */
  let roadElevationProfiles: Map<string, RoadElevationProfile> = new Map();
  /** Last time setAnimationTime was given, replayed into a freshly committed world so
   * its signals show the right aspect on their first frame rather than defaulting to
   * all-red for a tick. */
  let animationTime = 0;
  /** Replayed into a freshly committed world's boards, as the animation time is. */
  let shadowCaster: LightShadowCaster | null = null;
  /** Slice estimate for the build currently in flight — see estimateBuildSteps. */
  let estimatedSteps = 1;
  let inputCounts = emptyBuildCounts();
  let builtCounts = emptyBuildCounts();
  /** Per-snapshot building geometry cache, keyed by snapshot identity via WeakMap so an
   * incoming queued snapshot eagerly building missing skyline cells never thrashes the
   * committed snapshot's cache. */
  const buildingMetricsCache = new WeakMap<WorldData, { list: BuildingMetric[]; byId: Map<string, BuildingMetric> }>();
  const buildingMetricsEntryFor = (data: WorldData) => {
    let entry = buildingMetricsCache.get(data);
    if (!entry) {
      const list = data.buildings.map((building) => ({ building, centroid: ringCentroid(building.rings[0] ?? []) }));
      entry = { list, byId: new Map(list.map((metric) => [metric.building.id, metric])) };
      buildingMetricsCache.set(data, entry);
    }
    return entry;
  };
  const buildingMetricsFor = (data: WorldData): BuildingMetric[] => buildingMetricsEntryFor(data).list;
  const buildingMetricsByIdFor = (data: WorldData): Map<string, BuildingMetric> => buildingMetricsEntryFor(data).byId;

  /** How built-up each part of the snapshot is (groundTone.ts), once per snapshot. */
  let densityGrid: DensityGrid | null = null;
  let densityGridSource: WorldData | null = null;
  const densityGridFor = (data: WorldData): DensityGrid | null => {
    if (densityGridSource === data) return densityGrid;
    densityGridSource = data;
    densityGrid = buildDensityGrid(data.buildings);
    return densityGrid;
  };

  /** The snapshot's buildings by skyline cell, once per snapshot like the metrics. */
  const skylineCellsCache = new WeakMap<WorldData, Map<number, SkylineCell>>();

  const skylineCellsFor = (data: WorldData): Map<number, SkylineCell> => {
    let cells = skylineCellsCache.get(data);
    if (cells) return cells;
    cells = new Map<number, SkylineCell>();
    for (const metric of buildingMetricsFor(data)) {
      // A building housing a place is drawn by the place layer (game/places), as a shell
      // the player can walk into; drawn here too, its facades would stand round the shell.
      if (metric.building.place) continue;
      const { cx, cz } = skylineCellOf(metric.centroid.x, metric.centroid.z);
      const key = skylineCellKey(cx, cz);
      let cell = cells.get(key);
      if (!cell) {
        cell = { key, cx, cz, metrics: [], signature: '' };
        cells.set(key, cell);
      }
      cell.metrics.push(metric);
    }
    for (const cell of cells.values()) cell.signature = visibleFingerprint(cell.metrics.map((metric) => metric.building));
    skylineCellsCache.set(data, cells);
    return cells;
  };

  /** Per-snapshot cache of how each building looks, filled lazily by id as buildings
   * come into view — see BuildingLooks. Reset with the snapshot it describes. */
  const buildingLooksCache = new WeakMap<WorldData, BuildingLooks>();

  const buildingLooksFor = (data: WorldData): BuildingLooks => {
    let looks = buildingLooksCache.get(data);
    if (!looks) {
      looks = { wallColors: new Map(), roofs: new Map() };
      buildingLooksCache.set(data, looks);
    }
    return looks;
  };

  /** Ground elevation index buildings/roofs/facade walls are placed on — the same
   * `terrainClearanceFor` gate physics's `groundProfile` (nackaRuntime.tsx) samples for
   * `buildingColliderDescriptor`, so a building drawn on a landuse mound isn't sunk
   * relative to its own physics collider. Cached per (data, options) via WeakMap so
   * incoming queued snapshots and visibility rebuilds never recompute it. */
  const buildingTerrainCache = new WeakMap<WorldData, { options: RenderOptions; index: TerrainIndex }>();

  const buildingTerrainIndexFor = (data: WorldData): TerrainIndex => {
    const cached = buildingTerrainCache.get(data);
    if (cached && cached.options === options) return cached.index;
    const index = buildGroundIndex(options.parks, data, options.terrain);
    buildingTerrainCache.set(data, { options, index });
    return index;
  };

  /** Ground under a building, on the same profile buildingLayer.ts solves its physics
   * collider against (see nackaRuntime.tsx's groundProfile): every visual piece of it,
   * in either tier, is placed on this same baseY, so a building drawn on a landuse mound
   * isn't sunk relative to its own collider, which does sample the mound. */
  const baseYOf = (data: WorldData, building: WorldBuilding): number => footprintGroundOf(data, building).base;

  /** The ground at a footprint's centroid and the lowest under its corners (terrain.ts's
   * footprintGround), per building for as long as the ground index it was read from: the
   * near tier asks again on every visibility change, and on a hill it is a dozen ground
   * queries a building rather than one. */
  const footprintGroundsCache = new WeakMap<TerrainIndex, Map<string, { base: number; low: number }>>();
  const footprintGroundOf = (data: WorldData, building: WorldBuilding): { base: number; low: number } => {
    const index = buildingTerrainIndexFor(data);
    let grounds = footprintGroundsCache.get(index);
    if (!grounds) {
      grounds = new Map();
      footprintGroundsCache.set(index, grounds);
    }
    let ground = grounds.get(building.id);
    if (!ground) {
      const ring = building.rings[0] ?? [];
      const centroid = buildingMetricsByIdFor(data).get(building.id)?.centroid ?? ringCentroid(ring);
      // Without elevation the corners are not asked: a landuse mound under a building is
      // what the walls' own sink into the ground already covers.
      if (index.elevation) {
        ground = footprintGround(ring, centroid, index);
      } else {
        const base = terrainHeightAtIndexed(centroid, index);
        ground = { base, low: base };
      }
      grounds.set(building.id, ground);
    }
    return ground;
  };

  const wallColorOf = (data: WorldData, building: WorldBuilding): string => {
    const looks = buildingLooksFor(data);
    let color = looks.wallColors.get(building.id);
    if (color === undefined) {
      color = resolveBuildingWallColor(building);
      looks.wallColors.set(building.id, color);
    }
    return color;
  };

  const roofOf = (data: WorldData, building: WorldBuilding): BuildingRoof => {
    const looks = buildingLooksFor(data);
    let roof = looks.roofs.get(building.id);
    if (roof === undefined) {
      const plan = planRoof(building);
      const style = resolveRoofStyle(building, plan.shape);
      let pitched: PitchedRoofData | null = null;
      if (plan.rect && plan.shape !== 'flat') {
        const roofColor = new THREE.Color(style.color);
        pitched = buildPitchedRoofData({
          ring: building.rings[0],
          rect: plan.rect,
          shape: plan.shape,
          wallTop: building.height,
          roofColor,
          gableColor: gableTone(new THREE.Color(wallColorOf(data, building)), roofColor),
          ...(plan.spire ? { spire: true } : {}),
        });
      }
      roof = { shape: plan.shape, style, pitched };
      looks.roofs.set(building.id, roof);
    }
    return roof;
  };

  /**
   * Facade records by building id, or null for a building that has none (a degenerate
   * footprint), filled lazily as buildings come into facade range. A record is a function
   * of the building, the snapshot it is in and the ground under it, never of the camera,
   * yet every visibility rebuild — four a second while the camera turns — used to solve
   * every visible building's walls, windows, doors and doorsteps again from scratch; it
   * was the largest single cost of that rebuild. Keyed by the terrain index, which is
   * itself per snapshot and per render options, so a record's baseY never goes stale.
   */
  const facadeRecordCache = new WeakMap<TerrainIndex, Map<string, NackaFacadeBuilding | null>>();

  const facadeRecordsFor = (terrain: TerrainIndex): Map<string, NackaFacadeBuilding | null> => {
    let cache = facadeRecordCache.get(terrain);
    if (!cache) {
      cache = new Map();
      facadeRecordCache.set(terrain, cache);
    }
    return cache;
  };

  /**
   * The skyline's facade records, for the Matched look: a building's walls, grid, lit window
   * and shop as its facade lays them out, solved without the street round it (no doors,
   * doorsteps or party walls, which is what makes it a fifth of a full record's cost). A
   * building the near tier has a full record of takes that one instead (skylineRecordOf).
   * Per snapshot, like the full ones.
   */
  const skylineRecordCache = new WeakMap<TerrainIndex, Map<string, NackaFacadeBuilding | null>>();
  const skylineRecordsFor = (terrain: TerrainIndex): Map<string, NackaFacadeBuilding | null> => {
    let cache = skylineRecordCache.get(terrain);
    if (!cache) {
      cache = new Map();
      skylineRecordCache.set(terrain, cache);
    }
    return cache;
  };
  const skylineRecordOf = (data: WorldData, building: WorldBuilding): NackaFacadeBuilding | null => {
    const terrain = buildingTerrainIndexFor(data);
    const full = facadeRecordsFor(terrain).get(building.id);
    if (full) return full;
    const light = skylineRecordsFor(terrain);
    let record = light.get(building.id);
    if (record === undefined) {
      record = buildFacadeRecord(building);
      light.set(building.id, record);
    }
    return record;
  };
  /** Solves the skyline records `buildings` still lack until `deadline`; true once none are
   * left. A no-op for the Simple look, which has none. */
  const prepareSkylineRecords = (data: WorldData, buildings: readonly WorldBuilding[], deadline: number): boolean => {
    if (!effective.matchedSkyline) return true;
    const terrain = buildingTerrainIndexFor(data);
    const full = facadeRecordsFor(terrain);
    const light = skylineRecordsFor(terrain);
    for (const building of buildings) {
      if (full.has(building.id) || light.has(building.id)) continue;
      if (performance.now() >= deadline) return false;
      light.set(building.id, buildFacadeRecord(building));
    }
    return true;
  };

  /**
   * Which building each storefront fronts (storefrontFrontage.ts). A facade record puts
   * its shopfront where this says and a neon sign hangs on that shopfront, so both read
   * the one match, and like the records it belongs to the snapshot.
   */
  let storefrontMatch: StorefrontMatch | null = null;
  let storefrontMatchSource: WorldData | null = null;

  function* storefrontMatchFor(data: WorldData): Generator<void, StorefrontMatch, void> {
    if (storefrontMatchSource === data && storefrontMatch) return storefrontMatch;
    const match = yield* matchStorefrontsJob(data.objects, data.buildings);
    storefrontMatchSource = data;
    storefrontMatch = match;
    return match;
  }

  /**
   * The carriageways beside the snapshot's buildings (carriagewayIndex.ts), which keep a
   * doorstep off the street. Per snapshot like the records that read it, and built by a
   * job of its own so the walk over every road in the snapshot is sliced rather than
   * landing inside the first facade record's slice.
   */
  let carriageways: CarriagewayIndex | null = null;
  let carriagewaysSource: WorldData | null = null;

  function* carriagewaysFor(data: WorldData): Generator<void, CarriagewayIndex, void> {
    if (carriagewaysSource === data && carriageways) return carriageways;
    const index = yield* buildCarriagewayIndexJob(data.roads, data.buildings);
    carriagewaysSource = data;
    carriageways = index;
    return index;
  }

  /**
   * What there is to walk on in the snapshot (walkableIndex.ts), which picks the wall a
   * guessed door goes in. Per snapshot and over all of its roads, not the build's: the
   * street build grows the pavement to a door before the facade that draws it is built,
   * and the two must agree on where it is, whichever builds of the snapshot ask.
   */
  let walkables: WalkableIndex | null = null;
  let walkablesSource: WorldData | null = null;
  let walkablesProfiles: ReadonlyMap<string, RoadElevationProfile> | null = null;

  function* walkablesFor(
    data: WorldData,
    profiles?: ReadonlyMap<string, RoadElevationProfile>,
  ): Generator<void, WalkableIndex, void> {
    const activeProfiles = profiles && profiles.size > 0 ? profiles : null;
    if (walkablesSource === data && walkables && walkablesProfiles === activeProfiles) return walkables;
    const density = densityGridFor(data);
    const index = yield* buildWalkableIndexJob(data.roads, data.buildings, data.water, (road, point) => (
      density && takesPavement(road) && densityAt(density, point.x, point.z) >= PAVEMENT_MIN_DENSITY
        ? pavementWidthFor(road)
        : 0), activeProfiles ?? undefined);
    walkablesSource = data;
    walkablesProfiles = activeProfiles;
    walkables = index;
    return index;
  }

  /**
   * The paving and paths grown to the buildings within `focus` (doorPaving.ts), from this
   * build's surface ways. Frontages whatever the detail; door walks and footpaths only
   * where facades draw the doors, chosen as their facade records will choose them
   * (resolveBuildingDoors), so the walk leads to the door that is drawn. A footpath is
   * paved where repavePaths would pave a mapped one.
   */
  const resolvedDoorCache = new WeakMap<TerrainIndex, Map<string, ReturnType<typeof resolveBuildingDoors>>>();
  const resolvedDoorsFor = (
    data: WorldData,
    building: WorldBuilding,
    shops: StorefrontMatch,
    walks: WalkableIndex,
  ) => {
    const terrain = buildingTerrainIndexFor(data);
    let cache = resolvedDoorCache.get(terrain);
    if (!cache) {
      cache = new Map();
      resolvedDoorCache.set(terrain, cache);
    }
    let doors = cache.get(building.id);
    if (!doors) {
      doors = resolveBuildingDoors(building, {
        buildings: data.buildings,
        storefronts: shops.byBuilding.get(building.id),
        walkables: walks,
        ...facadeGroundFor(data, building),
      });
      cache.set(building.id, doors);
    }
    return doors;
  };

  function* doorPavingFor(
    data: WorldData,
    ways: readonly SurfaceWay[],
    focus: { x: number; z: number; radius: number },
    profiles?: ReadonlyMap<string, RoadElevationProfile>,
  ): Generator<void, SurfaceWay[], void> {
    if (!data.buildings.length) return [];
    const paving = yield* buildPavingGridJob(ways);
    const shops = options.facades ? yield* storefrontMatchFor(data) : null;
    const walks = options.facades ? yield* walkablesFor(data, profiles) : null;
    const near = data.buildings.filter((building) => (building.rings[0]?.length ?? 0) >= 3
      && anyPointWithinDrawDistance(building.rings[0], focus.x, focus.z, focus.radius));
    const places = new Map((data.places ?? []).map((place) => [place.id, place]));
    yield;
    // Doors are resolved as the job reaches each building, inside its slices.
    const paved = (function* (): Generator<PavedBuilding, void, void> {
      for (const building of near) {
        // A place's door is its own (placeLayout.ts), not one its facades would have had.
        const place = building.place ? places.get(building.place) : undefined;
        if (place) {
          const doorway = placeDoorway(place);
          yield {
            ring: building.rings[0],
            doors: [{
              x: doorway.point.x, z: doorway.point.z, outwardX: doorway.outward.x, outwardZ: doorway.outward.z,
              wallStart: doorway.wallStart, wallEnd: doorway.wallEnd,
            }],
          };
          continue;
        }
        yield {
          ring: building.rings[0],
          doors: shops && walks ? resolvedDoorsFor(data, building, shops, walks) : [],
        };
      }
    })();
    const density = densityGridFor(data);
    return yield* doorPavingJob(paved, {
      paving,
      clear: (ax, az, bx, bz, inside) => !lineBlocked(ax, az, bx, bz, data.buildings, data.water, inside),
      pavedAt: (x, z) => !!density && densityAt(density, x, z) >= PAVED_PATH_MIN_DENSITY,
    });
  }

  /**
   * The ground a building's facade is solved on: its base on the same ground as every other
   * piece of the building (see baseYFor in buildBuildingsInto), so a facade stands where
   * its collider does, and, where the snapshot has real elevation or landuse relief, the
   * slope its walls, doors and doorsteps meet. The facade record and the street build's
   * door paths ask it alike, so a path is laid to the door that is drawn.
   */
  const facadeGroundFor = (data: WorldData, building: WorldBuilding): { baseY: number; groundAt?: (x: number, z: number) => number } => {
    const terrain = buildingTerrainIndexFor(data);
    const centroid = buildingMetricsByIdFor(data).get(building.id)?.centroid ?? ringCentroid(building.rings[0] ?? []);
    const baseY = terrainHeightAtIndexed(centroid, terrain);
    // Without elevation or raised landuse relief the ground is flat at baseY.
    const hasRelief = options.terrain.enabled && data.parks.length > 0;
    return terrain.elevation || hasRelief
      ? { baseY, groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrain) }
      : { baseY };
  };

  /**
   * A building's facade record, solved the first time it is asked for and cached for
   * the snapshot. The buildings layer asks for the buildings in facade range; the neon
   * signs ask for every building with a shop in it, so a sign hangs on the fascia the
   * facade will draw when the player comes near.
   */
  const facadeRecordFor = (
    data: WorldData,
    building: WorldBuilding,
    shops: StorefrontMatch,
    streets: CarriagewayIndex,
    walks: WalkableIndex,
  ): NackaFacadeBuilding | null => {
    const terrain = buildingTerrainIndexFor(data);
    const cache = facadeRecordsFor(terrain);
    let facade = cache.get(building.id);
    if (facade !== undefined) return facade;
    // Doorsteps are tested against every building in the snapshot, not only the ones in
    // view: against the visible set alone, a step refused for running into a neighbour
    // came back the moment that neighbour turned out of the frustum.
    facade = buildFacadeRecord(building, {
      buildings: data.buildings,
      water: data.water,
      ...facadeGroundFor(data, building),
      storefronts: shops.byBuilding.get(building.id),
      carriageways: streets,
      walkables: walks,
    });
    const record = buildingRecord(building, data.source);
    facade?.walls.forEach((wall, wallIndex) => {
      wall.inspection = {
        ...record,
        properties: { ...record.properties, wallIndex },
      };
    });
    cache.set(building.id, facade);
    return facade;
  };

  /** Re-applies the cached lighting to every custom material currently alive. Called
   * after any rebuild, since a rebuild can mint materials that never saw the last
   * setSceneLighting call. */
  const refreshSceneLighting = () => {
    // Where the lamps stand belongs to the committed build rather than to the hour, so it
    // is re-pointed whether or not any lighting has been set yet: the facade materials
    // outlive every build and would otherwise keep reading a map that build disposed.
    for (const material of facadeMaterials.values()) applyLampLight(material.uniforms, lampLight);
    for (const material of roadMaterials.values()) applyLampLight(material.uniforms, lampLight);
    for (const material of skylineMaterials) applyLampLight(material.uniforms, lampLight);
    applyLampLight(lampPoolUniforms, lampLight);
    if (!sceneLighting) return;
    for (const material of facadeMaterials.values()) applySceneLighting(material, sceneLighting);
    for (const material of roadMaterials.values()) applySceneLighting(material, sceneLighting);
    for (const material of skylineMaterials) applySceneLighting(material, sceneLighting);
    setLampPoolNight(lampPoolUniforms, sceneLighting.nightFactor);
    // Water reflects the sky the dome is drawing, so it has to change when the sky does.
    for (const material of waterMaterials) setWaterSky(material, sceneLighting);
    // The lamps are baked, not simulated: what "switching them on" means is repainting
    // one material from the same night factor everything else is shaded by.
    streetLights?.setNight(sceneLighting.nightFactor);
    trafficLights?.setNight(sceneLighting.nightFactor);
    pedestrianSignals?.setNight(sceneLighting.nightFactor);
    busStops?.setNight(sceneLighting.nightFactor);
    noSigns?.update(sceneLighting.nightFactor);
    lightShadows?.setNight(sceneLighting.nightFactor);
  };

  /** Pushes the current clock into whatever animates itself. Safe to call every frame
   * and safe to call with nothing built: both batches no-op when empty. */
  const refreshAnimation = () => {
    trafficLights?.update(animationTime);
    pedestrianSignals?.update(animationTime);
    neonSigns?.update(animationTime, sceneLighting?.nightFactor ?? 0);
    setWindTime(animationTime);
    // One uniform write per material, and there is one pair of them for the whole build.
    for (const material of waterMaterials) setWaterAnimationTime(material, animationTime);
  };

  const disposeMeshesIn = (object: THREE.Object3D) => {
    object.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      // An InstancedMesh owns GPU buffers for its matrices and colours on top of its
      // geometry and material. Rebuilds are frequent enough now (every stream, every
      // visibility change) that leaking those adds up.
      if (child instanceof THREE.InstancedMesh) child.dispose();
      child.geometry.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((material) => {
        if (!sharedMaterials.has(material)) material.dispose();
      });
    });
  };

  /** Drops the current root and everything under it. Deliberately does *not* touch
   * facadeMaterials: those are keyed by facade profile, not by building, so they stay
   * valid across any rebuild, and disposing them here forced a full recompile of every
   * facade shader on each streamed world — one of the two things that made streaming
   * freeze the game. Only the final dispose() below clears them. */
  const disposeRoot = () => {
    facadeRenderer.dispose();
    disposeMeshesIn(root);
    root.removeFromParent();
    // These live in the surfaces layer that just went away. A rebuild reassigns them a
    // moment later; anything else must not be left holding meshes off the scene graph.
    trafficLights = null;
    pedestrianSignals = null;
    // Nor stood on: a flight no longer drawn is no longer there.
    stairs = null;
    props = [];
    neonSigns = null;
    noSigns = null;
    lightShadows = null;
    signBoards = new Set();
    streetLights = null;
    busStops = null;
    // Disposed along with the meshes that held them; keeping the references would leave
    // refreshAnimation writing into materials that no longer exist on any mesh.
    waterMaterials = [];
    // Baked for the root that just went away. The never-disposed facade materials still
    // point at it until the next refreshSceneLighting re-points them, which a commit does
    // before anything renders.
    lampLight?.texture.dispose();
    lampLight = null;
  };

  /**
   * disposeRoot for a world swapped in under the street layer on screen: that layer, and
   * everything the world holds of it (what animates, lights, collides and is stood on), is
   * taken off the root first and handed back, to go on the new root until the new world's
   * own street layer replaces it. Null when there is none.
   */
  const disposeRootKeepingStreet = (): THREE.Object3D | null => {
    const street = root.children.find((child) => child.name === STREET_LAYER) ?? null;
    street?.removeFromParent();
    facadeRenderer.dispose();
    disposeMeshesIn(root);
    root.removeFromParent();
    waterMaterials = [];
    return street;
  };

  const clear = () => {
    disposeRoot();
    for (const material of facadeMaterials.values()) material.dispose();
    facadeMaterials.clear();
    for (const material of roofMaterials.values()) material.dispose();
    roofMaterials.clear();
    plinthMaterial.dispose();
    for (const material of Object.values(rooftopMaterials)) material.dispose();
  };

  /** Tears down just the buildings layer and the facade renderer — leaves
   * ground/parks/water/roads/street-furniture untouched, so re-evaluating building
   * visibility (frustum pan, or a render-budget change) never pays for rebuilding
   * the much cheaper-to-leave-alone surfaces layer. */
  const disposeBuildingsLayer = () => {
    facadeRenderer.dispose();
    const existing = root.getObjectByName(BUILDINGS_LAYER);
    if (!existing) return;
    disposeMeshesIn(existing);
    existing.removeFromParent();
  };

  /** Tears down the street layer and its baked light, and leaves everything else. The
   * references to its batches are reassigned by the adoptStreet that follows. */
  const disposeStreetLayer = () => {
    const existing = root.children.find((child) => child.name === STREET_LAYER);
    if (existing) {
      disposeMeshesIn(existing);
      existing.removeFromParent();
    }
    lampLight?.texture.dispose();
    lampLight = null;
  };

  /** Turns off every active light channel owned by `propId` on the committed street layer. */
  const applyExtinguishToLive = (propId: string) => {
    const lampIndex = lampIndexById.get(propId);
    if (lampIndex !== undefined) {
      streetLights?.setLit(lampIndex, false);
      if (streetLamps.some((lamp) => lamp.id === propId)) {
        streetLamps = streetLamps.filter((lamp) => lamp.id !== propId);
      }
      lampLight?.extinguish(propId);
      lightShadows?.setDisabled(propId);
    }
    const boardIndex = boardIndexById.get(propId);
    if (boardIndex !== undefined) {
      noSigns?.setLit(boardIndex, false);
      if (streetBoards.some((board) => board.id === propId)) {
        streetBoards = streetBoards.filter((board) => board.id !== propId);
      }
      lampLight?.extinguish(propId);
      lightShadows?.setDisabled(propId);
    }
    const signalIndex = signalIndexById.get(propId);
    if (signalIndex !== undefined) {
      trafficLights?.setLit(signalIndex, false);
    }
    const pedSignalIndex = pedSignalIndexById.get(propId);
    if (pedSignalIndex !== undefined) {
      pedestrianSignals?.setLit(pedSignalIndex, false);
    }
  };

  /** Makes `street` the live street layer: what animates, lights, collides and is stood on. */
  const adoptStreet = (street: StreetBuild) => {
    trafficLights = street.trafficLights;
    pedestrianSignals = street.pedestrianSignals;
    neonSigns = street.neonSigns;
    noSigns = street.noSigns;
    lightShadows = street.lightShadows;
    lightShadows?.setCaster(shadowCaster);
    if (sceneLighting) lightShadows?.setNight(sceneLighting.nightFactor);
    signBoards = street.signBoards;
    streetLights = street.streetLights;
    busStops = street.busStops;
    props = street.props;
    treeCrowns = street.treeCrowns;
    pavements = street.pavements;
    streetLamps = street.lamps;
    streetBoards = street.boards;
    lampIndexById = street.lampIndexById;
    boardIndexById = street.boardIndexById;
    signalIndexById = street.signalIndexById;
    pedSignalIndexById = street.pedSignalIndexById;
    lampLight = street.lampLight;
    // Replay anything knocked over while this street build was staged in the background.
    for (const id of brokenLightIds) applyExtinguishToLive(id);
    builtCounts = { ...builtCounts, objects: street.objects };
    streetFrom = street.from;
    streetAt = street.anchor;
  };

  /**
   * Whether a sign that came or went between two street layers hangs on a building the
   * committed buildings layer draws in full. Only those letter their shop bands, and they
   * were lettered round the old signs; one in the skyline has no band to letter.
   */
  const boardsChangedNearby = (before: ReadonlySet<string>, after: ReadonlySet<string>): boolean => {
    if (!currentData || !nearCells.size) return false;
    const byId = buildingMetricsByIdFor(currentData);
    const drawnInFull = (key: string) => {
      const metric = byId.get(key.slice(0, key.lastIndexOf(':')));
      if (!metric) return false;
      const { cx, cz } = skylineCellOf(metric.centroid.x, metric.centroid.z);
      return nearCells.has(skylineCellKey(cx, cz));
    };
    for (const key of before) if (!after.has(key) && drawnInFull(key)) return true;
    for (const key of after) if (!before.has(key) && drawnInFull(key)) return true;
    return false;
  };

  /**
   * Walls come from exactly one of two sources per building — the detailed facade
   * renderer, or a plain extruded box fallback — never both, so the two
   * representations don't double-draw and z-fight. Facades don't depend on the box
   * fallback being enabled: `buildings` (the box style toggle) and `facades` are
   * independent, so turning the box off while facades stay on still renders full
   * detailed facades, not nothing. The box still covers any single building whose
   * facade record fails to resolve (a degenerate footprint, say) even while the box
   * toggle itself is off, so no building is ever left with a floating roof and no
   * walls beneath it — that guarantee is a data-integrity fallback, not a style
   * choice, so it isn't gated by the box toggle. Roofs are drawn either way, since
   * neither wall representation caps its own top.
   */
  /** Quality tier bounds how many facade wall instances actually get GPU time; the
   * render budget then pulls further inward from that under sustained frame drops
   * (never past it — scale 1 reproduces the tier's own cap exactly). */
  const createBuildingsRenderer = (layer: THREE.Group, detailX = anchorX, detailZ = anchorZ): NackaFacadeRenderer =>
    createFacadeRenderer(layer, {
      maxInstances: effective.facadeInstances,
      materials: facadeMaterials,
      secondaryDetails: effective.secondaryDetails,
      detailCastShadow: effective.shadowTier !== 'performance',
      detailAnchor: { x: detailX, z: detailZ, radius: FACADE_DETAIL_RADIUS },
      lodFade,
      celShaded: effective.celShaded,
    });

  function* buildBuildingsInto(
    layer: THREE.Group,
    renderer: NackaFacadeRenderer,
    visibleBuildings: WorldBuilding[],
    boards: ReadonlySet<string>,
    profiles: ReadonlyMap<string, RoadElevationProfile> = roadElevationProfiles,
    nearBounds?: { x: number; z: number; radius: number },
  ): BuildJob {
    if (!currentData) return;
    const data = currentData;

    const group = (name: string) => {
      const child = new THREE.Group();
      child.name = `world:${name}`;
      layer.add(child);
      return child;
    };

    const useFacades = options.facades;
    const terrainIndex = buildingTerrainIndexFor(data);
    const baseYFor = (building: WorldBuilding): number => baseYOf(data, building);
    const roofFor = (building: WorldBuilding): BuildingRoof => roofOf(data, building);
    const cachedFacades = facadeRecordsFor(terrainIndex);
    const shops = useFacades ? yield* storefrontMatchFor(data) : null;
    const streets = useFacades ? yield* carriagewaysFor(data) : null;
    const walks = useFacades ? yield* walkablesFor(data, profiles) : null;
    const facadeFor = (building: WorldBuilding): NackaFacadeBuilding | null =>
      (shops && streets && walks ? facadeRecordFor(data, building, shops, streets, walks) : null);
    const facadeRecords = useFacades ? new Map<string, NackaFacadeBuilding | null>() : null;
    if (facadeRecords) {
      let wallBudget = effective.facadeInstances;
      let solved = 0;
      const facadeCutoffSq = nearBounds && skylineShown() ? (nearBounds.radius + 2) ** 2 : Infinity;
      for (let index = 0; index < visibleBuildings.length; index += 1) {
        const building = visibleBuildings[index];
        // Elevated parts (skybridges, overhangs) render via the near-skyline path so
        // their walls start cleanly at baseY + minHeight with an underside soffit cap
        // rather than drawing WALL_BASE_SINK below their floor.
        if ((building.minHeight ?? 0) > 0) continue;
        // 128m cells extend well past nearLodRadius; buildings wholly outside radius + 2m
        // are 100% discarded by lodFade and rendered by the edge skyline cell instead, so
        // skipping them preserves Performance's 900-wall facade cap for visible buildings.
        if (nearBounds && Number.isFinite(facadeCutoffSq)) {
          const ring = building.rings[0];
          if (ring && ring.length > 0) {
            const bounds = ringBounds(ring);
            const dx = Math.max(bounds.minX - nearBounds.x, 0, nearBounds.x - bounds.maxX);
            const dz = Math.max(bounds.minZ - nearBounds.z, 0, nearBounds.z - bounds.maxZ);
            if (dx * dx + dz * dz > facadeCutoffSq) continue;
          }
        }
        const fresh = !cachedFacades.has(building.id);
        const facade = facadeFor(building);
        if (facade && facade.walls.length > wallBudget) break;
        wallBudget -= facade?.walls.length ?? 0;
        facadeRecords.set(building.id, facade);
        if (fresh && ++solved % FACADE_RECORD_CHUNK === 0) yield;
      }
    }
    const anyWalls = options.buildings || useFacades;
    const anyBoxFallback = anyWalls
      && (!useFacades || visibleBuildings.some((building) => !facadeRecords?.get(building.id)));
    const buildingsGroup = anyBoxFallback ? group('buildings') : null;
    const roofs = anyWalls ? group('roofs') : null;
    /** The near buildings with no facade record (past the facade cap, elevated parts, or a
     * footprint no facade solves), drawn as the skyline draws them, in one mesh. */
    const fallbacks: WorldBuilding[] = [];
    const roofBuckets = new Map<string, {
      material: THREE.MeshStandardMaterial;
      geometries: THREE.BufferGeometry[];
      records: WorldInspectionRecord[];
    }>();
    const rooftopInputs: RooftopBuildingInput[] = [];
    if (anyWalls) {
      for (let index = 0; index < visibleBuildings.length; index += 1) {
        const building = visibleBuildings[index];
        if (index % BUILDING_MESH_CHUNK === BUILDING_MESH_CHUNK - 1) yield;
        const needsBoxFallback = !useFacades || !facadeRecords?.get(building.id);
        const baseY = baseYFor(building);

        if (buildingsGroup && needsBoxFallback) fallbacks.push(building);

        const { shape: roofShape, style: roofStyle, pitched } = roofFor(building);
        const roofGeo = pitched
          ? pitchedRoofGeometryAt(pitched, baseY)
          : areaGeometry(building.rings[0] ?? [], baseY + building.height + roofStyle.capLift);
        const faceCount = Math.floor((roofGeo.index ? roofGeo.index.count : roofGeo.getAttribute('position').count) / 3);
        if (faceCount === 0) {
          roofGeo.dispose();
        } else {
          const { key, material } = roofMaterialEntryFor(!!pitched, roofStyle);
          const record: WorldInspectionRecord = {
            ...buildingRecord(building, data.source),
            category: 'roof',
            title: `Roof ${building.id}`,
            properties: {
              ...buildingRecord(building, data.source).properties,
              roofStyle: building.appearance?.roofShape
                ?? String(building.properties['roof:shape'] ?? 'unknown'),
              roofShape,
            },
          };
          let bucket = roofBuckets.get(key);
          if (!bucket) {
            bucket = { material, geometries: [], records: [] };
            roofBuckets.set(key, bucket);
          }
          bucket.geometries.push(roofGeo);
          for (let face = 0; face < faceCount; face += 1) bucket.records.push(record);
        }

        if (effective.secondaryDetails) {
          rooftopInputs.push({
            building,
            baseY,
            roofShape,
            roofRise: pitched?.rise ?? 0,
            capLift: roofStyle.capLift,
          });
        }
      }
      if (roofs && roofBuckets.size > 0) {
        for (const [key, bucket] of roofBuckets) {
          const merged = bucket.geometries.length === 1
            ? bucket.geometries[0]
            : yield* mergeGeometriesJob(bucket.geometries);
          if (bucket.geometries.length > 1) {
            for (const geo of bucket.geometries) geo.dispose();
          }
          if (!merged) continue;
          const mesh = new THREE.Mesh(merged, bucket.material);
          mesh.name = `world:roof:${key}`;
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.userData[INSPECTION_USER_DATA_KEY] = bucket.records;
          roofs.add(mesh);
          yield;
        }
      }
      if (effective.secondaryDetails && rooftopInputs.length > 0) {
        yield;
        const details = collectRooftopDetails(rooftopInputs, {
          x: anchorX,
          z: anchorZ,
          radius: FACADE_DETAIL_RADIUS,
        });
        const detailCastShadow = effective.shadowTier !== 'performance';
        if (
          details.chimneys.length
          || details.hvac.length
          || details.skylights.length
          || details.finials.length
        ) {
          const rooftopGroup = group('rooftop');
          if (details.chimneys.length) {
            rooftopGroup.add(createRooftopDetailMesh(
              'world:rooftop:chimneys',
              new THREE.BoxGeometry(1, 1, 1),
              rooftopMaterials.chimney,
              details.chimneys,
              detailCastShadow,
            ));
          }
          if (details.hvac.length) {
            rooftopGroup.add(createRooftopDetailMesh(
              'world:rooftop:hvac',
              new THREE.BoxGeometry(1, 1, 1),
              rooftopMaterials.hvac,
              details.hvac,
              detailCastShadow,
            ));
          }
          if (details.skylights.length) {
            rooftopGroup.add(createRooftopDetailMesh(
              'world:rooftop:skylights',
              new THREE.BoxGeometry(1, 1, 1),
              rooftopMaterials.skylight,
              details.skylights,
              false,
            ));
          }
          if (details.finials.length) {
            rooftopGroup.add(createRooftopDetailMesh(
              'world:rooftop:finials',
              new THREE.ConeGeometry(0.14, 1, 5).translate(0, 0.5, 0),
              rooftopMaterials.finial,
              details.finials,
              detailCastShadow,
            ));
          }
        }
      }
    }
    if (buildingsGroup && fallbacks.length) {
      // The skyline's look rather than a blank box: a building past the facade cap is the
      // same building as it is past the near tier, with its windows. Its records first, a
      // slice at a time.
      while (!prepareSkylineRecords(data, fallbacks, performance.now() + SKYLINE_RECORD_SLICE_MS)) yield;
      const faces: number[] = [];
      const geometry = buildSkylineGeometry(fallbacks.map((building) => skylineBuildingFor(data, building)), { faceBuildings: faces, roofs: false });
      if (geometry) {
        const mesh = new THREE.Mesh(geometry, nearSkylineMaterial);
        mesh.name = 'world:buildings:fallback';
        mesh.castShadow = true;
        mesh.receiveShadow = false;
        const records = fallbacks.map((building) => buildingRecord(building, data.source));
        mesh.userData[INSPECTION_USER_DATA_KEY] = faces.map((index) => records[index]);
        buildingsGroup.add(mesh);
      }
    }
    if (anyWalls && terrainIndex.elevation) {
      yield;
      const plinths = buildPlinthGeometry(visibleBuildings
        .filter((building) => !(building.minHeight && building.minHeight > 0))
        .map((building) => {
          const facade = facadeRecords?.get(building.id);
          const doors: PlinthDoorCutout[] = [];
          if (facade) {
            for (const wall of facade.walls) {
              if (!wall.door) continue;
              const wallBase = wall.centerY - wall.height / 2;
              const alongX = Math.cos(wall.yaw);
              const alongZ = Math.sin(wall.yaw);
              const offset = wall.door.centerX - wall.width / 2;
              const halfW = wall.door.width * 0.5;
              const cx = wall.centerX + alongX * offset;
              const cz = wall.centerZ + alongZ * offset;
              doors.push({
                startX: cx - alongX * halfW,
                startZ: cz - alongZ * halfW,
                endX: cx + alongX * halfW,
                endZ: cz + alongZ * halfW,
                bottom: wallBase + wall.door.bottom,
              });
            }
          }
          return {
            ring: building.rings[0] ?? [],
            ...footprintGroundOf(data, building),
            ...(doors.length ? { doors } : {}),
          };
        }));
      if (plinths) {
        const mesh = new THREE.Mesh(plinths, plinthMaterial);
        mesh.name = 'world:building-plinths';
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group('plinths').add(mesh);
      }
    }
    if (useFacades) {
      yield;
      const facades = visibleBuildings
        .map((building) => facadeRecords?.get(building.id))
        .filter((value): value is NackaFacadeBuilding => value != null);
      // Sliced: the renderer is a fresh one on a staged layer, so its half-filled batches
      // are never drawn.
      yield* renderer.replaceJob(facades, boards);
    }
  }

  /**
   * The near tier around the anchor: whole skyline cells, nearest first, while the
   * buildings in them fit under MAX_VISIBLE_BUILDINGS (a cell that does not fit stays
   * skyline, rather than losing the buildings the cap cut from it). The buildings come
   * back nearest-first, which is the order the facade cap is spent in.
   */
  const computeNearTier = (): NearTier => {
    const cells = new Set<number>();
    const x = anchorX;
    const z = anchorZ;
    let radius = effective.nearBuildingDistance;
    if (!currentData || !(options.buildings || options.facades)) return { cells, key: '', buildings: [], x, z, radius };
    const enterSq = effective.nearBuildingDistance ** 2;
    // Cap hysteresis to a quarter of the near distance so a reduced render budget
    // (which pulls nearBuildingDistance down to 75%) can actually release outer cells.
    const releaseMargin = Math.min(NEAR_RELEASE_MARGIN, Math.round(effective.nearBuildingDistance * 0.25));
    const keepSq = (effective.nearBuildingDistance + releaseMargin) ** 2;
    const candidates: Array<{ cell: SkylineCell; distanceSq: number }> = [];
    for (const cell of skylineCellsFor(currentData).values()) {
      const distanceSq = skylineCellDistanceSq(cell.cx, cell.cz, anchorX, anchorZ);
      if (distanceSq <= enterSq || (nearCells.has(cell.key) && distanceSq <= keepSq)) {
        candidates.push({ cell, distanceSq });
      }
    }
    candidates.sort((a, b) => a.distanceSq - b.distanceSq);
    const chosen: Array<{ building: WorldBuilding; distanceSq: number }> = [];
    let truncatedDistanceSq: number | null = null;
    for (const { cell, distanceSq } of candidates) {
      if (chosen.length + cell.metrics.length > MAX_VISIBLE_BUILDINGS) {
        truncatedDistanceSq = distanceSq;
        break;
      }
      cells.add(cell.key);
      for (const { building, centroid } of cell.metrics) {
        const dx = centroid.x - anchorX;
        const dz = centroid.z - anchorZ;
        chosen.push({ building, distanceSq: dx * dx + dz * dz });
      }
    }
    if (truncatedDistanceSq !== null) {
      // Pull the fade radius inside the first omitted cell so the near tier dissolves
      // cleanly into that cell's skyline instead of leaving a hard cut at its edge.
      radius = Math.min(radius, Math.max(LOD_FADE_BAND, Math.floor(Math.sqrt(truncatedDistanceSq))));
    }
    chosen.sort((a, b) => a.distanceSq - b.distanceSq);
    return {
      cells,
      key: [...cells].sort((a, b) => a - b).join(','),
      buildings: chosen.map(({ building }) => building),
      x,
      z,
      radius,
    };
  };

  const skylineShown = () => options.buildings || options.facades;

  /** How many ground-level buildings in `cell` already have a full context-aware near
   * facade record cached (doors, party walls, storefronts, ground slopes). */
  const cellFullContextCount = (data: WorldData, cell: SkylineCell): number => {
    const cache = facadeRecordsFor(buildingTerrainIndexFor(data));
    let count = 0;
    for (const { building } of cell.metrics) {
      if ((building.minHeight ?? 0) > 0) continue;
      if (cache.get(building.id)) count += 1;
    }
    return count;
  };

  /** A building as the skyline draws it: reusing its solved context-aware facade record
   * on edge cells (and whenever cached under Matched), its standalone facade record under
   * Matched, or the fast shared-base-grid Simple walls (simpleSkylineWalls) on distant
   * cells so every tier agrees on window layout and winding. */
  const skylineBuildingFor = (
    data: WorldData,
    building: WorldBuilding,
    preferFullContext = false,
  ): SkylineBuilding => {
    const roof = roofOf(data, building);
    let walls: SkylineWall[] | undefined;
    let litColor: THREE.Color | undefined;
    if (!(building.minHeight && building.minHeight > 0)) {
      const full = facadeRecordsFor(buildingTerrainIndexFor(data)).get(building.id);
      if (full && (preferFullContext || effective.matchedSkyline)) {
        walls = skylineWallsOf(full);
        if (full.walls[0]?.profile.windowColor) litColor = new THREE.Color(full.walls[0].profile.windowColor);
      } else if (effective.matchedSkyline) {
        const record = skylineRecordOf(data, building);
        if (record) {
          walls = skylineWallsOf(record);
          if (record.walls[0]?.profile.windowColor) litColor = new THREE.Color(record.walls[0].profile.windowColor);
        }
      } else {
        const simple = simpleSkylineWalls(building);
        if (simple) {
          walls = simple.walls;
          litColor = simple.litColor;
        }
      }
    }
    return {
      ring: building.rings[0] ?? [],
      baseY: baseYOf(data, building),
      footing: footprintGroundOf(data, building).low,
      height: building.height,
      ...(building.minHeight && building.minHeight > 0 ? { minHeight: building.minHeight } : {}),
      wallColor: new THREE.Color(wallColorOf(data, building)),
      roofColor: new THREE.Color(roof.style.color),
      capLift: roof.style.capLift,
      pitched: roof.pitched,
      id: building.id,
      ...(walls ? { walls } : {}),
      ...(litColor ? { litColor } : {}),
    };
  };

  /** Farthest any point of a cell is from (x, z). */
  const skylineCellFarthest = (cx: number, cz: number, x: number, z: number): number => {
    const dx = Math.max(Math.abs(cx * SKYLINE_CELL_METERS - x), Math.abs((cx + 1) * SKYLINE_CELL_METERS - x));
    const dz = Math.max(Math.abs(cz * SKYLINE_CELL_METERS - z), Math.abs((cz + 1) * SKYLINE_CELL_METERS - z));
    return Math.hypot(dx, dz);
  };

  /** Whether a near cell reaches past the inside of the fade's band: its skyline is drawn
   * there, dissolving in, so it has to be built before the fade can start. */
  const nearCellOnEdge = (cx: number, cz: number, x: number, z: number, radius: number): boolean =>
    skylineCellFarthest(cx, cz, x, z) > radius - LOD_FADE_BAND;

  /**
   * Whether the near tier on screen can dissolve into the skyline: there is one, and every
   * cell of it reaching into the band has its skyline built. Until then each near cell's
   * skyline stays hidden and the near tier is drawn whole, as it was before the fade.
   */
  const lodFadeReady = (): boolean => {
    if (!nearCells.size || !currentData || !skylineShown()) return false;
    const cells = skylineCellsFor(currentData);
    for (const key of nearCells) {
      const cell = cells.get(key);
      if (!cell || !nearCellOnEdge(cell.cx, cell.cz, nearLodX, nearLodZ, nearLodRadius)) continue;
      if (!skylineMeshes.has(key)) return false;
    }
    return true;
  };

  const disposeSkylineEntry = (key: number) => {
    const entry = skylineMeshes.get(key);
    if (!entry) return;
    if (entry.mesh) {
      skylineGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    }
    skylineMeshes.delete(key);
  };

  const skylineStale = (cell: SkylineCell, data?: WorldData, requireContext = false) => {
    const entry = skylineMeshes.get(cell.key);
    if (!entry || entry.signature !== cell.signature || entry.epoch !== skylineEpoch) return true;
    // An edge cell originally built ahead of the player lacked near context (doors, party
    // walls, mapped storefronts, ground slopes); rebuild once near records are solved.
    if (requireContext && data && entry.contextCount < cellFullContextCount(data, cell)) return true;
    return false;
  };

  /** Builds (or rebuilds) one cell's skyline mesh. The one it replaces, if any, stays on
   * screen until this moment, so a new snapshot never blanks a cell while it is redone. */
  const buildSkylineCell = (data: WorldData, cell: SkylineCell, isEdge = false) => {
    const preferFull = isEdge || nearCells.has(cell.key);
    const faces: number[] = [];
    const geometry = buildSkylineGeometry(
      cell.metrics.map((metric) => skylineBuildingFor(data, metric.building, preferFull)),
      { faceBuildings: faces },
    );
    const contextCount = preferFull || effective.matchedSkyline ? cellFullContextCount(data, cell) : 0;
    disposeSkylineEntry(cell.key);
    let mesh: THREE.Mesh | null = null;
    if (geometry) {
      mesh = new THREE.Mesh(geometry, skylineMaterial);
      mesh.name = `world:skyline:${cell.cx}:${cell.cz}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.matrixAutoUpdate = false;
      mesh.visible = !nearCells.has(cell.key);
      // Its records are the skyline's own or the near tier's (skylineRecordOf): none of the
      // street's, so the inspector answers for each building as it does for a box.
      const records = cell.metrics.map(({ building }) => buildingRecord(building, data.source));
      mesh.userData[INSPECTION_USER_DATA_KEY] = faces.map((index) => records[index]);
      // One program for every cell: compiled with the first, before it is ever drawn.
      if (!skylineWarmed && shaderWarmup) {
        skylineWarmed = true;
        shaderWarmup(mesh);
      }
      skylineGroup.add(mesh);
    }
    skylineMeshes.set(cell.key, {
      cx: cell.cx,
      cz: cell.cz,
      mesh,
      signature: cell.signature,
      epoch: skylineEpoch,
      contextCount,
    });
    if (nearCells.has(cell.key)) applySkylineVisibility();
    else if (mesh) mesh.visible = true;
  };

  /**
   * Shows every built cell the near tier does not cover; and, once the near tier can
   * dissolve into it (lodFadeReady), the near cells reaching into the fade's band too,
   * fading in. Points the fade at the near tier on screen, or turns it off.
   */
  const applySkylineVisibility = () => {
    const fade = lodFadeReady();
    setLodFade(lodFade, nearLodX, nearLodZ, fade ? nearLodRadius : null);
    // On Balanced/High with shadows on, directional shadows reach across the 104-128m
    // crossfade band; enable shadows on visible edge cells only so shadowed walls and
    // roofs do not jump brightness through the dither while distant skyline stays free.
    const edgeShadows = effective.shadows && effective.shadowTier !== 'performance';
    skylineFadeMaterial.uniforms.uReceiveShadow.value = edgeShadows ? 1 : 0;
    for (const [key, entry] of skylineMeshes) {
      if (!entry.mesh) continue;
      if (!nearCells.has(key)) {
        entry.mesh.material = skylineMaterial;
        entry.mesh.receiveShadow = false;
        entry.mesh.visible = true;
        continue;
      }
      const visibleEdge = fade && nearCellOnEdge(entry.cx, entry.cz, nearLodX, nearLodZ, nearLodRadius);
      entry.mesh.material = skylineFadeMaterial;
      entry.mesh.receiveShadow = edgeShadows && visibleEdge;
      entry.mesh.visible = visibleEdge;
    }
  };

  /** Latest snapshot known to the world: a queued streamed snapshot before its full
   * rebuild starts, else the current one. Missing skyline cells build from this right
   * away so buildings in a newly entered area appear alongside their colliders. */
  const latestSkylineData = (): WorldData | null => queuedData ?? currentData;

  /**
   * Draws up the skyline's work lists around the anchor: disposes cells that have gone
   * out of range (or out of the committed snapshot once nothing newer is staged), and
   * separates visible cells with no mesh at all yet (`missingSkylineQueue`, built ahead
   * of surface/street jobs) from stale or hidden cells (`skylineQueue`, rebuilt once the
   * scheduler is idle).
   */
  const planSkyline = () => {
    const data = latestSkylineData();
    skylinePlanned = true;
    skylinePlannedData = data;
    skylinePlanX = anchorX;
    skylinePlanZ = anchorZ;
    missingSkylineQueue = [];
    skylineQueue = [];
    if (!data || !skylineShown()) {
      for (const key of [...skylineMeshes.keys()]) disposeSkylineEntry(key);
      return;
    }
    const cells = skylineCellsFor(data);
    const enterSq = effective.skylineDistance ** 2;
    const keepSq = (effective.skylineDistance + SKYLINE_RELEASE_MARGIN) ** 2;
    // While a streamed snapshot is queued or building surfaces ahead of the player, keep
    // committed skyline cells behind them until the new snapshot actually swaps in.
    const previewing = queuedData !== null || rebuildingAll;
    for (const [key, entry] of [...skylineMeshes]) {
      const outOfRange = skylineCellDistanceSq(entry.cx, entry.cz, anchorX, anchorZ) > keepSq;
      if (outOfRange || (!previewing && !cells.has(key))) {
        disposeSkylineEntry(key);
      }
    }
    const missing: Array<{ cell: SkylineCell; distanceSq: number }> = [];
    const wanted: Array<{ cell: SkylineCell; rank: number }> = [];
    for (const cell of cells.values()) {
      const distanceSq = skylineCellDistanceSq(cell.cx, cell.cz, anchorX, anchorZ);
      const onEdge = nearCells.has(cell.key) && nearCellOnEdge(cell.cx, cell.cz, nearLodX, nearLodZ, nearLodRadius);
      if (distanceSq > enterSq || !skylineStale(cell, data, onEdge)) continue;
      const hidden = nearCells.has(cell.key) && !onEdge;
      if (!hidden && !skylineMeshes.has(cell.key)) {
        missing.push({ cell, distanceSq });
        continue;
      }
      // A near cell is hidden behind the near tier and built last; one on the fade's edge
      // is drawn, dissolving in, and is wanted as soon as a far one.
      wanted.push({ cell, rank: hidden ? distanceSq + enterSq * 4 : distanceSq });
    }
    missing.sort((a, b) => a.distanceSq - b.distanceSq);
    wanted.sort((a, b) => a.rank - b.rank);
    missingSkylineQueue = missing.map(({ cell }) => cell);
    skylineQueue = wanted.map(({ cell }) => cell);
    const total = missingSkylineQueue.length + skylineQueue.length;
    if (total) note('build', () => `skyline: ${total} cells to build (${missingSkylineQueue.length} missing) round ${spot(anchorX, anchorZ)}`);
  };

  const skylineNeedsPlan = () => !skylinePlanned
    || skylinePlannedData !== latestSkylineData()
    || Math.hypot(anchorX - skylinePlanX, anchorZ - skylinePlanZ) > SKYLINE_REPLAN_METERS;

  const drainSkylineQueue = (
    queue: SkylineCell[],
    data: WorldData,
    cells: Map<number, SkylineCell>,
    deadline: number,
    atLeastOne: boolean,
  ): number => {
    let built = 0;
    while (queue.length && (performance.now() < deadline || (atLeastOne && built === 0))) {
      const cell = queue[0];
      const onEdge = nearCells.has(cell.key) && nearCellOnEdge(cell.cx, cell.cz, nearLodX, nearLodZ, nearLodRadius);
      // Queued against an older snapshot, or already built since: skip it.
      if (cells.get(cell.key) !== cell || !skylineStale(cell, data, onEdge)) {
        queue.shift();
        continue;
      }
      // Its records solved first, as far as the deadline allows: the cell waits at the
      // front of the queue for the next call to finish them. One that must be built now is.
      const buildings = cell.metrics.map(({ building }) => building);
      if (!prepareSkylineRecords(data, buildings, atLeastOne && built === 0 ? Infinity : deadline)) break;
      queue.shift();
      buildSkylineCell(data, cell, onEdge);
      built += 1;
    }
    return built;
  };

  /**
   * Builds visible skyline cells that have no mesh at all yet, ahead of surface/street
   * build jobs so buildings in a newly entered area appear within frames alongside their
   * physics colliders. Forces at least one cell when a missing cell lies inside
   * COLLIDER_PRIORITY_RADIUS (covering buildingLayer's collider reach).
   */
  const pumpMissingSkyline = (deadline: number) => {
    if (skylineNeedsPlan()) planSkyline();
    if (!missingSkylineQueue.length) return;
    const data = latestSkylineData();
    if (!data) return;
    const cells = skylineCellsFor(data);
    while (missingSkylineQueue.length) {
      const front = missingSkylineQueue[0];
      const onEdge = nearCells.has(front.key) && nearCellOnEdge(front.cx, front.cz, nearLodX, nearLodZ, nearLodRadius);
      if (cells.get(front.key) === front && skylineStale(front, data, onEdge) && !skylineMeshes.has(front.key)) break;
      missingSkylineQueue.shift();
    }
    if (!missingSkylineQueue.length) return;
    const nearest = missingSkylineQueue[0];
    const inColliderReach = skylineCellDistanceSq(nearest.cx, nearest.cz, anchorX, anchorZ) <= COLLIDER_PRIORITY_RADIUS ** 2;
    if (!inColliderReach && performance.now() >= deadline) return;
    const built = drainSkylineQueue(missingSkylineQueue, data, cells, deadline, inColliderReach);
    skylineBuiltSincePlan += built;
    if (!missingSkylineQueue.length && !skylineQueue.length && skylineBuiltSincePlan) {
      note('build', () => `skyline: ${skylineBuiltSincePlan} cells built, ${skylineMeshes.size} standing`);
      skylineBuiltSincePlan = 0;
    }
  };

  /** Builds queued skyline cells until `deadline`, at least one. */
  const pumpSkyline = (deadline: number, atLeastOne: boolean) => {
    if (skylineNeedsPlan()) planSkyline();
    const data = latestSkylineData();
    if (!data) return;
    const cells = skylineCellsFor(data);
    let built = drainSkylineQueue(missingSkylineQueue, data, cells, deadline, atLeastOne);
    if (!missingSkylineQueue.length) {
      built += drainSkylineQueue(skylineQueue, data, cells, deadline, atLeastOne && built === 0);
    }
    skylineBuiltSincePlan += built;
    if (!missingSkylineQueue.length && !skylineQueue.length && skylineBuiltSincePlan) {
      note('build', () => `skyline: ${skylineBuiltSincePlan} cells built, ${skylineMeshes.size} standing`);
      skylineBuiltSincePlan = 0;
    }
  };

  /** Builds every queued cell straight through: a blocking rebuild, and the tests. */
  const flushSkyline = () => {
    planSkyline();
    while (missingSkylineQueue.length || skylineQueue.length) pumpSkyline(-Infinity, true);
  };

  /**
   * Covers the incoming near tier with its skyline before the world's own build begins.
   * A streamed snapshot's colliders go live the moment its data arrives, while the world
   * root on screen is still the last snapshot's: the area the new one brings in had no
   * geometry at all until its full rebuild committed, so for seconds the player met walls
   * with no buildings. Built with the light records; ensureSkylineFor and the per-cell
   * context count redo the fade edge once the buildings layer has solved the full ones.
   * The first load has nothing on screen to cover, and the curtain up, so it is skipped.
   */
  function* coverSkylineFor(data: WorldData, next: NearTier): BuildJob {
    if (!skylineShown() || revision === 0) return;
    const cells = skylineCellsFor(data);
    const reachSq = (effective.skylineDistance + SKYLINE_RELEASE_MARGIN) ** 2;
    for (const key of next.cells) {
      // The committed layer already draws this one, and hides its skyline.
      if (nearCells.has(key)) continue;
      const cell = cells.get(key);
      if (!cell || !skylineStale(cell)) continue;
      if (skylineCellDistanceSq(cell.cx, cell.cz, next.x, next.z) > reachSq) continue;
      const buildings = cell.metrics.map(({ building }) => building);
      while (!prepareSkylineRecords(data, buildings, performance.now() + SKYLINE_RECORD_SLICE_MS)) yield;
      yield;
      buildSkylineCell(data, cell);
    }
  }

  /** The skyline meshes a layer without `next`'s cells will need on commit: built now, a
   * slice each, so a cell leaving the near tier is never left blank while it waits for
   * the skyline to get round to it. */
  function* ensureSkylineFor(data: WorldData, next: NearTier): BuildJob {
    if (!skylineShown()) return;
    const cells = skylineCellsFor(data);
    const reachSq = (effective.skylineDistance + SKYLINE_RELEASE_MARGIN) ** 2;
    const wanted = new Map<number, { cell: SkylineCell; isEdge: boolean }>();
    for (const key of nearCells) {
      if (next.cells.has(key)) continue;
      const cell = cells.get(key);
      if (cell) wanted.set(cell.key, { cell, isEdge: false });
    }
    // And the incoming near tier's own cells on the fade's edge, so it dissolves into its
    // skyline from the frame it is swapped in rather than waiting for the skyline's turn.
    for (const key of next.cells) {
      const cell = cells.get(key);
      if (cell && nearCellOnEdge(cell.cx, cell.cz, next.x, next.z, next.radius)) {
        wanted.set(cell.key, { cell, isEdge: true });
      }
    }
    for (const { cell, isEdge } of wanted.values()) {
      if (!skylineStale(cell, data, isEdge)) continue;
      if (skylineCellDistanceSq(cell.cx, cell.cz, anchorX, anchorZ) > reachSq) continue;
      const buildings = cell.metrics.map(({ building }) => building);
      while (!prepareSkylineRecords(data, buildings, performance.now() + SKYLINE_RECORD_SLICE_MS)) yield;
      yield;
      buildSkylineCell(data, cell, isEdge);
    }
  }

  /**
   * Ground, landuse, water and roads, round the live anchor: what a new snapshot needs built
   * before it can be shown. Hands back what the street layer is built from (buildStreetInto),
   * so the lamps and pavements can follow the player between snapshots without the roads
   * under them being built again.
   */
  function* buildSurfacesInto(staging: SurfaceBuild, data: WorldData): Generator<void, StreetContext, void> {
    // One point for every part of the build, fixed as it begins. Each part read the live
    // anchor as it came to it, so for a fast player the landuse, the ground under it and
    // the roads were each cut round a different place along the way.
    const { x: anchorX, z: anchorZ } = surfaceCentre();
    note('build', () => `surfaces round ${spot(anchorX, anchorZ)}`);
    const { target, anchored, waterMaterials: stagedWaterMaterials } = staging;
    // Water/roads/terrain draw from a much bigger radius than buildings/facades —
    // see MAX_BUILDING_DRAW_DISTANCE's doc comment for why — and are never
    // frustum-culled, only distance-culled, so they keep drawing far down a straight
    // road even when the camera pans away momentarily.
    const roadDrawReach = effectiveRoadDrawReach();
    const terrainReach = Math.min(MAX_TERRAIN_DRAW_DISTANCE, roadDrawReach);
    const nearbyParks = data.parks.filter((park) => anyPointWithinDrawDistance(park.rings[0] ?? [], anchorX, anchorZ, terrainReach));
    const nearbyWater = data.water.filter((water) => anyPointWithinDrawDistance(water.rings[0] ?? [], anchorX, anchorZ, terrainReach));
    const buildAnchor = { x: anchorX, z: anchorZ };
    // A footpath is two metres of gravel: past the building distance it is under the fog
    // and a pixel or two wide, and it was more than half of every road this build drew,
    // each one draped, junction-patched and profiled like a street. So it reaches as far
    // as the scattered trees do, which is as far as the player can get before the next
    // build, rather than as far as a motorway is worth seeing down. Dropped from every
    // stage, not only from drawing, so no junction is patched for an arm that is not there.
    const pathReach = Math.min(MAX_TERRAIN_DRAW_DISTANCE, effective.buildingDistance + ANCHOR_DRIFT);
    const initialRoadIds = new Set<string>();
    for (const road of data.roads) {
      const reach = getRoadFamily(road.kind) === 'path' ? pathReach : roadDrawReach;
      if (roadReaches(road, buildAnchor, reach)) initialRoadIds.add(road.id);
    }
    // Finish every connected bridge chain (and its abutting ground approach roads) across
    // z14 tile splits so bridges never terminate mid-water or mid-span inside the snapshot.
    const nearbyMapped = yield* extendConnectedBridgeChainsJob(
      data.roads,
      initialRoadIds,
      buildAnchor,
      roadDrawReach + BRIDGE_CHAIN_EXTENSION_METERS,
    );
    // Paths that stop a step short of a street, carried on to it (pathLinks.ts). Over the
    // roads this build draws rather than the whole snapshot: its every segment in one grid
    // was a 42ms slice on the first build of each snapshot.
    yield;
    isInsideAnyBuilding(0, 0, data.buildings);
    yield;
    isInAnyWater(0, 0, data.water);
    yield;
    const linked = yield* linkPathEndsJob(nearbyMapped, (x, z) => !isInsideAnyBuilding(x, z, data.buildings) && !isInAnyWater(x, z, data.water));
    yield;
    // Footways in the built-up city paved like the pavements they leave, not gravel.
    const nearbyRoads = repavePaths(linked, densityGridFor(data));
    // Inclusion (nearbyRoads, everything in draw range) is separate from surface
    // rendering — a tunnel or fully-covered road still needs a RoadElevationProfile for
    // routing/physics even though nothing paints it. `visibleRoads` is what surface
    // geometry, street furniture, lamps, signals and collision-adjacent placement
    // (bus stops, mailboxes) actually draw from; `nearbyRoads` stays the input to
    // routing and elevation. See surfaceVisibility.ts and backlog item 9.
    //
    // The debug override is the one path that can widen `visibleRoads` back to
    // `nearbyRoads` — gated on `options.debugShowHiddenRoads`, itself only reachable
    // from the developer panel behind `?dev=1` (see devMode.ts and App.tsx). A normal
    // player never sees this flag.
    // The tunnels this build gives a tube and cuttings: road tunnels, not the footpath
    // underpasses or the archways into courtyards OpenMapTiles tags the same (tunnelScope.ts).
    const drivableTunnels = options.roads
      ? drivableTunnelIds(nearbyRoads, (x, z) => isInsideAnyBuilding(x, z, data.buildings))
      : new Set<string>();
    const visibleRoads = options.debugShowHiddenRoads
      ? nearbyRoads
      : nearbyRoads.filter((road) => isSurfaceVisible(road, { drivableTunnels }));
    // Track in range, extended across connected rail corridors out to the snapshot's loaded
    // tile edge so train lines and viaducts stay unbroken. Keep full tunnel geometry intact
    // so train runs and station stops align with underground curves (railGeometry skips
    // drawing underground interior segments, and tunnelPlan only builds tunnel mouths).
    let nearbyRails: WorldRailway[] = [];
    if (options.roads && data.railways?.length) {
      const initialRailIds = new Set<string>();
      for (const rail of data.railways) {
        if (roadReaches(railAsRoad(rail), buildAnchor, roadDrawReach)) initialRailIds.add(rail.id);
      }
      const railChainReach = Math.min(RAIL_CHAIN_REACH_METERS, roadDrawReach + 800);
      nearbyRails = yield* extendConnectedRailChainsJob(
        data.railways,
        initialRailIds,
        buildAnchor,
        railChainReach,
      );
    }
    staging.railways = nearbyRails;
    const railIds = new Set(nearbyRails.map((rail) => rail.id));
    /** A rail tunnel is opened at its mouth like a road tunnel, and closed just inside it. */
    const isRailTunnel = (road: WorldRoad) => road.structure === 'tunnel' && railIds.has(road.id);
    staging.builtCounts.parks = options.parks ? nearbyParks.length : 0;
    staging.builtCounts.water = options.water ? nearbyWater.length : 0;
    staging.builtCounts.roads = options.roads ? visibleRoads.length : 0;

    // Roads clear it and trees stand on it, and both blocks are in this one build — so
    // the profile is walked once, lazily (a build with neither layer on never pays for
    // it). Only against terrain that is actually being rendered: with parks off there is
    // nothing for a road to be buried under.
    let terrainClearanceCache: TerrainClearance[] | null = null;
    const terrainProfile = () => {
      terrainClearanceCache ??= terrainClearanceFor(options.parks, nearbyParks, options.terrain);
      return terrainClearanceCache;
    };
    // The spatial index (backlog item 3) over the same cached array, built once per
    // build regardless of how many roads/trees/objects query it. Every road-point and
    // tree-placement lookup below goes through this instead of rescanning the whole
    // park/landuse set per query.
    let terrainIndexCache: TerrainIndex | null = null;
    const terrainIndex = () => {
      terrainIndexCache ??= buildTerrainIndex(
        terrainProfile(),
        undefined,
        elevationSamplerFor(data.elevation, options.terrain.elevation ?? DEFAULT_TERRAIN_SETTINGS.elevation),
      );
      return terrainIndexCache;
    };
    /** Each water polygon's surface height, sampled round its whole shore — once per
     * build, for both the sheet drawn at it and the pier decks standing over it. */
    const waterSurfaces = new Map<WorldArea, number>();
    const waterSurfaceOf = (water: WorldArea) => {
      let surface = waterSurfaces.get(water);
      if (surface === undefined) {
        surface = waterSurfaceHeightAtIndexed(water.rings[0] ?? [], terrainIndex());
        waterSurfaces.set(water, surface);
      }
      return surface;
    };


    const group = (name: string) => {
      const child = new THREE.Group();
      child.name = `world:${name}`;
      target.add(child);
      return child;
    };

    const density = densityGridFor(data);
    const groundSampler = terrainIndex().elevation;
    /** Where this build's ground has its fine lattice (groundMesh.ts): the street layer's
     * pavements are cut on the same one as the roads beside them, wherever it is built. */
    const fineBounds = groundFineBounds(anchorX, anchorZ);
    // Feed a padded neighborhood of non-path roads into profiling so extended bridges and
    // viaducts see the streets crossing underneath them and their approach ramps cleanly,
    // stabilizing deck heights across restreams.
    const profileInputs = (() => {
      if (!options.roads) return [];
      const drawnIds = new Set(nearbyRoads.map((road) => road.id));
      const profileReach = roadDrawReach + Math.min(PROFILE_PAD_METERS, Math.round(roadDrawReach * 0.35));
      const extra: WorldRoad[] = [];
      for (const road of data.roads) {
        if (drawnIds.has(road.id) || getRoadFamily(road.kind) === 'path') continue;
        if (roadReaches(road, buildAnchor, profileReach)) extra.push(road);
      }
      const all = extra.length ? [...nearbyRoads, ...extra] : nearbyRoads;
      return nearbyRails.length ? [...all, ...nearbyRails.map(railAsRoad)] : all;
    })();
    const boundaryEdge = snapshotBoundaryTest(data.roads, data.railways);
    const builtProfiles = options.roads
      ? yield* buildRoadElevationProfilesJob(profileInputs, terrainProfile(), {
        baseElevation: roadSurfaceElevation,
        // The index this build already holds, rather than a second one built inside the
        // call: the ground query behind it runs once per point of every road profiled,
        // and was the dominant cost of this step until it was indexed. See
        // docs/performance/2026-09-04-road-elevation-terrain-index.md.
        terrainIndex: terrainIndex(),
        waterDeck: pierWaterDeck(nearbyRoads, data.water, waterSurfaceOf),
        drivableTunnel: (road) => drivableTunnels.has(road.id) || isRailTunnel(road),
        boundaryEdge,
      })
      : null;
    /** The ground opened over this build's tunnel cuttings, or null with none. */
    let cuts: GroundCuts | null = null;
    /** The cuttings and a margin round them, which nothing planted or placed stands in. */
    let keepOut: GroundCuts | null = null;
    if (builtProfiles && (drivableTunnels.size || nearbyRails.some((rail) => rail.structure === 'tunnel'))) {
      const ways: TunnelWayInput[] = [];
      for (const profile of builtProfiles.values()) {
        if (!profile.tunnel) continue;
        // A rail tunnel's mouth and nothing of its inside, until there are trains.
        const mouthOnly = profile.tunnel === 'tube' && railIds.has(profile.roadId);
        ways.push({ id: profile.roadId, width: profile.width, profile, ...(mouthOnly ? { mouthOnly } : {}) });
      }
      if (ways.length) {
        yield;
        const covered = yield* atGradeCarriagewayTestJob(visibleRoads, builtProfiles, ways);
        yield;
        const plan = yield* planTunnelsJob(ways, {
          groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()),
          coveredAt: (x, z, wayId) => isInsideAnyBuilding(x, z, data.buildings) || covered(x, z, wayId),
          buildingAt: (x, z) => isInsideAnyBuilding(x, z, data.buildings),
        });
        if (plan.runs.length) {
          // Each in a slice of its own: together they were the longest of a cold build.
          staging.tunnelPlan = plan;
          staging.tunnelFootprints = createTunnelFootprints(plan, builtProfiles);
          yield;
          cuts = createGroundCuts(plan.cuttings);
          yield;
          const margin = offsetPaths(plan.cuttings, CUTTING_KEEP_OUT);
          yield;
          keepOut = createGroundCuts(margin);
        }
        yield;
      }
    }
    /** The elevation the ground mesh is drawn on, and the landuse laid on it: carved under
     * the water, where the ground is (carveUnderWaterJob). */
    let landSampler = groundSampler;
    if (options.ground && groundSampler) {
      // Real ground: a mesh on the elevation grid itself, fixed where it is built rather
      // than slid with the anchor like the flat plane (groundMesh.ts). Carved under the
      // water drawn this build, down to the bed the water index implies.
      yield;
      const beds = options.water ? buildWaterIndex(nearbyWater, terrainIndex()) : null;
      yield;
      if (beds) landSampler = yield* carveUnderWaterJob(groundSampler, anchorX, anchorZ, (x, z) => waterSampleAtXZ(x, z, beds));
      const geometry = yield* buildElevatedGroundJob(landSampler ?? groundSampler, {
        anchorX,
        anchorZ,
        toneAt: (x, z, out) => { groundToneFor(densityAt(density, x, z), out); },
        lawnAt: (x, z) => lawnInTown(cityShare(densityAt(density, x, z))),
        // Carved already.
        waterAt: () => null,
      });
      // In tiles, so the ground behind the camera is culled (splitGeometryJob.ts).
      const { pieces: split } = yield* splitGeometryByTilesJob(geometry, GROUND_TILES);
      if (split[0] !== geometry) geometry.dispose();
      const pieces: THREE.BufferGeometry[] = [];
      for (const piece of split) {
        // Open over the cuttings; a tile no cutting reaches comes back as it was.
        const opened = cuts ? yield* subtractCutsJob(piece, cuts) : piece;
        if (opened !== piece) piece.dispose();
        pieces.push(opened);
      }
      const material = groundMaterial(lampPoolUniforms, effective.surfacePatterns, effective.simpleLighting);
      for (const piece of pieces) {
        const ground = new THREE.Mesh(piece, material);
        ground.name = 'world:ground-elevated';
        // Casts nothing for the reason the flat plane does not: the hills would shadow
        // themselves across the whole shadow map's depth range for a dark smear nobody
        // reads as a hill's shadow at this resolution.
        ground.castShadow = false;
        ground.receiveShadow = true;
        group('ground').add(ground);
        staging.fogCulled.push(fogCullEntry(ground));
      }
    } else if (options.ground) {
      const toned = tonedGroundPlaneGeometry(density, anchorX, anchorZ);
      const planeGeometry = cuts ? yield* subtractCutsJob(toned, cuts, planeToWorld(anchorX, anchorZ)) : toned;
      if (planeGeometry !== toned) toned.dispose();
      const ground = new THREE.Mesh(
        planeGeometry,
        groundMaterial(lampPoolUniforms, effective.surfacePatterns, effective.simpleLighting),
      );
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(anchorX, 0, anchorZ);
      // A single flat 6km plane is the largest caster in the scene by orders of
      // magnitude and can only ever shadow itself. Leaving it in the caster set spent
      // the shadow map's depth range on it and produced acne across the whole ground.
      ground.castShadow = false;
      ground.receiveShadow = true;
      group('ground').add(ground);
      // A plane with a cutting taken out of it stays where it was built: slid with the
      // anchor, its hole would slide off the cutting. Its 3km reach either side is far more
      // than the anchor drifts before the next build lays another.
      if (planeGeometry === toned) anchored.push(ground);
    }

    const parks = options.parks ? group('parks') : null;
    if (parks) {
      // Without the surface patterns a polygon's material is its colour and its kind's
      // grass normal map, nothing else: so the polygons are drawn together, a mesh a tile
      // and variant with the colour in the vertices. One mesh and one material each, they
      // were about 480 draws in view at Nacka, the most of any layer. The patterns' frame
      // and tone are a polygon's own uniforms and keep a mesh a polygon.
      const landuseBuckets = effective.surfacePatterns ? null : new Map<string, LanduseBucket>();
      const landuseVariants = new Map<string, THREE.Material>();
      for (let index = 0; index < nearbyParks.length; index += 1) {
        const whole = nearbyParks[index];
        if (index % AREA_CHUNK === AREA_CHUNK - 1) yield;
        // Gusts roll across a meadow only with the grass blowing in them.
        const surface = effective.grassBlades ? surfacePatternFor(whole.kind, whole.cover) : stillSurface(surfacePatternFor(whole.kind, whole.cover));
        const surfaceFrame = effective.surfacePatterns ? surfaceFrameFor(whole.rings[0] ?? [], surface) : null;
        // What is left of it outside the cuttings; itself, where none crosses it.
        for (const park of cuts ? subtractCutsFromArea(whole, cuts) : [whole]) {
        const ring = park.rings[0] ?? [];
        const centre = ring.length ? ringCentroid(ring) : { x: 0, z: 0 };
        // Built over flat ground, then cut onto the elevation grid's triangles and lifted
        // by them (latticeDrape.ts): the mound stays exactly its relief over the ground mesh
        // under it however large the polygon.
        const parkGeometry = groundSampler
          ? yield* buildDrapedParkGeometryJob(park, options.terrain, landSampler ?? groundSampler, groundFineBounds(anchorX, anchorZ))
          : buildParkGeometry(park, options.terrain);
        // A large polygon cut on the grid is tens of thousands of triangles across most of
        // a kilometre; in tiles, the part out of view is culled (splitGeometryJob.ts).
        const pieces = groundSampler ? (yield* splitGeometryByTilesJob(parkGeometry, LANDUSE_TILES)).pieces : [parkGeometry];
        if (pieces[0] !== parkGeometry) parkGeometry.dispose();
        const builtUp = densityAt(density, centre.x, centre.z);
        const tone = toneLanduse(park.kind, landuseColor(park), builtUp);
        const landuse = { color: tone, ...landuseMaterialOptions(park.kind, effective.retro) };
        const record = areaRecord(whole, data.source, 'area');
        if (landuseBuckets) {
          const variant = landuse.normalMap ? `grass:${landuse.normalScale?.x ?? 1}` : 'plain';
          let material = landuseVariants.get(variant);
          if (!material) {
            material = withLampPools(groundSurfaceMaterial({ ...landuse, color: 0xffffff, vertexColors: true }, effective.simpleLighting), lampPoolUniforms);
            landuseVariants.set(variant, material);
          }
          for (const piece of pieces) fileLanduse(landuseBuckets, piece, tone, variant, material, record);
          continue;
        }
        // The patterns are physically shaded only; no tier draws them with simple lighting.
        const material = effective.surfacePatterns
          ? withSurfacePattern(withLampPools(new THREE.MeshStandardMaterial(landuse), lampPoolUniforms), surfaceInTown(surface, landuseCityShare(park.kind, builtUp)), surfaceFrame)
          : withLampPools(groundSurfaceMaterial(landuse, effective.simpleLighting), lampPoolUniforms);
        for (const piece of pieces) {
          const mesh = new THREE.Mesh(piece, material);
          // Nothing here casts: every landuse kind now rises by well under a metre (see
          // the terrain height bands), and a shadow from a bank that low is a dark rim
          // tracing every polygon edge in the world — including the residential/commercial
          // blankets that cover whole street grids. The trees standing on it still cast.
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          mesh.userData[INSPECTION_USER_DATA_KEY] = record;
          parks.add(mesh);
          if (groundSampler) staging.fogCulled.push(fogCullEntry(mesh));
        }
        }
      }
      for (const [key, bucket] of landuseBuckets ?? []) {
        // Sliced: a tile of draped landuse is tens of thousands of triangles.
        const merged = bucket.geometries.length === 1 ? bucket.geometries[0] : yield* mergeGeometriesJob(bucket.geometries);
        const drawn = merged ? [merged] : bucket.geometries;
        if (merged && merged !== bucket.geometries[0]) for (const geometry of bucket.geometries) geometry.dispose();
        let face = 0;
        for (const geometry of drawn) {
          const mesh = new THREE.Mesh(geometry, bucket.material);
          mesh.name = `world:landuse:${key}`;
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          const faces = faceCountOf(geometry);
          // A record a triangle, as the merged roads carry (worldInspector.ts): the polygon
          // pointed at is the hit face's, and its triangles are one run for the highlight.
          mesh.userData[INSPECTION_USER_DATA_KEY] = drawn.length === 1 ? bucket.records : bucket.records.slice(face, face + faces);
          face += faces;
          parks.add(mesh);
          if (groundSampler) staging.fogCulled.push(fogCullEntry(mesh));
        }
        yield;
      }
    }
    const waterGroup = options.water ? group('water') : null;
    if (waterGroup) {
      const sheet = groundPlaneGeometry();
      // Opened over the cuttings like the ground over it, or every cutting below sea level
      // is flooded to it.
      const fallbackGeometry = cuts ? yield* subtractCutsJob(sheet, cuts, planeToWorld(anchorX, anchorZ)) : sheet;
      if (fallbackGeometry !== sheet) sheet.dispose();
      const fallback = new THREE.Mesh(
        fallbackGeometry,
        new THREE.MeshStandardMaterial({ color: 0x214f64, roughness: 0.3, metalness: 0.12 }),
      );
      fallback.name = 'world:water-fallback';
      fallback.rotation.x = -Math.PI / 2;
      fallback.position.set(anchorX, -0.45, anchorZ);
      // Same reasoning as the ground plane it mirrors: a 6km flat sheet has nothing to
      // cast onto but itself.
      fallback.castShadow = false;
      fallback.receiveShadow = true;
      waterGroup.add(fallback);
      if (fallbackGeometry === sheet) anchored.push(fallback);
      // One water material and one foam material for the whole build, not one pair per
      // polygon (backlog item 10: "one shared shader/material per water style"). Both
      // carry a `uWaterTime` uniform the animation tick writes, and a per-polygon copy
      // would mean a hundred uniform writes a frame and a hundred shader programs to
      // compile on a stream where one will do.
      const waterMaterial = createWaterMaterial(effective.cinematicMaterials);
      const foamMaterial = createShorelineFoamMaterial();
      const shallowsMaterial = createShallowsMaterial();
      stagedWaterMaterials.push(waterMaterial, foamMaterial);
      for (let index = 0; index < nearbyWater.length; index += 1) {
        const whole = nearbyWater[index];
        if (index % AREA_CHUNK === AREA_CHUNK - 1) yield;
        // Same shared surface datum as roads/trees/physics ground (terrainIndex, built
        // from the rendered park/landuse set above) rather than a fixed absolute y — see
        // waterSurfaceHeightAtIndexed's doc comment for why a hard-coded height drifted
        // relative to a mound the water polygon bordered or sat inside. Of the whole
        // polygon, round its real shore: a cutting's edge is no shore to level a lake by.
        const waterY = waterSurfaceOf(whole);
        // What is left of it outside the cuttings; itself, where none crosses it.
        for (const water of cuts ? subtractCutsFromArea(whole, cuts) : [whole]) {
        // Islands are land to the water index (waterIndex.ts), so they are cut out of the
        // sheet and get a shore of their own; drawn as water, a road or a house on one
        // stood on a lake.
        const islands = water.rings.slice(1);
        const surface = new THREE.Mesh(areaGeometry(water.rings[0], waterY, islands), waterMaterial);
        surface.name = `world:water-surface:${water.id}`;
        surface.renderOrder = 2;
        // Transparent and depthWrite:false — writing it into an opaque shadow map made
        // lakes cast solid black shadows onto the ground plane just beneath them.
        surface.castShadow = false;
        surface.receiveShadow = true;
        surface.userData[INSPECTION_USER_DATA_KEY] = areaRecord(whole, data.source, 'water');
        waterGroup.add(surface);

        // The shallows go on first and lowest of the three: the wash of bottom colour the
        // foam then breaks over. All three offsets are millimetres off the shared datum
        // rather than independent constants, so they cannot drift apart.
        const shallows = buildShallowsGeometry(water.rings[0] ?? [], waterY + 0.0005, WATER_SHELF_WIDTH, islands, water.seams);
        if (shallows) {
          const shelf = new THREE.Mesh(shallows, shallowsMaterial);
          shelf.name = `world:water-shallows:${water.id}`;
          shelf.renderOrder = 3;
          shelf.castShadow = false;
          shelf.receiveShadow = false;
          waterGroup.add(shelf);
        }

        // 1cm above the water plane itself — same relative offset as before, now
        // measured from the shared datum instead of a second independent constant.
        const shoreline = buildShorelineGeometry(water.rings[0] ?? [], waterY + 0.001, SHORELINE_WIDTH, islands, water.seams);
        if (shoreline) {
          const foam = new THREE.Mesh(shoreline, foamMaterial);
          foam.name = `world:water-shoreline:${water.id}`;
          // Above the shallows band it breaks over, and above the surface both sit on.
          foam.renderOrder = 4;
          foam.castShadow = false;
          foam.receiveShadow = false;
          waterGroup.add(foam);
        }
        }
      }
      const nearbyWaterways = (data.waterways ?? []).filter((way) => anyPointWithinDrawDistance(
        way.points,
        anchorX,
        anchorZ,
        Math.min(MAX_TERRAIN_DRAW_DISTANCE, effective.skylineDistance + ANCHOR_DRIFT),
      ));
      if (nearbyWaterways.length) {
        yield;
        const relief = terrainIndex();
        let waterwayGeo = yield* buildWaterwaysGeometryJob(nearbyWaterways, {
          heightAt: (x, z) => terrainReliefEnvelopeAtXZIndexed(x, z, relief),
          water: data.water,
        });
        if (waterwayGeo && relief.elevation) {
          const draped = yield* drapeOnLatticeJob(waterwayGeo, relief.elevation, {
            absolute: false,
            within: groundFineBounds(anchorX, anchorZ),
          });
          waterwayGeo.dispose();
          waterwayGeo = draped;
        }
        if (waterwayGeo && waterwayGeo.getAttribute('position').count > 0) {
          const mesh = new THREE.Mesh(waterwayGeo, waterMaterial);
          mesh.name = 'world:waterways';
          mesh.renderOrder = 2;
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          waterGroup.add(mesh);
        } else {
          waterwayGeo?.dispose();
        }
      }
    }
    const roads = options.roads ? group('roads') : null;
    /** The ground roads as one surface (roadSurface.ts): what the street layer grows its
     * sidewalks from and keeps its furniture off. */
    let surfacePlan: RoadSurfacePlan | null = null;
    /** The paving and paths grown to the facades and doors (doorPaving.ts), as footways the
     * trees keep off: a walk across a lawn is not a lawn. */
    let pavedWalks: WorldRoad[] = [];
    /** Parapets for whatever decks this build turns out to contain, and the piers under
     * them, for the street layer to draw near the player. Usually empty: a snapshot with no
     * grade separation in it has neither. */
    const railings: Array<StreetRailing> = [];
    const piers: BridgePier[] = [];
    const deckSidewalks: SidewalkPiece[] = [];
    /** The refuge islands halfway across the zebra crossings (crossingIslands.ts). */
    const islands: CrossingIsland[] = [];
    /** Planned ground zebra crossings kept for crossing traffic lights in the street layer. */
    const crossingSites: CrossingSignalSite[] = [];
    let platformPlans: PlatformPlan[] = [];
    if (roads) {
      // Only clear roads against terrain that's actually being rendered — with parks
      // off there's nothing for a road to be buried under.
      const terrainClearance = terrainProfile();
      // Built above, ahead of the ground: see builtProfiles.
      const roadElevationProfiles = builtProfiles ?? new Map<string, RoadElevationProfile>();
      staging.roadElevationProfiles = roadElevationProfiles;
      // One mesh per RoadStyleKey (typically 4-6) instead of one per road (thousands) —
      // roads already share a material per style key (getOrCreateRoadMaterial), so the
      // per-road mesh was the only thing forcing a separate draw call per road. See
      // docs/misc/nackadocs/road-geometry-merge.md.
      //
      // Split once more by whether the road actually stands off the ground, because a
      // deck and a ground ribbon need opposite depth behavior — see getOrCreateRoadMaterial's
      // `elevated` parameter. In a snapshot with no grade separation the elevated half of
      // every bucket is simply empty and this costs one extra map lookup per road.
      // Junctions and ends next, before any ribbon: which ends a patch or a cap covers
      // decides how each ribbon ends. Over every road in range, drawn or not, so a road
      // running into a tunnel meets the tunnel rather than stopping. The building and
      // water grids a turning circle asks are built first, each in a slice of its own, as
      // every later stage that asks them expects (see the furniture's warm-up below).
      if (data.buildings.length) {
        isInsideAnyBuilding(0, 0, data.buildings);
        yield;
      }
      if (data.water.length) {
        isInAnyWater(0, 0, data.water);
        yield;
      }
      /** A road's own surface height over flat ground, and where a patch or a fill lies:
       * the ground a ribbon drapes over (drapeRoadPolyline's gradeHeight), so it lies where
       * the ribbons into it do, with a vertex on the same contours, the floor included. */
      const surfaceAt = (x: number, z: number, base: number) => roadGradeAtXZ(x, z, base, terrainIndex());
      const groundBreaks = (ax: number, az: number, bx: number, bz: number, base: number, out: number[]) => {
        terrainBreaksAlongSegment(ax, az, bx, bz, 0, terrainIndex(), out, base - ROAD_TERRAIN_CLEARANCE);
      };
      // As far as the footpaths reach: past it the player cannot get near a junction
      // before the next build replaces this one, and the fog has it until then.
      const focus = { x: anchorX, z: anchorZ, radius: Math.min(MAX_TERRAIN_DRAW_DISTANCE - 100, pathReach) };
      /** Whether a road's ribbon is drawn with the decks: the test the meshes below sort by. */
      const drawnAsDeck = (road: WorldRoad) => {
        const profile = roadElevationProfiles.get(road.id);
        return !!profile && isElevatedRoadProfile(profile, roadSurfaceElevation(road));
      };
      // The ways on the ground, joined into one surface (roadSurface.ts); the rest are
      // ribbons on heights of their own. A carriageway is cut where built-up ground starts,
      // since only the stretch among buildings takes a pavement.
      const density = densityGridFor(data);
      const { ways: surfaceWays, ribbons, lifted } = yield* surfaceWaysForJob(visibleRoads, {
        profileOf: (road) => roadElevationProfiles.get(road.id),
        baseElevation: roadSurfaceElevation,
        pavementAt: (road, point) => (density && takesPavement(road) && densityAt(density, point.x, point.z) >= PAVEMENT_MIN_DENSITY
          ? pavementWidthFor(road)
          : 0),
      });
      yield;
      // Decks that adjoin at one height, as the one deck they make (bridgeDecks.ts), before
      // the elevation queries are indexed: what a sheet paves between two carriageways is
      // part of the deck physics stands on.
      // A street on a deck has a sidewalk along it off the ground where it would on the
      // ground: among buildings.
      const liftedOf = new Map<WorldRoad, LocalPoint[][]>();
      for (const { road, points, raised } of lifted) {
        // A stretch only dug has a cutting's walls either side, not a parapet.
        if (!raised) continue;
        const known = liftedOf.get(road);
        if (known) known.push(points);
        else liftedOf.set(road, [points]);
      }
      const builtUp = (points: readonly LocalPoint[]) => !!density
        && points.some((point) => densityAt(density, point.x, point.z) >= PAVEMENT_MIN_DENSITY);
      const deckWays: DeckWay[] = [];
      for (const road of ribbons) {
        const profile = roadElevationProfiles.get(road.id);
        if (!profile || profile.samples.length < 2 || !takesMarkings(road)) continue;
        if (road.structure !== 'bridge' && !drawnAsDeck(road)) continue;
        const base = roadSurfaceElevation(road);
        const liftAt = (along: number) => sampleRoadLift(profile, along, base);
        deckWays.push({
          road,
          points: profile.samples.map((sample) => sample.point),
          heightAt: (along, across) => sampleRoadElevation(profile, along, across),
          liftAt,
          thicknessAt: (along) => (road.structure === 'bridge'
            ? BRIDGE_DECK_THICKNESS
            : BRIDGE_DECK_THICKNESS * Math.min(1, Math.max(0, liftAt(along) / ROAD_DECK_LIFT))),
          sidewalks: takesDeckSidewalk(road) ? (liftedOf.get(road) ?? []).filter(builtUp) : undefined,
        });
      }
      // A footway mapped on a bridge of its own is the sidewalk of the street beside it.
      const footwayRibbons = ribbons
        .filter((road) => getRoadFamily(road.kind) === 'path' && road.kind !== PIER_KIND && road.structure !== 'tunnel');
      const footways: DeckFootway[] = footwayRibbons.map((road) => ({ points: road.points, halfWidth: road.width / 2 }));
      // And one on a deck beside a street's, at its height, is one deck with it: a parapet
      // down the outside of the two, not between them (bridgeDecks.ts).
      deckWays.push(...footwayDeckWays(footwayRibbons.filter((road) => !road.steps), deckWays, (road) => {
        if (road.structure !== 'bridge' && !drawnAsDeck(road)) return null;
        const profile = roadElevationProfiles.get(road.id);
        if (!profile || profile.samples.length < 2) return null;
        const base = roadSurfaceElevation(road);
        const liftAt = (along: number) => sampleRoadLift(profile, along, base);
        return {
          road,
          points: profile.samples.map((sample) => sample.point),
          heightAt: (along, across) => sampleRoadElevation(profile, along, across),
          liftAt,
          thicknessAt: (along) => (road.structure === 'bridge'
            ? BRIDGE_DECK_THICKNESS
            : BRIDGE_DECK_THICKNESS * Math.min(1, Math.max(0, liftAt(along) / ROAD_DECK_LIFT))),
          footway: true,
        };
      }));
      yield;
      const deckSheets = yield* planDeckSheetsJob(deckWays, { footways, cache: deckSheetCache });
      for (const sheet of deckSheets) if (sheet.sidewalk) deckSidewalks.push(sheet.sidewalk);
      /** Each way that is part of a sheet, with the sheet. */
      const inSheet = new Map<WorldRoad, DeckSheet>();
      for (const sheet of deckSheets) {
        for (const way of sheet.ways) {
          inSheet.set(way.road, sheet);
          // Physics stands on the sheet where it stood on the way.
          const profile = roadElevationProfiles.get(way.road.id);
          if (profile) profile.sheeted = true;
        }
      }
      attachRoadSurfaces(roadElevationProfiles, deckSheets.map((sheet, index) => ({ id: `deck-sheet:${index}`, triangles: sheet.surface })));
      // The point-query indexes over the new profiles, sliced: the railings below ask at
      // their own margin, and physics asks at none from its first tick on this world.
      yield* prepareRoadElevationQueriesJob(roadElevationProfiles, RAILING_JUNCTION_MARGIN);
      yield* prepareRoadElevationQueriesJob(roadElevationProfiles, 0);
      const flatAt = (road: WorldRoad, along: number, reach: number) => {
        if (road.structure === 'bridge' || road.structure === 'tunnel' || getRoadStyleKey(road.kind) === 'pier') return false;
        const profile = roadElevationProfiles.get(road.id);
        return !profile || atGradeAround(profile, along, reach, roadSurfaceElevation(road));
      };
      // The same test the road meshes below sort a road into the decks by.
      const drawnOnGround = (road: WorldRoad) => !drawnAsDeck(road);
      // Where a footpath crosses a street, stripes across it (roadCrossings.ts).
      const crossings = yield* planRoadCrossingsJob(visibleRoads, {
        flatAt,
        drawnOnGround,
        baseElevation: roadSurfaceElevation,
        surfaceAt,
        groundBreaks,
        focus,
      });
      for (const crossing of crossings) {
        if (crossing.island) islands.push(crossing.island);
        crossingSites.push({
          id: crossing.id,
          road: crossing.place.road,
          x: crossing.place.x,
          z: crossing.place.z,
          dirX: crossing.place.dirX,
          dirZ: crossing.place.dirZ,
          hasIsland: crossing.island !== null,
        });
      }
      // The pavement run on to the facades that stand just behind it, out to the doors set
      // further back, and a footpath to every door it does not reach (doorPaving.ts).
      const doorPaving = yield* doorPavingFor(data, surfaceWays, focus, roadElevationProfiles);
      pavedWalks = doorPaving.map((way, index) => ({
        id: `door-paving:${index}`, kind: 'footway', width: way.halfWidth * 2, points: way.points.slice(),
      }));
      // The map's squares, paved as part of the sidewalk (roadSurface.ts' SurfaceArea).
      const squares: SurfaceArea[] = [];
      for (const plaza of data.plazas ?? []) {
        if (plaza.kind !== 'square' || !plaza.rings[0] || !anyPointWithinDrawDistance(plaza.rings[0], focus.x, focus.z, focus.radius + SURFACE_TILE)) continue;
        squares.push({ outer: plaza.rings[0], holes: plaza.rings.slice(1) });
      }
      // A street running into a way that is not drawn ends square at its mouth.
      const visibleSet = new Set(visibleRoads);
      const mouths = passageMouths(visibleRoads, nearbyRoads.filter((road) => !visibleSet.has(road)));
      yield;
      surfacePlan = yield* planRoadSurfaceJob([...surfaceWays, ...doorPaving, ...mouths], { cache: surfaceTileCache, areas: squares });
      // The map's platforms, raised by the track along them (platforms.ts).
      const platformsInRange = [
        ...(data.plazas ?? []),
        // The map's platform lines beside a track, as the areas they stand for.
        ...platformLineAreas(visibleRoads.filter((road) => road.platform), nearbyRails),
      ].filter((plaza) => plaza.kind === 'platform' && !!plaza.rings[0]
        && anyPointWithinDrawDistance(plaza.rings[0], focus.x, focus.z, focus.radius));
      if (platformsInRange.length) {
        platformPlans = planPlatforms(platformsInRange, nearbyRails);
        yield;
        for (const plan of platformPlans) {
          staging.bridgeColliders.push(...platformColliders(plan, (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex())));
        }
        yield;
      }
      // The map's flights of steps, as steps where the ground has a slope (stairways.ts).
      // On flat ground they stay the paths they are drawn as.
      if (terrainIndex().elevation) {
        const flights = visibleRoads.filter(isGroundFlight);
        if (flights.length) {
          const treads = yield* stairTreadsJob(flights, (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()));
          if (treads.length) {
            roads.add(createStairMesh(treads));
            staging.stairs = stairFooting(treads);
          }
        }
      }
      const byBucket = new Map<string, RoadMeshBucket>();
      /** Each visible road's bounding box, minX/maxX/minZ/maxZ, filled once, in a slice of
       * its own, the first time a deck needs piers. */
      let roadBoxes: Float64Array | null = null;
      /**
       * The roads whose carriageway could reach under a column of `road`'s deck. Every
       * visible road, not only the street roads the lamps use: those stop at the building
       * distance, and a far pier tested against them would stand on whatever road ran under
       * it out there. Gathered per deck from the precomputed boxes, so a far bridge never
       * pays for a grid over the whole city's roads.
       */
      const roadsUnder = (road: WorldRoad, points: readonly LocalPoint[]): WorldRoad[] => {
        const reach = road.width / 2 + 2 + MAX_ROAD_HALF_WIDTH;
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const point of points) {
          minX = Math.min(minX, point.x - reach);
          maxX = Math.max(maxX, point.x + reach);
          minZ = Math.min(minZ, point.z - reach);
          maxZ = Math.max(maxZ, point.z + reach);
        }
        const near: WorldRoad[] = [];
        for (let other = 0; other < visibleRoads.length; other += 1) {
          const at = other * 4;
          if (roadBoxes![at] > maxX || roadBoxes![at + 1] < minX || roadBoxes![at + 2] > maxZ || roadBoxes![at + 3] < minZ) continue;
          near.push(visibleRoads[other]);
        }
        return near;
      };
      // What a pier needs to know about where it stands; see bridgePiers.ts.
      const pierContextFor = (road: WorldRoad, under: WorldRoad[]): PierContext => ({
        groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()),
        isWater: (x, z) => isInAnyWater(x, z, data.water),
        isClear: (x, z, radius) => !isPointOnAnyRoad(x, z, under, radius, road)
          && !isInsideAnyBuilding(x, z, data.buildings),
      });
      for (let index = 0; index < ribbons.length; index += 1) {
        const road = ribbons[index];
        if (index % ROAD_CHUNK === ROAD_CHUNK - 1) yield;
        const profile = roadElevationProfiles.get(road.id);
        // A way in a deck sheet is drawn and railed as part of it; its colliders and its
        // piers are still its own.
        const sheeted = inSheet.has(road);
        const geometry = sheeted ? null : buildRoadGeometry(road, terrainClearance, profile, terrainIndex());
        // buildRoadGeometry returns an attribute-less geometry for a degenerate
        // (<2-point) road; mergeGeometries requires every input to share the same
        // attribute set, so a bare road like that has to be dropped rather than merged.
        if (geometry && (!geometry.index || geometry.index.count === 0)) { geometry.dispose(); continue; }
        const styleKey = getRoadStyleKey(effectiveRoadKind(road));
        const elevated = profile ? isElevatedRoadProfile(profile, roadSurfaceElevation(road)) : false;
        // Only a road that is actually a structure is asked for a parapet, so the far
        // commoner at-grade road never pays for re-deriving its deck samples here. A
        // tagged bridge is asked even when it sits low: it was surveyed as a bridge, and
        // a bridge without a railing is the one detail that gives away a flat slab.
        if (elevated || road.structure === 'bridge') {
          const samples = roadDeckSamples(road, terrainClearance, profile, terrainIndex());
          // Drawn, and given props to collide with, by the street layer near the player.
          // Past the footpaths' reach nobody can get to it before the next build: there it was
          // a third of a dense build's railing work, for colliders nothing could touch.
          const railing = !sheeted && roadReaches(road, buildAnchor, pathReach)
            ? roadRailingSections(
              road, samples.points, samples.elevations, samples.lifts, roadElevationProfiles, samples.tilts,
            )
            : [];
          const thickness = deckThicknessProfile(road, samples.lifts);
          if (thickness) {
            staging.bridgeColliders.push(...bridgeDeckColliders(
              road.id, samples.points, samples.elevations, samples.tilts, thickness, road.width,
            ));
            if (!roadBoxes) {
              // The road boxes and the building grid a pier is tested against, each built in
              // a slice of its own rather than on top of this deck's railing and slab. The
              // lamps and furniture later in the build reuse the building grid.
              yield;
              roadBoxes = new Float64Array(visibleRoads.length * 4);
              visibleRoads.forEach((other, at) => {
                const box = boundsOfPoints(other.points);
                roadBoxes!.set(box ? [box.minX, box.maxX, box.minZ, box.maxZ] : [Infinity, -Infinity, Infinity, -Infinity], at * 4);
              });
              yield;
              isInsideAnyBuilding(0, 0, data.buildings);
              yield;
            }
            const placed = placeBridgePiers(
              samples.points, samples.elevations, thickness, road.width, pierContextFor(road, roadsUnder(road, samples.points)),
            );
            staging.bridgeColliders.push(...bridgePierColliders(road.id, placed));
            piers.push(...placed);
          }
          if (railing.length) railings.push({ road, look: railingLookFor(road.id, road.kind), sections: railing, along: [road.points] });
          yield;
        }
        if (!geometry) continue;
        // A road in a tube is lit by the tube, not the sky (getOrCreateRoadMaterial).
        const inTube = road.structure === 'tunnel' && drivableTunnels.has(road.id);
        const key = elevated ? `${styleKey}:deck` : inTube ? `${styleKey}:tunnel` : styleKey;
        const bucket = byBucket.get(key);
        if (bucket) bucket.entries.push({ road, geometry });
        else byBucket.set(key, { styleKey, elevated, tunnel: inTube, entries: [{ road, geometry }] });
      }
      // The sheets, with the decks, and each one's parapet round its outline: open where
      // another road's surface carries on at the deck's own height, off the end of it.
      for (let index = 0; index < deckSheets.length; index += 1) {
        const sheet = deckSheets[index];
        // Drawn in a carriageway's style, not a footway's that joined it.
        const { road } = sheet.ways.find((way) => !way.footway) ?? sheet.ways[0];
        const styleKey = getRoadStyleKey(effectiveRoadKind(road));
        const key = `${styleKey}:deck`;
        const bucket = byBucket.get(key);
        if (bucket) bucket.entries.push({ road, geometry: sheet.geometry });
        else byBucket.set(key, { styleKey, elevated: true, entries: [{ road, geometry: sheet.geometry }] });
        if (!sheet.ways.some((way) => roadReaches(way.road, buildAnchor, pathReach))) continue;
        const railing = yield* lineRailingSectionsJob(sheet.railingLines, RAILING_MIN_LIFT, (x, y, z) =>
          roadElevationAtPoint(x, z, roadElevationProfiles, RAILING_JUNCTION_MARGIN, y + 0.3, y - 0.3, `deck-sheet:${index}`) !== null);
        if (railing.length) {
          // Near any of its ways: tested by one, a sheet whose first way lay out of reach
          // lost its whole parapet, the spans by the player included.
          railings.push({ road, look: railingLookFor(road.id, road.kind), sections: railing, along: sheet.ways.map((way) => way.points) });
        }
        yield;
      }

      for (const { road, geometry } of crossings) {
        const styleKey = getRoadStyleKey(road.kind);
        const key = `${styleKey}:crossing`;
        const bucket = byBucket.get(key);
        if (bucket) bucket.entries.push({ road, geometry });
        else byBucket.set(key, { styleKey, elevated: false, crossing: true, entries: [{ road, geometry }] });
      }
      yield;

      for (const bucket of byBucket.values()) {
        const { styleKey, elevated } = bucket;
        // Deterministic per-road paint order *within* the merged draw call — the same
        // value that used to be each road's own mesh-level renderOrder. See
        // ROAD_STYLE_RENDER_ORDER's doc comment (roadStyle.ts) for why cross-mesh ordering
        // is now coarser than this.
        const entries = bucket.entries.slice().sort((a, b) => roadRenderOrder(a.road) - roadRenderOrder(b.road));
        yield;
        const geometries: THREE.BufferGeometry[] = [];
        const records: WorldInspectionRecord[] = [];
        let facesSinceYield = 0;
        // Everything in a ground bucket lies on the ground, and is cut onto the elevation
        // grid's own triangles so it lies on it exactly (latticeDrape.ts). A deck stands on
        // its own datum and is left as it was built. Per road rather than per merged bucket,
        // so each road's faces are still counted for its inspection records.
        const sampler = elevated ? null : terrainIndex().elevation;
        for (const entry of entries) {
          const { road } = entry;
          // The footpath bucket's 69 000 per-face records were 8 to 12ms on their own.
          if (facesSinceYield > ROAD_RECORD_FACES_PER_SLICE) {
            facesSinceYield = 0;
            yield;
          }
          let { geometry } = entry;
          if (sampler) {
            const draped = yield* drapeOnLatticeJob(geometry, sampler, { absolute: true, within: groundFineBounds(anchorX, anchorZ) });
            geometry.dispose();
            geometry = draped;
            facesSinceYield += geometry.getAttribute('position').count / 3 * ROAD_DRAPE_FACE_COST;
          }
          geometries.push(geometry);
          const record: WorldInspectionRecord = {
            id: road.id,
            category: 'road',
            title: road.kind.replaceAll('_', ' '),
            source: data.source,
            properties: { kind: road.kind, width: road.width, ...(road.surface ? { surface: road.surface } : {}) },
          };
          // One record per triangle, not per road: the merged mesh has no InstancedMesh
          // to index inspection hits by instanceId, so recordForIntersection falls back
          // to the hit face index instead (see worldInspector.ts).
          const faceCount = (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
          for (let face = 0; face < faceCount; face += 1) records.push(record);
          facesSinceYield += faceCount;
        }
        // Sliced: merged whole, the footpath bucket alone was 30 to 48ms of one slice and
        // all the buckets together about 135ms (mergeGeometriesJob.ts).
        const merged = yield* mergeGeometriesJob(geometries);
        // Draped, a ground bucket is hundreds of thousands of triangles kilometres across;
        // in tiles, what is out of view is culled (splitGeometryJob.ts).
        for (const geometry of geometries) geometry.dispose();
        if (!merged) continue;
        const split = sampler
          ? yield* splitGeometryByTilesJob(merged, ROAD_TILES)
          : { pieces: [merged], triangles: null };
        if (split.pieces[0] !== merged) merged.dispose();
        const material = getOrCreateRoadMaterial(effectiveRoadKind(entries[0].road), staging.roadMaterials, elevated, bucket.tunnel === true, effective.celShaded);
        for (let piece = 0; piece < split.pieces.length; piece += 1) {
          const mesh = new THREE.Mesh(split.pieces[piece], material);
          // A ground road ribbon is a flat sliver a few centimeters above the ground it
          // sits on: it can only ever cast onto itself, which buys nothing and costs a
          // shadow-map pass over every road in range. A deck is the one road geometry with
          // a world underneath it, and a bridge that lays no shadow on the carriageway it
          // crosses reads as a decal rather than as a structure — so the elevated bucket
          // casts and the ground bucket still doesn't. Both receive.
          //
          // The slab is closed (top, underside, both walls, both caps), which is what
          // makes it a well-behaved caster: Three renders a FrontSide material's back faces
          // into the shadow map, so a closed volume gives the depth pass a surface on the
          // far side of the light to record instead of the lit surface itself.
          mesh.castShadow = elevated;
          mesh.receiveShadow = true;
          // The bucket's order, on every tile: what orders the buckets against each other.
          mesh.renderOrder = roadMeshRenderOrder(styleKey, elevated, false, bucket.crossing);
          const faces = split.triangles?.[piece];
          mesh.userData[INSPECTION_USER_DATA_KEY] = faces ? Array.from(faces, (face) => records[face]) : records;
          roads.add(mesh);
          if (sampler) staging.fogCulled.push(fogCullEntry(mesh));
          if (faces) yield;
        }
        yield;
      }

      // The surface itself: the carriageway and the paths, a mesh a block of tiles. Built
      // over the relief and, with real elevation, cut onto the ground's own triangles like
      // every ground layer.
      const relief = terrainIndex();
      const groundFor = (base: number): SurfaceGround => ({
        heightAt: (x, z) => roadReliefGradeAtXZ(x, z, base, relief),
        contoursIn: (box) => reliefContoursIn(box, relief, base - ROAD_TERRAIN_CLEARANCE),
      });
      const surfaceLayers = [
        {
          name: 'paths', kind: 'path', polygonsOf: (tile: SurfaceTile) => tile.gravel, ground: groundFor(ROAD_BASE_ELEVATION),
        },
        {
          name: 'carriageway', kind: 'residential', polygonsOf: (tile: SurfaceTile) => tile.carriageway, ground: groundFor(CARRIAGEWAY_BASE_ELEVATION),
        },
        {
          name: 'cobble', kind: COBBLE_KIND, polygonsOf: (tile: SurfaceTile) => tile.cobble, ground: groundFor(CARRIAGEWAY_BASE_ELEVATION + 0.002),
        },
      ];
      const blocks = new Map<string, SurfaceTile[]>();
      const blockSize = SURFACE_TILE * SURFACE_BLOCK_TILES;
      for (const tile of surfacePlan.tiles) {
        const key = `${Math.floor(tile.box.minX / blockSize)},${Math.floor(tile.box.minZ / blockSize)}`;
        const block = blocks.get(key);
        if (block) block.push(tile);
        else blocks.set(key, [tile]);
      }
      const within = groundFineBounds(anchorX, anchorZ);
      for (const tiles of blocks.values()) {
        for (const layer of surfaceLayers) {
          // Tile by tile, in slices: a tile's triangles are cut on every landuse bank under
          // them, the first time that tile is seen over that ground (tileTrianglesJob).
          const parts: SurfaceTriangles[] = [];
          for (const tile of tiles) {
            const polygons = layer.polygonsOf(tile);
            if (polygons.length === 0) continue;
            const { box } = tile;
            parts.push(yield* tileTrianglesJob(tile, layer.name, polygons, layer.ground, terrainSignatureInBox(box.minX, box.maxX, box.minZ, box.maxZ, relief)));
            yield;
          }
          let geometry = parts.length ? surfaceGeometry(mergedTriangles(parts)) : null;
          if (!geometry) continue;
          if (relief.elevation) {
            const draped = yield* drapeOnLatticeJob(geometry, relief.elevation, { absolute: false, within });
            geometry.dispose();
            geometry = draped;
            if (geometry.getAttribute('position').count === 0) {
              geometry.dispose();
              continue;
            }
          }
          const mesh = new THREE.Mesh(geometry, getOrCreateRoadMaterial(layer.kind, staging.roadMaterials, false, false, effective.celShaded));
          mesh.name = `world:road-surface:${layer.name}`;
          // Flat on the ground, like the ribbons it replaced: it can cast only onto itself.
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          mesh.renderOrder = roadMeshRenderOrder(getRoadStyleKey(layer.kind), false);
          mesh.userData[INSPECTION_USER_DATA_KEY] = {
            id: `road-surface:${layer.name}`,
            category: 'road',
            title: layer.name,
            source: data.source,
            properties: { kind: layer.name },
          } satisfies WorldInspectionRecord;
          roads.add(mesh);
          staging.fogCulled.push(fogCullEntry(mesh));
          yield;
        }
      }

      // The paint, over the surface: every carriageway's lines where no other covers them
      // (roadMarkings.ts). A way on its own heights is painted on those.
      const onOwnHeights = new Set(ribbons);
      let crossingStopLines;
      if (options.streetLights && crossingSites.length) {
        const side = (yield* inferDrivingSideJob(data.roads)) ?? 'right';
        const junctionHeads = yield* findTrafficSignalsJob(visibleRoads, MAX_TRAFFIC_SIGNALS * 2, side);
        const crossingResult = yield* findCrossingSignalsJob(
          visibleRoads,
          junctionHeads,
          MAX_CROSSING_SIGNALS * 2,
          side,
          { crossings: crossingSites },
        );
        crossingStopLines = crossingResult.stopLines;
      }
      const paint = yield* planRoadMarkingsJob(visibleRoads.filter((road) => takesMarkings(road, drivableTunnels)).map((road) => {
        const profile = onOwnHeights.has(road) ? roadElevationProfiles.get(road.id) : undefined;
        const base = roadSurfaceElevation(road);
        return {
          road,
          profile: profile
            ? {
              liftAt: (along: number) => sampleRoadLift(profile, along, base),
              // A sheet's way is painted on the sheet, which is not the way's own
              // height near a seam.
              heightAt: (along: number, across: number, x: number, z: number) => inSheet.get(road)?.heightAt(x, z)
                ?? sampleRoadElevation(profile, along, across),
            }
            : null,
        };
      }), {
        surfaceAt: (x, z) => roadReliefGradeAtXZ(x, z, CARRIAGEWAY_BASE_ELEVATION, relief),
        drivableTunnels,
        stopLines: crossingStopLines,
      });
      for (const [built, elevated] of [[paint.ground, false], [paint.raised, true]] as const) {
        if (!built) continue;
        let geometry = built;
        if (!elevated && relief.elevation) {
          geometry = yield* drapeOnLatticeJob(built, relief.elevation, { absolute: false, within });
          built.dispose();
          if (geometry.getAttribute('position').count === 0) {
            geometry.dispose();
            continue;
          }
        }
        const mesh = new THREE.Mesh(geometry, getOrCreateRoadMaterial(ROAD_PAINT_KIND, staging.roadMaterials, elevated, false, effective.celShaded));
        mesh.name = elevated ? 'world:road-paint:raised' : 'world:road-paint';
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.renderOrder = roadMeshRenderOrder('paint', elevated);
        roads.add(mesh);
        yield;
      }
    }
    if (staging.tunnelPlan) yield* buildTunnelsInto(group('tunnels'), staging.tunnelPlan, staging.bridgeColliders, data.source);
    /** How the track is laid, kept for the street layer, which draws its rails and sleepers
     * round the player (buildRailDetailInto); the bed and decks go in with the ground here. */
    let railContext: RailGeometryContext | null = null;
    if (nearbyRails.length && builtProfiles) {
      const plan = surfacePlan;
      const footprints = staging.tunnelFootprints;
      railContext = {
        profileOf: (rail) => builtProfiles.get(rail.id),
        groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()),
        onCarriageway: (x, z) => plan !== null && onCarriageway(plan, x, z),
        // Past a rail tunnel's mouth the line is under the hill, and nothing of it is drawn.
        skip: (rail, x, z) => rail.structure === 'tunnel' && footprints?.at(x, z)?.kind !== 'cutting',
        detail: { x: anchorX, z: anchorZ, radius: effective.buildingDistance },
      };
      yield* buildRailsInto(group('rails'), nearbyRails, { ...railContext, draw: 'bed' }, {
        groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()),
        isWater: (x, z) => isInAnyWater(x, z, data.water),
        isClear: (x, z, radius) => !isPointOnAnyRoad(x, z, visibleRoads, radius) && !isInsideAnyBuilding(x, z, data.buildings),
      }, staging.bridgeColliders, data.source, staging.fogCulled);
    }
    /** The track's corridor, which no lamp, post or tree stands in. A line under the hill
     * has none: the ground over a tunnel is anyone's. */
    const onTrack = nearbyRails.length ? createRailCorridorTest(nearbyRails.filter((rail) => rail.structure !== 'tunnel')) : null;
    /** The trees this build plants: drawn by the street layer, since the scattered ones are
     * fill and give way to the furniture it places. */
    let mappedTreesPlaced: TreePlacement[] = [];
    let scatteredTrees: TreePlacement[] = [];
    /** Everything paved the trees and the grass keep off: one array, which the road grid
     * both ask is memoized on. */
    const pavedWays = pavedWalks.length ? [...visibleRoads, ...pavedWalks] : visibleRoads;
    if (effective.treeInstances > 0) {
      yield;
      // Landuse is extruded terrain, so a tree has to stand on top of whatever polygon
      // it grows out of rather than at y=0. Scattered trees know their own polygon;
      // mapped ones are looked up against the same bounding-box profile the roads use.
      const groundAt = (point: LocalPoint) => terrainHeightAtXZIndexed(point.x, point.z, terrainIndex());
      // Individually mapped trees first, so the budget goes to the ones with real
      // positions before it is spent on scattered fill.
      mappedTreesPlaced = mappedTrees(data.objects, groundAt).slice(0, effective.treeInstances);
      // Scattered trees reach as far as the skyline, plus the drift allowance, so the edge
      // of the planting is under the same fog as the edge of the city however far the
      // player has got from this build's anchor; it used to stop at the street detail's
      // reach, which the thinner fog over a longer skyline would show. The budget is spent
      // nearest-first, so in a forest it runs out well inside this radius anyway.
      // The scatter clips cells rather than polygons, so a forest wrapping the anchor with
      // every vertex out of range still plants the ground around it.
      scatteredTrees = options.parks
        ? yield* scatterTrees(nearbyParks, {
          limit: effective.treeInstances - mappedTreesPlaced.length,
          groundHeight: groundAt,
          focus: {
            x: anchorX,
            z: anchorZ,
            radius: Math.min(MAX_TERRAIN_DRAW_DISTANCE, effective.skylineDistance + ANCHOR_DRIFT),
          },
          roads: pavedWays,
          buildings: data.buildings,
          water: data.water,
        })
        : [];
    }
    if (keepOut || onTrack) {
      // Out of the cuttings and off the track: nothing grows on a wall, in the road at its
      // foot, or between the rails.
      const open = keepOut;
      const clear = (tree: TreePlacement) => !(open?.contains(tree.x, tree.z) ?? false) && !(onTrack?.(tree.x, tree.z) ?? false);
      mappedTreesPlaced = mappedTreesPlaced.filter(clear);
      scatteredTrees = scatteredTrees.filter(clear);
    }
    let grassGround: GrassGround | null = null;
    if (effective.grassBlades) {
      yield;
      // Each polygon's colour and share of the city as its material is drawn with: at its
      // own middle, worked out the first time the grass is asked about it.
      const builtUpAt = (area: WorldArea) => {
        const ring = area.rings[0] ?? [];
        const centre = ring.length ? ringCentroid(ring) : { x: 0, z: 0 };
        return densityAt(density, centre.x, centre.z);
      };
      const open = keepOut;
      grassGround = yield* buildGrassGroundJob({
        areas: options.parks ? nearbyParks : [],
        areaColor: (area) => toneLanduse(area.kind, landuseColor(area), builtUpAt(area)),
        areaCityShare: (area) => landuseCityShare(area.kind, builtUpAt(area)),
        areaHeight: (area) => areaTerrainHeight(area, options.terrain),
        bareGround: options.ground
          ? {
            colorAt: (x, z, out) => { groundToneFor(densityAt(density, x, z), out); },
            cityShareAt: (x, z) => cityShare(densityAt(density, x, z)),
          }
          : null,
        groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()),
        roads: pavedWays,
        buildings: data.buildings,
        water: nearbyWater,
        plazas: data.plazas ?? [],
        // The sidewalks are the street layer's, which follows the player: whichever is on
        // screen when a texel is asked about (the grass is asked again when it changes).
        bare: (x, z) => (open?.contains(x, z) ?? false) || (onTrack?.(x, z) ?? false) || (pavements?.topAt(x, z) ?? null) !== null,
      });
    }
    let pitches: PlannedPitch[] = [];
    if (options.parks && nearbyParks.length) {
      yield;
      pitches = planSportsPitches(nearbyParks, data.objects);
      if (pitches.length) {
        const relief = terrainIndex();
        let markingsGeo = buildPitchMarkingsGeometry(
          pitches,
          (x, z) => terrainReliefEnvelopeAtXZIndexed(x, z, relief),
        );
        if (markingsGeo && relief.elevation) {
          const draped = yield* drapeOnLatticeJob(markingsGeo, relief.elevation, {
            absolute: false,
            within: fineBounds,
          });
          markingsGeo.dispose();
          markingsGeo = draped;
        }
        if (markingsGeo && markingsGeo.getAttribute('position').count > 0) {
          const material = new THREE.MeshStandardMaterial({
            color: 0xf4f2ea,
            roughness: 0.9,
            polygonOffset: true,
            polygonOffsetFactor: -2,
            polygonOffsetUnits: -2,
          });
          const mesh = new THREE.Mesh(markingsGeo, material);
          mesh.name = 'world:pitch-markings:lines';
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          mesh.renderOrder = 39;
          group('pitch-markings').add(mesh);
        } else {
          markingsGeo?.dispose();
        }
      }
    }
    return {
      data,
      surfaceCenter: buildAnchor,
      surfaceReach: roadDrawReach,
      visibleRoads,
      terrainProfile,
      terrainIndex,
      roadElevationProfiles: staging.roadElevationProfiles,
      mappedTrees: mappedTreesPlaced,
      scatteredTrees,
      railings,
      piers,
      fineBounds,
      surfacePlan,
      cuts,
      keepOut,
      onTrack,
      rails: railContext ? { lines: nearbyRails, context: railContext } : null,
      deckSidewalks,
      platforms: platformPlans,
      islands,
      crossings: crossingSites,
      grassGround,
      pitches,
    };
  }

  /**
   * The street layer: pavements, signals, shelters, lamps and their baked light, furniture,
   * post boxes, signs, neon and the trees, round `street.anchor` rather than round the
   * snapshot's anchor. The surfaces build it stands on (`context`) holds for the whole
   * snapshot, so this is rebuilt on its own as the player moves (updateStreetDetail), and
   * everything it placed behind them goes with the layer it replaces.
   */
  function* buildStreetInto(street: StreetBuild, context: StreetContext): BuildJob {
    const { data, visibleRoads, terrainIndex } = context;
    const { target, anchor: streetAnchor } = street;
    const { x: atX, z: atZ } = streetAnchor;
    if (context.rails) {
      yield* buildRailDetailInto(
        target,
        context.rails.lines,
        context.rails.context,
        streetAnchor,
        effective.buildingDistance,
        effective.skylineDistance + 120,
      );
    }
    const mappedTreesPlaced = context.mappedTrees;
    const scatteredTrees = context.scatteredTrees;
    // The lamps, signals, shelters, post boxes and furniture all walk the same roads, and
    // furniture also tests its clearance against them. One array for all five, because the
    // clearance grid is memoized on the array's identity: separately filtered copies built
    // the same road grid once per stage per rebuild. Selected per segment and padded by the
    // widest carriageway, so a long straight way whose ends both lie outside the draw
    // distance still keeps a bench placed beside its middle off its asphalt.
    /** Whether `road` is a deck rather than a street `distanceAlong` its length: what the
     * shelters and post boxes beside it ask before standing at ground level there. */
    const roadLiftedAt = (road: WorldRoad, distanceAlong: number): boolean => {
      const profile = context.roadElevationProfiles.get(road.id);
      return !!profile && sampleRoadLift(profile, distanceAlong, roadSurfaceElevation(road)) > ROAD_DECK_LIFT;
    };
    let streetRoadsCache: WorldRoad[] | null = null;
    const streetRoads = () => {
      // Not a tunnel's: its lamps and posts would line the hill over the tube.
      streetRoadsCache ??= visibleRoads.filter((road) => road.structure !== 'tunnel'
        && roadReaches(road, streetAnchor, effective.buildingDistance + MAX_ROAD_HALF_WIDTH));
      return streetRoadsCache;
    };
    // Clipped to the street's reach, like the lamps and shelters below and for the same
    // reason: the parapets are one merged mesh, so it is culled as a unit and every post in
    // it is redrawn into the shadow map whether or not it is anywhere near the light's
    // frustum. A railing is also fine detail nobody resolves at the full terrain radius.
    const nearRailings = context.railings
      .filter(({ along }) => along.some((points) => roadReaches({ id: '', kind: 'primary', width: 2, points: points as LocalPoint[] }, streetAnchor, effective.buildingDistance)));
    if (nearRailings.length) {
      yield;
      // Instanced, a prop per section, so a car can go through one (railingMeshes.ts).
      const batches = createRailingBatches(nearRailings.map(({ road, look, sections }) => ({ id: road.id, look, sections })));
      for (const batch of [batches.parapet, batches.guardrail]) {
        if (!batch) continue;
        target.add(batch.group);
        yield;
        street.props.push(...railingProps(batch, atX, atZ));
      }
    }
    // Piers inside the street's reach cast shadows like the railings; those beyond it go in
    // a batch of their own that does not, since a batch is drawn into the shadow map as a
    // unit and nothing out there is in the map's reach anyway. Without the far ones a
    // bridge seen across a bay floated until the player came within it.
    const nearPiers: BridgePier[] = [];
    const farPiers: BridgePier[] = [];
    const nearPierReachSq = effective.buildingDistance ** 2;
    for (const pier of context.piers) {
      ((pier.x - atX) ** 2 + (pier.z - atZ) ** 2 <= nearPierReachSq ? nearPiers : farPiers).push(pier);
    }
    if (nearPiers.length) target.add(createBridgePierMeshes(nearPiers, true));
    if (farPiers.length) target.add(createBridgePierMeshes(farPiers, false));
    /** What stands beside the roads this build, least freedom first, for every placement
     * after it to keep out of: see pavementOccupancy.ts. */
    const occupancy = new PavementOccupancy();
    // The carriageway first of all: nothing stands on it, a junction's rounded corner
    // and a turning head included, which no way's own strip covers.
    const { surfacePlan, keepOut, onTrack } = context;
    // And no tunnel cutting, where a lamp or a bench stands on the open air over the road,
    // and no track, where it stands between the rails.
    if (surfacePlan || keepOut || onTrack) {
      occupancy.paveSurface((x, z) => (surfacePlan !== null && onCarriageway(surfacePlan, x, z))
        || (keepOut?.contains(x, z) ?? false) || (onTrack?.(x, z) ?? false));
    }
    // A surveyed tree is where it is: every shelter, bench and post box below keeps out
    // of its trunk and its low crown, and every lamp out of its trunk and, where a step
    // along the kerb allows, its leaves. Usually a handful; sliced all the same.
    for (let index = 0; index < mappedTreesPlaced.length; index += 1) {
      if (index % TREES_PER_YIELD === 0) yield;
      occupancy.occupyTree(mappedTreesPlaced[index]);
    }
    /** What this build lit, kept for the lamp light map baked at the end of it. */
    let placedLamps: LampPlacement[] = [];
    let placedSigns: NeonSignPlacement[] = [];
    let placedNoSigns: NoSignPlacement[] = [];
    // Surveyed furniture first among the furniture: a bench, a lamp or a post box someone
    // mapped is where it is, and everything generated gives way to it.
    const nearObjects = options.streetFurniture
      ? data.objects.filter((object) => withinDrawDistance(object.point, atX, atZ, effective.buildingDistance))
      : [];
    occupyMappedObjects(occupancy, nearObjects);
    // Reserve doorway and stoop approach zones before placing signals, shelters, street
    // lights, benches, mailboxes, no-signs, parked cars, and scattered trees so street
    // props never spawn directly in front of doors.
    if (options.facades && data.buildings.length) {
      const doorShops = yield* storefrontMatchFor(data);
      const doorWalks = yield* walkablesFor(data, context.roadElevationProfiles);
      const cachedFacades = facadeRecordsFor(terrainIndex());
      const doorReach = effective.buildingDistance;
      const reserveDoor = (x: number, z: number, outX: number, outZ: number, width: number, stoopDepthMeters = 0) => {
        const doorRadius = Math.max(0.75, width * 0.5);
        const stoopReach = Math.max(0.55, stoopDepthMeters);
        occupancy.occupy(x + outX * (stoopReach * 0.5), z + outZ * (stoopReach * 0.5), Math.max(doorRadius, stoopReach * 0.5), 'door', { top: 2.5 });
        occupancy.occupy(x + outX * (stoopReach + 0.9), z + outZ * (stoopReach + 0.9), 0.75, 'door', { top: 2.5 });
      };
      let checked = 0;
      for (const building of data.buildings) {
        if ((building.minHeight ?? 0) > 0 || !building.rings[0]?.length) continue;
        if (!anyPointWithinDrawDistance(building.rings[0], atX, atZ, doorReach)) continue;
        const cached = cachedFacades.get(building.id);
        if (cached) {
          for (const wall of cached.walls) {
            if (!wall.door) continue;
            const along = wall.door.centerX - wall.width / 2;
            const dx = wall.centerX + Math.cos(wall.yaw) * along;
            const dz = wall.centerZ + Math.sin(wall.yaw) * along;
            reserveDoor(dx, dz, wall.outwardX, wall.outwardZ, wall.door.width, wall.doorstep?.depth ?? 0);
            if (wall.doorstep?.dogLeg) {
              const dl = wall.doorstep.dogLeg;
              occupancy.occupy(dl.center.x, dl.center.z, Math.max(0.75, dl.length * 0.5), 'door', { top: 2.5 });
            }
          }
        } else {
          const doors = resolvedDoorsFor(data, building, doorShops, doorWalks);
          for (const door of doors) reserveDoor(door.x, door.z, door.outwardX, door.outwardZ, door.width);
        }
        if (++checked % 80 === 0) yield;
      }
    }
    if (data.places?.length) {
      for (const place of data.places) {
        if (!withinDrawDistance(place.shop.center, atX, atZ, effective.buildingDistance + 30)) continue;
        const doorway = placeDoorway(place);
        occupancy.occupy(doorway.point.x + doorway.outward.x * 0.6, doorway.point.z + doorway.outward.z * 0.6, 1.0, 'door', { top: 2.5 });
        occupancy.occupy(doorway.point.x + doorway.outward.x * 1.8, doorway.point.z + doorway.outward.z * 1.8, 0.85, 'door', { top: 2.5 });
      }
    }
    /** Surveyed post boxes, kept ahead of the generated ones under the cap as well. */
    let mappedBoxes: MailboxPlacement[] = [];
    if (options.streetFurniture && (visibleRoads.length || data.objects.length)) {
      yield;
      mappedBoxes = keepNearest(mappedMailboxes(
        nearObjects.filter((object) => object.kind === 'post_box').map((object) => object.point),
        streetRoads(),
      ), streetAnchor, MAX_MAILBOXES);
      for (const box of mappedBoxes) occupancy.occupy(box.x, box.z, MAILBOX_FOOTPRINT, 'post_box', { top: MAILBOX_TOP });
    }
    if ((options.streetLights || options.streetFurniture) && visibleRoads.length) {
      // The clearance grids every stage below asks (spatialGrid.ts, memoized on the array),
      // each built in a slice of its own. The lamps' walk used to build them first; the
      // signals and the shelters come before it now, and the shelters' placement is one
      // unsliced call, so whichever asked first would have built them inside its own work.
      yield;
      isPointOnAnyRoad(0, 0, streetRoads(), 0);
      if (data.buildings.length) {
        yield;
        isInsideAnyBuilding(0, 0, data.buildings);
      }
      if (data.water.length) {
        yield;
        isInAnyWater(0, 0, data.water);
      }
    }
    /** The raised pavements' top where there is one, else the terrain: what a post, a
     * shelter or a bench by the kerb stands on. Only paving near the ground: a bridge's
     * sidewalk overhead is not where a bench under the bridge stands. */
    let pavementIndex: PavementIndex | null = null;
    /** The decks' sidewalks alone, for a deck lamp to stand on (streetLights.ts). */
    let deckPavements: PavementIndex | null = null;
    const streetGroundAt = (x: number, z: number): number => {
      const ground = terrainHeightAtXZIndexed(x, z, terrainIndex());
      const kerb = pavementIndex?.topAt(x, z, ground + STREET_FOOTING_REACH) ?? null;
      return kerb !== null && kerb > ground ? kerb : ground;
    };
    if (options.roads && surfacePlan) {
      yield;
      // The sidewalks of the tiles within the street's reach (sidewalks.ts): each planned
      // and laid the first time a layer comes near it, and kept on the tile after.
      const relief = terrainIndex();
      const pavingGround: SidewalkGround = {
        paving: {
          heightAt: (x, z) => terrainReliefEnvelopeAtXZIndexed(x, z, relief) + BACK_LIP,
          contoursIn: (box) => reliefContoursIn(box, relief, 0),
        },
        roadAt: (x, z) => roadReliefGradeAtXZ(x, z, CARRIAGEWAY_BASE_ELEVATION, relief),
      };
      const reach = effective.buildingDistance;
      const pieces: SidewalkPiece[] = [];
      for (const tile of surfacePlan.tiles) {
        const { box } = tile;
        const dx = Math.max(box.minX - atX, 0, atX - box.maxX);
        const dz = Math.max(box.minZ - atZ, 0, atZ - box.maxZ);
        if (dx * dx + dz * dz > reach * reach) continue;
        const planned = yield* planTileSidewalkJob(tile);
        // A pavement runs one sample into the dip at a cutting's head: stopped at its edge.
        const polygons = context.cuts && context.cuts.overlaps(box)
          ? differenceToPolygons(ringsToPaths(planned.flatMap((polygon) => [polygon.outer, ...polygon.holes])), context.cuts.pathsNear(box))
          : planned;
        yield;
        if (polygons.length === 0) continue;
        const drops = tileKerbDrops(tile);
        pieces.push(yield* tileSidewalkPieceJob(tile, polygons, pavingGround, terrainSignatureInBox(box.minX, box.maxX, box.minZ, box.maxZ, relief), drops));
        yield;
      }
      // The platforms within reach, laid as the paving is and stood on with it.
      const platformGround = {
        heightAt: (x: number, z: number) => terrainReliefEnvelopeAtXZIndexed(x, z, relief),
        contoursIn: (box: Box) => reliefContoursIn(box, relief, 0),
      };
      const platformsHere = context.platforms.filter((plan) => {
        const box = platformBox(plan);
        const dx = Math.max(box.minX - atX, 0, atX - box.maxX);
        const dz = Math.max(box.minZ - atZ, 0, atZ - box.maxZ);
        return dx * dx + dz * dz <= reach * reach;
      });
      for (const plan of platformsHere) {
        pieces.push(yield* platformPieceJob(plan, platformGround));
        yield;
      }
      // The refuge islands within reach, kerbed over the carriageway they stand in.
      for (const island of context.islands) {
        if (!withinDrawDistance(island, atX, atZ, reach)) continue;
        pieces.push(yield* islandSidewalkPieceJob(island, pavingGround.roadAt));
      }
      const built = yield* sidewalkGeometryJob(pieces);
      yield;
      // Laid on the ground's own triangles like the road beside it, its top and its kerb
      // both (latticeDrape.ts).
      const sampler = relief.elevation;
      let geometry = built;
      if (built && sampler) {
        yield;
        geometry = yield* drapeOnLatticeJob(built, sampler, { absolute: false, within: context.fineBounds });
        built.dispose();
      }
      /** A mesh of paving, white: the paving pattern's tint is the colour (withPavingPattern). */
      const pavingMesh = (pavingGeometry: THREE.BufferGeometry, name: string) => {
        const mesh = new THREE.Mesh(pavingGeometry, withPavingPattern(withLampPools(
          groundSurfaceMaterial({ color: 0xffffff, roughness: 0.93, dithering: GROUND_DITHERING }, effective.simpleLighting),
          lampPoolUniforms,
        )));
        mesh.name = name;
        // Ten centimetres of kerb: its shadow would be a dark line along every street
        // edge in the shadow map, for detail the map is too coarse to draw.
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        target.add(mesh);
        return mesh;
      };
      let groundIndex: PavementIndex | null = null;
      if (geometry) {
        pavingMesh(geometry, 'world:pavements');
        yield;
        // The platform edges' coping and line, laid on the ground as the paving is.
        const markings = platformMarkingsGeometry(platformsHere, (x, z) => terrainReliefEnvelopeAtXZIndexed(x, z, relief));
        if (markings) {
          let laid = markings;
          if (sampler) {
            yield;
            laid = yield* drapeOnLatticeJob(markings, sampler, { absolute: false, within: context.fineBounds });
            markings.dispose();
          }
          const mesh = new THREE.Mesh(laid, createPlatformMarkingMaterial());
          mesh.name = 'world:platform-markings';
          mesh.receiveShadow = true;
          target.add(mesh);
          yield;
        }
        // Built over the relief; what stands on it stands on the real ground under that.
        groundIndex = yield* buildSidewalkIndexJob(pieces, sampler ? (x, z) => sampler.heightAt(x, z) : undefined);
      }
      // The sidewalks on the decks within reach: on the decks' own heights, which stand on
      // their own datum, so laid as they were built rather than draped.
      const deckPieces = context.deckSidewalks.filter(({ top }) => {
        let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
        for (let at = 0; at < top.x.length; at += 1) {
          minX = Math.min(minX, top.x[at]); maxX = Math.max(maxX, top.x[at]);
          minZ = Math.min(minZ, top.z[at]); maxZ = Math.max(maxZ, top.z[at]);
        }
        const dx = Math.max(minX - atX, 0, atX - maxX);
        const dz = Math.max(minZ - atZ, 0, atZ - maxZ);
        return dx * dx + dz * dz <= reach * reach;
      });
      let deckIndex: PavementIndex | null = null;
      if (deckPieces.length) {
        yield;
        const deckGeometry = yield* sidewalkGeometryJob(deckPieces);
        if (deckGeometry) {
          pavingMesh(deckGeometry, 'world:pavements:decks');
          yield;
          deckIndex = yield* buildSidewalkIndexJob(deckPieces);
        }
      }
      deckPavements = deckIndex;
      pavementIndex = joinedPavementIndex(groundIndex, deckIndex);
      if (pavementIndex) street.pavements = pavementIndex;
    }
    if (options.streetLights && visibleRoads.length) {
      yield;
      // Signalised junctions ride the street-lighting toggle: they are lights on poles,
      // they scale with the same budget, and a player turning street lighting off to
      // claw back frames does not want a second, separate pole budget left running.
      //
      // Ahead of the lamps and the shelters: a junction's heads stand where the junction
      // is, so the furniture that can move is what moves.
      // The side traffic keeps to, read off the whole snapshot's carriageways rather than
      // the street's few, and right where they say too little to tell.
      const side = (yield* inferDrivingSideJob(data.roads)) ?? 'right';
      const junctionSignals = yield* findTrafficSignalsJob(
        streetRoads(),
        Math.min(MAX_TRAFFIC_SIGNALS, effective.streetLightInstances),
        side,
      );
      const nearCrossings = context.crossings.filter((site) => withinDrawDistance(site, atX, atZ, effective.buildingDistance));
      const crossingResult = nearCrossings.length
        ? yield* findCrossingSignalsJob(
          streetRoads(),
          junctionSignals,
          Math.min(MAX_CROSSING_SIGNALS, effective.streetLightInstances),
          side,
          {
            crossings: nearCrossings,
            canPlace: (x, z) => !isInsideAnyBuilding(x, z, data.buildings)
              && !isInAnyWater(x, z, data.water)
              && !occupancy.paved(x, z),
          },
        )
        : { vehicleSignals: [], pedestrianSignals: [], stopLines: [] };
      const allSignals = junctionSignals.concat(crossingResult.vehicleSignals);
      if (allSignals.length) {
        const signalIdOf = placedIds('traffic-signal');
        const grounded = standOnGround(allSignals, streetGroundAt).map((signal) => ({ ...signal, id: signalIdOf(signal) }));
        for (const head of grounded) occupancy.occupy(head.x, head.z, SIGNAL_FOOTPRINT, 'signal', { top: SIGNAL_TOP });
        street.trafficLights = createTrafficLights(grounded);
        grounded.forEach((head, index) => {
          street.signalIndexById.set(head.id, index);
          if (brokenLightIds.has(head.id)) street.trafficLights?.setLit(index, false);
        });
        target.add(street.trafficLights.group);
        street.props.push(...trafficSignalProps(street.trafficLights.group, grounded, atX, atZ));
      }
      if (crossingResult.pedestrianSignals.length) {
        const pedIdOf = placedIds('pedestrian-signal');
        const groundedPed = standOnGround(crossingResult.pedestrianSignals, streetGroundAt)
          .map((signal) => ({ ...signal, id: pedIdOf(signal) }));
        for (const head of groundedPed) occupancy.occupy(head.x, head.z, SIGNAL_FOOTPRINT, 'signal', { top: PEDESTRIAN_SIGNAL_TOP });
        street.pedestrianSignals = createPedestrianSignals(groundedPed);
        groundedPed.forEach((head, index) => {
          street.pedSignalIndexById.set(head.id, index);
          if (brokenLightIds.has(head.id)) street.pedestrianSignals?.setLit(index, false);
        });
        target.add(street.pedestrianSignals.group);
        street.props.push(...pedestrianSignalProps(street.pedestrianSignals.group, groundedPed, atX, atZ));
      }
    }
    /** Shelters already standing this build, for the light map's tubes. */
    let placedStops: BusStopPlacement[] = [];
    if (options.streetFurniture && visibleRoads.length) {
      yield;
      // Shelters ride the street-furniture toggle rather than the lighting one: their
      // tube is baked into a material colour, so turning them off buys back geometry,
      // not lights. Clipped to the building draw distance because an InstancedMesh is
      // culled as one unit and a 2km batch redraws every shelter into the shadow map.
      //
      // Ahead of the lamps: a shelter is four metres of pavement and a stop every 320m,
      // where a lamp post needs a step's room and has another every 45m.
      const layer = occupancy.layer();
      const stops = keepNearest(
        generateBusStops(streetRoads(), data.buildings, data.water, roadLiftedAt, layer),
        streetAnchor,
        MAX_BUS_STOPS,
        effective.buildingDistance,
      );
      layer.commit(stops);
      if (stops.length) {
        const grounded = standOnGround(stops, streetGroundAt);
        placedStops = grounded;
        street.busStops = createBusStopInstances(grounded);
        target.add(street.busStops.group);
        street.props.push(...busStopProps(street.busStops.group, grounded, atX, atZ));
      }
    }
    if (options.streetLights && visibleRoads.length && effective.streetLightInstances > 0) {
      yield;
      // Street-light count also pulls in under the render budget, but (unlike
      // buildings) only takes effect the next time surfaces rebuild — a data
      // stream/option change, not every frustum-check tick — since lamp posts are a
      // minor cost next to facades and don't need per-frame responsiveness.
      //
      // Clipped to the building draw distance, like the signals, shelters and post boxes:
      // an InstancedMesh is culled as one unit, so a batch reaching the full terrain
      // radius redraws every distant lamp into the shadow map. The cap then keeps the
      // lamps nearest the player — a road in range still runs on past the radius, and a
      // plain slice kept whichever lamps the walk happened to reach first.
      const layer = occupancy.layer();
      const walked = yield* generateStreetLightsJob(
        streetRoads(),
        data.buildings,
        {
          // The same two answers physics grounds a body on, so a post stands exactly on
          // the surface a player walking up to it stands on — the landuse extrusion
          // beside the road, or the deck itself where the road is a bridge.
          spacing: STREET_LAMP_SPACING,
          groundHeightAt: streetGroundAt,
          deckHeightAlong: (road, distanceAlong, across) => {
            const profile = context.roadElevationProfiles.get(road.id);
            return profile ? sampleRoadElevation(profile, distanceAlong, across) : null;
          },
          deckSidewalkAt: deckPavements
            ? (x, z, deck) => {
              const top = deckPavements!.topAt(x, z, deck + DECK_SIDEWALK_REACH);
              return top !== null && top >= deck - DECK_SIDEWALK_REACH ? top : null;
            }
            : undefined,
          water: data.water,
          occupancy: layer,
        },
      );
      // A lamp on each refuge island in reach, on the island's own top. Not put in the
      // occupancy: nothing else stands in the carriageway, and there it would crowd the
      // verge posts across the street from it (LAMP_MIN_SEPARATION).
      const onIslands = context.islands
        .filter((island) => withinDrawDistance(island, atX, atZ, effective.buildingDistance))
        .map((island) => {
          const lamp = islandLamp(island, 0);
          return { ...lamp, y: streetGroundAt(lamp.x, lamp.z) };
        });
      const lampIdOf = placedIds('street-light');
      const keptLights = keepNearest(walked.concat(onIslands), streetAnchor, effective.streetLightInstances, effective.buildingDistance);
      layer.commit(keptLights);
      const lights = keptLights.map((lamp) => ({ ...lamp, id: lampIdOf(lamp) }));
      placedLamps = lights;
      street.lamps = brokenLightIds.size ? lights.filter((lamp) => !brokenLightIds.has(lamp.id)) : lights;
      if (lights.length) {
        yield;
        // The halos ride the cinematic tier, like the light map: on the performance tier
        // the lamps keep their plain lenses and the frame keeps its overdraw.
        street.streetLights = createStreetLightInstances(lights, effective.cinematicMaterials);
        lights.forEach((lamp, index) => {
          street.lampIndexById.set(lamp.id, index);
          if (brokenLightIds.has(lamp.id)) street.streetLights?.setLit(index, false);
        });
        target.add(street.streetLights.group);
        street.props.push(...streetLightProps(street.streetLights.group, lights, atX, atZ));
      }
    }
    if (options.streetFurniture) {
      yield;
      const layer = occupancy.layer();
      const generated = yield* generateStreetFurniture(data, streetAnchor, effective.buildingDistance, layer, streetRoads(), effective.propDensity);
      layer.commit(generated);
      const objects = nearObjects.concat(generated);
      const groundAt = streetGroundAt;
      const objectInstances = createObjectInstances({ ...data, objects }, groundAt);
      target.add(objectInstances);
      street.props.push(...mappedObjectProps(objectInstances, objects, atX, atZ, groundAt));
      street.objects = objects.length;
      if (effective.secondaryDetails && (data.parks.length || nearObjects.length)) {
        yield;
        const parkedCars = placeParkedCars({
          parks: data.parks,
          objects: nearObjects,
          roads: streetRoads(),
          buildings: data.buildings,
          water: data.water,
          anchor: streetAnchor,
          radius: effective.buildingDistance,
          groundAt,
          occupancy,
        });
        const carGroup = createParkedCarInstances(parkedCars);
        if (carGroup) {
          target.add(carGroup);
          street.props.push(...parkedCarProps(carGroup, parkedCars, atX, atZ));
        }
      }
      if (context.pitches.length) {
        yield;
        const pitchEquipment = createPitchEquipmentGroup(
          context.pitches,
          streetAnchor,
          effective.buildingDistance,
          groundAt,
        );
        if (pitchEquipment) target.add(pitchEquipment);
      }
    }
    if (options.streetFurniture && (visibleRoads.length || data.objects.length)) {
      yield;
      // Same clipping as the shelters, and for the same reason: one InstancedMesh is
      // culled as a unit, so a batch that reaches past the buildings still redraws every
      // box into the shadow map. The surveyed boxes are already in the occupancy index, so
      // a generated box gives way to a real one rather than standing beside it, and they
      // keep their priority under the cap: generated boxes only fill what is left.
      const layer = occupancy.layer();
      const generated = keepNearest(
        generateMailboxes(streetRoads(), layer, data.buildings, data.water, roadLiftedAt),
        streetAnchor,
        MAX_MAILBOXES - mappedBoxes.length,
        effective.buildingDistance,
      );
      layer.commit(generated);
      const mailboxes = mappedBoxes.concat(generated);
      if (mailboxes.length) {
        const grounded = standOnGround(mailboxes, streetGroundAt);
        const mailboxInstances = createMailboxInstances(grounded);
        target.add(mailboxInstances);
        street.props.push(...mailboxProps(mailboxInstances, grounded, atX, atZ));
      }
    }
    if (features.noSigns && options.streetFurniture && visibleRoads.length) {
      yield;
      // After the furniture that has a job to do, which they give way to; before the
      // scattered trees, which give way to them. Clipped like the post boxes, for the
      // same reason: one batch is culled as a unit.
      const layer = occupancy.layer();
      const signs = keepNearest(
        generateNoSigns(streetRoads(), layer, data.buildings, data.water, roadLiftedAt),
        streetAnchor,
        MAX_NO_SIGNS,
        effective.buildingDistance,
      );
      layer.commit(signs);
      if (signs.length) {
        const boardIdOf = placedIds('no-sign');
        const grounded = standOnGround(signs, streetGroundAt).map((sign) => ({ ...sign, id: boardIdOf(sign) }));
        placedNoSigns = grounded;
        street.boards = brokenLightIds.size ? grounded.filter((sign) => !brokenLightIds.has(sign.id)) : grounded;
        street.noSigns = createNoSigns(grounded);
        grounded.forEach((sign, index) => {
          street.boardIndexById.set(sign.id, index);
          if (brokenLightIds.has(sign.id)) street.noSigns?.setLit(index, false);
        });
        target.add(street.noSigns.group);
        street.props.push(...noSignProps(street.noSigns.group, grounded, atX, atZ));
      }
    }
    if (mappedTreesPlaced.length || scatteredTrees.length) {
      // The scattered trees last of all the things on the ground, because they are fill: a
      // wood planted to the kerb gives way to the lamps, shelters and benches placed in it,
      // where dodging the wood had left a forest road's lamps standing inside the spruces,
      // every spot along the kerb as deep in a skirt as the next.
      const trees = mappedTreesPlaced.slice();
      for (let index = 0; index < scatteredTrees.length; index += 1) {
        if (index % TREES_PER_YIELD === 0) yield;
        if (occupancy.treeStandsClear(scatteredTrees[index])) trees.push(scatteredTrees[index]);
      }
      if (trees.length) {
        yield;
        const treeInstances = createTreeInstances(trees);
        target.add(treeInstances);
        street.props.push(...treeProps(treeInstances, trees, atX, atZ));
        // A slice of its own: about 3ms at the high tier's 6000 trees, which on top of the
        // instancing above would be one dropped frame. Closed by a yield of its own too, since
        // with the stages after it switched off the buildings' first slice came next.
        yield;
        street.treeCrowns = buildCrownIndex(trees);
        yield;
      }
    }
    if (features.neonSigns && options.streetFurniture && data.objects.length && data.buildings.length) {
      yield;
      // Clipped to the *building* draw distance, not the terrain one: a sign hangs on a
      // facade, so it has nothing to hang on past the point buildings stop being drawn.
      // The cap keeps the signs nearest the player rather than the first shops by id.
      const shops = yield* storefrontMatchFor(data);
      const streets = options.facades ? yield* carriagewaysFor(data) : null;
      const walks = options.facades ? yield* walkablesFor(data, context.roadElevationProfiles) : null;
      const signs = yield* generateNeonSignsJob(
        data.objects.filter((object) => withinDrawDistance(object.point, atX, atZ, effective.buildingDistance)),
        data.buildings,
        MAX_NEON_SIGNS,
        streetAnchor,
        {
          storefronts: shops,
          // Without facades every building is a box and has no fascia to hang on.
          facadeFor: streets && walks ? (building) => facadeRecordFor(data, building, shops, streets, walks) : undefined,
        },
      );
      placedSigns = signs;
      for (const sign of signs) if (sign.fascia) street.signBoards.add(sign.fascia);
      if (signs.length) {
        street.neonSigns = createNeonSigns(signs);
        target.add(street.neonSigns.group);
      }
    }
    // Last, because it bakes what every stage above placed: the lamps' pools, plus the
    // shelters' tubes and the neon spill where those were built. With the Lamp light setting
    // off the street keeps the flat fill and never pays the texture fetch (the shaders skip
    // it while no map is bound).
    if (effective.lampLightTexel > 0
      && (placedLamps.length || placedStops.length || placedSigns.length || placedNoSigns.length)) {
      yield;
      const groundAt = (x: number, z: number) => terrainHeightAtXZIndexed(x, z, terrainIndex());
      const activeLamps = street.lamps;
      const activeBoards = street.boards;
      const sources = streetLampSources(activeLamps)
        .concat(shelterLightSources(placedStops), neonSpillSources(placedSigns, groundAt), noSignSpillSources(activeBoards));
      const map = yield* splatLampLightJob(
        sources,
        lampLightRect(streetAnchor, effective.buildingDistance, effective.lampLightTexel),
        // Coverage stays keyed to all placed lamps, including knocked-over ones, so a
        // dark broken street does not revert to the flat fill outside coverage.
        lampCoverageRadius(placedLamps, streetAnchor, effective.streetLightInstances, effective.buildingDistance),
      );
      street.lampLight = createLampLightBinding(map);
      // The same lights, as things a body can stand in the way of (lightShadows.ts).
      street.lightShadows = createLightShadows(lampShadowSources(activeLamps).concat(signShadowSources(activeBoards)));
      target.add(street.lightShadows.group);
    }
  }

  /** Compiles each of `objects` in a slice of its own: a layer of a few hundred meshes is
   * a few milliseconds of program lookups even when every program already exists. */
  function* warmShadersJob(objects: readonly THREE.Object3D[]): BuildJob {
    for (const object of objects) {
      if (!shaderWarmup) return;
      yield;
      shaderWarmup(object);
    }
  }

  /** Whether the street layer on screen still covers the player: the one a streamed world
   * is swapped in under, until its own is built. Measured from what it was built round, not
   * from where the player was asked it from: a fast player's is built well ahead. */
  const streetLayerUp = (): boolean => !!streetAt && root.children.some((child) => child.name === STREET_LAYER);
  const streetShownNear = (): boolean => {
    if (!streetLayerUp()) return false;
    return Math.hypot(anchorX - streetAt!.x, anchorZ - streetAt!.z) <= effective.buildingDistance;
  };

  /**
   * Where the next street layer is built round: STREET_LEAD_FRACTION of its reach ahead of
   * the player, along the way they came since the last one was asked for (`streetFrom`).
   * Round the player themselves when there is no last one, or it is too far off to say
   * which way they are going (a teleport).
   */
  /**
   * What a surfaces build is centred on: the player, or ahead of a fast one by the way they
   * have come since the last build began (streamLeadMeters). A streamed snapshot takes some
   * seconds to build and go in; at 150 m/s, built round where the player was, it went in
   * with them 600 m along, most of the way to the edge of its roads with the fog showing
   * where they stopped. Ahead, no further than its roads still reach past the sight line
   * behind: a player who turns round must not see them end.
   */
  /** Main-road and bridge draw reach from the build anchor: stays inside groundMesh's
   * FINE_REACH (1600m) while clearing fog opaque depth plus restream drift without draping
   * fog-hidden kilometres on short-fog Performance preset. */
  const effectiveRoadDrawReach = (): number => {
    const fogDepth = fogOpaqueDepth(scene.fog as THREE.Fog | THREE.FogExp2 | null);
    if (Number.isFinite(fogDepth)) {
      const wanted = Math.max(effective.skylineDistance + ANCHOR_DRIFT + 200, Math.ceil(fogDepth) + ANCHOR_DRIFT);
      return Math.min(1_600, wanted);
    }
    return MAX_TERRAIN_DRAW_DISTANCE;
  };

  const surfaceCentre = (): LocalPoint => {
    const here = { x: anchorX, z: anchorZ };
    const from = surfacesFrom;
    surfacesFrom = here;
    if (!from) return here;
    const dx = anchorX - from.x;
    const dz = anchorZ - from.z;
    const moved = Math.hypot(dx, dz);
    // Too little to say which way the road goes, or a jump no vehicle makes.
    const drawReach = effectiveRoadDrawReach();
    if (!(moved > SURFACE_DIRECTION_MIN_METERS) || moved > drawReach * 2) return here;
    const behind = drawReach - effective.skylineDistance - SURFACE_LEAD_MARGIN;
    const lead = Math.min(streamLeadMeters(travelSpeed), Math.max(0, behind)) / moved;
    return { x: anchorX + dx * lead, z: anchorZ + dz * lead };
  };

  const streetTarget = (): { at: LocalPoint; from: LocalPoint } => {
    const from = { x: anchorX, z: anchorZ };
    if (!streetFrom) return { at: from, from };
    const dx = anchorX - streetFrom.x;
    const dz = anchorZ - streetFrom.z;
    const moved = Math.hypot(dx, dz);
    const reach = effective.buildingDistance;
    if (!(moved > 0) || moved > reach * 2) return { at: from, from };
    const ahead = Math.min(reach * STREET_MAX_LEAD_FRACTION, Math.max(reach * STREET_LEAD_FRACTION, travelSpeed * STREET_LEAD_SECONDS));
    // No further ahead than twice the way the direction was read over: a few metres of
    // movement say little about where the road goes on.
    const lead = Math.min(moved * 2, ahead) / moved;
    return { at: { x: anchorX + dx * lead, z: anchorZ + dz * lead }, from };
  };

  /**
   * Rebuilds the world into a detached group and swaps it in only once it is finished.
   * The world on screen is never partially torn down: either the old one is showing or
   * the new one is, with no frame in between where the city is half missing. That is
   * what makes it safe to spread the work over several frames.
   *
   * A streamed world goes in before its street layer is built: the ground, roads, water
   * and buildings are swapped in under the street layer on screen, which stays up until
   * the new world's own replaces it, built next in the same job. Built first and swapped
   * in with the rest, it held every streamed world back by a third of its build; while
   * driving fast, by a few hundred metres. A first world, or one after a teleport, has no
   * street layer near the player to keep up, and builds its own before it goes in, as
   * before.
   */
  /**
   * Hands a staged world's buffers to the GPU over a few frames before it goes in, rather
   * than all in the frame it first appears in: a world is some 20 MB of vertices and
   * indices, which three uploads in whatever frame first draws each mesh, and a streamed
   * world going in every few seconds at speed made that a long frame every few seconds.
   *
   * Three uploads a mesh as it lists it for a frame, before it draws, and draws nothing
   * of a geometry whose draw range is empty. So the staged root stands in the scene with
   * every draw range emptied and every mesh hidden, and a few megabytes' worth of its
   * meshes are shown each frame: listed, uploaded, not drawn. A mesh out of the camera's
   * view is not listed, and goes up when it is first drawn, as before.
   *
   * Only while frames are being drawn: under the loading curtain, in Node and in the
   * tests none are, and after UPLOAD_PATIENCE pumps without one it stops waiting.
   */
  function* uploadStagedJob(target: THREE.Object3D): Generator<void, void, void> {
    const meshes: Array<THREE.Mesh | THREE.Line | THREE.Points> = [];
    target.traverseVisible((object) => {
      if ((object as THREE.Mesh).isMesh || (object as THREE.Line).isLine || (object as THREE.Points).isPoints) {
        meshes.push(object as THREE.Mesh);
      }
    });
    if (!meshes.length) return;
    const counted = new Set<object>();
    const bytesOf = (mesh: THREE.Mesh | THREE.Line | THREE.Points): number => {
      let bytes = 0;
      const add = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null | undefined) => {
        if (!attribute) return;
        const array = (attribute as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
          ? (attribute as THREE.InterleavedBufferAttribute).data.array
          : (attribute as THREE.BufferAttribute).array;
        if (counted.has(array)) return;
        counted.add(array);
        bytes += (array as ArrayLike<number> & { byteLength: number }).byteLength;
      };
      for (const attribute of Object.values(mesh.geometry.attributes)) add(attribute);
      add(mesh.geometry.index);
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
        add((mesh as THREE.InstancedMesh).instanceMatrix);
        add((mesh as THREE.InstancedMesh).instanceColor);
      }
      return bytes;
    };
    const batches: Array<typeof meshes> = [[]];
    let batchBytes = 0;
    for (const mesh of meshes) {
      const bytes = bytesOf(mesh);
      if (batchBytes > 0 && batchBytes + bytes > UPLOAD_BYTES_PER_FRAME) {
        batches.push([]);
        batchBytes = 0;
      }
      batches[batches.length - 1].push(mesh);
      batchBytes += bytes;
    }
    const ranges = new Map<THREE.BufferGeometry, number>();
    for (const mesh of meshes) {
      mesh.visible = false;
      if (!ranges.has(mesh.geometry)) {
        ranges.set(mesh.geometry, mesh.geometry.drawRange.count);
        mesh.geometry.drawRange.count = 0;
      }
    }
    scene.add(target);
    try {
      for (const batch of batches) {
        for (const mesh of batch) mesh.visible = true;
        const seen = framesDrawn;
        for (let waited = 0; framesDrawn === seen && waited < UPLOAD_PATIENCE; waited += 1) {
          scheduler.endPump();
          yield;
        }
        for (const mesh of batch) mesh.visible = false;
        // No frame is being drawn: the first that is uploads the rest.
        if (framesDrawn === seen) break;
      }
    } finally {
      scene.remove(target);
      for (const mesh of meshes) mesh.visible = true;
      for (const [geometry, count] of ranges) geometry.drawRange.count = count;
    }
  }

  function* rebuildAllJob(data: WorldData, streamed: boolean): BuildJob {
    const staging: SurfaceBuild = {
      target: new THREE.Group(),
      anchored: [],
      waterMaterials: [],
      roadMaterials: new Map<string, THREE.ShaderMaterial>(),
      bridgeColliders: [],
      stairs: null,
      fogCulled: [],
      builtCounts: emptyBuildCounts(),
      roadElevationProfiles: new Map(),
      tunnelPlan: null,
      tunnelFootprints: null,
      railways: [],
    };
    staging.target.name = `world:${data.source}`;
    let renderer: NackaFacadeRenderer | null = null;
    let street: StreetBuild | null = null;
    let committed = false;
    const version = effectiveVersion;
    try {
      // Before the surfaces, and the seconds they take: this snapshot's colliders are
      // already live, so the cells it brings in get their buildings on screen now rather
      // than when the full build commits.
      yield* coverSkylineFor(data, computeNearTier());
      const context = yield* buildSurfacesInto(staging, data);
      // Asked now, not when the job began: the player has been moving the whole time the
      // surfaces took.
      // A streamed world goes in under whatever street layer is up, near or not: at speed
      // the one on screen is always behind the player, and building the new one first held
      // each world back by one to six seconds (4.2-9.5 s builds against 2.5-3.3 s, at
      // 150 m/s into the city, `pnpm perf:stream`), with the player past the end of the
      // last one's roads meanwhile. The lamps and pavements follow it in the same job.
      const keepStreet = streetShownNear() || (streamed && streetLayerUp());
      if (!keepStreet) {
        const { at, from } = streetTarget();
        street = createStreetBuild(at, from, options.streetFurniture ? data.objects.length : 0);
        staging.target.add(street.target);
        yield* buildStreetInto(street, context);
      }
      yield* warmShadersJob([
        ...staging.target.children.filter((child) => child !== street?.target),
        ...(street?.target.children ?? []),
        // Compiled with the first build that has it on, which the switch turning it on
        // starts, rather than on the frame it is first drawn.
        ...(effective.grassBlades && !grassWarmed ? [grass.group] : []),
      ]);

      const near = computeNearTier();
      const visible = near.buildings;
      const layer = new THREE.Group();
      layer.name = BUILDINGS_LAYER;
      staging.target.add(layer);
      renderer = createBuildingsRenderer(layer, near.x, near.z);
      // Lettered round the signs of the street layer it goes in with; under a kept one, the
      // one built next marks the layer for a rebuild if its signs differ near enough to
      // matter (rebuildStreetJob).
      yield* buildBuildingsInto(layer, renderer, visible, street?.signBoards ?? signBoards, staging.roadElevationProfiles, {
        x: near.x,
        z: near.z,
        radius: near.radius,
      });
      yield* warmShadersJob([layer]);
      yield* ensureSkylineFor(data, near);
      staging.builtCounts.buildings = options.buildings || options.facades ? visible.length : 0;
      yield* uploadStagedJob(staging.target);

      let kept: THREE.Object3D | null = null;
      if (street) disposeRoot();
      else kept = disposeRootKeepingStreet();
      root = staging.target;
      if (kept) root.add(kept);
      facadeRenderer = renderer;
      roadMaterials = staging.roadMaterials;
      waterMaterials = staging.waterMaterials;
      bridgeColliders = staging.bridgeColliders;
      stairs = staging.stairs;
      fogCulled = staging.fogCulled;
      builtCounts = { ...staging.builtCounts, objects: builtCounts.objects };
      roadElevationProfiles = staging.roadElevationProfiles;
      tunnelPlan = staging.tunnelPlan;
      tunnelFootprints = staging.tunnelFootprints;
      railways = staging.railways;
      if (street) adoptStreet(street);
      streetContext = context;
      grass.setGround(context.grassGround);
      if (!grass.group.parent) scene.add(grass.group);
      if (effective.grassBlades && shaderWarmup) grassWarmed = true;
      note('build', () => `full rebuild swapped in: ${jobTiming()}; ${builtCounts.roads} roads, `
        + `${builtCounts.parks} parks, ${builtCounts.water} water, ${builtCounts.buildings} buildings near; `
        + (street ? `street round ${spot(street.anchor.x, street.anchor.z)}: ${streetSummary(street)}` : 'the street layer on screen stays up until its own is built'));
      groundAnchored.length = 0;
      groundAnchored.push(...staging.anchored);
      // The anchor may have moved several times while this was building — the ground
      // and water fallback planes have to land where the camera is *now*, not where it
      // was when they were created.
      for (const object of groundAnchored) object.position.set(anchorX, object.position.y, anchorZ);
      scene.add(root);
      lastNearKey = near.key;
      lastDetailAnchorX = near.x;
      lastDetailAnchorZ = near.z;
      nearCells = near.cells;
      nearLodX = near.x;
      nearLodZ = near.z;
      nearLodRadius = near.radius;
      applySkylineVisibility();
      skylinePlanned = false;
      forceRebuild = version !== effectiveVersion;
      committed = true;
      revision += 1;
      refreshSceneLighting();
      refreshAnimation();
    } finally {
      rebuildingAll = false;
      if (!committed) {
        note('build', () => `full rebuild abandoned after ${scheduler.stepsRun()} slices`);
        renderer?.dispose();
        disposeMeshesIn(staging.target);
        street?.lampLight?.texture.dispose();
      }
    }
    if (street || !streetContext) return;
    // Hand the frame back once after swapping in the new world so the next pump can
    // fill any missing skyline cells round the player before starting the street layer.
    yield;
    // The new world's street layer, as the player moving on would have it rebuilt. From
    // here a newer snapshot cancels only this.
    const { at, from } = streetTarget();
    pendingStreet = true;
    yield* rebuildStreetJob(streetContext, at, from);
    // The buildings went in lettered round the signs of the street layer kept over them; if
    // this one's differ on a building drawn in full, they follow it now, in the same job,
    // rather than leaving a band blank or lettered under a sign until the next check.
    if (!forceRebuild) return;
    const near = computeNearTier();
    pendingNearKey = near.key;
    pendingNearCells = near.cells;
    // Taken up by this job (see updateVisibleBuildings).
    forceRebuild = false;
    yield* rebuildBuildingsJob(near, true);
  }

  /**
   * Builds the street layer again round `at` and swaps it in for the one on screen, which
   * stays up until then: the same staging discipline as rebuildAllJob, for the street
   * layer alone, against the committed surfaces build it was asked for.
   */
  function* rebuildStreetJob(context: StreetContext, at: LocalPoint, from: LocalPoint): BuildJob {
    const street = createStreetBuild(at, from, options.streetFurniture ? context.data.objects.length : 0);
    const firstStep = scheduler.stepsRun();
    let committed = false;
    try {
      yield* buildStreetInto(street, context);
      yield* warmShadersJob([...street.target.children]);
      // A newer snapshot cancels this job when it starts, so this is a guard, not a path.
      if (streetContext !== context) return;
      const boards = signBoards;
      disposeStreetLayer();
      root.add(street.target);
      adoptStreet(street);
      // Its pavements are what the grass keeps off.
      grass.refresh();
      // The facades letter every shop band but those with a sign over them, and were drawn
      // against the signs this layer replaces.
      const boardsChanged = boardsChangedNearby(boards, street.signBoards);
      if (boardsChanged) forceRebuild = true;
      note('build', () => `street layer swapped in round ${spot(at.x, at.z)}: ${jobTiming()}; ${streetSummary(street)}`
        + (boardsChanged ? '; a sign came or went on a building drawn in full, the buildings layer follows' : ''));
      committed = true;
      streetSteps = Math.max(1, scheduler.stepsRun() - firstStep);
      revision += 1;
      refreshSceneLighting();
      refreshAnimation();
    } finally {
      pendingStreet = false;
      if (!committed) {
        note('build', () => `street layer abandoned after ${scheduler.stepsRun() - firstStep} slices`);
        disposeMeshesIn(street.target);
        street.lampLight?.texture.dispose();
      }
    }
  }

  /** Same staging discipline as rebuildAllJob, for the buildings layer alone. */
  /** `forced`: started for forceRebuild, which it gives back if it is abandoned before it
   * goes in. */
  function* rebuildBuildingsJob(near: NearTier, forced = false): BuildJob {
    const visible = near.buildings;
    const layer = new THREE.Group();
    layer.name = BUILDINGS_LAYER;
    const renderer = createBuildingsRenderer(layer, near.x, near.z);
    let committed = false;
    const version = effectiveVersion;
    try {
      yield* buildBuildingsInto(layer, renderer, visible, signBoards, roadElevationProfiles, {
        x: near.x,
        z: near.z,
        radius: near.radius,
      });
      yield* warmShadersJob([layer]);
      if (currentData) yield* ensureSkylineFor(currentData, near);
      builtCounts = { ...builtCounts, buildings: options.buildings || options.facades ? visible.length : 0 };
      disposeBuildingsLayer();
      facadeRenderer = renderer;
      root.add(layer);
      lastNearKey = near.key;
      lastDetailAnchorX = near.x;
      lastDetailAnchorZ = near.z;
      nearCells = near.cells;
      nearLodX = near.x;
      nearLodZ = near.z;
      nearLodRadius = near.radius;
      applySkylineVisibility();
      skylinePlanned = false;
      forceRebuild = version !== effectiveVersion;
      committed = true;
      revision += 1;
      refreshSceneLighting();
      note('build', () => `buildings layer swapped in: ${jobTiming()}; ${visible.length} buildings in ${near.cells.size} cells`);
    } finally {
      pendingNearKey = null;
      pendingNearCells = null;
      if (!committed) {
        // Whatever replaces it clears this again if it is another buildings layer.
        if (forced) forceRebuild = true;
        note('build', () => `buildings layer abandoned after ${scheduler.stepsRun()} slices`);
        renderer.dispose();
        disposeMeshesIn(layer);
      }
    }
  }

  const startRebuildAll = (data: WorldData, rebuild: RebuildOptions | undefined, reason: string) => {
    note('build', () => `full rebuild started (${reason}${rebuild?.incremental ? '' : ', blocking'}): `
      + `${data.roads.length} roads, ${data.buildings.length} buildings, ${data.parks.length} parks, `
      + `${data.water.length} water, ${data.objects.length} objects, round ${spot(anchorX, anchorZ)}`);
    estimatedSteps = estimateBuildSteps(data);
    inputCounts = inputBuildCounts(data);
    // Flags are raised *after* start, because start cancels whatever was in flight and
    // that job's own cleanup runs synchronously inside the call.
    scheduler.start(rebuildAllJob(data, rebuild?.queue === true));
    rebuildingAll = true;
    if (!rebuild?.incremental) scheduler.flush();
  };

  /**
   * Starts a street layer round the player once they are far enough from where the last
   * was asked for (STREET_REBUILD_FRACTION), if nothing else is building. Behind a full
   * rebuild, which builds a street layer of its own, and behind the buildings layer, which
   * is the one with less of its reach to spare. Asked by the runtime's check and again by
   * `pump` the moment the scheduler is free: past about 100 m/s the near tier moved at
   * every check, its rebuild was always the one in flight when the street asked, and the
   * street layer was never rebuilt between two snapshots.
   */
  const startStreetIfDue = (): boolean => {
    if (rebuildingAll || pendingStreet || !streetContext || !streetFrom || scheduler.isBusy()) return false;
    const moved = Math.hypot(anchorX - streetFrom.x, anchorZ - streetFrom.z);
    if (!(moved > effective.buildingDistance * STREET_REBUILD_FRACTION)) return false;
    const { at, from } = streetTarget();
    note('build', () => `street layer started: player ${Math.round(moved)} m from where the last was asked for, `
      + `building round ${spot(at.x, at.z)}, ${Math.round(Math.hypot(at.x - from.x, at.z - from.z))} m ahead`);
    estimatedSteps = streetSteps;
    scheduler.start(rebuildStreetJob(streetContext, at, from));
    pendingStreet = true;
    return true;
  };

  /** Starts on the snapshot `replace` queued, once nothing else is building. */
  const startQueued = (): boolean => {
    const next = queuedData;
    if (!next || scheduler.isBusy()) return false;
    queuedData = null;
    currentData = next;
    skylinePlanned = false;
    startRebuildAll(next, { incremental: true, queue: true }, `new ${next.source} snapshot, queued behind the last build`);
    return true;
  };

  return {
    replace(data, rebuild) {
      if (rebuild?.queue && rebuild.incremental && scheduler.isBusy()) {
        if (queuedData) note('build', () => 'a newer snapshot replaces the one queued, which never started');
        queuedData = data;
        // Replan immediately so missing skyline cells in the newly entered area build
        // right away alongside their physics colliders instead of waiting for the queue.
        skylinePlanned = false;
        return;
      }
      queuedData = null;
      currentData = data;
      skylinePlanned = false;
      startRebuildAll(data, rebuild, `new ${data.source} snapshot`);
      if (!rebuild?.incremental) flushSkyline();
    },
    pump(budgetMs) {
      const budget = Math.max(0, budgetMs);
      const now = performance.now();
      const deadline = now + budget;
      // The grass first, and a small share: what it works out is the ground under the
      // player's feet, and at a run it is a strip of texels a frame.
      const building = scheduler.isBusy() || queuedData !== null;
      grass.fill(Math.min(building ? GRASS_FILL_BUSY_MS : GRASS_FILL_MS, budget));
      // Reserve the scheduler's share up front when a build is active so a forced
      // collider-reach skyline cell cannot overrun the deadline and starve an in-flight
      // buildings or street job down to one slice per frame, while still letting missing
      // skyline cells inside collider reach appear on the very same frame.
      const skylineFraction = pendingStreet ? 0.25 : 0.5;
      let busy = false;
      if (scheduler.isBusy()) {
        const schedulerShare = Math.max(0, deadline - performance.now()) * (1 - skylineFraction);
        busy = scheduler.pump(schedulerShare);
      }
      const missingShare = Math.min(MISSING_SKYLINE_BUDGET_MS, Math.max(0, deadline - performance.now()));
      pumpMissingSkyline(performance.now() + missingShare);
      if (busy && performance.now() < deadline) {
        busy = scheduler.pump(deadline - performance.now());
      } else if (!busy && scheduler.isBusy()) {
        busy = scheduler.pump(Math.max(0, deadline - performance.now()));
      }
      // What was waiting for the scheduler: if the player stepped/teleported outside the
      // active street layer while still inside already-built surfaces, fill the fast local
      // street layer (pavements, lamps, signals, rail sleepers) before starting a full
      // queued surfaces rebuild.
      const streetMissingWithinSurfaces = !streetShownNear()
        && !!streetContext
        && Math.hypot(anchorX - streetContext.surfaceCenter.x, anchorZ - streetContext.surfaceCenter.z) <= streetContext.surfaceReach;
      if (!busy && ((streetMissingWithinSurfaces && startStreetIfDue()) || startQueued() || startStreetIfDue())) {
        busy = performance.now() < deadline ? scheduler.pump(deadline - performance.now()) : true;
      }
      // Remaining stale or hidden skyline cells build once the scheduler is idle.
      if (!busy) pumpSkyline(deadline, true);
      return busy;
    },
    isBuilding() {
      return scheduler.isBusy() || queuedData !== null;
    },
    streetLayerCoversAnchor: () => streetShownNear(),
    revision: () => revision,
    buildProgress() {
      if (!scheduler.isBusy()) return 1;
      return Math.min(0.99, scheduler.stepsRun() / Math.max(1, estimatedSteps));
    },
    buildDiagnostics() {
      const diagnostics = scheduler.diagnostics();
      return {
        generationId: diagnostics.generationId,
        estimatedSlices: estimatedSteps,
        finishedSlices: diagnostics.finishedSlices,
        worstSliceMs: diagnostics.worstSliceMs,
        elapsedMs: diagnostics.elapsedMs,
        complete: diagnostics.complete,
        replacementCount: diagnostics.replacementCount,
        sliceHistogram: diagnostics.sliceHistogram,
        input: { ...inputCounts },
        built: { ...builtCounts },
      };
    },
    setRenderOptions(nextOptions, rebuild) {
      options = { ...nextOptions };
      effective = resolveEffectiveRenderQuality(options, budgetScale);
      grass.setEnabled(effective.grassBlades);
      effectiveVersion += 1;
      // The ground a cell stands on follows the terrain settings: every built cell is
      // stale, though each stays up until it is rebuilt.
      skylineEpoch += 1;
      skylinePlanned = false;
      // A snapshot waiting its turn is the one to build with the new options.
      if (queuedData) {
        currentData = queuedData;
        queuedData = null;
      }
      if (currentData) startRebuildAll(currentData, rebuild, 'render options changed');
      if (!rebuild?.incremental) flushSkyline();
    },
    setAnchor(x, z) {
      anchorX = x;
      anchorZ = z;
      grass.setFocus(x, z);
      for (const object of groundAnchored) object.position.set(x, object.position.y, z);
    },
    setTravelSpeed(metresPerSecond) {
      travelSpeed = Number.isFinite(metresPerSecond) ? Math.max(0, metresPerSecond) : 0;
    },
    updateVisibleBuildings(rebuild) {
      if (!currentData) return;
      // A full rebuild already covers this layer, and starting a partial one would
      // cancel it — losing everything it had staged, over and over, so a world streamed
      // while driving could never finish. A street layer in flight is let finish for the
      // same reason; this check comes round again four times a second.
      if (rebuildingAll || pendingStreet) return;
      const near = computeNearTier();
      const detailMoved = Math.hypot(near.x - lastDetailAnchorX, near.z - lastDetailAnchorZ) > FACADE_DETAIL_RADIUS * 0.4;
      const pendingMatches = near.key === pendingNearKey
        && Math.hypot(near.x - pendingDetailAnchorX, near.z - pendingDetailAnchorZ) <= FACADE_DETAIL_RADIUS * 0.4;
      if (!forceRebuild && ((near.key === lastNearKey && !detailMoved) || pendingMatches)) return;
      // Moving across a cell edge while a buildings rebuild is already in flight used to
      // cancel and discard it every 250ms, starving both near facades and the skyline.
      // Let an overlapping build finish and commit; still replace immediately on a
      // budget/sign change or a far jump with no overlapping cells.
      if (!forceRebuild && pendingNearCells && rebuild?.incremental) {
        let overlaps = false;
        for (const key of near.cells) {
          if (pendingNearCells.has(key)) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) return;
      }
      note('build', () => `buildings layer started (${forceRebuild ? 'budget or signs changed' : 'near tier moved'}): `
        + `${near.buildings.length} buildings in ${near.cells.size} cells round ${spot(anchorX, anchorZ)}`
        + (pendingNearKey !== null ? ', replacing one in flight' : ''));
      estimatedSteps = Math.ceil(near.buildings.length / FACADE_RECORD_CHUNK)
        + Math.ceil(near.buildings.length / BUILDING_MESH_CHUNK) + 1;
      scheduler.start(rebuildBuildingsJob(near, forceRebuild));
      // Taken up by the job now in flight, and cleared after `start`, whose abandoning of the
      // one before can set it again. Left set, every check replaced the layer in flight
      // with another: on a machine where one takes longer to build than the time between two
      // checks, none was ever swapped in, and the street layer waiting on it never started.
      forceRebuild = false;
      pendingNearKey = near.key;
      pendingNearCells = near.cells;
      pendingDetailAnchorX = near.x;
      pendingDetailAnchorZ = near.z;
      if (!rebuild?.incremental) {
        scheduler.flush();
        flushSkyline();
      }
    },
    updateStreetDetail(rebuild) {
      if (startStreetIfDue() && !rebuild?.incremental) scheduler.flush();
    },
    setSceneLighting(lighting) {
      sceneLighting = lighting;
      refreshSceneLighting();
      // Night factor is half of what the neon reads from, so a time-of-day change has to
      // reach the signs immediately rather than waiting for the next animation tick.
      neonSigns?.update(animationTime, lighting.nightFactor);
    },
    setAnimationTime(seconds) {
      animationTime = seconds;
      refreshAnimation();
    },
    setShadowCaster(caster) {
      shadowCaster = caster;
      lightShadows?.setCaster(caster);
    },
    getProps: () => props,
    getTreeCrowns: () => treeCrowns,
    getStreetLamps: () => streetLamps,
    getNoSignBoards: () => streetBoards,
    extinguishProp(propId) {
      if (brokenLightIds.has(propId)) return;
      brokenLightIds.add(propId);
      applyExtinguishToLive(propId);
    },
    doorstepSurfaceAt(x, z, feetY) {
      const tread = facadeRenderer.doorstepTreadAt(x, z);
      const kerb = pavements?.topAt(x, z, feetY + DOORSTEP_STEP_REACH) ?? null;
      // A flight of steps on a hill has no collider either (stairways.ts).
      const step = stairs?.topAt(x, z) ?? null;
      let top: number | null = tread !== null && tread <= feetY + DOORSTEP_STEP_REACH ? tread : null;
      for (const candidate of [kerb, step]) {
        if (candidate !== null && candidate <= feetY + DOORSTEP_STEP_REACH && (top === null || candidate > top)) top = candidate;
      }
      return top;
    },
    getBridgeColliders: () => bridgeColliders,
    getRoadElevationProfiles: () => roadElevationProfiles,
    getTunnelFootprints: () => tunnelFootprints,
    getRailways: () => railways,
    getTunnelPlan: () => tunnelPlan,
    setShaderWarmup(warmup) {
      shaderWarmup = warmup;
    },
    setLogSink(sink) {
      logSink = sink;
    },
    getInspectionTargets() {
      const targets: THREE.Object3D[] = [];
      root.traverse((object) => {
        if (object.userData[INSPECTION_USER_DATA_KEY]) targets.push(object);
      });
      return targets;
    },
    setRenderBudgetScale(scale) {
      const clamped = Math.min(1, Math.max(0.35, scale));
      if (Math.abs(clamped - budgetScale) < 0.001) return;
      budgetScale = clamped;
      effective = resolveEffectiveRenderQuality(options, budgetScale);
      effectiveVersion += 1;
      forceRebuild = true;
      note('render', () => `render budget ${clamped.toFixed(2)}: building distance ${effective.buildingDistance} m, `
        + `near ${effective.nearBuildingDistance} m, facade cap ${effective.facadeInstances}, trees ${effective.treeInstances}`);
    },
    skylinePending() {
      if (skylineNeedsPlan()) planSkyline();
      return missingSkylineQueue.length + skylineQueue.length;
    },
    dispose() {
      queuedData = null;
      brokenLightIds.clear();
      scheduler.cancel();
      scene.onBeforeRender = previousBeforeRender;
      fogCulled = [];
      clear();
      for (const key of [...skylineMeshes.keys()]) disposeSkylineEntry(key);
      skylineGroup.removeFromParent();
      for (const material of skylineMaterials) material.dispose();
      grass.dispose();
    },
  };
}

function buildingRecord(building: WorldBuilding, source: WorldData['source']): WorldInspectionRecord {
  return {
    id: building.id,
    category: 'building',
    title: String(building.appearance?.buildingUse ?? building.appearance?.buildingKind ?? `Building ${building.id}`),
    source,
    properties: sanitizeInspectionProperties({
      ...building.appearance,
      ...building.properties,
      levels: building.appearance?.levels,
    }),
  };
}

function areaRecord(
  area: WorldArea,
  source: WorldData['source'],
  category: 'area' | 'water',
): WorldInspectionRecord {
  const kind = area.kind || category;
  return {
    id: area.id,
    category,
    title: kind.replaceAll('_', ' '),
    source,
    properties: { kind },
  };
}
