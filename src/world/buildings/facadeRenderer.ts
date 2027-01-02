/**
 * Groups TerminalVelocityFacadeWall records by shared material/profile and instances each
 * group as one THREE.InstancedMesh, so a whole city of facades costs only a
 * handful of draw calls instead of one mesh per wall.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import type { AwningRecord } from './awnings';
import { addBalconies } from './balconies';
import { whenStreetArtTextureReady, type StreetArtRecord } from './streetArt';
import { getOrCreateFacadeMaterial, windowNoiseKey } from './buildingFacade';
import {
  DOORSTEP_LIFT,
  doorstepSurfaces,
  doorstepTreadAt as treadOnDoorstep,
  STOOP_LANDING,
  STOOP_RISER,
  STOOP_TREAD,
  stoopDepth,
  type DoorstepSurface,
} from './doorstep';
import { doorSwatchIndex } from './doorStyle';
import { packFinish } from './facadeFinish';
import { ORNAMENT_BITS, packOrnament, SIGN_PALETTE } from './facadeOrnament';
import { WALL_BASE_SINK, WALL_CORNER_OVERLAP, WALL_OUTWARD_STANDOFF, WALL_TOP_OVERLAP } from './facadeQuad';
import type { TerminalVelocityFacadeBuilding, TerminalVelocityFacadeWall } from './facadeRecords';
import { fasciaKey } from './storefrontFrontage';
import { INSPECTION_USER_DATA_KEY } from '@/world/inspection';
import { WALLS_RENDER_ORDER } from '@/world/render/drawOrder';
import { createSpatialGrid, type SpatialGrid } from '@/world/spatialGrid';
import { withLodFade, type LodFadeUniforms } from '@/world/render/lodFade';
import { parsedColor } from '@/world/render/parsedColor';
import { withFacadeWear } from '@/world/render/wear';

export { WALL_BASE_SINK, WALL_CORNER_OVERLAP, WALL_OUTWARD_STANDOFF, WALL_TOP_OVERLAP };

interface TerminalVelocityFacadeRendererStats {
  buildings: number;
  walls: number;
  batches: number;
  droppedWalls: number;
}

export interface TerminalVelocityFacadeRenderer {
  /** `buildings` in priority order: if they exceed the instance cap, the ones at the
   * end are dropped whole. `signBoards` are the shop bands a neon sign hangs on, by
   * fasciaKey; those are drawn unlettered. */
  replace(buildings: TerminalVelocityFacadeBuilding[], signBoards?: ReadonlySet<string>): void;
  /** `replace`, yielding between batches for a sliced build (buildScheduler). Only for a
   * renderer whose group is not on screen yet: a half-filled set of batches is not a
   * drawable state, which is why threeWorld stages a fresh renderer per rebuild. */
  replaceJob(buildings: TerminalVelocityFacadeBuilding[], signBoards?: ReadonlySet<string>): Generator<void, void, void>;
  /** World height of the tread of a doorstep this renderer drew under (x, z), the
   * highest where two meet, or null where there is none. */
  doorstepTreadAt(x: number, z: number): number | null;
  getStats(): TerminalVelocityFacadeRendererStats;
  dispose(): void;
}

interface FacadeBatch {
  profile: TerminalVelocityFacadeWall['profile'];
  walls: TerminalVelocityFacadeWall[];
}

const DEFAULT_MAX_INSTANCES = 10_000;
/** Walls written into batches between two yields of replaceJob: about a millisecond. */
const WALLS_PER_SLICE = 1_500;
/** Awnings drawn at most, taken in the caller's (nearest-first) building order. Each is
 * one instance of one draw, but each also casts into the shadow map. */
const MAX_AWNINGS = 48;
/** Street-level murals drawn at most, taken nearest-first in one instanced draw. */
const MAX_STREET_ART = 64;
/** Metres proud of the facade quad's own outward standoff so a mural never z-fights the wall. */
const STREET_ART_STANDOFF = 0.025;
/** A doorstep is a metre or so across and is asked about at one point at a time. */
const DOORSTEP_GRID_CELL = 4;
const EMPTY_STATS: TerminalVelocityFacadeRendererStats = {
  buildings: 0,
  walls: 0,
  batches: 0,
  droppedWalls: 0,
};

