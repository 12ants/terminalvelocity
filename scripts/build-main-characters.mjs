#!/usr/bin/env node
/**
 * Models the main characters (Maja, Elias, Signe and Amir) from lib/mainCharacters.mjs and
 * writes one GLB each, skinned to bones named and placed like the boxman's. Those are the
 * input of rig-characters.mjs, which bakes the boxman's skeleton and clips onto them:
 *
 *   node scripts/build-main-characters.mjs --out /tmp/people [id ...]
 *   node scripts/rig-characters.mjs --tools /tmp/gltf-tools --source /tmp/people maja elias signe amir
 *
 * Nothing here is downloaded or licensed: every vertex and pixel comes from the numbers.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { png } from './lib/carGlb.mjs';
import { buildBody, JOINTS, SHEET_SIZE } from './lib/characterBody.mjs';
import { MAIN_CHARACTERS, paintSheet } from './lib/mainCharacters.mjs';

const argv = process.argv.slice(2);
let out = null;
const ids = [];
for (let index = 0; index < argv.length; index += 1) {
  if (argv[index] === '--out') out = argv[++index];
  else ids.push(argv[index]);
}
const unknown = ids.filter((id) => !MAIN_CHARACTERS.some((spec) => spec.id === id));
if (!out || unknown.length) {
  console.error('Usage: node scripts/build-main-characters.mjs --out <dir> [id ...]');
  if (unknown.length) console.error(`No such character: ${unknown.join(', ')}. Known: ${MAIN_CHARACTERS.map(({ id }) => id).join(', ')}`);
  process.exit(1);
}

function bonesOf(spec) {
  const wide = ([x, y, z]) => [x * spec.build.shoulder, y, z];
  const bones = { body_lower: JOINTS.hips, body_upper: JOINTS.chest, head: JOINTS.neck };
  for (const [side, sign] of [['L', 1], ['R', -1]]) {
    const place = ([x, y, z]) => [x * sign, y, z];
    bones[`arm_upper${side}`] = place(wide(JOINTS.shoulder));
    bones[`arm_lower${side}`] = place(wide(JOINTS.elbow));
    // No vertex hangs on these two; they mark where the limb ends.
    bones[`wrist${side}`] = place(wide(JOINTS.wrist));
    bones[`leg_upper${side}`] = place(JOINTS.hip);
    bones[`leg_lower${side}`] = place(JOINTS.knee);
    bones[`ankle${side}`] = place(JOINTS.ankle);
  }
  return bones;
}

function writeGlb(spec) {
  const body = buildBody(spec);
  const normals = body.normals();
  const bones = bonesOf(spec);
  const names = Object.keys(bones);
  const count = body.vertices.length;
  const joints = new Uint8Array(count * 4);
  const weights = new Float32Array(count * 4);
  body.vertices.forEach((vertex, index) => {
    const top = Object.entries(vertex.weights).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const total = top.reduce((sum, [, weight]) => sum + weight, 0);
    top.forEach(([bone, weight], k) => {
      if (!names.includes(bone)) throw new Error(`${spec.id}: no bone ${bone}`);
      joints[index * 4 + k] = names.indexOf(bone);
      weights[index * 4 + k] = weight / total;
    });
  });
  const positions = new Float32Array(body.vertices.flatMap(({ p }) => p));
  const bound = (pick) => [0, 1, 2].map((axis) => body.vertices.reduce((best, { p }) => pick(best, Math.fround(p[axis])), pick(Infinity, -Infinity) * -1));
  const inverse = new Float32Array(names.flatMap((name) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...bones[name].map((n) => -n), 1]));

  const chunks = [];
  const views = [];
  let offset = 0;
  const view = (data, target) => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const padding = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes, Buffer.alloc(padding));
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
    offset += bytes.length + padding;
    return views.length - 1;
  };
  const accessors = [];
  const accessor = (data, componentType, type, length, target, extra = {}) => accessors.push({ bufferView: view(data, target), componentType, type, count: length, ...extra }) - 1;
  const attributes = {
    POSITION: accessor(positions, 5126, 'VEC3', count, 34962, { min: bound(Math.min), max: bound(Math.max) }),
    NORMAL: accessor(new Float32Array(normals.flat()), 5126, 'VEC3', count, 34962),
    TEXCOORD_0: accessor(new Float32Array(body.vertices.flatMap(({ uv }) => uv)), 5126, 'VEC2', count, 34962),
    JOINTS_0: accessor(joints, 5121, 'VEC4', count, 34962),
    WEIGHTS_0: accessor(weights, 5126, 'VEC4', count, 34962),
  };
  const indices = accessor(new Uint16Array(body.triangles.flat()), 5123, 'SCALAR', body.triangles.length * 3, 34963);
  const inverseBindMatrices = accessor(inverse, 5126, 'MAT4', names.length);
  const image = view(png(SHEET_SIZE, SHEET_SIZE, 3, paintSheet(spec)));
  const gltf = {
    asset: { version: '2.0', generator: 'terminalvelocity build-main-characters' },
    scene: 0,
    scenes: [{ nodes: [0, ...names.map((_, index) => index + 1)] }],
    nodes: [{ name: spec.id, mesh: 0, skin: 0 }, ...names.map((name) => ({ name, translation: bones[name] }))],
    skins: [{ joints: names.map((_, index) => index + 1), inverseBindMatrices }],
    meshes: [{ name: spec.id, primitives: [{ attributes, indices, material: 0 }] }],
    // Two-sided: hair, hoods and coat skirts are single sheets seen from within as well.
    materials: [{ name: spec.id, doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.85 } }],
    textures: [{ source: 0, sampler: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ mimeType: 'image/png', bufferView: image }],
    accessors, bufferViews: views, buffers: [{ byteLength: offset }],
  };
  const json = Buffer.from(JSON.stringify(gltf));
  const text = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const binary = Buffer.concat(chunks);
  const header = Buffer.alloc(20);
  header.write('glTF', 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + text.length + binary.length, 8);
  header.writeUInt32LE(text.length, 12);
  header.write('JSON', 16);
  const tail = Buffer.alloc(8);
  tail.writeUInt32LE(binary.length, 0);
  tail.write('BIN\0', 4);
  return { bytes: Buffer.concat([header, text, tail, binary]), triangles: body.triangles.length };
}

mkdirSync(out, { recursive: true });
for (const spec of MAIN_CHARACTERS) {
  if (ids.length && !ids.includes(spec.id)) continue;
  const { bytes, triangles } = writeGlb(spec);
  const file = join(out, `${spec.id}.glb`);
  writeFileSync(file, bytes);
  console.log(`${file}: ${triangles} triangles`);
}
