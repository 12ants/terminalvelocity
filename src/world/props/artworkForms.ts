/**
 * The shapes a generated sculpture can take (artworks.ts chooses which stands where).
 *
 * Every form rolls its own proportions first and only then looks at the complexity, so the
 * three levels are the same sculpture: Simple is its masses in a few dozen facets, Detailed
 * rounds them and adds the second material, Intricate adds the ornament (studs, ribs,
 * folds, braided strands). Nothing a level adds may reach outside the plan, which is what
 * the colliders and the pavement around it were given.
 */
import * as THREE from 'three';

import type { ArtworkComplexity } from '@/world/render/renderOptions';
import { stableNumber } from '@/world/terrain/terrain';

/** Deterministic 0..1 from a text. stableNumber alone moves a 256th for a change of the last
 * letter, so "w1", "w2" and "w3" came out as one number: its bits are stirred here. */
export function rollFrom(text: string): number {
  let hash = Math.floor(stableNumber(text) * 4_294_967_296) | 0;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4_294_967_296;
}

export const ARTWORK_FORMS = [
  'totem', 'twist', 'knot', 'rings', 'figure', 'animal',
  'biomorph', 'blades', 'arch', 'crystals', 'lattice', 'ribbon',
] as const;
export type ArtworkForm = (typeof ARTWORK_FORMS)[number];

/** 0 Simple, 1 Detailed, 2 Intricate: an index, since most of what a level changes is a
 * count picked from three. */
type Level = 0 | 1 | 2;
const LEVELS: Readonly<Record<Exclude<ArtworkComplexity, 'off'>, Level>> = { simple: 0, detailed: 1, intricate: 2 };

/** One material: its colour, how rough it is and how metallic. */
interface Finish { color: number; roughness: number; metalness: number }

const BRONZE: Finish = { color: 0x6b5233, roughness: 0.45, metalness: 0.7 };
const PATINA: Finish = { color: 0x5f8a78, roughness: 0.75, metalness: 0.25 };
const CORTEN: Finish = { color: 0x8a4a28, roughness: 0.9, metalness: 0.15 };
const STEEL: Finish = { color: 0xc3cacf, roughness: 0.25, metalness: 0.85 };
const GRANITE: Finish = { color: 0x8d8a86, roughness: 0.88, metalness: 0 };
const RED_GRANITE: Finish = { color: 0x9a7568, roughness: 0.82, metalness: 0 };
const DIABASE: Finish = { color: 0x35383b, roughness: 0.4, metalness: 0 };
const MARBLE: Finish = { color: 0xdedad0, roughness: 0.55, metalness: 0 };
const GILT: Finish = { color: 0xd6a73c, roughness: 0.3, metalness: 0.8 };
const paint = (color: number): Finish => ({ color, roughness: 0.5, metalness: 0 });

/** Main material and accent. Cast work is mostly bronze and stone, abstract work as often
 * painted or welded, so each has its own list. */
const CAST: ReadonlyArray<readonly [Finish, Finish]> = [
  [BRONZE, GILT], [PATINA, BRONZE], [GRANITE, BRONZE], [MARBLE, GILT], [DIABASE, STEEL], [BRONZE, PATINA],
];
const WELDED: ReadonlyArray<readonly [Finish, Finish]> = [
  [CORTEN, STEEL], [STEEL, paint(0xc23b2c)], [paint(0xc7402d), DIABASE], [paint(0x2f62a3), paint(0xe2b63a)],
  [paint(0xe0a92e), DIABASE], [STEEL, GILT], [PATINA, GILT], [paint(0x3f7f6a), MARBLE],
];
const PLINTHS: readonly Finish[] = [GRANITE, GRANITE, RED_GRANITE, DIABASE, MARBLE];
const CAST_FORMS: ReadonlySet<ArtworkForm> = new Set(['totem', 'figure', 'animal', 'biomorph', 'crystals']);

export interface SculptedArtwork {
  /** Three vertices a triangle, unindexed: facets and smooth skin in one buffer. */
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  /** Roughness and metalness a vertex. */
  finish: Float32Array;
}

type Vec = readonly [number, number, number];

/** Collects parts, transformed and coloured, into one unindexed buffer. */
class Studio {
  private capacity = 3_072;
  count = 0;
  position = new Float32Array(this.capacity * 3);
  normal = new Float32Array(this.capacity * 3);
  color = new Float32Array(this.capacity * 3);
  finish = new Float32Array(this.capacity * 2);

  private reserve(more: number): void {
    if (this.count + more <= this.capacity) return;
    while (this.count + more > this.capacity) this.capacity *= 2;
    const grow = (from: Float32Array, size: number) => {
      const to = new Float32Array(this.capacity * size);
      to.set(from);
      return to;
    };
    this.position = grow(this.position, 3);
    this.normal = grow(this.normal, 3);
    this.color = grow(this.color, 3);
    this.finish = grow(this.finish, 2);
  }

  /** Adds `geometry` and disposes it. `facets` gives each triangle its own flat normal. */
  add(geometry: THREE.BufferGeometry, finish: Finish, matrix?: THREE.Matrix4, facets = false): void {
    if (matrix) geometry.applyMatrix4(matrix);
    const position = geometry.getAttribute('position').array;
    const normal = geometry.getAttribute('normal').array;
    const index = geometry.index?.array;
    const corners = index ? index.length : position.length / 3;
    this.reserve(corners);
    _color.setHex(finish.color);
    for (let corner = 0; corner < corners; corner += 1) {
      const from = (index ? index[corner] : corner) * 3;
      const to = (this.count + corner) * 3;
      for (let axis = 0; axis < 3; axis += 1) {
        this.position[to + axis] = position[from + axis];
        this.normal[to + axis] = normal[from + axis];
      }
      this.color[to] = _color.r;
      this.color[to + 1] = _color.g;
      this.color[to + 2] = _color.b;
      this.finish[(this.count + corner) * 2] = finish.roughness;
      this.finish[(this.count + corner) * 2 + 1] = finish.metalness;
    }
    if (facets) flatten(this.position, this.normal, this.count, corners);
    this.count += corners;
    geometry.dispose();
  }

