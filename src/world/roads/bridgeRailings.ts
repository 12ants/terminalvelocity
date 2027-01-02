/**
 * Railings for road decks: the posts and rails that stand along both edges of a
 * bridge and of the approach ramps carrying it back to street level.
 *
 * Placed off the same mitered ribbon frame the carriageway itself is built from
 * (`roadRibbon.ts`), and off the same `RoadElevationProfile` heights physics grounds a
 * vehicle on — so a railing is bolted to the deck rather than merely near it, at a bend
 * and on a ramp alike.
 *
 * Height is a function of how far the deck actually stands off its own baseline, not a
 * flag. A railing that switched on at a threshold would appear out of nowhere partway up
 * every approach; growing it out of the deck as the ramp climbs is what makes the
 * structure read as continuous from the street to the span and back.
 */
import * as THREE from 'three';
import { roadRibbonFrames } from './roadRibbon';
import { roadElevationAtPoint, type RoadElevationProfile } from './roadElevationProfile';
import type { LocalPoint, WorldRoad } from '@/world/types';
import { hypot2, hypot3 } from '@/world/hypot';

/** Height of the top rail above the deck surface, in meters — a shade over the 1.1m a
 * European road parapet is built to. */
export const RAILING_HEIGHT = 1.15;

/**
 * A bridge's railing by its need, not by the lift under each post. A deck this far off the
 * ground needs one, and one that is needed anywhere along an edge runs on down the ramp to
 * where the road leaves the ground, and a little past it. Faded in by lift, from 1.2 m to
 * 2 m, it began half way up every ramp, as a row of blocks each taller than the last, with
 * a metre of bare edge before it. The need keeps town from being a city of fences: a road
 * that never climbs this high has none, however long it lies a little over the grass.
 * Lifts are read against the road's own at-grade baseline, as `ROAD_DECK_LIFT` is.
 */
export const RAILING_NEED_LIFT = 0.8;
/** Under this a road is on the ground, and past it a railing runs on RAILING_LEAD metres. */
const RAILING_FOOT_LIFT = 0.12;
const RAILING_LEAD = 3;
/** The height of a railing's free end, as a share of its full height: its last section
 * comes down to this, so it ends rather than stops. */
const RAILING_END_SHARE = 0.55;
/** The steel post-and-rail railing's own ramp, which the parapets round a tunnel cutting
 * keep (tunnelGeometry.ts): a cutting's edge is a drop from the first half metre. */
const STEEL_RAILING_RAMP = { start: 0.5, full: 1.6 } as const;

/**
 * Below this length a tagged bridge is not given a railing end to end: OSM maps every
 * culvert and stream crossing as a bridge way of its own, a few metres long, and each
 * stood a parapet in the middle of a street that runs straight over a ditch. Shorter
 * spans get a railing only where their lift earns one, which bridgeDeckLift caps by
 * span, so a culvert gets none.
 */
export const RAILING_MIN_SPAN = 15;

/** Metres between a bridge railing's sections: one panel of a tall railing, and
 * a guardrail's post spacing. */
export const SECTION_LENGTH = 3;

/** Below this the parapet is a kerb nobody would model, and its posts cost more triangles
 * than they buy. */
const MIN_RAILING_HEIGHT = 0.18;

/** Meters in from the paved edge the railing line sits, measured across the carriageway.
 * Far enough that a wheel is not inside the posts, close enough that the deck does not
 * grow a visible shoulder. */
export const RAILING_INSET = 0.3;

/** Meters between posts. Real highway parapets run 2-3m; at the low end the railing still
 * reads as a railing rather than as a fence when seen from a car. */
const POST_SPACING = 2.4;

/** How far past its own paved edge another deck still counts as meeting the parapet, in
 * meters: the margin a railing's junction test asks `roadElevationAtPoint` at. Exported
 * so the world build can index the deck surfaces at this margin ahead of the railings. */
export const RAILING_JUNCTION_MARGIN = 0.15;

/** How far over or under a railing's foot another deck may be and still be road carrying on
 * there, metres: SEAM_LEVEL wherever it touches the foot, the most two ways of one sheet are
 * apart, and OVERLAP_LEVEL where the foot stands a lane's edge in on it (OVERLAP_REACH every
 * way). Two carriageways lying over each other 0.4 to 0.8 m apart are one road wherever they
 * are mapped so, and at SEAM_LEVEL alone had a railing standing in their lanes. At
 * OVERLAP_LEVEL alone two decks that only run edge to edge had none along the step between. */
const SEAM_LEVEL = 0.3;
const OVERLAP_LEVEL = 0.9;
const OVERLAP_REACH = 0.6;

/** Whether another deck than `own`, and than those of `besides`, carries the road on past a
 * railing's foot at (x, y, z). At a `joint` the next deck always begins underfoot, and only
 * where it lies all round the foot is the railing out in its lanes.
 *
 * Past it, and not only there: two decks that lie over each other and end on one line each
 * took the other for more road, and Gullmarsplan's roundabout had no railing for nine metres
 * of its opening. */
