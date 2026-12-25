/**
 * What the decode worker does with its messages (vectorTileDecodeProtocol.ts), apart from the
 * worker itself (vectorTileDecode.worker.ts) so it can be run in a test.
 */
import { unpackArea } from './areaPacking';
import { createDecodedTileCache } from './decodedTiles';
import type { TileCounts, VectorTileDecodeRequest, VectorTileDecodeResponse } from './vectorTileDecodeProtocol';
import { splitWorld, type WorldPart } from './worldParts';

type Normalizer = Pick<typeof import('./maplibreNormalize'), 'clipBuildingsToArea' | 'normalizeMapLibreFeatures'>;

export function createDecodeHandler(
  post: (response: VectorTileDecodeResponse) => void,
  normalizer: Promise<Normalizer>,
): (request: VectorTileDecodeRequest) => void {
  const tiles = createDecodedTileCache();
  const textDecoder = new TextDecoder();
  /** Parts waiting to be asked for, by request. */
  const waiting = new Map<number, WorldPart[]>();

  const fail = (id: number, error: unknown) => post({ id, ok: false, error: error instanceof Error ? error.message : String(error) });

  const answer = (id: number, world: object, whole = false, counts?: TileCounts) => {
    const { head, parts } = whole ? { head: world as Record<string, unknown>, parts: [] } : splitWorld(world);
    if (parts.length) waiting.set(id, parts);
    post({ id, ok: true, head, parts: parts.length, ...(counts ? { tiles: counts } : {}) });
  };

  const normalize = (
    { id, tiles: asked, origin, clipArea, whole }: Extract<VectorTileDecodeRequest, { kind: 'normalize' }>,
    { clipBuildingsToArea, normalizeMapLibreFeatures }: Normalizer,
  ) => {
    const { features, decoded, failed } = tiles.featuresOf(asked);
    let world = normalizeMapLibreFeatures(features, origin);
    if (clipArea) {
      const buildings = clipBuildingsToArea(world.buildings, clipArea);
      const kept = new Set(buildings.flatMap((building) => (building.place ? [building.id] : [])));
      world = { ...world, buildings, places: world.places?.filter((place) => kept.has(place.buildingId)) };
    }
    answer(id, world, whole, { decoded, failed });
  };

  return (request) => {
    const { id } = request;
    if (request.kind === 'drop') {
      waiting.delete(id);
      return;
    }
    if (request.kind === 'next') {
      const parts = waiting.get(id);
      const part = parts?.shift();
      if (!parts || !part) return;
      if (!parts.length) waiting.delete(id);
      post({ id, ok: true, part });
      return;
    }
    if (request.kind === 'parseAreaJson') {
      try {
        answer(id, unpackArea(JSON.parse(textDecoder.decode(request.bytes)) as object), request.whole);
      } catch (error) {
        fail(id, error);
      }
      return;
    }
    normalizer.then((loaded) => normalize(request, loaded)).catch((error: unknown) => fail(id, error));
  };
}
