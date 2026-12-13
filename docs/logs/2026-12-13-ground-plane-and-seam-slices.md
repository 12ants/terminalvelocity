# The ground plane's toning and the seam pass yield more often

Date: 2026-12-13
Branch: `claude/ground-plane-slices-*` (open)
Worktree: none (in place)

## Scope

"Do more optimizations", after `logs/2026-12-13-shorter-build-slices.md`. Taken from its
follow-ups: the longest slices left in the Nacka drive.

## What changed

- **`tonedGroundPlaneGeometryJob`** (`groundGeometry.ts`): colours the 9 409 plane vertices
  1 500 at a time. All of them in one go was the longest single slice left (16-24 ms). The
  synchronous `tonedGroundPlaneGeometry` stays as a run-to-the-end wrapper.
- **Seam pass** (`roadElevationProfile.ts`): `SEAM_VERTICES_PER_SLICE` 20 000 → 5 000. Each
  vertex is a node-index and height query, and 20 000 were a 14 ms slice.

## Not done, and why

- `buildShoreBands` (16 ms) is one area's whole ring work; a bay is one polygon with hundreds
  of holes, so it would need its loops restructured, not a yield between areas.
- `revealFade.reveal` (15 ms) is called synchronously from a dozen places over a whole
  layer; making it a job changes when things fade in.
- Clipper in `partitionPolygonsJob` is one native call per subject.
- `splatLampLightJob` (13 ms) already yields per 128 sources; the cost is not in the
  sources loop and needs a profile of its own.

## Verification

No new slice timing: the slice timer from the earlier log was temporary and these two
changes are bounded by their counts (about a sixth of the plane per slice, a quarter of
the seam lookups).

```
pnpm check      # lint and typecheck clean; 339 files, 3968 tests passed, 3 skipped
pnpm test:lean  # run after this commit; result in the PR description
```

## Follow-ups

- Re-time the drive with the slice timer to confirm both are gone from the over-8 ms list.
