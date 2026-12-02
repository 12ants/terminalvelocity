import type { ChunkKey, LngLat, WorldData } from '@/world/types';
import type { BuildingClipArea } from './maplibreNormalize';
import type { MapLibreFeature } from './vectorTileDecoder';

export type VectorTileDecodeRequest =
  | {
    kind?: 'decode';
    id: number;
    key: ChunkKey;
    bytes: ArrayBuffer;
  }
  | {
    kind: 'normalize';
    id: number;
    features: MapLibreFeature[];
    origin: LngLat;
    clipArea?: BuildingClipArea;
  }
  | {
    kind: 'parseAreaJson';
    id: number;
    bytes: ArrayBuffer;
  };

export type VectorTileDecodeResponse =
  | { id: number; ok: true; features: MapLibreFeature[] }
  | { id: number; ok: true; normalized: Omit<WorldData, 'source'> }
  | { id: number; ok: true; areaData: WorldData }
  | { id: number; ok: false; error: string };
