# The map's flights of steps, drawn as steps on a hill

Date: 2026-11-20
Branch: `ccr-0f81b210-0f10yt` (PR #30; #28 merged the stages before it)
Worktree: none (in place)

## Scope

One of the door-paths leftovers ([`todo/door-paths.md`](../todo/door-paths.md)), chosen by
the user: mapped `steps` ways (OSM `highway=steps`) as real stairs instead of flat paths.
Only with real elevation (Hills at Real); the flat world is unchanged.

## Steps were not steps anywhere

The shipped tiles carry steps as `class=path, subclass=steps` (686 in the 90 tiles), and
the provider took a road's kind from `class`, so a flight arrived as an ordinary path.
Only a road whose kind is `steps` (the procedural world's, `worldGeneration.ts`) was ever
told apart, and nothing drew it differently.

## A flag, not a kind (`types.ts`, `maplibreProvider.ts`)

`WorldRoad.steps?: true`, set where `class=path` and `subclass=steps`, beside the kind
`path` they had. A new kind would have changed the flat world: `repavePaths` paves a
`path` in the city and not a `steps`, and the widths are by kind. With a flag, everything
that sorts by kind (paving, path links, the walkable index, widths, routing) sees the same
path as before. The flag survives `repavePaths` and `pathLinks`, which spread the road.

## Flights (`roads/stairways.ts`)

Where the build's terrain has elevation, every visible way tagged steps on the ground (not
on a bridge, in a tunnel or on another layer) is laid as treads along its polyline:

- **Risers.** Units of `STAIR_GOING` (0.3 m). A unit whose highest ground, plus 2 cm,
  rises past the tread before gets a riser of exactly `STAIR_RISER` (0.16 m), as many as
  it takes. One whose ground falls a riser below steps down. Otherwise it is a landing:
  the tread before runs on.
- **No buried tread.** Each tread's top is over the highest ground under it, and its foot
  is 0.3 m under the lowest.
- **No chords across a bend.** A landing does not run round a bend of the way, and a unit
  that straddles a bend stands alone.
- **One instanced draw of boxes** (`world:stairs`) in the roads group, stone grey, with its
  own material disposed with the build.
- **Stood on.** `StairFooting` is a grid of the treads, asked by `doorstepSurfaceAt`
  beside the doorsteps and the kerbs, with no collider, as a doorstep is. It is committed
  with the surfaces build and cleared when that build's root is disposed, so a flight no
  longer drawn is not stood on.

The first version took one going for the whole flight from its mean slope (a 0.16 m rise
over the way's slope, kept between 0.28 m and 1.2 m), the treads' tops following the ground.
Measured, the risers came out anything from a few centimetres to 0.3 m: a run of uneven
lips. Exact risers with landings read as steps.

## Measured

On the shipped tiles with their Mapterhorn elevation, 260 m round Nacka, Sickla, Gamla
stan, Sergels torg and Södermalm:

| | |
| --- | ---: |
| ways tagged steps | 125 |
| on the ground (the rest are on decks or underground, Sergels torg's 40 of 52) | 81 |
| treads laid | 796 |
| every riser | 0.16 m |
| steepest flight, by the ground model | 0.24 m a metre |
| flights rising under 0.05 m a metre (one landing, or nearly) | 28 |

The ground is an eight-metre grid, which smooths away the short, steep banks real steps
climb. So most flights are a few risers between long landings, and a third are a stone walk
a few centimetres proud of the ground. A flight is only as steep as the ground under it.

## Trade-offs and things left undone

- **No handrails, no nosings.** Plain stone boxes.
- **The path's own strip stays under the flight**, as wide as the treads and covered by
  them. Where the way runs on past a flight's ends it is the path it was.
- **Flat ground.** Without elevation steps stay paths, as the flat world must.
- **Steeper than the ground model.** A flight is not made steeper than the ground under
  it to look more like the real one. That would need the treads to stand clear of the
  ground, and the ground is what the walker is on at either end.
- **Not looked at in the running game.** Checked by the tests and the measurement above.

## Verification

```
pnpm test:lean  # lint, typecheck clean; Vitest 235 files, 2780 tests passed, 3 skipped;
                # Playwright @lean 6 passed (4.6m)
```

New tests:
- `tests/world/roads/stairways.test.ts`, 8: exact risers with landings and none buried,
  two risers in a going on steep ground and stepping down, a level way as one landing, a
  bend, a single step laid as nothing, ground flights only, slices, footing, and the mesh.
- `maplibreProvider.test.ts`: the flag, only on a path.
- `threeWorld.test.ts`: a flight on a hill drawn and stood on, and on flat ground still a
  path.
