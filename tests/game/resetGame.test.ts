import { describe, expect, it } from 'vitest';

import { NACKA_LEGACY_STORAGE_KEYS, NACKA_PROGRESS_STORAGE_KEYS, NACKA_STORAGE_KEYS, resetNackaProgress, resetNackaStorage } from '@/game/resetGame';
import { INVENTORY_SAVE_STORAGE_KEY } from '@/game/inventory/inventorySave';
import { RENDER_OPTIONS_STORAGE_KEY } from '@/world/render/renderOptions';
import { USER_SETTINGS_STORAGE_KEY } from '@/game/userSettings';
import { STORY_ENGINE_STORAGE_KEY } from '@/story/storyEngine';
import { STAMINA_SAVE_STORAGE_KEY } from '@/game/player/staminaSave';
import { PLACE_SAVE_STORAGE_KEY } from '@/game/places/placeSave';
import { RESUME_STORAGE_KEY, SAVE_SLOTS_STORAGE_KEY } from '@/game/saveGame';

function fakeStorage(initial: Record<string, string>) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    removeItem: (key: string) => { store.delete(key); },
  };
}

describe('resetNackaStorage', () => {
  it('knows every Nacka-owned key', () => {
    expect(NACKA_STORAGE_KEYS).toEqual(
      expect.arrayContaining([
        RENDER_OPTIONS_STORAGE_KEY,
        USER_SETTINGS_STORAGE_KEY,
        STORY_ENGINE_STORAGE_KEY,
        // The stamina maximum and collected items: a reset starts the collection over.
        STAMINA_SAVE_STORAGE_KEY,
        // How the places were left: a reset puts every find back.
        PLACE_SAVE_STORAGE_KEY,
      ]),
    );
  });

  it('removes every Nacka-owned key and nothing else', () => {
    const storage = fakeStorage({
      [RENDER_OPTIONS_STORAGE_KEY]: '{}',
      [USER_SETTINGS_STORAGE_KEY]: '{}',
      [STAMINA_SAVE_STORAGE_KEY]: '{"max":150,"collected":[1,2]}',
      'someone-elses-key': 'untouched',
    });
    const { failed } = resetNackaStorage(storage);
    expect(failed).toEqual([]);
    for (const key of NACKA_STORAGE_KEYS) expect(storage.store.has(key)).toBe(false);
    expect(storage.store.get('someone-elses-key')).toBe('untouched');
  });

  it('also removes legacy keys no longer persisted: the HUD visibility and the dog\'s trust', () => {
    const storage = fakeStorage({
      'nacka:hud-visibility': '{}',
      'nacka.dog.v1': '{"behavior":"wary","trust":40}',
    });
    expect(NACKA_LEGACY_STORAGE_KEYS).toEqual(expect.arrayContaining(['nacka:hud-visibility', 'nacka.dog.v1']));
    const { failed } = resetNackaStorage(storage);
    expect(failed).toEqual([]);
    expect(storage.store.has('nacka:hud-visibility')).toBe(false);
    expect(storage.store.has('nacka.dog.v1')).toBe(false);
  });

  it('collects failures instead of throwing on the first one', () => {
    const storage = {
      removeItem: (key: string) => {
        if (key === RENDER_OPTIONS_STORAGE_KEY) throw new Error('quota');
      },
    };
    const { failed } = resetNackaStorage(storage);
    expect(failed).toEqual([RENDER_OPTIONS_STORAGE_KEY]);
  });
});

describe('resetNackaProgress', () => {
  it('erases the story, the stamina save and the places and keeps every setting', () => {
    const storage = fakeStorage({
      [RENDER_OPTIONS_STORAGE_KEY]: '{}',
      [USER_SETTINGS_STORAGE_KEY]: '{}',
      [STORY_ENGINE_STORAGE_KEY]: '{}',
      [STAMINA_SAVE_STORAGE_KEY]: '{}',
      [PLACE_SAVE_STORAGE_KEY]: '{}',
    });
    expect(resetNackaProgress(storage)).toEqual({ failed: [] });
    expect([...storage.store.keys()].sort()).toEqual([RENDER_OPTIONS_STORAGE_KEY, USER_SETTINGS_STORAGE_KEY].sort());
  });

  it('keeps the save slots, which the full reset erases', () => {
    const storage = fakeStorage({ [SAVE_SLOTS_STORAGE_KEY]: '[]', [RESUME_STORAGE_KEY]: '{}' });
    resetNackaProgress(storage);
    expect([...storage.store.keys()]).toEqual([SAVE_SLOTS_STORAGE_KEY]);
    resetNackaStorage(storage);
    expect(storage.store.size).toBe(0);
  });

  it('erases the inventory with the rest of the progress', () => {
    expect(NACKA_PROGRESS_STORAGE_KEYS).toContain(INVENTORY_SAVE_STORAGE_KEY);
    expect(NACKA_STORAGE_KEYS).toContain(INVENTORY_SAVE_STORAGE_KEY);
  });

  it('only ever names keys the full reset also knows', () => {
    for (const key of NACKA_PROGRESS_STORAGE_KEYS) expect(NACKA_STORAGE_KEYS).toContain(key);
  });

  it('reports a key it could not remove', () => {
    const storage = {
      removeItem: (key: string) => { if (key === STAMINA_SAVE_STORAGE_KEY) throw new Error('quota'); },
    };
    expect(resetNackaProgress(storage)).toEqual({ failed: [STAMINA_SAVE_STORAGE_KEY] });
  });
});
