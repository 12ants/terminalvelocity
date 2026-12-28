# Automatic quality in three steps

Date: 2026-12-28
Branch: `claude/project-thread-x2o7no`
Worktree: none (in place)

## Scope

leonel, 2026-12-28: "fix how the auto performance modes work", after the aberration slider did nothing
because a switched-off automatic quality had lowered the picture.

## What was wrong

- **Off was not off.** Since 2026-12-26 the picture was lowered under 14 frames a second with the switch
  off, and since 2026-12-27 under 22. The setting's text still said 10.
- **It never came back up.** Every step up wants 15 s with headroom, and one frame long enough to
  move the average started that over. In both speed tests read (2026-12-27, 13:52 and 16:24 UTC, a
  laptop, automatic quality off) the quality is "35 to 35%" in all three stretches, the woods at 36
  frames a second included, where over 28 is headroom.

## What changed

- `autoQuality` is `off`, `slow` or `on`. `slow` is what the switch's off did, and stays the default, as
  leonel asked for a game that never dips below 10. Stored switches are read as `slow` and `on`.
- Time without headroom is taken off the wait three times over, not all of it (`SLOW_WEIGHT`), and no
  frame counts for more than 250 ms. A drive that is slow a third of the time stays down.
- A level that was too slow is tried again after 30 s, was a minute. The wait still doubles, to the
  same eight minutes. A slide to 35% at the start of play took three minutes to undo.

## Trade-offs and things left undone

- A place just easy enough can be tried again sooner, and each failed try is a second or two of slow
  frames and a change of picture: one try more in ten minutes at worst.
- Off on a slow device is slow: 7 frames a second here where When slow has 13.
- A phone held to 30 by its battery saver still looks slow to On, whatever is drawn.

## Verification

In the browser, software WebGL: Off stayed at 100% at 7 frames a second. When slow went to 35%, and with
most draws left out, in place of an easier view, was at 50% within 60 s and 70% within 80.
The test with the woods' frame times fails on the old budget.

`pnpm check`: ESLint 0 errors, types clean, Vitest 5,297 passed and 3 skipped. Playwright `@lean`: 13
passed. The full suite was not run.
