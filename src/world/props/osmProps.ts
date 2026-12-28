/**
 * OSM2World-style instanced street props from OpenFreeMap POIs (bollards, barriers,
 * recycling containers, picnic tables, monuments, playground frames, EV chargers,
 * information signs, shelters) plus deterministic low-poly parked cars on parking areas.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { pointInFootprint } from '@/world/geo';
import { INSPECTION_USER_DATA_KEY, sanitizeInspectionProperties, type WorldInspectionRecord } from '@/world/inspection';
import { minAreaOrientedRect, polygonArea } from '@/world/orientedRect';
import { isInAnyWater, isInsideAnyBuilding, isPointOnAnyRoad } from '@/world/roads/roadClearance';
import { stableNumber } from '@/world/terrain/terrain';
import type { LocalPoint, WorldArea, WorldBuilding, WorldData, WorldObject, WorldRoad } from '@/world/types';
import { CAR_COLORS } from './carColors';
import { parkedCarGeometry } from './parkedCarMesh';
import type { PavementOccupancy } from './pavementOccupancy';
import { objectYaw } from './streetFurniture';
import { withWear } from '@/world/render/wear';

const PLAYGROUND_ACCENT_COLORS: readonly number[] = [
  0xd96b27, // burnt orange
  0xc24236, // Nordic red
  0xd99b26, // ochre yellow
  0x34699a, // cobalt blue
  0x3e8259, // leaf green
  0xa6466d, // berry
];

export interface OsmPropDefinition {
  kinds: readonly string[];
  part?: string;
  geometry: () => THREE.BufferGeometry;
  color: number;
  roughness?: number;
  y: number;
}

/** Instanced geometry recipes for outdoor OpenFreeMap POI street props. */
const OSM_PROP_DEFINITIONS: readonly OsmPropDefinition[] = [
  // Bollard: dark steel post + silver reflective collar
  { kinds: ['bollard'], geometry: () => new THREE.CylinderGeometry(0.08, 0.09, 0.9, 8), color: 0x2e3438, y: 0.45 },
  { kinds: ['bollard'], part: 'band', geometry: () => new THREE.CylinderGeometry(0.085, 0.085, 0.14, 8), color: 0xd9dde0, roughness: 0.35, y: 0.72 },
  // Cycle barrier / gate / lift gate: twin posts + horizontal crossbar
  { kinds: ['cycle_barrier', 'gate', 'lift_gate'], geometry: () => new THREE.BoxGeometry(1.7, 0.08, 0.08), color: 0xd04a32, y: 0.88 },
  { kinds: ['cycle_barrier', 'gate', 'lift_gate'], part: 'posts', geometry: () => new THREE.BoxGeometry(1.55, 0.92, 0.1), color: 0x454c52, y: 0.46 },
  // Recycling bank: Swedish green & blue cylindrical containers
  { kinds: ['recycling'], geometry: () => new THREE.CylinderGeometry(0.55, 0.62, 1.45, 10).translate(-0.68, 0, 0), color: 0x3b6e52, y: 0.725 },
  { kinds: ['recycling'], part: 'alt', geometry: () => new THREE.CylinderGeometry(0.55, 0.62, 1.45, 10).translate(0.68, 0, 0), color: 0x3a6484, y: 0.725 },
  // Information board: twin posts + map panel
  { kinds: ['information'], geometry: () => new THREE.BoxGeometry(1.25, 0.95, 0.09), color: 0xe2dccb, y: 1.45 },
  { kinds: ['information'], part: 'frame', geometry: () => new THREE.BoxGeometry(1.36, 1.95, 0.06), color: 0x3a4044, y: 0.975 },
  // Picnic table & BBQ area: timber tabletop + twin benches + support legs
  { kinds: ['picnic_site', 'bbq'], geometry: () => new THREE.BoxGeometry(1.9, 0.1, 0.78), color: 0x866242, y: 0.74 },
  { kinds: ['picnic_site', 'bbq'], part: 'benches', geometry: () => new THREE.BoxGeometry(1.9, 0.09, 1.55), color: 0x7c593b, y: 0.44 },
  { kinds: ['picnic_site', 'bbq'], part: 'legs', geometry: () => new THREE.BoxGeometry(1.4, 0.72, 0.95), color: 0x3c403e, y: 0.36 },
  // Monument: stone plinth + tapered bronze obelisk
  { kinds: ['monument'], geometry: () => new THREE.BoxGeometry(1.5, 0.7, 1.5), color: 0x8f8a80, y: 0.35 },
  { kinds: ['monument'], part: 'shaft', geometry: () => new THREE.CylinderGeometry(0.24, 0.42, 2.7, 6), color: 0x5d6962, roughness: 0.6, y: 2.05 },
  // Playground: timber climbing tower (posts + deck + roof) + bright slide accent
  {
    kinds: ['playground'],
    geometry: () => {
      const parts = [
        new THREE.BoxGeometry(0.16, 2.2, 0.16).translate(-0.7, 1.1, -0.7),
        new THREE.BoxGeometry(0.16, 2.2, 0.16).translate(0.7, 1.1, -0.7),
        new THREE.BoxGeometry(0.16, 2.2, 0.16).translate(-0.7, 1.1, 0.7),
        new THREE.BoxGeometry(0.16, 2.2, 0.16).translate(0.7, 1.1, 0.7),
        new THREE.BoxGeometry(1.6, 0.14, 1.6).translate(0, 1.15, 0),
        new THREE.BoxGeometry(1.75, 0.12, 1.75).translate(0, 2.25, 0),
      ];
      const merged = mergeGeometries(parts, false) ?? new THREE.BoxGeometry(1.6, 1.85, 1.6);
      for (const p of parts) p.dispose();
      return merged;
    },
    color: 0x8e6b47,
    y: 0,
  },
  {
    kinds: ['playground'],
    part: 'accent',
    geometry: () => new THREE.BoxGeometry(0.68, 0.1, 2.1).rotateX(0.55).translate(0, 0.62, 1.45),
    color: 0xd96b27,
    roughness: 0.45,
    y: 0,
  },
  // EV charging station: slim dark pedestal + cyan indicator strip
  { kinds: ['charging_station'], geometry: () => new THREE.BoxGeometry(0.42, 1.45, 0.28), color: 0x2c333a, roughness: 0.55, y: 0.725 },
  { kinds: ['charging_station'], part: 'accent', geometry: () => new THREE.BoxGeometry(0.32, 0.22, 0.3), color: 0x4cc4c9, roughness: 0.3, y: 1.2 },
  // Outdoor shelter: timber posts + pitched roof slab
  { kinds: ['shelter'], geometry: () => new THREE.BoxGeometry(3.2, 0.2, 2.4), color: 0x5c4738, y: 2.35 },
  { kinds: ['shelter'], part: 'posts', geometry: () => new THREE.BoxGeometry(2.8, 2.25, 2.0), color: 0x7a5c42, y: 1.125 },
];

