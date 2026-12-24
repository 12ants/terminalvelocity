# Clouds in the water

Date: 2026-12-24
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

Leonel: "make more improvements when done", and no dormers. A shore drawn across open water
south-east of Gamla Stan was next on the list; photographed again it is gone, and its edge is
flagged as a tile's seam in the data. The water itself was the weakest thing in those
photographs: one even ripple from shore to shore under a sky full of clouds.

## What changed (`render/worldMaterials.ts`)

- The reflected ray is followed up to the clouds' layer and their noise read there
  (`clouds.ts`, the same tile, height, drift and edge), so a cloud and its reflection line up
  and drift together. The broad noise alone: ripples would break up more.
- The amount follows the weather: `SceneLighting.cloudCover`, through the dome's `cloudEdge`.
- The same tile read along the wind decides how ruffled the water is: ripples of 0.5 to 1.5
  times the strength, and a reflection from higher up the sky where it is rough.
- One noise tile for the page (`getCloudTexture`), shared by the dome and the water.

Both only where the water has its wave map (Material detail on), so the cheapest tier's water
is as it was.

## Cost

Two more texture reads a pixel of water. Software rendering, a view mostly of water, at
640 x 360: 181 and 185 ms a frame against 172 and 181 before the weather was merged in. Not
measured on a phone.

## Trade-offs and things left undone

- The city still has no reflection.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 4466 passed, 3 skipped
playwright @lean # 11 passed, both before the last merge of main (#145)
```

Photographed on Strömmen at 11:00 and 17:00, and at 11:00 under fair
and overcast weather.
