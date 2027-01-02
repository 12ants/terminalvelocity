# Quieter fronts: no shutters, no blinds, softer paint

Date: 2027-01-02
Branch: `claude/project-thread-3p2npr` (open)
Worktree: none (in place)

## Scope

"More subtle and no shutters or blinds", about [painted fronts](2027-01-02-painted-fronts.md).

## What changed (`buildings/facadeFinish.ts`, `buildingFacade.ts`)

- Shutters and blinds are gone, code and all. The curtains went with them: in the pictures
  they were the cloth one saw in the windows, and "blinds" reads as that.
- The second colour covers 0.6 of the wall on a storey and 0.45 in a stripe (both were 0.82),
  and is at most 0.2 and 0.16 away in lightness (0.3 and 0.2). Strips and stripes are on a third to
  a half as many fronts, ground storeys on about three quarters as many.
- Brick, boards, panels and the rest are drawn at 0.55 of their relief.
- Painted window frames are on about half as many buildings.
- Wall colours the map does not give keep 0.78 of their saturation: the sun deepens them, and
  a street of plaster came out as sweets. Mapped colours are untouched.

## Trade-offs and things left undone

- Two houses in a street are alike more often than this morning, as asked.
- Speed was not timed again: the shader does strictly less than it did.
- Night, rain, the PS2 look and four of the regions are still unseen.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 496 files, 5377 passed, 3 skipped
playwright @lean # 13 passed, in two halves (7 and 6)
```

Photographed beside the live build at noon in Stockholm (Hornsgatan) and Nice.
