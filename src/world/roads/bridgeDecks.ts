/**
 * Decks that adjoin at one height, as the one deck they make.
 *
 * A bridge is mapped as several ways: a carriageway each direction, the slip roads that
 * join it, the ramps at its ends. Each used to be a slab of its own with a parapet down
 * both its edges, and what joined them was planned a pair of ways at a time: a fill
 * between two that ran side by side, an opening in a parapet where another deck met it.
 * Where the pairs ran out there was a hole to the water between two carriageways, and a
 * railing down the middle of the road wherever a slip road ran alongside before joining.
 *
 * It is the ground's answer again (roadSurface.ts): the ways' strips joined into one
 * outline and closed, so the seam between two carriageways and the gore of a slip road
 * are deck, and the only edge left to rail is the outside. What is different up here is
 * that two ways one over the other are not one surface. Ways are gathered into a sheet
 * only where they come within reach of each other at the same height, and never into a
 * sheet with a way they pass over or under. A way that is level with another for part of
 * its length and then climbs or falls beside it, as every slip road does, is cut where they
 * part (splitDivergingJob): the level stretch is in the sheet, and the rest is a deck of
 * its own.
 *
 * A sheet's height at a point is its ways' heights there, off each one's own profile,
 * weighted by how near each way's centreline is: a way's own in the middle of it, and a
 * smooth fall from one to the next across the seam between two. Over real ground the two
 * carriageways of one bridge come out a few decimetres apart, each spanning between its
 * own ends, and at the nearer way's height alone the deck had a ridge down every seam.
 * The sheet's triangles are what physics stands on, in place of its ways' own
 * (RoadElevationProfile.sheeted), so what is drawn is what is driven on.
 *
 * A street on a sheet has a sidewalk inside each edge of it, a kerb's height over the
 * deck, from the line where the street's sidewalk on the ground was cut square
 * (surfaceWays.ts). Not where a footway is mapped on a deck of its own beside it: that
 * footway is gathered into the sheet with the street (DeckWay.footway), and its strip, off
 * the carriageway, is the sidewalk there. Kept apart, it was a deck of its own with a
 * parapet down both sides, and a railing ran between the street and its footway the whole
 * length of the bridge.
 */
import * as THREE from 'three';

import { RAILING_INSET, RAILING_NEED_LIFT, railsWholeSpan, type RailingLinePoint } from './bridgeRailings';
import {
  bufferPolylines,
  differencePaths,
  intersectPaths,
  isSmallHole,
  offsetPaths,
  outlineProbe,
  polygonArea,
  ringsToPaths,
  toPolygons,
  unionPaths,
  type ClipPaths,
  type Polygon,
} from './polygonOps';
import { deckGapsJob, type DeckGap, type GapStrip } from './deckGaps';
import { closestAlong, DECK_SCRAP, goresJob, streetsBeside } from './gores';
import { CLOSE_RADIUS, pointInPolygons, type SurfaceWay } from './roadSurface';
import { SLOPE_ON_ROAD_WEIGHT, SLOPE_WEIGHT } from './roadStyle';
import { triangulateOnGroundJob, type SurfaceTriangles } from './roadSurfaceMesh';
import { buildSidewalkPieceJob, KERB_HEIGHT, type SidewalkPiece } from './sidewalks';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { hypot2 } from '@/world/hypot';
import { DECK_UNDERSIDE_FROM } from './roadElevationProfile';

/** One way that stands on heights of its own. */
export interface DeckWay {
  road: WorldRoad;
  /** Its centreline, as its profile samples it. */
  points: readonly LocalPoint[];
  /** Its surface height `along` it, `across` from -1 at one kerb to 1 at the other. */
  heightAt(along: number, across: number): number;
  /** How far it stands over the ground there. */
  liftAt(along: number): number;
  /** How deep its slab is there; 0 where it lies on the ground. */
  thicknessAt(along: number): number;
  /** The stretches of it with a sidewalk inside each edge, each from where it leaves the
   * ground (surfaceWays.ts's `lifted`). None for a road that has none. */
  sidewalks?: ReadonlyArray<readonly LocalPoint[]>;
  /** A footway or cycle track beside a street's deck: one sheet with it, its sidewalk. */
  footway?: boolean;
  /** The runs of `points` the deck is drawn over, as inclusive index ranges
   * (surfaceWays.ts's offGradeSpans); the whole way when absent. The rest of the way is on
   * the ground, and the ground's surface draws it. */
  spans?: ReadonlyArray<readonly [number, number]>;
  /** Set on a stretch of a way cut where it parts from the deck beside it
   * (splitDivergingJob); the whole way when absent. */
  stretch?: DeckStretch;
}

/** The part of a way that is one deck, its `points` and distances its own. */
export interface DeckStretch {
  /** From and to, along the way it was cut from. */
  from: number;
  to: number;
  /** Which of its ends are cuts, where the way's next stretch carries straight on. */
  cutStart: boolean;
  cutEnd: boolean;
}

/** A footway mapped on a deck of its own, beside which a street's deck has no sidewalk. */
export interface DeckFootway {
  points: readonly LocalPoint[];
  halfWidth: number;
}

export interface DeckSheet {
  ways: DeckWay[];
  /** The slab: top, underside and the walls round its outline, with the road shader's
   * attributes of an unpainted surface. */
  geometry: THREE.BufferGeometry;
  /** Each vertex of the sides that slope down to the ground (FLARE), with the vertex at the
   * foot of the slope there: for `paintSlopes`. */
  slopeFeet: ReadonlyMap<number, number>;
  /** The top's triangles, nine numbers each and an even number of them, for the elevation
   * queries (roadElevationProfile.ts's attachRoadSurfaces). */
  surface: number[];
  /** The lines a parapet runs along: round the outline, a little in from it, each point
   * with how far the deck is off the ground there. Left as lines for the caller to rail
   * (bridgeRailings.ts's buildLineRailingGeometry), since where the road carries on off
   * the end of a sheet is known only once every deck's surface can be asked about. */
  railingLines: RailingLinePoint[][];
  /** The sheet's surface height over (x, z): what paint on any of its ways lies on. */
  heightAt(x: number, z: number): number;
  /** Its sidewalks, on its own heights, a kerb over them; null with none. */
  sidewalk: SidewalkPiece | null;
  /** The outlines its sidewalks were laid in; empty with none. */
  paved: readonly Polygon[];
  /** What it closes of the gap between two of its ways and the street they part from
   * (goresJob): no place for the ground's pavement. */
  gores: readonly Polygon[];
  /** The way the whole bridge takes its railing's look from: the one of all the sheets that
   * carry each other's ways on. By its own first way, one bridge changed from concrete to
   * steel wherever its deck was cut. */
  lead: WorldRoad;
}

/** Two ways within this of each other in height, where they come within reach, are one
 * deck there: their heights line up, within a kerb's height, so the sheet blending them
 * does not twist. It was 2 m until 2026-12-15, and two carriageways most of a metre apart
 * were blended into a deck that tilted across its width; now each is a deck of its own. */
const SAME_LEVEL = 0.3;
/** One way lies over another where, overlapping in plan, they are further apart in height
 * than this: two decks, whatever they are elsewhere. Less is not a bridge over a bridge but
 * two profiles that disagree, for a few metres where one of them bends away, and it was
 * SAME_LEVEL until 2026-12-22: half a metre in the last five of Slussen's footway kept the
 * whole hundred metres of it, level with the street, a deck of its own beside it. */
const PASSES_OVER = 0.75;
/** Two decks that never come nearer than this, kerb to kerb, are two bridges, level or not.
 * The closing fills a gap of up to 5 m (CLOSE_RADIUS), as it does a narrow median on the
 * ground; between two bridges by the start, 4.3 m apart at one end and more at the other, it
 * laid a patch of road across part way along, with a parapet round either side of it.
 * Not where a third deck lies between the two: it is no gap then, but the lanes of one road.
 * Gullmarsplan's two carriageways, a hand's breadth apart, were kept two decks with a slot
 * between them for 35 m by the ramps outside either of them. */
const OPEN_GAP = 3.5;
/** Points across such a gap another deck is looked for at: at half of them it is filled. */
const GAP_PROBES = 8;
/** How closely a sheet's top is fitted to the heights it blends, either way, metres. A
 * piece on one way's own strip between two of its samples is a plane and is not split;
 * across a seam the blend is not one. Taken for a plane there, a triangle from one way's
 * kerb to the next way's ran straight through the curve between them, and on the trunk
 * ramps at Tegelbacken, two ways a metre and a half apart in height, it stood 1.26 m
 * under the carriageway's own height: a dent the wheels dropped into every few metres.
 * Five centimetres doubles the triangles of central Stockholm's decks; one centimetre
 * took eight times as many, for nothing a wheel can feel. */
const DECK_FIT = { bury: 0.05, float: 0.05, raise: false, sharesCorners: true };
/** Metres between the points a way is compared with its neighbours at. */
const LINK_STEP = 4;
/** Cell of the grid the ways' segments are looked up in, metres. */
const CELL = 16;
/** A slab thinner than this has no walls worth drawing. */
const MIN_THICKNESS = 1e-3;
/** How wide a deck's sidewalk is, metres: a Stockholm street bridge's, inside the railing. The
 * ground's pavement (pavements.ts) is two to four times as wide. It lies beside the lanes, as
 * the ground's does, and the deck is that much wider for it: taken off the lanes until
 * 2026-12-27, the kerb had to come in by its width at the foot of every ramp, and the pavement
 * began metres late, at a slant, or as a square stub in the road. */
export const DECK_SIDEWALK = 2.5;
/** A footway mapped on its own deck within this of a street deck's edge is that street's
 * sidewalk there, and the deck gets none of its own. */
const FOOTWAY_BESIDE = 3;
/** A piece of deck sidewalk smaller than this is a corner's sliver, not a sidewalk. */
const MIN_SIDEWALK_AREA = 6;
/** And a sidewalk shorter than this is laid only where it carries on at one of its ends,
 * metres. What a ramp has room for between two roads that meet it was a slab of stone in the
 * lanes, on the way from nowhere to nowhere. But at both ends was too much to ask: at Slussen
 * the last short ramp down, with a side street at its foot, had none, and the bridge's own
 * pavement stopped in the air above it (leonel, 2026-12-27). */
const MIN_SIDEWALK_LENGTH = 25;
/** Half the narrowest a deck's sidewalk is let be, metres. Cut out by the ways' own strips
 * it narrowed to nothing along a kerb that closed in on the deck's edge, and stood out in
 * points and slivers over the carriageway wherever two strips crossed at a slant. */
const SIDEWALK_NECK = 0.45;
/** How far past the end of a deck it is asked whether a pavement carries on there, metres: at
 * the second, for the sliver between two strips of asphalt, which the surface closes. */
const PAVED_PROBES = [1.5, 4];
/** With no road beside a deck's edge for this far back from its end, metres, the two roads
 * there have parted. */
const NOSE_CLEAR = 3;
/** No nose of a gap is further back along a deck than this. */
const NOSE_REACH = 40;
/** A deck higher off the ground than this at its end has no nose: the asphalt beside it is a
 * road underneath. Slussen's bridge had none of its pavement for sixteen metres by one. */
const NOSE_LIFT = 0.6;
/** The share of a one-way bridge that the other carriageway has to run beside, for the side
 * between the two to be its inside (insidesOf). */
const INSIDE_SHARE = 0.25;
/** Two ways carry on from one another where their ends are this near, metres, and they turn
 * no more than this (a cosine). */
const CARRIES_ON = 0.75;
const CARRIES_ON_TURN = 0.7;
/** How far along a deck a sidewalk that begins part way along takes to come out from the kerb
 * to its whole width, metres. Begun square, it was the end of a slab beside the lane. */
const SIDEWALK_TAPER = 9;
/** A sidewalk starting this near the end of its stretch starts with it, metres: what comes
 * before, the ground's pavement or the next deck's, carries it on. */
const TAPER_CLEAR = 1.2;

/**
 * What is cut off `paved`, a deck's sidewalks along `walkways`, where one begins or ends part
 * way: a wedge from the kerb there to the sidewalk's back edge SIDEWALK_TAPER on. Read off
 * the sidewalk as cut, so it holds whatever stopped it there: a fork's nose, another deck
 * alongside, a footway joining. Not where it begins at `onPavement`, the ground's own: that is
 * where one walks onto it, and a wedge there led the railing across the way.
 */
