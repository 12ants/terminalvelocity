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
import { hypot2 } from '@/world/hypot';
import * as THREE from 'three';
import type { BridgeCollider } from './bridgeColliders';
import { sampleRoadElevation, type RoadElevationProfile } from './roadElevationProfile';
import { getRoadFamily, PIER_KIND } from './roadStyle';
import { GRADE_TOLERANCE } from './surfaceWays';
import {
  STREET_COVER_MIN_DEPTH,
  TUNNEL_ROOF,
  TUNNEL_SHOULDER,
  TUNNEL_WALL_THICKNESS,
  type TunnelPlan,
  type TunnelRunKind,
} from './tunnelPlan';
import { createSpatialGrid } from '@/world/spatialGrid';
import type { LocalPoint, WorldRoad } from '@/world/types';

export interface TunnelSpot {
  kind: TunnelRunKind;
  /** The tunnel road's height across from the point: under the shoulder, it is what a
   * foot or a wheel off the carriageway stands on. */
  floor: number;
  /** On the tunnel road's own carriageway, not its shoulder or under its wall. */
  onRoad?: boolean;
  /** A street at grade is laid over this point of a cutting (streetsAtCuttingsJob): asphalt
   * to stand on, where the cutting's shoulder and wall reach in under its edge. */
  street?: true;
}

export interface TunnelFootprints {
  at(x: number, z: number): TunnelSpot | null;
}

/** What the streets at grade are where the cuttings come up against them. */
export interface CuttingStreets {
  /** A street at grade covers the point. */
  over(x: number, z: number): boolean;
  /** The streets that ended over a road dug under them, each as it is laid now: back at the
   * edge of the cutting, or null with nothing of it left. By road id. */
  trimmed: Map<string, LocalPoint[] | null>;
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
/** Room past a middle strip's own edges, metres: its pieces and its halves only touch. */
const STRIP_SLACK = 0.05;

export function createTunnelFootprints(
  plan: TunnelPlan,
  profiles: ReadonlyMap<string, RoadElevationProfile>,
  streets?: CuttingStreets,
): TunnelFootprints | null {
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
  // The middle strips wider than the shoulders and walls that lie under their roads' reach.
  const strips = plan.medians.flatMap((median) => median.points.slice(1).flatMap((b, index) => {
    const a = median.points[index];
    const room = Math.max(median.room[index], median.room[index + 1]);
    const length = hypot2(b.x - a.x, b.z - a.z);
    if (room <= TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS || length < 1e-6) return [];
    const along = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
    return [{ a, length, along, out: { x: -along.z * median.side, z: along.x * median.side }, room, median, index }];
  }));
  const stripGrid = createSpatialGrid(strips, ({ a, length, room }) => ({
    minX: a.x - length - room, maxX: a.x + length + room, minZ: a.z - length - room, maxZ: a.z + length + room,
  }), { cellMeters: FOOTPRINT_CELL });
  /** The road's height at a point of a middle strip out of its roads' own reach. */
  const stripFloor = (x: number, z: number): number | null => {
    let floor: number | null = null;
    stripGrid.forEachNear(box, ({ a, length, along, out, room, median, index }) => {
      const on = (x - a.x) * along.x + (z - a.z) * along.z;
      const off = (x - a.x) * out.x + (z - a.z) * out.z;
      if (on < -STRIP_SLACK || on > length + STRIP_SLACK || off < 0 || off > room + STRIP_SLACK) return;
      const t = Math.min(1, Math.max(0, on / length));
      const near = median.floor[index] + (median.floor[index + 1] - median.floor[index]) * t;
      const far = median.far[index] + (median.far[index + 1] - median.far[index]) * t;
      floor = near + (far - near) * Math.min(1, off / room);
    });
    return floor;
  };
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
        const distance = hypot2(segment.ax + dx * t - x, segment.az + dz * t - z);
        if (distance > segment.reach || distance >= bestDistance) return;
        best = segment;
        bestDistance = distance;
        bestAlong = along;
      });
      if (!best) {
        const floor = strips.length ? stripFloor(x, z) : null;
        return floor === null ? null : { kind: 'cutting', floor, onRoad: false };
      }
      const found: FootprintSegment = best;
      const spot: TunnelSpot = {
        kind: found.kind,
        floor: sampleRoadElevation(found.profile, bestAlong),
        onRoad: bestDistance <= found.profile.width / 2,
      };
      if (spot.kind === 'cutting' && streets?.over(x, z)) spot.street = true;
      return spot;
    },
  };
}

