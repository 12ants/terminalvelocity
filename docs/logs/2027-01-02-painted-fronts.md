# Painted fronts: brick, second colours, shutters and curtains

Date: 2027-01-02
Branch: `claude/project-thread-3p2npr` (open)
Worktree: none (in place)

## Scope

"Improve and enhance the generation of facades for more variation and nice coloring and still
being performant, only 2d." Read as: everything painted by the facade shader on the quads the
walls already are, no geometry, textures or draw calls.

## What a front is made of (`buildings/facadeFinish.ts`)

A wall was one flat colour with a window grid in it, whatever its period. Each building now
also resolves a finish:

- a surface: brick (only on walls the colour of fired clay), lapped boards (small houses in the
  north, the alps and North America), cast panels, tiles, or render scored as ashlar;
- a second colour on the ground storey, on that and the top one, in strips through the window
  columns or in stripes along the rows;
- painted window frames, shutters where there is sun to keep out, three more ways of
  dividing a window, and curtains or blinds.

It is one number in `aFacadeParams.w`, which held two bits: the ornament's bitfield is full and
no attribute slot is left. `vFacadeParams` is flat now, since a bitfield cannot be interpolated.
The skyline draws the second colour and the frames from the same GLSL (`PAINT_ZONES_GLSL`), so
a front does not repaint itself as it streams in.

Which colours go together is a rule, not a table of pairs: near in hue or one of them neutral,
and 0.06 to 0.3 apart in lightness. Strips and stripes get a narrower one, because the first
try made deck chairs of red houses, and grey stripes as dark as glass read as more window.
Shutters and stripes never meet on one wall: that was a chequerboard.

## Windows and wall colours

Every kind of building has three window modules instead of one, half of them the old one.
Stockholm's walls gained apricot, rose, sage and dusty blue, mostly out of ochre's share.
Other regions gained two to four accents. Offices, industry, and the north's shops and hotels had
one colour each; they have a mix of seven (`pickWorkplaceSwatch`). The quarter's key colour
works on all of them. Mapped colours are untouched.

## Speed

Facade batches alone, 1280x720 in SwiftShader, Barcelona, old and new builds in turn, best of
repeated frames, ms:

| View | Before | After |
| --- | --- | --- |
| Street | 48.4 | 58.7 |
| Corner | 28.5 | 27.5 |
| Row | 40.4 | 47.9 |
| Air | 78.3 | 73.9 |
| Wall | 48.8 | 37.3 |
| Sum | 244.4 | 245.3 |

The same build with the finish switched off gave 261.6, so one view is good to some 20% and
no better. Same facade draw calls and triangles where both had built the same walls. The first
version was up to 23% slower in the air view: curtains are now worked out only inside a pane,
shutters only beside one, and surfaces only as near as their joints can be seen.

## Trade-offs and things left undone

- Shutters, curtains and surfaces are not in the skyline; they fade in with the ornament.
- Bricks and tiles are half as large again as real ones, to be seen at all.
- Most houses change colour and windows, as the mixes they are drawn from did.
- Not looked at: night, rain, the PS2 look, a phone, and four of the regions.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 494 files, 5363 passed, 3 skipped, with the newest main merged in
playwright @lean # 13 passed, in two halves (7 and 6), before the stripes' last rule and the last merge
```

Photographed against the old build at noon in Stockholm (Medborgarplatsen, Hornsgatan), Nacka,
Barcelona, Rome and Nice, the last of them (Hornsgatan) on the final rules.