export function carriesOnPastRailing(
  x: number, y: number, z: number, profiles: Map<string, RoadElevationProfile>, own: string, joint = false,
  besides?: ReadonlySet<string>,
): boolean {
  const deckAt = (px: number, pz: number, level: number) =>
    roadElevationAtPoint(px, pz, profiles, RAILING_JUNCTION_MARGIN, y + level, y - level, own, besides) !== null;
  const onOwn = (px: number, pz: number) =>
    roadElevationAtPoint(px, pz, profiles, RAILING_JUNCTION_MARGIN, y + OVERLAP_LEVEL, y - OVERLAP_LEVEL, undefined, undefined, own) !== null;
  const touches = !joint && deckAt(x, z, SEAM_LEVEL);
  if (!touches && !deckAt(x, z, OVERLAP_LEVEL)) return false;
  for (let turn = 0; turn < 8; turn += 1) {
    const angle = (turn * Math.PI) / 4;
    const px = x + Math.cos(angle) * OVERLAP_REACH;
    const pz = z + Math.sin(angle) * OVERLAP_REACH;
    const on = deckAt(px, pz, OVERLAP_LEVEL);
    if (touches && on && !onOwn(px, pz)) return true;
    if (!touches && !on) return false;
  }
  // On every side, or, for one that touches, nowhere past the deck it stands on.
  return !touches;
}

/** Half-thickness of a post and of each rail, in meters. */
const POST_HALF = 0.045;
const TOP_RAIL_HALF_WIDTH = 0.05;
const TOP_RAIL_HALF_HEIGHT = 0.055;
const MID_RAIL_HALF_WIDTH = 0.035;
const MID_RAIL_HALF_HEIGHT = 0.035;

/** How far a post is sunk into the deck so no gap opens between the two where the deck
 * slopes — the post's bottom face is inside the slab, which also means it is never a
 * coplanar surface fighting the carriageway for pixels. */
const POST_EMBED = 0.04;

interface RailPoint {
  x: number;
  y: number;
  z: number;
  /** Railing height at this point, 0 where none stands. */
  height: number;
}

/** A post's place along an edge, before it is known whether the edge needs a railing. */
interface EdgePoint extends Omit<RailPoint, 'height'> {
  lift: number;
}

/** The steel railing's height for a given drop: smoothstep rather than a linear ramp, so it
 * neither pops nor spends the whole edge as a knee-high stub. */
function railingHeightForLift(lift: number, start: number, full: number): number {
  const t = Math.min(1, Math.max(0, (lift - start) / (full - start)));
  return RAILING_HEIGHT * t * t * (3 - 2 * t);
}

/** Whether a road is a tagged bridge long enough to be railed end to end
 * (RAILING_MIN_SPAN), whatever its own lift. */
