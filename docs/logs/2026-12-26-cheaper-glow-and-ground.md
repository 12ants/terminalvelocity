# A cheaper glow, no shine on rough ground, and less loaded ahead

Date: 2026-12-26
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

"Further optimize performance." Automatic quality is off by default, so the full picture is what
has to be fast. It was measured with real draws under software WebGL at the size of the phone's
PS2 look (231 x 448), a layer at a time, and the script with a profile of a walk.

## What a frame cost

- Bloom was 3.6 of the 5.6 ms of the picture's last pass: nine passes, the first at half size.
- Ground and roads were about 29 of 60 ms, and much of that was the shine of asphalt, paving,
  plaster and grass, which is all but invisible on them.
- While the player walked and turned, the map data for the next stretch was loaded again for
  each new direction, eight times in 18 s, though the stretch was minutes away on foot.
  Receiving it was up to a fifth of the script's time.

## What was done

- **Bloom starts at quarter size**, in seven passes (`render/postEffects.ts`). The neutral
  colour grade is skipped, and depth is dropped once the scene is drawn, so that a phone's
  chip need not write it out to memory.
- **Rough surfaces have no shine under the PS2 look** (`render/matteShading.ts`), at any
  resolution; before, only at the lowest automatic quality. `MATTE_SKY` gives back the light
  that the shine added, or roofs, awnings and paving went darker. The patterns that went with
  matte shading (wear, wet ground, cloud shadows) stay: they have a switch of their own,
  `uPlainShading`, which only the lowest automatic quality sets.
- **The next stretch is loaded 20 s before it is needed** (`shouldPreload` in
  `game/streamRestream.ts`), and not in the middle of a turn. A first load now records where
  the player stood; without that the next stretch looked near from the first step.

## What it gave

Software WebGL, old and new in turn in the same browser session, ms a frame:

| | Standing | Turning |
| --- | --- | --- |
| Hornstull, day | 57.0 to 49.0 | 60.8 to 53.2 |
| Hornstull, night | 93.4 to 86.8 | 94.5 to 88.0 |
| Edge of a wood, day (before the last brightness change) | 55.3 to 46.5 | 47.8 to 42.7 |

Map loads in an 18 s walk with turns: 8 to 1 or 2. Script time a frame did not change
otherwise. Photos by day, at dusk and at night match but for the red shine of a low sun on the
odd dark barrier; mean colours of seven surfaces are within about 10 of 255.

## Left

- Not timed on a phone. The next cut should follow a speed test report (Menu > Speed test).
- A reversed depth buffer would let the chip skip hidden surfaces; it needs
  `EXT_clip_control`, and whether the phone has it is unknown.

## Checks

Type-check and lint clean; Vitest 4869 passed, 3 skipped. The `@lean` slice: 12 passed.
