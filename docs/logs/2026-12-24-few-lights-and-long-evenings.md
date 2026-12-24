# Few lights at low quality, long evenings, and a speed test that asks the graphics chip

Date: 2026-12-24
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

1. "Do more GPU optimizations."
2. "Make the day night cycle longer and lengthen the golden hours when the sun is low or just
   set."

A second phone report came in the middle (Mali-G57, a build from before
[baked nights](2026-12-23-baked-nights.md)): 14.0 fps, 66 ms a frame, 36 of them waiting.

## Less for the graphics chip

Measured by leaving parts out of the picture at 35% quality: half of the time is spent on the
corners of triangles, half on pixels, and `MeshStandardMaterial` is half of it all.

- **Four lights for fifteen** (`fewLights.ts`). The number of lights is compiled into every
  program and each costs every lit pixel, on or not. At a low quality the night's light set is
  four stand-ins that take the places of the ones that are on: the player's own pair and the
  nearest other's. The vehicle rig is told how many pairs there is room for, so the last one
  fades out with distance.
- **Matte surfaces without highlights** (`matteShading.ts`). Rough, unmetallic surfaces skip
  the highlight and the sky's reflection at a low quality. A uniform, as another program for
  each surface would stall the phone whenever the quality moved.
- **Triangles.** Bridge pillars lost their hidden ends (half their triangles), lamp lenses are
  coarser, and at low quality the lines on all roads stop at 200 m, where they are a tenth of a
  pixel wide. Before, only those on decks did, at 300 m.

## A longer day

A day took under seven minutes and each sunset a minute and a half. It now takes about
eighteen: nine of golden hours, five of night, four of day. The pace is slowest from just under
the horizon to where the light has lost its red. The clock steps twice a second instead of
five times, which redraws the HUD less often.

## The speed test's last seconds

Phones do not say how long the graphics chip takes, and "waiting" does not say for what. After
the minute the speed test draws the same picture whole and with one part left out at a time,
reading a pixel back each time, and reports each time (`drawProbe.ts`). If the whole picture
takes far less than the wait, the wait is the browser's and not the drawing's.

## Verification

Software rendering at 18.0343, 59.3153, 35% quality, against main, taking turns: 60 to 50 ms a
frame at night. By day the matte shading and pillars alone gave 50 to 47. Pictures at night and
at sunset match. No phone reading yet.

```
eslint .             # 0 errors
tsc --noEmit         # clean
vitest run           # 382 files, 4372 passed, 3 skipped
playwright @lean     # 11 passed
```

The full e2e suite was not run.

## Follow-ups

- Read the new part of the speed test from the phone, and cut what it names. In software
  rendering the roads and pavements are two fifths of the picture's cost.
