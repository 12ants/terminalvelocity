/**
 * Writes a car from carBody.mjs as a GLB carrying the same markers as the game's sedan
 * (gta/car.glb), so gtaVehicleModel.ts reads its wheels, seat, door and hull the same way,
 * plus `lamp` nodes naming the lenses vehicleLightRig.ts lights.
 */
import { deflateSync } from 'node:zlib';
import { ORIGIN_HEIGHT, SURFACE_NAMES } from './carBody.mjs';
import { grimeAt, paintSheets, panelPatches, sheetPoint } from './carWear.mjs';

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

/** A PNG of `channels` bytes a pixel, 3 or 4. */
export function png(width, height, channels, pixels) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, channels === 4 ? 6 : 2, 0, 0, 0], 8);
  const rows = Array.from({ length: height }, (_, y) => Buffer.concat([
    Buffer.from([0]), Buffer.from(pixels.subarray(y * width * channels, (y + 1) * width * channels)),
  ]));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows), { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function writeCarGlb(car) {
  const chunks = [];
  let offset = 0;
  const gltf = {
    asset: { version: '2.0', generator: 'terminalvelocity build-90s-cars' },
    scene: 0, scenes: [{ nodes: [] }], nodes: [], meshes: [], accessors: [], bufferViews: [],
    materials: [
      {
        name: 'Car', doubleSided: true,
        pbrMetallicRoughness: { baseColorTexture: { index: 1 }, metallicRoughnessTexture: { index: 0 } },
      },
      {
        // Dark and thin enough to see the driver through: 90s tint, not a limousine's.
        name: 'Glass', alphaMode: 'BLEND',
        pbrMetallicRoughness: { baseColorFactor: [0.02, 0.035, 0.035, 0.34], roughnessFactor: 0.08, metallicFactor: 0 },
      },
      { name: 'Lamp', pbrMetallicRoughness: { roughnessFactor: 0.3, metallicFactor: 0 } },
    ],
    // Unblended up close, as the textures of the decade's own games were.
    textures: [{ source: 0, sampler: 0 }, { source: 1, sampler: 1 }],
    samplers: [
      { magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 },
      { magFilter: 9728, minFilter: 9987, wrapS: 33071, wrapT: 33071 },
    ],
    images: [],
  };
  const view = (data, target) => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const padding = (4 - (bytes.length % 4)) % 4;
    chunks.push(bytes, Buffer.alloc(padding));
    gltf.bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
    offset += bytes.length + padding;
    return gltf.bufferViews.length - 1;
  };
  const accessor = (data, componentType, type, count, extra = {}, target = 34962) => {
    gltf.accessors.push({ bufferView: view(data, target), componentType, type, count, ...extra });
    return gltf.accessors.length - 1;
  };
  const sheets = paintSheets(car.spec, SURFACE_NAMES.map((name) => car.surfaces[name]));
  for (const { size, channels, pixels } of [sheets.shine, sheets.color]) {
    gltf.images.push({ mimeType: 'image/png', bufferView: view(png(size, size, channels, pixels)) });
  }

  let drawn = 0;
  const primitive = (part, material, pivot) => {
    const triangles = car.triangles.filter((t) => t.part === part);
    if (!triangles.length) return null;
    drawn += triangles.length * (part === 'wheel' ? 4 : 1);
    const known = new Map();
    const [positions, normals, colors, uvs, indices] = [[], [], [], [], []];
    for (const t of triangles) {
      const swatch = SURFACE_NAMES.indexOf(t.surface);
      t.p.forEach((p, corner) => {
        const position = p.map((v, axis) => Math.fround(v - pivot[axis]));
        const tint = (part === 'wheel' ? [1, 1, 1] : grimeAt(p, car.spec)).map((v) => Math.round(v * t.shade[corner] * 65535));
        const uv = sheetPoint(car.spec, t, corner, swatch);
        const key = [...position.map((v) => v.toFixed(4)), ...t.normals[corner].map((v) => v.toFixed(2)), ...tint, ...uv.map((v) => v.toFixed(4))].join();
        let index = known.get(key);
        if (index === undefined) {
          index = positions.length / 3;
          known.set(key, index);
          positions.push(...position);
          normals.push(...t.normals[corner]);
          colors.push(...tint, 65535);
          uvs.push(...uv);
        }
        indices.push(index);
      });
    }
    const count = positions.length / 3;
    const bound = (pick) => [0, 1, 2].map((axis) => {
      let best = positions[axis];
      for (let i = axis; i < positions.length; i += 3) best = pick(best, positions[i]);
      return best;
    });
    const attributes = {
      POSITION: accessor(new Float32Array(positions), 5126, 'VEC3', count, { min: bound(Math.min), max: bound(Math.max) }),
      NORMAL: accessor(new Float32Array(normals), 5126, 'VEC3', count),
    };
    // Lenses and glass are one plain colour, set by their material.
    if (material === 0) {
      attributes.COLOR_0 = accessor(new Uint16Array(colors), 5123, 'VEC4', count, { normalized: true });
      attributes.TEXCOORD_0 = accessor(new Float32Array(uvs), 5126, 'VEC2', count);
    }
    return { attributes, material, indices: accessor(new Uint16Array(indices), 5123, 'SCALAR', indices.length, {}, 34963) };
  };
  const mesh = (name, primitives) => {
    const present = primitives.filter(Boolean);
    if (!present.length) return undefined;
    gltf.meshes.push({ name, primitives: present });
    return gltf.meshes.length - 1;
  };
  const toBody = ([x, y, z]) => [x, y - ORIGIN_HEIGHT, z];
  const node = (entry) => { gltf.scenes[0].nodes.push(gltf.nodes.push(entry) - 1); };

  const origin = [0, ORIGIN_HEIGHT, 0];
  node({ name: 'body', extras: { panels: panelPatches(car.spec) }, mesh: mesh('body', [primitive('body', 0, origin), primitive('glass', 1, origin)]) });
  node({
    name: 'door_1', translation: toBody(car.hinge),
    mesh: mesh('door', [primitive('door', 0, car.hinge), primitive('doorGlass', 1, car.hinge)]),
  });
  for (const lamp of ['head', 'tail', 'reverse']) {
    const lens = mesh(lamp, [primitive(lamp, 2, origin)]);
    if (lens !== undefined) node({ name: `lamp_${lamp}`, mesh: lens, extras: { data: 'lamp', lamp } });
  }
  const wheel = mesh('wheel', [primitive('wheel', 0, [0, 0, 0])]);
  for (const { side, steered, position } of car.wheels) {
    node({
      name: `gear_${steered ? 'f' : 'r'}${side > 0 ? 'l' : 'r'}`, mesh: wheel, translation: toBody(position),
      ...(side > 0 ? {} : { rotation: [0, 1, 0, 0] }),
      extras: { data: 'wheel', radius: car.tyre, ...(steered ? { steering: 'true' } : {}) },
    });
  }
  node({
    name: 'seat_1', translation: toBody(car.seat),
    extras: { data: 'seat', door_object: 'door_1', seat_type: 'driver', entry_points: 'entrance_1' },
  });
  node({ name: 'entrance_1', translation: toBody(car.entrance) });
  car.hull.forEach(({ centre, half }, index) => node({
    name: `hull_${index + 1}`, translation: toBody(centre), scale: half, extras: { data: 'collision', shape: 'box' },
  }));

  gltf.buffers = [{ byteLength: offset }];
  const json = Buffer.from(JSON.stringify(gltf));
  const jsonChunk = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const binary = Buffer.concat(chunks);
  const head = Buffer.alloc(20);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(28 + jsonChunk.length + binary.length, 8);
  head.writeUInt32LE(jsonChunk.length, 12);
  head.write('JSON', 16);
  const binaryHead = Buffer.alloc(8);
  binaryHead.writeUInt32LE(binary.length, 0);
  binaryHead.write('BIN\0', 4);
  return { bytes: Buffer.concat([head, jsonChunk, binaryHead, binary]), triangles: drawn };
}
