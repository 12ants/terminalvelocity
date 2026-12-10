/**
 * Instanced street furniture, trees, bus shelters and post boxes. Extracted from
 * threeWorld.ts unchanged (see docs/plans/2026-12-05-decompose-threeworld.md).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { WorldData } from '@/world/types';
import { objectYaw } from '@/world/props/streetFurniture';
import { appendOsmPropInstances } from '@/world/props/osmProps';
import {
  INSPECTION_USER_DATA_KEY,
  sanitizeInspectionProperties,
  type WorldInspectionRecord,
} from '@/world/inspection';
import { TREE_CROWN_SHAPES, type TreePlacement } from '@/world/terrain/vegetation';
import {
  SHELTER_BENCH_DEPTH,
  SHELTER_BENCH_LENGTH,
  SHELTER_BENCH_Z,
  SHELTER_DEPTH,
  SHELTER_SEAT_HEIGHT,
  SHELTER_WALL_TOP,
  SHELTER_WIDTH,
  type BusStopPlacement,
} from '@/world/roads/busStops';
import type { MailboxPlacement } from '@/world/props/mailboxes';
import { flickerSpecForPosition, GLSL_LIGHT_FLICKER, packFlickerAttributes } from '@/world/render/lightFlicker';

export function createObjectInstances(data: WorldData, groundAt: (x: number, z: number) => number): THREE.Group {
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
 * DISTANCE` in terminalVelocityRuntime.tsx). Buildings are re-chosen around the moving anchor four
 * times a second and the street layer is built again round it as it goes, but the trees,
 * footpaths, junctions and the fills between carriageways are built with the surfaces, so
 * anything of theirs clipped to the building distance alone ran out ahead of a player who
 * had driven most of that way.
 */
export const ANCHOR_DRIFT = 520;
/** What of a frame the grass round the player is given to work out its field: a
 * millisecond while nothing is building, which keeps up with a car, and a fifth of one while
 * something is, which keeps up with a runner. A texel is about 5 µs. Given its millisecond
 * out of a build's four, it held up the street layer a slow machine was waiting on by a
 * quarter (54 s against 70 under SwiftShader at the rail spot of e2e/tunnels.spec.ts). */
export const GRASS_FILL_MS = 1;
export const GRASS_FILL_BUSY_MS = 0.2;

/** Trees added to the pavement-occupancy index, or asked whether they stand clear of it,
 * between two yields: about a millisecond's worth of either. */
export const TREES_PER_YIELD = 1_500;

/** Multi-stop foliage palettes, mixed per instance by a tree's own `tint` so a stand
 * reads as a mix of species and ages rather than one repeated model. */
const NEEDLELEAF_FOLIAGE = [0x1e382b, 0x294b34, 0x375f3b, 0x45683d] as const;
const BROADLEAF_FOLIAGE = [0x3b5f2e, 0x4f7839, 0x6f9442, 0x8b9438, 0xa17336] as const;
const TRUNK_FOLIAGE_BARK = [0x3b2d22, 0x4e3e30, 0x625243, 0xbab4a8] as const;

function samplePalette(
  palette: readonly number[],
  t: number,
  out: THREE.Color,
  scratchA: THREE.Color,
  scratchB: THREE.Color,
): THREE.Color {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (palette.length - 1);
  const index = Math.min(palette.length - 2, Math.floor(scaled));
  const frac = scaled - index;
  scratchA.setHex(palette[index]);
  scratchB.setHex(palette[index + 1]);
  return out.copy(scratchA).lerp(scratchB, frac);
}

