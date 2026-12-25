#!/usr/bin/env node
/**
 * Gives the horse a skeleton and a saddle.
 *
 * The horse the game shipped with was one gallop baked as sixteen whole-mesh morph targets:
 * no bones, so nothing but that gallop could ever play, and standing still was a frame of
 * it frozen mid-stride. This keeps its first frame's mesh and colours and:
 *
 * 1. places a joint at each place that frame's legs, neck and tail bend;
 * 2. weights every vertex to them by where it is along its limb, a soft few centimetres
 *    either side of each joint;
 * 3. lays a saddle, girth, bridle, reins and stirrups over the body in the same mesh, so
 *    the tack costs no draw call of its own;
 * 4. writes it in metres, feet on 0 and facing +z, without the morph targets.
 *
 * The motion is not in the file: horseMotion.ts works it out and horseModel.ts poses these
 * bones with it. The source is the old horse.glb, from this repository's history:
 *
 *   git show 38fc2c2:src/assets/models/animals/horse.glb > /tmp/horse-src.glb
 *   node scripts/rig-horse.mjs /tmp/horse-src.glb
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [source, out = fileURLToPath(new URL('../src/assets/models/animals/horse.glb', import.meta.url))] = process.argv.slice(2);
if (!source) {
  console.error('usage: node scripts/rig-horse.mjs <morph-target horse.glb> [out.glb]');
  process.exit(1);
}

const file = readFileSync(source);
const jsonLength = file.readUInt32LE(12);
const gltf = JSON.parse(file.subarray(20, 20 + jsonLength).toString('utf8'));
const binary = file.subarray(20 + jsonLength + 8);
const read = (index) => {
  const accessor = gltf.accessors[index];
  const view = gltf.bufferViews[accessor.bufferView];
  const size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[accessor.type];
  const Type = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[accessor.componentType];
  const start = binary.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  return Array.from(new Type(binary.buffer.slice(start, start + accessor.count * size * Type.BYTES_PER_ELEMENT)));
};
const primitive = gltf.meshes[0].primitives[0];
if (!primitive.targets) throw new Error('This horse is already rigged: pass the morph-target one.');
const flatPositions = read(primitive.attributes.POSITION);
const flatColours = read(primitive.attributes.COLOR_0);
const positions = [];
const colours = [];
for (let i = 0; i < flatPositions.length; i += 3) {
  positions.push(flatPositions.slice(i, i + 3));
  colours.push(flatColours.slice(i, i + 3));
}
const indices = read(primitive.indices);
// The off hind leg is flung right out behind in this frame, and drags a fold of hamstring
// out past the croup with it. Under a leg stood back beneath the horse it is a loose flap.
for (const p of positions) if (p[0] < 0 && p[1] > 102 && p[1] < 112 && p[2] < -105 && p[2] > -114) p[2] += 11;

// --- Joints, in the source's centimetres. A leg's are [y, z]; its x is measured. ---------
const LEGS = {
  LF: { side: 1, root: [124, 50], joints: [[85, 62], [71, 97], [44, 120], [29, 128]], radius: 15 },
  RF: { side: -1, root: [124, 50], joints: [[89, 48], [50, 46], [15, 39], [1.5, 47]], radius: 15 },
  LH: { side: 1, root: [118, -72], joints: [[84, -72], [65, -112], [20, -122], [4, -114]], radius: 19 },
  RH: { side: -1, root: [118, -72], joints: [[91, -86], [75, -138], [42, -170], [38, -184]], radius: 19 },
};
const smooth = (t) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };
const along = (p, a, b) => {
  const dy = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dy, dz);
  const t = ((p[1] - a[0]) * dy + (p[2] - a[1]) * dz) / length;
  const s = Math.min(length, Math.max(0, t));
  return { t, off: Math.hypot(p[1] - a[0] - (dy * s) / length, p[2] - a[1] - (dz * s) / length) };
};

const bones = [];
const boneIndex = new Map();
const bone = (name, parent, at) => { boneIndex.set(name, bones.length); bones.push({ name, parent, at }); };
bone('body', null, [0, 115, -10]);
bone('neckLow', 'body', [0, 130, 46]);
bone('neckHigh', 'neckLow', [0, 150, 70]);
bone('head', 'neckHigh', [0, 163, 96]);
bone('earL', 'head', [8, 172, 109]);
bone('earR', 'head', [-8, 172, 109]);
bone('tail1', 'body', [0, 138, -95]);
bone('tail2', 'tail1', [0, 139, -121]);
bone('tail3', 'tail2', [0, 138, -143]);

/** Softness of a joint, cm either side of it. */
const BLEND = 4;
const weights = positions.map(() => new Map());
const put = (i, name, w) => { if (w > 1e-3) weights[i].set(name, (weights[i].get(name) ?? 0) + w); };

