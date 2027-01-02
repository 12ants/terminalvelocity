/**
 * The reset/restart command: one place that knows every game-owned localStorage key,
 * so a "reset all settings" action never has to guess and never reaches for
 * `localStorage.clear()`, which would also take out whatever the browser or another
 * origin's tooling keeps alongside it.
 *
 * A key belongs here the moment something starts persisting it, not when the reset
 * command happens to get written — an unlisted key is a bug, not an intentional
 * survivor.
 */
import { RENDER_OPTIONS_STORAGE_KEY } from '@/world/render/renderOptions';
import { USER_SETTINGS_STORAGE_KEY } from './userSettings';
import { STORY_ENGINE_STORAGE_KEY } from '@/story/storyEngine';
import { STAMINA_SAVE_STORAGE_KEY } from '@/game/player/staminaSave';
import { PLACE_SAVE_STORAGE_KEY } from '@/game/places/placeSave';
import { INVENTORY_SAVE_STORAGE_KEY } from '@/game/inventory/inventorySave';
import { RV_STORE_STORAGE_KEY } from '@/game/inventory/rvStore';
import { AUTOSAVE_STORAGE_KEY, RESUME_STORAGE_KEY, SAVE_SLOTS_STORAGE_KEY } from './saveGame';

export const TERMINALVELOCITY_STORAGE_KEYS: readonly string[] = [
  RENDER_OPTIONS_STORAGE_KEY,
  USER_SETTINGS_STORAGE_KEY,
  STORY_ENGINE_STORAGE_KEY,
  STAMINA_SAVE_STORAGE_KEY,
  PLACE_SAVE_STORAGE_KEY,
  INVENTORY_SAVE_STORAGE_KEY,
  RV_STORE_STORAGE_KEY,
  SAVE_SLOTS_STORAGE_KEY,
  AUTOSAVE_STORAGE_KEY,
  RESUME_STORAGE_KEY,
];

/** Keys this app used to persist under but no longer does — kept here only so "reset
 * all settings" can still clean them off a returning player's storage. Not part of
 * TERMINALVELOCITY_STORAGE_KEYS because nothing reads these back; add a key here when you retire
 * one from that list, never when you add a new one. */
export const TERMINALVELOCITY_LEGACY_STORAGE_KEYS: readonly string[] = [
  'terminalvelocity:hud-visibility',
  // The dog companion's trust, retired with the dog on 2026-10-21.
  'terminalvelocity.dog.v1',
  // A first stamina save, on main for part of 2026-10-25 before staminaSave.ts replaced it.
  'terminalvelocity:stamina-progress',
];

/**
 * Removes every game-owned key and nothing else. Errors from an individual removal
 * (a full or disabled storage) are collected rather than thrown on the first one, so a
 * failing key does not stop the rest from going.
 */
export function resetTerminalVelocityStorage(storage: Pick<Storage, 'removeItem'>): { failed: string[] } {
  return removeKeys(storage, [...TERMINALVELOCITY_STORAGE_KEYS, ...TERMINALVELOCITY_LEGACY_STORAGE_KEYS]);
}

function removeKeys(storage: Pick<Storage, 'removeItem'>, keys: readonly string[]): { failed: string[] } {
  const failed: string[] = [];
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      failed.push(key);
    }
  }
  return { failed };
}

/**
 * The keys that hold the player's progress through the game rather than how they like to
 * play it: the start screen's NEW GAME erases these and keeps the settings, render options
 * and camera dials, which a player starting over has no reason to set again. The save
 * slots stay too (saveGame.ts): they are what a player kept on purpose to come back to; so
 * does the autosave, the way back from a NEW GAME pressed by mistake.
 */
export const TERMINALVELOCITY_PROGRESS_STORAGE_KEYS: readonly string[] = [
  STORY_ENGINE_STORAGE_KEY,
  STAMINA_SAVE_STORAGE_KEY,
  PLACE_SAVE_STORAGE_KEY,
  INVENTORY_SAVE_STORAGE_KEY,
  RV_STORE_STORAGE_KEY,
  RESUME_STORAGE_KEY,
];

/**
 * For a link to a new game on the default settings (startLink.ts): the progress and every
 * setting. The save slots and the autosave stay, as they do with NEW GAME.
 */
export function resetForNewGameLink(storage: Pick<Storage, 'removeItem'>): { failed: string[] } {
  return removeKeys(storage, [
    ...TERMINALVELOCITY_PROGRESS_STORAGE_KEYS, RENDER_OPTIONS_STORAGE_KEY, USER_SETTINGS_STORAGE_KEY,
  ]);
}

/** Removes the progress keys and nothing else, collecting failures like resetTerminalVelocityStorage. */
export function resetTerminalVelocityProgress(storage: Pick<Storage, 'removeItem'>): { failed: string[] } {
  return removeKeys(storage, TERMINALVELOCITY_PROGRESS_STORAGE_KEYS);
}
