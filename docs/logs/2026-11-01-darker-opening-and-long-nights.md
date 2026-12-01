# A darker, slower opening; longer nights; a dimmer, slower bus

Date: 2026-11-01
Branch: `claude/practical-bohr-1t8kwa` (open)
Worktree: none (in place)

## Scope

1. The intro should be longer, darker and moodier, starting from black and slowly fading
   into the scene.
2. WAKE UP should have a dim white accent, pulse briefly with white every few seconds, and
   appear only after at least 10 seconds of the scene.
3. The camera transition out of the film should begin even more smoothly.
4. Nights, evenings and mornings should be longer.
5. The bus interior should be dimmer.
6. The boxman's walk should be much slower indoors.
7. In the intro the boxman should sit in a bus seat on its sitting animation and slowly
   get up.

## Fade from black, and the mood (1)

Two DOM layers in `App.tsx`, both always mounted and pointer-transparent:

- `.opening-veil`: black, z 49, under the loading curtain (z 50) and over everything else.
  It is opaque from the first frame, so the curtain's backdrop, which still fades as load
  nears completion, now fades onto black rather than onto a half-built city. When the
  world is first shown (`worldShown`) it holds black 0.8 s, then fades over 9 s on
  `cubic-bezier(.55, 0, .4, 1)`, slow to start, and drops to `visibility: hidden` so a
  transparent full-screen layer is not left composited.
- `.opening-mood`: a radial vignette over the view and under every control (z 1), on while
  loading and while the film holds, lifting over 4.6 s once it is released (or as soon as
  the world shows, if the opening ride never boarded).

Done in the DOM rather than as an exposure ramp in the renderer: a black overlay at alpha
`a` is the same as multiplying the frame by `1 - a`, and it costs no shader change and is
unit testable in `App.test.tsx`.

