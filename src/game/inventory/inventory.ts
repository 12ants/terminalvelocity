/**
 * What the player carries: twelve slots, each one stack of one item.
 *
 * Every operation returns a new array and leaves its input alone. The runtime keeps the
 * current inventory in one ref and is its only writer (places, combat and the HUD all go
 * through it), and an inventory that never changes in place is one the HUD can tell has
 * changed by identity alone.
 */
import { ITEMS, type ItemId } from './items';

export const INVENTORY_SLOTS = 12;

export interface ItemStack {
  item: ItemId;
  count: number;
}

/** Always INVENTORY_SLOTS long; null is an empty slot. */
export type Inventory = ReadonlyArray<ItemStack | null>;

export function emptyInventory(): Inventory {
  return Array.from({ length: INVENTORY_SLOTS }, () => null);
}

/** What a new game starts with: every weapon, 100 rounds and slugs, and one of each item. */
export function newGameInventory(): Inventory {
  return [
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
    null,
    null,
  ];
}

export function countOf(inventory: Inventory, item: ItemId): number {
  let total = 0;
  for (const slot of inventory) if (slot?.item === item) total += slot.count;
  return total;
}

/**
 * The inventory with all of `stacks` in it, or null if they do not all fit: a pistol with
 * its six rounds is taken whole or left where it lies, never half picked up. Stacks of the
 * same item are topped up first, then the first empty slots are used.
 */
export function addAll(inventory: Inventory, stacks: readonly ItemStack[]): Inventory | null {
  const slots = inventory.map((slot) => (slot ? { ...slot } : null));
  for (const { item, count } of stacks) {
    const limit = ITEMS[item].stack;
    let left = count;
    for (const slot of slots) {
      if (left <= 0) break;
      if (!slot || slot.item !== item || slot.count >= limit) continue;
      const moved = Math.min(left, limit - slot.count);
      slot.count += moved;
      left -= moved;
    }
    for (let index = 0; index < slots.length && left > 0; index += 1) {
      if (slots[index]) continue;
      const moved = Math.min(left, limit);
      slots[index] = { item, count: moved };
      left -= moved;
    }
    if (left > 0) return null;
  }
  return slots;
}

/** The inventory with `count` of `item` gone, taken from its last stacks first so the
 * first stack is the one left standing; null if there are not that many. */
export function spend(inventory: Inventory, item: ItemId, count = 1): Inventory | null {
  if (countOf(inventory, item) < count) return null;
  const slots = inventory.map((slot) => (slot ? { ...slot } : null));
  let left = count;
  for (let index = slots.length - 1; index >= 0 && left > 0; index -= 1) {
    const slot = slots[index];
    if (!slot || slot.item !== item) continue;
    const taken = Math.min(left, slot.count);
    slot.count -= taken;
    left -= taken;
    if (slot.count === 0) slots[index] = null;
  }
  return slots;
}

export function removeSlot(inventory: Inventory, slot: number): Inventory {
  if (!Number.isInteger(slot) || slot < 0 || slot >= inventory.length || !inventory[slot]) return inventory;
  return inventory.map((entry, index) => (index === slot ? null : entry));
}
