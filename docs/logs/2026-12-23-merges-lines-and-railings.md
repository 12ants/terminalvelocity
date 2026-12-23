# Lane lines, railings and footbridges where roads meet

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (merged to `main`)
Worktree: none (in place)

## Scope

What was left after [the merging roads](2026-12-23-merging-roads-level.md): lines that stop at a
merge, railings standing in the lanes, and footbridges that dip to a street they cross.

## Lane lines

Each way's lines stopped wherever another way's surface lay over them, so both roads of a merge
lost theirs. Of two one-way roads going the same way, the leading one now keeps its lines, and
its edge line is dashed (3 m on, 3 m off) along the joining lane.

## Railings

A railing opened only for another deck within 0.3 m of its foot, the most two ways of one sheet
are apart. Two carriageways lying over each other's edges 0.4 to 0.8 m apart had one standing in
the lanes. It opens within 0.9 m now (`RAILING_JUNCTION_LEVEL`). At Gullmarsplan this also opens
a gap between two decks with a visible step of up to 0.9 m and nothing along it (closed the same
day, [log](2026-12-23-tunnel-junction-walls-and-railings.md)).

## Footbridges

A bridge path that crosses a street on its deck comes down to it at 5%, not 12%. Only bridge
paths coming down: on every crossing it lifted the feet of park paths.

## Tried and dropped: letting all the roads give

The merge pass moves only the lesser road of a pair, so 73 steps are left where its far end is
held. Five versions of a pass that relaxed every road near a mismatch, as a net of springs, were
measured on the same 18 places:

- Without a limit on grade: 66 steps, but ramps over 10% went from 25 to 33, up to 28%.
- With bends rounded: 69 steps, 32 steep.
- With no ramp made steeper: 73 steps and five more banks, so nothing gained.

The heights there do not fit together within a drivable grade; the fix is in the lifts.

## Verification

```
eslint src tests scripts e2e   # 0 errors
tsc --noEmit -p .              # clean
pnpm test                      # 354 files, 4167 passed, 3 skipped
playwright test --grep @lean   # 11 passed (6.8 min, software WebGL)
pnpm road:survey (18 places)   # same counts as after the merging roads: 73 ledges, 11 banks
```

The full Playwright suite was not run.

## Follow-ups

In [`docs/todo/elevation.md`](../todo/elevation.md).
