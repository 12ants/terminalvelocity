/**
 * Pure routing over the world's road polylines: turns the independent per-road
 * lines in WorldData into one connected graph, routes between two points on it
 * with ngraph.path, and samples progress along the resulting path.
 * Framework-agnostic (no THREE, no React, no DOM) in the same spirit as
 * roadStyle.ts, so it can be unit-tested without a WebGL context.
 */
import createGraph, { type Graph } from 'ngraph.graph';
import { nba } from 'ngraph.path';

import { structureInfo } from '@/world/roads/roadElevationProfile';
import { isSurfaceVisible } from '@/world/roads/surfaceVisibility';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { BUS_DIMENSIONS } from './busGeometry';
import { smoothSeries } from './smoothSeries';
import { isBusDrivableKind, PIER_KIND, roadRank } from '@/world/roads/roadStyle';
import { wrapAngle } from '@/world/angle';

/**
 * A junction: the merged position of every road point the snap below folded together
 * (ids are the plain integers it hands out), and whether any of those roads is drawn.
 *
 * `drawn` is what lets a route begin and end where the player can see a road. The graph
 * has to keep hidden ways (a tunnel, an underpass) so a route can still pass under
 * something, but a bus that sets off from one appears out of the grass, drives through
 * whatever stands over the tunnel, and reads the tunnel's missing name off its sign.
 */
interface RoadJunction extends LocalPoint {
  drawn: boolean;
}

/**
 * Cost per meter of travelling a link from `fromId` to `toId`: 1 on a drawn road,
 * HIDDEN_ROAD_COST on one whose surface is never drawn, either times WRONG_WAY_COST
 * against a one-way road's traffic. Never below 1, because the straight-line heuristic
 * findRoute hands the path finder is only admissible while no meter costs less than a
 * meter.
 */
export interface RoadLink {
  weight: number;
  /** The same for a car (driveRouting.ts), which a slow street and the wrong way cost more. */
  drive: number;
}

export type RoadGraph = Graph<RoadJunction, RoadLink>;

/**
 * How many meters of drawn road one meter of hidden road is worth to the router.
 *
 * Hidden roads stay routable, since a few of them are the only way across (a short
 * underpass, a tunnel under a railway), but at equal cost the router took them whenever
 * they were shorter. The opening ride's first 760m climbed the Södra länken ramp and ran
 * along the motorway tunnel, so on screen the bus crossed grass and drove through
 * houses. Measured on the shipped tiles, over the opening ride and 30 random routes of
 * up to 2.5km: at 2 to 4 the opening ride still spends 20m underground and the random
 * routes 370 to 700m; 6 is the lowest weight at which both bottom out, and nothing
 * changes above it.
 */
export const HIDDEN_ROAD_COST = 6;

/**
 * How many times more a meter driven against a one-way road's traffic costs than one
 * driven with it. A cost rather than a missing link: a hard one-way graph disconnects at
 * every tile seam and 2m snap that drops a junction, and then finds no route at all.
 *
 * The tiles' direction is worth trusting: on over 99% of the shipped tiles' one-way dual
 * carriageways the opposite carriageway lies to the left, where right-hand traffic puts
 * it. With one-way ignored, 36% of the meters across 30 random routes ran against
 * traffic. At 2 that falls to 11% for 5.5% more route length. Each step above buys
 * less: going to 3 removes 0.77m of wrong way per extra meter driven, and by 10 the
 * router prefers a tunnel to a one-way street.
 */
export const WRONG_WAY_COST = 2;

/**
 * WRONG_WAY_COST for auto drive. Dearer than the bus's, since a car can go round the block:
 * at the bus's 2, one metre in twenty of the drives measured on the shipped tiles ran against
 * a one-way street. Still a price and not a ban, for the few streets with no other way in.
 */
const DRIVE_WRONG_WAY_COST = 8;

/** HIDDEN_ROAD_COST for auto drive. Where tunnels are not dug, the car drives over the top of
 * one and into the houses on it, so it goes a long way round instead. */
const DRIVE_HIDDEN_COST = 25;

/** Lanes for buses alone, which OpenMapTiles has as a class of its own. */
const BUSWAY_KIND = 'busway';
const DRIVE_BUSWAY_COST = 4;

/** What a metre costs a car by the road's rank (roadRank): it holds its cruise on a through
 * road, slows for a street's bends and crossings, and creeps through a yard. */
const DRIVE_RANK_COST = [1.8, 1.25, 1] as const;

/**
 * How close two points from *different* roads must be to count as the same
 * junction. WorldRoad polylines carry no shared intersection identity — each
 * road is projected independently — so a real OSM intersection node shows up as
 * two coordinates a fraction of a meter apart. 2m is well under the smallest
 * real road spacing here and comfortably over that drift.
 */
const DEFAULT_SNAP_EPSILON = 2;

/**
 * How far from a pick a junction on a drawn road may be and still be preferred over a
 * nearer one on a hidden road. A pick a few meters from a tunnel ramp is meant for the
 * street beside it; snapping onto the ramp is what started the opening ride underground.
 * Wide because graph nodes are polyline vertices, not points along the road, and because
 * a pick can sit right over a tunnel: the opening ride's destination does, and its
 * nearest drawn junction is 144m away. Beyond this the pick really is nowhere near a
 * drawn road, and the nearest junction of any kind is the honest answer.
 */
export const DRAWN_SNAP_REACH = 250;

/**
 * Row stride of the snap merge's integer cell keys. A key is `column * CELL_KEY_STRIDE +
 * row`, a number rather than a "column:row" string because nine of them are looked up per
 * road point, and a string key allocates on every one.
 *
 * Distinct cells only share a key once a row index passes half the stride, which at the
 * 2m snap is 2 000 km from the origin. Even then it costs nothing but speed: every
 * candidate a cell hands back is still distance-checked before it is merged.
 */
