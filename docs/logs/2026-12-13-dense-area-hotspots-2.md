# Three more dense-area build hotspots: tunnel ceilings, platform colliders, door paving

Date: 2026-12-13
Branch: `claude/dense-area-hotspots-1797190584` (open)
Worktree: none (in place)

## Scope

Follow-up to `2026-12-13-dense-area-slices.md` and `2026-12-13-skyline-slicing.md`: those
left a handful of scattered 20-60 ms hotspots unfixed. Asked to tackle the three named
there by name: `doorPavingJob`, `platformColliders`, and the tunnel-geometry chain.
Measured at Sergels Torg and Gamla Stan (`pnpm perf:build -- --location "<name>"`), the
same two central-Stockholm spots used in the prior two logs, with `node --cpu-prof` and a
scratch script matching slices over 8 ms (from a temporary `buildScheduler` probe) against
the capture's sample stacks.

## 1. Tunnel ceilings (`tunnelGeometry.ts`)

`buildTunnelGeometryJob`'s ceiling loop yielded every `CEILINGS_PER_YIELD` (64)
*ceilings*, not every N vertices. Sergels and Gamla Stan each have only 42-54 ceilings in
range, so the loop never yielded even once — yet those ceilings carried 1,800-3,474 points
between them (a junction's few ceilings cover most of a long tube), each paying its own
grid lookup in `ceilingYield` (used to drop a tube's roof a touch under a ceiling crossing
over it). The whole pass ran as one unsliced block.

Fixed by counting ceiling *segments* instead of ceilings (`CEILING_SEGMENTS_PER_YIELD`,
same value, 64, renamed to say what it now counts) and yielding inside the per-ceiling
point loop rather than only between ceilings.

Sample hits inside the tunnel-geometry chain across all slow slices (>8 ms), matched
against a `--cpu-prof` capture of the same build:

- Sergels Torg: 78 hits, worst 30.2 ms → 32 hits, worst 21.4 ms
- Gamla Stan: 103 hits, worst 59.0 ms → 48 hits, worst 26.1 ms

Build fingerprints unchanged (Sergels `8634c759`, Gamla `2ac1f8f7`, Nacka `5aabfbc6`).

## 2. Platform colliders (`platforms.ts` / `threeWorld.ts`)

`platformColliders` itself is plain, synchronous geometry (`coverFootprint` per polygon,
cheap on its own), but its caller in `buildSurfacesInto` looped over every platform plan
in range with no yield inside the loop — only before and after the whole loop. A busy
interchange's full set of plans, each cut into several boxes by `coverFootprint`, ran as
one block: 14 ms / 8.4 ms for Sergels' 41 and 28 plans, 17.6 ms for Gamla's 23. Fixed by
yielding after each plan.

Build worst slice: Sergels 47-53 ms → 37-48 ms; Gamla similar range, same ballpark
improvement. Fingerprints unchanged.

## 3. Door paving (`doorPaving.ts`)

No single building's door resolution (`resolveBuildingDoors` → `sharedWalls` →
`buildingFootprintGrid`) was itself the problem — that grid is already warmed earlier in
the same build pass (`isInsideAnyBuilding(0, 0, data.buildings)` at the top of
`buildSurfacesInto`, a fix from an earlier session, for a different grid but the same
`data.buildings` key), and a probe on individual `resolvedDoorsFor` calls found nothing
over ~22 ms. The real cost was several buildings' `frontagePaving` / `walkOrConnected` /
`doorFootpath` / `resolveBuildingDoors` work adding up before `doorPavingJob`'s
`WALLS_PER_YIELD` (200) ever tripped: a dense block's buildings are small (few walls,
few doors each), so dozens ran in a row before the counter noticed.

Lowered `WALLS_PER_YIELD` from 200 to 60. Sample hits in the door-paving chain: Sergels
30.0 ms worst → 24.4 ms; Gamla 43.5 ms worst → 32.2 ms. A smaller, real win — the
remainder is legitimate per-building cost (facade solving, wall access scoring) spread
over more buildings than the old budget accounted for, not a single avoidable one-off.

## Trade-offs and things left undone

- Door paving's fix is a tuning change, not a structural one: it trades a few more
  generator resumes for a lower worst case. If a single future map carries one genuinely
  huge building (hundreds of walls), its own `resolveBuildingDoors` call would still be
  one unsliced block — not seen in either test area, not fixed here.
- `planDeckSheetsJob` / `bridgeDecks.ts`'s own hotspots (`near`, `closestAlong`) now read
  as the largest non-GC contributor in these captures, unaddressed — carried over to
  `docs/todo/performance.md`.
- GC remains the largest single leaf across every capture in both test areas (looked at,
  not chased): these are all allocation-heavy per-call sites (temp Vector3s, filter/map
  per query); not in scope for this round.

## Verification

```
pnpm typecheck                                                          # clean
pnpm vitest run tests/world/roads tests/world/buildings                 # 2 extra runs during
                                                                          # investigation, both clean
pnpm check                                                               # 339 files / 3970 tests
                                                                          # passed, 3 skipped
pnpm test:lean                                                          # see below
```

Fingerprints checked after each fix: Sergels Torg `8634c759`, Gamla Stan `2ac1f8f7`,
Nacka `5aabfbc6` — all three unchanged throughout.

## Follow-ups

- `planDeckSheetsJob`/`bridgeDecks.ts`'s `near`/`closestAlong` are now the largest
  remaining non-GC hotspot at both test areas; not yet investigated.
- Bridge-railing `sampleEdge`/`smoothRun` and `partitionPolygonsJob`'s Clipper pass are
  still open from the prior round (`docs/todo/performance.md`).