for (const [name, leg] of Object.entries(LEGS)) {
  const [a, b, c, d] = leg.joints;
  const member = positions.map((p) => {
    const upper = along(p, a, b);
    const lower = along(p, b, c);
    const hoof = along(p, c, d);
    // A fetlock swings in under the body as far as the midline, so side only tells the
    // legs apart up where they join it; lower down each leg is far enough from the others.
    if (p[0] * leg.side <= 0 && Math.min(lower.off, hoof.off) > 9) return null;
    const off = Math.min(upper.off, lower.off, hoof.off);
    // Past the elbow or stifle the body begins, and it has the limb's own root bone.
    if (off > leg.radius || upper.t < -8) return null;
    return { upper, lower, hoof };
  });
  const meanX = (point) => {
    const near = positions.filter((p, i) => member[i] && Math.hypot(p[1] - point[0], p[2] - point[1]) < 11).map((p) => p[0]);
    return near.length ? near.reduce((sum, x) => sum + x, 0) / near.length : leg.side * 14;
  };
  bone(`${name}root`, 'body', [leg.side * 14, ...leg.root]);
  bone(`${name}upper`, `${name}root`, [meanX(a), ...a]);
  bone(`${name}lower`, `${name}upper`, [meanX(b), ...b]);
  bone(`${name}hoof`, `${name}lower`, [meanX(c), ...c]);
  bone(`${name}tip`, `${name}hoof`, [meanX(d), ...d]);
  positions.forEach((p, i) => {
    const m = member[i];
    let limb = 0;
    if (m) {
      // Off to the side of the thigh is hamstring, which stays with the haunch.
      limb = smooth((m.upper.t + 8) / 16) * (m.upper.t < 26 ? smooth((leg.radius + 1 - m.upper.off) / 7) : 1);
      const pastKnee = smooth((m.lower.t + BLEND) / (2 * BLEND)) * (m.lower.off <= m.upper.off + 0.01 || m.lower.t > 0 ? 1 : 0);
      const pastFetlock = smooth((m.hoof.t + 3) / 6) * pastKnee;
      put(i, `${name}upper`, limb * (1 - pastKnee));
      put(i, `${name}lower`, limb * (pastKnee - pastFetlock));
      put(i, `${name}hoof`, limb * pastFetlock);
    }
    // The shoulder and the haunch swing a little with the leg, on their own side only.
    if (p[0] * leg.side <= 0) return;
    const reach = along(p, leg.root, a);
    const span = Math.hypot(a[0] - leg.root[0], a[1] - leg.root[1]);
    const share = smooth(reach.t / span + 0.15) * smooth((30 - reach.off) / 18) * smooth((Math.abs(p[0]) - 3) / 10);
    put(i, `${name}root`, (1 - limb) * (m ? Math.max(share, 0.6) : share));
  });
}
positions.forEach((p, i) => {
  const [, y, z] = p;
  if (z < -92 && y > 122) {
    const past = (joint) => smooth((joint - z + 5) / 10);
    const [t1, t2, t3] = [smooth((-94 - z) / 6), past(-121), past(-143)];
    weights[i].clear();
    put(i, 'tail1', t1 - Math.min(t1, t2));
    put(i, 'tail2', t2 - t3);
    put(i, 'tail3', t3);
  } else if (z > 40 && y > 112) {
    // Up the neck, measured along its own slope, then the head as one piece.
    const up = (z - 58) * 0.75 + (y - 135) * 0.66;
    const n1 = smooth((up + 18) / 26);
    const n2 = smooth((up - 12) / 22);
    const skull = smooth(((z - 95) * 0.94 - (y - 160) * 0.34 + 6) / 12);
    const kept = 1 - n1;
    for (const [name, w] of weights[i]) weights[i].set(name, w * kept);
    const ear = y > 172.5 && Math.abs(p[0]) > 4.5 && z > 103 ? smooth((y - 172) / 3) : 0;
    put(i, 'neckLow', n1 * (1 - n2) * (1 - skull));
    put(i, 'neckHigh', n1 * n2 * (1 - skull));
    put(i, 'head', n1 * skull * (1 - ear));
    put(i, p[0] > 0 ? 'earL' : 'earR', n1 * skull * ear);
  }
  const total = [...weights[i].values()].reduce((sum, w) => sum + w, 0);
  if (total < 1) put(i, 'body', 1 - total);
});

