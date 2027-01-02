/**
 * The boats' looks, built in code from boatCatalog.ts: a hull lofted from a few sections, and
 * the thwarts, windscreens and engines standing in it.
 *
 * One mesh a boat, its colours in the vertices, and one material between them all, so a boat
 * costs one draw (two with a windscreen) and nothing to download. Each model and paint is
 * built once and shared for the session, so removing a boat disposes nothing.
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { box, collider } from '@/physics/types';
import { rainedOn } from '@/world/render/shaderLighting';
import type { BoatColors, BoatModel } from './boatCatalog';
import type { GtaVehicleMetadata } from './gtaVehicleModel';

const ANTIFOUL = 0x54302a;
const ENGINE = 0x2b2e31;
const STEEL = 0xa7adb0;
const CUSHION = 0x5a5148;
const ROPE = 0xb7a98a;
const FENDER = 0xd8d6cd;
const STATIONS = 14;
/** Sharper than this, radians, an edge stays an edge: the chine, the gunwale, every box. */
const CREASE = 0.7;
const PLANK = 0.06;

type Point = readonly [number, number, number];

/** Gathers coloured triangles, whatever they came from, into one geometry. */
class Shape {
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];

  /** A quad facing `out`: which way round its corners run is worked out here, so the two
   * sides of a hull can be written as one. */
  quad(a: Point, b: Point, c: Point, d: Point, out: Point, color: number): void {
    _a.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    _b.set(d[0] - b[0], d[1] - b[1], d[2] - b[2]);
    const turned = _a.cross(_b).dot(_b.set(...out)) < 0;
    const corners = turned ? [a, d, c, a, c, b] : [a, b, c, a, c, d];
    _color.set(color);
    for (const corner of corners) {
      this.positions.push(...corner);
      this.colors.push(_color.r, _color.g, _color.b);
    }
  }

  add(source: THREE.BufferGeometry, color: number, at: Point, turn: Point = [0, 0, 0]): void {
    const part = source.index ? source.toNonIndexed() : source;
    part.deleteAttribute('uv');
    part.applyMatrix4(_matrix.compose(_a.set(...at), _turn.setFromEuler(_euler.set(...turn)), _b.set(1, 1, 1)));
    _color.set(color);
    const { count } = part.attributes.position;
    const colors = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) _color.toArray(colors, index * 3);
    part.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(part);
  }

  box(width: number, height: number, length: number, color: number, at: Point, turn?: Point): void {
    this.add(new THREE.BoxGeometry(width, height, length), color, at, turn);
  }

  build(): THREE.BufferGeometry | null {
    if (!this.positions.length && !this.parts.length) return null;
    if (!this.positions.length) return mergeGeometries(this.parts);
    const own = new THREE.BufferGeometry();
    own.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    own.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    const merged = mergeGeometries([toCreasedNormals(own, CREASE), ...this.parts]);
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    return merged;
  }
}

const shade = (color: number, by: number): number => _color.set(color).multiplyScalar(by).getHex();

interface Lines {
  /** Width at the stern, as a share of the beam. */
  stern: number;
  /** How much higher the bow stands than amidships, metres. */
  sheer: number;
  /** Decked over from here forward, as a share of half the length; 1 for an open bow. */
  foredeck: number;
}

interface Section { z: number; half: number; top: number; keel: number }

/** The hull's sections from stern to stem. */
function sections(model: BoatModel, lines: Lines): Section[] {
  return Array.from({ length: STATIONS + 1 }, (_, index) => {
    // Closer together towards the stem, where the sides curve in.
    const t = 1 - (1 - index / STATIONS) ** 1.35;
    const along = t * 2 - 1;
    const bow = Math.max(0, (along + 0.1) / 1.1);
    const aft = Math.max(0, -along);
    const half = (model.beam / 2) * (1 - bow ** 2.3) * (1 - (1 - lines.stern) * aft ** 2);
    return {
      z: along * model.length / 2,
      half: Math.max(0.015, half),
      top: model.freeboard + lines.sheer * bow ** 2,
      keel: -model.draft * (1 - bow ** 4 * 1.7),
    };
  });
}

