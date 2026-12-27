/**
 * Where a place is by its name: the first answer of Nominatim, OpenStreetMap's own search.
 *
 * Its usage policy (https://operations.osmfoundation.org/policies/nominatim/) allows one
 * request a second for the whole game, so it is asked when a link is opened and never as
 * somebody types. The browser's cache answers a link opened again, however old the answer.
 */
import type { LngLat } from '@/world/types';

const NOMINATIM_SEARCH = 'https://nominatim.openstreetmap.org/search';
const TIMEOUT_MS = 12_000;
/** Its servers now and then answer with an error that is gone on asking again: one more try,
 * well past the second its policy wants between two. */
const RETRY_MS = 1_500;

/** Null when there is no such place. Rejects when the search could not be made. */
export async function lookUpPlace(name: string, signal: AbortSignal): Promise<LngLat | null> {
  try {
    return await search(name, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    await new Promise((resolve) => { setTimeout(resolve, RETRY_MS); });
    return search(name, signal);
  }
}

async function search(name: string, signal: AbortSignal): Promise<LngLat | null> {
  const query = new URLSearchParams({ q: name, format: 'jsonv2', limit: '1' });
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(stop, TIMEOUT_MS);
  try {
    signal.throwIfAborted();
    const response = await fetch(`${NOMINATIM_SEARCH}?${query}`, { cache: 'force-cache', signal: controller.signal });
    if (!response.ok) throw new Error(`Nominatim answered ${response.status}`);
    const found: unknown = await response.json();
    if (!Array.isArray(found)) throw new Error('Nominatim answered something else');
    if (found.length === 0) return null;
    // Both come as text.
    const { lon, lat } = found[0] as { lon?: unknown; lat?: unknown };
    const place = { lng: Number.parseFloat(String(lon)), lat: Number.parseFloat(String(lat)) };
    if (!Number.isFinite(place.lng) || !Number.isFinite(place.lat)) throw new Error('Nominatim gave no position');
    return place;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
