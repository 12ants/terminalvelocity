# Even frames: shadows drawn ahead, uploads spread, frames paced

Date: 2026-12-26
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"The game stutters a bit and fluctuates between high and low fps, fix so the fps is more
stable." So not the average frame but the difference between one and the next. A flight and a
walk were recorded frame by frame: draws, triangles, bytes sent and script time.

## What made single frames heavy

- **The whole city's sun shadows were drawn again in every seventh or eighth frame** of a
  drive, half as much again as the frames round it: the light followed the player every
  0.75 m. The day's cycle, on by default, asked for the same twice a second standing still.
- **A new view was sent in one frame.** Turning 12 degrees picked again what is drawn of every
  large mesh, 0.3 to 0.6 MB. The lens widens with speed, and each step of that counted as a
  new view too, so a vehicle gathering speed did it every other frame.
- **A large mesh was measured in one frame**, and the fields for loose horses were gathered
  from the whole map in one.

## What was done

- **The next shadow map is drawn ahead** (`moveTo` in `render/layeredShadowPasses.ts`): into a
  depth of its own, an eighth of its casters a frame, while the last one stays on screen. Light
  and depth change places together once it is whole. The light follows every 3 m, as bodies
  have had a pass of their own since the static cache. A jump, a new option or an hour picked
  on the slider is still drawn at once.
- **What is in view is picked again a few meshes a frame** (`render/viewRuns.ts`), 64 KB or so,
  from 7 degrees or 8 m on; the last pick lasts to 12 degrees or 16 m, and only one that is
  outgrown is picked at once. A lens that widens counts as a turn by as much.
- **Frames are paced** (`game/framePacer.ts`). On a 60 Hz screen a frame of 20 ms is shown for
  one refresh, then two, then one. When over a fifth of the frames in 2.5 s are late, each is
  shown for one refresh more, down to 20 a second, and the refreshes between build the world.
  A faster pace is tried after 15 s without late frames, and half as often each time it fails.
  "Steady frame rate" in the graphics settings, on by default. Idle while automatic quality is
  on, whose budget goes by how long frames take, and during a speed test.

## What it gave

Slowed processor (2.5x), draws stubbed, before and after:

| | Flight | Walk, turning |
| --- | --- | --- |
| Triangles, median | 86 to 88 thousand | 95 to 96 |
| Triangles, heaviest tenth | 145 to 103 thousand | 147 to 113 |
| Draws, heaviest tenth | 269 to 208 | 239 to 187 |
| KB sent, heaviest hundredth | 367 to 105 | 568 to 334 |

The script's own time did not change beyond the noise. In the flight the pacer went to 30 a
second for a part of it, so the average fell from 52 to 41: the price of an even rate.

A map drawn ahead and one drawn whole from the same place gave the same picture but for 135 of
256 000 pixels.

## Left

- Not timed on a phone, nor with real draws. Draws, triangles and bytes are what a graphics
  chip is given, not how long it takes.
- A row of instances that casts (railings) is still sent whole when it is sorted, up to
  200 KB, as the shadow map draws all of it.
- New materials still link in play, five or so in a flight.

## Checks

With main of today merged in: lint and type check clean, Vitest 434 files, 4,864 passed and 3
skipped, the `@lean` browser tests 12 passed. The full Playwright suite was not run.
