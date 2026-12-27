import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/** A GLTFLoader wired to the meshopt decoder the models are compressed with
 * (EXT_meshopt_compression, see scripts/compress-models.mjs), a module singleton with its WASM
 * inlined: nothing to fetch. No Draco: one model of 51 used it, and the decoder was five files
 * and 1.3 MB of every build. compress-models.mjs turns a Draco model into a meshopt one. */
export function gltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}
