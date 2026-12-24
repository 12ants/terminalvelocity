/**
 * The bends of the road network, rounded as one network rather than a way at a time.
 *
 * The map gives a bend a point every ten metres or so, and smoothPolyline rounds it. It
 * leaves a way's own ends alone, so that ways still meet, and the map starts a new way
 * wherever anything about a street changes: its class, its name, its speed limit, a side
 * street, the edge of a tile. A bend that fell on such a node stayed the one sharp corner in
 * a road of curves, in both kerbs and every line painted along it: 200 to 620 of them over
 * 10 degrees in each snapshot counted 2026-12-23. The rule:
 *
 *     a bend is as round where one way ends and the next begins as anywhere along a way.
 *
 * Where two ends carry on into each other the node is moved onto the curve through it, and
 * every other way that ends there goes with it, so what met still meets. A side street that
 * ends part way along another is moved onto that one's curve the same way, on a vertex of
 * both: it only came near before, and the bus's routes (busRouting.ts) are joined by how
 * near. So is a street whose end the map leaves a step off the one it runs into, on whatever
 * layer: with no node to share, its ramp stood 5 m up over the road it joins, closed off
 * with a parapet. And a wide bend is
 * cut once more than a tight one: how straight its pieces look is told by how far they lie
 * off the arc, which grows with their length.
 */
import { cutCorners, smoothPolyline } from '@/world/geo';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { PointNodes } from './pointNodes';
import { getRoadFamily } from './roadStyle';

/** Two ends this near are one node: a tile's seam cuts a way at a few centimetres' odds. */
const SAME_NODE = 0.3;
/** Two ends that turn more than this between them are a corner, not a bend. */
const BEND_MAX = (75 * Math.PI) / 180;
/** And less than this, straight on: smoothPolyline's own threshold. */
const BEND_MIN = 0.08;
/** How far a node may move onto its curve, metres. It is where the map has it, with the
 * buildings and the paths beside it placed to match. */
const MAX_SHIFT = 2;
/** And where one of the two is a bridge or a tunnel. Decks side by side are one where the gap
 * between them is under 5 m (CLOSE_RADIUS), and a node moved far enough to close it
 * part way along leaves the road underneath in a hole through one deck. */
const MAX_BUILT_SHIFT = 0.6;
/** A piece of a bend further than this off its arc is seen as a straight, metres. */
const OFF_ARC = 0.1;
/** A turn under this is the wobble of the tile's own grid, however long its pieces. */
const WOBBLE = 0.04;
/** No vertex is left nearer a node, or another of its way, than this, metres. The road profiles take everything in a
 * square of 0.75 m for one node (JUNCTION_SNAP_METERS), and two of one way inside it made
 * a crossing of a plain bend, which they then held to the ground: 4.9 m of step at the
 * end of a bridge in Sickla. */
const NODE_ROOM = 1.1;
/** A street that ends this near the middle of another runs into it, metres: the tiles' own
 * grid puts what was one point of the map up to a metre apart. */
const RUNS_INTO = 1.5;
/** Nor does it when it lies along the other, as a slip road does where the map stops short of
 * the merge (cosine of 20 degrees), or this near the other's own end, metres, where the two are arms
 * of one junction: joined there they were held to a height the rest of the junction does
 * not have, 1 to 2 m off it at Tegelbacken. */
const ALONG = 0.94;
const OTHERS_END = 7.5;
/** And further from it where it goes onto a bridge: held to the ground there the other had
 * no way left to climb, and lay unrailed on the brink of the motorway its bridge crosses
 * (local -2949, -6074). */
const BRIDGE_END = 20;
/** Cell the loose ends are looked up in, metres. */
const LOOSE_CELL = 16;
const ROADS_PER_YIELD = 500;

interface End {
  road: WorldRoad;
  atStart: boolean;
  /** Unit direction out of the node, and the length of the piece it is read from. */
  x: number;
  z: number;
  length: number;
}

