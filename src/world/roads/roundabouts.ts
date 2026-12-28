/**
 * The roundabouts of a snapshot, found by their shape, since the tiles do not say. They do
 * not all say that the ring is one-way either (Nackarondellen's is not), so a roundabout is
 * what streets go round in, in a circle: cut into as many pieces as it has arms, or none, and
 * some of the pieces run on into an arm.
 *
 * What a roundabout is changes what is beside it: nobody walks round the inside of its ring,
 * so its island is a planted middle with a narrow apron and no pavement (islandAreas), its
 * lanes have no lines, and it has no signals.
 */
import type { LocalPoint, WorldRoad } from '@/world/types';
import { PointNodes } from './pointNodes';
import { offsetPaths, polygonPaths, toPolygons } from './polygonOps';
import { getRoadFamily, PIER_KIND } from './roadStyle';
import type { SurfaceArea, SurfaceWay } from './roadSurface';

export interface Roundabout {
  centre: LocalPoint;
  /** The middle of its lanes, once round; the first point is not repeated. */
  points: LocalPoint[];
  /** Mean distance from the centre to that line. */
  radius: number;
  /** Half the carriageway's width, its widest. */
  halfWidth: number;
  /** The roads round it, some of them with an arm of it on. */
  roads: ReadonlySet<WorldRoad>;
}

const SAME_NODE = 0.3;
/** The middle of the lanes of a mini roundabout goes round at 5 m or so; the largest in
 * greater Stockholm at 45. Past that it is a one-way block. */
const MIN_RADIUS = 4;
const MAX_RADIUS = 60;
/** How far a ring's points may lie from its mean radius, as a share of it: an oval passes, a
 * block of one-way streets with four corners (0.17 for a square) does not. */
const MAX_OUT_OF_ROUND = 0.15;
/** And how much of the round's area it must hold: a circle 1, a square 0.79, which its own
 * corners tell from a ring of few points (0.83 for a hexagon). */
const MIN_ROUNDNESS = 0.82;

/** A ring drawn a point a metre is 380 of them; and a walk that never comes back stops. */
const MAX_POINTS = 600;

interface Step { from: Node; to: Node; x: number; z: number; length: number; road: WorldRoad }
interface Node { point: LocalPoint; out: Step[] }

/** Once round from `start`, always by the way that turns most to `side`; null where that does
 * not come back within a roundabout's length. */
function round(start: Node, first: Step, side: 1 | -1): Pick<Roundabout, 'points' | 'halfWidth' | 'roads'> | null {
  const points = [start.point];
  const roads = new Set([first.road]);
  let step = first;
  let length = 0;
  while (step.to !== start) {
    length += step.length;
    if (length > 2 * Math.PI * MAX_RADIUS || points.length > MAX_POINTS) return null;
    points.push(step.to.point);
    let next: Step | null = null;
    let most = -Infinity;
    for (const candidate of step.to.out) {
      if (candidate.to === step.from) continue;
      const turn = side * Math.atan2(step.x * candidate.z - step.z * candidate.x, step.x * candidate.x + step.z * candidate.z);
      if (turn > most) { most = turn; next = candidate; }
    }
    if (!next) return null;
    step = next;
    roads.add(step.road);
  }
  if (points.length < 5) return null;
  return { points, roads, halfWidth: Math.max(...[...roads].map((road) => road.width)) / 2 };
}

function asRoundabout({ points, halfWidth, roads }: Pick<Roundabout, 'points' | 'halfWidth' | 'roads'>): Roundabout | null {
  let twice = 0;
  let x = 0;
  let z = 0;
  let along = 0;
  const [{ x: ox, z: oz }] = points;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index];
    const b = points[(index + 1) % points.length];
    const cross = (a.x - ox) * (b.z - oz) - (b.x - ox) * (a.z - oz);
    twice += cross;
    x += (a.x + b.x - 2 * ox) * cross;
    z += (a.z + b.z - 2 * oz) * cross;
    along += Math.hypot(b.x - a.x, b.z - a.z);
  }
  if (Math.abs(twice) < 1 || (2 * Math.PI * Math.abs(twice)) / (along * along) < MIN_ROUNDNESS) return null;
  const centre = { x: ox + x / (3 * twice), z: oz + z / (3 * twice) };
  const distances = points.map((point) => Math.hypot(point.x - centre.x, point.z - centre.z));
  const radius = distances.reduce((sum, distance) => sum + distance, 0) / distances.length;
  if (radius < MIN_RADIUS || radius > MAX_RADIUS) return null;
  if (distances.some((distance) => Math.abs(distance - radius) > MAX_OUT_OF_ROUND * radius)) return null;
  return { centre, points, radius, halfWidth, roads };
}

/** Roads filed or walked from between two yields. */
const ROADS_PER_YIELD = 200;
const NODES_PER_YIELD = 400;

/** A ring bends all the way round, so some way of it bends this much, radians, within this many
 * metres: at the largest radius 25 m is 24 degrees. The rest of the map is not looked at. */
const BEND = (20 * Math.PI) / 180;
const BEND_WITHIN = 25;

