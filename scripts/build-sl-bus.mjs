#!/usr/bin/env node
/**
 * Builds the SL bus (assets/models/vehicles/bus_sl_red.glb): a plain red city bus out of
 * flat panels and boxes, after the downloaded model that was here before it (last at
 * commit c95aa30), whose proportions, windows and doors it keeps.
 *
 * It is written in the bus's own frame (BUS_DIMENSIONS in busGeometry.ts: eleven metres
 * long, nose to +z, +x the driver's side, on the road at y 0), with a node for each part
 * that moves, standing on the axle it turns about, and in it a mesh for each surface:
 *
 *   body, wheel-{rear,front}-{left,right}, door-rear, door-front, steering
 *
 * The rider walks, sits and is kept out of things by numbers in busModel.ts. Move a seat, a
 * wheel housing or the cab here and they have to follow; busModel.test.ts checks that they do.
 *
 *   node scripts/build-sl-bus.mjs --tools /tmp/gltf-tools /tmp/bus.glb
 *   node scripts/compress-models.mjs --tools /tmp/gltf-tools \
 *     /tmp/bus.glb src/assets/models/vehicles/bus_sl_red.glb
 *
 * scripts/compress-models.mjs says how to get the tools.
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GRIME_SHEET, PAINT_FACTOR, PAINT_SHEET, grimePoint, grimeSheet, paintPoint, paintSheet } from './lib/busWear.mjs';
import { png } from './lib/carGlb.mjs';

const argv = process.argv.slice(2);
const toolsAt = argv.indexOf('--tools');
const tools = toolsAt >= 0 ? argv.splice(toolsAt, 2)[1] : null;
const [output] = argv;
if (!tools || !output) {
  console.error('Usage: node scripts/build-sl-bus.mjs --tools <dir> <output.glb>');
  process.exit(1);
}
const toolsRequire = createRequire(resolve(tools, 'package.json'));
const load = (name) => import(pathToFileURL(toolsRequire.resolve(name)).href);
const { Document, NodeIO, TextureInfo } = await load('@gltf-transform/core');
const { weld } = await load('@gltf-transform/functions');

// --- Measurements, in the bus's frame. BUS_DIMENSIONS holds the same ones. --------------
const HALF_LENGTH = 5.5;
const HALF_WIDTH = 1.34;
const HEIGHT = 3.37;
/** The bodywork's thickness: how far inside the paint the lining lies. */
const SKIN = 0.05;
const INSIDE = HALF_WIDTH - SKIN;
const FLOOR = 0.48;
const CEILING = 2.92;
const SKIRT = 0.32;
/** The one band of windows round the bus, windscreen and all. */
const SILL = 1.35;
const WINDOW_TOP = 2.6;
const WHEEL = { x: 1.15, y: 0.495, radius: 0.495, halfWidth: 0.135, front: 2.92, rear: -2.63 };
/** Clears the tyre by its suspension's travel, and a little. */
const ARCH = 0.62;
/** The middle door, the one passengers leave by, and the front one, which stays shut. */
const DOOR = { x: -HALF_WIDTH, back: -1.62, front: -0.09, bottom: 0.4, top: WINDOW_TOP };
const FRONT_DOOR = { back: 3.7, front: 4.95 };
/** Boxes over the wheels: |x| of their inner side, their top, and how far they reach along
 * the bus. The front ones are wider, for a wheel that steers. */
const HOUSING = { top: 1.16, reach: 0.66, front: 0.59, rear: 0.62 };
/** The hub of the driver's wheel, how far its column leans, and its rim. */
const STEERING = { x: 0.765, y: 1.415, z: 4.76, tilt: 0.907, radius: 0.27 };

/** The corners are cut off square rather than rounded. Each level of the body is this
 * outline at a height: `nose` and `tail` are how far its ends have drawn in by there,
 * `side` how far its flanks have. */