function sidewalkTapers(
  walkways: ReadonlyArray<{ line: readonly LocalPoint[]; halfWidth: number }>, paved: readonly Polygon[],
  byEdge: (x: number, z: number) => boolean, onPavement: (x: number, z: number) => boolean,
): LocalPoint[][] {
  const out: LocalPoint[][] = [];
  if (!paved.length) return out;
  for (const { line, halfWidth } of walkways) {
    // The line at every metre, with its direction.
    const steps: Array<{ x: number; z: number; dx: number; dz: number }> = [];
    let total = 0;
    for (let index = 1; index < line.length; index += 1) {
      const a = line[index - 1];
      const b = line[index];
      const length = hypot2(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      for (let along = Math.ceil(total) - total; along < length; along += 1) {
        steps.push({ x: a.x + ((b.x - a.x) * along) / length, z: a.z + ((b.z - a.z) * along) / length, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length });
      }
      total += length;
    }
    for (const side of [1, -1]) {
      const at = (index: number, across: number) => {
        const { x, z, dx, dz } = steps[index];
        return { x: x + dz * side * across, z: z - dx * side * across };
      };
      const on = steps.map((_, index) => {
        const { x, z } = at(index, halfWidth + DECK_SIDEWALK / 2);
        return pointInPolygons(paved, x, z);
      });
      for (let index = 1; index < on.length; index += 1) {
        if (on[index] === on[index - 1]) continue;
        const first = on[index] ? index : index - 1;
        const way = on[index] ? 1 : -1;
        if ((on[index] ? index : on.length - index) <= TAPER_CLEAR) continue;
        // Only along the outside of the lanes: where a way's own edge runs in over another's it
        // is the other's pavement it came to, whole, and the wedge cut a gap in that.
        const [here, before] = [at(index, halfWidth), at(index - 1, halfWidth)];
        if (!byEdge(here.x, here.z) || !byEdge(before.x, before.z)) continue;
        const outside = at(on[index] ? index - 1 : index, halfWidth + DECK_SIDEWALK / 2);
        if (onPavement(outside.x, outside.z)) continue;
        // A short pavement keeps most of its length whole: tapered over nine metres, the ten
        // of the last ramp at Slussen were a splinter.
        let run = 1;
        while (on[first + run * way]) run += 1;
        const taper = Math.max(2, Math.min(SIDEWALK_TAPER, Math.floor(run / 3)));
        const back: LocalPoint[] = [];
        for (let step = first - 2 * way; step !== first + (taper + 1) * way && step >= 0 && step < on.length; step += way) {
          back.push(at(step, halfWidth + DECK_SIDEWALK + 0.1));
        }
        const from = Math.max(0, Math.min(on.length - 1, first - 2 * way));
        const ring = [...back, at(from, halfWidth - 0.1)];
        if (ring.length < 3) continue;
        out.push(ring.reduce((sum, p, corner) => sum + p.x * ring[(corner + 1) % ring.length].z - ring[(corner + 1) % ring.length].x * p.z, 0) < 0 ? ring.reverse() : ring);
      }
    }
  }
  return out;
}
/**
 * What closes `band`, a deck's sidewalks, onto the next deck's on the outside of a bend at a
 * cut: half of the wedge the two square ends leave open there, the next deck laying the other.
 * Of the sidewalk alone, since under it the asphalt already runs on (JOINT_TONGUE).
 */
function jointWedges(cuts: readonly CutLine[], band: readonly Polygon[]): LocalPoint[][] {
  return cuts.flatMap(({ x, z, dx, dz, half, open }) => {
    if (Math.abs(open) * (half + DECK_SIDEWALK) < ON_CUT) return [];
    const side = Math.sign(open);
    const at = (across: number, on: number) => ({ x: x - dz * across * side + dx * on, z: z + dx * across * side + dz * on });
    const inside = at(half + DECK_SIDEWALK / 2, -0.3);
    if (!pointInPolygons(band, inside.x, inside.z)) return [];
    const beyond = (across: number) => at(across, (across * Math.abs(open)) / 2 + 0.01);
    const ring = [at(half, -0.02), at(half + DECK_SIDEWALK, -0.02), beyond(half + DECK_SIDEWALK), beyond(half)];
    return [side > 0 ? ring.reverse() : ring];
  });
}

type Walkway = { line: readonly LocalPoint[]; halfWidth: number; way: number };

/** Metres either side of a joint between two walkways that walkwayBends lays. */
const BEND = 1.5;

/** A short length of walkway over each joint where one runs on into the next: two strips cut
 * square and met at a bend leave a wedge open on the outside of it. */
function walkwayBends(walkways: readonly Walkway[]): Walkway[] {
  const out: Walkway[] = [];
  walkways.forEach(({ line, halfWidth, way }, index) => {
    for (const atStart of [true, false]) {
      const from = atStart ? line : line.slice().reverse();
      for (let next = index + 1; next < walkways.length; next += 1) {
        const other = walkways[next].line;
        const onto = [other, other.slice().reverse()].find(([start]) => hypot2(start.x - from[0].x, start.z - from[0].z) <= CARRIES_ON);
        if (!onto) continue;
        const [a, b] = [pointAlong(from, BEND), pointAlong(onto, BEND)];
        const straight = ((from[0].x - a.x) * (b.x - from[0].x) + (from[0].z - a.z) * (b.z - from[0].z)) / (BEND * BEND);
        // As the first is drawn, so that its inside is on the same hand.
        if (straight > CARRIES_ON_TURN) out.push({ line: atStart ? [b, from[0], a] : [a, from[0], b], halfWidth: Math.min(halfWidth, walkways[next].halfWidth), way });
      }
    }
  });
  return out;
}

const polygonPaths = (polygons: readonly Polygon[]) => ringsToPaths(polygons.flatMap(({ outer, holes }) => [outer, ...holes]));

/** An edge of a sheet this near the line its way was cut on is the cut, metres. */
const ON_CUT = 0.06;
/** And an edge of its outline, which the joining and the rounding leave a few centimetres
 * out where the way bends into the cut: two centimetres past the reach of it, the sidewalk's
 * end west of Fridhemsplan was no cut, and both decks had a railing across the sidewalk. */
const EDGE_ON_CUT = 0.15;
/** At a cut the next deck carries the road on, and a sheet has no wall there: its concrete
 * was a pale line across the asphalt. The asphalt runs on under the next one instead, this
 * far and this much lower, so no light comes through between the two. Further on the outside
 * of a bend at the joint, by the wedge the two square ends leave open there: 0.8 m of it lay
 * across Gröndal's motorway bridge. */
const JOINT_TONGUE = 0.4;
const JOINT_DROP = 0.03;
/** A deck's side is a slope down to the ground, this many metres out for one down, while it
 * stands no more than FLARE_FULL off it, and by FLARE_NONE it is an upright wall. A ramp that
 * lands beside a road, or leaves it at a slant, was a slab laid on it: a step a hand high
 * across the asphalt, with a shadow under it. The heights themselves are left alone, since
 * levelling a ramp's last decimetres only made the ramp steeper. */
const FLARE = 3;
const FLARE_FULL = 0.45;
const FLARE_NONE = 1.1;
/** How far under the ground the foot of the slope goes: the lift is known at the way's own
 * middle, and the ground falls away from there. */
const FLARE_SINK = 0.12;
/** Metres between two points of a slope's edge: taken from end to end of a long straight
 * one, the slope began and ended in a corner. */
const FLARE_STEP = 1.5;
/** How far outside a deck's edge what it stands beside is asked for, metres. */
const SLOPE_PROBE = 0.8;
/** How far out from the kerb another road is looked for at the end of a sidewalk: as far as the ground's surface
 * closes a gap between two (twice CLOSE_RADIUS). */
const BESIDE_PROBES = [SLOPE_PROBE, CLOSE_RADIUS, 2 * CLOSE_RADIUS - 0.5];
/** How far a slope's normals lean up from its own, so it rounds off the deck instead of
 * folding over a crease into its own shade. */
const FLARE_ROUND = 1.5;

/** How much of a slope the side of a deck `lift` metres off the ground is, 0 for a wall. */
function flareShare(lift: number): number {
  if (!(lift > 0)) return 0;
  const t = Math.min(1, Math.max(0, (FLARE_NONE - lift) / (FLARE_NONE - FLARE_FULL)));
  return t * t * (3 - 2 * t);
}

/** A one-way deck at the same level, driven the other way, whose kerb comes within this of
 * another's is the other half of its road, metres (insidesOf). */
const PARTNER_GAP = 12;
/** Another deck this near a sheet's kerb leaves no room for a sidewalk between the two, metres:
 * less than its width and a railing. It was PARTNER_GAP for any deck until 2026-12-27, and the
 * tram's beside Hammarby's street, nine metres off, took 55 m out of the street's pavement. */
const SIDEWALK_ROOM = DECK_SIDEWALK + 0.6;
/** Metres between the points a way is compared with a possible partner at. */
const PARTNER_STEP = 8;
/** Two decks this near each other are in each other's way up to this far apart in height, metres: a
 * steep street joining Gullmarsplan's roundabout is lower than it before it is out of its
 * lanes, and the roundabout's pavement went on across its mouth. */
const JOIN_LEVEL = 1;
/** Metres between the points a joining partner is followed at. */
const JOIN_STEP = 2;

/**
 * The lanes of those `partners`, over the stretches where they lie at the sheet's height and
 * leave no room for a sidewalk beside its own.
 */
function joiningStrips(
  partners: ReadonlySet<number>, group: readonly number[], ways: readonly DeckWay[], runs: ReadonlyArray<readonly LocalPoint[]>,
  boxes: ReadonlyArray<{ minX: number; maxX: number; minZ: number; maxZ: number }>,
): Array<ClipPaths[number]> {
  const strips: Array<ClipPaths[number]> = [];
  /** Kerb to kerb from a point of a way `width` across to the sheet's nearest way, if that is
   * at `height` there. */
  const reachAt = (x: number, z: number, width: number, height: number) => {
    let reach = Infinity;
    let level = false;
    for (const way of group) {
      const half = (ways[way].road.width + width) / 2;
      const { minX, maxX, minZ, maxZ } = boxes[way];
      const far = half + Math.min(reach, SIDEWALK_ROOM);
      if (x < minX - far || x > maxX + far || z < minZ - far || z > maxZ + far) continue;
      const found = closestAlong(runs[way], x, z);
      if (found.distance - half >= reach) continue;
      reach = found.distance - half;
      level = Math.abs(ways[way].heightAt(found.along, 0) - height) <= JOIN_LEVEL;
    }
    return level ? reach : Infinity;
  };
  for (const other of partners) {
    const { road, heightAt } = ways[other];
    let stretch: LocalPoint[] = [];
    const close = () => {
      if (stretch.length > 1) strips.push(...bufferPolylines([stretch], road.width / 2, 'butt'));
      stretch = [];
    };
    let along = 0;
    const points = runs[other];
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const length = hypot2(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(length / JOIN_STEP));
      for (let step = index ? 1 : 0; step <= steps; step += 1) {
        const t = step / steps;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const reach = reachAt(x, z, road.width, heightAt(along + length * t, 0));
        if (reach > SIDEWALK_ROOM) {
          close();
          continue;
        }
        stretch.push({ x, z });
      }
      along += length;
    }
    close();
  }
  return strips;
}

/** What a sheet's planning made, kept for the next snapshot with the same sheet in it. */
interface KeptSheet {
  positions: Float32Array;
  normals: Float32Array;
  index: ArrayLike<number>;
  slopeFeet: ReadonlyMap<number, number>;
  surface: number[];
  railingLines: RailingLinePoint[][];
  sidewalk: SidewalkPiece | null;
  paved: readonly Polygon[];
  gores: readonly Polygon[];
}

/**
 * Sheets planned so far, by what they were planned from: a streamed snapshot has the same
 * bridges on the same profiles as the last one, and planned again, each was its outline,
 * its partition and its sidewalk over again. Held for the world's lifetime, like the road
 * surface's tiles (roadSurface.ts).
 */
export interface DeckSheetCache {
  sheets: Map<number, KeptSheet>;
}

/** Sheets kept, the oldest dropped first: a few snapshots' worth. */
const CACHE_LIMIT = 256;

export function createDeckSheetCache(): DeckSheetCache {
  return { sheets: new Map() };
}

/** A small hole whose rim is within this of one plane is paved over, metres: past it the two
 * ways round it are on their way apart, and the paving between would be a bank. */
const SCRAP_LEVEL = 0.8;

/**
 * How far a rim is from lying in one plane, metres, from its lowest point under the plane to
 * its highest over it. A plane and not a level: round a hole 14 m long on a ramp at 8% the
 * lanes are as even as a floor and a metre apart in height, and measured by height alone
 * holes stood open, railed, in the road by Gullmarsplan's roundabout.
 */
export function offPlane(rim: readonly LocalPoint[], heightAt: (x: number, z: number) => number): number {
  const heights = rim.map((point) => heightAt(point.x, point.z));
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const cx = mean(rim.map(({ x }) => x));
  const cz = mean(rim.map(({ z }) => z));
  const cy = mean(heights);
  let xx = 0;
  let xz = 0;
  let zz = 0;
  let xy = 0;
  let zy = 0;
  rim.forEach(({ x, z }, index) => {
    const dx = x - cx;
    const dz = z - cz;
    const dy = heights[index] - cy;
    xx += dx * dx;
    xz += dx * dz;
    zz += dz * dz;
    xy += dx * dy;
    zy += dz * dy;
  });
  const det = xx * zz - xz * xz;
  const slopeX = det > 1e-6 ? (xy * zz - zy * xz) / det : 0;
  const slopeZ = det > 1e-6 ? (zy * xx - xy * xz) / det : 0;
  const off = rim.map(({ x, z }, index) => heights[index] - cy - slopeX * (x - cx) - slopeZ * (z - cz));
  return Math.max(...off) - Math.min(...off);
}
/** FNV-1a over whole millimetres, as finely as anything a sheet is built from differs. */
function signatureMixer() {
  let hash = 0x811c9dc5;
  return {
    mix(value: number) {
      hash = Math.imul(hash ^ (Math.round(value * 1000) | 0), 0x01000193);
    },
    whole(value: number) {
      hash = Math.imul(hash ^ value, 0x01000193);
    },
    text(value: string) {
      for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
    },
    value: () => hash >>> 0,
  };
}

/** The slab of a kept sheet as a geometry of its own: the merge into the deck bucket
 * disposes the one it is given, never the arrays under it. */
function keptGeometry(kept: KeptSheet): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(kept.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(kept.normals, 3));
  setSlabAttributes(geometry, kept.positions.length / 3);
  geometry.setIndex(Array.from(kept.index));
  return geometry;
}

/** A surface as an unpainted slab with neither sides nor underside: what fills a gap in a
 * cutting (gores.ts), whose floor is under it. */
export function slabTop({ x, y, z, indices }: SurfaceTriangles): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(x.length * 3);
  for (let index = 0; index < x.length; index += 1) positions.set([x[index], y[index], z[index]], index * 3);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  setSlabAttributes(geometry, x.length);
  geometry.setIndex(Array.from(indices));
  geometry.computeVertexNormals();
  return geometry;
}

/** A surface's faces as the elevation queries take them (attachRoadSurfaces): nine numbers a
 * triangle, and an even number of them. */
export function facesOf({ x, y, z, indices }: SurfaceTriangles): number[] {
  const faces: number[] = [];
  for (const index of indices) faces.push(x[index], y[index], z[index]);
  if ((faces.length / 9) % 2 === 1) faces.push(...faces.slice(-9));
  return faces;
}

/** The road shader's attributes of an unpainted surface on a slab of `vertices`. Its walls
 * and underside are told from its top by their normals, which the shader draws in concrete
 * (DECK_CONCRETE_COLOR), so all of it takes the road's own shade here. */
function setSlabAttributes(geometry: THREE.BufferGeometry, vertices: number): void {
  const roadUVs = new Float32Array(vertices * 3);
  const roadSides = new Float32Array(vertices * 3);
  const paint = new Float32Array(vertices * 3);
  for (let index = 0; index < vertices; index += 1) {
    roadUVs[index * 3 + 2] = 1;
    roadSides[index * 3 + 1] = 1;
    paint[index * 3 + 2] = 1;
  }
  geometry.setAttribute('aRoadUV', new THREE.BufferAttribute(roadUVs, 3));
  geometry.setAttribute('aRoadSide', new THREE.BufferAttribute(roadSides, 3));
  geometry.setAttribute('aRoadPaint', new THREE.BufferAttribute(paint, 3));
}

/**
 * Lays a sheet's slopes in gravel (roadStyle.ts's SLOPE_WEIGHT) wherever their foot is not
 * on a road (`onRoad`): asphalt spilt out over the grass was a flap of road hanging off the
 * ramp. Apart from the planning, since a kept sheet's surroundings can change.
 */
