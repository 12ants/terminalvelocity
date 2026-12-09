/**
 * A drivable tunnel as the pieces the world draws and stands on: where its road runs in a
 * covered tube and where in an open cutting, the footprint of each, the walls, ceilings,
 * portals and end walls, and the lights.
 *
 * Plain data from the road profiles (roadElevationProfile.ts marks the ways, `tunnel`),
 * so it is tested without WebGL and read the same way by the ground clipping
 * (groundCuts.ts), the meshes (tunnelGeometry.ts) and physics (tunnelGround.ts). A way is
 * an id, a width and a profile, not a `WorldRoad`: a rail tunnel's mouth is planned the
 * same way.
 *
 * Which kind a stretch is comes from how deep the road lies under the ground over it, not
 * from its tag alone. Over real ground the terrain model smooths a portal's rock face into
 * a slope, so the first stretch of a tagged tunnel can have too little ground over it for
 * a roof: it is a cutting until the cover is there. And where a building or a street at
 * grade stands over a cutting, the cutting is roofed under it, so nothing is ever left
 * standing over a hole.
 */
import { ringsToPaths, unionPaths, type ClipPaths } from './polygonOps';
import { sampleRoadElevation, type RoadElevationProfile } from './roadElevationProfile';
import { createSpatialGrid, type SpatialGrid } from '@/world/spatialGrid';
import type { LocalPoint } from '@/world/types';

/** Road to ceiling: the 4.5 m a crossing clears, and room for the lights under the roof. */
export const TUNNEL_HEADROOM = 5;
/** The roof slab over the ceiling. */
export const TUNNEL_ROOF = 0.5;
/**
 * The least a tube's ceiling comes down to where the cover over it is thin: a car's and a
 * van's height and a hand over. A street or a building roofs a dig as shallow as
 * STREET_COVER_MIN_DEPTH, and at the full headroom over that the ceiling stood up to 4 m
 * over the ground there, the portal's lintel and jambs white blocks out of the grass
 * beside the road (33 of 269 portals around Slussen).
 */
export const TUNNEL_MIN_HEADROOM = 2.6;
/** Kerb to wall face: a tunnel's walls stand off the carriageway, or a car brushing the
 * kerb scrapes the wall. */
export const TUNNEL_SHOULDER = 1;
export const TUNNEL_WALL_THICKNESS = 0.4;
/** Deeper than this under the ground, a road is in a cutting. Shallower is the few
 * centimetres a drape or a class step leaves, which no wall is wanted for. */
export const CUTTING_MIN_DEPTH = 0.15;
/** A street at grade over a road dug less than this is the junction the dig climbs out to,
 * not a street crossing over it: no street crosses over a road a metre under it. A building
 * over it still roofs it at any depth. */
export const STREET_COVER_MIN_DEPTH = 1;
export const TUNNEL_LIGHT_SPACING = 12;

/** Metres between the points a way is classified and walled at. Fine enough that a wall
 * opening at a junction lands within a pace of the carriageway it opens onto. */
const STATION_STEP = 2;
/** Metres between a footprint's vertices. Its outline is joined, offset and indexed in one
 * go per build, and at the walls' 2 m that was the longest slice of a cold build; over an
 * 8 m chord a curve of 200 m radius strays 4 cm, under the wall's own thickness. */
const FOOTPRINT_STEP = 8;
/** Halvings that place a boundary between two stations: 2 m / 2^14 is a tenth of a mm. */
const BOUNDARY_ITERATIONS = 14;
/** Two ways whose centrelines come this close meet (the profile builder's junction snap). */
const END_SNAP = 0.75;
/** Another tunnel's carriageway this close in height to a wall's foot opens the wall:
 * the two are one level, a junction underground. A ramp passing over or under is not. */
const JOIN_HEIGHT = 0.5;
/** A wall standing exactly on another tunnel's wall line, as two tunnel ways' walls do
 * where they meet end to end, is not inside it. */
