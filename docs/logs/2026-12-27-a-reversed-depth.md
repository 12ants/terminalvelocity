# A reversed depth

Date: 2026-12-27
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

The fifth of the optimizations offered with their trade-offs: another way of sorting near and far,
which was to be checked for ground flicker.

## What was done

- `createWorldRenderer` (`render/rendererSetup.ts`) makes the game's context and asks it for
  `EXT_clip_control` and a half-float target. With both, three gets `reversedDepthBuffer`; without,
  the logarithmic buffer as before.
- The post pass draws every frame then, whatever is on: only a render target can have the float
  depth that makes a reversed one fine far off.
- `render/depthBias.ts` has both forms of each bias. A plain one moves `gl_Position.z` and leaves
  the chip its early test; the capped and sloped pulls of what lies on the ground still write their
  depth.
- `render/drawOrder.ts`: under a reversed depth three turns each sorted list round, its render order
  included, which put the road paint under the roads and the sky first. The order it is given is
  turned beforehand.
- The sky stands on the far plane, which is 0 there.
- The speed test's Device line ends on the depth in use.

## What it gave

A picture at the same size, ms, standing / turning, in software WebGL:

| | Before | After |
| --- | --- | --- |
| City by day (18.0757, 59.3150) | 68.8 / 68.0 | 56.6 / 58.5 |
| City by night (18.0440, 59.3180) | 68.3 / 64.7 | 65.3 / 58.8 |

Flicker: pixels that change as the camera moves a few millimetres. The ground and landuse alone:
none in the city, 10 of 4 million in the hills at Nacka. Everything drawn: as many as before within
a third, nearly all along edges and shadows' borders. Photos by day and night, over water and in woods look the same.

## Trade-offs and things left undone

- Two ways of drawing depth to keep working, and which one a device has is up to its browser.
- Not seen on a phone or a laptop.

## Checks

Type-check and lint clean; Vitest 4985 passed, 3 skipped; the `@lean` slice: 12 passed.
