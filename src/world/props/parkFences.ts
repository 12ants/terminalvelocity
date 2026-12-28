/**
 * The low iron fence round a park, and round a playground.
 *
 * The map says where a park ends (OpenMapTiles' `grass` cut as `park`), but its outline is
 * drawn to whatever lies beside it: often down the middle of the street, or over the pavement
 * this world lays wider than the real one. So the streets and their pavements are taken out of
 * the park first, and the fence runs a step inside what is left. Only then is it laid out, in
 * sections, and a section stands or not as a whole:
 *
 * - none where a way of any kind crosses the line, which is how one gets in, whether or not
 *   footpaths are drawn (they are not, by default);
 * - none between two parks that touch, nor along a tile's seam, where one park goes on as
 *   another polygon;
 * - and an opening every ENTRANCE_EVERY sections, for a park the map gives no paths.
 *
 * What it stands beside this build (a lamp, a tree, a doorway) is the street layer's to ask
 * (`standingFences`). Planning is pure; no WebGL context is needed.
 */
import * as THREE from 'three';

import { pointInFootprint, pointSegmentDistanceSquared, ringBounds, segmentsCross } from '@/world/geo';
import { polygonArea } from '@/world/orientedRect';
import { withWear } from '@/world/render/wear';
import {
  bufferPolylines, cleanPaths, differencePaths, offsetPaths, polygonPaths, toPolygons, type ClipPaths,
} from '@/world/roads/polygonOps';
import { MAJOR_PAVEMENT_WIDTH, pavementWidthFor, takesPavement } from '@/world/roads/pavements';
import { isPointOnAnyRoad, MAX_ROAD_HALF_WIDTH } from '@/world/roads/roadClearance';
import { getRoadFamily } from '@/world/roads/roadStyle';
import { boundsOfPoints, createSpatialGridJob, memoizedSpatialGrid, type Bounds, type SpatialGrid } from '@/world/spatialGrid';
import type { LocalPoint, WorldArea, WorldRoad } from '@/world/types';

/** Knee high: seen over, and stepped over by whoever is on foot. */
export const FENCE_HEIGHT = 0.6;
/** Metres a section is long, about: each side of a park is cut into a whole number. */
const SECTION_LENGTH = 2.4;
/** A side shorter than this is a corner's rounding, and joined to the next. */
const LEAST_SIDE = 1;
/** Kept clear between a pavement's back edge and the fence. */
const STREET_GAP = 0.3;
interface FenceLimits {
  /** Square metres, as mapped, that are worth a fence. */
  area: number;
  /** What is left of it beside its streets, likewise. */
  fenced: number;
  /** Nowhere wider than this, metres, it has none. */
  width: number;
  /** How far inside its edge the fence runs, metres. */
  inset: number;
}
/** A smaller park is a flower bed or a strip between two kerbs, and a narrow one the green
 * between two carriageways, where a fence down either side is a cattle run. */
const PARK_LIMITS: FenceLimits = { area: 400, fenced: 200, width: 8, inset: 0.5 };
/** Down to where a swing no longer fits inside (osmProps.ts), and with its sand inside it. */
const PLAYGROUND_LIMITS: FenceLimits = { area: 60, fenced: 40, width: 6, inset: 0.1 };
/** Sections looked at between two yields. */
const SECTIONS_PER_YIELD = 40;
/** Stretches of street measured against a park's outline between two yields. */
const WAYS_PER_YIELD = 200;
/** Fewer sections than this in a row are left out: a scrap of fence between two openings. */
const MIN_RUN = 3;
/** One section in so many is an opening: about 48 m from one to the next. */
const ENTRANCE_EVERY = 20;
/** Past a section's ends that a way crossing the line still opens it: half a path, and room. */
const CROSSING_REACH = 0.8;
/** Metres beyond the fence that another park is looked for: the inset on both sides, and what
 * two tiles' simplified copies of one edge differ by. */
