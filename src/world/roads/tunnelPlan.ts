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
/** A tube with its floor under this anywhere has the sea at its level, metres: the sheet
 * lies under it (threeWorld.ts's `world:water-fallback`), and a kerb's cross-fall is spare. */
const SUNKEN_FLOOR = 0;
/** Kerb to wall face: a tunnel's walls stand off the carriageway, or a car brushing the
 * kerb scrapes the wall. */
export const TUNNEL_SHOULDER = 1;
export const TUNNEL_WALL_THICKNESS = 0.4;
/** Deeper than this under the ground, a road is in a cutting: anything over the rounding of
 * two heights that agree. It was 0.15, and between there and level the ground lay over the
 * road, a strip of grass across both carriageways where Söderledstunneln's ramps start down. */
export const CUTTING_MIN_DEPTH = 0.005;
/** And one whose kerb is this far under the ground beside it. */
const KERB_MIN_DEPTH = 0.04;
/** A street at grade over a road dug less than this is the junction the dig climbs out to,
 * not a street crossing over it: no street crosses over a road a metre under it. A building
 * over it still roofs it at any depth. */
export const STREET_COVER_MIN_DEPTH = 1;
export const TUNNEL_LIGHT_SPACING = 12;
/**
 * How far in from a mouth-only tunnel's portal its tube is built, to an end wall. Closed at
 * the portal itself, the mouth was a dark board a pace inside the frame and a train went into
 * it as into a painting; a throat that darkens (TunnelEnd.throat) reads as a tunnel going on.
 */
export const RAIL_THROAT_DEPTH = 30;

/** Metres between the points a way is classified and walled at. Fine enough that a wall
 * opening at a junction lands within a pace of the carriageway it opens onto. */
const STATION_STEP = 2;
/** Metres between a footprint's vertices. Its outline is joined, offset and indexed in one
 * go per build, and at the walls' 2 m that was the longest slice of a cold build; over an
 * 8 m chord a curve of 200 m radius strays 4 cm, under the wall's own thickness. */
const FOOTPRINT_STEP = 8;
/** But no chord strays further than this from the walls' own points: on a slip road of 10 m
 * radius the 8 m one cut the ground a metre inside the wall, and the sea showed behind it. */
const FOOTPRINT_STRAY = 0.02;
/** Halvings that place a boundary between two stations: 2 m / 2^14 is a tenth of a mm. */
const BOUNDARY_ITERATIONS = 14;
/** Two ways whose centrelines come this close meet (the profile builder's junction snap). */
const END_SNAP = 0.75;
/** Another tunnel's carriageway this close in height to a wall's foot opens the wall:
 * the two are one level, a junction underground. A ramp passing over or under is not. */
const JOIN_HEIGHT = 0.5;
/** And within this where the wall stands LANE_INSET or more in from that carriageway's edge:
 * two ways' profiles may disagree by a metre and more where they join underground, and at
 * Tegelbacken a wall's end stood in the middle of the road for it. Nearer the edge it stays,
 * or the corner between the two is open to what is under the world. Only by the end of a way:
 * two ramps side by side a metre apart in height keep the wall between them. */
const LANE_INSET = 1;
const LANE_JOIN_HEIGHT = 2;
/** Two dug carriageways that run side by side with no more than this between them, metres, are
 * one cutting: what is between is dug with them and is their middle strip. Left, it stood as a
 * wall of ground two metres thick between the halves of a street, railed on both sides. */
const MEDIAN_MAX = 5;
/** How alike two ways' directions are for side by side (cosine). */
const SIDE_BY_SIDE = 0.94;
/** A cutting whose way ends this far under the ground, with nothing to run on into, is
 * closed by a wall: the ground's edge stood open there to what is under the world. */
const DEAD_END_DEPTH = 0.5;
/** How finely an end wall is tried for the roads beside it. */
const DEAD_END_STEP = 0.25;
/** A way this near straight on from a tube's end carries it on (45 degrees). One met more
 * square than that is a road the tube comes out onto, and its portal keeps out of it. */
const RUNS_ON = Math.SQRT1_2;
/** A wall standing exactly on another tunnel's wall line, as two tunnel ways' walls do
 * where they meet end to end, is not inside it. */
const WALL_GAP_INSET = 0.05;
/** Step at which a portal frame is walked outward looking for a road beside it: a frame
 * can stop up to this short of one. */
const FRAME_PROBE = 0.25;
/** How far under the road the floor between the walls lies: clear of the road's own depth
 * band, so the ribbon is drawn over it rather than fighting it. */
const FLOOR_DROP = 0.03;
/** How far a shoulder goes on down past the kerb of a lower road it runs into, by the wall's
 * line: out of that road's lanes, which it otherwise lay over as a dark ledge. */
