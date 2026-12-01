# Installable app, fullscreen start button, camera hand-over and bus door button

Date: 2026-10-31
Branch: `claude/game-web-app-ux-b89hk6` (open)
Worktree: none (in place)

## Scope

1. Make the game an installable web app, with minimal icon files.
2. Start the game from a fullscreen toggle button instead of a tap anywhere.
3. Remove the "PRESS X TO START" prompt.
4. Start the boxman more centred in the bus.
5. A smooth camera transition when leaving cinematic for chase aboard the bus.
6. Stop displaying the status of world generation.
7. A "GET OFF" button on the bus door when the rider is near it.
8. Default camera settings: FOV 95 degrees, distance 0.65.

## Installable app (1)

`vendor/` is Vite's `publicDir`, so the manifest, icons and service worker sit there and
are served from the root. The manifest asks for `display: fullscreen`, falling back to
standalone. Icons are a bus seen head-on in the HUD's coral on its dark teal, drawn with
PIL: a 3 KB `favicon.ico` (16/32/48), 192 and 512 PNGs, a maskable 512 with the glyph
inside the 80 % safe zone, and a 180 px apple-touch icon.

The service worker is registered in production builds only. In dev it would cache Vite's
modules and serve a stale page through hot reloads, and the e2e suite runs the dev server.
It is cache-first for `/assets/` (hashed, immutable) and the icons, network-first for the
page (so a deploy is picked up on the next launch, with the last copy as the offline
fallback), and leaves tiles, the world cache and other origins alone: they are large and
the game caches world data itself.

## Start button (2, 3)

The Fullscreen API only grants a request made inside a user gesture. `useFullscreen` used
to spend the first `touchend` anywhere on a touch device on it, which turned a tap meant
for something else into a mode change. That listener is gone; the opening's start button
is now the gesture. It is centred low over the film, reads START FULLSCREEN (START where
fullscreen is unsupported or already on, as in the installed app), and on click calls
`enterFullscreen` and then picks chase as before. The HUD's fullscreen toggle remains the
way back in after leaving it.

`ridingHint('holding')` now returns null, so the film has no text over it. X still
releases the hold: it costs nothing and keyboard players already know it.

## Rider start (4)

`BUS_SEAT_OFFSET` moved from the rearmost seat (0.88, -4.35) to the middle of the aisle
(0, 0). The aisle clamp used to drag the body off the seat on the first tick, and the
cabin rig sat hard against the back wall.

## Camera hand-over (5)

The follow camera re-seeds on a new subject and eases toward the rig, but aboard every
eased pose is pulled inside the cabin by `clampPointToCabin`, so leaving cinematic jumped
the camera through the wall on the first frame and only the aim was smoothed.
`cameraBlend.ts` blends the final camera pose instead: `setCamera` flags a hand-over when
leaving cinematic for any follow mode, the next frame captures the camera's last
cinematic pose and lens, and for 1.6 s (smoothstep) the drawn pose and FOV move from that
start to whatever the follow rig places. The start is held in the followed body's frame,
turned by the bus's heading aboard: a bus at 40 km/h covers 18 m during the blend, and a
world-fixed start would slide the view backwards off it. The follower itself keeps easing
undisturbed underneath. Freecam or going back to cinematic cancels a blend in progress.

## World generation status (6)

`WorldLoading` renders nothing while streaming. The bar at the bottom ("Streaming world
ahead of camera") was the only on-screen status during play. The initial curtain and the
error screen are unchanged, and the `aria-live` region still announces each step.

## GET OFF button (7)

`busExit.ts` decides when the button is up: aboard, bus driving, opening not holding, not
freecam, and the rider level with the doorway, within 0.6 m past either end. The check is
along the bus only, because the aisle is barely a metre wide. The runtime floats it on the
door at chest height with the same projection as the ENTER button, now shared as
`placeFloatingButton`. A click is B: `stopBusRide`.

## Camera defaults (8)

`DEFAULT_CAMERA_SETTINGS.fov` 48 → 95 and `.distance` 1 → 0.65. Saved settings keep their
values; Reset in the camera panel goes to the new defaults. The `applyCameraSettings`
tests now measure from distance 1, where the rigs were tuned, not from the default.

## Trade-offs and things left undone

- The blended camera passes through the bus shell on its way in, which reads as flying
  in through the side. A path around the body would need the sightline machinery the
  director has.
- The service worker has no update prompt: a new deploy is fetched on the next launch.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 172 files, 2141 tests passed
pnpm test:e2e   # 25 passed, 1 failed: vehicle-enter, whose `button.vehicle-enter`
                # locator also matched the GET OFF button; it got its own class, and the
                # spec then passed on its own (1 passed)
```

The container's Playwright revision is not installed, so the e2e run used
`NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium`.

## Follow-ups

- None required.
