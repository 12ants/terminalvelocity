/**
 * Draws a place from its layout (placeLayout.ts): every box of a layer merged into one
 * vertex-coloured mesh, so a whole filling station is a handful of draw calls; the ceiling
 * tubes and the light they throw as instances whose colour the place layer sets each frame;
 * the two leaves of the door as objects of their own to slide; and the name on the fascia.
 *
 * The opaque materials are shared by every place for the world's lifetime, as the facades'
 * are, so a place streaming in compiles no shader. Only the roof's is the place's own, for
 * the cutaway while the player is inside (setCutaway).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  DOORSTEP_LIFT,
  STOOP_LANDING,
  STOOP_RISER,
  STOOP_TREAD,
  type DoorstepSurface,
} from '@/world/buildings/doorstep';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import type { WorldPlace } from '@/world/types';
import { buildLootLightsJob } from './lootLights';
import { rectCorners, rectFront, rectToWorld } from './placeRect';
import type { PlaceBase, PlaceBox, PlaceLayer, PlaceLayout, PlaceTone } from './placeLayout';

/** What the ground is under a place: its floor, its canopy's footing, and anywhere else. */
export interface PlaceGround {
  /** Top of the shop's floor. */
  floorY: number;
  /** The lowest ground under the shop, which its walls and plinth reach down to. */
  lowY: number;
  /** The highest ground under the canopy, which its clearance is measured from. */
  canopyY: number;
  groundAt(x: number, z: number): number;
}

/** The floor stands this far over the highest ground under the building: a step up at the
 * door, and clear of the ground's own triangles. */
const FLOOR_LIFT = 0.12;
/** Most risers generated outside an enterable place on steep slopes (~3.2m drop). */
const MAX_PLACE_STEP_RISERS = 20;

/** The ground under a place, sampled at its corners, edge middles and centre. */
export function placeGround(place: WorldPlace, groundAt: (x: number, z: number) => number): PlaceGround {
  const sample = (rect: WorldPlace['shop']) => {
    const points = [...rectCorners(rect), ...rectCorners(rect, -Math.min(rect.halfWidth, rect.halfDepth) / 2), rect.center];
    const heights = points.map((point) => groundAt(point.x, point.z));
    return { high: Math.max(...heights), low: Math.min(...heights) };
  };
  const shop = sample(place.shop);
  return {
    floorY: shop.high + FLOOR_LIFT,
    lowY: shop.low,
    canopyY: place.canopy ? sample(place.canopy).high : shop.high,
    groundAt,
  };
}

/**
 * Exterior concrete steps bridging a place's raised floor slab down to sloped terrain
 * outside its doorway, plus the walkable DoorstepSurface for physics/walker footing.
 * Returns empty boxes and null surface when the threshold drop is within one riser.
 */