const NEIGHBOUR_PROBE = 2;
/** Steeper than this it would stand on a wall or a cutting's side. */
const STEEPEST = 0.6;
/** How far a post is sunk, so no light shows under it on a slope. */
const EMBED = 0.08;

export interface FenceSection {
  a: LocalPoint;
  b: LocalPoint;
}

export interface FencePlacement {
  /** The foot's middle. */
  x: number;
  y: number;
  z: number;
  /** Turns local +z along the section. */
  yaw: number;
  length: number;
  /** How much higher its far end stands than its near one. */
  rise: number;
}

/** A park the way the map means it: a mown one with a name or a bench, not a national park,
 * whose border runs through the city and over the water. */
const limitsOf = (area: WorldArea): FenceLimits | null => (area.kind === 'playground' ? PLAYGROUND_LIMITS : area.cover === 'park' ? PARK_LIMITS : null);

export function isFenced(area: WorldArea): boolean {
  const limits = limitsOf(area);
  return limits !== null && (area.rings[0]?.length ?? 0) >= 4 && polygonArea(area.rings[0]) >= limits.area;
}

interface Way { road: WorldRoad; index: number; a: LocalPoint; b: LocalPoint }

const atGrade = (road: WorldRoad) => (road.structure ?? 'ground') !== 'tunnel' && road.structure !== 'bridge';

/** The ways at grade by where they run, once per snapshot. */
const wayGrids = new WeakMap<readonly WorldRoad[], SpatialGrid<Way>>();

function* wayGridJob(roads: readonly WorldRoad[]): Generator<void, SpatialGrid<Way>, void> {
  let grid = wayGrids.get(roads);
  if (!grid) {
    const ways: Way[] = [];
    for (const road of roads) {
      if (!atGrade(road)) continue;
      for (let index = 1; index < road.points.length; index += 1) ways.push({ road, index, a: road.points[index - 1], b: road.points[index] });
    }
    yield;
    grid = yield* createSpatialGridJob(ways, (way) => boundsOfPoints([way.a, way.b]), { cellMeters: 40 });
    wayGrids.set(roads, grid);
  }
  return grid;
}

const parkGrid = memoizedSpatialGrid<readonly WorldArea[], WorldArea>(
  (areas) => areas.filter((area) => limitsOf(area) !== null),
  (area) => boundsOfPoints(area.rings[0] ?? []),
  { cellMeters: 64 },
);

const grown = (box: Bounds, by: number): Bounds => ({ minX: box.minX - by, maxX: box.maxX + by, minZ: box.minZ - by, maxZ: box.maxZ + by });

/** A street that bounds a park, rather than a way into it or through it. */
const boundsPark = (road: WorldRoad) => getRoadFamily(road.kind) !== 'path' && road.kind !== 'service' && road.kind !== 'track';

/** How far from its middle the ground a street takes from a park reaches. */
const streetReach = (road: WorldRoad) => road.width / 2 + (takesPavement(road) ? pavementWidthFor(road) : 0) + STREET_GAP;

/** The streets in or beside the park with their pavements, as strips that may overlap. */
function* streetsJob(park: WorldArea, ways: SpatialGrid<Way>): Generator<void, ClipPaths, void> {
  const ring = park.rings[0];
  const byRoad = new Map<WorldRoad, Set<number>>();
  ways.forEachNear(grown(ringBounds(ring), MAX_ROAD_HALF_WIDTH + MAJOR_PAVEMENT_WIDTH + STREET_GAP), ({ road, index }) => {
    if (!boundsPark(road)) return;
    const own = byRoad.get(road);
    if (own) own.add(index);
    else byRoad.set(road, new Set([index]));
  });
  yield;
  const strips: Array<ReadonlyArray<{ X: number; Y: number }>> = [];
  let looked = 0;
  for (const [road, indices] of byRoad) {
    const reach = streetReach(road);
    // Each stretch that touches the park in one piece: a strip a segment was most of the time
    // a fence took to plan, all of it round ends.
    const lines: LocalPoint[][] = [];
    let last = -1;
    for (const index of [...indices].sort((a, b) => a - b)) {
      const a = road.points[index - 1];
      const b = road.points[index];
      if (++looked % WAYS_PER_YIELD === 0) yield;
      if (!pointInFootprint(a, park.rings) && !ring.some((to, at) => at > 0 && segmentDistanceSq({ a, b }, { a: ring[at - 1], b: to }) < reach * reach)) continue;
      if (last === index - 1) lines[lines.length - 1].push(b);
      else lines.push([a, b]);
      last = index;
    }
    if (lines.length) strips.push(...bufferPolylines(lines, reach));
  }
  return strips;
}