const CELL_KEY_STRIDE = 2 ** 21;

export function buildRoadGraph(roads: WorldRoad[], snapEpsilon = DEFAULT_SNAP_EPSILON): RoadGraph {
  const graph = createGraph<RoadJunction, RoadLink>();
  const points: RoadJunction[] = [];
  /** Per junction, the level of the roads that run on through it; null where only ends meet. */
  const levels: Array<number | null> = [];
  // Bucketing points into snapEpsilon-sized cells makes the merge O(n) instead of
  // O(n^2) — a corridor fetch can easily hand us tens of thousands of points.
  const byCell = new Map<number, number[]>();

  // A bridge and the street below it can each have a point at the crossing, and are no
  // junction. A road's end joins either: that is how a bridge meets the street at its foot.
  const nodeAt = (point: LocalPoint, drawn: boolean, level: number | null): number => {
    // Check the point's own cell and its 8 neighbours: two points 0.1m apart can
    // still straddle a cell boundary, so the own-cell lookup alone would miss them.
    const cx = Math.round(point.x / snapEpsilon);
    const cz = Math.round(point.z / snapEpsilon);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const candidates = byCell.get((cx + dx) * CELL_KEY_STRIDE + cz + dz);
        if (!candidates) continue;
        for (const index of candidates) {
          const other = points[index];
          if (level !== null && levels[index] !== null && levels[index] !== level) continue;
          if (Math.hypot(other.x - point.x, other.z - point.z) <= snapEpsilon) {
            if (drawn) other.drawn = true;
            levels[index] ??= level;
            return index;
          }
        }
      }
    }
    const index = points.length;
    const merged = { x: point.x, z: point.z, drawn };
    points.push(merged);
    levels.push(level);
    graph.addNode(index, merged);
    const key = cx * CELL_KEY_STRIDE + cz;
    const bucket = byCell.get(key);
    if (bucket) bucket.push(index);
    else byCell.set(key, [index]);
    return index;
  };

  const link = (from: number, to: number, weight: number, drive: number) => {
    // Two roads sharing a segment would otherwise stack a duplicate link the pathfinder
    // relaxes repeatedly. The cheaper one stands for both: a drawn road over a hidden
    // one's segment makes it drawn, and a two-way road over a one-way one makes it two-way.
    if (from === to) return;
    const existing = graph.getLink(from, to);
    if (existing) {
      if (weight < existing.data.weight) existing.data.weight = weight;
      if (drive < existing.data.drive) existing.data.drive = drive;
      return;
    }
    graph.addLink(from, to, { weight, drive });
  };

  const seams: RoadNodes = { roads: [], start: [], nodes: [] };
  for (const road of roads) {
    if (road.points.length < 2) continue;
    // Paved public carriageways only — see isBusDrivableKind. A pier is neither, though
    // its kind falls in the minor family: a route out along one ends in the water.
    if (!isBusDrivableKind(road.kind) || road.kind === PIER_KIND) continue;
    const drawn = isSurfaceVisible(road);
    const weight = drawn ? 1 : HIDDEN_ROAD_COST;
    // Every segment is linked both ways, so the graph connects exactly what it did before
    // one-way roads were known; only the price of the wrong direction differs.
    const along = road.oneway === -1 ? weight * WRONG_WAY_COST : weight;
    const against = road.oneway === 1 ? weight * WRONG_WAY_COST : weight;
    const drive = (drawn ? 1 : DRIVE_HIDDEN_COST) * (road.kind === BUSWAY_KIND
      ? DRIVE_BUSWAY_COST : DRIVE_RANK_COST[Math.min(roadRank(road.kind), DRIVE_RANK_COST.length - 1)]);
    const driveAlong = road.oneway === -1 ? drive * DRIVE_WRONG_WAY_COST : drive;
    const driveAgainst = road.oneway === 1 ? drive * DRIVE_WRONG_WAY_COST : drive;
    const level = roadLevel(road);
    seams.roads.push(road);
    seams.start.push(seams.nodes.length);
    let previous = nodeAt(road.points[0], drawn, null);
    seams.nodes.push(previous);
    for (let index = 1; index < road.points.length; index += 1) {
      const current = nodeAt(road.points[index], drawn, index < road.points.length - 1 ? level : null);
      link(previous, current, along, driveAlong);
      link(current, previous, against, driveAgainst);
      seams.nodes.push(current);
      previous = current;
    }
  }
  seams.start.push(seams.nodes.length);
  joinSeamCopies(graph, points, seams, link);

  return graph;
}

/**
 * How far a road's end may lie off its twin's line and still be joined to it. Every
 * vector tile carries its own copy of a way, clipped the tile buffer (~19.5m at z14) past
 * the tile's edge, and nothing makes the two copies share a vertex there: on the
 * Värmdöleden seam at 18.1934E one tile's copy is a single two-vertex chord, the
 * other's nearest vertex is 13m away, and the 2m snap never meets them. Measured on the
 * shipped tiles, a clipped end lies 0.00 to 0.14m off its twin. A metre is several times
 * that, and far under the 5m or more between any two carriageways a bus could tell
 * apart, so a dead end beside a parallel road is never pulled onto it.
 */
const SEAM_JOIN_TOLERANCE = 1;

/**
 * Cosine above which an end runs along its twin rather than meeting it (about 10
 * degrees). The copies of one way are the same line, measured parallel to four decimals;
 * a street that stops short of a crossing street is at an angle to it, and joining it
 * would invent a junction the map does not have.
 */
const SEAM_JOIN_COSINE = Math.cos((10 * Math.PI) / 180);

/** Cell size of the road-end index the seam join queries, in meters. Coarse, because a
 * clipped copy is often one long chord, and a fine grid would visit hundreds of empty
 * cells along its bounding box for the handful of road ends that are anywhere near it. */
const SEAM_CELL_METERS = 50;

