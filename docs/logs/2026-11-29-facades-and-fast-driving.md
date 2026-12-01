# Distant buildings drawn like their facades, a fade between the tiers, and the world kept ahead of a fast driver

Date: 2026-11-29
Branch: `ccr-7dfc89e2-d5z334` (open)
Worktree: none (in place)

## Scope

The third request of the day on this branch, after
[`2026-11-29-performance-default.md`](2026-11-29-performance-default.md) and
[`2026-11-29-graphics-options.md`](2026-11-29-graphics-options.md) were merged:

1. "Continue optimizations and maybe focus on rendering lower LOD facades, so the visual
   difference is not so big between high and low LOD facades." Asked, and answered:
   - Distant buildings matched per building to their own facade, with a plain grid as an
     option (the choices were per-building matching, a generic grid, or both).
   - The swap between the tiers as a dithered cross-fade (or a hard swap, or a
     distance-based blend of colour only).
   - How far buildings are drawn in full as a Graphics option (or a fixed constant).
   - Also: merge the landuse draws, fix the performance-capture spec, upload a world's
     buffers before its first frame.
2. Part way through: "It is important for the player to be able to drive fast and not
   have to wait for the world to load in." Then "continue".

## 1. The skyline drawn like the facades (`buildingSkyline.ts`)

A building past the near tier is part of its 128 m cell's one merged mesh. It used to be a
flat box with a generic window texture: up close a building had its own window grid,
frames, glass and shopfront, and a block away it turned into a different building.

Now each wall carries its facade's own layout in vertex attributes. That is the grid's
origin, columns and rows, the window size and spacing, the lit window, the shop band's
top, the wall and frame colours. The skyline shader draws windows with the facade's cell
mapping, so a window sits where the facade puts it.

- **Matched** (the default): the layout comes from the building's facade record
  (`skylineWallsOf`). That is the near tier's cached record if it has one, else one built
  without context in 1.5 ms slices against the skyline pump's deadline.
- **Simple**: a generic grid (`genericSkylineWalls`), as cheap as the old box.

The walls are lit through the facades' own `shadeSurfaceWith` at the facade's sun
response. The roofs are Lambert under three's own hemisphere and directional lights, as
the near tier's MeshStandardMaterial roofs are. The roofs are also fogged after tone
mapping, as three fogs a built-in material. Mixed in linear light, the fog had lifted a
dark red roof into a pale pink one beside the same roof up close: 19 to 50 points apart
per channel in the fade band, measured at noon at Sergels torg; 9 at most after.

## 2. The fade between the tiers (`lodFade.ts`)

The near tier and the skyline used to swap whole cells at the edge. Now over a 24 m band
inside the near tier's edge both draw, each discarding the pixels the other keeps by a
4x4 Bayer threshold against `smoothstep(R - band, R, distance)`. No pixel is drawn twice
and none is missed. The edge is a circle round where the near tier was chosen, so a
building straddling it dissolves rather than pops. The facades, near roofs and plinths
take it through `withLodFade`; the skyline's near cells use a second material on the
other side. Cells wholly inside the band's inner edge are not drawn by the skyline.

## 3. Full facades as an option (`renderOptions.ts`)

"Full facades" (Near, Medium, Far) is the share of the detail distance drawn in full:
0.3, 0.5 or 0.75, replacing the fixed `NEAR_BUILDING_FRACTION`. Every tier sets Medium,
so the tiers draw as they did.

## 4. The landuse merged (`threeWorld.ts`)

Without the surface patterns (Performance, and any tier with Lighting Simple) a landuse
polygon's material is its colour and its kind's grass normal map, nothing else. So the
polygons are now one mesh per 384 m tile and material variant, with the colour in the
vertices: at most three variants, one under the PS2 look. They were a mesh and a
material each: Nacka's first world on real ground had 485 landuse meshes and 477
materials, and now has 44 meshes and one material. Each triangle carries its polygon's
inspection record, as the merged roads do, so the inspector still names the polygon and
outlines it alone. With the patterns on, each polygon keeps its own material, since the
pattern's frame and tone are its own uniforms.

## 5. The world ahead of a fast driver

### What it waited on (`pnpm perf:stream`)

`perf:drive` (2026-11-09) streams the same snapshot round a loop on flat ground, so it
could not see this. `scripts/bench-world-stream.mjs` drives a straight line in real time
from Nacka to Sergels torg, 6.9 km, from standstill at 15 m/s². It goes through what the
runtime does:

- the preload and the restream every 520 m;
- each snapshot's vector tiles, from the shipped cache or OpenFreeMap;
- its ground, Mapterhorn's WebP tiles, decoded in Node by sharp, which comes with wrangler;
- the snapshot cache, and the builder pumped for the runtime's budget at that speed.

It reports how far the player gets from what the roads on screen were built round.
Roads and landuse reach 1200 m from there, so past `1200 - 450` m the fog shows where
they stop.

On main, the edge was in sight in 49% of frames at 150 m/s, 34% at 100 m/s and 7% at
60 m/s. At 150 m/s the player got 1650 m past the centre: 450 m beyond the end of the
roads, driving on bare ground. Three causes:

1. **Every snapshot was built round where the player was** when its build began. It went
   in 3-5 s later, with the player 450-750 m on.
2. **The preload never helped at speed.** It ran only while no world was building, which
   at speed is never. It aimed 520 m ahead, where no restream's centre lands. So most
   restreams fetched their snapshot from scratch: up to 2-3 s outside the shipped area.
3. **A streamed world held its swap for a street layer of its own** whenever the one on
   screen was out of reach, which at speed is always: 4.2-9.5 s builds against 2.5-3.3 s.

