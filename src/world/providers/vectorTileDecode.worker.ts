/// <reference lib="webworker" />

import type { WorldData } from '@/world/types';
import { decodeVectorTile } from './vectorTileDecoder';
import type { VectorTileDecodeRequest, VectorTileDecodeResponse } from './vectorTileDecodeProtocol';

const scope = self as DedicatedWorkerGlobalScope;
const textDecoder = new TextDecoder();

// Imported after the handler is in place rather than statically, as the surface planner's
// worker does: the normalizer joins landuse with Clipper, which is WebAssembly instantiated
// by a top-level await, and a module worker takes messages from the moment that await
// starts. One that arrived before a handler existed was dropped, its load never answered,
// and the game sat on the loading curtain at 0% (two loads in three, under SwiftShader).
const normalizer = import('./maplibreNormalize');

scope.onmessage = ({ data }: MessageEvent<VectorTileDecodeRequest>) => {
  if (data.kind === 'normalize') {
    void normalizer.then(
      ({ clipBuildingsToArea, normalizeMapLibreFeatures }) => scope.postMessage(answer(data, { clipBuildingsToArea, normalizeMapLibreFeatures })),
      (error: unknown) => scope.postMessage({ id: data.id, ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    return;
  }
  scope.postMessage(answer(data, null));
};

type Normalizer = Pick<typeof import('./maplibreNormalize'), 'clipBuildingsToArea' | 'normalizeMapLibreFeatures'>;

function answer(data: VectorTileDecodeRequest, normalizer: Normalizer | null): VectorTileDecodeResponse {
  let response: VectorTileDecodeResponse;
  try {
    if (data.kind === 'normalize') {
      if (!normalizer) throw new Error('normalize asked without the normalizer');
      const { clipBuildingsToArea, normalizeMapLibreFeatures } = normalizer;
      const normalized = normalizeMapLibreFeatures(data.features, data.origin);
      if (data.clipArea) {
        const buildings = clipBuildingsToArea(normalized.buildings, data.clipArea);
        const kept = new Set(buildings.flatMap((building) => (building.place ? [building.id] : [])));
        response = {
          id: data.id,
          ok: true,
          normalized: {
            ...normalized,
            buildings,
            places: normalized.places?.filter((place) => kept.has(place.buildingId)),
          },
        };
      } else {
        response = { id: data.id, ok: true, normalized };
      }
    } else if (data.kind === 'parseAreaJson') {
      const areaData = JSON.parse(textDecoder.decode(data.bytes)) as WorldData;
      response = { id: data.id, ok: true, areaData };
    } else {
      response = { id: data.id, ok: true, features: decodeVectorTile(data.key, data.bytes) };
    }
  } catch (error) {
    response = {
      id: data.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  return response;
}
