/**
 * What a traffic light looks like: one mast on a crossing's refuge island (crossingSignals.ts)
 * carrying everything the crossing's lights are, as a real refuge's does: a head for each
 * direction of traffic, under them a walk signal for the walkers at either kerb, and a push
 * button at hand height.
 *
 * Two draws for every mast in the city, by night, and one by day: the masts, lenses and all,
 * are one instanced mesh and the glows round their lit lenses another. Each instance carries
 * what it shows as two small attributes (`aHeads`, `aWalk`), and the shaders work out from
 * them which lens is lit, in what colour, and what of the housing round it that lights. They
 * were fifteen draws, a mesh per lens position, with a pole of their own for each walk signal.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { INSPECTION_USER_DATA_KEY, type WorldInspectionRecord } from '@/world/inspection';
import { LAMP_HALO_MIN_SCREEN, LAMP_HALO_RENDER_ORDER } from '@/world/props/lampHalos';
import {
  fadeIn,
  SIGNAL_FACE_OUT,
  SIGNAL_HEAD_HEIGHT,
  SIGNAL_LIT_HEX,
  SIGNAL_TOP,
  signalAspectTiming,
  walkAspectTiming,
  type AspectTiming,
  type SignalAspect,
  type TrafficSignal,
} from './trafficLights';
import { withWear } from '@/world/render/wear';

/** A built batch of signals plus the calls that drive them. */
export interface TrafficLightBatch {
  group: THREE.Group;
  /** Repaints only the masts of which something changed since the last call, so the steady
   * state costs two comparisons a mast and no GPU traffic at all. `onChange` is told of each
   * mast whose heads or walk signals show another colour than they last did, for the light
   * it casts (lampLightMap.ts). */
  update(timeSeconds: number, onChange?: (signal: TrafficSignal) => void): void;
  /** Brings the lit lenses, their glow and the light they throw up at dusk (0..1). */
  setNight(nightFactor: number): void;
  /** Switches one mast on or off when knocked over. */
  setLit(index: number, lit: boolean): void;
}

/** What a lens is, as the shaders count: an aspect's place here, top lens to bottom. */
const ASPECTS: readonly SignalAspect[] = ['red', 'amber', 'green'];
/** Shown by a mast that is knocked over. */
const DARK = -1;

/** One module of a head: a lens in its own box, a head being a stack of them. */
interface HeadSpec {
  /** The aspects it has, top to bottom, and the heights of their lenses over the mast's foot. */
  lamps: ReadonlyArray<{ aspect: number; y: number }>;
  /** Of one module. */
  width: number;
  height: number;
  depth: number;
  lensRadius: number;
  /** The face, out from the pole's axis. */
  faceOut: number;
  /** How far the dark board behind it reaches past it on every side; none for a walk signal,
   * which nobody has to find at 60 m against the sky. */
  board: number;
  /** Which walk signal texture, or a plain lens. */
  walk: boolean;
}
const VEHICLE_HEAD: HeadSpec = {
  lamps: ASPECTS.map((_, aspect) => ({ aspect, y: SIGNAL_HEAD_HEIGHT + (1 - aspect) * 0.36 })),
  width: 0.34, height: 0.35, depth: 0.2, lensRadius: 0.125, faceOut: SIGNAL_FACE_OUT, board: 0.13, walk: false,
};
const WALK_HEAD: HeadSpec = {
  lamps: [{ aspect: 0, y: 2.47 }, { aspect: 2, y: 2.15 }],
  width: 0.3, height: 0.31, depth: 0.18, lensRadius: 0.115, faceOut: 0.33, board: 0, walk: true,
};
/** Each head and the way it faces from the mast's own yaw, in quarter turns. */
const HEADS: ReadonlyArray<{ spec: HeadSpec; quarter: number }> = [
  { spec: VEHICLE_HEAD, quarter: 0 }, { spec: VEHICLE_HEAD, quarter: 2 },
  { spec: WALK_HEAD, quarter: 1 }, { spec: WALK_HEAD, quarter: 3 },
];

/** What a vertex belongs to (`aPart`): the pole, a vehicle head's or a walk signal's body, or
 * a lens of either, from which the shader counts the lens's aspect. */
