# No programs made in play

Date: 2026-12-26
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

"Every few seconds, the game stutters and dips to about 1 fps for a second."

## What it was

Nothing in the game's own script takes that long: standing, walking and flying at a quarter of the
processor's speed, no frame's script passed 0.25 s. The first automatic report, from a laptop
(Intel UHD 600), had pauses of 1.0 to 1.8 s with nearly all of each in handing over the drawing or
in waiting, which is where a driver links a shader program. So the programs made in play were
counted, and there were 48 in 45 s standing still by day, one a second:

- **The night's set of programs was prepared by day** (`render/nightLights.ts`), one a second, for
  when the sun goes down. A driver that links aside takes no notice. One that does not stops
  the picture at each. The previous round slowed this from five a second to one, which made it
  into the stutter it was reported as.
- **The bloom's three programs were compiled in one frame**, where the frame rate had kept the bloom
  off from the start and then recovered.
- **The frame rate's floor forgot what it could not hold.** Slow at full, it loses two steps; the
  first step back up held, which cleared the memory of the second. The picture size and the near
  buildings changed at each round.

## What was done

- Under the PS2 look (and a low automatic quality) the four stand-in lights are in the scene by day
  as well, so day and night are the same programs and there is no other set to prepare, nor
  anything to switch at dusk. A light that is out is passed over at a comparison
  (`patchLightReach` in `render/unlitLights.ts`) and is not sent to the programs already.
- The post pass compiles what the player's effects need when they are set (`prepare`).
- `render/renderBudget.ts` remembers the level that failed, not the step.

## What it gave

| | Before | After |
| --- | --- | --- |
| Programs made in play, 45 s standing by day | 48 | 1 (in 30 s) |
| Flying by day, 45 s | 52 | 4 (in 30 s) |
| Pauses over half a second, 40 s flight, with a link that blocks for 0.7 s | 28 | 3 |
| A day picture, ms, standing / turning, middle of three | 79.2 / 75.1 | 84.4 / 76.3 |

Software WebGL, so the pauses are of a stand-in for a slow driver, not of a device. Photos by day
and night at Hornstull look the same.

## Trade-offs and things left undone

- A day picture takes 2 to 6% longer here, though two runs of one build differ by as much.
- Without the PS2 look and at high quality the two sets remain, prepared one a second as before.
- A model that first comes into reach in play still brings a program or two of its own.
- Not confirmed on the phone or the laptop.

## Checks

Type-check and lint clean; Vitest 4925 passed, 3 skipped. The `@lean` slice: 12 passed.