const LEVELS = [
  { y: SKIRT, nose: 0, tail: 0, side: 0 },
  { y: SILL, nose: 0, tail: 0, side: 0 },
  { y: WINDOW_TOP, nose: 0.155, tail: 0.03, side: 0 },
  { y: 3, nose: 0.24, tail: 0.05, side: 0 },
  { y: 3.13, nose: 0.42, tail: 0.2, side: 0.17 },
];
const NOSE = { cut: 0.32, half: 1.1 };
const TAIL = { cut: 0.13, half: 1.21 };

const PARTS = {
  body: { at: [0, 0, 0] },
  'wheel-rear-right': { at: [-WHEEL.x, WHEEL.y, WHEEL.rear] },
  'wheel-rear-left': { at: [WHEEL.x, WHEEL.y, WHEEL.rear] },
  'wheel-front-left': { at: [WHEEL.x, WHEEL.y, WHEEL.front] },
  'wheel-front-right': { at: [-WHEEL.x, WHEEL.y, WHEEL.front] },
  'door-rear': { at: [DOOR.x, 0, DOOR.back + (DOOR.front - DOOR.back) * 0.25] },
  'door-front': { at: [DOOR.x, 0, DOOR.back + (DOOR.front - DOOR.back) * 0.75] },
  // Not called a wheel: the garage spins every node that is (prepareTrafficScene).
  steering: { at: [STEERING.x, STEERING.y, STEERING.z], tilt: STEERING.tilt },
};

/** What everything is made of. The game lights the lamps by their names (attachBusGlb).
 * `sheet` is the wear drawn over it (lib/busWear.mjs). */
const MATERIALS = {
  paint: { color: PAINT_FACTOR, roughness: 0.54, sheet: 'paint' },
  // The saloon is darker than its stuffs are: the sky's light reaches in here as if there
  // were no roof, so the shade under one is in the colours. The lining most of all, the
  // largest surface aboard.
  lining: { color: 0x3e3d38, roughness: 0.92, sheet: 'grime' },
  // Seen from below and behind through the arches, where it is the wheels' housings.
  floor: { color: 0x1c1d1f, roughness: 0.86, sheet: 'grime', bothSides: true },
  // SL's blue upholstery and yellow grab poles.
  seat: { color: 0x172537, roughness: 0.97, sheet: 'grime' },
  pole: { color: 0x6a4d0b, roughness: 0.5 },
  trim: { color: 0x17181a, roughness: 0.6, bothSides: true },
  rubber: { color: 0x1f1f1e, roughness: 0.97 },
  rim: { color: 0x878480, roughness: 0.57, metalness: 0.49, sheet: 'grime' },
  // Tinted dark, but still to be seen out of. It holds back what is seen through it and no
  // light, so the light it would keep out is off the colours aboard, above. `tinted` is what
  // tells the game to leave it so: other vehicles' glass is held to 0.35 (fixTrafficMaterial).
  glass: { color: 0x0e1311, roughness: 0.17, opacity: 0.62, tinted: true, bothSides: true },
  headlght: { color: 0xdddac8, roughness: 0.25 },
  rearlght: { color: 0x9b1811, roughness: 0.31 },
  turnlght: { color: 0xc16c16, roughness: 0.31 },
};

// --- Shapes. A polygon is flat, and drawn from the side that `out` points to. -----------
/** part -> surface -> [{ corners, normal }] */
const shapes = new Map(Object.keys(PARTS).map((part) => [part, new Map()]));
let part = 'body';

const minus = (a, b) => a.map((value, axis) => value - b[axis]);
const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((value) => value / Math.hypot(...a));

function face(surface, corners, out) {
  // Across the diagonals: right for a polygon with two corners in one place.
  let normal = cross(minus(corners[2], corners[0]), minus(corners.at(-1), corners[1]));
  if (Math.hypot(...normal) < 1e-9) return;
  normal = unit(normal);
  const kept = dot(normal, out) >= 0;
  const surfaces = shapes.get(part);
  if (!surfaces.has(surface)) surfaces.set(surface, []);
  surfaces.get(surface).push({
    corners: kept ? corners : [...corners].reverse(),
    normal: kept ? normal : normal.map((value) => -value),
  });
}

