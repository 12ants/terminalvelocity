import { describe, expect, it } from 'vitest';
import {
  AUTOSAVE_STORAGE_KEY, clearResume, loadAutosave, loadSaveSlots, normalizeSavedGame, writeAutosave, prepareLoad, readResume, RESUME_STORAGE_KEY,
  SAVE_SLOT_COUNT, SAVE_SLOTS_STORAGE_KEY, writeResume, writeSaveSlot, type SavedGame,
} from '@/game/saveGame';
import { STORY_ENGINE_STORAGE_KEY } from '@/story/storyEngine';
import { loadStaminaSave, staminaSaveScope } from '@/game/player/staminaSave';
import { BALL } from '@/game/gameplayConfig';
import { loadPlaceSave, placeSaveScope } from '@/game/places/placeSave';
import { INVENTORY_SAVE_STORAGE_KEY, loadInventory } from '@/game/inventory/inventorySave';
import { INVENTORY_SLOTS, newGameInventory } from '@/game/inventory/inventory';

const scope = staminaSaveScope({ lng: 18.1, lat: 59.3 });

function memoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
}

function game(overrides: Partial<SavedGame> = {}): SavedGame {
  return {
    savedAt: 1_700_000_000_000,
    area: 'Sickla',
    place: { lng: 18.12, lat: 59.30 },
    timeOfDay: 17.5,
    story: {
      flags: ['opening:left-bus'],
      fired: ['terminalvelocity-opening:wake'],
      questLog: [{ projectId: 'terminalvelocity-opening', beatId: 'wake', title: 'Wake up', at: 3 }],
    },
    stamina: { max: BALL.stamina.base + 25, collected: [4, 9], ...scope },
    places: { origin: scope.origin, places: { 'place:fuel:-21:-304': { door: 1, power: false, searched: ['fridge'], found: true } } },
    rvStore: Array(24).fill(null),
    inventory: [
      { item: 'crowbar', count: 1 }, { item: 'pistol', count: 1 }, { item: 'pistol-rounds', count: 18 },
      ...Array(INVENTORY_SLOTS - 3).fill(null),
    ],
    ...overrides,
  };
}

describe('save slots', () => {
  it('start empty, and read back what was written to one slot without touching the others', () => {
    const storage = memoryStorage();
    expect(loadSaveSlots(storage, scope)).toEqual(Array(SAVE_SLOT_COUNT).fill(null));
    expect(writeSaveSlot(storage, scope, 1, game())).toBe(true);
    expect(writeSaveSlot(storage, scope, 2, game({ area: null }))).toBe(true);
    const slots = loadSaveSlots(storage, scope);
    expect(slots[0]).toBeNull();
    expect(slots[1]).toEqual(game());
    expect(slots[2]?.area).toBeNull();
  });

  it('refuses a slot outside the range, and reports a storage that refuses the write', () => {
    const storage = memoryStorage();
    expect(writeSaveSlot(storage, scope, SAVE_SLOT_COUNT, game())).toBe(false);
    expect(writeSaveSlot(storage, scope, -1, game())).toBe(false);
    const full = { ...storage, setItem: () => { throw new Error('quota'); } };
    expect(writeSaveSlot(full, scope, 0, game())).toBe(false);
  });

  it('shows a corrupt store as empty slots instead of throwing', () => {
    expect(loadSaveSlots(memoryStorage({ [SAVE_SLOTS_STORAGE_KEY]: '{not json' }), scope))
      .toEqual(Array(SAVE_SLOT_COUNT).fill(null));
    expect(loadSaveSlots(memoryStorage({ [SAVE_SLOTS_STORAGE_KEY]: '{"a":1}' }), scope))
      .toEqual(Array(SAVE_SLOT_COUNT).fill(null));
  });

  it('drops a slot without a usable place or clock, and the bad entries of one that has them', () => {
    expect(normalizeSavedGame({ ...game(), place: { lng: 'x', lat: 59 } }, scope)).toBeNull();
    expect(normalizeSavedGame({ ...game(), timeOfDay: 25 }, scope)).toBeNull();
    expect(normalizeSavedGame({ ...game(), savedAt: null }, scope)).toBeNull();
    const cleaned = normalizeSavedGame({
      ...game(),
      story: { flags: ['a', 3], fired: 'nope', questLog: [{ projectId: 'p' }, game().story.questLog[0]] },
    }, scope);
    expect(cleaned?.story).toEqual({ flags: ['a'], fired: [], questLog: game().story.questLog });
  });

  it('loses the collected items of a slot saved under another origin, and keeps the rest', () => {
    const elsewhere = staminaSaveScope({ lng: 18.2, lat: 59.4 });
    const slot = normalizeSavedGame(game({ stamina: { max: 175, collected: [4], ...elsewhere } }), scope);
    expect(slot?.stamina.collected).toEqual([]);
    expect(slot?.place).toEqual(game().place);
  });
});