function hull(shape: Shape, model: BoatModel, colors: BoatColors, lines: Lines): Section[] {
  const rows = sections(model, lines);
  const outside = ({ z, half, top, keel }: Section, side: number): Point[] => {
    const rail = top - Math.min(0.13, top * 0.22);
    return [
      [0, keel, z],
      [side * half * 0.74, keel * 0.45, z],
      [side * half * 0.93, 0.07, z],
      [side * half * 0.99, rail, z],
      [side * half, top, z],
    ];
  };
  const paint = [ANTIFOUL, ANTIFOUL, colors.hull, colors.trim];
  const inner = (row: Section) => Math.max(0, row.half - PLANK);
  const sole = (row: Section) => Math.max(0, inner(row) - 0.1);
  const lining = shade(colors.deck, 0.82);
  const deckFrom = lines.foredeck * model.length / 2;
  for (let index = 0; index < rows.length - 1; index += 1) {
    const here = rows[index];
    const next = rows[index + 1];
    const decked = here.z >= deckFrom;
    for (const side of [1, -1]) {
      const a = outside(here, side);
      const b = outside(next, side);
      for (let row = 0; row < paint.length; row += 1) {
        shape.quad(a[row], a[row + 1], b[row + 1], b[row], [side, row === 0 ? -1.5 : -0.1, 0], paint[row]);
      }
      if (decked) {
        // Cambered, so rain runs off and light finds an edge.
        shape.quad([0, here.top + here.half * 0.12, here.z], a[4], b[4], [0, next.top + next.half * 0.12, next.z], [0, 1, 0], colors.deck);
        continue;
      }
      const top: Point[] = [[side * inner(here), here.top, here.z], [side * inner(next), next.top, next.z]];
      const foot: Point[] = [[side * sole(here), model.sole, here.z], [side * sole(next), model.sole, next.z]];
      shape.quad(a[4], top[0], top[1], b[4], [0, 1, 0], colors.trim);
      shape.quad(top[0], foot[0], foot[1], top[1], [-side, 0.2, 0], lining);
      shape.quad([0, model.sole, here.z], foot[0], foot[1], [0, model.sole, next.z], [0, 1, 0], shade(colors.deck, 0.7));
    }
  }
  const [stern] = rows;
  for (const side of [1, -1]) {
    const edge = outside(stern, side);
    for (let row = 0; row < paint.length; row += 1) {
      shape.quad([0, edge[row][1], stern.z], edge[row], edge[row + 1], [0, edge[row + 1][1], stern.z], [0, 0, -1], paint[row]);
    }
  }
  // Clear of the outside by a hair, or the two planks of the transom flicker through each other.
  shape.box(stern.half * 2 - 0.05, stern.top - model.sole, PLANK, colors.trim, [0, (stern.top + model.sole) / 2 + 0.004, stern.z + PLANK / 2 + 0.015]);
  if (lines.foredeck < 1) {
    const at = rows.find((row) => row.z >= deckFrom)!;
    // Closes the space under the foredeck, which is open to the well otherwise.
    shape.box(inner(at) * 2, at.top - model.sole, PLANK, lining, [0, (at.top + model.sole) / 2, at.z]);
  }
  return rows;
}

const halfAt = (rows: readonly Section[], z: number): number => {
  const next = Math.max(1, rows.findIndex((row) => row.z >= z));
  const a = rows[next - 1];
  const b = rows[next];
  return THREE.MathUtils.lerp(a.half, b.half, THREE.MathUtils.clamp((z - a.z) / (b.z - a.z), 0, 1));
};

function outboard(shape: Shape, model: BoatModel, size: number): void {
  const z = -model.length / 2;
  const top = model.freeboard;
  shape.box(0.3 * size, 0.42 * size, 0.46 * size, ENGINE, [0, top + 0.26 * size, z - 0.2 * size], [-0.08, 0, 0]);
  shape.box(0.31 * size, 0.07 * size, 0.47 * size, STEEL, [0, top + 0.1 * size, z - 0.2 * size], [-0.08, 0, 0]);
  shape.box(0.13 * size, top + 0.55, 0.2 * size, ENGINE, [0, (top - 0.4) / 2, z - 0.2 * size]);
}

function wheel(shape: Shape, x: number, y: number, z: number): void {
  shape.add(new THREE.TorusGeometry(0.17, 0.018, 5, 14), ENGINE, [x, y, z], [-0.55, 0, 0]);
  shape.box(0.32, 0.025, 0.02, STEEL, [x, y, z], [-0.55, 0, 0]);
}

function seatFor(shape: Shape, model: BoatModel, x: number, z: number, color: number): void {
  const top = model.seat.y - 0.02;
  shape.box(0.5, top - model.sole, 0.46, color, [x, (top + model.sole) / 2, z]);
  shape.box(0.5, 0.42, 0.09, color, [x, top + 0.2, z - 0.25], [0.12, 0, 0]);
}

