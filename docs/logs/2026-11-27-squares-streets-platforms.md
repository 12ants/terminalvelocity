# Squares paved, pedestrian streets at street width, platforms raised by their track, kerbs lowered at crossings

Date: 2026-11-27
Branch: `ccr-209d4173-nrgm60` (open)
Worktree: none (in place); `.worktrees/base` (main) and `.worktrees/after` (this work)
served side by side for the screenshots

## Scope

"Roads, bridges, tunnels should come together in a more fluent and natural way with
sidewalks, kerbs, footways, pavement, platforms and other type of roads and things related
to roads (railings, markings etc). Look at complex examples from city centers to assure the
generation works all over." Then "continue", taken as: survey the city centre, fix what
breaks worst, in that order.

1. A survey of central Stockholm from the air, on `main` (section 1).
2. The map's squares, which were bare ground or lawn (section 2).
3. Pedestrian streets, drawn as 2 m footpaths (section 3).
4. Platforms, which were not built at all (section 4).
5. The dev bridge a survey needs (section 5).

After the PR went up, "continue":

6. Kerbs lowered where a path meets the street (section 6), after merging `main` (PR #32).

## 1. What the city centre looked like

Eight spots, each from four camera poses (three 28 m up and 45 m out, one 110 m up),
resumed on foot there with `?dev=1`: Sergels torg, Slussen, Medborgarplatsen, Gamla stan
(Slottsbacken), Drottninggatan, Tegelbacken, a station south of Gullmarsplan
(18.0896, 59.2957) and Centralen. `main` was served from a worktree on its own port, so
editing this one could not hot-reload a page mid-shot.

What stood out, worst first:

- **The open spaces between the streets were not there.** Sergels torg was a lawn round its
  fountain, Slottsbacken and Medborgarplatsen bare ground with a gravel path across.
  OpenMapTiles carries them as `transportation` polygons (class `path`, subclass
  `pedestrian`), and the provider read only that layer's lines. On the shipped tiles: 361
  pedestrian areas, 6 footway areas, 109 platforms, 140 bridge outlines and 127 pier areas,
  every one dropped.
- **A pedestrian street was a footpath.** `highway=pedestrian` arrives as class `path`, so
  Drottninggatan and Västerlånggatan were 2 m of paving down a strip of lawn between the
  shopfronts (217 such lines on the tiles).
- **A station had no platforms**: track, the corridor's fences, and bare ground between.
- **Smaller:** a road into a hidden building passage ends in a round disc of asphalt (18
  within 600 m of Sergels torg, counted from the snapshot: all passages, mostly inside the
  facade). Not fixed; in the backlog.

## 2. Squares (`WorldData.plazas`, `SurfaceArea` in `roads/roadSurface.ts`)

The provider keeps a transportation polygon of class `path` as a `WorldPlaza`: a `square`
for subclass `pedestrian`, `footway` or `path`, a `platform` for `platform`. Only on the
ground: one tagged bridge or tunnel, or on a layer (13 squares, all above ground, on decks
and roofs), stands on something this world does not build under it. Cut to its own tile
like water, so the copy in the next tile meets it at the seam.

A square is paved as part of the sidewalk. The surface plan takes `areas` beside its ways;
each tile its box (grown by the closing) meets gets them, and `planTileSidewalkJob` joins
them into the band before the closing and before the carriageway is cut out. So:

- where a square meets a pavement it is one paving, rounded into it, not two edges side by
  side;
- where the map draws a square to the building line across a street, the street is cut out
  of it with a kerb, as a pavement is;
- it is stood on (`PavementIndex`), and the furniture finds it: lamps now stand on Sergels
  torg.

A map polygon's winding is whatever the tile encoder and the projection left, and the
clipper reads holes by non-zero, so `polygonPaths` winds the outline one way and each hole
the other. A tile with nothing in it but a square is a tile (`areasByTile`), and the tile
cache's signature covers the areas, so a kept tile is not reused with a square gone.

Paved only within the street layer's reach, as every pavement is. Seen after: Sergels torg,
Slottsbacken, Medborgarplatsen and the blocks round Drottninggatan paved; lawn is left
where nothing is mapped, which at Sergels torg is the gaps between its dozen areas (none of
them is on a lower layer, so Plattan is not among what is missed).

## 3. Pedestrian streets (`WorldRoad.pedestrian`, `repavePaths`)

The provider marks a `path` line of subclass `pedestrian`. `repavePaths`, which already
paves a footway through the built-up city, gives a pedestrian one on the ground
`PEDESTRIAN_STREET_WIDTH` (7 m). Västerlånggatan is 5-7 m between its facades and
Drottninggatan 12 and more; what reaches past a facade is under its wall, as a pavement's
is, and the frontage rule runs paving on to a wall 3 m beyond it (doorPaving.ts). A
pedestrian way on a bridge, in a tunnel or out in the open keeps its 2 m.

## 4. Platforms (`roads/platforms.ts`)

A platform is built as a sidewalk piece is: a top laid over the ground and faces down its
edges, drawn by the paving's material and stood on through the same index.

- **Height, by the track along it.** Each outline edge whose middle lies within 3.2 m of a
  ground-level track's centreline, and runs along it (within about 37 degrees), is a
  platform edge. The top is the rail head over the ground (`railHeadLift`) plus 0.9 m beside
  a railway and 0.95 m beside the tunnelbana, since a car's floor is 1 m over its rail heads
  (trainModel.ts); 0.3 m beside light rail and 0.26 m beside a tram, which are low-floor. A
  platform with no track along it is a bus stop's, 0.16 m, a high kerb.
- **Its edge.** Along each platform edge a pale coping 0.35 m wide and a white line from
  0.75 m in, a strip mesh lifted 12 mm over the top and pulled toward the camera as the
  paving is (`withGroundSurfacePull`); without the pull the paving draws over it from a few
  metres off.
- **Solid.** A metre-high slab with no collider is a wall the walker walks into and stands
  inside. One along a track is covered with the boxes a building's footprint is
  (`coverFootprint`) and added to the bridges' frames, which collide with everything, from
  under the ground to its top. A bus stop's is not: a wheel rolls over it as over a kerb,
  where a box would catch a bus pulling in.
- **A rider steps off onto it.** `alightTrain` took the ground's height from physics, which
  knows nothing of paving: at a platform it would set the rider down inside it. It now
  takes the paving's top there when that is higher.

Seen close up at the station south of Gullmarsplan: raised paved slabs between the tracks,
stone faces, coping and line along each track edge.

## 5. The dev bridge (`game/tunnelDebugBridge.ts`)

- `lookFrom(x, y, z, yaw, pitch)` puts the camera in freecam at a pose. Flying the freecam
  there by key presses was useless for a survey: its speed is per frame at a capped `dt`, so
  the distance a held key covers depends on the frame rate.
- `drawn(name)` is how much of a named mesh is built, what a script waits on before it
  shoots (`world:pavements`). A resume far from the start builds round the start first, so
  a script must also give the stream its time.

## 6. Lowered kerbs (`roads/kerbDrops.ts`)

Since the sidewalk was grown from the road surface (2026-11-16) its kerb has been 10 cm
everywhere: a footway ran to a step at the street, and a zebra's stripes started at the foot
of one. Now, where a paved or gravel path's centreline crosses the carriageway's closed
outline (the line the sidewalk is kerbed on, before the tile's box cut it, so a seam is no
kerb) at 45 degrees or squarer, the kerb drops to 2 cm (`KERB_DROP`) over the path's width,
widened for a slant, plus 0.3 m either side, and ramps back up over 0.8 m. A drop is never
wider than 10 m, so a pedestrian street meeting a road at a slant does not lower a block.
Drops are found once a tile (`tileKerbDrops`) and its sidewalk piece is cached as before.

The first version cut the paving into pieces along each drop's sides and ramp feet, so the
kerb would have corners there. It made the street layer's first build at Sergels torg have
a worst slice of 78-86 ms (13 before). Timed step by step, neither finding the drops (at
most 2.7 ms a tile) nor the cutting (3.6 ms) was it: the triangulation partitions what it is
given along the ground's contours in one strictly simple clip, which was slow over pieces
sharing their cut edges, and joined them again anyway. What the kerb needs is only the
corners, so `withKerbDropVertices` puts a vertex on the outline where it crosses each drop's
sides and ramp feet, near the drop, and changes nothing else. Street-layer worst slices went
back to 5-20 ms (`main`: 5-15 ms).

Built in Node round Medborgarplatsen, the paving has 787 lowered kerb faces. Seen in the
browser at two of them on Götgatan: the paving runs on unbroken; at screenshot scale a 2 cm
kerb beside a 10 cm one is hard to tell apart in the dusk light the shots were taken in.

## Trade-offs and things left undone

- **Platforms mapped as lines** (37 on the tiles) are still paths; only areas are raised.
- **No stairs or ramp up a platform's end.** The map draws the steps and footways that
  reach one; a walker on the ground climbs onto it. A rider leaving a train is set down on
  it.
- **Platforms on a viaduct or in a tunnel**, on another layer, are not built, nor are
  squares on a deck or a roof.
- **Bridge outlines and pier areas** are still dropped: a deck's shape comes from its ways,
  and piers from their lines.
- **A pedestrian street is 7 m wherever it runs through the city**, a lane in Gamla stan as
  much as Drottninggatan; past the facades it is under the walls.
- **Tactile paving** behind a lowered kerb is still not drawn: the paving shader has the
  band, but the surface's top carries world coordinates where it reads distance behind the
  kerb. A driveway still cuts the sidewalk rather than crossing a lowered kerb.
- **A drop's paving is triangulated whole**, so a triangle can run from a lowered corner to a
  raised one some metres off; the paving there is a few centimetres out of plane.
- **`perf:build`'s fingerprint changes**, as it must: squares near the start are paved.
  Build time is unchanged within the noise (below).

## Verification

```
pnpm typecheck            # clean
pnpm exec eslint <changed files>   # clean
pnpm test                 # 250 files, 2986 passed, 3 skipped
pnpm test:lean            # check clean (as above), then 8 @lean specs: 7 passed, 1 failed (8.1 min)
```

The failure is `tunnels.spec.ts` "draws the rails and sleepers of the track the player
stands by, and runs trains on it". In the lean run it waited 60 s for the sleepers. That
spot has a platform 20 m off, so the platform code was the suspect: built in Node at the
spec's lng/lat, the world has the paving, 72 vertices of platform markings, 2,422 sleepers
and the rails, and nothing throws. Run alone twice on the branch, the sleepers were drawn
and it failed further on, at `expect(before.atStop).toBeNull()`: every train on the line
stood at a station (Lillängen) when it looked. Run alone on `main` (a worktree on its own
server) it fails on that same line, with the same station. So that assertion fails on
`main` at this hour; the first run's slow sleepers were a full suite on a loaded machine.
Filed in [`../todo/testing.md`](../todo/testing.md).

After the lowered kerbs and the merge of `main` (section 6):

```
pnpm test:lean            # check clean: 256 files, 3053 passed, 3 skipped; then 9 @lean
                          # specs (8.0 min): 8 passed, 1 failed, the same line 82, Lillängen
pnpm perf:build -- --location Sergels   # street legs' worst slice 5-20 ms (main 5-15)
```

`pnpm perf:build`, two runs each, `main` (worktree) then this branch, one machine:

| | `main` | this branch |
| --- | --- | --- |
| Sergels torg, build | 7051 / 5503 ms, worst slice 164 / 115 ms | 6286 / 4670 ms, worst 116 / 95 ms |
| Sergels torg, streamed world in | 3714 / 3254 ms | 3267 / 3165 ms |
| Sergels torg, street legs | 144-461 ms, worst 9-43 ms | 155-371 ms, worst 9-40 ms |
| start, build | 4140 / 2770 ms, worst 49 / 104 ms | 4429 / 2863 ms, worst 45 / 28 ms |
| start, fingerprint | d71fdcf5 | c744eaf5 |

New tests: `tests/world/roads/platforms.test.ts` (height by kind, edges, bus stops, faces,
markings, colliders), squares in `roadSurface.test.ts`, the plazas and the pedestrian flag
in `maplibreProvider.test.ts`, the street width in `repavePaths.test.ts`, the bridge's two
new calls in `tunnelDebugBridge.test.ts`.

## Follow-ups

Mirrored in [`../todo/rendering.md`](../todo/rendering.md) and
[`../todo/tunnels-and-rails.md`](../todo/tunnels-and-rails.md).

- Platforms from the map's platform lines; steps or a ramp at a platform's end.
- Squares and platforms on a layer (decks, roofs, viaduct stations).
- Bridge outlines (`class=bridge`) for deck shapes, pier areas as timber decks.
- A road into a building passage ending square at the facade instead of round.
- Tactile paving behind a lowered kerb; a lowered kerb across a driveway.