/** Upper bound on the seam join's grid cells, which the cell size grows to respect: 64
 * cells per square kilometre at 50m would otherwise be millions for a city-wide graph. */
const MAX_SEAM_CELLS = 1 << 18;

/** Points at least this far apart are what the seam join reads an end's heading from,
 * so a near-duplicate vertex left by the import does not give it a random one. */
const MIN_HEADING_LEG = 0.5;

/** Every road the graph was built from, with the junction each of its points became:
 * road `r`'s points are `nodes[start[r]]` up to `nodes[start[r + 1] - 1]`. Flat, so the
 * build pays one push per point for it. */
interface RoadNodes {
  roads: WorldRoad[];
  start: number[];
  nodes: number[];
}

/** A number for the level a road runs on, the same for all roads on the ground. */
function roadLevel(road: WorldRoad): number {
  const { structure, layer } = structureInfo(road);
  return structure === 'bridge' ? 100 + layer : structure === 'tunnel' ? -100 + layer : 0;
}

/**
 * How far a road's end may lie off the middle of another road's segment and still be the
 * junction where it meets it, at whatever angle. The tiles drop a street's own point at a
 * side street when it is straight there, so the side street ends on its line and shares no
 * point with it: whole quarters were cut off, and a drive to them found no way. Measured on
 * the shipped tiles such ends lie 0.00 to 0.31m off; one that stops short of a street on
 * purpose is further.
 */
const TEE_JOIN_TOLERANCE = 0.4;

/** Whether two roads could be copies of one way: everything that decides how the graph
 * prices them, and whether it may connect them at all, has to agree. */
function sameWayAttributes(a: WorldRoad, b: WorldRoad): boolean {
  if (a.kind !== b.kind || (a.oneway ?? 0) !== (b.oneway ?? 0)) return false;
  const left = structureInfo(a);
  const right = structureInfo(b);
  return left.structure === right.structure && left.layer === right.layer;
}

/**
 * Cosine above which a link out of a road's end counts as the road carrying on (within
 * 60 degrees of straight ahead). An end is only a seam candidate when nothing does.
 *
 * Not "only one neighbour": where a way crosses a tile corner, the two tiles of one
 * column both clip their copies at the same edge, the copies share that clipped end, and
 * it has two neighbours, both behind it. Saltsjöbadsleden's outbound carriageway beside
 * the start is cut off exactly there.
 */
const CONTINUES_COSINE = 0.5;

/** True when some link out of `node` heads on within CONTINUES_COSINE of (`outX`, `outZ`). */
function continuesForward(graph: RoadGraph, points: RoadJunction[], node: number, outX: number, outZ: number): boolean {
  const links = graph.getLinks(node);
  if (!links) return false;
  const here = points[node];
  for (const link of links) {
    const other = points[(link.fromId === node ? link.toId : link.fromId) as number];
    const dx = other.x - here.x;
    const dz = other.z - here.z;
    const length = Math.hypot(dx, dz);
    if (length > 0 && (dx * outX + dz * outZ) / length > CONTINUES_COSINE) return true;
  }
  return false;
}

/**
 * Index of the nearest point of `road`, walking in from the end at `index`, at least
 * MIN_HEADING_LEG from that end, or -1 when the whole road is shorter than that. The
 * chord between the two is the end's heading.
 */
function headingPoint(road: WorldRoad, index: number): number {
  const end = road.points[index];
  const step = index === 0 ? 1 : -1;
  for (let other = index + step; other >= 0 && other < road.points.length; other += step) {
    const point = road.points[other];
    if (Math.hypot(point.x - end.x, point.z - end.z) >= MIN_HEADING_LEG) return other;
  }
  return -1;
}

/**
 * Joins the copies of a way that two tiles each clipped past their shared edge (see
 * SEAM_JOIN_TOLERANCE). A road end that nothing carries on from (see CONTINUES_COSINE),
 * that lies on the segment of another road with the same attributes, and that runs along
 * it, becomes a junction on that segment: the segment is split there, both halves keeping its weight in each
 * direction, so a one-way twin stays one-way through the join. Both copies' ends are
 * joined, each onto the other, so neither is left as a stub the router could strand a
 * pick on. A side street's end that lies on another street's segment is joined to it the same
 * way (see TEE_JOIN_TOLERANCE).
 *
 * Runs once per graph over every segment, against an index of only those road ends, two
 * per road; the segments are not indexed at all. About 4ms of the opening ride corridor's
 * ~45ms build.
 */
