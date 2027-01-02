import { describe, expect, it } from 'vitest';
import { addAll, countOf, emptyInventory, INVENTORY_SLOTS, type Inventory } from '@/game/inventory/inventory';
import { ITEMS } from '@/game/inventory/items';
import { canMake, make, recipeById, RECIPES } from '@/game/inventory/recipes';
import {
  loadRvStore, moveStack, newRvStore, normalizeRvStore, RV_STORE_SLOTS, RV_STORE_STORAGE_KEY, saveRvStore,
} from '@/game/inventory/rvStore';
import { TERMINALVELOCITY_PROGRESS_STORAGE_KEYS, TERMINALVELOCITY_STORAGE_KEYS } from '@/game/resetGame';

const holding = (...stacks: Parameters<typeof addAll>[1]): Inventory => addAll(emptyInventory(), stacks)!;
const nothing = emptyInventory();

describe('cooking and crafting', () => {
  it('has something for the stove and the workbench, and a first of both from the locker as found', () => {
    for (const station of ['cook', 'craft'] as const) {
      const here = RECIPES.filter((recipe) => recipe.station === station);
      expect(here.length).toBeGreaterThan(2);
      expect(here.some((recipe) => canMake(recipe, nothing, newRvStore()))).toBe(true);
    }
    for (const { makes, needs } of RECIPES) for (const { item, count } of [makes, ...needs]) expect(count).toBeLessThanOrEqual(ITEMS[item].stack);
  });

  it('cooks a better meal than what goes in it', () => {
    expect(ITEMS['grilled-meat'].health!).toBeGreaterThan(ITEMS.meat.health!);
  });

  it('takes from the locker first and puts what it makes in the pockets', () => {
    const made = make(recipeById('stew')!, holding({ item: 'meat', count: 2 }), holding({ item: 'meat', count: 1 }, { item: 'water', count: 1 }));
    if (typeof made === 'string') throw new Error(made);
    expect(countOf(made.pockets, 'meat')).toBe(1);
    expect(countOf(made.store, 'meat')).toBe(0);
    expect(countOf(made.store, 'water')).toBe(0);
    expect(countOf(made.pockets, 'stew')).toBe(2);
  });

  it('makes nothing when short, and uses the locker when the pockets are full', () => {
    const recipe = recipeById('grilled-meat')!;
    expect(make(recipe, nothing, nothing)).toBe('short');
    const full: Inventory = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'crowbar' as const, count: 1 }));
    const made = make(recipe, full, holding({ item: 'meat', count: 1 }));
    if (typeof made === 'string') throw new Error(made);
    expect(made.pockets).toEqual(full);
    expect(countOf(made.store, 'grilled-meat')).toBe(1);
  });
});

describe('the RV\'s locker', () => {
  it('takes a stack out of the pockets and gives it back whole', () => {
    const pockets = holding({ item: 'pistol-rounds', count: 40 });
    const stored = moveStack(pockets, 0, newRvStore())!;
    expect(countOf(stored.from, 'pistol-rounds')).toBe(0);
    expect(countOf(stored.to, 'pistol-rounds')).toBe(40);
    const slot = stored.to.findIndex((stack) => stack?.item === 'pistol-rounds');
    expect(moveStack(stored.to, slot, stored.from)!.to).toEqual(pockets);
    expect(moveStack(nothing, 0, newRvStore())).toBeNull();
    const full: Inventory = Array.from({ length: INVENTORY_SLOTS }, () => ({ item: 'crowbar' as const, count: 1 }));
    expect(moveStack(stored.to, slot, full)).toBeNull();
  });

  it('is saved and read back, safe from anything else in its place', () => {
    const kept = new Map<string, string>();
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } };
    expect(loadRvStore(storage)).toEqual(newRvStore());
    const store = addAll(newRvStore(), [{ item: 'cola', count: 2 }])!;
    saveRvStore(storage, store);
    expect(loadRvStore(storage)).toEqual(store);
    kept.set(RV_STORE_STORAGE_KEY, '{broken');
    expect(loadRvStore(storage)).toEqual(newRvStore());
    expect(normalizeRvStore([{ item: 'dragon', count: 1 }, { item: 'cola', count: 2 }]).slice(0, 2)).toEqual([null, { item: 'cola', count: 2 }]);
    expect(normalizeRvStore([])).toHaveLength(RV_STORE_SLOTS);
  });

  it('goes with a new game, and with a reset', () => {
    expect(TERMINALVELOCITY_STORAGE_KEYS).toContain(RV_STORE_STORAGE_KEY);
    expect(TERMINALVELOCITY_PROGRESS_STORAGE_KEYS).toContain(RV_STORE_STORAGE_KEY);
  });
});
