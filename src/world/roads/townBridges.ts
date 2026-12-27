/**
 * A town's street bridges: which stay level with their street, while the streets under them
 * go down.
 *
 * A bridge is lifted over the street under it, and out in the open its ramps are banks of
 * grass. In town the street has houses along it, with their doors on the ground: over
 * Hamngatan, Mäster Samuelsgatan and Kungsgatan, Malmskillnadsgatan went up and down three
 * times by as much as five metres, on a bank with its railings at the tops of the shop windows.
 * There it is the streets under it that are cut through the ridge. The rules:
 *
 * - **A short street bridge among houses stays level, and what it crosses goes down**, where
 *   that is nothing but streets on the ground. As far down as the junctions near by let it at a
 *   dig's grade; the bridge is lifted for what is left, and no lower than the lake.
 * - **A tram's rails go down with the street they are set in.**
 * - **A street under two such bridges stays down between them.**
 * - **A low house under one is gone.** It stands under the street, on the lower street's level,
 *   and with the two level it stood across the lanes.
 * - **A low house any other bridge runs through has a gap there**, as wide as the road and what
 *   goes beside it. The two bridges at Tegelbacken and the one over Sveavägen ended in a wall.
 */
import { getRoadFamily, getRoadStyleKey } from './roadStyle';
import { boundsOfPoints, boundsOverlap } from '@/world/spatialGrid';
import { bufferPolylines, differenceToPolygons, offsetPaths, polygonPaths, type ClipPaths } from './polygonOps';
import type { RoadCrossing, RoadElevationSample } from './roadElevationProfile';
import type { LocalPoint, WorldBuilding, WorldRoad } from '@/world/types';

/** A bridge longer than this is a viaduct, which rises off its street whatever stands along
 * it, metres. */
const TOWN_BRIDGE_LENGTH = 90;
/** Road to road under one, metres: 3.8 m for a bus and a tram, and the slab. Less than out on a
 * main road, as an old town's bridges are, and every decimetre is a metre and a half of ramp. */
export const TOWN_CLEARANCE = 4.2;
/** The lowest a street is dug to under one, metres over the sea: the lake stands at 1. */
export const TOWN_LOWEST_BED = 2;
/** How far off a street's edge a tram's rails are still laid in it, metres. */
export const TRACK_IN_STREET = 2.5;
/** The most street between two bridges that it stays down over, metres. */
const STAYS_DOWN = 160;
/** A house no taller than this under a town's bridge goes, metres: a storey or two. */
const LOW_HOUSE = 9;
/** Metres of the bridge's middle that lie over the house before it is under the bridge. */
const UNDER_BRIDGE = 3;
/** Metres between the places along a bridge that houses are looked for at. */
const PROBE_STEP = 1;
/** Within this of where a bridge leaves the ground its road is not yet over a low house's roof,
 * metres along it: 5 m up at the 5 % such a ramp climbs. Further on the house stands under it. */
const CLIMBS_WITHIN = 110;
/** The gap a road has in a house past each edge of it, metres: its pavement and railing, or on a
 * motorway or a trunk road the railing. */
const GAP_WALKED = 3.5;
const GAP_DRIVEN = 1.5;
/** What is left of a house either side is no house where it is narrower than twice this, metres. */
const LEAST_HALF_WIDTH = 2;

function lengthOf(points: readonly LocalPoint[]): number {
  let length = 0;
  for (let at = 1; at < points.length; at += 1) length += Math.hypot(points[at].x - points[at - 1].x, points[at].z - points[at - 1].z);
  return length;
}

/** Whether `road` is a street's own short bridge: no motorway's, slip road's or footpath's. */
function isStreetBridge(road: WorldRoad): boolean {
  return road.structure === 'bridge' && !road.ramp && getRoadFamily(road.kind) !== 'path'
    && getRoadStyleKey(road.kind) !== 'highway' && lengthOf(road.points) <= TOWN_BRIDGE_LENGTH;
}