export function placeExteriorSteps(
  place: WorldPlace,
  layout: PlaceLayout,
  ground: PlaceGround,
): { boxes: PlaceBox[]; surface: DoorstepSurface | null } {
  const door = layout.door;
  const frontZ = place.shop.halfDepth;
  const width = Math.min(door.width + 0.6, Math.max(door.width, place.shop.halfWidth * 2 - 0.2));
  const sampleGround = (out: number) => {
    const p = rectToWorld(place.shop, door.x, frontZ + out);
    return ground.groundAt(p.x, p.z);
  };
  const atThreshold = sampleGround(0.15);
  let steps = Math.max(1, Math.min(MAX_PLACE_STEP_RISERS, Math.ceil((ground.floorY - atThreshold) / STOOP_RISER)));
  let groundAtBottom = atThreshold;
  for (let pass = 0; pass < 4; pass += 1) {
    const depth = STOOP_LANDING + Math.max(0, steps - 1) * STOOP_TREAD;
    const atFront = sampleGround(depth);
    const minGround = Math.min(atThreshold, atFront);
    const drop = ground.floorY - minGround;
    if (drop <= STOOP_RISER) return { boxes: [], surface: null };
    const nextSteps = Math.max(1, Math.min(MAX_PLACE_STEP_RISERS, Math.ceil(drop / STOOP_RISER)));
    groundAtBottom = minGround;
    if (nextSteps === steps && pass >= 1) break;
    steps = nextSteps;
  }
  const depth = STOOP_LANDING + Math.max(0, steps - 1) * STOOP_TREAD;
  const drop = ground.floorY - groundAtBottom;
  if (drop <= STOOP_RISER) return { boxes: [], surface: null };

  // Extend the masonry base below the lowest corner of the step footprint so cross-slopes never float.
  const halfW = width * 0.5;
  let minCorner = groundAtBottom;
  for (const lx of [door.x - halfW, door.x + halfW]) {
    for (const lz of [frontZ, frontZ + depth]) {
      const p = rectToWorld(place.shop, lx, lz);
      minCorner = Math.min(minCorner, ground.groundAt(p.x, p.z));
    }
  }
  const baseRel = (minCorner - 0.35) - ground.floorY;

  const boxes: PlaceBox[] = [];
  for (let step = 0; step < steps; step += 1) {
    const reach = STOOP_LANDING + (steps - 1 - step) * STOOP_TREAD;
    const topRel = -drop + ((step + 1) / steps) * drop;
    const h = Math.max(0.05, topRel - baseRel);
    boxes.push({
      layer: 'shell',
      tone: 'concrete',
      base: 'floor',
      x: door.x,
      y: baseRel + h / 2,
      z: frontZ + reach / 2,
      w: width,
      h,
      d: reach,
      shade: step === steps - 1 ? 0.96 : 0.9,
    });
  }

  const outward = rectFront(place.shop);
  const center = rectToWorld(place.shop, door.x, frontZ + depth / 2);
  const surface: DoorstepSurface = {
    centerX: center.x,
    centerZ: center.z,
    alongX: Math.cos(place.shop.angle),
    alongZ: Math.sin(place.shop.angle),
    outwardX: outward.x,
    outwardZ: outward.z,
    width,
    depth,
    baseY: groundAtBottom - DOORSTEP_LIFT,
    height: drop,
    steps,
  };
  return { boxes, surface };
}

const PALETTE: Record<Exclude<PlaceTone, 'wall' | 'accent'>, number> = {
  wallInside: 0xc9ccc0,
  dado: 0x9fae9f,
  trim: 0x3a3f42,
  floor: 0x8f8a7c,
  plinth: 0x77736b,
  ceiling: 0xd6d3c8,
  roof: 0x3b3a38,
  metal: 0x8b9196,
  shelf: 0xb7bcbf,
  goods0: 0xb8433a,
  goods1: 0xd8b13f,
  goods2: 0x3f6fae,
  goods3: 0x4f9a52,
  goods4: 0xd77d33,
  goods5: 0xe5e1d6,
  fridge: 0xe8e8e4,
  counter: 0x6b5545,
  dark: 0x33373a,
  screen: 0x203a3a,
  debris: 0x6f6a60,
  paper: 0xe6e1d2,
  cardboard: 0xa98758,
  plank: 0x8a6a48,
  canopy: 0xe9e9e6,
  pump: 0xd6d8d8,
  concrete: 0x9c9a94,
  steel: 0xa7adb1,
  wood: 0x8a6847,
  seat: 0xa33a32,
  tile: 0xb9b6ac,
  rust: 0x7a4a2e,
};

let opaqueMaterial: THREE.MeshStandardMaterial | null = null;
let glassMaterial: THREE.MeshStandardMaterial | null = null;
let leafFrameMaterial: THREE.MeshStandardMaterial | null = null;

function sharedOpaque(): THREE.MeshStandardMaterial {
  opaqueMaterial ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.04 });
  return opaqueMaterial;
}

function sharedGlass(): THREE.MeshStandardMaterial {
  glassMaterial ??= new THREE.MeshStandardMaterial({
    color: 0x9cb6bd, roughness: 0.15, metalness: 0.4, transparent: true, opacity: 0.32, depthWrite: false,
  });
  return glassMaterial;
}

