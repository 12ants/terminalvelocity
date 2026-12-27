/**
 * A street that ends on a raised road climbs to it.
 *
 * Ways that meet at a node are brought to one height by the profile builder. Some streets
 * meet a road with no node between them: the map's tiles left it out, and roadCurves.ts will
 * not make one near a junction or the foot of a bridge, where a node pulls the raised road
 * down to the street as much as the street up to it. Such a street ran on along the ground and
 * stopped under the side of the ramp. The rule:
 *
 *     where a street's end lies on another road, it is at that road's height there, and it is
 *     the street that gives way: the road it joins stays as it was.
 *
 * It lies on that road for as long as it is on its lanes, a few metres where it comes in
 * square and all the way where it runs in alongside, and eases down from there, over as long
 * as a gentle slope takes. Where the next junction is nearer it is down by that junction's
 * lanes: two streets that part at a sharp angle are one surface until they have. One with too
 * little room for a slope a car can take is left on the ground: it ends under the ramp.
 */
import type { LocalPoint, WorldRoad } from '@/world/types';
import type { RoadElevationProfile, RoadElevationSample } from './roadElevationProfile';
import { createSpatialGrid } from '@/world/spatialGrid';

/** How near a road's middle an end lies on it, metres: roadCurves.ts's RUNS_INTO. */
const ON_ROAD = 1.5;
/** Nearer in height than this they meet as it is, metres. */
const MEETS = 0.1;
/** The slope the street is let down at, and the steepest it may be where there is less room.
 * Of the middle of the ease, which is its steepest. */
const EASE_SLOPE = 0.08;
const STEEPEST = 0.17;
/** An eased line's steepest slope over its mean one. */
const EASE_PEAK = 1.5;
/** The most of a street, metres, that is looked at for the lanes it lies on, and the most of
 * it that two streets parting are taken to share. */
const LONGEST = 200;
const MOST_SHARED = 16;
/** Metres between the heights along an ease. */
const EASE_STEP = 2;
/** Two ways' points this near each other are a node of both, metres. */
const NODE = 0.75;
const ROADS_PER_YIELD = 400;

export interface JoinedEndsOptions {
  isCarriageway: (road: WorldRoad) => boolean;
  /** A road's height and its grade along it where it has no profile: as it lies on the ground. */
  layOnGround: (road: WorldRoad) => RoadElevationSample[];
}

interface Climb {
  road: WorldRoad;
  /** The road it ends on. */
  onto: string;
  atStart: boolean;
  /** The height it has to come to. */
  height: number;
  /** Metres from the end to the first point another way shares, or to its other end, and how
   * many of the last of them lie on that other way's lanes. */
  room: number;
  shared: number;
}