interface Node {
  point: LocalPoint;
  ends: End[];
  /** The first carriageway that goes through without ending, and whether a path does. */
  through: { road: WorldRoad | null; path: boolean };
  /** An end the map left short of the road it runs into (findRunsIntoJob): both are on the
   * ground, so the layer either has is only the order the map draws them in. */
  isLoose?: boolean;
}

const isPath = (road: WorldRoad) => getRoadFamily(road.kind) === 'path';
/** Stairs, platforms and pedestrian streets are laid to their own shapes, square at the end. */
const isShaped = (road: WorldRoad) => Boolean(road.steps || road.platform || road.pedestrian);

/** The angle one end turns by to carry on into the other. */
const turnBetween = (a: End, b: End) => Math.acos(Math.min(1, Math.max(-1, -(a.x * b.x + a.z * b.z))));

/** The two ends at a node that carry on into each other: the widest road's, and of those the
 * pair that turns least. By the turn alone a yard's drive took a slip road's bend from it at
 * Vikdal, being straighter on. Null where none does, where they are straight on, or where another way holds the node. */
function bendAt(node: Node): { a: End; b: End; turn: number } | null {
  if (node.ends.length < 2 || node.through.road) return null;
  const roads = node.ends.filter(({ road }) => !isPath(road));
  // A path keeps to the street it meets, so paths bend only among themselves.
  if (roads.length === 0 && (node.through.path || node.ends.some(({ road }) => isShaped(road)))) return null;
  const candidates = roads.length > 0 ? roads : node.ends;
  let best: { a: End; b: End; turn: number; width: number } | null = null;
  for (let i = 1; i < candidates.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      const turn = turnBetween(candidates[i], candidates[j]);
      if (turn >= BEND_MAX) continue;
      const width = Math.min(candidates[i].road.width, candidates[j].road.width);
      if (!best || width > best.width || (width === best.width && turn < best.turn)) best = { a: candidates[i], b: candidates[j], turn, width };
    }
  }
  return best && best.turn > BEND_MIN ? best : null;
}

/** `points` with none nearer the one before it, or the last, than NODE_ROOM. */
function spaced(points: LocalPoint[]): LocalPoint[] {
  const last = points[points.length - 1];
  const near = (a: LocalPoint, b: LocalPoint) => Math.hypot(a.x - b.x, a.z - b.z) < NODE_ROOM;
  const kept = [points[0]];
  for (let index = 1; index < points.length - 1; index += 1) {
    if (!near(points[index], kept[kept.length - 1]) && !near(points[index], last)) kept.push(points[index]);
  }
  kept.push(last);
  return kept.length === points.length ? points : kept;
}

/** On one level: what crosses over or under a way at a node does not meet it. */
const isLevel = (a: WorldRoad, b: WorldRoad) => (
  (a.structure ?? 'ground') === (b.structure ?? 'ground') && (a.layer ?? 0) === (b.layer ?? 0));

const isGround = (road: WorldRoad) => (road.structure ?? 'ground') === 'ground';

/** The point of the piece from `a` to `b` nearest `point`. */
function nearestOn(a: LocalPoint, b: LocalPoint, point: LocalPoint): LocalPoint {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared > 0 ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared)) : 0;
  return { x: a.x + dx * t, z: a.z + dz * t };
}

/** Puts a vertex on `road` where it passes nearest `point`, and says where that is. */
function vertexNearest(road: WorldRoad, point: LocalPoint): LocalPoint {
  const { points } = road;
  let nearest = points[0];
  let distance = Infinity;
  let after = 0;
  for (let index = 1; index < points.length; index += 1) {
    const at = nearestOn(points[index - 1], points[index], point);
    const away = Math.hypot(at.x - point.x, at.z - point.z);
    if (away < distance) [nearest, distance, after] = [at, away, index];
  }
  // One there already, or as good as: another only makes a piece too short to have a direction.
  const known = [points[after - 1], points[after]].find((vertex) => Math.hypot(vertex.x - nearest.x, vertex.z - nearest.z) < NODE_ROOM);
  if (known) return known;
  road.points = [...points.slice(0, after), nearest, ...points.slice(after)];
  return nearest;
}