export function railsWholeSpan(road: WorldRoad): boolean {
  if (road.structure !== 'bridge') return false;
  let length = 0;
  for (let index = 1; index < road.points.length; index += 1) {
    length += hypot2(road.points[index].x - road.points[index - 1].x, road.points[index].z - road.points[index - 1].z);
  }
  return length >= RAILING_MIN_SPAN;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** How far a section, a straight run, may stand off the line it follows, metres. A section
 * as long as SECTION_LENGTH round a 10 m bend stood 11cm off it, and the next one turned
 * 17 degrees from it: round a deck's corners the parapet was a ring of blocks with a
 * wedge of light between each two. At this, a section round that bend is a metre long and
 * the turn from one to the next 6 degrees. */
const SECTION_SAG = 0.015;
/** How far one section may turn from the next, plan and grade alike, radians. The sag
 * alone let a section round a deck outline's 2.5 m rounded corner run 0.55 m and turn
 * 13 degrees from the next; three or four of those were a gore nose drawn as a polygon. */
const SECTION_TURN = (7 * Math.PI) / 180;
/** No section shorter than this, however tight the bend: a shorter block is gravel. */
const MIN_SECTION = 0.3;
/** A line that turns back on itself by more than this at a point is a sliver the outline
 * left (two rings of the closing meeting at a point), not a corner: a railing round it
 * stood a hairpin of blocks out into the road and back. */
const SPIKE_TURN = (150 * Math.PI) / 180;
/** Corners of the line rounded off this far along each side at most, twice over: the
 * railing stands RAILING_INSET in from the deck's edge, and cut further an inside corner
 * stepped off it. */
const CORNER_CUT = 0.4;
/** Spacing the line is walked at to find where to cut it. */
const WALK_STEP = 0.25;
/** The longest piece tested as one straight run: each test reads every point along it, and
 * a straight railing hundreds of metres long tested as one was its length squared. */
const MAX_PIECE = 24;

/** Points measured against a run being tried, between two yields. A long deck's outline
 * smoothed in one step held a phone's frame for 80 ms while the world streamed in. */
const WALKED_PER_YIELD = 12_000;
let walkedSinceYield = 0;

/** `line` without the points it doubles back at (SPIKE_TURN), nor those on top of the
 * one before. */
function withoutSpikes<T extends { x: number; z: number }>(line: readonly T[]): T[] {
  const out: T[] = [];
  for (const point of line) {
    const last = out[out.length - 1];
    if (last && hypot2(point.x - last.x, point.z - last.z) < 1e-3) continue;
    out.push(point);
    // Popping one can leave the one before it a spike in turn.
    while (out.length >= 3) {
      const a = out[out.length - 3];
      const b = out[out.length - 2];
      const c = out[out.length - 1];
      const ux = b.x - a.x, uz = b.z - a.z, vx = c.x - b.x, vz = c.z - b.z;
      const cos = (ux * vx + uz * vz) / ((hypot2(ux, uz) * hypot2(vx, vz)) || 1);
      if (cos > Math.cos(SPIKE_TURN)) break;
      out.splice(out.length - 2, 1);
    }
  }
  // The end stays where it was: a line that ends by doubling back keeps its last point.
  if (out[out.length - 1] !== line[line.length - 1] && line.length) out[out.length - 1] = line[line.length - 1];
  return out.length >= 2 ? out : line.slice();
}

/**
 * `line` with its corners rounded and cut into runs no longer than `spacing` that stand
 * within SECTION_SAG of it, plan and height alike: every field of a point interpolated
 * along the line where it falls. A rounded corner's points lie on the line's own
 * segments, so a point's height there is the deck's. The ends stay where they were.
 */
function* smoothRunJob<T extends { x: number; y: number; z: number }>(line: readonly T[], spacing: number): Generator<void, T[], void> {
  if (line.length < 2) return line.slice();
  const keys = Object.keys(line[0]).filter((key) => typeof (line[0] as Record<string, unknown>)[key] === 'number') as Array<keyof T>;
  const mix = (a: T, b: T, t: number): T => {
    const out = { ...a };
    for (const key of keys) (out[key] as number) = lerp(a[key] as number, b[key] as number, t);
    return out;
  };
  // Chaikin's corner cutting, its cut capped at CORNER_CUT; spikes out first, which
  // rounding would only have turned into a loop.
  let points: T[] = withoutSpikes(line);
  for (let pass = 0; pass < 2; pass += 1) {
    const next: T[] = [points[0]];
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index];
      const b = points[index + 1];
      const length = hypot2(b.x - a.x, b.z - a.z);
      const t = length > 1e-9 ? Math.min(0.25, CORNER_CUT / length) : 0;
      if (index > 0) next.push(mix(a, b, t));
      if (index < points.length - 2) next.push(mix(a, b, 1 - t));
    }
    next.push(points[points.length - 1]);
    points = next;
  }
  // Walked at WALK_STEP, then cut greedily: each run as long as it can be and still
  // within SECTION_SAG of every point it passes.
  const walked: T[] = [points[0]];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    const steps = Math.max(1, Math.ceil(hypot3(b.x - a.x, b.y - a.y, b.z - a.z) / WALK_STEP));
    for (let step = 1; step <= steps; step += 1) walked.push(mix(a, b, step / steps));
  }
  const along: number[] = [0];
  for (let index = 1; index < walked.length; index += 1) {
    along.push(along[index - 1] + hypot2(walked[index].x - walked[index - 1].x, walked[index].z - walked[index - 1].z));
  }
  // The walk's places as plain numbers: read off the points themselves, whose fields differ
  // from one railing to the next, each number read was a small object thrown away, a ninth of
  // all the memory a drive through the city went through (2026-12-27).
  const xs = new Float64Array(walked.length);
  const ys = new Float64Array(walked.length);
  const zs = new Float64Array(walked.length);
  for (let index = 0; index < walked.length; index += 1) {
    const point = walked[index];
    xs[index] = point.x;
    ys[index] = point.y;
    zs[index] = point.z;
  }
  /** Unit direction of each step of the walk, the step ending at that index: x, y, z each. */
  const heading = new Float64Array(walked.length * 3);
  for (let index = 1; index < walked.length; index += 1) {
    const dx = xs[index] - xs[index - 1];
    const dy = ys[index] - ys[index - 1];
    const dz = zs[index] - zs[index - 1];
    const length = hypot3(dx, dy, dz) || 1;
    heading[index * 3] = dx / length;
    heading[index * 3 + 1] = dy / length;
    heading[index * 3 + 2] = dz / length;
  }
  const cosTurn = Math.cos(SECTION_TURN);
  /** Whether the line turns by no more than SECTION_TURN between its step into `from` and
   * its step into `to`: then a section along it turns no more than that from the next. */
  const straight = (from: number, to: number) => {
    const a = (from + 1) * 3;
    const b = to * 3;
    return heading[a] * heading[b] + heading[a + 1] * heading[b + 1] + heading[a + 2] * heading[b + 2] >= cosTurn;
  };
  const sagSq = SECTION_SAG * SECTION_SAG;
  const withinSag = (from: number, to: number) => {
    const ax = xs[from], ay = ys[from], az = zs[from];
    const dx = xs[to] - ax, dy = ys[to] - ay, dz = zs[to] - az;
    const length2 = dx * dx + dy * dy + dz * dz;
    walkedSinceYield += to - from;
    for (let index = from + 1; index < to; index += 1) {
      const px = xs[index] - ax, py = ys[index] - ay, pz = zs[index] - az;
      const t = length2 > 1e-12 ? Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / length2)) : 0;
      const ox = px - dx * t;
      const oy = py - dy * t;
      const oz = pz - dz * t;
      const distSq = ox * ox + oy * oy + oz * oz;
      if (distSq > sagSq && (distSq - sagSq > 1e-9 || hypot3(ox, oy, oz) > SECTION_SAG)) {
        return false;
      }
    }
    return true;
  };
  // The pieces straight enough to be cut evenly, each as long as it can be and still
  // within SECTION_SAG of every point it passes; then each cut into equal runs about
  // `spacing` long, as a straight line always was.
  const last = walked.length - 1;
  const breaks = [0];
  /** Whether the run `from`-`to`, starting at break `piece`, turns no more than
   * SECTION_TURN from the piece ending there, which is what the joint between their
   * sections turns: the steps inside a piece only bound it to within a step's own turn. */
  const follows = (piece: number, from: number, to: number) => {
    if (piece < 1) return true;
    const p = breaks[piece - 1];
    const q = breaks[piece];
    const ux = xs[q] - xs[p], uy = ys[q] - ys[p], uz = zs[q] - zs[p];
    const vx = xs[to] - xs[from], vy = ys[to] - ys[from], vz = zs[to] - zs[from];
    return ux * vx + uy * vy + uz * vz >= cosTurn * (hypot3(ux, uy, uz) * hypot3(vx, vy, vz));
  };
  const fits = (piece: number, to: number) => {
    const from = breaks[piece];
    return withinSag(from, to) && straight(from, to) && follows(piece, from, to);
  };
  while (breaks[breaks.length - 1] < last) {
    if (walkedSinceYield >= WALKED_PER_YIELD) {
      walkedSinceYield = 0;
      yield;
    }
    const from = breaks[breaks.length - 1];
    let to = from + 1;
    while (to < last && along[to + 1] - along[from] <= MAX_PIECE
      && (along[to + 1] - along[from] <= MIN_SECTION || fits(breaks.length - 1, to + 1))) to += 1;
    // Two pieces that are one straight run are one piece, so a long straight railing is cut
    // evenly from end to end, not a piece at a time.
    if (breaks.length >= 2 && fits(breaks.length - 2, to)) breaks[breaks.length - 1] = to;
    else breaks.push(to);
  }
  const out: T[] = [walked[0]];
  for (let piece = 1; piece < breaks.length; piece += 1) {
    const from = breaks[piece - 1];
    const to = breaks[piece];
    const length = along[to] - along[from];
    const runs = Math.max(1, Math.round(length / spacing));
    let at = from;
    for (let run = 1; run < runs; run += 1) {
      const target = along[from] + (length * run) / runs;
      while (at < to && along[at + 1] <= target) at += 1;
      const span = along[at + 1] - along[at];
      out.push(span > 1e-9 ? mix(walked[at], walked[at + 1], (target - along[at]) / span) : walked[at]);
    }
    out.push(walked[to]);
  }
  return out;
}

