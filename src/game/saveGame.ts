/**
 * Save slots: a few named snapshots of a game the player can go back to, alongside the
 * progress the game already keeps on its own (the story, the stamina and how the places
 * were left, each under its own key, written as it changes).
 *
 * That running progress is one line of play: it only ever moves forward, and NEW GAME
 * erases it. A slot is a copy of it taken on purpose, plus the two things the running
 * progress does not keep: where the player was and the time of day. Loading a slot copies
 * it back over the running progress and reloads the page, so the story engine and the
 * stamina items start from it exactly as they start from any other save, through the code
 * paths that already read them, rather than through a second way of swapping them in
 * mid-session that every consumer of that state would have to know about.
 *
 * The place goes over the reload in RESUME_STORAGE_KEY, read once at startup: the start
 * screen is skipped and the player is put off the opening bus and down at the place.
 * A jump to somewhere far away goes over its reload the same way (writeResume), with the
 * vehicle to arrive in, and the place it leaves decides the origin the next page plays
 * from (worldOrigin.ts).
 *
 * The autosave is one more slot, under its own key, that the game writes by itself: on a
 * timer while playing and as the page is hidden or closed, so a closed tab or a crash
 * costs at most a minute of where the player was. It holds the same SavedGame as a slot
 * and loads through the same prepareLoad, but the player cannot save into it, and it never
 * touches the manual slots: a slot is a save kept on purpose, and a timer that overwrote
 * one would lose exactly what the player meant to come back to.
 */
import type { LngLat } from '@/world/types';
import { GTA_VEHICLE_KINDS, type GtaVehicleKind } from '@/game/vehicles/gtaVehicleCatalog';
import { STORY_ENGINE_STORAGE_KEY, type QuestLogEntry, type SerializedStoryEngine } from '@/story/storyEngine';
import {
  normalizeStaminaSave, saveStaminaSave, type StaminaSave, type StaminaSaveScope,
} from '@/game/player/staminaSave';
import { normalizePlaceSave, placeSaveScope, savePlaceSave, type StoredPlaceSave } from '@/game/places/placeSave';
import { normalizeInventory, saveInventory } from '@/game/inventory/inventorySave';
import { newRvStore, normalizeRvStore, saveRvStore } from '@/game/inventory/rvStore';
import { newGameInventory, type Inventory } from '@/game/inventory/inventory';

/** Registered with TERMINALVELOCITY_STORAGE_KEYS in resetGame.ts. NEW GAME keeps it: a slot is what
 * a player saved to come back to, and starting over is no reason to lose it. */
export const SAVE_SLOTS_STORAGE_KEY = 'terminalvelocity.saves.v1';
/** The place to resume at after a load's reload. Read and removed at startup. */
export const RESUME_STORAGE_KEY = 'terminalvelocity.resume.v1';

export const SAVE_SLOT_COUNT = 3;

/** Registered with TERMINALVELOCITY_STORAGE_KEYS in resetGame.ts. NEW GAME keeps it, as it
 * keeps the slots: NEW GAME asks nothing first, so the autosave of the game it erased is
 * the way back from a press made by mistake, until the new game's first autosave. */
export const AUTOSAVE_STORAGE_KEY = 'terminalvelocity.autosave.v1';
/** How often the game autosaves while playing. A save is one synchronous localStorage
 * write of a few kilobytes, so a minute keeps it rare without making a crash costly; the
 * write on leaving the page covers the ordinary way a session ends. */
export const AUTOSAVE_INTERVAL_MS = 60_000;

export interface SavedGame {
  /** Epoch milliseconds, shown on the slot so a player can tell their saves apart. */
  savedAt: number;
  /** The area name the HUD showed at the save, if it showed one. */
  area: string | null;
  place: LngLat;
  timeOfDay: number;
  story: SerializedStoryEngine;
  /** Stored with the scope it was written in (see staminaSave.ts), so a slot saved under
   * another origin loses its collected items rather than marking arbitrary squares. */
  stamina: StaminaSave & StaminaSaveScope;
  /** How the places were left (placeSave.ts), with the origin their ids are measured from.
   * A slot saved before places were remembered loads with every place as found. */
  places: StoredPlaceSave;
  /** What was carried (inventorySave.ts). A slot saved before inventories loads with the
   * new-game inventory, the crowbar, rather than keeping whatever the game being left had. */
  inventory: Inventory;
  /** What was in the RV's locker (rvStore.ts). A slot saved before there was one loads with
   * the locker as it is found. */
  rvStore: Inventory;
}