export function createFacadeRenderer(
  group: THREE.Group,
  options: {
    maxInstances?: number;
    materials?: Map<string, THREE.ShaderMaterial>;
    secondaryDetails?: boolean;
    detailCastShadow?: boolean;
    /** When given, secondary 3D details (awnings, doorsteps, canopies, balconies) are
     * emitted only for buildings whose centre lies within `radius` of `(x, z)`. */
    detailAnchor?: { x: number; z: number; radius: number };
    /** The cross-fade to the skyline its facades dissolve into (lodFade.ts). */
    lodFade?: LodFadeUniforms;
    /** Where the secondary details end, if nearer than the facades; `lodFade` without. */
    detailFade?: LodFadeUniforms;
    /** Whether to use cell-shaded (toon) lighting. */
    celShaded?: boolean;
  } = {},
): TerminalVelocityFacadeRenderer {
  const maxInstances = Math.max(0, Math.floor(options.maxInstances ?? DEFAULT_MAX_INSTANCES));
  // A materials cache passed in from the caller (threeWorld.ts) is externally owned
  // and long-lived across many renderer instances — never disposed here, only ever by
  // its owner. threeWorld.ts now rebuilds the buildings/facades layer far more often
  // than the old ~1s streaming cadence (every camera-frustum/render-budget check, up
  // to 4x/sec — see updateVisibleBuildings), so recompiling every facade shader
  // program from scratch on every such rebuild (as a fresh per-instance Map would)
  // was a real, serious cost — WebGL shader compilation is slow, especially under
  // software rendering, and was observed to pile up into multi-second stalls while
  // driving continuously. Keying by profile (family+scheme+variant), materials are
  // valid to reuse across any rebuild regardless of which buildings/instances end up
  // using them (see getOrCreateFacadeMaterial). When no external cache is passed
  // (e.g. tests constructing a renderer standalone), this renderer owns one itself,
  // still not disposed until this renderer's own final dispose() — mid-lifecycle
  // replace() calls no longer force recompilation either way.
  const materials = options.materials ?? new Map<string, THREE.ShaderMaterial>();
  const ownsMaterials = options.materials === undefined;
  const detailFade = options.detailFade ?? options.lodFade;
  const meshes: THREE.InstancedMesh[] = [];
  const doorstepMaterials = new Map<string, THREE.MeshStandardMaterial>();
  let awningMaterial: THREE.MeshStandardMaterial | null = null;
  let streetArtMaterial: THREE.MeshStandardMaterial | null = null;
  let cancelStreetArtTexture: (() => void) | null = null;
  let stats = { ...EMPTY_STATS };
  let disposed = false;
  /** The doorsteps drawn, as surfaces to stand on: only those, so nothing is stood on
   * that is not on screen. */
  let doorsteps: SpatialGrid<DoorstepSurface> | null = null;
  // Asked every physics tick by each on-foot body, so the query allocates nothing.
  const probe = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let probeX = 0;
  let probeZ = 0;
  let highestTread: number | null = null;
  const visitTread = (surface: DoorstepSurface) => {
    const tread = treadOnDoorstep(surface, probeX, probeZ);
    if (tread !== null && (highestTread === null || tread > highestTread)) highestTread = tread;
  };

  const clear = () => {
    cancelStreetArtTexture?.();
    cancelStreetArtTexture = null;
    for (const mesh of meshes) {
      group.remove(mesh);
      mesh.dispose();
      mesh.geometry.dispose();
    }
    meshes.length = 0;
    doorsteps = null;
  };

  /**
   * Awnings over shop doors and display bays, one instance each and coloured from the
   * shop's own sign swatch. Store doors used to also get a guaranteed real PointLight at
   * the entrance, along with real lights from lit windows and glazed door panes
   * elsewhere in this module — all removed: Three's forward lighting model costs every
   * MeshStandardMaterial fragment in the scene per active light, so no per-building light
   * scales to a whole city regardless of source. Windows, door glass, and shopfronts all
   * keep their own emissive glow from the shader instead.
   */
  const addAwnings = (buildings: TerminalVelocityFacadeBuilding[]): void => {
    const awnings = collectAwnings(buildings).slice(0, MAX_AWNINGS);
    if (awnings.length === 0) return;
    if (!awningMaterial) {
      awningMaterial = new THREE.MeshStandardMaterial({
        // Faded, sun-bleached and dirty canvas over the shop's swatch, not a fresh stripe:
        // nothing on these shopfronts is trying to draw anyone in.
        color: 0x8f8a83,
        map: awningStripes(),
        roughness: 0.85,
        side: THREE.DoubleSide,
      });
      if (detailFade) withLodFade(awningMaterial, detailFade);
    }
    const mesh = new THREE.InstancedMesh(awningGeometry(), awningMaterial, awnings.length);
    mesh.name = 'terminalvelocity-facades:store-awnings';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const matrix = new THREE.Matrix4();
    awnings.forEach((awning, index) => {
      const { wall } = awning;
      const alongX = Math.cos(wall.yaw);
      const alongZ = Math.sin(wall.yaw);
      const offset = awning.centerX - wall.width / 2;
      const baseY = wall.centerY - wall.height / 2;
      matrix.makeBasis(
        new THREE.Vector3(alongX, 0, alongZ).multiplyScalar(awning.width),
        new THREE.Vector3(0, awning.drop, 0),
        new THREE.Vector3(wall.outwardX, 0, wall.outwardZ).multiplyScalar(awning.depth),
      );
      matrix.setPosition(
        wall.centerX + alongX * offset + wall.outwardX * WALL_OUTWARD_STANDOFF * 2,
        baseY + awning.y,
        wall.centerZ + alongZ * offset + wall.outwardZ * WALL_OUTWARD_STANDOFF * 2,
      );
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, parsedColor(SIGN_PALETTE[awning.swatch]));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    meshes.push(mesh);
    group.add(mesh);
  };

  /** Street-level murals (streetArt.ts) drawn in one instanced mesh, hidden until the
   * shared session texture has decoded so no blank white square flashes on first load. */
  const addStreetArt = (buildings: TerminalVelocityFacadeBuilding[]): void => {
    const murals = collectStreetArt(buildings).slice(0, MAX_STREET_ART);
    if (murals.length === 0) return;
    if (!streetArtMaterial) {
      streetArtMaterial = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0,
        alphaTest: 0.35,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      if (detailFade) withLodFade(streetArtMaterial, detailFade);
    }
    const geometry = new THREE.PlaneGeometry(1, 1);
    const mesh = new THREE.InstancedMesh(geometry, streetArtMaterial, murals.length);
    mesh.name = 'terminalvelocity-facades:street-art';
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.visible = streetArtMaterial.map !== null;
    const matrix = new THREE.Matrix4();
    const along = new THREE.Vector3();
    const up = new THREE.Vector3();
    const outward = new THREE.Vector3();
    const standoff = WALL_OUTWARD_STANDOFF + STREET_ART_STANDOFF;
    murals.forEach((mural, index) => {
      const { wall } = mural;
      const alongX = Math.cos(wall.yaw);
      const alongZ = Math.sin(wall.yaw);
      const offset = mural.centerX - wall.width / 2;
      const baseY = wall.centerY - wall.height / 2;
      along.set(alongX, 0, alongZ).multiplyScalar(mural.size);
      up.set(0, mural.size, 0);
      outward.set(wall.outwardX, 0, wall.outwardZ);
      matrix.makeBasis(along, up, outward);
      matrix.setPosition(
        wall.centerX + alongX * offset + wall.outwardX * standoff,
        baseY + mural.bottomY + mural.size / 2,
        wall.centerZ + alongZ * offset + wall.outwardZ * standoff,
      );
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    meshes.push(mesh);
    group.add(mesh);
    if (!mesh.visible) {
      const material = streetArtMaterial;
      cancelStreetArtTexture = whenStreetArtTextureReady((texture) => {
        if (disposed) return;
        if (material.map !== texture) {
          material.map = texture;
          material.needsUpdate = true;
        }
        mesh.visible = true;
      });
    }
  };

  function* replaceJob(
    buildings: TerminalVelocityFacadeBuilding[],
    signBoards?: ReadonlySet<string>,
  ): Generator<void, void, void> {
    if (disposed) throw new Error('Cannot replace a disposed facade renderer');
    clear();

    const batches = new Map<string, FacadeBatch>();
    const accepted: TerminalVelocityFacadeBuilding[] = [];
    let acceptedWalls = 0;
    let droppedWalls = 0;
    // Whole buildings or nothing, in the caller's order — threeWorld passes them
    // nearest-first and has already fitted them to this cap, so this is only a safety
    // net. A cap that cut in mid-building drew a roof over one or two walls, and the
    // caller, seeing a record, never gave that building its box instead.
    const signed = new Set<TerminalVelocityFacadeWall>();
    for (const building of buildings) {
      if (acceptedWalls + building.walls.length > maxInstances) {
        droppedWalls += building.walls.length;
        continue;
      }
      accepted.push(building);
      if (signBoards?.size) {
        building.walls.forEach((wall, wallIndex) => {
          if (signBoards.has(fasciaKey(building.id, wallIndex))) signed.add(wall);
        });
      }
      for (const wall of building.walls) {
        const rendererKey = `${wall.profileKey}:${wall.variant}`;
        const batch = batches.get(rendererKey);
        if (batch) batch.walls.push(wall);
        else batches.set(rendererKey, { profile: wall.profile, walls: [wall] });
      }
      acceptedWalls += building.walls.length;
    }

    // Measured at 17ms in one piece for a city centre's near buildings, most of it the
    // balconies and the batches' attribute fills: a dropped frame on every rebuild of
    // the near tier, so each part is a slice of its own.
    let filled = 0;
    for (const [profileKey, batch] of batches) {
      const mesh = createBatchMesh(profileKey, batch, materials, signed, options.lodFade, options.celShaded);
      meshes.push(mesh);
      group.add(mesh);
      filled += batch.walls.length;
      if (filled >= WALLS_PER_SLICE) {
        filled = 0;
        yield;
      }
    }
    // Structure, not detail: drawn whatever the detail, or a wall on a steep plot floats.
    addFoundations(accepted, group, meshes, doorstepMaterials, options.detailCastShadow !== false, options.lodFade);
    const detailAnchor = options.detailAnchor;
    const detailed = detailAnchor
      ? accepted.filter((building) => buildingWithinAnchor(building, detailAnchor))
      : accepted;
    const withSecondary = options.secondaryDetails !== false;
    // Functional steps/stoops and their walkable tread surfaces are always emitted for near
    // buildings (including Performance preset) so doors lifted onto stoops stay reachable.
    // Decorative canopies, rails, awnings, and balconies stay gated on secondaryDetails.
    yield;
    addDoorsteps(
      detailed,
      group,
      meshes,
      doorstepMaterials,
      options.detailCastShadow !== false,
      withSecondary,
      detailFade,
    );
    const surfaces: DoorstepSurface[] = [];
    for (const building of detailed) {
      for (const wall of building.walls) {
        if (wall.doorstep) surfaces.push(...doorstepSurfaces(wall.doorstep, wall));
      }
    }
    if (surfaces.length) {
      doorsteps = createSpatialGrid(surfaces, (surface) => {
        const reach = Math.hypot(surface.width, surface.depth) / 2;
        return {
          minX: surface.centerX - reach,
          maxX: surface.centerX + reach,
          minZ: surface.centerZ - reach,
          maxZ: surface.centerZ + reach,
        };
      }, { cellMeters: DOORSTEP_GRID_CELL });
    }
    addStreetArt(detailed);
    if (withSecondary) {
      yield;
      addAwnings(detailed);
      yield;
      addBalconies(detailed, group, meshes, doorstepMaterials, options.detailCastShadow !== false, detailFade);
    }
    stats = {
      buildings: accepted.length,
      walls: acceptedWalls,
      batches: batches.size,
      droppedWalls,
    };
  }

  return {
    replace(buildings, signBoards) {
      const job = replaceJob(buildings, signBoards);
      while (!job.next().done) { /* straight through */ }
    },
    replaceJob,
    doorstepTreadAt(x, z) {
      if (!doorsteps) return null;
      probe.minX = probe.maxX = probeX = x;
      probe.minZ = probe.maxZ = probeZ = z;
      highestTread = null;
      doorsteps.forEachNear(probe, visitTread);
      return highestTread;
    },
    getStats() {
      return { ...stats };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      if (ownsMaterials) {
        for (const material of materials.values()) material.dispose();
        materials.clear();
      }
      for (const material of doorstepMaterials.values()) material.dispose();
      doorstepMaterials.clear();
      awningMaterial?.dispose();
      awningMaterial = null;
      streetArtMaterial?.dispose();
      streetArtMaterial = null;
      stats = { ...EMPTY_STATS };
    },
  };
}

function createBatchMesh(
  profileKey: string,
  batch: FacadeBatch,
  materials: Map<string, THREE.ShaderMaterial>,
  signed: ReadonlySet<TerminalVelocityFacadeWall>,
  lodFade?: LodFadeUniforms,
  celShaded?: boolean,
): THREE.InstancedMesh {
  const count = batch.walls.length;
  const geometry = new THREE.PlaneGeometry(1, 1);
  // Four floats to an attribute wherever the data allows: the facade program binds
  // position, uv and the instance matrix's four columns besides these, and WebGL2
  // guarantees only 16 attribute slots in all.
  const wallShapes = addAttribute(geometry, 'aWallShape', count, 4);
  const grids = addAttribute(geometry, 'aGrid', count, 4);
  const windowMetrics = addAttribute(geometry, 'aWindowMetrics', count, 4);
  const facadeParams = addAttribute(geometry, 'aFacadeParams', count, 4);
  // .w of these two carries the wall's ground line, start and end: no attribute slot is left.
  const facadeColors = addAttribute(geometry, 'aFacadeColor', count, 4);
  const doorRects = addAttribute(geometry, 'aDoorRect', count, 4);
  const doorGlass = addAttribute(geometry, 'aDoorGlass', count, 4);
  const doorStyles = addAttribute(geometry, 'aDoorStyle', count, 4);
  const ornaments = addAttribute(geometry, 'aOrnament', count, 4);
  const material = getOrCreateFacadeMaterial(profileKey, batch.profile, materials, lodFade, celShaded ?? false);
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.userData[INSPECTION_USER_DATA_KEY] = batch.walls.map((wall) => wall.inspection);
  mesh.name = `terminalvelocity-facades:${profileKey}`;
  mesh.renderOrder = WALLS_RENDER_ORDER;
  // The building's shadow is its cell's volume (buildingShadows.ts), which stays when these
  // walls are swapped for others.
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;

  const matrix = new THREE.Matrix4();
  batch.walls.forEach((wall, index) => {
    // The drawn quad is grown past the wall's true bounds (see the overlap constants)
    // and its origin therefore moves: local x=0 is now WALL_CORNER_OVERLAP/2 left of the
    // real wall start, and local y=0 is WALL_BASE_SINK below the real base. Every
    // local-space value handed to the shader is shifted by the same amounts so windows
    // and doors stay exactly where the solver put them.
    const renderWidth = wall.width + WALL_CORNER_OVERLAP;
    const renderHeight = wall.height + WALL_TOP_OVERLAP + WALL_BASE_SINK;
    const originShiftX = WALL_CORNER_OVERLAP / 2;
    const originShiftY = WALL_BASE_SINK;
    matrix.makeBasis(
      new THREE.Vector3(Math.cos(wall.yaw), 0, Math.sin(wall.yaw)),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(wall.outwardX, 0, wall.outwardZ),
    );
    matrix.setPosition(
      wall.centerX + wall.outwardX * WALL_OUTWARD_STANDOFF,
      wall.centerY + (WALL_TOP_OVERLAP - WALL_BASE_SINK) / 2,
      wall.centerZ + wall.outwardZ * WALL_OUTWARD_STANDOFF,
    );
    matrix.scale(new THREE.Vector3(renderWidth, renderHeight, 1));
    mesh.setMatrixAt(index, matrix);
    wallShapes.setXYZW(
      index,
      renderWidth,
      renderHeight,
      wall.ornament?.corniceHeight ?? 0,
      wall.ornament?.plinthHeight ?? 0,
    );
    grids.setXYZW(
      index,
      wall.layout.startX + originShiftX,
      wall.layout.startY + originShiftY,
      wall.layout.columns,
      wall.layout.rows,
    );
    windowMetrics.setXYZW(
      index,
      wall.profile.windowWidth,
      wall.profile.windowHeight,
      wall.profile.windowSpacingX,
      wall.profile.windowSpacingY,
    );
    // .x is a whole-texel offset into the lit-window noise, not the raw seed — see
    // windowNoiseKey for the two-patterns-citywide bug a fractional offset caused.
    facadeParams.setXYZW(
      index,
      windowNoiseKey(wall.seed),
      wall.door ? 1 : 0,
      // The lit column plus one, 0 for none: see LIT_WINDOW_BUILDING_SHARE.
      wall.litWindow === undefined ? 0 : wall.litWindow + 1,
      packFinish(wall.finish, wall.seed * 4),
    );
    const facadeColor = parsedColor(wall.profile.wallColor);
    facadeColors.setXYZW(index, facadeColor.r, facadeColor.g, facadeColor.b, wall.ground?.start ?? 0);
    doorRects.setXYZW(
      index,
      (wall.door?.centerX ?? 0) + originShiftX,
      (wall.door?.bottom ?? 0) + originShiftY,
      wall.door?.width ?? 0,
      wall.door?.height ?? 0,
    );
    doorGlass.setXYZW(
      index,
      wall.door?.glass?.width ?? 0,
      (wall.door?.bottom ?? 0) + (wall.door?.glass?.bottom ?? 0) + originShiftY,
      wall.door?.glass?.height ?? 0,
      wall.ground?.end ?? 0,
    );
    // .w is the door's own colour, as an index into the shader's constant uDoorPalette.
    // It was the glass ratio, which no shader ever read — the glass pane itself arrives
    // through aDoorGlass — while every door in the city took the one per-material colour.
    doorStyles.setXYZW(
      index,
      doorStyleIndex(wall.door?.style.kind),
      wall.door?.style.frameWidth ?? 0,
      wall.door?.style.panelCount ?? 1,
      wall.door ? doorSwatchIndex(wall.door.style) : -1,
    );
    const extraBits = (wall.doorOrnament?.bits ?? 0) | (signed.has(wall) ? ORNAMENT_BITS.signBoard : 0);
    const [ornamentBits, trimTone, groundTop, shopfront] = packOrnament(wall.ornament, extraBits);
    ornaments.setXYZW(index, ornamentBits, trimTone, groundTop, shopfront);
  });
  mesh.count = count;
  mesh.instanceMatrix.needsUpdate = true;
  for (const attribute of [
    wallShapes,
    grids,
    windowMetrics,
    facadeParams,
    facadeColors,
    doorRects,
    doorGlass,
    doorStyles,
    ornaments,
  ]) attribute.needsUpdate = true;
  return mesh;
}

function doorStyleIndex(kind: NonNullable<TerminalVelocityFacadeWall['door']>['style']['kind'] | undefined): number {
  switch (kind) {
    case 'glazed': return 1;
    case 'double': return 2;
    case 'shopfront': return 3;
    case 'service': return 4;
    default: return 0;
  }
}

const DOORSTEP_COLORS: Readonly<Record<string, string>> = {
  hardstanding: '#565A5C',
  landing: '#8B8982',
  step: '#77746D',
  stair: '#7E7B75',
};
const STOOP_RAIL_COLOR = '#1C1E20';
const CANOPY_COLOR = '#B7B4AC';

/**
 * Doorsteps, stoops and their handrails, and door canopies: everything a door stands on
 * or under. One instanced draw per kind, a stoop of each height being its own kind since
 * its steps are baked into the geometry.
 */
/** The stone a wall's foundation shows, as the shader's plinth mixes it into the wall's
 * own colour (buildingFacade.ts' PLINTH_STONE). */
const FOUNDATION_STONE = new THREE.Color('#6E6A65');
/** How far a foundation runs up behind its wall's drawn bottom, and down into the ground
 * under the lowest it falls: no seam above, no gap below. */
const FOUNDATION_OVERLAP = 0.1;
const FOUNDATION_DEPTH = 0.5;

/**
 * The foundations of the walls a slope falls away from further than the drawn wall reaches
 * (WALL_BASE_SINK, TerminalVelocityFacadeWall.footing): a plain stone face from just behind the wall's
 * own bottom down into the ground at the lowest it falls along the wall. Without it a
 * building on a steep plot stood on nothing on its downhill side, the hill seen under it.
 * A separate draw rather than a deeper wall: the facade shader's local frame is anchored
 * WALL_BASE_SINK under the base, and its attributes have no slot left to move it.
 */
function addFoundations(
  buildings: TerminalVelocityFacadeBuilding[],
  group: THREE.Group,
  meshes: THREE.Object3D[],
  materials: Map<string, THREE.MeshStandardMaterial>,
  castShadow: boolean,
  lodFade?: LodFadeUniforms,
): void {
  const walls = buildings.flatMap((building) => building.walls.filter((wall) => wall.footing !== undefined));
  if (!walls.length) return;
  let material = materials.get('foundation');
  if (!material) {
    material = withFacadeWear(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 }), { fixed: true });
    if (lodFade) withLodFade(material, lodFade);
    materials.set('foundation', material);
  }
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, walls.length);
  mesh.name = 'terminalvelocity-facades:foundations';
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.userData[INSPECTION_USER_DATA_KEY] = walls.map((wall) => wall.inspection);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  walls.forEach((wall, index) => {
    const base = wall.centerY - wall.height / 2;
    const top = base - WALL_BASE_SINK + FOUNDATION_OVERLAP;
    const bottom = base + wall.footing! - FOUNDATION_DEPTH;
    const height = top - bottom;
    matrix.makeBasis(
      new THREE.Vector3(Math.cos(wall.yaw), 0, Math.sin(wall.yaw)).multiplyScalar(wall.width + WALL_CORNER_OVERLAP),
      new THREE.Vector3(0, height, 0),
      new THREE.Vector3(wall.outwardX, 0, wall.outwardZ),
    );
    matrix.setPosition(
      wall.centerX + wall.outwardX * WALL_OUTWARD_STANDOFF,
      bottom + height / 2,
      wall.centerZ + wall.outwardZ * WALL_OUTWARD_STANDOFF,
    );
    mesh.setMatrixAt(index, matrix);
    color.copy(parsedColor(wall.profile.wallColor)).lerp(FOUNDATION_STONE, 0.65).multiplyScalar(0.85);
    mesh.setColorAt(index, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  meshes.push(mesh);
  group.add(mesh);
}

function buildingWithinAnchor(
  building: TerminalVelocityFacadeBuilding,
  anchor: { x: number; z: number; radius: number },
): boolean {
  if (!building.walls.length) {
    const dx = building.centerX - anchor.x;
    const dz = building.centerZ - anchor.z;
    return dx * dx + dz * dz <= anchor.radius * anchor.radius;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const wall of building.walls) {
    const halfX = Math.abs(Math.cos(wall.yaw)) * (wall.width * 0.5);
    const halfZ = Math.abs(Math.sin(wall.yaw)) * (wall.width * 0.5);
    minX = Math.min(minX, wall.centerX - halfX);
    maxX = Math.max(maxX, wall.centerX + halfX);
    minZ = Math.min(minZ, wall.centerZ - halfZ);
    maxZ = Math.max(maxZ, wall.centerZ + halfZ);
  }
  const dx = Math.max(minX - anchor.x, 0, anchor.x - maxX);
  const dz = Math.max(minZ - anchor.z, 0, anchor.z - maxZ);
  return dx * dx + dz * dz <= anchor.radius * anchor.radius;
}

const DOORSTEP_SKIRT_SINK = 0.3;

function addDoorsteps(
  buildings: TerminalVelocityFacadeBuilding[],
  group: THREE.Group,
  meshes: THREE.InstancedMesh[],
  materials: Map<string, THREE.MeshStandardMaterial>,
  castShadow: boolean,
  includeOrnament = true,
  lodFade?: LodFadeUniforms,
): void {
  const materialFor = (key: string, color: string) => {
    let material = materials.get(key);
    if (!material) {
      material = withFacadeWear(new THREE.MeshStandardMaterial({ color, roughness: 0.9 }), { fixed: true });
      if (lodFade) withLodFade(material, lodFade);
      materials.set(key, material);
    }
    return material;
  };
  const byKind = new Map<string, TerminalVelocityFacadeWall[]>();
  const dogLegLandings: TerminalVelocityFacadeWall[] = [];
  const dogLegFlights = new Map<number, TerminalVelocityFacadeWall[]>();
  const skirtBoxes: Array<{
    centerX: number;
    centerZ: number;
    alongX: number;
    alongZ: number;
    outwardX: number;
    outwardZ: number;
    width: number;
    depth: number;
    topY: number;
    height: number;
  }> = [];
  const canopies: TerminalVelocityFacadeWall[] = [];
  for (const wall of buildings.flatMap(building => building.walls)) {
    if (includeOrnament && wall.door && wall.doorOrnament?.canopyY !== undefined) canopies.push(wall);
    const doorstep = wall.doorstep;
    if (!doorstep) continue;
    const baseY = wall.centerY - wall.height / 2 + (doorstep.foot ?? 0);
    if (doorstep.skirt && doorstep.skirt > 0.04) {
      const skirtHeight = doorstep.skirt + DOORSTEP_SKIRT_SINK;
      const alongX = Math.cos(doorstep.yaw);
      const alongZ = Math.sin(doorstep.yaw);
      skirtBoxes.push({
        centerX: doorstep.center.x,
        centerZ: doorstep.center.z,
        alongX,
        alongZ,
        outwardX: wall.outwardX,
        outwardZ: wall.outwardZ,
        width: doorstep.width,
        depth: doorstep.depth,
        topY: baseY + DOORSTEP_LIFT,
        height: skirtHeight,
      });
      if (doorstep.dogLeg) {
        skirtBoxes.push({
          centerX: doorstep.dogLeg.center.x,
          centerZ: doorstep.dogLeg.center.z,
          alongX,
          alongZ,
          outwardX: wall.outwardX,
          outwardZ: wall.outwardZ,
          width: doorstep.dogLeg.length,
          depth: doorstep.depth,
          topY: baseY + DOORSTEP_LIFT,
          height: skirtHeight,
        });
      }
    }
    if (doorstep.dogLeg) {
      dogLegLandings.push(wall);
      const batch = dogLegFlights.get(doorstep.dogLeg.flightSteps);
      if (batch) batch.push(wall);
      else dogLegFlights.set(doorstep.dogLeg.flightSteps, [wall]);
      continue;
    }
    const key = doorstep.kind === 'stair' ? `stair-${doorstep.steps}` : doorstep.kind;
    const batch = byKind.get(key);
    if (batch) batch.push(wall);
    else byKind.set(key, [wall]);
  }

  const matrix = new THREE.Matrix4();
  for (const [key, walls] of byKind) {
    const steps = walls[0].doorstep!.steps;
    const kind = walls[0].doorstep!.kind;
    const geometry = kind === 'stair' ? stoopGeometry(steps) : new THREE.BoxGeometry(1, 1, 1);
    const mesh = new THREE.InstancedMesh(geometry, materialFor(kind, DOORSTEP_COLORS[kind]), walls.length);
    mesh.name = `terminalvelocity-facades:doorsteps:${key}`;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.userData[INSPECTION_USER_DATA_KEY] = walls.map(wall => wall.inspection);
    walls.forEach((wall, index) => {
      const doorstep = wall.doorstep!;
      matrix.makeBasis(
        new THREE.Vector3(Math.cos(doorstep.yaw), 0, Math.sin(doorstep.yaw)).multiplyScalar(doorstep.width),
        new THREE.Vector3(0, doorstep.height, 0),
        new THREE.Vector3(wall.outwardX, 0, wall.outwardZ).multiplyScalar(doorstep.depth),
      );
      // On the ground in front of the door, which on a slope is not the wall's base.
      const baseY = wall.centerY - wall.height / 2 + (doorstep.foot ?? 0);
      matrix.setPosition(doorstep.center.x, baseY + doorstep.height / 2 + DOORSTEP_LIFT, doorstep.center.z);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    meshes.push(mesh);
    group.add(mesh);

    if (kind !== 'stair' || !includeOrnament) continue;
    // A handrail down each side of a stoop: unscaled, since a rail is as thick on a
    // wide stoop as on a narrow one.
    const rails = new THREE.InstancedMesh(stoopRailGeometry(steps), materialFor('stoop-rail', STOOP_RAIL_COLOR), walls.length * 2);
    rails.name = `terminalvelocity-facades:stoop-rails:${steps}`;
    rails.castShadow = castShadow;
    rails.receiveShadow = true;
    walls.forEach((wall, index) => {
      const doorstep = wall.doorstep!;
      const alongX = Math.cos(doorstep.yaw);
      const alongZ = Math.sin(doorstep.yaw);
      const wallX = doorstep.center.x - wall.outwardX * doorstep.depth / 2;
      const wallZ = doorstep.center.z - wall.outwardZ * doorstep.depth / 2;
      const baseY = wall.centerY - wall.height / 2 + (doorstep.foot ?? 0) + DOORSTEP_LIFT;
      matrix.makeBasis(
        new THREE.Vector3(alongX, 0, alongZ),
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(wall.outwardX, 0, wall.outwardZ),
      );
      for (const side of [-1, 1]) {
        const offset = side * (doorstep.width / 2 - 0.05);
        matrix.setPosition(wallX + alongX * offset, baseY, wallZ + alongZ * offset);
        rails.setMatrixAt(index * 2 + (side > 0 ? 1 : 0), matrix);
      }
    });
    rails.instanceMatrix.needsUpdate = true;
    meshes.push(rails);
    group.add(rails);
  }

  if (dogLegLandings.length > 0) {
    const landingMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      materialFor('stair', DOORSTEP_COLORS.stair),
      dogLegLandings.length,
    );
    landingMesh.name = 'terminalvelocity-facades:doorsteps:dogleg-landing';
    landingMesh.castShadow = castShadow;
    landingMesh.receiveShadow = true;
    landingMesh.userData[INSPECTION_USER_DATA_KEY] = dogLegLandings.map(wall => wall.inspection);
    dogLegLandings.forEach((wall, index) => {
      const doorstep = wall.doorstep!;
      const baseY = wall.centerY - wall.height / 2 + (doorstep.foot ?? 0);
      matrix.makeBasis(
        new THREE.Vector3(Math.cos(doorstep.yaw), 0, Math.sin(doorstep.yaw)).multiplyScalar(doorstep.width),
        new THREE.Vector3(0, doorstep.height, 0),
        new THREE.Vector3(wall.outwardX, 0, wall.outwardZ).multiplyScalar(doorstep.depth),
      );
      matrix.setPosition(doorstep.center.x, baseY + doorstep.height / 2 + DOORSTEP_LIFT, doorstep.center.z);
      landingMesh.setMatrixAt(index, matrix);
    });
    landingMesh.instanceMatrix.needsUpdate = true;
    meshes.push(landingMesh);
    group.add(landingMesh);
  }

  for (const [flightSteps, walls] of dogLegFlights) {
    const mesh = new THREE.InstancedMesh(
      dogLegFlightGeometry(flightSteps),
      materialFor('stair', DOORSTEP_COLORS.stair),
      walls.length,
    );
    mesh.name = `terminalvelocity-facades:doorsteps:dogleg-flight-${flightSteps}`;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.userData[INSPECTION_USER_DATA_KEY] = walls.map(wall => wall.inspection);
    walls.forEach((wall, index) => {
      const doorstep = wall.doorstep!;
      const dogLeg = doorstep.dogLeg!;
      const alongX = Math.cos(doorstep.yaw);
      const alongZ = Math.sin(doorstep.yaw);
      const flightHeight = doorstep.height * (dogLeg.flightSteps / Math.max(1, doorstep.steps));
      const baseY = wall.centerY - wall.height / 2 + (doorstep.foot ?? 0);
      // Right-handed basis: +z descends along the facade, +x spans across the flight depth.
      matrix.makeBasis(
        new THREE.Vector3(-wall.outwardX * dogLeg.side, 0, -wall.outwardZ * dogLeg.side).multiplyScalar(doorstep.depth),
        new THREE.Vector3(0, flightHeight, 0),
        new THREE.Vector3(alongX * dogLeg.side, 0, alongZ * dogLeg.side).multiplyScalar(dogLeg.length),
      );
      matrix.setPosition(dogLeg.center.x, baseY + flightHeight / 2 + DOORSTEP_LIFT, dogLeg.center.z);
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    meshes.push(mesh);
    group.add(mesh);
  }

  if (skirtBoxes.length > 0) {
    // Separate masonry base apron grounding cross-slope undersides without altering
    // stoopGeometry's unit bounding box.
    const skirtMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      materialFor('stair', DOORSTEP_COLORS.stair),
      skirtBoxes.length,
    );
    skirtMesh.name = 'terminalvelocity-facades:doorstep-skirts';
    skirtMesh.castShadow = castShadow;
    skirtMesh.receiveShadow = true;
    skirtBoxes.forEach((skirt, index) => {
      matrix.makeBasis(
        new THREE.Vector3(skirt.alongX, 0, skirt.alongZ).multiplyScalar(skirt.width),
        new THREE.Vector3(0, skirt.height, 0),
        new THREE.Vector3(skirt.outwardX, 0, skirt.outwardZ).multiplyScalar(skirt.depth),
      );
      matrix.setPosition(skirt.centerX, skirt.topY - skirt.height / 2, skirt.centerZ);
      skirtMesh.setMatrixAt(index, matrix);
    });
    skirtMesh.instanceMatrix.needsUpdate = true;
    meshes.push(skirtMesh);
    group.add(skirtMesh);
  }

  if (canopies.length > 0) {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), materialFor('canopy', CANOPY_COLOR), canopies.length);
    mesh.name = 'terminalvelocity-facades:door-canopies';
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    canopies.forEach((wall, index) => {
      const door = wall.door!;
      const alongX = Math.cos(wall.yaw);
      const alongZ = Math.sin(wall.yaw);
      const width = Math.min(door.width + 0.9, wall.width - 0.1);
      const depth = wall.doorOrnament!.canopyDepth ?? Math.max(1, wall.doorstep?.depth ?? 0);
      const offset = door.centerX - wall.width / 2;
      matrix.makeBasis(
        new THREE.Vector3(alongX, 0, alongZ).multiplyScalar(width),
        new THREE.Vector3(0, CANOPY_THICKNESS, 0),
        new THREE.Vector3(wall.outwardX, 0, wall.outwardZ).multiplyScalar(depth),
      );
      matrix.setPosition(
        wall.centerX + alongX * offset + wall.outwardX * depth / 2,
        wall.centerY - wall.height / 2 + wall.doorOrnament!.canopyY! + CANOPY_THICKNESS / 2,
        wall.centerZ + alongZ * offset + wall.outwardZ * depth / 2,
      );
      mesh.setMatrixAt(index, matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    meshes.push(mesh);
    group.add(mesh);
  }
}

const CANOPY_THICKNESS = 0.1;

/**
 * A stoop of `steps` risers in a unit box (x across, y up, z out from the wall at
 * z=-0.5), scaled by its instance to the doorstep's width, height and depth. The top step
 * is the landing; each one below it reaches one tread further out.
 */
function stoopGeometry(steps: number): THREE.BufferGeometry {
  const depth = stoopDepth(steps);
  const parts: THREE.BufferGeometry[] = [];
  for (let step = 0; step < steps; step += 1) {
    const reach = (STOOP_LANDING + (steps - 1 - step) * STOOP_TREAD) / depth;
    const top = (step + 1) / steps;
    const box = new THREE.BoxGeometry(1, top, reach);
    box.translate(0, -0.5 + top / 2, -0.5 + reach / 2);
    parts.push(box);
  }
  const merged = mergeGeometries(parts, false) ?? new THREE.BoxGeometry(1, 1, 1);
  for (const part of parts) part.dispose();
  return merged;
}

/** A uniform-tread descending flight of `flightSteps` risers in a unit box (z=-0.5 at the
 * landing edge down to z=+0.5 at the bottom tread), used for parallel dog-leg stairs. */
function dogLegFlightGeometry(flightSteps: number): THREE.BufferGeometry {
  const count = Math.max(1, flightSteps);
  const parts: THREE.BufferGeometry[] = [];
  for (let step = 0; step < count; step += 1) {
    const reach = (count - step) / count;
    const top = (step + 1) / count;
    const box = new THREE.BoxGeometry(1, top, reach);
    box.translate(0, -0.5 + top / 2, -0.5 + reach / 2);
    parts.push(box);
  }
  const merged = mergeGeometries(parts, false) ?? new THREE.BoxGeometry(1, 1, 1);
  for (const part of parts) part.dispose();
  return merged;
}

/** One side's handrail for a stoop of `steps`, in metres from the wall at its base: a
 * post on the bottom step, one at the landing's edge, the sloped rail between, and a rail
 * along the landing back to the wall. */
function stoopRailGeometry(steps: number): THREE.BufferGeometry {
  const RAIL = 0.9;
  const BAR = 0.04;
  const depth = stoopDepth(steps);
  const landingTop = steps * STOOP_RISER;
  const bottom = { y: STOOP_RISER + RAIL, z: depth - 0.08 };
  const landing = { y: landingTop + RAIL, z: STOOP_LANDING - 0.05 };
  const parts: THREE.BufferGeometry[] = [];
  const post = (z: number, from: number, to: number) => {
    const box = new THREE.BoxGeometry(BAR, to - from, BAR);
    box.translate(0, (from + to) / 2, z);
    parts.push(box);
  };
  post(bottom.z, STOOP_RISER, bottom.y);
  post(landing.z, landingTop, landing.y);
  const run = bottom.z - landing.z;
  const rise = landing.y - bottom.y;
  const slope = new THREE.BoxGeometry(BAR, BAR, Math.hypot(run, rise));
  slope.rotateX(Math.atan2(rise, run));
  slope.translate(0, (bottom.y + landing.y) / 2, (bottom.z + landing.z) / 2);
  parts.push(slope);
  const top = new THREE.BoxGeometry(BAR, BAR, landing.z);
  top.translate(0, landing.y, landing.z / 2);
  parts.push(top);
  const merged = mergeGeometries(parts, false) ?? new THREE.BoxGeometry(BAR, BAR, BAR);
  for (const part of parts) part.dispose();
  return merged;
}

interface Awning extends AwningRecord {
  wall: TerminalVelocityFacadeWall;
}

/**
 * Every awning the records hang (awnings.ts), with the wall each hangs on. Solved with
 * the record, once per snapshot: this only gathers them.
 */
export function collectAwnings(buildings: TerminalVelocityFacadeBuilding[]): Awning[] {
  const awnings: Awning[] = [];
  for (const building of buildings) {
    for (const wall of building.walls) {
      for (const awning of wall.awnings ?? []) awnings.push({ ...awning, wall });
    }
  }
  return awnings;
}

interface StreetArtPlacement extends StreetArtRecord {
  wall: TerminalVelocityFacadeWall;
}

/** Every street-level mural the records place (streetArt.ts), with its wall. */
function collectStreetArt(buildings: TerminalVelocityFacadeBuilding[]): StreetArtPlacement[] {
  const murals: StreetArtPlacement[] = [];
  for (const building of buildings) {
    for (const wall of building.walls) {
      if (wall.streetArt) murals.push({ ...wall.streetArt, wall });
    }
  }
  return murals;
}

/**
 * A unit awning: a sloped canvas from the wall (y=0, z=0) down and out to a valance that
 * hangs to y=-1 at z=1, with closed sides. U runs along the wall for the stripes.
 */
function awningGeometry(): THREE.BufferGeometry {
  const SLOPE_END = -0.62;
  const quads: number[][] = [
    // canopy
    [-0.5, 0, 0, 0.5, 0, 0, 0.5, SLOPE_END, 1, -0.5, SLOPE_END, 1],
    // valance
    [-0.5, SLOPE_END, 1, 0.5, SLOPE_END, 1, 0.5, -1, 1, -0.5, -1, 1],
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  for (const quad of quads) {
    const [a, b, c, d] = [0, 3, 6, 9].map(offset => quad.slice(offset, offset + 3));
    for (const corner of [a, b, c, a, c, d]) {
      positions.push(...corner);
      uvs.push(corner[0] + 0.5, corner[1] + 1);
    }
  }
  // the two side cheeks, as triangles from the wall to the valance top
  for (const x of [-0.5, 0.5]) {
    for (const corner of [[x, 0, 0], [x, SLOPE_END, 1], [x, SLOPE_END, 0]]) {
      positions.push(...corner);
      uvs.push(x + 0.5, 0.5);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

let sharedAwningStripes: THREE.DataTexture | null = null;

/** Two-tone stripes the instance colour tints: shared, and never disposed, like the
 * facade noise texture. Mipmapped so a distant awning averages its stripes rather than
 * shimmering between them. */
function awningStripes(): THREE.DataTexture {
  if (sharedAwningStripes) return sharedAwningStripes;
  const STRIPES = 9;
  const width = 64;
  const data = new Uint8Array(width * 4);
  for (let x = 0; x < width; x += 1) {
    const light = Math.floor((x / width) * STRIPES * 2) % 2 === 0;
    const value = light ? 255 : 150;
    data.set([value, value, value, 255], x * 4);
  }
  const texture = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  sharedAwningStripes = texture;
  return texture;
}

function addAttribute(
  geometry: THREE.BufferGeometry,
  name: string,
  count: number,
  itemSize: number,
): THREE.InstancedBufferAttribute {
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(count * itemSize), itemSize);
  geometry.setAttribute(name, attribute);
  return attribute;
}