  ball(at: Vec, radius: Vec | number, finish: Finish, segments: number): void {
    const [rx, ry, rz] = typeof radius === 'number' ? [radius, radius, radius] : radius;
    this.add(
      new THREE.SphereGeometry(1, segments, Math.max(4, Math.round(segments * 0.65))),
      finish,
      new THREE.Matrix4().makeScale(rx, ry, rz).setPosition(at[0], at[1], at[2]),
      segments < 8,
    );
  }

  /** A straight limb between two points, tapering. */
  limb(from: Vec, to: Vec, start: number, end: number, finish: Finish, segments: number): void {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const length = a.distanceTo(b);
    if (length < 1e-6) return;
    const turn = new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).divideScalar(length));
    this.add(
      new THREE.CylinderGeometry(end, start, length, segments, 1, false),
      finish,
      new THREE.Matrix4().compose(a.add(b).multiplyScalar(0.5), turn, ONE),
      segments < 8,
    );
  }
}

/** Gives each triangle of `count` vertices from `first` the normal of its own plane. */
function flatten(position: Float32Array, normal: Float32Array, first: number, count: number): void {
  for (let at = first * 3; at < (first + count) * 3; at += 9) {
    const ax = position[at + 3] - position[at];
    const ay = position[at + 4] - position[at + 1];
    const az = position[at + 5] - position[at + 2];
    const bx = position[at + 6] - position[at];
    const by = position[at + 7] - position[at + 1];
    const bz = position[at + 8] - position[at + 2];
    const x = ay * bz - az * by;
    const y = az * bx - ax * bz;
    const z = ax * by - ay * bx;
    const length = Math.hypot(x, y, z) || 1;
    for (let corner = 0; corner < 9; corner += 3) {
      normal[at + corner] = x / length;
      normal[at + corner + 1] = y / length;
      normal[at + corner + 2] = z / length;
    }
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const TAU = Math.PI * 2;
const _color = new THREE.Color();

/**
 * A skin drawn along a path: `section` is the outline's distance out from the path in each
 * direction round it, `at` the way along. The frame is carried along the path rather than
 * worked out afresh at each point, which would flip it over wherever the path bends past
 * vertical. A `closed` path has its leftover turn spread along it so the ends meet.
 */
function sweep(
  path: (t: number) => THREE.Vector3,
  section: (t: number, angle: number) => { u: number; v: number },
  along: number,
  around: number,
  closed = false,
  /** Half a turn on a closed ribbon: the last ring joins the first one side on. */
  shift = 0,
  /** The frame's first axis, for a path whose parts are swept apart and must line up. */
  acrossAt?: (t: number) => THREE.Vector3,
): THREE.BufferGeometry {
  const points = Array.from({ length: along + 1 }, (_value, index) => path(index / along));
  const tangents = points.map((_point, index) => {
    const before = points[index === 0 ? (closed ? along - 1 : 0) : index - 1];
    const after = points[index === along ? (closed ? 1 : along) : index + 1];
    return after.clone().sub(before).normalize();
  });
  const first = new THREE.Vector3(1, 0, 0);
  if (Math.abs(tangents[0].x) > 0.9) first.set(0, 0, 1);
  const across = [first.addScaledVector(tangents[0], -first.dot(tangents[0])).normalize()];
  const turn = new THREE.Quaternion();
  for (let index = 1; index <= along; index += 1) {
    turn.setFromUnitVectors(tangents[index - 1], tangents[index]);
    across.push(across[index - 1].clone().applyQuaternion(turn).normalize());
  }
  if (acrossAt) {
    across.forEach((axis, at) => {
      const tangent = tangents[at];
      axis.copy(acrossAt(at / along));
      axis.addScaledVector(tangent, -axis.dot(tangent)).normalize();
    });
  }
  let leftover = 0;
  if (closed && !acrossAt) {
    const side = new THREE.Vector3().crossVectors(tangents[0], across[0]);
    leftover = Math.atan2(across[along].dot(side), across[along].dot(across[0]));
  }
  const position: number[] = [];
  const index: number[] = [];
  const rings = closed ? along : along + 1;
  for (let ring = 0; ring < rings; ring += 1) {
    const t = ring / along;
    const other = new THREE.Vector3().crossVectors(tangents[ring], across[ring]);
    const untwist = -leftover * t;
    const cos = Math.cos(untwist);
    const sin = Math.sin(untwist);
    for (let corner = 0; corner < around; corner += 1) {
      const { u, v } = section(t, (corner / around) * TAU);
      const a = u * cos - v * sin;
      const b = u * sin + v * cos;
      const point = points[ring];
      position.push(
        point.x + across[ring].x * a + other.x * b,
        point.y + across[ring].y * a + other.y * b,
        point.z + across[ring].z * a + other.z * b,
      );
    }
  }
  for (let ring = 0; ring < along; ring += 1) {
    const last = closed && ring === along - 1;
    const next = last ? 0 : ring + 1;
    for (let corner = 0; corner < around; corner += 1) {
      const a = ring * around + corner;
      const b = ring * around + ((corner + 1) % around);
      const c = next * around + ((corner + (last ? shift : 0)) % around);
      const d = next * around + ((corner + 1 + (last ? shift : 0)) % around);
      index.push(a, b, c, b, d, c);
    }
  }
  if (!closed) {
    // Capped with a fan each end, about the path itself.
    for (const [ring, flip] of [[0, true], [along, false]] as const) {
      const centre = position.length / 3;
      position.push(points[ring].x, points[ring].y, points[ring].z);
      for (let corner = 0; corner < around; corner += 1) {
        const a = ring * around + corner;
        const b = ring * around + ((corner + 1) % around);
        if (flip) index.push(centre, b, a);
        else index.push(centre, a, b);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

const round = (radius: number) => (_t: number, angle: number) => ({ u: Math.cos(angle) * radius, v: Math.sin(angle) * radius });

interface Commission {
  studio: Studio;
  level: Level;
  main: Finish;
  accent: Finish;
  /** Deterministic 0..1 for a purpose. Named rather than drawn in turn, so a detail one
   * level adds never shifts the rolls the next one shares. */
  roll: (purpose: string | number) => number;
}

/** Built in whatever units suit it, standing on y = 0: sculptArtwork fits it to its plan.
 * Yields between parts, since an intricate work is several milliseconds of them. */
type Sculptor = (commission: Commission) => Generator<void, void>;

const totem: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const count = 3 + Math.floor(roll('count') * 3);
  let y = 0;
  for (let index = 0; index < count; index += 1) {
    yield;
    const width = 0.55 + roll(`w${index}`) * 0.4;
    const height = 0.45 + roll(`h${index}`) * 0.55;
    const depth = width * (0.7 + roll(`d${index}`) * 0.3);
    const finish = index % 3 === 1 ? accent : main;
    const kind = roll(`k${index}`);
    const matrix = new THREE.Matrix4().makeRotationY(roll(`r${index}`) * Math.PI).setPosition(0, y + height / 2, 0);
    if (kind < 0.55) {
      // A cut block; dressed edges from Detailed up, which is what catches the light.
      const corners = [4, 8, 8][level];
      const bevel = level === 0 ? 0 : 0.07;
      const block = sweep(
        (t) => new THREE.Vector3(0, (t - 0.5) * height, 0),
        (t, angle) => {
          const inset = (t === 0 || t === 1) ? 1 - bevel : 1;
          const turned = angle + Math.PI / corners;
          const side = level === 0 ? 1 : 1 / Math.max(Math.abs(Math.cos(turned)), Math.abs(Math.sin(turned))) / Math.SQRT2 * 1.08;
          return { u: Math.cos(turned) * (width / 1.4) * side * inset, v: Math.sin(turned) * (depth / 1.4) * side * inset };
        },
        [1, 6, 10][level], corners,
      );
      studio.add(block, finish, matrix.clone(), true);
    } else if (kind < 0.8) {
      studio.add(new THREE.SphereGeometry(0.5, [6, 14, 24][level], [4, 9, 16][level]).scale(width, height, depth), finish, matrix.clone(), level === 0);
    } else {
      studio.add(new THREE.CylinderGeometry(width * 0.32, width * 0.5, height, [6, 14, 24][level]), finish, matrix.clone(), level === 0);
    }
    if (level > 0 && index > 0) {
      studio.add(new THREE.CylinderGeometry(width * 0.3, width * 0.3, 0.05, [6, 14, 24][level]), accent, new THREE.Matrix4().makeTranslation(0, y, 0));
    }
    if (level === 2) {
      // Studs in rows round every stone, set just proud of it.
      const studs = 10;
      for (let row = 0; row < 2; row += 1) {
        for (let stud = 0; stud < studs; stud += 1) {
          const angle = (stud / studs) * TAU + row * (Math.PI / studs);
          studio.ball([Math.cos(angle) * width * 0.47, y + height * (0.36 + row * 0.28), Math.sin(angle) * depth * 0.47], 0.035, index % 3 === 1 ? main : accent, 6);
        }
      }
    }
    y += height;
  }
};

const twist: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const lobes = 3 + Math.floor(roll('lobes') * 3);
  const turns = (0.6 + roll('turns') * 1.1) * (roll('hand') < 0.5 ? -1 : 1);
  const waist = 0.35 + roll('waist') * 0.35;
  const depth = 0.18 + roll('depth') * 0.16;
  const profile = (t: number) => 0.42 * (1 - waist * Math.sin(t * Math.PI)) * (1 - 0.35 * t);
  const spine = (t: number) => new THREE.Vector3(0, t * 3, 0);
  studio.add(sweep(spine, (t, angle) => {
    const radius = profile(t) * (1 + depth * Math.cos(angle * lobes) + (level === 2 ? 0.05 * Math.cos(angle * lobes * 4) : 0));
    const turned = angle + turns * TAU * t;
    return { u: Math.cos(turned) * radius, v: Math.sin(turned) * radius };
  }, [9, 32, 56][level], lobes * [2, 5, 9][level]), main, undefined, level === 0);
  if (level === 0) return;
  // Strands wound the other way in the second material.
  const strands = level === 1 ? 1 : 3;
  for (let strand = 0; strand < strands; strand += 1) {
    yield;
    studio.add(sweep((t) => {
      const angle = -turns * TAU * t * 1.5 + (strand / strands) * TAU;
      const radius = profile(t) * (1 + depth) + 0.05;
      return new THREE.Vector3(Math.cos(angle) * radius, t * 3, Math.sin(angle) * radius);
    }, round(0.03), level === 1 ? 36 : 48, 5), accent);
  }
};

const knot: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const [p, q] = ([[2, 3], [3, 2], [2, 5], [3, 4]] as const)[Math.floor(roll('pq') * 4) % 4];
  const tube = 0.15 + roll('tube') * 0.1;
  const curve = (t: number) => {
    const angle = t * TAU;
    const radius = 0.68 + 0.3 * Math.cos(q * angle);
    return new THREE.Vector3(radius * Math.cos(p * angle), radius * Math.sin(p * angle), 0.36 * Math.sin(q * angle));
  };
  const along = [40, 90, 150][level];
  studio.add(sweep(curve, (t, angle) => {
    // Intricate is fluted, the flutes winding a whole number of times so the ends meet.
    const radius = tube * (level === 2 ? 1 + 0.13 * Math.cos(6 * (angle + TAU * 3 * t)) : 1);
    return { u: Math.cos(angle) * radius, v: Math.sin(angle) * radius };
  }, along, [5, 9, 18][level], true), main, undefined, level === 0);
  if (level === 0) return;
  yield;
  const bands = level === 1 ? 5 : 11;
  for (let band = 0; band < bands; band += 1) {
    const from = band / bands;
    studio.add(sweep((t) => curve(from + t * 0.012), round(tube * 1.2), 2, level === 1 ? 10 : 16), accent);
  }
};

const rings: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const count = [3, 4, 7][level];
  for (let ring = 0; ring < count; ring += 1) {
    yield;
    const radius = 1 - ring * [0.24, 0.17, 0.1][level];
    // Every other one in the accent; tilts drawn by ring, so the outer ones are the same
    // rings at every level.
    const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(
      ring === 0 ? 0 : (roll(`x${ring}`) - 0.5) * 2.4, roll(`y${ring}`) * Math.PI, 0,
    ));
    const width = 0.07 - ring * 0.005;
    const flat = level === 0 ? 1 : 1.7;
    studio.add(sweep(
      (t) => new THREE.Vector3(Math.cos(t * TAU) * radius, Math.sin(t * TAU) * radius, 0),
      (_t, angle) => ({ u: Math.cos(angle) * width * 0.6, v: Math.sin(angle) * width * flat }),
      [18, 40, 56][level], [4, 6, 6][level], true,
    ), ring % 2 ? accent : main, matrix, level === 0);
    if (level === 2 && ring < 3) {
      // Degree marks round the three great rings, as on an armillary sphere.
      for (let mark = 0; mark < 24; mark += 1) {
        const angle = (mark / 24) * TAU;
        const bead = new THREE.Vector3(Math.cos(angle) * radius * 0.97, Math.sin(angle) * radius * 0.97, 0).applyMatrix4(matrix);
        studio.ball([bead.x, bead.y, bead.z], 0.022, ring % 2 ? main : accent, 6);
      }
    }
  }
  const core = 0.18 + roll('core') * 0.12;
  studio.ball([0, 0, 0], core, accent, [7, 16, 28][level]);
  studio.limb([0, -1, 0], [0, -core, 0], 0.035, 0.035, main, [4, 8, 12][level]);
};

const figure: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const segments = [6, 12, 20][level];
  const bust = roll('bust') < 0.25;
  if (bust) {
    studio.add(sweep((t) => new THREE.Vector3(0, t * 0.62, 0), (t, angle) => {
      // Cut off under the chest, widest at the shoulders, and in again to the neck.
      const shoulders = t < 0.7 ? 0.26 + 0.24 * Math.sin((t / 0.7) * Math.PI / 2) : 0.5 - 0.34 * ((t - 0.7) / 0.3) ** 1.6;
      return { u: Math.cos(angle) * shoulders * 0.6, v: Math.sin(angle) * shoulders };
    }, [4, 10, 18][level], segments), main, undefined, level === 0);
    studio.limb([0, 0.5, 0], [0.03, 0.95, 0], 0.15, 0.12, main, segments);
    studio.ball([0.05, 1.17, 0], [0.22, 0.28, 0.19], main, segments);
    if (level > 0) {
      studio.limb([0.22, 1.2, 0], [0.3, 1.12, 0], 0.025, 0.04, main, segments);
      for (const side of [-1, 1]) studio.ball([0.03, 1.15, side * 0.19], [0.05, 0.07, 0.03], main, 8);
      studio.ball([-0.03, 1.28, 0], [0.22, 0.2, 0.205], accent, segments);
    }
    if (level === 2) {
      for (let curl = 0; curl < 34; curl += 1) {
        const angle = curl * 2.39996;
        const lift = 1 - (curl / 34) * 1.05;
        const out = Math.sqrt(Math.max(0, 1 - lift * lift));
        studio.ball([-0.04 + Math.cos(angle) * out * 0.21, 1.28 + lift * 0.19, Math.sin(angle) * out * 0.2], 0.045, accent, 6);
      }
      for (let button = 0; button < 4; button += 1) studio.ball([0.33 - button * 0.012, 0.42 - button * 0.09, 0], 0.022, accent, 6);
    }
    return;
  }
  const lean = (roll('lean') - 0.5) * 0.3;
  const hip = 0.24 + roll('hip') * 0.1;
  const folds = 5 + Math.floor(roll('folds') * 4);
  // A robe rather than two legs: at a few dozen facets legs read as a table's.
  studio.add(sweep((t) => new THREE.Vector3(lean * Math.sin(t * Math.PI) * 0.6, t * 1.62, 0), (t, angle) => {
    const waist = t < 0.62
      ? 0.4 - (0.4 - hip * 0.72) * (t / 0.62)
      : hip * 0.72 + 0.09 * Math.sin(((t - 0.62) / 0.38) * Math.PI);
    const drape = level === 0 ? 0 : (level === 1 ? 0.06 : 0.12) * Math.max(0, 1 - t * 1.5) * Math.cos(angle * folds + t * 3);
    return { u: Math.cos(angle) * waist * 0.8 * (1 + drape), v: Math.sin(angle) * waist * (1 + drape) };
  }, [6, 16, 34][level], level === 2 ? 40 : segments), main, undefined, level === 0);
  yield;
  studio.limb([0, 1.58, 0], [0, 1.78, 0], 0.075, 0.065, main, segments);
  studio.ball([0.015, 1.9, 0], [0.125, 0.155, 0.11], main, segments);
  const raised = roll('arms');
  for (const side of [-1, 1]) {
    yield;
    const up = side === 1 ? raised > 0.35 : raised > 0.75;
    const shoulder: Vec = [0, 1.48, side * 0.2];
    const elbow: Vec = up ? [0.1, 1.72, side * 0.46] : [0.1, 1.16, side * 0.33];
    const hand: Vec = up ? [0.14, 2.12, side * 0.36] : [0.28, 1.02, side * 0.14];
    studio.limb(shoulder, elbow, 0.07, 0.055, main, segments);
    studio.limb(elbow, hand, 0.055, 0.04, main, segments);
    if (level > 0) {
      studio.ball(elbow, 0.056, main, segments);
      studio.ball(shoulder, 0.078, main, segments);
      studio.ball(hand, [0.05, 0.06, 0.035], main, segments);
    }
    if (up && side === 1) {
      // What the raised hand holds up.
      if (level === 0) studio.ball([hand[0], hand[1] + 0.1, hand[2]], 0.1, accent, 6);
      else studio.add(new THREE.TorusGeometry(0.13, 0.025, level === 1 ? 6 : 10, level === 1 ? 14 : 28), accent, new THREE.Matrix4().makeTranslation(hand[0], hand[1] + 0.16, hand[2]));
    }
    if (level === 2) {
      for (let finger = 0; finger < 4; finger += 1) {
        const z = hand[2] + (finger - 1.5) * 0.018;
        studio.limb([hand[0] + 0.02, hand[1] + 0.02, z], [hand[0] + 0.05, hand[1] + (up ? 0.1 : -0.06), z], 0.01, 0.007, main, 5);
      }
    }
  }
  if (level > 0) studio.ball([-0.035, 1.94, 0], [0.12, 0.14, 0.12], accent, segments);
  if (level === 2) {
    studio.limb([0.11, 1.92, 0], [0.155, 1.875, 0], 0.012, 0.022, main, 6);
    // A braided girdle.
    for (let bead = 0; bead < 26; bead += 1) {
      const angle = (bead / 26) * TAU;
      studio.ball([lean * 0.55 + Math.cos(angle) * hip * 0.62, 1.01 + 0.012 * Math.cos(bead * Math.PI), Math.sin(angle) * hip * 0.78], 0.028, accent, 6);
    }
  }
};

