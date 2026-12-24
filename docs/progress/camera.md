# Camera

Part of the [progress folder](README.md). 

- Three modes: chase, cinematic and freecam (2026-10-29). Hood, cockpit (and with it the
  bus passenger seat, `riderEye.ts`), orbit and top-down are gone. Chase sits straight
  behind whatever the player is, along its heading; a look drag swings it and it settles
  back 1.4 s after the drag stops.
- The game opens on the cinematic camera (`openingCinematic.ts`): the scripted opening
  ride boards the player onto the director framing the bus from outside as it runs west
  through Nacka toward the city, and holds there until the PS2-style WAKE UP prompt (App, 2026-11-07; it came and went and came
  back: a timed wake-up replaced it that morning) or X, unadvertised, is pressed, which
  puts the camera on chase (the cabin rig, aboard). The hand-over is 11 s on a time warp of
  3 (`cameraBlend.ts`), under 1% of the way at half time, and the rider gets up by
  themselves 4 s after it ends (`OPENING_AUTO_GET_UP_SECONDS` in `openingSeat.ts`). The
  GET UP button that was the quicker way was switched off and then removed (2026-12-15).
  The film opens on black (App's `.opening-veil`, opaque under the loading curtain) and
  fades up over about 10 s once the world is revealed, slowest at the start; while it
  holds, a vignette darkens the frame (`.opening-mood`), lifting over 4.6 s with the
  hand-over (2026-11-01). The rider sleeps in a kerb-side window seat on the `sitting`
  clip and stays sat after the wake-up: four game seconds on, a GET UP button (key E) comes
  up over them, and only its press stands them into the aisle on `stand_up_left` at
  0.12x, about 4.8 s, with the controls held until up (`openingSeat.ts`, 2026-11-01). The director holds its shots 1.6x longer over the film
  (`OPENING_SHOT_PACE`, 9.6 to 16 s), so its first cut comes after the fade.
  Superseded on 2026-11-07 by the title screen (Interface, below), and the WAKE UP button
  by the timed wake-up: the start screen (`ui/components/StartScreen.tsx`, 2026-11-06) was how to play: WAKE UP
  rides the bus as above; WALK, DRIVE and FLY take the player off it at once
  (`leaveOpeningRide`: the bus is retired on the spot, the player stands at the kerb end of
  the alight walk, camera on chase), and DRIVE and FLY then park a street car (the sedan
  until 2026-12-24) or helicopter and
  put the player through E's own entry at its driver's door (`boardNewVehicle`). A column
  of choices, centred, square-cornered on a dim black ground in a dim white, faded in from
  11 s into the film, WAKE UP flashing white for under a second every 4.8 s, and a dim
  fullscreen symbol in the top-left corner, under them START AT (a starting location,
  one of the overmap's teleport places, remembered in the user settings; anywhere but
  Nacka drops WAKE UP, since the bus only runs from there, and WALK, DRIVE and FLY leave
  the bus and teleport there before any vehicle is parked) and, only when there is saved
  progress, NEW GAME (behind a confirm: erases the story and stamina saves,
  `resetTerminalVelocityProgress`, keeps every setting and the save slots, and reloads), and, once a
  save slot holds a game, LOAD GAME, nothing else (2026-11-06,
  `docs/logs/2026-11-06-start-menu-location-and-new-game.md`).
  Save and load (`game/saveGame.ts`, `ui/components/SaveSlots.tsx`, 2026-11-06): three
  slots under the game menu's "Save & load", each holding where the player is, the time of
  day, the story engine's state and the stamina save. Loading (from the menu or the start
  screen) writes the slot back as the running story and stamina saves, leaves the place
  under `terminalvelocity.resume.v1`, and reloads; the next start skips the start screen, leaves the
  bus and teleports there on foot (`docs/logs/2026-11-06-save-and-load.md`). An autosave
  (`terminalvelocity.autosave.v1`, 2026-12-18) is listed above the slots, load only: the
  game writes it every 60 s while playing and when the tab is hidden or closed, never over
  a manual slot; NEW GAME keeps it (`docs/logs/2026-12-18-autosave.md`). The film is shot on wider lenses than the director's own
  (`OPENING_SHOT_FOV`, 52 to 68 degrees); fullscreen is its own choice and does not start the game. There is no
  text prompt over the film; every other game key, C included, and any click is
  swallowed, so the film cannot be ended by accident. A camera picked on the HUD still
  ends the hold. Alt+Tab or Cmd+Tab away does not end the hold. Leaving cinematic for a
  follow mode is a 9.5 s move on the degree-7 smoothstep of time squared (so it leaves
  far more gently than it arrives: a quarter of a percent of the way three seconds in, a
  third of it at two-thirds time, 2026-11-01), flat in
  speed, acceleration and jerk at both ends (`cameraBlend.ts`), its start held in the
  bus's frame aboard, or in the world if the last shot was a planted pass-by, so the
  camera sets off from rest instead of being jerked to the bus's speed; out of the film
  the letterbox opens over 7.5 s on a slow-in curve (3.6 s for C, `.is-opening`). See `docs/logs/2026-10-21-cinematic-opening.md`,
  `docs/logs/2026-10-29-cannon-physics-camera-and-start.md`,
  `docs/logs/2026-10-31-installable-app-and-start.md` and
  `docs/logs/2026-10-31-wake-up-hud-and-walks.md` and
  `docs/logs/2026-11-01-darker-opening-and-long-nights.md`.
- Camera defaults (2026-10-31): FOV 95 degrees and distance 0.65, a wide lens with the
  boom pulled in to keep the body a readable size. Saved settings keep their own values.
  The lens is shaped to the screen (`playerLensFov`, 2026-11-01): opened up upright
  (`fovForAspect`), narrowed to 0.84 of the dial across a landscape screen from 1.6:1
  (95 is drawn 80 up), and 13 degrees wider in the bus's saloon, eased in and out over
  about a second as the rider boards and alights.
- The car, bus, pill, blob and horse are drawn between their last two 60 Hz ticks, by the
  accumulator's leftover fraction (`renderInterpolation.ts`), so a 120 or 144 Hz display
  moves the followed body, and the camera with it, on every frame instead of every other.
  The simulation only ever sees tick poses, and a move made outside a tick (a teleport,
  boarding, the opening ride placing the bus) is taken as the new pose rather than slid to.
- A follow camera (`followCamera.ts`) eases one boom per subject and is re-seeded when the
  subject changes. Chase, orbit and cinematic booms pull in at a wall at once and let out
  slowly, so a building never hides the subject.
- The cinematic mode is directed (`cinematicDirector.ts`): seeded, frame-rate independent
  cuts between a long-lens flank, a high crane drifting across the subject's front and a
  kerbside pass-by with a checked sightline, under a letterbox. Sightlines see tree crowns
  (`treeCrowns.ts`): each set-up is taken from its clear side, and a shot the trees hide
  is cut short. Pitched roofs block the camera's sightlines and boom too
  (`roofVolumes.ts`, camera-only, never physics), the cinematic mode culls buildings by
  distance so a cut never opens on the last shot's buildings, and a planted shot centres
  the shadow map between the lens and the subject.
- Speed reads on screen (`speedFeel.ts`): FOV kick, dolly zoom and a clock-driven shake,
  under a "Speed effects" camera setting. Crouch is on X. See `docs/logs/2026-10-13-cinematic-world-and-camera-pass.md`.
