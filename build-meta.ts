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
 * `surfaceBake` is the file of surfaces planned at deploy the bundle is to read, or null.
 */
export function buildDefine(surfaceBake: string | null = null): Record<string, string> {
  return {
    __BUILD_TIME__: JSON.stringify(formatStamp(new Date())),
    __SURFACE_BAKE__: JSON.stringify(surfaceBake),
  };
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

/** The bake a production build of `root` can use: the one scripts/prefetch-world.mjs lists in
 * the areas manifest, if its own code made it and the file is there. A `vite build`
 * after an edit, over an older bake, gets none and plans live. */
export function currentSurfaceBake(root: string): string | null {
  try {
    const { surfaces } = JSON.parse(readFileSync(resolve(root, AREAS, 'manifest.json'), 'utf8')) as { surfaces?: { file: string; source: string } };
    return surfaces?.source === surfaceBakeSource(root) && existsSync(resolve(root, AREAS, surfaces.file)) ? surfaces.file : null;
  } catch {
    return null;
  }
}
