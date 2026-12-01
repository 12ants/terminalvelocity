# Pavements reach set-back facades and follow angled ones

Date: 2026-11-07
Branch: `ccr-fe14f423-bgraj4` (open)
Worktree: none (in place)

## Scope

Item 5 of [`docs/plans/2026-11-07-world-pass.md`](../plans/2026-11-07-world-pass.md):
"improve the sidewalks generation so they stretch further out to reach the buildings in
proximity and make them curve if at an angle." Only the plain reading was built (the back
edge follows an angled facade). Rounding junction corners between angled roads is the
second reading and already exists as `MAX_CORNER_INSET`; it was left alone.

## Wall reach

`openingAt` in `src/world/roads/pavements.ts` took the pavement to a wall only when the
wall stood within `WALL_REACH` (1.5m) past the pavement's own edge, about 3.9m from the
kerb line. A house set back further left a strip of lawn between its door and the street.
New `WALL_REACH_FAR` (8m, from the kerb line) widens that search; the old reach is kept as
`nearReach` for everything that is not a plain wall.

Past `nearReach` only `CLEAR` ground leads on to a far wall. A footway, a path across the
way, a road or the water stops the search, so the pavement never paves over a verge the map
draws as its own footway. The 8m figure is the plan's proposal (6 to 8m), not measured;
raise or lower it in one place.

## Angled facades

`smoothOpenings` held the back edge to two rules meant for obstacles: a 3-station window
(keep off whatever a neighbour found) and `TAPER` (0.6 m/m). On a wall both pulled the
paving back from the facade, so a wall at more than about 31 degrees to the street left a
wedge of lawn. Between two stations that are both on a wall neither rule applies now; the
wall sets its own slope. The edge already follows the facade because `differ` bisects
stations down to about 1m wherever the back edge moves more than 0.3m.

Wall to open ground (a building's corner, a gap between houses) is still a step, as it was.
It is a larger step now, up to 5.6m, which reads as the building's corner.

## Trade-offs and things left undone

- The back edge is the probed polyline of the facade, not a fitted curve. On a curved
  facade it follows to within the bisection accuracy (about 6cm) and 1m station spacing.
- Forecourts and squares are paved to the building line the same way as streets. If that
  is too much, gate it on `density` or on a per-kind cap.
- Not checked in the running game with Hills at Real; no headless screenshot was taken.
  Heights use the existing `MAX_WALL_FALL` clamp, which scales with width, so a 8m
  pavement falls up to 0.12 m per metre of paving to the wall's foot.

## Verification

```
pnpm vitest run tests/world/roads/pavements.test.ts   # 28 passed (4 new); the 2 that
                                                      # test reach and angle fail on the old code
pnpm check                                            # lint, typecheck clean; 209 files, 2530 passed, 3 skipped
pnpm test:e2e                                         # see PROGRESS note if not finished
```

## Follow-ups

- Look at it in the game on a set-back facade and an angled one, Hills at Real.
- Items 1 to 4 and 6 of the plan are not started.
