# A ramp past itself

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 132)
Worktree: none (in place)

## Scope

A garage ramp at Sickla (-2675,346) starts at 14.4 m, coils round, and passes its own start 2.3 m
lower. A concrete wall like a curtain hung across the lane there.

## What was wrong

A deck's height at a point is the mean of the ways near it, and of one way only the nearest part
has a say. Where a ramp runs beside itself the nearest part changes from one turn to the other
across a line, and the deck fell 2 m along it. `splitDivergingJob` (`roads/bridgeDecks.ts`) cuts a
way where it parts from another, but never asked about a way and itself.

It now does: two places 30 m or more apart along one way, in reach of each other, with more than
12 in 100 between them. All such pairs of one turn share a stretch in the middle, and the cut goes
there, half way round, where the road is furthest from itself. A helix gets one cut a turn.

## Trade-offs and things left undone

- Cutting two ways that meet, part and meet again half way between, and not where they were last
  level, was tried for the 2 m gap in the railing at the top of the ramp. It changed nothing at
  the 40 places, nor the gap, and was dropped. The gap is in `docs/todo/rendering.md`.

## Verification

Forty places as played: decks banked across 4 to 3, jolts 151 to 149, leans 166 to 164, everything
else as it was. The two new tests: one fails on the old code, the other holds a level bend in one
piece.

```
pnpm check       # 0 errors, 384 files, 4413 passed, 3 skipped
playwright @lean # 11 passed
```