/** Deterministic 0..1 hash from two tree scalars so per-instance variation needs no extra fields. */
function treeHash(a: number, b: number, salt: number): number {
  const s = Math.sin(a * 12.9898 + b * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/** Three-tier stacked conifer crown within unit radius and [0..1] Y, keeping the base
 * at y = 0 so TREE_CROWN_SHAPES and lamp-clearance invariants hold unchanged. */
function createConiferCrownGeometry(): THREE.BufferGeometry {
  const tiers = [
    { radius: 1.0, height: 0.50, y: 0.25, rx: 0, rz: 0, ry: 0.15 },
    { radius: 0.78, height: 0.48, y: 0.54, rx: 0.04, rz: -0.03, ry: -0.35 },
    { radius: 0.50, height: 0.42, y: 0.79, rx: -0.03, rz: 0.03, ry: 0.55 },
  ];
  const parts = tiers.map((tier) => {
    const cone = new THREE.ConeGeometry(tier.radius, tier.height, 7);
    cone.rotateY(tier.ry);
    cone.translate(tier.rx, tier.y, tier.rz);
    return cone;
  });
  const merged = mergeGeometries(parts, false) ?? new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0);
  for (const part of parts) part.dispose();
  return merged;
}

/** Multi-lobe low-poly broadleaf canopy within unit radius and [-1..1] Y so the
 * ellipsoid crown silhouette varies naturally from every yaw angle. */
function createBroadleafCrownGeometry(): THREE.BufferGeometry {
  const lobes = [
    { radius: 0.74, x: 0.0, y: 0.04, z: 0.0, rx: 0.2, ry: 0.4, rz: 0.1 },
    { radius: 0.56, x: 0.34, y: -0.10, z: 0.20, rx: 0.5, ry: 1.1, rz: 0.3 },
    { radius: 0.52, x: -0.32, y: -0.08, z: -0.20, rx: 0.8, ry: 2.0, rz: -0.2 },
    { radius: 0.46, x: -0.06, y: 0.42, z: 0.10, rx: -0.3, ry: 0.7, rz: 0.4 },
  ];
  const parts = lobes.map((lobe) => {
    const ico = new THREE.IcosahedronGeometry(lobe.radius, 0);
    ico.rotateX(lobe.rx);
    ico.rotateY(lobe.ry);
    ico.rotateZ(lobe.rz);
    ico.translate(lobe.x, lobe.y, lobe.z);
    return ico;
  });
  const merged = mergeGeometries(parts, false) ?? new THREE.SphereGeometry(1, 7, 5);
  for (const part of parts) part.dispose();
  return merged;
}

/**
 * Two multi-part crown silhouettes and one trunk, each an InstancedMesh with per-instance
 * colour, asymmetric scale and subtle lean — still three draw calls for a whole forest.
 */
export function createTreeInstances(trees: TreePlacement[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:trees';
  if (!trees.length) return group;

  const needleleaf = trees.filter((tree) => tree.kind === 'needleleaf');
  const broadleaf = trees.filter((tree) => tree.kind === 'broadleaf');

  const coneGeometry = createConiferCrownGeometry();
  const sphereGeometry = createBroadleafCrownGeometry();
  const trunkGeometry = new THREE.CylinderGeometry(0.85, 1.25, 1, 5);
  trunkGeometry.translate(0, 0.5, 0);

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();
  const from = new THREE.Color();
  const to = new THREE.Color();

  const addCrowns = (
    name: string,
    geometry: THREE.BufferGeometry,
    batch: TreePlacement[],
    palette: readonly number[],
    /** Fraction of total height the crown's own vertical extent occupies. */
    crownHeight: number,
    /** Height fraction the crown is centred at (broadleaf) or starts at (needleleaf). */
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
    batch.forEach((tree, index) => {
      // Keep XZ scale <= tree.radius so crowns never intrude into lamp/prop clearances.
      const squashX = 0.80 + 0.20 * treeHash(tree.tint, tree.yaw, 1);
      const squashZ = 0.80 + 0.20 * treeHash(tree.tint, tree.yaw, 2);
      const squashY = tree.kind === 'broadleaf'
        ? 0.88 + 0.12 * treeHash(tree.tint, tree.yaw, 3)
        : 0.92 + 0.14 * treeHash(tree.tint, tree.yaw, 3);
      const leanX = (treeHash(tree.tint, tree.yaw, 4) - 0.5) * 0.08;
      const leanZ = (treeHash(tree.tint, tree.yaw, 5) - 0.5) * 0.08;
      euler.set(leanX, tree.yaw, leanZ, 'YXZ');
      quaternion.setFromEuler(euler);
      scale.set(tree.radius * squashX, tree.height * crownHeight * squashY, tree.radius * squashZ);
      position.set(tree.x, tree.y + tree.height * baseAt, tree.z);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, samplePalette(palette, tree.tint, color, from, to));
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
    new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }),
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
    const leanX = (treeHash(tree.tint, tree.yaw, 4) - 0.5) * 0.08;
    const leanZ = (treeHash(tree.tint, tree.yaw, 5) - 0.5) * 0.08;
    euler.set(leanX, tree.yaw, leanZ, 'YXZ');
    quaternion.setFromEuler(euler);
    scale.set(trunkRadius, trunkTop, trunkRadius);
    position.set(tree.x, tree.y, tree.z);
    matrix.compose(position, quaternion, scale);
    trunks.setMatrixAt(index, matrix);
    // Pale birch bark appears on mid-high-tint broadleaves; conifers stay in dark bark.
    const barkT = tree.kind === 'broadleaf' && tree.tint > 0.6 && tree.tint < 0.82
      ? 0.85 + 0.15 * treeHash(tree.tint, tree.yaw, 6)
      : 0.65 * treeHash(tree.tint, tree.yaw, 6);
    trunks.setColorAt(index, samplePalette(TRUNK_FOLIAGE_BARK, barkT, color, from, to));
  });
  trunks.instanceMatrix.needsUpdate = true;
  if (trunks.instanceColor) trunks.instanceColor.needsUpdate = true;
  group.add(trunks);

  return group;
}

