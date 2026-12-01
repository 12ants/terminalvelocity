# One bootstrap for people and agents, and a deploy that matches the live site

Date: 2026-11-01
Branch: `claude/practical-bohr-1t8kwa` (open)
Worktree: none (in place)

## Scope

1. "Create better repo initialize scripts for developers and agents."
2. "Make sure that wrangler functions properly to push to Cloudflare", then "create a
   snacka page with wrangler".
3. "Configure my Cloudflare domain settings for osmik.se so our web-app-game is properly
   optimized there."
4. Update the docs to match.

## Bootstrap, doctor and the SessionStart hook

`scripts/bootstrap.sh` is the one entry point; `--agent` makes it terse for the hook.
`scripts/doctor.mjs` (`pnpm doctor`) does the checking, so the two never disagree about
what "set up" means. The doctor uses Node built-ins only, because it has to run before
`pnpm install` on a fresh clone, and its pure parts (`scripts/lib/environment.mjs`) are
unit tested.

- **Deps are reinstalled only when they could have changed.** The bootstrap hashes
  `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` and itself into
  `node_modules/.bootstrap.sha256`, which disappears with the packages and is never seen
  by git. The doctor instead compares `pnpm-lock.yaml` with the copy pnpm keeps in
  `node_modules/.pnpm/lock.yaml`. It first compared timestamps, which flagged an edit to
  `package.json`'s scripts as stale deps.
- **The browser check launches the browser.** That is the only test that tells "pinned
  revision missing" apart from "installed but broken". The e2e run earlier today failed
  every spec at launch: this repo's Playwright pins headless shell 1234, and the cloud
  container ships 1243. With `--export-to <file>` the doctor finds the newest headless
  shell that launches and appends `export NACKA_E2E_CHROMIUM=...` to the file. The hook
  passes `$CLAUDE_ENV_FILE`, so the rest of the session uses that browser.
- **The flag is not `--env-file`.** Node claims that flag for itself even after the
  script name, so `node doctor.mjs --env-file x` exited with code 9 before the doctor ran.
  The bootstrap read that as "no browser" and downloaded one.
- The hook does nothing unless `CLAUDE_CODE_REMOTE=true`, and it runs synchronously.
  An async hook would race the first `pnpm test` of the session.

Measured here: a first hook run takes 25s (install, plus a browser download before the
flag fix); later runs take about 3s, most of it the browser launch probe.

## Cloudflare

The repo's `deploy` script ran `npx wrangler pages deploy ./dist`. The account has no
Pages project called `snacka`, there was no wrangler config to name one, and wrangler was
not a dependency. The live site is a **Worker** named `snacka` with static assets
(`snacka.12ants.workers.dev`). Its deployments read `source: wrangler`, which first looked
like someone deploying from a workstation. They are Workers Builds: the Worker is
connected to this GitHub repo, and the 13:29 deploy is `main`'s `7264b41` passing the
`Workers Builds: snacka` check. Without a config file, that build ran wrangler's
automatic configuration. That presumably chose the single-page-application fallback
described below, since nothing in the repo asks for it. When asked to "create a snacka page", wrangler 4.156 refused to
make a classic Pages project without `--force`: it hands `pages` commands to Workers now.
The owner chose to keep the existing Worker.

- `wrangler.jsonc` describes that Worker: assets only, the compatibility date it already
  had, workers.dev and preview URLs on, and observability logs on as the dashboard had
  them, so a deploy does not quietly turn logs off.
- **`not_found_handling: "404-page"`, not SPA.** The live Worker serves `index.html` with
  a 200 for every unknown path. A tile missing from `/worldcache/tiles/` therefore looks
  like a hit; `vectorTileSource` decodes HTML, fails, and never tries the network. The
  same happens to `/worldcache/areas/manifest.json`, which the live build did not even
  contain. The game has no client routes, so a real 404 (`vendor/404.html`) costs
  nothing.
