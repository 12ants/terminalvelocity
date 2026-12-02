# Checkly monitoring for the opening smoke flow

Date: 2026-12-02
Branch: `fix/instant-buildings-lower-facade-lod` (open)
Worktree: none (in place)

## Scope

1. Add the smallest useful Checkly Playwright Check Suite to a repository that already
   has Playwright specs, without migrating the whole e2e suite.
2. Reuse the existing `playwright.config.ts`, select one stable critical flow, and keep
   local behaviour unchanged.
3. Create an email alert channel in code and assign it to every check.
4. Prove it with `npx checkly test --record`, then deploy with `npx checkly deploy`.

## One suite, one spec

The monitor is `e2e/app-smoke.spec.ts` (`@lean`): it loads the world, opens the map and
world settings, and switches to freecam. That is the only spec wide enough to catch a
broken build while short enough not to be a flaky load test under software WebGL.

It is selected by a new `checkly` Playwright project (`testMatch: app-smoke.spec.ts`),
not by `pwTags`, so the existing `chromium` projects keep their exact selection and a
new monitored spec is added by changing one `testMatch`. `checkly.config.ts` references
that project with `pwProjects: ['checkly']`.

`checkly` also gets a longer per-test timeout (420s) than the local suite's 300s, because
Checkly's first world build is slower than a local swiftshader run.

## Monitoring the deployed game, not a bundled dev server

The first version kept Playwright's `webServer` and bundled `src/`, `vendor/`,
`vite.config.ts` and the rest of the app. In the Checkly runner Vite started (`VITE
ready`, `Local: http://127.0.0.1:7790/`) but Playwright's probe never connected and every
run failed with `Timed out waiting 120000ms from config.webServer`. Reproducing the exact
bundle locally worked, so the runner's loopback is the difference, not the app.

`app-smoke` only visits `/`, which the deployed game serves, so `playwright.config.ts`
now uses `https://onana.12ants.workers.dev` when `CHECKLY` is set and skips `webServer`
in that case. Local and CI runs still start Vite exactly as before. `PUBLIC_MONITOR_URL`
overrides the monitored URL for a preview deployment.

Trade-off: the monitor checks what is deployed, so a regression on a branch is only
alerted after it ships. That is the correct target for synthetic monitoring, and it also
means the check bundle is just the spec plus the dependency manifests (`package.json`,
`package-lock.json`).

## Alerting and schedule

`checkly.config.ts` creates one `EmailAlertChannel` for `leonljunghorn@gmail.com` with
failure, recovery and no degraded alerts, and assigns it at suite level. The suite runs
`Frequency.EVERY_30M` from `['eu-west-1']`, with `cli.runLocation: 'eu-west-1'` so local
`checkly test` uses the same region as production. `Engine.node('22')` is explicit because
the package engines still allow Node 20.19, which Checkly rejects as EOL and silently
remaps.

Checkly 9.5.0 is pinned, not 10.x: 10.x's bundler loads an `oxc-parser` native binding
that needs AVX2 and dies with `Illegal instruction` on this Celeron N2940. 9.5.0's
bundler is JavaScript and validates/bundles here. `jiti` is a dev dependency so the CLI
can load the TypeScript configs.

## Verification

```
pnpm typecheck                         # clean
npx playwright test --project checkly --list
                                       # 1 test: app-smoke.spec.ts
npx checkly validate                   # Your project is valid.
npx checkly test --record              # 1 passed, 114s
npx playwright test --project checkly  # 1 passed, 1.8m, via the local webServer
npx checkly deploy                     # confirmation_required (CLI 9.5)
npx checkly deploy --force             # Successfully deployed project "onana"
npx checkly checks list                # Onana opening smoke, 30m
npx checkly checks get d45126ae-...    # eu-west-1, Node 22, alert channel 511993,
                                       # testCommand --project checkly
```

Recorded session: `01a2346a-ca43-747d-b17b-231e979e03f8`
(https://app.checklyhq.com/accounts/ffcaa02d-f4e3-4219-98a2-5af317041fd5/test-sessions/01a2346a-ca43-747d-b17b-231e979e03f8).

## Follow-ups

- The alert email is committed in `checkly.config.ts`. Move it to a Checkly environment
  variable if the address becomes sensitive.
- `npx checkly deploy` on CLI 9.5 exits with a confirmation payload unless `--force` is
  passed; this is not a failure.
- Add a spec to monitoring by matching it in the `checkly` project, not by adding another
  suite.