const PART = { pole: 0, vehicleBody: 1, walkBody: 2, vehicleLens: 3, walkLens: 6 } as const;

const METAL = new THREE.Color(0x5b6164);
const METAL_DARK = new THREE.Color(0x33383b);
const HOUSING = new THREE.Color(0x15181a);
/** The board's rim: the light frame that makes a head readable against a bright sky or a
 * dark facade, which a black box on a black board is not. */
const RIM = new THREE.Color(0xd8d4c8);
const BUTTON = new THREE.Color(0xd9a21f);
/** An unlit lens is not black: it is a dark, slightly coloured piece of glass, and painting
 * it black makes a head read as having only one lamp. */
const GLASS = [0x4a1712, 0x4a3310, 0x124a26].map((hex) => new THREE.Color(hex));

/** The glow round a lit lens at night, metres, held to the lamps' minimum size on screen far
 * off (LAMP_HALO_MIN_SCREEN) so a junction down a long road still shows its colour. */
const HALO_RADIUS = { vehicle: 0.62, walk: 0.42 };
/** How far the glow is drawn toward the camera from the lens, so the lens's own hood does not
 * hide its core. */
const HALO_CLEARANCE = 0.2;
/** How bright a lit lens is by day, a lamp in sunlight, and at night, where it is the
 * brightest point at the junction. */
const LENS_DAY = 1.25;
const LENS_NIGHT = 2.1;
/** How far the lit lens's light reaches over its own hood and the housing's face, metres,
 * and how bright it is there by day (it is what reads at night). */
const FACE_GLOW_RADIUS = 0.15;
const FACE_GLOW_DAY = 0.15;

/** Gives every vertex its colour, its part and where it lies in its head's own frame: across
 * its face, up from the mast's foot and out from its face. */
function asPart(geometry: THREE.BufferGeometry, color: THREE.Color, part: number, faceOut = 0): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  if (flat !== geometry) geometry.dispose();
  const position = flat.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const face = new Float32Array(position.count * 3);
  for (let index = 0; index < position.count; index += 1) {
    colors.set([color.r, color.g, color.b], index * 3);
    face.set([position.getX(index), position.getY(index), position.getZ(index) - faceOut], index * 3);
  }
  flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  flat.setAttribute('aFace', new THREE.BufferAttribute(face, 3));
  flat.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(position.count).fill(part), 1));
  if (!flat.getAttribute('uv')) flat.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(position.count * 2), 2));
  return flat;
}

/** A rectangle with its corners cut off, one step to each: sixteen of these stand on a mast, and
 * a rounder corner of a few centimetres was a third of its triangles. */
function roundedOutline(width: number, height: number, radius: number): THREE.Vector2[] {
  const points: THREE.Vector2[] = [];
  const x = width / 2 - radius;
  const y = height / 2 - radius;
  [[x, y], [-x, y], [-x, -y], [x, -y]].forEach(([cornerX, cornerY], corner) => {
    for (let step = 0; step <= 1; step += 1) {
      const angle = ((corner + step) * Math.PI) / 2;
      points.push(new THREE.Vector2(cornerX + Math.cos(angle) * radius, cornerY + Math.sin(angle) * radius));
    }
  });
  return points;
}

/** A rounded slab from `back` to `front` along z, its back left open where nothing sees it. */
function roundedSlab(width: number, height: number, radius: number, y: number, back: number, front: number): THREE.BufferGeometry {
  const slab = new THREE.ExtrudeGeometry(new THREE.Shape(roundedOutline(width, height, radius)), {
    depth: front - back, bevelEnabled: false, steps: 1,
  });
  slab.translate(0, y, back);
  return slab;
}

/**
 * A lens's hood: a tube round it, long above and cut away below, which keeps the sun off the
 * lens and leaves it open to whoever stands under it.
 */
