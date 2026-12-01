# Walls on steep plots stand on a foundation

Date: 2026-11-19
Branch: `ccr-0f81b210-0f10yt` (open, PR #28)
Worktree: none (in place)

## Scope

One of stage three's leftovers in [`todo/door-paths.md`](../todo/door-paths.md), chosen by
the user from four: on a plot steeper than the facade is drawn down to, the wall floated
over the ground on the downhill side. Only with real elevation.

## Measured

A facade quad reaches `WALL_BASE_SINK` (4 m) under the building's base, which is the
ground at its centroid. On the shipped tiles round Nacka, Sickla, Gamla stan, Sergels torg
and Södermalm, 86 of 4 086 walls had the ground fall further than 3.7 m under their base
somewhere along them, as far as 10.1 m in Gamla stan. Each of the 86 now has a foundation.

## A foundation under the wall, not a deeper wall (`facadeRecords.ts`, `facadeRenderer.ts`)

- **`NackaFacadeWall.footing`.** It is the lowest the ground falls along the wall, at the
  five points its ground line is read at (`wallLowestGround`). It is set only where that is
  past `FOOTING_REACH`, 0.3 m short of the drawn wall's bottom: a margin for the ground
  mesh's own triangles across its 8 m cells.
- **One instanced draw** (`nacka-facades:foundations`, `addFoundations`). Each footing gets
  a plane in the wall's own plane and standoff. It runs from 0.1 m up behind the drawn
  wall's bottom to 0.5 m into the ground under the lowest it falls. It is coloured as the
  shader's plinth is: the wall's colour mixed 65 % to `#6E6A65` stone, at 85 %.
- **Drawn whatever the detail setting.** It is structure, so it does not sit behind
  `secondaryDetails` as the doorsteps do.
- **Why not a deeper wall.** The facade shader's local frame is anchored `WALL_BASE_SINK`
  under the base (its `BASE` constant), and every window, door and plinth is placed from
  it. A per-wall depth would need a new attribute, and the program already binds all 16
  slots WebGL2 guarantees (`aFacadeColor.w` and `aDoorGlass.w` went to the ground line).
  A plain stone face is what a basement wall on that side would show anyway.

## Trade-offs and things left undone

- **No windows on the foundation.** A real hillside house has basement windows on its
  downhill side. This one is blank stone.
- **Not looked at in the running game.** Checked by tests and the measurement above.

## Verification

```
pnpm test:lean  # lint, typecheck clean; Vitest 224 files, 2670 tests passed, 3 skipped;
                # Playwright @lean 4 passed (3.6m)
```

New tests: `facadeRenderer.test.ts`, a foundation under a wall with a footing (its top
behind the wall's bottom, its foot half a metre into the ground, its width, its colour),
none without, and gone on replace. `facadeRecords.test.ts`, footings on a steep plot and
none on a gentle one.
