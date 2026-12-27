# Performance

Frame time, build slices, draw calls, shadows, measurement gaps. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

Ranked, with sizes measured on the live deployment, in
[`performance/2026-11-08-load-and-frame-guide.md`](../performance/2026-11-08-load-and-frame-guide.md).
The latest full benchmark run, with what it found, is
[`performance/2026-12-06-benchmark-run.md`](../performance/2026-12-06-benchmark-run.md).
The older `performance/*` files linked below were not carried over from an earlier repository;
their figures survive only as quoted here and in `docs/progress/` and `docs/logs/`.

The evidence slice is done — see
`performance/2026-08-04-baseline.md`. The terrain
ground-height query now has a spatial index (10.7x faster, measured; see
`performance/2026-08-05-terrain-spatial-index.md`
and `docs/logs/2026-08-05-terrain-spatial-index.md`). In priority order, and deliberately
narrow (broader ideas in [`performance/2026-12-06-optimization-suggestions.md`](../performance/2026-12-06-optimization-suggestions.md)):

- **Compare the next automatic speed test with the one of 2026-12-26 02:44 UTC**: the baked noise
  ([log](../logs/2026-12-26-baked-noise-and-tsl.md)) showed no gain in software rendering. Baking the
  walls' windows was timed and left: at most a tenth of a frame
  ([log](../logs/2026-12-26-what-the-walls-cost.md)).
- **Performance is the default tier since 2026-11-29** (16 m ground grid, Lambert ground,
  320 m sight line, no drawing under the loading curtain;
  `logs/2026-11-29-performance-default.md`).
  `perf:baseline`'s default scenario is now `initial-default` (was `initial-balanced`, which
  measured a tier that is no longer the default); `initial-balanced` remains as an explicit
  Balanced-tier scenario. The landuse is a mesh per tile and variant since the same
  day, without the surface patterns; with them (every tier by default since 2026-12-05,
  "Ground patterns" off is the merged path) it is still a draw call
  and a material per polygon, since each pattern's frame is the polygon's own uniform.
- **Balanced is the default since 2026-12-05** (shadow map, lamp light, full lighting, on
  the coarse grid). Since 2026-12-06 `initial-default` stores no options and measures the
  real default; before that every `perf:baseline` Performance capture measured Balanced
  (unstamped options were migrated), and `perf:build --quality` set only the tier field,
  not its preset. Both fixed; re-baseline on a GPU.
- **The build got ~27% slower between 2026-12-01 and 2026-12-06** (Nacka warm 8.3 s to
  10.4-10.9 s on one machine; objects loaded 540 to 2,057, built roads 889 to 932;
  `perf:drive` at 150 m/s 7.7 s to 11.6 s request-to-swap). Profile both revisions and
  find what the 2026-12-02 reach/detail commits added
  ([benchmark run](../performance/2026-12-06-benchmark-run.md), sections 1-2).