function hood(radius: number, length: number, y: number, faceOut: number): THREE.BufferGeometry {
  const STEPS = 7;
  /** How far round the tube goes, from the top either way. */
  const HALF_TURN = 2.25;
  const position: number[] = [];
  const at = (step: number) => {
    const angle = (step / STEPS) * 2 * HALF_TURN - HALF_TURN;
    const reach = length * (0.32 + 0.68 * Math.cos((angle / HALF_TURN) * (Math.PI / 2)));
    return { x: Math.sin(angle) * radius, y: y + Math.cos(angle) * radius, z: faceOut + reach };
  };
  for (let step = 0; step < STEPS; step += 1) {
    const a = at(step);
    const b = at(step + 1);
    position.push(
      a.x, a.y, faceOut, a.x, a.y, a.z, b.x, b.y, b.z,
      a.x, a.y, faceOut, b.x, b.y, b.z, b.x, b.y, faceOut,
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function headParts(spec: HeadSpec): THREE.BufferGeometry[] {
  const { lamps, width, height, depth, lensRadius, faceOut, board, walk } = spec;
  const body = walk ? PART.walkBody : PART.vehicleBody;
  const back = faceOut - depth;
  const parts: THREE.BufferGeometry[] = [];
  const middle = (lamps[0].y + lamps[lamps.length - 1].y) / 2;
  const tall = lamps[0].y - lamps[lamps.length - 1].y + height;
  for (const { aspect, y } of lamps) {
    parts.push(asPart(roundedSlab(width, height, 0.05, y, back, faceOut), HOUSING, body, faceOut));
    parts.push(asPart(hood(lensRadius + 0.022, walk ? 0.13 : 0.2, y, faceOut), HOUSING, body, faceOut));
    const lens = new THREE.CircleGeometry(lensRadius, 12);
    lens.translate(0, y, faceOut + 0.004);
    parts.push(asPart(lens, GLASS[aspect], (walk ? PART.walkLens : PART.vehicleLens) + aspect, faceOut));
  }
  if (board > 0) {
    const across = width + board * 2;
    const up = tall + board * 2;
    // The rim a little larger behind the board, so from the front it shows only as a line
    // round it, and the plain back of the board behind that.
    parts.push(asPart(roundedSlab(across, up, 0.1, middle, back - 0.02, back), HOUSING, body, faceOut));
    parts.push(asPart(roundedSlab(across + 0.05, up + 0.05, 0.12, middle, back - 0.03, back - 0.018), RIM, body, faceOut));
    parts.push(asPart(roundedSlab(across + 0.05, up + 0.05, 0.12, middle, back - 0.045, back - 0.03), HOUSING, body, faceOut));
  }
  for (const y of [middle + tall * 0.32, middle - tall * 0.32]) {
    const bracket = new THREE.BoxGeometry(0.05, 0.05, back);
    bracket.translate(0, y, back / 2);
    parts.push(asPart(bracket, METAL_DARK, body, faceOut));
  }
  return parts;
}

/** The whole mast, foot at the origin, its front head toward +z. */
function buildMastGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tube = (top: number, bottom: number, from: number, to: number, color: THREE.Color) => {
    const cylinder = new THREE.CylinderGeometry(top, bottom, to - from, 8);
    cylinder.translate(0, (from + to) / 2, 0);
    parts.push(asPart(cylinder, color, PART.pole));
  };
  tube(0.17, 0.17, 0, 0.035, METAL_DARK);
  // The wider foot, with the door its wires are behind, and the pole out of it.
  tube(0.092, 0.1, 0.035, 0.85, METAL_DARK);
  tube(0.062, 0.062, 0.85, SIGNAL_TOP - 0.05, METAL);
  tube(0.02, 0.07, SIGNAL_TOP - 0.05, SIGNAL_TOP, METAL_DARK);
  // The push button, on the side the walkers pass (crossingSignals.ts turns the front head
  // away from the crossing).
  const box = new THREE.BoxGeometry(0.12, 0.2, 0.08);
  box.translate(0, 1.08, -0.1);
  parts.push(asPart(box, BUTTON, PART.pole));
  const plate = new THREE.BoxGeometry(0.07, 0.07, 0.015);
  plate.translate(0, 1.05, -0.145);
  parts.push(asPart(plate, HOUSING, PART.pole));
  for (const { spec, quarter } of HEADS) {
    for (const part of headParts(spec)) parts.push(part.rotateY((quarter * Math.PI) / 2));
  }
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  if (!merged) throw new Error('signal mast parts did not merge');
  return merged;
}

/** A quad for the glow of every lens on a mast, where the lens is and the way it faces. */
function buildHaloGeometry(): THREE.BufferGeometry {
  const corner: number[] = [];
  const lens: number[] = [];
  const out: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  for (const { spec, quarter } of HEADS) {
    const x = Math.sin((quarter * Math.PI) / 2);
    const z = Math.cos((quarter * Math.PI) / 2);
    for (const { aspect, y } of spec.lamps) {
      const first = part.length;
      for (const [cornerX, cornerY] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        corner.push(cornerX, cornerY, 0);
        lens.push(x * spec.faceOut, y, z * spec.faceOut);
        out.push(x, z);
        part.push((spec.walk ? PART.walkLens : PART.vehicleLens) + aspect);
      }
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corner, 3));
  geometry.setAttribute('aLens', new THREE.Float32BufferAttribute(lens, 3));
  geometry.setAttribute('aOut', new THREE.Float32BufferAttribute(out, 2));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  geometry.setIndex(index);
  return geometry;
}

const float = (value: number) => value.toFixed(4);
const vec3 = (hex: number) => {
  const { r, g, b } = new THREE.Color(hex);
  return `vec3(${float(r)}, ${float(g)}, ${float(b)})`;
};

/** What a mast shows is `(aspect, the aspect before it, how far the light has crossed from
 * that to this)`, the aspect below 0 where it is dark. */
const SHOWN_GLSL = `
  vec3 aspectColor(float aspect) {
    return aspect < 0.5 ? ${vec3(SIGNAL_LIT_HEX.red)} : aspect < 1.5 ? ${vec3(SIGNAL_LIT_HEX.amber)} : ${vec3(SIGNAL_LIT_HEX.green)};
  }
  bool lensLit(float part, vec3 heads, vec3 walk) {
    float aspect = part > ${float(PART.walkLens - 0.5)} ? part - ${float(PART.walkLens)} : part - ${float(PART.vehicleLens)};
    return abs((part > ${float(PART.walkLens - 0.5)} ? walk.x : heads.x) - aspect) < 0.5;
  }
`;

function mastMaterial(night: THREE.IUniform<number>): THREE.MeshStandardMaterial {
  // Both sides, for the hoods: open tubes, seen from inside as often as from out.
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSignalNight = night;
    shader.uniforms.uFigures = { value: walkFigures() };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 aFace;
        attribute float aPart;
        attribute vec3 aHeads;
        attribute vec3 aWalk;
        varying vec3 vFace;
        varying vec2 vLensUv;
        varying vec3 vHeads;
        varying vec3 vWalk;
        varying float vPart;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vFace = aFace;
        vLensUv = uv;
        vHeads = aHeads;
        vWalk = aWalk;
        vPart = aPart;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uSignalNight;
        uniform sampler2D uFigures;
        varying vec3 vFace;
        varying vec2 vLensUv;
        varying vec3 vHeads;
        varying vec3 vWalk;
        varying float vPart;
        ${SHOWN_GLSL}`)
      // Glass, not painted metal.
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        if (vPart > ${float(PART.vehicleLens - 0.5)}) {
          roughnessFactor = 0.2;
          metalnessFactor = 0.0;
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          vec2 lens = vLensUv * 2.0 - 1.0;
          float r2 = dot(lens, lens);
          // Sampled whatever the part: a texture read inside a branch has no mip level.
          bool isWalk = vPart > ${float(PART.walkBody - 0.5)} && vPart < ${float(PART.vehicleLens - 0.5)} || vPart > ${float(PART.walkLens - 0.5)};
          float figure = texture2D(uFigures, vec2((vLensUv.x + (vPart > ${float(PART.walkLens + 1)} ? 1.0 : 0.0)) * 0.5, vLensUv.y)).r;
          if (vPart > ${float(PART.vehicleLens - 0.5)}) {
            if (lensLit(vPart, vHeads, vWalk)) {
              vec3 lit = aspectColor(isWalk ? vWalk.x : vHeads.x);
              // Brightest in the middle, where its lamps point straight at whoever looks.
              float face = isWalk ? figure : 1.0 - 0.45 * r2;
              // And past its own colour there at night, as a lamp looked into is.
              vec3 core = mix(lit, vec3(1.0), 0.35 * uSignalNight * exp(-r2 * 5.0) * (isWalk ? 0.4 : 1.0));
              totalEmissiveRadiance += core * face * mix(${float(LENS_DAY)}, ${float(LENS_NIGHT)}, uSignalNight);
            }
          } else if (vPart > ${float(PART.vehicleBody - 0.5)}) {
            // What a lit lens shines on: the face of its housing (front-facing, in its plane)
            // and the inside of its hood (back faces, out in front of it). Not the housing's
            // sides nor the hood's outside, which the lens is behind.
            vec3 shown = isWalk ? vWalk : vHeads;
            float lensY = isWalk
              ? (shown.x < 0.5 ? ${float(WALK_HEAD.lamps[0].y)} : ${float(WALK_HEAD.lamps[1].y)})
              : ${float(SIGNAL_HEAD_HEIGHT)} + (1.0 - shown.x) * ${float(VEHICLE_HEAD.lamps[0].y - VEHICLE_HEAD.lamps[1].y)};
            float onFace = gl_FrontFacing ? step(abs(vFace.z), 0.006) : step(-0.006, vFace.z);
            vec2 fromLens = vec2(vFace.x, vFace.y - lensY);
            float reach = (dot(fromLens, fromLens) + vFace.z * vFace.z) / ${float(FACE_GLOW_RADIUS ** 2)};
            totalEmissiveRadiance += shown.x < -0.5 ? vec3(0.0)
              : mix(aspectColor(shown.y), aspectColor(shown.x), shown.z) * (onFace * exp(-reach) * mix(${float(FACE_GLOW_DAY)}, 1.1, uSignalNight));
          }
        }`);
  };
  material.customProgramCacheKey = () => 'signal-mast';
  return withWear(material, { foot: 0, rust: 0.35 });
}