// --- Tack. Each piece is laid on the body by a ray out from the spine's own axis. ---------
const LEATHER = [0.105, 0.04, 0.018];
const DARK = [0.035, 0.016, 0.01];
const BLANKET = [0.05, 0.075, 0.13];
const STEEL = [0.42, 0.42, 0.45];
const bodyTriangles = [];
for (let i = 0; i < indices.length; i += 3) bodyTriangles.push([indices[i], indices[i + 1], indices[i + 2]].map((v) => positions[v]));
/** The furthest the skin is out from (0, axisY, z) at `angle` round from straight up. */
const skinAt = (axisY, z, angle) => {
  const dir = [Math.sin(angle), Math.cos(angle), 0];
  let far = 0;
  for (const [a, b, c] of bodyTriangles) {
    const e1 = b.map((v, k) => v - a[k]);
    const e2 = c.map((v, k) => v - a[k]);
    const h = [dir[1] * e2[2], -dir[0] * e2[2], dir[0] * e2[1] - dir[1] * e2[0]];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-7) continue;
    const s = [-a[0], axisY - a[1], z - a[2]];
    const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (dir[0] * q[0] + dir[1] * q[1]) / det;
    if (u < 0 || v < 0 || u + v > 1) continue;
    const t = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (t > far) far = t;
  }
  return far;
};
const vertex = (p, colour, share) => {
  positions.push(p);
  colours.push(colour);
  weights.push(new Map(share));
  return positions.length - 1;
};
const ON_BODY = [['body', 1]];
/** A sheet over the back: rows along z, columns round it, `lift(u, v)` cm off the skin, and
 * a hem down to the skin so it has a thickness from every side. */
const sheet = ({ z0, z1, rows, a0, a1, cols, lift, colour, axisY = 112, share = ON_BODY }) => {
  const at = (r, c, extra) => {
    const u = r / rows;
    const v = c / cols;
    const z = z0 + (z1 - z0) * u;
    const angle = a0 + (a1 - a0) * v;
    const reach = skinAt(axisY, z, angle) + extra(u, v);
    return [Math.sin(angle) * reach, axisY + Math.cos(angle) * reach, z];
  };
  const top = [];
  const hem = [];
  for (let r = 0; r <= rows; r += 1) for (let c = 0; c <= cols; c += 1) {
    top.push(vertex(at(r, c, lift), colour, share));
    hem.push(vertex(at(r, c, () => -1), colour, share));
  }
  const id = (r, c) => r * (cols + 1) + c;
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    indices.push(top[id(r, c)], top[id(r, c + 1)], top[id(r + 1, c + 1)], top[id(r, c)], top[id(r + 1, c + 1)], top[id(r + 1, c)]);
  }
  const wall = (i, j) => indices.push(top[i], hem[i], hem[j], top[i], hem[j], top[j]);
  for (let c = 0; c < cols; c += 1) { wall(id(0, c + 1), id(0, c)); wall(id(rows, c), id(rows, c + 1)); }
  for (let r = 0; r < rows; r += 1) { wall(id(r, 0), id(r + 1, 0)); wall(id(r + 1, cols), id(r, cols)); }
};
const box = (centre, half, colour, share) => {
  const corners = [];
  for (let k = 0; k < 8; k += 1) corners.push(vertex(centre.map((v, axis) => v + half[axis] * (k >> axis & 1 ? 1 : -1)), colour, share));
  for (const [a, b, c, d] of [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]]) {
    indices.push(corners[a], corners[b], corners[c], corners[a], corners[c], corners[d]);
  }
};
/** A strap: a square cord through points, each with its own weights. */
const strap = (points, half, colour) => {
  const rings = points.map(({ at, share }, i) => {
    const before = points[Math.max(0, i - 1)].at;
    const after = points[Math.min(points.length - 1, i + 1)].at;
    const d = after.map((v, k) => v - before[k]);
    const length = Math.hypot(...d);
    const n = d.map((v) => v / length);
    let side = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [n[2], 0, -n[0]];
    const across = side[0] * n[0] + side[1] * n[1] + side[2] * n[2];
    side = side.map((v, k) => v - across * n[k]);
    const s = Math.hypot(...side);
    side = side.map((v) => v / s);
    const up = [side[1] * n[2] - side[2] * n[1], side[2] * n[0] - side[0] * n[2], side[0] * n[1] - side[1] * n[0]];
    return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => vertex(at.map((v, k) => v + half * (x * side[k] + y * up[k])), colour, share));
  });
  for (let r = 0; r + 1 < rings.length; r += 1) for (let k = 0; k < 4; k += 1) {
    const [a, b, c, d] = [rings[r][k], rings[r][(k + 1) % 4], rings[r + 1][(k + 1) % 4], rings[r + 1][k]];
    // Both ways round: a strap is thin enough to be seen from inside its own corner.
    indices.push(a, b, c, a, c, d, a, c, b, a, d, c);
  }
};

