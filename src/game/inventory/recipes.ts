/**
 * What can be made in the RV: food at its stove, and ammunition, a crowbar and dressings at
 * its workbench. Plain data and pure functions, as the inventory is: the runtime keeps both
 * the pockets and the RV's store and hands them in.
 */
import { addAll, countOf, spend, type Inventory, type ItemStack } from './inventory';
import type { ItemId } from './items';

export type RecipeId = 'grilled-meat' | 'stew' | 'hot-chocolate' | 'pistol-rounds' | 'shotgun-shells' | 'first-aid' | 'crowbar';

export interface Recipe {
  id: RecipeId;
  station: 'cook' | 'craft';
  needs: readonly ItemStack[];
  makes: ItemStack;
  /** What the player says to themselves over it. */
  line: string;
}

const need = (item: ItemId, count = 1): ItemStack => ({ item, count });

export const RECIPES: readonly Recipe[] = [
  { id: 'grilled-meat', station: 'cook', needs: [need('meat')], makes: need('grilled-meat'), line: 'Done on both sides. Smells like summer.' },
  { id: 'stew', station: 'cook', needs: [need('meat', 2), need('water')], makes: need('stew', 2), line: 'Two bowls. One for the road.' },
  { id: 'hot-chocolate', station: 'cook', needs: [need('chocolate'), need('water')], makes: need('hot-chocolate', 2), line: 'Too hot. Worth it.' },
  { id: 'pistol-rounds', station: 'craft', needs: [need('scrap')], makes: need('pistol-rounds', 12), line: 'A dozen. They should all go off.' },
  { id: 'shotgun-shells', station: 'craft', needs: [need('scrap'), need('cloth')], makes: need('shotgun-shells', 8), line: 'Eight, wadded and crimped.' },
  { id: 'first-aid', station: 'craft', needs: [need('cloth', 2), need('water')], makes: need('first-aid'), line: 'Clean cloth, boiled. It will do.' },
  { id: 'crowbar', station: 'craft', needs: [need('scrap', 3)], makes: need('crowbar'), line: 'Bent, ground, and heavy enough.' },
];

export function recipeById(id: string): Recipe | null {
  return RECIPES.find((recipe) => recipe.id === id) ?? null;
}

/** How many of an item there are to cook or craft with: carried, and in the RV. */
export function atHand(pockets: Inventory, store: Inventory, item: ItemId): number {
  return countOf(pockets, item) + countOf(store, item);
}

export function canMake(recipe: Recipe, pockets: Inventory, store: Inventory): boolean {
  return recipe.needs.every(({ item, count }) => atHand(pockets, store, item) >= count);
}

/**
 * The pockets and the store with a recipe made: what it needs is taken from the store
 * first, so what is carried for the road stays carried, and what it makes goes in the
 * pockets, or in the store if they are full. 'short' and 'full' change nothing.
 */
export function make(recipe: Recipe, pockets: Inventory, store: Inventory): { pockets: Inventory; store: Inventory } | 'short' | 'full' {
  if (!canMake(recipe, pockets, store)) return 'short';
  let [carried, kept] = [pockets, store];
  for (const { item, count } of recipe.needs) {
    const fromStore = Math.min(count, countOf(kept, item));
    kept = spend(kept, item, fromStore) ?? kept;
    carried = spend(carried, item, count - fromStore) ?? carried;
  }
  const inPockets = addAll(carried, [recipe.makes]);
  if (inPockets) return { pockets: inPockets, store: kept };
  const inStore = addAll(kept, [recipe.makes]);
  return inStore ? { pockets: carried, store: inStore } : 'full';
}
