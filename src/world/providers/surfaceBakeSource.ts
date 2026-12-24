/**
 * Fetches a starting area's surfaces planned at deploy (roads/surfaceBake.ts): the place
 * the title opens on, or the one NEW GAME's bus leaves from.
 *
 * The files are named by their content and the names are compiled into the bundle
 * (`__SURFACE_BAKE__`, vite.config.ts), so a page only ever reads a bake made by its own
 * code: a tab left open over a deploy asks for the old name, gets a 404, and plans live. They
 * are null under `vite` and in the tests, where the code changes under a bake.
 */
import { openSurfaceBake, type SurfaceBake, type SurfaceBakeFile } from '@/world/roads/surfaceBake';
import { publicAssetUrl } from './publicUrl';

/** The bake, or null for any reason there is none: never a rejection, never a failed load. */
export async function loadSurfaceBake(
  start: 'title' | 'intro', names: { title: string; intro: string } | null = __SURFACE_BAKE__,
): Promise<SurfaceBake | null> {
  const name = names?.[start];
  if (!name) return null;
  try {
    // Behind the area and its ground, which the world cannot be built without.
    const response = await fetch(publicAssetUrl(`worldcache/areas/${name}`), { priority: 'low' });
    if (!response.ok) return null;
    return openSurfaceBake(await response.json() as SurfaceBakeFile);
  } catch {
    return null;
  }
}
