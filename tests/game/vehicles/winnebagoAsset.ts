import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

interface GltfNode { name?: string; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }
interface GltfAccessor { normalized?: boolean; bufferView: number; byteOffset?: number; componentType: number; count: number; type: 'SCALAR' | 'VEC3' | 'VEC4' }
interface GltfJson {
  scenes: { nodes: number[] }[];
  nodes: GltfNode[];
  accessors: GltfAccessor[];
  bufferViews: { extensions: { EXT_meshopt_compression: { byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: string; filter?: string } } }[];
  animations: { name?: string; channels: { sampler: number; target: { node: number; path: string } }[]; samplers: { input: number; output: number }[] }[];
}

await MeshoptDecoder.ready;

const SIZES = { SCALAR: 1, VEC3: 3, VEC4: 4 } as const;

/**
 * The shipped Winnebago GLB's node tree and clip, without its meshes.
 *
 * What the vehicle code reads by name is the hierarchy, each node's transform and the clip's
 * keyframes. Reading those keeps these tests on the real asset, so one swapped for a model with
 * other node names fails here and not in the game.
 *
 * Named as GLTFLoader names things: a unique `name` to bind tracks by, and the file's own
 * name, which several nodes share, in `userData.name`.
 */
export function loadWinnebagoSkeleton(): THREE.Group {
  const bytes = readFileSync(resolve(process.cwd(), 'src/assets/models/vehicles/winnebago.glb'));
  const jsonLength = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as GltfJson;
  const bin = bytes.subarray(20 + jsonLength + 8);

  const read = (index: number): number[] => {
    const accessor = json.accessors[index];
    const isShort = accessor.componentType === 5122 && accessor.normalized;
    if (!isShort && accessor.componentType !== 5126) throw new Error('winnebago test asset: keyframes are neither floats nor normalized shorts');
    const { byteOffset = 0, byteLength, byteStride, count, mode, filter } = json.bufferViews[accessor.bufferView].extensions.EXT_meshopt_compression;
    const decoded = new Uint8Array(count * byteStride);
    MeshoptDecoder.decodeGltfBuffer(decoded, count, byteStride, bin.subarray(byteOffset, byteOffset + byteLength), mode, filter);
    const view = new DataView(decoded.buffer);
    const size = SIZES[accessor.type];
    const values: number[] = [];
    for (let item = 0; item < accessor.count; item += 1) {
      const start = (accessor.byteOffset ?? 0) + item * byteStride;
      for (let part = 0; part < size; part += 1) {
        values.push(isShort ? Math.max(-1, view.getInt16(start + part * 2, true) / 32767) : view.getFloat32(start + part * 4, true));
      }
    }
    return values;
  };

  const objects = json.nodes.map((node, index) => {
    const object = new THREE.Object3D();
    object.name = `node_${index}`;
    object.userData.name = node.name ?? '';
    if (node.translation) object.position.fromArray(node.translation);
    if (node.rotation) object.quaternion.fromArray(node.rotation);
    if (node.scale) object.scale.fromArray(node.scale);
    return object;
  });
  json.nodes.forEach((node, index) => { for (const child of node.children ?? []) objects[index].add(objects[child]); });

  const scene = new THREE.Group();
  for (const root of json.scenes[0].nodes) scene.add(objects[root]);
  scene.animations = json.animations.map((animation) => new THREE.AnimationClip(animation.name, undefined, animation.channels.map((channel) => {
    const sampler = animation.samplers[channel.sampler];
    const name = `${objects[channel.target.node].name}.${channel.target.path === 'rotation' ? 'quaternion' : 'position'}`;
    return channel.target.path === 'rotation'
      ? new THREE.QuaternionKeyframeTrack(name, read(sampler.input), read(sampler.output))
      : new THREE.VectorKeyframeTrack(name, read(sampler.input), read(sampler.output));
  })));
  return scene;
}
