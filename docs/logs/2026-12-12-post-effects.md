# Cinematic post effects: colour grades, bloom, film grain, chromatic aberration

Date: 2026-12-12
Branch: `claude/wizardly-cannon-osmrck` (open)
Worktree: none (in place)

## Scope

"Options to make the game look more cinematic with post effects and color adjustments while
still being performant." Settled with the requester before building:

1. Grade presets plus a toggle per effect (not sliders, and not one bundled "look").
2. Effects: bloom, film grain, chromatic aberration. No vignette, no letterbox.
3. Not part of the quality tiers, off by default, and they work with the PS2 look.

## The pass (`src/world/render/postEffects.ts`)

There was no post-processing at all: every material tone maps itself to the canvas, and the
PS2 look's 16-bit quantise lives in three's `CustomToneMapping`. So the pass is built around
that rather than replacing it:

- **All off, nothing runs.** The frame goes to the screen exactly as before. That is the
  default, so no player pays for this unless they turn it on.
- **Any on:** the scene goes into one half-float target, multisampled 4× when the canvas
  asked for antialiasing, because the canvas's own MSAA no longer applies. Three leaves tone
  mapping out of programs drawn into a target, so the target holds linear HDR. One
  full-screen composite then does aberration, bloom, grade and grain in linear light and ends
  with `#include <tonemapping_fragment>` / `<colorspace_fragment>`. Those are the same chunks
  the materials ran, so ACES at `WORLD_EXPOSURE`, and the PS2 look's quantise and Bayer dither
  when it is on, come out unchanged. The targets follow the drawing buffer, so the PS2 look
  still runs at 448 lines and costs a 448-line pass.
- **Grades are uniforms, not LUTs or defines.** Changing one recompiles nothing. A LUT would
  sit after ACES, and so after the PS2 quantise, which would band the darks the dither hides.
- **Bloom** is a 5-level chain from half resolution down: 4-tap downsamples, then 9-tap tent
  upsamples into separate targets, so no blend state is needed. It has a soft-knee threshold
  at linear 1.0, so only lights, emissives and glare bloom, not sunlit walls. It is clamped at
  24 on the way in so a single glint pixel does not flash a halo.
- **Grain** changes 24 times a second and is a pure function of `state.clock.elapsedTime`,
  the clock `setAnimationTime` is on (house rule: nothing animated accumulates).
- **No half-float support:** the pass stays off rather than clamping the scene at white.

## Runtime wiring

- `drawFrame` in `terminalVelocityRuntime.tsx` is both the play draw and the curtain preview
  draw. It goes through the pass when the pass is active.
- **Shader warm-up and staged compiles run inside `withSceneTarget`.** A program drawn into a
  target has a different cache key (no tone mapping, linear output), so warming against the
  screen would compile everything a second time on the first frame.
- **`renderer.info` is reset once per frame** while the pass draws. Each `render()` would
  otherwise zero the counters, leaving the preview pacing and the performance capture
  reading only the composite's single draw.
- **`setRenderOptions` skips `applyRenderOptions`** when only `postEffects` changed.
  Otherwise every option change rebuilds the world, which would be wrong for a colour grade.
- UI: a new `LookOptions` under its own "Look" heading, since `GraphicsOptions` is documented
  as what the tiers set.

## Trade-offs and things left undone

- With the pass on, tone mapping comes after blending, and the few `toneMapped: false`
  materials (lamp caps, vehicle lights) are now tone mapped with the rest: slightly less
  clipped, which is also what gives bloom something above white to find. With the pass off
  nothing changed.
- Scene target memory: a 4× MSAA RGBA16F buffer, about 66 MB at 1080p without the PS2 look,
  and a fraction of that with it. Accepted for an opt-in option.
- No GPU timing yet: only SwiftShader was available, see `docs/todo/rendering.md`.
- The World Editor's preview does not use the pass.

## Verification

```
pnpm check     # lint clean, typecheck clean, 336 files / 3918 tests passed, 3 skipped
pnpm test:lean # check as above, then 11 @lean Playwright specs passed (7.5m)
```

New tests: `tests/world/render/colorGrade.test.ts`, `postEffects.test.ts` (fake renderer:
targets, pass count with and without bloom, compile binding, info counters),
`tests/ui/components/LookOptions.test.tsx`, plus a `renderOptions` case. A manual headless
run at Nacka (21:00 and on, PS2 look off) switched each option through the UI with no shader
or console errors beyond the usual tile 503s and the preview's ReadPixels stall.

## Follow-ups

In `docs/todo/rendering.md`: GPU cost measurement, a held-clock pass over the grade numbers,
and the World Editor preview.
