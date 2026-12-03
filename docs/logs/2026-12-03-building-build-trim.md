# Trim the near-building build and record where house load-in time goes

Date: 2026-12-03
Branch: `improve-clarity-and-hygiene` (open)
Worktree: none (in place)

## Scope

"Improve load-in times [for] houses." Measured before changing anything, then made the safe
reductions the measurement justified.

## What the measurement said

`pnpm perf:build` (Nacka, flat world, Node) builds the world in ~8 s over ~4450 slices:
53 near buildings, 889 roads, 477 parks, 18 water, 36 objects, plus a ~0.3 s skyline. The
near tier and skyline (the houses) are ~2-3% of the build; roads, parks and ground are the
rest. The first-load world is staged and swaps in only at commit, so building houses earlier
inside the job cannot make them appear sooner on screen — only cutting total work can.

## What changed

Two safe reductions in `buildBuildingsInto` (`threeWorld.ts`):

- Build `buildingRecord(building, data.source)` once per building and spread it, instead of
  calling it twice (it runs `sanitizeInspectionProperties` and allocates each time).
- Use the already-computed `terrainIndex` for the plinth check instead of calling the
  memoized `buildingTerrainIndexFor(data)` again.

Neither changes geometry: the build fingerprint is `453b6234` before and after.

## Trade-offs and things left undone

- This is a tidy-up, not a load-time win: the fingerprint and the ~8 s build are unchanged
  within noise. The real lever for house load-in is the cross-snapshot surface reuse the
  backlog already names (reusing the road surface's triangulation per tile and the landuse
  per polygon), which needs a stable way to tell a way is unchanged between snapshots.
- No browser/GPU here, so streaming house pop-in (updateVisibleBuildings as the anchor
  moves) could not be measured; it is left for a hardware capture.

## Verification

```
pnpm typecheck   # clean
pnpm perf:build --runs 3   # fingerprint 453b6234 (unchanged); build ~8.3-11.2 s (unchanged range)
```

## Follow-ups

- Cross-snapshot surface reuse (the real load-in win) — see `todo/loading-and-streaming.md`.
- A hardware capture of streaming house pop-in.