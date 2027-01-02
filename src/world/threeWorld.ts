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
import { artworkProps, createArtworkGroup, occupyArtworks, planArtworks } from '@/world/props/artworks';
import { generateStreetFurniture } from '@/world/props/streetFurniture';
import { buildFacadeRecord, resolveBuildingDoors, resolveBuildingWallColor, type TerminalVelocityFacadeBuilding } from '@/world/buildings/facadeRecords';
import { buildCarriagewayIndexJob, type CarriagewayIndex } from '@/world/roads/carriagewayIndex';
import { buildWalkableIndexJob, lineBlocked, type WalkableIndex } from '@/world/roads/walkableIndex';
import { walkableStretches } from '@/world/roads/walkableDecks';
import { PAVEMENT_MIN_DENSITY, pavementWidthFor, takesDeckSidewalk, takesPavement, withPavingPattern } from '@/world/roads/pavements';
import { planSquareFields, type SquareFields } from '@/world/roads/squarePaving';
import { buildSidewalkIndexJob, KERB_HEIGHT, indexSidewalkPiece, laySidewalkPieceJob, sidewalkGeometryJob, tileSidewalkPieceJob, type PavementIndex, type SidewalkGround, type SidewalkPiece } from '@/world/roads/sidewalks';
import { adoptTileSidewalk, beginRoadSurfacePlanJob, cachedTileShapes, createSurfaceTileCache, onCarriageway, planTileSidewalkJob, SURFACE_TILE, tileKerbDrops, tileSidewalkInputs, type RoadSurfacePlan, type RoadSurfacePlanning, type SurfaceArea, type SurfaceTile, type SurfaceTileOffload, type SurfaceWay } from '@/world/roads/roadSurface';
import { surfacePlanClient } from '@/world/roads/surfacePlanClient';
import { setClipAnswers } from '@/world/roads/clipAnswers';
import { bakeLanduseLevels, bakeTile, doorPavingKey, type SurfaceBake, type SurfaceBakeFile } from '@/world/roads/surfaceBake';
import { besideRoundabout, findRoundaboutsJob, islandAreas, liesOnGround, type Roundabout } from '@/world/roads/roundabouts';
import { clearOfRoad, cuttingGoresJob, inAnyGore, streetsLeft, type CuttingGore, type SunkWay } from '@/world/roads/gores';
import { buildPavingGridJob, doorPavingJob, type PavedBuilding } from '@/world/roads/doorPaving';
import { cuttingBedsJob, lowDeckPaths } from '@/world/roads/cuttingBeds';
import { cuttingWalksJob } from '@/world/roads/cuttingWalks';
import { approachPavementsJob } from '@/world/roads/approachPavements';
import { pavementTapersJob } from '@/world/roads/pavementTapers';
import { createStairMesh, isGroundFlight, stairFooting, stairTreadsJob, type StairFooting } from '@/world/roads/stairways';
import { mergedTriangles, surfaceGeometry, tileTrianglesJob, type SurfaceGround, type SurfaceTriangles } from '@/world/roads/roadSurfaceMesh';
import { widthTapersJob } from '@/world/roads/widthTapers';
import { gravelEdges } from '@/world/roads/gravelEdges';
import { deckSeat, GRADE_TOLERANCE, offGradeSpans, passageMouths, surfaceWaysForJob } from '@/world/roads/surfaceWays';
import { reliefContoursIn } from '@/world/roads/reliefContours';
import { deckGuttersJob } from '@/world/roads/deckEdges';
import { carriagewayReach, nearWays, type EdgePoint } from '@/world/roads/roadEdges';
import { planRoadMarkingsJob, takesMarkings } from '@/world/roads/roadMarkings';
import { markStaticShadowCaster, SHADOW_ONLY_LAYER } from '@/world/render/layeredShadowPasses';
import { addBuildingShadow, beginBuildingShadows, finishBuildingShadows } from '@/world/buildings/buildingShadows';
import { mergeGeometriesJob } from '@/world/render/mergeGeometriesJob';
import { createStreetFooting, streetRise, type LaidTile, type StreetFooting } from '@/world/roads/streetFooting';
import { upwardTriangles } from '@/world/roads/drawnSurface';
import { roadEndpointExtension } from '@/world/roads/roadRibbon';
import { createFacadeRenderer, type TerminalVelocityFacadeRenderer } from '@/world/buildings/facadeRenderer';
import {
  addSkylineBuilding,
  beginSkylineGeometry,
  buildSkylineGeometry,
  createSkylineMaterial,
  finishSkylineGeometry,
  simpleSkylineWalls,
  SKYLINE_CELL_METERS,
  skylineCellDistanceSq,
  skylineCellKey,
  skylineCellOf,
  skylineWallsOf,
  type SkylineBuilding,
  type SkylineGeometryBuild,
  type SkylineWall,
} from '@/world/buildings/buildingSkyline';
import { createSkylineBlocks, type SkylineBlockCell } from '@/world/buildings/skylineBlocks';
import { applyLodFade, applyPropFade, createLodFadeUniforms, LOD_FADE_BAND, LOD_INSTANCE_REACH, setLodFade, withLodFade, withLodGrowth } from '@/world/render/lodFade';
import { createBuildScheduler, type BuildJob } from './buildScheduler';
import type { LocalPoint, WorldArea, WorldBuilding, WorldData, WorldRailway, WorldRoad } from './types';
import {
  DEFAULT_RENDER_OPTIONS,
  resolveEffectiveRenderQuality,
  type EffectiveRenderQuality,
  type RenderOptions,
} from '@/world/render/renderOptions';
import { COBBLE_KIND, EMBEDDED_RAIL_RENDER_ORDER, effectiveRoadKind, getOrCreateRoadMaterial, getRoadFamily, getRoadStyleKey, PIER_KIND, ROAD_PAINT_KIND, ROADS_BLEND_INTO_GROUND, roadMeshRenderOrder, roadSurfaceOverride, type RoadStyleKey } from '@/world/roads/roadStyle';
import { isSurfaceVisible } from '@/world/roads/surfaceVisibility';
import { bridgeLampsJob, railingProbeJob } from '@/world/props/bridgeLamps';
import { generateStreetLightsJob, STREET_LAMP_SPACING, LAMP_SHAPES, type LampPlacement } from '@/world/props/streetLights';
import { createStreetLightInstances, createStreetLightMaterials, LAMP_HALOS_NAME, type StreetLightBatch } from '@/world/props/streetLightMeshes';
import { groupIntoCells, hashMix, hashString, propCellDistanceSq, propCellOf, type PropCell } from '@/world/props/propCells';
import { createFarTrees, treeKey } from '@/world/props/farTrees';
import { createNearTrees, GATHER_SLACK } from '@/world/props/nearTrees';
import { streetLightColliders } from '@/world/props/propProfiles';
import { createPropCellLayer } from '@/world/props/propCellLayer';
import { bridgeDeckColliders, bridgeRailingColliders, type BridgeCollider } from '@/world/roads/bridgeColliders';
import {
  createRailingMaterial,
  lineRailingSectionsJob,
  carriesOnPastRailing,
  RAILING_JUNCTION_MARGIN,
  railingLookFor,
  RAILING_NEED_LIFT,
  roadRailingSections,
  type RailingLook,
  type RailingSection,
} from '@/world/roads/bridgeRailings';
import { createRailingBatchesJob, createRailingMaterials, railingCells } from '@/world/roads/railingMeshes';
import {
  generateBusStops,
  type BusStopPlacement,
} from '@/world/roads/busStops';
import { generateMailboxes, MAILBOX_FOOTPRINT, MAILBOX_TOP, mappedMailboxes, type MailboxPlacement } from '@/world/props/mailboxes';
import { occupyMappedObjects, PavementOccupancy } from '@/world/props/pavementOccupancy';
import { keepNearest } from './placementBudget';
import { streamLeadMeters } from './streamPrediction';
import {
  SIGNAL_FOOTPRINT,
  SIGNAL_TOP,
  trafficSignalSpill,
  trafficSignalSpillSources,
  walkSpillId,
  type TrafficSignal,
} from '@/world/roads/trafficLights';
import { createTrafficLights, type TrafficLightBatch } from '@/world/roads/trafficLightMeshes';
import { createFootShade, createFootShadeMaterial, planPropShade, setFootShadeReach, type FootedProp, type FootPatch, type FootShade } from '@/world/props/footShade';
import { createMastShadows, planMastShadows, type MastShadowBatch } from '@/world/props/mastShadows';
import { inferDrivingSideJob } from '@/world/roads/drivingSide';
import { createNeonSigns, generateNeonSignsJob, type NeonSignBatch, type NeonSignPlacement } from '@/world/buildings/neonSigns';
import { createNoSigns, generateNoSigns, noSignsStillStanding, type NoSignBatch, type NoSignPlacement } from '@/world/props/noSigns';
import { BREAKING_SECONDS, lightLevel, signFlicker } from '@/world/render/lightFlicker';
import {
  createContactShadow, createLightShadows, lampShadowSources, MAX_LIGHT_SHADOWS, signShadowSources, trafficSignalShadowSources, type LightShadowBatch, type LightShadowCaster,
} from '@/world/props/lightShadows';
import { createBodySilhouettes, type SilhouetteRenderer } from '@/world/props/bodySilhouettes';
import { matchStorefrontsJob, type StorefrontMatch } from '@/world/buildings/storefrontFrontage';
import { placeDoorway } from '@/world/places/placeLayout';
import { gardenTrees } from '@/world/terrain/gardenTrees';
import { streetTrees } from '@/world/terrain/streetTrees';
import { mappedTrees, scatterTrees, treeFormOf, undergrowthAt, type Bush, type TreePlacement } from '@/world/terrain/vegetation';
import { buildGrassGroundJob, type GrassGround } from '@/world/terrain/grassGround';
import { createGrassLayer } from '@/world/terrain/grassTufts';
import { setWindTime } from '@/world/render/wind';
import { buildCrownIndex, type CrownIndex } from '@/world/terrain/treeCrowns';
import { isInAnyWater, isInsideAnyBuilding, isPavementClear, isPointOnAnyRoad, MAX_ROAD_HALF_WIDTH, roadReaches } from '@/world/roads/roadClearance';
import { linkPathEndsJob } from '@/world/roads/pathLinks';
import {
  bridgePierColliders,
  createBridgePierMaterial,
  createBridgePierMeshes,
  placeBridgePiers,
  type BridgePier,
  type PierContext,
} from '@/world/roads/bridgePiers';
import { boundsOfPoints, createSpatialGrid, type SpatialGrid } from './spatialGrid';
import type { WorldProp } from '@/world/props/propRegistry';
import {
  busStopProps,
  mailboxProps,
  noSignProps,
  mappedObjectProps,
  parkedCarColliders,
  parkedCarProps,
  parkFenceProps,
  pitchEquipmentProps,
  placedIds,
  playgroundEquipmentProps,
  railingProps,
  streetLightProps,
  trafficSignalProps,
  treeProps,
} from '@/world/props/registerWorldProps';
import {
  createParkedCarInstances,
  createPlaygroundEquipmentInstances,
  createSwimmingPoolGroup,
  type ParkedCarPlacement,
  placeParkedCars,
  placePlaygroundEquipment,
} from '@/world/props/osmProps';
import {
  createParkFenceInstances, createParkFenceMaterial, isFenced, planParkFenceJob, standingFences, type FenceSection,
} from '@/world/props/parkFences';
import { createRevealFade } from '@/world/render/revealFade';
import { pointInRing, ringBounds, ringCentroid } from './geo';
import { createWaterBasin, WATER_BED_DEPTH } from '@/world/terrain/waterBasin';
import { WATER_SHELF_WIDTH } from '@/world/terrain/waterIndex';
import { bentSheet, fallingRivers, fallingRiversJob, withShortEdges } from '@/world/terrain/riverFall';
import { lowerWaters, waterSurfaceHeightsJob } from '@/world/terrain/waterLevels';
import { waterOpeningFor } from '@/world/terrain/waterOpening';
import { buildWaterwaysGeometryJob } from '@/world/terrain/waterways';
import { buildPitchMarkingsGeometry, createPitchEquipmentGroup, createPitchLineMaterial, pitchEquipmentWithin, planSportsPitches, type PlannedPitch } from '@/world/terrain/sportsPitches';
import { elevationSamplerFor } from '@/world/terrain/elevation';
import { drapeOnLatticeJob } from '@/world/terrain/latticeDrape';
import { buildElevatedGroundJob, groundFineBounds, groundFineReach } from '@/world/terrain/groundMesh';
import { createViewRuns, PICKED_BYTES_PER_FRAME, type ViewDetail } from '@/world/render/viewRuns';
import { createViewWatch } from '@/world/render/viewWatch';
import { splitGeometryByTilesJob, type SplitGeometryOptions } from '@/world/render/splitGeometryJob';
import { drivableTunnelIds } from '@/world/roads/tunnelScope';
import { createRailCorridorTest, createTrackCrossingTest, hasBallastBed, railAsRoad } from '@/world/rails/railStyle';
import { buildRailGeometryJob, createRailMaterial, createSleeperMesh, RAIL_DECK_THICKNESS, type RailGeometryContext } from '@/world/rails/railGeometry';
import {
  BRIDGE_CHAIN_EXTENSION_METERS,
  extendConnectedBridgeChainsJob,
  extendConnectedRailChainsJob,
  PROFILE_PAD_METERS,
  RAIL_CHAIN_REACH_METERS,
  snapshotBoundaryTest,
} from '@/world/roads/structureReach';
import { planTunnelsJob, runsThroughHill, type TunnelPlan, type TunnelPlanContext, type TunnelWayInput } from '@/world/roads/tunnelPlan';
import { createTunnelFootprints, streetsAtCuttingsJob, tunnelColliders, type TunnelFootprints } from '@/world/roads/tunnelGround';
import {
  buildTunnelGeometryJob,
  createCuttingLightMaterial,
  createCuttingLightMesh,
  createTunnelLights,
  createTunnelMaterial,
  cuttingLights,
  setCuttingLightNight,
  type CuttingLight,
  type TunnelMaterialKind,
} from '@/world/roads/tunnelGeometry';
import { createGroundCuts, openGroundJob, planeToWorld, subtractCutsFromArea, subtractCutsJob, trianglesOver, type GroundCuts } from '@/world/terrain/groundCuts';
import { differenceToPolygons, offsetPaths, polygonPaths, ringsToPaths, unionPaths, type Box, type Polygon } from '@/world/roads/polygonOps';
import { createPlatformMarkingMaterial, planPlatforms, platformBox, platformColliders, platformLineAreas, platformMarkingsGeometry, platformPieceJob, type PlatformPlan } from '@/world/roads/platforms';
import { applyFogCull, fogCullEntry, fogOpaqueDepth, type FineLayer, type FogCullEntry, type TunnelMouth } from '@/world/render/fogCull';
import { fixTransforms } from '@/world/render/stillTransforms';
import { buildPlinthGeometry, type PlinthDoorCutout } from '@/world/buildings/plinths';
import {
  areaTerrainHeight,
  buildGroundIndex,
  buildTerrainIndex,
  DEFAULT_TERRAIN_SETTINGS,
  footprintGround,
  terrainBreaksAlongSegment,
  terrainSignatureInBox,
  terrainClearanceFor,
  terrainHeightAtIndexed,
  terrainHeightAtXZIndexed,
  terrainReliefAtXZIndexed,
  terrainReliefEnvelopeAtXZIndexed,
  WATER_SURFACE_EPSILON,
  type TerrainClearance,
  type TerrainIndex,
} from '@/world/terrain/terrain';
import {
  atGradeAround,
  attachRoadSurfaces,
  setDrawnRoadSurfaces,
  buildRoadElevationProfilesJob,
  BRIDGE_DECK_THICKNESS,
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
import { crossingWalkLine, planRoadCrossingsJob } from '@/world/roads/roadCrossings';
import { planCrossingSignalsJob } from '@/world/roads/crossingSignals';
import { islandSidewalkPieceJob, refugesOf, type CrossingIsland } from '@/world/roads/crossingIslands';
import { carriedOnDecks, createDeckSheetCache, facesOf, footwayDeckWays, paintSlopes, planDeckSheetsJob, slabTop, type DeckFootway, type DeckSheet, type DeckWay } from '@/world/roads/bridgeDecks';
import { buildDrapedParkGeometryJob, buildParkGeometry } from '@/world/terrain/terrainGeometry';
import { WALLS_RENDER_ORDER } from '@/world/render/drawOrder';
import { LANDUSE_ORDER_ATTRIBUTE, landuseOrder, withLanduseDepthOrder } from '@/world/render/depthBias';
import { buildGroundBlendJob, createGroundBlendUniforms, hasOwnEdge, showGroundBlend, type BlendArea, type GroundBlend } from '@/world/terrain/groundBlend';
import { landuseLevelsJob } from '@/world/terrain/landuseLevels';
import { polygonArea } from '@/world/orientedRect';
import { buildDensityGrid, cityShare, densityAt, groundToneFor, landuseCityShare, toneLanduse, type DensityGrid } from '@/world/terrain/groundTone';
import {
  lawnInTown,
  layVertexPattern,
  surfaceFrameFor,
  surfaceInTown,
  surfacePatternFor,
  groundPattern,
  stillSurface,
  withSurfacePattern,
  SURFACE_GROWTH_ATTRIBUTE,
  SURFACE_TONE_ATTRIBUTE,
  withVertexPatterns,
  type SurfacePattern,
} from '@/world/terrain/surfacePattern';
import { courtyardsOf } from '@/world/buildings/courtyards';
import { resolveRoofStyle, roofTrimColor, type RoofStyle } from '@/world/buildings/roofStyle';
import {
  buildBlockRoofData,
  buildPitchedRoofData,
  gableTone,
  planRoof,
  type PitchedRoofData,
  type RoofShape,
} from '@/world/buildings/roofShape';
import { withRoofPattern } from '@/world/render/roofPattern';
import { collectRooftopDetails, type RooftopBuildingInput } from '@/world/buildings/rooftopDetails';
import {
  createShallowsMaterial,
  createShorelineFoamMaterial,
  createWaterMaterial,
  GROUND_DITHERING,
  groundSurfaceMaterial,
  landuseMaterialOptions,
  setWaterAnimationTime,
  setWaterSky,
} from '@/world/render/worldMaterials';
import {
  applyLampLight,
  BODY_LAMP_UNIFORMS,
  applySceneLighting,
  createLampLightUniforms,
  setLampPoolNight,
  rainedOn,
  withLampPools,
  type SceneLighting,
} from '@/world/render/shaderLighting';
import { WET_GLOSS } from '@/world/render/wetness';
import {
  createLampLightBinding,
  lampCoverageRadius,
  lampLightRect,
  neonSpillSources,
  noSignSpillSources,
  cuttingLightSources,
  shelterLightSources,
  splatLampLightJob,
  streetLampSources,
  type LampLightBinding,
} from '@/world/props/lampLightMap';
import {
  faceRecordsOf,
  FaceRecords,
  INSPECTION_USER_DATA_KEY,
  sanitizeInspectionProperties,
  type WorldInspectionRecord,
} from './inspection';
import {
  atGradeCarriagewayTestJob,
  buildRoadGeometry,
  deckThicknessProfile,
  roadDeckSamples,
  roadRenderOrder,
  roadSurfaceElevation,
} from '@/world/build/geometry/roadGeometry';
import { PAVED_PATH_MIN_DENSITY, repavePaths } from '@/world/build/geometry/repave';
import {
  areaGeometry,
  createRooftopDetailMesh,
  pitchedRoofGeometryAt,
} from '@/world/build/geometry/buildingGeometry';
import {
  buildShallowsGeometry,
  buildShorelineGeometry,
  SHORELINE_WIDTH,
  standOnGround,
} from '@/world/build/geometry/shoreGeometry';
import {
  anyPointWithinDrawDistance,
  groundMaterial,
  groundPlaneGeometry,
  landuseColor,
  MAX_TERRAIN_DRAW_DISTANCE,
  tonedGroundPlaneGeometryJob,
  withinDrawDistance,
} from '@/world/build/geometry/groundGeometry';
import {
  ANCHOR_DRIFT,
  createBusStopInstances,
  createMailboxInstances,
  createObjectInstances,
  GRASS_PLANT_BUSY_MS,
  GRASS_PLANT_MS,
  TREES_PER_YIELD,
  type BusStopBatch,
} from '@/world/build/geometry/instanceMeshes';
import { createFarTreeInstances, createRootShadeInstances, createTreeInstances, createTreeMaterials, createUndergrowthInstances, liftRootShade, setWoodShadeLight } from '@/world/build/geometry/treeMeshes';
import { withFacadeWear, withWear } from '@/world/render/wear';

export {
  atGradeCarriagewayTest,
  buildRoadGeometry,
  roadRenderOrder,
  roadSurfaceElevation,
} from '@/world/build/geometry/roadGeometry';
export { PEDESTRIAN_STREET_WIDTH, repavePaths } from '@/world/build/geometry/repave';
export { buildBuildingGeometry, buildRoofGeometry } from '@/world/build/geometry/buildingGeometry';
export { buildShallowsGeometry, buildShorelineGeometry } from '@/world/build/geometry/shoreGeometry';
export { MAX_BUILDING_DRAW_DISTANCE, MAX_TERRAIN_DRAW_DISTANCE } from '@/world/build/geometry/groundGeometry';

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
  surfaceOf: (water: WorldArea, x: number, z: number) => number,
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
        const height = surfaceOf(area, x, z);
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

/** How far round a tunnel's cutting nothing is placed: the occupancy test asks a post's
 * centre alone, and one centred on the cutting's rim stood half over the wall's top. */
const CUTTING_KEEP_OUT = 0.6;
/** A railing foot this close in height to a tunnel's floor under it is down in the tunnel:
 * a deck crossing over the cutting stands a headroom higher. */
const RAILING_DUG_BAND = 1.5;
/** A road this far under a cutting's top or over it, metres, passes over the cutting there,
 * and the parapet along the top is open for it: a deck at grade is no roof to the plan
 * (tunnelPlan.ts's coveredAt), and the parapet ran on across its lanes. Over it, by as much
 * as the railing stands and a slab's depth: it came up through a deck just clear of it. */
const PARAPET_ROAD_UNDER = 0.9;
const PARAPET_ROAD_OVER = 1.6;

/** Metres a side of the cells `openRoadsAt` files points in. */
const OPEN_ROAD_CELL = 4;

/** Whether a road in the open has a point within a pace of (x, z) and near `y` in height: what
 * a cutting comes out onto. A tunnel left out of the plan is not drawn, so it is none. Filed
 * on the first question: a build with no cutting's end to ask about pays nothing. */
function openRoadsAt(profiles: ReadonlyMap<string, RoadElevationProfile>): NonNullable<TunnelPlanContext['roadFrom']> {
  interface OpenPoint { x: number; z: number; height: number }
  let grid: SpatialGrid<OpenPoint> | null = null;
  const filed = (): SpatialGrid<OpenPoint> => {
    const points: OpenPoint[] = [];
    for (const profile of profiles.values()) {
      if (profile.tunnel || profile.structure === 'tunnel') continue;
      for (const { point, height } of profile.samples) points.push({ x: point.x, z: point.z, height });
    }
    return createSpatialGrid(points, (point) => ({ minX: point.x, maxX: point.x, minZ: point.z, maxZ: point.z }), { cellMeters: OPEN_ROAD_CELL });
  };
  return (x, z, y) => {
    grid ??= filed();
    return grid.anyNear({ minX: x - 1, maxX: x + 1, minZ: z - 1, maxZ: z + 1 }, (near) =>
      Math.hypot(near.x - x, near.z - z) < 1 && Math.abs(near.height - y) < 1.5);
  };
}

/**
 * `geometry`, which stands untransformed in the world, as a mesh a tile, each left out of a
 * frame when it is out of view or under the fog. Takes the geometry over. In one mesh, as the
 * flat world (no `fogCulled`) still has it, a layer as wide as the snapshot is drawn whole
 * every frame: the tunnels, their parapets and the paint were 450 000 of the 716 000
 * triangles in a frame at Skeppsholmen, nearly all of them behind the camera or kilometres off.
 */
function* tiledMeshesJob(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  tiles: SplitGeometryOptions,
  fogCulled: FogCullEntry[] | undefined,
  fine?: FineLayer,
): Generator<void, THREE.Mesh[], void> {
  if (!fogCulled) return [new THREE.Mesh(geometry, material)];
  const { pieces } = yield* splitGeometryByTilesJob(geometry, tiles);
  if (pieces[0] !== geometry) geometry.dispose();
  return pieces.map((piece) => {
    const mesh = new THREE.Mesh(piece, material);
    fogCulled.push(fogCullEntry(mesh, fine));
    return mesh;
  });
}

/** Each portal's opening, with the metre or two of frame round it. */
function tunnelMouthsOf(plan: TunnelPlan): TunnelMouth[] {
  return plan.ends.filter((end) => end.kind === 'portal').map(({ centre, floor, ceiling, halfWidth }) => new THREE.Sphere(
    new THREE.Vector3(centre.x, (floor + ceiling) / 2, centre.z),
    Math.hypot(halfWidth, (ceiling - floor) / 2) + 2,
  ));
}

/** A build's tunnels as meshes in `target`, and their walls, ceilings and portals as
 * colliders on the bridge layer, which the chase camera's boom casts against too. */
function* buildTunnelsInto(
  target: THREE.Group,
  plan: TunnelPlan,
  colliders: BridgeCollider[],
  source: WorldData['source'],
  cuttingLightMaterial: THREE.Material,
  profiles: Map<string, RoadElevationProfile> | null,
  surface: RoadSurfacePlan | null,
  fogCulled?: FogCullEntry[],
): Generator<void, readonly CuttingLight[], void> {
  const built = yield* buildTunnelGeometryJob(plan, (x, y, z) => profiles !== null
    && roadElevationAtPoint(x, z, profiles, 0, y + PARAPET_ROAD_OVER, y - PARAPET_ROAD_UNDER) !== null,
  (x, z) => surface !== null && onCarriageway(surface, x, z));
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
    ['world:tunnel-throat-walls', built.throatWalls, 'throat-wall', true],
    ['world:tunnel-throat-ceilings', built.throatCeilings, 'throat-ceiling', true],
    ['world:tunnel-throat-floors', built.throatFloors, 'throat-floor', false],
  ];
  for (const [name, geometry, kind, casts] of parts) {
    if (!geometry) continue;
    const material = kind === 'parapet' ? createRailingMaterial() : createTunnelMaterial(kind);
    // The tube's ceiling is what shades a car in it from the sun the ground over it, which
    // casts nothing (see the ground plane), lets through.
    const receives = kind === 'portal' || kind === 'cutting' || kind === 'cutting-floor' || kind === 'parapet' || kind.startsWith('throat');
    for (const mesh of yield* tiledMeshesJob(geometry, material, TUNNEL_TILES, fogCulled, TUBE_PARTS.has(kind) ? 'tube' : undefined)) {
      mesh.name = name;
      mesh.userData.viewDetail = TUNNEL_DETAIL;
      mesh.castShadow = casts;
      mesh.receiveShadow = receives;
      mesh.userData[INSPECTION_USER_DATA_KEY] = record;
      target.add(mesh);
    }
  }
  const lights = createTunnelLights(plan.lights);
  if (lights) {
    lights.name = 'world:tunnel-lights';
    target.add(lights);
  }
  const onWalls = cuttingLights(plan.walls.filter((wall) => !wall.lip));
  const fittings = createCuttingLightMesh(onWalls, cuttingLightMaterial);
  if (fittings) {
    fittings.name = 'world:tunnel-cutting-lights';
    target.add(fittings);
  }
  yield;
  colliders.push(...tunnelColliders(plan));
  // The parapet stops what it is seen to stop, as a bridge's does: drawn alone, a car went
  // through it and down six metres onto the road in the cutting.
  if (built.parapets) colliders.push(...bridgeRailingColliders('tunnel-parapets', built.parapets));
  return onWalls;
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
    if (kind === 'embedded') mesh.renderOrder = EMBEDDED_RAIL_RENDER_ORDER;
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
    for (const mesh of yield* tiledMeshesJob(geometry, material, ROAD_TILES, fogCulled)) {
      mesh.name = name;
      if (kind === 'embedded') mesh.renderOrder = EMBEDDED_RAIL_RENDER_ORDER;
      if (kind === 'rails' || kind === 'embedded') mesh.userData.viewDetail = { size: 0.15 } satisfies ViewDetail;
      mesh.castShadow = casts;
      mesh.receiveShadow = true;
      mesh.userData[INSPECTION_USER_DATA_KEY] = record;
      target.add(mesh);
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
  /**
   * A load nobody can play in yet (under the loading curtain or the title): the staged
   * world goes into the scene the moment its ground is built and fills in on top of it,
   * rather than the whole of it appearing at the commit. The world it replaces is taken out
   * of sight then, and put back if the build is abandoned. Never for a streamed world: one
   * staged under the world being played in would show two grounds through each other.
   */
  preview?: boolean;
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
  /** True while a previewed build (RebuildOptions.preview) stands in the scene ahead of
   * its commit: its ground is in, and the rest of it is filling in over it. */
  previewing(): boolean;
  /** Leaves the car parks' cars out of the street layer while held, and stands them in the
   * one on screen when let go: they are for a world that is finished. */
  setParkedCarsHeld(held: boolean): void;
  /** True from the start of a previewed build until its roads are in the scene. */
  awaitingRoads(): boolean;
  /** Counts every build swapped in, the world's or the buildings layer's alone: what is
   * on screen changed exactly when this did. A staged build changes nothing until then,
   * so the runtime re-renders its baked shadow map on this rather than on isBuilding. */
  revision(): number;
  /** Counts each time the lamp and tree cells a street layer queued have all gone in. They
   * come in after the layer itself, a few frames later, and the trees cast shadows, so the
   * baked shadow map is redrawn on this too. */
  cellRevision(): number;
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
  /** Hides procedural OSM buildings (near facades and distant skyline) whose ids are in
   * `ids`, used when detailed Mapbox 3D landmark models stand in their place. */
  setSuppressedBuildings(ids: ReadonlySet<string>): void;
  /** The surfaces planned at deploy, for the builds from now on to take what matches theirs
   * from (roads/surfaceBake.ts). */
  setSurfaceBake(bake: SurfaceBake | null): void;
  /** What the last full build planned of its surfaces, to be a later one's bake. */
  surfaceBakeFile(): SurfaceBakeFile;
  /** Recenters the ground/water fallback planes under (x, z) each frame — they're
   * sized just past the camera's far plane/fog, not the whole world, so they must
   * track the camera or the ground disappears once it drives away from the origin. */
  setAnchor(x: number, z: number): void;
  /** Takes options that differ only in those that rebuild nothing (onlyLiveOptionsChanged). What
   * a longer reach adds is built in the background, as it is while driving. */
  setLiveOptions(options: RenderOptions): void;
  /** Whether the player walks: the grass stands round a walker only. */
  setOnFoot(onFoot: boolean): void;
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
  /** Whether a local buildings or street-detail layer rebuild is currently in flight
   * rather than a full background snapshot rebuild. */
  isBuildingLocal(): boolean;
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
  /** Whether lamp or tree cells are still to be built (benchmarks compare finished worlds). */
  propCellsPending(): boolean;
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
  /** Draws the outlines those shadows are cut from: once a frame, before the scene is. */
  drawShadowOutlines(renderer: SilhouetteRenderer): void;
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
  /** The committed build's vehicle signal heads still standing, which share them too. */
  getTrafficSignals(): readonly TrafficSignal[];
  /** For whatever is knocked over: takes the shade from under it and turns off every light
   * channel of a street lamp, ad board, or traffic signal, a board's after a last rapid
   * stutter. Remembered across street rebuilds. */
  propKnockedOver(propId: string): void;
  /**
   * How far the committed build's streets and pavements stand over the bare ground at
   * (x, z), 0 off them: what physics adds to the terrain (streetFooting.ts).
   */
  groundRiseAt(x: number, z: number): number;
  /** The committed build's pavement on a bridge or in a dip over (x, z), the highest at or
   * under `maxHeight`, or null. */
  deckPavementAt(x: number, z: number, maxHeight: number): number | null;
  /** For a tree planted at (x, z) that was knocked over and has been taken away: it no longer
   * stands there from far off either. */
  treeRemoved(x: number, z: number): void;
  getBridgeColliders(): readonly BridgeCollider[];
  /**
   * The committed build's `RoadElevationProfile` per road id — see backlog item 8. This
   * is the single source both the rendered deck geometry (buildRoadGeometry) and the
   * physics ground-height callback (`terminalVelocityRuntime.tsx`) read, so a car never straddles a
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
   * mouths, under the ids getRoadElevationProfiles has their heights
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
/** Tiles for the ground over real elevation. Large, as the landuse's and the roads' are: only
 * the runs of a tile in view are drawn (viewRuns.ts), so a smaller tile leaves out little more,
 * and each one is a draw. */
const GROUND_TILES = { tileSize: 1024, minTriangles: 1_500 };
/** Tiles for a landuse polygon cut on the grid. Most are a single tile and stay whole. */
/** The sheet under everything, seen only past the water the map has: below the beds of the
 * lakes at sea level (waterBasin.ts), or it would lie over them. */
const FALLBACK_WATER_Y = WATER_SURFACE_EPSILON - WATER_BED_DEPTH - 0.3;
const LANDUSE_TILES = { tileSize: 1024, minTriangles: 2_000 };

/** What tells two polygons apart in such a mesh's far version: their place in the order they
 * are laid over each other, their colour and their pattern. */
const LANDUSE_KINDS = [
  [LANDUSE_ORDER_ATTRIBUTE, 0], ['color', 0], ['color', 1], ['color', 2],
  [SURFACE_TONE_ATTRIBUTE, 0], [SURFACE_TONE_ATTRIBUTE, 1], [SURFACE_TONE_ATTRIBUTE, 3], [SURFACE_GROWTH_ATTRIBUTE, 1], [SURFACE_GROWTH_ATTRIBUTE, 3],
] as const;

/** Landuse polygons drawn as one mesh: those of one material variant whose pieces centre
 * in one tile of the world's LANDUSE_TILES grid. */
interface LanduseBucket {
  material: THREE.Material;
  geometries: THREE.BufferGeometry[];
  records: FaceRecords;
}

function faceCountOf(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3);
}

/** One of the water's three layers, a piece a polygon until they are merged. */
interface WaterLayer {
  name: string;
  material: THREE.Material;
  renderOrder: number;
  pieces: Array<{ id: string; geometry: THREE.BufferGeometry }>;
  records: FaceRecords;
}

/** A water layer as one mesh, named for its polygon when it has but the one. */
function* waterLayerJob({ name, material, renderOrder, pieces, records }: WaterLayer): Generator<void, THREE.Mesh | null, void> {
  if (!pieces.length) return null;
  let geometry: THREE.BufferGeometry | null = pieces[0].geometry;
  if (pieces.length > 1) {
    geometry = yield* mergeGeometriesJob(pieces.map((piece) => piece.geometry));
    for (const piece of pieces) piece.geometry.dispose();
  }
  if (!geometry) return null;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = pieces.length === 1 ? `world:${name}:${pieces[0].id}` : `world:${name}`;
  mesh.renderOrder = renderOrder;
  if (records.faces) mesh.userData[INSPECTION_USER_DATA_KEY] = records;
  return mesh;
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
  surface: SurfacePattern | null,
  blended: boolean,
): void {
  const position = geometry.getAttribute('position');
  if (!position?.count) {
    geometry.dispose();
    return;
  }
  const colors = new Float32Array(position.count * 3);
  if (surface) layVertexPattern(geometry, surface, blended);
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
    bucket = { material, geometries: [], records: new FaceRecords() };
    buckets.set(key, bucket);
  }
  bucket.geometries.push(geometry);
  bucket.records.add(record, faceCountOf(geometry));
}
/** How far a planted or built polygon's colour goes toward the bare ground's round it: the
 * land is one landscape, and a wood in it a deeper part rather than another colour. */