/** A ring's corners without those nearer than LEAST_SIDE to the one before. */
function cornersOf(ring: readonly LocalPoint[]): LocalPoint[] {
  const corners: LocalPoint[] = [];
  for (const point of ring) {
    const last = corners[corners.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.z - last.z) >= LEAST_SIDE) corners.push(point);
  }
  while (corners.length > 1 && Math.hypot(corners[0].x - corners[corners.length - 1].x, corners[0].z - corners[corners.length - 1].z) < LEAST_SIDE) corners.pop();
  return corners;
}

function segmentDistanceSq(p: FenceSection, q: FenceSection): number {
  if (segmentsCross(p.a, p.b, q.a, q.b)) return 0;
  return Math.min(
    pointSegmentDistanceSquared(p.a.x, p.a.z, q.a, q.b), pointSegmentDistanceSquared(p.b.x, p.b.z, q.a, q.b),
    pointSegmentDistanceSquared(q.a.x, q.a.z, p.a, p.b), pointSegmentDistanceSquared(q.b.x, q.b.z, p.a, p.b),
  );
}

/** Whether a way goes through the fence at `section`, rather than along it. */
function isWayIn(section: FenceSection, ways: SpatialGrid<Way>): boolean {
  const { a, b } = section;
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const ux = (b.x - a.x) / length;
  const uz = (b.z - a.z) / length;
  const box = grown(boundsOfPoints([a, b])!, MAX_ROAD_HALF_WIDTH + CROSSING_REACH);
  return ways.anyNear(box, (way) => {
    const dx = way.b.x - way.a.x;
    const dz = way.b.z - way.a.z;
    const run = Math.hypot(dx, dz);
    // Within half a right angle of the fence it runs beside it, as a footway along a street does.
    if (run < 1e-6 || Math.abs(dx * uz - dz * ux) / run < 0.5) return false;
    return segmentDistanceSq(section, way) < (way.road.width / 2 + CROSSING_REACH) ** 2;
  });
}

/**
 * The fence round one park, as runs of sections that follow one another. `ways` is every way
 * on the map, drawn or not: a path that is not drawn is still where people go in.
 */
