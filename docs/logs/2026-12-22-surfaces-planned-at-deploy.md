# The start area's surfaces are planned at deploy

Date: 2026-12-22
Branch: `claude/project-thread-z7d9z2` (open)
Worktree: none (in place)

## Scope

Move as much of the start area's surface building as pays from the browser to the Vercel
build, load it at runtime, fall back to the live path when it is missing or stale, and leave
the world unchanged.

## What was measured first

The backlog's figure (`buildSurfacesInto` 6.4 s of 15.3 s in Node, 2026-12-07) is out of date:
a whole cold flat build is 2.2 s now. In the browser the clipping already runs in workers, and
the main thread waits about 0.1 s for it. What is left there and depends on nothing but the
map, the ground and the settings: door paving (0.23 s profiled), landuse levels (0.08 s) and
the sidewalks of the first street layer (0.07 s).

## The bake

`scripts/lib/surfaceBake.mjs` builds the world the game would, at the default settings, and
keeps what the build planned: each road surface tile's outlines, sidewalk and kerb drops, the
door paving, and the landuse levels (`src/world/roads/surfaceBake.ts`).

- **On the real ground.** Planned on the flat world, 100 of 400 tiles matched the browser's:
  which stretches are cut out of the surface follows the road profiles. Node has no WebP
  decoder, so sharp (a new devDependency) stands in for the two browser APIs
  `elevationSource.ts` uses. The graded grid came out equal to Chromium's in every node.
- **With the game's fog,** since the fog says how far the roads are built.
- **At three render budget scales** (1, 0.85, 0.7). A slow machine's budget steps down while
  the world is still loading, which pulls in how far doors are planned: with one scale, such a
  load missed 71 tiles and all the door paving. The three share most tiles and nearly all
  ways, so the other two cost 0.1 MB gzipped.
- **Outlines as centimetre steps.** The clipper works in whole centimetres, so they come back
  the same numbers; packing throws on one that would not.

## Matching, not trusting

A tile is taken only if its signature (the one the cross-snapshot tile cache already uses) is
that of the ways the build has. The door paving has a key over its ways, the road profiles, the
ground, the settings and the area file's content id (`WorldData.areaId`). Anything else is
planned live, a tile at a time.

Signatures say the inputs are the same, not the code. So the file is named by its content and
that name is compiled into the bundle (`__SURFACE_BAKE__`): a page left open over a deploy
asks for the old name, gets a 404 and plans live. `vite build` over a bake made by other code
uses none (`currentSurfaceBake` compares a hash of `src/world`), and `vite` never does.

The fetch is low priority and never waited for. A bake that cannot be made is a warning in
the deploy's log, not a failed deploy.

## Results

`pnpm perf:build -- --shipped --runs 6` (Node, real ground, no workers): fingerprint
`65a29ddf` in all twelve builds. Median 2120 ms live, 1414 ms from the bake.

Chromium, SwiftShader, Nacka. All 531 (or 526, a budget step down) tiles and the door paving
matched in all seven loads checked with the final bake. CPU profiles of the main thread, four loads each, medians:

| | live | baked |
| --- | ---: | ---: |
| world build | 2554 ms | 2278 ms |
| door paving | 229 ms | 21 ms |
| landuse levels | 77 ms | 0 ms |
| street sidewalks | 137 ms | 70 ms |

Ground shown to world built, production builds, five loads each, turn about: 4878 ms before,
4863 ms after. That is no difference: SwiftShader's drawing decides it. One of the five baked
loads took 11.5 s; it did not happen again in the seven after it, and was not explained.

Size: 1.24 MB of JSON, 454 kB gzip, 301 kB brotli, beside the area's own 1.24 MB gzip. The
deploy's prefetch step takes about 12 s longer.

## Trade-offs and things left undone

- No real GPU or phone was measured. The saving is CPU, so it should count for more there.
- Finished geometry is not baked: vertices are far larger than outlines. What could follow is
  in `docs/todo/loading-and-streaming.md`.
- Only the start area (the other map presets' areas are emitted without a bake), at the default settings. Tiles near it also match when streaming.
- Merged after #69 and #70. #69's area per map preset made each preset's bake replace the
  last, so only the start's is planned now, and `--shipped` refuses a bake of another area.
  #70's `scripts/lib/webpDecode.mjs` replaced the decoder written here.
- Reviewing #68 (deck concrete, parks over cuttings): nothing here bakes decks or park meshes,
  and a merge changes the source hash with the code, so the bake is always the merged code's.

## Verification

```
pnpm check      # lint 0 errors, typecheck clean, 346 files, 4079 tests passed, 3 skipped
playwright test --grep @lean   # 11 passed (7.1 min)
pnpm build:release              # ok, bake listed and compiled in
pnpm perf:build -- --shipped    # fingerprints equal
```

## Follow-ups

- Measure on a phone and on a hardware GPU.