function joinSeamCopies(
  graph: RoadGraph,
  points: RoadJunction[],
  { roads, start, nodes }: RoadNodes,
  link: (from: number, to: number, weight: number, drive: number) => void,
): void {
  // Candidate ends: the index into `nodes` of the end point, its road, and its heading as
  // a unit vector in the order of the road's points.
  const endAt: number[] = [];
  const endRoad: number[] = [];
  const headingX: number[] = [];
  const headingZ: number[] = [];
  /** Whether nothing carries on from the end, which only the seam's copies ask. */
  const endOpen: boolean[] = [];
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (let road = 0; road < roads.length; road += 1) {
    const roadPoints = roads[road].points;
    for (let side = 0; side < 2; side += 1) {
      const index = side === 0 ? 0 : roadPoints.length - 1;
      const inner = headingPoint(roads[road], index);
      if (inner < 0) continue;
      const at = start[road] + index;
      // Outward: from the road's inside towards, and past, this end.
      const outX = roadPoints[index].x - roadPoints[inner].x;
      const outZ = roadPoints[index].z - roadPoints[inner].z;
      const length = Math.hypot(outX, outZ);
      const { x, z } = points[nodes[at]];
      minX = Math.min(minX, x);
      minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x);
      maxZ = Math.max(maxZ, z);
      endAt.push(at);
      endOpen.push(!continuesForward(graph, points, nodes[at], outX / length, outZ / length));
      endRoad.push(road);
      const sign = side === 0 ? -1 : 1;
      headingX.push((sign * outX) / length);
      headingZ.push((sign * outZ) / length);
    }
  }
  if (!endAt.length) return;

  // A flat `row * columns + column` key over the ends' own extent, so every key a segment
  // asks for below is range-checked against it first: a column off the left edge would
  // otherwise wrap onto the far end of the row below. Dense rather than a Map, because
  // nearly every segment lands in cells with no end in them, and an empty dense cell is
  // one array read. The cell grows on a very wide extent so the grid stays bounded.
  const cellMeters = Math.max(SEAM_CELL_METERS, Math.sqrt(((maxX - minX) * (maxZ - minZ)) / MAX_SEAM_CELLS));
  const columns = Math.floor((maxX - minX) / cellMeters) + 1;
  const rows = Math.floor((maxZ - minZ) / cellMeters) + 1;
  const cellCount = columns * rows;
  const cellOf = new Int32Array(endAt.length);
  const cellStart = new Int32Array(cellCount + 1);
  for (let end = 0; end < endAt.length; end += 1) {
    const { x, z } = points[nodes[endAt[end]]];
    const cell = Math.floor((z - minZ) / cellMeters) * columns + Math.floor((x - minX) / cellMeters);
    cellOf[end] = cell;
    cellStart[cell + 1] += 1;
  }
  for (let cell = 0; cell < cellCount; cell += 1) cellStart[cell + 1] += cellStart[cell];
  const cellItems = new Int32Array(endAt.length);
  const filled = cellStart.slice(0, cellCount);
  for (let end = 0; end < endAt.length; end += 1) cellItems[filled[cellOf[end]]++] = end;

  // Per end, the segment it lies nearest to, as the index into `nodes` of the segment's
  // first point, and where along it the end projects.
  const bestSegment = new Int32Array(endAt.length).fill(-1);
  const bestOffset = new Float64Array(endAt.length).fill(Infinity);
  const bestT = new Float64Array(endAt.length);
  /** Whether that segment is the end's own twin, which it is joined to before any other. */
  const bestTwin = new Uint8Array(endAt.length);
  for (let road = 0; road < roads.length; road += 1) {
    const twin = roads[road];
    for (let segment = start[road]; segment < start[road + 1] - 1; segment += 1) {
      const from = nodes[segment];
      const to = nodes[segment + 1];
      if (from === to) continue;
      const a = points[from];
      const b = points[to];
      const firstColumn = Math.max(0, Math.floor((Math.min(a.x, b.x) - SEAM_JOIN_TOLERANCE - minX) / cellMeters));
      const lastColumn = Math.min(columns - 1, Math.floor((Math.max(a.x, b.x) + SEAM_JOIN_TOLERANCE - minX) / cellMeters));
      const firstRow = Math.max(0, Math.floor((Math.min(a.z, b.z) - SEAM_JOIN_TOLERANCE - minZ) / cellMeters));
      const lastRow = Math.min(rows - 1, Math.floor((Math.max(a.z, b.z) + SEAM_JOIN_TOLERANCE - minZ) / cellMeters));
      if (firstColumn > lastColumn || firstRow > lastRow) continue;
      const sx = b.x - a.x;
      const sz = b.z - a.z;
      const length = Math.hypot(sx, sz);
      for (let row = firstRow; row <= lastRow; row += 1) {
        for (let cell = row * columns + firstColumn; cell <= row * columns + lastColumn; cell += 1) {
          for (let item = cellStart[cell]; item < cellStart[cell + 1]; item += 1) {
            const end = cellItems[item];
            const node = nodes[endAt[end]];
            if (node === from || node === to || endRoad[end] === road) continue;
            const p = points[node];
            const t = ((p.x - a.x) * sx + (p.z - a.z) * sz) / (length * length);
            if (t <= 0 || t >= 1) continue;
            const offset = Math.abs((p.x - a.x) * sz - (p.z - a.z) * sx) / length;
            if (offset > SEAM_JOIN_TOLERANCE) continue;
            const cosine = (headingX[end] * sx + headingZ[end] * sz) / length;
            // With a shared `oneway`, the copies agree on the traffic's direction only if
            // they list their points the same way round.
            const alongside = Math.abs(cosine) >= SEAM_JOIN_COSINE;
            const isTwin = alongside && endOpen[end] && !(twin.oneway && cosine < 0) && sameWayAttributes(roads[endRoad[end]], twin);
            const isTee = !alongside && offset <= TEE_JOIN_TOLERANCE && roadLevel(roads[endRoad[end]]) === roadLevel(twin);
            if (!isTwin && !isTee) continue;
            if (isTwin ? bestTwin[end] && offset >= bestOffset[end] : bestTwin[end] || offset >= bestOffset[end]) continue;
            bestTwin[end] = isTwin ? 1 : 0;
            bestSegment[end] = segment;
            bestOffset[end] = offset;
            bestT[end] = t;
          }
        }
      }
    }
  }

  // Grouped by the pair of junctions, not the segment: two roads can share one, and two
  // ends can land on one, and each split must see the others to chain them in order.
  const splits = new Map<number, Array<{ t: number; node: number }>>();
  const nodeCount = points.length;
  for (let end = 0; end < endAt.length; end += 1) {
    const segment = bestSegment[end];
    if (segment < 0) continue;
    const from = nodes[segment];
    const to = nodes[segment + 1];
    // Ordered low to high so a pair has one key; t is flipped to match.
    const key = from < to ? from * nodeCount + to : to * nodeCount + from;
    const t = from < to ? bestT[end] : 1 - bestT[end];
    const node = nodes[endAt[end]];
    const list = splits.get(key);
    if (list) list.push({ t, node });
    else splits.set(key, [{ t, node }]);
  }

  for (const [key, list] of splits) {
    const low = Math.floor(key / nodeCount);
    const high = key - low * nodeCount;
    const forward = graph.getLink(low, high);
    const backward = graph.getLink(high, low);
    if (!forward || !backward) continue;
    const ahead = forward.data;
    const back = backward.data;
    graph.removeLink(forward);
    graph.removeLink(backward);
    list.sort((left, right) => left.t - right.t);
    let previous = low;
    for (const { node } of list) {
      link(previous, node, ahead.weight, ahead.drive);
      link(node, previous, back.weight, back.drive);
      previous = node;
    }
    link(previous, high, ahead.weight, ahead.drive);
    link(high, previous, back.weight, back.drive);
  }
}