export function* planParkFenceJob(
  park: WorldArea, parks: readonly WorldArea[], ways: readonly WorldRoad[],
): Generator<void, FenceSection[][], void> {
  const limits = limitsOf(park);
  if (!limits || !isFenced(park)) return [];
  const box = ringBounds(park.rings[0]);
  const wayGrid = yield* wayGridJob(ways);
  const streets = yield* streetsJob(park, wayGrid);
  yield;
  const open = differencePaths(polygonPaths(park.rings[0]), streets);
  const runs: FenceSection[][] = [];
  for (const { outer } of toPolygons(cleanPaths(offsetPaths(open, -limits.inset)))) {
    if (polygonArea(outer) < limits.fenced || offsetPaths(polygonPaths(outer), -limits.width / 2).length === 0) continue;
    yield;
    const corners = cornersOf(outer);
    if (corners.length < 3) continue;
    let twiceArea = 0;
    corners.forEach((from, index) => {
      const to = corners[(index + 1) % corners.length];
      twiceArea += from.x * to.z - to.x * from.z;
    });
    const outward = twiceArea >= 0 ? 1 : -1;
    const others: WorldArea[] = [];
    parkGrid(parks).forEachNear(grown(box, NEIGHBOUR_PROBE), (other) => {
      // Only of its own kind: a playground in a park is fenced off from it.
      if (other !== park && other.kind === park.kind && !others.includes(other)) others.push(other);
    });
    // And along a playground at the park's edge the playground's own fence is enough.
    const playgrounds: WorldArea[] = [];
    if (park.kind !== 'playground') {
      parkGrid(parks).forEachNear(grown(box, NEIGHBOUR_PROBE), (other) => {
        if (other.kind === 'playground' && isFenced(other) && !playgrounds.includes(other)) playgrounds.push(other);
      });
    }
    const standing: Array<FenceSection | null> = [];
    for (let index = 0; index < corners.length; index += 1) {
      const from = corners[index];
      const to = corners[(index + 1) % corners.length];
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      const count = Math.max(1, Math.round(length / SECTION_LENGTH));
      const at = (step: number): LocalPoint => ({ x: from.x + ((to.x - from.x) * step) / count, z: from.z + ((to.z - from.z) * step) / count });
      for (let step = 0; step < count; step += 1) {
        const section = { a: at(step), b: at(step + 1) };
        const middle = { x: (section.a.x + section.b.x) / 2, z: (section.a.z + section.b.z) / 2 };
        const beyond = {
          x: middle.x + ((to.z - from.z) / length) * NEIGHBOUR_PROBE * outward,
          z: middle.z - ((to.x - from.x) / length) * NEIGHBOUR_PROBE * outward,
        };
        const opening = standing.length % ENTRANCE_EVERY === ENTRANCE_EVERY - 1
          || others.some((other) => pointInFootprint(beyond, other.rings))
          || playgrounds.some((other) => pointInFootprint(middle, other.rings))
          || isWayIn(section, wayGrid);
        standing.push(opening ? null : section);
        if (standing.length % SECTIONS_PER_YIELD === 0) yield;
      }
    }
    // Too short a way round to have come to an opening.
    if (!standing.includes(null)) standing[standing.length >> 1] = null;
    runs.push(...runsOf(standing));
  }
  return runs;
}

/** `planParkFenceJob` run to the end. */
export function planParkFence(park: WorldArea, parks: readonly WorldArea[], ways: readonly WorldRoad[]): FenceSection[][] {
  const job = planParkFenceJob(park, parks, ways);
  for (let step = job.next(); ; step = job.next()) if (step.done) return step.value;
}

/** The runs of a closed line of sections, scraps left out. */
function runsOf(standing: ReadonlyArray<FenceSection | null>): FenceSection[][] {
  const gap = standing.indexOf(null);
  // Begun at an opening, so that a run over the line's own start is one run.
  const line = gap < 0 ? standing : [...standing.slice(gap), ...standing.slice(0, gap)];
  const runs: FenceSection[][] = [];
  let run: FenceSection[] = [];
  for (const section of [...line, null]) {
    if (section) {
      run.push(section);
      continue;
    }
    if (run.length >= MIN_RUN) runs.push(run);
    run = [];
  }
  return runs;
}

export interface FenceSite {
  anchor: LocalPoint;
  radius: number;
  /** The ways as drawn, whose surface no fence stands on. */
  drawnRoads: WorldRoad[];
  /** Whether a post can stand here: off the paving, the water, the houses, and clear of what
   * else the street layer has placed. */
  isClear(x: number, z: number): boolean;
  groundAt(x: number, z: number): number;
}