const isStraight = (inLength: number, outLength: number, turn: number) => (
  turn > WOBBLE && (turn * Math.min(inLength, outLength)) / 8 > OFF_ARC);

/** Rounds the bends of `roads`, whose points are as the map gives them, in place. */
export function* roundRoadBendsJob(roads: readonly WorldRoad[]): Generator<void, void, void> {
  const nodes = new PointNodes<Node>(SAME_NODE);
  let worked = 0;
  for (const road of roads) {
    if (++worked % ROADS_PER_YIELD === 0) yield;
    const { points } = road;
    if (points.length < 2) continue;
    for (const atStart of [true, false]) {
      const point = atStart ? points[0] : points[points.length - 1];
      const next = atStart ? points[1] : points[points.length - 2];
      const length = Math.hypot(next.x - point.x, next.z - point.z);
      if (length < 1e-6) continue;
      nodes.ensure(point, () => ({ point, ends: [], through: { road: null, path: false } }))
        .ends.push({ road, atStart, x: (next.x - point.x) / length, z: (next.z - point.z) / length, length });
    }
  }
  for (const road of roads) {
    if (++worked % ROADS_PER_YIELD === 0) yield;
    for (let index = 1; index < road.points.length - 1; index += 1) {
      const node = nodes.at(road.points[index]);
      if (!node) continue;
      if (isPath(road)) node.through.path = true;
      else node.through.road ??= road;
    }
  }
  yield;
  for (const node of nodes.values) {
    const bend = bendAt(node);
    if (!bend) continue;
    const { a, b, turn } = bend;
    // A quarter of each piece, as a corner along a way is cut.
    const built = [a, b].some(({ road }) => (road.structure ?? 'ground') !== 'ground');
    const reach = (built ? MAX_BUILT_SHIFT : MAX_SHIFT) / Math.sin(turn / 2);
    const cut = (end: End) => {
      const along = Math.min(end.length / 4, reach);
      return { x: node.point.x + end.x * along, z: node.point.z + end.z * along };
    };
    const cutA = cut(a);
    const cutB = cut(b);
    // Where the line between the cuts passes nearest, not half way along it: a long way
    // meeting a short one drew the node 3 m along itself, and the forks that ended there too.
    const moved = nearestOn(cutA, cutB, node.point);
    for (const end of node.ends) {
      const added = end === a ? [cutA] : end === b ? [cutB] : [];
      const { points } = end.road;
      end.road.points = end.atStart ? [moved, ...added, ...points.slice(1)] : [...points.slice(0, -1), ...added, moved];
    }
  }
  yield;
  for (const road of roads) {
    if (++worked % ROADS_PER_YIELD === 0) yield;
    const points = smoothPolyline(road.points);
    // A path is too narrow for its straight pieces to show.
    road.points = isPath(road) ? points : spaced(cutCorners(points, isStraight));
  }
  yield;
  yield* findRunsIntoJob(roads, nodes.values);
  yield;
  for (const node of nodes.values) {
    const { road: main } = node.through;
    const sides = main ? node.ends.filter(({ road }) => road !== main && !isPath(road) && (node.isLoose || isLevel(road, main))) : [];
    if (!main || sides.length === 0) continue;
    if (++worked % ROADS_PER_YIELD === 0) yield;
    const meeting = vertexNearest(main, node.point);
    for (const { road, atStart } of sides) {
      road.points = atStart ? [meeting, ...road.points.slice(1)] : [...road.points.slice(0, -1), meeting];
    }
  }
}

