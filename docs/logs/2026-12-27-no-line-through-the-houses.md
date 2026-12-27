# No line through the houses at the horizon

Date: 2026-12-27
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

"Sometimes the horizon flickers and is visible through buildings." The first fix
([log](2026-12-27-far-houses-fade-into-the-sky.md)) was of something else: two phone screenshots showed a
broken pale line a pixel high, at eye level, across walls near and far.

## What it was

What lies on the ground is pulled toward the camera so it doesn't flicker with the ground under it
(`render/depthBias.ts`). At the horizon three things made that pull bring far, hazy ground in front of walls:

- Roads had a `polygonOffset` too. Dead under the logarithmic depth, it came alive with the reversed one
  ([log](2026-12-27-a-reversed-depth.md)). Its slope term has no cap, and the driver tried adds it to
  `gl_FragCoord.z` before the shader reads it, so it came on top of the pull: road 55 m off over a wall at 24 m.
- The pull was so many pixels of slope in metres, up to 60% of the distance, and the next pixel at the horizon is
  hundreds of metres nearer.
- Along an edge the rasteriser can ask for a point past the horizon, where `gl_FragCoord.w` is zero or less. The
  distance made from that was behind the camera.

## What was done

- No `polygonOffset` on roads, lamp shadows or water.
- The pull is taken in one over the distance, which moves evenly across the screen, so it is a shift by so many
  pixels at any distance, and by no more than 17% of it. The point past the horizon counts as far.
- Both depths, reversed and logarithmic, share the arithmetic.

## Measured

At a phone's 180 by 324 pixels, 36 views from 1.7 to 4 m; pixels at eye level where ground more than a tenth further
off is drawn over a wall, of some 6,400:

| | before | offset gone alone | both |
| --- | --- | --- | --- |
| city, 18.0649, 59.3326 | 733 | 662 | 0 |
| Djurgården, 18.0757, 59.3150 | 64 | 10 | 0 |

Ground flicker (pixels changed by a move of millimetres, `640x360`): city on foot 3543 to 3174, from 6 m 4300 to 3378,
from 40 m 4473 to 4562; the Nacka hills on foot 230 to 9.

## Trade-offs and things left undone

- What stands on the ground still loses up to about a pixel of its foot, as before.
- With MSAA (the High preset) samples between pixel centres still have a few; not told apart from real rises.
- Seen in software WebGL, not on the phone.

## Checks

Type-check and lint clean; Vitest 5027 passed, 3 skipped; the `@lean` slice 12 passed. The logarithmic depth still compiles and
draws the same street without the line.
