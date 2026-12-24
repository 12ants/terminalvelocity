# What each setting costs, and a symbol beside each that says so

Date: 2026-12-24
Branch: `claude/project-thread-nmb0db` (open)
Worktree: none (in place)

## Scope

"Look through the menus and figure out what settings actually impact performance and how
much. Show clarification symbols by each setting that explains more in depth what it does
and its impact."

## How it was measured

The build of 2026-12-23 (`f3a1980`) in headless Chromium, SwiftShader on four cores, 392x855 at
1.5, automatic quality off. One page, one setting changed at a time from the defaults, on
a street in Östermalm (18.0885, 59.3325, looking west), at 13:00 and 23:00; most settings
that do not concern the sun at night only. Each frame ended in a `readPixels`, so its time
holds all of its drawing, and only frames after the shaders had settled count. The world was
built with draws stubbed out, or a rebuild at two frames a second took minutes and ran into
the figures. Trees were measured again in a park on Djurgården (18.1145, 59.3259).

The defaults were measured again every ten settings or so: 186-220 ms by day, 386-454 ms by
night. **Under a tenth is therefore noise**, and the texts say "no difference we could measure".

Milliseconds a frame, day / night, against 200 / 407 for the defaults:

| Setting | Day | Night | Thousand triangles |
| --- | ---: | ---: | ---: |
| Performance | 132 | 280 | 135 |
| High | 843 | 1,636 | 671 |
| PS2 look off | 1,109-1,139 | 2,488-2,628 | 257 |
| PS2 look off, resolution 50% | | 804 | 257 |
| PS2 look off, shadow detail High | | 2,878 | 257 |
| PS2 look off, MSAA 4x | | 3,385 | 258 |
| Resolution 50% (PS2 look on) | 184 | 395 | 208 |
| MSAA 2x | | 920 | 208 |
| MSAA 4x | 423 | 949 | 207 |
| Lighting Simple | 169 | 387 | 211 |
| Ground patterns off | 165 | 396 | 213 |
| Shadows off | 186 | 362 | 210 |
| Shadows Live | 206 | 419 | 218 |
| Draw distance Near | 168 | 374 | 149 |
| Full facades Far | | 451 | 218 |
| Ground detail Fine / Ultra | | 465 / 480 | 402 / 671 |
| Bloom | | 438 | 208 |
| Buildings None | 143 | 254 | 199 |
| Buildings 50% | | 393 | 215 |
| Building height Taller | | 515 | 203 |
| Roads Main / All | | 348 / 433 | 142 / 241 |
| Tunnels on | | 386 | 265 |
| Park, defaults | 116 | 180 | 253 |
| Park, trees None / Lush | 79 / - | 137 / 198 | 154 / 321 |
| Park, ground Ultra | | 246 | 557 |

Building the city again (Node, flat ground, median of three against the defaults in turn):
Roads Main 0.64, All 1.49; Buildings None 0.70; Performance 0.80; Tunnels 1.23; Height
differences Mapped 1.19, Steep 1.32; everything else within a tenth. Ground detail reloads
the place: 7.9 s for Low, 10.5-10.8 s for Coarse and Fine, 15.9 s for Ultra, one run each.

## The symbol

Each setting has an info symbol with three bars, lit by how much it can matter. Pressing it
opens the explanation under the row rather than in a bubble, which on a phone would cover
the buttons it explains. The texts and levels are in `src/ui/settingInfo.ts`, one table, and
its type makes a row without an entry a type error.

## Trade-offs and things left undone

- **No figure is from a phone.** A processor drawing the picture overstates the cost of pixels
  and says little about shadow maps, which leonel's phone is probably held up by, so the text
  for Shadows says it likely matters more there. The panel says the figures are a test computer's.
- Not measured, and saying so: 3D landmarks (they need the Mapbox key), enemies, the camera
  mode and lens, the running clock, slopes, music.
- Main has changed the night lights since the measured build; the ranking should hold.
- The developer tools' switches have no symbol: they are for building the game.
- The toggles under Quality are one a row now; half a row had no room for the symbol.

## Verification

```
eslint             # 0 errors, 338 warnings
tsc --noEmit       # clean
vitest run         # 380 files, 4,367 passed, 3 skipped
playwright @lean   # 11 passed
```

The panel and the menu were looked at in Chromium at 392x855 with touch and at 1280x800. The
full e2e suite was not run.

## Turning a phone upright

Found while measuring: from landscape to portrait the PS2 look drew 978 lines in place of 448,
nearly five times the pixels, until the resolution was next applied. `applyResolutionRef` read
the canvas's height on the window's resize, before R3F had given it the new one. It reads the
height of the box round it now. Checked in `e2e/retro-look.spec.ts`, and at a phone's size:
978 lines before, 448 after, both ways round.

That spec was failing on `main` before this: automatic quality lowered the picture to 291 lines
under software rendering, which its stored `dynamicResolution: false` no longer prevents. It
switches automatic quality off instead.