export interface Resume {
  place: LngLat;
  timeOfDay: number;
  /** The vehicle to arrive in, parked there and boarded; on foot without one. */
  vehicle?: GtaVehicleKind;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const stringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

function normalizePlace(value: unknown): LngLat | null {
  if (!isRecord(value)) return null;
  const { lng, lat } = value;
  if (!isFiniteNumber(lng) || !isFiniteNumber(lat)) return null;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return null;
  return { lng, lat };
}

function normalizeTimeOfDay(value: unknown): number | null {
  return isFiniteNumber(value) && value >= 0 && value < 24 ? value : null;
}

function normalizeQuestLog(value: unknown): QuestLogEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: QuestLogEntry[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const { projectId, beatId, title, description, at } = item;
    if (typeof projectId !== 'string' || typeof beatId !== 'string' || typeof title !== 'string' || !isFiniteNumber(at)) continue;
    entries.push({ projectId, beatId, title, at, ...(typeof description === 'string' ? { description } : {}) });
  }
  return entries;
}

/** A slot as read back from storage, or null for anything that is not a whole one: a slot
 * missing its place or clock cannot be resumed, and is shown as empty rather than half-loaded. */
export function normalizeSavedGame(raw: unknown, scope: StaminaSaveScope): SavedGame | null {
  if (!isRecord(raw)) return null;
  const place = normalizePlace(raw.place);
  const timeOfDay = normalizeTimeOfDay(raw.timeOfDay);
  if (!place || timeOfDay === null || !isFiniteNumber(raw.savedAt)) return null;
  const story = isRecord(raw.story) ? raw.story : {};
  return {
    savedAt: raw.savedAt,
    area: typeof raw.area === 'string' ? raw.area : null,
    place,
    timeOfDay,
    story: {
      flags: stringArray(story.flags),
      fired: stringArray(story.fired),
      questLog: normalizeQuestLog(story.questLog),
    },
    stamina: { ...normalizeStaminaSave(raw.stamina, scope), ...scope },
    places: { origin: scope.origin, places: normalizePlaceSave(raw.places, placeSaveScope(scope.origin)) },
    inventory: raw.inventory === undefined ? newGameInventory() : normalizeInventory(raw.inventory),
    rvStore: raw.rvStore === undefined ? newRvStore() : normalizeRvStore(raw.rvStore),
  };
}

/** Every slot, null where empty. Never throws: a broken storage shows every slot empty. */
export function loadSaveSlots(storage: Pick<Storage, 'getItem'>, scope: StaminaSaveScope): Array<SavedGame | null> {
  const slots: Array<SavedGame | null> = Array.from({ length: SAVE_SLOT_COUNT }, () => null);
  try {
    const raw = storage.getItem(SAVE_SLOTS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!Array.isArray(parsed)) return slots;
    for (let index = 0; index < SAVE_SLOT_COUNT; index += 1) slots[index] = normalizeSavedGame(parsed[index], scope);
  } catch {
    // Fall through with the slots empty.
  }
  return slots;
}

/** Writes one slot, keeping the others. Returns whether it was written: unlike the
 * running progress, a save the player asked for has to say when it did not happen. */
export function writeSaveSlot(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  scope: StaminaSaveScope,
  index: number,
  game: SavedGame,
): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= SAVE_SLOT_COUNT) return false;
  const slots = loadSaveSlots(storage, scope);
  slots[index] = game;
  try {
    storage.setItem(SAVE_SLOTS_STORAGE_KEY, JSON.stringify(slots));
    return true;
  } catch {
    return false;
  }
}