function distance(a: LocalPoint, b: LocalPoint): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

interface RouteEnd {
  /** The nearest junction a drawn road touches within DRAWN_SNAP_REACH, else `nearest`. */
  preferred: number;
  /** The nearest junction of any kind. */
  nearest: number;
}

/** Where a pick joins the graph, or null for an empty graph. Linear — it runs twice
 * per route request, not per frame. */
function snapRouteEnd(graph: RoadGraph, point: LocalPoint): RouteEnd | null {
  let nearest = -1;
  let nearestDistance = Infinity;
  let drawn = -1;
  let drawnDistance = DRAWN_SNAP_REACH;
  graph.forEachNode((node) => {
    const d = distance(node.data, point);
    if (d < nearestDistance) {
      nearestDistance = d;
      nearest = node.id as number;
    }
    if (node.data.drawn && d <= drawnDistance) {
      drawnDistance = d;
      drawn = node.id as number;
    }
  });
  if (nearest < 0) return null;
  return { preferred: drawn < 0 ? nearest : drawn, nearest };
}

function searchRoute(graph: RoadGraph, start: number, goal: number): LocalPoint[] | null {
  // Plain points out, so a junction's `drawn` flag stays the graph's business.
  if (start === goal) {
    const { x, z } = graph.getNode(start)!.data;
    return [{ x, z }];
  }
  // Oriented, so each search only follows a link the way it points and its weight is the
  // price of exactly that direction.
  const pathFinder = nba<RoadJunction, RoadLink>(graph, {
    oriented: true,
    distance: (from, to, link) => distance(from.data, to.data) * link.data.weight,
    heuristic: (from, to) => distance(from.data, to.data),
  });
  const found = pathFinder.find(start, goal);
  if (!found.length) return null;
  // ngraph.path returns the path destination-first; every consumer here walks it
  // from the start.
  const path = new Array<LocalPoint>(found.length);
  for (let index = 0; index < found.length; index += 1) {
    const { x, z } = found[found.length - 1 - index].data;
    path[index] = { x, z };
  }
  return path;
}

/**
 * Cheapest path between the two picks, via ngraph.path's NBA* — a bidirectional A*
 * that still guarantees the optimal path, so the distance and ETA quoted to the player
 * are honest rather than merely plausible. Edge cost is the straight-line length times
 * the link's weight; the heuristic is the unweighted straight line, which can never
 * overestimate while no weight is below 1.
 *
 * Each end snaps to a junction on a drawn road when one is within DRAWN_SNAP_REACH. If
 * those two do not connect (a drawn stub can be an island the corridor fetch cut off
 * from everything else) the search is repeated between the nearest junctions of any
 * kind, which is exactly what routing did before drawn roads were preferred: preferring
 * them never loses a route the graph has.
 */
export function findRoute(graph: RoadGraph, startLocal: LocalPoint, destLocal: LocalPoint): LocalPoint[] | null {
  const start = snapRouteEnd(graph, startLocal);
  const goal = snapRouteEnd(graph, destLocal);
  if (!start || !goal) return null;
  const route = searchRoute(graph, start.preferred, goal.preferred);
  if (route || (start.preferred === start.nearest && goal.preferred === goal.nearest)) return route;
  return searchRoute(graph, start.nearest, goal.nearest);
}

/** The largest set of junctions joined to each other, by node id. Links count both ways:
 * wrong way along a one-way street is dear, not forbidden. */
export function mainNetwork(graph: RoadGraph): Set<number> {
  const seen = new Set<number>();
  let largest = new Set<number>();
  graph.forEachNode((node) => {
    if (seen.has(node.id as number)) return;
    const group = new Set([node.id as number]);
    // A set is iterated in the order it is added to, so it is its own queue.
    for (const id of group) {
      seen.add(id);
      graph.forEachLinkedNode(id, (next) => { group.add(next.id as number); }, false);
    }
    if (group.size > largest.size) largest = group;
  });
  return largest;
}

/**
 * findRoute for someone who can cross what is between: where the nearest streets are an
 * island in the map (Kaknästornet's own drive is one), the way starts or ends at the nearest
 * street that leads anywhere. Not for a bus, which would have to drive there over the grass.
 */
export function findRouteAcrossGaps(graph: RoadGraph, startLocal: LocalPoint, destLocal: LocalPoint): LocalPoint[] | null {
  const found = findRoute(graph, startLocal, destLocal);
  if (found) return found;
  const main = mainNetwork(graph);
  const nearest = (point: LocalPoint) => {
    let best = -1;
    let least = Infinity;
    for (const id of main) {
      const away = distance(graph.getNode(id)!.data, point);
      if (away < least) [best, least] = [id, away];
    }
    return best;
  };
  const start = nearest(startLocal);
  return start < 0 ? null : searchRoute(graph, start, nearest(destLocal));
}