/** `smoothRunJob` in one go. */
function smoothRun<T extends { x: number; y: number; z: number }>(line: readonly T[], spacing: number): T[] {
  const job = smoothRunJob(line, spacing);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * Samples one edge of the deck at post spacing: the mitered edge offset pulled in by
 * `RAILING_INSET`, the profile's own height, and the parapet height that lift earns.
 *
 * Sampling the *edge* polyline (rather than the centreline, offset afterwards) is what
 * keeps a post on the deck through a bend: the ribbon's own edge vertices are the mitered
 * ones, and anything interpolated between two of them lies exactly on the carriageway's
 * boundary, which is not true of a centreline point offset by a constant.
 */
function sampleEdge(
  points: readonly LocalPoint[],
  elevations: readonly number[],
  tilts: readonly number[] | undefined,
  lifts: readonly number[],
  width: number,
  side: 1 | -1,
  spacing = POST_SPACING,
): RailPoint[] {
  const half = width / 2;
  // Insetting by scaling the offset keeps the miter stretch intact while moving the line
  // `RAILING_INSET` meters across the carriageway; subtracting a constant from the offset
  // vector's length instead would cut a sharp bend's stretch off with it.
  const insetScale = Math.max(0, (half - RAILING_INSET) / half);
  const frames = roadRibbonFrames(points, width);
  const edge = points.map((point, index) => ({
    x: point.x + frames[index].offsetX * insetScale * side,
    // Where the deck falls across its width (RoadElevationSample.tilt), the +offset kerb
    // is the high one. At the centreline's height one parapet was sunk into the deck and
    // the other stood off it on posts that did not reach.
    y: elevations[index] + side * insetScale * (tilts?.[index] ?? 0) / 2,
    z: point.z + frames[index].offsetZ * insetScale * side,
    lift: lifts[index],
  }));

  return standWhereNeeded(smoothRun(edge, spacing));
}

/**
 * An edge's posts with their heights: full along every stretch off the ground that somewhere
 * climbs to `need`, from RAILING_LEAD before it leaves the ground to as far after it comes
 * back, and none anywhere else. An opening in the edge does not end a stretch: a side street
 * joining half way up a ramp leaves the ramp under it as much in need as the ramp over it.
 */
function standWhereNeeded(edge: readonly EdgePoint[], need = RAILING_NEED_LIFT): RailPoint[] {
  const samples = edge.map(({ x, y, z }): RailPoint => ({ x, y, z, height: 0 }));
  for (let from = 0; from < edge.length; from += 1) {
    if (edge[from].lift < RAILING_FOOT_LIFT) continue;
    let to = from;
    let highest = edge[from].lift;
    while (to + 1 < edge.length && edge[to + 1].lift >= RAILING_FOOT_LIFT) {
      to += 1;
      highest = Math.max(highest, edge[to].lift);
    }
    if (highest >= need) {
      for (const [end, step] of [[from, -1], [to, 1]] as const) {
        let lead = 0;
        for (let at = end + step; at >= 0 && at < edge.length; at += step) {
          lead += hypot2(edge[at].x - edge[at - step].x, edge[at].z - edge[at - step].z);
          if (lead > RAILING_LEAD + 1e-6) break;
          samples[at].height = RAILING_HEIGHT;
        }
      }
      for (let at = from; at <= to; at += 1) samples[at].height = RAILING_HEIGHT;
    }
    from = to;
  }
  return samples;
}

interface Vec3 { x: number; y: number; z: number }

/**
 * Appends a rectangular prism running `a` to `b`. Its width axis is horizontal and
 * perpendicular to the run, its height axis perpendicular to both, so a rail following a
 * sloping ramp stays square to the deck rather than to the world.
 *
 * `fallbackSideX/Z` covers the vertical run a post is — there is no horizontal
 * perpendicular to "straight up", so the caller supplies the direction the section should
 * face instead.
 */
function pushPrism(
  positions: number[],
  indices: number[],
  a: Vec3,
  b: Vec3,
  halfWidth: number,
  halfHeight: number,
  fallbackSideX: number,
  fallbackSideZ: number,
): void {
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const length = hypot3(dx, dy, dz);
  if (length < 1e-6) return;
  const dirX = dx / length, dirY = dy / length, dirZ = dz / length;

  // The width axis: horizontal, perpendicular to the run. Degenerate for the vertical run
  // a post is, which is what the fallback direction is for.
  let sideX = -dirZ;
  let sideZ = dirX;
  const sideLength = hypot2(sideX, sideZ);
  if (sideLength < 1e-6) { sideX = fallbackSideX; sideZ = fallbackSideZ; }
  else { sideX /= sideLength; sideZ /= sideLength; }

  // The height axis: side x dir, which is unit (both are, and they are perpendicular) and
  // comes out pointing up for any run that is not itself vertical.
  const upX = -sideZ * dirY;
  const upY = sideZ * dirX - sideX * dirZ;
  const upZ = sideX * dirY;

  const base = positions.length / 3;
  for (const end of [a, b]) {
    for (const [across, high] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      positions.push(
        end.x + sideX * halfWidth * across + upX * halfHeight * high,
        end.y + upY * halfHeight * high,
        end.z + sideZ * halfWidth * across + upZ * halfHeight * high,
      );
    }
  }
  // 0-3 are the corners at `a`, 4-7 their counterparts at `b`, both in the same
  // (across, high) order, so every face is one quad between a pair and its counterpart.
  // Wound outward throughout — the material is FrontSide, and an inward-facing railing is
  // an invisible one.
  const quad = (p0: number, p1: number, p2: number, p3: number) => {
    indices.push(base + p0, base + p1, base + p2, base + p0, base + p2, base + p3);
  };
  quad(0, 1, 2, 3); // cap at `a`, facing back along the run
  quad(7, 6, 5, 4); // cap at `b`
  quad(0, 4, 5, 1);
  quad(1, 5, 6, 2);
  quad(2, 6, 7, 3);
  quad(3, 7, 4, 0);
}

/** One point of a line a railing runs along: where its foot stands, and how far the deck
 * is off the ground there. */
export interface RailingLinePoint {
  x: number;
  y: number;
  z: number;
  lift: number;
  /** The end of a line at a cut, where the next deck's parapet takes over from this one's:
   * it stands, though that deck begins underfoot. Shut there, a gap was left at each. */
  joint?: boolean;
}

/**
 * Railing geometry along lines that are not a road's own two edges: the outline of a deck
 * made of several ways (bridgeDecks.ts). Posts at POST_SPACING along each line, a rail
 * between two posts that both stand, and nothing where the deck is under `minLift` off
 * the ground: a ramp on an embankment has no parapet. Nor where `open` says the road
 * carries on: across the end of a bridge the street it hands over to begins. Null where
 * none of it stands.
 */
export function buildLineRailingGeometry(
  lines: ReadonlyArray<readonly RailingLinePoint[]>,
  minLift: number,
  open: (x: number, y: number, z: number) => boolean = () => false,
  ramp: { start: number; full: number } = STEEL_RAILING_RAMP,
): THREE.BufferGeometry | null {
  const job = buildLineRailingGeometryJob(lines, minLift, open, ramp);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Posts placed between two yields of `buildLineRailingGeometryJob`: each asks `open`,
 * which is a deck-height query, and an interchange's sheet railed in one step took 15ms
 * and more. */
const POSTS_PER_YIELD = 120;

/** `buildLineRailingGeometry` in slices. */
export function* buildLineRailingGeometryJob(
  lines: ReadonlyArray<readonly RailingLinePoint[]>,
  minLift: number,
  open: (x: number, y: number, z: number) => boolean = () => false,
  ramp: { start: number; full: number } = STEEL_RAILING_RAMP,
): Generator<void, THREE.BufferGeometry | null, void> {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const line of lines) {
    const samples = yield* lineSamplesJob(line, minLift, open, ramp, POST_SPACING);
    for (let index = 0; index < samples.length; index += 1) {
      const sample = samples[index];
      if (sample.height >= MIN_RAILING_HEIGHT) {
        pushPrism(
          positions, indices,
          { x: sample.x, y: sample.y - POST_EMBED, z: sample.z },
          { x: sample.x, y: sample.y + sample.height, z: sample.z },
          POST_HALF, POST_HALF, 1, 0,
        );
      }
      const next = samples[index + 1];
      if (!next || sample.height < MIN_RAILING_HEIGHT || next.height < MIN_RAILING_HEIGHT) continue;
      pushPrism(
        positions, indices,
        { x: sample.x, y: sample.y + sample.height, z: sample.z },
        { x: next.x, y: next.y + next.height, z: next.z },
        TOP_RAIL_HALF_WIDTH, TOP_RAIL_HALF_HEIGHT, 1, 0,
      );
      pushPrism(
        positions, indices,
        { x: sample.x, y: sample.y + sample.height * 0.5, z: sample.z },
        { x: next.x, y: next.y + next.height * 0.5, z: next.z },
        MID_RAIL_HALF_WIDTH, MID_RAIL_HALF_HEIGHT, 1, 0,
      );
    }
  }
  if (!indices.length) return null;
  yield;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Posts sampled along a line, between two yields: each asks `open`, a deck-height
 * query, and an interchange's sheet railed in one step took 15ms and more. */
let lineSamplesSinceYield = 0;

/** The steel railing's posts along a line at `spacing`, each with the height its lift earns,
 * or 0 where it is under `minLift` or `open`. */
function* lineSamplesJob(
  line: readonly RailingLinePoint[],
  minLift: number,
  open: (x: number, y: number, z: number) => boolean,
  ramp: { start: number; full: number },
  spacing: number,
): Generator<void, RailPoint[], void> {
  const samples: RailPoint[] = [];
  const heightAt = (lift: number, x: number, y: number, z: number) =>
    (lift >= minLift && !open(x, y, z) ? railingHeightForLift(lift, ramp.start, ramp.full) : 0);
  for (const point of yield* smoothRunJob(line, spacing)) {
    if (lineSamplesSinceYield >= POSTS_PER_YIELD) {
      lineSamplesSinceYield = 0;
      yield;
    }
    lineSamplesSinceYield += 1;
    samples.push({ x: point.x, y: point.y, z: point.z, height: heightAt(point.lift, point.x, point.y, point.z) });
  }
  return samples;
}

/** Where a bridge railing section's end stands: the deck at the railing line, and the
 * parapet height its lift earns there (0..RAILING_HEIGHT), which the meshes scale to the
 * railing's own look. */
export interface RailingFoot {
  x: number;
  y: number;
  z: number;
  height: number;
}

/** One stretch of bridge railing between two standing ends, SECTION_LENGTH or so long:
 * what is drawn, collided with and knocked down as one (railingMeshes.ts). */
export interface RailingSection {
  a: RailingFoot;
  b: RailingFoot;
}

/** Sections between each pair of neighbouring samples that both stand, and that `across`
 * does not rule out. */
function sectionsOf(samples: readonly RailPoint[], across: (a: RailPoint, b: RailPoint) => boolean = () => false): RailingSection[] {
  const sections: RailingSection[] = [];
  for (let index = 0; index < samples.length - 1; index += 1) {
    const a = samples[index];
    const b = samples[index + 1];
    if (a.height < MIN_RAILING_HEIGHT || b.height < MIN_RAILING_HEIGHT || across(a, b)) continue;
    sections.push({ a: { ...a }, b: { ...b } });
  }
  return sections;
}

/**
 * A bridge's railing along a road's own two edges, as sections: the same walk as
 * buildRoadRailingGeometry (the inset, mitered edge, the deck's cross-fall, the lift fade,
 * the openings where another deck joins), at SECTION_LENGTH. Empty where the road never
 * stands high enough off its own baseline to need one. `dug` says where a foot stands down
 * in a tunnel, between its walls: no section is drawn there.
 */
export function roadRailingSections(
  road: WorldRoad,
  points: readonly LocalPoint[],
  elevations: readonly number[],
  lifts: readonly number[],
  profiles?: Map<string, RoadElevationProfile>,
  tilts?: readonly number[],
  dug?: (x: number, y: number, z: number) => boolean,
): RailingSection[] {
  if (points.length < 2 || road.width <= 2 * RAILING_INSET) return [];
  const effectiveLifts = railsWholeSpan(road) ? lifts.map((lift) => Math.max(lift, RAILING_NEED_LIFT)) : lifts;
  if (!effectiveLifts.some((lift) => lift >= RAILING_NEED_LIFT)) return [];
  const inJunction = (x: number, y: number, z: number) => !!profiles && carriesOnPastRailing(x, y, z, profiles, road.id);
  const crossesJunction = (a: RailPoint, b: RailPoint) => {
    // A way tagged as a bridge whose road dips into a tunnel's cutting or tube, as the
    // ramps down into one under a rebuilt interchange are mapped, is railed for its whole
    // span: underground that railing stood in the carriageway of the junction it meets.
    if (dug && (dug(a.x, a.y, a.z) || dug(b.x, b.y, b.z))) return true;
    if (!profiles) return false;
    // Its interior too, so a narrow path between two ends still gets an opening.
    const steps = Math.max(1, Math.ceil(hypot2(b.x - a.x, b.z - a.z) / 0.2));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      if (inJunction(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t))) return true;
    }
    return false;
  };
  const sections: RailingSection[] = [];
  for (const side of [1, -1] as const) {
    const samples = sampleEdge(points, elevations, tilts, effectiveLifts, road.width, side, SECTION_LENGTH);
    // Where the way itself ends off the ground the next one's railing goes on from there.
    const carried = [effectiveLifts[0], effectiveLifts[effectiveLifts.length - 1]].map((lift) => lift >= RAILING_NEED_LIFT);
    const kept = [samples[0], samples[samples.length - 1]].filter((_, end) => carried[end]);
    for (const run of runsOf(sectionsOf(samples, crossesJunction), false)) sections.push(...endsLowered(run, kept));
  }
  return sections;
}

