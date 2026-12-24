/**
 * The world inspector: what the view is aimed at, or what the pointer is on, read out in
 * words (`inspectionDetails.ts`) and lit up where it stands. React only draws the panel;
 * the runtime calls `update` every frame while the inspector is on.
 */
import * as THREE from 'three';

import { ringCentroid } from '@/world/geo';
import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { DRAWN_BY_BLOCK_LAYER } from '@/world/buildings/skylineBlocks';
import { LAMP_HALO_RENDER_ORDER } from '@/world/props/lampHalos';
import { applyGroundSurfacePull } from '@/world/render/depthBias';
import type { LocalPoint, WorldBuilding, WorldData, WorldRoad } from '@/world/types';

import { areaSizeOf, buildingById, describeInspection, recordOfRoadAt, roadById, type InspectionDetails } from './inspectionDetails';

/**
 * The highlight's place in the transparent pass: last of anything the world draws. It sat
 * under the roads, which blend at full alpha, so the road the inspector pointed at painted
 * straight over its own highlight; ordered after the lamp halos, which are themselves
 * ordered after every road, it stays last however the roads' band moves.
 */
export const INSPECTION_HIGHLIGHT_RENDER_ORDER = LAMP_HALO_RENDER_ORDER + 1;

export function recordForIntersection(
  intersection: THREE.Intersection,
): WorldInspectionRecord | null {
  const records = intersection.object.userData[INSPECTION_USER_DATA_KEY] as
    | WorldInspectionRecord
    | WorldInspectionRecord[]
    | undefined;
  if (!records) return null;
  if (!Array.isArray(records)) {
    // One record for a whole batch (the trees): told apart by which of them was hit.
    return intersection.object instanceof THREE.InstancedMesh && Number.isInteger(intersection.instanceId)
      ? { ...records, id: `${records.id}:${intersection.instanceId}` }
      : records;
  }
  if (Number.isInteger(intersection.instanceId)) {
    return records[intersection.instanceId as number] ?? null;
  }
  // Merged per-material meshes (e.g. roads — see threeWorld.ts's road merge) carry one
  // record per triangle instead of one per InstancedMesh instance, since there's no
  // instance to index by.
  if (Number.isInteger(intersection.faceIndex)) {
    return records[intersection.faceIndex as number] ?? null;
  }
  return null;
}

/**
 * The geometry an inspection highlight outline should draw. Usually just the hit
 * object's own geometry, but a merged per-material mesh (see threeWorld.ts's road
 * merge) holds every road sharing that material in one buffer, so highlighting it
 * whole would outline the entire road network instead of the one road the player
 * pointed at. This narrows that case to the hit road's contiguous triangle range via a
 * `drawRange` over the *same* attribute buffers — no data copy, and mutating the
 * returned geometry's drawRange never touches the source mesh's own geometry, since
 * drawRange lives on the geometry instance rather than the shared attribute arrays.
 */
export function highlightGeometryForIntersection(intersection: THREE.Intersection): THREE.BufferGeometry {
  const source = (intersection.object as THREE.Mesh).geometry;
  const records = intersection.object.userData[INSPECTION_USER_DATA_KEY];
  if (
    intersection.object instanceof THREE.InstancedMesh
    || !Array.isArray(records)
    || !Number.isInteger(intersection.faceIndex)
  ) {
    return source;
  }
  const faceIndex = intersection.faceIndex as number;
  const record = records[faceIndex];
  let start = faceIndex;
  while (start > 0 && records[start - 1] === record) start -= 1;
  let end = faceIndex;
  while (end < records.length - 1 && records[end + 1] === record) end += 1;
  const partial = new THREE.BufferGeometry();
  partial.index = source.index;
  for (const name in source.attributes) partial.setAttribute(name, source.attributes[name]);
  partial.setDrawRange(start * 3, (end - start + 1) * 3);
  return partial;
}

/** What a hit gives way to when something else lies on it. */
function rankOf(record: WorldInspectionRecord): number {
  if (record.id === GROUND_RECORD_ID) return 0;
  return record.category === 'area' || record.category === 'water' ? 1 : 2;
}

/** The record on the ground mesh (threeWorld.ts): hit so that it hides what is behind a hill. */
const GROUND_RECORD_ID = 'ground';
/** How far apart along the ray two hits still count as one surface, as a share of the
 * distance: landuse lies flush in the ground, so which of the two a ray meets first is
 * rounding. */
