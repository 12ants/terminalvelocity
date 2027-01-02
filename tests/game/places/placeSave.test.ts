import { describe, expect, it } from 'vitest';
import {
  loadPlaceSave, MAX_SAVED_PLACES, normalizePlaceSave, PLACE_SAVE_STORAGE_KEY, placeSaveScope, savePlaceSave,
} from '@/game/places/placeSave';
import { initialPlaceState, placeMemoryOf, pressSpot } from '@/game/places/placeState';
import { createPlaceLayer } from '@/game/places/placeLayer';
import { placeLayout } from '@/world/places/placeLayout';
import { rectToWorld } from '@/world/places/placeRect';
import type { WorldPlace } from '@/world/types';

const scope = placeSaveScope({ lng: 18.176857, lat: 59.309383 });

function memoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
}

const shop = { center: { x: 0, z: 0 }, angle: 0, halfWidth: 7, halfDepth: 5 };
const station: WorldPlace = {
  id: 'place:fuel:0:0', kind: 'fuel', use: 'fuel', shop, height: 4.5, buildingId: 'b',
  canopy: { center: rectToWorld(shop, 0, 12.5), angle: 0, halfWidth: 8, halfDepth: 4.5 },
};

describe('placeSave', () => {
  it('reads back what it wrote', () => {
    const storage = memoryStorage();
    const places = { 'place:fuel:-21:-304': { door: 1, power: true, searched: ['fridge', 'shelves:2', 'pump:0:-1'], found: true } };
    savePlaceSave(storage, scope, places);
    expect(loadPlaceSave(storage, scope)).toEqual(places);
  });

  it('drops a save of another origin, and anything not named as the game names it', () => {
    expect(normalizePlaceSave({ origin: { lng: 2.35, lat: 48.85 }, places: { 'place:fuel:0:0': { door: 1 } } }, scope)).toEqual({});
    const save = normalizePlaceSave({
      origin: scope.origin,
      places: {
        'place:fuel:3:4': { door: 7, power: 'yes', searched: ['fridge', 'fridge', '<script>', 42], found: 1 },
        'building:9': { door: 1 },
        'place:shop:1:1': 'open',
      },
    }, scope);
    expect(save).toEqual({ 'place:fuel:3:4': { door: 1, power: false, searched: ['fridge'], found: false } });
  });

  it('keeps no more than its ceiling, and starts empty from a broken storage', () => {
    const places: Record<string, unknown> = {};
    for (let index = 0; index < MAX_SAVED_PLACES + 50; index += 1) places[`place:shop:${index}:0`] = { door: 0 };
    expect(Object.keys(normalizePlaceSave({ origin: scope.origin, places }, scope))).toHaveLength(MAX_SAVED_PLACES);
    expect(loadPlaceSave(memoryStorage({ [PLACE_SAVE_STORAGE_KEY]: '{not json' }), scope)).toEqual({});
    expect(loadPlaceSave({ getItem: () => { throw new Error('denied'); } }, scope)).toEqual({});
  });
});

describe('a place remembered', () => {
  const layout = placeLayout(station);

  it('is as it was left: the door, the searched spots, the find', () => {
    const state = initialPlaceState(station.id, layout);
    const fridge = layout.spots.find((spot) => spot.kind === 'fridge')!;
    expect(pressSpot(station.id, 'fuel', fridge, layout, state, 0, () => true).took).toEqual([{ item: 'energy-drink', count: 1 }]);
    const door = layout.spots.find((spot) => spot.kind === 'door')!;
    if (layout.door.state !== 'smashed') pressSpot(station.id, 'fuel', door, layout, state, 1, () => true);
    const memory = placeMemoryOf(state);
    const again = initialPlaceState(station.id, layout, JSON.parse(JSON.stringify(memory)));
    expect(again.found).toBe(true);
    expect(again.doorTo).toBe(state.doorTo);
    expect(pressSpot(station.id, 'fuel', fridge, layout, again, 2, () => true)).toEqual({ line: 'Nothing else here.', took: [] });
  });

  it('is written by the layer when E changes it, and read when it is first met', () => {
    const written = new Map<string, ReturnType<typeof placeMemoryOf>>();
    const memory = { read: (id: string) => written.get(id), write: (id: string, value: ReturnType<typeof placeMemoryOf>) => { written.set(id, value); } };
    const first = createPlaceLayer(null, { budgetMs: Infinity, memory });
    const update = (layer: typeof first) => layer.update({ places: [station], t: 0, player: { x: 0, y: 0, z: 0 }, groundAt: () => 0, terrain: 'flat', night: 1 });
    update(first);
    update(first);
    const fridge = first.spotAt(...(() => {
      const spot = layout.spots.find((candidate) => candidate.kind === 'fridge')!;
      const at = rectToWorld(shop, spot.x, spot.z);
      return [at.x, 0.12, at.z, 0] as const;
    })());
    expect(fridge?.prompt).toBe('E · OPEN THE FRIDGE');
    expect(first.use(fridge!, 0, () => true).took).toHaveLength(1);
    expect(written.get(station.id)?.found).toBe(true);
    first.dispose();
    // A new session, from what was written.
    const second = createPlaceLayer(null, { budgetMs: Infinity, memory });
    update(second);
    update(second);
    expect(second.use(fridge!, 0, () => true).took).toEqual([]);
    second.dispose();
  });
});