/** The autosave, or null when there is none or it is not a whole save. Never throws. */
export function loadAutosave(storage: Pick<Storage, 'getItem'>, scope: StaminaSaveScope): SavedGame | null {
  try {
    const raw = storage.getItem(AUTOSAVE_STORAGE_KEY);
    return raw ? normalizeSavedGame(JSON.parse(raw), scope) : null;
  } catch {
    return null;
  }
}

/** Writes the autosave. Returns whether it was written; the caller does not tell the
 * player, since nobody asked for this save, but it keeps showing the last one that was. */
export function writeAutosave(storage: Pick<Storage, 'setItem'>, game: SavedGame): boolean {
  try {
    storage.setItem(AUTOSAVE_STORAGE_KEY, JSON.stringify(game));
    return true;
  } catch {
    return false;
  }
}

/**
 * Puts a slot back as the running progress and leaves the place to resume at, for the
 * reload that follows. Returns false, having changed nothing, when storage refuses the
 * story; the caller then does not reload and reports it, rather than restarting onto a
 * game that is neither the save nor the one being played.
 */
export function prepareLoad(storage: Pick<Storage, 'setItem'>, scope: StaminaSaveScope, game: SavedGame): boolean {
  try {
    storage.setItem(STORY_ENGINE_STORAGE_KEY, JSON.stringify(game.story));
  } catch {
    return false;
  }
  // Past the story, a failed write still leaves most of a load: without the place it
  // starts at the start screen, and saveStaminaSave swallows its own failure as the
  // running save does.
  // As above, a resume that is not written still leaves most of a load.
  writeResume(storage, { place: game.place, timeOfDay: game.timeOfDay });
  saveStaminaSave(storage, scope, { max: game.stamina.max, collected: game.stamina.collected });
  savePlaceSave(storage, placeSaveScope(scope.origin), game.places.places);
  saveInventory(storage, game.inventory);
  saveRvStore(storage, game.rvStore);
  return true;
}

/** Leaves a place to resume at for the reload that follows. Returns whether it was
 * written: a far jump that could not leave one would reload the player back home. */
export function writeResume(storage: Pick<Storage, 'setItem'>, resume: Resume): boolean {
  try {
    storage.setItem(RESUME_STORAGE_KEY, JSON.stringify(resume));
    return true;
  } catch {
    return false;
  }
}

const isVehicleKind = (value: unknown): value is GtaVehicleKind =>
  // The street's cars are off the spawn menu's list, and are what DRIVE hands out.
  value === 'traffic' || (GTA_VEHICLE_KINDS as readonly unknown[]).includes(value);

/** The vehicle a resume names. The sedan is gone since 2026-12-28: a page that left in one
 * arrives in one of the street's cars. */
function resumeVehicle(value: unknown): GtaVehicleKind | null {
  if (value === 'sedan') return 'traffic';
  return isVehicleKind(value) ? value : null;
}

export function normalizeResume(raw: unknown): Resume | null {
  if (!isRecord(raw)) return null;
  const place = normalizePlace(raw.place);
  const timeOfDay = normalizeTimeOfDay(raw.timeOfDay);
  if (!place || timeOfDay === null) return null;
  const vehicle = resumeVehicle(raw.vehicle);
  return vehicle ? { place, timeOfDay, vehicle } : { place, timeOfDay };
}

/** The place a load left to resume at, or null. Only read: React may run a state
 * initializer twice, so the removal is its own call, clearResume, made once the app has
 * mounted. */
export function readResume(storage: Pick<Storage, 'getItem'>): Resume | null {
  try {
    const raw = storage.getItem(RESUME_STORAGE_KEY);
    return raw ? normalizeResume(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Removes the resume, so a reload after this one starts at the start screen as usual
 * rather than resuming the same load again. */
export function clearResume(storage: Pick<Storage, 'removeItem'>): void {
  try {
    storage.removeItem(RESUME_STORAGE_KEY);
  } catch {
    // A resume that cannot be removed is resumed again on the next reload, which is the
    // place the player loaded: not worth more than this.
  }
}
