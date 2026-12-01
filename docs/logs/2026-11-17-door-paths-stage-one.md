# Doors face the street, and the pavement reaches them

Date: 2026-11-17
Branch: `ccr-0f81b210-0f10yt` (open, PR #28)
Worktree: none (in place)

## Scope

Stage one of [`todo/door-paths.md`](../todo/door-paths.md), "every door should connect to a
road":

1. Choose a guessed door's wall by how it reaches the street, once per snapshot, so the
   street build and the facade agree on it.
2. Widen the pavement: along whole frontages that stand just behind it, and as a paved
   walk out to a door set further back.

Decided beforehand with the user: doors may move (mapped entrances stay put), every drawn
door gets a link, and pavements widen both ways.

## Measuring first

A scratch harness (not committed) loaded the shipped tiles round Nacka, Sickla, Gamla stan,
Sergels torg and Södermalm (260 m radius each), ran the real surface plan with no elevation,
built every facade record and asked, for every drawn door, whether the point just past its
step lies on the sidewalk band, the carriageway or a path, and if not, how far straight out
the nearest one is.

| | doors | on a surface | within 3 m | 3-10 m | further, or blocked |
| --- | ---: | ---: | ---: | ---: | ---: |
| before | 720 | 141 | 290 | 100 | 189 |
| door choice only | 721 | 188 | 311 | 107 | 115 |
| door choice and paving | 721 | 608 | 5 | 12 | 96 |

Gamla stan alone went from 74 of 350 to 337. Nacka, where the suburb's houses stand behind
gardens on streets with verges, went from 1 of 59 to 34; most of the rest are stage two's.
Of the remaining "blocked", some are the harness's own: it steps out from the door and
calls any footprint underfoot a wall, which a building part traced over the building is.

## Door choice (`roads/walkableIndex.ts`, `buildings/doorPlacement.ts`, `buildings/facadeRecords.ts`)

The fallback door was centred on the longest eligible wall. One door in seven had a wall or
the water straight ahead of it, mostly courtyards.

`selectBuildingDoors` takes an `access` score per wall (metres to something to walk on, or
null), and the fallback goes in the reachable wall with the lowest
`distance - 0.2 * width`. The width credit is there because a gable a metre nearer a side
street than the front is to the main one took the door off the front. Only where no wall
reaches anything does the longest wall still win. Mapped entrances and shop doors are
untouched.

The access comes from a `WalkableIndex`: every way at grade in `data.roads` as a capsule
(half-width, plus the pavement the surface plan would give it), asked along three lines out
of the wall's middle (straight and 35 degrees either side, for a street past the building's
end), nearest hit first, skipping any whose line crosses a building or water.

- **Per snapshot, over `data.roads`, not the build's roads.** The street build grows the
  pavement to the door before the facade is built, and a later build of the same snapshot
  from another anchor must choose the same door. `threeWorld.walkablesFor` caches it like
  `carriagewaysFor`.
- **Its own sliced grid.** One `createSpatialGrid` call over Nacka's ~90 000 segments is
  ~120 ms unbroken (carriagewayIndex.ts's measurement). `buildCapsuleGridJob` files into
  flat `row * columns + column` cells in slices and range-checks every query.
- **An outline traced over the building is not in its way.** Sickla's mall is several
  overlapping outlines; the copy a few centimetres proud of a wall blocked every door. As in
  `partyWalls.ts`, a building holding the point just inside the wall is skipped.

Door choice moved out of `buildFacadeRecord` into `chooseDoors`, over a light `DoorWall`
(ends, outward normal, height, party-wall flag, side padding). `resolveBuildingDoors` runs
the same frame and choice without the rest of the record, so the street build gets exactly
the doors the facades draw. Same inputs: `buildings`, `storefronts`, `walkables`.

Cost on a 1 km Gamla stan load (10 654 roads, 1 191 buildings): the index 60 ms, every
building's doors 100 ms with access against 32 ms without, both sliced.

## Paving (`roads/doorPaving.ts`)

Both kinds are `paved` `SurfaceWay`s added to the surface plan's ways before
`planRoadSurfaceJob`. That way they join the sidewalk band, are cut round the carriageway,
rounded into the pavement by its 2.5 m closing, kerbed, laid on the ground and stood on,
with no new mesh or material.

- **Frontage.** A wall at least 1.5 m long whose middle and both ends (10/50/90 %) each see
  a pavement or paved footway within 3 m straight out, with nothing in between, gets a strip
  from 10 cm inside its line to 0.5 m into the pavement, as wide as the widest gap. 3 m
  because Gamla stan's gaps are a metre or three, and a deeper front garden is a garden.
- **A door's walk.** A door on a wall without a frontage, with paving within 12 m along one
  of the three lines and nothing in the way, gets a 2 m walk. Straight out unless turning
  saves more than a metre; turned walks go 1.2 m straight first, to clear the stoop.
- **Not across a street.** A carriageway with a verge is in the grid as a blocker. A walk
  whose first hit is one is not laid, so it never reaches the pavement opposite. A gravel
  path or a verge street is stage two's.

Trees scattered in parks keep off the new paving, which is passed to `scatterTrees` as
footways. Without that, a walk across a lawn could have a tree standing on it.

## Trade-offs and things left undone

- **Guessed doors move.** Agreed with the user. Most of the city's doors are guessed:
  maplibre's tiles carry no entrance nodes that reach `building.entrances`.
- **The paving is recomputed every full rebuild.** That is once per snapshot or settings
  change. It is not cached, because it reads the build's own surface ways.
- **Facade records choose their doors again.** `resolveBuildingDoors` and `buildFacadeRecord`
  each choose a building's doors. It is the same function on the same inputs, so they
  agree, but in facade range the work is done twice (~0.1 ms a building). It could be
  cached per snapshot if it shows in a profile.
- **Door walks are straight, or one bend.** Paths routed round obstacles, merged between
  neighbours, or to gravel paths and verge streets are stage two.
- **Not looked at in the running game.** Checked as top-down plots of the planned surface
  instead: Gamla stan, Sickla and Södermalm, before and after.

## Verification

```
pnpm test:lean  # lint, typecheck clean; Vitest 224 files, 2649 tests passed, 3 skipped;
                # Playwright @lean 4 passed (3.3m)
```

New tests: `tests/world/roads/walkableIndex.test.ts` (12), `tests/world/roads/doorPaving.test.ts`
(11), and door choice by access in `doorPlacement.test.ts` (4) and `facadeRecords.test.ts` (2).

## Follow-ups

- Stage two (footpaths, kept driveways) and stage three (stairs, windows' ground line) in
  [`todo/door-paths.md`](../todo/door-paths.md).
- Measure the paving's share of a full rebuild in the browser (the performance bridge).