const HALO_VERTEX_SHADER = `
  attribute vec3 aLens;
  attribute vec2 aOut;
  attribute float aPart;
  attribute vec3 aHeads;
  attribute vec3 aWalk;
  varying vec2 vHaloUv;
  varying vec3 vHaloColor;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_vertex>
  ${SHOWN_GLSL}

  void main() {
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(aLens, 1.0);
    float viewDistance = max(-mvPosition.z, 0.001);
    // A lens shines out of its face: the glow goes as it turns side on, and from behind the
    // head there is none. An unlit lens's quad collapses to nothing.
    vec3 outward = normalize((modelViewMatrix * instanceMatrix * vec4(aOut.x, 0.0, aOut.y, 0.0)).xyz);
    float facing = smoothstep(-0.05, 0.55, dot(outward, normalize(-mvPosition.xyz)));
    bool isWalk = aPart > ${float(PART.walkLens - 0.5)};
    float lit = lensLit(aPart, aHeads, aWalk) ? facing : 0.0;
    float radius = isWalk ? ${float(HALO_RADIUS.walk)} : ${float(HALO_RADIUS.vehicle)};
    // Held to a size on screen by its longest side, so it does not shrink away far off.
    radius = max(radius, ${float(LAMP_HALO_MIN_SCREEN)} * viewDistance / projectionMatrix[1][1]) * step(0.001, lit);
    vHaloColor = aspectColor(isWalk ? aWalk.x : aHeads.x) * lit * (isWalk ? 0.7 : 1.0);
    mvPosition.z += ${float(HALO_CLEARANCE)};
    mvPosition.xy += position.xy * radius;
    vHaloUv = position.xy;
    vFogDepth = -mvPosition.z;
    gl_Position = projectionMatrix * mvPosition;
    #include <logdepthbuf_vertex>
  }
`;

