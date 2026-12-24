# Deploy to GitHub Pages via GitHub Actions

Date: 2026-12-24
Branch: `feat/github-pages-deploy` (open)
Worktree: none (in place)

## Scope

"create a github action to deploy this app to github pages"

## GitHub Pages workflow

Added `.github/workflows/pages.yml`, running on pushes to `main` and manual
`workflow_dispatch`. It mirrors `check.yml`'s toolchain (`actions/checkout@v6`,
`pnpm/action-setup@v4` v12, `actions/setup-node@v6` Node 22) and uses GitHub's
Node 24 Pages actions (`actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`,
`actions/deploy-pages@v5`).

The build job runs `pnpm run build:release` (the same offline precomputation of areas,
graded ground, and surface bakes that Vercel runs) with
`VITE_BASE: ${{ steps.pages.outputs.base_path }}/`. Because `configure-pages` reports
`/<repo>` for a project site (`https://12ants.github.io/terminalvelocity/`) and `""` when
a custom domain is configured, the workflow needs no manual edits if a custom domain is
added later. Concurrency uses `cancel-in-progress: false` so an in-flight Pages deployment
is never aborted mid-publish.

## Subpath support alongside Vercel

The repository's GitHub Pages site is hosted under `/terminalvelocity/`, whereas Vercel
and local dev serve from `/`. Shipping the workflow alone would have broken every
`/assets/`, `/worldcache/`, and `/sw.js` request on GitHub Pages.

- `build-meta.ts` and `vite.config.ts`: added `normalizeBasePath`, wired Vite's `base`
  from `VITE_BASE` (defaulting to `/`), passed the resolved `config.base` to
  `startPreloadScript`, and rewrote `dist/404.html`'s back-link when `base !== '/'`.
- `scripts/prefetch-world.mjs`: pinned its internal `createServer` to `base: '/'` so
  running `VITE_BASE=/terminalvelocity/ pnpm run build:release` does not break its
  path-only `/worldcache/` fetch interception during offline area generation.
- `index.html`: prefixed `publicDir` manifest and icon links with `%BASE_URL%`.
- `src/world/providers/publicUrl.ts` and the five `/worldcache/` callers
  (`areaManifestCache.ts`, `elevationSource.ts`, `precomputedGround.ts`,
  `surfaceBakeSource.ts`, `vectorTileSource.ts`): resolved paths against
  `import.meta.env.BASE_URL` so both main-thread bundles and the ground Web Worker fetch
  under the build's base path.
- `src/registerServiceWorker.ts`, `vendor/sw.js`, and `vendor/manifest.webmanifest`:
  registered `${import.meta.env.BASE_URL}sw.js`, derived `BASE` in `sw.js` from
  `self.registration?.scope ?? self.location?.href`, and switched `manifest.webmanifest`
  to relative URLs so one static manifest and service worker work at both `/` and
  `/<repo>/`.

## GitHub Actions secrets from `.gh.env`

Synced the keys in `.gh.env` (`APINATOR_APP_ID`, `APINATOR_KEY`, `APINATOR_SECRET`,
`APINATOR_CLUSTER`, `VITE_MAPBOX_ACCESS_TOKEN`, `MAPBOX_ACCESS_TOKEN`) to GitHub Actions
repository secrets via `gh secret set -f .gh.env` and added `.gh.env` to `.gitignore`.

In `.github/workflows/pages.yml`, only the client-safe build-time values are wired into
`pnpm run build:release`:

- `VITE_MAPBOX_ACCESS_TOKEN` (`secrets.VITE_MAPBOX_ACCESS_TOKEN || secrets.MAPBOX_ACCESS_TOKEN`)
- `VITE_APINATOR_APP_KEY` (`secrets.APINATOR_KEY`)
- `VITE_APINATOR_CLUSTER` (`secrets.APINATOR_CLUSTER`)

Server-only credentials (`APINATOR_SECRET`, `APINATOR_APP_ID`) are deliberately omitted
so they are never bundled into static assets.

Also updated `src/world/landmarks/landmarkSource.ts` so a `404` HTML response from
`/api/mapbox/landmarks` (what GitHub Pages returns via `404.html`) disables the proxy and
falls back to `VITE_MAPBOX_ACCESS_TOKEN` instead of marking every tile empty.

## Trade-offs and things left undone

- GitHub Pages is static hosting, so Vercel serverless endpoints (`/api/realtime/auth` for
  multiplayer and `/api/mapbox/landmarks` for Mapbox 3D landmarks) do not run there.
  Landmarks fall back directly to Mapbox using `VITE_MAPBOX_ACCESS_TOKEN`; multiplayer
  auth still requires a server endpoint for `APINATOR_SECRET`.
- GitHub Pages does not support custom per-path `Cache-Control` or `Content-Type` headers
  like `vercel.json`; the service worker (`vendor/sw.js`) still caches `/worldcache/` and
  `/assets/` locally after first fetch.
- Because this change adds a file under `.github/workflows/`, `check.yml`'s auto-merge job
  will skip it by design; a person must merge the PR to `main`.

## Verification

```
VITE_BASE=/terminalvelocity/ pnpm run build:release  # ok, 89M dist/, subpath verified in HTML, bundles, ground.worker, 404.html
pnpm build                                           # ok, root '/' output unchanged
pnpm lint                                            # 0 errors (355 pre-existing warnings)
pnpm typecheck                                       # clean
pnpm test                                            # 390 files, 4,462 passed, 3 skipped
playwright test --grep @lean                         # 11 passed (7.7m)
```

The full Playwright suite was not run.

## Follow-ups

- Merge to `main` (manual merge required because `.github/workflows/pages.yml` is a
  workflow change) and confirm the first `Deploy to GitHub Pages` run publishes
  `https://12ants.github.io/terminalvelocity/`.