const WALL_GAP_INSET = 0.05;
/** Step at which a portal frame is walked outward looking for a road beside it: a frame
 * can stop up to this short of one. */
const FRAME_PROBE = 0.25;
/** How far under the road the floor between the walls lies: clear of the road's own depth
 * band, so the ribbon is drawn over it rather than fighting it. */
const FLOOR_DROP = 0.03;
/** Light height under the ceiling. */
const LIGHT_DROP = 0.15;
/** Stations classified or walled between yields. Counted by the way, four subway tunnels a
 * kilometre long were one slice of 60 ms. */
const STATIONS_PER_YIELD = 400;
const SEGMENT_CELL = 32;

export interface TunnelWayInput {
  id: string;
  width: number;
  profile: RoadElevationProfile;
  /**
   * Plan the tunnel's mouth and not its inside: its cuttings and each portal, closed by an
   * end wall, and no tube, so the ground over it stays and nothing is built under it. A
   * rail tunnel's, which nobody goes into until there are trains.
   */
  mouthOnly?: boolean;
}

export interface TunnelPlanContext {
  /** Top of the ground in world heights: real ground plus landuse relief. */
  groundAt(x: number, z: number): number;
  /** A building or an at-grade carriageway stands over this point of the way `wayId`: a
   * street meeting that way at a junction does not, one crossing over it does. */
  coveredAt(x: number, z: number, wayId?: string): boolean;
  /** Only a building stands over it, of what `coveredAt` counts. Absent, the two are one:
   * every cover roofs at any depth, as before STREET_COVER_MIN_DEPTH. */
  buildingAt?(x: number, z: number): boolean;
}

export type TunnelRunKind = 'tube' | 'cutting';

export interface TunnelRun {
  roadId: string;
  kind: TunnelRunKind;
  /** Distance along the road's profile. */
  from: number;
  to: number;
}

export interface TunnelWallLine {
  roadId: string;
  kind: TunnelRunKind;
  /** Which side of the road, as `sampleRoadElevation`'s `across`. */
  side: -1 | 1;
  /** The wall's inner face, along the ground. */
  points: LocalPoint[];
  /** The road's height at the wall's foot. */
  floor: number[];
  /** Ceiling in a tube; the ground in a cutting. */
  top: number[];
}

export interface TunnelCeiling {
  roadId: string;
  points: LocalPoint[];
  heights: number[];
  /** Centreline to wall face. */
  halfWidth: number;
  /** A ceiling's height at its -1 and +1 edges, where it meets each wall's top: the road's
   * height at that kerb plus the headroom, as the wall's own top is. Level across at the
   * centre's height, a ceiling over a road with a cross-fall stood clear of the low wall's
   * top, and the sky showed through the slit along the whole tube. */
  edgeHeights?: [number[], number[]];
}

/** The floor between the walls, under the road: the shoulders either side of it, which no
 * road ribbon covers. */
export interface TunnelFloor extends TunnelCeiling {
  kind: TunnelRunKind;
  /** Centreline to the road's edge: the floor is laid from just inside it to the wall. */
  roadHalfWidth: number;
}

export interface TunnelEnd {
  roadId: string;
  kind: 'portal' | 'end-wall';
  centre: LocalPoint;
  /** Unit vector across the road, toward the `+1` side. */
  across: LocalPoint;
  /** Centreline to wall face. */
  halfWidth: number;
  floor: number;
  ceiling: number;
  /** The ground over a portal's opening; the ceiling for an end wall. */
  top: number;
  /** A portal's ceiling and the ground over it at its -1 and +1 walls: the corners of the
   * opening and of the headwall over it, where the walls either side of the portal meet
   * them. None for an end wall. */
  edgeCeilings?: [number, number];
  edgeTops?: [number, number];
  /** Centreline to the outside of a portal's frame on its -1 and +1 sides: past the wall's
   * thickness, and past the walls of a wider cutting that meets it, but never into another
   * way's carriageway. The headwall and the jambs either side of the opening span it, so
   * what meets the opening is closed off however the walls either side of the portal line
   * up with each other. */
  frameHalfWidths?: [number, number];
}

