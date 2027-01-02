/**
 * A side street that meets a raised road at its kerb, not in the middle of it.
 *
 * Two roads that cross or join share a node on both centrelines, and each profile is right
 * there. But the through road is flat across, and a side street climbing to it at 8 in 100
 * is still 0.25 m under its surface where it reaches its edge, 3 m short of the node. At
 * half of the raised junctions round Stockholm there was such a step across the mouth of
 * the side street, up to 0.6 m (measured 2026-12-23). On the ground the ground makes them one.
 *
 * So over the through road's half width a side street is put on its surface, and eased back
 * to its own height beyond. Only as far as there is room for: the next junction, what passes
 * over or under, and the ground hold it, and then it goes part of the way.
 */
import { createSpatialGrid } from '@/world/spatialGrid';
import { hypot2 } from '@/world/hypot';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { PointNodes } from './pointNodes';
import { sampleRoadElevation, type RoadCrossing, type RoadElevationProfile, type RoadElevationSample } from './roadElevationProfile';

/** Two arms this straight on from each other (25 degrees) are one road through the node. */
const STRAIGHT = Math.cos((25 * Math.PI) / 180);
/** An arm nearer than this to the through road's direction (30 degrees) merges with it,
 * which mergeLevels.ts has seen to. */
const TURNING = Math.cos((30 * Math.PI) / 180);
/** How far along a way its direction at a node is taken, metres. */
const HEADING = 6;
/** Heights this near at the node are one node, metres. */
const NODE_LEVEL = 0.1;
/** Off its grade by this much somewhere at the node a junction is a raised one, metres. */
const LIFTED = 0.3;
/** A sample this near its grade is on the ground, metres. */
const LANDED = 0.05;
/** Less of a step than this is left, and more is two roads at two levels, metres. */
const LEAST = 0.03;
const MOST = 1.2;
/** The most the easing adds to the side street's own grade, and the least room it takes. */
const EASE_SLOPE = 0.04;
const EASE_LEAST = 24;
/** The same where it leaves the ground, on its way to a tunnel or a bridge at the steepest it may
 * be: gently, or two lanes that go down side by side were eased by as much as each had room for,
 * a step between them. */
const LANDING_SLOPE = 0.02;
/** Steeper than this the easing makes no street that was not. */
const STEEPEST = 0.105;
/** But for one that would be left with more of a step than KERB, metres: up to this. The street
 * up to Gullmarsplan's roundabout climbs at 11 in 100 already, so it was given nothing, and met
 * the ring with a wall half a metre high across its lanes. */
const STEEPEST_TO_JOIN = 0.15;
const KERB = 0.08;
/** Metres between the samples put in to carry the easing. */
const STEP = 4;
/** How near a crossing with another road, past its edge, an easing stops, metres. */
const HEADROOM_REACH = 2;
/** Two arms this far on from each other (60 degrees off straight) are one street round a bend,
 * where a way leaves the ground at it. */
const BENDS = Math.cos((60 * Math.PI) / 180);
/** No street's half is wider than this along the way that leaves it, metres. */
const WIDEST = 12;
/** Samples filed or looked up between two yields. */
const SAMPLES_PER_YIELD = 600;

export interface StreetMouthOptions {
  /** How near two ways' points are the one node, metres. */
  snap: number;
  isCarriageway(roadId: string): boolean;
}

/** A way as it leaves a node: from `at` along it, forward or back. */
interface Arm {
  roadId: string;
  at: number;
  forward: boolean;
  /** Its direction out of the node, a unit vector. */
  x: number;
  z: number;
}

interface NodePoint {
  roadId: string;
  index: number;
  point: LocalPoint;
}

