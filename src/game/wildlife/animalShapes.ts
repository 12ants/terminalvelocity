/**
 * The gull, the roe deer and the fox as shapes: a few jointed parts each, lofted from rings
 * of a handful of corners and coloured by the corner. No files, no textures, no skinning:
 * wildlifeLayer.ts turns the parts and writes every animal into one mesh.
 *
 * Metres, y up, nose toward +z, feet at y = 0.
 */
import * as THREE from 'three';

export type AnimalKind = 'gull' | 'deer' | 'fox';

export interface AnimalPart {
  name: string;
  /** Index of the part it hangs on, or -1 for the animal itself. Always an earlier one. */
  parent: number;
  /** The joint it turns about, in the animal's own frame. */
  pivot: readonly [number, number, number];
  /** Its corners, first to one past the last, in the shape's arrays. */
  from: number;
  to: number;
}

export interface AnimalShape {
  parts: AnimalPart[];
  positions: Float32Array;
  normals: Float32Array;
  /** Linear, 0 to 1. */
  colors: Float32Array;
  index: Uint16Array;
}

type Vec3 = readonly [number, number, number];
/** A ring of a loft: its middle, its half width and half height, and its colours. */
export interface Ring { at: Vec3; w: number; h: number; top: number; under?: number }

const _color = new THREE.Color();

export function createBuilder() {
  const parts: AnimalPart[] = [];
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const corner = (x: number, y: number, z: number, hex: number) => {
    positions.push(x, y, z);
    _color.setHex(hex);
    colors.push(_color.r, _color.g, _color.b);
    return positions.length / 3 - 1;
  };
  const triangle = (a: number, b: number, c: number) => index.push(a, b, c);
  return {
    part(name: string, parent: string | null, pivot: Vec3, build: () => void) {
      const from = positions.length / 3;
      build();
      parts.push({ name, parent: parent === null ? -1 : parts.findIndex((each) => each.name === parent), pivot, from, to: positions.length / 3 });
    },
    /** A closed tube through `rings`, each ring square to the run from ring to ring. */
    loft(rings: readonly Ring[], sides: number) {
      const loops = rings.map(({ at, w, h, top, under = top }, k) => {
        const before = rings[Math.max(0, k - 1)].at;
        const after = rings[Math.min(rings.length - 1, k + 1)].at;
        const run = new THREE.Vector3(after[0] - before[0], after[1] - before[1], after[2] - before[2]).normalize();
        // Square to the run in the animal's upright plane. A leg runs straight down, whose
        // "up" is then its front.
        const across = Math.abs(run.x) > 0.8 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
        const up = new THREE.Vector3().crossVectors(run, across).normalize();
        across.crossVectors(up, run).normalize();
        return Array.from({ length: sides }, (_, s) => {
          const angle = ((s + 0.5) / sides) * Math.PI * 2;
          const u = Math.cos(angle) * h;
          const v = Math.sin(angle) * w;
          return corner(at[0] + up.x * u + across.x * v, at[1] + up.y * u + across.y * v, at[2] + up.z * u + across.z * v,
            Math.cos(angle) > -0.35 ? top : under);
        });
      });
      for (let k = 1; k < loops.length; k += 1) {
        for (let s = 0; s < sides; s += 1) {
          const t = (s + 1) % sides;
          triangle(loops[k - 1][s], loops[k][s], loops[k - 1][t]);
          triangle(loops[k - 1][t], loops[k][s], loops[k][t]);
        }
      }
      const cap = (loop: number[], outward: boolean) => {
        for (let s = 1; s + 1 < sides; s += 1) {
          if (outward) triangle(loop[0], loop[s], loop[s + 1]);
          else triangle(loop[0], loop[s + 1], loop[s]);
        }
      };
      cap(loops[0], true);
      cap(loops[loops.length - 1], false);
    },
    /** A flat sheet seen from both sides, corners in order round it, the two sides coloured. */
    sheet(points: readonly Vec3[], top: number | readonly number[], under: number | readonly number[]) {
      const pick = (hex: number | readonly number[], k: number) => (typeof hex === 'number' ? hex : hex[k]);
      const up = points.map(([x, y, z], k) => corner(x, y, z, pick(top, k)));
      const down = points.map(([x, y, z], k) => corner(x, y - 0.004, z, pick(under, k)));
      for (let k = 1; k + 1 < points.length; k += 1) {
        triangle(up[0], up[k], up[k + 1]);
        triangle(down[0], down[k + 1], down[k]);
      }
    },
    done(): AnimalShape {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setIndex(index);
      geometry.computeVertexNormals();
      const normals = new Float32Array(geometry.getAttribute('normal').array);
      geometry.dispose();
      return { parts, positions: new Float32Array(positions), normals, colors: new Float32Array(colors), index: new Uint16Array(index) };
    },
  };
}

