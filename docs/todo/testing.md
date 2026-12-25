# Testing

Test coverage and the e2e harness. Part of the [backlog](README.md); anything finished
moves to [`progress/`](../progress/README.md) and gets a `logs/` entry.

- ~~The dev server Playwright starts watches the whole checkout, `.worktrees/` included, so
  creating a worktree there (the convention in AGENTS.md) during an e2e run full-reloads
  the page under the spec running at that moment (2026-11-01: `phone-pickup.spec.ts`).
  `server.watch.ignored` in the Vite config could leave `.worktrees/` out.~~
  Fixed 2026-12-03: `server.watch.ignored` in `vite.config.ts` excludes `**/.worktrees/**`.

- ~~`tests/` is outside `tsconfig.json`'s `include`, so nothing type-checks the tests.~~
  Fixed 2026-11-01: `pnpm typecheck` covers `src/`, `tests/` and `e2e/`.

- **`tunnels.spec.ts` "draws the rails and sleepers ... runs trains on it" depends on the
  hour** (seen 2026-11-27): the spec polls the bridge's `first` car until it is not at a
  stop, but `first` is always the same car (`tunnelDebugBridge.ts` exposes one `first`, not
  a list to scan), so when that car is berthed the 90 s poll fails. The timetable is a
  function of the clock. Fix by either exposing a moving car on the bridge (a `moving`
  field) or setting the clock in the spec, rather than waiting on whichever car is `first`.
- ~~`tests/App.test.tsx`'s "opens the map straight from MAP" failed in the full-suite run
  of 2026-12-10 (3,726 passed, 1 failed) at `findByRole('dialog')`: the 1 s default
  `findBy` wait, starved by parallel workers on a saturated machine. It passed alone.~~
  Fixed 2026-12-10: `configure({ asyncUtilTimeout: 5000 })` in `src/test/setup.ts`.
- ~~`roadElevationProfile.test.ts`' "yields more often on more roads" could pass 5 s in a
  full run (2026-12-23), though it passed alone.~~
  Fixed 2026-12-23: it has 20 s.
- No test covers the opening ride end to end. It needs a runtime harness that can fake a
  world-ready transition, which does not exist yet.
- e2e specs assert structure, not pixels. A screenshot-diff job would catch the class of
  regression (z-fighting, shadow acne, missing surfaces) these changes keep touching.
- Nothing asserts that a sign, gauge or in-world display faces the player. Two of them
  were pointed the wrong way for a while and only a screenshot found it; `busModel` now
  pins its three, but the general problem is unsolved.
- ~~**Five `hud-mobile.spec.ts` specs fail since the start menu (2026-11-08, `c74ef3c`).**
  "Escape closes the active overlay", "1024x768 keeps desktop actions reachable" and the
  three touch layouts open `/` and wait for the in-game Menu button, which the start menu
  now hides until the game starts; the one spec that goes through `gotoWorldReady` passes.
  Seen 2026-11-09, identical on the commit before the street-layer change. They need to
  pass the start screen first.~~
  Fixed 2026-12-03: the two desktop specs now use `gotoWorldReady`. The three touch
  layouts still open `/` because their route aborts tile fetches, so the world never
  reaches ready; that spec needs its own route that allows the tile requests.
  Both `world-inspector.spec.ts` specs fail the same way (seen 2026-12-24): they wait on `/`
  for the Menu button without starting a game.
- `e2e/street-follow.spec.ts` (`@lean`, 2026-11-09) takes 1.4-1.6 min, most of it a street
  rebuild advancing about one slice per software-rendered frame. A spec-only way to give
  the build more of each frame, or a lighter scene to draw while it builds, would bring it
  under a minute.
- **`tunnels.spec.ts`'s "draws the rails and sleepers ... and runs trains on it" times out
  late in the lean slice.** On 2026-11-27 it failed twice as the eighth heavy spec of a
  `pnpm test:lean` run. It waits 60 s for the first sleeper of the track round the player,
  and got none. It passed alone straight after both times (45 s), and in a run of its
  file. The street layer that draws the track is built a slice a frame, and the spec's
  wait is wall clock, so a machine slowed by the specs before it can run out of time.
  Either the wait is measured in game time, as `ball-form.spec.ts` measures its roll, or
  the spec waits on the street layer's build being done.

- **`e2e/winnebago.spec.ts` fails at line 86.** The walk down the cabin corridor (`w` held
  until the walker's local z is under -0.4) never gets there. Seen three times on
  2026-12-05, including at 386455c before the crash-damage work, so it predates it. The
  last hint shown was `E · STEP OUT`.
- **The three touch layouts in `hud-mobile.spec.ts` fail (seen 2026-12-25).** They go to `/` and
  look for the Menu button, which waits behind the title screen. They need to get past it first.
- `e2e/teleport-ground-first.spec.ts` fails, on main too (seen 2026-12-25): the feet stand
  at the same height (52.17 m) before and after the new ground goes in at Ryssbergen South,
  where the spec expects at least half a metre between them.
