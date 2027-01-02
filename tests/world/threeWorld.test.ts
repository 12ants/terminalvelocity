import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { railCorridorWidth } from '@/world/rails/railStyle';
import { RAIL_THROAT_DEPTH } from '@/world/roads/tunnelPlan';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildBuildingGeometry, buildRoadGeometry, buildRoofGeometry, buildShallowsGeometry, buildShorelineGeometry, createThreeWorld as createWorld, DEFAULT_WORLD_FEATURES, MAX_BUILDING_DRAW_DISTANCE, MAX_TERRAIN_DRAW_DISTANCE, roadRenderOrder, roadSurfaceElevation } from '@/world/threeWorld';
import { roadMeshRenderOrder } from '@/world/roads/roadStyle';
import { buildTerrainIndex, computeTerrainClearance, DEFAULT_TERRAIN_SETTINGS, terrainHeightAt, terrainRampProfile, WATER_SURFACE_EPSILON } from '@/world/terrain/terrain';
import { buildWaterIndex, WATER_SHELF_WIDTH, waterSampleAtXZ } from '@/world/terrain/waterIndex';
import { buildParkGeometry } from '@/world/terrain/terrainGeometry';
import { buildingColliderDescriptor } from '@/world/buildings/buildingColliders';
import { buildFacadeRecord } from '@/world/buildings/facadeRecords';
import { resolveRoofStyle } from '@/world/buildings/roofStyle';
import type { WorldData } from '@/world/types';
import { applyQualityPreset, DEFAULT_RENDER_OPTIONS } from '@/world/render/renderOptions';
import { streamLeadMeters } from '@/world/streamPrediction';
import { sceneLighting } from '@/world/render/timeOfDay';
import { INSPECTION_USER_DATA_KEY } from '@/world/inspection';
import { recordList } from './faceRecords';
import { SURFACE_GROWTH_ATTRIBUTE, SURFACE_LAWN_ATTRIBUTE, SURFACE_TONE_ATTRIBUTE, SURFACE_UNIFORMS_KEY, surfacePatternFor, type SurfaceUniforms } from '@/world/terrain/surfacePattern';
import { windAt } from '@/world/render/wind';
import { ORNAMENT_BITS } from '@/world/buildings/facadeOrnament';
import { FOOTPRINT_GAP, treeTrunkRadius } from '@/world/props/pavementOccupancy';
import { generateStreetLights, LAMP_FOOTPRINT, LAMP_MIN_SEPARATION, LAMP_SHAPES, STREET_LAMP_SPACING } from '@/world/props/streetLights';
import { ISLAND_POST_OFFSET } from '@/world/roads/crossingIslands';
import { MAILBOX_FOOTPRINT } from '@/world/props/mailboxes';
import { PROP_REGISTRATION_RADIUS } from '@/world/props/registerWorldProps';
import { mappedTrees, TREE_CROWN_SHAPES } from '@/world/terrain/vegetation';
import { buildRoadElevationProfiles, ROAD_BASE_ELEVATION, ROAD_TERRAIN_CLEARANCE, roadElevationAtPoint, type RoadElevationProfile } from '@/world/roads/roadElevationProfile';

/** These tests describe the world at Balanced, the tier that draws everything there is to
 * test, with the landuse relief on; the shipped default is Performance on the bare ground
 * (renderOptions.ts), and the tests about either set it themselves. */
/** With the near tier short of the skyline, which is what most of these tests are about; the
 * default draws all in sight in full. */
const TEST_RENDER_OPTIONS: typeof DEFAULT_RENDER_OPTIONS = { ...applyQualityPreset(DEFAULT_RENDER_OPTIONS, 'balanced'), facadeDistance: 'near', terrain: { ...DEFAULT_TERRAIN_SETTINGS } };
const createThreeWorld: typeof createWorld = (...args) => {
  const world = createWorld(...args);
  world.setRenderOptions(TEST_RENDER_OPTIONS);
  return world;
};

/**
 * `source` is a string, not WorldSource, because the replace tests need two worlds whose
 * scene roots (`world:<source>`) differ by name; there is only one real source.
 */
/** The scene's world roots: everything the world adds but its skyline, its grass and its
 * lamp and tree cells, which live outside the root so that a rebuild never takes them down. */
const OUTSIDE_ROOT = new Set(['world:building-shadows', 'world:skyline', 'world:skyline-blocks', 'world:grass', 'world:prop-cells']);
const worldRoots = (scene: THREE.Scene) =>
  scene.children.filter((child) => child.name.startsWith('world:') && !OUTSIDE_ROOT.has(child.name));

/** Every instanced mesh named `name`: lamps and trees are drawn a 128 m cell a batch. */
const instancedNamed = (scene: THREE.Object3D, name: string): THREE.InstancedMesh[] => {
  const meshes: THREE.InstancedMesh[] = [];
  scene.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.name === name) meshes.push(object);
  });
  return meshes;
};

/** Where every instance of `name` stands, across all its cells. */
const instancePositionsNamed = (scene: THREE.Object3D, name: string): THREE.Vector3[] => {
  const matrix = new THREE.Matrix4();
  return instancedNamed(scene, name).flatMap((mesh) => Array.from({ length: mesh.count }, (_value, index) => {
    mesh.getMatrixAt(index, matrix);
    return new THREE.Vector3().setFromMatrixPosition(matrix);
  }));
};

/** Where a wood's trees stand near the player: one simple model each, by shape. */
const woodTrees = (scene: THREE.Object3D): THREE.Vector3[] =>
  ['cone', 'round', 'high'].flatMap((shape) => instancePositionsNamed(scene, `world:trees:low-${shape}`));

function worldData(source: string): WorldData {
  return {
    source: source as WorldData['source'],
    roads: [],
    water: [],
    parks: [],
    labels: [],
    objects: [],
    buildings: [{
      id: `${source}-building`,
      height: 16,
      properties: { type: 'apartments' },
      rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }]],
    }],
  };
}

/** The doorstep batch a scene drew, of whatever kind: a step, a stoop, a landing. */
function doorstepMesh(scene: THREE.Scene): THREE.Object3D | undefined {
  let found: THREE.Object3D | undefined;
  scene.traverse((child) => {
    if (!found && child.name.startsWith('terminalvelocity-facades:doorsteps:')) found = child;
  });
  return found;
}

/** A ring as the tiles deliver it, its first point repeated to close it. */
function closedRing(ring: { x: number; z: number }[]): { x: number; z: number }[] {
  return [...ring, { ...ring[0] }];
}

/** Whether any triangle of the geometry has (x, z) strictly inside it, in plan. */
function coversPoint(geometry: THREE.BufferGeometry, x: number, z: number): boolean {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  const cross = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) =>
    (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  for (let triangle = 0; triangle < index.count; triangle += 3) {
    const [a, b, c] = [0, 1, 2].map((corner) => index.getX(triangle + corner));
    const [ax, az, bx, bz, cx, cz] = [position.getX(a), position.getZ(a), position.getX(b), position.getZ(b), position.getX(c), position.getZ(c)];
    const area = cross(ax, az, bx, bz, cx, cz);
    if (Math.abs(area) < 1e-9) continue;
    const u = cross(x, z, bx, bz, cx, cz) / area;
    const v = cross(ax, az, x, z, cx, cz) / area;
    if (u > 1e-6 && v > 1e-6 && 1 - u - v > 1e-6) return true;
  }
  return false;
}

/** Points strictly inside an axis-aligned box, half a metre apart. */
function pointsInside(minX: number, maxX: number, minZ: number, maxZ: number): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  for (let x = minX + 0.25; x < maxX; x += 0.5) {
    for (let z = minZ + 0.25; z < maxZ; z += 0.5) points.push([x, z]);
  }
  return points;
}