/** Two outlines of as many corners, joined and closed at both ends. */
function solid(surface, from, to) {
  const middle = [0, 1, 2].map((axis) => [...from, ...to].reduce((sum, corner) => sum + corner[axis], 0) / (from.length * 2));
  const add = (corners) => face(surface, corners, minus([0, 1, 2].map((axis) => corners.reduce((sum, c) => sum + c[axis], 0) / corners.length), middle));
  from.forEach((corner, at) => {
    const next = (at + 1) % from.length;
    add([corner, from[next], to[next], to[at]]);
  });
  add(from);
  add(to);
}

/** A box between two bounds an axis; `lean` moves its top along z. */
function box(surface, [x0, x1], [y0, y1], [z0, z1], lean = 0) {
  const ring = (y, dz) => [[x0, y, z0 + dz], [x1, y, z0 + dz], [x1, y, z1 + dz], [x0, y, z1 + dz]];
  solid(surface, ring(y0, 0), ring(y1, lean));
}

/** A bar of `wide` by `deep` from one point to another, `wide` across `side`. */
function bar(surface, from, to, wide, deep, side) {
  const along = unit(minus(to, from));
  const thick = unit(cross(along, side));
  const across = cross(thick, along);
  const ring = (end) => [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    .map(([a, b]) => end.map((value, axis) => value + across[axis] * a * wide / 2 + thick[axis] * b * deep / 2));
  solid(surface, ring(from), ring(to));
}

const circle = (count, radius, turn = 0) => Array.from({ length: count }, (_, at) => {
  const angle = ((at + turn) / count) * Math.PI * 2 - Math.PI / 2;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
});

// --- Bodywork ---------------------------------------------------------------------------
/** The outline of a level, from the front left corner round by the nose, `inset` metres in. */
function outline({ y, nose, tail, side }, inset = 0) {
  const flank = HALF_WIDTH - side - inset;
  const front = HALF_LENGTH - nose - inset;
  const back = -HALF_LENGTH + tail + inset;
  const [noseHalf, tailHalf] = [NOSE.half - side - inset * 0.4, TAIL.half - side - inset * 0.4];
  return [
    [flank, y, front - NOSE.cut], [noseHalf, y, front], [-noseHalf, y, front], [-flank, y, front - NOSE.cut],
    [-flank, y, back + TAIL.cut], [-tailHalf, y, back], [tailHalf, y, back], [flank, y, back + TAIL.cut],
  ];
}
const SIDES = ['nose-left', 'nose', 'nose-right', 'right', 'tail-right', 'tail', 'tail-left', 'left'];
/** Where a flank runs from and to. */
const FLANK = [-HALF_LENGTH + TAIL.cut, HALF_LENGTH - NOSE.cut];

/** The flank below the windows, in upright strips that stop at an arch or a door. */
function flankPanel(surface, x, foot, facing) {
  const openings = x < 0 ? [[DOOR.back, DOOR.front], [FRONT_DOOR.back, FRONT_DOOR.front]] : [];
  const steps = 8;
  const archAt = (z) => {
    for (const axle of [WHEEL.front, WHEEL.rear]) {
      const off = Math.abs(z - axle);
      if (off < ARCH) return Math.max(foot, WHEEL.y + Math.sqrt(ARCH ** 2 - off ** 2));
    }
    return foot;
  };
  const stops = new Set([...FLANK, ...openings.flat()]);
  for (const axle of [WHEEL.front, WHEEL.rear]) {
    for (let step = 0; step <= steps; step += 1) stops.add(axle - Math.cos((step / steps) * Math.PI) * ARCH);
  }
  const at = [...stops].sort((a, b) => a - b);
  for (let index = 0; index + 1 < at.length; index += 1) {
    const [from, to] = [at[index], at[index + 1]];
    const middle = (from + to) / 2;
    const top = openings.some(([back, front]) => middle > back && middle < front) ? DOOR.bottom : SILL;
    // Just inside the strip, or the arch's edge would take the foot beside it for its own.
    const [low, high] = archAt(middle) > foot ? [archAt(from), archAt(to)] : [foot, foot];
    if (top > foot) face(surface, [[x, low, from], [x, high, to], [x, top, to], [x, top, from]], [facing, 0, 0]);
  }
}

for (let level = 0; level + 1 < LEVELS.length; level += 1) {
  const [low, high] = [LEVELS[level], LEVELS[level + 1]];
  const windows = low.y === SILL;
  const [outer, outerTop, inner, innerTop] = [outline(low), outline(high), outline(low, SKIN), outline(high, SKIN)];
  SIDES.forEach((side, at) => {
    const next = (at + 1) % SIDES.length;
    const quad = [outer[at], outer[next], outerTop[next], outerTop[at]];
    const lined = [inner[at], inner[next], innerTop[next], innerTop[at]];
    const middle = [0, 1, 2].map((axis) => (quad[0][axis] + quad[1][axis]) / 2);
    const out = [middle[0], 0, middle[2] - Math.max(-4, Math.min(4, middle[2]))];
    const inward = out.map((value) => -value);
    const flank = side === 'left' || side === 'right';
    if (low.y === SKIRT && flank) {
      const sign = Math.sign(middle[0]);
      flankPanel('paint', sign * HALF_WIDTH, SKIRT, sign);
      flankPanel('lining', sign * INSIDE, FLOOR, -sign);
    } else if (windows && side !== 'tail-left' && side !== 'tail-right') {
      if (side !== 'right') face('glass', quad, out);
      else {
        // The doors have glass of their own.
        const along = [FLANK[0], DOOR.back, DOOR.front, FRONT_DOOR.back, FRONT_DOOR.front, FLANK[1]];
        for (let pane = 0; pane < along.length; pane += 2) {
          const [from, to] = [along[pane], along[pane + 1]];
          face('glass', [[-HALF_WIDTH, SILL, from], [-HALF_WIDTH, SILL, to], [-HALF_WIDTH, WINDOW_TOP, to], [-HALF_WIDTH, WINDOW_TOP, from]], [-1, 0, 0]);
        }
      }
    } else {
      // The black brow over the windscreen, which the destination is written on.
      const brow = low.y === WINDOW_TOP && side.startsWith('nose');
      face(brow ? 'trim' : 'paint', quad, out);
      if (high.y <= 3) face('lining', lined, inward);
    }
  });
}
face('paint', outline(LEVELS.at(-1)), [0, 1, 0]);
face('lining', outline({ ...LEVELS[3], y: CEILING }, SKIN), [0, -1, 0]);

// The windows' frame: a rail under and over them, and posts between.
const posts = { right: [-3.5, 1.85], left: [-3.5, -1.7, 0.1, 1.85, 3.7] };
for (const [low, height] of [[LEVELS[1], 0.07], [LEVELS[2], 0.06]]) {
  const ring = outline(low, SKIN / 2);
  ring.forEach((from, at) => {
    const to = ring[(at + 1) % ring.length];
    if (SIDES[at] !== 'right' || low === LEVELS[2]) return bar('trim', from, to, height, SKIN + 0.02, [0, 1, 0]);
    for (const [back, front] of [[FLANK[0], DOOR.back], [DOOR.front, FRONT_DOOR.back], [FRONT_DOOR.front, FLANK[1]]]) {
      bar('trim', [from[0], low.y, front], [from[0], low.y, back], height, SKIN + 0.02, [0, 1, 0]);
    }
  });
}
outline(LEVELS[1], SKIN / 2).forEach((from, at) => {
  bar('trim', from, outline(LEVELS[2], SKIN / 2)[at], 0.09, SKIN + 0.02, [0, 0, 1]);
});
for (const [side, at] of Object.entries(posts)) {
  const x = (side === 'left' ? 1 : -1) * (HALF_WIDTH - SKIN / 2);
  for (const z of at) bar('trim', [x, SILL, z], [x, WINDOW_TOP, z], 0.09, SKIN + 0.02, [0, 0, 1]);
}
for (const { back, front } of [DOOR, FRONT_DOOR]) {
  for (const z of [back - 0.035, front + 0.035]) {
    bar('trim', [-HALF_WIDTH + SKIN / 2, DOOR.bottom, z], [-HALF_WIDTH + SKIN / 2, DOOR.top, z], 0.07, SKIN + 0.02, [0, 0, 1]);
  }
  box('trim', [-HALF_WIDTH, -INSIDE], [DOOR.bottom - 0.02, FLOOR], [back, front]);
}
// Black lips round the arches, bumpers, the engine's grille, the sign on the kerb side.
for (const side of [1, -1]) {
  for (const axle of [WHEEL.front, WHEEL.rear]) {
    const at = (step) => { const angle = -0.28 + (step / 8) * (Math.PI + 0.56); return [Math.cos(angle), Math.sin(angle)]; };
    for (let step = 0; step < 8; step += 1) {
      const point = ([c, s], radius) => [side * (HALF_WIDTH + 0.012), WHEEL.y + s * radius, axle + c * radius];
      face('trim', [point(at(step), ARCH - 0.02), point(at(step + 1), ARCH - 0.02), point(at(step + 1), ARCH + 0.05), point(at(step), ARCH + 0.05)], [side, 0, 0]);
    }
  }
}
const nose = (surface, [x0, x1], [y0, y1]) => box(surface, [x0, x1], [y0, y1], [HALF_LENGTH - 0.03, HALF_LENGTH + 0.012]);
const tail = (surface, [x0, x1], [y0, y1]) => box(surface, [x0, x1], [y0, y1], [-HALF_LENGTH - 0.012, -HALF_LENGTH + 0.03]);
nose('trim', [-1.09, 1.09], [SKIRT, 0.5]);
tail('trim', [-1.2, 1.2], [SKIRT, 0.5]);
tail('trim', [-0.72, 0.72], [0.62, 1.12]);
box('trim', [-HALF_WIDTH - 0.012, -HALF_WIDTH + 0.02], [2.69, 2.92], [0.3, 1.5]);
for (const side of [1, -1]) {
  const spread = (from, to) => [Math.min(side * from, side * to), Math.max(side * from, side * to)];
  nose('headlght', spread(0.56, 0.74), [0.72, 0.9]);
  nose('headlght', spread(0.78, 0.96), [0.72, 0.9]);
  nose('turnlght', spread(1, 1.07), [0.72, 0.9]);
  tail('rearlght', spread(0.98, 1.16), [0.86, 1.2]);
  tail('turnlght', spread(0.98, 1.16), [0.68, 0.82]);
  for (const z of [2, -4.2]) {
    box('turnlght', spread(HALF_WIDTH - 0.01, HALF_WIDTH + 0.012), [0.78, 0.84], [z, z + 0.14]);
  }
  bar('trim', [side * 1.28, 2.62, 5.1], [side * 1.56, 2.5, 5.36], 0.04, 0.04, [0, 1, 0]);
  box('trim', spread(1.46, 1.66), [2.02, 2.5], [5.3, 5.4]);
}
// The air conditioning, its ends sloped.
{
  const lid = ([x, y, z0, z1]) => [[-x, y, z0], [x, y, z0], [x, y, z1], [-x, y, z1]];
  solid('paint', lid([0.86, 3.12, -3.3, -0.3]), lid([0.7, HEIGHT, -2.9, -0.8]));
  solid('trim', lid([0.7, 3.12, 1.4, 3.1]), lid([0.62, 3.22, 1.5, 3]));
}

// --- Saloon -----------------------------------------------------------------------------
/** One level floor, which leaves the wheels their room. */
const housings = [
  { z: WHEEL.rear, inner: HOUSING.rear }, { z: WHEEL.front, inner: HOUSING.front },
];
{
  const flat = (surface, y, up) => {
    let from = -HALF_LENGTH + 0.13;
    const strip = (half, z0, z1) => face(surface, [[-half, y, z0], [half, y, z0], [half, y, z1], [-half, y, z1]], [0, up, 0]);
    for (const { z, inner } of housings) {
      strip(INSIDE, from, z - HOUSING.reach);
      strip(inner, z - HOUSING.reach, z + HOUSING.reach);
      from = z + HOUSING.reach;
    }
    strip(INSIDE, from, FLANK[1]);
    face(surface, [[-INSIDE, y, FLANK[1]], [INSIDE, y, FLANK[1]], [1.08, y, HALF_LENGTH - 0.05], [-1.08, y, HALF_LENGTH - 0.05]], [0, up, 0]);
  };
  flat('floor', FLOOR, 1);
  flat('trim', SKIRT + 0.02, -1);
}
for (const { z, inner } of housings) {
  for (const side of [1, -1]) {
    const [near, far] = [side * inner, side * INSIDE];
    const [back, front] = [z - HOUSING.reach, z + HOUSING.reach];
    const { top } = HOUSING;
    face('floor', [[near, SKIRT, back], [near, SKIRT, front], [near, top, front], [near, top, back]], [-side, 0, 0]);
    face('floor', [[near, top, back], [near, top, front], [far, top, front], [far, top, back]], [0, 1, 0]);
    face('floor', [[near, SKIRT, back], [far, SKIRT, back], [far, top, back], [near, top, back]], [0, 0, -1]);
    face('floor', [[near, SKIRT, front], [far, SKIRT, front], [far, top, front], [near, top, front]], [0, 0, 1]);
  }
}

/** A seat facing forward, its backrest meeting its cushion at z. */
function seat(x, z, leg = true) {
  const across = [x - 0.205, x + 0.205];
  box('seat', across, [0.73, 0.83], [z - 0.03, z + 0.42]);
  box('seat', across, [0.8, 1.44], [z - 0.07, z], -0.09);
  if (leg) box('trim', [x - 0.05, x + 0.05], [FLOOR, 0.73], [z + 0.08, z + 0.26]);
}
for (const z of [-4.5, -3.75, 0.1, 0.9, 1.7]) {
  for (const side of [1, -1]) for (const x of [0.495, 0.945]) seat(side * x, z);
}
// The back row, right across, on a box over the engine.
for (const x of [-0.9, -0.45, 0, 0.45, 0.9]) seat(x, -5.27, false);
box('floor', [-1.15, 1.15], [FLOOR, 0.73], [-5.3, -4.87]);

const rail = 2.6;
for (const x of [0.3, -0.3]) {
  const pole = (from, to) => {
    const lies = Math.abs(to[2] - from[2]) > 0.1;
    const ring = (end) => circle(6, 0.019).map(([a, b]) => (lies ? [end[0] + a, end[1] + b, end[2]] : [end[0] + a, end[1], end[2] + b]));
    solid('pole', ring(from), ring(to));
  };
  pole([x, rail, -4.55], [x, rail, 2.15]);
  for (const z of [-4.55, -1.8, 0.02, 2.15]) pole([x, FLOOR, z], [x, z === -1.8 || z === 0.02 ? rail : CEILING, z]);
}

// The cab: a half wall round the driver, their seat, the dashboard across the front.
box('trim', [0.4, INSIDE], [FLOOR, 1.5], [3.61, 3.65]);
box('trim', [0.38, 0.42], [FLOOR, 1.3], [3.65, 4.9]);
box('seat', [0.58, 1.02], [0.85, 1], [4.05, 4.52]);
box('seat', [0.58, 1.02], [0.98, 1.68], [3.93, 4.03], -0.05);
box('trim', [0.68, 0.92], [FLOOR, 0.85], [4.15, 4.4]);
solid('trim', [[-1.24, FLOOR, 5.05], [1.24, FLOOR, 5.05], [1.06, FLOOR, 5.42], [-1.06, FLOOR, 5.42]],
  [[-1.24, 1.2, 5.05], [1.24, 1.2, 5.05], [1.06, 1.3, 5.42], [-1.06, 1.3, 5.42]]);
bar('trim', [STEERING.x, 1.1, 5.1], [STEERING.x, STEERING.y - 0.02, STEERING.z + 0.02], 0.06, 0.06, [1, 0, 0]);

// The front door, two leaves that never open, and the two that do.
function doorLeaf(back, front, x) {
  const edge = 0.055;
  const depth = [x - 0.018, x + 0.018];
  box('trim', depth, [DOOR.bottom, DOOR.top], [back, back + edge]);
  box('trim', depth, [DOOR.bottom, DOOR.top], [front - edge, front]);
  for (const y of [DOOR.bottom, DOOR.top - 0.07]) box('trim', depth, [y, y + 0.07], [back + edge, front - edge]);
  box('trim', [x - 0.012, x + 0.018], [DOOR.bottom + 0.07, 0.78], [back + edge, front - edge]);
  // Red to the street only: the inside of the door glared in the dark saloon.
  const panel = x - 0.014;
  face('paint', [[panel, DOOR.bottom + 0.07, back + edge], [panel, DOOR.bottom + 0.07, front - edge], [panel, 0.78, front - edge], [panel, 0.78, back + edge]], [-1, 0, 0]);
  face('glass', [[x, 0.78, back + edge], [x, 0.78, front - edge], [x, DOOR.top - 0.07, front - edge], [x, DOOR.top - 0.07, back + edge]], [-1, 0, 0]);
}
const halves = ({ back, front }) => [[back, (back + front) / 2], [(back + front) / 2, front]];
for (const [back, front] of halves(FRONT_DOOR)) doorLeaf(back, front, -HALF_WIDTH + 0.02);
halves(DOOR).forEach(([back, front], leaf) => {
  part = leaf ? 'door-front' : 'door-rear';
  doorLeaf(back, front, DOOR.x);
});

// --- Wheels -----------------------------------------------------------------------------
for (const [name, { at }] of Object.entries(PARTS).filter(([key]) => key.startsWith('wheel-'))) {
  part = name;
  const side = Math.sign(at[0]);
  const disc = (count, radius, x, turn) => circle(count, radius, turn).map(([z, y]) => [at[0] + side * x, at[1] + y, at[2] + z]);
  solid('rubber', disc(16, WHEEL.radius, -WHEEL.halfWidth), disc(16, WHEEL.radius, WHEEL.halfWidth));
  solid('rim', disc(12, 0.31, 0.1), disc(12, 0.29, WHEEL.halfWidth + 0.012));
  solid('rim', disc(8, 0.12, 0.1), disc(8, 0.09, WHEEL.halfWidth + 0.045));
  for (let hole = 0; hole < 6; hole += 1) {
    const ring = [[-0.2, 0.17], [0.2, 0.17], [0.2, 0.235], [-0.2, 0.235]].map(([turn, radius]) => {
      const angle = (hole / 6) * Math.PI * 2 + turn;
      return [at[0] + side * (WHEEL.halfWidth + 0.015), at[1] + Math.sin(angle) * radius, at[2] + Math.cos(angle) * radius];
    });
    face('rubber', ring, [side, 0, 0]);
  }
}

// --- The driver's wheel, laid out flat about its own axis and then leant (`tilted`). -----
const lean = ([x, y, z]) => [x, y * Math.cos(STEERING.tilt) - z * Math.sin(STEERING.tilt), y * Math.sin(STEERING.tilt) + z * Math.cos(STEERING.tilt)];
const onColumn = (corner) => lean(corner).map((value, axis) => value + PARTS.steering.at[axis]);
part = 'steering';
{
  const [outer, inner] = [circle(12, STEERING.radius), circle(12, STEERING.radius - 0.035)];
  outer.forEach((from, at) => {
    const next = (at + 1) % 12;
    solid('trim', [from, outer[next], inner[next], inner[at]].map(([x, y]) => onColumn([x, y, -0.015])),
      [from, outer[next], inner[next], inner[at]].map(([x, y]) => onColumn([x, y, 0.015])));
  });
  const spoke = (z) => [[-0.245, -0.03], [0.245, -0.03], [0.245, 0.03], [-0.245, 0.03]].map(([x, y]) => onColumn([x, y, z]));
  solid('trim', spoke(-0.012), spoke(0.012));
}

// --- Writing ----------------------------------------------------------------------------
const linear = (byte) => {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const document = new Document();
const buffer = document.createBuffer();
const sheets = {
  paint: { size: PAINT_SHEET, pixels: paintSheet([WHEEL.front, WHEEL.rear]), point: paintPoint },
  grime: { size: GRIME_SHEET, pixels: grimeSheet(), point: grimePoint, repeats: true },
};
for (const [name, sheet] of Object.entries(sheets)) {
  sheet.texture = document.createTexture(name).setMimeType('image/png').setImage(png(sheet.size, sheet.size, 3, sheet.pixels));
}
const materials = new Map(Object.entries(MATERIALS).map(([name, { color, roughness, metalness = 0, opacity = 1, sheet, tinted, bothSides = false }]) => {
  const material = document.createMaterial(name)
    .setBaseColorFactor([linear(color >> 16), linear((color >> 8) & 255), linear(color & 255), opacity])
    .setRoughnessFactor(roughness).setMetallicFactor(metalness)
    .setExtras(tinted ? { tinted } : {})
    .setAlphaMode(opacity < 1 ? 'BLEND' : 'OPAQUE')
    .setDoubleSided(bothSides);
  if (sheet) {
    material.setBaseColorTexture(sheets[sheet].texture);
    const wrap = sheets[sheet].repeats ? TextureInfo.WrapMode.REPEAT : TextureInfo.WrapMode.CLAMP_TO_EDGE;
    // Unblended up close, as the cars' sheets are.
    material.getBaseColorTextureInfo().setMagFilter(TextureInfo.MagFilter.NEAREST)
      .setMinFilter(TextureInfo.MinFilter.LINEAR_MIPMAP_LINEAR).setWrapS(wrap).setWrapT(wrap);
  }
  return [name, material];
}));
const scene = document.createScene('bus');
let triangles = 0;
for (const [name, { at, tilt = 0 }] of Object.entries(PARTS)) {
  const node = document.createNode(name).setTranslation(at).setRotation([Math.sin(tilt / 2), 0, 0, Math.cos(tilt / 2)]);
  scene.addChild(node);
  const untilt = ([x, y, z]) => [x, y * Math.cos(tilt) + z * Math.sin(tilt), z * Math.cos(tilt) - y * Math.sin(tilt)];
  for (const [surface, polygons] of shapes.get(name)) {
    const [position, normals, uv] = [[], [], []];
    const point = sheets[MATERIALS[surface].sheet]?.point;
    for (const { corners, normal } of polygons) {
      for (let index = 1; index + 1 < corners.length; index += 1) {
        for (const corner of [corners[0], corners[index], corners[index + 1]]) {
          position.push(...untilt(minus(corner, at)));
          normals.push(...untilt(normal));
          if (point) uv.push(...point(corner, normal));
        }
        triangles += 1;
      }
    }
    const accessor = (values, type = 'VEC3') => document.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
    const primitive = document.createPrimitive().setMaterial(materials.get(surface))
      .setAttribute('POSITION', accessor(position)).setAttribute('NORMAL', accessor(normals));
    if (point) primitive.setAttribute('TEXCOORD_0', accessor(uv, 'VEC2'));
    // A node of its own per surface, so a part is always a group with its meshes in it.
    node.addChild(document.createNode(`${name}-${surface}`).setMesh(document.createMesh(`${name}-${surface}`).addPrimitive(primitive)));
  }
}
await document.transform(weld());
await new NodeIO().write(output, document);
console.log(`${output}: ${triangles} triangles in ${Object.keys(PARTS).length} parts`);
