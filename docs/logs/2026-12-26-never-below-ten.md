# Above ten frames a second

Date: 2026-12-26
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

"Make sure fps never dips below 10." The first automatic report from outside the sandbox (Intel
UHD Graphics 600, 4 cores, PS2 look, automatic quality off) had both kinds of dip: 6.3 frames a
second in the city at night, where a picture took 128 ms against 45 by day, and by day five
pauses of 1.2 to 1.5 s, all but the whole of each in handing over the drawing.

## The pauses

A stand-in for a slow driver was made: links take 300 ms, one after another, and a program used
before its link is done counts as a frame that waits. A 30 s flight compiled 92 programs in
play, and 13 frames waited by day, 12 by night. The causes, with a fix each:

- **The other half of the day was compiled for materials that take no light**
  (`render/nightLights.ts`). three draws an unlit material with the program it was last
  compiled for, so the frame waited for one that was still linking. They are passed over now.
  The rest are prepared one a second, not five, and not while the picture waits for a surface.
- **The shadow maps' programs cannot be held back** and were compiled in the frame that needed
  them, behind every link queued before. A caster of each kind is compiled at start-up
  (`render/shadowPrograms.ts`).
- **The program gate gave up after 4 s**, less than a slow driver needs for its queue; now 15.
- **The player turning from fading to solid** is another program; both are compiled as the
  body loads, and the fade is drawn in one pass.

## Nights

Under the PS2 look a night is now lit as at the lowest automatic quality (`bakedNight`): the
lamps by their baked pools, and four lights in place of the fifteen that every lit pixel went
through. Bodies keep their moon shadow (`stillNight` is what takes it, at low quality alone).

## The floor

With automatic quality off nothing was ever lowered. Now `render/renderBudget.ts` watches for 14
frames a second instead of 45 and goes down within a second, two steps at once under 10.5, to 35%
in under three. It goes back up above 18.5, as the frame pacer holds a slow game at 20.

## What it gave

| | Before | After |
| --- | --- | --- |
| Programs compiled in play, 30 s, day / night | 92 / 98 | 30 / 34 |
| Frames that waited for one, day / night | 13 / 12 | 0 / 2 |
| Night frame at Hornstull, standing, ms | 108.1 | 74.7 |
| Night frame at Hornstull, turning, ms | 89.5 | 62.8 |

| | Full | At the floor |
| --- | --- | --- |
| Hornstull by day, ms | 57.3 | 36.2 |
| Hornstull by night, ms | 71.6 | 37.9 |

Software WebGL, not a graphics chip. Night photos of both builds at Hornstull look the same.

## Trade-offs and things left undone

- No game can promise a rate on every device: one that takes over 100 ms at 35% stays below ten.
- A single long frame from outside the game (the browser, another app) is not caught.
- A lamp or a lit sign no longer lights a passing body from its own side under the PS2 look,
  and the shadow a lamp throws is always the soft decal.
- A new surface can stay out of the picture for longer on a slow driver, instead of a freeze.

## Checks

Type-check and lint clean; Vitest 4905 passed, 3 skipped. The `@lean` slice: 12 passed.

## Follow-ups

- Read the next automatic report from the same laptop and from the phone.