describe('Three.js world geometry', () => {
  const hasFacade = (scene: THREE.Scene) => {
    let found = false;
    scene.traverse(child => {
      if (child.name.startsWith('terminalvelocity-facades:residential:stockholm-dusk:')) found = true;
    });
    return found;
  };
  const roofMeshes = (scene: THREE.Scene) =>
    (scene.getObjectByName('world:roofs')?.children ?? []) as THREE.Mesh[];
  const roofRecordsFor = (scene: THREE.Scene, id: string) => {
    for (const mesh of roofMeshes(scene)) {
      const records = recordList(mesh);
      const matched = records.filter((record) => record.id === id);
      if (matched.length > 0) return { mesh, records: matched };
    }
    return undefined;
  };
  const roofBuildingIds = (scene: THREE.Scene) => {
    const ids = new Set<string>();
    for (const mesh of roofMeshes(scene)) {
      const records = recordList(mesh);
      for (const record of records) ids.add(record.id);
    }
    return ids;
  };

  describe('incremental rebuilds', () => {
    /** A world with enough content that an incremental rebuild has to yield at least
     * once before it can finish. */
    function busyWorld(): WorldData {
      const data = worldData('maplibre');
      for (let index = 0; index < 120; index += 1) {
        data.roads.push({
          id: `road-${index}`,
          kind: 'residential',
          width: 6,
          points: [{ x: index, z: 0 }, { x: index, z: 40 }],
        });
      }
      return data;
    }

    it('keeps the old world on screen until the new one is finished', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('open'));
      const before = scene.getObjectByName('world:open');
      expect(before).toBeDefined();

      world.replace(busyWorld(), { incremental: true });

      // Mid-build: the new root is staged off-scene, so what a frame renders right now
      // is still the complete previous world rather than a half-built new one.
      expect(world.isBuilding()).toBe(true);
      expect(scene.getObjectByName('world:open')).toBe(before);
      expect(scene.getObjectByName('world:maplibre')).toBeUndefined();
    });

    it('shows a previewed world from its ground on, the old one out of sight meanwhile', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('open'));
      const before = scene.getObjectByName('world:open');
      world.replace(busyWorld(), { incremental: true, preview: true });
      expect(world.previewing()).toBe(false);
      expect(world.awaitingRoads()).toBe(true);

      let guard = 0;
      while (!world.previewing() && world.pump(0) && guard < 10_000) guard += 1;
      // The ground is in, and nothing has been laid over it yet.
      expect(world.previewing()).toBe(true);
      expect(world.isBuilding()).toBe(true);
      const staged = scene.getObjectByName('world:maplibre');
      expect(staged?.getObjectByName('world:ground')).toBeDefined();
      expect(staged?.getObjectByName('world:roads')).toBeUndefined();
      expect(before?.parent).toBeNull();
      expect(worldRoots(scene)).toEqual([staged]);

      // The surfaces laid on it go in together, ahead of the street and the buildings.
      while (!staged?.getObjectByName('world:roads') && world.pump(0) && guard < 10_000) guard += 1;
      expect(world.previewing()).toBe(true);
      expect(staged?.getObjectByName('world:roads')?.children.length).toBeGreaterThan(0);
      expect(staged?.getObjectByName('world:buildings-layer')).toBeUndefined();
      // The roads do not wait for their paint, which follows with the landuse.
      expect(world.awaitingRoads()).toBe(false);
      expect(staged?.getObjectByName('world:road-markings')).toBeUndefined();

      while (world.pump(0) && guard < 10_000) guard += 1;
      // Street details and buildings went in over the surfaces, and the build is the world.
      expect(world.previewing()).toBe(false);
      expect(scene.getObjectByName('world:maplibre')).toBe(staged);
      expect(staged?.getObjectByName('world:buildings-layer')).toBeDefined();
      expect(staged?.getObjectByName('world:road-markings')).toBeDefined();
      expect(worldRoots(scene)).toEqual([staged]);
    });

    it('leaves the car parks empty while their cars are held, and fills them when let go', () => {
      const lot = (): WorldData => ({
        ...worldData('maplibre'), buildings: [],
        roads: [{ id: 'street', kind: 'residential', width: 6, points: [{ x: -60, z: 40 }, { x: 60, z: 40 }] }],
        parks: [{ id: 'lot', kind: 'parking', rings: [closedRing([{ x: -20, z: -12 }, { x: 20, z: -12 }, { x: 20, z: 12 }, { x: -20, z: 12 }])] }],
      });
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const solid = () => world.getProps().filter((prop) => prop.id.startsWith('parked-car:')).length;
      world.setParkedCarsHeld(true);
      world.replace(lot());
      expect(scene.getObjectByName('world:parked-cars')).toBeUndefined();
      expect(solid()).toBe(0);
      const before = world.revision();
      world.setParkedCarsHeld(false);
      const bodies = scene.getObjectByName('world:parked-cars:body') as THREE.InstancedMesh;
      expect(bodies.count).toBeGreaterThan(0);
      expect(solid()).toBe(bodies.count);
      expect(world.revision()).toBeGreaterThan(before);

      // As a world built with nothing held stands them.
      const plain = new THREE.Scene();
      createThreeWorld(plain).replace(lot());
      expect((plain.getObjectByName('world:parked-cars:body') as THREE.InstancedMesh).count).toBe(bodies.count);
    });

    it('puts a previewed world\'s woods in ahead of its buildings and street, all at once, and loses none as the near ones take over', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = busyWorld();
      data.parks.push({ id: 'wood', kind: 'forest', rings: [[{ x: -200, z: 60 }, { x: 200, z: 60 }, { x: 200, z: 300 }, { x: -200, z: 300 }]] });
      const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1_000);
      camera.position.set(0, 2, 0);
      camera.lookAt(0, 2, 100);
      camera.updateMatrixWorld();
      /** Draws a frame, and says where the trees in it stand, by whichever side draws them. */
      const draw = (): Set<string> => {
        scene.onBeforeRender(null as never, scene, camera, null as never, null as never, null as never);
        const at = new Set<string>();
        for (const name of ['world:near-trees', 'world:far-trees-in-view']) {
          for (const mesh of scene.getObjectByName(name)!.children as THREE.InstancedMesh[]) {
            if (!mesh.visible || /shade/.test(mesh.name)) continue;
            const { array } = mesh.instanceMatrix;
            for (let index = 0; index < mesh.count; index += 1) {
              // In view, past the margin both draw beside it.
              const [x, z] = [array[index * 16 + 12], array[index * 16 + 14]];
              if (Math.abs(x) >= z * 0.4 || z >= 170) continue;
              const place = `${x.toFixed(2)},${z.toFixed(2)}`;
              if (at.has(place)) throw new Error(`Drawn twice: ${place}`);
              at.add(place);
            }
          }
        }
        return at;
      };
      draw();
      world.replace(data, { incremental: true, preview: true });
      let guard = 0;
      while (!scene.getObjectByName('world:far-trees:cone') && world.pump(0) && guard < 20_000) guard += 1;
      expect(world.previewing()).toBe(true);
      // Ahead of the roads too.
      expect(world.awaitingRoads()).toBe(true);
      expect(scene.getObjectByName('world:buildings-layer')).toBeUndefined();
      expect(scene.getObjectByName('world:street')).toBeUndefined();

      // A cell a pump, each whole once built: nothing is held back for the clock or a turn.
      for (let count = 0; count < 8; count += 1) world.pump(0);
      expect(scene.getObjectByName('world:street')).toBeUndefined();
      let trees = draw();
      const first = trees.size;
      expect(first).toBeGreaterThan(60);
      while (world.pump(0) && guard < 20_000) guard += 1;
      for (let count = 1; count <= 60; count += 1) {
        world.pump(4);
        world.setAnimationTime(count / 30);
        const next = draw();
        expect([...trees].filter((place) => !next.has(place))).toEqual([]);
        trees = next;
      }
      expect(trees.size).toBe(first);
      expect(instancedNamed(scene, 'world:near-trees:low-cone')[0].count).toBeGreaterThan(0);
    });

    it('takes the shade from under a tree that is knocked over, and keeps it off when the street is built again', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = busyWorld();
      data.parks.push({ id: 'wood', kind: 'forest', rings: [[{ x: -200, z: 60 }, { x: 200, z: 60 }, { x: 200, z: 300 }, { x: -200, z: 300 }]] });
      world.replace(data);
      const felled = world.getProps().find(({ kind }) => kind === 'tree')!;
      const { x, z } = felled.position;
      /** How wide the patches at the tree's foot are. */
      const widths = () => instancedNamed(scene, 'world:wood-shade')
        .filter((mesh) => mesh.parent?.name !== 'world:near-trees')
        .flatMap(({ count, instanceMatrix: { array } }) => Array.from({ length: count }, (_, index) => index * 16)
          .filter((at) => Math.hypot(array[at + 12] - x, array[at + 14] - z) < 0.01)
          .map((at) => Math.hypot(array[at], array[at + 1], array[at + 2])));
      expect(widths()).toEqual([expect.any(Number)]);
      expect(widths()[0]).toBeGreaterThan(0.3);
      world.propKnockedOver(felled.id);
      expect(widths()).toEqual([0]);
      world.replace(data);
      expect(widths()).toEqual([0]);
    });

    it('brings a streamed world\'s woods in while the rest of it is still building', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('open'));
      const before = scene.getObjectByName('world:open');
      const data = busyWorld();
      data.parks.push({ id: 'wood', kind: 'forest', rings: [[{ x: -200, z: 60 }, { x: 200, z: 60 }, { x: 200, z: 300 }, { x: -200, z: 300 }]] });
      world.replace(data, { incremental: true, queue: true });
      let guard = 0;
      while (!scene.getObjectByName('world:far-trees:cone') && world.pump(0) && guard < 20_000) guard += 1;
      expect(scene.getObjectByName('world:far-trees:cone')).toBeDefined();
      expect(before?.parent).toBe(scene);
      expect(scene.getObjectByName('world:maplibre')).toBeUndefined();
    });

    it('puts the old world back when a previewed build is abandoned', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('open'));
      const before = scene.getObjectByName('world:open');
      world.replace(busyWorld(), { incremental: true, preview: true });
      let guard = 0;
      while (!world.previewing() && world.pump(0) && guard < 10_000) guard += 1;
      expect(before?.parent).toBeNull();

      // A newer snapshot cancels it: until that one has its ground, the old world stands.
      world.replace(worldData('next'), { incremental: true });
      expect(world.previewing()).toBe(false);
      expect(scene.getObjectByName('world:maplibre')).toBeUndefined();
      expect(before?.parent).toBe(scene);
    });

    it('never previews a streamed world', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('open'));
      world.replace(busyWorld(), { incremental: true, queue: true, preview: true });
      let guard = 0;
      while (world.pump(0) && guard < 10_000) {
        expect(world.previewing()).toBe(false);
        guard += 1;
      }
    });

    it('swaps the new world in once pumping completes it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('open'));
      world.replace(busyWorld(), { incremental: true });

      let guard = 0;
      while (world.pump(0) && guard < 10_000) guard += 1;

      expect(world.isBuilding()).toBe(false);
      expect(scene.getObjectByName('world:open')).toBeUndefined();
      expect(scene.getObjectByName('world:maplibre')).toBeDefined();
      // The roads on the ground are one surface (roadSurface.ts), however many there are.
      const roadsGroup = scene.getObjectByName('world:roads');
      expect(roadsGroup?.children.some((child) => child.name === 'world:road-surface:carriageway')).toBe(true);
      expect(scene.getObjectByName('world:roofs')?.children.length).toBeGreaterThan(0);
      expect(worldRoots(scene)).toHaveLength(1);
    });

    it('reports build progress that rises while building and settles at 1 when idle', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      // Nothing building: a loading screen can read this without special-casing idle.
      expect(world.buildProgress()).toBe(1);

      world.replace(busyWorld(), { incremental: true });
      expect(world.buildProgress()).toBe(0);

      world.pump(0);
      const early = world.buildProgress();
      expect(early).toBeGreaterThan(0);
      // Never claims completion while work remains — a bar that hits 100% and then
      // waits is the one thing a progress readout must not do.
      expect(early).toBeLessThan(1);

      world.pump(0);
      expect(world.buildProgress()).toBeGreaterThan(early);
      expect(world.buildProgress()).toBeLessThan(1);

      let guard = 0;
      while (world.pump(0) && guard < 10_000) guard += 1;
      expect(world.buildProgress()).toBe(1);
    });

    it('reports completed build diagnostics from counts already known to the builder', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(busyWorld(), { incremental: true });

      const started = world.buildDiagnostics();
      expect(started).toMatchObject({
        estimatedSlices: expect.any(Number), finishedSlices: 0, complete: false,
        input: { buildings: 1, roads: 120, water: 0, parks: 0, objects: 0 },
      });

      let guard = 0;
      while (world.pump(0) && guard < 10_000) guard += 1;

      const completed = world.buildDiagnostics();
      expect(completed).toMatchObject({
        generationId: started.generationId,
        complete: true,
        input: { roads: 120 },
        built: { buildings: 1, roads: 120, water: 0, parks: 0, objects: expect.any(Number) },
      });
      expect(completed.built.objects).toBeGreaterThan(0);
      expect(completed.finishedSlices).toBeGreaterThan(0);
      expect(completed.worstSliceMs).toBeGreaterThanOrEqual(0);
      expect(completed.elapsedMs).toBeGreaterThanOrEqual(0);
    });

    it('anchors the ground planes where the camera ended up, not where it started', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(busyWorld(), { incremental: true });
      // The player keeps driving while the world builds.
      world.setAnchor(500, -300);
      let guard = 0;
      while (world.pump(0) && guard < 10_000) guard += 1;

      const ground = scene.getObjectByName('world:ground')?.children[0];
      expect(ground?.position.x).toBe(500);
      expect(ground?.position.z).toBe(-300);
    });

    it('dithers the ground plane like the sky it meets at the horizon', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      data.parks.push({ id: 'lawn', kind: 'park', rings: [[{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }, { x: 0, z: 40 }]] });
      world.replace(data);

      const ground = scene.getObjectByName('world:ground')?.children[0] as THREE.Mesh;
      expect((ground.material as THREE.Material).dithering).toBe(true);
      const lawn = scene.getObjectByName('world:parks')?.children[0] as THREE.Mesh;
      expect((lawn.material as THREE.Material).dithering).toBe(true);
      world.dispose();
    });

    it('lays a pattern over the ground and each landuse polygon by its cover, at every tier, and none with Ground patterns off', () => {
      const square = (x: number, z: number, size: number) => [[{ x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size }]];
      const data = worldData('maplibre');
      data.parks.push(
        { id: 'meadow', kind: 'grass', cover: 'meadow', rings: square(0, 0, 40) },
        { id: 'verge', kind: 'grass', rings: square(60, 0, 40) },
        // Longer along z: its stripes step along z.
        { id: 'pitch', kind: 'pitch', rings: [[{ x: 120, z: 0 }, { x: 160, z: 0 }, { x: 160, z: 100 }, { x: 120, z: 100 }]] },
      );
      const build = (quality: 'balanced' | 'performance', retro = TEST_RENDER_OPTIONS.retro, groundPatterns = true) => {
        const scene = new THREE.Scene();
        const world = createThreeWorld(scene);
        world.setRenderOptions({ ...applyQualityPreset(TEST_RENDER_OPTIONS, quality), retro, groundPatterns });
        world.replace(data);
        const ground = scene.getObjectByName('world:ground')?.children[0] as THREE.Mesh;
        const meshes = (scene.getObjectByName('world:parks')?.children ?? []) as THREE.Mesh[];
        const parks = new Map(meshes
          .filter((mesh) => !recordList(mesh).length)
          .map((mesh) => [(mesh.userData[INSPECTION_USER_DATA_KEY] as { id: string }).id, mesh.material as THREE.MeshStandardMaterial]));
        // Every polygon's material, the merged meshes' included: a pattern with no frame of
        // its own is drawn together with the others of its kind.
        const materials = new Map<string, THREE.MeshStandardMaterial>();
        for (const mesh of meshes) {
          const records = recordList(mesh);
          for (const record of records.length ? records : [mesh.userData[INSPECTION_USER_DATA_KEY] as { id: string }]) materials.set(record.id, mesh.material as THREE.MeshStandardMaterial);
        }
        // Each polygon's colour, wherever it is drawn: its material's, or its vertices' in a
        // merged mesh, read at the first corner of its first triangle there.
        const colors = new Map<string, THREE.Color>();
        for (const mesh of meshes) {
          const records = recordList(mesh);
          if (!records.length) {
            colors.set((mesh.userData[INSPECTION_USER_DATA_KEY] as { id: string }).id, (mesh.material as THREE.MeshStandardMaterial).color);
            continue;
          }
          const color = mesh.geometry.getAttribute('color');
          records.forEach((record, face) => {
            if (colors.has(record.id)) return;
            const corner = mesh.geometry.index ? mesh.geometry.index.getX(face * 3) : face * 3;
            colors.set(record.id, new THREE.Color(color.getX(corner), color.getY(corner), color.getZ(corner)));
          });
        }
        /** A merged polygon's pattern attribute, at its first corner. */
        const laid = (id: string, name: string) => {
          for (const mesh of meshes) {
            const face = recordList(mesh).findIndex((record) => record.id === id);
            if (face < 0) continue;
            return new THREE.Vector4().fromBufferAttribute(
              mesh.geometry.getAttribute(name) as THREE.BufferAttribute, mesh.geometry.index ? mesh.geometry.index.getX(face * 3) : face * 3,
            );
          }
          throw new Error(`${id} is in no merged mesh`);
        };
        return { world, ground, parks, materials, meshes, colors, laid };
      };

      const { world, ground, parks, materials, colors, laid } = build('balanced');
      const groundMaterial = ground.material as THREE.MeshStandardMaterial;
      expect(groundMaterial.customProgramCacheKey()).toContain('|surface');
      expect(groundMaterial.defines).toHaveProperty('SURFACE_LAWN_ATTRIBUTE');
      expect(ground.geometry.getAttribute(SURFACE_LAWN_ATTRIBUTE)?.count).toBe(ground.geometry.getAttribute('position').count);
      const uniforms = (id: string) => materials.get(id)?.userData[SURFACE_UNIFORMS_KEY] as SurfaceUniforms;
      expect(laid('meadow', SURFACE_TONE_ATTRIBUTE).y).toBeCloseTo(surfacePatternFor('meadow').dry, 4);
      expect(laid('verge', SURFACE_TONE_ATTRIBUTE).y).toBeCloseTo(surfacePatternFor('grass').dry, 4);
      const pitch = uniforms('pitch');
      expect(pitch.uSurfaceMarks.value.x).toBeGreaterThan(0);
      expect(Math.abs(pitch.uSurfaceFrame.value.y)).toBeCloseTo(1, 5);
      // The meadow is not the verge's colour either.
      expect(colors.get('meadow')!.equals(colors.get('verge')!)).toBe(false);
      // Drawn together, whatever their patterns; the pitch has a frame, so a mesh of its own.
      expect(materials.get('meadow')).toBe(materials.get('verge'));
      expect(parks.has('pitch')).toBe(true);
      expect(materials.get('meadow')!.defines).toHaveProperty('SURFACE_PATTERN_ATTRIBUTES');
      world.dispose();

      expect(groundMaterial).toBeInstanceOf(THREE.MeshStandardMaterial);
      for (const material of materials.values()) expect(material).toBeInstanceOf(THREE.MeshStandardMaterial);

      // Performance, the default tier, lays them too, on the Lambert ground: a polygon each.
      const patterned = build('performance');
      expect(patterned.ground.material).toBeInstanceOf(THREE.MeshLambertMaterial);
      expect((patterned.ground.material as THREE.Material).customProgramCacheKey()).toBe('lampPools|surface');
      expect(patterned.materials.size).toBe(3);
      for (const material of patterned.materials.values()) {
        expect(material).toBeInstanceOf(THREE.MeshLambertMaterial);
        expect(material.userData[SURFACE_UNIFORMS_KEY]).toBeDefined();
      }
      patterned.world.dispose();

      const performance = build('performance', TEST_RENDER_OPTIONS.retro, false);
      expect((performance.ground.material as THREE.Material).customProgramCacheKey()).not.toContain('|surface');
      for (const material of performance.parks.values()) expect(material.userData[SURFACE_UNIFORMS_KEY]).toBeUndefined();
      // Simple lighting: Lambert, with the same colours and the lamps' pools still on it.
      expect(performance.ground.material).toBeInstanceOf(THREE.MeshLambertMaterial);
      expect((performance.ground.material as THREE.Material).customProgramCacheKey()).toBe('lampPools');
      // Drawn together, a mesh a material variant, the colours in the vertices: under the
      // PS2 look none has a grass map, so all three are one mesh.
      expect(performance.parks.size).toBe(0);
      expect(performance.meshes.length).toBe(1);
      for (const mesh of performance.meshes) {
        expect(mesh.material).toBeInstanceOf(THREE.MeshLambertMaterial);
        expect((mesh.material as THREE.MeshLambertMaterial).vertexColors).toBe(true);
        // Biased over the ground mesh it lies flush with.
        expect((mesh.material as THREE.Material).customProgramCacheKey()).toBe('lampPools|landuseOrder');
      }
      for (const [id, material] of parks) {
        const color = performance.colors.get(id)!;
        for (const channel of ['r', 'g', 'b'] as const) expect(color[channel]).toBeCloseTo(material.color[channel], 6);
      }
      performance.world.dispose();
      // Without it the pitch's map is flatter than the verge's and the meadow's: two.
      const mapped = build('performance', false, false);
      expect(mapped.meshes.map((mesh) => (mesh.material as THREE.MeshLambertMaterial).normalScale.x).sort()).toEqual([0.25, 0.35]);
      expect(new Set(mapped.meshes.flatMap((mesh) => recordList(mesh).map((record) => record.id))))
        .toEqual(new Set(['meadow', 'verge', 'pitch']));
      mapped.world.dispose();
    });

    it('draws landuse polygons of one pattern in one mesh, the town\'s share of lawn in their vertices', () => {
      const square = (x: number, z: number, size: number) => [[{ x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size }]];
      const data = worldData('maplibre');
      data.parks.push(
        { id: 'yard-a', kind: 'residential', rings: square(0, 0, 30) },
        { id: 'yard-b', kind: 'residential', rings: square(50, 0, 30) },
        { id: 'yard-c', kind: 'residential', rings: square(100, 0, 30) },
      );
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, groundPatterns: true });
      world.replace(data);
      const meshes = (scene.getObjectByName('world:parks')?.children ?? []) as THREE.Mesh[];
      const yards = meshes.filter((mesh) => {
        return recordList(mesh).some((record) => record.id.startsWith('yard-'));
      });
      expect(yards).toHaveLength(1);
      const yardLawn = surfacePatternFor('residential').lawn;
      const lawn = yards[0].geometry.getAttribute(SURFACE_GROWTH_ATTRIBUTE);
      expect(lawn.count).toBe(yards[0].geometry.getAttribute('position').count);
      for (let index = 0; index < lawn.count; index += 1) {
        expect(lawn.getY(index)).toBeGreaterThanOrEqual(0.69 * yardLawn);
        expect(lawn.getY(index)).toBeLessThanOrEqual(yardLawn + 1e-4);
      }
      world.dispose();
    });

    it('grows grass round the camera on what the build laid, bends it with the clock, and grows none with it off', async () => {
      const data = worldData('maplibre');
      data.parks.push({ id: 'meadow', kind: 'grass', cover: 'meadow', rings: [[{ x: -40, z: -40 }, { x: 40, z: -40 }, { x: 40, z: 40 }, { x: -40, z: 40 }]] });
      data.roads.push({ id: 'lane', kind: 'residential', width: 6, points: [{ x: 10, z: -60 }, { x: 10, z: 60 }] });
      const meadowSway = (scene: THREE.Scene) => {
        const meadow = ((scene.getObjectByName('world:parks')?.children ?? []) as THREE.Mesh[])
          .find((mesh) => {
            return recordList(mesh).some((record) => record.id === 'meadow');
          })!;
        const records = recordList(meadow);
        const face = records.findIndex((record) => record.id === 'meadow');
        return meadow.geometry.getAttribute(SURFACE_GROWTH_ATTRIBUTE).getZ(meadow.geometry.index ? meadow.geometry.index.getX(face * 3) : face * 3);
      };

      // Switched off: no blades, and no gusts across the meadow either.
      const plain = new THREE.Scene();
      const without = createThreeWorld(plain);
      without.setRenderOptions({ ...TEST_RENDER_OPTIONS, grass: false });
      without.replace(data);
      without.setAnchor(0, 0);
      for (let frame = 0; frame < 30; frame += 1) without.pump(16);
      expect(plain.getObjectByName('world:grass')?.visible ?? false).toBe(false);
      expect(meadowSway(plain)).toBe(0);
      without.dispose();

      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, grass: true });
      world.replace(data);
      world.setAnchor(0, 0);
      // At the edge of the lane through the meadow, the camera behind.
      world.setAnchor(13, 0);
      const camera = new THREE.PerspectiveCamera(60, 1.6, 0.1, 2500);
      const draw = (y: number) => {
        camera.position.set(13, y, 5);
        camera.updateMatrixWorld();
        scene.onBeforeRender(null as never, scene, camera, null as never, null as never, null as never);
      };
      draw(2);
      for (let frame = 0; frame < 300; frame += 1) world.pump(16);
      draw(2);
      await new Promise((done) => { setTimeout(done, 700); });
      draw(2);
      const grass = scene.getObjectByName('world:grass') as THREE.Mesh<THREE.InstancedBufferGeometry>;
      expect(grass.visible).toBe(true);
      // The meadow's own gusts are High's alone.
      expect(meadowSway(scene)).toBe(0);
      // Outside every rebuild, like the skyline: a second build keeps the same one.
      world.replace(data);
      expect(scene.getObjectByName('world:grass')).toBe(grass);

      const roots = grass.geometry.getAttribute('tuftRoot');
      const tufts = Array.from({ length: grass.geometry.instanceCount }, (_, index) => ({ x: roots.getX(index), z: roots.getZ(index) }));
      expect(tufts.length).toBeGreaterThan(50);
      expect(tufts.some(({ x }) => x > 13)).toBe(true);
      // None on the lane.
      expect(tufts.some(({ x, z }) => z > -40 && Math.abs(x - 10) < 2.7)).toBe(false);

      const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '#include <common>\n#include <lights_physical_fragment>\n#include <lights_fragment_end>' };
      (grass.material as THREE.Material).onBeforeCompile(shader as never, null as never);
      world.setAnimationTime(30);
      const wind = windAt(30);
      expect(shader.uniforms.uWind.value.toArray()).toEqual([wind.direction.x, wind.direction.z, wind.strength, wind.flutter]);

      // Another size is planted, not built.
      expect(world.isBuilding()).toBe(false);
      world.setLiveOptions({ ...TEST_RENDER_OPTIONS, grass: true, grassSize: 2, grassWind: 0 });
      expect(world.isBuilding()).toBe(false);
      expect(shader.uniforms.uGrassSize.value).toBe(2);
      expect(shader.uniforms.uGrassLook.value.z).toBe(0);
      world.setLiveOptions({ ...TEST_RENDER_OPTIONS, grass: true });

      // Not for a camera high over it.
      draw(120);
      expect(grass.visible).toBe(false);
    });

    it('lets a buildings layer asked for by a budget change finish, however often the near tier is checked', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(busyWorld());
      const lines: string[] = [];
      world.setLogSink((_category, message) => lines.push(message));
      world.setRenderBudgetScale(0.5);
      // Checked far more often than a slow machine builds a layer between two checks.
      for (let check = 0; check < 5; check += 1) {
        world.updateVisibleBuildings({ incremental: true });
        world.pump(0);
      }
      expect(lines.filter((line) => line.startsWith('buildings layer started'))).toHaveLength(1);
      while (world.pump(1000)) { /* the rest of it */ }
      expect(lines.some((line) => line.startsWith('buildings layer swapped in'))).toBe(true);
      // Done with: the next check starts nothing.
      lines.length = 0;
      world.updateVisibleBuildings({ incremental: true });
      expect(lines).toHaveLength(0);
      world.dispose();
    });

    it('abandons a superseded rebuild instead of letting it overwrite the newer one', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(busyWorld(), { incremental: true });
      world.pump(0);

      world.replace(worldData('open'));

      expect(world.isBuilding()).toBe(false);
      expect(scene.getObjectByName('world:open')).toBeDefined();
      expect(scene.getObjectByName('world:maplibre')).toBeUndefined();
    });

    it('resets the active build timing when a newer generation supersedes it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(busyWorld(), { incremental: true });
      world.pump(0);
      const superseded = world.buildDiagnostics();

      world.replace(worldData('open'), { incremental: true });
      const replacement = world.buildDiagnostics();
      expect(replacement).toMatchObject({
        generationId: superseded.generationId + 1,
        finishedSlices: 0,
        complete: false,
        replacementCount: superseded.replacementCount + 1,
        input: { buildings: 1, roads: 0, water: 0, parks: 0, objects: 0 },
      });

      let guard = 0;
      while (world.pump(0) && guard < 10_000) guard += 1;
      expect(world.buildDiagnostics().complete).toBe(true);
    });

    it('reuses facade shader materials across a rebuild rather than recompiling them', () => {
      // Disposing the shared material cache on every rebuild forced a full shader
      // recompile per streamed world, which is expensive enough under WebGL to be felt
      // as a freeze on its own.
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('maplibre'));
      const materialOf = () => {
        let material: THREE.Material | undefined;
        scene.traverse((child) => {
          if (child instanceof THREE.Mesh && child.name.startsWith('terminalvelocity-facades:')) {
            material ??= child.material as THREE.Material;
          }
        });
        return material;
      };
      const first = materialOf();
      expect(first).toBeDefined();

      world.replace(worldData('maplibre'));

      expect(materialOf()).toBe(first);
    });
  });

  it('builds a horizontal road ribbon at the requested width', () => {
    const road = {
      id: 'road', kind: 'residential', width: 8,
      points: [{ x: -10, z: 0 }, { x: 10, z: 0 }],
    };
    const geometry = buildRoadGeometry(road);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox?.min.z).toBeCloseTo(-4);
    expect(geometry.boundingBox?.max.z).toBeCloseTo(4);
    expect(geometry.boundingBox?.min.y).toBeCloseTo(roadSurfaceElevation(road));
    // On the ground plane, not a kerb's height over the bare ground a tyre stands on.
    expect(geometry.boundingBox?.min.y).toBeGreaterThan(0);
    expect(geometry.boundingBox?.min.y).toBeLessThan(0.06);
    const normal = geometry.getAttribute('normal');
    expect(normal.getY(0)).toBeGreaterThan(0);
  });

  it('extrudes a bridge deck downward into a solid slab, unlike a plain or tunnel road', () => {
    const flat = {
      id: 'road', kind: 'residential', width: 8,
      points: [{ x: -10, z: 0 }, { x: 10, z: 0 }],
    };
    const bridge = { ...flat, id: 'bridge', structure: 'bridge' as const };
    const tunnel = { ...flat, id: 'tunnel', structure: 'tunnel' as const };

    const flatGeometry = buildRoadGeometry(flat);
    const bridgeGeometry = buildRoadGeometry(bridge);
    const tunnelGeometry = buildRoadGeometry(tunnel);

    // A plain or tunnel road stays a single top ribbon; a bridge gets an underside
    // ribbon, two side walls and two end caps, each with its own copies of the vertices
    // it needs so no face group borrows another's normal (see extrudeDeckUnderside).
    // 2N for the top, 2N underside, 2N per wall, 4 per cap: 8N+8 against the ribbon's 2N.
    const ribbon = flatGeometry.getAttribute('position').count;
    expect(bridgeGeometry.getAttribute('position').count).toBe(ribbon * 4 + 8);
    expect(tunnelGeometry.getAttribute('position').count).toBe(ribbon);

    // Every attribute buffer stays the same length as position, so the shared road
    // material never sees a mismatched vertex count.
    expect(bridgeGeometry.getAttribute('aRoadUV').count).toBe(bridgeGeometry.getAttribute('position').count);
    expect(bridgeGeometry.getAttribute('aRoadSide').count).toBe(bridgeGeometry.getAttribute('position').count);

    bridgeGeometry.computeBoundingBox();
    flatGeometry.computeBoundingBox();
    // The deck now reaches measurably below the flat ribbon's own surface — it reads
    // as a slab with real thickness rather than an infinitely thin plane.
    expect(bridgeGeometry.boundingBox!.min.y).toBeLessThan(flatGeometry.boundingBox!.min.y - 0.1);
  });

  it('tells the lane markings every vertex\'s road half-width, deck copies included, and still merges', () => {
    // The markings are laid out in metres, but a merged bucket holds roads of every width,
    // so each vertex carries its own road's half-width (in the across-direction's y).
    const narrow = { id: 'narrow', kind: 'secondary', width: 12, points: [{ x: -10, z: 0 }, { x: 10, z: 0 }] };
    const bridge = { id: 'wide', kind: 'primary', width: 14, structure: 'bridge' as const, points: [{ x: -10, z: 5 }, { x: 10, z: 30 }] };
    const geometries = [buildRoadGeometry(narrow), buildRoadGeometry(bridge)];
    expect(geometries[1].getAttribute('position').count).toBeGreaterThan(geometries[0].getAttribute('position').count);
    for (const [geometry, road] of [[geometries[0], narrow], [geometries[1], bridge]] as const) {
      const side = geometry.getAttribute('aRoadSide');
      for (let vertex = 0; vertex < side.count; vertex += 1) {
        expect(side.getY(vertex)).toBe(road.width / 2);
        // Still a unit direction in x/z, which is what the camber tilts along.
        expect(Math.hypot(side.getX(vertex), side.getZ(vertex))).toBeCloseTo(1, 6);
      }
    }
    const merged = mergeGeometries(geometries, false);
    expect(merged).not.toBeNull();
    expect(merged!.getAttribute('aRoadSide').count).toBe(merged!.getAttribute('position').count);
  });

  it('carries the slab out along an approach ramp and closes it off where the ramp reaches grade', () => {
    // The seam this fixes: OSM tags the bridge over its span alone, so the ramp carrying
    // the deck back to street level is an ordinary way. Drawn as a bare ribbon it left the
    // viaduct ending in a paper streamer hanging off the end cap of its own slab.
    const ramp = {
      id: 'ramp', kind: 'primary' as const, width: 10,
      points: [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 80, z: 0 }],
    };
    const lifted: RoadElevationProfile = {
      roadId: 'ramp', structure: 'ground', layer: 0, width: 10, unresolvedCrossings: [],
      samples: [
        { distanceAlong: 0, point: ramp.points[0], height: roadSurfaceElevation(ramp) + 4.5 },
        { distanceAlong: 40, point: ramp.points[1], height: roadSurfaceElevation(ramp) + 2.2 },
        { distanceAlong: 80, point: ramp.points[2], height: roadSurfaceElevation(ramp) },
      ],
    };
    const geometry = buildRoadGeometry(ramp, [], lifted);
    const flat = buildRoadGeometry(ramp);
    const ribbon = flat.getAttribute('position').count;

    // The ramp is a slab now, not a ribbon.
    expect(geometry.getAttribute('position').count).toBeGreaterThan(ribbon);

    // Its thickness tapers with its lift: full depth under the high end, nothing at all
    // where it has come back to street level, so the slab closes into the ground rather
    // than ending on a step.
    const position = geometry.getAttribute('position');
    const undersideDrop = (point: number) => position.getY(point * 2) - position.getY(ribbon + point * 2);
    expect(undersideDrop(0)).toBeCloseTo(0.4, 3);
    expect(undersideDrop(ribbon / 2 - 1)).toBeCloseTo(0, 3);
  });

  it('reaches past each end only as far as its profile\'s stubs, opaque from its mapped ends', () => {
    // Where a ramp carries straight on into the next way, trimJoinedStubs cuts its stub
    // short: the full one stood over the next way's surface.
    const ramp = { id: 'ramp', kind: 'primary' as const, width: 10, points: [{ x: 0, z: 0 }, { x: 40, z: 0 }] };
    const base = roadSurfaceElevation(ramp);
    const profile: RoadElevationProfile = {
      roadId: 'ramp', structure: 'ground', layer: 0, width: 10, unresolvedCrossings: [],
      samples: [
        { distanceAlong: 0, point: ramp.points[0], height: base + 0.6 },
        { distanceAlong: 40, point: ramp.points[1], height: base + 0.3 },
      ],
      stubs: { start: 0.25, end: 0.75 },
    };
    const geometry = buildRoadGeometry(ramp, [], profile);
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('aRoadUV');
    const xs = Array.from({ length: position.count }, (_v, index) => position.getX(index));
    expect(Math.min(...xs)).toBeCloseTo(-0.25, 5);
    expect(Math.max(...xs)).toBeCloseTo(40.75, 5);
    // Barely lifted, its tips still dissolve, over the stub and no further: fully opaque at
    // both mapped ends.
    for (let index = 0; index < position.count; index += 1) {
      if (Math.abs(position.getX(index)) < 1e-6 || Math.abs(position.getX(index) - 40) < 1e-6) expect(uv.getZ(index)).toBeCloseTo(1, 5);
    }
  });

  it('leaves an ordinary road on the ground a plain ribbon, with no slab to pay for', () => {
    const road = { id: 'road', kind: 'residential' as const, width: 8, points: [{ x: 0, z: 0 }, { x: 60, z: 0 }] };
    const grounded: RoadElevationProfile = {
      roadId: 'road', structure: 'ground', layer: 0, width: 8, unresolvedCrossings: [],
      samples: road.points.map((point, index) => ({
        distanceAlong: index * 60, point, height: roadSurfaceElevation(road),
      })),
    };
    expect(buildRoadGeometry(road, [], grounded).getAttribute('position').count)
      .toBe(buildRoadGeometry(road).getAttribute('position').count);
  });

  it('lights a deck like a carriageway: its surface keeps a flat-up normal and its walls do not', () => {
    // A road ribbon is two vertices wide, so every vertex of the deck surface is also a
    // wall corner. Sharing them let computeVertexNormals average the wall in, which tilted
    // the deck's own normal outward — by different amounts on its two sides — and lit a
    // flat carriageway as a shallow lopsided roof.
    const flat = { id: 'road', kind: 'primary' as const, width: 10, points: [{ x: 0, z: 0 }, { x: 60, z: 0 }] };
    const deck = buildRoadGeometry({ ...flat, id: 'deck', structure: 'bridge' as const, layer: 1 });
    const normal = deck.getAttribute('normal');
    const position = deck.getAttribute('position');

    // The top ribbon is the first 2N vertices, and every one of them faces straight up —
    // exactly what the same road without a deck gets.
    const ribbon = buildRoadGeometry(flat).getAttribute('position').count;
    for (let vertex = 0; vertex < ribbon; vertex += 1) {
      expect(normal.getY(vertex)).toBeCloseTo(1, 5);
    }

    // ...and the slab is genuinely closed, so it is a well-behaved shadow caster: every
    // face direction a box has is present, none of them borrowing the deck's up-normal.
    let downward = 0;
    let sideways = 0;
    let endOn = 0;
    for (let vertex = ribbon; vertex < normal.count; vertex += 1) {
      if (normal.getY(vertex) < -0.99) downward += 1;
      if (Math.abs(normal.getZ(vertex)) > 0.99) sideways += 1;
      if (Math.abs(normal.getX(vertex)) > 0.99) endOn += 1;
    }
    expect(downward).toBe(ribbon);
    expect(sideways).toBe(ribbon * 2);
    expect(endOn).toBe(8);
    // The underside sits a slab's thickness below the surface it mirrors.
    expect(position.getY(ribbon)).toBeCloseTo(position.getY(0) - 0.4, 5);
  });

  it('joins segments at a bend with one shared, correctly mitered vertex pair (no gap/overlap)', () => {
    // An L-shaped road: straight east, then straight north.
    const road = {
      id: 'bend', kind: 'residential', width: 6,
      points: [{ x: -20, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 20 }],
    };
    const geometry = buildRoadGeometry(road);
    const position = geometry.getAttribute('position');
    // 3 mapped points plus one endpoint stub at each end (see extendRoadEndpoints)
    // × 2 (left/right) = 10 vertices total: the incoming and outgoing segment at the
    // bend share the exact same joint vertices (indices 4/5) instead of each segment
    // emitting its own — that's what makes the ribbon continuous instead of a chain of
    // independently-gapped/overlapping quads.
    expect(position.count).toBe(10);
    // A 90° bend's miter is the bisector stretched by 1/cos(45°) = √2, a known
    // identity for miter joins — so the joint vertex sits √2·halfWidth from the
    // centerline point instead of halfWidth (which would undershoot the corner).
    const joint = new THREE.Vector3(0, position.getY(4), 0);
    const jointLeft = new THREE.Vector3().fromBufferAttribute(position, 4);
    expect(joint.distanceTo(jointLeft)).toBeCloseTo(3 * Math.SQRT2, 3);
  });

  it('carries an aRoadUV attribute with cumulative arc length and a -1..1 cross-width axis', () => {
    const road = {
      id: 'uv', kind: 'primary', width: 10,
      points: [{ x: 0, z: 0 }, { x: 30, z: 0 }],
    };
    const geometry = buildRoadGeometry(road);
    const roadUV = geometry.getAttribute('aRoadUV');
    expect(roadUV).toBeDefined();
    // Each end gains a stub half the road's own width long (see extendRoadEndpoints, so
    // two roads meeting at a junction visually overlap) — a 30m road at width 10 becomes
    // 40m (5m added at each end) end to end, over four point pairs: start stub, mapped
    // start, mapped end, end stub.
    expect(roadUV.count).toBe(8);
    expect(roadUV.getX(0)).toBeCloseTo(0);
    expect(roadUV.getX(2)).toBeCloseTo(5);
    expect(roadUV.getX(4)).toBeCloseTo(35);
    expect(roadUV.getX(6)).toBeCloseTo(40);
    // One side of the ribbon is +1, the other -1, on both ends.
    expect(Math.abs(roadUV.getY(0))).toBeCloseTo(1);
    expect(roadUV.getY(0)).toBeCloseTo(-roadUV.getY(1));
  });

  it('ramps the aRoadUV tip channel across exactly the stretch the endpoints were extended by', () => {
    // z is what the shader dissolves the tip with: 0 at the extended tip so the ribbon
    // trails off instead of ending on a hard lip, back to 1 by the road's own mapped end
    // so nothing that was actually surveyed is faded.
    //
    // The channel is a *vertex* attribute, so it can only say "opaque from here" at a
    // vertex that exists. A straight two-point way — the commonest shape in a vector
    // tile — has only two, and when the extension moved them outward instead of adding
    // its own, both were tips reading 0 and the interpolation between them left the whole
    // ribbon transparent. Hence the mapped endpoints staying put.
    const road = {
      id: 'cap', kind: 'primary', width: 10,
      points: [{ x: 0, z: 0 }, { x: 30, z: 0 }],
    };
    const roadUV = buildRoadGeometry(road).getAttribute('aRoadUV');
    expect(roadUV.itemSize).toBe(3);

    // Vertices 0/1 are the start stub's tip and 6/7 the end stub's; 2/3 and 4/5 are the
    // road's own mapped ends, fully opaque, with nothing faded in between them.
    expect(roadUV.getZ(0)).toBeCloseTo(0);
    expect(roadUV.getZ(2)).toBeCloseTo(1);
    expect(roadUV.getZ(4)).toBeCloseTo(1);
    expect(roadUV.getZ(6)).toBeCloseTo(0);

    // Nothing about that depends on the road having interior points of its own.
    const withInteriorPoint = buildRoadGeometry({
      id: 'cap2', kind: 'primary', width: 10,
      points: [{ x: 0, z: 0 }, { x: 5, z: 0 }, { x: 30, z: 0 }],
    }).getAttribute('aRoadUV');
    for (let vertex = 2; vertex <= 7; vertex += 1) expect(withInteriorPoint.getZ(vertex)).toBeCloseTo(1);
  });

  it('leaves the tip channel opaque where the road is a deck standing off the ground', () => {
    // A deck's end hands over to the approach ramp that continues it, not to the ground,
    // so there is nothing there to dissolve into — and the underside/side walls/end caps
    // copy this same channel, so fading it makes the whole slab see-through at its ends.
    const deck = {
      id: 'deck', kind: 'primary' as const, width: 10, structure: 'bridge' as const, layer: 1,
      points: [{ x: 0, z: 0 }, { x: 30, z: 0 }],
    };
    const lifted = {
      roadId: 'deck', structure: 'bridge' as const, layer: 1, width: 10, unresolvedCrossings: [],
      samples: [
        { distanceAlong: 0, point: deck.points[0], height: 5 },
        { distanceAlong: 30, point: deck.points[1], height: 5 },
      ],
    };
    const roadUV = buildRoadGeometry(deck, [], lifted).getAttribute('aRoadUV');
    for (let vertex = 0; vertex < roadUV.count; vertex += 1) expect(roadUV.getZ(vertex)).toBeCloseTo(1);
  });

  it('extends each end past its own mapped point, so two roads meeting at a shared junction node overlap instead of leaving a gap', () => {
    // Two independent roads sharing an intended junction at (100, 0) — as if two
    // separate OSM ways were mapped meeting exactly there.
    const roadA = { id: 'a', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
    const roadB = { id: 'b', kind: 'residential', width: 8, points: [{ x: 100, z: 0 }, { x: 200, z: 0 }] };
    const a = buildRoadGeometry(roadA);
    const b = buildRoadGeometry(roadB);
    a.computeBoundingBox();
    b.computeBoundingBox();

    // Each ribbon actually reaches past x=100 into the other's territory (half its own
    // width past the shared point), not stopping exactly at the mapped junction.
    expect(a.boundingBox!.max.x).toBeGreaterThan(100);
    expect(b.boundingBox!.min.x).toBeLessThan(100);
    // ...and the true endpoint (x=0 / x=200) is left untouched.
    expect(a.boundingBox!.min.x).toBeCloseTo(0 - 4); // half of width 8
    expect(b.boundingBox!.max.x).toBeCloseTo(200 + 4);
  });

  it('floors the endpoint extension for very narrow roads instead of an unnoticeably small one', () => {
    // width/2 alone would extend this 0.6m-wide path by just 0.3m — the 0.5m floor
    // takes over instead, so even a very narrow path still bridges a typical gap.
    const path = { id: 'p', kind: 'path', width: 0.6, points: [{ x: 0, z: 0 }, { x: 50, z: 0 }] };
    const geometry = buildRoadGeometry(path);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.x).toBeCloseTo(-0.5);
    expect(geometry.boundingBox!.max.x).toBeCloseTo(50.5);
  });

  it('hands a deck over to its approach at the same height, so the two ribbons meet instead of stepping', () => {
    // The rendered check behind the profile-level one in roadElevationProfile.test.ts:
    // the deck's own vertices and the approach's have to agree at the node they share,
    // because that is what the player drives across.
    const span = { id: 'span', kind: 'primary', width: 10, structure: 'bridge' as const, layer: 1, points: [{ x: -15, z: 0 }, { x: 15, z: 0 }] };
    const under = { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -60 }, { x: 0, z: 60 }] };
    const east = { id: 'east', kind: 'primary', width: 10, points: [{ x: 15, z: 0 }, { x: 160, z: 0 }] };
    const profiles = buildRoadElevationProfiles([span, under, east], [], { baseElevation: roadSurfaceElevation });

    // Centerline height at each mapped point, read off the built ribbon rather than the
    // profile, so this covers the geometry path end to end.
    const centers = (road: typeof span | typeof east) => {
      const position = buildRoadGeometry(road, [], profiles.get(road.id)).getAttribute('position');
      const out: { x: number; y: number }[] = [];
      // Only the top ribbon: both of these roads are decks now (the approach carries the
      // span's lift, so it is extruded too), and everything past the ribbon's own
      // 2-per-sample pairs is underside and wall. Counted from the profile's samples, which
      // carry the vertices a crossing's span puts into the deck as well as the mapped points.
      const ribbon = (Math.max(road.points.length, profiles.get(road.id)?.samples.length ?? 0) + 2) * 2;
      for (let vertex = 0; vertex < ribbon; vertex += 2) out.push({ x: position.getX(vertex), y: position.getY(vertex) });
      return out;
    };
    const deck = centers(span);
    const approach = centers(east);

    // The deck's east end and the approach's west end are the same junction node...
    const deckEnd = deck.find((point) => Math.abs(point.x - 15) < 1e-6)!;
    const approachStart = approach.find((point) => Math.abs(point.x - 15) < 1e-6)!;
    expect(approachStart.y).toBeCloseTo(deckEnd.y, 6);
    // ...the deck is genuinely up in the air there, not merely consistent at ground level...
    expect(deckEnd.y).toBeGreaterThan(2);
    // ...and the approach has come back down to street level by its far end.
    expect(approach[approach.length - 1].y).toBeCloseTo(roadSurfaceElevation(east), 1);

    // Physics reads the same profiles, so a vehicle rolling off the deck onto the
    // approach is grounded on the ramp it can see rather than snapping to the terrain
    // under it — the "no snapping between terrain and road heights" half of backlog 8.
    expect(roadElevationAtPoint(15, 0, profiles)).toBeCloseTo(deckEnd.y, 6);
    expect(roadElevationAtPoint(40, 0, profiles)!).toBeGreaterThan(roadSurfaceElevation(east));
  });

  it('draws an elevated deck in its own depth-writing pass, after the roads it crosses over', () => {
    // A bridge tagged over the span, an ordinary street passing under it, and the street
    // the deck hands over to at each end.
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace({
      ...worldData('maplibre'),
      roads: [
        { id: 'span', kind: 'primary', width: 10, structure: 'bridge', layer: 1, points: [{ x: -15, z: 0 }, { x: 15, z: 0 }] },
        { id: 'under', kind: 'residential', width: 8, points: [{ x: 0, z: -60 }, { x: 0, z: 60 }] },
        { id: 'east', kind: 'primary', width: 10, points: [{ x: 15, z: 0 }, { x: 160, z: 0 }] },
      ],
    });

    // Carriageways only: the parapet is the street layer's, ordinary opaque geometry in its
    // own material, and plays no part in the road layering this test is about.
    // The asphalt, not its paint or a deck's gutters, which are laid over whatever they mark
    // and write no depth.
    const meshes = (scene.getObjectByName('world:roads')?.children ?? [])
      .filter((child): child is THREE.Mesh => child instanceof THREE.Mesh
        && !child.name.startsWith('world:road-paint') && child.name !== 'world:road-edges:raised');
    const materialOf = (mesh: THREE.Mesh) => mesh.material as THREE.ShaderMaterial;
    const decks = meshes.filter((mesh) => materialOf(mesh).depthWrite);
    const grounded = meshes.filter((mesh) => !materialOf(mesh).depthWrite);
    expect(decks.length).toBeGreaterThan(0);
    expect(grounded.length).toBeGreaterThan(0);

    // Without the depth write, the street underneath paints straight over the deck
    // crossing above it — the single most obvious way a grade separation reads as broken.
    // With it, and with every deck drawn after every ground ribbon, the deck covers.
    const lowestDeck = Math.min(...decks.map((mesh) => mesh.renderOrder));
    const highestGround = Math.max(...grounded.map((mesh) => mesh.renderOrder));
    expect(lowestDeck).toBeGreaterThan(highestGround);

    // The two variants are separate materials, not one mutated in place, so a ground
    // ribbon never inherits the deck's depth behavior.
    const deckMaterials = new Set(decks.map(materialOf));
    for (const mesh of grounded) expect(deckMaterials.has(materialOf(mesh))).toBe(false);

    // A deck is the one road geometry with a world underneath it to shadow. A ground
    // ribbon can only cast onto itself, which is why it still doesn't.
    for (const mesh of decks) expect(mesh.castShadow).toBe(true);
    for (const mesh of grounded) expect(mesh.castShadow).toBe(false);
    for (const mesh of meshes) expect(mesh.receiveShadow).toBe(true);
  });

  it('gives intersecting road meshes stable, class-aware elevation layers', () => {
    const residential = { id: 'local-a', kind: 'residential', width: 7, points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] };
    const primary = { ...residential, id: 'main-a', kind: 'primary' };
    expect(roadSurfaceElevation(primary)).toBeGreaterThan(roadSurfaceElevation(residential));
    expect(roadSurfaceElevation(residential)).toBe(roadSurfaceElevation(residential));
  });

  it('separates road classes by more than the depth buffer can lose, and ignores road id', () => {
    const residential = { id: 'local-a', kind: 'residential', width: 7, points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] };
    const tertiary = { ...residential, id: 'local-b', kind: 'tertiary' };
    expect(roadSurfaceElevation(tertiary) - roadSurfaceElevation(residential)).toBeGreaterThanOrEqual(0.005);
    // Two roads of the same class sit at exactly one height; same-class overlaps are
    // resolved by draw order, not by sub-millimeter elevation noise nothing can see.
    expect(roadSurfaceElevation({ ...residential, id: 'a-totally-different-id' }))
      .toBe(roadSurfaceElevation(residential));
  });

  it('stands every class of road within a few centimetres of the ground physics rests on', () => {
    // The same base the profile builder grades profiled roads to, so the two kinds of
    // road meet without a step.
    const kinds = ['path', 'footway', 'service', 'residential', 'minor', 'unknown', 'tertiary', 'secondary', 'primary', 'trunk', 'motorway'];
    for (const kind of kinds) {
      const height = roadSurfaceElevation({ id: kind, kind, width: 6, points: [] });
      expect(height).toBeGreaterThanOrEqual(ROAD_BASE_ELEVATION);
      expect(height).toBeLessThanOrEqual(0.075);
    }
  });

  it('pins each road to a camera-independent draw slot so same-class junctions cannot flicker', () => {
    const a = { id: 'local-a', kind: 'residential', width: 7, points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] };
    const b = { ...a, id: 'local-b' };
    expect(roadRenderOrder(a)).not.toBe(roadRenderOrder(b));
    expect(roadRenderOrder(a)).toBe(roadRenderOrder({ ...a }));
    // Draw order agrees with the elevation layering rather than fighting it.
    expect(roadRenderOrder({ ...a, kind: 'motorway' })).toBeGreaterThan(roadRenderOrder({ ...a, kind: 'footway' }));
    expect(Number.isInteger(roadRenderOrder(a))).toBe(true);
  });

  it('draws every class of road on the ground as one surface, with its lines laid over it', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push(
      { id: 'local-a', kind: 'residential', width: 7, points: [{ x: 10, z: 10 }, { x: 110, z: 10 }] },
      { id: 'local-b', kind: 'tertiary', width: 7, points: [{ x: 10, z: 40 }, { x: 110, z: 40 }] },
      { id: 'main-a', kind: 'primary', width: 10, points: [{ x: 10, z: 70 }, { x: 110, z: 70 }] },
      { id: 'motorway-a', kind: 'motorway', width: 14, oneway: 1, points: [{ x: 10, z: 100 }, { x: 110, z: 100 }] },
    );
    world.replace(data);

    const roadsGroup = scene.getObjectByName('world:roads')!;
    const surfaces = roadsGroup.children.filter((child) => child.name === 'world:road-surface:carriageway') as THREE.Mesh[];
    // One material for every class: a slip road joining a street does not change grey.
    expect(surfaces.length).toBeGreaterThan(0);
    expect(new Set(surfaces.map((mesh) => mesh.material)).size).toBe(1);
    for (const z of [10, 40, 70, 100]) expect(surfaces.some((mesh) => coversPoint(mesh.geometry, 60, z))).toBe(true);
    expect(surfaces.some((mesh) => coversPoint(mesh.geometry, 60, 25))).toBe(false);
    // The inspector reads the surface as one thing.
    expect(surfaces[0].userData[INSPECTION_USER_DATA_KEY]).toMatchObject({ category: 'road', id: 'road-surface:carriageway' });

    // The main road's centre line and the motorway's lines are paint of their own, over
    // the surface, and so is the tertiary's centre line: a residential street has none.
    const paint = roadsGroup.children.find((child) => child.name === 'world:road-paint') as THREE.Mesh;
    expect(paint).toBeDefined();
    expect(paint.renderOrder).toBeGreaterThan(surfaces[0].renderOrder);
    const position = paint.geometry.getAttribute('position');
    // Of lines, not of the wheel tracks under them, which every one of these has.
    const weight = paint.geometry.getAttribute('aRoadPaint');
    const near = (z: number, tracks = false) => Array.from({ length: position.count }, (_, index) => index)
      .some((index) => (weight.getX(index) === 0) === tracks && Math.abs(position.getZ(index) - z) < 0.5);
    expect(near(70)).toBe(true);
    expect(near(100 - 7 + 0.35)).toBe(true);
    expect(near(40)).toBe(true);
    expect(near(10)).toBe(false);
    expect(near(10 - 1.75 + 1.35, true)).toBe(true);
  });

  it('raises a road above a park/landuse mound it runs through instead of being buried inside it', () => {
    const road = { id: 'through-park', kind: 'residential', width: 6, points: [{ x: 0, z: 0 }, { x: 10, z: 0 }] };
    const forest = { id: 'forest-a', kind: 'forest', rings: [[{ x: -5, z: -5 }, { x: 15, z: -5 }, { x: 15, z: 5 }, { x: -5, z: 5 }]] };

    const bare = buildRoadGeometry(road);
    const cleared = buildRoadGeometry(road, computeTerrainClearance([forest]));
    bare.computeBoundingBox();
    cleared.computeBoundingBox();

    // Wood banks rise 0.6-1.1m (see parkExtrusionHeight); the road's own baseline
    // elevation is under 0.19, so without clearance it would sit inside the solid bank.
    expect(bare.boundingBox!.min.y).toBeLessThan(0.6);
    expect(cleared.boundingBox!.min.y).toBeGreaterThan(0.6);
    expect(cleared.boundingBox!.min.y).toBeGreaterThan(bare.boundingBox!.min.y);
  });

  it('samples terrain height by actual containment, not by bounding box', () => {
    // An L-shaped wood. Its bounding box covers the whole 100x100 square, but the
    // notch at (80, 80) is open ground — a road or a tree there stands at zero.
    const wood = {
      id: 'l-shaped', kind: 'forest',
      rings: [[
        { x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 40 },
        { x: 40, z: 40 }, { x: 40, z: 100 }, { x: 0, z: 100 },
      ]],
    };
    const clearance = computeTerrainClearance([wood]);

    expect(terrainHeightAt({ x: 20, z: 20 }, clearance)).toBeGreaterThan(0.6);
    expect(terrainHeightAt({ x: 80, z: 80 }, clearance)).toBe(0);
    expect(terrainHeightAt({ x: 500, z: 500 }, clearance)).toBe(0);
    expect(terrainHeightAt({ x: 20, z: 20 }, [])).toBe(0);
  });

  it('reports the tallest terrain under a point where polygons overlap', () => {
    const ring = [[{ x: 0, z: 0 }, { x: 50, z: 0 }, { x: 50, z: 50 }, { x: 0, z: 50 }]];
    const clearance = computeTerrainClearance([
      { id: 'grass', kind: 'grass', rings: ring },
      { id: 'wood', kind: 'wood', rings: ring },
    ]);
    // The wood is the taller of the two, and it is the one a road has to clear.
    expect(terrainHeightAt({ x: 25, z: 25 }, clearance)).toBeGreaterThan(0.6);
  });

  it('keeps landuse low enough that its edges are not cliffs', () => {
    // Polygon boundaries are a data seam, not a feature of the ground: anything tall
    // enough to read as a step turns every park border into a wall.
    const height = (kind: string, id: string) => {
      const geometry = buildParkGeometry({
        id, kind, rings: [[{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }, { x: 0, z: 40 }]],
      });
      geometry.computeBoundingBox();
      return geometry.boundingBox!.max.y;
    };
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      expect(height('forest', id)).toBeLessThan(1.2);
      expect(height('park', id)).toBeLessThan(0.2);
      // Still off the ground plane, which is what keeps duplicate polygons apart.
      expect(height('park', id)).toBeGreaterThan(0.05);
    }
  });

  it('builds an inward foam band around a water polygon instead of a hard shoreline edge', () => {
    const ring = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }, { x: 0, z: 40 }];
    const geometry = buildShorelineGeometry(ring, 0.02, 1.6);
    expect(geometry).not.toBeNull();
    geometry!.computeBoundingBox();

    // Two rings of vertices: the water's own boundary and one offset inward by the
    // band width — never outward over land, which the boundary alone can't guarantee
    // (a slightly-too-wide band on a small or concave pond would fold back on itself).
    const position = geometry!.getAttribute('position');
    expect(position.count).toBe(ring.length * 2);
    expect(geometry!.boundingBox!.min.x).toBeCloseTo(0);
    expect(geometry!.boundingBox!.max.x).toBeCloseTo(40);

    // Foam is brightest at the true shoreline and fades into the water's own tint —
    // it blends into the surface it sits on rather than needing its own alpha channel.
    const color = geometry!.getAttribute('color');
    const outerBrightness = color.getX(0) + color.getY(0) + color.getZ(0);
    const innerBrightness = color.getX(ring.length) + color.getY(ring.length) + color.getZ(ring.length);
    expect(outerBrightness).toBeGreaterThan(innerBrightness);
  });

  it('returns null for a shoreline band on a degenerate ring', () => {
    expect(buildShorelineGeometry([], 0.02, 1.6)).toBeNull();
    expect(buildShorelineGeometry([{ x: 0, z: 0 }, { x: 1, z: 0 }], 0.02, 1.6)).toBeNull();
  });

  it('keeps the foam band inward everywhere on a concave (L-shaped) water polygon', () => {
    // An L-shaped pond, the shape the old centroid-direction offset broke on: the
    // reflex (inner) corner's "toward the centroid" direction points roughly along the
    // notch, not into the water on either side of it, so a foam vertex built that way
    // could land outside the ring entirely. insetRing's per-edge miter has no such
    // failure mode.
    const lShape = [
      { x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 20 },
      { x: 20, z: 20 }, { x: 20, z: 40 }, { x: 0, z: 40 },
    ];
    const geometry = buildShorelineGeometry(lShape, 0.02, 1.6);
    expect(geometry).not.toBeNull();
    const position = geometry!.getAttribute('position');
    const pointInRing = (x: number, z: number) => {
      let inside = false;
      for (let i = 0, j = lShape.length - 1; i < lShape.length; j = i, i += 1) {
        const a = lShape[i];
        const b = lShape[j];
        if (((a.z > z) !== (b.z > z)) && x < ((b.x - a.x) * (z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x) {
          inside = !inside;
        }
      }
      return inside;
    };
    // The inner ring (indices lShape.length..2*lShape.length-1) must stay inside the
    // water polygon, never fold out over land.
    for (let i = lShape.length; i < position.count; i += 1) {
      expect(pointInRing(position.getX(i), position.getZ(i))).toBe(true);
    }
  });

  it('washes the shallows in from the shore and fades them out where wading ends', () => {
    const ring = [{ x: 0, z: 0 }, { x: 80, z: 0 }, { x: 80, z: 80 }, { x: 0, z: 80 }];
    const geometry = buildShallowsGeometry(ring, 0.02, WATER_SHELF_WIDTH)!;
    expect(geometry).not.toBeNull();

    const color = geometry.getAttribute('color');
    // Four components, which is what lets the band end in open water without a seam:
    // opaque bottom-colour at the shore, fully transparent at the shelf edge.
    expect(color.itemSize).toBe(4);
    expect(color.getW(0)).toBeGreaterThan(0.2);
    expect(color.getW(ring.length)).toBe(0);

    // The band reaches exactly as far in as the depth model says you can still stand.
    const position = geometry.getAttribute('position');
    expect(position.getX(ring.length)).toBeCloseTo(WATER_SHELF_WIDTH, 5);
  });

  it('narrows a band rather than folding it inside-out on water too small to hold it', () => {
    // insetRing miters corners inward with no notion of the ring running out of interior,
    // so an inset wider than the polygon's own half-width turns the inner ring inside-out
    // and the band draws back over itself. A 6m-wide stream cannot hold a 7m shelf.
    const narrow = [{ x: 0, z: 0 }, { x: 200, z: 0 }, { x: 200, z: 6 }, { x: 0, z: 6 }];
    const geometry = buildShallowsGeometry(narrow, 0.02, WATER_SHELF_WIDTH)!;
    expect(geometry).not.toBeNull();
    const position = geometry.getAttribute('position');
    for (let index = narrow.length; index < position.count; index += 1) {
      // Every inner vertex still inside the stream, on the correct side of both banks.
      expect(position.getZ(index)).toBeGreaterThan(0);
      expect(position.getZ(index)).toBeLessThan(6);
    }
  });

  it('builds no band at all for water narrower than the band would be', () => {
    const sliver = [{ x: 0, z: 0 }, { x: 200, z: 0 }, { x: 200, z: 0.05 }, { x: 0, z: 0.05 }];
    expect(buildShallowsGeometry(sliver, 0.02, WATER_SHELF_WIDTH)).toBeNull();
    expect(buildShorelineGeometry(sliver, 0.02, 1.6)).toBeNull();
  });

  it('draws no shore along a seam, and runs the shores either side of it right up to it', () => {
    // A tile's copy of a lake, cut at the tile's corner, along its east (x=80) and north
    // (z=80) edges: the water goes on in the next tiles' copies, so neither edge is a shore
    // (WorldArea.seams).
    const ring = [{ x: 0, z: 0 }, { x: 80, z: 0 }, { x: 80, z: 80 }, { x: 0, z: 80 }, { x: 0, z: 0 }];
    const seams = [[false, true, true, false, false]];
    for (const [geometry, width] of [
      [buildShallowsGeometry(ring, 0.02, WATER_SHELF_WIDTH, [], seams)!, WATER_SHELF_WIDTH],
      [buildShorelineGeometry(ring, 0.02, 1.6, [], seams)!, 1.6],
    ] as const) {
      // Nothing along either seam, out to the corner where they meet.
      expect(coversPoint(geometry, 79.5, 40)).toBe(false);
      expect(coversPoint(geometry, 40, 79.5)).toBe(false);
      expect(coversPoint(geometry, 80 - width * 0.3, 80 - width * 0.6)).toBe(false);
      expect(coversPoint(geometry, 0.5, 40)).toBe(true);
      expect(coversPoint(geometry, 40, 0.5)).toBe(true);
      // The south and west shores' bands full width right up to the seams, where the next
      // copies' take over: mitred into the corner, each stopped a band's width short of it.
      expect(coversPoint(geometry, 79.8, width * 0.6)).toBe(true);
      expect(coversPoint(geometry, width * 0.6, 79.8)).toBe(true);
    }
  });

  it('stacks the three water layers in the order they read: surface, shallows, then foam', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.water.push({
      id: 'bay',
      kind: 'water',
      rings: [[{ x: 0, z: 0 }, { x: 80, z: 0 }, { x: 80, z: 80 }, { x: 0, z: 80 }]],
    });
    world.replace(data);

    const surface = scene.getObjectByName('world:water-surface:bay') as THREE.Mesh;
    const shallows = scene.getObjectByName('world:water-shallows:bay') as THREE.Mesh;
    const foam = scene.getObjectByName('world:water-shoreline:bay') as THREE.Mesh;
    expect(shallows).toBeInstanceOf(THREE.Mesh);
    expect(surface.renderOrder).toBeLessThan(shallows.renderOrder);
    expect(shallows.renderOrder).toBeLessThan(foam.renderOrder);
    // And each sits a hair above the one below it, all measured off the same datum.
    const heightOf = (mesh: THREE.Mesh) => {
      mesh.geometry.computeBoundingBox();
      return mesh.geometry.boundingBox!.max.y;
    };
    expect(heightOf(shallows)).toBeGreaterThan(heightOf(surface));
    expect(heightOf(foam)).toBeGreaterThan(heightOf(shallows));
  });

  it('cuts islands out of the water and gives each a shore, where the water index already has land', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    const outer = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 0, z: 100 }];
    const island = [{ x: 40, z: 40 }, { x: 60, z: 40 }, { x: 60, z: 60 }, { x: 40, z: 60 }];
    data.water.push({ id: 'lake', kind: 'water', rings: [outer, island] });
    world.replace(data);

    const surface = scene.getObjectByName('world:water-surface:lake') as THREE.Mesh;
    const position = surface.geometry.getAttribute('position');
    const index = surface.geometry.getIndex()!;
    const inIsland = (x: number, z: number) => x > 40 && x < 60 && z > 40 && z < 60;
    for (let triangle = 0; triangle < index.count; triangle += 3) {
      let x = 0;
      let z = 0;
      for (let corner = 0; corner < 3; corner += 1) {
        x += position.getX(index.getX(triangle + corner)) / 3;
        z += position.getZ(index.getX(triangle + corner)) / 3;
      }
      expect(inIsland(x, z)).toBe(false);
    }
    // Which is what the water index — swimming, boats, the shelving bed — says already.
    const waterIndex = buildWaterIndex(data.water, buildTerrainIndex([]));
    expect(waterSampleAtXZ(50, 50, waterIndex)).toBeNull();
    expect(waterSampleAtXZ(20, 20, waterIndex)).not.toBeNull();

    // Both bands now run out from the island's shore into the water too.
    for (const name of ['world:water-shoreline:lake', 'world:water-shallows:lake']) {
      const band = (scene.getObjectByName(name) as THREE.Mesh).geometry.getAttribute('position');
      let aroundIsland = 0;
      for (let vertex = 0; vertex < band.count; vertex += 1) {
        const x = band.getX(vertex);
        const z = band.getZ(vertex);
        expect(inIsland(x, z)).toBe(false);
        if (x >= 30 && x <= 70 && z >= 30 && z <= 70) aroundIsland += 1;
      }
      expect(aroundIsland).toBe(8);
    }
  });

  it('runs an island\'s shore band into the water, foam at the island and never past the outer shore', () => {
    const outer = [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 0, z: 100 }];
    // Three metres off the outer shore, so the 7m shallows band has to stop short of it.
    const island = [{ x: 3, z: 40 }, { x: 23, z: 40 }, { x: 23, z: 60 }, { x: 3, z: 60 }];
    for (const geometry of [
      buildShorelineGeometry(outer, 0.02, 1.6, [island])!,
      buildShallowsGeometry(outer, 0.02, WATER_SHELF_WIDTH, [island])!,
    ]) {
      const position = geometry.getAttribute('position');
      const color = geometry.getAttribute('color');
      // The outer band's eight vertices first, then the island's: its own ring, then the
      // ring offset out from it.
      expect(position.count).toBe(16);
      for (let vertex = 8; vertex < 16; vertex += 1) {
        const x = position.getX(vertex);
        const z = position.getZ(vertex);
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(100);
        if (vertex >= 12) {
          expect(x < 3 || x > 23 || z < 40 || z > 60).toBe(true);
          expect(x).toBeGreaterThan(0.4);
        }
      }
      // Shore colour on the island's own ring, matching the outer shore's.
      for (let vertex = 8; vertex < 12; vertex += 1) {
        expect(color.getX(vertex)).toBe(color.getX(0));
        expect(color.getW(vertex)).toBe(color.getW(0));
      }
    }
  });

  it('keeps the outer shore\'s bands off an island lying just off it, and only there', () => {
    const outer = closedRing([{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 0, z: 100 }]);
    // A metre off the west shore: both bands reach further in than that.
    const island = closedRing([{ x: 1, z: 40 }, { x: 21, z: 40 }, { x: 21, z: 60 }, { x: 1, z: 60 }]);
    for (const [build, width] of [[buildShorelineGeometry, 1.6], [buildShallowsGeometry, WATER_SHELF_WIDTH]] as const) {
      const geometry = build(outer, 0.02, width, [island])!;
      for (const [x, z] of pointsInside(1, 21, 40, 60)) expect(coversPoint(geometry, x, z)).toBe(false);
      // The east shore, which no island lies off, keeps its band's full width.
      const position = geometry.getAttribute('position');
      expect(position.getX(outer.length + 1)).toBeCloseTo(100 - width, 5);
      expect(position.getX(outer.length + 2)).toBeCloseTo(100 - width, 5);
    }
    // A headland pointing at an island's side, its tip a metre short of it: no corner of
    // the island is near the shore, and the band's miter throws the tip several band
    // widths out, straight at the island.
    const bay = closedRing([
      { x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 0, z: 100 }, { x: 0, z: 55 }, { x: 29, z: 50 }, { x: 0, z: 45 },
    ]);
    const offHeadland = closedRing([{ x: 30, z: 40 }, { x: 50, z: 40 }, { x: 50, z: 60 }, { x: 30, z: 60 }]);
    const onHeadland = pointsInside(0, 29, 45, 55).filter(([x, z]) => Math.abs(z - 50) < 5 * (1 - x / 29));
    for (const [build, width] of [[buildShorelineGeometry, 1.6], [buildShallowsGeometry, WATER_SHELF_WIDTH]] as const) {
      const geometry = build(bay, 0.02, width, [offHeadland])!;
      for (const [x, z] of [...pointsInside(30, 50, 40, 60), ...onHeadland]) expect(coversPoint(geometry, x, z)).toBe(false);
    }
  });

  it('keeps each island\'s bands off its neighbours', () => {
    const outer = closedRing([{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 0, z: 100 }]);
    // A metre apart, and both well clear of the outer shore.
    const west = closedRing([{ x: 26, z: 40 }, { x: 46, z: 40 }, { x: 46, z: 60 }, { x: 26, z: 60 }]);
    const east = closedRing([{ x: 47, z: 40 }, { x: 67, z: 40 }, { x: 67, z: 60 }, { x: 47, z: 60 }]);
    for (const [build, width] of [[buildShorelineGeometry, 1.6], [buildShallowsGeometry, WATER_SHELF_WIDTH]] as const) {
      const geometry = build(outer, 0.02, width, [west, east])!;
      // Both islands still get a band, just one that stops short of the other.
      expect(geometry.getAttribute('position').count).toBe((outer.length + west.length + east.length) * 2);
      for (const [x, z] of [...pointsInside(26, 46, 40, 60), ...pointsInside(47, 67, 40, 60)]) {
        expect(coversPoint(geometry, x, z)).toBe(false);
      }
    }
    // Where only the point of a skerry comes near, the island it points at is the one whose
    // own corners are all far away, and its band has to stop short all the same.
    const island = closedRing([{ x: 30, z: 30 }, { x: 70, z: 30 }, { x: 70, z: 70 }, { x: 30, z: 70 }]);
    const skerry = closedRing([{ x: 71, z: 50 }, { x: 81, z: 42 }, { x: 91, z: 50 }, { x: 81, z: 58 }]);
    const onSkerry = pointsInside(71, 91, 42, 58).filter(([x, z]) => Math.abs(x - 81) / 10 + Math.abs(z - 50) / 8 < 1);
    for (const [build, width] of [[buildShorelineGeometry, 1.6], [buildShallowsGeometry, WATER_SHELF_WIDTH]] as const) {
      const geometry = build(outer, 0.02, width, [island, skerry])!;
      for (const [x, z] of onSkerry) expect(coversPoint(geometry, x, z)).toBe(false);
    }
  });

  it('builds a pier as its own timber mesh, standing on a deck over the water it crosses', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.water.push({ id: 'harbour', kind: 'water', rings: [[{ x: -60, z: 20 }, { x: 60, z: 20 }, { x: 60, z: 120 }, { x: -60, z: 120 }]] });
    data.roads.push(
      { id: 'quay', kind: 'residential', width: 8, points: [{ x: -50, z: 15 }, { x: 50, z: 15 }] },
      { id: 'jetty', kind: 'pier', width: 3, points: [{ x: 0, z: 15 }, { x: 0, z: 25 }, { x: 0, z: 70 }] },
    );
    world.replace(data);

    const profile = world.getRoadElevationProfiles().get('jetty');
    expect(profile).toBeDefined();
    const surface = scene.getObjectByName('world:water-surface:harbour') as THREE.Mesh;
    surface.geometry.computeBoundingBox();
    const waterY = surface.geometry.boundingBox!.max.y;
    expect(roadElevationAtPoint(0, 50, world.getRoadElevationProfiles(), 0, 2)!).toBeGreaterThan(waterY + 0.2);

    const roadMeshes = (scene.getObjectByName('world:roads')!.children as THREE.Mesh[]).filter((child) => child.isMesh);
    const timber = roadMeshes.filter((mesh) => (mesh.material as THREE.ShaderMaterial).uniforms?.uPlanks?.value === 1);
    expect(timber).toHaveLength(1);
    timber[0].geometry.computeBoundingBox();
    const box = timber[0].geometry.boundingBox!;
    expect(box.max.x - box.min.x).toBeCloseTo(3, 3);
  });

  it('stands street furniture on the ground under it rather than at y = 0', () => {
    // Every batch but the lamps was planted at the base ground plane regardless of the
    // landuse under it, so a shelter beside a mound stood knee-deep in the bank.
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    const mound = [{ x: -400, z: -400 }, { x: 400, z: -400 }, { x: 400, z: 400 }, { x: -400, z: 400 }];
    data.parks.push({ id: 'wood', kind: 'forest', rings: [mound] });
    // A main road, which is what earns a shelter, with a zebra crossing and so a traffic light,
    // plus a back lane, which is what earns a post box.
    data.roads.push({ id: 'main', kind: 'primary', width: 14, points: [{ x: -300, z: 0 }, { x: 300, z: 0 }] });
    data.roads.push({ id: 'cross', kind: 'primary', width: 12, points: [{ x: 0, z: -300 }, { x: 0, z: 300 }] });
    data.roads.push({ id: 'lane', kind: 'residential', width: 7, points: [{ x: -300, z: 60 }, { x: 300, z: 60 }] });
    data.roads.push({ id: 'walk', kind: 'footway', width: 2, points: [{ x: 60, z: -30 }, { x: 60, z: 30 }] });
    world.replace(data);

    // Ground level well inside the wood — what everything standing there is measured from.
    const ground = terrainHeightAt({ x: 0, z: 0 }, computeTerrainClearance(data.parks));
    expect(ground).toBeGreaterThan(0.5);

    /** Lowest instance origin across every mesh in a batch. The bottom of a pole sits at
     * the placement's own base, so nothing in the batch should be under the ground. */
    const lowestIn = (groupName: string) => {
      const group = scene.getObjectByName(groupName);
      if (!group) return null;
      const matrix = new THREE.Matrix4();
      let lowest = Infinity;
      group.traverse((child) => {
        if (!(child instanceof THREE.InstancedMesh)) return;
        for (let index = 0; index < child.count; index += 1) {
          child.getMatrixAt(index, matrix);
          lowest = Math.min(lowest, matrix.elements[13]);
        }
      });
      return Number.isFinite(lowest) ? lowest : null;
    };

    const batches = ['world:bus-stops', 'world:mailboxes', 'world:traffic-lights']
      .map((name) => ({ name, y: lowestIn(name) }))
      .filter((entry): entry is { name: string; y: number } => entry.y !== null);
    // All three are the point of this test; if a fixture change stops one being placed,
    // that should fail here rather than quietly reduce what is being checked.
    expect(batches.map((entry) => entry.name)).toEqual([
      'world:bus-stops', 'world:mailboxes', 'world:traffic-lights',
    ]);
    for (const entry of batches) {
      expect(entry.y, entry.name).toBeGreaterThan(ground - 0.1);
    }

    // And the collision frames go with them — a prop whose body is at y=0 while its mesh
    // is a metre up is the same bug in the half nobody can see.
    const furniture = world.getProps().filter((prop) =>
      prop.kind === 'bus-stop' || prop.kind === 'mailbox' || prop.kind === 'traffic-signal');
    expect(furniture.length).toBeGreaterThan(0);
    for (const prop of furniture) expect(prop.position.y).toBeGreaterThan(ground - 0.1);
  });

  it('keeps every lamp, shelter and post box out of the trees and out of each other', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    // Far enough that a post box is within the props' reach.
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facadeDistance: 'far' });
    const data = worldData('maplibre');
    data.buildings = [];
    // A main road with an avenue planted along its lamp line, and two side streets
    // starting at one junction on it: every post the main road was due to stand at a
    // multiple of 90m stood in a trunk, and the side streets' first posts on its corners.
    data.roads.push(
      { id: 'main', kind: 'primary', width: 10, points: [{ x: -240, z: 0 }, { x: 240, z: 0 }] },
      { id: 'side', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 0, z: 240 }] },
      { id: 'cross', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 0, z: -240 }] },
    );
    for (let x = -230; x <= 230; x += 10) {
      if (Math.abs(x) > 8) data.objects.push({ id: `lime-${x}`, kind: 'tree', point: { x, z: 6.4 }, properties: { leaf_type: 'broadleaved' } });
    }
    world.replace(data);
    let guard = 0;
    while (world.pump(0) && guard < 10_000) guard += 1;

    const props = world.getProps();
    const at = (kind: string) => props.filter((prop) => prop.kind === kind).map((prop) => prop.position);
    const lamps = at('street-light');
    const shelters = at('bus-stop');
    const boxes = at('mailbox');
    // Each of the three kinds is the point of this test; if the fixture stops placing one,
    // that should fail here rather than quietly check less.
    expect(lamps.length).toBeGreaterThan(8);
    expect(shelters.length).toBeGreaterThan(0);
    expect(boxes.length).toBeGreaterThan(0);

    const apart = (a: THREE.Vector3, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
    const trees = mappedTrees(data.objects);
    // The shelters run along the main road, so their three discs lie along x.
    const shelterDiscs = shelters.flatMap((shelter) => [-1.15, 0, 1.15].map((along) => ({ x: shelter.x + along, z: shelter.z })));
    for (const lamp of lamps) {
      for (const tree of trees) expect(apart(lamp, tree)).toBeGreaterThan(treeTrunkRadius(tree) + LAMP_FOOTPRINT + FOOTPRINT_GAP - 1e-6);
      for (const disc of shelterDiscs) expect(apart(lamp, disc)).toBeGreaterThan(0.85 + LAMP_FOOTPRINT + FOOTPRINT_GAP - 1e-6);
      for (const other of lamps) if (other !== lamp) expect(apart(lamp, other)).toBeGreaterThanOrEqual(LAMP_MIN_SEPARATION);
    }
    for (const box of boxes) {
      for (const lamp of lamps) expect(apart(box, lamp)).toBeGreaterThan(MAILBOX_FOOTPRINT + LAMP_FOOTPRINT + FOOTPRINT_GAP - 1e-6);
      for (const tree of trees) expect(apart(box, tree)).toBeGreaterThan(treeTrunkRadius(tree) + MAILBOX_FOOTPRINT + FOOTPRINT_GAP - 1e-6);
      for (const disc of shelterDiscs) expect(apart(box, disc)).toBeGreaterThan(0.85 + MAILBOX_FOOTPRINT + FOOTPRINT_GAP - 1e-6);
    }
  });

  it('clears a forest back from the lamps along a road through it, rather than standing them in the spruces', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    // A strip of forest planted as densely as an area may ask, either side of a street
    // through it: a spruce every few metres along each kerb.
    const road = { id: 'forest-road', kind: 'residential', width: 8, points: [{ x: -300, z: 0 }, { x: 300, z: 0 }] };
    data.roads.push(road);
    data.parks.push({
      id: 'spruces', kind: 'forest', treeDensity: 2,
      rings: [[{ x: -320, z: -16 }, { x: 320, z: -16 }, { x: 320, z: 16 }, { x: -320, z: 16 }]],
    });
    world.replace(data);
    let guard = 0;
    while (world.pump(0) && guard < 10_000) guard += 1;

    // Every post where the street's rhythm puts it: the wood moves none of them. (Clear of
    // the street's two ends, which are dead ends with turning circles of their own.)
    const lamps = world.getProps().filter((prop) => prop.kind === 'street-light').map((prop) => prop.position);
    const due = generateStreetLights([road], [], { spacing: STREET_LAMP_SPACING });
    const midStreet = (lamp: { x: number }) => Math.abs(lamp.x) < 220;
    // In any order: the frames come a cell at a time, not in the walk's order.
    const byX = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1];
    expect(lamps.filter(midStreet).map((lamp) => [lamp.x, lamp.z]).sort(byX))
      .toEqual(due.filter(midStreet).map((lamp) => [lamp.x, lamp.z]).sort(byX));

    // And no tree as drawn stands in one: no trunk on its foot, no crown that comes down
    // below its lantern's cap within reach of its column.
    const column = LAMP_SHAPES.post.top;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const instances = (name: string) => instancedNamed(scene, name).flatMap((mesh) =>
      Array.from({ length: mesh.count }, (_value, index) => {
        mesh.getMatrixAt(index, matrix);
        matrix.decompose(position, rotation, scale);
        return { x: position.x, y: position.y, z: position.z, radius: scale.x, height: scale.y };
      }));
    // A wood's trees are whole models from the ground up: their crowns as the outlines put them.
    const cones = instances('world:trees:low-cone');
    const crowned = (shape: string, { base, extent }: { base: number; extent: number }) => instances(`world:trees:low-${shape}`)
      .map((tree) => ({ ...tree, y: tree.y + tree.height * base, height: tree.height * extent }));
    const spheres = [...crowned('round', TREE_CROWN_SHAPES.broadleaf), ...crowned('high', TREE_CROWN_SHAPES.pine)];
    const trunks = [...cones, ...spheres].map((tree) => ({ ...tree, radius: tree.radius * 0.1 }));
    expect(cones.length + spheres.length).toBeGreaterThan(40);
    for (const lamp of lamps) {
      const top = lamp.y + column;
      const apart = (tree: { x: number; z: number }) => Math.hypot(tree.x - lamp.x, tree.z - lamp.z);
      for (const trunk of trunks) expect(apart(trunk)).toBeGreaterThan(trunk.radius * 1.25 + LAMP_FOOTPRINT + FOOTPRINT_GAP - 1e-6);
      // A cone is widest at its foot; it reaches the column wherever its foot is under the lantern.
      for (const cone of cones) if (cone.y < top) expect(apart(cone)).toBeGreaterThan(cone.radius + LAMP_FOOTPRINT - 1e-6);
      for (const sphere of spheres) {
        if (sphere.y - sphere.height >= top) continue;
        const below = Math.min(1, Math.max(0, (sphere.y - top) / sphere.height));
        expect(apart(sphere)).toBeGreaterThan(sphere.radius * Math.sqrt(1 - below * below) + LAMP_FOOTPRINT - 1e-6);
      }
    }
  });

  it('rounds a junction\'s corners and a dead end, and keeps lamps and trees off both', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    // A cul-de-sac off a through street, in a wood that grows right up to the kerb.
    data.roads.push(
      { id: 'through', kind: 'residential', width: 8, points: [{ x: -200, z: 0 }, { x: 200, z: 0 }] },
      { id: 'close', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 0, z: 92 }] },
    );
    data.parks.push({
      id: 'wood', kind: 'forest', treeDensity: 2,
      rings: [[{ x: -60, z: 10 }, { x: 60, z: 10 }, { x: 60, z: 130 }, { x: -60, z: 130 }]],
    });
    world.replace(data);
    let guard = 0;
    while (world.pump(0) && guard < 10_000) guard += 1;

    const surfaces = scene.getObjectByName('world:roads')!.children
      .filter((child) => child.name === 'world:road-surface:carriageway') as THREE.Mesh[];
    const covers = (x: number, z: number) => surfaces.some((mesh) => coversPoint(mesh.geometry, x, z));
    // Inside where the two kerbs met at a right angle there is road now, both sides...
    expect(covers(4.5, 4.5)).toBe(true);
    expect(covers(-4.5, 4.5)).toBe(true);
    expect(covers(7, 7)).toBe(false);
    // ...and the street's end is round: road on its axis half a width on, none at the
    // corners a square end would have had.
    expect(covers(0.7, 95)).toBe(true);
    expect(covers(3.8, 95.8)).toBe(false);
    // Unpainted, all of it: a residential street has no lines.
    for (const mesh of surfaces) {
      const paint = mesh.geometry.getAttribute('aRoadPaint');
      for (let index = 0; index < paint.count; index += 1) expect(paint.getX(index)).toBe(0);
    }

    const lamps = world.getProps().filter((prop) => prop.kind === 'street-light').map((prop) => prop.position);
    expect(lamps.length).toBeGreaterThan(3);
    for (const lamp of lamps) expect(covers(lamp.x, lamp.z)).toBe(false);
    const trunks = woodTrees(scene);
    expect(trunks.length).toBeGreaterThan(50);
    for (const position of trunks) expect(covers(position.x, position.z)).toBe(false);
  });

  it('lays only the stretch of a ramp that is on the ground into the surface, and rounds its junction', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.roads.push(
      { id: 'through', kind: 'residential', width: 8, points: [{ x: -100, z: 0 }, { x: 100, z: 0 }] },
      // At grade from the through street, then ramping to the bridge it hands over to 120m
      // on. A vertex every 10m, as a mapped way has, so the ramp keeps to its last stretch.
      { id: 'approach', kind: 'residential', width: 8, points: Array.from({ length: 13 }, (_, step) => ({ x: 0, z: step * 10 })) },
      { id: 'bridge', kind: 'residential', width: 8, structure: 'bridge', points: [{ x: 0, z: 120 }, { x: 0, z: 200 }] },
    );
    world.replace(data);
    let guard = 0;
    while (world.pump(0) && guard < 10_000) guard += 1;
    const surfaces = scene.getObjectByName('world:roads')!.children
      .filter((child) => child.name === 'world:road-surface:carriageway') as THREE.Mesh[];
    const covers = (x: number, z: number) => surfaces.some((mesh) => coversPoint(mesh.geometry, x, z));
    // A street where it starts, its corner with the through street rounded.
    // (Off the line x = 0, which is a seam between two tiles of the surface.)
    expect(covers(1, 30)).toBe(true);
    expect(covers(4.5, 4.5)).toBe(true);
    // No asphalt on the ground under the bridge, or under the top of the ramp.
    expect(covers(1, 160)).toBe(false);
    expect(covers(1, 115)).toBe(false);
    // The ramp and the bridge are one deck, which is what stands there instead.
    const profiles = world.getRoadElevationProfiles();
    expect(roadElevationAtPoint(0, 160, profiles)!).toBeGreaterThan(1.5);
    expect(profiles.get('bridge')!.sheeted).toBe(true);
  });

  it('stands a refuge island with one traffic light on it, and no lamp, halfway across a zebra crossing', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.roads.push(
      { id: 'avenue', kind: 'secondary', width: 8.4, points: [{ x: -200, z: 150 }, { x: 200, z: 150 }] },
      { id: 'zebra-walk', kind: 'footway', width: 2, points: [{ x: 40, z: 130 }, { x: 40, z: 170 }] },
    );
    world.replace(data);
    let guard = 0;
    while (world.pump(0) && guard < 10_000) guard += 1;

    // Stood on either side of the crossing's middle, a kerb over the road; the middle itself,
    // where people walk, is the road.
    const top = world.doorstepSurfaceAt(40 + ISLAND_POST_OFFSET, 150, 0);
    expect(top).not.toBeNull();
    expect(top!).toBeGreaterThan(0.05);
    expect(world.doorstepSurfaceAt(40, 150, 0) ?? 0).toBeLessThan(0.05);
    const lights = world.getTrafficSignals().filter((light) => Math.abs(light.z - 150) < 0.01);
    expect(lights).toHaveLength(1);
    expect(Math.abs(lights[0].x - 40)).toBeCloseTo(ISLAND_POST_OFFSET, 2);
    expect(lights[0].y).toBeCloseTo(top!, 2);
    // The only post on it: the street's lamps stand along its kerbs.
    for (const lamp of world.getStreetLamps()) expect(Math.abs(lamp.z - 150)).toBeGreaterThan(4);
    const onIsland = world.getProps().filter((prop) => Math.hypot(prop.position.x - 40, prop.position.z - 150) < 3.6);
    expect(onIsland.map((prop) => prop.kind)).toEqual(['traffic-signal']);
  });

  it('stands the benches and bins clear of the lamps the build put up before them', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    // The north-south street's seventh post stands at (-5.4, -60). The east-west street
    // runs west from 35m east of that x, 6.5m north of that z, its bins' first spacing and
    // setback, so its first bin is due on the post: the furniture stage sees the lamps
    // only through the index they were committed to. Westward, so the north-south street
    // is walked first and keeps its post: walked from the west, the east-west street's
    // third post (every 30m) came down beside it and crowded it out.
    const postZ = -240 + STREET_LAMP_SPACING * 4;
    data.roads.push(
      { id: 'ns', kind: 'residential', width: 8, points: [{ x: 0, z: -240 }, { x: 0, z: 240 }] },
      { id: 'ew', kind: 'residential', width: 8, points: [{ x: 29.6, z: postZ + 6.5 }, { x: -200, z: postZ + 6.5 }] },
    );
    world.replace(data);
    let guard = 0;
    while (world.pump(0) && guard < 10_000) guard += 1;

    const props = world.getProps();
    const lamps = props.filter((prop) => prop.kind === 'street-light').map((prop) => prop.position);
    const furniture = props.filter((prop) => prop.kind === 'small-furniture' || prop.kind === 'bench').map((prop) => prop.position);
    expect(lamps.some((lamp) => Math.hypot(lamp.x + 5.4, lamp.z - postZ) < 0.01)).toBe(true);
    expect(furniture.length).toBeGreaterThan(0);
    for (const item of furniture) {
      // A bin's 0.3m, the post's base, and the gap between them.
      for (const lamp of lamps) expect(Math.hypot(item.x - lamp.x, item.z - lamp.z)).toBeGreaterThan(0.3 + LAMP_FOOTPRINT + FOOTPRINT_GAP - 1e-6);
    }
  });

  it('draws water from the shared terrain datum, clearing a mound it sits inside rather than a fixed y', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('water-datum');
    // A tall forest mound with a pond ring sitting on the same footprint, standing in
    // for a pond inside a wood: the fixed-height water plane used to draw flat through
    // the mound instead of resting on top of it.
    const ring = [{ x: 0, z: 0 }, { x: 30, z: 0 }, { x: 30, z: 30 }, { x: 0, z: 30 }];
    data.parks.push({ id: 'mound', kind: 'forest', rings: [ring] });
    data.water.push({ id: 'pond', kind: 'water', rings: [ring] });
    // Slope 0: a vertical-sided mound, so the ring's own vertices sit at the mound's
    // full height instead of ramping to 0 exactly at the boundary they share with the
    // water ring — keeps the fixture's "ground under the water ring" unambiguous.
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, terrain: { ...TEST_RENDER_OPTIONS.terrain, slope: 0 } });
    world.replace(data);
    let guard = 0;
    while (world.pump(0) && guard < 10_000) guard += 1;

    const surface = scene.getObjectByName('world:water-surface:pond') as THREE.Mesh;
    expect(surface).toBeDefined();
    surface.geometry.computeBoundingBox();
    const waterY = surface.geometry.boundingBox!.max.y;

    const clearance = computeTerrainClearance(data.parks, { ...TEST_RENDER_OPTIONS.terrain, slope: 0 });
    const groundHeight = Math.max(...ring.map((p) => terrainHeightAt(p, clearance)));
    expect(groundHeight).toBeGreaterThan(0);
    expect(waterY).toBeCloseTo(groundHeight + WATER_SURFACE_EPSILON, 4);
  });

  it('slopes a landuse polygon\'s edge inward instead of walling it off', () => {
    // The mound is a frustum: its base is the polygon's own outline and its top face is
    // that outline pulled in by the ramp, so every side is a bank rather than a wall.
    const geometry = buildParkGeometry({
      id: 'bevel-check', kind: 'park', rings: [[{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }, { x: 0, z: 40 }]],
    });
    geometry.computeBoundingBox();
    const maxY = geometry.boundingBox!.max.y;
    const position = geometry.getAttribute('position');
    let baseMaxX = -Infinity;
    let topMaxX = -Infinity;
    for (let index = 0; index < position.count; index += 1) {
      if (position.getY(index) > maxY - 1e-4) topMaxX = Math.max(topMaxX, position.getX(index));
      else baseMaxX = Math.max(baseMaxX, position.getX(index));
    }
    expect(baseMaxX).toBeCloseTo(40, 5);
    expect(topMaxX).toBeLessThan(baseMaxX - 0.5);
    // The slope must not visibly enlarge the polygon: it reaches inward from the mapped
    // footprint, so the base still stays within the original 0..40 square.
    expect(geometry.boundingBox!.min.x).toBeGreaterThan(-0.2);
    expect(geometry.boundingBox!.max.x).toBeLessThan(40.2);
  });

  it('leaves a road at its normal low elevation when no park/landuse polygon overlaps it', () => {
    const road = { id: 'clear', kind: 'residential', width: 6, points: [{ x: 100, z: 100 }, { x: 110, z: 100 }] };
    const farForest = { id: 'forest-b', kind: 'forest', rings: [[{ x: -5, z: -5 }, { x: 15, z: -5 }, { x: 15, z: 5 }, { x: -5, z: 5 }]] };

    const withTerrain = buildRoadGeometry(road, computeTerrainClearance([farForest]));
    const withoutTerrain = buildRoadGeometry(road);
    withTerrain.computeBoundingBox();
    withoutTerrain.computeBoundingBox();

    expect(withTerrain.boundingBox!.min.y).toBeCloseTo(withoutTerrain.boundingBox!.min.y);
  });

  /**
   * Every point of a plain road's drawn top surface — a grid over each of its triangles —
   * with the solved ground under it. Reads the geometry itself, so it checks what is drawn
   * rather than the samples it was drawn from.
   */
  const ribbonSurface = (geometry: THREE.BufferGeometry, terrain: ReturnType<typeof computeTerrainClearance>) => {
    const position = geometry.getAttribute('position');
    const index = geometry.getIndex()!;
    const out: { x: number; y: number; z: number; across: number; ground: number }[] = [];
    const topTriangles = (position.count / 2 - 1) * 2;
    const steps = 12;
    for (let triangle = 0; triangle < topTriangles; triangle += 1) {
      const corners = [0, 1, 2].map((corner) => index.getX(triangle * 3 + corner));
      for (let u = 0; u <= steps; u += 1) {
        for (let v = 0; v <= steps - u; v += 1) {
          const weights = [u / steps, v / steps, 1 - (u + v) / steps];
          const at = (axis: 'getX' | 'getY' | 'getZ') => corners.reduce((sum, corner, i) => sum + position[axis](corner) * weights[i], 0);
          // Left kerb vertices are even, right ones odd: -1..1 across the road.
          const across = corners.reduce((sum, corner, i) => sum + (corner % 2 === 0 ? 1 : -1) * weights[i], 0);
          const x = at('getX');
          const z = at('getZ');
          out.push({ x, y: at('getY'), z, across, ground: terrainHeightAt({ x, z }, terrain) });
        }
      }
    }
    return out;
  };
  const wood = (ring: { x: number; z: number }[]) => computeTerrainClearance([{ id: 'wood-a', kind: 'wood', rings: [ring] }]);
  const square40 = [{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 40 }, { x: 0, z: 40 }];

  it('lays a road over a wood it crosses instead of running straight through the bank between its two vertices', () => {
    // The shape vector tiles are full of: a two-point straight across a 40m wood. Sampled at
    // its own vertices only, both ends were on bare ground and the ribbon ran through the
    // whole mound, buried by most of a metre.
    const terrain = wood(square40);
    const { height } = terrain[0];
    const road = { id: 'across', kind: 'residential', width: 6, points: [{ x: -20, z: 20 }, { x: 60, z: 20 }] };
    const geometry = buildRoadGeometry(road, terrain);
    const surface = ribbonSurface(geometry, terrain);
    for (const point of surface) {
      expect(point.y).toBeGreaterThanOrEqual(point.ground + ROAD_TERRAIN_CLEARANCE - 0.01);
      // Nor does it float: square across the bank, the only gap over the solved ground is
      // the clearance plus the 3.5% the drawn bank's own chord stands over it.
      expect(point.y - Math.max(point.ground + ROAD_TERRAIN_CLEARANCE, roadSurfaceElevation(road)))
        .toBeLessThanOrEqual(0.04 * height + 0.01);
    }
    expect(Math.max(...surface.map((point) => point.y))).toBeGreaterThan(height);
  });

  it('keeps both kerbs out of the bank where a road meets a wood at an angle', () => {
    // A flat cross-section sampled on its centreline buries the kerb that reaches the slope
    // first — half a width times the cotangent of the angle earlier, longer than the ramp.
    const terrain = wood(square40);
    const road = { id: 'oblique', kind: 'secondary', width: 12, points: [{ x: -30, z: -10 }, { x: 70, z: 90 }] };
    for (const point of ribbonSurface(buildRoadGeometry(road, terrain), terrain)) {
      expect(point.y).toBeGreaterThanOrEqual(point.ground + ROAD_TERRAIN_CLEARANCE - 0.01);
    }
  });

  it('tilts across a bank it runs along rather than carrying a level shelf over its low side', () => {
    // Centreline a metre outside the wood, so one kerb is three metres up its bank and the
    // other on bare ground. Level, the whole road had to clear the high kerb.
    const terrain = wood(square40);
    const { height, ramp } = terrain[0];
    const road = { id: 'along', kind: 'residential', width: 8, points: [{ x: -10, z: -1 }, { x: 50, z: -1 }] };
    const surface = ribbonSurface(buildRoadGeometry(road, terrain), terrain);
    for (const point of surface) {
      expect(point.y).toBeGreaterThanOrEqual(point.ground + ROAD_TERRAIN_CLEARANCE - 0.01);
    }
    const highKerb = height * terrainRampProfile(3 / ramp);
    const lowKerb = surface.filter((point) => point.across < -0.99 && point.x > 10 && point.x < 30);
    expect(lowKerb.length).toBeGreaterThan(0);
    for (const point of lowKerb) expect(point.y - roadSurfaceElevation(road)).toBeLessThan(highKerb / 2);
  });

  /** A grass strip 1.2m wide lying under one half of a 9m road, between the centreline
   * and a kerb, so none of the three lines the drape searches along ever crosses it. */
  const verge = (fromX: number, toX: number) => computeTerrainClearance([{ id: 'verge', kind: 'grass', rings: [[
    { x: fromX, z: 2.8 }, { x: toX, z: 2.8 }, { x: toX, z: 4 }, { x: fromX, z: 4 },
  ]] }]);

  it('lifts a road over a verge lying between its centreline and a kerb, beside one of its vertices', () => {
    // The verge runs past both ends, so every cross-section the road has is beside it, but
    // the centre and both kerbs read the same height there and the look across was skipped.
    const terrain = verge(-100, 100);
    const road = { id: 'past-verge', kind: 'residential', width: 9, points: [{ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }] };
    for (const point of ribbonSurface(buildRoadGeometry(road, terrain), terrain)) {
      expect(point.y).toBeGreaterThanOrEqual(point.ground + ROAD_TERRAIN_CLEARANCE - 0.01);
    }
  });

  it('lifts a road over a verge lying between its centreline and a kerb, between two of its vertices', () => {
    // Shorter than the road, so no cross-section was taken beside it at all.
    const terrain = verge(-20, 20);
    const road = { id: 'past-verge', kind: 'residential', width: 9, points: [{ x: -50, z: 0 }, { x: 50, z: 0 }] };
    const surface = ribbonSurface(buildRoadGeometry(road, terrain), terrain);
    for (const point of surface) {
      expect(point.y).toBeGreaterThanOrEqual(point.ground + ROAD_TERRAIN_CLEARANCE - 0.01);
    }
    // And only beside it: well clear of its ends the road is back on its class base.
    for (const point of surface.filter((p) => Math.abs(p.x) > 25)) {
      expect(point.y).toBeCloseTo(roadSurfaceElevation(road), 6);
    }
  });

  it('lifts a road over the ridge of a grass wedge whose tip lies under one lane, pointing along it', () => {
    // A gore between a slip road and the motorway north of the start: the grass polygon
    // ends in a wedge 7 degrees across, its tip under the right lane. Its ridge climbs from
    // the tip to the wedge's full height ten metres back, between the centreline and the
    // kerb, where none of the lines the drape searches along cross it, and the road ran
    // straight from a cross-section at the tip to one past the wedge, under the ridge's
    // shoulder. Grass showed through the lane.
    const terrain = computeTerrainClearance([{ id: 'gore', kind: 'grass', rings: [[
      { x: 0, z: 4 }, { x: 120, z: 16 }, { x: 120, z: 1 }, { x: 0, z: 4 },
    ]] }]);
    const road = { id: 'motorway', kind: 'motorway', width: 13.6, points: [{ x: -100, z: 0 }, { x: 100, z: 0 }] };
    for (const point of ribbonSurface(buildRoadGeometry(road, terrain), terrain)) {
      expect(point.y).toBeGreaterThanOrEqual(point.ground + ROAD_TERRAIN_CLEARANCE - 0.01);
    }
  });

  it('follows a park it briefly clips without lifting the road off the ground either side', () => {
    // A road running mostly outside a small forest polygon, dipping through just its
    // corner for one segment. A 6% slope limiter used to stand the ribbon nearly 0.8m over
    // the ground the wheels touched for 13m either side of it.
    const road = {
      id: 'clips-corner', kind: 'residential', width: 6,
      points: [
        { x: 0, z: 0 }, { x: 20, z: 0 }, { x: 40, z: 0 }, { x: 60, z: 0 },
        { x: 80, z: 0 }, { x: 100, z: 0 }, { x: 120, z: 0 },
      ],
    };
    const terrain = computeTerrainClearance([
      { id: 'corner-forest', kind: 'forest', rings: [[{ x: 55, z: -5 }, { x: 65, z: -5 }, { x: 65, z: 5 }, { x: 55, z: 5 }]] },
    ]);
    const { height } = terrain[0];
    const surface = ribbonSurface(buildRoadGeometry(road, terrain), terrain);
    for (const point of surface) {
      expect(point.y).toBeGreaterThanOrEqual(point.ground + ROAD_TERRAIN_CLEARANCE - 0.01);
      if (Math.abs(point.across) < 0.05) {
        expect(point.y - Math.max(point.ground + ROAD_TERRAIN_CLEARANCE, roadSurfaceElevation(road)))
          .toBeLessThanOrEqual(0.04 * height + 0.01);
      }
    }
    // Still lifted over the forest itself, and flat at baseline well clear of it.
    expect(Math.max(...surface.map((point) => point.y))).toBeGreaterThan(height);
    for (const point of surface.filter((p) => p.x < 50 || p.x > 70)) {
      expect(point.y).toBeCloseTo(roadSurfaceElevation(road), 6);
    }
  });

  it('adds no vertices to a road with no terrain near it', () => {
    const road = { id: 'clear', kind: 'residential', width: 6, points: [{ x: 100, z: 100 }, { x: 110, z: 100 }, { x: 130, z: 110 }] };
    const terrain = wood(square40);
    // Three mapped points plus a stub at each end, two vertices across each.
    expect(buildRoadGeometry(road, terrain).getAttribute('position').count).toBe(10);
  });

  it('keeps a road over a wood a ribbon on the ground, not a deck slab', () => {
    // Lift used to be measured from the class base, so following the bank of a wood
    // counted as standing a metre in the air: the road grew slab walls and lost the
    // dissolve at its tips.
    const terrain = wood(square40);
    const road = { id: 'on-wood', kind: 'residential', width: 6, points: [{ x: 10, z: 20 }, { x: 30, z: 20 }] };
    const geometry = buildRoadGeometry(road, terrain);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.min.y).toBeGreaterThan(terrain[0].height);
    const position = geometry.getAttribute('position');
    expect(position.count).toBe(8);
    expect(geometry.getAttribute('aRoadUV').getZ(0)).toBe(0);
  });

  it('draws a profiled road through the profile\'s own vertices, the ones physics stands on', () => {
    const terrain = wood(square40);
    const road = { id: 'across', kind: 'residential', width: 6, structure: 'bridge' as const, points: [{ x: -20, z: 20 }, { x: 60, z: 20 }] };
    const profiles = buildRoadElevationProfiles([road], terrain, { baseElevation: roadSurfaceElevation });
    const profile = profiles.get('across')!;
    expect(profile.samples.length).toBeGreaterThan(road.points.length);
    const geometry = buildRoadGeometry(road, terrain, profile);
    // The top ribbon: one pair per sample plus the two stubs. Positions are float32, so
    // "the same vertex" is to a fraction of a millimetre, not to the double it came from.
    const position = geometry.getAttribute('position');
    for (let sample = 0; sample < profile.samples.length; sample += 1) {
      const { point, height } = profile.samples[sample];
      const left = (sample + 1) * 2;
      expect((position.getX(left) + position.getX(left + 1)) / 2).toBeCloseTo(point.x, 4);
      expect((position.getY(left) + position.getY(left + 1)) / 2).toBeCloseTo(height, 4);
      expect(roadElevationAtPoint(point.x, point.z, profiles)).toBeCloseTo(height, 6);
    }
  });

  it('keeps a road visibly above an overlapping park mound through the full render pipeline, not buried inside it', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push({ id: 'through-park', kind: 'residential', width: 6, points: [{ x: 0, z: 0 }, { x: 10, z: 0 }] });
    data.parks.push({ id: 'forest', kind: 'forest', rings: [[{ x: -5, z: -5 }, { x: 15, z: -5 }, { x: 15, z: 5 }, { x: -5, z: 5 }]] });
    world.replace(data);

    const roadMesh = scene.getObjectByName('world:roads')?.children[0] as THREE.Mesh;
    const parkMesh = scene.getObjectByName('world:parks')?.children[0] as THREE.Mesh;
    // The mound slopes down at its own edges, so "above the park" is a question asked
    // per point: every vertex of the road ribbon has to clear the terrain underneath
    // that vertex, not the tallest point of the polygon somewhere else.
    const clearance = computeTerrainClearance(data.parks);
    const position = roadMesh.geometry.getAttribute('position');
    expect(position.count).toBeGreaterThan(0);
    for (let index = 0; index < position.count; index += 1) {
      const ground = terrainHeightAt({ x: position.getX(index), z: position.getZ(index) }, clearance);
      expect(position.getY(index)).toBeGreaterThanOrEqual(ground);
    }
    parkMesh.geometry.computeBoundingBox();
    expect(parkMesh.geometry.boundingBox!.max.y).toBeGreaterThan(0.6);
  });

  it('extrudes a building footprint to its mapped height', () => {
    const geometry = buildBuildingGeometry({
      id: 'building', height: 24, properties: {},
      rings: [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }]],
    });
    geometry.computeBoundingBox();
    expect(geometry.boundingBox?.max.y).toBeCloseTo(24);
  });

  it('renders a separate roof cap above the building walls', () => {
    const building = {
      id: 'roofed', height: 18, properties: {},
      rings: [[{ x: 0, z: 0 }, { x: 8, z: 0 }, { x: 8, z: 6 }, { x: 0, z: 6 }]],
    };
    const roof = buildRoofGeometry(building);
    roof.computeBoundingBox();
    expect(roof.boundingBox?.min.y).toBeGreaterThanOrEqual(18.035);
    expect(roof.boundingBox?.max.y).toBeGreaterThanOrEqual(18.035);
  });

  it('extrudes landuse areas into real terrain instead of a paper-thin decal, forests rising taller than lawns', () => {
    const forest = buildParkGeometry({ id: 'forest-a', kind: 'forest', rings: [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }]] });
    const grass = buildParkGeometry({ id: 'grass-a', kind: 'grass', rings: [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }]] });
    forest.computeBoundingBox();
    grass.computeBoundingBox();
    expect(forest.boundingBox?.min.y).toBeCloseTo(0);
    expect(grass.boundingBox?.min.y).toBeCloseTo(0);
    expect(forest.boundingBox!.max.y).toBeGreaterThan(1);
    expect(grass.boundingBox!.max.y).toBeGreaterThan(0);
    expect(grass.boundingBox!.max.y).toBeLessThan(1);
    expect(forest.boundingBox!.max.y).toBeGreaterThan(grass.boundingBox!.max.y);
  });

  it('gives two overlapping landuse polygons different extrusion heights, so they cannot sit exactly coplanar', () => {
    const ring = [[{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }]];
    const a = buildParkGeometry({ id: 'overlap-a', kind: 'park', rings: ring });
    const b = buildParkGeometry({ id: 'overlap-b', kind: 'park', rings: ring });
    a.computeBoundingBox();
    b.computeBoundingBox();
    expect(a.boundingBox!.max.y).not.toBeCloseTo(b.boundingBox!.max.y, 5);
  });

  it('gives grass-like landuse a procedural normal map, but not non-vegetated urban landuse', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    const ring = [[{ x: 200, z: 200 }, { x: 210, z: 200 }, { x: 210, z: 210 }, { x: 200, z: 210 }]];
    data.parks.push(
      { id: 'lawn', kind: 'grass', rings: ring },
      { id: 'city-block', kind: 'residential', rings: [[{ x: 300, z: 300 }, { x: 310, z: 300 }, { x: 310, z: 310 }, { x: 300, z: 310 }]] },
    );
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, retro: false });
    world.replace(data);

    const parkMaterials = () => ((scene.getObjectByName('world:parks')?.children ?? []) as THREE.Mesh[])
      .map((mesh) => mesh.material as THREE.MeshStandardMaterial);
    expect(parkMaterials().some((material) => material.normalMap != null)).toBe(true);
    expect(parkMaterials().some((material) => material.normalMap == null)).toBe(true);
    // Not under the PS2 look, whose 448 lines cannot show the blades.
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, retro: true });
    let guard = 0;
    while (world.pump(0) && guard < 10_000) guard += 1;
    expect(parkMaterials().length).toBeGreaterThan(0);
    expect(parkMaterials().every((material) => material.normalMap == null)).toBe(true);
  });

  it('replaces facade batches with the world root and removes them on disposal', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);

    world.replace(worldData('maplibre'));
    expect(worldRoots(scene)).toHaveLength(1);
    expect(hasFacade(scene)).toBe(true);
    expect(scene.getObjectByName('world:roofs')).toBeDefined();

    world.replace(worldData('open'));
    expect(worldRoots(scene)).toHaveLength(1);
    expect(scene.getObjectByName('world:maplibre')).toBeUndefined();
    expect(hasFacade(scene)).toBe(true);

    world.dispose();
    expect(worldRoots(scene)).toHaveLength(0);
    expect(hasFacade(scene)).toBe(false);
  });

  it('draws facade walls without a duplicate plain-box building underneath, but still caps a roof', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace(worldData('maplibre'));

    // Facades are on by default, so the plain extruded-box fallback must not also be drawn.
    expect(scene.getObjectByName('world:buildings')).toBeUndefined();
    expect(hasFacade(scene)).toBe(true);
    expect(scene.getObjectByName('world:roofs')?.children.length).toBeGreaterThan(0);
  });

  it('batches near roof caps by material while preserving per-building inspection records', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = Array.from({ length: 20 }, (_, index) => {
      const x = (index % 5) * 16;
      const z = Math.floor(index / 5) * 12;
      return {
        id: `flat-roof-${index}`,
        height: 12,
        properties: { 'roof:shape': 'flat' },
        rings: [[{ x, z }, { x: x + 12, z }, { x: x + 12, z: z + 8 }, { x, z: z + 8 }]],
      };
    });

    world.replace(data);

    const roofs = scene.getObjectByName('world:roofs');
    expect(roofs?.children.length).toBeGreaterThan(0);
    expect(roofs?.children.length).toBeLessThan(data.buildings.length);
    expect(roofs?.children.every(child => child.name.startsWith('world:roof:'))).toBe(true);
    expect(roofBuildingIds(scene)).toEqual(new Set(data.buildings.map((building) => building.id)));
  });

  describe('pitched roofs', () => {
    const VILLA_RING = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 8 }, { x: 0, z: 8 }];

    function villaWorld(appearance?: WorldData['buildings'][number]['appearance']): WorldData {
      const data = worldData('maplibre');
      data.buildings = [{ id: 'villa', height: 5, properties: {}, rings: [VILLA_RING], ...(appearance ? { appearance } : {}) }];
      return data;
    }

    const villaRoof = (scene: THREE.Scene) => roofRecordsFor(scene, 'villa')!.mesh;
    const villaRoofRecord = (scene: THREE.Scene) => roofRecordsFor(scene, 'villa')!.records[0];

    it('roofs a small house with a pitched roof that rises well above its walls and never into them', () => {
      for (const facades of [true, false]) {
        const scene = new THREE.Scene();
        const world = createThreeWorld(scene);
        world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facades });
        world.replace(villaWorld());

        const roof = villaRoof(scene);
        roof.geometry.computeBoundingBox();
        expect(roof.geometry.boundingBox!.max.y).toBeGreaterThan(5 + 1.5);
        // Anything below the wall top is eave, hanging outside the walls; nothing of the
        // roof reaches into the house, where it would cut through the top windows.
        const positions = roof.geometry.getAttribute('position');
        for (let index = 0; index < positions.count; index += 1) {
          if (positions.getY(index) >= 5) continue;
          const x = positions.getX(index);
          const z = positions.getZ(index);
          expect(x < 0 || x > 10 || z < 0 || z > 8).toBe(true);
          expect(positions.getY(index)).toBeGreaterThan(5 - 0.4);
        }

        const material = roof.material as THREE.MeshStandardMaterial;
        expect(material.vertexColors).toBe(true);
        expect(material.side).toBe(THREE.DoubleSide);
        expect(material.color.getHex()).toBe(0xffffff);
        expect(roof.geometry.getAttribute('color')).toBeDefined();
        expect(['gabled', 'hipped']).toContain(villaRoofRecord(scene).properties.roofShape);
      }
    });

    it('keeps a mapped flat roof flat, even on a house', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(villaWorld({ roofShape: 'flat' }));

      const roof = villaRoof(scene);
      roof.geometry.computeBoundingBox();
      expect(roof.geometry.boundingBox!.max.y - roof.geometry.boundingBox!.min.y).toBeLessThan(1e-6);
      expect((roof.material as THREE.MeshStandardMaterial).vertexColors).toBe(false);
      expect(villaRoofRecord(scene).properties.roofShape).toBe('flat');
    });

    it('reuses a pitched roof\'s triangles when the same snapshot is rebuilt, and refits them for a new one', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = villaWorld();
      world.replace(data);
      const first = villaRoof(scene);
      const firstPositions = first.geometry.getAttribute('position').array;

      world.setRenderOptions({ ...TEST_RENDER_OPTIONS });
      const second = villaRoof(scene);
      expect(second).not.toBe(first);
      expect(second.geometry).not.toBe(first.geometry);
      expect(second.geometry.getAttribute('position').array).toBe(firstPositions);

      world.replace(villaWorld());
      expect(villaRoof(scene).geometry.getAttribute('position').array).not.toBe(firstPositions);
    });
  });

  it('places the building mesh, roof and facade walls on the same ground the physics collider uses', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    // A forest mound under the building's footprint gives it a non-zero terrain base —
    // the same base buildingColliderDescriptor samples for the physics box.
    data.parks = [{
      id: 'mound',
      kind: 'forest',
      rings: [[{ x: -20, z: -20 }, { x: 40, z: -20 }, { x: 40, z: 30 }, { x: -20, z: 30 }]],
    }];
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facades: false });
    world.replace(data);

    const building = data.buildings[0];
    const terrain = computeTerrainClearance(data.parks, TEST_RENDER_OPTIONS.terrain);
    const centroid = { x: 6, z: 4 };
    const expectedBaseY = terrainHeightAt(centroid, terrain);
    expect(expectedBaseY).toBeGreaterThan(0);

    // Drawn as the skyline draws it (no facades), its walls up from the same base.
    const mesh = scene.getObjectByName('world:buildings:fallback') as THREE.Mesh;
    mesh.geometry.computeBoundingBox();
    const roof = roofRecordsFor(scene, building.id)!.mesh;
    roof.geometry.computeBoundingBox();
    expect(mesh.geometry.boundingBox!.max.y).toBeCloseTo(
      expectedBaseY + building.height + resolveRoofStyle(building).capLift,
      5,
    );
    expect(roof.geometry.boundingBox!.min.y).toBeCloseTo(
      expectedBaseY + building.height + resolveRoofStyle(building).capLift,
      5,
    );

    const descriptor = buildingColliderDescriptor(building, terrain);
    expect(descriptor?.boxes[0]?.y).toBeCloseTo(expectedBaseY + building.height / 2, 5);
  });

  it('renders fitted entrance surroundings in bounded instanced batches', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);

    world.replace(worldData('maplibre'));

    // One door, so one doorstep, whichever kind it resolved to (a step or a stoop).
    const doorstep = doorstepMesh(scene);
    expect(doorstep).toBeInstanceOf(THREE.InstancedMesh);
    expect((doorstep as THREE.InstancedMesh).count).toBe(1);
    // The PS2 look, the default, draws its shadows on the smallest map, where a doorstep's
    // shadow would be a texel or two: it is lit by the map but does not draw into it.
    expect(doorstep?.castShadow).toBe(false);
    expect(doorstep?.receiveShadow).toBe(true);

    // On a full-size map it casts as well.
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, retro: false });
    const fullMap = doorstepMesh(scene);
    expect(fullMap?.castShadow).toBe(true);
    expect(fullMap?.receiveShadow).toBe(true);
  });

  it('keeps a doorstep off a street that runs right up to the building', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    // Streets on all four sides, each kerb at the wall: the narrowest old-town lane.
    data.roads.push(
      { id: 'n', kind: 'residential', width: 8, points: [{ x: -30, z: -4 }, { x: 42, z: -4 }] },
      { id: 's', kind: 'residential', width: 8, points: [{ x: -30, z: 12 }, { x: 42, z: 12 }] },
      { id: 'w', kind: 'residential', width: 8, points: [{ x: -4, z: -30 }, { x: -4, z: 38 }] },
      { id: 'e', kind: 'residential', width: 8, points: [{ x: 16, z: -30 }, { x: 16, z: 38 }] },
    );
    world.replace(data);
    expect(doorstepMesh(scene)).toBeUndefined();

    // The same lanes as footways leave the step where it was.
    for (const road of data.roads) road.kind = 'footway';
    world.replace({ ...data, roads: data.roads.map((road) => ({ ...road })) });
    expect(doorstepMesh(scene)).toBeDefined();
  });

  it('falls back to a plain box building when facades are switched off, still with a roof', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace(worldData('maplibre'));

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facades: false });

    expect(hasFacade(scene)).toBe(false);
    expect(scene.getObjectByName('world:buildings')?.children.length).toBeGreaterThan(0);
    expect(scene.getObjectByName('world:roofs')?.children.length).toBeGreaterThan(0);
  });

  it('renders facades with the box style switched off, still with a roof and no floating box', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace(worldData('maplibre'));

    // Facades used to be gated behind the box-style toggle (`buildings`), so turning
    // the box off silently killed facades too. They must now render independently.
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, buildings: false });

    expect(hasFacade(scene)).toBe(true);
    expect(scene.getObjectByName('world:buildings')).toBeUndefined();
    expect(scene.getObjectByName('world:roofs')?.children.length).toBeGreaterThan(0);
  });

  it('renders nothing building-related when both the box style and facades are off', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace(worldData('maplibre'));

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, buildings: false, facades: false });

    expect(hasFacade(scene)).toBe(false);
    expect(scene.getObjectByName('world:buildings')).toBeUndefined();
    expect(scene.getObjectByName('world:roofs')).toBeUndefined();
  });

  it('falls back to a plain box for one building whose facade record fails, even while facades are on for the rest', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings.push({
      id: 'degenerate',
      height: 12,
      properties: {},
      // A repeated vertex produces a zero-length edge, which buildFacadeRecord
      // rejects (extractEdges returns null) — this building must still get *some*
      // wall representation instead of ending up with a floating roof and no walls.
      rings: [[{ x: 20, z: 0 }, { x: 25, z: 0 }, { x: 25, z: 0 }, { x: 20, z: 5 }]],
    });
    world.replace(data);

    // The well-formed building still renders exclusively via facades...
    expect(hasFacade(scene)).toBe(true);
    // ...while the degenerate one gets a plain box fallback instead of nothing.
    expect(scene.getObjectByName('world:buildings')?.children.length).toBe(1);
    expect(roofBuildingIds(scene)).toEqual(new Set([data.buildings[0].id, 'degenerate']));
  });

  it('spends the facade cap on whole buildings nearest-first and boxes the rest, never a roof over missing walls', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    // Performance tier at the lowest budget caps facades at round(400 * 0.35) = 140
    // instances. Three 60-sided footprints at increasing distance: the first two fit
    // (120 walls), the third would not.
    world.setRenderOptions(applyQualityPreset(TEST_RENDER_OPTIONS, 'performance'));
    world.setRenderBudgetScale(0.35);
    const polygon = (centerX: number) => Array.from({ length: 60 }, (_, index) => {
      const angle = (index / 60) * Math.PI * 2;
      return { x: centerX + Math.cos(angle) * 6, z: Math.sin(angle) * 6 };
    });
    const data = worldData('maplibre');
    data.buildings = [50, 10, 30].map((centerX) => ({
      id: `round-${centerX}`, height: 12, properties: { type: 'apartments' }, rings: [polygon(centerX)],
    }));
    world.replace(data);

    const facadeOwners = new Map<string, number>();
    scene.traverse((child) => {
      if (!(child instanceof THREE.InstancedMesh) || !child.name.startsWith('terminalvelocity-facades:residential')) return;
      const records = child.userData[INSPECTION_USER_DATA_KEY] as Array<{ id: string }>;
      for (const record of records.slice(0, child.count)) facadeOwners.set(record.id, (facadeOwners.get(record.id) ?? 0) + 1);
    });
    expect(facadeOwners).toEqual(new Map([['round-10', 60], ['round-30', 60]]));
    // The rest drawn as the skyline draws them, in one mesh that still names each building.
    const fallback = scene.getObjectByName('world:buildings:fallback') as THREE.Mesh;
    const faceRecords = recordList(fallback);
    expect(faceRecords).toHaveLength(fallback.geometry.getIndex()!.count / 3);
    expect(new Set(faceRecords.map((record) => record.id))).toEqual(new Set(['round-50']));
    expect(roofBuildingIds(scene)).toEqual(new Set(['round-10', 'round-30', 'round-50']));
    expect(roofMeshes(scene).length).toBeLessThanOrEqual(3);
  });

  it('paints a building\'s box the same colour as its facade, so it keeps its colour across the LOD switch', () => {
    const facadeColor = (data: WorldData) => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(data);
      let color: THREE.Color | null = null;
      scene.traverse((child) => {
        if (!(child instanceof THREE.InstancedMesh) || !child.name.startsWith('terminalvelocity-facades:residential')) return;
        const attribute = child.geometry.getAttribute('aFacadeColor');
        color = new THREE.Color(attribute.getX(0), attribute.getY(0), attribute.getZ(0));
      });
      return color as THREE.Color | null;
    };
    const boxColor = (data: WorldData) => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facades: false });
      world.replace(data);
      const box = scene.getObjectByName('world:buildings:fallback') as THREE.Mesh;
      const color = box.geometry.getAttribute('color');
      return new THREE.Color(color.getX(0), color.getY(0), color.getZ(0));
    };
    for (const appearance of [undefined, { wallColor: 'firebrick' }, { wallColor: '#a05a44' }]) {
      const data = worldData('maplibre');
      data.buildings[0] = { ...data.buildings[0], appearance };
      const facade = facadeColor(data);
      const box = boxColor(data);
      expect(facade).not.toBeNull();
      expect(box.r).toBeCloseTo(facade!.r, 5);
      expect(box.g).toBeCloseTo(facade!.g, 5);
      expect(box.b).toBeCloseTo(facade!.b, 5);
    }
  });

  it('receives shadows on every world surface but only casts from surfaces with volume', () => {
    // Every *shaded* surface receives — an unlit material (a lamp lens) is excluded,
    // since nothing the shadow map says could change what it draws. Casting is the
    // selective half: a flat sliver (ground plane, water sheet, road ribbon) or a
    // curb-height landuse slab can only ever shadow itself, which is a shadow nobody can
    // see bought at the price of a shadow-map pass over every such surface in range.
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push({ id: 'road', kind: 'primary', width: 8, points: [{ x: 0, z: 0 }, { x: 10, z: 0 }] });
    data.water.push({ id: 'water', kind: 'water', rings: [[{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 4 }]] });
    data.parks.push({ id: 'park', kind: 'park', rings: [[{ x: 30, z: 0 }, { x: 34, z: 0 }, { x: 34, z: 4 }]] });
    data.parks.push({ id: 'wood', kind: 'forest', rings: [[{ x: 40, z: 0 }, { x: 44, z: 0 }, { x: 44, z: 4 }]] });
    world.replace(data);

    const meshes: THREE.Mesh[] = [];
    scene.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
    expect(meshes.length).toBeGreaterThan(0);
    for (const mesh of meshes) {
      // Only ever cast: no camera sees them (buildingShadows.ts).
      if (mesh.name.startsWith('world:building-shadow:')) {
        expect([mesh.name, mesh.castShadow, mesh.layers.isEnabled(0)]).toEqual([mesh.name, true, false]);
        continue;
      }
      if ((Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) instanceof THREE.MeshBasicMaterial) {
        // A self-lit lens is the light, not a thing the light falls on: it must neither
        // cast (a hard blob under every lamp post at a low sun) nor receive.
        expect([mesh.name, mesh.castShadow, mesh.receiveShadow]).toEqual([mesh.name, false, false]);
        continue;
      }
      // The road's lamp, across it from the building: only its column receives, the arm
      // and the head too small for a shadow on them to show (streetLightMeshes.ts).
      if (mesh.name === 'world:street-lights:arms' || mesh.name === 'world:street-lights:heads') {
        expect([mesh.name, mesh.receiveShadow]).toEqual([mesh.name, false]);
        continue;
      }
      if (mesh.name === 'world:street-lights:halos') continue;
      // A shadow decal is itself a darkening laid on the ground: nothing casts or receives
      // on it (lightShadows.ts, footShade.ts).
      if (mesh.name.startsWith('world:light-shadows:') || mesh.name === 'world:foot-shade') {
        expect([mesh.name, mesh.castShadow, mesh.receiveShadow]).toEqual([mesh.name, false, false]);
        continue;
      }
      // A building's shadow is its cell's volume, whichever tier it is drawn in.
      if (/^(world:(skyline|roof|building-plinths|buildings:fallback)|terminalvelocity-facades:(?!store-|street-))/.test(mesh.name)) {
        expect([mesh.name, mesh.castShadow, mesh.receiveShadow]).toEqual([mesh.name, false, true]);
        continue;
      }
      expect([mesh.name, mesh.receiveShadow]).toEqual([mesh.name, true]);
    }

    const groupNames = (name: string) => scene.getObjectByName(name)?.children ?? [];
    for (const flat of [...groupNames('world:ground'), ...groupNames('world:water'), ...groupNames('world:roads')]) {
      expect([flat.name, flat.castShadow]).toEqual([flat.name, false]);
    }

    // No landuse kind casts: they all rise by well under a metre now, and a shadow from
    // a bank that low is a dark rim traced along every polygon edge in the world.
    const parks = groupNames('world:parks');
    expect(parks.length).toBeGreaterThan(0);
    expect(parks.every((mesh) => !mesh.castShadow)).toBe(true);
  });

  it('drives every custom shader material from one time-of-day lighting state', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push({ id: 'road', kind: 'primary', width: 8, points: [{ x: 0, z: 0 }, { x: 10, z: 0 }] });
    world.replace(data);

    world.setSceneLighting(sceneLighting(22));

    const shaderMaterials: THREE.ShaderMaterial[] = [];
    scene.traverse((object) => {
      // Not the lamp's halo: night switches it through the lamps' own setNight. Nor the shade
      // at the foot of things, which only takes light away, whatever the light.
      if (object instanceof THREE.Mesh && object.material instanceof THREE.ShaderMaterial && object.name !== 'world:street-lights:halos' && object.name !== 'world:foot-shade' && !object.name.startsWith('world:light-shadows:')) {
        shaderMaterials.push(object.material);
      }
    });
    // Both families are represented — a road ribbon and at least one facade batch.
    expect(shaderMaterials.length).toBeGreaterThanOrEqual(2);
    for (const material of shaderMaterials) {
      expect(material.uniforms.uNightFactor.value).toBe(1);
      expect(material.uniforms.uSunIntensity.value).toBe(sceneLighting(22).sunIntensity);
    }
  });

  it('re-applies the cached lighting to materials minted by a later rebuild', () => {
    // Facade materials are recreated whenever the visible building set changes (up to
    // 4x/sec while driving). A material born between two time-of-day changes would
    // otherwise render at its permanently-noon defaults until the next one.
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.setSceneLighting(sceneLighting(22));
    world.replace(worldData('maplibre'));

    let facade: THREE.Mesh | undefined;
    scene.traverse((child) => {
      if (child instanceof THREE.Mesh && child.name.startsWith('terminalvelocity-facades:')) facade ??= child;
    });
    expect(facade).toBeDefined();
    expect((facade!.material as THREE.ShaderMaterial).uniforms.uNightFactor.value).toBe(1);
  });

  describe('lamp light map', () => {
    function litStreet(): WorldData {
      const data = worldData('maplibre');
      data.roads.push({ id: 'street', kind: 'residential', width: 8, points: [{ x: -150, z: -20 }, { x: 150, z: -20 }] });
      data.parks.push({ id: 'lawn', kind: 'park', rings: [[{ x: -60, z: -60 }, { x: 60, z: -60 }, { x: 60, z: -30 }, { x: -60, z: -30 }]] });
      return data;
    }

    const lampUniformsOf = (scene: THREE.Scene) => {
      const shader: Record<string, THREE.IUniform>[] = [];
      const standard: Record<string, THREE.IUniform>[] = [];
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const material = object.material as THREE.Material;
        if (material instanceof THREE.ShaderMaterial && material.uniforms.uLampMap) shader.push(material.uniforms);
        const pooled = material.userData?.lampPoolUniforms as Record<string, THREE.IUniform> | undefined;
        if (pooled) standard.push(pooled);
      });
      return { shader, standard };
    };

    it('lights roads, facades, the ground and landuse at night from one baked map', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(litStreet());
      world.setSceneLighting(sceneLighting(23));
      // Past the two seconds the pools take to come up.
      world.setAnimationTime(5);

      const { shader, standard } = lampUniformsOf(scene);
      // A road ribbon and a facade batch, and the ground plane plus the park.
      expect(shader.length).toBeGreaterThanOrEqual(2);
      expect(standard.length).toBeGreaterThanOrEqual(2);
      const map = shader[0].uLampMap.value as THREE.DataTexture;
      expect(map.image.width).toBeGreaterThan(1);
      expect((map.image.data as Uint8Array).some((value, index) => index % 4 !== 3 && value > 0)).toBe(true);
      for (const uniforms of [...shader, ...standard]) {
        // Every lit surface reads the same map, so a pool spanning a road and its verge
        // is one pool.
        expect(uniforms.uLampMap.value).toBe(map);
        expect((uniforms.uLampMapRect.value as THREE.Vector4).z).toBeGreaterThan(0);
        expect((uniforms.uLampMapRect.value as THREE.Vector4).w).toBeGreaterThan(0);
        expect(uniforms.uLampPoolIntensity.value).toBeGreaterThan(0);
      }

      // The pools follow the clock: off at noon, with the map still bound.
      world.setSceneLighting(sceneLighting(12));
      for (const uniforms of [...shader, ...standard]) expect(uniforms.uLampPoolIntensity.value).toBe(0);
    });

    it('re-points the lifetime facade materials at each new build\'s map and disposes the old one', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setSceneLighting(sceneLighting(23));
      world.replace(litStreet());
      const first = lampUniformsOf(scene).shader[0].uLampMap.value as THREE.Texture;
      let disposed = false;
      first.addEventListener('dispose', () => { disposed = true; });

      world.replace(litStreet());
      const { shader, standard } = lampUniformsOf(scene);
      const second = shader[0].uLampMap.value as THREE.Texture;
      expect(second).not.toBe(first);
      expect(disposed).toBe(true);
      for (const uniforms of [...shader, ...standard]) expect(uniforms.uLampMap.value).toBe(second);
    });

    it('bakes the map at a coarser texel when the lamp light is low', () => {
      const mapWidth = (lampLight: 'low' | 'high') => {
        const scene = new THREE.Scene();
        const world = createThreeWorld(scene);
        world.setRenderOptions({ ...TEST_RENDER_OPTIONS, lampLight });
        world.replace(litStreet());
        world.setSceneLighting(sceneLighting(23));
        const { shader } = lampUniformsOf(scene);
        const width = (shader[0].uLampMap.value as THREE.DataTexture).image.width;
        world.dispose();
        return width;
      };
      const high = mapWidth('high');
      expect(high).toBeGreaterThan(1);
      expect(mapWidth('low')).toBeLessThan(high);
      expect(mapWidth('low')).toBeGreaterThan(1);
    });

    it('leaves the flat fill alone where nothing bakes a map', () => {
      for (const options of [
        applyQualityPreset(TEST_RENDER_OPTIONS, 'performance'),
        { ...TEST_RENDER_OPTIONS, streetLights: false, streetFurniture: false },
        // Lamp light off at a tier that otherwise bakes it.
        { ...TEST_RENDER_OPTIONS, lampLight: 'off' as const },
      ]) {
        const scene = new THREE.Scene();
        const world = createThreeWorld(scene);
        world.setRenderOptions(options);
        world.replace(litStreet());
        world.setSceneLighting(sceneLighting(23));
        const { shader, standard } = lampUniformsOf(scene);
        expect(shader.length + standard.length).toBeGreaterThan(0);
        for (const uniforms of [...shader, ...standard]) {
          expect((uniforms.uLampMap.value as THREE.DataTexture).image.width).toBe(1);
          expect((uniforms.uLampMapRect.value as THREE.Vector4).toArray()).toEqual([0, 0, 0, 0]);
        }
      }
    });
  });

  it('applies surface visibility options to the current world without new data', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push({ id: 'road', kind: 'primary', width: 8, points: [{ x: 0, z: 0 }, { x: 10, z: 0 }] });
    data.water.push({ id: 'water', kind: 'water', rings: [[{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 4 }]] });
    world.replace(data);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, roads: false, water: false, facades: false });

    expect(scene.getObjectByName('world:roads')).toBeUndefined();
    expect(scene.getObjectByName('world:water')).toBeUndefined();
    expect(hasFacade(scene)).toBe(false);
    expect(scene.getObjectByName('world:buildings')).toBeDefined();
  });

  it('renders mapped street furniture as instanced geometry', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.objects.push(
      { id: 'bench-1', kind: 'bench', point: { x: 2, z: 3 }, properties: {} },
      { id: 'basket-1', kind: 'waste_basket', point: { x: 4, z: 3 }, properties: {} },
    );
    world.replace(data);

    expect(scene.getObjectByName('world:objects:bench')).toBeInstanceOf(THREE.InstancedMesh);
    expect(scene.getObjectByName('world:objects:waste_basket')).toBeInstanceOf(THREE.InstancedMesh);
  });

  it('renders mapped trees through the vegetation batches, not as generic furniture', () => {
    // Trees share one instanced batch with the procedurally scattered ones so a street
    // tree and a forest tree cost the same four draw calls between them.
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.objects.push(
      { id: 'tree-1', kind: 'tree', point: { x: 5, z: 6 }, properties: { leaf_type: 'needleleaved' } },
      { id: 'tree-2', kind: 'tree', point: { x: 9, z: 6 }, properties: { leaf_type: 'broadleaved' } },
    );
    world.replace(data);

    expect(scene.getObjectByName('world:objects:tree')).toBeUndefined();
    expect(scene.getObjectByName('world:trees:spruce')).toBeInstanceOf(THREE.InstancedMesh);
    expect(scene.getObjectByName('world:trees:broadleaf')).toBeInstanceOf(THREE.InstancedMesh);
    expect(scene.getObjectByName('world:trees:trunks')).toBeInstanceOf(THREE.InstancedMesh);
  });

  it('plants trees inside a wood polygon and stands them on top of its terrain', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.parks.push({
      id: 'wood-1',
      kind: 'wood',
      rings: [[{ x: -60, z: -60 }, { x: 60, z: -60 }, { x: 60, z: 60 }, { x: -60, z: 60 }]],
    });
    world.replace(data);

    const trunks = woodTrees(scene);
    expect(trunks.length).toBeGreaterThan(20);

    // A wood extrudes into a solid bank 0.6-1.1m tall. Planting at y=0 would bury
    // every trunk inside the very polygon that placed it.
    expect(trunks[0].y).toBeGreaterThan(0.6);
  });

  it('controls procedural street lights independently from mapped street furniture', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push({ id: 'road', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] });
    world.replace(data);

    const lights = scene.getObjectByName('world:street-lights');
    expect(lights).toBeDefined();
    expect(lights?.getObjectByName('world:street-lights:poles')).toBeInstanceOf(THREE.InstancedMesh);
    const bulbs = lights?.getObjectByName('world:street-lights:bulbs') as THREE.InstancedMesh;
    expect(bulbs).toBeInstanceOf(THREE.InstancedMesh);

    // The lamps are baked rather than simulated, so "switching them on" is a repaint of
    // the lens material from the same night factor everything else is shaded by.
    const lens = bulbs.material as THREE.MeshBasicMaterial;
    world.setSceneLighting(sceneLighting(12));
    const byDay = lens.color.getHex();
    world.setSceneLighting(sceneLighting(23));
    expect(lens.color.getHex()).not.toBe(byDay);
    expect(lens.color.r + lens.color.g + lens.color.b)
      .toBeGreaterThan(new THREE.Color(byDay).r + new THREE.Color(byDay).g + new THREE.Color(byDay).b);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetFurniture: false });
    expect(scene.getObjectByName('world:street-lights')).toBeDefined();

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetLights: false });
    expect(scene.getObjectByName('world:street-lights')).toBeUndefined();
  });

  it('puts one additive halo on every lamp lens, lit only at night, and none on the performance tier', () => {
    const data = worldData('maplibre');
    data.roads.push({ id: 'road', kind: 'residential', width: 8, points: [{ x: -100, z: -20 }, { x: 100, z: -20 }] });
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace(data);

    const bulbs = scene.getObjectByName('world:street-lights:bulbs') as THREE.InstancedMesh;
    const halos = scene.getObjectByName('world:street-lights:halos') as THREE.InstancedMesh;
    expect(halos).toBeInstanceOf(THREE.InstancedMesh);
    expect(halos.count).toBe(bulbs.count);
    // Each halo sits exactly on its own lens.
    const lens = new THREE.Matrix4();
    const halo = new THREE.Matrix4();
    for (let index = 0; index < bulbs.count; index += 1) {
      bulbs.getMatrixAt(index, lens);
      halos.getMatrixAt(index, halo);
      expect(halo.toArray()).toEqual(lens.toArray());
    }
    const material = halos.material as THREE.ShaderMaterial;
    expect(material.blending).toBe(THREE.AdditiveBlending);
    expect(material.depthWrite).toBe(false);
    expect(material.fog).toBe(true);
    expect(halos.castShadow).toBe(false);

    world.setSceneLighting(sceneLighting(12));
    expect(material.uniforms.uNight.value).toBe(0);
    // Hidden by day, so the batch costs nothing while the sun is up.
    expect(halos.visible).toBe(false);
    world.setSceneLighting(sceneLighting(23));
    expect(material.uniforms.uNight.value).toBeGreaterThan(0);
    expect(halos.visible).toBe(true);

    // A knocked-over post carries its halo with it: the halo is one more part per lamp.
    const lamp = world.getProps().find((prop) => prop.kind === 'street-light');
    expect(lamp?.parts.map((part) => part.mesh.name).sort())
      .toEqual(['arms', 'bases', 'bulbs', 'halos', 'heads', 'poles'].map((name) => `world:street-lights:${name}`));

    world.setRenderOptions(applyQualityPreset(TEST_RENDER_OPTIONS, 'performance'));
    expect(scene.getObjectByName('world:street-lights:bulbs')).toBeDefined();
    expect(scene.getObjectByName('world:street-lights:halos')).toBeUndefined();
  });

  it('builds glass bus shelters on the street-furniture toggle, with a baked tube', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push({ id: 'route', kind: 'primary', width: 14, points: [{ x: -400, z: 0 }, { x: 400, z: 0 }] });
    world.replace(data);

    const shelters = scene.getObjectByName('world:bus-stops');
    expect(shelters).toBeDefined();
    for (const part of ['bars', 'glass-back', 'glass-sides', 'roof', 'tube', 'bench-seat', 'bench-legs']) {
      expect(shelters?.getObjectByName(`world:bus-stops:${part}`)).toBeInstanceOf(THREE.InstancedMesh);
    }
    // Four corner bars per shelter, one back panel — same batch, different instance counts.
    const bars = shelters?.getObjectByName('world:bus-stops:bars') as THREE.InstancedMesh;
    const back = shelters?.getObjectByName('world:bus-stops:glass-back') as THREE.InstancedMesh;
    expect(bars.count).toBe(back.count * 4);

    // The tube is baked like the lamp lenses: night is a repaint, not a light.
    const tube = (shelters?.getObjectByName('world:bus-stops:tube') as THREE.InstancedMesh)
      .material as THREE.MeshBasicMaterial;
    world.setSceneLighting(sceneLighting(12));
    const byDay = new THREE.Color(tube.color.getHex());
    world.setSceneLighting(sceneLighting(23));
    expect(tube.color.getHex()).not.toBe(byDay.getHex());
    expect(tube.color.r + tube.color.g + tube.color.b).toBeGreaterThan(byDay.r + byDay.g + byDay.b);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetLights: false });
    expect(scene.getObjectByName('world:bus-stops')).toBeDefined();

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetFurniture: false });
    expect(scene.getObjectByName('world:bus-stops')).toBeUndefined();
  });

  it('stands a traffic light on the island of a crossing, on the street-lighting toggle', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push(
      { id: 'main', kind: 'primary', width: 14, points: [{ x: -80, z: 0 }, { x: 80, z: 0 }] },
      { id: 'walk', kind: 'footway', width: 2, points: [{ x: 20, z: -30 }, { x: 20, z: 30 }] },
    );
    world.replace(data);

    expect(scene.getObjectByName('world:traffic-lights')).toBeDefined();
    expect(scene.getObjectByName('world:traffic-lights:masts')).toBeInstanceOf(THREE.InstancedMesh);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetLights: false });
    expect(scene.getObjectByName('world:traffic-lights')).toBeUndefined();
  });

  it('hangs neon over a storefront, on the street-furniture toggle', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene, { ...DEFAULT_WORLD_FEATURES, neonSigns: true });
    const data = worldData('maplibre');
    // worldData's building spans x 0..12, z 0..8 and stands 16m tall.
    data.objects.push({ id: 'shop', kind: 'storefront', point: { x: 6, z: -3 }, properties: { class: 'bar' } });
    world.replace(data);

    expect(scene.getObjectByName('world:neon-signs:faces')).toBeInstanceOf(THREE.InstancedMesh);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetFurniture: false });
    expect(scene.getObjectByName('world:neon-signs')).toBeUndefined();
  });

  it('hangs no neon while the feature is off, and letters every shop band', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    expect(DEFAULT_WORLD_FEATURES.neonSigns).toBe(false);
    const data = worldData('maplibre');
    data.objects.push({ id: 'shop', kind: 'storefront', point: { x: 6, z: -3 }, properties: { class: 'bar' } });
    world.replace(data);
    expect(scene.getObjectByName('world:neon-signs')).toBeUndefined();
  });

  it('leaves every "no" board where it was first seen when more of the map comes in', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const first = worldData('maplibre');
    first.roads.push({ id: 'long-street', kind: 'residential', width: 9, points: [{ x: -600, z: 60 }, { x: 600, z: 60 }] });
    world.replace(first);
    const places = () => world.getProps().filter((prop) => prop.kind === 'no-sign').map((prop) => prop.id).sort();
    const before = places();
    expect(before.length).toBeGreaterThan(0);
    // The same street cut otherwise by the tiles that have come in, and one more beside it,
    // read first: each picks its boards by its own id, and keeps them clear of the last one's.
    const more = worldData('maplibre');
    more.roads.unshift(
      { id: 'beside', kind: 'residential', width: 9, points: [{ x: -600, z: 100 }, { x: 600, z: 100 }] },
      { id: 'long-street-and-on', kind: 'residential', width: 9, points: [{ x: -900, z: 60 }, { x: 900, z: 60 }] },
    );
    world.replace(more);
    expect(places()).toEqual(expect.arrayContaining(before));
  });

  it('stands lit "no" boards along a long street, on the street-furniture toggle', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push({ id: 'long-street', kind: 'residential', width: 9, points: [{ x: -600, z: 60 }, { x: 600, z: 60 }] });
    world.replace(data);
    const faces = scene.getObjectByName('world:no-signs:faces') as THREE.InstancedMesh | undefined;
    expect(faces).toBeInstanceOf(THREE.InstancedMesh);
    // Two faces a board, one each way.
    expect(faces!.count % 2).toBe(0);
    expect(faces!.count).toBeGreaterThan(0);
    // Solid, and knocked down like a lamp: one physics prop a board within the props' reach.
    const matrix = new THREE.Matrix4();
    const at = new THREE.Vector3();
    const inReach = Array.from({ length: faces!.count / 2 }, (_, board) => {
      faces!.getMatrixAt(board * 2, matrix);
      at.setFromMatrixPosition(matrix);
      return Math.hypot(at.x, at.z) <= PROP_REGISTRATION_RADIUS;
    }).filter(Boolean).length;
    expect(inReach).toBeGreaterThan(0);
    expect(world.getProps().filter((prop) => prop.kind === 'no-sign')).toHaveLength(inReach);
    // The glow is nothing by day, so it is not drawn.
    const glow = scene.getObjectByName('world:no-signs:glow') as THREE.InstancedMesh;
    expect(glow.visible).toBe(false);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetFurniture: false });
    expect(scene.getObjectByName('world:no-signs')).toBeUndefined();
  });

  it('draws a mapped flight of steps up a hill as steps, stood on, and leaves it a path on flat ground', () => {
    // A slope rising a metre in ten eastward, on the 8m grid the snapshot's elevation is.
    const cellSize = 8;
    const columns = 81;
    const heights = new Float32Array(columns * columns);
    for (let row = 0; row < columns; row += 1) {
      for (let column = 0; column < columns; column += 1) heights[row * columns + column] = 20 + 0.1 * (-320 + column * cellSize);
    }
    const flight = { id: 'steps', kind: 'path', width: 2, steps: true as const, points: [{ x: 20, z: 30 }, { x: 40, z: 30 }] };
    const data: WorldData = {
      ...worldData('maplibre'),
      roads: [...worldData('maplibre').roads, flight],
      elevation: { minX: -320, minZ: -320, cellSize, columns, rows: columns, heights },
    };
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, terrain: { ...TEST_RENDER_OPTIONS.terrain, elevation: 1 } });
    world.replace(data);

    const stairs = scene.getObjectByName('world:stairs') as THREE.InstancedMesh | undefined;
    // Two metres up in steps of 0.16: a dozen risers or so, landings between.
    expect(stairs?.count).toBeGreaterThanOrEqual(12);
    // Stood on part way up, a step or less over the hill and never under it.
    const ground = 20 + 0.1 * 30;
    const top = world.doorstepSurfaceAt(30, 30, ground);
    expect(top).not.toBeNull();
    expect(top!).toBeGreaterThanOrEqual(ground);
    expect(top! - ground).toBeLessThan(0.16 + 0.1 * 1.2 + 0.03);
    // Off the flight's side, nothing.
    expect(world.doorstepSurfaceAt(30, 32, ground)).toBeNull();

    const flatScene = new THREE.Scene();
    const flat = createThreeWorld(flatScene);
    flat.replace({ ...data, elevation: undefined });
    expect(flatScene.getObjectByName('world:stairs')).toBeUndefined();
    expect(flat.doorstepSurfaceAt(30, 30, 0)).toBeNull();
  });

  it('stands an on-foot body on a drawn doorstep, and on none with facades off', () => {
    const treads = (world: ReturnType<typeof createThreeWorld>, feetY: number) => {
      const found: { x: number; z: number; y: number }[] = [];
      // worldData's building spans x 0..12, z 0..8: its doorstep stands out of one wall.
      for (let x = -2; x <= 14; x += 0.25) {
        for (let z = -2; z <= 10; z += 0.25) {
          const y = world.doorstepSurfaceAt(x, z, feetY);
          if (y !== null) found.push({ x, z, y });
        }
      }
      return found;
    };
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.replace(worldData('maplibre'));
    const onStep = treads(world, 0);
    expect(onStep.length).toBeGreaterThan(0);
    // A tread is a step's height over the pavement, no more than a three-step stoop's.
    for (const { y } of onStep) {
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(0.55);
    }
    // Out of reach from far below, as a ledge is.
    expect(treads(world, -2)).toEqual([]);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facades: false });
    expect(treads(world, 0)).toEqual([]);
  });

  it('leaves the shop band under a neon sign unlettered, and letters it again with the signs off', () => {
    const signBoards = (scene: THREE.Scene) => {
      let count = 0;
      scene.traverse((child) => {
        if (!(child instanceof THREE.InstancedMesh) || !child.name.startsWith('terminalvelocity-facades:')) return;
        const attribute = child.geometry.getAttribute('aOrnament');
        if (!attribute) return;
        for (let index = 0; index < child.count; index += 1) {
          if (attribute.getX(index) & ORNAMENT_BITS.signBoard) count += 1;
        }
      });
      return count;
    };
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene, { ...DEFAULT_WORLD_FEATURES, neonSigns: true });
    const data = worldData('maplibre');
    data.objects.push({ id: 'shop', kind: 'storefront', point: { x: 6, z: -3 }, properties: { class: 'bar' } });
    world.replace(data);
    expect(signBoards(scene)).toBe(1);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetFurniture: false });
    expect(signBoards(scene)).toBe(0);
  });

  it('drives the animated world from one clock, and survives having nothing to animate', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads.push(
      { id: 'main', kind: 'primary', width: 14, points: [{ x: -80, z: 0 }, { x: 80, z: 0 }] },
      { id: 'side', kind: 'secondary', width: 9, points: [{ x: 0, z: -80 }, { x: 0, z: 80 }] },
      { id: 'over-main', kind: 'footway', width: 2, points: [{ x: 14, z: -10 }, { x: 14, z: 10 }] },
      { id: 'over-side', kind: 'footway', width: 2, points: [{ x: -10, z: 16 }, { x: 10, z: 16 }] },
    );
    // Before any world exists at all: setAnimationTime must be safe to call every frame.
    expect(() => world.setAnimationTime(3)).not.toThrow();

    world.replace(data);
    const masts = scene.getObjectByName('world:traffic-lights:masts') as THREE.InstancedMesh;
    /** Which lens of each street's heads is lit, below 0 for none. */
    const shown = () => [0, 1].map((index) => masts.geometry.getAttribute('aHeads').getX(index));
    // The commit already replayed the clock, so a junction is lit on its first frame
    // rather than showing every lens dark until the next tick.
    const first = shown();
    expect(Math.min(...first)).toBeGreaterThanOrEqual(0);
    expect(first[0]).not.toBe(first[1]);

    world.setAnimationTime(17);
    expect(shown()[0]).not.toBe(first[0]);
  });

  it('wires cinematic materials and facade details to their actual scene consumers', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.water.push({
      id: 'water',
      kind: 'water',
      rings: [[{ x: 20, z: 20 }, { x: 30, z: 20 }, { x: 30, z: 30 }, { x: 20, z: 30 }]],
    });
    world.replace(data);

    const cinematicWater = scene.getObjectByName('world:water-surface:water') as THREE.Mesh;
    expect((cinematicWater.material as THREE.MeshStandardMaterial).normalMap).not.toBeNull();
    expect(doorstepMesh(scene)).toBeDefined();

    world.setRenderOptions({
      ...TEST_RENDER_OPTIONS,
      cinematicMaterials: false,
      facadeDetails: false,
    });

    const simpleWater = scene.getObjectByName('world:water-surface:water') as THREE.Mesh;
    expect((simpleWater.material as THREE.MeshStandardMaterial).normalMap).toBeNull();
    // Functional doorsteps remain even with facadeDetails off so lifted doors stay reachable,
    // while decorative details (rooftops, awnings, canopies) are omitted.
    expect(doorstepMesh(scene)).toBeDefined();
    expect(scene.getObjectByName('world:rooftop')).toBeUndefined();
    expect(scene.getObjectByName('terminalvelocity-facades:door-canopies')).toBeUndefined();
  });

  it('draws a foam shoreline band alongside every water surface', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.water.push({
      id: 'water',
      kind: 'water',
      rings: [[{ x: 20, z: 20 }, { x: 30, z: 20 }, { x: 30, z: 30 }, { x: 20, z: 30 }]],
    });
    world.replace(data);

    const shoreline = scene.getObjectByName('world:water-shoreline:water') as THREE.Mesh;
    expect(shoreline).toBeInstanceOf(THREE.Mesh);
    expect((shoreline.material as THREE.MeshBasicMaterial).vertexColors).toBe(true);
  });

  it('draws all the water of a build as one mesh a layer', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    for (let index = 0; index < 4; index += 1) {
      const x = 20 + index * 40;
      data.water.push({
        id: `pond${index}`,
        kind: 'water',
        rings: [[{ x, z: 20 }, { x: x + 10, z: 20 }, { x: x + 10, z: 30 }, { x, z: 30 }]],
      });
    }
    world.replace(data);

    // One draw a layer for the whole build, not three per polygon.
    const drawn = (layer: string): THREE.Mesh[] => {
      const meshes: THREE.Mesh[] = [];
      scene.traverse((object) => { if (object.name.startsWith(`world:water-${layer}`)) meshes.push(object as THREE.Mesh); });
      return meshes;
    };
    for (const layer of ['surface', 'shallows', 'shoreline']) expect(drawn(layer)).toHaveLength(1);
    const [surface] = drawn('surface');
    // Still told apart by the inspector: a record a triangle.
    const records = recordList(surface);
    expect(records).toHaveLength(surface.geometry.index!.count / 3);
    expect([...new Set(records.map((record) => record.id))]).toEqual(['pond0', 'pond1', 'pond2', 'pond3']);
    // And no band is drawn once for each of its sides.
    for (const layer of ['shallows', 'shoreline']) expect((drawn(layer)[0].material as THREE.Material).forceSinglePass).toBe(true);
  });

  it('drives the water clock from setAnimationTime, and replays it into a fresh build', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.water.push({
      id: 'water',
      kind: 'water',
      rings: [[{ x: 20, z: 20 }, { x: 30, z: 20 }, { x: 30, z: 30 }, { x: 20, z: 30 }]],
    });
    world.replace(data);
    world.setAnimationTime(7.5);

    const clockOf = () => {
      const surface = scene.getObjectByName('world:water-surface:water') as THREE.Mesh;
      return (surface.material as THREE.Material).userData.waterTime as { value: number };
    };
    expect(clockOf().value).toBe(7.5);

    // A rebuild makes new materials; the world's own last-known time is replayed into
    // them on commit, so the waves do not restart from zero every time a chunk streams.
    world.replace(worldData('maplibre'));
    world.replace(data);
    expect(clockOf().value).toBe(7.5);
  });

  it('reflects the hour\'s sky in the water, and replays it into a fresh build', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.water.push({
      id: 'water',
      kind: 'water',
      rings: [[{ x: 20, z: 20 }, { x: 30, z: 20 }, { x: 30, z: 30 }, { x: 20, z: 30 }]],
    });
    world.replace(data);

    /** What the water shader is handed, read through its own compile hook. */
    const reflectedHorizon = () => {
      const surface = scene.getObjectByName('world:water-surface:water') as THREE.Mesh;
      const shader = {
        uniforms: {} as Record<string, { value: unknown }>,
        vertexShader: THREE.ShaderLib.standard.vertexShader,
        fragmentShader: THREE.ShaderLib.standard.fragmentShader,
      };
      (surface.material as THREE.Material).onBeforeCompile(shader as never, null as never);
      return (shader.uniforms.uWaterHorizon.value as THREE.Color).clone();
    };

    world.setSceneLighting(sceneLighting(19.5));
    expect(reflectedHorizon().getHex()).toBe(sceneLighting(19.5).horizonColor.getHex());

    world.setSceneLighting(sceneLighting(12));
    const noon = reflectedHorizon();
    world.setSceneLighting(sceneLighting(22));
    const night = reflectedHorizon();
    // A night bay reflects a night sky, rather than glowing a fixed daylight blue.
    const luminance = (color: THREE.Color) => 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
    expect(luminance(night)).toBeLessThan(luminance(noon) * 0.2);

    // A rebuild makes new materials; they must not come up reflecting a daylight sky.
    world.replace(worldData('maplibre'));
    world.replace(data);
    expect(reflectedHorizon().getHex()).toBe(sceneLighting(22).horizonColor.getHex());
  });

  it('draws buildings only within the (short) building draw distance, but roads/water/parks well beyond it', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const farButWithinTerrain = MAX_BUILDING_DRAW_DISTANCE + 400;
    expect(farButWithinTerrain).toBeLessThan(MAX_TERRAIN_DRAW_DISTANCE);
    const data: WorldData = {
      source: 'maplibre',
      labels: [],
      objects: [],
      buildings: [{
        id: 'far-building',
        height: 12,
        properties: {},
        rings: [[
          { x: farButWithinTerrain, z: 0 }, { x: farButWithinTerrain + 10, z: 0 },
          { x: farButWithinTerrain + 10, z: 8 }, { x: farButWithinTerrain, z: 8 },
        ]],
      }],
      roads: [{ id: 'far-road', kind: 'residential', width: 6, points: [{ x: farButWithinTerrain, z: 20 }, { x: farButWithinTerrain + 10, z: 20 }] }],
      water: [{ id: 'far-water', kind: 'water', rings: [[{ x: farButWithinTerrain, z: 40 }, { x: farButWithinTerrain + 10, z: 40 }, { x: farButWithinTerrain + 10, z: 50 }]] }],
      parks: [{ id: 'far-park', kind: 'park', rings: [[{ x: farButWithinTerrain, z: 60 }, { x: farButWithinTerrain + 10, z: 60 }, { x: farButWithinTerrain + 10, z: 70 }]] }],
    };
    world.replace(data);

    expect(scene.getObjectByName('world:roofs')?.children.length ?? 0).toBe(0);
    // Past the skyline as well: the PS2 look's reaches 850m.
    expect(scene.getObjectByName('world:skyline')?.children.length ?? 0).toBe(0);
    // The far road with its wheel tracks. No pavement, and so nothing along its edges
    // (ROADS_BLEND_INTO_GROUND) nor a gutter; no footpath out to the far building's door
    // (doorPaving.ts): the walking paths are left out by default.
    expect(scene.getObjectByName('world:roads')?.children.map((child) => child.name).sort())
      .toEqual(['world:road-paint', 'world:road-surface:carriageway']);
    expect(scene.getObjectByName('world:water')?.children.length).toBeGreaterThanOrEqual(2); // fallback + surface
    expect(scene.getObjectByName('world:parks')?.children.length).toBe(1);
  });

  it('reaches only as far with a footpath as the player can get before the next build', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    // The default options' PS2 look draws buildings to 400m, and the runtime restreams
    // at 520m: with the 200m kept over, a footpath past 1120m is no use to anyone before the
    // next build.
    const footpath = (id: string, x: number) => ({ id, kind: 'path', width: 2, points: [{ x, z: 0 }, { x, z: 30 }] });
    const data: WorldData = {
      ...worldData('maplibre'),
      roads: [
        footpath('near-path', 700),
        footpath('far-path', 1_150),
        { id: 'far-street', kind: 'residential', width: 6, points: [{ x: 1_150, z: 60 }, { x: 1_150, z: 90 }] },
      ],
    };
    world.replace(data);
    expect(world.buildDiagnostics().built.roads).toBe(2);
    expect(world.getRoadElevationProfiles().has('far-path')).toBe(false);

    // The reach is measured along the path, not at its vertices: a long straight one
    // passing the anchor with both ends far off still counts.
    world.replace({ ...data, roads: [{ id: 'long-path', kind: 'path', width: 2, points: [{ x: -1_100, z: 300 }, { x: 1_100, z: 300 }] }] });
    expect(world.buildDiagnostics().built.roads).toBe(1);
  });

  it('solves a building\'s facade once per snapshot, however often the near tier changes', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const block = (id: string, x: number) => ({
      id, height: 12, properties: { building: 'apartments' },
      rings: [[{ x, z: -6 }, { x: x + 12, z: -6 }, { x: x + 12, z: 6 }, { x, z: 6 }]],
    });
    world.replace({ ...worldData('maplibre'), buildings: [block('east', 40), block('west', -52)] });
    const eastWall = () => {
      let found: unknown = null;
      scene.traverse((object) => {
        const records = object.userData[INSPECTION_USER_DATA_KEY];
        if (!found && object.name.startsWith('terminalvelocity-facades:') && Array.isArray(records)) {
          found = records.find((record: { id: string }) => record.id === 'east') ?? null;
        }
      });
      return found;
    };
    const first = eastWall();
    expect(first).not.toBeNull();
    world.setAnchor(-700, 0);
    world.updateVisibleBuildings();
    expect(eastWall()).toBeNull();
    world.setAnchor(0, 0);
    world.updateVisibleBuildings();
    // The very record built the first time, not one solved again from the same inputs.
    expect(eastWall()).toBe(first);
  });

  it('hands every staged layer to the shader warm-up before swapping a build in', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const inScene = (object: THREE.Object3D) => {
      for (let at: THREE.Object3D | null = object; at; at = at.parent) if (at === scene) return true;
      return false;
    };
    const compiled: Array<{ object: THREE.Object3D; staged: boolean }> = [];
    world.setShaderWarmup((object) => compiled.push({ object, staged: !inScene(object) }));
    const data = worldData('maplibre');
    data.roads.push({ id: 'street', kind: 'residential', width: 6, points: [{ x: -40, z: 20 }, { x: 40, z: 20 }] });
    world.replace(data);

    expect(compiled.length).toBeGreaterThan(0);
    expect(compiled.every((entry) => entry.staged)).toBe(true);
    // Everything that was compiled is what went on screen.
    expect(compiled.every((entry) => inScene(entry.object))).toBe(true);
    const names = compiled.map((entry) => entry.object.name);
    expect(names).toContain('world:roads');
    expect(names).toContain('world:buildings-layer');

    // A rebuild of the buildings alone, on walking away from them, warms its new layer too.
    compiled.length = 0;
    world.setAnchor(6, -400);
    world.updateVisibleBuildings();
    expect(compiled.map((entry) => entry.object.name)).toEqual(['world:buildings-layer']);

    world.setShaderWarmup(null);
    compiled.length = 0;
    world.replace(data);
    expect(compiled).toHaveLength(0);
  });

  it('compiles the grass with the build that first has it on, and not before', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const compiled: string[] = [];
    world.setShaderWarmup((object) => compiled.push(object.name));
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, grass: false });
    world.replace(worldData('maplibre'));
    expect(compiled).not.toContain('world:grass');
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, grass: true });
    expect(compiled.filter((name) => name === 'world:grass')).toHaveLength(1);
    // Once: a later build finds its program there.
    world.replace(worldData('maplibre'));
    expect(compiled.filter((name) => name === 'world:grass')).toHaveLength(1);
    world.dispose();
  });

  describe('drivable tunnels', () => {
    /** A primary road down a cutting from z = -150, through a tube from z = 0 to 200, and
     * up a cutting to z = 350; the fixture's building moved out of its way. */
    const tunnelWorld = () => {
      const data = worldData('maplibre');
      data.buildings[0].rings = [[{ x: 300, z: 300 }, { x: 312, z: 300 }, { x: 312, z: 308 }, { x: 300, z: 308 }]];
      data.roads.push(
        { id: 'south', kind: 'primary', width: 8, points: [{ x: 0, z: -150 }, { x: 0, z: 0 }] },
        { id: 'tube', kind: 'primary', width: 8, structure: 'tunnel', points: [{ x: 0, z: 0 }, { x: 0, z: 100 }, { x: 0, z: 200 }] },
        { id: 'north', kind: 'primary', width: 8, points: [{ x: 0, z: 200 }, { x: 0, z: 350 }] },
      );
      return data;
    };

    /** Whether any triangle of `mesh`, placed where it stands in the world, covers (x, z). */
    const meshCovers = (mesh: THREE.Mesh, x: number, z: number) => {
      mesh.updateWorldMatrix(true, false);
      const position = mesh.geometry.getAttribute('position');
      const index = mesh.geometry.getIndex();
      const count = index ? index.count : position.count;
      const corner = (at: number) => new THREE.Vector3().fromBufferAttribute(position, index ? index.getX(at) : at).applyMatrix4(mesh.matrixWorld);
      for (let at = 0; at < count; at += 3) {
        const [a, b, c] = [corner(at), corner(at + 1), corner(at + 2)];
        const area = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
        if (Math.abs(area) < 1e-9) continue;
        const u = ((b.x - x) * (c.z - z) - (b.z - z) * (c.x - x)) / area;
        const v = ((x - a.x) * (c.z - a.z) - (z - a.z) * (c.x - a.x)) / area;
        if (u > 1e-6 && v > 1e-6 && 1 - u - v > 1e-6) return true;
      }
      return false;
    };
    const meshesIn = (scene: THREE.Scene, name: string) => {
      const meshes: THREE.Mesh[] = [];
      scene.getObjectByName(name)?.traverse((child) => {
        if (child instanceof THREE.Mesh && !(child instanceof THREE.InstancedMesh)) meshes.push(child);
      });
      return meshes;
    };

    it('draws a drivable tunnel in a tube and keeps a path tunnel hidden', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = tunnelWorld();
      data.roads.push({ id: 'subway-walk', kind: 'footway', width: 3, structure: 'tunnel', points: [{ x: 100, z: 0 }, { x: 100, z: 200 }] });
      world.replace(data);

      const tunnels = scene.getObjectByName('world:tunnels');
      expect(tunnels?.getObjectByName('world:tunnel-walls')).toBeDefined();
      expect(tunnels?.getObjectByName('world:tunnel-ceilings')).toBeDefined();
      const roadBoxes = meshesIn(scene, 'world:roads').map((mesh) => new THREE.Box3().setFromObject(mesh));
      // The tube's road is drawn, down in it.
      expect(roadBoxes.some((box) => box.containsPoint(new THREE.Vector3(0, -6, 100)))).toBe(true);
      // The footway is not drawn at all.
      expect(roadBoxes.some((box) => box.min.x <= 100 && box.max.x >= 100 && box.min.z <= 100 && box.max.z >= 100)).toBe(false);
    });

    it('keeps a passage under a building hidden', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      data.buildings[0].rings = [[{ x: 200, z: 0 }, { x: 230, z: 0 }, { x: 230, z: 12 }, { x: 200, z: 12 }]];
      data.roads.push({ id: 'arch', kind: 'service', width: 4, structure: 'tunnel', points: [{ x: 205, z: 6 }, { x: 225, z: 6 }] });
      world.replace(data);

      expect(scene.getObjectByName('world:tunnels')).toBeUndefined();
      expect(scene.getObjectByName('world:roads')?.children.length).toBe(0);
      expect(world.getTunnelFootprints()).toBeNull();
    });

    it('cuts the cutting out of the flat ground, and out of the water under it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(tunnelWorld());

      const ground = meshesIn(scene, 'world:ground');
      expect(ground.length).toBeGreaterThan(0);
      expect(ground.some((mesh) => meshCovers(mesh, 0, -30))).toBe(false);
      expect(ground.some((mesh) => meshCovers(mesh, 50, -30))).toBe(true);
      // The sea lies only where the ground is open over water, and this world has none.
      expect(scene.getObjectByName('world:water-fallback')).toBeUndefined();

      const flooded = tunnelWorld();
      flooded.water.push({ id: 'lake', kind: 'lake', rings: [[{ x: -200, z: -140 }, { x: 200, z: -140 }, { x: 200, z: -10 }, { x: -200, z: -10 }]] });
      const wet = new THREE.Scene();
      createThreeWorld(wet).replace(flooded);
      const sea = meshesIn(wet, 'world:water').filter((mesh) => mesh.name === 'world:water-fallback');
      expect(sea.some((mesh) => meshCovers(mesh, 0.7, -31))).toBe(false);
      expect(sea.some((mesh) => meshCovers(mesh, 50.3, -31))).toBe(true);
      // Not out under the dry land.
      expect(sea.some((mesh) => meshCovers(mesh, 1_000.3, 1_000.7))).toBe(false);
      // Over the tube the ground stays (off the plane's own grid lines, which a point on
      // would be covered by no triangle's inside).
      expect(ground.some((mesh) => meshCovers(mesh, 1.3, 101.7))).toBe(true);
    });

    it('cuts the cutting out of landuse over it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = tunnelWorld();
      data.parks.push({ id: 'lawn', kind: 'grass', rings: [[{ x: -40, z: -60 }, { x: 40, z: -60 }, { x: 40, z: -10 }, { x: -40, z: -10 }]] });
      world.replace(data);

      const parks = meshesIn(scene, 'world:parks');
      expect(parks.length).toBeGreaterThan(0);
      expect(parks.some((mesh) => meshCovers(mesh, 0, -30))).toBe(false);
      expect(parks.some((mesh) => meshCovers(mesh, 30, -30))).toBe(true);
    });

    it('stands no tree or lamp in a cutting', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = tunnelWorld();
      data.objects.push(
        { id: 'in-the-cut', kind: 'tree', point: { x: 0, z: -30 }, properties: { leaf_type: 'broadleaved' } },
        { id: 'beside-it', kind: 'tree', point: { x: 30, z: -30 }, properties: { leaf_type: 'broadleaved' } },
      );
      world.replace(data);

      const trunks = instancePositionsNamed(scene, 'world:trees:trunks');
      expect(trunks).toHaveLength(1);
      expect(trunks[0].x).toBeCloseTo(30, 3);
      const footprints = world.getTunnelFootprints()!;
      for (const lamp of world.getStreetLamps()) expect(footprints.at(lamp.x, lamp.z)).toBeNull();
    });

    it('answers the tunnel footprints for physics', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(tunnelWorld());
      expect(world.getTunnelFootprints()?.at(0, 100)?.kind).toBe('tube');
      expect(world.getTunnelFootprints()?.at(0, -30)?.kind).toBe('cutting');
      expect(world.getTunnelPlan()?.runs.some((run) => run.kind === 'tube')).toBe(true);
    });

    it('adds the tunnel\'s colliders to the bridge colliders', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(tunnelWorld());
      expect(world.getBridgeColliders().some((collider) => collider.id.startsWith('tunnel:'))).toBe(true);
    });

    it('stops a car at the parapet along a cutting, as at a bridge\'s', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(tunnelWorld());
      expect(scene.getObjectByName('world:tunnel-parapets')).toBeDefined();
      expect(world.getBridgeColliders().some((collider) => collider.id.startsWith('bridge:tunnel-parapets:rail:'))).toBe(true);
    });

    it('builds a world with no tunnel exactly as before', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      data.roads.push({ id: 'plain', kind: 'primary', width: 8, points: [{ x: 0, z: -150 }, { x: 0, z: 350 }] });
      world.replace(data);
      expect(world.getTunnelFootprints()).toBeNull();
      expect(world.getTunnelPlan()).toBeNull();
      expect(scene.getObjectByName('world:tunnels')).toBeUndefined();
      const ground = meshesIn(scene, 'world:ground');
      expect(ground.every((mesh) => mesh.geometry instanceof THREE.PlaneGeometry)).toBe(true);
    });
  });

  describe('rails', () => {
    const railWorld = (railways: NonNullable<WorldData['railways']>, roads: WorldData['roads'] = []) => {
      const data = worldData('maplibre');
      data.buildings[0].rings = [[{ x: 300, z: 300 }, { x: 312, z: 300 }, { x: 312, z: 308 }, { x: 300, z: 308 }]];
      data.railways = railways;
      data.roads.push(...roads);
      return data;
    };

    it('draws the track of a rail line: bed, rails and sleepers', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(railWorld([{ id: 'line', kind: 'rail', points: [{ x: 50, z: -100 }, { x: 50, z: 100 }] }]));
      expect(scene.getObjectByName('world:rail-bed')).toBeInstanceOf(THREE.Mesh);
      expect(scene.getObjectByName('world:rail-rails')).toBeInstanceOf(THREE.Mesh);
      const sleepers = scene.getObjectByName('world:rail-sleepers') as THREE.InstancedMesh;
      expect(sleepers.count).toBeGreaterThan(100);
    });

    it('hands over the rails it built, a tunnel trimmed to its mouths as it was drawn', () => {
      // What a train runs on: the lines as built, so a train's heights read the profiles
      // they were lifted and dug by, under the same ids and along the same points.
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      expect(world.getRailways()).toEqual([]);
      const tunnel = { id: 'tube', kind: 'subway', structure: 'tunnel' as const, points: Array.from({ length: 11 }, (_, step) => ({ x: -50, z: -500 + step * 100 })) };
      world.replace(railWorld([{ id: 'line', kind: 'rail', points: [{ x: 50, z: -100 }, { x: 50, z: 100 }] }, tunnel]));
      const built = world.getRailways();
      expect(built.map((rail) => rail.id).sort()).toEqual(['line', 'tube']);
      const tube = built.find((rail) => rail.id === 'tube')!;
      expect(tube.points.length).toBeLessThan(tunnel.points.length + 2);
      expect(world.getRoadElevationProfiles().has('tube')).toBe(true);
    });

    it('draws the rails and sleepers round the player, wherever the street layer follows them', () => {
      // Drawn with the ground, they were only ever round where the world was last built; the
      // street layer is built again round the player as they go.
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(railWorld([{ id: 'line', kind: 'rail', points: [{ x: 0, z: -1200 }, { x: 0, z: 1200 }] }]));
      const nearest = (z: number) => {
        const rails = scene.getObjectByName('world:rail-rails') as THREE.Mesh;
        const position = rails.geometry.getAttribute('position');
        let best = Infinity;
        for (let vertex = 0; vertex < position.count; vertex += 1) best = Math.min(best, Math.abs(position.getZ(vertex) - z));
        return best;
      };
      expect(nearest(0)).toBeLessThan(5);
      expect(nearest(900)).toBeGreaterThan(100);
      world.setAnchor(0, 900);
      world.updateStreetDetail();
      expect(nearest(900)).toBeLessThan(5);
      expect(scene.getObjectByName('world:street')?.getObjectByName('world:rail-sleepers')).toBeDefined();
    });

    it('lifts a rail bridge over a street, on a deck that is stood on', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(railWorld(
        [{ id: 'viaduct', kind: 'rail', structure: 'bridge', points: [{ x: 0, z: -80 }, { x: 0, z: 0 }, { x: 0, z: 80 }] }],
        [{ id: 'street', kind: 'primary', width: 8, points: [{ x: -60, z: 0 }, { x: 60, z: 0 }] }],
      ));
      expect(scene.getObjectByName('world:rail-decks')).toBeDefined();
      expect(world.getBridgeColliders().some((collider) => collider.id.startsWith('bridge:viaduct:deck:'))).toBe(true);
      const profile = world.getRoadElevationProfiles().get('viaduct')!;
      const overStreet = profile.samples.find((sample) => Math.abs(sample.point.z) < 0.5)!;
      expect(overStreet.height).toBeGreaterThan(4.5);
      // The street under it is not lifted to meet it.
      expect(world.getRoadElevationProfiles().get('street')?.samples.every((sample) => sample.height < 1) ?? true).toBe(true);
    });

    it('opens a cutting down to a rail tunnel\'s mouth and its dark throat, and nothing under the hill past it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(railWorld([
        { id: 'south', kind: 'subway', points: [{ x: 0, z: -150 }, { x: 0, z: 0 }] },
        { id: 'bore', kind: 'subway', structure: 'tunnel', points: [{ x: 0, z: 0 }, { x: 0, z: 200 }] },
      ]));
      const plan = world.getTunnelPlan()!;
      expect(plan.runs.some((run) => run.roadId === 'south' && run.kind === 'cutting')).toBe(true);
      // The tube is its throat alone, RAIL_THROAT_DEPTH in from the portal to an end wall.
      const tubes = plan.runs.filter((run) => run.kind === 'tube');
      expect(tubes).toHaveLength(1);
      expect(tubes[0].to - tubes[0].from).toBeCloseTo(RAIL_THROAT_DEPTH, 6);
      const portal = plan.ends.find((end) => end.roadId === 'bore' && end.kind === 'portal' && Math.abs(end.centre.z) < 0.01);
      expect(portal?.throat?.depth).toBeCloseTo(RAIL_THROAT_DEPTH, 6);
      expect(plan.ends.some((end) => end.kind === 'end-wall' && Math.abs(end.centre.z - RAIL_THROAT_DEPTH) < 0.01)).toBe(true);
      expect(world.getTunnelFootprints()?.at(0, -30)?.kind).toBe('cutting');
      expect(world.getTunnelFootprints()?.at(0, 10)?.kind).toBe('tube');
      expect(world.getTunnelFootprints()?.at(0, 100)).toBeNull();
      // Track drawn into the throat, and none under the hill past it.
      const bed = scene.getObjectByName('world:rail-bed') as THREE.Mesh;
      bed.geometry.computeBoundingBox();
      expect(bed.geometry.boundingBox!.max.z).toBeGreaterThan(RAIL_THROAT_DEPTH - 5);
      expect(bed.geometry.boundingBox!.max.z).toBeLessThan(RAIL_THROAT_DEPTH + 5);
    });

    it('leaves a line that only crosses streets at grade out of the profile build', () => {
      // Profiled, a line kilometres long was draped whole in one slice for every level
      // crossing on it; it lies on the ground, as it was drawn without a profile anyway.
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(railWorld(
        [{ id: 'line', kind: 'rail', points: [{ x: 0, z: -100 }, { x: 0, z: 100 }] }],
        [{ id: 'street', kind: 'primary', width: 8, points: [{ x: -60, z: 0 }, { x: 60, z: 0 }] }],
      ));
      expect(world.getRoadElevationProfiles().has('line')).toBe(false);
      // The track is still drawn, set into the road where it crosses.
      expect(scene.getObjectByName('world:rail-embedded')).toBeDefined();
    });

    it('profiles a bridge\'s approach, so its ramp comes down to the ground', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(railWorld(
        [
          { id: 'west', kind: 'rail', points: [{ x: 0, z: -200 }, { x: 0, z: -40 }] },
          { id: 'viaduct', kind: 'rail', structure: 'bridge', points: [{ x: 0, z: -40 }, { x: 0, z: 40 }] },
        ],
        [{ id: 'street', kind: 'primary', width: 8, points: [{ x: -60, z: 0 }, { x: 60, z: 0 }] }],
      ));
      const west = world.getRoadElevationProfiles().get('west')!;
      expect(west.samples[west.samples.length - 1].height).toBeGreaterThan(1);
      expect(west.samples[0].height).toBeLessThan(0.5);
    });

    it('lifts a road bridge clear of the line under it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(railWorld(
        [{ id: 'line', kind: 'rail', points: [{ x: 0, z: -100 }, { x: 0, z: 100 }] }],
        [{ id: 'overpass', kind: 'primary', width: 8, structure: 'bridge', layer: 1, points: [{ x: -60, z: 0 }, { x: 0, z: 0 }, { x: 60, z: 0 }] }],
      ));
      const overpass = world.getRoadElevationProfiles().get('overpass')!;
      const overLine = overpass.samples.find((sample) => Math.abs(sample.point.x) < 0.5)!;
      expect(overLine.height).toBeGreaterThan(4.5);
    });

    it('keeps trees off the track', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = railWorld([{ id: 'line', kind: 'rail', points: [{ x: 50, z: -100 }, { x: 50, z: 100 }] }]);
      data.objects.push(
        { id: 'on-the-track', kind: 'tree', point: { x: 50, z: 10 }, properties: { leaf_type: 'broadleaved' } },
        { id: 'beside-it', kind: 'tree', point: { x: 70, z: 10 }, properties: { leaf_type: 'broadleaved' } },
      );
      world.replace(data);
      expect(instancePositionsNamed(scene, 'world:trees:trunks')).toHaveLength(1);
    });

    it('draws no track without rail lines', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('maplibre'));
      expect(scene.getObjectByName('world:rails')).toBeUndefined();
    });
  });

  describe('surface visibility (backlog item 9)', () => {
    it('draws an ordinary road by default', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      data.roads.push({ id: 'plain', kind: 'residential', width: 6, points: [{ x: 0, z: 20 }, { x: 20, z: 20 }] });
      world.replace(data);

      const surfaces = (scene.getObjectByName('world:roads')?.children ?? [])
        .filter((child) => child.name === 'world:road-surface:carriageway') as THREE.Mesh[];
      expect(surfaces.some((mesh) => coversPoint(mesh.geometry, 10, 20))).toBe(true);
    });

    it('does not draw a path tunnel, but keeps it in WorldData and still profiles it for routing/physics', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      // A crossing road so buildRoadElevationProfiles (item 8) actually has grade-
      // separation evidence to resolve — a profile-less lone way proves nothing about
      // whether hidden roads keep their elevation data once they matter for routing. A
      // footway: a road tunnel is drawn, in its tube (see 'drivable tunnels' below).
      data.roads.push(
        { id: 'under', kind: 'footway', width: 3, structure: 'tunnel', points: [{ x: 10, z: -20 }, { x: 10, z: 20 }] },
        { id: 'over', kind: 'residential', width: 6, points: [{ x: -20, z: 0 }, { x: 40, z: 0 }] },
      );
      world.replace(data);

      // Inclusion for routing/physics survives even though nothing is drawn: WorldData
      // still carries the tunnel, and its RoadElevationProfile still resolves.
      expect(data.roads.some((road) => road.id === 'under')).toBe(true);
      const surfaces = (scene.getObjectByName('world:roads')?.children ?? [])
        .filter((child) => child.name === 'world:road-surface:carriageway') as THREE.Mesh[];
      // Only 'over' is drawn: nothing where the tunnel runs clear of it.
      expect(surfaces.some((mesh) => coversPoint(mesh.geometry, -10, 1))).toBe(true);
      expect(surfaces.some((mesh) => coversPoint(mesh.geometry, 10, 15))).toBe(false);
      expect(world.getRoadElevationProfiles().has('under')).toBe(true);
    });

    it('keeps a fully-covered (negative-layer, non-tunnel) ground road hidden as the conservative fallback', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      data.roads.push({ id: 'covered', kind: 'residential', width: 6, structure: 'ground', layer: -1, points: [{ x: 0, z: 20 }, { x: 20, z: 20 }] });
      world.replace(data);

      expect(data.roads.some((road) => road.id === 'covered')).toBe(true);
      expect(scene.getObjectByName('world:roads')?.children.length).toBe(0);
    });

    it('keeps a bridge surface-visible', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      data.roads.push({ id: 'over', kind: 'residential', width: 6, structure: 'bridge', layer: 1, points: [{ x: 0, z: 20 }, { x: 20, z: 20 }] });
      world.replace(data);

      const roads = scene.getObjectByName('world:roads')?.children ?? [];
      // One carriageway mesh, the wheel tracks on it and the gutters along it, plus the railing a tagged bridge this long always gets, which
      // the street layer draws, since it is detail that follows the player.
      expect(roads).toHaveLength(3);
      expect(roads.map((child) => child.name)).toEqual(expect.arrayContaining(['world:road-paint:raised', 'world:road-edges:raised']));
      const street = scene.getObjectByName('world:street')?.children ?? [];
      expect(street.some((child) => child.name.startsWith('world:railings:'))).toBe(true);
    });

    it('reveals hidden roads only through the explicit debug override, not by default', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      // A path tunnel: a road tunnel is drawn by default now, in its tube.
      data.roads.push({ id: 'under', kind: 'footway', width: 3, structure: 'tunnel', points: [{ x: 0, z: 20 }, { x: 20, z: 20 }] });
      world.replace(data);
      expect(scene.getObjectByName('world:roads')?.children.length).toBe(0);

      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, debugShowHiddenRoads: true });
      expect(scene.getObjectByName('world:roads')?.children.length).toBe(1);

      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, debugShowHiddenRoads: false });
      expect(scene.getObjectByName('world:roads')?.children.length).toBe(0);
    });
  });

  it('follows the current anchor (car position), not the world origin, when applying the building cutoff', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    // The default fixture building sits near (6, 4) — far outside the building cutoff
    // once the anchor moves several kilometers away, even though it's right at the origin.
    world.setAnchor(10_000, 10_000);
    world.replace(data);

    expect(scene.getObjectByName('world:roofs')?.children.length ?? 0).toBe(0);
  });

  it('draws a distant building in the skyline instead of a facade, even though its facade record is valid', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    // The default fixture building's facade record resolves fine (it's a plain
    // rectangle) — this isn't the degenerate-record fallback from the test above.
    // 400m off it is past the near tier, where the batched instanced walls buy nothing
    // over the skyline's box: a few pixels of silhouette either way.
    world.setAnchor(400, 4);
    world.replace(data);

    expect(hasFacade(scene)).toBe(false);
    expect(scene.getObjectByName('world:buildings')).toBeUndefined();
    expect(scene.getObjectByName('world:roofs')?.children.length ?? 0).toBe(0);
    expect(scene.getObjectByName('world:skyline')?.children.filter((child) => child.visible)).toHaveLength(1);
  });

  describe('the street layer follows the player', () => {
    /** A long straight street east from behind the origin, well past where one snapshot's
     * street detail reaches (the default PS2 look's 400m). */
    function longStreet(): WorldData {
      return {
        ...worldData('maplibre'),
        roads: [{ id: 'long-street', kind: 'residential', width: 9, points: [{ x: -600, z: 60 }, { x: 1_400, z: 60 }] }],
      };
    }
    const lampXs = (world: ReturnType<typeof createThreeWorld>) => world.getStreetLamps().map((lamp) => lamp.x);

    it('builds the lamps again round the player once they have gone a fair way, ahead of them, and drops the ones behind', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      expect(Math.max(...lampXs(world))).toBeLessThanOrEqual(400);
      expect(Math.min(...lampXs(world))).toBeLessThan(-180);

      world.setAnchor(300, 0);
      world.updateStreetDetail();
      // Round a point ahead of the player along the way they came, not round where they
      // stand: the street ahead is where a late rebuild would show.
      expect(Math.max(...lampXs(world))).toBeGreaterThan(600);
      expect(Math.min(...lampXs(world))).toBeGreaterThanOrEqual(0);
      // One street layer on screen, the old one gone with everything in it.
      expect(scene.getObjectsByProperty('name', 'world:street')).toHaveLength(1);
      // And the lamp cells behind them gone too: none left standing out of the new reach.
      for (const lamp of instancePositionsNamed(scene, 'world:street-lights:poles')) expect(lamp.x).toBeGreaterThanOrEqual(0);
    });

    it('keeps the lamp cells the next street layer draws the same, and builds only the rest, nearest first', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      const before = new Set(instancedNamed(scene, 'world:street-lights:poles'));
      expect(before.size).toBeGreaterThan(1);
      const lines: string[] = [];
      world.setLogSink((_category, message) => lines.push(message));

      world.setAnchor(200, 0);
      const cellRevision = world.cellRevision();
      world.updateStreetDetail({ incremental: true });
      let guard = 0;
      while (!lines.some((line) => line.startsWith('street layer swapped in')) && guard < 100_000) {
        world.pump(0);
        guard += 1;
      }
      // Swapped in with its lamps queued, not built: the street layer only placed them.
      const retarget = lines.find((line) => line.startsWith('lamp cells:'));
      expect(retarget).toMatch(/lamp cells: [1-9]\d* kept, [1-9]\d* to build/);
      expect(world.cellRevision()).toBe(cellRevision);
      // Built, and none of the new ones in yet: they come one by one, on the clock.
      while (!lines.some((line) => line.startsWith('lamp and tree cells all in')) && guard < 100_000) {
        world.pump(0);
        world.setAnimationTime(guard / 1_000);
        guard += 1;
      }
      expect(world.cellRevision()).toBe(cellRevision + 1);

      const after = instancedNamed(scene, 'world:street-lights:poles');
      const kept = after.filter((mesh) => before.has(mesh));
      expect(kept.length).toBeGreaterThan(0);
      expect(kept.length).toBeLessThan(after.length);
      // Every lamp the layer placed is drawn once, kept cell or new.
      const drawn = instancePositionsNamed(scene, 'world:street-lights:poles').map((at) => `${at.x.toFixed(2)},${at.z.toFixed(2)}`).sort();
      expect(drawn).toEqual(world.getStreetLamps().map((lamp) => `${lamp.x.toFixed(2)},${lamp.z.toFixed(2)}`).sort());
      // And the physics frames point at the meshes on screen, kept or new.
      const live = new Set(after);
      for (const prop of world.getProps().filter((entry) => entry.kind === 'street-light')) {
        for (const part of prop.parts) {
          if (part.mesh.name === 'world:street-lights:poles') expect(live.has(part.mesh as THREE.InstancedMesh)).toBe(true);
        }
      }
    });

    it('leaves the street as it is while the player stays near where it was built', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      const lamps = world.getStreetLamps();
      const props = world.getProps();
      const revision = world.revision();

      world.setAnchor(80, 0);
      world.updateStreetDetail();
      expect(world.getStreetLamps()).toBe(lamps);
      expect(world.getProps()).toBe(props);
      expect(world.revision()).toBe(revision);
    });

    it('keeps the old street on screen until the new one is finished, then swaps it in', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      const lamps = world.getStreetLamps();
      const revision = world.revision();

      world.setAnchor(300, 0);
      world.updateStreetDetail({ incremental: true });
      expect(world.isBuilding()).toBe(true);
      world.pump(0);
      expect(world.getStreetLamps()).toBe(lamps);
      expect(scene.getObjectsByProperty('name', 'world:street')).toHaveLength(1);

      while (world.pump(1_000)) { /* to completion */ }
      expect(world.getStreetLamps()).not.toBe(lamps);
      expect(world.revision()).toBe(revision + 1);
      expect(scene.getObjectsByProperty('name', 'world:street')).toHaveLength(1);
    });

    it('waits for a full rebuild in flight rather than cancelling it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      world.setAnchor(300, 0);
      world.replace(longStreet(), { incremental: true });
      const before = world.buildDiagnostics();
      world.updateStreetDetail({ incremental: true });
      expect(world.buildDiagnostics().generationId).toBe(before.generationId);
      expect(world.buildDiagnostics().replacementCount).toBe(before.replacementCount);
    });

    it('swaps a streamed world in under the street layer on screen, then builds its own', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      const lamps = world.getStreetLamps();
      const street = scene.getObjectByName('world:street');
      const oldRoot = scene.getObjectByName('world:maplibre');
      world.setAnchor(100, 0);
      const revision = world.revision();
      world.replace(longStreet(), { incremental: true, queue: true });
      while (world.revision() === revision && world.pump(0)) { /* to the world's swap */ }

      // The new world is up, under the old street layer, which nothing tore down.
      const root = scene.getObjectByName('world:maplibre');
      expect(root).not.toBe(oldRoot);
      expect(world.isBuilding()).toBe(true);
      expect(world.getStreetLamps()).toBe(lamps);
      expect(scene.getObjectsByProperty('name', 'world:street')).toEqual([street]);
      expect(street!.parent).toBe(root);

      while (world.pump(1_000)) { /* its own street layer */ }
      expect(world.getStreetLamps()).not.toBe(lamps);
      // The roads, then the buildings on them, then the street layer.
      expect(world.revision()).toBe(revision + 3);
      expect(scene.getObjectsByProperty('name', 'world:street')).toHaveLength(1);
      expect(scene.getObjectByName('world:street')).not.toBe(street);
      // Built ahead, along the way the player was going since the last one.
      expect(Math.max(...lampXs(world))).toBeGreaterThan(Math.max(...lamps.map((lamp) => lamp.x)));
    });

    it('puts a streamed world\'s roads in under the buildings on screen, then builds those again', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      const layer = scene.getObjectByName('world:buildings-layer');
      expect(layer).toBeDefined();
      const revision = world.revision();
      world.setAnchor(100, 0);
      world.replace(longStreet(), { incremental: true, queue: true });
      while (world.revision() === revision && world.pump(0)) { /* to the roads */ }
      const root = scene.getObjectByName('world:maplibre');
      expect(scene.getObjectsByProperty('name', 'world:buildings-layer')).toEqual([layer]);
      expect(layer!.parent).toBe(root);
      while (world.revision() === revision + 1 && world.pump(0)) { /* to the buildings */ }
      const again = scene.getObjectsByProperty('name', 'world:buildings-layer');
      expect(again).toHaveLength(1);
      expect(again[0]).not.toBe(layer);
      expect(world.isBuilding()).toBe(true);
    });

    it('has a knocked-over board stutter before it goes out, through a street rebuild too', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      const [board] = world.getNoSignBoards();
      expect(board).toBeDefined();
      const stands = () => world.getNoSignBoards().some((other) => other.id === board.id);
      const litAt = () => {
        const faces = scene.getObjectByName('world:no-signs:faces') as THREE.InstancedMesh;
        const matrix = new THREE.Matrix4();
        for (let index = 0; index < faces.count; index += 1) {
          faces.getMatrixAt(index, matrix);
          if (Math.hypot(matrix.elements[12] - board.x, matrix.elements[14] - board.z) < 0.2) return faces.geometry.getAttribute('aLit').getX(index);
        }
        return null;
      };
      world.setAnimationTime(10);
      world.propKnockedOver(board.id!);
      const levels: Array<number | null> = [];
      const until = (end: number) => {
        for (let time = 10 + levels.length / 60; time < end; time += 1 / 60) {
          world.setAnimationTime(time);
          levels.push(litAt());
        }
      };
      until(10.6);
      expect(stands()).toBe(true);
      world.updateStreetDetail();
      until(11.3);
      expect(stands()).toBe(true);
      expect(levels.filter((level) => level! > 0.4).length).toBeGreaterThan(5);
      expect(levels.filter((level) => level! < 0.1).length).toBeGreaterThan(5);

      world.setAnimationTime(11.5);
      expect(stands()).toBe(false);
      expect(litAt()).toBe(0);
      world.updateStreetDetail();
      expect(stands()).toBe(false);
      expect(litAt()).toBe(0);
    });

    it('turns off a knocked-over lamp across bulbs, halos, rig candidates and street rebuilds', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      // Lamps' reach as by default, so that the ones asked about have their shade.
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facadeDistance: 'medium' });
      world.replace(longStreet());
      const lamps = [...world.getStreetLamps()].sort((a, b) => Math.abs(a.x) - Math.abs(b.x));
      expect(lamps.length).toBeGreaterThan(2);
      const target = lamps[0];
      expect(target.id).toBeTruthy();

      // Start an incremental street rebuild, then break the lamp while the rebuild is staged.
      world.setAnchor(300, 0);
      world.updateStreetDetail({ incremental: true });
      world.pump(0);
      world.propKnockedOver(target.id!);

      // Live street immediately drops it from rig candidates and zeroes its bulb aLit.
      expect(world.getStreetLamps().some((lamp) => lamp.id === target.id)).toBe(false);
      const litAt = (lamp: { x: number; z: number }) => {
        const matrix = new THREE.Matrix4();
        for (const bulbs of instancedNamed(scene, 'world:street-lights:bulbs')) {
          const poles = bulbs.parent!.getObjectByName('world:street-lights:poles') as THREE.InstancedMesh;
          for (let index = 0; index < poles.count; index += 1) {
            poles.getMatrixAt(index, matrix);
            const at = new THREE.Vector3().setFromMatrixPosition(matrix);
            if (Math.hypot(at.x - lamp.x, at.z - lamp.z) < 1e-3) return bulbs.geometry.getAttribute('aLit').getX(index);
          }
        }
        return null;
      };
      expect(litAt(target)).toBe(0);
      /** How dark the patch at a lamp's foot is, over the strongest there is. */
      const shadeAt = (lamp: { x: number; z: number }) => {
        const mesh = scene.getObjectByName('world:foot-shade') as THREE.Mesh;
        const position = mesh.geometry.getAttribute('position');
        const shade = mesh.geometry.getAttribute('aShade');
        const strengths = Array.from({ length: position.count }, (_, index) => index)
          .filter((index) => Math.hypot(mesh.position.x + position.getX(index) - lamp.x, mesh.position.z + position.getZ(index) - lamp.z) < 1)
          .map((index) => shade.getY(index));
        return Math.max(...strengths);
      };
      expect(shadeAt(target)).toBe(0);
      expect(shadeAt(lamps[1])).toBeGreaterThan(0);

      // Once the staged rebuild commits (and back at origin), the broken lamp stays dark.
      while (world.pump(1_000)) { /* finish staged street */ }
      world.setAnchor(0, 0);
      world.updateStreetDetail();
      expect(world.getStreetLamps().some((lamp) => lamp.id === target.id)).toBe(false);
      expect(litAt(target)).toBe(0);
      expect(shadeAt(target)).toBe(0);
    });

    it('builds a first world\'s street layer before it goes in, having none to keep up', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet(), { incremental: true });
      while (world.revision() === 0 && world.pump(0)) { /* to the swap */ }
      expect(world.isBuilding()).toBe(false);
      expect(world.getStreetLamps().length).toBeGreaterThan(0);
      expect(scene.getObjectsByProperty('name', 'world:street')).toHaveLength(1);
    });

    it('builds again round a teleport, not keeping a street layer that is nowhere near', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      world.setAnchor(1_300, 0);
      const revision = world.revision();
      world.replace(longStreet(), { incremental: true });
      while (world.pump(1_000)) { /* to completion */ }
      expect(world.revision()).toBe(revision + 1);
      expect(Math.min(...lampXs(world))).toBeGreaterThan(800);
    });

    it('brings the street layer up to a player far from it while a streamed world still builds', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      const oldRoot = scene.getObjectByName('world:maplibre');
      const street = scene.getObjectByName('world:street');
      // Past the street layer's reach, but driven there rather than jumped.
      world.setAnchor(900, 0);
      const revision = world.revision();
      world.replace(longStreet(), { incremental: true, queue: true });
      while (world.revision() === revision && world.pump(0)) { /* to the first thing in */ }
      // The pavements and lamps, on the world still on screen: the new one's surfaces go on.
      expect(world.isBuilding()).toBe(true);
      expect(scene.getObjectByName('world:maplibre')).toBe(oldRoot);
      const kept = scene.getObjectsByProperty('name', 'world:street');
      expect(kept).toHaveLength(1);
      expect(kept[0]).not.toBe(street);
      expect(Math.min(...lampXs(world))).toBeGreaterThan(400);
      while (world.revision() === revision + 1 && world.pump(0)) { /* to the world's swap */ }
      expect(scene.getObjectByName('world:maplibre')).not.toBe(oldRoot);
      expect(kept[0].parent).toBe(scene.getObjectByName('world:maplibre'));
      while (world.pump(1_000)) { /* its own street layer */ }
      // That layer, the roads, the buildings on them, then the new world's own.
      expect(world.revision()).toBe(revision + 4);
      expect(scene.getObjectsByProperty('name', 'world:street')).toHaveLength(1);
      expect(Math.min(...lampXs(world))).toBeGreaterThan(400);
    });

    it('shows a load\'s pavements and lamps with its roads, and ends with the street it always built', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = (): WorldData => ({
        ...longStreet(),
        // A street in a town: one in the country has no pavement.
        roads: [{ id: 'town-street', kind: 'residential', width: 9, points: Array.from({ length: 9 }, (_, index) => ({ x: -200 + index * 50, z: 60 })) }],
        buildings: Array.from({ length: 40 }, (_, index) => {
          const x = -200 + Math.floor(index / 2) * 20;
          const z = index % 2 ? 72 : 32;
          return { id: `house-${index}`, kind: 'apartments', height: 15, properties: {}, rings: [closedRing([{ x, z }, { x: x + 18, z }, { x: x + 18, z: z + 16 }, { x, z: z + 16 }])] };
        }),
        parks: [{ id: 'lawn', kind: 'grass', rings: [[{ x: -80, z: 100 }, { x: 80, z: 100 }, { x: 80, z: 160 }, { x: -80, z: 160 }]] }],
      });
      let lampsIn = false;
      world.setLogSink((_category, message) => { lampsIn ||= message.startsWith('pavements and lamps in'); });
      world.replace(data(), { incremental: true, preview: true });
      let guard = 0;
      while (!lampsIn && world.pump(0) && guard < 100_000) guard += 1;
      expect(lampsIn).toBe(true);
      const staged = scene.getObjectByName('world:maplibre')!;
      const paving = staged.getObjectByName('world:pavements');
      expect(paving).toBeDefined();
      expect(world.getStreetLamps().length).toBeGreaterThan(0);
      expect(staged.getObjectByName('world:parks')).toBeUndefined();
      expect(staged.getObjectByName('world:buildings-layer')).toBeUndefined();

      while (world.pump(0) && guard < 100_000) guard += 1;
      // The same paving, now a part of the one street layer.
      const streets = scene.getObjectsByProperty('name', 'world:street');
      expect(streets).toHaveLength(1);
      expect(paving!.parent).toBe(streets[0]);
      const plain = new THREE.Scene();
      const whole = createThreeWorld(plain);
      whole.replace(data());
      const names = (root: THREE.Scene) => root.getObjectByName('world:street')!.children.map(({ name }) => name).sort();
      expect(names(scene)).toEqual(names(plain));
      expect(world.getStreetLamps().map(({ x, z }) => `${x},${z}`).sort()).toEqual(whole.getStreetLamps().map(({ x, z }) => `${x},${z}`).sort());
      expect(world.getProps()).toHaveLength(whole.getProps().length);
    });

    it('takes a load\'s pavements away again when it is given up after them', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldData('open'));
      let lampsIn = false;
      world.setLogSink((_category, message) => { lampsIn ||= message.startsWith('pavements and lamps in'); });
      world.setAnchor(1_300, 0);
      world.replace(longStreet(), { incremental: true, preview: true });
      let guard = 0;
      while (!lampsIn && world.pump(0) && guard < 100_000) guard += 1;
      expect(lampsIn).toBe(true);
      world.replace(worldData('next'), { incremental: true });
      expect(scene.getObjectByName('world:pavements')).toBeUndefined();
      while (world.pump(1_000)) { /* the next one */ }
      expect(world.getStreetLamps()).toHaveLength(0);
      expect(scene.getObjectByName('world:street-lights:poles')).toBeUndefined();
    });

    it('builds the roads round a point ahead of a fast player, by the way they have come', () => {
      const surfacesRound = (speed: number) => {
        const scene = new THREE.Scene();
        const world = createThreeWorld(scene);
        world.setRenderOptions(applyQualityPreset(TEST_RENDER_OPTIONS, 'performance'));
        world.replace(longStreet());
        const lines: string[] = [];
        world.setLogSink((_category, message) => lines.push(message));
        world.setAnchor(200, 0);
        world.setTravelSpeed(speed);
        world.replace(longStreet(), { incremental: true, queue: true });
        while (world.pump(1_000)) { /* to completion */ }
        world.dispose();
        const line = lines.find((message) => message.startsWith('surfaces round'));
        const match = /\((-?\d+), (-?\d+)\)/.exec(line ?? '');
        return match ? { x: Number(match[1]), z: Number(match[2]) } : null;
      };
      // Through town, round the player.
      expect(surfacesRound(10)).toEqual({ x: 200, z: 0 });
      // At 100 m/s, streamLeadMeters' 595 m on along +x, where they came from (0, 0).
      expect(surfacesRound(100)).toEqual({ x: 200 + streamLeadMeters(100), z: 0 });
    });

    it('hands a streamed world\'s buffers up over the frames before it goes in, drawing none of them', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      const oldRoot = scene.getObjectByName('world:maplibre')!;
      const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 5_000);
      camera.position.set(100, 20, 0);
      camera.lookAt(400, 0, 0);
      camera.updateMatrixWorld();
      // What three does on every render before it lists the scene: the world counts them.
      const draw = () => scene.onBeforeRender({} as THREE.WebGLRenderer, scene, camera, null as never, null as never, null as never);
      world.setAnchor(100, 0);
      const revision = world.revision();
      world.replace(longStreet(), { incremental: true, queue: true });
      let stagedFrames = 0;
      let shown = 0;
      while (world.revision() === revision && world.pump(1_000)) {
        const roots = scene.getObjectsByProperty('name', 'world:maplibre');
        if (roots.length === 2) {
          stagedFrames += 1;
          const staged = roots.find((root) => root !== oldRoot)!;
          staged.traverseVisible((object) => {
            if (!(object instanceof THREE.Mesh)) return;
            shown += 1;
            // Listed wherever the camera looks, so uploaded, and drawn not at all.
            expect(object.frustumCulled).toBe(false);
            if (object instanceof THREE.InstancedMesh) expect(object.count).toBe(0);
            else expect(object.geometry.drawRange.count).toBe(0);
          });
          // What is on screen meanwhile is all still drawn, shared geometry and all.
          oldRoot.traverseVisible((object) => {
            if (object instanceof THREE.Mesh) expect(object.geometry.drawRange.count).not.toBe(0);
          });
        }
        draw();
      }
      expect(stagedFrames).toBeGreaterThan(0);
      expect(shown).toBeGreaterThan(0);
      // In, whole: one root, nothing left at an empty draw range.
      const roots = scene.getObjectsByProperty('name', 'world:maplibre');
      expect(roots).toHaveLength(1);
      let culled = 0;
      roots[0].traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        expect(object.geometry.drawRange.count).not.toBe(0);
        if (object.frustumCulled) culled += 1;
      });
      expect(culled).toBeGreaterThan(0);
      world.dispose();
    });

    it('stops waiting to upload a staged world when no frame is drawn', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      world.setAnchor(100, 0);
      const revision = world.revision();
      world.replace(longStreet(), { incremental: true, queue: true });
      let pumps = 0;
      while (world.revision() === revision && world.pump(1_000)) pumps += 1;
      expect(world.revision()).toBeGreaterThan(revision);
      // A few pumps' patience, not one a batch for ever.
      expect(pumps).toBeLessThan(20);
      expect(scene.getObjectsByProperty('name', 'world:maplibre')).toHaveLength(1);
      world.dispose();
    });

    it('queues a streamed snapshot behind the build in flight instead of cancelling it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      world.setAnchor(100, 0);
      world.replace(longStreet(), { incremental: true });
      world.pump(0);
      const inFlight = world.buildDiagnostics();

      const next = longStreet();
      next.roads.push({ id: 'cross-street', kind: 'residential', width: 8, points: [{ x: 200, z: -300 }, { x: 200, z: 300 }] });
      world.replace(next, { incremental: true, queue: true });
      expect(world.buildDiagnostics().generationId).toBe(inFlight.generationId);
      expect(world.buildDiagnostics().replacementCount).toBe(inFlight.replacementCount);
      expect(world.isBuilding()).toBe(true);

      while (world.pump(1_000)) { /* both, one after the other */ }
      const done = world.buildDiagnostics();
      expect(done.replacementCount).toBe(inFlight.replacementCount);
      expect(done.generationId).toBe(inFlight.generationId + 1);
      expect(done.input.roads).toBe(next.roads.length);
      expect(world.isBuilding()).toBe(false);
    });

    it('builds only the newest of the snapshots queued behind a build', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      world.replace(longStreet(), { incremental: true });
      const generation = world.buildDiagnostics().generationId;
      const skipped = longStreet();
      skipped.roads.push({ id: 'skipped', kind: 'residential', width: 8, points: [{ x: 0, z: -200 }, { x: 0, z: 200 }] });
      const newest = longStreet();
      newest.roads.push(
        { id: 'newest-a', kind: 'residential', width: 8, points: [{ x: 50, z: -200 }, { x: 50, z: 200 }] },
        { id: 'newest-b', kind: 'residential', width: 8, points: [{ x: 90, z: -200 }, { x: 90, z: 200 }] },
      );
      world.replace(skipped, { incremental: true, queue: true });
      world.replace(newest, { incremental: true, queue: true });
      while (world.pump(1_000)) { /* to completion */ }
      expect(world.buildDiagnostics().generationId).toBe(generation + 1);
      expect(world.buildDiagnostics().input.roads).toBe(newest.roads.length);
    });

    it('still cancels the build in flight for a load that is not streamed', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      world.replace(longStreet(), { incremental: true });
      world.pump(0);
      const before = world.buildDiagnostics();
      world.replace(longStreet(), { incremental: true });
      expect(world.buildDiagnostics().replacementCount).toBe(before.replacementCount + 1);
      expect(world.buildDiagnostics().generationId).toBe(before.generationId + 1);
    });

    it('builds a queued snapshot with render options changed while it waited', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(longStreet());
      world.replace(longStreet(), { incremental: true });
      const next = longStreet();
      next.roads.push({ id: 'cross-street', kind: 'residential', width: 8, points: [{ x: 200, z: -300 }, { x: 200, z: 300 }] });
      world.replace(next, { incremental: true, queue: true });
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetLights: false }, { incremental: true });
      while (world.pump(1_000)) { /* to completion */ }
      expect(world.buildDiagnostics().input.roads).toBe(next.roads.length);
      expect(world.getStreetLamps()).toHaveLength(0);
    });

    it('draws a bridge\'s railings, and gives them props, once the player comes near it', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = longStreet();
      data.roads.push({ id: 'far-bridge', kind: 'residential', width: 6, structure: 'bridge', layer: 1, points: [{ x: 700, z: 120 }, { x: 760, z: 120 }] });
      world.replace(data);
      const railingGroups = () => (scene.getObjectByName('world:street')?.children ?? []).filter((child) => child.name.startsWith('world:railings:'));
      expect(railingGroups()).toEqual([]);
      expect(world.getProps().some((prop) => prop.kind === 'railing')).toBe(false);
      const colliders = world.getBridgeColliders().length;
      expect(colliders).toBeGreaterThan(0);

      world.setAnchor(390, 0);
      world.updateStreetDetail();
      expect(railingGroups().length).toBeGreaterThan(0);
      expect(world.getProps().some((prop) => prop.kind === 'railing')).toBe(true);
      // The deck's own frames belong to the snapshot, not to the street layer.
      expect(world.getBridgeColliders().length).toBe(colliders);
    });

    it('reports each build to the log sink as it starts and is swapped in, and stops when the sink is taken away', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const lines: string[] = [];
      world.setLogSink((category, message) => lines.push(`${category}: ${message}`));
      world.replace(longStreet());
      expect(lines.some((line) => line.startsWith('build: full rebuild started (new maplibre snapshot, blocking)'))).toBe(true);
      expect(lines.some((line) => /^build: full rebuild swapped in: \d+ ms over \d+ slices/.test(line))).toBe(true);

      world.setAnchor(300, 0);
      world.updateStreetDetail();
      expect(lines.some((line) => line.startsWith('build: street layer started: player 300 m'))).toBe(true);
      expect(lines.some((line) => /^build: street layer swapped in round \(379, 0\): .*lamps/.test(line))).toBe(true);

      world.setRenderBudgetScale(0.5);
      expect(lines.some((line) => line.startsWith('render: render budget 0.50'))).toBe(true);

      world.setLogSink(null);
      const count = lines.length;
      world.replace(longStreet());
      expect(lines).toHaveLength(count);
    });

    it('letters a shop band again once the sign over it is left behind', () => {
      const signBoards = (scene: THREE.Scene) => {
        let count = 0;
        scene.traverse((child) => {
          if (!(child instanceof THREE.InstancedMesh) || !child.name.startsWith('terminalvelocity-facades:')) return;
          const attribute = child.geometry.getAttribute('aOrnament');
          if (!attribute) return;
          for (let index = 0; index < child.count; index += 1) {
            if (attribute.getX(index) & ORNAMENT_BITS.signBoard) count += 1;
          }
        });
        return count;
      };
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene, { ...DEFAULT_WORLD_FEATURES, neonSigns: true });
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facadeDistance: 'far' });
      const data = worldData('maplibre');
      // Inside cell (0, 0) and within the 150m near fade radius from both anchors below.
      data.buildings[0].rings = [[{ x: 34, z: 0 }, { x: 46, z: 0 }, { x: 46, z: 8 }, { x: 34, z: 8 }]];
      data.objects.push({ id: 'shop', kind: 'storefront', point: { x: 40, z: -3 }, properties: { class: 'bar' } });
      world.replace(data);
      expect(signBoards(scene)).toBe(1);

      // Driving west, the street layer leads 225m ahead to (-340, 0), past the sign's 375m
      // reach, while the building at 149m stays inside the 150m near facade radius.
      world.setTravelSpeed(200);
      world.setAnchor(-115, 0);
      world.updateVisibleBuildings();
      world.updateStreetDetail();
      expect(scene.getObjectByName('world:neon-signs:faces')).toBeUndefined();
      // Lettered round a sign that is gone, until the buildings layer catches up.
      expect(signBoards(scene)).toBe(1);
      world.updateVisibleBuildings();
      expect(signBoards(scene)).toBe(0);
    });
  });

  describe('near tier and skyline', () => {
    const block = (id: string, x: number, z = 0, height = 12) => ({
      id, height, properties: { building: 'apartments' },
      rings: [[{ x, z }, { x: x + 12, z }, { x: x + 12, z: z + 10 }, { x, z: z + 10 }]],
    });
    const worldOf = (...buildings: ReturnType<typeof block>[]): WorldData => ({
      source: 'maplibre', labels: [], objects: [], roads: [], water: [], parks: [], buildings,
    });
    const roofOf = (scene: THREE.Scene, id: string) => roofRecordsFor(scene, id)?.mesh;
    const skylineMeshes = (scene: THREE.Scene) =>
      (scene.getObjectByName('world:skyline')?.children ?? []) as THREE.Mesh[];
    /**
     * Whether a visible skyline mesh draws the building with a corner at (x, z): a mesh on
     * the near tier's edge (lodFade.ts) draws nothing inside the fade's band, so one there
     * counts only past the band's inside.
     */
    const skylineCovers = (scene: THREE.Scene, x: number, z: number) => skylineMeshes(scene).some((mesh) => {
      if (!mesh.visible) return false;
      const uniforms = (mesh.material as THREE.ShaderMaterial).uniforms;
      if (uniforms.uLodSide.value > 0 && uniforms.uLodRadius.value >= 0) {
        const centre = uniforms.uLodCenter.value as THREE.Vector2;
        if (Math.hypot(x - centre.x, z - centre.y) < uniforms.uLodRadius.value - uniforms.uLodBand.value) return false;
      }
      const position = mesh.geometry.getAttribute('position');
      for (let index = 0; index < position.count; index += 1) {
        if (Math.abs(position.getX(index) - x) < 1e-3 && Math.abs(position.getZ(index) - z) < 1e-3) return true;
      }
      return false;
    });

    it('draws a nearby building in full and a distant one as skyline, never both and never neither', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      // The PS2 look's near tier reaches 90m to a cell's nearest point, its skyline 320m.
      world.replace(worldOf(block('near', 20), block('far', 370), block('beyond', 1_100)));

      expect(roofOf(scene, 'near')).toBeDefined();
      expect(skylineCovers(scene, 20, 0)).toBe(false);
      expect(roofOf(scene, 'far')).toBeUndefined();
      expect(skylineCovers(scene, 370, 0)).toBe(true);
      expect(roofOf(scene, 'beyond')).toBeUndefined();
      expect(skylineCovers(scene, 1_100, 0)).toBe(false);
    });

    describe('with all in sight drawn in full, as by default', () => {
      const inFull = (...buildings: ReturnType<typeof block>[]) => {
        const scene = new THREE.Scene();
        const world = createThreeWorld(scene);
        world.setRenderOptions({ ...TEST_RENDER_OPTIONS, facadeDistance: 'medium' });
        world.replace(worldOf(...buildings));
        return { scene, world };
      };

      it('has one level of detail out to the haze, with no edge to dissolve at', () => {
        const { scene } = inFull(block('near', 20), block('far', 370));
        expect(roofOf(scene, 'near')).toBeDefined();
        expect(roofOf(scene, 'far')).toBeDefined();
        expect(skylineMeshes(scene)).toHaveLength(0);
        scene.traverse((child) => {
          if (child instanceof THREE.InstancedMesh && child.material instanceof THREE.ShaderMaterial && child.name.startsWith('terminalvelocity-facades:')) {
            expect(child.material.uniforms.uLodRadius.value).toBe(-1);
          }
        });
      });

      it('draws it no plainer when the automatic quality goes down', () => {
        const { scene, world } = inFull(block('near', 20), block('far', 370));
        world.setRenderBudgetScale(0.35);
        world.updateVisibleBuildings();
        expect(roofOf(scene, 'far')).toBeDefined();
      });

      it('lets what comes out of the haze be skyline until the player has come 64 m', () => {
        const { scene, world } = inFull(block('near', 20), block('ahead', 520));
        expect(roofOf(scene, 'ahead')).toBeUndefined();
        const roofs = scene.getObjectByName('world:roofs');

        // Its cell starts at x = 512, and is in sight from 320 m.
        world.setAnchor(50, 0);
        world.updateVisibleBuildings();
        expect(scene.getObjectByName('world:roofs')).toBe(roofs);
        world.setAnchor(63, 0);
        world.updateVisibleBuildings();
        expect(scene.getObjectByName('world:roofs')).toBe(roofs);

        world.setAnchor(195, 0);
        world.updateVisibleBuildings();
        expect(roofOf(scene, 'ahead')).toBeDefined();
        expect(skylineCovers(scene, 520, 0)).toBe(false);
      });

      it('has the skyline of what the player leaves ready as it is let go', () => {
        const { scene, world } = inFull(block('behind', 20), block('near', 400));
        world.setAnchor(560, 0);
        world.updateVisibleBuildings();
        expect(roofOf(scene, 'behind')).toBeUndefined();
        expect(skylineCovers(scene, 20, 0)).toBe(true);
      });
    });

    it('dissolves the near tier into the skyline across a band inside its edge, once the edge has its skyline', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldOf(block('near', 20), block('edge', 150, 100), block('far', 370)));
      const roof = roofOf(scene, 'near') as THREE.Mesh;
      const roofMaterial = roof.material as THREE.Material;
      expect(roofMaterial.customProgramCacheKey()).toContain('lodFade');
      const facades: THREE.ShaderMaterial[] = [];
      scene.traverse((child) => {
        if (child instanceof THREE.InstancedMesh && child.material instanceof THREE.ShaderMaterial && child.name.startsWith('terminalvelocity-facades:')) facades.push(child.material);
      });
      expect(facades.length).toBeGreaterThan(0);
      const lod = facades[0].uniforms;
      // The edge: the near tier's distance round the anchor it was chosen round.
      expect(lod.uLodRadius.value).toBe(56);
      expect((lod.uLodCenter.value as THREE.Vector2).toArray()).toEqual([0, 0]);
      for (const material of facades) expect(material.uniforms.uLodSide.value).toBe(-1);
      // The cell at the origin reaches into the band: its skyline is drawn, fading in, on
      // the same edge; the far one is the skyline's alone.
      const sides = skylineMeshes(scene).filter((mesh) => mesh.visible)
        .map((mesh) => (mesh.material as THREE.ShaderMaterial).uniforms);
      expect(sides.some((uniforms) => uniforms.uLodSide.value === 1 && uniforms.uLodRadius === lod.uLodRadius)).toBe(true);
      expect(sides.some((uniforms) => uniforms.uLodSide.value === 0)).toBe(true);
      // Never both and never neither, pixel for pixel: the near building is inside the band.
      expect(skylineCovers(scene, 20, 0)).toBe(false);
      expect(skylineCovers(scene, 370, 0)).toBe(true);
    });

    it('matches each building\'s own facade window grid in both Matched and Simple skyline modes', () => {
      const gridOf = (distantBuildings: 'matched' | 'simple') => {
        const scene = new THREE.Scene();
        const world = createThreeWorld(scene);
        world.setRenderOptions({ ...TEST_RENDER_OPTIONS, distantBuildings });
        world.replace(worldOf(block('far', 370, 0, 30)));
        const [mesh] = skylineMeshes(scene);
        const grid = mesh.geometry.getAttribute('aSkyGrid');
        const windows = mesh.geometry.getAttribute('aSkyWindow');
        return { columns: grid.getZ(0), rows: grid.getW(0), spacingX: windows.getZ(0), spacingY: windows.getW(0) };
      };
      const record = buildFacadeRecord(block('far', 370, 0, 30))!;
      const wall = record.walls[0];
      const matched = gridOf('matched');
      expect([matched.columns, matched.rows]).toEqual([wall.layout.columns, wall.layout.rows]);
      expect(matched.spacingX).toBeCloseTo(wall.profile.windowSpacingX, 5);
      expect(matched.spacingY).toBeCloseTo(wall.profile.windowSpacingY, 5);
      // Simple uses solveBaseFacadeGrid, keeping the same window grid while skipping
      // spatial context and full ornament solving on distant cells.
      const simple = gridOf('simple');
      expect([simple.columns, simple.rows]).toEqual([matched.columns, matched.rows]);
      expect(simple.spacingX).toBeCloseTo(matched.spacingX, 5);
      expect(simple.spacingY).toBeCloseTo(matched.spacingY, 5);
    });

    it('upgrades an edge skyline cell once full context-aware near facade records are solved', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setRenderOptions(applyQualityPreset(TEST_RENDER_OPTIONS, 'performance'));
      const data = worldOf(block('shop-block', 50, 0, 14));
      data.objects.push({ id: 'poi-shop', kind: 'storefront', point: { x: 56, z: -2 }, properties: { shop: 'bakery' } });
      // First build from far away so cell (0, 0) enters skylineMeshes as a distant Simple cell.
      world.setAnchor(350, 0);
      world.replace(data);
      const before = skylineMeshes(scene).find((mesh) => mesh.name === 'world:skyline:0:0')!;
      expect(before).toBeDefined();
      const beforeDoor = before.geometry.getAttribute('aSkyDoor');
      const hasDoorBefore = Array.from({ length: beforeDoor.count }, (_, i) => beforeDoor.getZ(i)).some((w) => w > 0);
      expect(hasDoorBefore).toBe(false);

      // Approach so cell (0, 0) becomes a near edge cell: buildBuildingsInto solves the
      // context-aware facade (door + mapped storefront) and ensureSkylineFor upgrades the cell.
      world.setAnchor(0, 0);
      world.updateVisibleBuildings();
      const after = skylineMeshes(scene).find((mesh) => mesh.name === 'world:skyline:0:0')!;
      expect(after).toBeDefined();
      expect(after).not.toBe(before);
      const afterDoor = after.geometry.getAttribute('aSkyDoor');
      const afterExtra = after.geometry.getAttribute('aSkyExtra');
      expect(Array.from({ length: afterDoor.count }, (_, i) => afterDoor.getZ(i)).some((w) => w > 0)).toBe(true);
      expect(Array.from({ length: afterExtra.count }, (_, i) => afterExtra.getW(i)).some((code) => code > 0)).toBe(true);
    });

    it('skips full facade emission for outer-cell overhang buildings beyond nearLodRadius + 2', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      // Performance nearBuildingDistance is 70m, while cell (0, 0) reaches (128, 128).
      world.setRenderOptions(applyQualityPreset(TEST_RENDER_OPTIONS, 'performance'));
      world.replace(worldOf(block('inner', 15, 0, 12), block('overhang', 110, 110, 12)));

      const facadeIds = new Set<string>();
      scene.traverse((child) => {
        if (!(child instanceof THREE.InstancedMesh) || !child.name.startsWith('terminalvelocity-facades:residential')) return;
        const records = child.userData[INSPECTION_USER_DATA_KEY] as Array<{ id: string }>;
        for (const record of records.slice(0, child.count)) facadeIds.add(record.id);
      });
      expect(facadeIds.has('inner')).toBe(true);
      expect(facadeIds.has('overhang')).toBe(false);
    });

    it('clamps nearLodRadius to the first omitted cell when MAX_VISIBLE_BUILDINGS truncates the near tier', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setRenderOptions({ ...applyQualityPreset(TEST_RENDER_OPTIONS, 'high'), retro: false });
      // Cell (0, 0) holds 2,000 buildings; cell (1, 0) (starting at x = 128) holds 1,200,
      // exceeding MAX_VISIBLE_BUILDINGS (3,000) while well inside High's 380m near distance.
      const buildings = [];
      for (let i = 0; i < 2_000; i += 1) {
        buildings.push(block(`c0-${i}`, 2 + (i % 40) * 2.8, 2 + Math.floor(i / 40) * 2.3, 10));
      }
      for (let i = 0; i < 1_200; i += 1) {
        buildings.push(block(`c1-${i}`, 130 + (i % 40) * 2.8, 2 + Math.floor(i / 40) * 3.8, 10));
      }
      world.replace(worldOf(...buildings));

      let lodRadius = Infinity;
      scene.traverse((child) => {
        if (child instanceof THREE.InstancedMesh && child.material instanceof THREE.ShaderMaterial && child.name.startsWith('terminalvelocity-facades:')) {
          lodRadius = child.material.uniforms.uLodRadius.value;
        }
      });
      expect(lodRadius).toBeGreaterThan(0);
      expect(lodRadius).toBeLessThanOrEqual(128);
      // 3,200 houses is what it takes to pass the cap: 4 s on a quiet machine, past the usual
      // 5 s limit on GitHub's.
    }, 30_000);

    it('has every skyline cell take shadows at any quality, so no wall darkens as it gets its facade', () => {
      const runWith = (options: typeof TEST_RENDER_OPTIONS) => {
        const scene = new THREE.Scene();
        const world = createThreeWorld(scene);
        world.setRenderOptions(options);
        world.replace(worldOf(block('near', 20, 0), block('edge', 120, 40), block('far', 300, 0)));
        const edge = skylineMeshes(scene).find((mesh) => mesh.name === 'world:skyline:0:0')!;
        const far = skylineMeshes(scene).find((mesh) => mesh.name === 'world:skyline:2:0')!;
        return {
          edgeReceive: edge.receiveShadow,
          edgeUniform: (edge.material as THREE.ShaderMaterial).uniforms.uReceiveShadow.value,
          farReceive: far.receiveShadow,
          farUniform: (far.material as THREE.ShaderMaterial).uniforms.uReceiveShadow.value,
        };
      };

      const balanced = runWith({ ...applyQualityPreset(TEST_RENDER_OPTIONS, 'balanced'), retro: false });
      const taking = { edgeReceive: true, edgeUniform: 1, farReceive: true, farUniform: 1 };
      expect(balanced).toEqual(taking);
      const performance = applyQualityPreset(TEST_RENDER_OPTIONS, 'performance');
      expect(runWith({ ...performance, shadows: 'baked' })).toEqual(taking);
      expect(runWith({ ...performance, shadows: 'off' })).toMatchObject({ edgeUniform: 0, farUniform: 0 });
    });

    const shadowVolumes = (scene: THREE.Scene) =>
      (scene.getObjectByName('world:building-shadows')?.children ?? []) as THREE.Mesh[];

    it('keeps each building\'s one shadow as the walls it is drawn with are swapped', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, shadows: 'baked' });
      world.replace(worldOf(block('here', 20), block('ahead', 280)));
      const before = [...shadowVolumes(scene)];
      // The one ahead casts from past the near tier, before it has a facade.
      expect(before.map(({ name }) => name).sort()).toEqual(['world:building-shadow:0:0', 'world:building-shadow:2:0']);
      const facades = () => {
        const ids = new Set<string>();
        scene.traverse((child) => {
          if (!child.name.startsWith('terminalvelocity-facades:residential')) return;
          for (const record of child.userData[INSPECTION_USER_DATA_KEY] as Array<{ id: string }>) ids.add(record.id);
        });
        return [...ids];
      };
      expect(facades()).toEqual(['here']);

      world.setAnchor(280, 0);
      world.updateVisibleBuildings();
      expect(facades()).toEqual(['ahead']);
      expect(shadowVolumes(scene)).toEqual(before);

      // And as the automatic quality pulls the near tier in.
      world.setRenderBudgetScale(0.5);
      world.updateVisibleBuildings();
      expect(shadowVolumes(scene)).toEqual(before);

      world.setRenderOptions({ ...applyQualityPreset(TEST_RENDER_OPTIONS, 'balanced'), shadows: 'off' });
      expect(shadowVolumes(scene)).toEqual([]);
    });

    it('casts no shadow from the skyline and lights its windows by the hour', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldOf(block('far', 370)));
      const [mesh] = skylineMeshes(scene);
      expect(mesh.castShadow).toBe(false);
      // Lit as the facades are, from the same hour (applySceneLighting).
      const material = mesh.material as THREE.ShaderMaterial;
      world.setSceneLighting(sceneLighting(13));
      expect(material.uniforms.uNightFactor.value).toBe(0);
      world.setSceneLighting(sceneLighting(1));
      expect(material.uniforms.uNightFactor.value).toBeGreaterThan(0.9);
    });

    it('does not rebuild the buildings layer when the near set has not changed', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setAnchor(6, 4);
      world.replace(worldData('maplibre'));
      const roofsAfterFirst = scene.getObjectByName('world:roofs');
      expect(roofsAfterFirst).toBeDefined();

      // A walk across the block, not across a cell's worth of town.
      world.setAnchor(30, 20);
      world.updateVisibleBuildings();
      expect(scene.getObjectByName('world:roofs')).toBe(roofsAfterFirst);
    });

    it('holds a cell in the near tier until the player is well past its edge', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      // The block's cell starts at x = 256: 56m from x = 200, the near reach.
      world.setAnchor(205, 5);
      world.replace(worldOf(block('edge', 300)));
      expect(roofOf(scene, 'edge')).toBeDefined();

      // Past 56m but inside the 14m release margin (70m): stays in the near tier.
      world.setAnchor(192, 5);
      world.updateVisibleBuildings();
      expect(roofOf(scene, 'edge')).toBeDefined();

      // Past the release margin: handed back to the skyline.
      world.setAnchor(80, 5);
      world.updateVisibleBuildings();
      expect(roofOf(scene, 'edge')).toBeUndefined();
      expect(skylineCovers(scene, 300, 0)).toBe(true);

      // Back inside the margin, but not inside the reach: it stays skyline.
      world.setAnchor(145, 5);
      world.updateVisibleBuildings();
      expect(roofOf(scene, 'edge')).toBeUndefined();
    });

    it('keeps a cell\'s skyline on screen until the near tier that replaces it is committed', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldOf(block('far', 370));
      for (let index = 0; index < 120; index += 1) data.buildings.push(block(`row-${index}`, 560 + (index % 10) * 6, 20 + Math.floor(index / 10) * 9, 9));
      world.replace(data);
      expect(skylineCovers(scene, 370, 0)).toBe(true);

      world.setAnchor(370, 0);
      world.updateVisibleBuildings({ incremental: true });
      expect(world.pump(0)).toBe(true);
      expect(skylineCovers(scene, 370, 0)).toBe(true);
      expect(roofOf(scene, 'far')).toBeUndefined();
      while (world.pump(1)) { /* until the layer is committed */ }
      expect(roofOf(scene, 'far')).toBeDefined();
      expect(skylineCovers(scene, 370, 0)).toBe(false);
    });

    it('draws the cells a streamed snapshot brings in before its world build commits, not just its colliders', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      // A world already on screen, so the next snapshot arrives under it.
      world.replace(worldOf());

      world.replace(worldOf(block('incoming', 20)), { incremental: true });
      // The cover pass is the first thing the new job does; the surfaces and the buildings
      // layer are still ahead of it, so the colliders are live with no facade behind them.
      let pumped = 0;
      while (!skylineCovers(scene, 20, 0) && pumped < 20) {
        expect(world.pump(0)).toBe(true);
        pumped += 1;
      }
      expect(skylineCovers(scene, 20, 0)).toBe(true);
      expect(roofOf(scene, 'incoming')).toBeUndefined();

      while (world.pump(0)) { /* until the layer is committed */ }
      expect(roofOf(scene, 'incoming')).toBeDefined();
      expect(skylineCovers(scene, 20, 0)).toBe(false);
    });

    it('keeps a built skyline cell across a snapshot with the same buildings in it, and redoes it where they changed', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldOf(block('a', 200), block('b', 370)));
      const before = new Map(skylineMeshes(scene).map((mesh) => [mesh.name, mesh]));

      world.replace(worldOf(block('a', 200), block('c', 370, 30)));
      const after = new Map(skylineMeshes(scene).map((mesh) => [mesh.name, mesh]));
      const cellOf = (x: number) => `world:skyline:${Math.floor(x / 128)}:0`;
      expect(after.get(cellOf(200))).toBe(before.get(cellOf(200)));
      expect(after.get(cellOf(370))).toBeDefined();
      expect(after.get(cellOf(370))).not.toBe(before.get(cellOf(370)));
      expect(skylineCovers(scene, 370, 30)).toBe(true);
    });

    it('builds the skyline in what is left of the frame once the world itself is built', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldOf(block('near', 20), block('far', 370), block('farther', -370)), { incremental: true });
      // A spent budget: the pump that finishes the world builds one cell and no more.
      while (world.pump(0)) { /* the world first */ }
      expect(world.skylinePending()).toBeGreaterThan(0);
      while (world.skylinePending()) world.pump(0);
      expect(skylineCovers(scene, 370, 0)).toBe(true);
      expect(skylineCovers(scene, -370, 0)).toBe(true);
    });

    it('renders missing skyline cells for a newly entered queued snapshot before surfaces finish', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      // Initial world at origin with roads so a streamed rebuild takes many slices.
      const initial = worldOf(block('start', 20));
      for (let index = 0; index < 40; index += 1) {
        initial.roads.push({ id: `r-${index}`, kind: 'residential', width: 8, points: [{ x: -200, z: index * 12 }, { x: 200, z: index * 12 }] });
      }
      world.replace(initial);

      // Start an incremental rebuild so the scheduler is busy, then enter a new area
      // 1,200m east and queue the new snapshot (just like streaming in terminalVelocityRuntime).
      world.replace(initial, { incremental: true, queue: true });
      expect(world.isBuilding()).toBe(true);

      world.setAnchor(1_200, 0);
      const nextArea = worldOf(block('arrived', 1_240));
      world.replace(nextArea, { incremental: true, queue: true });

      // One pump builds the missing skyline cell inside collider reach immediately while
      // the full rebuild is still busy — buildings never wait for surfaces to finish.
      expect(world.pump(0)).toBe(true);
      expect(skylineCovers(scene, 1_240, 0)).toBe(true);
    });

    it('holds a far block back until the roads coming with it are in', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const road = (id: string, x: number) => ({ id, kind: 'residential', width: 8, points: [{ x, z: 0 }, { x: x + 100, z: 0 }] });
      const initial = worldOf(block('start', 20));
      initial.roads.push(road('here', 0));
      world.replace(initial);

      // Its roads reach 1200 m from the origin: the far block stands past them.
      world.setAnchor(1_000, 0);
      const next = worldOf(block('start', 20), block('close', 1_040), block('far', 1_370));
      next.roads.push(road('here', 0), road('there', 1_500));
      const revision = world.revision();
      world.replace(next, { incremental: true, queue: true });
      while (world.revision() === revision) {
        world.pump(1);
        if (world.revision() === revision) expect(skylineCovers(scene, 1_370, 0)).toBe(false);
      }
      while (world.pump(1_000) || world.skylinePending()) { /* the buildings, then the rest */ }
      expect(skylineCovers(scene, 1_370, 0)).toBe(true);
    });

    it('shows a teleport\'s roads before any of its buildings, the nearest included', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldOf(block('start', 20)));
      world.setAnchor(3_000, 0);
      const there = worldOf(block('near', 3_040), block('far', 3_310));
      there.roads.push({ id: 'there', kind: 'residential', width: 8, points: [{ x: 2_900, z: 30 }, { x: 3_500, z: 30 }] });
      let roadsIn = false;
      world.setLogSink((_category, message) => { roadsIn ||= message.startsWith('roads in'); });
      world.replace(there, { incremental: true, preview: true });
      let guard = 0;
      while (!roadsIn && guard < 100_000) {
        world.pump(0);
        guard += 1;
        if (!roadsIn) expect(skylineCovers(scene, 3_040, 0) || skylineCovers(scene, 3_310, 0)).toBe(false);
      }
      expect(roadsIn).toBe(true);
      while (world.pump(1_000) || world.skylinePending()) { /* the rest */ }
      expect(skylineCovers(scene, 3_310, 0)).toBe(true);
    });

    it('renders missing skyline cells in a newly entered area while a street layer is building', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldOf(block('start', 20), block('ahead', 1_100));
      data.roads.push({ id: 'long', kind: 'residential', width: 9, points: [{ x: -400, z: 40 }, { x: 1_400, z: 40 }] });
      world.replace(data);
      // 'ahead' is past skylineDistance (850m) from origin, so it has no skyline mesh yet.
      expect(skylineCovers(scene, 1_100, 0)).toBe(false);

      // Move into the new area and start an incremental street rebuild.
      world.setAnchor(1_050, 0);
      world.updateStreetDetail({ incremental: true });
      expect(world.isBuilding()).toBe(true);

      // Even on a single pump while the street job is still busy, the missing skyline cell
      // around the player builds immediately instead of starving behind the street job.
      expect(world.pump(0)).toBe(true);
      expect(skylineCovers(scene, 1_100, 0)).toBe(true);
    });

    it('lets an overlapping in-flight near-tier buildings rebuild finish instead of cancelling on every cell edge', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldOf(block('c0', 20), block('c1', 150), block('c2', 280), block('c3', 340));
      for (let index = 0; index < 80; index += 1) {
        data.buildings.push(block(`b-${index}`, 130 + (index % 10) * 10, 20 + Math.floor(index / 10) * 12, 10));
      }
      world.replace(data);

      world.setAnchor(150, 0);
      world.updateVisibleBuildings({ incremental: true });
      const before = world.buildDiagnostics();
      expect(world.pump(0)).toBe(true);

      // Cross into the next cell (overlapping with the in-flight cells): must not cancel.
      world.setAnchor(260, 0);
      world.updateVisibleBuildings({ incremental: true });
      const after = world.buildDiagnostics();
      expect(after.generationId).toBe(before.generationId);
      expect(after.replacementCount).toBe(before.replacementCount);
    });

    it('shares roof materials and merges meshes across buildings of the same style, keeping materials across visibility rebuilds', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const a = { ...block('a', 10, 0, 12), properties: { building: 'apartments', 'roof:material': 'metal', 'roof:shape': 'flat' } };
      const b = { ...block('b', 30, 0, 12), properties: { building: 'apartments', 'roof:material': 'metal', 'roof:shape': 'flat' } };
      world.replace(worldOf(a, b, block('far', 400, 0, 12)));
      const roofA = roofOf(scene, 'a') as THREE.Mesh;
      const roofB = roofOf(scene, 'b') as THREE.Mesh;
      expect(roofA).toBe(roofB);
      expect(roofA.material).toBe(roofB.material);

      // Move to trigger a buildings-layer rebuild, then back: the shared material is reused.
      world.setAnchor(400, 0);
      world.updateVisibleBuildings();
      world.setAnchor(0, 0);
      world.updateVisibleBuildings();
      expect((roofOf(scene, 'a') as THREE.Mesh).material).toBe(roofA.material);
    });

    it('draws no skyline when both the box style and facades are off', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.replace(worldOf(block('far', 370)));
      expect(skylineMeshes(scene)).toHaveLength(1);
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, buildings: false, facades: false });
      expect(skylineMeshes(scene)).toHaveLength(0);
    });

    it('leaves water/roads/parks alone when the near tier is re-evaluated', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      const data = worldData('maplibre');
      data.roads.push({ id: 'road', kind: 'residential', width: 8, points: [{ x: 6, z: 4 }, { x: 16, z: 4 }] });
      data.water.push({ id: 'water', kind: 'water', rings: [[{ x: 6, z: 4 }, { x: 10, z: 4 }, { x: 10, z: 8 }]] });
      data.parks.push({ id: 'park', kind: 'park', rings: [[{ x: 12, z: 4 }, { x: 16, z: 4 }, { x: 16, z: 8 }]] });
      world.setAnchor(6, 4);
      world.replace(data);
      const roads = scene.getObjectByName('world:roads');

      world.setAnchor(6, -600);
      world.updateVisibleBuildings();

      expect(scene.getObjectByName('world:roads')).toBe(roads);
      expect(scene.getObjectByName('world:water')?.children.length).toBeGreaterThanOrEqual(2);
      expect(scene.getObjectByName('world:parks')?.children.length).toBe(1);
    });
  });

  describe('setRenderBudgetScale', () => {
    // Without the PS2 look the near tier at Near reaches 75m at full budget and 56m at the
    // budget's floor of three quarters (release margin 14m -> 70m). The block's cell starts at
    // x = 256: 73m from anchor x = 183.
    const edgeWorld = (): WorldData => ({
      source: 'maplibre', labels: [], objects: [], roads: [], water: [], parks: [],
      buildings: [{
        id: 'near-edge', height: 12, properties: {},
        rings: [[{ x: 300, z: 0 }, { x: 310, z: 0 }, { x: 310, z: 8 }, { x: 300, z: 8 }]],
      }],
    });

    it('pulls the near tier inward under a reduced budget, and the skyline takes over', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setAnchor(183, 0);
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, retro: false });
      world.replace(edgeWorld());
      expect(roofRecordsFor(scene, 'near-edge')).toBeDefined();

      world.setRenderBudgetScale(0.5);
      world.updateVisibleBuildings();
      expect(roofRecordsFor(scene, 'near-edge')).toBeUndefined();
      expect(scene.getObjectByName('world:skyline')?.children.some((child) => child.visible)).toBe(true);
    });

    it('restores the full near tier when the scale returns to 1', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setAnchor(183, 0);
      world.setRenderOptions({ ...TEST_RENDER_OPTIONS, retro: false });
      world.replace(edgeWorld());
      world.setRenderBudgetScale(0.5);
      world.updateVisibleBuildings();
      expect(roofRecordsFor(scene, 'near-edge')).toBeUndefined();

      world.setRenderBudgetScale(1);
      world.updateVisibleBuildings();
      expect(roofRecordsFor(scene, 'near-edge')).toBeDefined();
    });

    it('never rebuilds the world on the spot: the change waits for the next sliced check', () => {
      const scene = new THREE.Scene();
      const world = createThreeWorld(scene);
      world.setAnchor(100, 0);
      world.replace(edgeWorld());
      const root = scene.getObjectByName('world:maplibre');
      const layer = scene.getObjectByName('world:buildings-layer');

      world.setRenderBudgetScale(0.5);
      expect(world.isBuilding()).toBe(false);
      expect(scene.getObjectByName('world:maplibre')).toBe(root);
      expect(scene.getObjectByName('world:buildings-layer')).toBe(layer);

      world.updateVisibleBuildings({ incremental: true });
      expect(world.isBuilding()).toBe(true);
      while (world.pump(1)) { /* sliced */ }
      expect(scene.getObjectByName('world:maplibre')).toBe(root);
      expect(scene.getObjectByName('world:buildings-layer')).not.toBe(layer);
    });
  });
});