"Longer" also came from the director: over the film it now holds each shot 1.6x as long
(`OPENING_SHOT_PACE`, 9.6 to 16 s, the pass-by's 9 s cap scaled with it). At its own pace
the first cut could land at 6 s, in the middle of the fade up.

## WAKE UP (2)

Restyled from warm amber to a dim white: a 24 % white border, 60 % text, on the same black
ground. It fades in over 2.6 s from 11 s after it mounts, which is when the hold begins,
the same frame the world is revealed; the veil is fully gone by then. The pulse is its own
`::after` layer (white border, a faint white fill and glow) flashing in 0.3 s and out by
1 s of a 4.8 s cycle, plus a text-shadow glow on the label. It is a separate layer
because an animation on the button's own `color` or `border-color` would beat the hover
and focus styles for as long as it ran. The old continuous breathing glow is gone: half a
cycle of glow read as waiting, not calling. Reduced motion keeps the delay and drops the
pulse.

X still releases the film at once. It is unadvertised, and `e2e/worldReady.ts` starts
every spec with it; gating it on the same 11 s would add that to every spec. Noted in
TODO.

## Camera hand-over (3)

`CAMERA_BLEND_SECONDS` 3.4 to 5.2, and the degree-7 smoothstep now reads time raised to
1.25 (`CAMERA_BLEND_EASE_IN`). Still flat in speed, acceleration and jerk at both ends,
but no longer symmetric: one second in it is 0.7 % of the way (was 11.8 %), at half time
about 33 %, and it arrives as before. Peak speed is lower than the old 3.4 s curve's
(0.46 against 0.64 of the distance per second). The letterbox slide went from 1.4 s to
3.6 s on a matching slow-in curve.

## Longer nights (4)

`advanceTimeOfDay` now runs at `timeOfDayPace(hours)`: 0.5x by night and twilight, ramping
on a smoothstep of the sun's orbital phase from 0.12 to 0.5 up to 1.25x in full day. It
integrates in 0.25 s substeps so a long step crosses a dawn at the right paces. Measured
in a scratch test stepping as App does (0.2 s), with night as phase < -0.15 and day > 0.35:

| | night | twilight | day | cycle |
|---|---|---|---|---|
| before | 89 s | 85 s | 66 s | 240 s |
| after | 178 s | 157 s | 54 s | 390 s |

The day is shortened a little so the cycle stays at 6.5 minutes rather than doubling.

## Dimmer bus (5)

Interior lamp 1.35 to 0.7, ceiling panels 0.3 to 0.17, floor and seat light pools 0.28
to 0.15. Seen under swiftshader, that alone barely changed the look: most of the light on
the liner and the poles is the night hemisphere (0.9), which reaches in through every
window and is not shaded by the roof. So the liner went from `0xe4d8c4` to `0x8e8574` and
the interior-only `metal` (poles and light frames) from `0x9b9b91` to `0x77776f`. A real
fix is a per-material ambient scale for the saloon; in TODO.

## Slow indoor walk (6)

Aboard, the rider walks at `MOVEMENT.cabinWalkSpeed` 1.2 m/s and `cabinBriskSpeed` 2 with
Shift (was 3.1 and 6.4, the outdoor jog and sprint), and never sprints. Slowing the body
alone would have left the feet running: the stride's rate floor is 0.6x, so a new
`indoors` flag on `BoxmanMotion` lowers it to 0.35x, and plays setting off, pulling up and
turning on the spot at 0.55x, which at their own pace snapped the shuffle into a jog and
back. The walk off the bus is indoors until its step down, and its average pace went from
2 to 1.5 m/s (max duration 4 to 5 s) so it does not jog the aisle either.

## Sitting up from the seat (7)

The GLB has a `sitting` clip that the type did not list; it is now a `BoxmanClip`.
Measured from the GLB with three's loader in node: in `sitting` the hips are about 0.1 m
above the model's origin and 0.1 m behind, the back 0.28 m behind, the feet 0.25 m below.
So `openingSeat.ts` puts the origin 6 cm into the cushion and 12 cm ahead of the seat's
centre, which rests the back on the backrest's face.

The seat is the kerb-side window seat of row 5 (z 0.75), not row 4 next to the middle of
the bus: a grab pole stands in the aisle beside row 4, and the slide out of the row went
through it.

The rider's place in the saloon (`riderLocalOffsetRef`) is the aisle spot beside the seat
throughout, and the seat is drawn as an offset from it that closes as they stand. That
keeps the aisle clamp, the seat colliders, the door button and the walk off the bus
unaware of the seat: none of them ever sees the rider inside a row. If the film is held to
the end of the line, the walk off drops the seat and starts from the aisle spot.

After the release the rider sits 1.2 s (the camera has started to move by then), then
plays `stand_up_left` (toward the aisle, on the rider's left) at 0.3x, 1.94 s, sliding into
the aisle on the vehicle moves' sine ease. Walk input is held until up. `BoxmanMotion`
gained `scriptedRate` for this, since scripted clips otherwise play at the car's 1.2x.

`busModel.ts` exports the seat layout it used inline (`BUS_SEAT_X`, `busSeatRowZ`,
`BUS_SEAT_CUSHION_TOP_Y`) so the seat is placed on a real cushion rather than on copied
numbers.

## Trade-offs and things left undone

- X skips the film before WAKE UP shows (above).
- The seated pose was checked only from behind the seat (the cabin look is locked, and a
  drag does not orbit it); see TODO.
- The hand-over still passes through the roof on its way into the cabin; it now lingers a
  little longer outside first. The existing TODO entry stands.
- The overlays darken the HUD-free frame only; the fullscreen symbol stays above the veil,
  as it was above the curtain.

## Verification

```
pnpm check      # lint, typecheck, Vitest: 187 files, 2329 tests, all passed
pnpm test:all   # the same, then Playwright: 30 passed (32.6 min), exit 0
```

Screenshots under swiftshader of the opening (black, the fade, WAKE UP over the
vignette), the hand-over, the rider seated in the window seat (with a temporary local
change that kept the seat held, reverted), and the slow walk in the aisle.

## Follow-ups

- A per-material ambient scale for the saloon (TODO).
- Look at the seated pose and the stand-up from the side (TODO).
- Decide whether X should wait for WAKE UP (TODO).