function fenders(shape: Shape, model: BoatModel, rows: readonly Section[], along: readonly number[]): void {
  for (const side of [1, -1]) {
    for (const share of along) {
      const z = share * model.length / 2;
      const x = side * (halfAt(rows, z) + 0.07);
      shape.add(new THREE.CapsuleGeometry(0.075, 0.26, 2, 7), FENDER, [x, model.freeboard * 0.42, z]);
      shape.box(0.015, model.freeboard * 0.5, 0.015, ROPE, [x - side * 0.05, model.freeboard * 0.8, z]);
    }
  }
}

/** A raked windscreen: three panes round the front of the well. */
function windscreen(shape: Shape, glass: Shape, z: number, half: number, foot: number, height: number, back: number): void {
  const rake = 0.45 * height;
  const panes: Array<[Point, Point]> = [
    [[half, foot, z - back], [half * 0.62, foot, z]],
    [[half * 0.62, foot, z], [-half * 0.62, foot, z]],
    [[-half * 0.62, foot, z], [-half, foot, z - back]],
  ];
  const lifted = (point: Point): Point => [point[0] * 0.94, point[1] + height, point[2] - rake];
  for (const [a, b] of panes) {
    glass.quad(a, b, lifted(b), lifted(a), [0, 0.2, 1], 0xb8d2d8);
    bar(shape, lifted(a), lifted(b), 0.03, STEEL);
    bar(shape, a, lifted(a), 0.025, STEEL);
  }
  bar(shape, panes[2][1], lifted(panes[2][1]), 0.025, STEEL);
}

function bar(shape: Shape, from: Point, to: Point, thick: number, color: number): void {
  _a.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const length = _a.length();
  _euler.setFromQuaternion(_turn.setFromUnitVectors(_b.set(0, 0, 1), _a.normalize()));
  shape.box(thick, thick, length, color,
    [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2], [_euler.x, _euler.y, _euler.z]);
}

function thwart(shape: Shape, rows: readonly Section[], z: number, y: number, color: number): void {
  shape.box((halfAt(rows, z) - PLANK) * 2, 0.045, 0.3, color, [0, y, z]);
}

