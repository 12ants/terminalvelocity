# Less ground to draw

Date: 2026-12-24
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Do more optimizations and world refinements." This is the optimizations half. leonel's last
phone report (14 fps at 35% quality) spent 18 ms handing over 242 draws and waited 36 ms for
the graphics chip, so both the draws and what is shaded count.

## The sea only where there is water

`world:water-fallback` was one 18,432-triangle sheet under everything drawn. The logarithmic
depth buffer makes every material write `gl_FragDepth`, which turns off the chip's early depth
test: a hidden pixel is shaded in full before it is thrown away. On open ground the sheet was
15 of 46 ms in software rendering, all of it under dry land. It now keeps only the triangles
whose box meets the openings cut in the ground over water (`trianglesOver` in
`terrain/groundCuts.ts`), 3,650 at the start, and is left out where there is no water. The
triangles stay whole and small: a large one bends the logarithmic depth.

## Landuse in fewer draws

Landuse had a material, and so a mesh, for every pattern: 39 of about 210 draws in town. The
pattern's seven numbers are now in the vertices (`layVertexPattern`, normalized Uint16), so all
polygons without stripes or plots share a material. Those with a frame of their own (pitches,
allotments) keep theirs.

## Trunks and columns

A trunk has 5 sides and 3 rings (36 to 20 triangles), a bridge column 8 sides rather than 12.

## Trade-offs and things left undone

- Merged landuse is culled in larger pieces, so town draws 1-3 thousand triangles more there
  than the thinner trunks and columns save. The frame is still shorter.
- 16 more bytes a landuse vertex.

## Verification

Software rendering at 35% quality, the builds taking turns, median of a whole frame:

| Place | Before | After | Draws |
| --- | --- | --- | --- |
| Djurgården start, 14:00 | 41.0 ms | 36.7 ms | 95 to 89 |
| Hornstull, 22:30 | 50.7 ms | 48.0 ms | 190 to 165 |
| Södermalm, 14:00 | 48.5 ms | 46.6 ms | 163 to 149 |

No phone reading yet. Six photographs at full quality, on Djurgården and Skeppsholmen, differ
in at most 392 of 230,400 pixels.

```
pnpm lint       # 0 errors, 340 warnings
pnpm typecheck  # clean
pnpm test       # 384 files, 4,404 passed, 3 skipped
vite build      # ok
@lean           # 11 passed
```

The full Playwright suite was not run.

## Follow-ups

- A new speed test report from the phone, at night, decides the next cut.
- Three diners' door leaves cost 10 draws.