describe('ways side by side', () => {
  /** Where each railing section stands, as (x, z): its prop's foot. */
  const railingPosts = (world: ReturnType<typeof createThreeWorld>): Array<{ x: number; z: number }> => world.getProps()
    .filter((prop) => prop.kind === 'railing')
    .map((prop) => ({ x: prop.position.x, z: prop.position.z }));

  it('builds one bridge out of two carriageways: one deck between them, railings only outside', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    // Two 12m carriageways one way each, their kerbs 3m apart over the water.
    data.roads.push(
      { id: 'east', kind: 'trunk', width: 12, structure: 'bridge', layer: 1, oneway: 1, points: [{ x: -60, z: 0 }, { x: 60, z: 0 }] },
      { id: 'west', kind: 'trunk', width: 12, structure: 'bridge', layer: 1, oneway: 1, points: [{ x: 60, z: 15 }, { x: -60, z: 15 }] },
    );
    world.replace(data);

    const posts = railingPosts(world);
    // Both outer parapets stand, along their whole length...
    expect(posts.filter((post) => post.z < -5).length).toBeGreaterThan(30);
    expect(posts.filter((post) => post.z > 20).length).toBeGreaterThan(30);
    // ...and none down the middle of the bridge.
    expect(posts.filter((post) => post.z > 4 && post.z < 11 && Math.abs(post.x) < 50)).toEqual([]);

    // The gap between the decks is deck to drive and walk on, at the decks' own height.
    const profiles = world.getRoadElevationProfiles();
    const deck = roadElevationAtPoint(0, 0, profiles)!;
    const gap = roadElevationAtPoint(0, 7.5, profiles);
    expect(gap).not.toBeNull();
    expect(gap!).toBeCloseTo(deck, 1);
    // One sheet, drawn as one: the surface between the carriageways is the decks' own mesh.
    expect(profiles.get('east')!.sheeted).toBe(true);
    expect(profiles.get('west')!.sheeted).toBe(true);
    const decks = (scene.getObjectByName('world:roads')!.children as THREE.Mesh[])
      .filter((mesh) => (mesh.material as THREE.ShaderMaterial).depthWrite);
    expect(decks.some((mesh) => coversPoint(mesh.geometry, 0, 7.5))).toBe(true);
  });

  it('stands a railing between a road and the railway level with it on one bridge', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.roads.push({ id: 'road', kind: 'residential', width: 8, structure: 'bridge', layer: 1, points: [{ x: -60, z: 0 }, { x: 60, z: 0 }] });
    // The track's bed laps half a metre in under the road's edge, as the map has them.
    const z = 3.5 + railCorridorWidth('subway') / 2;
    data.railways = [{ id: 'track', kind: 'subway', structure: 'bridge', layer: 1, points: [{ x: -60, z }, { x: 60, z }] }];
    world.replace(data);
    const profiles = world.getRoadElevationProfiles();
    expect(Math.abs(roadElevationAtPoint(0, z, profiles)! - roadElevationAtPoint(0, 0, profiles)!)).toBeLessThan(0.3);
    const posts = railingPosts(world);
    expect(posts.filter((post) => post.z < -3).length).toBeGreaterThan(30);
    expect(posts.filter((post) => post.z > 3 && post.z < 4).length).toBeGreaterThan(30);
  });

  it('draws a path beside a street as a surface of its own, and keeps lamps off the carriageway', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.roads.push(
      { id: 'street', kind: 'residential', width: 9, points: [{ x: -150, z: 0 }, { x: 150, z: 0 }] },
      { id: 'pavement', kind: 'footway', width: 2, points: [{ x: -150, z: 7.5 }, { x: 150, z: 7.5 }] },
    );
    world.replace(data);
    const meshes = scene.getObjectByName('world:roads')!.children as THREE.Mesh[];
    const paths = meshes.filter((mesh) => mesh.name === 'world:road-surface:paths');
    const carriageway = meshes.filter((mesh) => mesh.name === 'world:road-surface:carriageway');
    for (const x of [-100, 0, 100]) {
      expect(paths.some((mesh) => coversPoint(mesh.geometry, x + 1, 7.5))).toBe(true);
      expect(carriageway.some((mesh) => coversPoint(mesh.geometry, x + 1, 1))).toBe(true);
      // Gravel is not asphalt: the two are not joined into one surface.
      expect(carriageway.some((mesh) => coversPoint(mesh.geometry, x + 1, 7.5))).toBe(false);
    }
    // Under the carriageway in the draw order, as a path a street crosses is.
    expect(paths[0].renderOrder).toBeLessThan(carriageway[0].renderOrder);
    for (const lamp of world.getProps().filter((prop) => prop.kind === 'street-light')) {
      expect(Math.abs(lamp.position.z)).toBeGreaterThan(4.5);
    }
  });
});

