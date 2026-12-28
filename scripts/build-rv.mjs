#!/usr/bin/env node
/**
 * Builds the RV (assets/models/vehicles/rv.glb): a cream motorhome with brown and orange
 * bands, nine and a half metres of it, and the whole of its cabin.
 *
 * In the vehicle's own frame, metres: +z the nose, +x the driver's side, and y 0 the cabin's
 * floor. A node for each part that moves, standing on what it turns about, and in it a mesh
 * for each material:
 *
 *   body, wheel-{front,rear}-{left,right}, door, hatch, steering
 *
 * `cabin` is what is seen from inside. Its walls, ceiling and cupboards over head height are
 * drawn from the inside alone, which is what lets the camera look in over them once the other
 * materials are hidden (setCamperCutaway in rvModel.ts).
 *
 * Where one can walk, and what is used where, are numbers in rvCabin.ts: move the furniture
 * here and they have to follow. rvModel.test.ts checks that nothing stands where one walks.
 *
 *   node scripts/build-rv.mjs --tools /tmp/gltf-tools /tmp/rv.glb
 *   node scripts/compress-models.mjs --tools /tmp/gltf-tools \
 *     /tmp/rv.glb src/assets/models/vehicles/rv.glb
 *
 * scripts/compress-models.mjs says how to get the tools.
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { png } from './lib/carGlb.mjs';
import { circle, flatShapes, minus } from './lib/flatShapes.mjs';
import { RV_SHEET, rvPoints, rvSheet } from './lib/rvSheet.mjs';

const argv = process.argv.slice(2);
const toolsAt = argv.indexOf('--tools');
const tools = toolsAt >= 0 ? argv.splice(toolsAt, 2)[1] : null;
const [output] = argv;
if (!tools || !output) {
  console.error('Usage: node scripts/build-rv.mjs --tools <dir> <output.glb>');
  process.exit(1);
}
const toolsRequire = createRequire(resolve(tools, 'package.json'));
const load = (name) => import(pathToFileURL(toolsRequire.resolve(name)).href);
const { Document, NodeIO, TextureInfo } = await load('@gltf-transform/core');
const { weld } = await load('@gltf-transform/functions');

// --- Measurements. rvCabin.ts and rvModel.ts hold the ones the game needs. ---------------
const TAIL = -4.7;
const NOSE = 4.7;
/** Where the flanks end and the nose's cut corners begin. */
const SHOULDER = 4.3;
const NOSE_HALF = 1.02;
const HALF = 1.3;
/** The lining, on the walls' inside. */
const IN = 1.24;
const SKIRT = -0.4;
const EAVE = 2.2;
const ROOF = 2.36;
const ROOF_HALF = 1.2;
const CEILING = 2.18;
const WHEEL = { x: 1.05, y: -0.36, radius: 0.46, halfWidth: 0.14, front: 3, rear: -3.1 };
const ARCH = 0.58;
const DOOR = { z0: 1.7, z1: 2.45, y0: 0, y1: 1.98 };
const HATCH = { x0: -1.1, x1: -0.4, z0: -2.65, z1: -1.95 };
const STEERING = { x: 0.72, y: 0.98, z: 3.72, tilt: 0.75, radius: 0.24 };
const WINDSCREEN = { y0: 0.86, y1: 1.84, rake: 0.3 };

const WINDOWS = {
  left: [[3, 4.1, 0.8, 1.7], [0.65, 1.95, 1, 1.7], [-4.2, -3.2, 1.05, 1.65]],
  right: [[3, 4.1, 0.8, 1.7], [-0.75, 0.25, 1.12, 1.66], [-4.2, -3.2, 1.05, 1.65]],
};

const PARTS = {
  body: { at: [0, 0, 0] },
  'wheel-front-left': { at: [WHEEL.x, WHEEL.y, WHEEL.front] },
  'wheel-front-right': { at: [-WHEEL.x, WHEEL.y, WHEEL.front] },
  'wheel-rear-left': { at: [WHEEL.x, WHEEL.y, WHEEL.rear] },
  'wheel-rear-right': { at: [-WHEEL.x, WHEEL.y, WHEEL.rear] },
  door: { at: [-HALF, 0, DOOR.z1] },
  hatch: { at: [HATCH.x0, ROOF, (HATCH.z0 + HATCH.z1) / 2] },
  steering: { at: [STEERING.x, STEERING.y, STEERING.z], tilt: STEERING.tilt },
};

const MATERIALS = {
  // The coachwork, the roof and everything on it.
  shell: { roughness: 0.62, sheet: true },
  cabin: { roughness: 0.9, sheet: true },
  // Not quite the cabin's roughness, or the compression would make the two one, and the wheels
  // would be lit with the cabin.
  wheel: { roughness: 0.96, sheet: true },
  // `tinted` keeps the dark glass as it is; it is one with the bus's.
  glass: { color: [0.012, 0.016, 0.015], opacity: 0.55, roughness: 0.17, bothSides: true, extras: { tinted: true } },
  head: { color: [0.75, 0.7, 0.58], roughness: 0.25 },
  tail: { color: [0.33, 0.01, 0.006], roughness: 0.3 },
  reverse: { color: [0.6, 0.62, 0.64], roughness: 0.3 },
};

/** part -> material -> polygons */
const shapes = new Map(Object.keys(PARTS).map((name) => [name, new Map()]));
let part = 'body';
const into = (material) => flatShapes((polygon) => {
  const surfaces = shapes.get(part);
  if (!surfaces.has(material)) surfaces.set(material, []);
  surfaces.get(material).push(polygon);
});
const shell = into('shell');
const cabin = into('cabin');
const wheel = into('wheel');
const glass = into('glass');
const lamps = { head: into('head'), tail: into('tail'), reverse: into('reverse') };

// --- Coachwork ---------------------------------------------------------------------------
/** What the outside is painted at a height: the bands run right round it. */
const BANDS = [[SKIRT, 0.32, 'creamLow'], [0.32, 0.5, 'brown'], [0.5, 0.62, 'orange'], [0.62, 0.66, 'cream'], [0.66, 0.72, 'gold'], [0.72, EAVE, 'cream']];
const bandAt = (y) => BANDS.find(([low, high]) => y >= low && y < high)?.[2] ?? 'cream';