const animal: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const segments = [6, 12, 20][level];
  const legs = 0.62 + roll('legs') * 0.32;
  const length = 0.62 + roll('length') * 0.2;
  const girth = 0.27 + roll('girth') * 0.1;
  const neck = 0.3 + roll('neck') * 0.45;
  const horned = roll('horns') < 0.5;
  const back = legs + girth * 0.8;
  studio.add(sweep((t) => new THREE.Vector3((t - 0.5) * 2 * length, back + 0.05 * Math.cos(t * TAU), 0), (t, angle) => {
    const barrel = girth * Math.sqrt(Math.max(0.03, 1 - (2 * t - 1) ** 4)) * (0.92 + 0.12 * Math.cos(t * TAU + 0.4));
    const muscle = level === 2 ? 1 + 0.035 * Math.sin(angle * 3 + t * 9) : 1;
    return { u: Math.cos(angle) * barrel * muscle, v: Math.sin(angle) * barrel * muscle };
  }, [5, 14, 28][level], segments), main, undefined, level === 0);
  const stride = 0.1 + roll('stride') * 0.12;
  for (const [index, x] of [length * 0.72, -length * 0.72].entries()) {
    for (const side of [-1, 1]) {
      const swing = side * stride * (index === 0 ? 1 : -1);
      const knee: Vec = [x + swing * 0.4, legs * 0.5, side * girth * 0.55];
      const hoof: Vec = [x + swing, 0.03, side * girth * 0.55];
      studio.limb([x, back - girth * 0.2, side * girth * 0.5], knee, girth * 0.34, girth * 0.17, main, segments);
      studio.limb(knee, hoof, girth * 0.17, girth * 0.12, main, segments);
      if (level > 0) {
        studio.ball(knee, girth * 0.18, main, segments);
        studio.limb([hoof[0], 0.09, hoof[2]], [hoof[0] + 0.02, 0, hoof[2]], girth * 0.15, girth * 0.22, accent, segments);
      }
    }
  }
  yield;
  const chest: Vec = [length * 0.82, back + girth * 0.15, 0];
  const poll: Vec = [length * 0.95 + neck * 0.55, back + girth * 0.3 + neck, 0];
  const muzzle: Vec = [poll[0] + 0.34, poll[1] - 0.2, 0];
  studio.limb(chest, poll, girth * 0.68, girth * 0.38, main, segments);
  studio.ball(poll, girth * 0.42, main, segments);
  studio.limb(poll, muzzle, girth * 0.4, girth * 0.22, main, segments);
  for (const side of [-1, 1]) {
    studio.limb([poll[0] - 0.03, poll[1] + girth * 0.25, side * girth * 0.25], [poll[0] - 0.07, poll[1] + girth * 0.8, side * girth * 0.4], 0.045, 0.008, main, Math.max(4, segments / 2));
    if (!horned) continue;
    // An antler: a beam, and points off it as the level allows.
    const root: Vec = [poll[0], poll[1] + girth * 0.35, side * girth * 0.15];
    const mid: Vec = [root[0] - 0.08, root[1] + 0.24, side * (girth * 0.2 + 0.24)];
    const tip: Vec = [root[0] + 0.1, root[1] + 0.42, side * (girth * 0.2 + 0.36)];
    studio.limb(root, mid, 0.035, 0.03, accent, [4, 7, 10][level]);
    studio.limb(mid, tip, 0.03, 0.01, accent, [4, 7, 10][level]);
    for (let point = 0; point < [0, 2, 5][level]; point += 1) {
      const t = 0.35 + point * (level === 1 ? 0.35 : 0.15);
      const on: Vec = [root[0] + (mid[0] - root[0]) * t, root[1] + (mid[1] - root[1]) * t, root[2] + (mid[2] - root[2]) * t];
      studio.limb(on, [on[0] + 0.13, on[1] + 0.16, on[2] + side * 0.04], 0.02, 0.005, accent, level === 1 ? 5 : 7);
    }
  }
  if (level > 0) {
    studio.ball(muzzle, girth * 0.23, main, segments);
    studio.ball([-length * 0.8, back, 0], girth * 0.75, main, segments);
    studio.ball([length * 0.78, back, 0], girth * 0.78, main, segments);
  }
  const tail: Vec = [-length * 1.2, back - 0.3, 0];
  studio.limb([-length * 0.98, back + girth * 0.4, 0], tail, 0.045, 0.02, main, Math.max(4, segments / 2));
  if (level === 2) {
    yield;
    for (let lock = 0; lock < 16; lock += 1) {
      const t = lock / 15;
      const root: Vec = [chest[0] + (poll[0] - chest[0]) * t - girth * (0.55 - 0.25 * t), chest[1] + (poll[1] - chest[1]) * t + 0.05, 0];
      studio.limb(root, [root[0] - 0.09, root[1] - 0.08, (lock % 2 ? 1 : -1) * 0.07], 0.035, 0.008, accent, 5);
    }
    for (const side of [-1, 1]) {
      studio.ball([poll[0] + 0.09, poll[1] + 0.02, side * girth * 0.36], 0.024, accent, 8);
      studio.ball([muzzle[0] + 0.03, muzzle[1] + 0.02, side * girth * 0.14], 0.016, accent, 6);
    }
  }
};

