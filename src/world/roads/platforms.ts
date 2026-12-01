/**
 * The map's platforms: a raised slab where a train or a tram stops, beside its track, and a
 * kerb-high island where a bus does.
 *
 * OpenMapTiles carries a platform as a polygon of `transportation`, class `path`, subclass
 * `platform`, and every one was dropped with the rest of that layer's polygons: a commuter
 * train drew up at a station on bare ballast, and a rider stepped off it onto the ground
 * beside the track. Built here as the sidewalk is built (sidewalks.ts), a top laid over the
 * ground and faces stood round its edge, so the paving's material draws it and the
 * walking index (PavementIndex) stands a walker on it.
 *
 * - **How high:** by the track along it. A train's floor is a metre over its rail heads
 *   (trainModel.ts), so a platform beside a railway or the tunnelbana stands most of the way
 *   up to it, a tram's or a light rail's a step over its rails, and one with no track along
 *   it, a bus stop's, a kerb over the street.
 * - **Its edge:** each side that runs along a track is the platform edge, drawn as a pale
 *   coping and a white line back from it (platformMarkingsGeometry).
 * - **Solid:** a platform a metre high is a wall to walk into, not a kerb to step up, so one
 *   along a track is boxes in physics with the bridges' frames (platformColliders): a walker
 *   stops at its side and a car does not drive through it.
 *
 * Pure geometry: the heights are over the ground the caller lays it on.
 */
import * as THREE from 'three';

import { coverFootprint } from '@/world/buildings/footprintBoxes';
import { withGroundSurfacePull } from '@/world/render/depthBias';
import { createSpatialGrid } from '@/world/spatialGrid';
import { railHeadLift } from '@/world/rails/railGeometry';
import type { LocalPoint, WorldPlaza, WorldRailway, WorldRoad } from '@/world/types';
import type { BridgeCollider } from './bridgeColliders';
import { polygonPaths, toPolygons, type Box, type Polygon } from './polygonOps';
import { triangulateOnGroundJob, type SurfaceGround } from './roadSurfaceMesh';
import type { SidewalkPiece } from './sidewalks';

/** How far from a track's centreline the middle of a platform's edge may lie and still be
 * its edge: a platform edge stands 1.6-1.9 m off the centre of the track beside it. */
export const TRACK_REACH = 3.2;
/** A platform's top over the rail heads beside it, by the kind of line. A train's floor is
 * 1 m over them; a step of a few centimetres up into it, rather than a climb from the
 * ballast. Trams and light rail are low-floor, a step over the street. */
const OVER_RAIL: Record<string, number> = {
  rail: 0.9,
  subway: 0.95,
  narrow_gauge: 0.9,
  light_rail: 0.3,
  tram: 0.26,
};
const DEFAULT_OVER_RAIL = 0.9;
/** A bus stop's platform: a high kerb, a few centimetres over the street's. */
export const BUS_PLATFORM_RISE = 0.16;
/** The faces reach this far under the ground, so no slit shows at their foot on a slope. */
const FOOT = 0.1;
/** The pale coping along a platform edge, and the white line back from it: where the
 * line is, and how wide. */
const COPING_WIDTH = 0.35;
const EDGE_LINE_FROM = 0.75;
const EDGE_LINE_WIDTH = 0.1;
/** How far over the platform's top its markings lie: over it, under any depth fight. */
const MARKING_LIFT = 0.012;
/** The coping's pale concrete and the line's white, sRGB. */
const COPING_COLOR = 0xa9a69e;
const EDGE_LINE_COLOR = 0xe4e2da;

export interface PlatformPlan {
  id: string;
  /** The outline and its holes, wound as the clipper winds them. */
  polygons: Polygon[];
  /** The top over the ground under it, metres. */
  rise: number;
  /** The sides that run along a track, each a→b turned so (dz, -dx) points into the
   * platform. */
  edges: Array<{ a: LocalPoint; b: LocalPoint }>;
}

interface RailSegment {
  kind: string;
  a: LocalPoint;
  b: LocalPoint;
}

function distanceToSegment(point: LocalPoint, a: LocalPoint, b: LocalPoint): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 1e-12 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq)) : 0;
  return Math.hypot(point.x - (a.x + dx * t), point.z - (a.z + dz * t));
}

/** Whether (x, z) is inside the polygons: in an outline and none of its holes. */
function inside(polygons: readonly Polygon[], x: number, z: number): boolean {
  const inRing = (ring: readonly LocalPoint[]) => {
    let result = false;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const a = ring[index];
      const b = ring[previous];
      if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) result = !result;
    }
    return result;
  };
  return polygons.some((polygon) => inRing(polygon.outer) && !polygon.holes.some(inRing));
}