/**
 * Default simplification tolerance, in meters. Sized against what actually produces the
 * jitter: road polylines are Chaikin-smoothed on import (geo.smoothPolyline), which
 * leaves vertices a metre or two apart, and buildRoadGraph then snaps points within
 * DEFAULT_SNAP_EPSILON of each other onto shared junctions. A routed path therefore
 * arrives as a dense chain of ~2m legs whose directions wobble by a few degrees purely
 * from that quantization.
 *
 * That wobble is what buildRideProfile reads as cornering. Its corner radius is
 * `0.5 * min(inLeg, outLeg) / tan(halfAngle)`, so a 2m leg turning a few degrees implies
 * a radius of a few metres, which implies a speed of a few m/s — everywhere, on a
 * straight road. Observed effect: the bus ran the whole opening route at about 6 km/h.
 *
 * Slightly above the snap epsilon, so the quantization is removed and real geometry is
 * not. Comfortably under BUS_CORNER_CUT (3m), the distance the bus is already allowed to
 * cut inside a corner, so nothing here makes the ride leave the carriageway.
 */
const PATH_SIMPLIFY_TOLERANCE = 2.5;

/**
 * Ramer-Douglas-Peucker: drops every vertex within `tolerance` of the straight line
 * between the vertices that survive around it, keeping both endpoints exactly. Iterative
 * rather than recursive because a long route arrives with thousands of vertices.
 */
export function simplifyPath(path: LocalPoint[], tolerance = PATH_SIMPLIFY_TOLERANCE): LocalPoint[] {
  if (path.length < 3 || tolerance <= 0) return path;
  const keep = new Uint8Array(path.length);
  keep[0] = 1;
  keep[path.length - 1] = 1;

  const toleranceSquared = tolerance * tolerance;
  const stack: Array<[number, number]> = [[0, path.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    if (last - first < 2) continue;
    const a = path[first];
    const b = path[last];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;

    let farthest = -1;
    let farthestSquared = toleranceSquared;
    for (let index = first + 1; index < last; index += 1) {
      const point = path[index];
      // A degenerate span (the route doubling back on itself) has no line to measure
      // against, so fall back to distance from the shared endpoint.
      const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(
        0,
        ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared,
      ));
      const offX = point.x - (a.x + dx * t);
      const offZ = point.z - (a.z + dz * t);
      const distanceSquared = offX * offX + offZ * offZ;
      if (distanceSquared > farthestSquared) {
        farthest = index;
        farthestSquared = distanceSquared;
      }
    }

    if (farthest < 0) continue;
    keep[farthest] = 1;
    stack.push([first, farthest], [farthest, last]);
  }

  return path.filter((_, index) => keep[index] === 1);
}

/** Total length of a path in meters — the picker's distance readout and its ETA
 * (length / BUS_SPEED) both come from this. */
export function pathLength(path: LocalPoint[]): number {
  let total = 0;
  for (let index = 1; index < path.length; index += 1) total += distance(path[index - 1], path[index]);
  return total;
}

/** Top cruise speed in m/s (~45 km/h). The bus only reaches this on a long
 * straight — see RideProfile for what actually caps it moment to moment. */
export const BUS_SPEED = 12.5;
/**
 * Pull-away rate, m/s². Deliberately lethargic: this is a long old bus with a big
 * naturally-aspirated engine and a manual box, and the several seconds it takes to reach
 * town speed from a stop is most of what makes it feel like one rather than like a
 * scaled-up car.
 */
export const BUS_ACCEL = 1.15;
/** Comfortable service-brake rate, m/s². Also the rate the backward pass assumes
 * when deciding how early to start slowing for a corner. Drum brakes on a loaded
 * chassis: it sheds speed rather better than it gains it, but not sharply. */
export const BUS_BRAKE = 2.5;
/** Braking rate, m/s², for pulling in to a stop the rider asked for. Firmer than the
 * service rate the corner planning assumes: at 2.5 a stop asked for at cruise took over
 * five seconds of slow coasting, which read as the button not having worked. 4.5 is a
 * driver who heard the bell and means it, still short of an emergency stop. */
export const BUS_STOP_BRAKE = 4.5;
/** Lateral acceleration a seated passenger tolerates, m/s². This is what turns a
 * corner's geometry into a speed: v = sqrt(a_lat * r). Low, because standing
 * passengers on a high-floored bus are what actually sets it. */
const BUS_LATERAL_ACCEL = 1.3;
/**
 * How far, in meters, the bus is allowed to cut inside a corner of the polyline.
 * Without this the "largest arc that fits between the legs" would let a right-angle
 * junction between two 300m streets be taken on a 150m radius — geometrically
 * valid, but it would sail through the buildings and never slow down. Roughly half
 * a carriageway.
 */
const BUS_CORNER_CUT = 3;
/** Floor on corner speed — a hairpin in the road graph should slow the bus to a
 * crawl, not to a dead stop it can never leave. */
export const BUS_MIN_CORNER_SPEED = 2.5;
/** The profile drives the target speed to 0 at both ends of the path, so an
 * integrator with no floor would approach the terminus asymptotically and never
 * reach it. This is the creep that guarantees forward progress. */
export const BUS_CREEP_SPEED = 0.5;
/** How close to the path's end counts as arrived, in meters. */
export const RIDE_ARRIVAL_EPSILON = 0.3;

/**
 * Precomputed speed plan for one route. `vertexSpeed[i]` is the fastest the bus
 * may be going as it passes vertex `i` while still being able to brake, at
 * BUS_BRAKE, for every corner that comes after it — the standard backward pass
 * used by racing-line and CNC feed planners. With it, the per-frame speed limit
 * is O(log n) instead of a scan over the whole remaining path.
 */
/**
 * One corner of a route whose geometry the bus cannot actually get round: the largest
 * arc that fits the polyline (bounded by BUS_CORNER_CUT the way every corner is, so a
 * flagged corner is not merely tight against an arbitrary cut budget) is still tighter
 * than BUS_DIMENSIONS.minTurnRadius, the radius its front-axle Ackermann lock permits at
 * full steer. See backlog item 2: "no silent corner clipping is accepted".
 */
