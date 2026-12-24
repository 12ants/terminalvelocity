import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** `2026-09-04 18:32:07 +02:00` — sortable, unambiguous, and readable at a glance. Local
 * time with the offset spelled out, not UTC: the person reading it is comparing against the
 * clock on their own wall. */
export function formatStamp(date: Date): string {
  const pad = (value: number, width = 2) => String(Math.floor(Math.abs(value))).padStart(width, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes < 0 ? '-' : '+';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    + ` ${sign}${pad(offsetMinutes / 60)}:${pad(offsetMinutes % 60)}`;
}

/**
 * Shared `define` block for the build's identity, injected as the global `__BUILD_TIME__`
 * the loading screen shows so a glance tells you whether what is running is what you last
 * built. Used by both vite.config.ts and vitest.config.ts so the two resolve identically.
 * `surfaceBake` names the files of surfaces planned at deploy the bundle is to read, or null.
 */
export function buildDefine(surfaceBake: StartFiles | null = null): Record<string, string> {
  return {
    __BUILD_TIME__: JSON.stringify(formatStamp(new Date())),
    __SURFACE_BAKE__: JSON.stringify(surfaceBake),
  };
}

/** One file for each place a first load starts at: the title's, and NEW GAME's intro's. */
export interface StartFiles {
  title: string;
  intro: string;
}

const AREAS = 'vendor/worldcache/areas';

/** The code a bake is made by, hashed: everything under src/world and the game's settings
 * it reads. */
export function surfaceBakeSource(root: string): string {
  const hash = createHash('sha256');
  const files = [
    ...readdirSync(resolve(root, 'src/world'), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file)).map((file) => join('src/world', file)),
    'src/game/config.ts',
    'pnpm-lock.yaml',
  ].sort();
  for (const file of files) hash.update(file).update('\0').update(readFileSync(resolve(root, file))).update('\0');
  return hash.digest('hex').slice(0, 16);
}

/** The bakes a production build of `root` can use: the ones scripts/prefetch-world.mjs lists in
 * the areas manifest, if its own code made them and the files are there. A `vite build`
 * after an edit, over an older bake, gets none and plans live. */
export function currentSurfaceBake(root: string): StartFiles | null {
  try {
    const { surfaces } = JSON.parse(readFileSync(resolve(root, AREAS, 'manifest.json'), 'utf8')) as { surfaces?: StartFiles & { source: string } };
    if (surfaces?.source !== surfaceBakeSource(root)) return null;
    const { title, intro } = surfaces;
    return [title, intro].every((file) => existsSync(resolve(root, AREAS, file))) ? { title, intro } : null;
  } catch {
    return null;
  }
}

/** saveGame.ts's RESUME_STORAGE_KEY, which the Vite config cannot import: that module reaches
 * the rest of the game through `@/`. Held to it by tests/tooling/startPreload.test.ts. */
const RESUME_KEY = 'terminalvelocity.resume.v1';
/** titleScreen.ts's flag for the reload NEW GAME makes into its intro, held the same way. */
const INTRO_KEY = 'terminalvelocity:straight-to-intro';

/**
 * Normalizes a Vite base path to start and end with `/`. Empty input resolves to `/`,
 * matching Vercel and local dev.
 */
export function normalizeBasePath(base?: string): string {
  const cleaned = (base?.trim() ?? '').replace(/^\/+|\/+$/g, '');
  return cleaned ? `/${cleaned}/` : '/';
}

/**
 * The inline script that starts the first load's data with the page, or null when there is
 * no precomputed start area. The area is some 1.25 MB on the wire and was not asked for
 * until the bundle had downloaded and run and the manifest had come back.
 *
 * A script and not two `<link>` tags because a load or a far jump leaves a resume to boot
 * from somewhere else (saveGame.ts), where the area would be a wasted download, and because
 * NEW GAME's reload starts at another area than the title. Its flag is left for the game to
 * take. An invite's page (`?room=`) has no intro, and stays with the title's.
 * `crossorigin` is what makes the preload match the game's own fetch; without it the file
 * is downloaded twice. Low priority, so that a server that heeds it sends the scripts first.
 */
export function startPreloadScript(root: string, base = '/'): string | null {
  try {
    const { starts } = JSON.parse(readFileSync(resolve(root, AREAS, 'manifest.json'), 'utf8')) as { starts?: StartFiles };
    if (!starts || ![starts.title, starts.intro].every((file) => existsSync(resolve(root, AREAS, file)))) return null;
    const prefix = normalizeBasePath(base);
    const url = (file: string) => JSON.stringify(`${prefix}worldcache/areas/${file}`);
    return `try{if(!localStorage.getItem(${JSON.stringify(RESUME_KEY)}))for(const u of [${url('manifest.json')},`
      + `sessionStorage.getItem(${JSON.stringify(INTRO_KEY)})==="1"&&!new URLSearchParams(location.search).get("room")?${url(starts.intro)}:${url(starts.title)}]){`
      + 'const l=document.createElement("link");l.rel="preload";l.as="fetch";l.crossOrigin="anonymous";l.fetchPriority="low";l.href=u;document.head.append(l)}}catch{}';
  } catch {
    return null;
  }
}
