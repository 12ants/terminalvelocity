# Interface

Part of the [progress folder](README.md). 

- "Look for" (2026-12-25, J, the menu's tile or the action bar; `LookForPanel`, `useLookFor`,
  `game/lookFor.ts`, `world/providers/poiSearch.ts`): pick one of 14 types of place, gas
  stations first, and get the eight nearest within 4 km, read from the map tiles rather than
  the loaded world. Tags name only those while it is on; the nearest, or the one picked, is
  held at the side of the screen with an arrow when out of view. A bar at the top stops it.
- Names of nearby places hover over them (2026-12-24, `game/placeTags.ts`,
  `game/placeTagLayer.ts`, `HudPlaceTags`): at most three tags, each with what the place is
  and how far, a line down to the place, and room made when two would overlap. DOM elements
  moved by the runtime, so nothing is added to the scene. They show with the HUD on, and the
  "Nearby areas & POIs" switch turns them off. The top line names only the street you are on.
- E reaches further, and its floating buttons stay on screen (2026-11-29). Every press-E
  interaction has a longer reach: the car 6 m (was 4.5), a spawned vehicle's door 3.5 m
  (2.4, and the walker is carried there at no more than a run), the camper's door 2.6 m,
  the horse and a train 4 m (2.5), the fire 9 m (6), a shop's spots about half again, the
  bus door 1 m (0.6) and the driver 1.8 m (1.5). A shop's spots other than its door are
  offered only from inside its walls, which the longer reach would otherwise carry through.
  ENTER, MOUNT, GET OFF and TALK are no longer hidden when their object leaves the view:
  the button is held at the screen's edge on the object's side, from behind the camera
  too, with its arrow pointing there (`game/floatingButtonPlacement.ts`).
- A verbose system log for developers (2026-11-09): dev tools' "Verbose system logs" switch
  puts every world load, build (full, buildings, street, skyline), render-budget and shader
  step and the main gameplay changes into the LOG panel, which filters by subject and can
  be paused. `e2e/street-follow.spec.ts` (`@lean`, about a minute and a half) checks it and
  the street layer following the player in a browser.
- The title screen (2026-11-07, `TitleScreen`) is NEW GAME, LOAD GAME, MAP and SETTINGS.
  Only NEW GAME plays the bus intro: the runtime holds the opening ride back
  and boards it, in the world already loaded, on `startOpeningRide`, so behind the title the player
  waits on foot at the start. NEW GAME asks nothing, not even over saved progress (which it
  erases, keeping settings and save slots), and nothing is pressed over the intro: the
  rider wakes 4 s into the film. LOAD GAME goes to a save's place with its progress; MAP starts
  at a preset place or one picked on the map, walking, driving or flying.

- Prompts to press a key are buttons now (`ui/hintPrompt.ts`, 2026-11-01): a runtime hint
  that names a key (E · TALK TO DRIVER, E · LISTEN, E · DISMOUNT, PRESS B TO GET OFF) is
  drawn as a button with that key on a cap, which does what the key does; one a floating
  button on the thing already offers (ENTER, MOUNT, GET OFF at the door) is not drawn
  again; only lines that say what is happening stay text. A coarse pointer gets no hint
  button, TouchControls having its own. The whole hint is still announced.
