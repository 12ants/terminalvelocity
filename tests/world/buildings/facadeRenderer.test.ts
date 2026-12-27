import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { buildFacadeRecord } from '@/world/buildings/facadeRecords';
import { FACADE_FRAGMENT_SHADER, FACADE_VERTEX_SHADER, windowNoiseKey } from '@/world/buildings/buildingFacade';
import { DOOR_PALETTE } from '@/world/buildings/doorStyle';
import { ORNAMENT_BITS, packOrnament, SIGN_PALETTE } from '@/world/buildings/facadeOrnament';
import { fasciaKey } from '@/world/buildings/storefrontFrontage';
import { DOORSTEP_LIFT } from '@/world/buildings/doorstep';
import {
  collectAwnings,
  createFacadeRenderer,
  WALL_BASE_SINK,
  WALL_CORNER_OVERLAP,
  WALL_OUTWARD_STANDOFF,
  WALL_TOP_OVERLAP,
} from '@/world/buildings/facadeRenderer';
import { createLodFadeUniforms } from '@/world/render/lodFade';
import type { WorldBuilding } from '@/world/types';

/** The wall batches a renderer drew, without the doorsteps, canopies and awnings beside
 * them: the batches are the ones drawn with the facade shader. */
function wallBatches(group: THREE.Group): Array<THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>> {
  return group.children.filter((child): child is THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial> =>
    child instanceof THREE.InstancedMesh && child.material instanceof THREE.ShaderMaterial);
}

/** The drawn quad grows past the wall's true bounds (see the overlap constants), and it
 * grows further downward than upward, so its center sits below the wall's own center. */
const WALL_CENTER_Y_SHIFT = (WALL_TOP_OVERLAP - WALL_BASE_SINK) / 2;

function facadeBuilding(id: string, offsetX: number, withDoorstep = false) {
  const source: WorldBuilding = {
    id,
    height: 16,
    properties: { type: 'apartments' },
    rings: [[
      { x: offsetX, z: 0 },
      { x: offsetX + 12, z: 0 },
      { x: offsetX + 12, z: 8 },
      { x: offsetX, z: 8 },
      { x: offsetX, z: 0 },
    ]],
  };
  // Collision context is what buys a door its doorstep (see resolveDoorstep).
  const record = buildFacadeRecord(source, withDoorstep ? { buildings: [source], water: [] } : undefined);
  if (!record) throw new Error(`Expected facade record for ${id}`);
  return record;
}