const BUILDERS: Record<string, (shape: Shape, glass: Shape, model: BoatModel, colors: BoatColors) => void> = {
  boat_rowing(shape, _glass, model, colors) {
    const rows = hull(shape, model, colors, { stern: 0.74, sheer: 0.2, foredeck: 1 });
    for (const z of [model.seat.z, 0.25, 1.25]) thwart(shape, rows, z, model.seat.y - 0.04, colors.deck);
    for (const side of [1, -1]) {
      const x = side * 0.42;
      bar(shape, [x, model.seat.y + 0.03, -0.7], [x * 0.7, model.seat.y + 0.06, 1.5], 0.045, ROPE);
      shape.box(0.13, 0.02, 0.5, ROPE, [x * 0.65, model.seat.y + 0.06, 1.6]);
    }
    outboard(shape, model, 0.8);
    bar(shape, [0, model.freeboard + 0.2, -2.1], [0.02, model.freeboard + 0.26, -1.45], 0.04, ENGINE);
  },
  boat_launch(shape, glass, model, colors) {
    const rows = hull(shape, model, colors, { stern: 0.52, sheer: 0.36, foredeck: 0.36 });
    fenders(shape, model, rows, [-0.35, 0.15]);
    // The engine under its box amidships, the bench round the stern.
    shape.box(0.62, 0.5, 1.05, colors.deck, [-0.3, model.sole + 0.25, 0.25]);
    shape.box(0.66, 0.04, 1.1, shade(colors.deck, 1.2), [-0.3, model.sole + 0.52, 0.25]);
    seatFor(shape, model, model.seat.x, model.seat.z, colors.deck);
    shape.box((halfAt(rows, -2.5) - PLANK) * 2, 0.36, 0.5, colors.deck, [0, model.sole + 0.18, -2.5]);
    shape.box((halfAt(rows, -2.5) - PLANK) * 2 - 0.1, 0.07, 0.46, CUSHION, [0, model.sole + 0.4, -2.5]);
    windscreen(shape, glass, 1.3, 0.78, model.freeboard + 0.07, 0.46, 0.5);
    wheel(shape, model.seat.x, model.seat.y + 0.38, model.seat.z + 0.55);
    shape.box(0.07, 0.5, 0.07, colors.deck, [model.seat.x, model.sole + 0.34, model.seat.z + 0.68], [-0.2, 0, 0]);
    bar(shape, [0, model.freeboard, -3.1], [0, model.freeboard + 1, -3.4], 0.03, colors.deck);
  },
  boat_motor(shape, glass, model, colors) {
    const rows = hull(shape, model, colors, { stern: 0.92, sheer: 0.22, foredeck: 0.22 });
    fenders(shape, model, rows, [-0.5]);
    for (const side of [1, -1]) seatFor(shape, model, side * Math.abs(model.seat.x), model.seat.z, CUSHION);
    shape.box(1.7, 0.34, 0.5, colors.deck, [0, model.sole + 0.17, -2.1]);
    shape.box(1.66, 0.08, 0.48, CUSHION, [0, model.sole + 0.38, -2.1]);
    windscreen(shape, glass, 0.85, 0.94, model.freeboard + 0.06, 0.42, 0.75);
    shape.box(0.62, 0.62, 0.22, colors.deck, [model.seat.x, model.sole + 0.4, 0.48], [-0.2, 0, 0]);
    wheel(shape, model.seat.x, model.seat.y + 0.38, model.seat.z + 0.6);
    // The bow rail.
    for (const side of [1, -1]) {
      const rail = (z: number, lift: number): Point => [side * Math.max(0.05, halfAt(rows, z) - 0.05), model.freeboard + 0.18 + lift, z];
      bar(shape, rail(1.2, 0.08), rail(2.1, 0.2), 0.025, STEEL);
      bar(shape, rail(2.1, 0.2), rail(2.6, 0.22), 0.025, STEEL);
      bar(shape, rail(2.1, -0.12), rail(2.1, 0.2), 0.02, STEEL);
    }
    outboard(shape, model, 1.15);
  },
  boat_cabin(shape, glass, model, colors) {
    const rows = hull(shape, model, colors, { stern: 0.9, sheer: 0.3, foredeck: 0.0 });
    fenders(shape, model, rows, [-0.55, -0.05]);
    // The cabin's low roof on the foredeck, with its ports, and the wheelhouse behind it.
    const roof = model.freeboard + 0.5;
    shape.box(1.55, 0.44, 1.9, colors.hull, [0, model.freeboard + 0.26, 0.95]);
    shape.box(1.65, 0.05, 2.0, colors.deck, [0, roof, 0.95]);
    for (const side of [1, -1]) {
      for (const z of [0.5, 1.3]) shape.box(0.03, 0.18, 0.5, 0x2a3a42, [side * 0.78, model.freeboard + 0.28, z]);
    }
    windscreen(shape, glass, 0.15, 1.1, model.freeboard + 0.06, 0.95, 0.5);
    // The hard top, over the driver's head, on two posts aft.
    const top = model.freeboard + 1.06;
    shape.box(2.2, 0.06, 2.3, colors.hull, [0, top, -1.4]);
    shape.box(2.24, 0.03, 2.34, colors.trim, [0, top - 0.04, -1.4]);
    for (const side of [1, -1]) {
      bar(shape, [side * 1.05, model.freeboard, -2.45], [side * 1.05, top, -2.45], 0.05, STEEL);
      seatFor(shape, model, side * Math.abs(model.seat.x), model.seat.z, CUSHION);
    }
    shape.box(0.8, 0.7, 0.24, colors.deck, [model.seat.x, model.sole + 0.5, -0.42], [-0.2, 0, 0]);
    wheel(shape, model.seat.x, model.seat.y + 0.4, model.seat.z + 0.6);
    shape.box(2.1, 0.38, 0.55, colors.deck, [0, model.sole + 0.19, -3.4]);
    shape.box(2.0, 0.08, 0.52, CUSHION, [0, model.sole + 0.42, -3.4]);
    shape.box(2.0, 0.06, 0.5, colors.deck, [0, 0.16, -4.1]);
    bar(shape, [0, top, -2.2], [0, top + 0.6, -2.35], 0.035, STEEL);
  },
  boat_rib(shape, glass, model, colors) {
    // The hull sits low inside its tubes, which are what is seen of it.
    const low = { ...model, beam: model.beam * 0.74, freeboard: 0.28 };
    hull(shape, low, { ...colors, hull: colors.deck, trim: colors.deck }, { stern: 0.96, sheer: 0.24, foredeck: 0.62 });
    const radius = 0.24;
    const half = model.beam / 2 - radius;
    const end = model.length / 2;
    for (const side of [1, -1]) {
      const line = new THREE.CatmullRomCurve3([
        [side * half, 0.24, -end], [side * half, 0.24, -end * 0.3], [side * half, 0.26, end * 0.3],
        [side * half * 0.72, 0.36, end * 0.68], [side * half * 0.3, 0.46, end * 0.86], [0, 0.5, end - radius],
      ].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      shape.add(new THREE.TubeGeometry(line, 18, radius, 9), colors.hull, [0, 0, 0]);
      shape.add(new THREE.ConeGeometry(radius, 0.3, 9), colors.trim, [side * half, 0.24, -end - 0.14], [-Math.PI / 2, 0, 0]);
      // The rubbing strake.
      const strake = line.getPoints(12);
      for (let index = 1; index < strake.length; index += 1) {
        const out = (point: THREE.Vector3): Point => {
          const lean = Math.max(0, (point.z - end * 0.3) / (end * 0.7));
          return [point.x + side * radius * (1 - lean * 0.45), point.y, point.z + radius * lean * 0.8];
        };
        bar(shape, out(strake[index - 1]), out(strake[index]), 0.05, colors.trim);
      }
    }
    // A saddle to straddle, and the console ahead of it.
    shape.box(0.42, model.seat.y - 0.08 - model.sole, 1.5, colors.deck, [0, (model.seat.y - 0.08 + model.sole) / 2, model.seat.z - 0.25]);
    shape.box(0.4, 0.1, 1.45, ENGINE, [0, model.seat.y - 0.04, model.seat.z - 0.25]);
    shape.box(0.4, 0.36, 0.09, ENGINE, [0, model.seat.y + 0.18, model.seat.z - 0.92]);
    shape.box(0.62, 0.86, 0.36, colors.deck, [0, model.sole + 0.43, model.seat.z + 0.84], [-0.12, 0, 0]);
    windscreen(shape, glass, model.seat.z + 0.98, 0.3, model.sole + 0.84, 0.34, 0.12);
    wheel(shape, 0, model.seat.y + 0.36, model.seat.z + 0.58);
    outboard(shape, { ...model, freeboard: 0.42 }, 1.25);
    for (const side of [1, -1]) bar(shape, [side * 0.55, 0.3, -2.3], [side * 0.5, 1.45, -2.5], 0.05, STEEL);
    bar(shape, [0.5, 1.45, -2.5], [-0.5, 1.45, -2.5], 0.05, STEEL);
  },
  boat_row(shape, _glass, model, colors) {
    const rows = hull(shape, model, colors, { stern: 0.6, sheer: 0.24, foredeck: 1 });
    for (const z of [-1.55, model.seat.z, 1.25]) thwart(shape, rows, z, model.seat.y - 0.04, colors.deck);
    for (const side of [1, -1]) {
      shape.box(0.05, 0.12, 0.09, STEEL, [side * (halfAt(rows, ROWLOCK_Z) - 0.03), model.freeboard + 0.05, ROWLOCK_Z]);
    }
    // The stretcher a rower's feet are against.
    shape.box(0.7, 0.05, 0.1, shade(colors.deck, 0.8), [0, model.sole + 0.08, -0.85]);
  },
  ship_steamer: (shape, _glass, model, colors) => buildShip(shape, model, colors),
  ship_passenger: (shape, _glass, model, colors) => buildShip(shape, model, colors),
  ship_liner: (shape, _glass, model, colors) => buildShip(shape, model, colors),
};

/** The rowlocks, a little aft of the thwart: the rower faces the stern. */
const ROWLOCK_Z = -0.42;

/** The oars of a rowed boat, both as one shape about its middle: stowed along the thwarts for
 * the hull's own mesh, or one out in its rowlock (poseOars). */
function oar(shape: Shape, from: Point, to: Point, color: number): void {
  bar(shape, from, to, 0.045, color);
  _a.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]).normalize();
  const yaw = Math.atan2(_a.x, _a.z);
  shape.box(0.025, 0.15, 0.55, color, [to[0], to[1], to[2]], [0, yaw, 0]);
}