/** A wall along z at `x`, in cells between its holes' edges: each hole is [z0, z1, y0, y1].
 * The arches are cut by thin upright strips. */
function flank({ face }, look, x, out, [z0, z1], [y0, y1], holes, arches) {
  const zs = new Set([z0, z1]);
  for (const [a, b] of holes) for (const z of [a, b]) if (z > z0 && z < z1) zs.add(z);
  const steps = 10;
  for (const axle of arches) for (let step = 0; step <= steps; step += 1) zs.add(axle - Math.cos((step / steps) * Math.PI) * ARCH);
  const footAt = (z, near) => {
    const axle = arches.find((at) => Math.abs(near - at) < ARCH);
    if (axle === undefined) return y0;
    return Math.max(y0, WHEEL.y + Math.sqrt(Math.max(0, ARCH ** 2 - (z - axle) ** 2)));
  };
  const along = [...zs].sort((a, b) => a - b);
  const levels = typeof look === 'function' ? BANDS.flat().filter((v) => typeof v === 'number') : [];
  for (let at = 0; at + 1 < along.length; at += 1) {
    const [from, to] = [along[at], along[at + 1]];
    const middle = (from + to) / 2;
    const cut = holes.filter(([a, b]) => middle > a && middle < b);
    const ys = [...new Set([y0, y1, ...levels, ...cut.flatMap(([, , a, b]) => [a, b])])].filter((y) => y >= y0 && y <= y1).sort((a, b) => a - b);
    for (let level = 0; level + 1 < ys.length; level += 1) {
      const [low, high] = [ys[level], ys[level + 1]];
      const height = (low + high) / 2;
      if (cut.some(([, , a, b]) => height > a && height < b)) continue;
      const [a, b] = [Math.max(low, footAt(from, middle)), Math.max(low, footAt(to, middle))];
      if (a >= high && b >= high) continue;
      face(typeof look === 'function' ? look(height) : look,
        [[x, Math.min(a, high), from], [x, Math.min(b, high), to], [x, high, to], [x, high, from]], [out, 0, 0]);
    }
  }
}
const doorHole = [DOOR.z0, DOOR.z1, DOOR.y0, DOOR.y1];
for (const [side, x] of [['left', 1], ['right', -1]]) {
  const holes = side === 'right' ? [...WINDOWS.right, doorHole] : WINDOWS.left;
  flank(shell, bandAt, x * HALF, x, [TAIL, SHOULDER], [SKIRT, EAVE], holes, [WHEEL.front, WHEEL.rear]);
  flank(cabin, 'wall', x * IN, -x, [TAIL + 0.06, SHOULDER], [0, CEILING], holes, []);
  for (const [z0, z1, y0, y1] of WINDOWS[side]) {
    glass.face('', [[x * (HALF - 0.02), y0, z0], [x * (HALF - 0.02), y0, z1], [x * (HALF - 0.02), y1, z1], [x * (HALF - 0.02), y1, z0]], [x, 0, 0]);
    // An aluminium frame outside, a wooden one and a curtain at each end inside.
    const [far, near] = [x * (HALF + 0.012), x * (HALF - 0.03)];
    const across = [Math.min(far, near), Math.max(far, near)];
    for (const [a, b] of [[y0 - 0.035, y0], [y1, y1 + 0.035]]) shell.box('chrome', across, [a, b], [z0 - 0.035, z1 + 0.035]);
    for (const [a, b] of [[z0 - 0.035, z0], [z1, z1 + 0.035]]) shell.box('chrome', across, [y0, y1], [a, b]);
    if (z0 >= 3) continue;
    const drape = x * (IN - 0.03);
    for (const [a, b] of [[z0 - 0.08, z0 + 0.15], [z1 - 0.15, z1 + 0.08]]) {
      cabin.face('curtain', [[drape, y0 - 0.1, a], [drape, y0 - 0.1, b], [drape, y1 + 0.08, b], [drape, y1 + 0.08, a]], [-x, 0, 0]);
    }
    const pelmet = x * (IN - 0.07);
    cabin.face('panelDark', [[pelmet, y1 + 0.04, z0 - 0.12], [pelmet, y1 + 0.04, z1 + 0.12], [pelmet, y1 + 0.14, z1 + 0.12], [pelmet, y1 + 0.14, z0 - 0.12]], [-x, 0, 0]);
  }
  // The walls' foot is panelled.
  const foot = x * (IN - 0.008);
  flank(cabin, 'panel', foot, -x, [TAIL + 0.06, SHOULDER], [0, 0.72], holes, []);
  // Black lips round the arches, and the wheels' boxes, seen from the road.
  for (const axle of [WHEEL.front, WHEEL.rear]) {
    const at = (step) => { const angle = -0.05 + (step / 10) * (Math.PI + 0.1); return [Math.cos(angle), Math.sin(angle)]; };
    for (let step = 0; step < 10; step += 1) {
      const point = ([c, s], radius) => [x * (HALF + 0.012), WHEEL.y + s * radius, axle + c * radius];
      shell.face('trim', [point(at(step), ARCH - 0.02), point(at(step + 1), ARCH - 0.02), point(at(step + 1), ARCH + 0.05), point(at(step), ARCH + 0.05)], [x, 0, 0]);
    }
    const [inner, outer] = [x * 0.78, x * (HALF - 0.005)];
    const [back, front] = [axle - ARCH, axle + ARCH];
    shell.face('under', [[inner, SKIRT, back], [inner, SKIRT, front], [inner, 0.24, front], [inner, 0.24, back]], [x, 0, 0]);
    shell.face('under', [[inner, 0.24, back], [inner, 0.24, front], [outer, 0.24, front], [outer, 0.24, back]], [0, -1, 0]);
    shell.face('under', [[inner, SKIRT, back], [outer, SKIRT, back], [outer, 0.24, back], [inner, 0.24, back]], [0, 0, 1]);
    shell.face('under', [[inner, SKIRT, front], [outer, SKIRT, front], [outer, 0.24, front], [inner, 0.24, front]], [0, 0, -1]);
    cabin.box('panelDark', [Math.min(inner, x * IN), Math.max(inner, x * IN)], [0, 0.25], [back, front], { '-y': null, [x > 0 ? '+x' : '-x']: null });
  }
  // The lockers under the floor.
  for (const [z0, z1] of [[-2.2, -1.1], [-0.95, 0.15], [0.3, 1.4]]) {
    const skin = x * (HALF + 0.006);
    shell.box('creamLow', [Math.min(skin, x * HALF), Math.max(skin, x * HALF)], [-0.32, 0.1], [z0, z1]);
    shell.box('trim', [Math.min(x * HALF, x * (HALF + 0.02)), Math.max(x * HALF, x * (HALF + 0.02))], [0.02, 0.05], [(z0 + z1) / 2 - 0.07, (z0 + z1) / 2 + 0.07]);
  }
  // The eaves, from the walls in to the roof.
  shell.face('cream', [[x * HALF, EAVE, TAIL], [x * HALF, EAVE, SHOULDER], [x * ROOF_HALF, ROOF, SHOULDER - 0.05], [x * ROOF_HALF, ROOF, TAIL + 0.1]], [x, 1, 0]);
}