const biomorph: Sculptor = function* ({ studio, level, main, accent, roll }) {
  // A ring swollen until it is nearly a body with a hole through it, after Moore and Hepworth.
  const hole = 0.42 + roll('hole') * 0.2;
  const phase = roll('phase') * TAU;
  const second = roll('second') * TAU;
  const slim = 0.65 + roll('slim') * 0.35;
  const swell = (t: number) => 0.34 + 0.13 * Math.sin(t * TAU + phase) + 0.06 * Math.sin(t * TAU * 2 + second);
  const path = (t: number) => {
    const angle = t * TAU;
    return new THREE.Vector3(Math.cos(angle) * hole * slim, Math.sin(angle) * hole * 1.35, 0.14 * Math.sin(angle * 2 + phase));
  };
  studio.add(sweep(path, (t, angle) => {
    const radius = swell(t) * (level === 2 ? 1 + 0.022 * Math.cos(angle * 14 + 2 * Math.sin(t * TAU * 2)) : 1);
    return { u: Math.cos(angle) * radius * 0.8, v: Math.sin(angle) * radius };
  }, [14, 40, 72][level], [7, 16, 42][level], true), main, undefined, level === 0);
  if (level === 0) return;
  // Hepworth's strings across the opening.
  yield;
  const strings = level === 1 ? 5 : 13;
  for (let string = 0; string < strings; string += 1) {
    const t = 0.06 + (string / strings) * 0.4;
    const a = path(t);
    const b = path(1 - t * 0.9);
    studio.limb([a.x, a.y, a.z], [b.x, b.y, b.z], 0.009, 0.009, accent, 4);
  }
};

