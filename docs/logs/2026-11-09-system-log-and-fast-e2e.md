# A verbose system log for developers, and an e2e check that takes a minute and a half

Date: 2026-11-09
Branch: `claude/nifty-tesla-7ugf5b` (open)
Worktree: none (in place)

## Scope

1. "Create an option for developers to see in-depth system logs that show verbose info on
   what is going on behind the scenes of the game: what is worked on, what is being
   built, etc."
2. "Write a more efficient e2e test that doesn't take very long."

Asked before building: the log extends the existing dev LOG panel rather than a panel of
its own; it covers world builds, streaming and loading, render budget and quality, and
gameplay state; the e2e test does both a smoke check and the street layer following the
player.

## The system log

Dev tools has a **Verbose system logs** switch (`UserSettings.verboseSystemLog`, saved with
the other dev panels, honoured only in dev mode). Turning it on opens the LOG panel, which
now has filters (All, Builds, Streaming, Render, Game, Problems) and a pause that holds what
is on screen while the log runs on. System entries are level `debug`, shown as `SYS`.

- `gameLogger.ts`: `setSystemLogging`, `isSystemLogging`, `logSystem(category, message)`,
  categories `build`, `stream`, `render`, `game`. The buffer is 1000 entries (was 500), so
  a drive across town does not push the warnings out.
- `threeWorld.ts` cannot import from `game/`, so it reports through
  `ThreeWorld.setLogSink`; with no sink (the default) it formats nothing. It logs every
  full, buildings and street rebuild as it starts, is swapped in (wall time, slices, worst
  slice, what was built) or is abandoned, the skyline's queue and when it drains, and each
  render-budget step. The runtime hands it `logSystem` only while the log is on.
- `nackaRuntime.tsx` logs each world load (kind, place, whether the snapshot was cached),
  its arrival with counts and the tile cache's hits, fetches and decodes since it started,
  aborts and failures, the precomputed area, elevation, preloads, bus corridor legs and
  restreams; render options, the frame budget's resolution, shader warm-up and each
  shadow-map redraw for a new world revision; teleports, the car being summoned, bus
  phase changes and physics props being adopted. Every message is built only while the
  log is on (`sys(category, () => message)`).
- The runtime API has `setSystemLog(on)`; App calls it with `devMode && verboseSystemLog`.

## The fast e2e check

`e2e/street-follow.spec.ts`, tagged `@lean`. It seeds a saved resume at the start location
and dev settings with the system log on, so the player is on foot as soon as the world is
up, without NEW GAME's bus ride (minutes of software-rendered wall clock). It checks the HUD
answers Z, that the LOG panel's Builds filter shows the full rebuild, then teleports the
player 150 m sideways and waits for "street layer started" and "street layer swapped in".
Sideways keeps the stream's look-ahead point inside its restream distance, so no new
snapshot builds a street layer of its own in the middle of it.

It runs in 1.4-1.6 min (1.9-2.2 with the dev server starting), not the under-a-minute aimed
for. Timed by phase: the world is up in 5.5 s, the buildings layer goes first after the
move (18 s), and the street rebuild is 505 slices that took 77 s, because under software
WebGL a frame is ~150 ms and the 4 ms build budget fits about one slice. A 480x360 viewport
took that from 2.2 to about 1.6 min. It is the first browser run of the street layer
following the player; the log line it waits on read `street layer swapped in round
(220, 0): 77477 ms over 505 slices, worst 12.4 ms; 227 lamps, 805 props, 23 furniture,
pavements, 0 neon fascias`.

## Trade-offs and things left undone

- Lamp-light handovers are not logged (one a second when driving); nor is each skyline
  cell, only the queue and its draining.
- Saves and loads, and boarding phases below the mode change App already logs, are not in
  it yet.

## Verification

```
pnpm check   # lint clean, typecheck clean, 213 files, 2576 passed, 3 skipped
playwright test e2e/street-follow.spec.ts   # 1 passed, three runs, 1.4-1.6 min each
```

New tests: `gameLogger.test.ts` (system log off keeps nothing; on, debug entries by
category), `DevGameLogPanel.test.tsx` (labels, filters, pause), `userSettings.test.ts`
(round trip), `threeWorld.test.ts` (the sink sees builds start and swap in, and nothing once
taken away).
