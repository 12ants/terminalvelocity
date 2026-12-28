#!/usr/bin/env node
/**
 * Turns pictures into KTX2 (Basis ETC1S), which stays compressed on the graphics chip: 4 bits a
 * pixel instead of 32. A WebP or JPEG is small on the wire alone, and is unpacked whole there.
 *
 *   mkdir -p /tmp/ktx-tools && cd /tmp/ktx-tools && echo '{}' > package.json && pnpm add ktx2-encoder@0.6.0
 *   node scripts/compress-textures.mjs --tools /tmp/ktx-tools --posters
 *   node scripts/compress-textures.mjs --tools /tmp/ktx-tools in.glb out.glb
 *
 * --posters packs src/assets/ads/*.jpg into the boards' atlas (src/world/props/adPosters.ts).
 *
 * A GLB is edited in place of its bytes, not read and written: its geometry is meshopt's with
 * filters, and a second pass would lose a little more. Only the large, smoothly filtered sheets
 * are changed. A small pixel-art sheet is drawn with hard texels, where ETC's blocks show, and
 * saves next to nothing; the 90s cars' are painted over on a canvas (carPaint.ts), which cannot
 * read a compressed picture.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const LEAST_SIDE = 512;
const NEAREST = 9728;
const ADS = 'src/assets/ads';
/** In atlas order, as in adPosters.ts, and its layout. */
const POSTERS = [
  'brainol', 'clonify', 'pethuman', 'meatpop',
  'dreamfeed', 'smilex', 'memorase', 'infinitee',
  'sleepno', 'syncco', 'screamo', 'walkmax',
  'parkbot', 'fikazine',
];
const [COLUMNS, ROWS, WIDTH, HEIGHT, PADDING] = [4, 4, 384, 512, 8];

const argv = process.argv.slice(2);
const at = argv.indexOf('--tools');
const tools = at < 0 ? null : argv.splice(at, 2)[1];
const posters = argv[0] === '--posters';
if (!tools || (posters ? argv.length !== 1 : argv.length !== 2)) {
  console.error('Usage: node scripts/compress-textures.mjs --tools <dir> (--posters | <input.glb> <output.glb>)');
  process.exit(1);
}
const { encodeToKTX2 } = await import(pathToFileURL(resolve(tools, 'node_modules/ktx2-encoder/dist/node/index.js')).href);

const imageDecoder = async (bytes) => {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
const encode = async (bytes, color) => Buffer.from(await encodeToKTX2(new Uint8Array(bytes), {
  isUASTC: false, qualityLevel: 255, compressionLevel: 2, generateMipmap: true,
  isPerceptual: color, isSetKTX2SRGBTransferFunc: color, imageDecoder,
}));

if (posters) {
  const cells = await Promise.all(POSTERS.map(async (name, index) => ({
    input: await sharp(`${ADS}/${name}.jpg`).resize(WIDTH, HEIGHT, { fit: 'fill' }).png().toBuffer(),
    left: (index % COLUMNS) * (WIDTH + PADDING * 2) + PADDING,
    top: Math.floor(index / COLUMNS) * (HEIGHT + PADDING * 2) + PADDING,
  })));
  const atlas = await sharp({
    create: { width: COLUMNS * (WIDTH + PADDING * 2), height: ROWS * (HEIGHT + PADDING * 2), channels: 3, background: '#0d0d0e' },
  }).composite(cells).png().toBuffer();
  // Upside down: WebGL turns a picture over as it uploads it, but cannot a compressed one.
  const packed = await encode(await sharp(atlas).flip().png().toBuffer(), true);
  await writeFile(`${ADS}/atlas.ktx2`, packed);
  console.log(`${ADS}/atlas.ktx2: ${packed.length} bytes`);
  process.exit(0);
}

const [input, output] = argv;
const file = await readFile(input);
const jsonLength = file.readUInt32LE(12);
const gltf = JSON.parse(file.toString('utf8', 20, 20 + jsonLength));
const bin = file.subarray(20 + jsonLength + 8);
const materials = JSON.stringify((gltf.materials ?? []).map(({ pbrMetallicRoughness: pbr, normalTexture, occlusionTexture }) =>
  [pbr?.metallicRoughnessTexture?.index, normalTexture?.index, occlusionTexture?.index]));
const dataTextures = new Set(JSON.parse(materials).flat().filter((index) => index !== null));

const replaced = new Map();
for (const [index, texture] of (gltf.textures ?? []).entries()) {
  const image = texture.extensions?.EXT_texture_webp?.source ?? texture.source;
  const view = gltf.images[image]?.bufferView;
  if (view === undefined || gltf.samplers?.[texture.sampler]?.magFilter === NEAREST) continue;
  if (!replaced.has(view)) {
    const { byteOffset = 0, byteLength } = gltf.bufferViews[view];
    const bytes = bin.subarray(byteOffset, byteOffset + byteLength);
    const { width, height } = await sharp(bytes).metadata();
    // WebGL takes a compressed picture in blocks of four pixels.
    if (Math.max(width, height) < LEAST_SIDE || width % 4 || height % 4) continue;
    replaced.set(view, await encode(bytes, !dataTextures.has(index)));
    gltf.images[image].mimeType = 'image/ktx2';
  }
  delete texture.source;
  delete texture.extensions?.EXT_texture_webp;
  texture.extensions = { ...texture.extensions, KHR_texture_basisu: { source: image } };
}
if (!replaced.size) {
  console.log(`${input}: nothing to compress`);
  process.exit(0);
}
const lists = (name) => (gltf[name] ??= []);
lists('extensionsUsed').push('KHR_texture_basisu');
lists('extensionsRequired').push('KHR_texture_basisu');
if (!gltf.textures.some((texture) => texture.extensions?.EXT_texture_webp)) {
  for (const name of ['extensionsUsed', 'extensionsRequired']) gltf[name] = gltf[name].filter((entry) => entry !== 'EXT_texture_webp');
}

const chunks = [];
let length = 0;
const place = (bytes) => {
  const offset = length;
  const padding = -bytes.length & 3;
  chunks.push(bytes, Buffer.alloc(padding));
  length += bytes.length + padding;
  return offset;
};
for (const [index, view] of gltf.bufferViews.entries()) {
  // A meshopt view's own range is of a buffer that is not there: the extension has the real one.
  const real = view.extensions?.EXT_meshopt_compression ?? view;
  if (real.buffer !== 0) throw new Error(`buffer view ${index} is not in the file`);
  const bytes = replaced.get(index) ?? bin.subarray(real.byteOffset ?? 0, (real.byteOffset ?? 0) + real.byteLength);
  real.byteOffset = place(bytes);
  real.byteLength = bytes.length;
}
gltf.buffers[0].byteLength = length;
let json = Buffer.from(JSON.stringify(gltf));
json = Buffer.concat([json, Buffer.alloc(-json.length & 3, 0x20)]);
const header = Buffer.alloc(20);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(28 + json.length + length, 8);
header.writeUInt32LE(json.length, 12);
header.writeUInt32LE(0x4e4f534a, 16);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);
await writeFile(output, Buffer.concat([header, json, binHeader, ...chunks]));
console.log(`${input}: ${file.length} -> ${28 + json.length + length} bytes, ${replaced.size} pictures`);
