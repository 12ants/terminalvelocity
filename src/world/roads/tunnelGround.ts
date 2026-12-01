/**
 * What a body inside a tunnel stands on and runs into: the footprints physics asks "is this
 * point in a tunnel", the one rule that turns that into a ground height, and the walls,
 * ceilings and portals as colliders on the bridge layer (physics/bridgeLayer.ts), which is
 * also what the chase camera's boom casts against, so a ceiling keeps the camera in the tube.
 *
 * The ground is `max(terrain, road)` everywhere else, which is exactly what pushed a car
 * that reached a tunnel back up onto the hill over it. In a cutting the terrain is gone; in
 * a tube it is there, over the roof, and which of the two a body stands on is decided by
 * the height it asks from, the `maxHeight` every ground query already carries.
 */
import * as THREE from 'three';
import type { BridgeCollider } from './bridgeColliders';
import { sampleRoadElevation, type RoadElevationProfile } from './roadElevationProfile';
import {
  TUNNEL_ROOF,
  TUNNEL_SHOULDER,
  TUNNEL_WALL_THICKNESS,
  type TunnelPlan,
  type TunnelRunKind,
} from './tunnelPlan';
import { createSpatialGrid } from '@/world/spatialGrid';

export interface TunnelSpot {
  kind: TunnelRunKind;
  /** The tunnel road's height across from the point: under the shoulder, it is what a
   * foot or a wheel off the carriageway stands on. */
  floor: number;
}

export interface TunnelFootprints {
  at(x: number, z: number): TunnelSpot | null;
}

interface FootprintSegment {
  kind: TunnelRunKind;
  profile: RoadElevationProfile;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  fromAlong: number;
  toAlong: number;
  /** The run's own span along the road: a footprint ends square where its run does. */
  runFrom: number;
  runTo: number;
  reach: number;
}

const FOOTPRINT_CELL = 16;

export function createTunnelFootprints(plan: TunnelPlan, profiles: ReadonlyMap<string, RoadElevationProfile>): TunnelFootprints | null {
  const segments: FootprintSegment[] = [];
  for (const run of plan.runs) {
    const profile = profiles.get(run.roadId);
    if (!profile) continue;
    const reach = profile.width / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    const samples = profile.samples;
    for (let index = 1; index < samples.length; index += 1) {
      const a = samples[index - 1];
      const b = samples[index];
      if (b.distanceAlong < run.from || a.distanceAlong > run.to) continue;
      segments.push({
        kind: run.kind, profile,
        ax: a.point.x, az: a.point.z, bx: b.point.x, bz: b.point.z,
        fromAlong: a.distanceAlong, toAlong: b.distanceAlong,
        runFrom: run.from, runTo: run.to, reach,
      });
    }
  }
  if (segments.length === 0) return null;
  const grid = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx) - segment.reach,
    maxX: Math.max(segment.ax, segment.bx) + segment.reach,
    minZ: Math.min(segment.az, segment.bz) - segment.reach,
    maxZ: Math.max(segment.az, segment.bz) + segment.reach,
  }), { cellMeters: FOOTPRINT_CELL });
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return {
    at(x, z) {
      box.minX = box.maxX = x;
      box.minZ = box.maxZ = z;
      let best: FootprintSegment | null = null;
      let bestDistance = Infinity;
      let bestAlong = 0;
      grid.forEachNear(box, (segment) => {
        const dx = segment.bx - segment.ax;
        const dz = segment.bz - segment.az;
        const lengthSq = dx * dx + dz * dz;
        const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq)) : 0;
        const along = segment.fromAlong + (segment.toAlong - segment.fromAlong) * t;
        if (along < segment.runFrom - 1e-6 || along > segment.runTo + 1e-6) return;
        const distance = Math.hypot(segment.ax + dx * t - x, segment.az + dz * t - z);
        if (distance > segment.reach || distance >= bestDistance) return;
        best = segment;
        bestDistance = distance;
        bestAlong = along;
      });
      if (!best) return null;
      const found: FootprintSegment = best;
      return { kind: found.kind, floor: sampleRoadElevation(found.profile, bestAlong) };
    },
  };
}

/**
 * The ground under (x, z) for a body asking from `maxHeight`, given the terrain there, the
 * highest road surface at or under `maxHeight` (or null), and the tunnel footprint there.
 */