/** A built bus-shelter batch, plus the one call that switches its tubes on. */
export interface BusStopBatch {
  group: THREE.Group;
  /** 0 by day, 1 at full night. */
  setNight(nightFactor: number): void;
  /** Advances the flicker clock for every shelter's fluorescent tube. */
  setTime(timeSeconds: number): void;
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
export function createBusStopInstances(stops: BusStopPlacement[]): BusStopBatch {
  const group = new THREE.Group();
  group.name = 'world:bus-stops';
  if (!stops.length) return { group, setNight: () => {}, setTime: () => {} };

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
  const dark = new THREE.Color(TUBE_DARK);
  const timeUniform = { value: 0 };
  const tubeMaterial = new THREE.MeshBasicMaterial({ color: TUBE_DARK });
  tubeMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.uTubeDark = { value: dark };
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFlicker;\nvarying vec2 vFlicker;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlicker = aFlicker;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uTubeDark;\nuniform float uTime;\nvarying vec2 vFlicker;\n${GLSL_LIGHT_FLICKER}`)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat tubeFlicker = lightFlicker(uTime, vFlicker.x, vFlicker.y);\ndiffuseColor.rgb = mix(uTubeDark, diffuseColor.rgb, tubeFlicker);');
  };
  tubeMaterial.customProgramCacheKey = () => 'bus-shelter-tube-flicker';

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
  const tubeFlickerSpecs = stops.map((stop) => flickerSpecForPosition(stop.x, stop.z, 'bus_shelter'));
  tubeGeometry.setAttribute('aFlicker', new THREE.InstancedBufferAttribute(packFlickerAttributes(tubeFlickerSpecs), 2));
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

  const lit = new THREE.Color(TUBE_LIT);
  return {
    group,
    setNight(nightFactor: number) {
      // Same curve as the street lamps, so a shelter and the post beside it come on
      // together instead of drifting apart across dusk.
      const level = Math.min(1, Math.max(0, nightFactor) * 1.8);
      tubeMaterial.color.copy(dark).lerp(lit, level);
    },
    setTime(timeSeconds: number) {
      timeUniform.value = timeSeconds;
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
export function createMailboxInstances(boxes: MailboxPlacement[]): THREE.Group {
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