/**
 * The ambient parked cars: the plain GLBs in assets/models/vehicles, drawn sparsely along
 * the roads and drivable like any other car.
 *
 * Unlike gta11's vehicles (gtaVehicleModel.ts) these models carry no Sketchbook markers —
 * no wheel, seat or collision nodes — so their metadata is synthesized from the model's
 * bounding box: one box hull, a generic four-wheel layout with the front axle steered, and
 * a driver's seat with an entrance on the car's left. Everything is normalized to metres
 * and to a forward = +z body frame here, so nothing downstream knows the asset was authored
 * at another scale or facing.
 */
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { gltfLoader } from '@/game/gltfLoaders';
import { box, collider } from '@/physics/types';
import { CAR_COLORS } from '@/world/props/carColors';
import type { WorldRoad } from '@/world/types';
import { rainedOn } from '@/world/render/shaderLighting';
import { liveriesOf, paintCar } from './carPaint';
import { leftoverFuel } from './fuel';
import { readGtaVehicleMetadata, type GtaVehicleMetadata } from './gtaVehicleModel';

export interface TrafficModel {
  /** File name under assets/models/vehicles. */
  file: string;
  /** What the HUD calls it. */
  label: string;
  /** Real-world length, metres, the model is scaled to. */
  length: number;
  /** Forward fraction of length from centre for the driver's seat (default 0.02, mid-cabin). */
  seatForward?: number;
  /** Leftward fraction of width from centre for the driver's seat (default 0.16). */
  seatSide?: number;
  /** Built for this game by scripts/build-90s-cars.mjs: in metres, nose to +z, and marked
   * the way the sedan is, with wheels that turn, a driver's door and its own lamps. */
  authored?: boolean;
  /** An authored car's colours, commonest first; carPaint.ts adds the patched-up ones. */
  colors?: readonly number[];
}

