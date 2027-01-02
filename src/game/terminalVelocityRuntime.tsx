/**
 * Owns the Terminal Velocity game's react-three-fiber scene, camera, and car-driving loop.
 * Streams MapLibre live tile data into threeWorld as the camera moves, independent of
 * any physics engine — the car here is simple
 * kinematic integration (velocity/heading), not Rapier.
 *
 * `createTerminalVelocityRuntime` keeps the exact same imperative API it had before this file
 * became R3F-based (App.tsx and its test mock both depend on that): it mounts a
 * private React root (via ReactDOM.createRoot) into `host`, rendering a <Canvas>-based
 * scene tree, and bridges the imperative setSource/setRenderOptions/setCameraMode/
 * setTimeOfDay/teleportTo calls into it. `<Canvas>` creates its
 * WebGL context asynchronously relative to createTerminalVelocityRuntime returning, so those
 * setters always write into a plain mutable `control` object first (read fresh every
 * frame by useFrame, exactly like this file's pre-R3F closure variables) — once the
 * scene is actually ready it replays `control`'s current values, so nothing is lost
 * to the race regardless of call order.
 *
 * The heavy procedural world-building pipeline (threeWorld.ts/facadeRenderer.ts/
 * buildingFacade.ts) stays framework-agnostic — createThreeWorld(scene) still just
 * takes a plain THREE.Scene and self-attaches, unit-tested the same way it always
 * was — WorldScene below only calls it from inside a mount effect and drives it from
 * useFrame, rather than rewriting it as a JSX tree.
 */
import * as THREE from 'three';
import { createRoot, type Root } from 'react-dom/client';
import { addAfterEffect, Canvas, useFrame, useThree } from '@react-three/fiber';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraMode } from '@/game/camera/cameraModes';
import {
  cameraEaseTau, DEFAULT_CAMERA_SETTINGS, fovForAspect, playerLensFov, type CameraSettings,
} from '@/game/camera/cameraSettings';
import { createPlaceTagLayer, type PlaceTagLayer } from './placeTagLayer';
import type { LookTargets } from './lookFor';
import { rankNearbyPlaces } from './nearbyPlaces';
import { accumulateFixedSteps } from './fixedTimestep';
import { createFramePacer } from './framePacer';
import { createGroundSpeed, FAST_WORLD_BUILD_BUDGET_MS, WORLD_BUILD_BUDGET_MS, worldBuildBudgetMs } from './worldBuildBudget';
import { createTransformHistory, presentInterpolated, recordTick, restoreSimulated } from './renderInterpolation';
import { OPENING_RIDE, ROUTE_CORRIDOR_PAD_METERS, START_PLACE, WORLD_DATA_RADIUS } from './config';
import { AT_HOME, ORIGIN_NAME, WORLD_ORIGIN } from './worldOrigin';
import { nextRideCorridorLeg, resolveBusRoute, resolveDriveRoute, type BusRouteResult } from '@/game/vehicles/busCorridor';
import { layDriveLine } from '@/game/vehicles/busDriveLine';
import { nextBlockingSignalStop, type RouteSignalStop } from '@/world/roads/trafficLights';
import { createMapLibreProvider } from '@/world/providers/maplibreProvider';
import { hasMapData } from '@/world/previewWorld';
import { lookupPrecomputedArea } from '@/world/providers/areaManifestCache';
import { markLoadStage } from '@/performance/loadMarks';
import { loadSurfaceBake } from '@/world/providers/surfaceBakeSource';
import { cancelSoon, scheduleSoon } from '@/performance/scheduleSoon';
import { arriveNow, arriveOverFrames, nextFrame } from './snapshotArrival';
import { startPlaceElevation, startSnapshotElevation } from '@/world/providers/snapshotGround';
import { getTileSourceDiagnostics } from '@/world/providers/vectorTileSource';
import { createThreeWorld, type ThreeWorld } from '@/world/threeWorld';
import { regionAt, setWorldRegion } from '@/world/region';
import { createLandmarkLayer, type LandmarkLayer } from '@/world/landmarks/landmarkLayer';
import { CORNER_REACH, fogOpaqueDepth } from '@/world/render/fogCull';
import { createSkyEnvironment, skyEnvironmentHours } from '@/world/render/skyEnvironment';
import { findSuppressedBuildingIds, landmarkColliderBuildings } from '@/world/landmarks/landmarkGeometry';
import { createShadowStandIns } from '@/world/render/shadowPrograms';
import { createShaderWarmup, type ShaderWarmup } from '@/world/render/shaderWarmup';
import {
  buildTerrainIndex,
  buildGroundIndex,
  terrainHeightAtIndexed,
  terrainHeightAtXZIndexed,
} from '@/world/terrain/terrain';
import { localToLngLat, lngLatToLocal } from '@/world/geo';
import { MultiplayerClient, type ChatMessage, type MultiplayerSession, type MultiplayerStatus } from '@/game/multiplayer/multiplayerClient';
import type { ParkedVehicle, PeerState, SeatClaim } from '@/game/multiplayer/protocol';
import { createPeerBodies, type PeerBodies } from '@/game/multiplayer/peerBodies';
import type { IncomingHit } from '@/game/multiplayer/multiplayerClient';
import {
  CRASH, crashOccupantHurt, crashVehicleDamage, createCooldowns, impactShare,
} from '@/game/combat/crashDamage';
import { createWalkerStrikes } from '@/game/combat/walkerStrikes';
import { bodyTilt, driverSeat, trafficVariant, vehicleCapacity } from '@/game/multiplayer/localRide';
import { seatWorldPosition, type LocalSeating, type RideBoard, type RidePose } from '@/game/multiplayer/remoteAvatars';
import { freeSeat, seatPosition, seatStatus } from '@/game/multiplayer/vehicleSeats';
import { RemotePlayersLayer } from '@/game/multiplayer/RemotePlayersLayer';
import type { LngLat, LocalPoint, WorldData, WorldDataCorridor, WorldLabel, WorldRoad, WorldSource } from '@/world/types';
import { roadElevationAtPoint } from '@/world/roads/roadElevationProfile';
import { composeGroundHeight, isUnderTubeRoof } from '@/world/roads/tunnelGround';
import { installTunnelDebugBridge } from '@/game/tunnelDebugBridge';
import { installTrafficDebugBridge } from '@/game/trafficDebugBridge';
import { groundedFeetY, walksOffLedge } from '@/game/player/groundFollow';
import { regroundFeetY } from '@/game/player/reground';
import { createTrainLayer, type TrainLayer } from '@/game/vehicles/trainLayer';
import { createPlaceLayer, type PlaceLayer, type PlaceSpotTarget } from '@/game/places/placeLayer';
import { installPlaceDebugBridge } from '@/game/places/placeDebugBridge';
import type { PlaceMemory, PlaceSave } from '@/game/places/placeSave';
import { alightSpot } from '@/game/vehicles/trainRide';
import { createTrainBodies, TRAIN_BODY_REACH, type TrainBodies } from '@/game/vehicles/trainBodies';
import type { TrainCarPlacement } from '@/game/vehicles/trainTimetable';
import {
  BUS_BRAKE,
  BUS_CREEP_SPEED,
  BUS_STOP_BRAKE,
  RIDE_ARRIVAL_EPSILON,
  advanceRideSpeed,
  buildRideProfile,
  easeRideProfile,
  busStopDistance,
  describeInfeasibility,
  profileSpeedLimit,
  sampleRide,
  stoppingSpeedLimit,
  type RideProfile,
} from '@/game/vehicles/busRouting';
import {
  DEFAULT_RENDER_OPTIONS,
  RENDER_QUALITY,
  fogDensityFor,
  groundGridSpecFor,
  onlyLiveOptionsChanged,
  resolveEffectiveRenderQuality,
  shadowQualityFor,
  type EffectiveRenderQuality,
  type GroundGridSpec,
  budgetedPostPass,
  type AutoQuality,
  type RenderOptions,
} from '@/world/render/renderOptions';
import { ELEVATION_CELL_SIZE, ELEVATION_INNER_TILE_ZOOM, FINE_ELEVATION_CELL_SIZE } from '@/world/terrain/elevation';
import { applyWorldGeneration, DEFAULT_WORLD_GENERATION, sameWorldGeneration, type WorldGeneration } from '@/world/worldGeneration';
import { installLayeredShadowPasses, installStaticShadowCache, staticShadowCacheOf } from '@/world/render/layeredShadowPasses';
import { propPoseRevision } from '@/world/props/propRegistry';
import { configureWorldOutput, createWorldRenderer, WORLD_CAMERA_FAR, WORLD_EXPOSURE, WORLD_SHADOW_MAP_TYPE } from '@/world/render/rendererSetup';
import { createFewLights, FEW_LIGHTS, type FewLights } from '@/world/render/fewLights';
import { MATTE_UNIFORMS } from '@/world/render/matteShading';
import { applyCloudShadow, setCloudShadowTime } from '@/world/render/cloudShadow';
import { applyWetness, setRainClock } from '@/world/render/wetness';
import { createNightLights, type NightLights } from '@/world/render/nightLights';
import { installProgramGate, type ProgramGate } from '@/world/render/programGate';
import { createLinkWatch, createProgramPrimer, type ProgramPrimer } from '@/world/render/programPrimer';
import { createPostPipeline, type PostPipeline } from '@/world/render/postEffects';
import { worldPixelRatio, worldToneMapping } from '@/world/render/retroLook';
import { DEFAULT_TIME_OF_DAY, HOME_SUN_PATH, lightingFrom, sceneLighting, skyState, SUN_DISTANCE, sunPathFor } from '@/world/render/timeOfDay';
import { cloudLight } from '@/world/render/clouds';
import { createSkyDome } from '@/world/render/sky';
import { createSkyFog } from '@/world/render/skyFog';
import { createRain, type Rain } from '@/world/render/rain';
import { dayCharacter, rainbow, weatherAt, weatheredFog, weatheredSky, WEATHERS, type Weather, type WeatherChoice } from '@/world/render/weather';
import { castCrowns } from '@/world/terrain/treeCrowns';
import { installDrawOrder } from '@/world/render/drawOrder';
import { createRenderBudget, type BudgetAim } from '@/world/render/renderBudget';
import {
  captureRendererIdentity,
  createPerformanceCapture,
  type PerformanceCaptureContext,
  type PerformanceCaptureSnapshot,
} from '@/performance/performanceCapture';
import { createDrawProbe, drawTimesReport, type DrawProbe } from '@/performance/drawProbe';
import { createSpeedTest, speedTestReport, type SpeedTestResult } from '@/performance/speedTest';
import { shadowTexelSize, snapShadowTarget } from '@/world/render/shadowSnap';
import { NO_SHADOW_LEAD, resolveShadowFocus, shadowLeadOffset, shadowLeadSector } from '@/world/render/shadowLead';
import { chooseRandomSpawn, isSafeSpawnPoint } from './randomSpawn';
import { loadSpawnedModel, SPAWN_FORWARD_DISTANCE, type SpawnedModel } from './spawnedModel';
import type { RemoteModel } from '@/world/modelLibrary';
import {
  buildWaterIndex,
  emptyWaterIndex,
  waterDepthAtXZ,
  waterSampleAtXZ,
  type WaterIndex,
} from '@/world/terrain/waterIndex';
import {
  CAR_WATER_FULL_SINK_DEPTH,
  carFootprintSamples,
  carIsSinking,
  countSubmergedSamples,
  driveControlEnabled,
  driveVelocityDamping,
  findEjectionPoint,
  initialCarWaterState,
  initialSwimBody,
  shouldEjectOccupant,
  stepCarWaterState,
  stepWaterMovement,
  settleHeight,
  SWIM_ENTER_DEPTH,
  swimBodyY,
  type CarWaterState,
} from '@/game/player/waterSwim';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { INSPECTION_AIM_HEIGHT } from './inspectionAim';
import { createWorldInspector, type InspectionHit, type WorldInspector } from './worldInspector';
import { BUS_DIMENSIONS, BUS_SCALE, laneShift } from '@/game/vehicles/busGeometry';
import { inferDrivingSide } from '@/world/roads/drivingSide';
import { createWorldDataCache } from '@/world/worldDataCache';
import { predictStreamCenter, streamLeadMeters } from '@/world/streamPrediction';
import { metresToRestream, RESTREAM_COVERAGE_SAFE, shouldPreload, shouldRestream } from './streamRestream';
import {
  BUS_DOOR_BACK_Z,
  BUS_DOOR_FRONT_Z,
  BUS_DRIVER_POSITION,
  BUS_FLOOR_Y,
  BUS_FRONT_AXLE_Z,
  BUS_HALF_TRACK,
  BUS_REAR_AXLE_Z,
  BUS_WHEEL_LAYOUT,
  BUS_RIDE_FLOOR_Y,
  BUS_FLOOR_BACK_Z,
  BUS_FLOOR_FRONT_Z,
  BUS_INTERIOR_HALF_WIDTH,
  BUS_MAX_STEER,
  BUS_WHEEL_RADIUS,
  BUS_WHEELBASE,
  BUS_AISLE_HALF_WIDTH,
  BUS_RIDER_RADIUS,
  clampToBusFloor,
  computeRiderWorldPosition,
  busBodyLoaded,
  createBusModel,
  resolveAgainstBusInterior,
  setBusBraking,
  setBusDisplayText,
  setBusDoorOpen,
  setBusStopRequested,
  setBusNextStop,
  setBusNightFactor,
  setBusProximity,
  setBusShown,
  isBusShown,
  setBusSteer,
  setBusWheelRoll,
  setBusWheelTravel,
  type BusModel,
} from '@/game/vehicles/busModel';
import {
  advanceBusLifecycle,
  canRelocateWorld,
  createBusLifecycle,
  isStopRequestedPhase,
  type BusLifecycleState,
} from '@/game/vehicles/busLifecycle';
import {
  beginApproach, planAroundBox, stepApproach, type ApproachWalk, type BoxFootprint,
} from '@/game/player/approachPath';
import {
  easeVehicleMove, enterSequence, exitSequence, rollPace, sampleVehicleMove, type VehicleMoveMotion, type VehicleMoveStep,
} from '@/game/player/vehicleMoves';
import {
  alightSeconds, alightSpeed, alightStepDown, alightWalkProgress, planAlightRoute, sampleAlightRoute,
  type AlightRoute,
} from '@/game/vehicles/alightPath';
import type { StaminaSave } from '@/game/player/staminaSave';
import { climbWalker, noteClimbFace, TOP_OUT_REACH, topsOut, walkerMayClimb } from '@/game/player/walkerClimb';
import { resolveCurrentStreet } from './currentStreet';
import { createAreaTracker } from './currentArea';
import { applyNightGlow, collectNightGlowMaterials } from './nightGlow';
import { CAR_HALF_TRACK, CAR_HALF_WHEELBASE, createCarModel, isCarBraking, setCarLights, setCarShown, type CarModel } from '@/game/vehicles/carModel';
import { createPhysicsWorld, type PhysicsWorld } from '@/physics/world';
import { createPropLayer, type PropLayer } from '@/physics/propLayer';
import { createCrashDebris, type CrashDebris } from './crashDebris';
import { createWheelSpray, type WheelSpray } from './vehicles/wheelSpray';
import { wetRoadGrip } from './vehicles/wetRoad';
import { BOAT_MODELS, type BoatModel } from './vehicles/boatCatalog';
import {
  BOAT_CELL, BOAT_DESPAWN_RADIUS, BOAT_MIN_PLAYER_DISTANCE, BOAT_SPAWN_INTERVAL_MS, BOAT_SPAWN_RADIUS, BOAT_TARGET,
  boatCellKey, boatsInCell, gatherMooringsJob, type BoatMap, type BoatSpot,
} from './vehicles/boatField';
import { shipBerth, SHIP_DESPAWN_RADIUS, SHIP_SPAWN_RADIUS } from './vehicles/shipField';
import { boatFloatsAt, type BoatWorld } from './vehicles/boatMotion';
import { createBoatWake, type BoatWake } from './vehicles/boatWake';
import { createTireTracks, type TireTracks, type TrackGround } from './vehicles/tireTracks';
import { createTrackSurface } from './vehicles/trackSurface';
import type { PropKind } from '@/world/props/propProfiles';
import { createBuildingLayer, type BuildingLayer } from '@/physics/buildingLayer';
import { createBridgeLayer, type BridgeLayer } from '@/physics/bridgeLayer';
import { createPhysicsDebugRenderer, type PhysicsDebugRenderer } from '@/physics/debugRenderer';
import { createBody, updateBodyDerived, type RigidBody } from '@/physics/rigidBody';
import {
  box, collider, sphere,
  CATEGORY_ALL, CATEGORY_BUILDINGS, CATEGORY_BUS, CATEGORY_CAR, CATEGORY_PILL, CATEGORY_PROPS, CATEGORY_TRAINS,
} from '@/physics/types';
import type { RaycastVehicle } from '@/physics/vehicle';
import { resolveCharacterMovement, resolveCharacterCeiling, resolveCharacterSupport } from '@/physics/characterController';
import {
  applyCarControls,
  createCarVehicle,
  syncCarBodyFromGroup,
  syncCarPose,
  syncCarWheels,
} from '@/game/vehicles/carPhysics';
import {
  advanceBusSuspension,
  createBusSuspension,
  wheelTravel,
  type BusSuspensionState,
} from '@/game/vehicles/busSuspension';
import type { TerrainIndex } from '@/world/terrain/terrain';
import type { WorldProp } from '@/world/props/propRegistry';
import { createLampLightRig, enableLampShadows, type LampLightRig } from '@/world/props/lampLightRig';
import { createPersonModel, PERSON_OPACITY } from '@/game/player/personModel';
import { BLOB_BALL, createBallModel, PILL_BALL, type BallModel } from '@/game/player/ballModel';
import {
  ballChangeTime, ballMorphScale, ballPace, ballRollAngle, rollAdvance, stepBallMotion, wantsBall, type BallWorld,
} from '@/game/player/ballMotion';
import {
  collectStaminaItem, createStamina, staminaReading, staminaReadingChanged, stepStamina,
  type StaminaPickup, type StaminaReading, type StaminaState,
} from '@/game/player/stamina';
import { itemCell, itemInReach, placeItemsAround, roofsForItems, type PlacedItem } from '@/game/player/staminaItems';
import { createStaminaItemModel, type StaminaItemModel } from '@/game/player/staminaItemModel';
import { PHONE_DRAW_DISTANCE, PHONE_PICKUP_LOCATION, phoneInReach } from '@/game/quests/phonePickup';
import { createPhonePickupModel } from '@/game/quests/phonePickupModel';
import { GPS_PICKUP_LOCATION } from '@/game/quests/gpsPickup';
import { createGpsPickupModel } from '@/game/quests/gpsPickupModel';
import type { PickupModel } from '@/game/quests/pickupModel';
import { createGpsScreen, type GpsScreen, type GpsSpan } from '@/game/gps/gpsScreen';
import { placeFloatingButton as placeFloatingButtonOnScreen } from '@/game/floatingButtonPlacement';
import { loadBlobModel, type BlobModel } from '@/game/player/blobModel';
import { pointerViewOffset, resolveBlobbyControl, resolveDirectDrag } from '@/game/player/blobControls';
import { loadHorseModel, type HorseModel } from '@/game/vehicles/horseModel';
import { createHaunts } from '@/game/combat/haunts';
import { createWildlife, type Wildlife } from '@/game/wildlife/wildlifeLayer';
import { createHorseHerd, HERD_RANGE, idleClock, watchOf, type HerdTick, type HorseHerd, type LooseHorse } from '@/game/vehicles/horseHerd';
import { createHorseRoam, stepRoam, type HorseRoam } from '@/game/vehicles/horseRoam';
import {
  carryPose, dismountingPose, mirrorPose, MOUNT_STAND, mountingPose, ridingPose, STANDING, type RiderPose,
} from '@/game/player/riderPose';
import { SWING_SECONDS, type WeaponGrips } from '@/game/combat/combatModels';
import {
  createHorseState, canMount as canMountHorse, mount as mountHorse, dismount as dismountHorse,
  moveProgress as horseMoveProgress, release as releaseHorse, stepHorse, GAIT_SPEED_MPS, HORSE_MAX_WADE_DEPTH, type HorseState, type HorseGait,
} from '@/game/vehicles/horseBody';
import {
  CAMP_LOCATION, campLayout, createCampVoices, nearestListener,
  resolveCampPoint, speak, type CampSeat, type CampVoiceState,
} from '@/game/quests/bonfireCamp';
import { createBonfireCamp, type BonfireCampModel } from '@/game/quests/bonfireModel';
import { installBusRiderDebugBridge, type TerminalVelocityBusRiderSnapshot } from '@/game/vehicles/busRiderDebugBridge';
import { isDevModeEnabled } from './devMode';
import { isSystemLogging, logSystem, pushLog, setSystemLogging, type SystemLogCategory } from './gameLogger';
import {
  FOOT_RIG, applyCameraSettings, clampPlacementAboveGround, createBoomOcclusionState,
  resolveBoomOcclusion, resolveCameraPlacement, resolveCameraSubject,
} from '@/game/camera/cameraRig';
import {
  beginOpeningHold, OPENING_HOLD_CAMERA, OPENING_RELEASE_CAMERA, pressDuringOpening, ridingHint, settleOpeningHold, type OpeningHold,
} from '@/game/camera/openingCinematic';
import { isShortcutChord, isTextEntryTarget } from './keyboardCommands';
import { CAMP_ENABLED, CAR_ENABLED, HORSE_ENABLED } from './features';
import { canTalkToDriver, DRIVER_FIRST_HINT_DELAY, DRIVER_FIRST_LINE, drivingHint, waitsAtRouteEnd, type DriverErrand } from '@/game/vehicles/busDriver';
import { BUS_DOOR_BUTTON_ANCHOR, canGetOffAtDoor } from '@/game/vehicles/busExit';
import {
  createOpeningSeat, leaveOpeningSeat, OPENING_STAND_SPOT, openingSeatPose, stepOpeningSeat, takeOpeningSeat,
} from '@/game/vehicles/openingSeat';
import {
  createShadowCasterTracker, recordShadowCasters, shadowCastersMoved,
} from '@/world/render/shadowCasterMotion';
import { beginCameraBlend, blendedFov, stepCameraBlend, type CameraBlend } from '@/game/camera/cameraBlend';
import {
  createCinematicDirectorState, createCinematicShot, directCinematicShot, type CinematicShot,
} from '@/game/camera/cinematicDirector';
import { createOpeningFilm, directOpeningFilm, type FilmInput, type FilmSign } from '@/game/camera/openingFilm';
import { isPointOnAnyRoad } from '@/world/roads/roadClearance';
import { chooseSignPlace, createOpeningSign, type OpeningSign } from '@/game/openingSign';
import {
  applySpeedDolly, applySpeedShake, createSpeedFeel, easeSpeedFovBoost, resolveSpeedFeel,
  SPEED_FOV_WRITE_EPSILON, type SpeedFeelBody,
} from '@/game/camera/speedFeel';
import {
  createFollowCameraPose, createFollowCameraState,
  FOLLOW_ANCHOR_HEIGHT_TAU, orientFollowCamera, stepFollowCamera,
} from '@/game/camera/followCamera';
import {
  createPlayerInputController,
  keyboardToInput,
  type BlobControlScheme,
  type PlayerInputSource,
  type PlayerInputState,
} from '@/game/player/playerInput';
import { BALL, BUS, CAMERA, CAR, CHARACTER, FREECAM, HORSE, MOVEMENT, PERSON_FADE, PLAYER_FORMS, SHADOW, SIMULATION } from './gameplayConfig';
import { isVehicleExitClear } from '@/game/vehicles/gtaVehicleExit';
import { BOXMAN_HEIGHT, BOXMAN_SHADOW_RADIUS, loadBoxmanModel, type BoxmanModel } from '@/game/player/boxmanModel';
import { CHARACTERS, DEFAULT_CHARACTER, type CharacterId } from '@/game/player/characterCatalog';
import {
  createBoxmanAnimator, stepBoxmanAnimator, type BoxmanClip, type BoxmanMotion,
} from '@/game/player/boxmanAnimation';
import { chooseVehicleRemovalExit, chooseVehicleExit, createVehicleInteraction, nearestDriverEntrance, occupantWorldPose, requestVehicleExit, stepVehicleInteraction, vehiclePointVelocity, type VehicleInteraction } from '@/game/vehicles/gtaVehicleInteraction';
import { freecamMove, integrateFreecamLook, seedFreecamLook } from '@/game/freecamFlight';
import {
  applyLookDelta, createLookState, LOOK, recentreLook, steerWalker, type LookState,
} from '@/game/player/lookControls';
import { GTA_VEHICLE_LAYOUT, GTA_VEHICLES, MAX_GTA_VEHICLES, type GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import { instantiateGtaVehicleScene } from '@/game/vehicles/gtaVehicleModel';
import { lightCamperCabin, setCamperCutaway, showOnTelevision } from '@/game/vehicles/rvModel';
import {
  beginClimb, beginStepIn, beginStepOut, cabinAction, cabinRotation, CABIN_DOOR_OUTSIDE, CABIN_DOOR_REACH, onLadder,
  seenCutAway, standingOccupant, beginRearClimb, beginRearDescent, REAR_LADDER_FOOT, REAR_LADDER_REACH, stepCabinScript, walkCabin, type CabinAction, type CabinOccupant, type CabinStation,
} from '@/game/vehicles/rvCabin';
import { liveriesOf } from '@/game/vehicles/carPaint';
import {
  burnFuel, dryControls, fuelReading, pourCan, REFUEL_MAX_SPEED, sameFuelReading, TANKS, type FuelReading,
} from '@/game/vehicles/fuel';
import {
  createBoatVehicle, createGtaVehicle, createTrafficVehicle, gtaVehicleDisplayLabel, gtaVehicleLightSource, gtaVehicleSpeed,
  markGtaVehicleEntered, placeGtaVehicle, stepGtaVehicle, syncGtaVehicle,
  wreckGtaVehicle, type GtaVehicle,
} from '@/game/vehicles/gtaVehicles';
import {
  createVehicleLightRig, trainLeadLightSource, updateGtaVehicleLights,
  type VehicleLightRig, type VehicleLightSource,
} from '@/game/vehicles/vehicleLightRig';
import {
  instantiateTrafficScene, prepareTrafficModel, resolveTrafficCellSpot, STREET_MODELS, trafficCellHasCar, trafficCellKey,
  TRAFFIC_CELL_SIZE, TRAFFIC_DESPAWN_RADIUS, TRAFFIC_MIN_PLAYER_DISTANCE, TRAFFIC_MODELS, TRAFFIC_SPAWN_INTERVAL_MS, TRAFFIC_START_DELAY_MS,
  TRAFFIC_SPAWN_RADIUS, TRAFFIC_TARGET, type TrafficSpot,
} from '@/game/vehicles/trafficVehicles';
import { createCrtVideo, CRT_CLIP_URL, type CrtVideo } from '@/game/crtTelevision/crtTelevisionVideo';
import { createCrtTelevision, type CrtTelevision } from '@/game/crtTelevision/crtTelevision';
import { crtTelevisionSpots, pickCrtSpot } from '@/game/crtTelevision/crtTelevisionPlacement';
import {
  combatReadingChanged, createCombatSystem, MOUNTED_SCOPE_HEIGHT, SCOPE_HEIGHT, type CombatReading, type CombatSystem,
} from '@/game/combat/combatSystem';
import { aimDirection, scopeFov, type WeaponKind } from '@/game/combat/weapons';
import { LOUD_SOUNDS, type CombatSound } from '@/game/audio/combatSounds';
import {
  addAll, countOf, newGameInventory, removeSlot, spend, type Inventory, type ItemStack,
} from '@/game/inventory/inventory';
import { carcassInReach, QUARRY, takeMeat, type Carcass, type Quarry } from '@/game/hunting/quarry';
import { make, recipeById, type RecipeId } from '@/game/inventory/recipes';
import { moveStack, newRvStore } from '@/game/inventory/rvStore';
import { AMMO_ITEM, isItemId, ITEMS, WEAPON_ITEM } from '@/game/inventory/items';
import { installCombatDebugBridge } from '@/game/combat/combatDebugBridge';
import { bodyHeading, type GtaVehicleControls } from '@/game/vehicles/gtaFlight';
import {
  autoDriveDestination, autoDriveHorseInput, createAutoDrive, hasAutoDriveOverride, rerouteAutoDrive, stepAutoDrive,
  type AutoDriveState, type AutopilotPose,
} from '@/game/vehicles/autoDrive';
import { createAutoDriveRerouter } from '@/game/vehicles/autoDriveReroute';
import { senseForAutoDrive } from '@/game/vehicles/autoDriveSensor';
import type { TransformHistory } from './renderInterpolation';
import { wrapAngle } from '@/world/angle';

export interface RuntimeStatus {
  source: WorldSource;
  phase: 'loading' | 'ready' | 'error';
  mode: 'initial' | 'streaming';
  progress: number;
  message: string;
  retryable: boolean;
  /** A load nobody plays in yet whose ground is already in the scene, with the rest of the
   * world filling in over it (ThreeWorld.previewing): what is over the canvas can let it
   * show through. Never set once the load is `ready`. */
  groundShown?: boolean;
}

export interface RuntimeWeather { choice: WeatherChoice; seed: number; day: number }

export interface TerminalVelocityRuntime {
  setSource(source: WorldSource): void;
  setRenderOptions(options: RenderOptions): void;
  setCameraMode(mode: CameraMode): void;
  /** The player's camera framing/feel dials — see cameraSettings.ts. Applied on the next
   * frame; nothing here rebuilds, so this is safe to call from a slider drag. */
  setCameraSettings(settings: CameraSettings): void;
  setTimeOfDay(hours: number): void;
  /** Which weather, and whose: the session's seed and the days it has run (weather.ts). Fair
   * until told. */
  setWeather(weather: RuntimeWeather): void;
  /** Explicit debug capture seam. It is inert unless started by a caller. */
  startPerformanceCapture(): void;
  snapshotPerformanceCapture(): PerformanceCaptureSnapshot | null;
  stopPerformanceCapture(): PerformanceCaptureSnapshot | null;
  /** Records a minute of play, or as many seconds as asked for, on the player's own device
   * (performance/speedTest.ts). */
  startSpeedTest(seconds?: number): void;
  /** Seconds still to record; 0 while the picture's parts are timed after that, and null
   * once there is a report to finish, or no test. */
  speedTestLeft(): number | null;
  /** Ends the test and hands over its report; null while there is none. */
  finishSpeedTest(): string | null;
  /** Whether the place the player is in stands whole: nothing asked for by a teleport or a
   * first load is still to come. */
  isWorldSettled(): boolean;
  /** Whether the player is seated in a spawned vehicle and can drive it off. */
  isAtWheel(): boolean;
  getSpeed(): number;
  /** Where the player currently is, as lng/lat. Pulled rather than pushed — the
   * only consumer is the bus planner, which needs it once when the overlay opens,
   * so a per-frame callback would be all cost and no benefit. Before the first
   * frame runs this is WORLD_ORIGIN, which is also where the world starts. */
  getPlayerLngLat(): LngLat;
  /** Which way the player, or what they are in, faces: radians, (sin h, cos h). */
  getPlayerHeading(): number;
  /** Whether the player was moved: false while a bus ride still holds them, or before
   * the scene exists. A vehicle taken along keeps its heading unless given one. */
  teleportTo(lng: number, lat: number, vehicleHeading?: number): boolean;
  spawnRandomPlace(): boolean;
  /** Can silently do nothing: the scene is created a microtask after
   * createTerminalVelocityRuntime returns (see this file's top comment), so a confirm that beats
   * scene readiness has nothing to start on, and an empty path is rejected outright.
   * Neither case is a problem for callers, because a ride that does not begin
   * announces no onMode/onCameraMode and so leaves the HUD exactly as it was. */
  startBusRide(path: LocalPoint[], signalStops?: RouteSignalStop[]): void;
  /** Requests the stop rather than performing it: the bus brakes over its own
   * stopping distance and only then sets the player down on foot, so pressing B at
   * speed does not teleport a moving vehicle to a halt. */
  stopBusRide(): void;
  /** Engages autopilot on the vehicle the player is currently driving or flying (car,
   * horse, or any spawned vehicle including helicopter and airplane). Returns false if
   * not in a controllable vehicle, before scene readiness, or with fewer than two points. */
  startAutoDrive(path: LocalPoint[], signalStops?: RouteSignalStop[]): boolean;
  /** Disengages autopilot immediately, returning manual control. No-op when inactive. */
  stopAutoDrive(): void;
  /** The start screen's way off the opening bus without riding it: the bus is retired on
   * the spot and the player stands on the kerb beside where it was, on foot, with the
   * camera on chase. False, changing nothing, unless the opening film is still holding. */
  leaveOpeningRide(): boolean;
  /** NEW GAME: boards the opening ride, and with it the film, in the world that is loaded, or
   * as soon as the first one is. False, changing nothing, once the opening has run or been
   * asked for. */
  startOpeningRide(): boolean;
  /** NEW GAME over a save: the stamina, the items, the places and the inventory as a new game
   * has them, in the world as it stands. */
  resetProgress(): void;
  /** Parks one of gta11's vehicles and puts the player straight into its driver's door,
   * as if they had walked up and pressed E. False if it could not be parked or entered. */
  boardNewVehicle(kind: GtaVehicleKind): Promise<boolean>;
  /** On foot next to the car, gets in; in the car, gets out; aboard a bus at the head
   * of the aisle, starts talking to the driver (onDriverDialogue). A no-op otherwise
   * (including on foot out of range) — the runtime owns the proximity test, so
   * App.tsx never has to know where anything is. */
  toggleVehicle(): void;
  /** Ends the conversation with the driver, announcing it through onDriverDialogue. The
   * runtime ends it by itself when the bus stops driving. A no-op when none is open. */
  closeDriverDialogue(): void;
  /** The driver has said where to go, which is what the opening ride lets the rider off
   * for (busDriver.ts's DriverErrand). A no-op on any other ride. */
  hearDriverErrand(): void;
  /** Parks a car within reach of the player and returns whether one is now there. The
   * world opens with no car on the road, so this is how one first appears; called again
   * later it recalls the same car rather than adding a second. False means the request
   * was refused rather than deferred — mid bus ride, already driving, or before the
   * scene exists. */
  spawnCar(): boolean;
  /**
   * Loads a GLB from the model library and stands it on the ground in front of the
   * player, facing them. Resolves to the model that was spawned, or rejects if the fetch
   * or the parse failed — a 404 from a stale catalogue entry is the expected case, and the
   * caller is expected to show it rather than swallow it.
   *
   * Spawned models are decoration: no collision frame, and a world rebuild does not remove
   * them. See spawnedModel.ts.
   */
  spawnModel(model: RemoteModel): Promise<RemoteModel>;
  /** Removes every model spawned this session, and returns how many went. */
  clearSpawnedModels(): number;
  /**
   * Tips the most recently spawned model a quarter turn about X and re-fits it, for the
   * GLBs in the library that were authored Z-up and therefore spawn on their end. Returns
   * the model that moved, or null when nothing has been spawned.
   */
  tipLastSpawnedModel(): RemoteModel | null;
  /**
   * Loads one of gta11's vehicles, or with kind 'traffic' the library model at
   * `modelIndex` in TRAFFIC_MODELS, and parks it in front of the player, ready to get into
   * with E. Resolves to whether one was parked: false mid bus ride, before the scene
   * exists, or if the GLB failed to load. Several can stand at once, up to
   * MAX_GTA_VEHICLES; past that the oldest one nobody is in goes.
   */
  spawnVehicle(kind: GtaVehicleKind, modelIndex?: number): Promise<boolean>;
  /** Brings the horse to stand beside the player, loading it the first time: there is one,
   * recalled rather than duplicated. False mid bus or train ride, or already mounted. */
  summonHorse(): Promise<boolean>;
  /** Removes every spawned vehicle, putting the player out of theirs first, and returns
   * how many went. */
  clearVehicles(): number;
  /** A look drag, in pixels: the mouse over the view or the touch look pad. It swings the
   * view off the body's heading and comes back behind it a moment after the drag stops;
   * on foot, walking forward turns the walker toward the view (lookControls.ts). */
  addLookDelta(dx: number, dy: number): void;
  /** Swaps between 'foot' and 'blob' at the same spot, facing the same way. A no-op in
   * any other mode, and a no-op if the blob's GLB has not finished loading yet — see
   * blobModel.ts. */
  toggleBlobForm(): void;
  /** Blob mode's click-to-move: held while a pointer is down over the view, cleared on
   * release. Ignored in every other mode — the runtime does not have to be told which
   * mode is active before calling this, same as the other input setters. */
  setBlobPointer(clientX: number, clientY: number): void;
  releaseBlobPointer(): void;
  /** Swaps which input scheme drives the blob (see playerInput.ts's BlobControlScheme).
   * Takes effect on the next tick; harmless to call in any mode, including outside
   * 'blob' — it only ever affects the blob movement block. */
  setBlobControlScheme(scheme: BlobControlScheme): void;
  /** Which body the walker wears (characterCatalog.ts). The current one stays on until the
   * new one has loaded, and the stride carries on across the swap. */
  setCharacter(id: CharacterId): void;
  /** The phone's torch: one spotlight that follows the camera. Off by default and off
   * whenever the phone is shut, so it costs nothing until it is asked for. */
  setFlashlight(on: boolean): void;
  /** The ENTER button App draws for the runtime to float over a car or horse in reach.
   * Placed straight onto the element every frame rather than through React state: a
   * per-frame setState would put the whole HUD in the render loop. Null detaches it. */
  setEnterButton(element: HTMLElement | null): void;
  /** The GET OFF button App draws for the runtime to float on the bus door while the rider
   * stands near it (busExit.ts). Placed like the ENTER button; null detaches it. */
  setExitBusButton(element: HTMLElement | null): void;
  /** The TALK button App draws for the runtime to float over the bus driver while the
   * rider stands close enough to talk (busDriver.ts). Placed like the ENTER button; its
   * press is E's (toggleVehicle). Null detaches it. */
  setTalkButton(element: HTMLElement | null): void;
  /** The HUD's empty place tags (HudPlaceTags), filled and kept over their places while
   * the element is not `hidden`. */
  setPlaceTags(element: HTMLElement | null): void;
  /** The places being looked for, which the tags name and lead to instead of the ordinary
   * nearby ones; null to go back to those. */
  setLookFor(targets: LookTargets | null): void;
  /** Whether the phone lies on Sergels torg to be picked up: true until the player has it.
   * App owns that, as a saved story flag; the runtime only draws it and reports the reach. */
  setPhonePickupAvailable(available: boolean): void;
  /** Whether the GPS still lies at Kaknästornet (gpsPickup.ts). */
  setGpsPickupAvailable(available: boolean): void;
  /** The HUD's GPS (HudGps), which the runtime draws and writes; null detaches it. */
  setGps(element: HTMLElement | null): void;
  /** The way it shows along the streets, in local metres; null for none. */
  setGpsRoute(path: readonly LocalPoint[] | null): void;
  setGpsSpan(span: GpsSpan): void;
  setInspectorEnabled(enabled: boolean): void;
  /** Where the inspector reads: under this point of the page, or at INSPECTION_AIM_HEIGHT
   * until a pointer has been over it (a touch screen's never is). */
  setInspectorPointer(clientX: number, clientY: number): void;
  /** A click or tap on the view: the inspector's reading stays on what is there, or lets go
   * of it when that is what it was held on. */
  holdInspection(clientX: number, clientY: number): void;
  /** Lets the reading follow the view again. */
  releaseInspection(): void;
  retryWorldLoad(): void;
  setInputSourceState(source: PlayerInputSource, state: Partial<PlayerInputState>): void;
  releaseInputSource(source: PlayerInputSource): void;
  setInputPaused(paused: boolean): void;
  /** Whether the title is up: the view behind it stands still at the start, in chase whatever
   * camera the player saved, until the title is left. */
  setTitleShown(shown: boolean): void;
  /** The developer's verbose system log (gameLogger.ts): what is fetched, built, compiled
   * and swapped in, and what the player is doing. Off by default, and nothing is formatted
   * while it is. */
  setSystemLog(on: boolean): void;
  /** Joins a multiplayer room over Apinator, leaving any room already in;
   * null leaves. Progress and who else is there come back through onMultiplayer. */
  setMultiplayer(session: MultiplayerSession | null): void;
  /** Says a line to the room; false when it was not sent (no room, not joined yet, empty,
   * or too soon after the last line). */
  sendChat(text: string): boolean;
  /** Everyone else in the room and where they last said they were, for the map and for
   * going to them. Empty outside a room. */
  getMultiplayerPeers(): Array<{ id: string; name: string; lng: number; lat: number }>;
  /** A number key: draws that weapon, or puts it away if it is the one in hand. */
  selectWeapon(kind: WeaponKind): void;
  /** The touch button: holstered, then each weapon carried, then holstered. */
  cycleWeapon(): void;
  /** Up to the scope of the gun in hand, or down from it. Nothing for one without. */
  toggleScope(): void;
  /** The left mouse button over the view, held: the trigger, alongside R's `attack`
   * input. Only does anything on foot with a weapon drawn. */
  setTrigger(held: boolean): void;
  /** Whether enemies come for the walker (Settings, K). Off clears them. */
  setEnemies(on: boolean): void;
  /** Switches the currently driven or piloted vehicle's headlights off or on. */
  toggleHeadlights(): void;
  /** Uses what is in an inventory slot: eats or drinks a consumable, draws a weapon. */
  useItem(slot: number): void;
  /** Pours a carried gas can into the vehicle being driven. */
  refuel(): void;
  /** Throws away what is in an inventory slot. */
  dropItem(slot: number): void;
  /** Aboard the RV: a whole stack from the pockets into its locker, or the other way. */
  storeItem(slot: number): void;
  takeStored(slot: number): void;
  /** Cooks or crafts one of a recipe, at the stove or the workbench it is made at. */
  makeRecipe(id: RecipeId): void;
  /** Puts away the locker, the stove or the workbench (onCabinStation). */
  leaveCabinStation(): void;
  dispose(): void;
}

export type { InspectionHit };

const BUDGET_AIM: Readonly<Record<AutoQuality, BudgetAim>> = { off: 'none', slow: 'floor', on: 'smooth' };
const AUTO_QUALITY_WORDS: Readonly<Record<AutoQuality, string>> = { off: 'off', slow: 'when slow', on: 'on' };

interface RuntimeOptions {
  host: HTMLElement;
  onStatus: (status: RuntimeStatus) => void;
  onSpeed: (speed: number) => void;
  /** Smoothed frames per second, for the HUD readout. Fired on the same slow tick as
   * speed — a per-frame number would rerender the HUD every frame to show noise. */
  /** The frame rate, and the share of the chosen quality being drawn: 1 unless automatic
   * quality has lowered it (renderBudget.ts). */
  onFps: (fps: number, qualityScale: number) => void;
  /** The name of wherever the player currently is — the street they are on, falling back
   * to the starting district when no named road is near. Fired only on change, so the
   * HUD can treat each one as something new to announce. */
  /** The street or part of town the player is in, or null where the map names neither. */
  onArea: (area: string | null) => void;
  /** Fired on every change of what the player currently is. The runtime decides
   * some of these on its own from inside useFrame (a bus reaching the end of its
   * path sets the player down), so App.tsx cannot infer the mode from its own
   * calls alone and must not try. */
  onMode: (mode: PlayerMode) => void;
  /** Fired when the runtime changes the camera itself — boarding a bus and getting
   * off it both do. App.tsx mirrors camera mode for its panel, and this is what
   * keeps that mirror honest without polling. */
  onCameraMode: (mode: CameraMode) => void;
  /** Transient one-line HUD hint, or null to clear it. Used for the enter-the-car
   * prompt while on foot and for the bus's pulling-in state. Fired only on change. */
  onHint: (hint: string | null) => void;
  /** One line said to the player by whoever they are standing in front of, or null to
   * clear it. Separate from onHint because a hint is an instruction the HUD keeps up
   * while it applies, and this is a thing somebody said once. */
  onSpeech: (line: string | null) => void;
  /** Whether the conversation with the bus driver is open. The runtime is its authority,
   * like onMode: it opens it on E (toggleVehicle) and closes it on closeDriverDialogue or
   * when the bus stops driving, which App cannot see, so App mirrors this and never
   * decides it. Fired only on change. While it is open the runtime reads no movement
   * input, so the rider stands still to listen while the bus drives on. `errand` is whether
   * he has the opening ride's errand to give. */
  onDriverDialogue: (open: boolean, errand: boolean) => void;
  /** The ball's stamina and what the ball is doing, for the HUD's meter. Fired only when
   * stamina crosses a notch of the meter (BALL.stamina.meterStep), its maximum changes, or
   * the ball curls up, uncurls, or starts or stops climbing: a climb drains it every tick,
   * and a push per tick would re-render the HUD at the tick rate. */
  onStamina: (reading: StaminaReading) => void;
  /** An item was collected: the new maximum, whether it grew, and the item's id. Once per
   * item. */
  onPickup: (pickup: StaminaPickup) => void;
  /** Which spawned vehicle the player is in, or null when in none. Fired on change. The HUD
   * names the controls by it: a helicopter's Space is not a sedan's. */
  onVehicleKind: (kind: GtaVehicleKind | null) => void;
  /** Whether the active vehicle's headlights are on, for the HUD legend and touch button. */
  onHeadlights?: (on: boolean) => void;
  /** Whether autopilot is currently driving or flying the player's vehicle. Fired on change. */
  onAutoDrive?: (active: boolean) => void;
  /** On foot in an RV, and whether on its roof; null once sat or out. */
  onAboard?: (aboard: 'cabin' | 'roof' | null) => void;
  /** Whether the opening film is holding, waiting for X or WAKE UP: true once
   * the opening ride has boarded, false from the release on. Fired on change. */
  onOpeningHold: (holding: boolean) => void;
  /** X was pressed while the film holds: App wakes the rider as its button does. */
  onWakeUpKey: () => void;
  /** The player picked the phone up off Sergels torg (phonePickup.ts). Once: the runtime
   * stops offering it as it fires, and App records it as a story flag. */
  onPhoneFound: () => void;
  /** The player picked the GPS up at Kaknästornet. Once, as the phone. */
  onGpsFound: () => void;
  onInspection: (hit: InspectionHit | null) => void;
  /** The weapon in hand, the walker's health and the fight's tally (combat/), for the HUD.
   * Fired only on change; health is whole points, so regeneration is a handful a second. */
  onCombat: (reading: CombatReading) => void;
  /** Something in the fight was heard (combatSounds.ts): a shot, a hit, the walker hurt.
   * Once per kind per tick. App plays it; the runtime has no audio of its own. */
  onCombatSound: (sound: CombatSound) => void;
  /** How hard it rains, 0..1, and whether there is a roof over the player (rainSound.ts), on
   * a change that can be heard. */
  onRainSound: (amount: number, sheltered: boolean) => void;
  /** What the player carries (inventory/), fired whenever it changes: a find, a shot, an
   * item used or dropped. App shows it and saves it; the runtime is its only writer. */
  onInventory: (inventory: Inventory) => void;
  /** The tank of the vehicle being driven, on a change the gauge can show; null out of one. */
  onFuel: (reading: FuelReading | null) => void;
  /** What is in the RV's locker (rvStore.ts), whenever it changes. App saves it. */
  onRvStore?: (store: Inventory) => void;
  /** The locker, the stove or the workbench of the RV was opened, or null when it was left:
   * by walking off, or by leaveCabinStation. App shows its panel and never decides it. */
  onCabinStation?: (station: CabinStation | null) => void;
  /** What a previous session left in the RV's locker. Absent, as a new game finds it. */
  initialRvStore?: Inventory;
  /** What a previous session carried (inventorySave.ts). Absent, the new-game inventory. */
  initialInventory?: Inventory;
  /** The multiplayer room's connection and who is in it (setMultiplayer), on every change;
   * null once the page has left the room. Never per state update: those go to the scene. */
  onMultiplayer?: (status: MultiplayerStatus | null) => void;
  /** A line another player said in the room. */
  onChat?: (message: ChatMessage) => void;
  /** The player changed a place (placeSave.ts): its door, its lights, a spot searched, its
   * find taken. Once per press of E there. App keeps and writes the save. */
  onPlaceMemory?: (id: string, memory: PlaceMemory) => void;
  /** What a previous session saved of the places (placeSave.ts): how each place the player
   * did something in was left. App loads and writes it; absent, every place is as found. */
  initialPlaces?: PlaceSave;
  /** What a previous session saved (staminaSave.ts): the maximum to start at, full, and
   * the items not to place again. App loads and writes it; the runtime only starts from
   * it. Absent, the session starts at the base maximum with every item out. */
  initialStamina?: StaminaSave;
  /** What `startOpeningRide` asked for is on screen: the player is aboard with the world
   * round the bus finished, or on foot where no route was found. Called once. */
  onOpeningReady?: () => void;
  /** Where the first world is loaded and the player stands in it, within reach of
   * WORLD_ORIGIN. Absent, the origin itself, which at home is where the opening ride
   * leaves from. */
  startPlace?: LngLat;
}

export type { CameraMode } from '@/game/camera/cameraModes';

/** The player's body as the room sees it. */
function localPeerState(control: RuntimeControl): PeerState {
  const { lng, lat } = localToLngLat(WORLD_ORIGIN, control.position);
  const state: PeerState = { lng, lat, y: control.height, h: control.heading, m: control.mode, k: control.vehicleKind, b: control.character };
  // Only what there is: the frame is sent several times a second to everyone in the room.
  if (control.vehicleKind) {
    state.p = control.pitch;
    state.l = control.roll;
    if (control.vehicleVariant !== null) state.v = control.vehicleVariant;
  }
  const left = control.parked;
  if (left) {
    const at = localToLngLat(WORLD_ORIGIN, left);
    state.c = { k: left.kind, v: left.variant, lng: at.lng, lat: at.lat, y: left.y, h: left.h, p: left.p, l: left.l } satisfies ParkedVehicle;
  }
  if (control.seat) state.s = control.seat;
  return state;
}

/** What peers need of a vehicle the walker left, in local metres. */
interface LeftVehicle { kind: string; variant: number | null; x: number; y: number; z: number; h: number; p: number; l: number }

function createCar(): CarModel {
  const model = createCarModel();
  model.group.userData[INSPECTION_USER_DATA_KEY] = {
    id: 'runtime:car', category: 'vehicle', title: 'Car', source: 'runtime', properties: { kind: 'car' },
  } satisfies WorldInspectionRecord;
  return model;
}

/** Shown on the front blind when the destination is not on a named road. */
const DESTINATION_FALLBACK = 'TERMINUS';
/** Shown on the saloon sign before the bus has passed anything with a name on it. */
const STREET_FALLBACK = 'UNNAMED ROAD';

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * The ground the physics stands on: the snapshot's elevation under the landuse relief,
 * the relief gated on the same `parks` toggle the renderer uses, because a ground the
 * player cannot see is worse than no ground at all: with landuse switched off the car was
 * still climbing invisible hills.
 */
function groundIndexFor(data: WorldData, options: RenderOptions): TerrainIndex {
  return buildGroundIndex(options.parks, data, options.terrain);
}

/** The cabin walk's look, which no drag reaches: aboard, the boom follows the rider's
 * own heading, so the walker steers on A/D alone. */
const CABIN_LOOK = createLookState();
/** Scratch for the wireframe overlay's vehicle list — one entry, rebuilt in place. */
const debugVehicles: RaycastVehicle[] = [];

/** One system log entry, its message built only while the developer has the log on. */
function sys(category: SystemLogCategory, message: () => string): void {
  if (isSystemLogging()) logSystem(category, message());
}
const spot = (point: { x: number; z: number }) => `(${Math.round(point.x)}, ${Math.round(point.z)})`;
/**
 * Carries a rigid body along with a model the game moves itself — the bus on its route,
 * the pill on its walk controller. The body is dynamic so props feel its momentum, but it
 * is never moved *by* the solver: its pose is overwritten from the model every tick and
 * its velocity is the movement that pose implies.
 */
function carryDrivenBody(
  body: RigidBody,
  model: THREE.Object3D,
  previous: THREE.Vector3,
  dt: number,
): void {
  if (!model.visible) {
    // Parked far under the world: a hidden bus must not leave a twelve-metre invisible
    // wall standing wherever the last ride happened to end.
    body.linearVelocity.set(0, 0, 0);
    body.position.set(0, -1_000, 0);
    previous.copy(model.position);
    updateBodyDerived(body);
    return;
  }
  const moved = Math.hypot(model.position.x - previous.x, model.position.z - previous.z);
  if (moved > SIMULATION.drivenBodyTeleport) body.linearVelocity.set(0, 0, 0);
  else {
    body.linearVelocity.set(
      (model.position.x - previous.x) / dt, 0, (model.position.z - previous.z) / dt,
    );
  }
  body.position.set(model.position.x, model.position.y, model.position.z);
  body.quaternion.setFromAxisAngle(WORLD_UP, model.rotation.y);
  previous.copy(model.position);
  updateBodyDerived(body);
}

/** What an on-foot body walks into and stops at: walls, props, trains, and vehicles. */
const WALKER_SOLIDS = CATEGORY_BUILDINGS | CATEGORY_PROPS | CATEGORY_TRAINS | CATEGORY_CAR | CATEGORY_BUS;
/** Trains are drawn within this of the player, or as far as the fog lets them be seen. */
const TRAIN_REACH = 2_100;
/** The ridden train's seat over its last car's rail heads: about where a rider's eyes are. */
const TRAIN_SEAT_LIFT = 2;
/** How close the pill must be to the car's centre for ENTER to come up, on the ground
 * plane: a few strides out from the car rather than beside it, since pressing E walks the
 * player the rest of the way to the driver's door anyway (approachCar). */
const CAR_ENTER_RADIUS = 6;
/** Metres from a body's origin within which a walker can climb into someone else's vehicle. */
const PEER_SEAT_REACH = 5;
/** How far above an on-foot body's feet a collider's top still counts as underfoot: the
 * same reach the roofs allow (buildingLayer's ROOF_FOOTING_REACH), since the walk bob and
 * the ground snap leave the feet a little under a top they stand on. Anything higher is a
 * ledge or a wall, which the movement resolve answers instead. */
const FOOTING_REACH = 0.3;
/** Height of the car's floorpan above the road it stands on, in metres. Water has to
 * reach this — not the tarmac — before the car counts as being in it, so a flooded kerb
 * or the shallow rim of a shoreline polygon does not drown a car driving past it. */
const CAR_FLOOR_HEIGHT = 0.3;
/** Nose-down attitude a fully submerged car reaches, in radians (about 14°). Positive
 * pitches the nose down in this world's convention — the same sign the bus's braking dip
 * uses — because the engine is over the front axle and that is the end that goes first. */
const SINKING_CAR_PITCH = 0.25;
/** Where the pill is put when the car it is in starts to sink: rings of candidate points
 * around the car, this many directions per ring, out to a radius past which there is
 * plainly nowhere safe and the recovery fallback takes over. */
const EJECTION_DIRECTIONS = 12;
const EJECTION_RADIUS_START = 2.6;
const EJECTION_RADIUS_STEP = 1.6;
const EJECTION_MAX_RADIUS = 14;

/**
 * The phone torch. Bright enough to pick a doorway out of an unlit street, narrow enough
 * to still read as a handheld beam rather than as a second sun — and one light, because
 * every one of them is charged to every lit fragment in the scene.
 */
/** The floating buttons' measured sizes, by the word they were measured with. */
const floatingButtonSizes = new WeakMap<HTMLElement, { label: string; width: number; height: number }>();
/** How far in from the canvas edge a floating button is kept, in CSS pixels. */
const FLOATING_BUTTON_MARGIN = 8;

/** How far above a vehicle's origin (its ground contact) the ENTER button floats: just
 * over the roof, and over a horse's head rather than in front of it. */
const ENTER_BUTTON_LIFT = { car: 1.9, horse: 2.6 } as const;
/** TAKE MEAT over a dead animal, clear of a horse's side. */
const CARCASS_BUTTON_LIFT = 1.1;
/** TALK beside the bus driver, bus-local metres above the saloon floor: down at their feet,
 * not over the cap where it covered the face that is being talked to. */
const DRIVER_BUTTON_LIFT = 0.12;
/** How quickly the lens opens up on boarding and narrows on stepping off, seconds: about
 * as long as the walk through the door, so the change rides along with it. */
const CABIN_LENS_TAU = 0.7;

/**
 * Getting into or out of the game's own car as a sequence of boxman clips (vehicleMoves.ts),
 * framed on the car. The gta11 vehicles have their own, driven by the seat, entrance and
 * door markers in their GLBs (gtaVehicleInteraction.ts).
 */
interface VehicleMoveState {
  steps: VehicleMoveStep[];
  elapsed: number;
  /** Getting in: true, and the seat is taken at the end. Getting out: false. */
  entering: boolean;
  /** Where the body was in the vehicle's frame when the move began, and its facing. */
  startLocal: { x: number; z: number };
  startHeading: number;
  /** A roll's way and starting speed, world heading and m/s. */
  rollHeading: number;
  rollSpeed: number;
}

/**
 * What a scripted on-foot move asks of the on-foot controller for one tick. `pace` above 0
 * walks the body along its heading at that speed (the walk to a door, the roll); `hold`
 * keeps the controller from moving it, because the move has placed it itself (at the door,
 * into or out of the seat); `clip` is the boxman clip the move is playing, if any.
 */
interface FootScriptTick {
  pace: number;
  hold: boolean;
  clip: BoxmanClip | null;
}
const NO_FOOT_SCRIPT: FootScriptTick = { pace: 0, hold: false, clip: null };

/** The game's own car's footprint and the spot by its driver's door a walker gets in from:
 * beside the front seat, half a metre off the side, rather than at the 2.4m the pill is
 * set down at on the way out, which would leave it vanishing from a stride away. */
const CAR_FOOTPRINT: BoxFootprint = { halfWidth: 1.05, halfLength: 2.25 };
const CAR_DOOR_STAND = { x: 1.6, z: 0.3 } as const;
/** The game's own car's driver's seat, in its frame. */
const CAR_SEAT = { x: 0.42, z: 0.2 } as const;
/** The horse for a walker going round it to where he gets on, just off either flank. */
const HORSE_FOOTPRINT: BoxFootprint = { halfWidth: 0.3, halfLength: 1.3 };
/** What the horse is held off walls and street furniture by: its chest's half width and a
 * little, at the height of its chest. */
const HORSE_COLLIDER = { radius: 0.6, height: 1 } as const;
/** Squaring up to the horse at the end of the walk, and the last of a landing easing back
 * into standing, seconds: both are the rider's pose and the walker's clips changing over. */
const SQUARING_SECONDS = 0.22;
const LANDED_SECONDS = 0.25;
/** How quickly the gun comes up on horseback and goes down again, seconds. */
const RIDER_AIM_TAU = 0.12;
/** Metres fore and aft of the horse's middle the ground's slope under it is read at, about
 * where its feet are, and the steepest it is tipped, radians. */
/** The coat and the temper of the horse the game itself brings: another one each visit. */
const FIRST_HORSE_SEED = Math.floor(Math.random() * 1e6);
const HORSE_SLOPE_REACH = 0.7;
const HORSE_MAX_SLOPE = 0.45;
/** Further than this from the camera an unridden horse is not animated, metres, and nearer
 * than this to a walker it looks round at them. */
const HORSE_ANIMATE_DISTANCE = 160;
/** A loose horse shies from anything driven faster than this, m/s, coming this near, metres,
 * and nearer still the faster it comes; and from a shot this near. */
const HORSE_SHIES = { speed: 5, distance: 9, perSpeed: 0.7, shot: 70 } as const;
/** How long a shot goes on frightening a horse that has not started running, seconds. */
const HORSE_STARTLE_SECONDS = 0.4;
/** How far a horse strays from where it was left or called to, metres: it is there to be
 * found again. The meadow's, a little further, but in sight of the bus stop. */
const LEFT_HORSE_RANGE = 10;
const MEADOW_HORSE_RANGE = 14;

/** The rider's body, between the walker's clips and the seat (riderPose.ts). */
interface RiderState {
  /** Squaring up to the horse before getting on: seconds in, and from where. */
  squaring: { elapsed: number; side: 1 | -1; x: number; z: number; heading: number } | null;
  /** How much of the body is posed rather than on its clip, 0 to 1. */
  weight: number;
  /** How far the gun is up, 0 to 1. */
  aiming: number;
  /** How far the walker's hands are on what is held on foot, 0 to 1. */
  armed: number;
  /** The ground where the walker stands over that under the horse, on a bank. */
  step: number;
}

/** How fast the walker turns onto the next leg of a walk to a door, rad/s: brisker than
 * the steering keys, since it is lining up a few strides rather than driving a course. */
const APPROACH_TURN_RATE = 7;
/** Further than this from the door along the walk, in metres, the walker jogs: round the
 * far side of a car is eight metres, nearly three seconds at a walk. */
const APPROACH_RUN_FROM = 3;
/** Further than this from the door, in metres, the walk is abandoned: the player was
 * moved (a teleport, a random place) while it ran, and walking on would end, at the
 * give-up, with them put back in a vehicle half the map away. */
const APPROACH_ABANDON_DISTANCE = 12;

/** Scratch for the cabin walker's pose; nothing holds on to either between statements. */
const _busWheel = new THREE.Vector3();
/** The wheels the bus throws spray from, metres from its origin: the front pair's is lost
 * under the body. */
const BUS_REAR_WHEELS = [-1, 1].map((side) => ({ x: side * BUS_HALF_TRACK * BUS_SCALE, z: BUS_REAR_AXLE_Z * BUS_SCALE }));
const _cabinFacing = new THREE.Vector3();
const _cabinRotation = new THREE.Quaternion();
const _riderScale = new THREE.Vector3();
/** Scratch for the point the camera frames behind the first curtain (see its use). */
const _curtainSubject = new THREE.Vector3();

/** Where a walker stands to step into a camper's side door, in the world. On the ground
 * plane of the body's origin; callers that need the ground under it ask for it. */
/** The RV, standing, whose tail ladder the walker is at the foot of. */
function rearLadderAt(vehicles: readonly GtaVehicle[], feet: THREE.Vector3): GtaVehicle | null {
  for (const vehicle of vehicles) {
    if (!vehicle.camper || vehicle.wrecked || vehicle.body.linearVelocity.length() > CAMPER_STAND_SPEED) continue;
    const foot = new THREE.Vector3(REAR_LADDER_FOOT.x, 0, REAR_LADDER_FOOT.z).applyQuaternion(vehicle.body.quaternion).add(vehicle.body.position);
    if (Math.hypot(foot.x - feet.x, foot.z - feet.z) <= REAR_LADDER_REACH && Math.abs(foot.y - feet.y) < 2) return vehicle;
  }
  return null;
}

function camperDoorPoint(vehicle: GtaVehicle): THREE.Vector3 {
  return new THREE.Vector3(CABIN_DOOR_OUTSIDE.x, -vehicle.restHeight, CABIN_DOOR_OUTSIDE.z)
    .applyQuaternion(vehicle.body.quaternion).add(vehicle.body.position);
}

/** What E is offered as at each thing in the RV; the television's says which way it turns. */
const CABIN_HINTS: Record<Exclude<CabinAction, 'television' | null>, string> = {
  sit: 'E · DRIVE',
  exit: 'E · STEP OUT',
  storage: 'E · OPEN THE LOCKER',
  cook: 'E · COOK',
  craft: 'E · USE THE WORKBENCH',
  climbUp: 'E · CLIMB TO THE ROOF',
  climbDown: 'E · CLIMB BACK IN',
  climbOff: 'E · CLIMB DOWN THE LADDER',
};
const REAR_LADDER_HINT = 'E · CLIMB THE LADDER';

/** Faster than this, m/s, the driver of a camper stays in the seat: nobody is left at the
 * wheel once they are up, and the cabin is only walked while it stands still. */
const CAMPER_STAND_SPEED = 0.5;

/** Look pitch (lookControls' degrees added to the boom's elevation, so a drag down looks
 * further down) as a shot's pitch: level when the view is, and never so steep the walker
 * shoots its own feet or the sky. */
function aimPitchFromLook(pitchDeg: number): number {
  return Math.min(0.45, Math.max(-0.6, -THREE.MathUtils.degToRad(pitchDeg)));
}

/** Metres in front of the eye the camera is put looking through a scope: clear of the head. */
const SCOPE_FORWARD = 0.35;
/** Share of a drag's turn that is left looking through a scope: about what the view is
 * narrowed by, so a drag moves the picture as far across the screen as ever. */
const SCOPE_LOOK_SHARE = 0.18;
const _scopeForward = new THREE.Vector3();
const _grips: WeaponGrips = { right: new THREE.Vector3(), left: new THREE.Vector3(), both: false };

/** Whether the walker, standing in the street, can use a weapon: not curled into the
 * ball, swimming, climbing, walked by a script, or a detached camera's absent body. */
function walkerCanFight(cameraMode: CameraMode, balled: boolean, swimming: boolean, climbing: boolean, scripted: boolean): boolean {
  return cameraMode !== 'freecam' && !balled && !swimming && !climbing && !scripted;
}

/** A seat in another player's vehicle the walker could take: whose, which, and where the
 * vehicle stands. */
interface PeerSeatOffer {
  owner: string;
  seat: number;
  name: string;
  distance: number;
  x: number;
  y: number;
  z: number;
}

/** Where the touch RIDE button floats: over a peer's vehicle, which has no Object3D of its
 * own on this page that the runtime holds. */
const _peerSeatAnchor = new THREE.Object3D();
const _carcassAnchor = new THREE.Object3D();

/**
 * Door reach is measured in 3D so an aircraft overhead cannot be boarded. `entrance` is
 * null for a camper, which is entered on foot through its side door rather than straight
 * into the driver's seat.
 */
/** A deck over the water lower than this, metres, is a jetty and stops a boat; over it, a
 * bridge, which boats go under. Most of the town's bridges are drawn a storey up. */
const BOAT_DECK_CLEARANCE = 1.2;
/** Squares of moorings worked out at a time (streamBoats). */
const BOAT_CELLS_AT_ONCE = 6;
/** How far off the garage looks for water, metres. */
const BOAT_LAUNCH_REACH = 120;
/** How far a quay may stand over the water, or a shore under the gunwale, and be stepped onto. */
const BOAT_EXIT_CLIMB = 2.4;
/** Out from the side and along it, metres, where stepping out is tried. */
const BOAT_EXIT_ASHORE = [0.35, 0.9, 1.5, 2.1, 2.8] as const;
const BOAT_EXIT_OVERBOARD = [0.5, 1, 1.6] as const;
const BOAT_EXIT_ALONG = [0, 1.2, -1.2, 2.4, -2.4] as const;

function nearestGtaVehicleInReach(vehicles: readonly GtaVehicle[], player: THREE.Vector3) {
  let best: { vehicle: GtaVehicle; entrance: ReturnType<typeof nearestDriverEntrance>; distance: number } | null = null;
  for (const vehicle of vehicles) {
    if (vehicle.wrecked) continue;
    if (vehicle.camper) {
      const distance = camperDoorPoint(vehicle).distanceTo(player);
      if (distance <= CABIN_DOOR_REACH && (!best || distance < best.distance)) best = { vehicle, entrance: null, distance };
      continue;
    }
    const entrance = nearestDriverEntrance(vehicle.metadata.seats, vehicle.body, player);
    if (entrance && (!best || entrance.distance < best.distance)) best = { vehicle, entrance, distance: entrance.distance };
  }
  return best;
}

/**
 * The player's input as a gta11 vehicle reads it. Space is the helicopter's climb, as it
 * is freecam's, and every other vehicle's brake, as it is in gta11; X and Q take the
 * helicopter down.
 */
function gtaControls(input: PlayerInputState, kind: GtaVehicleKind): GtaVehicleControls {
  const up = input.jump || input.vertical > 0;
  const down = input.crouch || input.vertical < 0;
  const flying = GTA_VEHICLES[kind].handling === 'helicopter';
  return {
    forward: input.forward,
    turn: input.turn,
    boost: input.boost,
    brake: input.brake || (!flying && up),
    climb: flying ? (up ? 1 : down ? -1 : 0) : 0,
  };
}

/** Where the phone lies, locally. Fixed for the process, as WORLD_ORIGIN is: away from
 * home it is in Stockholm all the same, far out of anyone's reach. */
const PHONE_PICKUP_POINT = lngLatToLocal(WORLD_ORIGIN, PHONE_PICKUP_LOCATION);
const GPS_PICKUP_POINT = lngLatToLocal(WORLD_ORIGIN, GPS_PICKUP_LOCATION);
/** The sun's path over the place this page plays: home's own at home, otherwise one for the
 * origin's latitude, high near the equator and in the north south of it (timeOfDay.ts). */
const SUN_PATH = AT_HOME ? HOME_SUN_PATH : sunPathFor(WORLD_ORIGIN.lat);

const FLASHLIGHT_INTENSITY = 22;
const FLASHLIGHT_REACH = 30;
const FLASHLIGHT_TAU = 0.12;

/** How far above the bus's own body a suspension corner probe still accepts a road
 * surface: the bus's own height. Anything lower than its roof is a surface the bus would
 * be standing inside, so it can only be the road; a deck crossing overhead clears the
 * street by CROSSING_VERTICAL_CLEARANCE, well above that, and stays overhead.
 *
 * It was half a metre, kerb height, and the bus drove through bridges: the springs trail
 * a ramp by a few tenths, a world rebuild can lift a deck by metres (its clearance depends
 * on which crossings the new snapshot holds), and once the deck was out of reach for a
 * moment it was out of reach for good — the bus carried on along the ground beneath it. */
export const BUS_SUSPENSION_STEP_REACH = BUS_DIMENSIONS.height * BUS_SCALE;
/** The wheelbase along the route, in the world's metres: the sheet's through the body's
 * scale (BUS_SCALE), so the axles placed on the path are where the wheels are drawn. */
const BUS_ROUTE_WHEELBASE = BUS_WHEELBASE * BUS_SCALE;

/** Frames between two passes giving the moving bodies the lamp-shadow layer. */
const LAMP_LAYER_REFRESH_FRAMES = 30;

/** Exponential time constant for the door opening and closing. Was 0.35s, which with
 * the lifecycle waiting for 95% open held the rider at a standing bus for over a second. */
const BUS_DOOR_TAU = 0.2;

/**
 * Where a ride starts the rider, in the bus's local frame: the aisle between the seats,
 * halfway from the middle door to the driver. The cabin rig has room on every side there,
 * and the door (busExit.ts) and the driver are each a short walk away.
 * The opening ride is the exception: it wakes the rider in a seat (openingSeat.ts).
 */
const BUS_SEAT_OFFSET = { x: 0, z: 1.5 } as const;
/**
 * Exponential time constant, in seconds, for the body settling onto the heading its two
 * axles describe. Short, because that heading is now geometric rather than a target the
 * bus chases: all this smooths is the step from one path vertex to the next.
 */
const BUS_HEADING_TAU = 0.12;
/** How lazily the front wheels take up a new angle. An old bus has a slow steering box
 * and a driver who feeds the wheel through their hands, so the lock builds over most of
 * a second rather than arriving with the corner. */
const BUS_STEER_TAU = 0.32;
/**
 * How soft the suspension is. The body settles onto its roll and pitch far more slowly
 * than it changes course, which is what makes a long bus feel like it is carrying weight
 * rather than pivoting on the spot.
 */
const BUS_BODY_TAU = 0.5;

/** Which body the player currently is. Replaces the old riding boolean — there are
 * six states now, and "not riding" no longer implies "driving". 'vehicle' is any of the
 * gta11 vehicles spawned with spawnVehicle (gtaVehicles.ts). 'blob' is a second
 * on-foot form (see blobModel.ts): its own body, its own pace, no vehicle or camp
 * interactions — a toggle between two ways to walk around, not a fourth mode fully
 * wired into everything 'foot' does. 'horse' is a genuine vehicle mode alongside 'car'
 * (see horseBody.ts): mounted/dismounted by proximity through the same E key. 'train' is
 * riding a train (trainRide.ts): boarded and left with E while it stands at a station, the
 * walker hidden and the camera on the train. */
export type PlayerMode = 'car' | 'bus' | 'foot' | 'blob' | 'horse' | 'vehicle' | 'train';

/** Half-width and height of the shadow each body throws in a lamp's light — rough boxes,
 * since the shadow is a soft decal, not a silhouette. The blob has none while it is off. */
const SHADOW_BODIES: Partial<Record<PlayerMode, { radius: number; height: number; reach?: number; outlined?: boolean }>> = {
  foot: { radius: BOXMAN_SHADOW_RADIUS, height: BOXMAN_HEIGHT, outlined: true },
  horse: { radius: 0.55, height: 1.7, reach: 1.5, outlined: true },
  car: { radius: 0.95, height: 1.5 },
  vehicle: { radius: 0.95, height: 1.5 },
  bus: { radius: 1.3, height: 3.2 },
};

/** Flat background/fog color at a neutral time of day — immediately overwritten by
 * applyTimeOfDay(DEFAULT_TIME_OF_DAY) once the scene is ready, same as before. */
const FOG_COLOR = 0x91aeb7;
/**
 * Starting fog density, replaced by fogDensityFor the moment render options are applied.
 * The skyline is hard-cut at its distance and fog is what hides the cut, so the density
 * is derived from that distance rather than fixed. See fogDensityFor.
 */
const FOG_DENSITY = fogDensityFor(RENDER_QUALITY[DEFAULT_RENDER_OPTIONS.quality].skylineDistance, DEFAULT_RENDER_OPTIONS.retro);
/** How quickly the fog moves to a new density, in seconds. A quality change steps it in
 * a jump; sliding the haze across a couple of seconds keeps that from reading as the
 * weather changing on a cut. */
const FOG_TAU = 1.6;

/**
 * How far either side of the sun's target the shadow camera has to reach: the widest
 * shadow frustum extent (150) plus headroom for the tallest building that can stand at
 * its edge. Applied as near/far around SUN_DISTANCE — the OrthographicCamera defaults
 * (0.5 / 500) spread the depth range over roughly ten times the slab that actually
 * holds geometry, and every bit of that unused range is depth-buffer precision the
 * shadow comparison does not get to use.
 */
const SHADOW_CAMERA_HALF_DEPTH = 280;
const SHADOW_CAMERA_NEAR = Math.max(1, SUN_DISTANCE - SHADOW_CAMERA_HALF_DEPTH);
const SHADOW_CAMERA_FAR = SUN_DISTANCE + SHADOW_CAMERA_HALF_DEPTH;

/**
 * Plain mutable state shared between the imperative TerminalVelocityRuntime API (called from
 * App.tsx, outside React) and the R3F scene tree mounted inside it. Deliberately not
 * React state for these fields — they're read fresh every frame inside useFrame,
 * exactly like the plain closure variables this file used before it was R3F-based, so
 * a setter never has to trigger a React re-render just to change what next frame's
 * physics/camera update reads.
 */
interface RuntimeControl {
  /** NEW GAME has asked for the opening ride (startOpeningRide). Set before the first world
   * is up, the ride boards as part of that load; otherwise the world comes up with the
   * player on foot at the start, and the ride waits to be asked for. */
  openingRideAsked: boolean;
  /** See RuntimeOptions.startPlace, with its point in metres. Fixed for the runtime's life. */
  start: { place: LngLat; point: LocalPoint };
  source: WorldSource;
  renderOptions: RenderOptions;
  cameraMode: CameraMode;
  camera: CameraSettings;
  timeOfDay: number;
  weather: RuntimeWeather;
  speed: number;
  /** Local-meter position of whichever body the player currently is — car, pill, or
   * bus. Written once per frame alongside `speed`; `getPlayerLngLat` reads it. */
  position: LocalPoint;
  /** Height of the body's origin and its heading, written with `position`, for the
   * multiplayer layer to send. */
  height: number;
  heading: number;
  /** The spawned vehicle's kind while in mode 'vehicle'. */
  vehicleKind: GtaVehicleKind | null;
  /** Its tilt and, for an ambient car, which model (TRAFFIC_MODELS index), for the room. */
  pitch: number;
  roll: number;
  vehicleVariant: number | null;
  /** The vehicle last driven, standing where it was left; null while driving or once it is
   * burnt out. Peers go on drawing it, and driving it, from here. */
  parked: LeftVehicle | null;
  /** The seat this page rides in as a passenger of someone else's vehicle. */
  seat: SeatClaim | null;
  /** Hits other players landed on this one, not yet taken off its health. */
  incomingHits: IncomingHit[];
  /** What the avatars seat peers in this page's own vehicle by (see RemotePlayersLayer). */
  seating: LocalSeating | null;
  /** The avatars' board: driven vehicles, seats and what is solid. Null outside a scene. */
  board: RideBoard | null;
  /** What the player currently is. App.tsx keeps its own mirror of this rather than
   * reading it: every transition is announced through onMode, so there is no polling. */
  mode: PlayerMode;
  /** The room this page is in, or null; see setMultiplayer. */
  multiplayer: MultiplayerClient | null;
  inspectorEnabled: boolean;
  /** Whether the phone's torch is lit. */
  flashlight: boolean;
  /** See setEnterButton. */
  enterButton: HTMLElement | null;
  /** See setExitBusButton. */
  exitBusButton: HTMLElement | null;
  /** See setTalkButton. */
  talkButton: HTMLElement | null;
  /** See setPlaceTags. */
  placeTags: PlaceTagLayer | null;
  /** See setLookFor. */
  lookFor: LookTargets | null;
  /** See setPhonePickupAvailable. */
  phonePickupAvailable: boolean;
  gpsPickupAvailable: boolean;
  gps: GpsScreen | null;
  gpsElement: HTMLElement | null;
  /** Kept here as well, for a GPS that is attached after they are set. */
  gpsRoute: readonly LocalPoint[] | null;
  gpsSpan: GpsSpan;
  inspectorPointer: { x: number; y: number } | null;
  inspectorMoved: boolean;
  /** See holdInspection. Its own point: on a touch screen the reading goes back to the middle
   * of the view once the thing is let go of. */
  inspectorHold: { x: number; y: number } | null;
  inspectorRelease: boolean;
  /** Client-space position of a held pointer drag, or null while nothing is held. Blob
   * mode's click-to-move (see blobby's own "mouse hold + move" control) reads this —
   * every other mode ignores it. */
  blobPointer: { x: number; y: number } | null;
  /** Which input scheme drives the blob (see playerInput.ts). Read fresh every tick by
   * the blob movement block, same plain-mutable-field pattern as every other control. */
  blobControlScheme: BlobControlScheme;
  /** See setCharacter. Read once when the scene mounts; a change after that is applied
   * through SceneApi.applyCharacter. */
  character: CharacterId;
  input: ReturnType<typeof createPlayerInputController>;
  /** Look drag not yet spent, pixels; see addLookDelta. Summed between frames and taken
   * whole by the next one, so a fast drag between two slow frames is not lost. */
  lookDelta: { x: number; y: number };
  inputPaused: boolean;
  /** See setTitleShown. */
  titleShown: boolean;
  /** Read once, when the scene mounts. See RuntimeOptions.initialStamina. */
  initialStamina: StaminaSave | null;
  /** See setTrigger. */
  trigger: boolean;
  /** See setEnemies. */
  enemies: boolean;
  /** Weapon changes asked for and not yet applied: the combat system is built with the
   * scene, a microtask after the runtime, and a key pressed before then still counts. */
  weaponRequests: Array<WeaponKind | 'cycle' | 'scope'>;
  /** Inventory slots asked to be used or dropped and not yet: applied once a frame, by the
   * scene, which is the inventory's one writer. */
  inventoryRequests: Array<{ action: 'use'; slot: number } | { action: 'drop'; slot: number } | { action: 'store' | 'take'; slot: number } | { action: 'make'; id: RecipeId }>;
  leaveStationRequested: boolean;
  /** Set by a press on POUR, and taken once a frame with the inventory's other requests. */
  refuelRequested: boolean;
  /** Read once, when the scene mounts. See RuntimeOptions.initialInventory. */
  initialInventory: Inventory | null;
  initialRvStore: Inventory | null;
  /** Read as each place is first met. See RuntimeOptions.initialPlaces. */
  initialPlaces: PlaceSave | null;
}

/**
 * Imperative operations WorldScene exposes back to createTerminalVelocityRuntime once the R3F
 * Canvas/scene actually exist. Each TerminalVelocityRuntime setter always writes into `control`
 * first regardless of whether this is available yet; once it becomes available,
 * whatever's currently in `control` is replayed once — see this file's top comment.
 */
interface SceneApi {
  applySource(source: WorldSource): void;
  applyRenderOptions(options: RenderOptions): void;
  /** For a change of nothing but what rebuilds nothing (onlyLiveOptionsChanged), so its slider
   * can be dragged. */
  applyLiveOptions(options: RenderOptions, previous: RenderOptions): void;
  applyCameraMode(mode: CameraMode): void;
  applyTimeOfDay(hours: number): void;
  applyTeleport(lng: number, lat: number, vehicleHeading?: number): boolean;
  applySpawnRandomPlace(): boolean;
  applyStartBusRide(path: LocalPoint[], signalStops?: RouteSignalStop[]): void;
  applyStopBusRide(): void;
  applyStartAutoDrive(path: LocalPoint[], signalStops?: RouteSignalStop[]): boolean;
  applyStopAutoDrive(): void;
  applyLeaveOpeningRide(): boolean;
  applyStartOpeningRide(): boolean;
  applyResetProgress(): void;
  applyBoardNewVehicle(kind: GtaVehicleKind): Promise<boolean>;
  applyToggleVehicle(): void;
  applyCloseDriverDialogue(): void;
  applyHearDriverErrand(): void;
  applySpawnCar(): boolean;
  applySpawnModel(model: RemoteModel): Promise<RemoteModel>;
  applyClearSpawnedModels(): number;
  applyTipLastSpawnedModel(): RemoteModel | null;
  applyToggleBlobForm(): void;
  applyCharacter(id: CharacterId): void;
  applySpawnVehicle(kind: GtaVehicleKind, modelIndex?: number): Promise<boolean>;
  applySummonHorse(): Promise<boolean>;
  applyClearVehicles(): number;
  applyToggleHeadlights(): void;
  retryWorldLoad(): void;
  startPerformanceCapture(): void;
  snapshotPerformanceCapture(): PerformanceCaptureSnapshot;
  stopPerformanceCapture(): PerformanceCaptureSnapshot;
  isWorldSettled(): boolean;
  isAtWheel(): boolean;
  startSpeedTest(seconds?: number): void;
  speedTestLeft(): number | null;
  finishSpeedTest(): string | null;
}

/** Keeps an imperative debug-capture request made before Canvas has produced its API. */
function createDeferredPerformanceCaptureStart() {
  let requested = false;
  return {
    request(startNow?: () => void) {
      requested = true;
      startNow?.();
    },
    clear() {
      requested = false;
    },
    replay(start: () => void) {
      if (requested) start();
    },
  };
}

const VISIBILITY_CHECK_INTERVAL_MS = 250;
const SPEED_TEST_WAIT_MS = 20_000;
/*
 * Milliseconds per frame handed to the world's incremental builder: WORLD_BUILD_BUDGET_MS
 * at walking and town speeds, rising with the player's speed (worldBuildBudget.ts). A 60fps
 * frame is 16.7ms and this scene's own draw already spends most of it, so the base budget
 * is the slack: enough that a streamed world lands within a few seconds of its data
 * arriving, small enough that the frame it lands in is not visibly longer than its
 * neighbours. The builder always completes at least one slice per call, so a single slow
 * slice can overshoot it — the chunk sizes in threeWorld are picked to keep that
 * overshoot sub-millisecond.
 */
/**
 * Budget per tick while the first world builds behind the loading curtain.
 *
 * This runs off a timer rather than the render loop, and that is the whole point. A
 * per-frame budget ties build throughput to frame rate, which is exactly backwards for
 * the opening load: the machines that render slowest are the ones that would then also
 * assemble the world slowest, so the wait compounds. Measured headless with software
 * WebGL (a few frames a second), a frame-driven build spent the better part of a minute
 * on a world a timer-driven one finishes in seconds. Nothing is on screen but a CSS
 * animation, so the frame owes the build everything it has.
 *
 * This also replaced a `scheduler.flush()` on the first load, which ran the entire build
 * in one synchronous call: a multi-second unresponsive tab with no paint, no progress,
 * and no way to tell whether it had hung. Yielding to the event loop between ticks is
 * what keeps the curtain animating and the page interactive.
 *
 * Sized to leave real headroom rather than to take everything. At 24ms the loop ran
 * back-to-back long tasks and left a software-rendered browser (headless swiftshader, as
 * the screenshot script and e2e both use) nothing to work with — observed crashing the
 * page part-way through the build. 12ms still buys an order of magnitude over
 * frame-gating on a slow renderer, and the compositor still gets its turn.
 */
const CURTAIN_BUILD_BUDGET_MS = 12;
/** Milliseconds per tick of the warm-up and of the curtained build spent finishing the
 * programs they compiled (programPrimer.ts): a program or two, waiting on its link. */
const CURTAIN_PRIME_BUDGET_MS = 4;
/** How long the warm-up waits between ticks, once the map is in: while the first world is
 * built, to look whether it is done; after, so as not to be felt in play, where a tick is
 * WARMUP_BUILD_BUDGET_MS of a frame's time. */
const WARMUP_PAUSE_MS = 60;
/** In play: only programs already linked are primed, so a frame never waits on one; what
 * is left is the lookup of their uniforms, a fraction of a millisecond each. */
const FRAME_PRIME_BUDGET_MS = 1;
/** Longest the opening waits, after the first world is in, for the rest of its stage. */
const OPENING_STAGE_WAIT_MS = 25_000;
/** How often the loading curtain's progress is refreshed while the world assembles.
 * Per-frame updates would re-render the HUD sixty times a second to move a bar by
 * fractions of a percent. */
const BUILD_PROGRESS_INTERVAL_MS = 120;
/** Milliseconds between the frames run at all while the first world loads. Nothing moves
 * there and little is drawn (below), yet every frame ran the whole of the game's: a fifth of
 * the main thread, on the time of the build the player is waiting for. */
const CURTAIN_FRAME_INTERVAL_MS = 100;
/**
 * Milliseconds between the frames drawn of a world filling in over its ground under the
 * curtain or the title, at the least. A frame drawn there is the build's time
 * (drawWorldRef): every frame drawn took the build down to a third of its pace under
 * software rendering. Four a second shows it growing on a GPU for next to nothing.
 */
const PREVIEW_FRAME_INTERVAL_MS = 250;
/**
 * And never more of the main thread than this share: the wait after a preview frame is
 * its own draw time over the share. Under software rendering a frame of the whole world is
 * a few hundred milliseconds, and four of them a second added 64% to a load (measured
 * 2026-12-05, Nacka, SwiftShader); there it backs off to a frame every second or two.
 */
const PREVIEW_DRAW_SHARE = 0.12;
/** Where a preview frame's pixel is read back to, to wait for the frame (see its use). */
const previewProbe = new Uint8Array(4);
/** Share of the loading bar given to fetching and decoding; the rest is the build.
 * Roughly how the two split in practice on a cold start. */
const FETCH_PROGRESS_SHARE = 0.4;

/** How long the world has to have stood finished before the landmarks and the parked cars
 * (the ones to drive and the car parks') are asked for, after a load from nothing: their
 * models are megabytes to download and parse, for buildings that already stand as plain ones
 * and cars nobody is near yet. The longest they wait, for a world that never rests. */
const LANDMARK_SETTLE_MS = 1_500;
const LANDMARK_WAIT_MAX_MS = 20_000;

const STREAM_CHECK_INTERVAL_MS = 1_000;
/** Metres ahead of a player at town speeds that a streamed snapshot is centred; a faster
 * one's is further ahead by streamLeadMeters. */
const STREAM_AHEAD_DISTANCE = 420;
/** Metres a restream's centre may be moved onto the preload's: well inside what a snapshot
 * reaches past its roads (1500 m of tiles round its centre, roads drawn to 1200 m). */
const PRELOAD_SNAP_DISTANCE = 200;
/** How far the bus has to travel since the last route-corridor fetch before the next leg
 * is due. Kept well under BUS_CORRIDOR_LOOKAHEAD_METERS so the next leg is always fetched
 * with plenty of the current one still unconsumed ahead of the bus. */
const BUS_CORRIDOR_RESTREAM_METERS = 750;
/** How far ahead of the bus each fetched corridor leg reaches. Comfortably past
 * WORLD_DATA_RADIUS.terrain so a long ride actually finds new ground, not data the
 * initial disc load already covered. */
const BUS_CORRIDOR_LOOKAHEAD_METERS = 2_400;
/** Half-width of the fetched ribbon on each side of the route line, in metres. See
 * ROUTE_CORRIDOR_PAD_METERS. */
export const BUS_CORRIDOR_PAD_METERS = ROUTE_CORRIDOR_PAD_METERS;
const WORLD_CACHE_GRID_DEGREES = 0.002;

export function worldCacheKey(
  source: WorldSource,
  center: { lng: number; lat: number },
  corridor?: WorldDataCorridor,
): string {
  const quantize = (value: number) =>
    Math.round(value / WORLD_CACHE_GRID_DEGREES) * WORLD_CACHE_GRID_DEGREES;
  const key: Array<string | number> = [
    source,
    quantize(center.lng).toFixed(3),
    quantize(center.lat).toFixed(3),
    WORLD_DATA_RADIUS.buildings,
    WORLD_DATA_RADIUS.terrain,
  ];
  // A corridor fetch covers a ribbon, not the disc the rest of this key describes — keyed
  // separately so a coincidental quantized-centre match with an unrelated disc load can
  // never serve the wrong shape of data back to either caller.
  if (corridor) {
    key.push(
      'corridor',
      quantize(corridor.from.lng).toFixed(3),
      quantize(corridor.from.lat).toFixed(3),
      corridor.padMeters,
    );
  }
  return key.join(':');
}

/**
 * Resolves the WorldData for one loadWorld request: a shipped area precomputed by
 * scripts/prefetch-world.mjs skips fetch, decode and normalize entirely.
 * lookupPrecomputedArea never throws — a miss of any kind (no manifest, no matching
 * key, an origin mismatch) falls through to the live provider exactly as if this call
 * weren't here. Extracted from loadWorld so it can be exercised directly in tests,
 * which don't mount the real Canvas/WorldScene tree loadWorld otherwise lives inside.
 */
export async function resolveWorldData(
  cacheKey: string,
  center: LngLat,
  signal: AbortSignal,
  corridor: WorldDataCorridor | undefined,
  ground: number | GroundGridSpec | null = ELEVATION_CELL_SIZE,
): Promise<WorldData> {
  // Alongside the map data rather than after it: the two come from different hosts, and
  // the precomputed area carries no ground of its own (see WorldData.elevation). A named
  // place's ground is a file of its own per grid (providers/precomputedGround.ts).
  const withElevation = ground !== null
    ? startPlaceElevation(WORLD_ORIGIN, center, WORLD_DATA_RADIUS.terrain, corridor, signal, ground)
    : async (data: WorldData) => data;
  const precomputed = await lookupPrecomputedArea(cacheKey, WORLD_ORIGIN, signal);
  sys('stream', () => precomputed ? 'precomputed area found: nothing to fetch or decode' : 'no precomputed area: reading tiles');
  const provider = createMapLibreProvider();
  const data = precomputed
    ?? await provider.load(center, WORLD_DATA_RADIUS, signal, WORLD_ORIGIN, corridor, 'foreground');
  if (!hasMapData(data)) {
    throw new Error('World source returned insufficient map data');
  }
  sys('stream', () => ground !== null ? `waiting for the ground (${describeGroundGrid(ground)})` : 'flat world (Hills 0): no elevation fetched');
  return withElevation(data);
}

function describeGroundGrid(ground: number | GroundGridSpec): string {
  if (typeof ground === 'number') return `${ground}m grid`;
  if (ground.tagged) return `${ground.outerCellSize}m grid from the map's height tags`;
  if (ground.innerCellSize === undefined) return `${ground.outerCellSize}m grid`;
  return `${ground.innerCellSize}/${ground.outerCellSize}m z${ground.innerZoom} grid`;
}

function groundGridKey(ground: number | GroundGridSpec | null): string | null {
  if (ground === null) return null;
  if (typeof ground === 'number') return `${ground}`;
  if (ground.tagged) return `osm${ground.outerCellSize}`;
  if (ground.innerCellSize === undefined) return `${ground.outerCellSize}`;
  return `${ground.outerCellSize}x${ground.innerCellSize}z${ground.innerZoom}`;
}

/** The nested elevation grid spec a snapshot loaded under these options needs, or null when flat. */
export function groundGridFor(options: RenderOptions): GroundGridSpec | null {
  return groundGridSpecFor(options);
}

/** The snapshot cache's key: a flat snapshot carries no ground, and a snapshot on one grid
 * is not the ground a load wanting another is to stand on, so neither may be handed to it.
 * The standard 8m / fine (4/8m z14) grid keeps the bare key. The precomputed area is still
 * looked up by worldCacheKey alone; it never carries ground of its own. */
export function snapshotCacheKey(baseKey: string, ground: number | GroundGridSpec | null): string {
  if (ground === null) return `${baseKey}:flat`;
  if (typeof ground === 'number') {
    return ground === ELEVATION_CELL_SIZE ? baseKey : `${baseKey}:ground${ground}`;
  }
  if (ground.tagged) return `${baseKey}:osm${ground.outerCellSize}`;
  if (
    ground.outerCellSize === ELEVATION_CELL_SIZE
    && ground.innerCellSize === FINE_ELEVATION_CELL_SIZE
    && ground.innerZoom === ELEVATION_INNER_TILE_ZOOM
  ) {
    return baseKey;
  }
  if (ground.innerCellSize === undefined) return `${baseKey}:ground${ground.outerCellSize}`;
  return `${baseKey}:ground${ground.outerCellSize}x${ground.innerCellSize}z${ground.innerZoom}`;
}

function endShaderWarmup(state: { phase: string; warmup: ShaderWarmup | null; timer: number }): void {
  if (state.phase === 'done') return;
  state.phase = 'done';
  cancelSoon(state.timer);
  state.timer = 0;
  state.warmup?.dispose();
  state.warmup = null;
}

function WorldScene({
  control,
  callbacks,
  onReady,
  setShadowsEnabled,
  setCanvasDpr,
}: {
  control: RuntimeControl;
  callbacks: Pick<RuntimeOptions, 'onStatus' | 'onSpeed' | 'onFps' | 'onArea' | 'onMode' | 'onCameraMode' | 'onHint' | 'onSpeech' | 'onDriverDialogue' | 'onStamina' | 'onPickup' | 'onVehicleKind' | 'onHeadlights' | 'onAutoDrive' | 'onAboard' | 'onOpeningHold' | 'onWakeUpKey' | 'onPhoneFound' | 'onGpsFound' | 'onInspection' | 'onCombat' | 'onCombatSound' | 'onRainSound' | 'onPlaceMemory' | 'onInventory' | 'onRvStore' | 'onCabinStation' | 'onFuel' | 'onOpeningReady'>;
  onReady: (api: SceneApi) => void;
  setShadowsEnabled: (enabled: boolean) => void;
  setCanvasDpr: (dpr: number) => void;
}) {
  const { scene, gl, setDpr, get } = useThree();
  /** The quality the frame was last sized for, so a resize can size it again. */
  const appliedQualityRef = useRef<EffectiveRenderQuality | null>(null);
  // Mirrored from the prop like the other callbacks below; declared first, since the
  // resolution closure that calls it is.
  const setCanvasDprRef = useRef(setCanvasDpr);
  /** Sizes the sun's and the lamps' shadow maps, and drops the ones there are: the next
   * shadow pass has to draw them all again. */
  const applyShadowMapsRef = useRef((quality: EffectiveRenderQuality) => {
    const shadowConfig = shadowQualityFor(quality.shadowTier, true, quality.shadowMapScale);
    lampRigRef.current?.setShadowMapScale(quality.shadowMapScale);
    const shadow = sunRef.current.shadow;
    shadow.mapSize.set(shadowConfig.mapSize, shadowConfig.mapSize);
    shadow.camera.left = -shadowConfig.extent;
    shadow.camera.right = shadowConfig.extent;
    shadow.camera.top = shadowConfig.extent;
    shadow.camera.bottom = -shadowConfig.extent;
    // The light sits SUN_DISTANCE from its target, which travels with the car. The
    // OrthographicCamera defaults (0.5/500) spread the depth range over ten times the
    // slab that actually holds geometry, and that wasted range is depth precision the
    // shadow comparison never gets. SHADOW_CAMERA_NEAR clears the tallest building the light can be
    // behind, SHADOW_CAMERA_FAR reaches just past the ground under the target.
    shadow.camera.near = SHADOW_CAMERA_NEAR;
    shadow.camera.far = SHADOW_CAMERA_FAR;
    shadow.bias = -0.0003;
    shadow.normalBias = shadowConfig.normalBias;
    shadow.radius = shadowConfig.radius;
    shadow.camera.updateProjectionMatrix();
    // What the frustum has to be snapped to each frame so it stops crawling — see
    // shadowSnap. Recorded here because this is where extent and mapSize are decided.
    shadowTexelRef.current = quality.shadows
      ? shadowTexelSize(shadowConfig.extent, shadowConfig.mapSize)
      : 0;
    shadow.map?.dispose();
    shadow.map = null;
  });
  /**
   * Sizes the frame and picks its grade for `quality`: the PS2 look's 448 lines, hard
   * pixels and 16-bit colour, or the device's own pixel ratio under the tier's cap.
   * Held in <Canvas>'s own `dpr` prop (setCanvasDpr), like `shadows`: R3F re-applies that
   * prop on every Canvas render and every resize, so a ratio set any other way lasted
   * only until the next one, and the shadow toggle that follows this call is one. The
   * store and the renderer are set here as well so this very frame is drawn at it.
   */
  const applyResolutionRef = useRef((quality: EffectiveRenderQuality) => {
    appliedQualityRef.current = quality;
    const canvas = gl.domElement;
    // The box round the canvas, not the canvas: R3F sizes the canvas after the window's resize
    // event, so there its height is still the old one. A phone turned upright drew 978 lines.
    const height = canvas.parentElement?.clientHeight || canvas.clientHeight;
    const dpr = worldPixelRatio(quality.retro, height, window.devicePixelRatio, quality.pixelRatioCap, quality.retroLineScale);
    setCanvasDprRef.current(dpr);
    setDpr(dpr);
    gl.setPixelRatio(dpr);
    gl.setSize(canvas.clientWidth, canvas.clientHeight, false);
    canvas.style.imageRendering = quality.retro ? 'pixelated' : '';
    gl.toneMapping = worldToneMapping(quality.retro);
  });
  // The 448 lines are a share of the canvas's height, so a resize changes the ratio; and
  // with the ratio held as a number, R3F no longer works one out of the device on resize.
  useEffect(() => {
    const onResize = () => {
      if (appliedQualityRef.current) applyResolutionRef.current(appliedQualityRef.current);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Latest-value ref mirrors for callback props read from inside the mount-once
  // effect/useFrame below — kept current via an effect (not during render) so
  // WorldScene never has to depend on (or re-run its one-time setup for) a prop
  // identity change.
  const onReadyRef = useRef(onReady);
  const callbacksRef = useRef(callbacks);
  const setShadowsEnabledRef = useRef(setShadowsEnabled);
  // `control` is the same mutable object for a runtime's whole lifetime, but the
  // mount-once effect below must not take it as a dependency — mirror it like the
  // callback props so the effect keeps its [scene, gl] deps.
  const controlRef = useRef(control);
  useEffect(() => {
    onReadyRef.current = onReady;
    callbacksRef.current = callbacks;
    setShadowsEnabledRef.current = setShadowsEnabled;
    setCanvasDprRef.current = setCanvasDpr;
    controlRef.current = control;
  }, [onReady, callbacks, setShadowsEnabled, setCanvasDpr, control]);

  const sunRef = useRef<THREE.DirectionalLight>(null!);
  const ambientRef = useRef<THREE.HemisphereLight>(null!);
  const carRef = useRef<THREE.Group | null>(null);
  const carModelRef = useRef<CarModel | null>(null);
  /**
   * Whether a car is actually standing in the world. CAR_ENABLED is only the opening
   * state of this — the start is a bare stretch of motorway with no vehicle on it — and
   * the spawn-car action flips it on for the rest of the session. Boarding and the enter
   * prompt read this rather than the constant, so neither can offer a car that is not
   * there to get into.
   */
  const carSpawnedRef = useRef(CAR_ENABLED);
  /** Latest time-of-day night factor, mirrored out of applyTimeOfDay so the frame loop
   * can drive the car's lamps without recomputing the sky. */
  const nightFactorRef = useRef(0);
  const moonlitRef = useRef(false);
  /** Whether the shadow maps hold the still city alone (stillNight, by moonlight). */
  const stillShadowsRef = useRef(false);
  const worldRef = useRef<ThreeWorld | null>(null);
  const skyDomeRef = useRef<ReturnType<typeof createSkyDome> | null>(null);
  const landmarkLayerRef = useRef<LandmarkLayer | null>(null);
  /** While the landmarks are held for a load (LANDMARK_SETTLE_MS): when the world became
   * playable and when it last had work left, in frame time; -1 for not yet. */
  const landmarkHoldRef = useRef<{ readyAt: number; busyAt: number } | null>(null);
  /** The rigid-body simulation everything physical in this scene lives in. */
  const physicsRef = useRef<PhysicsWorld | null>(null);
  const carVehicleRef = useRef<RaycastVehicle | null>(null);
  /**
   * The bus and the pill are *positionally driven* bodies: their pose comes from the
   * route and from the walk controller respectively, and is written into the body each
   * tick along with the velocity implied by how far it moved. They therefore shove things
   * with the right momentum without the solver ever being allowed to push them back —
   * their pose is re-asserted after every step. A bus that could be knocked off its route
   * by a post box is not a bus anyone can ride.
   */
  const busBodyRef = useRef<RigidBody | null>(null);
  const personBodyRef = useRef<RigidBody | null>(null);
  const previousBusPointRef = useRef(new THREE.Vector3());
  const previousPersonPointRef = useRef(new THREE.Vector3());
  const busSuspensionRef = useRef<BusSuspensionState>(createBusSuspension());
  /** Body attitude from load transfer only — cornering lean and brake dive. Held apart
   * from `bus.rotation` because the terrain suspension is added on top of it, and reading
   * the sum back as the previous frame's lean would compound the two. */
  const busLeanRef = useRef({ pitch: 0, roll: 0 });
  const busWheelTravelRef = useRef<number[]>([]);
  const propLayerRef = useRef<PropLayer | null>(null);
  const buildingLayerRef = useRef<BuildingLayer | null>(null);
  const bridgeLayerRef = useRef<BridgeLayer | null>(null);
  const physicsDebugRef = useRef<PhysicsDebugRenderer | null>(null);
  /** The ground of the current snapshot (groundIndexFor), which is what the physics world
   * reads the ground height out of, refreshed whenever world data arrives. Indexed
   * (backlog item 3): the physics ground callback and the bus/on-foot corner probes run
   * every physics tick — a couple of hundred queries a tick per the terrain.ts comment —
   * so they read this instead of rescanning every landuse polygon per query. */
  const terrainIndexRef = useRef<TerrainIndex>(buildTerrainIndex([]));
  /** Which water polygon (if any) covers a given point, and how high its sheet is drawn.
   * Rebuilt in lockstep with terrainIndexRef, because the height it stores is derived from
   * that terrain — see waterIndex.ts. Read by the pill (once a tick) and the car (five
   * footprint samples a tick). */
  const waterIndexRef = useRef<WaterIndex>(emptyWaterIndex());
  /** Swimming state per playable on-foot body: whether it is currently swimming, and the
   * stroke velocity it carries between ticks. See waterSwim.ts's SwimBody. */
  const personSwimRef = useRef(initialSwimBody());
  const blobSwimRef = useRef(initialSwimBody());
  /** How far through drowning the car is (backlog item 10). Advanced every fixed tick
   * whether or not anyone is at the wheel: a car pushed into the water, or abandoned in
   * it, sinks the same way one that was driven in does. */
  const carWaterRef = useRef<CarWaterState>(initialCarWaterState());
  /** Where the car last stood clear of the water, and on which ground and water that was:
   * parked, it is asked about nothing until one of them changes. */
  const carDryAtRef = useRef<{ x: number; y: number; z: number; yaw: number; water: unknown; terrain: unknown } | null>(null);
  /** Water surface the sinking car is measured down from — latched when it first goes
   * under rather than re-read while sinking, so the car keeps descending from one datum
   * instead of chasing whichever polygon it happens to drift over. */
  const carSinkSurfaceRef = useRef(0);
  const carSinkFromRef = useRef(0);
  /** Models spawned from the library this session (see spawnedModel.ts). Decoration, not
   * world data: a rebuild leaves them alone, so the runtime holds them itself. */
  const spawnedModelsRef = useRef<SpawnedModel[]>([]);
  /** Identity of the prop set the physics layer is currently holding, so a rebuilt world
   * is noticed without threeWorld having to announce it. */
  const adoptedPropsRef = useRef<WorldProp[] | null>(null);
  const sunOffsetVecRef = useRef(new THREE.Vector3());
  const renderBudgetRef = useRef(createRenderBudget());
  const performanceCaptureRef = useRef(createPerformanceCapture());
  const speedTestRef = useRef(createSpeedTest());
  const framePacerRef = useRef(createFramePacer());
  /** Whether this frame is left out, and the seconds of those since the last that was not. */
  const frameHeldRef = useRef(false);
  const heldSecondsRef = useRef(0);
  /** When a speed test asked for before its street was built starts regardless; 0 once it has
   * started. A minute of a half-built world says nothing about a drive. */
  const speedTestWaitRef = useRef(0);
  /** After the minute: what was recorded, and the picture's parts being timed (drawProbe.ts). */
  const speedTestAfterRef = useRef<{ result: SpeedTestResult; probe: DrawProbe; done: boolean } | null>(null);
  const worldDataCacheRef = useRef(createWorldDataCache());

  // Car-physics/camera state — plain refs, mutated every frame, not React state.
  const velocityRef = useRef(0);
  const brakingRef = useRef(false);
  const headingRef = useRef(0);
  /** Real time banked but not yet spent on a fixed simulation tick. See
   * accumulateFixedSteps and SIMULATION.fixedDt. */
  const simAccumulatorRef = useRef(0);
  /** Fixed ticks run since mount, for the debug bridge only: a spec under software WebGL
   * gets a frame or two a second, so it has to wait in simulated time, not wall time. */
  const simTicksRef = useRef(0);
  const busRef = useRef<THREE.Group | null>(null);
  const busModelRef = useRef<BusModel | null>(null);
  const busLifecycleRef = useRef<BusLifecycleState>(createBusLifecycle());
  const busPathRef = useRef<LocalPoint[] | null>(null);
  const busProfileRef = useRef<RideProfile | null>(null);
  const busTraveledRef = useRef(0);
  const busSpeedRef = useRef(0);
  /** Cumulative wheel roll, radians — distance / BUS_WHEEL_RADIUS integrated every frame
   * the bus is moving. Unbounded rather than wrapped to 2π: THREE reduces it internally
   * for rendering, and there is no other reader that would care about the raw value. */
  const busWheelRollRef = useRef(0);
  /** Distance along the path the bus is braking toward, or null while it is just
   * running the route. Set by a stop request; cleared when the ride ends. */
  const busStopAtRef = useRef<number | null>(null);
  /** Every signalised approach the current route crosses, in path order. Checked afresh
   * each tick against the live clock rather than cached as blocked/clear, since a red the
   * bus is braking for can turn green again before it arrives. */
  const busSignalStopsRef = useRef<RouteSignalStop[]>([]);
  /** Active autopilot state for the player's current vehicle (car, horse, or spawned
   * vehicle including aircraft), or null under manual control. */
  const autoDriveRef = useRef<AutoDriveState | null>(null);
  /** Aircraft stay on autopilot holding/circling over the destination once arrived; this
   * prevents repeating the arrival announcement every tick. */
  const autoDriveArrivedRef = useRef(false);
  /** The way back when the drive is lost, asked of the same planner as the map. */
  const autoDriveRerouterRef = useRef(createAutoDriveRerouter(
    (from, to, signal, heading) => resolveDriveRoute(from, to, signal, undefined, heading),
  ));
  const clearAutoDrive = () => {
    autoDriveRerouterRef.current.reset();
    if (!autoDriveRef.current) return;
    autoDriveRef.current = null;
    autoDriveArrivedRef.current = false;
    callbacksRef.current.onAutoDrive?.(false);
  };
  /** Which side of the bus the kerb is on, along its own +x (its left), read off the map
   * when the ride starts. */
  const busKerbSideRef = useRef(laneShift('right', 1));
  const busDoorOpenRef = useRef(false);
  /** How far the doors have actually swung, 0 shut to 1 open. The lifecycle reads it to
   * know when boarding may start, so it is the animation's state rather than a value
   * recovered from a transform. */
  const busDoorFractionRef = useRef(0);
  /** Front-wheel lock, radians, positive to the left. */
  const busSteerRef = useRef(0);
  const lastBusDisplayAtRef = useRef(0);
  const personRef = useRef<THREE.Group | null>(null);
  const personMaterialsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const personHeadingRef = useRef(0);
  /** 0..1 fade-in progress for every appearance of the pill. */
  const personFadeRef = useRef(0);
  /** Jump/gravity/climb state for the on-foot pill — see gameplayConfig.CHARACTER and
   * the vertical-motion block in the fixed-tick loop. */
  const personVerticalRef = useRef({ verticalVelocity: 0, grounded: true });
  /** The ground under the walker's last grounded tick (groundFollow.ts), null after a jump,
   * a climb or a swim. */
  const personGroundYRef = useRef<number | null>(null);
  const blobRef = useRef<THREE.Group | null>(null);
  const blobHeadingRef = useRef(0);
  /** 'blobby' scheme only (see BLOBBY in gameplayConfig.ts and playerInput.ts's
   * BlobControlScheme): the camera's own orbit yaw around the blob, independent of
   * which way the blob model itself is facing — mirrors the container/character split
   * in docs/misc/blobby's CharacterController.jsx, without needing a matching Object3D
   * hierarchy change here. */
  const blobCameraYawRef = useRef(0);
  /** 'blobby' scheme only: the blob's facing, expressed relative to blobCameraYawRef —
   * blobby's own characterRotationTarget. Retained (not reset) whenever there is no
   * movement input, same as the ref it is ported from. */
  const blobFacingOffsetRef = useRef(0);
  /** Detects a scheme switch (including the transition into 'blob' mode) so the camera
   * orbit yaw can be resynced to the blob's current facing instead of snapping the view
   * on the first frame under the new scheme. */
  const blobLastSchemeRef = useRef<BlobControlScheme>('direct');
  /** Same as personVerticalRef, for the blob. */
  const blobVerticalRef = useRef({ verticalVelocity: 0, grounded: true });
  /** Set once loadBlobModel resolves and its group has been parented in — toggling into
   * 'blob' mode before then would show an empty group standing at the origin. */
  const blobReadyRef = useRef(false);
  const blobModelRef = useRef<BlobModel | null>(null);
  /** The pill's capsule and visor, which shrink into its ball. */
  const personFigureRef = useRef<THREE.Group | null>(null);
  /** The ball each on-foot body curls into (see ballMotion.ts and ballModel.ts). */
  const personBallRef = useRef<BallModel | null>(null);
  const blobBallRef = useRef<BallModel | null>(null);
  /**
   * The ball's state, one for both bodies: they are the same player, only one is ever out,
   * and a switch between them (G) while curled up stays curled up. Whether it is curled
   * up; when that last changed, on the animation clock, which the morph is a function of;
   * whether its last tick went up a wall, curled up or as a walker's jump-climb, since both
   * spend the same stamina and carrying on needs less than starting (canClimb); and how far
   * it has rolled, which is its spin.
   */
  const ballRef = useRef({ active: false, changedAt: Number.NEGATIVE_INFINITY, climbing: false, rolled: 0 });
  /** Which way is into the face a walker is jump-climbing, for carrying it over the lip
   * when it tops out (walkerClimb.ts). Written in place, so a climb allocates nothing. */
  const climbFaceRef = useRef({ x: 0, z: 0 });
  /** What the ball asks the physics world (see BallWorld), bound once the world exists. */
  const ballWorldRef = useRef<BallWorld | null>(null);
  /** The ball's stamina, starting full at the saved maximum. Its current value is not
   * saved; App saves the maximum and the collected items from onPickup. */
  const staminaRef = useRef<StaminaState>(createStamina(control.initialStamina?.max));
  /** The last reading pushed to the HUD, so a push happens only on a change it can show. */
  const staminaReadingRef = useRef<StaminaReading | null>(null);
  /**
   * The stamina items around the player (staminaItems.ts): those placed, and what they were
   * placed from — the player's square and the data under it — so they are placed again
   * only when one of those changes. Collected keys start from the save and are kept, so an
   * item picked up stays gone when its square is placed again, in this session or a later
   * one.
   */
  // Built once, not on every render the ref's initial value is evaluated on: a long
  // collection is thousands of ids.
  const [savedCollected] = useState(() => new Set<number>(control.initialStamina?.collected));
  /** How the places were left last session (placeSave.ts), as the runtime was handed it.
   * Null once a new game has forgotten it. */
  const savedPlacesRef = useRef(control.initialPlaces);
  const itemsRef = useRef({
    placed: [] as PlacedItem[],
    collected: savedCollected,
    cellX: Number.NaN,
    cellZ: Number.NaN,
    data: null as WorldData | null,
    terrain: null as TerrainIndex | null,
    profiles: null as ReadonlyMap<string, unknown> | null,
  });
  const itemModelRef = useRef<StaminaItemModel | null>(null);
  /** See combat/combatSystem.ts. Built with the physics world it fights in. */
  const combatRef = useRef<CombatSystem | null>(null);
  /** What the player carries (inventory/). Only this scene writes it, through takeItems,
   * the combat world's spendRound and the frame's inventory requests. */
  const inventoryRef = useRef<Inventory>(control.initialInventory ?? newGameInventory());
  /** The inventory App was last told of, so onInventory fires on change alone. */
  const inventoryReportedRef = useRef<Inventory | null>(null);
  /** What is in the RV's locker (rvStore.ts), and what App was last told of it. */
  const rvStoreRef = useRef<Inventory>(control.initialRvStore ?? newRvStore());
  const rvStoreReportedRef = useRef<Inventory | null>(null);
  /** The part of the RV being used, its panel up. */
  const cabinStationRef = useRef<CabinStation | null>(null);
  const aboardReportedRef = useRef<'cabin' | 'roof' | null>(null);
  const openCabinStation = (station: CabinStation | null) => {
    if (cabinStationRef.current === station) return;
    cabinStationRef.current = station;
    callbacksRef.current.onCabinStation?.(station);
  };
  /** Whether the RV's television is switched on, and its clip while someone is aboard to see
   * it: one at most, however many RVs there are. */
  const televisionOnRef = useRef(true);
  const televisionRef = useRef<{ vehicle: GtaVehicle; video: CrtVideo } | null>(null);
  const watchTelevision = (vehicle: GtaVehicle | null) => {
    const playing = televisionRef.current;
    const wanted = vehicle && televisionOnRef.current ? vehicle : null;
    if (playing && playing.vehicle !== wanted) {
      if (playing.vehicle.camper) showOnTelevision(playing.vehicle.camper, null);
      playing.video.dispose();
      televisionRef.current = null;
    }
    if (wanted?.camper && !televisionRef.current) {
      const video = createCrtVideo(CRT_CLIP_URL);
      showOnTelevision(wanted.camper, video.texture);
      televisionRef.current = { vehicle: wanted, video };
    }
  };
  /** Moves a stack in or out of the RV's locker, or makes something, while standing at it. */
  const applyCabinRequest = (request: { action: 'store' | 'take'; slot: number } | { action: 'make'; id: RecipeId }) => {
    const station = cabinStationRef.current;
    if (!station) return;
    const [pockets, store] = [inventoryRef.current, rvStoreRef.current];
    if (request.action === 'make') {
      const recipe = recipeById(request.id);
      if (!recipe || recipe.station !== station) return;
      const made = make(recipe, pockets, store);
      if (made === 'short') return;
      if (made === 'full') { sayRef.current('No room to put it.'); return; }
      inventoryRef.current = made.pockets;
      rvStoreRef.current = made.store;
      sayRef.current(recipe.line);
      return;
    }
    if (station !== 'storage') return;
    const moved = request.action === 'store' ? moveStack(pockets, request.slot, store) : moveStack(store, request.slot, pockets);
    if (!moved) { if ((request.action === 'store' ? pockets : store)[request.slot]) sayRef.current('No room for it.'); return; }
    inventoryRef.current = request.action === 'store' ? moved.from : moved.to;
    rvStoreRef.current = request.action === 'store' ? moved.to : moved.from;
  };
  /** The game's own car's tank, litres; the spawned vehicles carry theirs (GtaVehicle.fuel). */
  const carFuelRef = useRef(TANKS.car.litres);
  const fuelReportedRef = useRef<FuelReading | null>(null);
  /** The ambient cars whose gas can has been taken, by GtaVehicle.spareCan: the street fills
   * up with the same cars again, and not with their cans. */
  const spareCansTakenRef = useRef(new Set<string>());

  /** Pours one can into the vehicle being driven, or on foot into the one within reach. */
  const pourGas = () => {
    const mode = controlRef.current.mode;
    const person = personRef.current;
    const vehicle = mode === 'vehicle' ? activeVehicleRef.current
      : mode === 'foot' && person ? nearestGtaVehicleInReach(
        [...gtaVehiclesRef.current, ...trafficVehiclesRef.current, ...boatsRef.current.values()], person.position,
      )?.vehicle ?? null : null;
    if (mode !== 'car' && !vehicle) {
      sayRef.current('Nothing here to pour it into.');
      return;
    }
    if (vehicle?.wrecked) {
      sayRef.current('Gas will not fix this one.');
      return;
    }
    const speed = vehicle ? vehicle.body.linearVelocity.length() : Math.abs(velocityRef.current);
    if (speed > REFUEL_MAX_SPEED) {
      sayRef.current('Stop first.');
      return;
    }
    const filled = pourCan(vehicle?.kind ?? 'car', vehicle ? vehicle.fuel : carFuelRef.current);
    if (filled === null) {
      sayRef.current('The tank is full enough.');
      return;
    }
    const left = spend(inventoryRef.current, 'gas-can');
    if (!left) {
      sayRef.current('No gas to pour.');
      return;
    }
    inventoryRef.current = left;
    if (vehicle) vehicle.fuel = filled;
    else carFuelRef.current = filled;
    sayRef.current('That should get me somewhere.');
  };
  /**
   * Using what is in a slot. A consumable is spent and gives back its share of stamina
   * and its health; a weapon is drawn, as its number key would, and only on foot or
   * horseback, where a weapon can be used; ammunition goes in as the gun is fired, not from here.
   */
  const applyInventoryUse = (slot: number, combat: CombatSystem) => {
    const stack = inventoryRef.current[slot];
    if (!stack) return;
    const item = ITEMS[stack.item];
    if (item.kind === 'consumable') {
      inventoryRef.current = spend(inventoryRef.current, stack.item) ?? inventoryRef.current;
      const stamina = staminaRef.current;
      if (item.staminaShare) {
        staminaRef.current = { ...stamina, current: Math.min(stamina.max, stamina.current + item.staminaShare * stamina.max) };
      }
      if (item.health) combat.heal(item.health);
      return;
    }
    if (item.kind === 'weapon' && item.weapon) {
      if (controlRef.current.mode !== 'foot' && controlRef.current.mode !== 'horse') sayRef.current('Not from here.');
      else combat.selectWeapon(item.weapon);
      return;
    }
    if (item.kind === 'fuel') {
      pourGas();
      return;
    }
    if (item.kind === 'ammo' && item.ammoFor) {
      sayRef.current(countOf(inventoryRef.current, WEAPON_ITEM[item.ammoFor]) > 0 ? 'It goes in as I shoot.' : 'Carry a gun for it.');
    }
  };
  const crashDebrisRef = useRef<CrashDebris | null>(null);
  const tireTracksRef = useRef<TireTracks | null>(null);
  const wheelSprayRef = useRef<WheelSpray | null>(null);
  /** The view is under the ground, where no road is wet. */
  const undergroundRef = useRef(false);
  const rainHeardRef = useRef({ amount: 0, sheltered: false });
  const trackGroundRef = useRef<TrackGround | null>(null);
  /** Changes of ground the tracks have yet to follow. The wheels go over to a new snapshot's
   * ground as it arrives, but the old one is drawn until the build swaps in, seconds later,
   * and tracks moved at once were buried under it for as long. */
  const trackGroundsRef = useRef<Array<{
    before: (x: number, z: number) => number;
    after: (x: number, z: number) => number;
    at: number;
    /** world.revision() then: the new ground is drawn at a later one. */
    revision: number;
  }>>([]);
  /** What the HUD was last told, so onCombat fires only on change. */
  const combatReadingRef = useRef<CombatReading | null>(null);
  /** The trains on the world's built rails (trainLayer.ts), placed from the clock each frame. */
  const trainsRef = useRef<TrainLayer | null>(null);
  /** Riding a train: the point the camera and the world's streaming follow, at the ridden
   * train's last car. Nothing is drawn there. */
  const trainSeatRef = useRef<THREE.Object3D | null>(null);
  /** The bodies the cars near the player are solid by (trainBodies.ts). */
  const trainBodiesRef = useRef<TrainBodies | null>(null);
  /** The bodies the other players are solid by (peerBodies.ts). */
  const peerBodiesRef = useRef<PeerBodies | null>(null);
  /** The vehicle last driven, which stays in the world for the room once left. */
  const lastDrivenRef = useRef<GtaVehicle | null>(null);
  /** Getting out of a passenger seat, and sitting the passenger in it each tick: closures
   * of the scene's setup, reached from the frame. */
  const leaveSeatRef = useRef<(line: string | null) => void>(() => {});
  const carrySeatedPersonRef = useRef<(motion: BoxmanMotion) => void>(() => {});
  /** What collisions did this step: crash damage, a run-over, a wreck to scramble out of.
   * Run after each physics step, at that step's time on the simulation clock. */
  const applyCollisionsRef = useRef<(now: number) => void>(() => {});
  /** The free seat in another player's vehicle within reach of the walker, if any: what E
   * would board, and so what the prompt and the touch button offer. */
  const nearestPeerSeatRef = useRef<() => PeerSeatOffer | null>(() => null);
  /** The places to walk into round the player (placeLayer.ts). */
  const placesRef = useRef<PlaceLayer | null>(null);
  /** What E does in a place where the walker stands this frame, as the prompt says. */
  const placeSpotRef = useRef<PlaceSpotTarget | null>(null);
  /** The clock the world animates by, at the last frame, for a press between frames. */
  const animationClockRef = useRef(0);
  /** The phone lying on Sergels torg until it is picked up. */
  const phonePickupRef = useRef<PickupModel | null>(null);
  const gpsPickupRef = useRef<PickupModel | null>(null);
  const horseRef = useRef<THREE.Group | null>(null);
  /** The boxman (boxmanModel.ts), the walker's body once its GLB has loaded. The pill's
   * capsule stands in until then, and is hidden for good once it has. */
  const boxmanRef = useRef<BoxmanModel | null>(null);
  /** What the walker did this tick, which picks the boxman's clip. Written by whichever
   * branch moved it: the walk, the aisle of a moving bus, or the steps down from it. */
  const boxmanMotionRef = useRef<BoxmanMotion>({
    speed: 0, running: false, grounded: true, verticalVelocity: 0, swimming: false, climbing: false,
    backward: false, turn: 0, scripted: null,
  });
  /** What the boxman played last and for how long, which the transitions between clips
   * need (boxmanAnimation.ts): setting off, pulling up, landing. */
  const boxmanAnimatorRef = useRef(createBoxmanAnimator());
  /** The look drag: an offset of the view from the followed body's heading that eases
   * back to zero, so the chase camera settles straight behind whatever the player is.
   * Reset on every change of body, so getting out of something starts behind the walker. */
  const lookRef = useRef<LookState>(createLookState());
  /** The gta11 vehicles spawned this session, oldest first, and the one the player is in.
   * Their poses are drawn between ticks like every other body's, one history apiece. */
  const gtaVehiclesRef = useRef<GtaVehicle[]>([]);
  /** The ambient parked cars (trafficVehicles.ts), streamed along the roads. Kept apart from
   * gtaVehiclesRef so the spawn cap and CLEAR VEHICLES never mistake one for a spawned car. */
  const trafficVehiclesRef = useRef<GtaVehicle[]>([]);
  /** Which ambient car stands in which seeded cell, so a cell is never filled twice. */
  const trafficCellsRef = useRef(new Map<string, GtaVehicle>());
  const lastTrafficSpawnRef = useRef(0);
  /** Whether an ambient car is on its way: the next is not asked for until it stands. */
  const trafficComingRef = useRef(false);
  const streamTrafficRef = useRef<(time: number, player: THREE.Vector3) => void>(() => {});
  /** The boats moored round the player (boatField.ts), by the mooring each lay at. */
  const boatsRef = useRef(new Map<string, GtaVehicle>());
  const streamBoatsRef = useRef<(time: number, player: THREE.Vector3) => void>(() => {});
  const boatWakeRef = useRef<BoatWake | null>(null);
  /** Every vehicle in the world, spawned and ambient alike. A stable callback so the frame
   * loop and the effects can all read the one list. */
  const allGtaVehicles = useCallback(() => [...gtaVehiclesRef.current, ...trafficVehiclesRef.current, ...boatsRef.current.values()], []);
  const activeVehicleRef = useRef<GtaVehicle | null>(null);
  const vehicleInteractionRef = useRef<{ vehicle: GtaVehicle; state: VehicleInteraction; previousPosition: THREE.Vector3; previousRotation: THREE.Quaternion } | null>(null);
  const exitBlockedUntilRef = useRef(0);
  /** What the hint says while an exit is refused: blocked, or still rolling. */
  const exitBlockedReasonRef = useRef('EXIT BLOCKED');
  /**
   * The player on foot inside a camper (rvCabin.ts): which one, and where in its
   * frame. Set from stepping in until stepping out, the driver's seat included, where the
   * seat interaction above owns the pose instead. Mode is 'vehicle' throughout, which is
   * what keeps everything that acts on a walker in the world away from one in a cabin.
   */
  const camperCabinRef = useRef<{
    vehicle: GtaVehicle; occupant: CabinOccupant; previousPosition: THREE.Vector3; previousRotation: THREE.Quaternion;
  } | null>(null);
  const finishCabinExitRef = useRef<() => boolean>(() => false);
  const exitMomentumRef = useRef(new THREE.Vector3());
  const finishVehicleExitRef = useRef<(forced?: boolean) => void>(() => {});
  const vehicleHistoriesRef = useRef(new Map<GtaVehicle, TransformHistory>());
  const vehicleCounterRef = useRef(0);
  /** The CRT TV standing beside the newest sedan, and that sedan: it goes when the sedan
   * does. */
  const crtTelevisionRef = useRef<CrtTelevision | null>(null);
  const crtSedanRef = useRef<GtaVehicle | null>(null);
  /** Each body's last two simulated poses, so it can be drawn between ticks. See
   * renderInterpolation. */
  const bodyHistoriesRef = useRef({
    car: createTransformHistory(),
    bus: createTransformHistory(),
    person: createTransformHistory(),
    blob: createTransformHistory(),
    horse: createTransformHistory(),
    crtTelevision: createTransformHistory(),
  });
  /** Set once loadHorseModel resolves and its group has been parented in — same
   * load-race guard as blobReadyRef. */
  const horseReadyRef = useRef(false);
  const horseModelRef = useRef<HorseModel | null>(null);
  /** The horse's own gait/turn state (see horseBody.ts) — physics-free, driven directly
   * by rider input while mounted and left standing still otherwise. */
  const horseStateRef = useRef<HorseState>(createHorseState(0, 0));
  /** Which horse it is, as the fields know it, and what it is up to when nobody is on it. */
  const horseSelfRef = useRef<{ key: string | null; seed: number; roam: HorseRoam; hurt?: number }>({
    key: null, seed: FIRST_HORSE_SEED, roam: createHorseRoam(FIRST_HORSE_SEED, { x: 0, z: 0 }, HERD_RANGE),
  });
  /** The other horses, loose in the fields round about (horseHerd.ts). */
  const herdRef = useRef<HorseHerd | null>(null);
  /** Gulls, deer and foxes (wildlife/wildlifeLayer.ts). */
  const wildlifeRef = useRef<Wildlife | null>(null);
  const wildlifeSeenFromRef = useRef<{ x: number; z: number; speed: number } | null>(null);
  /** The last shot fired, for the horses near it. */
  const startleRef = useRef<{ x: number; z: number; left: number } | null>(null);
  /** The horse model's one load, shared by the startup load and a summon. */
  /** The dead animal within reach that has meat left on it. */
  const carcassNearRef = useRef<() => Carcass | null>(() => null);
  const horseLoadRef = useRef<ReturnType<typeof loadHorseModel> | null>(null);
  /** Whether the horse is still where the opening put it, in the meadow the ride ends by
   * (OPENING_RIDE.horse), and so is not to be brought to the stop the player gets off at. */
  const horseInMeadowRef = useRef(false);
  /** True while the pill is aboard the bus: it stands on the saloon floor and the
   * shell is solid to it except through the open doorway. */
  const insideBusRef = useRef(false);
  /** Rider's position within the bus cabin, in bus-local coordinates, while riding. */
  const riderLocalOffsetRef = useRef<{ x: number; z: number }>({ x: BUS_SEAT_OFFSET.x, z: BUS_SEAT_OFFSET.z });
  /** The opening's window seat (openingSeat.ts): sat in through the film, got up out of
   * after WAKE UP. Drawn as an offset from riderLocalOffsetRef, which stays in the aisle. */
  const openingSeatRef = useRef(createOpeningSeat());
  /** Frozen cabin-local start of the active alight path. Without this, the animation's
   * first tick jumped back to the authored seat even when the rider walked elsewhere. */
  /** The walk off the bus, planned when the doors open from where the rider stood. */
  const alightRouteRef = useRef<AlightRoute>(planAlightRoute({ x: BUS_SEAT_OFFSET.x, z: BUS_SEAT_OFFSET.z }));
  const walkCycleRef = useRef(0);
  // Last hint pushed to the HUD, so the per-frame proximity test only calls back
  // when the answer actually changes rather than 60 times a second.
  const hintRef = useRef<string | null>(null);
  const setHintRef = useRef<(hint: string | null) => void>(() => {});
  /** Whether the rider is in conversation with the bus driver — see onDriverDialogue. */
  const driverDialogueOpenRef = useRef(false);
  const driverErrandRef = useRef<DriverErrand>('none');
  /** When, on the animation clock, the rider was last found up and free with the errand due. */
  const driverHintFromRef = useRef<number | null>(null);
  const setDriverDialogueRef = useRef<(open: boolean) => void>(() => {});
  /** Whether the talk-to-the-driver prompt is up, as the last frame's proximity test found
   * it. E reads this rather than testing again, the way it reads campListenerRef. */
  const driverInReachRef = useRef(false);
  /** Whether the rider stands at the bus door with the GET OFF button up, where E gets off
   * as well. Written every frame beside driverInReachRef, from the same test the button uses. */
  const busDoorInReachRef = useRef(false);
  /** The walk up to a vehicle's door that E started, and what it gets into on arrival. */
  const approachRef = useRef<{ walk: ApproachWalk; to: 'car' | 'horse' } | null>(null);
  const riderRef = useRef<RiderState>({ squaring: null, weight: 0, aiming: 0, armed: 0, step: 0 });
  /** The ground's fall under the horse, radians, and where it was last read. */
  const horseSlopeRef = useRef({ slope: 0, x: Number.NaN, y: 0, z: 0, heading: 0 });
  const horseTurningRef = useRef(0);
  const adoptNearestHorseRef = useRef<() => void>(() => undefined);
  const seatScratchRef = useRef(new THREE.Vector3());
  /** Getting in or out of a vehicle as a sequence of boxman clips (vehicleMoves.ts): the
   * door, the seat, or the roll out of a moving one. */
  const vehicleMoveRef = useRef<VehicleMoveState | null>(null);
  /** Steps whichever of those is running, once a tick; set where the vehicles are in
   * scope. What it says the on-foot controller should do this tick (FootScriptTick). */
  const footScriptRef = useRef<(input: PlayerInputState, dt: number) => FootScriptTick>(() => NO_FOOT_SCRIPT);
  /** The camp in the woods, its per-pill line counters, and which pill (if any) is
   * currently close enough to talk to. The camp is built once and left standing: it is
   * one fixed place in the world, not something the stream produces. */
  const campRef = useRef<BonfireCampModel | null>(null);
  const campSeatsRef = useRef<CampSeat[]>([]);
  const campVoicesRef = useRef<CampVoiceState[]>(createCampVoices());
  const campListenerRef = useRef(-1);
  /** Re-seats the camp on the terrain of a freshly arrived snapshot. Held in a ref
   * because the loader closure is created before the scene is. */
  const placeCampRef = useRef<(data: WorldData) => void>(() => {});
  const sayRef = useRef<(line: string) => void>(() => {});
  /**
   * The drive is too far off its route to steer back onto it: the vehicle stands braked
   * (a lost drive's controls are a stop) while the planner finds a road from here to the
   * same destination, and then sets off along that. Called every tick it stays lost; only
   * the first asks. An answer for a drive that has since ended or been replaced is dropped.
   */
  const onAutoDriveLost = (x: number, z: number, heading: number) => {
    const drive = autoDriveRef.current;
    if (!drive) return;
    const asked = autoDriveRerouterRef.current.request(
      localToLngLat(WORLD_ORIGIN, { x, z }),
      heading,
      localToLngLat(WORLD_ORIGIN, autoDriveDestination(drive)),
      (result) => {
        if (autoDriveRef.current !== drive) return;
        if (!result.ok || result.path.length < 2) {
          clearAutoDrive();
          sayRef.current('No way back from here, manual control.');
          return;
        }
        autoDriveRef.current = rerouteAutoDrive(drive, result.path, result.signalStops);
        autoDriveArrivedRef.current = false;
        sayRef.current('Back on route.');
      },
    );
    if (asked === 'asking') {
      sayRef.current('Off route, finding a way back.');
    } else if (asked === 'out-of-tries') {
      clearAutoDrive();
      sayRef.current('Off route again, manual control.');
    }
  };
  const setModeRef = useRef<(mode: PlayerMode) => void>(() => {});
  // useFrame needs to set the player down on arrival, but the alight closure is
  // created inside the mount effect — same indirection loadWorldRef already uses.
  const alightRef = useRef<() => void>(() => {});
  /** Puts the player out of a car that has started to sink. Same indirection as alightRef:
   * useFrame decides when it happens, the mount effect owns the scene objects it needs. */
  const ejectFromSinkingCarRef = useRef<() => void>(() => {});
  const freecamPositionRef = useRef(new THREE.Vector3());
  const freecamYawRef = useRef(0);
  const freecamPitchRef = useRef(0);
  /** Set when freecam is entered, cleared by the first freecam frame, which is the only
   * place with a camera to copy — see the seeding block in useFrame. */
  const freecamSeedPendingRef = useRef(true);
  /** The follow camera's boom, held relative to the body it follows — see
   * followCamera.ts. Its key is cleared by the branches that place the camera directly,
   * so the next followed frame starts from wherever they left it. */
  const followCameraRef = useRef(createFollowCameraState());
  const followPoseRef = useRef(createFollowCameraPose());
  const boomOcclusionRef = useRef(createBoomOcclusionState());
  /** This frame's speed feel (see speedFeel.ts), and the FOV kick eased toward it — the
   * one piece of it with memory, so the lens does not twitch with every throttle tick. */
  const speedFeelRef = useRef(createSpeedFeel());
  const speedFovBoostRef = useRef(0);
  /** How far the player's lens has opened up for the bus's saloon, 0 to 1 (see
   * playerLensFov), eased so boarding and stepping off change the lens over a moment. */
  const cabinLensRef = useRef(0);
  /** The cinematic mode's director and the shot it last called (see cinematicDirector.ts). */
  const cinematicDirectorRef = useRef(createCinematicDirectorState());
  const openingFilmRef = useRef(createOpeningFilm());
  const openingSignRef = useRef<OpeningSign | null>(null);
  const openingSignPlaceRef = useRef<FilmSign | null>(null);
  const cinematicShotRef = useRef(createCinematicShot());
  /**
   * The one answer to "what is the surface here": the physics ground callback once the
   * world has built one — terrain plus every road deck, which is what a vehicle is
   * grounded on — and the terrain index alone before that exists.
   *
   * Stable across renders and defined once rather than per frame, since the camera asks it
   * every frame. Four older call sites in this file still spell the same fallback out
   * inline; they predate this and are left alone rather than widening the change.
   */
  const groundHeightAt = useCallback((x: number, z: number, maxHeight = Infinity) => (physicsRef.current
    ? physicsRef.current.groundHeightAt(x, z, maxHeight)
    : terrainHeightAtXZIndexed(x, z, terrainIndexRef.current)), []);
  /** What the follow camera's boom treats as a wall: building and bridge colliders only,
   * so the bus, the car and street furniture never shove the camera in. Defined once for
   * the same reason groundHeightAt is. Nothing to hit before the first build, or beyond
   * the collider radius, which is just the boom left alone. */
  const castBuildings = useCallback((origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number) => {
    const wall = physicsRef.current?.raycast(origin, direction, maxDistance, null, CATEGORY_BUILDINGS)?.distance ?? null;
    // The colliders stop at the eaves; a pitched roof above them hides the subject as well
    // as a wall does, so the camera asks the roofs too. See roofVolumes.ts.
    const roof = buildingLayerRef.current?.raycastRoofs(origin, direction, wall ?? maxDistance) ?? null;
    return roof ?? wall;
  }, []);
  /** Tree crowns along a ray, for the cinematic director's sightlines. Not part of the
   * boom's walls: a tree's collider is its trunk, and a boom pulled in under every canopy
   * in a park would be worse than the crown in the way. */
  const castTreeCrowns = useCallback((origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number) => {
    const crowns = worldRef.current?.getTreeCrowns() ?? null;
    return crowns ? castCrowns(crowns, origin, direction, maxDistance) : null;
  }, []);
  /** The bus's road ahead, for the cinematic director's roadside plants. Read only at a
   * cut, so the sample object it allocates is once per shot, not per frame. */
  const busRouteAhead = useCallback((ahead: number) => {
    const path = busPathRef.current;
    if (!path) return null;
    const sample = sampleRide(path, busTraveledRef.current + ahead);
    return { x: sample.point.x, z: sample.point.z, heading: sample.heading };
  }, []);
  /**
   * The counterparts for water. `waterSurfaceAt` is the height the sheet is drawn at, or
   * null where no water polygon covers the point; `waterBedAt` is the surface a body
   * standing there would be standing on — the deeper of the real terrain and the implied
   * shelving bed (see waterIndex.ts's WATER_OPEN_DEPTH), which on dry land is just the
   * ground. Both stable and defined once, for the same reason `groundHeightAt` is.
   */
  const waterSurfaceAt = useCallback(
    (x: number, z: number) => waterSampleAtXZ(x, z, waterIndexRef.current)?.surface ?? null,
    [],
  );
  /** Whether a point is open water, for the cinematic director, which will not plant a
   * camera in the harbour. */
  const isWaterAt = useCallback((x: number, z: number) => waterSurfaceAt(x, z) !== null, [waterSurfaceAt]);
  const waterDepthAt = useCallback(
    (x: number, z: number) => waterDepthAtXZ(x, z, waterIndexRef.current),
    [],
  );
  /**
   * Everything a playable body needs to know about the surface at (x, z): the height it
   * would stand on, and the water surface over it if there is one.
   *
   * The two are asked together because they are one answer, and the swim decision is the
   * gap between them. Inside a water polygon the standing height is the *implied bed*
   * (waterIndex.ts) rather than the physics ground: the physics ground runs on under
   * the lakes at their level, so reading it there would make every lake in the city
   * ankle-deep and nothing would ever swim. The bed rises to meet the surface, and
   * therefore the land, at the shoreline.
   *
   * A road or a deck clear of the surface is dry. The bare ground is not, however high: the
   * survey carries a quay's height a few metres out over the water beside it, where the
   * ground is not drawn, and a body would walk on air there.
   */
  const surfaceUnderBody = useCallback((x: number, z: number, feetY = Infinity) => {
    const water = waterSampleAtXZ(x, z, waterIndexRef.current);
    const ground = groundHeightAt(x, z, feetY + 0.3);
    if (!water) return { standY: ground, waterY: null as number | null };
    if (ground > water.surface + 0.1 && ground > terrainHeightAtXZIndexed(x, z, terrainIndexRef.current) + 0.01) {
      return { standY: ground, waterY: null as number | null };
    }
    // In a tunnel under the lake: dry, on the road.
    const tunnel = worldRef.current?.getTunnelFootprints()?.at(x, z) ?? null;
    if (isUnderTubeRoof(tunnel, terrainHeightAtXZIndexed(x, z, terrainIndexRef.current), feetY)) {
      return { standY: ground, waterY: null as number | null };
    }
    return { standY: water.surface - water.depth, waterY: water.surface };
  }, [groundHeightAt]);
  /**
   * What a boat floats in (boatMotion.ts): the water at a point, or null on land and where a
   * jetty stands over it. A deck higher than a gunwale is a bridge, and is gone under.
   */
  const boatWorldRef = useRef<BoatWorld>({
    waterAt: (x, z) => {
      const water = waterSampleAtXZ(x, z, waterIndexRef.current);
      if (!water) return null;
      const over = groundHeightAt(x, z, water.surface + BOAT_DECK_CLEARANCE);
      return over > water.surface + 0.12 && over > terrainHeightAtXZIndexed(x, z, terrainIndexRef.current) + 0.05 ? null : water;
    },
    groundAt: groundHeightAt,
    now: 0,
  });
  /** A horse, ridden or loose, wades the shallows and refuses the rest: see
   * HORSE_MAX_WADE_DEPTH. Without this it walked along the seabed, which the implied bed made
   * visible. */
  const horseCanStandAt = useCallback((point: { x: number; z: number }, y: number) => {
    const { standY, waterY } = surfaceUnderBody(point.x, point.z, y);
    return waterY === null || waterY - standY <= HORSE_MAX_WADE_DEPTH;
  }, [surfaceUnderBody]);
  /** Round walls, posts and parked cars, as the walker goes: without it a horse went through
   * a building as if it were not there. */
  const slideHorse = useCallback((point: { x: number; z: number }, y: number): { x: number; z: number } => {
    const physics = physicsRef.current;
    if (!physics) return { x: point.x, z: point.z };
    const { x, z } = resolveCharacterMovement(physics, y, point.x, point.z,
      HORSE_COLLIDER.radius, HORSE_COLLIDER.height, WALKER_SOLIDS, 0, false, 'marked', CATEGORY_CAR);
    return { x, z };
  }, []);
  /**
   * What an on-foot body with its feet at `feetY` stands on at (x, z) above the ground
   * itself, or null on open ground: the pitched roof drawn over a house's collider, the
   * flat top of a collider (see resolveCharacterSupport), or the tread of a doorstep.
   * Asked by the pill, the blob and the ball alike, so whichever form tops out a climb
   * stays up there.
   */
  const footingAboveGround = useCallback((x: number, z: number, feetY: number) => {
    const physics = physicsRef.current;
    const top = physics
      ? resolveCharacterSupport(
        physics, x, z, feetY, FOOTING_REACH,
        CATEGORY_BUILDINGS | CATEGORY_PROPS | CATEGORY_CAR | CATEGORY_BUS, CATEGORY_CAR,
      )
      : null;
    const roof = buildingLayerRef.current?.roofSurfaceAt(x, z, feetY) ?? null;
    // A doorstep or stoop has no collider (see doorstepSurfaceAt): its tread is footing.
    const step = worldRef.current?.doorstepSurfaceAt(x, z, feetY) ?? null;
    const placeStep = placesRef.current?.stepSurfaceAt(x, z, feetY) ?? null;
    let best = top;
    if (roof !== null && (best === null || roof > best)) best = roof;
    if (step !== null && (best === null || step > best)) best = step;
    if (placeStep !== null && (best === null || placeStep > best)) best = placeStep;
    return best;
  }, []);
  /**
   * One tick of the ball for whichever body is curled up (stepBallMotion), written back
   * onto that body. `heading` is the way the body faces, which its ball spins along.
   * Returns whether it went up a wall, which is what stamina drains on.
   */
  const rollBallTick = useCallback((
    body: THREE.Object3D,
    vertical: { verticalVelocity: number; grounded: boolean },
    heading: number,
    desiredX: number,
    desiredZ: number,
    pushing: boolean,
    dt: number,
  ) => {
    const world = ballWorldRef.current;
    if (!world) return false;
    const ball = ballRef.current;
    const step = stepBallMotion({
      x: body.position.x,
      y: body.position.y,
      z: body.position.z,
      verticalVelocity: vertical.verticalVelocity,
      grounded: vertical.grounded,
      climbing: ball.climbing,
    }, desiredX, desiredZ, pushing, staminaRef.current, world, dt);
    const dx = step.x - body.position.x;
    const dz = step.z - body.position.z;
    ball.rolled += rollAdvance(dx, dz, heading, step.risen);
    ball.climbing = step.climbing;
    body.position.set(step.x, step.y, step.z);
    vertical.verticalVelocity = step.verticalVelocity;
    vertical.grounded = step.grounded;
    velocityRef.current = Math.hypot(dx, dz) / dt;
    return step.climbing;
  }, []);
  const nightGlowMaterialsRef = useRef<THREE.MeshStandardMaterial[]>([]);
  const shadowTexelRef = useRef(0);
  const flashlightRef = useRef<THREE.SpotLight | null>(null);
  /** Real, shadow-casting lights in the street lamps nearest the player (lampLightRig.ts). */
  const lampRigRef = useRef<LampLightRig | null>(null);
  /** Fixed pool of real shadowless SpotLights shared across dynamic vehicles and trains. */
  const vehicleLightRigRef = useRef<VehicleLightRig | null>(null);
  /** Every spotlight above, in the scene only while one is wanted (nightLights.ts). */
  const nightLightsRef = useRef<NightLights | null>(null);
  /** What stands in for them at a low quality (fewLights.ts), and those that are the player's. */
  const fewLightsRef = useRef<FewLights | null>(null);
  const ownLightsRef = useRef<readonly THREE.SpotLight[]>([]);
  /** The procedural car's headlight toggle (on by default, switched with L while driving). */
  const carHeadlightsRef = useRef(true);
  const busBrakingRef = useRef(false);
  /** Frames until the moving bodies are next given the lamp-shadow layer: a spawned
   * vehicle, or the boxman loading into the pill, comes in with only the default one. */
  const lampLayerCountdownRef = useRef(0);
  /** Scratch vector for projecting the ENTER button's anchor, reused every frame. */
  const enterButtonAnchorRef = useRef(new THREE.Vector3());
  /** Scratch for a floating button's anchor in clip space, reused every frame. */
  const floatingClipRef = useRef(new THREE.Vector4());
  /** The cinematic-to-follow hand-over in progress, if any (cameraBlend.ts). */
  const cameraBlendRef = useRef<CameraBlend | null>(null);
  /** Set by setCamera on leaving cinematic, consumed by the next frame, which is the one
   * that still has the cinematic pose on the camera to start the blend from. */
  const cameraBlendPendingRef = useRef(false);
  const flashlightAimRef = useRef(new THREE.Vector3());
  /** Where the fog is heading, derived from the effective building draw distance. The
   * scene's own density eases toward it — see FOG_TAU. */
  const fogDensityTargetRef = useRef(FOG_DENSITY);
  const weatherRef = useRef<Readonly<Weather>>(WEATHERS.fair);
  const rainRef = useRef<Rain | null>(null);
  const shadowTargetRef = useRef(new THREE.Vector3());
  /** Scratch for the snapped candidate target, reused so the "did it move enough to
   * matter" check below doesn't allocate every frame. */
  const shadowCandidateRef = useRef(new THREE.Vector3());
  /** The heading sector the shadow frustum leads along (see shadowLead), kept from frame
   * to frame for its hysteresis, and scratch for the camera heading and the led focus. */
  const shadowLeadSectorRef = useRef(NO_SHADOW_LEAD);
  /** Where the shadow map is centred before its lead; see resolveShadowFocus. */
  const shadowFocusRef = useRef(new THREE.Vector3());
  const shadowHeadingRef = useRef(new THREE.Vector3());
  const shadowLedFocusRef = useRef(new THREE.Vector3());
  /** Baking: renderer.shadowMap.autoUpdate is off (see Canvas onCreated), so nothing
   * re-renders the shadow map unless this is true for at least one frame. Starts true
   * so the very first frame still gets a shadow pass. Set whenever something that
   * actually invalidates the map happens — see applyTimeOfDay, applyRenderOptions, and
   * the recentre check in useFrame. */
  const shadowNeedsUpdateRef = useRef(true);
  /** The next shadow map is due, and may be drawn ahead (StaticShadowCache.moveTo). */
  const shadowAgainRef = useRef(false);
  const shadowNextRef = useRef(new THREE.Vector3());
  /** propPoseRevision() as of the last shadow pass: a prop moved since is a change to the
   * still city the sun's shadow cache keeps. */
  const shadowPropPosesRef = useRef(-1);
  /** The moving bodies' poses as the shadow map was last drawn with them, and the list
   * they are gathered into each frame (reused). See shadowCasterMotion.ts. */
  const shadowCasterTrackerRef = useRef(createShadowCasterTracker());
  const shadowCastersRef = useRef<(THREE.Object3D | null)[]>([]);
  /** The world.revision() the shadow map was last drawn against: a build swapped in since
   * (streamed geometry settling within shadow range) forces one more shadow update. */
  const shadowWorldRevisionRef = useRef(-1);
  /** Last frame's pill shadow-casting state (see PERSON_FADE.shadowFade below) — flipping
   * castShadow on a mesh changes what the baked shadow map should contain even when the
   * frustum itself hasn't moved. */
  const personCastsShadowRef = useRef(false);
  /** The smoothed length of a frame, in seconds, or 0 before the first. */
  const frameSecondsRef = useRef(0);
  const lastAreaRef = useRef<string | null>(null);
  const areaTrackerRef = useRef(createAreaTracker());
  const keysRef = useRef(new Set<string>());
  const labelsRef = useRef<WorldLabel[]>([]);
  const currentDataRef = useRef<WorldData | null>(null);
  /** The snapshot as the map gave it, before the world generation settings thinned or
   * scaled it into currentDataRef, so a change of setting can start again from the map. */
  const rawDataRef = useRef<WorldData | null>(null);
  /** The settings currentDataRef was generated with. */
  const generatedWithRef = useRef<WorldGeneration>(DEFAULT_WORLD_GENERATION);
  const activeSourceRef = useRef<WorldSource>('maplibre');
  const streamAnchorRef = useRef(new THREE.Vector2(0, 0));
  /** Where the player was, and the centre loaded round, at the last restream: shouldRestream's hysteresis. */
  const restreamPositionRef = useRef<LocalPoint | null>(null);
  const restreamCentreRef = useRef<LocalPoint | null>(null);
  /** Whether the world was last handed the system log's sink (see ThreeWorld.setLogSink). */
  const worldLoggingRef = useRef(false);
  /** The bus ride's phase as last logged. */
  const loggedBusPhaseRef = useRef<string | null>(null);
  const lastStreamCheckRef = useRef(0);
  /** How fast the world's anchor moves, which the builder's share of a frame rises with. */
  const groundSpeedRef = useRef(createGroundSpeed());
  /** What this frame's builder took past the base budget, for the render budget to discount. */
  const buildExtraMsRef = useRef(0);
  const lastVisibilityCheckRef = useRef(0);
  const generationRef = useRef(0);
  const activeControllerRef = useRef<AbortController | null>(null);
  const disposedRef = useRef(false);
  const loadWorldRef = useRef<(
    source: WorldSource,
    center: { lng: number; lat: number },
    streaming: boolean,
    corridor?: WorldDataCorridor,
    teleport?: boolean,
  ) => void>(() => {});
  const lastLoadRef = useRef<{
    source: WorldSource;
    center: { lng: number; lat: number };
    streaming: boolean;
    corridor?: WorldDataCorridor;
  } | null>(null);
  /** The ground grid the latest world load asked for (groundGridKey), null for none.
   * Turning Hills up from 0 reloads the world when it asked for none, since that snapshot
   * has none to raise, and a quality whose grid differs reloads it onto that grid. */
  const groundRequestedRef = useRef<string | null>(null);
  /** The first world's load-stage marks (performance/loadMarks.ts): set once, never per
   * stream or teleport. */
  const firstLoadMarksRef = useRef<'pending' | 'loading' | 'done'>('pending');
  const pendingReadyRef = useRef<{ request: number; status: RuntimeStatus } | null>(null);
  /**
   * Whether the scene is drawn this frame. Not while a world loads under the curtain: there
   * the canvas is under the curtain and the black opening veil (or, on the title screen, the
   * title's backdrop over a world that is not there yet), and every frame drawn of a world
   * half assembled was the GPU's and, under software rendering, the CPU's time the build
   * could have had. Measured headless, those frames took the build's share of the main
   * thread down to a third. The frame loop itself still runs: input, the warm-up and the
   * build's progress go on; only the draw is skipped, and the canvas keeps its last picture.
   */
  const drawWorldRef = useRef(true);
  const lastCurtainFrameAtRef = useRef(-Infinity);
  const worldReadyRef = useRef(false);
  const lastBuildProgressAtRef = useRef(0);
  /** Whether the load under the curtain has its ground in the scene (RuntimeStatus.groundShown). */
  const groundShownRef = useRef(false);
  /** Whether the load in flight is a teleport's (loadWorldUnder), until its world commits. */
  const teleportLoadRef = useRef(false);
  const lastPreviewFrameAtRef = useRef(0);
  /** The wait before the next preview frame (PREVIEW_DRAW_SHARE). */
  const previewFrameGapRef = useRef(PREVIEW_FRAME_INTERVAL_MS);
  /** Draw calls of the last preview frame, and whether it was the first with a new layer. */
  const previewCallsRef = useRef(0);
  const previewGainedRef = useRef(false);
  /**
   * The opening ride runs exactly once per runtime, whatever happens to it: 'pending'
   * until the first world is on screen, 'running' while the route is being resolved,
   * 'done' from the moment the player is aboard — or from the moment the attempt fails,
   * so a network hiccup at startup does not re-trigger it on the next streamed world.
   */
  /** `deferred` is a first world up with the ride held back for NEW GAME (startOpeningRide). */
  const openingRidePhaseRef = useRef<'pending' | 'deferred' | 'running' | 'done'>('pending');
  /** Whether the opening ride is holding the camera on the cinematic director until X or
   * WAKE UP — see openingCinematic.ts. */
  const openingHoldRef = useRef<OpeningHold>('idle');
  /** The hold as last announced through onOpeningHold. */
  const announcedHoldRef = useRef(false);
  const openingRideControllerRef = useRef<AbortController | null>(null);
  /** Handle for the curtain's timer-driven build loop, 0 when it is not scheduled. */
  const curtainPumpTimerRef = useRef(0);
  const compileStagedRef = useRef<(object: THREE.Object3D) => void>(() => {});
  /** Finishes what compileStaged starts, outside the frame that would draw with it. */
  const programPrimerRef = useRef<ProgramPrimer | null>(null);
  const programGateRef = useRef<ProgramGate | null>(null);
  /** The colour grade, bloom, grain and aberration pass (postEffects.ts), made on first use
   * since applyRenderOptions can come before any effect of this component has run. */
  const postRef = useRef<PostPipeline | null>(null);
  const postPipelineRef = useRef((): PostPipeline => {
    postRef.current ??= createPostPipeline(gl);
    return postRef.current;
  });
  useEffect(() => () => {
    postRef.current?.dispose();
    postRef.current = null;
  }, []);
  /** The start-up shader warm-up (shaderWarmup.ts): requested by the first world load,
   * then kept for the session, since its materials are what hold the programs. */
  const shaderWarmupRef = useRef<{
    phase: 'idle' | 'requested' | 'running' | 'done';
    warmup: ShaderWarmup | null;
    timer: number;
  }>({ phase: 'idle', warmup: null, timer: 0 });
  /** Returns true if it took ownership of the loading curtain — see its definition. */
  const beginOpeningRideRef = useRef<(readyStatus: RuntimeStatus) => boolean>(() => false);
  /** Test-only seam (see busRiderDebugBridge.ts): starts a bus ride along a road already
   * present in the loaded world data, bypassing the opening ride's own corridor fetch
   * and long-distance pathfinding. Only reachable through the ?dev=1-gated debug bridge,
   * never from normal play. Returns true if it managed to board. */
  const debugBoardBusRef = useRef<() => boolean>(() => false);
  /** The debug bridge's teleport: applyTeleport, which is only defined once the scene is. */
  const debugTeleportRef = useRef<(lng: number, lat: number) => void>(() => {});
  /** Off the ridden train (alightTrain), defined with placePerson once the scene is. */
  const alightTrainRef = useRef<(anywhere: boolean) => boolean>(() => false);
  /** The tunnel bridge's standIn, defined with placePerson once the scene is. */
  const debugStandInRef = useRef<(x: number, y: number, z: number, heading: number) => boolean>(() => false);
  const debugLookFromRef = useRef<(x: number, y: number, z: number, yaw: number, pitch: number) => void>(() => undefined);
  /** Set by the debug bridge's sendBusAway: the departing bus counts as out of sight. */
  const debugBusAwayRef = useRef(false);
  /** Last street name the bus resolved. Held so the saloon sign shows the road it is on
   * rather than blanking to a placeholder every time the bus passes between two label
   * points, which on a long way is most of the time. */
  const lastBusStreetRef = useRef<string | null>(null);
  /** Same, for the destination blind on the front of the bus. */
  const lastBusDestinationRef = useRef<string | null>(null);
  const preloadControllerRef = useRef<AbortController | null>(null);
  /** Where the snapshot last preloaded is centred, for the restream to load the same one. */
  const preloadCenterRef = useRef<{ x: number; z: number } | null>(null);
  /** Where the next one would have been centred at the last check. */
  const predictedCenterRef = useRef<{ x: number; z: number } | null>(null);
  const lastPreloadKeyRef = useRef('');
  /** Traveled distance the last bus-route corridor leg was fetched from — see
   * nextRideCorridorLeg. Reset on every new ride so its first leg fetches promptly
   * rather than inheriting a huge "already covered" distance from the previous one. */
  const busCorridorFetchedAtRef = useRef(Number.NEGATIVE_INFINITY);
  const inspectorRef = useRef<WorldInspector | null>(null);


  useEffect(() => {
    const worldDataCache = worldDataCacheRef.current;
    scene.background = new THREE.Color(FOG_COLOR);
    scene.fog = createSkyFog(FOG_COLOR, FOG_DENSITY, WORLD_EXPOSURE);

    const carModel = createCar();
    const car = carModel.group;
    carRef.current = car;
    // What the camera and the streaming follow until the player is placed (standAtStart).
    car.position.set(control.start.point.x, 0, control.start.point.z);
    carModelRef.current = carModel;
    // In the scene before it is spawned, hidden, so its headlights are already counted
    // when the lit programs compile (setCarShown).
    setCarShown(carModel, carSpawnedRef.current);
    scene.add(car);
    if (carSpawnedRef.current && isDevModeEnabled()) pushLog('info', 'load', 'car model ready');

    const busModel = createBusModel();
    const { group: bus } = busModel;
    busModelRef.current = busModel;
    bus.userData[INSPECTION_USER_DATA_KEY] = {
      id: 'runtime:bus', category: 'vehicle', title: 'Bus', source: 'runtime', properties: { kind: 'bus' },
    } satisfies WorldInspectionRecord;
    setBusShown(busModel, false);
    busRef.current = bus;
    scene.add(bus);
    if (isDevModeEnabled()) pushLog('info', 'load', 'bus model ready');

    /**
     * The phone's torch. One spotlight, parked at the camera and re-aimed down its view
     * direction every frame it is on — a torch you hold is a torch that points where you
     * are looking, and driving it from the camera rather than from the player's body is
     * what makes that true in every camera mode including freecam.
     *
     * Three's forward renderer charges every MeshStandardMaterial fragment in the scene
     * for each active light, so this is switched fully off (intensity 0) rather than
     * dimmed whenever the phone is shut — see FLASHLIGHT_INTENSITY.
     */
    const flashlight = new THREE.SpotLight(0xf6f2e4, 0, 42, Math.PI / 9, 0.42, 1.2);
    flashlight.name = 'player:flashlight';
    flashlight.castShadow = false;
    flashlightRef.current = flashlight;
    scene.add(flashlight, flashlight.target);
    // Added with the rest of the scene's lights, before the first frame and the shader
    // warm-up: a light added later would recompile every program in the scene.
    const lampRig = createLampLightRig();
    lampRig.attach(scene);
    lampRigRef.current = lampRig;
    const vehicleLightRig = createVehicleLightRig();
    vehicleLightRig.attach(scene);
    vehicleLightRigRef.current = vehicleLightRig;

    const { group: person, figure: personFigure, materials: personMaterials } = createPersonModel();
    person.userData[INSPECTION_USER_DATA_KEY] = {
      id: 'runtime:player', category: 'player', title: 'Player', source: 'runtime', properties: { kind: 'boxman' },
    } satisfies WorldInspectionRecord;
    person.visible = false;
    personRef.current = person;
    personFigureRef.current = personFigure;
    // The pill's ball fades in with it: every appearance the pill makes is a fade-in, and
    // one made curled up is no exception.
    const personBall = createBallModel(PILL_BALL);
    person.add(personBall.group);
    personBallRef.current = personBall;
    personMaterialsRef.current = [...personMaterials, ...personBall.materials];
    scene.add(person);
    // The boxman grows into the pill's figure group, so curling up into the ball shrinks it
    // just as it shrank the capsule. The capsule and its visor go once it is in: the pill
    // was only ever the stand-in. Any other character (characterCatalog.ts) grows in the same
    // way, since every one of them is the boxman's skeleton under another skin.
    let characterLoad = 0;
    let characterShown: CharacterId | null = null;
    let characterWanted: CharacterId | null = null;
    const applyCharacter = (id: CharacterId) => {
      if (id === characterWanted) return;
      characterWanted = id;
      // Numbered, so a slow load overtaken by a later choice is thrown away when it lands
      // rather than swapping in a body the player has already moved past.
      const load = ++characterLoad;
      loadBoxmanModel(CHARACTERS[id].url).then((model) => {
        if (disposedRef.current || load !== characterLoad) {
          model.dispose();
          return;
        }
        for (const child of personFigure.children) child.visible = false;
        // The old body comes off only now that the new one is here: the walker is never
        // without one, and the swap is a single frame.
        const previous = boxmanRef.current;
        if (previous) {
          personFigure.remove(previous.group);
          previous.dispose();
        }
        personFigure.add(model.group);
        boxmanRef.current = model;
        characterShown = id;
        // The stride picks up where the old body left it: the animator's state is the
        // walker's, not the model's, so the next frame plays the same clip on the new one.
        const pose = boxmanAnimatorRef.current;
        model.play(pose.clip, 1);
        // Solid and fading are two programs. Both are compiled now, or the frame in which the
        // walker first turns solid stops for the second. One pass while fading: three gives a
        // see-through, two-sided material two otherwise, and a third program with them.
        for (const material of model.materials) {
          material.forceSinglePass = true;
          material.transparent = false;
        }
        compileStagedRef.current(model.group);
        // Fades in with the walker's next appearance, from the opacity the walker has now.
        for (const material of model.materials) {
          material.transparent = personFadeRef.current < 1;
          material.opacity = personFadeRef.current;
          material.needsUpdate = true;
        }
        const record = person.userData[INSPECTION_USER_DATA_KEY] as WorldInspectionRecord | undefined;
        if (record?.properties) record.properties.kind = id;
        if (isDevModeEnabled()) pushLog('info', 'load', `${id} model ready`);
      }).catch((error: unknown) => {
        console.error(`[terminalvelocity] ${id} model failed to load`, error);
        // Left wanting it, a second choice of the same body would be ignored for good.
        if (load === characterLoad) characterWanted = characterShown;
      });
    };
    applyCharacter(controlRef.current.character);

    // The blob's GLB decodes asynchronously (see blobModel.ts), so the group it will be
    // parented into is added to the scene empty and hidden now, and the character mesh
    // grows into it whenever the load finishes — which may be well after this frame.
    const blob = new THREE.Group();
    blob.name = 'blob';
    blob.userData[INSPECTION_USER_DATA_KEY] = {
      id: 'runtime:blob', category: 'player', title: 'Player', source: 'runtime', properties: { kind: 'blob' },
    } satisfies WorldInspectionRecord;
    blob.visible = false;
    blobRef.current = blob;
    // Built with the group rather than with the GLB, so curling up does not wait on the load.
    const blobBall = createBallModel(BLOB_BALL);
    blob.add(blobBall.group);
    blobBallRef.current = blobBall;
    scene.add(blob);

    const itemModel = createStaminaItemModel();
    itemModelRef.current = itemModel;
    scene.add(itemModel.mesh);

    const trains = createTrainLayer();
    trainsRef.current = trains;
    scene.add(trains.group);
    const trainSeat = new THREE.Object3D();
    trainSeat.name = 'train-seat';
    trainSeatRef.current = trainSeat;
    scene.add(trainSeat);

    const phonePickup = createPhonePickupModel();
    phonePickup.group.position.set(PHONE_PICKUP_POINT.x, 0, PHONE_PICKUP_POINT.z);
    phonePickup.group.visible = false;
    phonePickupRef.current = phonePickup;
    scene.add(phonePickup.group);
    const gpsPickup = createGpsPickupModel();
    gpsPickup.group.position.set(GPS_PICKUP_POINT.x, 0, GPS_PICKUP_POINT.z);
    gpsPickup.group.visible = false;
    gpsPickupRef.current = gpsPickup;
    scene.add(gpsPickup.group);
    // Only while the form can be entered: nobody could see it otherwise. The horse is gated
    // the same way.
    if (PLAYER_FORMS.blob) {
      if (isDevModeEnabled()) pushLog('info', 'load', 'blob character model: fetching');
      loadBlobModel().then((model) => {
        if (disposedRef.current) return;
        blob.add(model.group);
        blobModelRef.current = model;
        blobReadyRef.current = true;
        if (isDevModeEnabled()) pushLog('info', 'load', 'blob character model ready');
      }).catch((error: unknown) => {
        console.error('[terminalvelocity] blob character model failed to load', error);
      });
    }

    // Keep a detached placeholder because the frame loop shares positioning and camera
    // paths across player modes. Loading and scene placement stay off with the feature.
    const horse = new THREE.Group();
    horse.name = 'horse';
    horse.userData[INSPECTION_USER_DATA_KEY] = {
      id: 'runtime:horse', category: 'player', title: 'Horse', source: 'runtime', properties: { kind: 'horse' },
    } satisfies WorldInspectionRecord;
    horseRef.current = horse;
    herdRef.current = createHorseHerd(scene);
    const wildlife = createWildlife();
    scene.add(wildlife.group);
    wildlifeRef.current = wildlife;
    if (HORSE_ENABLED) {
      scene.add(horse);
      if (isDevModeEnabled()) pushLog('info', 'load', 'horse model: fetching');
      (horseLoadRef.current = loadHorseModel(FIRST_HORSE_SEED)).then((model) => {
        if (disposedRef.current) return;
        horse.add(model.group);
        horseModelRef.current = model;
        horseReadyRef.current = true;
        if (isDevModeEnabled()) pushLog('info', 'load', 'horse model ready');
      }).catch((error: unknown) => {
        console.error('[terminalvelocity] horse model failed to load', error);
      });
    }

    // The camp in the woods. Built once at mount rather than per stream: it is a fixed
    // authored place (see CAMP_LOCATION), so nothing about it depends on which tiles
    // happen to be loaded — only its ground height does, and that is re-read below when
    // world data arrives.
    // Not built at all while it is switched off (CAMP_ENABLED): with no camp, nobody is in
    // range to LISTEN to and the frame loop's camp steps have nothing to do.
    const camp = CAMP_ENABLED ? createBonfireCamp((campSeatsRef.current = campLayout())) : null;
    const campLocal = lngLatToLocal(WORLD_ORIGIN, CAMP_LOCATION);
    if (camp) {
      camp.group.position.set(campLocal.x, 0, campLocal.z);
      camp.pills.forEach((pill, index) => {
        pill.userData[INSPECTION_USER_DATA_KEY] = {
          id: `runtime:bonfire-pill:${index}`,
          category: 'object',
          title: 'A pill',
          source: 'runtime',
          // Deliberately uninformative. The inspector is a debug readout everywhere else in
          // this world; here it is one more thing that declines to answer.
          properties: { kind: 'pill', warmth: 'yes', name: '—', answer: 'not for you' },
        } satisfies WorldInspectionRecord;
      });
      campRef.current = camp;
      scene.add(camp.group);
      if (isDevModeEnabled()) pushLog('info', 'load', `bonfire camp built (${camp.pills.length} seats)`);
    }

    const drawnCount = (name: string) => {
      const object = scene.getObjectByName(name);
      if (object instanceof THREE.InstancedMesh) return object.count;
      return object instanceof THREE.Mesh ? object.geometry.getAttribute('position').count : 0;
    };
    const disposeTunnelDebugBridge = installTunnelDebugBridge({
      tubes: () => {
        const plan = worldRef.current?.getTunnelPlan() ?? null;
        const profiles = worldRef.current?.getRoadElevationProfiles();
        if (!plan || !profiles) return [];
        return plan.runs.filter((run) => run.kind === 'tube').flatMap((run) => {
          const profile = profiles.get(run.roadId);
          if (!profile) return [];
          const along = (run.from + run.to) / 2;
          const at = profile.samples.reduce((best, sample) => (Math.abs(sample.distanceAlong - along) < Math.abs(best.distanceAlong - along) ? sample : best));
          const y = roadElevationAtPoint(at.point.x, at.point.z, profiles, 0, at.height + 0.5) ?? at.height;
          const index = profile.samples.indexOf(at);
          const a = profile.samples[Math.max(0, index - 1)].point;
          const b = profile.samples[Math.min(profile.samples.length - 1, index + 1)].point;
          const heading = Math.atan2(b.x - a.x, b.z - a.z);
          return [{ roadId: run.roadId, x: at.point.x, y, z: at.point.z, terrain: terrainHeightAtXZIndexed(at.point.x, at.point.z, terrainIndexRef.current), heading }];
        });
      },
      ends: () => (worldRef.current?.getTunnelPlan()?.ends ?? []).map((end) => ({
        kind: end.kind, x: end.centre.x, y: end.floor, z: end.centre.z, across: { x: end.across.x, z: end.across.z },
        ceiling: end.ceiling, roadId: end.roadId, ...(end.cover ? { cover: end.cover } : {}),
        ...(end.throat ? { throat: { depth: end.throat.depth, inward: { x: end.throat.inward.x, z: end.throat.inward.z } } } : {}),
      })),
      terrainAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndexRef.current),
      groundAt: (x, z, maxHeight) => physicsRef.current?.groundHeightAt(x, z, maxHeight) ?? terrainHeightAtXZIndexed(x, z, terrainIndexRef.current),
      drawn: (name) => drawnCount(name),
      track: () => {
        const count = drawnCount;
        const rails = scene.getObjectByName('world:rail-rails');
        const player = personRef.current?.position;
        let nearestRail = Infinity;
        if (rails instanceof THREE.Mesh && player) {
          const position = rails.geometry.getAttribute('position');
          for (let vertex = 0; vertex < position.count; vertex += 1) {
            nearestRail = Math.min(nearestRail, Math.hypot(position.getX(vertex) - player.x, position.getZ(vertex) - player.z));
          }
        }
        return { bed: count('world:rail-bed'), rails: count('world:rail-rails'), sleepers: count('world:rail-sleepers'), nearestRail };
      },
      standIn: (x, y, z, heading) => debugStandInRef.current(x, y, z, heading),
      lookFrom: (x, y, z, yaw, pitch) => debugLookFromRef.current(x, y, z, yaw, pitch),
      trains: () => {
        const layer = trainsRef.current;
        const all = layer?.everywhere() ?? [];
        const describe = (car: TrainCarPlacement | undefined) => (car
          ? { runId: car.runId, train: car.train, car: car.car, kind: car.kind, x: car.x, y: car.y, z: car.z, atStop: car.atStop, yaw: car.yaw }
          : null);
        const ridden = layer?.riddenCars() ?? [];
        return {
          shown: layer?.placements().length ?? 0,
          all: all.length,
          stopped: all.filter((car) => car.atStop).length,
          // A moving one, to watch it move: one standing at a station would not.
          first: describe(all.find((car) => !car.atStop) ?? all[0]),
          standing: describe(all.find((car) => car.atStop)),
          ridden: describe(ridden[ridden.length - 1]),
          bodies: trainBodiesRef.current?.bodies().length ?? 0,
        };
      },
      trainCar: (runId, train, car) => {
        const found = trainsRef.current?.everywhere().find((placed) => placed.runId === runId && placed.train === train && placed.car === car);
        return found ? { runId, train, car, kind: found.kind, x: found.x, y: found.y, z: found.z, atStop: found.atStop, yaw: found.yaw } : null;
      },
    });
    const describeVehicle = (vehicle: GtaVehicle) => ({
      id: vehicle.id,
      model: vehicle.modelFile ?? '',
      x: vehicle.body.position.x,
      y: vehicle.body.position.y,
      z: vehicle.body.position.z,
      heading: bodyHeading(vehicle.body),
      speed: vehicle.body.linearVelocity.length(),
      wrecked: vehicle.wrecked,
    });
    const disposeTrafficDebugBridge = installTrafficDebugBridge({
      count: () => trafficVehiclesRef.current.length,
      tracks: () => tireTracksRef.current?.laid() ?? 0,
      list: () => trafficVehiclesRef.current.map(describeVehicle),
      boats: () => [...boatsRef.current.values()].map(describeVehicle),
      board: (id) => {
        const vehicle = allGtaVehicles().find((candidate) => candidate.id === id);
        const entrance = vehicle?.metadata.seats.find((seat) => seat.driver)?.entrances[0];
        const person = personRef.current;
        if (!vehicle || !entrance || !person || controlRef.current.mode !== 'foot') return false;
        const door = occupantWorldPose(vehicle.body, entrance.position, entrance.quaternion).position;
        const settled = settleOnSurface(door.x, door.z);
        person.position.set(door.x, settled.y, door.z);
        if (personBodyRef.current) personBodyRef.current.position.copy(person.position);
        previousPersonPointRef.current.copy(person.position);
        applyToggleVehicle();
        return (controlRef.current.mode as PlayerMode) === 'vehicle';
      },
      riderFit: () => {
        const current = vehicleInteractionRef.current;
        const person = personRef.current;
        if (!current || !person || current.vehicle.kind !== 'traffic') return null;
        const { vehicle } = current;
        vehicle.group.updateMatrixWorld(true);
        person.updateMatrixWorld(true);
        // Both measured in the car's frame, so a car parked on a slope still compares
        // head height with roof height rather than with world height.
        const toCar = new THREE.Matrix4().copy(vehicle.group.matrixWorld).invert();
        // Vertex by vertex, in the car's frame: a world box carried into a turned car's frame
        // grows by the turn, and a skinned mesh's own box is its standing bind pose.
        const vertex = new THREE.Vector3();
        const boxInCar = (root: THREE.Object3D) => {
          const out = new THREE.Box3();
          root.traverse((node) => {
            if (!(node instanceof THREE.Mesh) || !node.visible) return;
            const toCarFromMesh = new THREE.Matrix4().multiplyMatrices(toCar, node.matrixWorld);
            const count = node.geometry.attributes.position?.count ?? 0;
            for (let i = 0; i < count; i++) out.expandByPoint(node.getVertexPosition(i, vertex).applyMatrix4(toCarFromMesh));
          });
          return out;
        };
        const carBox = vehicle.group.children[0] ? boxInCar(vehicle.group.children[0]) : new THREE.Box3();
        const riderBox = boxInCar(person);
        return {
          model: vehicle.modelFile ?? '', headY: riderBox.max.y, feetY: riderBox.min.y,
          roofY: carBox.max.y, floorY: carBox.min.y, seatY: current.state.seat.position.y, phase: current.state.phase,
        };
      },
    });
    const disposePlaceDebugBridge = installPlaceDebugBridge({
      places: () => placesRef.current?.summary() ?? [],
      prompt: () => placeSpotRef.current?.prompt ?? null,
      inside: () => {
        const at = personRef.current?.position;
        return !!at && !!placesRef.current?.insideAt(at.x, at.y, at.z);
      },
      stamina: () => ({ current: staminaRef.current.current, max: staminaRef.current.max }),
    });
    const disposeBusRiderDebugBridge = installBusRiderDebugBridge({
      read: (): TerminalVelocityBusRiderSnapshot | null => {
        const bus = busRef.current;
        const activePerson = personRef.current;
        if (!bus || !activePerson) return null;
        return {
          phase: busLifecycleRef.current.phase,
          mode: controlRef.current.mode,
          bus: { x: bus.position.x, z: bus.position.z, rotationY: bus.rotation.y },
          person: { x: activePerson.position.x, z: activePerson.position.z, heading: activePerson.rotation.y },
          herd: herdRef.current?.states().map(({ x, y, z, heading, speed, dead }) => ({ x, y, z, heading, speed, dead })) ?? [],
          wildlife: wildlifeRef.current?.states() ?? [],
          horse: horseReadyRef.current ? (() => {
            const hs = horseStateRef.current;
            const saddle = horseModelRef.current;
            const hips = boxmanRef.current?.group.getObjectByName('body_IK');
            const at = new THREE.Vector3();
            saddle?.frame.updateWorldMatrix(true, false);
            const seat = saddle ? saddle.frame.localToWorld(saddle.seat(at)).toArray() : [hs.x, hs.y, hs.z];
            return {
              vy: hs.vy, seed: horseSelfRef.current.seed,
              mode: hs.mode, gait: hs.gait, speed: hs.speed, position: [hs.x, hs.y, hs.z], heading: hs.heading, seat,
              hips: hips && person.visible ? hips.getWorldPosition(at).toArray() : null,
            };
          })() : null,
          riderLocal: { x: riderLocalOffsetRef.current.x, z: riderLocalOffsetRef.current.z },
          simSeconds: simTicksRef.current * SIMULATION.fixedDt,
          insideBus: insideBusRef.current,
          seat: openingSeatRef.current.phase,
          camera: (() => {
            const { position, quaternion } = get().camera;
            const fromRider = position.clone().sub(activePerson.position).applyAxisAngle(new THREE.Vector3(0, 1, 0), -bus.rotation.y);
            const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion).applyAxisAngle(new THREE.Vector3(0, 1, 0), -bus.rotation.y);
            return {
              mode: controlRef.current.cameraMode, blend: cameraBlendRef.current?.elapsed ?? null,
              shot: cinematicShotRef.current.kind, fromRider: fromRider.toArray(), forward: forward.toArray(),
            };
          })(),
          crtTelevision: crtTelevisionRef.current && crtSedanRef.current ? {
            position: crtTelevisionRef.current.body.position.toArray(),
            facing: (({ x, z }) => [x, z])(new THREE.Vector3(0, 0, 1).applyQuaternion(crtTelevisionRef.current.body.quaternion)),
            upright: new THREE.Vector3(0, 1, 0).applyQuaternion(crtTelevisionRef.current.body.quaternion).y,
            sedanId: crtSedanRef.current.id,
          } : null,
          vehicles: gtaVehiclesRef.current.map((vehicle) => ({
            id: vehicle.id, kind: vehicle.kind,
            position: vehicle.body.position.toArray(),
            entrances: vehicle.metadata.seats.filter((seat) => seat.driver).flatMap((seat) => seat.entrances.map((entrance) =>
              occupantWorldPose(vehicle.body, entrance.position, entrance.quaternion).position.toArray())),
            doors: vehicle.doors.map((door) => door.opening),
            gear: vehicle.sedan.gear,
            speed: vehicle.body.linearVelocity.length(),
            // 1 standing level: the y of the body's own up.
            upright: _cabinFacing.set(0, 1, 0).applyQuaternion(vehicle.body.quaternion).y,
            camper: vehicle.camper ? {
              door: camperDoorPoint(vehicle).toArray(),
              entryDoor: vehicle.camper.entryDoor.opening,
              hatch: vehicle.camper.hatch.opening,
              television: televisionRef.current?.vehicle === vehicle,
            } : null,
          })),
          cabin: camperCabinRef.current ? {
            vehicleId: camperCabinRef.current.vehicle.id,
            phase: camperCabinRef.current.occupant.phase,
            local: camperCabinRef.current.occupant.position.toArray(),
            heading: camperCabinRef.current.occupant.heading,
            action: cabinAction(camperCabinRef.current.occupant),
            onRoof: camperCabinRef.current.occupant.onRoof,
            station: cabinStationRef.current,
          } : null,
          interaction: vehicleInteractionRef.current ? {
            vehicleId: vehicleInteractionRef.current.vehicle.id,
            phase: vehicleInteractionRef.current.state.phase,
            clip: vehicleInteractionRef.current.state.clip,
            visible: activePerson.visible,
          } : null,
          ball: {
            active: ballRef.current.active,
            climbing: ballRef.current.climbing,
            rolled: ballRef.current.rolled,
            feetY: (controlRef.current.mode === 'blob' ? blobRef.current ?? activePerson : activePerson).position.y,
            stamina: staminaRef.current.current,
            staminaMax: staminaRef.current.max,
            items: itemsRef.current.placed.length,
            itemKeys: itemsRef.current.placed.map((item) => item.key),
          },
        };
      },
      board: () => debugBoardBusRef.current(),
      teleport: (lng, lat) => debugTeleportRef.current(lng, lat),
      standUp: () => {
        const seated = openingSeatRef.current.phase !== 'none';
        leaveOpeningSeat(openingSeatRef.current);
        return seated;
      },
      sendBusAway: () => {
        const { phase } = busLifecycleRef.current;
        debugBusAwayRef.current = phase === 'waiting' || phase === 'departing';
        return debugBusAwayRef.current;
      },
    });

    /**
     * Re-seats the camp whenever a snapshot arrives. Two things can only be answered
     * from world data: whether the authored point is clear of buildings and water, and
     * how high the ground is there. A wood extrudes to about a metre, so a camp left at
     * y=0 inside one is a fire burning underground.
     */
    placeCampRef.current = (data: WorldData) => {
      if (!camp) return;
      const point = resolveCampPoint(campLocal, (candidate) => isSafeSpawnPoint(candidate, data));
      // terrainIndexRef is refreshed from this same snapshot immediately before every
      // call to this, so building a second profile here would only walk every landuse
      // polygon again to reach the identical answer.
      const ground = terrainHeightAtIndexed(point, terrainIndexRef.current);
      camp.group.position.set(point.x, ground, point.z);
    };

    // Collected once, from the three things the player has to be able to pick out of a
    // dark street. Everything already emissive on its own account — the bus headlight
    // lenses, its destination display, its saloon panels — is skipped by the collector.
    nightGlowMaterialsRef.current = [car, bus, person].flatMap(collectNightGlowMaterials);

    // A gradient (horizon → zenith) dome with a fading star field and moon — replaces
    // the flat scene.background as what's actually visible above the horizon;
    // scene.background/fog stay a matching flat fallback (see applyTimeOfDay).
    const skyDome = createSkyDome();
    skyDomeRef.current = skyDome;
    scene.add(skyDome.object);
    const rain = createRain();
    rainRef.current = rain;
    scene.add(rain.object);
    // What metal and glass reflect: the dome's sky, as an environment map. Reflections
    // only; the HemisphereLight stays the sky's diffuse light (see skyEnvironment.ts).
    const skyEnvironment = createSkyEnvironment(gl);
    scene.environment = skyEnvironment.texture;
    let skyEnvironmentShown = '';

    setWorldRegion(regionAt(WORLD_ORIGIN));
    const world = createThreeWorld(scene);
    worldRef.current = world;
    const syncLandmarkSuppression = (triggerWorldRebuild = true) => {
      const data = currentDataRef.current;
      const landmarks = landmarkLayerRef.current;
      if (!data || !landmarks) return;
      const footprints = landmarks.activeFootprints();
      const suppressed = findSuppressedBuildingIds(data.buildings, footprints);
      world.setSuppressedBuildings(suppressed);
      const active = landmarks.activeLandmarks();
      const colliderBuildings = active.length > 0
        ? [
            ...data.buildings.filter((b) => !suppressed.has(b.id)),
            ...landmarkColliderBuildings(active, terrainIndexRef.current),
          ]
        : data.buildings;
      buildingLayerRef.current?.setWorld(colliderBuildings, terrainIndexRef.current);
      if (triggerWorldRebuild) world.updateVisibleBuildings({ incremental: true });
    };
    const landmarkLayer = createLandmarkLayer(scene, {
      onChange: () => syncLandmarkSuppression(true),
    });
    landmarkLayer.setEnabled(controlRef.current.renderOptions.landmarks && controlRef.current.renderOptions.buildings);
    landmarkLayerRef.current = landmarkLayer;
    const shaderWarmupState = shaderWarmupRef.current;
    // Against the live scene's lights and fog, which is what decides the programs the
    // staged world will be drawn with once it is swapped in.
    const compileStaged = (object: THREE.Object3D) => {
      postPipelineRef.current().withSceneTarget(() => { gl.compile(object, get().camera, scene); });
    };
    compileStagedRef.current = compileStaged;
    const compileFor = (object: THREE.Object3D, lights: THREE.Scene) => {
      postPipelineRef.current().withSceneTarget(() => { gl.compile(object, get().camera, lights); });
    };
    const ownLights = [...carModel.headlights, ...busModel.headlights, flashlight];
    const fewLights = createFewLights([...ownLights, ...vehicleLightRig.lights]);
    fewLights.attach(scene);
    fewLightsRef.current = fewLights;
    ownLightsRef.current = ownLights;
    nightLightsRef.current = createNightLights({
      scene,
      spotlights: [...ownLights, ...lampRig.lights, ...vehicleLightRig.lights],
      fewLights: fewLights.lights,
      renderer: gl,
      compile: compileFor,
      lit: sceneLighting(control.timeOfDay, SUN_PATH).nightFactor > 0,
      few: resolveEffectiveRenderQuality(control.renderOptions, 1).bakedNight,
    });
    const links = createLinkWatch(gl.extensions.has('KHR_parallel_shader_compile'));
    programPrimerRef.current = createProgramPrimer(gl, undefined, links);
    programGateRef.current = installProgramGate(gl, compileStaged, undefined, links);
    world.setShaderWarmup(compileStaged);
    const removeCaptureAfterRender = addAfterEffect(() => {
      const capture = performanceCaptureRef.current;
      if (!capture.isCapturing()) return;
      capture.recordRenderedFrame(gl.info, world.buildDiagnostics());
    });

    /**
     * The physics world. Its ground is the same landuse extrusion profile the renderer
     * builds its terrain from, read through the same function — so a wheel resting on a
     * park is resting on exactly the surface that is drawn under it, with no second
     * height model to drift out of agreement with the first.
     *
     * A road that stands off the ground additionally reads its own height from
     * `world.getRoadElevationProfiles()` — the identical `RoadElevationProfile` map
     * buildRoadGeometry samples to draw the deck — so a vehicle on a bridge is grounded
     * on the deck it's actually driving on, not the terrain far beneath it, with no snap
     * between the two height models (backlog item 8). That map holds only the roads grade
     * separation actually reaches (the decks, the crossings they clear, and the approach
     * ramps that carry them back to street level), so the scan is skipped entirely for
     * the plain-ground majority of the world and this stays as cheap as it always was
     * anywhere with no grade separation.
     */
    const physics = createPhysicsWorld();
    // In a drivable tunnel the terrain is not the ground: gone over a cutting, and over a
    // tube the roof a body under it does not stand on (composeGroundHeight).
    physics.setGroundHeight((x, z, maxHeight = Infinity) => {
      const terrain = terrainHeightAtXZIndexed(x, z, terrainIndexRef.current);
      // What a street and its pavement add to the terrain they are laid on (streetFooting.ts).
      const rise = world.groundRiseAt(x, z);
      const profiles = world.getRoadElevationProfiles();
      if (profiles.size === 0) return terrain + rise;
      const roadHeight = roadElevationAtPoint(x, z, profiles, 0, maxHeight);
      // A deck's own pavement stands a kerb over its road.
      const paving = world.deckPavementAt(x, z, maxHeight);
      const stoodOn = paving !== null && (roadHeight === null || paving > roadHeight) ? paving : roadHeight;
      return composeGroundHeight(terrain, stoodOn, world.getTunnelFootprints()?.at(x, z) ?? null, maxHeight, rise);
    });
    physicsRef.current = physics;

    const carVehicle = createCarVehicle();
    carVehicleRef.current = carVehicle;
    // In the physics world only once the car stands in it (applySpawnCar). With the car off,
    // its hidden chassis was a solid, invisible car at the origin and then beside every
    // stop the player got off the bus at, seen only in the physics wireframe.
    if (carSpawnedRef.current) {
      physics.addBody(carVehicle.chassis);
      physics.addVehicle(carVehicle);
    }
    syncCarBodyFromGroup(carVehicle, car);

    const busBody = createBody({
      id: 'vehicle:bus',
      // Twelve tonnes: a full twelve-metre city bus. It is the number that decides what a
      // bus can drive through, and the answer should be "most of this list".
      mass: 12_000,
      colliders: [collider(
        box(1.32 * BUS_SCALE, 1.6 * BUS_SCALE, 5.9 * BUS_SCALE), new THREE.Vector3(0, 1.6 * BUS_SCALE, 0),
      )],
      friction: 0.6,
      restitution: 0.05,
      neverSleep: true,
      userData: {
        kind: 'bus',
        category: CATEGORY_BUS,
        // Everything except buildings: the bus is steered along its route, not stopped by
        // contact forces, and a building's static frame fighting that spline every tick it
        // brushes a wall is exactly the "destabilize static collision solving" backlog
        // item 4 calls out. It still collides with the car, props and the pill as before.
        mask: CATEGORY_ALL & ~CATEGORY_BUILDINGS,
      },
    });
    busBodyRef.current = busBody;
    trainBodiesRef.current = createTrainBodies(physics);
    peerBodiesRef.current = createPeerBodies(physics);
    const places = createPlaceLayer(physics, {
      memory: {
        read: (id) => savedPlacesRef.current?.[id],
        write: (id, memory) => callbacksRef.current.onPlaceMemory?.(id, memory),
      },
    });
    placesRef.current = places;
    scene.add(places.group);
    // The hidden opening bus has no physical presence until its ride starts.

    const personBody = createBody({
      id: 'player:person',
      mass: 80,
      colliders: [collider(sphere(0.42), new THREE.Vector3(0, 0.85, 0))],
      friction: 0.8,
      restitution: 0,
      neverSleep: true,
      userData: { kind: 'person', category: CATEGORY_PILL, mask: CATEGORY_ALL },
    });
    personBodyRef.current = personBody;
    physics.addBody(personBody);

    // The ball's three questions of the world, bound once (see BallWorld). Any blocking
    // surface is climbable to it, and it stands on what the walkers stand on.
    ballWorldRef.current = {
      move: (feetY, x, z, attemptClimb) => resolveCharacterMovement(
        physics, feetY, x, z, BALL.radius, BALL.radius, WALKER_SOLIDS,
        CHARACTER.mantleHeight, attemptClimb, 'any', CATEGORY_CAR,
      ),
      surfaceAt: (x, z, feetY) => {
        const ground = surfaceUnderBody(x, z, feetY).standY;
        const footing = footingAboveGround(x, z, feetY);
        return footing === null ? ground : Math.max(ground, footing);
      },
      // Sampled at half the radius: a ball's top is over its centre, and samples at the full
      // radius sit on the face of the wall it is climbing, where in the last step below the
      // eaves an upward ray starts inside the wall and stops the climb short of the top.
      ceiling: (x, z, previousY, desiredY) => resolveCharacterCeiling(
        physics, x, z, previousY, desiredY, 2 * BALL.radius, BALL.radius / 2,
      ),
    };

    const propLayer = createPropLayer(physics, {
      onBreak: (propId) => worldRef.current?.propKnockedOver(propId),
      onRemove: (prop) => { if (prop.kind === 'tree') worldRef.current?.treeRemoved(prop.position.x, prop.position.z); },
    });
    propLayerRef.current = propLayer;

    // Combat (combat/): the enemies and the effects stand in the world, the weapon in the
    // walker's hand, so it is carried, turned and hidden with the walker.
    /** Puts what was found in the inventory, all of it or none: whether it went in. */
    const takeItems = (stacks: readonly ItemStack[]): boolean => {
      const next = addAll(inventoryRef.current, stacks);
      if (!next) return false;
      inventoryRef.current = next;
      return true;
    };
    /** The player's own horse, with nobody on it or getting on: as good a mark as any other. */
    const ownHorseAsQuarry = (): Quarry | null => {
      const state = horseStateRef.current;
      const horse = horseRef.current;
      const model = horseModelRef.current;
      if (!horse || !model || !horseReadyRef.current || state.mode !== 'idle' || controlRef.current.mode === 'horse'
        || approachRef.current || riderRef.current.squaring) return null;
      return {
        kind: 'horse', x: state.x, y: state.y + QUARRY.horse.centreY, z: state.z,
        hit(damage) {
          const self = horseSelfRef.current;
          self.hurt = (self.hurt ?? 0) + damage;
          if (self.hurt < QUARRY.horse.hp || !herdRef.current) return false;
          // It lies among the herd, which keeps the dead, and there is no horse of the player's
          // own until another is walked up to or called.
          horse.remove(model.group);
          herdRef.current.give({ ...self, state, model });
          horseModelRef.current = null;
          horseReadyRef.current = false;
          horseLoadRef.current = null;
          horseInMeadowRef.current = false;
          horseSelfRef.current = { key: null, seed: FIRST_HORSE_SEED, roam: self.roam };
          return true;
        },
      };
    };
    const drivenBody = () => (controlRef.current.mode === 'car' ? carVehicleRef.current?.chassis
      : controlRef.current.mode === 'vehicle' ? activeVehicleRef.current?.body : null) ?? null;
    const huntedAnimals = (): Quarry[] => {
      const own = ownHorseAsQuarry();
      return [...(wildlifeRef.current?.quarry() ?? []), ...(herdRef.current?.quarry() ?? []), ...(own ? [own] : [])].map((animal) => ({
        ...animal,
        hit(damage) {
          // Hurt or killed without a shot, by the crowbar or a car, it scatters the rest as one does.
          const { mode } = controlRef.current;
          const { x, z } = drivenBody()?.position ?? (mode === 'horse' ? horseStateRef.current : person.position);
          startleRef.current = { x, z, left: HORSE_STARTLE_SECONDS };
          return animal.hit(damage);
        },
      }));
    };
    const haunts = createHaunts();
    const combat = createCombatSystem({
      physics,
      groundAt: (x, z, maxHeight) => physics.groundHeightAt(x, z, maxHeight),
      canSpawnAt: (x, z) => surfaceUnderBody(x, z).waterY === null,
      hauntAt: (x, z) => (currentDataRef.current ? haunts.at(x, z, currentDataRef.current.parks) : null),
      dayHauntAt: (x, z) => (currentDataRef.current ? haunts.dayAt(x, z, currentDataRef.current.parks) : null),
      vehicles: () => gtaVehiclesRef.current,
      wreck: (target) => {
        // Any of them: a crash or another player's shot can wreck an ambient car too.
        const vehicle = allGtaVehicles().find((entry) => entry === target);
        if (vehicle) wreckGtaVehicle(vehicle);
      },
      hasWeapon: (kind) => countOf(inventoryRef.current, WEAPON_ITEM[kind]) > 0,
      rounds: (kind) => {
        const ammo = AMMO_ITEM[kind];
        return ammo ? countOf(inventoryRef.current, ammo) : null;
      },
      spendRound: (kind) => {
        const ammo = AMMO_ITEM[kind];
        if (!ammo) return true;
        const next = spend(inventoryRef.current, ammo);
        if (!next) return false;
        inventoryRef.current = next;
        return true;
      },
      take: takeItems,
      quarry: () => huntedAnimals(),
      driven: drivenBody,
      hitPeer: (peerId, damage, weapon) => { controlRef.current.multiplayer?.sendHit(peerId, damage, weapon); },
      hitPeerVehicle: (peerId, damage, weapon) => { controlRef.current.multiplayer?.sendHit(peerId, damage, weapon, true); },
    });
    combatRef.current = combat;
    scene.add(combat.models.group);

    // A puff of bits wherever something hits a prop hard (crashDebris.ts). On the
    // simulation's clock, as the fight's effects are, so it holds still while paused.
    const crashDebris = createCrashDebris();
    crashDebrisRef.current = crashDebris;
    scene.add(crashDebris.group);
    // The tracks wheels leave (tireTracks.ts), on the same clock.
    const tireTracks = createTireTracks();
    tireTracksRef.current = tireTracks;
    const boatWake = createBoatWake();
    boatWakeRef.current = boatWake;
    scene.add(boatWake.mesh);
    scene.add(tireTracks.mesh);
    const wheelSpray = createWheelSpray();
    wheelSprayRef.current = wheelSpray;
    scene.add(wheelSpray.points);
    const trackSurface = createTrackSurface();
    trackGroundRef.current = {
      body: physics.ground,
      heightAt: groundHeightAt,
      softnessAt: (x, z, groundY) => {
        const data = currentDataRef.current;
        if (!data) return null;
        const terrain = terrainHeightAtXZIndexed(x, z, terrainIndexRef.current);
        // A deck over the water is dry; the water's own ground is not.
        if (groundY < terrain + 0.1 && isWaterAt(x, z)) return null;
        return trackSurface.softnessAt(x, z, groundY, terrain, data);
      },
    };
    physics.onPropStrike((strike) => {
      crashDebris.burst({
        key: strike.prop.id,
        kind: strike.prop.userData.propKind as PropKind | undefined,
        point: strike.point,
        normal: strike.normal,
        speed: strike.speed,
        broke: strike.broke,
        floorY: strike.prop.position.y,
      }, simTicksRef.current * SIMULATION.fixedDt);
    });
    person.add(combat.models.hand);
    const disposeCombatDebugBridge = installCombatDebugBridge({
      get: () => {
        const walker = personRef.current;
        if (!walker) return null;
        return {
          ...combat.reading(controlRef.current.enemies),
          shots: combat.weapon.shots,
          lastHit: combat.lastHit(),
          enemyList: combat.director.enemies.filter((enemy) => enemy.diedAt === null).map((enemy) => ({
            id: enemy.id, kind: enemy.kind, x: enemy.x, z: enemy.z, hp: enemy.hp,
            distance: Math.hypot(enemy.x - walker.position.x, enemy.z - walker.position.z),
          })),
        };
      },
      give: (item, count) => isItemId(item) && Number.isInteger(count) && count > 0 && takeItems([{ item, count }]),
      inventory: () => inventoryRef.current,
      spawnAhead: (distance, kind) => {
        const walker = personRef.current;
        if (!walker || (controlRef.current.mode !== 'foot' && controlRef.current.mode !== 'horse')) return false;
        const heading = personHeadingRef.current;
        combat.spawnEnemyAt(
          walker.position.x + Math.sin(heading) * distance, walker.position.z + Math.cos(heading) * distance,
          walker.position.x, walker.position.z, simTicksRef.current * SIMULATION.fixedDt, kind,
        );
        return true;
      },
    });

    // Static building colliders (backlog item 4): boxes that follow each footprint's
    // facades (see footprintBoxes.ts), streamed in and out as the player moves — see
    // buildingLayer.ts for the hysteresis and descriptor reuse that keeps that streaming
    // cheap.
    const buildingLayer = createBuildingLayer(physics, { category: CATEGORY_BUILDINGS, mask: CATEGORY_ALL });
    buildingLayerRef.current = buildingLayer;
    const bridgeLayer = createBridgeLayer(physics);
    bridgeLayerRef.current = bridgeLayer;

    const physicsDebug = createPhysicsDebugRenderer();
    physicsDebugRef.current = physicsDebug;
    scene.add(physicsDebug.object);
    inspectorRef.current = createWorldInspector(scene);

    // sun.target must be in the scene graph for its transform to update — offset
    // (not absolute position) from the car, so the shadow frustum travels with it.
    scene.add(sunRef.current.target);

    const applyTimeOfDay = (hours: number) => {
      const { choice, seed, day } = control.weather;
      const weather = weatherAt(choice, seed, day, hours);
      const character = choice === 'changing' ? dayCharacter(seed, day) : undefined;
      weatherRef.current = weather;
      const sky = weatheredSky(skyState(hours, SUN_PATH), weather, character);
      // The one directional light is whichever of the sun and the moon is up (see
      // keyLight). Parked on the sun alone it spent every night under the ground.
      // The sun's angle just changed, which moves every shadow in the scene even if the
      // frustum's ground target hasn't — the baked shadow map is stale regardless of the
      // recentre threshold below. By a step of the day's cycle, twice a second, the next map
      // is drawn ahead; by an hour picked on the slider, or from sun to moon, at once.
      if (sunOffsetVecRef.current.angleTo(sky.key.offset) < SHADOW.jumpRadians) shadowAgainRef.current = true;
      else shadowNeedsUpdateRef.current = true;
      sunOffsetVecRef.current.copy(sky.key.offset);
      const sun = sunRef.current;
      const ambient = ambientRef.current;
      sun.color.copy(sky.key.color);
      sun.intensity = sky.key.intensity;
      moonlitRef.current = sky.key.moon;
      sun.shadow.intensity = sky.key.shadowIntensity;
      ambient.color.copy(sky.ambientSkyColor);
      ambient.groundColor.copy(sky.ambientGroundColor);
      ambient.intensity = sky.ambientIntensity;
      (scene.background as THREE.Color).copy(sky.backgroundColor);
      (scene.fog as THREE.FogExp2).color.copy(sky.backgroundColor);
      // Facades and roads render through custom ShaderMaterials that Three's own light
      // uniforms never reach — this is what keeps them on the same sun as everything
      // else in the frame.
      const lighting = lightingFrom(sky, weather.cover);
      world.setSceneLighting(lighting);
      applyWetness(weather, lighting);
      applyCloudShadow(weather, lighting);
      skyDome.update({
        horizonColor: sky.backgroundColor,
        zenithColor: sky.zenithColor,
        starVisibility: sky.starVisibility,
        moonDirection: sky.moonDirection,
        sunDirection: sky.sunDirection,
        sunColor: sky.sunColor,
        sunGlow: sky.sunGlow,
        clouds: cloudLight(sky),
        cover: weather.cover,
        rainbow: rainbow(weather, sky),
      });
      rain.update(weather.rain, sky.backgroundColor, sky.starVisibility);
      const environmentHours = skyEnvironmentHours(hours);
      // The weather in it is of the hour it is for, so it is a function of that hour still. The
      // choice, the day and the seed are what else can change it.
      const environmentKey = `${environmentHours}:${choice}:${day}:${seed}`;
      if (environmentKey !== skyEnvironmentShown) {
        skyEnvironmentShown = environmentKey;
        const environmentSky = weatheredSky(
          skyState(environmentHours, SUN_PATH), weatherAt(choice, seed, day, environmentHours), character,
        );
        skyEnvironment.update({
          horizon: environmentSky.backgroundColor,
          zenith: environmentSky.zenithColor,
          ground: environmentSky.ambientGroundColor,
        });
      }
      const nightFactor = lighting.nightFactor;
      nightFactorRef.current = nightFactor;
      setBusNightFactor(busModel, nightFactor);
      openingSignRef.current?.setNight(nightFactor);
      applyNightGlow(nightGlowMaterialsRef.current, nightFactor);
    };

    /**
     * Drives the first world's build off the event loop instead of the render loop, for
     * as long as the curtain is up. Self-rescheduling with a zero delay, so the browser
     * gets a turn between ticks — the curtain keeps animating and input keeps arriving
     * — while the build still gets essentially all the time there is.
     *
     * Stops of its own accord the moment the build finishes or the curtain goes away;
     * useFrame is what notices and publishes the ready status.
     */
    const pumpBehindCurtain = () => {
      curtainPumpTimerRef.current = 0;
      if (disposedRef.current) return;
      if (pendingReadyRef.current?.status.mode !== 'initial') return;
      const building = world.pump(CURTAIN_BUILD_BUDGET_MS);
      programPrimerRef.current?.pump(CURTAIN_PRIME_BUDGET_MS, true);
      if (!building) return;
      curtainPumpTimerRef.current = scheduleSoon(pumpBehindCurtain);
    };

    const loadWorld = (
      source: WorldSource,
      center: { lng: number; lat: number },
      streaming: boolean,
      corridor?: WorldDataCorridor,
      /** A streamed load for a player just set down outside the world on screen: built
       * ground-first over the old one, as a first load is (RebuildOptions.preview). */
      teleport = false,
    ) => {
      const request = ++generationRef.current;
      cancelSoon(curtainPumpTimerRef.current);
      curtainPumpTimerRef.current = 0;
      const mode = streaming ? 'streaming' : 'initial';
      if (!streaming && shaderWarmupRef.current.phase === 'idle') shaderWarmupRef.current.phase = 'requested';
      if (!streaming && firstLoadMarksRef.current === 'pending') {
        firstLoadMarksRef.current = 'loading';
        markLoadStage('start');
        // Not waited for: a build that starts before it is in plans its surfaces itself.
        // Only the start has one: a saved place would download it for nothing.
        if (center === START_PLACE) {
          void loadSurfaceBake().then((bake) => {
            if (bake && !disposedRef.current) world.setSurfaceBake(bake);
          });
        }
      }
      if (!streaming || teleport) {
        landmarkHoldRef.current = { readyAt: -1, busyAt: -1 };
        landmarkLayer.setHeld(true);
        world.setParkedCarsHeld(true);
      }
      lastLoadRef.current = { source, center, streaming, corridor };
      teleportLoadRef.current = teleport;
      worldReadyRef.current = false;
      drawWorldRef.current = streaming;
      groundShownRef.current = false;
      activeControllerRef.current?.abort();
      callbacksRef.current.onStatus({
        source,
        phase: 'loading',
        mode,
        progress: 0,
        message: corridor
          ? 'Streaming the route ahead'
          : streaming
            ? 'Streaming world ahead of camera'
            : 'Reaching for OpenStreetMap vector tiles',
        retryable: false,
      });
      const controller = new AbortController();
      activeControllerRef.current = controller;
      const cacheKey = worldCacheKey(source, center, corridor);
      const groundGrid = groundGridFor(controlRef.current.renderOptions);
      groundRequestedRef.current = groundGridKey(groundGrid);
      const loadStartedAt = performance.now();
      const tilesBefore = { ...getTileSourceDiagnostics() };
      sys('stream', () => `load #${request} (${corridor ? 'bus route corridor' : teleport ? 'teleport' : streaming ? 'streamed' : 'first'}) at `
        + `${center.lat.toFixed(5)}, ${center.lng.toFixed(5)}: snapshot `
        + `${worldDataCache.has(snapshotCacheKey(cacheKey, groundGrid)) ? 'already cached' : 'to load'}, ${groundGrid !== null ? `on a ${describeGroundGrid(groundGrid)}` : 'flat'}`);
      worldDataCacheRef.current.load(
        snapshotCacheKey(cacheKey, groundGrid),
        // Explicitly foreground: this corridor is about to be the world on screen, not a
        // route-finding fetch queued behind it — see WorldDataProvider.load's priority.
        signal => resolveWorldData(cacheKey, center, signal, corridor, groundGrid),
        controller.signal,
      ).then(async (loaded) => {
        if (disposedRef.current || request !== generationRef.current) {
          sys('stream', () => `load #${request} arrived after a newer one and was dropped`);
          return;
        }
        sys('stream', () => {
          const tiles = getTileSourceDiagnostics();
          const decoded = tiles.workerDecodes + tiles.fallbackDecodes - tilesBefore.workerDecodes - tilesBefore.fallbackDecodes;
          return `load #${request} ready in ${Math.round(performance.now() - loadStartedAt)} ms: ${loaded.roads.length} roads, `
            + `${loaded.buildings.length} buildings, ${loaded.parks.length} parks, ${loaded.water.length} water, `
            + `${loaded.objects.length} objects; tiles: ${tiles.cacheHits - tilesBefore.cacheHits} from cache, `
            + `${tiles.networkFetches - tilesBefore.networkFetches} fetched, ${decoded} decoded`
            + (tiles.decodeFailures > tilesBefore.decodeFailures ? `, ${tiles.decodeFailures - tilesBefore.decodeFailures} failed` : '');
        });
        if (!streaming && firstLoadMarksRef.current === 'loading') markLoadStage('data');
        callbacksRef.current.onStatus({
          source, phase: 'loading', mode, progress: FETCH_PROGRESS_SHARE,
          message: 'Assembling streets, water and rooftops', retryable: false,
        });
        // A little a frame while the player is on the move; at once behind the curtain and
        // for a player just set down, who has nothing else to stand on.
        const settings = controlRef.current.renderOptions;
        let arrived = streaming && !teleport
          ? await arriveOverFrames(loaded, settings, () => !disposedRef.current && request === generationRef.current)
          : arriveNow(loaded, settings);
        if (!arrived) {
          sys('stream', () => `load #${request} was overtaken by a newer one and dropped`);
          return;
        }
        // Changed on the way: the ground must be the one the world is about to be built on.
        const wanted = controlRef.current.renderOptions;
        if (!sameWorldGeneration(wanted.world, settings.world) || wanted.parks !== settings.parks
          || JSON.stringify(wanted.terrain) !== JSON.stringify(settings.terrain)) arrived = arriveNow(loaded, wanted);
        // Everything below builds from the generated snapshot, the colliders included, so
        // a building the settings leave out is not an invisible wall.
        rawDataRef.current = loaded;
        generatedWithRef.current = wanted.world;
        const { data } = arrived;
        currentDataRef.current = data;
        // The physics ground follows the rendered terrain, so it has to be refreshed from
        // the same snapshot the renderer is about to build from.
        const previousGround = terrainIndexRef.current;
        terrainIndexRef.current = arrived.ground;
        regroundAfter(previousGround);
        waterIndexRef.current = arrived.water;
        // Collision uses the full building set, not whatever threeWorld currently has
        // instanced (rendering visibility must not control collision — backlog item 4).
        landmarkLayer.setTerrain(terrainIndexRef.current, waterIndexRef.current);
        landmarkLayer.setArea(center, WORLD_DATA_RADIUS.buildings, WORLD_ORIGIN);
        syncLandmarkSuppression(false);
        sys('game', () => `physics: building colliders from ${data.buildings.length} buildings; world build handed off`);
        placeCampRef.current(data);
        // Every rebuild is sliced now, the first one included: it is the one most worth
        // slicing, because it is the largest and the only one the player is sitting and
        // watching. See CURTAIN_BUILD_BUDGET_MS.
        // A streamed snapshot waits for the build in flight rather than cancelling it: a
        // driver fast enough asks for the next before the last has been built, and each
        // cancelled one was all of its work thrown away (RebuildOptions.queue).
        // A first load, a teleport or a reload goes in a layer at a time over its ground
        // (RebuildOptions.preview); a streamed world swaps in whole, under the one played in.
        // A teleport's cancels whatever was building: that was for where the player was.
        world.replace(data, { incremental: true, queue: streaming && !teleport, preview: !streaming || teleport });
        labelsRef.current = data.labels;
        pendingReadyRef.current = {
          request,
          status: {
            source,
            phase: 'ready',
            mode,
            progress: 1,
            message: `${ORIGIN_NAME} / ${corridor ? 'route ahead streamed' : streaming ? 'camera-ahead world streamed' : 'MapLibre + live OSM'}`,
            retryable: false,
          },
        };
        if (!streaming) pumpBehindCurtain();
      }).catch((error: unknown) => {
        if (disposedRef.current || request !== generationRef.current) return;
        if (error instanceof DOMException && error.name === 'AbortError') {
          sys('stream', () => `load #${request} aborted`);
          return;
        }
        sys('stream', () => `load #${request} failed: ${error instanceof Error ? error.message : String(error)}`);
        drawWorldRef.current = true;
        callbacksRef.current.onStatus({
          source,
          phase: 'error',
          mode,
          progress: 0,
          message: error instanceof Error ? error.message : 'Source unavailable',
          retryable: true,
        });
      });
    };

    loadWorldRef.current = loadWorld;

    const applySource = (source: WorldSource) => {
      if (!canRelocateWorld(busLifecycleRef.current)) return;
      activeSourceRef.current = source;
      const { place, point } = controlRef.current.start;
      streamAnchorRef.current.set(point.x, point.z);
      // As the last restream's: without where the player stood, the point 420 m ahead of them
      // was all but far enough for the next a few steps on.
      restreamPositionRef.current = { x: point.x, z: point.z };
      restreamCentreRef.current = { x: point.x, z: point.z };
      restreamPositionRef.current = null;
      restreamCentreRef.current = null;
      loadWorld(source, place, false);
    };

    const retryWorldLoad = () => {
      const last = lastLoadRef.current;
      if (last) loadWorld(last.source, last.center, last.streaming, last.corridor);
    };

    const applyRenderOptions = (options: RenderOptions) => {
      sys('render', () => `render options: ${options.quality}, PS2 look ${options.retro ? 'on' : 'off'}, `
        + `shadows ${options.shadows} (${options.shadowResolution}), lamp light ${options.lampLight}, lighting ${options.lighting}, `
        + `distance ${options.drawDistance}/${options.detailDistance}, ground ${options.groundDetail}, props ${options.streetFurniture ? options.propDensity : 'none'}, `
        + `Hills ${options.terrain.elevation} (${options.terrain.heights}), resolution ${options.resolution}`);
      physicsDebugRef.current?.setVisible(options.physicsWireframe && isDevModeEnabled());
      // Hills up from 0 over a snapshot loaded flat: there is no ground in it to raise, so
      // the same place is loaded again with its ground, in place once a world is showing.
      // A quality on another ground grid is the same: the grid is the snapshot's. A load
      // still in flight is replaced the same way, in the mode it started in. Hills down to 0
      // loads nothing: the flat world ignores whatever grid the snapshot has.
      const last = lastLoadRef.current;
      const wantedGround = groundGridKey(groundGridFor(options));
      if (last && wantedGround !== null && wantedGround !== groundRequestedRef.current) {
        loadWorld(last.source, last.center, last.streaming || worldReadyRef.current, last.corridor);
      }
      // A new world generation setting is a new snapshot from the same map data. Handed to
      // the world here without a build of its own: setRenderOptions, below, builds it.
      const raw = rawDataRef.current;
      if (raw && !sameWorldGeneration(options.world, generatedWithRef.current)) {
        generatedWithRef.current = options.world;
        const generated = applyWorldGeneration(raw, options.world);
        currentDataRef.current = generated;
        labelsRef.current = generated.labels;
        world.replace(generated, { incremental: true });
      }
      // Terrain settings change the shape of the ground itself, so the physics profile is
      // rebuilt from the same snapshot the renderer is about to rebuild from — otherwise
      // the car keeps driving on the relief it had before the slider moved.
      const currentData = currentDataRef.current;
      if (currentData) {
        const previousGround = terrainIndexRef.current;
        terrainIndexRef.current = groundIndexFor(currentData, options);
        regroundAfter(previousGround);
        // Terrain height is what a water sheet's own height is measured from, so a relief
        // change moves the water with it — see waterSurfaceHeightAtIndexed.
        waterIndexRef.current = buildWaterIndex(currentData.water, terrainIndexRef.current);
        placeCampRef.current(currentData);
        // Building base elevations are sampled from this same profile; a stale one would
        // leave colliders floating above or buried under whichever relief setting just
        // changed.
        landmarkLayer.setTerrain(terrainIndexRef.current, waterIndexRef.current);
        landmarkLayer.setEnabled(options.landmarks && options.buildings);
        syncLandmarkSuppression(false);
      } else {
        landmarkLayer.setEnabled(options.landmarks && options.buildings);
      }
      const quality = resolveEffectiveRenderQuality(options, renderBudgetRef.current.getScale());
      landmarkLayer.setShadows(quality.shadows);
      applyResolutionRef.current(quality);
      // Renderer-level shadowMap.enabled goes through React state (setShadowsEnabled →
      // <Canvas shadows={...}>), not a direct gl.shadowMap.enabled mutation — see the
      // comment on <Canvas>'s shadows prop for why: R3F re-applies its own `shadows`
      // prop default (unconditionally, on every Canvas re-render) via an internal
      // effect with no dependency array, so an imperative mutation here would keep
      // getting silently overwritten back to that default.
      setShadowsEnabledRef.current(quality.shadows);
      sunRef.current.castShadow = quality.shadows;
      lampRigRef.current?.setShadows(quality.shadows);
      nightLightsRef.current?.reset();
      applyShadowMapsRef.current(quality);
      // The frustum extent/mapSize/tier (and possibly shadows themselves) just changed,
      // and the old map was just disposed — the next frame must render a fresh one
      // regardless of how little the recentre target has moved.
      shadowNeedsUpdateRef.current = true;
      fogDensityTargetRef.current = quality.fogDensity;
      const post = budgetedPostPass(options, renderBudgetRef.current.getScale());
      postPipelineRef.current().configure(post.postEffects, post.antialias);
      postPipelineRef.current().prepare(options.postEffects);
      world.setRenderOptions(options);
    };
    const applyLiveOptions = (options: RenderOptions, previous: RenderOptions) => {
      const scale = renderBudgetRef.current.getScale();
      if (options.postEffects !== previous.postEffects || options.antialias !== previous.antialias) {
        const { postEffects: effects, antialias } = budgetedPostPass(options, scale);
        sys('render', () => `post pass: grade ${effects.grade}, bloom ${effects.bloom ? 'on' : 'off'}, `
          + `grain ${effects.filmGrain ? 'on' : 'off'}, aberration ${effects.chromaticAberration ? 'on' : 'off'}, `
          + `antialiasing ${antialias}`);
        postPipelineRef.current().configure(effects, antialias);
        // Its programs are there already but for an effect just switched on.
        if (options.postEffects.bloom !== previous.postEffects.bloom
          || options.postEffects.chromaticAberration !== previous.postEffects.chromaticAberration) {
          postPipelineRef.current().prepare(options.postEffects);
        }
      }
      const quality = resolveEffectiveRenderQuality(options, scale);
      if (options.resolution !== previous.resolution) applyResolutionRef.current(quality);
      else appliedQualityRef.current = quality;
      if (quality.fogDensity !== fogDensityTargetRef.current) {
        fogDensityTargetRef.current = quality.fogDensity;
        // At once, not over FOG_TAU: the picture has to follow the thumb, and the frames that
        // carry the drift are longest at the far end of the slider.
        if (scene.fog) (scene.fog as THREE.FogExp2).density = weatheredFog(quality.fogDensity, weatherRef.current);
      }
      world.setLiveOptions(options);
    };

    /**
     * The world round a player just set down outside the one on screen, loaded now and
     * built ground-first. Left to the restream, it was a second's check away, centred 420 m
     * ahead of a player standing still, and swapped in only once its street and buildings
     * were built too: seconds of the old world, or nothing, round the player, with the
     * ground arriving last of all. The height comes first anyway: the bodies are set on the
     * new ground as its data arrives (regroundAfter), before any of it is built.
     *
     * Not for a hop inside the world on screen, which a ground-first build would empty back
     * to bare ground for nothing, nor under the first curtain, whose load it would replace.
     */
    const loadWorldUnder = (at: LocalPoint) => {
      const last = lastLoadRef.current;
      if (!last || pendingReadyRef.current?.status.mode === 'initial') return;
      const shown = lngLatToLocal(WORLD_ORIGIN, last.center);
      if (Math.hypot(at.x - shown.x, at.z - shown.z) <= RESTREAM_COVERAGE_SAFE) return;
      // Centred on the player, and recorded as the last restream's, so the restream does
      // not load a second snapshot 420 m ahead of a player who has not moved.
      streamAnchorRef.current.set(at.x, at.z);
      restreamPositionRef.current = { x: at.x, z: at.z };
      restreamCentreRef.current = { x: at.x, z: at.z };
      preloadCenterRef.current = null;
      loadWorld('maplibre', localToLngLat(WORLD_ORIGIN, at), true, undefined, true);
    };

    const applyTeleport = (lng: number, lat: number, vehicleHeading?: number): boolean => {
      if (!canRelocateWorld(busLifecycleRef.current)) {
        sys('game', () => 'teleport refused: the bus ride owns the player');
        return false;
      }
      // The ridden train owns where the player is until they get off it, as the bus does.
      if (controlRef.current.mode === 'train') {
        sys('game', () => 'teleport refused: on a train');
        return false;
      }
      if (vehicleInteractionRef.current && vehicleInteractionRef.current.state.phase !== 'driving') return false;
      sys('game', () => `teleport to ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      clearAutoDrive();
      exitMomentumRef.current.set(0, 0, 0);
      const local = lngLatToLocal(WORLD_ORIGIN, { lng, lat });
      // A boat stays on its water: the place asked for is most likely a street.
      if (activeVehicleRef.current?.boat) setModeRef.current('foot');
      const ridden = controlRef.current.mode === 'vehicle' ? activeVehicleRef.current : null;
      if (ridden) {
        // The vehicle goes with the player, set down on the ground there whatever height
        // it was flying at, and the car stays where it was rather than landing on top of it.
        placeGtaVehicle(ridden, local.x, groundHeightAt(local.x, local.z), local.z, vehicleHeading ?? bodyHeading(ridden.body));
        velocityRef.current = 0;
        boomOcclusionRef.current.limit = Infinity;
        groundSpeedRef.current.reset(local.x, local.z);
        loadWorldUnder(local);
        return true;
      }
      car.position.x = local.x;
      car.position.z = local.z;
      // The car kept whatever height it had wherever it came from — so arriving from a
      // bridge deck left it hanging several metres over the street it landed on, and
      // arriving from anywhere left the pill at a literal zero regardless of the ground.
      car.position.y = groundHeightAt(local.x, local.z);
      const carVehicle = carVehicleRef.current;
      if (carVehicle) syncCarBodyFromGroup(carVehicle, car);
      if (controlRef.current.mode === 'foot') {
        // Move both, keeping their relative placement: teleporting the car out from
        // under the pill would strand it on the far side of the city with no ride.
        const x = local.x - Math.cos(person.rotation.y) * CAR.alightSideOffset;
        const z = local.z + Math.sin(person.rotation.y) * CAR.alightSideOffset;
        const settled = settleOnSurface(x, z);
        person.position.set(x, settled.y, z);
        personSwimRef.current = { swimming: settled.swimming, vx: 0, vz: 0 };
        personVerticalRef.current.verticalVelocity = 0;
        personVerticalRef.current.grounded = true;
        // Whatever bus it was standing in is not here any more.
        insideBusRef.current = false;
        groundSpeedRef.current.reset(x, z);
      } else if (controlRef.current.mode === 'blob') {
        const x = local.x - Math.cos(blob.rotation.y) * CAR.alightSideOffset;
        const z = local.z + Math.sin(blob.rotation.y) * CAR.alightSideOffset;
        groundSpeedRef.current.reset(x, z);
        const settled = settleOnSurface(x, z);
        blob.position.set(x, settled.y, z);
        blobSwimRef.current = { swimming: settled.swimming, vx: 0, vz: 0 };
        blobVerticalRef.current.verticalVelocity = 0;
        blobVerticalRef.current.grounded = true;
      } else {
        if (controlRef.current.mode === 'horse' && horseRef.current) {
          // The horse goes with its rider, as a vehicle does.
          const y = groundHeightAt(local.x, local.z);
          horseStateRef.current = { ...horseStateRef.current, x: local.x, y, z: local.z, speed: 0 };
          horseRef.current.position.set(local.x, y, local.z);
          person.position.set(local.x, y, local.z);
        }
        groundSpeedRef.current.reset(local.x, local.z);
      }
      velocityRef.current = 0;
      // The boom goes with the body (see followCamera), but a limit set by a wall at the
      // old place would arrive pulled in and spend seconds growing back out.
      boomOcclusionRef.current.limit = Infinity;
      loadWorldUnder(local);
      return true;
    };

    const applySpawnRandomPlace = () => {
      if (!canRelocateWorld(busLifecycleRef.current)) return false;
      const data = currentDataRef.current;
      if (!data) return false;
      const spawn = chooseRandomSpawn(data);
      if (!spawn) return false;
      return applyTeleport(spawn.lngLat.lng, spawn.lngLat.lat);
    };

    // Read through the refs, not the captured props: these closures are created once
    // in the mount effect and would otherwise pin the first render's callbacks.
    const setMode = (mode: PlayerMode) => {
      if (controlRef.current.mode === mode) return;
      if (mode !== 'foot') exitMomentumRef.current.set(0, 0, 0);
      // Taken off the horse by something else (a bus boarded from a menu): it is let go of.
      if (controlRef.current.mode === 'horse') horseStateRef.current = releaseHorse(horseStateRef.current);
      // Every way out of a vehicle comes through here, boarding a bus included.
      if (mode !== 'vehicle' && activeVehicleRef.current) {
        const interaction = vehicleInteractionRef.current;
        if (interaction?.state.seat.door) interaction.vehicle.doorTargets.set(interaction.state.seat.door.node, 0);
        vehicleInteractionRef.current = null;
        const cabin = camperCabinRef.current;
        if (cabin?.vehicle.camper) {
          // Nobody left inside to hold a door open.
          cabin.vehicle.camper.entryDoor.target = 0;
          cabin.vehicle.camper.hatch.target = 0;
          cabin.vehicle.camper.television.group.visible = false;
          setCamperCutaway(cabin.vehicle.camper, false);
        }
        openCabinStation(null);
        watchTelevision(null);
        camperCabinRef.current = null;
        if (personBodyRef.current) {
          personBodyRef.current.userData.mask = CATEGORY_ALL;
          personBodyRef.current.position.copy(person.position);
          previousPersonPointRef.current.copy(person.position);
          physics.addBody(personBodyRef.current);
        }
        person.rotation.set(0, personHeadingRef.current, 0);
        activeVehicleRef.current = null;
        callbacksRef.current.onVehicleKind(null);
      }
      clearAutoDrive();
      lookRef.current = createLookState();
      controlRef.current.mode = mode;
      callbacksRef.current.onMode(mode);
      if (mode === 'car') callbacksRef.current.onHeadlights?.(carHeadlightsRef.current);
      else if (mode !== 'vehicle') callbacksRef.current.onHeadlights?.(true);
    };
    setModeRef.current = setMode;
    const setCamera = (mode: CameraMode) => {
      const previous = controlRef.current.cameraMode;
      if (previous === mode) return;
      // Freecam takes over from wherever the view already is, rather than from whatever
      // position it was left at the last time it was used (or the world origin, on the
      // first use). Resetting on exit and seeding on entry guarantees every switch into
      // freecam starts at the previous camera mode's pose.
      if (previous === 'freecam') {
        freecamSeedPendingRef.current = true;
        freecamPositionRef.current.set(0, 0, 0);
        freecamYawRef.current = 0;
        freecamPitchRef.current = 0;
      }
      if (mode === 'freecam') freecamSeedPendingRef.current = true;
      // Out of the director's shot into a follow rig: travel there rather than cut (see
      // cameraBlend.ts). Anything else ends a hand-over still under way, since its start
      // pose belongs to a camera that is no longer coming back.
      const leavingCinematic = previous === 'cinematic' && mode !== 'freecam';
      cameraBlendPendingRef.current = leavingCinematic;
      if (!leavingCinematic) cameraBlendRef.current = null;
      controlRef.current.cameraMode = mode;
      callbacksRef.current.onCameraMode(mode);
    };
    debugLookFromRef.current = (x, y, z, yaw, pitch) => {
      setCamera('freecam');
      // Set after the switch, which would otherwise seed the pose from the chase camera on
      // the next frame and throw this one away.
      freecamSeedPendingRef.current = false;
      freecamPositionRef.current.set(x, y, z);
      freecamYawRef.current = yaw;
      freecamPitchRef.current = THREE.MathUtils.clamp(pitch, -FREECAM.maxPitch, FREECAM.maxPitch);
    };
    const setHint = (hint: string | null) => {
      if (hintRef.current === hint) return;
      hintRef.current = hint;
      callbacksRef.current.onHint(hint);
    };
    setHintRef.current = setHint;
    const setDriverDialogue = (open: boolean) => {
      if (driverDialogueOpenRef.current === open) return;
      driverDialogueOpenRef.current = open;
      callbacksRef.current.onDriverDialogue(open, driverErrandRef.current !== 'none');
    };
    setDriverDialogueRef.current = setDriverDialogue;
    /** One line, said once. Repeats are legitimate — a pill's sequence wraps — so the
     * consumer, not this, is what has to make the same string twice read as two events;
     * see HudSpeech. */
    const say = (line: string) => {
      callbacksRef.current.onSpeech(line);
    };
    sayRef.current = say;

    /** Unit vectors for a heading, in this world's forward = (sin h, 0, cos h)
     * convention. +x is left of forward, so the kerb side is the negated one. */
    const basis = (heading: number) => ({
      forward: new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading)),
      right: new THREE.Vector3(-Math.cos(heading), 0, Math.sin(heading)),
    });

    /** Puts the pill at a world position with its feet on `groundY`, and restarts
     * the fade — every appearance it makes is a fade-in from nothing. */
    /**
     * Where a body set down at (x, z) ends up, and whether it is swimming there.
     *
     * The one rule for putting a body somewhere it was not standing a moment ago — an
     * ejection from a sinking car, a teleport. "Never spawns below the surface" is an
     * acceptance criterion of backlog item 10, and a pill dropped at ground level in four
     * metres of water is under it; so is one dropped at y=0 inside a landuse mound.
     */
    const settleOnSurface = (x: number, z: number, feetY = Infinity) => {
      const { standY, waterY } = surfaceUnderBody(x, z, feetY);
      return settleHeight(standY, waterY);
    };

    /**
     * Keeps whatever was standing on the ground standing on it when the ground changes
     * under it: a snapshot arriving with real elevation where the last had none (a teleport
     * places everything on the ground it knew, which past its own grid is that grid's rim),
     * or the hills switched on or off. The bodies through the physics world
     * (regroundBodies); the walker and the blob, which are not bodies, here.
     */
    const regroundAfter = (previous: TerrainIndex) => {
      const before = (x: number, z: number) => terrainHeightAtXZIndexed(x, z, previous);
      // A body on a street stood on the asphalt, not on the terrain: measured from the terrain,
      // every one was lifted by the street's own rise each time a snapshot came in.
      physicsRef.current?.regroundBodies((x, z) => before(x, z) + world.groundRiseAt(x, z));
      const next = terrainIndexRef.current;
      if (tireTracksRef.current?.mesh.visible) {
        trackGroundsRef.current.push({
          before,
          after: (x, z) => terrainHeightAtXZIndexed(x, z, next),
          at: simTicksRef.current * SIMULATION.fixedDt,
          revision: world.revision(),
        });
      }
      const reground = (object: THREE.Object3D) => {
        const { x, z } = object.position;
        const after = terrainHeightAtXZIndexed(x, z, terrainIndexRef.current);
        const rise = world.groundRiseAt(x, z);
        object.position.y = regroundFeetY(object.position.y, before(x, z) + rise, after + rise, (feetY) => settleOnSurface(x, z, feetY).y);
      };
      if (controlRef.current.mode === 'foot' && !insideBusRef.current) reground(person);
      else if (controlRef.current.mode === 'blob') reground(blob);
      // Put out before the ground under it was loaded, 1.6 km from where the ride starts.
      herdRef.current?.reground();
      const horse = horseRef.current;
      if (horse && horseReadyRef.current && controlRef.current.mode !== 'horse') {
        reground(horse);
        horseStateRef.current = { ...horseStateRef.current, y: horse.position.y };
      }
    };

    const placePerson = (x: number, groundY: number, z: number, heading: number) => {
      person.position.set(x, groundY, z);
      person.rotation.y = heading;
      personHeadingRef.current = heading;
      personFadeRef.current = 0;
      person.visible = true;
      lookRef.current = createLookState();
    };

    /** The level everything left behind at a stop is placed on. Ground queries answer with
     * the highest surface at or below what they are given, so handing them the bus's own
     * height is what keeps the car and the horse on the street the bus actually stopped on
     * rather than on a deck crossing overhead — or, as before, at a literal zero. */
    const alightGroundReference = () => bus.position.y + BUS_SUSPENSION_STEP_REACH;

    /** Starts the scripted seat-to-curb walk after the door has opened. Player mode
     * remains `bus` until the path reaches the curb, keeping manual input disabled. */
    const beginAutomaticAlight = () => {
      if (controlRef.current.mode !== 'bus') return;
      const heading = bus.rotation.y;
      const { forward, right } = basis(heading);

      const stop = bus.position.clone();
      // Start the alight walk from wherever the rider actually was standing, not the
      // fixed seat spot — the player can walk the cabin while riding, so by the time
      // the bus stops they may be nowhere near the seat. The pill is also likely
      // already visible and faded in from that walk, so only reset the fade if it
      // was not — otherwise disembarking flashes a fade-in on an already-visible pill.
      // Facing the way they already were (bus-local while riding), and turning onto the
      // route from there rather than snapping to the windscreen first.
      alightRouteRef.current = planAlightRoute({ ...riderLocalOffsetRef.current }, personHeadingRef.current);
      // Still sat (the film held to the end of the line): the walk takes the body from the
      // aisle spot the seat was drawn from, so it stands rather than slides out of the row.
      leaveOpeningSeat(openingSeatRef.current);
      const riderWorld = computeRiderWorldPosition(stop, heading, riderLocalOffsetRef.current, BUS_SCALE);
      const wasVisible = person.visible;
      person.position.set(riderWorld.x, stop.y + BUS_RIDE_FLOOR_Y, riderWorld.z);
      person.rotation.y = heading + personHeadingRef.current;
      personHeadingRef.current = heading + personHeadingRef.current;
      if (!wasVisible) personFadeRef.current = 0;
      person.visible = true;
      insideBusRef.current = false;
      busDoorOpenRef.current = true;

      const carPickupX = stop.x + forward.x * CAR.pickupForward + right.x * CAR.pickupSide;
      const carPickupZ = stop.z + forward.z * CAR.pickupForward + right.z * CAR.pickupSide;
      car.position.set(carPickupX, groundHeightAt(carPickupX, carPickupZ, alightGroundReference()), carPickupZ);
      car.rotation.y = heading;
      headingRef.current = heading;
      velocityRef.current = 0;

      // The horse waits a little further off, at its own offset from the stop (see
      // gameplayConfig.HORSE) — reachable on the same walk that finds the car, without
      // the two standing on top of each other. Not the opening's, which has its meadow.
      const horse = horseRef.current;
      if (horse && !horseInMeadowRef.current) {
        const horseX = stop.x + forward.x * HORSE.pickupForward + right.x * HORSE.pickupSide;
        const horseZ = stop.z + forward.z * HORSE.pickupForward + right.z * HORSE.pickupSide;
        const horseGround = groundHeightAt(horseX, horseZ, alightGroundReference());
        horseStateRef.current = createHorseState(horseX, horseZ, heading, horseGround);
        horseSelfRef.current.roam = createHorseRoam(horseSelfRef.current.seed, { x: horseX, z: horseZ }, LEFT_HORSE_RANGE);
        horse.position.set(horseX, horseGround, horseZ);
        horse.rotation.y = heading;
      }

      busSpeedRef.current = 0;
      setHint('GETTING OFF…');
      if (controlRef.current.cameraMode !== 'freecam') setCamera('chase');
    };

    alightRef.current = beginAutomaticAlight;

    /**
     * Puts the player out of a car that has started to sink (backlog item 10).
     *
     * The search is for a point that is *not itself deep water*, ringing outward from the
     * car: nosing in from a quay leaves the bank a couple of metres behind you, and coming
     * off a bridge leaves nothing dry for a long way. Where nothing validates — the middle
     * of a bay — the pill is set down beside the car anyway and starts the sequence
     * swimming, which is the honest outcome and the one the swim state exists for. That is
     * the backlog's "recovery fallback if no safe ejection point exists": a fallback
     * placement, never a silent teleport across the map.
     */
    const ejectFromSinkingCar = () => {
      const safe = findEjectionPoint(
        car.position, EJECTION_DIRECTIONS, EJECTION_RADIUS_START, EJECTION_RADIUS_STEP, EJECTION_MAX_RADIUS,
        (x, z) => {
          // Shallow enough to stand in counts as safe; the point of the search is to find
          // the shore, and the shore is exactly where the water stops being over your head.
          const { standY, waterY } = surfaceUnderBody(x, z, car.position.y);
          return waterY === null || waterY - standY < SWIM_ENTER_DEPTH;
        },
      );
      const { right } = basis(car.rotation.y);
      const x = safe ? safe.x : car.position.x - right.x * CAR.alightSideOffset;
      const z = safe ? safe.z : car.position.z - right.z * CAR.alightSideOffset;
      const settled = settleOnSurface(x, z, car.position.y);
      placePerson(x, settled.y, z, car.rotation.y);
      // Seeded rather than left to the first movement tick to work out: the pill is in
      // the water at the moment it appears, and one tick of walk physics before the
      // hysteresis catches up is one tick of it standing on the bottom.
      personSwimRef.current = { swimming: settled.swimming, vx: 0, vz: 0 };
      personVerticalRef.current.verticalVelocity = 0;
      personVerticalRef.current.grounded = true;
      insideBusRef.current = false;
      velocityRef.current = 0;
      setModeRef.current('foot');
      pushLog('info', 'car', 'car in the water — player ejected');
    };
    ejectFromSinkingCarRef.current = ejectFromSinkingCar;

    const clearVehicleExit = (point: THREE.Vector3, removedBody?: RigidBody) => {
      const ground = groundHeightAt(point.x, point.z, point.y + 0.5);
      const feetY = Math.max(ground, point.y);
      const resolved = resolveCharacterMovement(physics, feetY, point.x, point.z,
        CHARACTER.radius, CHARACTER.standColliderHeight, WALKER_SOLIDS, 0, false);
      return Math.hypot(resolved.x - point.x, resolved.z - point.z) < 0.05
        && isVehicleExitClear(physics.bodies().filter((body) => body !== removedBody), new THREE.Vector3(point.x, feetY, point.z), personBodyRef.current);
    };
    /**
     * Where to step out of a boat, in its own frame: up onto a quay or a jetty if there is one
     * within a stride of either side, then into the shallows, and over the side if not.
     */
    const chooseBoatExit = (state: VehicleInteraction, vehicle: GtaVehicle): THREE.Vector3 | null => {
      const { body } = vehicle;
      const half = Math.abs(state.entrance.position.x);
      // From beside the helm, or on a ship by whichever gangway: the one boarded by first.
      const gangways = vehicle.boat?.model.ship ? [state.entrance, ...state.seat.entrances].map(({ position }) => position.z) : [state.seat.position.z];
      const steps = gangways.flatMap((z) => BOAT_EXIT_ALONG.map((along) => z + along));
      const near = Math.sign(state.entrance.position.x) || 1;
      const point = new THREE.Vector3();
      for (const footing of ['land', 'shallows', 'deep'] as const) {
        const ashore = footing !== 'deep';
        for (const outward of ashore ? BOAT_EXIT_ASHORE : BOAT_EXIT_OVERBOARD) {
          for (const z of steps) {
            for (const side of [near, -near]) {
              point.set(side * (half + outward), 0, z).applyQuaternion(body.quaternion).add(body.position);
              const { standY, waterY } = surfaceUnderBody(point.x, point.z, body.position.y + BOAT_EXIT_CLIMB);
              const found = waterY === null ? 'land' : waterY - standY < 0.3 ? 'shallows' : 'deep';
              if (found !== footing || Math.abs(standY - body.position.y) > (ashore ? BOAT_EXIT_CLIMB : Infinity)) continue;
              point.y = ashore ? standY : body.position.y;
              if (clearVehicleExit(point)) return point.sub(body.position).applyQuaternion(body.quaternion.clone().invert());
            }
          }
        }
      }
      return null;
    };
    /** Sets a walker down where they stand in a camper's frame and lets go of them: the end
     * of stepping out, on the ground by the door, or the camper being taken away from
     * round them, on its floor, from which they drop. */
    const finishCabinExit = () => {
      const cabin = camperCabinRef.current;
      if (!cabin) return false;
      const { vehicle, occupant } = cabin;
      const pose = occupantWorldPose(vehicle.body, occupant.position, cabinRotation(occupant));
      const ground = groundHeightAt(pose.position.x, pose.position.z, pose.position.y + 0.5);
      const feetY = Math.max(ground, pose.position.y);
      placePerson(pose.position.x, feetY, pose.position.z, bodyHeading(vehicle.body) + occupant.heading);
      personFadeRef.current = 1;
      exitMomentumRef.current.set(0, 0, 0);
      personVerticalRef.current = { verticalVelocity: 0, grounded: feetY - ground < 0.15 };
      personSwimRef.current = initialSwimBody();
      insideBusRef.current = false;
      velocityRef.current = 0;
      setMode('foot');
      setHint(null);
      return true;
    };
    finishCabinExitRef.current = finishCabinExit;
    const finishVehicleExit = (forced = false) => {
      const current = vehicleInteractionRef.current;
      // Walking a camper's cabin there is no seat to get out of, only a floor to leave.
      if (!current) return forced ? finishCabinExit() : false;
      const { vehicle, state } = current;
      const cabin = camperCabinRef.current;
      if (!forced && cabin && cabin.vehicle === vehicle) {
        // Up from a camper's driver's seat is back onto its floor, not out onto the road.
        const facing = _cabinFacing.set(0, 0, 1).applyQuaternion(state.localRotation);
        cabin.occupant = standingOccupant(state.localPosition, Math.atan2(facing.x, facing.z));
        cabin.previousPosition.copy(cabin.occupant.position);
        cabinRotation(cabin.occupant, cabin.previousRotation);
        vehicleInteractionRef.current = null;
        setHint(null);
        return true;
      }
      if (forced) {
        const clear = (point: THREE.Vector3) => clearVehicleExit(point, vehicle.body);
        const exit = chooseVehicleRemovalExit(state, vehicle.body, clear);
        if (!exit) { exitBlockedUntilRef.current = performance.now() + 2000; exitBlockedReasonRef.current = 'EXIT BLOCKED'; setHint('EXIT BLOCKED'); return false; }
        state.localPosition.copy(exit);
      }
      const pose = occupantWorldPose(vehicle.body, state.localPosition, state.localRotation);
      if (!forced && !clearVehicleExit(pose.position)) {
        state.phase = 'driving'; state.clip = 'driving'; state.localPosition.copy(state.seat.position);
        state.localRotation.copy(state.seat.quaternion); state.doorTarget = 0;
        exitBlockedUntilRef.current = performance.now() + 2000; exitBlockedReasonRef.current = 'EXIT BLOCKED';
        setHint('EXIT BLOCKED');
        return false;
      }
      const ground = groundHeightAt(pose.position.x, pose.position.z, pose.position.y + 0.5);
      const momentum = vehiclePointVelocity(vehicle.body, pose.position);
      const feetY = Math.max(ground, pose.position.y);
      placePerson(pose.position.x, feetY, pose.position.z, bodyHeading(vehicle.body));
      personFadeRef.current = 1;
      exitMomentumRef.current.copy(momentum); exitMomentumRef.current.y = 0;
      personVerticalRef.current = { verticalVelocity: momentum.y, grounded: feetY - ground < 0.15 && momentum.y <= 0 };
      // Over the side of a boat they are swimming from the first tick, not walking the bed.
      personSwimRef.current = {
        ...initialSwimBody(),
        swimming: !!vehicle.boat && settleOnSurface(pose.position.x, pose.position.z, feetY).swimming,
      };
      insideBusRef.current = false;
      velocityRef.current = momentum.length();
      setMode('foot');
      setHint(null);
      return true;
    };
    finishVehicleExitRef.current = finishVehicleExit;

    const applyToggleVehicle = () => {
      const mode = controlRef.current.mode;
      const riddenVehicle = activeVehicleRef.current;
      const cabin = camperCabinRef.current;
      if (mode === 'vehicle' && riddenVehicle && cabin && cabin.vehicle === riddenVehicle) {
        const seated = vehicleInteractionRef.current?.state;
        if (seated) {
          if (seated.phase !== 'driving') return;
          if (!autoDriveRef.current && riddenVehicle.body.linearVelocity.length() > CAMPER_STAND_SPEED) {
            exitBlockedUntilRef.current = performance.now() + 2000;
            exitBlockedReasonRef.current = 'STOP FIRST';
            setHint('STOP FIRST');
            return;
          }
          requestVehicleExit(seated, seated.entrance.position.clone(), false);
          setHint('GETTING OUT…');
          return;
        }
        const occupant = cabin.occupant;
        if (occupant.phase !== 'walking') return;
        const action = cabinAction(occupant);
        if (action === 'storage' || action === 'cook' || action === 'craft') {
          openCabinStation(cabinStationRef.current === action ? null : action);
          return;
        }
        openCabinStation(null);
        if ((action === 'exit' || action === 'climbOff') && riddenVehicle.body.linearVelocity.length() > CAMPER_STAND_SPEED) {
          exitBlockedUntilRef.current = performance.now() + 2000; exitBlockedReasonRef.current = 'STOP FIRST';
          setHint('STOP FIRST');
        } else if (action === 'climbOff') {
          const body = riddenVehicle.body;
          const foot = new THREE.Vector3(REAR_LADDER_FOOT.x, 0, REAR_LADDER_FOOT.z).applyQuaternion(body.quaternion).add(body.position);
          foot.y = groundHeightAt(foot.x, foot.z, foot.y + 0.5);
          beginRearDescent(occupant, foot.sub(body.position).applyQuaternion(body.quaternion.clone().invert()).y);
        } else if (action === 'climbUp' || action === 'climbDown') {
          beginClimb(occupant);
        } else if (action === 'television') {
          televisionOnRef.current = !televisionOnRef.current;
          watchTelevision(riddenVehicle);
        } else if (action === 'sit') {
          const model = boxmanRef.current;
          const seat = riddenVehicle.metadata.seats.find((entry) => entry.driver);
          if (!model || !seat) { setHint('CHARACTER LOADING'); return; }
          const state = createVehicleInteraction(riddenVehicle.kind, seat, seat.entrances[0], occupant.position,
            cabinRotation(occupant), (clip) => model.duration(clip));
          if (!state) { setHint('VEHICLE ANIMATIONS UNAVAILABLE'); return; }
          vehicleInteractionRef.current = {
            vehicle: riddenVehicle, state, previousPosition: state.localPosition.clone(), previousRotation: state.localRotation.clone(),
          };
          setHint('GETTING IN…');
        } else if (action === 'exit') {
          const outside = camperDoorPoint(riddenVehicle);
          outside.y = groundHeightAt(outside.x, outside.z, outside.y + 0.5);
          if (!clearVehicleExit(outside)) {
            exitBlockedUntilRef.current = performance.now() + 2000; exitBlockedReasonRef.current = 'EXIT BLOCKED';
            setHint('EXIT BLOCKED');
            return;
          }
          // The ground by the door in the camper's own frame, which is where the walk is
          // scripted: on a slope it is not simply the ride height below the floor.
          const body = riddenVehicle.body;
          const groundY = outside.sub(body.position).applyQuaternion(body.quaternion.clone().invert()).y;
          if (beginStepOut(occupant, groundY)) setHint('GETTING OUT…');
        }
        return;
      }
      if (mode === 'vehicle' && riddenVehicle) {
        const state = vehicleInteractionRef.current?.state;
        if (!state || state.phase !== 'driving') return;
        const exit = riddenVehicle.boat ? chooseBoatExit(state, riddenVehicle)
          : chooseVehicleExit(state, riddenVehicle.body, clearVehicleExit);
        if (!exit) { exitBlockedUntilRef.current = performance.now() + 2000; exitBlockedReasonRef.current = 'EXIT BLOCKED'; setHint('EXIT BLOCKED'); return; }
        const worldExit = occupantWorldPose(riddenVehicle.body, exit, state.entrance.quaternion).position;
        const ground = groundHeightAt(worldExit.x, worldExit.z, worldExit.y + 0.5);
        requestVehicleExit(state, exit, worldExit.y - ground < 0.4 && riddenVehicle.body.linearVelocity.length() < 1);
        setHint('GETTING OUT…');
        return;
      }
      if (mode === 'car') {
        // forwardSpeed is signed: backing up, a bail-out rolls the way the car was going.
        const speed = velocityRef.current;
        const heading = car.rotation.y;
        insideBusRef.current = false;
        velocityRef.current = 0;
        beginCarExit(speed, speed >= 0 ? heading : heading + Math.PI);
        setModeRef.current('foot');
        return;
      }
      if (mode === 'train') {
        alightTrain(false);
        return;
      }
      if (mode === 'horse') {
        // Pulls up, then swings down on whichever side has room, his own by custom. The body
        // is walked off the horse by the tick, which ends the ride when the feet are down.
        const state = horseStateRef.current;
        const room = ([1, -1] as const).find((side) => {
          const at = fromFrameLocal(state, { x: MOUNT_STAND.x * side, z: MOUNT_STAND.z });
          const moved = resolveCharacterMovement(physics, state.y, at.x, at.z,
            CHARACTER.radius, CHARACTER.standColliderHeight, WALKER_SOLIDS, 0, false);
          return Math.hypot(moved.x - at.x, moved.z - at.z) < 0.15;
        });
        clearAutoDrive();
        horseStateRef.current = dismountHorse(state, room ?? 1);
        return;
      }
      // Aboard, the thing in front of you is the driver. Read from the frame's own test, so
      // E acts exactly while the prompt says it does; and never twice, since E still
      // reaches here from App while the conversation it opened is up.
      if (mode === 'bus') {
        if (driverInReachRef.current) {
          if (!driverDialogueOpenRef.current) setDriverDialogue(true);
        } else if (busDoorInReachRef.current) {
          // At the door E is the GET OFF button's key, the same request as B.
          applyStopBusRide();
        }
        return;
      }
      if (mode !== 'foot') return;
      if (controlRef.current.seat) {
        leaveSeat('You step out.');
        return;
      }
      // E is one key with one meaning — "deal with the thing in front of me" — and at the
      // fire that thing is a person, not the car. The two can never be in range at once
      // (the camp is a kilometre into the woods and the car is parked in the city), so
      // this is an ordering, not a conflict.
      const listener = campListenerRef.current;
      if (listener >= 0) {
        const line = speak(campVoicesRef.current, listener);
        if (line) sayRef.current(line);
        return;
      }
      // In a place, E is its door, its lights, or the spot searched: what the prompt says.
      const placeSpot = placeSpotRef.current;
      if (placeSpot && placesRef.current) {
        const result = placesRef.current.use(placeSpot, animationClockRef.current, takeItems);
        sys('game', () => `place ${placeSpot.placeId}: ${placeSpot.spot.id}${result.took.length ? `, took ${result.took.map((stack) => `${stack.count} ${stack.item}`).join(', ')}` : ''}`);
        if (result.line) sayRef.current(result.line);
        return;
      }
      const boardable = trainsRef.current?.boardable(person.position.x, person.position.z);
      if (boardable) {
        boardTrain(boardable);
        return;
      }
      const carcass = carcassNearRef.current();
      if (carcass) {
        const taken = takeMeat(carcass, takeItems);
        sayRef.current(taken > 0 ? `${ITEMS.meat.label}, ${taken}` : 'No room to carry it.');
        if (taken > 0) callbacksRef.current.onCombatSound('pickup');
        return;
      }
      // Horse mounting is checked ahead of the car: the two are placed a stone's throw
      // apart from the same drop-off (see beginAutomaticAlight), so whichever the rider
      // is actually standing next to wins — canMount's own range check does the real
      // filtering, this ordering only matters in the unlikely case both are in range.
      adoptNearestHorse();
      if (horseReadyRef.current) {
        const riderPoint = { x: person.position.x, z: person.position.z };
        if (canMountHorse(horseStateRef.current, riderPoint)) {
          // Already on the way to it: a second E is the same request.
          if (!approachRef.current && !vehicleMoveRef.current && !riderRef.current.squaring) approachHorse();
          return;
        }
      }
      // Already walking to a door, or getting in: a second E is the same request.
      if (approachRef.current || vehicleMoveRef.current) return;
      // Whichever is nearest of the car and every vehicle in reach of its own door.
      const spawned = nearestGtaVehicleInReach(allGtaVehicles(), person.position);
      // Compared on the ground plane: while aboard the bus the pill's feet are a
      // saloon floor above the road, and a 3D distance would read that as further out.
      const toCar = carSpawnedRef.current
        ? Math.hypot(person.position.x - car.position.x, person.position.z - car.position.z)
        : Number.POSITIVE_INFINITY;
      const peerRide = nearestPeerSeat();
      if (peerRide && peerRide.distance < Math.min(spawned?.distance ?? Number.POSITIVE_INFINITY, toCar)) {
        takeSeat(peerRide.owner, peerRide.seat, peerRide.name);
        return;
      }
      const ladder = rearLadderAt(allGtaVehicles(), person.position);
      if (ladder || (spawned && spawned.distance < toCar)) {
        const model = boxmanRef.current;
        if (!model) { setHint('CHARACTER LOADING'); return; }
        const vehicle = ladder ?? spawned!.vehicle;
        const body = vehicle.body;
        const inverse = body.quaternion.clone().invert();
        const local = person.position.clone().sub(body.position).applyQuaternion(inverse);
        if (ladder) {
          const occupant = beginRearClimb(local, personHeadingRef.current - bodyHeading(body));
          camperCabinRef.current = { vehicle, occupant, previousPosition: local.clone(), previousRotation: cabinRotation(occupant) };
        } else if (!spawned!.entrance) {
          // A camper: in through the side door on foot, not straight into a seat.
          const occupant = beginStepIn(local, personHeadingRef.current - bodyHeading(body));
          camperCabinRef.current = {
            vehicle: vehicle, occupant, previousPosition: local.clone(), previousRotation: cabinRotation(occupant),
          };
        } else {
          const state = createVehicleInteraction(vehicle.kind, spawned!.entrance.seat, spawned!.entrance.entrance,
            local, inverse.clone().multiply(person.quaternion), (clip) => model.duration(clip));
          if (!state) { setHint('VEHICLE ANIMATIONS UNAVAILABLE'); return; }
          vehicleInteractionRef.current = { vehicle: vehicle, state, previousPosition: state.localPosition.clone(), previousRotation: state.localRotation.clone() };
        }
        exitBlockedUntilRef.current = 0;
        // Suspension raycasts also see bodies whose contact mask is zero.
        // Remove the occupant entirely until it is outside the vehicle again.
        if (personBodyRef.current) physics.removeBody(personBodyRef.current);
        person.visible = true;
        personFadeRef.current = 1;
        for (const material of model.materials) { material.opacity = 1; material.transparent = false; material.needsUpdate = true; }
        exitMomentumRef.current.set(0, 0, 0);
        insideBusRef.current = false;
        velocityRef.current = 0;
        setHint('GETTING IN…');
        activeVehicleRef.current = vehicle;
        markGtaVehicleEntered(vehicle);
        // Left in the car if there is no room for it, to be taken another time.
        if (vehicle.spareCan && takeItems([{ item: 'gas-can', count: 1 }])) {
          spareCansTakenRef.current.add(vehicle.spareCan);
          vehicle.spareCan = null;
          sayRef.current('A gas can on the back seat. Full.');
        }
        callbacksRef.current.onVehicleKind(vehicle.kind);
        callbacksRef.current.onHeadlights?.(vehicle.headlightsOn);
        setMode('vehicle');
        return;
      }
      if (toCar > CAR_ENTER_RADIUS) return;
      approachCar();
    };

    /** The nearest vehicle someone else drives with a seat free, within reach of the walker. */
    const nearestPeerSeat = () => {
      const board = controlRef.current.board;
      if (!board || !controlRef.current.multiplayer) return null;
      let best: PeerSeatOffer | null = null;
      for (const ride of board.rides.values()) {
        if (ride.owner === controlRef.current.multiplayer.selfId) continue;
        const distance = Math.hypot(ride.x - person.position.x, ride.z - person.position.z);
        // A body's length is most of the reach: from a car's door the origin is a couple of metres off.
        if (distance > PEER_SEAT_REACH || Math.abs(ride.y - person.position.y) > 4) continue;
        const seat = freeSeat(ride.owner, ride.capacity, board.seats);
        if (seat === null) continue;
        if (!best || distance < best.distance) {
          best = { owner: ride.owner, seat, name: ride.name, distance, x: ride.x, y: ride.y, z: ride.z };
        }
      }
      return best;
    };

    nearestPeerSeatRef.current = nearestPeerSeat;

    /** Sits the walker in a seat of someone else's vehicle. It rides with the vehicle from
     * here (carrySeatedPerson), out of the physics world so its own body is not a second
     * thing inside the car. */
    const takeSeat = (owner: string, seat: number, name: string) => {
      const control = controlRef.current;
      ballRef.current.active = false;
      if (personBodyRef.current) physics.removeBody(personBodyRef.current);
      control.seat = { o: owner, i: seat };
      person.visible = true;
      personFadeRef.current = 1;
      insideBusRef.current = false;
      velocityRef.current = 0;
      exitMomentumRef.current.set(0, 0, 0);
      setHint(null);
      sayRef.current(`${name}'s ride, seat ${seat + 1}. E to get out.`);
    };

    /** Gets out beside the vehicle (or where the seat was, if it is gone), back on foot. */
    const leaveSeat = (line: string | null) => {
      const control = controlRef.current;
      const claim = control.seat;
      if (!claim) return;
      const ride = control.board?.rides.get(claim.o);
      let x = person.position.x;
      let z = person.position.z;
      let heading = personHeadingRef.current;
      if (ride) {
        // The side the seat is on, a body's width and a little out: a door, not the road's middle.
        const out = Math.sign(seatPosition(ride.driver, claim.i).x) || 1;
        x = ride.x + Math.cos(ride.h) * out * 2.4;
        z = ride.z - Math.sin(ride.h) * out * 2.4;
        heading = ride.h;
      }
      control.seat = null;
      const ground = settleOnSurface(x, z, person.position.y + 1).y;
      placePerson(x, ground, z, heading);
      personVerticalRef.current.verticalVelocity = 0;
      personVerticalRef.current.grounded = true;
      personSwimRef.current = { swimming: false, vx: 0, vz: 0 };
      if (personBodyRef.current) {
        personBodyRef.current.userData.mask = CATEGORY_ALL;
        personBodyRef.current.position.copy(person.position);
        previousPersonPointRef.current.copy(person.position);
        physics.addBody(personBodyRef.current);
      }
      if (line) sayRef.current(line);
    };
    leaveSeatRef.current = leaveSeat;

    /** Every tick a passenger sits where the drawn vehicle's seat is, and gets out when the
     * seat is no longer theirs: the driver left, the room dropped, or another claim won it. */
    const carrySeatedPerson = (motion: BoxmanMotion) => {
      const control = controlRef.current;
      const claim = control.seat;
      if (!claim) return;
      const self = control.multiplayer?.selfId;
      const ride = control.board?.rides.get(claim.o);
      const status = self && control.board ? seatStatus(self, claim, !!ride, control.board.seats) : 'gone';
      if (status === 'gone' || status === 'lost') {
        leaveSeat(status === 'lost' ? 'That seat is taken.' : 'The ride is over.');
        return;
      }
      // Pending: the board does not list the claim yet. Keep the seat, where the ride puts it.
      if (!ride) return;
      seatWorldPosition(ride, claim.i, person.position);
      person.rotation.set(0, ride.h, 0);
      personHeadingRef.current = ride.h;
      person.visible = true;
      motion.scripted = 'sitting';
      motion.scriptedRate = undefined;
      velocityRef.current = 0;
      if (personBodyRef.current) personBodyRef.current.position.copy(person.position);
    };
    carrySeatedPersonRef.current = carrySeatedPerson;

    /** Puts the player in the seat: the end of the walk to the door, or straight away. */
    /** Puts the player in the car's seat: the end of getting in, or straight away. */
    const enterCar = () => {
      approachRef.current = null;
      vehicleMoveRef.current = null;
      person.visible = false;
      insideBusRef.current = false;
      velocityRef.current = 0;
      setHint(null);
      headingRef.current = car.rotation.y;
      setMode('car');
    };

    /** The car's frame for the walk to its door and the moves in and out: where it is,
     * which way it faces, and its footprint, door and seat in its own frame. */
    const carFrame = () => ({
      x: car.position.x, z: car.position.z, heading: car.rotation.y, box: CAR_FOOTPRINT, door: CAR_DOOR_STAND,
      seat: CAR_SEAT,
    });
    /** The horse's, for the walk up to `side` of it. */
    const horseFrame = (side: 1 | -1 = horseStateRef.current.side) => ({
      x: horseStateRef.current.x, z: horseStateRef.current.z, heading: horseStateRef.current.heading, box: HORSE_FOOTPRINT,
      door: { x: MOUNT_STAND.x * side, z: MOUNT_STAND.z },
    });
    /** A frame's local (x, z) out into the world, as computeRiderWorldPosition does. */
    const fromFrameLocal = (frame: { x: number; z: number; heading: number }, local: { x: number; z: number }) => {
      const cos = Math.cos(frame.heading);
      const sin = Math.sin(frame.heading);
      return { x: frame.x + local.x * cos + local.z * sin, z: frame.z - local.x * sin + local.z * cos };
    };
    /** Starts getting in from where the walk to the door left the player. */
    const beginCarEnter = () => {
      const frame = carFrame();
      approachRef.current = null;
      vehicleMoveRef.current = {
        steps: enterSequence(false),
        elapsed: 0,
        entering: true,
        startLocal: toFrameLocal(frame, person.position.x, person.position.z),
        startHeading: personHeadingRef.current,
        rollHeading: 0,
        rollSpeed: 0,
      };
    };

    /**
     * Gets out of the car the way the boxman does (vehicleMoves.ts): out of the seat and
     * shut the door, or, out of a car still moving, thrown clear of the door rolling on
     * along `travelHeading`. Puts the body where the move starts; the caller switches to
     * foot.
     */
    const beginCarExit = (speed: number, travelHeading: number) => {
      approachRef.current = null;
      const frame = carFrame();
      const steps = exitSequence(speed);
      const startLocal = steps[0].motion === 'roll' ? frame.door : frame.seat;
      const at = fromFrameLocal(frame, startLocal);
      placePerson(at.x, car.position.y, at.z, frame.heading);
      personVerticalRef.current.verticalVelocity = 0;
      personVerticalRef.current.grounded = true;
      personSwimRef.current = initialSwimBody();
      vehicleMoveRef.current = {
        steps,
        elapsed: 0,
        entering: false,
        startLocal,
        startHeading: frame.heading,
        rollHeading: travelHeading,
        rollSpeed: Math.abs(speed),
      };
    };
    /** World (x, z) into a frame's local axes, the inverse of computeRiderWorldPosition. */
    const toFrameLocal = (frame: { x: number; z: number; heading: number }, x: number, z: number) => {
      const cos = Math.cos(frame.heading);
      const sin = Math.sin(frame.heading);
      const dx = x - frame.x;
      const dz = z - frame.z;
      return { x: dx * cos - dz * sin, z: dx * sin + dz * cos };
    };

    /**
     * Gets in the car by walking to its door first, round the car if the door is on the
     * far side (approachPath.ts). Straight in when there is no walk to do: already at the
     * door, curled into the ball, or swimming, where a stroll round the bonnet makes no
     * sense and the old instant entry is the honest answer.
     */
    const approachCar = () => {
      const frame = carFrame();
      const here = toFrameLocal(frame, person.position.x, person.position.z);
      const walk = beginApproach(planAroundBox(here, frame.door, frame.box, CHARACTER.radius));
      if (ballRef.current.active || personSwimRef.current.swimming) {
        enterCar();
        return;
      }
      if (stepApproach(walk, here, 0).arrived) {
        beginCarEnter();
        return;
      }
      approachRef.current = { walk, to: 'car' };
    };

    /** Walks up to the horse on the side the player is already on, squares up to it and
     * mounts. Straight up from the ball or the water, as with the car. */
    /** Makes the nearest horse the one the refs name, if one of the herd is nearer than that
     * is: the two change places, and nothing moves. */
    const adoptNearestHorse = () => {
      const herd = herdRef.current;
      const horse = horseRef.current;
      if (!herd || !horse || approachRef.current || riderRef.current.squaring || controlRef.current.mode !== 'foot') return;
      const found = herd.inReach(person.position);
      if (!found) return;
      const own = horseStateRef.current;
      if (horseReadyRef.current && canMountHorse(own, person.position)
        && Math.hypot(own.x - person.position.x, own.z - person.position.z) <= found.distance) return;
      const left: LooseHorse | null = horseReadyRef.current && horseModelRef.current
        ? { ...horseSelfRef.current, state: own, model: horseModelRef.current } : null;
      herd.take(found.horse);
      if (left) {
        horse.remove(left.model.group);
        herd.give(left);
      }
      const { key, seed, roam, hurt, state, model } = found.horse;
      if (!horse.parent) scene.add(horse);
      horse.add(model.group);
      horseModelRef.current = model;
      horseReadyRef.current = true;
      horseSelfRef.current = { key, seed, roam, hurt };
      horseStateRef.current = state;
      horse.position.set(state.x, state.y, state.z);
      horse.rotation.y = state.heading;
      horseSlopeRef.current.x = Number.NaN;
      horseInMeadowRef.current = false;
    };
    adoptNearestHorseRef.current = adoptNearestHorse;
    carcassNearRef.current = () => carcassInReach(
      [...(wildlifeRef.current?.carcasses() ?? []), ...(herdRef.current?.carcasses() ?? [])], person.position,
    );
    const approachHorse = () => {
      const local = toFrameLocal(horseFrame(), person.position.x, person.position.z);
      const side = local.x >= 0 ? 1 : -1;
      horseStateRef.current = { ...horseStateRef.current, side };
      const frame = horseFrame(side);
      if (ballRef.current.active || personSwimRef.current.swimming) {
        ballRef.current.active = false;
        climbOn();
        return;
      }
      const walk = beginApproach(planAroundBox(local, frame.door, frame.box, CHARACTER.radius));
      if (stepApproach(walk, local, 0).arrived) beginSquaring();
      else approachRef.current = { walk, to: 'horse' };
    };
    const beginSquaring = () => {
      approachRef.current = null;
      riderRef.current.squaring = {
        elapsed: 0, side: horseStateRef.current.side, x: person.position.x, z: person.position.z, heading: personHeadingRef.current,
      };
    };
    /** The end of the walk and the squaring up: from here the ride has the body. */
    const climbOn = () => {
      const state = horseStateRef.current;
      riderRef.current.squaring = null;
      riderRef.current.step = person.position.y - state.y;
      horseStateRef.current = mountHorse(state, { x: state.x, z: state.z }, state.side);
      horseInMeadowRef.current = false;
      insideBusRef.current = false;
      velocityRef.current = 0;
      setHint(null);
      setMode('horse');
    };
    /** One tick of squaring up: onto the spot by the squaring, facing the saddle. */
    const stepSquaring = (input: PlayerInputState, dt: number): FootScriptTick => {
      const squaring = riderRef.current.squaring;
      if (!squaring) return NO_FOOT_SCRIPT;
      const steered = input.forward !== 0 || input.turn !== 0 || input.jump || input.crouch;
      if (steered || personSwimRef.current.swimming || horseStateRef.current.mode !== 'idle') {
        riderRef.current.squaring = null;
        return NO_FOOT_SCRIPT;
      }
      squaring.elapsed += dt;
      const eased = easeVehicleMove(squaring.elapsed / SQUARING_SECONDS);
      const frame = horseFrame(squaring.side);
      const at = fromFrameLocal(frame, frame.door);
      person.position.x = THREE.MathUtils.lerp(squaring.x, at.x, eased);
      person.position.z = THREE.MathUtils.lerp(squaring.z, at.z, eased);
      personHeadingRef.current = squaring.heading
        + wrapAngle(frame.heading + MOUNT_STAND.facing * squaring.side - squaring.heading) * eased;
      riderRef.current.weight = eased;
      if (squaring.elapsed >= SQUARING_SECONDS) climbOn();
      return { pace: 0, hold: true, clip: null };
    };

    /**
     * One tick of the walk to a door, ahead of the on-foot controller. Any steering of the
     * player's own (WASD, a jump, curling up) takes the body back and drops the walk, as
     * does no longer being on foot. Arriving starts getting in.
     */
    const stepApproachWalk = (input: PlayerInputState, dt: number): FootScriptTick => {
      const approach = approachRef.current;
      if (!approach) return NO_FOOT_SCRIPT;
      const steered = input.forward !== 0 || input.turn !== 0 || input.jump || input.crouch;
      const gone = approach.to === 'car' ? !carSpawnedRef.current : horseStateRef.current.mode !== 'idle';
      if (gone || steered || personSwimRef.current.swimming) {
        approachRef.current = null;
        return NO_FOOT_SCRIPT;
      }
      const frame = approach.to === 'car' ? carFrame() : horseFrame();
      const here = toFrameLocal(frame, person.position.x, person.position.z);
      if (Math.hypot(here.x - frame.door.x, here.z - frame.door.z) > APPROACH_ABANDON_DISTANCE) {
        approachRef.current = null;
        return NO_FOOT_SCRIPT;
      }
      const step = stepApproach(approach.walk, here, dt);
      if (step.arrived) {
        if (approach.to === 'horse') {
          beginSquaring();
          return stepSquaring(input, 0);
        }
        beginCarEnter();
        return stepVehicleMove(input, 0);
      }
      const want = fromFrameLocal(frame, step.target);
      const wantHeading = Math.atan2(want.x - person.position.x, want.z - person.position.z);
      const turn = Math.atan2(Math.sin(wantHeading - personHeadingRef.current), Math.cos(wantHeading - personHeadingRef.current));
      const reach = APPROACH_TURN_RATE * dt;
      personHeadingRef.current += Math.max(-reach, Math.min(reach, turn));
      let remaining = Math.hypot(step.target.x - here.x, step.target.z - here.z);
      const { waypoints, index } = approach.walk;
      for (let leg = index + 1; leg < waypoints.length; leg += 1) {
        remaining += Math.hypot(waypoints[leg].x - waypoints[leg - 1].x, waypoints[leg].z - waypoints[leg - 1].z);
      }
      const pace = remaining > APPROACH_RUN_FROM ? MOVEMENT.personRunSpeed : MOVEMENT.personWalkSpeed;
      return { pace, hold: false, clip: null };
    };

    /** Where each kind of step leaves the body, in the vehicle's frame. */
    const vehicleMoveEnd = (motion: VehicleMoveMotion, frame: { door: { x: number; z: number }; seat: { x: number; z: number } }) => (
      motion === 'into-seat' ? frame.seat : frame.door
    );

    /**
     * One tick of getting in or out (vehicleMoves.ts). The door and seat steps place the
     * body themselves, eased between the door and the seat and turned to face along the
     * vehicle, and hold the controller still; the roll hands it a pace along the way the
     * vehicle was going, so collision still stops it at a wall. Steering lets go where the
     * step allows it; the end of getting in takes the seat.
     */
    const stepVehicleMove = (input: PlayerInputState, dt: number): FootScriptTick => {
      const move = vehicleMoveRef.current;
      if (!move) return NO_FOOT_SCRIPT;
      if (!carSpawnedRef.current || personSwimRef.current.swimming) {
        vehicleMoveRef.current = null;
        return NO_FOOT_SCRIPT;
      }
      move.elapsed += Math.max(0, dt);
      const sample = sampleVehicleMove(move.steps, move.elapsed);
      if (!sample.step) {
        vehicleMoveRef.current = null;
        if (move.entering) enterCar();
        return NO_FOOT_SCRIPT;
      }
      const steered = input.forward !== 0 || input.turn !== 0 || input.jump || input.crouch;
      if (steered && sample.step.cancellable) {
        vehicleMoveRef.current = null;
        return NO_FOOT_SCRIPT;
      }
      if (sample.step.motion === 'roll') {
        personHeadingRef.current = move.rollHeading;
        const pace = rollPace(move.rollSpeed, sample.progress * sample.step.seconds);
        // Slow enough to be a stride now: the roll is over bar the getting up, which the
        // clip does in place.
        return { pace: pace > 0.3 ? pace : 0, hold: pace <= 0.3, clip: sample.step.clip };
      }
      const frame = carFrame();
      const from = sample.index === 0 ? move.startLocal : vehicleMoveEnd(move.steps[sample.index - 1].motion, frame);
      const to = vehicleMoveEnd(sample.step.motion, frame);
      const eased = easeVehicleMove(sample.progress);
      const at = fromFrameLocal(frame, {
        x: from.x + (to.x - from.x) * eased,
        z: from.z + (to.z - from.z) * eased,
      });
      person.position.x = at.x;
      person.position.z = at.z;
      // Turned from however the walk left the body to along the vehicle, the short way,
      // over the first step; along it for the rest.
      const turnIn = sample.index === 0 ? eased : 1;
      const offset = Math.atan2(Math.sin(frame.heading - move.startHeading), Math.cos(frame.heading - move.startHeading));
      personHeadingRef.current = move.startHeading + offset * turnIn;
      return { pace: 0, hold: true, clip: sample.step.clip };
    };

    footScriptRef.current = (input, dt) => {
      if (controlRef.current.mode !== 'foot') {
        approachRef.current = null;
        vehicleMoveRef.current = null;
        riderRef.current.squaring = null;
        return NO_FOOT_SCRIPT;
      }
      if (riderRef.current.squaring) return stepSquaring(input, dt);
      return vehicleMoveRef.current ? stepVehicleMove(input, dt) : stepApproachWalk(input, dt);
    };

    /**
     * Puts a car where the player can walk into it, whether or not one was in the world
     * before. The offset is the alight offset mirrored, so spawning and then pressing E
     * is the exact inverse of getting out: the car lands where it would have been parked
     * had the player just stepped off it, which is the one placement guaranteed to be
     * inside CAR_ENTER_RADIUS.
     *
     * Re-spawning an existing car recalls it instead of making a second one. There is one
     * car model and one chassis body in this scene and both are shared with the frame
     * loop, so "spawn" here always means "move the car", never "build another".
     */
    const applySpawnCar = () => {
      // A car cannot be summoned out from under a moving bus: the ride owns the player's
      // position until it sets them down, the same reason teleporting is refused midway.
      if (!canRelocateWorld(busLifecycleRef.current)) return false;
      if (controlRef.current.mode === 'train') return false;
      const carVehicle = carVehicleRef.current;
      if (!carVehicle) return false;
      const mode = controlRef.current.mode;
      // Already at the wheel: there is nothing to summon, and moving the car would be
      // teleporting the player rather than parking a vehicle for them.
      if (mode === 'car') return false;
      const ridden = mode === 'vehicle' ? activeVehicleRef.current : null;
      const rider = ridden ? ridden.group : mode === 'blob' ? blob : person;
      const heading = ridden ? bodyHeading(ridden.body)
        : mode === 'blob' ? blobHeadingRef.current : personHeadingRef.current;
      const { right } = basis(heading);
      const x = rider.position.x + right.x * CAR.alightSideOffset;
      const z = rider.position.z + right.z * CAR.alightSideOffset;
      car.position.set(x, groundHeightAt(x, z, rider.position.y + 0.3), z);
      car.rotation.y = heading;
      // The log line is not idempotent, and a recall is not a load.
      if (!carSpawnedRef.current) {
        if (carModelRef.current) setCarShown(carModelRef.current, true);
        carSpawnedRef.current = true;
        sys('game', () => `car summoned beside the player at ${spot(car.position)}; its body joins the physics world`);
        physicsRef.current?.addBody(carVehicle.chassis);
        physicsRef.current?.addVehicle(carVehicle);
        if (isDevModeEnabled()) pushLog('info', 'load', 'car model ready');
      }
      // The chassis is still wherever the detached body was left, and it carries the
      // velocity and steering from the last time anyone drove. This both moves it and
      // stands it still, so a recalled car does not drive off on its own.
      syncCarBodyFromGroup(carVehicle, car);
      headingRef.current = heading;
      // Recalling the car *is* the recovery from drowning it (backlog item 10 asks for
      // that to be an explicit decision rather than a silent teleport): the player asks
      // for a car, and the one they get is dry, upright and running. Without this reset a
      // recalled car would arrive still `submerged` and sink into the road beside them.
      carWaterRef.current = initialCarWaterState();
      car.rotation.x = 0;
      return true;
    };

    /**
     * Stands a library model on the ground a few metres in front of whichever body the
     * player currently is, turned to face them.
     *
     * Placed through the same ground sampler everything else uses, so a model spawned on a
     * landuse mound stands on it rather than sinking to the base plane — the bug this
     * branch has been fixing everywhere else.
     */
    const applySpawnModel = async (model: RemoteModel): Promise<RemoteModel> => {
      const mode = controlRef.current.mode;
      const ridden = mode === 'vehicle' ? activeVehicleRef.current : null;
      const body = ridden ? ridden.group : mode === 'blob' ? blob : mode === 'car' ? car : person;
      const heading = ridden ? bodyHeading(ridden.body) : mode === 'blob' ? blobHeadingRef.current
        : mode === 'car' ? car.rotation.y : personHeadingRef.current;
      const { forward } = basis(heading);
      const x = body.position.x + forward.x * SPAWN_FORWARD_DISTANCE;
      const z = body.position.z + forward.z * SPAWN_FORWARD_DISTANCE;

      const spawned = await loadSpawnedModel(model);
      // Disposed mid-flight: the scene went away while the GLB was downloading, and adding
      // it now would leak a group onto a torn-down scene.
      if (disposedRef.current) {
        spawned.dispose();
        return model;
      }
      spawned.group.position.set(x, groundHeightAt(x, z), z);
      // Turned to face the player rather than away — you spawn a model to look at it.
      spawned.group.rotation.y = heading + Math.PI;
      scene.add(spawned.group);
      spawnedModelsRef.current.push(spawned);
      pushLog('info', 'models', `spawned ${model.fileName}`);
      return model;
    };

    const applyTipLastSpawnedModel = (): RemoteModel | null => {
      const spawned = spawnedModelsRef.current;
      const last = spawned[spawned.length - 1];
      if (!last) return null;
      last.tip();
      return last.model;
    };

    const applyClearSpawnedModels = (): number => {
      const spawned = spawnedModelsRef.current;
      for (const entry of spawned) entry.dispose();
      const count = spawned.length;
      spawnedModelsRef.current = [];
      return count;
    };

    /** Takes the CRT TV out of the scene and the physics world, and stops its clip. */
    const removeCrtTelevision = () => {
      const television = crtTelevisionRef.current;
      if (!television) return;
      scene.remove(television.group);
      physics.removeBody(television.body);
      television.dispose();
      crtTelevisionRef.current = null;
      crtSedanRef.current = null;
    };

    /**
     * Stands the CRT TV beside a sedan just parked: made for the first sedan, moved to each
     * one after, so one clip plays at most. The passenger side first, behind the driver's
     * door if the TV would stand in a post, a wall or another vehicle there
     * (crtTelevisionPlacement.ts).
     */
    const placeCrtTelevision = (sedan: GtaVehicle) => {
      let television = crtTelevisionRef.current;
      if (!television) {
        television = createCrtTelevision();
        crtTelevisionRef.current = television;
        scene.add(television.group);
        physics.addBody(television.body);
      }
      const { position } = sedan.body;
      const groundY = groundHeightAt(position.x, position.z, position.y + 1);
      const groundAt = (x: number, z: number) => groundHeightAt(x, z, groundY + 1);
      const bodies = physics.bodies();
      const ignored = [television.body, sedan.body];
      const spot = pickCrtSpot(crtTelevisionSpots(position.x, position.z, bodyHeading(sedan.body)), (candidate) =>
        television.fitsAt(bodies, candidate.x, groundAt(candidate.x, candidate.z), candidate.z, candidate.yaw, ignored));
      television.place(spot.x, groundAt(spot.x, spot.z), spot.z, spot.yaw);
      crtSedanRef.current = sedan;
    };

    /** Takes a vehicle out of the scene and the physics world, spawned or ambient. */
    const removeGtaVehicle = (vehicle: GtaVehicle) => {
      if (activeVehicleRef.current === vehicle && !finishVehicleExit(true)) return;
      scene.remove(vehicle.group);
      vehicle.lights.dispose();
      physics.removeBody(vehicle.body);
      if (vehicle.gear) physics.removeVehicle(vehicle.gear);
      vehicle.camper?.television.dispose();
      vehicleHistoriesRef.current.delete(vehicle);
      gtaVehiclesRef.current = gtaVehiclesRef.current.filter((entry) => entry !== vehicle);
      trafficVehiclesRef.current = trafficVehiclesRef.current.filter((entry) => entry !== vehicle);
      for (const [key, entry] of trafficCellsRef.current) {
        if (entry === vehicle) trafficCellsRef.current.delete(key);
      }
      for (const [key, entry] of boatsRef.current) {
        if (entry === vehicle) boatsRef.current.delete(key);
      }
      if (crtSedanRef.current === vehicle) removeCrtTelevision();
    };

    /**
     * Loads one ambient car and stands it at a seeded cell's spot, added to the world and
     * recorded against its cell. Returns false, leaving the interval to try again, when the
     * spot turns out to be inside a building, a lamp or another body once the model's real
     * footprint is known.
     */
    const spawnTrafficAt = async (spot: TrafficSpot, groundY: number, cellKey: string) => {
      const model = TRAFFIC_MODELS[spot.modelIndex];
      const object = await instantiateTrafficScene(model, spot.paint).catch((error: unknown) => {
        console.error(`[terminalvelocity] traffic model ${model.file} failed to load`, error);
        return null;
      });
      if (!object || disposedRef.current) return false;
      // Its paint has just been laid on a canvas: sent up in one frame, measured in the next
      // and drawn in the one after, not all in the frame its file arrived.
      await nextFrame();
      if (disposedRef.current) return false;
      object.traverse((child) => {
        const map = child instanceof THREE.Mesh ? (child.material as THREE.MeshStandardMaterial).map : null;
        if (map) gl.initTexture(map);
      });
      await nextFrame();
      if (disposedRef.current) return false;
      const prepared = prepareTrafficModel(object, model);
      // The car's world footprint at this heading, inset a little so a wing over a kerb is
      // not enough to reject an otherwise clear spot.
      const halfW = prepared.width * 0.5 * 0.8;
      const halfL = prepared.length * 0.5 * 0.8;
      const cos = Math.abs(Math.cos(spot.heading));
      const sin = Math.abs(Math.sin(spot.heading));
      const hx = halfW * cos + halfL * sin;
      const hz = halfW * sin + halfL * cos;
      const y0 = groundY;
      const y1 = groundY + prepared.height;
      const blocked = physics.bodies().some((body) => {
        if (body === physics.ground) return false;
        const aabb = body.aabb;
        return aabb.max.x > spot.x - hx && aabb.min.x < spot.x + hx
          && aabb.max.z > spot.z - hz && aabb.min.z < spot.z + hz
          && aabb.max.y > y0 && aabb.min.y < y1;
      });
      if (blocked || disposedRef.current) return false;
      vehicleCounterRef.current += 1;
      const vehicle = createTrafficVehicle(
        prepared.scene, `traffic-${vehicleCounterRef.current}`, prepared.metadata, prepared.visualWheels, model.file,
        {
          headlightsOn: false, entered: false, paint: spot.paint, fuel: spot.fuel,
          spareCan: spot.spareCan && !spareCansTakenRef.current.has(cellKey) ? cellKey : null,
        },
      );
      placeGtaVehicle(vehicle, spot.x, groundY, spot.z, spot.heading);
      scene.add(vehicle.group);
      physics.addBody(vehicle.body);
      if (vehicle.gear) physics.addVehicle(vehicle.gear);
      trafficVehiclesRef.current = [...trafficVehiclesRef.current, vehicle];
      trafficCellsRef.current.set(cellKey, vehicle);
      return true;
    };

    /**
     * Keeps the streets sparsely parked, deterministically: drops ambient cars the player has
     * left far behind and, at most once an interval, fills the nearest seeded cell round the
     * player that has a car but is not yet filled. A cell's spot and model come from its
     * coordinates alone (trafficVehicles.ts), so a street keeps the same cars however the
     * player approaches it. Called from the frame loop's quarter-second tick.
     */
    const streamTraffic = (time: number, player: THREE.Vector3) => {
      if (disposedRef.current || !drawWorldRef.current) return;
      const data = currentDataRef.current;
      if (!data || !data.roads.length) return;
      for (const [key, vehicle] of [...trafficCellsRef.current]) {
        if (vehicle === activeVehicleRef.current) continue;
        const dx = vehicle.body.position.x - player.x;
        const dz = vehicle.body.position.z - player.z;
        if (dx * dx + dz * dz > TRAFFIC_DESPAWN_RADIUS * TRAFFIC_DESPAWN_RADIUS) {
          removeGtaVehicle(vehicle);
          trafficCellsRef.current.delete(key);
        }
      }
      // With the landmarks: a car is a model to download and parse, and none is needed yet.
      if (landmarkHoldRef.current) return;
      // One at a time, however slow the line: the nearest empty cell stays the nearest until its
      // car stands in it, and was asked for again every interval meanwhile.
      if (trafficComingRef.current) return;
      if (trafficCellsRef.current.size >= TRAFFIC_TARGET) return;
      if (time - lastTrafficSpawnRef.current < TRAFFIC_SPAWN_INTERVAL_MS) return;
      // The nearest cell round the player that is seeded with a car and not yet filled.
      const cell = TRAFFIC_CELL_SIZE;
      const c0x = Math.floor((player.x - TRAFFIC_SPAWN_RADIUS) / cell);
      const c1x = Math.floor((player.x + TRAFFIC_SPAWN_RADIUS) / cell);
      const c0z = Math.floor((player.z - TRAFFIC_SPAWN_RADIUS) / cell);
      const c1z = Math.floor((player.z + TRAFFIC_SPAWN_RADIUS) / cell);
      let bestKey: string | null = null;
      let bestCx = 0;
      let bestCz = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let cx = c0x; cx <= c1x; cx += 1) {
        for (let cz = c0z; cz <= c1z; cz += 1) {
          const key = trafficCellKey(cx, cz);
          if (trafficCellsRef.current.has(key) || !trafficCellHasCar(cx, cz)) continue;
          const midX = (cx + 0.5) * cell;
          const midZ = (cz + 0.5) * cell;
          const distance = (midX - player.x) ** 2 + (midZ - player.z) ** 2;
          if (distance > TRAFFIC_SPAWN_RADIUS * TRAFFIC_SPAWN_RADIUS || distance >= bestDistance) continue;
          bestDistance = distance;
          bestKey = key;
          bestCx = cx;
          bestCz = cz;
        }
      }
      if (bestKey === null) return;
      const spot = resolveTrafficCellSpot(data.roads, bestCx, bestCz, player, TRAFFIC_MIN_PLAYER_DISTANCE);
      if (!spot) return;
      const groundY = groundHeightAt(spot.x, spot.z);
      if (!Number.isFinite(groundY) || waterSurfaceAt(spot.x, spot.z) !== null) return;
      lastTrafficSpawnRef.current = time;
      trafficComingRef.current = true;
      void spawnTrafficAt(spot, groundY, bestKey).finally(() => { trafficComingRef.current = false; });
    };
    streamTrafficRef.current = streamTraffic;

    /** Whether some other body, a boat or a pier, is where this one would float. */
    const boatBerthTaken = (model: BoatModel, x: number, y: number, z: number, heading: number) => {
      const cos = Math.abs(Math.cos(heading));
      const sin = Math.abs(Math.sin(heading));
      const hx = (model.beam * cos + model.length * sin) / 2;
      const hz = (model.beam * sin + model.length * cos) / 2;
      return physics.bodies().some(({ aabb, id }) => id !== physics.ground.id
        && aabb.max.x > x - hx && aabb.min.x < x + hx && aabb.max.z > z - hz && aabb.min.z < z + hz
        && aabb.max.y > y - model.draft && aabb.min.y < y + model.freeboard);
    };
    const launchBoat = (vehicle: GtaVehicle, x: number, surface: number, z: number, heading: number) => {
      placeGtaVehicle(vehicle, x, surface, z, heading);
      scene.add(vehicle.group);
      physics.addBody(vehicle.body);
    };
    /** The moorings of the map being played (boatField.ts), and the one being gathered. */
    const moorings = {
      data: null as WorldData | null,
      water: null as WaterIndex | null,
      job: null as ReturnType<typeof gatherMooringsJob> | null,
      map: null as BoatMap | null,
      cells: new Map<string, BoatSpot[]>(),
      /** The berth of each mapped ship asked for so far, by its id. */
      berths: new Map<string, BoatSpot | null>(),
      taken: new Set<string>(),
      lastAt: 0,
    };
    /** Puts a boat at its mooring, unless something lies there already. */
    const moorBoat = (spot: BoatSpot, time: number) => {
      moorings.lastAt = time;
      const model = BOAT_MODELS[spot.modelIndex];
      if (boatBerthTaken(model, spot.x, spot.surface, spot.z, spot.heading)) {
        moorings.taken.add(spot.key);
        return;
      }
      vehicleCounterRef.current += 1;
      const vehicle = createBoatVehicle(model, `boat-${vehicleCounterRef.current}`, {
        headlightsOn: false, entered: false, paint: spot.paint, fuel: spot.fuel,
      });
      launchBoat(vehicle, spot.x, spot.surface, spot.z, spot.heading);
      boatsRef.current.set(spot.key, vehicle);
    };
    /**
     * Keeps boats moored round the player, as streamTraffic keeps cars parked: the same
     * boats at the same quay every time, the nearest first, one an interval. Called with it.
     */
    const streamBoats = (time: number, player: THREE.Vector3) => {
      if (disposedRef.current || !drawWorldRef.current) return;
      for (const vehicle of [...boatsRef.current.values()]) {
        if (vehicle === activeVehicleRef.current) continue;
        const { x, z } = vehicle.body.position;
        const farthest = vehicle.boat?.model.ship ? SHIP_DESPAWN_RADIUS : BOAT_DESPAWN_RADIUS;
        if (Math.hypot(x - player.x, z - player.z) > farthest) removeGtaVehicle(vehicle);
      }
      const data = currentDataRef.current;
      if (landmarkHoldRef.current || !data) return;
      if (moorings.data !== data) {
        moorings.data = data;
        moorings.job = gatherMooringsJob(data);
      }
      if (moorings.job) {
        const step = moorings.job.next();
        if (step.done) {
          moorings.job = null;
          moorings.map = step.value;
          moorings.water = null;
        }
        return;
      }
      // Other water, or the same at another height: whatever was worked out from it is stale.
      if (moorings.water !== waterIndexRef.current) {
        moorings.water = waterIndexRef.current;
        moorings.cells.clear();
        moorings.berths.clear();
        moorings.taken.clear();
      }
      const { map } = moorings;
      if (!map || !moorings.water.count || time - moorings.lastAt < BOAT_SPAWN_INTERVAL_MS) return;
      // The ships first, or a rowing boat lies where one is to be; and one at a time, each
      // asking for the water along the whole of itself at many places.
      for (const ship of data.ships ?? []) {
        if (Math.hypot(ship.x - player.x, ship.z - player.z) > SHIP_SPAWN_RADIUS) continue;
        const known = moorings.berths.get(ship.id);
        if (known === undefined) {
          const moored = [...moorings.berths.values()].filter((berth) => berth !== null);
          moorings.berths.set(ship.id, shipBerth(ship, moored, boatWorldRef.current.waterAt));
          return;
        }
        if (!known || boatsRef.current.has(known.key) || moorings.taken.has(known.key)) continue;
        moorBoat(known, time);
        return;
      }
      let small = 0;
      for (const { boat } of boatsRef.current.values()) if (!boat?.model.ship) small += 1;
      if (small >= BOAT_TARGET) return;
      let nearest: BoatSpot | null = null;
      let nearestAt = BOAT_SPAWN_RADIUS;
      let asked = 0;
      const reach = Math.ceil(BOAT_SPAWN_RADIUS / BOAT_CELL);
      const homeX = Math.floor(player.x / BOAT_CELL);
      const homeZ = Math.floor(player.z / BOAT_CELL);
      // Outward ring by ring, a few new squares at a time: each asks the water's depth at
      // some dozens of points.
      for (let ring = 0; ring <= reach && asked < BOAT_CELLS_AT_ONCE; ring += 1) {
        for (let cx = -ring; cx <= ring; cx += 1) {
          for (let cz = -ring; cz <= ring; cz += Math.abs(cx) === ring ? 1 : Math.max(1, ring * 2)) {
            const key = boatCellKey(homeX + cx, homeZ + cz);
            let spots = moorings.cells.get(key);
            if (!spots) {
              if (asked >= BOAT_CELLS_AT_ONCE) continue;
              asked += 1;
              spots = boatsInCell(map, homeX + cx, homeZ + cz, boatWorldRef.current.waterAt);
              moorings.cells.set(key, spots);
            }
            for (const spot of spots) {
              const away = Math.hypot(spot.x - player.x, spot.z - player.z);
              if (away >= nearestAt || away < BOAT_MIN_PLAYER_DISTANCE || boatsRef.current.has(spot.key) || moorings.taken.has(spot.key)) continue;
              nearest = spot;
              nearestAt = away;
            }
          }
        }
      }
      if (nearest) moorBoat(nearest, time);
    };
    streamBoatsRef.current = streamBoats;

    /** A boat from the garage, on the nearest water there is room on. */
    const applySpawnBoat = (modelIndex: number): boolean => {
      const model = BOAT_MODELS[modelIndex];
      if (!model) return false;
      const mode = controlRef.current.mode;
      const anchor = mode === 'vehicle' && activeVehicleRef.current ? activeVehicleRef.current.group
        : mode === 'car' ? car : mode === 'blob' ? blob : mode === 'horse' ? horseRef.current ?? person : person;
      const facing = personHeadingRef.current + (mode === 'foot' ? lookRef.current.yaw : 0);
      const { waterAt } = boatWorldRef.current;
      for (let radius = model.length / 2 + 2; radius <= BOAT_LAUNCH_REACH + model.length; radius += model.ship ? 12 : 3) {
        const directions = Math.max(12, Math.ceil(radius));
        for (let index = 0; index < directions; index += 1) {
          // From straight ahead round to behind, both ways at once.
          const turn = Math.ceil(index / 2) * (index % 2 ? 1 : -1) * (Math.PI * 2 / directions);
          const x = anchor.position.x + Math.sin(facing + turn) * radius;
          const z = anchor.position.z + Math.cos(facing + turn) * radius;
          for (const heading of [facing + turn + Math.PI / 2, facing + turn]) {
            const surface = boatFloatsAt(model, x, z, heading, waterAt, 0.2);
            if (surface === null || boatBerthTaken(model, x, surface, z, heading)) continue;
            vehicleCounterRef.current += 1;
            const vehicle = createBoatVehicle(model, `gta-boat-${vehicleCounterRef.current}`, { paint: vehicleCounterRef.current % model.colors.length });
            launchBoat(vehicle, x, surface, z, heading);
            keepSpawnedVehicle(vehicle);
            pushLog('info', 'vehicles', `spawned ${model.label.toLowerCase()}`);
            return true;
          }
        }
      }
      sayRef.current('No water near enough for a boat.');
      return true;
    };
    /** Counts a vehicle among the ones asked for. Over the cap, the oldest goes, unless it is
     * the one being driven. */
    const keepSpawnedVehicle = (vehicle: GtaVehicle) => {
      gtaVehiclesRef.current = [...gtaVehiclesRef.current, vehicle];
      while (gtaVehiclesRef.current.length > MAX_GTA_VEHICLES) {
        const oldest = gtaVehiclesRef.current.find((entry) => entry !== activeVehicleRef.current);
        if (!oldest) break;
        removeGtaVehicle(oldest);
      }
    };

    /**
     * Parks a gta11 vehicle in front of whatever the player is, facing the way they face,
     * standing on the ground there. A new vehicle each time, unlike the car: they are
     * separate bodies, and several can stand at once.
     */
    const applySpawnVehicle = async (kind: GtaVehicleKind, modelIndex = 0): Promise<boolean> => {
      if (!canRelocateWorld(busLifecycleRef.current)) return false;
      if (controlRef.current.mode === 'bus') return false;
      if (kind === 'boat') return applySpawnBoat(modelIndex);
      // A library model is built the way an ambient car is (its metadata synthesized from the
      // model's bounds), then parked and kept like any hand-spawned vehicle, so the traffic
      // stream never takes it away behind the player.
      const libraryModel = kind === 'traffic' ? TRAFFIC_MODELS[modelIndex] : null;
      if (kind === 'traffic' && !libraryModel) return false;
      // Another livery each time, so asking again for the same car shows what it comes in.
      const paint = libraryModel ? vehicleCounterRef.current % liveriesOf(libraryModel).length : 0;
      const load = libraryModel
        ? instantiateTrafficScene(libraryModel, paint).then((object) => prepareTrafficModel(object, libraryModel))
        : instantiateGtaVehicleScene(kind);
      const sceneObject = await load.catch((error: unknown) => {
        console.error(`[terminalvelocity] ${libraryModel?.file ?? kind} model failed to load`, error);
        return null;
      });
      if (!sceneObject || disposedRef.current) return false;
      // Asked again now the GLB is here: the player may have boarded a bus while it loaded.
      // Widened back out, since the check above narrowed it before the wait.
      const mode = controlRef.current.mode as PlayerMode;
      if (mode === 'bus' || mode === 'train' || !canRelocateWorld(busLifecycleRef.current)) return false;
      const ridden = mode === 'vehicle' ? activeVehicleRef.current : null;
      const anchor = ridden ? ridden.group : mode === 'blob' ? blob : mode === 'car' ? car
        : mode === 'horse' ? horseRef.current ?? person : person;
      // On foot, ahead along the view rather than the body, which a drag can have swung
      // aside: the vehicle should appear where the player is looking.
      const heading = ridden ? bodyHeading(ridden.body)
        : mode === 'blob' ? blobHeadingRef.current
          : mode === 'car' ? car.rotation.y
            : mode === 'horse' ? horseStateRef.current.heading
              : personHeadingRef.current + lookRef.current.yaw;
      const { forward } = basis(heading);
      // A bus is eleven metres long: parked at a saloon's distance its tail would be on top
      // of the player.
      const ahead = libraryModel
        ? Math.max(GTA_VEHICLE_LAYOUT.traffic.spawnAhead, libraryModel.length * 0.5 + 3.5)
        : GTA_VEHICLE_LAYOUT[kind].spawnAhead;
      const x = anchor.position.x + forward.x * ahead;
      const z = anchor.position.z + forward.z * ahead;

      vehicleCounterRef.current += 1;
      const vehicle = libraryModel && 'metadata' in sceneObject
        ? createTrafficVehicle(
          sceneObject.scene, `gta-traffic-${vehicleCounterRef.current}`, sceneObject.metadata,
          sceneObject.visualWheels, libraryModel.file, { paint },
        )
        : createGtaVehicle(kind, sceneObject as THREE.Object3D, `gta-${kind}-${vehicleCounterRef.current}`);
      placeGtaVehicle(vehicle, x, groundHeightAt(x, z, anchor.position.y + 1), z, heading);
      scene.add(vehicle.group);
      physics.addBody(vehicle.body);
      if (vehicle.gear) physics.addVehicle(vehicle.gear);
      // Before the cap, so the sedan it leaves is the one it belongs to now.
      if (kind === 'sedan') placeCrtTelevision(vehicle);
      keepSpawnedVehicle(vehicle);
      pushLog('info', 'vehicles', `spawned ${(libraryModel?.label ?? GTA_VEHICLES[kind].label).toLowerCase()}`);
      return true;
    };

    /** The one horse, its model loaded and in the scene, or null if it could not be. */
    const loadHorse = async (): Promise<THREE.Group | null> => {
      const horse = horseRef.current;
      if (!horse) return null;
      if (!horseReadyRef.current) {
        if (!horse.parent) scene.add(horse);
        const model = await (horseLoadRef.current ??= loadHorseModel(FIRST_HORSE_SEED)).catch((error: unknown) => {
          console.error('[terminalvelocity] horse model failed to load', error);
          horseLoadRef.current = null;
          return null;
        });
        if (!model || disposedRef.current) return null;
        if (!horseReadyRef.current) {
          horse.add(model.group);
          horseModelRef.current = model;
          horseReadyRef.current = true;
        }
      }
      return horse;
    };

    /** Stands the horse in the meadow the opening ride ends by. Its height is only settled
     * once the ground there streams in (regroundAfter). */
    const standHorseInMeadow = async () => {
      horseInMeadowRef.current = true;
      const { x, z } = lngLatToLocal(WORLD_ORIGIN, OPENING_RIDE.horse);
      const { heading } = OPENING_RIDE.horse;
      const horse = await loadHorse();
      // Summoned while it loaded: it is beside the player already.
      if (!horse || !horseInMeadowRef.current) return;
      const y = groundHeightAt(x, z);
      horseStateRef.current = createHorseState(x, z, heading, y);
      horseSelfRef.current.roam = createHorseRoam(horseSelfRef.current.seed, { x, z }, MEADOW_HORSE_RANGE);
      horse.position.set(x, y, z);
      horse.rotation.y = heading;
    };

    /**
     * Brings the one horse to stand beside the player, loading it the first time. Like the
     * car, recalled rather than duplicated: the horse systems drive a single animal.
     */
    const applySummonHorse = async (): Promise<boolean> => {
      if (!canRelocateWorld(busLifecycleRef.current)) return false;
      const horse = await loadHorse();
      if (!horse) return false;
      // Asked after the wait: the player may have mounted, or boarded something, meanwhile.
      const mode = controlRef.current.mode as PlayerMode;
      if (mode === 'horse' || mode === 'bus' || mode === 'train' || controlRef.current.seat) return false;
      const ridden = mode === 'vehicle' ? activeVehicleRef.current : null;
      const rider = ridden ? ridden.group : mode === 'blob' ? blob : mode === 'car' ? car : person;
      const heading = ridden ? bodyHeading(ridden.body)
        : mode === 'blob' ? blobHeadingRef.current
          : mode === 'car' ? car.rotation.y
            : personHeadingRef.current;
      const { right } = basis(heading);
      // Beside rather than ahead, as the car is: a horse put in front of a walker is mounted
      // by the next step forward, before the player meant to.
      const offset = ridden || mode === 'car' ? 3.2 : CAR.alightSideOffset;
      const x = rider.position.x + right.x * offset;
      const z = rider.position.z + right.z * offset;
      const y = groundHeightAt(x, z, rider.position.y + 0.3);
      horseInMeadowRef.current = false;
      horseSelfRef.current.roam = createHorseRoam(horseSelfRef.current.seed, { x, z }, LEFT_HORSE_RANGE);
      horseStateRef.current = createHorseState(x, z, heading, y);
      horse.position.set(x, y, z);
      horse.rotation.y = heading;
      pushLog('info', 'vehicles', 'horse summoned');
      return true;
    };

    // Crashes (combat/crashDamage.ts). Each impact the step reports is shared between the two
    // bodies by mass, and the worst a vehicle of this page's took in the step is what it is
    // charged for. Only this page's own vehicles: a peer's car is reckoned on its own page,
    // from the stand-in of this page's car meeting it there.
    const crashPeaks = new Map<GtaVehicle, number>();
    const crashCooldowns = createCooldowns();
    const walkerStrikes = createWalkerStrikes();
    const strikeMovers: RigidBody[] = [];
    /** The vehicle whose wreck has already hurt the player, so it is charged for once. */
    let wreckCharged: GtaVehicle | null = null;
    const vehicleOfBody = (body: RigidBody): GtaVehicle | null => {
      if (!String(body.userData.kind ?? '').startsWith('gta-')) return null;
      return allGtaVehicles().find((vehicle) => vehicle.body === body) ?? null;
    };
    const noteCrash = (self: RigidBody, other: RigidBody, speed: number) => {
      const vehicle = vehicleOfBody(self);
      if (!vehicle || vehicle.wrecked) return;
      // A lamp post or a sign that snaps off is anchored (static) until the hit tears it
      // loose, but what the car feels is its mass, not a wall's.
      const breakaway = other.invMass === 0 && typeof other.userData.anchorImpulse === 'number'
        && typeof other.userData.mass === 'number' && other.userData.mass > 0;
      const otherInvMass = breakaway ? 1 / (other.userData.mass as number) : other.invMass;
      const deltaV = speed * impactShare(self.invMass, otherInvMass);
      if (deltaV > (crashPeaks.get(vehicle) ?? 0)) crashPeaks.set(vehicle, deltaV);
    };
    physics.onImpact(({ a, b, speed }) => {
      noteCrash(a, b, speed);
      noteCrash(b, a, speed);
    });
    /** Passes harm on to whoever rides in this page's vehicle: they are on their own pages,
     * where the crash never happened, so they hear of it as a hit. */
    const hurtPassengers = (damage: number, cause: 'crash' | 'wreck') => {
      const multiplayer = controlRef.current.multiplayer;
      const self = multiplayer?.selfId;
      const seats = controlRef.current.board?.seats;
      if (!multiplayer || !self || !seats || !(damage > 0)) return;
      for (const claim of seats.values()) {
        if (claim.owner === self && claim.id !== self) multiplayer.sendHit(claim.id, damage, cause);
      }
    };
    applyCollisionsRef.current = (now) => {
      const control = controlRef.current;
      const active = control.mode === 'vehicle' ? activeVehicleRef.current : null;
      for (const [vehicle, deltaV] of crashPeaks) {
        const damage = crashVehicleDamage(deltaV);
        if (damage <= 0 || !crashCooldowns.take(vehicle.id, now, CRASH.cooldown)) continue;
        combat.damageVehicle(vehicle, damage);
        if (vehicle !== active || vehicleInteractionRef.current?.state.phase !== 'driving') continue;
        const hurt = crashOccupantHurt(deltaV);
        if (hurt > 0) {
          combat.receive(hurt);
          hurtPassengers(hurt, 'crash');
        }
      }
      crashPeaks.clear();

      // Wrecked with the player in it: they are hurt once, and put out as soon as there is
      // room beside it. Their passengers' seats go with the driver.
      if (active?.wrecked) {
        if (wreckCharged !== active) {
          wreckCharged = active;
          combat.receive(CRASH.wreckHurt);
          hurtPassengers(CRASH.wreckHurt, 'wreck');
          sayRef.current('Wrecked. Get out!');
        }
        finishVehicleExit(true);
      }

      // Run over: on foot, out in the world, and not someone's passenger.
      if (control.mode !== 'foot' || control.seat || insideBusRef.current) return;
      // Only what moves on its own: every building and prop in the world, every step, for
      // a handful of vehicles, is the cost combat's runOver already learned to avoid.
      strikeMovers.length = 0;
      for (const vehicle of allGtaVehicles()) strikeMovers.push(vehicle.body);
      for (const body of peerBodiesRef.current?.bodies() ?? []) strikeMovers.push(body);
      for (const body of trainBodiesRef.current?.bodies() ?? []) strikeMovers.push(body);
      if (busBodyRef.current) strikeMovers.push(busBodyRef.current);
      const strikes = walkerStrikes.check(person.position, strikeMovers, now, personBodyRef.current);
      for (const strike of strikes) {
        combat.receive(strike.damage);
        // Thrown along the way the vehicle was going, the way an enemy is (combat's runOver).
        exitMomentumRef.current.set(strike.body.linearVelocity.x, 0, strike.body.linearVelocity.z).multiplyScalar(0.5);
        personVerticalRef.current = { verticalVelocity: 3.5, grounded: false };
        const owner = strike.body.userData.peerVehicle;
        const name = typeof owner === 'string' ? control.board?.rides.get(owner)?.name : null;
        sayRef.current(name ? `${name} ran you over.` : 'Run over.');
      }
    };

    const applyClearVehicles = (): number => {
      const vehicles = allGtaVehicles();
      for (const vehicle of vehicles) removeGtaVehicle(vehicle);
      return vehicles.length - allGtaVehicles().length;
    };

    const applyToggleBlobForm = () => {
      if (!PLAYER_FORMS.blob) return;
      const mode = controlRef.current.mode;
      if (mode === 'foot') {
        if (!blobReadyRef.current) return;
        blob.position.copy(person.position);
        blob.rotation.y = person.rotation.y;
        blobHeadingRef.current = personHeadingRef.current;
        // Starts the camera directly behind wherever the blob is already facing,
        // whichever scheme is active — see blobCameraYawRef.
        blobCameraYawRef.current = personHeadingRef.current;
        blobFacingOffsetRef.current = 0;
        insideBusRef.current = false;
        person.visible = false;
        blob.visible = true;
        setMode('blob');
        return;
      }
      if (mode !== 'blob') return;
      person.position.copy(blob.position);
      person.rotation.y = blob.rotation.y;
      personHeadingRef.current = blobHeadingRef.current;
      blob.visible = false;
      // The pill's own fade-in has to run again — it was left at full opacity from
      // whenever it was last actually shown, and a plain visible=true would pop it in.
      personFadeRef.current = 0;
      person.visible = true;
      // A drag held through the toggle would otherwise walk the pill on foot's own next
      // frame — click-to-move is blob-only.
      controlRef.current.blobPointer = null;
      setMode('foot');
    };

    /** Stands the film's sign beside the ride's first stretch, where nothing is in its way
     * or in the camera's. */
    const standOpeningSign = (path: LocalPoint[]) => {
      const roads = currentDataRef.current?.roads ?? [];
      const seen = (from: THREE.Vector3, to: THREE.Vector3) => {
        const direction = to.clone().sub(from);
        const length = direction.length();
        direction.normalize();
        return castBuildings(from, direction, length) === null && castTreeCrowns(from, direction, length) === null;
      };
      const place = chooseSignPlace((metres) => sampleRide(path, metres), busKerbSideRef.current, (sign) => {
        if (isWaterAt(sign.x, sign.z) || isPointOnAnyRoad(sign.x, sign.z, roads, 0.4)) return false;
        const middle = new THREE.Vector3(sign.x, groundHeightAt(sign.x, sign.z) + 2, sign.z);
        const back = new THREE.Vector3(Math.sin(sign.heading), 0, Math.cos(sign.heading)).multiplyScalar(-7);
        const across = new THREE.Vector3(Math.cos(sign.heading), 0, -Math.sin(sign.heading)).multiplyScalar(1.3);
        return [-1, 0, 1].every((side) => {
          const point = middle.clone().addScaledVector(across, side);
          return seen(point.clone().add(back), point);
        });
      });
      openingSignPlaceRef.current = place;
      if (!place) return;
      if (!openingSignRef.current) {
        openingSignRef.current = createOpeningSign();
        scene.add(openingSignRef.current.group);
      }
      openingSignRef.current.setNight(nightFactorRef.current);
      openingSignRef.current.stand(place, groundHeightAt(place.x, place.z));
    };

    /** `opening` is the scripted opening ride alone (see beginOpeningRide): the planner's
     * rides and the debug board's are ordinary rides and never hold the camera. */
    const applyStartBusRide = (path: LocalPoint[], signalStops: RouteSignalStop[] = [], opening = false) => {
      if (!path.length) return;
      // A bus still pulling away from the last stop is retired on the spot: there is one bus,
      // and the player who has just planned a ride wants it, not to wait for that one to go.
      if (!canRelocateWorld(busLifecycleRef.current)) return;
      if (controlRef.current.mode === 'train') return;
      // What the hidden phase would have cleared had the last bus got that far.
      lastBusStreetRef.current = null;
      lastBusDestinationRef.current = null;
      busPathRef.current = path;
      const profile = easeRideProfile(buildRideProfile(path));
      // Route feasibility is a diagnostic, not a block: buildRideProfile's speed plan is
      // safe to drive even where a corner is tighter than the bus can actually turn (the
      // per-vertex floor still applies), but that clipping must not pass silently — see
      // backlog item 2's "no silent corner clipping is accepted".
      if (profile.infeasible.length) {
        console.warn(`[terminalvelocity bus] ${describeInfeasibility(profile.infeasible)}`);
      }
      busProfileRef.current = profile;
      busTraveledRef.current = 0;
      busCorridorFetchedAtRef.current = Number.NEGATIVE_INFINITY;
      busSignalStopsRef.current = signalStops;
      busKerbSideRef.current = laneShift(inferDrivingSide(currentDataRef.current?.roads ?? []) ?? 'right', 1);
      busSpeedRef.current = 0;
      busStopAtRef.current = null;
      driverErrandRef.current = opening ? 'due' : 'none';
      const start = sampleRide(path, 0);
      // Traveled distance measures the front axle, so at zero the body sits half a
      // wheelbase back from the start of the route — the same place the frame loop will
      // put it on its first tick.
      bus.position.set(
        start.point.x - Math.sin(start.heading) * BUS_ROUTE_WHEELBASE / 2,
        0,
        start.point.z - Math.cos(start.heading) * BUS_ROUTE_WHEELBASE / 2,
      );
      bus.rotation.set(0, start.heading, 0);
      busSteerRef.current = 0;
      if (busModelRef.current) setBusShown(busModelRef.current, true);
      if (busBodyRef.current && !physics.bodies().includes(busBodyRef.current)) physics.addBody(busBodyRef.current);
      busLifecycleRef.current = advanceBusLifecycle(createBusLifecycle(), {
        dt: 0,
        speed: 0,
        doorOpenFraction: 0,
        stopReached: false,
        requestedStop: false,
        requestedStart: true,
        busOffscreen: false,
      });
      // The opening wakes the rider in a window seat; every other ride starts them standing.
      const startSpot = opening ? OPENING_STAND_SPOT : BUS_SEAT_OFFSET;
      if (opening) takeOpeningSeat(openingSeatRef.current);
      else leaveOpeningSeat(openingSeatRef.current);
      placePerson(startSpot.x, BUS_RIDE_FLOOR_Y, startSpot.z, 0);
      // World-space pose is recomputed every tick from riderLocalOffsetRef below (see the
      // `riding` branch), so the placePerson call above only needs to seed rotation/fade
      // state — position is overwritten before the first paint.
      riderLocalOffsetRef.current = { x: startSpot.x, z: startSpot.z };
      insideBusRef.current = true;
      busDoorOpenRef.current = false;
      // Start the ride in the chase view — the interior-scaled rig (INTERIOR_RIG) that
      // frames the rider walking the cabin — except the scripted opening, which is held on
      // the cinematic director framing the bus from outside until X or WAKE UP
      // hands it to chase (see openingCinematic.ts, and releaseOpeningHold below).
      // Begun only here, past both guards, so a ride that never boarded holds nothing.
      // Camera mode stays switchable from here on regardless — the player can still
      // choose any other mode at any time.
      if (opening) {
        openingHoldRef.current = beginOpeningHold(openingHoldRef.current);
        openingFilmRef.current = createOpeningFilm();
        standOpeningSign(path);
      }
      setCamera(openingHoldRef.current === 'holding' ? OPENING_HOLD_CAMERA : 'chase');
      // The car keeps sitting exactly where it was parked; zero its velocity so it
      // does not coast on for a frame when control comes back.
      velocityRef.current = 0;
      setHint(ridingHint(openingHoldRef.current));
      setMode('bus');
    };

    debugTeleportRef.current = applyTeleport;

    /** Aboard a train standing at a station (trainRide.ts): the walker is hidden where it
     * stood, as on the horse, and the camera and the world follow the train. */
    const boardTrain = (car: TrainCarPlacement) => {
      const trains = trainsRef.current;
      if (!trains || !car.atStop) return;
      trains.ride({ runId: car.runId, train: car.train });
      ballRef.current.active = false;
      person.visible = false;
      insideBusRef.current = false;
      velocityRef.current = 0;
      boomOcclusionRef.current.limit = Infinity;
      setHint(null);
      setMode('train');
    };
    /**
     * Off the ridden train: only while it stands at a station, unless `anywhere` (it has run
     * off the track built round the player), beside the last car on the station's side. In a
     * tunnel the walker comes out on the ground over it: nothing of a rail tunnel's inside
     * is built to stand in.
     */
    const alightTrain = (anywhere: boolean): boolean => {
      const trains = trainsRef.current;
      const cars = trains?.riddenCars() ?? [];
      const last = cars[cars.length - 1];
      if (!anywhere && !last?.atStop) return false;
      const spot = last
        ? alightSpot(last, trains?.stationNear(last)?.point ?? null)
        : { x: trainSeat.position.x, z: trainSeat.position.z, heading: trainSeat.rotation.y };
      const fromY = last ? last.y + 1 : trainSeat.position.y;
      // Onto the platform where the train stands at one (platforms.ts): its top is paving,
      // which the ground under it does not know about, and its side a wall the rider would
      // otherwise be set down inside of.
      const ground = settleOnSurface(spot.x, spot.z, fromY).y;
      const platform = worldRef.current?.doorstepSurfaceAt(spot.x, spot.z, fromY) ?? null;
      placePerson(spot.x, platform !== null && platform > ground ? platform : ground, spot.z, spot.heading);
      personVerticalRef.current.verticalVelocity = 0;
      personVerticalRef.current.grounded = true;
      personSwimRef.current = { swimming: false, vx: 0, vz: 0 };
      trains?.ride(null);
      boomOcclusionRef.current.limit = Infinity;
      setMode('foot');
      return true;
    };
    alightTrainRef.current = alightTrain;
    debugStandInRef.current = (x, y, z, heading) => {
      if (controlRef.current.mode !== 'foot' || insideBusRef.current) return false;
      // Asked from just over `y`, so a body set into a tube stands on its road rather than
      // on the hill over it, as applyTeleport's settle from above would put it; place floors
      // and stoops sit above terrain on building/step colliders, so take whichever is higher.
      const ground = settleOnSurface(x, z, y + 1).y;
      const footing = footingAboveGround(x, z, y + 1);
      placePerson(x, footing !== null && footing > ground ? footing : ground, z, heading);
      personVerticalRef.current.verticalVelocity = 0;
      personVerticalRef.current.grounded = true;
      boomOcclusionRef.current.limit = Infinity;
      const places = placesRef.current;
      placeSpotRef.current = places
        ? places.spotAt(person.position.x, person.position.y, person.position.z, animationClockRef.current)
        : null;
      setHintRef.current(placeSpotRef.current?.prompt ?? null);
      return true;
    };
    debugBoardBusRef.current = (): boolean => {
      if (busLifecycleRef.current.phase !== 'hidden') return false;
      const roads = currentDataRef.current?.roads ?? [];
      // Pick the longest currently-loaded road as the ride's path: it is guaranteed
      // reachable (it is already drawn on screen) and needs no corridor fetch or
      // pathfinding of its own, unlike the opening ride's cross-town route — this exists
      // purely so a test can reach the 'driving' phase without depending on the opening
      // ride's own network round trip and long-distance route search succeeding.
      let longest: WorldRoad | null = null;
      let longestLength = 0;
      for (const road of roads) {
        if (road.points.length < 2) continue;
        let length = 0;
        for (let i = 1; i < road.points.length; i += 1) {
          length += Math.hypot(road.points[i].x - road.points[i - 1].x, road.points[i].z - road.points[i - 1].z);
        }
        if (length > longestLength) {
          longestLength = length;
          longest = road;
        }
      }
      if (!longest || longestLength < 20) return false;
      applyStartBusRide(layDriveLine(longest.points, roads, inferDrivingSide(roads) ?? 'right'), []);
      return busLifecycleRef.current.phase !== 'hidden';
    };

    const applyStopBusRide = () => {
      if (busLifecycleRef.current.phase !== 'driving') return;
      const profile = busProfileRef.current;
      if (!profile) {
        return;
      }
      if (driverErrandRef.current === 'due') {
        // Not over the driver, who is saying it.
        if (!driverDialogueOpenRef.current) say(DRIVER_FIRST_LINE);
        return;
      }
      // Stop where the bus can actually stop, not where it happens to be: brake at
      // BUS_STOP_BRAKE from the current speed, clamped to the end of the route.
      busStopAtRef.current = Math.min(
        profile.length,
        busTraveledRef.current + busStopDistance(busSpeedRef.current, BUS_STOP_BRAKE) + BUS.stopMargin,
      );
      busLifecycleRef.current = advanceBusLifecycle(busLifecycleRef.current, {
        dt: 0,
        speed: busSpeedRef.current,
        doorOpenFraction: 0,
        stopReached: false,
        requestedStop: true,
        busOffscreen: false,
      });
      setHint('PULLING IN…');
    };

    /**
     * The start screen's walk, drive and fly: the player chose not to ride, so the bus goes
     * now rather than braking to a stop they would have to sit through. Retired the way the
     * 'hidden' phase retires it, but at once, and only from the held film: once the player
     * is in the cabin, getting off is B's job, and B pulls in.
     */
    const applyLeaveOpeningRide = (): boolean => {
      if (openingHoldRef.current !== 'holding') return false;
      if (busLifecycleRef.current.phase !== 'driving') return false;
      // The kerb end of the walk the rider would have taken off the bus here, so the player
      // stands on the pavement beside the road rather than in the lane the bus was in.
      const route = planAlightRoute({ ...riderLocalOffsetRef.current }, personHeadingRef.current);
      const local = sampleAlightRoute(route, 1);
      const cos = Math.cos(bus.rotation.y);
      const sin = Math.sin(bus.rotation.y);
      const x = bus.position.x + (local.x * cos + local.z * sin) * BUS_SCALE;
      const z = bus.position.z + (-local.x * sin + local.z * cos) * BUS_SCALE;
      const heading = bus.rotation.y + local.heading;

      setDriverDialogue(false);
      driverErrandRef.current = 'none';
      leaveOpeningSeat(openingSeatRef.current);
      busLifecycleRef.current = createBusLifecycle();
      debugBusAwayRef.current = false;
      if (busModelRef.current) setBusShown(busModelRef.current, false);
      if (busBodyRef.current) physics.removeBody(busBodyRef.current);
      busPathRef.current = null;
      busProfileRef.current = null;
      busTraveledRef.current = 0;
      busSpeedRef.current = 0;
      busStopAtRef.current = null;
      busSignalStopsRef.current = [];
      busDoorOpenRef.current = false;
      lastBusStreetRef.current = null;
      lastBusDestinationRef.current = null;
      insideBusRef.current = false;

      const settled = settleOnSurface(x, z);
      placePerson(x, settled.y, z, heading);
      personSwimRef.current = { swimming: settled.swimming, vx: 0, vz: 0 };
      personVerticalRef.current = { verticalVelocity: 0, grounded: true };
      exitMomentumRef.current.set(0, 0, 0);
      velocityRef.current = 0;
      // Released before the camera moves, so settleOpeningHold has nothing left to end and
      // no later X can find a hold to release.
      openingHoldRef.current = 'released';
      setHint(null);
      setMode('foot');
      setCamera(OPENING_RELEASE_CAMERA);
      return true;
    };

    /**
     * The start screen's drive and fly: a vehicle parked ahead, and the player set down at
     * its driver's door and put through E's own entry, so getting in is the same animation
     * and the same state as walking up to it. Set down rather than walked, because the
     * spawn point is a few metres off and a walk there could be blocked by the very kerb
     * furniture the player was just placed beside.
     */
    const applyBoardNewVehicle = async (kind: GtaVehicleKind): Promise<boolean> => {
      if (controlRef.current.mode !== 'foot') return false;
      const model = kind === 'traffic' ? STREET_MODELS[Math.floor(Math.random() * STREET_MODELS.length)] : undefined;
      if (!(await applySpawnVehicle(kind, model))) return false;
      if (controlRef.current.mode !== 'foot') return false;
      const vehicle = gtaVehiclesRef.current.at(-1);
      const entrance = vehicle?.metadata.seats.find((seat) => seat.driver)?.entrances[0];
      if (!vehicle || !entrance) return false;
      // A camper's seat is reached from inside; the way in from the road is its side door.
      const door = vehicle.camper ? camperDoorPoint(vehicle)
        : occupantWorldPose(vehicle.body, entrance.position, entrance.quaternion).position;
      const settled = settleOnSurface(door.x, door.z);
      person.position.set(door.x, settled.y, door.z);
      if (personBodyRef.current) personBodyRef.current.position.copy(person.position);
      previousPersonPointRef.current.copy(person.position);
      applyToggleVehicle();
      return (controlRef.current.mode as PlayerMode) === 'vehicle';
    };

    /**
     * The game opens mid-journey rather than parked: the player is aboard the service across
     * Djurgården, and the opening watches the bus from outside until X or WAKE UP puts the
     * camera in the cabin (see openingCinematic.ts).
     *
     * The route is resolved as soon as the title's world stands, or at mount where NEW GAME
     * has already been pressed: it runs over its own corridor fetch (busCorridor) and shares
     * nothing with the streamed world, so it is nearly always there before it is wanted. A
     * failed one is forgotten, for the next asking to try again.
     *
     * Away from home there is no ride to plan: it runs on Djurgården, and a page played from
     * another origin only ever starts at the place it was loaded for (worldOrigin.ts), so
     * its corridor would be fetched across the continent for nothing.
     */
    const openingRideController = new AbortController();
    openingRideControllerRef.current = openingRideController;
    let openingRoutePromise: Promise<BusRouteResult> | null = null;
    const openingRoute = (): Promise<BusRouteResult> => {
      openingRoutePromise ??= AT_HOME
        ? resolveBusRoute(
          OPENING_RIDE.from,
          OPENING_RIDE.to,
          openingRideController.signal,
        ).catch(() => ({ ok: false as const, reason: 'fetch-failed' as const })).then((route) => {
          if (!route.ok) openingRoutePromise = null;
          return route;
        })
        : Promise.resolve({ ok: false as const, reason: 'no-route' as const });
      return openingRoutePromise;
    };
    if (controlRef.current.openingRideAsked) void openingRoute();

    /**
     * Settles once there is something to fade up on: the bus's model, the rider's, and the
     * world round the start with its streets and skyline in. The first world's commit is none
     * of these, and the film used to open on an empty road with the skyline still going up.
     * Never waits past OPENING_STAGE_WAIT_MS: a model that will not load must not keep the
     * game shut.
     */
    const openingStageReady = async (): Promise<void> => {
      const deadline = performance.now() + OPENING_STAGE_WAIT_MS;
      let busSettled = false;
      void busBodyLoaded(busModel).then(() => { busSettled = true; });
      const ready = () => busSettled && !!boxmanRef.current && !world.isBuilding()
        && world.streetLayerCoversAnchor() && world.skylinePending() === 0;
      while (!disposedRef.current && performance.now() < deadline && !ready()) {
        await new Promise((resolve) => { window.setTimeout(resolve, 100); });
      }
    };

    /**
     * The ride itself, once its route and its stage are ready. False is a route that could not
     * be resolved, and null a scene that went away meanwhile.
     */
    const boardOpeningRide = async (): Promise<boolean | null> => {
      openingRidePhaseRef.current = 'running';
      const [route] = await Promise.all([openingRoute(), openingStageReady()]);
      openingRidePhaseRef.current = 'done';
      if (disposedRef.current || openingRideController.signal.aborted) return null;
      if (!route.ok) {
        // A warning, so that a routing regression shows up in the console instead of only as
        // "the opening starts on foot".
        console.warn(`[terminalvelocity bus] opening ride route unavailable: ${route.reason}`);
        return false;
      }
      applyStartBusRide(route.path, route.signalStops, true);
      void standHorseInMeadow();
      return true;
    };

    /**
     * Boards the player once the first world is visible. Returns true when it has taken
     * over the loading curtain, in which case it is also responsible for eventually
     * publishing `readyStatus` — every exit path publishes it exactly once. A route that
     * could not be resolved leaves the player on foot at the start, which is a perfectly
     * playable game, so there is no error path to surface.
     */
    const beginOpeningRide = (readyStatus: RuntimeStatus): boolean => {
      if (openingRidePhaseRef.current !== 'pending') return false;
      if (readyStatus.mode !== 'initial') return false;
      if (controlRef.current.multiplayer) {
        // A room is a shared street: nobody else sees the scripted bus, so it would only
        // carry the player away from the friends they came to meet.
        openingRidePhaseRef.current = 'done';
        standAtStart();
        callbacksRef.current.onOpeningReady?.();
        return false;
      }
      if (!controlRef.current.openingRideAsked) {
        // The title screen's world: the player on foot at the start, until NEW GAME boards
        // the ride or another choice takes them somewhere else. The curtain goes now.
        openingRidePhaseRef.current = 'deferred';
        standAtStart();
        // Not behind a loaded save, which has no title for NEW GAME to be pressed on.
        if (controlRef.current.start.place === START_PLACE) void openingRoute();
        return false;
      }
      callbacksRef.current.onStatus({
        ...readyStatus,
        phase: 'loading',
        progress: 0.97,
        message: `Boarding the service to ${OPENING_RIDE.destinationName}`,
      });

      void boardOpeningRide().then((boarded) => {
        if (boarded === null) return;
        if (!boarded) standAtStart();
        callbacksRef.current.onStatus(readyStatus);
        callbacksRef.current.onOpeningReady?.();
      });
      return true;
    };
    beginOpeningRideRef.current = beginOpeningRide;

    /** Without the ride the game starts with the boxman on the verge at the start, which
     * is playable; at the wheel of a car nobody had spawned, it was not. */
    function standAtStart() {
      const { x, z } = controlRef.current.start.point;
      const settled = settleOnSurface(x, z);
      placePerson(x, settled.y, z, 0);
      personSwimRef.current = { swimming: settled.swimming, vx: 0, vz: 0 };
      setMode('foot');
    }

    /** NEW GAME's ride. Asked for behind the title's finished world, it boards there; before
     * that world is up, beginOpeningRide boards it as the load ends. */
    const applyStartOpeningRide = (): boolean => {
      const control = controlRef.current;
      if (openingRidePhaseRef.current === 'pending' && !control.openingRideAsked) {
        control.openingRideAsked = true;
        if (!control.multiplayer) void openingRoute();
        return true;
      }
      if (openingRidePhaseRef.current !== 'deferred') return false;
      if (control.multiplayer) {
        // NEW GAME still starts, on foot where the title left the player (see beginOpeningRide).
        openingRidePhaseRef.current = 'done';
        callbacksRef.current.onOpeningReady?.();
        return true;
      }
      void boardOpeningRide().then((boarded) => {
        if (boarded !== null) callbacksRef.current.onOpeningReady?.();
      });
      return true;
    };

    const applyResetProgress = () => {
      savedPlacesRef.current = null;
      placesRef.current?.forget();
      staminaRef.current = createStamina();
      inventoryRef.current = newGameInventory();
      rvStoreRef.current = newRvStore();
      itemsRef.current.collected.clear();
      // Placed again on the next frame, with what had been collected.
      itemsRef.current.cellX = Number.NaN;
    };

    /**
     * Hands X to App to wake the rider, and swallows every other game key while the opening holds (see
     * openingCinematic.ts). On the window, in the capture phase, so it hears a key before
     * App's own keydown handler and the input controller do, which is what lets the
     * releasing X stop here instead of also curling the walker into the ball.
     */
    let swallowedKey: string | null = null;
    const releaseOpeningHold = (event: KeyboardEvent) => {
      // Held on past the hold, X repeats, and each repeat would reach the walker as a crouch.
      if (event.repeat && event.key === swallowedKey) {
        event.stopImmediatePropagation();
        return;
      }
      swallowedKey = null;
      if (openingHoldRef.current !== 'holding') return;
      const outcome = pressDuringOpening(openingHoldRef.current, {
        key: event.key,
        repeat: event.repeat,
        // The same tests App's key handler makes before it reads a key as a command.
        typing: isTextEntryTarget(event.target),
        chord: isShortcutChord(event),
      });
      if (outcome.wake) callbacksRef.current.onWakeUpKey();
      if (!outcome.consume) return;
      swallowedKey = event.key;
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', releaseOpeningHold, true);

    const captureContext = (): PerformanceCaptureContext => {
      const context = gl.getContext();
      const identity = captureRendererIdentity(context);
      return {
        environment: {
          scenarioId: 'runtime-debug',
          qualityTier: controlRef.current.renderOptions.quality,
          viewport: { width: gl.domElement.width, height: gl.domElement.height },
          devicePixelRatio: gl.getPixelRatio(),
          userAgent: typeof navigator === 'undefined' ? 'unknown' : navigator.userAgent,
          renderer: identity.renderer,
          vendor: identity.vendor,
          webglVersion: gl.capabilities.isWebGL2 ? 'webgl2' : 'webgl1',
          // The browser harness supplies this metadata later; do not infer it from a
          // renderer string because ANGLE and browser privacy settings make it ambiguous.
          rendererKind: 'unknown',
          warmupDurationMs: 0,
          sampleDurationMs: 0,
          buildRevision: 'runtime',
        },
        renderOptions: controlRef.current.renderOptions,
      };
    };
    const startPerformanceCapture = () => performanceCaptureRef.current.start();
    const snapshotPerformanceCapture = () => performanceCaptureRef.current.snapshot(captureContext());
    const stopPerformanceCapture = () => performanceCaptureRef.current.stop(captureContext());

    const startSpeedTest = (seconds?: number) => {
      const context = gl.getContext();
      speedTestAfterRef.current = null;
      speedTestRef.current.start('createQuery' in context ? context : null, seconds);
      speedTestWaitRef.current = performance.now() + SPEED_TEST_WAIT_MS;
    };
    const speedTestLeft = () => (speedTestAfterRef.current ? (speedTestAfterRef.current.done ? null : 0) : speedTestRef.current.left());
    const finishSpeedTest = () => {
      const after = speedTestAfterRef.current;
      speedTestAfterRef.current = null;
      const result = after?.result ?? speedTestRef.current.finish();
      if (!result) return null;
      const { renderOptions, timeOfDay, position } = controlRef.current;
      const { world: generation } = renderOptions;
      const browser = navigator as Navigator & { deviceMemory?: number };
      return speedTestReport(result, {
        build: __BUILD_TIME__,
        // The depth it got as well: a browser without the extension draws every hidden pixel.
        graphics: `${captureRendererIdentity(gl.getContext()).renderer}, ${gl.capabilities.reversedDepthBuffer ? 'reversed' : 'logarithmic'} depth`,
        browser: /(?:Firefox|SamsungBrowser|EdgA?|OPR|Chrome|Version)\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? 'unknown browser',
        cores: browser.hardwareConcurrency || null,
        memoryGb: browser.deviceMemory ?? null,
        screen: { width: window.innerWidth, height: window.innerHeight, ratio: window.devicePixelRatio },
        drawn: { width: gl.domElement.width, height: gl.domElement.height },
        hour: timeOfDay,
        place: localToLngLat(WORLD_ORIGIN, position),
        settings: `${renderOptions.quality}, automatic quality ${AUTO_QUALITY_WORDS[renderOptions.autoQuality]}, shadows ${renderOptions.shadows}, `
          + `roads ${generation.roads}, tunnels ${generation.tunnels ? 'on' : 'off'}, buildings ${Math.round(generation.buildings * 100)}%`,
      }, after?.done ? drawTimesReport(after.probe.times()) : []);
    };

    const isWorldSettled = () => {
      const world = worldRef.current;
      return !!world && drawWorldRef.current && !pendingReadyRef.current && !teleportLoadRef.current
        && !world.isBuilding() && world.streetLayerCoversAnchor();
    };
    const isAtWheel = () => controlRef.current.mode === 'vehicle' && !!activeVehicleRef.current
      && !activeVehicleRef.current.wrecked && vehicleInteractionRef.current?.state.phase === 'driving';

    const applyCloseDriverDialogue = () => setDriverDialogue(false);
    const applyHearDriverErrand = () => {
      if (driverErrandRef.current === 'due') driverErrandRef.current = 'told';
    };
    const applyToggleHeadlights = () => {
      const mode = controlRef.current.mode;
      if (mode === 'car') {
        carHeadlightsRef.current = !carHeadlightsRef.current;
        callbacksRef.current.onHeadlights?.(carHeadlightsRef.current);
      } else if (mode === 'vehicle' && activeVehicleRef.current && !activeVehicleRef.current.wrecked) {
        activeVehicleRef.current.headlightsOn = !activeVehicleRef.current.headlightsOn;
        callbacksRef.current.onHeadlights?.(activeVehicleRef.current.headlightsOn);
      }
    };

    const applyStartAutoDrive = (path: LocalPoint[], signalStops: RouteSignalStop[] = []): boolean => {
      if (path.length < 2) return false;
      const mode = controlRef.current.mode;
      let next: AutoDriveState | null = null;
      if (mode === 'car' && carVehicleRef.current) {
        next = createAutoDrive('ground', path, { y: carVehicleRef.current.chassis.position.y }, { signalStops });
      } else if (mode === 'horse' && horseStateRef.current.mode === 'mounted') {
        next = createAutoDrive('ground', path, { y: horseStateRef.current.y }, { cruise: GAIT_SPEED_MPS.canter, signalStops, reverses: false });
      } else if (mode === 'vehicle' && activeVehicleRef.current && !activeVehicleRef.current.wrecked
        && (vehicleInteractionRef.current?.state.phase === 'driving' || camperCabinRef.current?.vehicle === activeVehicleRef.current)) {
        const vehicle = activeVehicleRef.current;
        const handling = GTA_VEHICLES[vehicle.kind].handling;
        if (handling === 'helicopter') {
          const groundY = groundHeightAt(vehicle.body.position.x, vehicle.body.position.z);
          const agl = vehicle.body.position.y - groundY;
          next = createAutoDrive('helicopter', path, { y: vehicle.body.position.y }, { altitude: Math.max(0, 45 - agl) });
        } else if (handling === 'airplane') {
          const heading = bodyHeading(vehicle.body);
          const speed = vehicle.body.linearVelocity.x * Math.sin(heading) + vehicle.body.linearVelocity.z * Math.cos(heading);
          const grounded = !!vehicle.gear && vehicle.gear.wheels.some((wheel) => wheel.grounded);
          const inFlight = !grounded && speed >= 25;
          next = createAutoDrive('airplane', path, { y: vehicle.body.position.y }, inFlight ? { altitude: 0 } : {});
          if (inFlight) {
            next.airborne = true;
            next.climbedOut = true;
          }
        } else if (handling === 'car') {
          next = createAutoDrive('ground', path, { y: vehicle.body.position.y }, { signalStops });
        }
      }
      autoDriveRerouterRef.current.reset();
      if (!next) {
        // The planner has already closed by now, so without a word the player is left
        // wondering whether the route was lost; a wrecked or half-entered vehicle is the
        // usual cause.
        sayRef.current("Can't auto drive from here.");
        return false;
      }
      autoDriveRef.current = next;
      autoDriveArrivedRef.current = false;
      callbacksRef.current.onAutoDrive?.(true);
      return true;
    };
    const applyStopAutoDrive = () => clearAutoDrive();

    onReadyRef.current({
      applySource, applyRenderOptions, applyLiveOptions, applyCameraMode: setCamera, applyTimeOfDay, applyTeleport, applySpawnRandomPlace,
      applyStartBusRide, applyStopBusRide, applyStartAutoDrive, applyStopAutoDrive, applyLeaveOpeningRide, applyStartOpeningRide, applyResetProgress, applyBoardNewVehicle, applyToggleVehicle, applyCloseDriverDialogue, applyHearDriverErrand, applySpawnCar,
      applySpawnModel, applyClearSpawnedModels, applyTipLastSpawnedModel, applyToggleBlobForm, applyCharacter,
      applySpawnVehicle, applySummonHorse, applyClearVehicles, applyToggleHeadlights, retryWorldLoad,
      startPerformanceCapture, snapshotPerformanceCapture, stopPerformanceCapture,
      startSpeedTest, speedTestLeft, finishSpeedTest, isWorldSettled, isAtWheel,
    });

    return () => {
      disposedRef.current = true;
      generationRef.current += 1;
      activeControllerRef.current?.abort();
      preloadControllerRef.current?.abort();
      openingRideControllerRef.current?.abort();
      window.removeEventListener('keydown', releaseOpeningHold, true);
      cancelSoon(curtainPumpTimerRef.current);
      endShaderWarmup(shaderWarmupState);
      removeCaptureAfterRender();
      worldDataCache.clear();
      applyClearSpawnedModels();
      applyClearVehicles();
      for (const ambient of [...trafficVehiclesRef.current, ...boatsRef.current.values()]) removeGtaVehicle(ambient);
      vehicleInteractionRef.current = null;
      exitMomentumRef.current = new THREE.Vector3();
      boxmanRef.current?.dispose();
      boxmanRef.current = null;
      lampRigRef.current?.dispose();
      lampRigRef.current = null;
      vehicleLightRigRef.current?.dispose();
      vehicleLightRigRef.current = null;
      nightLightsRef.current = null;
      landmarkLayer.dispose();
      landmarkLayerRef.current = null;
      if (scene.environment === skyEnvironment.texture) scene.environment = null;
      skyEnvironment.dispose();
      skyDome.dispose();
      skyDomeRef.current = null;
      rain.dispose();
      rainRef.current = null;
      world.dispose();
      combat.dispose();
      combatRef.current = null;
      scene.remove(crashDebris.group);
      crashDebris.dispose();
      crashDebrisRef.current = null;
      scene.remove(tireTracks.mesh);
      tireTracks.dispose();
      tireTracksRef.current = null;
      scene.remove(boatWake.mesh);
      boatWake.dispose();
      boatWakeRef.current = null;
      scene.remove(wheelSpray.points);
      wheelSpray.dispose();
      wheelSprayRef.current = null;
      trackGroundRef.current = null;
      trackGroundsRef.current = [];
      propLayer.dispose();
      propLayerRef.current = null;
      buildingLayer.dispose();
      bridgeLayer.dispose();
      bridgeLayerRef.current = null;
      buildingLayerRef.current = null;
      scene.remove(physicsDebug.object);
      physicsDebug.dispose();
      physicsDebugRef.current = null;
      physicsRef.current = null;
      carVehicleRef.current = null;
      busBodyRef.current = null;
      trainBodiesRef.current?.dispose();
      trainBodiesRef.current = null;
      peerBodiesRef.current?.dispose();
      peerBodiesRef.current = null;
      scene.remove(places.group);
      places.dispose();
      placesRef.current = null;
      placeSpotRef.current = null;
      personBodyRef.current = null;
      busModel.dispose();
      blobModelRef.current?.dispose();
      blobModelRef.current = null;
      blobReadyRef.current = false;
      horseModelRef.current?.dispose();
      horseModelRef.current = null;
      horseReadyRef.current = false;
      herdRef.current?.dispose();
      herdRef.current = null;
      wildlifeRef.current?.dispose();
      wildlifeRef.current = null;
      // The camp owns instanced meshes and a geometry shared across five pills; the
      // generic traverse below disposes meshes but not an InstancedMesh's own buffers.
      camp?.dispose();
      campRef.current = null;
      // The instanced mesh's own buffers are not something the traverse below reaches.
      itemModel.dispose();
      itemModelRef.current = null;
      scene.remove(trains.group);
      trains.dispose();
      trainsRef.current = null;
      scene.remove(trainSeat);
      trainSeatRef.current = null;
      phonePickup.dispose();
      phonePickupRef.current = null;
      gpsPickup.dispose();
      gpsPickupRef.current = null;
      personBall.dispose();
      blobBall.dispose();
      personBallRef.current = null;
      blobBallRef.current = null;
      ballWorldRef.current = null;
      disposeBusRiderDebugBridge?.();
      disposeCombatDebugBridge?.();
      disposeTunnelDebugBridge?.();
      disposeTrafficDebugBridge?.();
      disposePlaceDebugBridge?.();
      scene.remove(bus);
      // Whatever's left in the scene at this point (car, bus, pill, sky dome, sun/ambient —
      // the buildings/roads/etc. world.dispose() already tore down are gone) — dispose
      // every mesh's geometry/material generically rather than tracking each source
      // separately. <primitive>-mounted objects (car, bus, sky dome) are never
      // auto-disposed by R3F on unmount, unlike JSX-instantiated ones, so this still
      // has real work to do even after Canvas's own teardown.
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      });
    };
    // Mount-once: everything above reads the latest props via the *Ref mirrors. The surface
    // samplers and allGtaVehicles are listed because they are used here, but each is a
    // useCallback with nothing but stable dependencies of its own, so none ever re-runs this;
    // `get` is the store's own reader, as stable as `scene` and `gl`.
  }, [scene, gl, get, groundHeightAt, surfaceUnderBody, footingAboveGround, waterSurfaceAt, isWaterAt, allGtaVehicles]);

  /** The draw-between-ticks history of one spawned vehicle, made on first use. */
  const vehicleHistory = (vehicle: GtaVehicle): TransformHistory => {
    let history = vehicleHistoriesRef.current.get(vehicle);
    if (!history) {
      history = createTransformHistory();
      vehicleHistoriesRef.current.set(vehicle, history);
    }
    return history;
  };

  useFrame((state, frameDelta) => {
    if (disposedRef.current) return;
    if (!drawWorldRef.current) {
      const now = performance.now();
      if (now - lastCurtainFrameAtRef.current < CURTAIN_FRAME_INTERVAL_MS) return;
      lastCurtainFrameAtRef.current = now;
    }
    const car = carRef.current;
    const world = worldRef.current;
    const sun = sunRef.current;
    if (!car || !world || !sun) return;
    // Whole frames are left out to keep the rest even (framePacer.ts): nothing moves and
    // nothing is drawn, the picture stays, and the next frame has their time too. By the
    // screen's clock, not this callback's, which comes late by whatever ran before it.
    const { renderOptions: { steadyFrames, autoQuality } } = controlRef.current;
    const paced = steadyFrames && autoQuality !== 'on' && drawWorldRef.current && !speedTestRef.current.isRunning();
    const rawDelta = frameDelta + heldSecondsRef.current;
    frameHeldRef.current = !framePacerRef.current.due(Number(document.timeline?.currentTime ?? performance.now()), paced);
    if (frameHeldRef.current) {
      heldSecondsRef.current = rawDelta;
      world.pump(WORLD_BUILD_BUDGET_MS);
      return;
    }
    heldSecondsRef.current = 0;
    // Every body back on its latest simulated pose before anything reads it: last frame
    // drew them between ticks, and nothing but drawing may see that. See renderInterpolation.
    const histories = bodyHistoriesRef.current;
    restoreSimulated(histories.car, car);
    restoreSimulated(histories.bus, busRef.current);
    restoreSimulated(histories.person, personRef.current);
    restoreSimulated(histories.blob, blobRef.current);
    restoreSimulated(histories.horse, horseRef.current);
    herdRef.current?.restore();
    for (const vehicle of allGtaVehicles()) restoreSimulated(vehicleHistory(vehicle), vehicle.group);
    restoreSimulated(histories.crtTelevision, crtTelevisionRef.current?.group ?? null);

    // The shader warm-up starts here rather than with the load that asked for it: only
    // once a frame has gone by is the renderer's shadow map in the state the render
    // options asked for. Its compiling waits for the timer ticks between frames, too: a
    // program is keyed by the lights in view, and this frame has yet to put out the ones
    // that are off (the bonfire's, by day), so a program compiled now would be the wrong
    // one and compiled again the moment it was drawn.
    const warmupState = shaderWarmupRef.current;
    if (warmupState.phase === 'requested' && (!sun.castShadow || gl.shadowMap.enabled)) {
      warmupState.phase = 'running';
      markLoadStage('warmup-start');
      sys('render', () => 'shader warm-up started');
      const warmup = createShaderWarmup((object) => {
        compileStagedRef.current(object);
        nightLightsRef.current?.hold(object);
      }, controlRef.current.renderOptions);
      warmupState.warmup = warmup;
      const shadowStandIns = createShadowStandIns();
      let first = true;
      const pumpWarmup = () => {
        warmupState.timer = 0;
        if (disposedRef.current || warmupState.phase !== 'running') return;
        // Everything already in the scene first, hidden or not: the bus waits out of sight
        // until the opening ride, and its materials used to compile the moment it appeared.
        if (first) {
          first = false;
          postPipelineRef.current().withSceneTarget(() => {
            const { fog } = scene;
            scene.fog = null;
            gl.compile(shadowStandIns, get().camera, scene);
            scene.fog = fog;
            gl.compile(scene, get().camera);
          });
          nightLightsRef.current?.hold(shadowStandIns);
        } else if (pendingReadyRef.current?.status.mode === 'initial') {
          // The map is here and its world is building on this same thread, which the warm-up
          // had up to half of until it was done: some two seconds of a load on a slow phone.
          // What the world draws with it compiles itself; what is left here is for places
          // the player has yet to reach.
          // Not kept in `timer`, whose ids are scheduleSoon's: a pump after disposal is a no-op.
          window.setTimeout(pumpWarmup, WARMUP_PAUSE_MS);
          return;
        } else {
          const warming = warmup.pump();
          // In play the frame primes them (FRAME_PRIME_BUDGET_MS), and waits on none.
          const inPlay = drawWorldRef.current;
          const priming = !inPlay && (programPrimerRef.current?.pump(CURTAIN_PRIME_BUDGET_MS, true) ?? false);
          if (!warming && !priming) {
            markLoadStage('warmup-done');
            sys('render', () => 'shader warm-up done');
            return;
          }
          if (inPlay) {
            window.setTimeout(pumpWarmup, WARMUP_PAUSE_MS);
            return;
          }
        }
        warmupState.timer = scheduleSoon(pumpWarmup);
      };
      warmupState.timer = scheduleSoon(pumpWarmup);
    }

    const dt = Math.min(rawDelta, 0.05);
    const time = state.clock.elapsedTime * 1000;
    const fixedStepsThisFrame = accumulateFixedSteps(
      rawDelta,
      simAccumulatorRef.current,
      SIMULATION.fixedDt,
      SIMULATION.maxCatchupSteps,
    );
    simAccumulatorRef.current = fixedStepsThisFrame.accumulator;
    simTicksRef.current += fixedStepsThisFrame.steps;
    const speedTest = speedTestRef.current;
    if (speedTestWaitRef.current && (performance.now() > speedTestWaitRef.current
      || (drawWorldRef.current && world.streetLayerCoversAnchor()))) speedTestWaitRef.current = 0;
    if (!speedTestWaitRef.current && speedTest.isRunning()) {
      speedTest.beginFrame(rawDelta * 1000, {
        steps: fixedStepsThisFrame.steps,
        quality: renderBudgetRef.current.getScale(),
        mode: controlRef.current.mode,
        speed: groundSpeedRef.current.speed(),
      });
    }

    // Spend a slice of this frame on whatever the world is still assembling. Kept well
    // under a 60fps frame's 16.7ms so the driving stays smooth while a streamed world
    // builds up behind it — the old synchronous rebuild is what froze the game outright.
    // The exception is the very first world, where there is nothing to keep smooth yet.
    const pending = pendingReadyRef.current;
    const behindCurtain = !!pending && pending.status.mode === 'initial';
    // Behind the curtain the timer loop is doing the real work (see
    // CURTAIN_BUILD_BUDGET_MS); this frame only needs to observe where it got to.
    const baseBudget = worldBuildBudgetMs(groundSpeedRef.current.speed());
    // After a teleport or resume outside the committed street layer, the player stands
    // without local pavements, lamps, or rail sleepers; lend the builder the fast-driving
    // share (and scale up on slow frames so software WebGL finishes in seconds rather than
    // minutes) until the new street layer swaps in (excluded from renderBudget below).
    const missingStreetBudget = rawDelta > 0.15
      ? Math.min(180, Math.max(FAST_WORLD_BUILD_BUDGET_MS, rawDelta * 120))
      : FAST_WORLD_BUILD_BUDGET_MS;
    const slowFrameBuildBudget = rawDelta > 0.15 && world.isBuildingLocal()
      ? Math.min(120, Math.max(baseBudget, rawDelta * 80))
      : baseBudget;
    // A teleport's world too, until it commits: the player stands where nothing of it is
    // built yet. On the base share its ground took 12 s to go in under SwiftShader, and
    // the street layer the old snapshot built round the player at once covers the anchor,
    // so the missing-street share alone never applied.
    const buildBudget = !behindCurtain && (!world.streetLayerCoversAnchor() || teleportLoadRef.current)
      ? Math.max(baseBudget, missingStreetBudget)
      : slowFrameBuildBudget;
    const pumpStarted = performance.now();
    speedTest.begin('build');
    const building = behindCurtain ? world.isBuilding() : world.pump(buildBudget);
    speedTest.end('build');
    // The share past the base budget that speed bought the builder, which the render budget
    // below is not to answer: it would pull the building distance and the resolution in for
    // frames made long on purpose, exactly while the world is being built to keep up.
    buildExtraMsRef.current = behindCurtain || buildBudget <= WORLD_BUILD_BUDGET_MS
      ? 0
      : Math.min(buildBudget - WORLD_BUILD_BUDGET_MS, Math.max(0, performance.now() - pumpStarted - WORLD_BUILD_BUDGET_MS));

    // Held back until the world it describes is actually on screen, which under an
    // incremental rebuild is several frames after the data arrived.
    const groundShown = building && behindCurtain && world.previewing();
    if (groundShown && !groundShownRef.current && firstLoadMarksRef.current === 'loading') markLoadStage('ground');
    if (building && behindCurtain && (groundShown !== groundShownRef.current
      || time - lastBuildProgressAtRef.current >= BUILD_PROGRESS_INTERVAL_MS)) {
      lastBuildProgressAtRef.current = time;
      callbacksRef.current.onStatus({
        ...pending!.status,
        phase: 'loading',
        progress: FETCH_PROGRESS_SHARE + (1 - FETCH_PROGRESS_SHARE) * world.buildProgress(),
        message: 'Assembling streets, water and rooftops',
        groundShown,
      });
    }
    groundShownRef.current = groundShown;
    if (!building && pending && pending.request === generationRef.current) {
      teleportLoadRef.current = false;
      pendingReadyRef.current = null;
      drawWorldRef.current = true;
      if (pending.status.mode === 'initial' && firstLoadMarksRef.current === 'loading') {
        firstLoadMarksRef.current = 'done';
        markLoadStage('built');
      }
      worldReadyRef.current = true;
      // The opening ride owns the curtain from here: it keeps the loading screen up
      // while it plans the route, and publishes `ready` itself once the player is
      // aboard (or once it has given up). Any other load reports ready immediately.
      if (!beginOpeningRideRef.current(pending.status)) {
        callbacksRef.current.onStatus(pending.status);
      }
    }
    const landmarkHold = landmarkHoldRef.current;
    if (landmarkHold && worldReadyRef.current) {
      if (landmarkHold.readyAt < 0) landmarkHold.readyAt = time;
      if (landmarkHold.busyAt < 0 || building || world.skylinePending() > 0) landmarkHold.busyAt = time;
      if (time - landmarkHold.busyAt >= LANDMARK_SETTLE_MS || time - landmarkHold.readyAt >= LANDMARK_WAIT_MAX_MS) {
        landmarkHoldRef.current = null;
        // The landmarks and the sedans go first; the library's cars, each a file, after them.
        lastTrafficSpawnRef.current = time + TRAFFIC_START_DELAY_MS;
        landmarkLayerRef.current?.setHeld(false);
        world.setParkedCarsHeld(false);
      }
    }
    // The conversation with the driver holds the rider still as an open panel does: WASD
    // mean nothing to it, and would otherwise walk the rider away mid-sentence.
    // Nor does a world still filling in over its ground under the curtain: its bridge decks
    // are not in the physics ground until it commits, and the curtain may have let it show.
    const input = control.inputPaused || driverDialogueOpenRef.current || behindCurtain ? {
      forward: 0,
      turn: 0,
      boost: false,
      brake: false,
      lookX: 0,
      lookY: 0,
      vertical: 0,
      jump: false,
      crouch: false,
      attack: false,
    } : control.input.snapshot();
    // The look drag since the last frame, taken whole. Freecam aims with it; on foot it
    // turns the camera WASD walk relative to; anywhere else it swings the view off the
    // body's heading for a moment.
    const lookDx = control.lookDelta.x;
    const lookDy = control.lookDelta.y;
    control.lookDelta.x = 0;
    control.lookDelta.y = 0;
    // Not while the film holds: a drag across it kept until then, and swung the cabin view
    // aside as the camera came in.
    if (control.cameraMode !== 'freecam' && openingHoldRef.current !== 'holding') {
      const share = combatRef.current?.weapon.scoped ? SCOPE_LOOK_SHARE : 1;
      applyLookDelta(lookRef.current, lookDx * share, lookDy * share);
    }

    const bus = busRef.current;
    const person = personRef.current;
    const blob = blobRef.current;
    const horse = horseRef.current;
    const trainSeat = trainSeatRef.current;
    const busPath = busPathRef.current;
    const busProfile = busProfileRef.current;
    if (!person || !blob || !horse || !trainSeat) return;
    /** Whatever the player is, for everything that follows the player around. */
    const playerBody = (mode: PlayerMode, ridingBus: THREE.Group | null): THREE.Object3D => {
      if (mode === 'bus' && ridingBus) return ridingBus;
      if (mode === 'foot') return person;
      if (mode === 'blob') return blob;
      if (mode === 'horse') return horse;
      if (mode === 'train') return trainSeat;
      if (mode === 'vehicle' && activeVehicleRef.current) return activeVehicleRef.current.group;
      return car;
    };
    const bridgeFocus = playerBody(control.mode, bus).position;
    bridgeLayerRef.current?.setColliders(world.getBridgeColliders());
    bridgeLayerRef.current?.update(bridgeFocus);

    const physics = physicsRef.current;
    if (control.inspectorEnabled && inspectorRef.current) {
      if (control.inspectorRelease) inspectorRef.current.release();
      const rect = gl.domElement.getBoundingClientRect();
      const aimed = control.inspectorHold ?? control.inspectorPointer;
      const ridden = playerBody(control.mode, bus);
      const hit = inspectorRef.current.update({
        time,
        camera: state.camera,
        aim: aimed
          ? { x: ((aimed.x - rect.left) / rect.width) * 2 - 1, y: -((aimed.y - rect.top) / rect.height) * 2 + 1 }
          : { x: 0, y: 1 - 2 * INSPECTION_AIM_HEIGHT },
        moved: control.inspectorMoved,
        hold: control.inspectorHold !== null,
        targets: () => [
          ...world.getInspectionTargets(),
          ...(landmarkLayerRef.current?.activeLandmarks() ?? []).map((landmark) => landmark.group),
          car,
          ...(bus ? [bus] : []),
          horse,
          ...gtaVehiclesRef.current.map((vehicle) => vehicle.group),
        ],
        excluded: [ridden, person, blob],
        viewer: ridden.position,
        world: currentDataRef.current,
        groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndexRef.current),
      });
      control.inspectorMoved = false;
      control.inspectorHold = null;
      control.inspectorRelease = false;
      if (hit !== undefined) callbacksRef.current.onInspection(hit);
    } else {
      inspectorRef.current?.clear();
    }
    // Bus/car/person movement and bus-lifecycle timing run at a fixed tick, however many
    // (bounded) of them this real frame is owed — see SIMULATION.fixedDt. `dt` here
    // shadows the outer per-frame delta for the rest of this block only; camera, HUD and
    // every other visual-only concern below this loop keeps using the real one.
    // Other players, as drawn this frame, once per frame with the frame's own delta: the avatars
    // move once per frame, so a pose set every tick would read as no movement on all but the
    // first, and a tick's delta would overstate the speed.
    if (fixedStepsThisFrame.steps > 0) peerBodiesRef.current?.update(control.board?.solids ?? [], dt);
    speedTest.begin('ticks');
    for (let fixedStep = 0; fixedStep < fixedStepsThisFrame.steps; fixedStep += 1) {
    const dt = SIMULATION.fixedDt;
    const phaseAtFrameStart = busLifecycleRef.current.phase;
    const riding = control.mode === 'bus'
      && phaseAtFrameStart !== 'hidden'
      && !!bus;
    const traveling = riding
      && (phaseAtFrameStart === 'driving' || phaseAtFrameStart === 'braking')
      && !!busPath
      && !!busProfile;
    // The walk up to a vehicle's door, first: arriving gets in on this very tick, as an E
    // pressed between frames would, so the mode tests below already see the vehicle.
    const footScript = control.mode === 'foot' && !control.seat && control.cameraMode !== 'freecam'
      ? footScriptRef.current(input, dt) : NO_FOOT_SCRIPT;
    const approachPace = footScript.pace;
    const approaching = approachPace > 0;
    const scriptHolds = footScript.hold;
    // A passenger is still 'foot' to the room, but nothing of the walker's runs: the seat carries it.
    const onFoot = control.mode === 'foot' && !control.seat;
    const onBlob = control.mode === 'blob';
    const onHorse = control.mode === 'horse';
    const motion = boxmanMotionRef.current;
    motion.speed = 0;
    motion.running = false;
    motion.grounded = true;
    motion.verticalVelocity = 0;
    motion.swimming = false;
    motion.climbing = false;
    motion.backward = false;
    motion.turn = 0;
    motion.scripted = null;
    motion.scriptedRate = undefined;
    motion.indoors = false;

    // Crouch curls the on-foot body into the ball, decided once a tick before either body
    // moves. Freecam leaves it as it was, since nothing is driving the body there.
    const ball = ballRef.current;
    let ballClimbed = false;
    if (control.cameraMode !== 'freecam') {
      const swimming = onFoot ? personSwimRef.current.swimming : onBlob && blobSwimRef.current.swimming;
      const balled = wantsBall(input.crouch, onFoot || onBlob, insideBusRef.current, swimming);
      if (balled !== ball.active) {
        ball.active = balled;
        ball.changedAt = ballChangeTime(state.clock.elapsedTime, ball.changedAt);
        ball.climbing = false;
      }
    }

    if (traveling) {
      // Autopilot: no steering input. Speed follows the precomputed profile, which
      // has already worked out how early to start braking for every corner ahead,
      // so the bus eases down before a turn instead of pivoting at full pace.
      const previousSpeed = busSpeedRef.current;
      const stopAt = busStopAtRef.current;
      // Checked fresh every tick against the live clock, not cached as blocked/clear:
      // a red the bus is braking for can turn green again before it arrives, and the
      // aspect must be re-read right up to the moment it would otherwise stop.
      const blockingSignal = nextBlockingSignalStop(
        busSignalStopsRef.current,
        busTraveledRef.current,
        state.clock.elapsedTime,
      );
      // A requested stop and a red light both layer a ceiling on top of the route
      // profile, and both drop the creep floor — that floor exists to stop the bus
      // stalling mid-route and is exactly what would prevent it ever reaching
      // standstill at a stop or a signal.
      // The end of the route is one too while the driver is still to be heard: creeping on,
      // the wheels would turn under a bus with no road left to move along.
      const waiting = waitsAtRouteEnd(driverErrandRef.current, driverDialogueOpenRef.current)
        && busProfile!.length - busTraveledRef.current <= RIDE_ARRIVAL_EPSILON;
      const stopsAheadAt = [stopAt, blockingSignal?.traveledMeters ?? null, waiting ? busProfile!.length : null]
        .filter((value): value is number => value !== null);
      // A stop the rider asked for is pulled in to at the firmer BUS_STOP_BRAKE; a red is
      // still approached at the service rate the corner planning assumes.
      const limit = Math.min(
        profileSpeedLimit(busProfile!, busTraveledRef.current),
        stopAt === null ? Infinity : stoppingSpeedLimit(stopAt - busTraveledRef.current, BUS_STOP_BRAKE),
        blockingSignal ? stoppingSpeedLimit(blockingSignal.traveledMeters - busTraveledRef.current) : Infinity,
        waiting ? 0 : Infinity,
      );
      busSpeedRef.current = advanceRideSpeed(
        previousSpeed, limit, dt, stopsAheadAt.length === 0 ? BUS_CREEP_SPEED : 0,
        stopAt === null ? BUS_BRAKE : BUS_STOP_BRAKE,
      );
      busTraveledRef.current += busSpeedRef.current * dt;
      busWheelRollRef.current += (busSpeedRef.current / (BUS_WHEEL_RADIUS * BUS_SCALE)) * dt;

      /**
       * The bus is placed as a chassis, not as a point.
       *
       * `busTraveledRef` is where the *front axle* has got to — the end that follows the
       * road, and the end a bus pulls up to a stop with. The rear axle is dragged a
       * wheelbase behind it along the same path, and the body's heading is the line
       * between the two. That is the whole of the front-wheel-steering model, and it is
       * what gives the back end its off-tracking: through a corner the rear axle is still
       * on the part of the path the front axle left a wheelbase ago, so the tail cuts
       * inside the turn exactly as a long vehicle's does.
       *
       * The path is the bus's own lane already (busDriveLine.ts). Behind its start it
       * carries on straight back, where the rear axle stands as the bus pulls away: held at
       * the start instead, it threw the body half a wheelbase forward on the first tick and
       * then let it creep at half speed until the axles were a wheelbase apart.
       */
      const axlePoint = (traveled: number) => {
        const sample = sampleRide(busPath!, Math.max(0, traveled));
        const behind = Math.min(0, traveled);
        return {
          x: sample.point.x + Math.sin(sample.heading) * behind,
          z: sample.point.z + Math.cos(sample.heading) * behind,
          heading: sample.heading,
        };
      };
      const front = axlePoint(busTraveledRef.current);
      const rear = axlePoint(busTraveledRef.current - BUS_ROUTE_WHEELBASE);
      // Midway between the axles is the body's own origin, which is where the saloon,
      // the doorway and the seat offset are all measured from.
      bus!.position.set((front.x + rear.x) / 2, 0, (front.z + rear.z) / 2);

      const axleSpan = Math.hypot(front.x - rear.x, front.z - rear.z);
      // A route that is a single point has no line between its axles to take a heading
      // from; hold the one the bus already has.
      const chassisHeading = axleSpan > 0.5
        ? Math.atan2(front.x - rear.x, front.z - rear.z)
        : bus!.rotation.y;
      const blend = 1 - Math.exp(-dt / BUS_HEADING_TAU);
      const yawStep = Math.atan2(Math.sin(chassisHeading - bus!.rotation.y), Math.cos(chassisHeading - bus!.rotation.y)) * blend;
      bus!.rotation.y += yawStep;

      // The front wheels point where the road goes; the body points where the chassis
      // is. The difference between the two is the lock the driver is holding, which is
      // the same quantity a real steering box reads.
      const steerTarget = THREE.MathUtils.clamp(
        Math.atan2(Math.sin(front.heading - bus!.rotation.y), Math.cos(front.heading - bus!.rotation.y)),
        -BUS_MAX_STEER,
        BUS_MAX_STEER,
      );
      busSteerRef.current = THREE.MathUtils.lerp(
        busSteerRef.current,
        steerTarget,
        1 - Math.exp(-dt / BUS_STEER_TAU),
      );

      // Body attitude: lean away from the turn (+x is left, so a left turn rolls
      // negative) and dip the nose under braking. Bigger and slower than a car's,
      // because the mass sits high and the springs are old.
      const yawRate = dt > 0 ? yawStep / dt : 0;
      const acceleration = (busSpeedRef.current - previousSpeed) / Math.max(dt, 1e-4);
      busBrakingRef.current = acceleration < -0.35 || busLifecycleRef.current.phase === 'braking';
      const targetRoll = THREE.MathUtils.clamp(-yawRate * busSpeedRef.current * 0.022, -0.1, 0.1);
      const targetPitch = THREE.MathUtils.clamp(-acceleration * 0.016, -0.05, 0.05);
      const settle = 1 - Math.exp(-dt / BUS_BODY_TAU);
      const lean = busLeanRef.current;
      lean.roll = THREE.MathUtils.lerp(lean.roll, targetRoll, settle);
      lean.pitch = THREE.MathUtils.lerp(lean.pitch, targetPitch, settle);

      // On top of the load-transfer lean, the road itself. Each corner probes the ground
      // under it and the body is carried towards the pose those four probes describe, on
      // its own springs — so a kerb makes the bus dip and rebound rather than snap to a
      // new angle. See busSuspension.ts.
      const cos = Math.cos(bus!.rotation.y);
      const sin = Math.sin(bus!.rotation.y);
      // Height-aware like every other body's ground query: probing raw terrain here sank
      // the bus through any deck its route crosses, because the road elevation profile —
      // which is what makes the deck solid for the car and the pill — was not consulted at
      // all. Capped just above the bus's own current height so the deck it is driving
      // *under* stays overhead instead of becoming the surface its springs chase.
      // Corners and wheels are given in the bus's own frame; out in the world they stand as
      // far apart as the scaled body draws them (BUS_SCALE).
      const cornerHeight = (localX: number, localZ: number) => groundHeightAt(
        bus!.position.x + (localX * cos + localZ * sin) * BUS_SCALE,
        bus!.position.z + (-localX * sin + localZ * cos) * BUS_SCALE,
        bus!.position.y + BUS_SUSPENSION_STEP_REACH,
      );
      const suspension = advanceBusSuspension(busSuspensionRef.current, {
        frontLeft: cornerHeight(BUS_HALF_TRACK, BUS_FRONT_AXLE_Z),
        frontRight: cornerHeight(-BUS_HALF_TRACK, BUS_FRONT_AXLE_Z),
        rearLeft: cornerHeight(BUS_HALF_TRACK, BUS_REAR_AXLE_Z),
        rearRight: cornerHeight(-BUS_HALF_TRACK, BUS_REAR_AXLE_Z),
      }, dt);
      busSuspensionRef.current = suspension;
      bus!.position.y = suspension.heave.value;
      bus!.rotation.z = lean.roll + suspension.roll.value;
      bus!.rotation.x = lean.pitch + suspension.pitch.value;
      // And the wheels move within their arches to stay on the ground the body has just
      // been carried away from.
      busWheelTravelRef.current = BUS_WHEEL_LAYOUT.map((wheel) => wheelTravel(
        suspension, wheel.x * BUS_SCALE, wheel.z * BUS_SCALE, cornerHeight(wheel.x, wheel.z),
      ));

      // In freecam, WASD/arrows fly the camera instead (see below) — the car and the
      // pill just sit wherever they were left, so they are exactly where you left
      // them if you toggle back out of freecam.
    }
    if (riding) {
      // A top-level `if`, not `else if`: the autopilot block above and this one are not
      // mutually exclusive. While the bus is actually in transit (`traveling`), both
      // must run every tick — the autopilot to move the chassis, this one so the rider
      // can walk the cabin while it moves. Chaining this as `else if` after the
      // autopilot block would make its own `if (traveling && bus)` movement guard below
      // unreachable exactly when it matters, since `traveling` implies `riding` and the
      // outer `if (traveling)` would already have claimed the tick.
      velocityRef.current = 0;
      stepOpeningSeat(openingSeatRef.current, openingHoldRef.current === 'holding', dt);
      const seatPose = openingSeatPose(openingSeatRef.current);
      motion.indoors = true;
      if (seatPose.clip) {
        motion.scripted = seatPose.clip;
        motion.scriptedRate = seatPose.rate;
      }
      if (traveling && bus) {
        // Heading is bus-local: 0 faces the front of the bus, independent of the bus's
        // own heading, since the rider walks around the cabin, not around the world.
        const held = seatPose.holdsInput || input.brake;
        const move = steerWalker(
          personHeadingRef.current, CABIN_LOOK, held ? 0 : input.forward, seatPose.holdsInput ? 0 : input.turn,
          MOVEMENT.personTurnRate, dt,
        );
        personHeadingRef.current = move.heading;
        // A shuffle down the aisle, not the outdoor jog: see MOVEMENT.cabinWalkSpeed.
        const pace = (input.boost ? MOVEMENT.cabinBriskSpeed : MOVEMENT.cabinWalkSpeed) * move.magnitude;
        // In the bus's own frame, whose metres the body's scale stretches (BUS_SCALE): the
        // walk is that much shorter there to be the same pace down the aisle on screen.
        const dx = Math.sin(move.moveHeading) * (pace / BUS_SCALE) * dt;
        const dz = Math.cos(move.moveHeading) * (pace / BUS_SCALE) * dt;
        const clamped = clampToBusFloor(
          riderLocalOffsetRef.current.x + dx,
          riderLocalOffsetRef.current.z + dz,
        );
        // Seats (task 2) push the free-walking rider back out of the rows the aisle clamp
        // alone doesn't cover, and the front housings and the cab keep them out of the
        // humps and the driver's seat at the head of the aisle — most of the time this is
        // a no-op since clampToBusFloor already keeps the rider within the aisle strip.
        riderLocalOffsetRef.current = resolveAgainstBusInterior(clamped.x, clamped.z, BUS_RIDER_RADIUS);
        motion.speed = pace;
        // No sprint aboard: the brisk pace is the jog clip, slowed to match.
        motion.running = false;
        motion.backward = move.magnitude > 0 && move.moveHeading !== move.heading;
        motion.turn = move.magnitude === 0 ? Math.sign(input.turn) : 0;
      }
      // Not while alighting: the walk to the kerb owns the pose then (see below). It used to
      // be overwritten here every tick and put back by the walk, which won on every tick
      // but the last — the one the walk ends on, where the rider snapped back to their
      // cabin spot three metres behind where the walk had left them.
      if (bus && phaseAtFrameStart !== 'alighting') {
        // Drawn in the opening's seat while sat in it, which is an offset from where the
        // rider is in the aisle (openingSeat.ts); zero once they are up, and on every other ride.
        const worldPosition = computeRiderWorldPosition(
          bus.position,
          bus.rotation.y,
          {
            x: riderLocalOffsetRef.current.x + seatPose.offsetX,
            z: riderLocalOffsetRef.current.z + seatPose.offsetZ,
          },
          BUS_SCALE,
        );
        person.position.x = worldPosition.x;
        person.position.z = worldPosition.z;
        // The floor rides with the bus: an absolute height put the rider under any deck
        // or rise the bus was standing on.
        person.position.y = bus.position.y + BUS_RIDE_FLOOR_Y + seatPose.lift * BUS_SCALE;
        person.rotation.y = bus.rotation.y + personHeadingRef.current;
      }
    } else if (control.cameraMode !== 'freecam' && onFoot) {
      // On foot, steered like everything else: A/D turn the walker, W/S walk it along its
      // facing or back it off, so the chase camera behind it looks where it is going (see
      // lookControls.ts). Crouch (X) is held, not toggled: for as long as it is down the
      // walker is the ball, which rolls faster than it runs and climbs on stamina.
      // Walking to a door or rolling clear, the script has already turned the body: W held,
      // and a look no drag reaches, so the camera being swung aside does not pull it off.
      // Getting in or out, the script has placed the body itself: nothing held at all.
      // Weapon drawn, a drag turns the walker itself rather than swinging the camera off
      // it, so the shot goes where the view looks (combat/weapons.ts aims along the body).
      if (combatRef.current?.weapon.drawn && !approaching && !scriptHolds && !ball.active) {
        personHeadingRef.current = wrapAngle(personHeadingRef.current + lookRef.current.yaw);
        lookRef.current.yaw = 0;
      }
      const move = approaching || scriptHolds
        ? steerWalker(personHeadingRef.current, CABIN_LOOK, approaching ? 1 : 0, 0, MOVEMENT.personTurnRate, dt)
        : steerWalker(
          personHeadingRef.current, lookRef.current,
          input.brake ? 0 : input.forward, input.brake ? 0 : input.turn,
          ball.active ? BALL.turnRate * 2 : MOVEMENT.personTurnRate, dt,
        );
      const throttle = move.magnitude;
      const pace = approaching ? approachPace
        : ball.active
          ? ballPace(input.boost, throttle)
          : input.boost ? MOVEMENT.personRunSpeed : MOVEMENT.personWalkSpeed;
      personHeadingRef.current = move.heading;
      person.rotation.y = personHeadingRef.current;

      // Water, before the move rather than after it: whether this is a step or a stroke
      // depends on how deep the pill is standing *now*. Never while aboard the bus — the
      // saloon floor is not a surface any water polygon knows about, and a bus stopped on
      // a bridge over the harbour would otherwise have the rider swimming down the aisle.
      const personSwim = personSwimRef.current;
      const personSurface = insideBusRef.current
        ? { standY: (bus?.position.y ?? 0) + BUS_RIDE_FLOOR_Y, waterY: null }
        : surfaceUnderBody(person.position.x, person.position.z, person.position.y);
      const personWaterY = personSurface.waterY;
      // Along the stick, not the body: the walker goes where it is asked at once and turns
      // to face it on the way.
      const stroke = stepWaterMovement(
        personSwim, person.position, move.moveHeading, throttle, pace,
        personWaterY, personSurface.standY, dt,
      );
      const momentum = exitMomentumRef.current;
      const desiredPersonX = stroke.x + momentum.x * dt;
      const desiredPersonZ = stroke.z + momentum.z * dt;
      momentum.multiplyScalar(Math.exp(-(personVerticalRef.current.grounded || stroke.swimming ? 5 : 0.15) * dt));

      if (ball.active && !stroke.swimming) {
        // Curled up: the ball's own tick, shared with the blob's (ballMotion.ts). Never
        // aboard and never swimming (wantsBall); a stroke that only began this tick is the
        // walker's below, and the ball uncurls on the next.
        ballClimbed = rollBallTick(
          person, personVerticalRef.current, personHeadingRef.current, desiredPersonX, desiredPersonZ, throttle > 0, dt,
        );
      } else {

        // Sweep-and-slide against buildings/props (task 1) — skipped inside the bus, where
        // the shell/seat clamp just below is the collision instead. Reports back whether a
        // low obstacle should be mantled or a marked-climbable one scaled (task 3).
        let personMantleTop: number | null = null;
        let personClimbTop: number | null = null;
        if (!insideBusRef.current && physics) {
          // No climbing out of the water onto a wall, and no mantling: both resolve against
          // an obstacle's *top*, which is above the swimmer, and a stroke into a quay would
          // otherwise hoist the pill onto it rather than stopping it against it.
          // A jump-climb is paid for in the ball's stamina (walkerClimb.ts): one that cannot
          // pay is not attempted, so the face simply blocks.
          const attemptClimb = walkerMayClimb(throttle > 0 && input.jump && !stroke.swimming, staminaRef.current, ball.climbing);
          const resolved = resolveCharacterMovement(
            physics, person.position.y, desiredPersonX, desiredPersonZ,
            CHARACTER.radius, CHARACTER.standColliderHeight, WALKER_SOLIDS,
            stroke.swimming ? 0 : CHARACTER.mantleHeight, attemptClimb, 'marked', CATEGORY_CAR,
          );
          person.position.x = resolved.x;
          person.position.z = resolved.z;
          personMantleTop = resolved.mantleTop;
          personClimbTop = resolved.climbTop;
          const face = climbFaceRef.current;
          if (resolved.climbTop !== null) {
            noteClimbFace(face, desiredPersonX, desiredPersonZ, resolved.x, resolved.z);
          } else if (topsOut(ball.climbing, resolved.climbTop, resolved.mantleTop)) {
            person.position.x += face.x * TOP_OUT_REACH;
            person.position.z += face.z * TOP_OUT_REACH;
          }
        } else {
          person.position.x = desiredPersonX;
          person.position.z = desiredPersonZ;
        }

        if (insideBusRef.current && bus) {
          // Keep the pill inside the shell, in the bus's own frame — it can be parked
          // at any angle. The doorway is the one gap in the kerb-side wall, and the
          // walkable strip away from it is narrowed to the aisle (task 2) — seats, front
          // housings and cab (resolveAgainstBusInterior) take the rest of the width.
          const cos = Math.cos(bus.rotation.y);
          const sin = Math.sin(bus.rotation.y);
          const dx = (person.position.x - bus.position.x) / BUS_SCALE;
          const dz = (person.position.z - bus.position.z) / BUS_SCALE;
          let localX = dx * cos - dz * sin;
          const localZ = THREE.MathUtils.clamp(dx * sin + dz * cos, BUS_FLOOR_BACK_Z, BUS_FLOOR_FRONT_Z);
          const inDoorway = localZ > BUS_DOOR_BACK_Z && localZ < BUS_DOOR_FRONT_Z;
          localX = Math.min(localX, BUS_AISLE_HALF_WIDTH);
          if (!inDoorway) localX = Math.max(localX, -BUS_AISLE_HALF_WIDTH);
          // Clear of the door line and out on the street: stop constraining, and let
          // the ground target below drop from the saloon floor to the road. Measured
          // against the old full-width threshold, not the aisle — the doorway itself is
          // not aisle-clamped, so this only ever fires once the pill is genuinely outside.
          if (localX < -BUS_INTERIOR_HALF_WIDTH - 0.6) insideBusRef.current = false;
          const seatResolved = resolveAgainstBusInterior(localX, localZ, BUS_RIDER_RADIUS);
          person.position.x = bus.position.x + (seatResolved.x * cos + seatResolved.z * sin) * BUS_SCALE;
          person.position.z = bus.position.z + (-seatResolved.x * sin + seatResolved.z * cos) * BUS_SCALE;
        }

        // A small vertical bob while moving — without it the pill slides around like a
        // prop rather than reading as something walking. The ground it bobs above is
        // the saloon floor while aboard, so stepping out is a short drop, not a snap.
        walkCycleRef.current += throttle !== 0 ? pace * 1.6 * dt : 0;
        // The boxman's own clips bob it; the lift is only for the pill standing in for it.
        const bob = throttle !== 0 && !boxmanRef.current ? Math.abs(Math.sin(walkCycleRef.current)) * 0.05 : 0;
        // On foot the pill reads the same ground the wheels do (routed through the physics
        // world's own groundHeightAt, task 4) — it used to be pinned to y=0, which sank it
        // to the knees in every wood it walked into, and read raw terrain height only,
        // which is what dropped it through an elevated bridge deck to the ground below.
        // Resolved at the position collision actually left the pill at, not the one it
        // started the tick on: standing height is what the vertical step below settles onto.
        let groundY = insideBusRef.current
          ? (bus?.position.y ?? 0) + BUS_RIDE_FLOOR_Y
          : surfaceUnderBody(person.position.x, person.position.z, person.position.y).standY;
        // Pressed against a low obstacle: pull the ground target up to its top so the
        // vertical-motion step below carries the pill straight onto it (mantle).
        if (!insideBusRef.current && personMantleTop !== null) groundY = Math.max(groundY, personMantleTop);
        // Up on a building, its roof is the ground: the pitched roof drawn over its collider,
        // which stops at the eaves and left the pill waist-deep in its own roof, or the flat
        // top of the collider itself (see footingAboveGround).
        if (!insideBusRef.current) {
          const footing = footingAboveGround(person.position.x, person.position.z, person.position.y);
          if (footing !== null) groundY = Math.max(groundY, footing);
        }

        const previousPersonY = person.position.y;
        const personVertical = personVerticalRef.current;
        if (stroke.swimming && personWaterY !== null) {
          // Floating: the surface is the ground, and gravity, jumping and the walk bob all
          // stop applying. Left `grounded`, so the tick the pill stands up in the shallows
          // settles onto the beach instead of starting a fall from the water line.
          person.position.y = swimBodyY(person.position.y, personWaterY, dt);
          personVertical.verticalVelocity = 0;
          personVertical.grounded = true;
        } else if (personClimbTop !== null) {
          // Climbing a marked surface (a tree, a building edge), held at its face, on stamina.
          person.position.y = climbWalker(personVertical, person.position.y, personClimbTop, groundY, dt);
        } else if (personVertical.grounded) {
          if (input.jump) {
            personVertical.verticalVelocity = CHARACTER.jumpVelocity;
            personVertical.grounded = false;
          } else if (!insideBusRef.current && walksOffLedge(person.position.y, groundY)) {
            // Off a roof or a bridge deck: a fall, from standing, so the fall branch below
            // takes it this tick and the animator plays the fall and the landing.
            personVertical.verticalVelocity = 0;
            personVertical.grounded = false;
          } else {
            person.position.y = groundedFeetY(person.position.y, groundY + bob, groundY,
              personGroundYRef.current, stroke.speed * dt, dt, CHARACTER.groundSnapTau);
          }
        }
        // Only a grounded tick's ground is one the next can ride a slope on from.
        personGroundYRef.current = personVertical.grounded && personClimbTop === null && !stroke.swimming && !input.jump
          ? groundY : null;
        if (!personVertical.grounded && personClimbTop === null && !stroke.swimming) {
          personVertical.verticalVelocity -= CHARACTER.gravity * dt;
          person.position.y += personVertical.verticalVelocity * dt;
          if (person.position.y <= groundY) {
            person.position.y = groundY;
            personVertical.verticalVelocity = 0;
            personVertical.grounded = true;
          }
        }
        // The same flag and the same drain as the ball's climb: one player, one stamina.
        ballClimbed = personClimbTop !== null;
        ball.climbing = ballClimbed;
        if (physics && !insideBusRef.current) {
          const resolvedY = resolveCharacterCeiling(physics, person.position.x, person.position.z,
            previousPersonY, person.position.y, 1.7, CHARACTER.radius);
          if (resolvedY < person.position.y) personVertical.verticalVelocity = Math.min(0, personVertical.verticalVelocity);
          person.position.y = resolvedY;
        }
        velocityRef.current = stroke.speed;
        motion.speed = stroke.speed;
        motion.running = input.boost || approachPace === MOVEMENT.personRunSpeed;
        // S backs the walker off facing forward (steerWalker), so the stride plays in
        // reverse; A or D with nothing else turns it on the spot.
        motion.backward = !approaching && throttle > 0 && move.moveHeading !== move.heading;
        motion.turn = !approaching && !scriptHolds && throttle === 0 && !input.brake ? Math.sign(input.turn) : 0;
        motion.scripted = footScript.clip;
        motion.grounded = personVertical.grounded;
        motion.verticalVelocity = personVertical.verticalVelocity;
        motion.swimming = stroke.swimming;
        motion.climbing = personClimbTop !== null;
      }
    } else if (control.cameraMode !== 'freecam' && onBlob) {
      // Two selectable input schemes for the blob (see playerInput.ts's
      // BlobControlScheme, gameplayConfig.BLOBBY, and the toggle in App.tsx). Both funnel
      // down to the same three things the rest of this block — collision, ground, jump/
      // crouch/climb, animation — doesn't care which scheme produced: a pace, how much of
      // that pace to actually apply this tick (0 when idle), and the world heading to
      // move in. No bus-interior clamp either way — the blob never boards anything. Curled
      // up, the scheme still says where to go; the ball's own pace and tick take it there.
      let pace: number;
      let moveMagnitude: number;
      let running: boolean;
      let headingForMotion: number;
      /** Whether the input is driving the blob the way it faces, which is what a climb needs. */
      let pushing: boolean;

      if (control.blobControlScheme === 'blobby') {
        // The scheme itself is resolved in blobControls.ts, which documents what it keeps
        // from docs/misc/blobby's CharacterController.jsx and what it deliberately changes.
        // What stays here is only what needs the scene: the pointer's offset within this
        // canvas, and writing the result onto the model.
        if (blobLastSchemeRef.current !== 'blobby') {
          // Just switched in: start the orbit from wherever the blob already faces, so
          // the camera does not snap on the first frame under the new scheme.
          blobCameraYawRef.current = blobHeadingRef.current;
          blobFacingOffsetRef.current = 0;
        }
        blobLastSchemeRef.current = 'blobby';

        const pointer = control.blobPointer;
        const resolved = resolveBlobbyControl(
          {
            turn: input.turn,
            forward: input.forward,
            boost: input.boost,
            pointer: pointer
              ? pointerViewOffset(pointer, gl.domElement.getBoundingClientRect())
              : null,
          },
          {
            cameraYaw: blobCameraYawRef.current,
            facingOffset: blobFacingOffsetRef.current,
            heading: blobHeadingRef.current,
          },
          dt,
        );
        blobCameraYawRef.current = resolved.cameraYaw;
        blobFacingOffsetRef.current = resolved.facingOffset;
        blobHeadingRef.current = resolved.heading;
        blob.rotation.y = resolved.heading;

        running = resolved.running;
        moveMagnitude = resolved.moveMagnitude;
        headingForMotion = resolved.headingForMotion;
        pace = ball.active ? ballPace(running, 1) : running ? MOVEMENT.blobRunSpeed : MOVEMENT.blobWalkSpeed;
        pushing = moveMagnitude > 0;
      } else {
        blobLastSchemeRef.current = 'direct';
        // This project's usual tank layout: WASD/arrows map straight onto forward/turn,
        // same as the pill on foot, just with the blob's own pace and turn rate.
        let throttle = input.brake ? 0 : input.forward;
        let steer = input.turn;
        running = input.boost && throttle > 0;
        // Click-to-move: while a pointer is held, its offset from the view's centre
        // stands in for the WASD axes — drag up to walk forward, drag to a side to turn
        // that way, far enough from centre breaks into a run. A small dead zone around
        // centre keeps a barely-trembling hold from reading as full turn.
        const pointer = control.blobPointer;
        const drag = pointer ? pointerViewOffset(pointer, gl.domElement.getBoundingClientRect()) : null;
        if (drag) {
          // Resolved in blobControls.ts: ramped out of its dead zone, so the slowest
          // reachable drag starts at a crawl rather than jumping to the zone's edge.
          const direct = resolveDirectDrag(drag);
          steer = direct.steer;
          throttle = direct.throttle;
          running = direct.running;
        }
        pace = ball.active
          ? ballPace(running, throttle)
          : (running ? MOVEMENT.blobRunSpeed : MOVEMENT.blobWalkSpeed) * (throttle < 0 ? 0.55 : 1);
        moveMagnitude = Math.abs(throttle);
        pushing = throttle > 0;
        blobHeadingRef.current += steer * (ball.active ? BALL.turnRate : MOVEMENT.blobTurnRate) * dt;
        blob.rotation.y = blobHeadingRef.current;
        headingForMotion = blobHeadingRef.current;
      }

      // The blob swims on exactly the same terms as the pill — it is the same player in a
      // different body, and a form that walked along the seabed while the other swam would
      // make the toggle a way around the water. `moveMagnitude` is this scheme's throttle.
      const blobSwim = blobSwimRef.current;
      const blobSurface = surfaceUnderBody(blob.position.x, blob.position.z, blob.position.y);
      const blobWaterY = blobSurface.waterY;
      const blobStroke = stepWaterMovement(
        blobSwim, blob.position, headingForMotion, moveMagnitude, pace,
        blobWaterY, blobSurface.standY, dt,
      );
      const desiredBlobX = blobStroke.x;
      const desiredBlobZ = blobStroke.z;

      if (ball.active && !blobStroke.swimming) {
        // Curled up: the same ball tick as the pill's, spinning along the way the blob faces.
        ballClimbed = rollBallTick(blob, blobVerticalRef.current, blob.rotation.y, desiredBlobX, desiredBlobZ, pushing, dt);
      } else {

        let blobMantleTop: number | null = null;
        let blobClimbTop: number | null = null;
        if (physics) {
          const attemptClimb = walkerMayClimb(moveMagnitude > 0 && input.jump && !blobStroke.swimming, staminaRef.current, ball.climbing);
          const resolved = resolveCharacterMovement(
            physics, blob.position.y, desiredBlobX, desiredBlobZ,
            CHARACTER.radius, CHARACTER.standColliderHeight, WALKER_SOLIDS,
            blobStroke.swimming ? 0 : CHARACTER.mantleHeight, attemptClimb, 'marked', CATEGORY_CAR,
          );
          blob.position.x = resolved.x;
          blob.position.z = resolved.z;
          blobMantleTop = resolved.mantleTop;
          blobClimbTop = resolved.climbTop;
          const face = climbFaceRef.current;
          if (resolved.climbTop !== null) {
            noteClimbFace(face, desiredBlobX, desiredBlobZ, resolved.x, resolved.z);
          } else if (topsOut(ball.climbing, resolved.climbTop, resolved.mantleTop)) {
            blob.position.x += face.x * TOP_OUT_REACH;
            blob.position.z += face.z * TOP_OUT_REACH;
          }
        } else {
          blob.position.x = desiredBlobX;
          blob.position.z = desiredBlobZ;
        }

        let blobGroundY = surfaceUnderBody(blob.position.x, blob.position.z, blob.position.y).standY;
        if (blobMantleTop !== null) blobGroundY = Math.max(blobGroundY, blobMantleTop);
        // The roof of a building it has climbed, as for the pill above.
        const blobFooting = footingAboveGround(blob.position.x, blob.position.z, blob.position.y);
        if (blobFooting !== null) blobGroundY = Math.max(blobGroundY, blobFooting);

        const previousBlobY = blob.position.y;
        const blobVertical = blobVerticalRef.current;
        if (blobStroke.swimming && blobWaterY !== null) {
          blob.position.y = swimBodyY(blob.position.y, blobWaterY, dt);
          blobVertical.verticalVelocity = 0;
          blobVertical.grounded = true;
        } else if (blobClimbTop !== null) {
          blob.position.y = climbWalker(blobVertical, blob.position.y, blobClimbTop, blobGroundY, dt);
        } else if (blobVertical.grounded) {
          if (input.jump) {
            blobVertical.verticalVelocity = CHARACTER.jumpVelocity;
            blobVertical.grounded = false;
          } else {
            blob.position.y = blobGroundY;
          }
        }
        if (!blobVertical.grounded && blobClimbTop === null && !blobStroke.swimming) {
          blobVertical.verticalVelocity -= CHARACTER.gravity * dt;
          blob.position.y += blobVertical.verticalVelocity * dt;
          if (blob.position.y <= blobGroundY) {
            blob.position.y = blobGroundY;
            blobVertical.verticalVelocity = 0;
            blobVertical.grounded = true;
          }
        }
        ballClimbed = blobClimbTop !== null;
        ball.climbing = ballClimbed;
        if (physics) {
          const resolvedY = resolveCharacterCeiling(physics, blob.position.x, blob.position.z,
            previousBlobY, blob.position.y, 1.7, CHARACTER.radius);
          if (resolvedY < blob.position.y) blobVertical.verticalVelocity = Math.min(0, blobVertical.verticalVelocity);
          blob.position.y = resolvedY;
        }
        velocityRef.current = blobStroke.speed;
      }
      const model = blobModelRef.current;
      if (model) {
        // Swimming borrows the walk cycle rather than getting its own: the blob's rig has
        // three clips, and a stroke reads far better as a slow walk than as an idle pose
        // gliding across the water.
        model.setAnimation(moveMagnitude < 0.05 && !blobStroke.swimming ? 'idle' : running && !blobStroke.swimming ? 'run' : 'walk');
        model.update(dt);
      }
    } else if (control.cameraMode !== 'freecam' && onHorse) {
      const hsNow = horseStateRef.current;
      let autoHorse: { gait: HorseGait; turn: number } | null = null;
      if (autoDriveRef.current) {
        if (hasAutoDriveOverride(input)) {
          clearAutoDrive();
        } else {
          const tickTime = state.clock.elapsedTime - (fixedStepsThisFrame.steps - 1 - fixedStep) * dt;
          const horseSpeed = hsNow.speed;
          const result = stepAutoDrive(autoDriveRef.current, {
            x: hsNow.x, y: hsNow.y, z: hsNow.z, heading: hsNow.heading, speed: horseSpeed, vy: 0,
            ...(physics ? senseForAutoDrive(physics, autoDriveRef.current, {
              x: hsNow.x, y: hsNow.y + 0.9, z: hsNow.z, heading: hsNow.heading, noseOffset: 1.3, halfWidth: 0.4,
            }, horseSpeed, null) : {}),
          }, tickTime);
          autoHorse = autoDriveHorseInput(result.controls);
          if (result.lost) {
            onAutoDriveLost(hsNow.x, hsNow.z, hsNow.heading);
          } else if (result.arrived) {
            clearAutoDrive();
            sayRef.current('Arrived.');
          }
        }
      }
      // Gait selection reuses the same forward/boost/crouch axes the pill and blob read
      // (see playerInput.ts) rather than a parallel input system: not pressed forward is
      // 'stand' (a horse does not reverse), plain forward is 'canter', a stick pushed half
      // way 'trot', forward+boost 'gallop'. Jump and crouch both leap: the second was a slow
      // walk until 2026-12-25. Turn feeds straight into stepHorse's own turn-rate integration.
      const throttle = input.brake ? 0 : input.forward;
      const gait: HorseGait = autoHorse
        ? autoHorse.gait
        : throttle <= 0.05
          ? 'stand'
          : input.boost ? 'gallop' : throttle < 0.6 ? 'trot' : 'canter';
      const groundAt = (point: { x: number; z: number }) => physics
        ? physics.groundHeightAt(point.x, point.z, horse.position.y + 0.3)
        : terrainHeightAtXZIndexed(point.x, point.z, terrainIndexRef.current);
      horseStateRef.current = stepHorse(
        horseStateRef.current,
        { gait, turn: autoHorse ? autoHorse.turn : input.turn, jump: !autoHorse && (input.jump || input.crouch) },
        dt,
        groundAt,
        (point) => horseCanStandAt(point, horse.position.y),
        (point) => slideHorse(point, horse.position.y),
      );
      const hs = horseStateRef.current;
      horse.position.set(hs.x, hs.y, hs.z);
      horse.rotation.y = hs.heading;
      velocityRef.current = hs.speed;
      if (hs.mode === 'idle') {
        // Feet down: a walker again, stood where the dismount left the body.
        const across = MOUNT_STAND.x * hs.side;
        const x = hs.x + across * Math.cos(hs.heading) + MOUNT_STAND.z * Math.sin(hs.heading);
        const z = hs.z - across * Math.sin(hs.heading) + MOUNT_STAND.z * Math.cos(hs.heading);
        person.position.set(x, groundAt({ x, z }), z);
        horseSelfRef.current.roam = createHorseRoam(horseSelfRef.current.seed, hs, LEFT_HORSE_RANGE);
        personHeadingRef.current = wrapAngle(hs.heading + MOUNT_STAND.facing * hs.side);
        person.rotation.set(0, personHeadingRef.current, 0);
        personVerticalRef.current = { verticalVelocity: 0, grounded: true };
        personSwimRef.current = { swimming: false, vx: 0, vz: 0 };
        velocityRef.current = 0;
        setModeRef.current('foot');
      } else {
        if (hs.mode === 'dismounting' && hs.moving <= dt) {
          const across = MOUNT_STAND.x * hs.side;
          riderRef.current.step = groundAt({
            x: hs.x + across * Math.cos(hs.heading), z: hs.z - across * Math.sin(hs.heading),
          }) - hs.y;
        }
        // The walker's body goes with the horse: it is what shoves a bin the horse walks
        // into, and what an enemy or another player finds in the saddle.
        person.position.copy(horse.position);
        person.rotation.set(0, hs.heading, 0);
        personHeadingRef.current = hs.heading;
        person.visible = true;
      }
    } else if (control.mode === 'vehicle') {
      // Flown or driven just ahead of the physics step below, together with every spawned
      // vehicle nobody is in, which still needs its brakes on and its engine spun down.
    } else if (control.cameraMode !== 'freecam') {
      // The car is no longer integrated here at all: input becomes engine, brake and
      // steering demands, and where the car ends up is whatever four tyres and four
      // springs make of them in the physics step below.
      const vehicle = carVehicleRef.current;
      const drowning = !driveControlEnabled(carWaterRef.current.phase);
      if (drowning) clearAutoDrive();
      let autoCar: GtaVehicleControls | null = null;
      if (!drowning && vehicle && autoDriveRef.current) {
        if (hasAutoDriveOverride(input)) {
          clearAutoDrive();
        } else {
          const tickTime = state.clock.elapsedTime - (fixedStepsThisFrame.steps - 1 - fixedStep) * dt;
          const pose: AutopilotPose = {
            x: vehicle.chassis.position.x,
            y: vehicle.chassis.position.y,
            z: vehicle.chassis.position.z,
            heading: bodyHeading(vehicle.chassis),
            speed: vehicle.forwardSpeed(),
            vy: vehicle.chassis.linearVelocity.y,
          };
          if (physics) {
            Object.assign(pose, senseForAutoDrive(physics, autoDriveRef.current, {
              x: pose.x, y: pose.y + 0.5, z: pose.z, heading: pose.heading, noseOffset: 2.6, halfWidth: 0.9,
            }, pose.speed, vehicle.chassis));
          }
          const result = stepAutoDrive(autoDriveRef.current, pose, tickTime);
          autoCar = result.controls;
          if (result.lost) {
            onAutoDriveLost(pose.x, pose.z, pose.heading);
          } else if (result.arrived) {
            clearAutoDrive();
            sayRef.current('Arrived.');
          }
        }
      }
      const carHandbrake = autoCar ? autoCar.brake : (input.brake || input.jump || input.vertical > 0);
      const carForward = autoCar ? autoCar.forward : input.forward;
      const carTurn = autoCar ? autoCar.turn : input.turn;
      const carBoost = autoCar ? autoCar.boost : input.boost;
      let engineForward = carForward;
      let engineBoost = carBoost;
      if (vehicle && !drowning) {
        const before = carFuelRef.current;
        const wanted = { forward: carForward, turn: carTurn, boost: carBoost, brake: carHandbrake, climb: 0 };
        carFuelRef.current = burnFuel('car', before, wanted, dt);
        if (carFuelRef.current <= 0) {
          if (before > 0) sayRef.current('Out of gas.');
          clearAutoDrive();
          ({ forward: engineForward, boost: engineBoost } = dryControls('car', wanted, vehicle.forwardSpeed()));
        }
      }
      if (vehicle) {
        applyCarControls(vehicle, {
          // A flooded engine takes no more input, and the wheel goes with it (backlog
          // item 10's "removes drive control"). The call still happens: it is also what
          // applies aerodynamic drag and zeroes last tick's engine force, and skipping it
          // would leave the car coasting on whatever demand it was last given.
          forward: drowning ? 0 : engineForward,
          turn: drowning ? 0 : carTurn,
          brake: drowning ? false : carHandbrake,
          boost: drowning ? false : engineBoost,
        }, dt);
        if (drowning) {
          // "Damps motion": water is not a road, and a dead car should stop in it rather
          // than glide on. Applied to the chassis body directly because there is no
          // control input left to express it through.
          const damping = driveVelocityDamping(carWaterRef.current.phase);
          vehicle.chassis.linearVelocity.multiplyScalar(damping);
          vehicle.chassis.angularVelocity.multiplyScalar(damping);
        }
      }
      brakingRef.current = drowning ? false : isCarBraking(carHandbrake, carForward, velocityRef.current);
    }

    // Items are picked up by either on-foot form, curled up or not, at the body's own centre:
    // a ball's is a radius off the ground, a standing body's is at its waist.
    if ((onFoot || onBlob) && !insideBusRef.current) {
      const body = onBlob ? blob : person;
      const items = itemsRef.current;
      const centreY = body.position.y + (ball.active ? BALL.radius : CHARACTER.standColliderHeight);
      const reached = itemInReach(items.placed, body.position.x, centreY, body.position.z);
      if (reached >= 0) {
        const [item] = items.placed.splice(reached, 1);
        items.collected.add(item.key);
        const before = staminaRef.current.max;
        staminaRef.current = collectStaminaItem(staminaRef.current);
        callbacksRef.current.onPickup({ max: staminaRef.current.max, grew: staminaRef.current.max > before, key: item.key });
      }
      // The phone, by the same rule: either on-foot form, walking or rolling over it.
      if (control.phonePickupAvailable && phoneInReach(body.position.x, body.position.z, PHONE_PICKUP_POINT.x, PHONE_PICKUP_POINT.z)) {
        control.phonePickupAvailable = false;
        callbacksRef.current.onPhoneFound();
        sayRef.current('A phone. Somebody dropped it here. It still has signal.');
      }
      if (control.gpsPickupAvailable && phoneInReach(body.position.x, body.position.z, GPS_PICKUP_POINT.x, GPS_PICKUP_POINT.z)) {
        control.gpsPickupAvailable = false;
        callbacksRef.current.onGpsFound();
        sayRef.current('A GPS. Press it to choose where it guides you.');
      }
    }
    // Every tick in every mode, so a rest on the bus or in the car refills it as well.
    staminaRef.current = stepStamina(staminaRef.current, ballClimbed, dt);

    /**
     * The car in water, every tick and in every mode: a car pushed in, or left in, sinks
     * exactly like one that was driven in. Deliberately outside the drive branch above,
     * which only runs while someone is at the wheel — and the interesting half of this
     * sequence happens after the player has been thrown out of it.
     */
    {
      const { x: carX, y: carY, z: carZ } = car.position;
      const carYaw = car.rotation.y;
      const dryAt = carDryAtRef.current;
      const stillDry = dryAt !== null && dryAt.x === carX && dryAt.y === carY && dryAt.z === carZ && dryAt.yaw === carYaw
        && dryAt.water === waterIndexRef.current && dryAt.terrain === terrainIndexRef.current;
      const samples = carFootprintSamples(car.position, carYaw, CAR_HALF_WHEELBASE, CAR_HALF_TRACK);
      // Measured against the floorpan, not the road: a car is in the water once the water
      // is deeper than the floor it would come in over, so the shallow rim of a shoreline
      // does not drown a car driving past it.
      const submerged = stillDry ? 0 : countSubmergedSamples(samples, (x, z) => surfaceUnderBody(x, z, carY).waterY === null
        ? null : waterDepthAt(x, z), CAR_FLOOR_HEIGHT);
      if (submerged) carDryAtRef.current = null;
      else if (!stillDry) {
        carDryAtRef.current = {
          x: carX, y: carY, z: carZ, yaw: carYaw, water: waterIndexRef.current, terrain: terrainIndexRef.current,
        };
      }
      const previousPhase = carWaterRef.current.phase;
      carWaterRef.current = stepCarWaterState(carWaterRef.current, submerged, samples.length, dt);
      const water = carWaterRef.current;

      if (previousPhase === 'dry' && water.phase === 'entering') {
        carSinkSurfaceRef.current = waterSurfaceAt(car.position.x, car.position.z) ?? car.position.y;
        carSinkFromRef.current = car.position.y;
      }
      if (shouldEjectOccupant(previousPhase, water.phase) && control.mode === 'car') {
        ejectFromSinkingCarRef.current();
      }
      if (water.phase === 'sinking' || water.phase === 'submerged') {
        // Nobody is driving a sinking car (the ejection above is what guarantees it), so
        // the group is authoritative again and syncCarBodyFromGroup pins the body to it —
        // which is what lets the car be placed straight down rather than fought for by a
        // suspension that has no ground to push against.
        // From where it stood: beside a quay that is over the surface, and it would drop
        // the difference in one tick.
        const sunk = water.sinkDepth / CAR_WATER_FULL_SINK_DEPTH;
        car.position.y = THREE.MathUtils.lerp(carSinkFromRef.current, carSinkSurfaceRef.current - CAR_WATER_FULL_SINK_DEPTH, sunk);
        // Nose first, as a car with its engine over the front axle goes down.
        car.rotation.x = SINKING_CAR_PITCH * (water.sinkDepth / CAR_WATER_FULL_SINK_DEPTH);
      }
    }

    // Moved into the fixed-tick loop (rather than left with the rest of the door/steer
    // visuals below) because doorOpenFraction feeds straight back into this same tick's
    // advanceBusLifecycle call just below: under catch-up, the door has to actually
    // finish opening tick by tick for the door-opening -> alighting transition to land in
    // the right tick instead of one real frame later than the rest of the catch-up.
    if (busModelRef.current) {
      busDoorFractionRef.current = THREE.MathUtils.lerp(
        busDoorFractionRef.current,
        busDoorOpenRef.current ? 1 : 0,
        1 - Math.exp(-dt / BUS_DOOR_TAU),
      );
      // The wheels are pointed straight whenever the bus is not running a route, so a
      // parked one is not left sitting on half a lock from the last corner it took — and
      // the same goes for the suspension, which would otherwise hold the travel it had at
      // the last corner of the last ride for the whole time the bus is parked.
      if (!traveling) {
        busBrakingRef.current = false;
        busSteerRef.current = THREE.MathUtils.lerp(busSteerRef.current, 0, 1 - Math.exp(-dt / BUS_STEER_TAU));
        busWheelTravelRef.current = busWheelTravelRef.current.map((travel) => travel * Math.exp(-dt / 0.3));
      }
      setBusBraking(busModelRef.current, traveling && busBrakingRef.current);
    }

    if (carModelRef.current) {
      // Only the branch above ever puts anyone at the wheel. Riding the bus, walking, or
      // flying the freecam leaves a parked car, and a parked car is not on the brakes
      // however stale brakingRef happens to be.
      const driving = control.mode === 'car' && control.cameraMode !== 'freecam' && !carIsSinking(carWaterRef.current.phase);
      setCarLights(carModelRef.current, {
        nightFactor: nightFactorRef.current,
        braking: driving && brakingRef.current,
        reversing: driving && velocityRef.current < -0.2,
        headlights: carHeadlightsRef.current,
      });
    }

    let lifecycle = busLifecycleRef.current;
    if (
      lifecycle.phase === 'driving'
      && busProfile
      && busProfile.length - busTraveledRef.current <= RIDE_ARRIVAL_EPSILON
      && !waitsAtRouteEnd(driverErrandRef.current, driverDialogueOpenRef.current)
    ) {
      busStopAtRef.current = busProfile.length;
      lifecycle = advanceBusLifecycle(lifecycle, {
        dt: 0,
        speed: busSpeedRef.current,
        doorOpenFraction: 0,
        stopReached: false,
        requestedStop: true,
        busOffscreen: false,
      });
      setHintRef.current('PULLING IN…');
    }

    if (lifecycle.phase === 'departing' && bus) {
      busSpeedRef.current = advanceRideSpeed(busSpeedRef.current, 12, dt, 0);
      bus.position.x += Math.sin(bus.rotation.y) * busSpeedRef.current * dt;
      bus.position.z += Math.cos(bus.rotation.y) * busSpeedRef.current * dt;
    }

    const stopReached = lifecycle.phase === 'braking'
      && busStopAtRef.current !== null
      && (
        busTraveledRef.current >= busStopAtRef.current - 0.05
        || busSpeedRef.current <= 0.02
      );
    if (stopReached) busSpeedRef.current = 0;
    const doorOpenFraction = busDoorFractionRef.current;
    const previousPhase = lifecycle.phase;
    const nextLifecycle = advanceBusLifecycle(lifecycle, {
      dt,
      speed: busSpeedRef.current,
      doorOpenFraction,
      stopReached,
      requestedStop: false,
      // Only ever true through the dev bridge's sendBusAway, for a spec under software
      // WebGL that cannot wait out the drive.
      busOffscreen: debugBusAwayRef.current && lifecycle.phase === 'departing',
      alightSeconds: alightSeconds(alightRouteRef.current),
    });
    busLifecycleRef.current = nextLifecycle;

    if (nextLifecycle.phase !== previousPhase) {
      if (nextLifecycle.phase === 'door-opening') {
        busDoorOpenRef.current = true;
        setHintRef.current('GETTING OFF…');
      } else if (nextLifecycle.phase === 'alighting') {
        alightRef.current();
      } else if (nextLifecycle.phase === 'waiting') {
        insideBusRef.current = false;
        setModeRef.current('foot');
      } else if (nextLifecycle.phase === 'departing') {
        busDoorOpenRef.current = false;
        busSpeedRef.current = 0;
      } else if (nextLifecycle.phase === 'hidden') {
        if (busModelRef.current) setBusShown(busModelRef.current, false);
        if (busBodyRef.current) physicsRef.current?.removeBody(busBodyRef.current);
        busPathRef.current = null;
        busProfileRef.current = null;
        busTraveledRef.current = 0;
        busSpeedRef.current = 0;
        busStopAtRef.current = null;
        busSignalStopsRef.current = [];
        busDoorOpenRef.current = false;
        debugBusAwayRef.current = false;
        // The next ride is a different service; nothing from this one's signs carries over.
        lastBusStreetRef.current = null;
        lastBusDestinationRef.current = null;
      }
    }

    // Including the tick the walk ends on, at progress 1, so the kerb is where the on-foot
    // controller takes the pill from rather than wherever the tick before left it.
    const alightProgress = alightWalkProgress(previousPhase, nextLifecycle);
    if (alightProgress !== null && bus) {
      const local = sampleAlightRoute(alightRouteRef.current, alightProgress);
      const cos = Math.cos(bus.rotation.y);
      const sin = Math.sin(bus.rotation.y);
      person.position.x = bus.position.x + (local.x * cos + local.z * sin) * BUS_SCALE;
      person.position.z = bus.position.z + (-local.x * sin + local.z * cos) * BUS_SCALE;
      // From the saloon floor down to the street actually under the kerb spot, so the
      // on-foot ground snap that takes over has nothing left to close. Down to y=0, as
      // before, was a drop through any deck the bus had stopped on and a pop back up.
      // Stepping down only through the door: lerped over the whole walk, as before, it sank
      // the body into the saloon floor all the way down the aisle.
      const kerbY = groundHeightAt(person.position.x, person.position.z, bus.position.y + BUS_SUSPENSION_STEP_REACH);
      person.position.y = THREE.MathUtils.lerp(bus.position.y + BUS_RIDE_FLOOR_Y, kerbY, alightStepDown(local));
      // Facing the way the walk is going: down the aisle, round to the door, out onto the
      // kerb and along it. Handed to the on-foot controller as it stands on the last tick,
      // facing along the pavement, so the camera behind the player settles outside the bus.
      person.rotation.y = bus.rotation.y + local.heading;
      personHeadingRef.current = bus.rotation.y + local.heading;
      // The gait follows the eased pace, so the legs start and stop with the body, and
      // keeps to the slow indoor stride until the step down through the door.
      motion.speed = alightSpeed(alightRouteRef.current, alightProgress);
      motion.indoors = alightStepDown(local) === 0;
    }
    /**
     * One physics tick, at the end of the simulation tick that set everything up.
     *
     * The bus and the pill are written into their bodies here rather than being driven by
     * them: their pose comes from the route and the walk controller, and the body carries
     * it plus the velocity that pose change implies, so both shove things with the right
     * momentum without the solver ever moving them. The car is the opposite — its body is
     * the authority, and the rendered car is placed from it afterwards.
     */
    const carVehicle = carVehicleRef.current;
    if (physics && carVehicle) {
      // A sinking car is not driven, whatever mode the player was in when this tick
      // started: the ejection above only reaches `onFoot` on the *next* step, and one tick
      // of the solver putting the chassis back on its springs would undo the sink.
      // Only the car mode drives it. Walking, riding, the blob, the horse and the spawned
      // vehicles all leave it parked, and a car left unpinned in any of them was free to
      // drift and wrote its own speed over theirs on the HUD.
      const driving = control.mode === 'car' && control.cameraMode !== 'freecam' && !carIsSinking(carWaterRef.current.phase);
      // Not driving: the car is parked wherever the game last put it, so the body is
      // pinned back to it every tick. This is also what makes a teleport, a spawn or
      // being set down beside the bus reach the physics world with no extra plumbing.
      if (!driving) syncCarBodyFromGroup(carVehicle, car);

      /**
       * Carries a positionally-driven body to where its model now is, giving it the
       * velocity that move implies so it hits things with the right momentum.
       *
       * A move larger than SIMULATION.drivenBodyTeleport is read as a teleport rather than as
       * travel — a spawn, a mode change, the bus appearing for a new ride — and arrives
       * with no velocity at all. Without that, the first tick of a ride would hand a
       * twelve-tonne body a few thousand metres per second and flatten a whole district.
       */
      const busBody = busBodyRef.current;
      // The bus body's colliders are measured from the road, so it takes the bus's
      // ground position rather than the height its suspension has carried it to.
      if (busBody && bus) carryDrivenBody(busBody, bus, previousBusPointRef.current, dt);
      const personBody = personBodyRef.current;
      if (personBody) {
        // Curled up, the pill shoves what it rolls into from a ball's height, not its waist's.
        personBody.colliders[0].offset.y = ball.active ? BALL.radius : CHARACTER.standColliderHeight;
        personBody.userData.mask = vehicleInteractionRef.current ? 0 : CATEGORY_ALL;
        carryDrivenBody(personBody, person, previousPersonPointRef.current, dt);
      }

      const seated = vehicleInteractionRef.current?.state.phase === 'driving';
      // An RV on auto drive goes on with its seat empty and its owner in the back or on top.
      const unmanned = !seated && !!autoDriveRef.current && camperCabinRef.current?.vehicle === activeVehicleRef.current;
      const ridden = control.mode === 'vehicle' && control.cameraMode !== 'freecam' && (seated || unmanned) ? activeVehicleRef.current : null;
      let riddenControls: GtaVehicleControls | null = null;
      if (ridden) {
        if (ridden.wrecked) {
          clearAutoDrive();
        } else if (autoDriveRef.current) {
          // The same keys walk the cabin, so only a driver's hands take over.
          if (seated && hasAutoDriveOverride(input)) {
            clearAutoDrive();
          } else {
            const tickTime = state.clock.elapsedTime - (fixedStepsThisFrame.steps - 1 - fixedStep) * dt;
            const heading = bodyHeading(ridden.body);
            const speed = ridden.gear && GTA_VEHICLES[ridden.kind].handling === 'car'
              ? ridden.gear.forwardSpeed()
              : ridden.body.linearVelocity.x * Math.sin(heading) + ridden.body.linearVelocity.z * Math.cos(heading);
            const result = stepAutoDrive(autoDriveRef.current, {
              x: ridden.body.position.x,
              y: ridden.body.position.y,
              z: ridden.body.position.z,
              heading,
              speed,
              vy: ridden.body.linearVelocity.y,
              ...senseForAutoDrive(physics, autoDriveRef.current, {
                x: ridden.body.position.x, y: ridden.body.position.y + 0.5, z: ridden.body.position.z,
                heading, noseOffset: 3, halfWidth: 1,
              }, speed, ridden.body),
            }, tickTime);
            riddenControls = result.controls;
            if (result.lost) {
              onAutoDriveLost(ridden.body.position.x, ridden.body.position.z, heading);
            } else if (result.arrived) {
              if (autoDriveRef.current.kind === 'ground') {
                clearAutoDrive();
                sayRef.current('Arrived.');
              } else if (!autoDriveArrivedRef.current) {
                autoDriveArrivedRef.current = true;
                sayRef.current('Over destination.');
              }
            }
          }
        }
        if (!riddenControls && seated) riddenControls = gtaControls(input, ridden.kind);
        if (riddenControls && !ridden.wrecked && !ridden.boat?.model.oars) {
          const before = ridden.fuel;
          ridden.fuel = burnFuel(ridden.kind, before, riddenControls, dt);
          if (ridden.fuel <= 0) {
            if (before > 0) sayRef.current('Out of gas.');
            clearAutoDrive();
            riddenControls = dryControls(ridden.kind, riddenControls, ridden.gear?.forwardSpeed() ?? 0);
          }
        }
      }
      // Down a tunnel the road is dry, for all that it rains over it.
      const roadGrip = undergroundRef.current ? 1 : wetRoadGrip(weatherRef.current.wet);
      carVehicle.setRoadGrip(roadGrip);
      boatWorldRef.current.now = (simTicksRef.current - fixedStepsThisFrame.steps + fixedStep + 1) * dt;
      for (const vehicle of allGtaVehicles()) {
        vehicle.gear?.setRoadGrip(roadGrip);
        stepGtaVehicle(vehicle, vehicle === ridden ? riddenControls : null, -physics.gravity.y, dt, boatWorldRef.current);
      }

      // The cars near the player, where the timetable has them at this tick: a body carried
      // once a frame moved a frame's distance in one tick, and hit what it met that much
      // harder.
      const trainBodies = trainBodiesRef.current;
      const trainLayer = trainsRef.current;
      if (trainBodies && trainLayer) {
        const tickTime = state.clock.elapsedTime - (fixedStepsThisFrame.steps - 1 - fixedStep) * dt;
        const around = playerBody(control.mode, bus).position;
        trainBodies.update(trainLayer.placeNear(tickTime, around.x, around.z, TRAIN_BODY_REACH), around, dt);
      }

      // The fight, before the step: a prop shot loose this tick falls in this tick's step.
      const combat = combatRef.current;
      if (combat) {
        for (const hit of control.incomingHits) {
          if (hit.vehicle) {
            // Theirs to aim at was the vehicle as they saw it: the one being driven, or the
            // one left standing since.
            const target = (control.mode === 'vehicle' ? activeVehicleRef.current : null) ?? lastDrivenRef.current;
            if (target && combat.damageVehicle(target, hit.damage)) sayRef.current(`${hit.name} wrecked your ride.`);
            continue;
          }
          combat.receive(hit.damage);
          sayRef.current(
            hit.weapon === 'wreck' ? `${hit.name}'s ride is wrecked.`
              : hit.weapon === 'crash' ? `Thrown about in ${hit.name}'s crash.`
                : `${hit.name} hit you.`,
          );
        }
        control.incomingHits.length = 0;
        const aboard = camperCabinRef.current;
        const onDeck = !!aboard && !vehicleInteractionRef.current && aboard.occupant.onRoof && aboard.occupant.phase === 'walking';
        const deckYaw = onDeck ? wrapAngle(bodyHeading(aboard.vehicle.body) + aboard.occupant.heading) : 0;
        const standing = onDeck || (onFoot && !insideBusRef.current && !vehicleInteractionRef.current && !aboard);
        const mounted = control.mode === 'horse' && horseStateRef.current.mode === 'mounted';
        const riderAims = mounted && control.cameraMode !== 'freecam';
        // Firing holds the view where it is aimed, as dragging it does.
        if (riderAims && combat.weapon.drawn && (control.trigger || input.attack)) lookRef.current.idle = 0;
        const result = combat.tick({
          now: (simTicksRef.current - fixedStepsThisFrame.steps + fixedStep + 1) * dt,
          dt,
          position: standing ? person.position : playerBody(control.mode, bus).position,
          // A rider aims where the view looks, whichever way the horse is going.
          aimYaw: mounted ? wrapAngle(horseStateRef.current.heading + lookRef.current.yaw) : onDeck ? deckYaw : personHeadingRef.current,
          mounted,
          viewYaw: wrapAngle((mounted ? horseStateRef.current.heading : onDeck ? deckYaw : personHeadingRef.current) + lookRef.current.yaw),
          aimPitch: aimPitchFromLook(lookRef.current.pitchDeg),
          // On the roof it is the RV that shots must not stop at.
          walkerBody: onDeck ? aboard.vehicle.body : personBody,
          onFoot: standing || mounted,
          armed: riderAims
            || onDeck || (standing && walkerCanFight(control.cameraMode, ball.active, personSwimRef.current.swimming, motion.climbing, approaching || scriptHolds)),
          trigger: control.trigger || input.attack,
          enemiesOn: control.enemies,
          night: nightFactorRef.current,
          stamina: staminaRef.current.current,
          grounded: motion.grounded,
          random: Math.random,
        });
        if (standing) {
          if (result.staminaDrain > 0) {
            staminaRef.current = {
              ...staminaRef.current,
              current: Math.max(0, staminaRef.current.current - result.staminaDrain),
            };
          }
          if (result.shoveX !== 0 || result.shoveZ !== 0) {
            person.position.x += result.shoveX * 0.12;
            person.position.z += result.shoveZ * 0.12;
            personBody?.position.set(person.position.x, person.position.y, person.position.z);
          }
        }
        if (result.downed) sayRef.current('Knocked flat. They scatter, for now.');
        for (const sound of result.sounds) {
          callbacksRef.current.onCombatSound(sound);
          if (LOUD_SOUNDS.has(sound)) {
            const { x, z } = playerBody(control.mode, bus).position;
            startleRef.current = { x, z, left: HORSE_STARTLE_SECONDS };
          }
        }
        for (const stack of result.picked) sayRef.current(`${ITEMS[stack.item].label}, ${stack.count}`);
        if (result.noRoom) sayRef.current('No room to carry it.');
      }

      speedTest.begin('physics');
      physics.step(dt);
      speedTest.end('physics');
      applyCollisionsRef.current((simTicksRef.current - fixedStepsThisFrame.steps + fixedStep + 1) * dt);

      for (const vehicle of allGtaVehicles()) syncGtaVehicle(vehicle, dt);
      const boat = control.mode === 'vehicle' ? activeVehicleRef.current : null;
      if (boat?.boat && !boat.boat.beached) {
        const { body, boat: { model, level } } = boat;
        const heading = bodyHeading(body);
        const stern = model.length * 0.42;
        boatWakeRef.current?.lay(
          body.position.x - Math.sin(heading) * stern, level, body.position.z - Math.cos(heading) * stern,
          heading, body.linearVelocity.length(), model.beam, boatWorldRef.current.now,
        );
      }
      const tireTracks = tireTracksRef.current;
      const trackGround = trackGroundRef.current;
      if (tireTracks && trackGround) {
        const tickTime = (simTicksRef.current - fixedStepsThisFrame.steps + fixedStep + 1) * dt;
        for (const { gear } of allGtaVehicles()) if (gear) tireTracks.lay(gear, trackGround, tickTime);
        if (driving) tireTracks.lay(carVehicle, trackGround, tickTime);
        const spray = wheelSprayRef.current;
        const { wet } = weatherRef.current;
        if (spray && wet > 0 && !undergroundRef.current) {
          // Off a paved road alone: a field drinks it.
          const wetAt = (x: number, z: number, y: number) => {
            const softness = trackGround.softnessAt(x, z, y);
            return softness === null ? 0 : wet * (1 - softness);
          };
          for (const { gear } of allGtaVehicles()) if (gear) spray.lay(gear, wetAt, tickTime);
          if (driving) spray.lay(carVehicle, wetAt, tickTime);
          if (bus && busSpeedRef.current > 0) {
            const sin = Math.sin(bus.rotation.y);
            const cos = Math.cos(bus.rotation.y);
            const velocity = { x: sin * busSpeedRef.current, z: cos * busSpeedRef.current };
            for (const wheel of BUS_REAR_WHEELS) {
              const at = _busWheel.set(
                bus.position.x + wheel.x * cos + wheel.z * sin, bus.position.y, bus.position.z - wheel.x * sin + wheel.z * cos,
              );
              spray.layWheel(wheel, at, velocity, wetAt, tickTime);
            }
          }
        }
      }
      crtTelevisionRef.current?.sync();
      if (control.mode === 'vehicle' && activeVehicleRef.current) velocityRef.current = gtaVehicleSpeed(activeVehicleRef.current);

      const carModel = carModelRef.current;
      if (carModel) {
        if (driving) {
          syncCarPose(carModel, carVehicle);
          // The rest of the game still asks the car where it is pointing and how fast it
          // is going through these two; they are now readouts of the simulation rather
          // than the state the simulation is kept in.
          headingRef.current = car.rotation.y;
          velocityRef.current = carVehicle.forwardSpeed();
        }
        // Whether or not anyone is driving it, a parked car still stands on its springs.
        syncCarWheels(carModel, carVehicle);
      }
    }
    const interaction = vehicleInteractionRef.current;
    if (interaction) {
      const { vehicle, state: transition } = interaction;
      interaction.previousPosition.copy(transition.localPosition);
      interaction.previousRotation.copy(transition.localRotation);
      stepVehicleInteraction(transition, dt);
      if (transition.seat.door) vehicle.doorTargets.set(transition.seat.door.node, transition.doorTarget);
      const attached = occupantWorldPose(vehicle.body, transition.localPosition, transition.localRotation);
      person.position.copy(attached.position); person.quaternion.copy(attached.quaternion);
      person.visible = true;
      if (transition.phase === 'finished') finishVehicleExitRef.current();
      else setHintRef.current(transition.phase === 'driving' ? (performance.now() < exitBlockedUntilRef.current ? exitBlockedReasonRef.current : null) : transition.phase === 'exiting' || transition.phase === 'closingOutside' ? 'GETTING OUT…' : 'GETTING IN…');
    }
    // On foot in a camper's cabin, after the physics step for the same reason the seat
    // interaction is: the walker is placed from where the body ended this tick, so a
    // camper shunted or settling on its springs carries them with it.
    const cabin = camperCabinRef.current;
    if (cabin?.vehicle.camper) {
      const { vehicle, occupant } = cabin;
      const camper = cabin.vehicle.camper;
      if (vehicleInteractionRef.current) {
        // In, or on the way into or out of, the driver's seat: cut away while sitting down and
        // getting up, so both are seen; whole to drive.
        const driving = vehicleInteractionRef.current.state.phase === 'driving';
        setCamperCutaway(camper, !driving);
        camper.television.group.visible = !driving;
      } else {
        cabin.previousPosition.copy(occupant.position);
        cabinRotation(occupant, cabin.previousRotation);
        if (occupant.phase === 'walking' && control.cameraMode !== 'freecam') {
          // Steered in the camper's frame, as the rider is in the bus's: 0 faces its nose.
          const move = steerWalker(
            occupant.heading, lookRef.current, input.brake ? 0 : input.forward, input.brake ? 0 : input.turn,
            MOVEMENT.personTurnRate, dt,
          );
          const pace = (input.boost ? MOVEMENT.cabinBriskSpeed : MOVEMENT.cabinWalkSpeed) * move.magnitude;
          walkCabin(occupant, move.heading, move.moveHeading, pace * dt, dt);
          motion.backward = move.magnitude > 0 && move.moveHeading !== move.heading;
          motion.turn = move.magnitude === 0 ? Math.sign(input.turn) : 0;
        } else {
          stepCabinScript(occupant, dt);
        }
        motion.speed = occupant.speed;
        motion.running = false;
        motion.climbing = onLadder(occupant);
        // The slow indoor stride on the cabin floor, under its roof; the ordinary one out on
        // the road and up on top.
        const cutaway = seenCutAway(occupant);
        motion.indoors = cutaway || (occupant.phase === 'steppingIn' && occupant.position.y > -0.05);
        setCamperCutaway(camper, cutaway);
        camper.television.group.visible = true;
        if (occupant.phase === 'walking' && !televisionRef.current) watchTelevision(vehicle);
        camper.entryDoor.target = occupant.doorTarget;
        camper.hatch.target = occupant.hatchTarget;
        // Walked away from: what was open is put away.
        if (cabinStationRef.current && (occupant.phase !== 'walking' || cabinAction(occupant) !== cabinStationRef.current)) openCabinStation(null);
        const attached = occupantWorldPose(vehicle.body, occupant.position, cabinRotation(occupant, _cabinRotation));
        person.position.copy(attached.position); person.quaternion.copy(attached.quaternion);
        person.visible = true;
        if (occupant.phase === 'outside') finishCabinExitRef.current();
      }
    }
    carrySeatedPersonRef.current(motion);
    // The horses with nobody on them go where they like (horseRoam.ts), the player's own too.
    const herd = herdRef.current;
    if (herd) {
      const player = playerBody(control.mode, bus).position;
      const driven = control.mode === 'car' || control.mode === 'vehicle' || control.mode === 'bus' ? Math.abs(velocityRef.current) : 0;
      const startle = startleRef.current;
      if (startle && (startle.left -= dt) <= 0) startleRef.current = null;
      const herdTick: HerdTick = {
        x: player.x, z: player.z,
        person: control.mode === 'foot' && !insideBusRef.current ? person.position : null,
        other: horseReadyRef.current ? horseStateRef.current : null,
        groundAt: (point, y) => groundHeightAt(point.x, point.z, y + 0.3),
        canStandAt: horseCanStandAt,
        slide: slideHorse,
        threatTo: (hs) => {
          if (startle && Math.hypot(startle.x - hs.x, startle.z - hs.z) < HORSE_SHIES.shot) return startle;
          return driven > HORSE_SHIES.speed
            && Math.hypot(player.x - hs.x, player.z - hs.z) < HORSE_SHIES.distance + driven * HORSE_SHIES.perSpeed ? player : null;
        },
      };
      herd.tick(dt, herdTick);
      const loose = horseStateRef.current;
      if (horseReadyRef.current && loose.mode === 'idle' && !onHorse && !approachRef.current && !riderRef.current.squaring
        && Math.hypot(loose.x - player.x, loose.z - player.z) < HORSE_ANIMATE_DISTANCE) {
        const want = stepRoam(horseSelfRef.current.roam, loose, dt, {
          open: (x, z) => herd.open(x, z), person: herdTick.person, threat: herdTick.threatTo(loose),
        });
        if (want.gait !== 'stand' || loose.speed > 0 || loose.vy !== null) {
          const hs = stepHorse(loose, want, dt, (point) => herdTick.groundAt(point, loose.y),
            (point) => horseCanStandAt(point, loose.y), (point) => slideHorse(point, loose.y));
          horseStateRef.current = hs;
          horse.position.set(hs.x, hs.y, hs.z);
          horse.rotation.y = hs.heading;
        }
      }
    }
    // The horse's own legs, ridden or not: left to itself it grazes and looks about.
    const horseModel = horseModelRef.current;
    if (horseModel && horse.parent && (onHorse
      || horse.position.distanceToSquared(state.camera.position) < HORSE_ANIMATE_DISTANCE ** 2)) {
      const hs = horseStateRef.current;
      const ground = horseSlopeRef.current;
      if (ground.x !== hs.x || ground.z !== hs.z || ground.y !== hs.y || ground.heading !== hs.heading) {
        const fresh = Number.isNaN(ground.x);
        const turning = fresh || dt <= 0 ? 0 : wrapAngle(hs.heading - ground.heading) / dt;
        const heightAt = (along: number) => {
          const x = hs.x + Math.sin(hs.heading) * along;
          const z = hs.z + Math.cos(hs.heading) * along;
          return physics ? physics.groundHeightAt(x, z, hs.y + 0.5) : terrainHeightAtXZIndexed(x, z, terrainIndexRef.current);
        };
        const fall = THREE.MathUtils.clamp(
          Math.atan2(heightAt(-HORSE_SLOPE_REACH) - heightAt(HORSE_SLOPE_REACH), HORSE_SLOPE_REACH * 2),
          -HORSE_MAX_SLOPE, HORSE_MAX_SLOPE,
        );
        const moved = Math.hypot(hs.x - ground.x, hs.z - ground.z);
        // Eased while it is ridden over a kerb; taken as found where it is put down.
        ground.slope = fresh || moved > 1 ? fall : THREE.MathUtils.lerp(ground.slope, fall, 1 - Math.exp(-dt / 0.15));
        ground.x = hs.x; ground.y = hs.y; ground.z = hs.z; ground.heading = hs.heading;
        horseTurningRef.current = Math.abs(turning) < 4 ? turning : 0;
      } else horseTurningRef.current = 0;
      if (hs.vy !== null) ground.slope = THREE.MathUtils.lerp(ground.slope, 0, 1 - Math.exp(-dt / 0.1));
      horseModel.update(dt, {
        speed: onHorse && control.cameraMode === 'freecam' ? 0 : hs.speed, vy: hs.vy,
        turning: horseTurningRef.current, ridden: hs.mode !== 'idle',
        watch: hs.mode === 'idle' && control.mode === 'foot' && hs.speed === 0 ? watchOf(hs, person.position) : null,
      }, idleClock(state.clock.elapsedTime, horseSelfRef.current.seed), ground.slope);
    }
    {
      const rider = riderRef.current;
      const up = control.mode === 'horse' && horseStateRef.current.mode === 'mounted' && !!combatRef.current?.weapon.drawn;
      rider.aiming = THREE.MathUtils.lerp(rider.aiming, up ? 1 : 0, 1 - Math.exp(-dt / RIDER_AIM_TAU));
      if (control.mode === 'horse') rider.weight = 1;
      else if (!rider.squaring) rider.weight = Math.max(0, rider.weight - dt / LANDED_SECONDS);
    }
    // Vehicle clips own the mixer until detachment; walking must not restart them.
    const boxman = boxmanRef.current;
    if (boxman && person.visible) {
      // Vehicle clips own the mixer while the interaction runs (gtaVehicleInteraction.ts),
      // at their authored pace, which its phases are timed by. They go through the
      // animator as scripted clips so that whatever follows starts fresh rather than
      // finishing a transition begun before the vehicle.
      const vehicleClip = vehicleInteractionRef.current?.state.clip;
      if (vehicleClip) motion.scripted = vehicleClip;
      const pose = stepBoxmanAnimator(boxmanAnimatorRef.current, motion, dt);
      boxman.play(pose.clip, vehicleClip ? 1 : pose.timeScale);
      boxman.update(dt);
    }
    recordTick(histories.car, car);
    recordTick(histories.bus, bus);
    recordTick(histories.person, person);
    recordTick(histories.blob, blob);
    recordTick(histories.horse, horse);
    for (const vehicle of allGtaVehicles()) recordTick(vehicleHistory(vehicle), vehicle.group);
    recordTick(histories.crtTelevision, crtTelevisionRef.current?.group ?? null);
    } // end fixed-tick loop
    speedTest.end('ticks');
    // Drawn the leftover fraction of a tick past the previous one, so a display faster than
    // the simulation sees every frame move rather than every other. Before the camera, which
    // frames whatever is drawn.
    const tickFraction = fixedStepsThisFrame.accumulator / SIMULATION.fixedDt;
    presentInterpolated(histories.car, car, tickFraction);
    presentInterpolated(histories.bus, bus, tickFraction);
    presentInterpolated(histories.person, person, tickFraction);
    presentInterpolated(histories.blob, blob, tickFraction);
    presentInterpolated(histories.horse, horse, tickFraction);
    herdRef.current?.draw(Math.min(rawDelta, 0.1), state.clock.elapsedTime, tickFraction, state.camera.position, control.mode === 'foot' ? person.position : null);
    for (const vehicle of allGtaVehicles()) presentInterpolated(vehicleHistory(vehicle), vehicle.group, tickFraction);
    presentInterpolated(histories.crtTelevision, crtTelevisionRef.current?.group ?? null, tickFraction);

    const presentedInteraction = vehicleInteractionRef.current;
    if (presentedInteraction) {
      const attached = occupantWorldPose(presentedInteraction.vehicle.group,
        presentedInteraction.previousPosition.clone().lerp(presentedInteraction.state.localPosition, tickFraction),
        presentedInteraction.previousRotation.clone().slerp(presentedInteraction.state.localRotation, tickFraction));
      person.position.copy(attached.position); person.quaternion.copy(attached.quaternion);
    }
    const presentedCabin = camperCabinRef.current;
    if (presentedCabin && !presentedInteraction) {
      const attached = occupantWorldPose(presentedCabin.vehicle.group,
        presentedCabin.previousPosition.clone().lerp(presentedCabin.occupant.position, tickFraction),
        presentedCabin.previousRotation.clone().slerp(cabinRotation(presentedCabin.occupant, _cabinRotation), tickFraction));
      person.position.copy(attached.position); person.quaternion.copy(attached.quaternion);
    }

    // The rider, bent to the horse as it is drawn this frame rather than as the last tick
    // left it: on a horse between two ticks he would otherwise sink into it and lift off it.
    const rider = riderRef.current;
    const riderBody = boxmanRef.current;
    combatRef.current?.models.hold(null);
    if (rider.weight > 0 && riderBody) {
      const hs = horseStateRef.current;
      const saddle = horseModelRef.current;
      if (control.mode === 'horse' && saddle) {
        const progress = horseMoveProgress(hs);
        // Getting off starts once the horse has pulled up; until then it is still a ride.
        const moving = hs.mode === 'mounting' || (hs.mode === 'dismounting' && hs.moving > 0);
        const weapon = combatRef.current?.weapon;
        const swung = weapon?.drawn === 'crowbar'
          ? Math.min(1, (simTicksRef.current * SIMULATION.fixedDt - weapon.lastAttackAt) / SWING_SECONDS) : null;
        const aimPitch = aimPitchFromLook(lookRef.current.pitchDeg);
        const seat = saddle.seat(seatScratchRef.current);
        let pose: RiderPose;
        if (moving) {
          pose = hs.mode === 'mounting' ? mountingPose(progress) : dismountingPose(progress);
          if (hs.side < 0) pose = mirrorPose(pose);
          const up = hs.mode === 'mounting' ? progress : 1 - progress;
          pose = carryPose(pose, seat, easeVehicleMove(up));
          const drop = rider.step * (1 - easeVehicleMove(up * 2));
          for (const point of [pose.hips, pose.handL, pose.handR, pose.footL, pose.footR]) point.y += drop;
        } else {
          pose = carryPose(ridingPose({
            speed: hs.speed, phase: saddle.motion.phase, turning: saddle.motion.turning, aiming: rider.aiming,
            aimYaw: lookRef.current.yaw, aimPitch, swing: swung,
            aloft: saddle.motion.aloft, rising: saddle.motion.rising,
          }), seat, 1);
        }
        // Upright on a hill, not square to it.
        pose.lean -= horseSlopeRef.current.slope * (moving ? 0 : 0.8);
        saddle.frame.updateWorldMatrix(true, false);
        saddle.frame.matrixWorld.decompose(person.position, person.quaternion, _riderScale);
        riderBody.ride(pose, rider.weight);
        if (rider.aiming > 0.02) combatRef.current?.models.hold(pose.handR, lookRef.current.yaw, swung === null ? aimPitch : 0);
      } else riderBody.ride(STANDING, rider.weight);
    }

    // The enter-the-car prompt. Proximity is re-tested every frame but setHint only
    // calls back on a change, so this costs one hypot and a comparison per frame.
    // The door and the pill's fade run regardless of mode: both are still animating
    // for a second or so after the transition that started them.
    const busModel = busModelRef.current;
    if (busModel) {
      // The lerps that drive these values now run inside the fixed-tick loop above
      // (see there for why); this just applies whatever they last settled on.
      setBusDoorOpen(busModel, busDoorFractionRef.current);
      // Lit from the moment getting off is asked for (GET OFF, B, the driver's yes, or the
      // end of the line) until the rider is off: read off the phase, so nothing has to
      // remember to put it out.
      setBusStopRequested(busModel, isStopRequestedPhase(busLifecycleRef.current.phase));
      setBusSteer(busModel, busSteerRef.current);
      setBusWheelRoll(busModel, busWheelRollRef.current);
      setBusWheelTravel(busModel, busWheelTravelRef.current);
    }

    /**
     * The physics world's own per-frame work, outside the fixed tick: which props have
     * bodies (a function of where the player is, not of how many ticks have passed),
     * where the disturbed ones have got to, and the debug overlay.
     */
    const physicsWorld = physicsRef.current;
    const propLayer = propLayerRef.current;
    if (physicsWorld && propLayer) {
      const currentProps = world.getProps();
      // A rebuilt world returns a new array; the props the layer is holding refer to
      // instanced meshes that no longer exist, so the whole set is adopted afresh.
      if (currentProps !== adoptedPropsRef.current) {
        adoptedPropsRef.current = currentProps;
        propLayer.setProps(currentProps);
        sys('game', () => `physics props: ${currentProps.length} adopted from the new street layer, ${propLayer.dislodgedCount()} knocked over so far`);
      }
      const focus = playerBody(control.mode, bus).position;
      propLayer.update(focus);
      propLayer.sync(simTicksRef.current * SIMULATION.fixedDt);
      buildingLayerRef.current?.update(focus);
      // Reused rather than rebuilt per frame — the overlay is usually off, and this ran
      // before update could bail on that.
      debugVehicles.length = 0;
      if (carVehicleRef.current && carSpawnedRef.current) debugVehicles.push(carVehicleRef.current);
      // Asked every frame, as the other dev-only surfaces are on every render: dev mode is
      // switched from the HUD without the render options changing, and a wireframe left
      // on when it went off would draw on with its only switch hidden.
      physicsDebugRef.current?.setVisible(control.renderOptions.physicsWireframe && isDevModeEnabled());
      physicsDebugRef.current?.update(physicsWorld, debugVehicles, focus, SIMULATION.debugRadius);
    }
    // Library spawns animate on the real per-frame delta, not the fixed tick: they carry
    // whatever clips their GLB shipped with and nothing simulates against them, so there is
    // no determinism to protect — the same reason the bus door and the pill's fade sit out
    // here rather than inside the fixed loop.
    for (const spawned of spawnedModelsRef.current) spawned.update(dt);

    if (person.visible && personFadeRef.current < 1) {
      personFadeRef.current = Math.min(1, personFadeRef.current + dt / PERSON_FADE.fadeSeconds);
      const opacity = personFadeRef.current * PERSON_OPACITY;
      for (const material of personMaterialsRef.current) material.opacity = opacity;
      // The boxman is solid once it is all there: only the fade itself is see-through, and
      // a skinned body left transparent sorts against itself.
      const fading = personFadeRef.current < 1;
      for (const material of boxmanRef.current?.materials ?? []) {
        material.opacity = personFadeRef.current;
        if (material.transparent !== fading) {
          material.transparent = fading;
          material.needsUpdate = true;
        }
      }
      // A transparent caster still writes a fully opaque silhouette into the shadow map,
      // so a pill at opacity 0 laid a solid black capsule on the pavement with nothing
      // standing over it. It starts casting once it is actually there to be seen.
      const casts = personFadeRef.current >= PERSON_FADE.shadowFade;
      if (casts !== personCastsShadowRef.current) {
        personCastsShadowRef.current = casts;
        shadowNeedsUpdateRef.current = true;
      }
      person.traverse((object) => {
        if (object instanceof THREE.Mesh) object.castShadow = casts;
      });
    }

    // The body shrinking into its ball and the ball growing out of the same spot, and the
    // ball's spin. The morph is a pure function of the time since the change, on this same
    // clock (ballMorphScale); the spin is how far the simulation has rolled it.
    {
      const ball = ballRef.current;
      const grown = ballMorphScale(ball.active, state.clock.elapsedTime - ball.changedAt);
      const shrunk = 1 - grown;
      const roll = ballRollAngle(ball.rolled);
      // Squatter than it is narrow on the way down, so it reads as curling up rather than
      // as shrinking away.
      const across = Math.sqrt(shrunk);
      const figure = personFigureRef.current;
      if (figure) {
        figure.scale.set(across, shrunk, across);
        figure.visible = shrunk > 0;
      }
      const blobFigure = blobModelRef.current?.group;
      if (blobFigure) {
        blobFigure.scale.set(across, shrunk, across);
        blobFigure.visible = shrunk > 0;
      }
      personBallRef.current?.setScale(grown);
      personBallRef.current?.setRoll(roll);
      blobBallRef.current?.setScale(grown);
      blobBallRef.current?.setRoll(roll);
      // The shadow map is baked, and a silhouette changing shape in place moves nothing that
      // would otherwise ask for a new one.
      if (grown > 0 && grown < 1) shadowNeedsUpdateRef.current = true;
    }

    // Before the hint reads the hold: a camera picked on the HUD (WAKE UP is one),
    // or put on chase by the ride ending, ends it without a press — see settleOpeningHold.
    openingHoldRef.current = settleOpeningHold(openingHoldRef.current, control.cameraMode);
    const holding = openingHoldRef.current === 'holding';
    if (holding !== announcedHoldRef.current) {
      announcedHoldRef.current = holding;
      callbacksRef.current.onOpeningHold(holding);
    }
    const currentPhase = busLifecycleRef.current.phase;
    if (currentPhase !== loggedBusPhaseRef.current) {
      const previous = loggedBusPhaseRef.current;
      loggedBusPhaseRef.current = currentPhase;
      if (previous !== null) sys('game', () => `bus ride: ${previous} -> ${currentPhase}`);
    }
    const currentlyOnFoot = control.mode === 'foot' && !control.seat;
    // The talk prompt, re-tested every frame and pushed only on a change, like the camp's
    // listener below. The conversation ends with the drive it belongs to: once the bus is
    // pulling in, by B or at the end of its route, there is no question left to answer.
    driverInReachRef.current = canTalkToDriver(
      control.mode, currentPhase, insideBusRef.current, control.cameraMode, riderLocalOffsetRef.current,
    );
    busDoorInReachRef.current = !!bus && driverErrandRef.current !== 'due' && canGetOffAtDoor(
      control.mode, currentPhase, insideBusRef.current, openingHoldRef.current, control.cameraMode,
      riderLocalOffsetRef.current,
    );
    if (driverDialogueOpenRef.current && (control.mode !== 'bus' || currentPhase !== 'driving')) {
      setDriverDialogueRef.current(false);
    }
    // The trains run off the same clock the world animates by, so where one is depends on
    // nothing else; their stations are the map's (the same list is ignored). Ahead of the
    // prompts, which offer the train standing here, and of the camera, which follows the
    // ridden one: a frame behind, it trailed the train it was on.
    const trains = trainsRef.current;
    let riddenCars: TrainCarPlacement[] = [];
    if (trains) {
      trains.setLabels(labelsRef.current);
      const around = playerBody(control.mode, bus).position;
      trains.update(
        state.clock.elapsedTime,
        world,
        (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndexRef.current),
        { x: around.x, z: around.z, radius: Math.min(TRAIN_REACH, fogOpaqueDepth(scene.fog) * CORNER_REACH) },
      );
      if (control.mode === 'train') {
        riddenCars = trains.riddenCars();
        const last = riddenCars[riddenCars.length - 1];
        if (last) {
          trainSeat.position.set(last.x, last.y + TRAIN_SEAT_LIFT, last.z);
          trainSeat.rotation.set(0, last.yaw, 0);
        } else {
          // Off the end of the track built round the player: set down where it was.
          alightTrainRef.current(true);
        }
      }
    }
    // The places round the player, on the same clock: their doors slide and their tubes
    // flicker by it (placeState.ts).
    animationClockRef.current = state.clock.elapsedTime;
    const places = placesRef.current;
    if (places) {
      const around = playerBody(control.mode, bus).position;
      places.update({
        places: currentDataRef.current?.places,
        t: state.clock.elapsedTime,
        player: { x: around.x, y: around.y, z: around.z },
        groundAt: (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndexRef.current),
        terrain: terrainIndexRef.current,
      });
    }
    // What the ENTER button floats over this frame, if anything — set below alongside the
    // matching E prompt, so the button and the prompt can never disagree.
    let enterTarget: { object: THREE.Object3D; label: string; lift: number } | null = null;
    if (driverErrandRef.current !== 'due' || openingHoldRef.current === 'holding' || openingSeatRef.current.phase !== 'none') {
      driverHintFromRef.current = null;
    } else driverHintFromRef.current ??= state.clock.elapsedTime;
    if (currentPhase === 'driving') {
      // Nothing while sat in the opening's seat: there is nothing to do there but wait for
      // the rider to get up by themselves (OPENING_AUTO_GET_UP_SECONDS).
      setHintRef.current(openingSeatRef.current.phase !== 'none' ? null : drivingHint(
        openingHoldRef.current, driverInReachRef.current && !driverDialogueOpenRef.current, busDoorInReachRef.current,
        driverErrandRef.current === 'due',
        driverDialogueOpenRef.current || state.clock.elapsedTime - (driverHintFromRef.current ?? Infinity) < DRIVER_FIRST_HINT_DELAY,
      ));
    } else if (currentPhase === 'braking') {
      setHintRef.current('PULLING IN…');
    } else if (currentPhase === 'door-opening' || currentPhase === 'alighting') {
      setHintRef.current('GETTING OFF…');
    } else if (control.mode === 'car' && carWaterRef.current.phase !== 'dry') {
      // The one warning the player gets. Ahead of the mode prompts below because there is
      // nothing else worth saying while the footwell is filling up.
      setHintRef.current(driveControlEnabled(carWaterRef.current.phase) ? 'WATER — BACK OUT' : 'ENGINE DEAD');
    } else if (currentlyOnFoot && personSwimRef.current.swimming) {
      // A boat within reach is as good as the shore, and E climbs aboard.
      const within = nearestGtaVehicleInReach(allGtaVehicles(), person.position)?.vehicle;
      const enterLabel = within?.boat ? `ENTER ${gtaVehicleDisplayLabel(within).toUpperCase()}` : null;
      setHintRef.current(enterLabel ? `E · ${enterLabel}` : 'SWIM FOR SHORE');
      if (within && enterLabel) enterTarget = { object: within.group, label: enterLabel, lift: GTA_VEHICLE_LAYOUT.boat.buttonLift };
    } else if (camperCabinRef.current && !vehicleInteractionRef.current) {
      // In a camper's cabin E is the door or the wheel, whichever the walker is at.
      const occupant = camperCabinRef.current.occupant;
      if (occupant.phase !== 'walking') {
        setHintRef.current(occupant.phase === 'steppingIn' ? 'GETTING IN…' : occupant.phase === 'climbing' ? null : 'GETTING OUT…');
      } else if (performance.now() < exitBlockedUntilRef.current) {
        setHintRef.current(exitBlockedReasonRef.current);
      } else {
        const action = cabinStationRef.current ? null : cabinAction(occupant);
        setHintRef.current(action === 'television' ? `E · TURN THE TV ${televisionOnRef.current ? 'OFF' : 'ON'}` : action ? CABIN_HINTS[action] : null);
      }
    } else if (vehicleInteractionRef.current) {
      const phase = vehicleInteractionRef.current.state.phase;
      if (phase !== 'driving') setHintRef.current(phase === 'exiting' || phase === 'closingOutside' ? 'GETTING OUT…' : 'GETTING IN…');
    } else if (control.mode === 'horse') {
      const ride = horseStateRef.current.mode;
      setHintRef.current(ride === 'mounting' ? 'GETTING ON…' : ride === 'dismounting' ? 'GETTING OFF…' : 'E · DISMOUNT');
    } else if (control.mode === 'train') {
      const stop = riddenCars[0]?.atStop;
      setHintRef.current(stop ? `E · GET OFF AT ${stop.toUpperCase()}` : 'RIDING THE TRAIN');
    } else if (control.seat) {
      setHintRef.current('E · GET OUT');
      enterTarget = { object: person, label: 'EXIT', lift: ENTER_BUTTON_LIFT.car };
    } else if (currentlyOnFoot) {
      // Who, if anyone, is close enough to talk to. Recomputed every frame but only
      // pushed to the HUD on a change, the same way the enter-the-car prompt is.
      const camp = campRef.current;
      const listener = camp
        ? nearestListener(
          campSeatsRef.current,
          camp.group.position.x,
          camp.group.position.z,
          person.position.x,
          person.position.z,
        )
        : -1;
      campListenerRef.current = listener;
      const carcass = carcassNearRef.current();
      placeSpotRef.current = listener >= 0 || !places
        ? null
        : places.spotAt(person.position.x, person.position.y, person.position.z, state.clock.elapsedTime);
      if (listener >= 0) {
        setHintRef.current('E · LISTEN');
      } else if (placeSpotRef.current) {
        setHintRef.current(placeSpotRef.current.prompt);
      } else if (trains?.boardable(person.position.x, person.position.z)) {
        setHintRef.current('E · BOARD TRAIN');
      } else if (carcass) {
        setHintRef.current('E · TAKE MEAT');
        _carcassAnchor.position.set(carcass.x, carcass.y, carcass.z);
        enterTarget = { object: _carcassAnchor, label: 'TAKE MEAT', lift: CARCASS_BUTTON_LIFT };
      } else if (adoptNearestHorseRef.current(), horseReadyRef.current && canMountHorse(horseStateRef.current, { x: person.position.x, z: person.position.z })) {
        setHintRef.current('E · MOUNT HORSE');
        enterTarget = horseRef.current ? { object: horseRef.current, label: 'MOUNT', lift: ENTER_BUTTON_LIFT.horse } : null;
      } else {
        const toCar = Math.hypot(person.position.x - car.position.x, person.position.z - car.position.z);
        const inReach = carSpawnedRef.current && toCar <= CAR_ENTER_RADIUS;
        // The same choice E makes: whichever is nearest.
        const spawned = nearestGtaVehicleInReach(allGtaVehicles(), person.position);
        const peerRide = nearestPeerSeatRef.current();
        const ladder = rearLadderAt(allGtaVehicles(), person.position);
        if (ladder) {
          setHintRef.current(REAR_LADDER_HINT);
          enterTarget = null;
        } else if (peerRide && peerRide.distance < Math.min(spawned?.distance ?? Number.POSITIVE_INFINITY, carSpawnedRef.current ? toCar : Number.POSITIVE_INFINITY)) {
          setHintRef.current(`E · RIDE WITH ${peerRide.name.toUpperCase()}`);
          _peerSeatAnchor.position.set(peerRide.x, peerRide.y, peerRide.z);
          enterTarget = { object: _peerSeatAnchor, label: 'RIDE', lift: ENTER_BUTTON_LIFT.car };
        } else if (spawned && (!inReach || spawned.distance < toCar)) {
          const enterLabel = `ENTER ${gtaVehicleDisplayLabel(spawned.vehicle).toUpperCase()}`;
          setHintRef.current(`E · ${enterLabel}`);
          enterTarget = {
            object: spawned.vehicle.group, label: enterLabel, lift: GTA_VEHICLE_LAYOUT[spawned.vehicle.kind].buttonLift,
          };
        } else {
          setHintRef.current(inReach ? 'E · ENTER CAR' : null);
          if (inReach) enterTarget = { object: car, label: 'ENTER CAR', lift: ENTER_BUTTON_LIFT.car };
        }
      }
    } else {
      campListenerRef.current = -1;
      placeSpotRef.current = null;
      setHintRef.current(null);
    }

    // Every system below (sun/shadow frustum, world streaming anchor, camera, nearby
    // scan) follows whichever body the player currently is. The sky dome is not among
    // them: it centres itself on the rendering camera (see sky.ts), and the shadow
    // frustum leads ahead along the camera's heading rather than sitting on the body.
    const currentlyRiding = control.mode === 'bus' && currentPhase !== 'hidden' && !!bus;
    const cameraSubject = resolveCameraSubject({
      mode: control.mode,
      busPhase: currentPhase,
      busPresent: !!bus,
      cameraMode: control.cameraMode,
      busHeading: bus?.rotation.y ?? 0,
      personHeading: personHeadingRef.current,
      // 'blobby' orbits the camera on its own axis, independent of which way the
      // blob model itself is currently facing (see blobCameraYawRef above); the
      // 'direct' scheme has always kept the two the same.
      blobHeading: control.blobControlScheme === 'blobby' ? blobCameraYawRef.current : blobHeadingRef.current,
      horseHeading: horseStateRef.current.heading,
      carHeading: headingRef.current,
      trainHeading: trainSeat.rotation.y,
      vehicle: control.mode === 'vehicle' && activeVehicleRef.current
        ? {
          kind: activeVehicleRef.current.kind,
          heading: bodyHeading(activeVehicleRef.current.body),
          boatLength: activeVehicleRef.current.boat?.model.length,
          // On foot in its cabin, or on the way into or out of its seat: the camera goes in
          // with the walker. Sat at the wheel it frames the vehicle, like any other.
          cabinHeading: !camperCabinRef.current || vehicleInteractionRef.current?.state.phase === 'driving' ? null
            : bodyHeading(activeVehicleRef.current.body) + (vehicleInteractionRef.current
              ? Math.atan2(
                _cabinFacing.set(0, 0, 1).applyQuaternion(vehicleInteractionRef.current.state.localRotation).x,
                _cabinFacing.z,
              )
              : camperCabinRef.current.occupant.heading),
          onRoof: !!camperCabinRef.current && camperCabinRef.current.occupant.position.y > 0 && !seenCutAway(camperCabinRef.current.occupant),
        }
        : null,
    });
    const active = cameraSubject.kind === 'rider' || cameraSubject.kind === 'person' ? person
      : cameraSubject.kind === 'bus' ? bus!
        : cameraSubject.kind === 'blob' ? blob
          : cameraSubject.kind === 'horse' ? horse
            : cameraSubject.kind === 'train' ? trainSeat
              : cameraSubject.kind === 'vehicle' && activeVehicleRef.current ? activeVehicleRef.current.group : car;
    // Nobody has been placed in the first world yet (standAtStart, at its commit).
    const unplaced = openingRidePhaseRef.current === 'pending';
    // Framed as the player will be met at the start and put there outright, before they are
    // placed and for as long as the title is up. Eased, the view flew in from the origin, 2.5 km
    // off, across the world going up behind the menu, and moved in again from the car's boom to
    // the walker's; a saved cinematic camera cut from shot to shot there.
    const viewStill = unplaced || (control.titleShown && control.mode === 'foot');
    const viewMode = viewStill ? 'chase' : control.cameraMode;
    // Where the camera looks from: straight behind the body along its heading, swung by
    // the look drag until that recentres. Aboard the bus too, round the rider in the cabin
    // or the bus from outside, so a rider can look out of the windows; not while the
    // opening film holds the camera, nor while walking off the bus, where the step down
    // is scripted and a swung boom would cut through the door frame.
    let activeHeading = unplaced ? 0 : cameraSubject.heading;
    let lookPitchDeg = 0;
    if (openingHoldRef.current !== 'holding'
      && (cameraSubject.kind !== 'person' || control.mode === 'foot' || camperCabinRef.current)) {
      const look = lookRef.current;
      const weapon = combatRef.current?.weapon;
      // Never through a scope: the view sliding off what is being aimed at is a miss.
      recentreLook(look, dt, weapon?.scoped ? Infinity : control.mode === 'horse' && weapon?.drawn ? LOOK.aimRecentreDelay : undefined);
      activeHeading = Math.atan2(Math.sin(activeHeading + look.yaw), Math.cos(activeHeading + look.yaw));
      lookPitchDeg = look.pitchDeg;
    }
    const rig = viewStill ? FOOT_RIG : cameraSubject.rig;

    const flashlight = flashlightRef.current;
    if (flashlight) {
      const wanted = control.flashlight ? FLASHLIGHT_INTENSITY : 0;
      // Eased rather than switched, so the torch reads as being brought up rather than
      // as the world changing exposure on a cut.
      flashlight.intensity = THREE.MathUtils.lerp(flashlight.intensity, wanted, 1 - Math.exp(-dt / FLASHLIGHT_TAU));
      if (flashlight.intensity > 0.01) {
        state.camera.getWorldDirection(flashlightAimRef.current);
        flashlight.position.copy(state.camera.position);
        flashlight.target.position.copy(state.camera.position)
          .addScaledVector(flashlightAimRef.current, FLASHLIGHT_REACH);
      }
    }
    // Keep the world anchor on the active player/vehicle even in freecam so flying the
    // free camera does not rebuild buildings, street detail, or streamed chunks around it.
    world.setAnchor(active.position.x, active.position.z);
    world.setOnFoot(control.mode === 'foot' && !control.seat && !insideBusRef.current);
    world.setTravelSpeed(groundSpeedRef.current.sample(active.position.x, active.position.z, rawDelta));
    // The world reports its builds only while the developer's system log is on.
    const systemLogging = isSystemLogging();
    if (systemLogging !== worldLoggingRef.current) {
      worldLoggingRef.current = systemLogging;
      world.setLogSink(systemLogging ? logSystem : null);
    }
    // Traffic signals and neon flicker run off the render clock rather than accumulating
    // their own — see ThreeWorld.setAnimationTime.
    world.setAnimationTime(state.clock.elapsedTime);
    skyDomeRef.current?.setAnimationTime(state.clock.elapsedTime);
    // No roof keeps the rain off, so it is not drawn while the player is under one: aboard the
    // bus or the camper, in a shop, or down a tunnel with the ground over the camera.
    const eye = state.camera.position;
    undergroundRef.current = eye.y < terrainHeightAtXZIndexed(eye.x, eye.z, terrainIndexRef.current) - 1;
    const sheltered = undergroundRef.current || boxmanMotionRef.current.indoors === true
      || !!placesRef.current?.insideAt(active.position.x, active.position.y, active.position.z);
    rainRef.current?.setAnimationTime(state.clock.elapsedTime, sheltered);
    setRainClock(state.clock.elapsedTime);
    setCloudShadowTime(state.clock.elapsedTime);
    const heard = rainHeardRef.current;
    const falling = weatherRef.current.rain;
    if (sheltered !== heard.sheltered || Math.abs(falling - heard.amount) > 0.02 || (falling === 0) !== (heard.amount === 0)) {
      rainHeardRef.current = { amount: falling, sheltered };
      callbacksRef.current.onRainSound(falling, sheltered);
    }
    // Whatever the player is throws a shadow in the street lamps' and lit boards' light
    // (lightShadows.ts): sized by body, since a bus shades a wider, taller patch than a pill.
    const shadowSpec = SHADOW_BODIES[control.mode];
    const shadowBody = playerBody(control.mode, bus);
    const lampRig = lampRigRef.current;
    // Under the PS2 look a lamp's light is its baked pool alone, and its shadow a decal.
    const bakedNight = appliedQualityRef.current?.bakedNight ?? false;
    MATTE_UNIFORMS.uMatteShading.value = appliedQualityRef.current?.matteShading ? 1 : 0;
    MATTE_UNIFORMS.uPlainShading.value = appliedQualityRef.current?.plainShading ? 1 : 0;
    const realLampShadows = !!lampRig && lampRig.lights[0].castShadow && !bakedNight;
    const shadowsOff = appliedQualityRef.current?.shadows === false;
    // Where the lamps' real lights cast shadows, those of the boards and traffic lights are
    // enough. A lamp's is a tenth of the light of its own pool and its shadow does not show,
    // so the pool's is drawn along with it: the two are one outline from one point.
    if (shadowSpec && shadowBody.visible && (control.mode !== 'foot' || boxmanRef.current)
      && (shadowSpec.outlined || !realLampShadows)) {
      const { x, y, z } = shadowBody.position;
      world.setShadowCaster({
        x, y, z,
        radius: shadowSpec.radius,
        height: shadowSpec.height,
        reach: shadowSpec.reach,
        body: shadowSpec.outlined ? shadowBody : undefined,
        groundAt: (atX, atZ) => Math.max(
          groundHeightAt(atX, atZ, y + 0.5),
          world.doorstepSurfaceAt(atX, atZ, y) ?? -Infinity,
        ),
        limit: bakedNight ? 2 : undefined,
        poolOnly: realLampShadows,
        contactOnly: shadowsOff,
      });
    } else world.setShadowCaster(null);
    if (lampRig) {
      if (lampRig.update(
        world.getStreetLamps(), active.position.x, active.position.z, bakedNight ? 0 : nightFactorRef.current,
        world.getNoSignBoards(), state.clock.elapsedTime, world.getTrafficSignals(),
      )) {
        shadowNeedsUpdateRef.current = true;
      }
      lampLayerCountdownRef.current -= 1;
      if (lampLayerCountdownRef.current <= 0) {
        lampLayerCountdownRef.current = LAMP_LAYER_REFRESH_FRAMES;
        for (const body of [person, blob, horse, car, bus]) if (body) enableLampShadows(body);
        for (const vehicle of allGtaVehicles()) enableLampShadows(vehicle.group);
      }
    }
    const vehicleLightRig = vehicleLightRigRef.current;
    if (vehicleLightRig) {
      const lightSources: VehicleLightSource[] = [];
      const drivenGta = control.mode === 'vehicle' ? activeVehicleRef.current : null;
      for (const vehicle of allGtaVehicles()) {
        if (vehicle.camper) lightCamperCabin(vehicle.camper, nightFactorRef.current);
        updateGtaVehicleLights(vehicle.lights, {
          headlightsOn: vehicle.headlightsOn,
          braking: vehicle.braking,
          reversing: vehicle.reversing,
          wrecked: vehicle.wrecked,
          nightFactor: nightFactorRef.current,
        });
        const source = gtaVehicleLightSource(vehicle, vehicle === drivenGta);
        if (source) lightSources.push(source);
      }
      const trainPlacements = trainsRef.current?.placements() ?? [];
      for (const trainCar of trainPlacements) {
        if (trainCar.car === 0) lightSources.push(trainLeadLightSource(trainCar));
      }
      // At a low quality only as many pairs as the stand-ins have room for, so the last one
      // fades with distance instead of being cut off.
      const pairs = bakedNight
        ? Math.floor((FEW_LIGHTS - ownLightsRef.current.filter((light) => light.intensity > 0).length) / 2)
        : undefined;
      vehicleLightRig.update(lightSources, active.position.x, active.position.z, nightFactorRef.current, pairs);
      if (bakedNight) fewLightsRef.current?.update();
    }
    // Same clock, same contract: the flame is a pure function of it, so a rebuild or a
    // dropped frame leaves the fire exactly where it would have been.
    campRef.current?.update(state.clock.elapsedTime, nightFactorRef.current);

    // The stamina items around the player, placed again only on a new square or new data
    // under it (staminaItems.ts), and drawn bobbing on this clock (staminaItemModel.ts).
    const itemModel = itemModelRef.current;
    const itemData = currentDataRef.current;
    if (itemModel && itemData) {
      const items = itemsRef.current;
      const cellX = itemCell(active.position.x);
      const cellZ = itemCell(active.position.z);
      const terrain = terrainIndexRef.current;
      const profiles = world.getRoadElevationProfiles();
      if (cellX !== items.cellX || cellZ !== items.cellZ || itemData !== items.data
        || terrain !== items.terrain || profiles !== items.profiles) {
        items.cellX = cellX;
        items.cellZ = cellZ;
        items.data = itemData;
        items.terrain = terrain;
        items.profiles = profiles;
        items.placed = placeItemsAround(cellX, cellZ, items.collected, {
          isWater: isWaterAt,
          roofsAt: (points) => roofsForItems(points, itemData.buildings, terrain),
          groundAt: (x, z) => groundHeightAt(x, z),
        });
      }
      itemModel.update(items.placed, state.clock.elapsedTime);
    }
    if (itemData) {
      herdRef.current?.populate(itemData, active.position.x, active.position.z, {
        groundAt: (point, y) => groundHeightAt(point.x, point.z, y + 0.3), canStandAt: horseCanStandAt, slide: slideHorse,
      });
      const mounted = control.mode === 'horse';
      const driven = control.mode === 'car' || control.mode === 'vehicle' || control.mode === 'bus';
      const { x, z } = active.position;
      const seenFrom = wildlifeSeenFromRef.current;
      // Read off where the player was, so a walk, a gallop and a drive all count alike.
      const went = seenFrom ? Math.hypot(x - seenFrom.x, z - seenFrom.z) / Math.max(rawDelta, 1e-3) : 0;
      wildlifeSeenFromRef.current = { x, z, speed: went > 90 ? 0 : THREE.MathUtils.lerp(seenFrom?.speed ?? 0, went, 1 - Math.exp(-rawDelta / 0.25)) };
      wildlifeRef.current?.update(Math.min(rawDelta, 0.1), state.clock.elapsedTime, {
        data: itemData, x, z, camera: state.camera.position,
        danger: { x, z, speed: wildlifeSeenFromRef.current.speed * (mounted ? 0.4 : 1), loud: driven },
        shot: startleRef.current,
        night: nightFactorRef.current,
        groundAt: (gx, gz, y) => groundHeightAt(gx, gz, y + 0.3), waterAt: waterSurfaceAt, slide: slideHorse,
      });
    }
    const phonePickup = phonePickupRef.current;
    if (phonePickup) {
      const near = control.phonePickupAvailable
        && Math.hypot(active.position.x - PHONE_PICKUP_POINT.x, active.position.z - PHONE_PICKUP_POINT.z) <= PHONE_DRAW_DISTANCE;
      phonePickup.group.visible = near;
      if (near) phonePickup.update(groundHeightAt(PHONE_PICKUP_POINT.x, PHONE_PICKUP_POINT.z), state.clock.elapsedTime);
    }
    const gpsPickup = gpsPickupRef.current;
    if (gpsPickup) {
      const near = control.gpsPickupAvailable
        && Math.hypot(active.position.x - GPS_PICKUP_POINT.x, active.position.z - GPS_PICKUP_POINT.z) <= PHONE_DRAW_DISTANCE;
      gpsPickup.group.visible = near;
      if (near) gpsPickup.update(groundHeightAt(GPS_PICKUP_POINT.x, GPS_PICKUP_POINT.z), state.clock.elapsedTime);
    }

    // The fight, drawn on the simulation's clock, the one its ticks were stamped with, so
    // a swing or a tracer is where its tick left it whatever the frame rate.
    crashDebrisRef.current?.update(simTicksRef.current * SIMULATION.fixedDt);
    const newGrounds = trackGroundsRef.current;
    if (newGrounds.length && world.revision() > newGrounds[newGrounds.length - 1].revision
      && (!world.isBuilding() || world.isBuildingLocal())) {
      for (const { before, after, at } of newGrounds) tireTracksRef.current?.reground(before, after, at);
      newGrounds.length = 0;
    }
    tireTracksRef.current?.update(simTicksRef.current * SIMULATION.fixedDt);
    boatWakeRef.current?.update(simTicksRef.current * SIMULATION.fixedDt);
    wheelSprayRef.current?.update(simTicksRef.current * SIMULATION.fixedDt);
    const combat = combatRef.current;
    if (combat) {
      for (const request of control.weaponRequests) {
        if (request === 'cycle') combat.cycleWeapon();
        else if (request === 'scope') combat.toggleScope();
        else if (!combat.selectWeapon(request)) sayRef.current(`No ${ITEMS[WEAPON_ITEM[request]].label.toLowerCase()}.`);
      }
      control.weaponRequests.length = 0;
      for (const request of control.inventoryRequests) {
        if (request.action === 'drop') inventoryRef.current = removeSlot(inventoryRef.current, request.slot);
        else if (request.action === 'use') applyInventoryUse(request.slot, combat);
        else applyCabinRequest(request);
      }
      control.inventoryRequests.length = 0;
      if (control.leaveStationRequested) {
        control.leaveStationRequested = false;
        openCabinStation(null);
      }
      if (control.refuelRequested) {
        control.refuelRequested = false;
        pourGas();
      }
      const driven = control.mode === 'vehicle' ? activeVehicleRef.current : null;
      const cans = countOf(inventoryRef.current, 'gas-can');
      const gauge = control.mode === 'car' ? fuelReading('car', carFuelRef.current, cans)
        : driven && !driven.wrecked && !driven.boat?.model.oars && vehicleInteractionRef.current?.state.phase === 'driving'
          ? fuelReading(driven.kind, driven.fuel, cans) : null;
      if (!sameFuelReading(fuelReportedRef.current, gauge)) {
        fuelReportedRef.current = gauge;
        callbacksRef.current.onFuel(gauge);
      }
      // In the free camera too: his arm is still held out, and would be aiming nothing.
      const riding = control.mode === 'horse' && horseStateRef.current.mode === 'mounted';
      const deck = camperCabinRef.current;
      const onDeckNow = !!deck && !vehicleInteractionRef.current && deck.occupant.onRoof && deck.occupant.phase === 'walking';
      const aboardNow = !deck || vehicleInteractionRef.current ? null : onDeckNow ? 'roof' as const : 'cabin' as const;
      if (aboardReportedRef.current !== aboardNow) {
        aboardReportedRef.current = aboardNow;
        callbacksRef.current.onAboard?.(aboardNow);
      }
      const showWeapon = riding || onDeckNow || control.mode === 'foot' && !control.seat && !insideBusRef.current && !vehicleInteractionRef.current
        && !camperCabinRef.current
        && walkerCanFight(control.cameraMode, ballRef.current.active, personSwimRef.current.swimming, boxmanMotionRef.current.climbing, !!riderRef.current.squaring);
      combat.draw(simTicksRef.current * SIMULATION.fixedDt, showWeapon, state.camera);
      // On foot the hands go to what was just drawn, and stay where they last were while they
      // are let down again. A rider's are his pose's.
      const { current: hands } = riderRef;
      const gripped = combat.models.grips(_grips);
      const armsFree = hands.weight <= 0 && person.visible;
      hands.armed = armsFree ? THREE.MathUtils.lerp(hands.armed, gripped ? 1 : 0, 1 - Math.exp(-dt / RIDER_AIM_TAU)) : 0;
      if (hands.armed > 0.01) boxmanRef.current?.reach(_grips.right, _grips.both ? _grips.left : null, hands.armed);
      const reading = combat.reading(control.enemies);
      if (combatReadingChanged(combatReadingRef.current, reading)) {
        combatReadingRef.current = reading;
        callbacksRef.current.onCombat(reading);
      }
      if (inventoryRef.current !== inventoryReportedRef.current) {
        inventoryReportedRef.current = inventoryRef.current;
        callbacksRef.current.onInventory(inventoryRef.current);
      }
      if (rvStoreRef.current !== rvStoreReportedRef.current) {
        rvStoreReportedRef.current = rvStoreRef.current;
        callbacksRef.current.onRvStore?.(rvStoreRef.current);
      }
    }
    {
      const ball = ballRef.current;
      // Either form's climb, curled up or not: both spend the meter.
      const climbing = ball.climbing;
      if (staminaReadingChanged(staminaReadingRef.current, staminaRef.current, ball.active, climbing)) {
        const reading = staminaReading(staminaRef.current, ball.active, climbing);
        staminaReadingRef.current = reading;
        callbacksRef.current.onStamina(reading);
      }
    }

    let speedFeelEased = false;
    let directedFov: number | null = null;
    // The player's lens as this screen's shape wants it: opened up when the screen is
    // upright (see fovForAspect), so turning a phone does not shut the view to a slot,
    // narrowed across a wide one, and wider in the bus's saloon (playerLensFov).
    const screenAspect = (state.camera as THREE.PerspectiveCamera).aspect;
    cabinLensRef.current += ((cameraSubject.kind === 'rider' ? 1 : 0) - cabinLensRef.current)
      * (1 - Math.exp(-dt / CABIN_LENS_TAU));
    const playerFov = playerLensFov(control.camera.fov, screenAspect, cabinLensRef.current);
    if (viewMode === 'freecam') {
      if (freecamSeedPendingRef.current) {
        freecamSeedPendingRef.current = false;
        freecamPositionRef.current.copy(state.camera.position);
        // Recovered from where the camera is actually looking rather than from the
        // rotation channels, which the chase/orbit rigs set as a quaternion and
        // leave in whatever Euler order they please.
        const facing = state.camera.getWorldDirection(new THREE.Vector3());
        const seeded = seedFreecamLook(facing);
        freecamYawRef.current = seeded.yaw;
        freecamPitchRef.current = seeded.pitch;
      }
      // Integrated against the real frame time, not `dt`.
      //
      // `dt` is `min(rawDelta, 0.05)` — a cap that exists so a stalled frame cannot
      // teleport a physics body through geometry. Aiming a camera has no such failure
      // mode, and paying the cap here made the look rate silently frame-rate dependent:
      // below 20fps every frame is clamped to 50ms of turn however long it really took,
      // so on a slow machine holding a look key for six seconds turned the view a small
      // fraction of the radians per second FREECAM.lookSpeed promises. (docs/todo/play.md
      // blamed the yaw/pitch refs being re-seeded every frame; they are not — the seed is
      // guarded by freecamSeedPendingRef and runs once per entry into the mode.)
      // Still bounded, because a multi-second stall should not spin the view: the bound
      // is just far enough out to cover any frame a player would sit through.
      const lookDt = Math.min(rawDelta, FREECAM.maxLookStep);
      // The drag aims it too: the touch look pad is the only way to on a phone.
      const look = integrateFreecamLook(
        { yaw: freecamYawRef.current, pitch: freecamPitchRef.current },
        { lookX: input.lookX, lookY: input.lookY, lookDx, lookDy, lookDt },
      );
      freecamYawRef.current = look.yaw;
      freecamPitchRef.current = look.pitch;
      const move = freecamMove(look, { forward: input.forward, turn: input.turn, vertical: input.vertical });
      const speed = (input.boost ? FREECAM.boostSpeed : FREECAM.speed) * dt;
      freecamPositionRef.current.x += move.x * speed;
      freecamPositionRef.current.y += move.y * speed;
      freecamPositionRef.current.z += move.z * speed;
      state.camera.position.copy(freecamPositionRef.current);
      state.camera.rotation.order = 'YXZ';
      state.camera.rotation.set(freecamPitchRef.current, freecamYawRef.current, 0);
      followCameraRef.current.key = null;
      // A wall pulled in on the way here says nothing about the next boom.
      boomOcclusionRef.current.limit = Infinity;
    } else {
      // Behind the first curtain nobody has been placed yet (standAtStart, at commit): the
      // subject is the car the runtime starts with, at the origin and a literal zero, which
      // on real ground is under it (31 m at Nacka). Framed there, the boom was clamped up to
      // the ground and looked straight down into it, and the ground that goes in first
      // under the title showed as one flat patch of colour. Framed on the ground over it,
      // it shows the start as the player will meet it.
      const subject = unplaced
        ? _curtainSubject.set(active.position.x, Math.max(active.position.y, groundHeightAt(active.position.x, active.position.z)), active.position.z)
        : active.position;
      // Aboard, the hand-over rides in the bus's frame, so the cabin turning under it
      // carries the start pose round with it; anything else just travels with its body.
      const blendFrameYaw = control.mode === 'bus' && bus ? bus.rotation.y : 0;
      if (cameraBlendPendingRef.current) {
        cameraBlendPendingRef.current = false;
        // Still last frame's cinematic pose and lens: nothing has written this frame's yet.
        // A planted shot was standing in the street, so it has the bus's speed to gather up.
        const lens = state.camera as THREE.PerspectiveCamera;
        cameraBlendRef.current = beginCameraBlend(
          state.camera, lens.isPerspectiveCamera ? lens.fov : playerFov, subject, blendFrameYaw,
          cinematicShotRef.current.planted && control.mode === 'bus' && bus ? {
            frameVelocity: new THREE.Vector3(Math.sin(bus.rotation.y), 0, Math.cos(bus.rotation.y)).multiplyScalar(busSpeedRef.current),
          } : undefined,
        );
      }
      // Where the camera *should* be is a pure question (see cameraRig); all this frame
      // owes is easing toward the answer, so a mode change or a sharp turn arrives as a
      // sweep rather than a cut.
      // The player's dials are a transform on whichever body rig is active, so one
      // "closer" means the same thing on foot as in the car — see applyCameraSettings.
      const framedRig = applyCameraSettings(
        rig, lookPitchDeg === 0 ? control.camera : { ...control.camera, pitch: control.camera.pitch + lookPitchDeg },
      );
      const placement = resolveCameraPlacement(viewMode, framedRig, subject, activeHeading);
      // Read off the subject being framed, not the player's mode: aboard, the camera
      // frames the bus (or the cabin moving at its speed), whatever the rider is doing.
      const subjectSpeed = cameraSubject.kind === 'bus' || cameraSubject.kind === 'rider'
        ? busSpeedRef.current : Math.abs(velocityRef.current);
      const speedBody: SpeedFeelBody = cameraSubject.kind === 'car' || cameraSubject.kind === 'vehicle' ? 'vehicle'
        : cameraSubject.kind === 'bus' || cameraSubject.kind === 'rider' ? 'bus' : 'foot';
      const feel = resolveSpeedFeel(
        subjectSpeed, viewMode, speedBody, state.clock.elapsedTime,
        control.camera.speedEffects, speedFeelRef.current,
      );
      speedFovBoostRef.current = easeSpeedFovBoost(speedFovBoostRef.current, feel.fovBoostDeg, dt);
      speedFeelEased = true;
      // Dollied with the kick actually on screen this frame, not the one it is easing
      // toward, so the subject holds its size through the ease as well as at rest.
      applySpeedDolly(placement, viewMode, playerFov, playerFov + speedFovBoostRef.current);
      let directed: CinematicShot | null = null;
      if (viewMode === 'cinematic') {
        const filming: FilmInput = {
          nowMs: time,
          subjectKey: cameraSubject.kind,
          position: subject,
          heading: activeHeading,
          speed: subjectSpeed,
          rig: framedRig,
          // Only the bus knows where it is going; anything else is planted straight ahead.
          route: cameraSubject.kind === 'bus' ? busRouteAhead : null,
          kerbSide: busKerbSideRef.current,
          groundHeightAt,
          isWater: isWaterAt,
          cast: castBuildings,
          screen: castTreeCrowns,
          sign: openingSignPlaceRef.current,
          aspect: screenAspect,
        };
        // The ground under the sign sharpens as the world streams in round it.
        const sign = openingSignRef.current;
        if (holding && sign) sign.group.position.y = groundHeightAt(sign.group.position.x, sign.group.position.z);
        directed = holding
          ? directOpeningFilm(openingFilmRef.current, filming, cinematicShotRef.current)
          : directCinematicShot(cinematicDirectorRef.current, filming, cinematicShotRef.current);
        placement.position.copy(directed.placement.position);
        placement.lookAt.copy(directed.placement.lookAt);
        // The film's lens is opened up for an upright screen the way the player's is.
        directedFov = holding ? fovForAspect(directed.fov, screenAspect) : directed.fov;
      }
      clampPlacementAboveGround(placement, groundHeightAt, CAMERA.groundClearance);
      // Aboard, the bus is not an obstacle to the camera: the boom goes wherever the rig
      // and the player's dials put it, inside the saloon or out through the shell into the
      // street. It used to be clamped into the cabin, which pinned a
      // pulled-back or swung-round view against the inside of a wall.
      const aboard = cameraSubject.kind === 'rider' && !!bus;
      const followTau = cameraEaseTau(control.camera.responsiveness);
      if (directed?.cut || viewStill) {
        // A cut is a cut: the camera is put on the new shot and the follower re-seeded
        // from there, rather than sweeping across from the last one. The title's view is cut
        // to every frame, so that it never sweeps at all.
        state.camera.position.copy(placement.position);
        state.camera.lookAt(placement.lookAt);
        followCameraRef.current.key = null;
        boomOcclusionRef.current.limit = Infinity;
      }
      const pose = stepFollowCamera(followCameraRef.current, {
        // A new subject is a new boom: re-seeded from the camera, so it sweeps across.
        key: cameraSubject.kind,
        anchor: subject,
        // Aboard, the boom is held in the bus's frame, so the cabin turning carries the
        // camera round with it instead of swinging it out through a side wall.
        frameYaw: aboard ? bus!.rotation.y : 0,
        target: placement,
        dt,
        tau: followTau,
        anchorTau: Math.min(FOLLOW_ANCHOR_HEIGHT_TAU, followTau),
      }, state.camera, followPoseRef.current);
      if (directed?.planted || directed?.exact) {
        // Fixed in the world: eased in the subject's frame it would trail behind the
        // plant by the subject's speed times the ease. Re-seeded every frame so that
        // whatever comes next sweeps from where the camera really is.
        pose.position.copy(placement.position);
        pose.lookAt.copy(placement.lookAt);
        followCameraRef.current.key = null;
      }
      // Every boom can reach into a building, aboard too now that it can leave the bus. Not
      // a planted shot, whose sightline the director has already checked.
      const boomed = !directed?.planted && !directed?.exact;
      if (boomed) {
        resolveBoomOcclusion(pose.lookAt, pose.position, castBuildings, boomOcclusionRef.current, dt);
      } else {
        boomOcclusionRef.current.limit = Infinity;
      }
      // The target was held clear of the ground, but the swing toward it from wherever
      // the last shot left the camera need not be.
      clampPlacementAboveGround(pose, groundHeightAt, CAMERA.groundClearance);
      state.camera.position.copy(pose.position);
      orientFollowCamera(pose, state.camera.quaternion);
      // After the clamps, onto the camera rather than the pose: the follower keeps easing
      // toward the rig undisturbed, and the blend only decides how much of that to show.
      if (cameraBlendRef.current) {
        stepCameraBlend(cameraBlendRef.current, state.camera, subject, blendFrameYaw, Math.min(rawDelta, 0.1));
      }
      // Last, and onto the camera rather than the pose: the pose is what next frame
      // eases from, and a shake folded into it would stop being a function of the clock.
      applySpeedShake(state.camera, feel);
    }
    // Through a scope the camera is at the eye the shot leaves from and looks where it goes,
    // so the cross is where it lands. The body it is in front of is out of the picture.
    const scoped = combatRef.current?.weapon;
    if (scoped?.scoped && !viewStill) {
      const mounted = control.mode === 'horse';
      const heading = mounted ? horseStateRef.current.heading : personHeadingRef.current;
      const forward = aimDirection(heading + lookRef.current.yaw, aimPitchFromLook(lookRef.current.pitchDeg), _scopeForward);
      state.camera.position.copy(mounted ? active.position : person.position);
      state.camera.position.y += mounted ? MOUNTED_SCOPE_HEIGHT : SCOPE_HEIGHT;
      state.camera.position.addScaledVector(forward, SCOPE_FORWARD);
      state.camera.lookAt(_scopeForward.add(state.camera.position));
      // Lowered, the view goes back behind the body at once rather than swinging out of its head.
      followCameraRef.current.key = null;
      boomOcclusionRef.current.limit = Infinity;
      directedFov = scopeFov(scoped.drawn);
    }
    // The seat and freecam frame no speed; the kick eases back out rather than snapping,
    // so leaving chase at speed is not a jolt of the lens.
    if (!speedFeelEased) speedFovBoostRef.current = easeSpeedFovBoost(speedFovBoostRef.current, 0, dt);
    // Any frame the director did not call a shot (another mode) ends its shot, so coming
    // back opens on a fresh cut rather than mid-shot from nowhere.
    if (directedFov === null) cinematicDirectorRef.current.subjectKey = null;

    // The shadow frustum reaches barely a hundred metres, so it has to sit under whatever
    // is actually on screen: the active body in every rig that frames it, the camera itself
    // in freecam (following the parked car from half a kilometre away left the whole
    // visible city unshadowed), and between a planted shot and its subject. See
    // resolveShadowFocus. After the camera is placed, not before: read from last frame's
    // camera, a director's cut opened on the previous shot's frustum and swapped it one
    // frame into the new one.
    const shadowPlant = directedFov !== null && cinematicShotRef.current.planted
      ? cinematicShotRef.current.placement.position : null;
    const shadowLeads = resolveShadowFocus(
      control.cameraMode, active.position, freecamPositionRef.current, shadowPlant, shadowFocusRef.current,
    );
    // Centred ahead of the focus, along the way the camera faces, so the map is spent on
    // what is on screen rather than half of it on the road behind. See shadowLead.
    shadowLeadSectorRef.current = shadowLeads ? shadowLeadSector(
      state.camera.getWorldDirection(shadowHeadingRef.current),
      shadowLeadSectorRef.current,
    ) : NO_SHADOW_LEAD;
    const ledFocus = shadowLeadOffset(shadowLeadSectorRef.current, sun.shadow.camera.right, shadowLedFocusRef.current)
      .add(shadowFocusRef.current);
    // Snapped to the shadow map's own texel grid rather than tracking the focus exactly:
    // a frustum that slides by a fraction of a texel each frame makes the whole shadow
    // map re-sample every surface slightly differently, which reads as bands of acne
    // crawling along walls and road as you drive. See shadowSnap.
    snapShadowTarget(
      ledFocus,
      sunOffsetVecRef.current,
      shadowTexelRef.current,
      shadowCandidateRef.current,
    );
    // Baking: renderer.shadowMap.autoUpdate is off (see Canvas onCreated), so the shadow
    // pass only re-renders when this block asks for it. Three re-renders shadows from
    // the light/shadow-camera transform at the moment of that render, so the light must
    // stay frozen on whatever was last actually rendered — moving sun.position/target
    // without also re-rendering would desync the shadow map from the frustum that
    // produced it, showing shadows offset from where receivers expect them. Below the
    // recentre threshold (and with nothing else dirtying it — time of day, quality, or
    // geometry streaming in/out of range) both stay put and the frame reuses last
    // frame's shadow map outright. A build in progress changes nothing on screen until
    // it is swapped in, so it is the swap that dirties the map, not every frame of the
    // build: that was a full shadow pass per frame for the ten seconds or so a streamed
    // world takes to assemble, whether or not anything had moved.
    // The lamp and tree cells too: they go in a few frames after the street layer that
    // placed them, and a tree cell with no shadow under it reads as floating.
    const worldRevision = world.revision() * 0x10000 + world.cellRevision();
    const worldChanged = worldRevision !== shadowWorldRevisionRef.current;
    if (worldChanged) sys('render', () => `shadow map redrawn: world revision ${worldRevision} swapped in`);
    shadowWorldRevisionRef.current = worldRevision;
    const nightLights = nightLightsRef.current;
    if (nightLights) {
      if (worldChanged) nightLights.refresh();
      const torch = control.flashlight || (flashlightRef.current?.intensity ?? 0) > 0.01;
      if (nightLights.update(nightFactorRef.current > 0 || torch, !behindCurtain && !programGateRef.current?.holding(), bakedNight)) {
        sys('render', () => `night lights ${nightLights.lit() ? 'in' : 'out of'} the scene`);
        // The lamps' shadow maps are drawn before the first frame that reads them.
        shadowNeedsUpdateRef.current = true;
      }
    }
    const movedEnough = shadowTargetRef.current.distanceToSquared(shadowCandidateRef.current)
      > (appliedQualityRef.current?.shadowRecentre ?? SHADOW.recentreThresholdMeters) ** 2;
    // The bodies that move, redrawn under their casters whenever one has: walking,
    // driving, the bus pulling away, a spawned vehicle settling. And the boxman mid-clip
    // even standing still (a door being opened, a landing), though not breathing at idle.
    const casters = shadowCastersRef.current;
    casters.length = 0;
    casters.push(person, blob, horse, car, bus);
    for (const vehicle of allGtaVehicles()) casters.push(vehicle.group);
    casters.push(...(herdRef.current?.casters() ?? []));
    const castersMoved = shadowCastersMoved(shadowCasterTrackerRef.current, casters)
      || (person.visible && !!boxmanRef.current && boxmanAnimatorRef.current.clip !== 'idle')
      || horseStateRef.current.mode === 'mounting' || horseStateRef.current.mode === 'dismounting';
    // Live shadows are drawn every frame, under whatever moves: the whole cost of the pass,
    // each frame, for shadows that never lag a body or the sun.
    const liveShadows = appliedQualityRef.current?.liveShadows ?? false;
    // A prop knocked over is part of the still city the sun's shadow cache keeps.
    const propPoses = propPoseRevision();
    const propsMoved = propPoses !== shadowPropPosesRef.current;
    shadowPropPosesRef.current = propPoses;
    // By moonlight a body's shadow hardly shows, and redrawing it costs the phone the whole
    // map every frame: at a low automatic quality only the city's own stay.
    const stillShadows = (appliedQualityRef.current?.stillNight ?? false) && moonlitRef.current;
    if (stillShadows !== stillShadowsRef.current) {
      stillShadowsRef.current = stillShadows;
      staticShadowCacheOf(state.gl.shadowMap)?.setStillOnly(stillShadows);
      shadowNeedsUpdateRef.current = true;
    }
    // Drawn ahead, a slice a frame, while the last map stays up; at once where the light has
    // jumped, the map is another, or the player has left the last one behind.
    const shadowCache = staticShadowCacheOf(state.gl.shadowMap);
    let cityChanged = shadowNeedsUpdateRef.current
      || shadowTargetRef.current.distanceToSquared(shadowCandidateRef.current) > SHADOW.jumpMeters ** 2;
    // What changes while a map is being drawn may have missed it, and has it drawn once more.
    if (worldChanged || propsMoved) shadowAgainRef.current = true;
    if (!cityChanged && (movedEnough || shadowAgainRef.current) && !shadowCache?.drawingAhead()) {
      const position = shadowNextRef.current.copy(shadowCandidateRef.current).add(sunOffsetVecRef.current);
      if (shadowCache?.moveTo(sun, position, shadowCandidateRef.current)) {
        shadowTargetRef.current.copy(shadowCandidateRef.current);
        shadowAgainRef.current = false;
      } else cityChanged = true;
    }
    if (cityChanged || (castersMoved && !stillShadows) || liveShadows) {
      recordShadowCasters(shadowCasterTrackerRef.current, casters);
      if (cityChanged) {
        // Only here does the frustum move: the city's cached depth (staticShadowCache) is
        // from the frustum it was drawn in, so a pass that only moves bodies leaves it be.
        shadowTargetRef.current.copy(shadowCandidateRef.current);
        sun.position.copy(shadowTargetRef.current).add(sunOffsetVecRef.current);
        sun.target.position.copy(shadowTargetRef.current);
        shadowCache?.invalidate();
        shadowAgainRef.current = false;
      }
      state.gl.shadowMap.needsUpdate = true;
      shadowNeedsUpdateRef.current = false;
    }

    // Field of view: the player's slider plus the speed kick, or the cinematic director's
    // lens for the shot. The kick moves every frame while accelerating, so a change too
    // small to see is not worth an updateProjectionMatrix — except landing exactly on the
    // slider's value once the kick has eased out, which is where the lens rests nearly
    // all the time. The camera's own `fov` is the record of what was last written — this
    // block is its only writer — so there is nothing to shadow it with.
    const camera = state.camera as THREE.PerspectiveCamera;
    let wantedFov = directedFov ?? playerFov + speedFovBoostRef.current;
    const cameraBlend = cameraBlendRef.current;
    if (cameraBlend) {
      wantedFov = blendedFov(cameraBlend, wantedFov);
      // Cleared here rather than where it is stepped, so the last step's lens is written.
      if (cameraBlend.elapsed >= cameraBlend.duration) cameraBlendRef.current = null;
    }
    if (camera.isPerspectiveCamera && camera.fov !== wantedFov
      && (speedFovBoostRef.current === 0 || Math.abs(camera.fov - wantedFov) > SPEED_FOV_WRITE_EPSILON)) {
      camera.fov = wantedFov;
      camera.updateProjectionMatrix();
    }

    // After the camera is placed and its lens written, so each button sits on its object as
    // this frame draws it. Projected through a camera whose matrices are brought up to date
    // first: three only refreshes them in render(), so projecting straight after moving the
    // camera used last frame's view. With the camera a metre from the bus door and the bus
    // carrying it at speed, that one frame was a big, uneven step on screen, and GET OFF
    // jumped about on the door while the bus moved.
    // `anchor` is the world point the button stands on, already in the scratch vector.
    state.camera.updateMatrixWorld();
    const placeFloatingButton = (button: HTMLElement, anchor: THREE.Vector3 | null, label: string) => {
      const shown = !!anchor && control.cameraMode !== 'freecam';
      if (anchor && shown) {
        // In clip space and undivided, so a point behind the camera keeps its side rather
        // than landing mirrored: off the view, the button is held at the edge its object is
        // off (floatingButtonPlacement.ts), since a floated press has no line at the foot
        // of the screen to fall back on.
        const clip = floatingClipRef.current
          .set(anchor.x, anchor.y, anchor.z, 1)
          .applyMatrix4(state.camera.matrixWorldInverse)
          .applyMatrix4(state.camera.projectionMatrix);
        // Shown before it is measured: a hidden button has no size.
        if (button.hidden) button.hidden = false;
        // Only the word: the symbol and the key cap around it are App's markup.
        const labelElement = button.querySelector<HTMLElement>('[data-floating-label]') ?? button;
        if (labelElement.textContent !== label) labelElement.textContent = label;
        // Measured once per word rather than every frame, which would force a layout per
        // frame for as long as the button is up.
        let size = floatingButtonSizes.get(button);
        if (!size || size.label !== label || size.width === 0) {
          size = { label, width: button.offsetWidth, height: button.offsetHeight };
          floatingButtonSizes.set(button, size);
        }
        const canvas = gl.domElement;
        const placed = placeFloatingButtonOnScreen(
          clip.x, clip.y, clip.w,
          { width: canvas.clientWidth, height: canvas.clientHeight },
          size,
          FLOATING_BUTTON_MARGIN,
        );
        button.style.transform = `translate(${placed.x.toFixed(1)}px, ${placed.y.toFixed(1)}px) translate(-50%, -100%)`;
        // Which way its arrow points: at the object, from the edge it is held at.
        const edge = placed.edge ?? '';
        if ((button.dataset.edge ?? '') !== edge) {
          if (edge) button.dataset.edge = edge;
          else delete button.dataset.edge;
        }
      }
      if (button.hidden === shown) button.hidden = !shown;
      if (!shown && button.dataset.edge) delete button.dataset.edge;
    };
    const enterButton = control.enterButton;
    // Not over a vehicle the player is already walking to, climbing into or out of.
    if (approachRef.current || vehicleMoveRef.current || riderRef.current.squaring) enterTarget = null;
    if (enterButton) {
      const anchor = enterTarget
        ? enterButtonAnchorRef.current
          .copy(enterTarget.object.position)
          .setY(enterTarget.object.position.y + enterTarget.lift)
        : null;
      placeFloatingButton(enterButton, anchor, enterTarget?.label ?? '');
    }
    const exitBusButton = control.exitBusButton;
    if (exitBusButton) {
      const atDoor = busDoorInReachRef.current;
      let anchor: THREE.Vector3 | null = null;
      if (atDoor && bus) {
        // Bus-local to world, the same rotation computeRiderWorldPosition uses.
        const cos = Math.cos(bus.rotation.y);
        const sin = Math.sin(bus.rotation.y);
        const { x, y, z } = BUS_DOOR_BUTTON_ANCHOR;
        anchor = enterButtonAnchorRef.current.set(
          bus.position.x + (x * cos + z * sin) * BUS_SCALE,
          bus.position.y + y * BUS_SCALE,
          bus.position.z + (-x * sin + z * cos) * BUS_SCALE,
        );
      }
      placeFloatingButton(exitBusButton, anchor, 'GET OFF');
    }
    const talkButton = control.talkButton;
    if (talkButton) {
      // Down on the floor beside the driver, for exactly as long as E would talk.
      let anchor: THREE.Vector3 | null = null;
      if (driverInReachRef.current && !driverDialogueOpenRef.current && bus) {
        const cos = Math.cos(bus.rotation.y);
        const sin = Math.sin(bus.rotation.y);
        const { x, z } = BUS_DRIVER_POSITION;
        const y = BUS_FLOOR_Y + DRIVER_BUTTON_LIFT;
        anchor = enterButtonAnchorRef.current.set(
          bus.position.x + (x * cos + z * sin) * BUS_SCALE,
          bus.position.y + y * BUS_SCALE,
          bus.position.z + (-x * sin + z * cos) * BUS_SCALE,
        );
      }
      placeFloatingButton(talkButton, anchor, 'TALK');
    }
    // The canvas's size as R3F keeps it: reading it off the element after the buttons above
    // were moved would force a layout every frame.
    control.placeTags?.place(state.camera, state.size.width, state.size.height);
    control.gps?.update(time, currentDataRef.current, active.position.x, active.position.z, activeHeading, control.lookFor);


    // Render budget: sampled every frame (cheap), but the near-tier re-scan is
    // throttled — except right after a budget change, where it runs immediately so a
    // slowdown response isn't delayed by up to VISIBILITY_CHECK_INTERVAL_MS. The fog
    // stays put: it follows the skyline, which the budget never pulls in.
    // The frame's real length, not the simulation's `dt`: capped at 50 ms, that read a frame
    // of a third of a second as a twentieth, and its streaks in time never filled. Capped at
    // a second instead, so the one long gap after a hidden tab is still one slow frame.
    // Not behind the loading curtain, whose frames are long for the build and hardly drawn:
    // counted, a phone began play at the lowest quality for a slowness it did not have.
    const budget = renderBudgetRef.current;
    const budgetChanged = !behindCurtain && budget.sample(
      Math.max(0, Math.min(rawDelta, 1) - buildExtraMsRef.current / 1000),
      BUDGET_AIM[control.renderOptions.autoQuality],
    );
    performanceCaptureRef.current.recordFrame(rawDelta * 1000, renderBudgetRef.current.getScale());
    if (budgetChanged) {
      const budgetScale = renderBudgetRef.current.getScale();
      world.setRenderBudgetScale(budgetScale);
      const quality = resolveEffectiveRenderQuality(control.renderOptions, budgetScale);
      sys('render', () => `frame budget moved to ${budgetScale.toFixed(2)}, automatic quality ${AUTO_QUALITY_WORDS[control.renderOptions.autoQuality]}: `
        + `pixel ratio cap ${quality.pixelRatioCap.toFixed(2)}`);
      const shadowMapScaleBefore = appliedQualityRef.current?.shadowMapScale ?? 1;
      if (control.renderOptions.resolution === 'dynamic') applyResolutionRef.current(quality);
      // The rest of what is applied from it (the shadows' recentre) follows at any resolution.
      else appliedQualityRef.current = quality;
      if (quality.shadowMapScale !== shadowMapScaleBefore) {
        applyShadowMapsRef.current(quality);
        // Asked for here: this frame is still to be drawn, and WebGL refuses every draw of a
        // program whose shadow map is not there.
        state.gl.shadowMap.needsUpdate = true;
        shadowNeedsUpdateRef.current = true;
      }
      const post = budgetedPostPass(control.renderOptions, budgetScale);
      postPipelineRef.current().configure(post.postEffects, post.antialias);
    }
    const fog = scene.fog as THREE.FogExp2 | null;
    if (fog) {
      fog.density = THREE.MathUtils.lerp(
        fog.density,
        weatheredFog(fogDensityTargetRef.current, weatherRef.current),
        1 - Math.exp(-dt / FOG_TAU),
      );
    }
    if (control.cameraMode !== 'freecam' && (budgetChanged || time - lastVisibilityCheckRef.current > VISIBILITY_CHECK_INTERVAL_MS)) {
      lastVisibilityCheckRef.current = time;
      // Prioritize the local street layer (pavements, crossings, rail sleepers) right after
      // a teleport or resume outside it so a near-tier building check cannot preempt it.
      if (!world.streetLayerCoversAnchor()) world.updateStreetDetail({ incremental: true });
      world.updateVisibleBuildings({ incremental: true });
      // The lamps, pavements and the rest of the street follow the player between streamed
      // snapshots, and are dropped behind them (ThreeWorld.updateStreetDetail).
      world.updateStreetDetail({ incremental: true });
    }

    control.speed = (currentlyRiding ? busSpeedRef.current : Math.abs(velocityRef.current)) * 3.6;
    control.position.x = active.position.x;
    control.position.z = active.position.z;
    control.height = active.position.y;
    control.heading = cameraSubject.heading;
    control.vehicleKind = control.mode === 'vehicle' ? activeVehicleRef.current?.kind ?? null : null;
    {
      // What the room needs of the vehicle: its tilt and model while driven, where it stands once left.
      const driven = control.mode === 'vehicle' ? activeVehicleRef.current : null;
      const self = control.multiplayer?.selfId ?? null;
      let ride: RidePose | null = null;
      if (driven) {
        lastDrivenRef.current = driven;
        const tilt = bodyTilt(driven.body.quaternion);
        control.pitch = tilt.pitch;
        control.roll = tilt.roll;
        control.vehicleVariant = trafficVariant(driven);
        control.parked = null;
        const seat = driverSeat(driven);
        if (self && seat) {
          ride = {
            owner: self, name: 'you', kind: driven.kind, variant: control.vehicleVariant,
            x: driven.body.position.x, y: driven.body.position.y, z: driven.body.position.z,
            h: control.heading, p: tilt.pitch, l: tilt.roll, driver: seat, capacity: vehicleCapacity(driven),
          };
        }
      } else {
        control.pitch = 0;
        control.roll = 0;
        control.vehicleVariant = null;
        const left = lastDrivenRef.current;
        if (!left || left.wrecked) {
          lastDrivenRef.current = null;
          control.parked = null;
        } else {
          const tilt = bodyTilt(left.body.quaternion);
          control.parked = {
            kind: left.kind, variant: trafficVariant(left),
            x: left.body.position.x, y: left.body.position.y, z: left.body.position.z,
            h: bodyHeading(left.body), p: tilt.pitch, l: tilt.roll,
          };
        }
      }
      control.seating = self ? { id: self, ride, seat: control.seat } : null;
      // Leaving the room leaves the seat: nobody is there to be sat beside.
      if (control.seat && !self) leaveSeatRef.current(null);
    }

    // Exponentially smoothed so the readout settles on what the frame rate actually is
    // instead of chasing the jitter of any single frame.
    // The frame's real length, not `dt`: capped at 50 ms, that never read under 20 fps, which
    // is just where the number matters. Its length is smoothed rather than its rate, or a
    // few quick frames among slow ones read as a frame rate nobody saw.
    if (rawDelta > 0) {
      const seconds = Math.min(rawDelta, 1);
      frameSecondsRef.current = frameSecondsRef.current === 0
        ? seconds
        : frameSecondsRef.current + (seconds - frameSecondsRef.current) * Math.min(1, seconds * 3);
    }

    if (Math.floor(time / 250) !== Math.floor((time - dt * 1000) / 250)) {
      const busModel = busModelRef.current;
      const currentData = currentDataRef.current;
      // Keep the streets sparsely parked with ambient cars (trafficVehicles.ts).
      streamTrafficRef.current(time, active.position);
      // And boats at the quays (boatField.ts).
      streamBoatsRef.current(time, active.position);
      if (bus && busModel && isBusShown(busModel) && currentData && time - lastBusDisplayAtRef.current >= 250) {
        lastBusDisplayAtRef.current = time;

        // The saloon sign reads the street the bus is on right now, and counts down the
        // distance still to run. Resolved every tick rather than once at departure
        // because both change continuously — and held at its last value between label
        // points (see lastBusStreetRef), since a long way carries one label per tile and
        // a sign that blanked out in between would spend most of the ride blank.
        const street = resolveCurrentStreet(bus.position, currentData.roads, currentData.names ?? currentData.labels);
        if (street) lastBusStreetRef.current = street;
        const profile = busProfileRef.current;
        setBusNextStop(
          busModel,
          lastBusStreetRef.current ?? STREET_FALLBACK,
          profile ? Math.max(0, profile.length - busTraveledRef.current) : null,
        );

        // The blind on the front of the bus faces the street, so it carries what a
        // waiting passenger needs: where this service terminates. Held the same way, and
        // for the same reason, as the street above — plus one of its own, that the road
        // the destination sits on may not have streamed in yet when the ride began.
        const path = busPathRef.current;
        const destination = path?.length ? path[path.length - 1] : null;
        const destinationName = destination
          && resolveCurrentStreet(destination, currentData.roads, currentData.names ?? currentData.labels);
        if (destinationName) lastBusDestinationRef.current = destinationName;
        setBusDisplayText(busModel, lastBusDestinationRef.current ?? DESTINATION_FALLBACK);
      }
      callbacksRef.current.onSpeed(control.speed);
      callbacksRef.current.onFps(
        frameSecondsRef.current > 0 ? 1 / frameSecondsRef.current : 0,
        renderBudgetRef.current.getScale(),
      );
      if (currentData) {
        const area = areaTrackerRef.current.update({
          point: active.position,
          street: resolveCurrentStreet(active.position, currentData.roads, currentData.names ?? currentData.labels),
          districts: currentData.districts,
          isWaterAt,
          time,
        });
        if (area !== lastAreaRef.current) {
          lastAreaRef.current = area;
          callbacksRef.current.onArea(area);
        }
      }
      // From the camera in freecam, which has left the player somewhere behind.
      control.placeTags?.refresh(
        labelsRef.current,
        control.cameraMode === 'freecam' ? state.camera.position : active.position,
        lastAreaRef.current,
        state.camera,
        (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndexRef.current),
        control.lookFor,
        control.gpsElement,
      );
      if (bus && busModelRef.current && isBusShown(busModelRef.current)) {
        setBusProximity(
          busModelRef.current,
          rankNearbyPlaces(labelsRef.current, active.position.x, active.position.z, activeHeading),
        );
      }
    }

    if (control.cameraMode !== 'freecam' && activeSourceRef.current === 'maplibre' && time - lastStreamCheckRef.current > STREAM_CHECK_INTERVAL_MS) {
      lastStreamCheckRef.current = time;

      // A route already known in full is a line, not a point ahead of the camera:
      // once the bus is actually running it, fetch the ribbon it is going to cross next,
      // a leg at a time, rather than the disc the free-roam prediction below uses when
      // there is no route to follow.
      const ridingTraveling = currentlyRiding
        && (currentPhase === 'driving' || currentPhase === 'braking')
        && !!busPath
        && !!busProfile;

      if (ridingTraveling) {
        const leg = nextRideCorridorLeg(
          busPath!,
          busTraveledRef.current,
          busCorridorFetchedAtRef.current,
          BUS_CORRIDOR_RESTREAM_METERS,
          BUS_CORRIDOR_LOOKAHEAD_METERS,
        );
        if (leg) {
          sys('stream', () => `bus route: fetching the corridor from ${spot(leg.from)} to ${spot(leg.to)}`);
          busCorridorFetchedAtRef.current = busTraveledRef.current;
          loadWorldRef.current('maplibre', localToLngLat(WORLD_ORIGIN, leg.to), true, {
            from: localToLngLat(WORLD_ORIGIN, leg.from),
            to: localToLngLat(WORLD_ORIGIN, leg.to),
            padMeters: BUS_CORRIDOR_PAD_METERS,
          });
        }
      } else {
        // Further ahead the faster the player goes, as the world is built (streamLeadMeters):
        // the snapshot is fetched round where its roads will be built round.
        const speed = groundSpeedRef.current.speed();
        const aheadDistance = STREAM_AHEAD_DISTANCE + streamLeadMeters(speed);
        const streamPos = active.position;
        const streamHeading = activeHeading;
        const focusX = streamPos.x + Math.sin(streamHeading) * aheadDistance;
        const focusZ = streamPos.z + Math.cos(streamHeading) * aheadDistance;
        const streamState = () => ({
          anchor: { x: streamAnchorRef.current.x, z: streamAnchorRef.current.y }, position: restreamPositionRef.current, centre: restreamCentreRef.current,
        });

        if (shouldRestream(
          streamState(),
          { x: streamPos.x, z: streamPos.z },
          { x: focusX, z: focusZ },
        )) {
          // The preload's centre when it is near enough to stand for this one: a centre a
          // few metres off is a different key, and a snapshot loaded from scratch.
          const preloaded = preloadCenterRef.current;
          const center = preloaded && Math.hypot(preloaded.x - focusX, preloaded.z - focusZ) <= PRELOAD_SNAP_DISTANCE
            ? preloaded
            : { x: focusX, z: focusZ };
          sys('stream', () => `restream: the point ${Math.round(aheadDistance)} m ahead is `
            + `${Math.round(streamAnchorRef.current.distanceTo(new THREE.Vector2(focusX, focusZ)))} m from the last stream's, loading round ${spot(center)}`
            + (center === preloaded ? ' (the preload\'s)' : ''));
          streamAnchorRef.current.set(focusX, focusZ);
          restreamPositionRef.current = { x: streamPos.x, z: streamPos.z };
          restreamCentreRef.current = { x: center.x, z: center.z };
          loadWorldRef.current('maplibre', localToLngLat(WORLD_ORIGIN, center), true);
          // The preload below is for the restream after this one.
          preloadCenterRef.current = null;
        }

        // Only while the player is going somewhere: standing still, the heading points at
        // nothing in particular (the title screen faces a view, not a road), and the snapshot
        // ahead would be fetched, with its ground, for a direction the player may never take.
        // While a streamed world builds too: at speed one always is, and the preload waiting
        // for it to finish left each restream to fetch its own snapshot from scratch.
        const streamedLoad = !worldReadyRef.current && lastLoadRef.current?.streaming === true && drawWorldRef.current;
        if ((worldReadyRef.current || streamedLoad) && renderBudgetRef.current.getScale() >= 0.75) {
          // The next restream's own centre, if the player keeps on as they are going: so the
          // restream finds its snapshot loaded (or loading) under the very same key.
          const toGo = metresToRestream(streamState(), { x: streamPos.x, z: streamPos.z }, { x: focusX, z: focusZ });
          const predicted = predictStreamCenter(
            { x: streamPos.x, z: streamPos.z },
            streamHeading,
            aheadDistance + toGo + speed * STREAM_CHECK_INTERVAL_MS / 2_000,
          );
          const predictedLngLat = localToLngLat(WORLD_ORIGIN, predicted);
          const preloadGround = groundGridFor(controlRef.current.renderOptions);
          const predictedKey = snapshotCacheKey(worldCacheKey('maplibre', predictedLngLat), preloadGround);
          const due = shouldPreload(toGo, speed, predicted, predictedCenterRef.current, preloadCenterRef.current);
          predictedCenterRef.current = predicted;
          // Kept even when it is cached already (a lap of the same streets), for the
          // restream to load the cached one rather than its own centre from scratch.
          if (due) preloadCenterRef.current = predicted;
          if (
            due &&
            predictedKey !== lastPreloadKeyRef.current &&
            !worldDataCacheRef.current.has(predictedKey)
          ) {
            lastPreloadKeyRef.current = predictedKey;
            sys('stream', () => `preloading the snapshot ahead at ${spot(predicted)}`);
            preloadControllerRef.current?.abort();
            const controller = new AbortController();
            preloadControllerRef.current = controller;
            const provider = createMapLibreProvider();
            void worldDataCacheRef.current.load(
              predictedKey,
              // The cache hands this snapshot to the next foreground load as it is, so it
              // has to carry its ground as resolveWorldData's do.
              signal => {
                const withElevation = preloadGround !== null
                  ? startSnapshotElevation(WORLD_ORIGIN, predictedLngLat, WORLD_DATA_RADIUS.terrain, undefined, signal, preloadGround)
                  : async (data: WorldData) => data;
                return provider.load(
                  predictedLngLat,
                  WORLD_DATA_RADIUS,
                  signal,
                  WORLD_ORIGIN,
                ).then(data => {
                  if (!hasMapData(data)) {
                    throw new Error('Preloaded world source returned insufficient map data');
                  }
                  return withElevation(data);
                });
              },
              controller.signal,
            ).catch(() => {
              // Preload is opportunistic. Foreground loading owns user-visible errors.
            });
          }
        }
      }
    }
  });

  /** The scene to the screen, through the post pass when any of its options is on. On the
   * same clock as setAnimationTime, so the grain is a function of it like the rest. */
  const drawFrame = (state: { gl: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.Camera; clock: THREE.Clock }) => {
    worldRef.current?.drawShadowOutlines(state.gl);
    const post = postRef.current;
    if (post?.active()) post.render(state.scene, state.camera, state.clock.elapsedTime);
    else state.gl.render(state.scene, state.camera);
  };

  // The frame's draw, after the frame above (R3F runs callbacks in priority order). Taking a
  // priority hands the drawing over from R3F, which draws by itself only while no callback
  // has one; this one draws what R3F drew, unless a world is loading under the curtain.
  useFrame((state) => {
    if (disposedRef.current || frameHeldRef.current) return;
    if (!drawWorldRef.current) {
      // A world filling in over its ground is drawn, but sparingly (PREVIEW_FRAME_INTERVAL_MS).
      if (!groundShownRef.current) return;
      const now = performance.now();
      if (now - lastPreviewFrameAtRef.current < previewFrameGapRef.current) return;
      drawFrame(state);
      // Waited out, so the gap below is set from what the frame really cost: render() only
      // queues the draw, a few milliseconds whatever it holds, and finish() does not wait in
      // Chrome. Unmeasured, preview frames went on being queued four a second at 100-1000 ms
      // of SwiftShader each; the GPU process fell behind, the page got eight animation frames
      // a second and the build a pump per frame, and the first load took 18-25 s for 2.6 s of
      // build (Nacka, 2026-12-09). A pixel read back cannot come before the frame is done.
      const gl = state.gl.getContext();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, previewProbe);
      const end = performance.now();
      lastPreviewFrameAtRef.current = end;
      // The first frame to draw a layer the preview has just gained also pays its buffers'
      // upload and, under SwiftShader, its draw routines' compile (1-3 s against 120 ms
      // after): paid once, and otherwise by the first frame after the commit. Spaced by that,
      // the next frame came after the build was done. So one frame more soon, which is the
      // frame's own cost, and the share from there.
      const calls = state.gl.info.render.calls;
      const gained = calls !== previewCallsRef.current && !previewGainedRef.current;
      previewCallsRef.current = calls;
      previewGainedRef.current = gained;
      previewFrameGapRef.current = gained
        ? PREVIEW_FRAME_INTERVAL_MS
        : Math.max(PREVIEW_FRAME_INTERVAL_MS, (end - now) / PREVIEW_DRAW_SHARE);
      return;
    }
    if (speedTestRef.current.left() === 0) {
      const context = state.gl.getContext() as WebGL2RenderingContext;
      const result = speedTestRef.current.finish();
      if (result) speedTestAfterRef.current = { result, probe: createDrawProbe(scene, context), done: false };
    }
    const after = speedTestAfterRef.current;
    if (after && !after.done) {
      after.done = after.probe.step(() => drawFrame(state));
      return;
    }
    speedTestRef.current.beginDraw();
    programPrimerRef.current?.pump(FRAME_PRIME_BUDGET_MS, false);
    const gate = programGateRef.current;
    if (gate) gate.draw(scene, () => drawFrame(state));
    else drawFrame(state);
    speedTestRef.current.endDraw(state.gl.info.render.calls, state.gl.info.render.triangles);
  }, 1);

  useEffect(() => {
    const updateKeyboard = () => {
      control.input.setSourceState('keyboard', keyboardToInput(keysRef.current, control.cameraMode === 'freecam'));
    };
    const keyDown = (event: KeyboardEvent) => {
      // A chord is the browser's (Ctrl+S, Cmd+D), and on macOS a key pressed with Cmd down
      // never sends its keyup, so one let in here would walk the player on forever.
      if (isShortcutChord(event) || isTextEntryTarget(event.target)) return;
      keysRef.current.add(event.key.toLowerCase());
      updateKeyboard();
    };
    const keyUp = (event: KeyboardEvent) => {
      keysRef.current.delete(event.key.toLowerCase());
      // The same macOS rule for keys already held when Cmd went down: their keyups are
      // swallowed until it comes up, so nothing still in the set can be trusted to be held.
      if (event.key === 'Meta') keysRef.current.clear();
      updateKeyboard();
    };
    const releaseKeyboard = () => {
      keysRef.current.clear();
      control.input.releaseSource('keyboard');
    };
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('blur', releaseKeyboard);
    document.addEventListener('visibilitychange', releaseKeyboard);
    return () => {
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('blur', releaseKeyboard);
      document.removeEventListener('visibilitychange', releaseKeyboard);
    };
  }, [control]);

  return (
    <>
      <hemisphereLight ref={ambientRef} args={[0xd9f0ff, 0x49513e, 2.4]} />
      <directionalLight
        ref={sunRef}
        castShadow
        color={0xfff0cf}
        intensity={3.2}
        // A ±280 unit frustum spread only 2048 texels that thin, coarse enough to look
        // jagged on anything nearby (like the car). Tightening it to what's actually
        // needed around the car (it recenters every frame — see useFrame's
        // sun.position line) roughly quadruples the effective texel density.
        shadow-mapSize={[4096, 4096]}
        shadow-camera-left={-130}
        shadow-camera-right={130}
        shadow-camera-top={130}
        shadow-camera-bottom={-130}
        shadow-camera-near={SHADOW_CAMERA_NEAR}
        shadow-camera-far={SHADOW_CAMERA_FAR}
        shadow-bias={-0.0003}
        shadow-normalBias={0.04}
        // Radius of the PCF sampling disk in shadow-map texels — see SHADOW_QUALITY,
        // which overwrites this per tier the moment render options are applied.
        shadow-radius={4}
      />
    </>
  );
}

/**
 * PCFShadowMap. Not PCFSoftShadowMap, which this Three.js version deprecated and
 * silently maps onto PCFShadowMap anyway (logging a warning on the first shadow
 * render), and no longer VSM.
 *
 * VSM was chosen when PCFShadowMap still meant a fixed 3x3 kernel with hard edges, but
 * it is the direct cause of the striped, wavy shadows: its softness comes from a
 * separable *box* blur over the depth moments, so every shadow's penumbra is quantised
 * into bands of constant width, and Chebyshev's variance test turns any receiver at a
 * shallow angle to the sun (roads, ground, long flat roofs — most of this scene) into
 * a ripple of alternating light and dark. Those two together are exactly the "stripy
 * and wavy where it should just blend" look, and no amount of bias tuning removes them
 * because they are inherent to filtering depth moments rather than depth comparisons.
 *
 * PCFShadowMap in this version is a 5-tap Vogel disk scaled by `shadow.radius` texels,
 * with the sampling pattern rotated per pixel by interleaved-gradient noise on top of
 * hardware 2x2 comparison filtering. It is genuinely soft, and because the kernel is
 * dithered rather than fixed, its error shows up as fine noise that the neighbouring
 * pixels average out instead of as coherent bands.
 *
 * Passed to <Canvas shadows={...}> rather than set imperatively (e.g. in onCreated) —
 * react-three-fiber's own Canvas wrapper re-applies its `shadows` prop (defaulting to
 * `{enabled: false, type: PCFSoftShadowMap}` when the prop is omitted) via an internal
 * effect that runs on *every* Canvas re-render, with no dependency array. An
 * imperative one-time mutation would keep getting silently overwritten back to that
 * default the next time anything causes TerminalVelocityScene to re-render — this constant,
 * passed through reactive `shadows` state (see shadowsEnabled below), is instead the
 * single source of truth R3F itself keeps reapplying, so every reapplication is a
 * harmless no-op instead of a regression.
 */
const SHADOW_CONFIG = { type: WORLD_SHADOW_MAP_TYPE };

function TerminalVelocityScene({
  control,
  callbacks,
  onReady,
}: {
  control: RuntimeControl;
  callbacks: Pick<RuntimeOptions, 'onStatus' | 'onSpeed' | 'onFps' | 'onArea' | 'onMode' | 'onCameraMode' | 'onHint' | 'onSpeech' | 'onDriverDialogue' | 'onStamina' | 'onPickup' | 'onVehicleKind' | 'onHeadlights' | 'onAutoDrive' | 'onAboard' | 'onOpeningHold' | 'onWakeUpKey' | 'onPhoneFound' | 'onGpsFound' | 'onInspection' | 'onCombat' | 'onCombatSound' | 'onRainSound' | 'onPlaceMemory' | 'onInventory' | 'onRvStore' | 'onCabinStation' | 'onFuel' | 'onOpeningReady'>;
  onReady: (api: SceneApi) => void;
}) {
  const [shadowsEnabled, setShadowsEnabled] = useState(true);
  /** The frame's pixel ratio, once WorldScene has sized it for the quality (see its
   * applyResolution); R3F's own device range until then. */
  const [canvasDpr, setCanvasDpr] = useState<number | [number, number]>([1, 2]);
  return (
    <>
      <Canvas
        gl={createWorldRenderer}
        dpr={canvasDpr}
        camera={{ fov: DEFAULT_CAMERA_SETTINGS.fov, near: 0.1, far: WORLD_CAMERA_FAR }}
        shadows={shadowsEnabled ? SHADOW_CONFIG : false}
        onCreated={({ gl }) => {
          // Tone mapping, exposure and filtering only: the shadow type stays with the
          // reactive `shadows` prop above, which R3F re-applies on every render.
          configureWorldOutput(gl);
          // "Baking": the shadow pass only re-renders on demand (needsUpdate, set from
          // useFrame's recentre check in WorldScene) rather than every frame. R3F's own
          // effect for the `shadows` prop only ever touches shadowMap.enabled/type (see
          // the SHADOW_CONFIG comment below), never autoUpdate, so this survives every
          // later re-render of <Canvas> untouched — a one-time toggle, not a per-frame
          // fight with R3F. needsUpdate starts true so the first frame still renders.
          gl.shadowMap.autoUpdate = false;
          gl.shadowMap.needsUpdate = true;
          // The lamp lights' shadow cameras see only the bodies that move; without this
          // three ignored that and drew the whole near city into each of their maps.
          installLayeredShadowPasses(gl.shadowMap);
          installDrawOrder(gl);
          // Over the layered passes: the sun's map keeps the still city's depth between the
          // frames when only bodies moved (layeredShadowPasses.ts).
          installStaticShadowCache(gl);
        }}
      >
        <WorldScene
          control={control}
          callbacks={callbacks}
          setShadowsEnabled={setShadowsEnabled}
          setCanvasDpr={setCanvasDpr}
          onReady={onReady}
        />
        <RemotePlayersLayer
          getClient={() => control.multiplayer}
          getLocalState={() => localPeerState(control)}
          getLocalSeating={() => control.seating}
          onBoard={(board) => { control.board = board; }}
        />
      </Canvas>
    </>
  );
}

export function createTerminalVelocityRuntime({
  host, onStatus, onSpeed, onFps, onArea, onMode, onCameraMode, onHint, onSpeech, onDriverDialogue,
  onStamina, onPickup, onVehicleKind, onHeadlights, onAutoDrive, onAboard, onOpeningHold, onWakeUpKey, onPhoneFound, onGpsFound, onInspection, onCombat, onCombatSound, onRainSound,
  onPlaceMemory, onInventory, onRvStore, onCabinStation, onFuel, onOpeningReady, initialStamina, initialPlaces, initialInventory, initialRvStore, startPlace,
  onMultiplayer, onChat,
}: RuntimeOptions): TerminalVelocityRuntime {
  const place = startPlace ?? WORLD_ORIGIN;
  const start = { place, point: lngLatToLocal(WORLD_ORIGIN, place) };
  const control: RuntimeControl = {
    openingRideAsked: false,
    start,
    source: 'maplibre',
    renderOptions: { ...DEFAULT_RENDER_OPTIONS },
    cameraMode: 'chase',
    camera: { ...DEFAULT_CAMERA_SETTINGS },
    timeOfDay: DEFAULT_TIME_OF_DAY,
    weather: { choice: 'fair', seed: 0, day: 0 },
    speed: 0,
    // The start until the first frame writes a real one, which puts an early caller there
    // rather than nowhere — see getPlayerLngLat.
    position: { ...start.point },
    height: 0,
    heading: 0,
    vehicleKind: null,
    pitch: 0,
    roll: 0,
    vehicleVariant: null,
    parked: null,
    seat: null,
    incomingHits: [],
    seating: null,
    board: null,
    mode: 'car',
    multiplayer: null,
    inspectorEnabled: false,
    flashlight: false,
    enterButton: null,
    exitBusButton: null,
    talkButton: null,
    placeTags: null,
    lookFor: null,
    // Not until App says so: lying on the plaza before App has read the saved story would
    // let a player who already has it pick it up again.
    phonePickupAvailable: false,
    gpsPickupAvailable: false,
    gps: null,
    gpsElement: null,
    gpsRoute: null,
    gpsSpan: 'mid',
    inspectorPointer: null,
    inspectorMoved: false,
    inspectorHold: null,
    inspectorRelease: false,
    blobPointer: null,
    blobControlScheme: 'direct',
    character: DEFAULT_CHARACTER,
    input: createPlayerInputController(),
    lookDelta: { x: 0, y: 0 },
    inputPaused: false,
    titleShown: false,
    initialStamina: initialStamina ?? null,
    trigger: false,
    enemies: false,
    weaponRequests: [],
    inventoryRequests: [],
    refuelRequested: false,
    leaveStationRequested: false,
    initialRvStore: initialRvStore ?? null,
    initialInventory: initialInventory ?? null,
    initialPlaces: initialPlaces ?? null,
  };
  // Every callback listed: onSpeech, once left out, threw from inside the frame loop at a
  // pill's first line, and onStamina would at the first frame.
  const callbacks = {
    onStatus, onSpeed, onFps, onArea, onMode, onCameraMode, onHint, onSpeech, onDriverDialogue,
    onStamina, onPickup, onVehicleKind, onHeadlights, onAutoDrive, onAboard, onOpeningHold, onWakeUpKey, onPhoneFound, onGpsFound, onInspection, onCombat, onCombatSound, onRainSound,
    onPlaceMemory, onInventory, onRvStore, onCabinStation, onFuel, onOpeningReady,
  };
  const performanceCaptureStart = createDeferredPerformanceCaptureStart();
  let sceneApi: SceneApi | null = null;
  let reactRoot: Root | null = null;

  // Both creation and disposal are deferred by one microtask, not just disposal —
  // under StrictMode's dev-only double-invoke (mount → cleanup → mount, all
  // synchronous within one flush), a synchronous createRoot(host) here plus a
  // deferred-only unmount() would let the *second* createTerminalVelocityRuntime call's
  // createRoot(host) run before the first instance's deferred unmount had executed —
  // two roots on the same container, which React rejects ("You are calling
  // ReactDOMClient.createRoot() on a container that has already been passed to
  // createRoot() before"). Deferring both by a microtask preserves call order (JS
  // microtasks are FIFO), so this instance's create always finishes — and, if
  // disposed, its unmount always completes — before a subsequent instance's create
  // runs on the same host.
  queueMicrotask(() => {
    reactRoot = createRoot(host);
    reactRoot.render(
      <TerminalVelocityScene
        control={control}
        callbacks={callbacks}
        onReady={(api) => {
          sceneApi = api;
          // Replay whatever's already been set — covers calls made before this fired.
          api.applyRenderOptions(control.renderOptions);
          api.applySource(control.source);
          api.applyTimeOfDay(control.timeOfDay);
          performanceCaptureStart.replay(api.startPerformanceCapture);
        }}
      />,
    );
  });

  return {
    setSource(source) {
      control.source = source;
      sceneApi?.applySource(source);
    },
    setRenderOptions(options) {
      const previous = control.renderOptions;
      control.renderOptions = options;
      if (onlyLiveOptionsChanged(options, previous)) {
        sceneApi?.applyLiveOptions(options, previous);
        return;
      }
      sceneApi?.applyRenderOptions(options);
    },
    setCameraMode(mode) {
      // Switchable during a ride too: chase follows the rider in the cabin and
      // cinematic frames the bus from outside. Route through sceneApi when mounted so
      // freecam seeding/reset and cinematic blend state stay in sync.
      if (sceneApi) sceneApi.applyCameraMode(mode);
      else control.cameraMode = mode;
    },
    setCameraSettings(settings) {
      control.camera = settings;
    },
    setTimeOfDay(hours) {
      control.timeOfDay = hours;
      sceneApi?.applyTimeOfDay(hours);
    },
    setWeather(weather) {
      control.weather = weather;
      sceneApi?.applyTimeOfDay(control.timeOfDay);
    },
    startPerformanceCapture() {
      performanceCaptureStart.request(() => sceneApi?.startPerformanceCapture());
    },
    snapshotPerformanceCapture() {
      return sceneApi?.snapshotPerformanceCapture() ?? null;
    },
    stopPerformanceCapture() {
      performanceCaptureStart.clear();
      return sceneApi?.stopPerformanceCapture() ?? null;
    },
    startSpeedTest(seconds) {
      sceneApi?.startSpeedTest(seconds);
    },
    isWorldSettled: () => sceneApi?.isWorldSettled() ?? false,
    isAtWheel: () => sceneApi?.isAtWheel() ?? false,
    speedTestLeft: () => sceneApi?.speedTestLeft() ?? null,
    finishSpeedTest: () => sceneApi?.finishSpeedTest() ?? null,
    getSpeed: () => control.speed,
    getPlayerLngLat: () => localToLngLat(WORLD_ORIGIN, control.position),
    getPlayerHeading: () => control.heading,
    teleportTo(lng, lat, vehicleHeading) {
      return sceneApi?.applyTeleport(lng, lat, vehicleHeading) ?? false;
    },
    spawnRandomPlace() {
      return sceneApi?.applySpawnRandomPlace() ?? false;
    },
    startBusRide(path, signalStops) {
      // The optional call is the sceneApi-is-still-null case, which is a real
      // possibility rather than defensive coding: the scene mounts a microtask after
      // this runtime is handed to App.tsx, so an early call has nothing to start on.
      sceneApi?.applyStartBusRide(path, signalStops);
    },
    stopBusRide() {
      sceneApi?.applyStopBusRide();
    },
    startAutoDrive(path, signalStops) {
      return sceneApi?.applyStartAutoDrive(path, signalStops) ?? false;
    },
    stopAutoDrive() {
      sceneApi?.applyStopAutoDrive();
    },
    leaveOpeningRide() {
      return sceneApi?.applyLeaveOpeningRide() ?? false;
    },
    startOpeningRide() {
      if (sceneApi) return sceneApi.applyStartOpeningRide();
      if (control.openingRideAsked) return false;
      control.openingRideAsked = true;
      return true;
    },
    resetProgress() {
      // What a scene still mounting starts from.
      control.initialStamina = null;
      control.initialPlaces = null;
      control.initialInventory = null;
      control.initialRvStore = null;
      sceneApi?.applyResetProgress();
    },
    boardNewVehicle(kind) {
      return sceneApi?.applyBoardNewVehicle(kind) ?? Promise.resolve(false);
    },
    toggleVehicle() {
      sceneApi?.applyToggleVehicle();
    },
    closeDriverDialogue() {
      sceneApi?.applyCloseDriverDialogue();
    },
    hearDriverErrand() {
      sceneApi?.applyHearDriverErrand();
    },
    spawnCar() {
      return sceneApi?.applySpawnCar() ?? false;
    },
    spawnModel(model) {
      // Rejects rather than resolving to a sentinel when the scene is not up yet: a
      // caller awaiting a spawn needs to hear that it did not happen.
      if (!sceneApi) return Promise.reject(new Error('scene not ready'));
      return sceneApi.applySpawnModel(model);
    },
    clearSpawnedModels() {
      return sceneApi?.applyClearSpawnedModels() ?? 0;
    },
    tipLastSpawnedModel() {
      return sceneApi?.applyTipLastSpawnedModel() ?? null;
    },
    toggleBlobForm() {
      sceneApi?.applyToggleBlobForm();
    },
    spawnVehicle(kind, modelIndex) {
      return sceneApi?.applySpawnVehicle(kind, modelIndex) ?? Promise.resolve(false);
    },
    summonHorse() {
      return sceneApi?.applySummonHorse() ?? Promise.resolve(false);
    },
    clearVehicles() {
      return sceneApi?.applyClearVehicles() ?? 0;
    },
    addLookDelta(dx, dy) {
      control.lookDelta.x += dx;
      control.lookDelta.y += dy;
    },
    setBlobPointer(clientX, clientY) {
      control.blobPointer = { x: clientX, y: clientY };
    },
    releaseBlobPointer() {
      control.blobPointer = null;
    },
    setBlobControlScheme(scheme) {
      control.blobControlScheme = scheme;
    },
    setCharacter(id) {
      control.character = id;
      sceneApi?.applyCharacter(id);
    },
    setFlashlight(on) {
      control.flashlight = on;
    },
    setSystemLog(on) {
      setSystemLogging(on);
    },
    setEnterButton(element) {
      control.enterButton = element;
    },
    setExitBusButton(element) {
      control.exitBusButton = element;
    },
    setTalkButton(element) {
      control.talkButton = element;
    },
    setPlaceTags(element) {
      control.placeTags = element ? createPlaceTagLayer(element) : null;
    },
    setLookFor(targets) {
      control.lookFor = targets;
    },
    setPhonePickupAvailable(available) {
      control.phonePickupAvailable = available;
    },
    setGpsPickupAvailable(available) {
      control.gpsPickupAvailable = available;
    },
    setGps(element) {
      control.gpsElement = element;
      control.gps = element && createGpsScreen(element);
      control.gps?.setRoute(control.gpsRoute);
      control.gps?.setSpan(control.gpsSpan);
    },
    setGpsRoute(path) {
      control.gpsRoute = path;
      control.gps?.setRoute(path);
    },
    setGpsSpan(span) {
      control.gpsSpan = span;
      control.gps?.setSpan(span);
    },
    setInspectorEnabled(enabled) {
      control.inspectorEnabled = enabled;
      control.inspectorHold = null;
      if (!enabled) onInspection(null);
    },
    setInspectorPointer(clientX, clientY) {
      control.inspectorPointer = { x: clientX, y: clientY };
      control.inspectorMoved = true;
    },
    holdInspection(clientX, clientY) {
      control.inspectorHold = { x: clientX, y: clientY };
    },
    releaseInspection() {
      control.inspectorRelease = true;
    },
    retryWorldLoad() {
      sceneApi?.retryWorldLoad();
    },
    setInputSourceState(source, state) {
      control.input.setSourceState(source, state);
    },
    releaseInputSource(source) {
      control.input.releaseSource(source);
    },
    selectWeapon(kind) {
      control.weaponRequests.push(kind);
    },
    cycleWeapon() {
      control.weaponRequests.push('cycle');
    },
    toggleScope() {
      control.weaponRequests.push('scope');
    },
    setTrigger(held) {
      control.trigger = held;
    },
    setEnemies(on) {
      control.enemies = on;
    },
    toggleHeadlights() {
      sceneApi?.applyToggleHeadlights();
    },
    setMultiplayer(session) {
      const current = control.multiplayer;
      if (current && session && current.matches(session)) return;
      current?.stop();
      control.multiplayer = null;
      if (!session) {
        if (current) onMultiplayer?.(null);
        return;
      }
      control.multiplayer = new MultiplayerClient({
        ...session,
        toLocal: (lng, lat) => lngLatToLocal(WORLD_ORIGIN, { lng, lat }),
        onChat: (message) => {
          if (control.multiplayer === client) onChat?.(message);
        },
        onHit: (hit) => {
          if (control.multiplayer !== client) return;
          // Taken at the next combat tick, where health lives on the simulation's clock.
          control.incomingHits.push(hit);
        },
        onStatus: (status) => {
          // A client replaced since is still closing its socket; what it says is stale.
          if (control.multiplayer === client) onMultiplayer?.(status);
        },
      });
      const client = control.multiplayer;
      onMultiplayer?.(client.status());
    },
    sendChat: (text) => control.multiplayer?.sendChat(text) ?? false,
    getMultiplayerPeers: () => [...(control.multiplayer?.peers.values() ?? [])].flatMap((peer) => (
      peer.lng === null || peer.lat === null ? [] : [{ id: peer.id, name: peer.name, lng: peer.lng, lat: peer.lat }]
    )),
    useItem(slot) {
      control.inventoryRequests.push({ action: 'use', slot });
    },
    refuel() {
      control.refuelRequested = true;
    },
    dropItem(slot) {
      control.inventoryRequests.push({ action: 'drop', slot });
    },
    storeItem(slot) {
      control.inventoryRequests.push({ action: 'store', slot });
    },
    takeStored(slot) {
      control.inventoryRequests.push({ action: 'take', slot });
    },
    makeRecipe(id) {
      control.inventoryRequests.push({ action: 'make', id });
    },
    leaveCabinStation() {
      control.leaveStationRequested = true;
    },
    setTitleShown(shown) {
      control.titleShown = shown;
    },
    setInputPaused(paused) {
      control.inputPaused = paused;
      if (paused) {
        control.trigger = false;
        control.input.releaseSource('keyboard');
        control.input.releaseSource('touch');
        control.lookDelta.x = 0;
        control.lookDelta.y = 0;
      }
    },
    dispose() {
      control.multiplayer?.stop();
      control.multiplayer = null;
      // Deferred rather than synchronous — see the comment above createRoot(). This
      // also fixes "Attempted to synchronously unmount a root while React was
      // already rendering" (calling unmount() synchronously here fires while the
      // *outer* root, App.tsx's, is still mid-commit under StrictMode).
      queueMicrotask(() => reactRoot?.unmount());
    },
  };
}
