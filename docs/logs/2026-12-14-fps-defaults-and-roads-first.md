# FXAA on Balanced, a budget that counts seconds, and roads ahead of the landuse

Date: 2026-12-14
Branch: `claude/fps-roads-1797209174` (open)
Worktree: none (in place)

## Scope

"Drastically improve the fps count and prioritize roads", with two choices made up front:

1. Roads load first: built and shown before the parks, water and the rest when a world
   loads.
2. Make roads cheaper to draw.
3. Lower the defaults where that buys the most frame rate, keeping the game's look.

## How it was measured

Under SwiftShader at 480x360, Nacka, midday, on foot, standing still, with a scratch
Playwright harness (not committed) reading frames per 10 s window and the GPU process's
CPU time per frame. Two traps, both of which spoiled a first round of numbers:

- **The frame rate climbs on its own for about a minute after the curtain**, whatever is
  drawn: the dynamic resolution steps the buffer down (480x360 → 251x188) and the fps
  roughly doubles. Comparisons have to run at a fixed resolution (`resolution: 1`), or
  after the budget has settled.
- **The revision 7 migration below rewrites a stored Balanced MSAA 4x to FXAA**, so a
  harness storing options must stamp them revision 7.

## 1. FXAA, not MSAA 4x, on Balanced (the default)

Steady state, fixed full resolution, two windows each:

| Antialiasing | fps | GPU process per frame |
|---|---|---|
| MSAA 4x (Balanced's until now) | 1.1-1.4 | 2.9-3.5 s |
| MSAA 2x | 1.4-1.5 | 2.5-2.9 s |
| FXAA | 2.9-3.4 | 1.1-1.3 s |
| Off | 3.0-3.3 | 1.2-1.3 s |

FXAA costs about what no antialiasing does and gives ~2.4x the frame rate. At the PS2 look's
448 lines, with its hard pixels and dither, the difference in edges is small. High keeps
MSAA 4x; Performance was already FXAA.

`RENDER_OPTIONS_REVISION` 6 → 7: a stored Balanced that matches its tier but for MSAA 4x
moves onto FXAA. A Balanced changed in anything else, or stamped 7, is the player's own.

The other defaults were tried after FXAA (shadows off, simple lighting, no cinematic
materials). All landed within the noise of the FXAA run (2.7-3.4 fps), so they stay: they
are most of what the game looks like. With the PS2 look on (the default), the shadow map
and the distances are already cut to Performance's (`resolveEffectiveRenderQuality`).

## 2. The render budget counts seconds as well as frames

`renderBudget.ts` stepped the scale after 45 slow frames: 0.75 s at 60 fps, but 15 s at
3 fps. A software-rendered Nacka needed four steps, so it ran for about a minute at a third
of the frame rate it settled at. Now a run of individually slow frames totalling 1.5 s
steps it too (6 s of fast ones to step back up), over 4 frames at least. After a step the
rolling window is cleared, so the frames from before a step are not read as the new
scale's.

The runtime fed the budget the simulation's `dt`, which is capped at 50 ms, so a 330 ms
frame read as 50 ms and the timed streak never filled. It now gets the real frame length,
capped at 1 s, so the gap after a hidden tab is still only one slow frame.

On the default options at Nacka: the buffer reaches its level ~15 s after the world shows,
and 6.4 fps holds from ~25 s. Before, it was ~50 s for the first step and ~65 s to reach
6.4 fps.

## 3. Roads ahead of the landuse and water

`buildSurfacesInto` built the ground, the landuse, the water, then the roads, tunnels and
rails. The landuse and water blocks share no state with the roads' (only `parks` and
`waterGroup` are declared at the function's level in them, and the roads read neither), so
they now come after the rails.

A previewed build (first load, teleport) puts what it holds into the scene as it goes:
`SurfaceBuild.surfacesIn` runs once after the roads, tunnels and rails ("roads in after N
slices"), and again after the landuse and water ("surfaces in"). So the roads show over the
bare ground before the parks and water fill in. A streamed build still swaps in whole: its
new roads would otherwise sit on the old world's, coplanar.

## 4. Roads cheaper: measured, and not worth it here

With every road surface, paint strip and pavement hidden on screen at fixed resolution,
the steady state went from 3.0 to 3.1 fps; road paint alone, surfaces alone and the
asphalt detail noise all moved within noise. Under SwiftShader the roads are about 5% of
the frame. A trimmed asphalt shader (the fine aggregate faded by pixel footprint) was tried
and reverted, since it bought nothing measurable. The 300k road vertices may matter more on
a GPU, where vertex cost is not hidden under fill, so this is left for a hardware capture.

## Trade-offs and things left undone

- Balanced's edges are FXAA's, softer on thin lines (lane paint, railings) than MSAA's.
  Anyone who wants MSAA back picks it in Graphics, or High.
- The budget steps faster on a slow machine, so the building distance and facade cap are
  pulled in sooner after a load there too (they follow the same scale).
- `e2e/teleport-ground-first.spec.ts` fails on `main` already, at its feet-height line
  (the player stands at the same height before and after the new ground goes in). With
  that line dropped, it passes with the new order, ground → roads → surfaces → world.

## Verification

```
pnpm check      # lint, typecheck clean; 340 files, 3985 tests passed, 3 skipped
pnpm test:lean  # 11 passed (6.4 min)
playwright test e2e/teleport-ground-first.spec.ts  # fails at the feet-height line, as on main;
                 # with that line dropped, passes (ground, roads, surfaces, world)
```

## Follow-ups

- A hardware capture of the road layers' cost (vertex-bound there, unlike SwiftShader).
- The teleport spec's feet-height check, failing on `main`.