export type Builder = ReturnType<typeof createBuilder>;

export interface LegPlan { name: string; x: number; z: number; top: number; knee: number; thick: number; back: number; upper: number; lower: number; foot: number }

/** Two bones to the ground; `back` is how far the joint sits behind the line of the leg. */
export function leg(b: Builder, { name, x, z, top, knee, thick, back, upper, lower, foot }: LegPlan): void {
  b.part(name, null, [x, top, z], () => b.loft([
    { at: [x, top + thick, z], w: thick * 1.1, h: thick * 2.3, top: upper },
    { at: [x, (top + knee) / 2, z - back * 0.3], w: thick * 0.85, h: thick * 1.35, top: upper },
    { at: [x, knee, z - back], w: thick * 0.5, h: thick * 0.65, top: lower },
  ], 5));
  b.part(`${name}Low`, name, [x, knee, z - back], () => b.loft([
    { at: [x, knee + 0.01, z - back], w: thick * 0.5, h: thick * 0.62, top: lower },
    { at: [x, 0.05, z - back * 0.35], w: thick * 0.36, h: thick * 0.42, top: lower },
    { at: [x, 0, z - back * 0.2], w: thick * 0.5, h: thick * 0.7, top: foot },
  ], 4));
}

/** A roe deer, the small one of Stockholm's woods, a tenth over life size so it is seen. */
function buildDeer(): AnimalShape {
  const b = createBuilder();
  const coat = 0x94603a;
  const back = 0x7a4c2e;
  const belly = 0xc9a97f;
  const rump = 0xf0e6d2;
  const shin = 0x6d4a31;
  const hoof = 0x1d1713;
  b.part('body', null, [0, 0.62, 0], () => b.loft([
    { at: [0, 0.67, -0.5], w: 0.06, h: 0.09, top: rump },
    { at: [0, 0.65, -0.44], w: 0.13, h: 0.16, top: rump },
    { at: [0, 0.64, -0.3], w: 0.15, h: 0.19, top: back, under: belly },
    { at: [0, 0.6, 0], w: 0.155, h: 0.175, top: coat, under: belly },
    { at: [0, 0.61, 0.26], w: 0.14, h: 0.19, top: coat, under: belly },
    { at: [0, 0.66, 0.42], w: 0.085, h: 0.13, top: coat },
  ], 8));
  b.part('neck', 'body', [0, 0.68, 0.33], () => b.loft([
    { at: [0, 0.65, 0.3], w: 0.08, h: 0.13, top: coat },
    { at: [0, 0.84, 0.45], w: 0.055, h: 0.078, top: coat },
    { at: [0, 1.04, 0.54], w: 0.05, h: 0.062, top: coat },
  ], 6));
  b.part('head', 'neck', [0, 1.03, 0.54], () => {
    b.loft([
      { at: [0, 1.07, 0.47], w: 0.045, h: 0.05, top: back },
      { at: [0, 1.08, 0.56], w: 0.062, h: 0.07, top: coat, under: belly },
      { at: [0, 1.04, 0.68], w: 0.04, h: 0.045, top: coat, under: belly },
      { at: [0, 1.015, 0.77], w: 0.028, h: 0.03, top: hoof, under: rump },
    ], 6);
    for (const side of [-1, 1]) {
      b.loft([
        { at: [side * 0.045, 1.12, 0.5], w: 0.012, h: 0.022, top: back },
        { at: [side * 0.095, 1.2, 0.47], w: 0.012, h: 0.036, top: back },
        { at: [side * 0.12, 1.27, 0.46], w: 0.004, h: 0.006, top: hoof },
      ], 4);
    }
  });
  // Only a buck has them: the layer folds them away on a doe.
  b.part('antlers', 'head', [0, 1.13, 0.52], () => {
    for (const side of [-1, 1]) {
      b.loft([
        { at: [side * 0.03, 1.12, 0.53], w: 0.011, h: 0.011, top: 0x4b3a2b },
        { at: [side * 0.05, 1.25, 0.51], w: 0.009, h: 0.009, top: 0x5d4a37 },
        { at: [side * 0.055, 1.36, 0.53], w: 0.002, h: 0.002, top: 0xcdbb9c },
      ], 3);
      b.loft([
        { at: [side * 0.049, 1.23, 0.51], w: 0.008, h: 0.008, top: 0x5d4a37 },
        { at: [side * 0.055, 1.28, 0.58], w: 0.002, h: 0.002, top: 0xcdbb9c },
      ], 3);
    }
  });
  for (const [side, x] of [['L', 0.085], ['R', -0.085]] as const) {
    leg(b, { name: `fore${side}`, x, z: 0.27, top: 0.54, knee: 0.29, thick: 0.048, back: 0.01, upper: coat, lower: shin, foot: hoof });
  }
  for (const [side, x] of [['L', 0.085], ['R', -0.085]] as const) {
    leg(b, { name: `hind${side}`, x, z: -0.33, top: 0.58, knee: 0.33, thick: 0.058, back: 0.08, upper: coat, lower: shin, foot: hoof });
  }
  return b.done();
}

