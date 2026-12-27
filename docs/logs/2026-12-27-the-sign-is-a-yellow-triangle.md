# The sign is a yellow triangle, and the second shot

Date: 2026-12-27
Branch: `claude/project-thread-fsymgo`
Worktree: none (in place)

## Scope

leonel, about the "point of no return" scene of the opening film: "don't make it the first shot
and make the sign a yellow triangle". It follows
[the shot list](2026-12-27-the-opening-film-has-a-shot-list.md).

## What changed

- The film opens with the rise from behind the bus, over the fade from black. The sign is no
  longer in the order of shots: the film cuts to it when the bus has 118 m left to it
  (`SIGN_RUN_UP`), so the bus passes just as the camera is up. It is shown once.
- It is the second shot because WAKE UP comes up after about twelve seconds, and a player who
  presses it soon would not see a later one.
- A shot that ends just before the sign is held for it. Without that, one or two others flashed
  by for a second each.
- The sign stands further along, from 205 m instead of 88 m, and the jib takes 8 s, was 10.
- The plate is a Swedish warning triangle, yellow with a red edge, 2.7 m a side so that the
  words can be read on a phone. One post, and no lamp: at night the plate gives back some of its
  own color, like a reflective sheet.
- On a wide screen it stands clear of WAKE UP to the side, on an upright phone above it.

## Trade-offs and things left undone

- The red edge looks grainy while the headlights are on it at the lowest picture quality. It
  looks like the retro look's color dithering, but that was not traced.
- The sign can still be walked through.

## Verification

- Watched in the built game under software rendering, on a wide and an upright phone screen.
- Lint 0 errors, types clean, Vitest 460 files, 5112 passed, 3 skipped.
- Playwright: 18 passed (the `@lean` slice and the bus specs).
- Not looked at on a phone.

## Follow-ups

- None.
