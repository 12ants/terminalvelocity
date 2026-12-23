# Automatic quality and a frame rate display

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

Keep the game smooth on phones: a frame rate display, and quality that lowers itself when the
game gets slow, on by default, with a way to override it.

## What was there

`renderBudget.ts` already moved a scale between 100% and 35% on slow frames, but:

- It could not be switched off.
- Its resolution step did nothing on an upright phone. The PS2 look draws 448 lines, and on a
  844 px tall screen that is a pixel ratio of 0.53, already under the lowest cap (0.525).
- A machine fast enough at one level and too slow at the next bounced between them for good.
- It counted frames from behind the loading curtain, so play could open at reduced quality.
- The frame rate was in the HUD readout, which boots hidden, and never read under 20 fps.

## Automatic quality

`RenderOptions.autoQuality`, on by default and for settings stored before it. Not a tier's, so
pressing a tier leaves it alone. Switching it rebuilds nothing; off, the frame loop puts the
budget back to 100%.

New at lower scales: the PS2 look's lines go from 448 to about 290 (from 55% down), MSAA
becomes FXAA and bloom goes (from 70%), and the sun's shadow frustum re-centres every 3 m
rather than 0.75 m (from 55%), since each re-centre redraws the city into the map. Bloom stays
if it alone keeps the post pass on: a frame without the pass needs other programs, and
compiling them all would stop the game.

A step up undone within 15 s doubles the wait before the next, up to 16 times. A step up that
holds clears it.

## Frame rate

`FrameRate.tsx`, in the HUD readout or alone in its corner while the HUD is hidden. "Frame
rate" under "On screen" turns the corner one off. It smooths the frame's real length.

## Trade-offs and things left undone

- Clouds stay on at every level: about 18 ms of a 1280x720 software frame, and an upright
  phone in the PS2 look draws about an eighth as many pixels.
- The shadows are never switched off by it: that recompiles every material in view.
- A phone held to 30 fps by its battery saver looks slow whatever is drawn, so it is taken to
  the lowest level for nothing. A slow phone in step with its display gives the same frame
  times, so the two cannot be told apart by them. The switch is the way out.
- The level is not remembered between sessions.

## Verification

Phone-sized window (iPhone 13, 390 px wide, upright) at Skeppsholmen under SwiftShader, one
run: automatic quality on fell to 35% within about 8 s of play, 263x448 to 171x291, at 8-11
fps; switched off in the same session, 263x448 at 4-6 fps. No real phone or GPU was measured.

```
eslint .                       # 0 errors, 308 warnings
tsc --noEmit -p .              # clean
vitest run                     # 361 files, 4253 passed, 3 skipped
playwright test --grep @lean   # 11 passed, in two shards side by side; one spec was run
                               # again after the shards' shared dev server closed under it
```

## Follow-ups

In [`docs/todo/performance.md`](../todo/performance.md): thresholds on a real phone, and the
battery saver's 30 fps.