/** How finely a street's end is walked back out of a cutting, metres. */
const TRIM_STEP = 0.5;
/** A street with less than this left of it outside the cutting is not laid at all. */
const TRIM_MIN_LEFT = 2;
/** Two ends this near are one node: each way was smoothed on its own. */
const SAME_NODE = 0.3;
/** Streets sorted between two yields of streetsAtCuttingsJob. */
const STREETS_PER_YIELD = 200;

/** `points` from `length` metres along it on. */
function withoutFirst(points: readonly LocalPoint[], length: number): LocalPoint[] {
  let left = length;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    if (span > left) return [{ x: a.x + (b.x - a.x) * left / span, z: a.z + (b.z - a.z) * left / span }, ...points.slice(index)];
    left -= span;
  }
  return [];
}

/**
 * Settles who has the ground where a street at grade and a cutting come together, once for
 * what is drawn and what is stood on, which each had a rule of their own:
 *
 * - A street alongside or crossing the edge of a cutting keeps its whole width. Its asphalt
 *   was always laid over the cutting's shoulder and wall; a wheel on it fell through to the
 *   floor, five metres down at Fridhemsplan.
 * - A street that ends over the dug road itself, with nothing of the ground's to run on
 *   into, stops at the edge of the cutting. It was laid out to its end, a tongue of asphalt
 *   in the air over the road (Tegelbacken): the map has them meet, but the one was dug from
 *   under the other.
 *
 * Only under STREET_COVER_MIN_DEPTH, or it is the junction the dig climbs out to.
 */
