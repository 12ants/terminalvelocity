# Light that flickers with its sign

Date: 2026-12-27
Branch: `claude/project-thread-f7dw9k` (merged to `main`)
Worktree: none (in place)

## Scope

"lights or signs that flicker should flicker the light they cast too, also when a sign is
broken, it should flicker rapidly then go more dark than before"

1. Cast light follows the flicker.
2. A sign that is broken stutters rapidly, then ends darker than it was.

"Broken" was read as knocked over by the player, not as the boards that are only failing.

## Cast light

Only the four nearest real lights flickered (lampLightRig.ts), and on a phone's low quality
there are none. What lights the street is the baked lamp light map, which gave a nearly dead
lamp the same steady pool as a sound one.

- Each source in the map carries its fixture's `FlickerSpec`, and `LampLightBinding.flicker`
  bakes a pool's own rectangle again when its fixture has changed. The shaders are untouched.
- Within 90 m only. Farther pools are baked at their tier's average (`MEAN_LIGHT`), so a street
  of failing lamps is a little darker than before, and a nearly dead lamp lights almost nothing.
- Looked at 20 times a second and redrawn for a change over 0.1. Each upload may have a phone's
  driver copy the whole texture, and the hum of an old lamp (0.08) shows in no pool.
- Which sources reach into a rectangle is found once, as none ever moves.
- The player's shadow in that light and the traffic masts' go by the same flicker: a shadow
  stayed on the ground after its light had gone.

## A broken board

`breakingLight` is a pure function of the time since the hit: 24 beats a second, with flashes
further apart and weaker until 1.4 s. The board's face, glow, pool, real light and shadows go by
one shared spec (`NoSignPlacement.flicker`), so `brokenAt` set once reaches all of them. The
board stays among the lit ones until it is out, through a street rebuild too. The face ends at
0.35 of what an unlit board shows, by day as well.

## Trade-offs and things left undone

- Street lamps and traffic lights that are knocked over still go out at once, as before.
- The pool may trail its lens by up to 50 ms.
- Not timed on a phone.

## Verification

Södermalm (18.0440, 59.3180) at 23:00, 118 lamps and 6 boards, map of 258 texels a side: the whole of
`setAnimationTime` takes 0.005 ms a frame on average and 0.2 ms at worst, with 14 uploads a
second of some 17 rows each. Photographed: a failing lamp lit and out, and a board before, during
and after a hit.

```
eslint                      # 0 errors, 392 warnings
tsc --noEmit                # clean
vitest                      # 449 files, 5007 passed, 3 skipped
playwright --grep @lean     # 12 passed, in two shards
```

## Follow-ups

- None.
