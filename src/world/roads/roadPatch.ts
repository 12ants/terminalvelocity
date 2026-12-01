/**
 * A patch of road surface laid over the ground by hand: a fan of triangles about a centre,
 * cut wherever the ground bends under one of its edges. What the slab between two decks
 * (roadCorridors.ts) and a zebra crossing's plate (roadCrossings.ts) are built with; the
 * road surface itself is cut along the banks' contours instead (roadSurfaceMesh.ts).
 */
import * as THREE from 'three';

import { ROAD_LANES, roadPaint, type RoadLanes } from './roadStyle';
import type { LocalPoint, WorldRoad } from '@/world/types';

/** A fan of triangles from `centre` through `rim` in order, closed back to the first rim
 * point if `closed`. The fan, not its rim as a polygon: a planner rim can fold back over
 * itself, and the part drawn twice reads as outside to a parity test. */
export interface PavedFan {
  centre: LocalPoint;
  rim: readonly LocalPoint[];
  closed: boolean;
}

/** What laying a patch asks of the world it is laid in. */
export interface RoadPatchContext {
  /** Whether a drawn road is a flat ribbon on the ground within `reach` of `distanceAlong`
   * it: no deck, ramp or dig there. */
  flatAt(road: WorldRoad, distanceAlong: number, reach: number): boolean;
  /** Whether a road is drawn with the ground's surfaces rather than with the decks. */
  drawnOnGround(road: WorldRoad): boolean;
  /** A road's own surface height over flat ground: its class's step (roadSurfaceElevation). */
  baseElevation(road: WorldRoad): number;
  /** The height a patch's vertex lies at: `base` over flat ground, or clear of the landuse
   * mound it is on, the same rule the ribbons drape by. */
  surfaceAt(x: number, z: number, base: number): number;
  /** Where, as fractions of the way from (ax, az) to (bx, bz), the ground's slope changes
   * under a road at `base` (the contours drapeRoadPolyline puts a ribbon's vertices on),
   * pushed onto `out`: where a straight edge of a patch would cut through a bevel that
   * `surfaceAt` at its two ends knows nothing of. */
  groundBreaks(ax: number, az: number, bx: number, bz: number, base: number, out: number[]): void;
  /** Nothing is laid further than this from it: under the fog before the player can get
   * near, and replaced by the next build by then. */
  focus: { x: number; z: number; radius: number };
}

/** A slope change closer than this to either end of a patch edge, or to another one, is
 * left out: it would add a sliver for a bend too short to see. */
const BREAK_MARGIN = 0.05;

/** One rim point of a fan: x, z, the across coordinate its kerb grime and paint read, and
 * optionally its along coordinate (dash and line phase). */
export type PatchRimPoint = readonly [x: number, z: number, across: number, along?: number];

/**
 * A fan of triangles about `centre` through `rim` in order, each wound to face up whatever
 * order the rim went round in, with `aRoadUV` across set by the caller per rim vertex.
 *
 * Laid over the ground the way a ribbon is: every rim edge and every spoke from the centre
 * gets a vertex wherever the ground's slope changes under it (`groundBreaks`, the contours
 * drapeRoadPolyline puts a ribbon's vertices on), and each slice between two spokes is
 * zipped into a strip through those. A quarter of junctions straddle a landuse kerb, and a
 * fan laid only at its corners ran its long spokes straight through the kerb's bevel. A
 * contour crossing a slice lands as a vertex on each of its spokes, at different distances
 * out when it crosses at a slant, and the zip joins them by the ground rather than by the
 * distance: of the two ways it can step, the one whose new edge the ground stands less far
 * above at its middle. Between two contours the ground is a plane, so an edge along one
 * leaves none; a slice over level ground stays the one triangle it was.
 */
export class PatchBuilder {
  private readonly xs: number[] = [];
  private readonly ys: number[] = [];
  private readonly zs: number[] = [];
  private readonly across: number[] = [];
  private readonly along: number[] = [];
  /** Vertex indices in threes, each triangle wound to face up. */
  private readonly triangles: number[] = [];
  private readonly breaks: number[] = [];
  /** The fan as laid, for the paving. */
  paved: PavedFan = { centre: { x: 0, z: 0 }, rim: [], closed: false };

  constructor(
    private readonly context: Pick<RoadPatchContext, 'surfaceAt' | 'groundBreaks'>,
    private readonly base: number,
    private readonly halfWidth: number,
  ) {}

  private vertex(x: number, z: number, across: number, along: number): number {
    this.xs.push(x);
    this.ys.push(this.context.surfaceAt(x, z, this.base));
    this.zs.push(z);
    this.across.push(across);
    this.along.push(along);
    return this.xs.length - 1;
  }

  /** Where the ground bends between two points, as sorted fractions of the way, none
   * within BREAK_MARGIN of either end or of each other. */
  private breaksAlong(ax: number, az: number, bx: number, bz: number): number[] {
    const length = Math.hypot(bx - ax, bz - az);
    if (!(length > BREAK_MARGIN * 2)) return [];
    const found = this.breaks;
    found.length = 0;
    this.context.groundBreaks(ax, az, bx, bz, this.base, found);
    found.sort((p, q) => p - q);
    const kept: number[] = [];
    for (const t of found) {
      if (t * length < BREAK_MARGIN || (1 - t) * length < BREAK_MARGIN) continue;
      if (kept.length && (t - kept[kept.length - 1]) * length < BREAK_MARGIN) continue;
      kept.push(t);
    }
    return kept;
  }

