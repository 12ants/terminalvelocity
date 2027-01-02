# Loading and streaming

First load, the tile and snapshot caches, Hills reloads. Part of the [backlog](README.md);
anything finished moves to [`progress/`](../progress/README.md) and gets a `logs/` entry.

- ~~Persist the tile cache to IndexedDB so a reload of the same area is instant. A cheaper
  first step: let `vendor/sw.js` answer `/worldcache/` cache-first under a versioned name.~~
  Done 2026-12-01: `vendor/sw.js` serves `/worldcache/{tiles,elevation,areas}/` cache-first
  under `terminalvelocity-worldcache-v1` (with `manifest.json` network-first) and `tileDbCache.ts`
  persists live OpenFreeMap vector tiles and Mapterhorn elevation tiles in IndexedDB
  (`docs/logs/2026-12-01-osm2world-world-and-fast-load.md`).

- **Houses are not the load-in bottleneck; surfaces are** (measured 2026-12-03,
  `pnpm perf:build`, Nacka, flat world). A full build is ~8 s over ~4450 slices, of which
  the near tier is 53 buildings and the skyline ~0.3 s; the rest is roads (889), parks
  (477), water and ground. Since 2026-12-05 a curtained load goes into the scene from its
  ground on and fills in over it (`RebuildOptions.preview`,
  `logs/2026-12-05-ground-first-slopes-patterns.md`),
  so build order now decides what shows first; the houses come after the surfaces, and the
  lever for them is still cutting total build work, chiefly
  the cross-snapshot surface reuse below. `buildBuildingsInto` was trimmed (one
  `buildingRecord` per building instead of two, the memoized terrain index reused); the
  fingerprint is unchanged (`453b6234`), so it is a tidy-up, not a speed-up.
- Left from the 2026-11-08 load pass (details in
  [`performance/2026-11-08-load-and-frame-guide.md`](../performance/2026-11-08-load-and-frame-guide.md);
  the rest of it landed, see `docs/logs/2026-11-08-load-optimisations.md`):
  - ~~Confirm on the deployment that the header rules took effect.~~ Done 2026-12-22:
    `/assets/` was immutable, the tiles were not compressed and now are
    ([log](../logs/2026-12-22-vercel-caching.md)).
  - ~~Preload the areas manifest and the start area from `index.html`.~~ Done 2026-12-22:
    the first world is ready about 0.3 s sooner
    ([log](../logs/2026-12-22-start-area-preload.md)).
  - ~~GLBs go over the wire uncompressed~~: the boxman and the gta vehicles are meshopt and
    WebP since 2026-11-29 (2.3 MB to 0.6 MB, `scripts/compress-models.mjs`). The horse
    is 30 KB as `scripts/rig-horse.mjs` writes it and loads through the shared `gltfLoader()`.
    Left: the blob (off).
  - `renderer.compileAsync` for the warm-up, judged on a hardware capture only.
  - ~~The precomputed area is still parsed on the main thread (31-49 ms in Node here).~~
    Done 2026-12-01: `areaManifestCache.ts` parses `/worldcache/areas/*.json` in the
    `vectorTileDecodeClient` worker pool via `parseAreaJson`.
  - Turning Hills up from 0 reloads the current place; streamed snapshots taken flat stay
    in the snapshot cache under their own key until evicted. So does switching quality
    between Performance (16 m ground grid) and Balanced or High (8 m) since 2026-11-29.
- **What the deploy could plan next** (2026-12-22,
  [log](../logs/2026-12-22-surfaces-planned-at-deploy.md)): the bake now has the real ground
  in Node, so the other main-thread work of the first surfaces build can follow, if its size
  is worth it: draping onto the ground grid (about 0.45 s profiled in Chromium at Nacka), deck
  sheets (0.30 s), road profiles (0.25 s) and the surface's triangulation (0.21 s). Those are
  finished vertices or heights rather than outlines, so weigh the download first. The bake
  covers the start area only. Since 2026-12-27 it also holds what the clipper answers in that
  build ([log](../logs/2026-12-27-less-at-once-and-less-in-memory.md)): 0.17 s for 148 KB.
