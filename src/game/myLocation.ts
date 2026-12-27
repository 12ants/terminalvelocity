/**
 * Where the player really is, asked of the browser, which asks them first. It is used to
 * stand them there and for nothing else; it is saved only as any place in the game is.
 */
import type { LngLat } from '@/world/types';

/** `denied` is an answer, the player's or their browser's; `unavailable` may work next time. */
export type NoLocation = 'denied' | 'unavailable';

/** A satellite fix takes a while and may never come indoors, where the network's guess, good
 * to a street or so, is asked for instead. Neither counts the time the question is up. */
const PRECISE: PositionOptions = { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 };
const ROUGH: PositionOptions = { enableHighAccuracy: false, timeout: 12_000, maximumAge: 300_000 };

const PERMISSION_DENIED = 1;

const ask = (options: PositionOptions) => new Promise<LngLat | NoLocation>((resolve) => {
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve({ lng: coords.longitude, lat: coords.latitude }),
    ({ code }) => resolve(code === PERMISSION_DENIED ? 'denied' : 'unavailable'),
    options,
  );
});

export async function findMyLocation(): Promise<LngLat | NoLocation> {
  // Not there at all on a page that is not served over https.
  if (!('geolocation' in navigator)) return 'unavailable';
  const precise = await ask(PRECISE);
  return precise === 'unavailable' ? ask(ROUGH) : precise;
}