export function paintSlopes({ geometry, slopeFeet }: Pick<DeckSheet, 'geometry' | 'slopeFeet'>, onRoad: (x: number, z: number) => boolean): void {
  const position = geometry.getAttribute('position');
  const paint = geometry.getAttribute('aRoadPaint');
  for (const [at, foot] of slopeFeet) paint.setX(at, onRoad(position.getX(foot), position.getZ(foot)) ? SLOPE_ON_ROAD_WEIGHT : SLOPE_WEIGHT);
}

/** Length of a way's end its grade there is measured over, metres. */
const END_GRADE_REACH = 2;
/** How far past its end a way still has a say in its sheet's height, metres. */
const END_SAY = 4;

/** One end of a way: where, how far along, which way is out of it, and its grade that way. */
interface WayEnd { x: number; z: number; along: number; dx: number; dz: number; grade: number }

function wayEnd({ points, heightAt }: DeckWay, atStart: boolean): WayEnd {
  const length = lengthOf(points);
  const end = points[atStart ? 0 : points.length - 1];
  let inner = end;
  for (let step = 1; step < points.length && inner === end; step += 1) {
    const point = points[atStart ? step : points.length - 1 - step];
    if (hypot2(end.x - point.x, end.z - point.z) > 1e-6) inner = point;
  }
  const run = hypot2(end.x - inner.x, end.z - inner.z) || 1;
  const over = Math.min(END_GRADE_REACH, length);
  const along = atStart ? 0 : length;
  const grade = over > 1e-6 ? (heightAt(along, 0) - heightAt(atStart ? over : length - over, 0)) / over : 0;
  return { x: end.x, z: end.z, along, dx: (end.x - inner.x) / run, dz: (end.z - inner.z) / run, grade };
}

/** `points` with each vertex inside a straight run in plan left out: the same line, the
 * same distances along it. A deck's profile puts samples in along its line (a crossing's
 * span, the curves rounding its bends), and walked one by one they made every plan
 * search here that much longer, the partner search below quadratically so. */
function straightRuns(points: readonly LocalPoint[]): LocalPoint[] {
  if (points.length < 3) return points.slice();
  const kept: LocalPoint[] = [points[0]];
  for (let index = 1; index < points.length - 1; index += 1) {
    const a = kept[kept.length - 1];
    const b = points[index];
    const c = points[index + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const bcx = c.x - b.x;
    const bcz = c.z - b.z;
    const ab = hypot2(abx, abz);
    const bc = hypot2(bcx, bcz);
    if (ab > 1e-9 && bc > 1e-9 && Math.abs(abx * bcz - abz * bcx) < 1e-7 * ab * bc && abx * bcx + abz * bcz > 0) continue;
    kept.push(b);
  }
  kept.push(points[points.length - 1]);
  return kept;
}

/** A deck end this near the ground has landed: the ground's surface takes the road on from
 * it. GRADE_TOLERANCE, which is what decides where the ground's surface draws a road. */
const LANDED = 0.05;

/** Two ways' ends this close are one junction, metres: OSM ways meet on a shared node, and
 * only the clipping of a tile's edge moves one. By more than the 5 cm this was until
 * 2026-12-27: at Liljeholmsbron the ramp's first forty metres lay in the next tile, and went
 * up to the deck as a strip of their own, a mound of asphalt where the two met and the
 * bridge's pavement cut square before it. */
const JOINED_END = 0.5;

/**
 * `decks`, and every way of `roads` that carries one of them on where it leaves the ground:
 * an end of it on an end of a deck's, and off the ground there (`offGroundAt`). A road
 * becomes a deck once it stands ROAD_DECK_LIFT up somewhere, and a ramp is often two ways:
 * the far one, whose top was 1.49 m, was a ribbon running on from the sheet of the near
 * one, a dark slab with walls lying on the carriageway beside it until it reached grade.
 */
export function carriedOnDecks<T extends { points: readonly LocalPoint[] }>(
  roads: readonly T[],
  decks: ReadonlySet<T>,
  offGroundAt: (road: T, end: 'start' | 'end') => boolean,
): Set<T> {
  const out = new Set(decks);
  const ends = (road: T) => [road.points[0], road.points[road.points.length - 1]];
  const open = roads.filter((road) => !out.has(road) && road.points.length >= 2);
  const queue = [...decks];
  while (queue.length > 0) {
    const deck = queue.pop()!;
    if (deck.points.length < 2) continue;
    for (let index = open.length - 1; index >= 0; index -= 1) {
      const road = open[index];
      const [start, end] = ends(road);
      const meets = (point: LocalPoint) => ends(deck).some((at) => hypot2(at.x - point.x, at.z - point.z) <= JOINED_END);
      if (!((meets(start) && offGroundAt(road, 'start')) || (meets(end) && offGroundAt(road, 'end')))) continue;
      out.add(road);
      queue.push(road);
      open.splice(index, 1);
    }
  }
  return out;
}

/**
 * The footways of `footways` whose decks run beside a street's deck at its height, as deck
 * ways to gather into its sheet (`footway` set): within FOOTWAY_BESIDE of its kerb somewhere
 * along them, and within SAME_LEVEL of its height there. `wayFor` makes one's deck way, or
 * null for one that stands on no deck. A footbridge of its own stays the ribbon it was.
 */
export function footwayDeckWays(
  footways: readonly WorldRoad[],
  carriageways: readonly DeckWay[],
  wayFor: (road: WorldRoad) => DeckWay | null,
): DeckWay[] {
  if (footways.length === 0 || carriageways.length === 0) return [];
  const boxes = carriageways.map(({ points, road }) => {
    const grow = road.width / 2 + FOOTWAY_BESIDE;
    const box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (const point of points) {
      box.minX = Math.min(box.minX, point.x - grow); box.maxX = Math.max(box.maxX, point.x + grow);
      box.minZ = Math.min(box.minZ, point.z - grow); box.maxZ = Math.max(box.maxZ, point.z + grow);
    }
    return box;
  });
  const joined: DeckWay[] = [];
  for (const road of footways) {
    if (road.points.length < 2) continue;
    // Its own box first: most footways are nowhere near a street's deck.
    const reach = road.width / 2;
    const near = boxes.map((box, index) => (road.points.some((point) => point.x >= box.minX - reach && point.x <= box.maxX + reach
      && point.z >= box.minZ - reach && point.z <= box.maxZ + reach) ? index : -1)).filter((index) => index >= 0);
    if (near.length === 0) continue;
    const way = wayFor(road);
    if (!way) continue;
    let beside = false;
    let walked = 0;
    for (let index = 0; index < way.points.length - 1 && !beside; index += 1) {
      const a = way.points[index];
      const b = way.points[index + 1];
      const length = hypot2(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(length / LINK_STEP));
      for (let step = 0; step <= steps && !beside; step += 1) {
        const t = step / steps;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        for (const other of near) {
          const street = carriageways[other];
          const found = closestAlong(street.points, x, z);
          if (found.distance > street.road.width / 2 + reach + FOOTWAY_BESIDE) continue;
          if (Math.abs(street.heightAt(found.along, 0) - way.heightAt(walked + length * t, 0)) > SAME_LEVEL) continue;
          beside = true;
          break;
        }
      }
      walked += length;
    }
    if (beside) joined.push({ ...way, footway: true });
  }
  return joined;
}

interface Segment {
  way: number;
  ax: number;
  az: number;
  dx: number;
  dz: number;
  length: number;
  from: number;
  halfWidth: number;
}

/** Where a point lies against a way: how far along it and across it, and how far off it. */
interface Nearest {
  way: number;
  along: number;
  /** Signed, in half-widths: beyond 1 either way is off the way's own strip. */
  across: number;
  /** Metres outside the way's strip; 0 on it. */
  outside: number;
}

/** How far off its strip a way still has a say in a sheet's height, and is looked for: the
 * widest gap between two that the outline's closing fills. */
const REACH = 2 * CLOSE_RADIUS;

/** Hands every way within `within` of (x, z), outside its own strip, to `visit`. */
type NearWays = (
  x: number, z: number, within: number,
  visit: (way: number, along: number, across: number, outside: number) => void,
  only?: ReadonlySet<number>,
) => void;

/** The ways' segments on a grid, to look up by; null where none has any length. */
function indexWays(ways: readonly DeckWay[]): NearWays | null {
  const segments: Segment[] = [];
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  ways.forEach(({ road, points }, way) => {
    let from = 0;
    let last: Segment | null = null;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const length = hypot2(b.x - a.x, b.z - a.z);
      if (length > 1e-6) {
        const dx = (b.x - a.x) / length;
        const dz = (b.z - a.z) / length;
        // One segment for a straight run in plan: a deck's samples are put in along its
        // line (crossing spans, the curves rounding its bends), and filed one by one they
        // were most of what every lookup below walked. The nearest point is the same.
        if (last && Math.abs(last.from + last.length - from) < 1e-6 && Math.abs(dx * last.dz - dz * last.dx) < 1e-7 && dx * last.dx + dz * last.dz > 0) {
          last.length += length;
          from += length;
          maxX = Math.max(maxX, b.x); minX = Math.min(minX, b.x);
          maxZ = Math.max(maxZ, b.z); minZ = Math.min(minZ, b.z);
          continue;
        }
        last = { way, ax: a.x, az: a.z, dx, dz, length, from, halfWidth: road.width / 2 };
        segments.push(last);
        minX = Math.min(minX, a.x, b.x); maxX = Math.max(maxX, a.x, b.x);
        minZ = Math.min(minZ, a.z, b.z); maxZ = Math.max(maxZ, a.z, b.z);
      }
      from += length;
    }
  });
  if (segments.length === 0) return null;
  const pad = 40;
  minX -= pad; minZ -= pad; maxX += pad; maxZ += pad;
  const columns = Math.floor((maxX - minX) / CELL) + 1;
  const rows = Math.floor((maxZ - minZ) / CELL) + 1;
  const cells = new Map<number, number[]>();
  segments.forEach((segment, index) => {
    const bx = segment.ax + segment.dx * segment.length;
    const bz = segment.az + segment.dz * segment.length;
    const grow = segment.halfWidth + REACH;
    const fromColumn = Math.max(0, Math.floor((Math.min(segment.ax, bx) - grow - minX) / CELL));
    const toColumn = Math.min(columns - 1, Math.floor((Math.max(segment.ax, bx) + grow - minX) / CELL));
    const fromRow = Math.max(0, Math.floor((Math.min(segment.az, bz) - grow - minZ) / CELL));
    const toRow = Math.min(rows - 1, Math.floor((Math.max(segment.az, bz) + grow - minZ) / CELL));
    for (let row = fromRow; row <= toRow; row += 1) {
      for (let column = fromColumn; column <= toColumn; column += 1) {
        const key = row * columns + column;
        const cell = cells.get(key);
        if (cell) cell.push(index);
        else cells.set(key, [index]);
      }
    }
  });

  /** Every way within `within` of (x, z) outside its own strip, nearest segment of each. */
  // A hit is handed over as its four numbers, not as a Nearest: this is asked a few times
  // for every vertex of every deck, and the objects were most of what it allocated.
  // `only`, where given, is the ways asked about: a sheet's lookups ask for its own ways
  // only, and a cell at an interchange holds a dozen other decks' segments.
  const near: NearWays = (x, z, within, visit, only) => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return;
    const cell = cells.get(Math.floor((z - minZ) / CELL) * columns + Math.floor((x - minX) / CELL));
    if (!cell) return;
    for (const index of cell) {
      const segment = segments[index];
      if (only && !only.has(segment.way)) continue;
      const px = x - segment.ax;
      const pz = z - segment.az;
      const along = Math.max(0, Math.min(segment.length, px * segment.dx + pz * segment.dz));
      const offX = px - segment.dx * along;
      const offZ = pz - segment.dz * along;
      const maxDist = within + segment.halfWidth + 1e-9;
      if (offX * offX + offZ * offZ > maxDist * maxDist) continue;
      const distance = hypot2(offX, offZ);
      const outside = Math.max(0, distance - segment.halfWidth);
      if (outside > within) continue;
      // Which side of the way: its +offset kerb is to the left of its direction.
      const side = segment.dz * offX - segment.dx * offZ >= 0 ? -1 : 1;
      visit(segment.way, segment.from + along, side * distance / segment.halfWidth, outside);
    }
  };
  return near;
}

/** How steeply a sheet may slope from one of its ways to the next, rise over the distance
 * between their centrelines. Past it they are two decks at two levels, whatever they were
 * further along: a slip road level with a motorway where it leaves it and 8 m under it a
 * hundred metres on was one sheet with it all the way, stretched between the two like a
 * tent, at up to four in one (Gullmarsplan, Gröndal). */
const PART_TILT = 0.12;
/** A stretch shorter than this, either side of a cut, is not worth one, metres. */
const MIN_STRETCH = 15;
/** A way comes back past itself where two places this far apart along it, metres, are within
 * reach of each other: nearer, it is one bend, and there is no cutting it in two there with
 * MIN_STRETCH either side. */
const COIL = 2 * MIN_STRETCH;
/** Metres over which a stretch is eased from the sheet's height at a cut to its own. */
const CUT_EASE = 15;

/** The line a stretch is cut on, square across the way: its middle, the way's direction out
 * over it, and half the way's width. */
interface CutLine {
  x: number;
  z: number;
  dx: number;
  dz: number;
  half: number;
  /** `opens` of the end it is at. */
  open: number;
}

/** The line across the end of a way, seen from the `inner` point next to it. */
function endLine(end: LocalPoint, inner: LocalPoint, half: number, open = 0): CutLine {
  const length = hypot2(end.x - inner.x, end.z - inner.z) || 1;
  return { x: end.x, z: end.z, dx: (end.x - inner.x) / length, dz: (end.z - inner.z) / length, half, open };
}

interface Split {
  ways: DeckWay[];
  /** Pairs of the returned ways that are not to be one sheet, as [lower, higher] index. */
  apart: Array<[number, number]>;
  /** Each cut: the stretch in the sheet, the one that leaves it, and which end of that. */
  cuts: Array<{ joined: number; leaving: number; atStart: boolean }>;
}