/** Decks of cabins, a bridge, funnels, masts and boats, over a hull decked from end to end. */
function buildShip(shape: Shape, model: BoatModel, colors: BoatColors): void {
  const { decks, funnels, deckHeight } = model.ship!;
  const { length, beam, freeboard } = model;
  const rows = hull(shape, model, colors, { stern: 0.72, sheer: freeboard * 0.32, foredeck: -1 });
  const windows = 0x2a3a42;
  const white = colors.hull === WHITE_HULL ? CREAM_HOUSE : WHITE_HOUSE;
  // Portholes, a row to each two and a half metres of side.
  for (let y = 1.6; y < freeboard - 0.8; y += 2.4) {
    for (let z = -length * 0.4; z <= length * 0.22; z += 3.2) {
      const x = halfAt(rows, z) * (0.93 + 0.06 * (y / freeboard));
      for (const side of [1, -1]) shape.box(0.16, 0.6, 0.6, windows, [side * x, y, z]);
    }
  }
  // The gangways: a door in the side at the height of a quay, where one gets aboard.
  for (const z of shipGangways(model)) {
    for (const side of [1, -1]) shape.box(0.2, 2.2, 1.8, colors.trim, [side * halfAt(rows, z) * 0.955, 1.7, z]);
  }
  const front = length * 0.25;
  const back = -length * 0.38;
  for (let deck = 0; deck < decks; deck += 1) {
    const from = back + deck * length * 0.028;
    const to = front - deck * length * 0.012;
    const wide = beam * (0.84 - deck * 0.05);
    const y = freeboard + deck * deckHeight;
    const middle = (from + to) / 2;
    shape.box(wide, deckHeight, to - from, white, [0, y + deckHeight / 2, middle]);
    // The deck over it, out past the walls, and a run of windows a side.
    shape.box(wide + 1.1, 0.16, to - from + 1.2, colors.deck, [0, y + deckHeight, middle]);
    for (let z = from + 1.6; z < to - 1.2; z += 2.9) {
      for (const side of [1, -1]) shape.box(0.1, deckHeight * 0.42, 1.7, windows, [side * wide / 2, y + deckHeight * 0.55, z]);
    }
    for (let x = -wide / 2 + 1.3; x < wide / 2 - 0.8; x += 2.3) shape.box(1.4, deckHeight * 0.42, 0.1, windows, [x, y + deckHeight * 0.55, to]);
    for (const side of [1, -1]) bar(shape, [side * (wide / 2 + 0.5), y + deckHeight + 1, from], [side * (wide / 2 + 0.5), y + deckHeight + 1, to], 0.07, STEEL);
  }
  const top = freeboard + decks * deckHeight;
  // The bridge, from side to side of the topmost deck, open at the front for whoever steers.
  const { x, y, z } = model.seat;
  const wing = beam * 0.62;
  shape.box(wing, 0.9, 0.2, white, [0, top + 0.5, z + 1.3]);
  shape.box(wing, 0.2, 4.4, colors.trim, [0, top + 2.75, z - 0.6]);
  shape.box(wing, 2.7, 0.2, white, [0, top + 1.4, z - 2.7]);
  for (const side of [1, -1]) {
    shape.box(0.2, 0.9, 4, white, [side * wing / 2, top + 0.5, z - 0.7]);
    for (const post of [1.3, -0.7]) bar(shape, [side * wing / 2, top + 0.9, z + post], [side * wing / 2, top + 2.7, z + post], 0.14, white);
    bar(shape, [side * wing / 6, top + 0.9, z + 1.3], [side * wing / 6, top + 2.7, z + 1.3], 0.1, white);
  }
  seatFor(shape, { ...model, sole: top + 0.1 }, x, z, CUSHION);
  wheel(shape, x, y + 0.38, z + 0.6);
  for (let index = 0; index < funnels; index += 1) {
    const at = z - length * (0.13 + index * 0.17);
    const radius = beam * 0.105;
    const tall = 3.4 + decks * 1.15;
    const pipe = (from: number, height: number, color: number, grow = 1) => shape.add(
      new THREE.CylinderGeometry(radius * grow, radius * 1.08 * grow, height, 14).scale(1, 1, 1.45), color, [0, top + from + height / 2, at - from * 0.12], [-0.12, 0, 0],
    );
    pipe(0, tall, colors.trim === WHITE_HULL ? FUNNEL_RED : colors.trim);
    pipe(tall * 0.62, tall * 0.16, white, 1.03);
    pipe(tall * 0.86, tall * 0.16, ENGINE, 1.04);
  }
  for (const [at, tall] of [[length * 0.33, freeboard + 11 + decks], [back + length * 0.05, top + 7]] as const) {
    bar(shape, [0, freeboard, at], [0, tall, at - 0.8], 0.36, colors.deck);
    bar(shape, [-2.4, tall - 2.2, at - 0.6], [2.4, tall - 2.2, at - 0.6], 0.16, colors.deck);
    bar(shape, [0, tall - 0.4, at - 0.8], [0, at > 0 ? freeboard * 1.3 : freeboard + 1, at > 0 ? length * 0.485 : -length * 0.47], 0.05, ENGINE);
  }
  // The lifeboats under their davits.
  const boats = Math.max(2, Math.round(length / 26));
  for (let index = 0; index < boats; index += 1) {
    const at = back + length * 0.13 + index * (length * 0.4 / boats);
    const low = freeboard + (decks - 1) * deckHeight + 1.1;
    for (const side of [1, -1]) {
      const out = side * (beam * 0.42 + 0.5);
      shape.add(new THREE.SphereGeometry(1, 10, 6).scale(0.95, 0.8, 3), LIFEBOAT, [out, low, at]);
      for (const end of [-1.9, 1.9]) bar(shape, [out - side * 1.2, low - 1, at + end], [out, low + 1.9, at + end], 0.12, STEEL);
    }
  }
  // Along the foredeck and the stern: rails, and what is lashed down there.
  for (const side of [1, -1]) {
    for (let index = 1; index < rows.length; index += 1) {
      const a = rows[index - 1];
      const b = rows[index];
      if (b.z > back && a.z < front) continue;
      bar(shape, [side * a.half * 0.97, a.top + 1, a.z], [side * b.half * 0.97, b.top + 1, b.z], 0.08, STEEL);
      bar(shape, [side * a.half * 0.97, a.top, a.z], [side * a.half * 0.97, a.top + 1, a.z], 0.06, STEEL);
    }
  }
  shape.box(beam * 0.24, 1.1, length * 0.05, colors.deck, [0, freeboard * 1.06 + 0.6, length * 0.3]);
}