/** The nose: three panes wide, its corners cut, the windscreen leaning back under the brow. */
{
  const plan = (inset) => [[HALF, SHOULDER], [NOSE_HALF, NOSE - inset], [-NOSE_HALF, NOSE - inset], [-HALF, SHOULDER]];
  const lean = (y) => WINDSCREEN.rake * Math.max(0, Math.min(1, (y - WINDSCREEN.y0) / (WINDSCREEN.y1 - WINDSCREEN.y0)));
  const levels = [...new Set([...BANDS.map(([low]) => low), WINDSCREEN.y0])].filter((y) => y <= WINDSCREEN.y0).sort((a, b) => a - b);
  for (let level = 0; level + 1 < levels.length; level += 1) {
    const [low, high] = [levels[level], levels[level + 1]];
    plan(0).slice(1).forEach(([x1, z1], at) => {
      const [x0, z0] = plan(0)[at];
      shell.face(bandAt((low + high) / 2), [[x0, low, z0], [x1, low, z1], [x1, high, z1], [x0, high, z0]], [(x0 + x1) / 2, 0, 1]);
    });
  }
  const [bottom, top] = [plan(0), plan(lean(WINDSCREEN.y1))];
  for (let at = 0; at < 3; at += 1) {
    const next = at + 1;
    glass.face('', [
      [bottom[at][0], WINDSCREEN.y0, bottom[at][1]], [bottom[next][0], WINDSCREEN.y0, bottom[next][1]],
      [top[next][0], WINDSCREEN.y1, top[next][1]], [top[at][0], WINDSCREEN.y1, top[at][1]],
    ], [(bottom[at][0] + bottom[next][0]) / 2, 0, 1]);
  }
  for (const at of [1, 2]) shell.bar('trim', [bottom[at][0], WINDSCREEN.y0, bottom[at][1]], [top[at][0], WINDSCREEN.y1, top[at][1]], 0.07, 0.05);
  shell.bar('trim', [0, WINDSCREEN.y0, NOSE], [0, WINDSCREEN.y1, NOSE - WINDSCREEN.rake], 0.05, 0.04);
  // The brow, standing out over it, with its marker lamps.
  const brow = (inset, y) => [[HALF, y, SHOULDER - 0.05], [NOSE_HALF, y, NOSE - inset], [-NOSE_HALF, y, NOSE - inset], [-HALF, y, SHOULDER - 0.05]];
  shell.solid('cream', brow(0.12, WINDSCREEN.y1), brow(0.02, EAVE));
  shell.solid('cream', brow(0.02, EAVE), brow(0.32, ROOF).map(([x, y, z]) => [x * (ROOF_HALF / HALF), y, z]), 'roof');
  shell.box('brown', [-0.95, 0.95], [1.98, 2.1], [NOSE - 0.1, NOSE - 0.035]);
  // The lining under it, over the windscreen, and the side of the dash.
  cabin.face('panel', [[IN, WINDSCREEN.y1, SHOULDER], [-IN, WINDSCREEN.y1, SHOULDER], [-IN, CEILING, SHOULDER], [IN, CEILING, SHOULDER]], [0, 0, -1]);

  shell.box('grille', [-0.62, 0.62], [-0.02, 0.26], [NOSE - 0.02, NOSE + 0.025], { '-z': null });
  shell.box('chrome', [-1.28, 1.28], [-0.36, -0.14], [NOSE - 0.12, NOSE + 0.13]);
  shell.box('trim', [-1.2, 1.2], [-0.28, -0.22], [NOSE + 0.13, NOSE + 0.14]);
  shell.box('plate', [-0.26, 0.26], [-0.33, -0.17], [NOSE + 0.13, NOSE + 0.15]);
  for (const side of [1, -1]) {
    const spread = (a, b) => [Math.min(side * a, side * b), Math.max(side * a, side * b)];
    shell.box('chrome', spread(0.66, 1), [-0.01, 0.25], [NOSE - 0.02, NOSE + 0.02]);
    lamps.head.box('', spread(0.7, 0.96), [0.03, 0.21], [NOSE + 0.01, NOSE + 0.035]);
    // Mirrors on arms, clear of the walls.
    shell.bar('trim', [side * HALF, 1.35, 4.2], [side * 1.55, 1.42, 4.42], 0.03);
    shell.box('trim', spread(1.47, 1.67), [1.1, 1.5], [4.38, 4.46]);
    shell.bar('trim', [side * 0.5, 0.9, NOSE], [side * 0.1, 1.3, NOSE - 0.12], 0.02);
  }
}