sheet({ z0: 27, z1: -39, rows: 6, a0: -1.45, a1: 1.45, cols: 12, lift: () => 1.4, colour: BLANKET });
sheet({
  z0: 20, z1: -28, rows: 8, a0: -0.95, a1: 0.95, cols: 8, colour: LEATHER,
  // High at the pommel and the cantle, dipped where the rider sits, thinning to the flaps.
  lift: (u, v) => 3 + smooth(1 - Math.abs(v - 0.5) * 3.2) * (2.2 + 5.5 * smooth((Math.abs(u - 0.5) - 0.26) / 0.24)),
});
sheet({ z0: 17, z1: -6, rows: 3, a0: 0.8, a1: 1.6, cols: 4, lift: () => 2.6, colour: DARK });
sheet({ z0: 17, z1: -6, rows: 3, a0: -1.6, a1: -0.8, cols: 4, lift: () => 2.6, colour: DARK });
sheet({ z0: 12, z1: 4, rows: 1, a0: 1.5, a1: Math.PI * 2 - 1.5, cols: 14, lift: () => 1.2, colour: DARK });
for (const side of [1, -1]) {
  strap([[23, 128, 4], [33, 116, 5], [35, 103, 6]].map(([x, y, z]) => ({ at: [x * side, y, z], share: ON_BODY })), 1.1, DARK);
  box([35 * side, 97, 6], [6, 0.8, 4], STEEL, ON_BODY);
  box([30 * side, 100.5, 6], [0.7, 3.5, 1.2], STEEL, ON_BODY);
  box([40 * side, 100.5, 6], [0.7, 3.5, 1.2], STEEL, ON_BODY);
  const HEAD = [['head', 1]];
  // Cheek strap and brow, then the rein from the bit back along the neck to the pommel.
  strap([[8 * side, 170, 101], [12 * side, 158, 103], [11 * side, 142, 110], [8.6 * side, 126, 117]].map((at) => ({ at, share: HEAD })), 0.8, DARK);
  strap([
    { at: [9 * side, 125, 117], share: HEAD },
    { at: [15 * side, 131, 96], share: [['head', 0.5], ['neckHigh', 0.5]] },
    { at: [17 * side, 140, 72], share: [['neckHigh', 0.6], ['neckLow', 0.4]] },
    { at: [15 * side, 149, 50], share: [['neckLow', 0.6], ['body', 0.4]] },
    { at: [8 * side, 153, 34], share: ON_BODY },
    { at: [0, 153, 29], share: ON_BODY },
  ], 0.7, DARK);
}
strap([[-9.4, 134, 114], [-5, 141, 122.5], [5, 141, 122.5], [9.4, 134, 114]].map((at) => ({ at, share: [['head', 1]] })), 0.8, DARK);