A profile over 40 s at 150 m/s: 19 s of build CPU, of which 16.6 s was the surfaces. That
time is spread over many parts, the largest about a sixth each: road surface, draping,
landuse, bridge decks, door paths. No one part was worth cutting first.

### The changes

- **Surfaces built ahead** (`streamLeadMeters` in `streamPrediction.ts`, `surfaceCentre`
  in `threeWorld.ts`). A full rebuild is centred 7 s of travel past 15 m/s ahead of the
  player, up to 650 m. The direction is the way they have come since the last build
  began. The cap keeps 1200 - 650 = 550 m of roads behind a player who brakes and turns
  round, past the 450 m sight line; at the swap they are usually near the centre anyway.
  The lead is limited by the tier's sight line, so Balanced and High, which see 1000 and
  1200 m, get 100 m and none. The centre is fixed as the build begins: each part used to
  read the live anchor as it came to it, so a fast player's landuse and the ground under
  it were cut round different points.
- **Data where the build will be** (`nackaRuntime.tsx`). The snapshot is fetched round
  420 m plus the same lead ahead. The preload now aims at the next restream's own centre,
  and runs while a streamed world builds. A restream within 200 m of the preload takes
  the preload's centre, so it loads the same key. In the bench every restream then found
  its snapshot already cached.
- **A streamed world goes in under the street layer on screen**, however far behind it
  is, and builds its own after, in the same job. A first load or a teleport still builds
  its own first.
- **The builder's share** rises on from 10 ms at 60 m/s to 14 ms at the boost's 150 m/s
  (`BOOST_WORLD_BUILD_BUDGET_MS`), within the 2026-11-09 agreement that it may take more
  of a frame the faster the player goes.
- **Buffers up before the swap** (`uploadStagedJob`). Three uploads a mesh's buffers as it
  lists it for a frame, before drawing it, and draws nothing of a geometry whose draw
  range is empty. So a streamed world's staged root stands in the scene for a few frames
  before it goes in. Every draw range is emptied and every mesh hidden, then 4 MB worth
  of meshes is shown each frame. A world goes up in five or six frames rather than all in
  the frame it appears. The build scheduler got `endPump()` so the job can wait a frame
  rather than spin to the deadline. The job counts the scene's renders, and stops waiting
  after three pumps without one: under the loading curtain, in Node and in the tests,
  nothing is drawn.

### Measured (same bench, same machine, from standstill, Performance)

| | main | now |
| --- | --- | --- |
| 150 m/s: roads' end in sight | 49% of frames | 5%, 5%, 14% (three runs) |
| 150 m/s: snapshot's buildings past sight | 10% | 0-6% |
| 150 m/s: street layer out of reach | 12% | 16-30% |
| 150 m/s: frames (median, p95) | 18.6, 30.4 ms | 22-24, 35-39 ms |
| 100 m/s: roads' end in sight | 34% | 0-1% |
| 100 m/s: street layer out of reach | 5% | 7-9% |
| 60 m/s: roads' end in sight | 7% | 0% |
| City centre, 100 m/s, Slussen to Odenplan: roads' end in sight | 60% | 43-48% |

The bench's frames are 6 ms of busy main thread for the drawing plus the builder's pump.
Its tile decoding runs on the main thread, where the browser has a worker. So the frame
times are relative.

## Trade-offs and things left undone

- **The dense city still outruns the builder at 100 m/s and over.** A build there is 5-6 s
  of work: 1833 roads drawn against 600-800 in the suburbs, and many bridges. Builds go
  back to back, and the player still comes within sight of the roads' end in about half
  the frames. The fix that scales is not rebuilding what the last snapshot already built:
  the road surface plan is cached across snapshots, but its triangulation on the ground
  is not.
- **Bridge decks change height between snapshots**: median 1.4 cm, but 0.78 m at the 75th
  percentile and up to 2.7 m, for the same way. It shows as a bridge settling when a new
  world goes in. It is also why the deck sheet cache (`DeckSheetCache`) hit 12 times in
  78 on a city drive: its signature includes the heights. The profile takes in the roads
  and water round it, which differ with each build's reach. The deck sidewalks were 3.1 s
  of 17.5 s of surfaces in the city.
- **The street layer lags more at speed**: worlds no longer wait for it. At 150 m/s the
  pavements and lamps are out of reach in 16-30% of frames, from 12%.
- **Frames cost more at boost while a world builds**: 22-24 ms in the bench from 18.6.
- **The first world's first frame** still uploads everything at once, since nothing is
  drawn under the curtain for the upload to ride on. Drawing under the curtain was taken
  out on purpose this morning.
- **The skyline roofs' fog** follows three's built-in materials, not the facades'. The
  facades fog before tone mapping and three's materials after, so a wall and a roof of
  one building are fogged slightly differently, as they were up close already.
- Not measured on a GPU: the merged landuse, the fade's discards, the matched skyline's
  extra fragment work and the upload stage. All of this is SwiftShader and Node.

## Verification

```
pnpm check            # lint, typecheck clean; Vitest 270 files, 3246 passed, 3 skipped
playwright test --grep @lean   # 9 passed (5.6m), on 836f539
pnpm perf:stream -- --speed 150|100|60 (and --legacy on main's code)   # the table above
```

Seen in a production build: the skyline and the near tier at Sergels torg at noon and at
night, Full facades Near, the fade band crossing a building, and the roofs in the band
(pixels measured before and after the fog change).

## Follow-ups

- Reuse the last snapshot's built surfaces where they are the same: the road surface's
  triangulation per tile, the landuse per polygon. It needs the road profiles to be the
  same from one snapshot to the next first (the bridge decks above).
- Find why a way's elevation profile depends on the build's reach, and stop it.
- A hardware capture of the merged landuse, the fade and the upload stage.