function buildFox(): AnimalShape {
  const b = createBuilder();
  const coat = 0xb8541c;
  const back = 0x94401a;
  const white = 0xe9e0d2;
  const sock = 0x231a16;
  b.part('body', null, [0, 0.34, 0], () => b.loft([
    { at: [0, 0.36, -0.33], w: 0.045, h: 0.05, top: back },
    { at: [0, 0.35, -0.25], w: 0.085, h: 0.095, top: back },
    { at: [0, 0.335, 0], w: 0.08, h: 0.085, top: coat, under: white },
    { at: [0, 0.335, 0.18], w: 0.085, h: 0.105, top: coat, under: white },
    { at: [0, 0.37, 0.3], w: 0.055, h: 0.075, top: coat, under: white },
  ], 7));
  b.part('neck', 'body', [0, 0.37, 0.24], () => b.loft([
    { at: [0, 0.37, 0.22], w: 0.06, h: 0.08, top: coat, under: white },
    { at: [0, 0.46, 0.35], w: 0.055, h: 0.06, top: coat, under: white },
  ], 6));
  b.part('head', 'neck', [0, 0.45, 0.34], () => {
    b.loft([
      { at: [0, 0.48, 0.3], w: 0.045, h: 0.045, top: coat, under: white },
      { at: [0, 0.48, 0.38], w: 0.068, h: 0.058, top: coat, under: white },
      { at: [0, 0.455, 0.46], w: 0.03, h: 0.03, top: coat, under: white },
      { at: [0, 0.445, 0.55], w: 0.013, h: 0.014, top: sock },
    ], 6);
    for (const side of [-1, 1]) {
      b.loft([
        { at: [side * 0.042, 0.51, 0.35], w: 0.012, h: 0.028, top: coat },
        { at: [side * 0.055, 0.6, 0.345], w: 0.003, h: 0.004, top: sock },
      ], 4);
    }
  });
  b.part('tail', 'body', [0, 0.38, -0.31], () => b.loft([
    { at: [0, 0.38, -0.3], w: 0.028, h: 0.028, top: back },
    { at: [0, 0.35, -0.44], w: 0.055, h: 0.055, top: coat },
    { at: [0, 0.31, -0.6], w: 0.062, h: 0.062, top: coat },
    { at: [0, 0.285, -0.68], w: 0.045, h: 0.045, top: white },
    { at: [0, 0.27, -0.76], w: 0.008, h: 0.008, top: white },
  ], 6));
  for (const [side, x] of [['L', 0.048], ['R', -0.048]] as const) {
    leg(b, { name: `fore${side}`, x, z: 0.19, top: 0.3, knee: 0.16, thick: 0.03, back: 0.006, upper: coat, lower: sock, foot: sock });
  }
  for (const [side, x] of [['L', 0.048], ['R', -0.048]] as const) {
    leg(b, { name: `hind${side}`, x, z: -0.23, top: 0.31, knee: 0.18, thick: 0.034, back: 0.045, upper: coat, lower: sock, foot: sock });
  }
  return b.done();
}

