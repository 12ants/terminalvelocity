/**
 * What the game remembers of the ball's stamina between sessions: the maximum the items
 * have raised it to, and which items have been collected.
 *
 * Not the current stamina. It refills from empty in five seconds of rest (stamina.ts), so
 * remembering it would change nothing a player could notice, and it would have to be
 * written while it moves, every tick of every climb, where the maximum and the collected
 * set only change at a pickup.
 *
 * App owns the storage, as it does for the settings and the story: it loads this at
 * startup, hands it to the runtime, and writes it back after pickups through the throttle
 * below, whose write checks the same reset guard as the settings.
 *
 * ## Why the save is scoped to the origin
 *
 * An item's id is its square's key (staminaItems.ts, itemCellKey), and the squares are
 * cut from local metres, which are measured from START_LOCATION. So an id names a place
 * only for as long as the origin stays where it is, and only for the square size it was
 * cut with. A save written with another origin or square size would mark different,
 * arbitrary squares as collected. The save records both, and one that does not match
 * the running build is dropped whole, maximum included, rather than half-applied: a moved
 * origin simply starts the collection over.
 */
import { BALL } from '@/game/gameplayConfig';
import { ITEM_CELL_METERS } from './staminaItems';
import type { LngLat } from '@/world/types';

/** Registered with TERMINALVELOCITY_STORAGE_KEYS in resetGame.ts, so Reset clears it. */
export const STAMINA_SAVE_STORAGE_KEY = 'terminalvelocity.stamina.v1';

/** Most collected ids kept. Far more squares than a player crosses in a long session (an
 * item every 48 m square at most), and a ceiling on what a corrupt or hostile save can
 * make the game hold in a Set and check on every placement. */
export const MAX_SAVED_ITEMS = 20_000;

/** How soon after a pickup the save is written. Pickups come one per item, but a ball
 * rolling through a cluster can take several in a second, and each write is a
 * synchronous JSON.stringify of the whole set plus a localStorage write on the frame. */
export const STAMINA_SAVE_INTERVAL_MS = 1500;

export interface StaminaSave {
  max: number;
  /** Collected item ids (itemCellKey), each once. */
  collected: readonly number[];
}

/** What a save has to have been written with for its ids to mean the same squares. */
export interface StaminaSaveScope {
  origin: LngLat;
  cellMeters: number;
}

interface StoredStaminaSave extends StaminaSave {
  origin: LngLat;
  cellMeters: number;
}

export function staminaSaveScope(origin: LngLat, cellMeters: number = ITEM_CELL_METERS): StaminaSaveScope {
  return { origin: { lng: origin.lng, lat: origin.lat }, cellMeters };
}

export function defaultStaminaSave(): StaminaSave {
  return { max: BALL.stamina.base, collected: [] };
}

/**
 * What a session starts with from the save. The save is always home's (App scopes it to
 * START_LOCATION), and away from home the origin is somewhere else, so its ids would name
 * squares in another city: a far session keeps the maximum the player has earned and starts
 * the collection there empty. App does not write that collection back, so playing far away
 * never costs the one at home.
 */
export function staminaForSession(save: StaminaSave, atHome: boolean): StaminaSave {
  return atHome ? save : { max: save.max, collected: [] };
}

function sameScope(input: Record<string, unknown>, scope: StaminaSaveScope): boolean {
  const origin = input.origin as Record<string, unknown> | null | undefined;
  return typeof origin === 'object' && origin !== null
    && origin.lng === scope.origin.lng
    && origin.lat === scope.origin.lat
    && input.cellMeters === scope.cellMeters;
}

/**
 * Anything read back from storage, made safe: the defaults for anything that is not a save
 * from this scope, a maximum outside what items can reach replaced by the base, and only
 * ids that itemCellKey could have produced kept (non-negative safe integers), each once,
 * up to MAX_SAVED_ITEMS.
 */
export function normalizeStaminaSave(raw: unknown, scope: StaminaSaveScope): StaminaSave {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return defaultStaminaSave();
  const input = raw as Record<string, unknown>;
  if (!sameScope(input, scope)) return defaultStaminaSave();
  const max = typeof input.max === 'number'
    && Number.isFinite(input.max)
    && input.max >= BALL.stamina.base
    && input.max <= BALL.stamina.cap
    ? input.max
    : BALL.stamina.base;
  const collected: number[] = [];
  if (Array.isArray(input.collected)) {
    const seen = new Set<number>();
    for (const id of input.collected) {
      if (collected.length >= MAX_SAVED_ITEMS) break;
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0 || seen.has(id)) continue;
      seen.add(id);
      collected.push(id);
    }
  }
  return { max, collected };
}

/** The save for this scope, or the defaults when there is none, it is not JSON, or storage
 * itself throws (a disabled or sandboxed storage). Never throws: a broken save must start
 * the collection over, not stop the game from loading. */
export function loadStaminaSave(storage: Pick<Storage, 'getItem'>, scope: StaminaSaveScope): StaminaSave {
  try {
    const stored = storage.getItem(STAMINA_SAVE_STORAGE_KEY);
    return stored ? normalizeStaminaSave(JSON.parse(stored), scope) : defaultStaminaSave();
  } catch {
    return defaultStaminaSave();
  }
}

export function saveStaminaSave(storage: Pick<Storage, 'setItem'>, scope: StaminaSaveScope, save: StaminaSave): void {
  const stored: StoredStaminaSave = {
    origin: scope.origin,
    cellMeters: scope.cellMeters,
    max: save.max,
    collected: save.collected,
  };
  try {
    storage.setItem(STAMINA_SAVE_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Persistence is best-effort, as for the settings: a full storage loses the save, not
    // the session.
  }
}

/** A write on a delay, at most one pending: the first request starts the timer, later
 * ones inside it ride along, and the write reads the state as it is when it runs. */
export interface SaveThrottle {
  request(): void;
  /** Writes now if a write is pending, and cancels the timer. For leaving the page. */
  flush(): void;
}

export function createSaveThrottle(
  write: () => void,
  intervalMs: number = STAMINA_SAVE_INTERVAL_MS,
  timers: Pick<Window, 'setTimeout' | 'clearTimeout'> = window,
): SaveThrottle {
  let timer: number | null = null;
  const run = () => {
    timer = null;
    write();
  };
  return {
    request() {
      if (timer === null) timer = timers.setTimeout(run, intervalMs);
    },
    flush() {
      if (timer === null) return;
      timers.clearTimeout(timer);
      run();
    },
  };
}