- **Load timeline, 2026-12-07** (Nacka, SwiftShader, warm; `terminalvelocity:load:*`
  marks): data 2.1 s, ground 2.6 s, built 7.8 s, curtain gone about 11.3 s. In Node,
  `buildSurfacesInto` is 6.4 s of a 15.3 s profile, Clipper 1.5 s self, GC 2.9 s. No safe
  quick win: the cost is clipping and allocation over many surface jobs. Next: surface
  planning and Clipper in a Web Worker; per-tile surface outlines cached across
  snapshots; fewer short-lived arrays in the surface jobs
  ([log](../logs/2026-12-07-roads-level-tunnels-load.md)).
- **Ground first, 2026-12-09** ([log](../logs/2026-12-09-ground-first-load.md)): data 1.8-2.6 s,
  ground 2.2-3.1 s, built 6.4-7.6 s (Nacka, SwiftShader, warm). Left: the first preview
  frame of each new layer is 1-3 s under SwiftShader (its buffers and draw routines), paid
  once; the roads-only stage now often passes between preview frames. Water goes in with
  the landuse, so for that moment the ground has holes where the lakes will be.
- **A teleport's surfaces are slow in play under SwiftShader** (2026-12-09,
  [log](../logs/2026-12-09-teleport-ground-first.md)): ground in 1.8 s after the data, then
  17 s for the surfaces on the in-play share of a slow software frame. Needs a hardware
  capture before it is worth more than that.
- **The first frame of the first world is still one long frame** (about 4 s under
  SwiftShader, 2026-11-29): the GPU side uploads 23 MB of buffers and, under SwiftShader,
  compiles its draw routines on the first draw. Program links and uniform lookups are
  primed before it (`programPrimer.ts`). A streamed world's buffers go up over the frames
  before it swaps in since the same day (`uploadStagedJob`: empty draw ranges, a few
  megabytes a frame), but under the curtain no frame is drawn for that to ride on. Both
  need a hardware capture to judge.
- **Before the first ground, 2026-12-23** ([log](../logs/2026-12-23-landuse-flicker-and-roads-sooner.md)):
  half of what is left between the data and the ground is the road profiles and the tunnels'
  cuttings, needed only for the holes in it. Ground with no cutting near the player could go
  in first. Before the roads it is door paving, deck sheets and railings.
- **The dense city outruns the builder at 100 m/s and over** (2026-11-29,
  `logs/2026-11-29-facades-and-fast-driving.md`).
  A streamed world there is 5-6 s of building, and the roads' end comes into sight in
  about half the frames from Slussen to Odenplan (`pnpm perf:stream -- --speed 100 --from
  18.0717,59.3195 --to 18.0490,59.3428`). Every snapshot builds all its surfaces again
  though most were built by the last: reusing the road surface's triangulation per tile
  and the landuse per polygon is the fix that scales. That needs the next item first.
- **A way's elevation profile differs from one snapshot to the next.** Bridge decks were
  measured moving by 1.4 cm at the median and up to 2.7 m for the same way. A bridge
  visibly settles as a world goes in, and the deck sheet cache, whose signature takes
  the heights, hit 12 times in 78. The profile takes in the roads and water within the
  build's reach.
- **Lights and pavements sooner, 2027-01-02**
  ([log](../logs/2027-01-02-lights-and-pavements-sooner.md)): the street layer now keeps up
  while the next world builds. Left: time a load and a drive on a phone; a streamed world is 1
  to 2 s later for it, and each snapshot's first street layer still plans its pavements from
  scratch, where carrying the plan across needs stable profiles.
- **Ultra ground is not baked** (2026-12-22, [log](../logs/2026-12-22-precomputed-ground.md)):
  its z14 tiles are not committed, so High still decodes and grades live. Committing them for
  the six places would let the same script bake it.
- **Roads first, 2026-12-23** ([log](../logs/2026-12-23-roads-first-loading.md)): left: a
  hardware capture of the first load, whose `built` mark moved later under SwiftShader while
  the curtain lifts at the same time; and High's 8 m ground still ends its roads at 1600 m.
