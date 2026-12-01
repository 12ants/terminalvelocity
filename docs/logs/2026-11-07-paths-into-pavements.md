# Paths that carry on into the pavements

Date: 2026-11-07
Branch: `claude/pensive-dirac-ypvbfi` (after #16)
Worktree: none (in place)

## Scope

"Improve and enhance the generation of roads, pathways and sidewalks so pathways can go
on, and blend into sidewalks more naturally."

Free-camera screenshots of six places near the start where a mapped path meets a raised
pavement (found automatically: path triangles within 1.5m of pavement geometry) showed:

1. A footway crossing a street at a zebra cut both pavements, its gravel running through
   the gap at road level between two square 10cm end faces.
2. A path meeting a street in a T did the same.
3. A footway the map draws beside the street (the sidewalk as its own way) replaced the
   pavement with a strip of beige gravel, and the raised pavement ended in a 10cm step
   where it took over.
4. Paths stopped a few metres short of the street and dissolved into the grass.

## Paths go under the pavement, with a dropped kerb

The pavement planner (`pavements.ts`) now tells carriageways and paths apart
(`surface.blocked` is carriageways, fills between carriageways and water; `surface.path`
answers which way a path runs at a point, and how high its ribbon is drawn there):

- **A path across the pavement** (more than 35 degrees off the road) no longer stops it.
  Where it reaches the kerb line, the kerb drops to 1.5cm over the road for the path's width
  plus 0.4m either side, ramping back to the full 10cm over 1.2m, with a band of tactile
  warning paving (studded, a shade paler than the slabs) behind the kerb stone.
- **Over a path, never under it.** A path climbing from the street toward a park's mound
  stood 6cm over the dropped kerb and drew its gravel across the pavement. Where a probe
  meets a crossing path, the pavement now stays 2cm over that path's ribbon. The height
  comes from `roadDeckSamples`, laid once per path a pavement meets, the same way the road
  block lays it.
- **Path-only junction patches** (two paths meeting) are no longer corners the pavement
  steps round like a street junction. Only patches with a carriageway in them are.
- **A footway alongside** (within 35 degrees of the road) whose near edge is within 3.3m
  of the kerb is taken in: the pavement covers it to its far edge plus 12cm, and the fill
  `roadCorridors.ts` draws between the two with it. Over a taken-in footway the back edge
  stands 7cm over the ground, clear of the footway's own ribbon at 3cm. Gaps of up to 10m
  between taken-in stretches are bridged where nothing stopped the pavement: a park path
  wandering a metre further off for a few metres flipped the back edge in and out, a step
  each time. Where the footway turns away, it carries on from the pavement's back edge.
- **Every pavement end ramps down** to the dropped kerb over 1.5m, so a pavement ending at
  a crossing street, a driveway or a footway that takes over meets the road, not a step.

The pavement material now has the road surfaces' depth bias (`DEPTH_BIAS.surface`).
Unbiased, it would lose to a biased path ribbon a centimetre or two under it at a distance.

## Paths reach the street (`roads/pathLinks.ts`)

A path's loose end is carried on to a street (0.6m past its kerb) or a footway beside one
(0.3m into it), when:
- no other way's end or strip is already there;
- the straight line on from its last segment reaches the street within 6m;
- it meets the street at 35 degrees or squarer;
- that line crosses no building and no water.

The street draws over the path, and the pavement over both, so a linked path appears to
run into the pavement at its back edge, with a dropped kerb where it reaches the street.
It runs per build over the roads the build draws (37 of 985 changed on the Nacka start).
Over the whole snapshot it changed 260, but its one segment grid was a 42ms slice on each
snapshot's first build.

## Paved footways where the streets have pavements

Once the pavements stopped breaking for them, footways still met each pavement as a beige
gravel stripe ending at a grey kerb. All path classes shared one gravel style. Now a footway, cycle
path, pedestrian way or corridor with at least half its vertices over the pavements' own
density threshold (PAVEMENT_MIN_DENSITY, 0.12) is given `PAVED_FOOTWAY_KIND` for the build
(`repavePaths`, threeWorld.ts) and drawn in a new `paved` style, a concrete grey close to the
pavement's. It is still in the path family, so every path rule (junctions, crossings, the
pavements, path linking, the bus's routing) treats it as before. Its layer is a path's (0),
and its render order is just over gravel's, so a paved footway lies over a gravel path it
meets. Tracks, bridleways and steps are never paved. At twice the threshold (0.25) no footway
near the Nacka start was paved: its suburbs, with their asphalt footways and cycle paths,
are about 0.12-0.25. The colour is per way, not per stretch: a long path from the town into a
wood is one or the other.

## Cost

`pnpm perf:build -- --runs 3`, Nacka start, warm build: 979-1078ms against 807ms for the
commit before (this machine varies by over 100ms between runs). The pavement planner is
about 220-260ms of it in slices of at most 6ms (it was 180ms before paths: every probe now
asks which way a path runs). The path linking is 15-30ms, with a worst slice of 5-9ms. To
get there: the walks for a facade and for a footway past the pavement's edge are one walk
in 0.5m steps, and the path lookup searches a 6m box instead of a motorway's 12m.

## Trade-offs and things left undone

- Paved or gravel is decided per way, by most of its vertices. A long path that runs from
  the town into a wood is all one or the other.
- At one crossing near the start, a path climbing a park mound right behind the pavement
  still shows a sliver of gravel and grass between two stations on its near side.
- A footway taken in widens the pavement to its far edge, so a wandering one gives a back
  edge that wanders with it (bridged and tapered, but not straight).
- Tactile paving is drawn only where a path reaches the kerb, not at every pavement end.

## Verification

```
pnpm check      # lint, typecheck clean; Vitest 209 files, 2526 passed, 3 skipped
pnpm test:e2e   # 32 passed, 1 failed (vehicle-enter), 1 skipped, 1.0h, at 89fe20d
```

The four specs that waited for the bus to drive off (sedan, helicopter and airplane boarding,
phone pickup) pass with `sendBusAway`. `vehicle-enter` fails as it did before this work (not
in the car 60s after clicking ENTER beside the bus still at the kerb), as
`2026-11-07-real-elevation-and-title-screen.md` recorded.

```
pnpm perf:build -- --runs 3   # above
```

New tests: `tests/world/roads/pathLinks.test.ts` (5), and in `pavements.test.ts`: going on
over a crossing footway with a dropped kerb and tactile paving, staying over a climbing
path, keeping the kerb where a footway only meets the back edge, taking in a footway
alongside, bridging a wandering one, leaving one across a verge, still stopping at a street.

New in `tests/world/repavePaths.test.ts` (4): paving through built-up ground, never a track,
per way by most of its length, still a path everywhere.

## Follow-ups

- Paved or gravel per stretch rather than per way, for a path that leaves the town.