function bendsRound(points: readonly LocalPoint[]): boolean {
  let from = 1;
  let turned = 0;
  let along = 0;
  const turnAt = (index: number) => {
    const a = points[index - 1];
    const b = points[index];
    const c = points[index + 1];
    const [ux, uz, vx, vz] = [b.x - a.x, b.z - a.z, c.x - b.x, c.z - b.z];
    return Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz);
  };
  const lengthTo = (index: number) => Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  for (let index = 1; index < points.length - 1; index += 1) {
    turned += turnAt(index);
    if (index > from) along += lengthTo(index);
    while (along > BEND_WITHIN) {
      turned -= turnAt(from);
      from += 1;
      along -= lengthTo(from);
    }
    if (Math.abs(turned) >= BEND) return true;
  }
  return false;
}

/** Every roundabout among `roads`, in slices. */
export function* findRoundaboutsJob(roads: readonly WorldRoad[]): Generator<void, Roundabout[], void> {
  const streets = roads.filter((road) => road.points.length >= 2 && road.structure !== 'tunnel'
    && road.kind !== PIER_KIND && getRoadFamily(road.kind) !== 'path');
  const nodes = new PointNodes<Node>(SAME_NODE);
  const starts: Node[] = [];
  let done = 0;
  for (const road of streets) {
    done += 1;
    if (done % ROADS_PER_YIELD === 0) yield;
    const points = road.points;
    let from: Node | null = null;
    for (const point of points) {
      const node = nodes.ensure(point, () => ({ point, out: [] }));
      if (from && from !== node) {
        const x = node.point.x - from.point.x;
        const z = node.point.z - from.point.z;
        const along = { length: Math.hypot(x, z), road };
        from.out.push({ from, to: node, x, z, ...along });
        // One marked one-way still leads back along itself here, or a ring drawn both ways
        // round, in two halves, would not be one.
        node.out.push({ from: node, to: from, x: -x, z: -z, ...along });
      }
      if (from !== node) from = node;
    }
    if (bendsRound(points)) starts.push(nodes.at(points[points.length >> 1])!);
  }
  yield;
  const found: Roundabout[] = [];
  let walked = 0;
  for (const node of starts) {
    walked += 1;
    if (walked % NODES_PER_YIELD === 0) yield;
    if (found.some((known) => onRing(known, node.point))) continue;
    for (const step of node.out) {
      const ring = round(node, step, 1) ?? round(node, step, -1);
      const roundabout = ring && asRoundabout(ring);
      if (!roundabout) continue;
      if (!found.some(({ centre }) => Math.hypot(centre.x - roundabout.centre.x, centre.z - roundabout.centre.z) < roundabout.radius)) found.push(roundabout);
      break;
    }
  }
  return found;
}

export function findRoundabouts(roads: readonly WorldRoad[]): Roundabout[] {
  const job = findRoundaboutsJob(roads);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Whether a point of a road lies on the roundabout's ring, and not out along an arm. */
export function onRing({ centre, radius }: Roundabout, { x, z }: LocalPoint): boolean {
  return Math.abs(Math.hypot(x - centre.x, z - centre.z) - radius) <= Math.max(1, MAX_OUT_OF_ROUND * radius);
}

/** The apron of paving round the inside of a roundabout, metres: what a bus's rear wheels
 * run over, and no pavement. */
const ISLAND_APRON = 1.2;
/** An island whose planted middle would be narrower than this across is paved whole. */
const MIN_PLANTED = 5;

/**
 * What the sidewalk's plan is told of a roundabout's island: the apron round it, whatever its
 * arms' pavements, and its middle, which none of theirs reaches into. By the arms' own
 * pavements an island was paved to their widths from as many sides, a ring of paving 10 m
 * wide on one side and 7 on the other round a crooked patch of grass.
 */
export function islandAreas({ points, radius, halfWidth }: Roundabout): SurfaceArea[] {
  const ring = polygonPaths(points, []);
  // Under the carriageway's edge, which is cut out of it.
  const [outer] = toPolygons(offsetPaths(ring, 1 - halfWidth));
  if (!outer) return [];
  if (2 * (radius - halfWidth - ISLAND_APRON) < MIN_PLANTED) return [{ outer: outer.outer, holes: [] }];
  const [middle] = toPolygons(offsetPaths(ring, -halfWidth - ISLAND_APRON));
  if (!middle) return [{ outer: outer.outer, holes: [] }];
  return [{ outer: outer.outer, holes: [middle.outer] }, { outer: middle.outer, holes: [], clear: true }];
}

/** A crossing within this of a roundabout's outer kerb is one of its own, metres: a car or two
 * back from the give-way line, never a block away. */
const BESIDE = 30;

export function besideRoundabout({ centre, radius, halfWidth }: Roundabout, { x, z }: LocalPoint): boolean {
  return Math.hypot(x - centre.x, z - centre.z) < radius + halfWidth + BESIDE;
}

/** Whether every point of the ring is on a street of the ground's own surface. */
export function liesOnGround({ points }: Roundabout, ways: readonly SurfaceWay[]): boolean {
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const { x, z } of points) {
    box.minX = Math.min(box.minX, x);
    box.maxX = Math.max(box.maxX, x);
    box.minZ = Math.min(box.minZ, z);
    box.maxZ = Math.max(box.maxZ, z);
  }
  const drawn = new PointNodes<true>(SAME_NODE);
  for (const { layer, points: along } of ways) {
    if (layer !== 'carriageway' && layer !== 'cobble') continue;
    for (const point of along) if (point.x >= box.minX - 1 && point.x <= box.maxX + 1 && point.z >= box.minZ - 1 && point.z <= box.maxZ + 1) drawn.ensure(point, () => true);
  }
  return points.every((point) => drawn.at(point));
}
