/// <reference lib="webworker" />

import type { WorldData } from '@/world/types';
import { clipBuildingsToArea, normalizeMapLibreFeatures } from './maplibreNormalize';
import { decodeVectorTile } from './vectorTileDecoder';
import type { VectorTileDecodeRequest, VectorTileDecodeResponse } from './vectorTileDecodeProtocol';

const scope = self as DedicatedWorkerGlobalScope;
const textDecoder = new TextDecoder();

scope.onmessage = ({ data }: MessageEvent<VectorTileDecodeRequest>) => {
  let response: VectorTileDecodeResponse;
  try {
    if (data.kind === 'normalize') {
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
  scope.postMessage(response);
};
