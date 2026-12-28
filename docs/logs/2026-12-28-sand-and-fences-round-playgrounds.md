# Sand on the playgrounds, and a fence round them

Date: 2026-12-28
Branch: `claude/project-thread-o3hbqn` (merged)
Worktree: none (in place)

## Scope

leonel: "add small fences around playgrounds and put some sand on the ground". Read as: the parks'
fence, and sand instead of worn grass over the whole of a playground.

## The fence

The parks' own (`src/world/props/parkFences.ts`, [its log](2026-12-28-fences-round-parks.md)), with
limits per kind: a playground has one from 60 m² and 6 m across, where a park needs 400 m² and 8 m,
and it runs along the very edge, so the sand is inside it.

- One too small to come to an opening every 48 m has one all the same.
- A playground in a park is fenced off from it. Where it lies at the park's edge its own fence
  stands alone, not two side by side.

The swings and slides are placed after the fence now, and keep 3.4 m from the edge instead of 1.6 m:
their clear space reached over the line, and would have left gaps in the fence beside each one.

## The sand

A colour (`groundGeometry.ts`) and a pattern (`surfacePattern.ts`): pale, darker and lighter a few
metres across, no grass blades and no grass bumps. No new material or draw call.

## Trade-offs and things left undone

- Swings and slides are fewer in the smallest playgrounds, where the middle alone is clear.
- A playground the map has as a point, with no outline, gets neither.
- Trees the map or the scatter puts on a playground stand in the sand.
- Not measured on a phone.

## Verification

```
pnpm typecheck    clean
pnpm lint         0 errors, 481 warnings (all older)
pnpm test         482 files, 5314 passed, 3 skipped (5303, then the 11 of parkFences.test.ts
                  again once a merge conflict in it was resolved)
@lean Playwright  13 passed, in two shards
```

Looked at in the built game beside Humlegården (18.0741, 59.3404) and in Tantolunden
(18.0411, 59.3144): the sand ends at the fence.