- Radio (`game/audio/`, 2026-12-24), the game's only music: four stations, all made in the
  browser with nothing to download. Klaver is the Satie on a felt piano ported from the
  12ants/satie repository (23 scores; `scripts/import-satie-scores.mjs` regenerates them);
  Natt, Regn and Puls play songs written by rule (`radioSongs.ts`) on a small synth band
  (`synthBand.ts`). Off at every start, except that a new game opens with Klaver playing. The
  game menu's Radio row switches it, and while it is on has the stations, the song playing,
  next song and volume; M switches it, comma and period turn the dial. The station and the
  volume are saved. Its button on the screen (the quick menu's) opens the same controls in a
  small menu of their own (`RadioMenu`, 2026-12-25).
- Loading curtain with rotating original verse (`loadingPoetry.ts`), the current
  build step and a real progress bar. Streaming updates draw nothing (2026-10-31): the
  world stays playable behind them, and the step is still announced to screen readers.
- Installable web app (2026-10-31): `vendor/manifest.webmanifest` (fullscreen display),
  minimal bus icons (`favicon.ico`, 192/512 PNGs, a maskable 512, an apple-touch icon) and
  a small service worker (`vendor/sw.js`, production builds only) that caches the hashed
  build output and the page shell. Fullscreen is only ever asked for from a button; the
  first-tap-anywhere request on touch devices is gone.
- Aboard, a GET OFF button floats on the door while the rider stands level with it
  (`busExit.ts`), doing what B does, and E does the same there (hint `E · GET OFF`). It
  is green like ENTER, with a door symbol and an E key cap; both floating buttons are
  projected through an up-to-date camera after the lens is written (the stale view made
  GET OFF jump about while the bus moved) and kept whole on screen. Rides start the
  rider in the middle of the aisle.
- Asking to get off lights a red stop lamp over the doorway, seen from inside and out,
  until the rider is off (`setBusStopRequested`). The bus pulls in for it at 4.5 m/s²
  (`BUS_STOP_BRAKE`, was the 2.5 service rate) with a 1 m run-out (was 2 m), and the doors
  open on a 0.2 s time constant (was 0.35 s). Red signals are still approached at 2.5.
- The chase camera aboard is no longer clamped into the cabin: it can sit inside the bus
  or outside it, and building occlusion applies aboard too.
- `maplibre-gl` (JS and CSS) is dynamically imported by `OverMap`/`BusOverMap` rather
  than loaded from `main.tsx`, so the teleport/bus-planner map library — over a third of
  the whole gameplay bundle — only loads once one of those overlays actually opens.
- HUD regions can be hidden individually or all at once; settings persist to
  localStorage with a pagehide flush.
- The action bar (2026-10-31) is four groups of symbol buttons (`Icon.tsx`): travel
  (map, bus, random place), vehicles, tools (inspector, phone) and the game (dev tools,
  settings, fullscreen), each with a short word and its key in the corner; on a phone only
  the symbols show. The CAR button is gone (the vehicle menu's first entry), and the
  settings panel holds settings only. The key legend's single-press keys (E, B, C, N, G,
  V, Z) are buttons too; held keys stay labels.
- A Developer mode switch in the settings panel turns the developer surface on and off
  without rebuilding the runtime, and the choice is remembered. `?dev=1` still switches
  it on at load without saving it.
- The player's lens opens up on an upright screen (`fovForAspect`): landscape draws the
  dialled vertical angle, portrait keeps the angle across the screen's mean side, capped
  at 120 degrees up (95 dialled at 390×844 draws 116 up, 73 across, where it was 53
  across). It follows the screen live, so turning a phone re-frames the view.
- A faint fullscreen button sits in the top-left corner from the loading screen on, above
  the loading curtain, and never moves; the speed readout steps right to clear it. The
  top-right corner holds the game menu
  (2026-10-31, `GameMenu.tsx`). The menu has Map,
  Vehicles, Phone and Inspect at its top, then sections that open one at a time (2026-12-24).
  Under the menu button stand the quick buttons the player has switched on in the menu's
  On-screen buttons section (2026-12-25, `QuickMenu.tsx`, listed in `src/game/quickMenu.ts`).
  On a touch screen it replaces the action bar. Touch controls show only what does
  something now: the interact button only while E would, named by its prompt. The look
  pad covers the whole screen under every other piece of HUD; it was the right half, on
  top of the action bar, and swallowed its taps. See
  `docs/logs/2026-10-31-touch-layers-corner-and-menu.md`.
- Touch controls and a mobile layout; dialog focus management; live regions for status.
  A touch device boots with its controls on (zen hides only the chrome), and gets a PHONE
  button once the phone is found.
- Keys: Ctrl/Cmd/Alt chords are the browser's; only text fields count as typing (a dragged
  slider no longer swallows shortcuts); a HUD button or slider focused by a click hands
  Space, Enter and the arrows back to the game (`keyboardCommands.ts`,
  `usePointerFocusRelease.ts`). The action bar fits one row at 1280 px, and the nearby line
  names each place once and never the street you are on.
- The UI is a restrained monospace, monochrome UI language with
  square controls, visible focus, safe-area-aware mobile surfaces, and 44px coarse-pointer
  targets. Dense world settings become a bottom-anchored surface on phones.