const FLUSH = { base: 0.02, perMetre: 0.002 } as const;

export interface InspectionPick {
  intersection: THREE.Intersection;
  /** The object that carries the record: the hit mesh, or a vehicle's root above it. */
  owner: THREE.Object3D;
  record: WorldInspectionRecord;
}

const entrySphere = new THREE.Sphere();

/** Distance along the ray at which it can first meet the mesh, or Infinity if it cannot. */
function entryDistance(mesh: THREE.Mesh, ray: THREE.Ray): number {
  const own = mesh as THREE.Mesh & { boundingSphere?: THREE.Sphere | null; computeBoundingSphere?: () => void };
  if (own.computeBoundingSphere && !own.boundingSphere) own.computeBoundingSphere();
  if (!own.boundingSphere && !mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
  const sphere = own.boundingSphere ?? mesh.geometry.boundingSphere;
  if (!sphere) return 0;
  entrySphere.copy(sphere).applyMatrix4(mesh.matrixWorld);
  if (!ray.intersectsSphere(entrySphere)) return Infinity;
  return Math.max(0, entrySphere.center.distanceTo(ray.origin) - entrySphere.radius);
}

/**
 * The nearest thing with a record that the ray meets, among what is drawn. A ray takes a
 * hidden mesh as readily as a drawn one, and the world keeps plenty hidden: the far skyline's
 * copy of every near house, and all that the haze has swallowed.
 *
 * Meshes are asked nearest first, and none that starts behind the hit already found: a
 * reading is taken several times a second, and the whole city's triangles were most of it.
 */
export function pickInspected(
  raycaster: THREE.Raycaster,
  targets: readonly THREE.Object3D[],
  excluded: readonly THREE.Object3D[] = [],
  sizeOf: (id: string) => number = () => 0,
): InspectionPick | null {
  const candidates: Array<{ mesh: THREE.Mesh; owner: THREE.Object3D; entry: number }> = [];
  const visit = (object: THREE.Object3D, owner: THREE.Object3D) => {
    if (!object.visible || excluded.includes(object)) return;
    if (object instanceof THREE.Mesh) {
      const entry = entryDistance(object, raycaster.ray);
      if (entry < raycaster.far) candidates.push({ mesh: object, owner, entry });
    }
    // The world's own targets are listed mesh by mesh; only a vehicle's root has parts
    // under it that carry no record themselves.
    for (const child of object.children) if (!child.userData[INSPECTION_USER_DATA_KEY]) visit(child, owner);
  };
  for (const target of targets) if (isDrawn(target)) visit(target, target);
  candidates.sort((a, b) => a.entry - b.entry);

  const found: InspectionPick[] = [];
  let nearest = Infinity;
  const flush = (distance: number) => distance + FLUSH.base + distance * FLUSH.perMetre;
  for (const { mesh, owner, entry } of candidates) {
    if (entry > flush(nearest)) break;
    for (const intersection of raycaster.intersectObject(mesh, false)) {
      if (intersection.distance > flush(nearest)) break;
      const record = recordForIntersection({ ...intersection, object: owner });
      if (!record) continue;
      found.push({ intersection, owner, record });
      nearest = Math.min(nearest, intersection.distance);
    }
  }
  let best: InspectionPick | null = null;
  for (const pick of found) {
    if (pick.intersection.distance > flush(nearest)) continue;
    if (!best) { best = pick; continue; }
    const rank = rankOf(pick.record);
    // Landuse overlaps, and the map draws the smaller polygon over the larger: a lawn in a
    // park in a residential blanket is the lawn.
    const order = rank - rankOf(best.record)
      || (rank === 1 ? sizeOf(best.record.id) - sizeOf(pick.record.id) : 0)
      || best.intersection.distance - pick.intersection.distance;
    if (order > 0) best = pick;
  }
  return best;
}

function isDrawn(object: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (!at.visible) return false;
  return true;
}

/** How far a building's highlight stands off its walls, metres. */
const BUILDING_CLEARANCE = 0.12;
/** How far under its base a building's highlight reaches, for a house on a slope. */
const BUILDING_FOOT = 3;

/**
 * The building's block: its footprint raised to its height. A house is drawn as walls in one
 * mesh a style, a roof in another and a copy in the skyline, so the mesh that was hit was one
 * pane of wall.
 */
export function buildingHighlightGeometry(building: WorldBuilding, baseY: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const top = baseY + building.height + BUILDING_CLEARANCE;
  const bottom = building.minHeight ? baseY + building.minHeight : baseY - BUILDING_FOOT;
  const outlines = building.rings.map((ring, index) => {
    const points = ring.map(({ x, z }) => new THREE.Vector2(x, z));
    if (points.length > 1 && points[0].equals(points[points.length - 1])) points.pop();
    // Every ring wound so that the building is on the same side of each edge.
    if (THREE.ShapeUtils.isClockWise(points) !== (index > 0)) points.reverse();
    return points.map((point, at) => {
      const before = points[(at + points.length - 1) % points.length];
      const after = points[(at + 1) % points.length];
      const into = point.clone().sub(before).normalize();
      const out = after.clone().sub(point).normalize();
      // Mitred, so both walls of a corner stand the same distance off; not at a needle's tip,
      // where the mitre runs away.
      const reach = BUILDING_CLEARANCE / Math.max(0.3, 1 + into.dot(out));
      return new THREE.Vector2(point.x + (into.y + out.y) * reach, point.y - (into.x + out.x) * reach);
    });
  }).filter((points) => points.length >= 3);
  for (const points of outlines) {
    points.forEach((a, at) => {
      const b = points[(at + 1) % points.length];
      positions.push(a.x, bottom, a.y, a.x, top, a.y, b.x, top, b.y, a.x, bottom, a.y, b.x, top, b.y, b.x, bottom, b.y);
    });
  }
  if (outlines.length) {
    const [outer, ...holes] = outlines;
    const all = outlines.flat();
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(outer, holes)) {
      positions.push(all[a].x, top, all[a].y, all[c].x, top, all[c].y, all[b].x, top, all[b].y);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

/** How much of a street is lit either way of the point, and how closely it follows the ground. */
const ROAD_REACH = 120;
const ROAD_STEP = 4;
const ROAD_LIFT = 0.1;

/** A strip along the road's line, on the ground: the street surface is one mesh a tile. */
export function roadHighlightGeometry(
  road: WorldRoad,
  near: LocalPoint,
  heightAt: (x: number, z: number) => number,
): THREE.BufferGeometry {
  const positions: number[] = [];
  for (let index = 1; index < road.points.length; index += 1) {
    const from = road.points[index - 1];
    const to = road.points[index];
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    if (length === 0) continue;
    const sideX = -(to.z - from.z) / length * road.width / 2;
    const sideZ = (to.x - from.x) / length * road.width / 2;
    const steps = Math.ceil(length / ROAD_STEP);
    for (let step = 0; step < steps; step += 1) {
      const corners = [step / steps, (step + 1) / steps].map((at) => ({
        x: from.x + (to.x - from.x) * at,
        z: from.z + (to.z - from.z) * at,
      }));
      if (Math.hypot(corners[0].x - near.x, corners[0].z - near.z) > ROAD_REACH) continue;
      const [a, b, c, d] = [
        [corners[0].x + sideX, corners[0].z + sideZ], [corners[0].x - sideX, corners[0].z - sideZ],
        [corners[1].x + sideX, corners[1].z + sideZ], [corners[1].x - sideX, corners[1].z - sideZ],
      ].map(([x, z]) => [x, heightAt(x, z) + ROAD_LIFT, z]);
      positions.push(...a, ...c, ...b, ...b, ...c, ...d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

interface HighlightPart {
  source: THREE.Mesh;
  geometry: THREE.BufferGeometry;
  instance: number | null;
}

/** A vehicle in more pieces than this is lit by its first ones. */
const PARTS_LIMIT = 80;

/** Every drawn piece of what was hit: a lamp is a post, an arm and a head in three meshes. */
export function highlightParts({ intersection, owner, record }: InspectionPick): HighlightPart[] {
  const hit = intersection.object as THREE.Mesh;
  const records = owner.userData[INSPECTION_USER_DATA_KEY] as WorldInspectionRecord | WorldInspectionRecord[];
  if (hit instanceof THREE.InstancedMesh) {
    const only = [{ source: hit, geometry: hit.geometry, instance: intersection.instanceId ?? 0 }];
    if (!Array.isArray(records) || !hit.parent) return only;
    const parts: HighlightPart[] = [];
    for (const sibling of hit.parent.children) {
      const theirs = sibling.userData[INSPECTION_USER_DATA_KEY];
      if (!(sibling instanceof THREE.InstancedMesh) || !Array.isArray(theirs) || !sibling.visible) continue;
      for (let index = 0; index < theirs.length && parts.length < PARTS_LIMIT; index += 1) {
        if (theirs[index]?.id === record.id) parts.push({ source: sibling, geometry: sibling.geometry, instance: index });
      }
    }
    return parts.length ? parts : only;
  }
  if (Array.isArray(records) || owner === hit) {
    return [{ source: hit, geometry: highlightGeometryForIntersection(intersection), instance: null }];
  }
  const parts: HighlightPart[] = [];
  owner.traverseVisible((object) => {
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh || parts.length >= PARTS_LIMIT) return;
    const material = Array.isArray(object.material) ? object.material[0] : object.material;
    // The light a lamp throws is not the lamp.
    if (material?.blending === THREE.AdditiveBlending) return;
    parts.push({ source: object, geometry: object.geometry, instance: null });
  });
  return parts;
}

export interface InspectionHit extends WorldInspectionRecord {
  distanceMeters: number;
  details: InspectionDetails;
  /** Held by a click or a tap: the reading stays on it wherever the view goes. */
  held: boolean;
}

export interface InspectorFrame {
  time: number;
  camera: THREE.Camera;
  /** Where to read, in normalized device coordinates; the middle of the view is 0, 0. */
  aim: { x: number; y: number };
  /** The pointer has moved since the last frame. */
  moved: boolean;
  /** A click or tap at `aim`: holds what is there, or lets go of it. */
  hold: boolean;
  targets: () => THREE.Object3D[];
  /** What the player is: never what they are asking about, though it stands mid-view. */
  excluded: readonly THREE.Object3D[];
  viewer: THREE.Vector3;
  world: WorldData | null;
  groundAt: (x: number, z: number) => number;
}

/** At most this often while the pointer moves, and this often while only the view does. */
const POINTER_INTERVAL_MS = 50;
const VIEW_INTERVAL_MS = 250;
/** Beyond the haze there is nothing to read. */
const REACH = 1500;
/** How far the reading moves on one thing before it is described again: the street a long
 * house stands on is the one by the wall that is pointed at. */
const DESCRIBE_STEP = 2;

export interface WorldInspector {
  /** The new reading, or undefined where it is the last one still. */
  update(frame: InspectorFrame): InspectionHit | null | undefined;
  /** Lets go of what is held. */
  release(): void;
  /** Off: nothing lit, nothing held, and the next reading is a new one. */
  clear(): void;
}

export function createWorldInspector(scene: THREE.Scene): WorldInspector {
  const material = applyGroundSurfacePull(new THREE.MeshBasicMaterial({
    color: 0x5ce0ff, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
  const blockMaterial = applyGroundSurfacePull(new THREE.MeshBasicMaterial({
    color: 0x5ce0ff, transparent: true, opacity: 0.3, depthWrite: false,
  }));
  // A district or a lake fills the view: at a lamp's strength it painted the city blue.
  const expanseMaterial = applyGroundSurfacePull(new THREE.MeshBasicMaterial({
    color: 0x5ce0ff, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
  const highlight = new THREE.Group();
  highlight.name = 'runtime:inspection-highlight';
  scene.add(highlight);
  const raycaster = new THREE.Raycaster();
  raycaster.far = REACH;
  // Far cells are drawn merged and keep their own records off the camera's layer.
  raycaster.layers.enable(DRAWN_BY_BLOCK_LAYER);
  const pointer = new THREE.Vector2();

  let lastAt = -Infinity;
  let lastKey: string | null = null;
  let held = false;
  let current: { record: WorldInspectionRecord; owner: THREE.Object3D; fixed: boolean; local: THREE.Vector3; details: InspectionDetails; describedAt: THREE.Vector3 } | null = null;
  let litKey = '';
  let litAt: THREE.Vector3 | null = null;
  /** Geometry made here, not borrowed from the world's meshes, and so freed here. */
  let made: THREE.BufferGeometry | null = null;

  const unlight = () => {
    highlight.clear();
    made?.dispose();
    made = null;
    litKey = '';
    litAt = null;
  };

  const add = (geometry: THREE.BufferGeometry, own: THREE.Material) => {
    const mesh = new THREE.Mesh(geometry, own);
    mesh.renderOrder = INSPECTION_HIGHLIGHT_RENDER_ORDER;
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    highlight.add(mesh);
    return mesh;
  };

  const light = (pick: InspectionPick, record: WorldInspectionRecord, frame: InspectorFrame) => {
    const { point } = pick.intersection;
    const { world } = frame;
    // The ground is a whole tile of the world, which says nothing lit up.
    if (record.id === GROUND_RECORD_ID) { unlight(); return; }
    const road = record !== pick.record && world ? roadById(world.roads, record.id) : null;
    if (litKey === record.id && highlight.children.length && (!road || (litAt && litAt.distanceTo(point) < ROAD_REACH / 3))) return;
    unlight();
    litKey = record.id;
    litAt = point.clone();
    if (road) {
      made = roadHighlightGeometry(road, point, frame.groundAt);
      add(made, material);
      return;
    }
    const building = world && (record.category === 'building' || record.category === 'roof') ? buildingById(world.buildings, record.id) : null;
    if (building?.rings[0]) {
      const centre = ringCentroid(building.rings[0]);
      made = buildingHighlightGeometry(building, frame.groundAt(centre.x, centre.z));
      add(made, blockMaterial);
      return;
    }
    const own = record.category === 'area' || record.category === 'water' ? expanseMaterial : material;
    for (const { source, geometry, instance } of highlightParts(pick)) {
      let mesh: THREE.Mesh;
      if (source instanceof THREE.SkinnedMesh) {
        const skinned = new THREE.SkinnedMesh(geometry, own);
        skinned.bind(source.skeleton, source.bindMatrix);
        skinned.renderOrder = INSPECTION_HIGHLIGHT_RENDER_ORDER;
        skinned.frustumCulled = false;
        skinned.matrixAutoUpdate = false;
        highlight.add(skinned);
        mesh = skinned;
      } else {
        mesh = add(geometry, own);
      }
      const place = new THREE.Matrix4();
      if (instance !== null) (source as THREE.InstancedMesh).getMatrixAt(instance, place);
      // As it is drawn rather than as it was read: a car is read four times a second and
      // moves on every frame between.
      mesh.onBeforeRender = () => {
        if (instance === null) mesh.matrixWorld.copy(source.matrixWorld);
        else mesh.matrixWorld.multiplyMatrices(source.matrixWorld, place);
      };
    }
  };

  const release = () => { held = false; lastAt = -Infinity; };

  return {
    update(frame) {
      const wait = frame.moved && !held ? POINTER_INTERVAL_MS : VIEW_INTERVAL_MS;
      if (!frame.hold && frame.time - lastAt < wait) return undefined;
      lastAt = frame.time;

      // A vehicle that is gone, or a place left far behind, takes its hold with it.
      if (held && current && !current.fixed && !isIn(current.owner, scene)) held = false;
      if (!held || frame.hold) {
        const { world } = frame;
        raycaster.setFromCamera(pointer.set(frame.aim.x, frame.aim.y), frame.camera);
        const pick = pickInspected(
          raycaster, frame.targets(), frame.excluded, world ? (id) => areaSizeOf(world, id) : undefined,
        );
        if (!pick) {
          held = false;
          current = null;
          unlight();
        } else {
          const { point } = pick.intersection;
          const record = frame.world ? recordOfRoadAt(pick.record, point, frame.world.roads) : pick.record;
          const same = current?.record.id === record.id;
          if (frame.hold) held = !(held && same);
          const fixed = record.category !== 'vehicle' && record.category !== 'player';
          current = {
            record,
            owner: pick.owner,
            fixed,
            local: fixed ? point.clone() : pick.owner.worldToLocal(point.clone()),
            ...(same && current && current.describedAt.distanceTo(point) < DESCRIBE_STEP
              ? { details: current.details, describedAt: current.describedAt }
              : { details: describeInspection(record, point, frame.world), describedAt: point.clone() }),
          };
          light(pick, record, frame);
        }
      }

      let hit: InspectionHit | null = null;
      if (current) {
        const at = current.fixed ? current.local : current.owner.localToWorld(current.local.clone());
        hit = { ...current.record, distanceMeters: Math.round(at.distanceTo(frame.viewer)), details: current.details, held };
      }
      const key = hit ? `${hit.id}:${hit.distanceMeters}:${held}:${hit.details.title}:${hit.details.subtitle}` : '';
      if (key === lastKey) return undefined;
      lastKey = key;
      return hit;
    },
    release,
    clear() {
      release();
      current = null;
      lastKey = null;
      unlight();
    },
  };
}

function isIn(object: THREE.Object3D, scene: THREE.Scene): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (at === scene) return true;
  return false;
}