/** Every library model. The garage lists them all; the streets are parked with STREET_MODELS. */
export const TRAFFIC_MODELS: readonly TrafficModel[] = [
  { file: 'car_toyota_ae86.glb', label: 'Toyota AE86', length: 4.2 },
  { file: 'car_volkswagen_golf.glb', label: 'Volkswagen Golf', length: 4.0 },
  { file: 'car_volkswagen_golf2.glb', label: 'Volkswagen Golf II', length: 4.0 },
  { file: 'car_peugeot_504.glb', label: 'Peugeot 504', length: 4.5 },
  { file: 'car_muscle.glb', label: 'Muscle car', length: 4.7 },
  { file: 'car_toyota_carina_1984.glb', label: 'Toyota Carina', length: 4.4 },
  { file: 'car_1984_toyota_carina.glb', label: 'Toyota Carina', length: 4.4 },
  { file: 'car_dmc_delorean_1981.glb', label: 'DeLorean', length: 4.2 },
  { file: 'car_saab_9009_old.glb', label: 'Saab 9009', length: 4.5 },
  { file: 'car_shenmue.glb', label: 'Shenmue car', length: 4.5 },
  { file: 'car_1991_mitsubishi_space_wagon.glb', label: 'Space Wagon', length: 4.5 },
  { file: 'car_rv_toyota.glb', label: 'Toyota RV', length: 5.4 },
  { file: 'rv_generic.glb', label: 'Motorhome', length: 6.0 },
  { file: 'rv_ps1_spec.glb', label: 'Motorhome', length: 5.6 },
  { file: 'bus_sl_red.glb', label: 'SL bus', length: 11.0, seatForward: 0.37, seatSide: 0.24 },
  // Last, because a room names a car by its place in this list (multiplayer/protocol.ts).
  { file: 'car_90s_saloon.glb', label: '90s saloon', length: 4.7, authored: true,
    colors: [CAR_COLORS.navy, CAR_COLORS.white, CAR_COLORS.maroon, CAR_COLORS.silver, CAR_COLORS.green] },
  { file: 'car_90s_estate.glb', label: '90s estate', length: 4.75, authored: true,
    colors: [CAR_COLORS.green, CAR_COLORS.maroon, CAR_COLORS.white, CAR_COLORS.navy, CAR_COLORS.grey] },
  { file: 'car_90s_executive.glb', label: '90s executive', length: 4.82, authored: true,
    colors: [CAR_COLORS.silver, CAR_COLORS.black, CAR_COLORS.navy, CAR_COLORS.maroon, CAR_COLORS.green] },
  { file: 'car_90s_hatch.glb', label: '90s hot hatch', length: 4.02, authored: true,
    colors: [CAR_COLORS.red, CAR_COLORS.black, CAR_COLORS.white, CAR_COLORS.yellow, CAR_COLORS.teal] },
  { file: 'car_90s_coupe.glb', label: '90s coupé', length: 4.48, authored: true,
    colors: [CAR_COLORS.teal, CAR_COLORS.red, CAR_COLORS.black, CAR_COLORS.purple, CAR_COLORS.silver] },
  { file: 'car_90s_compact.glb', label: '90s compact', length: 3.72, authored: true,
    colors: [CAR_COLORS.purple, CAR_COLORS.teal, CAR_COLORS.red, CAR_COLORS.yellow, CAR_COLORS.sky] },
  { file: 'car_saab_900.glb', label: 'Saab 900', length: 4.68, authored: true,
    colors: [CAR_COLORS.black, CAR_COLORS.red, CAR_COLORS.silver, CAR_COLORS.beige, CAR_COLORS.navy] },
  { file: 'car_saab_9000.glb', label: 'Saab 9000', length: 4.64, authored: true,
    colors: [CAR_COLORS.maroon, CAR_COLORS.grey, CAR_COLORS.white, CAR_COLORS.green, CAR_COLORS.blue] },
  { file: 'car_lada_2105.glb', label: 'Lada 2105', length: 4.13, authored: true,
    colors: [CAR_COLORS.beige, CAR_COLORS.orange, CAR_COLORS.white, CAR_COLORS.sky, CAR_COLORS.brown] },
  { file: 'car_lada_2104.glb', label: 'Lada 2104 estate', length: 4.12, authored: true,
    colors: [CAR_COLORS.white, CAR_COLORS.olive, CAR_COLORS.yellow, CAR_COLORS.blue, CAR_COLORS.maroon] },
  { file: 'car_lada_samara.glb', label: 'Lada Samara', length: 4.0, authored: true,
    colors: [CAR_COLORS.red, CAR_COLORS.white, CAR_COLORS.grass, CAR_COLORS.beige, CAR_COLORS.blue] },
  { file: 'car_lada_niva.glb', label: 'Lada Niva', length: 3.72, authored: true,
    colors: [CAR_COLORS.olive, CAR_COLORS.white, CAR_COLORS.orange, CAR_COLORS.red, CAR_COLORS.brown] },
];

/** The models left standing in the streets: the cars of the 90s and the older ones still
 * about then. The rest of the library is the garage's alone. */
export const STREET_MODELS: readonly number[] = TRAFFIC_MODELS.flatMap((model, index) => model.authored ? [index] : []);

/** Models a variant can name. A room carries a car as one number up to 255
 * (multiplayer/protocol.ts): this many models, times the eight liveries of carPaint.ts. */
const VARIANT_MODELS = 32;

/** The number a room knows a library car by. Unpainted it is the model's place in the list,
 * as it was before cars had liveries. */
export function trafficVariantOf(modelIndex: number, paint: number): number {
  return modelIndex + paint * VARIANT_MODELS;
}

/** The car a room's number means; no model for a number this page's library has not got. */
export function trafficOfVariant(variant: number | null): { model: TrafficModel | undefined; paint: number } {
  const value = variant ?? 0;
  return { model: TRAFFIC_MODELS[value % VARIANT_MODELS], paint: Math.floor(value / VARIANT_MODELS) };
}

/**
 * A name for each library model as the garage lists it: its label, with a numeral after a
 * label already used, since two authors' Carinas (and two motorhomes, two buses) would
 * otherwise be two buttons of the same name.
 */
