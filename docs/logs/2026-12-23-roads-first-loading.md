# Roads load before buildings and reach farther; lamps and trees arrive one by one

Date: 2026-12-23
Branch: `claude/project-thread-dhfz15` (open)
Worktree: none (in place)

## Scope

1. Roads in before the buildings, over a larger area.
2. Street lights and trees one by one, like the buildings.
3. Loading priorities that make sense.

## The order now

| | Loads and teleports | Streamed while playing |
| --- | --- | --- |
| 1 | ground | blocks within 200 m with nothing drawn (their colliders are live) |
| 2 | roads | ground, roads, landuse and water, swapped in under what stands |
| 3 | far blocks, nearest first | far blocks, nearest first |
| 4 | landuse and water | near buildings in full |
| 5 | near buildings in full | street layer |
| 6 | street layer, then lamps and trees | lamps and trees |

**Buildings wait for roads** (`waitsForRoads`). The skyline is quick to build and used to go
in the moment a snapshot arrived, so blocks stood on bare ground until the roads were done.
On a load or teleport every block waits. While playing, only blocks past the reach of the
roads on screen wait, only while a build bringing roads is coming, and never one within
collider reach: a wall that cannot be seen is worse than a wall without a street.

**A streamed world commits its surfaces alone** (`roadsFirst` in `rebuildAllJob`), keeping
the buildings layer as it already kept the street layer, and rebuilds both after, in the job.

With neon signs on (off by default) the street layer still goes before the buildings of a
first world, since the shop bands are lettered round the signs.

## Farther roads

Streets were built to 1570 m at the default sight line of 850 m; streamed worlds now build to
1995 m (`ROAD_SIGHT_REACH`), and footpaths to 1120 m, from 920 m. The map tiles were already
loaded that far, so nothing more is fetched. The ground's fine tier follows, on grids of 32 m
and coarser only: on the 8 m grid (High) the extra ring is ninety thousand vertices, so there
roads still end at 1600 m.

A load or teleport keeps the old reach. There the roads are what is waited for, and the
farther ones added about a third to the slices before any showed. The first streamed world,
some 100 m into a drive, brings them.

## Lamps and trees one by one

`propArrivals.ts`. A 256 m cell is still one batch; its instances are ordered nearest first
and `InstancedMesh.count` grows as a front runs out from the player at 160 m/s. A function of
the animation clock, no buffer rewritten. What stood in a cell stays up when the cell is
redrawn. They have a reveal channel of their own (`planted`), since benches and shelters mark
the ground as seen before the lamps get there. The baked shadows are redrawn once all are in.

## Measured

`perf:stream --offline`, default options, before and after run side by side. The benchmark
had no fog, so it built roads to 1200 m rather than what the game does; it has the fog now.

| | before | after |
| --- | --- | --- |
| 60 m/s: road left past the sight line, at worst | 285 m | 662 m |
| 120 m/s: the same | 84 m | 467 m |
| 60 m/s: full build | 3.2-3.4 s | 3.3-4.2 s |
| 120 m/s: full build | 2.3-3.1 s | 3.0-3.9 s |
| 60 / 120 m/s: median frame | 16.4 / 20.0 ms | 16.6 / 20.7 ms |

## Trade-offs

- A streamed build is up to about 40% longer for the farther roads. The margin gained is larger.
- Under SwiftShader the first load's `built` mark moved from 8.8 s to 16.6 s, while the curtain
  lifts at the same time (20.0 and 20.4 s): the long first frame of the whole scene, 11 s
  after `built` before, now falls partly inside the build. Needs a hardware capture.
- Roads themselves are not faster to build. That is still the surface reuse item in the todo.

## Verification

```
pnpm check                     # after merging main: 0 lint errors, types clean, 355 files, 4177 tests passed, 3 skipped
playwright test --grep @lean   # 11 passed, before merging main
```

`teleport-ground-first.spec.ts` fails, on `main` as here with the same numbers: it expects the
feet to land at another height once the new ground is in, and they land at the same one. With
that line taken out of a copy, the rest of it (ground, roads, surfaces, world, in that order)
passes. The spec is left as it is.
