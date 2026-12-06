# Grade the ground under roads; thin the trees and street lights

Date: 2026-12-06
Branch: `claude/relaxed-ramanujan-ygjp9r` (open)
Worktree: none (in place)

## Scope

1. Roads render level from side to side, with the ground bent to fit under them.
2. Better performance and in-game load times.
3. Maybe fewer trees and street lights.

## Road grading (1)

`src/world/terrain/roadGrading.ts` grades the elevation grid under the snapshot's ground
streets, once, where roads and elevation first meet (`startSnapshotElevation`'s attach in
`providers/elevationSource.ts`). Grading the grid, not the renderer's copy, means the ground
mesh, every layer draped on it, road datums, trees and the physics all stand on one surface.

Each node near a street is set to the street's height at the nearest point along it: the
ground under the street's line, smoothed over about 3 cells. A node's height then depends
only on its position along the street, so any triangle with all corners so set tilts along
the street and not across it, wherever the street cuts the lattice. Full weight reaches
0.75 cell past the street's edge, easing out over 1.25 cells; a node moves at most 4 m, so a
street along a cliff top does not level the cliff. Paths, bridges, tunnels and fords are
left alone (paths follow the ground; structures have their own datum). Both grid tiers are
graded and the inner seam is re-constrained to the outer edge.

## Density (3)

- Trees: `TREE_DENSITY_FACTOR = 0.65` on every kind's share in `vegetation.ts` (scatter grid
  and trunk spacing unchanged).
- Street lights: `STREET_LAMP_SPACING` 20 m to 30 m. Fixtures in `threeWorld.test.ts` that
  named the 20 m rhythm moved with it; the tree-count floor went 150 to 100.

## Performance (2)

Only what the density cuts buy: fewer scatter placements, instances, shadow casters and
lamp-map lights. Nothing was profiled or measured this session, so no figure is claimed.

## Trade-offs and things left undone

- Grading depends on the roads in a snapshot, so within roughly one smoothing window of a
  snapshot's edge the graded ground can differ slightly between restreams.
- Over a 16 m grid the graded swath is wide (about 12 m past the edge plus the blend); a
  hillside beside a street is terraced more than on the 8 m or finer grids.
- Not looked at in a browser, nor on a GPU. No new build-time measurement (`pnpm perf:build`
  builds the flat world, which grading does not touch).

## Verification

- `pnpm vitest run tests/world/terrain/roadGrading.test.ts`: 9 tests, cross-fall under 5 cm
  on a 20% hillside for a straight street, under 15 cm on a diagonal.
- `pnpm check` before the two fixture fixes: 3628 passed, 2 failed (both the density
  changes); both fixed, `threeWorld.test.ts` 205 passed.
- `pnpm test:all` run on the user's request; result in the session summary.

## Follow-ups

- Look at a hilly street with Hills on Real, and measure build time with grading.
- Real profiling for the load-time work (`pnpm perf:baseline`, hardware capture).