/** How far along a line the nearest place on it to `point` is, or null past `reach` of it. */
export function nearestAlong(points: readonly LocalPoint[], along: readonly number[], point: LocalPoint, reach: number): number | null {
  let best: number | null = null;
  let least = reach * reach;
  for (let at = 1; at < points.length; at += 1) {
    const a = points[at - 1];
    const dx = points[at].x - a.x;
    const dz = points[at].z - a.z;
    const length = dx * dx + dz * dz;
    const t = length > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / length)) : 0;
    const off = (a.x + dx * t - point.x) ** 2 + (a.z + dz * t - point.z) ** 2;
    if (off >= least) continue;
    least = off;
    best = along[at - 1] + (along[at] - along[at - 1]) * t;
  }
  return best;
}

/**
 * Holds a street down between the stretches it is dug over (`spans`), where they are near each
 * other and no junction between them is held at grade: `caps` lowered to the line from one to
 * the next, in the world's heights. Kungsgatan came up three metres between two bridges a
 * hundred metres apart and went down again.
 */
export function stayDownBetween(
  spans: ReadonlyArray<{ from: number; to: number }>,
  along: readonly number[],
  datum: ArrayLike<number>,
  caps: number[],
  isHeld: (vertex: number) => boolean,
): void {
  const ordered = [...spans].sort((a, b) => a.from - b.from);
  for (let at = 1; at < ordered.length; at += 1) {
    const { to } = ordered[at - 1];
    const { from } = ordered[at];
    if (from <= to || from - to > STAYS_DOWN) continue;
    let first = 0;
    while (first < along.length - 1 && along[first + 1] <= to + 1e-6) first += 1;
    let last = along.length - 1;
    while (last > 0 && along[last - 1] >= from - 1e-6) last -= 1;
    if (last - first < 2 || !Number.isFinite(caps[first]) || !Number.isFinite(caps[last])) continue;
    let held = false;
    for (let vertex = first + 1; vertex < last; vertex += 1) held ||= isHeld(vertex);
    if (held) continue;
    const start = caps[first] + datum[first];
    const end = caps[last] + datum[last];
    for (let vertex = first + 1; vertex < last; vertex += 1) {
      const height = start + ((end - start) * (along[vertex] - along[first])) / (along[last] - along[first]);
      caps[vertex] = Math.min(caps[vertex], height - datum[vertex]);
    }
  }
}

/** From a dug street's kerb to the back of its wall, metres: tunnelPlan.ts's TUNNEL_SHOULDER and
 * TUNNEL_WALL_THICKNESS. */
export const CUTTING_SIDE = 1.4;
/** What a level bridge has past the back of the wall it stands on before it is street again,
 * metres, and over how much of that the slab thins out into the ground. */
const DECK_SEAT = 1.2;
const DECK_LAP = 0.6;
/** Less street than this between two cuttings, or between one and the bridge's end, is deck. */
const STREET_BETWEEN = 4;
const STREET_AT_END = 1.5;

/**
 * The samples of a level bridge with those over what it crosses marked (`over`), and one put in
 * at each end of every such stretch. A town's bridge is mapped to a few metres or to thirty past
 * the wall it stands on, and drawn as a deck that far it was a slab lying on the street: an edge
 * across the asphalt, and a second pavement on the first.
 */
export function markOver(
  samples: readonly RoadElevationSample[],
  bridgeWidth: number,
  over: ReadonlyArray<{ along: number; width: number; sine: number }>,
): RoadElevationSample[] {
  const length = samples[samples.length - 1].distanceAlong;
  const reach = CUTTING_SIDE + DECK_SEAT;
  const spans: Array<{ from: number; to: number }> = [];
  for (const { along, width, sine } of [...over].sort((a, b) => a.along - b.along)) {
    const steep = Math.max(sine, LEAST_SINE);
    const half = (width / 2 + reach + Math.sqrt(1 - Math.min(1, sine) ** 2) * bridgeWidth / 2) / steep;
    const span = { from: along - half, to: along + half };
    if (span.from < STREET_AT_END) span.from = 0;
    if (length - span.to < STREET_AT_END) span.to = length;
    const last = spans[spans.length - 1];
    if (last && span.from - last.to < STREET_BETWEEN) last.to = Math.max(last.to, span.to);
    else spans.push(span);
  }
  const stops = spans.flatMap(({ from, to }) => [from, from + DECK_LAP, to - DECK_LAP, to])
    .filter((at) => at > SAME_PLACE && at < length - SAME_PLACE && !samples.some((sample) => Math.abs(sample.distanceAlong - at) < SAME_PLACE));
  const all = [...samples, ...stops.map((at) => sampleBetween(samples, at))].sort((a, b) => a.distanceAlong - b.distanceAlong);
  return all.map((sample) => {
    const at = sample.distanceAlong;
    const covered = spans.some(({ from, to }) => (from === 0 || at > from + SAME_PLACE) && (to === length || at < to - SAME_PLACE));
    return covered ? { ...sample, over: true as const } : sample;
  });
}

