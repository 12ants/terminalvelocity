import { describe, expect, it } from 'vitest';
import {
  addAll, countOf, emptyInventory, INVENTORY_SLOTS, newGameInventory, removeSlot, spend, type Inventory,
} from '@/game/inventory/inventory';
import { AMMO_ITEM, WEAPON_ITEM } from '@/game/inventory/items';

const withSlots = (...stacks: Array<Inventory[number]>): Inventory =>
  Array.from({ length: INVENTORY_SLOTS }, (_, i) => stacks[i] ?? null);

describe('the inventory', () => {
  it('starts a new game with all weapons, 100 rounds and shells, and every consumable', () => {
    const start = newGameInventory();
    expect(start).toHaveLength(INVENTORY_SLOTS);
    expect(start).toEqual([
      { item: 'crowbar', count: 1 },
      { item: 'pistol', count: 1 },
      { item: 'shotgun', count: 1 },
      { item: 'pistol-rounds', count: 100 },
      { item: 'shotgun-shells', count: 100 },
      { item: 'energy-drink', count: 1 },
      { item: 'cola', count: 1 },
      { item: 'water', count: 1 },
      { item: 'chocolate', count: 1 },
      { item: 'glucose', count: 1 },
      { item: 'rifle', count: 1 },
      { item: 'sniper-rifle', count: 1 },
      { item: 'rpg', count: 1 },
      { item: 'grenade', count: 10 },
      { item: 'chainsaw', count: 1 },
      { item: 'rifle-rounds', count: 200 },
      { item: 'sniper-rounds', count: 30 },
      { item: 'rocket', count: 10 },
      ...Array(6).fill(null),
    ]);
    for (const weapon of Object.values(WEAPON_ITEM)) expect(countOf(start, weapon), weapon).toBeGreaterThan(0);
    for (const ammo of Object.values(AMMO_ITEM)) expect(countOf(start, ammo), ammo).toBeGreaterThan(0);
    expect(emptyInventory().every((slot) => slot === null)).toBe(true);
  });

  it('tops up a stack of the same item before taking an empty slot', () => {
    const before = withSlots({ item: 'crowbar', count: 1 }, { item: 'water', count: 4 });
    const after = addAll(before, [{ item: 'water', count: 3 }])!;
    expect(after[1]).toEqual({ item: 'water', count: 5 });
    expect(after[2]).toEqual({ item: 'water', count: 2 });
    expect(before[1]).toEqual({ item: 'water', count: 4 });
  });

  it('adds all or nothing', () => {
    const full = withSlots(...Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'chocolate' as const, count: 5 })));
    expect(addAll(full, [{ item: 'pistol', count: 1 }, { item: 'pistol-rounds', count: 6 }])).toBeNull();

    const start = newGameInventory();
    const thirteen = Array.from({ length: 13 }, () => ({ item: 'shotgun' as const, count: 1 }));
    expect(addAll(start, thirteen)).toBeNull();
    expect(start).toEqual(newGameInventory());
  });

  it('never stacks a weapon', () => {
    const two = addAll(emptyInventory(), [{ item: 'pistol', count: 1 }, { item: 'pistol', count: 1 }])!;
    expect(two[0]).toEqual({ item: 'pistol', count: 1 });
    expect(two[1]).toEqual({ item: 'pistol', count: 1 });
  });

  it('spends across stacks, from the last first, and refuses when short', () => {
    const before = withSlots({ item: 'pistol-rounds', count: 4 }, null, { item: 'pistol-rounds', count: 3 });
    const after = spend(before, 'pistol-rounds', 5)!;
    expect(after[2]).toBeNull();
    expect(after[0]).toEqual({ item: 'pistol-rounds', count: 2 });
    expect(spend(before, 'pistol-rounds', 8)).toBeNull();
    expect(spend(before, 'pistol-rounds')![2]).toEqual({ item: 'pistol-rounds', count: 2 });
  });

  it('empties a slot, and leaves an empty or missing one alone', () => {
    const start = newGameInventory();
    expect(removeSlot(start, 0)[0]).toBeNull();
    expect(removeSlot(start, 20)).toEqual(start);
    expect(removeSlot(start, 40)).toEqual(start);
    expect(start[0]).not.toBeNull();
  });

  it('counts an item across stacks', () => {
    const inventory = withSlots({ item: 'water', count: 5 }, { item: 'cola', count: 1 }, { item: 'water', count: 2 });
    expect(countOf(inventory, 'water')).toBe(7);
    expect(countOf(inventory, 'pistol')).toBe(0);
  });
});
