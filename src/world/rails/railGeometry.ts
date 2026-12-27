/**
 * Track from the rail lines (WorldData.railways): a ballast bed, two rails on sleepers, a
 * tram's rails set into the street, and a deck under a line lifted over what it crosses.
 *
 * Built in the world's own heights, sampled every STATION_STEP along each line: on the
 * ground under it where it has no profile, on its profile where grade separation lifted or
 * dug it (railStyle.ts's railAsRoad). The bed stands BED_HEIGHT proud of the ground, which
 * covers the few centimetres the ground can bulge between two stations on the 8 m elevation
 * grid, so it is not cut onto the lattice as a road is.
 */
import * as THREE from 'three';
import { hasBallastBed, railCorridorWidth, railGauge, sleeperLength } from './railStyle';
import { applyGroundSurfacePull, withGroundSurfacePull } from '@/world/render/depthBias';
import { mergeGeometriesJob } from '@/world/render/mergeGeometriesJob';
import type { ElevationSampler } from '@/world/terrain/elevation';
import { drapeOnLatticeJob, type LatticeDrapeOptions } from '@/world/terrain/latticeDrape';
import { sampleRoadElevation, sampleRoadLift, type RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import type { LocalPoint, WorldRailway } from '@/world/types';

/** Metres between the points a line is laid through: over a 4 m chord a curve of 200 m
 * radius strays a centimetre, and a city's worth of track at 2 m was 75 000 stations. */
const STATION_STEP = 4;
export const SLEEPER_SPACING = 0.65;
export const BED_HEIGHT = 0.12;
const SLEEPER_HEIGHT = 0.14;
const SLEEPER_WIDTH = 0.26;
const RAIL_WIDTH = 0.07;
const RAIL_HEIGHT = 0.15;
/** Rails set into a road: how far a groove's lip stands over the line's base where nothing is
 * known of the street, and over the street's own top where it is. The first alone put every
 * rail 2 mm under the asphalt, which is 42 mm over the ground. */
const EMBEDDED_LIFT = 0.05;
const EMBEDDED_CLEARANCE = 0.012;
/** A set rail across, metres from its middle, negative toward the middle of the track: the groove
 * the wheels' flanges run in, and the head they roll on. */
const EMBEDDED_GROOVE = [-0.075, -0.03] as const;
const EMBEDDED_HEAD = [-0.03, 0.04] as const;
/** The strip a set rail is drawn on reaches this far past it either side, for the shader to
 * soften it over a pixel: at its own width it broke into dots thirty metres off. */
const EMBEDDED_MARGIN = 0.12;
/** Metres from the middle of its rail, an embedded vertex's, as EMBEDDED_GROOVE counts them. */
export const RAIL_SIDE_ATTRIBUTE = 'aRailSide';
/** Lifted this far over its own grade, a line stands on a deck. */
const DECK_MIN_LIFT = 0.5;
export const RAIL_DECK_THICKNESS = 0.6;
/** Stations and sleepers laid between yields: a long line through a yard is thousands of
 * each, and counted by the line, eight of them were the longest slice of a build. */
const WORK_PER_YIELD = 600;

/**
 * How far over a line's base (its profile, or the ground) the top of its rails stands: on
 * the bed, a sleeper and a rail; in the street, the groove's lip. What a train's wheels are
 * set on, from the same numbers the track is built from.
 */
export function railHeadLift(kind: string): number {
  return hasBallastBed(kind) ? BED_HEIGHT + SLEEPER_HEIGHT + RAIL_HEIGHT : EMBEDDED_LIFT;
}

export interface RailGeometryContext {
  /** The line's profile, where grade separation reached it. */
  profileOf(rail: WorldRailway): RoadElevationProfile | undefined;
  /** The ground at (x, z), in the world's own heights. */
  groundAt(x: number, z: number): number;
  /** A carriageway lies here: a level crossing, where the rails are set into the road. */
  onCarriageway(x: number, z: number): boolean;
  /**
   * The top of the street at (x, z) for a line whose base is at `base` there, and whether that
   * is the ground's street rather than a deck's, or null off them all. Rails set into a road
   * lie on this: the line has heights of its own, a few centimetres off the asphalt's.
   */
  streetTop?(x: number, z: number, base: number): { height: number; onGround: boolean } | null;
  /** The ground's grid, which set rails lying on it are cut along as the asphalt is: laid
   * straight between two stations they went under every rise between them. */
  lattice?: { sampler: ElevationSampler; within?: LatticeDrapeOptions['within'] };
  /** Nothing of the line is drawn here: inside a tunnel past its mouth. */
  skip(rail: WorldRailway, x: number, z: number): boolean;
  /** Sleepers are drawn within this of the point only: past it they are under a pixel. */
  detail: { x: number; z: number; radius: number };
  /** Steel rail strips reach this far from `detail` (defaults to `detail.radius`): lets
   * steel rails extend past dense sleeper reach without multiplying sleeper instances. */
  railReach?: number;
  /**
   * Which part to build: the bed and the decks under it, which go with the ground and are
   * built with it, or the rails and sleepers on it, which are the street layer's and follow
   * the player as lamps and pavements do (only within `detail` then). Both by default.
   */
  draw?: 'all' | 'bed' | 'detail';
}

export interface RailSleeper {
  x: number;
  y: number;
  z: number;
  /** atan2(dx, dz) of the line here. */
  yaw: number;
  length: number;
}

/** A stretch of line on a deck, for its piers and colliders. */
export interface RailDeck {
  railId: string;
  points: LocalPoint[];
  /** The deck's top: the bed's foot. */
  elevations: number[];
  width: number;
}

export interface RailGeometry {
  bed: THREE.BufferGeometry | null;
  rails: THREE.BufferGeometry | null;
  /** Rails set into a road: a tram's, and any line's across a level crossing. */
  embedded: THREE.BufferGeometry | null;
  decks: THREE.BufferGeometry | null;
  sleepers: RailSleeper[];
  deckSpans: RailDeck[];
}

interface Station {
  along: number;
  x: number;
  z: number;
  /** Unit direction of the line. */
  dx: number;
  dz: number;
  /** The bed's foot: the ground, or the line's profile. */
  base: number;
  skipped: boolean;
  crossing: boolean;
  lifted: boolean;
}

/**
 * Quads written straight into typed arrays, each with its face's normal. Into JS arrays and
 * converted at the end, with the normals computed then, finishing a city's track was one
 * slice of 300 ms; this way finishing is a view on what is already there.
 */
const QUAD_SLOTS = [0, 1, 2, 0, 2, 3];

class Builder {
  private positions = new Float32Array(3 * 6 * 64);
  private normals = new Float32Array(3 * 6 * 64);
  private length = 0;
  private readonly sides: number[] = [];
  private readonly ab = new THREE.Vector3();
  private readonly ac = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();

  /** A quad, wound so its normal points up when `up` (down when not), or as given when null. */
  quad(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, up: boolean | null): void {
    let quad = [a, b, c, d];
    if (up !== null) {
      const normalY = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
      if ((normalY > 0) !== up) quad = [a, d, c, b];
    }
    this.normal.crossVectors(this.ab.subVectors(quad[1], quad[0]), this.ac.subVectors(quad[2], quad[0])).normalize();
    if (this.length + 18 > this.positions.length) {
      const grown = new Float32Array(this.positions.length * 2);
      grown.set(this.positions);
      this.positions = grown;
      const grownNormals = new Float32Array(this.normals.length * 2);
      grownNormals.set(this.normals);
      this.normals = grownNormals;
    }
    for (const slot of QUAD_SLOTS) {
      const point = quad[slot];
      this.positions[this.length] = point.x;
      this.positions[this.length + 1] = point.y;
      this.positions[this.length + 2] = point.z;
      this.normals[this.length] = this.normal.x;
      this.normals[this.length + 1] = this.normal.y;
      this.normals[this.length + 2] = this.normal.z;
      this.length += 3;
    }
  }

  /** A quad of the ground's kind with each corner's distance from the middle of its rail. */
  strip(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, inner: number, outer: number): void {
    const flipped = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) <= 0;
    const sides = flipped ? [inner, inner, outer, outer] : [inner, outer, outer, inner];
    this.quad(a, b, c, d, true);
    for (const slot of QUAD_SLOTS) this.sides.push(sides[slot]);
  }

  build(): THREE.BufferGeometry | null {
    if (!this.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions.subarray(0, this.length), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(this.normals.subarray(0, this.length), 3));
    if (this.sides.length) geometry.setAttribute(RAIL_SIDE_ATTRIBUTE, new THREE.BufferAttribute(new Float32Array(this.sides), 1));
    return geometry;
  }
}