export function libraryModelNames(models: readonly TrafficModel[] = TRAFFIC_MODELS): string[] {
  const seen = new Map<string, number>();
  return models.map((model) => {
    const count = (seen.get(model.label) ?? 0) + 1;
    seen.set(model.label, count);
    return count === 1 ? model.label : `${model.label} ${toRoman(count)}`;
  });
}

/** Human-readable title for an ambient traffic model file, or null if unknown. */
export function trafficModelLabel(modelFile: string | null): string | null {
  if (!modelFile) return null;
  return TRAFFIC_MODELS.find((model) => model.file === modelFile)?.label ?? null;
}

function toRoman(value: number): string {
  return ['', 'I', 'II', 'III', 'IV', 'V'][value] ?? String(value);
}

const urls = import.meta.glob<string>('../../assets/models/vehicles/*.glb', {
  eager: true, query: '?url', import: 'default',
});

/** Road kinds a car may be parked along: the drivable carriageways, not paths or steps. */
const TRAFFIC_ROAD_KINDS = new Set([
  'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service',
  'living_street', 'road',
]);

/**
 * The ambient parked cars: how many stand in the world at once, how
 * near and far from the player they are kept, and how often one is added. Sparse by design:
 * a handful of parked cars along the streets, streamed in and out as the player moves so the
 * body count stays bounded.
 */
export const TRAFFIC_TARGET = 7;
export const TRAFFIC_SPAWN_RADIUS = 170;
export const TRAFFIC_DESPAWN_RADIUS = 240;
export const TRAFFIC_MIN_PLAYER_DISTANCE = 18;
export const TRAFFIC_SPAWN_INTERVAL_MS = 900;
/** How much longer the first car waits once a loaded world has settled. The landmarks and the
 * sedans by the road are let go in that same frame, and are downloads and parses of their own. */
export const TRAFFIC_START_DELAY_MS = 1500;

/** The side of the world the ambient cars are seeded on, in metres. A cell either has a
 * parked car or does not, decided from its coordinates alone, so the same street keeps the
 * same car however the player approaches it. */
export const TRAFFIC_CELL_SIZE = 80;

export function trafficCellKey(cx: number, cz: number): string {
  return `${cx}:${cz}`;
}

