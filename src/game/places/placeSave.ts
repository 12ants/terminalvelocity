/**
 * What the game remembers of the places between sessions (placeLayer.ts): for each place
 * the player did something in, whether its door was left open, its lights on, which spots
 * were searched, and whether its one find was taken. Without it, a reload put every can of
 * energy drink back in its fridge.
 *
 * App owns the storage, as it does for the stamina save: it loads this at startup, hands it
 * to the runtime, and writes it back through a throttle as the player changes a place.
 *
 * ## Why the save is scoped to the origin
 *
 * A place's id is its shop's centre, rounded, in local metres (placeSites.ts, placeId), and
 * local metres are measured from the origin. A save written under another origin would
 * name other places, or none, so one that does not match is dropped whole, as the stamina
 * save is. Away from home App neither reads nor writes it: a trip abroad starts its places
 * as found and never costs the ones at home.
 */
import type { LngLat } from '@/world/types';

/** Registered with TERMINALVELOCITY_STORAGE_KEYS in resetGame.ts, so Reset clears it. */
export const PLACE_SAVE_STORAGE_KEY = 'terminalvelocity.places.v1';

/** Most places kept. Far more than a player walks into, and a ceiling on what a corrupt
 * or hostile save can make the game hold. */
export const MAX_SAVED_PLACES = 2_000;
/** Most spots kept per place: a supermarket has a few dozen. */
const MAX_SPOTS_PER_PLACE = 64;

/** What is remembered of one place. */
export interface PlaceMemory {
  /** Where its door was left: 0 shut to 1 open. */
  door: number;
  /** Whether its lights were left on. */
  power: boolean;
  /** The spots searched (PlaceSpot.id). */
  searched: readonly string[];
  /** Whether its one find was taken. */
  found: boolean;
}

/** Place id to what is remembered of it. */
export type PlaceSave = Readonly<Record<string, PlaceMemory>>;

export interface PlaceSaveScope {
  origin: LngLat;
}

/** The save as stored: with the origin its ids are measured from. A save slot keeps one. */
export interface StoredPlaceSave {
  origin: LngLat;
  places: PlaceSave;
}

export function placeSaveScope(origin: LngLat): PlaceSaveScope {
  return { origin: { lng: origin.lng, lat: origin.lat } };
}

/** What placeSites.ts names a place: its kind and its shop's rounded centre. */
const PLACE_ID = /^place:(fuel|shop|diner):-?\d{1,6}:-?\d{1,6}$/;
/** What placeLayout.ts names a spot: a word, and a number or two after it. */
const SPOT_ID = /^[a-z]{1,16}(:-?\d{1,3}){0,2}$/;

function normalizeMemory(raw: unknown): PlaceMemory | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const input = raw as Record<string, unknown>;
  const door = typeof input.door === 'number' && Number.isFinite(input.door) ? Math.min(1, Math.max(0, input.door)) : 0;
  const searched: string[] = [];
  if (Array.isArray(input.searched)) {
    for (const spot of input.searched) {
      if (searched.length >= MAX_SPOTS_PER_PLACE) break;
      if (typeof spot === 'string' && SPOT_ID.test(spot) && !searched.includes(spot)) searched.push(spot);
    }
  }
  return { door, power: input.power === true, searched, found: input.found === true };
}

/** Anything read back from storage, made safe: nothing for a save of another origin, and of
 * one from this origin only places and spots named as the game names them, each once, up
 * to MAX_SAVED_PLACES. */
export function normalizePlaceSave(raw: unknown, scope: PlaceSaveScope): PlaceSave {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const input = raw as Record<string, unknown>;
  const origin = input.origin as Record<string, unknown> | null | undefined;
  if (typeof origin !== 'object' || origin === null || origin.lng !== scope.origin.lng || origin.lat !== scope.origin.lat) return {};
  const places = input.places;
  if (typeof places !== 'object' || places === null || Array.isArray(places)) return {};
  const save: Record<string, PlaceMemory> = {};
  let count = 0;
  for (const [id, memory] of Object.entries(places)) {
    if (count >= MAX_SAVED_PLACES) break;
    if (!PLACE_ID.test(id)) continue;
    const normalized = normalizeMemory(memory);
    if (!normalized) continue;
    save[id] = normalized;
    count += 1;
  }
  return save;
}

/** The save for this scope, or none when there is none, it is not JSON, or storage itself
 * throws. Never throws: a broken save must leave the places as found, not stop the game. */
export function loadPlaceSave(storage: Pick<Storage, 'getItem'>, scope: PlaceSaveScope): PlaceSave {
  try {
    const stored = storage.getItem(PLACE_SAVE_STORAGE_KEY);
    return stored ? normalizePlaceSave(JSON.parse(stored), scope) : {};
  } catch {
    return {};
  }
}

export function savePlaceSave(storage: Pick<Storage, 'setItem'>, scope: PlaceSaveScope, places: PlaceSave): void {
  const stored: StoredPlaceSave = { origin: scope.origin, places };
  try {
    storage.setItem(PLACE_SAVE_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Best-effort, as the stamina save is: a full storage loses the save, not the session.
  }
}
