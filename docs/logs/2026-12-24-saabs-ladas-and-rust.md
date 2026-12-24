# Saabs, Ladas and rust: only 90s cars in the streets, worn and patched up

Date: 2026-12-24
Branch: `claude/project-thread-m2fjxy` (open)
Worktree: none (in place)

## Scope

1. "only spawn 90s cars in the world and add more colors and earlier cheap models and make
   models appear more rough"
2. "add saabs and ladas"
3. "make some really rough with mismatched colors"

"In the world" was read as what the game parks by itself: the ambient cars at the kerb and the
still ones in car parks. The garage keeps its whole library, the 90s cars listed first.

## Six more cars

Saab 900 and 9000, Lada 2105, 2104 estate, Samara and Niva, by the same builder as the first
six (`scripts/lib/ninetiesCars.mjs`). It learnt round lamps, a chrome bumper bar and a raised
body (`lift`, the Niva). They go at the end of `TRAFFIC_MODELS`, because a room names a car by
its place there. `STREET_MODELS` is what the streets draw from.

## Wear without paint

`scripts/lib/carWear.mjs` draws each car's sheet: rust from the arches and sills, road dirt,
chalked paint, scratches. The sheet has no colour of its own, it is see-through where paint
shows. `carPaint.ts` fills the colour in behind it on a canvas in the game, so a livery costs
no download and no extra draw. An odd door is its patch of the sheet (named in the model's
`panels`) filled with another colour. The dents are in the shape, not the sheet.

Painted sheets are shared by model and livery, and 24 are kept (8 MB): each is a 256 px
texture, and twelve cars times eight liveries would be 96 after a long walk.

The files grew from about 60 KB to 134-148 KB each. That is the noise in the see-through
channel, which WebP keeps losslessly: quality 40 instead of 88 saved only 10 KB.

## The same car in every player's game

A room sends a car as one number up to 255. It is now `model + 32 * livery`
(`trafficVariantOf`), which leaves an unpainted car's number what it was.

## Car parks

`parkedCarMesh.ts` replaces three boxes with the saloon in under 200 triangles a mesh, in two
instanced draws instead of three.

## Cars fired out of the city

Found in a screenshot run: a Lada spawned over a lamp post ended up over 200 km away. The contact
solver seeds each contact with the last tick's push. A body wedged between two things pushing
opposite ways has no settled push, so it grew every tick (a million times too large within a
second) and threw the car when it came free. The seed is now capped at 2 m/s of change
(`MAX_WARM_START_SPEED`). Two overlapping cars parted at up to 300 m/s before and 7 now. At a
cap of 0.5 a struck piece of street furniture no longer moved as its test wants; 1 and 2 pass.

## Trade-offs and things left undone

- Real names (Saab, Lada) in labels, as leonel asked; no badges or logos on the models.
- The car-park cars have no odd panels, and are still scenery that cannot be driven.
- Not measured on a phone.

## Verification

```
eslint --quiet     # clean
tsc --noEmit       # clean
vitest run         # 391 files, 4497 passed, 3 skipped
playwright @lean   # 11 passed
```

In the built game: seven cars spawned in a row at Hornstull by day and on Medborgarplatsen by
night, all upright, lamps lit, several liveries including patched ones; and a car the street
had parked itself. The car-park car was looked at in a viewer, not in the game.

## Follow-ups

- Measure the street cars on a phone (`docs/todo/vehicles.md`).