/** `samples` with one at each of `distances` too. */
function withSamplesAt(samples: readonly RoadElevationSample[], distances: readonly number[]): RoadElevationSample[] {
  const wanted = distances.slice().sort((a, b) => a - b);
  const out: RoadElevationSample[] = [];
  let next = 0;
  samples.forEach((b, index) => {
    const a = samples[index - 1];
    while (next < wanted.length && wanted[next] < b.distanceAlong - 0.05) {
      const span = a ? b.distanceAlong - a.distanceAlong : 0;
      const last = out[out.length - 1];
      if (a && span > 0 && wanted[next] > last.distanceAlong + 0.05) {
        const t = (wanted[next] - a.distanceAlong) / span;
        const mix = (from: number, to: number) => from + (to - from) * t;
        out.push({
          distanceAlong: wanted[next],
          point: { x: mix(a.point.x, b.point.x), z: mix(a.point.z, b.point.z) },
          height: mix(a.height, b.height),
          ...(a.grade !== undefined && b.grade !== undefined ? { grade: mix(a.grade, b.grade) } : {}),
          ...(a.tilt !== undefined || b.tilt !== undefined ? { tilt: mix(a.tilt ?? 0, b.tilt ?? 0) } : {}),
        });
      }
      next += 1;
    }
    out.push(b);
  });
  return out;
}

/** Where a road crosses a way: how far along it, how much of it that takes, and which side of it
 * the other passes, 1 over and -1 under, or 0 where it has no height to tell by. */
interface Crossed { along: number; reach: number; passes: number }

/** Per way, the roads over and under it. */
function crossingsOf(crossings: readonly RoadCrossing[], profiles: ReadonlyMap<string, RoadElevationProfile>): Map<string, Crossed[]> {
  const crossed = new Map<string, Crossed[]>();
  for (const { roadId, otherRoadId, distanceAlong, otherDistanceAlong } of crossings) {
    for (const [id, along, other] of [[roadId, distanceAlong, otherRoadId], [otherRoadId, otherDistanceAlong, roadId]] as const) {
      const [own, theirs] = [profiles.get(id), profiles.get(other)];
      const passes = own?.samples.length && theirs?.samples.length
        ? Math.sign(sampleRoadElevation(theirs, id === roadId ? otherDistanceAlong : distanceAlong) - sampleRoadElevation(own, along)) : 0;
      const list = crossed.get(id) ?? [];
      list.push({ along, reach: (profiles.get(other)?.width ?? 8) / 2 + HEADROOM_REACH, passes });
      crossed.set(id, list);
    }
  }
  return crossed;
}

/** Puts the way of `side` on the surface it leaves (`surfaceAt`, metres out from the node) as far
 * as its `mouth`, where it is `step` off it, and eases it back to its own height within `room`. */
function easeMouth(
  profile: RoadElevationProfile, side: Arm, mouth: number, room: number, step: number, surfaceAt: (away: number) => number,
  slope = EASE_SLOPE,
): void {
  const out = side.forward ? 1 : -1;
  const ownAt = (away: number) => sampleRoadElevation(profile, side.at + out * away);
  const over = Math.min(room, Math.max(EASE_LEAST, (1.5 * Math.abs(step)) / slope));
  const share = (away: number) => {
    const t = Math.min(1, Math.max(0, (away - mouth) / over));
    return 1 - t * t * (3 - 2 * t);
  };
  // Where there is little room, or the street is steep, only as much as keeps it no
  // steeper than it was or than STEEPEST.
  const partWithin = (steepest: number) => {
    let part = 1;
    for (let away = mouth; away < mouth + over; away += 2) {
      const before = (ownAt(away + 2) - ownAt(away)) / 2;
      const added = (step * (share(away + 2) - share(away))) / 2;
      const allowed = Math.max(steepest, Math.abs(before));
      if (Math.abs(before + added) > allowed) part = Math.min(part, Math.max(0, (allowed - Math.abs(before)) / Math.abs(added)));
    }
    return part;
  };
  let part = partWithin(STEEPEST);
  if ((1 - part) * Math.abs(step) > KERB) part = Math.max(part, partWithin(STEEPEST_TO_JOIN));
  if (part * Math.abs(step) < LEAST) return;
  const distances = [mouth];
  for (let away = mouth + STEP; away < mouth + over; away += STEP) distances.push(away);
  distances.push(mouth + over);
  profile.samples = withSamplesAt(profile.samples, distances.map((away) => side.at + out * away)).map((sample) => {
    const away = (sample.distanceAlong - side.at) * out;
    if (away <= 0 || away >= mouth + over) return sample;
    const raise = away <= mouth ? surfaceAt(away) - sample.height : step * share(away);
    const height = sample.height + raise * part;
    // Not into the ground.
    return { ...sample, height: Math.max(height, Math.min(sample.height, sample.grade ?? -Infinity)) };
  });
}

