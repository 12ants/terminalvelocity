/**
 * The line the bus drives, laid over the roads its route follows.
 *
 * A route comes out of the graph as a chain of junctions, metres off the street where two
 * roads were snapped together and with every bend a corner. Until 2026-12-27 the bus drove
 * that chain straightened to within 2.5m and shifted sideways by a fixed 1.9m: on a street
 * six metres wide its wheels were off the asphalt for 1.1km of the opening ride's 1.6, and
 * since the shift was square to each leg, both axles jumped sideways at every corner.
 *
 * So the line is worked out once, when the route is: a point every metre, in the lane as
 * far as the street is wide enough to have one, and bending the way a wheel is turned.
 *
 * Auto drive steers a car along a line laid the same way since 2026-12-28 (CAR_LINE).
 */
import { createSpatialGrid } from '@/world/spatialGrid';
import { isBusDrivableKind, PIER_KIND, roadLaneCentres } from '@/world/roads/roadStyle';
import { isSurfaceVisible } from '@/world/roads/surfaceVisibility';
import type { DrivingSide } from '@/world/roads/drivingSide';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { BUS } from '@/game/gameplayConfig';
import { BUS_DIMENSIONS, BUS_SCALE, laneShift } from './busGeometry';
import { smoothSeries } from './smoothSeries';

/** Metres between the line's points: a turn of the tightest radius the bus can manage is
 * then six degrees a point, which the body's own length smooths over. */
const STEP = 1;
/** Spread, in metres, of the smoothing that takes the graph's 2m snap out of the centreline.
 * Wide enough for that, and it pulls a 20m bend in by no more than 0.3m. */
const CENTRE_SPREAD = 3.5;
/** The same for the finished line: how long the driver takes over turning the wheel. */
const LINE_SPREAD = 5;
/**
 * How far a driver swings wide of a turn before it, in metres per unit of its curvature.
 * The smoothing cuts a corner, and the rear wheels cut it further: without the swing the
 * opening ride's one tight corner went over the kerb on the inside. More only slows the
 * ride down, and with a longer LINE_SPREAD the kerb is back.
 */
const SWING = 70;
/** Half the bus and a hand's width of asphalt outside its tyres. */
const HALF_BUS = (BUS_DIMENSIONS.width * BUS_SCALE) / 2 + 0.2;
/** How one kind of vehicle's line is laid. */
export interface DriveLineStyle {
  centreSpread: number;
  lineSpread: number;
  swing: number;
  /** Half its width and the asphalt it keeps outside its tyres, metres. */
  halfWidth: number;
  /** How far off a street's centreline it keeps, metres, where there is room. */
  lane: (road: WorldRoad) => number;
}

export const BUS_LINE: DriveLineStyle = {
  centreSpread: CENTRE_SPREAD, lineSpread: LINE_SPREAD, swing: SWING, halfWidth: HALF_BUS, lane: () => BUS.laneOffset,
};

/** Where a street has no worn lanes to read the middle of, setts or gravel. */
const UNWORN_TWO_LANES_WIDTH = 5.5;

/** A car's: the lane by the kerb, as the street's own markings and wheel tracks have it. It
 * turns tighter than the bus, so its line is smoothed over less and hugs the corners. */
export const CAR_LINE: DriveLineStyle = {
  centreSpread: 2.5,
  lineSpread: 3,
  swing: 20,
  halfWidth: 1.15,
  lane: (road) => {
    const lanes = roadLaneCentres(road);
    if (lanes.length) return Math.max(...lanes);
    return road.oneway || road.width < UNWORN_TWO_LANES_WIDTH ? 0 : road.width / 4;
  },
};

/** How far from the route a road's centreline may run and still be the street it follows. */
const STREET_REACH = 6;
/** Cosine above which a road under the route runs along it rather than across it. */
const ALONG_COSINE = 0.7;

interface StreetSegment { ax: number; az: number; dx: number; dz: number; length: number; half: number; lane: number }

/** The same path with a point every STEP metres, both ends kept. */
function resample(path: readonly LocalPoint[]): LocalPoint[] {
  const total = path.reduce((sum, point, index) => (
    index ? sum + Math.hypot(point.x - path[index - 1].x, point.z - path[index - 1].z) : 0), 0);
  const count = Math.max(1, Math.round(total / STEP));
  const step = total / count;
  const points: LocalPoint[] = [{ x: path[0].x, z: path[0].z }];
  let leg = 1;
  let before = 0;
  for (let index = 1; index < count; index += 1) {
    const at = index * step;
    let length = Math.hypot(path[leg].x - path[leg - 1].x, path[leg].z - path[leg - 1].z);
    while (before + length < at && leg < path.length - 1) {
      before += length;
      leg += 1;
      length = Math.hypot(path[leg].x - path[leg - 1].x, path[leg].z - path[leg - 1].z);
    }
    const t = length > 0 ? Math.min(1, (at - before) / length) : 0;
    points.push({
      x: path[leg - 1].x + (path[leg].x - path[leg - 1].x) * t,
      z: path[leg - 1].z + (path[leg].z - path[leg - 1].z) * t,
    });
  }
  const last = path[path.length - 1];
  points.push({ x: last.x, z: last.z });
  return points;
}

