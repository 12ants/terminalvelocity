# The first load's ground goes in first, framed on the real ground, and the load is 2.5x faster

Date: 2026-12-09
Branch: `ccr-0d52d7fe-5fg1ab` (open)
Worktree: none (in place)

## Scope

"Fix the ground rendering so it loads first, fast and correctly." Measured on the curtained
first load (Nacka, Hills Real, SwiftShader, 960x540, `terminalvelocity:load:*` marks,
screenshots with the overlays hidden), three things were wrong:

1. **Not first**: since 2026-12-07 (`logs/2026-12-07-subtle-world-loading.md`) the
   previewed build went into the scene only after every surface (landuse, water, roads,
   tunnels, rails, grass): the ground mesh was done 0.4 s after the data, the ground on
   screen 2.4-2.9 s after it.
2. **Not correct**: what the preview drew was one flat patch of colour. Behind the first
   curtain nobody has been placed (`standAtStart` runs at commit), so the camera followed
   the car the runtime starts with, at the origin and y = 0, 31 m under the real ground.
   The boom was clamped up to the ground and looked straight down into it.
3. **Not fast**: the whole curtained build was 2.6 s of pumps spread over 16.7-19.3 s.

## Ground first (`threeWorld.ts`)

`staging.groundIn` runs again right after the ground mesh, as it did on 2026-12-05. What is
built after it goes into `SurfaceBuild.held`, a group off the scene, and `surfacesIn` puts it
in together once it is warmed and uploaded. A layer added straight to the previewed root
would be drawn by the next preview frame before its programs were compiled, which is what
the 2026-12-07 change was avoiding by holding the ground back with it. An abandoned build
disposes `held` too.

The steps before the ground mesh (road profiles, the tunnel plan) stay before it: the
ground is opened over the tunnel cuttings, and they are 0.3 s.

## Framed on the ground (`terminalVelocityRuntime.tsx`)

While the first curtain is up, the camera's subject is lifted to `groundHeightAt` under it.
Only there: anywhere else a subject under the terrain is in a tunnel, and lifting it would
frame the hill over it. The car itself is not moved; it is replaced at commit, and a car
shown on the title then gone would be worse.

## The preview frames cost what they really cost (`terminalVelocityRuntime.tsx`)

With the preview showing a real view, the load got slower still (22-28 s). Switching the
preview frames off made it 5-6 s with the same 195 pumps, 2.5 s of build. So the build was
not slowed but starved: the page got eight animation frames a second, and the build about
one pump a frame. The throttle (`PREVIEW_DRAW_SHARE`, 12%) measured `render()`, which only
queues the draw (2-5 ms), and `finish()` does not wait in Chrome (also 2-5 ms). A one-pixel
`readPixels` does wait: a steady preview frame is ~120 ms under SwiftShader, and the
first frame to draw a new layer 1-3 s (its buffers, and SwiftShader compiling its draw
routines).

So the frame is waited out with that read, and the gap is set from it, except after the
first frame with a layer it had not drawn before (draw calls changed): that one is a cost
paid once and otherwise by the first frame after the commit. Spaced by it, the next preview
frame came after the build had finished; so one more frame follows at
`PREVIEW_FRAME_INTERVAL_MS`, and the share is held from that frame's cost. At most one such
frame in a row, so a scene whose calls change every frame still gets the share.

On a GPU the read costs a frame's GPU time, and only behind the curtain.

| Nacka, SwiftShader, 3 runs | data | ground | built |
|---|---|---|---|
| before (`c5378fe`) | 1.9-2.7 s | 4.3-5.6 s | 16.7-19.3 s |
| after | 1.8-2.6 s | 2.2-3.1 s | 6.4-7.6 s |

## Trade-offs and things left undone

- With the build this short, the roads-only stage often passes between two preview frames:
  ground, then the whole world. The ground is what has to come first; the rest is detail.
- Water goes in with the landuse, so between the ground and the surfaces the ground carved
  under the water shows as a dip.
- `uploadStagedJob` still waits on frames between batches under the curtain; with the
  waits bounded by `UPLOAD_PATIENCE` pumps it was not what held the load back.
- Measured under SwiftShader only; no hardware capture.

## Verification

```
pnpm check      # lint, typecheck clean; 317 files, 3715 passed, 3 skipped
pnpm test:lean  # 317 files, 3715 passed, 3 skipped; 10 @lean specs passed (6.9m)
```

`tests/world/threeWorld.test.ts`: the preview test is back to "from its ground on", with a
middle stage for the surfaces going in ahead of the street and the buildings.

## Follow-ups

- Hardware capture of the curtained load, to see what the preview read costs there.
