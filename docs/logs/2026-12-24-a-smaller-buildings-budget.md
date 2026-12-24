# A smaller buildings budget

Date: 2026-12-24
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Make buildings budget smaller and optimize the render order." Read as: fewer buildings, near
and far, and the order the frame is drawn in.

## Buildings

- `RETRO_SKYLINE_DISTANCE` 600 to 450 m. The fog comes in with it, and culls the ground, roads
  and far trees behind it.
- `facadeInstances` (walls drawn in full) 600 / 2,200 / 4,000 to 400 / 1,400 / 2,600; at the
  lowest automatic quality 770 becomes 490. What is over the cap is drawn as the skyline is.
- `FACADE_DISTANCE_SHARE` stays. At 0.18 for 0.24 the crossfade's speckle moved onto walls in
  plain view, for a gain too small to measure.

425 m was faster still by day, but the view from a roof or the air was mostly haze.

## The render order, left as it is

- A frame at Södermalm is 122 draws with 37 changes of shader program, for some 35 programs.
  The order (`drawOrder.ts`) is at its floor.
- Front to back, or buildings before ground, changed nothing beyond noise. It cannot: every
  shader writes its own depth for the logarithmic buffer, so a chip shades a hidden pixel in
  full whatever was drawn before it.
- With the logarithmic buffer off in a throwaway build, a frame was up to 15% faster by day
  and about the same at night. That is the only gain left in the order. It needs a reversed
  float depth buffer (`EXT_clip_control`) and every pull in `depthBias.ts` redone as polygon
  offsets, and it is those pulls that stopped the ground's flicker.
- A lamp's arm, head and column share a material but not a transform, so they stay apart.

## Trade-offs and things left undone

- The haze is closer from roofs, bridges and the air.

## Verification

Software rendering at 35% quality, the builds taking turns, fastest quarter of whole frames:

| Place | Before | After | Buildings | Triangles |
| --- | --- | --- | --- | --- |
| Hornstull, 22:30 | 50.6 ms | 43.8 ms | 702 to 418 | 184k to 143k |
| Södermalm, 14:00 | 37.5 ms | 35.0 ms | 847 to 515 | 152k to 140k |
| City, 14:00 | 42.3 ms | 41.3 ms | 678 to 461 | 228k to 218k |

No phone reading yet. Photographs at Hornstull and Djurgården compared.

```
pnpm lint       # 0 errors, 361 warnings
pnpm typecheck  # clean
pnpm test       # 404 files, 4,623 passed, 3 skipped (main merged in)
@lean           # 11 passed (before main was merged in)
```

The full Playwright suite was not run.

## Follow-ups

- If a phone's report says the graphics chip shades too much by day: the reversed depth buffer.