interface CornerInfeasibility {
  /** Index into the profile's path/cumulative/vertexSpeed arrays. */
  index: number;
  /** Distance from the route start, in meters — where to point a diagnostic at. */
  atDistance: number;
  /** Largest radius the corner's own geometry admits, in meters. */
  radius: number;
  /** BUS_DIMENSIONS.minTurnRadius: the radius this corner falls short of. */
  minTurnRadius: number;
}

/**
 * Precomputed speed plan for one route. `vertexSpeed[i]` is the fastest the bus
 * may be going as it passes vertex `i` while still being able to brake, at
 * BUS_BRAKE, for every corner that comes after it — the standard backward pass
 * used by racing-line and CNC feed planners. With it, the per-frame speed limit
 * is O(log n) instead of a scan over the whole remaining path.
 */
export interface RideProfile {
  path: LocalPoint[];
  /** Distance from the path start to each vertex; same length as `path`. */
  cumulative: number[];
  vertexSpeed: number[];
  length: number;
  /** Every corner whose geometry is tighter than the bus's minimum turn radius. Empty
   * for a feasible route. A non-empty list still gets a (necessarily optimistic, since
   * the geometry does not actually admit it) speed plan back — buildRideProfile never
   * throws — but a caller must surface this rather than silently starting a ride that
   * will clip the corner; see describeInfeasibility and routeFeasibility. */
  infeasible: CornerInfeasibility[];
  /** Set by easeRideProfile: `vertexSpeed` is then the speed to hold all the way between
   * two points too, rather than only a ceiling as each is passed. */
  eased?: true;
}

export function buildRideProfile(path: LocalPoint[]): RideProfile {
  const count = path.length;
  const cumulative = new Array<number>(count).fill(0);
  for (let index = 1; index < count; index += 1) {
    cumulative[index] = cumulative[index - 1] + distance(path[index - 1], path[index]);
  }
  const vertexSpeed = new Array<number>(count).fill(0);
  if (count < 2) return { path, cumulative, vertexSpeed, length: cumulative[count - 1] ?? 0, infeasible: [] };

  // Corner limit per vertex. The bus starts from rest and ends at rest, so the
  // two endpoints are pinned to 0 rather than given a geometric limit.
  const corner = new Array<number>(count).fill(BUS_SPEED);
  corner[0] = 0;
  corner[count - 1] = 0;
  const infeasible: CornerInfeasibility[] = [];
  for (let index = 1; index < count - 1; index += 1) {
    const inLeg = cumulative[index] - cumulative[index - 1];
    const outLeg = cumulative[index + 1] - cumulative[index];
    if (inLeg <= 0 || outLeg <= 0) continue;
    const headingIn = Math.atan2(path[index].x - path[index - 1].x, path[index].z - path[index - 1].z);
    const headingOut = Math.atan2(path[index + 1].x - path[index].x, path[index + 1].z - path[index].z);
    const deviation = Math.abs(wrapAngle(headingOut - headingIn));
    if (deviation < 1e-3) continue;
    // Two independent bounds on the arc the bus can describe through the corner:
    // the largest one that fits between the legs, and the largest one whose sagitta
    // (how far it strays from the vertex) stays within BUS_CORNER_CUT. Deviation is
    // capped short of π so a near-U-turn gives a tiny radius, not a division blow-up.
    const halfAngle = Math.min(deviation, Math.PI - 0.05) / 2;
    const legRadius = (0.5 * Math.min(inLeg, outLeg)) / Math.tan(halfAngle);
    const cutRadius = BUS_CORNER_CUT / (1 - Math.cos(halfAngle));
    const radius = Math.min(legRadius, cutRadius);
    if (radius < BUS_DIMENSIONS.minTurnRadius) {
      infeasible.push({
        index,
        atDistance: cumulative[index],
        radius,
        minTurnRadius: BUS_DIMENSIONS.minTurnRadius,
      });
    }
    corner[index] = Math.min(BUS_SPEED, Math.max(BUS_MIN_CORNER_SPEED, Math.sqrt(BUS_LATERAL_ACCEL * radius)));
  }

  for (let index = count - 2; index >= 0; index -= 1) {
    const leg = cumulative[index + 1] - cumulative[index];
    vertexSpeed[index] = Math.min(corner[index], Math.sqrt(vertexSpeed[index + 1] ** 2 + 2 * BUS_BRAKE * leg));
  }

  return { path, cumulative, vertexSpeed, length: cumulative[count - 1], infeasible };
}

/** Rate, m/s², the bus slows down at for what it can see coming. Half the service brake:
 * at the full rate every bend in the road threw the riders forward. */
const BUS_EASY_BRAKE = 1.2;
/** Metres the changes between speeding up, holding and slowing down are spread over. */
const BUS_EASE_SPREAD = 4;

/**
 * The speed plan of a line with a point every metre or so (busDriveLine.ts). On those the
 * plain profile is a saw: its ceiling rises between two points and falls back at each, so
 * the bus worked the throttle and the brakes in turn all the way round a bend. Here the
 * plan is the speed itself, slowing down at BUS_EASY_BRAKE, getting going again at
 * BUS_ACCEL, and eased from one into the other.
 */
export function easeRideProfile(profile: RideProfile): RideProfile {
  const { cumulative, vertexSpeed } = profile;
  const count = vertexSpeed.length;
  if (count < 3) return profile;
  // Squared speeds, which change evenly with distance under an even push or brake.
  const squared = Float64Array.from(vertexSpeed, (speed) => speed * speed);
  for (let index = 1; index < count; index += 1) {
    squared[index] = Math.min(squared[index], squared[index - 1] + 2 * BUS_ACCEL * (cumulative[index] - cumulative[index - 1]));
  }
  for (let index = count - 2; index >= 0; index -= 1) {
    squared[index] = Math.min(squared[index], squared[index + 1] + 2 * BUS_EASY_BRAKE * (cumulative[index + 1] - cumulative[index]));
  }
  const eased = smoothSeries(squared, (BUS_EASE_SPREAD * (count - 1)) / profile.length);
  return { ...profile, vertexSpeed: Array.from(eased, (value) => Math.sqrt(Math.max(0, value))), eased: true };
}