/** Every edge of the polygons, turned so the platform lies on its (dz, -dx) side: the side
 * a face built a→b looks away from, as the sidewalk's faces do (sidewalkGeometryJob). */
function inwardEdges(polygons: readonly Polygon[]): Array<{ a: LocalPoint; b: LocalPoint }> {
  const edges: Array<{ a: LocalPoint; b: LocalPoint }> = [];
  for (const polygon of polygons) {
    for (const ring of [polygon.outer, ...polygon.holes]) {
      for (let index = 0; index < ring.length; index += 1) {
        const a = ring[index];
        const b = ring[(index + 1) % ring.length];
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        if (length < 1e-3) continue;
        const nx = (b.z - a.z) / length;
        const nz = -(b.x - a.x) / length;
        const mx = (a.x + b.x) / 2;
        const mz = (a.z + b.z) / 2;
        edges.push(inside(polygons, mx + nx * 0.05, mz + nz * 0.05) ? { a, b } : { a: b, b: a });
      }
    }
  }
  return edges;
}

/**
 * The platforms among `plazas`, each with its height and the edges it stands along a track
 * by. `railways` are the lines built round them; only one on the ground can have a platform
 * on the ground beside it.
 */
export function planPlatforms(plazas: readonly WorldPlaza[], railways: readonly WorldRailway[]): PlatformPlan[] {
  const platforms = plazas.filter((plaza) => plaza.kind === 'platform' && plaza.rings[0]?.length >= 3);
  if (platforms.length === 0) return [];
  const segments: RailSegment[] = [];
  for (const rail of railways) {
    if ((rail.structure ?? 'ground') !== 'ground' || (rail.layer ?? 0) !== 0) continue;
    for (let index = 1; index < rail.points.length; index += 1) segments.push({ kind: rail.kind, a: rail.points[index - 1], b: rail.points[index] });
  }
  const grid = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.a.x, segment.b.x) - TRACK_REACH,
    maxX: Math.max(segment.a.x, segment.b.x) + TRACK_REACH,
    minZ: Math.min(segment.a.z, segment.b.z) - TRACK_REACH,
    maxZ: Math.max(segment.a.z, segment.b.z) + TRACK_REACH,
  }), { cellMeters: 32 });
  const probe = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  const plans: PlatformPlan[] = [];
  for (const plaza of platforms) {
    const polygons = toPolygons(polygonPaths(plaza.rings[0], plaza.rings.slice(1)));
    if (polygons.length === 0) continue;
    const edges: PlatformPlan['edges'] = [];
    let rise = 0;
    for (const edge of inwardEdges(polygons)) {
      const middle = { x: (edge.a.x + edge.b.x) / 2, z: (edge.a.z + edge.b.z) / 2 };
      probe.minX = probe.maxX = middle.x;
      probe.minZ = probe.maxZ = middle.z;
      let nearest: RailSegment | null = null;
      let nearestDistance = TRACK_REACH;
      grid.forEachNear(probe, (segment) => {
        const distance = distanceToSegment(middle, segment.a, segment.b);
        if (distance <= nearestDistance) {
          nearestDistance = distance;
          nearest = segment;
        }
      });
      if (!nearest) continue;
      // The track must run along the edge, not end at it: a line crossing a platform's end
      // at a level crossing is no platform edge.
      const { a, b, kind } = nearest as RailSegment;
      const along = Math.abs(((edge.b.x - edge.a.x) * (b.x - a.x) + (edge.b.z - edge.a.z) * (b.z - a.z))
        / ((Math.hypot(edge.b.x - edge.a.x, edge.b.z - edge.a.z) * Math.hypot(b.x - a.x, b.z - a.z)) || 1));
      if (along < 0.8) continue;
      edges.push(edge);
      rise = Math.max(rise, railHeadLift(kind) + (OVER_RAIL[kind] ?? DEFAULT_OVER_RAIL));
    }
    plans.push({ id: plaza.id, polygons, rise: edges.length ? rise : BUS_PLATFORM_RISE, edges });
  }
  return plans;
}

/** A platform line this far from a track's centreline, at its middle, is along that track:
 * a line can be drawn down a platform's edge or its middle, and the middle of a wide one is
 * a few metres off. */
const LINE_TRACK_REACH = 6;
/** Where a platform raised from a line starts, off its track's centreline, and how deep it
 * is: the same edge an area's stands at, and a commuter platform's usual depth. */