/** Builds instanced meshes for mapped outdoor OSM2World POI props in `objects`. */
export function appendOsmPropInstances(
  group: THREE.Group,
  objects: readonly WorldObject[],
  source: WorldData['source'],
  groundAt: (x: number, z: number) => number,
): number {
  let addedObjects = 0;
  const counted = new Set<string>();
  const matrix = new THREE.Matrix4();

  for (const def of OSM_PROP_DEFINITIONS) {
    const matching = objects.filter((object) => def.kinds.includes(object.kind));
    if (!matching.length) continue;
    for (const object of matching) {
      if (!counted.has(object.id)) {
        counted.add(object.id);
        addedObjects += 1;
      }
    }
    const geometry = def.geometry();
    const usesInstanceAccent = def.kinds[0] === 'playground' && def.part === 'accent';
    const material = withWear(new THREE.MeshStandardMaterial({
      color: usesInstanceAccent ? 0xffffff : def.color,
      roughness: def.roughness ?? 0.85,
    }), { foot: -def.y });
    const mesh = new THREE.InstancedMesh(geometry, material, matching.length);
    mesh.name = `world:objects:${def.kinds[0]}${def.part ? `:${def.part}` : ''}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    matching.forEach((object, index) => {
      matrix.makeRotationY(objectYaw(object));
      matrix.setPosition(object.point.x, groundAt(object.point.x, object.point.z) + def.y, object.point.z);
      mesh.setMatrixAt(index, matrix);
      if (def.kinds[0] === 'playground' && def.part === 'accent') {
        const c = PLAYGROUND_ACCENT_COLORS[Math.floor(stableNumber(`${object.id}:pg-color`) * PLAYGROUND_ACCENT_COLORS.length) % PLAYGROUND_ACCENT_COLORS.length];
        mesh.setColorAt(index, new THREE.Color(c));
      }
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.userData[INSPECTION_USER_DATA_KEY] = matching.map((object) => ({
      id: object.id,
      category: 'object',
      title: object.kind.replaceAll('_', ' '),
      source,
      properties: sanitizeInspectionProperties({ kind: object.kind, ...object.properties }),
    } satisfies WorldInspectionRecord));
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
  }
  return addedObjects;
}

export interface ParkedCarPlacement {
  id: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  color: number;
}

const PARKING_AREA_KINDS = new Set(['parking', 'garages']);
const MAX_PARKED_CARS = 48;
const CAR_BAY_WIDTH = 2.75;
const CAR_ROW_SPACING = 16;
const CAR_CLEAR_RADIUS = 1.9;

/** What the still cars are painted in: the same paints as the ones in the streets. */
const PARKED_CAR_COLORS: readonly number[] = Object.values(CAR_COLORS);

export interface ParkedCarContext {
  parks: readonly WorldArea[];
  objects: readonly WorldObject[];
  roads: WorldRoad[];
  buildings: WorldBuilding[];
  water: readonly WorldArea[];
  anchor: LocalPoint;
  radius: number;
  groundAt: (x: number, z: number) => number;
  occupancy?: PavementOccupancy;
  limit?: number;
}

/**
 * Deterministically places static low-poly parked cars inside mapped `parking` / `garages`
 * polygons and around outdoor `parking` POIs, keeping clear of roads, buildings, water,
 * and already-occupied pavement furniture.
 */
export function placeParkedCars(context: ParkedCarContext): ParkedCarPlacement[] {
  const limit = context.limit ?? MAX_PARKED_CARS;
  if (limit <= 0) return [];
  const radiusSq = context.radius * context.radius;
  const placements: ParkedCarPlacement[] = [];

  const tryPlace = (id: string, x: number, z: number, yaw: number): boolean => {
    if (placements.length >= limit) return false;
    const dx = x - context.anchor.x;
    const dz = z - context.anchor.z;
    if (dx * dx + dz * dz > radiusSq) return false;
    if (context.occupancy && !context.occupancy.isClear(x, z, CAR_CLEAR_RADIUS, 1.5)) return false;
    if (isPointOnAnyRoad(x, z, context.roads, 1.8)) return false;
    if (isInsideAnyBuilding(x, z, context.buildings)) return false;
    if (isInAnyWater(x, z, context.water)) return false;
    for (const placed of placements) {
      if (Math.hypot(placed.x - x, placed.z - z) < 3.1) return false;
    }
    const colorIndex = Math.floor(stableNumber(`${id}:color`) * PARKED_CAR_COLORS.length);
    const flipped = stableNumber(`${id}:flip`) < 0.5 ? Math.PI : 0;
    placements.push({
      id,
      x,
      y: context.groundAt(x, z),
      z,
      yaw: yaw + flipped,
      color: PARKED_CAR_COLORS[colorIndex],
    });
    context.occupancy?.occupy(x, z, CAR_CLEAR_RADIUS, 'parked-car', { top: 1.5 });
    return true;
  };

  for (const area of context.parks) {
    if (placements.length >= limit) break;
    if (!PARKING_AREA_KINDS.has(area.kind) && !(area.cover && PARKING_AREA_KINDS.has(area.cover))) continue;
    const outer = area.rings[0];
    if (!outer || outer.length < 3) continue;
    if (polygonArea(outer) < 60) continue;
    const rect = minAreaOrientedRect(outer);
    const dx = rect.center.x - context.anchor.x;
    const dz = rect.center.z - context.anchor.z;
    const reach = context.radius + Math.hypot(rect.halfWidth, rect.halfDepth);
    if (dx * dx + dz * dz > reach * reach) continue;

    const widthIsLong = rect.halfWidth >= rect.halfDepth;
    const halfLong = widthIsLong ? rect.halfWidth : rect.halfDepth;
    const halfSpan = widthIsLong ? rect.halfDepth : rect.halfWidth;
    const cos = Math.cos(rect.angle);
    const sin = Math.sin(rect.angle);
    const alongX = widthIsLong ? cos : -sin;
    const alongZ = widthIsLong ? sin : cos;
    const acrossX = -alongZ;
    const acrossZ = alongX;
    // Cars park perpendicular to the driving aisle along the lot's long axis.
    const carYaw = Math.atan2(acrossZ, acrossX);

    const bays = Math.min(18, Math.floor((halfLong * 2 - 3) / CAR_BAY_WIDTH));
    const rows = Math.max(1, Math.min(4, Math.floor((halfSpan * 2 - 2) / CAR_ROW_SPACING) + 1));
    for (let row = 0; row < rows && placements.length < limit; row += 1) {
      const v = rows === 1 ? 0 : -halfSpan + 3.2 + (row / (rows - 1)) * Math.max(0, halfSpan * 2 - 6.4);
      for (let bay = 0; bay < bays && placements.length < limit; bay += 1) {
        const slotId = `${area.id}:car:${row}:${bay}`;
        // Leave roughly half the bays empty so lots read naturally, never solid blocks.
        if (stableNumber(`${slotId}:occ`) > 0.48) continue;
        const u = -halfLong + 2.5 + bay * CAR_BAY_WIDTH;
        const x = rect.center.x + alongX * u + acrossX * v;
        const z = rect.center.z + alongZ * u + acrossZ * v;
        if (!pointInFootprint({ x, z }, area.rings)) continue;
        tryPlace(slotId, x, z, carYaw);
      }
    }
  }

  // Fallback for outdoor parking POIs that have no mapped parking polygon around them.
  for (const object of context.objects) {
    if (placements.length >= limit) break;
    if (object.kind !== 'parking') continue;
    const dx = object.point.x - context.anchor.x;
    const dz = object.point.z - context.anchor.z;
    if (dx * dx + dz * dz > radiusSq) continue;
    const baseYaw = stableNumber(`${object.id}:yaw`) * Math.PI;
    const cos = Math.cos(baseYaw);
    const sin = Math.sin(baseYaw);
    for (const offset of [-CAR_BAY_WIDTH, 0, CAR_BAY_WIDTH]) {
      const slotId = `${object.id}:bay:${offset}`;
      if (stableNumber(`${slotId}:occ`) > 0.55) continue;
      tryPlace(slotId, object.point.x - sin * offset, object.point.z + cos * offset, baseYaw);
    }
  }

  return placements;
}

/** The still cars as two instanced draws, paintwork and trim (parkedCarMesh.ts). */
export function createParkedCarInstances(cars: readonly ParkedCarPlacement[]): THREE.Group | null {
  if (!cars.length) return null;
  const group = new THREE.Group();
  group.name = 'world:parked-cars';
  const geometry = parkedCarGeometry();

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0.1 });
  const bodies = new THREE.InstancedMesh(geometry.body, bodyMat, cars.length);
  bodies.name = 'world:parked-cars:body';
  bodies.castShadow = true;
  bodies.receiveShadow = true;

  const trimMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.5, metalness: 0.1 });
  const trims = new THREE.InstancedMesh(geometry.trim, trimMat, cars.length);
  trims.name = 'world:parked-cars:trim';

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const unit = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  cars.forEach((car, index) => {
    quat.setFromAxisAngle(up, -car.yaw);
    matrix.compose(pos.set(car.x, car.y, car.z), quat, unit);
    bodies.setMatrixAt(index, matrix);
    trims.setMatrixAt(index, matrix);
    bodies.setColorAt(index, color.setHex(car.color));
  });

  bodies.instanceMatrix.needsUpdate = true;
  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  trims.instanceMatrix.needsUpdate = true;
  group.add(bodies, trims);
  return group;
}

export type PlaygroundEquipmentKind = 'tower' | 'swings' | 'seesaw' | 'sandbox';

export interface PlaygroundEquipmentPlacement {
  id: string;
  kind: PlaygroundEquipmentKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  accentColor: number;
}

const PLAYGROUND_KINDS: readonly PlaygroundEquipmentKind[] = ['tower', 'swings', 'seesaw', 'sandbox'];
const PLAYGROUND_SPACING = 4.6;
const MAX_PLAYGROUND_ITEMS_PER_AREA = 5;
const MAX_PLAYGROUND_ITEMS = 72;
const PLAYGROUND_CLEAR_RADIUS = 1.9;
/** Metres from a playground's edge to the middle of what stands in it: clear of the fence just
 * inside the edge (parkFences.ts), which it gives way to, with its place shifted at random. */
const PLAYGROUND_EDGE_MARGIN = 3.4;

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false) ?? new THREE.BoxGeometry(1, 1, 1);
  for (const part of parts) part.dispose();
  return merged;
}

// The same few dozen boxes for a kind every time, merged once: built per street rebuild
// they were a 20ms slice. A rebuild's dispose only releases a geometry's GPU buffers, which
// three uploads again the next time one is drawn, so the merged geometry outlives it.
const playgroundGeometries = new Map<PlaygroundEquipmentKind, { frame: THREE.BufferGeometry; accent: THREE.BufferGeometry }>();

function playgroundGeometriesFor(kind: PlaygroundEquipmentKind): { frame: THREE.BufferGeometry; accent: THREE.BufferGeometry } {
  let built = playgroundGeometries.get(kind);
  if (!built) playgroundGeometries.set(kind, built = buildPlaygroundGeometries(kind));
  return built;
}

function buildPlaygroundGeometries(kind: PlaygroundEquipmentKind): { frame: THREE.BufferGeometry; accent: THREE.BufferGeometry } {
  switch (kind) {
    case 'tower':
      return {
        frame: mergeParts([
          new THREE.BoxGeometry(0.16, 2.2, 0.16).translate(-0.7, 1.1, -0.7),
          new THREE.BoxGeometry(0.16, 2.2, 0.16).translate(0.7, 1.1, -0.7),
          new THREE.BoxGeometry(0.16, 2.2, 0.16).translate(-0.7, 1.1, 0.7),
          new THREE.BoxGeometry(0.16, 2.2, 0.16).translate(0.7, 1.1, 0.7),
          new THREE.BoxGeometry(1.6, 0.14, 1.6).translate(0, 1.15, 0),
          new THREE.BoxGeometry(1.75, 0.12, 1.75).translate(0, 2.25, 0),
        ]),
        accent: mergeParts([
          new THREE.BoxGeometry(0.68, 0.1, 2.1).rotateX(0.55).translate(0, 0.62, 1.45),
          new THREE.BoxGeometry(1.85, 0.16, 1.85).translate(0, 2.36, 0),
        ]),
      };
    case 'swings':
      return {
        frame: mergeParts([
          new THREE.CylinderGeometry(0.06, 0.07, 2.4, 6).rotateZ(0.24).translate(-1.3, 1.15, -0.28),
          new THREE.CylinderGeometry(0.06, 0.07, 2.4, 6).rotateZ(-0.24).translate(-1.3, 1.15, 0.28),
          new THREE.CylinderGeometry(0.06, 0.07, 2.4, 6).rotateZ(0.24).translate(1.3, 1.15, -0.28),
          new THREE.CylinderGeometry(0.06, 0.07, 2.4, 6).rotateZ(-0.24).translate(1.3, 1.15, 0.28),
          new THREE.CylinderGeometry(0.07, 0.07, 2.8, 6).rotateZ(Math.PI / 2).translate(0, 2.25, 0),
        ]),
        accent: mergeParts([
          new THREE.BoxGeometry(0.45, 0.07, 0.28).translate(-0.52, 0.52, 0),
          new THREE.BoxGeometry(0.45, 0.07, 0.28).translate(0.52, 0.52, 0),
        ]),
      };
    case 'seesaw':
      return {
        frame: mergeParts([
          new THREE.BoxGeometry(0.32, 0.48, 0.45).translate(0, 0.24, 0),
          new THREE.BoxGeometry(0.1, 0.22, 0.26).translate(-0.95, 0.65, 0),
          new THREE.BoxGeometry(0.1, 0.22, 0.26).translate(0.95, 0.42, 0),
        ]),
        accent: new THREE.BoxGeometry(2.6, 0.1, 0.34).rotateZ(-0.14).translate(0, 0.5, 0),
      };
    case 'sandbox':
      return {
        frame: mergeParts([
          new THREE.BoxGeometry(2.3, 0.26, 0.16).translate(0, 0.13, -1.07),
          new THREE.BoxGeometry(2.3, 0.26, 0.16).translate(0, 0.13, 1.07),
          new THREE.BoxGeometry(0.16, 0.26, 2.0).translate(-1.07, 0.13, 0),
          new THREE.BoxGeometry(0.16, 0.26, 2.0).translate(1.07, 0.13, 0),
        ]),
        accent: mergeParts([
          new THREE.BoxGeometry(1.98, 0.14, 1.98).translate(0, 0.07, 0),
          new THREE.BoxGeometry(0.46, 0.48, 0.34).translate(0.45, 0.38, 0.35),
        ]),
      };
  }
}

/** Whether a ring's box lies wholly past `radius` of `anchor`. Asked before a playground's
 * rectangle is fitted: every one in the snapshot was fitted for each street layer. */
function outsideRadius(ring: readonly LocalPoint[], anchor: LocalPoint, radius: number): boolean {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const { x, z } of ring) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  const dx = Math.max(minX - anchor.x, 0, anchor.x - maxX);
  const dz = Math.max(minZ - anchor.z, 0, anchor.z - maxZ);
  return dx * dx + dz * dz > radius * radius;
}

/**
 * Places varied, non-overlapping playground equipment inside mapped `playground` polygons
 * within `radius` of `anchor`.
 */
export function placePlaygroundEquipment(context: ParkedCarContext): PlaygroundEquipmentPlacement[] {
  const limit = context.limit ?? MAX_PLAYGROUND_ITEMS;
  const radiusSq = context.radius * context.radius;
  const placements: PlaygroundEquipmentPlacement[] = [];

  for (const area of context.parks) {
    if (placements.length >= limit) break;
    if (area.kind !== 'playground') continue;
    const outer = area.rings[0];
    if (!outer || outer.length < 3 || outsideRadius(outer, context.anchor, context.radius) || polygonArea(outer) < 12) continue;

    const rect = minAreaOrientedRect(outer);
    const alongX = Math.cos(rect.angle);
    const alongZ = Math.sin(rect.angle);
    const acrossX = -alongZ;
    const acrossZ = alongX;

    const halfW = Math.max(0, rect.halfWidth - PLAYGROUND_EDGE_MARGIN);
    const halfH = Math.max(0, rect.halfDepth - PLAYGROUND_EDGE_MARGIN);
    let areaCount = 0;

    for (let u = -halfW; u <= halfW + 0.01 && areaCount < MAX_PLAYGROUND_ITEMS_PER_AREA; u += PLAYGROUND_SPACING) {
      for (let v = -halfH; v <= halfH + 0.01 && areaCount < MAX_PLAYGROUND_ITEMS_PER_AREA; v += PLAYGROUND_SPACING) {
        if (placements.length >= limit) break;
        const slotId = `${area.id}:${Math.round(u * 10)}:${Math.round(v * 10)}`;
        // In a narrow one the middle is the only place clear of both sides.
        const jitterU = halfW > 0 ? (stableNumber(`${slotId}:ju`) - 0.5) * 1.1 : 0;
        const jitterV = halfH > 0 ? (stableNumber(`${slotId}:jv`) - 0.5) * 1.1 : 0;
        const x = rect.center.x + alongX * (u + jitterU) + acrossX * (v + jitterV);
        const z = rect.center.z + alongZ * (u + jitterU) + acrossZ * (v + jitterV);
        const dx = x - context.anchor.x;
        const dz = z - context.anchor.z;
        if (dx * dx + dz * dz > radiusSq) continue;
        if (!pointInFootprint({ x, z }, area.rings)) continue;
        if (context.water.length && isInAnyWater(x, z, context.water)) continue;
        if (context.roads.length && isPointOnAnyRoad(x, z, context.roads, PLAYGROUND_CLEAR_RADIUS)) continue;
        if (context.buildings.length && isInsideAnyBuilding(x, z, context.buildings)) continue;
        if (context.occupancy && !context.occupancy.isClear(x, z, PLAYGROUND_CLEAR_RADIUS, 2.3)) continue;

        const kindIndex = (areaCount + Math.floor(stableNumber(`${slotId}:kind`) * PLAYGROUND_KINDS.length)) % PLAYGROUND_KINDS.length;
        const kind = PLAYGROUND_KINDS[kindIndex];
        const yaw = rect.angle + Math.floor(stableNumber(`${slotId}:rot`) * 4) * (Math.PI / 2);
        const accentColor = PLAYGROUND_ACCENT_COLORS[
          Math.floor(stableNumber(`${slotId}:col`) * PLAYGROUND_ACCENT_COLORS.length) % PLAYGROUND_ACCENT_COLORS.length
        ];

        if (context.occupancy) {
          context.occupancy.occupy(x, z, PLAYGROUND_CLEAR_RADIUS, 'object', { top: 2.3 });
        }
        placements.push({
          id: slotId,
          kind,
          x,
          y: context.groundAt(x, z),
          z,
          yaw,
          accentColor,
        });
        areaCount += 1;
      }
    }
  }

  return placements;
}

/** Builds instanced meshes for playground equipment placed across `playground` areas. */
export function createPlaygroundEquipmentInstances(
  items: readonly PlaygroundEquipmentPlacement[],
): THREE.Group | null {
  if (!items.length) return null;
  const group = new THREE.Group();
  group.name = 'world:playgrounds';

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const unit = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  for (const kind of PLAYGROUND_KINDS) {
    const batch = items.filter((item) => item.kind === kind);
    if (!batch.length) continue;

    const { frame, accent } = playgroundGeometriesFor(kind);
    const frameMat = withWear(new THREE.MeshStandardMaterial({ color: 0x8e6b47, roughness: 0.88 }), { foot: 0 });
    const accentMat = withWear(new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: kind === 'sandbox' ? 0.85 : 0.45,
    }));

    const frames = new THREE.InstancedMesh(frame, frameMat, batch.length);
    frames.name = `world:playgrounds:${kind}:frame`;
    frames.castShadow = true;
    frames.receiveShadow = true;

    const accents = new THREE.InstancedMesh(accent, accentMat, batch.length);
    accents.name = `world:playgrounds:${kind}:accent`;
    accents.castShadow = true;
    accents.receiveShadow = true;

    batch.forEach((item, index) => {
      quat.setFromAxisAngle(up, -item.yaw);
      pos.set(item.x, item.y, item.z);
      matrix.compose(pos, quat, unit);
      frames.setMatrixAt(index, matrix);
      accents.setMatrixAt(index, matrix);
      accents.setColorAt(index, color.setHex(item.kind === 'sandbox' ? 0xd9c79c : item.accentColor));
    });

    frames.instanceMatrix.needsUpdate = true;
    accents.instanceMatrix.needsUpdate = true;
    if (accents.instanceColor) accents.instanceColor.needsUpdate = true;
    group.add(frames, accents);
  }

  return group;
}

const POOL_COPING_HEIGHT = 0.18;
const POOL_COPING_WIDTH = 0.36;
const POOL_WATER_Y = 0.09;

function addPoolGeometry(
  copingParts: THREE.BufferGeometry[],
  waterParts: THREE.BufferGeometry[],
  laneParts: THREE.BufferGeometry[],
  chromeParts: THREE.BufferGeometry[],
  cx: number,
  cy: number,
  cz: number,
  angle: number,
  halfLong: number,
  halfShort: number,
): void {
  const mat = new THREE.Matrix4();
  const quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -angle);
  const pos = new THREE.Vector3(cx, cy, cz);
  mat.compose(pos, quat, new THREE.Vector3(1, 1, 1));

  const fullLong = halfLong * 2;
  const fullShort = halfShort * 2;
  const cw = POOL_COPING_WIDTH;
  const ch = POOL_COPING_HEIGHT;

  // Four coping walls around the perimeter.
  const copingPieces = [
    new THREE.BoxGeometry(fullLong + cw, ch, cw).translate(0, ch / 2, halfShort),
    new THREE.BoxGeometry(fullLong + cw, ch, cw).translate(0, ch / 2, -halfShort),
    new THREE.BoxGeometry(cw, ch, Math.max(0.2, fullShort - cw)).translate(halfLong, ch / 2, 0),
    new THREE.BoxGeometry(cw, ch, Math.max(0.2, fullShort - cw)).translate(-halfLong, ch / 2, 0),
  ];
  for (const piece of copingPieces) {
    piece.applyMatrix4(mat);
    copingParts.push(piece);
  }

  // Glossy water surface inside the coping.
  const waterW = Math.max(0.5, fullLong - cw * 0.8);
  const waterD = Math.max(0.5, fullShort - cw * 0.8);
  const water = new THREE.BoxGeometry(waterW, 0.04, waterD).translate(0, POOL_WATER_Y, 0);
  water.applyMatrix4(mat);
  waterParts.push(water);

  // Swim lane dividers on larger rectangular pools.
  if (fullLong >= 14 && fullShort >= 6) {
    const laneCount = Math.min(6, Math.max(2, Math.floor(fullShort / 2.5) - 1));
    const laneSpan = waterD / (laneCount + 1);
    for (let i = 1; i <= laneCount; i += 1) {
      const zOff = -waterD / 2 + laneSpan * i;
      const lane = new THREE.BoxGeometry(Math.max(1, waterW - 0.8), 0.05, 0.09).translate(0, POOL_WATER_Y + 0.02, zOff);
      lane.applyMatrix4(mat);
      laneParts.push(lane);
    }
  }

  // Chrome ladder handrails at one end.
  const ladderX = halfLong - cw * 0.4;
  for (const zOff of [-0.26, 0.26]) {
    const rail = new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6).translate(ladderX, ch + 0.34, zOff);
    rail.applyMatrix4(mat);
    chromeParts.push(rail);
  }
}

/**
 * Builds merged meshes (coping, glossy water, swim lanes, chrome ladders) for mapped
 * `swimming_pool` polygons and POI pools within `radius` of `anchor`.
 */
export function createSwimmingPoolGroup(
  parks: readonly WorldArea[],
  objects: readonly WorldObject[],
  anchor: LocalPoint,
  radius: number,
  groundAt: (x: number, z: number) => number,
): THREE.Group | null {
  const radiusSq = radius * radius;
  const copingParts: THREE.BufferGeometry[] = [];
  const waterParts: THREE.BufferGeometry[] = [];
  const laneParts: THREE.BufferGeometry[] = [];
  const chromeParts: THREE.BufferGeometry[] = [];
  const poolAreas: WorldArea[] = [];

  for (const area of parks) {
    if (area.kind !== 'swimming_pool' && area.cover !== 'swimming_pool') continue;
    const outer = area.rings[0];
    if (!outer || outer.length < 3 || polygonArea(outer) < 6) continue;
    const rect = minAreaOrientedRect(outer);
    const dx = rect.center.x - anchor.x;
    const dz = rect.center.z - anchor.z;
    if (dx * dx + dz * dz > radiusSq) continue;
    poolAreas.push(area);

    const widthIsLong = rect.halfWidth >= rect.halfDepth;
    const halfLong = Math.max(1.5, widthIsLong ? rect.halfWidth : rect.halfDepth);
    const halfShort = Math.max(1.2, widthIsLong ? rect.halfDepth : rect.halfWidth);
    const angle = widthIsLong ? rect.angle : rect.angle + Math.PI / 2;
    addPoolGeometry(
      copingParts,
      waterParts,
      laneParts,
      chromeParts,
      rect.center.x,
      groundAt(rect.center.x, rect.center.z),
      rect.center.z,
      angle,
      halfLong,
      halfShort,
    );
  }

  for (const obj of objects) {
    if (obj.kind !== 'swimming_pool') continue;
    const dx = obj.point.x - anchor.x;
    const dz = obj.point.z - anchor.z;
    if (dx * dx + dz * dz > radiusSq) continue;
    if (poolAreas.some((area) => pointInFootprint(obj.point, area.rings))) continue;

    addPoolGeometry(
      copingParts,
      waterParts,
      laneParts,
      chromeParts,
      obj.point.x,
      groundAt(obj.point.x, obj.point.z),
      obj.point.z,
      objectYaw(obj),
      3.0,
      1.7,
    );
  }

  if (!waterParts.length) return null;
  const group = new THREE.Group();
  group.name = 'world:swimming-pools';

  const appendMerged = (
    name: string,
    parts: THREE.BufferGeometry[],
    material: THREE.Material,
    castShadow = true,
  ) => {
    if (!parts.length) {
      material.dispose();
      return;
    }
    const merged = mergeParts(parts);
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  appendMerged(
    'world:swimming-pools:coping',
    copingParts,
    new THREE.MeshStandardMaterial({ color: 0xd8d4c8, roughness: 0.85 }),
  );
  appendMerged(
    'world:swimming-pools:water',
    waterParts,
    new THREE.MeshStandardMaterial({ color: 0x34a6c2, roughness: 0.12, metalness: 0.15 }),
    false,
  );
  appendMerged(
    'world:swimming-pools:lanes',
    laneParts,
    new THREE.MeshStandardMaterial({ color: 0xf0f4f7, roughness: 0.5 }),
    false,
  );
  appendMerged(
    'world:swimming-pools:ladders',
    chromeParts,
    new THREE.MeshStandardMaterial({ color: 0xcfd5da, roughness: 0.25, metalness: 0.65 }),
  );

  return group;
}
