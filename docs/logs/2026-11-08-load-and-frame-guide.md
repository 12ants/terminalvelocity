# A guide to load time and frame time, from the live deployment's bytes

Date: 2026-11-08
Branch: `ccr-fe14f423-bgraj4` (open)
Worktree: none (in place)

## Scope

1. Run the tests.
2. Write a guide on how to improve performance and reduce load times.

No code changed. The guide is
[`docs/performance/2026-11-08-load-and-frame-guide.md`](../performance/2026-11-08-load-and-frame-guide.md).

## How the guide was put together

Load time had never been looked at from the visitor's side: every earlier figure is a
build time in Node or a frame time under SwiftShader. So the guide starts from what the
live Worker actually sends, measured with `curl` (raw and with `Accept-Encoding: br`, and
`-I` for headers) against `onana.12ants.workers.dev`, plus the committed files' sizes and
gzip sizes. Where a finding comes from reading code rather than timing it, the guide says
so.

What changed the ranking:

- Hashed `/assets/*` is served `max-age=0, must-revalidate`, Cloudflare's default, since
  `vendor/` has no `_headers`. Cloudflare's docs confirm `_headers` applies to a Workers
  static-assets deployment like this one.
- `.pbf` tiles go out with no content type and so uncompressed; `application/x-protobuf`
  is on Cloudflare's compressed list. GLBs (`model/gltf-binary`) are not on it.
- The precomputed start area `nacka.json` is 12.2 MB raw, 1.42 MB brotli, because
  `prefetch-world` pretty-prints it; compact it is 5.27 MB, 801 KB at brotli 11, and
  parses in 31-35 ms instead of 40-47 ms in Node here.
- It also has 319 buildings against the 1661 `perf:build` loads at the same place:
  `prefetch-world` defaults the building radius to 560 m while the key it files the area
  under says 1300 m. A data bug in production, listed in the guide and `TODO.md`, not fixed
  here.
- `loadBlobModel()` runs at mount with the blob form off, and is the only reason the Draco
  decoder loads at startup.
- `fetchTileFeatures` awaits the openfreemap TileJSON before trying even a local tile.
  That is off the production first load at the start location (the precomputed area is
  looked up first in `resolveWorldData`), so it ranks below the byte savings.
- Elevation is fetched and resampled for every snapshot although Hills defaults to 0.
- three r185's `compileAsync` and the meshopt decoder were checked to exist in
  `node_modules/three` before the guide recommends them.

## Trade-offs and things left undone

- Nothing was implemented; each item names its verification so it can be landed alone.
- No load-stage timing exists in the browser, so the guide ranks load items by bytes and
  by what the code does, not by seconds. Adding `performance.mark`s is its first
  recommendation for that reason.
- The `docs/performance/*` files `TODO.md` links to were lost in the split from `nacka`.
  The guide and `TODO.md` say so; the links were left as they are.

## Verification

```
pnpm test:all      # stopped by the session's 1 h background limit during Playwright
  eslint           # clean
  tsc --noEmit     # clean
  vitest           # 209 files, 2550 passed, 3 skipped
  playwright       # 28 of 34 run: 25 passed, 1 skipped (ball-form),
                   # 2 failed: gta-vehicle-interaction Airplane, vehicle-enter
pnpm exec playwright test <the 6 specs not reached>   # 6 passed (world-generation,
                   # world-inspector x2, world-surfaces, camera-modes, bus-line)
pnpm exec playwright test e2e/gta-vehicle-interaction.spec.ts -g Airplane   # 1 passed
pnpm build:release # ok; sizes as in the guide
pnpm perf:build -- --runs 3   # 1181 / 917 / 846 ms, fingerprint eb8bfc37
```

Altogether 32 of 34 Playwright tests passed, 1 skipped, 1 failed. `vehicle-enter` is the
failure already in `TODO.md` (it predates the 2026-11-07 work). The Airplane case failed
in the full run (the plane stood 75 m above its spawn height once driving, while the page
was restreaming) and passed when run alone, so it looks timing-dependent under software
WebGL; this change touched no code.

## Follow-ups

Mirrored into `docs/TODO.md` ("Loading and streaming"), with a pointer from "Performance,
next steps" and from `docs/README.md`'s performance model.