const LINE_EDGE_FROM_TRACK = 1.7;
const LINE_PLATFORM_DEPTH = 4;

/** The nearest point of `points` to (x, z), and the unit direction of the segment there. */
function nearestOnLine(points: readonly LocalPoint[], x: number, z: number) {
  let best = { x: points[0].x, z: points[0].z, distance: Infinity, dx: 1, dz: 0 };
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    if (lengthSq < 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const distance = Math.hypot(x - px, z - pz);
    if (distance < best.distance) {
      const length = Math.sqrt(lengthSq);
      best = { x: px, z: pz, distance, dx: dx / length, dz: dz / length };
    }
  }
  return best;
}

/**
 * Platforms mapped as lines, as areas: each line on the ground whose middle lies within
 * LINE_TRACK_REACH of a track on the ground is raised as a platform along that track, on
 * the line's side of it, from LINE_EDGE_FROM_TRACK off its centreline to
 * LINE_PLATFORM_DEPTH beyond. Shaped by the track rather than the line, so a line drawn
 * down the platform's edge and one drawn down its middle give the same platform, and
 * neither stands over the rails. A line with no track along it is a bus stop's kerb and is
 * left the path it is.
 */
export function platformLineAreas(lines: readonly WorldRoad[], railways: readonly WorldRailway[]): WorldPlaza[] {
  const tracks = railways.filter((rail) => (rail.structure ?? 'ground') === 'ground' && (rail.layer ?? 0) === 0 && rail.points.length >= 2);
  if (tracks.length === 0) return [];
  const areas: WorldPlaza[] = [];
  for (const line of lines) {
    if (!line.platform || (line.structure ?? 'ground') !== 'ground' || (line.layer ?? 0) !== 0 || line.points.length < 2) continue;
    const middle = line.points[Math.floor(line.points.length / 2)];
    let track: WorldRailway | null = null;
    let nearest = LINE_TRACK_REACH;
    for (const rail of tracks) {
      const found = nearestOnLine(rail.points, middle.x, middle.z);
      if (found.distance <= nearest) { nearest = found.distance; track = rail; }
    }
    if (!track) continue;
    // Which side of the track the line is on, at its middle: the platform is on that side
    // all along, whatever a vertex that strays over the centreline says.
    const atMiddle = nearestOnLine(track.points, middle.x, middle.z);
    const side = Math.sign((middle.x - atMiddle.x) * -atMiddle.dz + (middle.z - atMiddle.z) * atMiddle.dx) || 1;
    const near: LocalPoint[] = [];
    const far: LocalPoint[] = [];
    for (const point of line.points) {
      const found = nearestOnLine(track.points, point.x, point.z);
      const nx = -found.dz * side;
      const nz = found.dx * side;
      near.push({ x: found.x + nx * LINE_EDGE_FROM_TRACK, z: found.z + nz * LINE_EDGE_FROM_TRACK });
      far.push({ x: found.x + nx * (LINE_EDGE_FROM_TRACK + LINE_PLATFORM_DEPTH), z: found.z + nz * (LINE_EDGE_FROM_TRACK + LINE_PLATFORM_DEPTH) });
    }
    areas.push({ id: `${line.id}:platform`, kind: 'platform', rings: [[...near, ...far.reverse()]] });
  }
  return areas;
}

/** The box round a platform, to lay it in and to tell whether a street layer reaches it. */
export function platformBox(plan: PlatformPlan): Box {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const polygon of plan.polygons) {
    for (const point of polygon.outer) {
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
      minZ = Math.min(minZ, point.z); maxZ = Math.max(maxZ, point.z);
    }
  }
  return { minX, minZ, maxX, maxZ };
}

/**
 * A platform as a piece of paving: its top laid `rise` over `ground`, and a face down every
 * edge to under the ground, drawn as the kerb's stone is. `ground` is the one the sidewalk
 * is laid on, without the sidewalk's own lip.
 */
export function* platformPieceJob(plan: PlatformPlan, ground: SurfaceGround): Generator<void, SidewalkPiece, void> {
  const raised: SurfaceGround = {
    heightAt: (x, z) => ground.heightAt(x, z) + plan.rise,
    contoursIn: (box) => ground.contoursIn(box),
  };
  const top = yield* triangulateOnGroundJob(plan.polygons, raised, platformBox(plan));
  const faces: number[] = [];
  for (const { a, b } of inwardEdges(plan.polygons)) {
    const aGround = ground.heightAt(a.x, a.z);
    const bGround = ground.heightAt(b.x, b.z);
    faces.push(a.x, a.z, aGround + plan.rise, aGround - FOOT, b.x, b.z, bGround + plan.rise, bGround - FOOT);
  }
  return { top, faces, kerbFaces: faces.length / 8 };
}

