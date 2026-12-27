# Less at once, and less in memory

Date: 2026-12-27
Branch: `claude/project-thread-5hts0t`
Worktree: none (in place)

## Scope

leonel picked five of the next items after the optimization guide's P0 ones ("6,8,12,13,10"):

- 6: send a new piece of map to the graphics chip over several frames
- 8: spread out the parked cars' arrival after loading
- 10: prepare more of the start area when the game is published
- 12: free the pictures of swapped characters and models (P2.2)
- 13: compress posters and car textures for the graphics chip

## 6. Uploads

The main world has gone up in slices since PR 197 (`uploadStagedJob`), but not what lay out of
the camera's view, and not the street and building layers. Meshes out of view are now sent
too, and both layers go through it. A row of instances is emptied by its `count` and not its
geometry's draw range: the lamps on screen share that geometry and would have gone out.

Measured on the speed test's city drive (built game, draws stubbed, bytes per frame counted at
the WebGL calls): driving straight on, nothing changes that can be felt, the most in one frame
is 3.5 MB before and 4.3 after (the slices are up to 4 MB). Looking back for half a second
every five, the most in one frame went from 7.9 MB to 2.5. In all 11 to 15 % more is sent,
since what the player never looks at goes up as well.

## 8. Cars

The guide says a dozen cars arrive at once. They were already asked for 900 ms apart, but the
first came in the frame the landmarks and the player's own car did, and on a slow line the
next was asked for before the last had arrived. Now the first waits `TRAFFIC_START_DELAY_MS`
after the landmarks are let in, one is under way at a time, and its textures go up in a frame
of their own before the car is measured and added.

## 10. More planned at deploy

Two things, both for the first build (`perf:build --shipped`, Djurgården, a fresh process each
time, medians):

| | Build | Surfaces file, Brotli |
| --- | --- | --- |
| Before | 1.75 s | 55 KB |
| Open water without the clipper | 1.57 s | 55 KB |
| And the clipper's answers shipped | 1.40 s | 203 KB |

- **Open water needs no clipper** (`waterOpening.ts`): a 128 m cell one outline fills by itself
  is full. That helps at every place, not only the start.
- **The clipper's answers** (`roads/clipAnswers.ts`): what a build that already goes by the
  baked tiles still asks the clipper, 3,735 questions, is filed under a hash of all it was
  asked. The clipper is a pure function of whole centimetres, so nothing about the callers
  has to be kept in step: a question that differs is worked out live. `prefetch-world.mjs`
  records them in a second pass. The world built is the same, by its fingerprint.

`perf:build --shipped` failed on unchanged code because it compared worlds whose lamp and tree
cells were not all built. It waits for them now (`propCellsPending`), which was P1.5's half.

## 12. Freed models

`disposeModel` frees geometries, materials, textures, bone textures and closes the
`ImageBitmap`s. Used where a character, a spawned model or a landmark goes away.

## 13. KTX2

`scripts/compress-textures.mjs` makes them; `render/ktx2Textures.ts` reads them, with one
worker that is let go 10 s after the last load. ETC1S, which the chip keeps as ETC2 on a
phone and BC7 on a desktop.

| | Memory before | After |
| --- | --- | --- |
| The eight posters | 9 MB | 1.1 MB phone, 2.25 MB desktop |
| A 2048 px car sheet | 22 MB | 2.8 MB |

Changed: the posters, three gta11 vehicles, the winnebago and four library cars. Left alone:
sheets under 512 px or drawn with hard pixels, so the 90s cars, whose paint is put on in a
canvas.

## Trade-offs and things left undone

- The start area's surfaces file is 148 KB larger. It comes only for a new game at the start.
- The vehicle files grew by 18 to 260 KB each. The posters' download shrank from 594 to 434 KB.
  The transcoder, about 243 KB, comes the first time one of them is needed.
- Finished vertices (draped ground, deck sheets) are still built live. They would save more, for
  a much larger download.
- Nothing here was timed on a phone.
- Chromium warns `bufferSubData: srcOffset + length too large` two or three times after a car is
  spawned. It did so before this change as well; not looked into.

## Verification

```
eslint .                     # 0 errors, 449 warnings
tsc --noEmit                 # clean
vitest run                   # 463 files, 5,141 passed, 3 skipped
playwright --grep @lean      # 12 passed
perf:build --shipped, 3 runs # equal fingerprints, planned live and at deploy
```

In the built game, before and after: a poster board by day and by night, an AE86, a Saab 9009 and
a helicopter spawned. No visible difference. All eight models and the poster sheet were also
compared side by side up close: slightly more grain, nothing blocky.

## Follow-ups

- The cars' and layers' effect on a phone: Menu > Speed test, against the 2026-12-27 report.
