/**
 * Pictures that stay compressed on the graphics chip (KTX2, scripts/compress-textures.mjs):
 * an eighth of the memory of a WebP or JPEG, which is unpacked whole there, and nothing for the
 * main thread to unpack or shrink into mipmaps.
 *
 * One file serves every chip: a worker rewrites it into whichever format this one reads. That
 * rewriter is a quarter of a megabyte to download and some tens to run, so it is fetched with
 * the first such picture and let go again once none has come for a while.
 */
import type * as THREE from 'three';
import type { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';

const IDLE_MS = 10_000;

let renderer: THREE.WebGLRenderer | null = null;
let loader: Promise<KTX2Loader> | null = null;
let loading = 0;
let idle: ReturnType<typeof setTimeout> | undefined;

/** Which formats there are is the renderer's to say, so nothing loads before it is made. */
export function setKtx2Renderer(made: THREE.WebGLRenderer): void {
  renderer = made;
}

export async function loadKtx2(url: string): Promise<THREE.CompressedTexture> {
  if (!renderer) throw new Error('a KTX2 picture was asked for before there was a renderer');
  const asking = renderer;
  clearTimeout(idle);
  loading += 1;
  try {
    loader ??= import('three/examples/jsm/loaders/KTX2Loader.js').then(({ KTX2Loader: Loader }) =>
      // One worker, not four: each has the rewriter's memory to itself.
      new Loader().setWorkerLimit(1).detectSupport(asking));
    // A failed fetch is not kept: the next picture tries again.
    loader.catch(() => { loader = null; });
    return await (await loader).loadAsync(url);
  } finally {
    loading -= 1;
    if (!loading) {
      idle = setTimeout(() => {
        void loader?.then((done) => done.dispose(), () => {});
        loader = null;
      }, IDLE_MS);
    }
  }
}

/** The part of a KTX2Loader that GLTFLoader uses, without fetching it until a model has such a
 * picture. */
export const lazyKtx2Loader = {
  load(url: string, onLoad: (texture: THREE.CompressedTexture) => void, _progress?: unknown, onError?: (error: unknown) => void): void {
    loadKtx2(url).then(onLoad, onError);
  },
} as unknown as KTX2Loader;
