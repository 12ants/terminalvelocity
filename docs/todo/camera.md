# Camera

Camera rigs, the opening film and sightlines, with a few items filed beside them. Part of
the [backlog](README.md); anything finished moves to [`PROGRESS.md`](../PROGRESS.md) and
gets a `logs/` entry.

- The hand-over out of the opening film is a straight move from the shot to the cabin rig,
  so from a shot outside the bus it passes through the bodywork on the way in. It is over
  in a moment, but an arc in over the roof or through the door would read better.
- The opening's seated pose (`openingSeat.ts`) was placed from the `sitting` clip's bone
  positions and seen only from behind the seat; check it from the side, and the
  stand-up's slide out of the row, in the real renderer.
- GET UP (2026-11-01) is a floating button over the seated rider, so it shows only while
  the rider is on screen; four seconds after the wake-up the camera is still on the film's last
  shot, and if that shot does not frame the bus the button waits for the hand-over to
  bring the rider into view. E works the whole time it is offered.
- The landscape narrowing of the lens (`playerLensFov`) applies to any screen wider than
  square, desktop monitors included, not only to a phone turned sideways: there is no
  reliable way to tell the two apart. Judge it on a desktop.
- At the head of the aisle the cabin rig's boom can sit against the side luminaire,
  filling a third to half of the frame (seen in 2 of 9 screenshots of the driver walk).
- The cinematic director's sightlines see buildings, bridges and tree crowns
  (`treeCrowns.ts`), not lamp posts, signs or parked vehicles. None has been seen to
  matter yet.

- Lamp and board shadows (`lightShadows.ts`) are a stretched capsule decal on flat ground, not a
  silhouette of the animated body, and only the player's own body throws one: not NPCs,
  traffic or props.
- The blob and ball are off (`PLAYER_FORMS`); flip it back to re-enable, and the skipped
  tests (`it.skipIf(!PLAYER_FORMS.ball)`) run again.
- The look drag now swings the bus cabin camera, which has no collision of its own: check a wide
  drag on device for the boom passing through a window pillar.
