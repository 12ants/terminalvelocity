#!/usr/bin/env node
/**
 * Recompresses a GLB for the wire: what made the boxman 757 KB to 318 KB and the gta
 * vehicles about a fifth of their size (docs/logs/2026-11-29-performance-default.md).
 *
 * Vercel sends GLBs with Brotli (checked 2026-12-27); a host that does not sends the file as it
 * is. Every step leaves the node tree exactly as it was,
 * because the game reads it: the vehicles' seats, entrances and colliders are empty nodes
 * found by name and extras, and a collider's size is its node's scale
 * (gtaVehicleModel.ts). So, no quantization (it rewrites node transforms), no joining or
 * flattening, and no pruning of empty leaves:
 *
 * - identical accessors, textures and materials merged;
 * - animation keyframes a straight line already passes through dropped (resample);
 * - textures re-encoded as WebP (EXT_texture_webp, which GLTFLoader reads natively);
 * - geometry and animation compressed with meshopt's filters (EXT_meshopt_compression,
 *   decoded by gltfLoaders.ts' MeshoptDecoder): float data stays float, normals to
 *   8-bit octahedral, rotations to 16-bit.
 *
 * A Draco-compressed model is read and written without it: the game has no Draco decoder
 * (gltfLoaders.ts). Compare each with the original, both under Brotli, before keeping it, since
 * hosts do compress GLBs now and meshopt can make a small model larger there (the horse).
 *
 * It refuses a model that already uses EXT_meshopt_compression: compressing again would
 * compound the loss. Recompress from the original in git history instead.
 *
 * The glTF-Transform packages are not a dependency of the project (sharp is native); install
 * them anywhere and point --tools at that directory:
 *
 *   mkdir -p /tmp/gltf-tools && cd /tmp/gltf-tools && echo '{}' > package.json
 *   pnpm add @gltf-transform/core@4.5.1 @gltf-transform/extensions@4.5.1 \
 *     @gltf-transform/functions@4.5.1 meshoptimizer@1.3.0 sharp@0.35.6 draco3dgltf@1.5.9
 *   node scripts/compress-models.mjs --tools /tmp/gltf-tools in.glb out.glb
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function usage() {
  return 'Usage: node scripts/compress-models.mjs --tools <dir> [--webp-quality 88] <input.glb> <output.glb>';
}

const argv = process.argv.slice(2);
let tools = null;
let quality = 88;
const files = [];
for (let index = 0; index < argv.length; index += 1) {
  const arg = argv[index];
  if (arg === '--tools') tools = argv[++index];
  else if (arg === '--webp-quality') quality = Number(argv[++index]);
  else if (arg === '--help' || arg === '-h') {
    console.log(usage());
    process.exit(0);
  } else files.push(arg);
}
if (!tools || files.length !== 2 || !(quality > 0 && quality <= 100)) {
  console.error(usage());
  process.exit(1);
}

const toolsRequire = createRequire(resolve(tools, 'package.json'));
const load = (name) => import(pathToFileURL(toolsRequire.resolve(name)).href);
const { NodeIO, PropertyType } = await load('@gltf-transform/core');
const { ALL_EXTENSIONS, EXTMeshoptCompression } = await load('@gltf-transform/extensions');
const { dedup, prune, resample, textureCompress } = await load('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder } = await load('meshoptimizer');
const sharp = (await load('sharp')).default;
const draco3d = (await load('draco3dgltf')).default;

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder, 'draco3d.decoder': await draco3d.createDecoderModule() });

const [input, output] = files;
const document = await io.read(input);
if (document.getRoot().listExtensionsUsed().some((extension) => extension.extensionName === 'EXT_meshopt_compression')) {
  console.error(`${input} is already meshopt-compressed; compress the original instead.`);
  process.exit(1);
}

for (const extension of document.getRoot().listExtensionsUsed()) {
  if (extension.extensionName === 'KHR_draco_mesh_compression') extension.dispose();
}

const nodeTree = () => JSON.stringify(document.getRoot().listNodes().map((node) => [
  node.getName(), node.getExtras(), node.listChildren().length, !!node.getMesh(), !!node.getSkin(),
]));
const before = nodeTree();
await document.transform(
  dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE, PropertyType.MATERIAL] }),
  resample({ tolerance: 1e-4 }),
  prune({
    propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE, PropertyType.BUFFER, PropertyType.SAMPLER],
    keepLeaves: true,
    keepAttributes: true,
    keepIndices: true,
    keepExtras: true,
  }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', quality }),
);
document.createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
if (nodeTree() !== before) {
  console.error('The node tree changed; nothing written.');
  process.exit(1);
}
await io.write(output, document);
console.log(`${input} -> ${output}`);