export interface TunnelPlan {
  runs: TunnelRun[];
  /** Footprints the ground is opened over: carriageway, shoulder and wall. */
  cuttings: ClipPaths;
  /** Footprints of the covered stretches, under ground that stays. */
  tubes: ClipPaths;
  walls: TunnelWallLine[];
  ceilings: TunnelCeiling[];
  floors: TunnelFloor[];
  ends: TunnelEnd[];
  /** A fitting under the roof, `heading` turning its long side along the road (a rotation
   * about y taking +z onto the road's direction). */
  lights: Array<{ x: number; y: number; z: number; heading: number }>;
}

type StationKind = TunnelRunKind | 'grade';

interface Station {
  x: number;
  z: number;
  /** Unit direction of travel. */
  dirX: number;
  dirZ: number;
}

/** A stretch of a tube's centreline, with the road's height at each end: what a cutting's
 * wall is asked whether it stands under that tube's ceiling. */
interface TubeSegment {
  way: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  floorA: number;
  floorB: number;
  /** Road to ceiling at either end (headroomAt). */
  headroomA: number;
  headroomB: number;
  /** The run's own ends: past either, a point is beside the tube, not under it. */
  first: boolean;
  last: boolean;
}

interface Segment {
  way: number;
  index: number;
  last: boolean;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  fromAlong: number;
  toAlong: number;
}

function lengthOf(profile: RoadElevationProfile): number {
  const samples = profile.samples;
  return samples.length ? samples[samples.length - 1].distanceAlong : 0;
}

/** The point `along` the profile's centreline, written into `out`. */
function positionAt(profile: RoadElevationProfile, along: number, out: { x: number; z: number }): void {
  const samples = profile.samples;
  if (along <= samples[0].distanceAlong) {
    out.x = samples[0].point.x;
    out.z = samples[0].point.z;
    return;
  }
  let lo = 0;
  let hi = samples.length - 1;
  if (along >= samples[hi].distanceAlong) {
    out.x = samples[hi].point.x;
    out.z = samples[hi].point.z;
    return;
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].distanceAlong <= along) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = b.distanceAlong - a.distanceAlong;
  const t = span > 1e-9 ? (along - a.distanceAlong) / span : 0;
  out.x = a.point.x + (b.point.x - a.point.x) * t;
  out.z = a.point.z + (b.point.z - a.point.z) * t;
}

const behind = { x: 0, z: 0 };
const ahead = { x: 0, z: 0 };

function stationAt(profile: RoadElevationProfile, along: number): Station {
  const length = lengthOf(profile);
  const point = { x: 0, z: 0 };
  positionAt(profile, along, point);
  // Over a metre either side, so a wall turns through a bend rather than kinking at the
  // vertex, where the two segments' own directions disagree.
  positionAt(profile, Math.max(0, along - 0.5), behind);
  positionAt(profile, Math.min(length, along + 0.5), ahead);
  let dirX = ahead.x - behind.x;
  let dirZ = ahead.z - behind.z;
  const norm = Math.hypot(dirX, dirZ) || 1;
  dirX /= norm;
  dirZ /= norm;
  return { x: point.x, z: point.z, dirX, dirZ };
}

/** Distances along a way to place stations at: every `step`, and both ends. */
function stationsBetween(from: number, to: number, step = STATION_STEP): number[] {
  const result = [from];
  for (let along = Math.floor(from / step) * step + step; along < to - 1e-6; along += step) {
    if (along > from + 1e-6) result.push(along);
  }
  if (to > from + 1e-6) result.push(to);
  return result;
}

