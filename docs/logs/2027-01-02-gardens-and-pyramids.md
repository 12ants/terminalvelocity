# Gardens and pyramids

Date: 2027-01-02
Branch: `claude/project-thread-lhefpv`
Worktree: none (in place)

## Scope

"Make improvements where possible", then "improve the world generation". Read as: find what is
weakest and fix it, the loose ends of the big cities first. The fronts' colours are another thread's.

## Gardens (`terrain/gardenTrees.ts`)

The scatter plants nothing on `residential`, which covers inner-city blocks as well, so every
suburb stood on bare lawns. Gardens are found by their houses instead: a footprint of 45 to 320 m2
under 10 m has nine spots round it, each rolled from where the house stands (two tiles name one
house apart), and planted where there is room clear of walls, roads, water and other trees.
How many depends on the region (`gardenScale`).

One in three is an old tree, drawn in full. The rest are drawn as a wood's are (`stand`): in full
they put half as many triangles again into a frame in Taby.

## Pyramids and towers

`buildings/pyramids.ts` slopes those the map names and the small ones beside them, as a spire is
drawn. Khufu's and Khafre's have landmark models already; the queens' had windows. Heights are
held to 850 m instead of 350.

## An upload the graphics card refused (`render/viewRuns.ts`)

Chromium's `bufferSubData: srcOffset + length too large` was this: a mesh's last run of triangles
was counted as full, so with all of it in view the range ran past the buffer. The whole upload was
refused and the mesh drawn with the corners of the view before. On a mesh that casts a shadow the
overrun fell on the first triangles of the shadow's copy.

## Draw calls in Istanbul (`places/placeMesh.ts`)

28 diners stood within reach, and each door leaf was five meshes, four of them drawn into the
shadow map as well. A leaf is a frame and a pane now; panes go past 80 m and leaves past 150 m.

## Hong Kong's sunken streets

`pnpm road:survey` measured every place from Nacka, which squeezes east and west in Hong Kong to
about half. It uses the place's own origin now, as the game does. From there 16 streets lie more
than 2 m down, 5.7 m at the most, 473 m in all: short underpasses. Left alone.

## Measured

Draw calls and triangles a frame, 1280x720, Balanced, before and after, one run each:

| View | Calls | Triangles |
| --- | --- | --- |
| Istanbul, street (four ways) | 375-436 to 222-301 | 274-369,000 to 325-384,000 |
| Istanbul, air | 666 to 453 | 515,000 to 535,000 |
| Taby, street (four ways) | 131-160 to 133-161 | 186-222,000 to 203-240,000 |
| Taby, air | 138 to 140 | 191,000 to 210,000 |
| Oak Park, street (four ways) | 121-140 to 132-149 | 259-292,000 to 270-290,000 |
| Oak Park, air | 129 to 141 | 259,000 to 307,000 |

## Trade-offs and things left undone

- Suburbs draw some 5 to 20% more triangles. Not timed on a phone.
- A pyramid is solid to 3 m only, as a house's roof is not solid either.
- The fronts as they were before `2027-01-02-quieter-fronts` were looked at by night (Stockholm) and
  in rain with the PS2 look (Stockholm, Nice): nothing broken seen.
- Whether the 850 m cap is what makes Burj Khalifa tall was not told apart from its landmark model.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 498 files, 5,389 passed, 3 skipped
playwright @lean # 13 passed, 7.3 min

# again with main merged in (PR 306's quieter fronts)
eslint, tsc      # 0 errors
vitest run       # 498 files, 5,388 passed, 3 skipped
app-smoke @lean  # 1 passed; the other twelve were not run again
```
