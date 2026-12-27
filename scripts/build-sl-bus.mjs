#!/usr/bin/env node
/**
 * Prepares the SL bus (assets/models/vehicles/bus_sl_red.glb) for the game from the model as
 * it was downloaded: one mesh per material, with the doors, the wheels and the steering
 * wheel drawn into them, and one flat red or near-black for everything aboard. An old bus, a
 * little worn and dirty (lib/busWear.mjs) and dulled.
 *
 * What comes out is in the bus's own frame (BUS_DIMENSIONS in busGeometry.ts: eleven metres
 * long, nose to +z, on the road at y 0), with a node for each part that moves, standing on
 * the axle it turns about, and a material for each thing that is made of something:
 *
 *   body, wheel-{rear,front}-{left,right}, door-rear, door-front, steering
 *
 * The parts are sorted by where their triangles lie. The doors are not even triangles of
 * their own (the red panel at their foot is part of the bus's side), so whatever crosses a
 * door's edge is cut along it.
 *
 * Done here rather than in the game so a phone downloads a finished bus. It reads the
 * download, not its own output, which is at commit fe44e2f:
 *
 *   git show fe44e2f:src/assets/models/vehicles/bus_sl_red.glb > /tmp/bus-source.glb
 *   node scripts/build-sl-bus.mjs --tools /tmp/gltf-tools /tmp/bus-source.glb /tmp/bus.glb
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
const [input, output] = argv;
if (!tools || !output) {
  console.error('Usage: node scripts/build-sl-bus.mjs --tools <dir> <source.glb> <output.glb>');
  process.exit(1);
}
const toolsRequire = createRequire(resolve(tools, 'package.json'));
const load = (name) => import(pathToFileURL(toolsRequire.resolve(name)).href);
const { Document, NodeIO, TextureInfo } = await load('@gltf-transform/core');
const { ALL_EXTENSIONS } = await load('@gltf-transform/extensions');
const { weld } = await load('@gltf-transform/functions');
const { MeshoptDecoder } = await load('meshoptimizer');
await MeshoptDecoder.ready;

// --- Measurements, in the bus's frame. BUS_DIMENSIONS holds the same ones. --------------
const LENGTH = 11;
const WHEEL = { x: 1.15, y: 0.495, front: 2.92, rear: -2.63, reach: 0.525 };
/** The middle door, the one passengers leave by. */
const DOOR = { x: -1.34, back: -1.62, front: -0.09, bottom: 0.37, top: 2.58 };
const DOOR_MIDDLE = (DOOR.back + DOOR.front) / 2;
/** The hub of the driver's wheel, how far its column leans, and the reach of its rim. */
const STEERING = { x: 0.765, y: 1.415, z: 4.76, tilt: 0.907, radius: 0.32, halfDepth: 0.06 };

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

/** What everything is made of. The lamps keep the names they were downloaded with, which the
 * game lights them by. `sheet` is the wear drawn over it (lib/busWear.mjs). */