/** A run of railing shorter than this between two openings guards nothing, metres: where two
 * decks' outlines cross at a slant it was a block or two standing alone in the road. */
const MIN_RAILING_RUN = 4;

/** How near the end of a line at a cut `open` is told it is at a joint, metres. A side
 * street's deck is cut at the middle of the road it ends on: not asked there at all, its
 * railing ran three metres out into that road (Tegelbacken). As far as the next deck's
 * rounded end laps over this one: at 0.5 a deck cut in a bend stood a metre and a half bare
 * on the outside of it (the ramp at Sickla). */
const JOINT_REACH = 1.5;

/** How far short of an opening a railing stops, and the shortest piece worth standing there,
 * metres. */
const OPENING_CLEAR = 0.1;
const SHORTEST_PIECE = 0.5;

/** `samples` with one put in where the railing comes to an opening, so it runs right up to
 * it: only whole sections stood, and up to three metres of bare edge were left beside every
 * road that joined. */
function upToOpenings(samples: readonly RailPoint[], open: (x: number, y: number, z: number) => boolean): RailPoint[] {
  const out: RailPoint[] = [];
  const reach = (stands: RailPoint, opens: RailPoint): RailPoint | null => {
    if (stands.height < MIN_RAILING_HEIGHT || opens.height > 0 || !open(opens.x, opens.y, opens.z)) return null;
    const mix = (t: number): RailPoint => ({
      x: lerp(stands.x, opens.x, t), y: lerp(stands.y, opens.y, t), z: lerp(stands.z, opens.z, t), height: stands.height,
    });
    let clear = 0;
    let shut = 1;
    for (let step = 0; step < 6; step += 1) {
      const t = (clear + shut) / 2;
      const { x, y, z } = mix(t);
      if (open(x, y, z)) shut = t;
      else clear = t;
    }
    const length = hypot2(opens.x - stands.x, opens.z - stands.z);
    return clear * length - OPENING_CLEAR >= SHORTEST_PIECE ? mix(clear - OPENING_CLEAR / length) : null;
  };
  samples.forEach((sample, index) => {
    const before = index > 0 ? samples[index - 1] : null;
    const end = before && (reach(before, sample) ?? reach(sample, before));
    if (end) out.push(end);
    out.push(sample);
  });
  return out;
}

