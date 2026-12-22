# Benchmark run: every harness, on a low-end laptop

Date: 2026-12-06. Revision `b1fdbc8` (main), compared against `648869e` (2026-12-01, the
oldest commit in this repository's history). Every number here was **measured** on the
machine below in this session; nothing is inferred. Raw outputs were not committed; the
commands to reproduce each table are at the end.

## Headline findings

1. **The world build got about 27% slower in five days.** The same Nacka build, same
   machine: warm 8.3 s on `648869e`, 10.4-10.9 s now; cold 11.3 s to 14.5 s; peak memory
   0.80 to 0.93 GB. The input explains most of it: point objects loaded at Nacka went from
   540 to 2,057 and built roads from 889 to 932 (the 2026-12-02 commits that extended road,
   bridge and railway reach and added OSM2World detail). Street-layer rebuilds went from
   0.37-0.81 s to 0.59-1.11 s despite 2026-12-06's thinner trees and wider lamp spacing.
2. **Central Stockholm costs twice the start area.** Sergels Torg builds in 22-25 s and
   Gamla Stan in 21-25 s against Nacka's 10-15 s, with 25-63 slices a build over 50 ms, and
   a streamed rebuild at Sergels Torg has single slices of **430-578 ms**.
3. **On a slow CPU the world does not keep up with any driving speed.** In `perf:stream`
   (real data, real time, out of Nacka towards Sergels torg) a snapshot goes in 20-35 s after
   it is asked for at every speed; even at 30 m/s the edge of the built roads is in sight
   in 90% of frames. Data arrives in 0-6 s: the builder is the bottleneck, not the network
   (online and `--offline` runs are the same within noise).
4. **Retro off has a 1.4-1.7 s single slice** when a snapshot is streamed in at Nacka
   (`perf:build --no-retro`, both runs). Retro is on by default, so only players who turn it
   off meet it, but it is the worst stall measured anywhere in this run.
5. **Two harness bugs made tier comparisons wrong; both are fixed on this branch.**
   `perf:baseline` measured Balanced whenever it asked for Performance, and
   `perf:build --quality` changed only the `quality` field, not the tier's preset. See
   "Harness fixes" below. The corrected Performance tier builds 10-11% faster than Balanced.
6. **The main JS chunk is 1,263 KB** (441 KB gzip), up from the 748 KB that
   [the 2026-11-08 guide](2026-11-08-load-and-frame-guide.md) reached after its split.
   First load fetches 2.46 MB of JS (761 KB gzip) before MapLibre, which is lazy.
7. **No GPU frame-time number exists yet, and this machine cannot make one headless.**
   Headless Chromium falls back to SwiftShader even without the SwiftShader flags, and under
   SwiftShader this CPU draws a frame in 1-5 s.

## Machine and method

| | |
| --- | --- |
| CPU | Intel Celeron N2940 (Bay Trail, 2014), 4 cores at 1.83 GHz |
| Memory | 7.6 GB |
| GPU | Intel Atom Z36xxx/Z37xxx integrated (not reachable from headless Chromium) |
| Node | 26.8.2; Chromium 159 (Playwright's) |

This is a floor, not a typical player's machine: `perf:build`'s Nacka build, which
[progress](../progress/changes/2026-12-03-house-load-in-time.md) put at "~8 s" on 2026-12-03 on an unstated machine, takes
10.4 s warm here. Every Node benchmark ran alone (sequentially, nothing else heavy on the
machine), so numbers within this file compare; against other files, compare ratios.

Slice histograms use `SLICE_HISTOGRAM_BOUNDS_MS` (8, 16, 33, 50, 100, 250 ms and over);
"over 50 ms" below is the sum of the last three buckets.

## 1. World build (`pnpm perf:build`)

One build of a snapshot in Node from the shipped tile cache, pumped at 12 ms like the
loading curtain; then three street-layer legs east, then the snapshot streamed in again.
Flat ground (no WebP decoding in Node). Balanced tier unless stated.

### By location

| Location | Data load | Cold build | Warm build | Slices | Worst slice | Slices >50 ms (cold/warm) | Street legs | Streamed: world in | Streamed worst slice | Peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Nacka (start) | 1.9 s | 14.5 s | 10.4-10.9 s | 4,981 | 99 ms | 22 / 4-6 | 0.59-1.11 s | 4.9-5.7 s | 75 ms | 0.93 GB |
| Ryssbergen South | 2.6 s | 12.8 s | 9.9 s | 3,994 | 123 ms | 24 / 9 | 0.64-0.87 s | 7.2-7.8 s | 76 ms | 0.85 GB |
| Sickla | 3.4 s | 14.9 s | 11.8 s | 4,882 | 106 ms | 26 / 8 | 0.55-1.12 s | 6.0-7.5 s | 159 ms | 0.93 GB |
| Gamla Stan | 4.4 s | 24.5 s | 21.0 s | 6,058 | 246 ms | 63 / 43 | 0.38-1.08 s | 14.5-15.6 s | 334 ms | 1.12 GB |
| Sergels Torg | 4.6 s | 25.4 s | 22.1 s | 7,034 | 366 ms | 40 / 25 | 0.72-1.36 s | 12.0-13.2 s | **578 ms** | 1.23 GB |
| Djurgården | 2.4 s | 6.0 s | 4.1 s | 3,249 | 77 ms | 10 / 1 | 0.14-0.23 s | 1.9-2.2 s | 42 ms | 0.73 GB |

Fingerprints were identical between runs of each location, so the build is deterministic.

### By tier (Nacka), with the preset fix

| Tier | Builds (cold / warm) | Worst slice | Built near buildings / roads / objects | Street legs | Lamps / props, leg 1 | Fingerprint |
| --- | ---: | ---: | --- | ---: | --- | --- |
| Performance | 12.2 / 9.3 s | 162 ms | 10 / 890 / 60 | 0.45-0.89 s | 288 / 1,080 | `f7962d9e` |
| Balanced | 13.8 / 10.4 s | 103 ms | 53 / 932 / 92 | 0.57-1.23 s | 356 / 1,084 | `6986953a` |
| High | 14.0 / 10.7 s | 117 ms | 53 / 932 / 92 | 0.56-1.18 s | 356 / 1,084 | `43e7f07e` |

Before the fix all three built Balanced's world except for what reads `quality` directly,
and timed within noise of each other (Performance 10.9-11.4 s warm, High 10.0-10.6 s). Balanced's
fingerprint is the same as before the fix, so the default path did not change. High's preset
sets nothing the Node build covers beyond the tier itself; its cost is on the GPU side.

### Retro off (Nacka)

`--no-retro`: warm build 11.8 s (Balanced with retro: 10.4-10.9 s), street leg 2 rebuilt
in 1.3-1.5 s over 603 slices (legs 1 and 3 not rebuilt), and the streamed snapshot's worst
slice **1,438 ms and 1,702 ms** in the two runs, with the street layer going in 2.3-2.6 s
after the world (0.3-0.4 s with retro). Not investigated further here.

## 2. Against 2026-12-01 (`648869e`)

The old tree was exported with `git archive` and run against today's `node_modules`.

| | `648869e` (2026-12-01) | `b1fdbc8` (today) | Change |
| --- | ---: | ---: | ---: |
| Nacka objects loaded | 540 | 2,057 | 3.8x |
| Built roads / objects | 889 / 36 | 932 / 92 | |
| Cold build | 11.3 s | 14.5 s | +28% |
| Warm build | 8.3 s | 10.4-10.9 s | +25-31% |
| Street-layer legs | 0.37-0.81 s | 0.59-1.11 s | |
| Streamed: world in | 4.6-4.9 s | 4.9-5.7 s | |
| Peak RSS | 0.78 GB | 0.93 GB | +19% |
| `perf:drive` 60 m/s: median request to swap | 8.9 s | 10.5 s | +18% |
| `perf:drive` 150 m/s: median request to swap | 7.7 s | 11.6 s | +51% |
| `perf:drive` 150 m/s: snapshots swapped in | 5 of 11 | 4 of 11 | |

(The old build also had a skyline pass of 225-280 ms that the current build no longer
reports; the old street layer's reach was 350 m, today's 400 m.)

## 3. Simulated drive (`pnpm perf:drive`)

Frame by frame in Node round a 600 m loop in the start snapshot, 8 ms draw cost, the
runtime's builder budget by speed, the same snapshot restreamed every 520 m.

| Speed | Builder budget | Snapshots asked / in | Request to swap (median / worst) | Street layer past its 400 m reach | Frame mean / worst |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 30 m/s | 6.0 ms | 2 / 1 | 10.3 / 10.3 s | 0% of frames | 18.2 / 92 ms |
| 60 m/s | 10.0 ms | 4 / 3 | 10.5 / 15.0 s | 37% | 21.7 / 171 ms |
| 100 m/s | 11.8 ms | 7 / 3 | 13.3 / 16.4 s | 62% | 23.5 / 99 ms |
| 150 m/s | 14.0 ms | 11 / 4 | 11.6 / 13.0 s | 74% | 26.2 / 232 ms |

[progress](../progress/loading-and-speed.md) records "at 150 m/s a snapshot goes in 1.1 s after it is asked
for" (2026-11-09, another machine). The 2026-12-01 run above (7.7 s on this machine) shows
most of the gap is the CPU, and the rest the regression in section 2.

## 4. Real streaming drive (`pnpm perf:stream`)

Nacka towards Sergels torg (6.9 km), real time, vector tiles from the shipped cache else
OpenFreeMap, ground from Mapterhorn (decoded with `sharp`, added for the run and removed
afterwards), accelerating from standstill at 15 m/s², 6 ms of drawing a frame.

| Run | First world | Snapshots asked / in / dropped | Roads' edge in sight | Street layer out of reach | Frames median / p95 / worst | Frames >50 / >100 ms | Peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 m/s (150 s, 4.5 km) | 20.9 s | 9 / 8 / 0 | 90% | 23% | 17 / 40 / 409 ms | 194 / 31 | 1.37 GB |
| 60 m/s | 23.0 s | 13 / 4 / 0 | 94% | 73% | 27 / 68 / 444 ms | 363 / 74 | 1.54 GB |
| 100 m/s | 20.6 s | 13 / 2 / 4 | 90% | 80% | 35 / 84 / 332 ms | 343 / 52 | 1.60 GB |
| 60 m/s `--offline` | 20.6 s | 13 / 4 / 0 | 95% | 75% | 26 / 64 / 637 ms | 308 / 61 | 1.69 GB |
| 60 m/s `--legacy` | 20.7 s | 13 / 5 / 3 | 93% | 67% | 25 / 56 / 900 ms | 270 / 35 | 1.61 GB |

- Each swapped snapshot went in 20-35 s after it was asked for, at every speed. Its data
  took 0-6 s (0 when cached); the rest is the build.
- Today's streaming against `--legacy` (before 2026-11-29's fast-driving pass), at 60 m/s:
  it halves the worst frame (444 against 900 ms) and drops nothing, but on this CPU keeps
  up no better (4 swaps against 5, street layer out of reach 73% against 67%).
- Online and offline agree within noise: on this machine the network is not what the
  player waits on.

## 5. Production bundle (`pnpm build`)

`vite build` takes 3.9 s. `dist/` is 20 MB: 12 MB of assets (mostly GLB models and one
752 KB MP4) and 8 MB of `worldcache`.

| Chunk | Raw | gzip -9 | Loaded |
| --- | ---: | ---: | --- |
| `index` | 1,263 KB | 435 KB | first load |
| `vendor-three` | 805 KB | 204 KB | first load (modulepreload) |
| `vendor-react` | 218 KB | 67 KB | first load |
| `vendor-r3f` | 175 KB | 55 KB | first load |
| `maplibre-gl` | 1,029 KB | 270 KB | lazy (`OverMap`, `BusOverMap`) |

First load: 2.46 MB of JS, 761 KB gzipped. The `index` chunk was 903 KB on 2026-11-08 and
748 KB after react-three-fiber was split out; it has grown 69% since. Vite also warns that
`gtaVehicleCatalog.ts`, `gtaVehicleModel.ts` and `winnebagoModel.ts` are dynamically
imported by `remoteAvatars.ts` but statically imported elsewhere, so those dynamic imports
split nothing.

## 6. Browser frame time (`pnpm perf:baseline`)

Against `pnpm dev`, 1440x900, 15 s warm-up, 30 s capture, SwiftShader:

| Scenario | Samples | p50 | p95 | Frames >50 ms | Draw calls | Triangles | Programs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| initial-default\* | 8 | 1,837 ms | 21,124 ms | 8 | 531 | 2.36 M | 73 |
| initial-balanced | 5 | 5,301 ms | 12,470 ms | 5 | 528 | 2.35 M | 75 |
| opening-bus-stream | 4 | 4,998 ms | 13,217 ms | 4 | 524 | 2.36 M | 73 |

\* Captured before the harness fix: it was meant to be Performance and measured Balanced.

After the fix (no warm-up, 5 s capture, so the frame times are not comparable; the counts are):

| Scenario | Tier applied | Draw calls | Triangles |
| --- | --- | ---: | ---: |
| initial-performance | Performance (near draw distance, no shadows) | 174 | 0.55 M |
| initial-default | Balanced (baked shadows) | 379 | 2.28 M |

The Performance tier draws a third of Balanced's calls and a quarter of its triangles,
which no capture before today measured.

Under software WebGL this CPU draws a frame in 1-5 s, so these say nothing about the game
except its draw-call and triangle counts (about 530 calls and 2.36 M triangles a frame at
Balanced, in the start area). `--hardware` timed out on the title screen after 240 s in
both scenarios: headless Chromium here reports
`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))` with or without the
SwiftShader flags, so there is no headless GPU path on this machine. A GPU number still
needs a headed browser or another host
([suggestions/performance.md](../suggestions/performance.md) P0 stands).

## Harness fixes (this branch)

- **`perf:baseline` asked for Performance and measured Balanced.** It stored
  `{ quality }` with no `revision`, so `loadRenderOptions` read it as written under the
  oldest defaults, and the revision-5 migration turns an untouched Performance into
  Balanced. It now stamps the app's `RENDER_OPTIONS_REVISION` (read from
  `renderOptions.ts`, not copied); `initial-default` stores nothing and so measures the real
  default (Balanced since 2026-12-05; it was hard-wired to Performance); and a capture whose
  applied tier differs from the one asked for fails instead of being written up under the
  wrong name. Reports now record the applied tier.
