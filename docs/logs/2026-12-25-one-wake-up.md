# One way to wake up, a finished world to fade up on, and a less worn bus

Date: 2026-12-25
Branch: `claude/project-thread-fsymgo`
Worktree: none (in place)

## Scope

1. "Make the changes more subtle" (the bus's wear and dimness, log 2026-12-25-worn-dim-bus).
2. X and the WAKE UP button move the camera differently; they must be the same.
3. The transition must properly end in chase mode.
4. A higher camera pitch inside the bus.
5. World and bus loaded before fading to them.

## X and the button

Three things made them differ:

- X ended the hold in the runtime and worked from the moment the bus was boarded, under the
  black: the move began unseen and the picture came up in the middle of it. X now only tells
  App (`onWakeUpKey`), which calls the button's own `wakeUp`, and that does nothing until the
  prompt is up, 12 s into the film.
- The move depended on the shot it left. Out of the planted pass-by shot the camera stayed in
  the street for most of eleven seconds, staring down the road the bus had left by; out of the
  others it travelled with the bus. `cameraBlend.ts` now always travels with the bus. A planted
  start gathers up its speed over a second or two, panning after it.
- X held down repeats, and the repeats after the release reached the walker as a crouch.

The camera now also goes round the bus (bearing, reach and height eased apart) rather than in a
straight line, which from a shot ahead of the bus went in through the windscreen.

A drag across the film was kept until the hand-over and then swung the cabin view aside, so
that it did not come to rest behind the rider. Drags during the film are now dropped.

## Pitch in the cabin

`INTERIOR_RIG.chaseUp` 1.6 to 2.6, `targetUp` 1.1 to 1, `chaseBack` 2.2 to 2.1. At the default
distance the view was level; it now looks about 27 degrees down the aisle.

## The fade

The intro's black used to lift as soon as the ground was in. It now lifts once the bus's and
the rider's models, the streets round the start and the skyline are in (`openingStageReady`),
or 25 s after the first world, so that a model that fails to load does not keep the game shut.
The bus sets off only then too. Other loads still show the world filling in.

## The bus

Outside wear is laid on at 45% of what it was and inside at 50%, with less rust. Materials
are about halfway back to the clean ones. Night lift 0.16 to 0.22 (0.34 before the wear),
headlight glass 0.8 to 1, running lamps 0.75 to 0.92. The inside light stays off.

## Verification

```
eslint .            # 0 errors, 380 warnings
tsc --noEmit        # clean
vitest run          # 426 files, 4,792 passed, 3 skipped
playwright          # 18 passed: @lean (12) and the bus, driver, opening and title specs (6)
```

The opening was ridden twice in the built game, waking with X (held down) and with the button.
Both followed the same path and came to rest on the same chase pose, 1.70 m up and 1.34 m
behind the rider. X pressed before the prompt did nothing.

## Follow-ups

- Look at it on a phone (`docs/todo/bus.md`).
