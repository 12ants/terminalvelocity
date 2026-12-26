# The noise is baked, and what moving to TSL would take

Date: 2026-12-26
Branch: `claude/project-thread-4hq4ji`
Worktree: none (in place)

## Scope

leonel: "use tsl and pre bake as much as possible". Baking and TSL can go separately: this bakes
the noise, and only looks at TSL.

## The noise

- Roads, puddles, paving and roofs each had a smooth noise of their own, reckoned per pixel: four
  hashes and three blends, up to ten times over for one pixel of a street.
- `render/noiseLattice.ts` bakes the random numbers (512 x 512, one byte each, one texture for all).
  The easing is done in the coordinate and the texture filter does the blend, so it is the same
  noise by one fetch. Only where each patch, crack and puddle lies has moved.
- Paving hashed with `sin()` of world coordinates, which runs out of digits on some phones. It reads
  the lattice now, as footways do, so the two give a slab the same shade.
- A deck's concrete noise was reckoned for every pixel of every road; now only on the concrete.
- No shader variant is added. `gridHash.ts` is gone, its two checks are in the lattice's test.

## TSL

Checked in three 0.185.1's source and docs:

- `WebGPURenderer` takes neither `ShaderMaterial`, `onBeforeCompile` nor `EffectComposer`. Here that is
  17 `ShaderMaterial`s, 21 hooks, and the shadow cache, program gate and draw order, which reach into
  `WebGLRenderer`. It cannot be done a material at a time in the live game.
- `WebGLNodesHandler` runs TSL inside `WebGLRenderer`, one material at a time. Its own list of limits:
  no `compile()`, instanced geometry cannot be shared, a change of fog needs a dispose. In a test scene
  with the game's `FogExp2` it threw on the first frame; it declares no `fogDensity`. Not usable here.
- The same scene (250 boxes, 40 materials, one shadow, four spotlights; draws stubbed out, so script
  alone): `WebGLRenderer` 0.7 ms a frame, `WebGPURenderer` over WebGL 2 0.7 to 0.8 ms. First frame 58 to
  87 ms against 131 to 142. The WebGPU build is 185 kB gzipped, the WebGL one 87 kB.

So TSL by itself makes no frame faster here. What it could give is WebGPU, on a phone that has it.

## Trade-offs and things left undone

- **No faster in software rendering**, where a fetch costs what the sums did: Hornstull by day 191.6 ms
  before and 194.4 after, by night 319.9 and 325.8, within the spread by night. A graphics chip fetches
  in hardware of its own and should gain. Not measured on one: compare the next automatic speed test.
- `ITEM_VERTEX`'s noise (`wear.ts`) is per vertex and stays. So do the stars.
- The asphalt's own layers are being baked into one tile in another branch.

Milliseconds each layer takes of that frame (day 191, night 323), drawn without it:

| Layer | Day | Night |
| --- | ---: | ---: |
| Buildings' walls | 57 | 124 |
| Roads | 34 | 63 |
| Effects over the picture | 25 | 27 |
| Ground | 22 | 40 |
| Paving | 4 | 9 |

## Verification

```
npx eslint .                      # 0 errors, 388 warnings
npx tsc --noEmit                  # clean
npx vitest run                    # 440 files, 4911 passed, 3 skipped
npx playwright test --grep @lean  # 12 passed, in two shards
```

Photographed before and after at Hornstull by day, at night and in rain, and over Gamla stan's roofs.

## Follow-ups

In `docs/todo/performance.md`: the walls' window pattern is the next thing to bake.