- **Central Stockholm has the worst single slices.** As of 2026-12-13: a Sergels Torg build's worst slice is 37-65 ms (was 57-100 ms before caching sidewalk/carriageway segments and slicing the road-elevation index's spatial-grid build; the 2026-12-06 430-578 ms figure predates this session's fixes and several other slicing passes since, so it is stale). What's left is scattered across many functions in the 10-45 ms range rather than one dominant cost: ~~`platformColliders`~~ (sliced 2026-12-13: its caller now yields between plans, worst build slice 47-53 → 37-48 ms), bridge-railing `sampleEdge`/`smoothRun`, ~~`doorPavingJob`~~ (tuned 2026-12-13: a smaller `WALLS_PER_YIELD`, worst door-paving chain 30-43 → 24-32 ms), ~~the tunnel-geometry chain~~ (sliced 2026-12-13: `buildTunnelGeometryJob`'s ceiling loop now yields by segment, not by ceiling; worst tunnel-chain sample 30-59 → 21-26 ms), `planDeckSheetsJob` (now the largest remaining non-GC hotspot at both test areas), and ~~`buildEndpointGrid`'s own unsliced `createSpatialGrid` call~~ (sliced 2026-12-13: worst build slice 47 → 32.7 ms) ([log](../logs/2026-12-13-dense-area-slices.md), [log](../logs/2026-12-13-dense-area-hotspots-2.md)). The skyline's own geometry build (walls, roofs) is sliced per building since 2026-12-13 too, for a stale cell being rebuilt; worst skyline-pump time there: 22.6-57.8 ms → 8.5-17.3 ms ([log](../logs/2026-12-13-skyline-slicing.md)). Frame times there are noisy — three identical-code 60 s drives showed worst frames ranging 114-170 ms — so trust the build's own worst-slice number over a single drive's worst frame. Gamla Stan shows the same pattern after the fixes too — its own long tail of 10-45 ms chains remains, with GC itself the largest single leaf across every capture at both spots, not yet investigated.
- **Retro off has a 1.4-1.7 s slice** when a snapshot streams in at Nacka
  (`perf:build -- --no-retro`, both runs, 2026-12-06), and the street layer goes in 2.3-2.6 s
  after the world instead of 0.3-0.4 s.
- **The main chunk is 1,263 KB again** (748 KB after the 2026-11-08 split), and three
  dynamic imports in `multiplayer/remoteAvatars.ts` split nothing because the same modules
  are imported statically.
- **Draw calls**: water is one mesh a layer and the skyline one a block since 2026-12-23;
  landuse is one mesh a tile and pattern since 2026-12-13 (56 in view, from 154). A frame at
  Nacka draws 625 calls in the app (shadow pass included).
- **Roads cost about 5% of a SwiftShader frame** (2026-12-14: hiding every road surface,
  paint strip and pavement at Nacka, 3.0 → 3.1 fps at fixed resolution), so the shader was
  left alone. Their ~300k vertices may count for more on a GPU: check on the hardware
  baseline ([log](../logs/2026-12-14-fps-defaults-and-roads-first.md)).
- **`e2e/teleport-ground-first.spec.ts` fails on `main`** at its feet-height check (the
  player stands at the same height after the new ground goes in as before); the order it
  checks passes.
- **The sun's shadow map is cached between re-centres** since 2026-12-13: a pass where
  only bodies moved copies the still city's depth back and draws only them
  (`logs/2026-12-13-static-shadow-cache.md`). Since 2026-12-26 a re-centre and a
  clock step draw the next map ahead, a slice a frame (`logs/2026-12-26-even-frames.md`).
- **See the steady frame rate on a real phone** (2026-12-26, `game/framePacer.ts`): when it
  goes down to 30 or 20 and back is only known from the tests and SwiftShader.
- **Read the first automatic report from a phone** (2026-12-26, Menu > More > Automatic speed
  test, [log](../logs/2026-12-26-automatic-speed-test.md)): `GET /api/speed-test/report` says
  where the reports are. Needs `SPEED_TEST_GITHUB_TOKEN` on Vercel.
- **Check automatic quality on a real phone** (2026-12-23,
  [log](../logs/2026-12-23-automatic-quality.md)): its 45 and 55 fps thresholds and what each
  level saves are only known under SwiftShader. A battery saver's 30 fps cap also takes it to
  the lowest level for nothing. Menu > Speed test
  ([log](../logs/2026-12-23-speed-test.md)) now writes a report to read them from.
- **Fewer triangles at the lowest quality** (2026-12-23,
  [log](../logs/2026-12-23-what-the-phone-said.md)): a phone drew 350 thousand for a frame of
  39 thousand pixels. Bridge pillars and road paint are the largest layers.
- **Night frames still loop over all fifteen spotlights in every pixel** (2026-12-23,
  [log](../logs/2026-12-23-night-lights-by-day.md)); those that are out are no longer sent
  ([log](../logs/2026-12-23-lights-out-are-not-sent.md)). A smaller night set at the lowest
  automatic quality would shorten the loop.
- **See on a phone what hidden ground now saves** (2026-12-27,
  [log](../logs/2026-12-27-the-guides-first-five.md)): walls are drawn first, and what lies on
  the ground promises its depth to the chip, which software rendering cannot show the gain of.
  Take a speed test on a device that says `reversed depth`. The opaque surfaces are otherwise
  still drawn by program before distance; nearest first may now pay.
- **P1 to P3 of the [deep dive guide](../performance/2026-12-27-deep-dive-and-optimization-guide.md)**
  (section 5) are not started: draw calls, slices in dense city, a smaller main chunk, memory.
- **Record a hardware baseline** (`pnpm perf:baseline -- --hardware`) on a real GPU. Every
  frame-time figure so far measures SwiftShader; nothing that depends on frame time can be
  ranked until this exists.
- **The world rebuilds every ~5 seconds during play.** Six then eight completed
  replacements inside a 30-second capture, every capture ending mid-build. Measured in
  counts, not milliseconds, so it is real regardless of renderer. Check replacement count
  against distance travelled from the streaming anchor before changing anything.
  Partly addressed 2026-12-06 (`logs/2026-12-06-restream-hysteresis.md`): turning or
  lapping a block no longer restreams (laps of a 200 m block, 20 replacements to 1 in the
  Node model); a straight drive restreams as often as before, so at boost speed this is
  still ~5 s. Carrying per-way results across snapshots is what is left.
- **Build slices overrun the frame budget 4-11x** (worst 72ms, 186ms, 112ms). The
  scheduler cannot interrupt a slice, so some generator steps are simply too coarse.
  `buildScheduler.ts` now reports a per-slice duration histogram
  (`WorldBuildDiagnostics.sliceHistogram`), so the next capture can show whether this is a
  few outliers or most slices — that data didn't exist before. The tree scatter now yields
  every few hundred cells (2026-10-10, warm worst slice ~2-5 ms; the first use of the
  shared building grid is still one ~10 ms block). The lamps, signals and neon-sign
  placement stages are sliced generators too now (2026-10-13), as is the lamp light map
  bake. Not fixed by the terrain index above —
  that made per-query terrain lookups cheaper, not the scheduler's inability to interrupt a
  slice mid-way; a same-host repeat capture after the index landed still showed
  `worstSliceMs`/`elapsedMs` move (in the noisy, unhelpful direction), consistent with this
  sandbox's already-documented host-contention variance rather than a regression.
- **Long single slices on real data.** Re-profiled 2026-12-13 at Nacka (Node, 60 s drive at
  120 m/s, `logs/2026-12-13-shorter-build-slices.md`): `orderRoadDrawing`, the water loop
  and `indexRoads` no longer show among slices over 8 ms. After that day's splitting the
  longest left (`tonedGroundPlaneGeometry` and the seam pass were split the same day,
  `logs/2026-12-13-ground-plane-and-seam-slices.md`) are Clipper's
  `clipToExPolygons` in `partitionPolygonsJob` (12-18 ms), `revealFade.reveal` (15-16 ms),
  `buildShoreBands` (16 ms), `splatLampLightJob` (13 ms) and the
  occasional one-building `buildFacadeRecord` (15 ms). About a third of slices over 8 ms
  are frames where no one function dominates.
- ~~**A small sidewalk cut can still take about 110 ms**~~ Not worth fixing since
  2026-12-09 (`docs/logs/2026-12-09-faster-ground-and-road-build.md`): with Clipper compiled
  to WebAssembly, the strictly-simple pass in `partitionPolygons` (which splits outlines
  pinched where two contours cross, quadratic in the pieces) costs 29 ms of a whole Nacka
  build and 42 ms of a 6 s Sergels torg build, under 1%. Splitting pinches ourselves would
  save less than that, at the risk of a triangle across a curve.
- **What is left of a streamed rebuild's main-thread time needs the ground's heights**
  (2026-12-09, `docs/logs/2026-12-09-faster-ground-and-road-build.md`). The road surface's
  tiles are planned in workers while the build draws the decks; every Clipper call still
  on the main thread comes to about 185 ms of a teleport's rebuild (the sidewalk tiles
  20 ms of it). The stages that lead now are the deck sheets (339 ms, mostly their sidewalks
  and slabs triangulated onto the ground; since 2026-12-09 their top is fitted to its
  heights, 8% more over central Stockholm's 24 sheets), the parks' drape onto the elevation lattice
  (216 + 160 ms) and the surface's triangulation over the banks (198 ms), each asking the
  ground's heights as it goes. Moving them off the main thread means handing a worker the
  elevation lattice and the relief. Measured under SwiftShader only, where the workers
  compete with the renderer for the same cores.
- **No hardware capture of the opening load's shader timeline.** Every figure so far is
  SwiftShader, which compiles one program at a time.
- **Draw calls at balanced quality** (1072 for 225 buildings, 3221 roads, 949 parks, before
  the skyline). Since 2026-11-01 the buildings past the near tier are one draw per 128 m
  cell and the near tier is about half as many buildings; since 2026-12-01 near-tier roofs
  are also merged by material key into one mesh per roof material bucket; not yet
  re-measured on hardware. Ranked last: most likely of the three to be a software-rendering
  artifact.
- ~~**Street detail runs out ahead of a long drive.**~~ Done 2026-11-09: the street layer
  follows the player (`docs/logs/2026-11-09-street-layer-follows-player.md`), and keeps up
  at the car's boost since the same day's streaming pass
  (`docs/logs/2026-11-09-world-keeps-up-at-speed.md`): a street rebuild is 80-215 ms over
  300-400 slices at Nacka (Node), was 257-454 ms over 700-820. The pavements were four
  fifths of it. Not yet measured in a browser, and the skyline only builds when nothing
  else is.
- **The next CPU hogs of a full rebuild** (profiled 2026-11-09 at Nacka, Node, share of a
  full rebuild's CPU): the first street layer of a snapshot plans its pavements from
  scratch (about a quarter; the plan cache is per snapshot), `planRoadCorridorsJob` (11%),
  `buildRoadGeometry` with `roadDeckSamples` and the drape (10%), `planRoadJunctionsJob`
  (7%), park geometry (5%), the road elevation profiles (5%), the tree scatter (4%). Most of
  a new snapshot is the old one's ground again; carrying per-way results across snapshots
  (pavement runs, road ribbons) is the large win left, and needs a way to tell that a way
  and everything round it are unchanged between two snapshots.
  Rechecked 2026-12-13: the pavement plan's tiles, their triangles and sidewalk pieces are
  cached by content across snapshots now; about 80% of the misses are tiles 900-1300 m out
  at the road reach's edge, most of the rest at the footpath reach's (~550 m). Planning a
  tile once with every path touching it would need paths taken in to the reach plus a
  tile's diagonal in every other stage too (profiles, junctions), for perhaps 2-3% of a
  rebuild's CPU; not done.
- **The number of street lamps a street layer builds varies from run to run** (seen 2026-12-27 at
  Sergels Torg with `perf:build`, on unchanged code,
  [log](../logs/2026-12-27-bridge-edges-in-slices.md)), so its fingerprint cannot be compared.
- **Large memory clean-ups are the longest stops left on a drive** (2026-12-27,
  [log](../logs/2026-12-27-less-thrown-away-on-a-drive.md)): 40 to 90 ms with the processor
  slowed three times. They follow what each new piece of map keeps for a while, some 200 MB in
  36 s; the short-lived memory is a quarter less since. The colliders of an arriving snapshot
  (`buildingLayer.setWorld`, 15-20 ms) are still one slice.
- **`perf:drive` is Node only.** It models a frame as a fixed draw cost plus the builder's
  pump; check the same drives in a browser (`perf:baseline`) and on a GPU before tuning
  `FAST_WORLD_BUILD_BUDGET_MS` or the street lead further.
- ~~**Trees are one instanced batch per kind**~~ Done 2026-12-13: lamps and trees are drawn
  a 128 m cell a batch, kept across street layers while unchanged, and built nearest first
  after the layer goes in (`logs/2026-12-13-lamp-and-tree-cells.md`). Their draw calls went from
  9 to about 100 at 128 m cells, so they are 256 m cells since the same day
  (`logs/2026-12-13-fewer-draw-calls.md`); check on a hardware capture that per-cell culling
  pays for what is left.
- ~~**The GPU upload of a swapped-in world is one frame.**~~ Done 2026-12-27 for the street and
  building layers as well ([log](../logs/2026-12-27-less-at-once-and-less-in-memory.md)), up to 4 MB a frame.
- **`bufferSubData: srcOffset + length too large`** is warned of two or three times after a
  library car is spawned (seen 2026-12-27, also before that day's changes): some update range
  reaches past its array. Not looked into.
- **Two programs still link after the curtain**: the boxman's and the shadow depth
  material's, 1.2-3.3s each under SwiftShader on a first visit (seen 2026-11-01 by logging
  links in the page). The shader warm-up world has no boxman and draws no shadow pass.
- **The skyline by day has not been looked at**: the opening keeps the clock at night and
  the screenshot script could not move it.
- The capture sampler records one sample per rendered frame, so sample counts collapse
  exactly when frames are slowest. A wall-clock-paced sampler, or a minimum sample count
  rather than a fixed duration, would fix it.
- **Capture schema gap**: JS heap size and instanced-mesh counts are in the backlog's
  required metric list but not in `PerformanceCaptureSnapshot`/`PerformanceReport` yet.
  Needs a deliberate `schemaVersion: 2` bump, not a quiet field addition.
- **Building-collider terrain lookups** (`buildingColliders.ts`/`buildingLayer.ts`) still
  call the plain linear `terrainHeightAt`, not the new indexed version — left alone because
  they're cached per building id and gated behind a 25m refresh-distance check, a different
  cost profile from the per-query hot paths the index was built for. Revisit only if a
  measurement shows it matters.
- **Two 2026-12-05 costs measured only under SwiftShader**:
  the curtained preview's frames (paced to 12% of the main thread, +4-5 s on a Nacka load
  there) and the surface patterns on Performance, a landuse mesh a polygon again (about 480
  draws at Nacka). Check both on a hardware capture.

## Road surface build (2026-12-12)

Profile of a Nacka build (about 20 s CPU over 3 builds): GC 4.3 s, Clipper wasm 1.2 s,
`triangulateOnGroundJob` 2.9 s, `doorPavingFor` 1.9 s, `streetTileSidewalkJob` 1.7 s,
`planDeckSheetsJob` 1.7 s.

- **Measure the sidewalk-worker change in a browser.** Sidewalk planning now runs in the
  surface-plan workers; only unit tests and `perf:build` (no workers) have run. The
  `subtractCutsJob` Float32 change was one noisy run (6.3 s to 5.1 s cold).
- Move deck-sheet clipping and park drape to workers (needs a ground-height snapshot).
- Speed up `bridgeDecks.near` and the walkable index behind `doorPavingFor`.
- Cache per-tile surface outlines across streamed snapshots; cut short-lived arrays in
  the surface jobs (GC is the largest single cost).
- Check the 17 s teleport surface build on a real GPU.

## Far bridge decks (2026-12-27)

- The decks past 200 m are the largest street part left at Sergels torg: about 19,600
  triangles in a picture. The simplifier barely helps (115,500 to 81,200 built); a plain far
  model of a deck would ([log](../logs/2026-12-27-slabs-along-the-street.md)).
