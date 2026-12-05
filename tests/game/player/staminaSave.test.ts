import { afterEach, describe, expect, it, vi } from 'vitest';

import { BALL } from '@/game/gameplayConfig';
import { START_LOCATION } from '@/game/config';
import { ITEM_CELL_METERS, itemCellKey } from '@/game/player/staminaItems';
import {
  createSaveThrottle, defaultStaminaSave, loadStaminaSave, MAX_SAVED_ITEMS, normalizeStaminaSave, saveStaminaSave,
  STAMINA_SAVE_STORAGE_KEY, staminaForSession, staminaSaveScope,
} from '@/game/player/staminaSave';

const SCOPE = staminaSaveScope(START_LOCATION);

function memoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
}

/** A save as this build writes it, with whatever fields a test overrides. */
function stored(fields: Record<string, unknown>): string {
  return JSON.stringify({ origin: { ...START_LOCATION }, cellMeters: ITEM_CELL_METERS, max: 150, collected: [1, 2], ...fields });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the stamina save', () => {
  it('is versioned in the key, like the story engine\'s', () => {
    expect(STAMINA_SAVE_STORAGE_KEY).toBe('terminalvelocity.stamina.v1');
  });

  it('round-trips the maximum and the collected ids', () => {
    const storage = memoryStorage();
    const collected = [itemCellKey(0, 0), itemCellKey(-3, 5), itemCellKey(12, -40)];
    saveStaminaSave(storage, SCOPE, { max: 175, collected });
    expect(loadStaminaSave(storage, SCOPE)).toEqual({ max: 175, collected });
  });

  it('starts at the defaults with nothing saved', () => {
    expect(loadStaminaSave(memoryStorage(), SCOPE)).toEqual({ max: BALL.stamina.base, collected: [] });
  });

  it('falls back to the defaults on anything that is not a save, without throwing', () => {
    for (const raw of ['{not json', 'null', '42', '"text"', '[]', '{}']) {
      expect(loadStaminaSave(memoryStorage({ [STAMINA_SAVE_STORAGE_KEY]: raw }), SCOPE)).toEqual(defaultStaminaSave());
    }
  });

  it('survives a storage that throws on read and on write', () => {
    const broken = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    };
    expect(loadStaminaSave(broken, SCOPE)).toEqual(defaultStaminaSave());
    expect(() => saveStaminaSave(broken, SCOPE, { max: 150, collected: [1] })).not.toThrow();
  });

  it('replaces a maximum items could not have reached with the base', () => {
    for (const max of [BALL.stamina.base - 1, BALL.stamina.cap + 1, Number.NaN, '150', null, -5]) {
      const raw = { origin: { ...START_LOCATION }, cellMeters: ITEM_CELL_METERS, max, collected: [] };
      expect(normalizeStaminaSave(raw, SCOPE).max).toBe(BALL.stamina.base);
    }
    // JSON.stringify cannot write Infinity, but a hand-edited 1e400 parses to it.
    const huge = stored({ max: 150 }).replace('"max":150', '"max":1e400');
    expect(loadStaminaSave(memoryStorage({ [STAMINA_SAVE_STORAGE_KEY]: huge }), SCOPE).max).toBe(BALL.stamina.base);
    expect(normalizeStaminaSave(JSON.parse(stored({ max: BALL.stamina.cap })), SCOPE).max).toBe(BALL.stamina.cap);
  });

  it('keeps only ids an item key could be, each once', () => {
    const raw = JSON.parse(stored({ collected: [3, 3, -1, 1.5, '4', null, 2 ** 60, 9, 0] }));
    expect(normalizeStaminaSave(raw, SCOPE).collected).toEqual([3, 9, 0]);
    expect(normalizeStaminaSave(JSON.parse(stored({ collected: 'all of them' })), SCOPE).collected).toEqual([]);
  });

  it('holds no more than MAX_SAVED_ITEMS ids, however many a save lists', () => {
    const many = Array.from({ length: MAX_SAVED_ITEMS + 50 }, (_, index) => index);
    expect(normalizeStaminaSave(JSON.parse(stored({ collected: many })), SCOPE).collected).toHaveLength(MAX_SAVED_ITEMS);
  });

  it('drops a save written from another origin or square size whole, since its ids name other squares', () => {
    const storage = memoryStorage();
    saveStaminaSave(storage, staminaSaveScope({ lng: START_LOCATION.lng + 0.01, lat: START_LOCATION.lat }), {
      max: 200, collected: [itemCellKey(1, 1)],
    });
    expect(loadStaminaSave(storage, SCOPE)).toEqual(defaultStaminaSave());

    saveStaminaSave(storage, staminaSaveScope(START_LOCATION, ITEM_CELL_METERS * 2), { max: 200, collected: [1] });
    expect(loadStaminaSave(storage, SCOPE)).toEqual(defaultStaminaSave());

    // A save from before the scope existed has no origin at all.
    expect(normalizeStaminaSave({ max: 200, collected: [1] }, SCOPE)).toEqual(defaultStaminaSave());
  });

  it('records the origin and square size it was written with', () => {
    const storage = memoryStorage();
    saveStaminaSave(storage, SCOPE, { max: 125, collected: [5] });
    const raw = JSON.parse(storage.store.get(STAMINA_SAVE_STORAGE_KEY)!);
    expect(raw.origin).toEqual({ lng: START_LOCATION.lng, lat: START_LOCATION.lat });
    expect(raw.cellMeters).toBe(ITEM_CELL_METERS);
  });
});

describe('the stamina a session starts with', () => {
  const save = { max: BALL.stamina.base + 30, collected: [itemCellKey(1, 2), itemCellKey(3, 4)] };

  it('is the save itself at home', () => {
    expect(staminaForSession(save, true)).toEqual(save);
  });

  it('keeps the maximum away from home and none of the squares, which are home\'s', () => {
    // Away, the origin is elsewhere, so the same keys would name squares in another city.
    expect(staminaForSession(save, false)).toEqual({ max: save.max, collected: [] });
  });
});

describe('the save throttle', () => {
  it('writes once for any number of requests inside its interval, after the interval', () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const throttle = createSaveThrottle(write, 1000);
    throttle.request();
    throttle.request();
    vi.advanceTimersByTime(500);
    throttle.request();
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(write).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(write).toHaveBeenCalledTimes(1);
    throttle.request();
    vi.advanceTimersByTime(1000);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('flushes a pending write at once, and does nothing with none pending', () => {
    vi.useFakeTimers();
    const write = vi.fn();
    const throttle = createSaveThrottle(write, 1000);
    throttle.flush();
    expect(write).not.toHaveBeenCalled();
    throttle.request();
    throttle.flush();
    expect(write).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(write).toHaveBeenCalledTimes(1);
  });
});