// The tail: a window, the lamps, a ladder and a spare wheel.
{
  const window = [-0.95, 0.35, 1.05, 1.6];
  const wall = (kit, look, z, out, half, [y0, y1]) => {
    const ys = [...new Set([y0, y1, window[2], window[3], ...(typeof look === 'function' ? BANDS.map(([low]) => low) : [])])]
      .filter((y) => y >= y0 && y <= y1).sort((a, b) => a - b);
    for (let level = 0; level + 1 < ys.length; level += 1) {
      const [low, high] = [ys[level], ys[level + 1]];
      const middle = (low + high) / 2;
      const spans = middle > window[2] && middle < window[3] ? [[-half, window[0]], [window[1], half]] : [[-half, half]];
      for (const [a, b] of spans) kit.face(typeof look === 'function' ? look(middle) : look, [[a, low, z], [b, low, z], [b, high, z], [a, high, z]], [0, 0, out]);
    }
  };
  wall(shell, bandAt, TAIL, -1, HALF, [SKIRT, EAVE]);
  wall(cabin, 'wall', TAIL + 0.06, 1, IN, [0, CEILING]);
  glass.face('', [[window[0], window[2], TAIL + 0.02], [window[1], window[2], TAIL + 0.02], [window[1], window[3], TAIL + 0.02], [window[0], window[3], TAIL + 0.02]], [0, 0, -1]);
  for (const [a, b] of [[window[2] - 0.035, window[2]], [window[3], window[3] + 0.035]]) shell.box('chrome', [window[0] - 0.035, window[1] + 0.035], [a, b], [TAIL - 0.012, TAIL + 0.03]);
  for (const [a, b] of [[window[0] - 0.035, window[0]], [window[1], window[1] + 0.035]]) shell.box('chrome', [a, b], [window[2], window[3]], [TAIL - 0.012, TAIL + 0.03]);
  shell.face('cream', [[-HALF, EAVE, TAIL], [HALF, EAVE, TAIL], [ROOF_HALF, ROOF, TAIL + 0.1], [-ROOF_HALF, ROOF, TAIL + 0.1]], [0, 1, -1]);
  shell.box('chrome', [-1.28, 1.28], [-0.36, -0.14], [TAIL - 0.14, TAIL + 0.1]);
  shell.box('plate', [-0.26, 0.26], [-0.33, -0.17], [TAIL - 0.155, TAIL - 0.14]);
  for (const side of [1, -1]) {
    const spread = (a, b) => [Math.min(side * a, side * b), Math.max(side * a, side * b)];
    shell.box('trim', spread(1.02, 1.24), [-0.06, 0.3], [TAIL - 0.02, TAIL + 0.02]);
    lamps.tail.box('', spread(1.05, 1.21), [0.07, 0.27], [TAIL - 0.035, TAIL - 0.01]);
    lamps.reverse.box('', spread(1.05, 1.21), [-0.03, 0.05], [TAIL - 0.035, TAIL - 0.01]);
  }
  for (const x of [0.62, 0.98]) {
    shell.bar('chrome', [x, 0.45, TAIL - 0.09], [x, 2.62, TAIL - 0.09], 0.03);
    shell.bar('chrome', [x, 2.62, TAIL - 0.09], [x, 2.62, TAIL + 0.3], 0.03);
    shell.bar('chrome', [x, 2.62, TAIL + 0.3], [x, ROOF, TAIL + 0.3], 0.03);
    for (const y of [0.55, 1.9]) shell.bar('chrome', [x, y, TAIL], [x, y, TAIL - 0.09], 0.025);
  }
  for (let y = 0.6; y < 2.5; y += 0.29) shell.bar('chrome', [0.62, y, TAIL - 0.09], [0.98, y, TAIL - 0.09], 0.025);
  const spare = (radius, z) => circle(14, radius).map(([a, b]) => [-0.3 + a, 0.42 + b, z]);
  shell.solid('rubber', spare(0.4, TAIL), spare(0.4, TAIL - 0.2));
  shell.solid('tarp', spare(0.36, TAIL - 0.2), spare(0.3, TAIL - 0.23));
}

// Underneath, the roof with its hatch cut out, and the hatch's four short sides.
shell.face('under', [[-HALF, SKIRT + 0.04, TAIL], [HALF, SKIRT + 0.04, TAIL], [HALF, SKIRT + 0.04, SHOULDER], [-HALF, SKIRT + 0.04, SHOULDER]], [0, -1, 0]);
function lid(kit, look, y, up, half, [z0, z1]) {
  const quad = (xa, xb, za, zb) => kit.face(look, [[xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb]], [0, up, 0]);
  quad(-half, half, z0, HATCH.z0);
  quad(-half, HATCH.x0, HATCH.z0, HATCH.z1);
  quad(HATCH.x1, half, HATCH.z0, HATCH.z1);
  quad(-half, half, HATCH.z1, z1);
}
lid(shell, 'roof', ROOF, 1, ROOF_HALF, [TAIL + 0.1, SHOULDER - 0.05]);
lid(cabin, 'ceiling', CEILING, -1, IN, [TAIL + 0.06, SHOULDER]);
shell.face('panel', [[HATCH.x0, CEILING, HATCH.z0], [HATCH.x0, CEILING, HATCH.z1], [HATCH.x0, ROOF + 0.03, HATCH.z1], [HATCH.x0, ROOF + 0.03, HATCH.z0]], [1, 0, 0]);
shell.face('panel', [[HATCH.x1, CEILING, HATCH.z0], [HATCH.x1, CEILING, HATCH.z1], [HATCH.x1, ROOF + 0.03, HATCH.z1], [HATCH.x1, ROOF + 0.03, HATCH.z0]], [-1, 0, 0]);
shell.face('panel', [[HATCH.x0, CEILING, HATCH.z0], [HATCH.x1, CEILING, HATCH.z0], [HATCH.x1, ROOF + 0.03, HATCH.z0], [HATCH.x0, ROOF + 0.03, HATCH.z0]], [0, 0, 1]);
shell.face('panel', [[HATCH.x0, CEILING, HATCH.z1], [HATCH.x1, CEILING, HATCH.z1], [HATCH.x1, ROOF + 0.03, HATCH.z1], [HATCH.x0, ROOF + 0.03, HATCH.z1]], [0, 0, -1]);
for (const [x0, x1, z0, z1] of [
  [HATCH.x0 - 0.05, HATCH.x0, HATCH.z0 - 0.05, HATCH.z1 + 0.05], [HATCH.x1, HATCH.x1 + 0.05, HATCH.z0 - 0.05, HATCH.z1 + 0.05],
  [HATCH.x0, HATCH.x1, HATCH.z0 - 0.05, HATCH.z0], [HATCH.x0, HATCH.x1, HATCH.z1, HATCH.z1 + 0.05],
]) shell.box('chrome', [x0, x1], [ROOF, ROOF + 0.035], [z0, z1]);

