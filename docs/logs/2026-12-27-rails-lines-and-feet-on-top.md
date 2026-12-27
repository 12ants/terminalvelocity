# Rails, bridge markings and feet are drawn over the road

Date: 2026-12-27
Branch: `claude/project-thread-cpsd8q`
Worktree: none (in place)

## Scope

"Tram rails on roads get invisible from some angles, I think some road markings too, and the player
character is a tiny bit in the road and ground with its feet. Fix what is rendered when and what needs
to be on top."

## The order

What lies on the ground, from the bottom: ground, landuse, streets by class, their markings, rails,
then tire tracks, foot shades and light. The streets and all after them are in the see-through pass
and write no depth, so the render order decides. Decks do write it, and whatever lies on one needs the
sloped pull of `depthBias.ts` to clear it.

## Rails

- They stood 40 mm over the ground and the asphalt 42 mm, and as opaque surfaces were drawn before it.
  Which was seen came down to rounding. Now they have a place in the order
  (`EMBEDDED_RAIL_RENDER_ORDER`) and write no depth.
- They were laid straight between points 4 m apart, on the line's own heights: -36 to +70 mm off the
  asphalt. Now they lie 12 mm over the street's own top, a deck's too, cut on the ground's grid as the
  asphalt is (`streetTop`, `lattice`).
- One dark grey, they were the asphalt's own color in the sun. Now a pale head with a dark groove,
  softened over a pixel as paint is, and lit by the lamps, which the old material had lost.

## Markings on bridges

A deck writes its depth, and its paint was pulled by `DEPTH_BIAS.decal`, a fraction of the distance.
Seen along the bridge the two differ by more. The paint now has the pull paint on the ground has.

## Feet

- The models are stood on their feet straight-legged, and the standing clip bends the knees: the soles
  were 3 to 5 cm under. `footPlant.ts` lifts the body each tick by what its lowest sole is under.
- Streets are drawn up to a pixel nearer than they are, which took that off every foot.
  `applyStandingPull` gives the characters as much. In the vertex shader, so the early depth test stays.

## Measured

Share of the lines drawn, of what would be with nothing over them, 42 views each round Djurgården, 480x270:

| | rails 1.7 m / 4 m / 15 m up | bridge markings 1.7 m / 4 m / 15 m up | markings on the ground |
| --- | --- | --- | --- |
| before | 69 / 68 / 66% | 88 / 97 / 94% | 98 to 100% |
| after | 87 / 93 / 89% | 90 / 100 / 95% | the same |

The views on rails are not all the same places, as the mesh differs, and trams standing on them count as over them. What is left of the bridge
markings in the views looked at is the lines of a lower deck, rightly hidden by the one over it.
Soles over the ground, standing: -31 to -46 mm before, 0 after.

## Trade-offs and things left undone

- About 7 in 200 points of rail lie under a raised pavement (7 cm), where the map runs a line through one.
- Wheels, hooves and other people's models that are not the characters' still lose up to a pixel at the foot.
- Rails are see-through now and have a quarter more vertices round Djurgården. No more draws. Speed not measured on a phone.

## Verification

```
eslint src tests e2e  # 0 errors
tsc --noEmit          # clean
vitest run            # 456 files: 5062 passed, 3 skipped
playwright @lean      # 12 passed
```