/** Where along a ship its gangways are, metres from its middle. */
export function shipGangways({ length }: Pick<BoatModel, 'length'>): number[] {
  const steps = Math.max(2, Math.round(length * 0.55 / 11));
  return Array.from({ length: steps + 1 }, (_, index) => (-0.35 + (index / steps) * 0.55) * length);
}

const WHITE_HULL = 0xe9e7df;
const WHITE_HOUSE = 0xe6e3da;
const CREAM_HOUSE = 0xe0d7bf;
const FUNNEL_RED = 0xa53a28;
const LIFEBOAT = 0xc9602a;

/** A quay's height over the water, metres: where a ship's gangways are (terrain/shoreGround.ts). */
const GANGWAY_HEIGHT = 1;

let material: THREE.MeshStandardMaterial | null = null;
let glassMaterial: THREE.MeshStandardMaterial | null = null;
/** `rowed`: a rowed boat's hull without the oars, which are then out (poseOars). */
const built = new Map<string, { body: THREE.BufferGeometry; glass: THREE.BufferGeometry | null; rowed: THREE.BufferGeometry | null }>();
let oarOut: THREE.BufferGeometry | null = null;

function geometryOf(model: BoatModel, paint: number) {
  const index = ((paint % model.colors.length) + model.colors.length) % model.colors.length;
  const key = `${model.id}:${index}`;
  let made = built.get(key);
  if (!made) {
    const shape = new Shape();
    const glass = new Shape();
    BUILDERS[model.id](shape, glass, model, model.colors[index]);
    let rowed: THREE.BufferGeometry | null = null;
    if (model.oars) {
      rowed = shape.build();
      const stowed = new Shape();
      for (const side of [1, -1]) {
        oar(stowed, [side * 0.3, model.seat.y + 0.03, -1.1], [side * 0.2, model.seat.y + 0.07, 1.35], ROPE);
      }
      made = { body: mergeGeometries([rowed!, stowed.build()!]), glass: glass.build(), rowed };
      made.body.computeBoundingBox();
      made.body.computeBoundingSphere();
    } else made = { body: shape.build()!, glass: glass.build(), rowed };
    built.set(key, made);
  }
  return made;
}

