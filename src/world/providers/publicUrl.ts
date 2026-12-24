/**
 * Resolves a file shipped in `vendor/` (Vite's publicDir) against the build's base path.
 * Keeps `/worldcache/...` unchanged at root (Vercel, dev, tests) while prefixing
 * `/<repo>/worldcache/...` for subpath hosts such as GitHub Pages.
 */
export function publicAssetUrl(path: string, base: string = readBaseUrl()): string {
  const normalized = base.endsWith('/') ? base : `${base}/`;
  return `${normalized}${path.replace(/^\/+/, '')}`;
}

function readBaseUrl(): string {
  // Literal `import.meta.env.BASE_URL` so Vite statically replaces it in both main-thread
  // chunks and module workers.
  return import.meta.env.BASE_URL || '/';
}