const blades: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const count = [9, 22, 46][level];
  const turns = 0.35 + roll('turns') * 0.6;
  const reach = 0.55 + roll('reach') * 0.35;
  const swell = 0.6 + roll('swell') * 1.2;
  studio.limb([0, 0, 0], [0, 2.4, 0], 0.07, 0.05, accent, [5, 10, 16][level]);
  for (let blade = 0; blade < count; blade += 1) {
    if (blade % 8 === 0) yield;
    const t = (blade + 0.5) / count;
    const length = reach * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, t * 0.8 + 0.15)) ** swell);
    const thick = (2.3 / count) * (level === 0 ? 0.5 : 0.42);
    const matrix = new THREE.Matrix4().makeRotationY(turns * TAU * t).setPosition(0, 0.05 + t * 2.3, 0);
    // A plain slat, or one tapering to rounded ends.
    const slat = level === 0
      ? new THREE.BoxGeometry(length * 2, thick, 0.16)
      : new THREE.CylinderGeometry(0.5, 0.5, 1, level === 1 ? 10 : 18).scale(length * 2, thick, 0.22);
    studio.add(slat, main, matrix, true);
    if (level === 2) {
      for (const side of [-1, 1]) {
        const end = new THREE.Vector3(side * length * 0.96, 0, 0).applyMatrix4(matrix);
        studio.ball([end.x, end.y, end.z], 0.035, accent, 7);
      }
    }
  }
};

