# A world inspector that says what things are

Date: 2026-12-24
Branch: `claude/project-thread-tza4ui` (open)
Worktree: none (in place)

## Scope

"Improve the world inspector", with no more said, so: use it as a player would, and mend what
was weakest. What was found:

1. On a phone, from behind the player, INSPECT read the player, at 1 m, every time.
2. It read only when the mouse moved, so driving or walking left the last answer standing.
3. A house was "Building maplibre:building:14/9014/4819:1652610:66", with raw map tags.
4. It lit one pane of a wall, one wheel of a car, or every street in a tile.
5. Far-off houses, trees and bare ground were not on its list, and hidden meshes were.

## Reading

`createWorldInspector` (`src/game/worldInspector.ts`) took the raycast out of the runtime's
frame loop. It reads four times a second as the view turns, twenty while a mouse moves. With no
mouse it reads at a ring 40% down the view (`inspectionAim.ts`): the middle is the player's
back, and past it the ground at their feet. The player and what they ride are never hit.

Meshes are asked nearest first and the search stops behind the first hit. Hidden meshes are
passed over; the far skyline's cells are drawn merged and sit on a layer of their own, which
the ray has to be told of. The ground has a record so that it hides what is behind a hill.
Where polygons overlap the smaller is the answer, being the one drawn on top.

A click or tap holds on to a thing while the player moves; with the inspector out a click does
not fire. The click must not have dragged, since a drag looks round.

## Names

The records keep the map's tags. `inspectionDetails.ts` turns them into words, and the names
come from where things stand: the places inside a footprint, the street beside it.

There were no street names to find. The tiles keep them in `transportation_name`, a layer the
decoder never asked for, so `resolveCurrentStreet` had always answered null on the real map:
the HUD's area line and the bus's signs were running on their fallbacks. The layer is now
decoded, and a name is laid every 80 m along its street with the way the street runs, so that
at a junction a road does not take the name of the one that crosses it.

These go in a new `WorldData.names`, not in `labels`: `labels` is cut at 500 and ranked four
times a second, and one tile of Sodermalm holds 2,548 places.

## Trade-offs and things left undone

- Floors are the height over 3.1 m where the map gives none, and say "about".
- The class of a place is the map's, which is broad: a clinic is "Health care".
- Water has no names yet (`water_name` is not decoded).
- A reading costs about 4 ms on the sandbox's processor, as one did before; it is now paid
  four times a second while the inspector is on, and never while it is off.

## Verification

```
eslint, tsc            # clean
vitest                 # 396 files, 4554 passed, 3 skipped
playwright @lean       # 11 passed
world-inspector.spec   # 2 passed; it had stopped at the title screen on main
```

Looked at on Medborgarplatsen, on a computer and an emulated phone.
