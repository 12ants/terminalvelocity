/**
 * The origin of the local metre frame for this page load: where every LocalPoint in the
 * process is measured from (see `world/geo.ts`).
 *
 * The frame is a flat plane tuned to its origin's latitude, so it is only good near that
 * origin. Far off, east-west distances come out wrong by the ratio of the two latitudes'
 * cosines (Tokyo, measured from Nacka, comes out over a third too narrow), and coordinates
 * in the millions of metres leave a float32 vertex half a metre to land on: teleported to
 * Tokyo from a page measured from Nacka, the walker was torn into loose triangles. So a
 * place far from home is played from an origin of its own, chosen once at boot, and a jump
 * further than ORIGIN_REACH_METERS from the running origin is made by reloading onto one
 * (App.tsx), never by moving the origin under a running world: every body, route, cache
 * and spatial index holds points in the old frame.
 *
 * Anywhere within reach of START_LOCATION is played from START_LOCATION exactly, so
 * Stockholm keeps the frame the shipped area, the opening ride and the stamina save were
 * all made in.
 *
 * Read once, at module evaluation, from the resume a load or a far jump leaves
 * (saveGame.ts) before reloading. That is before anything can ask for a LocalPoint, which
 * is the point: `PHONE_PICKUP_POINT` and the story's places are converted at module scope.
 */
import type { LngLat } from '@/world/types';
import { greatCircleMeters } from '@/world/geo';
import { START_LOCATION, START_LOCATION_NAME } from './config';
import { readResume } from './saveGame';

/**
 * How far from an origin its frame is still good enough to play in. At 50km the squeeze
 * is about 1.3% (north or south of home, at Stockholm's latitude) and a float32 vertex
 * still lands within 4mm. It also takes in all of greater Stockholm from Nacka, Arlanda
 * (41km) included, so nothing that already worked there changes.
 */
export const ORIGIN_REACH_METERS = 50_000;

/** Whether `place` is too far from `origin` to be played without a new origin. */
export function isFarFrom(origin: LngLat, place: LngLat): boolean {
  return greatCircleMeters(origin, place) > ORIGIN_REACH_METERS;
}

/** The origin to play `place` from: home within reach of it, otherwise the place itself. */
export function originFor(place: LngLat | null): LngLat {
  return place && isFarFrom(START_LOCATION, place) ? { lng: place.lng, lat: place.lat } : START_LOCATION;
}

/** The origin a page booting with this storage plays from. Never throws: a storage that
 * cannot be read boots at home, as it would with nothing saved. */
export function readBootOrigin(storage: Pick<Storage, 'getItem'> | null): LngLat {
  return originFor(storage ? readResume(storage)?.place ?? null : null);
}

function bootStorage(): Pick<Storage, 'getItem'> | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // A sandboxed frame can throw on the getter itself.
    return null;
  }
}

export const WORLD_ORIGIN: LngLat = readBootOrigin(bootStorage());

/** Whether this page plays from home, where the opening ride, the story's places and the
 * stamina save are. */
export const AT_HOME = WORLD_ORIGIN === START_LOCATION;

/** What to call an origin where no street names the spot: home by its name, anywhere else
 * by where it is on the globe, since nothing here knows the name of a town in Peru. */
export function nameOrigin(origin: LngLat): string {
  if (origin === START_LOCATION) return START_LOCATION_NAME;
  const lat = `${Math.abs(origin.lat).toFixed(3)}°${origin.lat < 0 ? 'S' : 'N'}`;
  const lng = `${Math.abs(origin.lng).toFixed(3)}°${origin.lng < 0 ? 'W' : 'E'}`;
  return `${lat} ${lng}`;
}

export const ORIGIN_NAME = nameOrigin(WORLD_ORIGIN);