const arch: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const turns = Math.round(roll('turns') * 3) / 2;
  const thick = 0.16 + roll('thick') * 0.07;
  const pointed = roll('pointed');
  const sides = roll('sides') < 0.5 ? 3 : 4;
  const path = (t: number) => {
    const angle = Math.PI * (1 - t);
    const across = Math.cos(angle);
    return new THREE.Vector3(across * 0.76, 1.55 * Math.sin(angle) ** (0.62 + pointed * 0.5), 0);
  };
  const around = sides * [1, 4, 8][level];
  studio.add(sweep(path, (t, angle) => {
    const half = Math.PI / sides;
    const wrapped = ((angle % (2 * half)) + 2 * half) % (2 * half) - half;
    const outline = level === 0 ? 1 : Math.min(1, (Math.cos(half) * 1.12) / Math.cos(wrapped));
    const radius = thick * (1.15 - 0.45 * Math.sin(t * Math.PI)) * outline;
    const turned = angle + turns * TAU * t;
    return { u: Math.cos(turned) * radius, v: Math.sin(turned) * radius };
  }, [14, 40, 80][level], around), main, undefined, level === 0);
  if (level === 0) return;
  for (const side of [-1, 1]) {
    studio.add(new THREE.CylinderGeometry(0.21, 0.23, 0.08, level === 1 ? 14 : 28), accent, new THREE.Matrix4().makeTranslation(side * 0.76, 0.04, 0));
  }
  if (level === 1) return;
  // Hoops up both legs and a fringe of drops along the crown.
  for (let hoop = 1; hoop < 24; hoop += 1) {
    if (hoop % 8 === 1) yield;
    const t = hoop / 24;
    studio.add(sweep((s) => path(t + s * 0.006), round(thick * (1.18 - 0.4 * Math.sin(t * Math.PI))), 1, 14), accent);
    if (hoop < 6 || hoop > 18) continue;
    const top = path(t);
    const drop = 0.2 + 0.12 * Math.sin(hoop * 1.9);
    studio.limb([top.x, top.y - thick * 0.5, 0], [top.x, top.y - thick - drop, 0], 0.007, 0.007, accent, 4);
    studio.ball([top.x, top.y - thick - drop, 0], [0.025, 0.04, 0.025], accent, 8);
  }
};

