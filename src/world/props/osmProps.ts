/**
 * OSM2World-style instanced street props from OpenFreeMap POIs (bollards, barriers,
 * recycling containers, picnic tables, monuments, playground frames, EV chargers,
 * information signs, shelters) plus deterministic low-poly parked cars on parking areas.
 */
import * as THREE from 'three';

import { pointInFootprint } from '@/world/geo';
import { INSPECTION_USER_DATA_KEY, sanitizeInspectionProperties, type WorldInspectionRecord } from '@/world/inspection';
import { minAreaOrientedRect, polygonArea } from '@/world/orientedRect';
import { isInAnyWater, isInsideAnyBuilding, isPointOnAnyRoad } from '@/world/roads/roadClearance';
import { stableNumber } from '@/world/terrain/terrain';
import type { LocalPoint, WorldArea, WorldBuilding, WorldData, WorldObject, WorldRoad } from '@/world/types';
import type { PavementOccupancy } from './pavementOccupancy';
import { objectYaw } from './streetFurniture';

export interface OsmPropDefinition {
  kinds: readonly string[];
  part?: string;
  geometry: () => THREE.BufferGeometry;
  color: number;
  roughness?: number;
  y: number;
}

/** Instanced geometry recipes for outdoor OpenFreeMap POI street props. */
export const OSM_PROP_DEFINITIONS: readonly OsmPropDefinition[] = [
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
  // Playground: timber climbing frame + bright slide accent
  { kinds: ['playground'], geometry: () => new THREE.BoxGeometry(2.6, 1.85, 1.6), color: 0x8e6b47, y: 0.925 },
  { kinds: ['playground'], part: 'accent', geometry: () => new THREE.BoxGeometry(0.75, 0.12, 2.3).rotateX(0.55).translate(0, 0, 1.45), color: 0xd96b27, roughness: 0.45, y: 0.9 },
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
    const material = new THREE.MeshStandardMaterial({
      color: def.color,
      roughness: def.roughness ?? 0.85,
    });
    const mesh = new THREE.InstancedMesh(geometry, material, matching.length);
    mesh.name = `world:objects:${def.kinds[0]}${def.part ? `:${def.part}` : ''}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    matching.forEach((object, index) => {
      matrix.makeRotationY(objectYaw(object));
      matrix.setPosition(object.point.x, groundAt(object.point.x, object.point.z) + def.y, object.point.z);
      mesh.setMatrixAt(index, matrix);
    });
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
const MAX_PARKED_CARS = 96;
const CAR_BAY_WIDTH = 2.75;
const CAR_BAY_LENGTH = 5.4;
const CAR_ROW_SPACING = 11.2;
const CAR_CLEAR_RADIUS = 1.9;

/** Muted Nordic street car palette (silvers, greys, dark blues, burgundy, white, black). */
const PARKED_CAR_COLORS: readonly number[] = [
  0x2c3238, 0x4b535c, 0x8d959c, 0xc9cdd0, 0xd8dad6,
  0x28405c, 0x6b2f32, 0x3b4e43, 0x6b665c, 0x1e2226,
];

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

/** Builds a 3-draw-call InstancedMesh group for static low-poly parked sedans. */
export function createParkedCarInstances(cars: readonly ParkedCarPlacement[]): THREE.Group | null {
  if (!cars.length) return null;
  const group = new THREE.Group();
  group.name = 'world:parked-cars';

  // Lower body with per-instance paint color.
  const bodyGeo = new THREE.BoxGeometry(4.2, 0.68, 1.76);
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.25 });
  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, cars.length);
  bodies.name = 'world:parked-cars:body';
  bodies.castShadow = true;
  bodies.receiveShadow = true;

  // Tinted cabin / greenhouse.
  const cabinGeo = new THREE.BoxGeometry(2.15, 0.54, 1.52);
  const cabinMat = new THREE.MeshStandardMaterial({ color: 0x1e252c, roughness: 0.25, metalness: 0.35 });
  const cabins = new THREE.InstancedMesh(cabinGeo, cabinMat, cars.length);
  cabins.name = 'world:parked-cars:cabin';
  cabins.castShadow = true;

  // Dark undercarriage + wheels silhouette.
  const chassisGeo = new THREE.BoxGeometry(3.65, 0.34, 1.82);
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0x191b1d, roughness: 0.9 });
  const chassis = new THREE.InstancedMesh(chassisGeo, chassisMat, cars.length);
  chassis.name = 'world:parked-cars:chassis';

  const matrix = new THREE.Matrix4();
  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const unit = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();

  cars.forEach((car, index) => {
    const cos = Math.cos(car.yaw);
    const sin = Math.sin(car.yaw);
    quat.setFromAxisAngle(up, -car.yaw);

    pos.set(car.x, car.y + 0.58, car.z);
    matrix.compose(pos, quat, unit);
    bodies.setMatrixAt(index, matrix);
    bodies.setColorAt(index, color.setHex(car.color));

    pos.set(car.x - cos * 0.18, car.y + 1.14, car.z - sin * 0.18);
    matrix.compose(pos, quat, unit);
    cabins.setMatrixAt(index, matrix);

    pos.set(car.x, car.y + 0.22, car.z);
    matrix.compose(pos, quat, unit);
    chassis.setMatrixAt(index, matrix);
  });

  bodies.instanceMatrix.needsUpdate = true;
  if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
  cabins.instanceMatrix.needsUpdate = true;
  chassis.instanceMatrix.needsUpdate = true;
  group.add(bodies, cabins, chassis);
  return group;
}

export { CAR_BAY_LENGTH };
