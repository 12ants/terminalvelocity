# Faster ground and road build: WebAssembly Clipper, surface workers, no hypot garbage

Date: 2026-12-09
Branch: `claude/faster-ground-roads-17968044746734` (open)
Worktree: none (in place); `.worktrees/main-baseline` and `.worktrees/no-offload` for A/B runs, removed after

## Scope

"Optimize how the ground, roads, bridges and tunnels are generated." Measured first: the
road surface's polygon clipping (clipper-lib, the JavaScript port of Clipper 6.4.2) was a
quarter to a third of a world build's CPU. Of the options put to the user, all four were
chosen:

1. Clipper compiled to WebAssembly.
2. Our own splitter for pinched outlines in `partitionPolygons`.
3. Pure micro-optimizations that leave every `perf:build` fingerprint unchanged.
4. Web Worker offload of the road-surface planning.

## 1. Clipper in WebAssembly

`js-angusj-clipper@1.3.1` is the same C++ Clipper 6.4.2 compiled with Emscripten. Bound
directly in `roads/clipperNative.ts` rather than through the package's wrapper, whose
loader also pulls in a 350 kB asm.js fallback. The module is instantiated by a top-level
await, so every operation stays synchronous: the build is sliced generators
(`buildScheduler.ts`) and cannot wait on a promise mid-slice. `polygonOps.ts` stays the
only file that clips; its API did not change.

Paths cross the boundary as one `Float64Array` written into the WASM heap
(`[count, length, X, Y, ...]`), which the library's own `toPaths` reads. A `PolyTree` is
walked in the order clipper-lib's `PolyTreeToExPolygons` produced, and each child vector,
contour copy and the tree are deleted by hand: embind objects are not garbage collected.
Every operation the module offers, run 20,000 times over, held RSS and the WASM heap flat.

A build's recorded Clipper calls replay 2.3x faster, conversion included. A Nacka build went
from 2.56 to 1.95 s, a streamed one from 1.49 to 1.07 s (Node). 301 of 303 meshes are
identical; the carriageway and the pavements differ by centimetre vertices (0.02 and
0.14 m² of 483,000 and 88,000 m²). The `perf:build` fingerprint moved once, to `598aa5c5`,
and is the baseline for the rest.

## 2. The pinch splitter: measured, then left out

With WASM Clipper the strictly-simple pass costs 29 ms of a Nacka build and 42 ms of a
6 s Sergels torg build, under 1%. A splitter of our own would save less than that, at the
risk of a triangle across a curve the strictly-simple pass gets right. The backlog item in
`todo/performance.md` says so with the numbers.

## 3. Road-surface tiles in workers