// On the roof: boards to walk on, a rail round it, two chairs and a cool box at the back, the
// sun's panels on the right, and the air conditioning in front.
shell.box('deck', [-0.3, 1.08], [ROOF, ROOF + 0.02], [-4.4, 2.35]);
shell.box('deck', [-1.08, -0.3], [ROOF, ROOF + 0.02], [-4.4, -2.75]);
shell.box('deck', [-1.08, -0.3], [ROOF, ROOF + 0.02], [-1.85, -1]);
for (const [z0, z1] of [[-0.85, 0.35], [0.45, 1.65]]) shell.box('trim', [-1.08, -0.4], [ROOF + 0.05, ROOF + 0.08], [z0, z1], { '+y': 'solar' });
shell.solid('cream', [[-0.55, ROOF, 2.7], [0.55, ROOF, 2.7], [0.55, ROOF, 3.7], [-0.55, ROOF, 3.7]],
  [[-0.45, ROOF + 0.24, 2.8], [0.45, ROOF + 0.24, 2.8], [0.45, ROOF + 0.24, 3.45], [-0.45, ROOF + 0.24, 3.45]]);
shell.box('grille', [-0.4, 0.4], [ROOF + 0.05, ROOF + 0.19], [2.68, 2.76]);
for (const x of [1.16, -1.16]) {
  for (const y of [ROOF + 0.2, ROOF + 0.38]) shell.bar('chrome', [x, y, -4.5], [x, y, 2.45], 0.025);
  for (const z of [-4.5, -3.1, -1.7, -0.3, 1.1, 2.45]) shell.bar('chrome', [x, ROOF, z], [x, ROOF + 0.38, z], 0.025);
}
for (const y of [ROOF + 0.2, ROOF + 0.38]) {
  shell.bar('chrome', [-1.16, y, -4.5], [0.6, y, -4.5], 0.025);
  shell.bar('chrome', [-1.16, y, 2.45], [1.16, y, 2.45], 0.025);
}
for (const x of [0.6, -0.55]) {
  const seat = ROOF + 0.4;
  shell.box('canvas', [x - 0.24, x + 0.24], [seat - 0.02, seat], [-4.15, -3.72]);
  shell.solid('canvas', [[x - 0.24, seat, -4.17], [x + 0.24, seat, -4.17], [x + 0.24, seat, -4.15], [x - 0.24, seat, -4.15]],
    [[x - 0.24, seat + 0.46, -4.34], [x + 0.24, seat + 0.46, -4.34], [x + 0.24, seat + 0.46, -4.32], [x - 0.24, seat + 0.46, -4.32]]);
  for (const side of [-0.25, 0.25]) {
    shell.bar('chrome', [x + side, ROOF, -4.2], [x + side, seat, -3.72], 0.022);
    shell.bar('chrome', [x + side, ROOF, -3.72], [x + side, seat + 0.05, -4.2], 0.022);
  }
}
shell.box('red', [-0.13, 0.17], [ROOF + 0.02, ROOF + 0.3], [-4.2, -3.85]);
shell.box('linen', [-0.14, 0.18], [ROOF + 0.3, ROOF + 0.36], [-4.21, -3.84]);
shell.bar('trim', [1.1, ROOF, 2.9], [1.1, ROOF + 1.1, 2.75], 0.012);
// The rolled awning over the door side, its arms, the step, and the gas flap.
{
  const roll = (z) => circle(8, 0.075).map(([a, b]) => [-1.37 + a, 2.12 + b, z]);
  shell.solid('canvas', roll(-1.6), roll(2.75));
  for (const z of [-1.62, 2.77]) shell.bar('chrome', [-1.35, 2.12, z], [-1.33, 0.8, z], 0.03);
  shell.box('chrome', [-1.62, -1.24], [-0.36, -0.32], [DOOR.z0 + 0.06, DOOR.z1 - 0.06]);
  shell.box('trim', [-HALF - 0.004, -IN], [-0.03, 0.004], [DOOR.z0, DOOR.z1]);
  for (const z of [DOOR.z0 - 0.03, DOOR.z1]) shell.box('chrome', [-HALF - 0.012, -IN], [0, DOOR.y1], [z, z + 0.03]);
  shell.box('chrome', [-HALF - 0.012, -IN], [DOOR.y1, DOOR.y1 + 0.03], [DOOR.z0 - 0.03, DOOR.z1 + 0.03]);
  shell.box('creamLow', [HALF, HALF + 0.012], [0.15, 0.31], [-1.9, -1.7]);
}

// --- The door, the hatch and the wheels ---------------------------------------------------
part = 'door';
{
  const [x, z0, z1] = [-HALF, DOOR.z0 + 0.005, DOOR.z1 - 0.005];
  const pane = [z0 + 0.14, z1 - 0.14, 1.05, 1.75];
  flank(shell, bandAt, x, -1, [z0, z1], [DOOR.y0, DOOR.y1], [pane], []);
  flank(cabin, 'wall', x + 0.04, 1, [z0, z1], [DOOR.y0, DOOR.y1], [pane], []);
  for (const [a, b] of [[z0, z0], [z1, z1]]) shell.face('chrome', [[x, 0, a], [x + 0.04, 0, a], [x + 0.04, DOOR.y1, b], [x, DOOR.y1, b]], [0, 0, a === z0 ? -1 : 1]);
  glass.face('', [[x + 0.02, pane[2], pane[0]], [x + 0.02, pane[2], pane[1]], [x + 0.02, pane[3], pane[1]], [x + 0.02, pane[3], pane[0]]], [-1, 0, 0]);
  shell.box('chrome', [x - 0.035, x], [0.86, 0.9], [z0 + 0.05, z0 + 0.19]);
  cabin.box('chrome', [x + 0.04, x + 0.07], [0.86, 0.9], [z0 + 0.05, z0 + 0.19]);
  cabin.box('drawers', [x + 0.04, x + 0.09], [0.12, 0.6], [z0 + 0.12, z1 - 0.12], { '+x': 'books' });
}
part = 'hatch';
shell.box('chrome', [HATCH.x0 - 0.03, HATCH.x1 + 0.03], [ROOF + 0.036, ROOF + 0.075], [HATCH.z0 - 0.03, HATCH.z1 + 0.03], { '+y': 'cream', '-y': 'ceiling' });
for (const [name, { at }] of Object.entries(PARTS).filter(([key]) => key.startsWith('wheel-'))) {
  part = name;
  const side = Math.sign(at[0]);
  const disc = (count, radius, x) => circle(count, radius).map(([z, y]) => [at[0] + side * x, at[1] + y, at[2] + z]);
  wheel.solid('rubber', disc(16, WHEEL.radius, -WHEEL.halfWidth), disc(16, WHEEL.radius, WHEEL.halfWidth));
  wheel.solid('chrome', disc(12, 0.27, 0.1), disc(12, 0.25, WHEEL.halfWidth + 0.012));
  wheel.solid('chrome', disc(8, 0.1, 0.1), disc(8, 0.07, WHEEL.halfWidth + 0.05));
  for (let hole = 0; hole < 5; hole += 1) {
    wheel.face('black', [[-0.22, 0.14], [0.22, 0.14], [0.22, 0.2], [-0.22, 0.2]].map(([turn, radius]) => {
      const angle = (hole / 5) * Math.PI * 2 + turn;
      return [at[0] + side * (WHEEL.halfWidth + 0.015), at[1] + Math.sin(angle) * radius, at[2] + Math.cos(angle) * radius];
    }), [side, 0, 0]);
  }
}

