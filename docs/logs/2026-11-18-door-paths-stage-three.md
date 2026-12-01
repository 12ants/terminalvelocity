# Doors, stoops and windows meet the ground on a slope

Date: 2026-11-18
Branch: `ccr-0f81b210-0f10yt` (open, PR #28)
Worktree: none (in place)

## Scope

Stage three of [`todo/door-paths.md`](../todo/door-paths.md): stairs, and no window below the
ground. Choices made with the user before building:

1. **Keep each building's floor** at the ground under its centroid, so its colliders and
   roof stay where they are, and adapt the doors, stoops and windows to the slope. The
   other option was a floor at the main door's ground.
2. **Straight stairs, up to about 2 m**: the existing stoop grows. Dog-leg flights with
   landings are not built.
3. **Mapped `steps` ways stay flat paths** for now.

All of it only applies where the snapshot has real elevation (Hills at Real). Without it
no wall gets a ground line and no doorstep a foot, and the flat world takes exactly the
code path it did.

## Measuring first

A scratch harness (not committed) decoded the shipped Mapterhorn tiles with `sharp` and
resampled them as the game does. It built every facade record round Nacka, Sickla,
Gamla stan, Sergels torg and Södermalm (260 m each) on that ground, its base at the
centroid as in the game, and compared each wall's windows and door with the ground under
them:

| | before | after |
| --- | ---: | ---: |
| doors whose sill is more than a riser under the ground | 142 / 721 | 1 |
| doors with no step down to the ground, more than a stoop above it | 302 | 10 |
| doors on a stair (more than one riser) | 190 | 409 |
| windows drawn with the ground less than 5 cm under their sill | 1 514 / 69 387 | 2 |
| windows left out | 0 | 1 835 |

The ground over a wall's base reached 7.3 m on the uphill side and fell 10.1 m on the
downhill side (a Gamla stan block on the slope to the water).

## The ground line (`buildings/facadeRecords.ts`, `buildingFacade.ts`)

`FacadeRecordContext.groundAt` is the world's ground height, given only where the snapshot
has elevation. `wallGroundLine` reads it at five points along each wall (its ends and the
quarters). It keeps the straight line between the ends, raised by the most the slope
bulges over that line anywhere: a line no sill goes under, so it errs toward the hill.

That line reaches the shader without a new attribute. The facade program already binds 15
of WebGL2's 16 guaranteed slots. `aFacadeColor` and `aDoorGlass` were `vec3`s, and their
spare fourth components now carry the line's start and end.

- **A window is left out** where its sill stands under the line at either side of its cell,
  or within 0.3 m of it (`WINDOW_GROUND_CLEARANCE`). Only where the line is over 0, so on
  flat ground a low sill is drawn as it always was.
- **The plinth rises with the ground.** Its top is the ground plus up to 0.3 m, grown
  from nothing where the ground meets the base, so a wall with no plinth of its own gets
  one only where the hill stands against it.

## Doors (`facadeRecords.ts`)

- **Choosing the wall.** On a slope a wall's access is its distance to the street plus
  4 m for every metre the ground stands over or under its floor (`DOOR_HEIGHT_COST`). A
  wall the ground stands more than 1.2 m over (the door would open into the storey above)
  or falls more than 13 risers under is not reachable. Many doors are still where they
  were: a Gamla stan house often has one free wall, and shop doors face their shop.
- **The door's height.** A door stands on top of its doorstep, and the doorstep stands on
  the ground.
  - Uphill, the door's sill is lifted to the hill: a split-level entrance.
  - Downhill, it stands on the top of a stair down to the ground.
  - The door is kept inside the drawn wall: no lower than 0.3 m above the wall quad's
    bottom (`WALL_BASE_SINK`, 4 m under the base) and with its head under the eaves.
- **The same answer in the street build.** `resolveBuildingDoors` takes `groundAt` and
  `baseY` too. Both callers get them from `threeWorld`'s `facadeGroundFor`, so a path is
  still laid to the door that is drawn.

## Stairs (`buildings/doorstep.ts`, `facadeRenderer.ts`)

- **`DoorstepRecord.foot`.** It is the height of the ground the doorstep stands on over
  the wall's base, and is absent on flat ground. The renderer, the handrails and
  `doorstepSurface` (what an on-foot body stands on) all start from it.
- **Uphill** the step stands on the higher of the ground at the wall and at its own front
  edge, so no part of it is buried.
- **Downhill** it gets as many more 16 cm risers as reach the ground at its own front edge.
  That edge moves out with every riser, so it is asked twice. The stoop goes up to
  `MAX_STOOP_STEPS` (12: 1.92 m, a flight 4 m deep), and the door sits on whatever the
  stair reaches.
- **Risers stay exactly 16 cm,** so the stoop and handrail geometry stays as it was, one
  instanced batch per riser count. The door's sill can therefore sit up to half a riser
  off the floor.
- **Where a full stair does not fit** (a neighbour, the water, the street), a stair of half
  the risers is tried, then a single step. Each still goes down to the ground, with the
  door lower in its wall: a lower entrance, as a hillside house in Stockholm has.
- **A landing or a hardstanding** whose ground falls more than half a riser becomes steps,
  so a shop door on the downhill side gets a flight too.

## Trade-offs and things left undone

- **Not looked at in the running game on a hill.** The world was loaded headless under
  software WebGL with no shader or console errors (the facade program compiles), but the
  slope itself was checked by the measurements above and by tests, not by eye.
- **Dog-legs.** A drop over 13 risers is met by a lower door rather than a turning flight.
- **Walls more than 4 m over the ground.** On the steepest plots the drawn wall stops
  4 m under the base (`WALL_BASE_SINK`) and floats above the ground below. The 10 doors
  still with nothing to the ground were not looked at one by one. Those are the two ways
  it can happen: every stair refused, or a drop past the wall's reach.
- **The windows left out** are 2.6 % of those measured: the line errs toward the hill, so
  a few windows with their sill just clear of the real ground go with it.
- **Shopfronts** on an uphill wall are not trimmed: the ground covers the lower glass.
- **Mapped `steps` ways** are still flat paths.

## Verification

```
pnpm test:lean  # lint, typecheck clean; Vitest 224 files, 2668 tests passed, 3 skipped;
                # Playwright @lean 4 passed (3.0m)
```

Headless load of the dev server (`?dev=1`) to a lifted curtain: no console errors, no
WebGL program errors.

New tests:
- `doorstep.test.ts`, 6: a stair down to the ground, with the ground still falling, capped
  and told fewer, uphill, a landing becoming a flight, flat unchanged, and stood on from
  its foot.
- `facadeRecords.test.ts`, 5: the ground line and its bulge, the downhill stair with the
  door on top, the uphill lift, a door preferring a wall at grade (and the street build
  agreeing), and the flat building unchanged.
- `buildingFacade.test.ts`, 1: the shader's buried-window rule, only where there is a hill.

## Follow-ups

- Mapped `steps` ways as real stairs, and dog-leg flights, in
  [`todo/door-paths.md`](../todo/door-paths.md).
- ~~Walls on plots steeper than 4 m~~: done 2026-11-19, a stone foundation under each
  ([`2026-11-19-wall-foundations.md`](2026-11-19-wall-foundations.md)).
