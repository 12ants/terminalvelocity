# Real ground elevation from Mapterhorn, and a title screen that plays the intro only for a new game

Date: 2026-11-07
Branch: `claude/epic-cori-zen07z` (open)
Worktree: none (in place)

## Scope

1. Implement 3D terrain elevation based on Mapterhorn data.
2. (Asked partway through.) The title screen's entries are NEW GAME (starts the intro), LOAD
   GAME (a saved place with its saved data), MAP (a place chosen on a map or from the presets)
   and SETTINGS; the intro sequence runs only for NEW GAME.
3. (Asked at the end.) Hills off by default but kept as a setting; NEW GAME starts with no
   prompt, and the game acts as if WAKE UP were pressed 4 seconds in.

## Where the ground comes from

Mapterhorn serves Terrarium-encoded, lossless WebP tiles, 512px, CORS-open, at
`tiles.mapterhorn.com/{z}/{x}/{y}.webp`; over Stockholm they reach z16 and the Swedish source
is Lantmäteriet's 1m Markhöjdmodell (CC0, a bare-earth model: no buildings, no bridges).
Vertical precision halves per zoom (z13 is 0.25m steps) and water is flattened per body (the
Baltic 0.0, Mälaren 1.0).

`terrain/elevation.ts` resamples z13 tiles (4.9m pixels; nine to twelve a snapshot rather
than forty at z14) onto 8m nodes on a lattice fixed in the local frame, smooths it twice with
a [1 2 1] kernel (the 0.25m terraces otherwise read as contour bands), and grows the lattice
by the kernel's reach before cropping, so a node is the same in every snapshot that holds it.
The sampler interpolates each cell as the two triangles the ground mesh draws, not
bilinearly, so the physics ground and the drawn ground are one surface.

`providers/elevationSource.ts` fetches local-first (`vendor/worldcache/elevation/`, 17 tiles,
1.4MB, written by `prefetch-world --emit tiles` from the same bounds code) then the network,
decodes with `createImageBitmap` (colour conversion and premultiplication both off, or the
bytes change) and slices the resample over tasks. It never fails a world: no decoder (Node,
jsdom) or no tiles means no elevation, the flat world. `resolveWorldData` and the predicted
preload both start it beside the vector tiles. The precomputed area JSON carries none and gets
it attached after it is read.

## How everything stands on it

The obvious design, adding the ground to every vertex and every query, breaks in two places,
and the shape of the change follows from both.

- **Grade separation is about height over the ground.** The profile builder's 6% ramp
  limiter, deck lifts and crossing clearances run in a relief frame (new `terrainRelief*`
  queries) and each road's heights are then put over a datum (`roads/roadDatum.ts`): the
  ground under a street; for bridges and tunnels, a harmonic interpolation along the chain of
  structure ways between the vertices where they meet streets (a straight line on one span),
  never below the ground under a deck or above it over a tunnel. Crossing clearances compare
  the two roads as they stand (`datumGap`). Over real ground only tunnels are dug below grade:
  the dig ran out through the portals into the streets, which on the flat world dived under
  the plane unseen and here were buried 4.9m under hillsides the model already cuts.
- **Lifting vertices is not enough.** Between two vertices a triangle is a plane and the
  ground is not. On the real tiles a road with a vertex every 8m missed the triangulated
  ground by 7cm at p95 and 15cm at p99 (crease-aligned vertices still 8cm at the kerbs),
  against 3cm of clearance and a depth bias worth about 1mm at 20m. `terrain/latticeDrape.ts`
  cuts every ground-hugging triangle along the elevation lattice's own creases (vertical
  faces split along their foot) and lifts each piece by its ground plane exactly, carrying
  every attribute and shearing normals. Relief-frame clearances (road over bank, bank over
  ground) then hold after the lift by construction. Ground road buckets, pavements and
  landuse go through it; decks stand on their datum and are left alone.

