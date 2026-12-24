/**
 * The still cars of the car parks: the 90s saloon (scripts/build-90s-cars.mjs) boiled down
 * to a couple of hundred triangles. Two instanced draws for the lot: the paintwork, which
 * takes each car's own colour, and everything that is the same on all of them.
 * Local +X is the nose and y = 0 the ground.
 */
import * as THREE from 'three';

type Point = readonly [number, number, number];

/** Collects flat-shaded faces, each with its own colour. */
class Faces {
  private readonly positions: number[] = [];
  private readonly colors: number[] = [];
  private readonly color = new THREE.Color();

  /** Corners counter-clockwise seen from outside; `shades` one colour, or one a corner. */
  add(corners: readonly Point[], shades: number | readonly number[]): void {
    for (let index = 1; index < corners.length - 1; index += 1) {
      for (const corner of [0, index, index + 1]) {
        this.positions.push(...corners[corner]);
        this.color.setHex(typeof shades === 'number' ? shades : shades[corner]);
        this.colors.push(this.color.r, this.color.g, this.color.b);
      }
    }
  }

  /** The same face on both flanks, mirrored in z. */
  both(corners: readonly Point[], shades: number | readonly number[]): void {
    this.add(corners, shades);
    this.add(
      corners.map(([x, y, z]): Point => [x, y, -z]).reverse(),
      typeof shades === 'number' ? shades : [...shades].reverse(),
    );
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.computeVertexNormals();
    return geometry;
  }
}

/** Half the width at the flanks, and at the roof. */
const HALF = 0.84;
const ROOF_HALF = 0.62;
const SILL = 0.24;
/** The body's outline from the nose to the tail: bonnet, waist and boot. */
const TOP: readonly (readonly [number, number])[] = [[2.12, 0.72], [0.98, 0.9], [-1.32, 0.93], [-2.18, 0.86]];
/** Windscreen foot, roof front, roof back, rear window foot. */
const CABIN: readonly (readonly [number, number])[] = [[1.0, 0.9], [0.3, 1.36], [-0.85, 1.38], [-1.42, 0.93]];
const WHEELS = [1.32, -1.3];
const WHEEL_RADIUS = 0.31;
const WHEEL_SIDES = 8;

// Multiplied with the car's own colour: clean paint, and the rust and road dirt that the
// drivable cars also have along the sills.
const CLEAN = 0xffffff;
const RUSTY = 0x8a5a40;

function paintwork(): THREE.BufferGeometry {
  const faces = new Faces();
  for (let index = 0; index < TOP.length - 1; index += 1) {
    const [x0, y0] = TOP[index];
    const [x1, y1] = TOP[index + 1];
    faces.both([[x0, SILL, HALF], [x0, y0, HALF], [x1, y1, HALF], [x1, SILL, HALF]], [RUSTY, CLEAN, CLEAN, RUSTY]);
    faces.add([[x0, y0, HALF], [x0, y0, -HALF], [x1, y1, -HALF], [x1, y1, HALF]], CLEAN);
  }
  const [nose, noseTop] = TOP[0];
  const [tail, tailTop] = TOP[TOP.length - 1];
  faces.add([[nose, SILL, HALF], [nose, SILL, -HALF], [nose, noseTop, -HALF], [nose, noseTop, HALF]], [RUSTY, RUSTY, CLEAN, CLEAN]);
  faces.add([[tail, SILL, -HALF], [tail, SILL, HALF], [tail, tailTop, HALF], [tail, tailTop, -HALF]], [RUSTY, RUSTY, CLEAN, CLEAN]);
  const [[ax, ay], [bx, by], [cx, cy], [dx, dy]] = CABIN;
  faces.both([[ax, ay, HALF - 0.04], [bx, by, ROOF_HALF], [cx, cy, ROOF_HALF], [dx, dy, HALF - 0.04]], CLEAN);
  faces.add([[ax, ay, HALF - 0.04], [ax, ay, 0.04 - HALF], [bx, by, -ROOF_HALF], [bx, by, ROOF_HALF]], CLEAN);
  faces.add([[bx, by, ROOF_HALF], [bx, by, -ROOF_HALF], [cx, cy, -ROOF_HALF], [cx, cy, ROOF_HALF]], CLEAN);
  faces.add([[cx, cy, ROOF_HALF], [cx, cy, -ROOF_HALF], [dx, dy, 0.04 - HALF], [dx, dy, HALF - 0.04]], CLEAN);
  return faces.build();
}

const GLASS = 0x1a2128;
const PLASTIC = 0x24272a;
const TYRE = 0x121314;
const HUB = 0x83888c;
const HEADLAMP = 0xd9d6c8;
const INDICATOR = 0xc8641a;
const TAIL_LAMP = 0x7a1216;
const PLATE = 0xc9c8c0;
/** How far a window or lamp stands off the paint behind it. The pillars are the paint left
 * showing round the glass, and any nearer the two flicker across a large car park. */
const PROUD = 0.02;