export function* levelStreetMouthsJob(
  profiles: Map<string, RoadElevationProfile>,
  crossings: readonly RoadCrossing[],
  { snap, isCarriageway }: StreetMouthOptions,
): Generator<void, void> {
  const offGround = ({ height, grade }: RoadElevationSample) => Math.abs(height - (grade ?? height));
  const points: NodePoint[] = [];
  let work = 0;
  for (const [roadId, { samples, tunnel, structure }] of profiles) {
    if (samples.length < 2 || tunnel || structure === 'tunnel' || !isCarriageway(roadId)) continue;
    if (!samples.some((sample) => offGround(sample) > LIFTED)) continue;
    // Only what is up off the ground: on it the ground makes a junction's streets one, and a
    // city's points are nearly all there.
    samples.forEach((sample, index) => {
      if (offGround(sample) > LANDED) points.push({ roadId, index, point: sample.point });
    });
    work += samples.length;
    if (work > SAMPLES_PER_YIELD) { work = 0; yield; }
  }
  if (!points.length) return;
  work = 0;
  yield;
  const grid = createSpatialGrid(points, ({ point: { x, z } }) => ({ minX: x, maxX: x, minZ: z, maxZ: z }), { cellMeters: 8 });
  yield;

  const armOf = (roadId: string, index: number, forward: boolean): Arm | null => {
    const { samples } = profiles.get(roadId)!;
    const from = samples[index];
    let far: RoadElevationSample | null = null;
    for (let at = index + (forward ? 1 : -1); at >= 0 && at < samples.length; at += forward ? 1 : -1) {
      far = samples[at];
      if (Math.abs(far.distanceAlong - from.distanceAlong) >= HEADING) break;
    }
    if (!far) return null;
    const length = hypot2(far.point.x - from.point.x, far.point.z - from.point.z);
    if (length < 0.5) return null;
    return { roadId, at: from.distanceAlong, forward, x: (far.point.x - from.point.x) / length, z: (far.point.z - from.point.z) / length };
  };

  /** Each junction's arms, and which two are the road through it. */
  const mouths: Array<{ side: Arm; through: [Arm, Arm]; width: number }> = [];
  /** Where each way meets another, as distances along it: an easing stops there. */
  const met = new Map<string, number[]>();
  const seen = new Set<NodePoint>();
  for (const start of points) {
    work += 1;
    if (work > SAMPLES_PER_YIELD) { work = 0; yield; }
    if (seen.has(start)) continue;
    const here: NodePoint[] = [];
    const { x, z } = start.point;
    grid.forEachNear({ minX: x - snap, maxX: x + snap, minZ: z - snap, maxZ: z + snap }, (other) => {
      // One point a way: its samples can lie nearer than the snap.
      if (hypot2(other.point.x - x, other.point.z - z) <= snap && !here.some(({ roadId }) => roadId === other.roadId)) here.push(other);
    });
    if (here.length < 2) continue;
    const samples = here.map(({ roadId, index }) => profiles.get(roadId)!.samples[index]);
    for (const [at, node] of here.entries()) {
      seen.add(node);
      // Not what only passes over or under it there.
      if (!samples.some((other, index) => index !== at && Math.abs(other.height - samples[at].height) <= MOST)) continue;
      const list = met.get(node.roadId);
      if (list) list.push(samples[at].distanceAlong);
      else met.set(node.roadId, [samples[at].distanceAlong]);
    }
    const heights = samples.map(({ height }) => height);
    if (Math.max(...heights) - Math.min(...heights) > NODE_LEVEL) continue;
    const arms = here.flatMap(({ roadId, index }) => [armOf(roadId, index, true), armOf(roadId, index, false)]).filter((arm) => arm !== null);
    if (arms.length < 3) continue;
    let through: [Arm, Arm] | null = null;
    let width = 0;
    for (const [at, a] of arms.entries()) {
      for (const b of arms.slice(at + 1)) {
        // One way goes through however it bends: a small roundabout's ring turns 30 degrees and
        // more at a point, and none of its arms had a road to come up to.
        if (a.x * b.x + a.z * b.z > -(a.roadId === b.roadId ? BENDS : STRAIGHT)) continue;
        const wide = Math.max(profiles.get(a.roadId)!.width, profiles.get(b.roadId)!.width);
        if (wide > width) { through = [a, b]; width = wide; }
      }
    }
    if (!through) continue;
    for (const side of arms) if (!through.includes(side)) mouths.push({ side, through, width });
  }
  if (!mouths.length) return;
  mouths.sort((a, b) => b.width - a.width || (a.side.roadId < b.side.roadId ? -1 : 1) || a.side.at - b.side.at);
  yield;

  const crossed = crossingsOf(crossings, profiles);
  for (const { side, through } of mouths) {
    const profile = profiles.get(side.roadId)!;
    const length = profile.samples[profile.samples.length - 1].distanceAlong;
    const cosines = through.map((arm) => arm.x * side.x + arm.z * side.z);
    const near = through[cosines[0] > cosines[1] ? 0 : 1];
    const cosine = Math.max(...cosines);
    if (cosine > TURNING) continue;
    const street = profiles.get(near.roadId)!;
    const onward = near.forward ? 1 : -1;
    const sine = Math.sqrt(1 - Math.min(1, cosine * cosine));
    /** Along the side street from the node to the through road's edge. */
    const mouth = street.width / 2 / sine;
    const out = side.forward ? 1 : -1;
    // Room to ease in: to the next junction along it, or whatever crosses it.
    let room = side.forward ? length - side.at : side.at;
    for (const at of met.get(side.roadId) ?? []) {
      const away = (at - side.at) * out;
      if (away > snap * 2) room = Math.min(room, away);
    }
    // And no further than where it lands.
    for (const sample of profile.samples) {
      const away = (sample.distanceAlong - side.at) * out;
      if (away > snap * 2 && offGround(sample) < LANDED) room = Math.min(room, away);
    }
    const surfaceAt = (away: number) => sampleRoadElevation(street, near.at + onward * away * Math.max(0, cosine));
    const ownAt = (away: number) => sampleRoadElevation(profile, side.at + out * away);
    const step = surfaceAt(mouth) - ownAt(mouth);
    if (Math.abs(step) < LEAST || Math.abs(step) > MOST) continue;
    // Only what it is moved nearer to: a street raised over the road below it takes no headroom,
    // and stopped by Gullmarsplan's motorway eight metres down, the one that crosses it at the
    // roundabout's edge was left half a metre under the ring.
    for (const { along, reach, passes } of crossed.get(side.roadId) ?? []) {
      const away = (along - side.at) * out;
      if (away > snap * 2 && passes !== -Math.sign(step)) room = Math.min(room, away - reach);
    }
    room -= mouth;
    if (room < STEP) continue;
    easeMouth(profile, side, mouth, room, step, surfaceAt);
    work += profile.samples.length;
    if (work > SAMPLES_PER_YIELD) { work = 0; yield; }
  }
}