const crystals: Sculptor = function* ({ studio, level, main, accent, roll }) {
  const count = [4, 9, 20][level];
  for (let index = 0; index < count; index += 1) {
    if (index % 5 === 0) yield;
    // The first stands; the rest lean out round it, each lower than the last.
    const angle = index * 2.39996 + roll('angle') * TAU;
    const lean = index === 0 ? 0.04 : 0.22 + roll(`l${index}`) * 0.5;
    const height = index === 0 ? 2.2 : (1.7 - 0.9 * (index / count)) * (0.7 + roll(`h${index}`) * 0.4);
    const radius = (index === 0 ? 0.3 : 0.24 - 0.12 * (index / count));
    const sides = level === 0 ? 5 : 6;
    const matrix = new THREE.Matrix4()
      .makeRotationFromEuler(new THREE.Euler(0, -angle, -lean, 'YXZ'))
      .setPosition(Math.cos(angle) * (index === 0 ? 0 : 0.16), 0, Math.sin(angle) * (index === 0 ? 0 : 0.16));
    const shaft = sweep(
      (t) => new THREE.Vector3(0, t * height, 0),
      (t, a) => {
        const point = t > 0.8 ? (1 - t) / 0.2 : 1;
        const cut = level === 2 ? 0.94 + 0.06 * Math.cos(Math.round(t * 20) * Math.PI) : 1;
        const r = Math.max(0.004, radius * (0.82 + 0.18 * t / 0.8) * point) * (point < 1 ? 1 : cut);
        return { u: Math.cos(a) * r, v: Math.sin(a) * r };
      },
      [5, 5, 20][level], sides,
    );
    studio.add(shaft, index % 4 === 3 ? accent : main, matrix, true);
  }
};

const lattice: Sculptor = function* ({ studio, level, main, accent, roll }) {
  // The edges of a geodesic ball, each once, as struts.
  const ball = new THREE.IcosahedronGeometry(1, [0, 1, 2][level]);
  const position = ball.getAttribute('position');
  const seen = new Set<string>();
  const joints = new Map<string, Vec>();
  const key = (v: Vec) => v.map((c) => Math.round(c * 1000)).join(',');
  const stretch = 0.85 + roll('stretch') * 0.35;
  const strut = [0.035, 0.022, 0.014][level];
  for (let face = 0; face < position.count; face += 3) {
    const corners = [0, 1, 2].map((corner): Vec => [position.getX(face + corner), position.getY(face + corner) * stretch, position.getZ(face + corner)]);
    for (let edge = 0; edge < 3; edge += 1) {
      const a = corners[edge];
      const b = corners[(edge + 1) % 3];
      const ka = key(a);
      const kb = key(b);
      joints.set(ka, a);
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      if (seen.has(id)) continue;
      seen.add(id);
      studio.limb(a, b, strut, strut, main, 4);
      if (seen.size % 40 === 0) yield;
    }
  }
  ball.dispose();
  yield;
  if (level > 0) for (const joint of joints.values()) studio.ball(joint, strut * 1.9, accent, 5);
  const core = 0.3 + roll('core') * 0.18;
  const heart = level === 0
    ? new THREE.OctahedronGeometry(core)
    : sweep((t) => new THREE.Vector3(0, (t - 0.5) * 2 * core, 0), (t, angle) => {
      const radius = core * Math.sqrt(Math.max(0.0004, 1 - (2 * t - 1) ** 2)) * (1 + 0.16 * Math.cos(angle * 5 + t * 6));
      return { u: Math.cos(angle) * radius, v: Math.sin(angle) * radius };
    }, level === 1 ? 12 : 26, level === 1 ? 20 : 40);
  studio.add(heart, accent, undefined, level === 0);
  studio.limb([0, -stretch, 0], [0, 0, 0], 0.04, 0.03, main, [4, 8, 12][level]);
};