/** The least a crossing's slant counts for (sine), or two ways nearly along each other would
 * reach the length of the bridge. */
const LEAST_SINE = 0.3;
const SAME_PLACE = 0.05;

function sampleBetween(samples: readonly RoadElevationSample[], along: number): RoadElevationSample {
  let next = 1;
  while (next < samples.length - 1 && samples[next].distanceAlong < along) next += 1;
  const a = samples[next - 1];
  const b = samples[next];
  const t = (along - a.distanceAlong) / Math.max(1e-9, b.distanceAlong - a.distanceAlong);
  const mix = (from: number, to: number) => from + (to - from) * t;
  return {
    distanceAlong: along,
    point: { x: mix(a.point.x, b.point.x), z: mix(a.point.z, b.point.z) },
    height: mix(a.height, b.height),
    ...(a.grade === undefined || b.grade === undefined ? {} : { grade: mix(a.grade, b.grade) }),
    ...(a.tilt === undefined && b.tilt === undefined ? {} : { tilt: mix(a.tilt ?? 0, b.tilt ?? 0) }),
  };
}

/** The bridges that stay level with the street they are part of, and what each crosses. */
export function townBridges(
  crossings: readonly RoadCrossing[],
  roadOf: (roadId: string) => WorldRoad,
  inTown: (road: WorldRoad) => boolean,
  isCarriageway: (road: WorldRoad) => boolean,
): Map<string, RoadCrossing[]> {
  const out = new Map<string, RoadCrossing[]>();
  const ruledOut = new Set<string>();
  for (const crossing of crossings) {
    const { roadId, otherRoadId } = crossing;
    if (crossing.resolution !== 'road' || ruledOut.has(roadId)) continue;
    const known = out.get(roadId);
    if (!known) {
      const road = roadOf(roadId);
      if (!isStreetBridge(road) || !isCarriageway(road) || !inTown(road)) {
        ruledOut.add(roadId);
        continue;
      }
    }
    const other = roadOf(otherRoadId);
    // What runs in a tube under it all is dug for on its own.
    if (other.structure === 'tunnel') continue;
    if ((other.structure ?? 'ground') !== 'ground' || (isCarriageway(other) && getRoadStyleKey(other.kind) === 'highway')) {
      ruledOut.add(roadId);
      out.delete(roadId);
      continue;
    }
    if (known) known.push(crossing);
    else out.set(roadId, [crossing]);
  }
  for (const [roadId, over] of out) if (!over.some((crossing) => isCarriageway(roadOf(crossing.otherRoadId)))) out.delete(roadId);
  return out;
}

function inRings(rings: ReadonlyArray<readonly LocalPoint[]>, x: number, z: number): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let at = 0, before = ring.length - 1; at < ring.length; before = at, at += 1) {
      const a = ring[at];
      const b = ring[before];
      if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    }
  }
  return inside;
}

/** The places along `road` houses are looked for at, each with how far along it is. */
function placesAlong({ points }: WorldRoad): Array<LocalPoint & { along: number }> {
  const out: Array<LocalPoint & { along: number }> = [];
  let along = 0;
  for (let at = 1; at < points.length; at += 1) {
    const a = points[at - 1];
    const b = points[at];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.round(length / PROBE_STEP));
    for (let step = 0; step < steps; step += 1) {
      const t = (step + 0.5) / steps;
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, along: along + length * t });
    }
    along += length;
  }
  return out;
}