/** A street on the ground at a node: its half width, and its directions out of there. */
interface GroundArm { halfWidth: number; x: number; z: number }

/**
 * The same where a way leaves the ground at a street: it stays level across the street, and
 * climbs or falls from its edge. Left to start at the node, the arm that goes down into the
 * cutting at Nackarondellen was 0.4 m under the roundabout's own lanes where it reached their
 * edge, and the lanes were cut open there to show it.
 */
export function* levelLandingsJob(
  profiles: Map<string, RoadElevationProfile>,
  roads: readonly WorldRoad[],
  crossings: readonly RoadCrossing[],
  { snap, isCarriageway }: StreetMouthOptions,
): Generator<void, void> {
  const offGround = ({ height, grade }: RoadElevationSample) => Math.abs(height - (grade ?? height));
  /** Every point of a way at grade that it is off within a street's width of. */
  const nodes = new PointNodes<{ leaving: Array<{ roadId: string; at: number; forward: boolean }>; arms: Array<GroundArm & { roadId: string }> }>(snap);
  let work = 0;
  for (const [roadId, { samples, structure }] of profiles) {
    // One on its way down to a tunnel too: it is a street until its portal.
    if (samples.length < 2 || structure === 'tunnel' || !isCarriageway(roadId)) continue;
    work += samples.length;
    if (work > SAMPLES_PER_YIELD) { work = 0; yield; }
    samples.forEach((sample, index) => {
      if (offGround(sample) > LANDED) return;
      for (const forward of [true, false]) {
        for (let at = index + (forward ? 1 : -1); at >= 0 && at < samples.length; at += forward ? 1 : -1) {
          if (offGround(samples[at]) > LANDED) {
            nodes.ensure(sample.point, () => ({ leaving: [], arms: [] })).leaving.push({ roadId, at: sample.distanceAlong, forward });
            break;
          }
          if (Math.abs(samples[at].distanceAlong - sample.distanceAlong) > WIDEST) break;
        }
      }
    });
  }
  if (nodes.values.length === 0) return;
  yield;
  for (const road of roads) {
    if (road.structure === 'tunnel' || road.points.length < 2 || !isCarriageway(road.id)) continue;
    work += road.points.length;
    if (work > SAMPLES_PER_YIELD * 4) { work = 0; yield; }
    road.points.forEach((point, index) => {
      const node = nodes.at(point);
      if (!node) return;
      for (const step of [1, -1]) {
        let far: LocalPoint | undefined;
        for (let at = index + step; road.points[at]; at += step) {
          far = road.points[at];
          if (hypot2(far.x - point.x, far.z - point.z) >= HEADING) break;
        }
        const length = far ? hypot2(far.x - point.x, far.z - point.z) : 0;
        if (far && length >= 0.5) node.arms.push({ roadId: road.id, halfWidth: road.width / 2, x: (far.x - point.x) / length, z: (far.z - point.z) / length });
      }
    });
  }
  yield;
  const crossed = crossingsOf(crossings, profiles);
  for (const { leaving, arms } of nodes.values) {
    if (arms.length < 3) continue;
    for (const { roadId, at, forward } of leaving) {
      const profile = profiles.get(roadId)!;
      const out = forward ? 1 : -1;
      const { samples } = profile;
      const from = samples.find((sample) => Math.abs(sample.distanceAlong - at) < 0.05);
      const along = forward ? samples : samples.slice().reverse();
      const far = along.find((sample) => (sample.distanceAlong - at) * out >= HEADING) ?? along[along.length - 1];
      const length = from ? hypot2(far.point.x - from.point.x, far.point.z - from.point.z) : 0;
      if (!from || length < 0.5) continue;
      const side: Arm = { roadId, at, forward, x: (far.point.x - from.point.x) / length, z: (far.point.z - from.point.z) / length };
      // The street that runs through here, the widest: a bend of it, as a roundabout's ring is
      // one between any two of its arms.
      let halfWidth = 0;
      let cosine = 0;
      const others = arms.filter((arm) => arm.x * side.x + arm.z * side.z < TURNING);
      others.forEach((a, first) => {
        for (const b of others.slice(first + 1)) {
          if (a.x * b.x + a.z * b.z > -BENDS || Math.max(a.halfWidth, b.halfWidth) <= halfWidth) continue;
          halfWidth = Math.max(a.halfWidth, b.halfWidth);
          cosine = Math.max(a.x * side.x + a.z * side.z, b.x * side.x + b.z * side.z);
        }
      });
      if (!halfWidth) continue;
      const mouth = Math.min(WIDEST, halfWidth / Math.sqrt(1 - Math.min(0.99, cosine * cosine)));
      let room = forward ? samples[samples.length - 1].distanceAlong - side.at : side.at;
      for (const crossing of crossed.get(roadId) ?? []) {
        const away = (crossing.along - at) * out;
        if (away > mouth) room = Math.min(room, away - crossing.reach);
      }
      room -= mouth;
      if (room < STEP) continue;
      const gradeAt = (away: number) => {
        const along = side.at + out * away;
        const next = samples.findIndex((sample) => sample.distanceAlong >= along);
        const b = samples[next < 0 ? samples.length - 1 : next];
        const a = samples[Math.max(0, (next < 0 ? samples.length - 1 : next) - 1)];
        const span = b.distanceAlong - a.distanceAlong;
        const t = span > 0 ? Math.max(0, Math.min(1, (along - a.distanceAlong) / span)) : 1;
        return (a.grade ?? a.height) + ((b.grade ?? b.height) - (a.grade ?? a.height)) * t;
      };
      const step = gradeAt(mouth) - sampleRoadElevation(profile, side.at + out * mouth);
      if (Math.abs(step) < LEAST || Math.abs(step) > MOST) continue;
      easeMouth(profile, side, mouth, room, step, gradeAt, LANDING_SLOPE);
      work += samples.length;
      if (work > SAMPLES_PER_YIELD) { work = 0; yield; }
    }
  }
}
