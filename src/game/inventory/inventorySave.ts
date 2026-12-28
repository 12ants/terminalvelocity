/**
 * What the player carries, kept between sessions.
 *
 * App owns the storage, as it does for the stamina save: it loads this at startup, hands it
 * to the runtime, and writes it back through a throttle when the runtime says it changed.
 *
 * Unlike the stamina and place saves it is not scoped to the origin. Those name squares and
 * places of one local frame; what is in a pocket is the same in Nacka and in Paris.
 */
import { ITEMS, isItemId } from './items';
import { addAll, HEAVY_WEAPONS, INVENTORY_SLOTS, newGameInventory, type Inventory, type ItemStack } from './inventory';

/** Registered with TERMINALVELOCITY_STORAGE_KEYS and TERMINALVELOCITY_PROGRESS_STORAGE_KEYS in resetGame.ts:
 * Reset and NEW GAME both clear it. */
export const INVENTORY_SAVE_STORAGE_KEY = 'terminalvelocity.inventory.v1';

const SLOTS_BEFORE_HEAVY_WEAPONS = 12;

export function normalizeStack(raw: unknown): ItemStack | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { item, count } = raw as Record<string, unknown>;
  if (!isItemId(item) || typeof count !== 'number' || !Number.isInteger(count)) return null;
  // The phone is the story's to give (a story flag), never the inventory's to keep: one
  // here would be a second answer to whether the player has it.
  if (ITEMS[item].kind === 'key') return null;
  if (count < 1 || count > ITEMS[item].stack) return null;
  return { item, count };
}

/**
 * Anything read back from storage, made safe. Not a list at all is the new-game inventory:
 * a player who never had a save starts with what a new game does. A list keeps as many slots as
 * there are, and any slot it cannot trust (an unknown item, a count no stack can hold) is
 * emptied rather than repaired.
 *
 * A list of exactly twelve is a save from before the heavy weapons, since every one written
 * from then on is longer: it is handed them, or a player who had been playing would press
 * their keys and be told there was no such thing. Once, as it is next saved at full length.
 */
export function normalizeInventory(raw: unknown): Inventory {
  if (!Array.isArray(raw)) return newGameInventory();
  const slots = Array.from({ length: INVENTORY_SLOTS }, (_, index) => normalizeStack(raw[index]));
  return raw.length === SLOTS_BEFORE_HEAVY_WEAPONS ? addAll(slots, HEAVY_WEAPONS) ?? slots : slots;
}

/** Never throws: a broken save starts the pockets over, it does not stop the game. */
export function loadInventory(storage: Pick<Storage, 'getItem'>): Inventory {
  try {
    const stored = storage.getItem(INVENTORY_SAVE_STORAGE_KEY);
    return stored ? normalizeInventory(JSON.parse(stored)) : newGameInventory();
  } catch {
    return newGameInventory();
  }
}

export function saveInventory(storage: Pick<Storage, 'setItem'>, inventory: Inventory): void {
  try {
    storage.setItem(INVENTORY_SAVE_STORAGE_KEY, JSON.stringify(inventory));
  } catch {
    // Best-effort, as the stamina save is: a full storage loses the save, not the session.
  }
}
