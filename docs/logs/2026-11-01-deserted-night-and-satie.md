# A slower wake-up, GET UP, key buttons, a bigger bus, a deserted night town, "no" boards, glowing signals and Satie

Date: 2026-11-01
Branch: `claude/practical-bohr-1t8kwa` (open, 12ants/snacka#7)
Worktree: none (in place)

## Scope

1. WAKE UP's camera move: a much bigger ease-in, and much longer.
2. A GET UP button on the boxman, four seconds after WAKE UP. The get-up animation much
   slower, and the walk animation in the bus a bit faster.
3. Prompts to press keys: disable them, or make them buttons with the key binding, at
   their events.
4. Scale the bus up a bit.
5. A narrower chase camera lens in landscape.
6. A wider lens inside the bus.
7. Disable the neon signs for now.
8. Advertising boards at random places that say "no" in black on a brightly lit
   background, shining at night and throwing light in different colours.
9. Less inviting storefronts.
10. Building lights almost all off at night, like a deserted town.
11. Traffic lights that give off signal light and glow bright at night.
12. The music from 12ants/satie, at the intro and in the bus, and on a switch after that.

## The hand-over (1)

`CAMERA_BLEND_SECONDS` 5.2 to 9.5, and the time warp under the degree-7 smoothstep from
`t^1.25` to `t^2`. Three seconds in the camera has gone 0.27 % of the way (it was 7 % at
the same point of the old curve); a third of the way at two-thirds time; 90 % at nine
tenths. The end is as flat as before, and the peak speed is lower, about 0.3 of the
distance a second against 0.46.

The letterbox kept its 3.6 s slide for C, since a player who asked for cinematic is
waiting on it. Out of the film only (`.is-opening`, held by App for the blend's length
after the hold ends) it opens over 7.5 s on a slower-in curve.

## GET UP (2)

`openingSeat.ts` has a fourth phase, `awake`: WAKE UP no longer starts the stand-up. The
rider stays sat, and from `OPENING_GET_UP_PROMPT_SECONDS` (4) the runtime floats a GET UP
button over them (`setGetUpButton`, placed like ENTER and GET OFF, 1.15 m over the seated
origin). Watched frame by frame in a browser, it first showed over the bus from the crane
shot, and then went out of view as the hand-over carried the camera in past the rider's
head; at 1.15 m over the seated origin it stayed out once the cabin rig had settled behind
and level with that head. So it sits on the head (0.8 m), and whenever that point is off
screen it is held low in the middle of the frame instead: the rider is the one thing it is
for, so it never goes missing while offered. Its press is E's: `toggleVehicle` aboard asks `requestOpeningGetUp` first, which
only takes while the button is offered, so a key pressed before it shows does nothing
the screen has not offered. The button is WAKE UP's dim white on black, faded in, rather
than the doors' green: it belongs to the same waking.

The stand-up plays at 0.12x (was 0.3x), so it takes 4.8 s; it starts as soon as GET UP
is pressed, without the old 1.2 s pause. The riding legend is held back while the rider
is sat: the one thing to do then is GET UP.

The cabin walk: 1.5 m/s and 2.4 with Shift (1.2 and 2), the indoor stride floor 0.45x
(0.35x) and setting off, pulling up and turning at 0.7x (0.55x). At 1.2 m/s the stride
played at under four tenths of its rate and read as slow motion.

The e2e specs that walk the cabin had to get up first. `bus-interior-walk.spec.ts` does it
the player's way (waits for GET UP, presses E); `driver-dialogue.spec.ts`, which is about
the driver, uses a new `standUp()` on the `?dev=1` bus rider bridge, since GET UP and the
stand-up together are minutes of wall clock under SwiftShader. The snapshot reports the
seat phase. `opening-cinematic.spec.ts` now expects no riding legend after WAKE UP, and
GET UP to come up. `busSetDown.ts`'s half width is the scaled body's (1.3 × 1.12), so
"clear of the body" still means it.

## Key prompts as buttons (3)

`ui/hintPrompt.ts` reads the runtime's hint and decides what it is on screen:

- **A press the player can make** (E · TALK TO DRIVER, E · LISTEN, E · DISMOUNT, PRESS B TO
  GET OFF): a button with the key on a cap, doing what the key does (E through
  `toggleVehicle`, B through the bus action).
- **A press a floating button already offers** (E · ENTER …, E · MOUNT HORSE, E · GET OFF at
  the door): not drawn a second time.
- **A line about what is happening** (PULLING IN…, SWIM FOR SHORE): text as before.

The runtime's hint strings are unchanged, so the touch controls and the specs that look
for them still read them, and the whole hint stays in the live region for a screen
reader. A coarse pointer gets no hint button, as TouchControls already has one for each.

## The bus, 1.12x (4)

The bus is about 1,700 lines of literal metres, checked against a dimension sheet by tests
that measure the model. Rewriting every number to scale it would have touched all of that
and the tests. So it is scaled as a group (`BUS_SCALE`, `busGeometry.ts`), and the bus's
own frame keeps the sheet's metres: the saloon, the seats, the door, the driver's reach and
the rider's place in it are all unchanged, and only what crosses between that frame and
the world goes through the scale. In the runtime:

- where the rider is drawn (`computeRiderWorldPosition`'s new `scale`)
- the floor height (`BUS_RIDE_FLOOR_Y`)
- the seated lift
- the parked-bus clamp, both ways
- the walk off
- the door button
- the corner probes and wheel lever arms
- the wheelbase along the route
- the wheel roll radius
- the step reach
- the physics box

`setBusWheelTravel` divides the world travel back into the body, and the suspension's
wheelbase and track are the scaled ones. The aisle pace is divided by the scale so the walk
is the same speed on screen. The model tests build the bus unscaled, as they measure its
own frame.

## The lens (5, 6)

`playerLensFov` in `cameraSettings.ts`:

- **Landscape.** The dial is narrowed to 0.84 across a wide screen, eased in on a
  smoothstep from square to 1.6:1, so it is continuous where `fovForAspect` takes over
  upright. 95 is drawn as 80 up, 110 across at 16:9 (it was 134 across).
- **The saloon.** The lens is 13 degrees wider aboard, not narrowed for landscape:
  nothing in the cabin is far from the lens, so the width is room, not rim distortion.
  The cabin weight eases with a 0.7 s time constant on the camera subject being the rider,
  so boarding and stepping off widen and narrow the view over a moment.

The opening's own lens and the player's cinematic mode are untouched.

## Neon off (7)

`createThreeWorld(scene, features)` takes `ThreeWorldFeatures`, and
`DEFAULT_WORLD_FEATURES.neonSigns` is false. With no sign hung, every shop band gets its
own lettering again. The neon tests build their world with it on, so it stays covered.

## "No" boards (8)

`world/props/noSigns.ts`:

- **Placement.** Seeded per road (mulberry32 on the road id): a random gap round 230 m,
  a random kerb, 2.6 m back from the paved edge. Every carriageway but motorways, bridges,
  tunnels and stubs under 90 m. 120 m from any other board. The post and both ends of the
  panel must be off the roads, out of buildings and water, and clear in the pavement
  occupancy (a new `billboard` occupant kind). Placed after the post boxes and before the
  scattered trees.
- **Faces.** A 2.4 × 1.5 m panel on one post, its face turned to the road. Each face is an
  instanced quad whose shader draws "no" as signed-distance glyphs: a lowercase n (two
  stems under a half ring) and an o (a ring), antialiased over their own pixel footprint.
  Black, on one of seven saturated colours. By day a flat panel of colour; at night past
  white, fogged by losing energy as the neon did. Both faces, the back the right way round.
- **Glow.** An additive quad 2.4 times the board, falling off from the frame's edge and
  zero over the board itself, so it never fights the board for depth. Hidden by day.
- **Light.** A 7.5 m pool of the board's colour in the lamp light map
  (`noSignSpillSources`), the way the neon spilled: no real lights, which the forward
  renderer charges to every lit fragment.

## Less inviting shops, and dark windows (9, 10)

In the facade shader:

- **Windows.** `litScale` from `mix(0.06, 1.0, night)` to `mix(0.06, 0.04, night)`.
- **Doors.** A door's fanlight, glass and lamp are lit for a seeded few (`doorLit`: 30 % by
  day, 8 % at night). Every door had glowed.
- **Shop bays.** 40 % lit by day and 10 % at night (were 70 % and 95 %).
- **Shop interiors.** Grey half-empty shelves behind grimy glass.
- **Shop light.** `SHOP_LIGHT` is a cold tired tube (`#C6D2C4`, was a warm `#FFF0D2`) at
  `SHOP_GLOW` 0.6 (1.35).
- **Boards.** Under 45 % grime, with over a third of the letters gone and their glow at a
  quarter.
- **Awnings.** The canvas is dulled to `0x8f8a83`.

The skyline's night share went from 45 % to 3 %.

## Signals at night (11)

`TrafficLightBatch.setNight`, called with the rest of the scene lighting:

- **Lens.** The lit lens's material runs to 2.6x at full night.
- **Glow.** One additive batch per lens position, with an `aLit` attribute that collapses
  an unlit head's quad to nothing.
- **Pool.** Flat on the road 2.6 m out along the head's facing, in the colour it shows,
  rewritten on the same aspect change that repaints the lenses.

Glow and pool are hidden by day.

## Satie (12)

12ants/satie is a radio app with no audio files of its own: its archival engine streams
Wikimedia recordings, and its felt-piano engine synthesises its scores in Web Audio. The
game plays offline, so it took the scores and the voice:

- `scripts/import-satie-scores.mjs` regenerates `game/audio/satieScores.ts` (23 pieces, 151
  notes) from a checkout.
- `satiePiano.ts` is its PianoSynth without the rain, the crackle and the analyser.
- `satieMusic.ts` loops each theme to its stated length as its `getFullPlayableScore` does,
  shuffles pieces with a 3.5 s breath, and fades in and out (time constants 1.4 s and
  0.8 s). Its notes go to the audio clock 1.5 s ahead from a 200 ms timer, not a timer per
  note as the app had it, which would stumble on every long frame.

App owns it:

- **The opening.** On from the opening film, unlocked by the first pointer or key press,
  since the browser starts audio contexts suspended.
- **The bus.** On boarding any bus, off on leaving one.
- **Between rides.** A Music switch at the top level of the game menu, and M.

## Trade-offs and things left undone

All in `docs/TODO.md` (Bus, Camera follow-ups, Night town follow-ups):

- The boards are not colliders or props.
- Their ground light needs the cinematic tier.
- The glows compile their programs at the first dusk.
- Signal pools sink under a raised carriageway.
- The landscape narrowing applies to desktop screens too.
- GET UP waits for the rider to be on screen.
- The music needs a first press, has no volume slider, and its switch is not saved.
- The rider's collider is the character's own in the scaled bus's frame.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 192 files, 2388 tests, all passed
pnpm test:all   # the same, then Playwright: 29 passed, 1 failed (32.3 min)
pnpm exec playwright test e2e/phone-pickup.spec.ts   # the one that failed: 1 passed
pnpm run build:release                               # ok
```

The one failure in the gate was not this change: `phone-pickup.spec.ts` lost its page to a
navigation ("Execution context was destroyed") while it waited for the bus to go. The
page had reloaded because a git worktree was created under `.worktrees/` during the run, for
the merge to `main`. That is inside the folder the test's Vite server watches, and its
checkout writes `.html` files, which Vite answers with a full reload. Run on its own
afterwards, with nothing changing on disk, the spec passed.

In a headless browser, the whole way through: the opening, WAKE UP, GET UP, the ride,
getting off, the street and cinematic. No console or shader errors. Frame by frame, GET
UP first showed over the bus from the crane shot, four game seconds after WAKE UP. That
run is where its fallback position came from.