const LANDUSE_GROUND_SHARE = 0.38;
/** Tiles for a draped ground road bucket. */
const ROAD_TILES = { tileSize: 1024, minTriangles: 2_000 };
/** Tiles for what lies along the roads' edges: drawn no further than EDGE_REACH, so small. */
const EDGE_TILES = { tileSize: 192, minTriangles: 500 };
/** Tiles for the bridges and ramps: few and long, so larger ones, or the draws cost what the
 * triangles left out save. */
const DECK_TILES = { tileSize: 768, minTriangles: 4_000 };
/** Tiles for the tunnels' parts. Smaller than the roads': they are dense (a parapet is a
 * hundred triangles a few metres of wall) and only a mouth or two is ever in view. */
const TUNNEL_TILES = { tileSize: 256, minTriangles: 1_500 };
/** The parts of a tunnel only seen from outside through its mouths. */
const TUBE_PARTS: ReadonlySet<TunnelMaterialKind | 'parapet'> = new Set(['wall', 'ceiling', 'floor', 'end', 'throat-wall', 'throat-ceiling', 'throat-floor']);
/** What the paving is of (aPave in sidewalks.ts), and the top from the side: told apart in its
 * far version too. */
const PAVING_KINDS = [['aPave', 2], ['normal', 1, 0.3]] as const;
/** What of the paving is given up on the way there: a kerb stone's bevel and the hand of its
 * back that stands over the slabs from some 25 m under the PS2 look, its side from 95 m. */
const PAVING_DETAIL: ViewDetail = {
  uprightSize: KERB_HEIGHT, trim: { size: 0.021, thinner: 0.045, of: ['aPave', 2, 1] }, coarse: { size: 0.15, keep: PAVING_KINDS },
};
/** The same of a bridge or a ramp: where on it a corner is, and its top from its sides. */
const DECK_KINDS = [['aRoadUV', 0], ['aRoadUV', 1], ['aRoadUV', 2], ['aRoadPaint', 0], ['normal', 1, 0.3]] as const;
/** The walls, floors and parapets of tunnels and cuttings: far off, all of them in fewer. */
const TUNNEL_DETAIL: ViewDetail = { coarse: { size: 0.15, keep: [['color', 0, 0.1], ['normal', 0, 0.3], ['normal', 1, 0.3], ['normal', 2, 0.3]] } };
/** Tiles for the pavements round the player: about half the street's reach. */
const PAVING_TILES = { tileSize: 512, minTriangles: 1_500 };
/** The road surface is drawn in blocks of this many planner tiles a side (roadSurface.ts):
 * 1 024 m, the buckets' own tile, so what is in view is a mesh or two (viewRuns.ts). */
const SURFACE_BLOCK_TILES = 8;
/** The carriageway's height over flat ground: a residential street's class step, so it
 * lies over the paths it crosses and a ramp's ribbon meets it within two centimetres. */
const CARRIAGEWAY_BASE_ELEVATION = ROAD_BASE_ELEVATION + 2 * 0.006;
const FACADE_RECORD_CHUNK = 4;
/** Milliseconds of skyline facade records solved between two yields: some twenty
 * buildings (buildFacadeRecord without the street, 50-100us each in Node). */
const SKYLINE_RECORD_SLICE_MS = 1.5;
/** Milliseconds of skyline geometry (walls, roofs) built between two yields: a dense
 * central-Stockholm cell cost up to 58ms built whole, well past any frame's budget. */
const SKYLINE_GEOMETRY_SLICE_MS = 3;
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
/** The same while a streamed world's surfaces are building (streetKeptUpJob): further, since
 * each one built then holds that world's roads back by as much. What is ahead of the player is
 * still covered for some 180 m when the next goes in. */
const STREET_REBUILD_FRACTION_BUSY = 0.5;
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
/** Milliseconds a pump gives to disposing of what has left the scene (retire). */
const RETIRE_BUDGET_MS = 0.5;
const STREET_MAX_LEAD_FRACTION = 0.6;
/** How far the streets are built, in sight lines, before what the player covers until the
 * next build is added (effectiveRoadDrawReach). At one, a driver at 60 m/s was within sight
 * of where they stopped by the time the next build went in. */
const ROAD_SIGHT_REACH = 1.5;
/** Of the depth where the haze leaves nothing (fogOpaqueDepth), how far the streets must be
 * built: where it leaves some 3% of one, which is no edge to see. All the way is a third more
 * road under the default's thin haze, for the last trace of it. */
const ROAD_FOG_SHARE = 0.76;
/** Metres the footpaths are drawn past what a player can cover between two builds. */
const PATH_REACH_MARGIN = 200;
/** The sidewalks laid ahead of the street layer are planned again once the player is this
 * share of its reach from where they last were: the tiles ahead are told by which way they
 * are going, and at speed the ring planned a few seconds ago is the one behind them. */
const SIDEWALKS_AHEAD_REPLAN = 0.1;
/** Fewer tiles than this to plan sidewalks for are planned here: the round trip costs more. */
const SIDEWALK_OFFLOAD_MIN_TILES = 4;

/** Hard ceiling on buildings drawn at once, whatever the quality tier or how dense the
 * area is. Applied after a nearest-first sort, so the cap costs the farthest buildings
 * rather than an arbitrary slice of the source data. */
const MAX_VISIBLE_BUILDINGS = 3_000;
/** Metres the player gets from the point the buildings layer was built round before it is
 * built again for them. */
const NEAR_REBUILD_METERS = 64;

/** One mast a crossing: more than the densest part of central Stockholm has crossings inside
 * the building draw distance. */
const MAX_TRAFFIC_SIGNALS = 80;

/** Neon is one draw call however many there are, so this bounds the placement search and
 * the instance buffers rather than draw cost. */
const MAX_NEON_SIGNS = 180;
/** "No" boards in one build: four draws however many, so this bounds the shadow-casting
 * posts and frames. Room for all that stand MIN_SEPARATION apart within the boards' reach. */
const MAX_NO_SIGNS = 48;
/** Boards whose places are remembered: a drive across town and back. */
const MAX_REMEMBERED_BOARDS = 400;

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
/** A railing's foot this near the ground is level with a street on it, metres, and in its
 * lanes where the street is on every side of the foot this far out: a street that only runs
 * edge to edge with a ramp is what the railing is there to part it from. */
const RAILING_GROUND_LEVEL = 0.6;
/** Where a drop beside a level bridge is looked for, metres off its railing's foot. */
const RAILING_DROP_PROBES = [[1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5], [1, 1], [-1, 1], [1, -1], [-1, -1], [0, 0]] as const;
const RAILING_GROUND_PROBES = [[0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]] as const;
/** How far a deck's faces can be from the heights they are fitted to, metres, with some to
 * spare (bridgeDecks.ts's DECK_FIT): paint looks for the face it lies on within this, so
 * a deck over or under it is never taken for it. */
const PAINT_FIT = 0.08;
/** A street this near a tram line's own height, metres, is the one its rails are set in. */
const RAIL_STREET_FIT = 0.4;
/** How far over the terrain a pavement still counts as the street's footing for a post or
 * a bench: a street's pavement stands on a road lifted up to ROAD_DECK_LIFT over the
 * ground and a kerb over that; a bridge's sidewalk overhead is a deck, further up. */
const STREET_FOOTING_REACH = ROAD_DECK_LIFT + 0.3;

/** Shelters in one snapshot. Seven instanced parts each means the draw cost is fixed,
 * so this bounds instance-buffer size and the shadow-casting geometry, not draw calls. */
const MAX_BUS_STOPS = 24;

/** Post boxes in one snapshot. Higher than the shelter cap because residential streets
 * outnumber bus routes, and a box is a fifth of a shelter's geometry. */
const MAX_MAILBOXES = 32;
/** Sections, 2.4 m each: more than a kilometre of fence round the player. Each is a body the
 * props share a cap of (propLayer.ts). */
const MAX_PARK_FENCES = 500;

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

/** What one cell's buildings cast. Outside the world root, as its skyline is. */
interface BuildingShadowEntry {
  cx: number;
  cz: number;
  mesh: THREE.Mesh | null;
  signature: string;
  epoch: number;
  /** The ground under its first building. */
  baseY: number;
}
/** How far round the player buildings cast, metres: as far off as one can stand and still lay
 * a shadow in the map (its half-width, led ahead, and its depth under a low sun). What the
 * light does not meet is culled from the pass, so a high sun does not pay for it. */
const BUILDING_SHADOW_REACH = 320;
/** How much farther a cell's volume is kept, so that turning back builds nothing. */
const BUILDING_SHADOW_RELEASE_MARGIN = 128;
/** Milliseconds a pump spends on them at most, with a building or eight at least. */
const BUILDING_SHADOW_BUDGET_MS = 1;
/** Buildings added to a cell's volume between two looks at the clock. */
const BUILDING_SHADOWS_PER_YIELD = 8;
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
  /** The build's water, shoreline-foam and shallows materials — one set, shared by every
   * water polygon in it — held here so the commit can start writing the clock and the hour's
   * light into them. */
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
  /** The streets this build laid on the ground, to stand on, and the relief they lie over. */
  streetFooting: { streets: StreetFooting; relief: TerrainIndex } | null;
  /** The rail lines in range, as built. See getRailways. */
  railways: WorldRailway[];
  /** The flights of steps this build drew (stairways.ts), to stand on: null on flat
   * ground or with none in range. */
  stairs: StairFooting | null;
  /** The road surface between being begun and finished: its tiles with the workers while
   * the build draws the decks, held here so a build given up in between drops them rather
   * than leaving the workers planning for nobody ahead of the next build's tiles. */
  surfacePlanning?: RoadSurfacePlanning | null;
  /** Run once the ground is built, with nothing over it yet: a previewed build goes into
   * the scene here (RebuildOptions.preview). */
  groundIn?: () => BuildJob;
  /** Where the layers over a previewed ground (parks, water, roads, tunnels, rails) wait,
   * off the scene, once groundIn has put the ground in: one added to the ground now would
   * be drawn before its programs were compiled, a frozen preview frame each under software
   * rendering. */
  held?: THREE.Group;
  /** Run as those layers are built: what `held` has by then goes in, compiled and uploaded.
   * Once after the roads, tunnels and rails, and again after the landuse and water. */
  surfacesIn?: (layers?: string) => BuildJob;
  /** Run as soon as the build knows where its trees stand, long before it is done. */
  treesIn?: (far: ReadonlyMap<number, PropCell<TreePlacement>>, trees: readonly TreePlacement[]) => void;
  /** Run once the roads are in, with all the pavements and the lamps along them are laid from:
   * a previewed build lays those here (kerbsLaid). What is built after it (the rails, the
   * pitches, the grass's ground, the lights in the cuttings) is filled in on the same object
   * by the time the surfaces are done. */
  roadsIn?: (context: StreetContext) => BuildJob;
}

/**
 * What a surfaces build leaves for the street layer to stand on, kept for as long as that
 * build is the committed one. Everything here belongs to the snapshot and to where its
 * ground was laid, never to where the player is, which is what lets the street layer be
 * built again round the player without building the roads it lines again.
 */
/** The squared distance from (x, z) to the nearest point of `box`; 0 inside it. */
function boxDistanceSq(box: Box, x: number, z: number): number {
  const dx = Math.max(box.minX - x, 0, x - box.maxX);
  const dz = Math.max(box.minZ - z, 0, z - box.maxZ);
  return dx * dx + dz * dz;
}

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
  /** Everything paved that they, and what grows at their feet, keep off. */
  pavedWays: WorldRoad[];
  /** All of them, by cell, for the far tier: they stand as far as the haze whichever way the
   * player goes, so a new street layer changes none of these. */
  farTreeCells: ReadonlyMap<number, PropCell<TreePlacement>>;
  /** Each deck's railing, as the sections every street layer that comes near it draws and
   * gives props to, with the lines it runs along, which the street layer draws it near: a
   * road's own points, or every way of a deck sheet's. */
  railings: ReadonlyArray<StreetRailing>;
  piers: readonly BridgePier[];
  /** The fine tier of the ground this build laid (groundMesh.ts). */
  fineBounds: ReturnType<typeof groundFineBounds>;
  /** The ground roads as one surface, or null with roads switched off. */
  surfacePlan: RoadSurfacePlan | null;
  /** The squares wide enough to be paved as squares (squarePaving.ts). */
  squareFields: SquareFields | null;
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
  /** The refuge islands on the crossings (crossingIslands.ts): laid with the sidewalk. */
  islands: readonly CrossingIsland[];
  /** The traffic lights on those islands (crossingSignals.ts). */
  crossingSignals: readonly TrafficSignal[];
  /** What grows where, for the grass round the player (grassGround.ts); null with the
   * blades off. */
  grassGround: GrassGround | null;
  /** Mapped sports pitches planned in the surfaces build, for street-layer equipment. */
  pitches: readonly PlannedPitch[];
  /** The fences round the parks (parkFences.ts), each planned when a street layer first comes
   * near it: a snapshot has hundreds of parks, and a player passes a few. */
  parkFences: Map<WorldArea, FenceSection[][]>;
  /** The lights on the cutting walls (tunnelGeometry.ts's cuttingLights), whose pools the
   * street layer bakes with the lamps'. */
  cuttingLights: readonly CuttingLight[];
}

/** A street layer under construction, before it is swapped in for the live one. */
interface StreetBuild {
  target: THREE.Group;
  /** What it is built round: ahead of `from` along the way the player was going. */
  anchor: LocalPoint;
  /** Where the player was when it was asked for, which the next one is measured from. */
  from: LocalPoint;
  /** Set once its pavements, traffic lights, shelters and lamps are placed, which a load shows
   * before it goes on to the landuse and the houses (rebuildAllJob's roadsIn). */
  kerbsLaid: boolean;
  /** It is to be shown that far, and the rest of it built after other things. */
  kerbsFirst: boolean;
  /** The batches that move on their own, held here so the commit can hand them to
   * setAnimationTime — a staged build must not drive anything that isn't on screen yet. */
  trafficLights: TrafficLightBatch | null;
  mastShadows: MastShadowBatch | null;
  neonSigns: NeonSignBatch | null;
  noSigns: NoSignBatch | null;
  lightShadows: LightShadowBatch | null;
  /** The shop bands this build's neon signs hang on (fasciaKey), which the facades draw
   * unlettered. Staged with the signs, so a facade never loses its lettering to a sign
   * that is not on screen yet. */
  signBoards: Set<string>;
  /** The lamps and trees this build placed, by cell: drawn by the cell layers on commit,
   * which keep every cell whose contents are unchanged from the layer before. */
  lampCells: Map<number, PropCell<LampPlacement>> | null;
  treeCells: Map<number, PropCell<TreePlacement>> | null;
  /** The root shade and the undergrowth, which nearTrees draws from. */
  atTheRoots: THREE.InstancedMesh[];
  /** The shade under whatever else stands on the ground (footShade.ts), but the held cars. */
  footShade: FootShade | null;
  /** The scattered trees that gave way to what this layer placed (treeKey). */
  clearedTrees: Set<number>;
  /** The surfaces build's (StreetContext.farTreeCells). */
  farTreeCells: ReadonlyMap<number, PropCell<TreePlacement>>;
  busStops: BusStopBatch | null;
  /** Physics collision frames harvested from the batches above as they are built. */
  props: WorldProp[];
  /** The car parks' cars, placed so that nothing else is put there, while they are held
   * back (setParkedCarsHeld). */
  heldCars: ParkedCarPlacement[];
  /** The shade under those, which would lie there with no car over it. */
  heldCarShade: FootPatch[];
  treeCrowns: CrownIndex | null;
  /** The raised pavements this build drew (pavements.ts), stood on like the doorsteps. */
  pavements: PavementIndex | null;
  /** Those on the ground alone, in the relief frame, and those on the decks alone. */
  groundPaving: PavementIndex | null;
  deckPaving: PavementIndex | null;
  /** The street lamps this build placed, for the real lights in the nearest of them. */
  lamps: LampPlacement[];
  /** The vehicle signal heads this build stood up and that still stand, which share those
   * lights too, in the colour each shows. */
  signals: TrafficSignal[];
  /** The lit "no" boards this build stood up, which share those lights (lampLightRig.ts). */
  boards: NoSignPlacement[];
  /** Every "no" board it placed, the dark ones too: where the next layer stands them again. */
  standingBoards: NoSignPlacement[];
  /** Every lamp id this build placed, broken or not: what propKnockedOver recognises as a lamp. */
  lampIds: Set<string>;
  /** Maps stable prop id to batch instance index so broken lights can be extinguished in place. */
  boardIndexById: Map<string, number>;
  signalIndexById: Map<string, number>;
  /** Street furniture this build drew, mapped and generated, for the build counts. */
  objects: number;
  /** This build's baked lamp light (lampLightMap.ts), or null when it has none. Owned by
   * the build like its meshes: handed to the lit materials on commit, disposed with the
   * layer it was baked for, and never shown while staged. */
  lampLight: LampLightBinding | null;
}

/** Folds a lamp into its cell's signature: everything createStreetLightInstances draws from. */
const signLamp = (hash: number, lamp: LampPlacement): number => {
  let h = hashMix(hash, lamp.x);
  h = hashMix(h, lamp.z);
  h = hashMix(h, lamp.y);
  h = hashMix(h, lamp.yaw);
  h = hashMix(h, lamp.facing);
  h = hashMix(h, lamp.onDeck ? 1 : 0);
  return hashString(h, lamp.style);
};

/** A side of a cell of far trees, metres. Twice the near cells': a cell is up to three draws,
 * and what a phone spends the most on is the number of them. */
const FAR_TREE_CELL_METERS = 512;
/** Whether the woods have bushes between their trunks (undergrowthAt). Off for now: leonel's
 * call, 2026-12-27. */
const WOODS_HAVE_BUSHES: boolean = false;
/** Whether trees have a soft dark patch at their roots (createRootShadeInstances), which in a
 * wood is their only shadow. leonel had it off for a morning, and then back and smaller
 * (2026-12-27). */
const TREES_HAVE_ROOT_SHADE: boolean = true;
/** What a wood's colour is taken down by: the shade of its own canopy, which no tree there
 * casts one by one past the shadow map's reach, and what the gaps between trunks show. */
const CANOPY_SHADE = 0.88;
const CANOPIED: ReadonlySet<string> = new Set(['wood', 'forest']);
/** Metres a bush keeps off the edge of a road: room for the pavement along it. */
const BUSH_ROAD_CLEARANCE = 1.5;
/** Trees whose ground's slope is asked for between yields: four height queries each. */
const SLOPES_PER_YIELD = 100;

/** Folds a tree into its cell's signature: everything createTreeInstances draws from. */
const signTree = (hash: number, tree: TreePlacement): number => {
  let h = hashMix(hash, tree.x);
  h = hashMix(h, tree.z);
  h = hashMix(h, tree.y);
  h = hashMix(h, tree.height);
  h = hashMix(h, tree.radius);
  h = hashMix(h, tree.yaw);
  h = hashMix(h, tree.tint);
  return hashString(h, treeFormOf(tree));
};

interface FarTreeBatch {
  group: THREE.Group;
  meshes: THREE.InstancedMesh[];
}

/** Milliseconds a pump gives the lamp and tree cells while anything is queued: a cell is a
 * millisecond or two, and the nearest go first. */
const PROP_CELL_BUDGET_MS = 2;

const instancedMeshesIn = (group: THREE.Object3D): THREE.InstancedMesh[] =>
  group.children.filter((child): child is THREE.InstancedMesh => child instanceof THREE.InstancedMesh);