function lengthOf(points: readonly LocalPoint[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) length += hypot2(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  return length;
}

/**
 * Which side of each one-way way faces the other carriageway of its road, 1 the left of its
 * points or -1 the right, or 0: nobody walks there, so it has no sidewalk, on any of the ways
 * the bridge goes on as. Asked where the two came near each other instead, a sidewalk began
 * on the inside wherever they drew apart, part way over.
 */
function insidesOf(ways: readonly DeckWay[], near: NearWays): Int8Array {
  const facing = ways.map(() => 0);
  const walked = ways.map(() => 0);
  const parent = ways.map((_, way) => way);
  const bridgeOf = (way: number): number => {
    while (parent[way] !== way) way = parent[way] = parent[parent[way]];
    return way;
  };
  /** A way's points as it is driven. */
  const driven = ways.map(({ points, road, sidewalks }) => (!sidewalks?.length || !road.oneway || points.length < 2 ? null
    : road.oneway === 1 ? points : points.slice().reverse()));
  const turnOf = (points: readonly LocalPoint[], atStart: boolean) => {
    const a = atStart ? points[0] : points[points.length - 2];
    const b = atStart ? points[1] : points[points.length - 1];
    const length = hypot2(b.x - a.x, b.z - a.z) || 1;
    return { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
  };
  const starts = new Map<string, number[]>();
  const cellOf = (point: LocalPoint, dx = 0, dz = 0) => `${Math.floor(point.x / CARRIES_ON) + dx},${Math.floor(point.z / CARRIES_ON) + dz}`;
  driven.forEach((points, way) => {
    if (!points) return;
    const key = cellOf(points[0]);
    const filed = starts.get(key);
    if (filed) filed.push(way);
    else starts.set(key, [way]);
  });
  driven.forEach((points, way) => {
    if (!points) return;
    const end = points[points.length - 1];
    const heading = turnOf(points, false);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        for (const next of starts.get(cellOf(end, dx, dz)) ?? []) {
          const on = driven[next]!;
          const turn = turnOf(on, true);
          if (next !== way && hypot2(on[0].x - end.x, on[0].z - end.z) <= CARRIES_ON && turn.x * heading.x + turn.z * heading.z >= CARRIES_ON_TURN) parent[bridgeOf(way)] = bridgeOf(next);
        }
      }
    }
    const { heightAt, road } = ways[way];
    const half = road.width / 2;
    const total = lengthOf(points);
    let along = 0;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const length = hypot2(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      const dx = (b.x - a.x) / length;
      const dz = (b.z - a.z) / length;
      const steps = Math.max(1, Math.round(length / PARTNER_STEP));
      for (let step = 0; step < steps; step += 1) {
        const here = ((step + 0.5) / steps) * length;
        const height = heightAt(road.oneway === 1 ? along + here : total - along - here, 0);
        const x = a.x + dx * here + dz * (half + PARTNER_GAP / 2);
        const z = a.z + dz * here - dx * (half + PARTNER_GAP / 2);
        let isFacing = false;
        near(x, z, PARTNER_GAP / 2, (other, otherAlong) => {
          if (isFacing || other === way || !ways[other].road.oneway || ways[other].footway) return;
          const from = pointAlong(ways[other].points, Math.max(0, otherAlong - 1));
          const to = pointAlong(ways[other].points, otherAlong + 1);
          if (((to.x - from.x) * dx + (to.z - from.z) * dz) * ways[other].road.oneway! >= 0) return;
          isFacing = Math.abs(ways[other].heightAt(otherAlong, 0) - height) <= SAME_LEVEL;
        });
        if (isFacing) facing[way] += length / steps;
      }
      walked[way] += length;
      along += length;
    }
  });
  const facingBy = new Map<number, [number, number]>();
  driven.forEach((points, way) => {
    if (!points) return;
    const sum = facingBy.get(bridgeOf(way)) ?? [0, 0];
    facingBy.set(bridgeOf(way), [sum[0] + facing[way], sum[1] + walked[way]]);
  });
  const out = new Int8Array(ways.length);
  driven.forEach((points, way) => {
    if (!points) return;
    const [faced, whole] = facingBy.get(bridgeOf(way))!;
    // Driven on the right, the other carriageway is on the left.
    if (faced >= whole * INSIDE_SHARE) out[way] = ways[way].road.oneway!;
  });
  return out;
}

/** The strip of `line` on one side of it, from its middle to `reach` out: 1 its left. */
function sideStrip(line: readonly LocalPoint[], side: number, reach: number): ClipPaths {
  const middle = line.map((point, index) => {
    const a = line[Math.max(0, index - 1)];
    const b = line[Math.min(line.length - 1, index + 1)];
    const length = hypot2(b.x - a.x, b.z - a.z) || 1;
    return { x: point.x + ((b.z - a.z) / length) * side * (reach / 2), z: point.z - ((b.x - a.x) / length) * side * (reach / 2) };
  });
  return bufferPolylines([middle], reach / 2, 'butt');
}

/** The point of a line `along` it. */
function pointAlong(points: readonly LocalPoint[], along: number): LocalPoint {
  let left = along;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const length = hypot2(b.x - a.x, b.z - a.z);
    if (left <= length && length > 0) return { x: a.x + ((b.x - a.x) * left) / length, z: a.z + ((b.z - a.z) * left) / length };
    left -= length;
  }
  return points[points.length - 1];
}

/** Two ways where they come nearest: how far from kerb to kerb, the point on the one, its
 * height and half width there, and how far along the other it is nearest to. */
interface Gap {
  width: number;
  x: number;
  z: number;
  height: number;
  half: number;
  along: number;
}

/** The part of a line from `from` to `to` along it, or null where none of it is there. */
function lineBetween(line: readonly LocalPoint[], from: number, to: number): LocalPoint[] | null {
  const length = lengthOf(line);
  const start = Math.max(0, from);
  const end = Math.min(length, to);
  if (end - start < SHORTEST_PART) return null;
  const part: LocalPoint[] = [pointAlong(line, start)];
  let walked = 0;
  for (let index = 1; index < line.length; index += 1) {
    walked += hypot2(line[index].x - line[index - 1].x, line[index].z - line[index - 1].z);
    if (walked > start + 1e-6 && walked < end - 1e-6) part.push(line[index]);
  }
  part.push(pointAlong(line, end));
  return part;
}
/** A sidewalk shorter than this on a stretch of a way is none, metres. */
const SHORTEST_PART = 0.5;

/**
 * The part of `way` from `from` to `to` along it, as a deck way of its own, its sidewalks cut
 * to it as well. Left whole, each part's sheet had the pavement of the whole way: at
 * Skanstullsbron 80 m of it lay where that sheet has no road to take a height from, and hung
 * from the deck to the bottom of the world in a curtain of spikes.
 */
function stretchOf(way: DeckWay, from: number, to: number, cutStart: boolean, cutEnd: boolean): DeckWay {
  const points: LocalPoint[] = [];
  /** Each kept point's index in the way's own, fractional for one put in at a cut. */
  const at: number[] = [];
  let walked = 0;
  for (let index = 0; index < way.points.length; index += 1) {
    const point = way.points[index];
    const next = way.points[index + 1];
    if (walked >= from - 1e-6 && walked <= to + 1e-6) { points.push(point); at.push(index); }
    if (!next) break;
    const length = hypot2(next.x - point.x, next.z - point.z);
    for (const cut of [from, to]) {
      if (cut <= walked + 1e-6 || cut >= walked + length - 1e-6) continue;
      const t = (cut - walked) / length;
      points.push({ x: point.x + (next.x - point.x) * t, z: point.z + (next.z - point.z) * t });
      at.push(index + t);
    }
    walked += length;
  }
  const spans = way.spans?.flatMap(([first, last]): Array<readonly [number, number]> => {
    const start = at.findIndex((index) => index >= first - 1e-9);
    let end = at.length - 1;
    while (end >= 0 && at[end] > last + 1e-9) end -= 1;
    return start >= 0 && end > start ? [[start, end]] : [];
  });
  return {
    ...way,
    points,
    heightAt: (along, across) => way.heightAt(from + along, across),
    liftAt: (along) => way.liftAt(from + along),
    thicknessAt: (along) => way.thicknessAt(from + along),
    spans,
    sidewalks: way.sidewalks?.flatMap((line) => {
      const begins = closestAlong(way.points, line[0].x, line[0].z).along;
      const part = lineBetween(line, from - begins, to - begins);
      return part ? [part] : [];
    }),
    stretch: { from, to, cutStart, cutEnd },
  };
}

/**
 * The ways with each one cut where it parts from a deck it is level with elsewhere: where
 * the two, still beside each other, come to stand further apart in height than a sheet
 * between them should slope (PART_TILT). Of the two, the footway is cut, or the narrower:
 * the slip road, not the motorway.
 *
 * And a way that comes round beside itself at another height is cut between the two: a garage
 * ramp at Sickla that coils under its own start was one deck, its height the mean of the two,
 * and stood as a wall 2 m high across its own lane.
 */
function* splitDivergingJob(ways: readonly DeckWay[]): Generator<void, Split, void> {
  const near = indexWays(ways);
  const whole: Split = { ways: ways.slice(), apart: [], cuts: [] };
  if (!near) return whole;
  yield;
  const lengths = ways.map(({ points }) => lengthOf(points));
  const LEVEL = 1;
  const PARTED = 2;
  /** Not level, and not so far apart that a sheet between them is a bank. */
  const BETWEEN = 3;
  /** For each way, for each way beside it, how the two stand at each step along the first. */
  const beside: Array<{ steps: number[]; states: Map<number, Uint8Array>; gaps: Map<number, Gap> }> = [];
  /** Per way that comes round beside itself at another height: from where to where along it
   * each time, as many as there are steps there. */
  const coils = new Map<number, Array<{ from: number; to: number }>>();
  /** Ways that overlap at different heights somewhere: never one sheet (planDeckSheetsJob),
   * so nothing is stretched between them to be cut. */
  const over = new Set<number>();
  const key = (a: number, b: number) => (a < b ? a * ways.length + b : b * ways.length + a);
  for (let way = 0; way < ways.length; way += 1) {
    const half = ways[way].road.width / 2;
    const points = straightRuns(ways[way].points);
    const steps: number[] = [];
    const places: LocalPoint[] = [];
    let walked = 0;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const length = hypot2(b.x - a.x, b.z - a.z);
      const count = Math.max(1, Math.ceil(length / LINK_STEP));
      for (let step = index === 0 ? 0 : 1; step <= count; step += 1) {
        const t = step / count;
        steps.push(walked + length * t);
        places.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
      }
      walked += length;
    }
    const states = new Map<number, Uint8Array>();
    /** Each way beside it where the gap between them, kerb to kerb, is least. */
    const gaps = new Map<number, Gap>();
    const nearest = new Map<number, { along: number; across: number; outside: number }>();
    for (let step = 0; step < steps.length; step += 1) {
      const { x, z } = places[step];
      const height = ways[way].heightAt(steps[step], 0);
      nearest.clear();
      near(x, z, half + REACH, (other, along, across, outside) => {
        if (other === way) {
          if (steps[step] - along < COIL) return;
          const apartBy = Math.max(1, Math.abs(across) * half);
          if (Math.abs(ways[way].heightAt(along, Math.max(-1, Math.min(1, across))) - height) / apartBy <= PART_TILT) return;
          const found = coils.get(way);
          if (found) found.push({ from: along, to: steps[step] });
          else coils.set(way, [{ from: along, to: steps[step] }]);
          return;
        }
        const known = nearest.get(other);
        if (!known || Math.abs(across) < Math.abs(known.across)) nearest.set(other, { along, across, outside });
      });
      for (const [other, { along, across, outside }] of nearest) {
        const gap = Math.abs(ways[other].heightAt(along, Math.max(-1, Math.min(1, across))) - height);
        let state = states.get(other);
        if (!state) states.set(other, state = new Uint8Array(steps.length));
        const least = gaps.get(other);
        if (!least || outside - half < least.width) gaps.set(other, { width: outside - half, x, z, height, half, along });
        const apartBy = Math.max(1, (Math.abs(across) * ways[other].road.width) / 2);
        state[step] = gap <= SAME_LEVEL ? LEVEL : gap / apartBy > PART_TILT ? PARTED : BETWEEN;
        if (gap > PASSES_OVER && outside < half && !meetNear(ways[way], ways[other], x, z)) over.add(key(way, other));
      }
    }
    beside.push({ steps, states, gaps });
    if (way % 2 === 1) yield;
  }

  /** Whether two ways, where they come nearest, have a gap between them that is left open.
   * One that other decks lie in is not, where the two are level all the while. */
  const isOpenBetween = (way: number, other: number): boolean => {
    const ours = beside[way].gaps.get(other);
    const theirs = beside[other].gaps.get(way);
    const [gap, to] = !theirs || (ours && ours.width <= theirs.width) ? [ours, other] : [theirs, way];
    if (!gap || gap.width <= OPEN_GAP) return false;
    const isLevel = (state: Uint8Array | undefined) => !state || state.every((step) => step === 0 || step === LEVEL);
    if (!isLevel(beside[way].states.get(other)) || !isLevel(beside[other].states.get(way))) return true;
    const across = pointAlong(ways[to].points, gap.along);
    const length = hypot2(across.x - gap.x, across.z - gap.z) || 1;
    let open = 0;
    for (let probe = 0.5; probe < GAP_PROBES; probe += 1) {
      const reach = (gap.half + (gap.width * probe) / GAP_PROBES) / length;
      let isPaved = false;
      near(gap.x + (across.x - gap.x) * reach, gap.z + (across.z - gap.z) * reach, 0, (third, along, side) => {
        if (third !== way && third !== other && Math.abs(ways[third].heightAt(along, side) - gap.height) <= SAME_LEVEL) isPaved = true;
      });
      if (!isPaved) open += 1;
    }
    return open > GAP_PROBES / 2;
  };

  /** Per way: where it is cut, and the stretches between that have parted from which way. */
  const cutsOf = new Map<number, number[]>();
  const partings: Array<{ way: number; other: number; from: number; to: number }> = [];
  const never: Array<[number, number]> = [];
  const lesser = (a: number, b: number) => {
    if (!!ways[a].footway !== !!ways[b].footway) return ways[a].footway ? a : b;
    if (ways[a].road.width !== ways[b].road.width) return ways[a].road.width < ways[b].road.width ? a : b;
    if (Math.abs(lengths[a] - lengths[b]) > 1e-6) return lengths[a] < lengths[b] ? a : b;
    return ways[a].road.id < ways[b].road.id ? a : b;
  };
  for (let way = 0; way < ways.length; way += 1) {
    const { steps, states } = beside[way];
    for (const [other, state] of states) {
      if (over.has(key(way, other)) && !state.includes(LEVEL) && !beside[other].states.get(way)?.includes(LEVEL)) continue;
      if (!ways[way].footway && !ways[other].footway && isOpenBetween(way, other)) {
        never.push([way, other]);
        continue;
      }
      if (!state.includes(LEVEL)) {
        // Beside each other and level nowhere, seen from either: chained into one sheet by
        // the ways that join each to the next, Gullmarsplan's two carriageways, 7.7 m apart
        // in height, were stretched one up to the other.
        if (!beside[other].states.get(way)?.includes(LEVEL)) never.push([way, other]);
        continue;
      }
      if (lesser(way, other) !== way) continue;
      for (let step = 0; step < state.length; step += 1) {
        if (state[step] !== PARTED) continue;
        // From where the two were last level to where they next are. Cut only where they had
        // parted, the sheet was already a metre out of true across the cut, and the road
        // had a step in it on that side.
        let first = step;
        while (first >= 0 && state[first] !== LEVEL) first -= 1;
        let last = step;
        while (last < state.length && state[last] !== LEVEL) last += 1;
        let from = first >= 0 ? steps[first] : 0;
        let to = last < state.length ? steps[last] : lengths[way];
        if (from < MIN_STRETCH) from = 0;
        if (to > lengths[way] - MIN_STRETCH) to = lengths[way];
        if (to - from >= MIN_STRETCH) {
          const cuts = cutsOf.get(way) ?? [];
          cutsOf.set(way, cuts);
          if (from > 0) cuts.push(from);
          if (to < lengths[way]) cuts.push(to);
          partings.push({ way, other, from, to });
        } else {
          // Too short a parting to cut round, and too far apart to stretch a deck across.
          never.push([way, other]);
        }
        step = last;
      }
    }
  }
  if (!partings.length && !never.length && !coils.size) return whole;
  yield;
  // As few cuts as part every such pair, each in the middle of what the pairs it parts share:
  // half way round a coil, where the road is furthest from itself.
  for (const [way, pairs] of coils) {
    const cuts = cutsOf.get(way) ?? [];
    cutsOf.set(way, cuts);
    pairs.sort((a, b) => a.to - b.to);
    let from = -Infinity;
    let to = -Infinity;
    for (const pair of pairs) {
      if (pair.from < to) { from = Math.max(from, pair.from); continue; }
      if (to > -Infinity) cuts.push((from + to) / 2);
      ({ from, to } = pair);
    }
    cuts.push((from + to) / 2);
  }

  const out: Split = { ways: [], apart: [], cuts: [] };
  /** Each way's stretches in the output, in order along it. */
  const stretches: Array<Array<{ index: number; from: number; to: number }>> = [];
  for (let way = 0; way < ways.length; way += 1) {
    const bounds = [0];
    for (const cut of (cutsOf.get(way) ?? []).sort((a, b) => a - b)) if (cut - bounds[bounds.length - 1] >= MIN_STRETCH) bounds.push(cut);
    bounds.push(lengths[way]);
    stretches.push(bounds.slice(1).map((to, at) => {
      const from = bounds[at];
      out.ways.push(bounds.length === 2 ? ways[way] : stretchOf(ways[way], from, to, at > 0, at < bounds.length - 2));
      return { index: out.ways.length - 1, from, to };
    }));
  }
  for (const way of coils.keys()) {
    const own = stretches[way];
    own.forEach((one, at) => own.slice(at + 1).forEach((next) => out.apart.push([one.index, next.index])));
  }
  const parted = new Set<number>();
  for (const { way, other, from, to } of partings) {
    for (const stretch of stretches[way]) {
      const middle = (stretch.from + stretch.to) / 2;
      if (middle < from || middle > to) continue;
      parted.add(stretch.index);
      for (const theirs of stretches[other]) out.apart.push([Math.min(stretch.index, theirs.index), Math.max(stretch.index, theirs.index)]);
    }
  }
  for (const [a, b] of never) {
    for (const one of stretches[a]) for (const other of stretches[b]) out.apart.push([Math.min(one.index, other.index), Math.max(one.index, other.index)]);
  }
  for (const list of stretches) {
    for (let at = 1; at < list.length; at += 1) {
      const before = list[at - 1].index;
      const after = list[at].index;
      // The two sides of a cut, or the one would bring the other back into the sheet.
      out.apart.push([before, after]);
      if (parted.has(after) && !parted.has(before)) out.cuts.push({ joined: before, leaving: after, atStart: true });
      else if (parted.has(before) && !parted.has(after)) out.cuts.push({ joined: after, leaving: before, atStart: false });
    }
  }
  return out;
}

