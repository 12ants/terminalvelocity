# Clickable everywhere, pan from anywhere, a corner fullscreen and one nested menu

Date: 2026-10-31
Branch: `claude/game-web-app-ux-b89hk6` (open)
Worktree: none (in place)

## Scope

1. Make every button clickable, including those on the right side of the screen, and let
   the camera be panned from anywhere; only the right side could be dragged.
2. Put the fullscreen toggle in the top right, always visible but discreet.
3. Show only the touch controls that do something now. Move everything else into menus
   at the top, and make the menus more compact and nested.
4. Add a restart app option.

## Why the right side swallowed taps (1)

The touch controls' look pad was the right half of the screen (`inset: 0 0 0 50%`), in a
fixed layer at `z-index: 30`. That put it above the action bar (26), the settings panel
(27) and the floating ENTER button (3). On a touch screen every tap on their right-hand
half went to the pad, and the left half was bare canvas, which the browser kept for
panning the page. Probed with `elementFromPoint` on a 844×390 touch viewport: the top
row of the action bar read `touch-look-pad` from the middle rightwards. A desktop
viewport had no blocker.

Now:

- **Look pad.** It covers the whole screen.
- **Touch layer.** It sits at `z-index: 4`, above the canvas and under every other piece
  of HUD, so each button takes its own taps and a drag anywhere else looks around.
- **Floating ENTER/GET OFF.** Moved to `z-index: 5` so they stay above the pad.
- **Canvas.** Gets `touch-action: none`, so the blob's drag-to-move scheme, which has no
  look pad, is not cancelled by the browser.

The probe now reads `touch-look-pad` everywhere but on the controls themselves.

## Corner (2)

`.corner-buttons`, top right and always up: a fullscreen symbol at 45% opacity with no
background, and the menu button beside it. Fullscreen is also there during the opening
film, which moves it from the top left, where it was. It is gone from the action bar.

## Game menu (3, 4)

`GameMenu.tsx` replaces the HUD visibility menu behind the corner button. It is a narrow
column (232px, 36px rows, 42px on touch) of sections that open in place, one at a time:

- **Travel:** map, bus route (or getting off, aboard), random place
- **Vehicles:** the car, each gta11 vehicle, remove spawned
- **Camera:** the three modes
- **Player:** blob or back, blob controls, phone with its unread count, the inspector
- **Show on screen:** the four HUD regions, and a note about Z

Below them are Settings, Developer tools in dev mode, and **Restart app**, which reloads
the page. Restarting sits behind its own section so it takes two taps, and a stray tap on
the way to Settings does not end the session. The menu button carries a red dot while
the phone has unread messages.

On a touch screen the action bar is hidden, since the menu has all of it. The desktop
keeps the bar.

## Touch controls (3)

The strip (SPAWN, BUS, BLOB, the blob scheme, PHONE, MENU) and the VIEW button are gone;
all of them are in the menu. What is left only shows while it does something:

- **Interact.** On foot it comes up only while E would do something, named by the
  runtime's prompt (`E · ENTER CAR` gives ENTER, `E · LISTEN` gives LISTEN), and in the
  floating ENTER button's green.
- **Aboard the bus.** GET OFF is always there; TALK appears while the driver is in reach.
  At the door E's prompt is GET OFF, so no second button appears.
- **The rest.** INSPECT appears while the inspector is on. EXIT, DISMOUNT, BALL, BRAKE,
  RUN and JUMP follow the mode as before.

## Specs

- **Menu button.** The corner button is `Menu` rather than `HUD visibility`.
  `hud-mobile`, `opening-cinematic` and `world-surfaces` look for it by that name.
- **Inspector.** `world-inspector` runs at phone size, where the action bar is now
  hidden, so it opens the inspector from the menu.

## Trade-offs and things left undone

- **Camera on touch.** It has no button of its own any more; it is in the menu. A camera
  switch is rare enough on a phone.
- **Opening an overlay from the menu.** It replaces the menu, as one overlay at a time
  always has. Closing it returns focus to the menu button.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 177 files, 2198 tests passed
pnpm test:e2e   # 30 specs: 28 passed in the gate run; the 2 in world-inspector failed
                # there and passed on their own after the fixes below (2 passed)
```

The inspector spec turned up a real fault. The inspector's panel was drawn only while the
HUD's "Places & speech" region was up. That region is off in zen mode, so choosing Inspect
world from the menu switched the inspector on and showed nothing. The panel now shows
whenever the inspector is on. The spec also clicks through the menu from inside the
page, since it does not wait for the loading curtain to lift.

In a browser, the `elementFromPoint` grid on 1280×720 (fine pointer) and 844×390 (touch),
and screenshots of the open menu on both.