const MATERIALS = {
  paint: { color: PAINT_FACTOR, roughness: 0.54, sheet: 'paint' },
  // The saloon is darker than its stuffs are: the sky's light reaches in here as if there
  // were no roof, so the shade under one is in the colours. The lining most of all, the
  // largest surface aboard.
  lining: { color: 0x3e3d38, roughness: 0.92, sheet: 'grime' },
  floor: { color: 0x1c1d1f, roughness: 0.86, sheet: 'grime' },
  // SL's blue upholstery and yellow grab poles.
  seat: { color: 0x172537, roughness: 0.97, sheet: 'grime' },
  pole: { color: 0x6a4d0b, roughness: 0.5, sheet: 'grime' },
  dash: { color: 0x1b1d1f, roughness: 0.77, sheet: 'grime' },
  trim: { color: 0x202021, roughness: 0.71, sheet: 'grime' },
  'trim-gloss': { color: 0x121314, roughness: 0.41, sheet: 'grime' },
  rubber: { color: 0x1f1f1e, roughness: 0.97 },
  rim: { color: 0x878480, roughness: 0.57, metalness: 0.49, sheet: 'grime' },
  chrome: { color: 0xa9aaa9, roughness: 0.32, metalness: 0.81, sheet: 'grime' },
  vent: { color: 0x4f4f4e, roughness: 0.71, sheet: 'grime' },
  plate: { color: 0xc3c2b7, roughness: 0.64, sheet: 'grime' },
  // Tinted dark, but still to be seen out of. It holds back what is seen through it and no
  // light, so the light it would keep out is off the colours aboard, above. `tinted` is what
  // tells the game to leave it so: other vehicles' glass is held to 0.35 (fixTrafficMaterial).
  glass: { color: 0x0e1311, roughness: 0.17, opacity: 0.62, tinted: true },
  headlght: { color: 0xdddac8, roughness: 0.25 },
  backlght: { color: 0xcac8be, roughness: 0.33 },
  rearlght: { color: 0x9b1811, roughness: 0.31 },
  turnlght: { color: 0xc16c16, roughness: 0.31 },
};

// --- Triangles: three corners of [x, y, z, nx, ny, nz]. ---------------------------------
const every = (triangle, test) => triangle.every(([x, y, z]) => test(x, y, z));

function wheelOf(triangle) {
  const front = triangle[0][2] > 0;
  const axle = front ? WHEEL.front : WHEEL.rear;
  if (!every(triangle, (x, y, z) => Math.hypot(y - WHEEL.y, z - axle) < WHEEL.reach && Math.abs(Math.abs(x) - WHEEL.x) < 0.3)) return null;
  return `wheel-${front ? 'front' : 'rear'}-${triangle[0][0] > 0 ? 'left' : 'right'}`;
}

function onSteering(triangle) {
  const up = -Math.sin(STEERING.tilt);
  const along = Math.cos(STEERING.tilt);
  return every(triangle, (x, y, z) => Math.hypot(x - STEERING.x, y - STEERING.y, z - STEERING.z) < STEERING.radius
    && Math.abs((y - STEERING.y) * up + (z - STEERING.z) * along) < STEERING.halfDepth);
}

function inDoor(triangle) {
  return every(triangle, (x) => Math.abs(x - DOOR.x) < 0.04)
    && triangle.some(([, , z]) => z > DOOR.back) && triangle.some(([, , z]) => z < DOOR.front)
    && triangle.some(([, y]) => y > DOOR.bottom) && triangle.some(([, y]) => y < DOOR.top);
}

/** The model's own floor at z: low to the riser behind the door, then up and rising aft. */
const floorAt = (z) => (z > -1.72 ? 0.48 : z > -3.67 ? 1.09 : 1.09 + ((-3.67 - z) / 1.78) * 0.24);

function surfaceOf(name, triangle) {
  switch (name) {
    case 'interior':
      if (every(triangle, (x, y, z) => z > 4.5)) return 'dash';
      // Clear of the floor is a seat, but for the lids of the front wheel housings.
      if (every(triangle, (x, y, z) => z > 2.355 && z < 3.6)) return 'floor';
      return every(triangle, (x, y, z) => y > floorAt(z) + 0.05) ? 'seat' : 'floor';
    case 'plastic':
      return every(triangle, (x, y, z) => Math.abs(x) < 0.45 && y > 0.4 && z > -1.9 && z < 3.7) ? 'pole' : 'trim';
    case 'black': return wheelOf(triangle) ? 'rubber' : 'trim-gloss';
    case 'wheel': return 'rim';
    case 'body_blk': return 'vent';
    case 'mirror': return 'trim';
    case 'nplate': return 'plate';
    default: return name;
  }
}