/** A stable 32-bit hash of a cell and a salt: the seed for every deterministic choice. */
export function trafficHash(cx: number, cz: number, salt: number): number {
  let h = Math.imul(cx | 0, 0x27d4eb2d) ^ Math.imul(cz | 0, 0x165667b1) ^ Math.imul(salt | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Whether a cell is seeded with a parked car. */
export function trafficCellHasCar(cx: number, cz: number, densityPercent = 28): boolean {
  return trafficHash(cx, cz, 1) % 100 < densityPercent;
}

/** A small deterministic PRNG (mulberry32), so a cell's choices are reproducible. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface TrafficSpot {
  x: number;
  z: number;
  heading: number;
  modelIndex: number;
  /** Which of the model's liveries it is in (carPaint.ts). */
  paint: number;
  /** Litres left in its tank. */
  fuel: number;
  /** Whether a gas can was left in it: one car in SPARE_CAN_ODDS. */
  spareCan: boolean;
}

interface TrafficSegment { ax: number; az: number; ux: number; uz: number; len: number; width: number }

/** Each map's drivable segments by the cell their middle is in. A cell with no spot for a
 * car is asked again every quarter of a second, and each time read every road loaded. */
const segmentsOf = new WeakMap<readonly WorldRoad[], { cell: number; byCell: Map<string, TrafficSegment[]> }>();

function trafficSegments(roads: readonly WorldRoad[], cx: number, cz: number, cell: number): readonly TrafficSegment[] {
  let index = segmentsOf.get(roads);
  if (!index || index.cell !== cell) {
    index = { cell, byCell: new Map() };
    for (const road of roads) {
      if (!TRAFFIC_ROAD_KINDS.has(road.kind) || road.structure === 'tunnel') continue;
      const points = road.points;
      for (let at = 1; at < points.length; at += 1) {
        const a = points[at - 1];
        const b = points[at];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        if (len < 4) continue;
        const key = trafficCellKey(Math.floor((a.x + b.x) / 2 / cell), Math.floor((a.z + b.z) / 2 / cell));
        const segment = { ax: a.x, az: a.z, ux: dx / len, uz: dz / len, len, width: road.width };
        const filed = index.byCell.get(key);
        if (filed) filed.push(segment);
        else index.byCell.set(key, [segment]);
      }
    }
    segmentsOf.set(roads, index);
  }
  return index.byCell.get(trafficCellKey(cx, cz)) ?? [];
}

/** One ambient car in this many has a gas can in it. */
const SPARE_CAN_ODDS = 15;

/**
 * The seeded roadside spot for a cell: a point along a drivable road crossing it, set just
 * off the carriageway, with the model to draw there. Null when no drivable road crosses the
 * cell or the spot falls too near `player`. Pure and deterministic in (roads, cx, cz).
 */
export function resolveTrafficCellSpot(
  roads: readonly WorldRoad[], cx: number, cz: number, player: { x: number; z: number },
  minPlayerDistance: number, cell = TRAFFIC_CELL_SIZE,
): TrafficSpot | null {
  const random = seededRandom(trafficHash(cx, cz, 2));
  const segments = trafficSegments(roads, cx, cz, cell);
  if (!segments.length) return null;
  const segment = segments[Math.floor(random() * segments.length)];
  const along = (0.15 + random() * 0.7) * segment.len;
  const side = random() < 0.5 ? 1 : -1;
  const modelIndex = STREET_MODELS[Math.floor(random() * STREET_MODELS.length)];
  const paint = Math.floor(random() * liveriesOf(TRAFFIC_MODELS[modelIndex]).length);
  const fuel = leftoverFuel(random());
  const spareCan = random() * SPARE_CAN_ODDS < 1;
  const offset = segment.width * 0.5 + 1.1;
  const x = segment.ax + segment.ux * along - segment.uz * offset * side;
  const z = segment.az + segment.uz * along + segment.ux * offset * side;
  if (Math.hypot(x - player.x, z - player.z) < minPlayerDistance) return null;
  // Face along the direction of travel on the right, against it on the left.
  const heading = Math.atan2(segment.ux, segment.uz) + (side < 0 ? Math.PI : 0);
  return { x, z, heading, modelIndex, paint, fuel, spareCan };
}

const templates = new Map<string, Promise<GLTF>>();

/**
 * The library's models come from several sources and three of their material choices draw
 * wrong in this world. Fixed once per template, so every copy shares the result:
 * - Unlit (KHR_materials_unlit) bodies ignore the sun, the shadow map and the night, so
 *   they glow flat at dusk beside every lit car: drawn Lambert, with the same map.
 * - A body exported with alpha BLEND (the Sharan) is sorted as glass and drawn see-through
 *   from most angles: cut out with an alpha test instead, writing depth like a solid.
 * - KHR_materials_pbrSpecularGlossiness is no longer read by three.js, so its colour is
 *   lost and the body draws white (the Shenmue car): its diffuse factor is the colour.
 */
export function fixTrafficMaterial(
  material: THREE.Material, fixed: Map<THREE.Material, THREE.Material> = new Map(),
): THREE.Material {
  const known = fixed.get(material);
  if (known) return known;
  let result: THREE.Material = material;
  if (material instanceof THREE.MeshBasicMaterial) {
    const lit = new THREE.MeshLambertMaterial({
      name: material.name, color: material.color, map: material.map, side: material.side,
      transparent: material.transparent, alphaTest: material.alphaTest, opacity: material.opacity,
      vertexColors: material.vertexColors,
    });
    material.dispose();
    result = lit;
  }
  const specGloss = (material.userData.gltfExtensions as Record<string, { diffuseFactor?: number[] }> | undefined)
    ?.KHR_materials_pbrSpecularGlossiness;
  if (specGloss?.diffuseFactor && 'color' in result && result.color instanceof THREE.Color) {
    const [r, g, b] = specGloss.diffuseFactor;
    result.color.setRGB(r, g, b, THREE.SRGBColorSpace);
  }
  // Transmission triggers a second full-scene render pass in three.js every frame; keep
  // transmissive car glass (Peugeot 504) as plain alpha-blended transparency instead.
  if (result instanceof THREE.MeshPhysicalMaterial && result.transmission > 0) {
    result.transmission = 0;
    result.transparent = true;
    result.opacity = Math.min(result.opacity, 0.35);
    result.depthWrite = false;
  }
  if (result.transparent && result.opacity >= 0.99) {
    result.transparent = false;
    result.alphaTest = Math.max(result.alphaTest, 0.5);
    result.depthWrite = true;
  } else if (result.transparent && result.opacity > 0.35 && !result.userData.tinted) {
    // Dark-tinted GLB glass that is not meant to be (`tinted` in the material's extras) hides the seated driver
    // from outside and dims the cab view; keep it at saloon-window clarity.
    result.opacity = 0.35;
    result.depthWrite = false;
  }
  fixed.set(material, rainedOn(result));
  return result;
}

/** The decoded GLB for a model file, fetched once per session however many are spawned. */
function loadTemplate(file: string): Promise<GLTF> {
  let pending = templates.get(file);
  if (!pending) {
    const url = urls[`../../assets/models/vehicles/${file}`];
    if (!url) return Promise.reject(new Error(`traffic model not bundled: ${file}`));
    pending = gltfLoader().loadAsync(url).then((gltf) => {
      const fixed = new Map<THREE.Material, THREE.Material>();
      gltf.scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = true;
        object.receiveShadow = true;
        object.material = Array.isArray(object.material)
          ? object.material.map((material) => fixTrafficMaterial(material, fixed))
          : fixTrafficMaterial(object.material, fixed);
      });
      return gltf;
    });
    // A failed fetch is not cached: the next spawn tries again.
    pending.catch(() => templates.delete(file));
    templates.set(file, pending);
  }
  return pending;
}

