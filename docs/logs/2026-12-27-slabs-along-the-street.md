# Sidewalk slabs lie along the street, and what is far off costs less

Date: 2026-12-27
Branch: `claude/project-thread-0ouxp5` (open)
Worktree: none (in place)

## Scope

"improve and optimize how sidewalks and streets render". Read as both: how they look, and
what they cost to draw.

## The slabs follow the kerb

The slabs were laid on the world's own axes, so their joints ran slantwise over every street
that is not due north or east. `outlineGuide` (`roads/polygonOps.ts`) answers which way the
nearest edge of the paving runs, and each triangle is laid that way.

- The direction goes in 5° steps (`TURN_STEPS`), not freely. A direction that changed per
  vertex would shear the slabs in between; stepped, a whole stretch shares one laying and a
  bend is cut into a few, as a paver does it. The vertices are doubled only where it changes.
- An edge under 5 m gives way to a long one up to 7 m further off, or every rounded corner
  would turn the slabs of the straight beside it.
- The turn travels in `aPave.x`, which slabs did not use. No new attribute: `aPaveTactile`,
  always zero, is gone, and the buffers are smaller than before.
- The difference in tone between slabs fades far off, where it was only noise.

## No kerb rings on a paved median, no pale stripes

- A traffic island was built on a median already paved, and showed as a small ring of kerb.
  `islandSidewalkPieceJob` leaves out the halves that stand on paving.
- Where a street starts to dip under a bridge, the top of the cutting's wall lies level with
  the sidewalk and was a pale concrete stripe through it. It fills a real gap, so it stays,
  in the paving's shade up to 0.3 m of rise and the concrete's own from 0.8 m (`addCoping`).

## Less drawn far off

`viewRuns.ts` already drops what is thinner than a quarter of a pixel, by one size a mesh.

- `ViewDetail.trim` gives thin triangles of one kind a size of their own: the kerb stone's
  bevels go at about 24 m (at 448 lines), its face at about 175 m as before.
- Bridge sidewalks kept every upright face at any distance. They follow the ground's now.
- Tunnel and cutting walls, floors and parapets are simplified far off like the streets.
  The simplifier keeps their colors, or a wall's shading would smear.

Triangles in a picture, mean of eight directions, Balanced:

| Place | Before | After | Sidewalks before | after |
| --- | --- | --- | --- | --- |
| Hornstull | 95,186 | 88,864 | 19,483 | 14,804 |
| Sergels torg | 150,470-151,044 | 121,646 | 21,956 | 15,791 |

At Sergels torg parapets went from 18,402 to 8,952 and cutting walls from 7,942 to 2,415.
Draw calls are unchanged (129 and 169). Sidewalk buffers: 4.75 to 4.33 MB at Sergels torg,
4.04 to 3.70 at Hornstull. `perf:build` took 6.6 and 6.9 s before, 6.5 and 5.7 s after.

## Trade-offs and things left undone

- A seam shows where the slabs change direction.
- Kerb stones lose their bevel past about 24 m.
- Frame rate is not measured on a phone, and High is not counted again.
- The far bridge decks are the largest street part left at Sergels torg (19,600 triangles,
  most past 200 m). Simplified as the streets are, they only fell from 115,500 to 81,200
  built triangles, and a looser height only to 76,100. They need another way.
- P1.4 in the second performance guide was already done on 2026-12-26; its table says so now.

## Verification

```
tsc --noEmit                     # clean
eslint .                         # 0 errors, 457 warnings
vitest run                       # 468 files, 5208 passed, 3 skipped (main merged in)
playwright --grep @lean, 2 shards # 13 passed
```

Photographed before and after by day and night on Södermalm (18.0757, 59.3150), Hornstull
(18.0343, 59.3153) and Sergels torg (18.0645, 59.3357).

## Follow-ups

- Far bridge decks (`docs/todo/performance.md`).