/** Whether (x, z) is near where two ways meet at a node: an end of one on the other.
 * They are at one height there, and each carries on from the other at its own grade: a
 * deck and the ramp it lands on, compared beyond the deck's end, stood apart by the ramp's
 * grade times the distance, 0.33 m eight metres up Västerbron's, and the bridge's two
 * carriageways, each kept from the other's ramp, were two decks with a slit between them.
 * Only near the node: a slip road that leaves a deck there can pass under it further on. */
const JOINED = 0.75;
const NEAR_NODE = 25;
/** Cosine of the most a road turns from one way into the next and is still one line. */
const STRAIGHT_ON = Math.cos((15 * Math.PI) / 180);
function meetNear(a: DeckWay, b: DeckWay, x: number, z: number): boolean {
  for (const [one, other] of [[a, b], [b, a]]) {
    const ends = one.points;
    for (const end of [ends[0], ends[ends.length - 1]]) {
      if (hypot2(end.x - x, end.z - z) > NEAR_NODE) continue;
      for (const point of other.points) if (Math.abs(point.x - end.x) <= JOINED && Math.abs(point.z - end.z) <= JOINED) return true;
    }
  }
  return false;
}


/**
 * The strips of `group`, each wider by the closing's radius on both sides; `whole` when they are
 * one buffering's and lie over each other nowhere.
 *
 * Square across an end where the deck has come down to the ground and the ground's surface
 * carries the road on (LANDED): rounded past it, the sheet lay a few centimetres over the
 * ground's carriageway for half the road's width beyond, a lip across the road. Every other end
 * is rounded as the ground's are, which is what closes it onto the next way's.
 */