export function* streetsAtCuttingsJob(
  roads: readonly WorldRoad[],
  profiles: ReadonlyMap<string, RoadElevationProfile>,
  footprints: TunnelFootprints,
  groundAt: (x: number, z: number) => number,
): Generator<void, CuttingStreets, void> {
  const dug = (x: number, z: number): TunnelSpot | null => {
    const spot = footprints.at(x, z);
    return spot?.kind === 'cutting' && groundAt(x, z) - spot.floor >= STREET_COVER_MIN_DEPTH ? spot : null;
  };
  const streets = roads.filter((road) => road.points.length >= 2 && road.structure !== 'bridge' && road.structure !== 'tunnel'
    && getRoadFamily(road.kind) !== 'path' && road.kind !== PIER_KIND && !profiles.get(road.id)?.tunnel);
  // The ends standing over a dug road, found first: only they ask who else is at the node.
  const hanging: Array<{ road: WorldRoad; atStart: boolean; end: LocalPoint; met: boolean }> = [];
  let sorted = 0;
  for (const road of streets) {
    if (++sorted % STREETS_PER_YIELD === 0) yield;
    for (const atStart of [true, false]) {
      const end = road.points[atStart ? 0 : road.points.length - 1];
      if (dug(end.x, end.z)?.onRoad) hanging.push({ road, atStart, end, met: false });
    }
  }
  yield;
  if (hanging.length) {
    for (const road of streets) {
      if (++sorted % STREETS_PER_YIELD === 0) yield;
      for (const point of road.points) {
        for (const at of hanging) if (at.road !== road && Math.hypot(at.end.x - point.x, at.end.z - point.z) <= SAME_NODE) at.met = true;
      }
    }
  }
  const trimmed = new Map<string, LocalPoint[] | null>();
  for (const { road, atStart, met } of hanging) {
    if (met) continue;
    const known = trimmed.get(road.id);
    if (known === null) continue;
    const points = (known ?? road.points).slice();
    if (!atStart) points.reverse();
    let along = 0;
    let rest: LocalPoint[] = points;
    while (rest.length > 1 && dug(rest[0].x, rest[0].z)) {
      along += TRIM_STEP;
      rest = withoutFirst(points, along);
    }
    // And its round end, which reaches half its width on past its last point.
    rest = withoutFirst(points, along + road.width / 2);
    const left = rest.reduce((sum, point, index) => (index ? sum + Math.hypot(point.x - rest[index - 1].x, point.z - rest[index - 1].z) : 0), 0);
    if (!atStart) rest.reverse();
    trimmed.set(road.id, left >= TRIM_MIN_LEFT ? rest : null);
  }
  yield;

  const segments: Array<{ ax: number; az: number; bx: number; bz: number; half: number; first: boolean; last: boolean }> = [];
  for (const road of streets) {
    if (++sorted % STREETS_PER_YIELD === 0) yield;
    const points = trimmed.get(road.id) ?? (trimmed.has(road.id) ? [] : null);
    const profile = profiles.get(road.id);
    // Off its grade it is a ramp, stood on as its own surface.
    const laid = points ?? (profile ? profile.samples.map((sample) => sample.point) : road.points);
    const low = (index: number) => {
      const sample = points || !profile ? null : profile.samples[index];
      return !sample || sample.grade === undefined || Math.abs(sample.height - sample.grade) <= GRADE_TOLERANCE;
    };
    const half = road.width / 2;
    for (let index = 1; index < laid.length; index += 1) {
      if (!low(index - 1) || !low(index)) continue;
      const a = laid[index - 1];
      const b = laid[index];
      segments.push({ ax: a.x, az: a.z, bx: b.x, bz: b.z, half, first: index === 1, last: index === laid.length - 1 });
    }
  }
  yield;
  const grid = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx) - segment.half,
    maxX: Math.max(segment.ax, segment.bx) + segment.half,
    minZ: Math.min(segment.az, segment.bz) - segment.half,
    maxZ: Math.max(segment.az, segment.bz) + segment.half,
  }), { cellMeters: FOOTPRINT_CELL });
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  // One test for every point, which it reads off the box: physics asks some hundred times a
  // tick, and a function made for each was thrown away with it.
  const isOver = (segment: (typeof segments)[number]) => {
    const { minX: x, minZ: z } = box;
    const dx = segment.bx - segment.ax;
    const dz = segment.bz - segment.az;
    const lengthSq = dx * dx + dz * dz;
    const along = lengthSq > 1e-12 ? ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq : 0;
    // Not past its own ends: the road a street runs on into may start its dig there.
    if ((segment.first && along < 0) || (segment.last && along > 1)) return false;
    const t = Math.min(1, Math.max(0, along));
    return hypot2(segment.ax + dx * t - x, segment.az + dz * t - z) <= segment.half;
  };
  return {
    trimmed,
    over: (x, z) => {
      box.minX = box.maxX = x;
      box.minZ = box.maxZ = z;
      return grid.anyNear(box, isOver);
    },
  };
}

/**
 * The ground under (x, z) for a body asking from `maxHeight`, given the terrain there, the
 * highest road surface at or under `maxHeight` (or null), the tunnel footprint there, and how
 * far the streets laid on the terrain stand over it (streetFooting.ts).
 */
export function composeGroundHeight(terrain: number, road: number | null, spot: TunnelSpot | null, maxHeight: number, rise = 0): number {
  const open = road === null ? terrain + rise : Math.max(terrain + rise, road);
  if (!spot) return open;
  if (spot.kind === 'cutting') return spot.street && maxHeight >= terrain ? open : road ?? spot.floor;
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
    // The face under a street's asphalt: traffic runs over it.
    if (wall.lip) continue;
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