- **`perf:build --quality` set only the `quality` field.** It now applies the tier's whole
  preset (`applyQualityPreset`), as the menu does, and rejects an unknown tier instead of
  silently building the default.

## What to look at next

In rough order of what a player would notice:

1. **Find what the 2026-12-02 commits added to the build** (objects 540 to 2,057, roads
   889 to 932, +27% build time). `node --cpu-prof scripts/bench-world-build.mjs` on both
   revisions and a diff of the top frames is the quick way.
2. **The central-Stockholm long slices** (Sergels Torg 430-578 ms streamed, Gamla Stan 15-22
   slices of 100-250 ms a build). These are hitches on any hardware, not just this one.
3. **The 1.4-1.7 s slice with retro off.**
4. **Bundle growth**: the `index` chunk is back above its pre-split size; the three
   ineffective dynamic imports are an easy first cut.
5. **A slow-CPU budget.** At 10-14 ms a frame for the builder, a Celeron-class machine never
   catches up past town speed. Either the build gets cheaper or the game should lower the
   street layer's ambition (prop density, reach) when it detects it is falling behind.

## Reproducing

```bash
pnpm perf:build -- --runs 3 [--quality performance|balanced|high] [--no-retro]
pnpm perf:build -- --runs 2 --location "Sergels"     # also Ryssbergen, Sickla, Gamla Stan, Djurg
pnpm perf:drive -- --speed 30|60|100|150
pnpm add -D sharp                                     # perf:stream only; drop it afterwards
pnpm perf:stream -- --speed 60 [--offline|--legacy]
pnpm build                                            # chunk sizes
pnpm dev & pnpm perf:baseline -- --scenario initial-default,initial-balanced,opening-bus-stream
```

The old-revision comparison: `git archive 648869e | tar -x -C <dir>`, symlink this
checkout's `node_modules` into it, and run the same scripts there.