`planRoadSurfaceJob` now gathers every tile first and sends the ones its cache does not
have to a `SurfaceTileOffload` (`roadSurface.ts`). A tile's shapes are `tileShapesJob(runs,
box)`, a function of its runs and box alone, so a worker can make them.

- **Wire format** (`surfacePlanProtocol.ts`): runs, outlines and the closed carriageway
  packed into flat float64 arrays and transferred. Structured-cloning a tile's thousands of
  points as objects cost the main thread most of what sending it away saved. Float64, so a
  tile planned in a worker is the tile planned here, bit for bit (unit-tested, and checked
  across 182 tiles in Chromium with real workers).
- **All batches at once** (`surfacePlanClient.ts`). The first version handed a worker its
  next batch when it answered the last. Under SwiftShader that tied every batch to a
  ~100 ms frame of the main thread, and a teleport's rebuild came in 2-3 s *later* than
  without workers. Now a plan's tiles go out at once, three to a message, dealt round the
  pool. Each worker queues them and plans one per task, so a cancel posted after them is
  read before the rest (`surfacePlan.worker.ts`).
- **One pool per page**, `cores − 2` workers (at most 4). The shader warm-up builds a
  second world, and with a pool per world it spawned a second pool, WASM instantiation
  included, only to throw it away.
- **Falls back without a sound**: a flushed build (`scheduler.isFlushing()`, new) never
  sends anything, because flush never returns to the event loop for an answer to come in.
  Node has no `Worker`. A worker that errors is let go, and its tiles are planned here.
- **The worker imports the planner dynamically**, after setting its handler. A module
  worker takes messages from the moment its top-level await starts, and one arriving
  before a handler exists is dropped. Workers are ES modules now (`worker.format: 'es'`
  in `vite.config.ts`); the decode workers were already constructed as modules.

Measured on a teleport 1.6 km away (production build, SwiftShader, 4 cores, two pairs
alternated): the rebuild swapped in at 15.2-15.9 s against 17.0-18.9 s, with 3.7-3.9 s of
main-thread script against 4.2-4.6 s. A dev-build profile put the planner's main-thread
time at about 50 ms (planning 17, receiving answers 26, packing and unpacking 7) against
337 ms. Frame rate was 7.0-7.2 fps against 7.7: SwiftShader renders on the CPU, and the
workers compete with it for cores, which a GPU would not.

## 4. Micro-optimizations, fingerprints unchanged

A heap profile counting collected objects (inspector `HeapProfiler.startSampling` with
`includeObjectsCollectedByMajorGC/MinorGC`; Node's `--heap-prof` keeps only what is live at
exit) put `Math.hypot` at 181 MB of a build's allocation. V8's builtin allocates an array
for its arguments on every call. `world/hypot.ts` has `hypot2` and `hypot3`, the same
arithmetic as V8's builtin: scaled by the larger value, summed with Kahan compensation
(which carries nothing over two terms and does over three), square-rooted and scaled back.
They are bit-identical on the edge cases and on millions of random values (unit test).
They replace `Math.hypot` in the ten files the profile named. `rayCapsule` no longer builds
three arrays per call to walk its end discs. The deck sheets' `near` hands hits over as
numbers, and `heightAt` keeps the nearest hit per way in flat arrays, in first-found order,
so the weighted sum adds up in the same order.

All four fingerprints are unchanged (`598aa5c5`, `099210f7`, `3e51c01c`, `f507538f`). Warm
builds averaged 1.86 s against 1.98 s over three alternating pairs; cold and streamed
builds are within the bench's noise. Small, as micro-optimizations go: what is left is
spread thin.

## Trade-offs and things left undone

- The build waits on the surface workers and does nothing else meanwhile; starting them
  before the ground and collecting them after would overlap the two.
- Only the road surface's tiles go to workers. The sidewalks, the deck sheets and the road
  mesh's partition along the banks still clip on the main thread.
- The first, flushed load plans every tile on the main thread.
- `hypot2`/`hypot3` match V8 to the bit. In other engines they are as accurate as their own
  `Math.hypot` but not identical to it, which nothing depends on.
- Every browser figure is SwiftShader on 4 cores. The worker gain should be larger with a
  GPU, where the main thread is free between frames, but that is not measured.

## Verification

```
pnpm check       # lint clean, typecheck clean, Vitest 323 files, 3759 passed, 3 skipped
pnpm test:lean   # check as above, then 10 @lean Playwright specs passed (8.7 min)
pnpm perf:build  # fingerprints 598aa5c5 099210f7 3e51c01c f507538f
pnpm build       # ok; surfacePlan.worker 0.5 kB + surfacePlanProtocol chunk 198 kB
```

New tests: `tests/world/roads/surfacePlanClient.test.ts` (a plan through fake workers equals
the plan made here, flushed partway, with a worker crashing, cancelled, and with no
workers), `tests/world/hypot.test.ts` (bit equality with `Math.hypot`), two
`isFlushing` cases in `tests/world/buildScheduler.test.ts`.

## Follow-ups

- Overlap the surface workers with the ground's build (todo/performance.md).
- Move the sidewalks' and deck sheets' clipping to the same pool if they show up next.
- A hardware-GPU capture of a streamed rebuild, with and without workers.