const hold = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export function* joinLooseEndsJob(
  profiles: Map<string, RoadElevationProfile>, roads: readonly WorldRoad[], { isCarriageway, layOnGround }: JoinedEndsOptions,
): Generator<void, number, void> {
  interface Piece { profile: RoadElevationProfile; a: RoadElevationSample; b: RoadElevationSample }
  const byId = new Map(roads.map((road) => [road.id, road]));
  const pieces: Piece[] = [];
  for (const profile of profiles.values()) {
    const road = byId.get(profile.roadId);
    if (!road || profile.tunnel || profile.structure === 'tunnel' || profile.structure === 'bridge' || !isCarriageway(road)) continue;
    const lifted = ({ height, grade }: RoadElevationSample) => height - (grade ?? height) > MEETS;
    for (let index = 1; index < profile.samples.length; index += 1) {
      const a = profile.samples[index - 1];
      const b = profile.samples[index];
      if (lifted(a) || lifted(b)) pieces.push({ profile, a, b });
    }
  }
  if (!pieces.length) return 0;
  const grid = createSpatialGrid(pieces, ({ a, b }) => ({
    minX: Math.min(a.point.x, b.point.x) - ON_ROAD, maxX: Math.max(a.point.x, b.point.x) + ON_ROAD,
    minZ: Math.min(a.point.z, b.point.z) - ON_ROAD, maxZ: Math.max(a.point.z, b.point.z) + ON_ROAD,
  }), { cellMeters: 16 });
  yield;
  const climbs: Climb[] = [];
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let walked = 0;
  for (const road of roads) {
    if (++walked % ROADS_PER_YIELD === 0) yield;
    if (road.points.length < 2 || (road.structure ?? 'ground') !== 'ground' || !isCarriageway(road)) continue;
    for (const atStart of [true, false]) {
      const { x, z } = road.points[atStart ? 0 : road.points.length - 1];
      box.minX = box.maxX = x;
      box.minZ = box.maxZ = z;
      let nearest = ON_ROAD;
      let found: { onto: string; height: number } | null = null;
      grid.forEachNear(box, ({ profile, a, b }) => {
        if (profile.roadId === road.id) return;
        const dx = b.point.x - a.point.x;
        const dz = b.point.z - a.point.z;
        const t = hold(((x - a.point.x) * dx + (z - a.point.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
        const away = Math.hypot(a.point.x + dx * t - x, a.point.z + dz * t - z);
        if (away >= nearest) return;
        nearest = away;
        found = { onto: profile.roadId, height: a.height + (b.height - a.height) * t };
      });
      if (found) climbs.push({ road, atStart, ...(found as { onto: string; height: number }), room: Infinity, shared: 0 });
    }
  }
  if (!climbs.length) return 0;
  yield;

  // How far each has to do it in: to the first point of it another way has too.
  const cell = (value: number) => Math.floor(value / NODE);
  const keyOf = (cx: number, cz: number) => cx * 4_194_304 + cz;
  const wanted = new Map<number, Array<{ climb: Climb; at: LocalPoint; along: number; toEnd: LocalPoint }>>();
  for (const climb of climbs) {
    const points = climb.atStart ? climb.road.points : climb.road.points.slice().reverse();
    let along = 0;
    points.forEach((at, index) => {
      if (index > 0) along += Math.hypot(at.x - points[index - 1].x, at.z - points[index - 1].z);
      const entry = { climb, at, along, toEnd: directionTo(at, points[index - 1] ?? at) };
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          const key = keyOf(cell(at.x) + dx, cell(at.z) + dz);
          const filed = wanted.get(key);
          if (filed) filed.push(entry);
          else wanted.set(key, [entry]);
        }
      }
    });
    climb.room = along;
  }
  for (const road of roads) {
    if (++walked % ROADS_PER_YIELD === 0) yield;
    if (!isCarriageway(road)) continue;
    road.points.forEach((point, index) => {
      for (const { climb, at, along, toEnd } of wanted.get(keyOf(cell(point.x), cell(point.z))) ?? []) {
        if (climb.road === road || climb.onto === road.id || along > climb.room || Math.hypot(at.x - point.x, at.z - point.z) > NODE) continue;
        // Another street ending at the same spot climbs with it.
        const ends = index === 0 || index === road.points.length - 1;
        if (along < NODE && ends && climbs.some((other) => other.road === road && Math.abs(other.height - climb.height) < MEETS)) continue;
        if (along < climb.room) climb.shared = 0;
        climb.room = along;
        for (const next of [road.points[index - 1], road.points[index + 1]]) {
          if (next) climb.shared = Math.max(climb.shared, sharedLanes(directionTo(point, next), toEnd, road.width, climb.road.width));
        }
      }
    });
  }

  let joined = 0;
  for (const { road, onto, atStart, height, room, shared } of climbs) {
    const known = profiles.get(road.id);
    if (known && known.tunnel) continue;
    const through = profiles.get(onto)!;
    const laid = known ? known.samples : layOnGround(road);
    if (laid.length < 2) continue;
    const total = laid[laid.length - 1].distanceAlong;
    const end = laid[atStart ? 0 : laid.length - 1];
    // Neither down under the ground it lies on.
    if (Math.abs(height - end.height) <= MEETS || height < (end.grade ?? end.height) - MEETS) continue;
    const inwardOf = (sample: RoadElevationSample) => (atStart ? sample.distanceAlong : total - sample.distanceAlong);
    const reach = Math.min(room, LONGEST);
    const samples = withStations(laid, atStart ? 0 : total, atStart ? reach : total - reach);
    const easeOver = (rise: number, slope: number) => (EASE_PEAK * Math.abs(rise)) / slope;
    const outward = atStart ? samples : samples.slice().reverse();
    // On the road it joins: how far, leaving room to come down in, and how much higher that is.
    const most = Math.max(room / 3, room - shared - easeOver(height - end.height, EASE_SLOPE));
    let flat = 0;
    let rise = height - end.height;
    let tilt = 0;
    const lying = new Map<RoadElevationSample, { rise: number; tilt: number }>();
    for (let index = 0; index < outward.length; index += 1) {
      const sample = outward[index];
      const inward = inwardOf(sample);
      const [from, to] = index + 1 < outward.length ? [sample, outward[index + 1]] : [outward[index - 1], sample];
      const heading = atStart ? directionTo(from.point, to.point) : directionTo(to.point, from.point);
      const on = inward <= most ? onLanes(through, sample.point, heading, road.width) : null;
      if (on === null) break;
      flat = inward;
      rise = on.height - sample.height;
      tilt = on.tilt;
      lying.set(sample, { rise, tilt });
    }
    const ease = Math.min(room - flat, Math.max(easeOver(rise, STEEPEST), Math.min(room - shared - flat, easeOver(rise, EASE_SLOPE))));
    if (ease <= 0 || easeOver(rise, STEEPEST) > ease + 1e-6) continue;
    const eased = samples.map((sample) => {
      const t = hold((inwardOf(sample) - flat) / ease, 0, 1);
      const share = 1 - t * t * (3 - 2 * t);
      if (share <= 0) return sample;
      const on = lying.get(sample);
      return { ...sample, height: sample.height + (on?.rise ?? rise * share), tilt: (sample.tilt ?? 0) * (1 - share) + (on?.tilt ?? tilt * share) };
    });
    if (known) Object.assign(known, { samples: eased, joins: [...(known.joins ?? []), onto] });
    else profiles.set(road.id, { roadId: road.id, structure: 'ground', layer: road.layer ?? 0, width: road.width, samples: eased, unresolvedCrossings: [], joins: [onto] });
    joined += 1;
  }
  return joined;
}

/** The unit vector from `a` to `b`, or none where they are one point. */
function directionTo(a: LocalPoint, b: LocalPoint): LocalPoint {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  return length > 1e-6 ? { x: (b.x - a.x) / length, z: (b.z - a.z) / length } : { x: 0, z: 0 };
}

/** How far along itself, metres, a street `width` wide going `way` from a point still lies on
 * the lanes of one `across` wide going `other` from it. */
function sharedLanes(other: LocalPoint, way: LocalPoint, across: number, width: number): number {
  const cos = other.x * way.x + other.z * way.z;
  // The street itself, carried on.
  if (cos < -0.7) return 0;
  return Math.min(MOST_SHARED, (across / 2 + (width / 2) * Math.max(0, cos)) / Math.max(0.2, Math.sqrt(Math.max(0, 1 - cos * cos))));
}

/** The height of `profile`'s road at `point`, and how much higher it is under the right-hand
 * kerb of a street `width` wide going `heading` there than under the left, as a sample's
 * tilt has it: one that lay level across a road on a slope stood up from it on one side.
 * Null where that street is off its lanes. */
function onLanes(profile: RoadElevationProfile, point: LocalPoint, heading: LocalPoint, width: number): { height: number; tilt: number } | null {
  let nearest = Infinity;
  let on: { height: number; tilt: number } | null = null;
  for (let index = 1; index < profile.samples.length; index += 1) {
    const a = profile.samples[index - 1];
    const b = profile.samples[index];
    const dx = b.point.x - a.point.x;
    const dz = b.point.z - a.point.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) continue;
    const t = hold(((point.x - a.point.x) * dx + (point.z - a.point.z) * dz) / (length * length), 0, 1);
    const away = Math.hypot(a.point.x + dx * t - point.x, a.point.z + dz * t - point.z);
    if (away >= nearest) continue;
    nearest = away;
    const along = Math.abs((dx * heading.x + dz * heading.z) / length);
    on = away <= profile.width / 2 + (width / 2) * along ? {
      height: a.height + (b.height - a.height) * t,
      tilt: ((b.height - a.height) / length) * ((dz * heading.x - dx * heading.z) / length) * width,
    } : null;
  }
  return on;
}

