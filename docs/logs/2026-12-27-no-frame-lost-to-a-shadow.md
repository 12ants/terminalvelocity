# No frame lost to a shadow

Date: 2026-12-27
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

The console warning at line 2433 of the build, whose cause the log of the same day (a steadier
picture) had wrong.

## What it was

`WebGL: INVALID_ENUM: invalidateFramebuffer: invalid attachment`, from the post pass, which tells
the chip after the scene is drawn that its depth is not needed. It came at night with any
antialiasing, when the screen was bound there and not the pass's target.

`installStaticShadowCache` puts the still city's depth back into the shadow map with three's
`copyTextureToTexture`, which leaves the screen bound without the render target three believes in
being bound again. By day a pass over the moving bodies follows, which binds it. On still nights
nothing does, so the whole scene was drawn to the screen, and then covered by the post pass with
the scene of the frame before. A frame was lost each time the shadows were redrawn.

## What was done

`render/layeredShadowPasses.ts` binds the frame's own target again when it is done.

## Checks

Type-check and lint clean; Vitest 4981 passed, 3 skipped; the `@lean` slice: 12 passed. In the built game
at night: one warning before, none after, with the pass's target bound at every frame counted.