const UNDER_LANES = 1;
/** How far inside a portal what covers its tube is asked for (TunnelEnd.cover). */
const PORTAL_COVER_PROBE = 3;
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
   * Plan the tunnel's mouth and not its inside: its cuttings, each portal, and a throat of
   * RAIL_THROAT_DEPTH in from it that darkens to an end wall, and nothing of the tube past
   * that, so the ground over it stays and nothing is built under it. A rail tunnel's,
   * whose trains go in and out of sight.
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
  /** Whether a road that is no tunnel, and so not among the ways planned, runs on from
   * (x, z) at about height `y`: the end of a cutting there is not closed. */
  roadFrom?(x: number, z: number, y: number): boolean;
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
  /** A wall across a road's end rather than along it: the lanes run up to its foot. */
  across?: true;
  /** The face under the edge of a street's asphalt (gores.ts's clearOfRoad): traffic runs over
   * its top, so no coping, railing or lamp stands on it. */
  lip?: true;
}

/** A cutting's shoulder where its wall is open to another dug road beside it: the strip
 * between the two carriageways, which has no ground under it and no wall along it. */
export interface TunnelMedian {
  roadId: string;
  side: -1 | 1;
  /** Along the road's own kerb. */
  points: LocalPoint[];
  /** The road's height there. */
  floor: number[];
  /** How far out from the kerb this road's part of the strip goes: half the way to the
   * other road, which lays the other half, or all of it where that one has no cutting. */
  room: number[];
  /** The height at its far edge: halfway between the two roads, or the other road's. */
  far: number[];
  /** Between two carriageways that stand apart, wider than their shoulders: paved whatever the
   * road, since nothing else floors it. */
  apart?: true;
}

export interface TunnelCeiling {
  roadId: string;
  points: LocalPoint[];
  heights: number[];
  /** Centreline to wall face. */
  halfWidth: number;
  /** Unit vector across the road at each point, toward the `+1` side: the one the walls are
   * offset along. Squared to each segment instead, two segments of a bend parted at its
   * outside, and the sky and the sea showed through a slit every two metres. */
  across?: LocalPoint[];
  /** A ceiling's height at its -1 and +1 edges, where it meets each wall's top: the road's
   * height at that kerb plus the headroom, as the wall's own top is. Level across at the
   * centre's height, a ceiling over a road with a cross-fall stood clear of the low wall's
   * top, and the sky showed through the slit along the whole tube. */
  edgeHeights?: [number[], number[]];
}

/** The floor between the walls, under the road: the shoulders either side of it, which no
 * road ribbon covers. */
export interface TunnelFloor extends Omit<TunnelCeiling, 'edgeHeights'> {
  kind: TunnelRunKind;
  /** Centreline to the road's edge: the floor is laid from just inside it to the wall. */
  roadHalfWidth: number;
  /** Its height at the -1 and +1 walls, where that is not the road's: between two carriageways
   * a step apart the shoulder of the upper falls to the lower. Level, it lay over the lower
   * one's, and showed through the pavement between the two. */
  edgeHeights?: [number[], number[]];
  /** How much lower than that its -1 and +1 strips lie at each point: under a street the road
   * leaves (gores.ts's clearOfRoad). */
  drops?: [number[], number[]];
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
  /** A mouth-only tunnel's portal: its throat runs `depth` in along `inward`, darkening to
   * the end wall that closes it (tunnelGeometry.ts's throatShade). */
  throat?: { depth: number; inward: LocalPoint };
  /** What a portal's tube goes in under, a few metres inside it: a building, a street at
   * grade, or the hill. A portal under a building is behind its facade; one under a street
   * or the hill stands in the open, and its headwall shows over a dig too shallow for it. */
  cover?: 'building' | 'street' | 'hill';
  /** Centreline to the outside of a portal's frame on its -1 and +1 sides: past the wall's
   * thickness, and past the walls of a wider cutting that meets it, but never into another
   * way's carriageway. The headwall and the jambs either side of the opening span it, so
   * what meets the opening is closed off however the walls either side of the portal line
   * up with each other. */
  frameHalfWidths?: [number, number];
}

/** The outside of a bend between two ways that meet at a node: from the node out to where
 * each one's wall ends. Square-ended, their floors and roofs left it open. */
export interface TunnelCorner {
  roadId: string;
  kind: TunnelRunKind;
  /** The node, then the two wall ends, counter-clockwise seen from above. */
  points: [LocalPoint, LocalPoint, LocalPoint];
  floor: [number, number, number];
  /** Null in a cutting. */
  ceiling: [number, number, number] | null;
}

export interface TunnelPlan {
  corners: TunnelCorner[];
  runs: TunnelRun[];
  /** Footprints the ground is opened over: carriageway, shoulder and wall. */
  cuttings: ClipPaths;
  /** Footprints of the tubes whose floor lies by or under the sea's level, which the sea
   * drawn under the ground is opened over. Not every tube's: from a road over the shore that
   * showed the sky through the sea. */
  sunken: ClipPaths;
  /** Footprints of the covered stretches, under ground that stays. */
  tubes: ClipPaths;
  walls: TunnelWallLine[];
  medians: TunnelMedian[];
  ceilings: TunnelCeiling[];
  floors: TunnelFloor[];
  ends: TunnelEnd[];
  /** A fitting under the roof, `heading` turning its long side along the road (a rotation
   * about y taking +z onto the road's direction). */
  lights: Array<{ x: number; y: number; z: number; heading: number }>;
}