The `TerrainIndex` carries the sampler (`buildGroundIndex` builds the one ground both the
renderer and the physics use), so trees, props, lamps, buildings, the camp and the physics
ground took the hills without changes of their own. The ground mesh (`terrain/groundMesh.ts`)
is the lattice itself out to 1.6km around the build's anchor and 64m cells to 3km, fixed in
the world rather than sliding with the anchor as the flat plane does, and carved under water
to the bed the water index implies. Water lies at the commonest ground height inside the
polygon (the model is hydro-flattened, so that is the surface itself; the tallest ground
under the shore, which the flat code used, put Riddarfjärden on the Södermalm cliffs).
Buildings stand on the ground at their centroid as before, with a plinth down to their
lowest corner and colliders reaching as deep; the skyline's walls go down as far.

When a snapshot or a setting changes the ground, `regroundBodies` keeps every resting body's
clearance and lifts any it buries; the walker and blob are re-settled. A teleport places
things on the ground it knows, which past the old grid is that grid's rim, and the car was
crawling up out of Gamla Stan at the contact solver's rate. Bodies already well under the old
ground are skipped: the hidden bus is parked a kilometre down.

A HILLS setting (Flat, Gentle, Real, Steep; `TerrainSettings.elevation`, 0 to 2) scales it.
At 0 every builder takes its old path.

## Making it affordable

First cut, a hilly Nacka build took 2.6s against 0.8s flat, with 3.3M landuse vertices
against 0.24M. In order: indexed output with each clipped piece's corners written once,
per-node gradients cached on the sampler, rows walked over only the columns a triangle
reaches (a sliver of a big landuse top has thousands of empty cells in its box); vertices
shared per source triangle, then source vertices and edge crossings shared across triangles
(1.32M landuse); cells wholly inside a landuse top emitted straight from the lattice
(`buildDrapedParkGeometryJob`); and one bank band instead of four for mounds up to 0.3m,
which is safe because one chord stands at most 6.1% of the height over the four-band chord
the road clearance is computed from, under 2cm there, against 3cm of clearance. Now 1.6s and
0.66M landuse, 0.42M roads, 0.18M ground; slices comparable to flat (warm worst about 20ms
against 15ms). Draped layers are kept inside the ground's fine tier.

## Drawing it

The first Playwright run failed the sedan spec: after B, the opening bus never finished
pulling away (80m at the 50ms frame clamp is about 290 frames, against 180s). On the
performance tier at Nacka the hilly world drew 1.32M triangles a frame against 308K flat,
in the same 223 draw calls: the ground mesh (346K triangles, a bounding sphere wider than the
far plane) and the ground road buckets (209K, 123K, 51K) were single meshes three could
never cull. They are now tiles (`render/splitGeometryJob.ts`): the ground at 512m, landuse
polygons and ground road buckets at 384m, tiles under 1 500 to 2 000 triangles merged into
one remainder. A road bucket paints a junction patch over or under its ribbons by their
order inside the mesh, so every triangle on a patch is filed by the patch's centre and the
whole junction stays in one tile, in order; tiles keep the bucket's `renderOrder`. Tiles
whose nearest view depth is past the fog's opaque depth are hidden as well
(`render/fogCull.ts`, from `scene.onBeforeRender`), by view depth because three's fog goes
by it: at the default 95 degree field of view a tile at the screen's edge is fogged by about
half its distance.

Performance tier at Nacka: 0.89M triangles a frame, about 1 fps against 0.8 (flat 2.0).
Default tier: 2.5M to 2.9M against flat's 1.9M to 2.3M (shadow passes included), 0.65 to
0.70 fps against flat's 0.8 to 1.0. The fog cull removes little at that field of view; what
is left is the density of the 8m grid itself (roads 259K a frame against 115K, landuse 214K
against 24K, ground 123K against 18K). On this machine the street lights of the previous
commit cost about as much: the flat world with them off runs at 1.15 fps.

## The title screen

