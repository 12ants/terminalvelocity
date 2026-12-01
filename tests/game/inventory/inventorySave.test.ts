import { describe, expect, it } from 'vitest';
import { INVENTORY_SAVE_STORAGE_KEY, loadInventory, normalizeInventory, saveInventory } from '@/game/inventory/inventorySave';
import { newGameInventory, type Inventory } from '@/game/inventory/inventory';

function memoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
}

const mixed: Inventory = [
  { item: 'crowbar', count: 1 },
  { item: 'pistol', count: 1 },
  { item: 'pistol-rounds', count: 30 },
  null,
  { item: 'water', count: 3 },
  null, null, null, null, null, null,
  { item: 'shotgun-shells', count: 24 },
];

describe('the inventory save', () => {
  it('round-trips through its own key', () => {
    const storage = memoryStorage();
    saveInventory(storage, mixed);
    expect(storage.store.has(INVENTORY_SAVE_STORAGE_KEY)).toBe(true);
    expect(loadInventory(storage)).toEqual(mixed);
  });

  it('starts with the new-game inventory when there is no save, or one that is not a list', () => {
    expect(loadInventory(memoryStorage())).toEqual(newGameInventory());
    expect(loadInventory(memoryStorage({ [INVENTORY_SAVE_STORAGE_KEY]: '{{{' }))).toEqual(newGameInventory());
    expect(normalizeInventory('x')).toEqual(newGameInventory());
    expect(normalizeInventory(null)).toEqual(newGameInventory());
    expect(normalizeInventory({ 0: { item: 'pistol', count: 1 } })).toEqual(newGameInventory());
  });

  it('pads a short list and trims a long one to twelve slots', () => {
    expect(normalizeInventory([{ item: 'cola', count: 2 }])).toEqual([{ item: 'cola', count: 2 }, ...Array(11).fill(null)]);
    const long = normalizeInventory(Array.from({ length: 20 }, () => ({ item: 'cola', count: 1 })));
    expect(long).toHaveLength(12);
  });

  it('empties each slot it cannot trust, and keeps the rest', () => {
    const loaded = normalizeInventory([
      { item: 'bazooka', count: 1 },
      { item: 'water', count: 0 },
      { item: 'water', count: -2 },
      { item: 'water', count: 1.5 },
      { item: 'water', count: 6 },
      { item: 'pistol', count: 2 },
      'nonsense',
      { item: 'chocolate', count: 5 },
    ]);
    expect(loaded.slice(0, 7)).toEqual(Array(7).fill(null));
    expect(loaded[7]).toEqual({ item: 'chocolate', count: 5 });
  });

  it('never holds the phone, which the story owns', () => {
    expect(normalizeInventory([{ item: 'phone', count: 1 }])[0]).toBeNull();
  });

  it('loses the save, not the session, when storage refuses it', () => {
    const refusing = { setItem: () => { throw new Error('quota'); } };
    expect(() => saveInventory(refusing, mixed)).not.toThrow();
    const broken = { getItem: () => { throw new Error('denied'); } };
    expect(loadInventory(broken)).toEqual(newGameInventory());
  });
});