type StationKind = TunnelRunKind | 'grade';

/** A run as the planner walks it: a mouth-only tunnel's throat says which of its ends is
 * the portal, the other closed by an end wall. */
interface PlannedRun extends TunnelRun {
  throat?: 'from' | 'to';
}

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

/** How far under the ground a bridge's road goes before the ground is opened over it: past
 * what an abutment's own settling into its bank comes to. */
const BURIED_DECK = 0.3;

/**
 * Whether a bridge runs through a hill on its way. The map draws a motorway's viaduct as one
 * way to its far end, over the cutting in the rock it goes on through, and a bridge is never
 * dug, so nothing opened the ground: at Gröndal both carriageways of Essingeleden went 4 m
 * under the hill, a wall of grass across the motorway. Planned like a road in a cutting.
 */
export function runsThroughHill(profile: RoadElevationProfile): boolean {
  return profile.structure === 'bridge' && !profile.tunnel
    && profile.samples.some(({ height, grade }) => grade !== undefined && grade - height > BURIED_DECK);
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

/** Whether the road at station `b` runs the same way as the one at `a`, or the opposite way,
 * and further out from it than `offset`, on that side: the way that carries `a`'s own on past a
 * node is as near its wall as the other half of a divided street. */
function runsAlongside(a: Station, b: Station, offset: number): boolean {
  if (Math.abs(a.dirX * b.dirX + a.dirZ * b.dirZ) < SIDE_BY_SIDE) return false;
  const out = (b.z - a.z) * a.dirX - (b.x - a.x) * a.dirZ;
  return out * Math.sign(offset) > Math.abs(offset);
}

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
  const plan: TunnelPlan = { corners: [], runs: [], cuttings: [], sunken: [], tubes: [], walls: [], medians: [], ceilings: [], floors: [], ends: [], lights: [] };
  const usable = ways.filter((way) => way.profile.samples.length >= 2 && lengthOf(way.profile) > 0);
  if (!usable.length) return plan;

  const scratch = { x: 0, z: 0 };
  /** Each way's runs, in `usable`'s order. */
  const runsOf: PlannedRun[][] = [];
  const kindAt = (way: TunnelWayInput, along: number): StationKind => {
    positionAt(way.profile, along, scratch);
    const depth = context.groundAt(scratch.x, scratch.z) - sampleRoadElevation(way.profile, along);
    if (depth <= CUTTING_MIN_DEPTH) {
      // Level with the ground down its middle and under it at a kerb, where the ground falls
      // across the road: asked at the middle alone, the last of the bank lay over the lane.
      const { x, z, dirX, dirZ } = stationAt(way.profile, along);
      const under = [-1, 1].some((side) => {
        const reach = (way.width / 2) * side;
        return context.groundAt(x - dirZ * reach, z + dirX * reach) - sampleRoadElevation(way.profile, along, side) > KERB_MIN_DEPTH;
      });
      return under ? 'cutting' : 'grade';
    }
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

  /** Whether any of way `wayIndex` is planned at `along`: until its runs are, whether it is
   * in the open there. */
  const openAt = (wayIndex: number, along: number): boolean => (runsOf[wayIndex]
    ? runsOf[wayIndex].some((run) => along >= run.from - 1e-6 && along <= run.to + 1e-6)
    : kindAt(usable[wayIndex], along) !== 'tube');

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
   * meets this one is not opened by it. Nor a railway under the hill past its
   * mouth: nothing of it is built there (`mouthOnly`), and a wall opened onto
   * it stood open to what is under the world for as long as the two ran side by side.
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
      const along = segment.fromAlong + (segment.toAlong - segment.fromAlong) * t;
      if (usable[segment.way].mouthOnly && !openAt(segment.way, along)) return;
      best = { way: segment.way, along, distance };
    });
    return best;
  };

  /**
   * What closes a tube run of way `wayIndex` at `along`: a portal where its cover runs out
   * or where it runs on into a cutting way, an end wall where it ends on nothing, and
   * nothing ('open') where another tube runs on from it. `continuing` is the way it runs
   * on into, or -1.
   */
  const tubeEndAt = (wayIndex: number, along: number): { kind: TunnelEnd['kind'] | 'open'; continuing: number } => {
    const way = usable[wayIndex];
    if (along > 1e-6 && along < lengthOf(way.profile) - 1e-6) return { kind: 'portal', continuing: -1 };
    const station = stationAt(way.profile, along);
    const other = nearestOther(station.x, station.z, wayIndex, END_SNAP);
    if (!other) return { kind: 'end-wall', continuing: -1 };
    const theirs = stationAt(usable[other.way].profile, other.along);
    const runsOn = Math.abs(station.dirX * theirs.dirX + station.dirZ * theirs.dirZ) >= RUNS_ON;
    return { kind: kindAt(usable[other.way], other.along) === 'tube' ? 'open' : 'portal', continuing: runsOn ? other.way : -1 };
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
    const runs: PlannedRun[] = [];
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
    // A mouth-only way's tube is only its throats, in from each portal: past them no
    // footprint, wall or ceiling, and to physics the hill over it is the ground.
    const planned = way.mouthOnly ? runs.flatMap((run): PlannedRun[] => {
      if (run.kind !== 'tube') return [run];
      const depth = Math.min(RAIL_THROAT_DEPTH, (run.to - run.from) / 2);
      const throats: PlannedRun[] = [];
      if (tubeEndAt(wayIndex, run.from).kind === 'portal') throats.push({ ...run, to: run.from + depth, throat: 'from' });
      if (tubeEndAt(wayIndex, run.to).kind === 'portal') throats.push({ ...run, from: run.to - depth, throat: 'to' });
      return throats;
    }) : runs;
    runsOf.push(planned);
    plan.runs.push(...planned.map(({ roadId, kind, from, to }) => ({ roadId, kind, from, to })));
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
      // The roof of a tube a storey down, at the feet of what is on this road: no wall
      // comes up to it, and one that did was five centimetres high beside the pit.
      if (over - floor < TUNNEL_MIN_HEADROOM / 2) return;
      if (ceiling === null || over < ceiling) ceiling = over;
    });
    return ceiling;
  };

  /** Those of the walls' stations a footprint needs: FOOTPRINT_STEP apart at most, and closer
   * through a bend. */
  function footprintStations(alongs: readonly number[], stations: readonly Station[]): Station[] {
    const kept = [stations[0]];
    let from = 0;
    for (let index = 2; index < stations.length; index += 1) {
      const a = stations[from];
      const b = stations[index];
      const chord = Math.hypot(b.x - a.x, b.z - a.z);
      const turn = Math.acos(Math.min(1, Math.max(-1, a.dirX * b.dirX + a.dirZ * b.dirZ)));
      // An arc's rise over its chord.
      if (alongs[index] - alongs[from] <= FOOTPRINT_STEP + 1e-6 && (chord * turn) / 8 <= FOOTPRINT_STRAY) continue;
      from = index - 1;
      kept.push(stations[from]);
    }
    if (stations.length > 1) kept.push(stations[stations.length - 1]);
    return kept;
  }

  /** Where a wall comes to the end of its way: another way's wall may go on from there. */
  interface WallEnd { way: number; line: TunnelWallLine; last: boolean; point: LocalPoint; node: LocalPoint; floor: number; top: number }
  const wallEnds: WallEnd[] = [];
  const cuttingRings: LocalPoint[][] = [];
  const tubeRings: LocalPoint[][] = [];
  const sunkenRings: LocalPoint[][] = [];
  /** Where the ground between two carriageways begins, this road's half of it: from the line of
   * its own wall out to the middle, with the ground on `onward` along the road. */
  interface MedianEnd {
    roadId: string; station: Station; floor: number; onward: -1 | 1; side: -1 | 1;
    from: LocalPoint; middle: LocalPoint; kerb: LocalPoint; median: { room: number; far: number };
  }
  const medianEnds: MedianEnd[] = [];
  function endMedian(
    roadId: string, { station, floor, median }: { station: Station; floor: number; median: MedianEnd['median'] | null },
    onward: -1 | 1, side: -1 | 1, halfWidth: number,
  ): void {
    if (!median || median.room - TUNNEL_SHOULDER < WALL_GAP_INSET) return;
    const at = (offset: number): LocalPoint => ({ x: station.x - station.dirZ * offset * side, z: station.z + station.dirX * offset * side });
    medianEnds.push({
      roadId, station, floor, onward, side, median, from: at(halfWidth + TUNNEL_SHOULDER), middle: at(halfWidth + median.room), kerb: at(halfWidth),
    });
  }
  /** The walls across those. The two halves are found each from its own road, a little apart
   * along it: they are one wall, by way of the middle that lies further on, or there was a slot
   * between them out of the world. The half that stopped short is dug and floored up to it. */
  function closeMedians(): void {
    const done = new Set<MedianEnd>();
    for (const end of medianEnds) {
      if (done.has(end)) continue;
      done.add(end);
      const { station, onward, middle } = end;
      const beyond = (point: LocalPoint, { x, z }: LocalPoint) => ((x - point.x) * station.dirX + (z - point.z) * station.dirZ) * onward;
      const other = medianEnds.find((it) => !done.has(it) && it.roadId !== end.roadId
        && Math.hypot(it.middle.x - middle.x, it.middle.z - middle.z) <= MEDIAN_MAX);
      if (other) done.add(other);
      const far = other && beyond(middle, other.middle) > 0 ? other.middle : middle;
      const halves = other ? [end, other] : [end];
      for (const half of halves) {
        const { station: { dirX, dirZ }, from, kerb } = half;
        const back = ({ x, z }: LocalPoint): LocalPoint => ({ x: x + dirX * half.onward * TUNNEL_WALL_THICKNESS, z: z + dirZ * half.onward * TUNNEL_WALL_THICKNESS });
        const ring = [back(far), back(from), from, ...(far === half.middle ? [] : [half.middle]), far];
        // Wound as the footprints are, or the two would cancel where they overlap.
        cuttingRings.push(half.onward * half.side === 1 ? ring : ring.reverse());
        const short = ((far.x - half.middle.x) * dirX + (far.z - half.middle.z) * dirZ) * half.onward;
        if (short < WALL_GAP_INSET) continue;
        const on = { x: kerb.x + dirX * half.onward * short, z: kerb.z + dirZ * half.onward * short };
        // Carried on, not a strip of its own: one so short is not laid (cuttingWalks.ts).
        const last = half.onward === 1 ? -1 : 0;
        const strip = plan.medians.find(({ roadId, side, points }) => roadId === half.roadId && side === half.side
          && Math.hypot(points.at(last)!.x - kerb.x, points.at(last)!.z - kerb.z) < MEDIAN_MAX);
        if (!strip) continue;
        const add = half.onward === 1 ? 'push' : 'unshift';
        strip.points[add](on);
        strip.floor[add](half.floor);
        strip.room[add](half.median.room);
        strip.far[add](half.median.far);
      }
      const points = [end.from, far, ...(other ? [other.from] : [])];
      const floor = [end.floor, Math.min(...halves.map((half) => Math.min(half.floor, half.median.far))), ...(other ? [other.floor] : [])];
      // Walked with the ground behind it on its left, side 1 (TunnelWallLine).
      if (onward * end.side === 1) { points.reverse(); floor.reverse(); }
      const top = points.map((point, at) => Math.max(floor[at], context.groundAt(point.x, point.z)));
      if (Math.max(...top) - Math.min(...floor) < KERB_MIN_DEPTH) continue;
      plan.walls.push({ roadId: end.roadId, kind: 'cutting', side: 1, across: true, points, floor, top });
    }
  }
  /** A wall across the end of a cutting that nothing runs on from, clear of any way beside
   * it, with the ground cut to its back as along the sides. */
  function closeDeadEnd(wayIndex: number, along: number, last: boolean): void {
    const way = usable[wayIndex];
    const station = stationAt(way.profile, along);
    const floor = Math.min(sampleRoadElevation(way.profile, along, -1), sampleRoadElevation(way.profile, along, 1));
    if (context.groundAt(station.x, station.z) - floor < DEAD_END_DEPTH) return;
    if (nearestOther(station.x, station.z, wayIndex, END_SNAP) || context.roadFrom?.(station.x, station.z, floor)) return;
    const outX = last ? station.dirX : -station.dirX;
    const outZ = last ? station.dirZ : -station.dirZ;
    const reach = way.width / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS;
    // Walked with the way out on its left, side 1 (TunnelWallLine).
    const at = (offset: number): LocalPoint => ({ x: station.x + outZ * offset, z: station.z - outX * offset });
    const steps = Math.ceil((reach * 2) / DEAD_END_STEP);
    let points: LocalPoint[] = [];
    const close = () => {
      if (points.length > 1) {
        plan.walls.push({
          roadId: way.id, kind: 'cutting', side: 1, across: true, points,
          floor: points.map(() => floor),
          top: points.map((point) => Math.max(floor, context.groundAt(point.x, point.z))),
        });
        const back = ({ x, z }: LocalPoint): LocalPoint => ({ x: x + outX * TUNNEL_WALL_THICKNESS, z: z + outZ * TUNNEL_WALL_THICKNESS });
        const [first, final] = [points[0], points[points.length - 1]];
        cuttingRings.push([back(first), back(final), final, first]);
      }
      points = [];
    };
    for (let step = 0; step <= steps; step += 1) {
      const point = at(-reach + (reach * 2 * step) / steps);
      // By the ways' square ends: rounded, the way this one runs on from kept the wall off
      // the end of a way shorter than it is wide.
      const other = nearestOther(point.x, point.z, wayIndex, widestStrip);
      if (other && other.distance < usable[other.way].width / 2 + TUNNEL_SHOULDER
        && Math.abs(sampleRoadElevation(usable[other.way].profile, other.along) - floor) < TUNNEL_HEADROOM) close();
      else points.push(point);
    }
    close();
  }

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

    for (const run of runsOf[wayIndex]) {
      const alongs = stationsBetween(run.from, run.to);
      work += alongs.length;
      const stations = alongs.map((along) => stationAt(profile, along));
      const centreHeights = alongs.map((along) => sampleRoadElevation(profile, along));
      const headrooms = run.kind === 'tube' ? alongs.map((along) => headroomAt(way, along)) : [];

      // Footprint, square at both ends: a round cap would open the hill over the first
      // metres of the tube a cutting runs into.
      const left: LocalPoint[] = [];
      const right: LocalPoint[] = [];
      for (const station of footprintStations(alongs, stations)) {
        left.push({ x: station.x - station.dirZ * footprintOffset, z: station.z + station.dirX * footprintOffset });
        right.push({ x: station.x + station.dirZ * footprintOffset, z: station.z - station.dirX * footprintOffset });
      }
      const ring = [...left, ...right.reverse()];
      (run.kind === 'cutting' ? cuttingRings : tubeRings).push(ring);
      if (run.kind === 'tube' && Math.min(...centreHeights) < SUNKEN_FLOOR) sunkenRings.push(ring);

      // Under the lower kerb, so a road lying across a bank keeps its floor under it.
      const floors = alongs.map((along) => Math.min(sampleRoadElevation(profile, along, -1), sampleRoadElevation(profile, along, 1)) - FLOOR_DROP);
      const edgeFloors: [number[], number[]] = [[...floors], [...floors]];
      for (const side of [-1, 1] as const) {
        const wallAt = (along: number) => {
          const station = stationAt(profile, along);
          const point = { x: station.x - station.dirZ * wallOffset * side, z: station.z + station.dirX * wallOffset * side };
          const floor = sampleRoadElevation(profile, along, side);
          const other = nearestOther(point.x, point.z, wayIndex, run.kind === 'cutting' ? widestStrip + MEDIAN_MAX : widestStrip);
          const atEnd = Math.min(along, lengthOf(profile) - along) < widestStrip;
          const beside = other !== null && other.distance < usable[other.way].width / 2 + TUNNEL_SHOULDER - WALL_GAP_INSET;
          const apart = !beside && run.kind === 'cutting' && other !== null
            && TUNNEL_SHOULDER + other.distance - usable[other.way].width / 2 <= MEDIAN_MAX
            && openAt(other.way, other.along)
            && runsAlongside(station, stationAt(usable[other.way].profile, other.along), wallOffset * side);
          const over = beside || apart ? sampleRoadElevation(usable[other!.way].profile, other!.along) - floor : Infinity;
          const joins = Math.abs(over)
            < (atEnd && beside && other.distance < usable[other.way].width / 2 - LANE_INSET ? LANE_JOIN_HEIGHT : JOIN_HEIGHT);
          // Merging with a road still well over it, a cutting keeps its wall up to that road:
          // under its surface, and so out of its lanes. Opened, the bank between the two did
          // not exist.
          const cap = joins && run.kind === 'cutting' && over >= JOIN_HEIGHT ? floor + over - FLOOR_DROP : null;
          const opened = joins && cap === null;
          // Between the two kerbs: this road's is a shoulder in from the wall's line.
          const between = opened ? TUNNEL_SHOULDER + other!.distance - usable[other!.way].width / 2 : 0;
          const shared = between > 0 && run.kind === 'cutting' && openAt(other!.way, other!.along);
          const median = between > 0 && run.kind === 'cutting' ? { room: shared ? between / 2 : between, far: floor + (shared ? over / 2 : over) } : null;
          // The shoulder of the upper of the two falls to the lower's kerb, and on under its lanes.
          const fall = opened && over < 0 ? Math.max(over * TUNNEL_SHOULDER / Math.max(between, 0.01), over - UNDER_LANES) : 0;
          return { along, station, point, floor, opened, cap, median, fall, apart: apart && opened };
        };
        // Where a wall opens or closes is found by halving, so it runs right up to the wall
        // of the way it opens to: left at the nearer station, the inside of every slight bend
        // between two ways had a gap of up to two steps, out to what is under the world.
        const places: ReturnType<typeof wallAt>[] = [];
        for (const [index, along] of alongs.entries()) {
          const place = wallAt(along);
          if (place.fall < 0) {
            const edge = edgeFloors[side === -1 ? 0 : 1];
            edge[index] = Math.min(edge[index], place.floor + place.fall - FLOOR_DROP);
            // And at the last station with a wall, or the fall began a station late.
            for (const beside of [index - 1, index + 1]) {
              if (beside in edge) edge[beside] = Math.min(edge[beside], floors[beside] + edge[index] - floors[index]);
            }
          }
          const before = places.at(-1);
          if (before && before.opened !== place.opened) {
            let closed = before.opened ? place : before;
            let open = before.opened ? before : place;
            for (let step = 0; step < BOUNDARY_ITERATIONS; step += 1) {
              const mid = wallAt((closed.along + open.along) / 2);
              if (mid.opened) open = mid;
              else closed = mid;
            }
            // A strip dug with the road ends at a wall across it, so there both sides are kept.
            const found = open.apart ? (before.opened ? [open, closed] : [closed, open]) : [closed];
            places.push(...found.filter((at) => at !== before && at !== place));
          }
          places.push(place);
        }
        // What is between two carriageways that stand apart, dug with them; and where that
        // begins and ends, a wall across it, this road's half of it.
        for (let index = 1; index < places.length; index += 1) {
          const a = places[index - 1];
          const b = places[index];
          if (a.apart && b.apart) {
            const out = ({ station }: typeof a, offset: number): LocalPoint => ({ x: station.x - station.dirZ * offset * side, z: station.z + station.dirX * offset * side });
            const inner = [out(a, wallOffset - TUNNEL_SHOULDER / 2), out(b, wallOffset - TUNNEL_SHOULDER / 2)];
            const outer = [out(a, halfWidth + a.median!.room + UNDER_LANES / 2), out(b, halfWidth + b.median!.room + UNDER_LANES / 2)];
            cuttingRings.push(side === 1 ? [...outer, inner[1], inner[0]] : [...inner, outer[1], outer[0]]);
          } else if (a.apart !== b.apart && !(a.opened && b.opened)) {
            const [open, closed] = a.apart ? [a, b] : [b, a];
            endMedian(way.id, open, closed === b ? 1 : -1, side, halfWidth);
          }
        }
        let line: TunnelWallLine | null = null;
        let strip: TunnelMedian | null = null;
        const layMedian = ({ station, floor, apart }: ReturnType<typeof wallAt>, { room, far }: { room: number; far: number }) => {
          if (!strip) plan.medians.push(strip = { roadId: way.id, side, points: [], floor: [], room: [], far: [] });
          strip.points.push({ x: station.x - station.dirZ * halfWidth * side, z: station.z + station.dirX * halfWidth * side });
          strip.floor.push(floor);
          strip.room.push(room);
          strip.far.push(far);
          if (apart) strip.apart = true;
        };
        for (const [index, place] of places.entries()) {
          const { along, station, point, floor, opened, cap, median } = place;
          // From where the wall ends to where it starts again, which are stations it is
          // closed at: a strip between the open ones alone left a bare step off each end.
          const before = places[index - 1];
          if (median && !before?.median && before && !before.opened) layMedian(before, { ...median, far: before.floor + median.far - floor });
          if (median) layMedian(place, median);
          else {
            if (strip && !opened) layMedian(place, { ...before!.median!, far: floor + before!.median!.far - before!.floor });
            strip = null;
          }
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
            ? floor + headroomAt(way, along)
            : Math.max(floor, Math.min(roofed ?? Infinity, cap ?? Infinity, context.groundAt(point.x, point.z)));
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
          const last = index === places.length - 1;
          if ((index === 0 && run.from < 1e-6) || (last && run.to > lengthOf(profile) - 1e-6)) {
            wallEnds.push({ way: wayIndex, line, last, point, node: { x: station.x, z: station.z }, floor, top });
          }
        }
      }

      if (run.kind === 'cutting') {
        for (const last of [false, true]) {
          const along = last ? run.to : run.from;
          if (last ? along > lengthOf(profile) - 1e-6 : along < 1e-6) closeDeadEnd(wayIndex, along, last);
        }
      }

      const across = stations.map((station) => ({ x: -station.dirZ, z: station.dirX }));
      plan.floors.push({
        roadId: way.id,
        kind: run.kind,
        points: stations.map((station) => ({ x: station.x, z: station.z })),
        across,
        heights: floors,
        ...(edgeFloors.some((edge) => edge.some((height, at) => height !== floors[at])) ? { edgeHeights: edgeFloors } : {}),
        halfWidth: wallOffset,
        roadHalfWidth: halfWidth,
      });
      if (run.kind !== 'tube') continue;
      plan.ceilings.push({
        roadId: way.id,
        points: stations.map((station) => ({ x: station.x, z: station.z })),
        across,
        heights: centreHeights.map((height, at) => height + headrooms[at]),
        halfWidth: wallOffset,
        edgeHeights: [
          alongs.map((along, at) => sampleRoadElevation(profile, along, -1) + headrooms[at]),
          alongs.map((along, at) => sampleRoadElevation(profile, along, 1) + headrooms[at]),
        ],
      });
      // A throat is unlit: what light it has is the daylight it lets in, fading.
      for (let along = run.from + TUNNEL_LIGHT_SPACING / 2; !run.throat && along < run.to; along += TUNNEL_LIGHT_SPACING) {
        positionAt(profile, along + 1, scratch);
        const aheadX = scratch.x;
        const aheadZ = scratch.z;
        positionAt(profile, along - 1, scratch);
        const heading = Math.atan2(aheadX - scratch.x, aheadZ - scratch.z);
        positionAt(profile, along, scratch);
        plan.lights.push({ x: scratch.x, y: sampleRoadElevation(profile, along) + headroomAt(way, along) - LIGHT_DROP, z: scratch.z, heading });
      }

      for (const along of [run.from, run.to]) {
        const station = stationAt(profile, along);
        let frameHalfWidth = wallOffset + TUNNEL_WALL_THICKNESS;
        // At the end of its way a tube runs on into whatever tunnel way meets it there:
        // another tube is open to it, a cutting is its portal, and nothing at all closes it.
        // A throat's inner end is closed whatever is there.
        const portalEnd = run.throat === undefined || (along === run.from) === (run.throat === 'from');
        const found = portalEnd ? tubeEndAt(wayIndex, along) : { kind: 'end-wall' as const, continuing: -1 };
        if (found.kind === 'open') continue;
        const kind: TunnelEnd['kind'] = found.kind;
        const continuing = found.continuing;
        if (continuing >= 0) {
          frameHalfWidth = Math.max(frameHalfWidth, usable[continuing].width / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS);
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
          // Inward is along the road from a run's start, against it from its end.
          const inward = along === run.from ? 1 : -1;
          const inX = station.x + station.dirX * inward * PORTAL_COVER_PROBE;
          const inZ = station.z + station.dirZ * inward * PORTAL_COVER_PROBE;
          const cover: TunnelEnd['cover'] = context.buildingAt?.(inX, inZ)
            ? 'building'
            : context.coveredAt(inX, inZ, way.id) ? 'street' : 'hill';
          const throat = run.throat
            ? { throat: { depth: run.to - run.from, inward: { x: station.dirX * inward, z: station.dirZ * inward } } }
            : {};
          plan.ends.push({ ...end, kind, top: Math.max(ceiling, context.groundAt(station.x, station.z)), edgeCeilings, edgeTops, frameHalfWidths, cover, ...throat });
        } else {
          plan.ends.push({ ...end, kind, top: ceiling });
        }
      }
    }
  }
  closeMedians();
  yield;
  // The outside of a bend at a node: the wall carried across from one way's to the next's.
  // A tube's to a tube's and a cutting's to a cutting's first; then what is left of the two,
  // across a portal: its frame closes the way in from the side, but stops short of any road
  // beside it, and there the sky showed between the tube's wall and the cutting's.
  const joined = new Set<WallEnd>();
  for (const mixed of [false, true]) for (const end of wallEnds) {
    if (joined.has(end)) continue;
    let next: WallEnd | null = null;
    let gap = widestStrip * 1.5;
    for (const other of wallEnds) {
      if (other.way === end.way || joined.has(other) || (other.line.kind !== end.line.kind) !== mixed) continue;
      // On the same side of the road through the node.
      if ((other.last === end.last) === (other.line.side === end.line.side)) continue;
      if (Math.hypot(other.node.x - end.node.x, other.node.z - end.node.z) > END_SNAP) continue;
      const distance = Math.hypot(other.point.x - end.point.x, other.point.z - end.point.z);
      if (distance >= gap || Math.abs(other.floor - end.floor) >= JOIN_HEIGHT) continue;
      next = other;
      gap = distance;
    }
    if (!next || gap < WALL_GAP_INSET) continue;
    // Not across a third way that leaves between them.
    const middle = { x: (end.point.x + next.point.x) / 2, z: (end.point.z + next.point.z) / 2 };
    const across = nearestOther(middle.x, middle.z, -1, widestStrip);
    if (across && across.distance < usable[across.way].width / 2
      && Math.abs(sampleRoadElevation(usable[across.way].profile, across.along) - end.floor) < LANE_JOIN_HEIGHT) continue;
    joined.add(end);
    joined.add(next);
    // Between a tube and a cutting it stands in the open, before the portal.
    const open = mixed && end.line.kind === 'tube' ? next : end;
    const { line } = open;
    // Along the way it carries on, as the line's own points run.
    const other = open === end ? next : end;
    const [from, to] = open.last ? [open, other] : [other, open];
    plan.walls.push({
      roadId: line.roadId, kind: line.kind, side: line.side,
      points: [from.point, to.point], floor: [from.floor, to.floor], top: [from.top, to.top],
    });
    const [first, second] = line.side === 1 ? [to, from] : [from, to];
    if (line.kind === 'cutting') {
      // The ground goes with it, out to the back of the wall: between two square-ended
      // footprints a wedge of it was left lying over the road at the bend.
      const length = Math.hypot(to.point.x - from.point.x, to.point.z - from.point.z);
      const outX = (-(to.point.z - from.point.z) / length) * line.side * TUNNEL_WALL_THICKNESS;
      const outZ = ((to.point.x - from.point.x) / length) * line.side * TUNNEL_WALL_THICKNESS;
      const back = ({ point }: WallEnd): LocalPoint => ({ x: point.x + outX, z: point.z + outZ });
      const wedge = [end.node, from.point, back(from), back(to), to.point];
      // Wound as the footprints are, or the two would cancel where they overlap.
      cuttingRings.push(line.side === 1 ? wedge : wedge.reverse());
    }
    const roof = Math.min(end.top, next.top);
    plan.corners.push({
      roadId: line.roadId,
      kind: line.kind,
      points: [end.node, second.point, first.point],
      floor: [Math.min(end.floor, next.floor) - FLOOR_DROP, second.floor - FLOOR_DROP, first.floor - FLOOR_DROP],
      ceiling: line.kind === 'tube' ? [roof, second.top, first.top] : null,
    });
  }
  yield;
  plan.walls = plan.walls.filter((wall) => wall.points.length >= 2);
  plan.cuttings = cuttingRings.length ? unionPaths(ringsToPaths(cuttingRings)) : [];
  yield;
  plan.sunken = sunkenRings.length ? unionPaths(ringsToPaths(sunkenRings)) : [];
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