/** A fresh, independent copy of a model's scene. Geometry and materials are shared with the
 * template and every other copy, so removing one disposes nothing. */
export async function instantiateTrafficScene(model: TrafficModel, paint = 0): Promise<THREE.Object3D> {
  const gltf = await loadTemplate(model.file);
  const scene = gltf.scene.clone(true);
  if (model.authored) paintCar(scene, model, paint);
  return scene;
}

export interface PreparedTrafficScene {
  scene: THREE.Object3D;
  metadata: GtaVehicleMetadata;
  length: number;
  width: number;
  height: number;
  /** The model's own wheel nodes, wrapped so they can spin and steer. Empty for the models
   * whose wheels are part of the body mesh (all but the DeLorean, the Shenmue and the SL bus). */
  visualWheels: VisualWheel[];
}

/** A wheel node lifted out of the model into a pivot at its own hub, so the pivot can be
 * turned without moving the wheel off the car. `axis` is the axle in the model's local
 * space (its wheel's smallest bounding-box extent); `bodyHub` is the hub in the body frame,
 * for matching it to the nearest physics wheel. */
export interface VisualWheel {
  pivot: THREE.Group;
  axis: THREE.Vector3;
  bodyHub: THREE.Vector3;
  steered: boolean;
}

/** The tyre radius of every library model's synthesized gear, metres: a saloon's, which
 * gtaVehicles.ts gives the traffic gear too. */
export const TRAFFIC_WHEEL_RADIUS = 0.34;
/** The least gap under a library model's hull, metres: about a saloon's sill. */
const HULL_CLEARANCE = 0.18;
/** How far the authored cars' collision floor is raised off their sills, metres. */
const SILL_LIFT = 0.2;