const ribbon: Sculptor = function* ({ studio, level, main, accent, roll }) {
  // One half turn, or three: a Möbius band stood on edge.
  const halves = roll('halves') < 0.6 ? 1 : 3;
  const wide = 0.26 + roll('wide') * 0.14;
  const wave = roll('wave') * 0.25;
  const start = roll('start') * Math.PI;
  const path = (t: number) => {
    const angle = t * TAU;
    return new THREE.Vector3(Math.cos(angle) * 0.75, Math.sin(angle) * 0.75, wave * Math.sin(angle * 2));
  };
  const outward = (t: number) => new THREE.Vector3(Math.cos(t * TAU), Math.sin(t * TAU), 0);
  const band = (width: number, thickness: number) => (t: number, angle: number) => {
    const turned = Math.PI * halves * t + start;
    const a = Math.cos(angle) * width;
    const b = Math.sin(angle) * thickness;
    return { u: a * Math.cos(turned) - b * Math.sin(turned), v: a * Math.sin(turned) + b * Math.cos(turned) };
  };
  const around = [4, 10, 16][level];
  const along = [26, 72, 130][level];
  studio.add(sweep(path, band(wide, 0.045), along, around, true, around / 2, outward), main, undefined, level === 0);
  if (level === 0) return;
  // Rods across the band, in the second material: the ladder a welder would leave.
  const rods = level === 1 ? 14 : 40;
  for (let rod = 0; rod < rods; rod += 1) {
    if (rod % 14 === 0) yield;
    const from = rod / rods;
    studio.add(sweep((t) => path(from + t * 0.006), (t, angle) => band(wide * 1.03, 0.06)(from + t * 0.006, angle), 1, around, false, 0,
      (t) => outward(from + t * 0.006)), accent);
  }
};

const SCULPTORS: Readonly<Record<ArtworkForm, Sculptor>> = {
  totem, twist, knot, rings, figure, animal, biomorph, blades, arch, crystals, lattice, ribbon,
};

const SLIM_FORMS: ReadonlySet<ArtworkForm> = new Set(['totem', 'twist', 'figure', 'blades']);

/** Half a plinth's side, metres: short of the plan's radius so its corners stay inside too,
 * and less again under a form that is all height. */
export const plinthSide = (form: ArtworkForm, radius: number): number => radius * (SLIM_FORMS.has(form) ? 0.5 : 0.68);

function layPlinth(studio: Studio, level: Level, side: number, height: number, finish: Finish, round: boolean, accent: Finish): void {
  const slab = (side: number, from: number, to: number, material: Finish) => {
    const geometry = round
      ? new THREE.CylinderGeometry(side, side, to - from, [8, 20, 36][level])
      : new THREE.BoxGeometry(side * 2, to - from, side * 2);
    studio.add(geometry, material, new THREE.Matrix4().makeTranslation(0, (from + to) / 2, 0), !round || level === 0);
  };
  // Let into the ground, which slopes under it.
  if (level === 0) {
    slab(side, -0.3, height, finish);
    return;
  }
  const step = Math.min(0.14, height * 0.3);
  slab(side, -0.3, step, finish);
  slab(side * 0.86, step, height - step * 0.5, finish);
  slab(side * 0.93, height - step * 0.5, height, finish);
  // The plate with the title on it.
  if (height > 0.4) {
    studio.add(new THREE.BoxGeometry(side * 0.6, Math.min(0.16, height * 0.25), 0.02), accent, new THREE.Matrix4().makeTranslation(0, height * 0.55, side * 0.87));
  }
}

/**
 * The finished work in its own frame, standing on y = 0. The form is modelled in its own
 * units and then scaled evenly until it just fits under the plan's height and inside its
 * radius, so no roll or level can put a limb through the wall the room was measured from.
 */
export function* sculptArtwork(
  plan: { seed: string; form: ArtworkForm; radius: number; height: number; plinthHeight: number },
  complexity: Exclude<ArtworkComplexity, 'off'>,
): Generator<void, SculptedArtwork> {
  const level = LEVELS[complexity];
  const roll = (purpose: string | number) => rollFrom(`${plan.seed}/${plan.form}/${purpose}`);
  const palette = CAST_FORMS.has(plan.form) ? CAST : WELDED;
  const [main, accent] = palette[Math.floor(roll('palette') * palette.length) % palette.length];
  const studio = new Studio();
  yield* SCULPTORS[plan.form]({ studio, level, main, accent, roll });
  yield;

  const { position } = studio;
  const end = studio.count * 3;
  let bottom = Infinity;
  let top = -Infinity;
  let reach = 0;
  for (let index = 0; index < end; index += 3) {
    bottom = Math.min(bottom, position[index + 1]);
    top = Math.max(top, position[index + 1]);
    reach = Math.max(reach, Math.hypot(position[index], position[index + 2]));
  }
  const scale = Math.min((plan.height - plan.plinthHeight) / (top - bottom), plan.radius / reach);
  for (let index = 0; index < end; index += 3) {
    const share = (position[index + 1] - bottom) / (top - bottom);
    position[index] *= scale;
    position[index + 1] = (position[index + 1] - bottom) * scale + plan.plinthHeight;
    position[index + 2] *= scale;
    // Rain and road dirt: darkest where it meets the plinth.
    const shade = level === 0 ? 1 : 0.78 + 0.22 * Math.min(1, share * 3);
    studio.color[index] *= shade;
    studio.color[index + 1] *= shade;
    studio.color[index + 2] *= shade;
  }
  if (plan.plinthHeight > 0) {
    layPlinth(studio, level, plinthSide(plan.form, plan.radius), plan.plinthHeight, PLINTHS[Math.floor(roll('stone') * PLINTHS.length) % PLINTHS.length], roll('round') < 0.35, accent);
  }
  return {
    position: studio.position.slice(0, studio.count * 3),
    normal: studio.normal.slice(0, studio.count * 3),
    color: studio.color.slice(0, studio.count * 3),
    finish: studio.finish.slice(0, studio.count * 2),
  };
}
