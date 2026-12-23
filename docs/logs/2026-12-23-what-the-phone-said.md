# Smaller shadow maps and no waiting for shaders, from the first phone report

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

The first speed test from leonel's phone (Mali-G57 MC2, Chrome 159), a minute's night drive
near Hornstull at the lowest automatic quality: 13.2 fps, 68 ms a frame. Of that the game
took 9.4 ms, handing over the drawing 18 and "other work and waiting" 43. Four frames spent
some 360-400 ms in the drawing.

## Where the 43 ms goes

Traced the same drive here with every draw cut to one triangle, so that only the work round
the drawing is left. The page did next to nothing outside the animation frame, and Chrome's
GPU process took half of what the page did. Neither explains 43 ms, so by elimination it is
the graphics chip. That is a deduction: the phone's browser does not tell the chip's time.

The frame itself is 134x291, 39 thousand pixels. But whenever a body moves, which driving is
every frame, the sun's 2048x2048 depth is copied from the cache, loaded, drawn into and
stored, and the four lamps' 512x512 maps are cleared and stored: some hundred times the
frame's own pixels. A tiled GPU pays for a whole attachment whatever is drawn into it, and
automatic quality never made any of it smaller.

So at budget scales of 0.55 and under both kinds of map are half as wide
(`shadowMapScale`): 1024 and 256. The penumbra keeps its width in the world, and the bias
grows with the texel. The city's shadows are also redrawn every 6 m instead of 3.

The size changes after that frame's shadow block has run, so the change asks for a pass
itself: WebGL refuses every draw of a program whose shadow map is missing.

## The 0.4 s stalls

Linking programs, going by what the same drive does here: each parked car model coming into
reach brought a combination of texture maps no program existed for, compiled inside its first
draw. `programGate.ts` leaves such a draw out, compiles the object after the frame, and lets
it in once the link is reported done. Only the world's own scene is
gated, and only in play: with every scene gated, the post pass's composite was held back too
and the whole picture was blank for 0.7 s after the curtain (the `@lean` performance test
caught it).

Where KHR_parallel_shader_compile is missing (this sandbox's Chrome), three's `isReady` says
yes at once and the next question waits for the link. There `createLinkWatch` gives a program
700 ms from when it is first seen, for the primer as well.

## Trade-offs and things left undone

- A vehicle nobody has seen yet, one just spawned included, appears a moment late: about
  0.7 s without the extension, the link's own time with it.
- A program needed because a known material is drawn in a new way (another light count, an
  instanced mesh) still compiles in the draw. One small one was left in the trace.
- 300 pieces and 350 thousand triangles are a lot for 39 thousand pixels: bridge pillars and
  road paint are the largest layers.

## Verification

| the same drive, here | before | after |
| --- | --- | --- |
| Sun's map / each lamp's map | 2048 / 512 | 1024 / 256 |
| Texels in the maps, against the frame's pixels | 134 times | 34 times |
| Longest wait for a program's link | 23 ms | 12 ms (a small one left in a draw) |

```
eslint             # 0 errors
tsc --noEmit       # clean
vitest run         # 375 files, 4,333 passed, 3 skipped
playwright @lean   # 11 passed
```

Eight views in central Stockholm by day differ in at most 0.03% of pixels, and eight near
Hornstull by night in at most 1.2%, a wall still fading in. The full e2e suite was not run.
What it gives on the phone is not known until the next report.

## Follow-ups

- Compare the next report's "other work and waiting" with 43 ms, and count its stalls.
- If the wait is still long, fewer triangles at the lowest quality
  ([todo](../todo/performance.md)).