/** How far the seated walker's head rises over the seat, metres: measured on the diver (the
 * default body, every body is scaled to the same 1.75 m) in the driving pose, 1.0 m. */
export const SEATED_HEAD_HEIGHT = 1.0;
/** Clearance kept between that head and the roof. */
const SEATED_HEADROOM = 0.06;

const _box = new THREE.Box3();
const _size = new THREE.Vector3();
const _center = new THREE.Vector3();

export interface TrafficSceneOptions {
  seatForward?: number;
  seatSide?: number;
}

export function prepareTrafficModel(root: THREE.Object3D, model: TrafficModel): PreparedTrafficScene {
  if (model.authored) return prepareAuthoredScene(root);
  return prepareTrafficScene(root, model.length, {
    seatForward: model.seatForward,
    seatSide: model.seatSide,
  });
}

/** A car built for this game is already in metres in the body's frame: its markers are read
 * as the sedan's are, and nothing about it is guessed. */
function prepareAuthoredScene(root: THREE.Object3D): PreparedTrafficScene {
  _box.setFromObject(root).getSize(_size);
  const metadata = readGtaVehicleMetadata(root, 1);
  // The hull is modelled to the sills. Driven on real ground that is a belly to beach on: the
  // nose met every bank and kerb before the wheels had begun to climb it.
  const [body] = metadata.colliders;
  if (body?.shape.kind === 'box') {
    body.shape.halfExtents.y -= SILL_LIFT / 2;
    body.offset.y += SILL_LIFT / 2;
  }
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    // Glass that cast a shadow left the cabin and its driver black by day, and the lenses
    // lie on bodywork that already casts one: both are draws the shadow map can do without.
    const glass = !Array.isArray(object.material) && object.material.transparent;
    if (glass || object.userData.data === 'lamp') object.castShadow = false;
  });
  return { scene: root, metadata, length: _size.z, width: _size.x, height: _size.y, visualWheels: [] };
}

/**
 * Normalizes a fresh model scene to metres in a forward = +z body frame and synthesizes its
 * drivable metadata from the bounding box. Mutates and returns the scene.
 */