const createStreetBuild = (anchor: LocalPoint, from: LocalPoint, objects: number): StreetBuild => {
  const target = new THREE.Group();
  target.name = STREET_LAYER;
  return {
    target,
    anchor: { ...anchor },
    from: { ...from },
    kerbsLaid: false,
    kerbsFirst: false,
    trafficLights: null,
    mastShadows: null,
    neonSigns: null,
    noSigns: null,
    lightShadows: null,
    signBoards: new Set(),
    lampCells: null,
    treeCells: null,
    atTheRoots: [],
    footShade: null,
    clearedTrees: new Set(),
    farTreeCells: new Map(),
    busStops: null,
    props: [],
    heldCars: [],
    heldCarShade: [],
    treeCrowns: null,
    pavements: null,
    groundPaving: null,
    deckPaving: null,
    lamps: [],
    signals: [],
    boards: [],
    standingBoards: [],
    lampIds: new Set(),
    boardIndexById: new Map(),
    signalIndexById: new Map(),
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
  // The world's roots are the still city the sun's shadow cache keeps (layeredShadowPasses.ts).
  markStaticShadowCaster(root);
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
  const plinthMaterial = withLodFade(withFacadeWear(new THREE.MeshStandardMaterial({ color: 0x77716a, roughness: 0.95 }), { fixed: true }), lodFade);
  const rooftopMaterials = {
    chimney: withLodFade(withWear(rainedOn(new THREE.MeshStandardMaterial({ color: 0x7d4b3c, roughness: 0.9 })), { fixed: true }), lodFade),
    hvac: withLodFade(withWear(rainedOn(new THREE.MeshStandardMaterial({ color: 0x868c90, roughness: 0.65, metalness: 0.2 })), { fixed: true, rust: 0.5 }), lodFade),
    skylight: withLodFade(rainedOn(new THREE.MeshStandardMaterial({ color: 0x5c7382, roughness: 0.25, metalness: 0.35 })), lodFade),
    finial: withLodFade(rainedOn(new THREE.MeshStandardMaterial({ color: 0x4f7665, roughness: 0.5, metalness: 0.4 })), lodFade),
  };
  /** World-lifetime materials that disposeMeshesIn must never dispose per rebuild; cleared
   * once in clear() / dispose(). */
  /** The cutting walls' lights' lens, switched on with the street lamps (refreshSceneLighting). */
  const cuttingLightMaterial = createCuttingLightMaterial();
  const sharedMaterials = new Set<THREE.Material>([
    cuttingLightMaterial,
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
    const key = pitched ? `pitched:${style.covering}:${roughness}` : `flat:${style.color}:${roughness}`;
    let material = roofMaterials.get(key);
    if (!material) {
      material = withLodFade(
        withRoofPattern(
          rainedOn(pitched
            ? new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness, side: THREE.DoubleSide })
            : new THREE.MeshStandardMaterial({ color: new THREE.Color(style.color), roughness })),
          style.covering,
        ),
        lodFade,
      );
      roofMaterials.set(key, material);
      sharedMaterials.add(material);
    }
    return { key, material };
  };
  let facadeRenderer: TerminalVelocityFacadeRenderer = createFacadeRenderer(root, { materials: facadeMaterials, lodFade, celShaded: effective.celShaded });
  /** One lamp-pool uniform set for every ground and landuse material of every build,
   * held by reference (see withLampPools), so pointing it at a new build's map reaches
   * them all at once. */
  const lampPoolUniforms = createLampLightUniforms();
  const groundAnchored: THREE.Object3D[] = [];
  let fogCulled: FogCullEntry[] = [];
  /** The committed tunnels' portals: what their insides are seen through. */
  let tunnelMouths: TunnelMouth[] = [];
  /** Renders of the scene so far: what a staged world waiting for its buffers to be
   * uploaded watches for (uploadStagedJob). */
  let framesDrawn = 0;
  // Before every render, after three has placed the camera and before it culls: the
  // tiles past the fog are hidden for this camera (fogCull.ts).
  const previousBeforeRender = scene.onBeforeRender;
  scene.onBeforeRender = function beforeRender(renderer, renderedScene, camera, geometry, material, renderGroup) {
    previousBeforeRender.call(this, renderer, renderedScene, camera, geometry, material, renderGroup);
    framesDrawn += 1;
    if (fogCulled.length && applyFogCull(fogCulled, camera, scene.fog as THREE.Fog | THREE.FogExp2 | null, effective.fineReach, tunnelMouths)) {
      // The runtime draws the sun's shadows again when this moves.
      cellRevision += 1;
    }
    // The runtime draws the sun's shadows again for the trees that have come in reach.
    if (nearTrees.update(nearTreeSources(), anchorX, anchorZ, effective.propDistance + LOD_INSTANCE_REACH)) {
      treesTaken.revision += 1;
      if (nearTrees.shadowsMoved()) cellRevision += 1;
    }
    nearTrees.look(camera);
    // Gathered a walk further than asked, round where the player was up to a walk ago.
    treesTaken.reach = effective.propDistance + LOD_INSTANCE_REACH + 2 * GATHER_SLACK;
    // Those the fade folds away whole inside the edge are left out.
    const inner = effective.propDistance - LOD_FADE_BAND - LOD_INSTANCE_REACH;
    const depth = fogOpaqueDepth(scene.fog as THREE.Fog | THREE.FogExp2 | null);
    const view = viewWatch.look(camera, depth);
    const gathered = farTrees.update(farTreeSources(), viewWatch, view, anchorX, anchorZ, inner, treesTaken);
    grass.look(camera, effective.grassReach);
    // Last: what is above has said which meshes are drawn at all.
    // Without a canvas (a test's stand-in renderer) nothing is too small to draw.
    const lines = (renderer as THREE.WebGLRenderer | null)?.getRenderTarget?.()?.height ?? renderer?.domElement?.height ?? Infinity;
    viewRuns.before(
      [previewStaging?.target ?? root, propCellGroup, skylineGroup, skylineBlockGroup], viewWatch, view,
      gathered ? 0 : PICKED_BYTES_PER_FRAME, (lines / 2) * camera.projectionMatrix.elements[5],
    );
  };
  const previousAfterRender = scene.onAfterRender;
  scene.onAfterRender = function afterRender(...args) {
    viewRuns.after();
    previousAfterRender.apply(this, args);
  };
  const viewWatch = createViewWatch();
  const viewRuns = createViewRuns();
  /** The road surface's tiles, kept from one snapshot to the next (roadSurface.ts). */
  const surfaceTileCache = createSurfaceTileCache();
  /** The surfaces planned at deploy, and what this world last planned that a bake holds
   * (roads/surfaceBake.ts). */
  let surfaceBake: SurfaceBake | null = null;
  let lastDoorPaving: { key: string; ways: SurfaceWay[] } | null = null;
  /** The deck sheets, kept across snapshots the same way (bridgeDecks.ts). */
  const deckSheetCache = createDeckSheetCache();
  const scheduler = createBuildScheduler();
  /** Workers for the road surface's tiles the cache does not have: a streamed snapshot's
   * clipping off the main thread, and across cores (surfacePlanClient.ts). None in Node,
   * where every tile is planned in the build's own slices, as it is in a flushed build. */
  const surfaceOffload: SurfaceTileOffload = {
    plan: (tiles) => surfacePlanClient.plan(tiles),
    mustFinishNow: () => scheduler.isFlushing(),
    wait: () => scheduler.endPump(),
  };
  /** Buildings, roads and props dissolve in where they first appear (revealFade.ts). */
  const revealFade = createRevealFade();
  /** Set while a *full* rebuild is staged. Visibility checks stand down for its
   * duration: the layer they would rebuild is about to be replaced wholesale anyway,
   * and starting one would cancel the full rebuild it is a subset of. */
  let rebuildingAll = false;
  let shaderWarmup: ((object: THREE.Object3D) => void) | null = null;
  scene.add(root);

  let anchorX = 0;
  let anchorZ = 0;
  /** Near-building-style dithered spawn-in fade for trees and parked cars: tracks
   * the live player anchor at effective.propDistance so detail dissolves in and out
   * smoothly around the player instead of popping at the street-layer edge. */
  const propLodFade = createLodFadeUniforms();
  /** The same, nearer, for the lamps, signals and shelters (effective.postDistance),
   * and for the benches, bins and other small things (effective.furnitureDistance). What is
   * built and what gives way to what is the same as ever: only what is drawn stops sooner. */
  const postLodFade = createLodFadeUniforms();
  const furnitureLodFade = createLodFadeUniforms();
  /** And farther, for the ad boards (effective.boardDistance), which are built that much
   * farther out as well (boardReachRound). */
  const boardLodFade = createLodFadeUniforms();
  const footShadeMaterial = createFootShadeMaterial();
  const syncPropLodFade = () => {
    setLodFade(propLodFade, anchorX, anchorZ, effective.propDistance);
    setLodFade(postLodFade, anchorX, anchorZ, effective.postDistance);
    setLodFade(furnitureLodFade, anchorX, anchorZ, effective.furnitureDistance);
    setLodFade(boardLodFade, anchorX, anchorZ, effective.boardDistance);
    setFootShadeReach(footShadeMaterial, effective.furnitureDistance);
  };
  syncPropLodFade();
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
  /** The street detail is asked for further out than the layer that stands was built to. */
  let streetOutgrown = false;
  let revision = 0;
  /** A previewed build in the scene ahead of its commit (RebuildOptions.preview): its
   * materials are lit and clocked along with the committed world's until it is one. */
  let previewStaging: SurfaceBuild | null = null;
  /** A first load or a teleport whose roads are not in the scene yet. Every building waits
   * for them (waitsForRoads), the nearest too: there is no street round the player at all,
   * and the skyline would take half the frame from the build that is bringing one. */
  let roadsAwaited = false;
  /** The cells the committed buildings layer draws in full. Their skyline meshes are
   * hidden, so no building is ever drawn twice, and shown again the moment a layer
   * without them is committed, so none is ever missing. */
  let nearCells: ReadonlySet<number> = new Set();
  /** The skyline: one group outside the root, so a rebuild of the world never takes
   * it down, and one material for the world's lifetime, like the facades'. */
  const skylineGroup = new THREE.Group();
  skylineGroup.name = 'world:skyline';
  markStaticShadowCaster(skylineGroup);
  scene.add(skylineGroup);
  /** The lamp and tree cells. Outside the root, as the skyline is: they outlive the street
   * layer and the world that placed them, a cell at a time, until what stands in them
   * changes. */
  const propCellGroup = new THREE.Group();
  propCellGroup.name = 'world:prop-cells';
  markStaticShadowCaster(propCellGroup);
  scene.add(propCellGroup);
  /** The blades round the camera: outside every rebuild like the skyline, since they are
   * planted as it moves, not by a build (grassTufts.ts). */
  const grass = createGrassLayer(lampPoolUniforms);
  grass.setLook(options);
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
  /** The cells only the skyline covers, a block to a draw once they stand still. */
  const skylineBlockGroup = new THREE.Group();
  skylineBlockGroup.name = 'world:skyline-blocks';
  scene.add(skylineBlockGroup);
  const skylineBlocks = createSkylineBlocks(skylineBlockGroup, skylineMaterial);
  function* skylineBlockCells(): Generator<SkylineBlockCell, void, void> {
    for (const { cx, cz, mesh } of skylineMeshes.values()) if (mesh?.visible && mesh.material === skylineMaterial) yield { cx, cz, mesh };
  }
  let skylineEpoch = 0;
  /** What the buildings cast, a volume a cell, whichever tier draws them (buildingShadows.ts). */
  const buildingShadowGroup = new THREE.Group();
  buildingShadowGroup.name = 'world:building-shadows';
  markStaticShadowCaster(buildingShadowGroup);
  scene.add(buildingShadowGroup);
  /** Seen from behind only, as every closed caster is: a lit wall never shades itself. */
  const buildingShadowMaterial = new THREE.MeshBasicMaterial();
  sharedMaterials.add(buildingShadowMaterial);
  const buildingShadows = new Map<number, BuildingShadowEntry>();
  /** A cell being built between pumps. */
  let buildingShadowJob: BuildJob | null = null;
  let buildingShadowsPlanned: { data: WorldData; x: number; z: number; epoch: number; shown: number } | null = null;
  /** A cell's geometry build in progress, kept across pumps when a dense cell has more
   * buildings than fit SKYLINE_GEOMETRY_SLICE_MS: one central-Stockholm cell cost up to
   * 58ms built whole. Keyed by cell, not cell.key, since a stale cell dropped from the
   * queue (skylineStale) must not resume into a signature it no longer matches. */
  const skylinePartials = new Map<SkylineCell, { build: SkylineGeometryBuild; next: number; preferFull: boolean }>();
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
  /** The pools that were on the ground before these, which the next ones fade in from. */
  let lampLightBefore: LampLightBinding | null = null;
  /** The live animated batches, or null when the current world has none of that kind.
   * Replaced wholesale on commit — a staged build's batches are never driven. */
  let trafficLights: TrafficLightBatch | null = null;
  /** The shadows the traffic lights lay under the street lamps (mastShadows.ts). */
  let mastShadows: MastShadowBatch | null = null;
  /** Every collision frame on screen: the street layer's own, and the lamp and tree cells'. */
  let props: WorldProp[] = [];
  /** The committed street layer's frames, without the cells'. */
  let streetProps: WorldProp[] = [];
  /** See setParkedCarsHeld, and the street layer on screen with cars still to stand in it. */
  let parkedCarsHeld = false;
  let streetShortOfCars: StreetBuild | null = null;
  let treeCrowns: CrownIndex | null = null;
  let pavements: PavementIndex | null = null;
  let groundPaving: PavementIndex | null = null;
  let deckPaving: PavementIndex | null = null;
  let streetLamps: readonly LampPlacement[] = [];
  let streetSignals: readonly TrafficSignal[] = [];
  let streetBoards: readonly NoSignPlacement[] = [];
  /** Every lamp id the committed street layer placed, broken or not. */
  let lampIds: ReadonlySet<string> = new Set();
  let boardIndexById = new Map<string, number>();
  let signalIndexById = new Map<string, number>();
  /** Ids of the props knocked over this session, kept across street rebuilds so that no lamp
   * comes back on and no shade back under where one stood. */
  const knockedOver = new Set<string>();
  /** The trees among them, by the key their root shade is found by (treeKey). */
  const felledTrees = new Map<string, number>();
  /** Of those, the lit boards whose light is still going out, and when each was hit. They stay
   * among the lit ones until it has. */
  const signsBreaking = new Map<string, number>();
  const isOut = (id: string) => knockedOver.has(id) && !signsBreaking.has(id);
  let bridgeColliders: BridgeCollider[] = [];
  /** The committed build's flights of steps, stood on like the doorsteps. */
  let stairs: StairFooting | null = null;
  let streetFooting: { streets: StreetFooting; relief: TerrainIndex } | null = null;
  let tunnelPlan: TunnelPlan | null = null;
  let tunnelFootprints: TunnelFootprints | null = null;
  let railways: WorldRailway[] = [];
  let neonSigns: NeonSignBatch | null = null;
  let noSigns: NoSignBatch | null = null;
  /** The "no" boards the player has been near. A board's place depends on what else is on the
   * map there, and more of it comes in after the first street is up: each stays where it was
   * first seen, for as long as it could stand there at all. */
  const rememberedBoards = new Map<string, NoSignPlacement>();
  let lightShadows: LightShadowBatch | null = null;
  /** The committed build's SurfaceBuild.signBoards. */
  let signBoards: ReadonlySet<string> = new Set();
  let busStops: BusStopBatch | null = null;
  /** The committed build's water/foam materials — see SurfaceBuild.waterMaterials. */
  let waterMaterials: THREE.Material[] = [];
  /** The committed build's own RoadElevationProfile per road id — the same map
   * buildRoadGeometry sampled to place the rendered deck, so physics's ground-height
   * callback (see terminalVelocityRuntime.tsx) reads identical heights rather than a second,
   * independently-derived copy. Empty until the first surfaces build with roads on. */
  let roadElevationProfiles: Map<string, RoadElevationProfile> = new Map();
  /** Last time setAnimationTime was given, replayed into a freshly committed world so
   * its signals show the right aspect on their first frame rather than defaulting to
   * all-red for a tick. */
  let animationTime = 0;
  /** Whether the shader warm-up has compiled each cell layer's programs: once, with the
   * first cell, as warmShadersJob did for the whole batch when it was in the street layer. */
  const cellsWarmed = { lamps: false, trees: false, farTrees: false };
  /** Patched and, the first time, compiled while off screen, so the program warmed is the
   * one that draws it (warmShadersJob). */
  const prepareCell = (group: THREE.Object3D, kind: 'lamps' | 'trees', seenFromAfar?: (mesh: THREE.Mesh) => boolean) => {
    if (kind === 'lamps') applyPropFade(group, postLodFade, seenFromAfar);
    else applyLodFade(group, propLodFade, seenFromAfar);
    revealFade.prepare(group);
    fixTransforms(group);
    if (!cellsWarmed[kind] && shaderWarmup) {
      shaderWarmup(group);
      cellsWarmed[kind] = true;
    }
  };
  /** One set for every lamp cell: with a set each, a street's four or five cells were twenty
   * changes of material a frame, each sending every light and the fog again. */
  const lampMaterials = createStreetLightMaterials();
  /** The same for the street layer's railings and piers. */
  const railingMaterials = createRailingMaterials();
  const pierMaterial = createBridgePierMaterial();
  const parkFenceMaterial = createParkFenceMaterial();
  const treeMaterials = createTreeMaterials();
  // Both sides of the edge the near trees end at. Before prepareCell's own patch, which
  // leaves a material that is in the fade already alone.
  for (const material of [treeMaterials.crown, treeMaterials.trunk]) withLodFade(material, propLodFade, 'near', true);
  withLodFade(treeMaterials.farFading, propLodFade, 'far', true);
  for (const material of [treeMaterials.roots, treeMaterials.woodShade, treeMaterials.undergrowth]) withLodGrowth(material, propLodFade);
  const streetMaterials = [footShadeMaterial, ...Object.values(treeMaterials), ...Object.values(lampMaterials.materials), ...Object.values(railingMaterials), pierMaterial, parkFenceMaterial];
  for (const material of streetMaterials) sharedMaterials.add(material);
  const lampCells = createPropCellLayer<LampPlacement, StreetLightBatch>({
    parent: propCellGroup,
    // The halos ride the cinematic tier, like the light map: on the performance tier the
    // lamps keep their plain lenses and the frame keeps its overdraw.
    build: (lamps) => {
      const batch = createStreetLightInstances(lamps, effective.cinematicMaterials, lampMaterials);
      lamps.forEach((lamp, index) => {
        if (lamp.id && knockedOver.has(lamp.id)) batch.setLit(index, false);
      });
      if (sceneLighting) batch.setNight(sceneLighting.nightFactor);
      batch.setTime(animationTime);
      return batch;
    },
    propsOf: (batch, lamps, x, z) => streetLightProps(batch.group, lamps, x, z),
    idsOf: (lamps) => lamps.map((lamp) => lamp.id ?? ''),
    dispose: (batch) => disposeMeshesIn(batch.group),
    // Its glow is not dissolved with the post: past the detail's reach a street's lamps are
    // points of light over the pools they throw, which stayed there with nothing over them.
    prepare: (batch) => prepareCell(batch.group, 'lamps', (mesh) => mesh.name === LAMP_HALOS_NAME),
    arriving: (batch, lamps) => {
      const every = lamps.map((_, index) => index);
      return instancedMeshesIn(batch.group).map((mesh) => ({ mesh, itemOf: every }));
    },
    onTimes: (batch, times) => batch.setArrivals(times),
    onArrive: (lamp) => revealFade.markCircle('planted', lamp.x, lamp.z, 0),
  });
  /** Kept, not drawn: nearTrees draws the ones round the player out of them. */
  const treeCells = createPropCellLayer<TreePlacement, { group: THREE.Group }>({
    parent: propCellGroup,
    build: (trees) => ({ group: createTreeInstances(trees, treeMaterials) }),
    propsOf: (batch, trees, x, z) => treeProps(batch.group, trees, x, z),
    dispose: (batch) => disposeMeshesIn(batch.group),
    prepare: (batch) => {
      // A wood's trees are the same near and far, and have nothing to dissolve into.
      prepareCell(batch.group, 'trees', (mesh) => mesh.material === treeMaterials.low);
      batch.group.visible = false;
    },
  });
  const nearTrees = createNearTrees();
  propCellGroup.add(nearTrees.group);
  /** The trees the live street layer took out for its lamps and benches, by key. */
  let clearedTrees: ReadonlySet<number> = new Set();
  /** The felled ones that have been taken away, kept for the session. */
  const removedTrees = new Set<number>();
  const treesTaken = {
    revision: 0,
    reach: 0,
    drawnNear: nearTrees.draws,
    cleared: (key: number) => clearedTrees.has(key) || removedTrees.has(key),
  };
  /** The live street layer's root shade and undergrowth, hidden as the cells are. */
  let atTheRoots: THREE.InstancedMesh[] = [];
  let footShade: FootShade | null = null;
  const nearTreeSources = () => [...treeCells.batches()].flatMap(({ group }) => instancedMeshesIn(group)).concat(atTheRoots);
  /** The trees past the near ones' edge, out to the haze: kept, not drawn, as the near ones
   * are (farTrees.ts draws the ones in view out of them). Nothing collides with them, and
   * they neither cast nor take a shadow, so they stay out of `props` and the shadow maps. */
  const farTreeCells = createPropCellLayer<TreePlacement, FarTreeBatch>({
    parent: propCellGroup,
    build: (trees) => {
      const group = createFarTreeInstances(trees, treeMaterials.far);
      return { group, meshes: instancedMeshesIn(group) };
    },
    propsOf: () => [],
    dispose: (batch) => {
      for (const mesh of batch.meshes) mesh.dispose();
    },
    prepare: (batch) => {
      fixTransforms(batch.group);
      batch.group.visible = false;
      if (cellsWarmed.farTrees || !shaderWarmup) return;
      shaderWarmup(batch.group);
      const [cell] = batch.meshes;
      const fading = new THREE.InstancedMesh(cell.geometry, treeMaterials.farFading, 1);
      fading.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3), 3);
      shaderWarmup(fading);
      cellsWarmed.farTrees = true;
    },
  });
  const farTrees = createFarTrees(treeMaterials.farFading);
  propCellGroup.add(farTrees.group);
  const farTreeSources = () => [...farTreeCells.batches()].flatMap(({ meshes }) => meshes);
  let cellPropsVersion = -1;
  let cellRevision = 0;
  /** Lamps or trees are queued or still coming in: `cellRevision` moves once none are. */
  let cellsComing = false;
  /** Recollects `props` when a cell has come or gone since it was last collected: a new
   * array, which is what tells the physics layer to adopt it. */
  const refreshProps = () => {
    const version = lampCells.version() * 0x10000 + treeCells.version();
    if (version === cellPropsVersion) return;
    cellPropsVersion = version;
    props = streetProps.concat(lampCells.props(), treeCells.props());
  };
  /** Builds queued lamp and tree cells, nearest first, until `deadline`. */
  const pumpPropCells = (deadline: number, atLeastOne: boolean) => {
    // The far trees first, ahead of the lamps too: they stand in for the near ones right up to
    // the player (farTrees.ts), and a few cells are every wood in sight.
    if (farTreeCells.pending()) {
      farTreeCells.pump(deadline, atLeastOne);
      return;
    }
    const built = lampCells.pump(deadline, atLeastOne) + treeCells.pump(deadline, atLeastOne && !lampCells.pending());
    if (!built) return;
    refreshProps();
    settlePropCells();
  };
  /** Counts the cells in once every one is built and everything in them has arrived. */
  const settlePropCells = () => {
    if (!cellsComing || lampCells.pending() || treeCells.pending() || lampCells.arriving()) return;
    cellsComing = false;
    cellRevision += 1;
    note('build', () => `lamp and tree cells all in: ${[...lampCells.batches()].length} lamp, ${[...treeCells.batches()].length} tree`);
  };
  const flushPropCells = () => {
    lampCells.flush();
    treeCells.flush();
    farTreeCells.flush();
    refreshProps();
    settlePropCells();
  };
  /** Replayed into a freshly committed world's boards, as the animation time is. */
  let shadowCaster: LightShadowCaster | null = null;
  // The world's rather than a street layer's, which is replaced every hundred metres.
  const silhouettes = createBodySilhouettes(MAX_LIGHT_SHADOWS);
  // In the scene once it has first been asked for, which with shadows on is never.
  const contactShadow = createContactShadow();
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

  /** Procedural building ids hidden because a detailed Mapbox 3D landmark stands in their
   * place. Updated asynchronously as landmark tiles stream in or toggle off. */
  let suppressedBuildingIds = new Set<string>();

  /** The snapshot's buildings by skyline cell, once per snapshot like the metrics. */
  const skylineCellsCache = new WeakMap<WorldData, Map<number, SkylineCell>>();
  /** Each landuse polygon's level in the order landuse is drawn over itself, once per
   * snapshot: over all its parks, so a polygon keeps its level however near the build is. */
  const landuseLevelsCache = new WeakMap<WorldData, Map<WorldArea, number>>();
  function* landuseLevelsFor(data: WorldData): Generator<void, Map<WorldArea, number>, void> {
    let levels = landuseLevelsCache.get(data);
    if (!levels) {
      levels = surfaceBake?.landuseLevels(data) ?? (yield* landuseLevelsJob(data.parks));
      landuseLevelsCache.set(data, levels);
    }
    return levels;
  }

  const skylineCellsFor = (data: WorldData): Map<number, SkylineCell> => {
    let cells = skylineCellsCache.get(data);
    if (cells) return cells;
    cells = new Map<number, SkylineCell>();
    for (const metric of buildingMetricsFor(data)) {
      // A building housing a place is drawn by the place layer (game/places), as a shell
      // the player can walk into; drawn here too, its facades would stand round the shell.
      if (metric.building.place || suppressedBuildingIds.has(metric.building.id)) continue;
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
   * `terrainClearanceFor` gate physics's `groundProfile` (terminalVelocityRuntime.tsx) samples for
   * `buildingColliderDescriptor`, so a building drawn on a landuse mound isn't sunk
   * relative to its own physics collider. Cached per (data, options) via WeakMap so
   * incoming queued snapshots and visibility rebuilds never recompute it. */
  const buildingTerrainCache = new WeakMap<WorldData, { options: RenderOptions; index: TerrainIndex }>();

  const buildingTerrainIndexFor = (data: WorldData): TerrainIndex => {
    const cached = buildingTerrainCache.get(data);
    if (cached && cached.options === options) return cached.index;
    // An object of its own: the doors, facades and footings below are kept by it, and the
    // ground is shared by snapshots and settings under which those differ.
    const index = { ...buildGroundIndex(options.parks, data, options.terrain) };
    buildingTerrainCache.set(data, { options, index });
    return index;
  };

  /** Ground under a building, on the same profile buildingLayer.ts solves its physics
   * collider against (see terminalVelocityRuntime.tsx's groundProfile): every visual piece of it,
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
      const roofColor = new THREE.Color(style.color);
      if (plan.block) {
        pitched = buildBlockRoofData({
          roof: plan.block,
          wallTop: building.height,
          roofColor,
          gableColor: gableTone(new THREE.Color(wallColorOf(data, building)), roofColor),
          triangulate: (outline, yards) => {
            const [contour, ...holes] = [outline, ...yards].map((ring) => ring.map((point) => new THREE.Vector2(point.x, point.z)));
            return THREE.ShapeUtils.triangulateShape(contour, holes);
          },
        });
      } else if (plan.rect && plan.shape !== 'flat' && plan.shape !== 'block') {
        const trim = roofTrimColor(building);
        pitched = buildPitchedRoofData({
          ring: building.rings[0],
          rect: plan.rect,
          shape: plan.shape,
          wallTop: building.height,
          roofColor,
          gableColor: gableTone(new THREE.Color(wallColorOf(data, building)), roofColor),
          ...(plan.spire ? { spire: true } : {}),
          ...(plan.rise ? { rise: plan.rise } : {}),
          ...(trim ? { trimColor: new THREE.Color(trim) } : {}),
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
  const facadeRecordCache = new WeakMap<TerrainIndex, Map<string, TerminalVelocityFacadeBuilding | null>>();

  const facadeRecordsFor = (terrain: TerrainIndex): Map<string, TerminalVelocityFacadeBuilding | null> => {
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
  const skylineRecordCache = new WeakMap<TerrainIndex, Map<string, TerminalVelocityFacadeBuilding | null>>();
  const skylineRecordsFor = (terrain: TerrainIndex): Map<string, TerminalVelocityFacadeBuilding | null> => {
    let cache = skylineRecordCache.get(terrain);
    if (!cache) {
      cache = new Map();
      skylineRecordCache.set(terrain, cache);
    }
    return cache;
  };
  const skylineRecordOf = (data: WorldData, building: WorldBuilding): TerminalVelocityFacadeBuilding | null => {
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

  /** The gaps between the roads that go down into cuttings side by side, and where the streets
   * those leave have their lanes (gores.ts). */
  function* cuttingGoresFor(
    roads: readonly WorldRoad[], profiles: ReadonlyMap<string, RoadElevationProfile>, terrain: TerrainIndex,
  ): Generator<void, { gores: Array<CuttingGore<SunkWay & { road: WorldRoad }>>; inStreet: (x: number, z: number) => boolean }, void> {
    const streets: SurfaceWay[] = [];
    const sunk: Array<SunkWay & { road: WorldRoad }> = [];
    for (const road of roads) {
      if (road.structure === 'tunnel' || road.structure === 'bridge' || road.kind === PIER_KIND || getRoadFamily(road.kind) === 'path' || road.points.length < 2) continue;
      const profile = profiles.get(road.id);
      const base = roadSurfaceElevation(road);
      const { samples } = profile ?? { samples: [] };
      const lift = ({ height, grade }: RoadElevationProfile['samples'][number]) => height - (grade ?? base);
      const before = sunk.length;
      for (const [from, to] of profile && samples.length >= 2 ? offGradeSpans(profile, base) : []) {
        for (const [end, next] of [[from, from + 1], [to, to - 1]]) {
          if (Math.abs(lift(samples[end])) > GRADE_TOLERANCE || lift(samples[next]) >= 0) continue;
          const line = samples.slice(from, to + 1).map((sample) => sample.point);
          const { distanceAlong } = samples[end];
          sunk.push({
            road,
            line: end === to ? line.reverse() : line,
            halfWidth: road.width / 2,
            heightAt: (along) => sampleRoadElevation(profile!, end === to ? distanceAlong - along : distanceAlong + along),
          });
        }
      }
      if (sunk.length === before) streets.push({ points: road.points, halfWidth: road.width / 2, layer: 'carriageway', pavement: 0 });
    }
    yield;
    if (sunk.length === 0) return { gores: [], inStreet: () => false };
    const inStreet = streetsLeft(sunk, streets);
    yield;
    return { gores: yield* cuttingGoresJob(sunk, streets, (x, z) => roadGradeAtXZ(x, z, CARRIAGEWAY_BASE_ELEVATION, terrain)), inStreet };
  }

  /** The snapshot's roundabouts (roundabouts.ts), found once for as long as its roads are. */
  const roundaboutsCache = new WeakMap<readonly WorldRoad[], Roundabout[]>();
  function* roundaboutsFor(data: WorldData): Generator<void, readonly Roundabout[], void> {
    let found = roundaboutsCache.get(data.roads);
    if (!found) roundaboutsCache.set(data.roads, found = yield* findRoundaboutsJob(data.roads));
    return found;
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
    const key = doorPavingKey({
      data, ways, focus, profiles: profiles ?? new Map(), settings: [options.facades, options.parks, options.terrain, options.world],
    });
    const baked = key ? surfaceBake?.doorPaving(key) : null;
    if (baked) return baked;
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
    const laid = yield* doorPavingJob(paved, {
      paving,
      clear: (ax, az, bx, bz, inside) => !lineBlocked(ax, az, bx, bz, data.buildings, data.water, inside),
      footpaths: options.world.roads === 'all',
      pavedAt: (x, z) => !!density && densityAt(density, x, z) >= PAVED_PATH_MIN_DENSITY,
    });
    lastDoorPaving = key ? { key, ways: laid } : null;
    return laid;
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
  ): TerminalVelocityFacadeBuilding | null => {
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

  /** The lighting refreshSceneLighting gives the committed build, for a previewed one's
   * materials: asked again as the preview fills in, since each layer mints its own. */
  const lightPreview = () => {
    if (!previewStaging) return;
    for (const material of previewStaging.roadMaterials.values()) {
      applyLampLight(material.uniforms, lampLight);
      if (sceneLighting) applySceneLighting(material, sceneLighting);
    }
    if (sceneLighting) for (const material of previewStaging.waterMaterials) setWaterSky(material, sceneLighting);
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
    applyLampLight(BODY_LAMP_UNIFORMS, lampLight);
    lightPreview();
    if (!sceneLighting) return;
    for (const material of facadeMaterials.values()) applySceneLighting(material, sceneLighting);
    for (const material of roadMaterials.values()) applySceneLighting(material, sceneLighting);

    for (const material of skylineMaterials) applySceneLighting(material, sceneLighting);
    setLampPoolNight(lampPoolUniforms, sceneLighting.nightFactor);
    setLampPoolNight(BODY_LAMP_UNIFORMS, sceneLighting.nightFactor);
    // Water reflects the sky the dome is drawing, so it has to change when the sky does.
    for (const material of waterMaterials) setWaterSky(material, sceneLighting);
    // The lamps are baked, not simulated: what "switching them on" means is repainting
    // one material from the same night factor everything else is shaded by.
    for (const batch of lampCells.batches()) batch.setNight(sceneLighting.nightFactor);
    trafficLights?.setNight(sceneLighting.nightFactor);
    mastShadows?.setNight(sceneLighting.nightFactor);
    busStops?.setNight(sceneLighting.nightFactor);
    noSigns?.update(sceneLighting.nightFactor);
    lightShadows?.setNight(sceneLighting.nightFactor);
    setCuttingLightNight(cuttingLightMaterial, sceneLighting.nightFactor);
  };

  /** A traffic light has changed: so has the light it throws on all that stands round it. */
  const recolorSignal = (signal: TrafficSignal) => {
    if (!signal.id || !lampLight) return;
    const { heads, walk } = trafficSignalSpill(signal, animationTime);
    lampLight.recolor(signal.id, heads);
    lampLight.recolor(walkSpillId(signal.id), walk);
  };

  /** Takes each board being broken a step further, and puts out those that are done. */
  const breakSigns = () => {
    for (const [id, brokenAt] of signsBreaking) {
      const elapsed = animationTime - brokenAt;
      if (elapsed >= BREAKING_SECONDS) {
        signsBreaking.delete(id);
        applyKnockedOver(id);
        continue;
      }
      const board = streetBoards.find((candidate) => candidate.id === id);
      const index = boardIndexById.get(id);
      if (!board?.flicker || index === undefined) continue;
      board.flicker.brokenAt = brokenAt;
      noSigns?.setLevel(index, lightLevel(board.flicker, animationTime));
    }
  };

  /** Pushes the current clock into whatever animates itself. Safe to call every frame
   * and safe to call with nothing built: both batches no-op when empty. */
  const refreshAnimation = () => {
    trafficLights?.update(animationTime, recolorSignal);
    neonSigns?.update(animationTime, sceneLighting?.nightFactor ?? 0);
    for (const batch of lampCells.batches()) batch.setTime(animationTime);
    busStops?.setTime(animationTime);
    noSigns?.setTime(animationTime);
    mastShadows?.setTime(animationTime);
    lightShadows?.setTime(animationTime);
    breakSigns();
    // By day no pool shows, and what is sent of the map would be sent for nothing.
    if ((sceneLighting?.nightFactor ?? 0) > 0 && lampLight) {
      lampLight.flicker(animationTime, anchorX, anchorZ);
      lampLight.fade(animationTime);
    }
    setWindTime(animationTime);
    grass.setTime(animationTime);
    // One uniform write per material, and there is one pair of them for the whole build.
    for (const material of waterMaterials) setWaterAnimationTime(material, animationTime);
    for (const material of previewStaging?.waterMaterials ?? []) setWaterAnimationTime(material, animationTime);
  };

  /** Lets the pools on the ground go, for the next to fade in from. */
  const dropLampLight = () => {
    lampLightBefore = lampLight ?? lampLightBefore;
    lampLight?.texture.dispose();
    lampLight = null;
  };
  const takeLampLight = (next: LampLightBinding | null) => {
    lampLight = next;
    next?.fadeFrom(lampLightBefore, animationTime);
    lampLightBefore = null;
  };

  const disposeMesh = (child: THREE.Object3D) => {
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
  };
  const disposeMeshesIn = (object: THREE.Object3D) => object.traverse(disposeMesh);

  /** What has been swapped out of the scene and is still to be disposed of. */
  const retired: THREE.Object3D[] = [];
  const drainRetired = (deadline: number) => {
    // A few at a time, since a clock read costs about what an empty group does.
    while (retired.length) {
      for (let count = 0; count < 8 && retired.length; count += 1) {
        const object = retired.pop()!;
        retired.push(...object.children);
        disposeMesh(object);
      }
      if (performance.now() >= deadline) return;
    }
  };
  /**
   * Disposes of a layer the scene has just swapped for another, over the frames that follow:
   * a world is hundreds of meshes, each a handful of buffers to delete, and all of them went
   * in the one frame that also draws the new world for the first time. After it rather than
   * before, a program both worlds use is also never dropped to be compiled again.
   *
   * At once where no frame is being drawn (Node, the tests, behind the curtain): then
   * nothing waits on it.
   */
  const retire = (object: THREE.Object3D) => {
    if (framesDrawn === 0) disposeMeshesIn(object);
    else retired.push(object);
  };

  /** Drops the current root and everything under it. Deliberately does *not* touch
   * facadeMaterials: those are keyed by facade profile, not by building, so they stay
   * valid across any rebuild, and disposing them here forced a full recompile of every
   * facade shader on each streamed world — one of the two things that made streaming
   * freeze the game. Only the final dispose() below clears them. */
  const disposeRoot = () => {
    facadeRenderer.dispose();
    root.removeFromParent();
    retire(root);
    // These live in the surfaces layer that just went away. A rebuild reassigns them a
    // moment later; anything else must not be left holding meshes off the scene graph.
    trafficLights = null;
    mastShadows = null;
    // Nor stood on: a flight no longer drawn is no longer there.
    stairs = null;
    streetFooting = null;
    props = [];
    neonSigns = null;
    noSigns = null;
    lightShadows = null;
    signBoards = new Set();
    busStops = null;
    // Disposed along with the meshes that held them; keeping the references would leave
    // refreshAnimation writing into materials that no longer exist on any mesh.
    waterMaterials = [];
    // Baked for the root that just went away. The never-disposed facade materials still
    // point at it until the next refreshSceneLighting re-points them, which a commit does
    // before anything renders.
    dropLampLight();
  };

  /**
   * disposeRoot for a world swapped in under layers already on screen: the street layer,
   * and with `buildings` the buildings layer too, with everything the world holds of them
   * (what animates, lights, collides and is stood on), are taken off the root first and
   * handed back, to go on the new root until the new world's own replace them.
   */
  const disposeRootKeeping = (buildings: boolean): THREE.Object3D[] => {
    const kept = root.children.filter((child) => child.name === STREET_LAYER || (buildings && child.name === BUILDINGS_LAYER));
    for (const layer of kept) layer.removeFromParent();
    if (!buildings) facadeRenderer.dispose();
    root.removeFromParent();
    retire(root);
    waterMaterials = [];
    return kept;
  };

  const clear = () => {
    disposeRoot();
    for (const material of facadeMaterials.values()) material.dispose();
    facadeMaterials.clear();
    for (const material of roofMaterials.values()) material.dispose();
    roofMaterials.clear();
    plinthMaterial.dispose();
    cuttingLightMaterial.dispose();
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
    existing.removeFromParent();
    retire(existing);
  };

  /** Tears down the street layer and its baked light, and leaves everything else. The
   * references to its batches are reassigned by the adoptStreet that follows. */
  const disposeStreetLayer = () => {
    const existing = root.children.find((child) => child.name === STREET_LAYER);
    if (existing) {
      existing.removeFromParent();
      retire(existing);
    }
    dropLampLight();
  };

  /** Turns off every active light channel owned by `propId` on the committed street layer, and
   * takes the shade from its foot. */
  const applyKnockedOver = (propId: string) => {
    footShade?.lift(propId);
    const felled = felledTrees.get(propId);
    if (felled !== undefined) for (const mesh of atTheRoots) liftRootShade(mesh, felled);
    if (lampIds.has(propId)) {
      // Its cell may not be built yet; one built later switches it off itself.
      const lamp = lampCells.find(propId);
      lamp?.batch.setLit(lamp.index, false);
      if (streetLamps.some((lamp) => lamp.id === propId)) {
        streetLamps = streetLamps.filter((lamp) => lamp.id !== propId);
      }
      lampLight?.extinguish(propId);
      lightShadows?.setDisabled(propId);
      mastShadows?.setDisabled(propId);
    }
    const boardIndex = boardIndexById.get(propId);
    if (boardIndex !== undefined && !signsBreaking.has(propId)) {
      noSigns?.setLevel(boardIndex, 0);
      if (streetBoards.some((board) => board.id === propId)) {
        streetBoards = streetBoards.filter((board) => board.id !== propId);
      }
      lampLight?.extinguish(propId);
      lightShadows?.setDisabled(propId);
    }
    const signalIndex = signalIndexById.get(propId);
    if (signalIndex !== undefined) {
      trafficLights?.setLit(signalIndex, false);
      if (streetSignals.some((head) => head.id === propId)) {
        streetSignals = streetSignals.filter((head) => head.id !== propId);
      }
      lampLight?.extinguish(propId);
      lampLight?.extinguish(walkSpillId(propId));
      lightShadows?.setDisabled(propId);
      mastShadows?.setDisabled(propId);
    }
  };

  const rememberBoards = (placed: readonly NoSignPlacement[]) => {
    // Kept in the order they were first stood in, so the ones a full memory loses are the
    // ones longest left behind.
    for (const board of placed) {
      const key = `${board.x}:${board.z}`;
      rememberedBoards.delete(key);
      rememberedBoards.set(key, board);
    }
    for (const key of rememberedBoards.keys()) {
      if (rememberedBoards.size <= MAX_REMEMBERED_BOARDS) break;
      rememberedBoards.delete(key);
    }
  };

  /** Makes `street` the live street layer: what animates, lights, collides and is stood on. */
  const adoptStreet = (street: StreetBuild) => {
    trafficLights = street.trafficLights;
    mastShadows = street.mastShadows;
    if (sceneLighting) mastShadows?.setNight(sceneLighting.nightFactor);
    neonSigns = street.neonSigns;
    noSigns = street.noSigns;
    lightShadows = street.lightShadows;
    lightShadows?.setCaster(shadowCaster);
    if (sceneLighting) lightShadows?.setNight(sceneLighting.nightFactor);
    signBoards = street.signBoards;
    busStops = street.busStops;
    const player = { x: anchorX, z: anchorZ };
    lampCells.retarget(street.lampCells ?? new Map(), street.anchor.x, street.anchor.z, player);
    treeCells.retarget(street.treeCells ?? new Map(), street.anchor.x, street.anchor.z, player);
    farTreeCells.retarget(street.farTreeCells, street.anchor.x, street.anchor.z, player);
    cellsComing ||= lampCells.pending() > 0 || treeCells.pending() > 0;
    streetProps = street.props;
    cellPropsVersion = -1;
    refreshProps();
    {
      const lamps = lampCells.lastRetarget();
      const trees = treeCells.lastRetarget();
      note('build', () => `lamp cells: ${lamps.kept} kept, ${lamps.queued} to build, ${lamps.dropped} dropped; `
        + `tree cells: ${trees.kept} kept, ${trees.queued} to build, ${trees.dropped} dropped`);
    }
    atTheRoots = street.atTheRoots;
    footShade = street.footShade;
    clearedTrees = street.clearedTrees;
    treesTaken.revision += 1;
    treeCrowns = street.treeCrowns;
    pavements = street.pavements;
    groundPaving = street.groundPaving;
    deckPaving = street.deckPaving;
    streetLamps = street.lamps;
    streetSignals = street.signals;
    streetBoards = street.boards;
    rememberBoards(street.standingBoards);
    lampIds = street.lampIds;
    boardIndexById = street.boardIndexById;
    signalIndexById = street.signalIndexById;
    takeLampLight(street.lampLight);
    // Replay anything knocked over while this street build was staged in the background.
    for (const id of knockedOver) applyKnockedOver(id);
    builtCounts = { ...builtCounts, objects: street.objects };
    streetFrom = street.from;
    streetAt = street.anchor;
    streetShortOfCars = street.heldCars.length ? street : null;
    // Let go while this layer was being built without them.
    if (!parkedCarsHeld) standHeldCars();
  };

  /**
   * Lights a street layer still being built as far as it is on screen (kerbsLaid): its lamps go
   * up, its traffic lights run and its pools are what the ground is lit by. The rest is
   * `adoptStreet`'s, which goes over all of this again once the layer is whole.
   */
  const showKerbs = (street: StreetBuild) => {
    trafficLights = street.trafficLights;
    busStops = street.busStops;
    lampCells.retarget(street.lampCells ?? new Map(), street.anchor.x, street.anchor.z, { x: anchorX, z: anchorZ });
    cellsComing ||= lampCells.pending() > 0;
    streetLamps = street.lamps;
    streetSignals = street.signals;
    lampIds = street.lampIds;
    signalIndexById = street.signalIndexById;
    dropLampLight();
    takeLampLight(street.lampLight);
    refreshSceneLighting();
    refreshAnimation();
  };

  const standHeldCars = () => {
    const street = streetShortOfCars;
    streetShortOfCars = null;
    const group = street && createParkedCarInstances(street.heldCars);
    if (!group) return;
    applyPropFade(group, propLodFade);
    revealFade.prepare(group);
    shaderWarmup?.(group);
    fixTransforms(group);
    street.target.add(group);
    revealFade.reveal(group);
    const cars = parkedCarProps(group, street.heldCars, street.anchor.x, street.anchor.z);
    const shade = createFootShade(street.heldCarShade, footShadeMaterial, street.anchor.x, street.anchor.z);
    if (shade) {
      fixTransforms(shade.mesh);
      street.target.add(shade.mesh);
    }
    streetProps = streetProps.concat(cars);
    cellPropsVersion = -1;
    refreshProps();
    revision += 1;
    refreshSceneLighting();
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
  const createBuildingsRenderer = (layer: THREE.Group, detailX = anchorX, detailZ = anchorZ): TerminalVelocityFacadeRenderer =>
    createFacadeRenderer(layer, {
      maxInstances: effective.facadeInstances,
      materials: facadeMaterials,
      secondaryDetails: effective.secondaryDetails,
      detailCastShadow: effective.shadowTier !== 'performance',
      // Built that much farther than they are seen: they dissolve in with the street's props.
      detailAnchor: { x: detailX, z: detailZ, radius: effective.propDistance + NEAR_REBUILD_METERS },
      lodFade,
      detailFade: propLodFade,
      celShaded: effective.celShaded,
    });

  function* buildBuildingsInto(
    layer: THREE.Group,
    renderer: TerminalVelocityFacadeRenderer,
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
    const facadeFor = (building: WorldBuilding): TerminalVelocityFacadeBuilding | null =>
      (shops && streets && walks ? facadeRecordFor(data, building, shops, streets, walks) : null);
    const facadeRecords = useFacades ? new Map<string, TerminalVelocityFacadeBuilding | null>() : null;
    if (facadeRecords) {
      let wallBudget = effective.facadeInstances;
      let solved = 0;
      const facadeCutoffSq = nearBounds && skylineShown() && !coversSkyline(nearBounds.radius) ? (nearBounds.radius + 2) ** 2 : Infinity;
      for (let index = 0; index < visibleBuildings.length; index += 1) {
        const building = visibleBuildings[index];
        // Elevated parts (skybridges, overhangs) render via the near-skyline path so
        // their walls start cleanly at baseY + minHeight with an underside soffit cap
        // rather than drawing WALL_BASE_SINK below their floor.
        if ((building.minHeight ?? 0) > 0) continue;
        // 128m cells extend well past nearLodRadius; buildings wholly outside radius + 2m
        // are 100% discarded by lodFade and rendered by the edge skyline cell instead, so
        // skipping them preserves Performance's 600-wall facade cap for visible buildings.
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
      records: FaceRecords;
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
          : areaGeometry(building.rings[0] ?? [], baseY + building.height + roofStyle.capLift, courtyardsOf(building));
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
            bucket = { material, geometries: [], records: new FaceRecords() };
            roofBuckets.set(key, bucket);
          }
          bucket.geometries.push(roofGeo);
          bucket.records.add(record, faceCount);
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
          // Its shadow is the cell's (buildingShadows.ts), as the walls' is.
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          mesh.userData[INSPECTION_USER_DATA_KEY] = bucket.records;
          roofs.add(mesh);
          yield;
        }
      }
      if (effective.secondaryDetails && rooftopInputs.length > 0) {
        yield;
        const details = collectRooftopDetails(rooftopInputs);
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
        mesh.renderOrder = WALLS_RENDER_ORDER;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        const records = fallbacks.map((building) => buildingRecord(building, data.source));
        mesh.userData[INSPECTION_USER_DATA_KEY] = faceRecordsOf(faces, records);
        buildingsGroup.add(mesh);
      }
    }
    if (anyWalls && terrainIndex.elevation) {
      yield;
      const plinths = buildPlinthGeometry(visibleBuildings
        .filter((building) => !(building.minHeight && building.minHeight > 0))
        .flatMap((building) => {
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
          const ground = footprintGroundOf(data, building);
          return [
            { ring: building.rings[0] ?? [], ...ground, ...(doors.length ? { doors } : {}) },
            ...courtyardsOf(building).map((ring) => ({ ring, yard: true, ...ground })),
          ];
        }));
      if (plinths) {
        const mesh = new THREE.Mesh(plinths, plinthMaterial);
        mesh.name = 'world:building-plinths';
        mesh.renderOrder = WALLS_RENDER_ORDER;
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        group('plinths').add(mesh);
      }
    }
    if (useFacades) {
      yield;
      const facades = visibleBuildings
        .map((building) => facadeRecords?.get(building.id))
        .filter((value): value is TerminalVelocityFacadeBuilding => value != null);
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
      ...(building.rings.length > 1 ? { yards: courtyardsOf(building) } : {}),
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
    !coversSkyline(radius) && skylineCellFarthest(cx, cz, x, z) > radius - LOD_FADE_BAND;

  /** Whether a near tier of this radius is all of the city in sight. Nothing fades then: its
   * edge is in the haze, and so are the few skyline cells past it, which the player comes up to
   * between two builds of it. */
  function coversSkyline(radius: number): boolean {
    return radius >= effective.skylineDistance;
  }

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
      skylineBlocks.release(entry.mesh);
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

  /** Builds (or rebuilds) one cell's skyline mesh, up to `deadline`; returns whether it
   * finished. A cell with more buildings than fit one slice resumes from where it left
   * off on the next call (skylinePartials), and the mesh it replaces, if any, stays on
   * screen until it is finished, so a new snapshot never blanks a cell while it is redone. */
  const buildSkylineCell = (data: WorldData, cell: SkylineCell, isEdge = false, deadline = Infinity): boolean => {
    const preferFull = isEdge || nearCells.has(cell.key);
    let partial = skylinePartials.get(cell);
    if (!partial || partial.preferFull !== preferFull) {
      partial = { build: beginSkylineGeometry(), next: 0, preferFull };
      skylinePartials.set(cell, partial);
    }
    while (partial.next < cell.metrics.length) {
      const metric = cell.metrics[partial.next];
      addSkylineBuilding(partial.build, partial.next, skylineBuildingFor(data, metric.building, preferFull));
      partial.next += 1;
      if (partial.next < cell.metrics.length && performance.now() >= deadline) return false;
    }
    skylinePartials.delete(cell);
    const faces = partial.build.faceBuildings;
    const geometry = finishSkylineGeometry(partial.build);
    const contextCount = preferFull || effective.matchedSkyline ? cellFullContextCount(data, cell) : 0;
    disposeSkylineEntry(cell.key);
    let mesh: THREE.Mesh | null = null;
    if (geometry) {
      mesh = new THREE.Mesh(geometry, skylineMaterial);
      mesh.name = `world:skyline:${cell.cx}:${cell.cz}`;
      mesh.renderOrder = WALLS_RENDER_ORDER;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.visible = !nearCells.has(cell.key);
      // Its records are the skyline's own or the near tier's (skylineRecordOf): none of the
      // street's, so the inspector answers for each building as it does for a box.
      const records = cell.metrics.map(({ building }) => buildingRecord(building, data.source));
      mesh.userData[INSPECTION_USER_DATA_KEY] = faceRecordsOf(faces, records);
      // One program for every cell: compiled with the first, before it is ever drawn.
      revealFade.prepare(mesh);
      if (!skylineWarmed && shaderWarmup) {
        skylineWarmed = true;
        shaderWarmup(mesh);
        // Warm skylineFadeMaterial too so crossfading edge cells never compile mid-frame.
        mesh.material = skylineFadeMaterial;
        revealFade.prepare(mesh);
        shaderWarmup(mesh);
        mesh.material = skylineMaterial;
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
    if (mesh && mesh.visible) revealFade.reveal(mesh);
    skylineBlocks.touch();
    return true;
  };

  /**
   * Shows every built cell the near tier does not cover; and, once the near tier can
   * dissolve into it (lodFadeReady), the near cells reaching into the fade's band too,
   * fading in. Points the fade at the near tier on screen, or turns it off.
   */
  const applySkylineVisibility = () => {
    const fade = lodFadeReady();
    setLodFade(lodFade, nearLodX, nearLodZ, fade && !coversSkyline(nearLodRadius) ? nearLodRadius : null);
    // In every tier, and the far cells too: the shadow map reaches past the near tier at any
    // quality, and a wall that only took a shadow once it had its facade went dark as the
    // player came up to it. Past the map it is one comparison a pixel and no fetch.
    for (const material of skylineMaterials) material.uniforms.uReceiveShadow.value = effective.shadows ? 1 : 0;
    skylineBlocks.touch();
    for (const [key, entry] of skylineMeshes) {
      if (!entry.mesh) continue;
      if (!nearCells.has(key)) {
        entry.mesh.material = skylineMaterial;
        entry.mesh.visible = true;
        continue;
      }
      skylineBlocks.release(entry.mesh);
      const visibleEdge = fade && nearCellOnEdge(entry.cx, entry.cz, nearLodX, nearLodZ, nearLodRadius);
      if (entry.mesh.material !== skylineFadeMaterial) {
        entry.mesh.material = skylineFadeMaterial;
        revealFade.prepare(entry.mesh);
      }
      entry.mesh.visible = visibleEdge;
      if (visibleEdge) revealFade.reveal(entry.mesh);
    }
  };

  /** Latest snapshot known to the world: a queued streamed snapshot before its full
   * rebuild starts, else the current one. Missing skyline cells build from this right
   * away so buildings in a newly entered area appear alongside their colliders. */
  const latestSkylineData = (): WorldData | null => queuedData ?? currentData;

  /**
   * Whether a cell with nothing on screen yet has to wait for the roads under it: the
   * skyline is quick to build and the roads are not, so a snapshot's far blocks used to
   * stand on bare ground for the seconds its roads took. Only while a build that brings
   * those roads is under way or waiting; with none coming, a block is better than a gap.
   */
  const waitsForRoads = (cell: SkylineCell, distanceSq: number): boolean => {
    if (!options.roads) return false;
    if (roadsAwaited) return true;
    if (!rebuildingAll && !queuedData) return false;
    // Its colliders are live already: never a wall that cannot be seen.
    if (distanceSq <= COLLIDER_PRIORITY_RADIUS ** 2) return false;
    if (!streetContext) return false;
    const { surfaceCenter, surfaceReach } = streetContext;
    return Math.hypot((cell.cx + 0.5) * SKYLINE_CELL_METERS - surfaceCenter.x, (cell.cz + 0.5) * SKYLINE_CELL_METERS - surfaceCenter.z) > surfaceReach;
  };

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
      skylinePartials.clear();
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
      // Never drawn, while all in sight is in full: one leaving the near tier is built with the
      // layer without it (ensureSkylineFor).
      if (hidden && coversSkyline(nearLodRadius)) continue;
      if (!hidden && !skylineMeshes.has(cell.key)) {
        if (!waitsForRoads(cell, distanceSq)) missing.push({ cell, distanceSq });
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
    // Drop any cell's build in progress that the fresh plan no longer wants: its data or
    // position moved on, so resuming it would waste the slice on a cell nothing will show.
    if (skylinePartials.size) {
      const stillWanted = new Set(missingSkylineQueue);
      for (const cell of skylineQueue) stillWanted.add(cell);
      for (const cell of skylinePartials.keys()) if (!stillWanted.has(cell)) skylinePartials.delete(cell);
    }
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
    // True only for a queue of cells with no mesh at all yet: forces the first cell past
    // the deadline so a collider is never left standing in empty air. A stale/rebuild
    // cell's old mesh stays on screen until the new one replaces it (buildSkylineCell's
    // own comment), so that queue is let through sliced even when atLeastOne is set.
    guaranteeVisible: boolean,
  ): number => {
    let built = 0;
    while (queue.length && (performance.now() < deadline || (atLeastOne && built === 0))) {
      const cell = queue[0];
      const onEdge = nearCells.has(cell.key) && nearCellOnEdge(cell.cx, cell.cz, nearLodX, nearLodZ, nearLodRadius);
      // Queued against an older snapshot, or already built since: skip it.
      if (cells.get(cell.key) !== cell || !skylineStale(cell, data, onEdge)) {
        skylinePartials.delete(cell);
        queue.shift();
        continue;
      }
      // Its records solved first, as far as the deadline allows: the cell waits at the
      // front of the queue for the next call to finish them. One that must be built now
      // is — records are cheap (SKYLINE_RECORD_SLICE_MS's own note), so forcing them
      // through on a forced call, even for a stale/rebuild cell, is never the slow part;
      // without this a forced call with an already-past deadline (flushSkyline's -Infinity)
      // would see every uncached building trip the deadline check at once and never cache
      // any of them, making no progress call after call.
      const buildings = cell.metrics.map(({ building }) => building);
      const forceRecords = atLeastOne && built === 0;
      if (!prepareSkylineRecords(data, buildings, forceRecords ? Infinity : deadline)) break;
      // Its geometry too, a dense cell's own slice at a time: still at the front of the
      // queue (and keeping its partial build) until a call finishes it. Only forced past
      // the deadline for guaranteeVisible's cells, whose first slice can cost tens of ms.
      const forceGeometry = guaranteeVisible && forceRecords;
      if (!buildSkylineCell(data, cell, onEdge, forceGeometry ? Infinity : deadline)) break;
      queue.shift();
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
      skylinePartials.delete(front);
      missingSkylineQueue.shift();
    }
    if (!missingSkylineQueue.length) return;
    const nearest = missingSkylineQueue[0];
    const inColliderReach = skylineCellDistanceSq(nearest.cx, nearest.cz, anchorX, anchorZ) <= COLLIDER_PRIORITY_RADIUS ** 2;
    if (!inColliderReach && performance.now() >= deadline) return;
    const built = drainSkylineQueue(missingSkylineQueue, data, cells, deadline, inColliderReach, true);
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
    let built = drainSkylineQueue(missingSkylineQueue, data, cells, deadline, atLeastOne, true);
    if (!missingSkylineQueue.length) {
      // A stale cell's old mesh stays shown until this rebuild finishes, so it never
      // needs the missing queue's forced-complete guarantee: never Infinity here.
      built += drainSkylineQueue(skylineQueue, data, cells, deadline, atLeastOne && built === 0, false);
    }
    skylineBuiltSincePlan += built;
    if (!missingSkylineQueue.length && !skylineQueue.length && skylineBuiltSincePlan) {
      note('build', () => `skyline: ${skylineBuiltSincePlan} cells built, ${skylineMeshes.size} standing`);
      skylineBuiltSincePlan = 0;
    }
  };

  const disposeBuildingShadow = (key: number) => {
    const mesh = buildingShadows.get(key)?.mesh;
    if (mesh) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      cellRevision += 1;
    }
    buildingShadows.delete(key);
  };

  const buildingShadowStale = (data: WorldData, cell: SkylineCell): boolean => {
    const entry = buildingShadows.get(cell.key);
    return !entry || entry.signature !== cell.signature || entry.epoch !== skylineEpoch
      // The same houses on ground that has come in since: theirs would hang over them.
      || Math.abs(entry.baseY - baseYOf(data, cell.metrics[0].building)) > 0.1;
  };

  /** Builds one cell's volume; the one it replaces casts until it is whole. */
  function* buildingShadowJobFor(data: WorldData, cell: SkylineCell): BuildJob {
    const epoch = skylineEpoch;
    const terrain = buildingTerrainIndexFor(data);
    // A corner stands off the centroid's ground only where the ground is real (footprintGroundOf).
    const groundAt = terrain.elevation ? (x: number, z: number) => terrainHeightAtXZIndexed(x, z, terrain) : undefined;
    const build = beginBuildingShadows();
    for (let index = 0; index < cell.metrics.length; index += 1) {
      if (index % BUILDING_SHADOWS_PER_YIELD === BUILDING_SHADOWS_PER_YIELD - 1) yield;
      const { building } = cell.metrics[index];
      const { style, pitched } = roofOf(data, building);
      const ground = footprintGroundOf(data, building);
      addBuildingShadow(build, {
        ring: building.rings[0] ?? [],
        yards: courtyardsOf(building),
        baseY: ground.base,
        footing: ground.low,
        groundAt,
        height: building.height,
        minHeight: building.minHeight ?? 0,
        capLift: style.capLift,
        pitched,
      });
    }
    const geometry = finishBuildingShadows(build);
    disposeBuildingShadow(cell.key);
    let mesh: THREE.Mesh | null = null;
    if (geometry) {
      mesh = new THREE.Mesh(geometry, buildingShadowMaterial);
      mesh.name = `world:building-shadow:${cell.cx}:${cell.cz}`;
      mesh.castShadow = true;
      mesh.layers.set(SHADOW_ONLY_LAYER);
      mesh.matrixAutoUpdate = false;
      buildingShadowGroup.add(mesh);
      // The runtime draws the sun's shadows again when this moves.
      cellRevision += 1;
    }
    buildingShadows.set(cell.key, { cx: cell.cx, cz: cell.cz, mesh, signature: cell.signature, epoch, baseY: baseYOf(data, cell.metrics[0].building) });
  }

  /** The nearest cell in reach with buildings on screen and no volume of its own, or an old
   * one. Lets go of those far behind. */
  const nextBuildingShadow = (data: WorldData): SkylineCell | null => {
    const cells = skylineCellsFor(data);
    const keepSq = (BUILDING_SHADOW_REACH + BUILDING_SHADOW_RELEASE_MARGIN) ** 2;
    // Those of a snapshot still being built stand on until it is in, as the skyline's do.
    const previewing = queuedData !== null || rebuildingAll;
    for (const [key, { cx, cz }] of buildingShadows) {
      if (skylineCellDistanceSq(cx, cz, anchorX, anchorZ) > keepSq || (!previewing && !cells.has(key))) disposeBuildingShadow(key);
    }
    let nearest: SkylineCell | null = null;
    let nearestSq = BUILDING_SHADOW_REACH ** 2;
    for (const cell of cells.values()) {
      // No shadow of a house that is not there yet.
      if (!skylineMeshes.has(cell.key) && !nearCells.has(cell.key)) continue;
      const distanceSq = skylineCellDistanceSq(cell.cx, cell.cz, anchorX, anchorZ);
      if (distanceSq > nearestSq || (nearest && distanceSq === nearestSq) || !buildingShadowStale(data, cell)) continue;
      nearest = cell;
      nearestSq = distanceSq;
    }
    return nearest;
  };

  /** Builds the volumes missing round the player until `deadline`. */
  const pumpBuildingShadows = (deadline: number) => {
    const data = latestSkylineData();
    if (!data || !skylineShown() || !effective.shadows) {
      buildingShadowJob = null;
      buildingShadowsPlanned = null;
      for (const key of [...buildingShadows.keys()]) disposeBuildingShadow(key);
      return;
    }
    const was = buildingShadowsPlanned;
    const shown = skylineMeshes.size + nearCells.size * 0x10000;
    // Asked every frame: with every volume up, nothing is looked through until something moves.
    if (!buildingShadowJob && was && was.data === data && was.epoch === skylineEpoch && was.shown === shown
      && Math.hypot(anchorX - was.x, anchorZ - was.z) <= SKYLINE_REPLAN_METERS) return;
    // One begun on another snapshot or ground would file its volume as today's.
    if (was && (was.data !== data || was.epoch !== skylineEpoch)) buildingShadowJob = null;
    buildingShadowsPlanned = { data, x: anchorX, z: anchorZ, epoch: skylineEpoch, shown };
    do {
      if (!buildingShadowJob) {
        const cell = nextBuildingShadow(data);
        if (!cell) return;
        buildingShadowJob = buildingShadowJobFor(data, cell);
      }
      if (buildingShadowJob.next().done) buildingShadowJob = null;
    } while (performance.now() < deadline);
    // More to do: look again at the next pump.
    if (!buildingShadowJob) buildingShadowsPlanned = null;
  };

  /** The volumes of an incoming near tier, up before its walls are. */
  function* ensureBuildingShadowsFor(data: WorldData, next: NearTier): BuildJob {
    if (!skylineShown() || !effective.shadows) return;
    const cells = skylineCellsFor(data);
    for (const key of next.cells) {
      const cell = cells.get(key);
      if (cell && buildingShadowStale(data, cell)) yield* buildingShadowJobFor(data, cell);
    }
  }

  /** Builds every queued cell straight through: a blocking rebuild, and the tests. */
  const flushSkyline = () => {
    planSkyline();
    while (missingSkylineQueue.length || skylineQueue.length) pumpSkyline(-Infinity, true);
    pumpBuildingShadows(Infinity);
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
      while (!buildSkylineCell(data, cell, false, performance.now() + SKYLINE_GEOMETRY_SLICE_MS)) yield;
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
      while (!buildSkylineCell(data, cell, isEdge, performance.now() + SKYLINE_GEOMETRY_SLICE_MS)) yield;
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
    note('build', () => `surfaces round ${spot(anchorX, anchorZ)}, roads out to ${Math.round(effectiveRoadDrawReach(!!staging.groundIn))} m`);
    const { target, anchored, waterMaterials: stagedWaterMaterials } = staging;
    // Water/roads/terrain draw from a much bigger radius than buildings/facades —
    // see MAX_BUILDING_DRAW_DISTANCE's doc comment for why — and are never
    // frustum-culled, only distance-culled, so they keep drawing far down a straight
    // road even when the camera pans away momentarily.
    const first = !!staging.groundIn;
    const roadDrawReach = effectiveRoadDrawReach(first);
    const terrainReach = Math.min(MAX_TERRAIN_DRAW_DISTANCE, roadDrawReach);
    const nearbyParks = data.parks.filter((park) => anyPointWithinDrawDistance(park.rings[0] ?? [], anchorX, anchorZ, terrainReach));
    const nearbyWater = data.water.filter((water) => anyPointWithinDrawDistance(water.rings[0] ?? [], anchorX, anchorZ, terrainReach));
    const buildAnchor = { x: anchorX, z: anchorZ };
    // A footpath is two metres of gravel: past the building distance it is under the fog
    // and a pixel or two wide, and it was more than half of every road this build drew,
    // each one draped, junction-patched and profiled like a street. So it reaches as far
    // as the scattered trees do and a little over, which is as far as the player can get
    // before the next build with some path still ahead of them, rather than as far as a motorway is worth seeing down. Dropped from every
    // stage, not only from drawing, so no junction is patched for an arm that is not there.
    const pathReach = Math.min(MAX_TERRAIN_DRAW_DISTANCE, effective.buildingDistance + ANCHOR_DRIFT + (first ? 0 : PATH_REACH_MARGIN));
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
    let visibleRoads = options.debugShowHiddenRoads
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
    /** Each water polygon's surface height, worked out once per build, for the sheet drawn
     * at it, its banks and the pier decks standing over it. */
    const waterSurfaces = data.water.length ? yield* waterSurfaceHeightsJob(data.water, terrainIndex()) : null;
    const waterSurfaceOf = (water: WorldArea) => waterSurfaces!.get(water)!;
    if (data.water.length) yield* fallingRiversJob(data.water, terrainIndex());
    const riverSurfaceOf = (water: WorldArea) => fallingRivers(data.water, terrainIndex()).get(water);

    /** SurfaceBuild.held, from the moment the ground has gone in ahead of the rest. */
    let held: THREE.Group | null = null;
    const group = (name: string) => {
      const child = new THREE.Group();
      child.name = `world:${name}`;
      (held ?? target).add(child);
      return child;
    };

    const density = densityGridFor(data);
    const groundSampler = terrainIndex().elevation;
    /** This build's map of the ground's colour, drawn with the landuse below. */
    const groundBlend = createGroundBlendUniforms();
    let blendMap: GroundBlend | null = null;
    /** A polygon's colour, before its pattern: greyed with the city it stands in, or brought
     * toward the ground round it. */
    const landuseTones = new Map<WorldArea, { tone: THREE.Color; cityShare: number }>();
    const landuseToneOf = (area: WorldArea) => {
      let found = landuseTones.get(area);
      if (!found) {
        const ring = area.rings[0] ?? [];
        const centre = ring.length ? ringCentroid(ring) : { x: 0, z: 0 };
        const builtUp = densityAt(density, centre.x, centre.z);
        const tone = toneLanduse(area.kind, landuseColor(area), builtUp);
        if (!hasOwnEdge(area.kind, area.cover)) tone.lerp(groundToneFor(builtUp, new THREE.Color()), LANDUSE_GROUND_SHARE);
        if (CANOPIED.has(area.kind)) tone.multiplyScalar(CANOPY_SHADE);
        landuseTones.set(area, found = { tone, cityShare: landuseCityShare(area.kind, builtUp) });
      }
      return found;
    };
    /** Where this build's ground has its fine lattice (groundMesh.ts): the street layer's
     * pavements are cut on the same one as the roads beside them, wherever it is built. */
    const fineBounds = groundFineBounds(anchorX, anchorZ, groundSampler?.cellSize ?? Infinity);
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
        waterDeck: pierWaterDeck(nearbyRoads, data.water, (water, x, z) => riverSurfaceOf(water)?.(x, z) ?? waterSurfaceOf(water)),
        drivableTunnel: (road) => drivableTunnels.has(road.id) || isRailTunnel(road),
        boundaryEdge,
        carriageway: (road) => !railIds.has(road.id),
        track: (road) => railIds.has(road.id),
        inTown: (road) => !!density && takesDeckSidewalk(road)
          && road.points.some((point) => densityAt(density, point.x, point.z) >= PAVEMENT_MIN_DENSITY),
      })
      : null;
    /** The ground opened over this build's tunnel cuttings, or null with none. */
    let cuts: GroundCuts | null = null;
    let cuttingGores: Array<CuttingGore<SunkWay & { road: WorldRoad }>> = [];
    /** The cuttings and a margin round them, which nothing planted or placed stands in. */
    let keepOut: GroundCuts | null = null;
    // Any dug road, not only a tunnel's: a street dug under a bridge its junctions held
    // short of the clearance is in a cutting too.
    if (builtProfiles && [...builtProfiles.values()].some((profile) => profile.tunnel || runsThroughHill(profile))) {
      const ways: TunnelWayInput[] = [];
      for (const profile of builtProfiles.values()) {
        if (!profile.tunnel && !runsThroughHill(profile)) continue;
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
          roadFrom: openRoadsAt(builtProfiles),
        });
        if (plan.runs.length) {
          // What lies between two roads that part on their way down is road, not ground.
          const parting = yield* cuttingGoresFor(visibleRoads, builtProfiles, terrainIndex());
          cuttingGores = parting.gores;
          clearOfRoad(
            plan,
            parting.inStreet,
            (x, z) => cuttingGores.some((gore) => gore.covers(x, z)),
            (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()),
          );
          yield;
          if (cuttingGores.length) {
            plan.cuttings = unionPaths([...plan.cuttings, ...cuttingGores.flatMap(({ polygons }) => polygons.flatMap(({ outer, holes }) => polygonPaths(outer, holes)))]);
            yield;
          }
          // Each in a slice of its own: together they were the longest of a cold build.
          staging.tunnelPlan = plan;
          const footprints = createTunnelFootprints(plan, builtProfiles);
          const streets = footprints
            ? yield* streetsAtCuttingsJob(visibleRoads, builtProfiles, footprints, (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()))
            : undefined;
          staging.tunnelFootprints = createTunnelFootprints(plan, builtProfiles, streets);
          // Everything laid along a street from here on is laid along what is left.
          if (streets?.trimmed.size) {
            visibleRoads = visibleRoads.flatMap((road) => {
              const points = streets.trimmed.get(road.id);
              return points === undefined ? [road] : points ? [{ ...road, points }] : [];
            });
          }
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
    /** The ground and the landuse opened over the water, which lies below them. */
    const overWater = options.water && data.water.length ? yield* waterOpeningFor(data.water) : null;
    if (options.ground && groundSampler) {
      // Real ground: a mesh on the elevation grid itself, fixed where it is built rather
      // than slid with the anchor like the flat plane (groundMesh.ts).
      yield;
      const geometry = yield* buildElevatedGroundJob(groundSampler, {
        anchorX,
        anchorZ,
        toneAt: (x, z, out) => { groundToneFor(densityAt(density, x, z), out); },
        lawnAt: (x, z) => lawnInTown(cityShare(densityAt(density, x, z))),
      });
      // In tiles, so the ground behind the camera is culled (splitGeometryJob.ts).
      const { pieces: split } = yield* splitGeometryByTilesJob(geometry, GROUND_TILES);
      if (split[0] !== geometry) geometry.dispose();
      const pieces: THREE.BufferGeometry[] = [];
      for (const piece of split) {
        // Open over the cuttings and the water; a tile neither reaches comes back as it was.
        const opened = yield* openGroundJob(piece, [cuts, overWater]);
        if (opened.getAttribute('position').count) pieces.push(opened);
      }
      const material = groundMaterial(lampPoolUniforms, effective.surfacePatterns, effective.simpleLighting, groundBlend);
      for (const piece of pieces) {
        const ground = new THREE.Mesh(piece, material);
        ground.name = 'world:ground-elevated';
        ground.userData[INSPECTION_USER_DATA_KEY] = GROUND_RECORD;
        // Casts nothing for the reason the flat plane does not: the hills would shadow
        // themselves across the whole shadow map's depth range for a dark smear nobody
        // reads as a hill's shadow at this resolution.
        ground.castShadow = false;
        ground.receiveShadow = true;
        group('ground').add(ground);
        staging.fogCulled.push(fogCullEntry(ground));
      }
    } else if (options.ground) {
      const toned = yield* tonedGroundPlaneGeometryJob(density, anchorX, anchorZ);
      const planeGeometry = yield* openGroundJob(toned, [cuts, overWater], planeToWorld(anchorX, anchorZ));
      const ground = new THREE.Mesh(
        planeGeometry,
        groundMaterial(lampPoolUniforms, effective.surfacePatterns, effective.simpleLighting, groundBlend),
      );
      ground.rotation.x = -Math.PI / 2;
      ground.position.set(anchorX, 0, anchorZ);
      ground.userData[INSPECTION_USER_DATA_KEY] = GROUND_RECORD;
      // A single flat 6km plane is the largest caster in the scene by orders of
      // magnitude and can only ever shadow itself. Leaving it in the caster set spent
      // the shadow map's depth range on it and produced acne across the whole ground.
      ground.castShadow = false;
      ground.receiveShadow = true;
      group('ground').add(ground);
      // A plane with a cutting or a lake taken out of it stays where it was built: slid with
      // the anchor, its hole would slide off them. Its 3km reach either side is far more
      // than the anchor drifts before the next build lays another.
      if (planeGeometry === toned) anchored.push(ground);
    }
    // In now, ahead of everything laid on it: the landuse, water and roads below are most of
    // a build's time (2.2 s of a 2.6 s surfaces build at Nacka under SwiftShader), and the
    // ground waiting for them left the first load black behind the title for all of it.
    if (staging.groundIn) {
      yield* staging.groundIn();
      held = staging.held ?? null;
    }

    const roads = options.roads ? group('roads') : null;
    /** The ground roads as one surface (roadSurface.ts): what the street layer grows its
     * sidewalks from and keeps its furniture off. */
    let surfacePlan: RoadSurfacePlan | null = null;
    let squareFields: SquareFields | null = null;
    /** The paving and paths grown to the facades and doors (doorPaving.ts), as footways the
     * trees keep off: a walk across a lawn is not a lawn. */
    let pavedWalks: WorldRoad[] = [];
    /** Parapets for whatever decks this build turns out to contain, and the piers under
     * them, for the street layer to draw near the player. Usually empty: a snapshot with no
     * grade separation in it has neither. */
    const railings: Array<StreetRailing> = [];
    const piers: BridgePier[] = [];
    /** Those along the decks and those down in the cuttings: laid at heights of their own. */
    const deckSidewalks: SidewalkPiece[] = [];
    /** The refuge islands halfway across the zebra crossings (crossingIslands.ts). */
    const islands: CrossingIsland[] = [];
    /** The traffic lights on those islands (crossingSignals.ts), for the street layer to
     * stand near the player and the paint to stop traffic at. */
    let crossingSignals: readonly TrafficSignal[] = [];
    let platformPlans: PlatformPlan[] = [];
    /** The track's corridor, which no lamp, post or tree stands in. A line under the hill
     * has none: the ground over a tunnel is anyone's. */
    const onTrack = nearbyRails.length ? createRailCorridorTest(nearbyRails.filter((rail) => rail.structure !== 'tunnel')) : null;
    /** The trees this build plants: drawn by the street layer, since the scattered ones are
     * fill and give way to the furniture it places. */
    let mappedTreesPlaced: TreePlacement[] = [];
    let scatteredTrees: TreePlacement[] = [];
    let farTreeCellsBuilt: Map<number, PropCell<TreePlacement>> = new Map();
    /** Everything paved the trees and the grass keep off: one array, which the road grid
     * both ask is memoized on. */
    let pavedWays: WorldRoad[] = visibleRoads;
    let planted = false;
    /** What the street layer is built from, as far as the build has come. */
    const contextSoFar = (): StreetContext => ({
      data,
      surfaceCenter: buildAnchor,
      surfaceReach: roadDrawReach,
      visibleRoads,
      terrainProfile,
      terrainIndex,
      roadElevationProfiles: staging.roadElevationProfiles,
      mappedTrees: mappedTreesPlaced,
      scatteredTrees,
      pavedWays,
      farTreeCells: farTreeCellsBuilt,
      railings,
      piers,
      fineBounds,
      surfacePlan,
      squareFields,
      cuts,
      keepOut,
      onTrack,
      rails: null,
      deckSidewalks,
      platforms: platformPlans,
      islands,
      crossingSignals,
      grassGround: null,
      pitches: [],
      parkFences: new Map(),
      cuttingLights: [],
    });
    /** That, once something has been built from it: the same object to the end. */
    let context: StreetContext | null = null;
    /**
     * Works out where every tree stands and hands them on (`treesIn`). As soon as the paving
     * is known, which is all they wait for: the roads, landuse and water drawn after it are two
     * thirds of a build, and the woods came in behind all of it.
     */
    const plantTrees = function* (): BuildJob {
      planted = true;
      if (pavedWalks.length) pavedWays = [...visibleRoads, ...pavedWalks];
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
        // player has got from this build's anchor. The budget is spent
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
        if (options.parks) {
          const lined = yield* streetTrees(visibleRoads, {
            limit: effective.treeInstances - mappedTreesPlaced.length - scatteredTrees.length,
            groundHeight: groundAt,
            focus: { x: anchorX, z: anchorZ, radius: effective.skylineDistance + ANCHOR_DRIFT },
            buildings: data.buildings,
            paved: pavedWays,
            water: data.water,
          });
          if (lined.length) scatteredTrees = [...scatteredTrees, ...lined];
          const gardens = yield* gardenTrees(data.buildings, {
            limit: effective.treeInstances - mappedTreesPlaced.length - scatteredTrees.length,
            groundHeight: groundAt,
            focus: { x: anchorX, z: anchorZ, radius: effective.skylineDistance + ANCHOR_DRIFT },
            paved: pavedWays,
            water: data.water,
            trees: [...mappedTreesPlaced, ...scatteredTrees],
          });
          if (gardens.length) scatteredTrees = [...scatteredTrees, ...gardens];
        }
      }
      if (keepOut || onTrack) {
        // Out of the cuttings and off the track: nothing grows on a wall, in the road at its
        // foot, or between the rails.
        const open = keepOut;
        const clear = (tree: TreePlacement) => !(open?.contains(tree.x, tree.z) ?? false) && !(onTrack?.(tree.x, tree.z) ?? false);
        mappedTreesPlaced = mappedTreesPlaced.filter(clear);
        scatteredTrees = scatteredTrees.filter(clear);
      }
      yield;
      const trees = [...mappedTreesPlaced, ...scatteredTrees];
      farTreeCellsBuilt = groupIntoCells(trees, signTree, 0, FAR_TREE_CELL_METERS);
      yield;
      staging.treesIn?.(farTreeCellsBuilt, trees);
    };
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
      const tapers = yield* widthTapersJob(
        visibleRoads.filter((road) => getRoadFamily(road.kind) !== 'path' && road.kind !== PIER_KIND),
        // A deck and a tube have parapets and walls along their own width.
        (road) => road.structure !== 'bridge' && road.structure !== 'tunnel',
      );
      yield;
      const { ways: groundWays, ribbons, lifted, landings } = yield* surfaceWaysForJob(visibleRoads, {
        tapers,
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
      // A stretch only dug has a cutting's walls either side, not a parapet.
      const walkedOn = walkableStretches(
        lifted.filter(({ raised }) => raised),
        takesDeckSidewalk,
        (points) => !!density && points.some((point) => densityAt(density, point.x, point.z) >= PAVEMENT_MIN_DENSITY),
        landings.map(({ points }) => points[0]),
      );
      // And down on the ground the street goes on with one, until it joins another.
      const surfaceWays = yield* approachPavementsJob(landings.filter(({ road }) => !!road && walkedOn.has(road)), groundWays);
      const deckWays: DeckWay[] = [];
      const markedRibbons = ribbons.filter((road) => {
        const profile = roadElevationProfiles.get(road.id);
        return !!profile && profile.samples.length >= 2 && takesMarkings(road);
      });
      const isDeck = new Set(markedRibbons.filter((road) => road.structure === 'bridge' || drawnAsDeck(road)));
      const withThoseTheyCarry = () => carriedOnDecks(
        markedRibbons,
        isDeck,
        (road, end) => {
          const profile = roadElevationProfiles.get(road.id)!;
          const sample = end === 'start' ? profile.samples[0] : profile.samples[profile.samples.length - 1];
          return sample.height - (sample.grade ?? roadSurfaceElevation(road)) > GRADE_TOLERANCE;
        },
      );
      let decked = withThoseTheyCarry();
      // A street that climbs to a deck's lanes is that deck's too, though they share no
      // point: on its own it stood as a second slab across the deck's pavement and railing.
      const onDeck = new Set([...decked].map((road) => road.id));
      const joining = markedRibbons.filter((road) => !decked.has(road) && roadElevationProfiles.get(road.id)!.joins?.some((id) => onDeck.has(id)));
      if (joining.length) {
        for (const road of joining) isDeck.add(road);
        decked = withThoseTheyCarry();
      }
      for (const road of markedRibbons) {
        const profile = roadElevationProfiles.get(road.id)!;
        if (!decked.has(road)) continue;
        const base = roadSurfaceElevation(road);
        const liftAt = (along: number) => sampleRoadLift(profile, along, base);
        const seated = profile.level ? deckSeat(profile, base) : null;
        deckWays.push({
          road,
          points: profile.samples.map((sample) => sample.point),
          heightAt: (along, across) => sampleRoadElevation(profile, along, across),
          liftAt,
          thicknessAt: (along) => (road.structure === 'bridge'
            ? BRIDGE_DECK_THICKNESS * (seated?.(along) ?? 1)
            : BRIDGE_DECK_THICKNESS * Math.min(1, Math.max(0, liftAt(along) / ROAD_DECK_LIFT))),
          sidewalks: walkedOn.get(road),
          // A tagged bridge is a deck end to end; anything else only where it leaves the ground.
          spans: road.structure === 'bridge' && !profile.level ? undefined : offGradeSpans(profile, base),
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
        const seated = profile.level ? deckSeat(profile, base) : null;
        return {
          road,
          points: profile.samples.map((sample) => sample.point),
          heightAt: (along, across) => sampleRoadElevation(profile, along, across),
          liftAt,
          thicknessAt: (along) => (road.structure === 'bridge'
            ? BRIDGE_DECK_THICKNESS * (seated?.(along) ?? 1)
            : BRIDGE_DECK_THICKNESS * Math.min(1, Math.max(0, liftAt(along) / ROAD_DECK_LIFT))),
          spans: road.structure === 'bridge' && !profile.level ? undefined : offGradeSpans(profile, base),
          footway: true,
        };
      }));
      yield;
      const onGroundRoad = nearWays(surfaceWays, carriagewayReach);
      yield;
      const onGroundPavement = nearWays(surfaceWays, (way) => (way.pavement > 0 && carriagewayReach(way) !== null ? way.halfWidth + way.pavement : null));
      yield;
      const deckSheets = yield* planDeckSheetsJob(deckWays, {
        footways,
        cache: deckSheetCache,
        roadAt: onGroundRoad,
        streets: surfaceWays,
        pavedAt: onGroundPavement,
        slopeAt: (x, z) => !density || densityAt(density, x, z) < PAVEMENT_MIN_DENSITY || onGroundRoad(x, z),
      });
      const pavementTapers = yield* pavementTapersJob(surfaceWays);
      for (const sheet of deckSheets) if (sheet.sidewalk) deckSidewalks.push(sheet.sidewalk);
      for (const sheet of deckSheets) paintSlopes(sheet, onGroundRoad);
      yield;
      /** Each way that is part of a sheet, with it: the sheets of its stretches, where it is
       * cut (bridgeDecks.ts's splitDivergingJob), each up to how far along the way. */
      const inSheet = new Map<WorldRoad, Array<{ sheet: DeckSheet; to: number }>>();
      for (const sheet of deckSheets) {
        for (const way of sheet.ways) {
          const known = inSheet.get(way.road);
          const part = { sheet, to: way.stretch?.to ?? Infinity };
          if (known) known.push(part);
          else inSheet.set(way.road, [part]);
          // Physics stands on the sheet where it stood on the way.
          const profile = roadElevationProfiles.get(way.road.id);
          if (profile) profile.sheeted = true;
        }
      }
      for (const parts of inSheet.values()) parts.sort((a, b) => a.to - b.to);
      attachRoadSurfaces(roadElevationProfiles, deckSheets.map((sheet, index) => ({ id: `deck-sheet:${index}`, triangles: sheet.surface })));
      attachRoadSurfaces(roadElevationProfiles, cuttingGores.map(({ surface }, index) => ({ id: `gore:${index}`, triangles: facesOf(surface) })));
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
      }, data.hiddenWalks);
      const roundabouts = yield* roundaboutsFor(data);
      const refuges = refugesOf(crossings);
      for (const { island } of refuges) islands.push(island);
      if (options.streetLights && refuges.length) {
        // The side traffic keeps to, read off the whole snapshot's carriageways, and right
        // where they say too little to tell.
        // None where traffic gives way going in: a roundabout is what stands there instead.
        const signalled = refuges.filter(({ island }) => !roundabouts.some((roundabout) => besideRoundabout(roundabout, island)));
        crossingSignals = yield* planCrossingSignalsJob(signalled, (yield* inferDrivingSideJob(data.roads)) ?? 'right');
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
      squareFields = planSquareFields(squares);
      // Only where the whole ring lies on the ground: one on a deck has the deck's own middle.
      const islandsPaved = roundabouts.filter((roundabout) => liesOnGround(roundabout, surfaceWays)
        && anyPointWithinDrawDistance(roundabout.points, focus.x, focus.z, focus.radius + SURFACE_TILE)).flatMap(islandAreas);
      yield;
      // A street running into a way that is not drawn ends square at its mouth.
      // By id: a street trimmed at a cutting is a copy of its own, not a hidden one.
      const visibleIds = new Set(visibleRoads.map((road) => road.id));
      const mouths = passageMouths(visibleRoads, nearbyRoads.filter((road) => !visibleIds.has(road.id)));
      yield;
      // Begun here and finished where the surface is drawn, below: in between, the workers
      // plan its tiles while this thread draws the platforms, steps and decks.
      const closedGaps = [...deckSheets.flatMap(({ gores }) => gores), ...cuttingGores.flatMap(({ polygons }) => polygons)];
      const surfacePlanning = yield* beginRoadSurfacePlanJob([...surfaceWays, ...pavementTapers, ...doorPaving, ...mouths, ...crossings.map(({ place }) => crossingWalkLine(place))], { cache: surfaceTileCache, bake: surfaceBake, areas: [...squares, ...islandsPaved, ...closedGaps.map(({ outer, holes }): SurfaceArea => ({ outer, holes, clear: true }))], offload: surfaceOffload });
      staging.surfacePlanning = surfacePlanning;
      // While the workers plan it.
      yield* plantTrees();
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
        // One plan's boxes can themselves be dozens of cuts of a long curved platform
        // (coverFootprint); a busy interchange's whole set, run with no yield between
        // plans, was a 50 ms slice.
        for (const plan of platformPlans) {
          staging.bridgeColliders.push(...platformColliders(plan, (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex())));
          yield;
        }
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
      // Down in a tunnel's cutting or tube, at its road's own level: a deck passing over the
      // cutting is a storey up and keeps its railing.
      const footprints = staging.tunnelFootprints;
      const railingDug = footprints
        ? (x: number, y: number, z: number) => {
          const spot = footprints.at(x, z);
          return spot !== null && Math.abs(y - spot.floor) < RAILING_DUG_BAND;
        }
        : undefined;
      /** How far down a cutting's road is from a railing's foot over it. */
      const railingDrop = (x: number, y: number, z: number) => {
        const spot = footprints?.at(x, z);
        return spot?.kind === 'cutting' ? y - spot.floor : 0;
      };
      /**
       * A ribbon's geometry: a bridge, a tunnel or a pier end to end, any other road only
       * over the stretches where it leaves the ground (offGradeSpans), since the ground's
       * surface draws it where it is at grade. Drawn end to end, an approach lay a ribbon a
       * few centimetres over the surface's own carriageway, and the two showed through
       * each other the length of it. A cut end keeps the plain stub, which dissolves into
       * the surface it overlaps.
       */
      const ribbonPieces = (road: WorldRoad, profile: RoadElevationProfile | undefined): THREE.BufferGeometry[] => {
        const whole = !profile || profile.samples.length < 2 || (road.structure === 'bridge' && !profile.level) || road.structure === 'tunnel'
          || road.kind === PIER_KIND || (roadSurfaceOverride(road.surface) === 'wood' && getRoadFamily(road.kind) === 'path');
        const last = profile ? profile.samples.length - 1 : 0;
        const spans = whole ? [] : offGradeSpans(profile, roadSurfaceElevation(road));
        if (whole || (spans.length === 1 && spans[0][0] === 0 && spans[0][1] === last)) {
          return [buildRoadGeometry(road, terrainClearance, profile, terrainIndex())];
        }
        const cut = roadEndpointExtension(road.width);
        return spans.filter(([from, to]) => to > from).map(([from, to]) => buildRoadGeometry(road, terrainClearance, {
          ...profile,
          samples: profile.samples.slice(from, to + 1),
          stubs: {
            start: from === 0 ? (profile.stubs?.start ?? cut) : cut,
            end: to === last ? (profile.stubs?.end ?? cut) : cut,
          },
        }, terrainIndex()));
      };
      for (let index = 0; index < ribbons.length; index += 1) {
        const road = ribbons[index];
        if (index % ROAD_CHUNK === ROAD_CHUNK - 1) yield;
        const profile = roadElevationProfiles.get(road.id);
        // A way in a deck sheet is drawn and railed as part of it; its colliders and its
        // piers are still its own.
        const sheeted = inSheet.has(road);
        const pieces = sheeted ? [] : ribbonPieces(road, profile);
        // buildRoadGeometry returns an attribute-less geometry for a degenerate
        // (<2-point) road; mergeGeometries requires every input to share the same
        // attribute set, so a bare road like that has to be dropped rather than merged.
        const geometries = pieces.filter((piece) => {
          if (piece.index && piece.index.count > 0) return true;
          piece.dispose();
          return false;
        });
        if (!sheeted && geometries.length === 0) continue;
        const styleKey = getRoadStyleKey(effectiveRoadKind(road));
        const elevated = profile ? isElevatedRoadProfile(profile, roadSurfaceElevation(road)) : false;
        // Only a road that is actually a structure is asked for a parapet, so the far
        // commoner at-grade road never pays for re-deriving its deck samples here. A
        // tagged bridge is asked even when it sits low: it was surveyed as a bridge, and
        // a bridge without a railing is the one detail that gives away a flat slab.
        const isStructure = elevated || road.structure === 'bridge';
        // And one that climbs only as far as wants a railing: a drive up to a ramp's side.
        const climbs = !sheeted && !!profile && profile.samples.some(({ height, grade }) => height - (grade ?? height) >= RAILING_NEED_LIFT);
        if (isStructure || climbs) {
          const samples = roadDeckSamples(road, terrainClearance, profile, terrainIndex());
          // Drawn, and given props to collide with, by the street layer near the player.
          // Past the footpaths' reach nobody can get to it before the next build: there it was
          // a third of a dense build's railing work, for colliders nothing could touch.
          const railing = !sheeted && roadReaches(road, buildAnchor, pathReach)
            ? roadRailingSections(
              road, samples.points, samples.elevations,
              samples.lifts.map((lift, at) => Math.max(lift, railingDrop(samples.points[at].x, samples.elevations[at], samples.points[at].z))),
              roadElevationProfiles, samples.tilts, railingDug,
            )
            : [];
          const thickness = isStructure ? deckThicknessProfile(road, samples.lifts) : null;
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
        if (geometries.length === 0) continue;
        // A road in a tube is lit by the tube, not the sky (getOrCreateRoadMaterial).
        const inTube = road.structure === 'tunnel' && drivableTunnels.has(road.id);
        const key = `${styleKey}${elevated ? ':deck' : ''}${inTube ? ':tunnel' : ''}`;
        const entries = geometries.map((geometry) => ({ road, geometry }));
        const bucket = byBucket.get(key);
        if (bucket) bucket.entries.push(...entries);
        else byBucket.set(key, { styleKey, elevated, tunnel: inTube, entries });
      }
      /** Whether a street on the ground runs level through where a railing would stand: a
       * ramp's foot, or a side street off it, before either has a height of its own. */
      const meetsGroundRoad = (x: number, y: number, z: number) =>
        y - terrainHeightAtXZIndexed(x, z, terrainIndex()) < RAILING_GROUND_LEVEL && onGroundRoad(x, z)
        && RAILING_GROUND_PROBES.every(([dx, dz]) => onGroundRoad(x + dx, z + dz));
      /** Whether a level bridge's edge has the ground beside it, and no cutting: a town's
       * bridge is mapped to a few metres past the wall it stands on, and railed that far its
       * railings stood out in the pavement. */
      const standsOnGround = (x: number, y: number, z: number) =>
        y - terrainHeightAtXZIndexed(x, z, terrainIndex()) < RAILING_GROUND_LEVEL
        && !RAILING_DROP_PROBES.some(([dx, dz]) => cuts?.contains(x + dx, z + dz) || overWater?.contains(x + dx, z + dz));
      const gutters: EdgePoint[][] = [];
      const bedded = nearbyRails.filter((rail) => hasBallastBed(rail.kind));
      const beddedRails = new Set(bedded.map((rail) => rail.id));
      const crossesTrack = createTrackCrossingTest(bedded);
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
        const own = `deck-sheet:${index}`;
        const level = sheet.ways.some((way) => roadElevationProfiles.get(way.road.id)?.level);
        const railing = yield* lineRailingSectionsJob(sheet.railingLines, RAILING_NEED_LIFT, (x, y, z, joint) => meetsGroundRoad(x, y, z)
          || (level && standsOnGround(x, y, z))
          || carriesOnPastRailing(x, y, z, roadElevationProfiles, own, joint)
          // A railway's deck level with the road's is not more road, but where the road crosses it.
          && (beddedRails.size === 0 || carriesOnPastRailing(x, y, z, roadElevationProfiles, own, joint, beddedRails)
            || crossesTrack(sheet.ways, x, z)), railingDrop);
        if (railing.length) {
          // Near any of its ways: tested by one, a sheet whose first way lay out of reach
          // lost its whole parapet, the spans by the player included.
          railings.push({ road, look: railingLookFor(sheet.lead.id, sheet.lead.kind), sections: railing, along: sheet.ways.map((way) => way.points) });
        }
        yield;
        // On the sheet's faces, as its paint is.
        gutters.push(...yield* deckGuttersJob((x, z) => {
          const height = sheet.heightAt(x, z);
          return roadElevationAtPoint(x, z, roadElevationProfiles, 0, height + PAINT_FIT, height - PAINT_FIT) ?? height;
        }, railing, sheet.sidewalk));
        yield;
      }

      for (const { way: { road }, surface } of cuttingGores) {
        const styleKey = getRoadStyleKey(effectiveRoadKind(road));
        const key = `${styleKey}:deck`;
        const entry = { road, geometry: slabTop(surface) };
        const bucket = byBucket.get(key);
        if (bucket) bucket.entries.push(entry);
        else byBucket.set(key, { styleKey, elevated: true, entries: [entry] });
      }
      for (const { road, geometry } of crossings) {
        const styleKey = getRoadStyleKey(road.kind);
        const key = `${styleKey}:crossing`;
        const bucket = byBucket.get(key);
        if (bucket) bucket.entries.push({ road, geometry });
        else byBucket.set(key, { styleKey, elevated: false, crossing: true, entries: [{ road, geometry }] });
      }
      yield;

      const drawnSurfaces: Array<{ id: string; triangles: number[] }> = [];
      for (const bucket of byBucket.values()) {
        const { styleKey, elevated } = bucket;
        // Deterministic per-road paint order *within* the merged draw call — the same
        // value that used to be each road's own mesh-level renderOrder. See
        // ROAD_STYLE_RENDER_ORDER's doc comment (roadStyle.ts) for why cross-mesh ordering
        // is now coarser than this.
        const entries = bucket.entries.slice().sort((a, b) => roadRenderOrder(a.road) - roadRenderOrder(b.road));
        yield;
        const geometries: THREE.BufferGeometry[] = [];
        const records = new FaceRecords();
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
            const draped = yield* drapeOnLatticeJob(geometry, sampler, { absolute: true, within: fineBounds });
            geometry.dispose();
            geometry = draped;
            facesSinceYield += geometry.getAttribute('position').count / 3 * ROAD_DRAPE_FACE_COST;
          }
          geometries.push(geometry);
          // What physics stands on of a road on heights of its own: what is drawn of it. A
          // sheet's way is the sheet's, attached with it.
          const drawnProfile = bucket.crossing ? undefined : roadElevationProfiles.get(road.id);
          if (drawnProfile && !drawnProfile.sheeted) drawnSurfaces.push({ id: road.id, triangles: upwardTriangles(geometry) });
          const record: WorldInspectionRecord = {
            id: road.id,
            category: 'road',
            title: road.kind.replaceAll('_', ' '),
            source: data.source,
            properties: { kind: road.kind, width: road.width, ...(road.surface ? { surface: road.surface } : {}) },
          };
          // By face: the merged mesh has no InstancedMesh to index inspection hits by
          // instanceId, so recordForIntersection goes by the hit face (worldInspector.ts).
          const faceCount = (geometry.index ? geometry.index.count : geometry.getAttribute('position').count) / 3;
          records.add(record, faceCount);
          facesSinceYield += faceCount;
        }
        // Sliced: merged whole, the footpath bucket alone was 30 to 48ms of one slice and
        // all the buckets together about 135ms (mergeGeometriesJob.ts).
        const merged = yield* mergeGeometriesJob(geometries);
        // Draped, a ground bucket is hundreds of thousands of triangles kilometres across;
        // in tiles, what is out of view is culled (splitGeometryJob.ts). The decks too: every
        // bridge and ramp in the city was 90 000 triangles in each frame, a fifth of it.
        for (const geometry of geometries) geometry.dispose();
        if (!merged) continue;
        const tiled = !!sampler || (elevated && !!terrainIndex().elevation);
        const split = tiled
          ? yield* splitGeometryByTilesJob(merged, elevated ? DECK_TILES : ROAD_TILES)
          : { pieces: [merged], triangles: null };
        if (split.pieces[0] !== merged) merged.dispose();
        const material = getOrCreateRoadMaterial(effectiveRoadKind(entries[0].road), staging.roadMaterials, elevated, bucket.tunnel === true, effective.celShaded);
        for (let piece = 0; piece < split.pieces.length; piece += 1) {
          const mesh = new THREE.Mesh(split.pieces[piece], material);
          mesh.userData.viewDetail = { coarse: { size: 0.15, keep: DECK_KINDS } } satisfies ViewDetail;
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
          mesh.userData[INSPECTION_USER_DATA_KEY] = faces ? records.pick(faces) : records;
          roads.add(mesh);
          if (tiled) staging.fogCulled.push(fogCullEntry(mesh));
          if (faces) yield;
        }
        yield;
      }
      // From here on, and for physics on this world, a road on heights of its own is
      // answered from what was drawn of it, indexed in slices as the profiles were.
      const ribbonSet = new Set(ribbons);
      setDrawnRoadSurfaces(roadElevationProfiles, drawnSurfaces, visibleRoads.filter((road) => !ribbonSet.has(road)).map((road) => road.id));
      yield;
      yield* prepareRoadElevationQueriesJob(roadElevationProfiles, 0);

      surfacePlan = yield* surfacePlanning.finish();
      staging.surfacePlanning = null;
      // The pavements that go on through the dips under the decks (cuttingWalks.ts), round
      // the streets on the ground that come into them.
      const overCuttings: Polygon[] = cuttingGores.flatMap(({ polygons }) => polygons);
      if (density && staging.tunnelPlan) {
        const roadsById = new Map(visibleRoads.map((road) => [road.id, road]));
        deckSidewalks.push(...yield* cuttingWalksJob(staging.tunnelPlan, (roadId, point) => {
          const road = roadsById.get(roadId);
          return !!road && takesPavement(road) && densityAt(density, point.x, point.z) >= PAVEMENT_MIN_DENSITY;
        }, surfacePlan.tiles, overCuttings.slice(), overCuttings));
      }
      // And whatever is still open to the sky over them (cuttingBeds.ts).
      if (staging.tunnelPlan) {
        yield;
        deckSidewalks.push(...yield* cuttingBedsJob(staging.tunnelPlan, surfacePlan.tiles, overCuttings,
          (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()), (x, z) => roadGradeAtXZ(x, z, CARRIAGEWAY_BASE_ELEVATION, terrainIndex()),
          lowDeckPaths(visibleRoads, roadElevationProfiles)));
      }
      // The surface itself: the carriageway and the paths, a mesh a block of tiles. Built
      // over the relief and, with real elevation, cut onto the ground's own triangles like
      // every ground layer.
      const relief = terrainIndex();
      const groundFor = (base: number): SurfaceGround => ({
        heightAt: (x, z) => roadReliefGradeAtXZ(x, z, base, relief),
        contoursIn: (box) => reliefContoursIn(box, relief, base - ROAD_TERRAIN_CLEARANCE),
      });
      // Where gravel thins out toward its edges it is cut along where it starts to as well.
      const gravel = ROADS_BLEND_INTO_GROUND ? gravelEdges([...surfaceWays, ...doorPaving]) : null;
      yield;
      const pathGround = groundFor(ROAD_BASE_ELEVATION);
      const surfaceLayers: Array<{
        name: string; kind: string; polygonsOf: (tile: SurfaceTile) => Polygon[]; ground: SurfaceGround; outAt?: (x: number, z: number) => number;
      }> = [
        {
          name: 'paths', kind: 'path', polygonsOf: (tile: SurfaceTile) => tile.gravel, outAt: gravel?.outAt,
          ground: !gravel ? pathGround : { ...pathGround, contoursIn: (box) => [...pathGround.contoursIn(box), ...gravel.coresIn(box)] },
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
      const within = fineBounds;
      const laid = new Map<SurfaceTile, LaidTile>();
      for (const tiles of blocks.values()) {
        for (const layer of surfaceLayers) {
          // Tile by tile, in slices: a tile's triangles are cut on every landuse bank under
          // them, the first time that tile is seen over that ground (tileTrianglesJob).
          const parts: SurfaceTriangles[] = [];
          for (const tile of tiles) {
            const polygons = layer.polygonsOf(tile);
            if (polygons.length === 0) continue;
            const { box } = tile;
            const triangles = yield* tileTrianglesJob(tile, layer.name, polygons, layer.ground, terrainSignatureInBox(box.minX, box.maxX, box.minZ, box.maxZ, relief));
            parts.push(triangles);
            const known = laid.get(tile);
            if (known) known.surfaces.push(triangles);
            else laid.set(tile, { box, surfaces: [triangles] });
            yield;
          }
          let geometry = parts.length ? surfaceGeometry(mergedTriangles(parts), layer.outAt) : null;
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
          // All of it alike, but for the gravel, which thins out toward its edges.
          if (!layer.outAt) mesh.userData.viewDetail = { coarse: { size: 0.15 } } satisfies ViewDetail;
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
      const footing = createStreetFooting([...laid.values()]);
      if (footing) staging.streetFooting = { streets: footing, relief };

      // A previewed build shows its roads now, ahead of their paint and of the tunnels, the
      // track, the landuse and the water: those were half of what is left of the surfaces,
      // and the roads are what the player finds their way by while the rest fills in.
      let markings = roads;
      if (held && staging.surfacesIn) {
        yield* staging.surfacesIn('roads');
        held = staging.held ?? null;
        if (staging.roadsIn) yield* staging.roadsIn(context = contextSoFar());
        // In a group of its own: what is added to one already in the scene is drawn before
        // its buffers are up.
        markings = group('road-markings');
      }
      // The paint, over the surface: every carriageway's lines where no other covers them
      // (roadMarkings.ts). A way on its own heights is painted on those.
      const onOwnHeights = new Set(ribbons);
      const sheetUnder = (road: WorldRoad, along: number) => {
        const parts = inSheet.get(road);
        return (parts?.find(({ to }) => along <= to) ?? parts?.[parts.length - 1])?.sheet;
      };
      const paint = yield* planRoadMarkingsJob(visibleRoads.filter((road) => takesMarkings(road, drivableTunnels)).map((road) => {
        const profile = onOwnHeights.has(road) ? roadElevationProfiles.get(road.id) : undefined;
        const base = roadSurfaceElevation(road);
        return {
          road,
          taper: tapers.get(road.id),
          profile: profile
            ? {
              liftAt: (along: number) => sampleRoadLift(profile, along, base),
              // A sheet's way is painted on the sheet, which is not the way's own
              // height near a seam, and on its faces rather than on the heights they are
              // fitted to: where the two differ by a few centimetres (bridgeDecks.ts's
              // DECK_FIT) the asphalt covered the lines.
              heightAt: (along: number, across: number, x: number, z: number) => {
                const sheet = sheetUnder(road, along);
                const height = sheet ? sheet.heightAt(x, z) : sampleRoadElevation(profile, along, across);
                return roadElevationAtPoint(x, z, roadElevationProfiles, 0, height + PAINT_FIT, height - PAINT_FIT) ?? height;
              },
              reachesTo: (along: number, x: number, z: number) => {
                const height = sheetUnder(road, along)?.heightAt(x, z);
                return height !== undefined && roadElevationAtPoint(x, z, roadElevationProfiles, 0, height + PAINT_FIT, height - PAINT_FIT) !== null;
              },
            }
            : null,
        };
      }), {
        surfaceAt: (x, z) => roadReliefGradeAtXZ(x, z, CARRIAGEWAY_BASE_ELEVATION, relief),
        pavedAt: (x, z) => !!surfacePlan && onCarriageway(surfacePlan, x, z),
        drivableTunnels,
        drivingSide: (yield* inferDrivingSideJob(data.roads)) ?? 'right',
        crossings: crossings.map(({ place }) => place),
        stopLines: crossingSignals.flatMap((signal) => signal.stops),
        roundabouts,
        partingAt: inAnyGore(closedGaps),
        edges: { tiles: surfacePlan.tiles, ways: surfaceWays, areas: [...squares, ...islandsPaved.filter((area) => !area.clear)] },
        deckGutters: gutters,
      });
      for (const [built, elevated, inTube] of [
        [paint.ground, false, false], [paint.raised, true, false], [paint.tunnel, true, true], [paint.edges, false, false], [paint.raisedEdges, true, false],
      ] as const) {
        if (!built) continue;
        const edges = built === paint.edges || built === paint.raisedEdges;
        let geometry = built;
        if (!elevated && relief.elevation) {
          geometry = yield* drapeOnLatticeJob(built, relief.elevation, { absolute: false, within });
          built.dispose();
          if (geometry.getAttribute('position').count === 0) {
            geometry.dispose();
            continue;
          }
        }
        const material = getOrCreateRoadMaterial(ROAD_PAINT_KIND, staging.roadMaterials, elevated, inTube, effective.celShaded, groundBlend);
        for (const mesh of yield* tiledMeshesJob(
          geometry,
          material,
          edges ? EDGE_TILES : ROAD_TILES,
          edges || relief.elevation ? staging.fogCulled : undefined,
          inTube ? 'tube' : edges ? 'edges' : 'lines',
        )) {
          mesh.name = edges ? `world:road-edges${elevated ? ':raised' : ''}` : inTube ? 'world:road-paint:tunnel' : elevated ? 'world:road-paint:raised' : 'world:road-paint';
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          // Lines are 0.1 to 0.3 m wide. What is wider, a crossing's bars, lies along the view.
          if (!edges) mesh.userData.viewDetail = { size: 0.2 } satisfies ViewDetail;
          // Under every line and track: a line runs over the dirt at a kerb.
          mesh.renderOrder = roadMeshRenderOrder('paint', elevated) - (edges ? 0.1 : 0);
          markings.add(mesh);
        }
        yield;
      }
    }
    const wallLights = staging.tunnelPlan
      ? yield* buildTunnelsInto(group('tunnels'), staging.tunnelPlan, staging.bridgeColliders, data.source, cuttingLightMaterial, builtProfiles, surfacePlan,
        terrainIndex().elevation ? staging.fogCulled : undefined)
      : [];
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
        streetTop: (x, z, base) => {
          const index = terrainIndex();
          const ground = roadReliefGradeAtXZ(x, z, CARRIAGEWAY_BASE_ELEVATION, index)
            + terrainHeightAtXZIndexed(x, z, index) - terrainReliefAtXZIndexed(x, z, index);
          const deck = roadElevationAtPoint(x, z, builtProfiles, 0, base + RAIL_STREET_FIT, base - RAIL_STREET_FIT, undefined, railIds);
          if (Math.abs(ground - base) <= RAIL_STREET_FIT && (deck === null || deck <= ground)) return { height: ground, onGround: true };
          return deck === null ? null : { height: deck, onGround: false };
        },
        lattice: groundSampler ? { sampler: groundSampler, within: fineBounds } : undefined,
        // Past a rail tunnel's mouth and its throat the line is under the hill, and nothing of
        // it is drawn.
        skip: (rail, x, z) => rail.structure === 'tunnel' && !footprints?.at(x, z),
        detail: { x: anchorX, z: anchorZ, radius: effective.buildingDistance },
      };
      yield* buildRailsInto(group('rails'), nearbyRails, { ...railContext, draw: 'bed' }, {
        groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()),
        isWater: (x, z) => isInAnyWater(x, z, data.water),
        isClear: (x, z, radius) => !isPointOnAnyRoad(x, z, visibleRoads, radius) && !isInsideAnyBuilding(x, z, data.buildings),
      }, staging.bridgeColliders, data.source, staging.fogCulled);
    }
    const parks = options.parks ? group('parks') : null;
    if (parks) {
      // A polygon's material is its colour and its kind's grass normal map: so the polygons
      // that share the map are drawn together, a mesh a tile and variant, with the colour and
      // the surface pattern in the vertices (layVertexPattern). One mesh and one material each, they were about 480 draws in view at Nacka, the most of any layer,
      // and still 39 of a phone's 210 in town with a material a pattern. Only a pattern with stripes or
      // plots has a frame of its polygon's own, which keeps a mesh a polygon.
      const landuseBuckets = new Map<string, LanduseBucket>();
      const landuseVariants = new Map<string, THREE.Material>();
      const landuseLevels = nearbyParks.length ? yield* landuseLevelsFor(data) : null;
      const orderOf = (area: WorldArea) => landuseOrder(
        landuseLevels?.get(area) ?? 0,
        (area.rings[0]?.length ?? 0) >= 3 ? Math.abs(polygonArea(area.rings[0])) : 0,
        area.id,
      );
      if (effective.surfacePatterns) {
        const blendAreas: BlendArea[] = [];
        for (let index = 0; index < nearbyParks.length; index += 1) {
          if (index % AREA_CHUNK === AREA_CHUNK - 1) yield;
          const area = nearbyParks[index];
          if (hasOwnEdge(area.kind, area.cover)) continue;
          const { tone, cityShare: share } = landuseToneOf(area);
          const { lawn } = surfaceInTown(surfacePatternFor(area.kind, area.cover), share);
          blendAreas.push({ rings: area.rings, order: orderOf(area), tone: { r: tone.r, g: tone.g, b: tone.b, lawn } });
        }
        const bare = new THREE.Color();
        const bareLawn = groundPattern().lawn;
        blendMap = yield* buildGroundBlendJob(blendAreas, anchorX, anchorZ, (x, z, out) => {
          const builtUp = densityAt(density, x, z);
          groundToneFor(builtUp, bare);
          out.r = bare.r;
          out.g = bare.g;
          out.b = bare.b;
          out.lawn = bareLawn * lawnInTown(cityShare(builtUp));
        });
      }
      for (let index = 0; index < nearbyParks.length; index += 1) {
        const whole = nearbyParks[index];
        if (index % AREA_CHUNK === AREA_CHUNK - 1) yield;
        // Gusts roll across a meadow only with the grass blowing in them, and only on High: they
        // cost every pixel of it a texture read, and the blades show the wind close to.
        const surface = effective.meadowGusts ? surfacePatternFor(whole.kind, whole.cover) : stillSurface(surfacePatternFor(whole.kind, whole.cover));
        const surfaceFrame = effective.surfacePatterns ? surfaceFrameFor(whole.rings[0] ?? [], surface) : null;
        // What is left of it outside the cuttings; itself, where none crosses it.
        // In outlines with no holes: a park's mound is built from its outline alone.
        const dry = cuts ? subtractCutsFromArea(whole, cuts, { withoutHoles: true }) : [whole];
        // A pool is landuse to some maps and water to others: drawn as either, not neither.
        for (const park of overWater ? dry.flatMap((left) => subtractCutsFromArea(left, overWater, { withoutHoles: true, graze: true })) : dry) {
        // Built over flat ground, then cut onto the elevation grid's triangles and lifted
        // by them (latticeDrape.ts): the mound stays exactly its relief over the ground mesh
        // under it however large the polygon.
        const parkGeometry = groundSampler
          ? yield* buildDrapedParkGeometryJob(park, options.terrain, groundSampler, fineBounds)
          : buildParkGeometry(park, options.terrain);
        // A large polygon cut on the grid is tens of thousands of triangles across most of
        // a kilometre; in tiles, the part out of view is culled (splitGeometryJob.ts).
        const pieces = groundSampler ? (yield* splitGeometryByTilesJob(parkGeometry, LANDUSE_TILES)).pieces : [parkGeometry];
        if (pieces[0] !== parkGeometry) parkGeometry.dispose();
        // Its place among the landuse drawn over itself (withLanduseDepthOrder): the whole
        // polygon's level and size, so its pieces and a cutting's leftovers keep one order.
        const order = orderOf(whole);
        for (const piece of pieces) {
          const count = piece.getAttribute('position')?.count ?? 0;
          piece.setAttribute(LANDUSE_ORDER_ATTRIBUTE, new THREE.BufferAttribute(new Float32Array(count).fill(order), 1));
        }
        const { tone, cityShare: townShare } = landuseToneOf(whole);
        const blended = !hasOwnEdge(whole.kind, whole.cover);
        const landuse = { color: tone, ...landuseMaterialOptions(park.kind, effective.retro) };
        const record = areaRecord(whole, data.source, 'area');
        if (!surfaceFrame) {
          const variant = landuse.normalMap ? `grass:${landuse.normalScale?.x ?? 1}` : 'plain';
          let material = landuseVariants.get(variant);
          if (!material) {
            const lit = withLampPools(groundSurfaceMaterial({ ...landuse, color: 0xffffff, vertexColors: true }, effective.simpleLighting), lampPoolUniforms);
            material = withLanduseDepthOrder(effective.surfacePatterns ? withVertexPatterns(lit, groundBlend) : lit);
            landuseVariants.set(variant, material);
          }
          const laid = effective.surfacePatterns ? surfaceInTown(surface, townShare) : null;
          for (const piece of pieces) fileLanduse(landuseBuckets, piece, tone, variant, material, record, laid, blended);
          continue;
        }
        const lit = withLampPools(groundSurfaceMaterial(landuse, effective.simpleLighting), lampPoolUniforms);
        const material = withLanduseDepthOrder(
          withSurfacePattern(lit, surfaceInTown(surface, townShare), surfaceFrame, groundBlend, blended),
        );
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
      for (const [key, bucket] of landuseBuckets) {
        // Sliced: a tile of draped landuse is tens of thousands of triangles.
        const merged = bucket.geometries.length === 1 ? bucket.geometries[0] : yield* mergeGeometriesJob(bucket.geometries);
        const drawn = merged ? [merged] : bucket.geometries;
        if (merged && merged !== bucket.geometries[0]) for (const geometry of bucket.geometries) geometry.dispose();
        let face = 0;
        for (const geometry of drawn) {
          const mesh = new THREE.Mesh(geometry, bucket.material);
          mesh.name = `world:landuse:${key}`;
          mesh.userData.viewDetail = { coarse: { size: 0.15, keep: LANDUSE_KINDS } } satisfies ViewDetail;
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          const faces = faceCountOf(geometry);
          // By face, as the merged roads' are (worldInspector.ts): the polygon pointed at is
          // the hit face's, and its triangles are one run for the highlight.
          const from = face;
          mesh.userData[INSPECTION_USER_DATA_KEY] = drawn.length === 1
            ? bucket.records : bucket.records.pick(Array.from({ length: faces }, (_face, index) => from + index));
          face += faces;
          parks.add(mesh);
          if (groundSampler) staging.fogCulled.push(fogCullEntry(mesh));
        }
        yield;
      }
    }
    if (blendMap) {
      const texture = showGroundBlend(groundBlend, blendMap);
      // Freed with the world it was drawn for, whose meshes are what the disposals walk.
      const holder = [...(group('parks').children), ...group('ground').children].find((child) => child instanceof THREE.Mesh);
      if (holder instanceof THREE.Mesh) (holder.geometry as THREE.BufferGeometry).addEventListener('dispose', () => texture.dispose());
    }
    const waterGroup = options.water ? group('water') : null;
    if (waterGroup) {
      const plane = groundPlaneGeometry();
      // Under the ground nobody sees it, and it was shaded there all the same: every surface
      // writes its own depth (the logarithmic buffer), so no pixel of it was skipped for the
      // ground in front, and a third of a phone's frame on open land was sea under the grass.
      // Only what lies where the ground is open over the water is laid.
      const sheet = options.ground ? trianglesOver(plane, overWater, planeToWorld(anchorX, anchorZ)) : plane;
      if (sheet !== plane) plane.dispose();
      // Opened over the cuttings like the ground over it, or every cutting below sea level
      // is flooded to it. Over the tubes that deep too: Tegelbacken's road tunnel, 2 to 3 m
      // under it, had the sea for a carriageway.
      const sunken = staging.tunnelPlan?.sunken ?? [];
      const dry = sunken.length ? createGroundCuts(unionPaths([...staging.tunnelPlan!.cuttings, ...sunken])) : cuts;
      yield;
      const fallbackGeometry = dry ? yield* subtractCutsJob(sheet, dry, planeToWorld(anchorX, anchorZ)) : sheet;
      if (fallbackGeometry !== sheet) sheet.dispose();
      const fallbackMaterial = new THREE.MeshStandardMaterial({ color: 0x214f64, roughness: 0.3, metalness: 0.12 });
      let fallbacks: THREE.Mesh[] = [];
      if (fallbackGeometry === plane) {
        const fallback = new THREE.Mesh(plane, fallbackMaterial);
        fallback.rotation.x = -Math.PI / 2;
        fallback.position.set(anchorX, FALLBACK_WATER_Y, anchorZ);
        anchored.push(fallback);
        fallbacks = [fallback];
      } else if (fallbackGeometry.getAttribute('position').count) {
        // Cut round every tunnel it is 20 000 triangles, so in tiles, laid where it stands:
        // it no longer follows the player anyway.
        fallbackGeometry.rotateX(-Math.PI / 2).translate(anchorX, FALLBACK_WATER_Y, anchorZ);
        fallbacks = yield* tiledMeshesJob(fallbackGeometry, fallbackMaterial, GROUND_TILES, terrainIndex().elevation ? staging.fogCulled : undefined);
      } else {
        fallbackGeometry.dispose();
        fallbackMaterial.dispose();
      }
      for (const fallback of fallbacks) {
        fallback.name = 'world:water-fallback';
        // Same reasoning as the ground plane it mirrors: a 6km flat sheet has nothing to
        // cast onto but itself.
        fallback.castShadow = false;
        fallback.receiveShadow = true;
        waterGroup.add(fallback);
      }
      // One water material and one foam material for the whole build, not one pair per
      // polygon (backlog item 10: "one shared shader/material per water style"). Both
      // carry a `uWaterTime` uniform the animation tick writes, and a per-polygon copy
      // would mean a hundred uniform writes a frame and a hundred shader programs to
      // compile on a stream where one will do.
      const waterMaterial = createWaterMaterial(effective.cinematicMaterials);
      const foamMaterial = createShorelineFoamMaterial();
      const shallowsMaterial = createShallowsMaterial();
      stagedWaterMaterials.push(waterMaterial, foamMaterial, shallowsMaterial);
      /** The bed and the banks of all the water in this build, one mesh. */
      const basin = createWaterBasin((x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex()), groundSampler?.cellSize ?? null);
      // Every sheet and band is merged at the end into one mesh a layer: a harbour is dozens
      // of polygons of a few dozen triangles, and drawn one by one they were a quarter of a
      // phone's draw calls.
      const surfaces: WaterLayer = { name: 'water-surface', material: waterMaterial, renderOrder: 2, pieces: [], records: new FaceRecords() };
      const shelves: WaterLayer = { name: 'water-shallows', material: shallowsMaterial, renderOrder: 3, pieces: [], records: new FaceRecords() };
      const foams: WaterLayer = { name: 'water-shoreline', material: foamMaterial, renderOrder: 4, pieces: [], records: new FaceRecords() };
      const lowerBy = waterSurfaces ? lowerWaters(data.water, waterSurfaces) : null;
      for (let index = 0; index < nearbyWater.length; index += 1) {
        const whole = nearbyWater[index];
        if (index % AREA_CHUNK === AREA_CHUNK - 1) yield;
        // Same shared surface datum as roads/trees/physics ground (terrainIndex, built
        // from the rendered park/landuse set above) rather than a fixed absolute y — see
        // waterSurfaceHeightAtIndexed's doc comment for why a hard-coded height drifted
        // relative to a mound the water polygon bordered or sat inside. Of the whole
        // polygon, round its real shore: a cutting's edge is no shore to level a lake by.
        const waterY = waterSurfaceOf(whole);
        // A river that falls: laid flat like the rest, then every corner moved to where the
        // river is there. Cut short first, so there are corners to bend at.
        const riverAt = riverSurfaceOf(whole);
        const lower = lowerBy?.get(whole)?.map((other) => ({ rings: other.rings, surface: waterSurfaceOf(other) }));
        const alongRiver = (geometry: THREE.BufferGeometry) => {
          if (!riverAt) return;
          const at = geometry.getAttribute('position');
          for (let corner = 0; corner < at.count; corner += 1) {
            at.setY(corner, at.getY(corner) - waterY + riverAt(at.getX(corner), at.getZ(corner)));
          }
        };
        // What is left of it outside the cuttings; itself, where none crosses it.
        for (const piece of cuts ? subtractCutsFromArea(whole, cuts) : [whole]) {
        const water = riverAt ? withShortEdges(piece) : piece;
        // Islands are land to the water index (waterIndex.ts), so they are cut out of the
        // sheet and get a shore of their own; drawn as water, a road or a house on one
        // stood on a lake.
        const islands = water.rings.slice(1);
        const flat = areaGeometry(piece.rings[0], waterY, piece.rings.slice(1));
        const surface = riverAt ? bentSheet(flat, riverAt) : flat;
        surfaces.pieces.push({ id: water.id, geometry: surface });
        surfaces.records.add(areaRecord(whole, data.source, 'water'), faceCountOf(surface));

        basin.add(water, riverAt ?? (() => waterY), !!riverAt, lower);

        // The shallows go on first and lowest of the three: the wash of bottom colour the
        // foam then breaks over. All three offsets are millimetres off the shared datum
        // rather than independent constants, so they cannot drift apart.
        const shallows = buildShallowsGeometry(water.rings[0] ?? [], waterY + 0.0005, WATER_SHELF_WIDTH, islands, water.seams);
        if (shallows) {
          alongRiver(shallows);
          shelves.pieces.push({ id: water.id, geometry: shallows });
        }

        // 1cm above the water plane itself — same relative offset as before, now
        // measured from the shared datum instead of a second independent constant.
        const shoreline = buildShorelineGeometry(water.rings[0] ?? [], waterY + 0.001, SHORELINE_WIDTH, islands, water.seams);
        if (shoreline) {
          alongRiver(shoreline);
          foams.pieces.push({ id: water.id, geometry: shoreline });
        }
        }
      }
      for (const layer of [surfaces, shelves, foams]) {
        const mesh = yield* waterLayerJob(layer);
        if (!mesh) continue;
        // Transparent and depthWrite:false — writing it into an opaque shadow map made
        // lakes cast solid black shadows onto the ground plane just beneath them.
        mesh.castShadow = false;
        mesh.receiveShadow = layer === surfaces;
        waterGroup.add(mesh);
      }
      yield;
      const basinGeometry = basin.finish();
      if (basinGeometry) {
        const mesh = new THREE.Mesh(basinGeometry, withLampPools(
          groundSurfaceMaterial({ color: 0xffffff, vertexColors: true, roughness: 1 }, effective.simpleLighting),
          lampPoolUniforms,
        ));
        mesh.name = 'world:water-basin';
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        waterGroup.add(mesh);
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
            within: fineBounds,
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
    if (!planted) yield* plantTrees();
    let grassGround: GrassGround | null = null;
    if (effective.grassBlades) {
      yield;
      const open = keepOut;
      grassGround = yield* buildGrassGroundJob({
        areas: options.parks ? nearbyParks : [],
        areaColor: (area) => landuseToneOf(area).tone,
        areaCityShare: (area) => landuseToneOf(area).cityShare,
        blend: blendMap,
        areaBlends: (area) => !hasOwnEdge(area.kind, area.cover),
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
          const mesh = new THREE.Mesh(markingsGeo, createPitchLineMaterial());
          mesh.name = 'world:pitch-markings:lines';
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          // Over the ground and the water's sheets, under every road (roadStyle.ts).
          mesh.renderOrder = 39;
          group('pitch-markings').add(mesh);
        } else {
          markingsGeo?.dispose();
        }
      }
    }
    if (held && staging.surfacesIn) yield* staging.surfacesIn();
    return Object.assign(context ?? contextSoFar(), {
      // Planted only now in a world without roads.
      mappedTrees: mappedTreesPlaced,
      scatteredTrees,
      farTreeCells: farTreeCellsBuilt,
      rails: railContext ? { lines: nearbyRails, context: railContext } : null,
      surfacePlan,
      grassGround,
      pitches,
      cuttingLights: wallLights,
    });
  }

  /**
   * The street layer: pavements, signals, shelters, lamps and their baked light, furniture,
   * post boxes, signs, neon and the trees, round `street.anchor` rather than round the
   * snapshot's anchor. The surfaces build it stands on (`context`) holds for the whole
   * snapshot, so this is rebuilt on its own as the player moves (updateStreetDetail), and
   * everything it placed behind them goes with the layer it replaces.
   */
  /** What a street layer lays its sidewalks on over `relief` (sidewalks.ts). */
  const sidewalkGroundOn = (relief: TerrainIndex): SidewalkGround => ({
    paving: {
      heightAt: (x, z) => roadReliefGradeAtXZ(x, z, CARRIAGEWAY_BASE_ELEVATION, relief) + KERB_HEIGHT,
      contoursIn: (box) => reliefContoursIn(box, relief, 0),
    },
    roadAt: (x, z) => roadReliefGradeAtXZ(x, z, CARRIAGEWAY_BASE_ELEVATION, relief),
  });

  /**
   * A surface tile's sidewalk as the street layer lays it: planned, stopped at a cutting's
   * head, laid on the relief. Null where the tile has none. Kept on the tile (roadSurface.ts,
   * sidewalks.ts), so laid once whether the street layer or the sidewalks laid ahead of it
   * (pumpSidewalksAhead) asked first.
   */
  function* streetTileSidewalkJob(
    context: StreetContext,
    tile: SurfaceTile,
    ground: SidewalkGround,
    relief: TerrainIndex,
  ): Generator<void, SidewalkPiece | null, void> {
    const { box } = tile;
    const planned = yield* planTileSidewalkJob(tile);
    // A pavement runs one sample into the dip at a cutting's head: stopped at its edge.
    const polygons = context.cuts && context.cuts.overlaps(box)
      ? differenceToPolygons(ringsToPaths(planned.flatMap((polygon) => [polygon.outer, ...polygon.holes])), context.cuts.pathsNear(box))
      : planned;
    yield;
    if (polygons.length === 0) return null;
    const drops = tileKerbDrops(tile);
    const signature = (terrainSignatureInBox(box.minX, box.maxX, box.minZ, box.maxZ, relief) + (context.squareFields?.signatureIn(box) ?? 0)) >>> 0;
    const piece = yield* tileSidewalkPieceJob(tile, polygons, ground, signature, drops, context.squareFields);
    yield;
    return piece;
  }

  /** How far round `at` a street layer builds what is drawn out to `distance` from the player,
   * who walks on from there until the next one is in. */
  const reachRound = (at: LocalPoint, distance: number): number => Math.max(
    distance + Math.round(effective.buildingDistance * STREET_REBUILD_FRACTION),
    Math.round(Math.hypot(at.x - anchorX, at.z - anchorZ) + distance + LOD_FADE_BAND),
  );
  /** Its lamps, trees and props. */
  const propReachRound = (at: LocalPoint): number => Math.min(effective.buildingDistance, reachRound(at, effective.propDistance));
  /** Its ad boards, which are drawn farther than any of those. */
  const boardReachRound = (at: LocalPoint): number => reachRound(at, effective.boardDistance);

  function* buildStreetInto(street: StreetBuild, context: StreetContext): BuildJob {
    const { data, visibleRoads, terrainIndex } = context;
    const { target, anchor: streetAnchor } = street;
    const { x: atX, z: atZ } = streetAnchor;
    // Trees dissolve in at effective.propDistance (the dithered ring the near buildings
    // have, farther out), lights and props nearer. Build them out past that by the street-rebuild travel margin
    // (plus any forward lead) so nothing pops in ahead of the fade band while skipping the
    // distant blocks the fade hides.
    const propBuildRadius = propReachRound(streetAnchor);
    // Lamps and trees are clipped a whole cell at a time, every cell any part of which is in
    // reach: clipped to the circle, every cell on its edge changed with each move of the
    // anchor, and was built again (propCellLayer.ts); clipped by cell, a cell is the same
    // from one street layer to the next until the player leaves it behind.
    const propReachSq = propBuildRadius * propBuildRadius;
    const inPropCell = (item: { x: number; z: number }) => {
      const { cx, cz } = propCellOf(item.x, item.z);
      return propCellDistanceSq(cx, cz, atX, atZ) <= propReachSq;
    };
    street.farTreeCells = context.farTreeCells;
    const mappedTreesPlaced = context.mappedTrees.filter(inPropCell);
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
        && roadReaches(road, streetAnchor, propBuildRadius + MAX_ROAD_HALF_WIDTH));
      return streetRoadsCache;
    };
    const boardReach = Math.max(propBuildRadius, boardReachRound(streetAnchor));
    let boardRoadsCache: WorldRoad[] | null = null;
    /** The same as far out as the ad boards stand. */
    const boardRoads = () => {
      boardRoadsCache ??= visibleRoads.filter((road) => road.structure !== 'tunnel'
        && roadReaches(road, streetAnchor, boardReach + MAX_ROAD_HALF_WIDTH));
      return boardRoadsCache;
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
      for (const cell of railingCells(nearRailings.map(({ road, look, sections }) => ({ id: road.id, look, sections })))) {
        const batches = yield* createRailingBatchesJob(cell, railingMaterials);
        for (const batch of [batches.railing, batches.guardrail]) {
          if (!batch) continue;
          target.add(batch.group);
          yield;
          street.props.push(...railingProps(batch, atX, atZ));
        }
      }
    }
    // Piers inside the street's reach cast shadows like the railings; those beyond it go in
    // a batch of their own that does not, since a batch is drawn into the shadow map as a
    // unit and nothing out there is in the map's reach anyway. Without the far ones a
    // bridge seen across a bay floated until the player came within it. None past the sight
    // line, plus the most a layer leads the player and the way to the next one: the roads reach half as far again, and
    // the piers under them were drawn in full behind the fog.
    const nearPiers: BridgePier[] = [];
    const farPiers: BridgePier[] = [];
    const nearPierReachSq = effective.buildingDistance ** 2;
    const farPierReachSq = (effective.skylineDistance + effective.buildingDistance * (STREET_REBUILD_FRACTION + STREET_MAX_LEAD_FRACTION)) ** 2;
    for (const pier of context.piers) {
      const distanceSq = (pier.x - atX) ** 2 + (pier.z - atZ) ** 2;
      if (distanceSq <= nearPierReachSq) nearPiers.push(pier);
      else if (distanceSq <= farPierReachSq) farPiers.push(pier);
    }
    if (nearPiers.length) target.add(createBridgePierMeshes(nearPiers, true, pierMaterial));
    if (farPiers.length) target.add(createBridgePierMeshes(farPiers, false, pierMaterial));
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
      ? data.objects.filter((object) => withinDrawDistance(object.point, atX, atZ, propBuildRadius))
      : [];
    occupyMappedObjects(occupancy, nearObjects);
    const artworks = options.streetFurniture && options.artworks !== 'off'
      ? planArtworks(nearObjects, { roads: streetRoads(), buildings: data.buildings })
      : [];
    occupyArtworks(occupancy, artworks);
    // Reserve doorway and stoop approach zones before placing signals, shelters, street
    // lights, benches, mailboxes, no-signs, parked cars, and scattered trees so street
    // props never spawn directly in front of doors.
    const reserveDoorways = function* (): BuildJob {
      if (!options.facades || !data.buildings.length) return;
      const doorShops = yield* storefrontMatchFor(data);
      const doorWalks = yield* walkablesFor(data, context.roadElevationProfiles);
      const cachedFacades = facadeRecordsFor(terrainIndex());
      const doorReach = propBuildRadius;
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
    };
    yield* reserveDoorways();
    if (data.places?.length) {
      for (const place of data.places) {
        if (!withinDrawDistance(place.shop.center, atX, atZ, propBuildRadius + 30)) continue;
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
      const pavingGround = sidewalkGroundOn(relief);
      const reach = effective.buildingDistance;
      const pieces: SidewalkPiece[] = [];
      for (const tile of surfacePlan.tiles) {
        if (boxDistanceSq(tile.box, atX, atZ) > reach * reach) continue;
        const piece = yield* streetTileSidewalkJob(context, tile, pavingGround, relief);
        if (piece) pieces.push(piece);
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
      const islandsHere = context.islands.filter((island) => withinDrawDistance(island, atX, atZ, reach));
      if (islandsHere.length) {
        // Not where the map has a paved median already: a ring of kerb stones on a sidewalk.
        const paved = yield* buildSidewalkIndexJob(pieces);
        for (const island of islandsHere) {
          const piece = yield* islandSidewalkPieceJob(island, pavingGround.roadAt, (x, z) => paved.topAt(x, z) !== null);
          if (piece) pieces.push(piece);
        }
      }
      // Laid on the ground's own triangles like the road beside it, its top and its kerb
      // both (latticeDrape.ts): a piece at a time, each kept laid for the next layer over it.
      const sampler = relief.elevation;
      const geometry = yield* sidewalkGeometryJob(pieces, sampler ? { sampler, within: context.fineBounds } : undefined);
      yield;
      /** A mesh of paving, white: the paving pattern's tint is the colour (withPavingPattern). */
      const layPaving = function* (pavingGeometry: THREE.BufferGeometry, name: string): Generator<void, void, void> {
        const material = withPavingPattern(withLampPools(
          groundSurfaceMaterial({ color: 0xffffff, roughness: 0.93, dithering: GROUND_DITHERING }, effective.simpleLighting),
          lampPoolUniforms,
          WET_GLOSS.paved,
        ));
        // Culled by the view alone: none of it is far enough off to be under the fog.
        for (const mesh of yield* tiledMeshesJob(pavingGeometry, material, PAVING_TILES, sampler ? [] : undefined)) {
          mesh.name = name;
          mesh.userData.viewDetail = PAVING_DETAIL;
          // Ten centimetres of kerb: its shadow would be a dark line along every street
          // edge in the shadow map, for detail the map is too coarse to draw.
          mesh.castShadow = false;
          mesh.receiveShadow = true;
          target.add(mesh);
        }
      };
      let groundIndex: PavementIndex | null = null;
      if (geometry) {
        yield* layPaving(geometry, 'world:pavements');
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
        street.groundPaving = sampler ? yield* buildSidewalkIndexJob(pieces) : groundIndex;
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
          yield* layPaving(deckGeometry, 'world:pavements:decks');
          yield;
          deckIndex = yield* buildSidewalkIndexJob(deckPieces);
        }
      }
      deckPavements = deckIndex;
      street.deckPaving = deckIndex;
      pavementIndex = joinedPavementIndex(groundIndex, deckIndex);
      if (pavementIndex) street.pavements = pavementIndex;
    }
    const boardsWanted = features.noSigns && options.streetFurniture && visibleRoads.length > 0;
    // The boards already seen, before anything this build is free to place elsewhere.
    const standing = boardsWanted ? noSignsStillStanding(
      keepNearest([...rememberedBoards.values()], streetAnchor, MAX_NO_SIGNS, boardReach),
      boardRoads(), occupancy, data.buildings, data.water,
    ) : [];
    if (options.streetLights && visibleRoads.length) {
      yield;
      // The traffic lights ride the street-lighting toggle: they are lights on poles, they
      // scale with the same budget, and a player turning street lighting off to claw back
      // frames does not want a second, separate pole budget left running.
      //
      // Ahead of the lamps and the shelters, which keep clear of them. Nearest first, so a
      // budget too small for them all leaves out the farthest.
      const budget = Math.min(MAX_TRAFFIC_SIGNALS, effective.streetLightInstances);
      const allSignals = keepNearest(context.crossingSignals, streetAnchor, budget, propBuildRadius);
      if (allSignals.length) {
        const signalIdOf = placedIds('traffic-signal');
        const grounded = standOnGround(allSignals, streetGroundAt).map((signal) => ({ ...signal, id: signalIdOf(signal) }));
        for (const head of grounded) occupancy.occupy(head.x, head.z, SIGNAL_FOOTPRINT, 'signal', { top: SIGNAL_TOP });
        street.trafficLights = createTrafficLights(grounded);
        street.signals = knockedOver.size ? grounded.filter((head) => !knockedOver.has(head.id)) : grounded;
        applyPropFade(street.trafficLights.group, postLodFade);
        grounded.forEach((head, index) => {
          street.signalIndexById.set(head.id, index);
          if (knockedOver.has(head.id)) street.trafficLights?.setLit(index, false);
        });
        target.add(street.trafficLights.group);
        street.props.push(...trafficSignalProps(street.trafficLights.group, grounded, atX, atZ));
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
        propBuildRadius,
      );
      layer.commit(stops);
      if (stops.length) {
        const grounded = standOnGround(stops, streetGroundAt);
        placedStops = grounded;
        street.busStops = createBusStopInstances(grounded);
        applyPropFade(street.busStops.group, postLodFade);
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
      // The raised roads' first, in their railings, so the streets' keep clear of them.
      const bridgeLamps = yield* bridgeLampsJob(nearRailings, layer);
      yield;
      const railedAt = nearRailings.length ? yield* railingProbeJob(nearRailings) : () => false;
      yield;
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
          railedAt,
          water: data.water,
          occupancy: layer,
        },
      );
      const lampIdOf = placedIds('street-light');
      // Within the building draw distance still, as the signals and shelters are: a cell
      // reaching past it is clipped there.
      const keptLights = keepNearest(bridgeLamps.concat(walked).filter(inPropCell), streetAnchor, effective.streetLightInstances, effective.buildingDistance);
      layer.commit(keptLights);
      const lights = keptLights.map((lamp) => ({ ...lamp, id: lampIdOf(lamp) }));
      placedLamps = lights;
      street.lamps = knockedOver.size ? lights.filter((lamp) => !knockedOver.has(lamp.id)) : lights;
      for (const lamp of lights) street.lampIds.add(lamp.id);
      if (lights.length) {
        yield;
        // Drawn by the lamp cell layer on commit, a 128 m cell a batch: a cell whose lamps
        // the last layer already drew is kept as it stands rather than built again.
        street.lampCells = groupIntoCells(lights, signLamp, effective.cinematicMaterials ? 1 : 0);
      }
    }
    /** Bakes the pools of light on the ground (lampLightMap.ts) from what is placed so far. */
    const bakeLampPools = function* (): BuildJob {
      // With the Lamp light setting off the street keeps the flat fill and never pays the
      // texture fetch (the shaders skip it while no map is bound).
      if (!(effective.lampLightTexel > 0)) return;
      const wallPools = context.cuttingLights
        .filter((light) => withinDrawDistance(light.pool, atX, atZ, propBuildRadius))
        .map((light) => light.pool);
      if (!(placedLamps.length || placedStops.length || placedSigns.length || placedNoSigns.length || wallPools.length || street.signals.length)) return;
      yield;
      const groundAt = (x: number, z: number) => terrainHeightAtXZIndexed(x, z, terrainIndex());
      const sources = streetLampSources(street.lamps)
        .concat(shelterLightSources(placedStops), neonSpillSources(placedSigns, groundAt), noSignSpillSources(street.boards))
        .concat(cuttingLightSources(wallPools), trafficSignalSpillSources(street.signals, animationTime));
      const map = yield* splatLampLightJob(
        sources,
        lampLightRect(streetAnchor, propBuildRadius, effective.lampLightTexel),
        // Coverage stays keyed to all placed lamps, including knocked-over ones, so a
        // dark broken street does not revert to the flat fill outside coverage.
        lampCoverageRadius(placedLamps, streetAnchor, effective.streetLightInstances, propBuildRadius),
      );
      street.lampLight = createLampLightBinding(map);
    };
    if (street.kerbsFirst) {
      yield* bakeLampPools();
      street.kerbsLaid = true;
      yield;
      // The houses have been built since, and only their facades say how far the steps at a
      // door come out.
      yield* reserveDoorways();
    }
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
    if (options.streetFurniture) {
      yield;
      const layer = occupancy.layer();
      const generated = yield* generateStreetFurniture(data, streetAnchor, propBuildRadius, layer, streetRoads(), effective.propDensity);
      layer.commit(generated);
      const objects = nearObjects.concat(generated);
      const groundAt = streetGroundAt;
      const objectInstances = createObjectInstances({ ...data, objects }, groundAt);
      applyPropFade(objectInstances, furnitureLodFade);
      target.add(objectInstances);
      street.props.push(...mappedObjectProps(objectInstances, objects, atX, atZ, groundAt));
      street.objects = objects.length;
      if (artworks.length && options.artworks !== 'off') {
        yield;
        const artworkGroup = yield* createArtworkGroup(artworks, options.artworks, data.source, groundAt);
        applyPropFade(artworkGroup, furnitureLodFade);
        target.add(artworkGroup);
        street.props.push(...artworkProps(artworks, atX, atZ, groundAt));
      }
      if (effective.secondaryDetails && (data.parks.length || nearObjects.length)) {
        yield;
        const parkedCars = placeParkedCars({
          parks: data.parks,
          objects: nearObjects,
          roads: streetRoads(),
          buildings: data.buildings,
          water: data.water,
          anchor: streetAnchor,
          radius: propBuildRadius,
          groundAt,
          occupancy,
        });
        if (parkedCarsHeld) street.heldCars = parkedCars;
        const carGroup = parkedCarsHeld ? null : createParkedCarInstances(parkedCars);
        if (carGroup) {
          applyPropFade(carGroup, propLodFade);
          target.add(carGroup);
          street.props.push(...parkedCarProps(carGroup, parkedCars, atX, atZ));
        }
      }
      if (context.pitches.length) {
        yield;
        const equipment = pitchEquipmentWithin(context.pitches, streetAnchor, propBuildRadius, groundAt);
        const pitchEquipment = createPitchEquipmentGroup(equipment);
        if (pitchEquipment) {
          applyPropFade(pitchEquipment, furnitureLodFade);
          target.add(pitchEquipment);
          street.props.push(...pitchEquipmentProps(pitchEquipment, equipment, atX, atZ));
        }
      }
      const pools = createSwimmingPoolGroup(
        data.parks,
        nearObjects,
        streetAnchor,
        effective.buildingDistance,
        groundAt,
      );
      if (pools) target.add(pools);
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
        propBuildRadius,
      );
      layer.commit(generated);
      const mailboxes = mappedBoxes.concat(generated);
      if (mailboxes.length) {
        const grounded = standOnGround(mailboxes, streetGroundAt);
        const mailboxInstances = createMailboxInstances(grounded);
        applyPropFade(mailboxInstances, furnitureLodFade);
        target.add(mailboxInstances);
        street.props.push(...mailboxProps(mailboxInstances, grounded, atX, atZ));
      }
    }
    if (boardsWanted) {
      yield;
      // After the furniture that has a job to do, which they give way to; before the
      // scattered trees, which give way to them. Clipped like the post boxes, for the
      // same reason: one batch is culled as a unit.
      const layer = occupancy.layer();
      // What is surveyed between the props' reach and the boards': a board put up on one would
      // be gone again once the player came near enough for it to be built.
      if (options.streetFurniture) {
        occupyMappedObjects(layer, data.objects.filter(({ point }) => !withinDrawDistance(point, atX, atZ, propBuildRadius)
          && withinDrawDistance(point, atX, atZ, boardReach)));
      }
      for (const tree of context.mappedTrees) {
        if (!inPropCell(tree) && Math.hypot(tree.x - atX, tree.z - atZ) <= boardReach) layer.occupyTree(tree);
      }
      yield;
      const signs = standing.concat(keepNearest(
        generateNoSigns(boardRoads(), layer, data.buildings, data.water, roadLiftedAt),
        streetAnchor,
        MAX_NO_SIGNS - standing.length,
        boardReach,
      ));
      layer.commit(signs);
      if (signs.length) {
        const boardIdOf = placedIds('no-sign');
        const grounded = standOnGround(signs, streetGroundAt).map((sign) => ({ ...sign, id: boardIdOf(sign), flicker: signFlicker(sign) }));
        placedNoSigns = grounded;
        street.standingBoards = signs;
        street.boards = knockedOver.size ? grounded.filter((sign) => !isOut(sign.id)) : grounded;
        street.noSigns = createNoSigns(grounded);
        applyPropFade(street.noSigns.group, boardLodFade);
        grounded.forEach((sign, index) => {
          street.boardIndexById.set(sign.id, index);
          if (isOut(sign.id)) street.noSigns?.setLevel(index, 0);
        });
        target.add(street.noSigns.group);
        street.props.push(...noSignProps(street.noSigns.group, grounded, atX, atZ));
      }
    }
    if (options.streetFurniture && options.parks) {
      // Last of the furniture, which it gives way to, and before the scattered trees, which
      // give way to it.
      const runs: FenceSection[][] = [];
      for (const park of data.parks) {
        if (!isFenced(park)) continue;
        const { minX, maxX, minZ, maxZ } = ringBounds(park.rings[0]);
        if (Math.hypot(Math.max(minX - atX, 0, atX - maxX), Math.max(minZ - atZ, 0, atZ - maxZ)) > propBuildRadius) continue;
        let fence = context.parkFences.get(park);
        if (!fence) {
          yield;
          fence = yield* planParkFenceJob(park, data.parks, data.roads);
          context.parkFences.set(park, fence);
        }
        runs.push(...fence);
      }
      if (runs.length) {
        yield;
        const fences = keepNearest(standingFences(runs, {
          anchor: streetAnchor,
          radius: propBuildRadius,
          drawnRoads: streetRoads(),
          isClear: (x, z) => occupancy.isClear(x, z, 0.05)
            && (pavementIndex?.topAt(x, z) ?? null) === null
            && !isInsideAnyBuilding(x, z, data.buildings)
            && !isInAnyWater(x, z, data.water),
          groundAt: streetGroundAt,
        }), streetAnchor, MAX_PARK_FENCES);
        if (fences.length) {
          yield;
          for (const fence of fences) {
            for (const share of [-0.5, 0, 0.5]) {
              occupancy.occupy(fence.x + Math.sin(fence.yaw) * fence.length * share, fence.z + Math.cos(fence.yaw) * fence.length * share, 0.05, 'object');
            }
          }
          const fenceInstances = createParkFenceInstances(fences, parkFenceMaterial);
          applyPropFade(fenceInstances, furnitureLodFade);
          target.add(fenceInstances);
          street.props.push(...parkFenceProps(fenceInstances, fences, atX, atZ));
        }
      }
    }
    if (options.streetFurniture && effective.secondaryDetails && data.parks.length) {
      yield;
      // After the fences: what is inside one keeps clear of it.
      const playgroundItems = placePlaygroundEquipment({
        parks: data.parks,
        objects: nearObjects,
        roads: streetRoads(),
        buildings: data.buildings,
        water: data.water,
        anchor: streetAnchor,
        radius: propBuildRadius,
        groundAt: streetGroundAt,
        occupancy,
      });
      const playgroundGroup = createPlaygroundEquipmentInstances(playgroundItems);
      if (playgroundGroup) {
        applyPropFade(playgroundGroup, furnitureLodFade);
        target.add(playgroundGroup);
        street.props.push(...playgroundEquipmentProps(playgroundGroup, playgroundItems, atX, atZ));
      }
    }
    if (mappedTreesPlaced.length || scatteredTrees.length) {
      // The scattered trees last of all the things on the ground, because they are fill: a
      // wood planted to the kerb gives way to the lamps, shelters and benches placed in it,
      // where dodging the wood had left a forest road's lamps standing inside the spruces,
      // every spot along the kerb as deep in a skirt as the next. Clipped to propBuildRadius
      // so trees spawn in round the player like near buildings instead of rendering a whole
      // snapshot's forest into every shadow pass.
      const trees = mappedTreesPlaced.slice();
      for (let index = 0; index < scatteredTrees.length; index += 1) {
        if (index % TREES_PER_YIELD === 0) yield;
        const tree = scatteredTrees[index];
        if (!inPropCell(tree)) continue;
        if (occupancy.treeStandsClear(tree)) trees.push(tree);
        else street.clearedTrees.add(treeKey(tree.x, tree.z));
      }
      // The shade at the roots and the bushes: only where they are drawn before the next street
      // layer, and one draw for all of either rather than one a cell.
      const rooted = !TREES_HAVE_ROOT_SHADE && !WOODS_HAVE_BUSHES ? [] : trees.filter((tree) => (tree.x - atX) ** 2 + (tree.z - atZ) ** 2 <= propReachSq);
      for (let index = 0; index < rooted.length; index += 1) {
        if (index % SLOPES_PER_YIELD === 0) yield;
        const tree = rooted[index];
        // Kept on the tree, which outlives this street layer: the ground is the context's.
        if (tree.slopeX !== undefined) continue;
        const relief = terrainIndex();
        tree.slopeX = (terrainHeightAtXZIndexed(tree.x + 1, tree.z, relief) - terrainHeightAtXZIndexed(tree.x - 1, tree.z, relief)) / 2;
        tree.slopeZ = (terrainHeightAtXZIndexed(tree.x, tree.z + 1, relief) - terrainHeightAtXZIndexed(tree.x, tree.z - 1, relief)) / 2;
        if (!WOODS_HAVE_BUSHES) continue;
        tree.undergrowth = undergrowthAt(tree, (x, z, radius) => isPavementClear(x, z, context.pavedWays, radius + BUSH_ROAD_CLEARANCE, data.buildings)
          && !isInAnyWater(x, z, data.water) && !(context.keepOut?.contains(x, z) ?? false) && !(context.onTrack?.(x, z) ?? false));
      }
      for (const wood of TREES_HAVE_ROOT_SHADE ? [false, true] : []) {
        const alike = rooted.filter((tree) => Boolean(tree.stand) === wood);
        if (alike.length) street.atTheRoots.push(createRootShadeInstances(alike, wood ? treeMaterials.woodShade : treeMaterials.roots, wood));
      }
      const bushes: Bush[] = rooted.flatMap((tree) => tree.undergrowth ?? []);
      if (bushes.length) {
        yield;
        street.atTheRoots.push(createUndergrowthInstances(bushes, treeMaterials.undergrowth));
      }
      for (const mesh of street.atTheRoots) {
        mesh.visible = false;
        target.add(mesh);
      }
      if (trees.length) {
        yield;
        // Drawn by the tree cell layer on commit, as the lamps are: one batch per cell, so
        // the shadow camera culls all but the cells near the player, where one batch per
        // kind had every tree in range in every shadow pass.
        street.treeCells = groupIntoCells(trees, signTree);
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
        data.objects.filter((object) => withinDrawDistance(object.point, atX, atZ, propBuildRadius)),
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
        applyLodFade(street.neonSigns.group, propLodFade);
        target.add(street.neonSigns.group);
      }
    }
    if (options.streetFurniture) {
      yield;
      // After everything that stands on the ground, the lamps' cells among it, which are only
      // built on commit.
      const footed: FootedProp[] = street.props.concat();
      for (const lamp of placedLamps) {
        footed.push({
          id: lamp.id ?? '', kind: 'street-light', position: new THREE.Vector3(lamp.x, lamp.y, lamp.z), yaw: lamp.yaw,
          colliders: streetLightColliders(LAMP_SHAPES[lamp.style].poleHeight),
        });
      }
      const near = footed.filter(({ position }) => (position.x - atX) ** 2 + (position.z - atZ) ** 2 <= propReachSq);
      const patches = planPropShade(near, streetGroundAt);
      street.heldCarShade = planPropShade(street.heldCars.map((car) => ({
        id: car.id, kind: 'fountain', position: new THREE.Vector3(car.x, car.y, car.z), yaw: -car.yaw, colliders: parkedCarColliders(),
      })), streetGroundAt);
      yield;
      street.footShade = createFootShade(patches, footShadeMaterial, atX, atZ);
      if (street.footShade) target.add(street.footShade.mesh);
    }
    // Last, because it bakes what every stage above placed: the lamps' pools, plus the
    // shelters' tubes and the neon spill where those were built.
    const baked = street.lampLight;
    yield* bakeLampPools();
    if (street.lampLight && street.lampLight !== baked) {
      // The same lights, as things a body can stand in the way of (lightShadows.ts).
      street.lightShadows = createLightShadows(lampShadowSources(street.lamps)
        .concat(signShadowSources(street.boards), trafficSignalShadowSources(street.signals)), silhouettes);
      target.add(street.lightShadows.group);
      street.mastShadows = createMastShadows(planMastShadows(street.signals, lampShadowSources(street.lamps)), streetGroundAt);
      target.add(street.mastShadows.group);
    }
  }

  /** Compiles each of `objects` in a slice of its own: a layer of a few hundred meshes is
   * a few milliseconds of program lookups even when every program already exists. */
  function* warmShadersJob(objects: readonly THREE.Object3D[]): BuildJob {
    for (const object of objects) {
      // Patched before it is warmed, so the program warmed is the one that will draw it.
      revealFade.prepare(object);
    }
    if (!shaderWarmup) return;
    for (const object of objects) {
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
  /**
   * How far from where it is built round a build draws its streets and bridges. Well past
   * what the fog leaves in sight, since the player drives on for a while before the next
   * build is in: roads must already lie where the skyline puts up the next blocks. In
   * proportion to that sight, so Performance's short one does not drape kilometres of road
   * nobody can see; and never past the ground's fine tier, which is what they lie on.
   *
   * `first`: a world built over its own ground, after a load or a teleport. There the roads
   * are waited for, and the farther ones were a third more slices before any showed; a
   * player who sets off has the next build, with those in it, some 100 m on.
   */
  const effectiveRoadDrawReach = (first = false): number => {
    const fogDepth = fogOpaqueDepth(scene.fog as THREE.Fog | THREE.FogExp2 | null);
    if (Number.isFinite(fogDepth)) {
      const wanted = Math.max(effective.skylineDistance * (first ? 1 : ROAD_SIGHT_REACH) + ANCHOR_DRIFT + 200, Math.ceil(fogDepth * ROAD_FOG_SHARE) + ANCHOR_DRIFT);
      const cellSize = options.terrain.elevation === 0 ? undefined : currentData?.elevation?.cellSize;
      return Math.min(groundFineReach(cellSize ?? Infinity), Math.round(wanted));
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

  /**
   * The sidewalks the next street layer will want, laid while nothing else builds: every
   * tile within its reach of where it will be built round, which is ahead of the player
   * the way they have come since the last (streetTarget), nearest first. Laid as the layer
   * lays them and kept on the tile the same way (streetTileSidewalkJob), so when that layer
   * comes it copies them in. It laid each tile it came to: two fifths of a street layer
   * rebuilt while driving were its sidewalks (`pnpm perf:drive`), and with them laid ahead
   * a rebuild takes half the time, so the paving keeps up with the road under it.
   *
   * Not a scheduled job: it only takes what a frame has left once the builds and the
   * skyline have had theirs, and any of them starting takes the next frame back.
   */
  /** Set by the job when it is waiting on the workers, so the pump gives the frame back
   * rather than spinning its leftover time. */
  let sidewalksWaiting = false;
  let sidewalksAhead: { context: StreetContext; x: number; z: number; job: Generator<void, void, void> | null } | null = null;

  function* sidewalksAheadJob(context: StreetContext, tiles: readonly SurfaceTile[]): Generator<void, void, void> {
    const relief = context.terrainIndex();
    const ground = sidewalkGroundOn(relief);
    const drape = relief.elevation ? { sampler: relief.elevation, within: context.fineBounds } : undefined;
    // The tiles' sidewalks are planned (Clipper) in the surface workers while the pieces
    // before them are laid here; a tile the workers have not answered is waited for a
    // frame at a time, and one they gave up on is planned here as it always was.
    const wanted: Array<{ tile: SurfaceTile; at: number }> = [];
    const inputs: NonNullable<ReturnType<typeof tileSidewalkInputs>>[] = [];
    for (const tile of tiles) {
      const input = tileSidewalkInputs(tile);
      if (!input) continue;
      wanted.push({ tile, at: inputs.length });
      inputs.push(input);
    }
    const request = inputs.length >= SIDEWALK_OFFLOAD_MIN_TILES && !scheduler.isFlushing()
      ? surfacePlanClient.sidewalks(inputs)
      : null;
    const at = new Map(wanted.map((entry) => [entry.tile, entry.at]));
    try {
      for (const tile of tiles) {
        const index = at.get(tile);
        if (request && index !== undefined) {
          while (!request.done(index)) {
            sidewalksWaiting = true;
            yield;
          }
          const planned = request.take(index);
          if (planned) adoptTileSidewalk(tile, planned);
        }
        const piece = yield* streetTileSidewalkJob(context, tile, ground, relief);
        if (!piece) continue;
        yield* laySidewalkPieceJob(piece, drape);
        indexSidewalkPiece(piece);
        yield;
      }
    } finally {
      request?.cancel();
    }
  }

  /** Lays sidewalks ahead until `deadline`, if there are any left to lay. */
  const pumpSidewalksAhead = (deadline: number) => {
    const context = streetContext;
    if (!context?.surfacePlan || !options.roads || performance.now() >= deadline) return;
    const reach = effective.buildingDistance;
    if (!sidewalksAhead || sidewalksAhead.context !== context
      || Math.hypot(anchorX - sidewalksAhead.x, anchorZ - sidewalksAhead.z) > reach * SIDEWALKS_AHEAD_REPLAN) {
      sidewalksAhead?.job?.return();
      // Where the layer after this one goes up, as far ahead as it can: no way to tell
      // which way someone standing still goes on, so round them, as far as they can go
      // before the next one is asked for.
      const dx = streetFrom ? anchorX - streetFrom.x : 0;
      const dz = streetFrom ? anchorZ - streetFrom.z : 0;
      const moved = Math.hypot(dx, dz);
      const heading = moved > 1;
      const lead = heading ? (reach * STREET_MAX_LEAD_FRACTION) / moved : 0;
      const aheadX = anchorX + dx * lead;
      const aheadZ = anchorZ + dz * lead;
      const within = heading ? reach : reach * (1 + STREET_REBUILD_FRACTION);
      const tiles = context.surfacePlan.tiles
        .filter((tile) => boxDistanceSq(tile.box, aheadX, aheadZ) <= within * within)
        .sort((a, b) => boxDistanceSq(a.box, anchorX, anchorZ) - boxDistanceSq(b.box, anchorX, anchorZ));
      sidewalksAhead = { context, x: anchorX, z: anchorZ, job: tiles.length ? sidewalksAheadJob(context, tiles) : null };
    }
    const job = sidewalksAhead.job;
    if (!job) return;
    while (performance.now() < deadline) {
      if (job.next().done) {
        sidewalksAhead.job = null;
        return;
      }
      if (sidewalksWaiting) {
        sidewalksWaiting = false;
        return;
      }
    }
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
   * A streamed world goes in roads first: the ground, roads and water are swapped in under
   * the buildings and the street layer on screen, which stay up until the new world's own
   * replace them, built next in the same job, the buildings and then the street. Built
   * first and swapped in with the rest, they held every streamed world's roads back by half
   * its build; while driving fast, by a few hundred metres. A first world, or one after a teleport, has no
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
   * meshes are shown each frame: listed, uploaded, not drawn. Those out of the camera's view
   * are listed too, or the first turn of the head sent all of what lay behind in one frame.
   *
   * A row of instances is counted as none instead of emptying its geometry, which the rows on
   * screen may share: the lamps of the layer this one replaces would go out while it uploads.
   * What else shares with the screen is up already.
   *
   * Only while frames are being drawn: under the loading curtain, in Node and in the
   * tests none are, and after UPLOAD_PATIENCE pumps without one it stops waiting.
   */
  function* uploadStagedJob(target: THREE.Object3D): Generator<void, void, void> {
    const meshes: Array<THREE.Mesh | THREE.Line | THREE.Points> = [];
    const onScreen = new Set<THREE.BufferGeometry>();
    scene.traverse((object) => {
      if ((object as THREE.Mesh).geometry) onScreen.add((object as THREE.Mesh).geometry);
    });
    target.traverseVisible((object) => {
      if ((object as THREE.Mesh).isMesh || (object as THREE.Line).isLine || (object as THREE.Points).isPoints) {
        const mesh = object as THREE.Mesh;
        if ((mesh as Partial<THREE.InstancedMesh>).isInstancedMesh || !onScreen.has(mesh.geometry)) meshes.push(mesh);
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
    const counts = new Map<THREE.InstancedMesh, number>();
    const culled = new Set(meshes.filter((mesh) => mesh.frustumCulled));
    for (const mesh of meshes) {
      mesh.visible = false;
      mesh.frustumCulled = false;
      if ((mesh as Partial<THREE.InstancedMesh>).isInstancedMesh) {
        counts.set(mesh as THREE.InstancedMesh, (mesh as THREE.InstancedMesh).count);
        (mesh as THREE.InstancedMesh).count = 0;
      } else if (!ranges.has(mesh.geometry)) {
        ranges.set(mesh.geometry, mesh.geometry.drawRange.count);
        mesh.geometry.drawRange.count = 0;
      }
    }
    scene.add(target);
    try {
      for (const batch of batches) {
        for (const mesh of batch) {
          // Measured now as well, or the frame it goes in measures all of them. A row by its
          // full count: anything that had asked meanwhile was told it is empty.
          const count = counts.get(mesh as THREE.InstancedMesh);
          if (count !== undefined) {
            (mesh as THREE.InstancedMesh).count = count;
            (mesh as THREE.InstancedMesh).computeBoundingSphere();
            (mesh as THREE.InstancedMesh).count = 0;
          } else if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
          mesh.visible = true;
        }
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
      for (const mesh of culled) mesh.frustumCulled = true;
      for (const [mesh, count] of counts) mesh.count = count;
      for (const [geometry, count] of ranges) geometry.drawRange.count = count;
    }
  }

  /**
   * Runs a streamed world's surfaces, and sees to it that the street layer on screen keeps up
   * with the player meanwhile: due one (STREET_REBUILD_FRACTION_BUSY), it is built between two of
   * their slices, on the world still on screen. The surfaces are most of a world and take
   * seconds of driving, and the layer waited for all of them: through town at 30 m/s the
   * player was past the last pavement and lamp in a fifth of the frames (`pnpm perf:drive`).
   *
   * Only while the surfaces build, when nothing of the new world is on its way to the scene.
   */
  function* streetKeptUpJob<T>(surfaces: Generator<void, T, void>, farTrees: () => StreetContext['farTreeCells'] | null): Generator<void, T, void> {
    try {
      for (;;) {
        const step = surfaces.next();
        if (step.done) return step.value;
        yield;
        const context = streetContext;
        if (scheduler.isFlushing() || !context || !streetFrom || !streetLayerUp()) continue;
        if (!(Math.hypot(anchorX - streetFrom.x, anchorZ - streetFrom.z) > effective.buildingDistance * STREET_REBUILD_FRACTION_BUSY)) continue;
        const { at, from } = streetTarget();
        // Past the streets of the world on screen there is nothing to lay a pavement along.
        if (Math.hypot(at.x - context.surfaceCenter.x, at.z - context.surfaceCenter.z) > context.surfaceReach) continue;
        // The new world's far trees are up already (treesIn), and stay.
        yield* rebuildStreetJob({ ...context, farTreeCells: farTrees() ?? context.farTreeCells }, at, from, context);
      }
    } finally {
      surfaces.return(undefined as never);
    }
  }

  function* rebuildAllJob(data: WorldData, streamed: boolean, preview: boolean): BuildJob {
    const stagingTarget = new THREE.Group();
    markStaticShadowCaster(stagingTarget);
    const staging: SurfaceBuild = {
      target: stagingTarget,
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
      streetFooting: null,
      railways: [],
    };
    staging.target.name = `world:${data.source}`;
    // Asserted, not annotated: they are set in the layer jobs below, which the compiler does
    // not follow, and it would take each for null ever after.
    let renderer = null as TerminalVelocityFacadeRenderer | null;
    let buildingsLayer = null as THREE.Group | null;
    let street = null as StreetBuild | null;
    /** The street layer's build, while it stands at its kerbs and lamps (roadsIn). */
    let streetJob = null as BuildJob | null;
    /** What of it is on screen by then. */
    const kerbs = new THREE.Group();
    /** Whether the ground and roads go in by themselves, under the buildings and the street
     * layer on screen, with this world's own built after them. */
    let roadsFirst = false;
    let committed = false;
    /** The world on screen, while a previewed build stands in for it. */
    let outOfSight: THREE.Object3D | null = null;
    const version = effectiveVersion;
    if (preview && !streamed) {
      staging.groundIn = function* () {
        // Compiled and uploaded before it is drawn: otherwise the first frame of the preview
        // is every ground/road program's compile and all of the surfaces' buffers at once,
        // which under software rendering is seconds of a frozen loading screen.
        revealFade.prepare(staging.target);
        yield* warmShadersJob([...staging.target.children]);
        yield* uploadStagedJob(staging.target);
        for (const object of staging.anchored) object.position.set(anchorX, object.position.y, anchorZ);
        if (root.parent) {
          outOfSight = root;
          root.removeFromParent();
        }
        scene.add(staging.target);
        revealFade.reveal(staging.target);
        previewStaging = staging;
        refreshSceneLighting();
        note('build', () => `ground in after ${scheduler.stepsRun()} slices: the rest fills in over it`);
      };
      const held = new THREE.Group();
      staging.held = held;
      staging.surfacesIn = function* (what = 'surfaces') {
        const layers = [...held.children];
        revealFade.prepare(held);
        yield* warmShadersJob(layers);
        yield* uploadStagedJob(held);
        for (const layer of layers) staging.target.add(layer);
        // The roads are the first of them, and what the buildings wait for (waitsForRoads).
        if (roadsAwaited) {
          roadsAwaited = false;
          skylinePlanned = false;
        }
        revealFade.reveal(staging.target);
        refreshSceneLighting();
        note('build', () => `${what} in after ${scheduler.stepsRun()} slices`);
      };
      // The pavements and the lamps with the roads they line, rather than last of all: they
      // waited for the landuse, the water and every house near the player, over half of what
      // is left of a load in town once its roads are in. The same street layer, built as far
      // as its lamps and gone on with in its turn.
      staging.roadsIn = function* (context) {
        if (streetShownNear()) return;
        const { at, from } = streetTarget();
        street = createStreetBuild(at, from, options.streetFurniture ? data.objects.length : 0);
        street.kerbsFirst = true;
        streetJob = buildStreetInto(street, context);
        while (!street.kerbsLaid && !streetJob.next().done) yield;
        if (street.target.children.length) kerbs.add(...street.target.children);
        yield* stageLayer(kerbs, [...kerbs.children]);
        showKerbs(street);
        note('build', () => `pavements and lamps in after ${scheduler.stepsRun()} slices`);
      };
    }
    /** Compiles a built layer and puts it in the staged world: into the scene with it, once
     * it is one filling in over its ground. */
    const stageLayer = function* (layer: THREE.Object3D, objects: readonly THREE.Object3D[]): BuildJob {
      revealFade.prepare(layer);
      yield* warmShadersJob(objects);
      if (previewStaging !== staging) {
        staging.target.add(layer);
        return;
      }
      yield* uploadStagedJob(layer);
      staging.target.add(layer);
      revealFade.reveal(layer);
      refreshSceneLighting();
    };
    // The woods go in as they are planted rather than last, behind every road, house, pavement
    // and lamp: a wood was a bare hill until then.
    let farTreesIn: StreetContext['farTreeCells'] | null = null;
    staging.treesIn = (far, trees) => {
      farTreesIn = far;
      const player = { x: anchorX, z: anchorZ };
      if (previewStaging === staging && !streetShownNear()) {
        // Those near the player in full too. The street layer thins them for its lamps and
        // benches once it is built, and only the cells that changes are drawn again.
        const reachSq = propReachRound(player) ** 2;
        const near = groupIntoCells(trees, signTree);
        for (const [key, cell] of near) if (propCellDistanceSq(cell.cx, cell.cz, anchorX, anchorZ) > reachSq) near.delete(key);
        treeCells.retarget(near, anchorX, anchorZ, player);
        cellsComing ||= treeCells.pending() > 0;
      }
      farTreeCells.retarget(far, anchorX, anchorZ, player);
      note('build', () => `trees queued after ${scheduler.stepsRun()} slices: ${trees.length} in ${farTreeCells.pending()} far cells`);
    };
    try {
      // Before the surfaces, and the seconds they take: this snapshot's colliders are
      // already live, so the cells it brings in get their buildings on screen now rather
      // than when the full build commits.
      // A world going in over its own ground has its roads to show first (waitsForRoads).
      if (!preview || streamed) yield* coverSkylineFor(data, computeNearTier());
      const surfaces = buildSurfacesInto(staging, data);
      const context = yield* (streamed ? streetKeptUpJob(surfaces, () => farTreesIn) : surfaces);
      // Asked now, not when the job began: the player has been moving the whole time the
      // surfaces took.
      // A streamed world goes in under whatever street layer is up, near or not: at speed
      // the one on screen is always behind the player, and building the new one first held
      // each world back by one to six seconds (4.2-9.5 s builds against 2.5-3.3 s, at
      // 150 m/s into the city, `pnpm perf:stream`), with the player past the end of the
      // last one's roads meanwhile. The lamps and pavements follow it in the same job.
      const keepStreet = !streetJob && (streetShownNear() || (streamed && streetLayerUp()));
      // And under the buildings on screen, for the same reason: they stand where they stood,
      // and drawing them again held the new roads back by a third of the build.
      roadsFirst = streamed && keepStreet && root.children.some((child) => child.name === BUILDINGS_LAYER);
      const near = roadsFirst ? null : computeNearTier();
      yield* warmShadersJob(previewStaging === staging ? [] : staging.target.children);
      const buildingsIn = function* (): BuildJob {
        if (!near) return;
        const layer = new THREE.Group();
        layer.name = BUILDINGS_LAYER;
        buildingsLayer = layer;
        renderer = createBuildingsRenderer(layer, near.x, near.z);
        // Lettered round the signs of the street layer it goes in with; under a kept one, the
        // one built next marks the layer for a rebuild if its signs differ near enough to
        // matter (rebuildStreetJob).
        yield* buildBuildingsInto(layer, renderer, near.buildings, street?.signBoards ?? signBoards, staging.roadElevationProfiles, {
          x: near.x,
          z: near.z,
          radius: near.radius,
        });
        yield* stageLayer(layer, [layer]);
        yield* ensureSkylineFor(data, near);
        yield* ensureBuildingShadowsFor(data, near);
        staging.builtCounts.buildings = options.buildings || options.facades ? near.buildings.length : 0;
      };
      const streetIn = function* (): BuildJob {
        if (keepStreet) return;
        if (!street || !streetJob) {
          const { at, from } = streetTarget();
          street = createStreetBuild(at, from, options.streetFurniture ? data.objects.length : 0);
          streetJob = buildStreetInto(street, context);
        }
        yield* streetJob;
        yield* stageLayer(street.target, [...street.target.children]);
        // Up already, and a part of the layer from here on, which goes with all of it.
        if (kerbs.children.length) street.target.add(...kerbs.children);
        kerbs.removeFromParent();
      };
      // The houses, then what stands on the pavement in front of them; unless the shops have
      // neon, whose signs the shop bands are lettered round.
      if (features.neonSigns) {
        yield* streetIn();
        yield* buildingsIn();
      } else {
        yield* buildingsIn();
        yield* streetIn();
      }
      // Compiled with the first build that has it on, which the switch turning it on
      // starts, rather than on the frame it is first drawn.
      if (effective.grassBlades && !grassWarmed) yield* warmShadersJob([grass.mesh]);
      if (previewStaging !== staging) yield* uploadStagedJob(staging.target);

      let kept: THREE.Object3D[] = [];
      if (street) disposeRoot();
      else kept = disposeRootKeeping(roadsFirst);
      root = staging.target;
      for (const layer of kept) root.add(layer);
      if (renderer) facadeRenderer = renderer;
      roadMaterials = staging.roadMaterials;
      waterMaterials = staging.waterMaterials;
      bridgeColliders = staging.bridgeColliders;
      stairs = staging.stairs;
      streetFooting = staging.streetFooting;
      fogCulled = staging.fogCulled;
      builtCounts = {
        ...staging.builtCounts,
        buildings: roadsFirst ? builtCounts.buildings : staging.builtCounts.buildings,
        objects: builtCounts.objects,
      };
      roadElevationProfiles = staging.roadElevationProfiles;
      tunnelPlan = staging.tunnelPlan;
      tunnelMouths = tunnelPlan ? tunnelMouthsOf(tunnelPlan) : [];
      tunnelFootprints = staging.tunnelFootprints;
      railways = staging.railways;
      if (street) adoptStreet(street);
      streetContext = context;
      grass.setGround(context.grassGround);
      if (!grass.mesh.parent) scene.add(grass.mesh);
      if (effective.grassBlades && shaderWarmup) grassWarmed = true;
      note('build', () => `full rebuild swapped in: ${jobTiming()}; ${builtCounts.roads} roads, `
        + `${builtCounts.parks} parks, ${builtCounts.water} water, `
        + (roadsFirst ? 'the buildings on screen stay up until its own are built; ' : `${builtCounts.buildings} buildings near; `)
        + (street ? `street round ${spot(street.anchor.x, street.anchor.z)}: ${streetSummary(street)}` : 'the street layer on screen stays up until its own is built'));
      groundAnchored.length = 0;
      groundAnchored.push(...staging.anchored);
      // The anchor may have moved several times while this was building — the ground
      // and water fallback planes have to land where the camera is *now*, not where it
      // was when they were created.
      for (const object of groundAnchored) object.position.set(anchorX, object.position.y, anchorZ);
      fixTransforms(root, groundAnchored);
      scene.add(root);
      revealFade.reveal(root);
      previewStaging = null;
      outOfSight = null;
      if (near) {
        lastNearKey = near.key;
        lastDetailAnchorX = near.x;
        lastDetailAnchorZ = near.z;
        nearCells = near.cells;
        nearLodX = near.x;
        nearLodZ = near.z;
        nearLodRadius = near.radius;
        applySkylineVisibility();
      }
      skylinePlanned = false;
      forceRebuild = roadsFirst || version !== effectiveVersion;
      committed = true;
      revision += 1;
      refreshSceneLighting();
      refreshAnimation();
    } finally {
      rebuildingAll = false;
      roadsAwaited = false;
      staging.surfacePlanning?.cancel();
      streetJob?.return();
      if (!committed) {
        note('build', () => `full rebuild abandoned after ${scheduler.stepsRun()} slices`);
        skylinePlanned = false;
        if (previewStaging === staging) {
          previewStaging = null;
          staging.target.removeFromParent();
          if (outOfSight) scene.add(outOfSight);
        }
        renderer?.dispose();
        disposeMeshesIn(staging.target);
        if (staging.held) disposeMeshesIn(staging.held);
        if (street && !street.target.parent) disposeMeshesIn(street.target);
        if (!kerbs.parent) disposeMeshesIn(kerbs);
        if (buildingsLayer && !buildingsLayer.parent) disposeMeshesIn(buildingsLayer);
        street?.lampLight?.texture.dispose();
      }
    }
    if (street || !streetContext) return;
    // What stood on the old world, built again on the new one: the buildings, then the
    // street layer round where the player has got to. `pendingStreet` from here on, so the
    // checks in between leave this job to it rather than starting on either themselves.
    pendingStreet = true;
    try {
      // Hand the frame back once after swapping in the new world so the next pump can
      // fill any missing skyline cells round the player first.
      yield;
      const buildingsAgain = function* (): BuildJob {
        const near = computeNearTier();
        pendingNearKey = near.key;
        pendingNearCells = near.cells;
        // Taken up by this job (see updateVisibleBuildings).
        forceRebuild = false;
        yield* rebuildBuildingsJob(near, true);
      };
      if (roadsFirst) yield* buildingsAgain();
      pendingStreet = true;
      const { at, from } = streetTarget();
      yield* rebuildStreetJob(streetContext, at, from);
      // The buildings went in lettered round the signs of the street layer kept over them; if
      // this one's differ on a building drawn in full, they follow it now, in the same job,
      // rather than leaving a band blank or lettered under a sign until the next check.
      if (forceRebuild) yield* buildingsAgain();
    } finally {
      pendingStreet = false;
    }
  }

  /**
   * Builds the street layer again round `at` and swaps it in for the one on screen, which
   * stays up until then: the same staging discipline as rebuildAllJob, for the street
   * layer alone, against the committed surfaces build it was asked for (`live`, where `context`
   * is not quite that one: streetKeptUpJob).
   */
  function* rebuildStreetJob(context: StreetContext, at: LocalPoint, from: LocalPoint, live = context): BuildJob {
    const street = createStreetBuild(at, from, options.streetFurniture ? context.data.objects.length : 0);
    const firstStep = scheduler.stepsRun();
    let committed = false;
    try {
      yield* buildStreetInto(street, context);
      yield* warmShadersJob([...street.target.children]);
      yield* uploadStagedJob(street.target);
      // A newer snapshot cancels this job when it starts, so this is a guard, not a path.
      if (streetContext !== live) return;
      const boards = signBoards;
      disposeStreetLayer();
      fixTransforms(street.target);
      root.add(street.target);
      revealFade.reveal(street.target);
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
      yield* uploadStagedJob(layer);
      if (currentData) {
        yield* ensureSkylineFor(currentData, near);
        yield* ensureBuildingShadowsFor(currentData, near);
      }
      builtCounts = { ...builtCounts, buildings: options.buildings || options.facades ? visible.length : 0 };
      disposeBuildingsLayer();
      facadeRenderer = renderer;
      fixTransforms(layer);
      root.add(layer);
      revealFade.reveal(layer);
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
    scheduler.start(rebuildAllJob(data, rebuild?.queue === true, rebuild?.preview === true));
    rebuildingAll = true;
    roadsAwaited = rebuild?.preview === true && !rebuild.queue && options.roads;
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
    if (!streetOutgrown && !(moved > effective.buildingDistance * STREET_REBUILD_FRACTION)) return false;
    streetOutgrown = false;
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
      // Another place's questions would only be hashed for nothing.
      if (surfaceBake?.clips && surfaceBake.areaId !== data.areaId) setClipAnswers(null);
      skylinePlanned = false;
      startRebuildAll(data, rebuild, `new ${data.source} snapshot`);
      if (!rebuild?.incremental) {
        flushSkyline();
        flushPropCells();
      }
    },
    pump(budgetMs) {
      const budget = Math.max(0, budgetMs);
      const now = performance.now();
      const deadline = now + budget;
      // The grass first, and a small share: what it works out is the ground under the
      // player's feet, and at a run it is a strip of texels a frame.
      const building = scheduler.isBusy() || queuedData !== null;
      grass.plant(Math.min(building ? GRASS_PLANT_BUSY_MS : GRASS_PLANT_MS, budget));
      // Reserve the scheduler's share up front when a build is active so a forced
      // collider-reach skyline cell cannot overrun the deadline and starve an in-flight
      // buildings or street job down to one slice per frame, while still letting missing
      // skyline cells inside collider reach appear on the very same frame. Behind the first
      // dark curtain (before any ground is in the scene), keep the whole budget on surfaces
      // so the opening world reveals sooner.
      const skylineActive = previewStaging !== null || revision > 0;
      const skylineFraction = pendingStreet ? 0.25 : 0.5;
      let busy = false;
      if (scheduler.isBusy()) {
        const schedulerShare = Math.max(0, deadline - performance.now()) * (skylineActive ? (1 - skylineFraction) : 1);
        busy = scheduler.pump(schedulerShare);
      }
      if (skylineActive) {
        const missingShare = Math.min(MISSING_SKYLINE_BUDGET_MS, Math.max(0, deadline - performance.now()));
        pumpMissingSkyline(performance.now() + missingShare);
        pumpBuildingShadows(performance.now() + Math.min(BUILDING_SHADOW_BUDGET_MS, Math.max(0, deadline - performance.now())));
      }
      // The lamp and tree cells a street layer left queued: at least one a pump, so they
      // come in nearest first within frames of it, whatever else is building.
      pumpPropCells(performance.now() + Math.min(PROP_CELL_BUDGET_MS, Math.max(0, deadline - performance.now())), true);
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
      // Remaining stale or hidden skyline cells build once the scheduler is idle, and the
      // sidewalks ahead in whatever is left after them.
      if (!busy) {
        pumpSkyline(deadline, true);
        // One a pump, once no cell is waiting to be built: each is a copy of up to sixteen.
        if (!missingSkylineQueue.length && !skylineQueue.length) skylineBlocks.settle(skylineBlockCells());
        pumpSidewalksAhead(deadline);
      }
      // The layers a preview has gained this pump came with materials of their own.
      lightPreview();
      if (retired.length) drainRetired(performance.now() + RETIRE_BUDGET_MS);
      return busy;
    },
    isBuilding() {
      return scheduler.isBusy() || queuedData !== null;
    },
    isBuildingLocal() {
      return scheduler.isBusy() && !rebuildingAll;
    },
    previewing: () => previewStaging !== null,
    setParkedCarsHeld(held) {
      parkedCarsHeld = held;
      if (!held) standHeldCars();
    },
    awaitingRoads: () => roadsAwaited,
    streetLayerCoversAnchor: () => streetShownNear(),
    revision: () => revision,
    cellRevision: () => cellRevision,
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
      syncPropLodFade();
      grass.setLook(options);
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
      if (!rebuild?.incremental) {
        flushSkyline();
        flushPropCells();
      }
    },
    setSurfaceBake(bake) {
      surfaceBake = bake;
      setClipAnswers(bake?.clips ?? null);
    },
    surfaceBakeFile() {
      const levels = currentData && landuseLevelsCache.get(currentData);
      const tiles: SurfaceBakeFile['tiles'] = [];
      for (const { key, signature, shapes, sidewalk, drops } of cachedTileShapes(surfaceTileCache)) {
        tiles.push(bakeTile(key, signature, shapes, sidewalk, drops));
      }
      const doorPaving: SurfaceBakeFile['doorPaving'] = lastDoorPaving
        ? { ways: lastDoorPaving.ways, plans: [{ key: lastDoorPaving.key, ways: lastDoorPaving.ways.map((_, index) => index) }] }
        : { ways: [], plans: [] };
      return { tiles, doorPaving, landuse: currentData && levels ? bakeLanduseLevels(currentData, levels) : null };
    },
    setSuppressedBuildings(ids) {
      if (ids.size === suppressedBuildingIds.size) {
        let same = true;
        for (const id of ids) {
          if (!suppressedBuildingIds.has(id)) {
            same = false;
            break;
          }
        }
        if (same) return;
      }
      suppressedBuildingIds = new Set(ids);
      if (currentData) skylineCellsCache.delete(currentData);
      if (queuedData) skylineCellsCache.delete(queuedData);
      skylineEpoch += 1;
      skylinePlanned = false;
      forceRebuild = true;
    },
    setAnchor(x, z) {
      anchorX = x;
      anchorZ = z;
      syncPropLodFade();
      grass.setFocus(x, z);
      for (const object of groundAnchored) object.position.set(x, object.position.y, z);
    },
    setLiveOptions(nextOptions) {
      const before = effective;
      options = { ...nextOptions };
      effective = resolveEffectiveRenderQuality(options, budgetScale);
      grass.setLook(options);
      const sightMoved = effective.skylineDistance !== before.skylineDistance;
      const detailMoved = effective.propDistance !== before.propDistance || effective.buildingDistance !== before.buildingDistance
        || effective.boardDistance !== before.boardDistance;
      if (!sightMoved && !detailMoved) return;
      syncPropLodFade();
      effectiveVersion += 1;
      if (sightMoved) skylinePlanned = false;
      if (detailMoved) forceRebuild = true;
      // Shorter, what is there is only drawn less far.
      if (effective.propDistance > before.propDistance || effective.buildingDistance > before.buildingDistance
        || effective.boardDistance > before.boardDistance) streetOutgrown = true;
    },
    setOnFoot(onFoot) {
      grass.setOnFoot(onFoot);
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
      const detailMoved = Math.hypot(near.x - lastDetailAnchorX, near.z - lastDetailAnchorZ) > NEAR_REBUILD_METERS;
      const pendingMatches = near.key === pendingNearKey
        && Math.hypot(near.x - pendingDetailAnchorX, near.z - pendingDetailAnchorZ) <= NEAR_REBUILD_METERS;
      // With all in sight drawn in full, what comes into range is deep in the haze and can wait
      // for the next build of the layer.
      const cellsMoved = near.key !== lastNearKey && !(nearCells.size && coversSkyline(near.radius));
      if (!forceRebuild && ((!cellsMoved && !detailMoved) || pendingMatches)) return;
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
        flushPropCells();
      }
    },
    updateStreetDetail(rebuild) {
      if (startStreetIfDue() && !rebuild?.incremental) {
        scheduler.flush();
        flushPropCells();
      }
    },
    setSceneLighting(lighting) {
      sceneLighting = lighting;
      setWoodShadeLight(lighting.sunDirection, lighting.cloudCover);
      refreshSceneLighting();
      // Night factor is half of what the neon reads from, so a time-of-day change has to
      // reach the signs immediately rather than waiting for the next animation tick.
      neonSigns?.update(animationTime, lighting.nightFactor);
    },
    setAnimationTime(seconds) {
      animationTime = seconds;
      revealFade.setTime(seconds);
      lampCells.setTime(seconds);
      // The far ones first, which the near ones take over from.
      farTreeCells.setTime(seconds);
      treeCells.setTime(seconds);
      settlePropCells();
      refreshAnimation();
    },
    setShadowCaster(caster) {
      shadowCaster = caster?.contactOnly ? null : caster;
      lightShadows?.setCaster(shadowCaster);
      if (caster?.contactOnly && !contactShadow.group.parent) scene.add(contactShadow.group);
      contactShadow.setCaster(caster?.contactOnly ? caster : null);
    },
    drawShadowOutlines(renderer) {
      lightShadows?.drawOutlines(renderer);
    },
    getProps: () => props,
    getTreeCrowns: () => treeCrowns,
    getStreetLamps: () => streetLamps,
    getTrafficSignals: () => streetSignals,
    getNoSignBoards: () => streetBoards,
    propKnockedOver(propId) {
      if (knockedOver.has(propId)) return;
      knockedOver.add(propId);
      const tree = props.find(({ id, kind }) => kind === 'tree' && id === propId);
      if (tree) felledTrees.set(propId, treeKey(tree.position.x, tree.position.z));
      if (boardIndexById.has(propId)) signsBreaking.set(propId, animationTime);
      applyKnockedOver(propId);
    },
    treeRemoved(x, z) {
      removedTrees.add(treeKey(x, z));
      treesTaken.revision += 1;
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
    groundRiseAt(x, z) {
      // A street layer on its own, before any surfaces: nothing laid to stand on yet.
      if (!streetFooting) return 0;
      const { streets, relief } = streetFooting;
      return streetRise(x, z, streets, groundPaving, relief);
    },
    deckPavementAt: (x, z, maxHeight) => deckPaving?.topAt(x, z, maxHeight) ?? null,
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
      const collect = (object: THREE.Object3D) => {
        if (object.userData[INSPECTION_USER_DATA_KEY]) targets.push(object);
      };
      root.traverse(collect);
      propCellGroup.traverse(collect);
      // Out past the street tier these are the only houses there are.
      skylineGroup.traverse(collect);
      return targets;
    },
    setRenderBudgetScale(scale) {
      const clamped = Math.min(1, Math.max(0.35, scale));
      if (Math.abs(clamped - budgetScale) < 0.001) return;
      budgetScale = clamped;
      effective = resolveEffectiveRenderQuality(options, budgetScale);
      syncPropLodFade();
      effectiveVersion += 1;
      forceRebuild = true;
      note('render', () => `render budget ${clamped.toFixed(2)}: building distance ${effective.buildingDistance} m, `
        + `near ${effective.nearBuildingDistance} m, facade cap ${effective.facadeInstances}, trees ${effective.treeInstances}`);
    },
    propCellsPending() {
      return Boolean(lampCells.pending() || treeCells.pending() || farTreeCells.pending());
    },
    skylinePending() {
      if (skylineNeedsPlan()) planSkyline();
      return missingSkylineQueue.length + skylineQueue.length;
    },
    dispose() {
      if (surfaceBake?.clips) setClipAnswers(null);
      silhouettes.dispose();
      contactShadow.group.removeFromParent();
      for (const child of contactShadow.group.children as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]) {
        child.geometry.dispose();
        child.material.dispose();
      }
      revealFade.dispose();
      queuedData = null;
      knockedOver.clear();
      felledTrees.clear();
      removedTrees.clear();
      signsBreaking.clear();
      scheduler.cancel();
      sidewalksAhead?.job?.return();
      sidewalksAhead = null;
      scene.onBeforeRender = previousBeforeRender;
      scene.onAfterRender = previousAfterRender;
      viewRuns.after();
      fogCulled = [];
      clear();
      drainRetired(Infinity);
      for (const key of [...skylineMeshes.keys()]) disposeSkylineEntry(key);
      skylineGroup.removeFromParent();
      buildingShadowJob = null;
      for (const key of [...buildingShadows.keys()]) disposeBuildingShadow(key);
      buildingShadowGroup.removeFromParent();
      buildingShadowMaterial.dispose();
      skylineBlocks.dispose();
      skylineBlockGroup.removeFromParent();
      lampCells.clear();
      treeCells.clear();
      nearTrees.dispose();
      farTrees.dispose();
      farTreeCells.clear();
      propCellGroup.removeFromParent();
      for (const material of [...skylineMaterials, ...streetMaterials]) material.dispose();
      grass.dispose();
    },
  };
}

/** The bare ground: a thing to point at, and what keeps the inspector from reading a house
 * through the hill in front of it. */
const GROUND_RECORD: WorldInspectionRecord = {
  id: 'ground', category: 'area', title: 'ground', source: 'runtime', properties: { kind: 'ground' },
};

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