/** Both sides of a cut across `axis` at `at`: what lies below it, and what lies above. */
function cut(polygon, axis, at) {
  const below = [];
  const above = [];
  polygon.forEach((from, index) => {
    const to = polygon[(index + 1) % polygon.length];
    if (from[axis] <= at) below.push(from);
    if (from[axis] >= at) above.push(from);
    if ((from[axis] - at) * (to[axis] - at) < 0) {
      const t = (at - from[axis]) / (to[axis] - from[axis]);
      const crossing = from.map((value, part) => value + (to[part] - value) * t);
      below.push(crossing);
      above.push(crossing);
    }
  });
  return [below, above];
}

const flip = (polygon) => [...polygon].reverse().map(([x, y, z, nx, ny, nz]) => [x, y, z, -nx, -ny, -nz]);

/** How squarely a triangle's winding faces out from the middle of the bus, -1 to 1. */
function facingOut([a, b, c]) {
  const u = [0, 1, 2].map((i) => b[i] - a[i]);
  const v = [0, 1, 2].map((i) => c[i] - a[i]);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const middle = [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3);
  const out = [middle[0], middle[1] - 1.7, middle[2] - Math.min(4, Math.max(-4, middle[2]))];
  const size = Math.hypot(...n) * Math.hypot(...out);
  return size > 0 ? (n[0] * out[0] + n[1] * out[1] + n[2] * out[2]) / size : 0;
}

/**
 * The bodywork is one skin, red on both sides: painted outside, it is lined inside by a
 * second face turned the other way. An edge seen from neither side for certain is painted
 * on both. The ceiling is a skin of its own, and all lining.
 */
function skins(triangle) {
  if (every(triangle, (x, y, z) => Math.abs(x) < 1.3 && y > 2.56 && y < 2.92 && z > -5.4 && z < 5.28)) {
    return [['lining', triangle], ['lining', flip(triangle)]];
  }
  const facing = facingOut(triangle);
  if (Math.abs(facing) < 0.2) return [['paint', triangle], ['paint', flip(triangle)]];
  const out = facing > 0 ? triangle : flip(triangle);
  return [['paint', out], ['lining', flip(out)]];
}

