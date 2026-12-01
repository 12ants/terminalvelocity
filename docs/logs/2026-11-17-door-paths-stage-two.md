# A footpath to every door the pavement does not reach

Date: 2026-11-17
Branch: `ccr-0f81b210-0f10yt` (open, PR #28)
Worktree: none (in place)

## Scope

Stage two of [`todo/door-paths.md`](../todo/door-paths.md), after stage one
([`2026-11-17-door-paths-stage-one.md`](2026-11-17-door-paths-stage-one.md)):

1. Footpaths from the doors stage one left unconnected to whatever there is to walk on,
   merging between neighbours.
2. Kept driveways: **not done**, by the user's choice (below).

## What was left, and what it faced

The stage-one harness, run again, asked the walkable index what each of the 113 doors still
off the network faced, out to 40 m:

| faces | doors |
| --- | ---: |
| a pavement 12-40 m off | 32 |
| a street with a verge | 17 |
| a gravel path | 23 |
| a pavement within 12 m, but past something | 3 |
| nothing in reach | 38 |

So about two in three were a footpath's to reach. The rest are mostly Södermalm's
courtyard blocks, where every wall a door can go in faces an enclosed yard.

## Driveways: asked, and left out

The plan had a mapped `service=driveway` that ends at a door kept and used as the door's
path. The provider drops driveways (`SERVICE_CLUTTER`, roadStyle.ts) before they reach
`WorldData`, so keeping them would mean changing the provider and `WorldRoad`, and
everything that reads service roads. Counted in the 90 shipped tiles: 132 driveways,
against 1 014 plain service roads and over 4 000 paths. A generated path reaches the same
doors, so the user chose paths only.

## Footpaths (`roads/doorPaving.ts`)

`doorFootpath`: for a door with no frontage, no paved walk, and nothing underfoot, the
nearest thing of *any* kind within `DOOR_PATH_REACH` (40 m, the reach the door's wall was
chosen by). That can be a pavement, a paved footway, a gravel path, a carriageway with a
verge, or a way this job has already laid. The path is chosen from:

- straight out of the door; or
- out `PATH_KNEE` (1.5 m) and then turned by 20, 40, 60 or 80 degrees either side.

The cheapest wins, a turn costing a metre. A line that crosses a building or water is not
taken, and the building holding the point just inside the door's wall does not count, as
in stage one. The path's tip runs 0.6 m into what it ends on, as `pathLinks.ts`' does, so
its round end lies under the street or the pavement rather than on the grass short of it.
It is `paved` where `repavePaths` would pave a mapped footway (density over
`PAVED_PATH_MIN_DENSITY`), and `gravel` elsewhere.

- **Merging.** The job files every way it lays in `LaidWays`, a small grid it fills as
  it goes, keyed by flat integers. A later door's footpath can end on an earlier door's
  path, walk or frontage. Two doors 4 m apart on a row of houses 30 m from the street get
  one path and a 3 m spur, not two parallel paths.
- **Turning as far as 80 degrees.** A door facing a lawn with the street past the end of
  its house goes out a step and along the house. Stage one's 35 degrees from the door
  itself did not find those.
- **Stage-one walks pass over gravel paths.** They now see them in the grid, tagged
  `path`, and walk over them to the pavement rather than stop. Only the footpath search
  ends on them.

Trees keep off the footpaths as they do off the stage-one paving: every laid way goes to
`scatterTrees` as a footway.

## Measured

Doors standing on something to walk on, on the shipped tiles (260 m round each place),
with motorways and trunk roads out of the walkable index; before that change Sickla had
54, one door that only faced a trunk road:

| | Gamla stan | Södermalm | Sergels torg | Sickla | Nacka | all |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| before | 74/350 | 37/130 | 23/124 | 6/57 | 1/59 | 141/720 |
| stage one | 337/350 | 94/130 | 106/125 | 37/57 | 34/59 | 608/721 |
| stage two | 348/350 | 110/130 | 115/125 | 53/57 | 59/59 | 685/721 |

Of the 36 left, the walkable index finds nothing in reach for 26 (courtyards). The rest
are mostly the harness's own strictness: it steps out of the door and calls a building
part traced over the building a wall.

Paving and paths for the 328 buildings round Gamla stan took 75 ms in Node (the paving grid
19 ms, the doors 40 ms). Footpaths are only searched for the doors stage one left, so they
add little in the city.

## Trade-offs and things left undone

- **Courtyard doors stay cut off.** A path through a gateway or a passage under a building
  would need the passages, which the tiles do not carry.
- **Paths to buildings not yet drawn.** A building past the building draw distance but
  within the path reach gets its footpath, as the stage-one paving does: the path is laid
  as far as the player can walk before the next full rebuild, and the building is drawn
  when they get there. Between the facade range and the building distance a building is a
  plain box, so a path there meets a wall with no door drawn on it until the player is near.
  `threeWorld.test.ts`' far-building test now names the two meshes it draws: the
  carriageway and the path.
- **Merging depends on build order.** A door's path can end on an earlier door's, so the
  result depends on the order of `data.buildings`. That order is fixed per snapshot. Only at
  the edge of the 1 km paving area can a path differ between two builds of one snapshot.
- **A bend, not a route.** One knee and one turn. A door whose way out needs two turns
  round an obstacle gets none.
- **Motorways.** Motorways and trunk roads are left out of the walkable index, so a door is
  not put in a wall because it faces one: the world gives them no pavement. The footpath
  search reads the surface plan's ways, which carry no kind, and can still end on one that
  is the first thing ahead of a door. That is rare, since the door's wall was chosen
  without it.

## Verification

```
pnpm test:lean  # lint, typecheck clean; Vitest 224 files, 2656 tests passed, 3 skipped;
                # Playwright @lean 4 passed (3.4m)
```

New tests in `tests/world/roads/doorPaving.test.ts` (7 more, 18 in all). They cover a
straight path to a verge street (gravel, and paved where the city is), ending on a gravel
path, turning along the house, nothing in reach, a wall in the way, a door that stands on
the street already, a neighbour's path joined, and gravel under the step in the planned
surface.

## Follow-ups

- Stage three (stairs, the windows' ground line), in
  [`todo/door-paths.md`](../todo/door-paths.md).
- Courtyard doors, if the map's passages ever reach `WorldData`.