NEW GAME, LOAD GAME, MAP, SETTINGS. The runtime takes `deferOpeningRide`: the first world comes
up with the player on foot at the start and no bus, and `startOpeningRide` boards it when NEW
GAME is pressed (START OVER's reload still boards it at once). LOAD GAME is always listed,
disabled with no saves; a load's resume no longer waits for a film to leave, it teleports once
the world is up. MAP has WALK/DRIVE/FLY, CHOOSE ON MAP (the teleport map) and the presets.
Input is paused behind the title, which nothing held still once the film was gone. CONTINUE
and FREE ROAM are gone; a returning player keeps their progress through MAP or LOAD GAME.

## Flat by default, and nothing to press

HILLS now defaults to Flat (`DEFAULT_TERRAIN_SETTINGS.elevation` 0); Gentle, Real and Steep
are unchanged in the settings. Elevation tiles are still fetched, so choosing Real is a
rebuild rather than a reload. A browser that saved its render options while Real was the
default keeps Real.

NEW GAME asks nothing now, not even over saved progress (it erases the story and stamina,
keeping settings and save slots, as START OVER did), and the WAKE UP screen is gone: once
the film holds and the title is down, App waits `OPENING_AUTO_WAKE_MS` (4s, wall clock) and
picks chase, which is exactly what WAKE UP did. X still wakes the rider sooner. The e2e
helper waits for the letterbox (open from the hold until twelve seconds after it) rather
than the hold itself, which at a frame every few seconds could come and go between polls.

Two specs leaned on the old flow. `stamina-save` reloaded through NEW GAME, which used to
stop at the erase confirmation and now erases the save it checks; its reloads keep the
title up. `world-generation` rode the opening bus while comparing building counts, and
the world streamed again around the moving bus (1995 against 1661); it starts on foot
through MAP instead.

## Trade-offs and things left undone

- The flat world's fingerprint moved once, deliberately: a corridor slab that starts where
  two ways leave the ground carried that station's placeholder height of 0 (`roadCorridors.ts`);
  it now has its grade. Everything else is byte-identical on the flat world (900c0372 before
  that fix, 3195041e after).
- Bridges have no shape of their own beyond the datum line; arched bridges are flatter than
  they are. A street under an untagged deck the model has removed dips with the model.
- About 0.3% of upward road faces still sit more than 2cm under the ground near Sergels
  Torg, worst about 2m. The flat world measured the same way is 3% and 5m.
- `pnpm perf:build` cannot decode WebP in Node, so it measures the flat world. The numbers
  above came from tiles decoded to raw floats with PIL and attached by hand.
- Software WebGL renders a hilly world at a few frames a second, and a teleport's rebuild is
  paced per frame, so it can take minutes in the e2e browser to appear.

## Verification

```
pnpm check     # lint clean, typecheck clean, Vitest 204 files: 2487 passed, 3 skipped
pnpm perf:build  # flat world fingerprint 3195041e (900c0372 before the corridor fix)
pnpm test:e2e  # 26 passed, 7 failed, 1 skipped (58.8m), Hills Flat, before the two spec fixes
```

The two spec fixes then passed on their own (stamina-save 1.2m, world-generation 1.1m),
which makes it 28 passed, 5 failed, 1 skipped. Four of the five (the sedan, helicopter and
airplane boarding, phone pickup) wait after B for the opening bus to pull away, which they
give 180s to 300s; the fifth, vehicle enter, clicks ENTER on a car parked beside the bus
still standing at the kerb and was not in it after 60s (not looked into further). Measured here: the game clock advanced 0.06s per
wall second (about 1.2 frames a second at the 50ms clamp, whatever the HUD's fps reads), so
the 80m departure alone took over two minutes after a two-minute alight and wait. The sedan
spec fails the same way on b7ddd00, before any of this work. On a machine with a GPU they
should pass; here they need a faster machine or a shortcut past the departure.

`pnpm check` after the last change: lint and typecheck clean, Vitest 206 files, 2496 passed,
3 skipped.

Browser (dev server, SwiftShader): the title screen; a MAP start at Gamla Stan stands the
walker at 14m on a sloping street; a sedan dropped there rests at the right height; Sergels
Torg's sunken plaza and streets. Layering checked numerically at Sergels Torg, Nacka and
Gamla Stan; water levels around Gamla Stan come out at the Baltic's and Mälaren's.

## Follow-ups

See "Real elevation, next steps" in `docs/TODO.md`.