/**
 * Human-readable diagnostic for a route's infeasible corners — what a caller should log
 * or surface rather than letting the bus silently clip the corner at whatever speed
 * buildRideProfile's (necessarily optimistic) plan gives it. Empty string for a feasible
 * route.
 */
export function describeInfeasibility(infeasible: CornerInfeasibility[]): string {
  if (!infeasible.length) return '';
  const worst = infeasible.reduce((min, corner) => (corner.radius < min.radius ? corner : min));
  const plural = infeasible.length === 1 ? '' : 's';
  return (
    `Route has ${infeasible.length} corner${plural} tighter than the bus can turn ` +
    `(worst: ${worst.radius.toFixed(1)}m radius at ${worst.atDistance.toFixed(0)}m, ` +
    `minimum turn radius is ${worst.minTurnRadius.toFixed(1)}m).`
  );
}

/** Fastest the bus may be going `traveled` meters in, given everything ahead of it. */
export function profileSpeedLimit(profile: RideProfile, traveled: number): number {
  const count = profile.path.length;
  if (count < 2) return 0;
  const position = Math.min(Math.max(traveled, 0), profile.length);

  // Last vertex at or before `position`, clamped so `index + 1` is always valid.
  let low = 0;
  let high = count - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (profile.cumulative[middle] <= position) low = middle;
    else high = middle - 1;
  }
  const index = Math.min(low, count - 2);

  if (profile.eased) {
    const from = profile.vertexSpeed[index] ** 2;
    const to = profile.vertexSpeed[index + 1] ** 2;
    const leg = profile.cumulative[index + 1] - profile.cumulative[index];
    return Math.sqrt(from + (to - from) * (leg > 0 ? (position - profile.cumulative[index]) / leg : 1));
  }
  const toNextVertex = Math.max(0, profile.cumulative[index + 1] - position);
  return Math.min(BUS_SPEED, Math.sqrt(profile.vertexSpeed[index + 1] ** 2 + 2 * BUS_BRAKE * toNextVertex));
}

/**
 * Seconds the ride will actually take, by integrating the same accelerate/brake
 * rule the runtime uses. `length / BUS_SPEED` would badly under-count a route
 * that is mostly corners, and the picker quotes this number to the player before
 * they commit to the trip.
 */
export function estimateRideDuration(profile: RideProfile): number {
  if (profile.length <= RIDE_ARRIVAL_EPSILON) return 0;
  const step = 0.25;
  let elapsed = 0;
  let traveled = 0;
  let speed = 0;
  // Bounded so a pathological profile can't hang the picker; at the creep floor
  // this still covers a route of ~1.5 km.
  for (let iteration = 0; iteration < 12000 && traveled < profile.length - RIDE_ARRIVAL_EPSILON; iteration += 1) {
    speed = advanceRideSpeed(speed, profileSpeedLimit(profile, traveled), step);
    traveled += speed * step;
    elapsed += step;
  }
  return elapsed;
}

/**
 * One accelerate-or-brake integration step, shared by the runtime and the ETA
 * estimate so the quoted time matches the ride the player gets.
 *
 * `floor` defaults to the creep speed so a mid-route bus never stalls on the
 * profile's asymptotic approach to a corner. Pass 0 when the bus is deliberately
 * pulling up at a stop and must actually reach standstill.
 */
export function advanceRideSpeed(
  speed: number, limit: number, dt: number, floor = BUS_CREEP_SPEED, brake = BUS_BRAKE,
): number {
  const next = speed < limit
    ? Math.min(limit, speed + BUS_ACCEL * dt)
    : Math.max(limit, speed - brake * dt);
  return Math.max(floor, next);
}

/** Meters needed to brake from `speed` to standstill at `brake` (BUS_BRAKE unless
 * given). Used to pick the point a requested stop can actually be made at, rather than
 * stopping dead. */
export function busStopDistance(speed: number, brake = BUS_BRAKE): number {
  return (speed * speed) / (2 * brake);
}

/** Speed ceiling that still allows a full stop `remaining` meters from here at `brake`. */
export function stoppingSpeedLimit(remaining: number, brake = BUS_BRAKE): number {
  return Math.sqrt(Math.max(0, 2 * brake * remaining));
}

interface RideSample {
  point: LocalPoint;
  /** Radians, matching the renderer's forward = (sin h, 0, cos h) convention. */
  heading: number;
  arrived: boolean;
}

/**
 * Position and heading `traveled` meters along `path`. Guards both degenerate
 * inputs the picker can legitimately produce: a single-point path (start and
 * destination snapped to the same graph node) and zero-length legs (duplicate
 * points from the snap merge) — neither may divide by zero.
 */
export function sampleRide(path: LocalPoint[], traveled: number): RideSample {
  if (!path.length) return { point: { x: 0, z: 0 }, heading: 0, arrived: true };
  if (path.length === 1) return { point: { x: path[0].x, z: path[0].z }, heading: 0, arrived: true };

  let remaining = Math.max(0, traveled);
  for (let index = 1; index < path.length; index += 1) {
    const from = path[index - 1];
    const to = path[index];
    const legLength = distance(from, to);
    const heading = Math.atan2(to.x - from.x, to.z - from.z);
    if (legLength <= 0) continue;
    if (remaining <= legLength) {
      const t = remaining / legLength;
      return {
        point: { x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t },
        heading,
        arrived: false,
      };
    }
    remaining -= legLength;
  }

  const last = path[path.length - 1];
  const previous = path[path.length - 2];
  return { point: { x: last.x, z: last.z }, heading: Math.atan2(last.x - previous.x, last.z - previous.z), arrived: true };
}
