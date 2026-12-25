# Cracks in the asphalt, broken slabs on the sidewalks

Date: 2026-12-25
Branch: `claude/project-thread-hcsx10` (open)
Worktree: none (in place)

## Scope

"Also add some tear to the roads and sidewalks too", after the worn walls and props of the same
day. Kept faint and uneven: road dirt and marks were asked to be "very subtle and a bit random".

## One module for both (`render/groundWear.ts`)

A sidewalk can be drawn by the roads' shader or by the pavements', so both call the same
functions, in the world's metres, and nothing breaks where one hands over to the other.

- **Asphalt:** cracks where a slow noise passes its middle value, finer ones beside them, and
  spots where the top layer is gone. Only in the darker, older patches the road already had, so
  finding them costs nothing. Not on zebra crossings, deck walls or gravel paths.
- **Sidewalks:** one slab in fourteen cracked across, about one in seventeen with a corner
  gone, one in eight off the others' shade, moss in the joints in stretches, and one kerb stone
  in four chipped. Squares had wear of their own and are left.

The cracks' width is reckoned from the noise's height over its slope. By height alone they
swelled into dark blots, like spilt oil, wherever the noise ran level. The moss was halved after
the first photographs.

## Cost

Software rendering, Hornstull, 800x450, old and new builds in turn, five rounds:

| View | Before | After |
|---|---|---|
| Down at the road | 250 ms (241-261) | 265 ms (251-286) |
| Along the street | 232 ms (225-239) | 246 ms (234-255) |

About 6%. It fades out between 22 and 48 m, and is skipped at a low automatic quality. Not
measured on a phone.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 426 files, 4787 passed, 3 skipped
playwright @lean # 12 passed
```

Photographed before and after at Hornstull at 14:00 and 23:00. Not looked at: rain, bridges,
the PS2 look and places outside Stockholm.