/** `samples` with one at least every EASE_STEP between `from` and `to` along them. */
function withStations(samples: readonly RoadElevationSample[], from: number, to: number): RoadElevationSample[] {
  const [low, high] = from < to ? [from, to] : [to, from];
  const out: RoadElevationSample[] = [];
  samples.forEach((sample, index) => {
    const before = samples[index - 1];
    if (before) {
      const first = Math.max(before.distanceAlong, low);
      const last = Math.min(sample.distanceAlong, high);
      const steps = last > first ? Math.ceil((last - first) / EASE_STEP) : 0;
      const run = sample.distanceAlong - before.distanceAlong;
      for (let step = 0; step <= steps && steps > 0; step += 1) {
        const at = first + ((last - first) * step) / steps;
        if (at - before.distanceAlong < 0.05 || sample.distanceAlong - at < 0.05) continue;
        const t = (at - before.distanceAlong) / run;
        const mix = (a: number, b: number) => a + (b - a) * t;
        out.push({
          distanceAlong: at,
          point: { x: mix(before.point.x, sample.point.x), z: mix(before.point.z, sample.point.z) },
          height: mix(before.height, sample.height),
          ...(before.grade !== undefined && sample.grade !== undefined ? { grade: mix(before.grade, sample.grade) } : {}),
          tilt: mix(before.tilt ?? 0, sample.tilt ?? 0),
        });
      }
    }
    out.push(sample);
  });
  return out;
}
