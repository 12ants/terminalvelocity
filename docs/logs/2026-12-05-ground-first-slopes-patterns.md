# The ground shows first, the walker keeps to slopes, the patterns are on by default

Date: 2026-12-05
Branch: `feat/ground-first` (open)
Worktree: none (in place)

## Scope

"Improve and enhance the ground generation so it loads in first, so its collision
detection is appropriate, and make it textured by default." Clarified with the user as:

1. **Loads in first**: the ground goes into the scene as soon as it is built, before roads,
   landuse and buildings, and the world fills in on top of it, behind the loading curtain
   *and* behind the title (whose dark backdrop turns sheer), paced at a few frames a second.
2. **Collision**: bodies float over or sink into the visible ground on slopes.
3. **Textured**: the existing surface patterns (patches, stripes, plots) on by default, on
   the default Performance tier too.

## 1. A loading world from its ground on (`RebuildOptions.preview`)

`replace(data, { preview: true })` (every load but a streamed one) hands the surfaces build
a `groundIn` hook, run right after the ground layer goes into `world:ground` and before the
landuse. It warms the ground's shaders and uploads its buffers (else the first preview frame
is every compile and upload at once), anchors the fallback planes, takes the world on screen
out of the scene (kept, not disposed), and adds the staging root to the scene. Everything
built after it lands in a group already in the scene, so the world fills in a layer at a
time. `previewStaging` lets the lighting and the clock reach the staged road and water
materials as they are minted (`lightPreview`, called on every pump). An abandoned build
takes its root out and puts the old world back; the commit re-adds the same root.

Never for a streamed world: one staged under the world being played in would show two
grounds through each other. The skyline cells `coverSkylineFor` adds at the start of a
build are already in the scene, but nothing is drawn until the ground is in.

The runtime draws while `world.previewing()` and the load is curtained, and publishes
`groundShown` on its loading status; `WorldLoading` draws back to its bar at the foot of the
screen, the opening veil lifts, and the title backdrop turns sheer (`.is-sheer`, 45% black)
and stays so once the world is up. Input is held for the whole curtained load: the bridge
decks are not in the physics ground until the commit. A `ground` load mark sits between
`data` and `built`.

**Pacing.** Four frames a second of the whole world added 64% to a load under SwiftShader
(data to built 23.5 s → 38.5 s, Nacka resume). Each preview frame now waits its own draw
time over a 12% share (`PREVIEW_DRAW_SHARE`), at least 250 ms. Measured twice each, resumed
at the home origin under SwiftShader:

| | data → ground | data → built |
|---|---|---|
| without the preview (`9d367e2`) | — | 23.0 s, 23.5 s |
| with it, paced | 4.8 s, 4.9 s | 27.2 s, 28.9 s |
| `main` | — | 21.6 s |

So the ground is up about 18 s before the rest, for about 4-5 s more load under software
rendering; on a GPU a frame is milliseconds and the cost should be near nothing (not
measured on hardware).

The ground was not moved earlier in the build: it lands about a fifth of the way in (after
the road profiles and the tunnel plan), early enough that reordering it ahead of the cuts
was not worth the restructuring.

## 2. Slopes

The mesh and the physics agree: both read `terrainIndex().elevation` (`buildGroundIndex`
on the same snapshot and settings) and split each cell on the same low-to-high diagonal
(`groundMesh.ts`, `ElevationSampler.heightAt`). Checked by reading, not by a new test.

The float was the walker's ground snap: grounded, its height was eased toward the ground
with a 0.18 s time constant down and 0.027 s up, a slope's change of ground included, and
an exponential ease behind a ramp trails it by rate × time constant: running at 9 m/s down a
20% grade floated ~0.32 m, and up one sank a few centimetres. `groundedFeetY`
(`game/player/groundFollow.ts`) now carries the feet by a change of ground no larger than a
slope makes over the distance walked (grade 1, at most 0.12 m a tick) before easing, so
only the bob and real steps (kerbs, stairs, a roof stepped onto) are eased as before.

A sphere's ground contact measured its depth to its lowest point, straight down, so a
resting sphere sat r(1 − cos θ) into a slope (1 cm on a 20% bank for r = 0.5). It is now
measured to radius / normal.y over the ground below its centre.

## 3. Surface patterns on by default

The pattern shader only rewrites `diffuseColor` in `color_fragment` and uses `modelMatrix`,
both present in Lambert's shader, so `withSurfacePattern` and `withGroundSurface` now take a
Lambert material too and the ground and landuse use `groundSurfaceMaterial` under them.
`surfacePatterns` follows a new `groundPatterns` render option (default on, "Ground
patterns" in Settings) instead of the lighting. No shader errors in the browser on
Performance.

## Trade-offs and things left undone

- **Draw calls on Performance**: with the patterns the landuse is a mesh a polygon again
  (about 480 draws in view at Nacka, per `docs/todo/performance.md`) rather than one per tile
  and variant. "Ground patterns" off is the cheap path. Not measured on hardware.
- **What the title shows**: the title's camera faces the start, pitched down at the meadow
  there, so what shows behind the menu is mostly the patterned ground and the road beyond;
  framing a view for the title is its own piece of work.
- **The walker's model on a slope** still stands upright on one point: a foot in the hill and
  one over it. That is the model, not the collision (no foot IK).
- The preview's cost is measured under SwiftShader only.

## Verification

```
pnpm typecheck                        # clean (needs NODE_OPTIONS=--max-old-space-size=6144 here)
eslint on the changed files           # clean
vitest tests/world/render tests/world/terrain tests/App.test.tsx   # 40 files, 522 passed, 1 skipped
vitest tests/physics                  # 12 files, 153 passed
vitest tests/game/player/groundFollow.test.ts                       # 4 passed
vitest tests/world/threeWorld.test.ts -t preview                    # 3 passed
vitest WorldLoading + App             # 2 files, 139 passed, 1 skipped
browser probe (SwiftShader, title and resumed loads)                # no console or shader errors
```

`pnpm check` and `pnpm test:lean`: see the end of the session.

## Follow-ups

- A hardware capture of the preview's cost and of the pattern draw calls on Performance.
- A camera framed for the title screen, now that the world shows behind it.