- `pnpm deploy` is pnpm's own workspace command, so the old script only ran as `pnpm run
  deploy`. It is now `pnpm release` (`wrangler deploy`), with `pnpm release:preview`
  (`wrangler versions upload`) for a no-traffic version with its own URL.
  `build:release` keeps the old pre-step that precomputes the shipped areas.
- wrangler 4.156.0 is a pinned dev dependency (its `allowBuilds` entries were already
  in `pnpm-workspace.yaml`).

Release build: 123 files, 26 MB, largest 12.3 MB (`worldcache/areas/nacka.json`), well
inside the static-asset limits.

## osmik.se

Not configured, because there is nothing to configure yet. The `.se` registry answers
NXDOMAIN for `osmik.se`, so the domain is not registered. It is not a zone in the
account (the token sees `aeniks.com` and `onada.se`), and Cloudflare Registrar does not
sell `.se`. The steps are in `docs/TODO.md` under Hosting. Once the zone is active, these
are the settings worth applying for this game:

- **Custom domain on the Worker** (`routes` with `custom_domain: true` in
  `wrangler.jsonc`), which creates the DNS record and certificate itself.
- **SSL/TLS:** Full (strict), Always Use HTTPS, minimum TLS 1.2, TLS 1.3 on; HSTS only
  once the domain is known to stay on HTTPS.
- **Speed:** HTTP/3 and 0-RTT on, Early Hints on. Brotli is on by default. Leave Rocket
  Loader off: it rewrites script loading, and the game is ES modules plus a Web Worker.
- **Cache rules:** `/assets/*` is content-hashed, so cache it at the edge and in the
  browser for a year, immutable. Give `/worldcache/*` a long edge TTL with a short
  browser TTL, since its file names are not hashed. Keep `/`, `/sw.js` and
  `/manifest.webmanifest` revalidating, which is the static-assets default. The service
  worker relies on that to pick up a new deployment.

## Trade-offs and things left undone

- **Production was not deployed by hand.** Only a preview version was uploaded
  (`6cbae358-snacka.12ants.workers.dev`). The live site keeps the SPA-fallback bug until
  this branch is merged and Workers Builds deploys `main`. On the preview, the manifest is served as JSON, a missing
  tile returns 404, and a cached tile returns 200.
- The bootstrap downloads Playwright's pinned Chromium on a workstation that lacks it,
  but prefers an installed one in agent mode. An agent with neither still gets a download
  attempt, and the report says if that failed.
- **Workers Builds fails on every non-`main` push, because of dashboard settings.**
  `31848bd` (a branch push) failed and `7264b41` (its merge to `main`) passed, and the
  two have the identical tree (`44e88d9`). No branch build ever uploaded a version. The
  log is only in the dashboard, and the agent token has no Workers Builds access, so the
  exact error is unread. It is in `docs/TODO.md`.
- **`build.command` in `wrangler.jsonc`.** I first took it for the branch-build fix; it
  is not (the check stayed red on `11b29c0`). It stays because `main`'s deploy needs it.
  Without a config file, `wrangler deploy` set up and built the Vite app itself; with
  one, it uploads whatever `dist/` holds. Now wrangler runs `build:release` before every
  deploy and upload, wherever they run. Checked locally: starting from an empty `dist/`,
  both `wrangler deploy --dry-run` and `wrangler versions upload --dry-run` build
  first.

## Verification

```
CLAUDE_CODE_REMOTE=true .claude/hooks/session-start.sh   # 25s first run, ~3s after; install skipped when unchanged
  same, with a hashed file changed                       # reinstalled
  same, with only revision 1243 available                # exported NACKA_E2E_CHROMIUM once, exit 0
pnpm exec wrangler deploy --dry-run                       # config valid
pnpm release:preview (wrangler versions upload)           # uploaded, preview URL checked with curl
```

```
pnpm check      # lint clean, typecheck clean, Vitest 186 files / 2313 tests
pnpm test:e2e   # 30 passed (29.3m), Chromium 1243 via NACKA_E2E_CHROMIUM
```

## After the merge

Merged to `main` as `8c68427`, with `pnpm check` green on the merge commit (186 files /
2313 tests). Workers Builds passed on `main` and deployed version `69edb656` at
14:53 UTC, building through `wrangler.jsonc`'s `build.command`. On the live
`snacka.12ants.workers.dev`:

- `/worldcache/areas/manifest.json` returns JSON. The precomputed areas now ship; the
  same URL used to return `index.html`.
- `/worldcache/tiles/14/1/1.pbf` (not cached) returns 404, so the loader goes to the
  network.
- A cached tile and `/sw.js` return 200, and Worker logging is still on.

## Follow-ups

- In `docs/TODO.md`: release `main`, and osmik.se.