  /** One triangle, wound to face up; nothing for a sliver with no area in plan. */
  private triangle(a: number, b: number, c: number): void {
    const { xs, zs } = this;
    // Twice the signed area in x/z; three's front face points up when it is negative.
    const area = (xs[b] - xs[a]) * (zs[c] - zs[a]) - (zs[b] - zs[a]) * (xs[c] - xs[a]);
    if (Math.abs(area) < 1e-6) return;
    if (area < 0) this.triangles.push(a, b, c);
    else this.triangles.push(a, c, b);
  }

  /** A fan about (cx, cz) through `rim`, closed if `closed`. `centre` is the across and along
   * coordinates of (cx, cz) itself: 0 for a junction's node, the middle of the quad for a
   * corridor's (roadCorridors.ts), whose lines are painted across it. */
  fan(cx: number, cz: number, rim: readonly PatchRimPoint[], closed: boolean, centre = { across: 0, along: 0 }): void {
    this.paved = { centre: { x: cx, z: cz }, rim: rim.map(([x, z]) => ({ x, z })), closed };
    // The rim, with a point wherever the ground bends along an edge of it.
    const points: PatchRimPoint[] = [];
    const edges = closed ? rim.length : rim.length - 1;
    for (let index = 0; index < rim.length; index += 1) {
      const [ax, az, aAcross, aAlong = 0] = rim[index];
      points.push(rim[index]);
      if (index >= edges) continue;
      const [bx, bz, bAcross, bAlong = 0] = rim[(index + 1) % rim.length];
      for (const t of this.breaksAlong(ax, az, bx, bz)) {
        points.push([ax + (bx - ax) * t, az + (bz - az) * t, aAcross + (bAcross - aAcross) * t, aAlong + (bAlong - aAlong) * t]);
      }
    }
    // Each spoke with a vertex at its own bends, shared by the two slices either side of it.
    const middle = this.vertex(cx, cz, centre.across, centre.along);
    const spokes = points.map(([x, z, across, along = 0]) => {
      const vertices = [middle];
      for (const t of this.breaksAlong(cx, cz, x, z)) {
        vertices.push(this.vertex(
          cx + (x - cx) * t, cz + (z - cz) * t,
          centre.across + (across - centre.across) * t, centre.along + (along - centre.along) * t,
        ));
      }
      vertices.push(this.vertex(x, z, across, along));
      return vertices;
    });
    /** How far the ground stands above the straight edge between two vertices, at its middle. */
    const shortfall = (a: number, b: number) => {
      const ground = this.context.surfaceAt((this.xs[a] + this.xs[b]) / 2, (this.zs[a] + this.zs[b]) / 2, this.base);
      return ground - (this.ys[a] + this.ys[b]) / 2;
    };
    // One slice per edge of the rim as densified, not as given: counted from the given rim,
    // a fan whose rim crossed a contour lost its last slices, a hole per break.
    const slices = closed ? points.length : points.length - 1;
    for (let index = 0; index < slices; index += 1) {
      const left = spokes[index];
      const right = spokes[(index + 1) % points.length];
      // Both spokes start at the centre: the first triangle takes a step out along each.
      this.triangle(middle, left[1], right[1]);
      let l = 1;
      let r = 1;
      while (l < left.length - 1 || r < right.length - 1) {
        const stepLeft = r >= right.length - 1
          || (l < left.length - 1 && shortfall(left[l + 1], right[r]) <= shortfall(left[l], right[r + 1]));
        if (stepLeft) {
          this.triangle(left[l], left[l + 1], right[r]);
          l += 1;
        } else {
          this.triangle(left[l], right[r + 1], right[r]);
          r += 1;
        }
      }
    }
  }

  /** How far the vertices laid so far rise above the lowest of them. */
  relief(): number {
    let low = Infinity;
    let high = -Infinity;
    for (const y of this.ys) {
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
    return this.ys.length ? high - low : 0;
  }

  /** Whether (x, z) is on the patch, seen from above. */
  covers(x: number, z: number): boolean {
    const { xs, zs, triangles } = this;
    for (let at = 0; at < triangles.length; at += 3) {
      const a = triangles[at];
      const b = triangles[at + 1];
      const c = triangles[at + 2];
      const d1 = (x - xs[b]) * (zs[a] - zs[b]) - (xs[a] - xs[b]) * (z - zs[b]);
      const d2 = (x - xs[c]) * (zs[b] - zs[c]) - (xs[b] - xs[c]) * (z - zs[c]);
      const d3 = (x - xs[a]) * (zs[c] - zs[a]) - (xs[c] - xs[a]) * (z - zs[a]);
      if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
    }
    return false;
  }

  /** Patches carry no paint by default: see the module comment. */
  geometry(paintWeight = 0, lanes: RoadLanes = ROAD_LANES.style): THREE.BufferGeometry | null {
    if (!this.triangles.length) return null;
    const count = this.xs.length;
    const positions = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 3);
    const sides = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      positions.set([this.xs[index], this.ys[index], this.zs[index]], index * 3);
      // The along coordinate (0 on a junction, where nothing is dashed), the across
      // coordinate the kerb grime reads, and fully opaque.
      uvs.set([this.along[index], this.across[index], 1], index * 3);
      // No camber: a junction is a flat plate, not a crowned carriageway.
      sides.set([0, this.halfWidth, 0], index * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aRoadUV', new THREE.BufferAttribute(uvs, 3));
    geometry.setAttribute('aRoadSide', new THREE.BufferAttribute(sides, 3));
    geometry.setAttribute('aRoadPaint', new THREE.BufferAttribute(roadPaint(count, paintWeight, lanes), 3));
    geometry.setIndex(this.triangles);
    geometry.computeVertexNormals();
    return geometry;
  }
}