export function* planTunnelsJob(ways: readonly TunnelWayInput[], context: TunnelPlanContext): Generator<void, TunnelPlan, void> {
  const plan: TunnelPlan = { runs: [], cuttings: [], tubes: [], walls: [], ceilings: [], floors: [], ends: [], lights: [] };
  const usable = ways.filter((way) => way.profile.samples.length >= 2 && lengthOf(way.profile) > 0);
  if (!usable.length) return plan;

  const scratch = { x: 0, z: 0 };
  const kindAt = (way: TunnelWayInput, along: number): StationKind => {
    positionAt(way.profile, along, scratch);
    const depth = context.groundAt(scratch.x, scratch.z) - sampleRoadElevation(way.profile, along);
    if (depth <= CUTTING_MIN_DEPTH) return 'grade';
    if (depth >= STREET_COVER_MIN_DEPTH || !context.buildingAt) {
      if (context.coveredAt(scratch.x, scratch.z, way.id)) return 'tube';
    } else if (context.buildingAt(scratch.x, scratch.z)) {
      return 'tube';
    }
    if (way.profile.tunnel === 'tube' && depth >= TUNNEL_HEADROOM + TUNNEL_ROOF) return 'tube';
    return 'cutting';
  };
  /**
   * Road to ceiling at `along` of a tube: the full headroom, or under thinner cover the
   * ceiling a roof under the ground, down to TUNNEL_MIN_HEADROOM. The ground at the walls
   * counts as much as over the road, so a ceiling across a slope stays under its low side.
   */
  const headroomAt = (way: TunnelWayInput, along: number): number => {
    const station = stationAt(way.profile, along);
    const reach = way.width / 2 + TUNNEL_SHOULDER;
    const ground = Math.min(
      context.groundAt(station.x, station.z),
      context.groundAt(station.x - station.dirZ * reach, station.z + station.dirX * reach),
      context.groundAt(station.x + station.dirZ * reach, station.z - station.dirX * reach),
    );
    const cover = ground - TUNNEL_ROOF - sampleRoadElevation(way.profile, along);
    return Math.min(TUNNEL_HEADROOM, Math.max(TUNNEL_MIN_HEADROOM, cover));
  };

  // Every way's centreline in one grid: walls open and ends meet against the others.
  const segments: Segment[] = [];
  usable.forEach((way, wayIndex) => {
    const samples = way.profile.samples;
    for (let index = 1; index < samples.length; index += 1) {
      const a = samples[index - 1];
      const b = samples[index];
      segments.push({
        way: wayIndex, index: index - 1, last: index === samples.length - 1,
        ax: a.point.x, az: a.point.z, bx: b.point.x, bz: b.point.z,
        fromAlong: a.distanceAlong, toAlong: b.distanceAlong,
      });
    }
  });
  const segmentGrid: SpatialGrid<Segment> = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx), maxX: Math.max(segment.ax, segment.bx),
    minZ: Math.min(segment.az, segment.bz), maxZ: Math.max(segment.az, segment.bz),
  }), { cellMeters: SEGMENT_CELL });

  /**
   * Another way's carriageway under (x, z): its index and the distance along it, when the
   * point is within `reach` of its centreline. Butt-ended, as a carriageway is: a point
   * past a way's last vertex is not on it, so a wall beside the end of a way that only
   * meets this one is not opened by it.
   */
  const nearestOther = (x: number, z: number, exceptWay: number, reach: number): { way: number; along: number; distance: number } | null => {
    let best: { way: number; along: number; distance: number } | null = null;
    segmentGrid.forEachNear({ minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach }, (segment) => {
      if (segment.way === exceptWay) return;
      const dx = segment.bx - segment.ax;
      const dz = segment.bz - segment.az;
      const lengthSq = dx * dx + dz * dz;
      let t = lengthSq > 1e-12 ? ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq : 0;
      if (t < 0 && segment.index === 0) return;
      if (t > 1 && segment.last) return;
      t = Math.min(1, Math.max(0, t));
      const distance = Math.hypot(segment.ax + dx * t - x, segment.az + dz * t - z);
      if (distance >= reach || (best && distance >= best.distance)) return;
      best = { way: segment.way, along: segment.fromAlong + (segment.toAlong - segment.fromAlong) * t, distance };
    });
    return best;
  };

  /** The widest any way's walls stand off its centreline: as far as one can open another's. */
  const widestStrip = Math.max(...usable.map((way) => way.width / 2 + TUNNEL_SHOULDER));
  /** Whether (x, z) is on the carriageway or shoulder of a way other than the two given,
   * within a headroom of `floor`: where a portal's frame would stand in another road. */
  const onOtherWay = (x: number, z: number, exceptWay: number, alsoExcept: number, floor: number): boolean => {
    let found = false;
    segmentGrid.forEachNear({ minX: x - widestStrip, maxX: x + widestStrip, minZ: z - widestStrip, maxZ: z + widestStrip }, (segment) => {
      if (found || segment.way === exceptWay || segment.way === alsoExcept) return;
      const dx = segment.bx - segment.ax;
      const dz = segment.bz - segment.az;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, ((x - segment.ax) * dx + (z - segment.az) * dz) / lengthSq)) : 0;
      const strip = usable[segment.way].width / 2 + TUNNEL_SHOULDER;
      if (Math.hypot(segment.ax + dx * t - x, segment.az + dz * t - z) >= strip) return;
      const along = segment.fromAlong + (segment.toAlong - segment.fromAlong) * t;
      found = Math.abs(sampleRoadElevation(usable[segment.way].profile, along) - floor) < TUNNEL_HEADROOM;
    });
    return found;
  };

  // Runs: each way's stretches of one kind, the boundary between two stations found by
  // halving, so a portal lands where the cover runs out rather than at the nearer station.
  const runsOf: TunnelRun[][] = [];
  let work = 0;
  for (let wayIndex = 0; wayIndex < usable.length; wayIndex += 1) {
    if (work > STATIONS_PER_YIELD) {
      work = 0;
      yield;
    }
    const way = usable[wayIndex];
    const length = lengthOf(way.profile);
    const stations = stationsBetween(0, length);
    work += stations.length;
    const kinds = stations.map((along) => kindAt(way, along));
    const runs: TunnelRun[] = [];
    let start = 0;
    let startKind = kinds[0];
    for (let index = 1; index <= stations.length; index += 1) {
      if (index < stations.length && kinds[index] === startKind) continue;
      let end = length;
      if (index < stations.length) {
        let lo = stations[index - 1];
        let hi = stations[index];
        for (let step = 0; step < BOUNDARY_ITERATIONS; step += 1) {
          const mid = (lo + hi) / 2;
          if (kindAt(way, mid) === startKind) lo = mid;
          else hi = mid;
        }
        end = (lo + hi) / 2;
      }
      if (startKind !== 'grade' && end > start + 1e-6) runs.push({ roadId: way.id, kind: startKind, from: start, to: end });
      if (index < stations.length) {
        start = end;
        startKind = kinds[index];
      }
    }
    runsOf.push(runs);
    // A mouth-only way's tube is no run of the plan: no footprint, wall or ceiling, and to
    // physics the hill over it is the ground. Its ends are still planned, below.
    plan.runs.push(...(way.mouthOnly ? runs.filter((run) => run.kind !== 'tube') : runs));
  }

  // Every tube's centreline, to find a cutting running on under another way's tube: at an
  // underground junction a ramp's cutting comes in under the roof of the tube it meets.
  const tubeSegments: TubeSegment[] = [];
  for (let wayIndex = 0; wayIndex < usable.length; wayIndex += 1) {
    const way = usable[wayIndex];
    if (way.mouthOnly) continue;
    for (const run of runsOf[wayIndex]) {
      if (run.kind !== 'tube') continue;
      const alongs = stationsBetween(run.from, run.to, FOOTPRINT_STEP);
      work += alongs.length;
      let ax = 0, az = 0, floorA = 0, headroomA = 0;
      alongs.forEach((along, index) => {
        const headroom = headroomAt(way, along);
        positionAt(way.profile, along, scratch);
        const floor = sampleRoadElevation(way.profile, along);
        if (index > 0) {
          tubeSegments.push({
            way: wayIndex, ax, az, bx: scratch.x, bz: scratch.z, floorA, floorB: floor, headroomA, headroomB: headroom,
            first: index === 1, last: index === alongs.length - 1,
          });
        }
        ax = scratch.x;
        az = scratch.z;
        floorA = floor;
        headroomA = headroom;
      });
    }
  }
  const tubeGrid = createSpatialGrid(tubeSegments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx), maxX: Math.max(segment.ax, segment.bx),
    minZ: Math.min(segment.az, segment.bz), maxZ: Math.max(segment.az, segment.bz),
  }), { cellMeters: SEGMENT_CELL });
  /**
   * The ceiling over (x, z) of another way's tube whose road is within a headroom of
   * `floor`, the lowest if more than one, or null where no tube's roof is over the point.
   * A tube a storey over or under the point is not over it.
   */
  const tubeCeilingOver = (x: number, z: number, exceptWay: number, floor: number): number | null => {
    let ceiling: number | null = null;
    tubeGrid.forEachNear({ minX: x - widestStrip, maxX: x + widestStrip, minZ: z - widestStrip, maxZ: z + widestStrip }, (segment) => {
      if (segment.way === exceptWay) return;
      const dx = segment.bx - segment.ax;
      const dz = segment.bz - segment.az;
      const length = Math.hypot(dx, dz);
      if (length < 1e-9) return;
      const raw = ((x - segment.ax) * dx + (z - segment.az) * dz) / (length * length);
      // Butt-ended, and a little in from each end: a cutting that runs on from a tube's
      // portal starts on the tube's end line, outside it.
      if ((segment.first && raw * length < WALL_GAP_INSET) || (segment.last && (1 - raw) * length < WALL_GAP_INSET)) return;
      const t = Math.min(1, Math.max(0, raw));
      const reach = usable[segment.way].width / 2 + TUNNEL_SHOULDER - WALL_GAP_INSET;
      if (Math.hypot(segment.ax + dx * t - x, segment.az + dz * t - z) >= reach) return;
      const otherFloor = segment.floorA + (segment.floorB - segment.floorA) * t;
      if (Math.abs(otherFloor - floor) >= TUNNEL_HEADROOM) return;
      const over = otherFloor + segment.headroomA + (segment.headroomB - segment.headroomA) * t;
      if (ceiling === null || over < ceiling) ceiling = over;
    });
    return ceiling;
  };

  const cuttingRings: LocalPoint[][] = [];
  const tubeRings: LocalPoint[][] = [];
  for (let wayIndex = 0; wayIndex < usable.length; wayIndex += 1) {
    if (work > STATIONS_PER_YIELD) {
      work = 0;
      yield;
    }
    const way = usable[wayIndex];
    const profile = way.profile;
    const halfWidth = way.width / 2;
    const wallOffset = halfWidth + TUNNEL_SHOULDER;
    const footprintOffset = wallOffset + TUNNEL_WALL_THICKNESS;
    const length = lengthOf(profile);

    for (const run of runsOf[wayIndex]) {
      const alongs = stationsBetween(run.from, run.to);
      work += alongs.length;
      const stations = alongs.map((along) => stationAt(profile, along));
      const centreHeights = alongs.map((along) => sampleRoadElevation(profile, along));
      const headrooms = run.kind === 'tube' ? alongs.map((along) => headroomAt(way, along)) : [];
      const inside = !(way.mouthOnly && run.kind === 'tube');

      // Footprint, square at both ends: a round cap would open the hill over the first
      // metres of the tube a cutting runs into.
      const left: LocalPoint[] = [];
      const right: LocalPoint[] = [];
      for (const station of stationsBetween(run.from, run.to, FOOTPRINT_STEP).map((along) => stationAt(profile, along))) {
        left.push({ x: station.x - station.dirZ * footprintOffset, z: station.z + station.dirX * footprintOffset });
        right.push({ x: station.x + station.dirZ * footprintOffset, z: station.z - station.dirX * footprintOffset });
      }
      if (inside) (run.kind === 'cutting' ? cuttingRings : tubeRings).push([...left, ...right.reverse()]);

      for (const side of inside ? [-1, 1] as const : []) {
        let line: TunnelWallLine | null = null;
        for (let index = 0; index < stations.length; index += 1) {
          const station = stations[index];
          const point = { x: station.x - station.dirZ * wallOffset * side, z: station.z + station.dirX * wallOffset * side };
          const floor = sampleRoadElevation(profile, alongs[index], side);
          const other = nearestOther(point.x, point.z, wayIndex, widestStrip);
          const opened = other !== null
            && other.distance < usable[other.way].width / 2 + TUNNEL_SHOULDER - WALL_GAP_INSET
            && Math.abs(sampleRoadElevation(usable[other.way].profile, other.along) - floor) < JOIN_HEIGHT;
          if (opened) {
            line = null;
            continue;
          }
          // A cutting's wall under another way's tube is in that tube: lit by its light, not
          // the sun, which made it a white sheet down the middle of an underground junction,
          // and up to its ceiling rather than through it to the ground.
          const roofed = run.kind === 'cutting' ? tubeCeilingOver(point.x, point.z, wayIndex, floor) : null;
          const kind: TunnelRunKind = roofed === null ? run.kind : 'tube';
          const top = run.kind === 'tube'
            ? floor + headrooms[index]
            : Math.max(floor, Math.min(roofed ?? Infinity, context.groundAt(point.x, point.z)));
          if (line && line.kind !== kind) {
            // Where it goes in under the roof or comes out, the two lines share the point.
            line.points.push(point);
            line.floor.push(floor);
            line.top.push(top);
            line = null;
          }
          if (!line) {
            line = { roadId: way.id, kind, side, points: [], floor: [], top: [] };
            plan.walls.push(line);
          }
          line.points.push(point);
          line.floor.push(floor);
          line.top.push(top);
        }
      }

      if (inside) plan.floors.push({
        roadId: way.id,
        kind: run.kind,
        points: stations.map((station) => ({ x: station.x, z: station.z })),
        // Under the lower kerb, so a road lying across a bank keeps its floor under it.
        heights: alongs.map((along) => Math.min(sampleRoadElevation(profile, along, -1), sampleRoadElevation(profile, along, 1)) - FLOOR_DROP),
        halfWidth: wallOffset,
        roadHalfWidth: halfWidth,
      });
      if (run.kind !== 'tube') continue;
      if (inside) plan.ceilings.push({
        roadId: way.id,
        points: stations.map((station) => ({ x: station.x, z: station.z })),
        heights: centreHeights.map((height, at) => height + headrooms[at]),
        halfWidth: wallOffset,
        edgeHeights: [
          alongs.map((along, at) => sampleRoadElevation(profile, along, -1) + headrooms[at]),
          alongs.map((along, at) => sampleRoadElevation(profile, along, 1) + headrooms[at]),
        ],
      });
      for (let along = run.from + TUNNEL_LIGHT_SPACING / 2; inside && along < run.to; along += TUNNEL_LIGHT_SPACING) {
        positionAt(profile, along + 1, scratch);
        const aheadX = scratch.x;
        const aheadZ = scratch.z;
        positionAt(profile, along - 1, scratch);
        const heading = Math.atan2(aheadX - scratch.x, aheadZ - scratch.z);
        positionAt(profile, along, scratch);
        plan.lights.push({ x: scratch.x, y: sampleRoadElevation(profile, along) + headroomAt(way, along) - LIGHT_DROP, z: scratch.z, heading });
      }

      for (const along of [run.from, run.to]) {
        const atWayEnd = along <= 1e-6 || along >= length - 1e-6;
        let kind: TunnelEnd['kind'] = 'portal';
        const station = stationAt(profile, along);
        let frameHalfWidth = wallOffset + TUNNEL_WALL_THICKNESS;
        let continuing = -1;
        if (atWayEnd) {
          // At the end of its way a tube runs on into whatever tunnel way meets it there:
          // another tube is open to it, a cutting is its portal, and nothing at all closes it.
          const other = nearestOther(station.x, station.z, wayIndex, END_SNAP);
          if (other) {
            if (kindAt(usable[other.way], other.along) === 'tube') continue;
            continuing = other.way;
            frameHalfWidth = Math.max(frameHalfWidth, usable[other.way].width / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS);
          } else {
            kind = 'end-wall';
          }
        }
        const floor = sampleRoadElevation(profile, along);
        const headroom = headroomAt(way, along);
        const ceiling = floor + headroom;
        const end = {
          roadId: way.id,
          centre: { x: station.x, z: station.z },
          across: { x: -station.dirZ, z: station.dirX },
          halfWidth: wallOffset,
          floor,
          ceiling,
        };
        if (kind === 'portal') {
          const edgeCeilings: [number, number] = [-1, 1].map((side) => sampleRoadElevation(profile, along, side) + headroom) as [number, number];
          // Each side's frame stops short of any road beside the portal: where a slip road
          // splits off at the mouth the frame widened for the cutting would otherwise stand
          // in its carriageway, and its wall is opened there anyway.
          const frameHalfWidths = [-1, 1].map((side) => {
            let reach = wallOffset;
            for (let offset = wallOffset + FRAME_PROBE; offset < frameHalfWidth + FRAME_PROBE; offset += FRAME_PROBE) {
              const probe = Math.min(offset, frameHalfWidth);
              if (onOtherWay(station.x - station.dirZ * probe * side, station.z + station.dirX * probe * side, wayIndex, continuing, floor)) break;
              reach = probe;
            }
            return reach;
          }) as [number, number];
          // Over each wall the higher of the ground at the wall's face, where the cutting's
          // wall comes up to, and at the frame's outside corner.
          const edgeTops = [-1, 1].map((side, at) => Math.max(
            edgeCeilings[at],
            context.groundAt(station.x - station.dirZ * wallOffset * side, station.z + station.dirX * wallOffset * side),
            context.groundAt(station.x - station.dirZ * frameHalfWidths[at] * side, station.z + station.dirX * frameHalfWidths[at] * side),
          )) as [number, number];
          plan.ends.push({ ...end, kind, top: Math.max(ceiling, context.groundAt(station.x, station.z)), edgeCeilings, edgeTops, frameHalfWidths });
        } else {
          plan.ends.push({ ...end, kind, top: ceiling });
        }
        // A mouth-only portal is closed just inside it: dark, and nothing walks past it.
        if (!inside && kind === 'portal') plan.ends.push({ ...end, kind: 'end-wall', top: ceiling });
      }
    }
  }
  yield;
  plan.walls = plan.walls.filter((wall) => wall.points.length >= 2);
  plan.cuttings = cuttingRings.length ? unionPaths(ringsToPaths(cuttingRings)) : [];
  yield;
  plan.tubes = tubeRings.length ? unionPaths(ringsToPaths(tubeRings)) : [];
  return plan;
}

export function planTunnels(ways: readonly TunnelWayInput[], context: TunnelPlanContext): TunnelPlan {
  const job = planTunnelsJob(ways, context);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
