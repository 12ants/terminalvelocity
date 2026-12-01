# Title screen on a plain PS2 ground, MAP on Stockholm, WAKE UP back, PS2 buttons

Date: 2026-11-07
Branch: `ccr-fe14f423-bgraj4` (open)
Worktree: none (in place)

## Scope

1. The app does not start with a loading screen.
2. No gameplay behind the menu.
3. A darker background for the first menu, in the PS2 aesthetic.
4. MAP starts with the map, centred on Stockholm.
5. NEW GAME: cinematic camera as before, with a WAKE UP button in the PS2 look of the
   conversation prompt. Pressing it moves the camera to the boxman, the start of the move
   much slower. 4 s after the move, the rider gets up and the game starts.
6. TALK lower, near the floor; every button in the game in the PS2 look.

## Loading screen and the ground behind the title

`WorldLoading` takes `quiet`: with the title up it renders an empty, `display: none`
`.world-curtain.is-quiet` rather than the verse, bar and build stamp. The element stays for as
long as the load does because the e2e specs (and `gotoWorldReady`) use "no `.world-curtain`" as
"the world is ready". A failed load still shows its error. A load's resume (LOAD GAME reloads
the page, and the title is skipped) keeps the full curtain: it is the one place nothing else
tells the player the app is working.

`.title-backdrop` (z 40, under the title and the corner buttons, over the HUD and canvas) is
opaque, so the world and the player standing in it never show behind the menu. The black
`.opening-veil` is lifted at once while the title is up; it used to sit at z 49 over the
title and fade for ten seconds. The backdrop fades out over 2.4 s when the game begins, so the
film still comes up out of the dark. Settings opened from the title are panels (z 27), so the
backdrop drops to z 26 while any overlay is open.

## MAP

MAP opens `OverMap` at once, on `STOCKHOLM_CENTER` (18.0686, 59.3293) at zoom 11.5, with no
marker (the player's position is not a place on the title's map). The WALK / DRIVE / FLY
choice moved onto the map as `OverMap`'s `choice` group, and its preset buttons are the
presets (`TELEPORT_LOCATIONS`). `startAt` now returns whether it started, so a refused start
(the bus will not be left yet) leaves the map open. The title screen's own map view, and the
`CHOOSE ON MAP` button, are gone. The `startLocation` setting and `startLocations.ts` are removed (nothing wrote or read
them once the title's own map view went); an old saved value is ignored.

## Wake up

The timed wake-up (`OPENING_AUTO_WAKE_MS`) is gone. Over the held film, once the title is
gone, App draws `.ps2-prompt.wake-up`: the dialogue box's frame (square, 1px border with the
inner rule, monospace, a blinking ▸), low and centred where the driver's box stands, in after
3 s in steps. It calls `wakeUp()` (chase, the way the camera panel picks it); X still does too.

`cameraBlend.ts`: `CAMERA_BLEND_SECONDS` 9.5 to 11 and the time warp 2 to 3. The weight at half
time went from 7% to 0.6% and at 60% from 22% to 4%, so the view hangs on the sleeper for
the first 5 or 6 of the 11 s before it visibly starts to move. The finish is brisker (the
last third carries most of the move). The letterbox slide went from 7.5 s to 8.7 s to follow.

`openingSeat.ts`: `OPENING_AUTO_GET_UP_SECONDS = CAMERA_BLEND_SECONDS + 4`. `stepOpeningSeat`
starts the stand-up by itself then, on the seat's own game clock (not wall time, so a slow
machine does not cut the sit short). GET UP stays, from 4 s on, as the quicker way.

## TALK and the buttons

TALK now floats at the bus floor beside the driver (`BUS_FLOOR_Y + 0.12`), not over the cap.

The last block of `index.css` (and `touch-controls.css`) restyles the rest in the one frame:
floating ENTER / TALK / GET UP / GET OFF buttons (a ▸ cursor, no icon, inverting to the accent
on hover), the hint prompt, legend keys, the corner buttons, the HUD action row, the title
choices and the touch buttons (square, not round). The joystick stays round.

## Trade-offs and things left undone

- Not seen in a real browser by me beyond the specs below: the backdrop's look, the prompt's
  placement and the TALK height need an eye.
- The HUD action row and the world-panel buttons were already close to this look; only their
  corners and hover were changed.
- Settings panels' internals (sliders, selects) were not touched.

## Verification

```
pnpm check        # lint, typecheck clean; 209 files, 2536 passed, 3 skipped
playwright start-screen + opening-cinematic   # 5 passed (10.7m)
                  # not run: the other 29 specs, incl. bus-interior-walk, which GET UP / the helper changed for
```

## Follow-ups

- Look at the title, the WAKE UP prompt and TALK in a browser.
- The canvas still renders under the opaque title backdrop; pause or throttle it there.
- The override block at the end of `index.css` could be folded into the original rules.
