# Sliders that rebuild nothing

Date: 2026-12-27
Branch: `claude/project-thread-0tvsnc` (merged to `main`)
Worktree: none (in place)

## Scope

leonel, 2026-12-27: "add more sliders to customize the grass. add sliders to more options that
doesn't have to reload anything like haze and draw distance", "more grass options like wind density
height etc", and "let the sliders go very high and low".

## What changed

- **Grass**, a section of its own in Settings > Graphics: size, height, density, blade width, wind
  and contrast, with a reset. Density plants up to five times as many tufts
  (`GrassPatches.setGrowth`), the rest are uniforms (`uGrassLook`).
- **Draw distance** (50 to 1,300 m) and **Detail distance** (30 to 500 %) are sliders in place of
  Near, Medium and Far. Under the PS2 look those three did nothing: it caps both under Near.
  `sightMeters` and `detailScale` go over what the tier and the look say; a tier puts both back.
- **Haze** (0 to 500 %, `haze`) is new, on top of what hides the city's edge at its distance.
- **Resolution** is a slider, 10 to 300 %, and scales the PS2 look's lines, which a fixed one left at
  448.
- In Look: **Brightness**, **Contrast** and **Color** are new, on top of the grade. Bloom, grain and
  aberration are sliders to 500 % in place of on and off; 0 is the effect switched off.
- What a change of these alone does is `applyLiveOptions` and `ThreeWorld.setLiveOptions`, by the
  one list in `onlyLiveOptionsChanged`. Everything else still rebuilds the world. A resolution
  change did until now.
- A longer sight queues skyline cells, and a longer detail distance a street layer, in the
  background as driving does. Roads and trees past what the last build laid (about 1,200 and
  840 m) come with the next one, on the way.
- `SliderRow`: what is normal is always the slider's middle, and the steps grow above it. On a straight
  slider from 10 % to 1,000 %, normal was within a few pixels of the left end.

## Verification

Every slider was set to its top end in the browser, and size, density, draw distance, haze, detail
distance, resolution, brightness and color to the bottom one as well, in a park (18.1303, 59.3266), an open field
(18.1145, 59.3259) and a street (18.0757, 59.3150): ground, landuse and road meshes stayed the same
objects throughout, and the panel was looked at on a Pixel 7 screen.

`pnpm check` with main (PR 255) merged in: ESLint 0 errors, types clean, Vitest 5,141 passed and 3
skipped. Playwright `@lean`: 12 passed, before that merge. The full Playwright suite was not run.

## Not done

- Not timed, on a phone or here. The far ends of draw distance, detail distance, density and
  resolution draw many times as much.
- Seen on the way, before any slider was touched: an index buffer's update range is longer than the
  buffer (2,064 of 2,031) in the street at 18.0757, 59.3150, and WebGL refuses the upload
  (`INVALID_VALUE: bufferSubData`).
