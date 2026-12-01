# Lighter pavements, and a dev shortcut past the departing bus

Date: 2026-11-07
Branch: `claude/pensive-dirac-ypvbfi` (restarted from `main` after #16 merged)
Worktree: none (in place)

## Scope

Follow-up to [`2026-11-07-continuous-pavements.md`](2026-11-07-continuous-pavements.md),
from two things found while running its Playwright suite:

1. The pavement geometry was heavier than it needed to be.
2. Four specs time out waiting for the opening bus to pull away.

## 1. Fewer pavement stations

Stations are at most 2m apart so the probing misses nothing. The geometry doesn't need
them: on the flat world's straight streets every station but the ends interpolated exactly
from its neighbours. `simplifyStations` drops each station its kept neighbours would put
back to within 2cm in plan and 5mm in height (kerb base, top, back edge, ground), never
across a change of `wall`, with at most 24m between two kept stations. Curves, corners and a
changing grade keep what they need. A test pins that the walking surface over a parabolic
grade stays within 6mm of the true kerb top.

On the Nacka start build (`pnpm perf:build -- --runs 3`):

| | stations | pavement vertices | build ms | worst slice ms |
|---|---|---|---|---|
| #16 as merged | 9,911 | about 89,000 | 1512 / 1017 / 904 | 47.3 / 16.1 / 12.8 |
| simplified | 4,248 | 41,808 | 1417 / 1062 / 752 | 40.4 / 16.1 / 11.4 |

Before the pavement change the same build was 1308 / 987 / 794ms. The first run of each is a
cold JIT.

## 2. `sendBusAway` on the dev bridge

The sedan, helicopter and airplane boarding cases of `gta-vehicle-interaction` and
`phone-pickup` wait, after B, for the opening bus to reach `hidden`. The bus's departure
ends after 80m of driving (or when it is off screen, which the runtime never reported).
Under software WebGL in this sandbox the game runs at about a frame a second with the 50ms
clamp, so the drive alone was minutes of wall clock. The sedan case failed identically on
the commit before the pavement change (`a1010b2`, 4.6 min) and with it (4.7 min), as
`2026-11-07-real-elevation-and-title-screen.md` had already recorded.

`window.__NACKA_BUS_RIDER__.sendBusAway()` (dev mode only) sets a flag that the runtime
passes to the lifecycle as `busOffscreen` while the bus is departing. That is an existing
exit (`busLifecycle.ts`, tested), so the bus goes `hidden` by its own path, with its body,
route and signs cleared as usual. The flag is cleared on `hidden` and when a ride is torn
down. The four specs call it once the rider is on foot. The specs still check what they
are about (boarding, the phone); the bus driving 80m away was never under test there.

`vehicle-enter` fails differently (not in the car 60s after clicking ENTER beside the bus
still at the kerb) and is not touched here.

## Verification

```
pnpm check      # lint, typecheck clean; Vitest 207 files, 2510 passed, 3 skipped
pnpm test:e2e   # 32 passed, 1 failed (vehicle-enter), 1 skipped, 1.0h, at 89fe20d
```

The four specs that waited for the bus to drive off (sedan, helicopter and airplane boarding,
phone pickup) pass with `sendBusAway`. `vehicle-enter` fails as it did before this work (not
in the car 60s after clicking ENTER beside the bus still at the kerb), as
`2026-11-07-real-elevation-and-title-screen.md` recorded.

```
pnpm perf:build -- --runs 3   # table above
```