export function prepareTrafficScene(
  root: THREE.Object3D,
  targetLength: number,
  options: TrafficSceneOptions = {},
): PreparedTrafficScene {
  root.updateMatrixWorld(true);
  _box.setFromObject(root);
  _box.getSize(_size);
  // Author-agnostic: make the longest horizontal axis the length (z), so the axles and seat
  // line up with the way the car is drawn, whichever way the source faced.
  if (_size.x > _size.z) {
    root.rotation.y += Math.PI / 2;
    root.updateMatrixWorld(true);
    _box.setFromObject(root);
    _box.getSize(_size);
  }
  const scale = targetLength / Math.max(_size.z, 1e-3);
  root.scale.multiplyScalar(scale);
  root.updateMatrixWorld(true);
  _box.setFromObject(root);
  _box.getCenter(_center);
  // Centred over the body's origin, which is its centre of mass: the motorhomes were
  // authored with the origin at the back bumper, and with the mass there one sat back on
  // its tail and could not be driven.
  root.position.x -= _center.x;
  root.position.z -= _center.z;
  root.updateMatrixWorld(true);
  _box.setFromObject(root);
  _box.getSize(_size);
  _box.getCenter(_center);

  const length = _size.z;
  const width = _size.x;
  const height = _size.y;
  const bottom = _box.min.y;

  // One box hull, inset a little so the drawn bodywork is what shows and the collider does
  // not snag on a mirror or a wing. Its floor is kept a sill's height off the road: a hull
  // reaching nearly to the tyres' contact patch settled onto the ground once the springs
  // took the weight of a tall body, and a motorhome or a bus sat on its belly going nowhere.
  const hullBottom = bottom + Math.max(height * 0.05, HULL_CLEARANCE);
  const hullTop = _box.max.y - height * 0.05;
  const colliders = [collider(
    box(width * 0.5 * 0.86, (hullTop - hullBottom) / 2, length * 0.5 * 0.94),
    new THREE.Vector3(_center.x, (hullTop + hullBottom) / 2, _center.z),
  )];

  // A generic four-wheel layout on the bounding box; the front axle steers. The hubs are a
  // tyre's radius off the model's floor, and the gear (gtaVehicles.ts) holds a hub where it
  // is at rest, so every model stands on the road at its own floor, however tall.
  const hubY = bottom + TRAFFIC_WHEEL_RADIUS;
  const track = width * 0.42;
  const frontAxle = _center.z + length * 0.3;
  const rearAxle = _center.z - length * 0.3;
  const wheels = [
    { node: new THREE.Object3D(), position: new THREE.Vector3(-track, hubY, frontAxle), steered: true },
    { node: new THREE.Object3D(), position: new THREE.Vector3(track, hubY, frontAxle), steered: true },
    { node: new THREE.Object3D(), position: new THREE.Vector3(-track, hubY, rearAxle), steered: false },
    { node: new THREE.Object3D(), position: new THREE.Vector3(track, hubY, rearAxle), steered: false },
  ];

  // The driver sits on the car's left (+x is left of forward in this world), with an
  // entrance just outside that side. No door: these models carry no animated one.
  // The seat sits as high as it can with the walker's head under the roof: these models
  // are closed shells at real size, a hatchback 1.4 m tall, and a seat at the middle of the
  // box put the seated rider's head 0.4 m through it. Kept between a fifth and a third of
  // the height, so a bus's driver does not sit on its roofline nor a coupé's in the road.
  const top = _box.max.y;
  const seatY = THREE.MathUtils.clamp(
    top - SEATED_HEAD_HEIGHT - SEATED_HEADROOM, bottom + height * 0.2, bottom + height * 0.34,
  );
  const seatZ = _center.z + length * (options.seatForward ?? 0.02);
  const seatX = width * (options.seatSide ?? 0.16);
  const identity = new THREE.Quaternion();
  const seat = {
    name: 'driver',
    position: new THREE.Vector3(seatX, seatY, seatZ),
    quaternion: identity.clone(),
    driver: true,
    entrances: [{
      name: 'door',
      position: new THREE.Vector3(width * 0.5 + 0.2, seatY - height * 0.12, seatZ),
      quaternion: identity.clone(),
    }],
    door: null,
  };

  const metadata: GtaVehicleMetadata = {
    seats: [seat],
    colliders,
    wheels,
    rotors: [],
    leftAileron: null,
    rightAileron: null,
    elevators: [],
    rudder: null,
    hullBottom: bottom,
  };

  // The models that carry their own wheel nodes (the DeLorean, the Shenmue and the SL bus) get them
  // wrapped in a pivot at the hub, so they can spin and the front pair steer. The rest draw
  // their wheels as part of the body mesh and have none.
  const visualWheels: VisualWheel[] = [];
  const wheelNodes: THREE.Object3D[] = [];
  root.traverse((node) => {
    if (node instanceof THREE.Mesh || node.children.length === 0) return;
    if (!/wheel/i.test(node.name) || /^i_wheel/i.test(node.name)) return;
    wheelNodes.push(node);
  });
  for (const node of wheelNodes) {
    const wheelBox = new THREE.Box3().setFromObject(node);
    const hubWorld = wheelBox.getCenter(new THREE.Vector3());
    const size = wheelBox.getSize(new THREE.Vector3());
    const hubLocal = root.worldToLocal(hubWorld.clone());
    const pivot = new THREE.Group();
    pivot.name = `${node.name}:pivot`;
    pivot.position.copy(hubLocal);
    root.add(pivot);
    // `attach` keeps the wheel's world transform, so it stays exactly where it was while the
    // pivot, at the hub, can now be turned to spin it about its own axle.
    pivot.attach(node);
    visualWheels.push({
      pivot,
      axis: size.x <= size.z ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1),
      bodyHub: hubWorld,
      steered: hubLocal.z > 0,
    });
  }

  return { scene: root, metadata, length, width, height, visualWheels };
}