describe('createFacadeRenderer', () => {
  it('renders same-profile walls in one batch with every shader attribute', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, { maxInstances: 8 });

    renderer.replace([facadeBuilding('building-a', 0), facadeBuilding('building-f', 20)]);

    expect(renderer.getStats()).toEqual({ buildings: 2, walls: 8, batches: 1, droppedWalls: 0 });
    const facadeMeshes = wallBatches(group);
    expect(facadeMeshes).toHaveLength(1);
    const mesh = facadeMeshes[0];
    expect(mesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(mesh.count).toBe(8);
    expect(mesh.name).toMatch(/^terminalvelocity-facades:residential:stockholm-dusk:[012]$/);
    for (const attribute of [
      'aWallShape',
      'aGrid',
      'aWindowMetrics',
      'aFacadeParams',
      'aFacadeColor',
      'aDoorRect',
      'aDoorGlass',
      'aDoorStyle',
      'aOrnament',
    ]) {
      expect(mesh.geometry.getAttribute(attribute), attribute).toBeDefined();
    }
    // .x carries each wall's whole-texel offset into the lit-window noise, never the raw
    // fractional seed (which collapsed the city onto two lit patterns).
    const facadeParams = mesh.geometry.getAttribute('aFacadeParams');
    const walls = [...facadeBuilding('building-a', 0).walls, ...facadeBuilding('building-f', 20).walls];
    for (let index = 0; index < mesh.count; index += 1) {
      expect(Number.isInteger(facadeParams.getX(index))).toBe(true);
    }
    expect(new Set(Array.from({ length: mesh.count }, (_, index) => facadeParams.getX(index))))
      .toEqual(new Set(walls.map(wall => windowNoiseKey(wall.seed))));
    // Its cell's volume casts for it (buildingShadows.ts).
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(true);

    renderer.dispose();
    renderer.dispose();
    expect(group.children).toHaveLength(0);
    expect(() => renderer.replace([])).toThrow(/disposed/i);
  });

  it('builds the same batches sliced as in one go, yielding between them', () => {
    const buildings = Array.from({ length: 400 }, (_, index) => facadeBuilding(`block-${index}`, index * 20, true));
    const summary = (group: THREE.Group) => group.children.map((child) => {
      const mesh = child as THREE.InstancedMesh;
      return `${mesh.name}:${mesh.count}:${Array.from(mesh.instanceMatrix.array.slice(0, 32)).join(',')}`;
    });

    const whole = new THREE.Group();
    const wholeRenderer = createFacadeRenderer(whole);
    wholeRenderer.replace(buildings);

    const sliced = new THREE.Group();
    const slicedRenderer = createFacadeRenderer(sliced);
    const job = slicedRenderer.replaceJob(buildings);
    let slices = 0;
    while (!job.next().done) slices += 1;

    expect(slices).toBeGreaterThan(2);
    expect(summary(sliced)).toEqual(summary(whole));
    expect(slicedRenderer.getStats()).toEqual(wholeRenderer.getStats());
    expect(slicedRenderer.doorstepTreadAt(6, -0.4)).toBe(wholeRenderer.doorstepTreadAt(6, -0.4));
  });

  it('paints each door its own resolved colour without another vertex attribute', () => {
    // Find two buildings whose doors resolved to different swatches.
    const records = Array.from({ length: 12 }, (_, index) => facadeBuilding(`door-${index}`, index * 20));
    const doorColor = (record: ReturnType<typeof facadeBuilding>) => record.walls.find(wall => wall.door)!.door!.style.color;
    const first = records[0];
    const second = records.find(record => doorColor(record) !== doorColor(first));
    if (!second) throw new Error('Expected two different door colours among the fixtures');

    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    renderer.replace([first, second]);

    const swatches: number[] = [];
    for (const child of group.children) {
      if (!(child instanceof THREE.InstancedMesh) || !child.name.startsWith('terminalvelocity-facades:residential')) continue;
      const doorStyle = child.geometry.getAttribute('aDoorStyle');
      const facadeParams = child.geometry.getAttribute('aFacadeParams');
      for (let index = 0; index < child.count; index += 1) {
        if (facadeParams.getY(index) > 0.5) swatches.push(doorStyle.getW(index));
        else expect(doorStyle.getW(index)).toBe(-1);
      }
      // The door colour rides in a channel the shader had left unused, not a new attribute.
      const instanced = Object.values(child.geometry.attributes)
        .filter(attribute => attribute instanceof THREE.InstancedBufferAttribute);
      expect(instanced.length).toBeLessThanOrEqual(9);
    }
    expect(swatches.map(swatch => DOOR_PALETTE[swatch]).sort()).toEqual([doorColor(first), doorColor(second)].sort());
    expect(new Set(swatches).size).toBe(2);
    expect(FACADE_FRAGMENT_SHADER).toContain(`uniform vec3 uDoorPalette[${DOOR_PALETTE.length}]`);
    expect(FACADE_VERTEX_SHADER).not.toContain('aDoorColor');

    const material = (group.children[0] as THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>).material;
    expect((material.uniforms.uDoorPalette.value as THREE.Color[]).map(color => `#${color.getHexString().toUpperCase()}`))
      .toEqual(DOOR_PALETTE);
    renderer.dispose();
  });

  it('keeps bounded palette variants in materials with their own uniform colors', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    const buildings = Array.from({ length: 30 }, (_, index) => facadeBuilding(`variant-${index}`, index * 20));

    renderer.replace(buildings);

    const expected = new Map(buildings.flatMap(building => building.walls).map(wall => [
      `${wall.profileKey}:${wall.variant}`,
      [wall.profile.windowColor, wall.profile.doorColor],
    ]));
    expect(expected.size).toBeGreaterThan(1);
    expect(expected.size).toBeLessThanOrEqual(3);
    const facadeMeshes = wallBatches(group);
    expect(facadeMeshes).toHaveLength(expected.size);
    for (const mesh of facadeMeshes) {
      const colors = expected.get(mesh.name.replace('terminalvelocity-facades:', ''));
      expect(colors).toBeDefined();
      expect(mesh.material.uniforms.uWindowColor.value.getHexString()).toBe(new THREE.Color(colors![0]).getHexString());
      expect(mesh.material.uniforms.uDoorColor.value.getHexString()).toBe(new THREE.Color(colors![1]).getHexString());
    }
  });

  it('disposes each replaced batch\'s geometry, but keeps materials alive across replace() for reuse', () => {
    // Materials are keyed by profile (family+scheme+variant), not by which specific
    // buildings/instances use them — replacing with new buildings must not force
    // recompiling a shader program that's still valid, only rebuild the (cheap)
    // per-instance geometry/attribute buffers. See createFacadeRenderer's `materials`
    // option doc comment for why this matters (shader compile cost, especially under
    // software rendering, piling up across frequent rebuilds).
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    renderer.replace([facadeBuilding('first', 0)]);
    const first = group.children[0] as THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const firstGeometryDispose = vi.spyOn(first.geometry, 'dispose');
    const firstMaterialDispose = vi.spyOn(first.material, 'dispose');

    renderer.replace([facadeBuilding('second', 20)]);

    expect(firstGeometryDispose).toHaveBeenCalledTimes(1);
    expect(firstMaterialDispose).not.toHaveBeenCalled();

    renderer.dispose();
    renderer.dispose();

    // Standalone usage (no external materials cache passed in) still owns and
    // disposes whatever ended up cached, exactly once, at final dispose.
    expect(firstMaterialDispose).toHaveBeenCalledTimes(1);
  });

  it('never disposes an externally-owned materials cache, even across many renderer instances', () => {
    // This is the actual shape threeWorld.ts uses: a shared cache outliving any one
    // facadeRenderer instance, reused every time the buildings/facades layer rebuilds
    // (camera-frustum/render-budget checks now do this far more often than the old
    // ~1s streaming cadence) — disposing an individual instance must never touch it.
    const sharedMaterials = new Map<string, THREE.ShaderMaterial>();
    const group = new THREE.Group();

    const rendererA = createFacadeRenderer(group, { materials: sharedMaterials });
    rendererA.replace([facadeBuilding('a', 0)]);
    expect(sharedMaterials.size).toBeGreaterThan(0);
    const material = [...sharedMaterials.values()][0];
    const materialDispose = vi.spyOn(material, 'dispose');

    rendererA.dispose();
    expect(materialDispose).not.toHaveBeenCalled();
    expect(sharedMaterials.size).toBeGreaterThan(0);

    // A brand new renderer instance, sharing the same cache, reuses the compiled
    // material instead of forcing recompilation — same id as before so it resolves
    // to the identical profile/variant (stableFacadeVariant is a hash of identity).
    const rendererB = createFacadeRenderer(group, { materials: sharedMaterials });
    rendererB.replace([facadeBuilding('a', 0)]);
    const meshB = group.children[0] as THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    expect(meshB.material).toBe(material);

    rendererB.dispose();
    expect(materialDispose).not.toHaveBeenCalled();
  });

  it('gives store buildings an awning mesh but no real light, and no lights anywhere else in the scene', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    const store: WorldBuilding = {
      id: 'bakery', height: 16, properties: { shop: 'bakery' },
      rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }, { x: 0, z: 0 }]],
    };
    const storeRecord = buildFacadeRecord(store);
    if (!storeRecord) throw new Error('Expected a facade record for the store building');
    expect(storeRecord.walls.some(wall => wall.family === 'store')).toBe(true);

    renderer.replace([storeRecord, facadeBuilding('plain', 30)]);

    const awnings = group.getObjectByName('terminalvelocity-facades:store-awnings');
    expect(awnings).toBeInstanceOf(THREE.InstancedMesh);
    // Windows, door glass, and store fronts glow via shader emissive only — no real
    // THREE.Light anywhere in the facade renderer's output (perf: every active light
    // costs every MeshStandardMaterial fragment in the scene, so none of these scale
    // to a whole city).
    expect(group.children.some(child => child instanceof THREE.Light)).toBe(false);

    renderer.replace([facadeBuilding('plain-only', 60)]);
    expect(group.getObjectByName('terminalvelocity-facades:store-awnings')).toBeUndefined();
  });

  it('stands bodies on the doorsteps it drew, and on none it did not', () => {
    const block: WorldBuilding = {
      id: 'stoop-block', height: 16, properties: { building: 'apartments' },
      rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }, { x: 0, z: 0 }]],
    };
    const record = buildFacadeRecord(block, { buildings: [block], water: [] })!;
    const wall = record.walls.find(candidate => candidate.doorstep)!;
    expect(wall).toBeDefined();
    const { center } = wall.doorstep!;
    const tread = wall.centerY - wall.height / 2 + DOORSTEP_LIFT + wall.doorstep!.height;
    // Against the wall, on the landing.
    const atLanding = {
      x: center.x - wall.outwardX * (wall.doorstep!.depth / 2 - 0.1),
      z: center.z - wall.outwardZ * (wall.doorstep!.depth / 2 - 0.1),
    };

    const renderer = createFacadeRenderer(new THREE.Group());
    expect(renderer.doorstepTreadAt(atLanding.x, atLanding.z)).toBeNull();
    renderer.replace([record]);
    expect(renderer.doorstepTreadAt(atLanding.x, atLanding.z)).toBeCloseTo(tread, 9);
    expect(renderer.doorstepTreadAt(center.x + wall.outwardX * 3, center.z + wall.outwardZ * 3)).toBeNull();
    renderer.replace([]);
    expect(renderer.doorstepTreadAt(atLanding.x, atLanding.z)).toBeNull();
    renderer.dispose();

    // Functional doorsteps and their treads stay emitted when secondaryDetails is false
    // (Performance preset), while decorative awnings, canopies, and rails stay omitted.
    const plainGroup = new THREE.Group();
    const plain = createFacadeRenderer(plainGroup, { secondaryDetails: false });
    plain.replace([record]);
    expect(plain.doorstepTreadAt(atLanding.x, atLanding.z)).toBeCloseTo(tread, 9);
    expect(plainGroup.getObjectByName('terminalvelocity-facades:door-canopies')).toBeUndefined();
    expect(plainGroup.getObjectByName('terminalvelocity-facades:store-awnings')).toBeUndefined();
    plain.dispose();
  });

  it('renders dog-leg landings/flights, cross-slope skirts, and long-building doorsteps within bounding-box detailAnchor', () => {
    // 400m long building whose centroid is 200m from origin while its west end stands at x = 0.
    const longBlock: WorldBuilding = {
      id: 'long-block',
      height: 12,
      properties: { building: 'apartments' },
      entrances: [{ point: { x: 0, z: 4 }, tags: {} }],
      rings: [[{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 8 }, { x: 0, z: 8 }]],
    };
    const steepCross = (x: number, z: number) => (x <= 0 ? -2.4 : 0) - Math.max(0, z - 4) * 0.2;
    const record = buildFacadeRecord(longBlock, {
      buildings: [longBlock],
      water: [],
      baseY: 0,
      groundAt: steepCross,
    })!;
    const doorWall = record.walls.find((wall) => wall.doorstep?.dogLeg)!;
    expect(doorWall).toBeDefined();

    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, {
      secondaryDetails: false,
      detailAnchor: { x: 0, z: 4, radius: 40 },
    });
    renderer.replace([record]);
    expect(group.getObjectByName('terminalvelocity-facades:doorsteps:dogleg-landing')).toBeInstanceOf(THREE.InstancedMesh);
    expect(group.getObjectByName(`terminalvelocity-facades:doorsteps:dogleg-flight-${doorWall.doorstep!.dogLeg!.flightSteps}`))
      .toBeInstanceOf(THREE.InstancedMesh);
    expect(group.getObjectByName('terminalvelocity-facades:doorstep-skirts')).toBeInstanceOf(THREE.InstancedMesh);
    // Landing and parallel flight are both walkable via doorstepTreadAt.
    const landingTread = renderer.doorstepTreadAt(doorWall.doorstep!.center.x, doorWall.doorstep!.center.z);
    const flightTread = renderer.doorstepTreadAt(doorWall.doorstep!.dogLeg!.center.x, doorWall.doorstep!.dogLeg!.center.z);
    expect(landingTread).not.toBeNull();
    expect(flightTread).not.toBeNull();
    expect(landingTread!).toBeGreaterThan(flightTread!);
    renderer.dispose();
  });

  it('keeps an awning\'s valance over head height, cutting it shallower in a low storey', () => {
    // 13.75m in five storeys is a 3m ground storey once the ground and roof reserves are
    // taken out of the pitch (storeyGridProfile).
    const awnings = [13.75, 16.5, 18.3].flatMap(height => Array.from({ length: 30 }, (_, index) => buildFacadeRecord({
      id: `low-awning-${height}-${index}`, height, properties: { shop: 'bakery' }, appearance: { levels: 5 },
      rings: [[{ x: 0, z: 0 }, { x: 16, z: 0 }, { x: 16, z: 10 }, { x: 0, z: 10 }, { x: 0, z: 0 }]],
    })!)).flatMap(record => collectAwnings([record]));
    expect(awnings.length).toBeGreaterThan(20);
    for (const awning of awnings) {
      expect(awning.drop).toBeLessThanOrEqual(0.75);
      expect(awning.drop).toBeGreaterThanOrEqual(0.3);
      // Only an awning too low to cut any shallower may come under 2.25m.
      if (awning.drop > 0.3) expect(awning.y - awning.drop).toBeGreaterThanOrEqual(2.25 - 1e-9);
    }
    // 3m storeys do cut them: none hangs its full depth.
    const low = awnings.filter(awning => awning.wall.ornament!.groundTop < 3.1);
    expect(low.length).toBeGreaterThan(0);
    expect(low.every(awning => awning.drop < 0.75)).toBe(true);
  });

  it('marks the shop band a neon sign hangs on, and no other wall', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    const store = buildFacadeRecord({
      id: 'signed-shop', height: 16, properties: { shop: 'bakery' },
      rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }, { x: 0, z: 0 }]],
    })!;
    const wallIndex = store.walls.findIndex(wall => wall.ornament?.shopfront);
    expect(wallIndex).toBeGreaterThanOrEqual(0);
    const signedWalls = () => {
      const found: number[] = [];
      group.traverse(child => {
        if (!(child instanceof THREE.InstancedMesh)) return;
        const attribute = child.geometry.getAttribute('aOrnament');
        if (!attribute) return;
        for (let index = 0; index < child.count; index += 1) {
          if (attribute.getX(index) & ORNAMENT_BITS.signBoard) found.push(attribute.getW(index));
        }
      });
      return found;
    };

    renderer.replace([store]);
    expect(signedWalls()).toEqual([]);
    renderer.replace([store], new Set([fasciaKey('signed-shop', wallIndex), fasciaKey('elsewhere', wallIndex)]));
    // .w is the shop code: the marked wall is the shopfront the key named.
    expect(signedWalls()).toEqual([packOrnament(store.walls[wallIndex].ornament)[3]]);
    renderer.dispose();
  });

  it('hangs a shop\'s awnings in its own sign colour, over its bays and its door', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    // A shop on a storey grid, scanned for one whose bay front hangs awnings.
    const shop = Array.from({ length: 40 }, (_, index) => buildFacadeRecord({
      id: `awning-shop-${index}`, height: 15, properties: { shop: 'bakery' },
      rings: [[{ x: 0, z: 0 }, { x: 16, z: 0 }, { x: 16, z: 10 }, { x: 0, z: 10 }, { x: 0, z: 0 }]],
    })!).find(record => record.walls.some(wall => wall.ornament?.shopfront?.awnings));
    if (!shop) throw new Error('Expected a shop with bay awnings among the fixtures');
    renderer.replace([shop]);

    const awnings = group.getObjectByName('terminalvelocity-facades:store-awnings') as THREE.InstancedMesh;
    const expected = collectAwnings([shop]);
    expect(awnings.count).toBe(expected.length);
    // Bays plus the door's own.
    expect(expected.length).toBeGreaterThan(1);
    const color = new THREE.Color();
    expected.forEach((awning, index) => {
      awnings.getColorAt(index, color);
      expect(color.getHexString()).toBe(new THREE.Color(SIGN_PALETTE[awning.swatch]).getHexString());
    });
    renderer.dispose();
  });

  it('stands a wall the slope falls away from on a foundation down to the ground, and no other', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, { maxInstances: 32 });
    const building = facadeBuilding('hillside', 0);
    // One wall stands over ground 6m under its base, past the 4m the wall is drawn down.
    building.walls[3].footing = -6;
    renderer.replace([building, facadeBuilding('flat', 20)]);

    const foundations = group.getObjectByName('terminalvelocity-facades:foundations') as THREE.InstancedMesh;
    expect(foundations.count).toBe(1);
    const matrix = new THREE.Matrix4();
    foundations.getMatrixAt(0, matrix);
    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();
    matrix.decompose(position, new THREE.Quaternion(), scale);
    const wall = building.walls[3];
    const base = wall.centerY - wall.height / 2;
    // From just behind the drawn wall's bottom to half a metre into the ground.
    expect(position.y + scale.y / 2).toBeCloseTo(base - WALL_BASE_SINK + 0.1, 6);
    expect(position.y - scale.y / 2).toBeCloseTo(base - 6.5, 6);
    expect(scale.x).toBeCloseTo(wall.width + WALL_CORNER_OVERLAP, 6);
    expect(foundations.instanceColor).not.toBeNull();

    renderer.replace([facadeBuilding('flat', 20)]);
    expect(group.getObjectByName('terminalvelocity-facades:foundations')).toBeUndefined();
  });

  it('draws a stoop as one instance of its own staircase, with a handrail down each side', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    const villas = Array.from({ length: 30 }, (_, index) => {
      const villa: WorldBuilding = {
        id: `stoop-villa-${index}`, height: 8, properties: { building: 'house' },
        rings: [[{ x: index * 30, z: 0 }, { x: index * 30 + 10, z: 0 }, { x: index * 30 + 10, z: 8 }, { x: index * 30, z: 8 }]],
      };
      return { villa, record: buildFacadeRecord(villa, { buildings: [villa], water: [] })! };
    });
    renderer.replace(villas.map(({ record }) => record));

    const stoops = villas.flatMap(({ record }) => record.walls).filter(wall => wall.doorstep?.kind === 'stair');
    expect(stoops.length).toBeGreaterThan(0);
    for (const steps of [2, 3]) {
      const count = stoops.filter(wall => wall.doorstep!.steps === steps).length;
      const mesh = group.getObjectByName(`terminalvelocity-facades:doorsteps:stair-${steps}`) as THREE.InstancedMesh | undefined;
      const rails = group.getObjectByName(`terminalvelocity-facades:stoop-rails:${steps}`) as THREE.InstancedMesh | undefined;
      expect(mesh?.count ?? 0).toBe(count);
      expect(rails?.count ?? 0).toBe(count * 2);
      if (!mesh) continue;
      // The staircase fills its unit box: its top step reaches the landing's height and
      // its bottom step the whole depth.
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!;
      expect(box.min.toArray().map(value => Number(value.toFixed(6)))).toEqual([-0.5, -0.5, -0.5]);
      expect(box.max.toArray().map(value => Number(value.toFixed(6)))).toEqual([0.5, 0.5, 0.5]);
    }
    const canopies = villas.flatMap(({ record }) => record.walls).filter(wall => wall.doorOrnament?.canopyY !== undefined);
    expect((group.getObjectByName('terminalvelocity-facades:door-canopies') as THREE.InstancedMesh | undefined)?.count ?? 0)
      .toBe(canopies.length);
    renderer.dispose();
  });

  it('packs each wall\'s ornament into the instance and its cornice and plinth beside its size', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group);
    const building = facadeBuilding('ornament-pack', 0);
    renderer.replace([building]);
    const mesh = wallBatches(group)[0];
    const ornament = mesh.geometry.getAttribute('aOrnament');
    const shape = mesh.geometry.getAttribute('aWallShape');
    building.walls.forEach((wall, index) => {
      const [bits, trim, groundTop, shop] = packOrnament(wall.ornament, wall.doorOrnament?.bits ?? 0);
      expect(ornament.getX(index)).toBe(bits);
      expect(ornament.getY(index)).toBeCloseTo(trim);
      expect(ornament.getZ(index)).toBeCloseTo(groundTop);
      expect(ornament.getW(index)).toBe(shop);
      expect(shape.getZ(index)).toBeCloseTo(wall.ornament!.corniceHeight);
      expect(shape.getW(index)).toBeCloseTo(wall.ornament!.plinthHeight);
    });
    renderer.dispose();
  });

  it('applies the wall cap to whole buildings, in the order they are given', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, { maxInstances: 5 });
    const nearest = facadeBuilding('building-z', 0, true);
    const farther = facadeBuilding('building-a', 20, true);
    expect(farther.walls.some(wall => wall.doorstep)).toBe(true);

    renderer.replace([nearest, farther]);

    // Never a partial building: a roof over one or two walls is the bug this cap caused
    // when it cut in mid-building. The caller's order is its priority, not the id order.
    expect(renderer.getStats()).toEqual({ buildings: 1, walls: 4, batches: 1, droppedWalls: 4 });
    const mesh = group.children[0] as THREE.InstancedMesh;
    expect(mesh.count).toBe(4);
    const matrix = new THREE.Matrix4();
    nearest.walls.forEach((wall, index) => {
      mesh.getMatrixAt(index, matrix);
      const position = new THREE.Vector3().setFromMatrixPosition(matrix);
      // Each wall stands off along its own outward normal, so two buildings sharing a
      // footprint edge do not emit two planes in exactly the same place.
      expect(position.x).toBeCloseTo(wall.centerX + wall.outwardX * WALL_OUTWARD_STANDOFF);
      expect(position.y).toBeCloseTo(WALL_CENTER_Y_SHIFT + wall.centerY);
      expect(position.z).toBeCloseTo(wall.centerZ + wall.outwardZ * WALL_OUTWARD_STANDOFF);
    });
    // A dropped building leaves nothing else behind either — no doorstep for walls that
    // were never drawn.
    const doorsteps = group.children.filter(child => child.name.startsWith('terminalvelocity-facades:doorsteps:'));
    expect(doorsteps.reduce((sum, child) => sum + (child as THREE.InstancedMesh).count, 0))
      .toBe(nearest.walls.filter(wall => wall.doorstep).length);
    expect(nearest.walls.filter(wall => wall.doorstep).length).toBe(1);
  });

  it('still fills the cap with a later building that fits after one that does not', () => {
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, { maxInstances: 8 });
    const pentagon = buildFacadeRecord({
      id: 'pentagon', height: 16, properties: { type: 'apartments' },
      rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 14, z: 6 }, { x: 6, z: 11 }, { x: -2, z: 6 }]],
    })!;
    renderer.replace([facadeBuilding('first', 0), pentagon, facadeBuilding('third', 40)]);
    expect(renderer.getStats()).toEqual({ buildings: 2, walls: 8, batches: expect.any(Number), droppedWalls: 5 });
  });

  it('draws each wall past its own bounds without moving the window grid on the building', () => {
    // A zero-thickness plane sitting exactly on its footprint edge leaves a visible slit
    // wherever something meets it edge-on — under the roof cap, at each corner, and at
    // the base where a building stands on extruded landuse. The quad is drawn larger to
    // close those; the windows must not move as a result.
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, { maxInstances: 8 });
    const building = facadeBuilding('overlap-check', 0);
    const wall = building.walls[0];

    renderer.replace([building]);

    const mesh = group.children[0] as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(0, matrix);
    const scale = new THREE.Vector3().setFromMatrixScale(matrix);
    expect(scale.x).toBeCloseTo(wall.width + WALL_CORNER_OVERLAP);
    expect(scale.y).toBeCloseTo(wall.height + WALL_TOP_OVERLAP + WALL_BASE_SINK);

    const wallShape = mesh.geometry.getAttribute('aWallShape');
    expect(wallShape.getX(0)).toBeCloseTo(wall.width + WALL_CORNER_OVERLAP);
    expect(wallShape.getY(0)).toBeCloseTo(wall.height + WALL_TOP_OVERLAP + WALL_BASE_SINK);

    // The grid origin is expressed in the quad's local space, whose origin moved — so it
    // has to shift by exactly the same amounts to stay put on the actual wall.
    const gridOrigin = mesh.geometry.getAttribute('aGrid');
    expect(gridOrigin.getX(0)).toBeCloseTo(wall.layout.startX + WALL_CORNER_OVERLAP / 2);
    expect(gridOrigin.getY(0)).toBeCloseTo(wall.layout.startY + WALL_BASE_SINK);

    // The solver itself never sees the overlap: the layout is still fitted to the wall's
    // true size, so column/row counts and padding are unchanged.
    expect(wall.layout.startX).toBeLessThan(wall.width);
    expect(wall.layout.endY).toBeLessThanOrEqual(wall.height);
  });

  it('clears the roof cap, which is what the top overlap exists for', () => {
    // Roofs are placed at building.height + capLift (roofStyle.ts), up to 0.047m above
    // the wall top. Anything less than that here reopens the slit under every roof.
    expect(WALL_TOP_OVERLAP).toBeGreaterThan(0.047);
  });

  it('applies lodFade to foundations, doorsteps, canopies, awnings, and balconies when lodFade is passed', () => {
    const lod = createLodFadeUniforms();
    const block: WorldBuilding = {
      id: 'lod-attachments-shop',
      height: 16,
      properties: { shop: 'bakery' },
      rings: [[{ x: 0, z: 0 }, { x: 18, z: 0 }, { x: 18, z: 10 }, { x: 0, z: 10 }, { x: 0, z: 0 }]],
    };
    const record = buildFacadeRecord(block, {
      buildings: [block],
      water: [],
      baseY: 2,
      groundAt: (x) => 2 - x * 0.35,
    })!;
    const group = new THREE.Group();
    const renderer = createFacadeRenderer(group, { lodFade: lod, secondaryDetails: true });
    renderer.replace([record]);

    const attachmentNames: string[] = [];
    group.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      if (child.material instanceof THREE.ShaderMaterial) return;
      attachmentNames.push(child.name);
      const material = child.material as THREE.Material;
      expect(material.customProgramCacheKey(), child.name).toContain('lodFade');
    });
    expect(attachmentNames.some((name) => name.includes('foundation'))).toBe(true);
    expect(attachmentNames.some((name) => name.includes('doorsteps'))).toBe(true);
    renderer.dispose();
  });
});
