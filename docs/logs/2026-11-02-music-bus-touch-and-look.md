# Music plays until switched off; bus touch controls and look

Date: 2026-11-02
Branch: `ccr-56f824e8-tg6p9n` (open, PR #9)
Worktree: none (in place)

## Scope

1. The music starts with the app and does not end until turned off.
2. Hide the TALK, RUN and GET OFF touch buttons inside the bus.
3. The buttons should appear on the item.
4. Camera panning in the bus.

## Music

`satieMusic.ts` already chains pieces forever; what stopped it was App's rule that the
music rides the bus (on aboard, off with the step down). Both halves are gone: it is on
from the start and only the menu switch or M changes it.

## Bus touch controls and floating buttons

Aboard, the touch bar carries no action buttons, only the joystick and the look pad. GET
OFF already floats on the door; TALK now floats on the driver the same way (`setTalkButton`,
anchored over `BUS_DRIVER_POSITION`), shown exactly while `driverInReachRef` says E would
talk, and `hintPrompt.ts` counts 'TALK TO DRIVER' as floated so it is not drawn twice at the
foot of the screen. The touch `onBus` prop went with its only button. "On the item" was read
as "on the thing it acts on": the driver and the door.

## Look in the bus

The look drag's offset was skipped for the rider and bus camera subjects. It now applies
aboard too, recentring as elsewhere; still not while the opening film holds the camera,
nor during the scripted step down.

## Trade-offs and things left undone

- The cabin camera has no collision of its own for the swung boom; a wide drag may put it
  into a window pillar for a moment before it recentres. Not seen yet; check on device.
- 'PRESS B TO GET OFF' at the foot of the screen is a HUD hint, not the touch bar, and stays.

## Verification

The Playwright run that finished after the merge: 27 passed, 3 failed.

- `ball-form.spec.ts` waited for a ball that `PLAYER_FORMS.ball` switches off. It now
  skips while the form is off.
- `gta-vehicle-interaction.spec.ts`, sedan and helicopter: `page.screenshot` ran past the
  5-minute test timeout late in the run. This matches the full-suite failure noted on
  2026-10-31 (`2026-10-31-boxman-moves-and-shadows.md`), which passed when run on its own.
  Re-run on its own, the sedan and helicopter passed and the airplane timed out instead,
  each case taking 4.9-5.0 minutes. The spec inherited the 300 s default while every other
  opening-ride spec sets 480 s; it now does too.
