# The sun's shadow map keeps the still city's depth between passes

Date: 2026-12-13
Branch: `claude/static-shadow-cache-1797195984` (open; builds on `claude/deep-perf-1797193175`)
Worktree: `/home/user/tv-shadowcache`

## Scope

"Implement the static-caster shadow cache": the follow-up from
[the deep performance pass](2026-12-13-deep-performance-pass.md). The sun's shadow map was
redrawn whole (city included) every frame any body moved.

## How it works

`installStaticShadowCache` (`render/layeredShadowPasses.ts`, over the layered passes)
splits the sun's pass in two. The still city is the scene's direct children marked with
`markStaticShadowCaster`: the world's root and its staging target, the skyline group and
the lamp and tree cells (`threeWorld.ts`). Everything else (the player, vehicles, trains,
combat, remote players, places) counts as moving.

- **A full pass** (the city or the light changed) draws only the static roots, cleared as
  three always clears, copies that depth into a second depth target
  (`copyTextureToTexture`, a depth blit), then draws the moving roots over it without
  clearing.
- **A cached pass** (only bodies moved) copies the city's depth back into the map and draws
  only the moving roots, without clearing.

The runtime's shadow block (`terminalVelocityRuntime.tsx`) decides which. A city change is
any of what already redrew the map (`shadowNeedsUpdateRef` for the clock, the options and
the lamps; a world or cell revision; the frustum re-centred past 0.75 m), plus a new one: a
prop drawn at a new pose (`propPoseRevision` in `propRegistry.ts`, since a knocked-over
lamp is part of the city). Only then does it move the sun and invalidate the cache. A pass
that only moves bodies leaves the frustum where the city's depth was drawn, so the two
always line up.

Things the cache cannot see, a change inside a static root that nothing reports (a cell
faded in mid-pump, a building swapped into the near tier), are bounded two ways: a set of
static roots that differs from the one drawn is a full pass, and the cached depth is reused
for at most `STATIC_SHADOW_MAX_REUSE` (30) passes, about half a second at 60 fps. Anything
not marked static is simply redrawn every pass, as everything was before.

One thing the first version got wrong, which a test now pins: three calls the shadow pass
every frame, drawing nothing unless asked, and the early return for those frames threw the
cache away. The browser showed it at once (every pass full, standing still).

## Measured

In Chromium (SwiftShader, dev build), Gamla Stan at midday and Nacka at night, standing
still with the clock stopped, 15 passes forced each way:

| | full pass | cached pass |
| --- | ---: | ---: |
| main-thread time of the shadow pass (median of 15) | 1.8-2.3 ms | 0.7-0.9 ms |

A cached pass also skips the city's vertices in the depth pass (about 540 k at Nacka); it
adds a 2048x2048 depth blit, and a full pass adds one more.

The image is the same: at midday in Gamla Stan a full and a cached frame differ in 0.18% of
pixels by more than 24/255. That is the grain's level (a full frame against another full
frame differs about as much at night), and the building and player shadows are in both.

**How often a pass can be cached.** SwiftShader runs at about one frame a second, so in
the browser every frame has walked past the 0.75 m re-centre: 18 full passes and 0 cached
in a 20 s walk. Not a number to quote. At 60 fps the full passes a second are about the
re-centres (speed / 0.75 m) plus the clock's 5 steps, at most:

| moving at | full a second | cached share of passes |
| --- | ---: | ---: |
| walking, 5 m/s | ≤ 11.7 | ≥ 80% |
| running, 9 m/s | ≤ 17 | ≥ 72% |
| a car, 15 m/s | ≤ 25 | ≥ 58% |
| a car, 30 m/s | ≤ 45 | ≥ 25% |

Standing still with an animation playing, every pass after the first is cached until the
clock's next step.

## Trade-offs and things left undone

- **The re-centre still throws the cache away**, and at speed it is most passes. Keeping
  the city's depth across a re-centre would mean shifting it by whole texels and drawing
  the strip that comes into view. The frustum also moves along the light, which changes
  every depth value, so a plain blit cannot do it. Not attempted.
- **Static is opt-in.** The places layer, the camp, the bonfire and the CRT television are
  redrawn every pass as "moving". They are small; marking them would also need them to
  report their own changes.
- **VSM and point lights are not cached** (VSM blurs the map after drawing; a point light's
  map is a cube). The game uses neither for the sun.
- Only measured under SwiftShader; the GPU side (vertices saved against a blit added) needs
  a hardware capture.

## Verification

```
pnpm vitest run tests/world/render/layeredShadowPasses.test.ts   # 10 tests
pnpm check       # lint and typecheck clean; 340 files, 3981 tests passed, 3 skipped
pnpm test:lean   # check as above, then 11 @lean specs passed (8.6m)
```

Browser checks with a throwaway Playwright script (not committed): forced full and cached
passes timed by wrapping `shadowMap.render`, screenshots compared with PIL.

## Follow-ups

- A hardware capture, as for the lamp passes.
- Keeping the cache across a re-centre (above), if a capture shows the sun's pass still
  matters at driving speed.