describe('loading a slot', () => {
  it('puts the slot back as the running progress and leaves the place to resume at', () => {
    const storage = memoryStorage();
    expect(prepareLoad(storage, scope, game())).toBe(true);
    expect(JSON.parse(storage.getItem(STORY_ENGINE_STORAGE_KEY) ?? '')).toEqual(game().story);
    expect(loadStaminaSave(storage, scope)).toEqual({ max: game().stamina.max, collected: [4, 9] });
    expect(loadPlaceSave(storage, placeSaveScope(scope.origin))).toEqual(game().places.places);
    expect(loadInventory(storage)).toEqual(game().inventory);
    expect(readResume(storage)).toEqual({ place: game().place, timeOfDay: 17.5 });
  });

  it('loads a slot saved before inventories with the new-game inventory, not the one being left', () => {
    const older: Partial<SavedGame> = { ...game() };
    delete older.inventory;
    const slot = normalizeSavedGame(JSON.parse(JSON.stringify(older)), scope);
    expect(slot?.inventory).toEqual(newGameInventory());
    const storage = memoryStorage({ [INVENTORY_SAVE_STORAGE_KEY]: JSON.stringify(game().inventory) });
    prepareLoad(storage, scope, slot!);
    expect(loadInventory(storage)).toEqual(newGameInventory());
  });

  it('loads a slot saved before places were remembered with every place as found', () => {
    const older: Partial<SavedGame> = { ...game() };
    delete older.places;
    const slot = normalizeSavedGame(JSON.parse(JSON.stringify(older)), scope);
    expect(slot?.places).toEqual({ origin: scope.origin, places: {} });
    const storage = memoryStorage({ 'terminalvelocity.places.v1': JSON.stringify(game().places) });
    prepareLoad(storage, scope, slot!);
    expect(loadPlaceSave(storage, placeSaveScope(scope.origin))).toEqual({});
  });

  it('changes nothing when storage refuses the story', () => {
    const storage = memoryStorage();
    const refusing = { ...storage, setItem: () => { throw new Error('quota'); } };
    expect(prepareLoad(refusing, scope, game())).toBe(false);
    expect(storage.store.size).toBe(0);
  });

  it('reads the resume until it is cleared, and ignores one that is not whole', () => {
    const storage = memoryStorage({ [RESUME_STORAGE_KEY]: JSON.stringify({ place: { lng: 18, lat: 59 }, timeOfDay: 8 }) });
    expect(readResume(storage)).toEqual({ place: { lng: 18, lat: 59 }, timeOfDay: 8 });
    expect(readResume(storage)).not.toBeNull();
    clearResume(storage);
    expect(readResume(storage)).toBeNull();
    expect(readResume(memoryStorage({ [RESUME_STORAGE_KEY]: '{"place":{"lng":18}}' }))).toBeNull();
    expect(readResume(memoryStorage({ [RESUME_STORAGE_KEY]: 'nope' }))).toBeNull();
  });
});

describe('the autosave', () => {
  it('starts absent, and reads back what was written', () => {
    const storage = memoryStorage();
    expect(loadAutosave(storage, scope)).toBeNull();
    expect(writeAutosave(storage, game())).toBe(true);
    expect(loadAutosave(storage, scope)).toEqual(game());
  });

  it('is kept apart from the slots: writing it leaves every slot as it was', () => {
    const storage = memoryStorage();
    writeSaveSlot(storage, scope, 0, game({ area: 'Slussen' }));
    writeAutosave(storage, game({ area: 'Nacka' }));
    expect(loadSaveSlots(storage, scope)[0]?.area).toBe('Slussen');
    expect(loadSaveSlots(storage, scope).slice(1)).toEqual([null, null]);
    expect(loadAutosave(storage, scope)?.area).toBe('Nacka');
  });

  it('reads as absent when it is not a whole save, and says when storage refuses it', () => {
    expect(loadAutosave(memoryStorage({ [AUTOSAVE_STORAGE_KEY]: 'nope' }), scope)).toBeNull();
    expect(loadAutosave(memoryStorage({ [AUTOSAVE_STORAGE_KEY]: '{"place":{"lng":18}}' }), scope)).toBeNull();
    expect(writeAutosave({ setItem: () => { throw new Error('quota'); } }, game())).toBe(false);
  });

  it('loads through prepareLoad like a slot', () => {
    const storage = memoryStorage();
    writeAutosave(storage, game());
    const saved = loadAutosave(storage, scope);
    expect(saved && prepareLoad(storage, scope, saved)).toBe(true);
    expect(readResume(storage)).toEqual({ place: game().place, timeOfDay: game().timeOfDay });
    expect(JSON.parse(storage.store.get(STORY_ENGINE_STORAGE_KEY) ?? 'null')).toEqual(game().story);
  });
});

describe('a jump far away', () => {
  const paris = { lng: 2.3522, lat: 48.8566 };

  it('leaves the place, the clock and the vehicle to arrive in for the reload', () => {
    const storage = memoryStorage();
    expect(writeResume(storage, { place: paris, timeOfDay: 9.25, vehicle: 'helicopter' })).toBe(true);
    expect(readResume(storage)).toEqual({ place: paris, timeOfDay: 9.25, vehicle: 'helicopter' });
  });

  it('arrives in one of the street cars, as DRIVE does anywhere', () => {
    const storage = memoryStorage();
    writeResume(storage, { place: paris, timeOfDay: 9.25, vehicle: 'traffic' });
    expect(readResume(storage)?.vehicle).toBe('traffic');
    // Left by a page from before the sedan was removed.
    storage.setItem(RESUME_STORAGE_KEY, JSON.stringify({ place: paris, timeOfDay: 9.25, vehicle: 'sedan' }));
    expect(readResume(storage)).toEqual({ place: paris, timeOfDay: 9.25, vehicle: 'traffic' });
  });

  it('arrives on foot when the vehicle is not one there is', () => {
    const storage = memoryStorage({
      [RESUME_STORAGE_KEY]: JSON.stringify({ place: paris, timeOfDay: 9.25, vehicle: 'tank' }),
    });
    expect(readResume(storage)).toEqual({ place: paris, timeOfDay: 9.25 });
  });

  it('says when storage refuses it, so the jump is not made onto nothing', () => {
    const refusing = { setItem: () => { throw new Error('quota'); } };
    expect(writeResume(refusing, { place: paris, timeOfDay: 9.25 })).toBe(false);
  });
});
