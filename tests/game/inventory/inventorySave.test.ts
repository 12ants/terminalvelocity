import { describe, expect, it } from 'vitest';
import { INVENTORY_SAVE_STORAGE_KEY, loadInventory, normalizeInventory, saveInventory } from '@/game/inventory/inventorySave';
import { countOf, HEAVY_WEAPONS, INVENTORY_SLOTS, newGameInventory, type Inventory } from '@/game/inventory/inventory';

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
  ...Array(INVENTORY_SLOTS - 12).fill(null),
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

  it('pads a short list and trims a long one to the slots there are', () => {
    expect(normalizeInventory([{ item: 'cola', count: 2 }])).toEqual([{ item: 'cola', count: 2 }, ...Array(INVENTORY_SLOTS - 1).fill(null)]);
    const long = normalizeInventory(Array.from({ length: 40 }, () => ({ item: 'cola', count: 1 })));
    expect(long).toHaveLength(INVENTORY_SLOTS);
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

  it('hands a save of twelve slots, from before them, the heavy weapons, and once only', () => {
    const before = mixed.slice(0, 12);
    const widened = normalizeInventory(before);
    expect(widened).toHaveLength(INVENTORY_SLOTS);
    for (const { item, count } of HEAVY_WEAPONS) expect(countOf(widened, item), item).toBe(count);
    expect(countOf(widened, 'pistol-rounds')).toBe(30);
    // Dropped since, they stay dropped.
    const dropped = widened.map((slot) => (slot?.item === 'rpg' ? null : slot));
    expect(countOf(normalizeInventory(dropped), 'rpg')).toBe(0);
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