/** `sections` in the runs that follow on from each other, the first and the last of a
 * `closed` line's joined where it comes round. */
function runsOf(sections: readonly RailingSection[], closed: boolean): RailingSection[][] {
  const runs: RailingSection[][] = [];
  const follows = (one: RailingSection, next: RailingSection) => hypot2(one.b.x - next.a.x, one.b.z - next.a.z) < 1e-3;
  for (const section of sections) {
    const run = runs[runs.length - 1];
    if (run && follows(run[run.length - 1], section)) run.push(section);
    else runs.push([section]);
  }
  if (closed && runs.length > 1) {
    const last = runs[runs.length - 1];
    if (follows(last[last.length - 1], runs[0][0])) runs[0] = [...runs.pop()!, ...runs[0]];
  }
  return runs;
}

/** A run of railing with its free ends brought down (RAILING_END_SHARE), but for an end at
 * one of `joined`, where another's railing goes on from it. */
function endsLowered(run: readonly RailingSection[], joined: ReadonlyArray<{ x: number; z: number }>): RailingSection[] {
  const out = run.slice();
  const free = (foot: RailingFoot) => !joined.some((joint) => hypot2(joint.x - foot.x, joint.z - foot.z) < JOINT_REACH);
  const last = out.length - 1;
  if (last >= 0 && free(out[0].a)) out[0] = { ...out[0], a: { ...out[0].a, height: out[0].a.height * RAILING_END_SHARE } };
  if (last >= 1 && free(out[last].b)) out[last] = { ...out[last], b: { ...out[last].b, height: out[last].b.height * RAILING_END_SHARE } };
  return out;
}