// Laid out flat about its own axis, and then leant.
part = 'steering';
{
  const { tilt } = STEERING;
  const at = ([x, y, z]) => [x, y * Math.cos(tilt) - z * Math.sin(tilt), y * Math.sin(tilt) + z * Math.cos(tilt)].map((value, axis) => value + PARTS.steering.at[axis]);
  const [outer, inner] = [circle(12, STEERING.radius), circle(12, STEERING.radius - 0.035)];
  outer.forEach((from, index) => {
    const next = (index + 1) % 12;
    const ring = (z) => [from, outer[next], inner[next], inner[index]].map(([x, y]) => at([x, y, z]));
    cabin.solid('black', ring(-0.015), ring(0.015));
  });
  const spoke = (z) => [[-0.22, -0.03], [0.22, -0.03], [0.22, 0.03], [-0.22, 0.03]].map(([x, y]) => at([x, y, z]));
  cabin.solid('chrome', spoke(-0.012), spoke(0.012));
}

// --- The cabin ----------------------------------------------------------------------------
part = 'body';
const { box, face, bar, drum, solid } = cabin;
const lies = (look, y, [x0, x1], [z0, z1]) => face(look, [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [0, 1, 0]);
lies('floor', 0, [-IN, IN], [TAIL + 0.06, SHOULDER]);
lies('tiles', 0.004, [-0.66, 0.02], [-1.9, 0.82]);
lies('rug', 0.008, [-0.6, 0.42], [0.95, 2.4]);

// The cab: two armchairs, the dashboard right across, the wheel's column.
for (const x of [0.72, -0.72]) {
  drum('black', [x, 0, 3.12], 0.16, 0.3);
  box('vinyl', [x - 0.27, x + 0.27], [0.3, 0.5], [2.92, 3.42], { '+y': 'plaid' });
  solid('plaid', [[x - 0.26, 0.46, 2.8], [x + 0.26, 0.46, 2.8], [x + 0.26, 0.46, 2.95], [x - 0.26, 0.46, 2.95]],
    [[x - 0.23, 1.16, 2.7], [x + 0.23, 1.16, 2.7], [x + 0.23, 1.16, 2.8], [x - 0.23, 1.16, 2.8]]);
  box('vinyl', [x - 0.13, x + 0.13], [1.18, 1.38], [2.69, 2.79]);
  for (const side of [-0.3, 0.3]) box('vinyl', [x + side - 0.035, x + side + 0.035], [0.66, 0.72], [2.92, 3.25]);
}
solid('vinyl', [[-IN, 0.3, 4.12], [IN, 0.3, 4.12], [IN, 0.3, SHOULDER], [-IN, 0.3, SHOULDER]],
  [[-IN, 0.84, 4.02], [IN, 0.84, 4.02], [IN, 0.84, SHOULDER], [-IN, 0.84, SHOULDER]]);
solid('vinyl', [[-IN, 0.6, SHOULDER], [IN, 0.6, SHOULDER], [0.99, 0.6, NOSE - 0.04], [-0.99, 0.6, NOSE - 0.04]],
  [[-IN, 0.84, SHOULDER], [IN, 0.84, SHOULDER], [0.99, 0.84, NOSE - 0.04], [-0.99, 0.84, NOSE - 0.04]]);
face('dash', [[1.1, 0.5, 4.06], [0.34, 0.5, 4.06], [0.34, 0.8, 4.015], [1.1, 0.8, 4.015]], [0, 0, -1]);
face('panelDark', [[-IN, 0, 4.12], [IN, 0, 4.12], [IN, 0.3, 4.12], [-IN, 0.3, 4.12]], [0, 0, -1]);
bar('black', [STEERING.x, 0.7, 4.06], [STEERING.x, STEERING.y - 0.02, STEERING.z + 0.02], 0.06);
face('map', [[-1, 0.846, 4.15], [-0.45, 0.846, 4.1], [-0.4, 0.846, 4.45], [-0.95, 0.846, 4.5]], [0, 1, 0]);

// Left, behind the driver: the sofa, a shelf of books over the window's end.
{
  const [z0, z1] = [0.4, 2.2];
  box('panelDark', [0.56, IN], [0, 0.24], [z0, z1]);
  for (const [a, b] of [[z0 + 0.12, 1.3], [1.3, z1 - 0.12]]) box('plaid', [0.5, 1.06], [0.24, 0.46], [a + 0.008, b - 0.008]);
  for (const [a, b] of [[z0 + 0.12, 1.3], [1.3, z1 - 0.12]]) {
    solid('plaid', [[1, 0.44, a], [IN, 0.44, a], [IN, 0.44, b], [1, 0.44, b]], [[1.1, 0.9, a], [IN, 0.9, a], [IN, 0.9, b], [1.1, 0.9, b]]);
  }
  for (const [a, b] of [[z0, z0 + 0.12], [z1 - 0.12, z1]]) box('vinyl', [0.54, IN], [0, 0.62], [a, b]);
  solid('gold', [[0.9, 0.46, 1.78], [1.06, 0.48, 1.78], [1.06, 0.48, 2.06], [0.9, 0.46, 2.06]], [[1, 0.76, 1.78], [1.1, 0.76, 1.78], [1.1, 0.76, 2.06], [1, 0.76, 2.06]]);
}

/** Cupboards over head height: their front, foot and ends, drawn from in the cabin alone. */
function overhead(side, [z0, z1], doors, look = 'cupboard') {
  const [near, far] = [side * 0.9, side * IN];
  for (let at = 0; at < doors; at += 1) {
    const [a, b] = [z0 + (z1 - z0) * at / doors, z0 + (z1 - z0) * (at + 1) / doors];
    face(look, [[near, 1.78, a], [near, 1.78, b], [near, CEILING, b], [near, CEILING, a]], [-side, 0, 0]);
  }
  face('panelDark', [[near, 1.78, z0], [near, 1.78, z1], [far, 1.78, z1], [far, 1.78, z0]], [0, -1, 0]);
}
overhead(1, [-2.75, 2.2], 5);
overhead(-1, [-1.3, 1.6], 3);

// Left, behind the sofa: the workbench, its tools on the wall, and what is being made.
{
  const [z0, z1] = [-1.4, 0.3];
  box('panelDark', [0.64, 1.2], [0.78, 0.86], [z0, z1], { '+y': 'deck' });
  box('drawers', [0.72, IN], [0.02, 0.78], [z0 + 0.04, z0 + 0.6]);
  for (const z of [z1 - 0.06, z1 - 0.62]) box('panelDark', [0.68, 0.75], [0, 0.78], [z - 0.035, z + 0.035]);
  box('crate', [0.76, 1.18], [0.02, 0.36], [-0.7, -0.1]);
  face('pegboard', [[IN - 0.02, 0.92, z0 + 0.05], [IN - 0.02, 0.92, z1 - 0.05], [IN - 0.02, 1.72, z1 - 0.05], [IN - 0.02, 1.72, z0 + 0.05]], [-1, 0, 0]);
  // A vise at the front corner, a toolbox, a lamp, and a gun barrel's worth of pipe.
  box('steel', [0.68, 0.82], [0.86, 0.95], [-1.3, -1.16]);
  box('steel', [0.64, 0.7], [0.93, 1.03], [-1.33, -1.13]);
  box('steel', [0.78, 0.84], [0.93, 1.03], [-1.33, -1.13]);
  bar('chrome', [0.58, 0.96, -1.23], [0.9, 0.96, -1.23], 0.03);
  bar('chrome', [0.59, 0.88, -1.23], [0.59, 1.04, -1.23], 0.018);
  box('red', [0.9, 1.14], [0.86, 1.02], [-0.3, 0.12]);
  box('trim', [0.99, 1.05], [1.02, 1.07], [-0.2, 0.02]);
  bar('steel', [0.75, 0.88, -0.62], [1.04, 0.88, -0.9], 0.035);
  box('linen', [0.76, 0.98], [0.86, 0.868], [-0.45, -0.7]);
  drum('black', [1.12, 0.86, -0.85], 0.06, 0.02);
  bar('black', [1.12, 0.87, -0.85], [1.14, 1.2, -0.95], 0.018);
  drum('gold', [1.07, 1.12, -0.93], 0.09, 0.09, { topRadius: 0.035 });
}

// Left again: the store, a steel locker to the ceiling's cupboards, with crates by it.
box('locker', [0.66, IN], [0, 1.76], [-2.55, -1.5], { '-y': null, '+y': 'steel', '-z': 'tarp', '+z': 'tarp' });

// Right, beside the door: a low cabinet the television stands on, records under it.
box('panelDark', [-IN, -0.74], [0, 0.6], [0.86, 1.62], { '+x': 'books', '+y': 'panel' });
box('panel', [-IN, -0.7], [0.6, 0.64], [0.84, 1.64]);
face('map', [[-IN + 0.012, 1.2, 0.9], [-IN + 0.012, 1.2, 1.55], [-IN + 0.012, 1.7, 1.55], [-IN + 0.012, 1.7, 0.9]], [1, 0, 0]);

// The galley: stove, sink, board, and the fridge at its end.
{
  const top = 0.88;
  box('cupboard', [-IN, -0.68], [0.08, top - 0.04], [-0.02, 0.8]);
  box('drawers', [-IN, -0.68], [0.08, top - 0.04], [-1.28, -0.66]);
  box('steel', [-IN, -0.67], [0.08, top - 0.04], [-0.66, -0.02], { '+x': 'oven' });
  box('black', [-IN, -0.74], [0, 0.08], [-1.28, 0.8]);
  box('counter', [-IN, -0.64], [top - 0.04, top], [-1.3, 0.82]);
  lies('stove', top + 0.004, [-1.18, -0.7], [-0.63, -0.05]);
  // The pot is on and the kettle beside it.
  drum('steel', [-0.82, top + 0.01, -0.49], 0.11, 0.15, { top: 'brown' });
  bar('black', [-0.72, top + 0.12, -0.49], [-0.55, top + 0.13, -0.49], 0.025);
  drum('red', [-1.05, top + 0.01, -0.19], 0.09, 0.13, { topRadius: 0.05, top: 'black' });
  bar('black', [-1.05, top + 0.17, -0.27], [-1.05, top + 0.17, -0.11], 0.02);
  // The sink, sunk no deeper than its rim, and its tap.
  box('chrome', [-1.12, -0.74], [top, top + 0.012], [0.12, 0.6], { '+y': 'steel' });
  lies('black', top + 0.014, [-1.07, -0.79], [0.17, 0.55]);
  bar('chrome', [-1.17, top, 0.36], [-1.17, top + 0.2, 0.36], 0.03);
  bar('chrome', [-1.17, top + 0.2, 0.36], [-1, top + 0.18, 0.36], 0.025);
  box('deck', [-1.05, -0.72], [top, top + 0.025], [-1.2, -0.8]);
  box('red', [-0.95, -0.82], [top + 0.025, top + 0.07], [-1.1, -0.95]);
  bar('steel', [-0.98, top + 0.032, -0.9], [-0.76, top + 0.032, -0.87], 0.03, 0.01);
  face('jars', [[-IN + 0.03, 1.7, -1.28], [-IN + 0.03, 1.7, -0.86], [-IN + 0.03, 1.36, -0.86], [-IN + 0.03, 1.36, -1.28]], [1, 0, 0]);
  face('tiles', [[-IN + 0.012, top, -1.3], [-IN + 0.012, top, 0.82], [-IN + 0.012, 1.08, 0.82], [-IN + 0.012, 1.08, -1.3]], [1, 0, 0]);
  box('gold', [-IN, -0.62], [0.04, 1.74], [-1.9, -1.32], { '+x': 'fridge', '+y': 'crate', '-y': null, '-z': 'panel', '+z': 'panel' });
}

// The ladder to the hatch, up the panel behind the fridge.
for (const x of [-0.95, -0.55]) bar('chrome', [x, 0.02, -2], [x, ROOF + 0.02, -2], 0.035);
for (let y = 0.28; y < 2.3; y += 0.29) bar('chrome', [-0.95, y, -2], [-0.55, y, -2], 0.03);

// The bedroom, all the width of the tail: the bed across it, a shelf at its head.
box('panelDark', [-IN, IN], [0, 0.42], [TAIL + 0.06, -2.88], { '+z': 'drawers' });
box('linen', [-IN + 0.02, IN - 0.02], [0.42, 0.62], [TAIL + 0.08, -2.92]);
box('quilt', [-0.62, IN - 0.02], [0.6, 0.66], [TAIL + 0.1, -2.89]);
for (const [z0, z1] of [[-4.5, -3.84], [-3.72, -3.06]]) {
  solid('linen', [[-1.18, 0.62, z0], [-0.72, 0.62, z0], [-0.72, 0.62, z1], [-1.18, 0.62, z1]],
    [[-1.16, 0.76, z0 + 0.05], [-0.8, 0.72, z0 + 0.05], [-0.8, 0.72, z1 - 0.05], [-1.16, 0.76, z1 - 0.05]]);
}
face('books', [[IN - 0.02, 1.7, -3.1], [IN - 0.02, 1.7, -2.6], [IN - 0.02, 1.4, -2.6], [IN - 0.02, 1.4, -3.1]], [-1, 0, 0]);
drum('orange', [1.08, 0.66, -4.45], 0.08, 0.13, { topRadius: 0.1, top: 'brown' });
for (let leaf = 0; leaf < 7; leaf += 1) {
  const angle = leaf * 0.9;
  const [dx, dz] = [Math.cos(angle) * 0.13, Math.sin(angle) * 0.13];
  bar('leaf', [1.08, 0.78, -4.45], [1.08 + dx * 0.9, 1 + (leaf % 3) * 0.05, -4.45 + dz], 0.05, 0.012);
}
// The ceiling's lamps.
for (const [z0, z1] of [[-3.9, -3.5], [-1.2, -0.7], [0.9, 1.4]]) {
  face('lamp', [[-0.14, CEILING - 0.02, z0], [0.14, CEILING - 0.02, z0], [0.14, CEILING - 0.02, z1], [-0.14, CEILING - 0.02, z1]], [0, -1, 0]);
}

// --- Writing ------------------------------------------------------------------------------
const document = new Document();
const buffer = document.createBuffer();
const sheet = document.createTexture('rv').setMimeType('image/png').setImage(png(RV_SHEET, RV_SHEET, 3, rvSheet()));
const materials = new Map(Object.entries(MATERIALS).map(([name, { color = [1, 1, 1], opacity = 1, roughness, sheet: drawn, bothSides = false, extras = {} }]) => {
  const material = document.createMaterial(name)
    .setBaseColorFactor([...color, opacity]).setRoughnessFactor(roughness).setMetallicFactor(0)
    .setAlphaMode(opacity < 1 ? 'BLEND' : 'OPAQUE').setDoubleSided(bothSides).setExtras(extras);
  if (drawn) {
    material.setBaseColorTexture(sheet);
    // Unblended up close, as the cars' sheets are.
    material.getBaseColorTextureInfo().setMagFilter(TextureInfo.MagFilter.NEAREST).setMinFilter(TextureInfo.MinFilter.LINEAR_MIPMAP_LINEAR)
      .setWrapS(TextureInfo.WrapMode.CLAMP_TO_EDGE).setWrapT(TextureInfo.WrapMode.CLAMP_TO_EDGE);
  }
  return [name, material];
}));
const scene = document.createScene('rv');
let triangles = 0;
let meshes = 0;
for (const [name, { at, tilt = 0 }] of Object.entries(PARTS)) {
  const node = document.createNode(name).setTranslation(at).setRotation([Math.sin(tilt / 2), 0, 0, Math.cos(tilt / 2)]);
  scene.addChild(node);
  const untilt = ([x, y, z]) => [x, y * Math.cos(tilt) + z * Math.sin(tilt), z * Math.cos(tilt) - y * Math.sin(tilt)];
  for (const [material, polygons] of shapes.get(name)) {
    const [position, normals, uv] = [[], [], []];
    for (const { look, corners, normal } of polygons) {
      const points = look === '' ? null : rvPoints(look, corners, normal);
      for (let index = 1; index + 1 < corners.length; index += 1) {
        for (const corner of [0, index, index + 1]) {
          position.push(...untilt(minus(corners[corner], at)));
          normals.push(...untilt(normal));
          if (points) uv.push(...points[corner]);
        }
        triangles += 1;
      }
    }
    const accessor = (values, type = 'VEC3') => document.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
    const primitive = document.createPrimitive().setMaterial(materials.get(material))
      .setAttribute('POSITION', accessor(position)).setAttribute('NORMAL', accessor(normals));
    if (uv.length) primitive.setAttribute('TEXCOORD_0', accessor(uv, 'VEC2'));
    node.addChild(document.createNode(`${name}-${material}`).setMesh(document.createMesh(`${name}-${material}`).addPrimitive(primitive)));
    meshes += 1;
  }
}
await document.transform(weld());
await new NodeIO().write(output, document);
console.log(`${output}: ${triangles} triangles in ${meshes} meshes`);
