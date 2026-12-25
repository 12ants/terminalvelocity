/**
 * Has the first world's map data read while the rest of the page is still starting. The
 * runtime asks for it once React and the renderer stand, over a second into a load on a
 * phone, and the worker that parses it was only then downloaded and started, though the file
 * itself had long been in (startPreloadScript in build-meta.ts).
 *
 * A wrong guess costs a load nothing but the reading: the runtime takes what was started only
 * for the very area it asks for (areaManifestCache.ts).
 */
import { fetchAreaManifest, startPrecomputedArea } from '@/world/providers/areaManifestCache';
import { publicAssetUrl } from '@/world/providers/publicUrl';
import type { LngLat } from '@/world/types';
import { OPENING_RIDE, START_PLACE } from './config';
import { worldCacheKey } from './terminalVelocityRuntime';
import { roomFromSearch } from './multiplayer/multiplayerConfig';
import { readResume } from './saveGame';
import { isStraightToIntro } from './titleScreen';
import { AT_HOME, WORLD_ORIGIN } from './worldOrigin';

/**
 * Where a page's first world is: a load's resume starts where it was saved (from the origin,
 * all of Nacka was built behind the curtain only to be thrown away for the saved place's own
 * world), and the intro where its bus leaves. A room rides no bus, and everyone in it starts
 * at the title's place. Undefined is the origin itself.
 */
export function firstPlace(resumePlace: LngLat | undefined, intro: boolean, inRoom: boolean): LngLat | undefined {
  if (resumePlace) return resumePlace;
  if (!AT_HOME) return undefined;
  return intro && !inRoom ? OPENING_RIDE.from : START_PLACE;
}

/** `firstPlace` for this page, read before anything has taken what it is read from. */
export function bootPlace(): LngLat | undefined {
  try {
    return firstPlace(
      readResume(window.localStorage)?.place,
      isStraightToIntro(window.sessionStorage),
      roomFromSearch(window.location.search) !== null,
    );
  } catch {
    // A sandboxed frame can throw on the storage itself: the title's, as with nothing saved.
    return firstPlace(undefined, false, false);
  }
}

export function startFirstArea(place: LngLat | undefined): void {
  startPrecomputedArea(worldCacheKey('maplibre', place ?? WORLD_ORIGIN), WORLD_ORIGIN);
}

/**
 * Downloads what NEW GAME's own page will load, behind the title, so that it finds it in the
 * browser's cache: two megabytes the player otherwise waits for at a black screen. The files
 * carry their content in their names and are cached for good. Returns whether it asked.
 */
export async function prefetchIntroArea(connection: { saveData?: boolean } | undefined = navigatorConnection()): Promise<boolean> {
  if (connection?.saveData) return false;
  const intro = (await fetchAreaManifest())?.starts?.intro;
  if (!intro) return false;
  for (const file of [intro, __SURFACE_BAKE__?.intro]) {
    if (!file) continue;
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.as = 'fetch';
    // As the game's own fetch asks for it, or the copy is not the one it finds.
    link.crossOrigin = 'anonymous';
    link.href = publicAssetUrl(`worldcache/areas/${file}`);
    document.head.append(link);
  }
  return true;
}

function navigatorConnection(): { saveData?: boolean } | undefined {
  return (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
}