const HALO_FRAGMENT_SHADER = `
  uniform float uNight;
  uniform float fogDensity;
  varying vec2 vHaloUv;
  varying vec3 vHaloColor;
  varying float vFogDepth;

  #include <common>
  #include <logdepthbuf_pars_fragment>

  void main() {
    float r2 = dot(vHaloUv, vHaloUv);
    // A soft skirt under a small hot core (the lamps' shape, lampHalos.ts, held lower: the
    // lens in the middle of it is there to be read), to zero at the rim.
    float glow = (exp(-r2 * 5.5) * 0.5 + exp(-r2 * 30.0) * 0.8) * max(1.0 - r2, 0.0);
    float transmit = exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    gl_FragColor = vec4(vHaloColor * (glow * 1.8 * uNight * transmit), 1.0);

    #include <logdepthbuf_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/** Pixels across one figure. */
const FIGURE_SIZE = 32;
/** Lens glass round the lit figure, as a fraction of the lens colour: dark, as the mask in a
 * real one is, but not so dark that the lens reads as a hole. */
const FIGURE_GROUND = 0.12;

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/** Each figure's head and strokes on a 32-pixel lens, y up (a DataTexture's first row is its
 * bottom): the standing one (red), then the walking one (green). */
const FIGURES: ReadonlyArray<{ head: [number, number]; strokes: Array<[number, number, number, number]> }> = [
  { head: [16, 25], strokes: [[16, 21, 16, 12], [15, 12, 14.5, 4], [17, 12, 17.5, 4], [15, 20, 13.5, 12.5], [17, 20, 18.5, 12.5]] },
  { head: [16.5, 25], strokes: [[16, 21, 14.5, 13], [14.5, 13, 10, 5], [14.5, 13, 19.5, 5.5], [16, 19.5, 11, 15], [16, 19.5, 21, 16.5]] },
];

let figures: THREE.DataTexture | null = null;

/**
 * The two figures side by side, as a brightness mask the lens colour multiplies: a figure on
 * a walk signal is what tells it from a vehicle head at a glance. Rasterised from strokes in
 * code rather than a canvas, which a worker or a test has none of, and shared by every batch
 * for the page's life.
 */
export function walkFigures(): THREE.DataTexture {
  if (figures) return figures;
  const width = FIGURE_SIZE * FIGURES.length;
  const data = new Uint8Array(width * FIGURE_SIZE * 4);
  FIGURES.forEach(({ head, strokes }, figure) => {
    for (let y = 0; y < FIGURE_SIZE; y += 1) {
      for (let x = 0; x < FIGURE_SIZE; x += 1) {
        const px = x + 0.5;
        const py = y + 0.5;
        let ink = Math.hypot(px - head[0], py - head[1]) - 2.6;
        for (const [ax, ay, bx, by] of strokes) ink = Math.min(ink, distanceToSegment(px, py, ax, ay, bx, by) - 1.3);
        // A pixel's worth of soft edge, so the figure does not shimmer at a distance.
        const cover = Math.min(1, Math.max(0, 0.5 - ink));
        const value = Math.round((FIGURE_GROUND + (1 - FIGURE_GROUND) * cover) * 255);
        data.set([value, value, value, 255], (y * width + figure * FIGURE_SIZE + x) * 4);
      }
    }
  });
  figures = new THREE.DataTexture(data, width, FIGURE_SIZE, THREE.RGBAFormat);
  figures.magFilter = THREE.LinearFilter;
  figures.minFilter = THREE.LinearMipmapLinearFilter;
  figures.generateMipmaps = true;
  figures.needsUpdate = true;
  return figures;
}

export function createTrafficLights(signals: readonly TrafficSignal[]): TrafficLightBatch {
  const group = new THREE.Group();
  group.name = 'world:traffic-lights';
  if (!signals.length) return { group, update: () => {}, setNight: () => {}, setLit: () => {} };

  // One pair of attributes for both meshes: what a mast shows is written once.
  const heads = new THREE.InstancedBufferAttribute(new Float32Array(signals.length * 3).fill(DARK), 3);
  const walk = new THREE.InstancedBufferAttribute(new Float32Array(signals.length * 3).fill(DARK), 3);
  const mastNight: THREE.IUniform<number> = { value: 0 };
  const mastGeometry = buildMastGeometry();
  const haloGeometry = buildHaloGeometry();
  for (const geometry of [mastGeometry, haloGeometry]) {
    geometry.setAttribute('aHeads', heads);
    geometry.setAttribute('aWalk', walk);
  }
  const masts = new THREE.InstancedMesh(mastGeometry, mastMaterial(mastNight), signals.length);
  masts.name = 'world:traffic-lights:masts';
  masts.castShadow = true;
  masts.receiveShadow = true;

  // Light adds onto what is behind it and hides nothing; drawn after the roads (see
  // LAMP_HALO_RENDER_ORDER), and not there at all by day.
  const haloMaterial = new THREE.ShaderMaterial({
    vertexShader: HALO_VERTEX_SHADER,
    fragmentShader: HALO_FRAGMENT_SHADER,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uNight: { value: 0 } }]),
    fog: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
  const glows = new THREE.InstancedMesh(haloGeometry, haloMaterial, signals.length);
  glows.name = 'world:traffic-lights:glows';
  glows.castShadow = false;
  glows.receiveShadow = false;
  glows.frustumCulled = false;
  glows.renderOrder = LAMP_HALO_RENDER_ORDER;
  // Light is not a thing to click on.
  glows.raycast = () => {};
  glows.visible = false;

  const matrix = new THREE.Matrix4();
  signals.forEach((signal, index) => {
    // Measured up from the surface the mast stands on, not from y=0: a signal inside a
    // landuse mound used to be planted at the ground plane, knee-deep in the bank round it.
    matrix.makeRotationY(signal.yaw);
    matrix.setPosition(signal.x, signal.y ?? 0, signal.z);
    masts.setMatrixAt(index, matrix);
    glows.setMatrixAt(index, matrix);
  });
  masts.instanceMatrix.needsUpdate = true;
  glows.instanceMatrix.needsUpdate = true;
  masts.userData[INSPECTION_USER_DATA_KEY] = signals.map((signal, index) => ({
    id: `runtime:traffic-signal:${index}:${signal.x.toFixed(1)}:${signal.z.toFixed(1)}`,
    category: 'object',
    title: 'Traffic signal',
    source: 'runtime',
    properties: { kind: 'traffic_signals', phase: signal.group === 1 ? 'B' : 'A' },
  } satisfies WorldInspectionRecord));
  group.add(masts, glows);

  /** Never painted yet: a mast first painted mid-aspect (a rebuild, a batch coming into
   * range) shows the light it has been showing, not a fade it never made. */
  const UNPAINTED = -2;
  const shownHeads = new Int8Array(signals.length).fill(UNPAINTED);
  const shownWalk = new Int8Array(signals.length).fill(UNPAINTED);
  /** Whether the light has finished crossing to the aspect shown: bit 1 heads, bit 2 walk. */
  const settled = new Uint8Array(signals.length);
  const disabled = new Uint8Array(signals.length);

  /** Paints one of a mast's two sets of lenses. Whether it changed, or null for nothing new. */
  const paint = (
    index: number, timing: AspectTiming<SignalAspect>, shown: Int8Array, attribute: THREE.InstancedBufferAttribute, bit: number,
  ): boolean | null => {
    const aspect = ASPECTS.indexOf(timing.aspect);
    const changed = shown[index] !== aspect;
    if (!changed && settled[index] & bit) return null;
    const fade = shown[index] === UNPAINTED ? 1 : fadeIn(timing.age);
    shown[index] = aspect;
    settled[index] = fade >= 1 ? settled[index] | bit : settled[index] & ~bit;
    attribute.setXYZ(index, aspect, ASPECTS.indexOf(timing.previous), fade);
    attribute.needsUpdate = true;
    return changed;
  };
  return {
    group,
    update(timeSeconds, onChange) {
      for (let index = 0; index < signals.length; index += 1) {
        if (disabled[index]) continue;
        const signal = signals[index];
        const headsChanged = paint(index, signalAspectTiming(signal, timeSeconds), shownHeads, heads, 1);
        const walkChanged = paint(index, walkAspectTiming(signal, timeSeconds), shownWalk, walk, 2);
        if (headsChanged || walkChanged) onChange?.(signal);
      }
    },
    setNight(nightFactor) {
      const night = Math.min(1, Math.max(0, nightFactor));
      mastNight.value = night;
      haloMaterial.uniforms.uNight.value = night;
      // Nothing to add by day, so nothing drawn.
      glows.visible = night > 0.02;
    },
    setLit(index, isLit) {
      if (index < 0 || index >= signals.length) return;
      disabled[index] = isLit ? 0 : 1;
      shownHeads[index] = UNPAINTED;
      shownWalk[index] = UNPAINTED;
      if (isLit) return;
      heads.setXYZ(index, DARK, DARK, 1);
      walk.setXYZ(index, DARK, DARK, 1);
      heads.needsUpdate = true;
      walk.needsUpdate = true;
    },
  };
}