/** The sections of `runs` within reach that can stand where they are, on the ground there. */
export function standingFences(runs: ReadonlyArray<readonly FenceSection[]>, site: FenceSite): FencePlacement[] {
  const { anchor, radius, drawnRoads, isClear, groundAt } = site;
  const placed: FencePlacement[] = [];
  for (const run of runs) {
    let row: FencePlacement[] = [];
    const close = () => {
      // Alone it is a scrap; at the edge of reach it is a run that goes on.
      if (row.length > 1) placed.push(...row);
      row = [];
    };
    for (const { a, b } of run) {
      const x = (a.x + b.x) / 2;
      const z = (a.z + b.z) / 2;
      if ((x - anchor.x) ** 2 + (z - anchor.z) ** 2 > radius * radius) {
        close();
        continue;
      }
      const clear = [a, { x, z }, b].every((point) => isClear(point.x, point.z) && !isPointOnAnyRoad(point.x, point.z, drawnRoads, STREET_GAP));
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const from = clear ? groundAt(a.x, a.z) : 0;
      const rise = clear ? groundAt(b.x, b.z) - from : 0;
      if (!clear || Math.abs(rise) > length * STEEPEST) {
        close();
        continue;
      }
      row.push({ x, y: from + rise / 2, z, yaw: Math.atan2(b.x - a.x, b.z - a.z), length, rise });
    }
    close();
  }
  return placed;
}

/** Rails: from and to over the ground, and how deep, metres. */
const RAILS = [[0.53, 0.6, 0.06], [0.26, 0.3, 0.04]] as const;
/** Along a section, as shares of it, so that the posts of a row stand evenly. */
const POSTS = [-0.25, 0.25] as const;
const POST_SIDE = 0.05;

/**
 * One section a metre long down +z, its foot at the origin: an instance's scale is its length.
 * The rails have no undersides or ends and the posts no feet, which nothing shows: 28
 * triangles. The lower rail and the posts sit under the upper one.
 */
function sectionGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const quad = (...corners: Array<readonly [number, number, number]>) => {
    const base = positions.length / 3;
    for (const corner of corners) positions.push(...corner);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const [bottom, top, across] of RAILS) {
    const x = across / 2;
    quad([x, bottom, 0.5], [x, bottom, -0.5], [x, top, -0.5], [x, top, 0.5]);
    quad([-x, bottom, -0.5], [-x, bottom, 0.5], [-x, top, 0.5], [-x, top, -0.5]);
    quad([-x, top, 0.5], [x, top, 0.5], [x, top, -0.5], [-x, top, -0.5]);
  }
  const half = POST_SIDE / 2;
  const deep = half / SECTION_LENGTH;
  const top = RAILS[0][0];
  for (const at of POSTS) {
    quad([half, -EMBED, at + deep], [half, -EMBED, at - deep], [half, top, at - deep], [half, top, at + deep]);
    quad([-half, -EMBED, at - deep], [-half, -EMBED, at + deep], [-half, top, at + deep], [-half, top, at - deep]);
    quad([-half, -EMBED, at + deep], [half, -EMBED, at + deep], [half, top, at + deep], [-half, top, at + deep]);
    quad([half, -EMBED, at - deep], [-half, -EMBED, at - deep], [-half, top, at - deep], [half, top, at - deep]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // As the railings have, so that both compile to one program.
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  return geometry;
}

/** The dark green of the city's park ironwork. One for the world's lifetime. */
export function createParkFenceMaterial(): THREE.MeshStandardMaterial {
  return withWear(new THREE.MeshStandardMaterial({ color: 0x2f4538, roughness: 0.6, metalness: 0.25 }), { fixed: true, rust: 0.3 });
}

/** All of `fences` as one batch, an instance each, in their order. */
export function createParkFenceInstances(fences: readonly FencePlacement[], material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  group.name = 'world:park-fences';
  const mesh = new THREE.InstancedMesh(sectionGeometry(), material, fences.length);
  mesh.name = 'world:park-fences:sections';
  // Rails this thin are under a texel of the shadow map: a flicker on the grass, not a shadow.
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  const slant = new THREE.Matrix4();
  const at = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  fences.forEach((fence, index) => {
    matrix.compose(at.set(fence.x, fence.y, fence.z), turn.setFromAxisAngle(up, fence.yaw), scale.set(1, 1, fence.length));
    // Slanted with the ground, its posts upright. The shear is in the scaled frame, where the
    // section is one long.
    if (fence.rise) matrix.multiply(slant.makeShear(0, 0, 0, 0, 0, fence.rise));
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  group.add(mesh);
  return group;
}