describe('OSM2World world richness', () => {
  it('renders elevated minHeight building parts with walls starting at minHeight, an underside soffit cap, and no plinth', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [{
      id: 'skybridge',
      height: 18,
      minHeight: 7,
      properties: { building: 'bridge' },
      rings: [[{ x: 0, z: 0 }, { x: 14, z: 0 }, { x: 14, z: 6 }, { x: 0, z: 6 }]],
    }];
    world.replace(data);

    const fallback = scene.getObjectByName('world:buildings:fallback') as THREE.Mesh;
    expect(fallback).toBeDefined();
    fallback.geometry.computeBoundingBox();
    expect(fallback.geometry.boundingBox!.min.y).toBeCloseTo(7, 4);
    expect(fallback.geometry.boundingBox!.max.y).toBeCloseTo(18 + resolveRoofStyle(data.buildings[0]).capLift, 4);

    // Downward-facing underside soffit normal exists at y = minHeight.
    const normals = fallback.geometry.getAttribute('normal');
    let hasUnderside = false;
    for (let index = 0; index < normals.count; index += 1) {
      if (normals.getY(index) < -0.9) {
        hasUnderside = true;
        break;
      }
    }
    expect(hasUnderside).toBe(true);
    expect(doorstepMesh(scene)).toBeUndefined();
  });

  it('renders linear waterways in world:water sharing the water material', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.water = [{
      id: 'pond',
      kind: 'water',
      rings: [[{ x: -40, z: -40 }, { x: -20, z: -40 }, { x: -20, z: -20 }, { x: -40, z: -20 }]],
    }];
    data.waterways = [{
      id: 'canal-1',
      kind: 'canal',
      width: 10,
      points: [{ x: -30, z: 10 }, { x: 30, z: 10 }],
    }];
    world.replace(data);

    const waterwayMesh = scene.getObjectByName('world:waterways') as THREE.Mesh;
    expect(waterwayMesh).toBeInstanceOf(THREE.Mesh);
    const pondMesh = scene.getObjectByName('world:water-surface:pond') as THREE.Mesh;
    expect(waterwayMesh.material).toBe(pondMesh.material);
  });

  it('renders cobblestone streets as their own cobbled road surface layer', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.roads = [
      { id: 'old-town', kind: 'residential', surface: 'cobblestone', width: 7, points: [{ x: -40, z: 0 }, { x: 40, z: 0 }] },
      { id: 'asphalt', kind: 'residential', width: 7, points: [{ x: -40, z: 25 }, { x: 40, z: 25 }] },
    ];
    world.replace(data);

    const roads = (scene.getObjectByName('world:roads')?.children ?? []) as THREE.Mesh[];
    const cobble = roads.filter((mesh) => mesh.name === 'world:road-surface:cobble');
    const carriageway = roads.filter((mesh) => mesh.name === 'world:road-surface:carriageway');
    expect(cobble.length).toBeGreaterThan(0);
    expect(carriageway.length).toBeGreaterThan(0);
    expect(cobble.some((mesh) => coversPoint(mesh.geometry, 1, 1))).toBe(true);
    expect(carriageway.some((mesh) => coversPoint(mesh.geometry, 1, 26))).toBe(true);
  });

  it('draws sports pitch court markings and instanced goals/props', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.parks = [{
      id: 'soccer-field',
      kind: 'pitch',
      rings: [[{ x: -45, z: -30 }, { x: 45, z: -30 }, { x: 45, z: 30 }, { x: -45, z: 30 }]],
    }];
    world.replace(data);

    const lines = scene.getObjectByName('world:pitch-markings:lines') as THREE.Mesh;
    expect(lines).toBeInstanceOf(THREE.Mesh);
    // Blended like the roads, so it is the order that keeps a road over a pitch clear of them.
    expect((lines.material as THREE.Material).transparent).toBe(true);
    expect(lines.renderOrder).toBeLessThan(roadMeshRenderOrder('path', false));
    const pitchProps = scene.getObjectByName('world:pitch-props');
    expect(pitchProps).toBeDefined();
    expect(scene.getObjectByName('world:pitch-props:goals')).toBeInstanceOf(THREE.InstancedMesh);
    expect(world.getProps().filter((prop) => prop.kind === 'goal')).toHaveLength(2);
  });

  it('fences a park near the player with breakable sections, and nothing with street furniture off', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.roads = [{ id: 'way-in', kind: 'path', width: 2, points: [{ x: 0, z: -60 }, { x: 0, z: 60 }] }];
    data.parks = [{
      id: 'park', kind: 'grass', cover: 'park',
      rings: [[{ x: -30, z: -20 }, { x: 30, z: -20 }, { x: 30, z: 20 }, { x: -30, z: 20 }, { x: -30, z: -20 }]],
    }];
    world.replace(data);

    const mesh = scene.getObjectByName('world:park-fences:sections') as THREE.InstancedMesh;
    expect(mesh).toBeInstanceOf(THREE.InstancedMesh);
    const matrix = new THREE.Matrix4();
    for (let index = 0; index < mesh.count; index += 1) {
      mesh.getMatrixAt(index, matrix);
      expect(Math.abs(matrix.elements[12])).toBeGreaterThan(1.5);
    }
    expect(world.getProps().filter((prop) => prop.kind === 'park-fence')).toHaveLength(mesh.count);

    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, streetFurniture: false });
    expect(scene.getObjectByName('world:park-fences:sections')).toBeUndefined();
  });

  it('renders instanced rooftop details when secondaryDetails is on and omits them when off', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [
      {
        id: 'office-block',
        height: 18,
        properties: { building: 'commercial', 'roof:shape': 'flat' },
        rings: [[{ x: 0, z: 0 }, { x: 24, z: 0 }, { x: 24, z: 18 }, { x: 0, z: 18 }]],
      },
      {
        id: 'parish-church',
        height: 16,
        properties: { building: 'church' },
        rings: [[{ x: 35, z: 0 }, { x: 50, z: 0 }, { x: 50, z: 14 }, { x: 35, z: 14 }]],
      },
    ];
    world.replace(data);

    const rooftopGroup = scene.getObjectByName('world:rooftop');
    expect(rooftopGroup).toBeDefined();
    expect(scene.getObjectByName('world:rooftop:finials')).toBeInstanceOf(THREE.InstancedMesh);

    world.setRenderOptions(applyQualityPreset(TEST_RENDER_OPTIONS, 'performance'));
    expect(scene.getObjectByName('world:rooftop')).toBeUndefined();
  });

  it('renders outdoor OSM POI props and parked cars on mapped parking lots', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [];
    data.parks = [{
      id: 'lot-1',
      kind: 'parking',
      rings: [[{ x: -30, z: -20 }, { x: 30, z: -20 }, { x: 30, z: 20 }, { x: -30, z: 20 }]],
    }];
    data.objects = [
      { id: 'bol-1', kind: 'bollard', point: { x: 40, z: 0 }, properties: {} },
      { id: 'rec-1', kind: 'recycling', point: { x: 45, z: 0 }, properties: {} },
      { id: 'mon-1', kind: 'monument', point: { x: 52, z: 0 }, properties: {} },
    ];
    world.replace(data);

    expect(scene.getObjectByName('world:objects:bollard')).toBeInstanceOf(THREE.InstancedMesh);
    expect(scene.getObjectByName('world:objects:recycling')).toBeInstanceOf(THREE.InstancedMesh);
    expect(scene.getObjectByName('world:objects:monument')).toBeInstanceOf(THREE.InstancedMesh);
    const parkedBodies = scene.getObjectByName('world:parked-cars:body') as THREE.InstancedMesh;
    expect(parkedBodies).toBeInstanceOf(THREE.InstancedMesh);
    expect(parkedBodies.count).toBeGreaterThan(0);
    expect(world.getProps().some((prop) => prop.id.startsWith('parked-car:'))).toBe(true);
  });

  it('keeps functional doorsteps and walkable treads active on the performance preset', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.setRenderOptions(applyQualityPreset(TEST_RENDER_OPTIONS, 'performance'));
    const data = worldData('maplibre');
    world.replace(data);

    expect(doorstepMesh(scene)).toBeInstanceOf(THREE.InstancedMesh);
    // Walk across the perimeter of the 12x8 building to confirm doorstepSurfaceAt finds the tread.
    let foundTread: number | null = null;
    for (let x = -2; x <= 14 && foundTread === null; x += 0.5) {
      for (let z = -2; z <= 10 && foundTread === null; z += 0.5) {
        const y = world.doorstepSurfaceAt(x, z, 0);
        if (y !== null && y > 0.1) foundTread = y;
      }
    }
    expect(foundTread).not.toBeNull();
  });

  it('does not let an unreachable tall stoop shadow a reachable lower pavement in doorstepSurfaceAt', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    // Steep southward drop: centroid at z=4 is at y=4, south wall at z=0 is at y=2 (stoop top ~4.0),
    // while street runs just south at z=-6 with sidewalk at y~2.0.
    const columns = 21;
    const rows = 21;
    const heights = new Float32Array(columns * rows);
    for (let r = 0; r < rows; r += 1) {
      const z = -80 + r * 8;
      for (let c = 0; c < columns; c += 1) heights[r * columns + c] = Math.max(0, 2 + z * 0.5);
    }
    data.elevation = { minX: -80, minZ: -80, cellSize: 8, columns, rows, heights };
    data.roads = [{ id: 'south-st', kind: 'residential', width: 8, points: [{ x: -40, z: -7 }, { x: 60, z: -7 }] }];
    world.setRenderOptions({ ...TEST_RENDER_OPTIONS, terrain: { ...TEST_RENDER_OPTIONS.terrain, elevation: 1 } });
    world.replace(data);

    // At the top landing of the south stoop, asking from feetY = 0 (far below the landing)
    // must NOT shadow a reachable surface if one exists, and asking from feetY = landing - 0.2
    // must return the landing height.
    let landingX = 6;
    let landingZ = -0.3;
    let landingY: number | null = null;
    for (let x = 2; x <= 10 && landingY === null; x += 0.5) {
      for (let z = -0.2; z >= -2.5 && landingY === null; z -= 0.2) {
        const y = world.doorstepSurfaceAt(x, z, 3.8);
        if (y !== null && y > 3.5) {
          landingX = x;
          landingZ = z;
          landingY = y;
        }
      }
    }
    expect(landingY).not.toBeNull();
    // From far below, the tall landing itself is filtered out (<= feetY + 0.60), rather than
    // shadowing any reachable surface beneath it.
    const fromBelow = world.doorstepSurfaceAt(landingX, landingZ, 0);
    if (fromBelow !== null) expect(fromBelow).toBeLessThanOrEqual(0.6);
  });

  it('keeps generated street props clear of building doorways', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.buildings = [{
      id: 'frontage-block',
      height: 16,
      properties: { building: 'apartments' },
      entrances: [{ point: { x: 6, z: 0 }, tags: {} }],
      rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }]],
    }];
    // Street running parallel 5.5m south of the entrance wall so the pavement covers z = -1.5..0.
    data.roads = [{ id: 'front-st', kind: 'residential', width: 8, points: [{ x: -60, z: -5.5 }, { x: 72, z: -5.5 }] }];
    world.replace(data);

    // Every generated street light or prop must keep clear of the door at (6, 0) facing (0, -1).
    for (const lamp of world.getStreetLamps()) {
      const distToDoor = Math.hypot(lamp.x - 6, lamp.z - (-0.6));
      expect(distToDoor).toBeGreaterThan(0.9);
    }
  });

  it('reports when the committed street layer covers the anchor and recovers after a street rebuild', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = worldData('maplibre');
    data.roads = [{ id: 'long-st', kind: 'residential', width: 8, points: [{ x: -100, z: 0 }, { x: 900, z: 0 }] }];
    world.replace(data);

    expect(world.streetLayerCoversAnchor()).toBe(true);
    // Teleport well beyond buildingDistance (500 m) into uncovered streets.
    world.setAnchor(650, 0);
    expect(world.streetLayerCoversAnchor()).toBe(false);

    world.updateStreetDetail();
    expect(world.streetLayerCoversAnchor()).toBe(true);
  });
});

