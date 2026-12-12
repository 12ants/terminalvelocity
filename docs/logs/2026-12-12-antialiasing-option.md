# Antialiasing as an option: Off, FXAA, MSAA 2x, MSAA 4x

Date: 2026-12-12
Branch: `claude/wizardly-cannon-osmrck` (open, PR #41, after the post effects)
Worktree: none (in place)

## Scope

"Add anti aliasing to options." Settled with the requester before building: modes Off / FXAA /
MSAA 2x / MSAA 4x; switched live through the post pass; set by the tier like the other
Graphics rows (Performance FXAA, Balanced and High MSAA 4x).

## How

Until now antialiasing was the canvas's own MSAA (`WORLD_RENDERER_PARAMS.antialias`), fixed
when the WebGL context is made. Changing it live would mean a new context, which means
re-uploading the whole world. So:

- **The canvas is made without MSAA where the post pass can run** (`postPassSupported()`,
  asked of a throwaway WebGL2 context before the game's own: WebGL2 plus a half-float colour
  buffer). There, any mode but Off sends frames through the pass. MSAA is the scene
  target's `samples`: changing it disposes the target, and three sets it up again with the
  new count on the next draw. Where the pass cannot run, the canvas keeps its own MSAA,
  exactly as before, and the option has no effect.
- **FXAA is inside the composite**, not a pass of its own. Three applies the tone mapping
  chunk only when drawing to the screen, so a separate FXAA pass after the composite would
  need the composite in a target without tone mapping. Instead the composite samples the
  scene through Lottes' single-pass FXAA: five taps, four more only where local contrast
  passes the edge test. It judges contrast on a tone-mapped luma estimate, because in
  linear HDR a lamp at 20 would flatten every edge near it. It runs ahead of the grade, so
  the PS2 look's dither is not smoothed away.
- **Switching modes rebuilds nothing.** `antialias` joins `postEffects` as a key the
  runtime's `setRenderOptions` hands to the pass alone (`applyPostPass`).
- **Old stored payloads** have no `antialias`, so they get their tier's mode and still match
  their tier. No revision bump is needed.

## Trade-offs

- With MSAA, the default tier (Balanced) now draws through the pass: a half-float MSAA
  target in place of the canvas's 8-bit one, plus a full-screen composite. That is roughly
  twice the colour bandwidth of the old canvas MSAA. Under the PS2 look (default on) it is
  all at 448 lines. Not measured on a GPU (SwiftShader only here).
- Performance's default changes from canvas MSAA 4x to FXAA: cheaper, slightly softer.
- With MSAA or FXAA on, the `toneMapped: false` lamps and vehicle lights are tone mapped in
  the composite with everything else, as `docs/logs/2026-12-12-post-effects.md` describes.
- The World Editor keeps its canvas MSAA.

## Verification

`pnpm check`: lint and typecheck clean, 337 files / 3923 tests passed, 3 skipped. `pnpm test:lean`: 11 @lean specs passed (7.8m). New tests: antialias cases in
`postEffects.test.ts` (activation, samples and re-setup, FXAA uniforms), `renderOptions.test.ts`
(tier values, stored and missing payloads), and `tests/ui/components/GraphicsOptions.test.tsx`.
A headless run (PS2 look off, Nacka) confirmed the canvas is made with `antialias: false` and switched all four modes through the UI with no console errors; Off shows stair-stepped lamp poles that FXAA and MSAA smooth.