function sharedLeafFrame(): THREE.MeshStandardMaterial {
  leafFrameMaterial ??= new THREE.MeshStandardMaterial({ color: 0x4a4f53, roughness: 0.6, metalness: 0.5 });
  return leafFrameMaterial;
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
const UNIT_POSITIONS = UNIT_BOX.getAttribute('position') as THREE.BufferAttribute;
const UNIT_NORMALS = UNIT_BOX.getAttribute('normal') as THREE.BufferAttribute;

export interface Resolver {
  /** The height a box's `y` is measured from, at its own place in the world. */
  baseOf(box: { base: PlaceBase; x: number; z: number }): number;
  ground: PlaceGround;
  place: WorldPlace;
  layout: PlaceLayout;
}

/** Answers where a layout's boxes and solids stand, for this place on this ground. */
export function placeResolver(place: WorldPlace, layout: PlaceLayout, ground: PlaceGround): Resolver {
  return {
    ground,
    place,
    layout,
    baseOf(box) {
      if (box.base === 'floor') return ground.floorY;
      if (box.base === 'canopy') return ground.canopyY;
      const world = rectToWorld(place.shop, box.x, box.z);
      return ground.groundAt(world.x, world.z);
    },
  };
}

/** A box's bottom and top in the world, stretched where it says to be. */
export function boxSpan(box: Pick<PlaceBox, 'base' | 'x' | 'y' | 'z' | 'h' | 'stretch'>, resolve: Resolver): { bottom: number; top: number } {
  const base = resolve.baseOf(box);
  let bottom = base + box.y - box.h / 2;
  let top = base + box.y + box.h / 2;
  if (box.stretch === 'down') bottom = Math.min(bottom, resolve.ground.lowY - 0.15);
  if (box.stretch === 'canopy' && resolve.layout.canopy) top = resolve.ground.canopyY + resolve.layout.canopy.clearance;
  return { bottom, top };
}

const IDENTITY = new THREE.Matrix4().elements;
/** Boxes merged between two yields of a build: a few hundred is well under a millisecond. */
const BOXES_PER_SLICE = 250;
const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YZX');
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3();
const _tilt = new THREE.Matrix4();

/** Half the span the ground's slope under a place's box is measured across, in metres. */
const SLOPE_REACH = 0.5;

/** The turn that lays something level onto the ground's slope at (x, z) of the place's
 * frame: the ground's normal there, as the four heights around the point give it. */
function slopeTiltAt(resolve: Resolver, x: number, z: number, out: THREE.Matrix4): THREE.Matrix4 {
  const height = (lx: number, lz: number) => {
    const world = rectToWorld(resolve.place.shop, lx, lz);
    return resolve.ground.groundAt(world.x, world.z);
  };
  const slopeX = (height(x + SLOPE_REACH, z) - height(x - SLOPE_REACH, z)) / (SLOPE_REACH * 2);
  const slopeZ = (height(x, z + SLOPE_REACH) - height(x, z - SLOPE_REACH)) / (SLOPE_REACH * 2);
  _normal.set(-slopeX, 1, -slopeZ).normalize();
  return out.makeRotationFromQuaternion(_quaternion.setFromUnitVectors(_up, _normal));
}

/** Every box of a layer, merged into one geometry in the place's own frame.
 *
 * Plain arithmetic rather than a Matrix4 per vertex: a supermarket is hundreds of boxes, and
 * built in the frame it comes into reach, every vertex is paid for in that frame. */
function* mergeBoxesJob(boxes: readonly PlaceBox[], resolve: Resolver, colorOf: (box: PlaceBox) => THREE.Color): Generator<void, THREE.BufferGeometry, void> {
  const count = UNIT_POSITIONS.count;
  const unitPositions = UNIT_POSITIONS.array as Float32Array;
  const unitNormals = UNIT_NORMALS.array as Float32Array;
  const positions = new Float32Array(boxes.length * count * 3);
  const normals = new Float32Array(boxes.length * count * 3);
  const colors = new Float32Array(boxes.length * count * 3);
  const rotation = new THREE.Matrix4();
  for (let boxIndex = 0; boxIndex < boxes.length; boxIndex += 1) {
    if (boxIndex > 0 && boxIndex % BOXES_PER_SLICE === 0) yield;
    const box = boxes[boxIndex];
    const { bottom, top } = boxSpan(box, resolve);
    const cx = box.x;
    const cy = (bottom + top) / 2;
    const cz = box.z;
    const sx = Math.max(box.w, 0.001);
    const sy = Math.max(top - bottom, 0.001);
    const sz = Math.max(box.d, 0.001);
    let r = IDENTITY;
    if (box.yaw || box.roll || box.pitch || box.onSlope) {
      _euler.set(box.pitch ?? 0, box.yaw ?? 0, box.roll ?? 0, 'YZX');
      rotation.makeRotationFromEuler(_euler);
      if (box.onSlope && box.base === 'ground') rotation.premultiply(slopeTiltAt(resolve, cx, cz, _tilt));
      r = rotation.elements;
    }
    const color = colorOf(box);
    const offset = boxIndex * count * 3;
    for (let at = 0; at < count * 3; at += 3) {
      const ux = unitPositions[at] * sx;
      const uy = unitPositions[at + 1] * sy;
      const uz = unitPositions[at + 2] * sz;
      positions[offset + at] = cx + r[0] * ux + r[4] * uy + r[8] * uz;
      positions[offset + at + 1] = cy + r[1] * ux + r[5] * uy + r[9] * uz;
      positions[offset + at + 2] = cz + r[2] * ux + r[6] * uy + r[10] * uz;
      // A box's face normals lie along its own axes, which scaling does not turn.
      const nx = unitNormals[at];
      const ny = unitNormals[at + 1];
      const nz = unitNormals[at + 2];
      normals[offset + at] = r[0] * nx + r[4] * ny + r[8] * nz;
      normals[offset + at + 1] = r[1] * nx + r[5] * ny + r[9] * nz;
      normals[offset + at + 2] = r[2] * nx + r[6] * ny + r[10] * nz;
      colors[offset + at] = color.r;
      colors[offset + at + 1] = color.g;
      colors[offset + at + 2] = color.b;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/** The readable name lettered on a place without one on the map. */
const USE_LABELS: Record<string, string> = {
  fuel: 'FUEL', convenience: 'OPEN 24H', kiosk: 'KIOSK', supermarket: 'MARKET', pharmacy: 'PHARMACY',
  chemist: 'CHEMIST', bakery: 'BAKERY', alcohol: 'WINE & SPIRITS', newsagent: 'NEWS', variety_store: 'BARGAINS',
  general: 'GENERAL STORE', deli: 'DELI', fast_food: 'GRILL', cafe: 'CAFÉ', restaurant: 'RESTAURANT',
};

/** The name as painted on a sign that has not been looked after: grimy, a few letters gone
 * or hanging. Null where there is no canvas to paint it on (a test, a worker). */
function signTexture(text: string, accent: THREE.Color, random: () => number): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const context = canvas.getContext('2d');
  // jsdom answers with a stub that cannot measure text.
  if (!context || typeof context.measureText !== 'function') return null;
  context.fillStyle = `#${accent.getHexString(THREE.SRGBColorSpace)}`;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.font = 'bold 58px sans-serif';
  context.textBaseline = 'middle';
  const letters = [...text.toUpperCase()].slice(0, 22);
  const widths = letters.map((letter) => context.measureText(letter).width);
  const total = widths.reduce((sum, width) => sum + width, 0);
  const scale = Math.min(1, (canvas.width - 40) / Math.max(total, 1));
  let x = (canvas.width - total * scale) / 2;
  context.fillStyle = '#f2efe6';
  letters.forEach((letter, index) => {
    const roll = random();
    context.save();
    context.translate(x + (widths[index] * scale) / 2, canvas.height / 2);
    context.scale(scale, 1);
    if (roll < 0.1) {
      context.globalAlpha = 0.18;
    } else if (roll < 0.16) {
      context.translate(0, 14);
      context.rotate(0.5);
    }
    context.fillText(letter, -widths[index] / 2, 0);
    context.restore();
    x += widths[index] * scale;
  });
  // Grime: streaks down from the top, and blotches.
  for (let index = 0; index < 40; index += 1) {
    context.fillStyle = `rgba(30, 26, 20, ${0.05 + random() * 0.2})`;
    const w = 4 + random() * 40;
    context.fillRect(random() * canvas.width, random() * canvas.height * 0.4, w, 10 + random() * 80);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export interface PlaceModel {
  /** The place's frame: at the shop's centre, turned with it. */
  group: THREE.Group;
  /** The fittings, the tubes and their light: hidden when the player is far. */
  inside: THREE.Group;
  /** Lights tube `index` of layout.tubes at `level`, 0 dark to 1 full, with the light it
   * throws on what is under it. */
  setTube(index: number, level: number): void;
  /** Hands the tubes set since the last call to the renderer. */
  commitTubes(): void;
  /** The door's two leaves, in the place's frame; `closedX` is where each stands shut, and
   * each slides away from the middle by `slide` times the opening. */
  leaves: Array<{ object: THREE.Object3D; closedX: number; slide: number }>;
  /** Leaves out what is too small to see with the player `distance` off: the fittings and the
   * doors' panes, then the doors. */
  setDetail(distance: number): void;
  /** Puts out the lanterns of the spots searched, and every light outside with the last. */
  setSearched(searched: ReadonlySet<string>): void;
  /** Sets the lanterns, the door's lamp, the sign and the windows for the hour (0 day to 1
   * night) and for how far off the player is. */
  setLootView(night: number, distance: number): void;
  /** Hides the roof and the ceiling from the camera while keeping their shadow, so a player
   * inside is seen from over the walls. */
  setCutaway(cut: boolean): void;
  dispose(): void;
}

/** The fittings inside are drawn within this, seen through the windows; past it the
 * windows are dark, which at that distance they would look anyway. */
const INSIDE_REACH = 80;
/** A door's leaves are drawn within this: past it their bars are under a pixel wide, and
 * the doorway is as dark without them. */
const LEAF_REACH = 150;

/** Light colour of a lit tube, and what it throws. */
const TUBE_LIT = new THREE.Color(0xeaf6ef);
const POOL_LIT = new THREE.Color(0x8fa69a);

/** buildPlaceModel all at once, for a caller with no frames to spread it over. */
export function buildPlaceModel(place: WorldPlace, layout: PlaceLayout, ground: PlaceGround): PlaceModel {
  const job = buildPlaceModelJob(place, layout, ground);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** A place's model, built in slices: yields between every few hundred boxes and between
 * its meshes, for the place layer to spread over frames. */
export function* buildPlaceModelJob(place: WorldPlace, layout: PlaceLayout, ground: PlaceGround): Generator<void, PlaceModel, void> {
  const resolve = placeResolver(place, layout, ground);
  let seed = 0;
  for (let index = 0; index < place.id.length; index += 1) seed = (Math.imul(seed, 31) + place.id.charCodeAt(index)) | 0;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const wall = new THREE.Color(layout.wallColor);
  const accent = new THREE.Color(layout.accent);
  const tones = new Map<PlaceTone, THREE.Color>();
  const colorOf = (box: PlaceBox) => {
    let base = tones.get(box.tone);
    if (!base) {
      base = box.tone === 'wall' ? wall : box.tone === 'accent' ? accent : new THREE.Color(PALETTE[box.tone]);
      tones.set(box.tone, base);
    }
    return _color.copy(base).multiplyScalar(box.shade ?? 1);
  };

  const group = new THREE.Group();
  group.name = `place:${place.kind}`;
  group.position.set(place.shop.center.x, 0, place.shop.center.z);
  group.rotation.y = -place.shop.angle;
  const inside = new THREE.Group();
  inside.name = 'place:inside';
  group.add(inside);

  const byLayer = new Map<PlaceLayer, PlaceBox[]>();
  for (const box of layout.boxes) {
    const list = byLayer.get(box.layer) ?? [];
    list.push(box);
    byLayer.set(box.layer, list);
  }
  const exterior = placeExteriorSteps(place, layout, ground);
  if (exterior.boxes.length) {
    const shellBoxes = byLayer.get('shell') ?? [];
    shellBoxes.push(...exterior.boxes);
    byLayer.set('shell', shellBoxes);
  }
  const owned: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  function* meshOf(layer: PlaceLayer, material: THREE.Material, parent: THREE.Object3D, shadows: boolean, casts = shadows): Generator<void, THREE.Mesh | null, void> {
    const boxes = byLayer.get(layer);
    if (!boxes?.length) return null;
    const geometry = yield* mergeBoxesJob(boxes, resolve, colorOf);
    yield;
    geometries.push(geometry);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `place:${layer}`;
    mesh.castShadow = casts;
    mesh.receiveShadow = shadows;
    parent.add(mesh);
    return mesh;
  }
  const shell = yield* meshOf('shell', sharedOpaque(), group, true);
  const roofMaterial = sharedOpaque().clone();
  owned.push(roofMaterial);
  const roof = yield* meshOf('roof', roofMaterial, group, true);
  const forecourt = yield* meshOf('forecourt', sharedOpaque(), group, true);
  // Under the roof's shadow already, cut away or not, so the fittings are not drawn into the map.
  const fittings = yield* meshOf('inside', sharedOpaque(), inside, true, false);
  yield* meshOf('glass', sharedGlass(), group, false);
  const loot = yield* buildLootLightsJob(place, layout, ground, resolve, {
    shell: shell?.geometry ?? null, inside: fittings?.geometry ?? null, forecourt: forecourt?.geometry ?? null,
  });
  if (loot.inside.length) inside.add(...loot.inside);
  group.add(...loot.outside);

  const record: WorldInspectionRecord = {
    id: place.id,
    category: 'building',
    title: place.name ?? USE_LABELS[place.use] ?? place.kind,
    source: 'maplibre',
    properties: { kind: place.kind, use: place.use, ...(place.name ? { name: place.name } : {}), abandoned: true },
  };
  if (shell) shell.userData[INSPECTION_USER_DATA_KEY] = record;

  // The tubes and their light, set each frame by the place layer (setTube). The ceiling's
  // tubes are cut away with it; the canopy's are another mesh, and stay.
  const tubeMeshes: Array<{ tubes: THREE.InstancedMesh; pools: THREE.InstancedMesh }> = [];
  /** Per tube in layout.tubes: which of tubeMeshes it is in, and its instance there. */
  const tubeSlots: Array<{ mesh: number; instance: number }> = [];
  if (layout.tubes.length) {
    const tubeMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const poolMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    });
    owned.push(tubeMaterial, poolMaterial);
    const tubeGeometry = new THREE.BoxGeometry(1, 0.06, 0.16);
    const poolGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    geometries.push(tubeGeometry, poolGeometry);
    for (const base of ['floor', 'canopy'] as const) {
      const list = layout.tubes.map((tube, index) => ({ tube, index })).filter(({ tube }) => tube.base === base);
      if (!list.length) continue;
      const tubes = new THREE.InstancedMesh(tubeGeometry, tubeMaterial, list.length);
      const pools = new THREE.InstancedMesh(poolGeometry, poolMaterial, list.length);
      tubes.name = `place:tubes:${base}`;
      pools.name = `place:light:${base}`;
      list.forEach(({ tube, index }, instance) => {
        tubeSlots[index] = { mesh: tubeMeshes.length, instance };
        const height = tube.base === 'floor' ? ground.floorY : ground.canopyY;
        _euler.set(0, tube.alongZ ? Math.PI / 2 : 0, tube.hanging ? 0.45 : 0, 'YZX');
        _quaternion.setFromEuler(_euler);
        _position.set(tube.x, height + tube.y - (tube.hanging ? 0.3 : 0), tube.z);
        _scale.set(tube.length, 1, 1);
        _matrix.compose(_position, _quaternion, _scale);
        tubes.setMatrixAt(instance, _matrix);
        tubes.setColorAt(instance, _color.setRGB(0.12, 0.13, 0.12));
        // Its light on what is below: the floor, or the forecourt's tarmac.
        const world = rectToWorld(place.shop, tube.x, tube.z);
        const under = tube.base === 'floor' ? ground.floorY + 0.03 : ground.groundAt(world.x, world.z) + 0.04;
        // On the forecourt, along its slope: level, a pool 2.6 m across went under the
        // ground on its uphill side.
        if (tube.base === 'floor') _quaternion.identity();
        else _quaternion.setFromRotationMatrix(slopeTiltAt(resolve, tube.x, tube.z, _tilt));
        _position.set(tube.x, under, tube.z);
        _scale.set(tube.length + 1.4, 1, tube.base === 'floor' ? 2 : 2.6);
        _matrix.compose(_position, _quaternion, _scale);
        pools.setMatrixAt(instance, _matrix);
        pools.setColorAt(instance, _color.setRGB(0, 0, 0));
      });
      tubes.instanceMatrix.needsUpdate = true;
      pools.instanceMatrix.needsUpdate = true;
      (base === 'floor' ? inside : group).add(tubes, pools);
      tubeMeshes.push({ tubes, pools });
    }
  }
  const ceilingTubes = layout.tubes.some((tube) => tube.base === 'floor') ? tubeMeshes[0].tubes : null;

  // The door's two leaves: a glass pane in a frame each.
  const leaves: PlaceModel['leaves'] = [];
  const door = layout.door;
  const frontZ = place.shop.halfDepth - 0.11;
  const leafWidth = door.width / 2;
  const leafCount = door.state === 'smashed' ? 1 : 2;
  const bar = 0.07;
  // One frame, not four bars: a street of diners was two in three of Istanbul's draw calls.
  const frameGeometry = mergeGeometries([
    new THREE.BoxGeometry(leafWidth, bar, 0.05).translate(0, door.height / 2 - bar / 2, 0),
    new THREE.BoxGeometry(leafWidth, bar * 2, 0.05).translate(0, -door.height / 2 + bar, 0),
    new THREE.BoxGeometry(bar, door.height, 0.05).translate(-leafWidth / 2 + bar / 2, 0, 0),
    new THREE.BoxGeometry(bar, door.height, 0.05).translate(leafWidth / 2 - bar / 2, 0, 0),
  ]);
  const paneGeometry = new THREE.BoxGeometry(leafWidth - bar * 2, door.height - bar * 3, 0.02).translate(0, -bar / 2, 0);
  geometries.push(frameGeometry, paneGeometry);
  const panes: THREE.Mesh[] = [];
  for (let index = 0; index < leafCount; index += 1) {
    const side = index === 0 ? -1 : 1;
    const leaf = new THREE.Group();
    leaf.name = 'place:door-leaf';
    const frame = new THREE.Mesh(frameGeometry, sharedLeafFrame());
    frame.castShadow = true;
    const pane = new THREE.Mesh(paneGeometry, sharedGlass());
    panes.push(pane);
    leaf.add(frame, pane);
    const closedX = door.x + side * (leafWidth / 2);
    // The two leaves slide in tracks a few centimetres apart, so they pass each other.
    leaf.position.set(closedX, ground.floorY + door.height / 2, frontZ + (index === 0 ? -0.04 : 0.04));
    group.add(leaf);
    leaves.push({ object: leaf, closedX, slide: side * leafWidth * 0.95 });
  }
  if (door.state === 'smashed') {
    // The other leaf lies in the doorway, its glass all over the floor.
    const fallenGeometry = new THREE.BoxGeometry(leafWidth, 0.05, door.height);
    geometries.push(fallenGeometry);
    const fallen = new THREE.Mesh(fallenGeometry, sharedLeafFrame());
    fallen.position.set(door.x + leafWidth / 2, ground.floorY + 0.04, frontZ - door.height / 2 - 0.1);
    fallen.rotation.y = 0.15;
    group.add(fallen);
  }

  // The name on the fascia over the door, and on the canopy's front.
  const text = place.name ?? USE_LABELS[place.use] ?? '';
  const texture = text ? signTexture(text, accent, random) : null;
  let signFace: THREE.MeshStandardMaterial | null = null;
  if (texture) {
    const signMaterial = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.7, emissive: 0xffffff, emissiveMap: texture, emissiveIntensity: 0 });
    signFace = signMaterial;
    owned.push(signMaterial);
    const fascia = layout.boxes.find((box) => box.layer === 'shell' && box.tone === 'accent');
    if (fascia) {
      const { bottom, top } = boxSpan(fascia, resolve);
      const width = Math.min(fascia.w, (top - bottom) * (512 / 96));
      const geometry = new THREE.PlaneGeometry(width, top - bottom);
      geometries.push(geometry);
      const sign = new THREE.Mesh(geometry, signMaterial);
      sign.position.set(fascia.x, (bottom + top) / 2, fascia.z + fascia.d / 2 + 0.01);
      group.add(sign);
    }
    if (layout.canopy) {
      const { z, halfWidth, halfDepth, clearance, thickness } = layout.canopy;
      const height = thickness * 0.7;
      const width = Math.min(halfWidth * 2, height * (512 / 96));
      const geometry = new THREE.PlaneGeometry(width, height);
      geometries.push(geometry);
      const sign = new THREE.Mesh(geometry, signMaterial);
      sign.position.set(0, ground.canopyY + clearance + thickness / 2, z + halfDepth + 0.07);
      group.add(sign);
    }
  }

  const tubeColor = new THREE.Color();
  const poolColor = new THREE.Color();
  return {
    group,
    inside,
    leaves,
    setTube(index, level) {
      const slot = tubeSlots[index];
      if (!slot) return;
      tubeColors(level, tubeColor, poolColor);
      const { tubes, pools } = tubeMeshes[slot.mesh];
      tubes.setColorAt(slot.instance, tubeColor);
      pools.setColorAt(slot.instance, poolColor);
    },
    commitTubes() {
      for (const { tubes, pools } of tubeMeshes) {
        if (tubes.instanceColor) tubes.instanceColor.needsUpdate = true;
        if (pools.instanceColor) pools.instanceColor.needsUpdate = true;
      }
    },
    setSearched: loot.setSearched,
    setDetail(distance) {
      inside.visible = distance < INSIDE_REACH;
      for (const pane of panes) pane.visible = distance < INSIDE_REACH;
      for (const leaf of leaves) leaf.object.visible = distance < LEAF_REACH;
    },
    setLootView(night, distance) {
      loot.setView(night, distance);
      if (signFace) signFace.emissiveIntensity = loot.signGlow;
    },
    setCutaway(cut) {
      // Not hidden: hidden, it would stop casting its shadow, and the sun would pour in.
      roofMaterial.colorWrite = !cut;
      roofMaterial.depthWrite = !cut;
      if (roof) roof.renderOrder = cut ? -1 : 0;
      if (ceilingTubes) ceilingTubes.visible = !cut;
    },
    dispose() {
      loot.dispose();
      for (const geometry of geometries) geometry.dispose();
      for (const material of owned) {
        if ('map' in material && material.map instanceof THREE.Texture) material.map.dispose();
        material.dispose();
      }
    },
  };
}

/** How a lit tube looks at `level` (0 dark, 1 full), and the light it throws. */
function tubeColors(level: number, tube: THREE.Color, pool: THREE.Color): void {
  const dead = 0.12;
  tube.setRGB(dead + (TUBE_LIT.r - dead) * level, dead + (TUBE_LIT.g - dead) * level, dead + (TUBE_LIT.b - dead) * level);
  pool.copy(POOL_LIT).multiplyScalar(level * 0.55);
}