/** A boat to look at. Its geometry and materials are every such boat's. */
export function createBoatScene(model: BoatModel, paint: number): THREE.Object3D {
  material ??= rainedOn(new THREE.MeshStandardMaterial({ name: 'boat', vertexColors: true, roughness: 0.55, metalness: 0 }));
  glassMaterial ??= rainedOn(new THREE.MeshStandardMaterial({
    name: 'boat-glass', vertexColors: true, roughness: 0.15, metalness: 0,
    transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
  const { body, glass } = geometryOf(model, paint);
  const scene = new THREE.Group();
  scene.name = model.id;
  const mesh = new THREE.Mesh(body, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  if (glass) scene.add(new THREE.Mesh(glass, glassMaterial));
  return scene;
}

/** One oar, its rowlock at the origin and its blade out along +x. */
function oarGeometry(): THREE.BufferGeometry {
  if (!oarOut) {
    const shape = new Shape();
    oar(shape, [-0.55, 0, 0], [1.75, 0, 0], ROPE);
    oarOut = shape.build()!;
  }
  return oarOut;
}

/**
 * The oars of a boat being rowed, `stroke` radians through it, or shipped and part of the hull's
 * mesh with nobody at them, so that a moored boat stays one draw. `turn` is which way she is
 * brought round: the oar on the inside backs.
 */
export function poseOars(scene: THREE.Object3D, model: BoatModel, paint: number, stroke: number | null, turn = 0): void {
  if (!model.oars) return;
  const hullMesh = scene.children[0] as THREE.Mesh;
  let oars = scene.getObjectByName('oars');
  const { body, rowed } = geometryOf(model, paint);
  hullMesh.geometry = stroke === null ? body : rowed!;
  if (stroke === null) {
    if (oars) oars.visible = false;
    return;
  }
  if (!oars) {
    oars = new THREE.Group();
    oars.name = 'oars';
    for (const side of [1, -1]) {
      const out = new THREE.Mesh(oarGeometry(), hullMesh.material);
      out.castShadow = true;
      out.position.set(side * model.beam * 0.46, model.freeboard + 0.1, ROWLOCK_Z);
      oars.add(out);
    }
    scene.add(oars);
  }
  oars.visible = true;
  for (const [index, out] of oars.children.entries()) {
    const side = index === 0 ? 1 : -1;
    const backing = turn * side > 0.3 ? -1 : 1;
    // In the water while it is pulled from the bow aft, lifted on the way back.
    const sweep = Math.cos(stroke) * 0.55 * backing;
    const dip = 0.2 + Math.sin(stroke) * 0.13;
    out.rotation.set(0, (side > 0 ? 0 : Math.PI) - side * sweep, -dip, 'YXZ');
  }
}

/** How high a seat has to be over the sole for a sitter's boots to stand on it, metres. */
const CHAIR_HEIGHT = 0.36;

/** What boarding, the lamps and the physics need to know of a boat, from its numbers. */
export function boatMetadata(model: BoatModel): GtaVehicleMetadata {
  const { length, beam, freeboard, draft, sole, seat } = model;
  const straight = new THREE.Quaternion();
  const half = beam / 2;
  // A rower sits with their back to where they are going.
  const sat = model.oars ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI) : straight;
  const boarded = model.ship ? { height: GANGWAY_HEIGHT, along: shipGangways(model) } : { height: freeboard, along: [seat.z] };
  // Open boxes rather than one: a floor to stand on, with sides round it.
  const floor = (sole + draft) / 2;
  const wall = (freeboard + draft) / 2;
  const wallY = (freeboard - draft) / 2;
  return {
    seats: [{
      name: 'helm', driver: true, door: null,
      // On a thwart this low, legs hung as from a chair go through the bottom boards.
      ...(seat.y - sole < CHAIR_HEIGHT ? { footwell: { floor: sole } } : null),
      position: new THREE.Vector3(seat.x, seat.y, seat.z), quaternion: sat.clone(),
      // Boarded over whichever side is nearer: moored, only one of them is by the quay.
      entrances: boarded.along.flatMap((z) => [1, -1].map((side) => ({
        name: side > 0 ? 'port' : 'starboard',
        position: new THREE.Vector3(side * (half + 0.1), boarded.height, z), quaternion: straight.clone(),
      }))),
    }],
    colliders: [
      collider(box(half * 0.86, floor, length * 0.44), new THREE.Vector3(0, (sole - draft) / 2, -length * 0.05)),
      ...[1, -1].map((side) => collider(box(0.07, wall, length * 0.36), new THREE.Vector3(side * (half - 0.08), wallY, -length * 0.12))),
      collider(box(half * 0.45, wall, length * 0.12), new THREE.Vector3(0, wallY, length * 0.36)),
      collider(box(half * 0.8, wall, 0.06), new THREE.Vector3(0, wallY, -length / 2 + 0.08)),
    ],
    wheels: [], rotors: [], leftAileron: null, rightAileron: null, elevators: [], rudder: null,
    lampSpots: {
      head: new THREE.Vector3(0.11, freeboard + 0.24, length * 0.42),
      nav: new THREE.Vector3(half - 0.12, freeboard + 0.05, 0.3),
    },
    hullBottom: -draft,
  };
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _color = new THREE.Color();
const _matrix = new THREE.Matrix4();
const _turn = new THREE.Quaternion();
const _euler = new THREE.Euler();
