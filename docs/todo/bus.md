# Bus

The bus: its saloon, suspension, blinds and touch controls. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

- Nothing shades the inside of the bus from the night's ambient light. The lining is left out
  of the night lift to compensate; a per-material ambient scale for interior surfaces would
  do it properly.
- The signs' text and the driver's silhouette are made in code: the garage's bus is the same
  file, and the player drives that one.
- The front blind reads TERMINUS until the destination's name streams in.
- Since `BUS_SCALE` (2026-11-01) the rider's collider radius in the saloon is the
  character's own in the bus's frame, so 12 % wider in the world than the body; the
  seated pose's offsets into the cushion are scaled with the seat. Neither has been seen to
  matter. The routing's minimum turn radius check (`BUS_DIMENSIONS.minTurnRadius`) is the
  sheet's, not the scaled bus's.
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
- The worn paint, the unlit saloon and the higher cabin camera (2026-12-25) have not been
  looked at on a phone.
