import type { LngLat } from '@/world/types';
import type { TileBytes } from './decodedTiles';
import type { BuildingClipArea } from './maplibreNormalize';
import type { WorldPart } from './worldParts';

export type VectorTileDecodeRequest =
  | {
    kind: 'normalize';
    id: number;
    tiles: TileBytes[];
    origin: LngLat;
    clipArea?: BuildingClipArea;
    whole?: boolean;
  }
  | {
    kind: 'parseAreaJson';
    id: number;
    bytes: ArrayBuffer;
    /** Answered in one piece: a head with everything in it and no parts. */
    whole?: boolean;
  }
  /** The last part is in: send the next. Asked for one at a time, so they never pile up into
   * the one long task they were split out of. */
  | { kind: 'next'; id: number }
  /** Nobody wants the parts left. */
  | { kind: 'drop'; id: number };

/** What a normalize had to decode for it (decodedTiles.ts). */
export interface TileCounts {
  decoded: number;
  failed: number;
}

/** Either answer is a WorldData: its head first, then `parts` parts (worldParts.ts). */
export type VectorTileDecodeResponse =
  | { id: number; ok: true; head: Record<string, unknown>; parts: number; tiles?: TileCounts }
  | { id: number; ok: true; part: WorldPart }
  | { id: number; ok: false; error: string };