/** A herring gull. Its legs' length is under it: floating or flying, they are folded away. */
export const GULL_LEGS = 0.13;
function buildGull(): AnimalShape {
  const b = createBuilder();
  const white = 0xf2f1ec;
  const grey = 0x8d979f;
  const tip = 0x1c1d20;
  const bill = 0xe0a526;
  b.part('body', null, [0, 0.21, 0], () => b.loft([
    { at: [0, 0.225, -0.25], w: 0.035, h: 0.012, top: white },
    { at: [0, 0.22, -0.14], w: 0.055, h: 0.045, top: white },
    { at: [0, 0.21, 0.02], w: 0.078, h: 0.078, top: white },
    { at: [0, 0.225, 0.13], w: 0.06, h: 0.065, top: white },
    { at: [0, 0.25, 0.19], w: 0.04, h: 0.045, top: white },
  ], 6));
  b.part('head', 'body', [0, 0.25, 0.17], () => {
    b.loft([
      { at: [0, 0.25, 0.16], w: 0.038, h: 0.042, top: white },
      { at: [0, 0.295, 0.225], w: 0.042, h: 0.042, top: white },
      { at: [0, 0.29, 0.27], w: 0.018, h: 0.02, top: white },
    ], 5);
    b.loft([
      { at: [0, 0.288, 0.262], w: 0.012, h: 0.015, top: bill },
      { at: [0, 0.274, 0.335], w: 0.004, h: 0.006, top: bill },
    ], 3);
  });
  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    // Folded along the back, and spread, by turns: the layer shows one or the other.
    b.part(`fold${side}`, 'body', [s * 0.05, 0.25, 0.08], () => b.loft([
      { at: [s * 0.058, 0.235, 0.12], w: 0.02, h: 0.045, top: grey },
      { at: [s * 0.066, 0.24, -0.04], w: 0.022, h: 0.06, top: grey },
      { at: [s * 0.03, 0.245, -0.24], w: 0.014, h: 0.026, top: tip },
      { at: [s * 0.012, 0.25, -0.33], w: 0.003, h: 0.005, top: tip },
    ], 4));
    const order = (points: Vec3[]) => (s > 0 ? points : [...points].reverse());
    b.part(`wing${side}`, 'body', [s * 0.05, 0.25, 0.05], () => b.sheet(order([
      [s * 0.03, 0.25, -0.09], [s * 0.03, 0.255, 0.1], [s * 0.34, 0.255, 0.13], [s * 0.34, 0.25, -0.05],
    ]), grey, white));
    const ends = [grey, grey, tip, tip];
    b.part(`tip${side}`, `wing${side}`, [s * 0.34, 0.253, 0.04], () => b.sheet(order([
      [s * 0.34, 0.25, -0.05], [s * 0.34, 0.255, 0.13], [s * 0.6, 0.253, 0.03], [s * 0.76, 0.25, -0.1],
    ]), s > 0 ? ends : [...ends].reverse(), s > 0 ? [white, white, tip, tip] : [tip, tip, white, white]));
    b.part(`leg${side}`, 'body', [s * 0.03, 0.15, 0.01], () => b.loft([
      { at: [s * 0.03, 0.16, 0.01], w: 0.007, h: 0.007, top: 0xd79a86 },
      { at: [s * 0.03, 0.012, 0.01], w: 0.007, h: 0.007, top: 0xd79a86 },
      { at: [s * 0.03, 0, 0.025], w: 0.022, h: 0.03, top: 0xd79a86 },
    ], 3));
  }
  return b.done();
}

export const buildAnimalShapes = (): Record<AnimalKind, AnimalShape> => ({ gull: buildGull(), deer: buildDeer(), fox: buildFox() });
