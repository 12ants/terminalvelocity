# In-house physics again, world generation settings, building colliders that fit

Date: 2026-11-06
Branch: `claude/bold-ptolemy-myu4hc` (open)
Worktree: `/home/user/snacka-wt` for the work, while an e2e run held the main checkout;
fast-forwarded back and removed.

## Scope

1. "implement the previous physics engine instead of cannon"
2. "add options for world rendering like how and a how much roads/buildings etc should
   generated"
3. "update the buildings hitboxes so they are more accurate"

## 1. The in-house physics engine

cannon-es became the default on 2026-10-29 behind the same `PhysicsWorld` interface, with
the in-house engine (`physics/world.ts`) kept behind `?physics=legacy`. Every test of
behaviour that mattered (ground, breakaway props, `removeLayer`, the gta11 vehicles) already
ran on both engines, so switching back is the runtime creating `createPhysicsWorld()` again.
cannon is removed rather than flipped behind the flag: the request was for the previous
engine *instead of* cannon, and a second engine nothing runs on would drift. Gone:
`cannonWorld.ts`, `engine.ts`, `cannonWorld.test.ts`, the dependency and its lockfile
entries (hand-removed; `pnpm install --frozen-lockfile` accepts the lockfile and pruned the
package).

What cannon did that the in-house engine does differently, now in TODO: it substepped a
fast body to 0.4 m of travel; the in-house engine casts one ray from a car over 50 m/s,
which catches a post dead ahead but not one a corner clips.

## 2. World generation settings

A **World** section in Settings (`ui/components/WorldOptions.tsx`):

| setting | choices | default |
|---|---|---|
| Buildings | None, 25%, 50%, 75%, All | All |
| Building height | Lower (x0.6), Mapped, Taller (x1.5) | Mapped |
| Roads | Main, Streets (all but paths and tracks), All | All |
| Road width | Narrow (x0.85), Mapped, Wide (x1.25) | Mapped |
| Trees | None, Few (x0.5), Normal, Lush (x1.6) | Normal |
| Street furniture | on/off (the existing render option, until now dev-only) | on |

Steps, not sliders: every change rebuilds the world, and a dragged slider would start a
rebuild at every pixel.

`world/worldGeneration.ts` applies them to the map snapshot **before anything is built
from it**, not in the renderer. That is the point of doing it there: the building layer,
the bridge and prop colliders, the furniture along the roads and the street names all read
the same snapshot, so a building left out is not an invisible wall and a road left out
grows no lamps. The runtime keeps the raw snapshot (`rawDataRef`), so a change of setting
regenerates from it and hands the result to the world ahead of `setRenderOptions`, which
does the one rebuild. At the defaults the snapshot passes through as the same object.

Every choice is a function of the feature's own id (an FNV hash), so the same setting gives
the same city on every load and every streamed snapshot, and raising a setting only adds.
Buildings go smallest first: the rank is the hash raised to a power that grows with the
footprint (`sqrt(area / 200)`, clamped 0.4 to 3), which needs nothing from the rest of the
snapshot. On the six shipped areas (8,868 buildings, median footprint 245 m2) 25/50/75 keep
31/53/76% of the buildings and 49/69/87% of the footprint area, close enough to label them
as percentages.

Piers stay under every road setting: the walkway out over the water is a structure more
than a road, and removing it drops the player in the sea.

## 3. Building colliders

Before: one minimum-area box round the hull for any footprint filling 65% of it, and a
ring of 30 cm walls round a hollow for the rest. Measured over the six shipped areas by
sampling a 0.5 m grid round every footprint:

| | before | after |
|---|---|---|
| collider area outside the outline, beyond 0.2 m (invisible wall) | 478,896 m2 | 112 m2 |
| footprint area further than 0.35 m inside with no collider (hollow) | 1,368,997 m2 | 6,183 m2 |
| bodies | 23,183 | 67,387 |
| bodies within 140 m of the Gamla Stan start | 283 | 1,262 |
| footprint area in total | 4,637,829 m2 | |

`world/buildings/footprintBoxes.ts` covers a footprint in one of three ways, tightest
first (2,791 / 1,561 / 4,516 of the 8,868):

- **One box** where the minimum-area rectangle stays within 0.3 m of the outline all round
  (walked at half-metre steps, so a chamfer and the mouth of an L both fail it).
- **Rectangles** where every facade is square to one frame (the length-weighted dominant
  edge direction): the outline snapped to it (no corner moved more than 0.35 m), a grid on
  its own lines, the inside cells merged greedily into rectangles. Exact and solid; an L is
  two boxes. Courtyards fall out of the grid for free.
- **Walls** for anything else: a box behind every facade, outer face on it, reaching in
  until another facade or corner crosses the strip behind it (40 m at most). In a convex
  footprint the walls between them fill it. At a sharp corner (inside angle under 90) a
  wall of depth d must be cut back d / tan(angle) or it pokes through the neighbour, which
  leaves the point hollow; so that facade gets a stack of walls from 0.3 m deep, each
  `1 + 1/cos(angle)` times the last. With that ratio a point in the corner at depths a and b
  behind its two facades always has a wall of one of them between its depth and the
  corner's, so the stack leaves only the last 0.3 m of the point hollow. A full wall cut
  back at a sharp corner is no deeper than half the depth at which its cuts meet: deeper
  only loses area. Then a core of 1.5 m cells fills whatever the walls missed.

Every wall is walked against the outline and halved in depth until it stays inside: the
map has outlines that cross back over themselves (one at Gamla Stan steps back 47 cm at its
foot so that its last facade crosses its first), and the neighbour logic trusts a simple
polygon. That one building had 4,503 m2 outside before; the check is what took the
"outside" figure from 1,460 m2 to 112 m2 in this work.

Cost. The cover takes 0.16 ms on average (box 0.03, rectangles 0.08, walls 0.23), up to
about 10 ms for a large crooked block, against about 0.03 ms for the old single box. The
building layer used to work every active building's descriptor out again on each new
snapshot, to compare; covers are now cached by building id and a hash of the outline
(`buildingColliders.ts`), so that is a lookup. The per-tick cost of more bodies is that the
character controller and every ray walk every body's bounds: at Gamla Stan about 1,000 more
bounds tests per pass, a few hundredths of a millisecond.

Items for the stamina game now go on any roof with a box under them (`descriptorCovers`);
before, only single-box buildings had a roof at all.

## Trade-offs and things left undone

- Three times the building bodies. A spatial query in place of the walk over every body
  (`world.raycast`, `characterController`) would take body count out of the per-tick cost.
- A sharp corner keeps its last 0.3 m hollow, and a large crooked block's core cells
  coarsen past 1,024 cells, so its roof can have holes under a couple of metres wide far
  from any facade.
- Roads set to Main or Streets do not change the bus routes, which are found over their own
  fetch of the map: a bus can drive down a street that is not drawn.
- A change of world setting rebuilds the world in one block, as every other settings change
  already does.

## Verification

```
pnpm test:all   # lint and typecheck clean; Vitest 196 files, 2425 passed, 3 skipped;
                # Playwright 34 passed, 1 skipped (ball-form, skipped as before), 52.8 min,
                # world-generation.spec.ts among them (1.8 min)
```

Measurements above came from scripts run against the shipped tile cache through Vite's
SSR loader (the footprint sampling and the 140 m body counts), before and after.

## Follow-ups

- Spatial queries for rays and the character controller (TODO, Physics).
- Substepping for a boosted car (TODO, already there, reworded).