// --- Out: one skinned mesh, metres, four weights a vertex. -------------------------------
const count = positions.length;
const M = 0.01;
const position = new Float32Array(count * 3);
const colour = new Uint8Array(count * 4);
const joint = new Uint8Array(count * 4);
const weight = new Uint8Array(count * 4);
for (let i = 0; i < count; i += 1) {
  position.set(positions[i].map((v) => v * M), i * 3);
  colour.set([...colours[i].map((v) => Math.round(Math.min(1, v) * 255)), 255], i * 4);
  const top = [...weights[i]].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const total = top.reduce((sum, [, w]) => sum + w, 0);
  const bytes = top.map(([, w]) => Math.round((w / total) * 255));
  // The bytes have to add up to one exactly, or the vertex drifts toward the origin.
  bytes[0] += 255 - bytes.reduce((sum, w) => sum + w, 0);
  top.forEach(([name], k) => { joint[i * 4 + k] = boneIndex.get(name); weight[i * 4 + k] = bytes[k]; });
}
const inverse = new Float32Array(bones.length * 16);
bones.forEach(({ at }, i) => inverse.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...at.map((v) => -v * M), 1], i * 16));

const chunks = [];
const bufferViews = [];
const accessors = [];
let offset = 0;
const add = (array, type, componentType, extra = {}, target) => {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
  bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
  chunks.push(padded);
  offset += padded.length;
  const size = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
  accessors.push({ bufferView: bufferViews.length - 1, componentType, count: array.length / size, type, ...extra });
  return accessors.length - 1;
};
const range = (pick) => [0, 1, 2].map((k) => pick(...positions.map((p) => Math.fround(p[k] * M))));
const attributes = {
  POSITION: add(position, 'VEC3', 5126, { min: range(Math.min), max: range(Math.max) }, 34962),
  COLOR_0: add(colour, 'VEC4', 5121, { normalized: true }, 34962),
  JOINTS_0: add(joint, 'VEC4', 5121, {}, 34962),
  WEIGHTS_0: add(weight, 'VEC4', 5121, { normalized: true }, 34962),
};
const indexAccessor = add(new Uint16Array(indices), 'SCALAR', 5123, {}, 34963);
const inverseAccessor = add(inverse, 'MAT4', 5126);
const round = (v) => Math.round(v * 1e5) / 1e5;
const nodes = bones.map(({ name, parent, at }, i) => {
  const from = parent ? bones[boneIndex.get(parent)].at : [0, 0, 0];
  const children = bones.flatMap((b, k) => (b.parent === bones[i].name ? [k] : []));
  return { name, translation: at.map((v, k) => round((v - from[k]) * M)), ...(children.length ? { children } : {}) };
});
nodes.push({ name: 'horse_mesh', mesh: 0, skin: 0 });
const json = {
  asset: { version: '2.0', generator: 'terminalvelocity scripts/rig-horse.mjs' },
  scene: 0,
  scenes: [{ nodes: [0, nodes.length - 1] }],
  nodes,
  meshes: [{ primitives: [{ attributes, indices: indexAccessor, material: 0 }] }],
  materials: [{ name: 'horse', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } }],
  skins: [{ joints: bones.map((_, i) => i), inverseBindMatrices: inverseAccessor, skeleton: 0 }],
  accessors,
  bufferViews,
  buffers: [{ byteLength: offset }],
};
let text = Buffer.from(JSON.stringify(json));
text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
const header = Buffer.alloc(20);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(20 + text.length + 8 + offset, 8);
header.writeUInt32LE(text.length, 12);
header.writeUInt32LE(0x4e4f534a, 16);
const binaryHeader = Buffer.alloc(8);
binaryHeader.writeUInt32LE(offset, 0);
binaryHeader.writeUInt32LE(0x004e4942, 4);
writeFileSync(out, Buffer.concat([header, text, binaryHeader, ...chunks]));
console.log(`${out}: ${count} vertices, ${indices.length / 3} triangles, ${bones.length} bones, ${((28 + text.length + offset) / 1024).toFixed(0)} KB`);