// --- Reading ----------------------------------------------------------------------------
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const source = await io.read(input);
if (source.getRoot().listNodes().some((node) => node.getName() === 'steering')) {
  console.error(`${input} is this script's own output; see its header for the source.`);
  process.exit(1);
}
const read = [];
for (const node of source.getRoot().listNodes()) {
  const m = node.getWorldMatrix();
  for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
    const position = primitive.getAttribute('POSITION');
    const normal = primitive.getAttribute('NORMAL');
    const corners = Array.from({ length: position.getCount() }, (_, index) => {
      const p = position.getElement(index, []);
      const n = normal.getElement(index, []);
      const turn = (v, w) => [0, 1, 2].map((row) => m[row] * v[0] + m[4 + row] * v[1] + m[8 + row] * v[2] + m[12 + row] * w);
      const turned = turn(n, 0);
      const size = Math.hypot(...turned) || 1;
      return [...turn(p, 1), ...turned.map((value) => value / size)];
    });
    const indices = primitive.getIndices()?.getArray() ?? corners.map((_, index) => index);
    read.push({ name: primitive.getMaterial().getName(), corners, indices });
  }
}
const extent = (axis, pick) => pick(...read.flatMap(({ corners }) => corners.map((corner) => corner[axis])).reduce(
  ([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]));
const middle = (low, high) => (low + high) / 2;
const scale = LENGTH / extent(2, (low, high) => high - low);
const origin = [extent(0, middle), extent(1, (low) => low), extent(2, middle)];

// --- Sorting ----------------------------------------------------------------------------
/** part -> surface -> polygons */
const sorted = new Map(Object.keys(PARTS).map((part) => [part, new Map()]));
const put = (part, surface, polygon) => {
  if (polygon.length < 3) return;
  const surfaces = sorted.get(part);
  if (!surfaces.has(surface)) surfaces.set(surface, []);
  surfaces.get(surface).push(polygon);
};
for (const { name, corners, indices } of read) {
  const placed = corners.map((corner) => corner.map((value, axis) => (axis < 3 ? (value - origin[axis]) * scale : value)));
  for (let at = 0; at < indices.length; at += 3) {
    const triangle = [placed[indices[at]], placed[indices[at + 1]], placed[indices[at + 2]]];
    const wheel = name === 'wheel' || name === 'black' ? wheelOf(triangle) : null;
    const faces = name === 'body' ? skins(triangle) : [[surfaceOf(name, triangle), triangle]];
    for (const [surface, face] of faces) {
      if (wheel) put(wheel, surface, face);
      else if (onSteering(face)) put('steering', surface, face);
      else if (!inDoor(face)) put('body', surface, face);
      else {
        const [behind, fromBack] = cut(face, 2, DOOR.back);
        const [along, ahead] = cut(fromBack, 2, DOOR.front);
        const [under, fromFoot] = cut(along, 1, DOOR.bottom);
        const [leaves, over] = cut(fromFoot, 1, DOOR.top);
        for (const rest of [behind, ahead, under, over]) put('body', surface, rest);
        const [rear, front] = cut(leaves, 2, DOOR_MIDDLE);
        put('door-rear', surface, rear);
        put('door-front', surface, front);
      }
    }
  }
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
const materials = new Map(Object.entries(MATERIALS).map(([name, { color, roughness, metalness = 0, opacity = 1, sheet, tinted }]) => {
  const material = document.createMaterial(name)
    .setBaseColorFactor([linear(color >> 16), linear((color >> 8) & 255), linear(color & 255), opacity])
    .setRoughnessFactor(roughness).setMetallicFactor(metalness)
    .setExtras(tinted ? { tinted } : {})
    .setAlphaMode(opacity < 1 ? 'BLEND' : 'OPAQUE')
    // The skin has a face for each side; everything else is a single sheet.
    .setDoubleSided(name !== 'paint' && name !== 'lining');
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
for (const [part, { at, tilt = 0 }] of Object.entries(PARTS)) {
  const node = document.createNode(part).setTranslation(at).setRotation([Math.sin(tilt / 2), 0, 0, Math.cos(tilt / 2)]);
  scene.addChild(node);
  const untilt = ([x, y, z]) => [x, y * Math.cos(tilt) + z * Math.sin(tilt), z * Math.cos(tilt) - y * Math.sin(tilt)];
  for (const [surface, polygons] of sorted.get(part)) {
    const position = [];
    const normal = [];
    const uv = [];
    const point = sheets[MATERIALS[surface].sheet]?.point;
    for (const polygon of polygons) {
      // One side of the sheet for the whole face, by the way it looks on average.
      const facing = [3, 4, 5].map((axis) => polygon.reduce((sum, corner) => sum + corner[axis], 0));
      for (let index = 1; index + 1 < polygon.length; index += 1) {
        for (const corner of [polygon[0], polygon[index], polygon[index + 1]]) {
          position.push(...untilt(corner.slice(0, 3).map((value, axis) => value - at[axis])));
          normal.push(...untilt(corner.slice(3)));
          if (point) uv.push(...point(corner, facing));
        }
        triangles += 1;
      }
    }
    const accessor = (values, type = 'VEC3') => document.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
    const primitive = document.createPrimitive().setMaterial(materials.get(surface))
      .setAttribute('POSITION', accessor(position)).setAttribute('NORMAL', accessor(normal));
    if (point) primitive.setAttribute('TEXCOORD_0', accessor(uv, 'VEC2'));
    // A node of its own per surface, so a part is always a group with its meshes in it.
    node.addChild(document.createNode(`${part}-${surface}`).setMesh(document.createMesh(`${part}-${surface}`).addPrimitive(primitive)));
  }
  if (!node.listChildren().length) throw new Error(`nothing of the model was sorted into ${part}`);
}
await document.transform(weld());
await io.write(output, document);
console.log(`${output}: ${triangles} triangles in ${Object.keys(PARTS).length} parts`);
