/**
 * What is kept in the RV's locker: twenty-four slots, the same ones whichever RV is stepped
 * into, and kept between sessions as the pockets are (inventorySave.ts). A spawned vehicle is
 * not saved, so a store of its own would go with it.
 */
import { addAll, removeSlot, type Inventory } from './inventory';
import { normalizeStack } from './inventorySave';

export const RV_STORE_SLOTS = 24;
/** Registered in resetGame.ts: Reset and NEW GAME both clear it. */
export const RV_STORE_STORAGE_KEY = 'terminalvelocity.rvStore.v1';

/** As it is found: enough for a first meal and a few things at the workbench. */
export function newRvStore(): Inventory {
  return Array.from({ length: RV_STORE_SLOTS }, (_, index) => ([
    { item: 'meat', count: 2 }, { item: 'water', count: 3 }, { item: 'chocolate', count: 1 },
    { item: 'scrap', count: 5 }, { item: 'cloth', count: 4 }, { item: 'gas-can', count: 1 },
  ] as const)[index] ?? null);
}

/** Moves a whole stack from one to the other; null when there is nothing there or no room. */
export function moveStack(from: Inventory, slot: number, to: Inventory): { from: Inventory; to: Inventory } | null {
  const stack = from[slot];
  if (!stack) return null;
  const moved = addAll(to, [stack]);
  return moved ? { from: removeSlot(from, slot), to: moved } : null;
}

/** Anything read back from storage, made safe, slot by slot as the pockets are. */
export function normalizeRvStore(raw: unknown): Inventory {
  if (!Array.isArray(raw)) return newRvStore();
  return Array.from({ length: RV_STORE_SLOTS }, (_, index) => normalizeStack(raw[index]));
}

export function loadRvStore(storage: Pick<Storage, 'getItem'>): Inventory {
  try {
    const stored = storage.getItem(RV_STORE_STORAGE_KEY);
    return stored ? normalizeRvStore(JSON.parse(stored)) : newRvStore();
  } catch {
    return newRvStore();
  }
}

export function saveRvStore(storage: Pick<Storage, 'setItem'>, store: Inventory): void {
  try {
    storage.setItem(RV_STORE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Best-effort, as the pockets' save is.
  }
}
