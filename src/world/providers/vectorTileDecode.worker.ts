/// <reference lib="webworker" />

import type { VectorTileDecodeRequest } from './vectorTileDecodeProtocol';
import { createDecodeHandler } from './vectorTileDecodeHandler';

const scope = self as DedicatedWorkerGlobalScope;

// Imported after the handler is in place rather than statically, as the surface planner's
// worker does: the normalizer joins landuse with Clipper, which is WebAssembly instantiated
// by a top-level await, and a module worker takes messages from the moment that await
// starts. One that arrived before a handler existed was dropped, its load never answered,
// and the game sat on the loading curtain at 0% (two loads in three, under SwiftShader).
const normalizer = import('./maplibreNormalize');

const handle = createDecodeHandler((response) => scope.postMessage(response), normalizer);
scope.onmessage = ({ data }: MessageEvent<VectorTileDecodeRequest>) => handle(data);