function smoothPath(path: readonly LocalPoint[], spread: number): LocalPoint[] {
  const x = smoothSeries(Float64Array.from(path, (point) => point.x), spread / STEP);
  const z = smoothSeries(Float64Array.from(path, (point) => point.z), spread / STEP);
  return path.map((_, index) => ({ x: x[index], z: z[index] }));
}

/** Unit direction of travel at each point, from the neighbours either side of it. */
function directions(path: readonly LocalPoint[]): LocalPoint[] {
  return path.map((_, index) => {
    const from = path[Math.max(0, index - 1)];
    const to = path[Math.min(path.length - 1, index + 1)];
    const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
    return { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
  });
}

/** The street a point of the route is on: how far to the left its centreline lies, and half
 * its width. Null where none runs along the route there. */
function streetLookup(roads: readonly WorldRoad[], laneOf: DriveLineStyle['lane']) {
  const segments: StreetSegment[] = [];
  for (const road of roads) {
    if (!isBusDrivableKind(road.kind) || road.kind === PIER_KIND || !isSurfaceVisible(road)) continue;
    const lane = laneOf(road);
    for (let index = 1; index < road.points.length; index += 1) {
      const a = road.points[index - 1];
      const b = road.points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length > 0) segments.push({ ax: a.x, az: a.z, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length, length, half: road.width / 2, lane });
    }
  }
  const grid = createSpatialGrid(segments, ({ ax, az, dx, dz, length }) => ({
    minX: Math.min(ax, ax + dx * length), maxX: Math.max(ax, ax + dx * length),
    minZ: Math.min(az, az + dz * length), maxZ: Math.max(az, az + dz * length),
  }), { cellMeters: 25 });
  return (point: LocalPoint, along: LocalPoint): { left: number; half: number; lane: number } | null => {
    let nearest = STREET_REACH;
    let found: { left: number; half: number; lane: number } | null = null;
    grid.forEachNear(
      { minX: point.x - nearest, maxX: point.x + nearest, minZ: point.z - nearest, maxZ: point.z + nearest },
      ({ ax, az, dx, dz, length, half, lane }) => {
        if (Math.abs(dx * along.x + dz * along.z) < ALONG_COSINE) return;
        const t = Math.min(length, Math.max(0, (point.x - ax) * dx + (point.z - az) * dz));
        const toX = ax + dx * t - point.x;
        const toZ = az + dz * t - point.z;
        const distance = Math.hypot(toX, toZ);
        if (distance >= nearest) return;
        nearest = distance;
        found = { left: toX * along.z - toZ * along.x, half, lane };
      },
    );
    return found;
  };
}

/** The line a vehicle keeping to `side`, a bus unless `style` says otherwise, drives along
 * `route`, the junctions the router gave. */
export function layDriveLine(
  route: readonly LocalPoint[], roads: readonly WorldRoad[], side: DrivingSide, style: DriveLineStyle = BUS_LINE,
): LocalPoint[] {
  if (route.length < 2) return route.map(({ x, z }) => ({ x, z }));
  const centre = smoothPath(resample(route), style.centreSpread);
  const along = directions(centre);
  const street = streetLookup(roads, style.lane);
  const shift = new Float64Array(centre.length);
  let left = 0;
  let room = 0;
  let lane = 0;
  for (let index = 0; index < centre.length; index += 1) {
    const under = street(centre[index], along[index]);
    // Through a junction, or a tunnel, nothing runs along the route: it carries on as it was.
    if (under) {
      left = under.left;
      room = Math.max(0, under.half - style.halfWidth);
      lane = under.lane;
    }
    const before = along[Math.max(0, index - 1)];
    const after = along[Math.min(centre.length - 1, index + 1)];
    // Positive in a left turn, where the outside is to the right.
    const bend = (before.z * after.x - before.x * after.z) / (2 * STEP);
    const wanted = laneShift(side, Math.min(lane, room)) - bend * style.swing;
    shift[index] = left + Math.max(-room, Math.min(room, wanted));
  }
  const eased = smoothSeries(shift, style.lineSpread / STEP);
  return resample(smoothPath(centre.map((point, index) => ({
    x: point.x + along[index].z * eased[index],
    z: point.z - along[index].x * eased[index],
  })), style.lineSpread));
}