function trim(): THREE.BufferGeometry {
  const faces = new Faces();
  // Where the cabin's flank is at a height, a hair outside it.
  const flank = (x: number, y: number): Point => (
    [x, y, HALF - 0.04 - (HALF - 0.04 - ROOF_HALF) * ((y - 0.91) / 0.46) + PROUD]
  );
  for (const [front, frontTop, backTop, back] of [[0.84, 0.3, -0.24, -0.24], [-0.34, -0.34, -0.8, -1.12]]) {
    faces.both([flank(front, 0.95), flank(frontTop, 1.31), flank(backTop, 1.31), flank(back, 0.95)], GLASS);
  }
  const [[ax, ay], [bx, by], [cx, cy], [dx, dy]] = CABIN;
  const screen = (x0: number, y0: number, x1: number, y1: number, out: number) => {
    const at = (t: number): readonly [number, number, number] => (
      [x0 + (x1 - x0) * t + out, y0 + (y1 - y0) * t + PROUD, HALF - 0.12 + (ROOF_HALF - HALF + 0.04) * t]
    );
    const [low, high] = [at(0.08), at(0.9)];
    const corners: Point[] = [
      [low[0], low[1], low[2]], [low[0], low[1], -low[2]], [high[0], high[1], -high[2]], [high[0], high[1], high[2]],
    ];
    faces.add(out > 0 ? corners : corners.reverse(), GLASS);
  };
  screen(ax, ay, bx, by, PROUD);
  screen(dx, dy, cx, cy, -PROUD);

  // The deep grey bumpers of the decade, wrapped round the corners.
  for (const end of [1, -1]) {
    const x = end > 0 ? 2.24 : -2.3;
    // Clear of the body's square corner, then cut across it.
    const corner = end > 0 ? 2.14 : -2.2;
    const inner = end > 0 ? 1.7 : -1.68;
    const ring: Point[] = [
      [inner, 0.2, HALF + PROUD], [corner, 0.2, HALF + PROUD], [x, 0.2, HALF - 0.1],
      [x, 0.2, 0.1 - HALF], [corner, 0.2, -HALF - PROUD], [inner, 0.2, -HALF - PROUD],
    ];
    for (let index = 0; index < ring.length - 1; index += 1) {
      const [p, q] = [ring[index], ring[index + 1]];
      const face: Point[] = [p, q, [q[0], 0.52, q[2]], [p[0], 0.52, p[2]]];
      faces.add(end > 0 ? face : face.reverse(), PLASTIC);
    }
    const lid: Point[] = ring.map(([px, , pz]): Point => [px, 0.52, pz]);
    faces.add(end > 0 ? lid : lid.reverse(), PLASTIC);
    const panel = (z0: number, z1: number, y0: number, y1: number, at: number, color: number) => {
      const face: Point[] = [[at, y0, z1], [at, y0, z0], [at, y1, z0], [at, y1, z1]];
      faces.add(end > 0 ? face : face.reverse(), color);
    };
    panel(-0.24, 0.24, 0.32, 0.43, x + end * PROUD, PLATE);
    if (end > 0) panel(-0.4, 0.4, 0.55, 0.69, 2.12 + PROUD, PLASTIC);
    for (const side of [1, -1]) {
      const lamp = (z0: number, z1: number, color: number, y1: number) => panel(
        Math.min(z0 * side, z1 * side), Math.max(z0 * side, z1 * side), 0.55, y1,
        end > 0 ? 2.12 + PROUD : -2.18 - PROUD, color,
      );
      if (end > 0) {
        lamp(0.42, 0.7, HEADLAMP, 0.69);
        lamp(0.7, HALF, INDICATOR, 0.69);
      } else lamp(0.44, HALF, TAIL_LAMP, 0.78);
    }
  }

  // Tyre and hub discs, and the part of the tread that shows under the bumpers.
  for (const x of WHEELS) {
    const rim = (radius: number, z: number): Point[] => Array.from({ length: WHEEL_SIDES }, (_, index): Point => {
      const angle = ((index + 0.5) / WHEEL_SIDES) * Math.PI * 2;
      return [x + Math.cos(angle) * radius, WHEEL_RADIUS + Math.sin(angle) * radius, z];
    });
    const outer = rim(WHEEL_RADIUS, HALF + PROUD);
    const inner = rim(WHEEL_RADIUS, HALF - 0.2);
    faces.both(outer, TYRE);
    faces.both(rim(0.18, HALF + PROUD * 2), HUB);
    for (let index = 0; index < WHEEL_SIDES; index += 1) {
      const next = (index + 1) % WHEEL_SIDES;
      if (outer[index][1] > 0.4 && outer[next][1] > 0.4) continue;
      faces.both([outer[index], inner[index], inner[next], outer[next]], TYRE);
    }
  }
  return faces.build();
}

/** The painted and the common part of one car, in metres. */
export function parkedCarGeometry(): { body: THREE.BufferGeometry; trim: THREE.BufferGeometry } {
  return { body: paintwork(), trim: trim() };
}