export function composeGroundHeight(terrain: number, road: number | null, spot: TunnelSpot | null, maxHeight: number): number {
  const open = road === null ? terrain : Math.max(terrain, road);
  if (!spot) return open;
  if (spot.kind === 'cutting') return road ?? spot.floor;
  // Asked from the hill over the tube, or with no height to go by (a spawn, a teleport):
  // the hill. Asked from under it: the tunnel.
  if (maxHeight >= terrain) return open;
  return road ?? spot.floor;
}

/**
 * Whether a body at height `y` over (x, z) is inside a tube, under its roof, where the
 * terrain is `terrain`. The water test is asked by where a body is in plan alone, so a car
 * in a tunnel under a lake sank in it: in a tube, under the roof, nothing is in the water.
 */
export function isUnderTubeRoof(spot: TunnelSpot | null, terrain: number, y: number): boolean {
  return spot?.kind === 'tube' && y < terrain - TUNNEL_ROOF;
}

const UP = new THREE.Vector3(0, 1, 0);

/** A level box from `a` to `b` in plan, `bottom` to `top` high, `thickness` across, moved
 * `shift` across toward `side`'s outside. A ramp's 6% over a 2 m station is 12 cm, which a
 * level box per station covers without a step anyone drives into. */
function levelBox(
  id: string,
  a: { x: number; z: number },
  b: { x: number; z: number },
  bottom: number,
  top: number,
  thickness: number,
  shiftX = 0,
  shiftZ = 0,
): BridgeCollider | null {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length < 1e-6 || !(top > bottom)) return null;
  const forward = new THREE.Vector3((b.x - a.x) / length, 0, (b.z - a.z) / length);
  const across = new THREE.Vector3().crossVectors(UP, forward).normalize();
  return {
    id,
    position: new THREE.Vector3((a.x + b.x) / 2 + shiftX, (bottom + top) / 2, (a.z + b.z) / 2 + shiftZ),
    quaternion: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(across, UP, forward)),
    halfExtents: new THREE.Vector3(thickness / 2, (top - bottom) / 2, length / 2),
  };
}

export function tunnelColliders(plan: TunnelPlan): BridgeCollider[] {
  const result: BridgeCollider[] = [];
  const counters = new Map<string, number>();
  const next = (key: string) => {
    const value = counters.get(key) ?? 0;
    counters.set(key, value + 1);
    return value;
  };
  const push = (collider: BridgeCollider | null) => {
    if (collider) result.push(collider);
  };

  for (const wall of plan.walls) {
    for (let index = 1; index < wall.points.length; index += 1) {
      const a = wall.points[index - 1];
      const b = wall.points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      // The wall's line is its inner face: the box stands behind it, out of the roadway.
      const outX = (-(b.z - a.z) / length) * wall.side * (TUNNEL_WALL_THICKNESS / 2);
      const outZ = ((b.x - a.x) / length) * wall.side * (TUNNEL_WALL_THICKNESS / 2);
      push(levelBox(
        `tunnel:${wall.roadId}:wall:${wall.side}:${next(`${wall.roadId}:wall:${wall.side}`)}`,
        a, b,
        Math.min(wall.floor[index - 1], wall.floor[index]),
        Math.max(wall.top[index - 1], wall.top[index]),
        TUNNEL_WALL_THICKNESS, outX, outZ,
      ));
    }
  }
  for (const ceiling of plan.ceilings) {
    for (let index = 1; index < ceiling.points.length; index += 1) {
      const low = Math.min(ceiling.heights[index - 1], ceiling.heights[index]);
      push(levelBox(
        `tunnel:${ceiling.roadId}:ceiling:${next(`${ceiling.roadId}:ceiling`)}`,
        ceiling.points[index - 1], ceiling.points[index],
        low, low + TUNNEL_ROOF,
        (ceiling.halfWidth + TUNNEL_WALL_THICKNESS) * 2,
      ));
    }
  }
  for (const end of plan.ends) {
    const halfSpan = end.halfWidth + TUNNEL_WALL_THICKNESS;
    const a = { x: end.centre.x - end.across.x * halfSpan, z: end.centre.z - end.across.z * halfSpan };
    const b = { x: end.centre.x + end.across.x * halfSpan, z: end.centre.z + end.across.z * halfSpan };
    // A portal is its headwall over the opening; an end wall closes it to the floor.
    const bottom = end.kind === 'portal' ? end.ceiling : end.floor;
    const top = end.kind === 'portal' ? end.top : end.ceiling + TUNNEL_ROOF;
    push(levelBox(`tunnel:${end.roadId}:${end.kind}:${next(`${end.roadId}:${end.kind}`)}`, a, b, bottom, top, TUNNEL_WALL_THICKNESS));
  }
  return result;
}