/** A detour in a deck's outline up to this long, metres, that comes back to within this share
 * of it of where it left: a tooth between two ways' ends, not an edge anyone falls off. */
const KNOT_LENGTH = 3;
const KNOT_SHARE = 0.4;

/** `line` straight past every such tooth. A railing went round each, its posts all standing in
 * half a metre: a knot of steel on Klarabergsviadukten and three more bridges. */
export function withoutKnots(line: readonly RailingLinePoint[]): readonly RailingLinePoint[] {
  let kept: RailingLinePoint[] | null = null;
  for (let from = 0; from < line.length; from += 1) {
    kept?.push(line[from]);
    let past = from;
    let along = 0;
    for (let to = from + 1; to < line.length; to += 1) {
      along += hypot2(line[to].x - line[to - 1].x, line[to].z - line[to - 1].z);
      if (along > KNOT_LENGTH) break;
      if (to > from + 1 && hypot2(line[to].x - line[from].x, line[to].z - line[from].z) < along * KNOT_SHARE) past = to;
    }
    // Never the whole of a short line, nor an end other railings join at.
    if (past === from || past === line.length - 1) continue;
    kept ??= line.slice(0, from + 1);
    from = past - 1;
  }
  return kept ?? line;
}

/** A bridge's railing along lines (a deck sheet's outline, bridgeDecks.ts), as sections:
 * the line walk of buildLineRailingGeometryJob at SECTION_LENGTH, standing by `need`.
 * `dropAt` is how far down it is from a foot where the ground a lift is measured from has
 * been dug away: a street level with the grass either side, on a bridge over a motorway in
 * a cutting, had no railing five metres over the traffic. */
