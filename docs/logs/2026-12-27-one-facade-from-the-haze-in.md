# One facade from the haze in

Date: 2026-12-27
Branch: `claude/project-thread-c3s1n1`
Worktree: none (in place)

## Scope

"Improve how facades load in. Check if it is possible to load the fully detailed facades at once or
only with one LOD."

## What was wrong

A building had three looks on its way to the player: the skyline's, the full one from 90 m, and its
ornament from 58 to 44 m. The 90 m was measured from where the layer was last built, so at 25 m/s
there were 29 m or less of full facades ahead in a tenth of the frames, and at worst none: the car
was 19 m (Sergels torg) or 74 m (Gamla stan) past the last of them.

## What was done

- Full facades Medium, the default, reaches `RETRO_SKYLINE_DISTANCE` (380 m): all in sight under
  the PS2 look. Far is the whole skyline without it too. Near is as it was, for slow machines.
- The render budget no longer pulls the full facades in or cuts how many walls they may have.
- With all in sight in full (`coversSkyline`) nothing fades at the edge, the skyline of cells drawn
  in full is not built, and the layer is built again every 64 m rather than at each cell's edge.
  What comes into range between two builds is skyline, 316 m off or more and 99% haze.
- A wall's ornament goes by the width of a pixel on it (0.12 to 0.3 m), not by metres.
- Chimneys and vents stand on every roof in sight. Doorsteps, awnings and canopies dissolve in with
  the street's props (120 m).
- The skyline stays for ground just streamed in, and for a player who has outrun the builder.

## What it costs

In Node round Sergels torg at 25 m/s (`perf:drive`'s loop, with the buildings counted):

| | Before | After |
| --- | --- | --- |
| Full facades ahead, median / slowest tenth / worst | 67 / 29 / -19 m | 339 / 288 / 221 m |
| Builds of the layer in 25 s, median each | 16, 33 ms | 7, 143 ms |
| Buildings' buffers | 8.3 MB | 1.9 MB |
| First world | 8.4 s | 8.8 s |

A frame in software WebGL, both builds at once, fastest fifth, ms:

| | Before | After |
| --- | --- | --- |
| Södermalm by day, street / roofs | 83.9 / 74.7 | 68.1 / 71.0 |
| Södermalm by night | 86.7 / 83.0 | 71.6 / 72.8 |
| Sergels torg without the PS2 look | 184.5 | 176.6 |

Two to nine more triangles in a hundred, and draws within ten. So: no slower; how much faster is not to be
trusted from software.

## Trade-offs and things left undone

- Not measured on a phone, whose chip may like the facades' longer shader less.
- On a long build of a new snapshot at 60 m/s the player can still outrun the facades.

## Verification

```
pnpm lint       # 0 errors, 391 warnings
pnpm typecheck  # clean
pnpm test       # 448 files, 4,995 passed, 3 skipped (main merged in)
@lean           # 12 passed (before the last merge of main)
```

Photographed at Södermalm by day and night and at Sergels torg without the PS2 look: no holes, no
doubled walls. The full Playwright suite was not run.

## Follow-ups

- A phone's speed test in the city, against the one before this.
