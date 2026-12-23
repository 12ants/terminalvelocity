# Tunnels: dry, closed on bends, no grass across the ramps

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

A look at the tunnels round Slussen, Tegelbacken and Gullmarsplan with Hills on Real, from 12
portals seen from both sides, and the faults that showed.

## The sea in the carriageway

The sheet of sea under the whole world lies at -0.45 m and was opened over the cuttings only.
Tegelbacken's tubes go down to -3 m, so their road was under it. It is opened now over tubes
whose floor goes under 0 too (`TunnelPlan.sunken`). Over every tube was tried: at Skanstull, where
a tube comes out over the shore, the sky showed through the sea.

## Slits on bends

Floors and ceilings were laid square to each two metre segment, and the walls along the road's
direction at each point. On a bend the segments parted at the outside, a slit at each. Both use
the walls' directions now (`TunnelCeiling.across`). A wall's face also goes 0.5 m on down past
the kerb (`WALL_SKIRT`), since the floor beside it lies under the lower kerb.

## Behind a cutting's wall

The ground is cut 0.4 m outside the wall's face, and nothing covered that. The wall has a top
now (`addCoping`).

## Grass across the ramps

A road was in a cutting only from 0.15 m under the ground (`CUTTING_MIN_DEPTH`), and the ground
covered it from level to there: a strip several metres long at Söderledstunneln's ramps. At
0.03 m a thin line was left. It is 0.005 m now, which only leaves out rounding.

## Things left undone

- At Tegelbacken (-7113, -2571) the end of a wall between two tubes stands in the carriageway
  where they join. Fixed the same day
  ([log](2026-12-23-tunnel-junction-walls-and-railings.md)).

## Verification

```
eslint src tests scripts e2e   # 0 errors
tsc --noEmit -p .              # clean
pnpm test                      # 354 files, 4169 passed, 3 skipped
playwright test --grep @lean   # 11 passed (6.0 min, software WebGL)
pnpm perf:build                # third build 1607 ms before, 1570 ms after, worst slice 12.2 and 17.9 ms
```

The full Playwright suite was not run.

## Follow-ups

In [`docs/todo/tunnels-and-rails.md`](../todo/tunnels-and-rails.md).