function* deckStripsJob(group: readonly DeckWay[]): Generator<void, { strips: Array<ClipPaths[number]>; whole: boolean }, void> {
  const byWidth = new Map<number, Array<readonly LocalPoint[]>>();
  /** Lines with an end that lands, each strip of its own, cut square there. */
  const landing: Array<{ line: readonly LocalPoint[]; width: number; start: boolean; end: boolean }> = [];
  for (const { points, spans, liftAt, stretch, road } of group) {
    const width = Math.round((road.width / 2 + CLOSE_RADIUS) * 100) / 100;
    const along = [0];
    for (let index = 1; index < points.length; index += 1) {
      along.push(along[index - 1] + hypot2(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
    }
    for (const [from, to] of spans ?? [[0, points.length - 1]]) {
      if (to <= from) continue;
      const line = points.slice(from, to + 1);
      // And at a cut, where the way's next stretch takes over on the line.
      const start = liftAt(along[from]) <= LANDED || (from === 0 && !!stretch?.cutStart);
      const end = liftAt(along[to]) <= LANDED || (to === points.length - 1 && !!stretch?.cutEnd);
      if (start || end) {
        landing.push({ line, width, start, end });
        continue;
      }
      const lines = byWidth.get(width);
      if (lines) lines.push(line);
      else byWidth.set(width, [line]);
    }
  }
  // A slice for each step: an interchange's sheet took one of 30-40ms in one.
  const strips: Array<ClipPaths[number]> = [];
  for (const [width, lines] of byWidth) {
    strips.push(...bufferPolylines(lines, width));
    yield;
  }
  for (const { line, width, start, end } of landing) {
    // Rounded like any other, then cut square to the road the closing's radius past the
    // landing, which the closing's offset back takes off again: the end falls on the
    // landing itself.
    const beyond: LocalPoint[][] = [];
    const cutAt = (end: LocalPoint, inner: LocalPoint) => {
      const length = hypot2(end.x - inner.x, end.z - inner.z);
      if (!(length > 1e-6)) return;
      const dx = (end.x - inner.x) / length;
      const dz = (end.z - inner.z) / length;
      const at = { x: end.x + dx * CLOSE_RADIUS, z: end.z + dz * CLOSE_RADIUS };
      const reach = width + 1;
      beyond.push([
        { x: at.x - dz * reach, z: at.z + dx * reach },
        { x: at.x - dz * reach + dx * reach, z: at.z + dx * reach + dz * reach },
        { x: at.x + dz * reach + dx * reach, z: at.z - dx * reach + dz * reach },
        { x: at.x + dz * reach, z: at.z - dx * reach },
      ]);
    };
    if (start) cutAt(line[0], line[1]);
    if (end) cutAt(line[line.length - 1], line[line.length - 2]);
    const strip = bufferPolylines([line], width);
    strips.push(...(beyond.length ? differencePaths(strip, ringsToPaths(beyond)) : strip));
  }
  return { strips, whole: byWidth.size === 1 && landing.length === 0 };
}

/**
 * The sheets `ways` make, each with its geometry. A way no other joins is a sheet of its
 * own: its slab is the same slab, cut from the same outline.
 *
 * `roadAt` says where the ground has a carriageway: a sidewalk that ends beside one has
 * nothing to carry on into, and is rounded off.
 * `streets` are the ground's own ways, which two of a deck's part from (goresJob).
 * `pavedAt` says where the ground has a pavement: a sidewalk that begins beside one is walked
 * onto from it, with no railing across.
 * `slopeAt` says where a low deck's side may slope down to the ground (FLARE); anywhere, when
 * absent. Not among buildings: a street's pavement comes up to the deck there, and the slope
 * lay over it as a strip of gravel.
 */
export function* planDeckSheetsJob(
  given: readonly DeckWay[],
  options: { footways?: readonly DeckFootway[]; cache?: DeckSheetCache; slopeAt?: (x: number, z: number) => boolean; roadAt?: (x: number, z: number) => boolean; pavedAt?: (x: number, z: number) => boolean; streets?: readonly SurfaceWay[] } = {},
): Generator<void, DeckSheet[], void> {
  const { cache, slopeAt, roadAt, pavedAt } = options;
  const streets = options.streets ?? [];
  if (given.length === 0) return [];
  const { ways, apart: parted, cuts: partings } = yield* splitDivergingJob(given);
  const near = indexWays(ways);
  if (!near) return [];
  const reach = REACH;
  yield;
  const wayBoxes = ways.map(({ points }) => {
    const box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (const point of points) {
      box.minX = Math.min(box.minX, point.x); box.maxX = Math.max(box.maxX, point.x);
      box.minZ = Math.min(box.minZ, point.z); box.maxZ = Math.max(box.maxZ, point.z);
    }
    return box;
  });
  // Which ways are one deck: joined wherever they come within reach at one height, kept
  // apart for good where one passes over the other.
  /** Pairs to join, by how many steps along them they are level at. */
  const links = new Map<number, { a: number; b: number; steps: number }>();
  const apart = new Set<number>();
  const pairKey = (a: number, b: number) => (a < b ? a * ways.length + b : b * ways.length + a);
  for (const [a, b] of parted) apart.add(pairKey(a, b));
  const runs = ways.map(({ points }) => straightRuns(points));
  for (let way = 0; way < ways.length; way += 1) {
    const { road } = ways[way];
    const points = runs[way];
    const half = road.width / 2;
    let walked = 0;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const length = hypot2(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(length / LINK_STEP));
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        const along = walked + length * t;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const height = ways[way].heightAt(along, 0);
        near(x, z, half + reach, (foundWay, foundAlong, foundAcross, outside) => {
          if (foundWay === way) return;
          const key = pairKey(way, foundWay);
          const other = ways[foundWay].heightAt(foundAlong, Math.max(-1, Math.min(1, foundAcross)));
          if (Math.abs(other - height) <= SAME_LEVEL) {
            const link = links.get(key);
            if (link) link.steps += 1;
            else links.set(key, { a: way, b: foundWay, steps: 1 });
          } else if (Math.abs(other - height) > PASSES_OVER && outside < half && !apart.has(key) && !meetNear(ways[way], ways[foundWay], x, z)) {
            // One over the other, in plan.
            apart.add(key);
          }
        });
      }
      walked += length;
    }
    // Every other way: an interchange's ramps sample a dozen decks each, and eight of
    // them were a 20ms slice.
    if (way % 2 === 1) yield;
  }
  const sheetOf = ways.map((_, way) => way);
  const members = ways.map((_, way) => [way]);
  // The ways that run longest beside each other first, and the ones that only meet end to
  // end last: where one join shuts out another, the seam is better across the road.
  for (const { a, b } of [...links.values()].sort((one, other) => other.steps - one.steps)) {
    const into = sheetOf[a];
    const from = sheetOf[b];
    if (into === from) continue;
    // Not into one sheet with a way it crosses at another height.
    if (members[into].some((p) => members[from].some((q) => apart.has(pairKey(p, q))))) continue;
    for (const way of members[from]) { sheetOf[way] = into; members[into].push(way); }
    members[from] = [];
  }
  yield;

  /** The height of the nearest way of a sheet, for a point none of them reaches. Not 0: one
   * vertex of a deck laid out there is a spike from the bridge to the bottom of the world. */
  const farHeight = (inSheet: ReadonlySet<number>, x: number, z: number): number => {
    let best = { distance: Infinity, height: 0 };
    for (const way of inSheet) {
      const { along, distance } = closestAlong(ways[way].points, x, z);
      if (distance < best.distance) best = { distance, height: ways[way].heightAt(along, 0) };
    }
    return best.height;
  };
  /** A sheet's height at a point: its ways', weighted by how near each one's centreline is. */
  const sheetHeights = (inSheet: ReadonlySet<number>) => {
    // Per way of the sheet, the nearest of its segments to the point being asked about, in
    // the order the ways were first found: the order their heights are summed in.
    const nearestWays: number[] = [];
    const nearestAlong: number[] = [];
    const nearestAcross: number[] = [];
    // Counted, not emptied: an array emptied gives its store back, and three new ones for
    // every height asked for were most of what a height threw away.
    let found = 0;
    const keepNearest = (way: number, along: number, across: number) => {
      if (!inSheet.has(way)) return;
      let at = 0;
      while (at < found && nearestWays[at] !== way) at += 1;
      if (at === found) {
        nearestWays[at] = way;
        nearestAlong[at] = along;
        nearestAcross[at] = across;
        found += 1;
      } else if (Math.abs(across) < Math.abs(nearestAcross[at])) {
        nearestAlong[at] = along;
        nearestAcross[at] = across;
      }
    };
    // Past its end a way goes on at the grade it ends at, and has less of a say the further
    // on. Held level there with all of its say, it lifted the first metres of the way it
    // carries on into towards its own end's height: a falling ramp stood up to a tenth over
    // its profile behind the joint, over the paint on it.
    const ends = new Map<number, [WayEnd, WayEnd]>();
    for (const way of inSheet) ends.set(way, [wayEnd(ways[way], true), wayEnd(ways[way], false)]);
    return (x: number, z: number): number => {
      found = 0;
      near(x, z, reach + 1, keepNearest, inSheet);
      let total = 0;
      let weights = 0;
      for (let at = 0; at < found; at += 1) {
        const way = ways[nearestWays[at]];
        const half = way.road.width / 2;
        const across = nearestAcross[at];
        // Full at the way's centreline, nothing a reach beyond its kerb.
        let weight = Math.max(1e-4, 1 - Math.min(1, (Math.abs(across) * half) / (half + reach))) ** 2;
        const along = nearestAlong[at];
        let height = way.heightAt(along, Math.max(-1, Math.min(1, across)));
        const [start, finish] = ends.get(nearestWays[at])!;
        const end = along <= 1e-6 ? start : along >= finish.along - 1e-6 ? finish : null;
        const past = end ? (x - end.x) * end.dx + (z - end.z) * end.dz : 0;
        if (end && past > 0) {
          height += end.grade * past;
          weight = Math.max(1e-8, weight * (1 - Math.min(1, past / END_SAY)));
        }
        total += weight * height;
        weights += weight;
      }
      return weights > 0 ? total / weights : farHeight(inSheet, x, z);
    };
  };
  // A way that runs end to end into one of another sheet ends square on it, as at a cut:
  // rounded past its end, it lay over the first metres of the other at its own height.
  const joints = partings.slice();
  /** How fast the outside of a way's bend onto the next opens at its start and its end:
   * metres per metre off the centreline, positive on one side of it and negative on the
   * other (JOINT_TONGUE). */
  const opens = new Map<number, [number, number]>();
  for (let way = 0; way < ways.length; way += 1) {
    const { points, stretch } = ways[way];
    const last = points.length - 1;
    const length = lengthOf(points);
    const ends = [0, last].map((at) => {
      const own = ways[way].heightAt(at === 0 ? 0 : length, 0);
      let met = false;
      let onto = -1;
      near(points[at].x, points[at].z, ways[way].road.width / 2, (other, along) => {
        if (met || other === way || sheetOf[other] === sheetOf[way]) return;
        const theirs = ways[other].points;
        const end = [theirs[0], theirs[theirs.length - 1]].findIndex((point) => hypot2(point.x - points[at].x, point.z - points[at].z) <= JOINED);
        if (end < 0 || Math.abs(ways[other].heightAt(along, 0) - own) > SAME_LEVEL) return;
        // Straight on, not a corner: square there, the outside of the bend would be open.
        const inner = points[at === 0 ? 1 : last - 1];
        const beyond = theirs[end === 0 ? 1 : theirs.length - 2];
        const ax = points[at].x - inner.x, az = points[at].z - inner.z;
        const bx = beyond.x - theirs[end === 0 ? 0 : theirs.length - 1].x, bz = beyond.z - theirs[end === 0 ? 0 : theirs.length - 1].z;
        const on = ax * bx + az * bz;
        met = on > STRAIGHT_ON * hypot2(ax, az) * hypot2(bx, bz);
        if (met) {
          const open = opens.get(way) ?? [0, 0];
          open[at === 0 ? 0 : 1] = (az * bx - ax * bz) / on;
          opens.set(way, open);
        }
        onto = other;
      });
      // The smaller sheet's way gives, or the later's: the other's end meets this one too.
      const size = members[sheetOf[way]].length - (met ? members[sheetOf[onto]].length : 0);
      if (met && (size < 0 || (size === 0 && way > onto))) joints.push({ joined: onto, leaving: way, atStart: at === 0 });
      return met;
    });
    if (!ends[0] && !ends[1]) continue;
    ways[way] = {
      ...ways[way],
      stretch: { from: 0, to: Infinity, ...stretch, cutStart: ends[0] || !!stretch?.cutStart, cutEnd: ends[1] || !!stretch?.cutEnd },
    };
  }
  yield;
  // A way that carries on out of a sheet starts at the height the sheet has there, which its
  // other ways have a say in, and is at its own CUT_EASE on: a step across the road else.
  // Every joint's gap first, off the heights as they were given, and then the easing.
  const eases = joints.flatMap(({ joined, leaving, atStart }) => {
    const { points, road } = ways[leaving];
    const end = atStart ? points[0] : points[points.length - 1];
    const inner = atStart ? points[1] : points[points.length - 2];
    const run = hypot2(end.x - inner.x, end.z - inner.z);
    if (!(run > 1e-6)) return [];
    // Its +offset kerb is at (-dz, dx) off its direction, as `near` has it.
    const dx = ((atStart ? inner.x - end.x : end.x - inner.x) / run) * (road.width / 2);
    const dz = ((atStart ? inner.z - end.z : end.z - inner.z) / run) * (road.width / 2);
    const theirs = sheetHeights(new Set(members[sheetOf[joined]]));
    const ours = sheetHeights(new Set(members[sheetOf[leaving]]));
    const [left, middle, right] = [1, 0, -1].map((across) => {
      const x = end.x - dz * across;
      const z = end.z + dx * across;
      return theirs(x, z) - ours(x, z);
    });
    return [{ leaving, atStart, left, middle, right, length: lengthOf(points) }];
  });
  for (const { leaving, atStart, left, middle, right, length } of eases) {
    const { heightAt: own } = ways[leaving];
    const endAt = atStart ? 0 : length;
    ways[leaving] = {
      ...ways[leaving],
      heightAt: (along, across) => {
        const fade = 1 - Math.abs(along - endAt) / Math.min(CUT_EASE, length);
        const height = own(along, across);
        return fade > 0 ? height + fade * (middle + Math.abs(across) * ((across > 0 ? left : right) - middle)) : height;
      },
    };
  }
  yield;

  // What the sheets leave open between them, from the ways that are level with one of another
  // sheet somewhere: a group of those that hang together at a time.
  const gapGroup = new Map<number, number>();
  const groupOf = (way: number): number => {
    let at = gapGroup.get(way) ?? way;
    while ((gapGroup.get(at) ?? at) !== at) at = gapGroup.get(at)!;
    return at;
  };
  for (const { a, b } of links.values()) {
    if (sheetOf[a] === sheetOf[b]) continue;
    const from = groupOf(a);
    const into = groupOf(b);
    for (const [way, at] of [[a, into], [b, into], [from, into]]) gapGroup.set(way, at);
  }
  const strips = new Map<number, GapStrip[]>();
  for (const way of gapGroup.keys()) {
    const { points, spans, road, heightAt } = ways[way];
    if (ways[way].footway) continue;
    const along = [0];
    for (let index = 1; index < points.length; index += 1) along.push(along[index - 1] + hypot2(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
    const at = groupOf(way);
    const known = strips.get(at) ?? [];
    for (const [first, last] of spans ?? [[0, points.length - 1]]) {
      known.push({ sheet: sheetOf[way], line: points.slice(first, last + 1), halfWidth: road.width / 2, heightAt: (far, across) => heightAt(along[first] + far, across) });
    }
    strips.set(at, known);
  }
  const gapsOf = new Map<number, DeckGap[]>();
  for (const [at, near] of strips) {
    const grown = new Map<number, Array<ClipPaths[number]>>();
    for (const sheet of new Set(near.map((strip) => strip.sheet))) {
      const of = [...gapGroup.keys()].filter((way) => sheetOf[way] === sheet && groupOf(way) === at && !ways[way].footway);
      grown.set(sheet, (yield* deckStripsJob(of.map((way) => ways[way]))).strips);
    }
    for (const gap of yield* deckGapsJob(near, grown, (rim, heightAt) => offPlane(rim, heightAt) <= SCRAP_LEVEL)) {
      for (const sheet of gap.sheets) gapsOf.set(sheet, [...(gapsOf.get(sheet) ?? []), gap]);
    }
  }
  yield;

  const insides = insidesOf(ways, near);
  yield;
  const lengths = ways.map(({ points }) => lengthOf(points));
  /** Each way as it stands, as one number: what a sheet beside it was planned against. */
  const standing = cache ? ways.map(({ points, road, heightAt }) => {
    const mixer = signatureMixer();
    mixer.mix(road.width);
    let along = 0;
    points.forEach((point, index) => {
      if (index > 0) along += hypot2(point.x - points[index - 1].x, point.z - points[index - 1].z);
      mixer.mix(point.x);
      mixer.mix(point.z);
      mixer.mix(heightAt(along, 0));
    });
    return mixer.value();
  }) : [];
  yield;

  // The bridge each sheet is part of, by the joints, and the way it is known by: a
  // carriageway before a footway, the widest, and of those the first by id.
  const bridgeOf = members.map((_, sheet) => sheet);
  const bridge = (sheet: number): number => {
    while (bridgeOf[sheet] !== sheet) sheet = bridgeOf[sheet] = bridgeOf[bridgeOf[sheet]];
    return sheet;
  };
  for (const { joined, leaving } of joints) bridgeOf[bridge(sheetOf[joined])] = bridge(sheetOf[leaving]);
  const leads = new Map<number, DeckWay>();
  ways.forEach((way, index) => {
    const at = bridge(sheetOf[index]);
    const lead = leads.get(at);
    const before = lead && ((lead.footway ? 1 : 0) - (way.footway ? 1 : 0) || way.road.width - lead.road.width || (way.road.id < lead.road.id ? 1 : -1));
    if (before === undefined || before > 0) leads.set(at, way);
  });
  const leadOf = (sheet: number) => leads.get(bridge(sheet))!.road;

  const sheets: DeckSheet[] = [];
  for (const group of members) {
    if (group.length === 0) continue;
    const inSheet = new Set(group);
    /** The way of this sheet whose centreline a point is nearest, in half-widths. */
    const nearestAt = (x: number, z: number): Nearest | null => {
      let best: Nearest | null = null;
      near(x, z, reach + 1, (way, along, across, outside) => {
        if (!best || Math.abs(across) < Math.abs(best.across)) best = { way, along, across, outside };
      }, inSheet);
      return best;
    };
    const onWays = sheetHeights(inSheet);
    const gaps = gapsOf.get(sheetOf[group[0]]) ?? [];
    const heightAt = gaps.length === 0 ? onWays : (x: number, z: number) => {
      const gap = gaps.find(({ polygon }) => pointInPolygons([polygon], x, z));
      return gap ? gap.heightAt(x, z) : onWays(x, z);
    };
    /** Whether the ground's pavement lies there, at the deck's foot. */
    const onPavement = (x: number, z: number) => {
      if (!pavedAt?.(x, z)) return false;
      const found = nearestAt(x, z);
      return !!found && ways[found.way].liftAt(found.along) < NOSE_LIFT;
    };
    /** Whether another sheet's deck is there at this one's height: an edge of this one is
     * then no edge of the bridge, and its wall was a pale crescent on the other's asphalt
     * round every end that is rounded onto the next way. */
    const covered = (x: number, y: number, z: number) => {
      let found = false;
      near(x, z, 0, (way, along, across) => {
        if (found || inSheet.has(way) || along <= 0 || along >= lengths[way]) return;
        found = Math.abs(ways[way].heightAt(along, Math.max(-1, Math.min(1, across))) - y) <= SAME_LEVEL;
      });
      return found;
    };

    // What its sidewalk runs along and keeps clear of, worked out before anything is built:
    // it is part of what makes this the sheet planned last time.
    const walkways: Walkway[] = [];
    for (const way of group) {
      for (const line of ways[way].sidewalks ?? []) walkways.push({ line, halfWidth: ways[way].road.width / 2, way });
    }
    // At each end, on each side: a pavement carries on from it, square, or it is the nose of
    // a gap between two roads, which on the ground are one carriageway a little further on.
    // No sidewalk there until the ground's asphalt has parted, or its end lay across that.
    const carriesOn: LocalPoint[][] = [];
    /** The middle of the sidewalk at each such end, a little in on the deck. */
    const pavedOn: LocalPoint[] = [];
    const noses: LocalPoint[][] = [];
    /** What was found, as a number: part of what makes the sheet the one planned last time. */
    let ends = 1;
    for (const { line, halfWidth, way } of walkways) {
      for (const from of [line, line.slice().reverse()]) {
        const { x, z, dx, dz } = endLine(from[0], from[1], halfWidth);
        const grounded = ways[way].liftAt(closestAlong(runs[way], x, z).along) < NOSE_LIFT;
        const outer = halfWidth + CLOSE_RADIUS;
        // Another way of the sheet takes it on: a joint in the street and no end of its sidewalk,
        // with no nose to cut and nothing outside the sheet for it to lead to. At every tile
        // border a street a little over the ground had a notch of grass in its sidewalk.
        const taken = walkways.some(({ line: other }) => other !== line && [other, other.slice().reverse()].some(([end, next]) => {
          const length = hypot2(next.x - end.x, next.z - end.z);
          return hypot2(end.x - x, end.z - z) <= CARRIES_ON && ((next.x - end.x) * dx + (next.z - end.z) * dz) > CARRIES_ON_TURN * length;
        }));
        for (const side of [1, -1]) {
          const roadBeside = (px: number, pz: number, ox: number, oz: number) => !!roadAt && grounded
            && BESIDE_PROBES.some((by) => roadAt(px + ox * (halfWidth + by), pz + oz * (halfWidth + by)));
          /** Whether its edge lies over the lanes of another way of the sheet: the edge there is
           * that one's, and a nose cut here was a notch in the pavement along it. */
          const overLanes = (px: number, pz: number, ox: number, oz: number) => {
            let over = false;
            near(px + ox * halfWidth, pz + oz * halfWidth, 0, (other, _along, across) => { over ||= other !== way && Math.abs(across) < 1; }, inSheet);
            return over;
          };
          if (overLanes(x - dx * 0.5, z - dz * 0.5, -dz * side, dx * side)) continue;
          let back = 0;
          /** Metres since a road last lay beside the edge. */
          let clear = 0;
          if (!taken && PAVED_PROBES.some((by) => roadBeside(x + dx * by, z + dz * by, -dz * side, dx * side))) {
            const inner: LocalPoint[] = [];
            const outside: LocalPoint[] = [];
            const beside = (px: number, pz: number, tx: number, tz: number) => {
              // The way's direction here is (tx, tz), back along the deck; the side is the end's.
              const ox = tz * side;
              const oz = -tx * side;
              inner.push({ x: px + ox * (halfWidth - 0.1), z: pz + oz * (halfWidth - 0.1) });
              outside.push({ x: px + ox * outer, z: pz + oz * outer });
              clear = roadBeside(px, pz, ox, oz) ? 0 : clear + 1;
              return back <= DECK_SIDEWALK + 0.2 || (back < NOSE_REACH && clear < NOSE_CLEAR && !overLanes(px, pz, ox, oz));
            };
            beside(x + dx, z + dz, -dx, -dz);
            walk: for (let index = 1; index < from.length; index += 1) {
              const a = from[index - 1];
              const b = from[index];
              const length = hypot2(b.x - a.x, b.z - a.z) || 1;
              const steps = Math.ceil(length);
              for (let step = 0; step < steps; step += 1) {
                const t = step / steps;
                if (!beside(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, (b.x - a.x) / length, (b.z - a.z) / length)) break walk;
                back += length / steps;
              }
            }
            // As far as the road goes, not on over the metres it took to see that it had parted.
            const past = Math.max(0, Math.min(clear, NOSE_CLEAR) - 1);
            if (past) { inner.length -= Math.min(past, inner.length - 2); outside.length = inner.length; }
            if (inner.length > 1) noses.push([...inner, ...outside.reverse()]);
          } else {
            const at = (across: number, inwards: number) => ({ x: x - dz * across * side - dx * inwards, z: z + dx * across * side - dz * inwards });
            carriesOn.push([at(0, 0), at(outer, 0), at(outer, 2 * SIDEWALK_NECK), at(0, 2 * SIDEWALK_NECK)]);
            if (!taken) pavedOn.push(at(halfWidth + DECK_SIDEWALK / 2, SIDEWALK_NECK));
          }
          ends = Math.imul(ends, 31) + Math.ceil(back);
        }
      }
    }
    // The clipper joins outlines wound the one way.
    for (const ring of [...carriesOn, ...noses]) {
      if (ring.reduce((sum, p, index) => sum + p.x * ring[(index + 1) % ring.length].z - ring[(index + 1) % ring.length].x * p.z, 0) < 0) ring.reverse();
    }
    // Decks of other sheets in the way of a sidewalk of this one's (joiningStrips).
    const partners = new Set<number>();
    for (const way of walkways.length ? group : []) {
      const { road } = ways[way];
      const points = runs[way];
      const box = wayBoxes[way];
      for (let other = 0; other < ways.length; other += 1) {
        if (inSheet.has(other) || partners.has(other)) continue;
        const within = road.width / 2 + ways[other].road.width / 2 + SIDEWALK_ROOM;
        const otherBox = wayBoxes[other];
        if (otherBox.minX > box.maxX + within || otherBox.maxX < box.minX - within
          || otherBox.minZ > box.maxZ + within || otherBox.maxZ < box.minZ - within) continue;
        let walkedAlong = 0;
        for (let index = 0; index < points.length - 1 && !partners.has(other); index += 1) {
          const a = points[index];
          const b = points[index + 1];
          const length = hypot2(b.x - a.x, b.z - a.z);
          const steps = Math.max(1, Math.ceil(length / PARTNER_STEP));
          for (let step = 0; step <= steps; step += 1) {
            const t = step / steps;
            const nearest = closestAlong(runs[other], a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
            if (nearest.distance > within) continue;
            const here = ways[way].heightAt(walkedAlong + length * t, 0);
            if (Math.abs(ways[other].heightAt(nearest.along, 0) - here) <= JOIN_LEVEL) {
              partners.add(other);
              break;
            }
          }
          walkedAlong += length;
        }
      }
      // Each way of a sheet walks every other deck in reach: an interchange's whole sheet
      // in one slice was most of its 20ms.
      yield;
    }
    // Footways mapped on decks of their own within reach of its outline.
    const around = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (const way of group) {
      const grow = ways[way].road.width / 2 + CLOSE_RADIUS + FOOTWAY_BESIDE;
      around.minX = Math.min(around.minX, wayBoxes[way].minX - grow);
      around.maxX = Math.max(around.maxX, wayBoxes[way].maxX + grow);
      around.minZ = Math.min(around.minZ, wayBoxes[way].minZ - grow);
      around.maxZ = Math.max(around.maxZ, wayBoxes[way].maxZ + grow);
    }
    const beside = walkways.length
      ? (options.footways ?? []).filter(({ points }) => points.some((point) => point.x >= around.minX && point.x <= around.maxX
        && point.z >= around.minZ && point.z <= around.maxZ))
      : [];

    /** The ways that come down to the ground, and the streets there. */
    const landed = group.filter((way) => {
      if (ways[way].footway) return false;
      return ways[way].liftAt(0) <= LANDED || ways[way].liftAt(lengths[way]) <= LANDED;
    });
    const street = landed.length < 2 ? [] : streetsBeside(streets, landed.flatMap((way) => {
      const { points, liftAt } = ways[way];
      return [...(liftAt(0) <= LANDED ? [points[0]] : []), ...(liftAt(lengths[way]) <= LANDED ? [points[points.length - 1]] : [])];
    }));

    let signature = 0;
    if (cache) {
      const mixer = signatureMixer();
      for (const gap of gaps) for (const { x, z } of gap.polygon.outer) { mixer.mix(x); mixer.mix(z); mixer.mix(gap.heightAt(x, z)); }
      for (const { halfWidth, points } of street) {
        mixer.mix(halfWidth);
        for (const point of points) { mixer.mix(point.x); mixer.mix(point.z); }
      }
      for (const way of group.slice().sort((a, b) => (ways[a].road.id < ways[b].road.id ? -1 : 1))) {
        const { road, points } = ways[way];
        mixer.text(road.id);
        mixer.text(road.kind);
        mixer.text(road.structure ?? '');
        mixer.mix(road.width);
        let along = 0;
        for (let index = 0; index < points.length; index += 1) {
          if (index > 0) along += hypot2(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
          mixer.mix(points[index].x);
          mixer.mix(points[index].z);
          mixer.mix(ways[way].heightAt(along, -1));
          mixer.mix(ways[way].heightAt(along, 0));
          mixer.mix(ways[way].heightAt(along, 1));
          mixer.mix(ways[way].liftAt(along));
          mixer.mix(ways[way].thicknessAt(along));
          const { x, z } = points[index];
          const by = road.width / 2 + SLOPE_PROBE;
          for (const lies of [slopeAt, walkways.length ? pavedAt : undefined]) {
            if (lies) mixer.whole((lies(x - by, z) ? 1 : 0) + (lies(x + by, z) ? 2 : 0) + (lies(x, z - by) ? 4 : 0) + (lies(x, z + by) ? 8 : 0));
          }
        }
        for (const line of ways[way].sidewalks ?? []) for (const point of line) { mixer.mix(point.x); mixer.mix(point.z); }
        mixer.whole(insides[way] + 2);
        for (const [from, to] of ways[way].spans ?? []) { mixer.mix(from); mixer.mix(to); }
        mixer.mix(ways[way].spans ? -2 : -3);
        const { stretch } = ways[way];
        for (const open of opens.get(way) ?? []) mixer.mix(open);
        mixer.mix(stretch ? 4 + (stretch.cutStart ? 1 : 0) + (stretch.cutEnd ? 2 : 0) : 0);
        mixer.mix(-1);
      }
      mixer.whole(ends);
      for (const other of [...partners].sort((a, b) => a - b)) {
        mixer.mix(ways[other].road.width);
        for (const point of ways[other].points) { mixer.mix(point.x); mixer.mix(point.z); }
      }
      // The decks its edges may run onto (`covered`).
      for (let other = 0; other < ways.length; other += 1) {
        const box = wayBoxes[other];
        const grow = ways[other].road.width / 2;
        if (inSheet.has(other) || box.minX - grow > around.maxX || box.maxX + grow < around.minX
          || box.minZ - grow > around.maxZ || box.maxZ + grow < around.minZ) continue;
        mixer.whole(standing[other]);
      }
      for (const footway of beside) {
        mixer.mix(footway.halfWidth);
        for (const point of footway.points) { mixer.mix(point.x); mixer.mix(point.z); }
      }
      signature = mixer.value();
      const kept = cache.sheets.get(signature);
      if (kept) {
        // Back of the queue: the oldest entries are the first a Map hands out.
        cache.sheets.delete(signature);
        cache.sheets.set(signature, kept);
        sheets.push({
          ways: group.map((way) => ways[way]),
          geometry: keptGeometry(kept),
          slopeFeet: kept.slopeFeet,
          surface: kept.surface,
          railingLines: kept.railingLines,
          heightAt,
          sidewalk: kept.sidewalk,
          paved: kept.paved,
          gores: kept.gores,
          lead: leadOf(sheetOf[group[0]]),
        });
        yield;
        continue;
      }
    }

    /**
     * The sheet's sidewalks and the outlines their kerbs lie on: a strip DECK_SIDEWALK wide
     * beside each way that has one, less every lane there is, the sheet's own and those of the
     * decks beside it. So it begins on the line the ground's stopped on, opens where a road
     * joins, and leaves the lanes as wide as they were.
     */
    const sidewalkBandJob = function* (lanes: readonly Polygon[]): Generator<void, { band: Polygon[]; kerbs: Polygon[] }, void> {
      const footwayWays = group.filter((way) => ways[way].footway);
      const carriagewayWays = group.filter((way) => !ways[way].footway);
      // A footway of the sheet beside a carriageway of it is the sidewalk there: its strip,
      // out to the outline, off the carriageway. A sheet of footways alone has no kerb.
      const footwaySidewalk = footwayWays.length > 0 && carriagewayWays.length > 0;
      if (!walkways.length && !footwaySidewalk) return { band: [], kerbs: [] };
      // Beside a hole in the lanes too: filled here until 2026-12-27, as the median of a divided
      // road, it left the street through Stadshuset's loops of ramps without a sidewalk for 75 m
      // in the middle of its bridge. A median is the inside of its two halves (insidesOf).
      const blocked = unionPaths([
        ...polygonPaths(lanes),
        ...group.flatMap((way) => (ways[way].footway ? [] : bufferPolylines([ways[way].points], ways[way].road.width / 2))),
        ...(partners.size ? joiningStrips(partners, group, ways, runs, wayBoxes) : []),
      ]);
      yield;
      let paths: ClipPaths = [];
      if (walkways.length) {
        const strips = [...walkways, ...walkwayBends(walkways)];
        // Of a one-way half of a road, the outer side alone. Its inner one was cut out of them all
        // before, and where the two halves part, still over each other, that took the other's.
        paths = differencePaths(unionPaths(strips.flatMap(({ line, halfWidth, way }) => (insides[way]
          ? sideStrip(line, -insides[way], halfWidth + DECK_SIDEWALK)
          : bufferPolylines([line], halfWidth + DECK_SIDEWALK, 'butt')))), blocked);
        if (beside.length && paths.length) {
          paths = differencePaths(paths, unionPaths(beside.flatMap((footway) => bufferPolylines([footway.points], footway.halfWidth + FOOTWAY_BESIDE))));
        }
        if (noses.length && paths.length) paths = differencePaths(paths, unionPaths(ringsToPaths(noses)));
        yield;
      }
      /** The carriageways' own strips, whose edge is the kerb of a footway's sidewalk. */
      let carriageway: ClipPaths = [];
      if (footwaySidewalk) {
        carriageway = unionPaths(carriagewayWays.flatMap((way) => bufferPolylines([ways[way].points], ways[way].road.width / 2)));
        const footwayStrips = footwayWays.flatMap((way) => bufferPolylines([ways[way].points], ways[way].road.width / 2 + CLOSE_RADIUS));
        yield;
        const footBand = intersectPaths(differencePaths(unionPaths(footwayStrips), carriageway), polygonPaths(lanes));
        paths = paths.length ? unionPaths([...paths, ...footBand]) : footBand;
        yield;
      }
      if (!paths.length) return { band: [], kerbs: [] };
      // Its points and necks taken off: opened, and never wider than it was. Not where it
      // ends, though: the opening rounded that off, and what goes on from there, the ground's
      // pavement or the next deck's, begins square on the same line, a notch of deck between.
      const opened = offsetPaths(offsetPaths(unionPaths(paths), -SIDEWALK_NECK), SIDEWALK_NECK);
      paths = intersectPaths(carriesOn.length ? unionPaths([...opened, ...unionPaths(ringsToPaths(carriesOn))]) : opened, paths);
      const tapers = sidewalkTapers(walkways, toPolygons(paths), outlineProbe(toPolygons(blocked), 0.5), onPavement);
      if (tapers.length) paths = differencePaths(paths, unionPaths(ringsToPaths(tapers)));
      yield;
      // Along an edge of the deck: a footway that crosses it leaves its strip between two
      // carriageways, a paved island with nothing round it.
      const byEdge = outlineProbe(toPolygons(unionPaths([...polygonPaths(lanes), ...offsetPaths(paths, 0.01)])), 0.5);
      const band = toPolygons(paths).filter((polygon) => polygonArea(polygon) >= MIN_SIDEWALK_AREA
        && polygon.outer.some((point) => byEdge(point.x, point.z))
        && (footwaySidewalk || polygonArea(polygon) >= MIN_SIDEWALK_LENGTH * DECK_SIDEWALK
          || pavedOn.some((point) => pointInPolygons([polygon], point.x, point.z))));
      yield;
      return { band, kerbs: [...toPolygons(blocked), ...toPolygons(carriageway)] };
    };

    // The outline: each way's strip, joined and closed like the carriageway on the ground.
    const { strips, whole } = yield* deckStripsJob(group.map((way) => ways[way]));
    if (strips.length === 0) continue;
    const joined = whole ? strips : unionPaths(strips);
    yield;
    const own = offsetPaths(joined, -CLOSE_RADIUS);
    const gores = street.length ? yield* goresJob(joined, own, street, landed.map((way) => ({ line: ways[way].points, halfWidth: ways[way].road.width / 2 })), heightAt) : [];
    const closedToo = [...gores, ...gaps.map(({ polygon }) => polygon)];
    const lanes = toPolygons(closedToo.length ? unionPaths([...own, ...offsetPaths(polygonPaths(closedToo), 0.05)]) : own);
    const { band, kerbs } = yield* sidewalkBandJob(lanes);
    // The deck: the lanes, and the sidewalks beside them. A hair wider in the joining, or the
    // two could keep a line between them that is on neither.
    const polygons = band.length ? toPolygons(unionPaths([...polygonPaths(lanes), ...offsetPaths(polygonPaths(band), 0.01)])) : lanes;
    // A scrap of a gap is paved on a deck as it is on the ground (ISLAND): where a slip road
    // runs close beside the main one it left a hole the size of a car in the middle of the
    // lanes. Only where the deck round it is even enough to be one surface across it.
    for (const polygon of polygons) {
      polygon.holes = polygon.holes.filter((hole) => {
        return !isSmallHole(hole, DECK_SCRAP) || offPlane(hole, heightAt) > SCRAP_LEVEL;
      });
    }
    yield;
    // Laid on its ways' heights as the ground's surface is laid on the ground, and cut
    // first across each way at the points its profile is sampled at, where its grade
    // changes: between two of them a way is a plane, so the fit (DECK_FIT) finds nothing
    // to split there and splits only the seams. Left to find the grade's bends by halving
    // its triangles, a ramp took thousands of them and a second of the build. The cuts are
    // the outlines of every other stretch between two samples: crossing from one stretch
    // to the next is then always into or out of one of them, which is what the partition
    // cuts on.
    const cells: LocalPoint[][] = [];
    for (const way of group) {
      const { points, road } = ways[way];
      const half = road.width / 2 + CLOSE_RADIUS + 1;
      for (let index = 0; index < points.length - 1; index += 2) {
        const a = points[index];
        const b = points[index + 1];
        const length = hypot2(b.x - a.x, b.z - a.z);
        if (!(length > 1e-6)) continue;
        const nx = (-(b.z - a.z) / length) * half;
        const nz = ((b.x - a.x) / length) * half;
        cells.push([
          { x: a.x + nx, z: a.z + nz }, { x: b.x + nx, z: b.z + nz },
          { x: b.x - nx, z: b.z - nz }, { x: a.x - nx, z: a.z - nz },
        ]);
      }
    }
    const cuts = ringsToPaths(cells);
    const top = yield* triangulateOnGroundJob(polygons, { heightAt, contoursIn: () => cuts }, undefined, DECK_FIT);
    if (top.indices.length === 0) continue;
    yield;

    const cutLines = group.flatMap((way): CutLine[] => {
      const { points, road, stretch } = ways[way];
      return [
        ...(stretch?.cutStart ? [endLine(points[0], points[1], road.width / 2, opens.get(way)?.[0] ?? 0)] : []),
        ...(stretch?.cutEnd ? [endLine(points[points.length - 1], points[points.length - 2], road.width / 2, opens.get(way)?.[1] ?? 0)] : []),
      ];
    });
    let sidewalk: SidewalkPiece | null = null;
    if (band.length) {
      // Flat at a kerb's height over the deck, its kerb along the lanes and its back stepping
      // down to the deck along the outline; cut on the deck's own cells, so each piece is a
      // plane like the deck under it. A box round it all: a sheet has no seams.
      const wedges = jointWedges(cutLines, band);
      const paved = wedges.length ? toPolygons(unionPaths([...polygonPaths(band), ...ringsToPaths(wedges)])) : band;
      sidewalk = yield* buildSidewalkPieceJob(paved, kerbs, {
        paving: { heightAt: (px, pz) => heightAt(px, pz) + KERB_HEIGHT, contoursIn: () => cuts },
        roadAt: heightAt,
      }, around);
    }

    const { x, y, z, indices } = top;
    const count = x.length;
    const thickness = new Float64Array(count);
    const lift = new Float64Array(count);
    /** How far down its sides slope to, or 0 for a side that is a wall: a railed bridge's
     * always, which may be low over water. */
    const drop = new Float64Array(count);
    for (let index = 0; index < count; index += 1) {
      const found = nearestAt(x[index], z[index]);
      if (!found) continue;
      const way = ways[found.way];
      thickness[index] = way.thicknessAt(found.along);
      drop[index] = railsWholeSpan(way.road) ? 0 : way.liftAt(found.along);
      // A tagged bridge is a structure end to end, railed whether or not anything was
      // found for it to clear, once it is long enough to be more than a culvert.
      lift[index] = railsWholeSpan(way.road) ? Math.max(way.liftAt(found.along), RAILING_NEED_LIFT) : way.liftAt(found.along);
    }
    // Between each stage of a sheet from here on: every one walks the whole top's
    // vertices or edges, and together an interchange's were a 20ms slice.
    yield;

    const positions: number[] = [];
    const triangles: number[] = [];
    const push = (px: number, py: number, pz: number) => { positions.push(px, py, pz); return positions.length / 3 - 1; };
    // Top, then the underside on vertices of its own, wound the other way.
    for (let index = 0; index < count; index += 1) push(x[index], y[index], z[index]);
    for (let at = 0; at < indices.length; at += 3) triangles.push(indices[at], indices[at + 1], indices[at + 2]);
    const under = positions.length / 3;
    for (let index = 0; index < count; index += 1) push(x[index], y[index] - thickness[index], z[index]);
    for (let at = 0; at < indices.length; at += 3) {
      const a = indices[at], b = indices[at + 1], c = indices[at + 2];
      if (thickness[a] + thickness[b] + thickness[c] > 3 * DECK_UNDERSIDE_FROM) triangles.push(under + a, under + c, under + b);
    }
    // The outline: the top's edges that one triangle uses, in that triangle's direction.
    const span = count + 1;
    const uses = new Map<number, number>();
    for (let at = 0; at < indices.length; at += 3) {
      for (let corner = 0; corner < 3; corner += 1) {
        const a = indices[at + corner];
        const b = indices[at + ((corner + 1) % 3)];
        const key = a < b ? a * span + b : b * span + a;
        uses.set(key, (uses.get(key) ?? 0) + (a < b ? 1 : -1) + 1_000);
      }
    }
    const next = new Map<number, number>();
    // Only what lies on the sheet's own outline: where a triangle with no area was left
    // out of a straight run, the run's halves and the whole of it are each used once.
    const onOutline = outlineProbe(polygons, 0.02);
    /** The cut an outline edge lies on: both its ends on the line, within the deck's width. */
    const cutUnder = (a: number, b: number) => cutLines.find((cut) => [a, b].every((at) => (
      Math.abs((x[at] - cut.x) * cut.dx + (z[at] - cut.z) * cut.dz) < EDGE_ON_CUT
        && Math.abs((x[at] - cut.x) * cut.dz - (z[at] - cut.z) * cut.dx) < cut.half + CLOSE_RADIUS + EDGE_ON_CUT)));
    const onBand = band.length ? outlineProbe(band, 0.05) : () => false;
    /** Whether an outline edge is the end of a sidewalk across the way, with the ground's
     * pavement before it: nobody's railing. */
    const walkedOnto = (a: number, b: number) => {
      const [mx, mz] = [(x[a] + x[b]) / 2, (z[a] + z[b]) / 2];
      if (!onBand(mx, mz)) return false;
      const length = hypot2(x[b] - x[a], z[b] - z[a]);
      if (length < 1e-6) return false;
      const [dx, dz] = [(x[b] - x[a]) / length, (z[b] - z[a]) / length];
      const found = nearestAt(mx, mz);
      if (!found) return false;
      const { points } = ways[found.way];
      const [from, to] = [pointAlong(points, Math.max(0, found.along - 1)), pointAlong(points, found.along + 1)];
      const run = hypot2(to.x - from.x, to.z - from.z) || 1;
      // The deck lies on its outline's left, and the ground's pavement would be on its right.
      return Math.abs((to.x - from.x) * dx + (to.z - from.z) * dz) < 0.7 * run && onPavement(mx - dz * 0.5, mz + dx * 0.5);
    };
    /** What the asphalt run on under the next deck adds to what is stood on: a wheel on the
     * line itself fell through to the ground under the bridge. */
    const tongues: number[] = [];
    const sides: Array<[number, number]> = [];
    for (const [key, used] of uses) {
      if (used > 1_500) continue;
      const low = Math.floor(key / span);
      const high = key - low * span;
      const a = used > 1_000 ? low : high;
      const b = used > 1_000 ? high : low;
      if (!onOutline((x[a] + x[b]) / 2, (z[a] + z[b]) / 2)) continue;
      const cut = cutUnder(a, b);
      if (cut) {
        // Wound as the top is, and left out of `next`: no parapet turns across the road here,
        // the ones along its edges run square up to the cut and stop.
        const a0 = push(x[a], y[a] - JOINT_DROP, z[a]);
        const b0 = push(x[b], y[b] - JOINT_DROP, z[b]);
        const [b1, a1] = [b, a].map((at) => {
          // Two ends cut square and met at a bend leave a wedge open on the outside of it:
          // across that too, at the grade the deck runs on at.
          const across = (z[at] - cut.z) * cut.dx - (x[at] - cut.x) * cut.dz;
          const wedge = Math.max(0, across * cut.open);
          const reach = JOINT_TONGUE + wedge;
          const px = x[at] + cut.dx * reach;
          const pz = z[at] + cut.dz * reach;
          return push(px, (wedge > ON_CUT ? heightAt(px, pz) : y[at]) - JOINT_DROP, pz);
        });
        triangles.push(a0, b1, b0, a0, a1, b1);
        for (const at of [a0, b1, b0, a0, a1, b1]) tongues.push(positions[at * 3], positions[at * 3 + 1], positions[at * 3 + 2]);
        continue;
      }
      if (!walkedOnto(a, b)) next.set(a, b);
      if (covered((x[a] + x[b]) / 2, (y[a] + y[b]) / 2, (z[a] + z[b]) / 2)) continue;
      if (thickness[a] + thickness[b] <= MIN_THICKNESS) continue;
      sides.push([a, b]);
    }
    // Out of the deck at each point of its sides, for the foot of a slope: shared by the two
    // sides that meet there, or a bend would open a wedge between them.
    const outX = new Float64Array(count);
    const outZ = new Float64Array(count);
    for (const [a, b] of sides) {
      const dx = x[b] - x[a];
      const dz = z[b] - z[a];
      const length = hypot2(dx, dz) || 1;
      for (const at of [a, b]) { outX[at] -= dz / length; outZ[at] += dx / length; }
    }
    const slopes: number[] = [];
    /** Each side vertex that is part of a slope, with how much of one. */
    const rounded: Array<[number, number]> = [];
    const sidesFrom = positions.length / 3;
    for (const [a, b] of sides) {
      const long = hypot2(x[b] - x[a], z[b] - z[a]);
      const steps = Math.min(drop[a], drop[b]) < FLARE_NONE && Math.max(drop[a], drop[b]) > 0 ? Math.max(1, Math.ceil(long / FLARE_STEP)) : 1;
      let before: { top: number; foot: number; share: number } | null = null;
      for (let step = 0; step <= steps; step += 1) {
        const t = step / steps;
        const mix = (values: ArrayLike<number>) => values[a] + (values[b] - values[a]) * t;
        const px = mix(x), py = mix(y), pz = mix(z);
        let down = mix(drop);
        if (step > 0 && step < steps) {
          const found = nearestAt(px, pz);
          if (found) down = railsWholeSpan(ways[found.way].road) ? 0 : ways[found.way].liftAt(found.along);
        }
        const length = hypot2(mix(outX), mix(outZ)) || 1;
        const ox = mix(outX) / length, oz = mix(outZ) / length;
        const share = slopeAt && !slopeAt(px + ox * SLOPE_PROBE, pz + oz * SLOPE_PROBE) ? 0 : flareShare(down);
        const out = share > 0 ? FLARE * (down + FLARE_SINK) * share : 0;
        // A wall on vertices of its own, so it is lit as a wall and the top as a floor.
        const top = push(px, py, pz);
        const foot = push(px + ox * out, py - (share > 0 ? Math.max(down + FLARE_SINK, mix(thickness) * (1 - share)) : mix(thickness)), pz + oz * out);
        if (share > 0) rounded.push([top, share], [foot, share]);
        if (before) {
          triangles.push(before.top, foot, top, before.top, before.foot, foot);
          // What is drawn is driven on: a wheel rolls up the slope.
          if (before.share > 0.3 && share > 0.3) {
            for (const at of [before.top, foot, top, before.top, before.foot, foot]) slopes.push(positions[at * 3], positions[at * 3 + 1], positions[at * 3 + 2]);
          }
        }
        before = { top, foot, share };
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    setSlabAttributes(geometry, positions.length / 3);
    geometry.setIndex(triangles);
    geometry.computeVertexNormals();
    const normal = geometry.getAttribute('normal');
    for (const [at, share] of rounded) {
      const nx = normal.getX(at), ny = normal.getY(at) + FLARE_ROUND * share, nz = normal.getZ(at);
      const length = Math.hypot(nx, ny, nz) || 1;
      normal.setXYZ(at, nx / length, ny / length, nz / length);
    }
    // The sides' vertices were pushed in pairs, a top and its foot.
    const slopeFeet = new Map(rounded.map(([at]) => [at, (at - sidesFrom) % 2 === 0 ? at + 1 : at]));
    yield;

    // The parapet: round each loop of the outline, a little in from the edge.
    const lines: RailingLinePoint[][] = [];
    const walked = new Set<number>();
    // From the head of each stretch that does not close first: started part way along one,
    // it stopped where the walk from its head later ran into it, and the parapet had a gap
    // there wherever the map's order happened to start it.
    const followed = new Set(next.values());
    const starts = [...next.keys()].filter((at) => !followed.has(at));
    for (const at of next.keys()) if (followed.has(at)) starts.push(at);
    for (const start of starts) {
      if (walked.has(start)) continue;
      const loop: number[] = [];
      for (let at: number | undefined = start; at !== undefined && !walked.has(at); at = next.get(at)) {
        walked.add(at);
        loop.push(at);
      }
      // Round and back to where it started, or a stretch that ran into one already
      // walked (two loops meeting at a point): only the first is joined end to start.
      const closed = next.get(loop[loop.length - 1]) === start;
      if (loop.length < (closed ? 3 : 2)) continue;
      const line: RailingLinePoint[] = [];
      for (let index = 0; index < loop.length + (closed ? 1 : 0); index += 1) {
        const at = loop[index % loop.length];
        const before = closed || index > 0 ? loop[(index + loop.length - 1) % loop.length] : at;
        const after = closed || index < loop.length - 1 ? loop[(index + 1) % loop.length] : at;
        // In from the edge: to the left of the way round, which is the paving's side.
        const dx = x[after] - x[before];
        const dz = z[after] - z[before];
        const length = hypot2(dx, dz) || 1;
        const px = x[at] + (dz / length) * RAILING_INSET;
        const pz = z[at] - (dx / length) * RAILING_INSET;
        // The deck's height where the post stands, not at the edge beside it: a deck that
        // falls across its width had one parapet sunk in it and the other on stilts. On
        // the sidewalk where there is one.
        const kerb = band.length && pointInPolygons(band, px, pz) ? KERB_HEIGHT : 0;
        line.push({ x: px, y: heightAt(px, pz) + kerb, z: pz, lift: lift[at], ...(!closed && (index === 0 || index === loop.length - 1) ? { joint: true } : {}) });
      }
      lines.push(line);
    }
    yield;
    const surface = facesOf(top);
    for (const value of tongues) surface.push(value);
    for (const value of slopes) surface.push(value);
    sheets.push({
      ways: group.map((way) => ways[way]),
      geometry,
      slopeFeet,
      surface,
      railingLines: lines,
      heightAt,
      sidewalk,
      paved: band,
      gores,
      lead: leadOf(sheetOf[group[0]]),
    });
    if (cache) {
      cache.sheets.set(signature, {
        positions: geometry.getAttribute('position').array as Float32Array,
        normals: geometry.getAttribute('normal').array as Float32Array,
        index: geometry.getIndex()!.array,
        slopeFeet,
        surface,
        railingLines: lines,
        sidewalk,
        paved: band,
      gores,
      });
      for (const key of cache.sheets.keys()) {
        if (cache.sheets.size <= CACHE_LIMIT) break;
        cache.sheets.delete(key);
      }
    }
    yield;
  }
  return sheets;
}
