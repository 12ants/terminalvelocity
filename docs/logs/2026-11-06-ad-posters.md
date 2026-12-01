# Retro ad posters on the roadside boards

Date: 2026-11-06
Branch: `claude/bold-ptolemy-myu4hc`
Worktree: none (in place)

## Scope

"Divide this image to 8 separate images and put them on the ad signs." The image was a
4 x 2 sheet of retro ads: Brainol, Clonify, Pethuman, Meatpop, Dreamfeed, Smilex,
Memorase and Infinitee.

## The images

I cut the sheet along its white gutters, which I found by column and row brightness
(x 379-386, 768-776, 1150-1158; y 510-516). I trimmed 2 px off every edge and resized
each poster to 384 x 512. They are JPEGs (quality 86, 65-81 KB each) in
`src/assets/ads/`, one file per poster, and are imported with
`new URL(..., import.meta.url)` like the GLB models.

## On the boards

The ad signs are the free-standing boards in `world/props/noSigns.ts`, which used to say
"no".

- **One draw for all boards.** `adPosters.ts` loads the eight files once and packs them
  into a 4 x 2 canvas atlas, with 8 px of dark padding per cell so that mipmaps don't
  bleed one poster into the next. Each face instance carries an `aPoster` index, and the
  face shader maps its own 0..1 square into that cell.
- **Survives rebuilds.** The atlas is shared for the world's lifetime, like the facade
  materials. `disposeMeshesIn` disposes materials but not textures held in uniforms, so
  the atlas is never thrown away on a rebuild.
- **Choosing a poster.** Each board takes its poster from the same seeded draw that
  used to pick its colour. Since that draw still happens once per board, every board
  stays where it stood.
- **Night colour.** A board's colour (its night glow and its lamp-light-map pool) is now
  its poster's main colour (pink, cyan or yellow, all from `NO_SIGN_COLORS`).
- **Lighting.** By night the poster is pushed to 1.6x rather than the bare colour's 2.6x,
  so the pictures still read under the glow.
- **Shape.** The board is now 3 m wide (it was 2.4 m), so the face is 3:4 like the
  posters and none of them is stretched or cropped. The placement clearances use the
  width, so a few boards near tight corners may no longer fit.
- **Before loading.** Until the atlas has loaded, and wherever it can't be made (tests,
  no 2D canvas, a failed fetch), a face falls back to the old "no" on its lit colour.

## A bug found by looking

The first render showed Dreamfeed (poster 4) in horizontal stripes. The per-instance
index reaches the fragment shader as 3.99999 on some fragments, and `mod(3.99999, 4)`
put those fragments in a fifth column, off the atlas. The shader now rounds the index
before splitting it into row and column.

## Verification

```
pnpm check   # 194 files, 2419 passed, 3 skipped
```

I rendered all eight boards by day and by night in Chromium (SwiftShader), using the
real `createNoSigns`, and checked them by eye after the fix. All eight read cleanly.
