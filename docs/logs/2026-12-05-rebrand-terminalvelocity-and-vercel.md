# Rebrand to terminalvelocity, move hosting to Vercel, and clean the repository

Date: 2026-12-05
Branch: `rebrand/terminalvelocity` (open)
Worktree: `.claude/worktrees/rebrand-terminalvelocity`

## Scope

1. Copy `12ants/hello` into a new repository, `12ants/terminalvelocity` (history kept).
2. Call the game terminalvelocity everywhere, replacing the names it had during
   development (nacka, snacka, onana, hello, terminal-velocity).
3. Keep only what is used; deploy with Vercel; disable Checkly and Vercel Speed Insights.
4. Update CLAUDE.md, AGENTS.md, README.md and the other docs to match.

## Naming

`terminalvelocity` (one word) is every machine-readable name: package, storage keys
(`terminalvelocity.resume.v1`, `terminalvelocity:user-settings`, ...), service worker
caches, User Timing marks (`terminalvelocity:load`), console prefixes, debug globals
(`window.__TERMINALVELOCITY_*__`), env vars (`TERMINALVELOCITY_E2E_CHROMIUM`,
`TERMINALVELOCITY_URL`). Code identifiers follow the same rule (`nackaRuntime.tsx` is
`terminalVelocityRuntime.tsx`, `createNackaRuntime` is `createTerminalVelocityRuntime`, the
story project is `terminalvelocity-opening`). "Terminal Velocity" stays the human-facing
title, as it already was in `index.html` and the manifest.

Nacka is also the real place the game starts in, so the geographic uses stay: prose such
as "in Nacka", `START_LOCATION_NAME`, the precomputed area file `nacka.json`, the
`nacka-world` procedural area id, and the phone carrier. `nacka-world` matters: it is an
input to the facade style hash, and renaming it restyled buildings (caught by
`facadeRenderer.test.ts`, batches 1 -> 2). Pointers to the external `nacka` repository
(where the blobby prototype lives) also stay. Provenance names (`gta*`, `boxman`,
Sketchbook, blobby) are not former names of this project and were left alone.

Storage keys were renamed without a migration: a new Vercel origin starts with empty
storage anyway.

## Hosting: Cloudflare to Vercel

Removed `wrangler.jsonc`, `vendor/_headers`, the `release` / `release:preview` scripts,
the `wrangler` devDependency, `workerd` in `pnpm-workspace.yaml`, and doctor's Cloudflare
credential check (with `wranglerConfigPaths` and its test). `vercel.json` now holds the
build (`pnpm run build:release`, output `dist/`), and the `_headers` rules translated to
Vercel `headers`. It has no rewrites on purpose: a SPA fallback would answer a missing
`/worldcache/` tile with `index.html` and a 200. Vercel serves `dist/404.html` instead.

`scripts/bench-world-stream.mjs` borrowed `sharp` from wrangler's miniflare. It now imports
`sharp` directly and says to `pnpm add -D sharp` when it is missing.

Checkly (config, devDependency, the `checkly` Playwright project and the monitor URL) and
`@vercel/speed-insights` were removed. `package-lock.json` existed only for Checkly and is
gone; `pnpm-lock.yaml` is the one lockfile.

## Cleaning

- Unused GLB models (npc/, props/, animals/, horse2.glb), `.kilo/`.
- Historical session logs, plans and specs (`docs/logs/*` except the template,
  `docs/plans/`, `docs/specs/`, `docs/superpowers/`): they are in the git history. Links to
  them were removed or turned into plain text.
- Docs said `npm`/`yarn` were refused by a `preinstall` guard; there is none, so the docs
  now just say pnpm-only. Docs and the screenshot and baseline scripts said `pnpm dev`
  served on port 7777; it serves on 3000, and they now agree.
- `PROJECT_ANATOMY.md` regenerated.

## Trade-offs and things left undone

- The Vercel project itself is not created or linked; see `docs/todo/hosting.md`.
- The performance guide's Cloudflare cache and compression figures describe the old host
  and are marked as worth re-measuring on Vercel.
- Plain-text mentions of old log file names remain in PROGRESS.md and `docs/todo/`; the
  files are in the git history.
- The full e2e suite was not run (most of an hour); see Verification.

## Verification

```
pnpm lint            # clean (needs NODE_OPTIONS=--max-old-space-size=4096, as bootstrap sets)
pnpm typecheck       # clean
pnpm test            # 294 files, 3484 passed, 3 skipped
pnpm build:release   # ok; dist/ has 404.html and sw.js, no _headers
```

## Follow-ups

- Create the Vercel project from `12ants/terminalvelocity` and check the first deployment
  (`docs/todo/hosting.md`).
