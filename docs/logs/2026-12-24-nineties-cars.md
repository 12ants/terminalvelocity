# Six 90s cars, built from numbers

Date: 2026-12-24
Branch: `claude/project-thread-m2fjxy` (open)
Worktree: none (in place)

## Scope

"Create some cars based on the sedan but a bit more realistic with a 90s influence." Read as
new cars beside the sedan, in the general shapes of the decade, with no maker's badge or
single model behind any of them. The sedan is unchanged.

## The models

`scripts/lib/ninetiesCars.mjs` holds each car as numbers and `scripts/lib/carBody.mjs` turns
them into a body: the wall round the car lofted in rows, lids, glasshouse, cabin and wheels.
`scripts/build-90s-cars.mjs` writes the GLBs, `compress-models.mjs` packs them to about 60 KB
each.

- **Built ahead, not in the game.** Smoothing and baked shade (ambient occlusion, in the
  vertex colours) take about two seconds a car here, and would be a hitch on a phone.
- **Few draws.** Every solid surface shares one material: colour in the vertices, shine in
  a one-row strip of swatches. Only the driver's door is a separate piece, because only the
  driver's door is ever opened. A car is 10 or 11 meshes and 3,300 to 3,700 triangles, against
  the AE86's 3,568 and the Peugeot's 3,980 already in the library.
- **Roofs a little high.** A seated walker needs 1.4 m between feet and crown, so the cars
  are up to 8 cm taller than their kind was.

## The game

They are entries at the end of `TRAFFIC_MODELS`, since a room names a car by its place in
that list. `authored` marks them: `prepareTrafficModel` reads the sedan's own markers off
them rather than guessing seat and wheels from the bounding box. Two markers are new:
a wheel's `radius`, and `lamp` lenses, which `attachGtaVehicleLights` lights in place of the
boxes it lays over other models. Their glass and lenses cast no shadow.

## Trade-offs and things left undone

- One paint per car. The colour is in the vertices with the shade, so a second paint is a
  second file or a tint.
- The coupé's driver reaches some 12 cm below the road, out of sight under the floor.
- The passenger doors do not open: nothing opens them on any car.
- The cost on leonel's phone is unmeasured.

## Verification

```
pnpm lint       # 0 errors
pnpm typecheck  # clean
pnpm test       # 378 files, 4379 passed, 3 skipped
@lean slice     # 11 passed, in two shards
```

In the running game (software WebGL): all six spawned from the garage and stood upright; the
coupé and the hatch were boarded, head under the roof, and driven off; seen by day and at
night with their lamps lit.