/** Whether a loose end comes at the piece from `a` to `b` of `road` from the side, clear of
 * that road's ends by `clear`, metres from its first point and its last. */
function runsInto(
  { node, road: ending }: { node: Node; road: WorldRoad }, road: WorldRoad, a: LocalPoint, b: LocalPoint, clear: readonly [number, number],
): boolean {
  const { x, z } = node.point;
  const first = ending.points[0];
  const last = ending.points[ending.points.length - 1];
  const isStart = Math.hypot(first.x - x, first.z - z) < Math.hypot(last.x - x, last.z - z);
  const inner = ending.points[isStart ? 1 : ending.points.length - 2];
  const [ax, az, bx, bz] = [inner.x - x, inner.z - z, b.x - a.x, b.z - a.z];
  if (Math.abs(ax * bx + az * bz) > ALONG * Math.hypot(ax, az) * Math.hypot(bx, bz)) return false;
  return [road.points[0], road.points[road.points.length - 1]].every((end, at) => Math.hypot(end.x - x, end.z - z) >= clear[at]);
}

/** Gives each street's loose end the way it runs into, where the map has no node for it. */
function* findRunsIntoJob(roads: readonly WorldRoad[], nodes: readonly Node[]): Generator<void, void, void> {
  const keyOf = (ix: number, iz: number) => ix * 4_194_304 + iz;
  const cells = new Map<number, Array<{ node: Node; road: WorldRoad; away: number }>>();
  for (const node of nodes) {
    if (node.ends.length !== 1 || node.through.road || node.through.path) continue;
    const [{ road }] = node.ends;
    if (isPath(road) || !isGround(road)) continue;
    const key = keyOf(Math.floor(node.point.x / LOOSE_CELL), Math.floor(node.point.z / LOOSE_CELL));
    const loose = { node, road, away: RUNS_INTO };
    const cell = cells.get(key);
    if (cell) cell.push(loose);
    else cells.set(key, [loose]);
  }
  if (cells.size === 0) return;
  yield;
  const ontoBridge: [Set<WorldRoad>, Set<WorldRoad>] = [new Set(), new Set()];
  for (const { ends } of nodes) {
    if (!ends.some(({ road }) => road.structure === 'bridge')) continue;
    for (const { road, atStart } of ends) ontoBridge[atStart ? 0 : 1].add(road);
  }
  yield;
  let worked = 0;
  for (const road of roads) {
    if (++worked % ROADS_PER_YIELD === 0) yield;
    if (isPath(road) || !isGround(road)) continue;
    const clear: [number, number] = [ontoBridge[0].has(road) ? BRIDGE_END : OTHERS_END, ontoBridge[1].has(road) ? BRIDGE_END : OTHERS_END];
    for (let index = 1; index < road.points.length; index += 1) {
      const a = road.points[index - 1];
      const b = road.points[index];
      const [fromX, toX] = [Math.floor((Math.min(a.x, b.x) - RUNS_INTO) / LOOSE_CELL), Math.floor((Math.max(a.x, b.x) + RUNS_INTO) / LOOSE_CELL)];
      const [fromZ, toZ] = [Math.floor((Math.min(a.z, b.z) - RUNS_INTO) / LOOSE_CELL), Math.floor((Math.max(a.z, b.z) + RUNS_INTO) / LOOSE_CELL)];
      for (let ix = fromX; ix <= toX; ix += 1) {
        for (let iz = fromZ; iz <= toZ; iz += 1) {
          for (const loose of cells.get(keyOf(ix, iz)) ?? []) {
            if (loose.road === road) continue;
            const at = nearestOn(a, b, loose.node.point);
            const away = Math.hypot(at.x - loose.node.point.x, at.z - loose.node.point.z);
            if (away >= loose.away || !runsInto(loose, road, a, b, clear)) continue;
            loose.away = away;
            loose.node.through.road = road;
            loose.node.isLoose = true;
          }
        }
      }
    }
  }
}
