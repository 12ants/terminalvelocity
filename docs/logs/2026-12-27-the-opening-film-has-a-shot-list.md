# The opening film has a shot list, and begins on a sign

Date: 2026-12-27
Branch: `claude/project-thread-fsymgo`
Worktree: none (in place)

## Scope

leonel: "update the cinematic intro with some interesting camera angles and shots of the bus.
one scene should be the following: the camera slowly jibs up to a sign that reads "point of no
return" then the bus passes by it."

Read as the bus ride that plays after New game, until WAKE UP.

## The shots

`openingFilm.ts` replaces the random cutting of `cinematicDirector.ts` over the opening, and
only there; the cinematic camera the player picks is unchanged. In order:

1. The sign. The camera rises from the verge to the plate over ten seconds, and the bus comes
   from behind it, lights the sign with its headlights and drives past.
2. Low by the front wheel.
3. Low at the far edge of the road, on a long lens, as the bus comes at it.
4. Straight down from above.
5. Ahead of the bus, backing away from its headlights.
6. On the roof, looking at the road.
7. On the kerb as it goes by.
8. From behind the tail lamps up over the roof.
9. Round the front corner. Then from 2 again.

The sign is first because WAKE UP comes up after about twelve seconds, and a player who presses
it at once would never see a later one.

- Cameras near the ground ride over the other lane: on the kerb side they went through lamp
  posts and trunks.
- They are held rigidly to the bus (`exact` on the shot). Eased like the other cameras, a
  close one swung into the body in turns.
- Most look a little past the bus, so that it is beside the WAKE UP button and not behind it.
- On an upright phone the sign is nearer the middle, since the frame is too narrow to hold it
  to the side.

## The sign

`openingSign.ts`. It is stood once the ride is planned, at the first place from 88 m along
where the road is straight and no house or tree is between it and the camera. It belongs to the
ride, not the map, and stays there afterwards.

## Trade-offs and things left undone

- The sign can be walked through: it has no collision.
- Five small meshes, drawn only when in view.

## Verification

- Watched in the built game under software rendering, on a wide and an upright phone screen.
- Lint 0 errors, types clean, Vitest 460 files, 5105 passed, 3 skipped.
- Playwright: 18 passed (the `@lean` slice and the bus specs).
- Not looked at on a phone.

## Follow-ups

- None.