const pointKey = ({ x, z }: LocalPoint) => `${Math.round(x * 10)},${Math.round(z * 10)}`;

/** How far a place on a bridge is from the ground, along the bridges it is one of a row of. */
function climbOf(bridges: readonly WorldRoad[], roads: readonly WorldRoad[]): (bridge: WorldRoad, along: number) => number {
  const ends = bridges.map(({ points }) => ({ from: pointKey(points[0]), to: pointKey(points[points.length - 1]), length: lengthOf(points) }));
  const away = new Map<string, number>();
  for (const { from, to } of ends) away.set(from, Infinity).set(to, Infinity);
  for (const { structure, kind, points } of roads) {
    if (structure === 'bridge' || getRoadFamily(kind) === 'path') continue;
    for (const point of points) if (away.has(pointKey(point))) away.set(pointKey(point), 0);
  }
  for (let settled = false; !settled;) {
    settled = true;
    for (const { from, to, length } of ends) {
      for (const [one, other] of [[from, to], [to, from]]) {
        const by = away.get(one)! + length;
        if (by >= away.get(other)! || by > CLIMBS_WITHIN) continue;
        away.set(other, by);
        settled = false;
      }
    }
  }
  return (bridge, along) => {
    const { from, to, length } = ends[bridges.indexOf(bridge)];
    return Math.min(away.get(from)! + along, away.get(to)! + length - along);
  };
}

/** `building` with `gaps` cut through it: a house of the same colour for each piece worth one. */
function withGaps(building: WorldBuilding, gaps: ClipPaths): WorldBuilding[] {
  const { id, height, properties, appearance } = building;
  const partOf = building.partOf ?? { id, height, properties, appearance };
  return differenceToPolygons(polygonPaths(building.rings[0], building.rings.slice(1)), gaps)
    .filter(({ outer, holes }) => offsetPaths(polygonPaths(outer, holes), -LEAST_HALF_WIDTH).length > 0)
    .map(({ outer, holes }, index) => ({ ...building, id: index === 0 ? id : `${id}:${index}`, rings: [outer, ...holes], partOf }));
}

/** `buildings` without the low ones a town's street bridge runs over, and with a gap in those
 * another bridge runs through. */
export function withoutHousesUnderStreets(buildings: WorldBuilding[], roads: readonly WorldRoad[]): WorldBuilding[] {
  const bridges = roads.filter((road) => road.structure === 'bridge' && road.points.length > 1 && getRoadFamily(road.kind) !== 'path');
  if (bridges.length === 0) return buildings;
  const strips = bridges.map((road) => ({ road, box: boundsOfPoints(road.points)!, places: null as ReturnType<typeof placesAlong> | null }));
  let climb: ReturnType<typeof climbOf> | null = null;
  let changed = false;
  const out: WorldBuilding[] = [];
  for (const building of buildings) {
    const box = building.height > LOW_HOUSE || (building.minHeight ?? 0) > 0 ? null : boundsOfPoints(building.rings[0] ?? []);
    const through: WorldRoad[] = [];
    let gone = false;
    for (const strip of box ? strips : []) {
      if (!boundsOverlap(strip.box, box!)) continue;
      const inside = (strip.places ??= placesAlong(strip.road)).filter(({ x, z }) => inRings(building.rings, x, z));
      if (inside.length * PROBE_STEP < UNDER_BRIDGE) continue;
      if (isStreetBridge(strip.road)) {
        gone = true;
        break;
      }
      climb ??= climbOf(bridges, roads);
      if (inside.some(({ along }) => climb!(strip.road, along) < CLIMBS_WITHIN)) through.push(strip.road);
    }
    changed ||= gone || through.length > 0;
    if (gone) continue;
    if (through.length === 0) out.push(building);
    else {
      out.push(...withGaps(building, through.flatMap((road) => {
        const driven = getRoadStyleKey(road.kind) === 'highway' || road.kind.startsWith('trunk') || road.ramp;
        return bufferPolylines([road.points], road.width / 2 + (driven ? GAP_DRIVEN : GAP_WALKED), 'butt');
      })));
    }
  }
  return changed ? out : buildings;
}