function cumulative(points: readonly LocalPoint[]): number[] {
  const result = [0];
  for (let index = 1; index < points.length; index += 1) {
    result.push(result[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
  }
  return result;
}

/**
 * Where `along` the polyline lies, and its direction there, asked in increasing `along`: the
 * walker keeps its segment. Searched from the first vertex every time, a long line through a
 * yard cost its vertices times its stations, the longest slice of a central build.
 */
function walker(points: readonly LocalPoint[], distances: readonly number[]) {
  let segment = 0;
  return (along: number) => {
    if (along < distances[segment]) segment = 0;
    while (segment < points.length - 2 && distances[segment + 1] < along) segment += 1;
    return pointOn(points, distances, segment, along);
  };
}

function pointOn(points: readonly LocalPoint[], distances: readonly number[], segment: number, along: number) {
  const a = points[segment];
  const b = points[segment + 1];
  const span = distances[segment + 1] - distances[segment];
  const t = span > 1e-9 ? Math.min(1, Math.max(0, (along - distances[segment]) / span)) : 0;
  const length = span || 1;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length };
}

/** Four corners, reused by every quad: the builder copies them out before the next. A new
 * vector per corner was millions a central build, and the collector's pauses with them. */
const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
let corner = 0;
const at = (station: Station, across: number, y: number) => {
  const out = corners[corner];
  corner = (corner + 1) % corners.length;
  return out.set(station.x - station.dz * across, y, station.z + station.dx * across);
};

export function* buildRailGeometryJob(rails: readonly WorldRailway[], context: RailGeometryContext): Generator<void, RailGeometry, void> {
  const bed = new Builder();
  const steel = new Builder();
  const embedded = new Builder();
  const embeddedRaised = new Builder();
  const decks = new Builder();
  const sleepers: RailSleeper[] = [];
  const deckSpans: RailDeck[] = [];
  const reachSq = context.detail.radius ** 2;
  const railRadius = Math.max(context.detail.radius, context.railReach ?? context.detail.radius);
  const railReachSq = railRadius ** 2;
  const wantBed = context.draw !== 'detail';
  const wantDetail = context.draw !== 'bed';
  /** Past this, the detail pass has nothing to draw: it is asked round the player on every
   * street rebuild, and a line's far stations are not worth asking the ground about. */
  const detailOnlySq = (railRadius + STATION_STEP * 2) ** 2;
  let work = 0;
  /** What a set rail lies at `across` a station: the street's top, or its line's own base. */
  const setHeight = (station: Station, across: number): { height: number; onGround: boolean } => {
    const top = context.streetTop?.(station.x - station.dz * across, station.z + station.dx * across, station.base);
    return top ? { height: top.height + EMBEDDED_CLEARANCE, onGround: top.onGround }
      : { height: station.base + EMBEDDED_LIFT, onGround: false };
  };

  for (let lineIndex = 0; lineIndex < rails.length; lineIndex += 1) {
    if (work > WORK_PER_YIELD) {
      work = 0;
      yield;
    }
    const rail = rails[lineIndex];
    if (rail.points.length < 2) continue;
    const distances = cumulative(rail.points);
    const length = distances[distances.length - 1];
    if (!(length > 0)) continue;
    const profile = context.profileOf(rail);
    const bedded = hasBallastBed(rail.kind);
    const half = railCorridorWidth(rail.kind) / 2;
    const bedTopHalf = Math.min(half, sleeperLength(rail.kind) / 2 + 0.2);
    const gaugeHalf = railGauge(rail.kind) / 2;

    const stationPoint = walker(rail.points, distances);
    const stationAt = (along: number): Station => {
      const point = stationPoint(along);
      if (!wantBed && (point.x - context.detail.x) ** 2 + (point.z - context.detail.z) ** 2 > detailOnlySq) {
        return { along, ...point, base: 0, skipped: true, crossing: false, lifted: false };
      }
      const lifted = !!profile && (rail.structure === 'bridge' || sampleRoadLift(profile, along, 0) > DECK_MIN_LIFT);
      return {
        along,
        ...point,
        base: profile ? sampleRoadElevation(profile, along) : context.groundAt(point.x, point.z),
        skipped: context.skip(rail, point.x, point.z),
        crossing: bedded && !lifted && context.onCarriageway(point.x, point.z),
        lifted,
      };
    };
    const stations: Station[] = [];
    for (let along = 0; along < length; along += STATION_STEP) {
      stations.push(stationAt(along));
      work += 1;
      if (work > WORK_PER_YIELD) {
        work = 0;
        yield;
      }
    }
    stations.push(stationAt(length));

    let span: RailDeck | null = null;
    for (const station of wantBed ? stations : []) {
      if (station.lifted && !station.skipped) {
        if (!span) {
          span = { railId: rail.id, points: [], elevations: [], width: half * 2 };
          deckSpans.push(span);
        }
        span.points.push({ x: station.x, z: station.z });
        span.elevations.push(station.base);
      } else {
        span = null;
      }
    }

    for (let index = 1; index < stations.length; index += 1) {
      const a = stations[index - 1];
      const b = stations[index];
      if (a.skipped || b.skipped) continue;
      const onBed = bedded && !a.crossing && !b.crossing;
      const distSq = ((a.x + b.x) / 2 - context.detail.x) ** 2 + ((a.z + b.z) / 2 - context.detail.z) ** 2;
      const near = distSq <= reachSq;
      const nearRail = distSq <= railReachSq;
      if (onBed && !near && wantBed) {
        // Past the street's reach the track is a strip of stones a few pixels wide: one flat
        // quad, and no rails. Drawn whole there, the lines in range of a central build were
        // more triangles than all its roads.
        const topA = a.base + BED_HEIGHT;
        const topB = b.base + BED_HEIGHT;
        bed.quad(at(a, -half, topA), at(a, half, topA), at(b, half, topB), at(b, -half, topB), true);
      } else if (onBed && near && wantBed) {
        const topA = a.base + BED_HEIGHT;
        const topB = b.base + BED_HEIGHT;
        bed.quad(at(a, -bedTopHalf, topA), at(a, bedTopHalf, topA), at(b, bedTopHalf, topB), at(b, -bedTopHalf, topB), true);
        for (const side of [-1, 1]) {
          bed.quad(at(a, side * bedTopHalf, topA), at(a, side * half, a.base), at(b, side * half, b.base), at(b, side * bedTopHalf, topB), true);
        }
      }
      if (onBed && nearRail && wantDetail) {
        const railA = a.base + BED_HEIGHT + SLEEPER_HEIGHT;
        const railB = b.base + BED_HEIGHT + SLEEPER_HEIGHT;
        for (const side of [-1, 1]) {
          const inner = side * gaugeHalf - RAIL_WIDTH / 2;
          const outer = side * gaugeHalf + RAIL_WIDTH / 2;
          steel.quad(at(a, inner, railA + RAIL_HEIGHT), at(a, outer, railA + RAIL_HEIGHT), at(b, outer, railB + RAIL_HEIGHT), at(b, inner, railB + RAIL_HEIGHT), true);
          for (const edge of [inner, outer]) {
            steel.quad(at(a, edge, railA), at(a, edge, railA + RAIL_HEIGHT), at(b, edge, railB + RAIL_HEIGHT), at(b, edge, railB), null);
          }
        }
      } else if (!onBed && ((!bedded && (wantBed || wantDetail)) || (wantDetail && nearRail))) {
        // In the street: a tram's whole way (emitted in the bed surface pass too so trams
        // carry on to the fog instead of stopping at detail reach) and a line's level crossing.
        for (const side of [-1, 1]) {
          const reach = EMBEDDED_HEAD[1] + EMBEDDED_MARGIN;
          const inner = side * gaugeHalf - reach;
          const outer = side * gaugeHalf + reach;
          const tops = [setHeight(a, inner), setHeight(a, outer), setHeight(b, outer), setHeight(b, inner)];
          const onGround = !a.lifted && !b.lifted && tops.every((top) => top.onGround);
          (onGround ? embedded : embeddedRaised).strip(
            at(a, inner, tops[0].height), at(a, outer, tops[1].height), at(b, outer, tops[2].height), at(b, inner, tops[3].height), -reach * side, reach * side,
          );
        }
        work += 1;
      }
      if (wantBed && a.lifted && b.lifted) {
        const underA = a.base - RAIL_DECK_THICKNESS;
        const underB = b.base - RAIL_DECK_THICKNESS;
        decks.quad(at(a, -half, underA), at(a, half, underA), at(b, half, underB), at(b, -half, underB), false);
        for (const side of [-1, 1]) {
          decks.quad(at(a, side * half, underA), at(a, side * half, a.base), at(b, side * half, b.base), at(b, side * half, underB), null);
        }
      }
    }

    if (!bedded || !wantDetail) continue;
    const sleeperPoint = walker(rail.points, distances);
    for (let along = SLEEPER_SPACING / 2; along < length; along += SLEEPER_SPACING) {
      work += 1;
      if (work > WORK_PER_YIELD) {
        work = 0;
        yield;
      }
      const point = sleeperPoint(along);
      if ((point.x - context.detail.x) ** 2 + (point.z - context.detail.z) ** 2 > reachSq) continue;
      if (context.skip(rail, point.x, point.z)) continue;
      const lifted = !!profile && (rail.structure === 'bridge' || sampleRoadLift(profile, along, 0) > DECK_MIN_LIFT);
      if (!lifted && context.onCarriageway(point.x, point.z)) continue;
      const base = profile ? sampleRoadElevation(profile, along) : context.groundAt(point.x, point.z);
      sleepers.push({
        x: point.x,
        y: base + BED_HEIGHT + SLEEPER_HEIGHT / 2,
        z: point.z,
        yaw: Math.atan2(point.dx, point.dz),
        length: sleeperLength(rail.kind),
      });
    }
  }

  yield;
  const ground = embedded.build();
  const raised = embeddedRaised.build();
  let set = ground;
  if (ground && context.lattice) {
    set = yield* drapeOnLatticeJob(ground, context.lattice.sampler, { absolute: true, within: context.lattice.within });
    ground.dispose();
  }
  if (set && raised) {
    const parts = [set.index ? set.toNonIndexed() : set, raised];
    set = yield* mergeGeometriesJob(parts);
    for (const part of parts) part.dispose();
  }
  return {
    bed: bed.build(),
    rails: steel.build(),
    embedded: set ?? raised,
    decks: decks.build(),
    sleepers,
    deckSpans: deckSpans.filter((deck) => deck.points.length >= 2),
  };
}

export function buildRailGeometry(rails: readonly WorldRailway[], context: RailGeometryContext): RailGeometry {
  const job = buildRailGeometryJob(rails, context);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const BALLAST_COLOR = 0x7a756d;
const STEEL_COLOR = 0x5d6064;
const SLEEPER_COLOR = 0x8f8b84;
const DECK_COLOR = 0x9b978e;
/** Polished by the wheels, so paler than the asphalt; with its groove it still tells as a line
 * from where the two are under a pixel. One dark grey, it was the asphalt's own in the sun. */
const EMBEDDED_COLOR = 0x94979a;
const GROOVE_SHADE = 0.12;

/**
 * A set rail's material: in the see-through pass with the asphalt, where the render order
 * (EMBEDDED_RAIL_RENDER_ORDER) lays it over that. As an opaque surface it was drawn before
 * every street, and the street over it wherever the two depths came out the wrong way round.
 * Covers as much of each pixel as the rail does, as road paint does.
 */
function softenedRail(material: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const before = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    before(shader, renderer);
    shader.vertexShader = `attribute float ${RAIL_SIDE_ATTRIBUTE};\nvarying float vRailSide;\n${shader.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n  vRailSide = ${RAIL_SIDE_ATTRIBUTE};`)}`;
    const covered = ([from, to]: readonly [number, number]) => (
      `( clamp( vRailSide + railPixel, ${from.toFixed(4)}, ${to.toFixed(4)} ) - clamp( vRailSide - railPixel, ${from.toFixed(4)}, ${to.toFixed(4)} ) ) / ( 2.0 * railPixel )`);
    shader.fragmentShader = `varying float vRailSide;\n${withGroundSurfacePull(shader.fragmentShader)
      .replace('#include <color_fragment>', `#include <color_fragment>
  float railPixel = max( fwidth( vRailSide ), 1e-4 );
  float railHead = ${covered(EMBEDDED_HEAD)};
  float railGroove = ${covered(EMBEDDED_GROOVE)};
  diffuseColor.a *= railHead + railGroove;
  diffuseColor.rgb *= mix( ${GROOVE_SHADE.toFixed(2)}, 1.0, railHead / max( railHead + railGroove, 1e-4 ) );`)}`;
  };
  material.customProgramCacheKey = () => `${key()}|embeddedRail`;
  return material;
}

/** A fresh material per call: a build owns and disposes its own. */
export function createRailMaterial(kind: 'bed' | 'rails' | 'embedded' | 'deck'): THREE.MeshStandardMaterial {
  switch (kind) {
    case 'bed':
      return applyGroundSurfacePull(new THREE.MeshStandardMaterial({ color: BALLAST_COLOR, roughness: 1 }));
    case 'rails':
      // Both faces: a rail's sides are wound as they come, and seen from either.
      return applyGroundSurfacePull(new THREE.MeshStandardMaterial({ color: STEEL_COLOR, roughness: 0.45, metalness: 0.6, side: THREE.DoubleSide }));
    case 'embedded':
      return softenedRail(new THREE.MeshStandardMaterial({
        color: EMBEDDED_COLOR, roughness: 0.5, metalness: 0.4, transparent: true, depthWrite: false,
      }));
    case 'deck':
      return new THREE.MeshStandardMaterial({ color: DECK_COLOR, roughness: 0.92, side: THREE.DoubleSide });
  }
}

/** The sleepers as one instanced mesh, or null with none. */
export function createSleeperMesh(sleepers: readonly RailSleeper[]): THREE.InstancedMesh | null {
  if (!sleepers.length) return null;
  const mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, SLEEPER_HEIGHT, SLEEPER_WIDTH),
    applyGroundSurfacePull(new THREE.MeshStandardMaterial({ color: SLEEPER_COLOR, roughness: 0.9 })),
    sleepers.length,
  );
  const matrix = new THREE.Matrix4();
  const rotation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const scale = new THREE.Vector3();
  const position = new THREE.Vector3();
  sleepers.forEach((sleeper, index) => {
    // Across the line: the box's length is its x, turned to the line's heading.
    rotation.setFromAxisAngle(up, sleeper.yaw);
    matrix.compose(position.set(sleeper.x, sleeper.y, sleeper.z), rotation, scale.set(sleeper.length, 1, 1));
    mesh.setMatrixAt(index, matrix);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}