export function* lineRailingSectionsJob(
  lines: ReadonlyArray<readonly RailingLinePoint[]>,
  need: number,
  open: (x: number, y: number, z: number, joint: boolean) => boolean = () => false,
  dropAt?: (x: number, y: number, z: number) => number,
): Generator<void, RailingSection[], void> {
  const sections: RailingSection[] = [];
  for (const outline of lines) {
    if (outline.length < 2) continue;
    const line = withoutKnots(outline);
    const first = line[0];
    const last = line[line.length - 1];
    const joints = [first, last].filter((point) => point.joint);
    const shut = (x: number, y: number, z: number) =>
      open(x, y, z, joints.some((joint) => hypot2(joint.x - x, joint.z - z) < JOINT_REACH));
    const edge: EdgePoint[] = [];
    for (const { x, y, z, lift } of yield* smoothRunJob(line, SECTION_LENGTH)) {
      edge.push({ x, y, z, lift: Math.max(lift, dropAt?.(x, y, z) ?? 0) });
    }
    const samples = standWhereNeeded(edge, need);
    for (const sample of samples) {
      if (sample.height === 0) continue;
      if (lineSamplesSinceYield >= POSTS_PER_YIELD) {
        lineSamplesSinceYield = 0;
        yield;
      }
      lineSamplesSinceYield += 1;
      if (shut(sample.x, sample.y, sample.z)) sample.height = 0;
    }
    const standing = sectionsOf(upToOpenings(samples, shut));
    const closed = line.length > 2 && hypot2(first.x - last.x, first.z - last.z) < 1e-6;
    for (const run of runsOf(standing, closed)) {
      let length = 0;
      for (const { a, b } of run) length += hypot2(b.x - a.x, b.z - a.z);
      if (length >= MIN_RAILING_RUN) sections.push(...(closed && run.length === standing.length ? run : endsLowered(run, joints)));
    }
  }
  return sections;
}

/** A tall railing people walk beside, or a crash barrier. */
export type RailingStyle = 'railing' | 'guardrail';

/** How one bridge's railing looks: picked per bridge, so a bridge keeps its look. */
export interface RailingLook {
  style: RailingStyle;
  /** A tall railing's height, metres. A guardrail stands at its own fixed height. */
  height: number;
  /** Which of the paints a tall railing has (railingMeshes.ts). */
  tone: 0 | 1 | 2;
  /** A guardrail's beams: two on a motorway, one elsewhere. */
  beams: 1 | 2;
}

const RAILING_HEIGHTS: readonly [number, number] = [1.05, 1.2];

/** FNV-1a over the id, then a mulberry32 step per draw: the same bridge, the same look. */
function lookRandom(id: string): () => number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  let state = hash | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The mapped way a road id names, without the tile it was cut from and the piece of it this
 * is (maplibreProvider.ts builds ids as `maplibre:<layer>:<tile>:<feature>`, and a way split
 * at a junction or a seam takes a `:<n>` after that). Keyed on the id as it came, a bridge
 * over a tile seam had one railing on one side of the seam and another on the other.
 */
function lookKey(id: string): string {
  const way = /^maplibre:[^:]+:[^:]*:([^:]+)/.exec(id);
  return way ? `way:${way[1]}` : id;
}

/** A bridge's railing look, from its id and the kind of road it carries: a crash barrier
 * along a motorway or a trunk road, and everywhere people walk a tall one of steel. Both are
 * metal: leonel prefers it to the concrete parapets most streets had until 2026-12-27, and
 * the water and the city show through it. */
export function railingLookFor(id: string, kind: string): RailingLook {
  const random = lookRandom(lookKey(id));
  const style: RailingStyle = kind.startsWith('motorway') || kind.startsWith('trunk') ? 'guardrail' : 'railing';
  const height = RAILING_HEIGHTS[0] + (RAILING_HEIGHTS[1] - RAILING_HEIGHTS[0]) * random();
  const tone = Math.min(2, Math.floor(random() * 3)) as 0 | 1 | 2;
  return { style, height, tone, beams: kind.startsWith('motorway') ? 2 : 1 };
}

/** Galvanised steel: dark, fairly rough, and metallic enough to pick up the sky the way a
 * parapet does against water. Shared for the world's lifetime like the facade materials —
 * a rebuild reuses it rather than disposing and recreating one per snapshot. */
export function createRailingMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0x53575b, roughness: 0.55, metalness: 0.6 });
}