/**
 * The platform edges' markings, as one geometry over the given plans: along each edge a
 * track runs by, a pale coping at the edge and a white line back from it, `rise` over
 * `groundAt`, coloured per vertex. Null with no edge to mark.
 */
export function platformMarkingsGeometry(
  plans: readonly PlatformPlan[],
  groundAt: (x: number, z: number) => number,
): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const colors: number[] = [];
  const coping = new THREE.Color(COPING_COLOR);
  const line = new THREE.Color(EDGE_LINE_COLOR);
  const strip = (plan: PlatformPlan, a: LocalPoint, b: LocalPoint, from: number, to: number, color: THREE.Color) => {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length <= 2 * to) return;
    const ux = (b.x - a.x) / length;
    const uz = (b.z - a.z) / length;
    // Into the platform, and stopped short of each end by as much, so two edges meeting at a
    // corner do not cross.
    const nx = uz;
    const nz = -ux;
    const corners = [
      [a.x + ux * to + nx * from, a.z + uz * to + nz * from],
      [b.x - ux * to + nx * from, b.z - uz * to + nz * from],
      [b.x - ux * to + nx * to, b.z - uz * to + nz * to],
      [a.x + ux * to + nx * to, a.z + uz * to + nz * to],
    ];
    const at = corners.map(([x, z]) => [x, groundAt(x, z) + plan.rise + MARKING_LIFT, z]);
    // Wound to face up: a→b with the platform on (nx, nz).
    for (const index of [0, 1, 2, 0, 2, 3]) {
      positions.push(...at[index]);
      colors.push(color.r, color.g, color.b);
    }
  };
  for (const plan of plans) {
    for (const { a, b } of plan.edges) {
      strip(plan, a, b, 0, COPING_WIDTH, coping);
      strip(plan, a, b, EDGE_LINE_FROM, EDGE_LINE_FROM + EDGE_LINE_WIDTH, line);
    }
  }
  if (positions.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/** The markings' material: their own colours, pulled toward the camera as the paving under
 * them is (depthBias.ts), or the paving, pulled, would draw over them from a few metres off. */
export function createPlatformMarkingMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = withGroundSurfacePull(shader.vertexShader);
  };
  material.customProgramCacheKey = () => 'platform-markings';
  return material;
}

/** Up, for the boxes' turn about it. */
const UP = new THREE.Vector3(0, 1, 0);

/**
 * A platform as solid boxes from under the ground to its top: the boxes a building's
 * footprint is covered with (footprintBoxes.ts), so an outline at an angle or with a bend is
 * covered as a building's is. With the bridges' frames (bridgeColliders.ts), which collide
 * with everything. `groundAt` is the world's own height of the ground; a box's top is the
 * highest ground under its corners plus the rise, as the drawn top is at its highest.
 */
export function platformColliders(plan: PlatformPlan, groundAt: (x: number, z: number) => number): BridgeCollider[] {
  const colliders: BridgeCollider[] = [];
  // A bus stop's is a kerb: stepped up on through the paving, and a wheel rolls over it as
  // over any kerb, where a box would catch a bus pulling in to it.
  if (plan.edges.length === 0) return colliders;
  plan.polygons.forEach((polygon, polygonIndex) => {
    const cover = coverFootprint([polygon.outer, ...polygon.holes]);
    cover.boxes.forEach((box, boxIndex) => {
      // (cos, sin) of the yaw is the box's own x in world xz (buildingColliderBodies).
      const cos = Math.cos(box.yaw);
      const sin = Math.sin(box.yaw);
      let low = Infinity;
      let high = -Infinity;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
        const x = box.center.x + cos * box.halfWidth * u - sin * box.halfDepth * v;
        const z = box.center.z + sin * box.halfWidth * u + cos * box.halfDepth * v;
        const ground = groundAt(x, z);
        low = Math.min(low, ground);
        high = Math.max(high, ground);
      }
      const top = high + plan.rise;
      const bottom = low - FOOT;
      colliders.push({
        id: `platform:${plan.id}:${polygonIndex}:${boxIndex}`,
        position: new THREE.Vector3(box.center.x, (top + bottom) / 2, box.center.z),
        quaternion: new THREE.Quaternion().setFromAxisAngle(UP, -box.yaw),
        halfExtents: new THREE.Vector3(box.halfWidth, (top - bottom) / 2, box.halfDepth),
      });
    });
  });
  return colliders;
}
