# The game opens on Djurgården

Date: 2026-12-24
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Make the default starting location a sparse place on Djurgården."

## A place, not a new origin

`START_LOCATION` in Nacka is the origin of the metre frame: stamina saves, places' saves and
the opening ride are all measured from it, so moving it would have thrown them away. The
new start is `START_PLACE` (18.13032, 59.3266), some 3 km away in the same frame. The runtime
takes it as `startPlace`: the first world is loaded round it and the player stands there.

Picked by counting buildings round a grid of points on the shipped tiles and photographing
the four emptiest: grass, trees round it, a path in view, no building within 200 m and 28
within 450 m. The map's Djurgården preset moved to the same point, so both are the one
precomputed area.

The title, a road trip and a game that is joined by link all start there.

## NEW GAME still rides the bus from Nacka

The ride, the camp it ends by and the story follow from where it starts, so it was left. Its
world is not the title's, so NEW GAME now always reloads into the intro, as it did over saved
progress. It no longer waits for the world behind the title, which it has no use for. In a room
there is no intro and nothing reloads. If session storage refuses the flag, the bus boards
from where the player is, as before.

The title no longer plans the bus's route, which was a corridor of tiles for a ride most
loads never took.

## Two starts ship planned ahead

The deploy planned the surfaces of one start and preloaded one area. It now does both for
the title's and the intro's, and the page picks by the flag NEW GAME leaves.

## Trade-offs and things left undone

- NEW GAME loads a page where it used to go straight to the film. The loading is behind the
  same black the reload over saved progress always had.
- A load of a save still opens on Nacka for a moment before it moves the player.

## Verification

```
eslint .            # 0 errors
tsc --noEmit        # clean
vitest run          # 383 files, 4,398 passed, 3 skipped, with main merged in
playwright @lean    # 11 passed
start-screen (first two), opening-cinematic (NEW GAME), load-path, stamina-save,
ball-form, nearby-panel   # passed
bench-world-build --shipped   # planned at deploy 1.27-1.42 s, live 1.53-2.44 s, same world
```

The full Playwright suite was not run.
