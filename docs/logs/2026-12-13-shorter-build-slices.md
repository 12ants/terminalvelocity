# Shorter build slices, and why path-edge tiles were left alone

Date: 2026-12-13
Branch: `claude/affectionate-curie-soidft` (open)
Worktree: none (in place)

## Scope

"Do more optimizations." First choice was reusing roads across rebuilds; profiling showed
most of that reuse already exists (surface tiles, their triangles and sidewalk pieces are
cached by content across snapshots). Asked again, the answer was both of:

1. Split the long single slices the build still has.
2. Stop planning tiles between the footpath reach and the road reach twice: plan each once
   with every way that touches it.

## 1. Split slices

Found with a slice timer in `buildScheduler.step` (every slice over 8 ms recorded; taken
out again) and a CPU profile of the same `perf:drive` run, each slow slice matched to the
frames present in most of its samples. Most of the long slices were ones that already
yielded, but every fixed count of ways, roads or sections. A count like that is too much
where the items are kilometre-long motorways and nothing where they are cul-de-sacs. Where
that was the cause, the count is now of the work done:

- **Surface plan begin** (`roadSurface.ts`): `beginRoadSurfacePlanJob`, which yields every
  256 ways while filing runs by tile and every 48 tiles while signing them. Up to 25 ms over
  7 slices before. `beginRoadSurfacePlan` runs the job to the end for the tests.
- **Deck sheets** (`bridgeDecks.ts`): the link pass yields every 2 ways (was 8). A sheet
  yields after each way's partner search, and between its stages after triangulation:
  thickness, outline walls, normals, parapet. An interchange's sheet was 17-23 ms in one.
- **Road markings** (`roadMarkings.ts`): yields per 1500 painted samples, not per 6 ways.
- **Ramp relaxation** (`roadElevationProfile.ts`): reading a deck's heights where a ramp
  meets it sweeps the whole deck. That now counts the deck's vertices against the slice; it
  was counted as the ramp's few (21 ms).
- **Walkable index** (`walkableIndex.ts`): per 1500 segments, not per 800 roads (24 ms).
- **Door paving** (`doorPaving.ts`): also checked between a building's doors (27 ms for a
  block-long building's dozens of doors).
- **Railings** (`railingMeshes.ts`): `createRailingBatchesJob`, yielding per 400 sections,
  with the per-part vector allocations taken out (21 ms). The sync wrapper stays for the tests.
- **Playground equipment** (`osmProps.ts`): the merged geometry per kind is the same every
  time, so it is built once and kept. A rebuild's `dispose()` only drops its GPU buffers,
  which three uploads again the next time it is drawn (20 ms per street rebuild before).

## 2. Path-edge tiles: measured, not done

Tile planning on cache misses (shapes, triangles, sidewalk pieces) is about 20-25% of a
rebuild's main-thread CPU in Node, and in the browser the shapes are planned in workers.
Of the misses, about 80% are at the road reach's edge (900-1300 m), not the footpath's.
For a tile at the footpath edge to be planned once and complete, every path touching it
has to be in. That means taking paths in to the footpath reach plus a tile's diagonal
(about 180 m more) in every stage, not just the surface plan: profiles, junctions, links.
Paths are already "dropped from every stage" past their reach because they were half of
every road the build drew. The other way, cutting paths back to the tiles wholly inside the
reach, breaks the guarantee that paths are there wherever the player can drift before the
next build. A gain of perhaps 2-3% of a rebuild didn't justify either, so it was left as
a finding in `docs/todo/performance.md`.

## Trade-offs and things left undone

- Playground geometry now outlives a rebuild. It is a few KB, and a world's `dispose`
  leaves it for the next world to use.
- More yields add more generator resumes, but at these counts it is noise: the median
  request-to-swap time stayed at 1.4-1.5 s.
- Left long, and listed in the todo: `tonedGroundPlaneGeometry` (one call, 16-24 ms),
  Clipper in `partitionPolygonsJob`, `revealFade.reveal`, `buildShoreBands`,
  `closeSeamsJob`, `splatLampLightJob`.

## Verification

`node scripts/bench-world-drive.mjs --speed 120 --seconds 60` at Nacka, with the temporary
slice timer:

| | before | after (2 runs) |
|---|---|---|
| slices over 8 ms | 165 | 108, 124 |
| slices over 16 ms | 22 | 11, 13 |
| worst slice | 30.5 ms | 23.3, 24.7 ms |
| worst modelled frame | 47.8 ms | 36.5, 43.9 ms |
| request to swap, median | 1.4 s | 1.4, 1.5 s |

```
pnpm check      # lint and typecheck clean; 339 files, 3968 tests passed, 3 skipped
pnpm test:lean  # 11 @lean Playwright specs passed (8.1 min)
```

## Follow-ups

- `tonedGroundPlaneGeometry` as a job is the biggest single slice left.
- Check the same drive in a browser capture (`perf:baseline`), where tile shapes go to
  workers and the mix differs.
