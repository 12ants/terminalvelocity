# Performance measurement

Part of the [progress folder](README.md). 

- The developer performance panel now sorts frame samples once per refresh instead of once per percentile and stops the exact runtime capture it started during cleanup. The bus alight sampler also avoids allocating a temporary control-point array every simulation tick. App/runtime lint regressions were resolved, including reactive story flags in the developer panel and the missing blob-control method in the App test runtime. See `docs/logs/2026-08-13-performance-and-debug-cleanup.md`.
- `buildScheduler.ts` reports a per-slice duration histogram (`SLICE_HISTOGRAM_BOUNDS_MS`:
  8/16/33/50/100/250ms buckets, plus overflow), not just `worstSliceMs`. Threaded through
  `WorldBuildDiagnostics.sliceHistogram`. Answers the standing TODO gap — "wants a
  per-slice histogram, not just the worst value" — without touching the scheduler's own
  yield behavior or any of the placement generators (trees/lamps/neon are still one
  unyielded block each; chunking those was judged too risky to attempt blind, since their
  spacing/dedupe logic runs across the whole input array and batching would need each
  generator's internals read first). The histogram is the prerequisite for judging whether
  that's an outlier problem or a some-of-every-build problem before spending effort there.
- `performanceMetrics.ts` provides framework-free, bounded frame sampling and a JSON-safe
  report schema. It records nearest-rank frame-time/FPS summaries, long-frame counts, and
  render-budget scale bounds; raw samples are included only for explicit debug output.
- Runtime capture is opt-in through `TerminalVelocityRuntime`'s explicit debug API. It copies post-render
  WebGL counters, current render options, source feature counts, tile-source cache/network/decode
  diagnostics, and world-build diagnostics without retaining mutable renderer or scene objects.
  Renderer/vendor identity uses the privacy-gated debug extension when available and is otherwise
  labelled unavailable; backend classification stays explicit harness metadata rather than a guess.
- Browser automation can opt in with `?perfCapture=1`. That installs the typed,
  schema-versioned `window.__TERMINALVELOCITY_PERFORMANCE__` capture bridge only for the current app mount;
  normal loads create neither the global nor a sampler.
- `pnpm perf:baseline` runs named fresh-context Playwright captures with the normal SwiftShader
  flags by default, writes per-scenario JSON plus a comparison table, and documents the separate
  hardware-mode and cache-comparison boundaries in `docs/performance/README.md`.
- `e2e/performance-capture.spec.ts` pins the bridge contract in a real browser (tagged `@lean`)
  and asserts a plain load installs no global. It exists because the capture script reaches the
  app only through `window.__TERMINALVELOCITY_PERFORMANCE__`, so nothing else would catch a rename.
- A reproducible baseline exists: `performance/2026-08-04-baseline.md`.
  It records three scenarios plus a repeat, and is explicit that its frame times measure
  SwiftShader rather than the game — p50 moved 10.8x between two runs of the same scenario while
  draw calls moved 0.5%. Its durable findings are the counters: six to eight world replacements
  per 30-second window, build slices of 72-186ms against a per-frame scheduler, and 1072 draw
  calls at balanced quality.
- `src/world/terrain/terrain.ts` adds a spatial index (`buildTerrainIndex`/`terrainHeightAtXZIndexed`) over
  the ground-height query, the first optimization taken from the baseline's ranked candidates
  ("spatial indexes for terrain and collisions" — the terrain half; see
  `performance/2026-08-05-terrain-spatial-index.md`).
  `terrainHeightAtXZ` was a linear scan of every landuse/park polygon, called from the physics
  ground callback and bus/on-foot probes every tick (`terminalVelocityRuntime.tsx`) and from every road-point
  and tree/object placement during a world build (`threeWorld.ts`); both now read a memoized 40m
  grid index instead. Measured directly against the real functions (not a reimplementation): 10.7x
  faster over 50,000 queries against a 961-polygon set, with identical output to the linear scan.
  The harness's own build-time capture was not used as the before/after — it moved in the wrong
  direction between runs despite building an almost identically-sized world, the same host-
  contention noise the 2026-08-04 baseline found in frame time. A deterministic (non-timing)
  regression test bounds the index's bucket size in CI. `buildingColliders`/`buildingLayer`'s own
  `terrainHeightAt` calls are unchanged — cached per building id, not a per-frame hot path.
- Both spatial indexes now key their cells by a flat `row * columns + column` integer, and
  **range-check a query against the index's own extent before building that key**. The key is
  only unique inside the extent it was measured from, so a query one column outside it wrapped
  onto the last column of the row below and was handed a bucket from the far side of the world.
  Insertion could never leave the extent, so this was query-side only; every current `anyNear`
  caller re-tests its candidates exactly (`roadClearance` measures a real point-segment distance,
  `doorstep` a real polygon overlap), which is why it cost work rather than answers. `terrain.ts`
  dropped its `` `${cx},${cz}` `` string keys for the same integer scheme `spatialGrid.ts` already
  used: 5.6ms → 3.6ms over 20 000 queries against 1 024 polygons (the linear scan is 71.8ms), the
  difference being a string allocated and hashed per query on a path the physics runs every tick.
  `buildTerrainIndex` also holds oversized polygons aside rather than copying one into thousands
  of buckets, and skips a non-finite bound that would make its fill loop non-terminating.
  `tests/world/spatialGrid.test.ts` is new — the module had no test file of its own. See
  `docs/logs/2026-08-15-rtk-and-spatial-index-keys.md`.
