# Bus

The bus: its saloon, suspension, blinds and touch controls. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

- The rear wheel housings are not rider colliders: the rider reaches up to 10.3 cm into
  them between the seat rows over the rear axle. The kerb-side one must not block
  boarding on foot through the door.
- Look at the saloon's light pools and step lamps at night in the real renderer, in both
  the PS2 and full tiers; they were tuned against tests and a scratch software renderer.
  Dimmed again on 2026-11-01 and only seen under swiftshader since: the pools read as
  grey blotches on the black floor there.
- The night hemisphere lights the saloon as brightly as the street, since nothing shades
  the inside of the bus from ambient. The 2026-11-01 dimming darkened the liner and poles
  to compensate; a per-material ambient scale for interior surfaces would do it properly.
- `busSuspension.wheelTravel` keeps its own 0.13 default rather than reading
  `BUS_DIMENSIONS.suspensionTravel` (a test holds the two together).
- The front blind reads TERMINUS until the destination's name streams in.
- Since `BUS_SCALE` (2026-11-01) the rider's collider radius in the saloon is the
  character's own in the bus's frame, so 12 % wider in the world than the body; the
  seated pose's offsets into the cushion are scaled with the seat. Neither has been seen to
  matter. `BUS.laneOffset` (1.9 m) was not widened for the bigger body, and the routing's
  minimum turn radius check (`BUS_DIMENSIONS.minTurnRadius`) is the sheet's, not the
  scaled bus's.
- On phones the bus's RUN touch button covers part of the action hint.
- ~~Only E · TALK TO DRIVER shows in zen mode.~~ Decided 2026-10-25: every hint shows in
  zen mode except PRESS B TO GET OFF, which stays up all ride and is the key legend in all
  but name. Since 2026-11-01 that one is a B GET OFF button (`hintPrompt.ts`), still
  hidden in zen mode.
- The bus's suspension now accepts a road surface up to its roof height above it, so it
  climbs back onto a deck a rebuild has raised. Not yet watched on the opening ride's two
  bridges in the real renderer; verified offline and by unit test.
- The README screenshots (`screenshot-bus-ride.png`, `screenshot-bus-street.png`) show
  the old ride from Nathorstvägen.
