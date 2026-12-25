/**
 * Has the first world's map data read while the rest of the page is still starting. The
 * runtime asks for it once React and the renderer stand, over a second into a load on a
 * phone, and the worker that parses it was only then downloaded and started, though the file
 * itself had long been in (startPreloadScript in build-meta.ts).
 *
 * A wrong guess costs a load nothing but the reading: the runtime takes what was started only
 * for the very area it asks for (areaManifestCache.ts).
 */
import { startPrecomputedArea } from '@/world/providers/areaManifestCache';
import type { LngLat } from '@/world/types';
import { START_PLACE } from './config';
import { worldCacheKey } from './terminalVelocityRuntime';
import { readResume } from './saveGame';
import { AT_HOME, WORLD_ORIGIN } from './worldOrigin';

/**
 * Where a page's first world is: a load's resume starts where it was saved (from the origin,
 * all of Nacka was built behind the curtain only to be thrown away for the saved place's own
 * world), and everything the title starts, NEW GAME's bus and a road trip alike, where the
 * title is. Undefined is the origin itself.
 */
export function firstPlace(resumePlace: LngLat | undefined): LngLat | undefined {
  return resumePlace ?? (AT_HOME ? START_PLACE : undefined);
}

/** `firstPlace` for this page, read before anything has taken what it is read from. */
export function bootPlace(): LngLat | undefined {
  try {
    return firstPlace(readResume(window.localStorage)?.place);
  } catch {
    // A sandboxed frame can throw on the storage itself: the title's, as with nothing saved.
    return firstPlace(undefined);
  }
}

export function startFirstArea(place: LngLat | undefined): void {
  startPrecomputedArea(worldCacheKey('maplibre', place ?? WORLD_ORIGIN), WORLD_ORIGIN);
}
